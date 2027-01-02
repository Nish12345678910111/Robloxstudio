import { json, readLimitedBody, sameOrigin, signClientIpHeaders } from "./_lib/http.js";
import { classifyBackendApiPath, reportServerIssue } from "./_lib/server-issue-feed.js";
import { buildCloudflarePageContentSecurityPolicy } from "./_lib/page-csp.js";
import { AI_PROVIDER_KEY_HEADERS } from "./_lib/ai-proxy.js";
import { BROWSER_TOOL_PATHS } from "../cloudflare-pages/src/shared/browser-tools-catalog.js";
import { PRODUCTIONS_MORE_HUB_PATH, PRODUCTIONS_MORE_ROUTE_PATHS } from "../cloudflare-pages/src/shared/productionsExpansionCatalog.js";
import { NISH1_PRODUCTION_SUITES } from "../cloudflare-pages/src/shared/nish1-production-catalog.js";
import { AUTO_PINGER_PAGE_PATH } from "../cloudflare-pages/src/shared/autopinger-routes.js";
import { FILE_SHARE_PAGE_PATH } from "../cloudflare-pages/src/shared/file-share-seo.js";
import { LIVE_TELEMETRY_DASHBOARD_PATH } from "../cloudflare-pages/src/shared/liveTelemetryRoutes.js";
import { NISH_VERCEL_CONNECTOR_DOCUMENT_PATH, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH } from "../cloudflare-pages/src/shared/nish-ai-seo.js";
import {
  AI_DATABASE_DIRECT_UPLOAD_MAX_REQUEST_BYTES,
  AI_DATABASE_UPLOAD_CHUNK_BYTES,
  AI_DATABASE_UPLOAD_CONTROL_MAX_REQUEST_BYTES,
  FILE_SHARE_MAX_FILE_BYTES,
  FILE_SHARE_UPLOAD_CHUNK_BYTES,
  FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES,
  AI_FILE_MAX_BYTES,
  AI_FILE_MAX_REQUEST_BYTES,
  MAX_AI_CHAT_REQUEST_BYTES,
  MAX_AI_MEMORY_UPDATE_REQUEST_BYTES,
  MAX_VISION_IMAGE_BYTES,
  MAX_VISION_REQUEST_BYTES,
  formatByteLimit,
} from "./_lib/file-limits.js";

const VERCEL_API_ORIGIN = "https://nishcloudphone.vercel.app";
const FILE_SHARE_INLINE_DOWNLOAD_CSP = "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:";
const FILE_SHARE_DOWNLOAD_PATH_RE = /^\/api\/file-share\/(?:files\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/download|shares\/[A-Za-z0-9_-]{24}\/download)$/i;
const FILE_SHARE_DOWNLOAD_CHUNK_HEADERS = Object.freeze({
  index: "x-nish-file-share-chunk-index",
  count: "x-nish-file-share-chunk-count",
  totalSize: "x-nish-file-share-total-size",
});
const FILE_SHARE_DOWNLOAD_FAILURE_MESSAGE = "This file is temporarily unavailable. Please try again shortly.";
const FILE_SHARE_DOWNLOAD_FAILURE_DIAGNOSTICS = new Set([
  "UPSTREAM_STATUS_INVALID",
  "UPSTREAM_ERROR_INVALID",
  "UPSTREAM_ERROR_UNCLASSIFIED",
  "INVALID_CHUNK_METADATA",
  "INVALID_FILE_HEADERS",
  "CHUNK_METADATA_CHANGED",
  "CHUNK_BODY_INVALID",
  "CHUNK_SIZE_MISMATCH",
  "RELAY_REQUEST_FAILED",
  "ASSEMBLED_FILE_INCOMPLETE",
  "SMALL_FALLBACK_UPSTREAM_INVALID",
  "SMALL_FALLBACK_REQUEST_FAILED",
  "SMALL_FALLBACK_SIZE_INVALID",
  "SMALL_FALLBACK_SIZE_EXCEEDED",
  "SMALL_FALLBACK_HEADERS_INVALID",
  "SMALL_FALLBACK_BODY_INVALID",
  "SMALL_FALLBACK_SIZE_MISMATCH",
]);
const FILE_SHARE_VERCEL_UPSTREAM_DIAGNOSTICS = new WeakMap();
const FILE_SHARE_VERCEL_BODY_SNIPPET_MAX_BYTES = 4 * 1024;
const FILE_SHARE_VERCEL_BODY_SNIPPET_MAX_CHARS = 500;
const FILE_SHARE_DOWNLOAD_RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const FILE_SHARE_DOWNLOAD_RETRY_CODES = new Set([
  "ACCOUNT_CHECK_UNAVAILABLE",
  "FILE_SHARE_ACCOUNT_UNAVAILABLE",
  "FILE_SHARE_DOWNLOAD_FAILED",
  "FILE_SHARE_DOWNLOAD_UNAVAILABLE",
  "FILE_SHARE_PROVIDER_TIMEOUT",
  "FILE_SHARE_PROVIDER_RATE_LIMITED",
  "FILE_SHARE_PROVIDER_UNAVAILABLE",
  "FILE_SHARE_UNAVAILABLE",
]);
const FILE_SHARE_DOWNLOAD_SAFE_ERROR_COPY = new Map([
  ["FILE_SHARE_PROVIDER_UNAVAILABLE", "The storage server could not retrieve this file. Please try again shortly, or contact the site owner if it continues."],
  ["FILE_SHARE_PROVIDER_CAPABILITY", "The storage server cannot provide a direct download for this file. Please contact the site owner."],
  ["FILE_SHARE_PROVIDER_NOT_CONFIGURED", "The storage account for this file is not configured. Please contact the site owner."],
  ["FILE_SHARE_PROVIDER_QUOTA", "The storage account for this file has reached its provider quota. Please contact the site owner."],
  ["FILE_SHARE_PROVIDER_RATE_LIMITED", "The storage server is temporarily rate-limiting requests. Please try again shortly."],
  ["FILE_SHARE_PROVIDER_TIMEOUT", "The storage server did not respond in time. Please try again shortly."],
  ["FILE_SHARE_FILE_UNAVAILABLE", "This file is not ready for download. Refresh File Share or contact the site owner."],
  ["FILE_SHARE_ACCOUNT_UNAVAILABLE", "Account verification is temporarily unavailable. Please try again shortly."],
  ["FILE_SHARE_UNAVAILABLE", "File Share is temporarily unavailable. Please try again shortly."],
  ["FILE_SHARE_SIGNING_NOT_CONFIGURED", "File Share could not verify this request. Please try again shortly."],
  ["ACCOUNT_CHECK_UNAVAILABLE", "Account verification is temporarily unavailable. Please try again shortly."],
]);
const PRESENCE_MAX_REQUEST_BYTES = 2_048;
const DEFAULT_API_BODY_MAX_REQUEST_BYTES = 16 * 1024;
const VERCEL_APPROVAL_MAX_REQUEST_BYTES = 96 * 1024;
const FREE_AI_BODY_MAX_REQUEST_BYTES = 4 * 1024 * 1024;
const AI_FILE_EXTRACT_MAX_REQUEST_BYTES = AI_FILE_MAX_REQUEST_BYTES;
const AI_DATABASE_UPLOAD_CHUNK_MAX_REQUEST_BYTES = AI_DATABASE_UPLOAD_CHUNK_BYTES;
const AI_MEMORY_UPDATE_MAX_REQUEST_BYTES = MAX_AI_MEMORY_UPDATE_REQUEST_BYTES;
const AI_VISION_REQUEST_MAX_BYTES = MAX_VISION_REQUEST_BYTES;
const AI_CHAT_REQUEST_MAX_BYTES = MAX_AI_CHAT_REQUEST_BYTES;
const ISOLATED_SANDBOX_PATH = "/__nish/sandbox";
const ISOLATED_SANDBOX_MAX_REQUEST_BYTES = 8 * 1024 * 1024;
const ISOLATED_SANDBOX_PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "worker-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "sandbox allow-forms",
].join("; ");
const ISOLATED_SANDBOX_RUN_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://tessdata.projectnaptha.com",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "connect-src https://cdn.jsdelivr.net https://tessdata.projectnaptha.com",
  "worker-src blob: https://cdn.jsdelivr.net https://tessdata.projectnaptha.com",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "sandbox allow-scripts allow-forms",
].join("; ");
const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "SAMEORIGIN",
  "X-Permitted-Cross-Domain-Policies": "none",
  "Permissions-Policy": "camera=(), microphone=(self), display-capture=(self), geolocation=()",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
};
const FREE_AI_CANONICAL_ROUTES = new Map([
  ["/nishaichat/free_ai/web", "/nishaichat/free_ai/web"],
  ["/nishaichat/free_ai/web/documents", "/nishaichat/free_ai/web/documents"],
  ["/nishaichat/free_ai/web/documents/models", "/nishaichat/free_ai/web/documents/models"],
  ["/nishaichat/free_ai/web/api", "/nishaichat/free_ai/web/api"],
  ["/free_ai", "/nishaichat/free_ai/web"],
  ["/free_ai/web", "/nishaichat/free_ai/web"],
  ["/nishaichat/free_ai", "/nishaichat/free_ai/web"],
]);

