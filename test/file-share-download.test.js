import test from "node:test";
import assert from "node:assert/strict";
import { downloadAndSaveFile } from "../cloudflare-pages/src/shared/file-share-download.js";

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

test("File Share download helper displays only the safe relay diagnostic code after a persistent failure", async () => {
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
        privateDetail: "https://nishcloudphone.vercel.app/private",
      }, { status: 503 });
    },
    waitImpl: async () => {},
  }), error => {
    assert.equal(error.message, "This file is temporarily unavailable. Please try again shortly. (Reference: INVALID_CHUNK_METADATA / 502 HTML / FUNCTION_INVOCATION_TIMEOUT)");
    assert.doesNotMatch(error.message, /private|vercel/i);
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
