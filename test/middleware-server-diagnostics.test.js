import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/_middleware.js";

const SECRET_MARKER = "private-request-value-that-must-not-be-logged";

test("production proxy configuration and transport failures report fixed server categories", async () => {
  const warnings = [];
  const oldWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    for (const [path, service] of [
      ["/api/ai-database?include=manager", "file_vault"],
      [`/api/presence/snapshot?private=${SECRET_MARKER}`, "telemetry"],
    ]) {
      const scheduled = [];
      const response = await onRequest({
        request: new Request(`https://nish.test${path}`),
        next: async () => new Response("unexpected"),
        env: { CF_PAGES_BRANCH: "main" },
        waitUntil(promise) { scheduled.push(promise); },
      });
      assert.equal(response.status, 503);
      assert.equal(scheduled.length, 1, "the proxy schedules one server-side report without waiting on the browser");
      await Promise.all(scheduled);
    }
    assert.deepEqual(warnings.map(([message, details]) => [message, details]), [
      ["[ncp service status] issue could not be persisted", { service: "file_vault", code: "service_unavailable" }],
      ["[ncp service status] issue could not be persisted", { service: "telemetry", code: "service_unavailable" }],
    ]);
    assert.equal(JSON.stringify(warnings).includes(SECRET_MARKER), false);
  } finally {
    console.warn = oldWarn;
  }
});

test("proxy transport failures omit raw errors and log only a fixed service category", async () => {
  const oldFetch = globalThis.fetch;
  const oldError = console.error;
  const oldWarn = console.warn;
  const logs = [];
  globalThis.fetch = async () => { throw new Error(SECRET_MARKER); };
  console.error = (...args) => logs.push(["error", ...args]);
  console.warn = (...args) => logs.push(["warn", ...args]);
  try {
    const scheduled = [];
    const response = await onRequest({
      request: new Request("https://nish.test/api/ai-database?include=manager"),
      next: async () => new Response("unexpected"),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: "fixed-test-proxy-key".padEnd(64, "k") },
      waitUntil(promise) { scheduled.push(promise); },
    });
    assert.equal(response.status, 503);
    assert.equal(scheduled.length, 1);
    await Promise.all(scheduled);
    assert.deepEqual(logs, [[
      "warn",
      "[ncp service status] issue could not be persisted",
      { service: "file_vault", code: "service_unavailable" },
    ]]);
    assert.doesNotMatch(JSON.stringify(logs), /private-request-value|private-request|private connection|TypeError|ECONN/);
  } finally {
    globalThis.fetch = oldFetch;
    console.error = oldError;
    console.warn = oldWarn;
  }
});
