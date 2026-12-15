import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Pool } from "pg";
import {
  AI_DATABASE_DEFAULT_QUOTA_BYTES,
  AI_DATABASE_MAX_MEMORY_NOTE_CHARS,
  addAIDatabaseMemoryNote,
  clearAIDatabaseMemoryNotes,
  deleteAIDatabaseFile,
  deleteAIDatabaseMemoryNote,
  deleteAIDatabaseUserData,
  ensureAIDatabaseSchema,
  getAIDatabaseFile,
  getAIDatabaseTarget,
  listAIDatabaseFiles,
  listAIDatabaseMemoryNotes,
  listAIDatabaseTargets,
  saveAIDatabaseFile,
  searchAIDatabaseFiles,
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
const MIGRATION_COLUMN_TYPES = [["name", "text"], ["completed_at", "timestamptz"]];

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
    columns: new Map(entries.map(([name, type]) => [name, column(name, types[name] || type, { nullable: nullable.has(name), defaultValue: ["extension", "media_type", "extraction_mode", "extraction_status", "extracted_text", "created_at", "completed_at"].includes(name) ? "test_default" : null })])),
    keys: keyColumns,
  };
}

function compatibleFilesTable() { return tableDefinition(FILE_COLUMN_TYPES, [["id"]]); }
function compatibleMemoryTable(options = {}) { return tableDefinition(MEMORY_COLUMN_TYPES, [["user_id", "note"]], options); }
function compatibleMigrationTable() { return tableDefinition(MIGRATION_COLUMN_TYPES, [["name"]]); }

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
    this.migrationConflicts = new Set();
    this.migrations = new Set();
    this.queryLog = [];
  }

  query(sqlValue, params = []) {
    const sql = String(sqlValue).replace(/\s+/g, " ").trim();
    const lower = sql.toLowerCase();
    this.queryLog.push({ sql, params: [...params] });

    if (/^(begin|commit|rollback)$/i.test(sql) || lower.startsWith("set local ") || lower.startsWith("select pg_advisory_xact_lock")) return { rows: [] };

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
    if (lower.startsWith("create table public.files")) {
      this.tables.set("files", compatibleFilesTable());
      return { rows: [] };
    }
    if (lower.startsWith("create table public.ai_memory")) {
      this.tables.set("ai_memory", compatibleMemoryTable());
      return { rows: [] };
    }
    if (lower.startsWith("create index ")) return { rows: [] };
    if (lower.startsWith("select name from public.nish_ai_manager_schema_migrations")) {
      return { rows: this.migrations.has(String(params[0])) ? [{ name: params[0] }] : [] };
    }
    if (lower.startsWith("insert into public.nish_ai_manager_schema_migrations")) {
      this.migrations.add(String(params[0]));
      return { rows: [] };
    }

    if (lower.startsWith("select 1 from public.") && lower.includes(" join public.files target on target.id=source.id")) {
      const sourceName = lower.match(/from public\.([a-z0-9_]+) source/)?.[1];
      return { rows: this.migrationConflicts.has(sourceName) ? [{ conflict: true }] : [] };
    }
    if (lower.startsWith("select 1 from public.") && lower.includes(" join public.ai_memory target on target.user_id=source.user_id")) {
      const sourceName = lower.match(/from public\.([a-z0-9_]+) source/)?.[1];
      return { rows: this.migrationConflicts.has(sourceName) ? [{ conflict: true }] : [] };
    }
    if (lower.startsWith("insert into public.files") && lower.includes(" select ")) {
      const sourceName = lower.match(/from public\.([a-z0-9_]+) source/)?.[1];
      const sourceRows = this.legacyRows.get(sourceName) || [];
      for (const row of sourceRows) {
        if (row.user_id == null || (lower.includes("source.deleted_at is null") && row.deleted_at != null)) continue;
        if (!this.fileRows.some(existing => existing.id === row.id)) this.fileRows.push({ ...row, file_bytes: Buffer.from(row.file_bytes || []) });
      }
      return { rows: [] };
    }
    if (lower.startsWith("insert into public.ai_memory") && lower.includes(" select ")) {
      const sourceName = lower.match(/from public\.([a-z0-9_]+) source/)?.[1];
      for (const row of this.legacyRows.get(sourceName) || []) {
        if (row.user_id == null || (lower.includes("source.deleted_at is null") && row.deleted_at != null)) continue;
        if (!this.memoryRows.some(existing => existing.user_id === row.user_id && existing.note === row.note)) this.memoryRows.push({ ...row });
      }
      return { rows: [] };
    }

    if (lower.startsWith("select pg_database_size")) return { rows: [{ database_size_bytes: "4096" }] };
    if (lower.startsWith("select count(*)::integer as file_count") && lower.includes("from public.files")) {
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
    if (lower.startsWith("select id,filename") && lower.includes("from public.files")) {
      let rows = this.fileRows.filter(row => row.user_id === params[0]);
      if (lower.includes("and id=$2")) rows = rows.filter(row => row.id === params[1]);
      else if (lower.includes("lower(filename)=lower($2)")) rows = rows.filter(row => row.filename.toLowerCase() === String(params[1]).toLowerCase());
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      if (lower.includes("limit $2")) rows = rows.slice(0, params[1]);
      return { rows: rows.map(metadata) };
    }
    if (lower.startsWith("insert into public.files") && lower.includes("values (")) {
      const row = {
        id: params[0], user_id: params[1], filename: params[2], extension: params[3], media_type: params[4],
        file_bytes: Buffer.from(params[5]), sha256: params[6], extraction_mode: params[7], extraction_status: params[8],
        extracted_text: params[9], storage_bytes: params[10], created_at: new Date(),
      };
      this.fileRows.push(row);
      return { rows: [metadata(row)] };
    }
    if (lower.startsWith("delete from public.files")) {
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
    return { query: async (sql, params) => database.query(sql, params), release() {} };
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
    sha256: "a".repeat(64),
    extractionMode: "direct-text",
    extractionStatus: "ready",
    extractedText: content,
    storageBytes: bytes.byteLength + content.length,
    owner,
  };
}

function sessionCookie(secret, now = Date.now()) {
  const nowSeconds = Math.floor(now / 1_000);
  const payload = Buffer.from(JSON.stringify({ aud: "nish-ai-database-web", iat: nowSeconds, exp: nowSeconds + 4 * 60 * 60 })).toString("base64url");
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

test("numbered database discovery preserves sparse indices and existing optional quota settings", () => {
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
  assert.equal(listAIDatabaseTargets(env)[0].maxStorageBytes, 40 * 1024 * 1024);
  assert.equal(listAIDatabaseTargets(env)[1].maxStorageBytes, 64 * 1024 * 1024);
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
    const removed = await deleteAIDatabaseUserData(OWNER_A, env);
    assert.equal(removed.databases, 1);
    assert.equal((await listAIDatabaseFiles(target, OWNER_A, env)).fileCount, 0);
    assert.deepEqual(await listAIDatabaseMemoryNotes(target, OWNER_A, env), []);
    assert.deepEqual((await listAIDatabaseFiles(target, OWNER_B, env)).files.map(file => file.filename), ["private.txt"]);
    assert.deepEqual((await listAIDatabaseMemoryNotes(target, OWNER_B, env)).map(row => row.note), ["This is a separate private note."]);

    const statements = fake.stateFor(env.AI_DATABASE_URL_1).queryLog;
    const fileDataQueries = statements.filter(({ sql }) => /(?:from|into|delete from) public\.files/i.test(sql));
    for (const entry of fileDataQueries) {
      if (/where user_id=\$1/i.test(entry.sql) || /insert into public\.files/i.test(entry.sql)) {
        assert.ok(entry.params.includes(OWNER_A) || entry.params.includes(OWNER_B), "owner IDs are bound parameters rather than shared service credentials");
      }
    }
    assert.ok(statements.some(({ sql, params }) => /pg_advisory_xact_lock/.test(sql) && String(params[0]).includes(`:${OWNER_A}`)));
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
    const { owner: _notPersisted, ...legacyRow } = legacy;
    state.legacyRows.set("nish_ai_database_files", [{ ...legacyRow, user_id: undefined }]);

    await ensureAIDatabaseSchema(getAIDatabaseTarget(env, 1), env);
    assert.equal(state.fileRows.length, 0);
    assert.equal(state.legacyRows.get("nish_ai_database_files").length, 1);
    assert.ok(!state.queryLog.some(({ sql }) => /insert into public\.files[\s\S]*from public\.nish_ai_database_files/i.test(sql)));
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
    const toLegacyRow = ({ owner, ...file }) => ({ ...file, user_id: owner ?? null, file_bytes: Buffer.from(file.bytes) });
    state.legacyRows.set("nish_ai_database_files", [toLegacyRow(owned), { ...toLegacyRow(unowned), user_id: null }]);

    const target = getAIDatabaseTarget(env, 1);
    await ensureAIDatabaseSchema(target, env);
    assert.equal((await listAIDatabaseFiles(target, OWNER_A, env)).files[0].filename, "owned-legacy.txt");
    assert.deepEqual((await listAIDatabaseFiles(target, OWNER_B, env)).files, []);
    const copy = state.queryLog.find(({ sql }) => /insert into public\.files[\s\S]*from public\.nish_ai_database_files/i.test(sql));
    assert.ok(copy);
    assert.match(copy.sql, /source\.user_id is not null/i);
    assert.equal(state.legacyRows.get("nish_ai_database_files").length, 2, "migration preserves the source table");

    const conflictUrl = postgresUrl("conflicting-legacy-migration");
    const conflictEnv = { AI_DATABASE_URL_1: conflictUrl };
    const conflictState = fake.stateFor(conflictUrl);
    conflictState.tables.set("files", compatibleFilesTable());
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

    await assert.rejects(() => ensureAIDatabaseSchema(getAIDatabaseTarget(conflictEnv, 1), conflictEnv), { code: "AI_DATABASE_MIGRATION_CONFLICT" });
    assert.equal(conflictState.fileRows[0].filename, "different-existing.txt");
    assert.ok(!conflictState.queryLog.some(({ sql }) => /insert into public\.files[\s\S]*from public\.nish_ai_database_files/i.test(sql)));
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
    const { owner, ...fileWithoutOwner } = coreFile;
    state.legacyRows.set("nish_ai_files_cloudphone", [{
      ...fileWithoutOwner,
      user_id: owner,
      file_bytes: Buffer.from(fileWithoutOwner.bytes),
      created_at: new Date("2026-01-01T00:00:00Z"),
    }]);
    state.legacyRows.set("nish_ai_memory_cloudphone", [{
      user_id: OWNER_A,
      note: "A core account note copied once.",
      created_at: new Date("2026-01-02T00:00:00Z"),
    }]);

    const target = getAIDatabaseTarget(env, 1);
    await ensureAIDatabaseSchema(target, env);
    assert.equal(state.fileRows.length, 1);
    assert.equal(state.memoryRows.length, 1);
    assert.ok(state.migrations.has("legacy-files-v1:nish_ai_files_cloudphone"));
    assert.ok(state.migrations.has("legacy-memory-v1:nish_ai_memory_cloudphone"));

    await deleteAIDatabaseUserData(OWNER_A, env);
    assert.equal(state.fileRows.length, 0);
    assert.equal(state.memoryRows.length, 0);
    assert.equal(state.legacyRows.get("nish_ai_files_cloudphone").length, 1, "the legacy source is preserved for other account features");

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
    state.tables.set("files", compatibleFilesTable());
    state.tables.set("ai_memory", compatibleMemoryTable({ types: { note: "varchar" } }));
    state.tables.set("nish_ai_database_files", tableDefinition(FILE_COLUMN_TYPES, [["id"]]));
    state.legacyRows.set("nish_ai_database_files", [storedFile(FILE_A, "must-not-migrate.txt", OWNER_A, "not copied")]);

    await assert.rejects(() => ensureAIDatabaseSchema(getAIDatabaseTarget(env, 1), env), { code: "AI_DATABASE_SCHEMA_CONFLICT" });
    assert.equal(state.fileRows.length, 0);
    assert.ok(!state.queryLog.some(({ sql }) => /^(create table|create index|alter table|insert into|update |delete from)/i.test(sql)));

    const noDefaultUrl = postgresUrl("missing-required-default");
    const noDefaultEnv = { AI_DATABASE_URL_1: noDefaultUrl };
    const noDefaultState = fake.stateFor(noDefaultUrl);
    noDefaultState.tables.set("files", compatibleFilesTable());
    noDefaultState.tables.get("files").columns.get("created_at").column_default = null;
    noDefaultState.tables.set("ai_memory", compatibleMemoryTable());
    await assert.rejects(() => ensureAIDatabaseSchema(getAIDatabaseTarget(noDefaultEnv, 1), noDefaultEnv), { code: "AI_DATABASE_SCHEMA_CONFLICT" });
    assert.ok(!noDefaultState.queryLog.some(({ sql }) => /^(create table|create index|alter table|insert into|update |delete from)/i.test(sql)));

    const migrationTableUrl = postgresUrl("incompatible-migration-ledger");
    const migrationTableEnv = { AI_DATABASE_URL_1: migrationTableUrl };
    const migrationTableState = fake.stateFor(migrationTableUrl);
    migrationTableState.tables.set("files", compatibleFilesTable());
    migrationTableState.tables.set("ai_memory", compatibleMemoryTable());
    migrationTableState.tables.set("nish_ai_manager_schema_migrations", compatibleMigrationTable());
    migrationTableState.tables.get("nish_ai_manager_schema_migrations").columns.get("completed_at").column_default = null;
    await assert.rejects(() => ensureAIDatabaseSchema(getAIDatabaseTarget(migrationTableEnv, 1), migrationTableEnv), { code: "AI_DATABASE_SCHEMA_CONFLICT" });
    assert.ok(!migrationTableState.queryLog.some(({ sql }) => /^(create table|create index|alter table|insert into|update |delete from)/i.test(sql)));
  } finally { fake.restore(); }
});

test("database-manager web login verifies the shared Bearer password server-side and issues an HttpOnly owner-scoped session", async () => {
  const password = "the-same-server-side-api-bearer-password";
  const secret = "test-only-session-secret";
  const connectionKey = "test-pages-vercel-connection-key";
  const now = Date.now();
  const received = [];
  const handlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => ({ id: OWNER_A }),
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
  assert.equal(received[0].url, "https://nishproductions.pages.dev/tempaichat/api/web");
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
  const sessionCookie = cookieHeader.split(";")[0];
  const sessionRequest = new Request("https://nish.test/api/ai-database", { headers: { cookie: sessionCookie } });
  assert.equal(verifyAIDatabaseWebSession(sessionRequest, env, now), true);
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
    getUserImpl: async () => ({ id: OWNER_A }),
    fetchImpl: async () => { unconfiguredVerifierCalls++; return new Response("{}", { status: 200 }); },
  });
  const unconfigured = await unconfiguredHandlers.session(apiRequest("/session", {
    method: "POST",
    body: { password },
  }), { SESSION_SECRET: secret });
  assert.equal(unconfigured.status, 503);
  assert.equal(unconfiguredVerifierCalls, 0, "missing server-side relay/session configuration fails closed");
});

