import {
  blobResult, escapeHtml, escapeXml, readText, safeFilename, textResult, rowsToCsv, csvParse,
} from "./nish-devtools-expanded-utils.js";

export const REQUESTED_DEVTOOL_SLUGS = new Set([
  "curl-runner-api-tester", "browser-terminal-cmd-runner", "graphql-playground-client", "webhook-payload-inspector",
  "dns-whois-ssl-lookup", "my-public-ip-network-info", "jwt-generator-hs256-rs256", "oauth-pkce-code-generator",
  "ssh-ed25519-keygen-browser", "cron-expression-explainer", "json-diff-patch-merge", "sql-table-er-diagrammer",
  "html-table-generator-editor", "css-glassmorphism-neumorphism", "svg-wave-divider-maker", "ascii-banner-figlet-maker",
  "markdown-table-of-contents", "scientific-calculator-pro", "age-exact-countdown-calc", "bmi-ideal-weight-calc",
  "loan-emi-amortization-calc", "sip-mutual-fund-calc", "gst-vat-sales-tax-calc", "cgpa-gpa-percentage-calc",
  "download-upload-time-calc", "aspect-ratio-resolution-calc", "youtube-thumbnail-downloader", "discord-timestamp-maker",
  "fancy-unicode-fonts-generator", "emoji-kaomoji-copy-board", "wifi-qr-code-printable", "reaction-time-reflex-test",
  "typing-speed-wpm-test", "wheel-spinner-random-picker", "world-clock-stopwatch-timer",
]);

const out = (value, filename = "tool-result.txt", mediaType = "text/plain;charset=utf-8", extras = {}) => textResult(value, filename, mediaType, extras);
const finite = (value, label, min = -1e12, max = 1e12) => { const number = Number(value); if (!Number.isFinite(number) || number < min || number > max) throw new Error(`${label} must be between ${min} and ${max}.`); return number; };
const trim = (value, label, limit = 24_000, empty = false) => { const result = String(value ?? ""); if (result.length > limit || (!empty && !result.trim())) throw new Error(`${label} must contain ${empty ? "at most" : "1–"}${limit.toLocaleString()} characters.`); return result; };
const option = (options, name, fallback = "") => options?.[name] === undefined || options[name] === "" ? fallback : options[name];
const safePath = value => {
  const path = String(value || "").replaceAll("\\", "/").trim();
  if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) || path.split("/").some(part => !part || part === "." || part === "..") || /[\u0000-\u001f]/.test(path)) throw new Error("Choose a safe relative file path.");
  return path;
};

function publicUrl(value) {
  let url;
  try { url = new URL(String(value || "")); } catch { throw new Error("Enter a valid public HTTPS URL."); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error("Use a public HTTPS URL without credentials or fragments.");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".") || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.includes(":")) throw new Error("Private, local, and IP-literal hosts are not allowed.");
  if (/^\d+(?:\.\d+){3}$/.test(host)) {
    const [a, b] = host.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) throw new Error("Private and special-use IP addresses are not allowed.");
  }
  if (url.port && url.port !== "443") throw new Error("Only standard HTTPS port 443 is supported.");
  return url;
}

async function fetchBounded(url, { signal, method = "GET", headers = {}, body, limit = 500_000, timeout = 8_000, redirect = "error" } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Request timed out.", "TimeoutError")), timeout);
  const relay = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", relay, { once: true });
  if (signal?.aborted) relay();
  try {
    const response = await fetch(url, { method, headers, ...(body !== undefined ? { body } : {}), signal: controller.signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", redirect });
    if (Number(response.headers.get("content-length") || 0) > limit) throw new Error("Response is too large to read in this browser.");
    const reader = response.body?.getReader();
    if (!reader) return { response, bytes: new Uint8Array(), text: "" };
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) { await reader.cancel(); throw new Error("Response is too large to read in this browser."); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { response, bytes, text: new TextDecoder().decode(bytes) };
  } catch (error) {
    if (signal?.aborted) throw new Error("Request cancelled.");
    if (error?.name === "AbortError" || error?.name === "TimeoutError") throw new Error("Request timed out.");
    if (error instanceof TypeError) throw new Error("The browser or service blocked this cross-origin request (CORS).");
    throw error;
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", relay); }
}

function json(source, label = "JSON") { try { return JSON.parse(source); } catch { throw new Error(`${label} is not valid JSON.`); } }
function resultJson(value, filename = "result.json", extras = {}) { const body = JSON.stringify(value, null, 2); if (body.length > 500_000) throw new Error("JSON output exceeds 500,000 characters."); return out(body, filename, "application/json", extras); }
function safeDomain(value) {
  const domain = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) throw new Error("Enter a public domain name such as example.com.");
  return domain;
}

async function curlRunner(input, options, signal) {
  const url = publicUrl(option(options, "url", input));
  const method = String(option(options, "method", "GET")).toUpperCase();
  if (!["GET", "HEAD", "POST"].includes(method)) throw new Error("Choose GET, HEAD, or POST.");
  const headers = new Headers({ accept: "application/json, text/plain, */*;q=0.5" });
  const rawHeaders = String(options.headers || "");
  if (rawHeaders.length > 4_000) throw new Error("Custom headers are limited to 4,000 characters.");
  for (const line of rawHeaders.split(/\r?\n/).filter(Boolean)) {
    const at = line.indexOf(":");
    if (at < 1) throw new Error("Custom headers must use Name: value format.");
    const name = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).trim();
    if (!/^[a-z0-9-]{1,80}$/.test(name) || /^(authorization|cookie|set-cookie|host|origin|referer|proxy-authorization|connection)$/i.test(name)) throw new Error("Authorization, cookies, and browser-controlled headers are blocked.");
    if (/\b(?:bearer\s+|api[_-]?key\s*[:=]|token\s*[:=]|password\s*[:=])/i.test(value)) throw new Error("Secret-like header values are blocked.");
    headers.set(name, value.slice(0, 1_000));
  }
  let body;
  if (method === "POST") {
    const allowed = new Map([["httpbin.org", "/post"], ["postman-echo.com", "/post"], ["dummyjson.com", "/posts/add"], ["jsonplaceholder.typicode.com", "/posts"]]);
    if (allowed.get(url.hostname.toLowerCase()) !== url.pathname) throw new Error("POST is restricted to documented public echo/demo endpoints.");
    body = String(options.body || "");
    if (body.length > 8_000) throw new Error("POST body is limited to 8,000 characters.");
    if (body) {
      const parsed = json(body, "POST body");
      if (/(?:api[_-]?key|access[_-]?token|authorization|password|secret)/i.test(JSON.stringify(parsed))) throw new Error("Do not send secrets or credentials to a public endpoint.");
      headers.set("content-type", "application/json");
    }
  } else if (options.body) throw new Error("Only safe demo POST requests accept a body.");
  const { response, text: responseText } = await fetchBounded(url.href, { signal, method, headers, body, limit: 200_000 });
  return out(`HTTP ${method} ${url.href}\nStatus: ${response.status} ${response.statusText}\nContent-Type: ${response.headers.get("content-type") || "(not exposed)"}\n\nResponse (untrusted):\n${responseText.slice(0, 7000)}`, "api-response.txt");
}

function runTerminal(input, options) {
  const command = String(option(options, "command", input || "help")).trim();
  if (command.length > 2_000) throw new Error("Command is limited to 2,000 characters.");
  let files = json(String(options.workspace || "{}"), "In-memory workspace");
  if (!files || Array.isArray(files) || typeof files !== "object") throw new Error("Workspace must be a JSON object mapping relative paths to text.");
  files = Object.fromEntries(Object.entries(files).slice(0, 50).map(([path, content]) => [safePath(path), String(content).slice(0, 20_000)]));
  const output = [];
  const commands = command.split(/\s*(?:&&|;)\s*/).filter(Boolean);
  if (commands.length > 20) throw new Error("At most 20 safe commands may be chained.");
  for (const line of commands) {
    const match = line.match(/^(\w+)(?:\s+([\s\S]*))?$/);
    if (!match) throw new Error(`Unsupported simulated command: ${line.slice(0, 80)}`);
    const [, name, raw = ""] = match;
    const args = raw.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s]+/g)?.map(part => part.replace(/^(?:"|')|(?:"|')$/g, "").replace(/\\([\\"'])/g, "$1")) || [];
    if (name === "help") output.push("Commands: help, pwd, ls, cat PATH, head PATH, wc PATH, grep TEXT PATH, echo TEXT, date, whoami, clear. Commands run only against the in-memory JSON workspace.");
    else if (name === "pwd") output.push("/workspace");
    else if (name === "whoami") output.push("browser-user (simulated)");
    else if (name === "date") output.push(new Date().toISOString());
    else if (name === "clear") output.length = 0;
    else if (name === "ls") output.push(Object.keys(files).sort().join("  ") || "(workspace is empty)");
    else if (name === "cat" || name === "head" || name === "wc") {
      const path = safePath(args[0]);
      if (!Object.hasOwn(files, path)) throw new Error(`File not found in the in-memory workspace: ${path}`);
      const value = files[path];
      output.push(name === "wc" ? `${value.split(/\r?\n/).length} lines · ${value.split(/\s+/).filter(Boolean).length} words · ${new TextEncoder().encode(value).length} bytes · ${path}` : name === "head" ? `${path}\n${value.split(/\r?\n/).slice(0, 10).join("\n")}` : value);
    } else if (name === "echo") output.push(args.join(" "));
    else if (name === "grep") {
      const needle = args[0] || "";
      const paths = args[1] ? [safePath(args[1])] : Object.keys(files);
      const found = paths.flatMap(path => String(files[path] || "").split(/\r?\n/).map((line, index) => line.includes(needle) ? `${path}:${index + 1}:${line}` : "").filter(Boolean));
      output.push(found.join("\n") || "No matches.");
    } else throw new Error(`“${name}” is not in the safe simulated command allowlist. No operating-system shell is available.`);
  }
  return out(output.join("\n") || "Command completed with no output.", "browser-terminal.txt");
}

