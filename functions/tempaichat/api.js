import { clientIp, json, readLimitedBody } from "../_lib/http.js";
import { MAX_AI_CHAT_REQUEST_BYTES, formatByteLimit } from "../_lib/file-limits.js";
import { matchesBearerToken, recordTempAIAuthenticationAttempt, suppliedBearerToken, verifySignedClientIp } from "../_lib/tempaichat-auth.js";

const DEFAULT_VERCEL_AI_URL = "https://nishcloudphone.vercel.app/api/ai-chat";
const VERCEL_AI_PATH = "/api/ai-chat";
const MAX_REQUEST_BYTES = MAX_AI_CHAT_REQUEST_BYTES;
const VERCEL_RESPONSE_HEADERS_TIMEOUT_MS = 20_000;
const VERCEL_HEALTH_TIMEOUT_MS = 8_000;
const VERCEL_CHAT_RESPONSE_TIMEOUT_MS = 285_000;
const VERCEL_SUMMARY_RESPONSE_TIMEOUT_MS = 270_000;
const REQUEST_WINDOW_MS = 60_000;
const API_REQUESTS_PER_MINUTE = 48;
const SUMMARY_REQUESTS_PER_MINUTE = 8;
const AUTH_FAILURE_LIMIT = 5;
const AUTH_LOCKOUT_WINDOW_MS = 60 * 60 * 1_000;
const FALLBACK_AUTH_DISTRIBUTED_FAILURE_LIMIT = 25;
const FALLBACK_AUTH_BUCKET_LIMIT = 4_000;
const PRODUCTION_ORIGIN = "https://nishproductions.pages.dev";
const encoder = new TextEncoder();
const SAFE_PROVIDER_NAMES = new Set(["groq", "cloudflare_workers_ai", "bazaarlink"]);
const SAFE_PROVIDER_STATES = new Set(["not_checked", "healthy", "degraded", "cooldown"]);
const requestBuckets = new Map();
const summaryBuckets = new Map();
const fallbackAuthBuckets = new Map();
let fallbackDistributedAuth = { failures: [], lockedUntil: 0 };

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".") || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.includes(":")) return true;
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

