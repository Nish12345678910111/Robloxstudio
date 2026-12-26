import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { Pool } from "pg";
import {
  AI_DATABASE_DEFAULT_QUOTA_BYTES,
  AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES,
  AI_DATABASE_MAX_FILE_BYTES,
  AI_DATABASE_MAX_MEMORY_NOTE_CHARS,
  AI_DATABASE_UPLOAD_CHUNK_BYTES,
  AI_DATABASE_UPLOAD_TTL_SECONDS,
  addAIDatabaseMemoryNote,
  appendAIDatabaseFileUploadChunk,
  clearAIDatabaseMemoryNotes,
  deleteAIDatabaseFile,
  deleteAIDatabaseMemoryNote,
  deleteAIDatabaseUserData,
  deleteAIDatabaseFileUpload,
  ensureAIDatabaseSchema,
  getAIDatabaseFile,
  getAIDatabaseFileUpload,
  getAIDatabaseFileUploadStatus,
  getAIDatabaseTarget,
  listAIDatabaseFiles,
  listAIDatabaseMemoryNotes,
  listAIDatabaseTargets,
  saveAIDatabaseFile,
  searchAIDatabaseFiles,
  startAIDatabaseFileUpload,
} from "../functions/_lib/ai-database.js";
import { createAIDatabaseHandlers, verifyAIDatabaseWebSession } from "../functions/api/ai-database.js";
import { createAIStreamResponse, onRequestPost as aiChat } from "../functions/api/ai-chat.js";

const OWNER_A = "20decc75-d879-4c1e-8b4f-e7e38301c7e1";
const OWNER_B = "be7a7189-3c45-4d5f-9221-5524b6594312";
const FILE_A = "24adcd1c-e27e-4f44-94df-eac829a8099d";
const FILE_B = "c7ccad88-2e82-41ca-9d1e-cfd171ac7560";
const text = value => new TextEncoder().encode(value);
const postgresUrl = (name, password = "not-a-real-password") => `postgres://test:${password}@db.test:5432/${name}`;

const FILE_COLUMN_TYPES = [
  ["id", "uuid"], ["user_id", "uuid"], ["filename", "text"], ["extension", "text"],
  ["media_type", "text"], ["file_bytes", "bytea"], ["sha256", "text"],
  ["extraction_mode", "text"], ["extraction_status", "text"], ["extracted_text", "text"],
  ["storage_bytes", "int8"], ["created_at", "timestamptz"],
];
const MEMORY_COLUMN_TYPES = [["user_id", "uuid"], ["note", "text"], ["created_at", "timestamptz"]];
const UPLOAD_COLUMN_TYPES = [
  ["id", "uuid"], ["user_id", "uuid"], ["filename", "text"], ["extension", "text"],
  ["media_type", "text"], ["expected_size", "int4"], ["upload_bytes", "bytea"],
  ["created_at", "timestamptz"], ["expires_at", "timestamptz"],
];
const MIGRATION_COLUMN_TYPES = [["name", "text"], ["completed_at", "timestamptz"]];
const FILE_MIGRATION_COLUMN_TYPES = [
  ["source_name", "text"], ["status", "text"], ["cursor_id", "uuid"], ["migrated_count", "int8"],
  ["pending_count", "int8"], ["pending_reason", "text"], ["updated_at", "timestamptz"],
];
const PIN_COLUMN_TYPES = [["user_id", "uuid"], ["file_id", "uuid"], ["created_at", "timestamptz"]];

function column(name, udtName, { nullable = false, defaultValue = null } = {}) {
  return {
    column_name: name,
    udt_name: udtName,
    is_nullable: nullable ? "YES" : "NO",
    column_default: defaultValue,
    is_identity: "NO",
    is_generated: "NEVER",
  };
}

function tableDefinition(entries, keyColumns, { nullable = new Set(), types = {} } = {}) {
  return {
    relkind: "r",
    columns: new Map(entries.map(([name, type]) => [name, column(name, types[name] || type, { nullable: nullable.has(name), defaultValue: ["extension", "media_type", "extraction_mode", "extraction_status", "extracted_text", "upload_bytes", "created_at", "completed_at", "migrated_count", "pending_count", "pending_reason", "updated_at"].includes(name) ? "test_default" : null })])),
    keys: keyColumns,
  };
}

function compatibleFilesTable() { return tableDefinition(FILE_COLUMN_TYPES, [["id"]]); }
function compatibleMemoryTable(options = {}) { return tableDefinition(MEMORY_COLUMN_TYPES, [["user_id", "note"]], options); }
function compatibleUploadsTable(options = {}) { return tableDefinition(UPLOAD_COLUMN_TYPES, [["id"]], options); }
function compatibleMigrationTable() { return tableDefinition(MIGRATION_COLUMN_TYPES, [["name"]]); }
function compatibleFileMigrationsTable() { return tableDefinition(FILE_MIGRATION_COLUMN_TYPES, [["source_name"]], { nullable: new Set(["cursor_id"]) }); }
function compatiblePinsTable() { return tableDefinition(PIN_COLUMN_TYPES, [["user_id", "file_id"]]); }

function metadata(row) {
  return {
    ...row,
    file_size: row.file_bytes?.byteLength ?? row.file_bytes?.length ?? 0,
    extracted_chars: String(row.extracted_text || "").length,
  };
}

class FakePostgres {
  constructor() {
    this.tables = new Map();
    this.legacyRows = new Map();
    this.fileRows = [];
    this.memoryRows = [];
    this.uploadRows = [];
    this.pinRows = [];
    this.fileMigrationRows = new Map();
    this.migrationConflicts = new Set();
    this.migrations = new Set();
    this.queryLog = [];
    this.queryFailures = [];
    this.releasedErrors = [];
  }

  failNextQuery(predicate, code = "08P01") {
    this.queryFailures.push({ predicate, error: Object.assign(new Error("simulated transient database protocol failure"), { code }) });
  }

