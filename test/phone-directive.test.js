import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createPhoneDirectiveHandler } from "../functions/api/phone-directive.js";

const PHONE_ID = `phone-${"a1".repeat(16)}`;
const PHONE_PASSWORD = "test-vnc-password";
const PHONE_TOKEN = createHash("sha256").update(PHONE_PASSWORD, "utf8").digest("hex");
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

function directiveRequest(id, token = "") {
  return new Request(`https://nishcloudphone.test/api/phone-directive?id=${encodeURIComponent(id)}`, {
    headers: token ? { "x-phone-token": token } : {},
  });
}

function makeHandler(row, options = {}) {
  const lookups = [];
  const handler = createPhoneDirectiveHandler({
    dbConfiguredImpl: () => options.configured !== false,
    getPhoneRowByIdImpl: async (id, env) => {
      lookups.push({ id, env });
      if (options.lookupError) throw new Error("database unavailable");
      return typeof row === "function" ? row(id) : row;
    },
  });
  return { handler, lookups };
}

async function getDirective(handler, id, token = "") {
  const response = await handler({ request: directiveRequest(id, token), env: { DATABASE_URL: "configured" } });
  return { response, body: await response.json() };
}

test("phone directives do not reveal row existence or deletion state without a valid per-phone token", async () => {
  const active = { phone_id: PHONE_ID, phone_password: PHONE_PASSWORD, status: "running" };
  const { handler, lookups } = makeHandler(id => id === PHONE_ID ? active : null);
  const unknown = await getDirective(handler, PHONE_ID.replace(/a/g, "b"));
  const absentToken = await getDirective(handler, PHONE_ID);
  const malformedToken = await getDirective(handler, PHONE_ID, "not-hex");
  const invalidToken = await getDirective(handler, PHONE_ID, "0".repeat(64));

  for (const result of [unknown, absentToken, malformedToken, invalidToken]) {
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.body, { action: "run" });
    assert.equal(result.response.headers.get("cache-control"), "no-store");
  }
  assert.ok(lookups.every(({ id }) => id === PHONE_ID || id === PHONE_ID.replace(/a/g, "b")));
});

test("only a matching phone token can receive a stop directive for a deleting row", async () => {
  for (const status of ["deleting", "deleted"]) {
    const { handler } = makeHandler({ phone_id: PHONE_ID, phone_password: PHONE_PASSWORD, status });
    const authorized = await getDirective(handler, PHONE_ID, PHONE_TOKEN);
    const unauthorized = await getDirective(handler, PHONE_ID);
    assert.deepEqual(authorized.body, { action: "stop" });
    assert.equal(authorized.response.headers.get("cache-control"), "no-store");
    assert.deepEqual(unauthorized.body, { action: "run" });
  }

  const active = makeHandler({ phone_id: PHONE_ID, phone_password: PHONE_PASSWORD, status: "running" });
  assert.deepEqual((await getDirective(active.handler, PHONE_ID, PHONE_TOKEN)).body, { action: "run" });
});

test("phone directives fail open for malformed IDs, missing setup, missing rows, and lookup errors", async () => {
  const { handler, lookups } = makeHandler({ phone_id: PHONE_ID, phone_password: PHONE_PASSWORD, status: "deleting" });
  const malformed = await getDirective(handler, "../../phones?secret=1");
  assert.deepEqual(malformed.body, { action: "run" });
  assert.equal(lookups.length, 0, "malformed IDs are rejected before database lookup");

  const unconfigured = makeHandler(null, { configured: false });
  assert.deepEqual((await getDirective(unconfigured.handler, PHONE_ID)).body, { action: "run" });
  assert.equal(unconfigured.lookups.length, 0);

  const failedLookup = makeHandler(null, { lookupError: true });
  assert.deepEqual((await getDirective(failedLookup.handler, PHONE_ID)).body, { action: "run" });
  assert.equal((await getDirective(makeHandler(null).handler, PHONE_ID)).body.action, "run");
});

test("new Cloud Phone IDs use 128 bits of cryptographic randomness and retain legacy-compatible shape", () => {
  const source = read("../functions/api/phones.js");
  assert.match(source, /randomBytes\(16\)\.toString\("hex"\)/);
  assert.match(source, /const phoneId = `phone-\$\{randomBytes\(16\)\.toString\("hex"\)\}`/);
  assert.doesNotMatch(source, /Math\.random\(\)/);
  assert.match(PHONE_ID, /^phone-[a-f0-9]{32}$/);
});
