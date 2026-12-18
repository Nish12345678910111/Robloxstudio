const WEB_CONTAINER_MODULE_URL = "https://cdn.jsdelivr.net/npm/@webcontainer/api@1.6.4/dist/index.js";
const MAX_WEB_CONTAINER_OUTPUT = 20_000;
const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".json", ".csv", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".html", ".css",
  ".lua", ".luau", ".py", ".toml", ".yaml", ".yml", ".xml", ".svg", ".sh", ".sql", ".go", ".rs", ".c", ".h", ".cpp",
]);
const SKIP_DIRECTORIES = new Set(["node_modules", ".git", ".cache", ".vite", ".next", "coverage", "dist", "build", "target"]);

let webContainerPromise = null;
let currentWorkspaceId = "";
let trackedWorkspaceFiles = new Set();
let processQueue = Promise.resolve();

const stringBytes = value => new TextEncoder().encode(value).byteLength;

function safeWorkspacePath(value) {
  const path = String(value || "").trim().replaceAll("\\", "/");
  if (!path || path.length > 180 || path.startsWith("/") || /^[a-z]:/i.test(path) || /[\u0000-\u001f]/.test(path) || path.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("Use a safe relative path inside the browser WebContainer.");
  }
  return path;
}

function supportsSharedArrayBuffer() {
  return typeof window !== "undefined" && window.isSecureContext === true && globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer === "function";
}

async function bootWebContainer(importer = url => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ /* @vite-ignore */ url)) {
  if (!supportsSharedArrayBuffer()) throw new Error("WebContainer needs cross-origin isolation. This browser is using its isolated Worker/Pyodide fallback.");
  if (!webContainerPromise) {
    webContainerPromise = importer(WEB_CONTAINER_MODULE_URL)
      .then(module => {
        const Constructor = module?.WebContainer || module?.default?.WebContainer;
        if (!Constructor || typeof Constructor.boot !== "function") throw new Error("The browser WebContainer module did not load.");
        return Constructor.boot({ coep: "credentialless", workdirName: "nish-ai-chat" });
      })
      .catch(error => {
        webContainerPromise = null;
        throw new Error(`The browser WebContainer could not start: ${String(error?.message || error).slice(0, 240)}`);
      });
  }
  return webContainerPromise;
}

async function clearWorkspace(fs) {
  const entries = await fs.readdir(".", { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const name = String(entry?.name || "");
    if (!name || name === "." || name === ".." || name.includes("/")) continue;
    await fs.rm(name, { recursive: true, force: true }).catch(() => {});
  }
}

async function ensureDirectory(fs, path) {
  const parent = path.split("/").slice(0, -1).join("/");
  if (parent) await fs.mkdir(parent, { recursive: true });
}

async function hydrateWorkspace(webcontainer, files, workspaceId) {
  const fs = webcontainer.fs;
  const id = String(workspaceId || "default").slice(0, 160);
  if (currentWorkspaceId && currentWorkspaceId !== id) {
    await clearWorkspace(fs);
    trackedWorkspaceFiles = new Set();
  } else if (!currentWorkspaceId) {
    await clearWorkspace(fs);
  }
  currentWorkspaceId = id;

  const incoming = new Map();
  for (const [rawPath, content] of files) {
    const text = String(content);
    if (text.startsWith("base64:")) continue;
    incoming.set(safeWorkspacePath(rawPath), text);
  }
  for (const filename of trackedWorkspaceFiles) {
    if (!incoming.has(filename)) await fs.rm(filename, { recursive: false, force: true }).catch(() => {});
  }
  for (const [filename, content] of incoming) {
    await ensureDirectory(fs, filename);
    await fs.writeFile(filename, content, "utf8");
  }
  trackedWorkspaceFiles = new Set(incoming.keys());
}

async function collectWorkspaceFiles(webcontainer, currentFiles) {
  const fs = webcontainer.fs;
  const binaryFiles = new Map([...currentFiles].filter(([, content]) => String(content).startsWith("base64:")));
  const source = new Map([...currentFiles].filter(([, content]) => !String(content).startsWith("base64:")));
  const paths = [];
  async function walk(directory = "", depth = 0) {
    if (depth > 12 || paths.length >= 300) return;
    let entries;
    try { entries = await fs.readdir(directory || ".", { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      const name = String(entry?.name || "");
      if (!name || name === "." || name === ".." || name.includes("/") || name.startsWith("/") || /[\u0000-\u001f]/.test(name)) continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRECTORIES.has(name)) continue;
        await walk(directory ? `${directory}/${name}` : name, depth + 1);
      } else if (entry.isFile()) {
        const path = safeWorkspacePath(directory ? `${directory}/${name}` : name);
        const extension = path.match(/\.[^.]+$/)?.[0]?.toLowerCase() || "";
        if (TEXT_EXTENSIONS.has(extension) && !SKIP_DIRECTORIES.has(path.split("/")[0])) paths.push(path);
      }
      if (paths.length >= 300) break;
    }
  }
  await walk();
  let totalFiles = source.size + binaryFiles.size;
  let totalChars = [...source.values()].reduce((sum, value) => sum + String(value).length, 0);
  for (const path of paths) {
    const previous = source.get(path);
    if (previous === undefined && (totalFiles >= 50 || totalChars >= 24_000)) continue;
    try {
      const bytes = await fs.readFile(path);
      if (bytes.byteLength > (previous === undefined ? 12_000 : 24_000)) continue;
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (text.includes("\u0000")) continue;
      const nextTotal = totalChars - (previous === undefined ? 0 : previous.length) + text.length;
      if (nextTotal > 24_000) continue;
      source.set(path, text);
      totalChars = nextTotal;
      if (previous === undefined) totalFiles++;
    } catch {}
  }
  return new Map([...source, ...binaryFiles]);
}

function boundedEnvironment(value) {
  const environment = Object.create(null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return environment;
  for (const [rawName, rawValue] of Object.entries(value).slice(0, 30)) {
    const name = String(rawName).trim();
    const text = String(rawValue ?? "");
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,60}$/.test(name) || /(?:API.?KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL|COOKIE)/i.test(name)) continue;
    if (text.length > 500 || /[\u0000\r\n]/.test(text)) continue;
    environment[name] = text;
  }
  return environment;
}

