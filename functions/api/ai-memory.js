import { getUser } from "../_lib/auth.js";
import { addAIMemoryNote, AIMemoryQuotaError, deleteAIMemoryNotes, ensureSchema, listAIMemoryNotes } from "../_lib/db.js";
import { json, readLimitedBody, sameOrigin } from "../_lib/http.js";

const MAX_REQUEST_BYTES = 16_384;
const SECRET_LIKE = /(?:api[ _-]?key|access[ _-]?token|\btoken\b|\bsecret\b|\bpassword\b|\bpasswd\b|\bauthorization\b|\bcredential\b|private[ _-]?key)/i;

function responseError(message, status = 503, code = "AI_MEMORY_UNAVAILABLE") {
  return json({ ok: false, error: message, code }, status);
}

function normalizeNote(value) {
  if (typeof value !== "string") throw Object.assign(new Error("Memory notes must be text."), { status: 400 });
  const note = value.trim();
  if (!note || note.length > 500) throw Object.assign(new Error("Each persistent memory note must contain 1–500 characters."), { status: 400 });
  if (SECRET_LIKE.test(note)) throw Object.assign(new Error("Do not save passwords, API keys, tokens, credentials, or secrets in memory."), { status: 400 });
  return note;
}

export function createAIMemoryHandlers({
  getUserImpl = getUser,
  ensureSchemaImpl = ensureSchema,
  repository = { list: listAIMemoryNotes, add: addAIMemoryNote, clear: deleteAIMemoryNotes },
} = {}) {
  async function authenticate(request, env) {
    const fetchSite = String(request.headers.get("sec-fetch-site") || "").toLowerCase();
    if (fetchSite === "cross-site" || !sameOrigin(request)) return { response: json({ error: "Request blocked." }, 403) };
    const user = await getUserImpl(request, env);
    if (!user) return { response: json({ error: "unauthorized" }, 401) };
    try { await ensureSchemaImpl(env); }
    catch { return { response: responseError("Persistent account memory is temporarily unavailable.") }; }
    return { user };
  }

  async function list(request, env) {
    const auth = await authenticate(request, env);
    if (auth.response) return auth.response;
    try {
      const rows = await repository.list(auth.user.id, env);
      return json({ ok: true, notes: rows.map(row => ({ note: String(row.note), createdAt: row.created_at ?? row.createdAt ?? null })), maxNotes: 20, maxCharacters: 10_000 });
    } catch { return responseError("Could not load persistent account memory right now."); }
  }

  async function add(request, env) {
    const auth = await authenticate(request, env);
    if (auth.response) return auth.response;
    let raw;
    try { raw = await readLimitedBody(request, MAX_REQUEST_BYTES); }
    catch (error) { return responseError(error instanceof RangeError ? "Memory update is too large." : "Memory update could not be read.", error instanceof RangeError ? 413 : 400, "AI_MEMORY_REQUEST_INVALID"); }
    let body;
    try { body = JSON.parse(raw); }
    catch { return responseError("Invalid persistent memory update.", 400, "AI_MEMORY_REQUEST_INVALID"); }
    let note;
    try { note = normalizeNote(body?.note); }
    catch (error) { return responseError(error.message, error.status || 400, "AI_MEMORY_NOTE_INVALID"); }
    try {
      const result = await repository.add(auth.user.id, note, env, { maxNotes: 20, maxChars: 10_000 });
      return json({ ok: true, added: result.added, notes: result.notes });
    } catch (error) {
      if (error instanceof AIMemoryQuotaError || error?.code === "AI_MEMORY_QUOTA_EXCEEDED") return responseError(error.message, 409, error.code);
      return responseError("Could not save persistent account memory right now.");
    }
  }

  async function clear(request, env) {
    const auth = await authenticate(request, env);
    if (auth.response) return auth.response;
    try { await repository.clear(auth.user.id, env); return json({ ok: true }); }
    catch { return responseError("Could not clear persistent account memory right now."); }
  }

  return { list, add, clear };
}

const handlers = createAIMemoryHandlers();
export const onRequestGet = ({ request, env }) => handlers.list(request, env);
export const onRequestPost = ({ request, env }) => handlers.add(request, env);
export const onRequestDelete = ({ request, env }) => handlers.clear(request, env);