  query(sqlValue, params = []) {
    const sql = String(sqlValue).replace(/\s+/g, " ").trim();
    const lower = sql.toLowerCase();
    this.queryLog.push({ sql, params: [...params] });
    const failureIndex = this.queryFailures.findIndex(item => item.predicate(sql, params));
    if (failureIndex >= 0) throw this.queryFailures.splice(failureIndex, 1)[0].error;
    const fileMetadata = row => metadata(row);

    if (/^(begin|commit|rollback|savepoint .+|release savepoint .+|rollback to savepoint .+)$/i.test(sql)
      || lower.startsWith("set local ") || lower.startsWith("select pg_advisory_xact_lock")) return { rows: [] };
    if (lower.includes("from pg_catalog.pg_class")) {
      const table = this.tables.get(String(params[0]));
      return { rows: table ? [{ relkind: table.relkind }] : [] };
    }
    if (lower.includes("from information_schema.columns")) {
      const table = this.tables.get(String(params[0]));
      return { rows: table ? [...table.columns.values()] : [] };
    }
    if (lower.includes("from pg_catalog.pg_constraint")) {
      const name = String(params[0] || "").split(".").at(-1);
      return { rows: (this.tables.get(name)?.keys || []).map(key_columns => ({ key_columns })) };
    }
    if (lower.startsWith("create table public.nish_ai_manager_schema_migrations")) {
      this.tables.set("nish_ai_manager_schema_migrations", compatibleMigrationTable());
      return { rows: [] };
    }
    if (lower.startsWith("create table public.ai_database (")) {
      this.tables.set("ai_database", compatibleFilesTable());
      return { rows: [] };
    }
    if (lower.startsWith("create table public.ai_memory")) {
      this.tables.set("ai_memory", compatibleMemoryTable());
      return { rows: [] };
    }
    if (lower.startsWith("create table public.nish_ai_manager_file_uploads")) {
      this.tables.set("nish_ai_manager_file_uploads", compatibleUploadsTable());
      return { rows: [] };
    }
    if (lower.startsWith("create table public.nish_ai_manager_file_migrations")) {
      this.tables.set("nish_ai_manager_file_migrations", compatibleFileMigrationsTable());
      return { rows: [] };
    }
    if (lower.startsWith("create table public.ai_database_pins")) {
      this.tables.set("ai_database_pins", tableDefinition(PIN_COLUMN_TYPES, [["user_id", "file_id"]]));
      return { rows: [] };
    }
    if (lower.startsWith("create index ")) return { rows: [] };
    if (lower.startsWith("select source_name,status,cursor_id,migrated_count,pending_count,pending_reason from public.nish_ai_manager_file_migrations")) {
      const row = this.fileMigrationRows.get(String(params[0]));
      return { rows: row ? [{ ...row }] : [] };
    }
    if (lower.startsWith("insert into public.nish_ai_manager_file_migrations")) {
      const [source_name, status, cursor_id, migrated_count, pending_count, pending_reason] = params;
      this.fileMigrationRows.set(source_name, { source_name, status, cursor_id, migrated_count, pending_count, pending_reason });
      return { rows: [] };
    }
    if (lower.startsWith("select name from public.nish_ai_manager_schema_migrations")) {
      return { rows: this.migrations.has(String(params[0])) ? [{ name: params[0] }] : [] };
    }
    if (lower.startsWith("insert into public.nish_ai_manager_schema_migrations")) {
      this.migrations.add(String(params[0]));
      return { rows: [] };
    }
    if (lower.startsWith("select source.id,source.user_id")) {
      const sourceName = lower.match(/from public\.([a-z0-9_]+) source/)?.[1];
      const [cursor, limit] = params;
      const rows = (this.legacyRows.get(sourceName) || []).filter(row => row.user_id != null
        && (!cursor || String(row.id) > String(cursor))
        && (!lower.includes("source.deleted_at is null") || row.deleted_at == null));
      rows.sort((a, b) => String(a.id).localeCompare(String(b.id)));
      return { rows: rows.slice(0, limit).map(row => ({
        id: row.id, user_id: row.user_id, filename: row.filename, extension: row.extension, media_type: row.media_type,
        file_size: Buffer.byteLength(row.file_bytes || []), sha256: row.sha256, extraction_mode: row.extraction_mode,
        extraction_status: row.extraction_status, extracted_text: row.extracted_text, storage_bytes: row.storage_bytes,
        created_at: row.created_at,
      })) };
    }
    if (lower.startsWith("select file_bytes from public.")) {
      const sourceName = lower.match(/from public\.([a-z0-9_]+)/)?.[1];
      const [id, owner] = params;
      const row = (this.legacyRows.get(sourceName) || []).find(item => item.id === id && item.user_id === owner && (!lower.includes("deleted_at is null") || item.deleted_at == null));
      return { rows: row ? [{ file_bytes: Buffer.from(row.file_bytes || []) }] : [] };
    }
    if (lower.startsWith("select target.user_id is not distinct from source.user_id")) {
      const sourceName = lower.match(/from public\.([a-z0-9_]+) source/)?.[1];
      const row = (this.legacyRows.get(sourceName) || []).find(item => item.id === params[0]);
      const target = this.fileRows.find(item => item.id === params[0]);
      if (!row || !target) return { rows: [] };
      return { rows: [{
        owner_match: target.user_id === row.user_id,
        filename_match: target.filename === row.filename,
        extension_match: target.extension === row.extension,
        media_type_match: target.media_type === row.media_type,
        bytes_match: Buffer.from(target.file_bytes).equals(Buffer.from(row.file_bytes || [])),
        sha256_match: target.sha256 === row.sha256,
        mode_match: target.extraction_mode === row.extraction_mode,
        status_match: target.extraction_status === row.extraction_status,
        text_match: target.extracted_text === row.extracted_text,
        storage_match: Number(target.storage_bytes) === Number(row.storage_bytes),
        created_match: new Date(target.created_at).getTime() === new Date(row.created_at).getTime(),
      }] };
    }
    if (lower.startsWith("insert into public.ai_database") && params.length === 12) {
      const [id, user_id, filename, extension, media_type, bytes, sha256, extraction_mode, extraction_status, extracted_text, storage_bytes, created_at] = params;
      if (this.fileRows.some(item => item.id === id)) return { rows: [] };
      const row = { id, user_id, filename, extension, media_type, file_bytes: Buffer.from(bytes), sha256, extraction_mode, extraction_status, extracted_text, storage_bytes, created_at };
      this.fileRows.push(row);
      return { rows: [{ id, file_size: row.file_bytes.byteLength, sha256 }] };
    }
    if (lower.startsWith("select 1 from public.") && lower.includes(" join public.ai_memory target on target.user_id=source.user_id")) {
      const sourceName = lower.match(/from public\.([a-z0-9_]+) source/)?.[1];
      return { rows: this.migrationConflicts.has(sourceName) ? [{ conflict: true }] : [] };
    }
    if (lower.startsWith("insert into public.ai_memory") && lower.includes(" select ")) {
      const sourceName = lower.match(/from public\.([a-z0-9_]+) source/)?.[1];
      for (const row of this.legacyRows.get(sourceName) || []) {
        if (row.user_id == null || (lower.includes("source.deleted_at is null") && row.deleted_at != null)) continue;
        if (!this.memoryRows.some(existing => existing.user_id === row.user_id && existing.note === row.note)) this.memoryRows.push({ ...row });
      }
      return { rows: [] };
    }
    if (lower.startsWith("delete from public.nish_ai_manager_file_uploads where expires_at<=now()")) return { rows: [], rowCount: 0 };
    if (lower.startsWith("delete from public.") && /returning id$/.test(lower)) {
      const sourceName = lower.match(/^delete from public\.([a-z0-9_]+)/)?.[1];
      if (sourceName && this.legacyRows.has(sourceName)) {
        const [id, owner] = params;
        const current = this.legacyRows.get(sourceName) || [];
        const removed = current.filter(row => row.id === id && row.user_id === owner
          && (!lower.includes("deleted_at is null") || row.deleted_at == null));
        this.legacyRows.set(sourceName, current.filter(row => !removed.includes(row)));
        return { rows: removed.map(row => ({ id: row.id })), rowCount: removed.length };
      }
    }
    if (lower.startsWith("select pg_database_size")) return { rows: [{ database_size_bytes: "4096" }] };
    if (lower.startsWith("select count(*)::integer as upload_count")) {
      const [owner, excludedId] = params;
      const allowance = Number(params.at(-1)) || 0;
      const rows = this.uploadRows.filter(row => row.user_id === owner && (!lower.includes("id<>$2::uuid") || !excludedId || row.id !== excludedId));
      return { rows: [{ upload_count: rows.length, reserved_bytes: String(rows.reduce((sum, row) => sum + row.expected_size + allowance, 0)) }] };
    }
    if (lower.startsWith("insert into public.nish_ai_manager_file_uploads")) {
      const [id, user_id, filename, extension, media_type, expected_size] = params;
      this.uploadRows.push({ id, user_id, filename, extension, media_type, expected_size, upload_bytes: Buffer.alloc(0) });
      return { rows: [] };
    }
    if (lower.startsWith("update public.nish_ai_manager_file_uploads")) {
      const [bytes, id, owner, expectedSize, offset] = params;
      const row = this.uploadRows.find(item => item.id === id && item.user_id === owner && item.expected_size === expectedSize && item.upload_bytes.byteLength === offset);
      if (!row || offset + Buffer.byteLength(bytes) > expectedSize) return { rows: [] };
      row.upload_bytes = Buffer.concat([row.upload_bytes, Buffer.from(bytes)]);
      return { rows: [{ bytes_received: row.upload_bytes.byteLength }] };
    }
    if (lower.startsWith("select id,filename,expected_size,octet_length(upload_bytes)::integer as bytes_received from public.nish_ai_manager_file_uploads")) {
      const [id, owner] = params;
      const row = this.uploadRows.find(item => item.id === id && item.user_id === owner);
      return { rows: row ? [{ id: row.id, filename: row.filename, expected_size: row.expected_size, bytes_received: row.upload_bytes.byteLength }] : [] };
    }
    if (lower.startsWith("select id,filename,extension,media_type,expected_size,upload_bytes from public.nish_ai_manager_file_uploads")
      || lower.startsWith("select filename,extension,media_type,expected_size,upload_bytes from public.nish_ai_manager_file_uploads")) {
      const [id, owner] = params;
      const row = this.uploadRows.find(item => item.id === id && item.user_id === owner);
      return { rows: row ? [{ ...row, upload_bytes: Buffer.from(row.upload_bytes) }] : [] };
    }
    if (lower.startsWith("delete from public.nish_ai_manager_file_uploads")) {
      const [first, owner] = params;
      const removed = lower.includes("where user_id=$1")
        ? this.uploadRows.filter(item => item.user_id === first)
        : this.uploadRows.filter(item => item.id === first && item.user_id === owner);
      this.uploadRows = this.uploadRows.filter(item => !removed.includes(item));
      return { rows: lower.includes("returning id") ? removed.map(item => ({ id: item.id })) : [], rowCount: removed.length };
    }
    if (lower.startsWith("select 1 from public.ai_database_pins")) {
      const [owner, fileId] = params;
      return { rows: this.pinRows.some(row => row.user_id === owner && row.file_id === fileId) ? [{ present: 1 }] : [] };
    }
    if (lower.startsWith("select count(*)::integer as pin_count from public.ai_database_pins")) {
      return { rows: [{ pin_count: this.pinRows.filter(row => row.user_id === params[0]).length }] };
    }
    if (lower.startsWith("insert into public.ai_database_pins")) {
      const [user_id, file_id] = params;
      if (!this.pinRows.some(row => row.user_id === user_id && row.file_id === file_id)) this.pinRows.push({ user_id, file_id, created_at: new Date() });
      return { rows: [] };
    }
    if (lower.startsWith("delete from public.ai_database_pins")) {
      const [owner, fileId] = params;
      const removed = this.pinRows.filter(row => row.user_id === owner && (!fileId || row.file_id === fileId));
      this.pinRows = this.pinRows.filter(row => !removed.includes(row));
      return { rows: [], rowCount: removed.length };
    }
    if (lower.startsWith("select file.id,file.filename,file.extension,file.media_type") && lower.includes("from public.ai_database_pins pin join public.ai_database file")) {
      const [owner, limit, textChars] = params;
      const rows = this.pinRows.filter(pin => pin.user_id === owner).flatMap(pin => {
        const file = this.fileRows.find(item => item.id === pin.file_id && item.user_id === owner);
        return file ? [{ ...metadata(file), text_preview: String(file.extracted_text || "").slice(0, textChars), created_at: file.created_at }] : [];
      }).slice(0, limit);
      return { rows };
    }
    if (lower.startsWith("select count(*)::integer as file_count") && lower.includes("from public.ai_database")) {
      const rows = this.fileRows.filter(row => row.user_id === params[0]);
      return { rows: [{ file_count: rows.length, storage_bytes: String(rows.reduce((sum, row) => sum + Number(row.storage_bytes || 0), 0)) }] };
    }
    if (lower.startsWith("with file_matches as")) {
      const [query, previewChars, limit, terms, owner] = params;
      const matches = this.fileRows.filter(row => row.user_id === owner && terms.some(term => row.filename.toLowerCase().includes(term) || String(row.extracted_text || "").toLowerCase().includes(term)));
      return { rows: matches.slice(0, limit).map(row => ({
        ...metadata(row),
        text_preview: String(row.extracted_text || "").slice(0, previewChars),
        filename_matches: terms.filter(term => row.filename.toLowerCase().includes(term)).length,
        text_matches: terms.filter(term => String(row.extracted_text || "").toLowerCase().includes(term)).length,
        query,
      })) };
    }
    if (lower.startsWith("select file.id,file.filename") && lower.includes("from public.ai_database file")) {
      let rows = this.fileRows.filter(row => row.user_id === params[0]);
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      if (lower.includes("limit $2")) rows = rows.slice(0, params[1]);
      return { rows: rows.map(row => ({ ...metadata(row), is_pinned: this.pinRows.some(pin => pin.user_id === row.user_id && pin.file_id === row.id) })) };
    }
    if (lower.startsWith("select id,filename") && lower.includes("from public.ai_database")) {
      let rows = this.fileRows.filter(row => row.user_id === params[0]);
      if (lower.includes("and id=$2")) rows = rows.filter(row => row.id === params[1]);
      else if (lower.includes("lower(filename)=lower($2)")) rows = rows.filter(row => row.filename.toLowerCase() === String(params[1]).toLowerCase());
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      if (lower.includes("limit $2")) rows = rows.slice(0, params[1]);
      return { rows: rows.map(metadata) };
    }
    if (lower.startsWith("insert into public.ai_database") && params.length === 11) {
      const row = {
        id: params[0], user_id: params[1], filename: params[2], extension: params[3], media_type: params[4],
        file_bytes: Buffer.from(params[5]), sha256: params[6], extraction_mode: params[7], extraction_status: params[8],
        extracted_text: params[9], storage_bytes: params[10], created_at: new Date(),
      };
      this.fileRows.push(row);
      return { rows: [metadata(row)] };
    }
    if (lower.startsWith("delete from public.ai_database")) {
      const before = this.fileRows.length;
      const removed = this.fileRows.filter(row => row.user_id === params[0] && (!lower.includes("and id=$2") || row.id === params[1]));
      this.fileRows = this.fileRows.filter(row => !removed.includes(row));
      return { rows: lower.includes("returning id") ? removed.map(row => ({ id: row.id })) : [], rowCount: before - this.fileRows.length };
    }
    if (lower.startsWith("select note") && lower.includes("from public.ai_memory")) {
      let rows = this.memoryRows.filter(row => row.user_id === params[0]);
      rows.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.note.localeCompare(b.note));
      if (lower.includes("limit $2")) rows = rows.slice(0, params[1]);
      return { rows: rows.map(row => ({ note: row.note, created_at: row.created_at })) };
    }
    if (lower.startsWith("insert into public.ai_memory") && lower.includes("values($1,$2)")) {
      if (!this.memoryRows.some(row => row.user_id === params[0] && row.note === params[1])) this.memoryRows.push({ user_id: params[0], note: params[1], created_at: new Date() });
      return { rows: [] };
    }
    if (lower.startsWith("delete from public.ai_memory")) {
      const before = this.memoryRows.length;
      const removed = this.memoryRows.filter(row => row.user_id === params[0] && (params.length < 2 || row.note === params[1]));
      this.memoryRows = this.memoryRows.filter(row => !removed.includes(row));
      return { rows: lower.includes("returning note") ? removed.map(row => ({ note: row.note })) : [], rowCount: before - this.memoryRows.length };
    }
    return { rows: [] };
  }
}

