import { createHash } from "node:crypto";
import { Pool } from "pg";
import { AI_FILE_MAX_EXTRACTED_BYTES, aiFileContextText } from "./ai-file-extract.js";
import { AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES, AI_DATABASE_MAX_FILE_BYTES, AI_DATABASE_UPLOAD_CHUNK_BYTES, formatByteLimit } from "./file-limits.js";

export { AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES, AI_DATABASE_MAX_FILE_BYTES, AI_DATABASE_UPLOAD_CHUNK_BYTES } from "./file-limits.js";
export const AI_DATABASE_UPLOAD_TTL_SECONDS = 30 * 60;
export const AI_DATABASE_MAX_FILE_COUNT = 50;
export const AI_DATABASE_DEFAULT_QUOTA_BYTES = 25 * 1024 * 1024;
export const AI_DATABASE_MAX_QUOTA_BYTES = 25 * 1024 * 1024;
export const AI_DATABASE_MAX_MEMORY_NOTES = 20;
export const AI_DATABASE_MAX_MEMORY_CHARS = 10_000;
export const AI_DATABASE_MAX_MEMORY_NOTE_CHARS = 500;
export const AI_API_AUTH_FAILURE_LIMIT = 5;
export const AI_API_AUTH_DISTRIBUTED_FAILURE_LIMIT = 25;
export const AI_API_AUTH_WINDOW_MS = 60 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const root = globalThis;
const poolCache = root.__nishAIDatabasePools || (root.__nishAIDatabasePools = new Map());
const schemaCache = root.__nishAIDatabaseSchemas || (root.__nishAIDatabaseSchemas = new Map());
const schemaPreparationRuns = root.__nishAIDatabaseSchemaPreparationRuns || (root.__nishAIDatabaseSchemaPreparationRuns = new Map());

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

const DATABASE_CONNECTION_RETRY_ATTEMPTS = 2;

function isRetryableDatabaseConnectionError(error) {
  const code = String(error?.code || "").toUpperCase();
  if (/^08[A-Z0-9]{3}$/.test(code) || ["57P01", "57P02", "57P03"].includes(code)) return true;
  if (/^(?:ECONN|ETIMEDOUT|ETIME|EPIPE|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)/.test(code)) return true;
  const message = String(error?.message || "").toLowerCase();
  return [
    "connection terminated", "connection timeout", "server closed the connection",
    "socket hang up", "econnreset", "econnrefused", "timed out", "broken pipe",
  ].some(fragment => message.includes(fragment));
}

function isRetryableSchemaPreparationError(error) {
  return isRetryableDatabaseConnectionError(error) || String(error?.code || "").toUpperCase() === "55P03";
}

function retryableErrorCode(error) {
  return String(error?.code || "unknown").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 40) || "unknown";
}

async function waitForDatabaseRetry(attempt) {
  await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
}

/** Retry only safe reads, discarding a connection that returned a protocol/network error. */
async function withAIDatabaseClient(databaseUrl, operation) {
  let lastError;
  for (let attempt = 0; attempt < DATABASE_CONNECTION_RETRY_ATTEMPTS; attempt++) {
    let client;
    let releaseError;
    try {
      client = await poolForUrl(databaseUrl).connect();
      return await operation(client);
    } catch (error) {
      lastError = error;
      if (!isRetryableDatabaseConnectionError(error)) throw error;
      releaseError = error;
      if (attempt + 1 >= DATABASE_CONNECTION_RETRY_ATTEMPTS) throw error;
      console.warn("[nish ai database] retrying safe database read after connection failure", retryableErrorCode(error));
    } finally {
      if (client) client.release(releaseError);
    }
    await waitForDatabaseRetry(attempt);
  }
  throw lastError;
}

function configuredDatabaseUrls(env = {}) {
  return Object.entries(env || {})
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
}

function quotaForDatabase(env, index) {
  const configured = Number(env?.[`AI_DATABASE_MAX_STORAGE_BYTES_${index}`] ?? env?.AI_DATABASE_MAX_STORAGE_BYTES);
  if (!Number.isSafeInteger(configured) || configured < 1_048_576) return AI_DATABASE_DEFAULT_QUOTA_BYTES;
  return Math.min(configured, AI_DATABASE_MAX_QUOTA_BYTES);
}

export function listAIDatabaseTargets(env = {}) {
  return configuredDatabaseUrls(env).map(({ index, url }) => ({
    id: `AI_Database_${index}`,
    label: `AI_Database_${index}`,
    index,
    url,
    maxFiles: AI_DATABASE_MAX_FILE_COUNT,
    maxStorageBytes: quotaForDatabase(env, index),
  }));
}

