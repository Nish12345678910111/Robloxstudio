import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequest as pagesMiddleware } from "../functions/_middleware.js";
import { createTextShareHandlers } from "../functions/api/text-share.js";
import { listTextShareIds, addTextShareId, removeTextShareIds } from "../functions/_lib/db.js";
import { getPostgresPoolRegistry } from "../functions/_lib/postgres-pools.js";
import { verifyPassword } from "../functions/_lib/passwords.js";
import {
  TEXT_SHARE_CREATE_LIMIT,
  TEXT_SHARE_CREATE_WINDOW_MS,
  TEXT_SHARE_ID_RE,
  TEXT_SHARE_LIST_LIMIT,
  TEXT_SHARE_LIST_WINDOW_MS,
  TEXT_SHARE_MAX_BYTES,
  TEXT_SHARE_PREVIEW_MAX_CHARS,
  TEXT_SHARE_PREVIEW_MAX_LINES,
  TEXT_SHARE_TTL_MS,
  ensureTextShareSchema,
  getTextShare,
  insertTextShare,
  listExpiredTextShareIds,
  listOwnedTextSharePreviewsByIds,
  listTextSharesByIds,
  makeTextShareEditToken,
  makeTextShareId,
  makeTextSharePreview,
  textShareRepository,
  updateTextShare,
} from "../functions/_lib/text-share.js";

const ORIGIN = "https://nishproductions.pages.dev";
const OWNER = Object.freeze({ id: "share-owner", username: "share_owner", role: "user" });

class LocalD1Statement {
  constructor(database, sql) { this.database = database; this.sql = sql; this.values = []; }
  bind(...values) { this.values = values; return this; }
  async run() {
    const result = this.database.sqlite.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid || 0) } };
  }
  async first() { return this.database.sqlite.prepare(this.sql).get(...this.values) || null; }
  async all() { return { success: true, results: this.database.sqlite.prepare(this.sql).all(...this.values) }; }
}

class LocalD1 {
  constructor() { this.sqlite = new DatabaseSync(":memory:"); this.queries = []; }
  prepare(sql) { this.queries.push(String(sql)); return new LocalD1Statement(this, sql); }
  async batch(statements) {
    this.sqlite.exec("SAVEPOINT d1_batch");
    try {
      const results = statements.map(statement => {
        const prepared = this.sqlite.prepare(statement.sql);
        if (/\bRETURNING\b/i.test(statement.sql) || /^\s*SELECT\b/i.test(statement.sql)) {
          const rows = prepared.all(...statement.values);
          const changes = Number(this.sqlite.prepare("SELECT changes() AS changes").get().changes || 0);
          return { success: true, results: rows, meta: { changes } };
        }
        const result = prepared.run(...statement.values);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      });
      this.sqlite.exec("RELEASE SAVEPOINT d1_batch");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK TO SAVEPOINT d1_batch");
      this.sqlite.exec("RELEASE SAVEPOINT d1_batch");
      throw error;
    }
  }
  close() { this.sqlite.close(); }
}

function makeAccountReferences() {
  const byUser = new Map();
  return {
    byUser,
    async list(userId) { return [...(byUser.get(userId) || [])]; },
    async add(userId, id, _env, maximum = 100) {
      const current = byUser.get(userId) || [];
      if (current.includes(id)) return current;
      if (current.length >= maximum) {
        const error = new Error("account share limit reached");
        error.code = "TEXT_SHARE_ACCOUNT_LIMIT";
        throw error;
      }
      const next = [...current, id];
      byUser.set(userId, next);
      return next;
    },
    async remove(ids) {
      const remove = new Set(ids);
      for (const [userId, current] of byUser) byUser.set(userId, current.filter(id => !remove.has(id)));
      return { rowCount: 1 };
    },
  };
}

function makeHarness({ user = null, ip = "203.0.113.14", now = Date.parse("2026-12-12T12:00:00.000Z"), accountStore = false, repository = textShareRepository } = {}) {
  const env = { DB: new LocalD1(), ACCOUNT_STORE: accountStore };
  const accountReferences = makeAccountReferences();
  const config = { user, ip, now };
  const handlers = createTextShareHandlers({
    getUserImpl: async () => config.user,
    ensureAccountSchemaImpl: async () => {},
    accountReferences,
    accountStoreConfigured: () => env.ACCOUNT_STORE,
    repository,
    clientIpImpl: () => config.ip,
    nowImpl: () => config.now,
  });
  return { env, handlers, accountReferences, config, close: () => env.DB.close() };
}

function request(path, { method = "GET", body, editToken = "", headers = {} } = {}) {
  const requestHeaders = new Headers({ origin: ORIGIN, "sec-fetch-site": "same-origin", accept: "application/json", ...headers });
  const init = { method, headers: requestHeaders };
  if (body !== undefined) {
    requestHeaders.set("content-type", "application/json");
    init.body = JSON.stringify(body);
  }
  if (editToken) requestHeaders.set("x-text-share-edit-token", editToken);
  return new Request(`${ORIGIN}${path}`, init);
}

function context(req, env, params = {}) { return { request: req, env, params }; }

async function jsonResponse(response) { return response.json(); }

function readerCookieFrom(response) {
  const header = String(response.headers.get("set-cookie") || "");
  assert.match(header, /; HttpOnly; Secure; SameSite=Lax/i);
  assert.match(header, /; Path=\/api\/text-share(?:;|$)/i);
  const cookie = header.split(";", 1)[0];
  assert.match(cookie, /^__Secure-nish_text_share_reader=[A-Za-z0-9_-]{43}$/);
  return cookie;
}

