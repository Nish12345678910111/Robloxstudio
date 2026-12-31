import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  handleVercelWebhookRequest,
  verifyVercelWebhookSignature,
  VERCEL_WEBHOOK_MAX_BODY_BYTES,
} from "../functions/_lib/vercel-webhook.js";

const CLIENT_SECRET = "integration-client-secret-for-webhook-tests";

function signature(body, secret = CLIENT_SECRET) {
  return createHmac("sha1", secret).update(Buffer.from(body)).digest("hex");
}

function request(body, headers = {}) {
  return new Request("https://nishcloudphone.vercel.app/api/vercel/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

test("Vercel webhook signatures use HMAC-SHA1 over the exact raw request bytes", () => {
  const body = Buffer.from('{"type":"deployment.succeeded"}');
  const signed = createHmac("sha1", CLIENT_SECRET).update(body).digest("hex");
  assert.equal(verifyVercelWebhookSignature(body, signed, CLIENT_SECRET), true);
  assert.equal(verifyVercelWebhookSignature(body, signed.toUpperCase(), CLIENT_SECRET), true);
  assert.equal(verifyVercelWebhookSignature(Buffer.from(`${body.toString()} `), signed, CLIENT_SECRET), false);
  assert.equal(verifyVercelWebhookSignature(body, "not-a-signature", CLIENT_SECRET), false);
  assert.equal(verifyVercelWebhookSignature(body, signed, ""), false);
});

test("invalid signatures are rejected without parsing or processing the webhook", async () => {
  let calls = 0;
  const response = await handleVercelWebhookRequest(
    request("{not-json", { "x-vercel-signature": "0".repeat(40) }),
    { VERCEL_OAUTH_CLIENT_SECRET: CLIENT_SECRET },
    { async disconnectInstallation() { calls++; } },
  );
  assert.equal(response.status, 401);
  assert.equal(calls, 0);
});

test("a signed integration-configuration.removed event disconnects only through the store operation", async () => {
  const body = JSON.stringify({ type: "integration-configuration.removed", payload: { configuration: { id: "icfg_install_123" } } });
  const installations = [];
  const response = await handleVercelWebhookRequest(
    request(body, { "x-vercel-signature": signature(body) }),
    { VERCEL_OAUTH_CLIENT_SECRET: CLIENT_SECRET },
    { async disconnectInstallation(id) { installations.push(id); return 1; } },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(installations, ["icfg_install_123"]);
});

test("other signed Marketplace events are acknowledged without storing or processing their payload", async () => {
  const body = JSON.stringify({ type: "deployment.succeeded", payload: { deployment: { id: "dpl_123" } } });
  let calls = 0;
  const response = await handleVercelWebhookRequest(
    request(body, { "x-vercel-signature": signature(body) }),
    { VERCEL_OAUTH_CLIENT_SECRET: CLIENT_SECRET },
    { async disconnectInstallation() { calls++; } },
  );
  assert.equal(response.status, 200);
  assert.equal(calls, 0);
});

test("webhook endpoint fails closed when the integration secret is missing", async () => {
  const body = JSON.stringify({ type: "deployment.succeeded" });
  const response = await handleVercelWebhookRequest(request(body), {});
  assert.equal(response.status, 503);
});

test("oversized webhook bodies are rejected before event processing", async () => {
  let calls = 0;
  const body = "{}";
  const response = await handleVercelWebhookRequest(
    request(body, { "content-length": String(VERCEL_WEBHOOK_MAX_BODY_BYTES + 1), "x-vercel-signature": signature(body) }),
    { VERCEL_OAUTH_CLIENT_SECRET: CLIENT_SECRET },
    { async disconnectInstallation() { calls++; } },
  );
  assert.equal(response.status, 413);
  assert.equal(calls, 0);
});

test("signed malformed events and invalid configuration IDs are rejected", async () => {
  const invalidJson = "{";
  const jsonResponse = await handleVercelWebhookRequest(
    request(invalidJson, { "x-vercel-signature": signature(invalidJson) }),
    { VERCEL_OAUTH_CLIENT_SECRET: CLIENT_SECRET },
  );
  assert.equal(jsonResponse.status, 400);

  const badEvent = JSON.stringify({ type: "integration-configuration.removed", payload: { configuration: { id: "bad/id" } } });
  const eventResponse = await handleVercelWebhookRequest(
    request(badEvent, { "x-vercel-signature": signature(badEvent) }),
    { VERCEL_OAUTH_CLIENT_SECRET: CLIENT_SECRET },
    { async disconnectInstallation() { assert.fail("Invalid installation IDs must not reach storage."); } },
  );
  assert.equal(eventResponse.status, 400);
});
