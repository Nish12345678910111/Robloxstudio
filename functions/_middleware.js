import { json, readLimitedBody, sameOrigin } from "./_lib/http.js";
import { AI_PROVIDER_KEY_HEADERS } from "./_lib/ai-proxy.js";
import {
  AI_DATABASE_DIRECT_UPLOAD_MAX_REQUEST_BYTES,
  AI_DATABASE_UPLOAD_CHUNK_BYTES,
  AI_DATABASE_UPLOAD_CONTROL_MAX_REQUEST_BYTES,
  AI_FILE_MAX_BYTES,
  AI_FILE_MAX_REQUEST_BYTES,
  MAX_AI_CHAT_REQUEST_BYTES,
  MAX_AI_MEMORY_UPDATE_REQUEST_BYTES,
  MAX_VISION_IMAGE_BYTES,
  MAX_VISION_REQUEST_BYTES,
  formatByteLimit,
} from "./_lib/file-limits.js";

const VERCEL_API_ORIGIN = "https://nishcloudphone.vercel.app";
const PRESENCE_MAX_REQUEST_BYTES = 2_048;
const AI_FILE_EXTRACT_MAX_REQUEST_BYTES = AI_FILE_MAX_REQUEST_BYTES;
const AI_DATABASE_UPLOAD_CHUNK_MAX_REQUEST_BYTES = AI_DATABASE_UPLOAD_CHUNK_BYTES;
const AI_MEMORY_UPDATE_MAX_REQUEST_BYTES = MAX_AI_MEMORY_UPDATE_REQUEST_BYTES;
const AI_VISION_REQUEST_MAX_BYTES = MAX_VISION_REQUEST_BYTES;
const AI_CHAT_REQUEST_MAX_BYTES = MAX_AI_CHAT_REQUEST_BYTES;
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
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
};

function withSecurityHeaders(response, pathname) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  if (pathname === "/" || pathname === "/home" || pathname === "/home/") headers.delete("X-Robots-Tag");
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

function cleanProxyHeaders(request) {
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
  headers.delete("x-ncp-client-ip");
  headers.delete("x-database-connection-key");
  headers.delete("x-forwarded-for");
  for (const providerHeader of Object.values(AI_PROVIDER_KEY_HEADERS)) headers.delete(providerHeader);

  const connectingIp = String(request.headers.get("cf-connecting-ip") || "").trim();
  if (connectingIp && connectingIp.length <= 64 && !/[\s,\u0000-\u001f]/.test(connectingIp)) {
    headers.set("x-forwarded-for", connectingIp);
    // Vercel does not retain Cloudflare's cf-connecting-ip header. This
    // server-owned header is re-created only from the trusted Pages request.
    headers.set("x-ncp-client-ip", connectingIp);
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

async function proxyApiRequest(request, env) {
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  const sourceUrl = new URL(request.url);
  if (/^\/api\/files(?:\/|$)/.test(sourceUrl.pathname)) {
    return json({ error: "Not found." }, 404, { "cache-control": "no-store" });
  }

  const connectionKey = String(env?.DATABASE_CONNECTION_KEY || "").trim();
  if (!connectionKey) {
    return json({ error: "Service temporarily unavailable. Please try again shortly." }, 503);
  }

  const upstreamUrl = new URL(`${sourceUrl.pathname}${sourceUrl.search}`, VERCEL_API_ORIGIN);
  const headers = cleanProxyHeaders(request);
  headers.set("x-ncp-api-proxy", "cloudflare-pages");
  headers.set("x-database-connection-key", connectionKey);

  // The backend verifies the same-origin request against its own HTTPS host.
  if (headers.has("origin")) headers.set("origin", VERCEL_API_ORIGIN);

  const method = request.method.toUpperCase();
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
    } else {
      init.body = await request.arrayBuffer();
    }
  }
  return fetch(new Request(upstreamUrl, init));
}

export async function onRequest({ request, next, env = {} }) {
  let response;
  if (isProductionApiRequest(request, env)) {
    try {
      response = await proxyApiRequest(request, env);
    } catch (error) {
      // Do not include request bodies, cookies, or database credentials in logs.
      console.error("[ncp api proxy] Vercel API request failed", {
        name: String(error?.name || "Error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 60),
      });
      response = json({ error: "Service temporarily unavailable. Please try again shortly." }, 503);
    }
  } else {
    response = await next();
  }
  return withSecurityHeaders(response, new URL(request.url).pathname);
}
