import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/_middleware.js";
import { FILE_SHARE_UPLOAD_CHUNK_BYTES, FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES } from "../functions/_lib/file-limits.js";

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

function fileDownloadRequest(path, headers = {}) {
  return new Request(`https://nish.example${path}`, {
    method: "GET",
    headers: { origin: "https://nish.example", ...headers },
  });
}

function backendDownloadChunk(index, bytes, totalSize, chunkCount, {
  disposition = 'attachment; filename="report.bin"',
  contentType = "application/octet-stream",
} = {}) {
  return new Response(bytes, {
    status: 200,
    headers: {
      "content-type": contentType,
      "content-disposition": disposition,
      "content-length": String(bytes.byteLength),
      "x-nish-file-share-chunk-index": String(index),
      "x-nish-file-share-chunk-count": String(chunkCount),
      "x-nish-file-share-total-size": String(totalSize),
    },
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

test("production Pages assembles owner downloads from Vercel-safe chunks and returns only a Cloudflare-origin response", async () => {
  const originalFetch = globalThis.fetch;
  const firstBytes = new Uint8Array(FILE_SHARE_UPLOAD_CHUNK_BYTES).fill(0x31);
  const lastBytes = new TextEncoder().encode("done");
  const totalSize = firstBytes.byteLength + lastBytes.byteLength;
  const forwarded = [];
  try {
    globalThis.fetch = async request => {
      const url = new URL(request.url);
      const chunkIndex = Number(url.searchParams.get("chunk"));
      forwarded.push(request);
      assert.equal(url.origin, "https://nishcloudphone.vercel.app");
      assert.equal(url.pathname, `/api/file-share/files/${UPLOAD_ID}/download`);
      assert.equal(url.searchParams.get("inline"), "1");
      assert.equal(request.headers.get("cookie"), "ncp_session=owner-session");
      assert.equal(request.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
      assert.equal(request.headers.get("x-database-connection-key"), RELAY_KEY);
      assert.equal(request.headers.get("origin"), "https://nishcloudphone.vercel.app");
      assert.equal(request.headers.get("range"), null);
      assert.equal(request.redirect, "manual");
      return backendDownloadChunk(chunkIndex, chunkIndex === 0 ? firstBytes : lastBytes, totalSize, 2, {
        disposition: 'inline; filename="report.bin"',
      });
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download?inline=1`, {
        cookie: "ncp_session=owner-session",
        range: "bytes=0-4",
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), String(totalSize));
    assert.match(response.headers.get("content-disposition"), /^inline;/);
    assert.match(response.headers.get("content-security-policy"), /sandbox/);
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("x-nish-file-share-chunk-count"), null);
    assert.equal(response.headers.get("x-vercel-id"), null);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(bytes.byteLength, totalSize);
    assert.deepEqual(bytes.slice(0, 4), firstBytes.slice(0, 4));
    assert.deepEqual(bytes.slice(-lastBytes.byteLength), lastBytes);
    assert.equal(forwarded.length, 2);
    assert.deepEqual(forwarded.map(request => new URL(request.url).searchParams.get("chunk")), ["0", "1"]);
  } finally { globalThis.fetch = originalFetch; }
});

test("production Pages serves one validated File Share chunk per browser request", async () => {
  const originalFetch = globalThis.fetch;
  const lastBytes = new TextEncoder().encode("last chunk");
  const totalSize = FILE_SHARE_UPLOAD_CHUNK_BYTES + lastBytes.byteLength;
  let calls = 0;
  try {
    globalThis.fetch = async request => {
      calls++;
      const url = new URL(request.url);
      assert.equal(url.origin, "https://nishcloudphone.vercel.app");
      assert.equal(url.searchParams.get("chunk"), "1");
      assert.equal(url.searchParams.get("inline"), "1");
      assert.equal(url.searchParams.has("smallFallback"), false);
      assert.equal(request.headers.get("cookie"), "ncp_session=owner-session");
      return backendDownloadChunk(1, lastBytes, totalSize, 2, { disposition: 'inline; filename="clip.mp4"', contentType: "video/mp4" });
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download?inline=1&chunk=1`, {
        cookie: "ncp_session=owner-session",
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), String(lastBytes.byteLength));
    assert.equal(response.headers.get("x-nish-file-share-chunk-index"), "1");
    assert.equal(response.headers.get("x-nish-file-share-chunk-count"), "2");
    assert.equal(response.headers.get("x-nish-file-share-total-size"), String(totalSize));
    assert.equal(response.headers.get("content-type"), "video/mp4");
    assert.equal(calls, 1, "a browser chunk request performs exactly one bounded Vercel chunk relay");
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), lastBytes);
  } finally { globalThis.fetch = originalFetch; }
});

test("production Pages rejects malformed browser chunk indexes before contacting Vercel", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  try {
    globalThis.fetch = async () => { called = true; return new Response("unexpected"); };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download?chunk=0&chunk=1`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "FILE_SHARE_CHUNK_INVALID");
    assert.equal(called, false);
  } finally { globalThis.fetch = originalFetch; }
});

test("production Pages reports a safe fallback-stage reference when both download paths fail", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async request => {
      calls++;
      if (!new URL(request.url).searchParams.has("chunk")) {
        return new Response("upstream gateway details", { status: 502, headers: { "content-type": "text/html" } });
      }
      return backendDownloadChunk(1, new Uint8Array([0x31]), 1, 1);
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 503);
    const payload = await response.json();
    assert.equal(payload.code, "FILE_SHARE_DOWNLOAD_UNAVAILABLE");
    assert.equal(payload.diagnostic, "SMALL_FALLBACK_UPSTREAM_INVALID");
    assert.equal(payload.upstreamStatus, 502);
    assert.equal(payload.upstreamType, "HTML");
    assert.doesNotMatch(JSON.stringify(payload), /owner-session|nishcloudphone|provider|gateway details/i);
    assert.equal(calls, 3, "the relay makes one bounded whole-file fallback and retries its transient upstream failure once");
  } finally { globalThis.fetch = originalFetch; }
});

test("oversized whole-file fallback does not mask the original chunk failure", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  try {
    globalThis.fetch = async request => {
      const url = new URL(request.url);
      requests.push(url);
      if (url.searchParams.has("chunk")) {
        assert.equal(url.searchParams.get("smallFallback"), null);
        return new Response("FUNCTION_INVOCATION_TIMEOUT", {
          status: 502,
          headers: {
            "content-type": "text/html",
            "x-vercel-error": "FUNCTION_INVOCATION_TIMEOUT",
          },
        });
      }
      assert.equal(url.searchParams.get("smallFallback"), "1");
      return Response.json({
        ok: false,
        error: "The whole-file recovery path is limited to 3 MiB.",
        code: "FILE_SHARE_SMALL_FALLBACK_SIZE_EXCEEDED",
      }, { status: 413 });
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 503);
    const payload = await response.json();
    assert.equal(payload.code, "FILE_SHARE_DOWNLOAD_UNAVAILABLE");
    assert.equal(payload.diagnostic, "UPSTREAM_ERROR_INVALID");
    assert.equal(payload.vercelErrorCode, "FUNCTION_INVOCATION_TIMEOUT");
    assert.doesNotMatch(JSON.stringify(payload), /3 MiB|owner-session|nishcloudphone/i);
    assert.equal(requests.length, 3, "large whole-file streams are rejected while the original chunk error is preserved");
  } finally { globalThis.fetch = originalFetch; }
});

test("small owner downloads fall back to a bounded whole-file response if chunk metadata is rejected", async () => {
  const originalFetch = globalThis.fetch;
  const bytes = new TextEncoder().encode("small image bytes");
  const requests = [];
  try {
    globalThis.fetch = async request => {
      const url = new URL(request.url);
      requests.push(request);
      assert.equal(url.origin, "https://nishcloudphone.vercel.app");
      assert.equal(url.pathname, `/api/file-share/files/${UPLOAD_ID}/download`);
      assert.equal(request.headers.get("cookie"), "ncp_session=owner-session");
      assert.equal(request.headers.get("range"), null);
      assert.equal(url.searchParams.get("smallFallback"), url.searchParams.has("chunk") ? null : "1");
      if (url.searchParams.has("chunk")) {
        assert.equal(url.searchParams.get("chunk"), "0");
        return backendDownloadChunk(1, bytes, bytes.byteLength, 1, {
          disposition: 'inline; filename="image.jpg"',
          contentType: "image/jpeg",
        });
      }
      assert.equal(url.searchParams.get("inline"), "1");
      if (requests.filter(item => !new URL(item.url).searchParams.has("chunk")).length === 1) {
        return new Response("transient gateway response", { status: 502, headers: { "content-type": "text/html" } });
      }
      return new Response(bytes, {
        status: 200,
        headers: {
          "content-type": "image/jpeg",
          "content-disposition": 'inline; filename="image.jpg"',
          "content-length": String(bytes.byteLength),
          "x-vercel-id": "must-not-leak",
        },
      });
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download?inline=1`, {
        cookie: "ncp_session=owner-session",
        range: "bytes=0-4",
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), String(bytes.byteLength));
    assert.equal(response.headers.get("content-type"), "image/jpeg");
    assert.match(response.headers.get("content-disposition"), /^inline;/);
    assert.match(response.headers.get("content-security-policy"), /sandbox/);
    assert.equal(response.headers.get("x-vercel-id"), null);
    assert.equal(requests.length, 3, "the bounded whole-file fallback retries one transient 502 response");
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
  } finally { globalThis.fetch = originalFetch; }
});

