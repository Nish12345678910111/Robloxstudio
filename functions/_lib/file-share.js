import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { Buffer } from "node:buffer";
import { getUserOrThrow } from "./auth.js";
import { consumeDatabaseRateLimits } from "./db.js";
import { clientIp, cookieValue, json, readLimitedBody, sameOrigin } from "./http.js";
import { hashPassword, verifyPassword } from "./passwords.js";
import {
  FILE_SHARE_MAX_FILE_BYTES,
  FILE_SHARE_SHARE_TTL_MS,
  FILE_SHARE_UPLOAD_CHUNK_BYTES,
  FILE_SHARE_UPLOAD_SESSION_TTL_MS,
} from "./file-limits.js";
import { fileShareRepository } from "./file-share-db.js";

export { FILE_SHARE_MAX_FILE_BYTES, FILE_SHARE_SHARE_TTL_MS, FILE_SHARE_UPLOAD_CHUNK_BYTES };

export const FILE_SHARE_ID_RE = /^[A-Za-z0-9_-]{24}$/;
export const FILE_SHARE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const FILE_SHARE_UNLOCK_LIMIT = 10;
export const FILE_SHARE_UNLOCK_WINDOW_MS = 10 * 60 * 1_000;
const FILE_SHARE_JSON_MAX_BYTES = 16 * 1024;
const FILE_SHARE_MIN_PASSWORD_CHARS = 8;
const FILE_SHARE_MAX_PASSWORD_CHARS = 256;
const FILE_SHARE_DOWNLOAD_COOKIE = "__Secure-ncp_file_share_access";
const FILE_SHARE_DOWNLOAD_COOKIE_TTL_SECONDS = 15 * 60;
const FILE_SHARE_FOLDER_WAIT_MS = 20_000;
const FILE_SHARE_PROVIDER_TIMEOUT_MS = 25_000;
// A download is one Vercel API invocation per provider chunk. Leave enough
// room for auth, database, and response work under the route's 60-second cap.
const FILE_SHARE_PROVIDER_DOWNLOAD_BUDGET_MS = 40_000;
const BUZZHEAVIER_API_BASE = "https://buzzheavier.com/api";
const BUZZHEAVIER_UPLOAD_BASE = "https://w.buzzheavier.com";
const BUZZHEAVIER_DOWNLOAD_BASE = "https://buzzheavier.com";
const GOFILE_API_BASE = "https://api.gofile.io";
const GOFILE_UPLOAD_BASE = "https://upload.gofile.io";
const FILE_SHARE_API_KEY_MAX_BYTES = 8_192;
const FILE_SHARE_API_KEY_ALIAS_MAX_CHARS = 64;

function providerForApiKeyAlias(alias) {
  if (/^buzzheavier(?:[._-]?[a-z0-9]+(?:[._-][a-z0-9]+)*)?$/i.test(alias)) return "buzzheavier";
  if (/^gofile(?:\.io)?(?:[._-]?[a-z0-9]+(?:[._-][a-z0-9]+)*)?$/i.test(alias)) return "gofile";
  return "";
}

export function parseFileShareApiKeys(value) {
  const raw = typeof value === "string" ? value : String(value?.FILE_SHARE_API_KEYS || "");
  if (!raw) return [];
  const entries = [];
  const seen = new Set();
  for (const assignment of raw.split(",")) {
    const equals = assignment.indexOf("=");
    if (equals < 1) continue;
    const key = assignment.slice(0, equals).trim().toLowerCase();
    const token = assignment.slice(equals + 1).trim();
    const provider = key.length <= FILE_SHARE_API_KEY_ALIAS_MAX_CHARS ? providerForApiKeyAlias(key) : "";
    if (!provider || seen.has(key) || token.length < 8 || Buffer.byteLength(token, "utf8") > FILE_SHARE_API_KEY_MAX_BYTES
      || /[\r\n\u0000]/.test(token)) continue;
    seen.add(key);
    entries.push({ key, provider, token });
  }
  return entries;
}

export function getFileShareConfiguredServers(env) {
  return parseFileShareApiKeys(env).map(({ key, provider }, index) => ({
    key,
    provider,
    label: `Server ${index + 1}`,
  }));
}


class FileShareFault extends Error {
  constructor(message, status = 503, code = "FILE_SHARE_UNAVAILABLE") {
    super(message);
    this.name = "FileShareFault";
    this.status = status;
    this.code = code;
  }
}

class ProviderFault extends Error {
  constructor(provider, capability = false, category = "") {
    super("Provider request failed.");
    this.name = "ProviderFault";
    this.provider = provider;
    this.capability = capability;
    this.category = category;
  }
}

function fault(message, status, code) {
  return new FileShareFault(message, status, code);
}

function apiErrorResponse(error) {
  if (error instanceof FileShareFault) return json({ ok: false, error: error.message, code: error.code }, error.status);
  if (error instanceof ProviderFault) {
    if (error.category === "timeout") {
      return json({ ok: false, error: "The selected storage server did not respond in time. Please try again shortly.", code: "FILE_SHARE_PROVIDER_TIMEOUT" }, 504);
    }
    if (error.category === "quota") {
      return json({ ok: false, error: "The selected storage account has reached its provider storage or file-count limit. Choose another configured server or free space in that account.", code: "FILE_SHARE_PROVIDER_QUOTA" }, 502);
    }
    if (error.category === "rate-limit") {
      return json({ ok: false, error: "The selected storage server is temporarily rate-limiting requests. Wait a moment, then retry.", code: "FILE_SHARE_PROVIDER_RATE_LIMITED" }, 503);
    }
    const message = error.capability
      ? "This storage server is not configured for direct downloads. Choose another server or ask the site owner to review its storage settings."
      : "The selected storage server could not complete that action. Choose another server or ask the site owner to review its storage settings.";
    return json({ ok: false, error: message, code: error.capability ? "FILE_SHARE_PROVIDER_CAPABILITY" : "FILE_SHARE_PROVIDER_UNAVAILABLE" }, 502);
  }
  return json({ ok: false, error: "File Share is temporarily unavailable. Please try again shortly.", code: "FILE_SHARE_UNAVAILABLE" }, 503);
}

function parseJson(value) {
  if (value && typeof value === "object") return value;
  try { return JSON.parse(String(value || "")); } catch { return null; }
}

function parseManifest(value) {
  const manifest = parseJson(value);
  return Array.isArray(manifest) ? manifest : [];
}

function safeProviderId(value) {
  const id = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new ProviderFault("unknown");
  return id;
}

function safeUsername(value) {
  const username = String(value || "").trim().normalize("NFC");
  const safe = username.replace(/[^A-Za-z0-9._-]/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 64);
  if (!safe) throw fault("Your account needs a valid username before it can use File Share.", 400, "FILE_SHARE_USERNAME_INVALID");
  return safe;
}

function validFileName(value) {
  const name = String(value || "").normalize("NFC").trim();
  const byteLength = Buffer.byteLength(name, "utf8");
  if (!name || byteLength > 255 || /[\u0000-\u001f\u007f/\\]/.test(name) || name === "." || name === "..") return "";
  return name;
}

function validContentType(value) {
  const type = String(value || "application/octet-stream").trim().toLowerCase();
  if (type.length > 127 || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(type)) return "";
  return type;
}

function providerCredential(provider, providerKey, env) {
  const key = String(providerKey || "").trim().toLowerCase();
  const entry = parseFileShareApiKeys(env).find(candidate => candidate.key === key && candidate.provider === provider);
  if (!entry) throw fault("This storage key is not configured in FILE_SHARE_API_KEYS.", 503, "FILE_SHARE_PROVIDER_NOT_CONFIGURED");
  return entry.token;
}