const PUBLIC_BROWSER_TOOL_PATHS = new Set(BROWSER_TOOL_PATHS);
const PUBLIC_PRODUCTIONS_MORE_PATHS = new Set(PRODUCTIONS_MORE_ROUTE_PATHS);
const PUBLIC_NISH1_PRODUCTION_PATHS = new Set(NISH1_PRODUCTION_SUITES.flatMap(suite => [`/${suite.slug}`, ...suite.tools.map(tool => `/${suite.slug}/${tool.slug}`)]));
const PUBLIC_ACCOUNT_APP_PATHS = new Set([AUTO_PINGER_PAGE_PATH, FILE_SHARE_PAGE_PATH.replace(/\/+$/, "")]);

function canonicalFreeAIRoute(pathname) {
  const normalizedPath = String(pathname || "").replace(/\/+$/, "").toLowerCase() || "/";
  return FREE_AI_CANONICAL_ROUTES.get(normalizedPath) || null;
}

function isPublicIndexablePage(pathname) {
  const path = pathname === "/" ? "/" : String(pathname || "").replace(/\/+$/, "");
  return path === "/"
    || path === "/home"
    || path === "/nishdevtools"
    || path === "/nishdevtools/tool-documents"
    || path === "/nishdiscordtools"
    || path === "/home/productions"
    || path === "/nish1/text-share"
    || path === "/nishaichat"
    || path === "/nishaichat/pdf-studio"
    || path === NISH_VERCEL_CONNECTOR_DOCUMENT_PATH
    || path === NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH
    || path === LIVE_TELEMETRY_DASHBOARD_PATH
    || path === PRODUCTIONS_MORE_HUB_PATH
    || PUBLIC_BROWSER_TOOL_PATHS.has(path)
    || PUBLIC_PRODUCTIONS_MORE_PATHS.has(path)
    || PUBLIC_NISH1_PRODUCTION_PATHS.has(path)
    || PUBLIC_ACCOUNT_APP_PATHS.has(path)
    || /^\/(?:bloxforge|minecraft-tools|ai-prompts|creator-tools|security-tools|webcraft-tools|studylab-tools)(?:\/[a-z0-9-]+)?$/.test(path)
    || path === "/discord-webhook-sender"
    || /^\/nishdiscordtools\/[a-z0-9-]+$/.test(path)
    || /^\/nishdevtools\/[a-z0-9-]+$/.test(path)
    || /^\/nishdevtools\/tool-documents\/[a-z0-9-]+$/.test(path)
    || path === "/nishaichat/free_ai/web"
    || path === "/nishaichat/free_ai/web/documents"
    || path === "/nishaichat/free_ai/web/documents/models"
    || path === "/terms"
    || path === "/privacy";
}