test("small-file fallback accepts a streamed response without Content-Length but computes a bounded length", async () => {
  const originalFetch = globalThis.fetch;
  const bytes = new Uint8Array(1_650_000).fill(0x6a);
  let calls = 0;
  try {
    globalThis.fetch = async request => {
      calls++;
      const url = new URL(request.url);
      if (url.searchParams.has("chunk")) return backendDownloadChunk(1, new Uint8Array([0x31]), 1, 1);
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(bytes); controller.close(); },
      }), {
        status: 200,
        headers: {
          "content-type": "video/mp4",
          "content-disposition": 'attachment; filename="clip.mp4"',
        },
      });
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), String(bytes.byteLength));
    assert.equal(response.headers.get("content-type"), "video/mp4");
    assert.equal(calls, 2);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
  } finally { globalThis.fetch = originalFetch; }
});

test("an oversized small-file fallback preserves the earlier chunk failure", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let canceled = false;
  try {
    globalThis.fetch = async request => {
      calls++;
      const url = new URL(request.url);
      if (url.searchParams.has("chunk")) return backendDownloadChunk(1, new Uint8Array([0x31]), 1, 1);
      return new Response(new ReadableStream({ cancel() { canceled = true; } }), {
        status: 200,
        headers: {
          "content-length": String(FILE_SHARE_UPLOAD_CHUNK_BYTES + 1),
          "content-type": "application/octet-stream",
          "content-disposition": 'attachment; filename="large.bin"',
        },
      });
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 503);
    const payload = await response.json();
    assert.equal(payload.diagnostic, "INVALID_CHUNK_METADATA");
    assert.equal(calls, 2);
    assert.equal(canceled, true);
  } finally { globalThis.fetch = originalFetch; }
});

