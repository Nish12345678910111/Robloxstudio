import { randomUUID, createHash } from "node:crypto";
import { getUser } from "../_lib/auth.js";
import { AIFileQuotaError, deleteAIFile, ensureSchema, getAIFile, listAIFiles, saveAIFile } from "../_lib/db.js";
import { aiFileCapability, aiFileContextText, aiFileMediaType, aiFileSafeFilename, aiFileStorageBytes, AI_FILE_CONTEXT_CHARS, AI_FILE_MAX_BYTES, AI_FILE_MAX_USER_BYTES, AI_FILE_MAX_USER_FILES, extractAIFileText, normalizeAIFileExtension } from "../_lib/ai-file-extract.js";
import { json, sameOrigin } from "../_lib/http.js";

const MAX_MULTIPART_OVERHEAD = 64 * 1024;
const MAX_UPLOAD_REQUEST_BYTES = AI_FILE_MAX_BYTES + MAX_MULTIPART_OVERHEAD;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function readBoundedBytes(request, maximum) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maximum) throw new RangeError("Request body is too large.");
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximum) {
        await reader.cancel();
        throw new RangeError("Request body is too large.");
      }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}

function safeFileSummary(row) {
  return {
    id: String(row.id),
    filename: String(row.filename),
    extension: String(row.extension),
    mediaType: String(row.media_type || row.mediaType || "application/octet-stream"),
    size: Number(row.file_size ?? row.size) || 0,
    sha256: String(row.sha256 || ""),
    extractionMode: String(row.extraction_mode || row.extractionMode || "storage-only"),
    extractionStatus: String(row.extraction_status || row.extractionStatus || "storage_only"),
    extractedCharacters: Number(row.extracted_chars ?? row.extractedCharacters) || 0,
    createdAt: row.created_at ?? row.createdAt ?? null,
    storageBytes: Number(row.storage_bytes ?? row.storageBytes) || 0,
  };
}