function providerErrorCode(payload) {
  return [payload?.status, payload?.error, payload?.code]
    .filter(value => value !== undefined && value !== null)
    .map(String)
    .join(" ");
}

function isProviderRateLimited(payload, response) {
  return response?.status === 429 || /error-rate.?limit|rate.?limit/i.test(providerErrorCode(payload));
}

function providerFaultForResponse(provider, payload, response) {
  const errorCode = providerErrorCode(payload);
  if (provider === "gofile" && /not.?premium|premium|direct.?link/i.test(errorCode)) return new ProviderFault(provider, true);
  if (provider === "gofile" && /error-limits|quota|storage.?limit|content.?count/i.test(errorCode)) return new ProviderFault(provider, false, "quota");
  if (provider === "gofile" && isProviderRateLimited(payload, response)) return new ProviderFault(provider, false, "rate-limit");
  return new ProviderFault(provider);
}

function providerRetryDelay(response, attempt) {
  const retryAfter = String(response?.headers?.get("retry-after") || "").trim();
  let requestedDelay = Number.NaN;
  if (/^\d+(?:\.\d+)?$/.test(retryAfter)) requestedDelay = Number(retryAfter) * 1_000;
  else if (retryAfter) {
    const retryAt = Date.parse(retryAfter);
    if (Number.isFinite(retryAt)) requestedDelay = retryAt - Date.now();
  }
  if (Number.isFinite(requestedDelay)) return Math.max(100, Math.min(1_500, requestedDelay));
  return [250, 500][Math.min(attempt, 1)];
}

function isProviderEnvelopeError(payload, response) {
  if (!response.ok) return true;
  if (payload?.status && String(payload.status).toLowerCase() !== "ok") return true;
  const code = Number(payload?.code);
  if (Number.isFinite(code) && code >= 400) return true;
  return Boolean(payload?.error);
}

async function readResponseJson(response) {
  const text = await response.text().catch(() => "");
  if (!text) return {};
  return parseJson(text) || {};
}

function providerRequestSignal(timeoutMs, parentSignal = null) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return parentSignal ? AbortSignal.any([parentSignal, timeoutSignal]) : timeoutSignal;
}

function providerRequestTimedOut(error, signal) {
  return Boolean(signal?.aborted || error?.name === "TimeoutError" || error?.name === "AbortError");
}

async function providerJson(fetchImpl, provider, url, {
  method = "GET", token, body, headers = {}, allowNotFound = false, retryRateLimit = false,
  sleepImpl = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  timeoutMs = FILE_SHARE_PROVIDER_TIMEOUT_MS, signal: parentSignal,
} = {}) {
  let attempt = 0;
  while (true) {
    let response;
    const requestSignal = providerRequestSignal(timeoutMs, parentSignal);
    try {
      const requestHeaders = new Headers({ accept: "application/json", ...headers });
      if (token) requestHeaders.set("authorization", `Bearer ${token}`);
      let requestBody = body;
      if (body && typeof body === "object" && !(body instanceof ArrayBuffer) && !ArrayBuffer.isView(body)
        && !(typeof FormData !== "undefined" && body instanceof FormData)) {
        requestHeaders.set("content-type", "application/json");
        requestBody = JSON.stringify(body);
      }
      response = await fetchImpl(url, {
        method,
        headers: requestHeaders,
        ...(requestBody !== undefined ? { body: requestBody } : {}),
        redirect: "manual",
        signal: requestSignal,
      });
    } catch {
      throw requestSignal.aborted ? new ProviderFault(provider, false, "timeout") : new ProviderFault(provider);
    }
    const payload = await readResponseJson(response);
    if (requestSignal.aborted) throw new ProviderFault(provider, false, "timeout");
    if (!isProviderEnvelopeError(payload, response)) return payload?.data ?? payload?.result ?? payload;

    const errorCode = providerErrorCode(payload);
    if (allowNotFound && (response.status === 404 || /not.?found|does.?not.?exist/i.test(errorCode))) return { notFound: true };
    if (retryRateLimit && attempt < 1 && isProviderRateLimited(payload, response)) {
      await sleepImpl(providerRetryDelay(response, attempt));
      attempt++;
      continue;
    }
    throw providerFaultForResponse(provider, payload, response);
  }
}

function idFromProviderData(data, { folder = false } = {}) {
  const candidates = folder
    ? [data?.folderId, data?.id, data?.folder?.id, data?.contentId]
    : [data?.fileId, data?.id, data?.contentId, data?.file?.id, data?.file?.fileId,
      data?.files?.[0]?.id, data?.files?.[0]?.fileId, data?.filesUploaded?.[0]?.id,
      data?.filesUploaded?.[0]?.fileId, data?.uploadedFiles?.[0]?.id];
  for (const value of candidates) {
    if (typeof value === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(value)) return value;
  }
  return "";
}

function normalizeGoFileUploadBase(value) {
  let candidate = String(value || "").trim();
  if (!candidate) return "";
  if (/^[A-Za-z0-9-]+$/.test(candidate)) candidate = `https://${candidate}.gofile.io`;
  else if (/^[A-Za-z0-9.-]+$/.test(candidate)) candidate = `https://${candidate}`;
  let url;
  try { url = new URL(candidate); } catch { return ""; }
  if (url.protocol !== "https:" || url.username || url.password || url.port
    || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*gofile\.io$/i.test(url.hostname)
    || url.search || url.hash) return "";
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

function resolveGoFileUploadBase(env) {
  const override = env?.GOFILE_UPLOAD_BASE_URL || env?.GOFILE_UPLOAD_HOST;
  if (!override) return GOFILE_UPLOAD_BASE;
  const configured = normalizeGoFileUploadBase(override);
  if (!configured) throw new ProviderFault("gofile");
  return configured.replace(/\/uploadfile$/i, "");
}

function goFileDirectLinkDetails(value, depth = 0) {
  if (depth > 7 || value == null) return { url: "", id: "" };
  if (Array.isArray(value)) {
    for (const item of value) {
      const result = goFileDirectLinkDetails(item, depth + 1);
      if (result.url) return result;
    }
    return { url: "", id: "" };
  }
  if (typeof value !== "object") return { url: "", id: "" };
  let url = "", id = "";
  for (const [key, item] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[^a-z]/g, "");
    if (typeof item === "string" && ["directlink", "directurl", "downloadlink", "downloadurl", "link", "url"].includes(normalized)) {
      try {
        const parsed = new URL(item);
        if (parsed.protocol === "https:" && /(^|\.)gofile\.io$/i.test(parsed.hostname) && !parsed.username && !parsed.password) url = item;
      } catch {}
    }
    if (typeof item === "string" && ["directlinkid", "id"].includes(normalized) && /^[A-Za-z0-9_-]{1,160}$/.test(item)) id ||= item;
  }
  if (url) return { url, id };
  for (const item of Object.values(value)) {
    const result = goFileDirectLinkDetails(item, depth + 1);
    if (result.url) return { url: result.url, id: result.id || id };
  }
  return { url: "", id };
}

function fileLinkEncryptionKey(env) {
  const value = String(env?.FILE_SHARE_LINK_ENCRYPTION_KEY || env?.SESSION_SECRET || env?.DATABASE_CONNECTION_KEY || "");
  if (Buffer.byteLength(value, "utf8") < 32 || !value.trim()) throw fault("File Share signing is not configured. Check SESSION_SECRET or DATABASE_CONNECTION_KEY in Vercel.", 503, "FILE_SHARE_SIGNING_NOT_CONFIGURED");
  return createHash("sha256").update("ncp-file-share-provider-link-v1\0", "utf8").update(value, "utf8").digest();
}