test("small-file fallback enforces the 3 MiB cap on actual bytes when Content-Length is absent", async () => {
  const originalFetch = globalThis.fetch;
  const oversized = new Uint8Array(FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES + 1);
  let calls = 0;
  let canceled = false;
  try {
    globalThis.fetch = async request => {
      calls++;
      const url = new URL(request.url);
      if (url.searchParams.has("chunk")) return backendDownloadChunk(1, new Uint8Array([0x31]), 1, 1);
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(oversized); },
        cancel() { canceled = true; },
      }), {
        status: 200,
        headers: {
          "content-type": "application/octet-stream",
          "content-disposition": 'attachment; filename="large.bin"',
        },
      });
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).diagnostic, "INVALID_CHUNK_METADATA");
    assert.equal(calls, 2);
    assert.equal(canceled, true);
  } finally { globalThis.fetch = originalFetch; }
});

test("public download upstream failures are sanitized and never expose a Vercel URL or partial file", async () => {
  const originalFetch = globalThis.fetch;
  const shareId = "s".repeat(24);
  const forwarded = [];
  try {
    globalThis.fetch = async request => {
      const url = new URL(request.url);
      const chunkIndex = url.searchParams.has("chunk") ? Number(url.searchParams.get("chunk")) : null;
      forwarded.push(request);
      assert.equal(url.origin, "https://nishcloudphone.vercel.app");
      assert.equal(url.pathname, `/api/file-share/shares/${shareId}/download`);
      assert.equal(request.headers.get("cookie"), "__Secure-ncp_file_share_access=valid-share-cookie");
      if (chunkIndex === 0) return backendDownloadChunk(0, new Uint8Array(FILE_SHARE_UPLOAD_CHUNK_BYTES), FILE_SHARE_UPLOAD_CHUNK_BYTES + 1, 2);
      return new Response("upstream error at https://nishcloudphone.vercel.app", {
        status: 502,
        headers: {
          location: "https://nishcloudphone.vercel.app/api/error",
          server: "Vercel",
          "content-type": "text/html; charset=utf-8",
        },
      });
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/shares/${shareId}/download`, {
        cookie: "__Secure-ncp_file_share_access=valid-share-cookie",
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("server"), null);
    assert.equal(response.headers.get("x-vercel-id"), null);
    const body = await response.json();
    assert.match(body.error, /temporarily unavailable/i);
    assert.equal(body.code, "FILE_SHARE_DOWNLOAD_UNAVAILABLE");
    assert.equal(body.diagnostic, "SMALL_FALLBACK_UPSTREAM_INVALID");
    assert.doesNotMatch(JSON.stringify(body), /nishcloudphone\.vercel\.app|Vercel|upstream error/i);
    assert.equal(forwarded.length, 5, "the relay retried the failed chunk and the bounded whole-file fallback once each");
  } finally { globalThis.fetch = originalFetch; }
});

test("owner Open file and Download recover from one transient backend failure without dropping owner cookies", async () => {
  const originalFetch = globalThis.fetch;
  const bytes = new TextEncoder().encode("recovered private PDF bytes");
  try {
    for (const path of [
      `/api/file-share/files/${UPLOAD_ID}/download?inline=1`,
      `/api/file-share/files/${UPLOAD_ID}/download`,
    ]) {
      let calls = 0;
      globalThis.fetch = async request => {
        calls++;
        const url = new URL(request.url);
        assert.equal(url.pathname, `/api/file-share/files/${UPLOAD_ID}/download`);
        assert.equal(url.searchParams.get("chunk"), "0");
        assert.equal(url.searchParams.get("inline"), path.includes("inline=1") ? "1" : null);
        assert.equal(request.headers.get("cookie"), "ncp_session=owner-session");
        if (calls === 1 && path.includes("inline=1")) throw new TypeError("temporary relay interruption");
        if (calls === 1) return Response.json({ ok: false, code: "FILE_SHARE_PROVIDER_UNAVAILABLE" }, { status: 502 });
        return backendDownloadChunk(0, bytes, bytes.byteLength, 1, {
          disposition: path.includes("inline=1") ? 'inline; filename="report.pdf"' : 'attachment; filename="report.pdf"',
          contentType: "application/pdf",
        });
      };

      const response = await onRequest({
        request: fileDownloadRequest(path, { cookie: "ncp_session=owner-session" }),
        env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
        next: async () => new Response("unexpected Pages handler"),
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-length"), String(bytes.byteLength));
      assert.equal(response.headers.get("content-disposition").startsWith(path.includes("inline=1") ? "inline;" : "attachment;"), true);
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
      assert.equal(calls, 2);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("owner downloads retry a transient bounded provider timeout before returning bytes", async () => {
  const originalFetch = globalThis.fetch;
  const bytes = new TextEncoder().encode("recovered after provider timeout");
  let calls = 0;
  try {
    globalThis.fetch = async request => {
      calls++;
      const url = new URL(request.url);
      assert.equal(url.searchParams.get("chunk"), "0");
      assert.equal(request.headers.get("cookie"), "ncp_session=owner-session");
      if (calls === 1) {
        return Response.json({
          ok: false,
          error: "The selected storage server did not respond in time. Please try again shortly.",
          code: "FILE_SHARE_PROVIDER_TIMEOUT",
        }, { status: 504 });
      }
      return backendDownloadChunk(0, bytes, bytes.byteLength, 1);
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
    assert.equal(calls, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test("owner download authorization failures are returned immediately and are not retried", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls++;
      return Response.json({ ok: false, error: "Sign in to use File Share.", code: "FILE_SHARE_SIGN_IN_REQUIRED" }, { status: 401 });
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=invalid-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 401);
    assert.equal(calls, 1);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "Sign in to use File Share.",
      code: "FILE_SHARE_SIGN_IN_REQUIRED",
    });
  } finally { globalThis.fetch = originalFetch; }
});

test("permanent File Share provider capability and quota failures are not retried", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const code of ["FILE_SHARE_PROVIDER_CAPABILITY", "FILE_SHARE_PROVIDER_QUOTA"]) {
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        return Response.json({ ok: false, code, error: "provider details stay private" }, { status: 502 });
      };
      const response = await onRequest({
        request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=owner-session" }),
        env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
        next: async () => new Response("unexpected Pages handler"),
      });
      assert.equal(response.status, 502);
      assert.equal(calls, 1);
      const payload = await response.json();
      assert.equal(payload.code, code);
      assert.doesNotMatch(payload.error, /provider details stay private/);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("owner Open file and Download paths preserve a safe provider failure reason", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const path of [
      `/api/file-share/files/${UPLOAD_ID}/download?inline=1`,
      `/api/file-share/files/${UPLOAD_ID}/download`,
    ]) {
      let calls = 0;
      globalThis.fetch = async request => {
        calls++;
        const url = new URL(request.url);
        assert.equal(url.pathname, `/api/file-share/files/${UPLOAD_ID}/download`);
        assert.equal(url.searchParams.get("inline"), path.includes("inline=1") ? "1" : null);
        assert.equal(url.searchParams.get("chunk"), "0");
        assert.equal(request.headers.get("cookie"), "ncp_session=owner-session");
        return Response.json({
          ok: false,
          error: "The selected storage server could not complete that action. Visit https://gofile.io to retry.",
          code: "FILE_SHARE_PROVIDER_UNAVAILABLE",
        }, { status: 502 });
      };
      const response = await onRequest({
        request: fileDownloadRequest(path, { cookie: "ncp_session=owner-session" }),
        env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
        next: async () => new Response("unexpected Pages handler"),
      });
      assert.equal(response.status, 502);
      assert.equal(response.headers.get("location"), null);
      assert.equal(response.headers.get("server"), null);
      assert.deepEqual(await response.json(), {
        ok: false,
        error: "The storage server could not retrieve this file. Please try again shortly, or contact the site owner if it continues.",
        code: "FILE_SHARE_PROVIDER_UNAVAILABLE",
      });
      assert.equal(calls, 2);
    }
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

test("single browser-chunk failures return the Vercel diagnostic without invoking whole-file fallback", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async request => {
      calls++;
      const url = new URL(request.url);
      assert.equal(url.searchParams.get("chunk"), "0");
      assert.equal(url.searchParams.has("smallFallback"), false);
      return new Response("FUNCTION_INVOCATION_TIMEOUT while starting the function", {
        status: 502,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "x-vercel-error": "FUNCTION_INVOCATION_TIMEOUT",
          "x-vercel-id": "iad1::diagnostic-test",
        },
      });
    };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download?chunk=0`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    assert.equal(response.status, 503);
    const payload = await response.json();
    assert.equal(payload.diagnostic, "UPSTREAM_ERROR_INVALID");
    assert.equal(payload.upstreamStatus, 502);
    assert.equal(payload.vercelErrorCode, "FUNCTION_INVOCATION_TIMEOUT");
    assert.equal(calls, 2, "one bounded Vercel chunk is retried once; a whole-file request is never attempted");
  } finally { globalThis.fetch = originalFetch; }
});

test("Vercel HTML failures log and expose only the sanitized error code and request ID", async () => {
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const logs = [];
  try {
    console.error = (...args) => logs.push(args);
    globalThis.fetch = async () => new Response(
      `<!doctype html><html><title>FUNCTION_INVOCATION_TIMEOUT</title><body>Internal platform detail authorization: Bearer verysecret-token-123 ?token=hidden</body></html>${"x".repeat(1_000)}`,
      {
        status: 502,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "x-vercel-id": "sfo1::diagnostic-request-123",
          "x-vercel-error": "FUNCTION_INVOCATION_TIMEOUT",
          server: "cloudflare",
          "cf-ray": "a739391aa99ba834-DEL",
          location: "https://nishproductions.pages.dev/api/error?token=private",
        },
      },
    );
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.diagnostic, "SMALL_FALLBACK_UPSTREAM_INVALID");
    assert.equal(payload.upstreamStatus, 502);
    assert.equal(payload.upstreamType, "HTML");
    assert.equal(payload.vercelErrorCode, "FUNCTION_INVOCATION_TIMEOUT");
    assert.equal(payload.vercelRequestId, "sfo1::diagnostic-request-123");
    assert.doesNotMatch(JSON.stringify(payload), /Internal platform detail/);

    const records = logs
      .filter(([message]) => message === "[file-share] Vercel upstream returned non-200")
      .map(([, serialized]) => JSON.parse(serialized));
    assert.ok(records.length >= 1);
    assert.ok(records.every(record => record.status === 502 && record.upstreamType === "HTML"));
    assert.ok(records.every(record => record.xVercelId === "sfo1::diagnostic-request-123"));
    assert.ok(records.every(record => record.xVercelError === "FUNCTION_INVOCATION_TIMEOUT"));
    assert.ok(records.every(record => record.vercelErrorCode === "FUNCTION_INVOCATION_TIMEOUT"));
    assert.ok(records.every(record => record.upstreamServer === "cloudflare"));
    assert.ok(records.every(record => record.upstreamCfRay === "a739391aa99ba834-DEL"));
    assert.ok(records.every(record => record.upstreamLocationHost === "nishproductions.pages.dev"));
    assert.ok(records.every(record => !JSON.stringify(record).includes("token=private")));
    assert.ok(records.every(record => record.bodySnippet.includes("FUNCTION_INVOCATION_TIMEOUT")));
    assert.ok(records.every(record => record.bodySnippet.includes("Internal platform detail")));
    assert.ok(records.every(record => record.bodySnippet.length <= 500));
    assert.ok(records.every(record => !/verysecret-token-123|token=hidden/.test(record.bodySnippet)));
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});

