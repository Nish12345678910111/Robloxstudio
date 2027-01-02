const RETRYABLE_UPLOAD_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const RETRYABLE_UPLOAD_CODES = new Set([
  "ACCOUNT_CHECK_UNAVAILABLE",
  "FILE_SHARE_ACCOUNT_UNAVAILABLE",
  "FILE_SHARE_PROVIDER_UNAVAILABLE",
  "FILE_SHARE_UNAVAILABLE",
]);
const FILE_SHARE_CHUNK_IN_PROGRESS = "FILE_SHARE_CHUNK_IN_PROGRESS";
const UPLOAD_RETRY_DELAYS_MS = Object.freeze([200, 600]);
const UPLOAD_CHUNK_PATH_RE = /^\/api\/file-share\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/chunks\/\d{1,3}$/i;

function wait(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function retryableResponse(response) {
  if (!response || (!RETRYABLE_UPLOAD_STATUSES.has(response.status) && response.status !== 409)) return false;
  let payload = null;
  try { payload = await response.clone().json(); } catch {}
  const code = String(payload?.code || "");
  if (response.status === 409) return code === FILE_SHARE_CHUNK_IN_PROGRESS;
  if (code) return RETRYABLE_UPLOAD_CODES.has(code);
  return RETRYABLE_UPLOAD_STATUSES.has(response.status);
}

async function discardResponse(response) {
  try { await response?.body?.cancel(); } catch {}
}

/**
 * Sends one raw upload chunk and retries only network/transient service failures.
 * Provider capability, authorization, validation, and quota errors are returned
 * immediately so retrying cannot hide a permanent account configuration issue.
 */
export async function uploadFileShareChunk(path, chunk, {
  fetchImpl = globalThis.fetch,
  waitImpl = wait,
  onRetry = null,
} = {}) {
  const requestPath = String(path || "");
  if (!UPLOAD_CHUNK_PATH_RE.test(requestPath)) throw new Error("The upload destination is invalid.");

  for (let attempt = 0; attempt <= UPLOAD_RETRY_DELAYS_MS.length; attempt++) {
    let response;
    try {
      response = await fetchImpl(requestPath, {
        method: "PUT",
        headers: { "content-type": "application/octet-stream" },
        body: chunk,
        cache: "no-store",
        credentials: "same-origin",
      });
    } catch (error) {
      if (attempt === UPLOAD_RETRY_DELAYS_MS.length) {
        throw new Error("The upload service did not respond after retrying. Check your connection and try again.", { cause: error });
      }
      onRetry?.(attempt + 1);
      await waitImpl(UPLOAD_RETRY_DELAYS_MS[attempt]);
      continue;
    }

    if (attempt === UPLOAD_RETRY_DELAYS_MS.length || !(await retryableResponse(response))) return response;
    await discardResponse(response);
    onRetry?.(attempt + 1);
    await waitImpl(UPLOAD_RETRY_DELAYS_MS[attempt]);
  }

  throw new Error("The upload service did not respond after retrying. Check your connection and try again.");
}