/** Probe configured private-file targets without schema changes or user data reads. */
export async function probeAIDatabaseAvailability(env = {}) {
  const targets = listAIDatabaseTargets(env);
  if (!targets.length) return Object.freeze({ status: "not_configured" });
  const checks = await Promise.all(targets.map(async target => {
    let client;
    let releaseError;
    try {
      client = await poolForUrl(target.url).connect();
      await client.query("SELECT 1");
      return true;
    } catch (error) {
      if (isRetryableDatabaseConnectionError(error)) releaseError = error;
      return false;
    } finally {
      if (client) client.release(releaseError);
    }
  }));
  const healthy = checks.filter(Boolean).length;
  return Object.freeze({
    status: healthy === checks.length ? "available" : healthy > 0 ? "degraded" : "unavailable",
  });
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

function resolveTarget(targetValue, env) {
  if (typeof targetValue === "string" || typeof targetValue === "number") return getAIDatabaseTarget(env, targetValue);
  if (targetValue && Number.isSafeInteger(targetValue.index) && targetValue.index > 0 && safePostgresUrl(targetValue.url)) return targetValue;
  throw Object.assign(new Error("Choose a configured AI_Database_N."), { code: "AI_DATABASE_NOT_FOUND", status: 404 });
}

function requireAccountOwner(userId) {
  const owner = String(userId || "").trim();
  if (!UUID_RE.test(owner)) {
    throw Object.assign(new Error("A signed-in Nish account is required to access this AI database."), {
      code: "AI_DATABASE_ACCOUNT_REQUIRED",
      status: 401,
    });
  }
  return owner;
}

function schemaConflict(tableName) {
  return Object.assign(new Error(`The configured PostgreSQL database has an incompatible public.${tableName} schema. No schema or data was changed.`), {
    code: "AI_DATABASE_SCHEMA_CONFLICT",
    status: 409,
  });
}

function migrationConflict(tableName) {
  return Object.assign(new Error(`Existing owned data conflicts with public.${tableName}; the migration was rolled back without replacing or deleting records.`), {
    code: "AI_DATABASE_MIGRATION_CONFLICT",
    status: 409,
  });
}

const FILE_COLUMNS = Object.freeze({
  id: { type: "uuid", notNull: true },
  user_id: { type: "uuid", notNull: true },
  filename: { type: "text", notNull: true },
  extension: { type: "text", notNull: true },
  media_type: { type: "text", notNull: true },
  file_bytes: { type: "bytea", notNull: true },
  sha256: { type: "text", notNull: true },
  extraction_mode: { type: "text", notNull: true },
  extraction_status: { type: "text", notNull: true },
  extracted_text: { type: "text", notNull: true },
  storage_bytes: { type: "int8", notNull: true },
  created_at: { type: "timestamptz", notNull: true, requireDefault: true },
});
const MEMORY_COLUMNS = Object.freeze({
  user_id: { type: "uuid", notNull: true },
  note: { type: "text", notNull: true },
  created_at: { type: "timestamptz", notNull: true, requireDefault: true },
});
const UPLOAD_COLUMNS = Object.freeze({
  id: { type: "uuid", notNull: true },
  user_id: { type: "uuid", notNull: true },
  filename: { type: "text", notNull: true },
  extension: { type: "text", notNull: true },
  media_type: { type: "text", notNull: true },
  expected_size: { type: "int4", notNull: true },
  upload_bytes: { type: "bytea", notNull: true },
  created_at: { type: "timestamptz", notNull: true, requireDefault: true },
  expires_at: { type: "timestamptz", notNull: true },
});
const MIGRATION_COLUMNS = Object.freeze({
  name: { type: "text", notNull: true },
  completed_at: { type: "timestamptz", notNull: true, requireDefault: true },
});
const FILE_MIGRATION_COLUMNS = Object.freeze({
  source_name: { type: "text", notNull: true },
  status: { type: "text", notNull: true },
  cursor_id: { type: "uuid", notNull: false },
  migrated_count: { type: "int8", notNull: true },
  pending_count: { type: "int8", notNull: true },
  pending_reason: { type: "text", notNull: true },
  updated_at: { type: "timestamptz", notNull: true, requireDefault: true },
});
const PIN_COLUMNS = Object.freeze({
  user_id: { type: "uuid", notNull: true },
  file_id: { type: "uuid", notNull: true },
  created_at: { type: "timestamptz", notNull: true, requireDefault: true },
});
const AI_DATABASE_TABLE = "ai_database";
const FILE_MIGRATION_TABLE = "nish_ai_manager_file_migrations";
const FILE_MIGRATION_SOURCES = Object.freeze(["files", "nish_ai_files_cloudphone", "nish_ai_database_files"]);
const FILE_MIGRATION_BATCH_ROWS = 8;
const FILE_MIGRATION_BATCH_BYTES = 32 * 1024 * 1024;
const AI_DATABASE_MAX_PINS = 10;
const AI_DATABASE_PIN_TEXT_CHARS = 3_000;
const AI_DATABASE_PIN_TOTAL_TEXT_CHARS = 24_000;

function typeMatches(column, expected) {
  return String(column?.udt_name || "").toLowerCase() === expected;
}

async function inspectTable(client, tableName) {
  const relation = await client.query(`SELECT c.relkind AS relkind
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=$1 LIMIT 1`, [tableName]);
  const relkind = relation.rows[0]?.relkind;
  if (!relkind) return null;
  const columns = await client.query(`SELECT column_name,udt_name,is_nullable,column_default,is_identity,is_generated
    FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [tableName]);
  return { relkind, columns: new Map(columns.rows.map(column => [String(column.column_name), column])) };
}

async function uniqueConstraintColumns(client, tableName) {
  const result = await client.query(`SELECT array_agg(a.attname::text ORDER BY key_column.ordinality) AS key_columns
    FROM pg_catalog.pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS key_column(attnum,ordinality)
    JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=key_column.attnum
    WHERE c.conrelid=to_regclass($1) AND c.contype IN ('p','u')
    GROUP BY c.oid`, [`public.${tableName}`]);
  return result.rows.map(row => Array.isArray(row.key_columns) ? row.key_columns.map(String) : []);
}

async function requireCompatibleTable(client, tableName, specification, uniqueKeys) {
  const table = await inspectTable(client, tableName);
  if (!table) return false;
  if (!["r", "p"].includes(table.relkind)) throw schemaConflict(tableName);
  for (const [name, expected] of Object.entries(specification)) {
    const column = table.columns.get(name);
    if (!column || !typeMatches(column, expected.type) || (expected.notNull && column.is_nullable !== "NO")) throw schemaConflict(tableName);
    const generated = column.is_identity === "YES" || (column.is_generated && column.is_generated !== "NEVER");
    if (expected.requireDefault && column.column_default == null && !generated) throw schemaConflict(tableName);
  }
  for (const [name, column] of table.columns) {
    if (specification[name]) continue;
    const generated = column.is_identity === "YES" || (column.is_generated && column.is_generated !== "NEVER");
    if (column.is_nullable === "NO" && column.column_default == null && !generated) throw schemaConflict(tableName);
  }
  const constraints = await uniqueConstraintColumns(client, tableName);
  if (!uniqueKeys.every(key => constraints.some(columns => columns.length === key.length && columns.every((name, index) => name === key[index])))) throw schemaConflict(tableName);
  return true;
}

async function isCompatibleLegacyTable(client, tableName, specification) {
  const table = await inspectTable(client, tableName);
  if (!table || !["r", "p"].includes(table.relkind)) return null;
  for (const [name, expected] of Object.entries(specification)) {
    const column = table.columns.get(name);
    if (!column || !typeMatches(column, expected.type)) return null;
  }
  return table;
}

const MIGRATION_TABLE = "nish_ai_manager_schema_migrations";

async function migrationComplete(client, name) {
  const { rows } = await client.query(`SELECT name FROM public.${MIGRATION_TABLE} WHERE name=$1 LIMIT 1`, [name]);
  return rows.length > 0;
}

async function markMigrationComplete(client, name) {
  await client.query(`INSERT INTO public.${MIGRATION_TABLE}(name) VALUES($1) ON CONFLICT(name) DO NOTHING`, [name]);
}

function legacyVisibility(table) {
  return table?.columns?.has("deleted_at") ? " AND source.deleted_at IS NULL" : "";
}

const FILE_COPY_COLUMNS = "id,user_id,filename,extension,media_type,file_bytes,sha256,extraction_mode,extraction_status,extracted_text,storage_bytes,created_at";
const LEGACY_OBJECT_REFERENCE_COLUMNS = new Set(["bucket_key", "object_key", "r2_key", "storage_key", "storage_url", "file_url", "download_url"]);

function migrationReasonText(value) {
  const reason = String(value || "").replace(/[\\r\\n\\t]+/g, " ").trim();
  return reason.slice(0, 240);
}

async function writeFileMigrationState(client, sourceName, state) {
  await client.query(`INSERT INTO public.${FILE_MIGRATION_TABLE}
      (source_name,status,cursor_id,migrated_count,pending_count,pending_reason,updated_at)
    VALUES($1,$2,$3,$4,$5,$6,now())
    ON CONFLICT(source_name) DO UPDATE SET status=EXCLUDED.status,cursor_id=EXCLUDED.cursor_id,
      migrated_count=EXCLUDED.migrated_count,pending_count=EXCLUDED.pending_count,
      pending_reason=EXCLUDED.pending_reason,updated_at=now()`, [
    sourceName,
    state.status,
    state.cursorId || null,
    Math.max(0, Number(state.migratedCount) || 0),
    Math.max(0, Number(state.pendingCount) || 0),
    migrationReasonText(state.pendingReason),
  ]);
}

async function targetFileMatchesLegacySource(client, sourceName, fileId) {
  const { rows } = await client.query(`SELECT
      target.user_id IS NOT DISTINCT FROM source.user_id AS owner_match,
      target.filename IS NOT DISTINCT FROM source.filename AS filename_match,
      target.extension IS NOT DISTINCT FROM source.extension AS extension_match,
      target.media_type IS NOT DISTINCT FROM source.media_type AS media_type_match,
      target.file_bytes IS NOT DISTINCT FROM source.file_bytes AS bytes_match,
      target.sha256 IS NOT DISTINCT FROM source.sha256 AS sha256_match,
      target.extraction_mode IS NOT DISTINCT FROM source.extraction_mode AS mode_match,
      target.extraction_status IS NOT DISTINCT FROM source.extraction_status AS status_match,
      target.extracted_text IS NOT DISTINCT FROM source.extracted_text AS text_match,
      target.storage_bytes IS NOT DISTINCT FROM source.storage_bytes AS storage_match,
      target.created_at IS NOT DISTINCT FROM source.created_at AS created_match
    FROM public.${sourceName} source
    JOIN public.${AI_DATABASE_TABLE} target ON target.id=source.id
    WHERE source.id=$1 LIMIT 1`, [fileId]);
  return rows[0] || null;
}

async function migrateLegacyFileSource(client, sourceName, databaseKey, maxStorageBytes) {
  const sourceTable = await inspectTable(client, sourceName);
  if (!sourceTable) return null;
  const stateResult = await client.query(`SELECT source_name,status,cursor_id,migrated_count,pending_count,pending_reason
    FROM public.${FILE_MIGRATION_TABLE} WHERE source_name=$1 FOR UPDATE`, [sourceName]);
  const previous = stateResult.rows[0] || {};
  const state = {
    status: String(previous.status || "pending"),
    cursorId: previous.cursor_id ? String(previous.cursor_id) : "",
    migratedCount: Number(previous.migrated_count) || 0,
    pendingCount: Number(previous.pending_count) || 0,
    pendingReason: String(previous.pending_reason || ""),
  };
  if (state.status === "complete") return { source: sourceName, ...state };

  const source = await isCompatibleLegacyTable(client, sourceName, FILE_COLUMNS);
  if (!source) {
    const references = [...sourceTable.columns.keys()].filter(name => LEGACY_OBJECT_REFERENCE_COLUMNS.has(name));
    state.status = "pending";
    state.pendingReason = references.length
      ? "Legacy object-storage references were found, but this source has no supported BYTEA migration schema. The source table and references were left untouched."
      : "The legacy source schema is incompatible with safe BYTEA migration. The source table was left untouched.";
    state.pendingCount = Math.max(1, state.pendingCount);
    await writeFileMigrationState(client, sourceName, state);
    return { source: sourceName, ...state };
  }

  const visible = legacyVisibility(source);
  const candidateResult = await client.query(`SELECT source.id,source.user_id,source.filename,source.extension,source.media_type,
      octet_length(source.file_bytes)::integer AS file_size,source.sha256,source.extraction_mode,source.extraction_status,
      source.extracted_text,source.storage_bytes,source.created_at
    FROM public.${sourceName} source
    WHERE source.user_id IS NOT NULL${visible}
      AND ($1::uuid IS NULL OR source.id>$1::uuid)
    ORDER BY source.id ASC LIMIT $2 FOR SHARE OF source`, [state.cursorId || null, FILE_MIGRATION_BATCH_ROWS + 1]);
  const candidates = candidateResult.rows;
  let processed = 0;
  let bytesRead = 0;
  let hasMore = candidates.length > FILE_MIGRATION_BATCH_ROWS;
  let pendingReason = state.pendingReason;

  for (const row of candidates.slice(0, FILE_MIGRATION_BATCH_ROWS)) {
    const fileSize = Number(row.file_size);
    if (processed >= FILE_MIGRATION_BATCH_ROWS || (Number.isSafeInteger(fileSize) && fileSize > 0 && bytesRead + fileSize > FILE_MIGRATION_BATCH_BYTES)) {
      hasMore = true;
      break;
    }
    processed++;
    state.cursorId = String(row.id);
    if (!Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > AI_DATABASE_MAX_FILE_BYTES) {
      state.pendingCount++;
      pendingReason ||= `One or more legacy originals are empty or exceed the current ${formatByteLimit(AI_DATABASE_MAX_FILE_BYTES)} per-file migration bound; source records remain intact.`;
      continue;
    }
    const declaredStorageBytes = Number(row.storage_bytes);
    if (!Number.isSafeInteger(declaredStorageBytes) || declaredStorageBytes < fileSize) {
      state.pendingCount++;
      pendingReason ||= "A legacy storage byte count is invalid; the source record was retained without copying.";
      continue;
    }

    await client.query("SAVEPOINT ai_database_legacy_file");
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-files:${databaseKey}:${row.user_id}`]);
      const byteResult = await client.query(`SELECT file_bytes FROM public.${sourceName}
        WHERE id=$1 AND user_id=$2${source?.columns?.has("deleted_at") ? " AND deleted_at IS NULL" : ""}
        FOR SHARE`, [row.id, row.user_id]);
      const bytes = byteResult.rows[0]?.file_bytes instanceof Uint8Array
        ? byteResult.rows[0].file_bytes
        : new Uint8Array(byteResult.rows[0]?.file_bytes || []);
      if (bytes.byteLength !== fileSize) throw Object.assign(new Error("Legacy byte count did not validate."), { migrationPending: true });
      const actualSha256 = createHash("sha256").update(bytes).digest("hex");
      if (!/^[0-9a-f]{64}$/i.test(String(row.sha256 || "")) || actualSha256 !== String(row.sha256).toLowerCase()) {
        throw Object.assign(new Error("Legacy SHA-256 did not validate."), { migrationPending: true });
      }
      bytesRead += bytes.byteLength;

      const existing = await targetFileMatchesLegacySource(client, sourceName, row.id);
      if (existing) {
        if (!Object.values(existing).every(value => value === true)) throw Object.assign(new Error("A destination file ID already contains different data."), { migrationPending: true });
      } else {
        const usage = await client.query(`SELECT count(*)::integer AS file_count,COALESCE(sum(storage_bytes),0)::bigint AS storage_bytes
          FROM public.${AI_DATABASE_TABLE} WHERE user_id=$1`, [row.user_id]);
        const uploads = await client.query(`SELECT count(*)::integer AS upload_count,
            COALESCE(sum(expected_size + $2),0)::bigint AS reserved_bytes
          FROM public.nish_ai_manager_file_uploads WHERE user_id=$1 AND expires_at>now()`, [row.user_id, AI_FILE_MAX_EXTRACTED_BYTES]);
        const fileCount = Number(usage.rows[0]?.file_count) || 0;
        const usedBytes = Number(usage.rows[0]?.storage_bytes) || 0;
        const reservedCount = Number(uploads.rows[0]?.upload_count) || 0;
        const reservedBytes = Number(uploads.rows[0]?.reserved_bytes) || 0;
        if (fileCount + reservedCount >= AI_DATABASE_MAX_FILE_COUNT) {
          throw Object.assign(new Error("The destination file quota is full; the legacy source remains intact."), { migrationPending: true });
        }
        const migrationQuotaBytes = Math.min(Number(maxStorageBytes) || AI_DATABASE_DEFAULT_QUOTA_BYTES, AI_DATABASE_MAX_QUOTA_BYTES);
        if (usedBytes + reservedBytes + declaredStorageBytes > migrationQuotaBytes) {
          throw Object.assign(new Error("The destination storage allowance would be exceeded; the legacy source remains intact."), { migrationPending: true });
        }
        const inserted = await client.query(`INSERT INTO public.${AI_DATABASE_TABLE} (${FILE_COPY_COLUMNS})
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          ON CONFLICT(id) DO NOTHING
          RETURNING id,octet_length(file_bytes)::integer AS file_size,sha256`, [
          row.id, row.user_id, row.filename, row.extension, row.media_type, Buffer.from(bytes), actualSha256,
          row.extraction_mode, row.extraction_status, row.extracted_text, declaredStorageBytes, row.created_at,
        ]);
        if (inserted.rows[0]) {
          if (Number(inserted.rows[0].file_size) !== bytes.byteLength || String(inserted.rows[0].sha256 || "").toLowerCase() !== actualSha256) {
            throw Object.assign(new Error("Destination byte count or SHA-256 did not validate."), { migrationPending: true });
          }
        } else {
          const concurrentCopy = await targetFileMatchesLegacySource(client, sourceName, row.id);
          if (!concurrentCopy || !Object.values(concurrentCopy).every(value => value === true)) {
            throw Object.assign(new Error("A destination file ID already contains different data."), { migrationPending: true });
          }
        }
      }

      const verifiedCopy = await targetFileMatchesLegacySource(client, sourceName, row.id);
      if (!verifiedCopy || !Object.values(verifiedCopy).every(value => value === true)) {
        throw Object.assign(new Error("The destination copy did not match the legacy source; the source remains intact."), { migrationPending: true });
      }
      const removed = await client.query(`DELETE FROM public.${sourceName}
        WHERE id=$1 AND user_id=$2${source?.columns?.has("deleted_at") ? " AND deleted_at IS NULL" : ""}
        RETURNING id`, [row.id, row.user_id]);
      if (!removed.rows?.length) throw Object.assign(new Error("The verified source row could not be safely removed."), { migrationPending: true });
      state.migratedCount++;
      await client.query("RELEASE SAVEPOINT ai_database_legacy_file");
    } catch (error) {
      await client.query("ROLLBACK TO SAVEPOINT ai_database_legacy_file").catch(() => {});
      await client.query("RELEASE SAVEPOINT ai_database_legacy_file").catch(() => {});
      if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) throw error;
      state.pendingCount++;
      pendingReason ||= migrationReasonText(error?.message) || "A legacy file could not be validated and copied; its source row remains intact.";
    }
  }

  if (!hasMore && candidates.length > processed) hasMore = true;
  state.status = hasMore || state.pendingCount > 0 ? "pending" : "complete";
  state.pendingReason = hasMore
    ? "Legacy originals are being copied in bounded batches; source records remain intact."
    : state.pendingCount > 0 ? (pendingReason || "One or more legacy files need manual review; source records remain intact.") : "";
  await writeFileMigrationState(client, sourceName, state);
  return { source: sourceName, ...state };
}

