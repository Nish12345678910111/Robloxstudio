const DEFAULT_DOWNLOAD_ERROR = "This file could not be downloaded right now. Please try again shortly.";
const PROVIDER_HOST_RE = /\b(?:[a-z0-9-]+\.)*vercel\.app\b|\b(?:[a-z0-9-]+\.)*(?:gofile\.io|buzzheavier\.com)\b/i;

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
} = {}) {
  const requestPath = String(path || "");
  if (!requestPath.startsWith("/api/file-share/") || requestPath.startsWith("//")) {
    throw new Error(DEFAULT_DOWNLOAD_ERROR);
  }

  const response = await fetchImpl(requestPath, {
    method: "GET",
    headers: { accept: "application/octet-stream" },
    cache: "no-store",
    credentials: "same-origin",
  });
  if (!response.ok) {
    let payload = null;
    try { payload = await response.json(); } catch {}
    throw new Error(safeResponseError(payload?.error));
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
