import test from "node:test";
import assert from "node:assert/strict";
import { uploadFileShareChunk } from "../cloudflare-pages/src/shared/file-share-upload.js";

const CHUNK_PATH = "/api/file-share/uploads/f9ca6b40-a761-4cce-9a94-0d4b2e7c6fc4/chunks/0";

function responseWithCode(status, code, error = "temporary failure") {
  return Response.json({ ok: false, code, error }, { status });
}

test("File Share chunk upload retries a transient provider failure and reuses the same raw bytes", async () => {
  const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
  const calls = [];
  const waits = [];
  const retries = [];
  const response = await uploadFileShareChunk(CHUNK_PATH, new Blob([bytes], { type: "application/pdf" }), {
    fetchImpl: async (path, init) => {
      calls.push({ path, init, bytes: new Uint8Array(await init.body.arrayBuffer()) });
      return calls.length === 1
        ? responseWithCode(502, "FILE_SHARE_PROVIDER_UNAVAILABLE")
        : Response.json({ ok: true, index: 0, alreadyStored: false });
    },
    waitImpl: async milliseconds => waits.push(milliseconds),
    onRetry: attempt => retries.push(attempt),
  });

  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => call.path), [CHUNK_PATH, CHUNK_PATH]);
  assert.deepEqual(calls.map(call => call.bytes), [bytes, bytes]);
  for (const { init } of calls) {
    assert.equal(init.method, "PUT");
    assert.equal(init.headers["content-type"], "application/octet-stream");
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.cache, "no-store");
  }
  assert.deepEqual(waits, [200]);
  assert.deepEqual(retries, [1]);
});

test("File Share chunk upload retries a lost same-origin response, then returns already-stored success", async () => {
  const waits = [];
  let attempts = 0;
  const response = await uploadFileShareChunk(CHUNK_PATH, new Blob(["same chunk"]), {
    fetchImpl: async () => {
      attempts++;
      if (attempts === 1) throw new TypeError("temporary connection failure");
      return Response.json({ ok: true, index: 0, alreadyStored: true });
    },
    waitImpl: async milliseconds => waits.push(milliseconds),
  });

  assert.equal(attempts, 2);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, index: 0, alreadyStored: true });
  assert.deepEqual(waits, [200]);
});

test("File Share chunk upload retries the specific concurrent in-progress response", async () => {
  const waits = [];
  let attempts = 0;
  const response = await uploadFileShareChunk(CHUNK_PATH, new Blob(["same chunk"]), {
    fetchImpl: async () => {
      attempts++;
      return attempts === 1
        ? responseWithCode(409, "FILE_SHARE_CHUNK_IN_PROGRESS")
        : Response.json({ ok: true, index: 0, alreadyStored: true });
    },
    waitImpl: async milliseconds => waits.push(milliseconds),
  });

  assert.equal(attempts, 2);
  assert.equal(response.status, 200);
  assert.deepEqual(waits, [200]);
});

test("File Share chunk upload does not retry permanent capability, quota, authorization, or validation errors", async () => {
  for (const response of [
    responseWithCode(502, "FILE_SHARE_PROVIDER_CAPABILITY", "Premium direct links are required."),
    responseWithCode(502, "FILE_SHARE_PROVIDER_QUOTA", "The storage account quota is full."),
    responseWithCode(503, "FILE_SHARE_PROVIDER_RATE_LIMITED", "Wait and try later."),
    responseWithCode(401, "FILE_SHARE_SIGN_IN_REQUIRED", "Sign in to use File Share."),
    responseWithCode(400, "FILE_SHARE_PROVIDER_INVALID", "Choose a configured storage server."),
  ]) {
    let attempts = 0;
    const result = await uploadFileShareChunk(CHUNK_PATH, new Blob(["chunk"]), {
      fetchImpl: async () => { attempts++; return response; },
      waitImpl: async () => assert.fail("Permanent provider errors must not be retried."),
    });
    assert.equal(attempts, 1);
    assert.equal(result.status, response.status);
  }
});

test("File Share chunk upload only accepts the same-origin chunk endpoint", async () => {
  let called = false;
  await assert.rejects(uploadFileShareChunk("https://attacker.example/upload", new Blob(["chunk"]), {
    fetchImpl: async () => { called = true; return Response.json({ ok: true }); },
  }), /destination is invalid/i);
  assert.equal(called, false);
});
