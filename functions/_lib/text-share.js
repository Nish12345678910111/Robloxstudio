import { createHash, randomBytes } from "node:crypto";

export const TEXT_SHARE_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
export const TEXT_SHARE_MAX_BYTES = 50 * 1_024;
export const TEXT_SHARE_MAX_ACCOUNT_SHARES = 100;
export const TEXT_SHARE_CREATE_LIMIT = 5;
export const TEXT_SHARE_CREATE_WINDOW_MS = 15 * 60 * 1_000;
export const TEXT_SHARE_UNLOCK_LIMIT = 10;
export const TEXT_SHARE_UNLOCK_WINDOW_MS = 10 * 60 * 1_000;
export const TEXT_SHARE_ID_RE = /^[A-Za-z0-9_-]{12}$/;
const TEXT_SHARE_EDIT_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const MAX_EXPIRED_IDS_PER_CLEANUP = 100;
const RATE_LIMIT_RETENTION_MS = 24 * 60 * 60 * 1_000;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS shared_texts (
    id TEXT PRIMARY KEY CHECK (length(id) = 12),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    password_hash TEXT,
    edit_token_hash TEXT,
    updated_at TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS shared_texts_expiry_idx ON shared_texts(expires_at, id)",
  `CREATE TABLE IF NOT EXISTS shared_text_rate_limits (
    bucket_hash TEXT PRIMARY KEY CHECK (length(bucket_hash) = 64),
    window_started_at INTEGER NOT NULL,
    attempt_count INTEGER NOT NULL CHECK (attempt_count >= 1),
    updated_at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS shared_text_rate_limits_updated_idx ON shared_text_rate_limits(updated_at)",
];

const schemaPromises = new WeakMap();

function database(env) {
  const binding = env?.DB;
  if (!binding || typeof binding.prepare !== "function") throw new Error("Text Share database binding is not configured.");
  return binding;
}

function rowsFrom(result) {
  return Array.isArray(result?.results) ? result.results : [];
}

export function makeTextShareId(randomBytesImpl = randomBytes) {
  return randomBytesImpl(9).toString("base64url");
}

export function makeTextShareEditToken(randomBytesImpl = randomBytes) {
  return randomBytesImpl(32).toString("base64url");
}

export function isTextShareEditToken(value) {
  return TEXT_SHARE_EDIT_TOKEN_RE.test(String(value || ""));
}

export function hashTextShareEditToken(value) {
  return createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

export function hashTextShareRateKey(value) {
  return createHash("sha256").update(`nish-text-share-rate-v1:${String(value || "")}`, "utf8").digest("hex");
}

export function textShareUtf8Bytes(value) {
  return new TextEncoder().encode(String(value ?? "")).byteLength;
}

export async function ensureTextShareSchema(env) {
  const binding = database(env);
  const existing = schemaPromises.get(binding);
  if (existing) return existing;
  const pending = (async () => {
    for (const sql of SCHEMA) await binding.prepare(sql).run();
  })();
  schemaPromises.set(binding, pending);
  try { await pending; }
  catch (error) {
    if (schemaPromises.get(binding) === pending) schemaPromises.delete(binding);
    throw error;
  }
}

export async function insertTextShare(record, env) {
  const result = await database(env).prepare(`
    INSERT OR IGNORE INTO shared_texts
      (id, content, created_at, expires_at, password_hash, edit_token_hash, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(
    record.id,
    record.content,
    record.created_at,
    record.expires_at,
    record.password_hash ?? null,
    record.edit_token_hash ?? null,
    record.updated_at,
  ).run();
  return Number(result?.meta?.changes ?? 0) > 0;
}

export async function getTextShare(id, env) {
  return database(env).prepare(`
    SELECT id, content, created_at, expires_at, password_hash, edit_token_hash, updated_at
    FROM shared_texts WHERE id = ? LIMIT 1
  `).bind(id).first();
}

export async function listTextSharesByIds(ids, nowIso, env) {
  const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).filter(id => TEXT_SHARE_ID_RE.test(String(id || ""))))].slice(0, TEXT_SHARE_MAX_ACCOUNT_SHARES);
  if (!uniqueIds.length) return [];
  const placeholders = uniqueIds.map(() => "?").join(",");
  const result = await database(env).prepare(`
    SELECT id, content, created_at, expires_at, password_hash, edit_token_hash, updated_at
    FROM shared_texts
    WHERE id IN (${placeholders}) AND expires_at > ?
    ORDER BY created_at DESC, id DESC
  `).bind(...uniqueIds, nowIso).all();
  return rowsFrom(result);
}