async function migrateLegacyFiles(client, targetHasFiles, databaseKey, maxStorageBytes) {
  if (!targetHasFiles) return [];
  const status = [];
  for (const sourceName of FILE_MIGRATION_SOURCES) {
    try {
      const result = await migrateLegacyFileSource(client, sourceName, databaseKey, maxStorageBytes);
      if (result) status.push(result);
    } catch (error) {
      if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) throw error;
      await writeFileMigrationState(client, sourceName, {
        status: "pending", cursorId: "", migratedCount: 0, pendingCount: 1,
        pendingReason: "A legacy source could not be read safely; source data remains intact.",
      });
      status.push({ source: sourceName, status: "pending", pendingCount: 1, pendingReason: "A legacy source could not be read safely; source data remains intact." });
    }
  }
  return status;
}

async function migrateLegacyMemory(client, targetHasMemory) {
  if (!targetHasMemory) return;
  const sourceName = "nish_ai_memory_cloudphone";
  const migrationName = `legacy-memory-v1:${sourceName}`;
  if (await migrationComplete(client, migrationName)) return;
  const source = await isCompatibleLegacyTable(client, sourceName, MEMORY_COLUMNS);
  if (!source) return;
  const visible = legacyVisibility(source);
  const mismatch = await client.query(`SELECT 1 FROM public.${sourceName} source
    JOIN public.ai_memory target ON target.user_id=source.user_id AND target.note=source.note
    WHERE source.user_id IS NOT NULL${visible}
      AND target.created_at IS DISTINCT FROM source.created_at
    LIMIT 1`);
  if (mismatch.rows.length) throw migrationConflict("ai_memory");
  await client.query(`INSERT INTO public.ai_memory (user_id,note,created_at)
    SELECT user_id,note,created_at FROM public.${sourceName} source
    WHERE source.user_id IS NOT NULL${visible}
    ON CONFLICT (user_id,note) DO NOTHING`);
  await markMigrationComplete(client, migrationName);
}

