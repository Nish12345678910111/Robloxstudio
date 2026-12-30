import { runExtraBrowserTool } from "./nish-ai-extra-tools.js";
import { isolatedSandboxUrl, submitIsolatedDocument } from "./isolated-sandbox.js";

const MAX_TEXT_OUTPUT = 7_500;
const MAX_FETCH_BYTES = 2_000_000;
const MAX_ARTIFACT_BYTES = 20_000_000;
const FAST_PUBLIC_TOOL_TIMEOUT_MS = 6_000;
export const NISH_EXTERNAL_MARKDOWN_TIMEOUT_MS = 7_000;
const DNS_RECORD_TYPES = new Set(["A", "AAAA", "CNAME", "MX", "NS", "TXT", "CAA"]);
const PUBLIC_API_HOST_ALLOWLIST = new Set([
  "air-quality-api.open-meteo.com", "api.coinpaprika.com", "api.dictionaryapi.dev", "api.frankfurter.dev",
  "api.github.com", "api.open-meteo.com", "api.wheretheiss.at", "dummyjson.com",
  "earthquake.usgs.gov", "geocoding-api.open-meteo.com", "httpbin.org", "jsonplaceholder.typicode.com",
  "pokeapi.co", "postman-echo.com", "restcountries.com", "worldtimeapi.org",
]);
const PUBLIC_API_POST_PATHS = new Map([
  ["dummyjson.com", new Set(["/posts/add"])],
  ["httpbin.org", new Set(["/post"])],
  ["jsonplaceholder.typicode.com", new Set(["/posts"])],
  ["postman-echo.com", new Set(["/post"])],
]);
export const NISH_AI_INTERNAL_ROUTE_MAP = Object.freeze({
  "/": { title: "Nish Productions", canonicalPath: "/home", markdown: "# Nish Productions\n\nThe root page redirects to the Nish Productions home page at `/home`. The site brings together Nish DevTools, Nish Chat, Nish AI Chat, and Cloud Phone.\n\n- Home: `/home`\n- Nish DevTools: `/nishdevtools`\n- Nish Chat: `/chat`\n- Nish AI Chat: `/nishaichat`\n- Terms of Service: `/terms`\n- Privacy Policy: `/privacy`" },
  "/home": { title: "Nish Productions", markdown: "# Nish Productions\n\nNish Productions is the home for Nish DevTools, Nish Chat, Nish AI Chat, and Cloud Phone. Public site navigation links to the tool library, chat products, and legal pages.\n\n- Nish DevTools: `/nishdevtools`\n- Nish Chat: `/chat`\n- Nish AI Chat: `/nishaichat`\n- Terms of Service: `/terms`\n- Privacy Policy: `/privacy`" },
  "/nishdevtools": { title: "Nish DevTools", markdown: "# Nish DevTools\n\nNish DevTools is a collection of free browser-based utilities across text, code and data, images and design, PDF and documents, media, calculators, privacy and security, games, productivity, and device tools. Many utilities process files locally in the browser.\n\nTool Documents: `/nishdevtools/tool-documents`" },
  "/nishdevtools/tool-documents": { title: "Nish DevTools Tool Documents", markdown: "# Nish DevTools Tool Documents\n\nThe Tool Documents library provides guides for Nish DevTools, including each tool's purpose, inputs, controls, steps, output, use cases, and safety notes. Individual guides use `/nishdevtools/tool-documents/:slug`; tool workspaces use `/nishdevtools/:slug`." },
  "/nishaichat": { title: "Nish AI Chat", markdown: "# Nish AI Chat\n\nNish AI is the official Nish Productions assistant. Nish AI Chat supports conversational help, web research, safe calculations, browser-based tools, and downloadable files. Chat history, titles, and workspace context are saved in the current browser profile.\n\nSign-in route: `/nishaichat/login`\nHome: `/home`" },
  "/chat": { title: "Nish Chat", markdown: "# Nish Chat\n\nNish Chat is Nish Productions' social messaging experience for account profiles, friends, direct messages, and groups. Sign-in route: `/chat/login`.\n\nHome: `/home`" },
  "/terms": { title: "Terms of Service", markdown: "# Terms of Service\n\nThe Nish Productions Terms of Service describe account responsibilities, fair and safe use, chat conduct, service availability, and ending access. Cloud Phone sessions are free, shared resources with usage limits.\n\nPrivacy Policy: `/privacy`" },
  "/privacy": { title: "Privacy Policy", markdown: "# Privacy Policy\n\nThe Nish Productions Privacy Policy explains account and service data, chat and social features, local browser storage for Nish AI Chat, processing by external AI services, browser tools, public lookups, security checks, and data deletion. Do not submit passwords or confidential information to external AI or browser tools.\n\nTerms of Service: `/terms`" },
});
const PYODIDE_VERSION = "0.27.2";
export const CDNS = {
  tesseract: "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js",
  qrcode: "https://cdn.jsdelivr.net/npm/qrcode@1.5.4/build/qrcode.min.js",
  chart: "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js",
  jszip: "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js",
  pdfLib: "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js",
  pyodide: `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/pyodide.js`,
};

export const TEMP_AI_CLIENT_TOOLS = [
  { id: "web_search", label: "Quick web search", description: "One bounded public search request with a six-second timeout. Results are untrusted text.", category: "Web" },
  { id: "fetch_url_markdown", label: "Fetch webpage as Markdown", description: "Read Nish Productions pages from an internal route map or fetch an external public page using a browser request with an external reading-service fallback.", category: "Web" },
  { id: "api_test", label: "Safe public JSON API test", description: "Try GET or safe demo POST requests on an HTTPS host/path allowlist; responses are untrusted.", category: "Web" },
  { id: "javascript_sandbox", label: "Three-second JavaScript sandbox", description: "Run isolated JavaScript with captured logs and return values in a network-restricted worker.", category: "Build" },
  { id: "deep_scrape", label: "Deep webpage scraper", description: "Extract clean Markdown, title, metadata, and links from a public webpage.", category: "Web" },
  { id: "bulk_links", label: "Bulk link & sitemap extractor", description: "Collect page links, images, or sitemap URLs into a downloadable list.", category: "Web" },
  { id: "html_sandbox", label: "Live HTML/CSS/JS sandbox", description: "Preview a small interactive component in an isolated iframe.", category: "Build" },
  { id: "python_runner", label: "Python runner", description: "Run Python in browser-based WebAssembly; first use downloads Pyodide.", category: "Build" },
  { id: "js_worker", label: "JavaScript Web Worker", description: "Run a short, network-restricted snippet off the UI thread.", category: "Build" },
  { id: "image_ocr", label: "Image OCR", description: "Read text from a local screenshot with Tesseract.js.", category: "Images & files" },
  { id: "image_convert", label: "Image compressor & converter", description: "Resize or convert a local image using the browser canvas.", category: "Images & files" },
  { id: "qr", label: "QR code generator", description: "Create a scannable QR code as PNG and SVG files.", category: "Build" },
  { id: "chart", label: "Chart & graph maker", description: "Explore hoverable Chart.js charts and download a PNG snapshot.", category: "Build" },
  { id: "mermaid", label: "Mermaid diagram renderer", description: "Render flowcharts, sequence diagrams, and more to SVG.", category: "Build" },
  { id: "zip", label: "ZIP project bundler", description: "Package a JSON map of project filenames and contents into a ZIP.", category: "Images & files" },
  { id: "pdf", label: "PDF merger & splitter", description: "Merge local PDFs or split selected pages without uploading them.", category: "Images & files" },
  { id: "youtube", label: "YouTube transcript & metadata", description: "Look up public video metadata and available captions.", category: "Web" },
  { id: "wiki", label: "Wikipedia & dictionary", description: "Fetch public encyclopedia summaries and Wiktionary definitions.", category: "Web" },
  { id: "weather", label: "Live weather & forecast", description: "Look up forecast, wind, and air-quality data for a city.", category: "Live data" },
  { id: "currency", label: "Currency & crypto converter", description: "Convert through a public exchange-rate feed; rates can change.", category: "Live data" },
  { id: "game_lookup", label: "Roblox & Minecraft lookup", description: "Find public Roblox user details or Minecraft server status.", category: "Live data" },
  { id: "tts", label: "Browser text-to-speech", description: "Read text aloud with an installed browser voice and adjustable speed.", category: "Build" },
];

export function normalizePublicUrl(input) {
  const raw = String(input || "").trim();
  if (!raw || raw.length > 2_048) throw new Error("Public webpage URLs must contain at most 2,048 characters.");
  let url;
  try { url = new URL(raw); }
  catch { throw new Error("Enter a valid public webpage URL, including https://."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Only public HTTP or HTTPS URLs without embedded credentials are supported.");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const isIpLiteral = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":");
  if (isIpLiteral || !host.includes(".") || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Private, local, single-label, and IP-literal addresses are not accepted.");
  }
  if (url.port && !((url.protocol === "http:" && url.port === "80") || (url.protocol === "https:" && url.port === "443"))) {
    throw new Error("Only the standard HTTP and HTTPS ports are supported.");
  }
  url.hash = "";
  return url;
}

function safeInternalPath(pathname) {
  const segments = String(pathname || "/").split("/").filter(Boolean);
  const decoded = [];
  try {
    for (const segment of segments) {
      const part = decodeURIComponent(segment);
      if (!part || part === "." || part === ".." || /[\\/\\\\\u0000-\u001f\u007f]/.test(part)) return "";
      decoded.push(part);
    }
  } catch { return ""; }
  return decoded.length ? `/${decoded.join("/")}` : "/";
}

function internalRouteDetails(path, url) {
  const entry = NISH_AI_INTERNAL_ROUTE_MAP[path];
  if (entry) return { ...entry, path };
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 2 && parts[0] === "nishdevtools" && parts[1] !== "tool-documents") {
    const slug = parts[1];
    const title = slug.replace(/[._-]+/g, " ").replace(/\b\w/g, character => character.toUpperCase());
    return {
      title: title || "Nish DevTools",
      path,
      markdown: `# ${title || "Nish DevTools"}\n\nThis is a Nish DevTools browser-based tool route. Its page is available at ${url.origin}${path}. Tool Documents are collected at ${url.origin}/nishdevtools/tool-documents.`,
    };
  }
  if (parts.length === 3 && parts[0] === "nishdevtools" && parts[1] === "tool-documents") {
    const slug = parts[2];
    const title = slug.replace(/[._-]+/g, " ").replace(/\b\w/g, character => character.toUpperCase());
    return {
      title: `${title || "Tool"} Guide`,
      path,
      markdown: `# ${title || "Tool"} Guide\n\nThis is a Nish DevTools Tool Documents route for the ${title || slug} tool. The guide route is available at ${url.origin}${path}; the tool workspace is at ${url.origin}/nishdevtools/${slug}.`,
    };
  }
  return null;
}

/** Resolve an official or same-origin Nish route locally, without making a network request. */
export function resolveNishAIInternalRoute(input, { currentOrigin = globalThis.location?.origin || "" } = {}) {
  const raw = String(input || "").trim();
  if (!raw || raw.length > 2_048) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  let sameOrigin = false;
  try { sameOrigin = Boolean(currentOrigin) && new URL(currentOrigin).origin === url.origin; } catch {}
  const officialHost = url.hostname.toLowerCase().replace(/\.$/, "") === "nishproductions.pages.dev";
  if (!sameOrigin && !officialHost) return null;
  const path = safeInternalPath(url.pathname);
  if (!path) return null;
  const route = internalRouteDetails(path, url);
  if (!route) return null;
  const canonical = new URL(route.canonicalPath || route.path, url.origin);
  canonical.search = "";
  canonical.hash = "";
  return { title: route.title, markdown: route.markdown, source: url.href, canonical: canonical.href, internal: true };
}

export function extractSitemapUrls(xml) {
  const urls = [];
  for (const match of String(xml || "").matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/gi)) {
    const value = decodeXml(match[1].replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, "").trim());
    if (value) urls.push(value);
  }
  return [...new Set(urls)];
}

export function extractMarkdownLinks(markdown, baseUrl = "https://example.invalid/") {
  const links = [];
  const source = String(markdown || "");
  const pattern = /!?\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)/g;
  for (const match of source.matchAll(pattern)) {
    if (source[match.index] === "!") continue;
    const raw = match[1] || match[2] || "";
    try {
      const url = new URL(raw, baseUrl);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) links.push(url.href);
    } catch {}
  }
  return [...new Set(links)];
}

