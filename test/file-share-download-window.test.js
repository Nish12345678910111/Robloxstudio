import test from "node:test";
import assert from "node:assert/strict";
import {
  fileShareDownloadWindowPath,
  openFileShareDownloadWindow,
  watchFileShareDownloadWindow,
} from "../cloudflare-pages/src/shared/file-share-download-window.js";

const OWNER_FILE_ID = "f9ca6b40-a761-4cce-9a94-0d4b2e7c6fc4";
const PUBLIC_SHARE_ID = "A234567890abcdefghijklmn";

test("File Share download window paths are same-origin routes with strict owner and random-share IDs", () => {
  assert.equal(fileShareDownloadWindowPath("owner", OWNER_FILE_ID), `/nish1/file-share/download/owner/${OWNER_FILE_ID}`);
  assert.equal(fileShareDownloadWindowPath("share", PUBLIC_SHARE_ID), `/nish1/file-share/download/share/${PUBLIC_SHARE_ID}`);
  assert.equal(fileShareDownloadWindowPath("owner", "https://gofile.io/download/private"), "");
  assert.equal(fileShareDownloadWindowPath("share", "https://buzzheavier.com/file/private"), "");
  assert.equal(fileShareDownloadWindowPath("share", "short"), "");
  assert.equal(fileShareDownloadWindowPath("provider", OWNER_FILE_ID), "");
});

test("File Share opens only the validated Cloudflare-origin route and focuses the new window", () => {
  const calls = [];
  const popup = { focus() { this.focused = true; } };
  const windowImpl = { open: (...args) => { calls.push(args); return popup; } };
  assert.equal(openFileShareDownloadWindow("owner", OWNER_FILE_ID, windowImpl), popup);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], `/nish1/file-share/download/owner/${OWNER_FILE_ID}`);
  assert.equal(calls[0][1], "_blank");
  assert.equal(calls[0][2].includes("popup"), true);
  assert.equal(popup.focused, true);

  assert.equal(openFileShareDownloadWindow("share", "https://buzzheavier.com/private", windowImpl), null);
  assert.equal(calls.length, 1);
});

test("a blocked or unavailable popup returns null so the caller can use its in-page fallback", () => {
  assert.equal(openFileShareDownloadWindow("share", PUBLIC_SHARE_ID, { open: () => null }), null);
  assert.equal(openFileShareDownloadWindow("share", PUBLIC_SHARE_ID, {}), null);
  assert.equal(openFileShareDownloadWindow("share", PUBLIC_SHARE_ID, null), null);
});

test("File Share popup watcher settles when the download window closes", () => {
  const scheduled = new Map();
  const cleared = [];
  let nextId = 0;
  let settled = 0;
  const windowImpl = {
    setInterval(callback, delay) { const id = ++nextId; scheduled.set(id, { callback, delay, type: "interval" }); return id; },
    setTimeout(callback, delay) { const id = ++nextId; scheduled.set(id, { callback, delay, type: "timeout" }); return id; },
    clearInterval(id) { cleared.push(id); scheduled.delete(id); },
    clearTimeout(id) { cleared.push(id); scheduled.delete(id); },
  };
  const popup = { closed: false };
  watchFileShareDownloadWindow(popup, () => settled++, { windowImpl });
  const interval = [...scheduled.values()].find(timer => timer.type === "interval");
  assert.equal(interval.delay, 200);
  popup.closed = true;
  interval.callback();
  assert.equal(settled, 1);
  assert.equal(scheduled.size, 0);
  assert.equal(cleared.length, 2);
});

test("File Share popup watcher clears stale busy UI after its timeout", () => {
  const scheduled = new Map();
  let nextId = 0;
  let settled = 0;
  const windowImpl = {
    setInterval(callback, delay) { const id = ++nextId; scheduled.set(id, { callback, delay, type: "interval" }); return id; },
    setTimeout(callback, delay) { const id = ++nextId; scheduled.set(id, { callback, delay, type: "timeout" }); return id; },
    clearInterval(id) { scheduled.delete(id); },
    clearTimeout(id) { scheduled.delete(id); },
  };
  const popup = { closed: false };
  watchFileShareDownloadWindow(popup, () => settled++, { windowImpl, timeoutMs: 60_000 });
  const timeout = [...scheduled.values()].find(timer => timer.type === "timeout");
  assert.equal(timeout.delay, 60_000);
  timeout.callback();
  assert.equal(settled, 1);
  assert.equal(scheduled.size, 0);
});
