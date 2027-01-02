import { FILE_SHARE_MAX_FILE_BYTES, FILE_SHARE_UPLOAD_CHUNK_BYTES } from "../../../functions/_lib/file-limits.js";

const DEFAULT_DOWNLOAD_ERROR = "This file could not be downloaded right now. Please try again shortly.";
const PROVIDER_HOST_RE = /\b(?:[a-z0-9-]+\.)*vercel\.app\b|\b(?:[a-z0-9-]+\.)*(?:gofile\.io|buzzheavier\.com)\b/i;
const RETRYABLE_DOWNLOAD_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const RETRYABLE_DOWNLOAD_CODES = new Set([
  "ACCOUNT_CHECK_UNAVAILABLE",
  "FILE_SHARE_ACCOUNT_UNAVAILABLE",
  "FILE_SHARE_DOWNLOAD_FAILED",
  "FILE_SHARE_DOWNLOAD_UNAVAILABLE",
  "FILE_SHARE_PROVIDER_TIMEOUT",
  "FILE_SHARE_PROVIDER_RATE_LIMITED",
  "FILE_SHARE_PROVIDER_UNAVAILABLE",
  "FILE_SHARE_UNAVAILABLE",
]);
const DOWNLOAD_RETRY_DELAYS_MS = Object.freeze([200, 600]);
const DOWNLOAD_DIAGNOSTIC_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const SAFE_UPSTREAM_TYPES = new Set(["HTML", "JSON", "TEXT", "OTHER", "NONE"]);
const FILE_SHARE_CHUNK_HEADERS = Object.freeze({
  index: "x-nish-file-share-chunk-index",
  count: "x-nish-file-share-chunk-count",
  totalSize: "x-nish-file-share-total-size",
});

function wait(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function retryableResponse(response) {
  if (!response || !RETRYABLE_DOWNLOAD_STATUSES.has(response.status)) return false;
  let payload = null;
  try { payload = await response.clone().json(); } catch {}
  const code = String(payload?.code || "");
  return !code || RETRYABLE_DOWNLOAD_CODES.has(code);
}

async function discardResponse(response) {
  try { await response?.body?.cancel(); } catch {}
}

async function fetchDownloadResponse(path, fetchImpl, waitImpl) {
  for (let attempt = 0; attempt <= DOWNLOAD_RETRY_DELAYS_MS.length; attempt++) {
    let response;
    try {
      response = await fetchImpl(path, {
        method: "GET",
        headers: { accept: "application/octet-stream" },
        cache: "no-store",
        credentials: "same-origin",
      });
    } catch (error) {
      if (attempt === DOWNLOAD_RETRY_DELAYS_MS.length) throw new Error(DEFAULT_DOWNLOAD_ERROR, { cause: error });
      await waitImpl(DOWNLOAD_RETRY_DELAYS_MS[attempt]);
      continue;
    }

    if (attempt === DOWNLOAD_RETRY_DELAYS_MS.length || !(await retryableResponse(response))) return response;
    await discardResponse(response);
    await waitImpl(DOWNLOAD_RETRY_DELAYS_MS[attempt]);
  }
  throw new Error(DEFAULT_DOWNLOAD_ERROR);
}

function fileShareChunkPath(path, chunkIndex) {
  const url = new URL(path, "https://file-share.invalid");
  url.hash = "";
  url.searchParams.set("chunk", String(chunkIndex));
  return `${url.pathname}${url.search}`;
}

function fileShareChunkMetadata(response, chunkIndex, expectedSize, expectedChunkCount) {
  const indexText = String(response.headers.get(FILE_SHARE_CHUNK_HEADERS.index) || "");
  const countText = String(response.headers.get(FILE_SHARE_CHUNK_HEADERS.count) || "");
  const totalSizeText = String(response.headers.get(FILE_SHARE_CHUNK_HEADERS.totalSize) || "");
  if (!/^\d{1,2}$/.test(indexText) || !/^\d{1,2}$/.test(countText) || !/^\d+$/.test(totalSizeText)) {
    throw new Error(DEFAULT_DOWNLOAD_ERROR);
  }
  const responseIndex = Number(indexText);
  const responseChunkCount = Number(countText);
  const responseTotalSize = Number(totalSizeText);
  if (responseIndex !== chunkIndex || responseChunkCount !== expectedChunkCount || responseTotalSize !== expectedSize
    || responseChunkCount < 1 || responseChunkCount > 15) throw new Error(DEFAULT_DOWNLOAD_ERROR);

  const expectedChunkSize = Math.min(FILE_SHARE_UPLOAD_CHUNK_BYTES, expectedSize - chunkIndex * FILE_SHARE_UPLOAD_CHUNK_BYTES);
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) !== expectedChunkSize)) {
    throw new Error(DEFAULT_DOWNLOAD_ERROR);
  }

  const rawContentType = String(response.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  const contentType = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(rawContentType)
    ? rawContentType
    : "application/octet-stream";
  const contentDisposition = String(response.headers.get("content-disposition") || "");
  if (!contentDisposition || contentDisposition.length > 1_024 || /[\r\n]/.test(contentDisposition)) {
    throw new Error(DEFAULT_DOWNLOAD_ERROR);
  }
  return { contentType, contentDisposition, expectedChunkSize };
}