function normalizedPoolUrl(value) {
  const url = new URL(value);
  url.searchParams.delete("sslmode");
  return url.toString();
}

function installFakePostgres() {
  const original = Pool.prototype.connect;
  const states = new Map();
  Pool.prototype.connect = async function() {
    const key = this.options.connectionString;
    if (!states.has(key)) states.set(key, new FakePostgres());
    const database = states.get(key);
    return {
      query: async (sql, params) => database.query(sql, params),
      release(error) { if (error) database.releasedErrors.push(String(error.code || "unknown")); },
    };
  };
  return {
    stateFor(url) { return states.get(normalizedPoolUrl(url)) || (() => { const state = new FakePostgres(); states.set(normalizedPoolUrl(url), state); return state; })(); },
    restore() { Pool.prototype.connect = original; },
  };
}

function storedFile(id, filename, owner, content) {
  const bytes = text(content);
  return {
    id,
    filename,
    extension: ".txt",
    mediaType: "text/plain",
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    extractionMode: "direct-text",
    extractionStatus: "ready",
    extractedText: content,
    storageBytes: bytes.byteLength + content.length,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    owner,
  };
}

function sessionCookie(secret, now = Date.now(), ownerId = OWNER_A) {
  const nowSeconds = Math.floor(now / 1_000);
  const payload = Buffer.from(JSON.stringify({ aud: "nish-ai-database-web", sub: ownerId, iat: nowSeconds, exp: nowSeconds + 4 * 60 * 60 })).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `nish_ai_api_web_session=${payload}.${signature}`;
}

