import test from "node:test";
import assert from "node:assert/strict";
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
  TEXT_SHARE_MAX_BYTES,
  TEXT_SHARE_TTL_MS,
  ensureTextShareSchema,
  getTextShare,
  insertTextShare,
  listExpiredTextShareIds,
  listTextSharesByIds,
  makeTextShareEditToken,
  makeTextShareId,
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
  constructor() { this.sqlite = new DatabaseSync(":memory:"); }
  prepare(sql) { return new LocalD1Statement(this, sql); }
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

function newRecord(id, createdAt, expiresAt, content = "text") {
  return { id, content, created_at: createdAt, expires_at: expiresAt, password_hash: null, edit_token_hash: null, updated_at: createdAt };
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
    assert.deepEqual((await listTextSharesByIds([id], createdAt, env)).map(value => ({ ...value })), [row]);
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
    assert.equal(updated.password_hash, "scrypt$hash-placeholder");
    assert.equal(updated.expires_at, expiresAt, "editing does not extend the original expiry");
    assert.equal(updated.updated_at, updatedAt);
    assert.deepEqual(await listTextSharesByIds([id], expiresAt, env), [], "expired text is excluded from account listings");
  } finally { d1.close(); }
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
