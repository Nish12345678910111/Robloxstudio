import test from "node:test";
import assert from "node:assert/strict";
import { safeAuthErrorDetails } from "../functions/api/auth.js";

test("account diagnostics expose only a fixed service/category pair", () => {
  const error = Object.assign(
    new Error("private connection detail postgres://user:secret@internal.invalid/accounts"),
    { code: "ETIMEDOUT", cause: new Error("private account lookup payload") },
  );
  const details = safeAuthErrorDetails(error);
  assert.deepEqual(details, { service: "account", code: "service_unavailable" });
  assert.doesNotMatch(JSON.stringify(details), /private connection detail|internal\.invalid|secret|ETIMEDOUT|private account lookup payload/);
});