function withSecurityHeaders(response, pathname, sandboxMode = "") {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  const ownerFileDownload = /^\/api\/file-share\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/download$/i.test(pathname);
  headers.set("Content-Security-Policy", ownerFileDownload
    ? FILE_SHARE_INLINE_DOWNLOAD_CSP
    : pathname === "/api" || pathname.startsWith("/api/")
      ? "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'"
      : buildCloudflarePageContentSecurityPolicy(pathname));
  if (pathname === ISOLATED_SANDBOX_PATH) {
    // The dedicated iframe endpoint has its own restrictive response CSP. Its
    // sandboxed origin may run user-preview code without weakening the site CSP.
    headers.set("Content-Security-Policy", sandboxMode === "run" ? ISOLATED_SANDBOX_RUN_CSP : ISOLATED_SANDBOX_PREVIEW_CSP);
    // frame-ancestors is authoritative here; X-Frame-Options SAMEORIGIN can
    // misclassify the opaque-origin sandboxed document and block the preview.
    headers.delete("X-Frame-Options");
    headers.set("Cross-Origin-Embedder-Policy", "credentialless");
    headers.set("Cache-Control", "no-store");
  }
  if (isPublicIndexablePage(pathname)) headers.delete("X-Robots-Tag");
  else headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");

  // Preserve multiple Set-Cookie headers when the Pages runtime exposes them.
  const cookies = response.headers.getSetCookie?.() || [];
  if (cookies.length) {
    headers.delete("set-cookie");
    for (const cookie of cookies) headers.append("set-cookie", cookie);
  }

  const body = [204, 205, 304].includes(response.status) ? null : response.body;
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function isProductionApiRequest(request, env) {
  if (env.CF_PAGES_BRANCH !== "main") return false;
  const { pathname } = new URL(request.url);
  return pathname === "/api" || pathname.startsWith("/api/");
}

function scheduleProxyIssue(context, pathname, env) {
  const service = classifyBackendApiPath(pathname);
  if (!service) return;
  const task = Promise.resolve().then(() => reportServerIssue(service, "service_unavailable", env)).catch(() => {});
  try {
    if (typeof context?.waitUntil === "function") context.waitUntil(task);
    else void task;
  } catch { void task; }
}

async function cleanProxyHeaders(request, connectionKey, { includeClientIp = true } = {}) {
  const headers = new Headers(request.headers);
  const connectionTokens = String(headers.get("connection") || "").split(",")
    .map(name => name.trim().toLowerCase()).filter(Boolean);
  for (const name of [...headers.keys()]) {
    if (name.startsWith("cf-") || HOP_BY_HOP_HEADERS.has(name) || connectionTokens.includes(name)) headers.delete(name);
  }
  for (const name of ["forwarded", "x-forwarded-host", "x-forwarded-port", "x-forwarded-proto", "x-forwarded-server", "x-forwarded-ssl", "x-real-ip"]) {
    headers.delete(name);
  }
  // Browser-supplied proxy credentials are never trusted or forwarded.
  headers.delete("x-ncp-api-proxy");
  headers.delete("x-ncp-tempaichat-proxy");
  headers.delete("x-ncp-public-origin");
  headers.delete("x-ncp-client-ip");
  headers.delete("x-ncp-client-ip-timestamp");
  headers.delete("x-ncp-client-ip-signature");
  headers.delete("x-database-connection-key");
  headers.delete("x-forwarded-for");
  for (const providerHeader of Object.values(AI_PROVIDER_KEY_HEADERS)) headers.delete(providerHeader);

  if (includeClientIp) {
    const connectingIp = String(request.headers.get("cf-connecting-ip") || "").trim();
    const signedIp = signClientIpHeaders(connectingIp, connectionKey);
    if (signedIp) {
      // Do not forward unsigned client forwarding headers. Vercel accepts this
      // server-signed address only while its timestamp remains fresh.
      for (const [name, value] of Object.entries(signedIp)) headers.set(name, value);
    }
  }
  return headers;
}

async function readLimitedArrayBuffer(request, maximumBytes) {
  const declaredBytes = Number(request.headers.get("content-length") || 0);
  if (declaredBytes > maximumBytes) throw new RangeError("Upload body too large.");
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        throw new RangeError("Upload body too large.");
      }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return output;
}

async function readLimitedResponseChunks(response, maximumBytes) {
  const declaredBytes = Number(response.headers.get("content-length") || 0);
  if (declaredBytes > maximumBytes) {
    try { await response.body?.cancel(); } catch {}
    throw new RangeError("Download chunk too large.");
  }
  if (!response.body) return { chunks: [], byteLength: 0 };
  const reader = response.body.getReader();
  const chunks = [];
  let byteLength = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      byteLength += value.byteLength;
      if (byteLength > maximumBytes) {
        await reader.cancel();
        throw new RangeError("Download chunk too large.");
      }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  return { chunks, byteLength };
}

