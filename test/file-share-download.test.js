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

test("File Share download helper rejects upstream-host errors without navigating away or exposing host names", async () => {
  const browser = browserStubs();
  await assert.rejects(downloadAndSaveFile(FILE_PATH, "report.txt", {
    fetchImpl: async () => Response.json({
      ok: false,
      error: "The upstream nishcloudphone.vercel.app response failed.",
    }, { status: 503 }),
    documentImpl: browser.documentImpl,
    urlImpl: browser.urlImpl,
    setTimeoutImpl: browser.setTimeoutImpl,
  }), error => {
    assert.equal(error.message, "This file could not be downloaded right now. Please try again shortly.");
    assert.doesNotMatch(error.message, /vercel\.app|gofile\.io|buzzheavier/i);
    return true;
  });
  assert.deepEqual(browser.appended, []);
  assert.deepEqual(browser.revoked, []);
});

test("File Share download helper refuses absolute external destinations", async () => {
  let called = false;
  await assert.rejects(downloadAndSaveFile("https://nishcloudphone.vercel.app/api/file-share/download", "report.txt", {
    fetchImpl: async () => { called = true; return new Response("bytes"); },
  }), /could not be downloaded/i);
  assert.equal(called, false);
});
