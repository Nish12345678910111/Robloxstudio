import { createHash } from "node:crypto";
import { Pool } from "pg";

export const AI_DATABASE_MAX_FILE_BYTES = 4 * 1024 * 1024;
export const AI_DATABASE_MAX_FILE_COUNT = 50;
export const AI_DATABASE_DEFAULT_QUOTA_BYTES = 25 * 1024 * 1024;
export const AI_DATABASE_MAX_QUOTA_BYTES = 1024 * 1024 * 1024;
export const AI_API_AUTH_FAILURE_LIMIT = 5;
export const AI_API_AUTH_WINDOW_MS = 60 * 60 * 1000;

const root = globalThis;
const poolCache = root.__nishAIDatabasePools || (root.__nishAIDatabasePools = new Map());
const schemaCache = root.__nishAIDatabaseSchemas || (root.__nishAIDatabaseSchemas = new Map());

function safePostgresUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 8_192) return "";
  try {
    const parsed = new URL(raw);
    if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname || parsed.username.length > 256 || parsed.password.length > 1_024) return "";
    return raw;
  } catch { return ""; }
}

function poolForUrl(rawUrl) {
  const connectionString = safePostgresUrl(rawUrl);
  if (!connectionString) throw new Error("This AI database connection is not configured with a valid PostgreSQL URL.");
  if (poolCache.has(connectionString)) return poolCache.get(connectionString);
  let normalizedConnectionString = connectionString;
  let ssl;
  try {
    const url = new URL(connectionString);
    const mode = url.searchParams.get("sslmode");
    if (mode) {
      url.searchParams.delete("sslmode");
      normalizedConnectionString = url.toString();
      if (mode !== "disable") ssl = { rejectUnauthorized: !["require", "prefer", "allow"].includes(mode) };
    }
  } catch {}
  const pool = new Pool({
    connectionString: normalizedConnectionString,
    ...(ssl ? { ssl } : {}),
    max: 1,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 8_000,
    query_timeout: 12_000,
    options: "-c idle_session_timeout=30s",
    application_name: "nish-ai-database-files",
    allowExitOnIdle: true,
  });
  pool.on("error", error => {
    const code = String(error?.code || "").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 40);
    console.warn("[nish ai database] idle connection error", code || "unknown");
  });
  poolCache.set(connectionString, pool);
  return pool;
}

function configuredDatabaseUrls(env = {}) {
  const numbered = Object.entries(env || {})
    .map(([key, value]) => {
      const match = key.match(/^AI_DATABASE_URL_([1-9]\d*)$/i);
      if (!match || !String(value || "").trim()) return null;
      const index = Number(match[1]);
      const url = safePostgresUrl(value);
      if (!Number.isSafeInteger(index) || index < 1 || !url) return null;
      return { index, url };
    })
    .filter(Boolean)
    .sort((a, b) => a.index - b.index);
  return numbered;
}

export function listAIDatabaseTargets(env = {}) {
  return configuredDatabaseUrls(env).map(({ index, url, legacy }) => ({
    id: `AI_Database_${index}`,
    label: `AI_Database_${index}`,
    index,
    url,
    legacy: legacy === true,
    maxFiles: AI_DATABASE_MAX_FILE_COUNT,
    maxStorageBytes: quotaForDatabase(env, index),
  }));
}

export function getAIDatabaseTarget(env, value = "AI_Database_1") {
  const raw = typeof value === "number" && Number.isSafeInteger(value)
    ? `AI_Database_${value}`
    : String(value || "AI_Database_1").trim();
  const match = raw.match(/^AI_Database_([1-9]\d*)$/);
  const index = Number(match?.[1]);
  if (!match || !Number.isSafeInteger(index)) throw Object.assign(new Error("Choose a configured AI_Database_N."), { code: "AI_DATABASE_NOT_FOUND", status: 404 });
  const target = listAIDatabaseTargets(env).find(item => item.index === index);
  if (!target) throw Object.assign(new Error("That AI database is not configured in this environment."), { code: "AI_DATABASE_NOT_FOUND", status: 404 });
  return target;
}

function quotaForDatabase(env, index) {
  const configured = Number(env?.[`AI_DATABASE_MAX_STORAGE_BYTES_${index}`] ?? env?.AI_DATABASE_MAX_STORAGE_BYTES);
  if (!Number.isSafeInteger(configured) || configured < 1_048_576) return AI_DATABASE_DEFAULT_QUOTA_BYTES;
  return Math.min(configured, AI_DATABASE_MAX_QUOTA_BYTES);
}

