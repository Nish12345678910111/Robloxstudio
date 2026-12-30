import { fetchBytes, lintLuaInSandbox, normalizePublicUrl, runBrowserTool, runJavaScriptInSandbox, runLuaInSandbox, runPythonInSandbox, textToArtifact, unzipTextArchive } from "./tempaichat-tools.js";
import { runSafeAwk } from "./nish-ai-virtual-awk.js";
import { runInBrowserWebContainer, webContainerSupported } from "./nish-ai-webcontainer.js";
import { normalizeQueuedAction } from "./nish-ai-browser-tools.js";
import { redactCredentialContext } from "../../../functions/_lib/ai-context-redaction.js";
import { safeTextFileMediaType } from "../../../functions/_lib/ai-text-files.js";

const MAX_TOOL_OUTPUT = 7_500;
const MAX_FILENAME_CHARS = 180;
const VIRTUAL_DOWNLOAD_TYPES = new Map([
  [".json", "application/json"], [".csv", "text/csv;charset=utf-8"], [".lua", "text/plain"], [".luau", "text/plain"],
  [".js", "text/javascript"], [".mjs", "text/javascript"], [".cjs", "text/javascript"], [".ts", "text/x-typescript"],
  [".html", "text/html"], [".htm", "text/html"], [".md", "text/markdown"], [".txt", "text/plain"], [".css", "text/css"],
  [".xml", "application/xml"], [".yaml", "text/yaml"], [".yml", "text/yaml"], [".toml", "application/toml"],
  [".py", "text/x-python"], [".sh", "text/x-shellscript"], [".sql", "application/sql"], [".pdf", "application/pdf"],
  [".zip", "application/zip"], [".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  [".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], [".pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  [".odt", "application/vnd.oasis.opendocument.text"], [".epub", "application/epub+zip"], [".svg", "image/svg+xml"], [".png", "image/png"], [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"], [".webp", "image/webp"], [".gif", "image/gif"], [".avif", "image/avif"],
]);
const NON_TEXT_DOWNLOAD_EXTENSIONS = new Set([
  ".pdf", ".zip", ".xlsx", ".docx", ".pptx", ".odt", ".ott", ".ods", ".ots", ".odp", ".otp", ".odg", ".otg", ".epub",
  ".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif",
]);
const TEXT_DOWNLOAD_TYPES = new Map([
  ...[...VIRTUAL_DOWNLOAD_TYPES].filter(([extension]) => !NON_TEXT_DOWNLOAD_EXTENSIONS.has(extension)),
  [".py", "text/x-python"], [".css", "text/css"], [".xml", "application/xml"],
  [".yaml", "text/yaml"], [".yml", "text/yaml"], [".toml", "application/toml"],
  [".sql", "application/sql"], [".sh", "text/x-shellscript"], [".ts", "text/x-typescript"],
]);
const VIRTUAL_DIRECTORIES = new Map();
const VIRTUAL_CWD = new Map();
const VIRTUAL_ENVIRONMENT = new Map();
const VIRTUAL_INSTALLED_TOOLS = new Map();
const TEXT_REPOSITORY_EXTENSIONS = new Set([".md", ".txt", ".json", ".csv", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".html", ".css", ".lua", ".luau", ".py", ".toml", ".yaml", ".yml", ".xml", ".svg", ".sh"]);

export function safeVirtualPath(value) {
  const raw = String(value || "").trim().replaceAll("\\", "/");
  if (!raw || raw.length > MAX_FILENAME_CHARS + 8 || /^[a-z]:/i.test(raw) || /[\u0000-\u001f]/.test(raw)) {
    throw new Error("Use a safe, relative virtual-workspace file path.");
  }
  // Accept common model/user path spellings but keep every result inside the workspace root.
  const parts = raw.split("/");
  if (parts.includes("..")) throw new Error("Virtual-workspace paths cannot escape the workspace root.");
  const path = parts.filter(part => part && part !== ".").join("/");
  if (!path || path.length > MAX_FILENAME_CHARS) throw new Error("Use a safe, relative virtual-workspace file path.");
  return path;
}

export function resolveVirtualPath(value, files) {
  const requested = safeVirtualPath(value);
  if (files.has(requested)) return requested;
  const basename = requested.split("/").at(-1);
  const matches = [...files.keys()].filter(filename => filename.split("/").at(-1) === basename);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new Error(`More than one virtual file is named ${basename}; use its full workspace path.`);
  throw new Error(`Virtual file not found: ${requested}`);
}

function resolveVirtualPathOrDirectory(value, files, directories) {
  const requested = safeVirtualPath(value);
  if (files.has(requested) || directories.has(requested)) return requested;
  return resolveVirtualPath(requested, files);
}

function virtualCwd(context) {
  return VIRTUAL_CWD.get(String(context.workspaceId || "default").slice(0, 160)) || "";
}

function workingDirectoryPath(value, context, { allowRoot = false } = {}) {
  const raw = String(value ?? "").trim().replaceAll("\\", "/");
  if (!raw) throw new Error("Use a relative workspace path.");
  if (raw === "/") return "";
  if (raw === ".") return virtualCwd(context);
  if (raw.startsWith("/")) return safeVirtualPath(raw);
  const cwd = virtualCwd(context);
  return safeVirtualPath(cwd ? `${cwd}/${raw}` : raw);
}

function cdDirectoryPath(value, context) {
  const raw = String(value || "").trim().replaceAll("\\", "/");
  if (!raw || raw === "/") return "";
  const parts = raw.startsWith("/") ? [] : virtualCwd(context).split("/").filter(Boolean);
  for (const part of raw.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) throw new Error("The browser workspace root cannot be escaped.");
      parts.pop();
      continue;
    }
    const safe = safeVirtualPath(part);
    if (safe.includes("/")) throw new Error("Use one safe directory name at a time.");
    parts.push(safe);
  }
  return parts.join("/");
}

function resolveWorkingFile(value, files, context) {
  return resolveVirtualPath(workingDirectoryPath(value, context), files);
}

export function normalizeVirtualFiles(value) {
  const entries = Array.isArray(value)
    ? value.map(file => [file?.filename || file?.path, file?.content])
    : value && typeof value === "object" && !(value instanceof Map) ? Object.entries(value) : value instanceof Map ? [...value] : [];
  const files = new Map();
  for (const [rawPath, rawContent] of entries) {
    const path = safeVirtualPath(rawPath);
    if (files.has(path)) throw new Error(`Duplicate virtual-workspace path: ${path}`);
    if (typeof rawContent !== "string") throw new Error(`Virtual file contents must be text: ${path}`);
    files.set(path, rawContent);
  }
  return files;
}

export function mergeArtifactsIntoWorkspace(workspaceFiles, artifacts) {
  const files = normalizeVirtualFiles(workspaceFiles);
  const saved = [];
  const skipped = [];
  for (const artifact of (Array.isArray(artifacts) ? artifacts : [])) {
    if (!artifact || typeof artifact !== "object" || typeof artifact.content !== "string") continue;
    const rawName = String(artifact.filename || "").trim();
    let filename;
    try { filename = safeVirtualPath(rawName); }
    catch {
      const basename = rawName.split(/[\\/]/).filter(Boolean).at(-1) || "";
      try { filename = safeVirtualPath(basename); } catch { skipped.push(rawName || "unnamed file"); continue; }
    }
    const content = artifact.encoding === "base64" && !artifact.content.startsWith("base64:") ? `base64:${artifact.content}` : artifact.content;
    files.set(filename, content);
    saved.push(filename);
  }
  return { files: [...files].map(([filename, content]) => ({ filename, content })), saved, skipped };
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

function mapToObject(files, { redactCredentials = true } = {}) {
  const result = Object.create(null);
  for (const [filename, content] of files) {
    result[filename] = redactCredentials && !content.startsWith("base64:") ? redactCredentialContext(content) : content;
  }
  return result;
}

function rejectSecretBearingCode(source) {
  if (redactCredentialContext(source) !== source) throw new Error("This script contains credential-like values and was not executed. Remove secrets from code and use a server-side secret store instead.");
  return source;
}

function rejectSecretBearingWorkspace(files) {
  for (const content of files.values()) {
    if (!content.startsWith("base64:") && redactCredentialContext(content) !== content) {
      throw new Error("The browser WebContainer will not run while credential-like values are present in the virtual workspace. Remove them before retrying.");
    }
  }
}

function textFilesForPythonSandbox(files) {
  const result = Object.create(null);
  let total = 0;
  for (const [filename, content] of files) {
    if (content.startsWith("base64:")) continue;
    if (total + content.length > 24_000) break;
    const safeContent = redactCredentialContext(content);
    result[filename] = safeContent;
    total += safeContent.length;
  }
  return result;
}

function assertWorkspaceMap(files) {
  for (const [filename, content] of files) {
    safeVirtualPath(filename);
    if (typeof content !== "string") throw new Error(`Virtual file contents must be text: ${filename}`);
  }
}

function parseVirtualCommand(command) {
  const source = String(command || "").trim();
  if (!source || source.length > 500) throw new Error("Enter virtual commands up to 500 characters.");
  const lexemes = [];
  let value = "";
  let quote = "";
  let escaping = false;
  const flush = () => { if (value) lexemes.push({ type: "word", value }); value = ""; };
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (escaping) { value += character; escaping = false; continue; }
    if (character === "\\") {
      if (quote === "'") { value += character; continue; }
      if (quote === '"' && !["\\", '"', "$", "`"].includes(source[index + 1])) { value += character; continue; }
      escaping = true;
      continue;
    }
    if (quote) {
      if (character === quote) quote = "";
      else value += character;
      continue;
    }
    if (character === "'" || character === '"') { quote = character; continue; }
    if (character === "$" || character === "`") throw new Error("Shell substitutions and backticks are disabled in the virtual CLI.");
    if (character === "&") {
      flush();
      if (source[index + 1] !== "&") throw new Error("Use && for sequential conditional commands; background shell syntax is disabled.");
      lexemes.push({ type: "separator", value: "&&" });
      index++;
      continue;
    }
    if (character === ";") { flush(); lexemes.push({ type: "separator", value: ";" }); continue; }
    if (character === "|") { flush(); lexemes.push({ type: "pipe", value: "|" }); continue; }
    if (character === "<") throw new Error("Input redirection is disabled in the virtual CLI.");
    if (character === ">") {
      flush();
      const append = source[index + 1] === ">";
      lexemes.push({ type: "redirect", value: append ? ">>" : ">" });
      if (append) index++;
      continue;
    }
    if (/\s/.test(character)) { flush(); continue; }
    value += character;
  }
  if (escaping || quote) throw new Error("The virtual command contains an unfinished quote or escape.");
  flush();

  const segments = [];
  let commands = [];
  let words = [];
  let redirect = null;
  let connectorBefore = "";
  let expectCommandAfterPipe = false;
  let totalCommands = 0;
  const finalizeCommand = () => {
    if (!words.length) throw new Error("Each virtual command needs a command name.");
    if (words.length > 16) throw new Error("Use no more than 15 arguments per virtual command.");
    commands.push(words);
    totalCommands++;
    words = [];
  };
  const finalizeSegment = () => {
    if (words.length) finalizeCommand();
    if (!commands.length) throw new Error("Each virtual command needs a command name.");
    if (redirect && !redirect.path) throw new Error("Redirection needs a safe workspace filename after > or >>.");
    segments.push({ commands: commands.map(tokens => tokens.slice()), tokens: commands[0].slice(), connectorBefore, ...(redirect ? { redirect: { mode: redirect.mode, path: safeVirtualPath(redirect.path) } } : {}) });
    commands = [];
    words = [];
    redirect = null;
  };
  for (const lexeme of lexemes) {
    if (lexeme.type === "pipe") {
      if (redirect) throw new Error("Output redirection must follow the final command in a pipeline.");
      finalizeCommand();
      expectCommandAfterPipe = true;
      continue;
    }
    if (lexeme.type === "separator") {
      if (expectCommandAfterPipe) throw new Error("A virtual pipeline needs a command after |.");
      if (!words.length && !commands.length && !redirect) {
        if (lexeme.value === ";" && segments.length && connectorBefore !== "&&") continue;
        throw new Error("Every command separator must be followed by a command.");
      }
      finalizeSegment();
      connectorBefore = lexeme.value;
      expectCommandAfterPipe = false;
      continue;
    }
    if (lexeme.type === "redirect") {
      if (expectCommandAfterPipe) throw new Error("A virtual pipeline needs a command after |.");
      if (redirect) throw new Error("Use one > or >> redirect per virtual command.");
      redirect = { mode: lexeme.value, path: "", pathRead: false };
      continue;
    }
    if (redirect) {
      if (!redirect.path) { redirect.path = lexeme.value; redirect.pathRead = true; }
      else throw new Error("Redirection must be the last part of each virtual command.");
    } else { words.push(lexeme.value); expectCommandAfterPipe = false; }
  }
  if (expectCommandAfterPipe) throw new Error("A virtual pipeline needs a command after |.");
  if (words.length || commands.length || redirect) finalizeSegment();
  else if (connectorBefore === "&&") throw new Error("A trailing && needs another virtual command.");
  if (!segments.length) throw new Error("Enter at least one safe virtual command.");
  if (segments.length > 12 || totalCommands > 12) throw new Error("A virtual command sequence can contain at most 12 commands.");
  return segments;
}
function tokenizeCommand(command) {
  const segments = parseVirtualCommand(command);
  if (segments.length !== 1 || segments[0].redirect || segments[0].commands.length !== 1) throw new Error("This operation accepts only one virtual command without redirection.");
  return segments[0].tokens;
}

function displayText(value, limit = MAX_TOOL_OUTPUT) {
  const source = String(value ?? "");
  return source.length > limit ? `${source.slice(0, limit)}\n\n[Output shortened for chat.]` : source;
}

function virtualFileDisplay(filename, content) {
  if (!content.startsWith("base64:")) return redactCredentialContext(content);
  const encoded = content.slice("base64:".length);
  const padding = encoded.match(/=+$/)?.[0].length || 0;
  const bytes = Math.max(0, Math.floor(encoded.length * 3 / 4) - padding);
  return `[${filename} is a saved binary artifact · approximately ${bytes.toLocaleString()} bytes · base64 content is not printed]`;
}

function virtualTextLines(source) {
  const text = String(source ?? "");
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const trailingNewline = text.endsWith("\n") || text.endsWith("\r");
  if (trailingNewline) lines.pop();
  return { lines: text ? lines : [], trailingNewline };
}

function virtualLinesOutput(lines, trailingNewline = true) {
  return `${lines.join("\n")}${trailingNewline && lines.length ? "\n" : ""}`;
}

function readCliOperand(filename, files, context, stdin) {
  if (!filename) return String(stdin || "");
  const resolved = resolveWorkingFile(filename, files, context);
  const content = files.get(resolved);
  if (content.startsWith("base64:")) throw new Error(`${resolved} is binary; use a safe base64 command to inspect it.`);
  return redactCredentialContext(content);
}

