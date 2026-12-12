import { normalizeQueuedAction } from "../../cloudflare-pages/src/shared/nish-ai-browser-tools.js";

const stringProperty = (description, maxLength = 2_000) => ({ type: "string", description, maxLength });
const browserFunction = (name, description, properties, required = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

export const AI_CLIENT_TOOL_IDS = Object.freeze([
  "deep_scrape", "bulk_links", "html_sandbox", "python_runner", "js_worker", "image_generate", "qr", "chart",
  "mermaid", "zip", "youtube", "wiki", "weather", "currency", "game_lookup", "tts",
  "run_virtual_cli", "verify_output", "queue_agent_steps", "pin_files_to_context",
]);
export const AI_CLIENT_TOOL_NAMES = new Set(AI_CLIENT_TOOL_IDS);

export const AI_CLIENT_TOOLS = [
  browserFunction("deep_scrape", "Read a public webpage as clean Markdown with its title, metadata, links, and downloadable Markdown. Use for a specific URL the user asks you to inspect.", {
    url: stringProperty("Public HTTP(S) webpage URL to scrape.", 2_048),
  }, ["url"]),
  browserFunction("bulk_links", "Extract page links, page images, or sitemap entries from a public website.", {
    url: stringProperty("Public HTTP(S) webpage or sitemap URL.", 2_048),
    mode: { type: "string", enum: ["links", "images", "sitemap"] },
  }, ["url"]),
  browserFunction("html_sandbox", "Build and preview a small interactive HTML/CSS/JavaScript component in a sandboxed iframe with network access disabled.", {
    html: stringProperty("HTML markup.", 12_000),
    css: stringProperty("CSS styles.", 12_000),
    javascript: stringProperty("JavaScript for the component.", 12_000),
  }),
  browserFunction("python_runner", "Run a short Python snippet in browser Pyodide WebAssembly. Use only when the user asks you to run Python or when Python execution is materially useful; this is not a general calculator.", {
    code: stringProperty("Python source code, maximum 10,000 characters.", 10_000),
  }, ["code"]),
  browserFunction("js_worker", "Run a short JavaScript snippet inside a network-blocked Web Worker sandbox. Use only when the user asks you to run JavaScript or when execution is materially useful.", {
    code: stringProperty("JavaScript source code, maximum 10,000 characters. Use console.log(...) or return a value.", 10_000),
  }, ["code"]),
  browserFunction("image_generate", "Generate a raster image using the public Pollinations service. The prompt is sent to that service. Use when the user asks for an image.", {
    prompt: stringProperty("Image-generation prompt, 1-600 characters.", 600),
    width: { type: "integer", enum: [512, 768, 1024, 1536] },
    height: { type: "integer", enum: [512, 768, 1024, 1536] },
  }, ["prompt"]),
  browserFunction("qr", "Create downloadable PNG and SVG QR-code files from text or a URL.", {
    text: stringProperty("Text or URL to encode, up to 2,000 characters.", 2_000),
  }, ["text"]),
  browserFunction("chart", "Create an interactive Chart.js bar, line, pie, doughnut, or radar chart with a downloadable PNG snapshot.", {
    title: stringProperty("Optional chart title.", 120),
    chartType: { type: "string", enum: ["bar", "line", "pie", "doughnut", "radar"] },
    chartData: {
      type: "object",
      properties: {
        labels: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 100 },
        datasets: { type: "array", items: { type: "object", properties: { label: { type: "string" }, data: { type: "array", items: { type: "number" }, minItems: 1, maxItems: 100 } }, required: ["data"], additionalProperties: false }, minItems: 1, maxItems: 8 },
      },
      required: ["labels", "datasets"], additionalProperties: false,
    },
  }, ["chartData"]),
  browserFunction("mermaid", "Render a Mermaid diagram definition into a downloadable SVG.", {
    definition: stringProperty("Mermaid diagram source, up to 15,000 characters.", 15_000),
  }, ["definition"]),
  browserFunction("zip", "Bundle a small project made of text files into a downloadable ZIP. Provide a JSON object mapping safe relative filenames to file contents.", {
    filename: stringProperty("Optional ZIP filename.", 120),
    files: { type: "object", description: "A map of safe relative project paths to text contents. Keep the complete JSON map under 10,000 characters and use at most 50 files.", additionalProperties: { type: "string" } },
  }, ["files"]),
  browserFunction("youtube", "Look up public YouTube title and available captions/transcript for a specific video URL.", {
    url: stringProperty("YouTube video URL.", 2_048),
    language: stringProperty("Caption language such as en or hi.", 16),
  }, ["url"]),
  browserFunction("wiki", "Look up a public Wikipedia summary or Wiktionary definition using MediaWiki.", {
    term: stringProperty("Encyclopedia topic or dictionary word.", 180),
    mode: { type: "string", enum: ["wikipedia", "dictionary"] },
  }, ["term"]),
  browserFunction("weather", "Get live Open-Meteo current weather, hourly forecast, wind, and air-quality information for a city.", {
    city: stringProperty("City or town name.", 120),
  }, ["city"]),
  browserFunction("currency", "Convert a fiat currency or supported crypto amount using the public Coinbase exchange-rate feed.", {
    amount: { type: "number", minimum: 0, maximum: 1_000_000_000 },
    from: stringProperty("Source currency/crypto code such as USD or BTC.", 10),
    to: stringProperty("Target currency/crypto code such as INR or ETH.", 10),
  }, ["amount", "from", "to"]),
  browserFunction("game_lookup", "Look up a public Roblox profile or check a Minecraft Java/Geyser server status.", {
    mode: { type: "string", enum: ["roblox", "minecraft"] },
    query: stringProperty("Roblox username or Minecraft server address.", 120),
  }, ["query"]),
  browserFunction("tts", "Read text aloud with the browser/operating-system speech engine using a selectable local browser voice and speed.", {
    text: stringProperty("Text to speak, maximum 8,000 characters.", 8_000),
    voice: stringProperty("Optional installed speech voice identifier; usually leave blank for the browser default.", 160),
    rate: { type: "number", minimum: 0.5, maximum: 2 },
  }, ["text"]),
  browserFunction("run_virtual_cli", "Run safe shell-like commands inside this conversation's browser-only virtual workspace. Use this tool when the user asks to run commands, install simulated OS packages (apt, apt-get, apk, brew), test public APIs, fetch files, or execute workspace scripts; supports sequential && and ; commands, > and >> redirection, workspace file operations, safe curl/wget, jq, ZIP tools, Node/npm when WebContainer is available, and isolated JavaScript/Python/Lua fallbacks. It cannot access the user's real device, filesystem, terminal, operating system, credentials, or host shell.", {
    command: stringProperty("One virtual command, such as ls, cat main.luau, grep TODO src/main.luau, node main.js, lua main.lua, or zip.", 500),
    path: stringProperty("Optional workspace-relative path.", 180),
    query: stringProperty("Optional literal grep query.", 240),
    code: stringProperty("Optional JavaScript or Lua source to run in the isolated browser sandbox.", 10_000),
    files: { type: "object", description: "Optional safe relative filenames mapped to text to add or update in the virtual workspace; maximum 24,000 characters total.", additionalProperties: { type: "string" } },
  }, ["command"]),
  browserFunction("verify_output", "Verify a text or JSON output before calling it complete. Runs bounded contains/equality checks, a safe JSON-Schema subset, and optional isolated JavaScript assertions against the output text.", {
    filename: stringProperty("Optional virtual-workspace filename to verify.", 180),
    content: stringProperty("Text to verify when it is not already in the virtual workspace.", 24_000),
    checks: { type: "array", maxItems: 20, items: { type: "object", properties: { kind: { type: "string", enum: ["contains", "not_contains", "equals", "valid_json"] }, value: stringProperty("Expected text for this check.", 2_000) }, required: ["kind"], additionalProperties: false } },
    schema: { type: "object", description: "Optional JSON Schema subset for JSON output: type, required, properties, items, enum, additionalProperties, min/max length, item count, and numeric minimum/maximum." },
    tests: stringProperty("Optional JavaScript assertions, up to 8,000 characters. The isolated worker receives input.text and a small assert.ok/equal/deepEqual helper.", 8_000),
  }),
  browserFunction("queue_agent_steps", "Run up to 12 ordered file-edit, assertion, or syntax-lint steps in the browser virtual workspace. Supported actions: write, append, replace, assert_contains, assert_not_contains, and lint (.js, .cjs, .json, or .lua). Earlier successful edits remain saved if a later check fails; ZIP packaging runs only after every step succeeds.", {
    steps: { type: "array", minItems: 1, maxItems: 12, items: { type: "object", properties: { action: { type: "string", enum: ["write", "append", "replace", "assert_contains", "assert_not_contains", "lint"] }, filename: stringProperty("Safe relative workspace path.", 180), content: stringProperty("New or appended file contents.", 12_000), find: stringProperty("Exact text to replace in a file.", 2_000), replacement: stringProperty("Replacement text.", 4_000), text: stringProperty("Text expected in a file for an assertion step.", 2_000) }, required: ["action", "filename"], additionalProperties: false } },
    zip: { type: "boolean", description: "Create a ZIP artifact from all workspace files after every step succeeds." },
    zipFilename: stringProperty("Optional ZIP filename.", 120),
  }, ["steps"]),
  browserFunction("pin_files_to_context", "Pin or unpin text files for this conversation. A pin can include complete text or refer to a file already in the virtual workspace. Pinned files stay in this browser's local chat storage and are included as untrusted project context on future turns, subject to a 24,000-character limit.", {
    action: { type: "string", enum: ["pin", "unpin", "list"] },
    files: { type: "array", maxItems: 20, items: { type: "object", properties: { filename: stringProperty("Safe relative file name.", 180), content: stringProperty("Optional complete text contents; omitted content is read from the virtual workspace.", 12_000) }, required: ["filename"], additionalProperties: false } },
    filename: stringProperty("Optional file name to unpin.", 180),
  }, ["action"]),
];