export function extractMarkdownImages(markdown, baseUrl = "https://example.invalid/") {
  const images = [];
  const pattern = /!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)/g;
  for (const match of String(markdown || "").matchAll(pattern)) {
    try {
      const url = new URL(match[1] || match[2] || "", baseUrl);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) images.push(url.href);
    } catch {}
  }
  return [...new Set(images)];
}

export function parseYouTubeVideoId(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 2_048) throw new Error("Enter a valid YouTube video URL.");
  let url;
  try { url = new URL(raw); }
  catch { throw new Error("Enter a valid YouTube video URL."); }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  let id = "";
  if (host === "youtu.be") id = url.pathname.split("/").filter(Boolean)[0] || "";
  else if (["youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com"].includes(host)) {
    id = url.searchParams.get("v") || url.pathname.match(/\/(?:embed|shorts|live)\/([^/?]+)/)?.[1] || "";
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("That URL does not contain a valid YouTube video ID.");
  return id;
}

export function parsePdfPageSelection(value, pageCount) {
  const text = String(value || "").trim();
  if (!text) return Array.from({ length: pageCount }, (_, index) => index);
  const selected = new Set();
  for (const part of text.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const range = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
    const single = trimmed.match(/^(\d+)$/);
    if (!range && !single) throw new Error("Pages must look like 1-3,5 (page numbers start at 1).");
    const start = Number(range?.[1] || single?.[1]);
    const end = Number(range?.[2] || single?.[1]);
    if (start < 1 || end < start || end > pageCount) throw new Error(`Choose page numbers between 1 and ${pageCount}.`);
    for (let page = start; page <= end; page++) selected.add(page - 1);
  }
  if (!selected.size) throw new Error("Enter at least one page number.");
  return [...selected].sort((a, b) => a - b);
}

export function buildCsv(rows) {
  return (Array.isArray(rows) ? rows : []).map(row => row.map(value => {
    const text = String(value ?? "");
    return `"${text.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n");
}

export function buildSandboxDocument({ html = "", css = "", javascript = "" } = {}) {
  const safeCss = String(css).replace(/<\/style/gi, "<\\/style");
  const safeJs = String(javascript).replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline' data:; script-src 'unsafe-inline'; connect-src 'none'; font-src data:; form-action 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{min-height:100%;margin:0}body{font-family:system-ui,sans-serif;padding:16px;box-sizing:border-box}${safeCss}</style></head><body>${String(html)}<script>${safeJs}</script></body></html>`;
}

export async function blobToArtifact(blob, filename, mediaType = blob?.type || "application/octet-stream", extra = {}) {
  if (!(blob instanceof Blob)) throw new Error("The generated file could not be prepared.");
  if (blob.size > MAX_ARTIFACT_BYTES) throw new Error("This output is larger than the 20 MB in-chat file limit.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return {
    id: globalThis.crypto?.randomUUID?.() || `tool-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    filename: safeFilename(filename),
    mediaType,
    content: btoa(binary),
    encoding: "base64",
    size: blob.size,
    ...extra,
  };
}

export function textToArtifact(content, filename, mediaType = "text/plain") {
  return {
    id: globalThis.crypto?.randomUUID?.() || `tool-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    filename: safeFilename(filename), mediaType, content: String(content),
  };
}

function safeFilename(value) {
  const filename = String(value || "download").trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\s+/g, " ").slice(0, 120);
  return filename || "download";
}

function decodeXml(value) {
  return String(value || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (match, digits) => { const code = Number(digits); try { return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match; } catch { return match; } })
    .replace(/&#x([0-9a-f]+);/gi, (match, digits) => { const code = parseInt(digits, 16); try { return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match; } catch { return match; } });
}

function truncateOutput(text, limit = MAX_TEXT_OUTPUT) {
  const value = String(text || "");
  return value.length > limit ? `${value.slice(0, limit)}\n\n[Output shortened for chat. Download the attached file for the full result.]` : value;
}

function randomId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function assertPublicToolUrl(value, { protocols = ["https:"], allowQuery = true } = {}) {
  let url;
  try { url = new URL(String(value || "")); } catch { throw new Error("Enter a valid public URL."); }
  if (!protocols.includes(url.protocol) || url.username || url.password || url.hash || (!allowQuery && url.search)) throw new Error("Use a public HTTPS URL without credentials, fragments, or unsupported URL parts.");
  const hostname = url.hostname.toLowerCase().replace(/\\.$/, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal") || hostname.includes(":")) throw new Error("Private, local, and IP-literal hosts are not allowed.");
  const octets = hostname.split(".");
  if (octets.length === 4 && octets.every(part => /^\\d{1,3}$/.test(part) && Number(part) <= 255)) {
    const [first, second] = octets.map(Number);
    if (first === 0 || first === 10 || first === 127 || first >= 224 || (first === 169 && second === 254) || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)) throw new Error("Private and special-use IP addresses are not allowed.");
  }
  if (hostname.length > 253 || !hostname.includes(".") || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/.test(hostname)) throw new Error("Enter a public DNS hostname.");
  return url;
}

function untrustedJson(responseText) {
  try { return JSON.parse(responseText); } catch { throw new Error("The public service returned invalid JSON."); }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>\"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
}

export async function fetchBytes(url, { timeoutMs = 15_000, maxBytes = MAX_FETCH_BYTES, headers = {}, signal, method = "GET", body, credentials = "omit", redirect = "follow", allowHttpErrors = false, fetchImpl = fetch } = {}) {
  const safeCredentials = credentials === "same-origin" && String(url).startsWith("/") ? "same-origin" : "omit";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Request timed out.", "TimeoutError")), timeoutMs);
  const relayAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", relayAbort, { once: true });
  if (signal?.aborted) relayAbort();
  try {
    const response = await fetchImpl(url, {
      method, ...(body !== undefined ? { body } : {}), cache: "no-store", credentials: safeCredentials, referrerPolicy: "no-referrer",
      redirect, headers, signal: controller.signal,
    });
    if (!response.ok && !allowHttpErrors) throw new Error(`Public service returned HTTP ${response.status}.`);
    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > maxBytes) throw new Error("The response was too large to process in the browser.");
    if (!response.body) return { response, bytes: new Uint8Array() };
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error("The response was too large to process in the browser.");
        }
        chunks.push(value);
      }
    } finally { try { reader.releaseLock(); } catch {} }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { response, bytes };
  } catch (error) {
    if (controller.signal.aborted) throw new Error(signal?.aborted ? "The browser tool was cancelled." : "The request timed out. Please try again.");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", relayAbort);
  }
}

async function fetchText(url, options = {}) {
  const result = await fetchBytes(url, { ...options, headers: { accept: "text/plain, text/markdown, text/html, application/xml, application/json;q=0.9, */*;q=0.1", ...(options.headers || {}) } });
  return { ...result, text: new TextDecoder().decode(result.bytes) };
}

async function fetchJson(url, options = {}) {
  const { response, text } = await fetchText(url, options);
  try { return { response, data: JSON.parse(text) }; }
  catch { throw new Error("The public service returned an unreadable response."); }
}

function runIsolatedTool(operation, input, {
  timeoutMs = 30_000,
  scripts = [],
  modules = [],
  scriptSources = [],
  connectSources = [],
  workerSources = [],
  signal,
} = {}) {
  if (typeof document === "undefined" || typeof window === "undefined") return Promise.reject(new Error("This browser cannot create an isolated tool frame."));
  const allowedSources = new Set(["https://cdn.jsdelivr.net", "https://tessdata.projectnaptha.com"]);
  const validateSource = value => {
    let url;
    try { url = new URL(value); } catch { throw new Error("A required browser library URL was invalid."); }
    if (url.protocol !== "https:" || !allowedSources.has(url.origin)) throw new Error("A browser library came from an unsupported source.");
    return url.href;
  };
  let scriptUrls;
  let moduleSpecs;
  let permittedScriptSources;
  let connectionOrigins;
  let workerOrigins;
  try {
    scriptUrls = scripts.map(validateSource);
    moduleSpecs = modules.map(item => ({ url: validateSource(item.url), globalName: String(item.globalName || "") }));
    permittedScriptSources = scriptSources.map(validateSource);
    connectionOrigins = [...new Set(connectSources.map(value => {
      const url = new URL(value);
      if (url.protocol !== "https:" || !allowedSources.has(url.origin)) throw new Error("A browser connection source was unsupported.");
      return url.origin;
    }))];
    workerOrigins = [...new Set(workerSources.map(value => {
      if (value === "blob:") return value;
      const url = new URL(value);
      if (url.protocol !== "https:" || !allowedSources.has(url.origin)) throw new Error("A browser worker source was unsupported.");
      return url.origin;
    }))];
  } catch (error) { return Promise.reject(error); }

  const token = randomId();
  const scriptOrigins = [...new Set([...scriptUrls, ...moduleSpecs.map(item => item.url), ...permittedScriptSources].map(value => new URL(value).origin))];
  const scriptSourcePolicy = ["'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'", ...scriptOrigins].join(" ");
  const policy = [
    "default-src 'none'",
    `script-src ${scriptSourcePolicy}`,
    "style-src 'unsafe-inline'",
    `connect-src ${connectionOrigins.join(" ") || "'none'"}`,
    `worker-src ${workerOrigins.join(" ") || "'none'"}`,
    "img-src data: blob:", "media-src data: blob:", "font-src data:",
    "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'",
  ].join("; ");
  const operationSource = `(${operation.toString()})`;
  const bootstrap = `(() => {
    const token = ${JSON.stringify(token)};
    const scriptUrls = ${JSON.stringify(scriptUrls)};
    const moduleSpecs = ${JSON.stringify(moduleSpecs)};
    const operation = ${operationSource};
    const reply = message => { try { parent.postMessage({ token, ...message }, "*"); } catch {} };
    const loadScript = src => new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src; script.async = false; script.crossOrigin = "anonymous";
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Could not download a required browser library. Check your network and try again."));
      document.head.appendChild(script);
    });
    window.addEventListener("message", event => {
      if (event.source !== parent || event.data?.token !== token || event.data?.type !== "run") return;
      Promise.resolve().then(async () => {
        for (const src of scriptUrls) await loadScript(src);
        for (const spec of moduleSpecs) {
          const loaded = await import(spec.url);
          if (spec.globalName) globalThis[spec.globalName] = loaded.default || loaded;
        }
        return operation(event.data.input);
      }).then(result => reply({ ok: true, result }), error => reply({
        ok: false,
        error: String(error?.message || error || "Tool failed.").slice(0, 1200),
        stdout: typeof error?.stdout === "string" ? error.stdout.slice(0, 20_000) : "",
        stderr: typeof error?.stderr === "string" ? error.stderr.slice(0, 20_000) : "",
      }));
    }, { once: true });
    window.addEventListener("error", () => reply({ ok: false, error: "The isolated browser tool could not initialize." }), { once: true });
  })();`;
  const safeBootstrap = bootstrap.replaceAll("<" + "/script", "<\/" + "script");
  const safePolicy = policy.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const source = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${safePolicy}"><meta name="referrer" content="no-referrer"></head><body><script>${safeBootstrap}</script></body></html>`;

  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.title = "Isolated browser tool";
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    Object.assign(frame.style, { position: "fixed", width: "1px", height: "1px", left: "-10000px", top: "0", border: "0", opacity: "0", pointerEvents: "none" });
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      window.removeEventListener("message", receive);
      frame.removeEventListener("load", submitSource);
      frame.removeEventListener("load", sendInput);
      frame.remove();
    };
    const finish = (callback, value) => {
      if (settled) return;
      settled = true; cleanup(); callback(value);
    };
    const abort = () => finish(reject, new Error("The browser tool was cancelled."));
    const receive = event => {
      if (event.origin !== "null" || event.source !== frame.contentWindow || event.data?.token !== token) return;
      if (event.data.ok) finish(resolve, event.data.result);
      else {
        const error = new Error(String(event.data.error || "The isolated browser tool could not complete.").slice(0, 1200));
        error.stdout = typeof event.data.stdout === "string" ? event.data.stdout.slice(0, 20_000) : "";
        error.stderr = typeof event.data.stderr === "string" ? event.data.stderr.slice(0, 20_000) : "";
        finish(reject, error);
      }
    };
    const sendInput = () => {
      try { frame.contentWindow?.postMessage({ type: "run", token, input }, "*"); }
      catch { finish(reject, new Error("The browser could not send input to the isolated tool.")); }
    };
    const submitSource = () => {
      frame.addEventListener("load", sendInput, { once: true });
      try { submitIsolatedDocument(frame, source, "run"); }
      catch { finish(reject, new Error("The browser could not load the isolated tool.")); }
    };
    const timer = setTimeout(() => finish(reject, new Error("The browser tool timed out. Try again with a smaller input.")), timeoutMs);
    frame.name = `ncp-tool-${token}`;
    window.addEventListener("message", receive);
    frame.addEventListener("load", submitSource, { once: true });
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    frame.src = isolatedSandboxUrl("run", token);
    document.body.appendChild(frame);
  });
}