async function isolatedSandboxResponse(request) {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD") {
    const body = method === "HEAD" ? null : "<!doctype html><html><head><meta charset=\"utf-8\"><title>Isolated preview</title></head><body></body></html>";
    return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  }
  if (method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "GET, HEAD, POST" });

  const contentType = String(request.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded") return json({ error: "Invalid isolated preview request." }, 415);
  let encoded;
  try { encoded = await readLimitedBody(request, ISOLATED_SANDBOX_MAX_REQUEST_BYTES); }
  catch (error) {
    const tooLarge = error instanceof RangeError;
    return json({ error: tooLarge ? "Isolated preview content is too large." : "Invalid isolated preview request." }, tooLarge ? 413 : 400);
  }
  const document = new URLSearchParams(encoded).get("document");
  if (document == null) return json({ error: "Isolated preview content is required." }, 400);
  return new Response(document, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

async function proxyGitHubWebhookRequest(request, env, sourceUrl) {
  if (request.method.toUpperCase() !== "POST" || sourceUrl.search || sourceUrl.pathname !== "/api/github/webhook") {
    return json({ ok: false, error: "Not found." }, 404, { "cache-control": "no-store" });
  }
  const connectionKey = String(env?.DATABASE_CONNECTION_KEY || "").trim();
  if (!connectionKey) return json({ ok: false, error: "Service temporarily unavailable. Please try again shortly." }, 503);
  let body;
  try { body = await readLimitedArrayBuffer(request, 1_000_000); }
  catch (error) {
    const tooLarge = error instanceof RangeError;
    return json({ ok: false, error: tooLarge ? "GitHub webhook payload is too large." : "Invalid GitHub webhook payload." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
  }
  const headers = await cleanProxyHeaders(request, connectionKey, { includeClientIp: false });
  headers.delete("cookie");
  headers.delete("origin");
  headers.set("x-ncp-api-proxy", "cloudflare-pages");
  headers.set("x-database-connection-key", connectionKey);
  const upstreamUrl = new URL(sourceUrl.pathname, VERCEL_API_ORIGIN);
  return fetch(new Request(upstreamUrl, { method: "POST", headers, body, redirect: "manual" }));
}

function safeFileShareUpstreamType(response) {
  const contentType = String(response?.headers?.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  if (!contentType) return "NONE";
  if (/^application\/(?:[a-z0-9.+-]*\+)?json$/i.test(contentType)) return "JSON";
  if (contentType === "text/html" || contentType === "application/xhtml+xml") return "HTML";
  if (contentType === "text/plain") return "TEXT";
  return "OTHER";
}

function safeFileShareLogValue(value, maximumLength = FILE_SHARE_VERCEL_BODY_SNIPPET_MAX_CHARS) {
  return String(value || "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maximumLength);
}

function redactFileShareLogSecrets(value) {
  return safeFileShareLogValue(value, FILE_SHARE_VERCEL_BODY_SNIPPET_MAX_BYTES)
    .replace(/((?:authorization|cookie|set-cookie|token|secret|password|api[_-]?key)["']?\s*[:=]\s*["']?)(?:bearer|basic)\s+[^"',\s}\]>]+/gi, "$1[REDACTED]")
    .replace(/((?:authorization|cookie|set-cookie|token|secret|password|api[_-]?key)["']?\s*[:=]\s*["']?)[^"',\s}\]>]+/gi, "$1[REDACTED]")
    .replace(/([?&](?:token|secret|key|password|signature|sig)=)[^&#\s"'<>]*/gi, "$1[REDACTED]")
    .slice(0, FILE_SHARE_VERCEL_BODY_SNIPPET_MAX_CHARS);
}

function safeVercelErrorCode(value) {
  const candidate = safeFileShareLogValue(value, 96);
  return /^[A-Za-z][A-Za-z0-9_.:-]{0,95}$/.test(candidate) ? candidate.toUpperCase() : "";
}

function safeFileShareServerHeader(value) {
  const candidate = safeFileShareLogValue(value, 80);
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/.test(candidate) ? candidate : "";
}

function safeFileShareEdgeRay(value) {
  const candidate = safeFileShareLogValue(value, 128);
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(candidate) ? candidate : "";
}

function safeFileShareLocationHost(value) {
  try {
    const parsed = new URL(String(value || ""));
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return "";
    if (host === "nishproductions.pages.dev" || host.endsWith(".pages.dev")
      || host === "nishcloudphone.vercel.app" || host.endsWith(".vercel.app")) return host;
  } catch {}
  return "";
}

function safeVercelRequestId(value) {
  const candidate = safeFileShareLogValue(value, 160);
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(candidate) ? candidate : "";
}

function extractVercelErrorCode(headerValue, bodySnippet) {
  const headerCode = safeVercelErrorCode(headerValue);
  if (headerCode) return headerCode;
  const match = String(bodySnippet || "").match(/\b(?:FUNCTION_INVOCATION|EDGE_FUNCTION_INVOCATION|DEPLOYMENT|VERCEL|INTERNAL_FUNCTION|MIDDLEWARE|ROUTER)_[A-Z0-9_]{2,88}\b/i);
  return match?.[0]?.toUpperCase() || "";
}

async function readFileShareVercelBodySnippet(response) {
  let reader;
  let timer;
  const decoder = new TextDecoder();
  let byteCount = 0;
  let text = "";
  try {
    const clone = response.clone();
    if (!clone.body) return "";
    reader = clone.body.getReader();
    timer = setTimeout(() => {
      try { void reader.cancel().catch(() => {}); } catch {}
    }, 500);
    while (text.length < FILE_SHARE_VERCEL_BODY_SNIPPET_MAX_CHARS && byteCount < FILE_SHARE_VERCEL_BODY_SNIPPET_MAX_BYTES) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = FILE_SHARE_VERCEL_BODY_SNIPPET_MAX_BYTES - byteCount;
      const prefix = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      byteCount += prefix.byteLength;
      text += decoder.decode(prefix, { stream: true });
      if (prefix.byteLength < value.byteLength) break;
    }
    text += decoder.decode();
  } catch {
    // Diagnostics must never replace or delay the upstream response path.
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    try { void reader?.cancel().catch(() => {}); } catch {}
    try { reader?.releaseLock(); } catch {}
  }
  return redactFileShareLogSecrets(text);
}

function fileShareVercelRouteKind(pathname) {
  return String(pathname || "").includes("/files/") ? "owner-file" : "public-share";
}

function logFileShareVercelFetchError(pathname, error) {
  const errorName = safeFileShareLogValue(error?.name || "Error", 80);
  const errorMessage = redactFileShareLogSecrets(error?.message || String(error || ""));
  console.error("[file-share] Vercel upstream fetch failed", JSON.stringify({
    route: fileShareVercelRouteKind(pathname),
    errorName,
    errorMessage,
  }));
}

async function logFileShareVercelResponseError(response, pathname) {
  const bodySnippet = await readFileShareVercelBodySnippet(response);
  const vercelRequestId = safeVercelRequestId(response.headers.get("x-vercel-id"));
  const vercelErrorHeader = safeFileShareLogValue(response.headers.get("x-vercel-error"), 128);
  const vercelErrorCode = extractVercelErrorCode(vercelErrorHeader, bodySnippet);
  const upstreamServer = safeFileShareServerHeader(response.headers.get("server"));
  const upstreamCfRay = safeFileShareEdgeRay(response.headers.get("cf-ray"));
  const upstreamLocationHost = safeFileShareLocationHost(response.headers.get("location"));
  FILE_SHARE_VERCEL_UPSTREAM_DIAGNOSTICS.set(response, { vercelRequestId, vercelErrorCode });
  console.error("[file-share] Vercel upstream returned non-200", JSON.stringify({
    route: fileShareVercelRouteKind(pathname),
    status: response.status,
    upstreamType: safeFileShareUpstreamType(response),
    xVercelId: vercelRequestId || null,
    xVercelError: vercelErrorHeader || null,
    vercelErrorCode: vercelErrorCode || null,
    upstreamServer: upstreamServer || null,
    upstreamCfRay: upstreamCfRay || null,
    upstreamLocationHost: upstreamLocationHost || null,
    bodySnippet,
  }));
}

function fileShareDownloadFailure(diagnostic, upstreamResponse = null) {
  const safeDiagnostic = FILE_SHARE_DOWNLOAD_FAILURE_DIAGNOSTICS.has(diagnostic) ? diagnostic : "RELAY_REQUEST_FAILED";
  const upstreamStatus = Number(upstreamResponse?.status);
  const upstreamDetails = Number.isInteger(upstreamStatus) && upstreamStatus >= 100 && upstreamStatus <= 599
    ? { upstreamStatus, upstreamType: safeFileShareUpstreamType(upstreamResponse) }
    : {};
  const vercelDiagnostics = FILE_SHARE_VERCEL_UPSTREAM_DIAGNOSTICS.get(upstreamResponse) || {};
  return json({
    ok: false,
    error: FILE_SHARE_DOWNLOAD_FAILURE_MESSAGE,
    code: "FILE_SHARE_DOWNLOAD_UNAVAILABLE",
    diagnostic: safeDiagnostic,
    ...upstreamDetails,
    ...(vercelDiagnostics.vercelErrorCode ? { vercelErrorCode: vercelDiagnostics.vercelErrorCode } : {}),
    ...(vercelDiagnostics.vercelRequestId ? { vercelRequestId: vercelDiagnostics.vercelRequestId } : {}),
  }, 503, { "cache-control": "private, no-store, max-age=0" });
}

function safeFileShareErrorMessage(value) {
  const message = String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!message || /https?:\/\/|\b(?:[a-z0-9-]+\.)*vercel\.app\b|\b(?:[a-z0-9-]+\.)*(?:gofile\.io|buzzheavier\.com)\b/i.test(message)) {
    return FILE_SHARE_DOWNLOAD_FAILURE_MESSAGE;
  }
  return message.slice(0, 300);
}

async function fileShareDownloadErrorResponse(response, invalidDiagnostic = "UPSTREAM_ERROR_INVALID") {
  if (!response || response.status < 400 || response.status > 599) {
    try { await response?.body?.cancel(); } catch {}
    return fileShareDownloadFailure("UPSTREAM_STATUS_INVALID", response);
  }
  let payload = null;
  if (/^application\/(?:[a-z0-9.+-]*\+)?json(?:;|$)/i.test(String(response.headers.get("content-type") || ""))) {
    try {
      const bytes = await readLimitedArrayBuffer(response, 16 * 1024);
      payload = JSON.parse(new TextDecoder().decode(bytes));
    } catch { try { await response.body?.cancel(); } catch {} }
  } else {
    try { await response.body?.cancel(); } catch {}
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return fileShareDownloadFailure(invalidDiagnostic, response);
  const suppliedCode = String(payload.code || "");
  const code = /^[A-Z0-9_]{1,96}$/.test(suppliedCode) ? suppliedCode : "FILE_SHARE_DOWNLOAD_FAILED";
  const safeServerCopy = response.status >= 500 ? FILE_SHARE_DOWNLOAD_SAFE_ERROR_COPY.get(code) : "";
  if (response.status >= 500 && !safeServerCopy) return fileShareDownloadFailure("UPSTREAM_ERROR_UNCLASSIFIED", response);
  const error = safeServerCopy || safeFileShareErrorMessage(payload.error);
  const vercelDiagnostics = FILE_SHARE_VERCEL_UPSTREAM_DIAGNOSTICS.get(response) || {};
  return json({
    ok: false,
    error,
    code,
    ...(vercelDiagnostics.vercelErrorCode ? { vercelErrorCode: vercelDiagnostics.vercelErrorCode } : {}),
    ...(vercelDiagnostics.vercelRequestId ? { vercelRequestId: vercelDiagnostics.vercelRequestId } : {}),
  }, response.status, { "cache-control": "private, no-store, max-age=0" });
}

function fileShareDownloadChunkRequest(request, chunkIndex) {
  const url = new URL(request.url);
  url.searchParams.delete("chunk");
  url.searchParams.delete("smallFallback");
  url.searchParams.set("chunk", String(chunkIndex));
  const headers = new Headers(request.headers);
  headers.delete("range");
  headers.delete("if-range");
  headers.set("accept", "application/octet-stream");
  return new Request(url, { method: "GET", headers });
}

async function retryableFileShareDownloadResponse(response) {
  if (!response || !FILE_SHARE_DOWNLOAD_RETRY_STATUSES.has(response.status)) return false;
  if (!/^application\/(?:[a-z0-9.+-]*\+)?json(?:;|$)/i.test(String(response.headers.get("content-type") || ""))) return true;
  try {
    const bytes = await readLimitedArrayBuffer(response.clone(), 16 * 1024);
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    const code = String(payload?.code || "");
    return !code || FILE_SHARE_DOWNLOAD_RETRY_CODES.has(code);
  } catch { return true; }
}

async function isSmallFallbackSizeExceeded(response) {
  if (response?.status !== 413
    || !/^application\/(?:[a-z0-9.+-]*\+)?json(?:;|$)/i.test(String(response.headers.get("content-type") || ""))) return false;
  try {
    const bytes = await readLimitedArrayBuffer(response.clone(), 16 * 1024);
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return payload?.code === "FILE_SHARE_SMALL_FALLBACK_SIZE_EXCEEDED";
  } catch { return false; }
}

async function proxyFileShareDownloadChunk(request, env) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      response = await proxyApiRequest(request, env, { internalFileShareDownloadChunk: true });
    } catch (error) {
      if (attempt === 1) throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
      continue;
    }
    if (attempt === 1 || !(await retryableFileShareDownloadResponse(response))) return response;
    try { await response.body?.cancel(); } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("File Share download relay failed.");
}

function requestedFileShareDownloadChunk(request) {
  const values = new URL(request.url).searchParams.getAll("chunk");
  if (!values.length) return { present: false, index: null };
  if (values.length !== 1 || !/^\d{1,2}$/.test(values[0])) return { present: true, index: null };
  const index = Number(values[0]);
  return { present: true, index: Number.isSafeInteger(index) && index >= 0 && index < 15 ? index : null };
}

async function proxyFileShareSingleDownloadChunk(request, env, chunkIndex) {
  let upstream;
  try { upstream = await proxyFileShareDownloadChunk(fileShareDownloadChunkRequest(request, chunkIndex), env); }
  catch { return fileShareDownloadFailure("RELAY_REQUEST_FAILED"); }
  if (upstream.status !== 200) return fileShareDownloadErrorResponse(upstream);

  const responseIndex = Number(upstream.headers.get(FILE_SHARE_DOWNLOAD_CHUNK_HEADERS.index));
  const responseChunkCount = Number(upstream.headers.get(FILE_SHARE_DOWNLOAD_CHUNK_HEADERS.count));
  const responseTotalSize = Number(upstream.headers.get(FILE_SHARE_DOWNLOAD_CHUNK_HEADERS.totalSize));
  if (responseIndex !== chunkIndex || !Number.isSafeInteger(responseChunkCount) || responseChunkCount < 1 || responseChunkCount > 15
    || !Number.isSafeInteger(responseTotalSize) || responseTotalSize < 1 || responseTotalSize > FILE_SHARE_MAX_FILE_BYTES
    || responseChunkCount !== Math.ceil(responseTotalSize / FILE_SHARE_UPLOAD_CHUNK_BYTES)
    || chunkIndex >= responseChunkCount) {
    try { await upstream.body?.cancel(); } catch {}
    return fileShareDownloadFailure("INVALID_CHUNK_METADATA");
  }

  const contentType = String(upstream.headers.get("content-type") || "application/octet-stream");
  const contentDisposition = String(upstream.headers.get("content-disposition") || "");
  if (contentType.length > 160 || /[\r\n]/.test(contentType) || !contentDisposition || contentDisposition.length > 1_024
    || /[\r\n]/.test(contentDisposition) || /vercel\.app/i.test(contentDisposition)) {
    try { await upstream.body?.cancel(); } catch {}
    return fileShareDownloadFailure("INVALID_FILE_HEADERS");
  }

  const expectedChunkSize = Math.min(FILE_SHARE_UPLOAD_CHUNK_BYTES, responseTotalSize - chunkIndex * FILE_SHARE_UPLOAD_CHUNK_BYTES);
  let body;
  try { body = await readLimitedResponseChunks(upstream, FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES); }
  catch {
    try { await upstream.body?.cancel(); } catch {}
    return fileShareDownloadFailure("CHUNK_BODY_INVALID");
  }
  if (body.byteLength !== expectedChunkSize || !body.chunks.length) return fileShareDownloadFailure("CHUNK_SIZE_MISMATCH");

  let bodyIndex = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (bodyIndex >= body.chunks.length) { controller.close(); return; }
      const bytes = body.chunks[bodyIndex];
      body.chunks[bodyIndex++] = null;
      controller.enqueue(bytes);
    },
    cancel() {
      for (let index = bodyIndex; index < body.chunks.length; index++) body.chunks[index] = null;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": contentType,
      "content-disposition": contentDisposition,
      "content-length": String(body.byteLength),
      [FILE_SHARE_DOWNLOAD_CHUNK_HEADERS.index]: String(responseIndex),
      [FILE_SHARE_DOWNLOAD_CHUNK_HEADERS.count]: String(responseChunkCount),
      [FILE_SHARE_DOWNLOAD_CHUNK_HEADERS.totalSize]: String(responseTotalSize),
      "cache-control": "private, no-store, max-age=0",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "accept-ranges": "none",
    },
  });
}

