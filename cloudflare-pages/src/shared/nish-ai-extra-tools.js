const MAX_OUTPUT = 7_500;
const DNS_TYPES = new Set(["A", "AAAA", "CNAME", "MX", "NS", "TXT", "CAA"]);
const SAFE_POST_PATHS = new Map([
  ["httpbin.org", new Set(["/post"])],
  ["postman-echo.com", new Set(["/post"])],
  ["dummyjson.com", new Set(["/posts/add"])],
  ["jsonplaceholder.typicode.com", new Set(["/posts"])],
]);
const BLOCKED_CURL_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie", "host", "origin", "referer", "connection", "content-length", "api-key", "x-api-key", "x-auth-token", "access-token", "x-access-token"]);
const SENSITIVE_CURL_NAME = /(?:^|[-_])(?:auth(?:entication|orization)?|api[-_]?key|access[-_]?token|refresh[-_]?token|password|secret|credential|cookie|session)(?:$|[-_])/i;
const SECRET_CURL_BODY_KEY = /(?:api[_-]?key|(?:access|refresh)?[_-]?token|authorization|password|secret|credential|cookie|session)/i;

const text = (value, name, limit, { allowEmpty = false } = {}) => {
  const result = String(value ?? "");
  if (result.length > limit || (!allowEmpty && !result.trim())) throw new Error(`${name} must contain ${allowEmpty ? "at most" : "1–"}${limit.toLocaleString()} characters.`);
  return result;
};
const short = value => String(value ?? "").slice(0, MAX_OUTPUT);
const safeFilename = value => String(value || "download").trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\s+/g, " ").slice(0, 100) || "download";
const encodeHtml = value => String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]);
const encodeXml = value => encodeHtml(value);
const validHex = value => /^#[0-9a-f]{6}$/i.test(String(value || ""));

function assertPublicUrl(value, protocols = ["https:"]) {
  let url;
  try { url = new URL(String(value || "")); } catch { throw new Error("Enter a valid public HTTPS URL."); }
  if (!protocols.includes(url.protocol) || url.port || url.username || url.password || url.hash) throw new Error("Use a public HTTPS URL on the standard port without embedded credentials or fragments.");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".") || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.includes(":")) throw new Error("Private, local, and IP-literal hosts are not allowed.");
  if (/^\d+(?:\.\d+){3}$/.test(host)) throw new Error("Private, local, and IP-literal hosts are not allowed.");
  return url;
}

async function boundedFetch(url, { signal, fetchImpl = fetch, method = "GET", headers = {}, body, maxBytes = 300_000, timeoutMs = 8_000, redirect = "error" } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Request timed out.", "TimeoutError")), timeoutMs);
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
    const response = await fetchImpl(url, {
      method, headers, ...(body !== undefined ? { body } : {}), signal: controller.signal,
      credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", redirect,
    });
    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > maxBytes) throw new Error("The response is larger than this browser tool can safely read.");
    if (!response.body) return { response, text: "" };
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { await reader.cancel(); throw new Error("The response is larger than this browser tool can safely read."); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { response, text: new TextDecoder("utf-8", { fatal: false }).decode(bytes) };
  } catch (error) {
    if (signal?.aborted) throw new Error("The browser tool was cancelled.");
    if (error?.name === "AbortError" || error?.name === "TimeoutError") throw new Error("The request timed out or was cancelled.");
    if (error instanceof TypeError) throw new Error("The request was blocked by the browser or the public service did not permit cross-origin access.");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function artifactResult(content, summary, filename, body, mediaType, deps, openPreview = false) {
  const artifact = deps.textToArtifact(body, filename, mediaType);
  return { content, summary, query: filename, artifacts: [artifact], ...(openPreview ? { openPreview: true } : {}) };
}

async function runCurl(values, deps) {
  const target = assertPublicUrl(text(values.url, "URL", 2_048));
  if ([...target.searchParams.keys()].some(key => SECRET_CURL_BODY_KEY.test(key))) throw new Error("Do not put credentials or secret parameters in the public request URL.");
  const method = String(values.method || "GET").toUpperCase();
  if (!["GET", "HEAD", "POST"].includes(method)) throw new Error("Choose GET, HEAD, or POST.");
  const headers = new Headers({ accept: "application/json, text/plain, text/html, */*;q=0.5" });
  const rawHeaders = String(values.headers || "");
  if (rawHeaders.length > 4_000) throw new Error("Custom headers are limited to 4,000 characters.");
  for (const line of rawHeaders.split(/\r?\n/).filter(Boolean)) {
    const colon = line.indexOf(":");
    if (colon < 1) throw new Error("Each custom header must use Name: value format.");
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!/^[a-z0-9!#$%&'*+.^_`|~-]{1,80}$/.test(name) || BLOCKED_CURL_HEADERS.has(name) || SENSITIVE_CURL_NAME.test(name)) throw new Error("Credentials, browser-controlled, and hop-by-hop headers are not allowed.");
    if (/[\u0000-\u001f\u007f]/.test(value) || /\b(?:bearer\s+|basic\s+|token\s*[:=]|api[_-]?key\s*[:=]|password\s*[:=]|secret\s*[:=]|credential\s*[:=])/i.test(value)) throw new Error("Secret-like custom header values are not allowed.");
    headers.set(name, value.slice(0, 1_000));
  }
  let body;
  if (method === "POST") {
    if (!SAFE_POST_PATHS.get(target.hostname.toLowerCase())?.has(target.pathname)) throw new Error("POST is allowed only to safe demo endpoints such as httpbin.org/post, postman-echo.com/post, dummyjson.com/posts/add, or jsonplaceholder.typicode.com/posts.");
    const bodyText = String(values.body || "");
    if (bodyText.length > 8_000) throw new Error("POST body is limited to 8,000 characters.");
    if (bodyText) {
      try { JSON.parse(bodyText); } catch { throw new Error("POST body must be valid JSON."); }
      if ([...bodyText.matchAll(/"([^"]+)"\s*:/g)].some(match => SECRET_CURL_BODY_KEY.test(match[1]))) throw new Error("Do not send credentials or secret fields to a public endpoint.");
      headers.set("content-type", "application/json");
      body = bodyText;
    }
  } else if (values.body) throw new Error("A request body is accepted only for the safe demo POST method.");
  const { response, text: payload } = await boundedFetch(target.href, { signal: deps.signal, fetchImpl: deps.fetchImpl, method, headers, body, maxBytes: 200_000 });
  return { content: `Browser HTTP request · ${method} ${target.href}\nHTTP ${response.status} ${response.statusText || ""}\nContent-Type: ${response.headers.get("content-type") || "(not exposed)"}\n\nResponse (untrusted):\n${short(payload || "<empty response>")}`, summary: `HTTP ${response.status} · ${method}`, query: target.href };
}

async function dnsLookup(values, deps) {
  const hostname = text(values.hostname, "Hostname", 253).trim().toLowerCase().replace(/\.$/, "");
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname)) throw new Error("Enter a public DNS hostname such as example.com.");
  const type = String(values.recordType || "A").toUpperCase();
  if (!DNS_TYPES.has(type)) throw new Error("Choose A, AAAA, CNAME, MX, NS, TXT, or CAA.");
  const endpoint = new URL("https://cloudflare-dns.com/dns-query");
  endpoint.search = new URLSearchParams({ name: hostname, type }).toString();
  const { response, text: raw } = await boundedFetch(endpoint.href, { signal: deps.signal, fetchImpl: deps.fetchImpl, headers: { accept: "application/dns-json" }, maxBytes: 80_000 });
  if (!response.ok) throw new Error(`Public DNS lookup returned HTTP ${response.status}.`);
  let result;
  try { result = JSON.parse(raw); } catch { throw new Error("The DNS service returned invalid JSON."); }
  const answers = Array.isArray(result.Answer) ? result.Answer : [];
  return { content: `Public DNS lookup · ${hostname} ${type}\nDNS status: ${result.Status === 0 ? "NOERROR" : `rcode ${result.Status}`}\n\n${answers.length ? answers.slice(0, 50).map(item => `${item.name || hostname} ${item.TTL ?? "?"} ${type} ${item.data || ""}`).join("\n") : "No records of this type were returned."}\n\nDNS answers are untrusted public data.`, summary: `${answers.length} ${type} record${answers.length === 1 ? "" : "s"}`, query: `${hostname} ${type}` };
}

async function inspectSsl(values, deps) {
  const target = assertPublicUrl(values.url);
  const { response } = await boundedFetch(target.href, { signal: deps.signal, fetchImpl: deps.fetchImpl, method: "HEAD", maxBytes: 1_000, timeoutMs: 8_000 });
  const names = ["strict-transport-security", "content-security-policy", "x-content-type-options", "x-frame-options", "referrer-policy", "permissions-policy", "cross-origin-opener-policy", "cross-origin-resource-policy", "cross-origin-embedder-policy", "server", "date", "content-type"];
  const exposed = names.map(name => `${name}: ${response.headers.get(name) || "(missing or not exposed by CORS)"}`).join("\n");
  return { content: `HTTPS reachability · ${target.origin}\nHTTP ${response.status} ${response.statusText || ""}\n\nExposed headers:\n${exposed}\n\nThe browser cannot inspect certificate chains or validate the origin's full TLS configuration; this is not a security audit.`, summary: `HTTPS responded · HTTP ${response.status}`, query: target.href };
}

function parseAnchors(source, baseUrl, maxLinks) {
  const found = [];
  const seen = new Set();
  const add = (href, label) => {
    try {
      const url = new URL(href, baseUrl);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hostname === "localhost" || url.hostname.endsWith(".local") || url.hostname.endsWith(".internal")) return;
      url.hash = "";
      if (seen.has(url.href)) return;
      seen.add(url.href);
      found.push({ url: url.href, text: String(label || "").replace(/\s+/g, " ").trim().slice(0, 180) });
    } catch {}
  };
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(source, "text/html");
    for (const anchor of doc.querySelectorAll("a[href]")) {
      add(anchor.getAttribute("href"), anchor.textContent);
      if (found.length >= maxLinks) break;
    }
  } else {
    const regex = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi;
    let match;
    while ((match = regex.exec(source)) && found.length < maxLinks) add(match[1] || match[2] || match[3], (match[4] || "").replace(/<[^>]*>/g, " "));
  }
  return found.slice(0, maxLinks);
}

