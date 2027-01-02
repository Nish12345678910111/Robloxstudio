import test from "node:test";
import assert from "node:assert/strict";
import {
  FILE_SHARE_DOWNLOAD_FRAME_MESSAGE_TYPE,
  fileShareDownloadWindowPath,
  startFileShareDownloadFrame,
} from "../cloudflare-pages/src/shared/file-share-download-window.js";

const OWNER_FILE_ID = "f9ca6b40-a761-4cce-9a94-0d4b2e7c6fc4";
const PUBLIC_SHARE_ID = "A234567890abcdefghijklmn";

test("File Share hidden-frame paths are same-origin routes with strict owner and random-share IDs", () => {
  assert.equal(fileShareDownloadWindowPath("owner", OWNER_FILE_ID), `/nish1/file-share/download/owner/${OWNER_FILE_ID}`);
  assert.equal(fileShareDownloadWindowPath("share", PUBLIC_SHARE_ID), `/nish1/file-share/download/share/${PUBLIC_SHARE_ID}`);
  assert.equal(fileShareDownloadWindowPath("owner", "https://gofile.io/download/private"), "");
  assert.equal(fileShareDownloadWindowPath("share", "https://buzzheavier.com/file/private"), "");
  assert.equal(fileShareDownloadWindowPath("share", "short"), "");
  assert.equal(fileShareDownloadWindowPath("provider", OWNER_FILE_ID), "");
});

test("File Share downloads stay in an invisible same-origin iframe and report only its own messages", () => {
  const listeners = new Map();
  const timers = new Map();
  const messages = [];
  const attributes = {};
  const removed = [];
  let nextId = 0;
  let cleaned = 0;
  const frame = {
    style: {},
    contentWindow: {},
    setAttribute(name, value) { attributes[name] = value; },
    remove() { removed.push(true); },
  };
  const documentImpl = {
    body: { append(element) { assert.equal(element, frame); } },
    createElement(tagName) { assert.equal(tagName, "iframe"); return frame; },
  };
  const windowImpl = {
    location: { origin: "https://nish.example" },
    addEventListener(type, callback) { listeners.set(type, callback); },
    removeEventListener(type, callback) { if (listeners.get(type) === callback) listeners.delete(type); },
    setTimeout(callback, delay) { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  const cleanup = startFileShareDownloadFrame("share", PUBLIC_SHARE_ID, message => messages.push(message), {
    documentImpl,
    windowImpl,
    timeoutMs: 90_000,
    cleanupDelayMs: 4_000,
    onCleanup: () => cleaned++,
  });
  assert.equal(typeof cleanup, "function");
  assert.equal(frame.src, `/nish1/file-share/download/share/${PUBLIC_SHARE_ID}`);
  assert.equal(frame.title, "Secure File Share download");
  assert.equal(frame.tabIndex, -1);
  assert.equal(frame.referrerPolicy, "no-referrer");
  assert.equal(attributes["aria-hidden"], "true");
  assert.equal(frame.style.opacity, "0");
  assert.equal(frame.style.pointerEvents, "none");

  const handler = listeners.get("message");
  handler({
    origin: "https://attacker.example",
    source: frame.contentWindow,
    data: { type: FILE_SHARE_DOWNLOAD_FRAME_MESSAGE_TYPE, status: "started" },
  });
  handler({
    origin: "https://nish.example",
    source: {},
    data: { type: FILE_SHARE_DOWNLOAD_FRAME_MESSAGE_TYPE, status: "started" },
  });
  assert.deepEqual(messages, [], "cross-origin and unrelated frames cannot report download status");

  handler({
    origin: "https://nish.example",
    source: frame.contentWindow,
    data: { type: FILE_SHARE_DOWNLOAD_FRAME_MESSAGE_TYPE, status: "preparing" },
  });
  handler({
    origin: "https://nish.example",
    source: frame.contentWindow,
    data: { type: FILE_SHARE_DOWNLOAD_FRAME_MESSAGE_TYPE, status: "started" },
  });
  assert.deepEqual(messages, [{ status: "preparing" }, { status: "started" }]);
  assert.deepEqual([...timers.values()].map(timer => timer.delay), [4_000], "the frame remains alive briefly after starting the Blob download");
  [...timers.values()][0].callback();
  assert.equal(removed.length, 1);
  assert.equal(cleaned, 1);
  assert.equal(listeners.has("message"), false);
});

test("File Share hidden download frames clean up and report a safe timeout", () => {
  const listeners = new Map();
  const timers = new Map();
  const messages = [];
  let nextId = 0;
  let removed = false;
  const frame = {
    style: {},
    contentWindow: {},
    setAttribute() {},
    remove() { removed = true; },
  };
  const documentImpl = {
    body: { append() {} },
    createElement: () => frame,
  };
  const windowImpl = {
    location: { origin: "https://nish.example" },
    addEventListener: (type, callback) => listeners.set(type, callback),
    removeEventListener: type => listeners.delete(type),
    setTimeout(callback, delay) { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  startFileShareDownloadFrame("owner", OWNER_FILE_ID, message => messages.push(message), {
    documentImpl,
    windowImpl,
    timeoutMs: 12_000,
  });
  const timeout = [...timers.values()][0];
  assert.equal(timeout.delay, 12_000);
  timeout.callback();
  assert.deepEqual(messages, [{ status: "timeout" }]);
  assert.equal(removed, true);
  assert.equal(listeners.has("message"), false);
});
