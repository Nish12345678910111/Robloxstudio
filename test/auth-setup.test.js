import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../functions/api/auth.js";
import { sameOrigin } from "../functions/_lib/http.js";

test("login reports unavailable sign-in without exposing session configuration details", async () => {
  const request = new Request("https://nishcloudphone.test/api/auth", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://nishcloudphone.test" },
    body: JSON.stringify({ username: "admin", password: "not-used" }),
  });
  const response = await onRequestPost({ request, env: { AIVEN_DATABASE_URL: "postgres://example.invalid/db" } });
  const result = await response.json();
  assert.equal(response.status, 503);
  assert.match(result.error, /Secure sign-in is temporarily unavailable/i);
  assert.doesNotMatch(result.error, /SESSION_SECRET|DATABASE_CONNECTION_KEY|32 UTF-8 bytes|Many users/i);
});

test("state-changing requests reject a missing Origin while safe reads may omit it", async () => {
  const missingOrigin = new Request("https://nishcloudphone.test/api/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "not-used" }),
  });
  const response = await onRequestPost({ request: missingOrigin, env: {} });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "Request blocked.");

  assert.equal(sameOrigin(new Request("https://nishcloudphone.test/api/me")), true);
  assert.equal(sameOrigin(new Request("https://nishcloudphone.test/api/auth", { method: "POST" })), false);
  assert.equal(sameOrigin(new Request("https://nishcloudphone.test/api/auth", {
    method: "POST",
    headers: { origin: "https://attacker.test" },
  })), false);
});