function fileSchemaPromise(target) {
  const key = target.url;
  if (schemaCache.has(key)) return schemaCache.get(key);
  const promise = (async () => {
    const client = await poolForUrl(key).connect();
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS nish_ai_database_files (
        id UUID PRIMARY KEY,
        filename TEXT NOT NULL,
        extension TEXT NOT NULL DEFAULT '',
        media_type TEXT NOT NULL DEFAULT 'application/octet-stream',
        file_bytes BYTEA NOT NULL,
        sha256 TEXT NOT NULL,
        extraction_mode TEXT NOT NULL DEFAULT 'storage-only',
        extraction_status TEXT NOT NULL DEFAULT 'storage_only',
        extracted_text TEXT NOT NULL DEFAULT '',
        storage_bytes BIGINT NOT NULL CHECK (storage_bytes >= 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
      await client.query("CREATE INDEX IF NOT EXISTS nish_ai_database_files_created_idx ON nish_ai_database_files(created_at DESC, id)");
      await client.query("CREATE INDEX IF NOT EXISTS nish_ai_database_files_filename_idx ON nish_ai_database_files(lower(filename))");
    } finally { client.release(); }
  })().catch(error => {
    schemaCache.delete(key);
    throw error;
  });
  schemaCache.set(key, promise);
  return promise;
}

function publicFileRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    filename: String(row.filename || "file"),
    extension: String(row.extension || ""),
    mediaType: String(row.media_type || "application/octet-stream"),
    size: Number(row.file_size ?? row.size) || 0,
    sha256: String(row.sha256 || ""),
    extractionMode: String(row.extraction_mode || "storage-only"),
    extractionStatus: String(row.extraction_status || "storage_only"),
    extractedCharacters: Number(row.extracted_chars ?? 0) || 0,
    createdAt: row.created_at ?? null,
    storageBytes: Number(row.storage_bytes) || 0,
  };
}

export async function listAIDatabaseFiles(targetValue, env) {
  const target = typeof targetValue === "string" ? getAIDatabaseTarget(env, targetValue) : targetValue;
  await fileSchemaPromise(target);
  const client = await poolForUrl(target.url).connect();
  try {
    const [filesResult, usageResult, sizeResult] = await Promise.all([
      client.query(`SELECT id,filename,extension,media_type,octet_length(file_bytes)::integer AS file_size,sha256,
          extraction_mode,extraction_status,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes
        FROM nish_ai_database_files ORDER BY created_at DESC,id DESC LIMIT $1`, [target.maxFiles]),
      client.query(`SELECT count(*)::integer AS file_count,COALESCE(sum(storage_bytes),0)::bigint AS storage_bytes FROM nish_ai_database_files`),
      client.query("SELECT pg_database_size(current_database())::bigint AS database_size_bytes").catch(() => ({ rows: [{ database_size_bytes: null }] })),
    ]);
    const fileCount = Number(usageResult.rows[0]?.file_count) || 0;
    const storageBytes = Number(usageResult.rows[0]?.storage_bytes) || 0;
    const maxStorageBytes = Number(target.maxStorageBytes) || AI_DATABASE_DEFAULT_QUOTA_BYTES;
    return {
      files: filesResult.rows.map(publicFileRow),
      fileCount,
      storageBytes,
      maxFiles: target.maxFiles,
      maxStorageBytes,
      fileStorageRemainingBytes: Math.max(0, maxStorageBytes - storageBytes),
      databaseSizeBytes: sizeResult.rows[0]?.database_size_bytes === null ? null : Number(sizeResult.rows[0]?.database_size_bytes) || 0,
      storageLimitSource: env?.[`AI_DATABASE_MAX_STORAGE_BYTES_${target.index}`] || env?.AI_DATABASE_MAX_STORAGE_BYTES ? "configured" : "application-file-vault-default",
    };
  } finally { client.release(); }
}