test("unsafe Vercel request identifiers are not passed through to browser error payloads", async () => {
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  try {
    console.error = () => {};
    globalThis.fetch = async () => new Response("<title>Bad gateway</title>", {
      status: 502,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "x-vercel-id": "https://nishcloudphone.vercel.app/error?token=hidden",
      },
    });
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download?chunk=0`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.vercelRequestId, undefined);
    assert.doesNotMatch(JSON.stringify(payload), /nishcloudphone|token=hidden/i);
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});

test("Vercel error codes are extracted from bounded HTML when the platform header is absent", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(
      "<!doctype html><html><body>FUNCTION_INVOCATION_FAILED while starting the serverless function</body></html>",
      { status: 502, headers: { "content-type": "text/html; charset=utf-8" } },
    );
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.diagnostic, "SMALL_FALLBACK_UPSTREAM_INVALID");
    assert.equal(payload.vercelErrorCode, "FUNCTION_INVOCATION_FAILED");
  } finally { globalThis.fetch = originalFetch; }
});

test("Vercel download fetch exceptions log their name and message without exposing them to the user", async () => {
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const logs = [];
  try {
    console.error = (...args) => logs.push(args);
    globalThis.fetch = async () => { throw new TypeError("simulated Vercel fetch network failure"); };
    const response = await onRequest({
      request: fileDownloadRequest(`/api/file-share/files/${UPLOAD_ID}/download`, { cookie: "ncp_session=owner-session" }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: RELAY_KEY },
      next: async () => new Response("unexpected Pages handler"),
    });
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.diagnostic, "SMALL_FALLBACK_REQUEST_FAILED");
    assert.doesNotMatch(JSON.stringify(payload), /simulated Vercel fetch network failure|TypeError/);

    const records = logs
      .filter(([message]) => message === "[file-share] Vercel upstream fetch failed")
      .map(([, serialized]) => JSON.parse(serialized));
    assert.ok(records.length >= 1);
    assert.ok(records.every(record => record.errorName === "TypeError"));
    assert.ok(records.every(record => record.errorMessage === "simulated Vercel fetch network failure"));
    assert.ok(records.every(record => record.route === "owner-file"));
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});