function apiRequest(path, { method = "GET", cookie = "", body, authorization = "" } = {}) {
  const headers = new Headers({ origin: "https://nish.test" });
  if (cookie) headers.set("cookie", cookie);
  if (authorization) headers.set("authorization", authorization);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request(`https://nish.test/api/ai-database${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function chatRequest(body) {
  return new Request("https://nish.test/api/ai-chat", {
    method: "POST",
    headers: { origin: "https://nish.test", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("numbered database discovery preserves sparse indices while capping optional quota settings", () => {
  const env = {
    AI_DATABASE_URL_1: postgresUrl("one"),
    AI_DATABASE_URL_2: "",
    AI_DATABASE_URL_3: postgresUrl("three"),
    AI_DATABASE_URL_0: postgresUrl("zero"),
    AI_DATABASE_URL_03: postgresUrl("leading-zero"),
    AI_DATABASE_URL_4: "https://not-a-postgres-database.example/",
    AI_DATABASE_MAX_STORAGE_BYTES: String(40 * 1024 * 1024),
    AI_DATABASE_MAX_STORAGE_BYTES_3: String(64 * 1024 * 1024),
  };
  assert.deepEqual(listAIDatabaseTargets(env).map(item => item.id), ["AI_Database_1", "AI_Database_3"]);
  assert.equal(listAIDatabaseTargets(env)[0].maxStorageBytes, AI_DATABASE_DEFAULT_QUOTA_BYTES, "deployment overrides cannot lift the hard-coded per-user database ceiling");
  assert.equal(listAIDatabaseTargets(env)[1].maxStorageBytes, AI_DATABASE_DEFAULT_QUOTA_BYTES, "numbered targets share the same bounded quota ceiling");
  assert.equal(listAIDatabaseTargets({ AI_DATABASE_URL_1: postgresUrl("default") })[0].maxStorageBytes, AI_DATABASE_DEFAULT_QUOTA_BYTES);
  assert.throws(() => getAIDatabaseTarget(env, "AI_Database_2"), { code: "AI_DATABASE_NOT_FOUND" });
});

test("numbered database files and durable memory are owner-scoped through CRUD, search, quotas, and account cleanup", async () => {
  const fake = installFakePostgres();
  try {
    const env = { AI_DATABASE_URL_1: postgresUrl("owner-crud") };
    const target = getAIDatabaseTarget(env, 1);
    const firstFile = storedFile(FILE_A, "report.txt", OWNER_A, "Revenue is 42 in the annual report.");
    const otherFile = storedFile(FILE_B, "private.txt", OWNER_B, "Revenue is 999 in a different account.");
    const savedA = await saveAIDatabaseFile(target, OWNER_A, firstFile, env);
    const savedB = await saveAIDatabaseFile(target, OWNER_B, otherFile, env);
    assert.equal(savedA.id, FILE_A);
    assert.equal(savedB.id, FILE_B);

    const listA = await listAIDatabaseFiles(target, OWNER_A, env);
    const listB = await listAIDatabaseFiles(target, OWNER_B, env);
    assert.deepEqual(listA.files.map(file => file.filename), ["report.txt"]);
    assert.deepEqual(listB.files.map(file => file.filename), ["private.txt"]);
    assert.equal(listA.fileCount, 1);
    assert.equal(listA.storageBytes, firstFile.storageBytes);
    assert.equal((await getAIDatabaseFile(target, FILE_A, OWNER_B, env)), null, "file IDs do not bypass owner scoping");
    assert.equal((await getAIDatabaseFile(target, FILE_A, OWNER_A, env)).extractedText, firstFile.extractedText);
    assert.equal((await searchAIDatabaseFiles(target, "annual report", env, { userId: OWNER_A }))[0].filename, "report.txt");
    assert.deepEqual(await searchAIDatabaseFiles(target, "annual report", env, { userId: OWNER_B }), []);
    assert.equal(await deleteAIDatabaseFile(target, FILE_A, OWNER_B, env), false);

    const savedNote = await addAIDatabaseMemoryNote(target, OWNER_A, "The annual report uses fiscal years.", env);
    assert.equal(savedNote.added, true);
    await addAIDatabaseMemoryNote(target, OWNER_B, "This is a separate private note.", env);
    assert.deepEqual((await listAIDatabaseMemoryNotes(target, OWNER_A, env)).map(row => row.note), ["The annual report uses fiscal years."]);
    assert.deepEqual((await listAIDatabaseMemoryNotes(target, OWNER_B, env)).map(row => row.note), ["This is a separate private note."]);
    assert.equal(await deleteAIDatabaseMemoryNote(target, OWNER_B, "The annual report uses fiscal years.", env), false);
    assert.equal(await deleteAIDatabaseMemoryNote(target, OWNER_A, "The annual report uses fiscal years.", env), true);
    await addAIDatabaseMemoryNote(target, OWNER_A, "Keep this note only in the first account.", env);
    assert.equal(await clearAIDatabaseMemoryNotes(target, OWNER_A, env), 1);
    assert.deepEqual(await listAIDatabaseMemoryNotes(target, OWNER_A, env), []);

    const queryCount = fake.stateFor(env.AI_DATABASE_URL_1).queryLog.length;
    await assert.rejects(() => listAIDatabaseFiles(target, "tempaichat-bearer-api", env), { code: "AI_DATABASE_ACCOUNT_REQUIRED" });
    assert.equal(fake.stateFor(env.AI_DATABASE_URL_1).queryLog.length, queryCount, "the direct service identity is rejected before database access");
    await assert.rejects(() => addAIDatabaseMemoryNote(target, OWNER_A, "my API key is not a memory note", env), { code: "AI_DATABASE_MEMORY_SECRET_BLOCKED" });
    assert.ok(AI_DATABASE_MAX_MEMORY_NOTE_CHARS === 500);
    fake.stateFor(env.AI_DATABASE_URL_1).memoryRows.push({ user_id: OWNER_A, note: "Legacy password note to remove", created_at: new Date() });
    assert.equal(await deleteAIDatabaseMemoryNote(target, OWNER_A, "Legacy password note to remove", env), true, "users can remove legacy notes even when a secret filter would reject saving them");

    await addAIDatabaseMemoryNote(target, OWNER_A, "Remove this only when the account is deleted.", env);
    await startAIDatabaseFileUpload(target, OWNER_A, {
      id: "a44a2a26-12d3-4a4c-9e3b-4e47c12f749a", filename: "pending.txt", extension: ".txt", mediaType: "text/plain", expectedBytes: 1,
    }, env);
    const removed = await deleteAIDatabaseUserData(OWNER_A, env);
    assert.equal(removed.databases, 1);
    assert.equal(fake.stateFor(env.AI_DATABASE_URL_1).uploadRows.length, 0, "account deletion also removes staged upload bytes");
    assert.equal((await listAIDatabaseFiles(target, OWNER_A, env)).fileCount, 0);
    assert.deepEqual(await listAIDatabaseMemoryNotes(target, OWNER_A, env), []);
    assert.deepEqual((await listAIDatabaseFiles(target, OWNER_B, env)).files.map(file => file.filename), ["private.txt"]);
    assert.deepEqual((await listAIDatabaseMemoryNotes(target, OWNER_B, env)).map(row => row.note), ["This is a separate private note."]);

    const statements = fake.stateFor(env.AI_DATABASE_URL_1).queryLog;
    const fileDataQueries = statements.filter(({ sql }) => /(?:from|into|delete from) public\.ai_database/i.test(sql));
    for (const entry of fileDataQueries) {
      if (/where user_id=\$1/i.test(entry.sql) || /insert into public\.ai_database/i.test(entry.sql)) {
        assert.ok(entry.params.includes(OWNER_A) || entry.params.includes(OWNER_B), "owner IDs are bound parameters rather than shared service credentials");
      }
    }
    assert.ok(statements.some(({ sql, params }) => /pg_advisory_xact_lock/.test(sql) && String(params[0]).includes(`:${OWNER_A}`)));
  } finally { fake.restore(); }
});

test("numbered database schema, file-list, and memory reads recover once from PostgreSQL protocol failures", async () => {
  const fake = installFakePostgres();
  try {
    const env = { AI_DATABASE_URL_1: postgresUrl("protocol-read-retry") };
    const target = getAIDatabaseTarget(env, 1);
    const state = fake.stateFor(env.AI_DATABASE_URL_1);
    state.failNextQuery(sql => sql.includes("FROM pg_catalog.pg_class"));

    await saveAIDatabaseFile(target, OWNER_A, storedFile(FILE_A, "retry.txt", OWNER_A, "A read can retry safely."), env);
    await addAIDatabaseMemoryNote(target, OWNER_A, "The retry keeps the database vault readable.", env);
    assert.ok(state.releasedErrors.includes("08P01"), "a protocol-failed client is discarded before schema initialization retries");

    const fileQuery = sql => sql.startsWith("SELECT file.id,file.filename");
    const fileQueriesBefore = state.queryLog.filter(entry => fileQuery(entry.sql)).length;
    state.failNextQuery(fileQuery);
    const listing = await listAIDatabaseFiles(target, OWNER_A, env);
    assert.equal(listing.files[0]?.filename, "retry.txt");
    assert.equal(state.queryLog.filter(entry => fileQuery(entry.sql)).length, fileQueriesBefore + 2, "the bounded read retries once on a fresh client");
    assert.deepEqual(Object.keys(listing).includes("__serverTiming"), false, "private timing metadata is non-enumerable and does not enter JSON responses");
    assert.ok(Number.isFinite(listing.__serverTiming?.schemaMs) && listing.__serverTiming.schemaMs >= 0);
    assert.ok(Number.isFinite(listing.__serverTiming?.queryMs) && listing.__serverTiming.queryMs >= 0);
    assert.ok(Number.isFinite(listing.__serverTiming?.totalMs) && listing.__serverTiming.totalMs >= 0);

    const memoryQuery = sql => sql.startsWith("SELECT note,created_at");
    const memoryQueriesBefore = state.queryLog.filter(entry => memoryQuery(entry.sql)).length;
    state.failNextQuery(memoryQuery);
    const notes = await listAIDatabaseMemoryNotes(target, OWNER_A, env);
    assert.deepEqual(notes.map(row => row.note), ["The retry keeps the database vault readable."]);
    assert.equal(state.queryLog.filter(entry => memoryQuery(entry.sql)).length, memoryQueriesBefore + 2, "memory listing also retries once");
    assert.deepEqual(state.releasedErrors, ["08P01", "08P01", "08P01"]);
  } finally { fake.restore(); }
});

test("numbered AI database uploads accept ordered 3 MiB chunks up to 16 MiB and finalize under the owning account", async () => {
  assert.equal(AI_DATABASE_MAX_FILE_BYTES, 16 * 1024 * 1024);
  assert.equal(AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES, 4 * 1024 * 1024);
  assert.equal(AI_DATABASE_UPLOAD_CHUNK_BYTES, 3 * 1024 * 1024);
  assert.equal(AI_DATABASE_UPLOAD_TTL_SECONDS, 30 * 60);
  const fake = installFakePostgres();
  try {
    const env = { AI_DATABASE_URL_1: postgresUrl("chunked-upload"), AI_DATABASE_MAX_STORAGE_BYTES_1: String(6 * 1024 * 1024) };
    const target = getAIDatabaseTarget(env, 1);
    const uploadId = "a44a2a26-12d3-4a4c-9e3b-4e47c12f749a";
    const filename = "large.bin";
    const mediaType = "application/octet-stream";
    const bytes = new Uint8Array(AI_DATABASE_UPLOAD_CHUNK_BYTES + 19);
    for (let index = 0; index < bytes.length; index++) bytes[index] = index % 251;

    const started = await startAIDatabaseFileUpload(target, OWNER_A, {
      id: uploadId, filename, extension: ".bin", mediaType, expectedBytes: bytes.byteLength,
    }, env);
    assert.deepEqual(started, { id: uploadId, expectedBytes: bytes.byteLength, bytesReceived: 0, expiresInSeconds: 30 * 60 });
    await assert.rejects(() => startAIDatabaseFileUpload(target, OWNER_A, {
      id: "b55b3b37-23e4-4b5d-a4f4-5f58d23a850b", filename: "second.bin", extension: ".bin", mediaType, expectedBytes: bytes.byteLength,
    }, env), { code: "AI_DATABASE_FILE_QUOTA" }, "pending chunks reserve the expected file bytes plus extraction allowance");
    assert.equal(await getAIDatabaseFileUpload(target, OWNER_B, uploadId, env), null, "another account cannot inspect the reserved bytes");

    const first = bytes.subarray(0, AI_DATABASE_UPLOAD_CHUNK_BYTES);
    const receivedAfterFirst = await appendAIDatabaseFileUploadChunk(target, OWNER_A, uploadId, {
      offset: 0, total: bytes.byteLength, bytes: first,
    }, env);
    assert.equal(receivedAfterFirst, AI_DATABASE_UPLOAD_CHUNK_BYTES);
    assert.deepEqual(await getAIDatabaseFileUploadStatus(target, OWNER_A, uploadId, env), {
      id: uploadId, filename, expectedBytes: bytes.byteLength, bytesReceived: AI_DATABASE_UPLOAD_CHUNK_BYTES,
    });
    await assert.rejects(() => appendAIDatabaseFileUploadChunk(target, OWNER_A, uploadId, {
      offset: 1, total: bytes.byteLength, bytes: bytes.subarray(1, 2),
    }, env), { code: "AI_DATABASE_UPLOAD_POSITION_INVALID" });
    const second = bytes.subarray(AI_DATABASE_UPLOAD_CHUNK_BYTES);
    assert.equal(await appendAIDatabaseFileUploadChunk(target, OWNER_A, uploadId, {
      offset: AI_DATABASE_UPLOAD_CHUNK_BYTES, total: bytes.byteLength, bytes: second,
    }, env), bytes.byteLength);
    const appendUpdate = fake.stateFor(env.AI_DATABASE_URL_1).queryLog.find(({ sql }) => /UPDATE public\.nish_ai_manager_file_uploads/i.test(sql));
    assert.ok(appendUpdate);
    assert.match(appendUpdate.sql, /expires_at=LEAST\(now\(\)\+\(\$6 \* interval '1 second'\), created_at\+interval '2 hours'\)/i,
      "the sliding 30-minute expiry never extends the absolute two-hour upload deadline");
    const staged = await getAIDatabaseFileUpload(target, OWNER_A, uploadId, env);
    assert.equal(staged.bytes.byteLength, bytes.byteLength);
    assert.ok(Buffer.from(staged.bytes).equals(Buffer.from(bytes)));

    const saved = await saveAIDatabaseFile(target, OWNER_A, {
      id: FILE_A, filename, extension: ".bin", mediaType, bytes, sha256: createHash("sha256").update(bytes).digest("hex"),
      extractionMode: "storage-only", extractionStatus: "storage_only", extractedText: "", storageBytes: bytes.byteLength,
    }, env, { uploadId });
    assert.equal(saved.filename, filename);
    assert.equal(saved.size, bytes.byteLength);
    assert.equal(fake.stateFor(env.AI_DATABASE_URL_1).uploadRows.length, 0, "successful finalization removes the temporary staging row");
    assert.equal((await getAIDatabaseFile(target, FILE_A, OWNER_A, env)).size, bytes.byteLength);
    assert.equal(await deleteAIDatabaseFileUpload(target, OWNER_B, uploadId, env), false);
  } finally { fake.restore(); }
});

test("parallel database-manager file and memory loads share migration preparation and recover from a PostgreSQL lock timeout", async () => {
  const fake = installFakePostgres();
  try {
    const env = { AI_DATABASE_URL_1: postgresUrl("manager-parallel-lock-retry") };
    const target = getAIDatabaseTarget(env, 1);
    const state = fake.stateFor(env.AI_DATABASE_URL_1);
    let schemaLocks = 0;
    state.failNextQuery((sql, params) => {
      if (!sql.toLowerCase().startsWith("select pg_advisory_xact_lock")
        || !String(params[0] || "").startsWith("nish-ai-database-schema:")) return false;
      schemaLocks++;
      return schemaLocks === 2;
    }, "55P03");

    const [listing, notes] = await Promise.all([
      listAIDatabaseFiles(target, OWNER_A, env),
      listAIDatabaseMemoryNotes(target, OWNER_A, env),
    ]);
    assert.deepEqual(listing.files, []);
    assert.deepEqual(notes, []);
    const preparationLocks = state.queryLog.filter(({ sql, params }) => sql.toLowerCase().startsWith("select pg_advisory_xact_lock")
      && String(params[0] || "").startsWith("nish-ai-database-schema:"));
    assert.equal(preparationLocks.length, 3, "one schema check, one transient migration lock timeout, then one shared successful retry");
    assert.equal(state.queryLog.filter(({ sql }) => sql === "BEGIN").length, 3,
      "parallel startup does not launch two competing legacy-migration transactions after the shared schema check");
  } finally { fake.restore(); }
});

test("legacy unowned numbered-database files are left untouched and are never assigned an owner", async () => {
  const fake = installFakePostgres();
  try {
    const url = postgresUrl("unowned-legacy");
    const env = { AI_DATABASE_URL_1: url };
    const state = fake.stateFor(url);
    state.tables.set("nish_ai_database_files", tableDefinition(FILE_COLUMN_TYPES.filter(([name]) => name !== "user_id"), [["id"]]));
    const legacy = storedFile(FILE_A, "old-unowned.txt", OWNER_A, "This row used to have no owner column.");
    delete legacy.owner;
    const legacyRow = {
      id: legacy.id, filename: legacy.filename, extension: legacy.extension, media_type: legacy.mediaType,
      file_bytes: Buffer.from(legacy.bytes), sha256: legacy.sha256, extraction_mode: legacy.extractionMode,
      extraction_status: legacy.extractionStatus, extracted_text: legacy.extractedText,
      storage_bytes: legacy.storageBytes, created_at: legacy.createdAt,
    };
    state.legacyRows.set("nish_ai_database_files", [{ ...legacyRow, user_id: undefined }]);

    await ensureAIDatabaseSchema(getAIDatabaseTarget(env, 1), env);
    assert.equal(state.fileRows.length, 0);
    assert.equal(state.legacyRows.get("nish_ai_database_files").length, 1);
    assert.ok(!state.queryLog.some(({ sql }) => /insert into public\.ai_database/i.test(sql) && /VALUES\(/i.test(sql)));
    assert.ok(!state.queryLog.some(({ sql }) => /update public\.nish_ai_database_files|delete from public\.nish_ai_database_files/i.test(sql)));
    assert.deepEqual((await listAIDatabaseFiles(getAIDatabaseTarget(env, 1), OWNER_A, env)).files, []);
  } finally { fake.restore(); }
});

test("migration copies only legacy records with explicit owners and rejects conflicting IDs without replacing data", async () => {
  const fake = installFakePostgres();
  try {
    const url = postgresUrl("owned-legacy-migration");
    const env = { AI_DATABASE_URL_1: url };
    const state = fake.stateFor(url);
    state.tables.set("nish_ai_database_files", tableDefinition(FILE_COLUMN_TYPES, [["id"]], { nullable: new Set(["user_id"]) }));
    const owned = storedFile(FILE_A, "owned-legacy.txt", OWNER_A, "This record has an explicit account UUID.");
    const unowned = storedFile(FILE_B, "still-unowned.txt", OWNER_B, "This row has no explicit database owner.");
    const toLegacyRow = file => ({
      id: file.id, user_id: file.owner ?? null, filename: file.filename, extension: file.extension,
      media_type: file.mediaType, file_bytes: Buffer.from(file.bytes), sha256: file.sha256,
      extraction_mode: file.extractionMode, extraction_status: file.extractionStatus,
      extracted_text: file.extractedText, storage_bytes: file.storageBytes, created_at: file.createdAt,
    });
    state.legacyRows.set("nish_ai_database_files", [toLegacyRow(owned), { ...toLegacyRow(unowned), user_id: null }]);

    const target = getAIDatabaseTarget(env, 1);
    await ensureAIDatabaseSchema(target, env);
    assert.equal((await listAIDatabaseFiles(target, OWNER_A, env)).files[0].filename, "owned-legacy.txt");
    assert.deepEqual((await listAIDatabaseFiles(target, OWNER_B, env)).files, []);
    const candidateScan = state.queryLog.find(({ sql }) => /select source\.id,source\.user_id[\s\S]*from public\.nish_ai_database_files source/i.test(sql));
    assert.ok(candidateScan);
    assert.match(candidateScan.sql, /source\.user_id is not null/i);
    assert.ok(state.fileMigrationRows.get("nish_ai_database_files").status === "complete");
    assert.equal(state.legacyRows.get("nish_ai_database_files").length, 1, "only the validated owned copy is removed; the unowned source row remains for manual review");
    assert.equal(state.legacyRows.get("nish_ai_database_files")[0].user_id, null);

    const conflictUrl = postgresUrl("conflicting-legacy-migration");
    const conflictEnv = { AI_DATABASE_URL_1: conflictUrl };
    const conflictState = fake.stateFor(conflictUrl);
    conflictState.tables.set("ai_database", compatibleFilesTable());
    conflictState.tables.set("ai_memory", compatibleMemoryTable());
    conflictState.tables.set("nish_ai_database_files", tableDefinition(FILE_COLUMN_TYPES, [["id"]]));
    conflictState.fileRows.push({
      id: FILE_A, user_id: OWNER_B, filename: "different-existing.txt", extension: ".txt", media_type: "text/plain",
      file_bytes: Buffer.from("existing"), sha256: "b".repeat(64), extraction_mode: "direct-text", extraction_status: "ready",
      extracted_text: "existing target value", storage_bytes: 8, created_at: new Date("2026-01-01T00:00:00Z"),
    });
    const conflictFile = storedFile(FILE_A, "legacy-collision.txt", OWNER_A, "legacy content");
    conflictState.legacyRows.set("nish_ai_database_files", [toLegacyRow(conflictFile)]);
    conflictState.migrationConflicts.add("nish_ai_database_files");

    const conflictStatus = await ensureAIDatabaseSchema(getAIDatabaseTarget(conflictEnv, 1), conflictEnv);
    assert.equal(conflictStatus.status, "pending", "conflicting destination IDs are deferred for review without replacing data");
    assert.equal(conflictState.fileRows[0].filename, "different-existing.txt");
    assert.equal(conflictState.fileMigrationRows.get("nish_ai_database_files").status, "pending");
    assert.ok(!conflictState.queryLog.some(({ sql }) => /insert into public\.ai_database/i.test(sql) && /VALUES\(/i.test(sql)));
  } finally { fake.restore(); }
});

test("completed legacy migrations never resurrect account data deleted from a shared core database", async () => {
  const fake = installFakePostgres();
  try {
    const url = postgresUrl("same-core-and-numbered-database");
    const env = { AIVEN_DATABASE_URL: url, AI_DATABASE_URL_1: url };
    const state = fake.stateFor(url);
    state.tables.set("nish_ai_files_cloudphone", tableDefinition(FILE_COLUMN_TYPES, [["id"]]));
    state.tables.set("nish_ai_memory_cloudphone", tableDefinition(MEMORY_COLUMN_TYPES, [["user_id", "note"]]));
    const coreFile = storedFile(FILE_A, "account-file.txt", OWNER_A, "Owned data copied to the numbered vault.");
    const legacyCoreFile = {
      id: coreFile.id, user_id: coreFile.owner, filename: coreFile.filename, extension: coreFile.extension,
      media_type: coreFile.mediaType, file_bytes: Buffer.from(coreFile.bytes), sha256: coreFile.sha256,
      extraction_mode: coreFile.extractionMode, extraction_status: coreFile.extractionStatus,
      extracted_text: coreFile.extractedText, storage_bytes: coreFile.storageBytes,
      created_at: new Date("2026-01-01T00:00:00Z"),
    };
    state.legacyRows.set("nish_ai_files_cloudphone", [legacyCoreFile]);
    state.legacyRows.set("nish_ai_memory_cloudphone", [{
      user_id: OWNER_A,
      note: "A core account note copied once.",
      created_at: new Date("2026-01-02T00:00:00Z"),
    }]);

    const target = getAIDatabaseTarget(env, 1);
    await ensureAIDatabaseSchema(target, env);
    assert.equal(state.fileRows.length, 1);
    assert.equal(state.memoryRows.length, 1);
    assert.equal(state.fileMigrationRows.get("nish_ai_files_cloudphone").status, "complete");
    assert.ok(state.migrations.has("legacy-memory-v1:nish_ai_memory_cloudphone"));

    await deleteAIDatabaseUserData(OWNER_A, env);
    assert.equal(state.fileRows.length, 0);
    assert.equal(state.memoryRows.length, 0);
    assert.equal(state.legacyRows.get("nish_ai_files_cloudphone").length, 0, "a verified copied source is removed so its bytes are not stored twice");

    globalThis.__nishAIDatabaseSchemas.delete(url);
    await ensureAIDatabaseSchema(target, env);
    assert.equal(state.fileRows.length, 0, "a cold start does not resurrect deleted file copies");
    assert.equal(state.memoryRows.length, 0, "a cold start does not resurrect deleted memory copies");
  } finally { fake.restore(); }
});

test("incompatible public schemas are rejected before any schema DDL or data migration", async () => {
  const fake = installFakePostgres();
  try {
    const url = postgresUrl("incompatible-schema");
    const env = { AI_DATABASE_URL_1: url };
    const state = fake.stateFor(url);
    state.tables.set("ai_database", compatibleFilesTable());
    state.tables.set("ai_memory", compatibleMemoryTable({ types: { note: "varchar" } }));
    state.tables.set("nish_ai_database_files", tableDefinition(FILE_COLUMN_TYPES, [["id"]]));
    state.legacyRows.set("nish_ai_database_files", [storedFile(FILE_A, "must-not-migrate.txt", OWNER_A, "not copied")]);

    await assert.rejects(() => ensureAIDatabaseSchema(getAIDatabaseTarget(env, 1), env), { code: "AI_DATABASE_SCHEMA_CONFLICT" });
    assert.equal(state.fileRows.length, 0);
    assert.ok(!state.queryLog.some(({ sql }) => /^(create table|create index|alter table|insert into|update |delete from)/i.test(sql)));

    const noDefaultUrl = postgresUrl("missing-required-default");
    const noDefaultEnv = { AI_DATABASE_URL_1: noDefaultUrl };
    const noDefaultState = fake.stateFor(noDefaultUrl);
    noDefaultState.tables.set("ai_database", compatibleFilesTable());
    noDefaultState.tables.get("ai_database").columns.get("created_at").column_default = null;
    noDefaultState.tables.set("ai_memory", compatibleMemoryTable());
    await assert.rejects(() => ensureAIDatabaseSchema(getAIDatabaseTarget(noDefaultEnv, 1), noDefaultEnv), { code: "AI_DATABASE_SCHEMA_CONFLICT" });
    assert.ok(!noDefaultState.queryLog.some(({ sql }) => /^(create table|create index|alter table|insert into|update |delete from)/i.test(sql)));

    const migrationTableUrl = postgresUrl("incompatible-migration-ledger");
    const migrationTableEnv = { AI_DATABASE_URL_1: migrationTableUrl };
    const migrationTableState = fake.stateFor(migrationTableUrl);
    migrationTableState.tables.set("ai_database", compatibleFilesTable());
    migrationTableState.tables.set("ai_memory", compatibleMemoryTable());
    migrationTableState.tables.set("nish_ai_manager_schema_migrations", compatibleMigrationTable());
    migrationTableState.tables.get("nish_ai_manager_schema_migrations").columns.get("completed_at").column_default = null;
    await assert.rejects(() => ensureAIDatabaseSchema(getAIDatabaseTarget(migrationTableEnv, 1), migrationTableEnv), { code: "AI_DATABASE_SCHEMA_CONFLICT" });
    assert.ok(!migrationTableState.queryLog.some(({ sql }) => /^(create table|create index|alter table|insert into|update |delete from)/i.test(sql)));
  } finally { fake.restore(); }
});

test("database-manager web login verifies the shared Bearer password server-side and issues an HttpOnly owner-scoped session", async () => {
  const password = "the-same-server-side-api-bearer-password";
  const secret = "test-only-session-secret-that-is-long-enough-123456";
  const connectionKey = "test-pages-vercel-connection-key-".padEnd(64, "d");
  const now = Date.now();
  const received = [];
  const handlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    fetchImpl: async (url, options) => {
      const headers = new Headers(options.headers);
      const authorization = headers.get("authorization");
      received.push({ url: String(url), options, headers, authorization });
      return authorization === `Bearer ${password}`
        ? new Response(JSON.stringify({ ok: true, purpose: "web-login" }), { headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
    },
  });
  const env = { SESSION_SECRET: secret, DATABASE_CONNECTION_KEY: connectionKey };
  const login = (value, currentHandlers = handlers) => currentHandlers.session(apiRequest("/session", {
    method: "POST",
    body: { password: value },
  }), env);

  const success = await login(password);
  assert.equal(success.status, 200);
  const successBody = await success.json();
  assert.deepEqual(successBody, { ok: true, expiresInSeconds: 4 * 60 * 60 });
  assert.equal(received[0].url, "https://nishproductions.pages.dev/nishaichat/api/web");
  assert.equal(received[0].authorization, `Bearer ${password}`, "the web manager verifies the exact password used by direct Bearer clients");
  assert.equal(received[0].options.method, "POST");
  assert.equal(received[0].options.body, undefined, "the password is not forwarded in a request body");
  assert.equal(received[0].headers.get("x-database-connection-key"), null, "the relay secret is not sent to the public password verifier");
  assert.ok(received[0].headers.get("x-ncp-client-ip-signature"), "the source address is authenticated with a server-only signature");
  assert.doesNotMatch(received[0].url, /password|token|secret/i, "the password is not placed in a URL");
  const cookieHeader = success.headers.get("set-cookie");
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /Secure/);
  assert.match(cookieHeader, /SameSite=Strict/);
  assert.match(cookieHeader, /Path=\/api\/ai-database/);
  assert.doesNotMatch(cookieHeader, new RegExp(password));
  const managerCookie = cookieHeader.split(";")[0];
  const sessionRequest = new Request("https://nish.test/api/ai-database", { headers: { cookie: managerCookie } });
  assert.equal(verifyAIDatabaseWebSession(sessionRequest, env, now, OWNER_A), true);
  assert.equal(verifyAIDatabaseWebSession(sessionRequest, env, now, OWNER_B), false, "a valid manager password cookie is still bound to the account that unlocked it");
  assert.equal(verifyAIDatabaseWebSession(sessionRequest, env, now), false, "an ownerless manager session is never accepted");
  assert.doesNotMatch(JSON.stringify({ body: successBody, cookieHeader }), new RegExp(password));

  const invalid = await login(`${password}-wrong`);
  assert.equal(invalid.status, 401);
  assert.match((await invalid.json()).error, /Incorrect API password/);
  assert.equal(received[1].authorization, `Bearer ${password}-wrong`);

  const ownerlessHandlers = createAIDatabaseHandlers({
    getUserImpl: async () => null,
    fetchImpl: async () => assert.fail("an API password alone must not create an owner-bound database session"),
  });
  const ownerless = await login(password, ownerlessHandlers);
  assert.equal(ownerless.status, 401);
  assert.equal((await ownerless.json()).code, "AI_DATABASE_ACCOUNT_REQUIRED");

  let unconfiguredVerifierCalls = 0;
  const unconfiguredHandlers = createAIDatabaseHandlers({
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    fetchImpl: async () => { unconfiguredVerifierCalls++; return new Response("{}", { status: 200 }); },
  });
  const unconfigured = await unconfiguredHandlers.session(apiRequest("/session", {
    method: "POST",
    body: { password },
  }), { SESSION_SECRET: secret });
  assert.equal(unconfigured.status, 503);
  assert.equal(unconfiguredVerifierCalls, 0, "missing server-side relay/session configuration fails closed");

  let nonOwnerVerifierCalls = 0;
  let nonOwnerDatabaseReads = 0;
  let nonOwnerTargetReads = 0;
  let nonOwnerFileReads = 0;
  const nonOwnerHandlers = createAIDatabaseHandlers({
    getUserImpl: async () => ({ id: OWNER_B, role: "user" }),
    fetchImpl: async () => { nonOwnerVerifierCalls++; return new Response(JSON.stringify({ ok: true })); },
    listAIDatabaseTargetsImpl: () => { nonOwnerDatabaseReads++; return []; },
    getAIDatabaseTargetImpl: () => { nonOwnerTargetReads++; return target; },
    listAIDatabaseFilesImpl: async () => { nonOwnerFileReads++; return { files: [] }; },
  });
  const nonOwnerLogin = await nonOwnerHandlers.session(apiRequest("/session", { method: "POST", body: { password } }), { SESSION_SECRET: secret, DATABASE_CONNECTION_KEY: connectionKey });
  assert.equal(nonOwnerLogin.status, 403);
  assert.equal((await nonOwnerLogin.json()).code, "AI_DATABASE_OWNER_REQUIRED");
  const nonOwnerList = await nonOwnerHandlers.listDatabases(apiRequest("", { cookie: sessionCookie(secret, now, OWNER_B) }), { SESSION_SECRET: secret });
  assert.equal(nonOwnerList.status, 403);
  const nonOwnerFiles = await nonOwnerHandlers.listFiles(apiRequest("/files?database=AI_Database_1", {
    cookie: sessionCookie(secret, now, OWNER_B),
  }), { SESSION_SECRET: secret });
  assert.equal(nonOwnerFiles.status, 403);
  assert.equal((await nonOwnerFiles.json()).code, "AI_DATABASE_OWNER_REQUIRED");
  assert.equal(nonOwnerVerifierCalls, 0, "a regular signed-in account cannot unlock the numbered database manager");
  assert.equal(nonOwnerDatabaseReads, 0, "owner authorization runs before any numbered database configuration is read");
  assert.equal(nonOwnerTargetReads, 0, "regular accounts are rejected before an upload target is selected");
  assert.equal(nonOwnerFileReads, 0, "regular accounts cannot read numbered-vault file rows");

  let switchedAccountDatabaseReads = 0;
  const switchedAccountHandlers = createAIDatabaseHandlers({
    getUserImpl: async () => ({ id: OWNER_B, role: "admin" }),
    listAIDatabaseTargetsImpl: () => { switchedAccountDatabaseReads++; return []; },
  });
  const switchedAccount = await switchedAccountHandlers.listDatabases(apiRequest("", { cookie: sessionCookie(secret, now, OWNER_A) }), { SESSION_SECRET: secret });
  assert.equal(switchedAccount.status, 401);
  assert.equal(switchedAccountDatabaseReads, 0, "an owner-A password cookie cannot authorize a later owner-B account session");
});

test("database-manager sessions derive their cookie key from the existing proxy secret when SESSION_SECRET is absent", async () => {
  const connectionKey = "existing-proxy-key-for-derived-ai-vault-session-0123456789";
  const now = Date.now();
  const handlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    fetchImpl: async () => new Response(JSON.stringify({ ok: true, purpose: "web-login" }), { headers: { "content-type": "application/json" } }),
  });
  const response = await handlers.session(apiRequest("/session", {
    method: "POST",
    body: { password: "existing-bearer-password" },
  }), { DATABASE_CONNECTION_KEY: connectionKey });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const sessionRequest = new Request("https://nish.test/api/ai-database", { headers: { cookie } });
  assert.equal(verifyAIDatabaseWebSession(sessionRequest, { DATABASE_CONNECTION_KEY: connectionKey }, now, OWNER_A), true);
  assert.equal(verifyAIDatabaseWebSession(sessionRequest, { SESSION_SECRET: "different-session-key-for-domain-separation-test-0123456789" }, now, OWNER_A), false, "the derived key cannot be replayed under a distinct account-session secret");
});

test("database-manager API session and shared Bearer password never substitute for an account owner", async () => {
  const secret = "test-only-session-secret-that-is-long-enough-123456";
  const now = Date.now();
  const target = { id: "AI_Database_1", label: "AI_Database_1", index: 1, url: postgresUrl("api-redacted", "private-test-url-marker"), maxFiles: 50, maxStorageBytes: 25 * 1024 * 1024 };
  const owners = [];
  const handlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    listAIDatabaseTargetsImpl: () => [target],
    getAIDatabaseTargetImpl: (_env, value) => {
      assert.equal(value, "AI_Database_1");
      return target;
    },
    listAIDatabaseFilesImpl: async (_target, userId) => {
      owners.push(userId);
      return {
        files: [{
          id: FILE_A, filename: "private.txt", extension: ".txt", mediaType: "text/plain", size: 12,
          sha256: "private-checksum-marker", extractionMode: "private-parser-marker", extractionStatus: "ready",
          extractedCharacters: 8, createdAt: "2026-12-01T00:00:00.000Z", storageBytes: 900, isPinned: true,
        }],
        fileCount: 1, storageBytes: 900, maxFiles: 50, maxStorageBytes: target.maxStorageBytes,
        fileStorageRemainingBytes: target.maxStorageBytes - 900,
        databaseSizeBytes: 5_000_000, storageLimitSource: "private-config-marker",
        storageMigration: { status: "pending", pendingSources: [{ source: "private-table-marker", reason: "private-schema-marker" }] },
      };
    },
    listAIDatabaseMemoryNotesImpl: async (_target, userId) => { owners.push(userId); return [{ note: "Database-specific fact." }]; },
    addAIDatabaseMemoryNoteImpl: async (_target, userId, note) => { owners.push(userId); return { added: true, notes: [note] }; },
    deleteAIDatabaseMemoryNoteImpl: async (_target, userId, note) => { owners.push(userId); return note === "Database-specific fact."; },
    clearAIDatabaseMemoryNotesImpl: async (_target, userId) => { owners.push(userId); return 1; },
  });
  const env = { SESSION_SECRET: secret };
  const cookie = sessionCookie(secret, now);

  const databasesResponse = await handlers.listDatabases(apiRequest("", { cookie }), env);
  const databasesText = await databasesResponse.text();
  assert.equal(databasesResponse.status, 200);
  assert.doesNotMatch(databasesText, /private-test-url-marker|postgres:\/\//, "connection URLs and credentials are never sent to the browser");
  const databaseMetadata = JSON.parse(databasesText);
  assert.equal(databaseMetadata.fileMaxBytes, 16 * 1024 * 1024);
  assert.equal(databaseMetadata.directUploadMaxBytes, 4 * 1024 * 1024);
  assert.equal(databaseMetadata.uploadChunkBytes, 3 * 1024 * 1024);
  assert.deepEqual(databaseMetadata.databases.map(({ id, label }) => [id, label]), [["vault-01", "File Vault 01"]]);
  assert.doesNotMatch(databasesText, /AI_Database|DATABASE_URL|connection variable/i, "browser-facing manager metadata uses generic vault references");

  const filesResponse = await handlers.listFiles(apiRequest("/files?database=vault-01", { cookie }), env);
  assert.equal(filesResponse.status, 200);
  const fileListing = await filesResponse.json();
  assert.deepEqual(fileListing.files[0], {
    id: FILE_A,
    filename: "private.txt",
    extension: ".txt",
    mediaType: "text/plain",
    size: 12,
    searchable: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    isPinned: true,
  });
  assert.equal(fileListing.olderFilesUnavailable, true, "only a generic partial-availability flag is exposed");
  assert.equal(fileListing.databaseSizeBytes, undefined);
  assert.equal(fileListing.storageLimitSource, undefined);
  assert.equal(fileListing.storageMigration, undefined);
  assert.doesNotMatch(JSON.stringify(fileListing), /AI_Database|private-checksum-marker|private-parser-marker|private-config-marker|private-table-marker|private-schema-marker|sha256|extractionMode|databaseSizeBytes|storageLimitSource|storageMigration|pendingSources/i);
  const memoryResponse = await handlers.listMemory(apiRequest("/memory?database=vault-01", { cookie }), env);
  assert.deepEqual((await memoryResponse.json()).notes, ["Database-specific fact."]);
  const saveResponse = await handlers.addMemory(apiRequest("/memory", { method: "POST", cookie, body: { database: "vault-01", note: "A bounded private note." } }), env);
  assert.equal(saveResponse.status, 200);
  const removeResponse = await handlers.deleteMemory(apiRequest("/memory?database=vault-01&note=Database-specific%20fact.", { method: "DELETE", cookie }), env);
  assert.equal(removeResponse.status, 200);
  const clearResponse = await handlers.deleteMemory(apiRequest("/memory?database=vault-01", { method: "DELETE", cookie }), env);
  assert.equal(clearResponse.status, 200);
  assert.deepEqual(owners, [OWNER_A, OWNER_A, OWNER_A, OWNER_A, OWNER_A]);

  let databaseReads = 0;
  const ownerlessHandlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => null,
    listAIDatabaseFilesImpl: async () => { databaseReads++; return { files: [] }; },
  });
  const bearerOnly = await ownerlessHandlers.listFiles(apiRequest("/files", {
    cookie,
    authorization: "Bearer shared-service-credential",
  }), env);
  const denied = await bearerOnly.json();
  assert.equal(bearerOnly.status, 401);
  assert.equal(denied.code, "AI_DATABASE_ACCOUNT_REQUIRED");
  assert.equal(databaseReads, 0);
});

test("protected download URLs omit vault identifiers and resolve an owner-scoped file by ID", async () => {
  const secret = "test-only-session-secret-that-is-long-enough-123456";
  const now = Date.now();
  const targets = [
    { id: "AI_Database_1", index: 1, url: postgresUrl("download-one"), maxFiles: 50, maxStorageBytes: 1_000 },
    { id: "AI_Database_3", index: 3, url: postgresUrl("download-three"), maxFiles: 50, maxStorageBytes: 1_000 },
  ];
  const fileId = "123e4567-e89b-42d3-a456-426614174000";
  const lookups = [];
  const handlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    listAIDatabaseTargetsImpl: () => targets,
    getAIDatabaseFileImpl: async (target, id, userId) => {
      lookups.push([target.id, id, userId]);
      if (target.id !== "AI_Database_3" || id !== fileId || userId !== OWNER_A) return null;
      return { id, filename: "private-report.pdf", bytes: new Uint8Array([80, 68, 70]) };
    },
  });
  const response = await handlers.getFile(apiRequest(`/files/${fileId}/content`, {
    cookie: sessionCookie(secret, now),
  }), { SESSION_SECRET: secret }, fileId, { download: true });
  assert.equal(response.status, 200);
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [80, 68, 70]);
  assert.deepEqual(lookups, [
    ["AI_Database_1", fileId, OWNER_A],
    ["AI_Database_3", fileId, OWNER_A],
  ]);
  assert.doesNotMatch(response.headers.get("content-disposition"), /AI_Database|database=/i);
});

test("database-manager API hides PostgreSQL errors and internal schema diagnostics", async () => {
  const secret = "test-only-session-secret-that-is-long-enough-123456";
  const now = Date.now();
  const target = { id: "AI_Database_1", index: 1, url: postgresUrl("protocol-error-api"), maxFiles: 50, maxStorageBytes: 25 * 1024 * 1024 };
  const handlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    getAIDatabaseTargetImpl: () => target,
    listAIDatabaseFilesImpl: async () => { throw Object.assign(new Error("private PostgreSQL protocol detail"), { code: "08P01" }); },
  });
  const response = await handlers.listFiles(apiRequest("/files?database=AI_Database_1", {
    cookie: sessionCookie(secret, now),
  }), { SESSION_SECRET: secret });
  const result = await response.json();
  assert.equal(response.status, 503);
  assert.equal(result.code, "AI_DATABASE_UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(result), /08P01|private PostgreSQL protocol detail|AI_Database_1|postgres/i);

  const schemaHandlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    getAIDatabaseTargetImpl: () => target,
    listAIDatabaseFilesImpl: async () => {
      throw Object.assign(new Error("private schema migration detail"), { code: "AI_DATABASE_SCHEMA_CONFLICT", status: 409 });
    },
  });
  const schemaResponse = await schemaHandlers.listFiles(apiRequest("/files?database=vault-01", {
    cookie: sessionCookie(secret, now),
  }), { SESSION_SECRET: secret });
  const schemaResult = await schemaResponse.json();
  assert.equal(schemaResponse.status, 409);
  assert.equal(schemaResult.code, "AI_DATABASE_REQUEST_INVALID");
  assert.doesNotMatch(JSON.stringify(schemaResult), /AI_DATABASE_SCHEMA_CONFLICT|private schema migration detail|schema|migration|AI_Database_1/i);
});

test("numbered database upload routes enforce 16 MiB sessions and 3 MiB ordered chunk requests", async () => {
  const secret = "test-only-session-secret-that-is-long-enough-123456";
  const now = Date.now();
  const target = {
    id: "AI_Database_1", label: "AI_Database_1", index: 1,
    url: postgresUrl("upload-api"), maxFiles: 50, maxStorageBytes: 25 * 1024 * 1024,
  };
  const cookie = sessionCookie(secret, now);
  const startedUploads = [];
  const appended = [];
  const uploadId = "a44a2a26-12d3-4a4c-9e3b-4e47c12f749a";
  const handlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    getAIDatabaseTargetImpl: (_env, value) => {
      assert.equal(value, "AI_Database_1");
      return target;
    },
    startAIDatabaseFileUploadImpl: async (_target, owner, upload) => {
      startedUploads.push({ owner, upload });
      return { id: upload.id, expectedBytes: upload.expectedBytes, bytesReceived: 0, expiresInSeconds: 1_800 };
    },
    appendAIDatabaseFileUploadChunkImpl: async (_target, owner, id, chunk) => {
      appended.push({ owner, id, chunk });
      return chunk.offset + chunk.bytes.byteLength;
    },
    getAIDatabaseFileUploadStatusImpl: async (_target, owner, id) => {
      assert.equal(owner, OWNER_A);
      assert.equal(id, uploadId);
      return { id, filename: "large.txt", expectedBytes: 8, bytesReceived: 4 };
    },
  });
  const env = { SESSION_SECRET: secret };
  const tooLarge = await handlers.startFileUpload(apiRequest("/files/uploads", {
    method: "POST", cookie, body: { database: "vault-01", filename: "too-large.txt", size: AI_DATABASE_MAX_FILE_BYTES + 1 },
  }), env);
  assert.equal(tooLarge.status, 413);
  assert.equal(startedUploads.length, 0);

  const started = await handlers.startFileUpload(apiRequest("/files/uploads", {
    method: "POST", cookie, body: { database: "vault-01", filename: "large.txt", size: 5 * 1024 * 1024 },
  }), env);
  assert.equal(started.status, 200);
  const startBody = await started.json();
  assert.equal(startBody.maxFileBytes, 16 * 1024 * 1024);
  assert.equal(startBody.directUploadMaxBytes, 4 * 1024 * 1024);
  assert.equal(startBody.chunkBytes, 3 * 1024 * 1024);
  assert.equal(startedUploads[0].owner, OWNER_A);
  assert.equal(startedUploads[0].upload.expectedBytes, 5 * 1024 * 1024);

  const directForm = new FormData();
  directForm.set("database", target.id);
  directForm.set("file", new File([new Uint8Array(AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES + 1)], "direct-too-large.txt", { type: "text/plain" }));
  const directRequest = new Request("https://nish.test/api/ai-database/files", {
    method: "POST", headers: { origin: "https://nish.test", cookie }, body: directForm,
  });
  const directRejected = await handlers.uploadFile(directRequest, env);
  assert.equal(directRejected.status, 413, "the direct API path remains capped at 4 MiB even though chunk sessions allow 16 MiB");

  const request = new Request(`https://nish.test/api/ai-database/files/uploads/${uploadId}?database=vault-01`, {
    method: "PUT",
    headers: {
      origin: "https://nish.test", cookie,
      "content-type": "application/octet-stream",
      "content-range": "bytes 0-3/8",
    },
    body: new Uint8Array([1, 2, 3, 4]),
  });
  const appendedResponse = await handlers.putFileUploadChunk(request, env, uploadId);
  assert.equal(appendedResponse.status, 200);
  assert.equal((await appendedResponse.json()).receivedBytes, 4);
  assert.equal(appended[0].owner, OWNER_A);
  assert.equal(appended[0].id, uploadId);
  assert.deepEqual([...appended[0].chunk.bytes], [1, 2, 3, 4]);
  const statusResponse = await handlers.getFileUpload(apiRequest(`/files/uploads/${uploadId}?database=vault-01`, { cookie }), env, uploadId);
  const uploadStatus = await statusResponse.json();
  assert.deepEqual(uploadStatus, {
    ok: true, uploadId, filename: "large.txt", receivedBytes: 4, totalBytes: 8, expiresInSeconds: 1_800,
  });
  assert.doesNotMatch(JSON.stringify(uploadStatus), /AI_Database|database=/i);

  const invalidRange = new Request(`https://nish.test/api/ai-database/files/uploads/${uploadId}?database=vault-01`, {
    method: "PUT",
    headers: { origin: "https://nish.test", cookie, "content-type": "application/octet-stream", "content-range": "bytes 0-3/8" },
    body: new Uint8Array([1, 2, 3]),
  });
  const rejected = await handlers.putFileUploadChunk(invalidRange, env, uploadId);
  assert.equal(rejected.status, 400);
  assert.equal(appended.length, 1, "malformed chunk lengths are rejected before persistence");
});

