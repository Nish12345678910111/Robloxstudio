import test from "node:test";
import assert from "node:assert/strict";
import { redactCredentialContext, sanitizeUserFacingToolDiagnostic } from "../functions/_lib/ai-context-redaction.js";

test("credential context redaction masks assignment values and complete Authorization headers", () => {
  const source = [
    "API_KEY=private-api-key-value",
    "database_url: postgres://db-user:db-password@db.example/private",
    "Authorization: Bearer private-bearer-token-123456",
    "proxy-authorization: Basic private-basic-token-123456",
    '{"client_secret":"private-client-secret-value","ordinary":"keep me"}',
  ].join("\n");
  const redacted = redactCredentialContext(source);

  for (const secret of [
    "private-api-key-value", "postgres://db-user:db-password@db.example/private",
    "private-bearer-token-123456", "private-basic-token-123456", "private-client-secret-value",
  ]) assert.ok(!redacted.includes(secret), `redacted context should not include ${secret}`);
  assert.match(redacted, /API_KEY=\[REDACTED\]/);
  assert.match(redacted, /Authorization: \[REDACTED\]/);
  assert.match(redacted, /proxy-authorization: \[REDACTED\]/);
  assert.match(redacted, /ordinary.*keep me/);
});

test("credential context redaction removes private-key blocks, bearer tokens, and quoted values", () => {
  const source = [
    'password = "private password value"',
    "token: 'private-token-value'",
    "Bearer private-standalone-bearer-token-123456",
    "-----BEGIN PRIVATE KEY-----",
    "private-key-material-123456",
    "-----END PRIVATE KEY-----",
  ].join("\n");
  const redacted = redactCredentialContext(source);

  for (const secret of ["private password value", "private-token-value", "private-standalone-bearer-token-123456", "private-key-material-123456"]) {
    assert.ok(!redacted.includes(secret), `redacted context should not include ${secret}`);
  }
  assert.match(redacted, /password = "\[REDACTED\]"/);
  assert.match(redacted, /token: '\[REDACTED\]'/);
  assert.match(redacted, /Bearer \[REDACTED\]/);
  assert.match(redacted, /\[REDACTED PRIVATE KEY\]/);
});

test("ordinary prose and non-secret values remain unchanged", () => {
  const ordinary = "The project is ready for review; owner: Ada; status: complete.";
  assert.equal(redactCredentialContext(ordinary), ordinary);
  assert.equal(redactCredentialContext("API_KEY"), "API_KEY");
});

test("user-facing tool diagnostics retain actionable guidance but hide credentials and runtime internals", () => {
  assert.equal(sanitizeUserFacingToolDiagnostic("Use a Git-compatible branch name with no spaces."), "Use a Git-compatible branch name with no spaces.");
  assert.equal(sanitizeUserFacingToolDiagnostic("API_KEY=private-tool-secret-value"), "The tool could not be completed safely.");
  assert.equal(sanitizeUserFacingToolDiagnostic("TypeError: connect failed at /home/worker/server.js:42"), "The tool could not be completed safely.");
  assert.equal(sanitizeUserFacingToolDiagnostic("No such file: config.json", { maxLength: 14 }), "No such file:");
  assert.equal(sanitizeUserFacingToolDiagnostic("", { fallback: "" }), "");
});