function newRecord(id, createdAt, expiresAt, content = "text") {
  return {
    id,
    content,
    ...makeTextSharePreview(content),
    created_at: createdAt,
    expires_at: expiresAt,
    password_hash: null,
    edit_token_hash: null,
    burn_after_read: 0,
    burned_at: "",
    is_burned: 0,
    updated_at: createdAt,
  };
}

test("Text Share IDs are 12-character URL-safe cryptographic values with practical uniqueness", () => {
  const ids = Array.from({ length: 2_000 }, () => makeTextShareId());
  assert.ok(ids.every(id => TEXT_SHARE_ID_RE.test(id)));
  assert.equal(new Set(ids).size, ids.length);
  const editToken = makeTextShareEditToken();
  assert.match(editToken, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(editToken, makeTextShareId());
});

test("D1 shared text roundtrip supports insert, read, account listing, edit, and expiry indexing", async () => {
  const d1 = new LocalD1();
  const env = { DB: d1 };
  const createdAt = "2026-12-12T12:00:00.000Z";
  const expiresAt = new Date(Date.parse(createdAt) + TEXT_SHARE_TTL_MS).toISOString();
  const id = makeTextShareId();
  try {
    await ensureTextShareSchema(env);
    const row = newRecord(id, createdAt, expiresAt, "Hello, shared text!\nSecond line.");
    assert.equal(await insertTextShare(row, env), true);
    assert.equal(await insertTextShare(row, env), false, "duplicate IDs do not overwrite existing content");
    assert.deepEqual({ ...(await getTextShare(id, env)) }, row);
    const listed = await listTextSharesByIds([id], createdAt, env);
    assert.deepEqual(listed.map(value => ({ ...value })), [{
      id,
      preview: row.preview,
      preview_truncated: row.preview_truncated,
      burn_after_read: 0,
      created_at: row.created_at,
      expires_at: row.expires_at,
      password_hash: row.password_hash,
      updated_at: row.updated_at,
    }]);
    assert.equal(listed[0].content, undefined, "the share-list query does not read full text content");
    assert.equal((await listExpiredTextShareIds(new Date(Date.parse(expiresAt) - 1).toISOString(), env)).length, 0);
    assert.deepEqual(await listExpiredTextShareIds(expiresAt, env), [id]);

    const updatedAt = "2026-12-13T08:30:00.000Z";
    const updated = await updateTextShare(id, {
      content: "Edited text",
      passwordHash: "scrypt$hash-placeholder",
      updatedAt,
      nowIso: updatedAt,
    }, env);
    assert.equal(updated.content, "Edited text");
    assert.equal(updated.preview, "Edited text");
    assert.equal(updated.preview_truncated, 0);
    assert.equal(updated.password_hash, "scrypt$hash-placeholder");
    assert.equal(updated.expires_at, expiresAt, "editing does not extend the original expiry");
    assert.equal(updated.updated_at, updatedAt);
    assert.deepEqual(await listTextSharesByIds([id], expiresAt, env), [], "expired text is excluded from account listings");
  } finally { d1.close(); }
});

test("share-list previews persist at most 60 lines and 4,096 Unicode characters", () => {
  const sixtyLines = Array.from({ length: 60 }, (_, index) => `line ${index + 1}`).join("\r\n");
  const preview = makeTextSharePreview(`${sixtyLines}\r\nline 61`);
  assert.equal(preview.preview.split("\n").length, TEXT_SHARE_PREVIEW_MAX_LINES);
  assert.equal(preview.preview.split("\n")[59], "line 60");
  assert.equal(preview.preview_truncated, 1);
  assert.equal(TEXT_SHARE_PREVIEW_MAX_LINES, 60);

  const longUnicode = makeTextSharePreview("🙂".repeat(TEXT_SHARE_PREVIEW_MAX_CHARS + 10));
  assert.equal(Array.from(longUnicode.preview).length, TEXT_SHARE_PREVIEW_MAX_CHARS);
  assert.equal(longUnicode.preview_truncated, 1);
  assert.equal(Array.from(makeTextSharePreview("short text").preview).length, 10);
});

test("additive D1 migrations backfill previews and clean up recipient read receipts", () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(`CREATE TABLE shared_texts (
      id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      password_hash TEXT,
      edit_token_hash TEXT,
      updated_at TEXT NOT NULL
    )`);
    const insert = sqlite.prepare("INSERT INTO shared_texts (id, content, created_at, expires_at, updated_at) VALUES (?, ?, ?, ?, ?)");
    const lines = Array.from({ length: 62 }, (_, index) => `line ${index + 1}`);
    insert.run("legacy-lines", lines.join("\n"), "2026-12-12T12:00:00.000Z", "2027-01-11T12:00:00.000Z", "2026-12-12T12:00:00.000Z");
    insert.run("legacy-unicode", "🙂".repeat(TEXT_SHARE_PREVIEW_MAX_CHARS + 10), "2026-12-12T12:00:00.000Z", "2027-01-11T12:00:00.000Z", "2026-12-12T12:00:00.000Z");

    const migration = readFileSync(new URL("../migrations/text-share/0002_shared_text_previews.sql", import.meta.url), "utf8");
    sqlite.exec(migration);

    const migratedLines = sqlite.prepare("SELECT preview, preview_truncated, burn_after_read, burned_at FROM shared_text_metadata WHERE id = ?").get("legacy-lines");
    assert.equal(migratedLines.preview, lines.slice(0, TEXT_SHARE_PREVIEW_MAX_LINES).join("\n"));
    assert.equal(migratedLines.preview_truncated, 1);
    assert.equal(migratedLines.burn_after_read, 0);
    assert.equal(migratedLines.burned_at, null);
    const migratedUnicode = sqlite.prepare("SELECT preview, preview_truncated FROM shared_text_metadata WHERE id = ?").get("legacy-unicode");
    assert.equal(Array.from(migratedUnicode.preview).length, TEXT_SHARE_PREVIEW_MAX_CHARS);
    assert.equal(migratedUnicode.preview_truncated, 1);

    const recipientMigration = readFileSync(new URL("../migrations/text-share/0003_per_recipient_reads.sql", import.meta.url), "utf8");
    sqlite.exec(recipientMigration);
    sqlite.prepare("INSERT INTO shared_text_recipient_reads (share_id, recipient_hash, consumed_at) VALUES (?, ?, ?)")
      .run("legacy-lines", "a".repeat(64), "2026-12-12T12:00:00.000Z");
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM shared_text_recipient_reads WHERE share_id = ?").get("legacy-lines").count, 1);
    sqlite.prepare("DELETE FROM shared_texts WHERE id = ?").run("legacy-lines");
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM shared_text_recipient_reads WHERE share_id = ?").get("legacy-lines").count, 0, "deleting a share also removes its per-recipient read receipts");
  } finally { sqlite.close(); }
});