async function initializeAIDatabaseSchema(target) {
  const client = await poolForUrl(target.url).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    await client.query("SET LOCAL lock_timeout = '4s'");
    const databaseKey = createHash("sha256").update(target.url).digest("hex");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-schema:${databaseKey}`]);

    // Inspect every application-owned table before creating any of them. A
    // conflicting application schema aborts before DDL or migration is attempted.
    const hasFiles = await requireCompatibleTable(client, AI_DATABASE_TABLE, FILE_COLUMNS, [["id"]]);
    const hasMemory = await requireCompatibleTable(client, "ai_memory", MEMORY_COLUMNS, [["user_id", "note"]]);
    const hasUploads = await requireCompatibleTable(client, "nish_ai_manager_file_uploads", UPLOAD_COLUMNS, [["id"]]);
    const hasMigrations = await requireCompatibleTable(client, MIGRATION_TABLE, MIGRATION_COLUMNS, [["name"]]);
    const hasFileMigrations = await requireCompatibleTable(client, FILE_MIGRATION_TABLE, FILE_MIGRATION_COLUMNS, [["source_name"]]);
    const hasPins = await requireCompatibleTable(client, "ai_database_pins", PIN_COLUMNS, [["user_id", "file_id"]]);

    if (!hasFiles) await client.query(`CREATE TABLE public.${AI_DATABASE_TABLE} (
      id UUID NOT NULL,
      user_id UUID NOT NULL,
      filename TEXT NOT NULL,
      extension TEXT NOT NULL DEFAULT '',
      media_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      file_bytes BYTEA NOT NULL,
      sha256 TEXT NOT NULL,
      extraction_mode TEXT NOT NULL DEFAULT 'storage-only',
      extraction_status TEXT NOT NULL DEFAULT 'storage_only',
      extracted_text TEXT NOT NULL DEFAULT '',
      storage_bytes BIGINT NOT NULL CHECK (storage_bytes >= 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT nish_ai_manager_ai_database_pk PRIMARY KEY (id)
    )`);
    if (!hasMemory) await client.query(`CREATE TABLE public.ai_memory (
      user_id UUID NOT NULL,
      note TEXT NOT NULL CHECK (char_length(note) BETWEEN 1 AND ${AI_DATABASE_MAX_MEMORY_NOTE_CHARS}),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT nish_ai_manager_memory_pk PRIMARY KEY (user_id,note)
    )`);
    if (!hasUploads) await client.query(`CREATE TABLE public.nish_ai_manager_file_uploads (
      id UUID NOT NULL,
      user_id UUID NOT NULL,
      filename TEXT NOT NULL,
      extension TEXT NOT NULL DEFAULT '',
      media_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      expected_size INTEGER NOT NULL CHECK (expected_size BETWEEN 1 AND ${AI_DATABASE_MAX_FILE_BYTES}),
      upload_bytes BYTEA NOT NULL DEFAULT ''::bytea,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      CONSTRAINT nish_ai_manager_file_uploads_pk PRIMARY KEY (id)
    )`);
    if (!hasMigrations) await client.query(`CREATE TABLE public.${MIGRATION_TABLE} (
      name TEXT NOT NULL,
      completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT nish_ai_manager_migrations_pk PRIMARY KEY (name)
    )`);
    if (!hasFileMigrations) await client.query(`CREATE TABLE public.${FILE_MIGRATION_TABLE} (
      source_name TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','complete')),
      cursor_id UUID,
      migrated_count BIGINT NOT NULL DEFAULT 0 CHECK (migrated_count >= 0),
      pending_count BIGINT NOT NULL DEFAULT 0 CHECK (pending_count >= 0),
      pending_reason TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT nish_ai_manager_file_migrations_pk PRIMARY KEY (source_name)
    )`);
    if (!hasPins) await client.query(`CREATE TABLE public.ai_database_pins (
      user_id UUID NOT NULL,
      file_id UUID NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT nish_ai_manager_ai_database_pins_pk PRIMARY KEY (user_id,file_id)
    )`);

    // Verify every newly created/managed table before adding indexes or migrations.
    await requireCompatibleTable(client, AI_DATABASE_TABLE, FILE_COLUMNS, [["id"]]);
    await requireCompatibleTable(client, "ai_memory", MEMORY_COLUMNS, [["user_id", "note"]]);
    await requireCompatibleTable(client, "nish_ai_manager_file_uploads", UPLOAD_COLUMNS, [["id"]]);
    await requireCompatibleTable(client, MIGRATION_TABLE, MIGRATION_COLUMNS, [["name"]]);
    await requireCompatibleTable(client, FILE_MIGRATION_TABLE, FILE_MIGRATION_COLUMNS, [["source_name"]]);
    await requireCompatibleTable(client, "ai_database_pins", PIN_COLUMNS, [["user_id", "file_id"]]);
    await client.query("CREATE INDEX IF NOT EXISTS nish_ai_manager_ai_database_owner_created_idx ON public.ai_database(user_id,created_at DESC,id DESC)");
    await client.query("CREATE INDEX IF NOT EXISTS nish_ai_manager_ai_database_owner_filename_idx ON public.ai_database(user_id,lower(filename))");
    await client.query("CREATE INDEX IF NOT EXISTS nish_ai_manager_memory_owner_created_idx ON public.ai_memory(user_id,created_at ASC,note ASC)");
    await client.query("CREATE INDEX IF NOT EXISTS nish_ai_manager_file_uploads_owner_expiry_idx ON public.nish_ai_manager_file_uploads(user_id,expires_at)");
    await client.query("CREATE INDEX IF NOT EXISTS nish_ai_manager_ai_database_pins_owner_created_idx ON public.ai_database_pins(user_id,created_at ASC)");

    await migrateLegacyMemory(client, true);
    await client.query("COMMIT");
    transaction = false;
  } catch (error) {
    const code = String(error?.code || "");
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(code)) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

async function runLegacyFileMigrations(target) {
  const client = await poolForUrl(target.url).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    await client.query("SET LOCAL lock_timeout = '4s'");
    const databaseKey = createHash("sha256").update(target.url).digest("hex");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-schema:${databaseKey}`]);
    const migrations = await migrateLegacyFiles(client, true, databaseKey, target.maxStorageBytes);
    await client.query("COMMIT");
    transaction = false;
    const pending = migrations.filter(item => item.status !== "complete");
    return {
      status: pending.length ? "pending" : "complete",
      migratedCount: migrations.reduce((total, item) => total + (Number(item.migratedCount) || 0), 0),
      pendingSources: pending.map(item => ({ source: item.source, reason: migrationReasonText(item.pendingReason) })),
    };
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

function prepareAIDatabaseSchemaOnce(target) {
  const key = target.url;
  const active = schemaPreparationRuns.get(key);
  if (active) return active;
  let pending;
  pending = (async () => {
    for (let attempt = 0; attempt < DATABASE_CONNECTION_RETRY_ATTEMPTS; attempt++) {
      let schema = schemaCache.get(key);
      if (!schema) {
        schema = initializeAIDatabaseSchema(target).catch(error => {
          if (schemaCache.get(key) === schema) schemaCache.delete(key);
          throw error;
        });
        schemaCache.set(key, schema);
      }
      try {
        await schema;
        return await runLegacyFileMigrations(target);
      } catch (error) {
        if (attempt + 1 >= DATABASE_CONNECTION_RETRY_ATTEMPTS || !isRetryableSchemaPreparationError(error)) throw error;
        console.warn("[nish ai database] retrying schema preparation after transient lock or connection failure", retryableErrorCode(error));
        await waitForDatabaseRetry(attempt);
      }
    }
    throw new Error("AI database schema preparation failed.");
  })().finally(() => {
    if (schemaPreparationRuns.get(key) === pending) schemaPreparationRuns.delete(key);
  });
  schemaPreparationRuns.set(key, pending);
  return pending;
}

export async function ensureAIDatabaseSchema(targetValue, env) {
  return await prepareAIDatabaseSchemaOnce(resolveTarget(targetValue, env));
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
    ...(row.is_pinned === true || row.is_pinned === "t" ? { isPinned: true } : {}),
  };
}

function timingClock() { return globalThis.performance?.now?.() ?? Date.now(); }
function timingDuration(startedAt) { return Math.max(0, Math.round((timingClock() - startedAt) * 10) / 10); }
function attachAIDatabaseTiming(value, timing) {
  if (value && typeof value === "object") Object.defineProperty(value, "__serverTiming", { value: Object.freeze(timing), enumerable: false });
  return value;
}

