import { AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES, AI_DATABASE_MAX_FILE_BYTES, AI_DATABASE_UPLOAD_CHUNK_BYTES, formatByteLimit } from "../../../functions/_lib/file-limits.js";

export { AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES, AI_DATABASE_MAX_FILE_BYTES, AI_DATABASE_UPLOAD_CHUNK_BYTES } from "../../../functions/_lib/file-limits.js";
export const AI_DATABASE_SELECTION_KEY = "nish-ai-selected-database-v1";
const AI_DATABASE_UPLOAD_SESSION_KEY_PREFIX = "nish-ai-database-upload-v1:";
const AI_DATABASE_API = "/api/ai-database";
const AI_DATABASE_FILE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeAIDatabaseDownloadCards(value, limit = 12) {
  if (!Array.isArray(value)) return [];
  const safeLimit = Math.max(0, Math.min(12, Math.floor(Number(limit) || 12)));
  const seen = new Set();
  return value.slice(0, 24).flatMap(card => {
    if (!card || typeof card !== "object" || !AI_DATABASE_FILE_ID_RE.test(String(card.id || ""))) return [];
    const database = String(card.database || "").trim();
    const databaseMatch = database.match(/^AI_Database_([1-9][0-9]*)$/);
    if (!databaseMatch || !Number.isSafeInteger(Number(databaseMatch[1]))) return [];
    const filename = String(card.filename || "").replaceAll("\\", "_").replaceAll("/", "_").replace(/[\u0000-\u001f\u007f]/g, "_").replace(/[. ]+$/g, "").slice(0, 180);
    if (!filename || filename === "." || filename === "..") return [];
    const key = `${database}:${card.id}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const size = Number(card.size);
    return [{
      id: String(card.id),
      database,
      filename,
      mediaType: String(card.mediaType || "application/octet-stream").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 80) || "application/octet-stream",
      size: Number.isSafeInteger(size) && size >= 0 ? size : 0,
      ...(typeof card.isPinned === "boolean" ? { isPinned: card.isPinned } : {}),
    }];
  }).slice(0, safeLimit);
}

export function aiDatabaseFileDownloadUrl(database, fileId) {
  const target = String(database || "").trim();
  if (!/^AI_Database_[1-9][0-9]*$/.test(target) || !Number.isSafeInteger(Number(target.slice("AI_Database_".length))) || !AI_DATABASE_FILE_ID_RE.test(String(fileId || ""))) {
    throw new Error("Invalid protected AI database file reference.");
  }
  return `${AI_DATABASE_API}/files/${encodeURIComponent(fileId)}/content?database=${encodeURIComponent(target)}`;
}

export function formatAIDatabaseBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1_000) return `${Math.floor(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let scaled = bytes;
  let index = -1;
  do { scaled /= 1024; index++; } while (scaled >= 1024 && index < units.length - 1);
  return `${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)} ${units[index]}`;
}

export async function aiDatabaseRequest(url, options = {}, { responseType = "json" } = {}) {
  const headers = new Headers(options.headers || {});
  if (!headers.has("accept")) headers.set("accept", responseType === "blob" ? "application/octet-stream" : "application/json");
  const response = await fetch(url, {
    ...options,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
  });
  let data;
  if (responseType === "blob") data = response.ok ? await response.blob() : await response.json().catch(() => ({}));
  else data = await response.json().catch(() => ({}));
  return { response, data };
}

function currentUploadSessionStorage() {
  try { return globalThis.sessionStorage || null; } catch { return null; }
}

function databaseUploadSessionKey(database, file, fingerprint) {
  return `${AI_DATABASE_UPLOAD_SESSION_KEY_PREFIX}${encodeURIComponent(database)}:${encodeURIComponent(file.name)}:${file.size}:${Number(file.lastModified) || 0}:${fingerprint}`;
}

function safeUploadFilename(value) {
  const basename = String(value || "file").replaceAll("\\", "/").split("/").at(-1) || "file";
  const cleaned = basename.normalize("NFC").replace(/[\u0000-\u001f\u007f/\\]/g, "_").replace(/[. ]+$/g, "").slice(0, 180);
  if (!cleaned || cleaned === "." || cleaned === "..") throw new Error("Choose a valid filename.");
  return cleaned;
}

export function formatAIDatabaseError(result, fallback) {
  const detail = String(result?.data?.error || "").trim();
  const code = String(result?.data?.code || "").trim();
  const safeCode = code && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(code) ? code : "";
  const status = Number(result?.response?.status);
  const safeStatus = Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
  const message = detail || `${fallback}${safeStatus ? ` (HTTP ${safeStatus})` : ""}.`;
  const diagnostics = [detail && safeStatus ? `HTTP ${safeStatus}` : "", safeCode ? `code ${safeCode}` : ""].filter(Boolean);
  return diagnostics.length ? `${message} (${diagnostics.join("; ")})` : message;
}

function uploadFailure(result, fallback) {
  return new Error(formatAIDatabaseError(result, fallback));
}

async function fileSha256(file) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof file.arrayBuffer !== "function") return "";
  const digest = await subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}

export async function uploadAIDatabaseFile(file, database, { onProgress = () => {} } = {}) {
  const target = String(database || "").trim();
  if (!target || !/^AI_Database_[1-9]\d*$/.test(target)) throw new Error("Select a configured AI database before uploading.");
  if (!file || !Number.isSafeInteger(Number(file.size)) || Number(file.size) < 1) throw new Error("Choose a non-empty file.");
  if (Number(file.size) > AI_DATABASE_MAX_FILE_BYTES) throw new Error(`AI database files are limited to ${formatByteLimit(AI_DATABASE_MAX_FILE_BYTES)} each. Choose a smaller file.`);

  if (Number(file.size) <= AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES) {
    const form = new FormData();
    form.append("database", target);
    form.append("file", file, file.name);
    const result = await aiDatabaseRequest(`${AI_DATABASE_API}/files`, { method: "POST", body: form });
    if (!result.response.ok || result.data?.ok !== true) throw uploadFailure(result, "The file upload failed");
    onProgress({ uploadedBytes: Number(file.size), totalBytes: Number(file.size), resumable: false });
    return result.data;
  }

  const filename = safeUploadFilename(file.name);
  const fingerprint = await fileSha256(file);
  const storage = fingerprint ? currentUploadSessionStorage() : null;
  const sessionKey = storage ? databaseUploadSessionKey(target, file, fingerprint) : "";
  const query = `?database=${encodeURIComponent(target)}`;
  let uploadId = "";
  let offset = 0;
  let chunkBytes = AI_DATABASE_UPLOAD_CHUNK_BYTES;

  if (sessionKey) {
    try { uploadId = String(storage.getItem(sessionKey) || ""); } catch { uploadId = ""; }
  }
  if (uploadId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uploadId)) {
    try { storage.removeItem(sessionKey); } catch {}
    uploadId = "";
  }

  if (uploadId) {
    const status = await aiDatabaseRequest(`${AI_DATABASE_API}/files/uploads/${encodeURIComponent(uploadId)}${query}`);
    if (status.response.ok && status.data?.ok === true
      && Number(status.data.totalBytes) === Number(file.size)
      && String(status.data.filename || "") === filename
      && Number.isSafeInteger(Number(status.data.receivedBytes))
      && Number(status.data.receivedBytes) >= 0
      && Number(status.data.receivedBytes) <= Number(file.size)) {
      offset = Number(status.data.receivedBytes);
    } else if (status.response.status === 404) {
      try { storage.removeItem(sessionKey); } catch {}
      uploadId = "";
    } else if (!status.response.ok || status.data?.ok !== true) {
      throw uploadFailure(status, "The previous upload could not be resumed");
    } else {
      await aiDatabaseRequest(`${AI_DATABASE_API}/files/uploads/${encodeURIComponent(uploadId)}${query}`, { method: "DELETE" }).catch(() => {});
      try { storage.removeItem(sessionKey); } catch {}
      uploadId = "";
    }
  }

  if (!uploadId) {
    const started = await aiDatabaseRequest(`${AI_DATABASE_API}/files/uploads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ database: target, filename, size: Number(file.size) }),
    });
    if (!started.response.ok || started.data?.ok !== true || !started.data?.uploadId) throw uploadFailure(started, "The upload could not be started");
    uploadId = String(started.data.uploadId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uploadId)) throw new Error("The server returned an invalid upload session.");
    offset = Number(started.data.receivedBytes) || 0;
    chunkBytes = Math.min(Number(started.data.chunkBytes) || AI_DATABASE_UPLOAD_CHUNK_BYTES, AI_DATABASE_UPLOAD_CHUNK_BYTES);
    if (sessionKey) { try { storage.setItem(sessionKey, uploadId); } catch {} }
  }

  if (!Number.isSafeInteger(offset) || offset < 0 || offset > Number(file.size) || !Number.isSafeInteger(chunkBytes) || chunkBytes < 1) {
    throw new Error("The upload session returned invalid chunk boundaries.");
  }
  onProgress({ uploadedBytes: offset, totalBytes: Number(file.size), resumable: true });
  const uploadUrl = `${AI_DATABASE_API}/files/uploads/${encodeURIComponent(uploadId)}${query}`;

  while (offset < Number(file.size)) {
    const endExclusive = Math.min(offset + chunkBytes, Number(file.size));
    const end = endExclusive - 1;
    const chunk = file.slice(offset, endExclusive);
    let result;
    try {
      result = await aiDatabaseRequest(uploadUrl, {
        method: "PUT",
        headers: {
          "content-type": "application/octet-stream",
          "content-range": `bytes ${offset}-${end}/${Number(file.size)}`,
        },
        body: chunk,
      });
    } catch (error) {
      const status = await aiDatabaseRequest(uploadUrl).catch(() => null);
      if (status?.response.ok && status.data?.ok === true && Number(status.data.receivedBytes) === endExclusive) {
        offset = endExclusive;
        onProgress({ uploadedBytes: offset, totalBytes: Number(file.size), resumable: true });
        continue;
      }
      throw error;
    }
    if (!result.response.ok || result.data?.ok !== true) {
      const status = await aiDatabaseRequest(uploadUrl).catch(() => null);
      if (status?.response.ok && status.data?.ok === true && Number(status.data.receivedBytes) === endExclusive) {
        offset = endExclusive;
        onProgress({ uploadedBytes: offset, totalBytes: Number(file.size), resumable: true });
        continue;
      }
      throw uploadFailure(result, "An upload chunk failed");
    }
    const receivedBytes = Number(result.data.receivedBytes);
    if (receivedBytes !== endExclusive) throw new Error("The server acknowledged an unexpected upload offset. Select the file again to resume.");
    offset = receivedBytes;
    onProgress({ uploadedBytes: offset, totalBytes: Number(file.size), resumable: true });
  }

  const completed = await aiDatabaseRequest(`${AI_DATABASE_API}/files/uploads/${encodeURIComponent(uploadId)}/complete${query}`, { method: "POST" });
  if (!completed.response.ok || completed.data?.ok !== true) throw uploadFailure(completed, "The uploaded file could not be finalized");
  if (sessionKey) { try { storage.removeItem(sessionKey); } catch {} }
  return completed.data;
}

export function getSelectedAIDatabase() {
  try {
    const value = sessionStorage.getItem(AI_DATABASE_SELECTION_KEY) || "";
    return /^AI_Database_[1-9]\d*$/.test(value) ? value : "";
  } catch { return ""; }
}

export function setSelectedAIDatabase(value) {
  const id = String(value || "").trim();
  if (!/^AI_Database_[1-9]\d*$/.test(id)) return false;
  try { sessionStorage.setItem(AI_DATABASE_SELECTION_KEY, id); return true; }
  catch { return false; }
}