test("runtime schema bootstrap safely fills in missing 0002/0003 structures after a 0001-only D1 migration", async () => {
  const harness = makeHarness();
  try {
    const baseMigration = readFileSync(new URL("../migrations/text-share/0001_shared_texts.sql", import.meta.url), "utf8");
    harness.env.DB.sqlite.exec(baseMigration);
    const nowIso = new Date(harness.config.now).toISOString();
    const legacyId = makeTextShareId();
    const legacyContent = "Legacy share without a preview backfill";
    harness.env.DB.sqlite.prepare(`
      INSERT INTO shared_texts (id, content, created_at, expires_at, password_hash, edit_token_hash, updated_at)
      VALUES (?, ?, ?, ?, NULL, NULL, ?)
    `).run(legacyId, legacyContent, nowIso, new Date(harness.config.now + TEXT_SHARE_TTL_MS).toISOString(), nowIso);

    const created = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST", body: { content: "Schema recovery one-time read", burnAfterRead: true },
    }), harness.env));
    assert.equal(created.status, 201, "request initialization adds the metadata and rate-limit structures");
    const oneTimeShare = (await jsonResponse(created)).share;
    const createdTables = new Set(harness.env.DB.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => row.name));
    assert.ok(createdTables.has("shared_text_metadata"));
    assert.ok(createdTables.has("shared_text_recipient_reads"), "the per-recipient receipt table is created before the feature uses it");

    const legacyPreview = await listOwnedTextSharePreviewsByIds([legacyId], nowIso, harness.env);
    assert.equal(legacyPreview[0]?.preview, legacyContent, "a missing 0002 backfill uses the explicit content fallback instead of returning an empty preview");

    const firstRead = await harness.handlers.get(context(request(`/api/text-share/${oneTimeShare.id}`), harness.env, { id: oneTimeShare.id }));
    assert.equal(firstRead.status, 200, "one-time reads work without manually running 0003 first");
    const cookie = readerCookieFrom(firstRead);
    const repeatedRead = await harness.handlers.get(context(request(`/api/text-share/${oneTimeShare.id}`, { headers: { cookie } }), harness.env, { id: oneTimeShare.id }));
    assert.equal(repeatedRead.status, 410);
    assert.equal((await jsonResponse(repeatedRead)).code, "TEXT_SHARE_ALREADY_READ");
  } finally { harness.close(); }
});

test("optional share passwords use the existing scrypt helpers; public unlock rejects wrong passwords and owners can edit", async () => {
  const harness = makeHarness();
  try {
    const created = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST",
      body: { content: "Line one\nLine two", password: "a-long-share-password" },
    }), harness.env));
    assert.equal(created.status, 201);
    const createdBody = await jsonResponse(created);
    const { id, editToken } = createdBody.share;
    assert.match(id, TEXT_SHARE_ID_RE);
    assert.match(editToken, /^[A-Za-z0-9_-]{43}$/);
    const stored = await getTextShare(id, harness.env);
    assert.ok(stored.password_hash);
    assert.equal(stored.password_hash.includes("a-long-share-password"), false);
    assert.equal(await verifyPassword("a-long-share-password", stored.password_hash), true);
    assert.equal(createdBody.share.password_hash, undefined);

    const publicRead = await harness.handlers.get(context(request(`/api/text-share/${id}`), harness.env, { id }));
    const publicBody = await jsonResponse(publicRead);
    assert.equal(publicBody.owner, false);
    assert.equal(publicBody.share.requiresPassword, true);
    assert.equal(publicBody.share.content, undefined);

    const wrongPassword = await harness.handlers.unlock(context(request(`/api/text-share/${id}/unlock`, {
      method: "POST", body: { password: "not-the-password" },
    }), harness.env, { id }));
    assert.equal(wrongPassword.status, 401);
    assert.equal((await jsonResponse(wrongPassword)).code, "TEXT_SHARE_PASSWORD_INCORRECT");

    const unlocked = await harness.handlers.unlock(context(request(`/api/text-share/${id}/unlock`, {
      method: "POST", body: { password: "a-long-share-password" },
    }), harness.env, { id }));
    assert.equal(unlocked.status, 200);
    assert.equal((await jsonResponse(unlocked)).share.content, "Line one\nLine two");

    const ownerRead = await harness.handlers.get(context(request(`/api/text-share/${id}`, { editToken }), harness.env, { id }));
    const ownerBody = await jsonResponse(ownerRead);
    assert.equal(ownerBody.owner, true);
    assert.equal(ownerBody.share.content, "Line one\nLine two");

    const edited = await harness.handlers.update(context(request(`/api/text-share/${id}`, {
      method: "PATCH", editToken, body: { content: "Updated shared text" },
    }), harness.env, { id }));
    assert.equal(edited.status, 200);
    assert.equal((await jsonResponse(edited)).share.content, "Updated shared text");
    assert.equal((await getTextShare(id, harness.env)).expires_at, createdBody.share.expiresAt);

    const deniedEdit = await harness.handlers.update(context(request(`/api/text-share/${id}`, {
      method: "PATCH", body: { content: "Unauthorized change" },
    }), harness.env, { id }));
    assert.equal(deniedEdit.status, 404);
  } finally { harness.close(); }
});