export async function listAIDatabaseFiles(targetValue, userId, env) {
  const requestStartedAt = timingClock();
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  const schemaStartedAt = timingClock();
  const storageMigration = await ensureAIDatabaseSchema(target, env);
  const schemaMs = timingDuration(schemaStartedAt);
  const queryStartedAt = timingClock();
  const result = await withAIDatabaseClient(target.url, async client => {
    // Expired staging rows are safe to remove more than once if a read must be retried.
    await client.query("DELETE FROM public.nish_ai_manager_file_uploads WHERE expires_at<=now()");
    const [filesResult, usageResult] = await Promise.all([
      client.query(`SELECT file.id,file.filename,file.extension,file.media_type,octet_length(file.file_bytes)::integer AS file_size,file.sha256,
          file.extraction_mode,file.extraction_status,char_length(file.extracted_text)::integer AS extracted_chars,file.created_at,file.storage_bytes,
          EXISTS(SELECT 1 FROM public.ai_database_pins pin WHERE pin.user_id=file.user_id AND pin.file_id=file.id) AS is_pinned
        FROM public.ai_database file WHERE file.user_id=$1 ORDER BY file.created_at DESC,file.id DESC LIMIT $2`, [owner, target.maxFiles]),
      client.query(`SELECT count(*)::integer AS file_count,COALESCE(sum(storage_bytes),0)::bigint AS storage_bytes
        FROM public.ai_database WHERE user_id=$1`, [owner]),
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
      storageLimitSource: env?.[`AI_DATABASE_MAX_STORAGE_BYTES_${target.index}`] || env?.AI_DATABASE_MAX_STORAGE_BYTES ? "configured" : "application-file-vault-default",
      storageMigration,
    };
  });
  const queryMs = timingDuration(queryStartedAt);
  const totalMs = timingDuration(requestStartedAt);
  if (schemaMs >= 3_000) console.warn("[ncp private files] slow vault preparation", { durationMs: schemaMs });
  if (queryMs >= 3_000) console.warn("[ncp private files] slow file listing", { durationMs: queryMs });
  return attachAIDatabaseTiming(result, { schemaMs, queryMs, totalMs });
}

function aiDatabaseUploadError(message, code, status = 409) {
  return Object.assign(new Error(message), { code, status });
}

export async function startAIDatabaseFileUpload(targetValue, userId, upload, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  const expectedBytes = Number(upload?.expectedBytes);
  if (!UUID_RE.test(String(upload?.id || ""))) throw aiDatabaseUploadError("Invalid upload session identifier.", "AI_DATABASE_UPLOAD_INVALID", 400);
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1) throw aiDatabaseUploadError("Choose a non-empty file.", "AI_DATABASE_FILE_EMPTY", 400);
  if (expectedBytes > AI_DATABASE_MAX_FILE_BYTES) throw aiDatabaseUploadError(`Files are limited to ${formatByteLimit(AI_DATABASE_MAX_FILE_BYTES)} each.`, "AI_DATABASE_FILE_TOO_LARGE", 413);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    const databaseKey = createHash("sha256").update(target.url).digest("hex");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-files:${databaseKey}:${owner}`]);
    await client.query("DELETE FROM public.nish_ai_manager_file_uploads WHERE expires_at<=now()");
    const files = await client.query(`SELECT count(*)::integer AS file_count,COALESCE(sum(storage_bytes),0)::bigint AS storage_bytes
      FROM public.ai_database WHERE user_id=$1`, [owner]);
    const uploads = await client.query(`SELECT count(*)::integer AS upload_count,
        COALESCE(sum(expected_size + $2),0)::bigint AS reserved_bytes
      FROM public.nish_ai_manager_file_uploads WHERE user_id=$1 AND expires_at>now()`, [owner, AI_FILE_MAX_EXTRACTED_BYTES]);
    const fileCount = Number(files.rows[0]?.file_count) || 0;
    const storageBytes = Number(files.rows[0]?.storage_bytes) || 0;
    const uploadCount = Number(uploads.rows[0]?.upload_count) || 0;
    const reservedBytes = Number(uploads.rows[0]?.reserved_bytes) || 0;
    const maxFiles = Number(target.maxFiles) || AI_DATABASE_MAX_FILE_COUNT;
    const maxStorageBytes = Number(target.maxStorageBytes) || AI_DATABASE_DEFAULT_QUOTA_BYTES;
    if (fileCount + uploadCount >= maxFiles) throw Object.assign(new Error(`This AI database's file vault is full (${maxFiles} files). Delete an older file first.`), { code: "AI_DATABASE_FILE_COUNT_QUOTA", status: 409 });
    if (storageBytes + reservedBytes + expectedBytes + AI_FILE_MAX_EXTRACTED_BYTES > maxStorageBytes) throw Object.assign(new Error(`This AI database's ${formatByteLimit(maxStorageBytes)} storage allowance would be exceeded. Delete an older file or upload a smaller file.`), { code: "AI_DATABASE_FILE_QUOTA", status: 409 });
    await client.query(`INSERT INTO public.nish_ai_manager_file_uploads
        (id,user_id,filename,extension,media_type,expected_size,upload_bytes,created_at,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,''::bytea,now(),now()+($7 * interval '1 second'))`,
    [upload.id, owner, upload.filename, upload.extension || "", upload.mediaType || "application/octet-stream", expectedBytes, AI_DATABASE_UPLOAD_TTL_SECONDS]);
    await client.query("COMMIT");
    transaction = false;
    return { id: upload.id, expectedBytes, bytesReceived: 0, expiresInSeconds: AI_DATABASE_UPLOAD_TTL_SECONDS };
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function appendAIDatabaseFileUploadChunk(targetValue, userId, uploadId, { offset, total, bytes }, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  const chunk = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const start = Number(offset);
  const expectedBytes = Number(total);
  if (!chunk.byteLength || chunk.byteLength > AI_DATABASE_UPLOAD_CHUNK_BYTES || !Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > AI_DATABASE_MAX_FILE_BYTES || start + chunk.byteLength > expectedBytes) {
    throw aiDatabaseUploadError("Invalid upload chunk boundaries.", "AI_DATABASE_UPLOAD_CHUNK_INVALID", 400);
  }
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let releaseError;
  try {
    await client.query("DELETE FROM public.nish_ai_manager_file_uploads WHERE expires_at<=now()");
    const { rows } = await client.query(`UPDATE public.nish_ai_manager_file_uploads
        SET upload_bytes=upload_bytes || $1,
            expires_at=LEAST(now()+($6 * interval '1 second'), created_at+interval '2 hours')
      WHERE id=$2 AND user_id=$3 AND expected_size=$4 AND octet_length(upload_bytes)=$5 AND expires_at>now()
        AND $5+octet_length($1)<=expected_size
      RETURNING octet_length(upload_bytes)::integer AS bytes_received`,
    [Buffer.from(chunk), uploadId, owner, expectedBytes, start, AI_DATABASE_UPLOAD_TTL_SECONDS]);
    if (!rows[0]) throw aiDatabaseUploadError("The upload session expired or its next chunk is out of order. Start the upload again.", "AI_DATABASE_UPLOAD_POSITION_INVALID", 409);
    return Number(rows[0].bytes_received) || 0;
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    throw error;
  } finally { client.release(releaseError); }
}

export async function getAIDatabaseFileUploadStatus(targetValue, userId, uploadId, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let releaseError;
  try {
    const { rows } = await client.query(`SELECT id,filename,expected_size,octet_length(upload_bytes)::integer AS bytes_received
      FROM public.nish_ai_manager_file_uploads WHERE id=$1 AND user_id=$2 AND expires_at>now() LIMIT 1`, [uploadId, owner]);
    const row = rows[0];
    return row ? {
      id: row.id,
      filename: String(row.filename || ""),
      expectedBytes: Number(row.expected_size) || 0,
      bytesReceived: Number(row.bytes_received) || 0,
    } : null;
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    throw error;
  } finally { client.release(releaseError); }
}

export async function getAIDatabaseFileUpload(targetValue, userId, uploadId, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let releaseError;
  try {
    const { rows } = await client.query(`SELECT id,filename,extension,media_type,expected_size,upload_bytes
      FROM public.nish_ai_manager_file_uploads WHERE id=$1 AND user_id=$2 AND expires_at>now() LIMIT 1`, [uploadId, owner]);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      filename: String(row.filename || ""),
      extension: String(row.extension || ""),
      mediaType: String(row.media_type || "application/octet-stream"),
      expectedBytes: Number(row.expected_size) || 0,
      bytes: row.upload_bytes instanceof Uint8Array ? row.upload_bytes : new Uint8Array(row.upload_bytes || []),
    };
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    throw error;
  } finally { client.release(releaseError); }
}

export async function deleteAIDatabaseFileUpload(targetValue, userId, uploadId, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let releaseError;
  try {
    const { rows } = await client.query("DELETE FROM public.nish_ai_manager_file_uploads WHERE id=$1 AND user_id=$2 RETURNING id", [uploadId, owner]);
    return Boolean(rows[0]);
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    throw error;
  } finally { client.release(releaseError); }
}