async function spawnWebContainer(webcontainer, command, args, { signal, timeoutMs, environment } = {}) {
  if (signal?.aborted) throw new Error("The virtual command was cancelled.");
  const process = await webcontainer.spawn(command, args, {
    env: boundedEnvironment(environment),
    output: true,
  });
  const reader = process.output.getReader();
  let output = "";
  let timedOut = false;
  let timer;
  let abortHandler;
  const outputTask = (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (output.length < MAX_WEB_CONTAINER_OUTPUT) output += String(value).slice(0, MAX_WEB_CONTAINER_OUTPUT - output.length);
      }
    } catch {}
  })();
  const stopTask = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      process.kill();
      reject(new Error("The browser command reached its time limit and was stopped."));
    }, Math.max(1_000, Math.min(Number(timeoutMs) || 30_000, 120_000)));
    abortHandler = () => {
      process.kill();
      reject(new Error("The virtual command was cancelled."));
    };
    signal?.addEventListener("abort", abortHandler, { once: true });
  });
  try {
    const exitCode = await Promise.race([process.exit, stopTask]);
    await outputTask;
    const note = output.length >= MAX_WEB_CONTAINER_OUTPUT ? "\n[Process output shortened.]" : "";
    return { exitCode, output: `${output}${note}` };
  } catch (error) {
    if (!timedOut && signal?.aborted) throw new Error("The virtual command was cancelled.");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abortHandler);
    try { await reader.cancel(); } catch {}
    try { reader.releaseLock(); } catch {}
    if (signal?.aborted) process.kill();
  }
}

export async function runInBrowserWebContainer(command, args, { files, workspaceId, signal, timeoutMs = 30_000, environment = {} } = {}) {
  if (!["node", "npm", "npx"].includes(command)) throw new Error("Only node, npm, and npx may run through the browser WebContainer.");
  const run = async () => {
    const webcontainer = await bootWebContainer();
    await hydrateWorkspace(webcontainer, files instanceof Map ? files : new Map(), workspaceId);
    const result = await spawnWebContainer(webcontainer, command, args, { signal, timeoutMs, environment });
    const updatedFiles = await collectWorkspaceFiles(webcontainer, files instanceof Map ? files : new Map());
    trackedWorkspaceFiles = new Set(updatedFiles.keys());
    return { ...result, files: updatedFiles };
  };
  const operation = processQueue.then(run, run);
  processQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export function webContainerSupported() {
  return supportsSharedArrayBuffer();
}

export function resetWebContainerStateForTests() {
  webContainerPromise = null;
  currentWorkspaceId = "";
  trackedWorkspaceFiles = new Set();
  processQueue = Promise.resolve();
}