test("one-time shares allow one read per recipient while owners retain previews and content stays for others", async () => {
  const harness = makeHarness();
  try {
    const created = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST",
      body: { content: "Read once per recipient", burnAfterRead: true, expiresInDays: 7 },
    }), harness.env));
    assert.equal(created.status, 201);
    const share = (await jsonResponse(created)).share;
    assert.equal(share.burnAfterRead, true);
    assert.equal(Date.parse(share.expiresAt) - Date.parse(share.createdAt), 7 * 24 * 60 * 60 * 1_000);

    const ownerPreview = await harness.handlers.get(context(request(`/api/text-share/${share.id}`, { editToken: share.editToken }), harness.env, { id: share.id }));
    assert.equal(ownerPreview.status, 200);
    assert.equal((await jsonResponse(ownerPreview)).share.content, "Read once per recipient");

    const firstRead = await harness.handlers.get(context(request(`/api/text-share/${share.id}`), harness.env, { id: share.id }));
    assert.equal(firstRead.status, 200);
    assert.equal((await jsonResponse(firstRead)).share.content, "Read once per recipient");
    const firstReaderCookie = readerCookieFrom(firstRead);

    const firstReaderRepeat = await harness.handlers.get(context(request(`/api/text-share/${share.id}`, { headers: { cookie: firstReaderCookie } }), harness.env, { id: share.id }));
    assert.equal(firstReaderRepeat.status, 410);
    assert.equal((await jsonResponse(firstReaderRepeat)).code, "TEXT_SHARE_ALREADY_READ");
    assert.equal(readerCookieFrom(firstReaderRepeat), firstReaderCookie, "repeat visits retain the same anonymous reader identity");

    const secondRead = await harness.handlers.get(context(request(`/api/text-share/${share.id}`), harness.env, { id: share.id }));
    assert.equal(secondRead.status, 200, "a different anonymous browser may read the same share once");
    assert.equal((await jsonResponse(secondRead)).share.content, "Read once per recipient");
    const secondReaderCookie = readerCookieFrom(secondRead);
    assert.notEqual(secondReaderCookie, firstReaderCookie);

    const secondReaderRepeat = await harness.handlers.get(context(request(`/api/text-share/${share.id}`, { headers: { cookie: secondReaderCookie } }), harness.env, { id: share.id }));
    assert.equal(secondReaderRepeat.status, 410);
    assert.equal((await jsonResponse(secondReaderRepeat)).code, "TEXT_SHARE_ALREADY_READ");

    const stillStored = await getTextShare(share.id, harness.env, new Date(harness.config.now).toISOString());
    assert.equal(stillStored.is_burned, 0);
    assert.equal(stillStored.burn_after_read, 1);
    assert.equal(stillStored.content, "Read once per recipient", "a read is consumed for its recipient, not deleted for everyone");
    assert.equal(stillStored.burned_at, "");
    assert.ok(stillStored.edit_token_hash, "owner controls remain available until expiry or deletion");

    const ownerList = await harness.handlers.listBrowser(context(request("/api/text-share/list", {
      method: "POST", body: { shares: [{ id: share.id, editToken: share.editToken }] },
    }), harness.env));
    const ownerListBody = await jsonResponse(ownerList);
    assert.deepEqual(ownerListBody.shares.map(item => item.id), [share.id]);
    assert.deepEqual(ownerListBody.missingIds, []);
  } finally { harness.close(); }
});

test("password-protected one-time shares count a reader only after a correct unlock", async () => {
  const harness = makeHarness();
  try {
    const created = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST",
      body: { content: "Password then read", password: "one-time-secret", burnAfterRead: true },
    }), harness.env));
    const share = (await jsonResponse(created)).share;

    const locked = await harness.handlers.get(context(request(`/api/text-share/${share.id}`), harness.env, { id: share.id }));
    const lockedBody = await jsonResponse(locked);
    assert.equal(locked.status, 200);
    assert.equal(lockedBody.share.content, undefined);
    assert.equal(lockedBody.share.burnAfterRead, true);
    assert.equal((await getTextShare(share.id, harness.env, new Date(harness.config.now).toISOString())).content, "Password then read");

    const incorrect = await harness.handlers.unlock(context(request(`/api/text-share/${share.id}/unlock`, {
      method: "POST", body: { password: "not-the-secret" },
    }), harness.env, { id: share.id }));
    assert.equal(incorrect.status, 401);
    assert.equal((await getTextShare(share.id, harness.env, new Date(harness.config.now).toISOString())).content, "Password then read", "a wrong password must not consume a read");

    const unlocked = await harness.handlers.unlock(context(request(`/api/text-share/${share.id}/unlock`, {
      method: "POST", body: { password: "one-time-secret" },
    }), harness.env, { id: share.id }));
    assert.equal(unlocked.status, 200);
    assert.equal((await jsonResponse(unlocked)).share.content, "Password then read");
    const readerCookie = readerCookieFrom(unlocked);

    const repeat = await harness.handlers.unlock(context(request(`/api/text-share/${share.id}/unlock`, {
      method: "POST", body: { password: "one-time-secret" }, headers: { cookie: readerCookie },
    }), harness.env, { id: share.id }));
    assert.equal(repeat.status, 410);
    assert.equal((await jsonResponse(repeat)).code, "TEXT_SHARE_ALREADY_READ");

    const otherReader = await harness.handlers.unlock(context(request(`/api/text-share/${share.id}/unlock`, {
      method: "POST", body: { password: "one-time-secret" },
    }), harness.env, { id: share.id }));
    assert.equal(otherReader.status, 200, "a second anonymous browser can unlock its own one-time read");
    assert.equal((await jsonResponse(otherReader)).share.content, "Password then read");
  } finally { harness.close(); }
});