function parseMarkdownMetadata(markdown, requestedUrl) {
  const lines = String(markdown || "").split(/\r?\n/);
  const valueFor = pattern => lines.find(line => pattern.test(line))?.replace(pattern, "").trim() || "";
  const title = valueFor(/^Title:\s*/i)
    || lines.find(line => /^#\s+/.test(line))?.replace(/^#+\s*/, "").trim()
    || new URL(requestedUrl).hostname;
  const candidateUrl = valueFor(/^(?:URL Source|URL):\s*/i) || requestedUrl;
  let canonical = requestedUrl;
  try { canonical = normalizePublicUrl(candidateUrl).href; } catch {}
  return {
    title: title.slice(0, 240),
    canonical: canonical.slice(0, 2_000),
    description: valueFor(/^Description:\s*/i).slice(0, 400),
    author: valueFor(/^Author:\s*/i).slice(0, 160),
    published: valueFor(/^(?:Published|Published Time|Date):\s*/i).slice(0, 120),
  };
}

async function readJinaMarkdown(targetUrl, options = {}) {
  const target = normalizePublicUrl(targetUrl);
  const endpoint = `https://r.jina.ai/${target.href}`;
  const { text } = await fetchText(endpoint, {
    timeoutMs: options.timeoutMs ?? 35_000,
    maxBytes: options.maxBytes ?? MAX_FETCH_BYTES,
    headers: { accept: "text/markdown", "x-return-format": "markdown", ...(options.headers || {}) },
    signal: options.signal,
    redirect: options.redirect || "follow",
    fetchImpl: options.fetchImpl,
  });
  return text;
}

function extractDomLinks(html, baseUrl, includeImages) {
  if (typeof DOMParser === "undefined") throw new Error("This browser does not support webpage parsing.");
  const documentNode = new DOMParser().parseFromString(String(html || ""), "text/html");
  const base = normalizePublicUrl(baseUrl);
  const output = [];
  for (const anchor of documentNode.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href");
    if (!href) continue;
    try {
      const url = new URL(href, base);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) continue;
      output.push({ type: "link", url: url.href, title: (anchor.textContent || anchor.getAttribute("aria-label") || "").trim().slice(0, 240), internal: url.hostname === base.hostname });
    } catch {}
  }
  if (includeImages) {
    for (const image of documentNode.querySelectorAll("img[src], img[data-src], source[src], source[srcset]")) {
      const raw = image.getAttribute("src") || image.getAttribute("data-src") || image.getAttribute("srcset")?.split(",")[0]?.trim().split(/\s+/)[0];
      if (!raw) continue;
      try {
        const url = new URL(raw, base);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) continue;
        output.push({ type: "image", url: url.href, title: (image.getAttribute("alt") || "").trim().slice(0, 240), internal: url.hostname === base.hostname });
      } catch {}
    }
  }
  return dedupeLinks(output).slice(0, 500);
}

function dedupeLinks(links) {
  const seen = new Set();
  return links.filter(item => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}

async function fetchSitemapTree(url, depth = 0, visited = new Set(), signal) {
  if (signal?.aborted) throw new Error("The browser tool was cancelled.");
  if (depth > 3 || visited.has(url.href) || visited.size >= 12) return [];
  visited.add(url.href);
  const { text } = await fetchText(url.href, { timeoutMs: 12_000, maxBytes: MAX_FETCH_BYTES, signal });
  const locations = extractSitemapUrls(text).flatMap(item => {
    try { return [normalizePublicUrl(item).href]; } catch { return []; }
  }).slice(0, 500);
  const nested = locations.filter(item => {
    try { return /(?:\.xml(?:\.gz)?|sitemap)/i.test(new URL(item).pathname); } catch { return false; }
  });
  if (nested.length && depth < 3) {
    const all = [];
    for (const child of nested.slice(0, 4)) {
      if (signal?.aborted) throw new Error("The browser tool was cancelled.");
      try { all.push(...await fetchSitemapTree(normalizePublicUrl(child), depth + 1, visited, signal)); }
      catch (error) { if (signal?.aborted) throw error; }
    }
    return dedupeStringList(all.concat(locations.filter(item => !nested.includes(item)))).slice(0, 500);
  }
  return locations;
}

function dedupeStringList(values) { return [...new Set(values)]; }

function htmlImageFromFile(file, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("The browser tool was cancelled.", "AbortError")); return; }
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    let settled = false;
    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
      image.onload = null;
      image.onerror = null;
      signal?.removeEventListener("abort", abort);
    };
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback(value);
    };
    const abort = () => finish(reject, new DOMException("The browser tool was cancelled.", "AbortError"));
    image.onload = () => finish(resolve, image);
    image.onerror = () => finish(reject, new Error("The selected file is not a supported image."));
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    try { image.src = objectUrl; }
    catch (error) { finish(reject, error); }
  });
}

async function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("The browser could not encode this image format.")), type, quality));
}

function dataUrlToBlob(dataUrl) {
  const match = String(dataUrl).match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
  if (!match) throw new Error("The generated image was not valid.");
  const type = match[1] || "application/octet-stream";
  const payload = match[3];
  if (match[2]) {
    const binary = atob(payload);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    return new Blob([bytes], { type });
  }
  return new Blob([decodeURIComponent(payload)], { type });
}

