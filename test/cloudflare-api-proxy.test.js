import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/_middleware.js";
import { verifySignedClientIp } from "../functions/_lib/http.js";

const proxyKey = value => String(value).padEnd(64, "p");

const realFetch = globalThis.fetch;

test("owner-scoped generated PDF downloads proxy to Vercel with the browser session and binary response intact", async () => {
  let upstreamRequest;
  const pdfBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10, 37, 37, 69, 79, 70]);
  globalThis.fetch = async request => {
    upstreamRequest = request;
    return new Response(pdfBytes, { status: 200, headers: {
      "content-type": "application/pdf",
      "content-disposition": 'attachment; filename="trees.pdf"',
      "content-length": String(pdfBytes.byteLength),
      "cache-control": "private, no-store, max-age=0",
      "x-artifact-sha256": "a".repeat(64),
      "x-pdf-page-count": "5",
    } });
  };
  try {
    const id = "44444444-4444-4444-8444-444444444444";
    const response = await onRequest({
      request: new Request(`https://nishproductions.pages.dev/api/ai-artifacts/${id}`, {
        headers: {
          origin: "https://nishproductions.pages.dev",
          cookie: "ncp_session=owner-session-cookie",
          "sec-fetch-site": "same-origin",
          accept: "application/pdf",
        },
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("artifact-proxy-key") },
      next: async () => new Response("unexpected Pages route"),
    });
    assert.equal(response.status, 200);
    assert.equal(upstreamRequest.url, `https://nishcloudphone.vercel.app/api/ai-artifacts/${id}`);
    assert.equal(upstreamRequest.method, "GET");
    assert.equal(upstreamRequest.headers.get("cookie"), "ncp_session=owner-session-cookie");
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), proxyKey("artifact-proxy-key"));
    assert.equal(upstreamRequest.headers.get("origin"), "https://nishcloudphone.vercel.app");
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.equal(response.headers.get("x-artifact-sha256"), "a".repeat(64));
    assert.equal(response.headers.get("x-pdf-page-count"), "5");
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), pdfBytes);
  } finally {
    globalThis.fetch = realFetch;
  }
});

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
        DATABASE_CONNECTION_KEY: proxyKey("pages-to-vercel-test-key"),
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
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), proxyKey("pages-to-vercel-test-key"));
    assert.equal(upstreamRequest.headers.get("x-forwarded-for"), null, "unsigned forwarding headers are never sent to Vercel");
    assert.equal(upstreamRequest.headers.get("x-ncp-client-ip"), "203.0.113.5", "the trusted relay replaces client-supplied identity headers with Cloudflare's connecting IP");
    assert.ok(upstreamRequest.headers.get("x-ncp-client-ip-timestamp"));
    assert.ok(upstreamRequest.headers.get("x-ncp-client-ip-signature"));
    assert.equal(verifySignedClientIp(upstreamRequest, { DATABASE_CONNECTION_KEY: proxyKey("pages-to-vercel-test-key") }), "203.0.113.5");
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

test("Vercel OAuth callbacks return through the public Pages origin with the signed-in browser cookie", async () => {
  let upstreamRequest;
  globalThis.fetch = async request => {
    upstreamRequest = request;
    return new Response(null, { status: 303, headers: {
      location: "https://nishproductions.pages.dev/nishaichat?vercel=connected",
      "set-cookie": "vercel_connect_state=; Path=/api/vercel/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
    } });
  };
  try {
    const response = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/vercel/callback?code=one-time-code&next=https%3A%2F%2Fvercel.com%2Fintegrations%2Fnish-ai-chat%2Fsetup", {
        headers: {
          cookie: "ncp_session=signed-in-user; vercel_connect_state=opaque-state",
          origin: "https://vercel.com",
          "x-ncp-public-origin": "https://attacker.example",
        },
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("pages-to-vercel-oauth-key") },
      next: async () => new Response("unexpected Pages route", { status: 404 }),
    });
    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/vercel/callback?code=one-time-code&next=https%3A%2F%2Fvercel.com%2Fintegrations%2Fnish-ai-chat%2Fsetup");
    assert.equal(upstreamRequest.headers.get("cookie"), "ncp_session=signed-in-user; vercel_connect_state=opaque-state");
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), proxyKey("pages-to-vercel-oauth-key"));
    assert.equal(upstreamRequest.headers.get("x-ncp-public-origin"), "https://nishproductions.pages.dev", "the trusted proxy replaces browser-supplied origin metadata");
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "https://nishproductions.pages.dev/nishaichat?vercel=connected");
    assert.match(response.headers.get("set-cookie"), /vercel_connect_state=;/);
  } finally { globalThis.fetch = realFetch; }
});

