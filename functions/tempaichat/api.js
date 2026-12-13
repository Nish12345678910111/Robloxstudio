import { createHash, timingSafeEqual } from "node:crypto";
import {
  createAIConversationSummary,
  createAIStreamResponse,
  configuredAIProviders,
  hasConfiguredAIProvider,
} from "../api/ai-chat.js";
import { clientIp, json, readLimitedBody } from "../_lib/http.js";

const DEFAULT_TEMPAICHAT_API_TOKEN = "Nish123456789101119009";
const MAX_REQUEST_BYTES = 512_000;
const MAX_AUTH_TOKEN_LENGTH = 4_096;
const REQUEST_WINDOW_MS = 60_000;
const API_REQUESTS_PER_MINUTE = 48;
const SUMMARY_REQUESTS_PER_MINUTE = 8;
const PRODUCTION_ORIGIN = "https://nishproductions.pages.dev";
const requestBuckets = new Map();
const summaryBuckets = new Map();

function suppliedBearerToken(request) {
  const match = String(request.headers.get("authorization") || "").trim().match(/^Bearer\s+([^\s]+)$/i);
  return match?.[1] || "";
}

function matchesBearerToken(supplied, expected) {
  const actual = String(supplied || "");
  const configured = String(expected || "");
  const actualWithinLimit = actual.length <= MAX_AUTH_TOKEN_LENGTH;
  const expectedWithinLimit = configured.length > 0 && configured.length <= MAX_AUTH_TOKEN_LENGTH;
  const actualDigest = createHash("sha256").update(actual.slice(0, MAX_AUTH_TOKEN_LENGTH), "utf8").digest();
  const expectedDigest = createHash("sha256").update(configured.slice(0, MAX_AUTH_TOKEN_LENGTH), "utf8").digest();
  const equal = timingSafeEqual(actualDigest, expectedDigest);
  return actualWithinLimit && expectedWithinLimit && equal;
}

function checkRateLimit(buckets, key, maximum, now = Date.now()) {
  const recent = (buckets.get(key) || []).filter(timestamp => now - timestamp < REQUEST_WINDOW_MS);
  const limited = recent.length >= maximum;
  const retryAfterSeconds = limited ? Math.max(1, Math.ceil((recent[0] + REQUEST_WINDOW_MS - now) / 1_000)) : 0;
  if (!limited) recent.push(now);
  if (recent.length) buckets.set(key, recent);
  else buckets.delete(key);
  if (buckets.size > 4_000) {
    for (const [bucket, times] of buckets) {
      if (!times.some(timestamp => now - timestamp < REQUEST_WINDOW_MS)) buckets.delete(bucket);
    }
  }
  return { limited, retryAfterSeconds };
}

function corsHeaders(request) {
  const headers = new Headers({
    "access-control-allow-methods": "GET, POST, OPTIONS",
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

function withCors(request, response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of corsHeaders(request)) headers.set(name, value);
  const body = [204, 205, 304].includes(response.status) ? null : response.body;
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

function apiJson(request, payload, status = 200, headers = {}) {
  return withCors(request, json(payload, status, headers));
}

function rateLimitedResponse(request, retryAfterSeconds) {
  return apiJson(request, {
    ok: false,
    error: "Too many requests. Please try again shortly.",
    code: "TEMPAICHAT_RATE_LIMIT",
  }, 429, { "retry-after": String(retryAfterSeconds) });
}

export function onRequestOptions({ request }) {
  return withCors(request, new Response(null, { status: 204 }));
}

export async function onRequest({ request, env = {}, fetchImpl }) {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return onRequestOptions({ request });

  const expectedToken = String(env.TEMPAICHAT_API_TOKEN || DEFAULT_TEMPAICHAT_API_TOKEN);
  if (!matchesBearerToken(suppliedBearerToken(request), expectedToken)) {
    return apiJson(request, { ok: false, error: "Unauthorized" }, 401);
  }
  if (method === "GET") {
    const configuredProviders = [...new Set(configuredAIProviders(env)
      .map(provider => provider.key.replace(/_API_KEY$/, "").toLowerCase()))];
    return apiJson(request, { ok: true, configuredProviders, vercelReferences: 0 });
  }
  if (method !== "POST") {
    return apiJson(request, { ok: false, error: "Method not allowed" }, 405, { allow: "GET, POST, OPTIONS" });
  }
  if (!hasConfiguredAIProvider(env)) {
    return apiJson(request, {
      ok: false,
      error: "Nish AI Chat is currently unavailable. Please contact support.",
      code: "AI_NOT_CONFIGURED",
    }, 503);
  }

  let body;
  try {
    const raw = await readLimitedBody(request, MAX_REQUEST_BYTES);
    body = JSON.parse(raw);
  } catch (error) {
    const tooLarge = error instanceof RangeError;
    return apiJson(request, {
      ok: false,
      error: tooLarge ? "Request body too large." : "Invalid Nish AI Chat request.",
    }, tooLarge ? 413 : 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return apiJson(request, { ok: false, error: "Invalid Nish AI Chat request." }, 400);
  }

  const ip = clientIp(request);
  if (body.action === "summarize") {
    const limit = checkRateLimit(summaryBuckets, ip, SUMMARY_REQUESTS_PER_MINUTE);
    if (limit.limited) return rateLimitedResponse(request, limit.retryAfterSeconds);
    const response = await createAIConversationSummary({
      previousSummary: body.previousSummary,
      messages: body.messages,
      env,
      requestSignal: request.signal,
      ...(typeof fetchImpl === "function" ? { fetchImpl } : {}),
    });
    return withCors(request, response);
  }

  const limit = checkRateLimit(requestBuckets, ip, API_REQUESTS_PER_MINUTE);
  if (limit.limited) return rateLimitedResponse(request, limit.retryAfterSeconds);

  try {
    const response = await createAIStreamResponse({
      messages: body.messages,
      continuation: body.continuation,
      clientToolResults: body.clientToolResults,
      memorySummary: body.memorySummary,
      memoryNotes: body.memoryNotes,
      pinnedFiles: body.pinnedFiles,
      workspaceFiles: body.workspaceFiles,
      memoryLimit: body.memoryLimit,
      currentHistoryIndex: body.currentHistoryIndex,
      savedChatsIndex: body.savedChatsIndex,
      generateTitle: body.generateTitle,
      env,
      userId: "tempaichat-bearer-api",
      requestSignal: request.signal,
      ...(typeof fetchImpl === "function" ? { fetchImpl } : {}),
    });
    return withCors(request, response);
  } catch (error) {
    return apiJson(request, {
      ok: false,
      error: String(error?.message || "Invalid Nish AI Chat request.").slice(0, 400),
    }, 400);
  }
}
