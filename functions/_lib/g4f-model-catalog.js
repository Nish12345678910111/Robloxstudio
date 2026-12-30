const G4F_MODEL_CACHE_TTL_MS = 5 * 60_000;
const G4F_MODEL_STALE_TTL_MS = 30 * 60_000;
const G4F_MODEL_CATALOG_TIMEOUT_MS = 1_800;
const G4F_MODEL_CATALOG_MAX_BYTES = 64_000;
const G4F_MODEL_ID_RE = /^[A-Za-z0-9@._/:+-]{1,160}$/;
const NON_CHAT_MODEL_RE = /(?:embedding|rerank|moderation|image[-_ ]?(?:generation|edit)|text[-_ ]?to[-_ ]?speech|transcri(?:be|ption)|audio[-_ ]?(?:input|output)|speech[-_ ]?to[-_ ]?text)/i;
const LOW_USAGE_MODEL_RE = /(?:^|[/:._-])(?:mini|flash|lite|nano|small|instant|haiku)(?:$|[/:._-])/i;
const modelCache = new Map();

function safeModelId(value) {
  const model = typeof value === "string" ? value.trim() : "";
  return model && G4F_MODEL_ID_RE.test(model) && !NON_CHAT_MODEL_RE.test(model) ? model : "";
}

function uniqueModels(values) {
  const result = [];
  const seen = new Set();
  for (const value of values) {
    const model = typeof value === "string" ? safeModelId(value) : safeModelId(value?.id || value?.name);
    if (!model || seen.has(model)) continue;
    seen.add(model);
    result.push(model);
    if (result.length >= 64) break;
  }
  return result;
}

export function parseG4FModelCatalog(payload) {
  if (Array.isArray(payload)) return uniqueModels(payload);
  if (!payload || typeof payload !== "object") return [];
  if (Array.isArray(payload.data)) return uniqueModels(payload.data);
  if (Array.isArray(payload.models)) return uniqueModels(payload.models);
  if (Array.isArray(payload.items)) return uniqueModels(payload.items);
  return [];
}

async function readBoundedJson(response, signal) {
  if (!response?.body) return {};
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      if (signal?.aborted) throw signal.reason || new Error("Model catalog request was cancelled.");
      const { value, done } = await reader.read();
      if (done) break;
      total += value?.byteLength || 0;
      if (total > G4F_MODEL_CATALOG_MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("Model catalog response is too large.");
      }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { return {}; }
}

function fixedCatalogUrl(value) {
  try {
    const url = new URL(String(value || ""));
    const supportedPath = /^\/api\/(?:auto|groq|ollama|pollinations|nvidia|gemini)\/models$/.test(url.pathname)
      || url.pathname === "/v1/models";
    if (url.protocol !== "https:" || url.hostname !== "g4f.space" || url.port || url.username || url.password
        || url.search || url.hash || !supportedPath) return "";
    return url.toString();
  } catch { return ""; }
}

/**
 * Discover chat model IDs from fixed G4F routes. The /api catalogs are keyless;
 * the hosted /v1 catalog uses the configured server-side key and is filtered to
 * low-usage name markers. Catalogs are short-lived and bounded; fixed fallbacks
 * keep a route usable when its model-list endpoint is unavailable.
 */
export async function getG4FModelCandidates({
  provider,
  fetchImpl = fetch,
  signal,
  now = Date.now,
  randomImpl = Math.random,
} = {}) {
  const fallbackModels = uniqueModels(Array.isArray(provider?.fallbackModels) ? provider.fallbackModels : [provider?.model]);
  const catalogUrl = fixedCatalogUrl(provider?.modelCatalogUrl);
  if (!catalogUrl) return fallbackModels;
  const time = Number(typeof now === "function" ? now() : now);
  const cached = modelCache.get(catalogUrl);
  if (cached && cached.expiresAt > time) return chooseModels(cached.models.length ? cached.models : fallbackModels, provider?.maxCatalogModels, randomImpl);

  const controller = new AbortController();
  const abortFromRequest = () => controller.abort(signal?.reason || new Error("Model catalog request was cancelled."));
  if (signal?.aborted) abortFromRequest();
  else signal?.addEventListener("abort", abortFromRequest, { once: true });
  const timeout = setTimeout(() => controller.abort(new Error("Model catalog request timed out.")), G4F_MODEL_CATALOG_TIMEOUT_MS);
  let models = [];
  try {
    const headers = { accept: "application/json" };
    const apiKey = String(provider?.apiKey || "").trim();
    if (new URL(catalogUrl).pathname === "/v1/models" && apiKey) headers.authorization = `Bearer ${apiKey}`;
    const response = await fetchImpl(catalogUrl, {
      method: "GET",
      headers,
      redirect: "error",
      cache: "no-store",
      signal: controller.signal,
    });
    if (response?.ok) {
      models = parseG4FModelCatalog(await readBoundedJson(response, controller.signal));
      if (provider?.modelCatalogPolicy === "low_usage") models = models.filter(model => LOW_USAGE_MODEL_RE.test(model));
    } else await response?.body?.cancel?.().catch?.(() => {});
  } catch {
    // Provider discovery is best-effort. Never expose a remote diagnostic or
    // stop fallback to another provider just because its catalog is down.
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abortFromRequest);
  }

  const selected = models.length ? models : fallbackModels;
  const cacheFor = models.length ? G4F_MODEL_CACHE_TTL_MS : 30_000;
  modelCache.set(catalogUrl, { models, expiresAt: time + cacheFor, staleUntil: time + G4F_MODEL_STALE_TTL_MS });
  if (modelCache.size > 16) {
    for (const [key, item] of modelCache) if (item.staleUntil <= time || modelCache.size > 16) modelCache.delete(key);
  }
  // If a refresh fails, retain a previously discovered catalog briefly.
  if (!models.length && cached?.models?.length && cached.staleUntil > time) {
    modelCache.set(catalogUrl, { ...cached, expiresAt: time + 30_000 });
    return chooseModels(cached.models, provider?.maxCatalogModels, randomImpl);
  }
  return chooseModels(selected, provider?.maxCatalogModels, randomImpl);
}

function chooseModels(models, maximum, randomImpl) {
  const values = uniqueModels(models);
  if (values.length < 2) return values;
  let sample = 0;
  try { sample = Number(typeof randomImpl === "function" ? randomImpl() : 0); } catch {}
  if (!Number.isFinite(sample)) sample = 0;
  const start = Math.min(values.length - 1, Math.max(0, Math.floor(sample * values.length)));
  const rotated = [...values.slice(start), ...values.slice(0, start)];
  const limit = Number.isSafeInteger(Number(maximum)) ? Math.max(1, Math.min(8, Number(maximum))) : 3;
  return rotated.slice(0, limit);
}

export function clearG4FModelCatalogCacheForTests() {
  modelCache.clear();
}
