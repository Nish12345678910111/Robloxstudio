import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequestGet } from "../functions/api/me.js";
import { makeSession } from "../functions/_lib/auth.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("unauthenticated /api/me responses do not reveal setup or token state", async () => {
  for (const env of [
    {},
    { AIVEN_DATABASE_URL: "postgres://db.example/accounts", GITHUB_TOKEN: "configured-token" },
  ]) {
    const response = await onRequestGet({
      request: new Request("https://nishcloudphone.test/api/me"),
      env,
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "unauthorized" });
  }
});

test("/api/me distinguishes an unavailable account store from an invalid session", async () => {
  const env = { SESSION_SECRET: "session-secret-for-me-outage-regression-test-0123456789" };
  const session = await makeSession({ id: "account-store-outage-user", username: "chat-user", role: "user", name: "Chat User" }, env);
  const response = await onRequestGet({
    request: new Request("https://nishcloudphone.test/api/me", { headers: { cookie: `ncp_session=${encodeURIComponent(session)}` } }),
    env,
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "Account verification is temporarily unavailable. Please try again shortly.",
    code: "ACCOUNT_CHECK_UNAVAILABLE",
  });
});

test("the authenticated /api/me projection does not query or serialize password or phone credentials", () => {
  const auth = read("../functions/_lib/auth.js");
  const database = read("../functions/_lib/db.js");
  const me = read("../functions/api/me.js");
  assert.match(database, /SELECT id,numeric_id,name,username,role,last_seen_at,session_version FROM users_cloudphone WHERE id=\$1 LIMIT 1/);
  assert.match(auth, /const \{ session_version: _sessionVersion, \.\.\.publicUser \} = user/);
  assert.match(me, /return json\(\{\s*user,\s*configured:/);
  assert.doesNotMatch(database.match(/export async function findUserById\([\s\S]*?\n\}/)?.[0] || "", /password_hash|phone_password/);
});