export async function updateTextShare(id, { content, passwordHash, updatedAt, nowIso }, env) {
  return database(env).prepare(`
    UPDATE shared_texts
    SET content = ?, password_hash = ?, updated_at = ?
    WHERE id = ? AND expires_at > ?
    RETURNING id, content, created_at, expires_at, password_hash, edit_token_hash, updated_at
  `).bind(content, passwordHash ?? null, updatedAt, id, nowIso).first();
}

export async function expireTextShare(id, nowIso, env) {
  return database(env).prepare(`
    UPDATE shared_texts SET expires_at = ?, updated_at = ?
    WHERE id = ? AND expires_at > ?
    RETURNING id
  `).bind(nowIso, nowIso, id, nowIso).first();
}

export async function deleteTextShare(id, env) {
  const result = await database(env).prepare("DELETE FROM shared_texts WHERE id = ?").bind(id).run();
  return Number(result?.meta?.changes ?? 0) > 0;
}

export async function listExpiredTextShareIds(nowIso, env) {
  const result = await database(env).prepare(`
    SELECT id FROM shared_texts
    WHERE expires_at <= ?
    ORDER BY expires_at ASC, id ASC
    LIMIT ${MAX_EXPIRED_IDS_PER_CLEANUP}
  `).bind(nowIso).all();
  return rowsFrom(result).map(row => String(row.id || "")).filter(id => TEXT_SHARE_ID_RE.test(id));
}

export async function deleteExpiredTextShares(ids, nowIso, env) {
  const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).filter(id => TEXT_SHARE_ID_RE.test(String(id || ""))))].slice(0, MAX_EXPIRED_IDS_PER_CLEANUP);
  if (!uniqueIds.length) return [];
  const placeholders = uniqueIds.map(() => "?").join(",");
  const result = await database(env).prepare(`
    DELETE FROM shared_texts
    WHERE expires_at <= ? AND id IN (${placeholders})
    RETURNING id
  `).bind(nowIso, ...uniqueIds).all();
  return rowsFrom(result).map(row => String(row.id || "")).filter(id => TEXT_SHARE_ID_RE.test(id));
}

export async function consumeTextShareRateLimit(key, limit, windowMs, now, env) {
  const nowMs = Number(now);
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 || !Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1_000) {
    throw new RangeError("Text Share rate-limit parameters are invalid.");
  }
  const windowStartedAt = Math.floor(nowMs / windowMs) * windowMs;
  const bucketHash = hashTextShareRateKey(key);
  const row = await database(env).prepare(`
    INSERT INTO shared_text_rate_limits (bucket_hash, window_started_at, attempt_count, updated_at)
    VALUES (?, ?, 1, ?)
    ON CONFLICT(bucket_hash) DO UPDATE SET
      attempt_count = CASE
        WHEN shared_text_rate_limits.window_started_at = excluded.window_started_at
          THEN MIN(shared_text_rate_limits.attempt_count + 1, ?)
        ELSE 1
      END,
      window_started_at = excluded.window_started_at,
      updated_at = excluded.updated_at
    RETURNING attempt_count
  `).bind(bucketHash, windowStartedAt, nowMs, limit + 1).first();
  const attempts = Number(row?.attempt_count || 0);
  const limited = attempts > limit;
  return {
    limited,
    attemptCount: attempts,
    retryAfterSeconds: limited ? Math.max(1, Math.ceil((windowStartedAt + windowMs - nowMs) / 1_000)) : 0,
  };
}

export async function pruneTextShareRateLimits(olderThanMs, env) {
  return database(env).prepare("DELETE FROM shared_text_rate_limits WHERE updated_at < ?").bind(Number(olderThanMs)).run();
}

export const textShareRepository = Object.freeze({
  ensure: ensureTextShareSchema,
  insert: insertTextShare,
  get: getTextShare,
  listByIds: listTextSharesByIds,
  update: updateTextShare,
  expire: expireTextShare,
  delete: deleteTextShare,
  expiredIds: listExpiredTextShareIds,
  deleteExpired: deleteExpiredTextShares,
  consumeRateLimit: consumeTextShareRateLimit,
  pruneRateLimits: pruneTextShareRateLimits,
  rateLimitRetentionMs: RATE_LIMIT_RETENTION_MS,
});
