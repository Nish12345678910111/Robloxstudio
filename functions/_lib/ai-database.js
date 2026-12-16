import { createHash } from "node:crypto";
import { Pool } from "pg";
import { AI_FILE_MAX_EXTRACTED_BYTES } from "./ai-file-extract.js";

export const AI_DATABASE_MAX_FILE_BYTES = 16 * 1024 * 1024;
export const AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
export const AI_DATABASE_UPLOAD_CHUNK_BYTES = 3 * 1024 * 1024;
export const AI_DATABASE_UPLOAD_TTL_SECONDS = 30 * 60;
export const AI_DATABASE_MAX_FILE_COUNT = 50;
export const AI_DATABASE_DEFAULT_QUOTA_BYTES = 25 * 1024 * 1024;
export const AI_DATABASE_MAX_QUOTA_BYTES = 1024 * 1024 * 1024;
export const AI_DATABASE_MAX_MEMORY_NOTES = 20;
export const AI_DATABASE_MAX_MEMORY_CHARS = 10_000;
export const AI_DATABASE_MAX_MEMORY_NOTE_CHARS = 500;
export const AI_API_AUTH_FAILURE_LIMIT = 5;
export const AI_API_AUTH_WINDOW_MS = 60 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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

async function migrateLegacyFiles(client, targetHasFiles) {
  if (!targetHasFiles) return;
  for (const sourceName of ["nish_ai_files_cloudphone", "nish_ai_database_files"]) {
    const migrationName = `legacy-files-v1:${sourceName}`;
    if (await migrationComplete(client, migrationName)) continue;
    const source = await isCompatibleLegacyTable(client, sourceName, FILE_COLUMNS);
    // Older numbered vault rows have no authenticated owner. They are left in
    // place and are deliberately not exposed or assigned to an account.
    if (!source) continue;
    const visible = legacyVisibility(source);
    const mismatch = await client.query(`SELECT 1 FROM public.${sourceName} source
      JOIN public.files target ON target.id=source.id
      WHERE source.user_id IS NOT NULL${visible}
        AND (target.user_id IS DISTINCT FROM source.user_id
          OR target.filename IS DISTINCT FROM source.filename
          OR target.extension IS DISTINCT FROM source.extension
          OR target.media_type IS DISTINCT FROM source.media_type
          OR target.file_bytes IS DISTINCT FROM source.file_bytes
          OR target.sha256 IS DISTINCT FROM source.sha256
          OR target.extraction_mode IS DISTINCT FROM source.extraction_mode
          OR target.extraction_status IS DISTINCT FROM source.extraction_status
          OR target.extracted_text IS DISTINCT FROM source.extracted_text
          OR target.storage_bytes IS DISTINCT FROM source.storage_bytes
          OR target.created_at IS DISTINCT FROM source.created_at)
      LIMIT 1`);
    if (mismatch.rows.length) throw migrationConflict("files");
    await client.query(`INSERT INTO public.files (${FILE_COPY_COLUMNS})
      SELECT ${FILE_COPY_COLUMNS} FROM public.${sourceName} source
      WHERE source.user_id IS NOT NULL${visible}
      ON CONFLICT (id) DO NOTHING`);
    await markMigrationComplete(client, migrationName);
  }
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
    const hasFiles = await requireCompatibleTable(client, "files", FILE_COLUMNS, [["id"]]);
    const hasMemory = await requireCompatibleTable(client, "ai_memory", MEMORY_COLUMNS, [["user_id", "note"]]);
    const hasUploads = await requireCompatibleTable(client, "nish_ai_manager_file_uploads", UPLOAD_COLUMNS, [["id"]]);
    const hasMigrations = await requireCompatibleTable(client, MIGRATION_TABLE, MIGRATION_COLUMNS, [["name"]]);

    if (!hasFiles) await client.query(`CREATE TABLE public.files (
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
      CONSTRAINT nish_ai_manager_files_pk PRIMARY KEY (id)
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

    // Verify newly created tables and compatible existing ones before adding
    // application-owned indexes or copying any legacy records.
    await requireCompatibleTable(client, "files", FILE_COLUMNS, [["id"]]);
    await requireCompatibleTable(client, "ai_memory", MEMORY_COLUMNS, [["user_id", "note"]]);
    await requireCompatibleTable(client, "nish_ai_manager_file_uploads", UPLOAD_COLUMNS, [["id"]]);
    await requireCompatibleTable(client, MIGRATION_TABLE, MIGRATION_COLUMNS, [["name"]]);
    await client.query("CREATE INDEX IF NOT EXISTS nish_ai_manager_files_owner_created_idx ON public.files(user_id,created_at DESC,id DESC)");
    await client.query("CREATE INDEX IF NOT EXISTS nish_ai_manager_files_owner_filename_idx ON public.files(user_id,lower(filename))");
    await client.query("CREATE INDEX IF NOT EXISTS nish_ai_manager_memory_owner_created_idx ON public.ai_memory(user_id,created_at ASC,note ASC)");
    await client.query("CREATE INDEX IF NOT EXISTS nish_ai_manager_file_uploads_owner_expiry_idx ON public.nish_ai_manager_file_uploads(user_id,expires_at)");

    await migrateLegacyFiles(client, true);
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

export async function ensureAIDatabaseSchema(targetValue, env) {
  const target = resolveTarget(targetValue, env);
  const key = target.url;
  if (schemaCache.has(key)) return schemaCache.get(key);
  const promise = initializeAIDatabaseSchema(target).catch(error => {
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

export async function listAIDatabaseFiles(targetValue, userId, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  try {
    await client.query("DELETE FROM public.nish_ai_manager_file_uploads WHERE expires_at<=now()");
    const [filesResult, usageResult, sizeResult] = await Promise.all([
      client.query(`SELECT id,filename,extension,media_type,octet_length(file_bytes)::integer AS file_size,sha256,
          extraction_mode,extraction_status,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes
        FROM public.files WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2`, [owner, target.maxFiles]),
      client.query(`SELECT count(*)::integer AS file_count,COALESCE(sum(storage_bytes),0)::bigint AS storage_bytes
        FROM public.files WHERE user_id=$1`, [owner]),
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

function aiDatabaseUploadError(message, code, status = 409) {
  return Object.assign(new Error(message), { code, status });
}

export async function startAIDatabaseFileUpload(targetValue, userId, upload, env) {
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  const expectedBytes = Number(upload?.expectedBytes);
  if (!UUID_RE.test(String(upload?.id || ""))) throw aiDatabaseUploadError("Invalid upload session identifier.", "AI_DATABASE_UPLOAD_INVALID", 400);
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1) throw aiDatabaseUploadError("Choose a non-empty file.", "AI_DATABASE_FILE_EMPTY", 400);
  if (expectedBytes > AI_DATABASE_MAX_FILE_BYTES) throw aiDatabaseUploadError("Files are limited to 16 MiB each.", "AI_DATABASE_FILE_TOO_LARGE", 413);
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
      FROM public.files WHERE user_id=$1`, [owner]);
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
    if (storageBytes + reservedBytes + expectedBytes + AI_FILE_MAX_EXTRACTED_BYTES > maxStorageBytes) throw Object.assign(new Error("This AI database's file vault is full. Delete an older file or upload a smaller file."), { code: "AI_DATABASE_FILE_QUOTA", status: 409 });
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
        SET upload_bytes=upload_bytes || $1,expires_at=now()+($6 * interval '1 second')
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
    const { rows } = await client.query("SELECT count(*)::integer AS file_count,COALESCE(sum(storage_bytes),0)::bigint AS storage_bytes FROM public.files WHERE user_id=$1", [owner]);
    const pending = await client.query(`SELECT count(*)::integer AS upload_count,
        COALESCE(sum(expected_size + $3),0)::bigint AS reserved_bytes
      FROM public.nish_ai_manager_file_uploads WHERE user_id=$1 AND expires_at>now() AND ($2::uuid IS NULL OR id<>$2::uuid)`, [owner, uploadId || null, AI_FILE_MAX_EXTRACTED_BYTES]);
    const fileCount = Number(rows[0]?.file_count) || 0;
    const storageBytes = Number(rows[0]?.storage_bytes) || 0;
    const uploadCount = Number(pending.rows[0]?.upload_count) || 0;
    const reservedBytes = Number(pending.rows[0]?.reserved_bytes) || 0;
    const maxFiles = Number(target.maxFiles) || AI_DATABASE_MAX_FILE_COUNT;
    const maxStorageBytes = Number(target.maxStorageBytes) || AI_DATABASE_DEFAULT_QUOTA_BYTES;
    if (fileCount + uploadCount >= maxFiles) throw Object.assign(new Error(`This AI database's file vault is full (${maxFiles} files). Delete an older file first.`), { code: "AI_DATABASE_FILE_COUNT_QUOTA", status: 409 });
    if (storageBytes + reservedBytes + Number(file.storageBytes || 0) > maxStorageBytes) throw Object.assign(new Error("This AI database's file vault is full. Delete an older file or upload a smaller file."), { code: "AI_DATABASE_FILE_QUOTA", status: 409 });
    const result = await client.query(`INSERT INTO public.files
        (id,user_id,filename,extension,media_type,file_bytes,sha256,extraction_mode,extraction_status,extracted_text,storage_bytes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      RETURNING id,filename,extension,media_type,octet_length(file_bytes)::integer AS file_size,sha256,
        extraction_mode,extraction_status,char_length(extracted_text)::integer AS extracted_chars,created_at,storage_bytes`,
    [file.id, owner, file.filename, file.extension, file.mediaType, Buffer.from(file.bytes), file.sha256, file.extractionMode, file.extractionStatus, file.extractedText, file.storageBytes]);
    if (uploadId) await client.query("DELETE FROM public.nish_ai_manager_file_uploads WHERE id=$1 AND user_id=$2", [uploadId, owner]);
    await client.query("COMMIT");
    transaction = false;
    return publicFileRow(result.rows[0]);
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
      FROM public.files WHERE user_id=$1 AND id=$2 LIMIT 1`, [owner, fileId]);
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
      FROM public.files WHERE user_id=$1 AND lower(filename)=lower($2) ORDER BY created_at DESC,id DESC LIMIT 1`, [owner, filename]);
    const row = rows[0];
    return row ? { ...publicFileRow(row), bytes: row.file_bytes instanceof Uint8Array ? row.file_bytes : new Uint8Array(row.file_bytes || []), extractedText: String(row.extracted_text || "") } : null;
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
        FROM public.files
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
    const { rows } = await client.query("DELETE FROM public.files WHERE user_id=$1 AND id=$2 RETURNING id", [owner, fileId]);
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
      const files = await client.query("DELETE FROM public.files WHERE user_id=$1", [owner]);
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
  const target = resolveTarget(targetValue, env);
  const owner = requireAccountOwner(userId);
  await ensureAIDatabaseSchema(target, env);
  const client = await poolForUrl(target.url).connect();
  try {
    const { rows } = await client.query("SELECT note,created_at FROM public.ai_memory WHERE user_id=$1 ORDER BY created_at ASC,note ASC LIMIT $2", [owner, AI_DATABASE_MAX_MEMORY_NOTES]);
    return rows;
  } finally { client.release(); }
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
