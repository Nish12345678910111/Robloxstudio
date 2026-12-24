import test from "node:test";
import assert from "node:assert/strict";
import { hasValidDatabaseConnectionKey } from "../functions/_lib/connection-key.js";
import { AI_PROVIDER_KEY_HEADERS } from "../functions/_lib/ai-proxy.js";
import { GET as vercelApiGet, POST as vercelApiPost } from "../app/api/[[...path]]/route.js";
import { POST as vercelAIChatPost } from "../app/api/ai-chat/route.js";

test("database connection key comparison accepts only an exact non-empty key", () => {
  const key = "fake-test-key-7d9f3c0b";
  assert.equal(hasValidDatabaseConnectionKey(key, key), true);
  assert.equal(hasValidDatabaseConnectionKey("wrong-key", key), false);
  assert.equal(hasValidDatabaseConnectionKey("", key), false);
  assert.equal(hasValidDatabaseConnectionKey(key, ""), false);
  assert.equal(hasValidDatabaseConnectionKey(undefined, key), false);
  assert.equal(hasValidDatabaseConnectionKey(key, undefined), false);
});

test("Vercel API catch-all exposes login, Create account, current-user, and logout routes", async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousAivenUrl = process.env.AIVEN_DATABASE_URL;
  const previousConnectionKey = process.env.DATABASE_CONNECTION_KEY;
  const connectionKey = "route-test-connection-key";
  process.env.DATABASE_URL = "";
  process.env.AIVEN_DATABASE_URL = "";
  process.env.DATABASE_CONNECTION_KEY = connectionKey;
  const origin = "https://nishcloudphone.vercel.app";
  const headers = {
    origin,
    "cf-connecting-ip": "127.0.0.1",
    "content-type": "application/json",
    "user-agent": "route-test-browser",
    "x-ncp-client-ip": "127.0.0.1",
    "x-ncp-api-proxy": "cloudflare-pages",
    "x-database-connection-key": connectionKey,
  };
  const dispatch = (method, parts, body) => {
    const request = new Request(`${origin}/api/${parts.join("/")}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const context = { params: Promise.resolve({ path: parts }) };
    return method === "GET" ? vercelApiGet(request, context) : vercelApiPost(request, context);
  };
  try {
    for (const body of [
      { mode: "login", username: "admin", password: "test-only-password" },
      { mode: "login", username: "standard-user", password: "test-only-password" },
      { mode: "register", name: "Test User", username: "new-user", password: "test-only-password", agree: true },
    ]) {
      const response = await dispatch("POST", ["auth"], body);
      assert.equal(response.status, 503);
      assert.match((await response.json()).error, /Service setup is in progress/i);
    }
    const currentUser = await dispatch("GET", ["me"]);
    assert.equal(currentUser.status, 503);
    assert.match((await currentUser.json()).error, /Service setup is in progress/i);
    const logout = await dispatch("POST", ["logout"], {});
    assert.equal(logout.status, 503);
    assert.match((await logout.json()).error, /global sign-out is temporarily unavailable/i);

    const telemetry = await dispatch("POST", ["presence"], { service: "home", nonce: "route-test-nonce-12345" });
    assert.equal(telemetry.status, 200, "the trusted Pages client IP header reaches Vercel's telemetry handler");
    assert.deepEqual(await telemetry.json(), {
      totalVisits: null,
      liveNow: 0,
      services: { devtools: 0, aichat: 0, chat: 0, cloudphone: 0, productions: 0, nish1: 0 },
      productionCounts: {},
    });
    const snapshot = await dispatch("GET", ["presence", "snapshot"]);
    assert.equal(snapshot.status, 503, "the aggregate read fails closed when its configured database is unavailable");
    assert.deepEqual(await snapshot.json(), { error: "Live telemetry is unavailable." });
  } finally {
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    if (previousAivenUrl === undefined) delete process.env.AIVEN_DATABASE_URL;
    else process.env.AIVEN_DATABASE_URL = previousAivenUrl;
    if (previousConnectionKey === undefined) delete process.env.DATABASE_CONNECTION_KEY;
    else process.env.DATABASE_CONNECTION_KEY = previousConnectionKey;
  }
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

    const directSnapshot = await vercelApiGet(new Request("https://nishcloudphone.vercel.app/api/presence/snapshot"), {
      params: Promise.resolve({ path: ["presence", "snapshot"] }),
    });
    assert.equal(directSnapshot.status, 404, "the Vercel origin never exposes an unauthenticated telemetry read");
    const forgedSnapshot = await vercelApiGet(new Request("https://nishcloudphone.vercel.app/api/presence/snapshot", {
      headers: { "x-ncp-api-proxy": "cloudflare-pages", "x-database-connection-key": "wrong-test-key" },
    }), { params: Promise.resolve({ path: ["presence", "snapshot"] }) });
    assert.equal(forgedSnapshot.status, 401, "an invalid Pages marker/key is rejected before route dispatch");
  } finally {
    if (previous === undefined) delete process.env.DATABASE_CONNECTION_KEY;
    else process.env.DATABASE_CONNECTION_KEY = previous;
  }
});

test("the trusted TempAIChat relay uses Vercel provider keys and ignores forwarded key headers", async () => {
  const previousFetch = globalThis.fetch;
  const previousConnectionKey = process.env.DATABASE_CONNECTION_KEY;
  const previousProviderValues = new Map(Object.keys(AI_PROVIDER_KEY_HEADERS).map(key => [key, process.env[key]]));
  const connectionKey = "trusted-tempaichat-test-key";
  const providerKey = "trusted-tempaichat-provider-test-key";
  process.env.DATABASE_CONNECTION_KEY = connectionKey;
  for (const key of Object.keys(AI_PROVIDER_KEY_HEADERS)) process.env[key] = key === "GROQ_API_KEY" ? providerKey : "";
  const providerEvents = [
    { choices: [{ delta: { content: "Trusted TempAIChat reached the Vercel provider." }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
  ];
  let providerCalls = 0;
  let ipClassificationLookups = 0;
  let providerAuthorization = "";
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith("http://ip-api.com/")) {
      ipClassificationLookups++;
      return new Response(JSON.stringify({ status: "success", proxy: true, hosting: true }), {
        headers: { "content-type": "application/json" },
      });
    }
    providerCalls += 1;
    providerAuthorization = options.headers.authorization;
    return new Response([
      ...providerEvents.map(event => `data: ${JSON.stringify(event)}\n\n`),
      "data: [DONE]\n\n",
    ].join(""), { headers: { "content-type": "text/event-stream" } });
  };
  const origin = "https://nishcloudphone.vercel.app";
  const post = headers => vercelAIChatPost(new Request(`${origin}/api/ai-chat`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", "x-forwarded-for": "127.0.0.1", ...headers },
    body: JSON.stringify({ messages: [{ role: "user", content: "Say hello" }] }),
  }));

  try {
    const forgedTempMarker = await post({ "x-ncp-tempaichat-proxy": "bearer-api" });
    assert.equal(forgedTempMarker.status, 401, "the special marker is not enough without the shared proxy key");
    const wrongSharedKeyTempRequest = await post({
      "x-ncp-api-proxy": "cloudflare-pages",
      "x-ncp-tempaichat-proxy": "bearer-api",
      "x-database-connection-key": "wrong-test-key",
    });
    assert.equal(wrongSharedKeyTempRequest.status, 401, "the special marker cannot bypass a mismatched shared key");

    const ordinaryPagesProxy = await post({
      "x-ncp-api-proxy": "cloudflare-pages",
      "x-database-connection-key": connectionKey,
    });
    assert.equal(ordinaryPagesProxy.status, 401, "ordinary Pages API calls still require a user session");

    const trustedTempAIRequest = await post({
      "x-ncp-api-proxy": "cloudflare-pages",
      "x-ncp-tempaichat-proxy": "bearer-api",
      "x-database-connection-key": connectionKey,
      "x-forwarded-for": "198.51.100.77",
      [AI_PROVIDER_KEY_HEADERS.GROQ_API_KEY]: "pages-side-provider-key-must-be-ignored",
    });
    assert.equal(trustedTempAIRequest.status, 200);
    const output = await trustedTempAIRequest.text();
    assert.match(output, /Trusted TempAIChat reached the Vercel provider/);
    assert.doesNotMatch(output, /unauthorized|provider-test-key/);
    assert.equal(providerCalls, 1);
    assert.equal(ipClassificationLookups, 0, "API requests do not make external VPN/IP-reputation lookups");
    assert.equal(providerAuthorization, `Bearer ${providerKey}`, "the Vercel environment key remains authoritative despite a trusted relay header");
  } finally {
    globalThis.fetch = previousFetch;
    if (previousConnectionKey === undefined) delete process.env.DATABASE_CONNECTION_KEY;
    else process.env.DATABASE_CONNECTION_KEY = previousConnectionKey;
    for (const [key, value] of previousProviderValues) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