function requestError(message, status = 400, code = "AI_FILE_INVALID") {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function privateError(message, status = 503, code = "AI_FILE_UNAVAILABLE") {
  return json({ ok: false, error: message, code }, status);
}

function safeResponseError(error, fallback) {
  if (error instanceof AIFileQuotaError || error?.code === "AI_FILE_QUOTA_EXCEEDED" || error?.code === "AI_FILE_COUNT_QUOTA_EXCEEDED") {
    return privateError(error.message, 409, error.code);
  }
  if (error instanceof RangeError) return privateError(`Files are limited to ${AI_FILE_MAX_BYTES / (1024 * 1024)} MiB each. Check the upload size and try again.`, 413, "AI_FILE_TOO_LARGE");
  if (error?.status) return privateError(error.message, error.status, error.code || "AI_FILE_INVALID");
  return privateError(fallback, 503);
}

function contentDisposition(filename) {
  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename*=UTF-8''${encoded}`;
}

async function parseUploadedFile(request, bytes) {
  const contentType = String(request.headers.get("content-type") || "");
  if (!/^multipart\/form-data\s*;/i.test(contentType) || !/\bboundary=/i.test(contentType)) {
    throw requestError("Upload one file using multipart form data.", 415, "AI_FILE_MULTIPART_REQUIRED");
  }
  let form;
  try {
    const boundedRequest = new Request(request.url, {
      method: "POST",
      headers: { "content-type": contentType },
      body: bytes,
    });
    form = await boundedRequest.formData();
  } catch {
    throw requestError("The multipart upload is malformed.", 400, "AI_FILE_MULTIPART_INVALID");
  }
  const entries = [...form.entries()];
  if (entries.length !== 1 || entries[0][0] !== "file" || typeof entries[0][1] === "string" || typeof entries[0][1]?.arrayBuffer !== "function") {
    throw requestError("Upload exactly one file in the 'file' field.", 400, "AI_FILE_COUNT_INVALID");
  }
  const file = entries[0][1];
  const filename = aiFileSafeFilename(file.name);
  const extension = filename.toLowerCase().match(/\.[^.]+$/)?.[0] || "";
  if (!normalizeAIFileExtension(extension)) throw requestError("This file extension is not in the private-file allowlist. See the supported-format guide.", 415, "AI_FILE_TYPE_UNSUPPORTED");
  if (file.size < 1) throw requestError("Empty files cannot be saved.", 400, "AI_FILE_EMPTY");
  if (file.size > AI_FILE_MAX_BYTES || bytes.byteLength > MAX_UPLOAD_REQUEST_BYTES) throw new RangeError("Request body is too large.");
  const fileBytes = new Uint8Array(await file.arrayBuffer());
  if (fileBytes.byteLength !== file.size || fileBytes.byteLength > AI_FILE_MAX_BYTES) throw new RangeError("Request body is too large.");
  return { filename, extension, bytes: fileBytes };
}

export function createAIFileHandlers({
  getUserImpl = getUser,
  ensureSchemaImpl = ensureSchema,
  repository = { list: listAIFiles, create: saveAIFile, get: getAIFile, delete: deleteAIFile },
  extractImpl = extractAIFileText,
} = {}) {
  async function authenticate(request, env) {
    const fetchSite = String(request.headers.get("sec-fetch-site") || "").toLowerCase();
    if (fetchSite === "cross-site" || !sameOrigin(request)) return { response: json({ error: "Request blocked." }, 403) };
    const user = await getUserImpl(request, env);
    if (!user) return { response: json({ error: "unauthorized" }, 401) };
    try { await ensureSchemaImpl(env); }
    catch { return { response: privateError("Private file storage is temporarily unavailable.", 503) }; }
    return { user };
  }

  async function list(request, env) {
    const auth = await authenticate(request, env);
    if (auth.response) return auth.response;
    try {
      const result = await repository.list(auth.user.id, env);
      return json({ ok: true, files: result.files.map(safeFileSummary), usage: {
        fileCount: result.fileCount,
        storageBytes: result.storageBytes,
        maxFiles: AI_FILE_MAX_USER_FILES,
        maxStorageBytes: AI_FILE_MAX_USER_BYTES,
        maxFileBytes: AI_FILE_MAX_BYTES,
      } });
    } catch { return privateError("Could not list private files right now."); }
  }

  async function upload(request, env) {
    const auth = await authenticate(request, env);
    if (auth.response) return auth.response;
    let bodyBytes;
    try { bodyBytes = await readBoundedBytes(request, MAX_UPLOAD_REQUEST_BYTES); }
    catch (error) { return safeResponseError(error, "The upload could not be read safely."); }
    try {
      const file = await parseUploadedFile(request, bodyBytes);
      const capability = aiFileCapability(file.extension);
      let extraction;
      try { extraction = await extractImpl(file.bytes, file.filename, file.extension); }
      catch { extraction = { status: "storage_only", mode: capability.mode, text: "", truncated: false }; }
      const record = {
        id: randomUUID(),
        filename: file.filename,
        extension: file.extension,
        mediaType: aiFileMediaType(file.extension),
        bytes: file.bytes,
        sha256: createHash("sha256").update(file.bytes).digest("hex"),
        extractionMode: extraction.mode || capability.mode,
        extractionStatus: extraction.status || "storage_only",
        extractedText: String(extraction.text || ""),
        storageBytes: aiFileStorageBytes(file.bytes, extraction.text || ""),
      };
      const saved = await repository.create(auth.user.id, record, env, {
        maxFiles: AI_FILE_MAX_USER_FILES,
        maxStorageBytes: AI_FILE_MAX_USER_BYTES,
      });
      return json({ ok: true, file: safeFileSummary(saved), capability, extraction: {
        status: record.extractionStatus,
        mode: record.extractionMode,
        characters: record.extractedText.length,
        truncated: extraction.truncated === true,
        ...(extraction.status === "storage_only" ? { note: "The file was saved, but safe text extraction was not available for this file." } : {}),
      } }, 201);
    } catch (error) { return safeResponseError(error, "Could not save this private file right now."); }
  }

  async function getOne(request, env, params = {}) {
    const auth = await authenticate(request, env);
    if (auth.response) return auth.response;
    const fileId = String(params.id || "");
    if (!UUID_RE.test(fileId)) return json({ error: "File not found." }, 404);
    try {
      const file = await repository.get(auth.user.id, fileId, env);
      if (!file) return json({ error: "File not found." }, 404);
      const summary = safeFileSummary(file);
      if (new URL(request.url).searchParams.get("context") === "1") {
        if (summary.extractionStatus !== "ready" || typeof file.extracted_text !== "string" && typeof file.extractedText !== "string") {
          return privateError("This file is safely stored but has no supported text extraction for AI context. See the format guide for limitations.", 422, "AI_FILE_NO_TEXT");
        }
        const bounded = aiFileContextText(file.extracted_text ?? file.extractedText, AI_FILE_CONTEXT_CHARS);
        if (!bounded.text) return privateError("This file did not contain extractable text.", 422, "AI_FILE_NO_TEXT");
        return json({ ok: true, file: summary, text: bounded.text, truncated: bounded.truncated });
      }
      const fileBytes = file.file_bytes ?? file.bytes;
      const bytes = fileBytes instanceof Uint8Array ? fileBytes : new Uint8Array(fileBytes || []);
      return new Response(bytes, { status: 200, headers: {
        "content-type": "application/octet-stream",
        "content-disposition": contentDisposition(summary.filename),
        "content-length": String(bytes.byteLength),
        "cache-control": "private, no-store, max-age=0",
        "x-content-type-options": "nosniff",
      } });
    } catch { return privateError("Could not retrieve this private file right now."); }
  }

  async function remove(request, env, params = {}) {
    const auth = await authenticate(request, env);
    if (auth.response) return auth.response;
    const fileId = String(params.id || "");
    if (!UUID_RE.test(fileId)) return json({ error: "File not found." }, 404);
    try {
      const deleted = await repository.delete(auth.user.id, fileId, env);
      return deleted ? json({ ok: true, id: fileId }) : json({ error: "File not found." }, 404);
    } catch { return privateError("Could not delete this private file right now."); }
  }

  return { list, upload, getOne, remove };
}

const handlers = createAIFileHandlers();
export const onRequestGet = ({ request, env, params }) => params?.id ? handlers.getOne(request, env, params) : handlers.list(request, env);
export const onRequestPost = ({ request, env }) => handlers.upload(request, env);
export const onRequestDelete = ({ request, env, params }) => handlers.remove(request, env, params);
