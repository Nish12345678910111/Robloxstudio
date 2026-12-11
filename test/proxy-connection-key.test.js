import test from "node:test";
import assert from "node:assert/strict";
import { hasValidDatabaseConnectionKey } from "../functions/_lib/connection-key.js";
import { AI_PROVIDER_KEY_HEADERS, envWithTrustedAIProviderKeys } from "../functions/_lib/ai-proxy.js";
import { POST as vercelApiPost } from "../app/api/[[...path]]/route.js";

test("only a verified Pages proxy may supply server-side AI provider keys", () => {
  const headers = Object.fromEntries(Object.entries(AI_PROVIDER_KEY_HEADERS).map(([key, header]) => [header, `fake-${key.toLowerCase()}`]));
  const browserRequest = new Request("https://nishcloudphone.vercel.app/api/ai-chat", { headers });
  const directEnvironment = {};
  assert.equal(envWithTrustedAIProviderKeys(browserRequest, directEnvironment, false), directEnvironment);

  const proxied = envWithTrustedAIProviderKeys(browserRequest, directEnvironment, true);
  for (const [key, header] of Object.entries(AI_PROVIDER_KEY_HEADERS)) {
    assert.equal(proxied[key], headers[header]);
    assert.equal(directEnvironment[key], undefined);
  }

  const vercelEnvironment = { BAZAARLINK_API_KEY: "vercel-test-provider-key" };
  const noForwardedKey = new Request("https://nishcloudphone.vercel.app/api/ai-chat");
  assert.equal(envWithTrustedAIProviderKeys(noForwardedKey, vercelEnvironment, true), vercelEnvironment);
});

test("database connection key comparison accepts only an exact non-empty key", () => {
  const key = "fake-test-key-7d9f3c0b";
  assert.equal(hasValidDatabaseConnectionKey(key, key), true);
  assert.equal(hasValidDatabaseConnectionKey("wrong-key", key), false);
  assert.equal(hasValidDatabaseConnectionKey("", key), false);
  assert.equal(hasValidDatabaseConnectionKey(key, ""), false);
  assert.equal(hasValidDatabaseConnectionKey(undefined, key), false);
  assert.equal(hasValidDatabaseConnectionKey(key, undefined), false);
});

test("Vercel rejects marked Pages-proxy requests without the shared key", async () => {
  const previous = process.env.DATABASE_CONNECTION_KEY;
  process.env.DATABASE_CONNECTION_KEY = "expected-test-only-key";
  try {
    for (const provided of [null, "wrong-test-key"]) {
      const headers = { "x-ncp-api-proxy": "cloudflare-pages" };
      if (provided) headers["x-database-connection-key"] = provided;
      const request = new Request("https://nishcloudphone.vercel.app/api/auth", {
        method: "POST",
        headers,
        body: "{}",
      });
      const response = await vercelApiPost(request, { params: Promise.resolve({ path: ["auth"] }) });
      assert.equal(response.status, 401);
      assert.doesNotMatch(await response.text(), /expected-test-only-key|wrong-test-key/);
    }

    const validMarker = new Request("https://nishcloudphone.vercel.app/api/not-a-real-route", {
      method: "POST",
      headers: {
        "x-ncp-api-proxy": "cloudflare-pages",
        "x-database-connection-key": "expected-test-only-key",
      },
      body: "{}",
    });
    const allowed = await vercelApiPost(validMarker, { params: Promise.resolve({ path: ["not-a-real-route"] }) });
    assert.equal(allowed.status, 404);
  } finally {
    if (previous === undefined) delete process.env.DATABASE_CONNECTION_KEY;
    else process.env.DATABASE_CONNECTION_KEY = previous;
  }
});
