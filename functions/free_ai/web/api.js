import { hasValidDatabaseConnectionKey } from "../../_lib/connection-key.js";
import { clientIp, json, readLimitedBody, signClientIpHeaders } from "../../_lib/http.js";

const VERCEL_FREE_AI_URL = "https://nishcloudphone.vercel.app/api/free-ai";
const MAX_FREE_AI_BODY_BYTES = 4 * 1024 * 1024;
const CORS_HEADERS = Object.freeze({
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
  "access-control-allow-headers": "Content-Type",
  "access-control-expose-headers": "Retry-After, X-Request-Id",
  "access-control-max-age": "600",
  vary: "Origin",
});

function cors(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS_HEADERS)) headers.set(name, value);
  headers.set("cache-control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  headers.set("x-content-type-options", "nosniff");
  // This endpoint is deliberately public and never creates a browser session.
  headers.delete("set-cookie");
  return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function publicError(message, status, headers = {}) {
  return cors(json({ ok: false, error: message }, status, headers));
}

function logRelayFailure(requestId, stage, error) {
  const name = typeof error?.name === "string" && /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(error.name)
    ? error.name
    : "Error";
  const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,32}$/.test(error.code)
    ? error.code
    : undefined;
  try {
    console.error(JSON.stringify({
      source: "free-ai-relay",
      event: "upstream_failure",
      requestId,
      stage,
      name,
      ...(code ? { code } : {}),
    }));
  } catch {}
}

async function relay(request, env = {}) {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return cors(new Response(null, { status: 204 }));
  if (!new Set(["GET", "HEAD", "POST"]).has(method)) return publicError("Method not allowed.", 405, { allow: "GET, HEAD, POST, OPTIONS" });

  const connectionKey = String(env.DATABASE_CONNECTION_KEY || "").trim();
  if (!hasValidDatabaseConnectionKey(connectionKey, connectionKey)) {
    return publicError("The free AI service is temporarily unavailable. Please retry.", 503, { "retry-after": "3" });
  }

  const headers = new Headers({
    accept: method === "POST" ? "text/event-stream, application/json" : "application/json",
  });
  headers.set("x-ncp-api-proxy", "cloudflare-pages");
  headers.set("x-database-connection-key", connectionKey);
  if (method === "POST") {
    const contentType = String(request.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
    if (contentType !== "application/json") return publicError("Send a JSON request.", 415);
    headers.set("content-type", "application/json; charset=utf-8");
  }
  const signedIp = signClientIpHeaders(clientIp(request, env), connectionKey);
  if (signedIp) for (const [name, value] of Object.entries(signedIp)) headers.set(name, value);

  // This URL is fixed to our Vercel project; follow its canonical deployment redirect rather than reporting it as a transport outage.
  const init = { method, headers, redirect: "follow", signal: request.signal };
  if (method === "POST") {
    try { init.body = await readLimitedBody(request, MAX_FREE_AI_BODY_BYTES); }
    catch (error) {
      const tooLarge = error instanceof RangeError;
      return publicError(tooLarge ? "Free API requests are limited to 4 MiB." : "Invalid request body.", tooLarge ? 413 : 400);
    }
  }

  const requestId = crypto.randomUUID();
  let upstream;
  try {
    upstream = await fetch(VERCEL_FREE_AI_URL, init);
  } catch (error) {
    logRelayFailure(requestId, "fetch", error);
    return publicError("The free AI service is temporarily unavailable. Please retry.", 503, {
      "retry-after": "3",
      "x-request-id": requestId,
    });
  }

  let response;
  try {
    response = cors(upstream);
  } catch (error) {
    logRelayFailure(requestId, "response", error);
    return publicError("The free AI service is temporarily unavailable. Please retry.", 503, {
      "retry-after": "3",
      "x-request-id": requestId,
    });
  }
  if (!response.headers.has("x-request-id")) response.headers.set("x-request-id", requestId);
  return response;
}

export function onRequestOptions() {
  return cors(new Response(null, { status: 204 }));
}

export async function onRequest({ request, env }) {
  return relay(request, env);
}