test("read-only presence snapshots proxy to Vercel without forwarding client identity headers", async () => {
  let upstreamRequest;
  const snapshot = { totalVisits: 71, liveNow: 3, observedAt: "2026-12-12T12:00:00.000Z" };
  globalThis.fetch = async request => {
    upstreamRequest = request;
    return new Response(JSON.stringify(snapshot), {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  };

  try {
    const response = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/presence/snapshot", {
        headers: {
          "cf-connecting-ip": "203.0.113.51",
          "x-forwarded-for": "198.51.100.8",
          "x-ncp-client-ip": "192.0.2.77",
          cookie: "ncp_session=unneeded-for-aggregate",
        },
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("read-only-presence-key") },
      next: async () => new Response("unexpected Pages route", { status: 404 }),
    });

    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/presence/snapshot");
    assert.equal(upstreamRequest.method, "GET");
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), proxyKey("read-only-presence-key"));
    for (const header of [
      "cf-connecting-ip", "x-forwarded-for", "x-ncp-client-ip",
      "x-ncp-client-ip-timestamp", "x-ncp-client-ip-signature", "cookie",
    ]) assert.equal(upstreamRequest.headers.get(header), null, `${header} is unnecessary for a read-only aggregate`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), snapshot);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Vercel homepage telemetry proxy forwards only the read-only aggregate credential", async () => {
  let upstreamRequest;
  const snapshot = { totalVisits: 71, liveNow: 3, observedAt: "2026-12-12T12:00:00.000Z" };
  globalThis.fetch = async request => {
    upstreamRequest = request;
    return new Response(JSON.stringify(snapshot), {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "public, max-age=0, s-maxage=10" },
    });
  };
  try {
    const response = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/public-presence-snapshot", {
        headers: {
          "cf-connecting-ip": "203.0.113.51",
          "x-forwarded-for": "198.51.100.8",
          "x-ncp-client-ip": "192.0.2.77",
          cookie: "ncp_session=unneeded-for-aggregate",
        },
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("public-presence-key") },
      next: async () => new Response("unexpected Pages route", { status: 404 }),
    });

    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/public-presence-snapshot");
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), proxyKey("public-presence-key"));
    for (const header of ["cf-connecting-ip", "x-forwarded-for", "x-ncp-client-ip", "x-ncp-client-ip-timestamp", "x-ncp-client-ip-signature", "cookie"]) {
      assert.equal(upstreamRequest.headers.get(header), null, `${header} is unnecessary for an aggregate read`);
    }
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), snapshot);
  } finally { globalThis.fetch = realFetch; }
});