// If the chunk envelope itself is broken, try the backend's normal stream only
// when the Vercel handler confirms the file is at most 3 MiB. The relay still
// enforces the same actual-byte cap if Vercel omits Content-Length.
function fileShareDownloadFullRequest(request) {
  const url = new URL(request.url);
  url.searchParams.delete("chunk");
  url.searchParams.delete("smallFallback");
  url.searchParams.set("smallFallback", "1");
  const headers = new Headers(request.headers);
  headers.delete("range");
  headers.delete("if-range");
  headers.set("accept", "application/octet-stream");
  return new Request(url, { method: "GET", headers });
}

async function proxyFileShareSmallDownloadFallback(request, env) {
  let upstream = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      upstream = await proxyApiRequest(fileShareDownloadFullRequest(request), env, { internalFileShareDownloadChunk: true });
    } catch {
      if (attempt === 1) return { diagnostic: "SMALL_FALLBACK_REQUEST_FAILED" };
      await new Promise(resolve => setTimeout(resolve, 100));
      continue;
    }
    if (attempt === 1 || !(await retryableFileShareDownloadResponse(upstream))) break;
    try { await upstream.body?.cancel(); } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (await isSmallFallbackSizeExceeded(upstream)) {
    try { await upstream.body?.cancel(); } catch {}
    return { diagnostic: "SMALL_FALLBACK_SIZE_EXCEEDED" };
  }
  if (!upstream || upstream.status !== 200) {
    return {
      response: upstream ? await fileShareDownloadErrorResponse(upstream, "SMALL_FALLBACK_UPSTREAM_INVALID") : null,
      diagnostic: "SMALL_FALLBACK_REQUEST_FAILED",
    };
  }

  const contentLength = upstream.headers.get("content-length");
  let declaredSize = null;
  if (contentLength !== null) {
    const normalizedLength = contentLength.trim();
    if (!/^\d+$/.test(normalizedLength)) {
      try { await upstream.body?.cancel(); } catch {}
      return { diagnostic: "SMALL_FALLBACK_SIZE_INVALID" };
    }
    declaredSize = Number(normalizedLength);
    if (!Number.isSafeInteger(declaredSize) || declaredSize < 1) {
      try { await upstream.body?.cancel(); } catch {}
      return { diagnostic: "SMALL_FALLBACK_SIZE_INVALID" };
    }
    if (declaredSize > FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES) {
      try { await upstream.body?.cancel(); } catch {}
      return { diagnostic: "SMALL_FALLBACK_SIZE_EXCEEDED" };
    }
  }

  const contentType = String(upstream.headers.get("content-type") || "application/octet-stream");
  const contentDisposition = String(upstream.headers.get("content-disposition") || "");
  if (contentType.length > 160 || /[\r\n]/.test(contentType) || !contentDisposition || contentDisposition.length > 1_024
    || /[\r\n]/.test(contentDisposition) || /vercel\.app/i.test(contentDisposition)) {
    try { await upstream.body?.cancel(); } catch {}
    return { diagnostic: "SMALL_FALLBACK_HEADERS_INVALID" };
  }

  let body;
  try { body = await readLimitedResponseChunks(upstream, FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES); }
  catch (error) {
    try { await upstream.body?.cancel(); } catch {}
    return { diagnostic: error instanceof RangeError ? "SMALL_FALLBACK_SIZE_EXCEEDED" : "SMALL_FALLBACK_BODY_INVALID" };
  }
  if (!body.byteLength || !body.chunks.length) return { diagnostic: "SMALL_FALLBACK_BODY_INVALID" };
  if (declaredSize !== null && body.byteLength !== declaredSize) return { diagnostic: "SMALL_FALLBACK_SIZE_MISMATCH" };

  let index = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (index >= body.chunks.length) { controller.close(); return; }
      const bytes = body.chunks[index];
      body.chunks[index++] = null;
      controller.enqueue(bytes);
    },
    cancel() {
      for (let partIndex = index; partIndex < body.chunks.length; partIndex++) body.chunks[partIndex] = null;
    },
  });
  return {
    response: new Response(stream, {
      status: 200,
      headers: {
        "content-type": contentType,
        "content-disposition": contentDisposition,
        "content-length": String(body.byteLength),
        "cache-control": "private, no-store, max-age=0",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "accept-ranges": "none",
      },
    }),
  };
}