async function downloadResponseError(response) {
  let payload = null;
  try { payload = await response.json(); } catch {}
  const message = safeResponseError(payload?.error);
  const diagnostic = String(payload?.diagnostic || "");
  const upstreamStatus = Number(payload?.upstreamStatus);
  const upstreamType = String(payload?.upstreamType || "");
  const vercelErrorCode = String(payload?.vercelErrorCode || "");
  const vercelRequestId = String(payload?.vercelRequestId || "");
  const referenceParts = [];
  if (DOWNLOAD_DIAGNOSTIC_RE.test(diagnostic)) referenceParts.push(diagnostic);
  if (Number.isInteger(upstreamStatus) && upstreamStatus >= 300 && upstreamStatus <= 599
    && SAFE_UPSTREAM_TYPES.has(upstreamType)) referenceParts.push(`${upstreamStatus} ${upstreamType}`);
  if (/^[A-Z][A-Z0-9_.:-]{0,95}$/.test(vercelErrorCode)) referenceParts.push(vercelErrorCode);
  if (/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(vercelRequestId)) referenceParts.push(`Vercel ID ${vercelRequestId}`);
  const reference = referenceParts.length ? ` (Reference: ${referenceParts.join(" / ")})` : "";
  return new Error(`${message}${reference}`);
}

async function readFileShareChunk(path, chunkIndex, expectedSize, expectedChunkCount, fetchImpl, waitImpl) {
  const chunkPath = fileShareChunkPath(path, chunkIndex);
  for (let bodyAttempt = 0; bodyAttempt <= DOWNLOAD_RETRY_DELAYS_MS.length; bodyAttempt++) {
    const response = await fetchDownloadResponse(chunkPath, fetchImpl, waitImpl);
    if (!response.ok) throw await downloadResponseError(response);
    const metadata = fileShareChunkMetadata(response, chunkIndex, expectedSize, expectedChunkCount);
    try {
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength === metadata.expectedChunkSize) return { bytes, metadata };
    } catch {
      // Retry this one idempotent chunk if its body was interrupted in transit.
    }
    if (bodyAttempt < DOWNLOAD_RETRY_DELAYS_MS.length) {
      await waitImpl(DOWNLOAD_RETRY_DELAYS_MS[bodyAttempt]);
      continue;
    }
  }
  throw new Error(DEFAULT_DOWNLOAD_ERROR);
}

