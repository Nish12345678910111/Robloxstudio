import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/_middleware.js";

const realFetch = globalThis.fetch;

test("production Pages API requests proxy to Vercel and preserve sessions", async () => {
  let upstreamRequest;
  globalThis.fetch = async request => {
    upstreamRequest = request;
    const headers = new Headers({ "content-type": "application/json" });
    headers.append("set-cookie", "ncp_session=first; HttpOnly; Secure; Path=/");
    headers.append("set-cookie", "ncp_csrf=second; Secure; Path=/");
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  };

  try {
    const request = new Request("https://nishproductions.pages.dev/api/auth?source=pages", {
      method: "POST",
      headers: {
        host: "nishproductions.pages.dev",
        origin: "https://nishproductions.pages.dev",
        "content-type": "application/json",
        cookie: "ncp_session=existing",
        "cf-connecting-ip": "203.0.113.5",
        "x-ncp-ai-provider-key": "browser-controlled-value",
      },
      body: JSON.stringify({ mode: "login", username: "sample", password: "not-a-real-password" }),
    });

    const response = await onRequest({
      request,
      env: {
        CF_PAGES_BRANCH: "main",
        DATABASE_CONNECTION_KEY: "test-only-key-not-a-secret",
        BAZAARLINK_API_KEY: "fake-test-provider-key",
        GEMINI_API_KEY: "fake-test-gemini-key",
        GROQ_API_KEY: "fake-test-groq-key",
        OPENROUTER_API_KEY: "fake-test-openrouter-key",
      },
      next: async () => assert.fail("API should proxy"),
    });

    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/auth?source=pages");
    assert.equal(upstreamRequest.method, "POST");
    assert.equal(upstreamRequest.headers.get("origin"), "https://nishcloudphone.vercel.app");
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), "test-only-key-not-a-secret");
    assert.equal(upstreamRequest.headers.get("host"), null);
    assert.equal(upstreamRequest.headers.get("cookie"), "ncp_session=existing");
    assert.equal(upstreamRequest.headers.get("cf-connecting-ip"), "203.0.113.5");
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-provider-key"), null);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-gemini-key"), null);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-groq-key"), null);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-openrouter-key"), null);
    assert.deepEqual(await upstreamRequest.json(), {
      mode: "login", username: "sample", password: "not-a-real-password",
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.deepEqual(response.headers.getSetCookie(), [
      "ncp_session=first; HttpOnly; Secure; Path=/",
      "ncp_csrf=second; Secure; Path=/",
    ]);
    assert.deepEqual(await response.json(), { ok: true });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("production Pages forwards only configured server-side AI keys on the AI chat route", async () => {
  const providerKeys = {
    BAZAARLINK_API_KEY: "fake-test-provider-key",
    GEMINI_API_KEY: "fake-test-gemini-key",
    GROQ_API_KEY: "fake-test-groq-key",
    OPENROUTER_API_KEY: "fake-test-openrouter-key",
  };
  let upstreamRequest;
  globalThis.fetch = async request => {
    upstreamRequest = request;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const request = new Request("https://nishproductions.pages.dev/api/ai-chat", {
      method: "POST",
      headers: {
        origin: "https://nishproductions.pages.dev",
        "content-type": "application/json",
        "x-ncp-ai-provider-key": "browser-controlled-value",
        "x-ncp-ai-gemini-key": "browser-controlled-gemini-key",
        "x-ncp-ai-groq-key": "browser-controlled-groq-key",
        "x-ncp-ai-openrouter-key": "browser-controlled-openrouter-key",
      },
      body: JSON.stringify({ messages: [{ role: "user", content: "Hello" }] }),
    });
    const response = await onRequest({
      request,
      env: {
        CF_PAGES_BRANCH: "main",
        DATABASE_CONNECTION_KEY: "test-only-key-not-a-secret",
        ...providerKeys,
      },
      next: async () => assert.fail("API should proxy"),
    });
    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/ai-chat");
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-provider-key"), providerKeys.BAZAARLINK_API_KEY);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-gemini-key"), providerKeys.GEMINI_API_KEY);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-groq-key"), providerKeys.GROQ_API_KEY);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-openrouter-key"), providerKeys.OPENROUTER_API_KEY);
    assert.equal(response.status, 200);
    const responseText = await response.text();
    for (const providerKey of Object.values(providerKeys)) assert.doesNotMatch(responseText, new RegExp(providerKey));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("production Pages proxy preserves a local AI rate-limit response and Retry-After", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: "Temporary AI Chat's message limit has been reached. Please wait for the retry timer.", code: "APP_RATE_LIMIT" }), {
    status: 429,
    headers: { "content-type": "application/json", "retry-after": "23" },
  });
  try {
    const request = new Request("https://nishproductions.pages.dev/api/ai-chat", {
      method: "POST",
      headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Hello" }] }),
    });
    const response = await onRequest({
      request,
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: "test-only-key-not-a-secret" },
      next: async () => assert.fail("API should proxy"),
    });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "23");
    assert.deepEqual(await response.json(), { error: "Temporary AI Chat's message limit has been reached. Please wait for the retry timer.", code: "APP_RATE_LIMIT" });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("production Pages removes a browser-supplied AI key when no Pages secret is configured", async () => {
  let upstreamRequest;
  globalThis.fetch = async request => {
    upstreamRequest = request;
    return new Response("{}", { status: 200 });
  };
  try {
    const request = new Request("https://nishproductions.pages.dev/api/ai-chat", {
      method: "POST",
      headers: {
        origin: "https://nishproductions.pages.dev",
        "x-ncp-ai-provider-key": "browser-controlled-value",
        "x-ncp-ai-gemini-key": "browser-controlled-gemini-key",
        "x-ncp-ai-groq-key": "browser-controlled-groq-key",
        "x-ncp-ai-openrouter-key": "browser-controlled-openrouter-key",
      },
      body: "{}",
    });
    const response = await onRequest({
      request,
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: "test-only-key-not-a-secret" },
      next: async () => assert.fail("API should proxy"),
    });
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-provider-key"), null);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-gemini-key"), null);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-groq-key"), null);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-openrouter-key"), null);
    assert.doesNotMatch(await response.text(), /browser-controlled/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("production Pages proxy rejects a cross-origin API request before forwarding", async () => {
  let forwarded = false;
  globalThis.fetch = async () => { forwarded = true; throw new Error("must not forward"); };
  try {
    const request = new Request("https://nishproductions.pages.dev/api/auth", {
      method: "POST",
      headers: {
        host: "nishproductions.pages.dev",
        origin: "https://attacker.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({ mode: "login" }),
    });
    const response = await onRequest({ request, env: { CF_PAGES_BRANCH: "main" }, next: async () => assert.fail("API should not reach Pages handler") });
    assert.equal(response.status, 403);
    assert.equal(forwarded, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("preview and non-API requests keep their normal Pages handling", async () => {
  let forwarded = false;
  globalThis.fetch = async () => { forwarded = true; throw new Error("must not forward"); };
  try {
    const previewRequest = new Request("https://preview.nishproductions.pages.dev/api/auth", { method: "POST" });
    const previewResponse = await onRequest({
      request: previewRequest,
      env: { CF_PAGES_BRANCH: "arena/preview" },
      next: async () => new Response("preview handler"),
    });
    assert.equal(await previewResponse.text(), "preview handler");

    const assetRequest = new Request("https://nishproductions.pages.dev/login");
    const assetResponse = await onRequest({
      request: assetRequest,
      env: { CF_PAGES_BRANCH: "main" },
      next: async () => new Response("cloudflare page"),
    });
    assert.equal(await assetResponse.text(), "cloudflare page");
    assert.equal(assetResponse.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(forwarded, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("production Pages proxy fails closed when its shared key is missing", async () => {
  let forwarded = false;
  globalThis.fetch = async () => { forwarded = true; throw new Error("must not forward"); };
  try {
    const request = new Request("https://nishproductions.pages.dev/api/auth", {
      method: "POST",
      headers: {
        host: "nishproductions.pages.dev",
        origin: "https://nishproductions.pages.dev",
      },
      body: "{}",
    });
    const response = await onRequest({ request, env: { CF_PAGES_BRANCH: "main" }, next: async () => assert.fail("API should proxy") });
    assert.equal(response.status, 503);
    assert.equal(forwarded, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("an upstream failure returns a secret-free 503", async () => {
  globalThis.fetch = async () => { throw new Error("upstream failed after request auth cookie=password-secret provider-key=fake-test-provider-key"); };
  const originalError = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args);
  try {
    const request = new Request("https://nishproductions.pages.dev/api/ai-chat", {
      method: "POST",
      headers: {
        host: "nishproductions.pages.dev",
        origin: "https://nishproductions.pages.dev",
      },
      body: "{}",
    });
    const response = await onRequest({
      request,
      env: {
        CF_PAGES_BRANCH: "main",
        DATABASE_CONNECTION_KEY: "test-only-key-not-a-secret",
        BAZAARLINK_API_KEY: "fake-test-provider-key",
        GEMINI_API_KEY: "fake-test-gemini-key",
        GROQ_API_KEY: "fake-test-groq-key",
        OPENROUTER_API_KEY: "fake-test-openrouter-key",
      },
      next: async () => assert.fail("API should proxy"),
    });
    assert.equal(response.status, 503);
    assert.doesNotMatch(JSON.stringify(logs), /password-secret|test-only-key-not-a-secret/);
    assert.doesNotMatch(await response.text(), /test-only-key-not-a-secret|fake-test-provider-key/);
    assert.match(JSON.stringify(logs), /Error/);
  } finally {
    console.error = originalError;
    globalThis.fetch = realFetch;
  }
});
