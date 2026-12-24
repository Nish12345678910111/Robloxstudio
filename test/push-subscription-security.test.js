import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import {
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  deletePushSubscription,
  savePushSubscription,
} from "../functions/_lib/db.js";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER_OWNER = "22222222-2222-4222-8222-222222222222";
const ENDPOINT = "https://push.example/endpoint/secret-path";
const VALID_KEYS = {
  p256dh: Buffer.alloc(65, 0x42).toString("base64url"),
  auth: Buffer.alloc(16, 0x24).toString("base64url"),
};

async function withFakePostgres({ existingOwner = null, subscriptionCount = 0 } = {}, run) {
  const originalConnect = Pool.prototype.connect;
  const originalQuery = Pool.prototype.query;
  const queries = [];
  let connectCalls = 0;
  Pool.prototype.query = async function query(sqlValue, params = []) {
    const sql = String(sqlValue).replace(/\s+/g, " ").trim();
    queries.push({ sql, params: [...params], scope: "pool" });
    return { rows: [] };
  };
  Pool.prototype.connect = async function connect() {
    connectCalls++;
    return {
      async query(sqlValue, params = []) {
        const sql = String(sqlValue).replace(/\s+/g, " ").trim();
        queries.push({ sql, params: [...params], scope: "client" });
        if (/^SELECT user_id FROM push_subscriptions_cloudphone WHERE endpoint=\$1 FOR UPDATE$/i.test(sql)) {
          return { rows: existingOwner ? [{ user_id: existingOwner }] : [] };
        }
        if (/^SELECT count\(\*\)::integer AS subscription_count/i.test(sql)) {
          return { rows: [{ subscription_count: subscriptionCount }] };
        }
        if (/^INSERT INTO push_subscriptions_cloudphone/i.test(sql)) return { rows: [{ id: "subscription-id" }] };
        return { rows: [] };
      },
      release() {},
    };
  };
  try { return await run({ queries, get connectCalls() { return connectCalls; } }); }
  finally {
    Pool.prototype.connect = originalConnect;
    Pool.prototype.query = originalQuery;
  }
}

function validSubscription(endpoint = ENDPOINT) {
  return { endpoint, keys: { ...VALID_KEYS } };
}

test("push subscription validation rejects oversized or malformed keys before database work", async () => {
  await withFakePostgres({}, async fake => {
    const oversized = { endpoint: ENDPOINT, keys: { p256dh: "A".repeat(1_000_000), auth: VALID_KEYS.auth } };
    await assert.rejects(savePushSubscription(OWNER, oversized, {
      DATABASE_URL: "postgres://push-validation-test.invalid/db",
    }), { code: "PUSH_SUBSCRIPTION_INVALID" });
    assert.equal(fake.connectCalls, 0);
    assert.equal(MAX_PUSH_SUBSCRIPTIONS_PER_USER, 5);
  });
});

test("push endpoints cannot be reassigned to another account and per-user slots are capped", async () => {
  await withFakePostgres({ existingOwner: OTHER_OWNER }, async fake => {
    await assert.rejects(savePushSubscription(OWNER, validSubscription(), {
      DATABASE_URL: "postgres://push-owner-test.invalid/db",
    }), { code: "PUSH_SUBSCRIPTION_OWNED" });
    assert.equal(fake.queries.some(({ sql }) => /^INSERT INTO push_subscriptions_cloudphone/i.test(sql)), false);
  });

  await withFakePostgres({ subscriptionCount: MAX_PUSH_SUBSCRIPTIONS_PER_USER }, async fake => {
    await assert.rejects(savePushSubscription(OWNER, validSubscription("https://push.example/new"), {
      DATABASE_URL: "postgres://push-cap-test.invalid/db",
    }), { code: "PUSH_SUBSCRIPTION_LIMIT" });
    assert.equal(fake.queries.some(({ sql }) => /^INSERT INTO push_subscriptions_cloudphone/i.test(sql)), false);
  });
});

test("push endpoint deletion is scoped to the requesting owner", async () => {
  await withFakePostgres({}, async fake => {
    const env = { DATABASE_URL: "postgres://push-delete-test.invalid/db" };
    await deletePushSubscription(ENDPOINT, OWNER, env);
    const deletion = fake.queries.find(({ sql }) => /^DELETE FROM push_subscriptions_cloudphone/i.test(sql));
    assert.ok(deletion);
    assert.match(deletion.sql, /endpoint=\$1 AND user_id=\$2/);
    assert.deepEqual(deletion.params, [ENDPOINT, OWNER]);
  });
});
