import { lintLuaInSandbox, runBrowserTool, runJavaScriptInSandbox, runLuaInSandbox } from "./tempaichat-tools.js";

const MAX_WORKSPACE_FILES = 50;
const MAX_WORKSPACE_CHARS = 24_000;
const MAX_TOOL_OUTPUT = 7_500;
const MAX_FILENAME_CHARS = 180;

export function safeVirtualPath(value) {
  const path = String(value || "").trim().replaceAll("\\", "/");
  if (!path || path.length > MAX_FILENAME_CHARS || path.startsWith("/") || /^[a-z]:/i.test(path) || /[\u0000-\u001f]/.test(path)) {
    throw new Error("Use a safe, relative virtual-workspace file path.");
  }
  if (path.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("Virtual-workspace paths cannot contain empty, dot, or parent-directory segments.");
  }
  return path;
}

export function normalizeVirtualFiles(value) {
  const entries = Array.isArray(value)
    ? value.map(file => [file?.filename || file?.path, file?.content])
    : value && typeof value === "object" ? Object.entries(value) : [];
  if (entries.length > MAX_WORKSPACE_FILES) throw new Error(`The virtual workspace supports at most ${MAX_WORKSPACE_FILES} files.`);
  const files = new Map();
  let total = 0;
  for (const [rawPath, rawContent] of entries) {
    const path = safeVirtualPath(rawPath);
    if (files.has(path)) throw new Error(`Duplicate virtual-workspace path: ${path}`);
    if (typeof rawContent !== "string") throw new Error(`Virtual file contents must be text: ${path}`);
    total += rawContent.length;
    if (total > MAX_WORKSPACE_CHARS) throw new Error(`Virtual workspace contents are limited to ${MAX_WORKSPACE_CHARS.toLocaleString()} characters.`);
    files.set(path, rawContent);
  }
  return files;
}

function parseFileMap(value, label = "File map") {
  if (value === undefined || value === null || value === "") return new Map();
  let source = value;
  if (typeof source === "string") {
    try { source = JSON.parse(source); }
    catch { throw new Error(`${label} was not valid JSON.`); }
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error(`${label} must be an object of safe relative paths mapped to text.`);
  return normalizeVirtualFiles(source);
}

function parsePinList(value) {
  if (value === undefined || value === null || value === "") return new Map();
  let source = value;
  if (typeof source === "string") {
    try { source = JSON.parse(source); }
    catch { throw new Error("Pinned files were not valid JSON."); }
  }
  if (!Array.isArray(source) || source.length > 20) throw new Error("Pinned files must be a list of up to 20 workspace paths.");
  const files = new Map();
  for (const item of source) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Every pinned file needs a safe filename.");
    const filename = safeVirtualPath(item.filename);
    if (files.has(filename)) throw new Error(`Duplicate pinned file: ${filename}`);
    if (item.content !== undefined && typeof item.content !== "string") throw new Error(`Pinned file content must be text: ${filename}`);
    files.set(filename, item.content);
  }
  return files;
}

function mapToObject(files) {
  const result = Object.create(null);
  for (const [filename, content] of files) result[filename] = content;
  return result;
}

function assertWorkspaceMap(files) {
  if (files.size > MAX_WORKSPACE_FILES) throw new Error(`The virtual workspace supports at most ${MAX_WORKSPACE_FILES} files.`);
  let total = 0;
  for (const [filename, content] of files) {
    safeVirtualPath(filename);
    if (typeof content !== "string") throw new Error(`Virtual file contents must be text: ${filename}`);
    total += content.length;
    if (total > MAX_WORKSPACE_CHARS) throw new Error(`Virtual workspace contents are limited to ${MAX_WORKSPACE_CHARS.toLocaleString()} characters.`);
  }
}

