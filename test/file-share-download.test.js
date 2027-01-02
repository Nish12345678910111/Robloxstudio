import test from "node:test";
import assert from "node:assert/strict";
import { downloadAndSaveFile } from "../cloudflare-pages/src/shared/file-share-download.js";
import { FILE_SHARE_UPLOAD_CHUNK_BYTES } from "../functions/_lib/file-limits.js";

const FILE_PATH = "/api/file-share/files/f9ca6b40-a761-4cce-9a94-0d4b2e7c6fc4/download";

function browserStubs() {
  const appended = [];
  const timers = [];
  const revoked = [];
  let createdFrom = null;
  const documentImpl = {
    body: { append: element => appended.push(element) },
    createElement(tagName) {
      assert.equal(tagName, "a");
      return {
        style: {},
        click() { this.clicked = true; },
        remove() { this.removed = true; },
      };
    },
  };
  const urlImpl = {
    createObjectURL(blob) { createdFrom = blob; return "blob:https://nish.example/download-1"; },
    revokeObjectURL(url) { revoked.push(url); },
  };
  const setTimeoutImpl = (callback, delay) => timers.push({ callback, delay });
  return { appended, timers, revoked, documentImpl, urlImpl, setTimeoutImpl, get createdFrom() { return createdFrom; } };
}