test("database-manager API session and shared Bearer password never substitute for an account owner", async () => {
  const secret = "test-only-session-secret";
  const now = Date.now();
  const target = { id: "AI_Database_1", label: "AI_Database_1", index: 1, url: postgresUrl("api-redacted", "private-test-url-marker"), maxFiles: 50, maxStorageBytes: 25 * 1024 * 1024 };
  const owners = [];
  const handlers = createAIDatabaseHandlers({
    now: () => now,
    getUserImpl: async () => ({ id: OWNER_A }),
    listAIDatabaseTargetsImpl: () => [target],
    getAIDatabaseTargetImpl: (_env, value) => {
      assert.equal(value, "AI_Database_1");
      return target;
    },
    listAIDatabaseFilesImpl: async (_target, userId) => { owners.push(userId); return { files: [], fileCount: 0, storageBytes: 0, maxFiles: 50, maxStorageBytes: target.maxStorageBytes, fileStorageRemainingBytes: target.maxStorageBytes }; },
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

  const filesResponse = await handlers.listFiles(apiRequest("/files?database=AI_Database_1", { cookie }), env);
  assert.equal(filesResponse.status, 200);
  const memoryResponse = await handlers.listMemory(apiRequest("/memory?database=AI_Database_1", { cookie }), env);
  assert.deepEqual((await memoryResponse.json()).notes, ["Database-specific fact."]);
  const saveResponse = await handlers.addMemory(apiRequest("/memory", { method: "POST", cookie, body: { database: "AI_Database_1", note: "A bounded private note." } }), env);
  assert.equal(saveResponse.status, 200);
  const removeResponse = await handlers.deleteMemory(apiRequest("/memory?database=AI_Database_1&note=Database-specific%20fact.", { method: "DELETE", cookie }), env);
  assert.equal(removeResponse.status, 200);
  const clearResponse = await handlers.deleteMemory(apiRequest("/memory?database=AI_Database_1", { method: "DELETE", cookie }), env);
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

  let ownerSeen;
  const signedIn = await aiChat({
    request: chatRequest({
      messages: [{ role: "user", content: "Use the selected project's notes." }],
      memoryNotes: ["Browser-local chat note."],
      selectedAIDatabase: "AI_Database_1",
    }),
    env,
    getUserImpl: async () => ({ id: OWNER_A }),
    ensureSchemaImpl: async () => { coreSchemaCalls++; },
    listAIMemoryNotesImpl: async userId => { ownerSeen = userId; return [{ note: "Account-wide note." }]; },
    databaseTargetImpl,
    listAIDatabaseMemoryNotesImpl: async (target, userId) => {
      assert.equal(target.id, "AI_Database_1");
      ownerSeen = userId;
      databaseMemoryCalls++;
      return [{ note: "Account-wide note." }, { note: "Private selected-database note." }];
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
  assert.ok(providerMessages.some(message => message.role === "system" && message.content.includes("Per-database memory") && message.content.includes("This project's default currency is INR.")));
  await assert.rejects(() => createAIStreamResponse({
    messages: [{ role: "user", content: "No private database." }],
    databaseMemoryNotes: ["Must be rejected without a selection."],
    env: { BAZAARLINK_API_KEY: "test-provider-key" },
  }), /requires a signed-in account and explicit database selection/);
});