export async function saveAIDatabaseFile(targetValue, userId, file, env, { uploadId = "" } = {}) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  if (!file || !UUID_RE.test(String(file.id || "")) || !(file.bytes instanceof Uint8Array) || !file.bytes.byteLength || file.bytes.byteLength > AI_DATABASE_MAX_FILE_BYTES) {
    throw Object.assign(new Error(`Files must contain 1 byte to ${AI_DATABASE_MAX_FILE_BYTES / (1024 * 1024)} MiB.`), { code: "AI_DATABASE_FILE_TOO_LARGE", status: 413 });
  }
  const fileBytes = file.bytes;
  const actualSha256 = createHash("sha256").update(fileBytes).digest("hex");
  const declaredSha256 = String(file.sha256 || "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(declaredSha256) || declaredSha256 !== actualSha256) {
    throw Object.assign(new Error("The file's SHA-256 checksum did not validate; no bytes were stored."), { code: "AI_DATABASE_FILE_HASH_INVALID", status: 422 });
  }
  const extractedText = String(file.extractedText || "");
  if (Buffer.byteLength(extractedText, "utf8") > AI_FILE_MAX_EXTRACTED_BYTES) {
    throw Object.assign(new Error("Extracted file text exceeds the safe storage limit."), { code: "AI_DATABASE_FILE_TEXT_TOO_LARGE", status: 413 });
  }
  const storedStorageBytes = Number(file.storageBytes);
  if (!Number.isSafeInteger(storedStorageBytes) || storedStorageBytes < fileBytes.byteLength || storedStorageBytes > fileBytes.byteLength + AI_FILE_MAX_EXTRACTED_BYTES) {
    throw Object.assign(new Error("File storage accounting did not validate."), { code: "AI_DATABASE_FILE_SIZE_INVALID", status: 400 });
  }
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    const databaseKey = createHash("sha256").update(target.url).digest("hex");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-files:${databaseKey}:${owner}`]);
    if (uploadId) {
      const stagedResult = await client.query(`SELECT filename,extension,media_type,expected_size,upload_bytes
        FROM public.nish_ai_manager_file_uploads WHERE id=$1 AND user_id=$2 AND expires_at>now() FOR UPDATE`, [uploadId, owner]);
      const staged = stagedResult.rows[0];
      const stagedBytes = staged?.upload_bytes instanceof Uint8Array ? staged.upload_bytes : new Uint8Array(staged?.upload_bytes || []);
      const fileBytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes || []);
      if (!staged) throw aiDatabaseUploadError("The upload session expired. Please upload the file again.", "AI_DATABASE_UPLOAD_EXPIRED", 404);
      if (String(staged.filename) !== String(file.filename) || String(staged.extension || "") !== String(file.extension || "") || String(staged.media_type || "application/octet-stream") !== String(file.mediaType || "application/octet-stream") || Number(staged.expected_size) !== fileBytes.byteLength || stagedBytes.byteLength !== fileBytes.byteLength || !Buffer.from(stagedBytes).equals(Buffer.from(fileBytes))) {
        throw aiDatabaseUploadError("The upload is incomplete or its bytes changed. Please upload the file again.", "AI_DATABASE_UPLOAD_INCOMPLETE", 409);
      }
    }
    const { rows } = await client.query("SELECT count(*)::integer AS file_count,COALESCE(sum(storage_bytes),0)::bigint AS storage_bytes FROM public.ai_database WHERE user_id=$1", [owner]);
    const pending = await client.query(`SELECT count(*)::integer AS upload_count,
        COALESCE(sum(expected_size + $3),0)::bigint AS reserved_bytes
      FROM public.nish_ai_manager_file_uploads WHERE user_id=$1 AND expires_at>now() AND ($2::uuid IS NULL OR id<>$2::uuid)`, [owner, uploadId || null, AI_FILE_MAX_EXTRACTED_BYTES]);
    const fileCount = Number(rows[0]?.file_count) || 0;
    const currentStorageBytes = Number(rows[0]?.storage_bytes) || 0;
    const uploadCount = Number(pending.rows[0]?.upload_count) || 0;
    const reservedBytes = Number(pending.rows[0]?.reserved_bytes) || 0;
    const maxFiles = Number(target.maxFiles) || AI_DATABASE_MAX_FILE_COUNT;
    const maxStorageBytes = Number(target.maxStorageBytes) || AI_DATABASE_DEFAULT_QUOTA_BYTES;
    if (fileCount + uploadCount >= maxFiles) throw Object.assign(new Error(`This AI database's file vault is full (${maxFiles} files). Delete an older file first.`), { code: "AI_DATABASE_FILE_COUNT_QUOTA", status: 409 });
    if (currentStorageBytes + reservedBytes + storedStorageBytes > maxStorageBytes) throw Object.assign(new Error(`This AI database's ${formatByteLimit(maxStorageBytes)} storage allowance would be exceeded. Delete an older file or upload a smaller file.`), { code: "AI_DATABASE_FILE_QUOTA", status: 409 });
    const result = await client.query(`INSERT INTO public.ai_database
        (id,user_id,filename,extension,media_type,file_bytes,sha256,extraction_mode,extraction_status,extracted_text,storage_bytes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      RETURNING id,filename,extension,media_type,octet_length(file_bytes)::integer AS file_size,sha256,
        extraction_mode,extraction_status,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes`,
    [file.id, owner, file.filename, file.extension, file.mediaType, Buffer.from(fileBytes), actualSha256, file.extractionMode, file.extractionStatus, extractedText, storedStorageBytes]);
    const stored = result.rows[0];
    if (!stored || Number(stored.file_size) !== fileBytes.byteLength || String(stored.sha256 || "").toLowerCase() !== actualSha256) {
      throw Object.assign(new Error("Stored file byte count or SHA-256 did not validate; the transaction was rolled back."), { code: "AI_DATABASE_FILE_HASH_INVALID", status: 503 });
    }
    if (uploadId) await client.query("DELETE FROM public.nish_ai_manager_file_uploads WHERE id=$1 AND user_id=$2", [uploadId, owner]);
    await client.query("COMMIT");
    transaction = false;
    return publicFileRow(stored);
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function getAIDatabaseFile(targetValue, fileId, userId, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  try {
    const { rows } = await client.query(`SELECT id,filename,extension,media_type,file_bytes,sha256,extraction_mode,extraction_status,
        extracted_text,octet_length(file_bytes)::integer AS file_size,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes
      FROM public.ai_database WHERE user_id=$1 AND id=$2 LIMIT 1`, [owner, fileId]);
    const row = rows[0];
    return row ? { ...publicFileRow(row), bytes: row.file_bytes instanceof Uint8Array ? row.file_bytes : new Uint8Array(row.file_bytes || []), extractedText: String(row.extracted_text || "") } : null;
  } finally { client.release(); }
}

export async function findAIDatabaseFileByName(targetValue, filename, userId, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  try {
    const { rows } = await client.query(`SELECT id,filename,extension,media_type,file_bytes,sha256,extraction_mode,extraction_status,
        extracted_text,octet_length(file_bytes)::integer AS file_size,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes
      FROM public.ai_database WHERE user_id=$1 AND lower(filename)=lower($2) ORDER BY created_at DESC,id DESC LIMIT 1`, [owner, filename]);
    const row = rows[0];
    return row ? { ...publicFileRow(row), bytes: row.file_bytes instanceof Uint8Array ? row.file_bytes : new Uint8Array(row.file_bytes || []), extractedText: String(row.extracted_text || "") } : null;
  } finally { client.release(); }
}