test("public service-status requests proxy as read-only aggregates without forwarding client identity", async () => {
  let upstreamRequest;
  const status = {
    ok: true,
    checkedAt: "2026-12-12T12:00:00.000Z",
    status: "issues",
    activeCount: 1,
    services: [{ id: "file_vault", status: "unavailable" }],
    issues: [],
  };
  globalThis.fetch = async request => {
    upstreamRequest = request;
    return new Response(JSON.stringify(status), {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  };
  try {
    const response = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/public-service-status", {
        headers: {
          "cf-connecting-ip": "203.0.113.51",
          "x-forwarded-for": "198.51.100.8",
          "x-ncp-client-ip": "192.0.2.77",
          cookie: "ncp_session=not-needed-for-status",
        },
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("public-status-key") },
      next: async () => new Response("unexpected Pages route", { status: 404 }),
    });

    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/public-service-status");
    assert.equal(upstreamRequest.method, "GET");
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), proxyKey("public-status-key"));
    for (const header of [
      "cf-connecting-ip", "x-forwarded-for", "x-ncp-client-ip",
      "x-ncp-client-ip-timestamp", "x-ncp-client-ip-signature", "cookie",
    ]) assert.equal(upstreamRequest.headers.get(header), null, `${header} is unnecessary for public status`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), status);
  } finally { globalThis.fetch = realFetch; }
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
        DATABASE_CONNECTION_KEY: proxyKey("trusted-ai-route-key"),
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
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), proxyKey("trusted-ai-route-key"));
    assert.equal(upstreamRequest.headers.get("cf-connecting-ip"), null);
    assert.equal(upstreamRequest.headers.get("x-forwarded-for"), null);
    assert.equal(upstreamRequest.headers.get("x-ncp-client-ip"), "203.0.113.6");
    assert.equal(verifySignedClientIp(upstreamRequest, { DATABASE_CONNECTION_KEY: proxyKey("trusted-ai-route-key") }), "203.0.113.6");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("retired account-wide file endpoints return 404 without proxying uploads", async () => {
  let outboundFetches = 0;
  globalThis.fetch = async () => { outboundFetches++; return new Response("unexpected upstream", { status: 200 }); };
  try {
    for (const [path, method, body] of [
      ["/api/files", "POST", new Uint8Array([1, 2, 3])],
      ["/api/files/retired-id", "GET", undefined],
    ]) {
      const response = await onRequest({
        request: new Request(`https://nishproductions.pages.dev${path}`, {
          method,
          headers: { origin: "https://nishproductions.pages.dev" },
          ...(body ? { body } : {}),
        }),
        env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("retired-file-proxy-key") },
        next: async () => new Response("unexpected Pages route"),
      });
      assert.equal(response.status, 404);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
    assert.equal(outboundFetches, 0, "retired uploads are rejected before body forwarding");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the production Pages proxy bounds the transient multipart file-extraction path", async () => {
  let upstreamRequest;
  let outboundFetches = 0;
  globalThis.fetch = async request => {
    outboundFetches++;
    upstreamRequest = request;
    return new Response(JSON.stringify({ ok: true, storedInDatabase: false }), { headers: { "content-type": "application/json" } });
  };
  try {
    const form = new FormData();
    form.set("file", new File(["temporary text"], "notes.txt", { type: "text/plain" }));
    const response = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/file-extract", {
        method: "POST",
        headers: { origin: "https://nishproductions.pages.dev" },
        body: form,
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("extract-proxy-test-key") },
      next: async () => new Response("unexpected Pages route"),
    });
    assert.equal(response.status, 200);
    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/file-extract");
    assert.match(upstreamRequest.headers.get("content-type"), /^multipart\/form-data; boundary=/);
    assert.equal((await upstreamRequest.formData()).get("file").name, "notes.txt");

    const oversized = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/file-extract", {
        method: "POST",
        headers: { origin: "https://nishproductions.pages.dev", "content-type": "multipart/form-data; boundary=unused" },
        body: new Uint8Array(4 * 1024 * 1024 + 64 * 1024 + 1),
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("extract-proxy-test-key") },
      next: async () => new Response("unexpected Pages route"),
    });
    assert.equal(oversized.status, 413);
    assert.equal(outboundFetches, 1, "oversized extraction input never reaches the unmounted Vercel catch-all route");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the production Pages proxy preserves bounded 3 MiB numbered-database chunks and keeps direct uploads capped at 4 MiB", async () => {
  let upstreamRequest;
  let outboundFetches = 0;
  globalThis.fetch = async request => {
    outboundFetches++;
    upstreamRequest = request;
    return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
  };
  try {
    const uploadId = "a44a2a26-12d3-4a4c-9e3b-4e47c12f749a";
    const chunk = new Uint8Array(3 * 1024 * 1024).fill(0x5a);
    const forwarded = await onRequest({
      request: new Request(`https://nishproductions.pages.dev/api/ai-database/files/uploads/${uploadId}?database=AI_Database_1`, {
        method: "PUT",
        headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/octet-stream", "content-range": `bytes 0-${chunk.byteLength - 1}/${chunk.byteLength}` },
        body: chunk,
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("chunk-proxy-test-key") },
      next: async () => new Response("unexpected Pages route"),
    });
    assert.equal(forwarded.status, 200);
    assert.equal(outboundFetches, 1);
    assert.equal(upstreamRequest.method, "PUT");
    assert.equal(upstreamRequest.headers.get("content-range"), `bytes 0-${chunk.byteLength - 1}/${chunk.byteLength}`);
    assert.equal((await upstreamRequest.arrayBuffer()).byteLength, 3 * 1024 * 1024);

    const oversizedChunk = await onRequest({
      request: new Request(`https://nishproductions.pages.dev/api/ai-database/files/uploads/${uploadId}?database=AI_Database_1`, {
        method: "PUT",
        headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/octet-stream", "content-range": `bytes 0-${3 * 1024 * 1024}/${3 * 1024 * 1024 + 1}` },
        body: new Uint8Array(3 * 1024 * 1024 + 1),
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("chunk-proxy-test-key") },
      next: async () => new Response("unexpected Pages route"),
    });
    assert.equal(oversizedChunk.status, 413);
    assert.equal(outboundFetches, 1, "oversized chunks are rejected before proxying");

    const oversizedSessionRequest = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/ai-database/files/uploads", {
        method: "POST",
        headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" },
        body: new Uint8Array(8 * 1024 + 1),
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("chunk-proxy-test-key") },
      next: async () => new Response("unexpected Pages route"),
    });
    assert.equal(oversizedSessionRequest.status, 413);
    assert.equal(outboundFetches, 1, "oversized upload metadata is bounded too");

    const oversizedDirect = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/ai-database/files", {
        method: "POST",
        headers: { origin: "https://nishproductions.pages.dev", "content-type": "multipart/form-data; boundary=unused" },
        body: new Uint8Array(4 * 1024 * 1024 + 64 * 1024 + 1),
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("chunk-proxy-test-key") },
      next: async () => new Response("unexpected Pages route"),
    });
    assert.equal(oversizedDirect.status, 413, "the 16 MiB file maximum does not raise the direct-request body limit");
    assert.equal(outboundFetches, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the production Pages proxy bounds account-memory writes before forwarding", async () => {
  let outboundFetches = 0;
  let upstreamRequest;
  globalThis.fetch = async request => {
    outboundFetches++;
    upstreamRequest = request;
    return new Response(JSON.stringify({ ok: true }));
  };
  try {
    const tooLarge = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/ai-memory", {
        method: "POST",
        headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" },
        body: new Uint8Array(16_385),
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("memory-proxy-test-key") },
      next: async () => new Response("unexpected Pages route"),
    });
    assert.equal(tooLarge.status, 413);
    assert.equal(outboundFetches, 0, "oversized notes are rejected before buffering to Vercel");

    const payload = JSON.stringify({ note: "Call me Nisha" });
    const forwarded = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/ai-memory", {
        method: "POST",
        headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" },
        body: payload,
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("memory-proxy-test-key") },
      next: async () => new Response("unexpected Pages route"),
    });
    assert.equal(forwarded.status, 200);
    assert.equal(outboundFetches, 1);
    assert.equal(await upstreamRequest.text(), payload);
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
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("shared-key") },
      next: async () => new Response("not reached"),
    });
    assert.equal(blocked.status, 403);
    assert.equal(await blocked.json().then(body => body.error), "Request blocked.");

    const missingOrigin = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/auth", { method: "POST", body: "{}" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("shared-key") },
      next: async () => new Response("not reached"),
    });
    assert.equal(missingOrigin.status, 403);
    assert.equal(await missingOrigin.json().then(body => body.error), "Request blocked.");

    const failed = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/auth", {
        method: "POST",
        headers: { origin: "https://nishproductions.pages.dev" },
        body: "{}",
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("shared-key") },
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
        env: { CF_PAGES_BRANCH: item.branch, DATABASE_CONNECTION_KEY: proxyKey("shared-key") },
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