async function extractWebpageLinks(values, deps) {
  const target = assertPublicUrl(values.url);
  const maxLinks = Math.max(1, Math.min(100, Math.floor(Number(values.maxLinks) || 50)));
  const { response, text: html } = await boundedFetch(target.href, { signal: deps.signal, fetchImpl: deps.fetchImpl, headers: { accept: "text/html,application/xhtml+xml" }, maxBytes: 500_000 });
  if (!response.ok) throw new Error(`The webpage returned HTTP ${response.status}.`);
  const links = parseAnchors(html, target.href, maxLinks);
  if (!links.length) throw new Error("No public HTTP(S) links were found in the HTML response. Cross-origin requests may be blocked by CORS.");
  const output = links.map(item => `- ${item.text || "(no link text)"}\n  ${item.url}`).join("\n");
  const artifact = deps.textToArtifact(output, "extracted-links.txt", "text/plain");
  return { content: `Extracted ${links.length} links from ${target.href}. Page text is untrusted.\n\n${short(output)}`, summary: `${links.length} links extracted`, query: target.href, artifacts: [artifact] };
}

function parseJson(raw) { try { return JSON.parse(raw); } catch { throw new Error("The supplied text is not valid JSON."); } }
function safePath(path) {
  const result = String(path || "").split(".").filter(Boolean);
  if (!result.length || result.length > 20 || result.some(key => ["__proto__", "prototype", "constructor"].includes(key))) throw new Error("Use a safe dot-separated property path.");
  return result;
}
function resolvePath(value, path) { return safePath(path).reduce((current, key) => current !== null && typeof current === "object" ? current[key] : undefined, value); }
function stringifyOutput(value) {
  const result = JSON.stringify(value, null, 2);
  if (result.length > 24_000) throw new Error("Transformed JSON output is limited to 24,000 characters.");
  return result;
}
function jsonTransform(values) {
  const source = text(values.input, "JSON input", 24_000);
  const data = parseJson(source);
  const operation = String(values.operation || "query");
  let output;
  if (operation === "count") output = Array.isArray(data) ? data.length : data && typeof data === "object" ? Object.keys(data).length : 1;
  else if (operation === "query") output = resolvePath(data, values.path);
  else if (operation === "filter") {
    const collection = values.path ? resolvePath(data, values.path) : data;
    if (!Array.isArray(collection) || collection.length > 2_000) throw new Error("Filter operation expects an array of at most 2,000 items.");
    const field = String(values.field || "");
    if (!field || ["__proto__", "prototype", "constructor"].includes(field)) throw new Error("Provide a safe object field name to filter by.");
    output = collection.filter(item => item && typeof item === "object" && String(item[field] ?? "") === String(values.equals ?? "")).slice(0, Math.min(200, Number(values.limit) || 200));
  } else if (operation === "project") {
    const collection = values.path ? resolvePath(data, values.path) : data;
    const fields = String(values.field || "").split(",").map(part => part.trim()).filter(Boolean);
    if (!Array.isArray(collection) || !fields.length || fields.length > 50) throw new Error("Project expects an array and a comma-separated list of object fields.");
    if (fields.some(field => ["__proto__", "prototype", "constructor"].includes(field))) throw new Error("Unsafe object fields are not allowed.");
    output = collection.slice(0, 200).map(item => Object.fromEntries(fields.filter(field => Object.hasOwn(item || {}, field)).map(field => [field, item[field]])));
  } else if (operation === "sort") {
    const collection = values.path ? resolvePath(data, values.path) : data;
    if (!Array.isArray(collection) || collection.length > 2_000 || !values.field) throw new Error("Sort expects an array of at most 2,000 items and a field name.");
    const field = String(values.field);
    if (["__proto__", "prototype", "constructor"].includes(field)) throw new Error("Unsafe sort field.");
    output = [...collection].sort((a, b) => String(a?.[field] ?? "").localeCompare(String(b?.[field] ?? ""), undefined, { numeric: true })).slice(0, Math.min(200, Number(values.limit) || 200));
  } else if (operation === "unique") {
    const collection = values.path ? resolvePath(data, values.path) : data;
    if (!Array.isArray(collection) || collection.length > 10_000) throw new Error("Unique expects an array of at most 10,000 items.");
    const field = String(values.field || "");
    const seen = new Set();
    output = collection.filter(item => { const key = field ? item?.[field] : item; const serialized = JSON.stringify(key); if (seen.has(serialized)) return false; seen.add(serialized); return true; }).slice(0, 200);
  } else throw new Error("Choose query, filter, project, sort, count, or unique.");
  if (output === undefined) throw new Error("The JSON query path did not match a value.");
  const formatted = typeof output === "number" ? String(output) : stringifyOutput(output);
  return artifactResult(`JSON ${operation} completed locally.\n\n${short(formatted)}`, `JSON ${operation} complete`, "json-transform-result.json", formatted, "application/json", { textToArtifact: (_, filename, type) => ({ id: `extra-${Date.now()}`, filename, mediaType: type, content: formatted }) });
}

