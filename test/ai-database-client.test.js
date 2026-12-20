import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES,
  AI_DATABASE_MAX_FILE_BYTES,
  AI_DATABASE_UPLOAD_CHUNK_BYTES,
  aiDatabaseFileDownloadUrl,
  formatAIDatabaseError,
  getSelectedAIDatabase,
  normalizeAIDatabaseDownloadCards,
  setSelectedAIDatabase,
  uploadAIDatabaseFile,
} from "../cloudflare-pages/src/shared/nish-ai-database-client.js";

function memorySessionStorage() {
  const values = new Map();
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    get length() { return values.size; },
  };
}

function installBrowserMocks({ fetchImpl, storage = memorySessionStorage() }) {
  const oldFetch = globalThis.fetch;
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  globalThis.fetch = fetchImpl;
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage });
  return {
    storage,
    restore() {
      globalThis.fetch = oldFetch;
      if (oldStorage) Object.defineProperty(globalThis, "sessionStorage", oldStorage);
      else delete globalThis.sessionStorage;
    },
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("database client exposes only a generic file-vault fallback for server errors", () => {
  assert.equal(formatAIDatabaseError({
    response: { status: 503 },
    data: { error: "Could not load PostgreSQL table public.ai_database.", code: "ETIMEDOUT" },
  }, "Fallback"), "Fallback");
  assert.equal(formatAIDatabaseError({
    response: { status: 503 },
    data: { code: "postgres://private-user:private-password@db.example" },
  }, "Could not load this AI database."), "Could not load this file vault.");
});

test("private file cards and download URLs use generic vault references", () => {
  const fileId = "123e4567-e89b-42d3-a456-426614174000";
  const browser = installBrowserMocks({ fetchImpl: async () => jsonResponse({ ok: true }) });
  try {
    assert.equal(setSelectedAIDatabase("AI_Database_3"), true, "legacy selections remain readable during the transition");
    assert.equal(getSelectedAIDatabase(), "vault-03");
    const cards = normalizeAIDatabaseDownloadCards([
      { id: fileId, database: "AI_Database_1", filename: "report.pdf", mediaType: "application/pdf", size: 42 },
      { id: fileId, vaultId: "vault-01", filename: "report.pdf", mediaType: "application/pdf", size: 42 },
    ]);
    assert.deepEqual(cards, [{
      id: fileId,
      vaultId: "vault-01",
      filename: "report.pdf",
      mediaType: "application/pdf",
      size: 42,
    }]);
    assert.equal(aiDatabaseFileDownloadUrl("vault-01", fileId), `/api/ai-database/files/${fileId}/content`);
    assert.doesNotMatch(aiDatabaseFileDownloadUrl("vault-01", fileId), /AI_Database|database=/i);
    assert.deepEqual(normalizeAIDatabaseDownloadCards([{ id: fileId, filename: "report.pdf" }]), []);
  } finally { browser.restore(); }
});

test("numbered database client keeps small uploads direct and blocks files above 16 MiB before sending", async () => {
  assert.equal(AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES, 4 * 1024 * 1024);
  assert.equal(AI_DATABASE_MAX_FILE_BYTES, 16 * 1024 * 1024);
  assert.equal(AI_DATABASE_UPLOAD_CHUNK_BYTES, 3 * 1024 * 1024);
  let calls = 0;
  let receivedForm;
  const browser = installBrowserMocks({
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(String(url), "/api/ai-database/files");
      assert.equal(options.method, "POST");
      receivedForm = options.body;
      return jsonResponse({ ok: true, file: { filename: "small.txt" } }, 201);
    },
  });
  try {
    const small = new File([new Uint8Array(1024)], "small.txt", { lastModified: 100 });
    const result = await uploadAIDatabaseFile(small, "AI_Database_1");
    assert.equal(result.file.filename, "small.txt");
    assert.ok(receivedForm instanceof FormData);
    assert.equal(receivedForm.get("database"), "vault-01");
    assert.equal(receivedForm.get("file").name, "small.txt");
    await assert.rejects(() => uploadAIDatabaseFile({ name: "too-large.bin", size: AI_DATABASE_MAX_FILE_BYTES + 1 }, "vault-01"), /16 MiB/);
    assert.equal(calls, 1);
  } finally { browser.restore(); }
});