export function resolveVercelAIUrl(env = {}) {
  const raw = String(env?.VERCEL_AI_URL || DEFAULT_VERCEL_AI_URL).trim();
  if (!raw || raw.length > 2_048) return "";
  const httpsInput = raw.replace(/^http:\/\//i, "https://");
  const candidate = /^https:\/\//i.test(httpsInput) ? httpsInput : `https://${httpsInput}`;
  let parsed;
  try { parsed = new URL(candidate); } catch { return ""; }

  if (parsed.protocol !== "https:" || isPrivateOrLocalHost(parsed.hostname) || parsed.username || parsed.password || parsed.search || parsed.hash) return "";
  if (parsed.port && parsed.port !== "443") return "";
  const path = parsed.pathname.replace(/\/+$/, "") || "/";
  if (path !== "/" && path !== VERCEL_AI_PATH) return "";
  parsed.pathname = VERCEL_AI_PATH;
  return parsed.toString();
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

function fallbackAuthAddress(address) {
  return String(address || "unknown").trim().slice(0, 128) || "unknown";
}

function getFallbackAddressLock(address, now = Date.now()) {
  const key = fallbackAuthAddress(address);
  const record = fallbackAuthBuckets.get(key);
  if (!record) return { locked: false, retryAfterSeconds: 0 };
  if (record.lockedUntil > now) {
    return { locked: true, retryAfterSeconds: Math.max(1, Math.ceil((record.lockedUntil - now) / 1000)) };
  }
  const failures = record.failures.filter(timestamp => now - timestamp < AUTH_LOCKOUT_WINDOW_MS);
  if (!failures.length) fallbackAuthBuckets.delete(key);
  else fallbackAuthBuckets.set(key, { failures, lockedUntil: 0 });
  return { locked: false, retryAfterSeconds: 0 };
}

function getFallbackDistributedAuthLock(now = Date.now()) {
  if (fallbackDistributedAuth.lockedUntil > now) {
    return { locked: true, retryAfterSeconds: Math.max(1, Math.ceil((fallbackDistributedAuth.lockedUntil - now) / 1_000)) };
  }
  const failures = fallbackDistributedAuth.failures.filter(timestamp => now - timestamp < AUTH_LOCKOUT_WINDOW_MS);
  fallbackDistributedAuth = { failures, lockedUntil: 0 };
  return { locked: false, retryAfterSeconds: 0 };
}

function getFallbackAuthLock(address, now = Date.now(), valid = false) {
  const addressLock = getFallbackAddressLock(address, now);
  if (addressLock.locked) return addressLock;
  return valid ? { locked: false, retryAfterSeconds: 0 } : getFallbackDistributedAuthLock(now);
}

function recordFallbackAuthAttempt(address, valid, now = Date.now()) {
  const key = fallbackAuthAddress(address);
  const addressLock = getFallbackAddressLock(key, now);
  if (addressLock.locked) return addressLock;
  if (valid) {
    fallbackAuthBuckets.delete(key);
    fallbackDistributedAuth = { failures: [], lockedUntil: 0 };
    return { locked: false, retryAfterSeconds: 0 };
  }

  const distributedLock = getFallbackDistributedAuthLock(now);
  if (distributedLock.locked) return distributedLock;

  const current = fallbackAuthBuckets.get(key);
  const failures = (current?.failures || []).filter(timestamp => now - timestamp < AUTH_LOCKOUT_WINDOW_MS);
  failures.push(now);
  const addressLocked = failures.length >= AUTH_FAILURE_LIMIT;
  const addressLockedUntil = addressLocked ? now + AUTH_LOCKOUT_WINDOW_MS : 0;
  fallbackAuthBuckets.set(key, { failures, lockedUntil: addressLockedUntil });

  const distributedFailures = [...fallbackDistributedAuth.failures, now];
  const distributedLocked = distributedFailures.length >= FALLBACK_AUTH_DISTRIBUTED_FAILURE_LIMIT;
  const distributedLockedUntil = distributedLocked ? now + AUTH_LOCKOUT_WINDOW_MS : 0;
  fallbackDistributedAuth = { failures: distributedFailures, lockedUntil: distributedLockedUntil };

  if (fallbackAuthBuckets.size > FALLBACK_AUTH_BUCKET_LIMIT) {
    for (const [bucket, record] of fallbackAuthBuckets) {
      if (record.lockedUntil <= now && !record.failures.some(timestamp => now - timestamp < AUTH_LOCKOUT_WINDOW_MS)) {
        fallbackAuthBuckets.delete(bucket);
      }
    }
    if (fallbackAuthBuckets.size > FALLBACK_AUTH_BUCKET_LIMIT) {
      fallbackAuthBuckets.delete(fallbackAuthBuckets.keys().next().value);
    }
  }
  const locked = addressLocked || distributedLocked;
  const addressRetry = addressLocked ? Math.ceil((addressLockedUntil - now) / 1_000) : 0;
  const distributedRetry = distributedLocked ? Math.ceil((distributedLockedUntil - now) / 1_000) : 0;
  return {
    locked,
    retryAfterSeconds: locked ? Math.max(1, addressRetry, distributedRetry) : 0,
  };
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

function rateLimitedResponse(request, retryAfterSeconds, message = "Too many requests. Please try again shortly.", code = "TEMPAICHAT_RATE_LIMIT") {
  return apiJson(request, {
    ok: false,
    error: message,
    code,
  }, 429, { "retry-after": String(retryAfterSeconds) });
}

function unavailableResponse(request, status = 503, relayDiagnostics = null) {
  return apiJson(request, {
    ok: false,
    error: "Nish AI Chat is temporarily unavailable. Please try again.",
    code: "AI_PROVIDER_FAILURE",
    ...(relayDiagnostics ? { relay_diagnostics: relayDiagnostics } : {}),
  }, status);
}

function safeStreamError() {
  return {
    type: "error",
    error: "The AI service is temporarily unavailable. Please try again.",
    code: "AI_PROVIDER_FAILURE",
  };
}

function emitSseEvent(controller, payload) {
  try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`)); return true; }
  catch { return false; }
}

function eventData(block) {
  const data = block.split(/\r?\n/)
    .filter(line => line.startsWith("data:"))
    .map(line => line.slice(5).replace(/^ /, ""))
    .join("\n");
  if (!data) return { raw: true, data: "" };
  if (data.trim() === "[DONE]") return { raw: true, data: "[DONE]" };
  try { return { payload: JSON.parse(data) }; }
  catch { return { raw: true, data }; }
}

function upstreamResponseHeaders(response, streaming) {
  const headers = new Headers({
    "content-type": response.headers.get("content-type") || (streaming ? "text/event-stream; charset=utf-8" : "application/json; charset=utf-8"),
    "cache-control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    "x-content-type-options": "nosniff",
  });
  const requestId = String(response.headers.get("x-request-id") || "");
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) headers.set("x-request-id", requestId);
  if (streaming) headers.set("x-accel-buffering", "no");
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter && /^\d{1,6}$/.test(retryAfter)) headers.set("retry-after", retryAfter);
  return headers;
}

function createVercelHeaders(request, env, endpoint, body) {
  const headers = new Headers({
    "accept": body.action === "summarize" ? "application/json" : "text/event-stream",
    "content-type": "application/json",
    "origin": new URL(endpoint).origin,
  });
  // TempAIChat's public bearer token authenticates only the Pages endpoint;
  // trusted Vercel-to-Pages credentials are added separately below.
  const cookie = request.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  const connectingIp = String(request.headers.get("cf-connecting-ip") || "").trim();
  if (connectingIp && connectingIp.length <= 64 && !/[\s,\u0000-\u001f]/.test(connectingIp)) {
    headers.set("x-forwarded-for", connectingIp);
  }
  const connectionKey = String(env?.DATABASE_CONNECTION_KEY || "").trim();
  if (connectionKey) {
    headers.set("x-ncp-api-proxy", "cloudflare-pages");
    headers.set("x-ncp-tempaichat-proxy", "bearer-api");
    headers.set("x-database-connection-key", connectionKey);
  }
  return headers;
}

function createUpstreamSignal(request, initialTimeoutMs) {
  const controller = new AbortController();
  let timeoutId;
  const armTimeout = timeoutMs => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => controller.abort(new Error("Vercel AI request timed out.")), timeoutMs);
  };
  const abortFromClient = () => controller.abort(request.signal.reason || new Error("Request cancelled."));
  if (request.signal.aborted) abortFromClient();
  else request.signal.addEventListener("abort", abortFromClient, { once: true });
  armTimeout(initialTimeoutMs);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(timeoutId);
    request.signal.removeEventListener("abort", abortFromClient);
  };
  return {
    signal: controller.signal,
    armTimeout,
    cleanup,
  };
}

async function fetchVercelAI({ request, env, body, fetchImpl }) {
  const endpoint = resolveVercelAIUrl(env);
  if (!endpoint || !String(env?.DATABASE_CONNECTION_KEY || "").trim()) return {};
  const upstreamSignal = createUpstreamSignal(request, VERCEL_RESPONSE_HEADERS_TIMEOUT_MS);
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: createVercelHeaders(request, env, endpoint, body),
      body: JSON.stringify(body),
      redirect: "manual",
      signal: upstreamSignal.signal,
    });
    upstreamSignal.armTimeout(body.action === "summarize" ? VERCEL_SUMMARY_RESPONSE_TIMEOUT_MS : VERCEL_CHAT_RESPONSE_TIMEOUT_MS);
    return {
      response,
      endpoint,
      cleanup: upstreamSignal.cleanup,
    };
  } catch (error) {
    upstreamSignal.cleanup();
    if (request.signal.aborted) throw error;
    return {};
  }
}

async function cancelQuietly(responseOrReader) {
  try {
    const result = responseOrReader?.cancel?.();
    if (result && typeof result.catch === "function") await result.catch(() => {});
  } catch {}
}

async function readResponseText(response, maxBytes = MAX_REQUEST_BYTES) {
  if (!response.body) return "";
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
        throw new RangeError("Upstream response exceeded the configured size limit.");
      }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

function safeProviderCount(value, maximum = 1_000_000_000_000) {
  return Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : null;
}

function safeProviderRateLimit(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const group = source => ({
    limit: safeProviderCount(source?.limit),
    remaining: safeProviderCount(source?.remaining),
    resetSeconds: safeProviderCount(source?.resetSeconds, 31_536_000),
  });
  const requests = group(value.requests);
  const tokens = group(value.tokens);
  if (![...Object.values(requests), ...Object.values(tokens)].some(item => item !== null)) return null;
  let observedAt = null;
  if (typeof value.observedAt === "string" && value.observedAt.length <= 40) {
    const timestamp = Date.parse(value.observedAt);
    if (Number.isFinite(timestamp)) observedAt = new Date(timestamp).toISOString();
  }
  return { requests, tokens, observedAt };
}

function sanitizeProviderStatuses(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value
    .filter(provider => provider && typeof provider === "object" && !Array.isArray(provider) && SAFE_PROVIDER_NAMES.has(provider.name))
    .slice(0, SAFE_PROVIDER_NAMES.size)
    .flatMap(provider => {
      if (seen.has(provider.name)) return [];
      seen.add(provider.name);
      const models = Array.isArray(provider.models) ? [...new Set(provider.models
        .filter(model => typeof model === "string" && model.length <= 160 && !/[\s\u0000-\u001f]/.test(model)))].slice(0, 8) : [];
      const lastChecked = typeof provider.lastCheckedAt === "string" && provider.lastCheckedAt.length <= 40 ? Date.parse(provider.lastCheckedAt) : NaN;
      return [{
        name: provider.name,
        models,
        status: SAFE_PROVIDER_STATES.has(provider.status) ? provider.status : "not_checked",
        eligibleNow: provider.eligibleNow === true,
        cooldownSeconds: safeProviderCount(provider.cooldownSeconds, 31_536_000) ?? 0,
        lastHttpStatus: Number.isSafeInteger(provider.lastHttpStatus) && provider.lastHttpStatus >= 100 && provider.lastHttpStatus <= 599 ? provider.lastHttpStatus : null,
        lastCheckedAt: Number.isFinite(lastChecked) ? new Date(lastChecked).toISOString() : null,
        successfulRequests: safeProviderCount(provider.successfulRequests, 1_000) ?? 0,
        recentFailures: safeProviderCount(provider.recentFailures, 12) ?? 0,
        firstByteLatencyMs: safeProviderCount(provider.firstByteLatencyMs, 120_000),
        rateLimit: safeProviderRateLimit(provider.rateLimit),
      }];
    });
}

async function fetchVercelProviderHealth(env, fetchImpl) {
  const endpoint = resolveVercelAIUrl(env);
  const connectionKey = String(env?.DATABASE_CONNECTION_KEY || "").trim();
  if (!endpoint || !connectionKey) return { connected: false, providers: [], statuses: [] };

  const headers = new Headers({
    accept: "application/json",
    origin: new URL(endpoint).origin,
    "x-ncp-api-proxy": "cloudflare-pages",
    "x-ncp-tempaichat-proxy": "bearer-api",
    "x-database-connection-key": connectionKey,
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VERCEL_HEALTH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(endpoint, { method: "GET", headers, redirect: "manual", signal: controller.signal });
    if (!response.ok) {
      await cancelQuietly(response.body);
      return { connected: false, providers: [], statuses: [] };
    }
    const payload = JSON.parse(await readResponseText(response, 16_384));
    if (payload?.ok !== true || !Array.isArray(payload.configuredProviders)) {
      return { connected: false, providers: [], statuses: [] };
    }
    const providers = [...new Set(payload.configuredProviders
      .filter(name => typeof name === "string" && SAFE_PROVIDER_NAMES.has(name)))];
    return { connected: true, providers, statuses: sanitizeProviderStatuses(payload.providers) };
  } catch {
    return { connected: false, providers: [], statuses: [] };
  } finally {
    clearTimeout(timeout);
  }
}

function relayVercelStream({ request, response, cleanup }) {
  let reader;
  let finished = false;
  const stream = new ReadableStream({
    async start(controller) {
      const close = () => {
        if (finished) return;
        finished = true;
        cleanup?.();
        try { controller.close(); } catch {}
      };
      if (!response.body) {
        emitSseEvent(controller, safeStreamError());
        close();
        return;
      }

      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let handedOff = false;
      let completed = false;
      const processBlock = (block, separator = "\n\n") => {
        const parsed = eventData(block);
        if (parsed.payload?.type === "error") {
          emitSseEvent(controller, safeStreamError());
          return true;
        }
        if (parsed.payload?.type === "handoff") handedOff = true;
        if (parsed.payload?.type === "done" || parsed.data === "[DONE]") completed = true;
        if (parsed.payload) emitSseEvent(controller, parsed.payload);
        else controller.enqueue(encoder.encode(`${block}${separator}`));
        return false;
      };

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary;
          while ((boundary = /\r?\n\r?\n/.exec(buffer)) !== null) {
            const block = buffer.slice(0, boundary.index);
            const separator = boundary[0];
            buffer = buffer.slice(boundary.index + separator.length);
            if (processBlock(block, separator)) {
              await cancelQuietly(reader);
              close();
              return;
            }
          }
        }
        buffer += decoder.decode();
        if (buffer.trim() && processBlock(buffer, "\n\n")) {
          await cancelQuietly(reader);
          close();
          return;
        }
        if (!completed && !handedOff && !request.signal.aborted) emitSseEvent(controller, safeStreamError());
      } catch {
        if (!request.signal.aborted && !handedOff && !completed) emitSseEvent(controller, safeStreamError());
      } finally {
        try { reader.releaseLock(); } catch {}
        close();
      }
    },
    async cancel(reason) {
      await cancelQuietly(reader);
      cleanup?.();
    },
  });
  return withCors(request, new Response(stream, {
    status: 200,
    headers: upstreamResponseHeaders(response, true),
  }));
}

export function onRequestOptions({ request }) {
  return withCors(request, new Response(null, { status: 204 }));
}

export async function onRequest({ request, env = {}, fetchImpl = fetch, authAttemptImpl = recordTempAIAuthenticationAttempt, now = Date.now() }) {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return onRequestOptions({ request });
  const pathname = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  const webPasswordCheck = /\/(?:nishaichat|tempaichat)\/api\/web$/i.test(pathname);
  if (webPasswordCheck && method !== "POST") return apiJson(request, { ok: false, error: "Method not allowed." }, 405, { allow: "POST, OPTIONS" });
  if (!webPasswordCheck && !["GET", "POST"].includes(method)) return apiJson(request, { ok: false, error: "Method not allowed." }, 405, { allow: "GET, POST, OPTIONS" });

  const expectedToken = String(env.TEMPAICHAT_API_TOKEN || "");
  const tokenMatches = matchesBearerToken(suppliedBearerToken(request), expectedToken);
  const authNow = typeof now === "function" ? now() : Number(now) || Date.now();
  const trustedClientIp = verifySignedClientIp(request, env, authNow) || clientIp(request);
  const fallbackLock = getFallbackAuthLock(trustedClientIp, authNow, tokenMatches);
  if (fallbackLock.locked) {
    return rateLimitedResponse(request, fallbackLock.retryAfterSeconds, "Too many incorrect API passwords. Try again in one hour.", "TEMPAICHAT_AUTH_LOCKED");
  }

  let authAttempt;
  try {
    authAttempt = await authAttemptImpl({ request, env, valid: tokenMatches, fetchImpl, resolveVercelAIUrl, address: trustedClientIp });
  } catch {
    authAttempt = { ok: false, unavailable: true };
  }
  if (authAttempt?.ok !== true) {
    // The Bearer token is independently verified above. Keep authorized clients
    // working during an auth-store outage, and use isolate-local throttling for
    // bad tokens until the durable Vercel attempt store is available again.
    const fallbackAttempt = recordFallbackAuthAttempt(trustedClientIp, tokenMatches, authNow);
    if (fallbackAttempt.locked) {
      return rateLimitedResponse(request, fallbackAttempt.retryAfterSeconds, "Too many incorrect API passwords. Try again in one hour.", "TEMPAICHAT_AUTH_LOCKED");
    }
    if (!tokenMatches) return apiJson(request, { ok: false, error: "Unauthorized" }, 401);
  } else {
    if (authAttempt.locked) return rateLimitedResponse(request, authAttempt.retryAfterSeconds, "Too many incorrect API passwords. Try again in one hour.", "TEMPAICHAT_AUTH_LOCKED");
    if (!tokenMatches) return apiJson(request, { ok: false, error: "Unauthorized" }, 401);
    fallbackAuthBuckets.delete(fallbackAuthAddress(trustedClientIp));
    fallbackDistributedAuth = { failures: [], lockedUntil: 0 };
  }
  if (webPasswordCheck) return apiJson(request, { ok: true, purpose: "web-login" });
  if (method === "GET") {
    const vercelConfigured = Boolean(resolveVercelAIUrl(env));
    const vercelHealth = vercelConfigured
      ? await fetchVercelProviderHealth(env, fetchImpl)
      : { connected: false, providers: [], statuses: [] };
    const providerSummary = {
      configuredCount: vercelHealth.providers.length,
      eligibleCount: vercelHealth.statuses.filter(provider => provider.eligibleNow).length,
      configuredModelCount: vercelHealth.statuses.reduce((total, provider) => total + provider.models.length, 0),
    };
    return apiJson(request, {
      ok: true,
      configuredProviders: vercelHealth.providers,
      providersByRuntime: { vercel: vercelHealth.providers, pages: [] },
      providerSummary,
      providers: vercelHealth.statuses,
      quotaNote: "Only recent upstream rate-limit headers are shown; provider billing credits, exact free-tier balances, and unreported quotas are not exposed.",
      vercelConnected: vercelHealth.connected,
      vercelReferences: vercelConfigured ? 1 : 0,
    });
  }
  if (method !== "POST") {
    return apiJson(request, { ok: false, error: "Method not allowed" }, 405, { allow: "GET, POST, OPTIONS" });
  }
  if (!String(env?.DATABASE_CONNECTION_KEY || "").trim()) return unavailableResponse(request, 503);

  let body;
  try {
    const raw = await readLimitedBody(request, MAX_REQUEST_BYTES);
    body = JSON.parse(raw);
  } catch (error) {
    const tooLarge = error instanceof RangeError;
    return apiJson(request, {
      ok: false,
      error: tooLarge ? `AI chat request bodies are limited to ${formatByteLimit(MAX_REQUEST_BYTES)}. Reduce attachment or context sizes and try again.` : "Invalid Nish AI Chat request.",
    }, tooLarge ? 413 : 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return apiJson(request, { ok: false, error: "Invalid Nish AI Chat request." }, 400);
  }

  const ip = clientIp(request);
  if (body.action === "summarize") {
    const limit = checkRateLimit(summaryBuckets, ip, SUMMARY_REQUESTS_PER_MINUTE);
    if (limit.limited) return rateLimitedResponse(request, limit.retryAfterSeconds);
  } else {
    const limit = checkRateLimit(requestBuckets, ip, API_REQUESTS_PER_MINUTE);
    if (limit.limited) return rateLimitedResponse(request, limit.retryAfterSeconds);
  }

  const upstream = await fetchVercelAI({ request, env, body, fetchImpl });
  if (request.signal.aborted) return new Response(null, { status: 499 });
  const debugRelayFailure = body.debugProviderFailures === true;
  if (!upstream.response) return unavailableResponse(request, 502, debugRelayFailure
    ? { stage: "vercel_relay", reason: "no_response" }
    : null);

  const response = upstream.response;
  if (!response.ok) {
    const upstreamStatus = response.status;
    await cancelQuietly(response.body);
    upstream.cleanup?.();
    if (upstreamStatus === 400) {
      return apiJson(request, {
        ok: false,
        error: "Invalid Nish AI Chat request. Check messages, workspaceFiles, attachments, and tool continuation/results.",
        code: "AI_REQUEST_INVALID",
      }, 400);
    }
    if (upstreamStatus === 413) {
      return apiJson(request, {
        ok: false,
        error: "Nish AI Chat request body is too large. Reduce message, attachment, workspace, or tool continuation data and try again.",
        code: "AI_REQUEST_TOO_LARGE",
      }, 413);
    }
    return unavailableResponse(request, 502, debugRelayFailure
      ? { stage: "vercel_response", reason: "http_error", status: upstreamStatus }
      : null);
  }

  if (body.action === "summarize") {
    try {
      if (!String(response.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
        await cancelQuietly(response.body);
        upstream.cleanup();
        return unavailableResponse(request, 502, debugRelayFailure
          ? { stage: "vercel_response", reason: "unexpected_content_type" }
          : null);
      }
      const raw = await readResponseText(response);
      let payload;
      try { payload = JSON.parse(raw); } catch { payload = null; }
      if (!payload || typeof payload !== "object" || typeof payload.summary !== "string") {
        upstream.cleanup();
        return unavailableResponse(request, 502);
      }
      upstream.cleanup();
      return apiJson(request, { summary: payload.summary });
    } catch {
      upstream.cleanup();
      return unavailableResponse(request, 502);
    }
  }

  if (!String(response.headers.get("content-type") || "").toLowerCase().includes("text/event-stream")) {
    await cancelQuietly(response.body);
    upstream.cleanup();
    return unavailableResponse(request, 502, debugRelayFailure
      ? { stage: "vercel_response", reason: "unexpected_content_type" }
      : null);
  }
  return relayVercelStream({ request, response, cleanup: upstream.cleanup });
}