function parseCsv(source, delimiter = ",") {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && !field) quoted = true;
    else if (char === delimiter) { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") { if (char === "\r" && source[index + 1] === "\n") index++; row.push(field); rows.push(row); row = []; field = ""; }
    else field += char;
  }
  if (quoted) throw new Error("CSV input ended inside a quoted field.");
  if (field || row.length) { row.push(field); rows.push(row); }
  if (rows.at(-1)?.length === 1 && !rows.at(-1)[0]) rows.pop();
  return rows;
}
function quoteCsv(value, delimiter = ",") {
  let source = String(value ?? "");
  if (typeof value === "string" && /^\s*[=+\-@\t\r]/.test(source)) source = `'${source}`;
  return `"${source.replaceAll('"', '""')}"`;
}
function csvSerialize(rows, delimiter = ",") { return rows.map(row => row.map(value => quoteCsv(value, delimiter)).join(delimiter)).join("\r\n"); }
function csvAnalyze(values) {
  const input = text(values.input, "CSV/JSON input", 24_000);
  const operation = String(values.operation || "analyze");
  if (!["analyze", "csv_to_json", "json_to_csv", "convert_delimiter"].includes(operation)) throw new Error("Choose analyze, csv_to_json, json_to_csv, or convert_delimiter.");
  const resolveDelimiter = (value, fallback) => {
    const delimiter = String(value || fallback);
    const actual = delimiter === "\\t" ? "\t" : delimiter;
    if (![",", ";", "|", "\t"].includes(actual)) throw new Error("CSV delimiters must be comma, semicolon, pipe, or tab.");
    return actual;
  };
  let output;
  let filename = "csv-result.csv";
  let mediaType = "text/csv;charset=utf-8";
  if (operation === "json_to_csv") {
    const value = parseJson(input);
    const rows = Array.isArray(value) ? value : [value];
    if (!rows.length || rows.length > 1_000 || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) throw new Error("JSON-to-CSV expects 1–1,000 flat objects.");
    const headers = [...new Set(rows.flatMap(row => Object.keys(row)))];
    if (!headers.length || headers.length > 50) throw new Error("JSON-to-CSV needs 1–50 columns.");
    const delimiter = resolveDelimiter(values.delimiter, ",");
    output = csvSerialize([headers, ...rows.map(row => headers.map(key => row[key] && typeof row[key] === "object" ? JSON.stringify(row[key]) : row[key] ?? ""))], delimiter);
  } else {
    const inputDelimiter = resolveDelimiter(values.inputDelimiter, ",");
    const rows = parseCsv(input.replace(/^\uFEFF/, ""), inputDelimiter);
    if (!rows.length) throw new Error("CSV has no rows.");
    if (rows.length > 1_001) throw new Error("CSV analysis and conversion support at most 1,000 data rows.");
    const headers = rows[0].map(header => header.trim());
    if (!headers.length || headers.length > 100 || headers.some(header => !header) || new Set(headers).size !== headers.length) throw new Error("CSV needs 1–100 unique, non-empty header columns.");
    if (rows.some(row => row.length !== headers.length)) throw new Error("Each CSV row must have the same number of columns.");
    if (operation === "analyze") {
      const body = rows.slice(1);
      const columns = headers.map((name, columnIndex) => {
        const values = body.map(row => row[columnIndex]).filter(value => value !== "");
        const numeric = values.map(Number);
        const allNumeric = values.length > 0 && numeric.every(Number.isFinite);
        return { column: name, nonEmpty: values.length, numeric: allNumeric, ...(allNumeric ? { min: Math.min(...numeric), max: Math.max(...numeric), average: numeric.reduce((sum, n) => sum + n, 0) / numeric.length } : {}) };
      });
      output = JSON.stringify({ dataRows: body.length, columns: columns.length, columnStats: columns }, null, 2);
      filename = "csv-analysis.json";
      mediaType = "application/json";
    } else if (operation === "csv_to_json") {
      const objects = rows.slice(1).map(row => Object.fromEntries(headers.map((header, index) => [header, row[index]])));
      output = JSON.stringify(objects, null, 2);
      filename = "csv-result.json";
      mediaType = "application/json";
    } else {
      const delimiter = resolveDelimiter(values.delimiter, ";");
      output = csvSerialize(rows, delimiter);
    }
  }
  if (output.length > 24_000) throw new Error("CSV output is limited to 24,000 characters.");
  const artifact = { id: `csv-${Date.now()}`, filename, mediaType, content: output };
  return { content: `CSV operation ${operation} completed locally.\n\n${short(output)}`, summary: `${operation} complete`, query: filename, artifacts: [artifact] };
}

async function regexTest(values, deps) {
  const pattern = text(values.pattern, "Regular expression", 500);
  const input = text(values.text, "Regex input", 10_000, { allowEmpty: true });
  const flags = String(values.flags || "");
  if (!/^[gimsuy]*$/.test(flags) || new Set(flags).size !== flags.length) throw new Error("Regex flags must be unique g, i, m, s, u, or y letters.");
  const result = await deps.isolatedRunner(({ pattern: source, flags: options, input: subject }) => {
    const expression = new RegExp(source, options);
    const matches = [];
    let match;
    while ((match = expression.exec(subject)) && matches.length < 100) {
      matches.push({ match: match[0], index: match.index, groups: [...match].slice(1) });
      if (!match[0]) expression.lastIndex++;
    }
    return matches;
  }, { pattern, flags, input }, { timeoutMs: 3_000, signal: deps.signal });
  const output = JSON.stringify(result, null, 2);
  return { content: `Regex finished in an isolated browser runner. Matches: ${result.length}\n\n${short(output)}`, summary: `${result.length} regex match${result.length === 1 ? "" : "es"}`, query: pattern, artifacts: [deps.textToArtifact(output, "regex-matches.json", "application/json")] };
}

function base64UrlDecode(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[a-zA-Z0-9+/]*={0,2}$/.test(normalized)) throw new Error("JWT contains malformed base64url data.");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, char => char.charCodeAt(0)));
}
function jwtInspect(values) {
  const token = text(values.token, "JWT", 8_000).trim();
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) throw new Error("Enter a compact three-part JWT.");
  const header = parseJson(base64UrlDecode(parts[0]));
  const payload = parseJson(base64UrlDecode(parts[1]));
  if (!header || typeof header !== "object" || !payload || typeof payload !== "object") throw new Error("JWT header and payload must be JSON objects.");
  const now = Math.floor(Date.now() / 1000);
  const claims = [];
  if (Number.isFinite(Number(payload.exp))) claims.push(`exp: ${new Date(Number(payload.exp) * 1000).toISOString()} (${Number(payload.exp) <= now ? "expired" : "not expired"})`);
  if (Number.isFinite(Number(payload.nbf))) claims.push(`nbf: ${new Date(Number(payload.nbf) * 1000).toISOString()} (${Number(payload.nbf) > now ? "not active yet" : "active time reached"})`);
  if (Number.isFinite(Number(payload.iat))) claims.push(`iat: ${new Date(Number(payload.iat) * 1000).toISOString()}`);
  const output = JSON.stringify({ header, payload, registeredClaimStatus: claims, signatureBytesPresent: Boolean(parts[2]), signatureVerified: false }, null, 2);
  return { content: `JWT decoded locally (signature NOT verified; claims are untrusted).\n${claims.join("\n") || "No numeric exp, nbf, or iat claim."}\n\n${short(output)}`, summary: "JWT decoded · signature not verified", query: "JWT header and claims", artifacts: [depsArtifact(output, "jwt-inspection.json", "application/json")] };
}
function depsArtifact(content, filename, mediaType) { return { id: `local-${Date.now()}`, filename, mediaType, content }; }