export async function saveAIDatabaseFile(targetValue, file, env) {
  const target = typeof targetValue === "string" ? getAIDatabaseTarget(env, targetValue) : targetValue;
  if (!file || !(file.bytes instanceof Uint8Array) || !file.bytes.byteLength || file.bytes.byteLength > AI_DATABASE_MAX_FILE_BYTES) {
    throw Object.assign(new Error(`Files must contain 1 byte to ${AI_DATABASE_MAX_FILE_BYTES / (1024 * 1024)} MiB.`), { code: "AI_DATABASE_FILE_TOO_LARGE", status: 413 });
  }
  await fileSchemaPromise(target);
  const client = await poolForUrl(target.url).connect();
  let inTransaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-files:${target.index}:${createHash("sha256").update(target.url).digest("hex")}`]);
    const { rows } = await client.query("SELECT count(*)::integer AS file_count,COALESCE(sum(storage_bytes),0)::bigint AS storage_bytes FROM nish_ai_database_files");
    const fileCount = Number(rows[0]?.file_count) || 0;
    const storageBytes = Number(rows[0]?.storage_bytes) || 0;
    if (fileCount >= target.maxFiles) throw Object.assign(new Error(`This AI database's file vault is full (${target.maxFiles} files). Delete an older file first.`), { code: "AI_DATABASE_FILE_COUNT_QUOTA", status: 409 });
    if (storageBytes + file.storageBytes > target.maxStorageBytes) throw Object.assign(new Error("This AI database's file vault is full. Delete an older file or upload a smaller file."), { code: "AI_DATABASE_FILE_QUOTA", status: 409 });
    const result = await client.query(`INSERT INTO nish_ai_database_files
        (id,filename,extension,media_type,file_bytes,sha256,extraction_mode,extraction_status,extracted_text,storage_bytes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING id,filename,extension,media_type,octet_length(file_bytes)::integer AS file_size,sha256,
        extraction_mode,extraction_status,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes`,
      [file.id, file.filename, file.extension, file.mediaType, Buffer.from(file.bytes), file.sha256, file.extractionMode, file.extractionStatus, file.extractedText, file.storageBytes]);
    await client.query("COMMIT");
    inTransaction = false;
    return publicFileRow(result.rows[0]);
  } catch (error) {
    releaseError = error?.code && /^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error.code)) ? error : undefined;
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function getAIDatabaseFile(targetValue, fileId, env) {
  const target = typeof targetValue === "string" ? getAIDatabaseTarget(env, targetValue) : targetValue;
  await fileSchemaPromise(target);
  const client = await poolForUrl(target.url).connect();
  try {
    const { rows } = await client.query(`SELECT id,filename,extension,media_type,file_bytes,sha256,extraction_mode,extraction_status,
        extracted_text,octet_length(file_bytes)::integer AS file_size,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes
      FROM nish_ai_database_files WHERE id=$1 LIMIT 1`, [fileId]);
    const row = rows[0];
    return row ? { ...publicFileRow(row), bytes: row.file_bytes instanceof Uint8Array ? row.file_bytes : new Uint8Array(row.file_bytes || []), extractedText: String(row.extracted_text || "") } : null;
  } finally { client.release(); }
}

export async function findAIDatabaseFileByName(targetValue, filename, env) {
  const target = typeof targetValue === "string" ? getAIDatabaseTarget(env, targetValue) : targetValue;
  await fileSchemaPromise(target);
  const client = await poolForUrl(target.url).connect();
  try {
    const { rows } = await client.query(`SELECT id,filename,extension,media_type,file_bytes,sha256,extraction_mode,extraction_status,
        extracted_text,octet_length(file_bytes)::integer AS file_size,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes
      FROM nish_ai_database_files WHERE lower(filename)=lower($1) ORDER BY created_at DESC,id DESC LIMIT 1`, [filename]);
    const row = rows[0];
    return row ? { ...publicFileRow(row), bytes: row.file_bytes instanceof Uint8Array ? row.file_bytes : new Uint8Array(row.file_bytes || []), extractedText: String(row.extracted_text || "") } : null;
  } finally { client.release(); }
}

export async function searchAIDatabaseFiles(targetValue, queryValue, env, { limit = 6, textChars = 1_200 } = {}) {
  const target = typeof targetValue === "string" ? getAIDatabaseTarget(env, targetValue) : targetValue;
  const queryText = String(queryValue || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 160);
  if (!queryText) throw new Error("Provide a filename or keyword to search for.");
  const terms = [...new Set(queryText.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(term => term.length >= 2).slice(0, 10))];
  if (!terms.length) terms.push(queryText.toLowerCase());
  await fileSchemaPromise(target);
  const client = await poolForUrl(target.url).connect();
  try {
    const { rows } = await client.query(`WITH file_matches AS (
        SELECT id,filename,extension,media_type,octet_length(file_bytes)::integer AS file_size,sha256,extraction_mode,extraction_status,
          left(extracted_text,$2) AS text_preview,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes,
          (SELECT count(*)::integer FROM unnest($4::text[]) AS tokens(term) WHERE position(term in lower(filename))>0) AS filename_matches,
          (SELECT count(*)::integer FROM unnest($4::text[]) AS tokens(term) WHERE position(term in lower(extracted_text))>0) AS text_matches
        FROM nish_ai_database_files
        WHERE EXISTS (SELECT 1 FROM unnest($4::text[]) AS tokens(term) WHERE position(term in lower(filename))>0 OR position(term in lower(extracted_text))>0)
      )
      SELECT * FROM file_matches
      ORDER BY CASE WHEN lower(filename)=lower($1) THEN 0 ELSE 1 END,filename_matches DESC,text_matches DESC,created_at DESC,id DESC
      LIMIT $3`, [queryText, Math.max(100, Math.min(4_000, Math.floor(Number(textChars) || 1_200))), Math.max(1, Math.min(20, Math.floor(Number(limit) || 6))), terms]);
    return rows.map(row => ({
      ...publicFileRow(row),
      database: target.id,
      textPreview: String(row.text_preview || "").slice(0, 4_000),
      filenameMatches: Number(row.filename_matches) || 0,
      contentMatches: Number(row.text_matches) || 0,
    }));
  } finally { client.release(); }
}

