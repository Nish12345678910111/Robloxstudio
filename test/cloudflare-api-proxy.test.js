import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/_middleware.js";

const realFetch = globalThis.fetch;

test("production API requests stay in Pages handlers without an upstream proxy", async () => {
  let outboundFetches = 0;
  let pagesHandlerCalls = 0;
  globalThis.fetch = async () => {
    outboundFetches += 1;
    throw new Error("Cloudflare middleware must not make an upstream request");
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
      },
      body: JSON.stringify({ mode: "login", username: "sample", password: "not-a-real-password" }),
    });

    const response = await onRequest({
      request,
      env: {
        CF_PAGES_BRANCH: "main",
        DATABASE_CONNECTION_KEY: "must-not-be-forwarded",
        GROQ_API_KEY: "pages-provider-secret",
      },
      next: async () => {
        pagesHandlerCalls += 1;
        const headers = new Headers({ "content-type": "application/json" });
        headers.append("set-cookie", "ncp_session=first; HttpOnly; Secure; Path=/");
        headers.append("set-cookie", "ncp_csrf=second; Secure; Path=/");
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
      },
    });

    assert.equal(pagesHandlerCalls, 1);
    assert.equal(outboundFetches, 0);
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

test("production API errors retain their response and receive Cloudflare security headers", async () => {
  let outboundFetches = 0;
  globalThis.fetch = async () => {
    outboundFetches += 1;
    throw new Error("unexpected network request");
  };
  try {
    const request = new Request("https://nishproductions.pages.dev/api/ai-chat", { method: "POST" });
    const response = await onRequest({
      request,
      env: { CF_PAGES_BRANCH: "main", GROQ_API_KEY: "server-secret" },
      next: async () => new Response(JSON.stringify({ error: "AI_NOT_CONFIGURED" }), {
        status: 503,
        headers: { "content-type": "application/json", "retry-after": "12" },
      }),
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("retry-after"), "12");
    assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.deepEqual(await response.json(), { error: "AI_NOT_CONFIGURED" });
    assert.equal(outboundFetches, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("preview and non-API requests also continue through the Pages pipeline", async () => {
  let outboundFetches = 0;
  globalThis.fetch = async () => {
    outboundFetches += 1;
    throw new Error("unexpected network request");
  };
  try {
    const cases = [
      { request: new Request("https://preview.nishproductions.pages.dev/api/auth", { method: "POST" }), body: "preview handler" },
      { request: new Request("https://nishproductions.pages.dev/login"), body: "cloudflare page" },
    ];
    for (const item of cases) {
      const response = await onRequest({
        request: item.request,
        env: { CF_PAGES_BRANCH: "arena/preview" },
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