test("numbered database completion extracts text from files larger than the shared attachment input limit", async () => {
  const secret = "test-only-session-secret-that-is-long-enough-123456";
  const now = Date.now();
  const target = { id: "AI_Database_1", label: "AI_Database_1", index: 1, url: postgresUrl("large-completion"), maxFiles: 50, maxStorageBytes: 25 * 1024 * 1024 };
  const cookie = sessionCookie(secret, now);
  const uploadId = "a44a2a26-12d3-4a4c-9e3b-4e47c12f749a";
  const bytes = new Uint8Array(5 * 1024 * 1024).fill(0x61);
  let savedFile;
  const handlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    getAIDatabaseTargetImpl: () => target,
    getAIDatabaseFileUploadImpl: async (_target, owner, id) => {
      assert.equal(owner, OWNER_A);
      assert.equal(id, uploadId);
      return { id, filename: "large.txt", extension: ".txt", mediaType: "text/plain", expectedBytes: bytes.byteLength, bytes };
    },
    saveAIDatabaseFileImpl: async (_target, owner, file, _env, options) => {
      assert.equal(owner, OWNER_A);
      assert.equal(options.uploadId, uploadId);
      savedFile = file;
      return { id: file.id, filename: file.filename, size: file.bytes.byteLength, sha256: file.sha256, extractionStatus: file.extractionStatus };
    },
    listAIDatabaseFilesImpl: async () => null,
  });
  const response = await handlers.completeFileUpload(apiRequest(`/files/uploads/${uploadId}/complete?database=vault-01`, {
    method: "POST", cookie,
  }), { SESSION_SECRET: secret }, uploadId);
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.file.size, 5 * 1024 * 1024);
  assert.equal(result.file.searchable, true);
  assert.equal(result.file.sha256, undefined);
  assert.equal(result.file.extractionMode, undefined);
  assert.equal(result.file.storageBytes, undefined);
  assert.equal(result.extraction, undefined);
  assert.equal(result.capability, undefined);
  assert.doesNotMatch(JSON.stringify(result), /AI_Database|sha256|extractionMode|storageBytes|private-parser/i);
  assert.equal(savedFile.extractionStatus, "ready");
  assert.equal(savedFile.extractionMode, "direct-text");
  assert.ok(new TextEncoder().encode(savedFile.extractedText).byteLength <= 128 * 1024);
});