test("large numbered-database uploads resume from the server-acknowledged chunk offset", async () => {
  const fileSize = AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES + 1;
  const file = new File([new Uint8Array(fileSize).fill(0x61)], "resume.bin", { lastModified: 1_900_000_000_000 });
  const uploadId = "a44a2a26-12d3-4a4c-9e3b-4e47c12f749a";
  let receivedBytes = 0;
  let startCalls = 0;
  let putCalls = 0;
  let completeCalls = 0;
  let failFirstChunk = true;
  const ranges = [];
  const browser = installBrowserMocks({
    fetchImpl: async (url, options = {}) => {
      const parsed = new URL(String(url), "https://nish.test");
      const method = String(options.method || "GET").toUpperCase();
      if (parsed.pathname === "/api/ai-database/files/uploads" && method === "POST") {
        startCalls++;
        const payload = JSON.parse(options.body);
        assert.equal(payload.database, "vault-01");
        assert.equal(payload.filename, file.name);
        assert.equal(payload.size, file.size);
        return jsonResponse({ ok: true, uploadId, receivedBytes: 0, totalBytes: file.size, chunkBytes: AI_DATABASE_UPLOAD_CHUNK_BYTES });
      }
      if (parsed.pathname === `/api/ai-database/files/uploads/${uploadId}` && method === "GET") {
        return jsonResponse({ ok: true, uploadId, filename: file.name, receivedBytes, totalBytes: file.size });
      }
      if (parsed.pathname === `/api/ai-database/files/uploads/${uploadId}` && method === "PUT") {
        putCalls++;
        const range = options.headers.get("content-range");
        ranges.push(range);
        const match = range.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
        const start = Number(match[1]);
        const endExclusive = Number(match[2]) + 1;
        const chunk = new Uint8Array(await options.body.arrayBuffer());
        assert.equal(chunk.byteLength, endExclusive - start);
        if (failFirstChunk) {
          failFirstChunk = false;
          return jsonResponse({ ok: false, error: "Temporary chunk relay failure." }, 503);
        }
        assert.equal(start, receivedBytes, "chunks arrive sequentially from the stored server offset");
        receivedBytes = endExclusive;
        return jsonResponse({ ok: true, receivedBytes, totalBytes: file.size });
      }
      if (parsed.pathname === `/api/ai-database/files/uploads/${uploadId}/complete` && method === "POST") {
        completeCalls++;
        assert.equal(receivedBytes, file.size);
        return jsonResponse({ ok: true, file: { filename: file.name } }, 201);
      }
      return jsonResponse({ ok: false, error: `Unexpected request ${method} ${parsed.pathname}` }, 404);
    },
  });
  try {
    const progress = [];
    await assert.rejects(() => uploadAIDatabaseFile(file, "AI_Database_1"), /An upload chunk failed/);
    assert.equal(startCalls, 1);
    assert.equal(browser.storage.length, 1, "the upload-session reference remains available for a retry");

    const result = await uploadAIDatabaseFile(file, "AI_Database_1", { onProgress: value => progress.push(value) });
    assert.equal(result.file.filename, file.name);
    assert.equal(startCalls, 1, "a retry reuses the existing session instead of reserving duplicate quota");
    assert.equal(putCalls, 3, "the failed chunk is resent, followed by the remaining chunk");
    assert.deepEqual(ranges.slice(1), [
      `bytes 0-${AI_DATABASE_UPLOAD_CHUNK_BYTES - 1}/${file.size}`,
      `bytes ${AI_DATABASE_UPLOAD_CHUNK_BYTES}-${file.size - 1}/${file.size}`,
    ]);
    assert.equal(completeCalls, 1);
    assert.equal(browser.storage.length, 0, "a completed session is removed from tab storage");
    assert.equal(progress.at(-1).uploadedBytes, file.size);
  } finally { browser.restore(); }
});