async function proxyFileShareDownload(request, env) {
  const requestedChunk = requestedFileShareDownloadChunk(request);
  if (requestedChunk.present) {
    if (requestedChunk.index === null) {
      return json({ ok: false, error: FILE_SHARE_DOWNLOAD_FAILURE_MESSAGE, code: "FILE_SHARE_CHUNK_INVALID" }, 400, { "cache-control": "private, no-store, max-age=0" });
    }
    return proxyFileShareSingleDownloadChunk(request, env, requestedChunk.index);
  }

  const response = await proxyFileShareDownloadChunked(request, env);
  if (response.status !== 503) return response;
  let payload = null;
  try { payload = await response.clone().json(); } catch {}
  if (payload?.code !== "FILE_SHARE_DOWNLOAD_UNAVAILABLE"
    || !FILE_SHARE_DOWNLOAD_FAILURE_DIAGNOSTICS.has(payload?.diagnostic)) return response;
  const fallback = await proxyFileShareSmallDownloadFallback(request, env);
  if (fallback?.response) return fallback.response;
  // A large file cannot use the bounded whole-file fallback. Preserve the
  // original chunk failure so its Vercel diagnostic is not replaced by the
  // fallback's expected size rejection.
  if (fallback?.diagnostic === "SMALL_FALLBACK_SIZE_EXCEEDED") return response;
  return fileShareDownloadFailure(fallback?.diagnostic || "SMALL_FALLBACK_REQUEST_FAILED");
}