test("direct Bearer chat remains temporary-only, while a signed-in selected account loads separate database memory", async () => {
  const env = { BAZAARLINK_API_KEY: "test-provider-key", AI_DATABASE_URL_1: postgresUrl("chat-memory") };
  let captured;
  let coreSchemaCalls = 0;
  let databaseMemoryCalls = 0;
  const databaseTargetImpl = (_env, value) => {
    assert.equal(value, "AI_Database_1");
    return { id: "AI_Database_1", index: 1, url: env.AI_DATABASE_URL_1 };
  };
  const direct = await aiChat({
    request: chatRequest({ messages: [{ role: "user", content: "Summarize my selected database." }], selectedAIDatabase: "AI_Database_1" }),
    env,
    trustedTempAIChat: true,
    getUserImpl: async () => null,
    ensureSchemaImpl: async () => { coreSchemaCalls++; },
    databaseTargetImpl,
    listAIDatabaseMemoryNotesImpl: async () => { databaseMemoryCalls++; return []; },
    createAIStreamResponseImpl: async options => { captured = options; return new Response("temporary response"); },
  });
  assert.equal(direct.status, 403, "a shared Bearer caller cannot select a private database without an account session");
  assert.equal(coreSchemaCalls, 0);
  assert.equal(databaseMemoryCalls, 0);
  assert.equal(captured, undefined);

  const temporary = await aiChat({
    request: chatRequest({ messages: [{ role: "user", content: "Answer without private state." }] }),
    env,
    trustedTempAIChat: true,
    getUserImpl: async () => null,
    ensureSchemaImpl: async () => { coreSchemaCalls++; },
    listAIMemoryNotesImpl: async () => { throw new Error("must not load account memory"); },
    listAIDatabaseMemoryNotesImpl: async () => { databaseMemoryCalls++; return []; },
    createAIStreamResponseImpl: async options => { captured = options; return new Response("temporary response"); },
  });
  assert.equal(temporary.status, 200);
  assert.equal(await temporary.text(), "temporary response");
  assert.equal(captured.allowAIDatabaseTools, false);
  assert.equal(captured.databaseMemoryNotes.length, 0);
  assert.equal(databaseMemoryCalls, 0);
  assert.equal(coreSchemaCalls, 0);

  let nonOwnerDatabaseLookups = 0;
  const nonOwner = await aiChat({
    request: chatRequest({ messages: [{ role: "user", content: "Read the numbered database." }], selectedAIDatabase: "AI_Database_1" }),
    env,
    getUserImpl: async () => ({ id: OWNER_B, role: "user" }),
    ensureSchemaImpl: async () => { coreSchemaCalls++; },
    databaseTargetImpl: () => { nonOwnerDatabaseLookups++; return { id: "AI_Database_1", url: env.AI_DATABASE_URL_1 }; },
    listAIDatabaseMemoryNotesImpl: async () => { databaseMemoryCalls++; return []; },
    createAIStreamResponseImpl: async () => assert.fail("a non-owner must not reach chat generation with numbered database access"),
  });
  assert.equal(nonOwner.status, 403);
  assert.equal((await nonOwner.json()).code, "AI_DATABASE_OWNER_REQUIRED");
  assert.equal(nonOwnerDatabaseLookups, 0);
  assert.equal(databaseMemoryCalls, 0);

  let ownerSeen;
  const signedIn = await aiChat({
    request: chatRequest({
      messages: [{ role: "user", content: "Use the selected project's notes." }],
      memoryNotes: ["Browser-local chat note."],
      selectedFileVault: "vault-01",
    }),
    env,
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    ensureSchemaImpl: async () => { coreSchemaCalls++; },
    listAIMemoryNotesImpl: async userId => { ownerSeen = userId; return [{ note: "Account-wide note." }]; },
    databaseTargetImpl,
    listAIDatabaseMemoryNotesImpl: async (target, userId) => {
      assert.equal(target.id, "AI_Database_1");
      ownerSeen = userId;
      databaseMemoryCalls++;
      return [{ note: "Account-wide note." }, { note: "Private selected-database note." }];
    },
    listPinnedAIDatabaseFilesImpl: async (target, userId) => {
      assert.equal(target.id, "AI_Database_1");
      assert.equal(userId, OWNER_A);
      return [];
    },
    createAIStreamResponseImpl: async options => { captured = options; return new Response("signed-in response"); },
  });
  assert.equal(signedIn.status, 200);
  assert.equal(ownerSeen, OWNER_A);
  assert.equal(captured.userId, OWNER_A);
  assert.equal(captured.selectedDatabaseId, "AI_Database_1");
  assert.equal(captured.allowAIDatabaseTools, true);
  assert.deepEqual(captured.memoryNotes, ["Browser-local chat note.", "Account-wide note."]);
  assert.deepEqual(captured.databaseMemoryNotes, ["Private selected-database note."]);
  assert.equal(databaseMemoryCalls, 1);
});