test("production Pages proxy preserves bounded vision requests and rejects oversized image JSON", async () => {
  let outboundFetches = 0;
  let upstreamRequest;
  globalThis.fetch = async request => {
    outboundFetches++;
    upstreamRequest = request;
    return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
  };
  try {
    const validBody = JSON.stringify({ imageBase64: "A".repeat(1_000), mediaType: "image/png" });
    const response = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/vision", {
        method: "POST",
        headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" },
        body: validBody,
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("vision-proxy-test-key") },
      next: async () => new Response("Pages handler should not handle the production API."),
    });
    assert.equal(response.status, 200);
    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/vision");
    assert.equal(await upstreamRequest.text(), validBody);
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");

    const tooLargeBody = JSON.stringify({ imageBase64: "A".repeat(7 * 1024 * 1024), mediaType: "image/png" });
    const oversized = await onRequest({
      request: new Request("https://nishproductions.pages.dev/api/vision", {
        method: "POST",
        headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" },
        body: tooLargeBody,
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey("vision-proxy-test-key") },
      next: async () => new Response("not reached"),
    });
    assert.equal(oversized.status, 413);
    assert.match(await oversized.text(), /Vision JSON requests are limited to 4\.29 MiB/);
    assert.equal(outboundFetches, 1, "oversized requests are rejected before forwarding to Vercel");
  } finally {
    globalThis.fetch = realFetch;
  }
});
