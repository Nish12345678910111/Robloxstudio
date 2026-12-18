import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { AUTH_RATE_LIMIT_WINDOW_MS, recordAuthRateLimitAttempt } from "../functions/_lib/db.js";

const env = { AIVEN_DATABASE_URL: "postgres://test:secret@db.test:5432/auth" };
const originalConnect = Pool.prototype.connect;
const state = { rows: new Map(), queries: [] };

function installFakePostgres() {
  Pool.prototype.connect = async function() {
    return {
      async query(sqlValue, params = []) {
        const sql = String(sqlValue).replace(/\s+/g, " ").trim();
        state.queries.push({ sql, params: [...params] });
        const lower = sql.toLowerCase();
        if (["begin", "commit", "rollback"].includes(lower) || lower.startsWith("select pg_advisory_xact_lock")) return { rows: [] };
        if (lower.startsWith("select attempt_times from public.nish_cloudphone_auth_attempts")) {
          const row = state.rows.get(String(params[0]));
          return { rows: row ? [{ attempt_times: [...row.attempt_times] }] : [] };
        }
        if (lower.startsWith("insert into public.nish_cloudphone_auth_attempts")) {
          const [addressHash, attempts, updatedAt] = params;
          state.rows.set(String(addressHash), { attempt_times: [...attempts], updated_at: new Date(updatedAt) });
          return { rows: [] };
        }
        if (lower.startsWith("delete from public.nish_cloudphone_auth_attempts")) {
          const cutoff = new Date(params[0]).getTime();
          const expired = [...state.rows.entries()]
            .filter(([, row]) => row.updated_at.getTime() < cutoff)
            .sort((a, b) => a[1].updated_at - b[1].updated_at)
            .slice(0, 100);
          for (const [hash] of expired) state.rows.delete(hash);
          return { rows: [], rowCount: expired.length };
        }
        throw new Error(`Unexpected fake Postgres query: ${sql}`);
      },
      release() {},
    };
  };
}

before(installFakePostgres);
after(() => { Pool.prototype.connect = originalConnect; });

test("registration attempts are limited to three per IP in a rolling minute", async () => {
  const key = JSON.stringify(["register", "203.0.113.7"]);
  const now = 1_800_000_000_000;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const result = await recordAuthRateLimitAttempt(key, 3, env, now + attempt);
    assert.equal(result.allowed, true);
  }
  const blocked = await recordAuthRateLimitAttempt(key, 3, env, now + 4);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.attemptCount, 4);
  assert.ok(blocked.retryAfterSeconds > 0);

  const afterWindow = await recordAuthRateLimitAttempt(key, 3, env, now + 4 + AUTH_RATE_LIMIT_WINDOW_MS);
  assert.equal(afterWindow.allowed, true);
  assert.equal(afterWindow.attemptCount, 1);
});

test("login attempts are limited to twelve per case-insensitive username and IP key", async () => {
  const key = JSON.stringify(["login", "alice", "203.0.113.8"]);
  const now = 1_800_000_100_000;
  for (let attempt = 1; attempt <= 12; attempt++) {
    assert.equal((await recordAuthRateLimitAttempt(key, 12, env, now + attempt)).allowed, true);
  }
  const blocked = await recordAuthRateLimitAttempt(key, 12, env, now + 13);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.attemptCount, 13);

  assert.equal((await recordAuthRateLimitAttempt(JSON.stringify(["login", "bob", "203.0.113.8"]), 12, env, now + 14)).allowed, true);
  assert.equal((await recordAuthRateLimitAttempt(JSON.stringify(["login", "alice", "203.0.113.9"]), 12, env, now + 15)).allowed, true);
});

test("rate-limit storage persists only hashed identities and uses a transaction lock", async () => {
  state.queries.length = 0;
  const privateIdentity = JSON.stringify(["login", "sensitive-user", "198.51.100.4"]);
  await recordAuthRateLimitAttempt(privateIdentity, 12, env, 1_800_000_200_000);

  const savedHash = [...state.rows.keys()].at(-1);
  assert.match(savedHash, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(state.queries), /sensitive-user|198\.51\.100\.4/);
  assert.ok(state.queries.some(({ sql, params }) => /pg_advisory_xact_lock/i.test(sql) && String(params[0]).includes(savedHash)));
  assert.ok(state.queries.some(({ sql }) => /DELETE FROM public\.nish_cloudphone_auth_attempts/i.test(sql)));
});
