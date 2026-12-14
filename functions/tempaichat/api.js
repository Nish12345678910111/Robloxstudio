import { createHash, timingSafeEqual } from "node:crypto";
import {
  createAIConversationSummary,
  createAIStreamResponse,
  configuredAIProviderNames,
  hasConfiguredAIProvider,
} from "../api/ai-chat.js";
import { clientIp, json, readLimitedBody } from "../_lib/http.js";

const DEFAULT_TEMPAICHAT_API_TOKEN = "Nish123456789101119009";
const DEFAULT_VERCEL_AI_URL = "https://nishcloudphone.vercel.app/api/ai-chat";
const VERCEL_AI_PATH = "/api/ai-chat";
const MAX_REQUEST_BYTES = 512_000;
const MAX_AUTH_TOKEN_LENGTH = 4_096;
const VERCEL_RESPONSE_HEADERS_TIMEOUT_MS = 20_000;
const VERCEL_HEALTH_TIMEOUT_MS = 8_000;
const VERCEL_CHAT_RESPONSE_TIMEOUT_MS = 285_000;
const VERCEL_SUMMARY_RESPONSE_TIMEOUT_MS = 270_000;
const REQUEST_WINDOW_MS = 60_000;
const API_REQUESTS_PER_MINUTE = 48;
const SUMMARY_REQUESTS_PER_MINUTE = 8;
const PRODUCTION_ORIGIN = "https://nishproductions.pages.dev";
const encoder = new TextEncoder();
const SAFE_PROVIDER_NAMES = new Set(["openrouter", "groq", "cerebras", "gemini", "openai", "deepseek", "bazaarlink"]);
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

function unavailableResponse(request, status = 503) {
  return apiJson(request, {
    ok: false,
    error: "Nish AI Chat is temporarily unavailable. Please try again.",
    code: "AI_PROVIDER_FAILURE",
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
  if (!endpoint) return {};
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

async function fetchVercelProviderHealth(env, fetchImpl) {
  const endpoint = resolveVercelAIUrl(env);
  const connectionKey = String(env?.DATABASE_CONNECTION_KEY || "").trim();
  if (!endpoint || !connectionKey) return { connected: false, providers: [] };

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
      return { connected: false, providers: [] };
    }
    const payload = JSON.parse(await readResponseText(response, 16_384));
    if (payload?.ok !== true || !Array.isArray(payload.configuredProviders)) {
      return { connected: false, providers: [] };
    }
    const providers = [...new Set(payload.configuredProviders
      .filter(name => typeof name === "string" && SAFE_PROVIDER_NAMES.has(name)))];
    return { connected: true, providers };
  } catch {
    return { connected: false, providers: [] };
  } finally {
    clearTimeout(timeout);
  }
}

function directChatResponse({ request, env, body, fetchImpl }) {
  return createAIStreamResponse({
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
    debugProviderFailures: body.debugProviderFailures === true,
    env,
    userId: "tempaichat-bearer-api",
    requestSignal: request.signal,
    fetchImpl,
  });
}

function directSummaryResponse({ request, env, body, fetchImpl }) {
  return createAIConversationSummary({
    previousSummary: body.previousSummary,
    messages: body.messages,
    env,
    requestSignal: request.signal,
    fetchImpl,
  });
}

async function directFallbackResponse({ request, env, body, fetchImpl }) {
  if (!hasConfiguredAIProvider(env)) return unavailableResponse(request, 503);
  try {
    const response = body.action === "summarize"
      ? await directSummaryResponse({ request, env, body, fetchImpl })
      : await directChatResponse({ request, env, body, fetchImpl });
    return withCors(request, response);
  } catch {
    return unavailableResponse(request, 502);
  }
}

function canUseDirectPagesProviderFallback(env) {
  return !resolveVercelAIUrl(env) && hasConfiguredAIProvider(env);
}

function shouldFallbackForStatus(status) {
  return ![400, 413, 415, 422].includes(status);
}

async function fallbackFromResponse({ request, env, body, fetchImpl, response, cleanup }) {
  const status = response.status;
  await cancelQuietly(response.body);
  cleanup?.();
  if (canUseDirectPagesProviderFallback(env) && shouldFallbackForStatus(status)) {
    return directFallbackResponse({ request, env, body, fetchImpl });
  }
  return unavailableResponse(request, status >= 400 && status <= 599 ? 502 : 503);
}

async function pipeDirectStream(controller, { request, env, body, fetchImpl }) {
  try {
    const response = await directChatResponse({ request, env, body, fetchImpl });
    if (response.status !== 200 || !response.body || !String(response.headers.get("content-type") || "").toLowerCase().includes("text/event-stream")) {
      await cancelQuietly(response.body);
      emitSseEvent(controller, safeStreamError());
      return;
    }
    const reader = response.body.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        controller.enqueue(value);
      }
    } finally { try { reader.releaseLock(); } catch {} }
  } catch {
    if (!request.signal.aborted) emitSseEvent(controller, safeStreamError());
  }
}