async function fileShareChunkedBlob(path, expectedSize, fetchImpl, waitImpl) {
  const size = Number(expectedSize);
  if (!Number.isSafeInteger(size) || size < 1 || size > FILE_SHARE_MAX_FILE_BYTES) throw new Error(DEFAULT_DOWNLOAD_ERROR);
  const chunkCount = Math.ceil(size / FILE_SHARE_UPLOAD_CHUNK_BYTES);
  if (chunkCount < 1 || chunkCount > 15) throw new Error(DEFAULT_DOWNLOAD_ERROR);

  const chunks = [];
  let totalBytes = 0;
  let metadata = null;
  for (let index = 0; index < chunkCount; index++) {
    const result = await readFileShareChunk(path, index, size, chunkCount, fetchImpl, waitImpl);
    if (metadata && (result.metadata.contentType !== metadata.contentType
      || result.metadata.contentDisposition !== metadata.contentDisposition)) throw new Error(DEFAULT_DOWNLOAD_ERROR);
    metadata ||= result.metadata;
    chunks.push(result.bytes);
    totalBytes += result.bytes.byteLength;
  }
  if (totalBytes !== size) throw new Error(DEFAULT_DOWNLOAD_ERROR);
  return new Blob(chunks, { type: metadata?.contentType || "application/octet-stream" });
}

function safeFilename(value) {
  const filename = String(value || "shared-file").normalize("NFC")
    .replace(/[\\/\u0000-\u001f\u007f]/g, "_")
    .trim()
    .slice(0, 255);
  return filename || "shared-file";
}

function safeResponseError(value) {
  const message = String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return message && !/https?:\/\//i.test(message) && !PROVIDER_HOST_RE.test(message)
    ? message.slice(0, 300)
    : DEFAULT_DOWNLOAD_ERROR;
}

export async function downloadAndSaveFile(path, filename, {
  expectedSize = null,
  fetchImpl = globalThis.fetch,
  documentImpl = globalThis.document,
  urlImpl = globalThis.URL,
  setTimeoutImpl = globalThis.setTimeout,
  waitImpl = wait,
} = {}) {
  const requestPath = String(path || "");
  if (!requestPath.startsWith("/api/file-share/") || requestPath.startsWith("//")) {
    throw new Error(DEFAULT_DOWNLOAD_ERROR);
  }

  let blob;
  if (expectedSize !== null && expectedSize !== undefined) {
    const size = Number(expectedSize);
    if (!Number.isSafeInteger(size) || size < 1 || size > FILE_SHARE_MAX_FILE_BYTES) throw new Error(DEFAULT_DOWNLOAD_ERROR);
    if (size <= FILE_SHARE_UPLOAD_CHUNK_BYTES) {
      // Let the Pages relay use its bounded same-origin recovery path for small
      // files instead of forcing a browser-level ?chunk=0 request first.
      const response = await fetchDownloadResponse(requestPath, fetchImpl, waitImpl);
      if (!response.ok) throw await downloadResponseError(response);
      const disposition = String(response.headers.get("content-disposition") || "");
      if (!/^attachment\s*;/i.test(disposition) || /[\r\n]/.test(disposition)) throw new Error(DEFAULT_DOWNLOAD_ERROR);
      blob = await response.blob();
      if (blob.size !== size) throw new Error(DEFAULT_DOWNLOAD_ERROR);
    } else {
      blob = await fileShareChunkedBlob(requestPath, size, fetchImpl, waitImpl);
    }
  } else {
    const response = await fetchDownloadResponse(requestPath, fetchImpl, waitImpl);
    if (!response.ok) throw await downloadResponseError(response);
    blob = await response.blob();
  }
  if (!blob.size) throw new Error(DEFAULT_DOWNLOAD_ERROR);
  const objectUrl = urlImpl.createObjectURL(blob);
  let anchor;
  try {
    anchor = documentImpl.createElement("a");
    anchor.href = objectUrl;
    anchor.download = safeFilename(filename);
    anchor.rel = "noopener";
    anchor.style.display = "none";
    documentImpl.body.append(anchor);
    anchor.click();
  } catch (error) {
    urlImpl.revokeObjectURL(objectUrl);
    throw error;
  } finally {
    anchor?.remove();
  }
  setTimeoutImpl(() => urlImpl.revokeObjectURL(objectUrl), 30_000);
}