async function graphqlPlayground(input, options, signal) {
  const endpoint = publicUrl(options.url);
  const query = trim(input, "GraphQL query", 16_000);
  const variables = json(String(options.variables || "{}"), "GraphQL variables");
  if (!variables || typeof variables !== "object" || Array.isArray(variables)) throw new Error("GraphQL variables must be a JSON object.");
  const { response, text: body } = await fetchBounded(endpoint.href, { signal, method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ query, variables, ...(options.operationName ? { operationName: String(options.operationName).slice(0, 120) } : {}) }), limit: 300_000 });
  let result;
  try { result = JSON.stringify(JSON.parse(body), null, 2); } catch { result = body; }
  return out(`GraphQL response · HTTP ${response.status}\nEndpoint: ${endpoint.href}\n\n${result.slice(0, 7_000)}`, "graphql-response.json", "application/json");
}

function resolveObjectPath(value, path) {
  if (!path) return undefined;
  const parts = String(path).split(".").filter(Boolean);
  if (parts.some(part => ["__proto__", "prototype", "constructor"].includes(part))) throw new Error("Unsafe object path.");
  return parts.reduce((item, key) => item !== null && typeof item === "object" ? item[key] : undefined, value);
}
function webhookInspect(input, options) {
  const value = json(trim(input, "Webhook payload", 200_000), "Webhook payload");
  const event = resolveObjectPath(value, options.eventField || "type");
  const timestamp = resolveObjectPath(value, options.timestampField || "created_at");
  const selected = options.searchPath ? resolveObjectPath(value, options.searchPath) : value;
  const text = JSON.stringify({ topLevelType: Array.isArray(value) ? "array" : value === null ? "null" : typeof value, keys: value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).slice(0, 100) : [], eventName: event ?? null, timestamp: timestamp ?? null, timestampIso: timestamp ? Number.isFinite(Date.parse(timestamp)) ? new Date(timestamp).toISOString() : "unparsed" : null, selectedPath: options.searchPath || "(root)", selected }, null, 2);
  return out(text, "webhook-payload-report.json", "application/json");
}

async function dnsWhois(input, options, signal) {
  const domain = safeDomain(options.domain || input);
  const lines = [`Domain: ${domain}`];
  const query = new URL("https://cloudflare-dns.com/dns-query");
  query.search = new URLSearchParams({ name: domain, type: String(options.recordType || "A") }).toString();
  const dnsResult = await fetchBounded(query.href, { signal, headers: { accept: "application/dns-json" }, limit: 80_000 });
  if (!dnsResult.response.ok) throw new Error(`DNS-over-HTTPS returned HTTP ${dnsResult.response.status}.`);
  const dnsData = json(dnsResult.text, "DNS response");
  lines.push(`\nDNS ${options.recordType || "A"} records:`);
  lines.push(...(dnsData.Answer || []).slice(0, 40).map(answer => `${answer.name} ${answer.TTL}s ${answer.data}`));
  if (!(dnsData.Answer || []).length) lines.push("No DNS answers returned.");
  if (options.includeRegistration !== false) {
    try {
      const rdap = await fetchBounded(`https://rdap.org/domain/${encodeURIComponent(domain)}`, { signal, headers: { accept: "application/rdap+json,application/json" }, limit: 180_000 });
      if (rdap.response.ok) {
        const registration = json(rdap.text, "RDAP response");
        const events = (registration.events || []).slice(0, 8).map(event => `${event.eventAction}: ${event.eventDate}`);
        lines.push(`\nRDAP registration summary:\nHandle: ${registration.handle || domain}\nStatus: ${(registration.status || []).join(", ") || "not provided"}\nRegistrar: ${(registration.entities || []).flatMap(entity => entity.vcardArray?.[1] || []).find(item => item[0] === "fn")?.[3] || "not exposed"}\n${events.join("\n")}`);
      } else lines.push(`\nRDAP lookup returned HTTP ${rdap.response.status}.`);
    } catch (error) { lines.push(`\nRDAP lookup unavailable: ${error.message}`); }
  }
  if (options.includeHeaders !== false) {
    try {
      const head = await fetchBounded(`https://${domain}/`, { signal, method: "HEAD", limit: 1_000 });
      const names = ["strict-transport-security", "content-security-policy", "x-content-type-options", "x-frame-options", "referrer-policy", "permissions-policy"];
      lines.push(`\nHTTPS headers · HTTP ${head.response.status}:\n${names.map(name => `${name}: ${head.response.headers.get(name) || "missing / not exposed"}`).join("\n")}\nCertificate chains are not accessible through browser JavaScript.`);
    } catch (error) { lines.push(`\nHTTPS header check unavailable: ${error.message}`); }
  }
  return out(`${lines.join("\n")}\n\nExternal DNS/RDAP/HTTPS data is untrusted and may be incomplete.`, "domain-lookup.txt");
}

async function publicIp(options, signal) {
  const version = options.ipVersion === "IPv6" ? "ipv6" : "ipv4";
  const host = version === "ipv6" ? "https://api64.ipify.org?format=json" : "https://api.ipify.org?format=json";
  const { response, text: raw } = await fetchBounded(host, { signal, headers: { accept: "application/json" }, limit: 2_000 });
  if (!response.ok) throw new Error(`Public IP lookup returned HTTP ${response.status}.`);
  const data = json(raw, "IP lookup response");
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const report = { publicAddress: data.ip, addressFamily: version, online: navigator.onLine, language: navigator.language, ...(options.includeNetwork !== false ? { connectionType: connection?.effectiveType || "not exposed", downlinkMbps: connection?.downlink || "not exposed", rttMs: connection?.rtt || "not exposed", saveData: connection?.saveData ?? "not exposed" } : {}), note: "The public IP address was provided by ipify; local connection details are browser hints." };
  return resultJson(report, "network-info.json");
}