test("signed-in recipients get one read per account across devices, with concurrent requests consumed atomically", async () => {
  const harness = makeHarness({ user: OWNER, accountStore: true });
  try {
    const created = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST", body: { content: "Account-level read receipt", burnAfterRead: true },
    }), harness.env));
    const share = (await jsonResponse(created)).share;
    const firstAccount = { id: "reader-one", username: "reader_one", role: "user" };
    const secondAccount = { id: "reader-two", username: "reader_two", role: "user" };
    harness.config.user = firstAccount;

    const concurrent = await Promise.all([1, 2].map(() => harness.handlers.get(context(request(`/api/text-share/${share.id}`), harness.env, { id: share.id }))));
    assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 410]);
    const success = concurrent.find(response => response.status === 200);
    assert.equal((await jsonResponse(success)).share.content, "Account-level read receipt");
    assert.equal(success.headers.get("set-cookie"), null, "authenticated read receipts do not rely on a browser cookie");
    const denied = concurrent.find(response => response.status === 410);
    assert.equal((await jsonResponse(denied)).code, "TEXT_SHARE_ALREADY_READ");
    const storedReceipt = harness.env.DB.sqlite.prepare("SELECT recipient_hash FROM shared_text_recipient_reads WHERE share_id = ?").get(share.id);
    assert.match(storedReceipt.recipient_hash, /^[a-f0-9]{64}$/);
    assert.equal(storedReceipt.recipient_hash.includes(firstAccount.id), false, "the database stores a per-share hash rather than a raw account ID");

    harness.config.user = secondAccount;
    const otherAccountRead = await harness.handlers.get(context(request(`/api/text-share/${share.id}`), harness.env, { id: share.id }));
    assert.equal(otherAccountRead.status, 200, "a different account can read the same link");
    assert.equal((await jsonResponse(otherAccountRead)).share.content, "Account-level read receipt");

    harness.config.user = OWNER;
    const edited = await harness.handlers.update(context(request(`/api/text-share/${share.id}`, {
      method: "PATCH", body: { content: "Edited after the first reader used their view" },
    }), harness.env, { id: share.id }));
    assert.equal(edited.status, 200);

    harness.config.user = firstAccount;
    const anotherDeviceRead = await harness.handlers.get(context(request(`/api/text-share/${share.id}`), harness.env, { id: share.id }));
    assert.equal(anotherDeviceRead.status, 410, "the account read receipt follows the account across devices");
    assert.equal((await jsonResponse(anotherDeviceRead)).code, "TEXT_SHARE_ALREADY_READ");
  } finally { harness.close(); }
});

test("owners can expire shares early or delete them, while other visitors cannot change a share", async () => {
  const harness = makeHarness();
  try {
    const created = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST", body: { content: "Expire me" },
    }), harness.env));
    const { id, editToken } = (await jsonResponse(created)).share;

    const denied = await harness.handlers.expire(context(request(`/api/text-share/${id}/expire`, { method: "POST" }), harness.env, { id }));
    assert.equal(denied.status, 404);
    assert.ok(await getTextShare(id, harness.env), "a non-owner cannot expire the link");

    const expired = await harness.handlers.expire(context(request(`/api/text-share/${id}/expire`, {
      method: "POST", editToken,
    }), harness.env, { id }));
    assert.equal(expired.status, 200);
    assert.deepEqual(await jsonResponse(expired), { ok: true, expiredNow: true });
    assert.equal(await getTextShare(id, harness.env), null);
    const expiredRead = await harness.handlers.get(context(request(`/api/text-share/${id}`), harness.env, { id }));
    assert.equal(expiredRead.status, 404, "an early-expired share is no longer readable");

    const secondCreated = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST", body: { content: "Delete me" },
    }), harness.env));
    const secondShare = (await jsonResponse(secondCreated)).share;
    const deleted = await harness.handlers.delete(context(request(`/api/text-share/${secondShare.id}`, {
      method: "DELETE", editToken: secondShare.editToken,
    }), harness.env, { id: secondShare.id }));
    assert.equal(deleted.status, 200);
    assert.deepEqual(await jsonResponse(deleted), { ok: true, expiredNow: false });
    assert.equal(await getTextShare(secondShare.id, harness.env), null);
  } finally { harness.close(); }
});

test("a share is rolled back if its signed-in account disappears during creation", async () => {
  const harness = makeHarness({ user: OWNER, accountStore: true });
  try {
    harness.accountReferences.add = async () => null;
    const response = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST", body: { content: "Do not orphan this share" },
    }), harness.env));
    assert.equal(response.status, 401);
    assert.equal((await jsonResponse(response)).code, "TEXT_SHARE_ACCOUNT_REQUIRED");
    const remaining = await harness.env.DB.prepare("SELECT id FROM shared_texts").all();
    assert.deepEqual(remaining.results, []);
  } finally { harness.close(); }
});

