import { createHash, timingSafeEqual } from "node:crypto";
import { json, readLimitedBody } from "../_lib/http.js";
import { MAX_VISION_IMAGE_BYTES, MAX_VISION_REQUEST_BYTES, VisionInputError, validateVisionInput } from "../_lib/vision-image.js";
import { formatByteLimit } from "../_lib/file-limits.js";
import { resolveVercelAIUrl } from "./api.js";

const MAX_AUTH_TOKEN_LENGTH = 4_096;
const MAX_RELAY_RESPONSE_BYTES = 32 * 1024;
const VERCEL_VISION_TIMEOUT_MS = 75_000;
const REQUEST_WINDOW_MS = 60_000;
const VISION_API_REQUESTS_PER_MINUTE = 8;
const PRODUCTION_ORIGIN = "https://nishproductions.pages.dev";
const relayBuckets = new Map();

function suppliedBearerToken(request) {
  const match = String(request.headers.get("authorization") || "").trim().match(/^Bearer\s+([^\s]+)$/i);
  return match?.[1] || "";
}

function matchesBearerToken(supplied, expected) {
  const actual = String(supplied || "");
  const configured = String(expected || "");
  const actualWithinLimit = actual.length <= MAX_AUTH_TOKEN_LENGTH;
  const expectedWithinLimit = configured.length > 0 && configured.length <= MAX_AUTH_TOKEN_LENGTH && !/\s/.test(configured);
  const actualDigest = createHash("sha256").update(actual.slice(0, MAX_AUTH_TOKEN_LENGTH), "utf8").digest();
  const expectedDigest = createHash("sha256").update(configured.slice(0, MAX_AUTH_TOKEN_LENGTH), "utf8").digest();
  return actualWithinLimit && expectedWithinLimit && timingSafeEqual(actualDigest, expectedDigest);
}

export function resolveVercelVisionUrl(env = {}) {
  const chatEndpoint = resolveVercelAIUrl(env);
  if (!chatEndpoint) return "";
  const endpoint = new URL(chatEndpoint);
  endpoint.pathname = "/api/vision";
  return endpoint.toString();
}

function corsHeaders(request) {
  const headers = new Headers({
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "Authorization, Content-Type",
    "access-control-max-age": "600",
  });
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const parsedOrigin = new URL(origin).origin;
      const requestOrigin = new URL(request.url).origin;
      if (parsedOrigin === origin && (parsedOrigin === requestOrigin || parsedOrigin === PRODUCTION_ORIGIN)) {
        headers.set("access-control-allow-origin", parsedOrigin);
      }
    } catch {}
  }
  headers.set("vary", "Origin");
  return headers;
}

function apiJson(request, payload, status = 200, extraHeaders = {}) {
  const response = json(payload, status, extraHeaders);
  const headers = new Headers(response.headers);
  for (const [name, value] of corsHeaders(request)) headers.set(name, value);
  return new Response(response.body, { status, headers });
}

function rateLimit(ip, now = Date.now()) {
  const key = String(ip || "local").slice(0, 100);
  const recent = (relayBuckets.get(key) || []).filter(timestamp => now - timestamp < REQUEST_WINDOW_MS);
  const limited = recent.length >= VISION_API_REQUESTS_PER_MINUTE;
  const retryAfterSeconds = limited ? Math.max(1, Math.ceil((recent[0] + REQUEST_WINDOW_MS - now) / 1_000)) : 0;
  if (!limited) recent.push(now);
  if (recent.length) relayBuckets.set(key, recent);
  else relayBuckets.delete(key);
  if (relayBuckets.size > 4_000) {
    for (const [bucket, times] of relayBuckets) {
      if (!times.some(timestamp => now - timestamp < REQUEST_WINDOW_MS)) relayBuckets.delete(bucket);
    }
  }
  return { limited, retryAfterSeconds };
}

function safeError(message, code, status) {
  return { ok: false, error: message, code };
}

async function readResponsePayload(response) {
  try {
    const raw = await readLimitedBody(response, MAX_RELAY_RESPONSE_BYTES);
    const payload = JSON.parse(raw);
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  } catch { return null; }
}

