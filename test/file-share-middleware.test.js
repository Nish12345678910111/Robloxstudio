import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/_middleware.js";
import { FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES } from "../functions/_lib/file-limits.js";

const UPLOAD_ID = "f9ca6b40-a761-4cce-9a94-0d4b2e7c6fc4";
const RELAY_KEY = "middleware-file-share-key-that-is-more-than-32-bytes";

function uploadRequest(bytes) {
  return new Request(`https://nish.example/api/file-share/uploads/${UPLOAD_ID}/chunks/0`, {
    method: "PUT",
    headers: {
      origin: "https://nish.example",
      "content-type": "application/octet-stream",
    },
    body: new Uint8Array(bytes),
  });
}

test("production Pages proxy relays raw 3 MiB File Share chunks to Vercel", async () => {
  const originalFetch = globalThis.fetch;
  let forwarded;
  let forwardedBytes;
  try {
    globalThis.fetch = async request => {
      forwarded = request;
      forwardedBytes = await request.arrayBuffer();
      return Response.json({ ok: true, relayed: true });
    };
    const response = await onRequest({
      request: uploadRequest(FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 200);
    assert.equal(forwarded.method, "PUT");
    assert.match(forwarded.url, /^https:\/\/nishcloudphone\.vercel\.app\/api\/file-share\/uploads\//);
    assert.equal(forwarded.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(forwarded.headers.get("x-database-connection-key"), RELAY_KEY);
    assert.equal(forwarded.headers.get("content-type"), "application/octet-stream");
    assert.equal(forwardedBytes.byteLength, FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES);
  } finally { globalThis.fetch = originalFetch; }
});

test("production Pages proxy rejects File Share chunks above the 3 MiB Vercel-safe size", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  try {
    globalThis.fetch = async () => { called = true; return Response.json({ ok: true }); };
    const response = await onRequest({
      request: uploadRequest(FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES + 1),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 413);
    assert.equal(called, false);
    const body = await response.json();
    assert.match(body.error, /3 MiB/);
  } finally { globalThis.fetch = originalFetch; }
});

test("non-production Pages builds fail closed and never execute File Share handlers", async () => {
  let nextCalled = false;
  const response = await onRequest({
    request: new Request("https://preview.example/api/file-share/uploads", {
      method: "POST",
      headers: { origin: "https://preview.example", "content-type": "application/json" },
      body: JSON.stringify({ provider: "buzzheavier", filename: "a.txt", size: 1 }),
    }),
    env: { CF_PAGES_BRANCH: "arena-preview", FILE_SHARE_API_KEYS: "buzzheavier=must-not-be-read-here" },
    next: async () => { nextCalled = true; return new Response("unexpected Pages handler"); },
  });
  assert.equal(response.status, 503);
  assert.equal(nextCalled, false);
  assert.match((await response.json()).error, /production backend/);
});