test("account-owned deletes remove the ID from the signed-in account list", async () => {
  const harness = makeHarness({ user: OWNER, accountStore: true });
  try {
    const created = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST", body: { content: "Account-owned text" },
    }), harness.env));
    const { id } = (await jsonResponse(created)).share;
    assert.deepEqual(await harness.accountReferences.list(OWNER.id), [id]);

    const deleted = await harness.handlers.delete(context(request(`/api/text-share/${id}`, { method: "DELETE" }), harness.env, { id }));
    assert.equal(deleted.status, 200);
    assert.deepEqual(await harness.accountReferences.list(OWNER.id), []);
    assert.equal(await getTextShare(id, harness.env), null);
  } finally { harness.close(); }
});

test("account share lists return bounded previews without exposing full text", async () => {
  const harness = makeHarness({ user: OWNER, accountStore: true });
  try {
    const content = Array.from({ length: 62 }, (_, index) => `account line ${index + 1}`).join("\n");
    const created = await harness.handlers.create(context(request("/api/text-share", { method: "POST", body: { content } }), harness.env));
    assert.equal(created.status, 201);
    const listResponse = await harness.handlers.list(context(request("/api/text-share"), harness.env));
    assert.equal(listResponse.status, 200);
    const body = await jsonResponse(listResponse);
    assert.equal(body.shares.length, 1);
    assert.equal(body.shares[0].preview, Array.from({ length: 60 }, (_, index) => `account line ${index + 1}`).join("\n"));
    assert.equal(body.shares[0].previewTruncated, true);
    assert.equal(body.shares[0].content, undefined);
    const listQuery = harness.env.DB.queries.find(sql => /FROM shared_texts AS share/i.test(sql) && /metadata\.preview/i.test(sql));
    assert.ok(listQuery, "the account list uses the persisted preview projection");
    assert.match(listQuery, /CASE WHEN metadata\.id IS NULL THEN share\.content ELSE metadata\.preview END AS preview/i, "pre-migration rows keep a safe preview fallback");
  } finally { harness.close(); }
});