function listEntries(files, directory = "", directories = new Set()) {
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
  for (const path of directories) {
    if (!path.startsWith(prefix) || path === normalizedDirectory) continue;
    const remainder = path.slice(prefix.length);
    if (!remainder) continue;
    const [first] = remainder.split("/");
    entries.add(`${first}/`);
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

function virtualFileArtifact(filename, content) {
  const extension = fileExtension(filename);
  const binary = content.startsWith("base64:");
  let mediaType = VIRTUAL_DOWNLOAD_TYPES.get(extension);
  if (!mediaType && !binary) {
    try { mediaType = safeTextFileMediaType(filename); } catch { return null; }
  }
  if (!mediaType) return null;
  if (binary) {
    const encoded = content.slice("base64:".length);
    const padding = (encoded.match(/=+$/)?.[0].length || 0);
    const size = Math.max(0, Math.floor(encoded.length * 3 / 4) - padding);
    return { id: `virtual-${encodeURIComponent(filename)}-${Date.now()}`, filename, mediaType, content: encoded, encoding: "base64", size };
  }
  return { id: `virtual-${encodeURIComponent(filename)}-${Date.now()}`, filename, mediaType, content };
}

function compactWorkspaceTree(files, directory = "") {
  const prefix = directory ? `${directory}/` : "";
  const entries = [...files].filter(([filename]) => filename.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return "The browser virtual workspace is empty.";
  return entries.map(([filename, content], index) => {
    const relative = filename.slice(prefix.length);
    const binary = content.startsWith("base64:");
    const encoded = binary ? content.slice("base64:".length) : "";
    const padding = encoded.match(/=+$/)?.[0].length || 0;
    const bytes = binary ? Math.max(0, Math.floor(encoded.length * 3 / 4) - padding) : new TextEncoder().encode(content).byteLength;
    const lines = binary ? 0 : content ? content.split(/\r\n|\n|\r/).length : 0;
    const branch = index === entries.length - 1 ? "└─" : "├─";
    return binary ? `${branch} ${relative} · binary artifact · approximately ${bytes} bytes` : `${branch} ${relative} · ${lines} lines · ${bytes} bytes`;
  }).join("\n");
}

async function patchVirtualFile(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const filename = resolveVirtualPath(args.path, files);
  if (typeof args.find !== "string" || !args.find || args.find.length > 4_000) throw new Error("Provide the exact text to find (1–4,000 characters).");
  if (typeof args.content !== "string" || args.content.length > 8_000) throw new Error("Replacement content must be text (up to 8,000 characters).");
  const current = files.get(filename);
  const first = current.indexOf(args.find);
  if (first < 0) throw new Error(`The exact target text was not found in ${filename}; no changes were made.`);
  if (current.indexOf(args.find, first + args.find.length) >= 0) throw new Error(`The exact target text occurs more than once in ${filename}; no changes were made.`);
  const updated = `${current.slice(0, first)}${args.content}${current.slice(first + args.find.length)}`;
  files.set(filename, updated);
  assertWorkspaceMap(files);
  await context.saveWorkspace?.([...files].map(([path, content]) => ({ filename: path, content })));
  const artifact = virtualFileArtifact(filename, updated);
  return {
    content: `Applied one unique exact-text patch to ${filename}. The updated file is saved in this browser's virtual workspace; unrelated files were not changed.`,
    summary: `Patched ${filename}`,
    query: filename,
    artifacts: artifact ? [artifact] : [],
  };
}

async function inspectWorkspace(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const directory = args.path ? safeVirtualPath(args.path) : "";
  const prefix = directory ? `${directory}/` : "";
  const entries = [...files].filter(([filename]) => filename.startsWith(prefix));
  if (directory && !entries.length) throw new Error(`Virtual workspace directory not found: ${directory}`);
  const tree = compactWorkspaceTree(new Map(entries), directory);
  return {
    content: `${directory ? `${directory}/` : ""}Workspace tree · ${entries.length} file${entries.length === 1 ? "" : "s"}\n${tree}`,
    summary: `${entries.length} virtual file${entries.length === 1 ? "" : "s"} inspected`,
    query: directory || "Virtual workspace",
  };
}

async function exportVirtualFile(args, context) {
  const requested = safeVirtualPath(args.path);
  const extension = requested.slice(requested.lastIndexOf(".")).toLowerCase();
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const filename = extension === ".zip" ? requested : resolveVirtualPath(requested, files);
  const savedContent = files.get(filename);
  if (extension === ".zip" && typeof savedContent === "string" && savedContent.startsWith("base64:")) {
    return { content: `Prepared the saved ZIP ${filename} for a browser download.`, summary: `${filename} ready to download`, query: filename, artifacts: [virtualFileArtifact(filename, savedContent)] };
  }
  if (extension === ".zip") {
    const sourceFiles = new Map([...files].filter(([, content]) => !content.startsWith("base64:")));
    const zipped = await makeZip(sourceFiles, filename, context);
    return {
      content: zipped.content || `Packaged ${sourceFiles.size} virtual-workspace text files as ${filename}.`,
      summary: zipped.summary || "Virtual workspace ZIP ready",
      query: filename,
      artifacts: Array.isArray(zipped.artifacts) ? zipped.artifacts : [],
    };
  }
  if (typeof savedContent !== "string") throw new Error(`Virtual file not found: ${filename}`);
  const artifact = virtualFileArtifact(filename, savedContent);
  if (!artifact) throw new Error("Download supports common text, image, PDF, and ZIP files stored in the virtual workspace.");
  return {
    content: `Prepared ${filename} from the browser's saved virtual workspace.`,
    summary: `${filename} ready to download`,
    query: filename,
    artifacts: [artifact],
  };
}

function virtualWorkspaceKey(context) {
  return String(context.workspaceId || "default").slice(0, 160);
}

function workspaceDirectorySet(context, files) {
  const key = virtualWorkspaceKey(context);
  let directories = VIRTUAL_DIRECTORIES.get(key);
  if (!directories) { directories = new Set(); VIRTUAL_DIRECTORIES.set(key, directories); }
  for (const filename of files.keys()) {
    const parts = filename.split("/");
    for (let index = 1; index < parts.length; index++) directories.add(parts.slice(0, index).join("/"));
  }
  return directories;
}

function workspaceEnvironment(context) {
  const key = virtualWorkspaceKey(context);
  let environment = VIRTUAL_ENVIRONMENT.get(key);
  if (!environment) {
    environment = new Map([["PATH", "/usr/local/bin:/usr/bin:/bin"]]);
    VIRTUAL_ENVIRONMENT.set(key, environment);
  }
  return environment;
}

function workspaceInstalledTools(context) {
  const key = virtualWorkspaceKey(context);
  let installed = VIRTUAL_INSTALLED_TOOLS.get(key);
  if (!installed) { installed = new Set(); VIRTUAL_INSTALLED_TOOLS.set(key, installed); }
  return installed;
}

const VIRTUAL_BUILTIN_COMMANDS = new Set([
  "ls", "dir", "pwd", "cd", "cat", "head", "tail", "wc", "grep", "awk", "sed", "sort", "uniq", "find", "mkdir", "rm", "unlink", "cp", "mv", "touch", "echo", "printf", "env", "export",
  "whoami", "uname", "date", "base64", "sha256sum", "curl", "wget", "git", "zip", "unzip", "jq", "which", "command", "apt", "apt-get", "apk", "brew",
  "node", "js", "javascript", "npm", "npx", "python", "python3", "pip", "pip3", "lua", "help",
]);

const PACKAGE_BINARIES = new Map([
  ["python", "python"], ["python3", "python3"], ["python3-pip", "pip3"], ["node", "node"], ["nodejs", "node"], ["npm", "npm"], ["npx", "npx"],
  ["curl", "curl"], ["wget", "wget"], ["git", "git"], ["jq", "jq"], ["zip", "zip"], ["unzip", "unzip"],
  ["bash", "bash"], ["busybox", "busybox"], ["coreutils", "coreutils"], ["findutils", "find"], ["grep", "grep"],
]);

function normalizePackageName(value) {
  const name = String(value || "").split(/[=@]/, 1)[0].toLowerCase();
  return PACKAGE_BINARIES.get(name) || name;
}

function runVirtualPackageManager(tokens, installedTools) {
  const manager = tokens[0].toLowerCase();
  const subcommand = tokens[1]?.toLowerCase() || "";
  if (["apt", "apt-get"].includes(manager) && ["update", "upgrade", "autoremove", "clean"].includes(subcommand)) {
    return { content: `Virtual ${manager} ${subcommand} completed. No host operating system or device files were changed.`, summary: `Virtual ${manager} ${subcommand} complete` };
  }
  const installCommand = manager === "apk" ? "add" : "install";
  if (subcommand !== installCommand && !(manager === "brew" && subcommand === "install")) {
    throw new Error(`Virtual ${manager} supports ${installCommand} <package> only; it never invokes a host package manager.`);
  }
  const packages = tokens.slice(2).filter(value => !["-y", "-q", "-qq", "--yes", "--assume-yes", "--no-install-recommends", "--no-cache", "--quiet"].includes(value));
  if (!packages.length || packages.length > 12 || packages.some(name => !/^[A-Za-z0-9][A-Za-z0-9+._=-]{0,80}$/.test(name))) {
    throw new Error(`Use ${manager} ${installCommand} with up to 12 simple public package names; no host shell or credentials are available.`);
  }
  const binaries = [...new Set(packages.map(normalizePackageName))];
  for (const binary of binaries) installedTools.add(binary);
  return {
    content: `Virtual package manager marked ${binaries.join(", ")} as installed/available in this chat's in-browser PATH. This is an isolated simulation; no host OS or device files were changed.`,
    summary: `${binaries.length} virtual package${binaries.length === 1 ? "" : "s"} installed`,
  };
}

async function saveVirtualWorkspace(files, context) {
  assertWorkspaceMap(files);
  await context.saveWorkspace?.([...files].map(([filename, content]) => ({ filename, content })));
}

function safeTextValue(value, maxLength, label, allowEmpty = false) {
  const range = allowEmpty ? `at most ${maxLength}` : `1–${maxLength}`;
  if (typeof value !== "string" || value.length > maxLength || (!allowEmpty && !value.trim())) throw new Error(`${label} must be text containing ${range} characters.`);
  return value;
}

async function createWorkspaceFile(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const filename = safeVirtualPath(args.path);
  const content = safeTextValue(args.content, 12_000, "File contents", true);
  if (args.overwrite === false && files.has(filename)) throw new Error(`Virtual file already exists: ${filename}`);
  files.set(filename, content);
  assertWorkspaceMap(files);
  workspaceDirectorySet(context, files);
  await saveVirtualWorkspace(files, context);
  const artifact = virtualFileArtifact(filename, content);
  return { content: `Created ${filename} in this browser's virtual workspace.`, summary: `Created ${filename}`, query: filename, artifacts: artifact ? [artifact] : [] };
}

async function readWorkspaceFile(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const filename = resolveVirtualPath(args.path, files);
  const content = files.get(filename);
  if (content.startsWith("base64:")) return { content: `${filename} · ${virtualFileDisplay(filename, content)}`, summary: `Located binary file ${filename}`, query: filename };
  const lines = redactCredentialContext(content).split(/\r\n|\n|\r/);
  const start = Number.isInteger(args.startLine) ? args.startLine : 1;
  const end = Number.isInteger(args.endLine) ? args.endLine : lines.length;
  if (start < 1 || end < start) throw new Error("Choose a valid inclusive line range.");
  const selected = lines.slice(start - 1, Math.min(end, lines.length));
  return { content: `${filename} · lines ${start}-${Math.min(end, lines.length)} of ${lines.length}\n${displayText(selected.join("\n"))}`, summary: `Read ${filename}`, query: filename };
}

async function deleteWorkspacePath(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const directories = workspaceDirectorySet(context, files);
  const requested = safeVirtualPath(args.path);
  const filename = files.has(requested) || directories.has(requested) ? requested : resolveVirtualPath(requested, files);
  if (files.has(filename)) {
    files.delete(filename);
    directories.delete(filename);
    await saveVirtualWorkspace(files, context);
    return { content: `Deleted ${filename} from the browser virtual workspace.`, summary: `Deleted ${filename}`, query: filename };
  }
  const prefix = `${filename}/`;
  const children = [...files.keys()].filter(path => path.startsWith(prefix));
  const childDirectories = [...directories].filter(path => path.startsWith(prefix));
  if (!children.length && !childDirectories.length) throw new Error(`Virtual file or directory not found: ${filename}`);
  if (args.recursive !== true && children.length) throw new Error(`Directory ${filename} contains files. Use recursive=true only when the user has authorized deleting the entire subtree.`);
  for (const path of children) files.delete(path);
  directories.delete(filename);
  for (const path of childDirectories) directories.delete(path);
  await saveVirtualWorkspace(files, context);
  return { content: `Deleted ${filename}/ and ${children.length} nested file${children.length === 1 ? "" : "s"} from the browser virtual workspace.`, summary: `Deleted ${filename}/`, query: filename };
}

async function clearWorkspaceFiles(context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const count = files.size;
  await saveVirtualWorkspace(new Map(), context);
  const key = virtualWorkspaceKey(context);
  VIRTUAL_DIRECTORIES.delete(key);
  VIRTUAL_CWD.delete(key);
  VIRTUAL_ENVIRONMENT.delete(key);
  VIRTUAL_INSTALLED_TOOLS.delete(key);
  return {
    content: count ? `Cleared ${count} file${count === 1 ? "" : "s"} and all virtual directories from this chat's browser workspace.` : "The virtual workspace was already empty; its temporary directory and command state were reset.",
    summary: count ? `Cleared ${count} workspace file${count === 1 ? "" : "s"}` : "Workspace already empty",
    query: "Entire virtual workspace",
  };
}

async function searchWorkspaceGrep(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const query = safeTextValue(args.query, 240, "Search text");
  const directories = workspaceDirectorySet(context, files);
  let requestedPath = args.path ? safeVirtualPath(args.path) : "";
  if (requestedPath && !files.has(requestedPath) && !directories.has(requestedPath)) requestedPath = resolveVirtualPath(requestedPath, files);
  const entries = [...files].filter(([filename]) => !requestedPath || filename === requestedPath || filename.startsWith(`${requestedPath}/`));
  if (requestedPath && !entries.length) throw new Error(`No virtual workspace file or directory matched ${requestedPath}.`);
  const needle = args.caseSensitive === true ? query : query.toLowerCase();
  const matches = [];
  for (const [filename, content] of entries) {
    if (content.startsWith("base64:")) continue;
    redactCredentialContext(content).split(/\r\n|\n|\r/).forEach((line, index) => {
      const candidate = args.caseSensitive === true ? line : line.toLowerCase();
      if (candidate.includes(needle) && matches.length < 100) matches.push(`${filename}:${index + 1}:${line}`);
    });
  }
  return { content: displayText(matches.join("\n") || `No matches for ${JSON.stringify(query)}.`, 6_500), summary: `${matches.length} workspace match${matches.length === 1 ? "" : "es"}`, query };
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = String(text);
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') { field += '"'; index++; }
      else if (character === '"') quoted = false;
      else field += character;
    } else if (character === '"' && field.length === 0) quoted = true;
    else if (character === ",") { row.push(field); field = ""; }
    else if (character === "\n" || character === "\r") {
      if (character === "\r" && source[index + 1] === "\n") index++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += character;
  }
  if (quoted) throw new Error("CSV input ended inside a quoted field.");
  if (field.length || row.length) { row.push(field); rows.push(row); }
  if (rows.at(-1)?.length === 1 && rows.at(-1)[0] === "") rows.pop();
  return rows;
}

function csvText(rows) {
  return rows.map(row => row.map(value => `"${String(value ?? "").replaceAll('"', '""')}"`).join(",")).join("\r\n");
}

function parseJsonInput(input) {
  try { return JSON.parse(input); }
  catch { throw new Error("The supplied JSON is invalid."); }
}

function jsonToCsv(value) {
  const rows = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : null;
  if (!rows || rows.length > 1_000 || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) throw new Error("json_to_csv expects an object or an array of at most 1,000 flat objects.");
  const headers = [...new Set(rows.flatMap(row => Object.keys(row)))];
  if (!headers.length || headers.length > 50) throw new Error("JSON-to-CSV needs 1–50 object properties.");
  const values = [headers, ...rows.map(row => headers.map(key => {
    const value = row[key];
    return value && typeof value === "object" ? JSON.stringify(value) : value ?? "";
  }))];
  return csvText(values);
}

function csvToJson(input) {
  const rows = parseCsv(input);
  const headers = rows.shift()?.map(header => header.trim());
  if (!headers?.length || headers.length > 50 || headers.some(header => !header) || new Set(headers).size !== headers.length) throw new Error("CSV needs 1–50 unique, non-empty header columns.");
  if (rows.length > 1_000) throw new Error("CSV conversion is limited to 1,000 data rows.");
  if (rows.some(row => row.length !== headers.length)) throw new Error("Each CSV row must match the header column count.");
  return rows.map(row => Object.fromEntries(headers.map((key, index) => [key, row[index]])));
}

async function transformJsonCsv(args, context) {
  const input = safeTextValue(args.input, 24_000, "JSON/CSV input");
  const files = normalizeVirtualFiles(context.workspaceFiles);
  let output;
  let data;
  if (args.operation === "json_to_csv") output = jsonToCsv(parseJsonInput(input));
  else if (args.operation === "csv_to_json") output = JSON.stringify(csvToJson(input), null, 2);
  else if (args.operation === "validate_json") {
    data = parseJsonInput(input);
    const targets = Array.isArray(data) ? data : [data];
    for (const item of targets) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("validate_json expects a JSON object or an array of objects.");
      const missing = (args.requiredKeys || []).filter(key => !Object.hasOwn(item, key));
      if (missing.length) throw new Error(`JSON object is missing required key${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`);
    }
    output = JSON.stringify(data, null, 2);
  } else if (args.operation === "query_json") {
    data = parseJsonInput(input);
    const path = String(args.selector || "").split(".").filter(Boolean);
    if (!path.length || path.length > 20 || path.some(key => ["__proto__", "prototype", "constructor"].includes(key))) throw new Error("query_json needs a safe dot-separated selector.");
    let selected = data;
    for (const key of path) selected = selected !== null && typeof selected === "object" ? selected[key] : undefined;
    if (selected === undefined) throw new Error("The JSON selector did not match any value.");
    output = JSON.stringify(selected, null, 2);
  } else if (args.operation === "filter_json") {
    data = parseJsonInput(input);
    if (!Array.isArray(data) || data.length > 1_000) throw new Error("filter_json expects an array of at most 1,000 objects.");
    const field = safeTextValue(args.field, 180, "Filter field");
    output = JSON.stringify(data.filter(row => row && typeof row === "object" && !Array.isArray(row) && String(row[field] ?? "") === String(args.equals ?? "")), null, 2);
  } else if (args.operation === "filter_csv") {
    const rows = parseCsv(input);
    const headers = rows.shift()?.map(header => header.trim());
    if (!headers?.length || headers.length > 50 || new Set(headers).size !== headers.length) throw new Error("CSV needs unique header columns.");
    const field = safeTextValue(args.field, 180, "Filter column");
    const columnIndex = headers.indexOf(field);
    if (columnIndex < 0) throw new Error(`CSV does not contain column ${field}.`);
    const filtered = rows.filter(row => row[columnIndex] === String(args.equals ?? ""));
    output = csvText([headers, ...filtered]);
  } else throw new Error("Choose a supported JSON/CSV transformation.");

  if (output.length > 24_000) throw new Error("Transformed output is limited to 24,000 characters.");
  let artifact;
  const extension = args.operation.includes("csv") ? "csv" : "json";
  const filename = args.outputFilename ? safeVirtualPath(args.outputFilename) : `transformed.${extension}`;
  const mediaType = extension === "csv" ? "text/csv;charset=utf-8" : "application/json";
  artifact = textToArtifact(output, filename.split("/").at(-1), mediaType);
  if (args.save) {
    if (!args.outputFilename) throw new Error("Provide outputFilename when save=true.");
    files.set(filename, output);
    assertWorkspaceMap(files);
    await saveVirtualWorkspace(files, context);
  }
  return { content: `Transformation ${args.operation} completed${args.save ? ` and saved to ${filename}` : ""}.\n\n${displayText(output, 6_500)}`, summary: `${args.operation} complete`, query: args.save ? filename : args.operation, artifacts: [artifact] };
}

function safeHtmlCheck(source) {
  const voidTags = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  const stack = [];
  for (const token of String(source).matchAll(/<!--[\s\S]*?-->|<![^>]*>|<\/?[A-Za-z][^>]*>/g)) {
    const tag = token[0];
    if (tag.startsWith("<!--") || tag.startsWith("<!")) continue;
    const match = tag.match(/^<(\/)?([A-Za-z][\w:-]*)/);
    if (!match) continue;
    const closing = Boolean(match[1]);
    const name = match[2].toLowerCase();
    if (closing) {
      const last = stack.pop();
      if (last !== name) throw new Error(`HTML closing tag </${name}> does not match ${last ? `<${last}>` : "an open element"}.`);
    } else if (!voidTags.has(name) && !/\/\s*>$/.test(tag)) stack.push(name);
  }
  if (stack.length) throw new Error(`HTML contains unclosed tag${stack.length === 1 ? "" : "s"}: ${stack.slice(-5).map(name => `<${name}>`).join(", ")}`);
  return "Basic HTML tag-balance check passed.";
}

function safeCssCheck(source) {
  const text = String(source).replace(/\/\*[\s\S]*?\*\//g, " ");
  const stack = [];
  let quote = "";
  let escaping = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (escaping) { escaping = false; continue; }
    if (quote && character === "\\") { escaping = true; continue; }
    if (quote) { if (character === quote) quote = ""; continue; }
    if (character === "'" || character === '"') quote = character;
    else if (character === "{") stack.push(index);
    else if (character === "}" && !stack.pop()) throw new Error("CSS contains a closing brace without a matching opening brace.");
  }
  if (quote || stack.length) throw new Error("CSS contains an unfinished string or unbalanced braces.");
  return "Basic CSS string/brace check passed.";
}

async function formatAndLintCode(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const filename = args.path ? resolveVirtualPath(args.path, files) : "";
  let source = args.content;
  if (filename) source = files.get(filename);
  source = safeTextValue(source, 12_000, "Code source", true);
  const redactedSource = redactCredentialContext(source);
  if (args.save === true && redactedSource !== source) throw new Error("This source contains credential-like values; they were not formatted or saved to avoid using or altering secrets.");
  source = redactedSource;
  const language = String(args.language || "").toLowerCase();
  if (!["json", "js", "javascript", "html", "css", "lua", "luau"].includes(language)) throw new Error("Choose JSON, JavaScript, HTML, CSS, Lua, or Luau.");
  let formatted = source.trim() ? `${source.trim()}\n` : "";
  let lintResult;
  if (language === "json") {
    formatted = `${JSON.stringify(parseJsonInput(source), null, 2)}\n`;
    lintResult = "Valid JSON.";
  } else if (["js", "javascript"].includes(language)) {
    await context.runJavaScript(`new Function(${JSON.stringify(source)}); console.log("JavaScript syntax check passed.");`, { signal: context.signal, timeoutMs: 8_000 });
    lintResult = "JavaScript syntax check passed in an isolated Worker.";
  } else if (language === "html") lintResult = safeHtmlCheck(source);
  else if (language === "css") lintResult = safeCssCheck(source);
  else lintResult = await context.lintLua(source, { signal: context.signal, timeoutMs: 15_000 });
  if (args.save) {
    if (!filename) throw new Error("Provide path when save=true.");
    files.set(filename, formatted);
    assertWorkspaceMap(files);
    await saveVirtualWorkspace(files, context);
  }
  const extension = language === "javascript" ? "js" : language;
  const mediaType = TEXT_DOWNLOAD_TYPES.get(`.${extension}`) || "text/plain";
  const artifact = textToArtifact(formatted, filename ? filename.split("/").at(-1) : `formatted.${extension}`, mediaType);
  return { content: `${lintResult}${args.save ? ` Saved formatted text to ${filename}.` : ""}\n\n${displayText(formatted)}`, summary: `${language} check passed`, query: filename || language, artifacts: [artifact] };
}

async function testRegex(args, context) {
  const pattern = safeTextValue(args.pattern, 500, "Regular expression");
  const text = safeTextValue(args.text, 10_000, "Regex input", true);
  const flags = String(args.flags || "");
  if (!/^[gimsuy]*$/.test(flags) || new Set(flags).size !== flags.length) throw new Error("Regex flags must be unique g, i, m, s, u, or y letters.");
  const script = `const re=new RegExp(${JSON.stringify(pattern)},${JSON.stringify(flags)});const text=${JSON.stringify(text)};const matches=[];let m;while((m=re.exec(text))&&matches.length<100){matches.push({match:m[0],index:m.index,groups:Array.from(m).slice(1)});if(m[0]==="")re.lastIndex++;}console.log(JSON.stringify(matches));`;
  const output = await context.runJavaScript(script, { signal: context.signal, timeoutMs: 3_000 });
  return { content: `Regular expression completed in an isolated Worker. Matches (untrusted input):\n${displayText(output, 6_500)}`, summary: "Regex test complete", query: pattern };
}

function fileExtension(path) {
  return path.match(/\.[^.]+$/)?.[0]?.toLowerCase() || "";
}

async function generateWorkspaceDownload(args, context) {
  const filename = String(args.filename || "download.txt").split(/[\\/]/).at(-1) || "download.txt";
  if (args.includeWorkspace) {
    const files = normalizeVirtualFiles(context.workspaceFiles);
    const sourceFiles = new Map([...files].filter(([, content]) => !content.startsWith("base64:")));
    const zipped = await makeZip(sourceFiles, filename.endsWith(".zip") ? filename : `${filename}.zip`, context);
    return { content: zipped.content || `Workspace ZIP prepared as ${filename}.`, summary: zipped.summary || "Workspace download ready", query: filename, artifacts: zipped.artifacts || [] };
  }
  if (args.path) return exportVirtualFile({ path: args.path }, context);
  const content = safeTextValue(args.content, 24_000, "Download content", true);
  if (content === "") throw new Error("Provide content, a workspace path, or includeWorkspace=true.");
  const extension = fileExtension(filename);
  const expectedType = TEXT_DOWNLOAD_TYPES.get(extension);
  let mediaType;
  if (expectedType) {
    mediaType = String(args.mediaType || expectedType);
    if (mediaType.toLowerCase().split(";")[0] !== expectedType.toLowerCase().split(";")[0]) throw new Error("Choose a media type that matches the download filename extension.");
  } else {
    try { mediaType = safeTextFileMediaType(filename, args.mediaType || ""); }
    catch (error) {
      if (NON_TEXT_DOWNLOAD_EXTENSIONS.has(extension) || VIRTUAL_DOWNLOAD_TYPES.has(extension)) {
        throw new Error("Choose a downloadable text extension or a safe custom text extension; binary and format-specific files need their dedicated generator.");
      }
      throw error;
    }
  }
  const artifact = textToArtifact(content, filename, mediaType);
  return { content: `Prepared ${filename} for download and saved a local copy in this browser chat.`, summary: `${filename} ready`, query: filename, artifacts: [artifact] };
}

async function saveMemoryNote(args, context) {
  const note = safeTextValue(args.note, 500, "Chat memory note");
  if (/(?:api[ _-]?key|access[ _-]?token|\btoken\b|\bsecret\b|\bpassword\b|\bpasswd\b|\bauthorization\b|\bcredential\b|private[ _-]?key)/i.test(note)) throw new Error("Chat memory cannot contain credentials, API keys, tokens, or secrets.");
  const current = Array.isArray(context.memoryNotes) ? context.memoryNotes.filter(value => typeof value === "string").slice(-20) : [];
  if (current.includes(note)) {
    await context.saveMemoryNotes?.(current);
    return { content: "That non-secret note is already saved in this chat and has been synchronized with the signed-in account memory.", summary: "Memory note already saved", query: "Account memory" };
  }
  const next = [...current, note].slice(-20);
  if (next.reduce((total, value) => total + value.length, 0) > 10_000) throw new Error("Saved chat notes are limited to 10,000 characters total.");
  await context.saveMemoryNotes?.(next);
  return { content: "Saved the user-authorized, non-secret note in this browser chat and the signed-in account's persistent memory. It will be included as untrusted context in later website chats for this account.", summary: "Account memory note saved", query: "Account memory" };
}

function currentDateTime(args) {
  const timeZone = String(args.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC").trim();
  let formatter;
  try { formatter = new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "full", timeStyle: "long", timeZoneName: "longOffset" }); }
  catch { throw new Error("Enter a valid IANA time zone, such as Asia/Kolkata or UTC."); }
  const now = new Date();
  const local = formatter.format(now);
  const timeZoneName = new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "long" }).formatToParts(now).find(part => part.type === "timeZoneName")?.value || timeZone;
  const offset = new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "shortOffset" }).formatToParts(now).find(part => part.type === "timeZoneName")?.value || "unknown";
  return { content: `Current time\nUTC: ${now.toISOString()}\n${timeZone} (${timeZoneName}): ${local}\nUTC offset: ${offset}`, summary: "Current date/time returned", query: timeZone };
}