function base64Url(bytes) { let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
function utf8Base64Url(value) { return base64Url(new TextEncoder().encode(value)); }
function randomBytes(length) { const bytes = new Uint8Array(length); crypto.getRandomValues(bytes); return bytes; }
async function jwtGenerate(options) {
  const payload = json(trim(options.payload, "JWT payload", 12_000), "JWT payload");
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("JWT payload must be a JSON object.");
  const algorithm = String(options.algorithm || "HS256");
  let signature;
  if (algorithm === "HS256") {
    const secret = trim(options.secret, "HS256 secret", 4_000);
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const body = `${utf8Base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${utf8Base64Url(JSON.stringify(payload))}`;
    signature = base64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body))));
    return out(`${body}.${signature}`, "signed-token.jwt", "text/plain;charset=utf-8", { note: "Keep the HS256 secret private. This token and secret were processed only by the current browser tool, but this DevTools site does not persist form values." });
  }
  if (algorithm !== "RS256") throw new Error("Choose HS256 or RS256.");
  const pem = trim(options.privateKey, "PKCS#8 private key", 12_000);
  const cleaned = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  let der;
  try { der = Uint8Array.from(atob(cleaned), character => character.charCodeAt(0)); } catch { throw new Error("Enter a valid PKCS#8 PEM private key."); }
  let key;
  try { key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]); } catch { throw new Error("The browser could not import this RSA PKCS#8 key; check its format and key length."); }
  const body = `${utf8Base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${utf8Base64Url(JSON.stringify(payload))}`;
  signature = base64Url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(body))));
  return out(`${body}.${signature}`, "signed-token.jwt", "text/plain;charset=utf-8", { note: "RS256 signing used the supplied PKCS#8 private key locally. Protect that key and the generated token." });
}
async function oauthPkce(options) {
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const state = base64Url(randomBytes(Math.max(16, Math.min(64, Number(options.stateLength) || 24))));
  const redirectUri = publicUrl(options.redirectUri).href;
  const report = { codeVerifier: verifier, codeChallenge: challenge, codeChallengeMethod: "S256", state, clientId: String(options.clientId || ""), redirectUri, scopes: String(options.scopes || "").trim().split(/\s+/).filter(Boolean) };
  return resultJson(report, "oauth-pkce-values.json", { note: "Keep the verifier and state tied to the current authorization flow; use HTTPS redirect URIs in production." });
}
function uint32(value) { return new Uint8Array([(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]); }
function sshString(bytes) { const data = bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(String(bytes)); return [uint32(data.length), data]; }
function concatBytes(parts) { const total = parts.reduce((sum, part) => sum + part.length, 0); const output = new Uint8Array(total); let offset = 0; for (const part of parts) { output.set(part, offset); offset += part.length; } return output; }
async function sshKeygen(options) {
  if (options.confirmPrivateKey !== true) throw new Error("Confirm that the generated private key will be displayed locally and protected before creating the pair.");
  if (!crypto.subtle || typeof crypto.subtle.generateKey !== "function") throw new Error("Web Crypto is unavailable.");
  let pair;
  try { pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); } catch { throw new Error("This browser does not support Ed25519 key generation through Web Crypto."); }
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const privateDer = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const seed = privateDer.slice(-32);
  const publicBlob = concatBytes([...sshString("ssh-ed25519"), ...sshString(publicKey)]);
  const comment = new TextEncoder().encode(String(options.comment || "browser-key").slice(0, 100));
  const check = randomBytes(4);
  const privateBlock = concatBytes([
    check, check, ...sshString("ssh-ed25519"), ...sshString(publicKey), ...sshString(concatBytes([seed, publicKey])), ...sshString(comment),
  ]);
  const paddingLength = (8 - privateBlock.length % 8) % 8;
  const padding = Uint8Array.from({ length: paddingLength }, (_, index) => index + 1);
  const magic = new TextEncoder().encode("openssh-key-v1\0");
  const keyFile = concatBytes([
    magic, ...sshString("none"), ...sshString("none"), uint32(0), uint32(1), ...sshString(publicBlob), ...sshString(concatBytes([privateBlock, padding])),
  ]);
  const privatePem = `-----BEGIN OPENSSH PRIVATE KEY-----\n${base64UrlToBase64(base64Url(keyFile)).match(/.{1,70}/g).join("\n")}\n-----END OPENSSH PRIVATE KEY-----`;
  const authorized = `ssh-ed25519 ${base64EncodeBytes(publicBlob)} ${String(options.comment || "browser-key").replace(/[\r\n]/g, " ").slice(0, 100)}`;
  return out(`${authorized}\n\n${privatePem}\n\nStore the private key securely. This key was generated in the browser and is not password-encrypted.`, "ed25519-ssh-keypair.txt", "text/plain;charset=utf-8");
}
function base64UrlToBase64(value) { return value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4); }
function base64EncodeBytes(bytes) { let binary = ""; for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)); return btoa(binary); }

function cronParseField(source, min, max) {
  const values = new Set();
  for (const part of source.split(",")) {
    const [range, stepString] = part.split("/");
    const step = stepString === undefined ? 1 : Number(stepString);
    if (!Number.isInteger(step) || step < 1 || step > max - min + 1) throw new Error("Cron step is invalid.");
    let start = min, end = max;
    if (range !== "*") {
      if (range.includes("-")) [start, end] = range.split("-").map(Number);
      else { start = Number(range); end = stepString === undefined ? start : max; }
    }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || start > end) throw new Error(`Cron values must be in ${min}–${max}.`);
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return { values, wildcard: source === "*" };
}
function cronRun(input, options) {
  const expr = String(option(options, "expression", input)).trim();
  const fields = expr.split(/\s+/);
  if (fields.length !== 5) throw new Error("Use minute hour day-of-month month day-of-week (five fields).");
  const [minutes, hours, dom, months, dow] = [cronParseField(fields[0], 0, 59), cronParseField(fields[1], 0, 23), cronParseField(fields[2], 1, 31), cronParseField(fields[3], 1, 12), cronParseField(fields[4], 0, 7)];
  if (dow.values.has(7)) { dow.values.delete(7); dow.values.add(0); }
  const timezone = String(options.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  let formatter;
  try { formatter = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23", weekday: "short" }); } catch { throw new Error("Enter a valid IANA timezone."); }
  const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const next = [], cursor = new Date(); cursor.setUTCSeconds(0, 0); cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  for (let index = 0; index < 366 * 24 * 60 && next.length < 5; index++, cursor.setUTCMinutes(cursor.getUTCMinutes() + 1)) {
    const parts = Object.fromEntries(formatter.formatToParts(cursor).map(part => [part.type, part.value]));
    const localDom = Number(parts.day), localDow = dowMap[parts.weekday];
    const dayMatch = dom.wildcard && dow.wildcard ? true : dom.wildcard ? dow.values.has(localDow) : dow.wildcard ? dom.values.has(localDom) : dom.values.has(localDom) || dow.values.has(localDow);
    if (minutes.values.has(Number(parts.minute)) && hours.values.has(Number(parts.hour)) && months.values.has(Number(parts.month)) && dayMatch) next.push(cursor.toISOString());
  }
  return out(`Cron expression: ${expr}\nTimezone: ${timezone}\nFields: minute=${fields[0]}, hour=${fields[1]}, day=${fields[2]}, month=${fields[3]}, weekday=${fields[4]}\n\nNext UTC run times:\n${next.join("\n") || "No matching time in the next year."}`, "cron-schedule.txt");
}

function jsonPatch(doc, patch) {
  if (!Array.isArray(patch) || patch.length > 100) throw new Error("JSON Patch must be an array of at most 100 operations.");
  let root = structuredClone(doc);
  for (const operation of patch) {
    if (!operation || !["add", "remove", "replace", "test"].includes(operation.op) || typeof operation.path !== "string" || !operation.path.startsWith("/")) throw new Error("Only add, remove, replace, and test JSON Patch operations with absolute paths are supported.");
    const parts = operation.path.slice(1).split("/").map(part => part.replaceAll("~1", "/").replaceAll("~0", "~"));
    if (parts.some(part => ["__proto__", "prototype", "constructor"].includes(part))) throw new Error("Unsafe JSON Patch path.");
    const key = parts.pop();
    const parent = parts.reduce((value, part) => value?.[part], root);
    if (!parent || typeof parent !== "object" || key === undefined) throw new Error(`Patch path does not exist: ${operation.path}`);
    if (operation.op === "test") { if (JSON.stringify(parent[key]) !== JSON.stringify(operation.value)) throw new Error(`Patch test failed at ${operation.path}.`); }
    else if (operation.op === "remove") { if (!Object.hasOwn(parent, key)) throw new Error(`Patch path does not exist: ${operation.path}`); if (Array.isArray(parent)) parent.splice(Number(key), 1); else delete parent[key]; }
    else if (operation.op === "replace") { if (!Object.hasOwn(parent, key)) throw new Error(`Patch path does not exist: ${operation.path}`); parent[key] = operation.value; }
    else if (Array.isArray(parent) && key === "-") parent.push(operation.value); else parent[key] = operation.value;
  }
  return root;
}
function deepMerge(base, ours, theirs, conflicts = [], path = "") {
  if (JSON.stringify(ours) === JSON.stringify(theirs)) return structuredClone(ours);
  if (JSON.stringify(base) === JSON.stringify(ours)) return structuredClone(theirs);
  if (JSON.stringify(base) === JSON.stringify(theirs)) return structuredClone(ours);
  if ([base, ours, theirs].every(item => item && typeof item === "object" && !Array.isArray(item))) {
    const result = {};
    for (const key of new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])) {
      result[key] = deepMerge(base[key], ours[key], theirs[key], conflicts, `${path}/${key}`);
      if (result[key] === undefined) delete result[key];
    }
    return result;
  }
  conflicts.push(path || "/");
  return structuredClone(ours);
}
function jsonDiff(input, options) {
  const operation = String(options.operation || "Compare");
  const base = json(trim(options.base || input, "Base JSON", 100_000), "Base JSON");
  if (operation === "Apply JSON Patch") {
    const patched = jsonPatch(base, json(String(options.patch || "[]"), "JSON Patch"));
    return resultJson(patched, "patched.json");
  }
  const ours = json(trim(options.ours, "Our JSON", 100_000), "Our JSON");
  if (operation === "Three-way merge") {
    const theirs = json(trim(options.theirs, "Their JSON", 100_000), "Their JSON");
    const conflicts = [];
    const merged = deepMerge(base, ours, theirs, conflicts);
    return resultJson({ merged, conflicts, note: conflicts.length ? "Conflicts use the 'ours' value; review each listed path." : "No overlapping edits were found." }, "three-way-merge.json");
  }
  const keys = new Set([...Object.keys(base || {}), ...Object.keys(ours || {})]);
  const changes = [...keys].filter(key => JSON.stringify(base?.[key]) !== JSON.stringify(ours?.[key])).map(key => ({ path: `/${key}`, before: base?.[key] ?? null, after: ours?.[key] ?? null, kind: !Object.hasOwn(base || {}, key) ? "added" : !Object.hasOwn(ours || {}, key) ? "removed" : "changed" }));
  return resultJson({ changes }, "json-diff.json");
}

