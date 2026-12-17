import { createHash } from "node:crypto";
import { getUser } from "../_lib/auth.js";
import {
  AI_CHAT_ARTIFACT_MAX_BYTES,
  ensureSchema,
  getAIChatArtifact,
} from "../_lib/db.js";
import { json, sameOrigin } from "../_lib/http.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_FILENAME_RE = /^[A-Za-z0-9_. ()-]{1,116}\.pdf$/i;

function privateError(message, status = 503, code = "AI_CHAT_ARTIFACT_UNAVAILABLE") {
  return json({ ok: false, error: message, code }, status, { "cache-control": "private, no-store, max-age=0" });
}

function contentDisposition(filename) {
  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${filename}"; filename*=UTF-8''${encoded}`;
}

function bytesFrom(value) {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array();
}

function validateStoredArtifact(artifact) {
  const bytes = bytesFrom(artifact?.bytes);
  const filename = String(artifact?.filename || "");
  const sha256 = String(artifact?.sha256 || "").toLowerCase();
  const pageCount = Number(artifact?.pageCount);
  const expiresAt = Date.parse(String(artifact?.expiresAt || ""));
  if (artifact?.mediaType !== "application/pdf"
    || !SAFE_FILENAME_RE.test(filename) || filename.includes("..")
    || !bytes.byteLength || bytes.byteLength > AI_CHAT_ARTIFACT_MAX_BYTES
    || Number(artifact?.size) !== bytes.byteLength
    || !/^[0-9a-f]{64}$/.test(sha256)
    || !Number.isInteger(pageCount) || pageCount < 1 || pageCount > 12
    || !artifact?.previewSpec || typeof artifact.previewSpec !== "object" || Array.isArray(artifact.previewSpec) || Number(artifact.previewSpec.pageCount) !== pageCount
    || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  const header = new TextDecoder().decode(bytes.subarray(0, 8));
  const trailer = new TextDecoder().decode(bytes.subarray(Math.max(0, bytes.byteLength - 1_024))).trimEnd();
  if (!/^%PDF-1\.[0-9]$/.test(header.slice(0, 8)) || !trailer.endsWith("%%EOF")) return null;
  const actualHash = createHash("sha256").update(bytes).digest("hex");
  if (actualHash !== sha256) return null;
  return { bytes, filename, sha256, pageCount };
}

export function createAIChatArtifactHandlers({
  getUserImpl = getUser,
  ensureSchemaImpl = ensureSchema,
  repository = { get: getAIChatArtifact },
} = {}) {
  async function download(request, env, params = {}) {
    const fetchSite = String(request.headers.get("sec-fetch-site") || "").toLowerCase();
    if (fetchSite === "cross-site" || !sameOrigin(request)) return privateError("Request blocked.", 403, "AI_CHAT_ARTIFACT_ORIGIN_BLOCKED");
    const artifactId = String(params.id || "");
    if (!UUID_RE.test(artifactId)) return privateError("PDF download not found.", 404, "AI_CHAT_ARTIFACT_NOT_FOUND");

    let user;
    try { user = await getUserImpl(request, env); } catch { user = null; }
    if (!user?.id) return privateError("unauthorized", 401, "UNAUTHORIZED");
    try { await ensureSchemaImpl(env); }
    catch { return privateError("Temporary PDF downloads are unavailable right now.", 503); }

    try {
      const record = await repository.get(user.id, artifactId, env);
      const verified = validateStoredArtifact(record);
      if (!verified) return privateError("PDF download not found.", 404, "AI_CHAT_ARTIFACT_NOT_FOUND");
      const headers = {
        "content-type": "application/pdf",
        "content-disposition": contentDisposition(verified.filename),
        "content-length": String(verified.bytes.byteLength),
        "cache-control": "private, no-store, max-age=0",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
        "content-security-policy": "sandbox; default-src 'none'; frame-ancestors 'self'",
        "x-artifact-sha256": verified.sha256,
        "x-pdf-page-count": String(verified.pageCount),
      };
      return new Response(request.method === "HEAD" ? null : verified.bytes, { status: 200, headers });
    } catch {
      return privateError("Temporary PDF downloads are unavailable right now.", 503);
    }
  }

  return { download };
}

const handlers = createAIChatArtifactHandlers();
export const onRequestGet = ({ request, env, params }) => handlers.download(request, env, params);
export const onRequestHead = ({ request, env, params }) => handlers.download(request, env, params);