function parseSafePublicUrl(value) {
  const url = normalizePublicUrl(value);
  for (const [key] of url.searchParams) if (/(?:api.?key|token|secret|password|passwd|authorization|credential)/i.test(key)) throw new Error("Public browser fetches cannot include secret-like query parameters.");
  return url;
}

async function fetchPublicUrl(urlValue, { destination = "", files, context } = {}) {
  const url = parseSafePublicUrl(urlValue);
  const { response, bytes } = await fetchBytes(url.href, {
    timeoutMs: 8_000,
    maxBytes: 256_000,
    signal: context.signal,
    redirect: "error",
    allowHttpErrors: true,
    fetchImpl: context.fetchImpl || fetch,
    headers: { accept: "text/plain, text/markdown, text/html, application/json, application/xml;q=0.9, */*;q=0.1" },
  });
  if (response.redirected || response.status >= 300 && response.status < 400) throw new Error("Public browser fetches do not follow redirects.");
  if (response.url) {
    const finalUrl = parseSafePublicUrl(response.url);
    if (finalUrl.origin !== url.origin) throw new Error("The response came from a different origin and was not accepted.");
  }
  const mediaType = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  let text = "";
  let binary = false;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    binary = text.includes("\u0000");
  } catch { binary = true; }
  if (binary) text = `base64:${btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""))}`;
  if (destination) {
    const filename = safeVirtualPath(destination);
    if (text.length > 24_000) throw new Error("Downloaded workspace files are limited to 24,000 characters.");
    files.set(filename, text);
    assertWorkspaceMap(files);
    await saveVirtualWorkspace(files, context);
    return { output: `Saved HTTP ${response.status} response (${bytes.byteLength} bytes, ${mediaType || "unknown type"}) to ${filename}.`, filename, status: response.status };
  }
  if (binary) throw new Error("The response is binary. Use wget URL -O path to save it in the virtual workspace.");
  return { output: `HTTP ${response.status}${mediaType ? ` · ${mediaType}` : ""}\n${displayText(text)}`, body: text, status: response.status, mediaType };
}

async function runCurlOrWget(command, tokens, files, context) {
  const argumentsList = tokens.slice(1);
  let outputPath = "";
  let url = "";
  const rest = [];
  for (let index = 0; index < argumentsList.length; index++) {
    const token = argumentsList[index];
    if (["-o", "-O", "--output", "--output-document"].includes(token)) {
      if (outputPath || !argumentsList[index + 1]) throw new Error("Provide one output filename after -o or -O.");
      outputPath = argumentsList[++index];
    } else if (token.startsWith("--output-document=")) outputPath = token.slice("--output-document=".length);
    else if (["-s", "--silent", "-q", "--quiet"].includes(token)) continue;
    else if (token.startsWith("-")) throw new Error("Only one public GET URL and an optional -o/-O output path are supported; redirects (including -L), headers, credentials, and other curl/wget flags are disabled.");
    else if (!url) url = token;
    else rest.push(token);
  }
  if (!url || rest.length) throw new Error(`${command} needs exactly one public URL.`);
  if (command === "wget" && !outputPath) {
    const parsed = parseSafePublicUrl(url);
    outputPath = parsed.pathname.split("/").filter(Boolean).at(-1) || "download.txt";
  }
  if (outputPath) outputPath = workingDirectoryPath(outputPath, context);
  const result = await fetchPublicUrl(url, { destination: outputPath, files, context });
  const errorStatus = result.status >= 400;
  return {
    content: result.output,
    rawOutput: outputPath ? "" : String(result.body || ""),
    stdout: outputPath ? "" : String(result.body || ""),
    stderr: outputPath ? result.output : errorStatus ? `curl: HTTP ${result.status}` : "",
    exitCode: errorStatus ? 22 : 0,
    ok: !errorStatus,
    error: errorStatus ? `HTTP ${result.status}` : "",
    summary: outputPath ? `Downloaded ${outputPath}` : `HTTP ${result.status}`,
    query: url,
  };
}