function assertKnownKeys(_args, _allowed) {
  // Normalizers below construct new allow-listed objects, so unknown keys are
  // intentionally discarded rather than turning an otherwise safe call into a failure.
}

function stringArgument(args, key, maxLength, required = false) {
  const value = args?.[key];
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.length > maxLength || (required && !value.trim())) {
    throw new Error(`Browser tool argument “${key}” must be text${required ? " and cannot be empty" : ""} (maximum ${maxLength} characters).`);
  }
  return value;
}

function safeProjectPath(value) {
  const raw = String(value || "").trim().replaceAll("\\", "/");
  if (!raw || raw.length > 188 || /^[a-z]:/i.test(raw) || [...raw].some(character => character.charCodeAt(0) < 32)) throw new Error("File names must be safe relative paths.");
  const parts = raw.split("/");
  if (parts.includes("..")) throw new Error("File names cannot escape the virtual workspace.");
  const path = parts.filter(part => part && part !== ".").join("/");
  if (!path || path.length > 180) throw new Error("File names must be safe relative paths.");
  return path;
}

function normalizeFileMap(value, maxFiles = 50, maxChars = 24_000) {
  if (value === undefined || value === null || value === "") return {};
  let source = value;
  if (typeof source === "string") {
    try { source = JSON.parse(source); } catch { throw new Error("Files must be valid JSON mapping safe paths to text."); }
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("Files must be an object mapping safe relative paths to text.");
  const entries = Object.entries(source);
  if (entries.length > maxFiles) throw new Error(`Use no more than ${maxFiles} files in this tool call.`);
  let total = 0;
  const files = {};
  const seen = new Set();
  for (const [rawPath, rawContent] of entries) {
    const path = safeProjectPath(rawPath);
    if (seen.has(path)) throw new Error(`Duplicate normalized workspace path: ${path}`);
    if (typeof rawContent !== "string") throw new Error("Virtual workspace files must contain text.");
    total += rawContent.length;
    if (total > maxChars) throw new Error(`Virtual workspace file contents are limited to ${maxChars.toLocaleString()} characters.`);
    files[path] = rawContent;
    seen.add(path);
  }
  return files;
}

function normalizeArgumentAliases(name, source) {
  const args = { ...source };
  if (["verify_output", "pin_files_to_context"].includes(name)) {
    if (args.filename === undefined) args.filename = args.file_path ?? args.path;
  } else if (!["zip", "queue_agent_steps"].includes(name) && args.path === undefined) {
    if (args.file_path !== undefined) args.path = args.file_path;
    else if (args.filename !== undefined) args.path = args.filename;
  }
  if (args.content === undefined) {
    if (args.code !== undefined) args.content = args.code;
    else if (args.text !== undefined && !["tts", "weather"].includes(name)) args.content = args.text;
  }
  if (args.code === undefined && name === "run_virtual_cli") {
    if (args.text !== undefined) args.code = args.text;
    else if (args.content !== undefined) args.code = args.content;
  }
  if (name === "queue_agent_steps" && Array.isArray(args.steps)) {
    args.steps = args.steps.map(step => {
      if (!step || typeof step !== "object" || Array.isArray(step)) return step;
      const action = normalizeQueuedAction(step.action);
      const filename = step.filename ?? step.file_path ?? step.path;
      const find = step.find ?? step.search ?? step.findText;
      const content = step.content ?? step.code ?? (["write", "append"].includes(action) ? step.text : undefined);
      const replacement = step.replacement ?? step.replace_with ?? (action === "replace" ? step.content ?? step.code ?? step.text : undefined);
      const text = step.text ?? step.expected ?? (action.startsWith("assert_") ? step.content : undefined);
      return { ...step, action, filename, find, content, replacement, text };
    });
  }
  return args;
}

export function normalizeAIClientToolArguments(name, args) {
  if (!AI_CLIENT_TOOL_NAMES.has(name) || !args || typeof args !== "object" || Array.isArray(args)) throw new Error("Invalid browser-tool request.");
  args = normalizeArgumentAliases(name, args);
  switch (name) {
    case "deep_scrape": assertKnownKeys(args, ["url"]); return { url: stringArgument(args, "url", 2_048, true) };
    case "bulk_links":
      assertKnownKeys(args, ["url", "mode"]);
      if (args.mode !== undefined && !["links", "images", "sitemap"].includes(args.mode)) throw new Error("Choose links, images, or sitemap mode.");
      return { url: stringArgument(args, "url", 2_048, true), mode: args.mode || "links" };
    case "html_sandbox":
      assertKnownKeys(args, ["html", "css", "javascript"]);
      return {
      html: stringArgument(args, "html", 12_000), css: stringArgument(args, "css", 12_000), javascript: stringArgument(args, "javascript", 12_000),
    };
    case "python_runner":
    case "js_worker": assertKnownKeys(args, ["code"]); return { code: stringArgument(args, "code", 10_000, true) };
    case "image_generate": {
      assertKnownKeys(args, ["prompt", "width", "height"]);
      const dimensions = [512, 768, 1024, 1536];
      return {
        prompt: stringArgument(args, "prompt", 600, true),
        width: String(dimensions.includes(Number(args.width)) ? Number(args.width) : 1024),
        height: String(dimensions.includes(Number(args.height)) ? Number(args.height) : 1024),
      };
    }
    case "qr": assertKnownKeys(args, ["text"]); return { text: stringArgument(args, "text", 2_000, true) };
    case "chart": {
      assertKnownKeys(args, ["title", "chartType", "chartData"]);
      const chartData = args.chartData;
      if (!chartData || typeof chartData !== "object" || Array.isArray(chartData)) throw new Error("Chart data must include labels and datasets.");
      const data = JSON.stringify(chartData);
      if (data.length > 10_000) throw new Error("Chart data must fit within 10,000 characters.");
      return {
        title: stringArgument(args, "title", 120),
        chartType: ["line", "pie", "doughnut", "radar"].includes(args.chartType) ? args.chartType : "bar",
        data,
      };
    }
    case "mermaid": assertKnownKeys(args, ["definition"]); return { definition: stringArgument(args, "definition", 15_000, true) };
    case "zip": {
      assertKnownKeys(args, ["filename", "files"]);
      const files = args.files;
      if (!files || typeof files !== "object" || Array.isArray(files)) throw new Error("ZIP files must be an object of relative filenames and text contents.");
      const entries = Object.entries(files);
      if (!entries.length || entries.length > 50 || entries.some(([, content]) => typeof content !== "string")) throw new Error("ZIP files must contain 1-50 text files.");
      const source = JSON.stringify(files);
      if (source.length > 10_000) throw new Error("AI-created ZIP projects are limited to 10,000 characters per request.");
      return { filename: stringArgument(args, "filename", 120), files: source };
    }
    case "youtube": assertKnownKeys(args, ["url", "language"]); return { url: stringArgument(args, "url", 2_048, true), language: stringArgument(args, "language", 16) || "en" };
    case "wiki":
      assertKnownKeys(args, ["term", "mode"]);
      if (args.mode !== undefined && !["wikipedia", "dictionary"].includes(args.mode)) throw new Error("Choose Wikipedia or dictionary mode.");
      return { term: stringArgument(args, "term", 180, true), mode: args.mode || "wikipedia" };
    case "weather": assertKnownKeys(args, ["city"]); return { city: stringArgument(args, "city", 120, true) };
    case "currency": {
      assertKnownKeys(args, ["amount", "from", "to"]);
      const amount = Number(args.amount);
      if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000_000) throw new Error("Currency amount must be between 0 and 1,000,000,000.");
      return { amount: String(amount), from: stringArgument(args, "from", 10, true), to: stringArgument(args, "to", 10, true) };
    }
    case "game_lookup":
      assertKnownKeys(args, ["mode", "query"]);
      if (args.mode !== undefined && !["roblox", "minecraft"].includes(args.mode)) throw new Error("Choose Roblox or Minecraft mode.");
      return { mode: args.mode || "roblox", query: stringArgument(args, "query", 120, true) };
    case "tts": {
      assertKnownKeys(args, ["text", "voice", "rate"]);
      const rate = Number(args.rate);
      return { text: stringArgument(args, "text", 8_000, true), voice: stringArgument(args, "voice", 160), rate: Number.isFinite(rate) ? String(Math.min(2, Math.max(0.5, rate))) : "1" };
    }
    case "run_virtual_cli": {
      assertKnownKeys(args, ["command", "path", "query", "code", "files"]);
      const files = normalizeFileMap(args.files);
      return {
        command: stringArgument(args, "command", 500, true),
        path: args.path ? safeProjectPath(stringArgument(args, "path", 180)) : "",
        query: stringArgument(args, "query", 240),
        code: stringArgument(args, "code", 10_000),
        files: JSON.stringify(files),
      };
    }
    case "verify_output": {
      assertKnownKeys(args, ["filename", "content", "checks", "schema", "tests"]);
      const filename = args.filename ? safeProjectPath(stringArgument(args, "filename", 180)) : "";
      const checks = Array.isArray(args.checks) ? args.checks : [];
      if (checks.length > 20) throw new Error("Use no more than 20 output checks.");
      const normalizedChecks = checks.map(check => {
        if (!check || typeof check !== "object" || Array.isArray(check)) throw new Error("Every verification check must be an object.");
        assertKnownKeys(check, ["kind", "value"]);
        if (!["contains", "not_contains", "equals", "valid_json"].includes(check.kind)) throw new Error("Choose contains, not_contains, equals, or valid_json checks.");
        return { kind: check.kind, value: stringArgument(check, "value", 2_000) };
      });
      if (args.schema !== undefined && (!args.schema || typeof args.schema !== "object" || Array.isArray(args.schema) || JSON.stringify(args.schema).length > 10_000)) throw new Error("The JSON schema must be an object no larger than 10,000 characters.");
      return {
        filename,
        content: stringArgument(args, "content", 24_000),
        checks: normalizedChecks,
        schema: args.schema ? JSON.stringify(args.schema) : "",
        tests: stringArgument(args, "tests", 8_000),
      };
    }
    case "queue_agent_steps": {
      assertKnownKeys(args, ["steps", "zip", "zipFilename"]);
      if (!Array.isArray(args.steps) || args.steps.length < 1 || args.steps.length > 12) throw new Error("Queue between 1 and 12 file-edit or verification steps.");
      const steps = args.steps.map(step => {
        if (!step || typeof step !== "object" || Array.isArray(step)) throw new Error("Every queued step must be an object.");
        assertKnownKeys(step, ["action", "filename", "content", "find", "replacement", "text"]);
        if (!["write", "append", "replace", "assert_contains", "assert_not_contains", "lint"].includes(step.action)) throw new Error("Choose a supported queued step action.");
        const filename = safeProjectPath(stringArgument(step, "filename", 180, true));
        const content = stringArgument(step, "content", 12_000);
        const find = stringArgument(step, "find", 2_000);
        const replacement = stringArgument(step, "replacement", 4_000);
        const text = stringArgument(step, "text", 2_000);
        if (step.action === "replace" && !find) throw new Error("Replace steps need exact text to find.");
        if (["assert_contains", "assert_not_contains"].includes(step.action) && !text) throw new Error("Assertion steps need expected text.");
        return { action: step.action, filename, content, find, replacement, text };
      });
      if (JSON.stringify(steps).length > 32_000) throw new Error("The queued project changes exceed 32,000 characters.");
      if (args.zip !== undefined && typeof args.zip !== "boolean") throw new Error("The zip option must be true or false.");
      return { steps, zip: args.zip === true, zipFilename: stringArgument(args, "zipFilename", 120) };
    }
    case "pin_files_to_context": {
      assertKnownKeys(args, ["action", "files", "filename"]);
      const action = args.action;
      if (!["pin", "unpin", "list"].includes(action)) throw new Error("Choose pin, unpin, or list.");
      const filename = args.filename ? safeProjectPath(stringArgument(args, "filename", 180)) : "";
      const files = Array.isArray(args.files) ? args.files : [];
      if (files.length > 20) throw new Error("Pin no more than 20 files in one operation.");
      const normalizedFiles = files.map(file => {
        if (!file || typeof file !== "object" || Array.isArray(file)) throw new Error("Pinned files must include a safe name and text contents.");
        assertKnownKeys(file, ["filename", "content"]);
        const normalizedFile = { filename: safeProjectPath(stringArgument(file, "filename", 180, true)) };
        if (file.content !== undefined) normalizedFile.content = stringArgument(file, "content", 12_000, true);
        return normalizedFile;
      });
      if (normalizedFiles.reduce((total, file) => total + (file.content?.length || 0), 0) > 24_000) throw new Error("Pinned context is limited to 24,000 characters total.");
      if (action === "pin" && !normalizedFiles.length) throw new Error("Pin at least one text file.");
      if (action === "unpin" && !filename && !normalizedFiles.length) throw new Error("Name the pinned file to remove.");
      return { action, files: JSON.stringify(normalizedFiles), filename };
    }
    default: throw new Error("That browser tool is not available to AI tool-calling.");
  }
}