function downloadChunkResponse(index, bytes, totalSize, chunkCount, {
  contentType = "application/octet-stream",
  disposition = 'attachment; filename="report.bin"',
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

test("File Share download helper saves bytes with a sanitized filename and releases its temporary URL", async () => {
  const browser = browserStubs();
  let request;
  await downloadAndSaveFile(FILE_PATH, "reports/quarter one.txt", {
    fetchImpl: async (path, init) => {
      request = { path, init };
      return new Response(new Blob(["verified file bytes"], { type: "text/plain" }), { status: 200 });
    },
    documentImpl: browser.documentImpl,
    urlImpl: browser.urlImpl,
    setTimeoutImpl: browser.setTimeoutImpl,
  });

  assert.equal(request.path, FILE_PATH);
  assert.equal(request.init.method, "GET");
  assert.equal(request.init.cache, "no-store");
  assert.equal(request.init.credentials, "same-origin");
  assert.equal(request.init.headers.accept, "application/octet-stream");
  assert.equal(browser.appended.length, 1);
  assert.equal(browser.appended[0].download, "reports_quarter one.txt");
  assert.equal(browser.appended[0].clicked, true);
  assert.equal(browser.appended[0].removed, true);
  assert.equal(browser.createdFrom.size, "verified file bytes".length);
  assert.equal(browser.timers.length, 1);
  assert.equal(browser.timers[0].delay, 30_000);
  browser.timers[0].callback();
  assert.deepEqual(browser.revoked, ["blob:https://nish.example/download-1"]);
});

test("small File Share downloads use one same-origin response so the relay can run its bounded recovery", async () => {
  const browser = browserStubs();
  const bytes = new TextEncoder().encode("small secure file");
  let request;
  await downloadAndSaveFile(FILE_PATH, "small.txt", {
    expectedSize: bytes.byteLength,
    fetchImpl: async (path, init) => {
      request = { path, init };
      return new Response(bytes, {
        status: 200,
        headers: {
          "content-type": "text/plain",
          "content-disposition": 'attachment; filename="small.txt"',
        },
      });
    },
    documentImpl: browser.documentImpl,
    urlImpl: browser.urlImpl,
    setTimeoutImpl: browser.setTimeoutImpl,
  });
  assert.equal(request.path, FILE_PATH, "small files skip the browser-level ?chunk=0 request");
  assert.equal(request.init.credentials, "same-origin");
  assert.equal(browser.createdFrom.size, bytes.byteLength);
  assert.equal(browser.appended[0].download, "small.txt");
  assert.equal(browser.appended[0].clicked, true);
});

test("File Share download helper retrieves and verifies chunks separately before saving the complete bytes", async () => {
  const browser = browserStubs();
  const first = new Uint8Array(FILE_SHARE_UPLOAD_CHUNK_BYTES).fill(0x31);
  const last = new TextEncoder().encode("done");
  const totalSize = first.byteLength + last.byteLength;
  const requests = [];
  await downloadAndSaveFile(`${FILE_PATH}?inline=1`, "clip.mp4", {
    expectedSize: totalSize,
    fetchImpl: async (path, init) => {
      const url = new URL(path, "https://nish.example");
      requests.push({ url, init });
      assert.equal(init.method, "GET");
      assert.equal(init.cache, "no-store");
      assert.equal(init.credentials, "same-origin");
      if (url.searchParams.get("chunk") === "0") {
        return downloadChunkResponse(0, first, totalSize, 2, { contentType: "video/mp4", disposition: 'attachment; filename="clip.mp4"' });
      }
      assert.equal(url.searchParams.get("chunk"), "1");
      return downloadChunkResponse(1, last, totalSize, 2, { contentType: "video/mp4", disposition: 'attachment; filename="clip.mp4"' });
    },
    documentImpl: browser.documentImpl,
    urlImpl: browser.urlImpl,
    setTimeoutImpl: browser.setTimeoutImpl,
    waitImpl: async () => {},
  });

  assert.deepEqual(requests.map(({ url }) => url.searchParams.get("chunk")), ["0", "1"]);
  assert.ok(requests.every(({ url }) => url.searchParams.get("inline") === "1"));
  assert.equal(browser.createdFrom.type, "video/mp4");
  assert.equal(browser.createdFrom.size, totalSize);
  const savedBytes = new Uint8Array(await browser.createdFrom.arrayBuffer());
  assert.equal(savedBytes[0], 0x31);
  assert.equal(savedBytes[FILE_SHARE_UPLOAD_CHUNK_BYTES - 1], 0x31);
  assert.deepEqual(savedBytes.slice(-last.byteLength), last);
  assert.equal(browser.appended[0].download, "clip.mp4");
  assert.equal(browser.appended[0].clicked, true);
});

test("File Share chunk downloader retries only a failed chunk and never saves an incomplete file", async () => {
  const browser = browserStubs();
  const last = new TextEncoder().encode("last");
  const totalSize = FILE_SHARE_UPLOAD_CHUNK_BYTES + last.byteLength;
  const requests = [];
  const waits = [];
  await downloadAndSaveFile(FILE_PATH, "clip.mp4", {
    expectedSize: totalSize,
    fetchImpl: async path => {
      const url = new URL(path, "https://nish.example");
      const index = Number(url.searchParams.get("chunk"));
      requests.push(index);
      if (index === 0) return downloadChunkResponse(0, new Uint8Array(FILE_SHARE_UPLOAD_CHUNK_BYTES).fill(0x54), totalSize, 2, { contentType: "video/mp4" });
      if (requests.filter(item => item === 1).length === 1) {
        return Response.json({ ok: false, code: "FILE_SHARE_DOWNLOAD_UNAVAILABLE" }, { status: 503 });
      }
      return downloadChunkResponse(1, last, totalSize, 2, { contentType: "video/mp4" });
    },
    documentImpl: browser.documentImpl,
    urlImpl: browser.urlImpl,
    setTimeoutImpl: browser.setTimeoutImpl,
    waitImpl: async milliseconds => waits.push(milliseconds),
  });

  assert.deepEqual(requests, [0, 1, 1]);
  assert.deepEqual(waits, [200]);
  assert.equal(browser.createdFrom.size, totalSize);
  assert.equal(browser.appended.length, 1);
});

test("File Share chunk downloader keeps the upstream failure code visible on the page", async () => {
  let calls = 0;
  await assert.rejects(downloadAndSaveFile(FILE_PATH, "clip.mp4", {
    expectedSize: 4,
    fetchImpl: async () => {
      calls++;
      return Response.json({
        ok: false,
        error: "This file is temporarily unavailable. Please try again shortly.",
        code: "FILE_SHARE_DOWNLOAD_UNAVAILABLE",
        diagnostic: "UPSTREAM_ERROR_INVALID",
        upstreamStatus: 500,
        upstreamType: "HTML",
        vercelErrorCode: "FUNCTION_INVOCATION_TIMEOUT",
        vercelRequestId: "sfo1::diagnostic-request-123",
      }, { status: 503 });
    },
    waitImpl: async () => {},
  }), error => {
    assert.equal(error.message, "This file is temporarily unavailable. Please try again shortly. (Reference: UPSTREAM_ERROR_INVALID / 500 HTML / FUNCTION_INVOCATION_TIMEOUT / Vercel ID sfo1::diagnostic-request-123)");
    return true;
  });
  assert.equal(calls, 3);
});

test("File Share download helper retries transient relay failures without exposing upstream hosts", async () => {
  const browser = browserStubs();
  const calls = [];
  const waits = [];
  await downloadAndSaveFile(FILE_PATH, "report.txt", {
    fetchImpl: async (path, init) => {
      calls.push({ path, init });
      if (calls.length === 1) return Response.json({ ok: false, code: "FILE_SHARE_DOWNLOAD_UNAVAILABLE" }, { status: 503 });
      return new Response(new Blob(["recovered file bytes"], { type: "application/pdf" }), { status: 200 });
    },
    documentImpl: browser.documentImpl,
    urlImpl: browser.urlImpl,
    setTimeoutImpl: browser.setTimeoutImpl,
    waitImpl: async milliseconds => waits.push(milliseconds),
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(waits, [200]);
  assert.equal(calls[0].path, FILE_PATH);
  assert.equal(calls[1].path, FILE_PATH);
  assert.equal(calls[1].init.credentials, "same-origin");
  assert.equal(browser.createdFrom.size, "recovered file bytes".length);
  assert.equal(browser.appended[0].clicked, true);
});

test("File Share download helper retries a provider timeout without exposing provider details", async () => {
  const browser = browserStubs();
  const waits = [];
  let attempts = 0;
  await downloadAndSaveFile(FILE_PATH, "report.jpg", {
    fetchImpl: async () => {
      attempts++;
      if (attempts === 1) {
        return Response.json({
          ok: false,
          error: "The selected storage server did not respond in time. Please try again shortly.",
          code: "FILE_SHARE_PROVIDER_TIMEOUT",
        }, { status: 504 });
      }
      return new Response(new Blob(["recovered image bytes"], { type: "image/jpeg" }), { status: 200 });
    },
    documentImpl: browser.documentImpl,
    urlImpl: browser.urlImpl,
    setTimeoutImpl: browser.setTimeoutImpl,
    waitImpl: async milliseconds => waits.push(milliseconds),
  });
  assert.equal(attempts, 2);
  assert.deepEqual(waits, [200]);
  assert.equal(browser.createdFrom.size, "recovered image bytes".length);
  assert.equal(browser.appended[0].clicked, true);
});

test("File Share download helper retries a lost same-origin response, but never retries permanent provider errors", async () => {
  const browser = browserStubs();
  const waits = [];
  let attempts = 0;
  await downloadAndSaveFile(FILE_PATH, "report.txt", {
    fetchImpl: async () => {
      attempts++;
      if (attempts === 1) throw new TypeError("temporary connection failure");
      return new Response(new Blob(["downloaded after retry"]), { status: 200 });
    },
    documentImpl: browser.documentImpl,
    urlImpl: browser.urlImpl,
    setTimeoutImpl: browser.setTimeoutImpl,
    waitImpl: async milliseconds => waits.push(milliseconds),
  });
  assert.equal(attempts, 2);
  assert.deepEqual(waits, [200]);

  let permanentAttempts = 0;
  await assert.rejects(downloadAndSaveFile(FILE_PATH, "report.txt", {
    fetchImpl: async () => {
      permanentAttempts++;
      return Response.json({ ok: false, code: "FILE_SHARE_PROVIDER_CAPABILITY", error: "Direct links are unavailable." }, { status: 502 });
    },
    waitImpl: async () => assert.fail("A permanent provider capability error must not be retried."),
  }), /Direct links are unavailable/);
  assert.equal(permanentAttempts, 1);
});

test("File Share download helper sanitizes a persistent transient relay error without navigating away", async () => {
  const browser = browserStubs();
  let calls = 0;
  await assert.rejects(downloadAndSaveFile(FILE_PATH, "report.txt", {
    fetchImpl: async () => {
      calls++;
      return Response.json({
        ok: false,
        error: "The upstream nishcloudphone.vercel.app response failed.",
      }, { status: 503 });
    },
    documentImpl: browser.documentImpl,
    urlImpl: browser.urlImpl,
    waitImpl: async () => {},
  }), error => {
    assert.equal(error.message, "This file could not be downloaded right now. Please try again shortly.");
    assert.doesNotMatch(error.message, /vercel\.app|gofile\.io|buzzheavier/i);
    return true;
  });
  assert.equal(calls, 3);
  assert.deepEqual(browser.appended, []);
  assert.deepEqual(browser.revoked, []);
});

test("File Share download helper displays the safe Vercel request ID with relay diagnostics", async () => {
  let calls = 0;
  await assert.rejects(downloadAndSaveFile(FILE_PATH, "report.jpg", {
    fetchImpl: async () => {
      calls++;
      return Response.json({
        ok: false,
        error: "This file is temporarily unavailable. Please try again shortly.",
        code: "FILE_SHARE_DOWNLOAD_UNAVAILABLE",
        diagnostic: "INVALID_CHUNK_METADATA",
        upstreamStatus: 502,
        upstreamType: "HTML",
        vercelErrorCode: "FUNCTION_INVOCATION_TIMEOUT",
        vercelRequestId: "sfo1::diagnostic-request-123",
        privateDetail: "https://nishcloudphone.vercel.app/private",
      }, { status: 503 });
    },
    waitImpl: async () => {},
  }), error => {
    assert.equal(error.message, "This file is temporarily unavailable. Please try again shortly. (Reference: INVALID_CHUNK_METADATA / 502 HTML / FUNCTION_INVOCATION_TIMEOUT / Vercel ID sfo1::diagnostic-request-123)");
    assert.doesNotMatch(error.message, /private|nishcloudphone/i);
    return true;
  });
  assert.equal(calls, 3);
});

test("File Share download helper ignores malformed Vercel error codes in client-visible references", async () => {
  await assert.rejects(downloadAndSaveFile(FILE_PATH, "report.jpg", {
    fetchImpl: async () => Response.json({
      ok: false,
      error: "This file is temporarily unavailable. Please try again shortly.",
      code: "FILE_SHARE_DOWNLOAD_UNAVAILABLE",
      diagnostic: "SMALL_FALLBACK_UPSTREAM_INVALID",
      upstreamStatus: 502,
      upstreamType: "HTML",
      vercelErrorCode: "private https://nishcloudphone.vercel.app/internal",
      vercelRequestId: "https://nishcloudphone.vercel.app/private?id=secret",
    }, { status: 503 }),
    waitImpl: async () => {},
  }), error => {
    assert.equal(error.message, "This file is temporarily unavailable. Please try again shortly. (Reference: SMALL_FALLBACK_UPSTREAM_INVALID / 502 HTML)");
    assert.doesNotMatch(error.message, /private|vercel|internal/i);
    return true;
  });
});

test("File Share download helper refuses absolute external destinations", async () => {
  let called = false;
  await assert.rejects(downloadAndSaveFile("https://nishcloudphone.vercel.app/api/file-share/download", "report.txt", {
    fetchImpl: async () => { called = true; return new Response("bytes"); },
  }), /could not be downloaded/i);
  assert.equal(called, false);
});
