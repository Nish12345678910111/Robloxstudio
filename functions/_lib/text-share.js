import { createHash, randomBytes } from "node:crypto";

export const TEXT_SHARE_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
export const TEXT_SHARE_MAX_BYTES = 50 * 1_024;
export const TEXT_SHARE_MAX_ACCOUNT_SHARES = 100;
export const TEXT_SHARE_CREATE_LIMIT = 5;
export const TEXT_SHARE_CREATE_WINDOW_MS = 15 * 60 * 1_000;
export const TEXT_SHARE_LIST_LIMIT = 30;
export const TEXT_SHARE_LIST_WINDOW_MS = 15 * 60 * 1_000;
export const TEXT_SHARE_PREVIEW_MAX_LINES = 60;
export const TEXT_SHARE_PREVIEW_MAX_CHARS = 4_096;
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
  `CREATE TABLE IF NOT EXISTS shared_text_metadata (
    id TEXT PRIMARY KEY,
    expires_at TEXT NOT NULL,
    preview TEXT NOT NULL DEFAULT '',
    preview_truncated INTEGER NOT NULL DEFAULT 0 CHECK (preview_truncated IN (0, 1)),
    burn_after_read INTEGER NOT NULL DEFAULT 0 CHECK (burn_after_read IN (0, 1)),
    burned_at TEXT
  )`,
  `CREATE TRIGGER IF NOT EXISTS shared_text_metadata_cleanup
    AFTER DELETE ON shared_texts
    BEGIN
      DELETE FROM shared_text_metadata WHERE id = OLD.id AND burned_at IS NULL;
    END`,
  `CREATE TABLE IF NOT EXISTS shared_text_recipient_reads (
    share_id TEXT NOT NULL CHECK (length(share_id) = 12),
    recipient_hash TEXT NOT NULL CHECK (length(recipient_hash) = 64),
    consumed_at TEXT NOT NULL,
    PRIMARY KEY (share_id, recipient_hash)
  )`,
  `CREATE TRIGGER IF NOT EXISTS shared_text_recipient_reads_cleanup
    AFTER DELETE ON shared_texts
    BEGIN
      DELETE FROM shared_text_recipient_reads WHERE share_id = OLD.id;
    END`,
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

export function makeTextShareRecipientToken(randomBytesImpl = randomBytes) {
  return randomBytesImpl(32).toString("base64url");
}

