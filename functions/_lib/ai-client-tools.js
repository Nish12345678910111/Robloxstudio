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
  "project_save", "project_export", "project_import", "project_clone", "project_preview", "project_build", "project_structure", "project_dependencies",
  "terminal_execute", "javascript_run", "python_run", "html_preview", "npm_install", "test_run", "build_run",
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
  browserFunction("run_virtual_cli", "Run safe shell-like commands inside this conversation's browser-only virtual workspace. Use this tool when the user asks to run commands, install simulated OS packages (apt, apt-get, apk, brew), test public APIs, fetch files, or execute workspace scripts; supports sequential && and ; commands, > and >> redirection, workspace file operations, safe curl/wget, jq, ZIP tools, Node/npm when WebContainer is available, and isolated JavaScript/Python/Lua fallbacks. npm package installs and npx downloads require explicit in-chat user approval before any command runs; npm lifecycle scripts are disabled. It cannot access the user's real device, filesystem, terminal, operating system, credentials, or host shell.", {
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
  browserFunction("project_save", "Save up to 50 text files together into this chat's temporary browser workspace (maximum 24,000 characters total). Existing files are preserved unless overwrite=true. Files persist only in this chat's browser-local storage; they are not uploaded to a server or written to the host operating-system filesystem. Use only for project changes the current user requested.", {
    directory: stringProperty("Optional safe project folder to prefix to each file path.", 180),
    files: { type: "object", description: "Map of safe relative paths to text contents; maximum 50 files and 24,000 characters total across the workspace.", additionalProperties: { type: "string", maxLength: 12_000 } },
    overwrite: { type: "boolean", description: "Allow replacing existing files; defaults to false." },
  }, ["files"]),
  browserFunction("project_export", "Package the selected browser-workspace folder (or the whole workspace) into a downloadable ZIP. Binary workspace files are skipped; the original workspace is unchanged.", {
    directory: stringProperty("Optional safe project folder; omit to export the whole workspace.", 180),
    filename: stringProperty("Optional ZIP download name.", 120),
  }),
  browserFunction("project_import", "Import only small, safe UTF-8 text files from an existing ZIP in this chat's virtual workspace. ZIP paths are checked against traversal, and imported code is saved but never run. Existing files are preserved unless overwrite=true.", {
    archivePath: stringProperty("Safe workspace path of a base64 ZIP artifact, maximum 1 MB when decoded.", 180),
    destinationDirectory: stringProperty("Optional safe destination folder for imported paths.", 180),
    overwrite: { type: "boolean", description: "Allow replacing destination files; defaults to false." },
  }, ["archivePath"]),
  browserFunction("project_clone", "Copy UTF-8 text files from an existing virtual-workspace project folder to a new folder; binary artifacts are skipped. This is local only; it does not clone a remote repository or execute code.", {
    sourceDirectory: stringProperty("Safe source folder; omit to copy the workspace root.", 180),
    destinationDirectory: stringProperty("Safe destination folder.", 180),
    overwrite: { type: "boolean", description: "Allow replacing matching files in the destination; defaults to false." },
  }, ["destinationDirectory"]),
  browserFunction("project_preview", "Open a static HTML project preview in a sandboxed, opaque-origin iframe with network access disabled. Reads index.html (or the named HTML file) and optional style.css and script.js from the chosen project folder; does not run a build server.", {
    directory: stringProperty("Optional safe project folder; defaults to the workspace root.", 180),
    htmlPath: stringProperty("Optional HTML file path relative to the project folder; defaults to index.html.", 180),
  }),
  browserFunction("project_build", "Run the existing npm scripts.build in the isolated browser WebContainer for a saved project. It does not install dependencies automatically; use npm_install with explicit confirmation first when packages are missing.", {
    directory: stringProperty("Optional safe project folder containing package.json.", 180),
  }),
  browserFunction("project_structure", "Inspect a compact tree of files in the virtual project without returning their contents.", {
    directory: stringProperty("Optional safe project folder.", 180),
  }),
  browserFunction("project_dependencies", "Read dependency declarations from package.json, requirements.txt, pyproject.toml, Cargo.toml, or go.mod in the virtual project. It never installs or executes them.", {
    directory: stringProperty("Optional safe project folder.", 180),
  }),
  browserFunction("terminal_execute", "Execute one supported command in this chat's isolated browser virtual CLI/WebContainer. This is not the host terminal and cannot access device files. npm package downloads require one-time user approval and lifecycle scripts are disabled.", {
    command: stringProperty("One supported command or safe virtual command sequence, maximum 500 characters.", 500),
  }, ["command"]),
  browserFunction("javascript_run", "Run JavaScript in an isolated, network-restricted browser Web Worker. It cannot access the host terminal or device files.", {
    code: stringProperty("JavaScript source, maximum 10,000 characters.", 10_000),
  }, ["code"]),
  browserFunction("python_run", "Run Python with Pyodide in an isolated browser Web Worker; only bounded virtual-workspace text files are available. It cannot access the host terminal or device files.", {
    code: stringProperty("Python source, maximum 10,000 characters.", 10_000),
  }, ["code"]),
  browserFunction("html_preview", "Preview supplied HTML/CSS/JavaScript in a sandboxed, opaque-origin iframe with external network access disabled.", {
    html: stringProperty("HTML markup, maximum 12,000 characters.", 12_000),
    css: stringProperty("CSS styles, maximum 12,000 characters.", 12_000),
    javascript: stringProperty("JavaScript source, maximum 12,000 characters.", 12_000),
  }),
  browserFunction("npm_install", "Download one or more approved npm registry packages into the temporary browser WebContainer. The user must confirm each request in the browser before any command runs; lifecycle scripts are disabled, and URL/git/file package specs are rejected.", {
    packages: { type: "array", minItems: 1, maxItems: 10, items: stringProperty("Registry package name with an optional version or semver range; no URLs, Git repositories, or local paths.", 140) },
    directory: stringProperty("Optional safe project folder containing package.json.", 180),
  }, ["packages"]),
  browserFunction("test_run", "Run an existing npm test script in the isolated browser WebContainer. It does not install dependencies. Project code is untrusted and stays in the temporary browser workspace.", {
    directory: stringProperty("Optional safe project folder containing package.json.", 180),
    script: stringProperty("Optional existing npm script name; defaults to test.", 80),
  }),
  browserFunction("build_run", "Run an existing npm build script in the isolated browser WebContainer. It does not install dependencies. Project code is untrusted and stays in the temporary browser workspace.", {
    directory: stringProperty("Optional safe project folder containing package.json.", 180),
    script: stringProperty("Optional existing npm script name; defaults to build.", 80),
  }),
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
  const files = Object.create(null);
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
    case "project_save": {
      assertKnownKeys(args, ["directory", "files", "overwrite"]);
      const files = normalizeFileMap(args.files, 50, 24_000);
      if (!Object.keys(files).length) throw new Error("Save at least one project file.");
      if (args.overwrite !== undefined && typeof args.overwrite !== "boolean") throw new Error("The overwrite option must be true or false.");
      const directory = args.directory ? safeProjectPath(stringArgument(args, "directory", 180)) : "";
      return { directory, files, overwrite: args.overwrite === true };
    }
    case "project_export": {
      assertKnownKeys(args, ["directory", "filename"]);
      const directory = args.directory ? safeProjectPath(stringArgument(args, "directory", 180)) : "";
      return { directory, filename: stringArgument(args, "filename", 120) };
    }
    case "project_import": {
      assertKnownKeys(args, ["archivePath", "destinationDirectory", "overwrite"]);
      if (args.overwrite !== undefined && typeof args.overwrite !== "boolean") throw new Error("The overwrite option must be true or false.");
      return {
        archivePath: safeProjectPath(stringArgument(args, "archivePath", 180, true)),
        destinationDirectory: args.destinationDirectory ? safeProjectPath(stringArgument(args, "destinationDirectory", 180)) : "",
        overwrite: args.overwrite === true,
      };
    }
    case "project_clone": {
      assertKnownKeys(args, ["sourceDirectory", "destinationDirectory", "overwrite"]);
      if (args.overwrite !== undefined && typeof args.overwrite !== "boolean") throw new Error("The overwrite option must be true or false.");
      return {
        sourceDirectory: args.sourceDirectory ? safeProjectPath(stringArgument(args, "sourceDirectory", 180)) : "",
        destinationDirectory: safeProjectPath(stringArgument(args, "destinationDirectory", 180, true)),
        overwrite: args.overwrite === true,
      };
    }
    case "project_preview": {
      assertKnownKeys(args, ["directory", "htmlPath"]);
      return {
        directory: args.directory ? safeProjectPath(stringArgument(args, "directory", 180)) : "",
        htmlPath: args.htmlPath ? safeProjectPath(stringArgument(args, "htmlPath", 180)) : "",
      };
    }
    case "project_build":
    case "project_structure":
    case "project_dependencies": return {
      directory: args.directory ? safeProjectPath(stringArgument(args, "directory", 180)) : "",
    };
    case "terminal_execute": assertKnownKeys(args, ["command"]); return { command: stringArgument(args, "command", 500, true) };
    case "javascript_run":
    case "python_run": assertKnownKeys(args, ["code"]); return { code: stringArgument(args, "code", 10_000, true) };
    case "html_preview": assertKnownKeys(args, ["html", "css", "javascript"]); return {
      html: stringArgument(args, "html", 12_000),
      css: stringArgument(args, "css", 12_000),
      javascript: stringArgument(args, "javascript", 12_000),
    };
    case "npm_install": {
      assertKnownKeys(args, ["packages", "directory"]);
      if (!Array.isArray(args.packages) || args.packages.length < 1 || args.packages.length > 10) throw new Error("Choose 1–10 approved npm registry packages.");
      const packages = args.packages.map(value => {
        const spec = String(value || "").trim();
        const validPackage = /^(?:@[A-Z0-9][A-Z0-9._-]{0,63}\/)?[A-Z0-9][A-Z0-9._-]{0,99}(?:@(?:latest|[0-9][A-Z0-9.+-]*|[~^<>=*][0-9A-Z.+*^~<>=|-]+))?$/i.test(spec);
        if (spec.length > 140 || !validPackage || /\s/.test(spec)) throw new Error("npm_install accepts registry package names and optional semver versions only; URLs, Git repositories, and local paths are blocked.");
        return spec;
      });
      const directory = args.directory ? safeProjectPath(stringArgument(args, "directory", 180)) : "";
      return { packages, directory };
    }
    case "test_run":
    case "build_run": {
      assertKnownKeys(args, ["directory", "script"]);
      const script = stringArgument(args, "script", 80) || (name === "test_run" ? "test" : "build");
      if (!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,79}$/.test(script)) throw new Error("Use a simple existing npm script name.");
      return { directory: args.directory ? safeProjectPath(stringArgument(args, "directory", 180)) : "", script };
    }
    default: throw new Error("That browser tool is not available to AI tool-calling.");
  }
}