async function relayVision({ request, env, fetchImpl, bodyText }) {
  const endpoint = resolveVercelVisionUrl(env);
  const connectionKey = String(env?.DATABASE_CONNECTION_KEY || "").trim();
  if (!endpoint || !connectionKey) return apiJson(request, safeError("Image understanding is temporarily unavailable. Please try again.", "VISION_UNAVAILABLE", 503), 503);

  const headers = new Headers({
    accept: "application/json",
    "content-type": "application/json",
    origin: new URL(endpoint).origin,
    "x-ncp-api-proxy": "cloudflare-pages",
    "x-ncp-tempaichat-proxy": "bearer-api",
    "x-database-connection-key": connectionKey,
  });
  const ip = String(request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  if (ip && ip.length <= 64 && !/[\s\u0000-\u001f]/.test(ip)) headers.set("x-forwarded-for", ip);

  const controller = new AbortController();
  const abortFromRequest = () => controller.abort(request.signal.reason || new Error("Request cancelled."));
  if (request.signal.aborted) abortFromRequest();
  else request.signal.addEventListener("abort", abortFromRequest, { once: true });
  const timeout = setTimeout(() => controller.abort(new Error("Vision relay timed out.")), VERCEL_VISION_TIMEOUT_MS);
  try {
    const upstream = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: bodyText,
      redirect: "manual",
      signal: controller.signal,
    });
    if (!upstream.ok) {
      const upstreamStatus = upstream.status;
      const payload = await readResponsePayload(upstream);
      if ([400, 413, 415, 429].includes(upstreamStatus) && payload && typeof payload.code === "string" && payload.code.startsWith("VISION_")) {
        return apiJson(request, {
          ok: false,
          error: typeof payload.error === "string" ? payload.error.slice(0, 300) : "The image request could not be completed.",
          code: payload.code.slice(0, 80),
        }, upstreamStatus, upstreamStatus === 429 ? { "retry-after": String(upstream.headers.get("retry-after") || "60") } : {});
      }
      return apiJson(request, safeError("The image could not be analyzed. Please try again later.", "VISION_PROVIDER_FAILURE", 502), 502);
    }
    if (!String(upstream.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
      try { await upstream.body?.cancel(); } catch {}
      return apiJson(request, safeError("The image service returned an invalid response. Please try again.", "VISION_PROVIDER_FAILURE", 502), 502);
    }
    const payload = await readResponsePayload(upstream);
    if (!payload || payload.ok !== true || typeof payload.description !== "string" || payload.description.length > 12_000) {
      return apiJson(request, safeError("The image service returned an invalid response. Please try again.", "VISION_PROVIDER_FAILURE", 502), 502);
    }
    return apiJson(request, { ok: true, description: payload.description });
  } catch {
    if (request.signal.aborted) return new Response(null, { status: 499, headers: corsHeaders(request) });
    return apiJson(request, safeError("Image understanding is temporarily unavailable. Please try again.", "VISION_UNAVAILABLE", 502), 502);
  } finally {
    clearTimeout(timeout);
    request.signal.removeEventListener("abort", abortFromRequest);
  }
}

export function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function onRequest({ request, env = {}, fetchImpl = fetch }) {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return onRequestOptions({ request });
  if (!matchesBearerToken(suppliedBearerToken(request), env.TEMPAICHAT_API_TOKEN)) {
    return apiJson(request, { ok: false, error: "Unauthorized" }, 401);
  }
  if (method !== "POST") return apiJson(request, { ok: false, error: "Method not allowed" }, 405, { allow: "POST, OPTIONS" });

  let raw;
  try { raw = await readLimitedBody(request, MAX_VISION_REQUEST_BYTES); }
  catch (error) {
    const tooLarge = error instanceof RangeError;
    const message = tooLarge ? `Vision JSON requests are limited to ${formatByteLimit(MAX_VISION_REQUEST_BYTES)}; image data is limited to ${formatByteLimit(MAX_VISION_IMAGE_BYTES)} after Base64 decoding.` : "Invalid image request.";
    return apiJson(request, safeError(message, tooLarge ? "VISION_IMAGE_TOO_LARGE" : "VISION_REQUEST_INVALID", tooLarge ? 413 : 400), tooLarge ? 413 : 400);
  }
  let body;
  try { body = JSON.parse(raw); }
  catch { return apiJson(request, safeError("Invalid image request JSON.", "VISION_REQUEST_INVALID", 400), 400); }
  try { validateVisionInput(body); }
  catch (error) {
    if (error instanceof VisionInputError) return apiJson(request, safeError(error.message, error.code, error.status), error.status);
    return apiJson(request, safeError("Invalid image request.", "VISION_IMAGE_INVALID", 400), 400);
  }

  const ip = String(request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local").split(",")[0].trim();
  const limit = rateLimit(ip);
  if (limit.limited) return apiJson(request, safeError("Image understanding is being requested too often. Please try again shortly.", "VISION_RATE_LIMIT", 429), 429, { "retry-after": String(limit.retryAfterSeconds) });

  if (!String(env.DATABASE_CONNECTION_KEY || "").trim() || !resolveVercelVisionUrl(env)) {
    return apiJson(request, safeError("Image understanding is temporarily unavailable. Please try again.", "VISION_UNAVAILABLE", 503), 503);
  }
  // The already-bounded JSON is forwarded unchanged; do not reconstruct large Base64 strings.
  return relayVision({ request, env, fetchImpl, bodyText: raw });
}