async function hashEncode(values) {
  const operation = String(values.operation || "");
  const input = text(values.input, "Input", 24_000, { allowEmpty: true });
  let output;
  if (["sha256", "sha512"].includes(operation)) {
    if (!globalThis.crypto?.subtle) throw new Error("Web Crypto is unavailable in this browser.");
    const digest = await crypto.subtle.digest(operation.toUpperCase().replace("SHA", "SHA-"), new TextEncoder().encode(input));
    output = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  } else if (operation === "base64_encode") output = btoa(String.fromCharCode(...new TextEncoder().encode(input)));
  else if (operation === "base64_decode") {
    try { output = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(input), char => char.charCodeAt(0))); } catch { throw new Error("Input is not valid UTF-8 Base64."); }
  } else if (operation === "hex_encode") output = [...new TextEncoder().encode(input)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  else if (operation === "hex_decode") {
    if (input.length % 2 || !/^(?:[\da-f]{2})*$/i.test(input)) throw new Error("Hex input must contain an even number of hexadecimal characters.");
    try { output = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(input.match(/.{2}/g) || [], item => parseInt(item, 16))); } catch { throw new Error("Hex bytes are not valid UTF-8."); }
  } else if (operation === "url_encode") output = encodeURIComponent(input);
  else if (operation === "url_decode") { try { output = decodeURIComponent(input); } catch { throw new Error("URL-encoded input is invalid."); } }
  else throw new Error("Choose SHA-256, SHA-512, Base64, hex, or URL encoding.");
  return { content: `${operation} completed locally.\n\n${short(output)}`, summary: `${operation} complete`, query: operation, artifacts: [depsArtifact(output, `encoded-${operation.replace(/[^a-z0-9]+/gi, "-")}.txt`, "text/plain")] };
}

function secureRandom(count) {
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure random number generation is unavailable in this browser.");
  const bytes = new Uint8Array(count);
  crypto.getRandomValues(bytes);
  return bytes;
}
function generateRandom(values) {
  const kind = String(values.kind || "uuid");
  const count = Math.max(1, Math.min(20, Math.floor(Number(values.count) || 1)));
  let results;
  if (kind === "uuid") {
    results = Array.from({ length: count }, () => {
      const bytes = secureRandom(16);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    });
  } else if (kind === "password") {
    const length = Math.max(8, Math.min(128, Math.floor(Number(values.length) || 24)));
    const pool = `${values.lowercase === false ? "" : "abcdefghjkmnpqrstuvwxyz"}${values.uppercase === false ? "" : "ABCDEFGHJKMNPQRSTUVWXYZ"}${values.digits === false ? "" : "23456789"}${values.symbols === false ? "" : "!@#$%*-_=+?"}`;
    if (!pool) throw new Error("Enable at least one password character group.");
    results = Array.from({ length: count }, () => {
      const maxByte = 256 - (256 % pool.length);
      let password = "";
      while (password.length < length) for (const byte of secureRandom(Math.max(16, length))) { if (byte < maxByte && password.length < length) password += pool[byte % pool.length]; }
      return password;
    });
  } else throw new Error("Choose UUID or password generation.");
  const output = results.join("\n");
  return { content: `${results.length} secure ${kind === "uuid" ? "UUID" : "password"}${results.length === 1 ? "" : "s"} generated in this browser.\n\n${output}`, summary: `${results.length} ${kind === "uuid" ? "UUID" : "password"}${results.length === 1 ? "" : "s"} generated`, query: kind, artifacts: [depsArtifact(output, `${kind === "uuid" ? "uuids" : "passwords"}.txt`, "text/plain")] };
}

async function generateQrSvg(values, deps) {
  const content = text(values.text, "QR content", 2_000).trim();
  const size = Math.max(128, Math.min(2_048, Math.floor(Number(values.size) || 512)));
  const foreground = values.foreground || "#101828";
  const background = values.background || "#ffffff";
  if (!validHex(foreground) || !validHex(background)) throw new Error("QR colors must use six-digit hex colors such as #101828.");
  const generated = await deps.isolatedRunner(async ({ content: value, size: dimension, foreground: fg, background: bg }) => ({
    svg: await QRCode.toString(value, { type: "svg", width: dimension, margin: 2, errorCorrectionLevel: "M", color: { dark: fg, light: bg } }),
  }), { content, size, foreground, background }, { scripts: [deps.cdns.qrcode], timeoutMs: 15_000, signal: deps.signal });
  const svg = String(generated?.svg || "");
  if (!svg.startsWith("<svg") && !svg.includes("<svg")) throw new Error("The QR library returned no SVG.");
  const artifact = deps.textToArtifact(svg, "qr-code.svg", "image/svg+xml");
  return { content: `Created a ${size} pixel QR SVG in an isolated browser frame. The content was not uploaded.`, summary: "QR SVG generated", query: content.slice(0, 180), artifacts: [artifact], openPreview: true };
}

function chartSvg(values) {
  const labels = Array.isArray(values.labels) ? values.labels.map(value => String(value).slice(0, 80)) : [];
  const data = Array.isArray(values.values) ? values.values.map(Number) : [];
  if (!labels.length || labels.length > 30 || data.length !== labels.length || data.some(value => !Number.isFinite(value) || Math.abs(value) > 1e9)) throw new Error("Provide 1–30 matching labels and finite numeric values within ±1 billion.");
  const type = String(values.chartType || "bar");
  if (!["bar", "line", "pie"].includes(type)) throw new Error("Choose bar, line, or pie.");
  const width = 900, height = 560, left = 100, right = 35, top = 70, bottom = 95;
  const max = Math.max(1, ...data.map(value => Math.abs(value)));
  const title = encodeXml(values.title || "Chart");
  const colors = ["#597bff", "#9b68ea", "#22aa90", "#ff9d48", "#ec647f", "#35a3d8", "#afbe43", "#8b6bc7"];
  let shapes = "";
  if (type === "bar") {
    const step = (width - left - right) / labels.length;
    const zeroY = top + (height - top - bottom) / 2;
    shapes = `<line x1="${left}" y1="${zeroY}" x2="${width - right}" y2="${zeroY}" stroke="#94a3b8"/>` + data.map((value, i) => {
      const h = Math.abs(value) / max * (height - top - bottom) * 0.42;
      const y = value >= 0 ? zeroY - h : zeroY;
      return `<rect x="${left + i * step + step * 0.16}" y="${y}" width="${step * 0.68}" height="${Math.max(1, h)}" rx="6" fill="${colors[i % colors.length]}"/><text x="${left + (i + .5) * step}" y="${value >= 0 ? y - 8 : y + h + 18}" text-anchor="middle" class="value">${encodeXml(value)}</text><text x="${left + (i + .5) * step}" y="${height - 45}" text-anchor="middle" class="label">${encodeXml(labels[i].slice(0, 16))}</text>`;
    }).join("");
  } else if (type === "line") {
    const step = labels.length > 1 ? (width - left - right) / (labels.length - 1) : 0;
    const points = data.map((value, i) => `${left + i * step},${top + (max - value) / (max * 2) * (height - top - bottom)}`).join(" ");
    shapes = `<polyline points="${points}" fill="none" stroke="#597bff" stroke-width="4" stroke-linejoin="round"/>` + data.map((value, i) => {
      const x = left + i * step, y = top + (max - value) / (max * 2) * (height - top - bottom);
      return `<circle cx="${x}" cy="${y}" r="6" fill="${colors[i % colors.length]}"/><text x="${x}" y="${y - 12}" text-anchor="middle" class="value">${encodeXml(value)}</text><text x="${x}" y="${height - 45}" text-anchor="middle" class="label">${encodeXml(labels[i].slice(0, 14))}</text>`;
    }).join("");
  } else {
    if (data.some(value => value < 0) || !data.some(value => value > 0)) throw new Error("Pie charts need non-negative values with a positive total.");
    let angle = -Math.PI / 2;
    const total = data.reduce((sum, value) => sum + value, 0);
    const cx = 340, cy = 315, radius = 190;
    shapes = data.map((value, index) => {
      const next = angle + value / total * Math.PI * 2;
      const x1 = cx + radius * Math.cos(angle), y1 = cy + radius * Math.sin(angle);
      const x2 = cx + radius * Math.cos(next), y2 = cy + radius * Math.sin(next);
      const large = next - angle > Math.PI ? 1 : 0;
      const path = `<path d="M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z" fill="${colors[index % colors.length]}" stroke="#fff" stroke-width="3"/>`;
      const legend = `<rect x="600" y="${130 + index * 34}" width="16" height="16" rx="4" fill="${colors[index % colors.length]}"/><text x="626" y="${144 + index * 34}" class="label">${encodeXml(labels[index].slice(0, 24))}: ${encodeXml(value)}</text>`;
      angle = next;
      return path + legend;
    }).join("");
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}"><rect width="100%" height="100%" fill="#f8fafc"/><style>text{font-family:Inter,system-ui,sans-serif;fill:#18243a}.title{font-size:24px;font-weight:700}.label{font-size:14px}.value{font-size:13px;font-weight:700}</style><text x="${width / 2}" y="38" text-anchor="middle" class="title">${title}</text>${shapes}</svg>`;
  return svg;
}
function generateChartSvg(values, deps) {
  const svg = chartSvg(values);
  return { content: `Created a self-contained ${values.chartType || "bar"} chart SVG with ${values.labels.length} values.`, summary: "Chart SVG generated", query: values.title || "Chart", artifacts: [deps.textToArtifact(svg, "chart.svg", "image/svg+xml")], openPreview: true };
}