test("existing D1 databases can list legacy shares before the optional preview backfill runs", async () => {
  const harness = makeHarness({ user: OWNER, accountStore: true });
  try {
    harness.env.DB.sqlite.exec(`CREATE TABLE shared_texts (
      id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      password_hash TEXT,
      edit_token_hash TEXT,
      updated_at TEXT NOT NULL
    )`);
    const id = makeTextShareId();
    const nowIso = new Date(harness.config.now).toISOString();
    const expiresAt = new Date(harness.config.now + TEXT_SHARE_TTL_MS).toISOString();
    const content = Array.from({ length: 61 }, (_, index) => `legacy line ${index + 1}`).join("\n");
    harness.env.DB.sqlite.prepare(`
      INSERT INTO shared_texts (id, content, created_at, expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, content, nowIso, expiresAt, nowIso);
    harness.accountReferences.byUser.set(OWNER.id, [id]);

    const response = await harness.handlers.list(context(request("/api/text-share"), harness.env));
    assert.equal(response.status, 200);
    const body = await jsonResponse(response);
    assert.equal(body.shares.length, 1);
    assert.equal(body.shares[0].preview, Array.from({ length: 60 }, (_, index) => `legacy line ${index + 1}`).join("\n"));
    assert.equal(body.shares[0].previewTruncated, true);
    assert.equal(body.shares[0].content, undefined, "legacy full text is used only to build the bounded preview");
  } finally { harness.close(); }
});

test("anonymous browser shares are listed in one owner-key-verified preview batch", async () => {
  const harness = makeHarness();
  try {
    const createdShares = [];
    for (const content of ["first private text\nsecond line", "another browser share"]) {
      const response = await harness.handlers.create(context(request("/api/text-share", { method: "POST", body: { content } }), harness.env));
      createdShares.push((await jsonResponse(response)).share);
    }
    const wrongToken = "A".repeat(43);
    const listed = await harness.handlers.listBrowser(context(request("/api/text-share/list", {
      method: "POST",
      body: { shares: [
        { id: createdShares[0].id, editToken: createdShares[0].editToken },
        { id: createdShares[1].id, editToken: wrongToken },
      ] },
    }), harness.env));
    assert.equal(listed.status, 200);
    const body = await jsonResponse(listed);
    assert.deepEqual(body.shares.map(share => share.id), [createdShares[0].id]);
    assert.equal(body.shares[0].preview, "first private text\nsecond line");
    assert.equal(body.shares[0].previewTruncated, false);
    assert.equal(body.shares[0].content, undefined);
    assert.deepEqual(body.missingIds, [createdShares[1].id], "invalid owner keys do not reveal the share preview");
    const previewQueries = harness.env.DB.queries.filter(sql => /FROM shared_texts AS share/i.test(sql) && /share\.edit_token_hash/i.test(sql));
    assert.equal(previewQueries.length, 1, "one batched D1 read serves all browser-owned IDs");
    assert.match(previewQueries[0], /metadata\.preview/i);
  } finally { harness.close(); }
});

test("share-list endpoints enforce account and browser refresh cooldown limits", async () => {
  const accountHarness = makeHarness({ user: OWNER, accountStore: true });
  try {
    const created = await accountHarness.handlers.create(context(request("/api/text-share", {
      method: "POST", body: { content: "account list rate-limit test" },
    }), accountHarness.env));
    assert.equal(created.status, 201);
    const statuses = [];
    let limitedResponse;
    for (let index = 0; index < TEXT_SHARE_LIST_LIMIT + 1; index++) {
      const response = await accountHarness.handlers.list(context(request("/api/text-share"), accountHarness.env));
      statuses.push(response.status);
      if (response.status === 429) limitedResponse = response;
    }
    assert.deepEqual(statuses, [...Array(TEXT_SHARE_LIST_LIMIT).fill(200), 429]);
    assert.ok(Number(limitedResponse.headers.get("retry-after")) > 0);
    assert.equal((await jsonResponse(limitedResponse)).code, "TEXT_SHARE_LIST_RATE_LIMITED");
    assert.ok(TEXT_SHARE_LIST_WINDOW_MS > 0);
  } finally { accountHarness.close(); }

  const browserHarness = makeHarness();
  try {
    const created = await browserHarness.handlers.create(context(request("/api/text-share", {
      method: "POST", body: { content: "browser list rate-limit test" },
    }), browserHarness.env));
    const share = (await jsonResponse(created)).share;
    const body = { shares: [{ id: share.id, editToken: share.editToken }] };
    const statuses = [];
    for (let index = 0; index < TEXT_SHARE_LIST_LIMIT + 1; index++) {
      const response = await browserHarness.handlers.listBrowser(context(request("/api/text-share/list", { method: "POST", body }), browserHarness.env));
      statuses.push(response.status);
    }
    assert.deepEqual(statuses, [...Array(TEXT_SHARE_LIST_LIMIT).fill(200), 429]);
  } finally { browserHarness.close(); }
});

test("opportunistic expiry cleanup is scheduled once per D1 binding per cooldown", async () => {
  let now = Date.parse("2026-12-12T12:00:00.000Z");
  let expiredReads = 0;
  let pruneCalls = 0;
  const repository = {
    async ensure() {},
    async expiredIds() { expiredReads++; return []; },
    async pruneRateLimits() { pruneCalls++; },
  };
  const handlers = createTextShareHandlers({ getUserImpl: async () => null, repository, accountStoreConfigured: () => false, nowImpl: () => now });
  const env = { DB: {} };
  const waiting = [];
  const invoke = async () => {
    const response = await handlers.list({ request: request("/api/text-share"), env, waitUntil: task => waiting.push(task) });
    assert.equal(response.status, 200);
    await Promise.all(waiting.splice(0));
  };
  await invoke();
  await invoke();
  assert.equal(expiredReads, 1);
  assert.equal(pruneCalls, 1);
  now += 15 * 60 * 1_000;
  await invoke();
  assert.equal(expiredReads, 2);
  assert.equal(pruneCalls, 2);
});

test("expired links are inaccessible before cleanup and stale reads remove their account references", async () => {
  const now = Date.parse("2026-12-12T12:00:00.000Z");
  const harness = makeHarness({ now, accountStore: true });
  try {
    await ensureTextShareSchema(harness.env);
    const id = makeTextShareId();
    const row = newRecord(id, new Date(now - 2 * TEXT_SHARE_TTL_MS).toISOString(), new Date(now - 1).toISOString(), "must not leak");
    await insertTextShare(row, harness.env);
    harness.accountReferences.byUser.set(OWNER.id, [id]);
    const response = await harness.handlers.get(context(request(`/api/text-share/${id}`), harness.env, { id }));
    assert.equal(response.status, 410);
    assert.equal((await jsonResponse(response)).code, "TEXT_SHARE_EXPIRED");
    assert.equal(await getTextShare(id, harness.env), null);
    assert.deepEqual(await harness.accountReferences.list(OWNER.id), []);
  } finally { harness.close(); }
});

test("opportunistic expiry cleanup physically deletes D1 rows and removes matching account IDs", async () => {
  const now = Date.parse("2026-12-12T12:00:00.000Z");
  const harness = makeHarness({ now, accountStore: true });
  try {
    await ensureTextShareSchema(harness.env);
    const expiredIds = [makeTextShareId(), makeTextShareId()];
    const activeId = makeTextShareId();
    const createdAt = new Date(now - TEXT_SHARE_TTL_MS - 1_000).toISOString();
    const expiredAt = new Date(now - 500).toISOString();
    for (const id of expiredIds) await insertTextShare(newRecord(id, createdAt, expiredAt), harness.env);
    await insertTextShare(newRecord(activeId, new Date(now).toISOString(), new Date(now + TEXT_SHARE_TTL_MS).toISOString()), harness.env);
    harness.accountReferences.byUser.set(OWNER.id, [...expiredIds, activeId]);

    const cleaned = await harness.handlers.cleanupExpired(harness.env, now);
    assert.deepEqual(new Set(cleaned), new Set(expiredIds));
    for (const id of expiredIds) assert.equal(await getTextShare(id, harness.env), null);
    assert.ok(await getTextShare(activeId, harness.env));
    assert.deepEqual(await harness.accountReferences.list(OWNER.id), [activeId]);
  } finally { harness.close(); }
});

test("account data stores only share IDs in users_cloudphone and supports append/list/removal without a new table", async () => {
  const databaseUrl = "postgres://text-share:test@localhost/text-share";
  const registry = getPostgresPoolRegistry("server");
  const previous = registry.get(databaseUrl);
  const userRows = new Map([[OWNER.id, [makeTextShareId(), "invalid-id", makeTextShareId()]]]);
  const execute = async (sql, params = []) => {
    const normalized = String(sql).replace(/\s+/g, " ").trim().toLowerCase();
    if (["begin", "commit", "rollback"].includes(normalized)) return { rows: [], rowCount: 0 };
    if (normalized.startsWith("select text_share_ids from users_cloudphone")) {
      return { rows: userRows.has(params[0]) ? [{ text_share_ids: [...userRows.get(params[0])] }] : [] };
    }
    if (normalized.startsWith("update users_cloudphone set text_share_ids=$2::text[]")) {
      userRows.set(params[0], [...params[1]]);
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith("update users_cloudphone") && normalized.includes("unnest(text_share_ids)")) {
      const removals = new Set(params[0]);
      for (const [userId, ids] of userRows) userRows.set(userId, ids.filter(id => !removals.has(id)));
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected account query: ${normalized}`);
  };
  const pool = {
    on() {},
    query: execute,
    async connect() { return { query: execute, release() {} }; },
    async end() {},
  };
  registry.set(databaseUrl, pool);
  try {
    const env = { DATABASE_URL: databaseUrl };
    const initial = await listTextShareIds(OWNER.id, env);
    assert.equal(initial.length, 2);
    assert.ok(initial.every(id => TEXT_SHARE_ID_RE.test(id)));
    const addedId = makeTextShareId();
    await addTextShareId(OWNER.id, addedId, env, 10);
    assert.ok((await listTextShareIds(OWNER.id, env)).includes(addedId));
    await removeTextShareIds([initial[0], addedId], env);
    assert.deepEqual(await listTextShareIds(OWNER.id, env), [initial[1]]);
    await assert.rejects(() => addTextShareId(OWNER.id, makeTextShareId(), env, 1), error => error.code === "TEXT_SHARE_ACCOUNT_LIMIT");
  } finally {
    registry.delete(databaseUrl);
    if (previous) registry.set(databaseUrl, previous);
  }
});