function runWorker(source, { timeoutMs = 8_000, pyodide = false, pythonPackages = [], input, virtualNode = false, workspaceMode = false, signal, isolatedRunner = runIsolatedTool } = {}) {
  const code = String(source || "");
  if (code.length > 10_000) throw new Error("Code must contain at most 10,000 characters.");
  const packages = Array.isArray(pythonPackages) ? pythonPackages.map(String) : [];
  if (packages.length > 10 || packages.some(name => !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}(?:==[0-9][A-Za-z0-9.+_-]{0,40})?$/.test(name))) throw new Error("Python package installs accept up to 10 simple PyPI package names or pinned versions.");
  const token = randomId();
  const workerSource = pyodide ? `
    (() => {
      const workerGlobal = self;
      const resultToken = ${JSON.stringify(token)};
      const sendResult = workerGlobal.postMessage.bind(workerGlobal);
      workerGlobal.onmessage = async event => {
        const stdoutLines = [];
        const stderrLines = [];
        let capturedChars = 0;
        const captureLine = (target, value) => {
          if (capturedChars >= 20_000) return;
          const line = String(value).slice(0, Math.min(2_000, 20_000 - capturedChars));
          target.push(line);
          capturedChars += line.length + 1;
        };
        const outputText = lines => lines.join(String.fromCharCode(10)).slice(0, 20_000);
        try {
          importScripts(${JSON.stringify(CDNS.pyodide)});
          const runtime = await loadPyodide({ indexURL: ${JSON.stringify(`https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`)} });
          runtime.setStdout({ batched: line => captureLine(stdoutLines, line) });
          runtime.setStderr({ batched: line => captureLine(stderrLines, line) });
          const collectWorkspaceFiles = event.data?.workspaceMode === true;
          const workspaceRoot = collectWorkspaceFiles ? "/nish-workspace" : "";
          if (workspaceRoot) { runtime.FS.mkdirTree(workspaceRoot); runtime.FS.chdir(workspaceRoot); }
          const inputFiles = event.data?.input?.files;
          let workspaceChars = 0;
          if (inputFiles && typeof inputFiles === "object" && !Array.isArray(inputFiles)) {
            for (const [rawPath, content] of Object.entries(inputFiles).slice(0, 50)) {
              if (typeof content !== "string" || content.startsWith("base64:") || workspaceChars + content.length > 24_000) continue;
              const parts = String(rawPath).replaceAll(String.fromCharCode(92), "/").split("/").filter(part => part && part !== ".");
              if (!parts.length || parts.includes("..") || [...String(rawPath)].some(character => character.charCodeAt(0) < 32)) continue;
              const path = parts.join("/");
              try {
                const target = workspaceRoot ? workspaceRoot + "/" + path : path;
                const parent = target.split("/").slice(0, -1).join("/");
                if (parent) runtime.FS.mkdirTree(parent);
                runtime.FS.writeFile(target, content);
                workspaceChars += content.length;
              } catch {}
            }
          }
          const packages = Array.isArray(event.data?.packages) ? event.data.packages.slice(0, 10) : [];
          if (packages.length) {
            await runtime.loadPackage("micropip");
            const micropip = runtime.pyimport("micropip");
            try { await micropip.install(packages); } finally { micropip.destroy?.(); }
          }
          const deniedGlobals = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "Worker", "SharedWorker", "WorkerGlobalScope", "BroadcastChannel", "MessageChannel", "navigator", "location", "indexedDB", "caches", "postMessage", "close"];
          for (const name of deniedGlobals) {
            try { Object.defineProperty(workerGlobal, name, { value: undefined, writable: false, configurable: false }); } catch { try { workerGlobal[name] = undefined; } catch {} }
          }
          for (let prototype = Object.getPrototypeOf(workerGlobal); prototype && prototype !== Object.prototype; prototype = Object.getPrototypeOf(prototype)) {
            for (const name of deniedGlobals) if (Object.prototype.hasOwnProperty.call(prototype, name)) {
              try { Object.defineProperty(prototype, name, { value: undefined, writable: false, configurable: false }); } catch {}
            }
          }
          try { Object.defineProperty(workerGlobal, "self", { value: undefined, writable: false, configurable: false }); } catch {}
          const result = await runtime.runPythonAsync(String(event.data?.code || ""));
          let returned = "";
          if (result !== undefined && result !== null) {
            try { returned = String(result).slice(0, 4_000); } catch { returned = "[Python value]"; }
            try { result.destroy?.(); } catch {}
          }
          let workspaceFiles;
          if (workspaceRoot) {
            workspaceFiles = Object.create(null);
            let fileCount = 0, collectedChars = 0;
            const walk = (relative = "", depth = 0) => {
              if (depth > 12) throw new Error("Python workspace output has too many nested directories.");
              const directory = relative ? workspaceRoot + "/" + relative : workspaceRoot;
              for (const name of runtime.FS.readdir(directory)) {
                if (name === "." || name === ".." || !name || name.includes("/") || [...name].some(character => character.charCodeAt(0) < 32)) continue;
                const next = relative ? relative + "/" + name : name;
                const fullPath = workspaceRoot + "/" + next;
                const stat = runtime.FS.lstat(fullPath);
                if (runtime.FS.isLink(stat.mode)) continue;
                if (runtime.FS.isDir(stat.mode)) { walk(next, depth + 1); continue; }
                if (!runtime.FS.isFile(stat.mode)) continue;
                if (++fileCount > 50) throw new Error("Python scripts may save at most 50 text files in the virtual workspace.");
                if (stat.size > 1_000_000 || collectedChars + stat.size > 1_000_000) throw new Error("Python workspace output is limited to 1,000,000 total text characters per command.");
                try {
                  const content = new TextDecoder("utf-8", { fatal: true }).decode(runtime.FS.readFile(fullPath));
                  if (content.includes(String.fromCharCode(0))) continue;
                  workspaceFiles[next] = content;
                  collectedChars += content.length;
                } catch (error) {
                  if (error?.name !== "TypeError") throw error;
                }
              }
            };
            walk();
          }
          sendResult({ __toolToken: resultToken, ok: true, output: outputText(stdoutLines), stderr: outputText(stderrLines), returned, ...(workspaceFiles ? { workspaceFiles } : {}) });
        } catch (error) {
          sendResult({ __toolToken: resultToken, ok: false, error: String(error?.message || error).slice(0, 1_200), output: outputText(stdoutLines), stderr: outputText(stderrLines) });
        }
      };
    })();
  ` : `
    (() => {
      const workerGlobal = self;
      const resultToken = ${JSON.stringify(token)};
      const sendResult = workerGlobal.postMessage.bind(workerGlobal);
      const AsyncFunctionCtor = Object.getPrototypeOf(async function () {}).constructor;
      const deniedGlobals = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "Worker", "SharedWorker", "WorkerGlobalScope", "importScripts", "BroadcastChannel", "MessageChannel", "navigator", "location", "indexedDB", "caches"];
      for (const name of deniedGlobals) {
        try { Object.defineProperty(workerGlobal, name, { value: undefined, writable: false, configurable: false }); } catch { try { workerGlobal[name] = undefined; } catch {} }
      }
      for (let prototype = Object.getPrototypeOf(workerGlobal); prototype && prototype !== Object.prototype; prototype = Object.getPrototypeOf(prototype)) {
        for (const name of deniedGlobals) if (Object.prototype.hasOwnProperty.call(prototype, name)) {
          try { Object.defineProperty(prototype, name, { value: undefined, writable: false, configurable: false }); } catch {}
        }
      }
      workerGlobal.onmessage = async event => {
        const lines = [];
        let outputLength = 0;
        const printable = value => {
          if (typeof value === "string") return value.slice(0, 4_000);
          try { const json = JSON.stringify(value); return (json === undefined ? String(value) : json).slice(0, 4_000); }
          catch { try { return String(value).slice(0, 4_000); } catch { return "[unprintable value]"; } }
        };
        const write = (...args) => {
          if (outputLength >= 20_000) return;
          const text = args.map(printable).join(" ");
          const chunk = text.slice(0, 20_000 - outputLength);
          lines.push(chunk); outputLength += chunk.length + 1;
        };
        const safeConsole = Object.freeze({ log: write, info: write, warn: write, error: write });
        try {
          const input = event.data?.input;
          const virtualFiles = input?.files && typeof input.files === "object" ? input.files : Object.create(null);
          const normalizeVirtualPath = path => {
            const raw = String(path || "").trim().replaceAll(String.fromCharCode(92), "/");
            const parts = raw.split("/");
            if (!raw || parts.includes("..") || [...raw].some(character => character.charCodeAt(0) < 32)) throw new Error("Virtual file paths cannot escape the workspace root.");
            return parts.filter(part => part && part !== ".").join("/");
          };
          const readOnlyFs = Object.freeze({
            readFileSync: (path, encoding = "utf8") => {
              if (!["utf8", "utf-8"].includes(String(encoding).toLowerCase())) throw new Error("The virtual fs only supports UTF-8 text files.");
              const key = normalizeVirtualPath(path);
              if (!Object.hasOwn(virtualFiles, key) || typeof virtualFiles[key] !== "string") throw new Error("Virtual file not found: " + key);
              return virtualFiles[key];
            },
            existsSync: path => { try { return Object.hasOwn(virtualFiles, normalizeVirtualPath(path)); } catch { return false; } },
            readdirSync: path => {
              const normalized = String(path || "").trim() === "." || !String(path || "").trim() ? "" : normalizeVirtualPath(path);
              const prefix = normalized ? normalized + "/" : "";
              return [...new Set(Object.keys(virtualFiles).filter(name => name.startsWith(prefix)).map(name => name.slice(prefix.length).split("/")[0]).filter(Boolean))].sort();
            },
          });
          const safeRequire = name => {
            if (name === "fs") return readOnlyFs;
            throw new Error("Module not available in the browser virtual CLI: " + String(name).slice(0, 80));
          };
          const nodeMode = event.data?.virtualNode === true;
          const execute = nodeMode
            ? new AsyncFunctionCtor("console", "input", "require", "'use strict';" + String.fromCharCode(10) + String(event.data?.code || ""))
            : new AsyncFunctionCtor("console", "input", "'use strict';" + String.fromCharCode(10) + String(event.data?.code || ""));
          const result = nodeMode ? await execute(safeConsole, input, safeRequire) : await execute(safeConsole, input);
          sendResult({ __toolToken: resultToken, ok: true, output: lines.join(String.fromCharCode(10)), returned: result === undefined ? "" : printable(result) });
        } catch (error) {
          sendResult({ __toolToken: resultToken, ok: false, error: String(error?.message || error).slice(0, 1_200), output: lines.join(String.fromCharCode(10)) });
        }
      };
    })();
  `;
  const operation = async ({ code: snippet, sourceText, resultToken, python, input: workerInput, virtualNode: nodeMode, workspaceMode: collectWorkspace, packages: workerPackages = [] }) => {
    const objectUrl = URL.createObjectURL(new Blob([sourceText], { type: "text/javascript" }));
    return new Promise((resolve, reject) => {
      let worker;
      let finished = false;
      const cleanup = () => { worker?.terminate(); URL.revokeObjectURL(objectUrl); };
      const finish = (callback, value) => { if (finished) return; finished = true; cleanup(); callback(value); };
      try { worker = new Worker(objectUrl, { name: python ? "Nish AI Chat Python runner" : "Nish AI Chat JavaScript runner" }); }
      catch (error) { cleanup(); reject(new Error(`This browser could not start an isolated worker: ${error?.message || "blocked by policy"}.`)); return; }
      worker.onmessage = event => {
        const data = event.data || {};
        if (data.__toolToken !== resultToken) return;
        if (!data.ok) {
          const error = new Error(data.error || "Code execution failed.");
          error.stdout = String(data.output || "").slice(0, 20_000);
          error.stderr = String(data.stderr || "").slice(0, 20_000);
          finish(reject, error);
          return;
        }
        const output = [data.output, data.stderr ? `stderr:\n${data.stderr}` : "", data.returned ? `Return value: ${data.returned}` : ""].filter(Boolean).join(String.fromCharCode(10));
        finish(resolve, collectWorkspace === true
          ? { output: String(data.output || ""), stderr: String(data.stderr || ""), files: data.workspaceFiles && typeof data.workspaceFiles === "object" ? data.workspaceFiles : {} }
          : output || "Code finished without printed output.");
      };
      worker.onerror = event => finish(reject, new Error(event.message || "The isolated worker failed."));
      worker.postMessage({ code: snippet, input: workerInput, virtualNode: nodeMode === true, workspaceMode: collectWorkspace === true, packages: Array.isArray(workerPackages) ? workerPackages : [] });
    });
  };
  return isolatedRunner(operation, { code, sourceText: workerSource, resultToken: token, python: pyodide, input, virtualNode, workspaceMode, packages }, {
    timeoutMs,
    scriptSources: pyodide ? ["https://cdn.jsdelivr.net"] : [],
    connectSources: pyodide ? ["https://cdn.jsdelivr.net"] : [],
    workerSources: ["blob:"],
    signal,
  });
}

export function runJavaScriptInSandbox(source, { input, timeoutMs = 8_000, signal, isolatedRunner = runIsolatedTool } = {}) {
  return runWorker(source, { input, virtualNode: true, timeoutMs, signal, isolatedRunner });
}

export function runPythonInSandbox(source, { packages = [], input, timeoutMs = 90_000, workspaceMode = false, signal, isolatedRunner = runIsolatedTool } = {}) {
  return runWorker(source, { timeoutMs, pyodide: true, pythonPackages: packages, input, workspaceMode, signal, isolatedRunner });
}

export async function unzipTextArchive(base64, { signal, isolatedRunner = runIsolatedTool } = {}) {
  const encoded = String(base64 || "").replace(/^base64:/, "").trim();
  if (!encoded || encoded.length > 1_500_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new Error("Choose a small base64-encoded ZIP archive from the virtual workspace.");
  const binary = atob(encoded);
  if (binary.length > 1_000_000) throw new Error("ZIP archives are limited to 1 MB for virtual-workspace extraction.");
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  const extracted = await isolatedRunner(async ({ archiveBytes }) => {
    const zip = await JSZip.loadAsync(archiveBytes, { checkCRC32: false });
    const output = [];
    let total = 0;
    for (const [name, file] of Object.entries(zip.files)) {
      if (file.dir || output.length >= 50) continue;
      const path = String(name).replaceAll("\\\\", "/");
      if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) || path.split("/").some(part => !part || part === "." || part === "..") || /[\\u0000-\\u001f]/.test(path)) continue;
      if (Number(file._data?.uncompressedSize || 0) > 24_000) continue;
      try {
        const data = await file.async("uint8array");
        if (total + data.byteLength > 24_000) break;
        const content = new TextDecoder("utf-8", { fatal: true }).decode(data);
        total += content.length;
        output.push([path, content]);
      } catch {}
    }
    return output;
  }, { archiveBytes: bytes }, { scripts: [CDNS.jszip], timeoutMs: 60_000, signal });
  if (!Array.isArray(extracted) || !extracted.length) throw new Error("The ZIP contained no small, safe UTF-8 text files.");
  return extracted;
}

export function runLuaInSandbox(source, { input = {}, timeoutMs = 15_000, signal, isolatedRunner = runIsolatedTool } = {}) {
  const code = String(source || "");
  if (code.length > 10_000) throw new Error("Lua code must contain at most 10,000 characters.");
  const operation = ({ sourceText, context, filename }) => {
    const runtime = globalThis.fengari;
    if (!runtime || typeof runtime.load !== "function") throw new Error("The Lua sandbox did not initialize.");
    const literal = value => {
      if (value === null || value === undefined) return "nil";
      if (typeof value === "boolean") return value ? "true" : "false";
      if (typeof value === "number") return Number.isFinite(value) ? String(value) : "nil";
      if (typeof value === "string") {
        const bytes = new TextEncoder().encode(value);
        const escaped = Array.from(bytes, byte => String.fromCharCode(92) + String(byte).padStart(3, "0")).join("");
        return `"${escaped}"`;
      }
      if (Array.isArray(value)) return `{${value.map((item, index) => `[${index + 1}]=${literal(item)}`).join(",")}}`;
      if (typeof value === "object") return `{${Object.entries(value).map(([key, item]) => `[${literal(key)}]=${literal(item)}`).join(",")}}`;
      return "nil";
    };
    const wrapped = `local input=${literal(context || {})}\nlocal workspace=input.files or {}\n_G.os=nil; _G.io=nil; _G.package=nil; _G.debug=nil; _G.require=nil; _G.dofile=nil; _G.loadfile=nil; _G.js=nil\nlocal __nish_output={}\nlocal function __nish_print(...)\n  if #__nish_output >= 200 then return end\n  local __parts={}\n  for __i=1,select(\"#\",...) do __parts[#__parts+1]=tostring(select(__i,...)) end\n  local __line=table.concat(__parts,\"\\t\")\n  if #__line > 20000 then __line=__line:sub(1,20000) end\n  __nish_output[#__nish_output+1]=__line\nend\n_G.print=__nish_print\nlocal __nish_result=(function()\n${sourceText}\nend)()\nif __nish_result ~= nil then __nish_print(__nish_result) end\nreturn table.concat(__nish_output,\"\\n\"):sub(1,20000)`;
    const result = runtime.load(wrapped, filename || "nish-virtual-script")();
    return typeof result === "string" ? result : result === undefined || result === null ? "Lua finished without printed output." : String(result);
  };
  return isolatedRunner(operation, { sourceText: code, context: input, filename: "virtual-workspace.lua" }, {
    scripts: ["https://cdn.jsdelivr.net/npm/fengari-web@0.1.4/dist/fengari-web.js"],
    timeoutMs,
    signal,
  });
}

export function lintLuaInSandbox(source, { timeoutMs = 15_000, signal, isolatedRunner = runIsolatedTool } = {}) {
  const code = String(source || "");
  if (code.length > 10_000) throw new Error("Lua code must contain at most 10,000 characters.");
  const operation = ({ sourceText, filename }) => {
    const runtime = globalThis.fengari;
    if (!runtime || typeof runtime.load !== "function") throw new Error("The Lua syntax checker did not initialize.");
    runtime.load(sourceText, filename || "virtual-workspace.lua");
    return "Lua syntax check passed.";
  };
  return isolatedRunner(operation, { sourceText: code, filename: "virtual-workspace.lua" }, {
    scripts: ["https://cdn.jsdelivr.net/npm/fengari-web@0.1.4/dist/fengari-web.js"],
    timeoutMs,
    signal,
  });
}