function relayVercelStream({ request, env, body, fetchImpl, response, cleanup }) {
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
        if (canUseDirectPagesProviderFallback(env)) {
          emitSseEvent(controller, { type: "reset", scope: "request" });
          await pipeDirectStream(controller, { request, env, body, fetchImpl });
        } else {
          emitSseEvent(controller, safeStreamError());
        }
        close();
        return;
      }

      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let handedOff = false;
      let completed = false;
      let fellBack = false;
      const processBlock = async (block, separator = "\n\n") => {
        const parsed = eventData(block);
        if (parsed.payload?.type === "error") {
          if (canUseDirectPagesProviderFallback(env) && !handedOff && !completed) {
            fellBack = true;
            await cancelQuietly(reader);
            emitSseEvent(controller, { type: "reset", scope: "request" });
            await pipeDirectStream(controller, { request, env, body, fetchImpl });
          } else {
            emitSseEvent(controller, safeStreamError());
          }
          return true;
        }
        if (parsed.payload?.type === "handoff") handedOff = true;
        if (parsed.payload?.type === "done" || parsed.data === "[DONE]") completed = true;
        if (parsed.payload) emitSseEvent(controller, parsed.payload);
        else if (parsed.data) controller.enqueue(encoder.encode(`${block}${separator}`));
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
            if (await processBlock(block, separator)) {
              close();
              return;
            }
          }
        }
        buffer += decoder.decode();
        if (buffer.trim() && !fellBack) {
          if (await processBlock(buffer, "\n\n")) {
            close();
            return;
          }
        }
        if (!completed && !handedOff && !fellBack && !request.signal.aborted) {
          if (canUseDirectPagesProviderFallback(env)) {
            emitSseEvent(controller, { type: "reset", scope: "request" });
            await pipeDirectStream(controller, { request, env, body, fetchImpl });
          } else {
            emitSseEvent(controller, safeStreamError());
          }
        }
      } catch {
        if (!request.signal.aborted && !handedOff && !completed && !fellBack) {
          if (canUseDirectPagesProviderFallback(env)) {
            emitSseEvent(controller, { type: "reset", scope: "request" });
            await pipeDirectStream(controller, { request, env, body, fetchImpl });
          } else {
            emitSseEvent(controller, safeStreamError());
          }
        }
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

export async function onRequest({ request, env = {}, fetchImpl = fetch }) {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return onRequestOptions({ request });

  const expectedToken = String(env.TEMPAICHAT_API_TOKEN || DEFAULT_TEMPAICHAT_API_TOKEN);
  if (!matchesBearerToken(suppliedBearerToken(request), expectedToken)) {
    return apiJson(request, { ok: false, error: "Unauthorized" }, 401);
  }
  if (method === "GET") {
    const vercelConfigured = Boolean(resolveVercelAIUrl(env));
    const vercelHealth = vercelConfigured
      ? await fetchVercelProviderHealth(env, fetchImpl)
      : { connected: false, providers: [] };
    const pagesProviders = configuredAIProviderNames(env);
    const configuredProviders = [...new Set([...vercelHealth.providers, ...pagesProviders])];
    return apiJson(request, {
      ok: true,
      configuredProviders,
      providersByRuntime: { vercel: vercelHealth.providers, pages: pagesProviders },
      vercelConnected: vercelHealth.connected,
      vercelReferences: vercelConfigured ? 1 : 0,
    });
  }
  if (method !== "POST") {
    return apiJson(request, { ok: false, error: "Method not allowed" }, 405, { allow: "GET, POST, OPTIONS" });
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
  } else {
    const limit = checkRateLimit(requestBuckets, ip, API_REQUESTS_PER_MINUTE);
    if (limit.limited) return rateLimitedResponse(request, limit.retryAfterSeconds);
  }

  const upstream = await fetchVercelAI({ request, env, body, fetchImpl });
  if (request.signal.aborted) return new Response(null, { status: 499 });
  if (!upstream.response) {
    return canUseDirectPagesProviderFallback(env)
      ? directFallbackResponse({ request, env, body, fetchImpl })
      : unavailableResponse(request, 502);
  }
  const response = upstream.response;
  if (!response.ok) return fallbackFromResponse({ request, env, body, fetchImpl, response, cleanup: upstream.cleanup });

  if (body.action === "summarize") {
    try {
      if (!String(response.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
        await cancelQuietly(response.body);
        upstream.cleanup();
        return canUseDirectPagesProviderFallback(env)
          ? directFallbackResponse({ request, env, body, fetchImpl })
          : unavailableResponse(request, 502);
      }
      const raw = await readResponseText(response);
      let payload;
      try { payload = JSON.parse(raw); } catch { payload = null; }
      if (!payload || typeof payload !== "object" || typeof payload.summary !== "string") {
        upstream.cleanup();
        return canUseDirectPagesProviderFallback(env)
          ? directFallbackResponse({ request, env, body, fetchImpl })
          : unavailableResponse(request, 502);
      }
      upstream.cleanup();
      return apiJson(request, { summary: payload.summary });
    } catch {
      upstream.cleanup();
      return canUseDirectPagesProviderFallback(env)
        ? directFallbackResponse({ request, env, body, fetchImpl })
        : unavailableResponse(request, 502);
    }
  }

  if (!String(response.headers.get("content-type") || "").toLowerCase().includes("text/event-stream")) {
    await cancelQuietly(response.body);
    upstream.cleanup();
    return canUseDirectPagesProviderFallback(env)
      ? directFallbackResponse({ request, env, body, fetchImpl })
      : unavailableResponse(request, 502);
  }
  return relayVercelStream({ request, env, body, fetchImpl, response, cleanup: upstream.cleanup });
}