export async function setAIDatabaseFilePinned(targetValue, fileId, userId, pinned, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  if (!UUID_RE.test(String(fileId || ""))) throw Object.assign(new Error("Choose a valid AI database file."), { code: "AI_DATABASE_FILE_NOT_FOUND", status: 404 });
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    const databaseKey = createHash("sha256").update(target.url).digest("hex");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-pins:${databaseKey}:${owner}`]);
    const selected = await client.query(`SELECT id,filename,extension,media_type,octet_length(file_bytes)::integer AS file_size,sha256,
        extraction_mode,extraction_status,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes
      FROM public.ai_database WHERE user_id=$1 AND id=$2 LIMIT 1 FOR KEY SHARE`, [owner, fileId]);
    const row = selected.rows[0];
    if (!row) throw Object.assign(new Error("File not found in the selected AI database."), { code: "AI_DATABASE_FILE_NOT_FOUND", status: 404 });
    let isPinned = Boolean(pinned);
    if (isPinned) {
      const current = await client.query("SELECT 1 FROM public.ai_database_pins WHERE user_id=$1 AND file_id=$2 LIMIT 1", [owner, fileId]);
      if (!current.rows.length) {
        const { rows } = await client.query("SELECT count(*)::integer AS pin_count FROM public.ai_database_pins WHERE user_id=$1", [owner]);
        if ((Number(rows[0]?.pin_count) || 0) >= AI_DATABASE_MAX_PINS) {
          throw Object.assign(new Error(`Pin up to ${AI_DATABASE_MAX_PINS} files per selected AI database.`), { code: "AI_DATABASE_PIN_QUOTA", status: 409 });
        }
        await client.query("INSERT INTO public.ai_database_pins(user_id,file_id) VALUES($1,$2) ON CONFLICT(user_id,file_id) DO NOTHING", [owner, fileId]);
      }
    } else {
      await client.query("DELETE FROM public.ai_database_pins WHERE user_id=$1 AND file_id=$2", [owner, fileId]);
      isPinned = false;
    }
    await client.query("COMMIT");
    transaction = false;
    return { file: publicFileRow(row), isPinned, database: target.id };
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function listPinnedAIDatabaseFiles(targetValue, userId, env, { limit = AI_DATABASE_MAX_PINS, textChars = AI_DATABASE_PIN_TEXT_CHARS } = {}) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  try {
    const safeLimit = Math.max(1, Math.min(AI_DATABASE_MAX_PINS, Math.floor(Number(limit) || AI_DATABASE_MAX_PINS)));
    const safeTextChars = Math.max(0, Math.min(AI_DATABASE_PIN_TEXT_CHARS, Math.floor(Number(textChars) || AI_DATABASE_PIN_TEXT_CHARS)));
    const { rows } = await client.query(`SELECT file.id,file.filename,file.extension,file.media_type,
        octet_length(file.file_bytes)::integer AS file_size,file.sha256,file.extraction_mode,file.extraction_status,
        char_length(file.extracted_text)::integer AS extracted_chars,file.created_at,file.storage_bytes,
        left(file.extracted_text,$3) AS text_preview
      FROM public.ai_database_pins pin
      JOIN public.ai_database file ON file.id=pin.file_id AND file.user_id=pin.user_id
      WHERE pin.user_id=$1 ORDER BY pin.created_at ASC,pin.file_id ASC LIMIT $2`, [owner, safeLimit, safeTextChars]);
    let remainingChars = Math.min(AI_DATABASE_PIN_TOTAL_TEXT_CHARS, safeTextChars * Math.min(safeLimit, rows.length));
    return rows.map(row => {
      const preview = aiFileContextText(row.text_preview || "", remainingChars);
      remainingChars = Math.max(0, remainingChars - preview.text.length);
      return {
        ...publicFileRow({ ...row, is_pinned: true }),
        database: target.id,
        text: preview.text,
        truncated: preview.truncated || Number(row.extracted_chars) > String(row.text_preview || "").length,
      };
    });
  } finally { client.release(); }
}

export async function searchAIDatabaseFiles(targetValue, queryValue, env, { userId, limit = 6, textChars = 1_200 } = {}) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  const queryText = String(queryValue || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 160);
  if (!queryText) throw new Error("Provide a filename or keyword to search for.");
  const terms = [...new Set(queryText.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(term => term.length >= 2).slice(0, 10))];
  if (!terms.length) terms.push(queryText.toLowerCase());
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  try {
    const { rows } = await client.query(`WITH file_matches AS (
        SELECT id,filename,extension,media_type,octet_length(file_bytes)::integer AS file_size,sha256,extraction_mode,extraction_status,
          left(extracted_text,$2) AS text_preview,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes,
          (SELECT count(*)::integer FROM unnest($4::text[]) AS tokens(term) WHERE position(term in lower(filename))>0) AS filename_matches,
          (SELECT count(*)::integer FROM unnest($4::text[]) AS tokens(term) WHERE position(term in lower(extracted_text))>0) AS text_matches
        FROM public.ai_database
        WHERE user_id=$5 AND EXISTS (SELECT 1 FROM unnest($4::text[]) AS tokens(term) WHERE position(term in lower(filename))>0 OR position(term in lower(extracted_text))>0)
      )
      SELECT * FROM file_matches
      ORDER BY CASE WHEN lower(filename)=lower($1) THEN 0 ELSE 1 END,filename_matches DESC,text_matches DESC,created_at DESC,id DESC
      LIMIT $3`, [queryText, Math.max(100, Math.min(4_000, Math.floor(Number(textChars) || 1_200))), Math.max(1, Math.min(20, Math.floor(Number(limit) || 6))), terms, owner]);
    return rows.map(row => ({
      ...publicFileRow(row),
      database: target.id,
      textPreview: String(row.text_preview || "").slice(0, 4_000),
      filenameMatches: Number(row.filename_matches) || 0,
      contentMatches: Number(row.text_matches) || 0,
    }));
  } finally { client.release(); }
}

export async function deleteAIDatabaseFile(targetValue, fileId, userId, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    const databaseKey = createHash("sha256").update(target.url).digest("hex");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-files:${databaseKey}:${owner}`]);
    await client.query("DELETE FROM public.ai_database_pins WHERE user_id=$1 AND file_id=$2", [owner, fileId]);
    const { rows } = await client.query("DELETE FROM public.ai_database WHERE user_id=$1 AND id=$2 RETURNING id", [owner, fileId]);
    await client.query("COMMIT");
    transaction = false;
    return Boolean(rows[0]);
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function deleteAIDatabaseUserData(userId, env = {}) {
  const owner = requireAccountOwner(userId);
  const targets = listAIDatabaseTargets(env);
  let deletedFiles = 0;
  let deletedMemoryNotes = 0;
  for (const target of targets) {
    await ensureAIDatabaseSchema(target, env);
    const client = await poolForUrl(target.url).connect();
    let transaction = false;
    let releaseError;
    try {
      await client.query("BEGIN");
      transaction = true;
      const databaseKey = createHash("sha256").update(target.url).digest("hex");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-files:${databaseKey}:${owner}`]);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-memory:${databaseKey}:${owner}`]);
      await client.query("DELETE FROM public.ai_database_pins WHERE user_id=$1", [owner]);
      const files = await client.query("DELETE FROM public.ai_database WHERE user_id=$1", [owner]);
      const memory = await client.query("DELETE FROM public.ai_memory WHERE user_id=$1", [owner]);
      await client.query("DELETE FROM public.nish_ai_manager_file_uploads WHERE user_id=$1", [owner]);
      await client.query("COMMIT");
      transaction = false;
      deletedFiles += Number(files.rowCount) || 0;
      deletedMemoryNotes += Number(memory.rowCount) || 0;
    } catch (error) {
      if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
      if (transaction) await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(releaseError); }
  }
  return { databases: targets.length, deletedFiles, deletedMemoryNotes };
}

function cleanMemoryNote(note, { rejectSecrets = true } = {}) {
  const value = String(note || "").trim();
  if (!value || value.length > AI_DATABASE_MAX_MEMORY_NOTE_CHARS) throw Object.assign(new Error(`Each AI database memory note must contain 1–${AI_DATABASE_MAX_MEMORY_NOTE_CHARS} characters.`), { code: "AI_DATABASE_MEMORY_NOTE_INVALID", status: 400 });
  if (rejectSecrets && /(?:api[ _-]?key|access[ _-]?token|\btoken\b|\bsecret\b|\bpassword\b|\bpasswd\b|\bauthorization\b|\bcredential\b|private[ _-]?key)/i.test(value)) {
    throw Object.assign(new Error("Do not save passwords, API keys, tokens, credentials, or secrets in AI database memory."), { code: "AI_DATABASE_MEMORY_SECRET_BLOCKED", status: 400 });
  }
  return value;
}

export async function listAIDatabaseMemoryNotes(targetValue, userId, env) {
  const requestStartedAt = timingClock();
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  const schemaStartedAt = timingClock();
  await ensureAIDatabaseSchema(target, env);
  const schemaMs = timingDuration(schemaStartedAt);
  const queryStartedAt = timingClock();
  const rows = await withAIDatabaseClient(target.url, async client => {
    const { rows: notes } = await client.query("SELECT note,created_at FROM public.ai_memory WHERE user_id=$1 ORDER BY created_at ASC,note ASC LIMIT $2", [owner, AI_DATABASE_MAX_MEMORY_NOTES]);
    return notes;
  });
  const queryMs = timingDuration(queryStartedAt);
  const totalMs = timingDuration(requestStartedAt);
  if (schemaMs >= 3_000) console.warn("[ncp private files] slow vault preparation", { durationMs: schemaMs });
  if (queryMs >= 3_000) console.warn("[ncp private files] slow memory listing", { durationMs: queryMs });
  return attachAIDatabaseTiming(rows, { schemaMs, queryMs, totalMs });
}