function parseSqlTables(source) {
  const tables = [];
  const regex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([\w.]+)[`"\]]?\s*\(([\s\S]*?)\)\s*;/gi;
  let match;
  while ((match = regex.exec(source))) {
    const name = match[1].split(".").at(-1).replace(/[`"\[\]]/g, "");
    const body = match[2];
    const columns = [];
    const foreign = [];
    for (const item of body.split(/,(?![^()]*\))/)) {
      const line = item.trim();
      const fk = line.match(/FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+[`"[]?([\w.]+)[`"\]]?\s*\(([^)]+)\)/i);
      if (fk) { foreign.push({ columns: fk[1].trim(), table: fk[2].split(".").at(-1), target: fk[3].trim() }); continue; }
      if (/^(?:PRIMARY|UNIQUE|CONSTRAINT|CHECK|FOREIGN)\b/i.test(line)) continue;
      const column = line.match(/^[`"[]?([\w]+)[`"\]]?\s+([\w]+(?:\s*\([^)]*\))?)([\s\S]*)$/);
      if (column) columns.push({ name: column[1], type: column[2], primary: /\bPRIMARY\s+KEY\b/i.test(column[3]), nullable: !/\bNOT\s+NULL\b/i.test(column[3]) });
    }
    tables.push({ name, columns, foreign });
    if (tables.length > 30) throw new Error("ER diagrams are limited to 30 tables.");
  }
  if (!tables.length) throw new Error("No basic CREATE TABLE definitions were found.");
  return tables;
}
function sqlErDiagram(input, options) {
  const tables = parseSqlTables(trim(input, "SQL schema", 40_000));
  const width = 1000, cardW = 280, rowH = 24, gap = 36;
  const columns = Math.min(3, tables.length), rows = Math.ceil(tables.length / columns), maxRows = Math.max(...tables.map(table => table.columns.length));
  const height = Math.max(220, 100 + rows * (80 + Math.min(30, maxRows) * rowH + gap));
  const cards = tables.map((table, index) => {
    const x = 24 + (index % columns) * (cardW + 24), y = 60 + Math.floor(index / columns) * (80 + Math.min(30, maxRows) * rowH + gap);
    const heightCard = 40 + Math.min(30, table.columns.length) * rowH;
    return `<g><rect x="${x}" y="${y}" width="${cardW}" height="${heightCard}" rx="10" fill="#f1f5ff" stroke="#6077c7"/><path d="M${x} ${y + 40}h${cardW}" stroke="#6077c7"/><text x="${x + 12}" y="${y + 26}" font-family="system-ui" font-size="16" font-weight="700">${escapeXml(table.name)}</text>${table.columns.slice(0, 30).map((column, row) => `<text x="${x + 12}" y="${y + 60 + row * rowH}" font-family="ui-monospace,monospace" font-size="12" fill="#243149">${column.primary ? "🔑 " : ""}${escapeXml(column.name)}${options.showTypes !== false ? ` · ${escapeXml(column.type)}` : ""}${column.nullable ? " ?" : ""}</text>`).join("")}</g>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#fff"/><text x="20" y="30" font-family="system-ui" font-size="20" font-weight="700">${escapeXml(options.diagramTitle || "Database schema")}</text>${cards}</svg>`;
  return out(svg, "sql-er-diagram.svg", "image/svg+xml", { previewType: "image", note: `${tables.length} table definitions parsed. Foreign-key relationships: ${tables.reduce((sum, table) => sum + table.foreign.length, 0)}.` });
}

function htmlTable(input, options) {
  let rows;
  const source = trim(input, "Table data", 100_000);
  try {
    const data = JSON.parse(source);
    if (!Array.isArray(data) || data.length > 2_000) throw new Error("JSON input must be an array of at most 2,000 rows.");
    const headers = [...new Set(data.flatMap(row => row && typeof row === "object" && !Array.isArray(row) ? Object.keys(row) : []))];
    rows = [headers, ...data.map(row => headers.map(key => row?.[key] ?? ""))];
  } catch (error) {
    if (error?.message?.includes("at most 2,000")) throw error;
    rows = csvParse(source);
  }
  if (!rows.length || !rows[0]?.length || rows[0].length > 100) throw new Error("Table input needs at least one column and no more than 100 columns.");
  if (options.stripEmpty !== false) rows = rows.filter(row => row.some(cell => String(cell ?? "").trim()));
  if (!rows.length) throw new Error("There are no non-empty rows to render.");
  const firstRowHeader = options.firstRowHeader !== false;
  const header = firstRowHeader ? `<thead><tr>${rows[0].map(value => `<th scope="col">${escapeHtml(value)}</th>`).join("")}</tr></thead>` : "";
  const bodyRows = (firstRowHeader ? rows.slice(1) : rows).slice(0, 2_000);
  const body = `<tbody>${bodyRows.map(row => `<tr>${row.slice(0, 100).map(value => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none'"><title>${escapeHtml(options.caption || "Data table")}</title><style>body{font:15px/1.55 system-ui,sans-serif;margin:2rem;color:#1a2540}table{border-collapse:collapse;width:100%}caption{text-align:left;font-size:1.4rem;font-weight:700;margin-bottom:1rem}th,td{padding:.65rem .8rem;border:1px solid #cbd5e1;text-align:left}th{background:#e8edff}tr:nth-child(even){background:#f6f8fc}td{overflow-wrap:anywhere}</style></head><body><table>${options.caption ? `<caption>${escapeHtml(options.caption)}</caption>` : ""}${header}${body}</table></body></html>`;
  return out(html, "generated-table.html", "text/html;charset=utf-8", { previewType: "html" });
}

function cssCard(options) {
  const style = String(options.style || "Glassmorphism");
  const radius = Math.min(80, Math.max(0, Number(options.radius) || 24));
  const depth = Math.min(40, Math.max(1, Number(options.depth) || 12));
  const blur = Math.min(40, Math.max(0, Number(options.blur) || 0));
  let css;
  if (style === "Neumorphism") css = `background: ${options.surface || "#ffffff"}; border-radius: ${radius}px; box-shadow: ${depth}px ${depth}px ${depth * 2}px #aab5c8, -${depth}px -${depth}px ${depth * 2}px #ffffff;`;
  else css = `background: color-mix(in srgb, ${options.surface || "#ffffff"} 32%, transparent); border: 1px solid color-mix(in srgb, ${options.surface || "#ffffff"} 66%, transparent); border-radius: ${radius}px; backdrop-filter: blur(${blur}px); box-shadow: 0 ${depth}px ${depth * 3}px rgba(20,35,70,.18);`;
  const content = `.glass-card {\n  ${css.replaceAll("; ", ";\n  ")}\n  color: #182033;\n  padding: 2rem;\n}`;
  const preview = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="280" viewBox="0 0 600 280"><defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="${escapeXml(options.background || "#dce6f8")}"/><stop offset="1" stop-color="${escapeXml(options.accent || "#536dfe")}"/></linearGradient></defs><rect width="600" height="280" fill="url(#bg)"/><rect x="110" y="55" width="380" height="170" rx="${radius}" fill="${escapeXml(options.surface || "#ffffff")}" fill-opacity="${style === "Neumorphism" ? "1" : ".62"}" stroke="#fff" stroke-opacity=".75"/><text x="300" y="135" text-anchor="middle" font-family="system-ui" font-size="22" fill="#182033">${escapeXml(style)} card</text><text x="300" y="169" text-anchor="middle" font-family="system-ui" font-size="13" fill="#334">${escapeXml(content.slice(0, 45))}</text></svg>`;
  return out(content, "glassmorphism-card.css", "text/css;charset=utf-8", { previewType: "css", previewSvg: preview });
}
function waveSvg(options) {
  const width = Math.max(200, Math.min(3000, Number(options.width) || 1200)), height = Math.max(40, Math.min(600, Number(options.height) || 180));
  const amp = Math.max(0, Math.min(height * .45, Number(options.amplitude) || 48)), cycles = Math.max(1, Math.min(8, Number(options.frequency) || 2));
  const points = Array.from({ length: 61 }, (_, index) => { const x = index / 60 * width; const y = height * .55 + Math.sin(index / 60 * Math.PI * 2 * cycles) * amp; return `${x.toFixed(1)},${y.toFixed(1)}`; });
  const coords = points.join(" ");
  const flip = options.flip === true;
  const path = `M0 ${flip ? 0 : height} L${coords.replaceAll(" ", " L")} L${width} ${flip ? 0 : height} Z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><rect width="100%" height="100%" fill="${escapeXml(options.background || "#ffffff")}"/><path d="${path}" fill="${escapeXml(options.fill || "#536dfe")}"/></svg>`;
}

const FONT5 = {
A:["01110","10001","10001","11111","10001"],B:["11110","10001","11110","10001","11110"],C:["01111","10000","10000","10000","01111"],D:["11110","10001","10001","10001","11110"],E:["11111","10000","11110","10000","11111"],F:["11111","10000","11110","10000","10000"],G:["01111","10000","10111","10001","01111"],H:["10001","10001","11111","10001","10001"],I:["11111","00100","00100","00100","11111"],J:["00111","00010","00010","10010","01100"],K:["10001","10010","11100","10010","10001"],L:["10000","10000","10000","10000","11111"],M:["10001","11011","10101","10001","10001"],N:["10001","11001","10101","10011","10001"],O:["01110","10001","10001","10001","01110"],P:["11110","10001","11110","10000","10000"],Q:["01110","10001","10001","10011","01111"],R:["11110","10001","11110","10010","10001"],S:["01111","10000","01110","00001","11110"],T:["11111","00100","00100","00100","00100"],U:["10001","10001","10001","10001","01110"],V:["10001","10001","10001","01010","00100"],W:["10001","10001","10101","11011","10001"],X:["10001","01010","00100","01010","10001"],Y:["10001","01010","00100","00100","00100"],Z:["11111","00010","00100","01000","11111"]," ":["00000","00000","00000","00000","00000"],"?": ["11110","00001","00110","00000","00100"],"!": ["00100","00100","00100","00000","00100"],".": ["00000","00000","00000","00000","00100"],"-": ["00000","00000","11111","00000","00000"]
};
function asciiBanner(input, options) {
  const max = Math.max(1, Math.min(24, Number(options.maxWidth) || 16));
  const value = trim(input, "Banner text", 24).toUpperCase();
  if ([...value].length > max) throw new Error(`Banner text is limited to ${max} characters for this font.`);
  const rows = Array.from({ length: 5 }, (_, row) => [...value].map(char => (FONT5[char] || FONT5["?"])[row]).join("  "));
  return out(rows.join("\n"), "ascii-banner.txt");
}
function markdownToc(input, options) {
  const source = trim(input, "Markdown", 40_000);
  const min = Math.min(Number(options.minDepth) || 1, Number(options.maxDepth) || 6), max = Math.max(Number(options.minDepth) || 1, Number(options.maxDepth) || 6);
  const headings = [];
  const used = new Map();
  for (const line of source.split(/\r?\n/)) {
    const match = line.match(/^(#{1,6})\s+(.+)$/);
    if (!match) continue;
    const depth = match[1].length;
    if (depth < min || depth > max) continue;
    const title = match[2].replace(/\s+#+\s*$/, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`~]/g, "").trim();
    const base = title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-") || "section";
    const count = (used.get(base) || 0) + 1; used.set(base, count);
    headings.push({ depth, title, slug: count === 1 ? base : `${base}-${count}` });
  }
  const toc = headings.map(item => `${"  ".repeat(item.depth - min)}- [${item.title}](#${item.slug})`).join("\n");
  let output = toc || "No matching headings were found.";
  if (options.insertToc === true && toc) {
    const lines = source.split(/\r?\n/);
    const firstHeading = lines.findIndex(line => /^#\s+/.test(line));
    const insertion = firstHeading >= 0 ? firstHeading + 1 : 0;
    lines.splice(insertion, 0, "", "## Table of Contents", toc, "");
    output = lines.join("\n");
  }
  return out(output, "markdown-with-toc.md", "text/markdown;charset=utf-8");
}

function tokenizeMath(source) {
  const tokens = [];
  let position = 0;
  while (position < source.length) {
    if (/\s/.test(source[position])) { position++; continue; }
    const match = source.slice(position).match(/^(?:(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[A-Za-z]+|[()+\-*/^!,])/i);
    if (!match) throw new Error(`Unsupported math character at position ${position + 1}.`);
    tokens.push(match[0]); position += match[0].length;
    if (tokens.length > 200) throw new Error("Calculator expressions are limited to 200 tokens.");
  }
  return tokens;
}
function safeMath(input, options) {
  const source = trim(input, "Expression", 240).replaceAll("π", "pi").replaceAll("×", "*").replaceAll("÷", "/");
  const tokens = tokenizeMath(source); let index = 0;
  const peek = () => tokens[index];
  const take = () => tokens[index++];
  const degrees = options.angleMode !== "Radians";
  const factorial = value => { if (!Number.isInteger(value) || value < 0 || value > 170) throw new Error("Factorial requires an integer from 0 to 170."); let total = 1; for (let i = 2; i <= value; i++) total *= i; return total; };
  function primary() {
    const token = take();
    if (token === "(") { const value = sum(); if (take() !== ")") throw new Error("Missing closing parenthesis."); return value; }
    if (token === undefined) throw new Error("Unexpected end of expression.");
    if (/^(?:\d|\.)/.test(token)) return Number(token);
    const name = token.toLowerCase();
    if (name === "pi") return Math.PI; if (name === "e") return Math.E;
    if (peek() === "(") {
      take(); const args = [];
      if (peek() !== ")") { args.push(sum()); while (peek() === ",") { take(); args.push(sum()); } }
      if (take() !== ")") throw new Error(`Missing ) after ${name}.`);
      const x = args[0]; let value;
      if (["sin","cos","tan"].includes(name)) value = Math[name](degrees ? x * Math.PI / 180 : x);
      else if (["asin","acos","atan"].includes(name)) { const result = Math[name](x); value = degrees ? result * 180 / Math.PI : result; }
      else if (name === "sqrt") value = Math.sqrt(x); else if (name === "abs") value = Math.abs(x);
      else if (name === "ln") value = Math.log(x); else if (name === "log") value = args.length > 1 ? Math.log(x) / Math.log(args[1]) : Math.log10(x);
      else if (name === "exp") value = Math.exp(x); else if (name === "floor") value = Math.floor(x); else if (name === "ceil") value = Math.ceil(x); else if (name === "round") value = Math.round(x);
      else if (name === "min") value = Math.min(...args); else if (name === "max") value = Math.max(...args); else if (name === "pow") value = Math.pow(args[0], args[1]);
      else throw new Error(`Function ${name} is not allowed.`);
      if (!Number.isFinite(value)) throw new Error(`${name} produced an out-of-range result.`);
      return value;
    }
    throw new Error(`Unknown calculator value: ${token}`);
  }
  function post() { let value = primary(); while (peek() === "!") { take(); value = factorial(value); } return value; }
  function unary() { if (peek() === "+") { take(); return unary(); } if (peek() === "-") { take(); return -unary(); } return post(); }
  function power() { const left = unary(); if (peek() === "^") { take(); const value = Math.pow(left, power()); if (!Number.isFinite(value) || Math.abs(value) > 1e100) throw new Error("Power result is out of range."); return value; } return left; }
  function product() { let value = power(); while (["*", "/"].includes(peek())) { const op = take(), right = power(); if (op === "/" && right === 0) throw new Error("Division by zero."); value = op === "*" ? value * right : value / right; } return value; }
  function sum() { let value = product(); while (["+", "-"].includes(peek())) { const op = take(), right = product(); value = op === "+" ? value + right : value - right; } return value; }
  const result = sum();
  if (index !== tokens.length || !Number.isFinite(result) || Math.abs(result) > 1e100) throw new Error("Expression is invalid or out of range.");
  const precision = Math.max(2, Math.min(14, Number(options.precision) || 8));
  return out(`${source} = ${Number(result.toFixed(precision)).toLocaleString("en-US", { maximumFractionDigits: precision })}`, "scientific-calculation.txt");
}

function ageCalculator(options) {
  const birth = new Date(`${options.birthDate}T00:00:00Z`);
  const asOf = new Date(`${options.targetDate || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(birth.getTime()) || !Number.isFinite(asOf.getTime()) || birth > asOf) throw new Error("Choose a valid birth date not later than the calculation date.");
  let years = asOf.getUTCFullYear() - birth.getUTCFullYear();
  let months = asOf.getUTCMonth() - birth.getUTCMonth();
  let days = asOf.getUTCDate() - birth.getUTCDate();
  if (days < 0) { months--; const daysInPreviousMonth = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), 0)).getUTCDate(); days += daysInPreviousMonth; }
  if (months < 0) { years--; months += 12; }
  const nextBirthday = new Date(Date.UTC(asOf.getUTCFullYear(), birth.getUTCMonth(), birth.getUTCDate()));
  if (nextBirthday <= asOf) nextBirthday.setUTCFullYear(nextBirthday.getUTCFullYear() + 1);
  const daysUntil = Math.ceil((nextBirthday - asOf) / 86_400_000);
  return out(`Age on ${asOf.toISOString().slice(0,10)}: ${years} years, ${months} months, ${days} days\nTotal elapsed days: ${Math.floor((asOf-birth)/86_400_000).toLocaleString()}\nNext birthday: ${nextBirthday.toISOString().slice(0,10)} · ${daysUntil} days away`, "age-countdown.txt");
}
function bmiCalc(options) {
  const height = finite(options.heightCm, "Height", 50, 250) / 100, weight = finite(options.weightKg, "Weight", 10, 500);
  const bmi = weight / (height * height);
  const range = [18.5 * height * height, 24.9 * height * height];
  const category = bmi < 18.5 ? "below the common adult reference range" : bmi < 25 ? "within the common adult reference range" : bmi < 30 ? "above the common adult reference range" : "in a higher adult reference category";
  return out(`BMI estimate: ${bmi.toFixed(1)} (${category})\nCommon BMI 18.5–24.9 weight range for ${height * 100} cm: ${range[0].toFixed(1)}–${range[1].toFixed(1)} kg\nBMI is a rough screening measure and is not medical advice.`, "bmi-ideal-weight.txt");
}
function loanEmi(options) {
  const principal = finite(options.principal, "Principal", .01, 100_000_000), months = Math.floor(finite(options.months, "Months", 1, 600)), annual = finite(options.annualRate, "Annual rate", 0, 100) / 100;
  const rate = annual / 12;
  const payment = rate ? principal * rate * (1 + rate) ** months / ((1 + rate) ** months - 1) : principal / months;
  let balance = principal;
  const rows = [["Month", "Payment", "Principal", "Interest", "Balance"]];
  for (let month = 1; month <= months; month++) {
    const interest = balance * rate, amortized = Math.min(balance, payment - interest);
    balance = Math.max(0, balance - amortized);
    rows.push([month, payment.toFixed(2), amortized.toFixed(2), interest.toFixed(2), balance.toFixed(2)]);
  }
  const summary = `Monthly EMI: ${payment.toFixed(2)}\nTotal paid: ${(payment * months).toFixed(2)}\nTotal interest: ${(payment * months - principal).toFixed(2)}\nSchedule rows: ${months}`;
  const schedule = rowsToCsv(rows);
  return out(summary, "loan-amortization.csv", "text/csv;charset=utf-8", { note: summary, schedulePreview: schedule.slice(0, 5000) });
}
function sipCalc(options) {
  const monthly = finite(options.monthlyInvestment, "Monthly investment", 0, 10_000_000), months = Math.floor(finite(options.months, "Months", 1, 1200)), annual = finite(options.annualReturn, "Annual return", -50, 100), step = finite(options.annualStepUp || 0, "Annual step-up", 0, 100);
  const r = (1 + annual / 100) ** (1 / 12) - 1;
  let future = 0, invested = 0, contribution = monthly;
  for (let month = 1; month <= months; month++) { if (month > 1 && (month - 1) % 12 === 0) contribution *= 1 + step / 100; future = (future + contribution) * (1 + r); invested += contribution; }
  return out(`Estimated future value: ${future.toFixed(2)}\nTotal contributions: ${invested.toFixed(2)}\nEstimated growth: ${(future - invested).toFixed(2)}\nAssumed annual return: ${annual.toFixed(2)}%\nThis is an illustration, not a guaranteed return.`, "sip-estimate.txt");
}
function taxCalc(options) {
  const amount = finite(options.amount, "Amount", 0, 100_000_000), rate = finite(options.taxRate, "Tax rate", 0, 100) / 100;
  const inclusive = options.mode === "Tax included";
  const net = inclusive ? amount / (1 + rate) : amount, tax = inclusive ? amount - net : amount * rate, total = inclusive ? amount : amount + tax;
  const currency = String(options.currency || "").slice(0, 12);
  return out(`Net amount: ${currency} ${net.toFixed(2)}\nTax at ${(rate * 100).toFixed(2)}%: ${currency} ${tax.toFixed(2)}\nGross total: ${currency} ${total.toFixed(2)}\nMode: ${inclusive ? "Tax included" : "Before tax"}`, "sales-tax-calculation.txt");
}
function cgpaCalc(options) {
  const marks = String(options.marks || "").split(/[\s,;]+/).filter(Boolean).map(Number);
  if (!marks.length || marks.length > 100 || marks.some(value => !Number.isFinite(value) || value < 0 || value > Number(options.maximumMarks || 100))) throw new Error("Enter 1–100 marks or grade points within the selected scale.");
  const maximum = finite(options.maximumMarks, "Maximum marks", .01, 10_000), scale = finite(options.gpaScale, "GPA scale", 1, 20);
  const average = marks.reduce((sum, value) => sum + value, 0) / marks.length;
  const percentage = average / maximum * 100;
  const gpa = options.conversion === "CBSE-style (× 9.5)" ? percentage / 9.5 : percentage / 100 * scale;
  return out(`Subjects: ${marks.length}\nAverage marks: ${average.toFixed(2)} / ${maximum}\nPercentage: ${percentage.toFixed(2)}%\nEstimated GPA/CGPA: ${Math.min(scale, gpa).toFixed(2)} / ${scale}\nConversion is an estimate; use your institution's grading rules.`, "gpa-percentage-report.txt");
}
function transferTime(options) {
  const size = finite(options.fileSize, "File size", .001, 1e9), speed = finite(options.speed, "Speed", .001, 100_000);
  const sizeBytes = size * ({ MB: 1e6, MiB: 1024 ** 2, GB: 1e9, GiB: 1024 ** 3 }[options.sizeUnit] || 1e6);
  const bytesPerSec = speed * ({ Mbps: 1e6 / 8, "MB/s": 1e6, "MiB/s": 1024 ** 2, Kbps: 1000 / 8 }[options.speedUnit] || 125_000);
  const seconds = sizeBytes / bytesPerSec;
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600), mins = Math.floor(seconds % 3600 / 60), secs = Math.round(seconds % 60);
  return out(`Transfer size: ${size} ${options.sizeUnit}\nLink speed: ${speed} ${options.speedUnit}\nEstimated ideal transfer time: ${days}d ${hours}h ${mins}m ${secs}s\nReal transfers may take longer because of protocol overhead, Wi-Fi, server load, and congestion.`, "transfer-time-estimate.txt");
}
function aspectRatio(options) {
  const [rw, rh] = String(options.ratio || "16:9").split(":").map(Number);
  if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) throw new Error("Enter a positive ratio such as 16:9.");
  const width = finite(options.width, "Width", 1, 100_000), height = finite(options.height || 0, "Height", 0, 100_000);
  const solveHeight = options.solve !== "Width from height";
  let resultWidth = width, resultHeight = height;
  if (solveHeight) resultHeight = width * rh / rw; else resultWidth = height * rw / rh;
  if (options.even) { resultWidth = Math.round(resultWidth / 2) * 2; resultHeight = Math.round(resultHeight / 2) * 2; }
  return out(`Aspect ratio: ${rw}:${rh} (${(rw / rh).toFixed(5)})\nCalculated resolution: ${Math.round(resultWidth)} × ${Math.round(resultHeight)} pixels\nPixel count: ${Math.round(resultWidth * resultHeight).toLocaleString()}`, "aspect-ratio-resolution.txt");
}

function parseYoutubeId(value) {
  const input = String(value || "").trim();
  if (/^[\w-]{11}$/.test(input)) return input;
  let url;
  try { url = new URL(input); } catch { throw new Error("Enter an 11-character YouTube video ID or a public YouTube URL."); }
  if (!/(?:^|\.)youtube\.com$|(?:^|\.)youtu\.be$/.test(url.hostname.toLowerCase())) throw new Error("URL must be from youtube.com or youtu.be.");
  const id = url.hostname.toLowerCase().endsWith("youtu.be") ? url.pathname.split("/").filter(Boolean)[0] : url.searchParams.get("v") || url.pathname.match(/\/(?:embed|shorts)\/([\w-]{11})/)?.[1];
  if (!/^[\w-]{11}$/.test(id || "")) throw new Error("Could not find an 11-character video ID in that URL.");
  return id;
}
async function youtubeThumbnail(options, signal) {
  const id = parseYoutubeId(options.videoUrl);
  const qualities = [String(options.quality || "maxresdefault"), ...(options.fallback === false ? [] : ["sddefault", "hqdefault", "mqdefault", "default"])].filter((item, index, list) => list.indexOf(item) === index);
  let lastError;
  for (const quality of qualities) {
    try {
      const { response, bytes } = await fetchBounded(`https://img.youtube.com/vi/${id}/${quality}.jpg`, { signal, limit: 8_000_000, timeout: 7_000 });
      if (!response.ok || !bytes.length) { lastError = new Error(`Thumbnail ${quality} returned HTTP ${response.status}.`); continue; }
      const blob = new Blob([bytes], { type: "image/jpeg" });
      return blobResult(blob, `${id}-${quality}.jpg`, "image/jpeg", `Public YouTube thumbnail · ${quality} · ${id}`, { previewType: "image", sourceUrl: `https://img.youtube.com/vi/${id}/${quality}.jpg` });
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error("No thumbnail was available.");
}
function discordTimestamp(options) {
  const local = String(options.dateTime || "");
  const date = new Date(local);
  if (!local || !Number.isFinite(date.getTime())) throw new Error("Choose a valid local date and time.");
  const epoch = Math.floor(date.getTime() / 1000);
  const style = ({ Default: "f", "Short time": "t", "Long time": "T", "Short date": "d", "Long date": "D", "Short date/time": "f", "Long date/time": "F", Relative: "R" })[options.style] || "f";
  return out(`Discord markup: <t:${epoch}:${style}>\nUnix seconds: ${epoch}\nLocal date: ${date.toLocaleString()}\n\nCopy the markup into Discord to render it in each viewer's local timezone.`, "discord-timestamp.txt");
}

const SMALL_CAPS = { a:"ᴀ",b:"ʙ",c:"ᴄ",d:"ᴅ",e:"ᴇ",f:"ꜰ",g:"ɢ",h:"ʜ",i:"ɪ",j:"ᴊ",k:"ᴋ",l:"ʟ",m:"ᴍ",n:"ɴ",o:"ᴏ",p:"ᴘ",q:"ǫ",r:"ʀ",s:"ꜱ",t:"ᴛ",u:"ᴜ",v:"ᴠ",w:"ᴡ",x:"ˣ",y:"ʏ",z:"ᴢ" };
function fancyText(input, options) {
  const source = trim(input, "Text", 5_000);
  const style = String(options.styles || "All styles");
  const maps = {
    Bold: [0x1d400, 0x1d41a], Italic: [0x1d434, 0x1d44e], "Double-struck": [0x1d538, 0x1d552], Monospace: [0x1d670, 0x1d68a],
  };
  const convert = (value, mode) => [...value].map(char => {
    const code = char.codePointAt(0);
    if (mode === "Small caps") return SMALL_CAPS[char.toLowerCase()] || char;
    if (mode === "Circled") { const lower = char.toLowerCase(); if (/[a-z]/.test(lower)) return String.fromCodePoint(0x24d0 + lower.charCodeAt(0) - 97); if (/[0-9]/.test(char)) return char === "0" ? "⓪" : String.fromCodePoint(0x2460 + Number(char) - 1); return char; }
    if (mode === "Script" && /[a-z]/i.test(char)) { const script = { a:"𝒶",b:"𝒷",c:"𝒸",d:"𝒹",e:"ℯ",f:"𝒻",g:"ℊ",h:"𝒽",i:"𝒾",j:"𝒿",k:"𝓀",l:"𝓁",m:"𝓂",n:"𝓃",o:"ℴ",p:"𝓅",q:"𝓆",r:"𝓇",s:"𝓈",t:"𝓉",u:"𝓊",v:"𝓋",w:"𝓌",x:"𝓍",y:"𝓎",z:"𝓏" }; return script[char.toLowerCase()] || char; }
    if (mode === "Fraktur" && /[a-z]/i.test(char)) { const base = char === char.toUpperCase() ? 0x1d504 : 0x1d51e; const offset = char.toLowerCase().charCodeAt(0) - 97; const exceptional = mode === "Fraktur" && char === "C" ? "ℭ" : char === "H" ? "ℌ" : char === "I" ? "ℑ" : char === "R" ? "ℜ" : char === "Z" ? "ℨ" : null; return exceptional || String.fromCodePoint(base + offset); }
    const offsets = maps[mode];
    if (offsets && /[a-z]/i.test(char)) return String.fromCodePoint(offsets[char === char.toUpperCase() ? 0 : 1] + char.toLowerCase().charCodeAt(0) - 97);
    return char;
  }).join("");
  const styles = style === "All styles" ? ["Bold", "Italic", "Script", "Fraktur", "Double-struck", "Monospace", "Circled", "Small caps"] : [style];
  const result = styles.map(name => `${name}: ${convert(source, name)}`).join("\n");
  return out(result, "fancy-unicode-styles.txt");
}
function kaomoji(options) {
  const groups = {
    Smile: ["(＾▽＾)", "(｡◕‿◕｡)", "(•‿•)", "(✿◠‿◠)", "(￣▽￣)"], Love: ["(♡˙︶˙♡)", "(｡♥‿♥｡)", "(づ｡◕‿‿◕｡)づ", "♡(˃͈ દ ˂͈ ༶ )"], Surprise: ["Σ(°ロ°)", "(⊙_⊙)", "Σ(ಠ_ಠ)", "(°o°)"], "Table flip": ["(╯°□°）╯︵ ┻━┻", "┬─┬ ノ( ゜-゜ノ)"], Shrug: ["¯\\_(ツ)_/¯", "ヽ(´ー｀)ノ"], Cute: ["(｡•́‿•̀｡)", "(ฅ^•ﻌ•^ฅ)", "૮₍ ˶ᵔ ᵕ ᵔ˶ ₎ა"], Animals: ["ฅ^•ﻌ•^ฅ", "ʕ•ᴥ•ʔ", "(=^･ω･^=)"], Celebration: ["ヽ(*・ω・)ﾉ", "｡ﾟ✶ฺ.ヽ(*´∀`*)ﾉ.✶ฺﾟ｡", "(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧"]
  };
  const group = String(options.category || "All"), list = group === "All" ? Object.entries(groups).flatMap(([category, items]) => items.map(value => `${category}: ${value}`)) : (groups[group] || groups.Smile).map(value => `${group}: ${value}`);
  const search = String(options.search || "").trim().toLowerCase();
  const filtered = search ? list.filter(item => item.toLowerCase().includes(search)) : list;
  return out(filtered.join("\n"), "emoji-kaomoji-board.txt");
}

async function wifiQr(options) {
  const ssid = trim(options.ssid, "Wi-Fi name", 32);
  if (/[\\";,:]/.test(ssid) || /[\\";,:]/.test(String(options.wifiPassword || ""))) throw new Error("SSID or password contains unsupported Wi-Fi QR punctuation; remove quotes, colons, commas, or semicolons.");
  const security = String(options.encryption || "WPA");
  if (security === "WEP" && !options.wifiPassword) throw new Error("WEP security requires a password.");
  if (security !== "nopass" && !options.wifiPassword) throw new Error("Enter the Wi-Fi password, or choose nopass for an open network.");
  const payload = `WIFI:T:${security};S:${ssid};P:${security === "nopass" ? "" : options.wifiPassword};H:${options.hidden ? "true" : "false"};;`;
  const { default: QRCode } = await import("qrcode");
  const svg = await QRCode.toString(payload, { type: "svg", width: 700, margin: 4, errorCorrectionLevel: "H", color: { dark: "#111827", light: "#ffffff" } });
  const label = escapeHtml(options.label || "Scan to join Wi-Fi");
  const print = `<!doctype html><html><head><meta charset="utf-8"><title>Wi-Fi access</title><style>@page{size:A5;margin:15mm}body{font:20px system-ui,sans-serif;text-align:center;color:#111827;padding:24px}h1{font-size:26px}svg{width:78vw;max-width:420px;height:auto}.ssid{font-weight:700}@media print{button{display:none}}</style></head><body><h1>${label}</h1><p>Network: <span class="ssid">${escapeHtml(ssid)}</span></p>${svg}<p>Scan this code with your camera to join the network.</p><button onclick="window.print()">Print this page</button></body></html>`;
  return out(print, "printable-wifi-qr.html", "text/html;charset=utf-8", { previewType: "html", note: "The Wi-Fi password is encoded in the QR image. Store and share the printable page carefully." });
}

function worldClock(options) {
  const zones = String(options.timezones || "UTC").split(/\r?\n|,/).map(zone => zone.trim()).filter(Boolean).slice(0, 12);
  const now = new Date();
  const clocks = zones.map(timeZone => {
    try { return { timeZone, local: new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "short" }).format(now) }; }
    catch { return { timeZone, error: "Invalid IANA timezone" }; }
  });
  return resultJson({ utc: now.toISOString(), clocks, timerSeconds: Math.max(1, Math.min(86400, Number(options.timerSeconds) || 60)), note: "Use the interactive controls for a live clock, stopwatch, and countdown." }, "world-clock-report.json");
}

function copyTextResult(value, filename = "tool-result.txt", mediaType = "text/plain;charset=utf-8") { return textResult(value, filename, mediaType); }

export async function runRequestedExpandedTool(slug, input = "", files = [], options = {}, { signal } = {}) {
  if (!REQUESTED_DEVTOOL_SLUGS.has(slug)) throw new Error(`Unknown requested DevTool: ${slug}`);
  const source = await readText(files?.[0], input);
  switch (slug) {
    case "curl-runner-api-tester": return curlRunner(source, options, signal);
    case "browser-terminal-cmd-runner": return runTerminal(source, options);
    case "graphql-playground-client": return graphqlPlayground(source, options, signal);
    case "webhook-payload-inspector": return webhookInspect(source, options);
    case "dns-whois-ssl-lookup": return dnsWhois(source, options, signal);
    case "my-public-ip-network-info": return publicIp(options, signal);
    case "jwt-generator-hs256-rs256": return jwtGenerate(options);
    case "oauth-pkce-code-generator": return oauthPkce(options);
    case "ssh-ed25519-keygen-browser": return sshKeygen(options);
    case "cron-expression-explainer": return cronRun(source, options);
    case "json-diff-patch-merge": return jsonDiff(source, options);
    case "sql-table-er-diagrammer": return sqlErDiagram(source, options);
    case "html-table-generator-editor": return htmlTable(source, options);
    case "css-glassmorphism-neumorphism": return cssCard(options);
    case "svg-wave-divider-maker": return out(waveSvg(options), "svg-wave-divider.svg", "image/svg+xml", { previewType: "image" });
    case "ascii-banner-figlet-maker": return asciiBanner(source, options);
    case "markdown-table-of-contents": return markdownToc(source, options);
    case "scientific-calculator-pro": return safeMath(source, options);
    case "age-exact-countdown-calc": return ageCalculator(options);
    case "bmi-ideal-weight-calc": return bmiCalc(options);
    case "loan-emi-amortization-calc": return loanEmi(options);
    case "sip-mutual-fund-calc": return sipCalc(options);
    case "gst-vat-sales-tax-calc": return taxCalc(options);
    case "cgpa-gpa-percentage-calc": return cgpaCalc(options);
    case "download-upload-time-calc": return transferTime(options);
    case "aspect-ratio-resolution-calc": return aspectRatio(options);
    case "youtube-thumbnail-downloader": return youtubeThumbnail(options, signal);
    case "discord-timestamp-maker": return discordTimestamp(options);
    case "fancy-unicode-fonts-generator": return fancyText(source, options);
    case "emoji-kaomoji-copy-board": return kaomoji(options);
    case "wifi-qr-code-printable": return wifiQr(options);
    case "reaction-time-reflex-test": {
      const times = Array.isArray(options.reactionTimes) ? options.reactionTimes.map(Number).filter(value => Number.isFinite(value) && value > 0).slice(0, 10) : [];
      return out(times.length ? `Reaction results (${times.length}/${Number(options.rounds) || 5} rounds)\nTimes: ${times.join(", ")} ms\nBest: ${Math.min(...times)} ms\nAverage: ${Math.round(times.reduce((sum, value) => sum + value, 0) / times.length)} ms\nFalse starts: ${Number(options.falseStarts) || 0}` : `Reaction time test · ${Number(options.rounds) || 5} rounds\nComplete the interactive test before saving results.`, "reaction-time-results.txt");
    }
    case "typing-speed-wpm-test": {
      const stats = options.typingStats;
      return out(stats && Number.isFinite(Number(stats.wpm)) ? `Typing speed: ${Number(stats.wpm)} WPM\nAccuracy: ${Number(stats.accuracy) || 0}%\nCorrect characters: ${Number(stats.correctCharacters) || 0} / ${Number(stats.totalCharacters) || 0}` : `Typing speed test · ${Number(options.duration) || 30} seconds\nComplete the timed exercise before saving WPM and accuracy.`, "typing-speed-results.txt");
    }
    case "wheel-spinner-random-picker": {
      const count = String(options.choices || "").split(/\r?\n/).filter(Boolean).length;
      return out(options.result ? `Selected choice: ${String(options.result)}\nChoices available: ${count}` : `Wheel choices ready: ${count}\nSpin the interactive wheel before saving a result.`, "wheel-picker-result.txt");
    }
    case "world-clock-stopwatch-timer": return worldClock(options);
    default: throw new Error(`No processor registered for ${slug}.`);
  }
}