test("share creation is rate limited independently by signed-in account and client IP", async () => {
  const accountHarness = makeHarness({ user: OWNER, accountStore: true });
  try {
    const statuses = [];
    for (let index = 0; index < TEXT_SHARE_CREATE_LIMIT + 1; index++) {
      const response = await accountHarness.handlers.create(context(request("/api/text-share", {
        method: "POST", body: { content: `account share ${index}` },
      }), accountHarness.env));
      statuses.push(response.status);
      if (response.status === 429) {
        assert.ok(Number(response.headers.get("retry-after")) > 0);
        assert.equal((await jsonResponse(response)).code, "TEXT_SHARE_RATE_LIMITED");
      }
      accountHarness.config.ip = `198.51.100.${index + 1}`;
    }
    assert.deepEqual(statuses, [...Array(TEXT_SHARE_CREATE_LIMIT).fill(201), 429]);
  } finally { accountHarness.close(); }

  const ipHarness = makeHarness();
  try {
    const statuses = [];
    for (let index = 0; index < TEXT_SHARE_CREATE_LIMIT + 1; index++) {
      ipHarness.config.user = { ...OWNER, id: `different-account-${index}` };
      ipHarness.config.ip = "192.0.2.44";
      const response = await ipHarness.handlers.create(context(request("/api/text-share", {
        method: "POST", body: { content: `IP share ${index}` },
      }), ipHarness.env));
      statuses.push(response.status);
    }
    assert.deepEqual(statuses, [...Array(TEXT_SHARE_CREATE_LIMIT).fill(201), 429]);
    assert.ok(TEXT_SHARE_CREATE_WINDOW_MS > 0);
  } finally { ipHarness.close(); }
});

test("share content has a clear UTF-8 size ceiling and oversized requests are rejected", async () => {
  const harness = makeHarness();
  try {
    const tooLarge = "x".repeat(TEXT_SHARE_MAX_BYTES + 1);
    const response = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST", body: { content: tooLarge },
    }), harness.env));
    assert.equal(response.status, 413);
    assert.equal((await jsonResponse(response)).code, "TEXT_SHARE_CONTENT_INVALID");

    const unicodeContent = "🙂".repeat(Math.floor(TEXT_SHARE_MAX_BYTES / 4));
    const withinLimit = await harness.handlers.create(context(request("/api/text-share", {
      method: "POST", body: { content: unicodeContent },
    }), harness.env));
    assert.equal(withinLimit.status, 201, "the limit is measured by encoded bytes, not JavaScript character count");
  } finally { harness.close(); }
});

test("the manager caches bounded previews for five minutes, including per-recipient shares", () => {
  const page = readFileSync(new URL("../cloudflare-pages/src/shared/TextSharePage.jsx", import.meta.url), "utf8");
  assert.match(page, /SHARE_LIST_CACHE_TTL_MS = 5 \* 60 \* 1_000/);
  assert.match(page, /onClick=\{\(\) => void refresh\(\{ force: true \}\)\}/, "manual refresh bypasses the session cache");
  assert.match(page, /burnAfterRead: Boolean\(share\.burnAfterRead\)/, "cached previews retain the per-recipient badge");
  assert.doesNotMatch(page, /shares\.some\(share => share\.burnAfterRead\)/, "one-read-per-recipient previews are safe to cache");
  assert.doesNotMatch(page, /sessionStorage\.removeItem\(SHARE_LIST_CACHE_KEY\)/);
  assert.match(page, /expiresInDays/);
  assert.match(page, /burnAfterRead/);
  assert.match(page, /One successful read per recipient/);
  assert.match(page, /TEXT_SHARE_ALREADY_READ/);
  assert.match(page, /anonymous readers are recognized by a browser cookie/i);
});

test("the Pages middleware keeps Text Share API calls in Functions for the D1 binding", async () => {
  let pagesCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Text Share API should not call the Vercel relay"); };
  try {
    const response = await pagesMiddleware({
      request: new Request(`${ORIGIN}/api/text-share`, { method: "GET" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: "configured-key" },
      next: async () => { pagesCalls++; return new Response("Pages Text Share API"); },
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "Pages Text Share API");
    assert.equal(pagesCalls, 1);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  } finally { globalThis.fetch = originalFetch; }
});