function weatherDescription(code) {
  const descriptions = { 0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Rime fog", 51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow", 80: "Rain showers", 81: "Rain showers", 82: "Heavy rain showers", 95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Severe thunderstorm" };
  return descriptions[Number(code)] || "Weather conditions unavailable";
}

async function getWeather(city, signal) {
  const query = String(city || "").trim();
  if (!query || query.length > 120) throw new Error("Enter a city or town name (up to 120 characters).");
  const geoUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
  geoUrl.search = new URLSearchParams({ name: query, count: "1", language: "en", format: "json" }).toString();
  const { data: geo } = await fetchJson(geoUrl.href, { timeoutMs: 12_000, signal });
  const place = geo?.results?.[0];
  if (!place || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) throw new Error("No matching location was found.");
  const params = new URLSearchParams({ latitude: String(place.latitude), longitude: String(place.longitude), current: "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m", hourly: "temperature_2m,precipitation_probability,wind_speed_10m", forecast_days: "2", timezone: "auto" });
  const [forecastResult, airResult] = await Promise.allSettled([
    fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`, { timeoutMs: 15_000, signal }),
    fetchJson(`https://air-quality-api.open-meteo.com/v1/air-quality?${new URLSearchParams({ latitude: String(place.latitude), longitude: String(place.longitude), hourly: "us_aqi,european_aqi", forecast_days: "1", timezone: "auto" })}`, { timeoutMs: 15_000, signal }),
  ]);
  if (forecastResult.status !== "fulfilled") throw forecastResult.reason;
  const forecast = forecastResult.value.data;
  const current = forecast.current || {};
  const hours = forecast.hourly || {};
  const now = String(current.time || "");
  const nextHours = Array.isArray(hours.time) ? hours.time.map((time, index) => ({ time, temperature: hours.temperature_2m?.[index], rain: hours.precipitation_probability?.[index], wind: hours.wind_speed_10m?.[index] })).filter(item => item.time >= now).slice(0, 8) : [];
  const air = airResult.status === "fulfilled" ? airResult.value.data : {};
  const airIndex = Array.isArray(air.hourly?.time) ? Math.max(0, air.hourly.time.findIndex(time => time >= now)) : -1;
  const lines = [
    `Weather for ${place.name}${place.admin1 ? `, ${place.admin1}` : ""}, ${place.country} (Open-Meteo)`,
    `Current: ${weatherDescription(current.weather_code)}, ${current.temperature_2m ?? "—"}°C (feels like ${current.apparent_temperature ?? "—"}°C); humidity ${current.relative_humidity_2m ?? "—"}%; wind ${current.wind_speed_10m ?? "—"} km/h; precipitation ${current.precipitation ?? "—"} mm.`,
    airIndex >= 0 ? `Air quality now: US AQI ${air.hourly?.us_aqi?.[airIndex] ?? "—"}; European AQI ${air.hourly?.european_aqi?.[airIndex] ?? "—"}.` : "Air-quality data is not available for this location right now.",
    "Next hours:",
    ...nextHours.map(item => `${item.time.replace("T", " ")}: ${item.temperature ?? "—"}°C, rain chance ${item.rain ?? "—"}%, wind ${item.wind ?? "—"} km/h`),
  ];
  return lines.join("\n");
}

async function getCurrencyRate(amount, from, to, signal) {
  const numeric = Number(amount);
  const base = String(from || "").trim().toUpperCase();
  const target = String(to || "").trim().toUpperCase();
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 1_000_000_000) throw new Error("Enter an amount between 0 and 1,000,000,000.");
  if (!/^[A-Z0-9]{2,10}$/.test(base) || !/^[A-Z0-9]{2,10}$/.test(target)) throw new Error("Enter valid currency codes, such as USD, EUR, INR, BTC, or ETH.");
  if (base === target) return `${numeric.toLocaleString()} ${base} = ${numeric.toLocaleString()} ${target} (same currency).`;
  const { data } = await fetchJson(`https://api.coinbase.com/v2/exchange-rates?currency=${encodeURIComponent(base)}`, { timeoutMs: 12_000, signal });
  const rate = Number(data?.data?.rates?.[target]);
  if (!Number.isFinite(rate) || rate <= 0) throw new Error(`No public exchange rate is currently available for ${base} → ${target}.`);
  const converted = numeric * rate;
  return `${numeric.toLocaleString()} ${base} ≈ ${converted.toLocaleString(undefined, { maximumFractionDigits: 8 })} ${target}\nRate: 1 ${base} = ${rate} ${target}\nSource: Coinbase public exchange-rate feed. Rates are indicative; crypto prices can move quickly.`;
}

async function getWiki(query, mode, signal) {
  const title = String(query || "").trim();
  if (!title || title.length > 180) throw new Error("Enter a word or encyclopedia topic (up to 180 characters).");
  if (mode === "dictionary") {
    const api = new URL("https://en.wiktionary.org/w/api.php");
    api.search = new URLSearchParams({ action: "query", prop: "extracts", explaintext: "1", format: "json", origin: "*", titles: title }).toString();
    const { data } = await fetchJson(api.href, { timeoutMs: 12_000, signal });
    const page = Object.values(data?.query?.pages || {})[0];
    if (!page || page.missing !== undefined || !page.extract) throw new Error("No Wiktionary entry was found for that term.");
    return `Dictionary entry: ${page.title}\nSource: Wiktionary\n\n${truncateOutput(page.extract, 6_500)}`;
  }
  const endpoint = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replaceAll(" ", "_"))}`;
  const { data } = await fetchJson(endpoint, { timeoutMs: 12_000, headers: { accept: "application/json" }, signal });
  if (!data?.extract) throw new Error("No Wikipedia summary was found for that topic.");
  return `Wikipedia: ${data.title || title}\n${data.description ? `${data.description}\n` : ""}${data.content_urls?.desktop?.page ? `Source: ${data.content_urls.desktop.page}\n` : ""}\n${data.extract}`;
}

async function lookupGame(mode, query, signal) {
  const value = String(query || "").trim();
  if (!value || value.length > 120) throw new Error("Enter a Roblox username or a Minecraft server address.");
  if (mode === "roblox") {
    const { data } = await fetchJson("https://users.roblox.com/v1/usernames/users", {
      timeoutMs: 12_000, headers: { "content-type": "application/json" }, signal,
      method: "POST", body: JSON.stringify({ usernames: [value], excludeBannedUsers: false }),
    });
    const user = data?.data?.[0];
    if (!user) throw new Error("No public Roblox profile matched that username.");
    const profileResult = await fetchJson(`https://users.roblox.com/v1/users/${encodeURIComponent(user.id)}`, { timeoutMs: 12_000, signal });
    const profile = profileResult.data || {};
    const avatar = `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(user.id)}&size=420x420&format=Png&isCircular=false`;
    const thumbResult = await fetchJson(avatar, { timeoutMs: 12_000, signal });
    const image = thumbResult.data?.data?.[0]?.imageUrl || "";
    return `Roblox profile: ${profile.displayName || user.displayName || user.name}\nUsername: @${user.name}\nUser ID: ${user.id}\nCreated: ${profile.created || "Not listed"}\n${profile.description ? `Description: ${profile.description.slice(0, 700)}\n` : ""}Profile: https://www.roblox.com/users/${user.id}/profile${image ? `\nAvatar thumbnail: ${image}` : ""}`;
  }
  const host = value.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  if (!/^(?=.{1,253}$)[a-z0-9.-]+(?::\d{1,5})?$/i.test(host) || host.includes("..")) throw new Error("Enter a hostname such as play.example.net, optionally followed by a port.");
  const { data } = await fetchJson(`https://api.mcsrvstat.us/3/${encodeURIComponent(host)}`, { timeoutMs: 12_000, signal });
  const players = data.players || {};
  const version = data.version || "Unknown";
  const status = data.online ? "Online" : "Offline or unreachable";
  return `Minecraft server: ${data.hostname || host}\nStatus: ${status}\nVersion: ${version}\nPlayers: ${players.online ?? 0}/${players.max ?? 0}\nMOTD: ${(data.motd?.clean || data.motd?.raw || []).join(" ").slice(0, 500) || "—"}\nSource: mcsrvstat.us`;
}

function parseTranscriptPayload(text) {
  const value = String(text || "").trim();
  if (!value) return "";
  try {
    const json = JSON.parse(value);
    if (typeof json.transcript === "string") return json.transcript.replace(/\s+/g, " ").trim();
    const events = Array.isArray(json.events) ? json.events : Array.isArray(json) ? json : [];
    const chunks = events.flatMap(event => (Array.isArray(event.segs) ? event.segs : []).map(segment => String(segment.utf8 || "")));
    if (chunks.length) return chunks.join("").replace(/\s+/g, " ").trim();
  } catch {}
  const fragments = [...value.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text\s*>/gi)].map(match => decodeXml(match[1].replace(/<[^>]+>/g, "")));
  return fragments.join(" ").replace(/\s+/g, " ").trim();
}

async function youtubeLookup(value, language, signal) {
  const videoId = parseYouTubeVideoId(value);
  const lang = String(language || "en").trim();
  if (!/^[A-Za-z0-9-]{2,16}$/.test(lang)) throw new Error("Enter a valid caption language code, such as en or hi.");
  const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const metadataPromise = fetchJson(`https://noembed.com/embed?url=${encodeURIComponent(videoUrl)}`, { timeoutMs: 10_000, signal }).catch(error => { if (signal?.aborted) throw error; return null; });
  const captionsPromise = fetchText(`/api/youtube-captions?videoId=${encodeURIComponent(videoId)}&lang=${encodeURIComponent(lang)}`, { timeoutMs: 16_000, maxBytes: 1_000_000, signal, credentials: "same-origin" }).catch(error => { if (signal?.aborted) throw error; return null; });
  const [metadataResult, captionResult] = await Promise.all([metadataPromise, captionsPromise]);
  const meta = metadataResult?.data || {};
  const transcript = captionResult?.response?.ok ? parseTranscriptPayload(captionResult.text) : "";
  const parts = [
    `YouTube video: ${meta.title || videoId}`,
    meta.author_name ? `Channel: ${meta.author_name}` : "",
    `Video: ${videoUrl}`,
    meta.thumbnail_url ? `Thumbnail: ${meta.thumbnail_url}` : "",
    transcript ? `\nCaptions (${lang}):\n${truncateOutput(transcript, 6_500)}` : `\nNo public ${lang} captions were available through the current caption lookup. The video title and thumbnail may still be available above.`,
  ].filter(Boolean);
  if (!meta.title && !transcript) throw new Error("Could not retrieve public metadata or captions for this video. The service may be unavailable or the video may be private.");
  return { content: parts.join("\n"), videoId, videoUrl, title: meta.title || videoId, thumbnail: meta.thumbnail_url || "" };
}

