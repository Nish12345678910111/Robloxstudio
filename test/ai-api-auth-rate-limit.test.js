import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import {
  AI_API_AUTH_DISTRIBUTED_FAILURE_LIMIT,
  AI_API_AUTH_FAILURE_LIMIT,
  AI_API_AUTH_WINDOW_MS,
  recordAIApiAuthenticationAttempt,
} from "../functions/_lib/ai-database.js";

const env = { DATABASE_URL: "postgres://auth-test:secret@db.test:5432/ai-auth-limit" };
const originalConnect = Pool.prototype.connect;
const state = { byAddress: new Map(), distributed: new Map(), queries: [] };

function installFakePostgres() {
  Pool.prototype.connect = async function() {
    return {
      async query(sqlValue, params = []) {
        const sql = String(sqlValue).replace(/\s+/g, " ").trim();
        state.queries.push({ sql, params: [...params] });
        const lower = sql.toLowerCase();
        if (["begin", "commit", "rollback"].includes(lower)
          || lower.startsWith("create table if not exists")
          || lower.startsWith("create index if not exists nish_ai_api_auth_attempts_updated_idx")
          || lower.startsWith("delete from nish_ai_api_auth_attempts where ctid in")
          || lower.startsWith("select pg_advisory_xact_lock")) return { rows: [] };
        if (lower.startsWith("select window_started_at,failure_count,locked_until from nish_ai_api_auth_attempts")) {
          const row = state.byAddress.get(String(params[0]));
          return { rows: row ? [{ ...row }] : [] };
        }
        if (lower.startsWith("insert into nish_ai_api_auth_attempts")) {
          const [hash, startedAt, failures, lockedUntil, updatedAt] = params;
          state.byAddress.set(String(hash), {
            window_started_at: new Date(startedAt),
            failure_count: Number(failures),
            locked_until: lockedUntil ? new Date(lockedUntil) : null,
            updated_at: new Date(updatedAt),
          });
          return { rows: [] };
        }
        if (lower.startsWith("delete from nish_ai_api_auth_attempts")) {
          state.byAddress.delete(String(params[0]));
          return { rows: [], rowCount: 1 };
        }
        if (lower.startsWith("select window_started_at,failure_count,locked_until from nish_ai_api_auth_distributed_attempts")) {
          const row = state.distributed.get(String(params[0]));
          return { rows: row ? [{ ...row }] : [] };
        }
        if (lower.startsWith("insert into nish_ai_api_auth_distributed_attempts")) {
          const [hash, startedAt, failures, lockedUntil, updatedAt] = params;
          state.distributed.set(String(hash), {
            window_started_at: new Date(startedAt),
            failure_count: Number(failures),
            locked_until: lockedUntil ? new Date(lockedUntil) : null,
            updated_at: new Date(updatedAt),
          });
          return { rows: [] };
        }
        if (lower.startsWith("delete from nish_ai_api_auth_distributed_attempts")) {
          state.distributed.delete(String(params[0]));
          return { rows: [], rowCount: 1 };
        }
        throw new Error(`Unexpected fake PostgreSQL query: ${sql}`);
      },
      release() {},
    };
  };
}

before(installFakePostgres);
beforeEach(() => {
  state.byAddress.clear();
  state.distributed.clear();
  state.queries.length = 0;
});
after(() => { Pool.prototype.connect = originalConnect; });

test("durable API-password throttling shares a one-hour failure budget across rotating IPs", async () => {
  const now = 1_800_000_000_000;
  const addresses = Array.from({ length: AI_API_AUTH_DISTRIBUTED_FAILURE_LIMIT }, (_, index) => `203.0.113.${index + 1}`);
  let last;
  for (const [index, address] of addresses.entries()) {
    last = await recordAIApiAuthenticationAttempt(address, false, env, now + index);
    assert.equal(last.locked, index + 1 >= AI_API_AUTH_DISTRIBUTED_FAILURE_LIMIT);
    assert.equal(last.failures, 1, "each unique address retains its own low per-IP count");
  }
  assert.equal(last.allowed, false);
  assert.ok(last.retryAfterSeconds > 0);
  assert.equal(state.distributed.size, 1, "one hashed distributed bucket coordinates attempts from every IP");

  const rotated = await recordAIApiAuthenticationAttempt("198.51.100.250", false, env, now + 100);
  assert.equal(rotated.locked, true, "a fresh address cannot reset the shared failure budget");

  const correctPassword = await recordAIApiAuthenticationAttempt("198.51.100.250", true, env, now + 101);
  assert.deepEqual(correctPassword, { allowed: true, locked: false, retryAfterSeconds: 0, failures: 0 });
  assert.equal(state.distributed.size, 0, "a verified password clears the shared failure lock");
  assert.equal((await recordAIApiAuthenticationAttempt("198.51.100.251", false, env, now + 102)).allowed, true);

  assert.ok([...state.byAddress.keys()].every(hash => /^[a-f0-9]{64}$/.test(hash)));
  assert.doesNotMatch(JSON.stringify(state.queries), /203\.0\.113|198\.51\.100/);
});

test("durable API-password throttling keeps per-IP lockouts and expires the shared window", async () => {
  const now = 1_800_000_100_000;
  for (let attempt = 1; attempt <= AI_API_AUTH_FAILURE_LIMIT; attempt++) {
    const result = await recordAIApiAuthenticationAttempt("192.0.2.44", false, env, now + attempt);
    assert.equal(result.locked, attempt === AI_API_AUTH_FAILURE_LIMIT);
  }
  const sameAddress = await recordAIApiAuthenticationAttempt("192.0.2.44", false, env, now + 10);
  assert.equal(sameAddress.locked, true);

  const beforeExpiry = await recordAIApiAuthenticationAttempt("192.0.2.45", false, env, now + 11);
  assert.equal(beforeExpiry.allowed, true);
  const afterExpiry = await recordAIApiAuthenticationAttempt("192.0.2.46", false, env, now + AI_API_AUTH_WINDOW_MS + 20);
  assert.equal(afterExpiry.allowed, true, "the rolling distributed window resets after an hour");
  assert.equal(afterExpiry.failures, 1);
});
