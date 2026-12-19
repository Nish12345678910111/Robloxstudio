import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { adminOnlyResponse } from "../functions/_lib/admin-access.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("the shared production-admin guard distinguishes anonymous, member, and administrator sessions", async () => {
  const anonymous = adminOnlyResponse(null);
  assert.equal(anonymous.status, 401);
  assert.deepEqual(await anonymous.json(), { error: "unauthorized" });

  const member = adminOnlyResponse({ id: "member-1", username: "member", role: "user" });
  assert.equal(member.status, 403);
  assert.deepEqual(await member.json(), {
    error: "This production service is restricted to the administrator.",
    code: "ADMIN_ONLY",
  });

  assert.equal(adminOnlyResponse({ id: "admin-1", username: "admin", role: "admin" }), null);
});

test("sensitive production API handlers consistently invoke the shared admin guard", () => {
  const guarded = [
    ["../functions/api/chat.js", 1],
    ["../functions/api/friends.js", 1],
    ["../functions/api/keys.js", 1],
    ["../functions/api/message-requests.js", 1],
    ["../functions/api/phones.js", 2],
    ["../functions/api/phones/[id].js", 1],
    ["../functions/api/phones/[runId]/delete.js", 1],
    ["../functions/api/phones/[runId]/stop.js", 1],
    ["../functions/api/push.js", 1],
    ["../functions/api/users.js", 2],
  ];

  for (const [path, expectedCalls] of guarded) {
    const source = read(path);
    assert.match(source, /import\s*\{\s*adminOnlyResponse\s*\}\s*from\s*["'][^"']*admin-access\.js["']/u, `${path} imports the shared guard`);
    assert.equal((source.match(/adminOnlyResponse\(user\)/g) || []).length, expectedCalls, `${path} guards each protected handler`);
  }
});
