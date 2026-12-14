import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/_middleware.js";

const realFetch = globalThis.fetch;

test("production API requests proxy to Vercel with trusted auth and sanitized forwarding headers", async () => {
  let upstreamRequest;
  let pagesHandlerCalls = 0;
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
        "content-length": "999",
        connection: "keep-alive",
        cookie: "ncp_session=existing",
        "cf-connecting-ip": "203.0.113.5",
        "cf-ray": "private-ray-id",
        "cf-visitor": "private-cloudflare-metadata",
        "x-forwarded-host": "browser-spoofed.example",
        "x-real-ip": "192.0.2.99",
        "x-ncp-api-proxy": "browser-spoofed-marker",
        "x-ncp-client-ip": "198.51.100.200",
        "x-database-connection-key": "browser-spoofed-key",
        "x-ncp-ai-groq-key": "browser-spoofed-provider-key",
      },
      body: JSON.stringify({ mode: "login", username: "sample", password: "not-a-real-password" }),
    });

    const response = await onRequest({
      request,
      env: {
        CF_PAGES_BRANCH: "main",
        DATABASE_CONNECTION_KEY: "pages-to-vercel-test-key",
        GROQ_API_KEY: "pages-provider-secret",
      },
      next: async () => {
        pagesHandlerCalls += 1;
        return new Response("Pages handler should not handle production APIs.");
      },
    });

    assert.equal(pagesHandlerCalls, 0);
    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/auth?source=pages");
    assert.equal(upstreamRequest.method, "POST");
    assert.equal(upstreamRequest.headers.get("origin"), "https://nishcloudphone.vercel.app");
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), "pages-to-vercel-test-key");
    assert.equal(upstreamRequest.headers.get("x-forwarded-for"), "203.0.113.5");
    assert.equal(upstreamRequest.headers.get("x-ncp-client-ip"), "203.0.113.5", "the trusted relay replaces client-supplied identity headers with Cloudflare's connecting IP");
    assert.equal(upstreamRequest.headers.get("cookie"), "ncp_session=existing");
    assert.equal(upstreamRequest.headers.get("host"), null);
    assert.equal(upstreamRequest.headers.get("content-length"), null);
    assert.equal(upstreamRequest.headers.get("connection"), null);
    assert.equal(upstreamRequest.headers.get("cf-ray"), null);
    assert.equal(upstreamRequest.headers.get("cf-visitor"), null);
    assert.equal(upstreamRequest.headers.get("cf-connecting-ip"), null);
    assert.equal(upstreamRequest.headers.get("x-forwarded-host"), null);
    assert.equal(upstreamRequest.headers.get("x-real-ip"), null);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-groq-key"), null, "browser-supplied provider keys never reach Vercel");
    assert.deepEqual(await upstreamRequest.json(), { mode: "login", username: "sample", password: "not-a-real-password" });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(response.headers.getSetCookie(), [
      "ncp_session=first; HttpOnly; Secure; Path=/",
      "ncp_csrf=second; Secure; Path=/",
    ]);
    assert.deepEqual(await response.json(), { ok: true });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the trusted Vercel AI route uses Vercel-side providers, never Pages-side provider keys", async () => {
  let upstreamRequest;
  globalThis.fetch = async request => {
    upstreamRequest = request;
    return new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  };
  try {
    const request = new Request("https://nishproductions.pages.dev/api/ai-chat", {
      method: "POST",
      headers: {
        origin: "https://nishproductions.pages.dev",
        "content-type": "application/json",
        cookie: "ncp_session=session-cookie-from-browser",
        "cf-connecting-ip": "203.0.113.6",
        "x-ncp-ai-groq-key": "browser-secret",
        "x-ncp-ai-openai-key": "also-browser-secret",
        "x-ncp-tempaichat-proxy": "bearer-api",
      },
      body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
    });
    const response = await onRequest({
      request,
      env: {
        CF_PAGES_BRANCH: "main",
        DATABASE_CONNECTION_KEY: "trusted-ai-route-key",
        GROQ_API_KEY: "configured-groq-secret",
        OPENAI_API_KEY: "configured-openai-secret",
        GEMINI_API_KEY: "",
      },
      next: async () => new Response("unexpected Pages route"),
    });

    assert.equal(response.status, 200);
    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/ai-chat");
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-groq-key"), null, "configured Pages provider keys are not forwarded to Vercel");
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-openai-key"), null, "all provider selection happens from Vercel environment variables");
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-gemini-key"), null);
    assert.equal(upstreamRequest.headers.get("x-ncp-ai-provider-key"), null);
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("cookie"), "ncp_session=session-cookie-from-browser", "the browser session is forwarded for Vercel to validate");
    assert.equal(upstreamRequest.headers.get("x-ncp-tempaichat-proxy"), null, "session-authenticated UI traffic never uses the service-token marker");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), "trusted-ai-route-key");
    assert.equal(upstreamRequest.headers.get("cf-connecting-ip"), null);
    assert.equal(upstreamRequest.headers.get("x-forwarded-for"), "203.0.113.6");
    assert.equal(upstreamRequest.headers.get("x-ncp-client-ip"), "203.0.113.6");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("cross-origin and failed production API relays fail safely", async () => {
  let outboundFetches = 0;
  globalThis.fetch = async () => {
    outboundFetches += 1;
    throw new Error("private upstream diagnostic");
  };
  try {
    const blocked = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/auth", {
        method: "POST",
        headers: { origin: "https://attacker.example", "content-type": "application/json" },
        body: "{}",
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: "shared-key" },
      next: async () => new Response("not reached"),
    });
    assert.equal(blocked.status, 403);
    assert.equal(await blocked.json().then(body => body.error), "Request blocked.");

    const failed = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/auth", { method: "POST", body: "{}" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: "shared-key" },
      next: async () => new Response("not reached"),
    });
    assert.equal(failed.status, 503);
    const failedBody = await failed.text();
    assert.match(failedBody, /temporarily unavailable/i);
    assert.doesNotMatch(failedBody, /private upstream diagnostic/);
    assert.equal(outboundFetches, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("preview and non-API requests continue through the Pages pipeline without proxying", async () => {
  let outboundFetches = 0;
  globalThis.fetch = async () => {
    outboundFetches += 1;
    throw new Error("unexpected network request");
  };
  try {
    const cases = [
      { request: new Request("https://preview.nishproductions.pages.dev/api/auth", { method: "POST" }), branch: "arena/preview", body: "preview handler" },
      { request: new Request("https://nishproductions.pages.dev/login"), branch: "main", body: "cloudflare page" },
    ];
    for (const item of cases) {
      const response = await onRequest({
        request: item.request,
        env: { CF_PAGES_BRANCH: item.branch, DATABASE_CONNECTION_KEY: "shared-key" },
        next: async () => new Response(item.body),
      });
      assert.equal(await response.text(), item.body);
      assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");
    }
    assert.equal(outboundFetches, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});
