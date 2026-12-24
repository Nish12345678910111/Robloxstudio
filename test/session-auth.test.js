import test from "node:test";
import assert from "node:assert/strict";
import { makeSession, parseSession, sessionSecretConfigured } from "../functions/_lib/auth.js";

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