// Keep each Vercel response under the 3 MiB relay limit, then send the browser
// one complete Cloudflare-origin response so a later chunk failure cannot truncate it.
async function proxyFileShareDownloadChunked(request, env) {
  const parts = [];
  let totalSize = 0;
  let chunkCount = 0;
  let receivedBytes = 0;
  let receivedChunks = 0;
  let contentType = "";
  let contentDisposition = "";
  try {
    for (let index = 0; index < 15; index++) {
      const chunkRequest = fileShareDownloadChunkRequest(request, index);
      const upstream = await proxyFileShareDownloadChunk(chunkRequest, env);
      if (upstream.status !== 200) return await fileShareDownloadErrorResponse(upstream);

      const responseIndex = Number(upstream.headers.get(FILE_SHARE_DOWNLOAD_CHUNK_HEADERS.index));
      const responseChunkCount = Number(upstream.headers.get(FILE_SHARE_DOWNLOAD_CHUNK_HEADERS.count));
      const responseTotalSize = Number(upstream.headers.get(FILE_SHARE_DOWNLOAD_CHUNK_HEADERS.totalSize));
      if (responseIndex !== index || !Number.isSafeInteger(responseChunkCount) || responseChunkCount < 1 || responseChunkCount > 15
        || !Number.isSafeInteger(responseTotalSize) || responseTotalSize < 1 || responseTotalSize > FILE_SHARE_MAX_FILE_BYTES
        || responseChunkCount !== Math.ceil(responseTotalSize / FILE_SHARE_UPLOAD_CHUNK_BYTES)) {
        try { await upstream.body?.cancel(); } catch {}
        return fileShareDownloadFailure("INVALID_CHUNK_METADATA");
      }
      if (index === 0) {
        totalSize = responseTotalSize;
        chunkCount = responseChunkCount;
        contentType = String(upstream.headers.get("content-type") || "application/octet-stream");
        contentDisposition = String(upstream.headers.get("content-disposition") || "");
        if (contentType.length > 160 || /[\r\n]/.test(contentType) || !contentDisposition || contentDisposition.length > 1_024
          || /[\r\n]/.test(contentDisposition) || /vercel\.app/i.test(contentDisposition)) {
          try { await upstream.body?.cancel(); } catch {}
          return fileShareDownloadFailure("INVALID_FILE_HEADERS");
        }
      } else if (responseTotalSize !== totalSize || responseChunkCount !== chunkCount
        || upstream.headers.get("content-type") !== contentType
        || upstream.headers.get("content-disposition") !== contentDisposition) {
        try { await upstream.body?.cancel(); } catch {}
        return fileShareDownloadFailure("CHUNK_METADATA_CHANGED");
      }

      const expectedChunkSize = Math.min(FILE_SHARE_UPLOAD_CHUNK_BYTES, totalSize - index * FILE_SHARE_UPLOAD_CHUNK_BYTES);
      let bodyChunks;
      try { bodyChunks = await readLimitedResponseChunks(upstream, FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES); }
      catch {
        try { await upstream.body?.cancel(); } catch {}
        return fileShareDownloadFailure("CHUNK_BODY_INVALID");
      }
      if (bodyChunks.byteLength !== expectedChunkSize) return fileShareDownloadFailure("CHUNK_SIZE_MISMATCH");
      for (const bytes of bodyChunks.chunks) parts.push(bytes);
      receivedBytes += bodyChunks.byteLength;
      receivedChunks++;
      if (index + 1 === chunkCount) break;
    }
  } catch {
    return fileShareDownloadFailure("RELAY_REQUEST_FAILED");
  }
  if (!chunkCount || receivedChunks !== chunkCount || receivedBytes !== totalSize || !parts.length) {
    return fileShareDownloadFailure("ASSEMBLED_FILE_INCOMPLETE");
  }

  let index = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (index >= parts.length) { controller.close(); return; }
      const bytes = parts[index];
      parts[index++] = null;
      controller.enqueue(bytes);
    },
    cancel() {
      for (let partIndex = index; partIndex < parts.length; partIndex++) parts[partIndex] = null;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": contentType,
      "content-disposition": contentDisposition,
      "content-length": String(totalSize),
      "cache-control": "private, no-store, max-age=0",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "accept-ranges": "none",
    },
  });
}