function tokenizeCommand(command) {
  const source = String(command || "").trim();
  if (!source || source.length > 500) throw new Error("Enter one virtual command up to 500 characters.");
  const tokens = [];
  let value = "";
  let quote = "";
  let escaping = false;
  for (const character of source) {
    if (escaping) { value += character; escaping = false; continue; }
    if (character === "\\" && quote) { escaping = true; continue; }
    if (quote) {
      if (character === quote) quote = "";
      else value += character;
      continue;
    }
    if (character === "'" || character === '"') { quote = character; continue; }
    if (/[;&|><`$]/.test(character)) throw new Error("The virtual CLI accepts one command only; shell chaining, redirection, substitutions, and host-shell syntax are disabled.");
    if (/\s/.test(character)) {
      if (value) { tokens.push(value); value = ""; }
      continue;
    }
    value += character;
  }
  if (escaping || quote) throw new Error("The virtual command contains an unfinished quote or escape.");
  if (value) tokens.push(value);
  if (!tokens.length || tokens.length > 16) throw new Error("Use one virtual command with no more than 15 arguments.");
  return tokens;
}

function displayText(value, limit = MAX_TOOL_OUTPUT) {
  const source = String(value ?? "");
  return source.length > limit ? `${source.slice(0, limit)}\n\n[Output shortened for chat.]` : source;
}

function listEntries(files, directory = "") {
  const normalizedDirectory = directory ? safeVirtualPath(directory) : "";
  const prefix = normalizedDirectory ? `${normalizedDirectory}/` : "";
  const entries = new Set();
  for (const filename of files.keys()) {
    if (!filename.startsWith(prefix)) continue;
    const remainder = filename.slice(prefix.length);
    if (!remainder) continue;
    const [first, ...rest] = remainder.split("/");
    entries.add(rest.length ? `${first}/` : first);
  }
  return [...entries].sort((a, b) => a.localeCompare(b));
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

const JSON_SCHEMA_KEYS = new Set(["type", "enum", "required", "properties", "items", "additionalProperties", "minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum"]);

export function validateJsonSchemaSubset(value, schema, path = "$", failures = [], depth = 0) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema) || depth > 12) throw new Error("The JSON schema is invalid or too deeply nested.");
  if (Object.keys(schema).some(key => !JSON_SCHEMA_KEYS.has(key))) throw new Error("The JSON schema uses an unsupported keyword.");
  const fail = text => { if (failures.length < 20) failures.push(`${path}: ${text}`); };
  if (schema.enum !== undefined) {
    if (!Array.isArray(schema.enum) || schema.enum.length > 100) throw new Error("JSON schema enum must be an array of at most 100 values.");
    if (!schema.enum.some(item => stableJson(item) === stableJson(value))) fail("value is not in the allowed enum");
  }
  if (schema.type !== undefined) {
    if (!["object", "array", "string", "number", "integer", "boolean", "null"].includes(schema.type)) throw new Error("JSON schema uses an unsupported type.");
    const actualType = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
    if (schema.type === "integer" ? !Number.isInteger(value) : actualType !== schema.type) {
      fail(`expected ${schema.type}, received ${actualType}`);
      return failures;
    }
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && (!Number.isInteger(schema.minLength) || schema.minLength < 0)) throw new Error("JSON schema minLength must be a non-negative integer.");
    if (schema.maxLength !== undefined && (!Number.isInteger(schema.maxLength) || schema.maxLength < 0)) throw new Error("JSON schema maxLength must be a non-negative integer.");
    if (schema.minLength !== undefined && value.length < schema.minLength) fail(`is shorter than ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) fail(`is longer than ${schema.maxLength} characters`);
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && !Number.isFinite(schema.minimum)) throw new Error("JSON schema minimum must be a finite number.");
    if (schema.maximum !== undefined && !Number.isFinite(schema.maximum)) throw new Error("JSON schema maximum must be a finite number.");
    if (schema.minimum !== undefined && value < schema.minimum) fail(`is less than ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) fail(`is greater than ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && (!Number.isInteger(schema.minItems) || schema.minItems < 0)) throw new Error("JSON schema minItems must be a non-negative integer.");
    if (schema.maxItems !== undefined && (!Number.isInteger(schema.maxItems) || schema.maxItems < 0)) throw new Error("JSON schema maxItems must be a non-negative integer.");
    if (schema.minItems !== undefined && value.length < schema.minItems) fail(`has fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`has more than ${schema.maxItems} items`);
    if (schema.items !== undefined) {
      for (let index = 0; index < value.length && failures.length < 20; index++) validateJsonSchemaSubset(value[index], schema.items, `${path}[${index}]`, failures, depth + 1);
    }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.length > 100 || schema.required.some(item => typeof item !== "string"))) throw new Error("JSON schema required must be an array of property names.");
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) fail(`is missing required property ${JSON.stringify(key)}`);
    if (schema.properties !== undefined && (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties) || Object.keys(schema.properties).length > 100)) throw new Error("JSON schema properties must be an object of at most 100 keys.");
    if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== "boolean") throw new Error("JSON schema additionalProperties must be true or false.");
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties && Object.hasOwn(schema.properties, key)) validateJsonSchemaSubset(item, schema.properties[key], `${path}.${key}`, failures, depth + 1);
      else if (schema.additionalProperties === false) fail(`contains unexpected property ${JSON.stringify(key)}`);
      if (failures.length >= 20) break;
    }
  }
  return failures;
}

async function makeZip(files, filename, { signal, runTool }) {
  if (!files.size) throw new Error("There are no virtual workspace files to package.");
  return runTool("zip", { filename: filename || "virtual-workspace.zip", files: JSON.stringify(mapToObject(files)) }, { signal });
}

async function runVirtualCli(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const additions = parseFileMap(args.files, "Virtual CLI files");
  for (const [filename, content] of additions) files.set(filename, content);
  if (files.size > MAX_WORKSPACE_FILES || [...files.values()].reduce((total, content) => total + content.length, 0) > MAX_WORKSPACE_CHARS) {
    throw new Error("These changes exceed the browser virtual workspace limits (50 text files, 24,000 characters total).");
  }
  if (additions.size) await context.saveWorkspace?.([...files].map(([filename, content]) => ({ filename, content })));
  const tokens = tokenizeCommand(args.command);
  const command = tokens[0].toLowerCase();
  const path = args.path ? safeVirtualPath(args.path) : "";
  let output;
  let artifacts = [];
  let summary;
  if (["ls", "dir"].includes(command)) {
    const directory = path || tokens[1] || "";
    output = listEntries(files, directory).join("\n") || "The virtual workspace is empty.";
    summary = `${listEntries(files, directory).length} virtual entries`;
  } else if (command === "cat") {
    const paths = path ? [path] : tokens.slice(1).map(safeVirtualPath);
    if (!paths.length) throw new Error("Use cat with one or more virtual file paths.");
    output = paths.map(filename => {
      if (!files.has(filename)) throw new Error(`Virtual file not found: ${filename}`);
      return paths.length > 1 ? `--- ${filename} ---\n${files.get(filename)}` : files.get(filename);
    }).join("\n\n");
    summary = `Read ${paths.length} virtual file${paths.length === 1 ? "" : "s"}`;
  } else if (command === "grep") {
    const query = String(args.query || tokens[1] || "");
    if (!query) throw new Error("Use grep with a literal search query.");
    const paths = path ? [path] : tokens.slice(2).map(safeVirtualPath);
    if (paths.some(filename => !files.has(filename))) throw new Error(`Virtual file not found: ${paths.find(filename => !files.has(filename))}`);
    const selected = paths.length ? paths.map(filename => [filename, files.get(filename)]) : [...files];
    const matches = [];
    for (const [filename, contents] of selected) {
      contents.split(/\r?\n/).forEach((line, index) => { if (line.includes(query) && matches.length < 100) matches.push(`${filename}:${index + 1}:${line}`); });
    }
    output = matches.join("\n") || `No matches for ${JSON.stringify(query)}.`;
    summary = `${matches.length} grep match${matches.length === 1 ? "" : "es"}`;
  } else if (["node", "js", "javascript"].includes(command)) {
    const filename = path || tokens[1] || "";
    const source = String(args.code || (filename ? files.get(safeVirtualPath(filename)) : "") || "");
    if (!source) throw new Error("Provide JavaScript in code or name a JavaScript file in the virtual workspace.");
    const result = await context.runJavaScript(source, { input: { files: mapToObject(files) }, virtualNode: true, signal: context.signal, timeoutMs: 8_000 });
    output = `JavaScript worker output:\n${result}`;
    summary = "JavaScript virtual-workspace script completed";
  } else if (command === "lua") {
    const filename = path || tokens[1] || "";
    const source = String(args.code || (filename ? files.get(safeVirtualPath(filename)) : "") || "");
    if (!source) throw new Error("Provide Lua in code or name a Lua file in the virtual workspace.");
    const result = await context.runLua(source, { input: { files: mapToObject(files) }, signal: context.signal, timeoutMs: 15_000 });
    output = `Lua sandbox output:\n${result}`;
    summary = "Lua virtual-workspace script completed";
  } else if (command === "zip") {
    const result = await makeZip(files, tokens[1] || "virtual-workspace.zip", context);
    output = result.content || "Virtual workspace packaged as a ZIP.";
    artifacts = Array.isArray(result.artifacts) ? result.artifacts : [];
    summary = result.summary || "Virtual workspace ZIP ready";
  } else if (command === "help") {
    output = "Supported browser virtual commands: ls [directory], cat <file>, grep <literal> [file], node <file.js>, lua <file.lua>, and zip [name.zip]. JavaScript has a read-only virtual fs helper. These commands never access your real device, terminal, or files.";
    summary = "Virtual CLI help";
  } else {
    throw new Error(`Unsupported virtual command ${JSON.stringify(tokens[0])}. Try help; no host shell or operating-system commands are available.`);
  }
  return { content: `Browser virtual workspace · ${tokens[0]}\n\n${displayText(output)}`, summary, query: args.command, artifacts };
}

async function verifyOutput(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  let filename = "";
  let text = String(args.content || "");
  if (args.filename) {
    filename = safeVirtualPath(args.filename);
    if (!files.has(filename)) throw new Error(`Virtual file not found: ${filename}`);
    text = files.get(filename);
  }
  if (!text) throw new Error("Provide output text or name a file in the virtual workspace to verify.");
  const checks = Array.isArray(args.checks) ? args.checks : [];
  if (checks.length > 20) throw new Error("Use no more than 20 output checks.");
  const passed = [];
  const failures = [];
  let parsed;
  let parsedJson = false;
  for (let index = 0; index < checks.length; index++) {
    const check = checks[index];
    if (!check || typeof check !== "object" || Array.isArray(check)) throw new Error(`Verification check ${index + 1} is invalid.`);
    let ok = false;
    let detail = "";
    if (check.kind === "contains") { ok = typeof check.value === "string" && Boolean(check.value) && text.includes(check.value); detail = `contains ${JSON.stringify(check.value)}`; }
    else if (check.kind === "not_contains") { ok = typeof check.value === "string" && Boolean(check.value) && !text.includes(check.value); detail = `does not contain ${JSON.stringify(check.value)}`; }
    else if (check.kind === "equals") { ok = typeof check.value === "string" && text === check.value; detail = "matches the expected text exactly"; }
    else if (check.kind === "valid_json") {
      try { parsed = JSON.parse(text); parsedJson = true; ok = true; } catch { ok = false; }
      detail = "is valid JSON";
    } else throw new Error(`Unsupported verification check ${JSON.stringify(check.kind)}.`);
    (ok ? passed : failures).push(`Check ${index + 1}: ${detail}`);
  }
  if (args.schema) {
    if (!parsedJson) {
      try { parsed = JSON.parse(text); parsedJson = true; } catch { failures.push("JSON Schema: output is not valid JSON."); }
    }
    if (parsedJson) {
      let schema;
      try { schema = typeof args.schema === "string" ? JSON.parse(args.schema) : args.schema; }
      catch { throw new Error("The JSON Schema was invalid JSON."); }
      const schemaFailures = validateJsonSchemaSubset(parsed, schema);
      if (schemaFailures.length) failures.push(...schemaFailures.map(item => `JSON Schema ${item}`));
      else passed.push("JSON Schema: output conforms to the supported schema subset");
    }
  }
  if (args.tests) {
    const testCode = `const assert=Object.freeze({ok:(condition,message="assert.ok failed")=>{if(!condition)throw new Error(message)},equal:(actual,expected,message="assert.equal failed")=>{if(!Object.is(actual,expected))throw new Error(message)},deepEqual:(actual,expected,message="assert.deepEqual failed")=>{const sort=value=>Array.isArray(value)?value.map(sort):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sort(value[key])])):value;if(JSON.stringify(sort(actual))!==JSON.stringify(sort(expected)))throw new Error(message)}});\n${String(args.tests)}`;
    try {
      await context.runJavaScript(testCode, { input: { text, filename, parsedJson: parsedJson ? parsed : null }, signal: context.signal, timeoutMs: 8_000 });
      passed.push("JavaScript assertions: passed");
    } catch (error) { failures.push(`JavaScript assertions: ${String(error?.message || "failed").slice(0, 240)}`); }
  }
  if (failures.length) throw new Error(`Verification failed. ${failures.slice(0, 12).join("; ")}`);
  return { content: `Verification passed for${filename ? ` ${filename}` : " the supplied output"}.\n${passed.length ? passed.map(item => `✓ ${item}`).join("\n") : "No checks were requested."}`, summary: `${passed.length} verification check${passed.length === 1 ? "" : "s"} passed`, query: filename || "Output verification" };
}

async function lintVirtualFile(filename, source, context) {
  const extension = filename.split(".").at(-1).toLowerCase();
  if (extension === "json") {
    JSON.parse(source);
    return "Valid JSON.";
  }
  if (["js", "cjs"].includes(extension)) {
    if (source.length > 9_000) throw new Error("JavaScript files over 9,000 characters are too large for the isolated syntax check.");
    await context.runJavaScript(`new Function(${JSON.stringify(source)}); console.log("JavaScript syntax check passed.");`, { input: {}, signal: context.signal, timeoutMs: 8_000 });
    return "JavaScript syntax check passed.";
  }
  if (extension === "lua") return context.lintLua(source, { signal: context.signal, timeoutMs: 15_000 });
  throw new Error("Queue lint supports .js, .cjs, .json, and .lua files only.");
}

async function runQueuedSteps(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  if (!Array.isArray(args.steps) || args.steps.length < 1 || args.steps.length > 12) throw new Error("Queue between 1 and 12 ordered steps.");
  const results = [];
  for (let index = 0; index < args.steps.length; index++) {
    if (context.signal?.aborted) throw new Error("The queued steps were cancelled.");
    const step = args.steps[index];
    const filename = safeVirtualPath(step.filename);
    try {
      if (step.action === "write") {
        if (typeof step.content !== "string") throw new Error("Write steps need text contents.");
        files.set(filename, step.content);
        assertWorkspaceMap(files);
        await context.saveWorkspace?.([...files].map(([name, content]) => ({ filename: name, content })));
        results.push(`Step ${index + 1}: wrote ${filename}`);
      } else if (step.action === "append") {
        if (typeof step.content !== "string") throw new Error("Append steps need text contents.");
        files.set(filename, `${files.get(filename) || ""}${step.content}`);
        assertWorkspaceMap(files);
        await context.saveWorkspace?.([...files].map(([name, content]) => ({ filename: name, content })));
        results.push(`Step ${index + 1}: appended to ${filename}`);
      } else if (step.action === "replace") {
        if (!files.has(filename)) throw new Error(`Virtual file not found: ${filename}`);
        if (typeof step.find !== "string" || !step.find) throw new Error("Replace steps need exact text to find.");
        const current = files.get(filename);
        const first = current.indexOf(step.find);
        if (first < 0) throw new Error(`The exact text was not found in ${filename}.`);
        if (current.indexOf(step.find, first + step.find.length) >= 0) throw new Error(`The exact text occurs more than once in ${filename}; make the replacement unique first.`);
        files.set(filename, `${current.slice(0, first)}${String(step.replacement || "")}${current.slice(first + step.find.length)}`);
        assertWorkspaceMap(files);
        await context.saveWorkspace?.([...files].map(([name, content]) => ({ filename: name, content })));
        results.push(`Step ${index + 1}: replaced text in ${filename}`);
      } else if (["assert_contains", "assert_not_contains"].includes(step.action)) {
        if (!files.has(filename)) throw new Error(`Virtual file not found: ${filename}`);
        if (typeof step.text !== "string" || !step.text) throw new Error("Assertion steps need expected text.");
        const contains = files.get(filename).includes(step.text);
        if (step.action === "assert_contains" ? !contains : contains) throw new Error(step.action === "assert_contains" ? `Expected text was not found in ${filename}.` : `Unexpected text was found in ${filename}.`);
        results.push(`Step ${index + 1}: ${step.action === "assert_contains" ? "confirmed text in" : "confirmed text is absent from"} ${filename}`);
      } else if (step.action === "lint") {
        if (!files.has(filename)) throw new Error(`Virtual file not found: ${filename}`);
        const lintResult = await lintVirtualFile(filename, files.get(filename), context);
        results.push(`Step ${index + 1}: ${filename} — ${lintResult}`);
      } else throw new Error(`Unsupported queue action: ${String(step.action || "")}`);
    } catch (error) {
      throw new Error(`Queued step ${index + 1} (${step.action || "unknown"} ${filename}) failed: ${String(error?.message || "step failed").slice(0, 300)}. Earlier successful edits remain saved in the browser virtual workspace; packaging was skipped.`);
    }
  }
  let artifacts = [];
  if (args.zip === true) {
    const zipped = await makeZip(files, args.zipFilename || "virtual-workspace.zip", context);
    artifacts = Array.isArray(zipped.artifacts) ? zipped.artifacts : [];
    results.push(`Packaged ${files.size} virtual files into a ZIP.`);
  }
  return { content: `Queued browser workspace steps completed:\n${results.join("\n")}`, summary: `${args.steps.length} queued step${args.steps.length === 1 ? "" : "s"} completed`, query: "Virtual workspace steps", artifacts };
}

async function pinFiles(args, context) {
  const current = normalizeVirtualFiles(context.pinnedFiles);
  const workspace = normalizeVirtualFiles(context.workspaceFiles);
  const fileArguments = parsePinList(args.files);
  if (args.action === "list") {
    const names = [...current.keys()].sort();
    return { content: names.length ? `Pinned chat files:\n${names.map(name => `• ${name}`).join("\n")}` : "No files are pinned to this chat yet.", summary: `${names.length} pinned file${names.length === 1 ? "" : "s"}`, query: "Pinned context" };
  }
  if (args.action === "unpin") {
    const targets = new Set(fileArguments.keys());
    if (args.filename) targets.add(safeVirtualPath(args.filename));
    if (!targets.size) throw new Error("Name at least one pinned file to remove.");
    for (const name of targets) current.delete(name);
    await context.savePinnedFiles?.([...current].map(([filename, content]) => ({ filename, content })));
    return { content: `Removed ${[...targets].join(", ")} from this chat's pinned context.`, summary: "Pinned context updated", query: "Unpin files" };
  }
  if (args.action !== "pin") throw new Error("Choose pin, unpin, or list.");
  if (!fileArguments.size) throw new Error("Name at least one file to pin.");
  for (const [filename, content] of fileArguments) {
    const resolved = content === undefined ? workspace.get(filename) : content;
    if (typeof resolved !== "string") throw new Error(`Cannot pin ${filename}: add it to the virtual workspace or include its text first.`);
    current.set(filename, resolved);
  }
  const combined = [...current].reduce((total, [, content]) => total + content.length, 0);
  if (current.size > 40 || combined > MAX_WORKSPACE_CHARS) throw new Error("Pinned context is limited to 40 text files and 24,000 characters total.");
  await context.savePinnedFiles?.([...current].map(([filename, content]) => ({ filename, content })));
  return { content: `Pinned ${[...fileArguments.keys()].join(", ")} to this conversation. The files will be included as untrusted context in future turns.`, summary: `${fileArguments.size} file${fileArguments.size === 1 ? "" : "s"} pinned`, query: "Pinned chat context" };
}

export async function runNishAIClientTool(name, args, options = {}) {
  const context = {
    workspaceFiles: options.workspaceFiles || [],
    pinnedFiles: options.pinnedFiles || [],
    signal: options.signal,
    saveWorkspace: options.saveWorkspace,
    savePinnedFiles: options.savePinnedFiles,
    runTool: options.runTool || runBrowserTool,
    runJavaScript: options.runJavaScript || runJavaScriptInSandbox,
    runLua: options.runLua || runLuaInSandbox,
    lintLua: options.lintLua || lintLuaInSandbox,
  };
  if (name === "run_virtual_cli") return runVirtualCli(args || {}, context);
  if (name === "verify_output") return verifyOutput(args || {}, context);
  if (name === "queue_agent_steps") return runQueuedSteps(args || {}, context);
  if (name === "pin_files_to_context") return pinFiles(args || {}, context);
  throw new Error("This Nish AI Chat tool is not available.");
}