export function encryptFileShareProviderUrl(value, env, randomBytesImpl = randomBytes) {
  const url = String(value || "");
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !/(^|\.)gofile\.io$/i.test(parsed.hostname) || parsed.username || parsed.password) {
    throw new ProviderFault("gofile");
  }
  const iv = randomBytesImpl(12);
  const cipher = createCipheriv("aes-256-gcm", fileLinkEncryptionKey(env), iv);
  const encrypted = Buffer.concat([cipher.update(url, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}

function decryptFileShareProviderUrl(value, env) {
  const [version, ivText, tagText, cipherText] = String(value || "").split(".");
  if (version !== "v1" || !ivText || !tagText || !cipherText) throw new ProviderFault("gofile");
  try {
    const iv = Buffer.from(ivText, "base64url");
    const tag = Buffer.from(tagText, "base64url");
    const encrypted = Buffer.from(cipherText, "base64url");
    if (iv.length !== 12 || tag.length !== 16 || encrypted.length > 8_192) throw new Error("Invalid link metadata.");
    const decipher = createDecipheriv("aes-256-gcm", fileLinkEncryptionKey(env), iv);
    decipher.setAuthTag(tag);
    const url = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !/(^|\.)gofile\.io$/i.test(parsed.hostname) || parsed.username || parsed.password) throw new Error("Invalid provider URL.");
    return parsed;
  } catch { throw new ProviderFault("gofile"); }
}

function signingSecret(env, purpose) {
  const value = String(env?.SESSION_SECRET || env?.DATABASE_CONNECTION_KEY || "");
  if (Buffer.byteLength(value, "utf8") < 32 || !value.trim()) return null;
  return createHmac("sha256", value).update(`ncp-file-share-${purpose}-v1`, "utf8").digest();
}

function makeShareAccessToken(shareId, env, now) {
  const key = signingSecret(env, "access");
  if (!key) throw fault("File Share access signing is not configured.", 503, "FILE_SHARE_SIGNING_NOT_CONFIGURED");
  const payload = Buffer.from(JSON.stringify({ s: shareId, e: Number(now) + FILE_SHARE_DOWNLOAD_COOKIE_TTL_SECONDS * 1_000, n: randomBytes(12).toString("base64url") }), "utf8").toString("base64url");
  const signature = createHmac("sha256", key).update(payload, "utf8").digest("base64url");
  return `${payload}.${signature}`;
}

function shareAccessCookieValid(request, shareId, env, now) {
  const token = String(cookieValue(request, FILE_SHARE_DOWNLOAD_COOKIE) || "");
  if (token.length > 1_024) return false;
  const separator = token.indexOf(".");
  if (separator < 1 || separator !== token.lastIndexOf(".")) return false;
  const payload = token.slice(0, separator);
  const supplied = Buffer.from(token.slice(separator + 1), "base64url");
  const key = signingSecret(env, "access");
  if (!key || supplied.length !== 32) return false;
  const expected = createHmac("sha256", key).update(payload, "utf8").digest();
  if (!timingSafeEqual(expected, supplied)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return data.s === shareId && Number.isFinite(Number(data.e)) && Number(data.e) > Number(now)
      && typeof data.n === "string" && /^[A-Za-z0-9_-]{16}$/.test(data.n);
  } catch { return false; }
}

function safeFilenameHeader(value, disposition = "attachment") {
  const filename = validFileName(value) || "shared-file";
  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  const fallback = filename.replace(/[^\x20-\x7e]/g, "_").replace(/[\\";]/g, "_").slice(0, 120) || "shared-file";
  const safeDisposition = disposition === "inline" ? "inline" : "attachment";
  return `${safeDisposition}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function providerFileShareData(record) {
  return {
    id: String(record.id),
    provider: String(record.provider),
    providerKey: String(record.provider_key || ""),
    filename: String(record.filename),
    size: Number(record.byte_size),
    contentType: String(record.content_type || "application/octet-stream"),
    createdAt: record.created_at,
    status: String(record.status || "ready"),
    shares: parseManifest(record.shares).map(share => ({
      id: String(share.id),
      createdAt: share.created_at,
      expiresAt: share.expires_at,
      revokedAt: share.revoked_at || null,
      requiresPassword: Boolean(share.requires_password),
    })),
  };
}

function safeTime(value, fallback) {
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isFinite(time) ? time : fallback;
}

function safeShareRecord(record, now) {
  if (!record || record.revoked_at || record.file_status !== "ready") return { error: "not-found" };
  if (safeTime(record.share_expires_at, 0) <= Number(now)) return { error: "expired" };
  return { record };
}

async function readRequestBytes(request, maximumBytes) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maximumBytes) throw new RangeError("Chunk too large.");
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const buffers = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        throw new RangeError("Chunk too large.");
      }
      buffers.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const buffer of buffers) { result.set(buffer, offset); offset += buffer.byteLength; }
  return result;
}

async function readLimitedProviderBytes(response, maximumBytes) {
  if (!response?.ok || !response.body) throw new ProviderFault("unknown");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maximumBytes) throw new ProviderFault("unknown");
  const reader = response.body.getReader();
  const buffers = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        throw new ProviderFault("unknown");
      }
      buffers.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const buffer of buffers) { bytes.set(buffer, offset); offset += buffer.byteLength; }
  return bytes;
}

function allowedProviderHost(hostname, base) {
  const host = String(hostname || "").toLowerCase();
  const domain = String(base || "").toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

async function fetchProviderDownloadResponse(fetchImpl, url, options = {}, timeoutMs = FILE_SHARE_PROVIDER_TIMEOUT_MS) {
  const parentSignal = options.signal;
  let retries = 0;
  while (true) {
    if (parentSignal?.aborted) throw parentSignal.reason || new Error("Provider download deadline exceeded.");
    let response;
    try {
      response = await fetchImpl(url, {
        ...options,
        redirect: "manual",
        signal: providerRequestSignal(timeoutMs, parentSignal),
      });
    } catch (error) {
      if (parentSignal?.aborted || retries >= 1) throw error;
      retries++;
      await new Promise(resolve => setTimeout(resolve, 100));
      continue;
    }
    if ([429, 500, 502, 503, 504].includes(response.status) && retries < 1 && !parentSignal?.aborted) {
      try { await response.body?.cancel(); } catch {}
      retries++;
      await new Promise(resolve => setTimeout(resolve, 100));
      continue;
    }
    return response;
  }
}

async function safeProviderFetch(fetchImpl, initialUrl, baseDomain, options = {}) {
  const { timeoutMs = FILE_SHARE_PROVIDER_TIMEOUT_MS, ...requestOptions } = options;
  let url;
  try { url = new URL(initialUrl); } catch { throw new ProviderFault("unknown"); }
  let redirects = 0;
  while (redirects <= 5) {
    if (url.protocol !== "https:" || url.username || url.password || url.port || !allowedProviderHost(url.hostname, baseDomain)) {
      throw new ProviderFault("unknown");
    }
    let response;
    try { response = await fetchProviderDownloadResponse(fetchImpl, url, requestOptions, timeoutMs); }
    catch {
      if (requestOptions.signal?.aborted) {
        const provider = baseDomain === "gofile.io" ? "gofile" : baseDomain === "buzzheavier.com" ? "buzzheavier" : "unknown";
        throw new ProviderFault(provider, false, "timeout");
      }
      throw new ProviderFault("unknown");
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirects >= 5) throw new ProviderFault("unknown");
      try { url = new URL(location, url); } catch { throw new ProviderFault("unknown"); }
      redirects++;
      continue;
    }
    return response;
  }
  throw new ProviderFault("unknown");
}

function providerChunkName(uploadId, index) {
  return `nish-${uploadId}-chunk-${String(index).padStart(2, "0")}.bin`;
}

export function createFileShareStorage({
  repository = fileShareRepository,
  fetchImpl = globalThis.fetch,
  sleepImpl = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  providerDownloadBudgetMs = FILE_SHARE_PROVIDER_DOWNLOAD_BUDGET_MS,
  downloadBudgetSignalImpl = milliseconds => AbortSignal.timeout(milliseconds),
} = {}) {
  async function createBuzzHeavierFolder(username, providerKey, env) {
    const token = providerCredential("buzzheavier", providerKey, env);
    const root = await providerJson(fetchImpl, "buzzheavier", `${BUZZHEAVIER_API_BASE}/fs`, { token });
    const rootId = safeProviderId(root?.id || root?.rootId || root?.folderId);
    const created = await providerJson(fetchImpl, "buzzheavier", `${BUZZHEAVIER_API_BASE}/fs/${encodeURIComponent(rootId)}`, {
      method: "POST",
      token,
      body: { name: username },
    });
    return safeProviderId(created?.id || created?.folderId);
  }

  async function createGoFileFolder(username, providerKey, env) {
    const token = providerCredential("gofile", providerKey, env);
    const account = await providerJson(fetchImpl, "gofile", `${GOFILE_API_BASE}/accounts/getid`, { token, retryRateLimit: true, sleepImpl });
    const accountId = safeProviderId(account?.id || account?.accountId);
    const details = await providerJson(fetchImpl, "gofile", `${GOFILE_API_BASE}/accounts/${encodeURIComponent(accountId)}`, { token, retryRateLimit: true, sleepImpl });
    const rootFolder = safeProviderId(details?.rootFolder || details?.rootFolderId || account?.rootFolder || accountId);
    const folder = await providerJson(fetchImpl, "gofile", `${GOFILE_API_BASE}/contents/createFolder`, {
      method: "POST",
      token,
      body: { parentFolderId: rootFolder, folderName: username, public: false },
      retryRateLimit: true,
      sleepImpl,
    });
    return safeProviderId(folder?.id || folder?.folderId || folder?.contentId);
  }

  async function ensureProviderFolder(user, provider, providerKey, env) {
    const username = safeUsername(user.username);
    return repository.ensureProviderFolder({
      ownerId: String(user.id),
      provider,
      providerKey,
      username,
      createRemoteFolder: () => provider === "buzzheavier"
        ? createBuzzHeavierFolder(username, providerKey, env)
        : createGoFileFolder(username, providerKey, env),
    }, env);
  }

  async function buzzUpload(folderId, objectName, bytes, providerKey, env) {
    const token = providerCredential("buzzheavier", providerKey, env);
    const folder = safeProviderId(folderId);
    const url = `${BUZZHEAVIER_UPLOAD_BASE}/${encodeURIComponent(folder)}/${encodeURIComponent(objectName)}`;
    const data = await providerJson(fetchImpl, "buzzheavier", url, {
      method: "PUT",
      token,
      headers: { "content-type": "application/octet-stream" },
      body: bytes,
    });
    return { providerId: safeProviderId(idFromProviderData(data) || data?.id), objectName };
  }

  async function goFileContentDownloadUrl(providerId, providerKey, env, signal) {
    const token = providerCredential("gofile", providerKey, env);
    const metadata = await providerJson(fetchImpl, "gofile", `${GOFILE_API_BASE}/contents/${encodeURIComponent(safeProviderId(providerId))}?page=1&pageSize=1`, {
      token,
      retryRateLimit: true,
      sleepImpl,
      signal,
    });
    return goFileDirectLinkDetails(metadata).url;
  }

  async function goFileUpload(folderId, objectName, bytes, providerKey, env) {
    const token = providerCredential("gofile", providerKey, env);
    const folder = safeProviderId(folderId);
    const base = resolveGoFileUploadBase(env);
    let form;
    try {
      form = new FormData();
      form.append("file", new Blob([bytes], { type: "application/octet-stream" }), objectName);
      form.append("folderId", folder);
    } catch { throw new ProviderFault("gofile"); }
    let response;
    let payload;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await fetchImpl(`${base.replace(/\/+$/, "")}/uploadfile`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, accept: "application/json" },
          body: form,
          redirect: "manual",
          signal: AbortSignal.timeout(FILE_SHARE_PROVIDER_TIMEOUT_MS),
        });
      } catch { throw new ProviderFault("gofile"); }
      payload = await readResponseJson(response);
      if (!isProviderEnvelopeError(payload, response)) break;
      if (attempt === 0 && isProviderRateLimited(payload, response)) {
        await sleepImpl(providerRetryDelay(response, attempt));
        continue;
      }
      throw providerFaultForResponse("gofile", payload, response);
    }
    const data = payload?.data ?? payload?.result ?? payload;
    const providerId = safeProviderId(idFromProviderData(data) || data?.fileId || data?.id);
    // A GoFile object can be stored successfully even when its optional Premium
    // direct-link API is unavailable. Prefer an authenticated content link and
    // treat link lookup as metadata, never as a condition for upload success.
    let directUrlCipher = "";
    try {
      const contentUrl = await goFileContentDownloadUrl(providerId, providerKey, env);
      if (contentUrl) directUrlCipher = encryptFileShareProviderUrl(contentUrl, env);
    } catch {}
    return {
      providerId,
      objectName,
      ...(directUrlCipher ? { directUrlCipher } : {}),
    };
  }

  async function uploadChunk({ provider, providerKey, folderId, uploadId, index, bytes, env }) {
    const objectName = providerChunkName(uploadId, index);
    if (provider === "buzzheavier") return buzzUpload(folderId, objectName, bytes, providerKey, env);
    if (provider === "gofile") {
      try { return await goFileUpload(folderId, objectName, bytes, providerKey, env); }
      catch (error) {
        if (error instanceof ProviderFault) throw error;
        throw new ProviderFault("gofile");
      }
    }
    throw new ProviderFault("unknown");
  }

  async function deleteObjects(provider, providerKey, chunks, env) {
    const ids = [...new Set(parseManifest(chunks)
      .filter(chunk => chunk?.status !== "uploading" && /^[A-Za-z0-9_-]{1,160}$/.test(String(chunk?.providerId || "")))
      .map(chunk => String(chunk.providerId)))];
    if (!ids.length) return true;
    if (provider === "buzzheavier") {
      const token = providerCredential("buzzheavier", providerKey, env);
      for (const id of ids) {
        try {
          await providerJson(fetchImpl, "buzzheavier", `${BUZZHEAVIER_API_BASE}/fs/${encodeURIComponent(safeProviderId(id))}`, {
            method: "DELETE",
            token,
            allowNotFound: true,
          });
        } catch { throw new ProviderFault("buzzheavier"); }
      }
      return true;
    }
    if (provider === "gofile") {
      const token = providerCredential("gofile", providerKey, env);
      for (const id of ids) {
        try {
          await providerJson(fetchImpl, "gofile", `${GOFILE_API_BASE}/contents`, {
            method: "DELETE",
            token,
            body: { contentsId: id },
            allowNotFound: true,
          });
        } catch (error) {
          if (error instanceof ProviderFault) throw error;
          throw new ProviderFault("gofile");
        }
      }
      return true;
    }
    throw new ProviderFault("unknown");
  }

  async function buzzDownload(chunk, signal) {
    const id = safeProviderId(chunk.providerId);
    const expectedSize = Number(chunk.byteSize);
    const expectedHash = String(chunk.sha256 || "").toLowerCase();
    const pageUrl = `${BUZZHEAVIER_DOWNLOAD_BASE}/${encodeURIComponent(id)}`;
    const requestUrl = `${pageUrl}/download`;
    const headers = {
      "hx-current-url": pageUrl,
      "hx-request": "true",
      referer: pageUrl,
      "user-agent": "Mozilla/5.0 (compatible; NishFileShare/1.0)",
    };
    let downloadUrl = null;

    // BuzzHeavier's HX redirect is normally returned to GET requests. Some
    // edge versions answer HEAD, so try both without following unsafe redirects.
    for (const method of ["GET", "HEAD"]) {
      let response;
      try {
        response = await fetchProviderDownloadResponse(fetchImpl, requestUrl, { method, headers, signal });
      } catch (error) {
        if (signal?.aborted) throw new ProviderFault("buzzheavier", false, "timeout");
        continue;
      }

      const redirect = response.headers.get("hx-redirect") || response.headers.get("location");
      if (redirect) {
        try { downloadUrl = new URL(redirect, pageUrl); } catch {}
        try { await response.body?.cancel(); } catch {}
        if (downloadUrl) break;
      } else if (method === "GET" && response.ok && response.body) {
        const declaredSize = Number(response.headers.get("content-length"));
        const disposition = response.headers.get("content-disposition") || "";
        if (declaredSize === expectedSize || /attachment/i.test(disposition)) {
          try {
            const bytes = await readLimitedProviderBytes(response, expectedSize);
            if (bytes.byteLength === expectedSize
              && (!expectedHash || (/^[a-f0-9]{64}$/.test(expectedHash)
                && createHash("sha256").update(bytes).digest("hex") === expectedHash))) return bytes;
          } catch (error) {
            if (signal?.aborted || providerRequestTimedOut(error, signal)) {
              throw new ProviderFault("buzzheavier", false, "timeout");
            }
          }
        } else {
          try { await response.body.cancel(); } catch {}
        }
      } else {
        try { await response.body?.cancel(); } catch {}
      }
    }

    if (!downloadUrl || downloadUrl.protocol !== "https:" || !allowedProviderHost(downloadUrl.hostname, "buzzheavier.com")
      || downloadUrl.username || downloadUrl.password || downloadUrl.port) throw new ProviderFault("buzzheavier");
    const response = await safeProviderFetch(fetchImpl, downloadUrl.href, "buzzheavier.com", { method: "GET", signal });
    try { return await readLimitedProviderBytes(response, expectedSize); }
    catch (error) {
      if (providerRequestTimedOut(error, signal)) throw new ProviderFault("buzzheavier", false, "timeout");
      throw error;
    }
  }

  async function goFileDownload(chunk, providerKey, env, signal) {
    const token = providerCredential("gofile", providerKey, env);
    const isTimedOut = error => signal?.aborted || error?.category === "timeout" || providerRequestTimedOut(error, signal);
    const readVerifiedDirectLink = async url => {
      try {
        const response = await safeProviderFetch(fetchImpl, url, "gofile.io", {
          method: "GET",
          headers: {
            accept: "application/octet-stream,*/*",
            authorization: `Bearer ${token}`,
            cookie: `accountToken=${token}`,
          },
          signal,
        });
        const bytes = await readLimitedProviderBytes(response, Number(chunk.byteSize));
        const expectedHash = String(chunk.sha256 || "").toLowerCase();
        if (bytes.byteLength !== Number(chunk.byteSize)
          || (expectedHash && (!/^[a-f0-9]{64}$/.test(expectedHash)
            || createHash("sha256").update(bytes).digest("hex") !== expectedHash))) {
          throw new ProviderFault("gofile");
        }
        return bytes;
      } catch (error) {
        if (isTimedOut(error)) throw new ProviderFault("gofile", false, "timeout");
        throw error;
      }
    };

    if (chunk.directUrlCipher) {
      try {
        const direct = decryptFileShareProviderUrl(chunk.directUrlCipher, env);
        return await readVerifiedDirectLink(direct.href);
      } catch (error) {
        if (error instanceof FileShareFault) throw error;
        if (isTimedOut(error)) throw new ProviderFault("gofile", false, "timeout");
      }
    }

    // GoFile's normal content metadata includes an authenticated file link and
    // is available without Premium direct-link creation. Resolve it again if a
    // stored link is missing, expired, or returns an invalid chunk.
    const providerId = safeProviderId(chunk.providerId);
    try {
      const contentUrl = await goFileContentDownloadUrl(providerId, providerKey, env, signal);
      if (contentUrl) return await readVerifiedDirectLink(contentUrl);
    } catch (error) {
      if (isTimedOut(error)) throw new ProviderFault("gofile", false, "timeout");
    }

    // Keep directlinks as a compatibility fallback for older GoFile accounts
    // and existing manifests, but never make their availability a prerequisite
    // for storing a successfully uploaded chunk.
    const refreshedLinks = await providerJson(fetchImpl, "gofile", `${GOFILE_API_BASE}/contents/${encodeURIComponent(providerId)}/directlinks`, {
      method: "POST",
      token,
      body: {},
      retryRateLimit: true,
      sleepImpl,
      signal,
    });
    const refreshed = goFileDirectLinkDetails(refreshedLinks);
    if (!refreshed.url) throw new ProviderFault("gofile", true);
    return readVerifiedDirectLink(refreshed.url);
  }

  async function downloadChunk(provider, providerKey, chunk, env) {
    providerCredential(provider, providerKey, env);
    const configuredBudget = Number(providerDownloadBudgetMs);
    const budgetMs = Number.isSafeInteger(configuredBudget) && configuredBudget > 0
      ? Math.min(configuredBudget, FILE_SHARE_PROVIDER_DOWNLOAD_BUDGET_MS)
      : FILE_SHARE_PROVIDER_DOWNLOAD_BUDGET_MS;
    const signal = downloadBudgetSignalImpl(budgetMs);
    if (provider === "buzzheavier") return buzzDownload(chunk, signal);
    if (provider === "gofile") return goFileDownload(chunk, providerKey, env, signal);
    throw new ProviderFault("unknown");
  }

  return Object.freeze({ ensureProviderFolder, uploadChunk, deleteObjects, downloadChunk });
}

export function createFileShareHandlers({
  repository = fileShareRepository,
  storage = null,
  fetchImpl = globalThis.fetch,
  getUserImpl = getUserOrThrow,
  hashPasswordImpl = hashPassword,
  verifyPasswordImpl = verifyPassword,
  consumeRateLimitImpl = consumeDatabaseRateLimits,
  clientIpImpl = clientIp,
  nowImpl = () => Date.now(),
  randomBytesImpl = randomBytes,
  randomUUIDImpl = randomUUID,
} = {}) {
  const storageImpl = storage || createFileShareStorage({ repository, fetchImpl });

  async function requireUser(request, env, { write = false } = {}) {
    if (write && (!sameOrigin(request) || String(request.headers.get("sec-fetch-site") || "").toLowerCase() === "cross-site")) {
      throw fault("Request blocked.", 403, "FILE_SHARE_ORIGIN_BLOCKED");
    }
    let user;
    try { user = await getUserImpl(request, env); }
    catch { throw fault("Account access could not be verified right now.", 503, "FILE_SHARE_ACCOUNT_UNAVAILABLE"); }
    if (!user?.id) throw fault("Sign in to use File Share.", 401, "FILE_SHARE_SIGN_IN_REQUIRED");
    return user;
  }

  async function parseJsonRequest(request, maximumBytes = FILE_SHARE_JSON_MAX_BYTES) {
    let text;
    try { text = await readLimitedBody(request, maximumBytes); }
    catch (error) {
      const tooLarge = error instanceof RangeError;
      throw fault(tooLarge ? "This File Share request is too large." : "This File Share request could not be read.", tooLarge ? 413 : 400, "FILE_SHARE_REQUEST_INVALID");
    }
    try { return JSON.parse(text); }
    catch { throw fault("Enter a valid File Share request.", 400, "FILE_SHARE_REQUEST_INVALID"); }
  }

  async function listOwnerFiles(request, env) {
    const user = await requireUser(request, env);
    const rows = await repository.listFiles(String(user.id), env);
    return json({ ok: true, files: rows.map(providerFileShareData), servers: getFileShareConfiguredServers(env) });
  }

  function fileDownloadPlan(record, env) {
    const manifest = parseManifest(record.chunk_manifest)
      .filter(chunk => chunk?.status === "ready")
      .sort((a, b) => Number(a.index) - Number(b.index));
    const totalSize = Number(record.byte_size);
    const expectedChunkCount = Math.ceil(totalSize / FILE_SHARE_UPLOAD_CHUNK_BYTES);
    if (!Number.isSafeInteger(totalSize) || totalSize < 1 || totalSize > FILE_SHARE_MAX_FILE_BYTES
      || manifest.length !== expectedChunkCount
      || manifest.some((chunk, index) => Number(chunk.index) !== index
        || !Number.isSafeInteger(Number(chunk.byteSize))
        || Number(chunk.byteSize) !== Math.min(FILE_SHARE_UPLOAD_CHUNK_BYTES, totalSize - index * FILE_SHARE_UPLOAD_CHUNK_BYTES)
        || !/^[a-f0-9]{64}$/i.test(String(chunk.sha256 || "")))) {
      throw fault("This file is temporarily unavailable.", 503, "FILE_SHARE_FILE_UNAVAILABLE");
    }
    const downloadVerifiedChunk = async chunk => {
      let bytes;
      try {
        bytes = await storageImpl.downloadChunk(String(record.provider), String(record.provider_key), chunk, env);
      } catch (error) {
        if (error instanceof FileShareFault || error instanceof ProviderFault) throw error;
        throw new ProviderFault(String(record.provider));
      }
      if (!(bytes instanceof Uint8Array)) throw new ProviderFault(String(record.provider));
      const actualHash = createHash("sha256").update(bytes).digest("hex");
      if (bytes.byteLength !== Number(chunk.byteSize) || actualHash !== String(chunk.sha256)) {
        throw new ProviderFault(String(record.provider));
      }
      return bytes;
    };
    return { manifest, totalSize, downloadVerifiedChunk };
  }

  function fileDownloadHeaders(record, inline, contentLength) {
    const headers = {
      "content-type": validContentType(record.content_type) || "application/octet-stream",
      "content-disposition": safeFilenameHeader(record.filename, inline ? "inline" : "attachment"),
      "content-length": String(contentLength),
      "cache-control": "private, no-store, max-age=0",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "accept-ranges": "none",
    };
    if (inline) headers["content-security-policy"] = "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:";
    return headers;
  }

  async function fileDownloadResponse(record, env, { inline = false } = {}) {
    const { manifest, totalSize, downloadVerifiedChunk } = fileDownloadPlan(record, env);
    // Fetch the first provider chunk before sending response headers. A provider
    // failure can then return a safe API error instead of a broken partial download.
    let firstBytes = await downloadVerifiedChunk(manifest[0]);
    let index = 1;
    const stream = new ReadableStream({
      async pull(controller) {
        if (firstBytes) {
          const bytes = firstBytes;
          firstBytes = null;
          controller.enqueue(bytes);
          return;
        }
        if (index >= manifest.length) { controller.close(); return; }
        const chunk = manifest[index++];
        try { controller.enqueue(await downloadVerifiedChunk(chunk)); }
        catch { controller.error(new Error("The provider object could not be read.")); }
      },
    });
    return new Response(stream, { status: 200, headers: fileDownloadHeaders(record, inline, totalSize) });
  }

  async function fileDownloadChunkResponse(record, env, chunkIndex, { inline = false } = {}) {
    const { manifest, totalSize, downloadVerifiedChunk } = fileDownloadPlan(record, env);
    if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= manifest.length) {
      throw fault("This file is temporarily unavailable.", 404, "FILE_SHARE_CHUNK_NOT_FOUND");
    }
    const bytes = await downloadVerifiedChunk(manifest[chunkIndex]);
    const headers = {
      ...fileDownloadHeaders(record, inline, bytes.byteLength),
      "x-nish-file-share-chunk-index": String(chunkIndex),
      "x-nish-file-share-chunk-count": String(manifest.length),
      "x-nish-file-share-total-size": String(totalSize),
    };
    return new Response(bytes, { status: 200, headers });
  }

  function requestedDownloadChunk(request) {
    const values = new URL(request.url).searchParams.getAll("chunk");
    if (!values.length) return null;
    if (values.length !== 1 || !/^\d{1,2}$/.test(values[0])) {
      throw fault("This file is temporarily unavailable.", 400, "FILE_SHARE_CHUNK_INVALID");
    }
    return Number(values[0]);
  }

  function assertSmallFallbackSize(request, record) {
    const url = new URL(request.url);
    if (!url.searchParams.getAll("smallFallback").includes("1")) return;
    const byteSize = Number(record.byte_size);
    if (!Number.isSafeInteger(byteSize) || byteSize < 1 || byteSize > FILE_SHARE_UPLOAD_CHUNK_BYTES) {
      throw fault("The whole-file recovery path is limited to 3 MiB.", 413, "FILE_SHARE_SMALL_FALLBACK_SIZE_EXCEEDED");
    }
  }

  async function downloadOwnerFile(request, env, fileId) {
    const user = await requireUser(request, env);
    if (!FILE_SHARE_UUID_RE.test(String(fileId || ""))) throw fault("File not found.", 404, "FILE_SHARE_FILE_NOT_FOUND");
    const record = await repository.getOwnerFile(fileId, String(user.id), env);
    if (!record) throw fault("File not found.", 404, "FILE_SHARE_FILE_NOT_FOUND");
    const url = new URL(request.url);
    const inline = url.searchParams.get("inline") === "1";
    const chunkIndex = requestedDownloadChunk(request);
    if (chunkIndex === null) {
      assertSmallFallbackSize(request, record);
      return fileDownloadResponse(record, env, { inline });
    }
    return fileDownloadChunkResponse(record, env, chunkIndex, { inline });
  }

  async function createUpload(request, env) {
    const user = await requireUser(request, env, { write: true });
    const body = await parseJsonRequest(request);
    const providerKey = String(body?.providerKey || "").trim().toLowerCase();
    const configuredKey = parseFileShareApiKeys(env).find(entry => entry.key === providerKey);
    if (!configuredKey || (body?.provider && String(body.provider) !== configuredKey.provider)) {
      throw fault("Choose one of the configured storage keys.", 400, "FILE_SHARE_PROVIDER_INVALID");
    }
    const provider = configuredKey.provider;
    const filename = validFileName(body?.filename);
    if (!filename) throw fault("Choose a valid file name (255 UTF-8 bytes or fewer).", 400, "FILE_SHARE_FILENAME_INVALID");
    const byteSize = Number(body?.size);
    if (!Number.isSafeInteger(byteSize) || byteSize < 1) throw fault("This file is empty or has an invalid size.", 400, "FILE_SHARE_SIZE_INVALID");
    if (byteSize > FILE_SHARE_MAX_FILE_BYTES) throw fault("Each file must be 45 MiB or smaller.", 413, "FILE_SHARE_FILE_TOO_LARGE");
    const contentType = validContentType(body?.contentType) || "application/octet-stream";
    const totalChunks = Math.ceil(byteSize / FILE_SHARE_UPLOAD_CHUNK_BYTES);
    if (!Number.isSafeInteger(totalChunks) || totalChunks < 1 || totalChunks > 15) throw fault("This file cannot be uploaded.", 413, "FILE_SHARE_FILE_TOO_LARGE");
    const username = safeUsername(user.username);
    const folderId = await storageImpl.ensureProviderFolder(user, provider, providerKey, env);
    const now = Number(nowImpl());
    const id = randomUUIDImpl();
    if (!FILE_SHARE_UUID_RE.test(String(id))) throw fault("An upload session could not be created.", 503, "FILE_SHARE_UPLOAD_UNAVAILABLE");
    const session = await repository.createUpload({
      id,
      ownerId: String(user.id),
      provider,
      providerKey,
      folderId,
      username,
      filename,
      byteSize,
      contentType,
      totalChunks,
      createdAt: now,
      expiresAt: now + FILE_SHARE_UPLOAD_SESSION_TTL_MS,
    }, env);
    if (!session) throw fault("An upload session could not be created.", 503, "FILE_SHARE_UPLOAD_UNAVAILABLE");
    return json({ ok: true, upload: { id, chunkSize: FILE_SHARE_UPLOAD_CHUNK_BYTES, totalChunks, expiresAt: new Date(now + FILE_SHARE_UPLOAD_SESSION_TTL_MS).toISOString() } }, 201);
  }

  async function uploadChunk(request, env, uploadId, indexText) {
    const user = await requireUser(request, env, { write: true });
    if (!FILE_SHARE_UUID_RE.test(String(uploadId || "")) || !/^\d{1,3}$/.test(String(indexText || ""))) {
      throw fault("Upload session not found.", 404, "FILE_SHARE_UPLOAD_NOT_FOUND");
    }
    const contentType = String(request.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
    if (contentType !== "application/octet-stream") throw fault("Upload chunks must use application/octet-stream.", 415, "FILE_SHARE_CHUNK_TYPE_INVALID");
    let bytes;
    try { bytes = await readRequestBytes(request, FILE_SHARE_UPLOAD_CHUNK_BYTES); }
    catch (error) {
      const tooLarge = error instanceof RangeError;
      throw fault(tooLarge ? "Upload chunks are limited to 3 MiB each." : "The upload chunk could not be read.", tooLarge ? 413 : 400, "FILE_SHARE_CHUNK_INVALID");
    }
    if (!bytes.byteLength) throw fault("The upload chunk is empty.", 400, "FILE_SHARE_CHUNK_INVALID");
    const index = Number(indexText);
    const now = Number(nowImpl());
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const reservation = await repository.reserveChunk({
      uploadId,
      ownerId: String(user.id),
      index,
      byteSize: bytes.byteLength,
      sha256,
      now,
    }, env);
    if (reservation?.missing) throw fault("Upload session not found.", 404, "FILE_SHARE_UPLOAD_NOT_FOUND");
    if (reservation?.expired) throw fault("This upload session has expired.", 410, "FILE_SHARE_UPLOAD_EXPIRED");
    if (reservation?.invalid) throw fault("The upload chunk size or index is invalid.", 400, "FILE_SHARE_CHUNK_INVALID");
    if (reservation?.conflict) throw fault("A different chunk is already stored at this position.", 409, "FILE_SHARE_CHUNK_CONFLICT");
    if (reservation?.inProgress) throw fault("This upload chunk is already being processed. Try again shortly.", 409, "FILE_SHARE_CHUNK_IN_PROGRESS");
    if (reservation?.alreadyStored) return json({ ok: true, index, alreadyStored: true });
    const session = reservation?.session;
    if (!session) throw fault("Upload session not found.", 404, "FILE_SHARE_UPLOAD_NOT_FOUND");
    let providerObject;
    try {
      providerObject = await storageImpl.uploadChunk({
        provider: String(session.provider),
        providerKey: String(session.provider_key),
        folderId: String(session.provider_folder_id),
        uploadId,
        index,
        bytes,
        env,
      });
    } catch (error) {
      await repository.releaseChunk({ uploadId, ownerId: String(user.id), index, sha256, now: Number(nowImpl()) }, env).catch(() => {});
      throw error;
    }
    const saved = await repository.finishChunk({ uploadId, ownerId: String(user.id), index, sha256, providerObject, now: Number(nowImpl()) }, env);
    if (!saved) {
      await storageImpl.deleteObjects(String(session.provider), String(session.provider_key), [{ ...providerObject, status: "ready" }], env).catch(() => {});
      throw fault("The upload session changed while saving this chunk. Start the upload again.", 409, "FILE_SHARE_UPLOAD_CHANGED");
    }
    return json({ ok: true, index, alreadyStored: false });
  }

  async function completeUpload(request, env, uploadId) {
    const user = await requireUser(request, env, { write: true });
    if (!FILE_SHARE_UUID_RE.test(String(uploadId || ""))) throw fault("Upload session not found.", 404, "FILE_SHARE_UPLOAD_NOT_FOUND");
    const now = Number(nowImpl());
    const result = await repository.completeUpload({ uploadId, ownerId: String(user.id), fileId: randomUUIDImpl(), now }, env);
    if (result?.missing) throw fault("Upload session not found.", 404, "FILE_SHARE_UPLOAD_NOT_FOUND");
    if (result?.expired) throw fault("This upload session has expired.", 410, "FILE_SHARE_UPLOAD_EXPIRED");
    if (result?.incomplete || !result?.file) throw fault("Upload every chunk before completing this file.", 409, "FILE_SHARE_UPLOAD_INCOMPLETE");
    return json({ ok: true, file: providerFileShareData(result.file) }, 201);
  }

  async function cancelUpload(request, env, uploadId) {
    const user = await requireUser(request, env, { write: true });
    if (!FILE_SHARE_UUID_RE.test(String(uploadId || ""))) throw fault("Upload session not found.", 404, "FILE_SHARE_UPLOAD_NOT_FOUND");
    const session = await repository.getOwnedUpload(uploadId, String(user.id), env);
    if (!session) throw fault("Upload session not found.", 404, "FILE_SHARE_UPLOAD_NOT_FOUND");
    await storageImpl.deleteObjects(String(session.provider), String(session.provider_key), parseManifest(session.chunk_manifest), env);
    await repository.deleteUpload(uploadId, String(user.id), env);
    return json({ ok: true });
  }

  async function createShare(request, env, fileId) {
    const user = await requireUser(request, env, { write: true });
    if (!FILE_SHARE_UUID_RE.test(String(fileId || ""))) throw fault("File not found.", 404, "FILE_SHARE_FILE_NOT_FOUND");
    const body = await parseJsonRequest(request);
    const password = body?.password == null ? "" : body.password;
    if (typeof password !== "string" || password.length > FILE_SHARE_MAX_PASSWORD_CHARS
      || (password && password.length < FILE_SHARE_MIN_PASSWORD_CHARS)) {
      throw fault(`Passwords are optional; when set, use ${FILE_SHARE_MIN_PASSWORD_CHARS}–${FILE_SHARE_MAX_PASSWORD_CHARS} characters.`, 400, "FILE_SHARE_PASSWORD_INVALID");
    }
    const now = Number(nowImpl());
    const id = Buffer.from(randomBytesImpl(18)).toString("base64url");
    if (!FILE_SHARE_ID_RE.test(id)) throw fault("A share link could not be created.", 503, "FILE_SHARE_LINK_UNAVAILABLE");
    const passwordHash = password ? await hashPasswordImpl(password) : null;
    const created = await repository.createShare({
      id,
      fileId,
      ownerId: String(user.id),
      passwordHash,
      createdAt: now,
      expiresAt: now + FILE_SHARE_SHARE_TTL_MS,
    }, env);
    if (!created) throw fault("File not found.", 404, "FILE_SHARE_FILE_NOT_FOUND");
    return json({ ok: true, share: {
      id,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + FILE_SHARE_SHARE_TTL_MS).toISOString(),
      requiresPassword: Boolean(passwordHash),
    } }, 201);
  }

  async function publicShare(request, env, shareId) {
    if (!FILE_SHARE_ID_RE.test(String(shareId || ""))) throw fault("This share is unavailable.", 404, "FILE_SHARE_NOT_FOUND");
    const record = await repository.getPublicShare(shareId, env);
    const checked = safeShareRecord(record, Number(nowImpl()));
    if (checked.error === "not-found") throw fault("This share is unavailable.", 404, "FILE_SHARE_NOT_FOUND");
    if (checked.error === "expired") throw fault("This share has expired.", 410, "FILE_SHARE_EXPIRED");
    const share = checked.record;
    const requiresPassword = Boolean(share.password_hash);
    const canDownload = !requiresPassword || shareAccessCookieValid(request, shareId, env, Number(nowImpl()));
    return json({ ok: true, share: {
      id: shareId,
      filename: String(share.filename),
      size: Number(share.byte_size),
      contentType: String(share.content_type || "application/octet-stream"),
      createdAt: share.share_created_at,
      expiresAt: share.share_expires_at,
      requiresPassword,
      canDownload,
    } });
  }

  async function unlockShare(request, env, shareId) {
    if (!sameOrigin(request) || String(request.headers.get("sec-fetch-site") || "").toLowerCase() === "cross-site") {
      throw fault("Request blocked.", 403, "FILE_SHARE_ORIGIN_BLOCKED");
    }
    if (!FILE_SHARE_ID_RE.test(String(shareId || ""))) throw fault("This share is unavailable.", 404, "FILE_SHARE_NOT_FOUND");
    const record = await repository.getPublicShare(shareId, env);
    const checked = safeShareRecord(record, Number(nowImpl()));
    if (checked.error === "not-found") throw fault("This share is unavailable.", 404, "FILE_SHARE_NOT_FOUND");
    if (checked.error === "expired") throw fault("This share has expired.", 410, "FILE_SHARE_EXPIRED");
    const share = checked.record;
    if (!share.password_hash) return json({ ok: true, canDownload: true });
    const body = await parseJsonRequest(request, 4_096);
    const password = body?.password;
    if (typeof password !== "string" || !password || password.length > FILE_SHARE_MAX_PASSWORD_CHARS) {
      throw fault("Enter the password for this share.", 400, "FILE_SHARE_PASSWORD_REQUIRED");
    }
    const now = Number(nowImpl());
    const ip = String(clientIpImpl(request, env, now) || "local").slice(0, 128);
    let rate;
    try {
      rate = await consumeRateLimitImpl([{
        key: `file-share:unlock:${shareId}:${ip}`,
        limit: FILE_SHARE_UNLOCK_LIMIT,
        windowMs: FILE_SHARE_UNLOCK_WINDOW_MS,
      }], env, now);
    } catch { throw fault("Password checks are temporarily unavailable.", 503, "FILE_SHARE_RATE_LIMIT_UNAVAILABLE"); }
    if (rate?.limited) throw fault("Too many password attempts. Please wait before trying again.", 429, "FILE_SHARE_PASSWORD_RATE_LIMITED");
    const matches = await verifyPasswordImpl(password, String(share.password_hash)).catch(() => false);
    if (!matches) throw fault("That password is not correct.", 401, "FILE_SHARE_PASSWORD_INCORRECT");
    const token = makeShareAccessToken(shareId, env, now);
    const cookie = `${FILE_SHARE_DOWNLOAD_COOKIE}=${encodeURIComponent(token)}; Max-Age=${FILE_SHARE_DOWNLOAD_COOKIE_TTL_SECONDS}; Path=/api/file-share/shares/${shareId}; HttpOnly; Secure; SameSite=Lax`;
    return json({ ok: true, canDownload: true }, 200, { "set-cookie": cookie });
  }

  async function downloadShare(request, env, shareId) {
    if (!FILE_SHARE_ID_RE.test(String(shareId || ""))) throw fault("This share is unavailable.", 404, "FILE_SHARE_NOT_FOUND");
    const record = await repository.getPublicShare(shareId, env);
    const checked = safeShareRecord(record, Number(nowImpl()));
    if (checked.error === "not-found") throw fault("This share is unavailable.", 404, "FILE_SHARE_NOT_FOUND");
    if (checked.error === "expired") throw fault("This share has expired.", 410, "FILE_SHARE_EXPIRED");
    const share = checked.record;
    if (share.password_hash && !shareAccessCookieValid(request, shareId, env, Number(nowImpl()))) {
      throw fault("Unlock this share before downloading the file.", 401, "FILE_SHARE_PASSWORD_REQUIRED");
    }
    const chunkIndex = requestedDownloadChunk(request);
    if (chunkIndex === null) {
      assertSmallFallbackSize(request, share);
      return fileDownloadResponse(share, env);
    }
    return fileDownloadChunkResponse(share, env, chunkIndex);
  }

  async function revokeShare(request, env, shareId) {
    const user = await requireUser(request, env, { write: true });
    if (!FILE_SHARE_ID_RE.test(String(shareId || ""))) throw fault("Share not found.", 404, "FILE_SHARE_NOT_FOUND");
    const result = await repository.revokeShare(shareId, String(user.id), Number(nowImpl()), env);
    if (!result) throw fault("Share not found.", 404, "FILE_SHARE_NOT_FOUND");
    return json({ ok: true });
  }

  async function deleteFile(request, env, fileId) {
    const user = await requireUser(request, env, { write: true });
    if (!FILE_SHARE_UUID_RE.test(String(fileId || ""))) throw fault("File not found.", 404, "FILE_SHARE_FILE_NOT_FOUND");
    const record = await repository.beginDeleteFile(fileId, String(user.id), Number(nowImpl()), env);
    if (!record) throw fault("File not found.", 404, "FILE_SHARE_FILE_NOT_FOUND");
    await storageImpl.deleteObjects(String(record.provider), String(record.provider_key), parseManifest(record.chunk_manifest), env);
    await repository.finishDeleteFile(fileId, String(user.id), env);
    return json({ ok: true });
  }

  async function dispatch(request, env, parts, method) {
    try {
      const path = Array.isArray(parts) ? parts.map(String) : [];
      if (!path.length && method === "GET") return await listOwnerFiles(request, env);
      if (path.length === 1 && path[0] === "uploads" && method === "POST") return await createUpload(request, env);
      if (path.length === 4 && path[0] === "uploads" && path[2] === "chunks" && method === "PUT") {
        return await uploadChunk(request, env, path[1], path[3]);
      }
      if (path.length === 3 && path[0] === "uploads" && path[2] === "complete" && method === "POST") return await completeUpload(request, env, path[1]);
      if (path.length === 2 && path[0] === "uploads" && method === "DELETE") return await cancelUpload(request, env, path[1]);
      if (path.length === 3 && path[0] === "files" && path[2] === "shares" && method === "POST") return await createShare(request, env, path[1]);
      if (path.length === 3 && path[0] === "files" && path[2] === "download" && method === "GET") return await downloadOwnerFile(request, env, path[1]);
      if (path.length === 2 && path[0] === "files" && method === "DELETE") return await deleteFile(request, env, path[1]);
      if (path.length === 2 && path[0] === "shares" && method === "GET") return await publicShare(request, env, path[1]);
      if (path.length === 3 && path[0] === "shares" && path[2] === "unlock" && method === "POST") return await unlockShare(request, env, path[1]);
      if (path.length === 3 && path[0] === "shares" && path[2] === "download" && method === "GET") return await downloadShare(request, env, path[1]);
      if (path.length === 2 && path[0] === "shares" && method === "DELETE") return await revokeShare(request, env, path[1]);
      return json({ ok: false, error: "Not found.", code: "FILE_SHARE_NOT_FOUND" }, 404);
    } catch (error) { return apiErrorResponse(error); }
  }

  return Object.freeze({ dispatch });
}

const defaultHandlers = createFileShareHandlers();
export const dispatchFileShareRequest = (request, env, parts = [], method = request?.method || "GET") => defaultHandlers.dispatch(request, env, parts, String(method).toUpperCase());