async function proxyApiRequest(request, env, { internalFileShareDownloadChunk = false } = {}) {
  const sourceUrl = new URL(request.url);
  const method = request.method.toUpperCase();
  if (sourceUrl.pathname === "/api/github/webhook") return proxyGitHubWebhookRequest(request, env, sourceUrl);
  const isOAuthCallback = ["/api/vercel/callback", "/api/google/callback"].includes(sourceUrl.pathname) && method === "GET";
  if (!isOAuthCallback && !sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  if (!internalFileShareDownloadChunk && method === "GET" && FILE_SHARE_DOWNLOAD_PATH_RE.test(sourceUrl.pathname)) {
    return proxyFileShareDownload(request, env);
  }
  if (/^\/api\/files(?:\/|$)/.test(sourceUrl.pathname)) {
    return json({ error: "Not found." }, 404, { "cache-control": "no-store" });
  }

  const connectionKey = String(env?.DATABASE_CONNECTION_KEY || "").trim();
  if (!connectionKey) {
    return json({ error: "Service temporarily unavailable. Please try again shortly." }, 503);
  }

  const upstreamUrl = new URL(`${sourceUrl.pathname}${sourceUrl.search}`, VERCEL_API_ORIGIN);
  const isReadOnlyAggregateRead = ["/api/presence/snapshot", "/api/public-presence-snapshot", "/api/service-status", "/api/public-service-status"].includes(sourceUrl.pathname) && method === "GET";
  const headers = await cleanProxyHeaders(request, connectionKey, { includeClientIp: !isReadOnlyAggregateRead });
  if (isReadOnlyAggregateRead) headers.delete("cookie");
  headers.set("x-ncp-api-proxy", "cloudflare-pages");
  headers.set("x-database-connection-key", connectionKey);
  if (["/api/vercel/callback", "/api/google/callback"].includes(sourceUrl.pathname) && method === "GET") {
    // OAuth must return through the browser's Pages origin so its session and
    // callback-state cookies are present; the backend validates this proxy-set
    // origin against the registered provider Redirect URI.
    headers.set("x-ncp-public-origin", sourceUrl.origin);
  }

  // The backend verifies the same-origin request against its own HTTPS host.
  if (headers.has("origin")) headers.set("origin", VERCEL_API_ORIGIN);

  const init = { method, headers, redirect: "manual" };
  if (method !== "GET" && method !== "HEAD") {
    if ((sourceUrl.pathname === "/api/presence" || sourceUrl.pathname === "/api/presence/") && method === "POST") {
      try { init.body = await readLimitedBody(request, PRESENCE_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ error: tooLarge ? "Request body too large." : "Invalid request." }, tooLarge ? 413 : 400);
      }
    } else if (sourceUrl.pathname === "/api/file-extract" && method === "POST") {
      try { init.body = await readLimitedArrayBuffer(request, AI_FILE_EXTRACT_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ error: tooLarge ? `File-extraction uploads are limited to ${formatByteLimit(AI_FILE_MAX_BYTES)} each; this request-scoped endpoint does not store originals.` : "Invalid upload request." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (/^\/api\/file-share\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/chunks\/\d{1,3}$/i.test(sourceUrl.pathname) && method === "PUT") {
      try { init.body = await readLimitedArrayBuffer(request, FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ ok: false, error: tooLarge ? "File Share upload chunks are limited to 3 MiB each." : "Invalid File Share upload chunk." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (["/api/ai-database/files", "/api/ai-database/files/"].includes(sourceUrl.pathname) && method === "POST") {
      try { init.body = await readLimitedArrayBuffer(request, AI_DATABASE_DIRECT_UPLOAD_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ ok: false, error: tooLarge ? `Single-request AI database uploads are limited to ${formatByteLimit(AI_DATABASE_DIRECT_UPLOAD_MAX_REQUEST_BYTES)} of request data (${formatByteLimit(AI_FILE_MAX_BYTES)} per file). Use chunked uploads for larger files.` : "Invalid AI database upload request." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (/^\/api\/ai-database\/files\/uploads\/?$/.test(sourceUrl.pathname) && method === "POST") {
      try { init.body = await readLimitedArrayBuffer(request, AI_DATABASE_UPLOAD_CONTROL_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ ok: false, error: tooLarge ? `Upload-session requests are limited to ${formatByteLimit(AI_DATABASE_UPLOAD_CONTROL_MAX_REQUEST_BYTES)}.` : "Invalid AI database upload request." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (/^\/api\/ai-database\/files\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sourceUrl.pathname) && method === "PUT") {
      try { init.body = await readLimitedArrayBuffer(request, AI_DATABASE_UPLOAD_CHUNK_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ ok: false, error: tooLarge ? `AI database upload chunks are limited to ${formatByteLimit(AI_DATABASE_UPLOAD_CHUNK_BYTES)} each.` : "Invalid AI database upload chunk." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (/^\/api\/ai-database\/files\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?:\/complete)?$/i.test(sourceUrl.pathname) && (method === "POST" || method === "DELETE")) {
      try { init.body = await readLimitedArrayBuffer(request, AI_DATABASE_UPLOAD_CONTROL_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ ok: false, error: tooLarge ? `Upload-session requests are limited to ${formatByteLimit(AI_DATABASE_UPLOAD_CONTROL_MAX_REQUEST_BYTES)}.` : "Invalid AI database upload request." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (["/api/ai-memory", "/api/ai-database/memory"].includes(sourceUrl.pathname) && method === "POST") {
      try { init.body = await readLimitedArrayBuffer(request, AI_MEMORY_UPDATE_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ error: tooLarge ? `Memory updates are limited to ${formatByteLimit(AI_MEMORY_UPDATE_MAX_REQUEST_BYTES)}.` : "Invalid memory update request." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (sourceUrl.pathname === "/api/vision" && method === "POST") {
      try { init.body = await readLimitedArrayBuffer(request, AI_VISION_REQUEST_MAX_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ ok: false, error: tooLarge ? `Vision JSON requests are limited to ${formatByteLimit(MAX_VISION_REQUEST_BYTES)}; image data is limited to ${formatByteLimit(MAX_VISION_IMAGE_BYTES)} after Base64 decoding.` : "Invalid image request." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (sourceUrl.pathname === "/api/ai-chat" && method === "POST") {
      try { init.body = await readLimitedArrayBuffer(request, AI_CHAT_REQUEST_MAX_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ error: tooLarge ? `AI chat request bodies are limited to ${formatByteLimit(AI_CHAT_REQUEST_MAX_BYTES)}. Reduce attachment or context sizes and try again.` : "Invalid AI chat request." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (sourceUrl.pathname === "/api/free-ai" && method === "POST") {
      try { init.body = await readLimitedArrayBuffer(request, FREE_AI_BODY_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ error: tooLarge ? "Free AI request bodies are limited to 4 MiB." : "Invalid Free AI request." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (/^\/api\/vercel\/approvals\/?$/.test(sourceUrl.pathname) && method === "POST") {
      try { init.body = await readLimitedArrayBuffer(request, VERCEL_APPROVAL_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ error: tooLarge ? "The Vercel approval request is too large." : "Invalid Vercel approval request." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else if (/^\/api\/autopinger(?:\/|$)/.test(sourceUrl.pathname) && (method === "POST" || method === "PATCH")) {
      try { init.body = await readLimitedArrayBuffer(request, 8_192); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ error: tooLarge ? "Auto Pinger request is too large." : "Invalid Auto Pinger request." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    } else {
      try { init.body = await readLimitedArrayBuffer(request, DEFAULT_API_BODY_MAX_REQUEST_BYTES); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ error: tooLarge ? "API request bodies are limited to 16 KiB." : "Invalid API request body." }, tooLarge ? 413 : 400, { "cache-control": "no-store" });
      }
    }
  }
  const isFileShareDownloadHop = internalFileShareDownloadChunk && method === "GET"
    && FILE_SHARE_DOWNLOAD_PATH_RE.test(sourceUrl.pathname);
  let upstreamResponse;
  try {
    upstreamResponse = await fetch(new Request(upstreamUrl, init));
  } catch (error) {
    if (isFileShareDownloadHop) {
      try { logFileShareVercelFetchError(sourceUrl.pathname, error); } catch {}
    }
    throw error;
  }
  if (isFileShareDownloadHop && upstreamResponse.status !== 200) {
    try { await logFileShareVercelResponseError(upstreamResponse, sourceUrl.pathname); } catch {}
  }
  return upstreamResponse;
}

export async function onRequest(context) {
  const { request, next, env = {} } = context;
  let response;
  const requestUrl = new URL(request.url);
  const canonicalFreeAIPath = canonicalFreeAIRoute(requestUrl.pathname);
  if (canonicalFreeAIPath && requestUrl.pathname !== canonicalFreeAIPath) {
    const canonicalUrl = new URL(request.url);
    canonicalUrl.pathname = canonicalFreeAIPath;
    response = new Response(null, {
      status: 308,
      headers: { location: canonicalUrl.toString(), "cache-control": "public, max-age=86400" },
    });
  } else if (requestUrl.pathname === ISOLATED_SANDBOX_PATH) {
    response = await isolatedSandboxResponse(request);
  } else if (/^\/api\/text-share(?:\/|$)/.test(requestUrl.pathname)) {
    // Text Share needs the Cloudflare Pages D1 binding and stays in the Pages
    // Functions runtime instead of crossing the Vercel account/API relay.
    response = await next();
  } else if (/^\/api\/file-share(?:\/|$)/.test(requestUrl.pathname) && env.CF_PAGES_BRANCH !== "main") {
    // File Share provider credentials and provider traffic are Vercel-only.
    // Preview/local Pages builds fail closed rather than reading provider secrets.
    response = json({ ok: false, error: "File Share is available through the configured production backend only." }, 503, { "cache-control": "no-store" });
  } else if (isProductionApiRequest(request, env)) {
    const proxyCredentialConfigured = Boolean(String(env?.DATABASE_CONNECTION_KEY || "").trim());
    try {
      response = await proxyApiRequest(request, env);
      if (!proxyCredentialConfigured && response.status >= 500) scheduleProxyIssue(context, requestUrl.pathname, env);
    } catch {
      // Report only the reviewed service/category pair; omit request context,
      // transport errors, and infrastructure details from logs.
      scheduleProxyIssue(context, requestUrl.pathname, env);
      response = json({ error: "Service temporarily unavailable. Please try again shortly." }, 503);
    }
  } else {
    response = await next();
  }
  return withSecurityHeaders(response, requestUrl.pathname, requestUrl.searchParams.get("mode") || "");
}
