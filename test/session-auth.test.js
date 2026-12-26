import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { accountLookupOutcome, getUser, makeSession, parseSession, sessionSecretConfigured } from "../functions/_lib/auth.js";

const user = { id: "user-1", username: "admin", role: "admin", name: "Administrator" };
const SESSION_SECRET = "explicit-session-secret-for-unit-tests-0123456789";
const DATABASE_CONNECTION_KEY = "existing-database-connection-key-for-tests-0123456789";

test("session configuration uses a strong existing session secret or a derived proxy-key fallback", () => {
  assert.equal(sessionSecretConfigured({ SESSION_SECRET }), true);
  assert.equal(sessionSecretConfigured({ SESSION_SECRET: "weak-session-secret" }), false);
  assert.equal(sessionSecretConfigured({ ADMIN_PASSWORD: "admin-key" }), false, "admin passwords never sign account sessions");
  assert.equal(sessionSecretConfigured({ DATABASE_CONNECTION_KEY }), true);
  assert.equal(sessionSecretConfigured({}), false);
});

test("session tokens round-trip with the configured signing secret", async () => {
  const env = { SESSION_SECRET };
  const token = await makeSession(user, env);
  assert.deepEqual(await parseSession(token, env), { ...user, sessionVersion: 1 });
  assert.equal(await parseSession(token, { SESSION_SECRET: "different-session-secret-that-is-also-long-enough" }), null);

  const newerSession = await makeSession({ ...user, session_version: 7 }, env);
  assert.equal((await parseSession(newerSession, env)).sessionVersion, 7);
});

test("the existing database connection key derives an isolated session signing key without a new environment variable", async () => {
  const env = { DATABASE_CONNECTION_KEY };
  const token = await makeSession(user, env);
  assert.deepEqual(await parseSession(token, env), { ...user, sessionVersion: 1 });
  assert.equal(await parseSession(token, { DATABASE_CONNECTION_KEY: `${DATABASE_CONNECTION_KEY}x` }), null);
  assert.equal(await parseSession(token, { SESSION_SECRET: DATABASE_CONNECTION_KEY }), null, "derived cookie signatures cannot be replayed as raw session-key signatures");
});

test("session-store failures are request-local, reportable, and do not retry the protected lookup", async () => {
  const originalQuery = Pool.prototype.query;
  const oldWarn = console.warn;
  const oldError = console.error;
  const logs = [];
  const env = { SESSION_SECRET, DATABASE_URL: "postgres://auth-session-test.invalid/accounts" };
  const token = await makeSession(user, env);
  let calls = 0;
  let failLookup = true;
  Pool.prototype.query = async function query(config) {
    calls++;
    assert.equal(typeof config, "object");
    assert.equal(config.query_timeout, 4_000);
    if (failLookup) throw Object.assign(new Error("private connection detail"), { code: "ETIMEDOUT" });
    return { rows: [{ ...user, numeric_id: 1, last_seen_at: null, session_version: 1 }] };
  };
  console.warn = (...args) => logs.push(["warn", ...args]);
  console.error = (...args) => logs.push(["error", ...args]);
  try {
    const failedRequest = new Request("https://nish.test/api/me", { headers: { cookie: `ncp_session=${encodeURIComponent(token)}` } });
    assert.equal(await getUser(failedRequest, env), null);
    assert.equal(accountLookupOutcome(failedRequest), "unavailable");
    assert.equal(calls, 1, "the protected account check does not wait through the generic multi-retry budget");
    assert.doesNotMatch(JSON.stringify(logs), /private connection detail|ETIMEDOUT|auth-session-test\.invalid/);

    failLookup = false;
    const recoveredRequest = new Request("https://nish.test/api/me", { headers: { cookie: `ncp_session=${encodeURIComponent(token)}` } });
    assert.deepEqual(await getUser(recoveredRequest, env), { id: user.id, numeric_id: 1, name: user.name, username: user.username, role: user.role, last_seen_at: null });
    assert.equal(accountLookupOutcome(recoveredRequest), "available");

    const anonymousRequest = new Request("https://nish.test/api/me");
    assert.equal(await getUser(anonymousRequest, env), null);
    assert.equal(accountLookupOutcome(anonymousRequest), "");
  } finally {
    Pool.prototype.query = originalQuery;
    console.warn = oldWarn;
    console.error = oldError;
  }
});