export async function deleteAIDatabaseFile(targetValue, fileId, env) {
  const target = typeof targetValue === "string" ? getAIDatabaseTarget(env, targetValue) : targetValue;
  await fileSchemaPromise(target);
  const client = await poolForUrl(target.url).connect();
  try {
    const { rows } = await client.query("DELETE FROM nish_ai_database_files WHERE id=$1 RETURNING id", [fileId]);
    return Boolean(rows[0]);
  } finally { client.release(); }
}

const API_AUTH_DDL = `CREATE TABLE IF NOT EXISTS nish_ai_api_auth_attempts (
  address_hash TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL,
  failure_count INTEGER NOT NULL CHECK (failure_count BETWEEN 0 AND ${AI_API_AUTH_FAILURE_LIMIT}),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

function primaryDatabaseUrl(env = {}) {
  const primary = safePostgresUrl(env?.AIVEN_DATABASE_URL || env?.DATABASE_URL || "");
  if (primary) return primary;
  const firstConfigured = configuredDatabaseUrls(env)[0]?.url;
  return firstConfigured || "";
}

function normalizedAddress(address) {
  const value = String(address || "").trim().slice(0, 128);
  return value && !/[\u0000-\u0020\u007f]/.test(value) ? value : "unknown";
}

export async function recordAIApiAuthenticationAttempt(address, valid, env = {}, now = Date.now()) {
  const connectionString = primaryDatabaseUrl(env);
  if (!connectionString) throw new Error("AI API authentication storage is not configured.");
  const addressHash = createHash("sha256").update(normalizedAddress(address), "utf8").digest("hex");
  const client = await poolForUrl(connectionString).connect();
  let inTransaction = false;
  try {
    await client.query(API_AUTH_DDL);
    await client.query("BEGIN");
    inTransaction = true;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-api-auth:${addressHash}`]);
    const { rows } = await client.query("SELECT window_started_at,failure_count,locked_until FROM nish_ai_api_auth_attempts WHERE address_hash=$1 FOR UPDATE", [addressHash]);
    const existing = rows[0];
    const nowMs = Number(now) || Date.now();
    const nowDate = new Date(nowMs);
    const currentLock = existing?.locked_until ? new Date(existing.locked_until).getTime() : 0;
    if (currentLock > nowMs) {
      await client.query("COMMIT");
      inTransaction = false;
      return { allowed: false, locked: true, retryAfterSeconds: Math.max(1, Math.ceil((currentLock - nowMs) / 1_000)), failures: AI_API_AUTH_FAILURE_LIMIT };
    }
    if (valid === true) {
      await client.query("DELETE FROM nish_ai_api_auth_attempts WHERE address_hash=$1", [addressHash]);
      await client.query("COMMIT");
      inTransaction = false;
      return { allowed: true, locked: false, retryAfterSeconds: 0, failures: 0 };
    }
    const existingStart = existing?.window_started_at ? new Date(existing.window_started_at).getTime() : 0;
    const inWindow = existingStart > 0 && nowMs - existingStart < AI_API_AUTH_WINDOW_MS;
    const windowStart = inWindow ? new Date(existingStart) : nowDate;
    const failures = (inWindow ? Number(existing?.failure_count) || 0 : 0) + 1;
    const lockUntil = failures >= AI_API_AUTH_FAILURE_LIMIT ? new Date(nowMs + AI_API_AUTH_WINDOW_MS) : null;
    await client.query(`INSERT INTO nish_ai_api_auth_attempts(address_hash,window_started_at,failure_count,locked_until,updated_at)
      VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(address_hash) DO UPDATE SET window_started_at=EXCLUDED.window_started_at,
        failure_count=EXCLUDED.failure_count,locked_until=EXCLUDED.locked_until,updated_at=EXCLUDED.updated_at`,
    [addressHash, windowStart, Math.min(failures, AI_API_AUTH_FAILURE_LIMIT), lockUntil, nowDate]);
    await client.query("COMMIT");
    inTransaction = false;
    return {
      allowed: !lockUntil,
      locked: Boolean(lockUntil),
      retryAfterSeconds: lockUntil ? AI_API_AUTH_WINDOW_MS / 1_000 : 0,
      failures: Math.min(failures, AI_API_AUTH_FAILURE_LIMIT),
    };
  } catch (error) {
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
}
