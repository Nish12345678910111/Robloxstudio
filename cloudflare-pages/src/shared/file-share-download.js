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

  const response = await fetchDownloadResponse(requestPath, fetchImpl, waitImpl);
  if (!response.ok) {
    let payload = null;
    try { payload = await response.json(); } catch {}
    const message = safeResponseError(payload?.error);
    const diagnostic = String(payload?.diagnostic || "");
    const upstreamStatus = Number(payload?.upstreamStatus);
    const upstreamType = String(payload?.upstreamType || "");
    const vercelErrorCode = String(payload?.vercelErrorCode || "");
    const upstreamContext = Number.isInteger(upstreamStatus) && upstreamStatus >= 300 && upstreamStatus <= 599
      && SAFE_UPSTREAM_TYPES.has(upstreamType)
      ? ` / ${upstreamStatus} ${upstreamType}`
      : "";
    const vercelContext = /^[A-Z][A-Z0-9_.:-]{0,95}$/.test(vercelErrorCode) ? ` / ${vercelErrorCode}` : "";
    const reference = DOWNLOAD_DIAGNOSTIC_RE.test(diagnostic)
      ? ` (Reference: ${diagnostic}${upstreamContext}${vercelContext})`
      : "";
    throw new Error(`${message}${reference}`);
  }

  const blob = await response.blob();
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