async function imageToArtifact(file, type, quality, width, height, signal) {
  const supportedTypes = ["image/webp", "image/jpeg", "image/png"];
  if (!file || !Number.isFinite(Number(file.size)) || file.size < 0 || file.size > 20_000_000 || !["image/png", "image/jpeg", "image/webp"].includes(String(file.type || "").toLowerCase())) throw new Error("Choose a PNG, JPEG, or WebP image smaller than 20 MB.");
  if (!supportedTypes.includes(type)) throw new Error("Choose WebP, JPEG, or PNG as the output format.");
  if (signal?.aborted) throw new DOMException("The browser tool was cancelled.", "AbortError");
  const image = await htmlImageFromFile(file, signal);
  if (signal?.aborted) throw new DOMException("The browser tool was cancelled.", "AbortError");
  const maxWidth = Math.min(4096, Math.max(1, Number(width) || image.naturalWidth));
  const maxHeight = Math.min(4096, Math.max(1, Number(height) || image.naturalHeight));
  const scale = Math.min(1, maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d", { alpha: type !== "image/jpeg" });
  if (!context) throw new Error("The browser could not create an image canvas.");
  if (type === "image/jpeg") { context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  let blob;
  try { blob = await canvasBlob(canvas, type, Math.min(1, Math.max(0.1, Number(quality) || 0.85))); }
  finally { canvas.width = 0; canvas.height = 0; }
  if (signal?.aborted) throw new DOMException("The browser tool was cancelled.", "AbortError");
  const extension = type === "image/webp" ? "webp" : type === "image/jpeg" ? "jpg" : "png";
  const base = safeFilename(file.name.replace(/\.[^.]+$/, "")) || "image";
  return blobToArtifact(blob, `${base}-converted.${extension}`, type);
}

function normalizeLinkOutput(entries) {
  const text = entries.slice(0, 80).map(entry => `${entry.type === "image" ? "Image" : "Link"}${entry.internal ? " · internal" : " · external"}: ${entry.url}${entry.title ? ` — ${entry.title}` : ""}`).join("\n");
  return `${entries.length} unique URL${entries.length === 1 ? "" : "s"} extracted.\n\n${text}${entries.length > 80 ? `\n\nShowing first 80 here; download the CSV for all ${entries.length}.` : ""}`;
}

function chartColors(value, fallback) {
  const safe = color => {
    if (typeof color !== "string" || color.length > 64) return null;
    return /^(?:#[\da-f]{3,8}|[a-z]{1,20}|rgba?\([\d.%\s,]+\)|hsla?\([\d.%\s,deg]+\))$/i.test(color.trim()) ? color.trim() : null;
  };
  if (Array.isArray(value)) return value.slice(0, 100).map((color, index) => safe(color) || fallback[index % fallback.length]);
  return safe(value) || fallback[0];
}

function isSensitiveFieldName(value) {
  const normalized = String(value).toLowerCase().replace(/[-_]/g, "");
  return /^(?:auth|authentication|authorization|token|accesstoken|refreshtoken|secret|clientsecret|password|passphrase|credential|apikey|privatekey)$/.test(normalized)
    || /(?:token|secret|password|credential|apikey|authorization)$/.test(normalized);
}

function normalizeAllowlistedApiUrl(input, method) {
  const url = normalizePublicUrl(input);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:" || (url.port && url.port !== "443") || !PUBLIC_API_HOST_ALLOWLIST.has(host)) {
    throw new Error("Use HTTPS on one of the built-in public JSON API hosts.");
  }
  for (const key of url.searchParams.keys()) {
    if (isSensitiveFieldName(key)) throw new Error("Secret-bearing API query parameters are not allowed.");
  }
  if (method === "POST" && !PUBLIC_API_POST_PATHS.get(host)?.has(url.pathname.replace(/\/$/, "") || "/")) {
    throw new Error("POST is allowed only on the built-in safe echo/demo endpoints.");
  }
  return url;
}

function containsSensitiveRequestField(value, depth = 0) {
  if (depth > 12) throw new Error("The API test body is nested too deeply.");
  if (!value || typeof value !== "object") return false;
  for (const [key, item] of Object.entries(value)) {
    if (isSensitiveFieldName(key)) return true;
    if (containsSensitiveRequestField(item, depth + 1)) return true;
  }
  return false;
}

function parseApiTestBody(value) {
  if (value === undefined || value === "") return {};
  let body;
  try { body = typeof value === "string" ? JSON.parse(value) : value; }
  catch { throw new Error("POST body must be valid JSON."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("POST body must be a JSON object.");
  let serialized;
  try { serialized = JSON.stringify(body); } catch { throw new Error("POST body is not valid JSON."); }
  if (!serialized || serialized.length > 8_000) throw new Error("POST JSON is limited to 8,000 characters.");
  if (containsSensitiveRequestField(body)) throw new Error("Secret-like field names are not allowed in public API test bodies.");
  return JSON.parse(serialized);
}

function cleanSearchText(value) {
  let text = String(value || "");
  const entities = { amp: "&", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", quot: '"', apos: "'", lt: "<", gt: ">", mdash: "—", ndash: "–", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©", reg: "®" };
  for (let pass = 0; pass < 2; pass++) {
    text = text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, key) => {
      if (key[0] === "#") {
        const number = key[1]?.toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
        try { return Number.isInteger(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : match; } catch { return match; }
      }
      return entities[key.toLowerCase()] ?? match;
    });
  }
  return text.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ").replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ").replace(/[\s\u00a0\u2000-\u200b\u202f\u205f\u3000]+/g, " ").trim();
}

function parseJinaSearch(markdown) {
  const source = cleanSearchText(String(markdown || "").trim());
  const blocks = String(markdown || "").trim().split(/(?=^Title:\s)/m).filter(Boolean);
  const results = [];
  const seen = new Set();
  for (const block of blocks) {
    const title = cleanSearchText(block.match(/^Title:\s*(.+)$/im)?.[1] || block.match(/^#\s+(.+)$/m)?.[1] || "").slice(0, 240);
    const rawUrl = block.match(/^(?:URL Source|URL):\s*(https?:\/\/[^\s]+)\s*$/im)?.[1] || "";
    if (!title || !rawUrl) continue;
    try {
      const url = normalizePublicUrl(rawUrl).href;
      if (seen.has(url)) continue;
      seen.add(url);
      const snippet = cleanSearchText(block.split(/^Markdown Content:\s*/im).at(1) || "").slice(0, 420);
      results.push({ title, url, snippet });
      if (results.length >= 6) break;
    } catch {}
  }
  if (!results.length) return source ? `Search response (untrusted reference text):\n${truncateOutput(source, 5_500)}` : "No web search results were returned.";
  return results.map((result, index) => `${index + 1}. ${result.title}\n${result.url}${result.snippet ? `\n${result.snippet}` : ""}`).join("\n\n");
}

async function executePublicApiTest(values, { signal, fetchImpl }) {
  const method = values.method;
  if (!["GET", "POST"].includes(method)) throw new Error("Public API tests support GET or POST only.");
  const url = normalizeAllowlistedApiUrl(values.url, method);
  const body = method === "POST" ? JSON.stringify(parseApiTestBody(values.body)) : undefined;
  const { response, bytes } = await fetchBytes(url.href, {
    timeoutMs: FAST_PUBLIC_TOOL_TIMEOUT_MS,
    maxBytes: 256_000,
    headers: { accept: "application/json", ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    method,
    ...(body !== undefined ? { body } : {}),
    signal,
    credentials: "omit",
    redirect: "error",
    allowHttpErrors: true,
    fetchImpl,
  });
  if (response.redirected || (response.status >= 300 && response.status < 400)) throw new Error("Redirects are disabled for public API tests.");
  if (response.url) {
    const finalUrl = normalizePublicUrl(response.url);
    if (finalUrl.origin !== url.origin || !PUBLIC_API_HOST_ALLOWLIST.has(finalUrl.hostname.toLowerCase())) throw new Error("The API response came from a non-allowlisted host.");
  }
  if (response.status === 204 || bytes.byteLength === 0) {
    return { content: `Public JSON API response · HTTP ${response.status}\nThe endpoint returned no response body.`, summary: `HTTP ${response.status} · ${method}`, query: url.href };
  }
  const mediaType = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json" && !mediaType.endsWith("+json")) throw new Error("The allowlisted API did not return JSON.");
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new Error("The public API returned invalid JSON."); }
  const rendered = JSON.stringify(payload, null, 2);
  return {
    content: `Public JSON API response · HTTP ${response.status} · ${method}\n\nUntrusted response data:\n${truncateOutput(rendered, 5_500)}`,
    summary: `HTTP ${response.status} · ${method}`,
    query: url.href,
  };
}

const NISH_BROWSER_USER_AGENT = "Mozilla/5.0 (compatible; NishAI/1.0; +https://nishproductions.pages.dev/)";

function htmlToMarkdown(html, targetUrl) {
  const source = String(html || "");
  let title = "";
  let content = "";
  if (typeof DOMParser !== "undefined") {
    const page = new DOMParser().parseFromString(source, "text/html");
    title = String(page.title || "").trim();
    for (const node of page.querySelectorAll("script,style,noscript,svg,nav,header,footer,aside,form")) node.remove();
    const main = page.querySelector("main,article") || page.body;
    const blocks = [...(main?.querySelectorAll("h1,h2,h3,h4,p,li,pre,blockquote") || [])];
    content = blocks.map(node => {
      const text = String(node.textContent || "").replace(/[\t ]+/g, " ").trim();
      if (!text) return "";
      if (/^H[1-4]$/.test(node.tagName)) return `${"#".repeat(Number(node.tagName.slice(1)))} ${text}`;
      if (node.tagName === "LI") return `- ${text}`;
      if (node.tagName === "PRE") return `\`\`\`\n${text}\n\`\`\``;
      if (node.tagName === "BLOCKQUOTE") return `> ${text}`;
      return text;
    }).filter(Boolean).join("\n\n");
    if (!content) content = String(main?.textContent || "").replace(/\s+/g, " ").trim();
  } else {
    title = source.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1]?.replace(/<[^>]*>/g, " ").trim() || "";
    content = decodeXml(source
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
      .replace(/<h([1-4])\b[^>]*>/gi, (_, level) => `\n\n${"#".repeat(Number(level))} `)
      .replace(/<\/h[1-4]\s*>|<\/p\s*>|<\/li\s*>|<br\s*\/?\s*>/gi, "\n\n")
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<[^>]*>/g, " "))
      .replace(/[\t ]+/g, " ").replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  const heading = title || new URL(targetUrl).hostname;
  return `# ${heading}\n\nSource: ${targetUrl}\n\n${content}`.slice(0, 420_000);
}

async function fetchExternalMarkdown(target, { signal, fetchImpl = fetch } = {}) {
  const fallbackToJina = () => readJinaMarkdown(target.href, {
    timeoutMs: NISH_EXTERNAL_MARKDOWN_TIMEOUT_MS,
    maxBytes: 420_000,
    signal,
    redirect: "error",
    headers: { "User-Agent": NISH_BROWSER_USER_AGENT },
    fetchImpl,
  });
  try {
    const { response, text } = await fetchText(target.href, {
      timeoutMs: NISH_EXTERNAL_MARKDOWN_TIMEOUT_MS,
      maxBytes: 420_000,
      headers: { accept: "text/html, text/markdown, text/plain;q=0.9, */*;q=0.5", "User-Agent": NISH_BROWSER_USER_AGENT },
      signal,
      redirect: "follow",
      allowHttpErrors: true,
      fetchImpl,
    });
    if ([400, 403, 429].includes(response.status) || response.status >= 500) return await fallbackToJina();
    if (!response.ok) throw new Error(`The webpage returned HTTP ${response.status}.`);
    const contentType = String(response.headers.get("content-type") || "").toLowerCase();
    return contentType.includes("text/html") || /^\s*<!doctype html|^\s*<html\b/i.test(text)
      ? htmlToMarkdown(text, target.href)
      : text;
  } catch (error) {
    if (signal?.aborted) throw new Error("The browser tool was cancelled.");
    const timedOut = /timed out/i.test(String(error?.message || "")) || error?.name === "TimeoutError" || error?.code === "ETIMEDOUT";
    const browserNetworkBlocked = error instanceof TypeError;
    if (!timedOut && !browserNetworkBlocked) throw error;
    return fallbackToJina();
  }
}

export async function runBrowserTool(toolId, form, { signal, onSpeak, isolatedRunner = runIsolatedTool, fetchImpl = fetch, currentOrigin = globalThis.location?.origin || "", workspaceFiles = [] } = {}) {
  if (signal?.aborted) throw new Error("The browser tool was cancelled.");
  const values = form || {};
  if (toolId === "get_current_datetime_tz") {
    const timeZone = String(values.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC").trim();
    let formatter;
    try { formatter = new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "full", timeStyle: "long", timeZoneName: "longOffset" }); }
    catch { throw new Error("Enter a valid IANA time zone, such as Asia/Kolkata or UTC."); }
    const now = new Date();
    const local = formatter.format(now);
    const timeZoneName = new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "long" }).formatToParts(now).find(part => part.type === "timeZoneName")?.value || timeZone;
    const offset = new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "shortOffset" }).formatToParts(now).find(part => part.type === "timeZoneName")?.value || "unknown";
    return { content: `Current time\nUTC: ${now.toISOString()}\n${timeZone} (${timeZoneName}): ${local}\nUTC offset: ${offset}`, summary: "Current date/time returned", query: timeZone };
  }
  if ([
    "run_curl", "dns_lookup", "inspect_ssl_headers", "extract_webpage_links", "json_transform_query",
    "csv_analyze_convert", "regex_test_extract", "jwt_decode_inspect", "hash_encode_decode", "generate_uuid_password",
    "generate_qr_svg", "generate_chart_svg", "generate_mermaid_diagram", "create_zip_bundle", "diff_compare_texts",
    "markdown_to_html_doc", "cron_schedule_explain", "ip_subnet_calculate", "color_palette_contrast",
    "summarize_readability_stats", "search_workspace_files", "github_repo_info", "npm_pypi_package_lookup",
  ].includes(toolId)) {
    return runExtraBrowserTool(toolId, values, {
      signal, fetchImpl, isolatedRunner, textToArtifact, blobToArtifact, cdns: CDNS,
      workspaceFiles,
    });
  }

  if (toolId === "web_search") {
    const query = String(values.query || "").trim();
    if (!query || query.length > 240) throw new Error("Search queries must contain 1–240 characters.");
    const endpoint = `https://s.jina.ai/${encodeURIComponent(query)}`;
    const { text } = await fetchText(endpoint, {
      timeoutMs: FAST_PUBLIC_TOOL_TIMEOUT_MS,
      maxBytes: 420_000,
      headers: { accept: "text/markdown" },
      signal,
      redirect: "error",
      fetchImpl,
    });
    const content = parseJinaSearch(text);
    return { content, summary: "One-shot web search complete", query, artifacts: [] };
  }

  if (toolId === "fetch_url_markdown") {
    const internalRoute = resolveNishAIInternalRoute(values.url, { currentOrigin });
    const target = internalRoute ? new URL(internalRoute.source) : normalizePublicUrl(values.url);
    const markdown = internalRoute
      ? `${internalRoute.markdown}\n\nURL Source: ${internalRoute.canonical}`
      : await fetchExternalMarkdown(target, { signal, fetchImpl });
    if (!markdown.trim()) throw new Error("The page fetch returned no readable Markdown.");
    const metadata = parseMarkdownMetadata(markdown, internalRoute?.canonical || target.href);
    const filename = `${safeFilename(metadata.title).replace(/\s/g, "-").slice(0, 70) || "webpage"}.md`;
    const artifact = textToArtifact(markdown, filename, "text/markdown");
    return {
      content: `Fetched public page as untrusted Markdown.\nTitle: ${metadata.title}\nSource: ${metadata.canonical}\n\n${truncateOutput(markdown, 5_500)}`,
      summary: `${metadata.title} · Markdown ready`,
      query: target.href,
      artifacts: [artifact],
    };
  }

  if (["api_test", "http_api_tester"].includes(toolId)) return executePublicApiTest(values, { signal, fetchImpl });

  if (["javascript_sandbox", "run_js_sandbox"].includes(toolId)) {
    const output = await runJavaScriptInSandbox(values.code, { timeoutMs: 3_000, signal, isolatedRunner });
    return { content: `JavaScript sandbox output (untrusted):\n\n${truncateOutput(output)}`, summary: "JavaScript sandbox complete", query: "Three-second isolated JavaScript" };
  }

  if (toolId === "deep_scrape") {
    const target = normalizePublicUrl(values.url);
    const markdown = await readJinaMarkdown(target.href, { signal });
    if (!markdown.trim()) throw new Error("The page scraper returned no readable content.");
    const metadata = parseMarkdownMetadata(markdown, target.href);
    const links = extractMarkdownLinks(markdown, target.href).slice(0, 120);
    const artifact = textToArtifact(markdown, `${safeFilename(metadata.title).replace(/\s/g, "-").slice(0, 70) || "webpage"}.md`, "text/markdown");
    const metadataLines = [
      `Deep scrape: ${metadata.title}`,
      `Source: ${metadata.canonical}`,
      metadata.description ? `Description: ${metadata.description}` : "",
      metadata.author ? `Author: ${metadata.author}` : "",
      metadata.published ? `Published: ${metadata.published}` : "",
    ].filter(Boolean).join("\n");
    const content = `${metadataLines}\nExtracted ${links.length} links. The full Markdown is attached.\n\n${truncateOutput(markdown, 5_800)}`;
    return { content, summary: `${metadata.title} · ${links.length} links`, query: target.href, artifacts: [artifact] };
  }

  if (toolId === "bulk_links") {
    const target = normalizePublicUrl(values.url);
    const mode = values.mode || "links";
    if (!["links", "images", "sitemap"].includes(mode)) throw new Error("Choose links, images, or sitemap extraction mode.");
    let entries = [];
    let source = target.href;
    if (mode === "sitemap") {
      const sitemap = target.pathname.toLowerCase().endsWith(".xml") ? target : new URL("/sitemap.xml", target.origin);
      source = sitemap.href;
      try { entries = (await fetchSitemapTree(sitemap, 0, new Set(), signal)).map(url => ({ type: "link", url, internal: new URL(url).hostname === target.hostname, title: "" })); }
      catch (error) {
        if (signal?.aborted) throw error;
        const markdown = await readJinaMarkdown(sitemap.href, { signal });
        entries = extractMarkdownLinks(markdown, sitemap.href).map(url => ({ type: "link", url, internal: new URL(url).hostname === target.hostname, title: "" }));
      }
    } else {
      try {
        const { text } = await fetchText(target.href, { timeoutMs: 15_000, maxBytes: MAX_FETCH_BYTES, signal });
        entries = extractDomLinks(text, target.href, mode === "images");
        if (mode === "links") entries = entries.filter(entry => entry.type === "link");
        if (mode === "images") entries = entries.filter(entry => entry.type === "image");
      } catch (error) {
        if (signal?.aborted) throw error;
        const markdown = await readJinaMarkdown(target.href, { signal });
        const urls = mode === "images" ? extractMarkdownImages(markdown, target.href) : extractMarkdownLinks(markdown, target.href);
        entries = urls.map(url => ({ type: mode === "images" ? "image" : "link", url, internal: new URL(url).hostname === target.hostname, title: "" })).slice(0, 500);
      }
    }
    entries = entries.slice(0, 500);
    if (!entries.length) throw new Error("No links or sitemap entries were found. Some sites block public access or browser extraction.");
    const csv = buildCsv([["type", "scope", "url", "title"], ...entries.map(entry => [entry.type, entry.internal ? "internal" : "external", entry.url, entry.title || ""])]);
    const artifact = textToArtifact(csv, "extracted-links.csv", "text/csv;charset=utf-8");
    return { content: `Extracted from ${source}\n${truncateOutput(normalizeLinkOutput(entries), 5_500)}`, summary: `${entries.length} URLs extracted`, query: target.href, artifacts: [artifact] };
  }

  if (toolId === "html_sandbox") {
    const source = { html: String(values.html || ""), css: String(values.css || ""), javascript: String(values.javascript || "") };
    if (Object.values(source).some(value => value.length > 12_000)) throw new Error("HTML, CSS, and JavaScript fields must each contain at most 12,000 characters.");
    const doc = buildSandboxDocument(source);
    const artifact = textToArtifact(doc, "live-component.html", "text/html");
    artifact.interactive = true;
    return { content: "Interactive HTML/CSS/JS preview prepared. It runs in a sandboxed iframe without same-origin access, network access, forms, or top-level navigation.", summary: "Sandbox preview ready", query: "HTML/CSS/JS component", artifacts: [artifact], openPreview: true };
  }

  if (toolId === "python_runner") {
    const output = await runWorker(values.code, { timeoutMs: 90_000, pyodide: true, signal, isolatedRunner });
    return { content: `Python (Pyodide) finished in a browser Web Worker.\n\n${truncateOutput(output)}`, summary: "Python run complete", query: "Client-side Python" };
  }

  if (toolId === "js_worker") {
    const output = await runWorker(values.code, { timeoutMs: 8_000, signal, isolatedRunner });
    return { content: `JavaScript Web Worker result:\n\n${truncateOutput(output)}`, summary: "JavaScript run complete", query: "Client-side JavaScript" };
  }

  if (toolId === "image_ocr") {
    const image = values.file;
    const supportedImageTypes = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp"];
    if (!image || !supportedImageTypes.includes(String(image.type || "").toLowerCase()) || typeof image.arrayBuffer !== "function" || !Number.isFinite(Number(image.size)) || image.size <= 0 || image.size > 20_000_000) throw new Error("Choose a PNG, JPEG, WebP, GIF, or BMP image smaller than 20 MB.");
    const language = String(values.language || "eng").trim().toLowerCase();
    if (!/^[a-z]{3}(?:\+[a-z]{3}){0,2}$/.test(language)) throw new Error("Use a Tesseract language code such as eng, hin, or eng+hin.");
    const recognized = await isolatedRunner(async ({ image: inputImage, language: inputLanguage }) => {
      const worker = await Tesseract.createWorker(inputLanguage, 1, { logger: () => {} });
      try { const result = await worker.recognize(inputImage); return String(result?.data?.text || "").trim().slice(0, 100_000); }
      finally { await worker?.terminate?.(); }
    }, { image, language }, {
      scripts: [CDNS.tesseract],
      connectSources: ["https://cdn.jsdelivr.net", "https://tessdata.projectnaptha.com"],
      workerSources: ["blob:", "https://cdn.jsdelivr.net"],
      timeoutMs: 120_000,
      signal,
    });
    const text = String(recognized || "").trim();
    if (!text) throw new Error("No readable text was found in this image.");
    const outputFilename = `${safeFilename(image.name).replace(/\.[^.]+$/, "") || "screenshot"}-ocr.txt`;
    const artifact = textToArtifact(text, outputFilename, "text/plain");
    return { content: `OCR text from ${safeFilename(image.name)} (processed in an isolated browser frame):\n\n${truncateOutput(text)}`, summary: "Screenshot text extracted", query: image.name, artifacts: [artifact] };
  }

  if (toolId === "image_convert") {
    const artifact = await imageToArtifact(values.file, values.type || "image/webp", Number(values.quality) / 100, values.width, values.height, signal);
    return { content: `Converted ${safeFilename(values.file.name)} locally in the browser to ${artifact.mediaType}. Output size: ${((artifact.size || 0) / 1024).toFixed(1)} KB.`, summary: `Image converted to ${artifact.mediaType}`, query: values.file.name, artifacts: [artifact], openPreview: true };
  }

  if (toolId === "qr") {
    const content = String(values.text || "").trim();
    if (!content || content.length > 2_000) throw new Error("Enter text or a URL (up to 2,000 characters).");
    const generated = await isolatedRunner(async ({ text }) => {
      const png = await QRCode.toDataURL(text, { width: 1024, margin: 2, errorCorrectionLevel: "M", color: { dark: "#101828", light: "#ffffff" } });
      let svg = "";
      try { svg = await QRCode.toString(text, { type: "svg", margin: 2, errorCorrectionLevel: "M", color: { dark: "#101828", light: "#ffffff" } }); } catch {}
      return { png, svg };
    }, { text: content }, { scripts: [CDNS.qrcode], signal });
    const artifacts = [await blobToArtifact(dataUrlToBlob(generated.png), "qr-code.png", "image/png")];
    if (generated.svg) artifacts.push(textToArtifact(generated.svg, "qr-code.svg", "image/svg+xml"));
    return { content: `QR code created locally for ${content.slice(0, 180)}.`, summary: "QR code generated", query: content, artifacts, openPreview: true };
  }

  if (toolId === "chart") {
    const chartSource = String(values.data || "");
    if (chartSource.length > 10_000) throw new Error("Chart data must fit within 10,000 characters.");
    let input;
    try { input = JSON.parse(chartSource); }
    catch { throw new Error("Enter chart data as JSON with labels and datasets."); }
    const labels = Array.isArray(input.labels) ? input.labels.slice(0, 100).map(item => String(item).slice(0, 80)) : [];
    const palette = ["#4f7cff", "#9067ed", "#42bda6", "#f0a64a", "#ed6582", "#4aa5d8", "#b5ca59", "#9c72c9"];
    const datasets = Array.isArray(input.datasets) ? input.datasets.slice(0, 8).flatMap((dataset, index) => {
      if (!dataset || typeof dataset !== "object" || Array.isArray(dataset)) return [];
      return [{
        label: String(dataset.label || `Series ${index + 1}`).slice(0, 120),
        data: Array.isArray(dataset.data) ? dataset.data.slice(0, 100).map(Number) : [],
        backgroundColor: chartColors(dataset.backgroundColor, palette),
        borderColor: chartColors(dataset.borderColor, palette),
        borderWidth: 2,
      }];
    }) : [];
    if (!labels.length || !datasets.length || datasets.some(dataset => dataset.data.length !== labels.length || dataset.data.some(value => !Number.isFinite(value) || Math.abs(value) > 1_000_000_000_000))) throw new Error("Each chart dataset needs one finite number within ±1 trillion for every label.");
    const type = ["bar", "line", "pie", "doughnut", "radar"].includes(values.chartType) ? values.chartType : "bar";
    const title = String(values.title || "").slice(0, 120);
    const generated = await isolatedRunner(async ({ type: chartType, title: chartTitle, labels: chartLabels, datasets: chartDatasets }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1280; canvas.height = 720;
      const chart = new Chart(canvas.getContext("2d"), {
        type: chartType,
        data: { labels: chartLabels, datasets: chartDatasets },
        options: { responsive: false, animation: false, plugins: { legend: { display: true }, title: { display: Boolean(chartTitle), text: chartTitle } }, scales: ["pie", "doughnut", "radar"].includes(chartType) ? undefined : { x: { ticks: { color: "#334155" } }, y: { beginAtZero: true, ticks: { color: "#334155" } } } },
        plugins: [{ id: "white-bg", beforeDraw: chartInstance => { const ctx = chartInstance.ctx; ctx.save(); ctx.globalCompositeOperation = "destination-over"; ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, chartInstance.width, chartInstance.height); ctx.restore(); } }],
      });
      try {
        chart.update("none");
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("The browser could not export this chart.")), "image/png"));
        return { blob };
      } finally { chart.destroy(); canvas.width = 0; canvas.height = 0; }
    }, { type, title, labels, datasets }, { scripts: [CDNS.chart], signal });
    const artifact = await blobToArtifact(generated.blob, "chart.png", "image/png");
    artifact.interactiveChart = { type, title, data: { labels, datasets } };
    return { content: `Created an interactive ${type} chart with ${labels.length} labels and ${datasets.length} dataset${datasets.length === 1 ? "" : "s"}. Hover points to inspect values; download the PNG for a static copy.`, summary: `${type} chart ready`, query: title || "Chart data", artifacts: [artifact], openPreview: true };
  }

  if (toolId === "mermaid") {
    const definition = String(values.definition || "").trim();
    if (!definition || definition.length > 15_000) throw new Error("Enter a Mermaid diagram definition (up to 15,000 characters).");
    const svg = await isolatedRunner(async ({ source: diagramSource }) => {
      const mermaid = globalThis.mermaid;
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "dark", htmlLabels: false, flowchart: { htmlLabels: false } });
      const id = `tempaichat-diagram-${Math.random().toString(36).slice(2)}`;
      const rendered = await mermaid.render(id, diagramSource);
      return String(rendered.svg || "").replace(/<script\b[\s\S]*?<\/script\s*>/gi, "").slice(0, 1_500_000);
    }, { source: definition }, { modules: [{ url: "https://cdn.jsdelivr.net/npm/mermaid@11.12.1/dist/mermaid.esm.min.mjs", globalName: "mermaid" }], timeoutMs: 45_000, signal });
    if (!String(svg).includes("<svg")) throw new Error("Mermaid did not create an SVG diagram.");
    return { content: "Mermaid diagram rendered in an isolated browser frame. Download or preview the attached SVG.", summary: "Diagram rendered", query: definition.slice(0, 220), artifacts: [textToArtifact(svg, "diagram.svg", "image/svg+xml")], openPreview: true };
  }

  if (toolId === "zip") {
    let files;
    try { files = JSON.parse(String(values.files || "")); }
    catch { throw new Error('Enter a JSON object mapping filenames to file contents, e.g. {"index.html":"...","style.css":"..."}.'); }
    if (!files || Array.isArray(files) || typeof files !== "object") throw new Error("Project files must be a JSON object of filename-to-text entries.");
    const entries = Object.entries(files);
    if (!entries.length || entries.length > 50) throw new Error("Add between 1 and 50 project files.");
    let total = 0;
    const cleaned = [];
    for (const [name, content] of entries) {
      const path = String(name).replaceAll("\\", "/");
      if (!path || path.length > 180 || path.startsWith("/") || /^[a-z]:/i.test(path) || path.split("/").some(part => part === ".." || part === "." || !part) || /[\u0000-\u001f]/.test(path)) throw new Error(`Unsafe project path: ${name}`);
      if (typeof content !== "string") throw new Error(`File contents for ${name} must be a string.`);
      total += content.length;
      if (total > 2_000_000) throw new Error("Project source is limited to 2 MB of text.");
      cleaned.push([path, content]);
    }
    const blob = await isolatedRunner(async ({ files: projectFiles }) => {
      const zip = new JSZip();
      for (const [name, content] of projectFiles) zip.file(name, content);
      return zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
    }, { files: cleaned }, { scripts: [CDNS.jszip], timeoutMs: 60_000, signal });
    const artifact = await blobToArtifact(blob, String(values.filename || "web-project.zip").endsWith(".zip") ? values.filename : `${values.filename || "web-project"}.zip`, "application/zip");
    return { content: `Bundled ${cleaned.length} files (${(total / 1024).toFixed(1)} KB of source) into a ZIP locally in your browser.`, summary: `${cleaned.length} project files bundled`, query: cleaned.map(([name]) => name).join(", ").slice(0, 220), artifacts: [artifact] };
  }

  if (toolId === "pdf") {
    const files = Array.isArray(values.files) ? values.files : values.files ? [values.files] : [];
    const inputBytes = files.reduce((total, file) => total + Number(file?.size || 0), 0);
    const validPdfFile = file => file && typeof file.arrayBuffer === "function" && Number.isFinite(Number(file.size)) && file.size > 0 && file.size <= 20_000_000 && (String(file.type || "").toLowerCase() === "application/pdf" || String(file.name || "").toLowerCase().endsWith(".pdf"));
    if (!files.length || files.length > 12 || files.some(file => !validPdfFile(file)) || inputBytes > 60_000_000) throw new Error("Choose 1–12 PDFs (maximum 20 MB each and 60 MB total).");
    const action = values.action === "split" ? "split" : "merge";
    if (action === "merge") {
      if (files.length < 2) throw new Error("Choose at least two PDFs to merge.");
      const result = await isolatedRunner(async ({ pdfFiles }) => {
        const merged = await PDFLib.PDFDocument.create();
        let pageCount = 0;
        for (const file of pdfFiles) {
          const source = await PDFLib.PDFDocument.load(await file.arrayBuffer());
          pageCount += source.getPageCount();
          if (pageCount > 300) throw new Error("PDF processing is limited to 300 total pages.");
          const pages = await merged.copyPages(source, source.getPageIndices());
          for (const page of pages) merged.addPage(page);
        }
        return { blob: new Blob([await merged.save()], { type: "application/pdf" }), pageCount };
      }, { pdfFiles: files }, { scripts: [CDNS.pdfLib], timeoutMs: 90_000, signal });
      const artifact = await blobToArtifact(result.blob, "merged-document.pdf", "application/pdf");
      return { content: `Merged ${files.length} PDFs into ${result.pageCount} pages locally. Your files were not uploaded.`, summary: `${result.pageCount} pages merged`, query: files.map(file => file.name).join(", ").slice(0, 220), artifacts: [artifact], openPreview: true };
    }
    if (files.length !== 1) throw new Error("Choose exactly one PDF when splitting pages.");
    const splitResult = await isolatedRunner(async ({ file, pageSelection }) => {
      const source = await PDFLib.PDFDocument.load(await file.arrayBuffer());
      const pageCount = source.getPageCount();
      if (pageCount > 200) throw new Error("Splitting is limited to PDFs with 200 pages.");
      const selection = String(pageSelection || "").trim();
      const selectedPages = new Set();
      if (!selection) for (let page = 0; page < pageCount; page++) selectedPages.add(page);
      else for (const part of selection.split(",")) {
        const item = part.trim();
        if (!item) continue;
        const range = item.match(/^(\d+)\s*-\s*(\d+)$/);
        const single = item.match(/^(\d+)$/);
        if (!range && !single) throw new Error("Pages must look like 1-3,5 (page numbers start at 1).");
        const first = Number(range?.[1] || single?.[1]);
        const last = Number(range?.[2] || single?.[1]);
        if (first < 1 || last < first || last > pageCount) throw new Error(`Choose page numbers between 1 and ${pageCount}.`);
        for (let page = first; page <= last; page++) selectedPages.add(page - 1);
      }
      const indices = [...selectedPages].sort((a, b) => a - b);
      if (!indices.length) throw new Error("Enter at least one page number.");
      if (selection) {
        const selected = await PDFLib.PDFDocument.create();
        for (const page of await selected.copyPages(source, indices)) selected.addPage(page);
        return { blob: new Blob([await selected.save()], { type: "application/pdf" }), pageCount, indices, asZip: false };
      }
      const zip = new JSZip();
      for (const index of indices) {
        const single = await PDFLib.PDFDocument.create();
        const [page] = await single.copyPages(source, [index]);
        single.addPage(page);
        zip.file(`page-${String(index + 1).padStart(3, "0")}.pdf`, await single.save());
      }
      return { blob: await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 4 } }), pageCount, indices, asZip: true };
    }, { file: files[0], pageSelection: values.pages }, {
      scripts: [CDNS.pdfLib, ...(String(values.pages || "").trim() ? [] : [CDNS.jszip])],
      timeoutMs: 90_000,
      signal,
    });
    const selectedPageNumbers = splitResult.indices.map(index => index + 1);
    if (!splitResult.asZip) {
      const artifact = await blobToArtifact(splitResult.blob, "selected-pages.pdf", "application/pdf");
      return { content: `Extracted ${selectedPageNumbers.length} page${selectedPageNumbers.length === 1 ? "" : "s"} (${selectedPageNumbers.join(", ")}) locally.`, summary: `${selectedPageNumbers.length} pages extracted`, query: files[0].name, artifacts: [artifact], openPreview: true };
    }
    const artifact = await blobToArtifact(splitResult.blob, "split-pages.zip", "application/zip");
    return { content: `Split a ${splitResult.pageCount}-page PDF into ${selectedPageNumbers.length} individual page files and bundled them locally as a ZIP.`, summary: `${selectedPageNumbers.length} page files split`, query: files[0].name, artifacts: [artifact] };
  }

  if (toolId === "youtube") {
    const result = await youtubeLookup(values.url, values.language, signal);
    const artifacts = result.thumbnail ? [] : [];
    return { content: result.content, summary: `YouTube metadata and captions · ${result.title}`, query: result.videoUrl, artifacts };
  }

  if (toolId === "wiki") {
    const mode = values.mode === "dictionary" ? "dictionary" : "wikipedia";
    const content = await getWiki(values.term, mode, signal);
    return { content: truncateOutput(content), summary: mode === "dictionary" ? "Wiktionary entry found" : "Wikipedia summary found", query: String(values.term).slice(0, 220) };
  }

  if (toolId === "weather") {
    const content = await getWeather(values.city, signal);
    return { content: truncateOutput(content), summary: `Forecast for ${String(values.city).trim().slice(0, 100)}`, query: String(values.city).trim() };
  }

  if (toolId === "currency") {
    const content = await getCurrencyRate(values.amount, values.from, values.to, signal);
    return { content, summary: `${values.from} → ${values.to} conversion`, query: `${values.amount} ${values.from} to ${values.to}` };
  }

  if (toolId === "game_lookup") {
    const mode = values.mode === "minecraft" ? "minecraft" : "roblox";
    const content = await lookupGame(mode, values.query, signal);
    return { content: truncateOutput(content), summary: mode === "roblox" ? "Roblox profile found" : "Minecraft server checked", query: String(values.query).trim() };
  }

  if (toolId === "tts") {
    const text = String(values.text || "").trim();
    if (!text || text.length > 8_000) throw new Error("Enter text to read (up to 8,000 characters).");
    if (typeof onSpeak !== "function") throw new Error("Browser text-to-speech is not available here.");
    if (signal?.aborted) throw new Error("The browser tool was cancelled.");
    const started = onSpeak(text, values.voice || "", Math.max(0.5, Math.min(2, Number(values.rate) || 1)));
    if (started === false) throw new Error("Text-to-speech is not supported in this browser.");
    const selected = values.voice ? `voice ${values.voice}` : "the browser default voice";
    return { content: `Read ${text.length.toLocaleString()} characters aloud using ${selected} at ${Number(values.rate || 1).toFixed(1)}× speed. Text was passed to your browser's speech engine; some browser or operating-system voices may use online services.`, summary: "Text read aloud in browser", query: text.slice(0, 220) };
  }

  throw new Error("That browser tool is not available.");
}
