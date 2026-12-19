import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Pool } from "pg";
import { consumeDatabaseRateLimits } from "../functions/_lib/db.js";

const env = { AIVEN_DATABASE_URL: "postgres://test:secret@db.test:5432/ai-chat-rate-limits" };
const originalConnect = Pool.prototype.connect;
const state = { rows: new Map(), queries: [] };

function installFakePostgres() {
  Pool.prototype.connect = async function() {
    return {
      async query(sqlValue, params = []) {
        const sql = String(sqlValue).replace(/\s+/g, " ").trim();
        const lower = sql.toLowerCase();
        state.queries.push({ sql, params: [...params] });
        if (["begin", "commit", "rollback"].includes(lower) || lower.startsWith("select pg_advisory_xact_lock")) return { rows: [] };
        if (lower.startsWith("select attempt_times from public.nish_ai_chat_rate_limit_attempts")) {
          const row = state.rows.get(String(params[0]));
          return { rows: row ? [{ attempt_times: row.attempt_times.map(value => new Date(value)) }] : [] };
        }
        if (lower.startsWith("insert into public.nish_ai_chat_rate_limit_attempts")) {
          const [rateKeyHash, attemptTimes, updatedAt] = params;
          state.rows.set(String(rateKeyHash), {
            attempt_times: attemptTimes.map(value => new Date(value)),
            updated_at: new Date(updatedAt),
          });
          return { rows: [] };
        }
        if (lower.startsWith("delete from public.nish_ai_chat_rate_limit_attempts where rate_key_hash=$1")) {
          const deleted = state.rows.delete(String(params[0]));
          return { rows: [], rowCount: deleted ? 1 : 0 };
        }
        if (lower.startsWith("delete from public.nish_ai_chat_rate_limit_attempts")) {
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

test("durable chat rate limits enforce an exact rolling window and do not count blocked retries", async () => {
  state.rows.clear();
  state.queries.length = 0;
  const key = JSON.stringify(["nish-ai-chat", "user", "rate-limit-test-user"]);
  const now = 1_800_000_000_000;
  for (let index = 0; index < 3; index++) {
    assert.deepEqual(await consumeDatabaseRateLimits([{ key, limit: 3, windowMs: 60_000 }], env, now + index * 1_000), {
      limited: false,
      retryAfterSeconds: 0,
    });
  }
  assert.deepEqual(await consumeDatabaseRateLimits([{ key, limit: 3, windowMs: 60_000 }], env, now + 3_000), {
    limited: true,
    retryAfterSeconds: 57,
  });
  assert.deepEqual(await consumeDatabaseRateLimits([{ key, limit: 3, windowMs: 60_000 }], env, now + 4_000), {
    limited: true,
    retryAfterSeconds: 56,
  });
  assert.deepEqual(await consumeDatabaseRateLimits([{ key, limit: 3, windowMs: 60_000 }], env, now + 60_000), {
    limited: false,
    retryAfterSeconds: 0,
  });
});

test("user and IP buckets are checked atomically and a blocked retry consumes neither bucket", async () => {
  state.rows.clear();
  const now = 1_800_000_100_000;
  const bucketsFor = userId => [
    { key: JSON.stringify(["nish-ai-chat", "user", userId]), limit: 2, windowMs: 60_000 },
    { key: JSON.stringify(["nish-ai-chat", "ip", "203.0.113.7"]), limit: 3, windowMs: 60_000 },
  ];

  assert.equal((await consumeDatabaseRateLimits(bucketsFor("alice"), env, now)).limited, false);
  assert.equal((await consumeDatabaseRateLimits(bucketsFor("alice"), env, now + 1)).limited, false);
  const blockedUser = await consumeDatabaseRateLimits(bucketsFor("alice"), env, now + 2);
  assert.deepEqual(blockedUser, { limited: true, retryAfterSeconds: 60 });
  assert.equal((await consumeDatabaseRateLimits(bucketsFor("bob"), env, now + 3)).limited, false, "Alice's blocked retry did not consume the shared IP bucket");
  const blockedIp = await consumeDatabaseRateLimits(bucketsFor("charlie"), env, now + 4);
  assert.deepEqual(blockedIp, { limited: true, retryAfterSeconds: 60 });
});

test("durable limiter stores only hashed identities and acquires transaction locks in stable order", async () => {
  state.rows.clear();
  state.queries.length = 0;
  const privateUser = "sensitive-user@example.test";
  const privateAddress = "198.51.100.24";
  const userKey = JSON.stringify(["nish-ai-chat", "user", privateUser]);
  const ipKey = JSON.stringify(["nish-ai-chat", "ip", privateAddress]);
  const expectedHashes = [userKey, ipKey].map(key => createHash("sha256").update(key, "utf8").digest("hex")).sort();

  await consumeDatabaseRateLimits([
    { key: userKey, limit: 12, windowMs: 60_000 },
    { key: ipKey, limit: 60, windowMs: 60_000 },
  ], env, 1_800_000_200_000);

  const savedHashes = [...state.rows.keys()].sort();
  assert.deepEqual(savedHashes, expectedHashes);
  assert.ok(savedHashes.every(hash => /^[a-f0-9]{64}$/.test(hash)));
  assert.doesNotMatch(JSON.stringify(state.queries), /sensitive-user@example\.test|198\.51\.100\.24/);
  const lockKeys = state.queries
    .filter(({ sql }) => /pg_advisory_xact_lock/i.test(sql))
    .map(({ params }) => String(params[0]).replace("ncp-ai-rate:", ""));
  assert.deepEqual(lockKeys, expectedHashes, "concurrent requests lock all identities in deterministic hash order");
  assert.ok(state.queries.some(({ sql }) => /DELETE FROM public\.nish_ai_chat_rate_limit_attempts/i.test(sql)));
});

test("durable rate-limit input validation rejects ambiguous buckets and missing database configuration", async () => {
  await assert.rejects(consumeDatabaseRateLimits([], env), /buckets are invalid/);
  await assert.rejects(consumeDatabaseRateLimits([
    { key: "duplicate", limit: 1, windowMs: 60_000 },
    { key: "duplicate", limit: 2, windowMs: 60_000 },
  ], env), /keys must be unique/);
  await assert.rejects(consumeDatabaseRateLimits([{ key: "bad-limit", limit: 0, windowMs: 60_000 }], env), /bucket is invalid/);
  await assert.rejects(consumeDatabaseRateLimits([{ key: "no-db", limit: 1, windowMs: 60_000 }], {}), /Database is not configured/);
});