function generateMermaidSvg(values, deps) {
  const definition = text(values.definition, "Diagram definition", 8_000).trim();
  const lines = definition.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("%%"));
  const flow = lines[0]?.match(/^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/i);
  const seq = /^sequenceDiagram\b/i.test(lines[0] || "");
  let nodes = [];
  let edges = [];
  let title = "Diagram";
  if (flow) {
    const nodeMap = new Map();
    const parseNode = token => {
      const match = String(token).trim().match(/^([A-Za-z0-9_]{1,30})(?:\[([^\]]{0,120})\]|\(([^)]{0,120})\)|\{([^}]{0,120})\})?$/);
      if (!match) throw new Error(`Unsupported Mermaid node syntax: ${token.slice(0, 50)}`);
      const [, id, square, round, curly] = match;
      const label = square ?? round ?? curly ?? id;
      if (!nodeMap.has(id)) nodeMap.set(id, { id, label, shape: square !== undefined ? "rect" : round !== undefined ? "round" : curly !== undefined ? "diamond" : "rect" });
      return id;
    };
    for (const line of lines.slice(1)) {
      if (/^title\s+/i.test(line)) { title = line.replace(/^title\s+/i, "").slice(0, 120); continue; }
      const match = line.match(/^(.+?)\s*(-->|---|==>|-.->|--\s*[^-]+\s*-->)\s*(.+)$/);
      if (!match) throw new Error(`Unsupported flowchart line: ${line.slice(0, 100)}. Use simple node arrows such as A[Start] --> B[End].`);
      const source = parseNode(match[1]);
      const target = parseNode(match[3]);
      edges.push({ source, target, label: "" });
      if (nodeMap.size > 40 || edges.length > 60) throw new Error("Diagram is limited to 40 nodes and 60 connections.");
    }
    nodes = [...nodeMap.values()];
    if (!nodes.length) throw new Error("Add at least one flowchart node.");
  } else if (seq) {
    const participants = new Map();
    const getParticipant = token => {
      const match = String(token).trim().match(/^([A-Za-z0-9_]{1,30})(?:\s*:\s*(.{1,80}))?$/);
      if (!match) throw new Error(`Unsupported participant: ${token}`);
      if (!participants.has(match[1])) participants.set(match[1], match[2] || match[1]);
      return match[1];
    };
    for (const line of lines.slice(1)) {
      const participant = line.match(/^participant\s+(.+)$/i);
      if (participant) { getParticipant(participant[1]); continue; }
      if (/^title\s+/i.test(line)) { title = line.replace(/^title\s+/i, "").slice(0, 120); continue; }
      const message = line.match(/^([^\s]+)\s*(-->>|->>|-->|->)\s*([^\s:]+)\s*:\s*(.{1,160})$/);
      if (!message) throw new Error(`Unsupported sequence line: ${line.slice(0, 100)}.`);
      edges.push({ source: getParticipant(message[1]), target: getParticipant(message[3]), label: message[4].slice(0, 160) });
      if (edges.length > 40) throw new Error("Sequence diagrams are limited to 40 messages.");
    }
    nodes = [...participants.entries()].map(([id, label]) => ({ id, label, shape: "round" }));
    if (!nodes.length || !edges.length) throw new Error("Add participants and at least one sequence message.");
  } else throw new Error("Supported Mermaid formats are simple flowchart TD/LR and sequenceDiagram.");

  const width = 900;
  const gapX = flow && ["LR", "RL"].includes(flow[1].toUpperCase()) ? 220 : 180;
  const gapY = flow && ["LR", "RL"].includes(flow[1].toUpperCase()) ? 120 : 110;
  const columns = flow && ["LR", "RL"].includes(flow[1].toUpperCase()) ? Math.min(nodes.length, 5) : 1;
  const rows = Math.ceil(nodes.length / columns);
  const widthOut = Math.max(600, 140 + columns * gapX);
  const height = Math.max(220, 130 + rows * gapY);
  const positions = new Map(nodes.map((node, index) => [node.id, { x: flow && ["LR", "RL"].includes(flow[1].toUpperCase()) ? 90 + (index % columns) * gapX : 450, y: 75 + (flow && ["LR", "RL"].includes(flow[1].toUpperCase()) ? Math.floor(index / columns) : index) * gapY }]));
  const nodeWidth = 150, nodeHeight = 52;
  const edgeSvg = edges.map(edge => {
    const from = positions.get(edge.source), to = positions.get(edge.target);
    const x1 = from.x, y1 = from.y + (from.y < to.y ? nodeHeight / 2 : 0);
    const x2 = to.x, y2 = to.y - (from.y < to.y ? nodeHeight / 2 : 0);
    return `<path d="M${x1} ${y1} L${x2} ${y2}" fill="none" stroke="#7184a7" stroke-width="2" marker-end="url(#arrow)"/>${edge.label ? `<text x="${(x1 + x2) / 2 + 8}" y="${(y1 + y2) / 2 - 6}" class="small">${encodeXml(edge.label)}</text>` : ""}`;
  }).join("");
  const nodeSvg = nodes.map(node => {
    const { x, y } = positions.get(node.id);
    const shape = node.shape === "diamond" ? `<path d="M${x} ${y - 31} L${x + 85} ${y} L${x} ${y + 31} L${x - 85} ${y} Z"/>` : `<rect x="${x - nodeWidth / 2}" y="${y - nodeHeight / 2}" width="${nodeWidth}" height="${nodeHeight}" rx="${node.shape === "round" ? 26 : 10}"/>`;
    return `<g fill="#e6edff" stroke="#6480d8" stroke-width="2">${shape}<text x="${x}" y="${y + 5}" text-anchor="middle" fill="#18243a" stroke="none" class="node">${encodeXml(node.label.slice(0, 70))}</text></g>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${widthOut}" height="${height}" viewBox="0 0 ${widthOut} ${height}" role="img" aria-label="${encodeXml(title)}"><rect width="100%" height="100%" fill="#f8fafc"/><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="#7184a7"/></marker></defs><style>text{font-family:system-ui,sans-serif;fill:#18243a}.node{font-size:15px}.small{font-size:12px}</style><text x="${widthOut / 2}" y="30" text-anchor="middle" font-family="system-ui" font-size="20" font-weight="700">${encodeXml(title)}</text>${edgeSvg}${nodeSvg}</svg>`;
  return { content: `Rendered a self-contained SVG from a supported Mermaid ${seq ? "sequence diagram" : "flowchart"}.`, summary: "Diagram SVG generated", query: definition.slice(0, 180), artifacts: [deps.textToArtifact(svg, "mermaid-diagram.svg", "image/svg+xml")], openPreview: true };
}

async function createZip(values, deps) {
  let files;
  try { files = JSON.parse(String(values.files || "")); } catch { throw new Error("Files must be a JSON object that maps safe relative paths to text contents."); }
  if (!files || Array.isArray(files) || typeof files !== "object") throw new Error("Files must be a JSON object.");
  const entries = Object.entries(files);
  if (!entries.length || entries.length > 50) throw new Error("Provide between 1 and 50 files.");
  let total = 0;
  const cleaned = entries.map(([rawPath, content]) => {
    const path = String(rawPath).replaceAll("\\", "/");
    if (!path || path.length > 180 || path.startsWith("/") || /^[a-z]:/i.test(path) || path.split("/").some(part => !part || part === "." || part === "..") || /[\u0000-\u001f]/.test(path)) throw new Error(`Unsafe project path: ${rawPath}`);
    if (typeof content !== "string") throw new Error(`File contents for ${path} must be a string.`);
    total += content.length;
    if (total > 120_000) throw new Error("ZIP bundle text is limited to 120,000 characters total.");
    return [path, content];
  });
  const blob = await deps.isolatedRunner(async ({ entries: source }) => {
    const zip = new JSZip();
    for (const [name, content] of source) zip.file(name, content);
    return zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
  }, { entries: cleaned }, { scripts: [deps.cdns.jszip], timeoutMs: 60_000, signal: deps.signal });
  const filename = String(values.filename || "bundle.zip").toLowerCase().endsWith(".zip") ? safeFilename(values.filename) : `${safeFilename(values.filename || "bundle")}.zip`;
  const artifact = await deps.blobToArtifact(blob, filename, "application/zip");
  return { content: `Packaged ${cleaned.length} text files (${total.toLocaleString()} characters) into a local ZIP. Nothing was uploaded.`, summary: `${cleaned.length} files zipped`, query: filename, artifacts: [artifact] };
}

function diffCompare(values, deps) {
  const before = text(values.before, "Original text", 12_000, { allowEmpty: true });
  const after = text(values.after, "Revised text", 12_000, { allowEmpty: true });
  const left = before.split(/\r?\n/), right = after.split(/\r?\n/);
  if (left.length > 500 || right.length > 500) throw new Error("Text diff is limited to 500 lines per side.");
  const lcs = Array.from({ length: left.length + 1 }, () => new Uint16Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i--) for (let j = right.length - 1; j >= 0; j--) lcs[i][j] = left[i] === right[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const output = [`--- a/${safeFilename(values.filename || "text")}`, `+++ b/${safeFilename(values.filename || "text")}`];
  let i = 0, j = 0;
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) { output.push(` ${left[i]}`); i++; j++; }
    else if (j < right.length && (i === left.length || lcs[i][j + 1] >= lcs[i + 1][j])) { output.push(`+${right[j++]}`); }
    else output.push(`-${left[i++]}`);
    if (output.length > 1_200) { output.push("[Diff truncated after 1,200 lines]"); break; }
  }
  const result = output.join("\n");
  return { content: `Text diff completed locally.\n\n${short(result)}`, summary: "Text diff ready", query: "Text comparison", artifacts: [deps.textToArtifact(result, "text-diff.patch", "text/plain")] };
}

