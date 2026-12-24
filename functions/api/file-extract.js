import { getUser } from "../_lib/auth.js";
import { consumeDatabaseRateLimits, dbConfigured, ensureSchema } from "../_lib/db.js";
import { aiFileCapability, aiFileContextText, aiFileSafeFilename, AI_FILE_MAX_BYTES, extractAIFileText, normalizeAIFileExtension } from "../_lib/ai-file-extract.js";
import { AI_FILE_MAX_REQUEST_BYTES, formatByteLimit } from "../_lib/file-limits.js";
import { json, sameOrigin } from "../_lib/http.js";

const MAX_REQUEST_BYTES = AI_FILE_MAX_REQUEST_BYTES;

async function readBoundedBytes(request, maximum) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maximum) throw new RangeError("Upload exceeds the size limit.");
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximum) { await reader.cancel(); throw new RangeError("Upload exceeds the size limit."); }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

function genericUtf8(bytes) {
  if (!bytes.byteLength || bytes.includes(0)) return "";
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return ""; }
}

export function createAIFileExtractionHandler({
  getUserImpl = getUser,
  extractImpl = extractAIFileText,
  dbConfiguredImpl = dbConfigured,
  ensureSchemaImpl = ensureSchema,
  consumeRateLimitImpl = consumeDatabaseRateLimits,
  now = Date.now,
} = {}) {
  return async function extract(request, env = {}) {
    const fetchSite = String(request.headers.get("sec-fetch-site") || "").toLowerCase();
    if (fetchSite === "cross-site" || !sameOrigin(request)) return json({ ok: false, error: "Request blocked." }, 403);
    const user = await getUserImpl(request, env);
    if (!user) return json({ ok: false, error: "Sign in to attach files to Nish AI Chat." }, 401);
    if (request.method.toUpperCase() !== "POST") return json({ ok: false, error: "Method not allowed." }, 405, { allow: "POST, OPTIONS" });

    if (dbConfiguredImpl(env)) {
      let rateLimit;
      try {
        await ensureSchemaImpl(env);
        const nowValue = typeof now === "function" ? now() : Number(now);
        rateLimit = await consumeRateLimitImpl([
          { key: JSON.stringify(["nish-file-extract", "account", String(user.id)]), limit: 30, windowMs: 60 * 60_000 },
        ], env, nowValue);
      } catch {
        return json({ ok: false, error: "File extraction protection is temporarily unavailable. Please try again shortly." }, 503);
      }
      if (rateLimit?.limited) {
        const retryAfter = Math.max(1, Number(rateLimit.retryAfterSeconds) || 60);
        return json({ ok: false, error: "The hourly file-extraction limit has been reached. Try again later." }, 429, { "retry-after": String(retryAfter) });
      }
    }

    let bodyBytes;
    try { bodyBytes = await readBoundedBytes(request, MAX_REQUEST_BYTES); }
    catch (error) { return json({ ok: false, error: error instanceof RangeError ? `Attachments are limited to ${formatByteLimit(AI_FILE_MAX_BYTES)} each. This endpoint extracts text for the current request and does not store originals.` : "The upload could not be read." }, error instanceof RangeError ? 413 : 400); }

    let file;
    try {
      const contentType = String(request.headers.get("content-type") || "");
      if (!/^multipart\/form-data\s*;/i.test(contentType) || !/\bboundary=/i.test(contentType)) throw new Error("Upload one file using multipart form data.");
      const bounded = new Request(request.url, { method: "POST", headers: { "content-type": contentType }, body: bodyBytes });
      const form = await bounded.formData();
      const entries = [...form.entries()];
      const selected = entries.find(([key]) => key === "file")?.[1];
      if (entries.length !== 1 || typeof selected === "string" || typeof selected?.arrayBuffer !== "function") throw new Error("Upload exactly one file in the 'file' field.");
      if (selected.size < 1) throw new Error("Empty files cannot be attached.");
      if (selected.size > AI_FILE_MAX_BYTES) throw new RangeError(`Attachments are limited to ${formatByteLimit(AI_FILE_MAX_BYTES)} each. This endpoint extracts text for the current request and does not store originals.`);
      file = { filename: aiFileSafeFilename(selected.name), bytes: new Uint8Array(await selected.arrayBuffer()) };
      if (file.bytes.byteLength !== selected.size || file.bytes.byteLength > AI_FILE_MAX_BYTES) throw new RangeError(`Attachments are limited to ${formatByteLimit(AI_FILE_MAX_BYTES)} each. This endpoint extracts text for the current request and does not store originals.`);
    } catch (error) {
      const tooLarge = error instanceof RangeError;
      return json({ ok: false, error: error?.message || "The uploaded file is invalid." }, tooLarge ? 413 : 400);
    }

    const extension = normalizeAIFileExtension(file.filename.match(/\.[^.]+$/)?.[0]);
    const capability = aiFileCapability(extension);
    let extraction = { status: "storage_only", mode: capability.mode || "storage-only", text: "", truncated: false };
    try { extraction = await extractImpl(file.bytes, file.filename, extension || file.filename.match(/\.[^.]+$/)?.[0] || ""); }
    catch {}
    if ((!extraction?.text || extraction.status === "unsupported") && !capability.supported) {
      const plainText = genericUtf8(file.bytes);
      if (plainText.trim()) extraction = { status: "ready", mode: "generic-utf8", text: plainText, truncated: false };
    }
    const bounded = aiFileContextText(String(extraction?.text || ""), 12_000);
    return json({
      ok: true,
      file: {
        filename: file.filename,
        size: file.bytes.byteLength,
        mediaType: "text/plain",
        extractionMode: String(extraction?.mode || capability.mode || "storage-only"),
        extractionStatus: bounded.text ? "ready" : String(extraction?.status || "storage_only"),
        extractedCharacters: bounded.text.length,
      },
      text: bounded.text,
      truncated: bounded.truncated || extraction?.truncated === true,
      bytesExamined: file.bytes.byteLength,
      storedInDatabase: false,
      note: bounded.text ? "This bounded extracted text is sent only with this chat request; the uploaded bytes are not saved by this extraction endpoint." : "The upload was read but no safe text extractor produced AI-readable text. It was not saved by this endpoint.",
    });
  };
}

export const onRequestPost = ({ request, env }) => createAIFileExtractionHandler()(request, env);