export async function addAIDatabaseMemoryNote(targetValue, userId, noteValue, env, { maxNotes = AI_DATABASE_MAX_MEMORY_NOTES, maxChars = AI_DATABASE_MAX_MEMORY_CHARS } = {}) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  const note = cleanMemoryNote(noteValue);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    const databaseKey = createHash("sha256").update(target.url).digest("hex");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-memory:${databaseKey}:${owner}`]);
    const { rows } = await client.query("SELECT note FROM public.ai_memory WHERE user_id=$1 ORDER BY created_at ASC,note ASC FOR UPDATE", [owner]);
    const current = rows.map(row => String(row.note || ""));
    if (current.includes(note)) {
      await client.query("COMMIT");
      transaction = false;
      return { added: false, notes: current };
    }
    const totalChars = current.reduce((total, value) => total + value.length, 0);
    if (current.length >= maxNotes || totalChars + note.length > maxChars) {
      throw Object.assign(new Error("This AI database's memory is full. Remove an older note before saving another."), { code: "AI_DATABASE_MEMORY_QUOTA", status: 409 });
    }
    await client.query("INSERT INTO public.ai_memory(user_id,note) VALUES($1,$2)", [owner, note]);
    await client.query("COMMIT");
    transaction = false;
    return { added: true, notes: [...current, note] };
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function deleteAIDatabaseMemoryNote(targetValue, userId, noteValue, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  const note = cleanMemoryNote(noteValue, { rejectSecrets: false });
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    const databaseKey = createHash("sha256").update(target.url).digest("hex");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-memory:${databaseKey}:${owner}`]);
    const { rows } = await client.query("DELETE FROM public.ai_memory WHERE user_id=$1 AND note=$2 RETURNING note", [owner, note]);
    await client.query("COMMIT");
    transaction = false;
    return Boolean(rows[0]);
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function clearAIDatabaseMemoryNotes(targetValue, userId, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    const databaseKey = createHash("sha256").update(target.url).digest("hex");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-database-memory:${databaseKey}:${owner}`]);
    const result = await client.query("DELETE FROM public.ai_memory WHERE user_id=$1", [owner]);
    await client.query("COMMIT");
    transaction = false;
    return Number(result.rowCount) || 0;
  } catch (error) {
    if (/^08|^ECONN|^ETIMEDOUT|^EPIPE/.test(String(error?.code || ""))) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

const API_AUTH_DDL = `CREATE TABLE IF NOT EXISTS nish_ai_api_auth_attempts (
  address_hash TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL,
  failure_count INTEGER NOT NULL CHECK (failure_count BETWEEN 0 AND ${AI_API_AUTH_FAILURE_LIMIT}),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;
const API_AUTH_DISTRIBUTED_DDL = `CREATE TABLE IF NOT EXISTS nish_ai_api_auth_distributed_attempts (
  bucket_hash TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL,
  failure_count INTEGER NOT NULL CHECK (failure_count BETWEEN 0 AND ${AI_API_AUTH_DISTRIBUTED_FAILURE_LIMIT}),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;
const API_AUTH_DISTRIBUTED_BUCKET_HASH = createHash("sha256").update("nish-ai-api-auth:distributed:v1", "utf8").digest("hex");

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
    await client.query(API_AUTH_DISTRIBUTED_DDL);
    await client.query("CREATE INDEX IF NOT EXISTS nish_ai_api_auth_attempts_updated_idx ON nish_ai_api_auth_attempts(updated_at)");
    await client.query("BEGIN");
    inTransaction = true;
    await client.query(`DELETE FROM nish_ai_api_auth_attempts
      WHERE ctid IN (
        SELECT ctid FROM nish_ai_api_auth_attempts
        WHERE updated_at < NOW() - INTERVAL '2 hours'
        ORDER BY updated_at LIMIT 100
      )`);
    // Take per-address then shared locks in the same order for every attempt.
    // This keeps individual IP lockouts and the cross-IP budget race-safe.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`nish-ai-api-auth:${addressHash}`]);
    const { rows } = await client.query("SELECT window_started_at,failure_count,locked_until FROM nish_ai_api_auth_attempts WHERE address_hash=$1 FOR UPDATE", [addressHash]);
    const existing = rows[0];
    const nowValue = Number(now);
    const nowMs = Number.isFinite(nowValue) ? nowValue : Date.now();
    const nowDate = new Date(nowMs);
    const currentLock = existing?.locked_until ? new Date(existing.locked_until).getTime() : 0;
    if (currentLock > nowMs) {
      await client.query("COMMIT");
      inTransaction = false;
      return { allowed: false, locked: true, retryAfterSeconds: Math.max(1, Math.ceil((currentLock - nowMs) / 1_000)), failures: AI_API_AUTH_FAILURE_LIMIT };
    }

    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["nish-ai-api-auth:distributed"]);
    const { rows: distributedRows } = await client.query(
      "SELECT window_started_at,failure_count,locked_until FROM nish_ai_api_auth_distributed_attempts WHERE bucket_hash=$1 FOR UPDATE",
      [API_AUTH_DISTRIBUTED_BUCKET_HASH],
    );
    const distributed = distributedRows[0];
    const distributedLock = distributed?.locked_until ? new Date(distributed.locked_until).getTime() : 0;

    if (valid === true) {
      // A correct password is always allowed through the distributed lock, and
      // clears stale failure state only after the token has already matched.
      await client.query("DELETE FROM nish_ai_api_auth_attempts WHERE address_hash=$1", [addressHash]);
      await client.query("DELETE FROM nish_ai_api_auth_distributed_attempts WHERE bucket_hash=$1", [API_AUTH_DISTRIBUTED_BUCKET_HASH]);
      await client.query("COMMIT");
      inTransaction = false;
      return { allowed: true, locked: false, retryAfterSeconds: 0, failures: 0 };
    }

    if (distributedLock > nowMs) {
      await client.query("COMMIT");
      inTransaction = false;
      return { allowed: false, locked: true, retryAfterSeconds: Math.max(1, Math.ceil((distributedLock - nowMs) / 1_000)), failures: AI_API_AUTH_FAILURE_LIMIT };
    }

    const existingStart = existing?.window_started_at ? new Date(existing.window_started_at).getTime() : 0;
    const inAddressWindow = existingStart > 0 && nowMs - existingStart < AI_API_AUTH_WINDOW_MS;
    const addressWindowStart = inAddressWindow ? new Date(existingStart) : nowDate;
    const addressFailures = (inAddressWindow ? Number(existing?.failure_count) || 0 : 0) + 1;
    const addressLockUntil = addressFailures >= AI_API_AUTH_FAILURE_LIMIT ? new Date(nowMs + AI_API_AUTH_WINDOW_MS) : null;
    await client.query(`INSERT INTO nish_ai_api_auth_attempts(address_hash,window_started_at,failure_count,locked_until,updated_at)
      VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(address_hash) DO UPDATE SET window_started_at=EXCLUDED.window_started_at,
        failure_count=EXCLUDED.failure_count,locked_until=EXCLUDED.locked_until,updated_at=EXCLUDED.updated_at`,
    [addressHash, addressWindowStart, Math.min(addressFailures, AI_API_AUTH_FAILURE_LIMIT), addressLockUntil, nowDate]);

    const distributedStart = distributed?.window_started_at ? new Date(distributed.window_started_at).getTime() : 0;
    const inDistributedWindow = distributedStart > 0 && nowMs - distributedStart < AI_API_AUTH_WINDOW_MS;
    const distributedWindowStart = inDistributedWindow ? new Date(distributedStart) : nowDate;
    const distributedFailures = (inDistributedWindow ? Number(distributed?.failure_count) || 0 : 0) + 1;
    const distributedLockUntil = distributedFailures >= AI_API_AUTH_DISTRIBUTED_FAILURE_LIMIT ? new Date(nowMs + AI_API_AUTH_WINDOW_MS) : null;
    await client.query(`INSERT INTO nish_ai_api_auth_distributed_attempts(bucket_hash,window_started_at,failure_count,locked_until,updated_at)
      VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(bucket_hash) DO UPDATE SET window_started_at=EXCLUDED.window_started_at,
        failure_count=EXCLUDED.failure_count,locked_until=EXCLUDED.locked_until,updated_at=EXCLUDED.updated_at`,
    [API_AUTH_DISTRIBUTED_BUCKET_HASH, distributedWindowStart, Math.min(distributedFailures, AI_API_AUTH_DISTRIBUTED_FAILURE_LIMIT), distributedLockUntil, nowDate]);

    await client.query("COMMIT");
    inTransaction = false;
    const locked = Boolean(addressLockUntil || distributedLockUntil);
    const addressRetry = addressLockUntil ? Math.ceil((addressLockUntil.getTime() - nowMs) / 1_000) : 0;
    const distributedRetry = distributedLockUntil ? Math.ceil((distributedLockUntil.getTime() - nowMs) / 1_000) : 0;
    return {
      allowed: !locked,
      locked,
      retryAfterSeconds: locked ? Math.max(1, addressRetry, distributedRetry) : 0,
      failures: Math.min(addressFailures, AI_API_AUTH_FAILURE_LIMIT),
    };
  } catch (error) {
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
}