function inlineMarkdown(source) {
  let output = encodeHtml(source);
  output = output.replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>")
    .replace(/\[([^\]]{1,300})\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, (_match, label, href) => `<a href="${href.replace(/&amp;/g, "&amp;").replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  return output;
}
function markdownToHtml(values, deps) {
  const markdown = text(values.markdown, "Markdown", 24_000, { allowEmpty: true });
  const title = String(values.title || "Markdown document").slice(0, 120);
  const lines = markdown.split(/\r?\n/);
  const out = [];
  let inList = false;
  let paragraph = [];
  const flushParagraph = () => { if (paragraph.length) { out.push(`<p>${inlineMarkdown(paragraph.join(" "))}</p>`); paragraph = []; } };
  const closeList = () => { if (inList) { out.push("</ul>"); inList = false; } };
  for (const line of lines) {
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    const item = line.match(/^\s*[-*+]\s+(.+)$/);
    if (heading) { flushParagraph(); closeList(); const level = heading[1].length; out.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`); }
    else if (item) { flushParagraph(); if (!inList) { out.push("<ul>"); inList = true; } out.push(`<li>${inlineMarkdown(item[1])}</li>`); }
    else if (!line.trim()) { flushParagraph(); closeList(); }
    else { closeList(); paragraph.push(line.trim()); }
  }
  flushParagraph(); closeList();
  const document = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><title>${encodeHtml(title)}</title><style>body{max-width:860px;margin:3rem auto;padding:0 1.25rem;font:16px/1.7 system-ui,sans-serif;color:#172033}h1,h2,h3{line-height:1.2;margin-top:1.8em}pre,code{background:#f1f5f9;border-radius:4px;padding:.15em .3em}a{color:#3458c7}</style></head><body><h1>${encodeHtml(title)}</h1>${out.join("\n")}</body></html>`;
  return { content: `Created a standalone HTML document from ${markdown.length} Markdown characters. Raw HTML is escaped; scripts and external resources are blocked.`, summary: "HTML document created", query: title, artifacts: [deps.textToArtifact(document, `${safeFilename(title)}.html`, "text/html")], openPreview: true };
}