test("selected database memory reaches provider context as a separate untrusted note block", async () => {
  let providerMessages = [];
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "What does this project prefer?" }],
    memoryNotes: ["Account-wide fact."],
    databaseMemoryNotes: ["This project's default currency is INR."],
    selectedDatabaseId: "AI_Database_1",
    allowAIDatabaseTools: true,
    userId: OWNER_A,
    env: { BAZAARLINK_API_KEY: "test-provider-key" },
    providerHealthStore: new Map(),
    fetchImpl: async (_url, options) => {
      providerMessages = JSON.parse(options.body).messages;
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "INR." } }] }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(response.status, 200);
  await response.text();
  assert.ok(providerMessages.some(message => message.role === "system" && message.content.includes("Account-wide fact.")));
  assert.ok(providerMessages.some(message => message.role === "system" && message.content.includes("selected file vault") && message.content.includes("This project's default currency is INR.")));
  await assert.rejects(() => createAIStreamResponse({
    messages: [{ role: "user", content: "No private database." }],
    databaseMemoryNotes: ["Must be rejected without a selection."],
    env: { BAZAARLINK_API_KEY: "test-provider-key" },
  }), /requires a signed-in account and explicit database selection/);
});

test("file-manager bootstrap returns concurrent listings with sanitized Server-Timing stages", async () => {
  const secret = "test-only-session-secret-that-is-long-enough-123456";
  const now = Date.now();
  const target = { id: "AI_Database_1", index: 1, url: postgresUrl("private-database-url-marker"), maxFiles: 50, maxStorageBytes: 25 * 1024 * 1024 };
  let tick = 0;
  const warnings = [];
  const withTiming = (value, timing) => {
    Object.defineProperty(value, "__serverTiming", { value: timing, enumerable: false });
    return value;
  };
  const handlers = createAIDatabaseHandlers({
    now: () => now,
    timingNow: () => { tick += 1_000; return tick; },
    logger: { warn: (...args) => warnings.push(args) },
    getUserImpl: async () => ({ id: OWNER_A, role: "admin" }),
    listAIDatabaseTargetsImpl: () => [target],
    getAIDatabaseTargetImpl: (_env, value) => {
      assert.equal(value, "AI_Database_1");
      return target;
    },
    listAIDatabaseFilesImpl: async () => withTiming({ files: [], fileCount: 0, storageBytes: 0, maxFiles: 50, maxStorageBytes: target.maxStorageBytes, fileStorageRemainingBytes: target.maxStorageBytes }, { schemaMs: 7_000, queryMs: 1_250, totalMs: 8_250 }),
    listAIDatabaseMemoryNotesImpl: async () => withTiming([{ note: "Private note stays only in the authorized response." }], { schemaMs: 4_500, queryMs: 2_500, totalMs: 7_000 }),
  });
  const env = { SESSION_SECRET: secret };
  const cookie = sessionCookie(secret, now);
  const bootstrap = await handlers.listDatabases(apiRequest("/?include=manager&database=vault-01", { cookie }), env);
  assert.equal(bootstrap.status, 200);
  const bootstrapTiming = bootstrap.headers.get("server-timing");
  for (const stage of ["auth", "schema", "files", "memory", "total"]) assert.match(bootstrapTiming, new RegExp(`(?:^|, )${stage};dur=\\d`));
  assert.match(bootstrapTiming, /schema;dur=7000/);
  assert.match(bootstrapTiming, /files;dur=1250/);
  assert.match(bootstrapTiming, /memory;dur=2500/);
  const bodyText = await bootstrap.text();
  assert.match(bodyText, /selectedDatabase/);
  assert.match(bodyText, /fileListing/);
  assert.match(bodyText, /memoryNotes/);
  assert.doesNotMatch(bodyText, /private-database-url-marker|postgres:\/\/|AI_Database_1/);

  const cookieOnly = sessionCookie(secret, now);
  const unauthenticatedHandlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => null,
    listAIDatabaseTargetsImpl: () => assert.fail("unauthenticated users must be denied before listing configured vaults"),
  });
  const noSession = await unauthenticatedHandlers.listDatabases(apiRequest("/", { cookie: cookieOnly }), env);
  assert.equal(noSession.status, 401);
  assert.equal((await noSession.json()).code, "AI_DATABASE_ACCOUNT_REQUIRED");

  const failedSessionStore = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => { throw new Error(`database diagnostic ${"private-db-host"}`); },
    listAIDatabaseTargetsImpl: () => assert.fail("session-store failures must not proceed to vault discovery"),
  });
  const unavailableSession = await failedSessionStore.listDatabases(apiRequest("/", { cookie }), env);
  assert.equal(unavailableSession.status, 503);
  const sessionBody = await unavailableSession.json();
  assert.equal(sessionBody.code, "AI_DATABASE_ACCOUNT_SESSION_UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(sessionBody), /private-db-host|database diagnostic/i);
  assert.ok(warnings.some(([message, details]) => message === "[ncp private files] slow protected load" && details.route === "manager-bootstrap"));
  assert.doesNotMatch(JSON.stringify(warnings), /private-database-url-marker|private-db-host|OWNER_A|AI_Database_1/);
});