async function cloneGithubSnapshot(tokens, files, context) {
  const args = tokens.slice(2);
  const rawUrl = args.find(value => /^https:\/\//i.test(value));
  if (!rawUrl) throw new Error("Use git clone https://github.com/owner/repository[.git] [destination].");
  let branch = "";
  let destination = "";
  for (let index = 0; index < args.length; index++) {
    const token = args[index];
    if (token === rawUrl) continue;
    if (["--branch", "-b"].includes(token)) {
      branch = args[++index] || "";
      if (!branch || !/^[A-Za-z0-9._/-]{1,120}$/.test(branch)) throw new Error("git clone supports one simple public branch or tag name.");
    } else if (token === "--depth") {
      if (args[++index] !== "1") throw new Error("Only git clone --depth 1 is supported.");
    } else if (token === "--single-branch") continue;
    else if (token.startsWith("-")) throw new Error("Only public GitHub clone URLs, --branch, --single-branch, and --depth 1 are supported.");
    else if (!destination) destination = token;
    else throw new Error("git clone accepts one repository URL and an optional destination path.");
  }
  let remote;
  try { remote = new URL(rawUrl); } catch { throw new Error("Enter a valid public GitHub repository URL."); }
  if (remote.protocol !== "https:" || remote.hostname.toLowerCase() !== "github.com" || remote.username || remote.password || remote.search || remote.hash || remote.port) throw new Error("git clone accepts public HTTPS GitHub repository URLs only; credentials and extra URL data are blocked.");
  const parts = remote.pathname.split("/").filter(Boolean);
  if (parts.length !== 2 || !/^[A-Za-z0-9_.-]{1,100}$/.test(parts[0]) || !/^[A-Za-z0-9_.-]{1,100}(?:\.git)?$/.test(parts[1])) throw new Error("Use a simple GitHub owner/repository URL.");
  const owner = parts[0];
  const repository = parts[1].replace(/\.git$/i, "");
  const root = workingDirectoryPath(destination || repository, context);
  const fetchJson = async url => {
    const { response, bytes } = await fetchBytes(url, {
      timeoutMs: 8_000, maxBytes: 600_000, signal: context.signal, redirect: "error", fetchImpl: context.fetchImpl || fetch,
      headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    });
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}: ${String(value.message || "request failed").slice(0, 160)}`);
    return value;
  };
  const repositoryInfo = await fetchJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`);
  const ref = branch || String(repositoryInfo.default_branch || "main");
  const tree = await fetchJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  if (!Array.isArray(tree.tree)) throw new Error("GitHub did not return a repository tree.");
  const candidates = tree.tree.filter(entry => {
    if (entry?.type !== "blob" || !Number.isFinite(Number(entry.size)) || entry.size > 12_000) return false;
    const path = String(entry.path || "");
    const extension = fileExtension(path);
    return TEXT_REPOSITORY_EXTENSIONS.has(extension) && !path.split("/").some(part => [".git", "node_modules", "dist", "build"].includes(part)) && !/(?:^|\/)\.env(?:\.|$)|(?:secret|credential|private[-_]?key)/i.test(path);
  }).slice(0, 100);
  if (!candidates.length) throw new Error("The public repository contains no small, supported text files to clone into this virtual workspace.");
  const selected = [];
  let plannedBytes = 0;
  for (const entry of candidates) {
    if (selected.length >= 50 || plannedBytes + Number(entry.size) > 24_000) continue;
    selected.push(entry);
    plannedBytes += Number(entry.size);
  }
  const cloned = [];
  for (let offset = 0; offset < selected.length; offset += 5) {
    const batch = selected.slice(offset, offset + 5);
    const results = await Promise.all(batch.map(async entry => {
      const path = String(entry.path).split("/").map(encodeURIComponent).join("/");
      const branchPath = String(ref).split("/").map(encodeURIComponent).join("/");
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/${branchPath}/${path}`;
      const { response, bytes } = await fetchBytes(rawUrl, { timeoutMs: 8_000, maxBytes: 12_000, signal: context.signal, redirect: "error", fetchImpl: context.fetchImpl || fetch, headers: { accept: "text/plain" } });
      if (!response.ok) return null;
      try {
        const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (content.includes("\u0000")) return null;
        return [safeVirtualPath(`${root}/${entry.path}`), content];
      } catch { return null; }
    }));
    cloned.push(...results.filter(Boolean));
  }
  if (!cloned.length) throw new Error("The GitHub repository could not be read as public UTF-8 text.");
  for (const [filename] of cloned) if (files.has(filename)) throw new Error(`git clone would overwrite existing virtual-workspace file ${filename}; choose another destination.`);
  for (const [filename, content] of cloned) files.set(filename, content);
  assertWorkspaceMap(files);
  workspaceDirectorySet(context, files);
  await saveVirtualWorkspace(files, context);
  const completeness = tree.truncated || candidates.length > selected.length ? " (lightweight snapshot; additional files can be added within available browser storage)" : " (public source snapshot; no Git history or credentials are downloaded)";
  return { content: `Cloned ${owner}/${repository}@${ref} into ${root}/ as ${cloned.length} public text files${completeness}.`, summary: `${cloned.length} GitHub files cloned`, query: remote.href };
}

async function runPythonCommand(tokens, args, files, context) {
  const command = tokens[0].toLowerCase();
  if (command === "pip" || command === "pip3") {
    if (tokens[1] !== "install") throw new Error("The browser Python runtime supports pip install <package> only; network access is limited to public PyPI packages and credentials are not accepted.");
    const names = tokens.slice(2);
    if (!names.length || names.length > 10 || names.some(name => !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}(?:==[0-9][A-Za-z0-9.+_-]{0,40})?$/.test(name))) throw new Error("Use pip install with up to 10 simple public PyPI package names, optionally pinned with ==version.");
    const output = await context.runPython("print('Installed packages: " + names.join(", ").replace(/['\\\\]/g, "") + "')", { packages: names, signal: context.signal, timeoutMs: 120_000 });
    return { content: `Pyodide package install completed in an isolated Worker.\n${displayText(output)}`, rawOutput: String(output || ""), exitCode: 0, summary: `${names.length} Python package${names.length === 1 ? "" : "s"} installed`, query: names.join(", ") };
  }
  const operands = tokens.slice(1);
  let path = String(args.path || "");
  let source = String(args.code || "");
  while (operands[0]?.startsWith("-") && operands[0] !== "-c") {
    const option = operands.shift();
    if (["-u", "--unbuffered", "-B", "--dont-write-bytecode", "-q", "--quiet"].includes(option) || /^-[uBq]+$/.test(option)) continue;
    throw new Error(`The browser Python runner does not support option ${JSON.stringify(option)}; use python -c or a workspace script file.`);
  }
  if (operands[0] === "-c") {
    operands.shift();
    source = source || operands.join(" ");
    operands.length = 0;
    path = "";
  } else {
    if (!path) path = operands.shift() || "";
    else if (operands[0] === path) operands.shift();
    if (!source && path) {
      const filename = resolveWorkingFile(path, files, context);
      source = files.get(filename);
    }
    if (operands.length) throw new Error("The browser Python runner does not pass command-line arguments to scripts; read inputs from virtual workspace files instead.");
  }
  if (!source) throw new Error("Use python <file.py>, python -c 'print(1 + 1)', or supply code.");
  source = rejectSecretBearingCode(source);
  const pythonInputFiles = textFilesForPythonSandbox(files);
  let execution;
  try {
    execution = await context.runPython(source, { input: { files: pythonInputFiles }, workspaceMode: true, signal: context.signal, timeoutMs: 90_000 });
  } catch (error) {
    const stdout = String(error?.stdout || "").slice(-20_000);
    const diagnosticParts = [];
    for (const part of [String(error?.message || "").trim(), String(error?.stderr || "").trim()]) {
      if (!part || diagnosticParts.some(existing => existing === part || existing.includes(part))) continue;
      for (let index = diagnosticParts.length - 1; index >= 0; index--) {
        if (part.includes(diagnosticParts[index])) diagnosticParts.splice(index, 1);
      }
      diagnosticParts.push(part);
    }
    const stderr = (diagnosticParts.join("\n") || "Python execution failed without a diagnostic.").slice(-20_000);
    const diagnosticSource = diagnosticParts.join("\n") || stderr;
    const diagnostic = diagnosticSource.length > 1_000
      ? `${diagnosticSource.slice(0, 220)} … ${diagnosticSource.slice(-760)}`
      : diagnosticSource;
    const displayDiagnostic = value => {
      const text = String(value || "");
      if (text.length <= MAX_TOOL_OUTPUT) return text;
      const head = Math.floor(MAX_TOOL_OUTPUT / 3);
      return `${text.slice(0, head)}\n[…middle of diagnostic omitted…]\n${text.slice(-(MAX_TOOL_OUTPUT - head - 34))}`;
    };
    return {
      ok: false, error: diagnostic,
      content: `Python (Pyodide) failed in the isolated browser Worker.${stdout ? `\n\nstdout:\n${displayDiagnostic(stdout)}` : ""}${stderr ? `\n\nstderr:\n${displayDiagnostic(stderr)}` : ""}`,
      rawOutput: stdout, stdout, stderr, exitCode: 1, summary: "Python virtual-workspace script failed", query: path || "Python command",
    };
  }
  const output = typeof execution === "string" ? execution : String(execution?.output || "");
  const stderr = execution && typeof execution === "object" ? String(execution.stderr || "") : "";
  const returnedFiles = execution && typeof execution === "object" && execution.files && typeof execution.files === "object" && !Array.isArray(execution.files) ? execution.files : null;
  if (returnedFiles) {
    for (const filename of Object.keys(pythonInputFiles)) if (!Object.hasOwn(returnedFiles, filename)) files.delete(filename);
    for (const [rawFilename, content] of Object.entries(returnedFiles)) {
      if (typeof content !== "string") continue;
      const filename = safeVirtualPath(rawFilename);
      files.set(filename, content);
    }
    assertWorkspaceMap(files);
    await saveVirtualWorkspace(files, context);
  }
  const displayOutput = [output || "Python finished without printed output.", stderr ? `stderr:\n${stderr}` : ""].filter(Boolean).join("\n\n");
  return { content: `Python (Pyodide) ran in an isolated browser Worker.\n\n${displayText(displayOutput)}`, rawOutput: output, stdout: output, stderr, exitCode: 0, summary: "Python virtual-workspace script completed", query: path || "Python command" };
}

const NPM_PACKAGE_FETCH_SUBCOMMANDS = new Set(["install", "i", "add", "ci", "update", "up", "upgrade", "exec", "install-test", "install-ci-test", "pack", "dedupe"]);
const NPM_OPTIONS_WITH_VALUES = new Set(["--workspace", "-w", "--prefix", "--location", "--registry", "--cache", "--userconfig", "--globalconfig", "--script-shell", "--scope", "--loglevel", "--before", "--tag", "--otp", "--fetch-timeout", "--fetch-retries"]);

function npmPackageFetchSubcommand(tokens) {
  const command = String(tokens?.[0] || "").toLowerCase();
  if (command === "npx") return tokens.slice(1).some(token => !String(token).startsWith("-") && !["--version", "--help"].includes(String(token).toLowerCase())) ? "npx" : "";
  if (command !== "npm") return "";
  const protectedOperationAt = index => {
    const subcommand = String(tokens[index] || "").toLowerCase();
    const next = String(tokens[index + 1] || "").toLowerCase();
    if (subcommand === "audit" && next === "fix") return "audit fix";
    if (subcommand === "cache" && next === "add") return "cache add";
    return NPM_PACKAGE_FETCH_SUBCOMMANDS.has(subcommand) ? subcommand : "";
  };
  for (let index = 1; index < tokens.length; index++) {
    const token = String(tokens[index]);
    if (token === "--") return protectedOperationAt(index + 1);
    if (!token.startsWith("-")) return protectedOperationAt(index);
    const option = token.split("=", 1)[0];
    if (NPM_OPTIONS_WITH_VALUES.has(option) && !token.includes("=")) index++;
  }
  return "";
}

function npmPackageFetchRequests(segments) {
  const requests = [];
  for (const segment of segments) {
    for (const tokens of segment.commands) {
      const operation = npmPackageFetchSubcommand(tokens);
      if (!operation) continue;
      const command = tokens.join(" ");
      rejectSecretBearingCode(command);
      requests.push({ operation, command: redactCredentialContext(command).slice(0, 500) });
    }
  }
  return requests;
}

function npmInstallApprovalFailure(commands, reason) {
  const detail = reason || "npm package installation was not approved.";
  return {
    ok: false,
    error: detail,
    content: `No virtual CLI commands were run. ${detail}`,
    rawOutput: "",
    stdout: "",
    stderr: detail,
    exitCode: 1,
    summary: "npm installation not approved",
    query: commands.map(item => item.command).join("; ").slice(0, 240),
    artifacts: [],
  };
}

async function runWebContainerCommand(command, tokens, args, files, context, environment) {
  let commandArgs = tokens.slice(1);
  const installSubcommand = npmPackageFetchSubcommand([command, ...commandArgs]);
  const separatorIndex = commandArgs.indexOf("--");
  const npmOptions = separatorIndex < 0 ? commandArgs : commandArgs.slice(0, separatorIndex);
  if (installSubcommand && npmOptions.some(token => /^--ignore-scripts=(?:0|false|no|off)$/i.test(String(token)))) {
    throw new Error("npm lifecycle scripts must remain disabled for browser package downloads.");
  }
  const ignoreScriptsEnabled = npmOptions.some(token => String(token) === "--ignore-scripts" || /^--ignore-scripts=(?:1|true|yes|on)$/i.test(String(token)));
  if (installSubcommand && !ignoreScriptsEnabled) {
    if (command === "npx") commandArgs.unshift("--ignore-scripts");
    else {
      const subcommandIndex = commandArgs.findIndex(token => String(token).toLowerCase() === installSubcommand);
      commandArgs.splice(subcommandIndex < 0 ? (separatorIndex < 0 ? commandArgs.length : separatorIndex) : subcommandIndex + 1, 0, "--ignore-scripts");
    }
  }
  const sourcePath = args.path || "";
  if (command === "node" && sourcePath && !commandArgs.length) commandArgs = [resolveWorkingFile(sourcePath, files, context)];
  else if (command === "node" && commandArgs[0] && !commandArgs[0].startsWith("-")) commandArgs[0] = resolveWorkingFile(commandArgs[0], files, context);
  const result = await context.runWebContainer(command, commandArgs, {
    files, workspaceId: context.workspaceId, environment: Object.fromEntries(environment), signal: context.signal,
    timeoutMs: installSubcommand ? 120_000 : 30_000,
  });
  if (result?.files instanceof Map) {
    assertWorkspaceMap(result.files);
    await saveVirtualWorkspace(result.files, context);
  }
  const code = Number(result?.exitCode) || 0;
  const rawOutput = String(result?.output || "");
  return { content: `Browser WebContainer · ${command} · exit ${code}\n${displayText(rawOutput || "Command completed without output.")}`, rawOutput, exitCode: code, ok: code === 0, error: code === 0 ? "" : `${command} exited with status ${code}.`, summary: `${command} finished with exit ${code}`, query: [command, ...commandArgs].join(" ").slice(0, 240) };
}

async function runVirtualShellScript(tokens, files, context) {
  if (context.shellFallbackDepth > 0) throw new Error("Nested bash/sh invocations are disabled in the browser shell fallback.");
  let script = "";
  if (["-c", "-lc", "-cl"].includes(tokens[1])) script = tokens.slice(2).join(" ");
  else if (tokens[1] && !tokens[1].startsWith("-")) script = files.get(resolveVirtualPath(tokens[1], files)) || "";
  else throw new Error("The mobile/Safari shell fallback supports bash -c 'safe commands' or a virtual .sh script file.");
  if (!script.trim() || script.length > 500) throw new Error("The browser shell fallback needs a nonempty script up to 500 characters.");
  rejectSecretBearingCode(script);
  const safeLines = script.replace(/^#![^\r\n]*/, "").split(/\r\n|\n|\r/).map(line => line.trim()).filter(line => line && !line.startsWith("#"));
  const source = safeLines.join(" ; ");
  const segments = parseVirtualCommand(source);
  if (segments.some(segment => ["bash", "sh"].includes(segment.tokens[0].toLowerCase()))) throw new Error("Nested bash/sh invocations are disabled in the browser shell fallback.");
  const result = await runVirtualCli({ command: source }, {
    ...context,
    workspaceFiles: [...files].map(([filename, content]) => ({ filename, content })),
    shellFallbackDepth: 1,
  });
  return { ...result, rawOutput: result.rawOutput, summary: result.summary || "Safe browser shell fallback completed" };
}

async function runVirtualCliCommand(args, context, commandTokens, stdin = "") {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const additions = parseFileMap(args.files, "Virtual CLI files");
  for (const [filename, content] of additions) files.set(filename, content);
  const directories = workspaceDirectorySet(context, files);
  const environment = workspaceEnvironment(context);
  const installedTools = workspaceInstalledTools(context);
  if (additions.size) await saveVirtualWorkspace(files, context);
  const tokens = commandTokens;
  const command = tokens[0].toLowerCase();
  const path = args.path ? String(args.path) : "";
  const inputText = String(stdin ?? "");
  let output = "";
  let artifacts = [];
  let summary = "Virtual command complete";
  let commandOk = true;
  let commandError = "";
  let commandStderr = "";
  let commandExitCode = 0;

  if (command === "pwd") {
    output = `/${virtualCwd(context)}`.replace(/^\/$/, "/");
    summary = "Current virtual directory";
  } else if (command === "cd") {
    const operands = tokens.slice(1);
    if (operands.length > 1) throw new Error("cd supports one virtual directory path.");
    const directory = cdDirectoryPath(operands[0] || "/", context);
    if (directory && !directories.has(directory) && ![...files.keys()].some(filename => filename.startsWith(`${directory}/`))) throw new Error(`Virtual directory not found: ${directory}`);
    VIRTUAL_CWD.set(virtualWorkspaceKey(context), directory);
    output = `/${directory}`.replace(/^\/$/, "/");
    summary = `Changed virtual directory to ${output}`;
  } else if (["ls", "dir"].includes(command)) {
    const directory = path ? workingDirectoryPath(path, context, { allowRoot: true }) : (tokens[1] ? workingDirectoryPath(tokens[1], context, { allowRoot: true }) : virtualCwd(context));
    const entries = listEntries(files, directory, directories);
    output = entries.join("\n") || "The virtual workspace is empty.";
    summary = `${entries.length} virtual entr${entries.length === 1 ? "y" : "ies"}`;
  } else if (command === "cat") {
    const paths = path ? [resolveWorkingFile(path, files, context)] : tokens.slice(1).map(filename => resolveWorkingFile(filename, files, context));
    if (!paths.length) {
      output = inputText;
      summary = inputText ? "Passed virtual pipeline input" : "cat received no input";
    } else {
      output = paths.map(filename => paths.length > 1 ? `--- ${filename} ---\n${virtualFileDisplay(filename, files.get(filename))}` : virtualFileDisplay(filename, files.get(filename))).join("\n\n");
      summary = `Read ${paths.length} virtual file${paths.length === 1 ? "" : "s"}`;
    }
  } else if (command === "grep") {
    const options = tokens.slice(1);
    let ignoreCase = false;
    let lineNumbers = false;
    let listFiles = false;
    let countOnly = false;
    let invert = false;
    let wholeWord = false;
    while (options[0] && /^-[inclvw]+$/.test(options[0])) {
      for (const flag of options.shift().slice(1)) {
        if (flag === "i") ignoreCase = true;
        if (flag === "n") lineNumbers = true;
        if (flag === "l") listFiles = true;
        if (flag === "c") countOnly = true;
        if (flag === "v") invert = true;
        if (flag === "w") wholeWord = true;
      }
    }
    const query = safeTextValue(args.query || options.shift() || "", 240, "Literal grep query");
    if (args.query && options[0] === args.query) options.shift();
    const requestedPaths = path ? [resolveVirtualPathOrDirectory(workingDirectoryPath(path, context), files, directories)] : options.map(filename => resolveVirtualPathOrDirectory(workingDirectoryPath(filename, context), files, directories));
    const selected = inputText && !requestedPaths.length
      ? [["", inputText]]
      : [...files].filter(([filename]) => !requestedPaths.length || requestedPaths.some(target => filename === target || filename.startsWith(`${target}/`)));
    const matches = [];
    for (const [filename, contents] of selected) {
      if (contents.startsWith("base64:")) continue;
      const found = [];
      redactCredentialContext(contents).split(/\r\n|\n|\r/).forEach((line, index) => {
        const haystack = ignoreCase ? line.toLowerCase() : line;
        const needle = ignoreCase ? query.toLowerCase() : query;
        const at = haystack.indexOf(needle);
        const hasMatch = at >= 0 && (!wholeWord || (!/[\p{L}\p{N}_]/u.test(haystack[at - 1] || "") && !/[\p{L}\p{N}_]/u.test(haystack[at + needle.length] || "")));
        if ((invert ? hasMatch : !hasMatch) || found.length >= 100) return;
        found.push(lineNumbers ? `${filename ? `${filename}:` : ""}${index + 1}:${line}` : `${filename ? `${filename}:` : ""}${line}`);
      });
      if (countOnly) matches.push(`${filename ? `${filename}:` : ""}${found.length}`);
      else if (listFiles && found.length) matches.push(filename || "stdin");
      else matches.push(...found);
    }
    output = matches.join("\n");
    if (!matches.length) { commandOk = false; commandError = "No matches."; commandExitCode = 1; }
    summary = `${matches.length} grep match${matches.length === 1 ? "" : "es"}`;
  } else if (command === "awk") {
    const operands = tokens.slice(1);
    let separator = "\\s+";
    while (operands[0]?.startsWith("-")) {
      const option = operands.shift();
      if (option === "-F") separator = operands.shift() || "";
      else if (option.startsWith("-F") && option.length > 2) separator = option.slice(2);
      else throw new Error("awk supports -F with comma, tab, whitespace, pipe, colon, or semicolon field separators only.");
      if (!separator) throw new Error("awk -F needs a field separator, for example awk -F ',' '$4 == 503 { count++ }'.");
    }
    const program = operands.shift();
    if (!program) throw new Error("awk needs a quoted pattern/action program.");
    const targets = path ? [path] : operands;
    if (targets.length > 1) throw new Error("The safe awk helper accepts one virtual file or piped input at a time.");
    const source = targets.length ? readCliOperand(targets[0], files, context, "") : inputText;
    if (!source) throw new Error("Provide one virtual-workspace text file or pipe input into awk.");
    output = runSafeAwk(program, source, separator);
    summary = "Safe awk pattern and statistics query completed";
  } else if (command === "find") {
    const operands = tokens.slice(1);
    let root = path ? workingDirectoryPath(path, context, { allowRoot: true }) : virtualCwd(context);
    let namePattern = "";
    const rootIndex = operands.findIndex(token => !token.startsWith("-"));
    if (!path && rootIndex >= 0) root = workingDirectoryPath(operands.splice(rootIndex, 1)[0], context, { allowRoot: true });
    while (operands.length) {
      const option = operands.shift();
      if (option === "-name") namePattern = operands.shift() || "";
      else if (option === "-type") {
        const type = operands.shift();
        if (!["f", "d"].includes(type)) throw new Error("find -type supports f (files) or d (directories) only.");
      } else throw new Error("find supports only a relative root and an optional -name glob; -exec and shell syntax are disabled.");
    }
    if (root && root !== ".") root = safeVirtualPath(root);
    if (root === ".") root = virtualCwd(context);
    const prefix = root ? `${root}/` : "";
    const allPaths = [...files.keys(), ...directories].filter(value => !prefix || value === root || value.startsWith(prefix)).sort();
    const matcher = namePattern ? new RegExp(`^${namePattern.replace(/[.+^${}()|[\\]\\]/g, "\\\\$&").replaceAll("*", ".*").replaceAll("?", ".")}$`) : null;
    const results = allPaths.filter(value => !matcher || matcher.test(value.split("/").at(-1))).slice(0, 200);
    output = results.map(value => `${value.endsWith("/") ? value : value}`).join("\n") || "No virtual workspace paths found.";
    summary = `${results.length} virtual path${results.length === 1 ? "" : "s"} found`;
  } else if (command === "mkdir") {
    const operands = tokens.slice(1).filter(token => token !== "-p" && token !== "--parents");
    if (!operands.length || tokens.slice(1).some(token => token.startsWith("-") && !["-p", "--parents"].includes(token))) throw new Error("mkdir supports one or more relative paths and optional -p.");
    for (const raw of operands) {
      const directory = workingDirectoryPath(raw, context);
      if (files.has(directory)) throw new Error(`${directory} is already a file.`);
      const parts = directory.split("/");
      for (let index = 1; index <= parts.length; index++) directories.add(parts.slice(0, index).join("/"));
    }
    output = `Created ${operands.length} virtual director${operands.length === 1 ? "y" : "ies"}.`;
    summary = "Virtual directory created";
  } else if (["rm", "unlink"].includes(command)) {
    const operands = tokens.slice(1);
    let recursive = false;
    let force = false;
    while (operands[0]?.startsWith("-")) {
      const option = operands.shift();
      if (["-r", "-R", "--recursive", "-rf", "-fr"].includes(option)) recursive = true;
      else if (["-f", "--force"].includes(option)) force = true;
      else throw new Error("rm supports -r/-R and -f only; paths remain inside the virtual workspace.");
    }
    const rawTargets = path ? [path] : operands;
    if (!rawTargets.length) throw new Error("Use rm with one or more virtual paths.");
    const targets = rawTargets.map(raw => {
      const normalized = workingDirectoryPath(raw, context);
      if (files.has(normalized) || directories.has(normalized)) return normalized;
      try { return resolveVirtualPath(normalized, files); } catch (error) { if (force) return normalized; throw error; }
    });
    let removed = 0;
    for (const target of targets) {
      if (files.has(target)) { files.delete(target); removed++; continue; }
      const prefix = `${target}/`;
      const children = [...files.keys()].filter(filename => filename.startsWith(prefix));
      if (!children.length && !directories.has(target)) {
        if (force) continue;
        throw new Error(`Virtual path not found: ${target}`);
      }
      if ((children.length || [...directories].some(directory => directory.startsWith(prefix))) && !recursive) throw new Error(`Directory ${target} is not empty; use rm -r only when deletion is authorized.`);
      for (const child of children) { files.delete(child); removed++; }
      directories.delete(target);
      for (const child of [...directories]) if (child.startsWith(prefix)) directories.delete(child);
    }
    await saveVirtualWorkspace(files, context);
    output = `Removed ${removed} virtual file${removed === 1 ? "" : "s"}.`;
    summary = `${removed} virtual file${removed === 1 ? "" : "s"} removed`;
  } else if (["cp", "mv"].includes(command)) {
    const operands = tokens.slice(1);
    if (operands.length !== 2) throw new Error(`${command} supports one source file and one destination file only.`);
    const source = resolveWorkingFile(operands[0], files, context);
    const destination = workingDirectoryPath(operands[1], context);
    const dest = directories.has(destination) ? `${destination}/${source.split("/").at(-1)}` : destination;
    if (files.has(dest) && dest !== source) throw new Error(`Virtual file already exists: ${dest}`);
    files.set(dest, files.get(source));
    if (command === "mv") files.delete(source);
    workspaceDirectorySet(context, files);
    await saveVirtualWorkspace(files, context);
    output = `${command === "cp" ? "Copied" : "Moved"} ${source} ${command === "cp" ? "to" : "to"} ${dest}.`;
    summary = `${command === "cp" ? "Copied" : "Moved"} ${source}`;
  } else if (command === "echo") {
    const values = tokens.slice(1);
    const newline = values[0] !== "-n";
    if (!newline) values.shift();
    output = values.join(" ");
    if (newline) output += "\n";
    summary = "Printed virtual shell text";
  } else if (command === "printf") {
    const format = tokens[1];
    if (format === undefined) throw new Error("printf needs a format string.");
    const values = tokens.slice(2);
    let valueIndex = 0;
    output = "";
    for (let index = 0; index < format.length; index++) {
      const character = format[index];
      if (character === "\\" && index + 1 < format.length) {
        const escape = format[++index];
        output += ({ n: "\n", r: "\r", t: "\t", "\\": "\\" })[escape] ?? escape;
      } else if (character === "%") {
        if (format[index + 1] === "%") { output += "%"; index++; continue; }
        const specifier = format.slice(index).match(/^%(\d{0,3})(?:\.(\d{1,2}))?([sdfi])/);
        if (!specifier) { output += "%"; continue; }
        index += specifier[0].length - 1;
        const value = values[valueIndex++] ?? "";
        let rendered = specifier[3] === "s" ? String(value) : specifier[3] === "f" ? String(Number(value) || 0).split(".").slice(0, 2).join(".") : String(Math.trunc(Number(value) || 0));
        if (specifier[2] !== undefined && specifier[3] === "f") rendered = (Number(value) || 0).toFixed(Number(specifier[2]));
        output += rendered.padStart(Number(specifier[1]) || 0, " ");
      } else output += character;
      if (output.length > 24_000) throw new Error("printf output is limited to 24,000 characters.");
    }
    summary = "Printed formatted virtual shell text";
  } else if (["head", "tail"].includes(command)) {
    const operands = tokens.slice(1);
    let count = 10;
    let unit = "lines";
    let fromStart = false;
    let countToken = "";
    const option = operands[0] || "";
    if (["-n", "--lines", "-c", "--bytes"].includes(option)) {
      unit = option === "-c" || option === "--bytes" ? "bytes" : "lines";
      operands.shift();
      countToken = operands.shift() || "";
    } else if (/^-(?:n|c)[+-]?\d+$/.test(option)) {
      unit = option[1] === "c" ? "bytes" : "lines";
      countToken = option.slice(2);
      operands.shift();
    } else if (/^--(?:lines|bytes)=.+$/.test(option)) {
      unit = option.startsWith("--bytes=") ? "bytes" : "lines";
      countToken = option.slice(option.indexOf("=") + 1);
      operands.shift();
    } else if (/^-\d+$/.test(option)) {
      countToken = option.slice(1);
      operands.shift();
    } else if (command === "tail" && /^\+\d+$/.test(option)) {
      countToken = option;
      operands.shift();
    }
    if (!countToken && (/^-(?:n|c)/.test(option) || /^--(?:lines|bytes)=/.test(option))) {
      throw new Error(`${command} needs a ${unit === "bytes" ? "byte" : "line"} count after ${option}.`);
    }
    if (countToken) {
      if (command === "tail" && countToken.startsWith("+")) { fromStart = true; countToken = countToken.slice(1); }
      count = Number(countToken);
    }
    const maxCount = unit === "bytes" ? 24_000 : 10_000;
    if (!Number.isInteger(count) || count < 0 || count > maxCount || fromStart && count < 1) {
      throw new Error(`${command} ${unit === "bytes" ? "byte" : "line"} count must be between ${fromStart ? 1 : 0} and ${maxCount}.`);
    }
    const filename = path || operands.shift();
    if (operands.length) throw new Error(`${command} accepts one virtual file or pipeline input; use -n for lines or -c for bytes.`);
    const source = readCliOperand(filename, files, context, inputText);
    if (unit === "bytes") {
      const bytes = new TextEncoder().encode(source);
      const start = fromStart ? Math.max(0, count - 1) : command === "head" ? 0 : Math.max(0, bytes.length - count);
      const end = fromStart ? bytes.length : command === "head" ? Math.min(count, bytes.length) : bytes.length;
      output = count === 0 ? "" : new TextDecoder().decode(bytes.slice(start, Math.min(end, start + 24_000)));
      summary = `${command} returned ${new TextEncoder().encode(output).length} byte${new TextEncoder().encode(output).length === 1 ? "" : "s"}`;
    } else {
      const parsed = virtualTextLines(source);
      const selected = count === 0 ? [] : command === "head" ? parsed.lines.slice(0, count)
        : fromStart ? parsed.lines.slice(count - 1) : parsed.lines.slice(-count);
      const trailingNewline = command === "head"
        ? selected.length > 0 && (selected.length < parsed.lines.length || parsed.trailingNewline)
        : parsed.trailingNewline;
      output = virtualLinesOutput(selected, trailingNewline);
      summary = `${command} returned ${selected.length} line${selected.length === 1 ? "" : "s"}`;
    }
  } else if (command === "wc") {
    const operands = tokens.slice(1);
    let flags = "";
    if (operands[0]?.startsWith("-")) flags = operands.shift().slice(1);
    if (flags && [...flags].some(flag => !"lwc".includes(flag))) throw new Error("wc supports -l, -w, and -c only.");
    const targets = path ? [path] : operands;
    const sources = targets.length ? targets.map(filename => [filename, readCliOperand(filename, files, context, "")]) : [["", inputText]];
    const rows = sources.map(([filename, source]) => {
      const lines = (String(source).match(/\n/g) || []).length;
      const words = String(source).trim() ? String(source).trim().split(/\s+/).length : 0;
      const bytes = new TextEncoder().encode(String(source)).byteLength;
      const counts = flags ? [...new Set(flags)].map(flag => flag === "l" ? lines : flag === "w" ? words : bytes) : [lines, words, bytes];
      return `${counts.join(" ")}${filename ? ` ${filename}` : ""}`;
    });
    output = rows.join("\n");
    summary = `Counted ${sources.length} virtual input${sources.length === 1 ? "" : "s"}`;
  } else if (command === "sed") {
    const operands = tokens.slice(1);
    if (operands[0] === "-n") operands.shift();
    const expression = operands.shift() || "";
    const filename = path || operands.shift();
    if (operands.length || expression[0] !== "s" || !expression[1]) throw new Error("sed supports one literal substitution: sed 's/old/new/g' [file].");
    const delimiter = expression[1], parts = [""];
    let flags = "", escaped = false, closing = 0;
    for (let index = 2; index < expression.length; index++) {
      const character = expression[index];
      if (escaped) { parts[parts.length - 1] += character === delimiter ? delimiter : `\\${character}`; escaped = false; continue; }
      if (character === "\\") { escaped = true; continue; }
      if (character === delimiter && closing < 2) { closing++; parts.push(""); continue; }
      if (closing === 2) { flags += character; continue; }
      parts[parts.length - 1] += character;
    }
    if (parts.length !== 3 || !parts[1] || [...flags].some(flag => flag !== "g")) throw new Error("sed substitution must include a nonempty literal search string and optional g flag.");
    const source = readCliOperand(filename, files, context, inputText);
    output = flags.includes("g") ? source.replaceAll(parts[0], parts[1]) : source.replace(parts[0], parts[1]);
    summary = "Applied a safe literal sed substitution";
  } else if (command === "sort") {
    const operands = tokens.slice(1);
    let reverse = false, numeric = false, unique = false;
    while (operands[0]?.startsWith("-")) {
      const option = operands.shift();
      if (option.includes("r")) reverse = true;
      if (option.includes("n")) numeric = true;
      if (option.includes("u")) unique = true;
      if ([...option.slice(1)].some(flag => !"rnu".includes(flag))) throw new Error("sort supports -r, -n, and -u only.");
    }
    const targets = path ? [path] : operands;
    const source = targets.length ? targets.map(filename => readCliOperand(filename, files, context, "")).join("\n") : inputText;
    const parsed = virtualTextLines(source);
    let lines = parsed.lines.slice().sort((left, right) => numeric ? (Number(left) || 0) - (Number(right) || 0) : left.localeCompare(right));
    if (reverse) lines.reverse();
    if (unique) lines = lines.filter((line, index) => index === 0 || line !== lines[index - 1]);
    output = virtualLinesOutput(lines, parsed.trailingNewline || lines.length > 0);
    summary = `Sorted ${lines.length} virtual line${lines.length === 1 ? "" : "s"}`;
  } else if (command === "uniq") {
    const operands = tokens.slice(1);
    let countMode = false, duplicatesOnly = false, uniqueOnly = false;
    while (operands[0]?.startsWith("-")) {
      const option = operands.shift();
      if (option.includes("c")) countMode = true;
      if (option.includes("d")) duplicatesOnly = true;
      if (option.includes("u")) uniqueOnly = true;
      if ([...option.slice(1)].some(flag => !"cdu".includes(flag))) throw new Error("uniq supports -c, -d, and -u only.");
    }
    const filename = path || operands.shift();
    if (operands.length) throw new Error("uniq accepts one file or pipeline input.");
    const source = readCliOperand(filename, files, context, inputText);
    const parsed = virtualTextLines(source);
    const groups = [];
    for (const line of parsed.lines) {
      const last = groups.at(-1);
      if (last?.line === line) last.count++;
      else groups.push({ line, count: 1 });
    }
    const selected = groups.filter(item => duplicatesOnly ? item.count > 1 : uniqueOnly ? item.count === 1 : true)
      .map(item => countMode ? `${String(item.count).padStart(7)} ${item.line}` : item.line);
    output = virtualLinesOutput(selected, parsed.trailingNewline || selected.length > 0);
    summary = `uniq returned ${selected.length} line${selected.length === 1 ? "" : "s"}`;
  } else if (command === "whoami") {
    output = "nish-chat\n";
    summary = "Virtual user";
  } else if (command === "uname") {
    const flags = tokens.slice(1);
    output = flags.includes("-a") ? "Nish Browser Virtual CLI · isolated workspace · no host OS access\n" : "Nish Virtual Workspace\n";
    summary = "Virtual system identity";
  } else if (command === "date") {
    const format = tokens[1]?.startsWith("+") ? tokens[1].slice(1) : "";
    const now = new Date();
    const values = { Y: String(now.getFullYear()), m: String(now.getMonth() + 1).padStart(2, "0"), d: String(now.getDate()).padStart(2, "0"), H: String(now.getHours()).padStart(2, "0"), M: String(now.getMinutes()).padStart(2, "0"), S: String(now.getSeconds()).padStart(2, "0"), F: now.toISOString().slice(0, 10), T: now.toTimeString().slice(0, 8), a: now.toLocaleDateString("en", { weekday: "short" }), b: now.toLocaleDateString("en", { month: "short" }), Z: Intl.DateTimeFormat().resolvedOptions().timeZone || "local" };
    output = format ? format.replace(/%([YmdHMSFTabZ%])/g, (_, key) => key === "%" ? "%" : values[key] || "") + "\n" : `${now.toString()}\n`;
    summary = "Browser-local date and time";
  } else if (command === "base64") {
    const operands = tokens.slice(1);
    const decode = operands.includes("-d") || operands.includes("--decode");
    const wrap = !operands.includes("-w0") && !operands.includes("--wrap=0");
    for (let index = operands.length - 1; index >= 0; index--) if (["-d", "--decode", "-w0", "--wrap=0"].includes(operands[index])) operands.splice(index, 1);
    const filename = path || operands.shift();
    if (operands.length) throw new Error("base64 accepts one file or pipeline input.");
    const rawSource = readCliOperand(filename, files, context, inputText);
    const source = decode ? rawSource.replace(/\s+/g, "") : rawSource;
    if (decode) {
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(source) || source.length % 4 === 1) throw new Error("base64 input is malformed.");
      let bytes;
      try { const binary = atob(source); bytes = Uint8Array.from(binary, character => character.charCodeAt(0)); }
      catch { throw new Error("base64 input could not be decoded."); }
      try { output = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { throw new Error("Decoded bytes are binary. Save a text result only; binary artifacts stay in the workspace as base64 files."); }
    } else {
      const bytes = new TextEncoder().encode(source);
      let encoded = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
      if (wrap) encoded = encoded.match(/.{1,76}/g)?.join("\n") || "";
      output = `${encoded}\n`;
    }
    summary = decode ? "Decoded virtual base64 text" : "Encoded virtual base64 text";
  } else if (command === "sha256sum") {
    const operands = tokens.slice(1);
    const targets = path ? [path] : operands;
    const sources = targets.length ? targets.map(filename => [filename, readCliOperand(filename, files, context, "")]) : [["-", inputText]];
    const results = [];
    for (const [filename, source] of sources) {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
      const hex = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
      results.push(`${hex}  ${filename || "-"}`);
    }
    output = `${results.join("\n")}\n`;
    summary = `Hashed ${sources.length} virtual input${sources.length === 1 ? "" : "s"}`;
  } else if (command === "touch") {
    const names = tokens.slice(1).filter(token => token !== "-c");
    if (!names.length) throw new Error("Use touch with one or more virtual-workspace file paths.");
    for (const rawName of names) {
      const filename = workingDirectoryPath(rawName, context);
      if (!files.has(filename)) files.set(filename, "");
      const parts = filename.split("/");
      for (let index = 1; index < parts.length; index++) directories.add(parts.slice(0, index).join("/"));
    }
    assertWorkspaceMap(files);
    await saveVirtualWorkspace(files, context);
    output = `Touched ${names.length} virtual file${names.length === 1 ? "" : "s"}.`;
    summary = `${names.length} virtual file${names.length === 1 ? "" : "s"} ready`;
  } else if (command === "which" || command === "command" && tokens[1] === "-v") {
    const names = command === "which" ? tokens.slice(1) : tokens.slice(2);
    if (!names.length) throw new Error(`${command} needs one or more virtual command names.`);
    const available = names.filter(name => VIRTUAL_BUILTIN_COMMANDS.has(name) || installedTools.has(name));
    output = available.map(name => `/usr/bin/${name}`).join("\n") || "No requested command is installed in this virtual PATH.";
    if (available.length !== names.length) throw new Error(`${output}\nNot found: ${names.filter(name => !available.includes(name)).join(", ")}`);
    summary = `${available.length} command${available.length === 1 ? "" : "s"} available in virtual PATH`;
  } else if (["apt", "apt-get", "apk", "brew"].includes(command)) {
    const result = runVirtualPackageManager(tokens, installedTools);
    output = result.content;
    summary = result.summary;
  } else if (command === "jq") {
    const operands = tokens.slice(1);
    let raw = false;
    while (operands[0]?.startsWith("-")) {
      const option = operands.shift();
      if (option === "-r" || option === "--raw-output") raw = true;
      else if (option === "-c" || option === "--compact-output" || option === "-M") continue;
      else throw new Error("The virtual jq helper supports only -r, -c, and a safe dot/property/index selector.");
    }
    const selector = operands.shift() || ".";
    const filename = path || operands.shift();
    if (operands.length) throw new Error("jq accepts one virtual JSON file or pipeline input.");
    const source = filename ? redactCredentialContext(files.get(resolveWorkingFile(filename, files, context))) : inputText;
    if (!source) throw new Error("Use jq '.' <file.json> or pipe JSON into jq.");
    let selected;
    try { selected = JSON.parse(source); } catch { throw new Error("jq input is not valid JSON."); }
    if (!/^(?:\.|(?:\.[A-Za-z_][A-Za-z0-9_-]*|\[\d+\])*)$/.test(selector)) throw new Error("The virtual jq helper supports only safe dot properties and numeric array indexes.");
    for (const part of selector.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)|\[(\d+)\]/g)) selected = selected?.[part[1] || Number(part[2])];
    output = raw && typeof selected === "string" ? selected : JSON.stringify(selected, null, raw ? 0 : 2);
    if (output === undefined) throw new Error(`jq selector ${selector} did not match a value.`);
    summary = "Virtual jq query complete";
  } else if (command === "env") {
    const filter = tokens[1] || "";
    const values = [...environment].filter(([name]) => !filter || name === filter).sort(([a], [b]) => a.localeCompare(b));
    output = values.map(([name, value]) => `${name}=${value}`).join("\n") || "No non-secret virtual environment variables are set.";
    summary = `${values.length} safe environment variable${values.length === 1 ? "" : "s"}`;
  } else if (command === "export") {
    const assignment = tokens.slice(1).join(" ");
    const match = assignment.match(/^([A-Za-z_][A-Za-z0-9_]{0,60})=(.*)$/s);
    if (!match) throw new Error("Use export NAME=value. Secret-like variable names and multiline values are blocked.");
    if (/(?:API.?KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL|COOKIE)/i.test(match[1])) throw new Error("Secret-like environment names are not accepted; do not place API keys or credentials in the browser runtime.");
    if (match[2].length > 500 || /[\u0000\r\n]/.test(match[2])) throw new Error("Environment values are limited to 500 single-line characters.");
    environment.set(match[1], match[2]);
    output = `Exported ${match[1]} for this browser chat only.`;
    summary = `Environment variable ${match[1]} set`;
  } else if (["curl", "wget"].includes(command)) {
    const result = await runCurlOrWget(command, tokens, files, context);
    output = String(result.stdout ?? result.rawOutput ?? "");
    commandError = String(result.stderr || "");
    commandOk = result.ok !== false;
    commandExitCode = Number(result.exitCode) || 0;
    summary = result.summary;
  } else if (command === "git") {
    if (tokens[1] !== "clone") throw new Error("The browser Git helper supports public GitHub git clone snapshots only; it has no credentials or push/write access.");
    const result = await cloneGithubSnapshot(tokens, files, context);
    output = result.content;
    summary = result.summary;
  } else if (command === "zip") {
    const filename = tokens[1] ? workingDirectoryPath(tokens[1], context) : workingDirectoryPath("virtual-workspace.zip", context);
    const sourceFiles = new Map([...files].filter(([, content]) => !content.startsWith("base64:")));
    const result = await makeZip(sourceFiles, filename, context);
    artifacts = Array.isArray(result.artifacts) ? result.artifacts : [];
    const archive = artifacts.find(item => item?.encoding === "base64" && typeof item.content === "string");
    if (archive) {
      const data = `base64:${archive.content}`;
      files.set(filename, data);
      await saveVirtualWorkspace(files, context);
      output = `${result.content || "Virtual workspace packaged as a ZIP."} Archive also synced to ${filename} for later unzip.`;
    } else output = result.content || "Virtual workspace packaged as a ZIP.";
    summary = result.summary || "Virtual workspace ZIP ready";
  } else if (command === "unzip") {
    const operands = tokens.slice(1);
    let destination = "";
    for (let index = 0; index < operands.length; index++) if (operands[index] === "-d") { destination = operands[index + 1] || ""; operands.splice(index, 2); break; }
    const archivePath = path || operands[0];
    if (!archivePath) throw new Error("Use unzip <archive.zip> [-d destination].");
    const archiveName = workingDirectoryPath(archivePath, context);
    const archive = files.get(archiveName);
    if (!archive || !archive.startsWith("base64:")) throw new Error(`${archiveName} is not a base64 ZIP created or downloaded inside the virtual workspace.`);
    const extracted = await context.unzipArchive(archive, { signal: context.signal });
    const prefix = destination ? `${workingDirectoryPath(destination, context)}/` : "";
    for (const [relativePath, content] of extracted) {
      const filename = safeVirtualPath(`${prefix}${relativePath}`);
      if (files.has(filename)) throw new Error(`unzip would overwrite ${filename}; remove it or choose a different destination.`);
      files.set(filename, content);
    }
    assertWorkspaceMap(files);
    workspaceDirectorySet(context, files);
    await saveVirtualWorkspace(files, context);
    output = `Extracted ${extracted.length} safe UTF-8 text file${extracted.length === 1 ? "" : "s"} into the virtual workspace.`;
    summary = `${extracted.length} ZIP files extracted`;
  } else if (["python", "python3", "pip", "pip3"].includes(command)) {
    const result = await runPythonCommand(tokens, args, files, context);
    output = String(result.rawOutput ?? result.content ?? "");
    commandExitCode = Number(result.exitCode) || 0;
    commandOk = result.ok !== false && commandExitCode === 0;
    commandError = String(result.error || "");
    commandStderr = String(result.stderr || "");
    summary = result.summary;
  } else if (["bash", "sh"].includes(command)) {
    const result = await runVirtualShellScript(tokens, files, context);
    output = String(result.rawOutput ?? result.content ?? "");
    commandExitCode = Number(result.exitCode) || 0;
    commandOk = result.ok !== false && commandExitCode === 0;
    commandError = String(result.error || "");
    summary = result.summary;
  } else if (["npm", "npx"].includes(command) || command === "node" && webContainerSupported() && !args.code && !["-e", "--eval"].includes(tokens[1])) {
    rejectSecretBearingCode(tokens.join(" "));
    rejectSecretBearingWorkspace(files);
    if (!(context.webContainerSupported?.() ?? webContainerSupported())) throw new Error(`${command} needs the lazy in-browser WebContainer, which this browser does not support. Use safe in-memory commands and the isolated JavaScript/Python Worker fallbacks where available; no host shell is invoked.`);
    try {
      const result = await runWebContainerCommand(command, tokens, args, files, context, environment);
      output = String(result.rawOutput ?? "");
      commandExitCode = Number(result.exitCode) || 0;
      commandOk = result.ok !== false && commandExitCode === 0;
      commandError = String(result.error || "");
      summary = result.summary;
    } catch (error) {
      if (command !== "node") throw error;
      const filename = path || tokens[1] || "";
      const source = filename && !filename.startsWith("-") ? files.get(resolveWorkingFile(filename, files, context)) : "";
      if (!source) throw error;
      rejectSecretBearingCode(source);
      const result = await context.runJavaScript(source, { input: { files: mapToObject(files) }, virtualNode: true, signal: context.signal, timeoutMs: 8_000 });
      output = String(result || "");
      summary = "JavaScript Worker fallback completed";
    }
  } else if (command === "node" || ["js", "javascript"].includes(command)) {
    const inline = args.code || (["-e", "--eval"].includes(tokens[1]) ? tokens.slice(2).join(" ") : "");
    const rawFilename = path || (tokens[1] && !["-e", "--eval"].includes(tokens[1]) ? tokens[1] : "");
    const filename = rawFilename ? resolveWorkingFile(rawFilename, files, context) : "";
    const source = String(inline || (filename ? files.get(filename) : "") || "");
    if (!source) throw new Error("Provide JavaScript in code or name a JavaScript file in the virtual workspace.");
    rejectSecretBearingCode(source);
    const result = await context.runJavaScript(source, { input: { files: mapToObject(files) }, virtualNode: true, signal: context.signal, timeoutMs: 8_000 });
    output = String(result || "");
    summary = command === "node" ? "JavaScript Worker fallback completed" : "JavaScript Worker completed";
  } else if (command === "lua") {
    const rawFilename = path || tokens[1] || "";
    const filename = rawFilename ? resolveWorkingFile(rawFilename, files, context) : "";
    const source = String(args.code || (filename ? files.get(filename) : "") || "");
    if (!source) throw new Error("Provide Lua in code or name a Lua file in the virtual workspace.");
    rejectSecretBearingCode(source);
    const result = await context.runLua(source, { input: { files: mapToObject(files) }, signal: context.signal, timeoutMs: 15_000 });
    output = String(result || "");
    summary = "Lua virtual-workspace script completed";
  } else if (command === "help") {
    output = "Browser virtual CLI only operates on this chat's virtual workspace. It supports safe pipelines (|), sequential && and ;, and workspace-file output redirects (> and >>); shell expansion, background jobs, input redirects, and host/device shell access are blocked. In-memory commands include pwd, cd, ls, cat, head, tail, wc, literal grep, safe awk field filters/statistics, limited sed, sort, uniq, find, mkdir, rm, cp, mv, touch, echo, printf, date, whoami, uname, base64, sha256sum, jq, zip, unzip, public curl/wget (one GET URL and optional -o/-O output path only; no -L or other request flags), and read-only public GitHub clone. Python/python3 scripts run in isolated Pyodide with standard-library file I/O confined to this workspace; JavaScript and Lua use isolated Workers, while node/npm/npx use a browser WebContainer only when supported. npm installs and npx package downloads require explicit approval in chat; npm lifecycle scripts are disabled. apt/apk/brew are simulations and do not install host packages. No device files, shell, credentials, or API keys are available.";
    summary = "Virtual CLI help";
  } else {
    throw new Error(`Unsupported virtual command ${JSON.stringify(tokens[0])}. Try help; the virtual CLI never accesses the host shell or device files.`);
  }
  const stderr = [commandStderr, !commandOk && commandError && commandError !== commandStderr ? commandError : ""].filter(Boolean).join("\n");
  const displayOutput = [String(output ?? ""), stderr ? `stderr:\n${stderr}` : ""].filter(Boolean).join("\n\n");
  return {
    ...(commandOk ? {} : { ok: false, error: commandError || stderr || "The safe virtual command failed." }),
    content: `Browser virtual workspace · ${tokens[0]}\n\n${displayText(displayOutput || "Command completed without output.")}`,
    rawOutput: String(output ?? ""), stdout: String(output ?? ""), stderr,
    exitCode: commandOk ? commandExitCode : commandExitCode || 1,
    summary, query: args.command, artifacts,
  };
}

async function runVirtualCli(args, context) {
  const segments = parseVirtualCommand(args.command);
  const packageFetchRequests = npmPackageFetchRequests(segments);
  if (packageFetchRequests.length) {
    if (context.signal?.aborted) return npmInstallApprovalFailure(packageFetchRequests, "The request was cancelled before npm approval; no commands ran.");
    if (typeof context.requestNpmInstallApproval !== "function") {
      return npmInstallApprovalFailure(packageFetchRequests, "npm package installation requires explicit browser-chat approval; no commands ran.");
    }
    let approved = false;
    try { approved = await context.requestNpmInstallApproval({ operations: packageFetchRequests, workspaceId: String(context.workspaceId || "default").slice(0, 160) }) === true; } catch {}
    if (!approved) return npmInstallApprovalFailure(packageFetchRequests, "The npm installation request was declined or could not be approved; no commands ran.");
  }
  const sharedContext = {
    ...context,
    workspaceFiles: [...normalizeVirtualFiles(context.workspaceFiles)].map(([filename, content]) => ({ filename, content })),
  };
  const externalSave = context.saveWorkspace;
  sharedContext.saveWorkspace = async files => {
    sharedContext.workspaceFiles = files;
    await externalSave?.(files);
  };
  const output = [];
  const stdoutOutput = [];
  const stderrOutput = [];
  const artifacts = [];
  const failures = [];
  let previousFailed = false;

  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    const segment = segments[segmentIndex];
    const commandName = segment.commands[0]?.[0] || "command";
    if (segmentIndex > 0 && segment.connectorBefore === "&&" && previousFailed) {
      const skipped = `Skipped ${commandName} because the previous command failed before &&.`;
      output.push(skipped);
      stderrOutput.push(skipped);
      continue;
    }
    if (segment.connectorBefore === ";") previousFailed = false;

    let stdin = "";
    let lastResult = null;
    let pipelineError = "";
    let pipelineStderr = "";
    let pipelineExitCode = 0;
    for (let commandIndex = 0; commandIndex < segment.commands.length; commandIndex++) {
      const tokens = segment.commands[commandIndex];
      const name = tokens[0];
      try {
        const result = await runVirtualCliCommand({ ...args, command: tokens.join(" "), files: segmentIndex === 0 && commandIndex === 0 ? args.files : {} }, sharedContext, tokens, stdin);
        if (Array.isArray(result.artifacts)) artifacts.push(...result.artifacts);
        stdin = String(result.rawOutput ?? "");
        lastResult = result;
        pipelineExitCode = Number(result.exitCode) || 0;
        const resultStderr = String(result.stderr || "");
        if (resultStderr) pipelineStderr = [pipelineStderr, resultStderr].filter(Boolean).join("\n");
        if (result.ok === false) pipelineError = String(result.error || `Command ${name} failed.`);
        else if (commandIndex === segment.commands.length - 1) pipelineError = "";
      } catch (error) {
        const message = String(error?.message || "virtual command failed").slice(0, 500);
        pipelineError = message;
        pipelineExitCode = 1;
        lastResult = { ok: false, error: message, rawOutput: "", artifacts: [] };
        stdin = "";
      }
    }
    const rawOutput = String(lastResult?.rawOutput ?? "");
    const commandOk = lastResult?.ok !== false;
    let redirectNotice = "";
    if (segment.redirect) {
      try {
        const filename = workingDirectoryPath(segment.redirect.path, sharedContext);
        const files = normalizeVirtualFiles(sharedContext.workspaceFiles);
        const previous = files.get(filename) || "";
        const content = segment.redirect.mode === ">>" ? `${previous}${rawOutput}` : rawOutput;
        files.set(filename, content);
        assertWorkspaceMap(files);
        const parts = filename.split("/");
        const directories = workspaceDirectorySet(sharedContext, files);
        for (let part = 1; part < parts.length; part++) directories.add(parts.slice(0, part).join("/"));
        await sharedContext.saveWorkspace([...files].map(([path, text]) => ({ filename: path, content: text })));
        redirectNotice = `Redirected output to ${filename} (${segment.redirect.mode}).`;
      } catch (error) {
        pipelineError = String(error?.message || "Output redirection failed.").slice(0, 500);
        pipelineExitCode = 1;
      }
    }
    if (rawOutput) stdoutOutput.push(rawOutput);
    if (!commandOk || pipelineExitCode !== 0) {
      const diagnostic = pipelineError || `Command ${commandName} exited with status ${pipelineExitCode}.`;
      failures.push(diagnostic);
      if (diagnostic && !pipelineStderr.includes(diagnostic)) pipelineStderr = [pipelineStderr, diagnostic].filter(Boolean).join("\n");
      previousFailed = true;
    } else previousFailed = false;
    if (pipelineStderr) stderrOutput.push(pipelineStderr);
    const description = segment.commands.map(tokens => tokens[0]).join(" | ");
    const commandOutput = redirectNotice || (rawOutput ? `${pipelineStderr ? `stdout:\n` : ""}${rawOutput}` : pipelineError ? "" : lastResult?.summary || "Command completed.");
    const displayOutput = [commandOutput, pipelineStderr ? `stderr:\n${pipelineStderr}` : ""].filter(Boolean).join("\n\n");
    output.push(`${segmentIndex + 1}. ${description}${segment.redirect ? ` → ${segment.redirect.path}` : ""}\n${displayOutput}`);
  }
  const safeFailures = failures.map(redactCredentialContext);
  const rawOutput = redactCredentialContext(output.join("\n\n"));
  const stdout = redactCredentialContext(stdoutOutput.join("\n\n"));
  const stderr = redactCredentialContext(stderrOutput.join("\n\n"));
  const content = `Browser virtual workspace · ${segments.length === 1 ? "command" : "command sequence"}\n\n${displayText(rawOutput)}`;
  return {
    ...(safeFailures.length ? { ok: false, error: safeFailures.at(-1), failures: safeFailures } : {}),
    content,
    rawOutput,
    stdout,
    stderr,
    summary: failures.length ? `${failures.length} virtual command${failures.length === 1 ? "" : "s"} failed` : `${segments.length} virtual command${segments.length === 1 ? "" : "s"} completed`,
    query: redactCredentialContext(args.command),
    exitCode: failures.length ? 1 : 0,
    artifacts: artifacts.slice(0, 12),
  };
}
async function verifyOutput(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  let filename = "";
  let text = String(args.content || "");
  if (args.filename) {
    filename = resolveVirtualPath(args.filename, files);
    text = files.get(filename);
  }
  if (!text) throw new Error("Provide output text or name a file in the virtual workspace to verify.");
  const checks = Array.isArray(args.checks) ? args.checks : [];
  if (checks.length > 20) throw new Error("Use no more than 20 output checks.");
  if (text.startsWith("base64:")) {
    if (checks.length || args.schema || args.tests) throw new Error(`Found ${filename || "the supplied output"} as a binary workspace artifact, but text/JSON verification checks do not apply to base64 files.`);
    return { content: `Verification passed for ${filename || "the supplied output"}: the binary artifact exists in the virtual workspace. Text-specific checks were not requested.`, summary: "Binary workspace artifact located", query: filename || "Output verification" };
  }
  text = redactCredentialContext(text);
  const passed = [];
  const failures = [];
  let parsed;
  let parsedJson = false;
  for (let index = 0; index < checks.length; index++) {
    const check = checks[index];
    if (!check || typeof check !== "object" || Array.isArray(check)) throw new Error(`Verification check ${index + 1} is invalid.`);
    let ok = false;
    let detail = "";
    const value = check.value;
    if (check.kind === "contains") { ok = typeof value === "string" && Boolean(value) && text.includes(value); detail = "contains the requested text"; }
    else if (check.kind === "not_contains") { ok = typeof value === "string" && Boolean(value) && !text.includes(value); detail = "does not contain the excluded text"; }
    else if (check.kind === "equals") { ok = typeof value === "string" && text === value; detail = "matches the expected text exactly"; }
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
    rejectSecretBearingCode(testCode);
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
    let filename = "";
    let action = "unknown";
    try {
      if (!step || typeof step !== "object" || Array.isArray(step)) throw new Error("Queued step must be an object.");
      action = normalizeQueuedAction(step.action);
      filename = safeVirtualPath(step.filename ?? step.file_path ?? step.path);
      const content = typeof step.content === "string" ? step.content : typeof step.code === "string" ? step.code : ["write", "append"].includes(action) && typeof step.text === "string" ? step.text : undefined;
      const replacement = step.replacement ?? step.replace_with ?? (action === "replace" ? step.content ?? step.code ?? step.text : "");
      const expected = step.text ?? step.expected ?? (action.startsWith("assert_") ? step.content : undefined);
      if (action === "write") {
        if (typeof content !== "string") throw new Error("Write steps need text contents.");
        files.set(filename, content);
        assertWorkspaceMap(files);
        await context.saveWorkspace?.([...files].map(([name, text]) => ({ filename: name, content: text })));
        results.push(`Step ${index + 1}: wrote ${filename}`);
      } else if (action === "append") {
        if (typeof content !== "string") throw new Error("Append steps need text contents.");
        files.set(filename, `${files.get(filename) || ""}${content}`);
        assertWorkspaceMap(files);
        await context.saveWorkspace?.([...files].map(([name, text]) => ({ filename: name, content: text })));
        results.push(`Step ${index + 1}: appended to ${filename}`);
      } else if (action === "replace") {
        const resolved = resolveVirtualPath(filename, files);
        const find = step.find ?? step.search ?? step.findText;
        if (typeof find !== "string" || !find) throw new Error("Replace steps need exact text to find.");
        const current = files.get(resolved);
        const first = current.indexOf(find);
        if (first < 0) throw new Error(`The exact text was not found in ${resolved}.`);
        if (current.indexOf(find, first + find.length) >= 0) throw new Error(`The exact text occurs more than once in ${resolved}; make the replacement unique first.`);
        files.set(resolved, `${current.slice(0, first)}${String(replacement || "")}${current.slice(first + find.length)}`);
        assertWorkspaceMap(files);
        await context.saveWorkspace?.([...files].map(([name, text]) => ({ filename: name, content: text })));
        results.push(`Step ${index + 1}: replaced text in ${resolved}`);
      } else if (["assert_contains", "assert_not_contains"].includes(action)) {
        const resolved = resolveVirtualPath(filename, files);
        if (typeof expected !== "string" || !expected) throw new Error("Assertion steps need expected text.");
        const contains = files.get(resolved).includes(expected);
        if (action === "assert_contains" ? !contains : contains) throw new Error(action === "assert_contains" ? `Expected text was not found in ${resolved}.` : `Unexpected text was found in ${resolved}.`);
        results.push(`Step ${index + 1}: ${action === "assert_contains" ? "confirmed text in" : "confirmed text is absent from"} ${resolved}`);
      } else if (action === "lint") {
        const resolved = resolveVirtualPath(filename, files);
        const lintResult = await lintVirtualFile(resolved, files.get(resolved), context);
        results.push(`Step ${index + 1}: ${resolved} — ${lintResult}`);
      } else throw new Error(`Unsupported queue action: ${String(step.action || "")}`);
    } catch (error) {
      const detail = String(error?.message || "step failed").slice(0, 300);
      const failure = `Queued step ${index + 1} (${action} ${filename || "<invalid path>"}) failed: ${detail}. Earlier successful edits remain saved in the browser virtual workspace; later steps and ZIP packaging were skipped.`;
      return {
        ok: false,
        error: failure,
        failedStep: index + 1,
        action,
        filename,
        completedSteps: results.length,
        content: `${results.length ? `${results.join("\n")}\n` : ""}${failure}`,
        summary: `Queued step ${index + 1} failed`,
        query: "Virtual workspace steps",
        artifacts: [],
      };
    }
  }
  let artifacts = [];
  if (args.zip === true) {
    const zipped = await makeZip(files, args.zipFilename || "virtual-workspace.zip", context);
    artifacts = Array.isArray(zipped.artifacts) ? zipped.artifacts : [];
    results.push(`Packaged ${files.size} virtual files into a ZIP.`);
  }
  return { ok: true, content: `Queued browser workspace steps completed:\n${results.join("\n")}`, summary: `${args.steps.length} queued step${args.steps.length === 1 ? "" : "s"} completed`, query: "Virtual workspace steps", artifacts };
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
    let resolved = content;
    let resolvedName = filename;
    if (resolved === undefined) {
      try { resolvedName = resolveVirtualPath(filename, workspace); resolved = workspace.get(resolvedName); }
      catch { resolved = undefined; }
    }
    if (typeof resolved !== "string") throw new Error(`Cannot pin ${filename}: add it to the virtual workspace or include its text first.`);
    current.set(resolvedName, resolved);
  }
  const combined = [...current].reduce((total, [, content]) => total + content.length, 0);
  if (current.size > 40 || combined > 24_000) throw new Error("Pinned context is limited to 40 text files and 24,000 characters total.");
  await context.savePinnedFiles?.([...current].map(([filename, content]) => ({ filename, content })));
  return { content: `Pinned ${[...fileArguments.keys()].join(", ")} to this conversation. The files will be included as untrusted context in future turns.`, summary: `${fileArguments.size} file${fileArguments.size === 1 ? "" : "s"} pinned`, query: "Pinned chat context" };
}

const MAX_PROJECT_WORKSPACE_FILES = 50;
const MAX_PROJECT_WORKSPACE_CHARS = 24_000;

function assertProjectWorkspaceBounds(files) {
  if (files.size > MAX_PROJECT_WORKSPACE_FILES) throw new Error(`A browser project workspace is limited to ${MAX_PROJECT_WORKSPACE_FILES} files.`);
  let total = 0;
  for (const content of files.values()) {
    const text = String(content);
    if (!text.startsWith("base64:")) total += text.length;
    if (total > MAX_PROJECT_WORKSPACE_CHARS) throw new Error(`The browser project workspace is limited to ${MAX_PROJECT_WORKSPACE_CHARS.toLocaleString()} text characters.`);
  }
  assertWorkspaceMap(files);
  const paths = new Set(files.keys());
  for (const filename of paths) {
    const parts = filename.split("/");
    for (let index = 1; index < parts.length; index++) {
      const parent = parts.slice(0, index).join("/");
      if (paths.has(parent)) throw new Error(`Project path conflict: ${parent} is already a file and cannot contain ${filename}.`);
    }
  }
}

function projectDirectory(value) {
  return value ? safeVirtualPath(value) : "";
}

function projectFilePath(directory, filename) {
  return safeVirtualPath(directory ? `${directory}/${filename}` : filename);
}

function projectZipFilename(value) {
  let filename = String(value || "project.zip").trim().split(/[\\/]/).at(-1) || "project.zip";
  filename = filename.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+/, "").slice(0, 100) || "project.zip";
  return filename.toLowerCase().endsWith(".zip") ? filename : `${filename}.zip`;
}

async function saveProjectFiles(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const incoming = parseFileMap(args.files, "Project files");
  if (incoming.size > MAX_PROJECT_WORKSPACE_FILES) throw new Error(`Save no more than ${MAX_PROJECT_WORKSPACE_FILES} project files at once.`);
  let incomingCharacters = 0;
  for (const [filename, content] of incoming) {
    if (content.startsWith("base64:")) throw new Error(`Project save accepts UTF-8 text only; binary content is not allowed in ${filename}.`);
    incomingCharacters += content.length;
    if (incomingCharacters > MAX_PROJECT_WORKSPACE_CHARS) throw new Error(`Project file contents are limited to ${MAX_PROJECT_WORKSPACE_CHARS.toLocaleString()} characters total.`);
  }
  if (!incoming.size) throw new Error("Save at least one project file.");
  const directory = projectDirectory(args.directory);
  const overwrite = args.overwrite === true;
  const updates = [...incoming].map(([filename, content]) => [directory ? projectFilePath(directory, filename) : filename, content]);
  for (const [filename] of updates) if (!overwrite && files.has(filename)) throw new Error(`Project save would overwrite ${filename}; no files were changed.`);
  const next = new Map(files);
  for (const [filename, content] of updates) next.set(filename, content);
  assertProjectWorkspaceBounds(next);
  workspaceDirectorySet(context, next);
  await saveVirtualWorkspace(next, context);
  return { content: `Saved ${updates.length} project file${updates.length === 1 ? "" : "s"} to this chat's temporary browser workspace.`, summary: `${updates.length} project file${updates.length === 1 ? "" : "s"} saved`, query: directory || "Project workspace" };
}

async function exportProject(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const directory = projectDirectory(args.directory);
  const prefix = directory ? `${directory}/` : "";
  const selected = new Map([...files]
    .filter(([filename, content]) => filename.startsWith(prefix) && !content.startsWith("base64:"))
    .map(([filename, content]) => [directory ? filename.slice(prefix.length) : filename, content]));
  if (directory && ![...files.keys()].some(filename => filename.startsWith(prefix))) throw new Error(`Project folder not found: ${directory}`);
  if (!selected.size) throw new Error("There are no exportable UTF-8 project files in that folder.");
  const filename = projectZipFilename(args.filename);
  const zipped = await makeZip(selected, filename, context);
  const artifacts = Array.isArray(zipped.artifacts) ? zipped.artifacts : [];
  if (!artifacts.length) throw new Error("The project ZIP could not be prepared for download.");
  return { content: zipped.content || `Prepared ${selected.size} text project files as ${filename}.`, summary: `${filename} ready`, query: directory || "Whole project", artifacts };
}

async function importProject(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const archivePath = resolveVirtualPath(args.archivePath, files);
  const archive = files.get(archivePath);
  if (!archivePath.toLowerCase().endsWith(".zip") || !archive?.startsWith("base64:")) throw new Error("Choose a base64 ZIP artifact saved in this browser workspace.");
  if (typeof context.unzipArchive !== "function") throw new Error("Safe ZIP extraction is unavailable in this browser.");
  const extracted = await context.unzipArchive(archive, { signal: context.signal });
  if (!Array.isArray(extracted) || !extracted.length || extracted.length > MAX_PROJECT_WORKSPACE_FILES) throw new Error("The ZIP contained no supported project files or exceeded the 50-file limit.");
  const destination = projectDirectory(args.destinationDirectory);
  const incoming = new Map();
  for (const entry of extracted) {
    if (!Array.isArray(entry) || entry.length < 2 || typeof entry[1] !== "string") continue;
    const sourcePath = safeVirtualPath(entry[0]);
    if (entry[1].startsWith("base64:")) throw new Error(`ZIP import accepted only UTF-8 text; ${sourcePath} uses a reserved binary marker.`);
    const targetPath = destination ? projectFilePath(destination, sourcePath) : sourcePath;
    if (incoming.has(targetPath)) throw new Error(`The ZIP contains duplicate project path ${targetPath}.`);
    incoming.set(targetPath, entry[1]);
  }
  if (!incoming.size) throw new Error("The ZIP contained no safe UTF-8 text files.");
  if (args.overwrite !== true) {
    const conflict = [...incoming.keys()].find(filename => files.has(filename));
    if (conflict) throw new Error(`Project import would overwrite ${conflict}; choose a new destination or explicitly allow overwrite.`);
  }
  const next = new Map(files);
  for (const [filename, content] of incoming) next.set(filename, content);
  assertProjectWorkspaceBounds(next);
  workspaceDirectorySet(context, next);
  await saveVirtualWorkspace(next, context);
  return { content: `Imported ${incoming.size} safe UTF-8 project file${incoming.size === 1 ? "" : "s"} into the temporary browser workspace. No imported code was run.`, summary: `${incoming.size} project file${incoming.size === 1 ? "" : "s"} imported`, query: destination || archivePath };
}

async function cloneProject(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const sourceDirectory = projectDirectory(args.sourceDirectory);
  const destinationDirectory = projectDirectory(args.destinationDirectory);
  if (destinationDirectory === sourceDirectory || sourceDirectory && destinationDirectory.startsWith(`${sourceDirectory}/`)) {
    throw new Error("Choose a distinct destination outside the source project folder.");
  }
  const prefix = sourceDirectory ? `${sourceDirectory}/` : "";
  const sourceEntries = [...files].filter(([filename]) => filename.startsWith(prefix));
  if (!sourceEntries.length) throw new Error(sourceDirectory ? `Project folder not found: ${sourceDirectory}` : "The browser project workspace is empty.");
  const binaryCount = sourceEntries.filter(([, content]) => content.startsWith("base64:")).length;
  const sourceFiles = sourceEntries.filter(([, content]) => !content.startsWith("base64:"));
  if (!sourceFiles.length) throw new Error("There are no UTF-8 text files to clone in that project folder.");
  const updates = sourceFiles.map(([filename, content]) => {
    const relative = sourceDirectory ? filename.slice(prefix.length) : filename;
    return [projectFilePath(destinationDirectory, relative), content];
  });
  if (args.overwrite !== true) {
    const conflict = updates.find(([filename]) => files.has(filename));
    if (conflict) throw new Error(`Project clone would overwrite ${conflict[0]}; choose another destination or explicitly allow overwrite.`);
  }
  const next = new Map(files);
  for (const [filename, content] of updates) next.set(filename, content);
  assertProjectWorkspaceBounds(next);
  workspaceDirectorySet(context, next);
  await saveVirtualWorkspace(next, context);
  const skipped = binaryCount ? ` Skipped ${binaryCount} binary artifact${binaryCount === 1 ? "" : "s"}.` : "";
  return { content: `Cloned ${updates.length} virtual project text file${updates.length === 1 ? "" : "s"} into ${destinationDirectory}/.${skipped}`, summary: `${updates.length} project file${updates.length === 1 ? "" : "s"} cloned`, query: destinationDirectory };
}

function packageManifest(files, directory) {
  const filename = projectFilePath(directory, "package.json");
  const source = files.get(filename);
  if (typeof source !== "string" || source.startsWith("base64:")) throw new Error(`No readable package.json was found in ${directory || "the workspace root"}.`);
  if (source.length > 24_000) throw new Error("The package.json is too large to inspect safely.");
  let manifest;
  try { manifest = JSON.parse(source); } catch { throw new Error(`${filename} is not valid JSON.`); }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error(`${filename} must contain a JSON object.`);
  return { filename, manifest };
}

function projectNpmPrefix(directory) {
  const path = projectDirectory(directory);
  if (path && (!/^[A-Za-z0-9._/-]+$/.test(path) || path.split("/").some(part => part.startsWith("-")))) {
    throw new Error("npm project folder paths may contain letters, numbers, dots, underscores, hyphens, and slashes only, and cannot begin with a dash.");
  }
  return path;
}

async function runProjectNpmScript(args, context, defaultScript) {
  const directory = projectNpmPrefix(args.directory);
  const { filename, manifest } = packageManifest(normalizeVirtualFiles(context.workspaceFiles), directory);
  const script = String(args.script || defaultScript);
  const scripts = manifest.scripts && typeof manifest.scripts === "object" && !Array.isArray(manifest.scripts) ? manifest.scripts : null;
  if (!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,79}$/.test(script) || !scripts || !Object.hasOwn(scripts, script) || typeof scripts[script] !== "string") {
    throw new Error(`No existing npm script named ${script} is declared in ${filename}. Dependencies are never installed automatically.`);
  }
  const command = `npm ${directory ? `--prefix ${directory} ` : ""}run ${script}`;
  return runVirtualCli({ command }, context);
}

async function projectDependencies(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const directory = projectDirectory(args.directory);
  const candidates = ["package.json", "requirements.txt", "pyproject.toml", "Cargo.toml", "go.mod"]
    .map(name => [name, files.get(projectFilePath(directory, name))])
    .filter(([, content]) => typeof content === "string" && !content.startsWith("base64:"));
  if (!candidates.length) throw new Error(`No supported dependency manifest was found in ${directory || "the workspace root"}.`);
  const sections = [];
  for (const [name, sourceValue] of candidates) {
    const source = redactCredentialContext(String(sourceValue)).slice(0, 12_000);
    let lines = [];
    if (name === "package.json") {
      let manifest;
      try { manifest = JSON.parse(source); } catch { throw new Error("package.json is not valid JSON."); }
      const groups = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
      for (const group of groups) {
        const values = manifest?.[group];
        if (!values || typeof values !== "object" || Array.isArray(values)) continue;
        const entries = Object.entries(values).slice(0, 100).map(([dependency, version]) => `${dependency} ${String(version).slice(0, 80)}`);
        if (entries.length) lines.push(`${group}:\n${entries.map(value => `  - ${value}`).join("\n")}`);
      }
      if (!lines.length) lines.push("No dependency declarations found.");
    } else if (name === "requirements.txt") {
      lines = source.split(/\r\n|\n|\r/).map(line => line.split("#", 1)[0].trim()).filter(line => line && !line.startsWith("-" )).slice(0, 100);
      if (!lines.length) lines.push("No dependency declarations found.");
    } else if (name === "Cargo.toml") {
      let section = "";
      for (const line of source.split(/\r\n|\n|\r/)) {
        const heading = line.match(/^\s*\[([^\]]+)\]\s*$/);
        if (heading) { section = heading[1]; continue; }
        if (/^(?:dependencies|dev-dependencies|build-dependencies)$/.test(section) && /^\s*[^#\s][^=]*=/.test(line)) lines.push(line.trim());
        if (lines.length >= 100) break;
      }
      if (!lines.length) lines.push("No dependency declarations found.");
    } else if (name === "go.mod") {
      const allLines = source.split(/\r\n|\n|\r/);
      let inRequire = false;
      for (const line of allLines) {
        if (/^\s*require\s*\(/.test(line)) { inRequire = true; continue; }
        if (inRequire && /^\s*\)/.test(line)) { inRequire = false; continue; }
        if (/^\s*require\s+\S/.test(line)) lines.push(line.replace(/^\s*require\s+/, "").trim());
        else if (inRequire && line.trim() && !line.trim().startsWith("//")) lines.push(line.trim());
        if (lines.length >= 100) break;
      }
      if (!lines.length) lines.push("No dependency declarations found.");
    } else {
      const allLines = source.split(/\r\n|\n|\r/);
      let section = "";
      let closingDelimiter = "";
      for (const line of allLines) {
        const heading = line.match(/^\s*\[([^\]]+)\]\s*$/);
        if (heading) { section = heading[1]; closingDelimiter = ""; continue; }
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        if (closingDelimiter) {
          lines.push(trimmed);
          if (trimmed.includes(closingDelimiter)) closingDelimiter = "";
        } else {
          const dependencySection = /(?:^|\.)(?:dependencies|dev-dependencies|build-dependencies|optional-dependencies|dependency-groups)$/.test(section);
          const projectDeclaration = ["project", "build-system"].includes(section) && /^\s*(?:dependencies|optional-dependencies|requires)\s*=/.test(line);
          if (!dependencySection && !projectDeclaration) continue;
          if (!/^\s*[^#\s][^=]*=/.test(line)) continue;
          lines.push(trimmed);
          const value = line.slice(line.indexOf("=") + 1);
          const opener = value.includes("[") ? "[" : value.includes("{") ? "{" : "";
          const closer = opener === "[" ? "]" : opener === "{" ? "}" : "";
          if (closer && !value.includes(closer)) closingDelimiter = closer;
        }
        if (lines.length >= 100) break;
      }
      if (!lines.length) lines.push("No dependency declarations found.");
    }
    sections.push(`${name}:\n${lines.join("\n")}`);
  }
  const result = sections.join("\n\n").slice(0, 6_500);
  return { content: `Dependency manifests (read-only; no packages installed):\n${result}`, summary: `${candidates.length} manifest${candidates.length === 1 ? "" : "s"} inspected`, query: directory || "Project dependencies" };
}

async function previewProject(args, context) {
  const files = normalizeVirtualFiles(context.workspaceFiles);
  const directory = projectDirectory(args.directory);
  const rawHtmlPath = args.htmlPath ? safeVirtualPath(args.htmlPath) : "index.html";
  const candidates = [directory && !rawHtmlPath.startsWith(`${directory}/`) ? projectFilePath(directory, rawHtmlPath) : rawHtmlPath];
  const htmlFilename = candidates.find(filename => files.has(filename));
  if (!htmlFilename) throw new Error(`No HTML file was found at ${candidates[0]}; save index.html or choose htmlPath.`);
  const html = files.get(htmlFilename);
  if (html.startsWith("base64:")) throw new Error("The selected project HTML file is binary and cannot be previewed.");
  const folder = htmlFilename.includes("/") ? htmlFilename.slice(0, htmlFilename.lastIndexOf("/")) : "";
  const cssFilename = projectFilePath(folder, "style.css");
  const jsFilename = projectFilePath(folder, "script.js");
  const css = files.get(cssFilename) || "";
  const javascript = files.get(jsFilename) || "";
  for (const [filename, content] of [[cssFilename, css], [jsFilename, javascript]]) if (content.startsWith("base64:")) throw new Error(`${filename} is binary and cannot be used in an HTML preview.`);
  const result = await context.runTool("html_sandbox", { html, css, javascript }, { signal: context.signal });
  return { ...result, summary: "Sandboxed project preview ready", query: htmlFilename, openPreview: true };
}

function validateNpmPackageSpec(value) {
  const spec = String(value || "").trim();
  const valid = /^(?:@[A-Z0-9][A-Z0-9._-]{0,63}\/)?[A-Z0-9][A-Z0-9._-]{0,99}(?:@(?:latest|[0-9][A-Z0-9.+-]*|[~^<>=*][0-9A-Z.+*^~<>=|-]+))?$/i.test(spec);
  if (!spec || spec.length > 140 || /\s/.test(spec) || !valid) throw new Error("Use registry package names and optional semver versions only; URLs, Git repositories, and local paths are blocked.");
  return spec;
}

async function installNpmPackages(args, context) {
  if (!Array.isArray(args.packages) || !args.packages.length || args.packages.length > 10) throw new Error("Choose 1–10 approved npm registry packages.");
  const packages = args.packages.map(validateNpmPackageSpec);
  const directory = projectNpmPrefix(args.directory);
  const command = `npm ${directory ? `--prefix ${directory} ` : ""}install ${packages.join(" ")}`;
  return runVirtualCli({ command }, context);
}

export async function runNishAIClientTool(name, args, options = {}) {
  const context = {
    workspaceFiles: options.workspaceFiles || [],
    pinnedFiles: options.pinnedFiles || [],
    memoryNotes: options.memoryNotes || [],
    workspaceId: options.workspaceId || "default",
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    saveWorkspace: options.saveWorkspace,
    savePinnedFiles: options.savePinnedFiles,
    saveMemoryNotes: options.saveMemoryNotes,
    runTool: options.runTool || runBrowserTool,
    runJavaScript: options.runJavaScript || runJavaScriptInSandbox,
    runPython: options.runPython || runPythonInSandbox,
    runWebContainer: options.runWebContainer || runInBrowserWebContainer,
    webContainerSupported: options.webContainerSupported || webContainerSupported,
    requestNpmInstallApproval: options.requestNpmInstallApproval,
    unzipArchive: options.unzipArchive || unzipTextArchive,
    lintLua: options.lintLua || lintLuaInSandbox,
    runLua: options.runLua || runLuaInSandbox,
  };
  if (name === "run_virtual_cli" || name === "terminal_execute") return runVirtualCli(args || {}, context);
  if (name === "javascript_run") return runVirtualCli({ command: "node -e", code: String(args?.code || "") }, context);
  if (name === "python_run") return runVirtualCli({ command: "python3 -c", code: String(args?.code || "") }, context);
  if (name === "html_preview") {
    const result = await context.runTool("html_sandbox", args || {}, { signal: context.signal });
    return { ...result, summary: "Sandboxed HTML preview ready", query: "HTML/CSS/JavaScript", openPreview: true };
  }
  if (name === "project_save") return saveProjectFiles(args || {}, context);
  if (name === "project_export") return exportProject(args || {}, context);
  if (name === "project_import") return importProject(args || {}, context);
  if (name === "project_clone") return cloneProject(args || {}, context);
  if (name === "project_preview") return previewProject(args || {}, context);
  if (name === "project_structure") return inspectWorkspace({ path: args?.directory || "" }, context);
  if (name === "project_dependencies") return projectDependencies(args || {}, context);
  if (name === "project_build") return runProjectNpmScript({ ...args, script: "build" }, context, "build");
  if (name === "test_run") return runProjectNpmScript(args || {}, context, "test");
  if (name === "build_run") return runProjectNpmScript(args || {}, context, "build");
  if (name === "npm_install") return installNpmPackages(args || {}, context);
  if (name === "verify_output") return verifyOutput(args || {}, context);
  if (name === "queue_agent_steps") return runQueuedSteps(args || {}, context);
  if (name === "pin_files_to_context") return pinFiles(args || {}, context);
  if (["patch_virtual_file", "patch_workspace_file"].includes(name)) return patchVirtualFile(args || {}, context);
  if (["inspect_workspace", "inspect_workspace_tree"].includes(name)) return inspectWorkspace(args || {}, context);
  if (["export_virtual_file", "generate_downloadable_file"].includes(name)) return name === "generate_downloadable_file" ? generateWorkspaceDownload(args || {}, context) : exportVirtualFile(args || {}, context);
  if (name === "create_workspace_file") return createWorkspaceFile(args || {}, context);
  if (name === "read_workspace_file") return readWorkspaceFile(args || {}, context);
  if (name === "delete_workspace_file") return deleteWorkspacePath(args || {}, context);
  if (name === "clear_workspace_files") return clearWorkspaceFiles(context);
  if (name === "search_workspace_grep") return searchWorkspaceGrep(args || {}, context);
  if (name === "format_and_lint_code") return formatAndLintCode(args || {}, context);
  if (name === "regex_tester_and_extractor") return testRegex(args || {}, context);
  if (name === "json_csv_transformer") return transformJsonCsv(args || {}, context);
  if (name === "save_chat_memory_note") return saveMemoryNote(args || {}, context);
  throw new Error("This Nish AI Chat tool is not available.");
}