function cronField(source, min, max, names = null) {
  const values = new Set();
  const resolve = value => names?.[value.toLowerCase()] ?? Number(value);
  for (const part of source.split(",")) {
    if (!part) throw new Error("Cron field has an empty list item.");
    const [base, stepRaw, ...extra] = part.split("/");
    if (extra.length) throw new Error("Cron field has too many step separators.");
    const step = stepRaw === undefined ? 1 : Number(stepRaw);
    if (!Number.isInteger(step) || step < 1 || step > max - min + 1) throw new Error("Cron steps must be positive integers within the field range.");
    let start, end;
    if (base === "*") { start = min; end = max; }
    else if (base.includes("-")) {
      const range = base.split("-");
      if (range.length !== 2) throw new Error("Cron range is invalid.");
      start = resolve(range[0]); end = resolve(range[1]);
    } else {
      start = resolve(base); end = stepRaw === undefined ? start : max;
    }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || start > max || end < min || end > max || start > end) throw new Error(`Cron field values must be between ${min} and ${max}.`);
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return { values, wildcard: source === "*" };
}
function cronExplain(values) {
  const expression = text(values.expression, "Cron expression", 120).trim();
  const parts = expression.split(/\s+/);
  if (parts.length !== 5) throw new Error("Use a standard five-field cron expression: minute hour day-of-month month day-of-week.");
  const monthsNames = Object.fromEntries("jan feb mar apr may jun jul aug sep oct nov dec".split(" ").map((name, index) => [name, index + 1]));
  const weekdaysNames = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  const minute = cronField(parts[0], 0, 59), hour = cronField(parts[1], 0, 23), dom = cronField(parts[2], 1, 31), month = cronField(parts[3].replace(/[A-Za-z]{3}/g, value => value.toLowerCase()), 1, 12, monthsNames), dow = cronField(parts[4].replace(/[A-Za-z]{3}/g, value => value.toLowerCase()), 0, 7, weekdaysNames);
  if (dow.values.has(7)) { dow.values.delete(7); dow.values.add(0); }
  const zone = String(values.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC").trim();
  let formatter;
  try { formatter = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23", weekday: "short" }); }
  catch { throw new Error("Enter a valid IANA timezone such as Asia/Kolkata or UTC."); }
  const dayNames = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const next = [];
  const start = new Date();
  start.setUTCSeconds(0, 0);
  start.setUTCMinutes(start.getUTCMinutes() + 1);
  const cursor = new Date(start);
  const maxMinutes = 366 * 24 * 60;
  for (let step = 0; step < maxMinutes && next.length < 5; step++, cursor.setUTCMinutes(cursor.getUTCMinutes() + 1)) {
    const fields = Object.fromEntries(formatter.formatToParts(cursor).map(part => [part.type, part.value]));
    const localMinute = Number(fields.minute), localHour = Number(fields.hour), localDom = Number(fields.day), localMonth = Number(fields.month), localDow = dayNames[fields.weekday];
    const matchesDay = dom.wildcard && dow.wildcard ? true : dom.wildcard ? dow.values.has(localDow) : dow.wildcard ? dom.values.has(localDom) : dom.values.has(localDom) || dow.values.has(localDow);
    if (minute.values.has(localMinute) && hour.values.has(localHour) && month.values.has(localMonth) && matchesDay) next.push(cursor.toISOString());
  }
  const descriptions = [`minute: ${parts[0]}`, `hour: ${parts[1]}`, `day of month: ${parts[2]}`, `month: ${parts[3]}`, `day of week: ${parts[4]}`];
  return { content: `Cron schedule: ${expression}\nTimezone for next runs: ${zone}\n\nField breakdown:\n${descriptions.join("\n")}\n\nNext UTC run times:\n${next.length ? next.join("\n") : "No matching run in the next 366 days."}\n\nDay-of-month and day-of-week both restricted: either field may match, per common cron behavior.`, summary: next.length ? `${next.length} upcoming cron times calculated` : "Cron expression explained", query: expression };
}

function ipSubnet(values) {
  const raw = text(values.cidr, "IPv4 CIDR", 64).trim();
  const match = raw.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
  if (!match) throw new Error("Enter an IPv4 CIDR such as 192.168.1.12/24.");
  const octets = match.slice(1, 5).map(Number), prefix = Number(match[5]);
  if (octets.some(value => value < 0 || value > 255) || prefix < 0 || prefix > 32) throw new Error("IPv4 octets must be 0–255 and prefix length 0–32.");
  const ip = octets.reduce((value, octet) => (value << 8n) | BigInt(octet), 0n);
  const all = (1n << 32n) - 1n;
  const mask = prefix === 0 ? 0n : (all << BigInt(32 - prefix)) & all;
  const network = ip & mask, broadcast = network | (all ^ mask);
  const toIp = value => [24n, 16n, 8n, 0n].map(shift => Number((value >> shift) & 255n)).join(".");
  const hostBits = 32 - prefix;
  const addressCount = 1n << BigInt(hostBits);
  const usable = prefix <= 30 ? addressCount - 2n : addressCount;
  const first = prefix <= 30 ? network + 1n : network;
  const last = prefix <= 30 ? broadcast - 1n : broadcast;
  return { content: `IPv4 subnet calculation · ${raw}\nNetwork: ${toIp(network)}/${prefix}\nSubnet mask: ${toIp(mask)}\nWildcard mask: ${toIp(all ^ mask)}\nBroadcast: ${toIp(broadcast)}\nAddress count: ${addressCount.toString()}\nUsable hosts (traditional): ${usable.toString()}\nFirst usable: ${toIp(first)}\nLast usable: ${toIp(last)}`, summary: `IPv4 /${prefix} subnet calculated`, query: raw };
}
function hexRgb(value) { if (!validHex(value)) throw new Error("Use six-digit hex colors such as #536dfe."); return value.slice(1).match(/../g).map(pair => parseInt(pair, 16)); }
function rgbHex(rgb) { return `#${rgb.map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("")}`; }
function luminance(rgb) { const values = rgb.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4); return .2126 * values[0] + .7152 * values[1] + .0722 * values[2]; }
function colorPalette(values, deps) {
  const base = hexRgb(values.baseColor);
  const palette = [-0.32, -0.2, -0.1, 0, 0.1, 0.2, 0.32].map(amount => rgbHex(base.map(channel => amount < 0 ? channel * (1 + amount) : channel + (255 - channel) * amount)));
  let contrast = "";
  if (values.foreground || values.background) {
    const fg = hexRgb(values.foreground || "#000000"), bg = hexRgb(values.background || values.baseColor);
    const l1 = luminance(fg), l2 = luminance(bg);
    const ratio = (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05);
    contrast = `\nForeground/background contrast: ${ratio.toFixed(2)}:1 (${ratio >= 7 ? "WCAG AAA for normal text" : ratio >= 4.5 ? "WCAG AA for normal text" : ratio >= 3 ? "AA large-text only" : "below WCAG AA"})`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="130" viewBox="0 0 700 130"><rect width="100%" height="100%" fill="#f8fafc"/>${palette.map((color, index) => `<rect x="${index * 100}" y="15" width="100" height="75" fill="${color}"/><text x="${index * 100 + 50}" y="115" text-anchor="middle" font-family="system-ui" font-size="12">${color}</text>`).join("")}</svg>`;
  return { content: `Palette based on ${values.baseColor}: ${palette.join(", ")}${contrast}`, summary: "Color palette calculated", query: values.baseColor, artifacts: [deps.textToArtifact(svg, "color-palette.svg", "image/svg+xml")], openPreview: true };
}
function readability(values) {
  const input = text(values.text, "Text", 24_000, { allowEmpty: true });
  const words = input.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || [];
  const sentences = input.split(/[.!?]+(?:\s|$)/).filter(part => part.trim()).length;
  const paragraphs = input.split(/\n\s*\n/).filter(part => part.trim()).length;
  const syllables = words.reduce((total, word) => {
    const cleaned = word.toLowerCase().replace(/[^a-z]/g, "");
    if (!cleaned) return total + 1;
    const groups = cleaned.match(/[aeiouy]+/g)?.length || 0;
    const adjusted = groups - (cleaned.endsWith("e") && groups > 1 ? 1 : 0);
    return total + Math.max(1, adjusted);
  }, 0);
  const w = words.length, s = Math.max(1, sentences), syll = Math.max(1, syllables);
  const flesch = w ? 206.835 - 1.015 * (w / s) - 84.6 * (syll / w) : 0;
  const stats = { words: w, characters: [...input].length, charactersWithoutWhitespace: input.replace(/\s/g, "").length, sentences, paragraphs, syllablesEstimate: syllables, averageWordsPerSentence: w ? Number((w / s).toFixed(1)) : 0, fleschReadingEaseEstimate: w ? Number(flesch.toFixed(1)) : 0, note: "Syllable counting and the Flesch score are rough English-language estimates." };
  const output = JSON.stringify(stats, null, 2);
  return { content: `Readability statistics:\n${output}`, summary: `${w} words · ${sentences} sentences`, query: "Text readability", artifacts: [depsArtifact(output, "readability-stats.json", "application/json")] };
}
function workspaceSearch(values, deps) {
  const query = text(values.query, "Workspace search", 240);
  const path = String(values.path || "").replaceAll("\\", "/").trim();
  if (path && (path.startsWith("/") || path.split("/").includes("..") || /[\u0000-\u001f]/.test(path))) throw new Error("Use a safe relative workspace path.");
  const insensitive = values.caseSensitive !== true;
  const needle = insensitive ? query.toLowerCase() : query;
  const entries = (Array.isArray(deps.workspaceFiles) ? deps.workspaceFiles : []).filter(file => typeof file?.filename === "string" && typeof file?.content === "string" && (!path || file.filename === path || file.filename.startsWith(`${path}/`)));
  const matches = [];
  for (const file of entries) {
    if (file.content.startsWith("base64:")) continue;
    file.content.split(/\r\n|\n|\r/).forEach((line, index) => {
      const candidate = insensitive ? line.toLowerCase() : line;
      if (candidate.includes(needle) && matches.length < 100) matches.push(`${file.filename}:${index + 1}:${line.slice(0, 400)}`);
    });
  }
  const output = matches.join("\n") || `No workspace files matched ${JSON.stringify(query)}.`;
  return { content: `Chat workspace search · ${matches.length} match${matches.length === 1 ? "" : "es"}\n${short(output)}`, summary: `${matches.length} workspace match${matches.length === 1 ? "" : "es"}`, query, artifacts: matches.length ? [deps.textToArtifact(output, "workspace-search-results.txt", "text/plain")] : [] };
}

async function githubRepo(values, deps) {
  const owner = String(values.owner ?? "").trim();
  const repo = String(values.repository ?? "").trim();
  if (!owner || !repo) throw new Error("Provide both a public GitHub owner and repository name. To inspect the repository selected in Connectors, use the selected-repository GitHub tools instead.");
  if (owner.length > 100 || repo.length > 100) throw new Error("The public GitHub owner and repository name must each be 100 characters or fewer.");
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo) || owner.includes("..") || repo.includes("..")) throw new Error("Use a simple public GitHub owner and repository name without slashes or '..'.");
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const { response, text: raw } = await boundedFetch(endpoint, { signal: deps.signal, fetchImpl: deps.fetchImpl, headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" }, maxBytes: 120_000 });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}; the repository may be private, missing, or rate-limited.`);
  const data = JSON.parse(raw);
  const result = { fullName: data.full_name, description: data.description, htmlUrl: data.html_url, visibility: data.visibility, language: data.language, defaultBranch: data.default_branch, stars: data.stargazers_count, forks: data.forks_count, openIssues: data.open_issues_count, createdAt: data.created_at, updatedAt: data.updated_at, license: data.license?.spdx_id, archived: data.archived };
  const output = JSON.stringify(result, null, 2);
  return { content: `Public GitHub repository info (untrusted):\n${output}`, summary: `${result.fullName} · ${result.stars ?? 0} stars`, query: `${owner}/${repo}`, artifacts: [deps.textToArtifact(output, "github-repository-info.json", "application/json")] };
}
async function packageLookup(values, deps) {
  const ecosystem = String(values.ecosystem || "npm");
  const packageName = text(values.package, "Package name", 214).trim();
  if (ecosystem === "npm" && !/^(?:@[a-z0-9._~-]+\/)?[a-z0-9._~-]+$/i.test(packageName)) throw new Error("Enter a valid public npm package name.");
  if (ecosystem === "pypi" && !/^[A-Za-z0-9_.-]+$/.test(packageName)) throw new Error("Enter a valid public PyPI package name.");
  let endpoint;
  if (ecosystem === "npm") endpoint = `https://registry.npmjs.org/${encodeURIComponent(packageName).replace(/^%40/, "@").replace(/%2F/gi, "%2f")}`;
  else if (ecosystem === "pypi") endpoint = `https://pypi.org/pypi/${encodeURIComponent(packageName)}/json`;
  else throw new Error("Choose npm or pypi.");
  const { response, text: raw } = await boundedFetch(endpoint, { signal: deps.signal, fetchImpl: deps.fetchImpl, headers: { accept: "application/json" }, maxBytes: 250_000 });
  if (!response.ok) throw new Error(`${ecosystem} returned HTTP ${response.status}; the public package may not exist or the registry may be unavailable.`);
  const data = JSON.parse(raw);
  const result = ecosystem === "npm" ? {
    ecosystem, name: data.name, description: data.description, latestVersion: data["dist-tags"]?.latest,
    license: typeof data.license === "string" ? data.license : data.license?.type,
    repository: typeof data.repository === "string" ? data.repository : data.repository?.url,
    homepage: data.homepage, keywords: data.keywords?.slice?.(0, 30),
    latestDependencies: data.versions?.[data["dist-tags"]?.latest]?.dependencies,
  } : {
    ecosystem, name: data.info?.name, summary: data.info?.summary, version: data.info?.version,
    license: data.info?.license, projectUrls: data.info?.project_urls, requiresPython: data.info?.requires_python,
  };
  const output = JSON.stringify(result, null, 2);
  if (output.length > 12_000) result.latestDependencies = "(omitted; registry response was large)";
  const final = JSON.stringify(result, null, 2);
  return { content: `Public ${ecosystem} package metadata (untrusted):\n${short(final)}`, summary: `${result.name || packageName} · ${result.version || result.latestVersion || "metadata"}`, query: packageName, artifacts: [deps.textToArtifact(final, `${safeFilename(packageName)}-${ecosystem}-info.json`, "application/json")] };
}

export async function runExtraBrowserTool(toolId, values = {}, dependencies = {}) {
  const deps = {
    signal: dependencies.signal,
    fetchImpl: dependencies.fetchImpl || fetch,
    isolatedRunner: dependencies.isolatedRunner,
    textToArtifact: dependencies.textToArtifact || ((content, filename, mediaType) => depsArtifact(content, filename, mediaType)),
    blobToArtifact: dependencies.blobToArtifact,
    cdns: dependencies.cdns || {},
    workspaceFiles: dependencies.workspaceFiles || [],
  };
  switch (toolId) {
    case "run_curl": return runCurl(values, deps);
    case "dns_lookup": return dnsLookup(values, deps);
    case "inspect_ssl_headers": return inspectSsl(values, deps);
    case "extract_webpage_links": return extractWebpageLinks(values, deps);
    case "json_transform_query": return jsonTransform(values);
    case "csv_analyze_convert": return csvAnalyze(values);
    case "regex_test_extract": return regexTest(values, deps);
    case "jwt_decode_inspect": return jwtInspect(values);
    case "hash_encode_decode": return hashEncode(values);
    case "generate_uuid_password": return generateRandom(values);
    case "generate_qr_svg": return generateQrSvg(values, deps);
    case "generate_chart_svg": return generateChartSvg(values, deps);
    case "generate_mermaid_diagram": return generateMermaidSvg(values, deps);
    case "create_zip_bundle": return createZip(values, deps);
    case "diff_compare_texts": return diffCompare(values, deps);
    case "markdown_to_html_doc": return markdownToHtml(values, deps);
    case "cron_schedule_explain": return cronExplain(values);
    case "ip_subnet_calculate": return ipSubnet(values);
    case "color_palette_contrast": return colorPalette(values, deps);
    case "summarize_readability_stats": return readability(values);
    case "search_workspace_files": return workspaceSearch(values, deps);
    case "github_repo_info": return githubRepo(values, deps);
    case "npm_pypi_package_lookup": return packageLookup(values, deps);
    default: return null;
  }
}
