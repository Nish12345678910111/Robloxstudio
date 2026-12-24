import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import {
  MAX_PHONE_HISTORY_ROWS_PER_USER,
  MAX_USER_ACCOUNT_COUNT,
  createPhoneRow,
  createUser,
  listPhoneRows,
  listUsers,
  saveLastIp,
  touchPresence,
} from "../functions/_lib/db.js";

const OWNER = "11111111-1111-4111-8111-111111111111";
const CREATED = { id: OWNER, numeric_id: 1, name: "New User", username: "new.user", role: "user", session_version: 1 };
const source = relative => readFileSync(new URL(relative, import.meta.url), "utf8");

async function withFakePostgres({ accountCount = 0, phoneRows = 0 } = {}, run) {
  const originalConnect = Pool.prototype.connect;
  const originalQuery = Pool.prototype.query;
  const queries = [];
  Pool.prototype.query = async function query(sqlValue, params = []) {
    const sql = String(sqlValue).replace(/\s+/g, " ").trim();
    queries.push({ sql, params: [...params], scope: "pool" });
    if (/^SELECT 1 FROM users_cloudphone WHERE signup_ip=/i.test(sql)) return { rows: [] };
    if (/^SELECT numeric_id,name,username,role,created_at,last_seen_at/i.test(sql)) {
      return { rows: Array.from({ length: Math.min(1_000, accountCount) }, (_, index) => ({ numeric_id: index + 1 })) };
    }
    if (sql.startsWith("SELECT p.*,u.username AS owner_username")) {
      return { rows: Array.from({ length: Math.min(200, phoneRows) }, (_, index) => ({ phone_id: `phone-${index}` })) };
    }
    return { rows: [] };
  };
  Pool.prototype.connect = async function connect() {
    return {
      async query(sqlValue, params = []) {
        const sql = String(sqlValue).replace(/\s+/g, " ").trim();
        queries.push({ sql, params: [...params], scope: "client" });
        if (/^SELECT COUNT\(\*\)::bigint AS account_count/i.test(sql)) {
          return { rows: [{ account_count: String(accountCount) }] };
        }
        if (/^SELECT 1 FROM users_cloudphone WHERE signup_ip=/i.test(sql)) return { rows: [] };
        if (/^SELECT created_at FROM phones_cloudphone/i.test(sql)) return { rows: [] };
        if (/^SELECT count\(\*\)::integer AS c FROM phones_cloudphone/i.test(sql)) {
          return { rows: [{ c: phoneRows }] };
        }
        if (/^INSERT INTO users_cloudphone/i.test(sql)) return { rows: [CREATED] };
        if (/^INSERT INTO phones_cloudphone/i.test(sql)) return { rows: [{ phone_id: params[1], status: "starting" }] };
        return { rows: [] };
      },
      release() {},
    };
  };
  try { return await run(queries); }
  finally {
    Pool.prototype.connect = originalConnect;
    Pool.prototype.query = originalQuery;
  }
}

test("registration enforces the hard account ceiling while holding a shared transaction lock", async () => {
  assert.equal(MAX_USER_ACCOUNT_COUNT, 25_000);
  await withFakePostgres({ accountCount: MAX_USER_ACCOUNT_COUNT }, async queries => {
    const result = await createUser("New User", "new.user", "correct horse battery staple", "198.51.100.19", {
      DATABASE_URL: "postgres://account-cap-test.invalid/account-cap",
    });
    assert.deepEqual(result, { accountLimitReached: true });
    const lockIndex = queries.findIndex(({ sql, params }) => sql.includes("pg_advisory_xact_lock") && params[0] === "ncp-user-account-cap-v1");
    const countIndex = queries.findIndex(({ sql }) => /^SELECT COUNT\(\*\)::bigint AS account_count/i.test(sql));
    assert.ok(lockIndex >= 0 && countIndex > lockIndex, "the global lock precedes the account count in the registration transaction");
    assert.ok(queries.some(({ sql }) => sql === "ROLLBACK"));
    assert.equal(queries.some(({ sql }) => /^INSERT INTO users_cloudphone/i.test(sql)), false);
  });
});

test("signup-IP indexing and public database lists have bounded SQL limits", async () => {
  assert.match(source("../functions/_lib/db.js"), /users_cloudphone_signup_ip_idx ON users_cloudphone \(signup_ip, created_at DESC\)/);
  await withFakePostgres({ accountCount: 1_200, phoneRows: 240 }, async queries => {
    const env = { DATABASE_URL: "postgres://list-limits-test.invalid/lists" };
    const users = await listUsers(env);
    const phones = await listPhoneRows({ id: OWNER, role: "user" }, env);
    assert.equal(users.length, 1_000);
    assert.equal(phones.length, 200);
    assert.ok(queries.some(({ sql }) => /FROM users_cloudphone[\s\S]*LIMIT 1000$/i.test(sql)));
    assert.ok(queries.some(({ sql }) => /FROM phones_cloudphone[\s\S]*LIMIT 200$/i.test(sql)));
  });
});

test("per-user retained phone history stops growing and account activity writes are throttled", async () => {
  assert.equal(MAX_PHONE_HISTORY_ROWS_PER_USER, 50);
  await withFakePostgres({ phoneRows: MAX_PHONE_HISTORY_ROWS_PER_USER }, async queries => {
    const result = await createPhoneRow(OWNER, "phone-abcd", "android11", {
      DATABASE_URL: "postgres://phone-history-test.invalid/phones",
    }, null);
    assert.deepEqual(result, { historyLimitReached: true });
    assert.equal(queries.some(({ sql }) => /^INSERT INTO phones_cloudphone/i.test(sql)), false);
    assert.ok(queries.some(({ sql }) => sql.includes("updated_at < now()-interval '7 days'")), "old inactive rows are pruned before applying the history cap");
  });

  await withFakePostgres({}, async queries => {
    const env = { DATABASE_URL: "postgres://account-activity-test.invalid/accounts" };
    await touchPresence(OWNER, env);
    await saveLastIp(OWNER, "198.51.100.22", env);
    assert.ok(queries.some(({ sql }) => sql.includes("last_seen_at <= now()-interval '30 seconds'")));
    assert.ok(queries.some(({ sql }) => sql.includes("last_ip IS DISTINCT FROM $2")));
  });
});