export function hashTextShareRecipient(kind, recipientId, shareId) {
  const identityKind = kind === "account" ? "account" : kind === "browser" ? "browser" : "";
  const id = String(shareId || "");
  const value = String(recipientId || "");
  if (!identityKind || !TEXT_SHARE_ID_RE.test(id) || !value) throw new TypeError("Text Share recipient identity is invalid.");
  return createHash("sha256")
    .update(`nish-text-share-recipient-v1:${identityKind}:${id}:${value}`, "utf8")
    .digest("hex");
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

export function makeTextSharePreview(value) {
  const lines = String(value ?? "").replace(/\r\n?/g, "\n").split("\n");
  let preview = lines.slice(0, TEXT_SHARE_PREVIEW_MAX_LINES).join("\n");
  let truncated = lines.length > TEXT_SHARE_PREVIEW_MAX_LINES;
  const characters = Array.from(preview);
  if (characters.length > TEXT_SHARE_PREVIEW_MAX_CHARS) {
    preview = characters.slice(0, TEXT_SHARE_PREVIEW_MAX_CHARS).join("");
    truncated = true;
  }
  return { preview, preview_truncated: truncated ? 1 : 0 };
}

function validTextShareIds(ids, maximum = TEXT_SHARE_MAX_ACCOUNT_SHARES) {
  return [...new Set((Array.isArray(ids) ? ids : []).filter(id => TEXT_SHARE_ID_RE.test(String(id || ""))))].slice(0, maximum);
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
  const binding = database(env);
  const preview = makeTextSharePreview(record.content);
  const statements = [
    binding.prepare(`
      INSERT OR IGNORE INTO shared_texts
        (id, content, created_at, expires_at, password_hash, edit_token_hash, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      RETURNING id
    `).bind(
      record.id,
      record.content,
      record.created_at,
      record.expires_at,
      record.password_hash ?? null,
      record.edit_token_hash ?? null,
      record.updated_at,
    ),
    binding.prepare(`
      INSERT INTO shared_text_metadata (id, expires_at, preview, preview_truncated, burn_after_read)
      SELECT ?, ?, ?, ?, ? WHERE changes() > 0
      ON CONFLICT(id) DO NOTHING
    `).bind(record.id, record.expires_at, preview.preview, preview.preview_truncated, record.burn_after_read ? 1 : 0),
  ];
  const results = await binding.batch(statements);
  return rowsFrom(results?.[0]).length > 0 || Number(results?.[0]?.meta?.changes ?? 0) > 0;
}

export async function getTextShare(id, env, nowIso = new Date().toISOString()) {
  return database(env).prepare(`
    SELECT
      share.id,
      share.content,
      COALESCE(metadata.preview, '') AS preview,
      COALESCE(metadata.preview_truncated, 0) AS preview_truncated,
      COALESCE(metadata.burn_after_read, 0) AS burn_after_read,
      COALESCE(metadata.burned_at, '') AS burned_at,
      share.created_at,
      share.expires_at,
      share.password_hash,
      share.edit_token_hash,
      share.updated_at,
      0 AS is_burned
    FROM shared_texts AS share
    LEFT JOIN shared_text_metadata AS metadata ON metadata.id = share.id
    WHERE share.id = ?
    UNION ALL
    SELECT id, '' AS content, preview, preview_truncated, burn_after_read, burned_at,
      '' AS created_at, expires_at, NULL AS password_hash, NULL AS edit_token_hash,
      burned_at AS updated_at, 1 AS is_burned
    FROM shared_text_metadata
    WHERE id = ? AND burned_at IS NOT NULL AND expires_at > ?
    LIMIT 1
  `).bind(id, id, nowIso).first();
}

function ownerPreviewSelect({ includeEditToken = false } = {}) {
  return `
    SELECT
      share.id,
      CASE WHEN metadata.id IS NULL THEN share.content ELSE metadata.preview END AS preview,
      COALESCE(metadata.preview_truncated, 0) AS preview_truncated,
      COALESCE(metadata.burn_after_read, 0) AS burn_after_read,
      share.created_at,
      share.expires_at,
      share.password_hash,
      ${includeEditToken ? "share.edit_token_hash," : ""}
      share.updated_at
    FROM shared_texts AS share
    LEFT JOIN shared_text_metadata AS metadata ON metadata.id = share.id
  `;
}

export async function listTextSharesByIds(ids, nowIso, env) {
  const uniqueIds = validTextShareIds(ids);
  if (!uniqueIds.length) return [];
  const placeholders = uniqueIds.map(() => "?").join(",");
  const result = await database(env).prepare(`
    ${ownerPreviewSelect()}
    WHERE share.id IN (${placeholders}) AND share.expires_at > ?
      AND COALESCE(metadata.burned_at, '') = ''
    ORDER BY share.created_at DESC, share.id DESC
  `).bind(...uniqueIds, nowIso).all();
  return rowsFrom(result);
}

export async function listOwnedTextSharePreviewsByIds(ids, nowIso, env) {
  const uniqueIds = validTextShareIds(ids);
  if (!uniqueIds.length) return [];
  const placeholders = uniqueIds.map(() => "?").join(",");
  const result = await database(env).prepare(`
    ${ownerPreviewSelect({ includeEditToken: true })}
    WHERE share.id IN (${placeholders}) AND share.expires_at > ?
      AND COALESCE(metadata.burned_at, '') = ''
    ORDER BY share.created_at DESC, share.id DESC
  `).bind(...uniqueIds, nowIso).all();
  return rowsFrom(result);
}

export async function updateTextShare(id, { content, passwordHash, updatedAt, nowIso, burnAfterRead = false }, env) {
  const binding = database(env);
  const preview = makeTextSharePreview(content);
  const results = await binding.batch([
    binding.prepare(`
      UPDATE shared_texts
      SET content = ?, password_hash = ?, updated_at = ?
      WHERE id = ? AND expires_at > ?
        AND NOT EXISTS (SELECT 1 FROM shared_text_metadata WHERE id = ? AND burned_at IS NOT NULL)
      RETURNING id
    `).bind(content, passwordHash ?? null, updatedAt, id, nowIso, id),
    binding.prepare(`
      INSERT INTO shared_text_metadata (id, expires_at, preview, preview_truncated, burn_after_read)
      SELECT ?, (SELECT expires_at FROM shared_texts WHERE id = ?), ?, ?, ? WHERE changes() > 0
      ON CONFLICT(id) DO UPDATE SET
        expires_at = excluded.expires_at,
        preview = excluded.preview,
        preview_truncated = excluded.preview_truncated,
        burn_after_read = excluded.burn_after_read
    `).bind(id, id, preview.preview, preview.preview_truncated, burnAfterRead ? 1 : 0),
  ]);
  const updated = rowsFrom(results?.[0])[0];
  const changed = Number(results?.[0]?.meta?.changes ?? 0) > 0;
  if (!updated && !changed) return null;
  return getTextShare(id, env);
}

export async function consumeTextShareRecipientRead(id, recipientHash, nowIso, env, expectedUpdatedAt = "") {
  const shareId = String(id || "");
  const hash = String(recipientHash || "");
  if (!TEXT_SHARE_ID_RE.test(shareId) || !/^[a-f0-9]{64}$/i.test(hash)) {
    throw new TypeError("Text Share recipient read identity is invalid.");
  }
  const result = await database(env).prepare(`
    INSERT INTO shared_text_recipient_reads (share_id, recipient_hash, consumed_at)
    SELECT ?, ?, ?
    WHERE EXISTS (
      SELECT 1 FROM shared_text_metadata
      WHERE id = ? AND burn_after_read = 1 AND burned_at IS NULL
    ) AND EXISTS (
      SELECT 1 FROM shared_texts
      WHERE id = ? AND expires_at > ? AND updated_at = ?
    )
    ON CONFLICT(share_id, recipient_hash) DO NOTHING
    RETURNING share_id
  `).bind(shareId, hash, nowIso, shareId, shareId, nowIso, expectedUpdatedAt).first();
  return String(result?.share_id || "") === shareId;
}

export async function hasTextShareRecipientRead(id, recipientHash, env) {
  const shareId = String(id || "");
  const hash = String(recipientHash || "");
  if (!TEXT_SHARE_ID_RE.test(shareId) || !/^[a-f0-9]{64}$/i.test(hash)) return false;
  const result = await database(env).prepare(`
    SELECT 1 AS already_read FROM shared_text_recipient_reads
    WHERE share_id = ? AND recipient_hash = ?
    LIMIT 1
  `).bind(shareId, hash).first();
  return Boolean(result);
}

export async function pruneBurnedTextShareMetadata(olderThanIso, env) {
  return database(env).prepare(`
    DELETE FROM shared_text_metadata WHERE burned_at IS NOT NULL AND expires_at <= ?
  `).bind(olderThanIso).run();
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
  listOwnedPreviewsByIds: listOwnedTextSharePreviewsByIds,
  update: updateTextShare,
  consumeRecipientRead: consumeTextShareRecipientRead,
  hasRecipientRead: hasTextShareRecipientRead,
  expire: expireTextShare,
  delete: deleteTextShare,
  expiredIds: listExpiredTextShareIds,
  deleteExpired: deleteExpiredTextShares,
  consumeRateLimit: consumeTextShareRateLimit,
  pruneRateLimits: pruneTextShareRateLimits,
  pruneBurnedMetadata: pruneBurnedTextShareMetadata,
  rateLimitRetentionMs: RATE_LIMIT_RETENTION_MS,
});
