import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createFileShareHandlers,
  createFileShareStorage,
  encryptFileShareProviderUrl,
  FILE_SHARE_MAX_FILE_BYTES,
  FILE_SHARE_SHARE_TTL_MS,
  FILE_SHARE_UPLOAD_CHUNK_BYTES,
  FILE_SHARE_ID_RE,
  getFileShareConfiguredServers,
  parseFileShareApiKeys,
} from "../functions/_lib/file-share.js";
import { FILE_SHARE_SCHEMA_STATEMENTS } from "../functions/_lib/file-share-db.js";
import { FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES } from "../functions/_lib/file-limits.js";

const DB_KEY = "file-share-test-database-connection-key-0123456789";
const TEST_API_KEYS = "buzzheavier=buzzheavier-test-key-01,gofile.io=gofile-test-token-0001";
const TEST_ENV = Object.freeze({ DATABASE_CONNECTION_KEY: DB_KEY, FILE_SHARE_API_KEYS: TEST_API_KEYS });
const OWNER = Object.freeze({ id: "baf81dc8-5e2d-4dd3-a62f-a0155f5a34d1", username: "file_owner", name: "File Owner" });
const OTHER = Object.freeze({ id: "3c81a6b4-5c2c-4c2a-8e7e-6cda166930cd", username: "other_user", name: "Other User" });

function memoryRepository() {
  const folders = new Map();
  const uploads = new Map();
  const files = new Map();
  const shares = new Map();
  return {
    folders,
    uploads,
    files,
    shares,
    async ensureProviderFolder({ ownerId, provider, providerKey, username, createRemoteFolder }) {
      const key = `${ownerId}:${provider}:${providerKey}`;
      if (!folders.has(key)) folders.set(key, { id: await createRemoteFolder(), username });
      return folders.get(key).id;
    },
    async createUpload(record) {
      const row = {
        id: record.id,
        owner_user_id: record.ownerId,
        provider: record.provider,
        provider_key: record.providerKey,
        provider_folder_id: record.folderId,
        username: record.username,
        filename: record.filename,
        byte_size: record.byteSize,
        content_type: record.contentType,
        total_chunks: record.totalChunks,
        chunk_manifest: [],
        status: "active",
        created_at: new Date(record.createdAt),
        expires_at: new Date(record.expiresAt),
      };
      uploads.set(row.id, row);
      return row;
    },
    async getOwnedUpload(id, ownerId) {
      const row = uploads.get(id);
      return row?.owner_user_id === ownerId ? row : null;
    },
    async reserveChunk({ uploadId, ownerId, index, byteSize, sha256, now }) {
      const row = uploads.get(uploadId);
      if (!row || row.owner_user_id !== ownerId || row.status !== "active") return { missing: true };
      if (Date.parse(row.expires_at) <= now) return { expired: true };
      const expected = Math.min(FILE_SHARE_UPLOAD_CHUNK_BYTES, Number(row.byte_size) - index * FILE_SHARE_UPLOAD_CHUNK_BYTES);
      if (!Number.isInteger(index) || index < 0 || index >= Number(row.total_chunks) || byteSize !== expected) return { invalid: true };
      const existing = row.chunk_manifest.find(chunk => chunk.index === index);
      if (existing?.status === "ready") return existing.sha256 === sha256 ? { alreadyStored: true, chunk: existing } : { conflict: true };
      if (existing?.status === "uploading" && existing.leaseUntil > now) return { inProgress: true };
      row.chunk_manifest = row.chunk_manifest.filter(chunk => chunk.index !== index);
      row.chunk_manifest.push({ index, byteSize, sha256, status: "uploading", leaseUntil: now + 120_000 });
      return { session: row, reservation: row.chunk_manifest.at(-1) };
    },
    async finishChunk({ uploadId, ownerId, index, sha256, providerObject }) {
      const row = uploads.get(uploadId);
      if (!row || row.owner_user_id !== ownerId || row.status !== "active") return false;
      const chunk = row.chunk_manifest.find(item => item.index === index);
      if (!chunk || chunk.status !== "uploading" || chunk.sha256 !== sha256) return false;
      Object.assign(chunk, providerObject, { status: "ready", leaseUntil: undefined });
      return true;
    },
    async releaseChunk({ uploadId, ownerId, index, sha256 }) {
      const row = uploads.get(uploadId);
      if (!row || row.owner_user_id !== ownerId) return false;
      const count = row.chunk_manifest.length;
      row.chunk_manifest = row.chunk_manifest.filter(item => !(item.index === index && item.status === "uploading" && item.sha256 === sha256));
      return count !== row.chunk_manifest.length;
    },
    async completeUpload({ uploadId, ownerId, fileId, now }) {
      const row = uploads.get(uploadId);
      if (!row || row.owner_user_id !== ownerId || row.status !== "active") return { missing: true };
      if (Date.parse(row.expires_at) <= now) return { expired: true };
      const chunks = [...row.chunk_manifest].filter(chunk => chunk.status === "ready").sort((a, b) => a.index - b.index);
      if (chunks.length !== row.total_chunks || chunks.some((chunk, index) => chunk.index !== index)
        || chunks.reduce((sum, chunk) => sum + chunk.byteSize, 0) !== Number(row.byte_size)) return { incomplete: true };
      const file = {
        id: fileId,
        owner_user_id: ownerId,
        username: row.username,
        provider: row.provider,
        provider_key: row.provider_key,
        provider_folder_id: row.provider_folder_id,
        filename: row.filename,
        byte_size: row.byte_size,
        content_type: row.content_type,
        chunk_manifest: structuredClone(chunks),
        status: "ready",
        created_at: new Date(now),
        shares: [],
      };
      files.set(file.id, file);
      uploads.delete(uploadId);
      return { file };
    },
    async deleteUpload(id, ownerId) {
      const row = uploads.get(id);
      if (!row || row.owner_user_id !== ownerId) return false;
      uploads.delete(id);
      return true;
    },
    async listFiles(ownerId) {
      return [...files.values()].filter(file => file.owner_user_id === ownerId).sort((a, b) => b.created_at - a.created_at);
    },
    async getOwnerFile(id, ownerId) {
      const file = files.get(id);
      return file?.owner_user_id === ownerId && file.status === "ready" ? file : null;
    },
    async createShare(record) {
      const file = files.get(record.fileId);
      if (!file || file.owner_user_id !== record.ownerId || file.status !== "ready") return null;
      const share = {
        id: record.id,
        file_id: record.fileId,
        owner_user_id: record.ownerId,
        password_hash: record.passwordHash,
        created_at: new Date(record.createdAt),
        expires_at: new Date(record.expiresAt),
        revoked_at: null,
      };
      shares.set(share.id, share);
      file.shares.push(share);
      return share;
    },
    async getPublicShare(id) {
      const share = shares.get(id);
      const file = share ? files.get(share.file_id) : null;
      if (!share || !file) return null;
      return {
        share_id: share.id,
        file_id: share.file_id,
        owner_user_id: share.owner_user_id,
        password_hash: share.password_hash,
        share_created_at: share.created_at,
        share_expires_at: share.expires_at,
        revoked_at: share.revoked_at,
        file_record_id: file.id,
        provider: file.provider,
        provider_key: file.provider_key,
        provider_folder_id: file.provider_folder_id,
        filename: file.filename,
        byte_size: file.byte_size,
        content_type: file.content_type,
        chunk_manifest: file.chunk_manifest,
        file_status: file.status,
      };
    },
    async revokeShare(id, ownerId, now) {
      const row = shares.get(id);
      if (!row || row.owner_user_id !== ownerId) return null;
      row.revoked_at ||= new Date(now);
      return row;
    },
    async beginDeleteFile(id, ownerId) {
      const row = files.get(id);
      if (!row || row.owner_user_id !== ownerId) return null;
      row.status = "deleting";
      return row;
    },
    async finishDeleteFile(id, ownerId) {
      const row = files.get(id);
      if (!row || row.owner_user_id !== ownerId) return false;
      files.delete(id);
      for (const [shareId, share] of shares) if (share.file_id === id) shares.delete(shareId);
      return true;
    },
  };
}

function memoryStorage() {
  const objects = new Map();
  let nextId = 0;
  return {
    objects,
    async ensureProviderFolder(user, provider, providerKey) { return `${provider}-${providerKey}-folder-${user.id}`; },
    async uploadChunk({ uploadId, index, bytes }) {
      const providerId = `chunk-${++nextId}`;
      objects.set(providerId, new Uint8Array(bytes));
      return { providerId, objectName: `${uploadId}-${index}.bin` };
    },
    async deleteObjects(_provider, _providerKey, chunks) {
      for (const chunk of chunks) objects.delete(chunk.providerId);
      return true;
    },
    async downloadChunk(_provider, _providerKey, chunk) { return new Uint8Array(objects.get(chunk.providerId) || []); },
  };
}

function requestFor(path, { method = "GET", body, user = OWNER, origin = "https://files.example", contentType = "application/json", headers = {} } = {}) {
  const requestHeaders = new Headers({ ...headers });
  if (user) requestHeaders.set("x-test-user", user.id);
  if (origin) requestHeaders.set("origin", origin);
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) requestHeaders.set("sec-fetch-site", "same-origin");
  let requestBody = body;
  if (body !== undefined && typeof body !== "string" && !(body instanceof Uint8Array) && !(body instanceof ArrayBuffer)) {
    requestHeaders.set("content-type", contentType);
    requestBody = JSON.stringify(body);
  } else if (body instanceof Uint8Array || body instanceof ArrayBuffer) requestHeaders.set("content-type", contentType);
  return new Request(`https://files.example/api/file-share${path}`, {
    method,
    headers: requestHeaders,
    ...(requestBody !== undefined ? { body: requestBody } : {}),
  });
}

function createTestHandlers({ user = OWNER, repository = memoryRepository(), storage = memoryStorage(), now = 1_800_000_000_000 } = {}) {
  const userById = new Map([[OWNER.id, OWNER], [OTHER.id, OTHER]]);
  const implementation = createFileShareHandlers({
    repository,
    storage,
    getUserImpl: async request => {
      const id = request.headers.get("x-test-user");
      return user === null || !id ? null : userById.get(id) || null;
    },
    hashPasswordImpl: async password => `scrypt$test$${createHash("sha256").update(password).digest("hex")}`,
    verifyPasswordImpl: async (password, value) => value === `scrypt$test$${createHash("sha256").update(password).digest("hex")}`,
    consumeRateLimitImpl: async () => ({ limited: false, retryAfterSeconds: 0 }),
    nowImpl: () => now,
  });
  const handlers = Object.freeze({
    dispatch: (request, env, parts, method) => implementation.dispatch(request, { ...TEST_ENV, ...(env || {}) }, parts, method),
  });
  return { handlers, repository, storage, now };
}

async function jsonResult(response) {
  return { response, data: await response.json().catch(() => ({})) };
}

async function createCompletedFile({ handlers }, {
  content = "stored file bytes",
  contentType = "text/plain",
  provider = "buzzheavier",
  providerKey = provider === "gofile" ? "gofile.io" : "buzzheavier",
} = {}) {
  const bytes = new TextEncoder().encode(content);
  const started = await jsonResult(await handlers.dispatch(requestFor("/uploads", {
    method: "POST",
    body: { provider, providerKey, filename: "report.txt", size: bytes.byteLength, contentType },
  }), TEST_ENV, ["uploads"], "POST"));
  assert.equal(started.response.status, 201);
  const uploadId = started.data.upload.id;
  const uploaded = await jsonResult(await handlers.dispatch(requestFor(`/uploads/${uploadId}/chunks/0`, {
    method: "PUT", body: bytes, contentType: "application/octet-stream",
  }), TEST_ENV, ["uploads", uploadId, "chunks", "0"], "PUT"));
  assert.equal(uploaded.response.status, 200);
  const completed = await jsonResult(await handlers.dispatch(requestFor(`/uploads/${uploadId}/complete`, {
    method: "POST", body: {},
  }), TEST_ENV, ["uploads", uploadId, "complete"], "POST"));
  assert.equal(completed.response.status, 201);
  return { file: completed.data.file, bytes };
}

test("File Share schema stores provider IDs and manifests, migrates named provider keys, and never stores file bytes", () => {
  const sql = FILE_SHARE_SCHEMA_STATEMENTS.join("\n");
  assert.match(sql, /nish_file_share_provider_folders/);
  assert.match(sql, /nish_file_share_uploads/);
  assert.match(sql, /nish_file_share_files/);
  assert.match(sql, /nish_file_share_links/);
  assert.match(sql, /chunk_manifest JSONB/);
  assert.match(sql, /provider_key TEXT NOT NULL/);
  assert.match(sql, /PRIMARY KEY\(owner_user_id,provider,provider_key\)/);
  assert.match(sql, /ALTER COLUMN provider_key SET NOT NULL/);
  assert.match(sql, /password_hash TEXT/);
  assert.doesNotMatch(sql, /\bBYTEA\b|file_bytes|content_bytes|blob_data/i);
  assert.equal(FILE_SHARE_MAX_FILE_BYTES, 45 * 1024 * 1024);
  assert.equal(FILE_SHARE_UPLOAD_CHUNK_BYTES, 3 * 1024 * 1024);
  assert.equal(FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES, FILE_SHARE_UPLOAD_CHUNK_BYTES);
  assert.equal(Math.ceil(FILE_SHARE_MAX_FILE_BYTES / FILE_SHARE_UPLOAD_CHUNK_BYTES), 15);
});

test("FILE_SHARE_API_KEYS accepts repeatable named aliases without exposing secrets in the server list", () => {
  const raw = "buzzheavier=bh-token-0001,buzzheavier2=bh-token-0002,gofile.io=gofile-token-0001,gofile.io2=gofile-token-0002";
  const parsed = parseFileShareApiKeys(raw);
  assert.deepEqual(parsed.map(({ key, provider }) => ({ key, provider })), [
    { key: "buzzheavier", provider: "buzzheavier" },
    { key: "buzzheavier2", provider: "buzzheavier" },
    { key: "gofile.io", provider: "gofile" },
    { key: "gofile.io2", provider: "gofile" },
  ]);
  assert.equal(parsed[1].token, "bh-token-0002");
  const servers = getFileShareConfiguredServers({ FILE_SHARE_API_KEYS: raw });
  assert.deepEqual(servers.map(({ key, provider }) => ({ key, provider })), parsed.map(({ key, provider }) => ({ key, provider })));
  assert.deepEqual(servers.map(server => server.label), ["Server 1", "Server 2", "Server 3", "Server 4"]);
  assert.doesNotMatch(JSON.stringify(servers.map(server => server.label)), /buzzheavier|gofile\.io|bh-token|gofile-token/i);
  assert.equal(parseFileShareApiKeys("buzzheavier=short").length, 0);
  const named = parseFileShareApiKeys("buzzheavier-work=bh-work-token-01,gofile.io-backup=gofile-backup-token-01");
  assert.deepEqual(named.map(({ key, provider }) => ({ key, provider })), [
    { key: "buzzheavier-work", provider: "buzzheavier" },
    { key: "gofile.io-backup", provider: "gofile" },
  ]);
  const manyAccounts = Array.from({ length: 3_000 }, (_, index) => `buzzheavier-${index}=account-token-${index}-secret`).join(",");
  assert.ok(manyAccounts.length > 64 * 1024);
  assert.equal(parseFileShareApiKeys(manyAccounts).length, 3_000);
  const duplicates = parseFileShareApiKeys("buzzheavier=valid-token-001,buzzheavier=valid-token-002");
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].token, "valid-token-001");
});

test("unauthenticated users cannot start uploads", async () => {
  const state = createTestHandlers({ user: null });
  const result = await jsonResult(await state.handlers.dispatch(requestFor("/uploads", {
    method: "POST", body: { provider: "buzzheavier", providerKey: "buzzheavier", filename: "x.txt", size: 1 }, user: null,
  }), TEST_ENV, ["uploads"], "POST"));
  assert.equal(result.response.status, 401);
  assert.equal(result.data.code, "FILE_SHARE_SIGN_IN_REQUIRED");
  assert.equal(state.repository.uploads.size, 0);
});

test("uploads accept 45 MiB, reject larger files, and do not impose an app file-count cap", async () => {
  const state = createTestHandlers();
  const oversized = await jsonResult(await state.handlers.dispatch(requestFor("/uploads", {
    method: "POST", body: { provider: "buzzheavier", providerKey: "buzzheavier", filename: "big.bin", size: FILE_SHARE_MAX_FILE_BYTES + 1 },
  }), TEST_ENV, ["uploads"], "POST"));
  assert.equal(oversized.response.status, 413);
  assert.equal(state.repository.uploads.size, 0);

  const accepted = await jsonResult(await state.handlers.dispatch(requestFor("/uploads", {
    method: "POST", body: { provider: "buzzheavier", providerKey: "buzzheavier", filename: "max.bin", size: FILE_SHARE_MAX_FILE_BYTES },
  }), TEST_ENV, ["uploads"], "POST"));
  assert.equal(accepted.response.status, 201);
  assert.equal(accepted.data.upload.totalChunks, 15);
  assert.equal(accepted.data.upload.chunkSize, FILE_SHARE_UPLOAD_CHUNK_BYTES);
  for (let index = 0; index < 32; index++) {
    const result = await state.handlers.dispatch(requestFor("/uploads", {
      method: "POST", body: { provider: "buzzheavier", providerKey: "buzzheavier", filename: `file-${index}.txt`, size: 1 },
    }), TEST_ENV, ["uploads"], "POST");
    assert.equal(result.status, 201);
  }
  assert.equal(state.repository.uploads.size, 33);
});

test("each configured key gets a distinct selectable folder and the owner API returns safe server options", async () => {
  const state = createTestHandlers();
  const env = { ...TEST_ENV, FILE_SHARE_API_KEYS: `${TEST_API_KEYS},buzzheavier2=buzzheavier-second-key-01,gofile.io2=gofile-second-token-0001` };
  const starts = [];
  for (const [provider, providerKey] of [["buzzheavier", "buzzheavier"], ["buzzheavier", "buzzheavier2"], ["gofile", "gofile.io"], ["gofile", "gofile.io2"]]) {
    const result = await jsonResult(await state.handlers.dispatch(requestFor("/uploads", {
      method: "POST", body: { provider, providerKey, filename: `${providerKey}.txt`, size: 1 },
    }), env, ["uploads"], "POST"));
    assert.equal(result.response.status, 201);
    starts.push(state.repository.uploads.get(result.data.upload.id));
  }
  assert.deepEqual(starts.map(row => row.provider_key), ["buzzheavier", "buzzheavier2", "gofile.io", "gofile.io2"]);
  assert.equal(new Set(starts.map(row => row.provider_folder_id)).size, 4);
  const listed = await jsonResult(await state.handlers.dispatch(requestFor("/"), env, [], "GET"));
  assert.equal(listed.response.status, 200);
  assert.deepEqual(listed.data.servers.map(server => server.key), ["buzzheavier", "gofile.io", "buzzheavier2", "gofile.io2"]);
  assert.doesNotMatch(JSON.stringify(listed.data.servers), /test-key|test-token/);
});

test("uploads complete as logical files, list their selected key, and public links return verified bytes", async () => {
  const state = createTestHandlers();
  const { file, bytes } = await createCompletedFile(state);
  assert.equal(file.filename, "report.txt");
  assert.equal(file.provider, "buzzheavier");
  assert.equal(file.providerKey, "buzzheavier");
  assert.equal(state.repository.uploads.size, 0);
  assert.equal(state.repository.files.size, 1);
  const manifest = state.repository.files.get(file.id).chunk_manifest;
  assert.equal(manifest.length, 1);
  assert.equal(manifest[0].sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(manifest[0].byteSize, bytes.byteLength);
  assert.equal("bytes" in manifest[0], false);

  const ownerList = await jsonResult(await state.handlers.dispatch(requestFor("/"), TEST_ENV, [], "GET"));
  assert.equal(ownerList.response.status, 200);
  assert.equal(ownerList.data.files[0].provider, "buzzheavier");
  assert.equal(ownerList.data.files[0].providerKey, "buzzheavier");
  assert.doesNotMatch(JSON.stringify(ownerList.data), /provider_folder|chunk_manifest|providerId/);

  const created = await jsonResult(await state.handlers.dispatch(requestFor(`/files/${file.id}/shares`, {
    method: "POST", body: { password: "" },
  }), TEST_ENV, ["files", file.id, "shares"], "POST"));
  assert.equal(created.response.status, 201);
  assert.equal(Date.parse(created.data.share.expiresAt) - Date.parse(created.data.share.createdAt), FILE_SHARE_SHARE_TTL_MS);
  assert.equal(FILE_SHARE_ID_RE.test(created.data.share.id), true);
  assert.equal(created.data.share.requiresPassword, false);

  const publicResult = await jsonResult(await state.handlers.dispatch(requestFor(`/shares/${created.data.share.id}`), TEST_ENV, ["shares", created.data.share.id], "GET"));
  assert.equal(publicResult.response.status, 200);
  assert.equal(publicResult.data.share.filename, "report.txt");
  assert.equal(publicResult.data.share.canDownload, true);
  assert.doesNotMatch(JSON.stringify(publicResult.data), /providerId|provider_folder|chunk_manifest|password_hash/);

  const download = await state.handlers.dispatch(requestFor(`/shares/${created.data.share.id}/download`), TEST_ENV, ["shares", created.data.share.id, "download"], "GET");
  assert.equal(download.status, 200);
  assert.match(download.headers.get("content-disposition"), /filename="report.txt"/);
  assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);
});

test("public downloads report a sanitized provider failure before opening a broken response stream", async () => {
  const state = createTestHandlers();
  const { file } = await createCompletedFile(state);
  const created = await jsonResult(await state.handlers.dispatch(requestFor(`/files/${file.id}/shares`, {
    method: "POST", body: {},
  }), TEST_ENV, ["files", file.id, "shares"], "POST"));
  state.storage.downloadChunk = async () => { throw new Error("provider response included a secret URL"); };

  const result = await jsonResult(await state.handlers.dispatch(requestFor(`/shares/${created.data.share.id}/download`),
    TEST_ENV, ["shares", created.data.share.id, "download"], "GET"));
  assert.equal(result.response.status, 502);
  assert.equal(result.data.code, "FILE_SHARE_PROVIDER_UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(result.data), /secret URL|buzzheavier|gofile/i);
});

test("small-file recovery rejects files above 3 MiB before reading provider chunks for owners and shares", async () => {
  const state = createTestHandlers();
  const { file } = await createCompletedFile(state);
  const created = await jsonResult(await state.handlers.dispatch(requestFor(`/files/${file.id}/shares`, {
    method: "POST", body: {},
  }), TEST_ENV, ["files", file.id, "shares"], "POST"));
  state.repository.files.get(file.id).byte_size = FILE_SHARE_UPLOAD_CHUNK_BYTES + 1;
  let providerReads = 0;
  state.storage.downloadChunk = async () => {
    providerReads++;
    return new Uint8Array([0x31]);
  };

  for (const [path, parts] of [
    [`/files/${file.id}/download?smallFallback=1`, ["files", file.id, "download"]],
    [`/shares/${created.data.share.id}/download?smallFallback=1`, ["shares", created.data.share.id, "download"]],
  ]) {
    const result = await jsonResult(await state.handlers.dispatch(requestFor(path), TEST_ENV, parts, "GET"));
    assert.equal(result.response.status, 413);
    assert.equal(result.data.code, "FILE_SHARE_SMALL_FALLBACK_SIZE_EXCEEDED");
    assert.match(result.data.error, /3 MiB/);
  }
  assert.equal(providerReads, 0);
});

test("owner file downloads authenticate ownership and stream verified bytes through the provider adapter", async () => {
  const state = createTestHandlers();
  const { file, bytes } = await createCompletedFile(state, { content: "private owner bytes" });
  const path = `/files/${file.id}/download`;
  const parts = ["files", file.id, "download"];

  const anonymous = await state.handlers.dispatch(requestFor(path, { user: null }), TEST_ENV, parts, "GET");
  assert.equal(anonymous.status, 401);
  const anotherOwner = await state.handlers.dispatch(requestFor(path, { user: OTHER }), TEST_ENV, parts, "GET");
  assert.equal(anotherOwner.status, 404);

  const download = await state.handlers.dispatch(requestFor(path), TEST_ENV, parts, "GET");
  assert.equal(download.status, 200);
  assert.match(download.headers.get("content-disposition"), /^attachment; filename="report\.txt"/);
  assert.equal(download.headers.get("content-length"), String(bytes.byteLength));
  assert.match(download.headers.get("cache-control"), /private, no-store/);
  assert.doesNotMatch(download.headers.get("content-disposition"), /buzzheavier|gofile|provider/i);
  assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);
});

test("owner open links use sandboxed inline responses without bypassing authentication", async () => {
  const state = createTestHandlers();
  const { file, bytes } = await createCompletedFile(state, { content: "<script>alert(1)</script>", contentType: "text/html" });
  const path = `/files/${file.id}/download?inline=1`;
  const response = await state.handlers.dispatch(requestFor(path), TEST_ENV, ["files", file.id, "download"], "GET");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-disposition"), /^inline; filename="report\.txt"/);
  assert.match(response.headers.get("content-security-policy"), /sandbox/);
  assert.match(response.headers.get("content-security-policy"), /default-src 'none'/);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);

  const anonymous = await state.handlers.dispatch(requestFor(path, { user: null }), TEST_ENV, ["files", file.id, "download"], "GET");
  assert.equal(anonymous.status, 401);
});

test("download chunk responses preserve owner and password-share authorization with fixed-size metadata", async () => {
  const state = createTestHandlers();
  const { file, bytes } = await createCompletedFile(state, { content: "verified chunk bytes" });
  const ownerPath = `/files/${file.id}/download?inline=1&chunk=0`;
  const ownerParts = ["files", file.id, "download"];
  const ownerChunk = await state.handlers.dispatch(requestFor(ownerPath), TEST_ENV, ownerParts, "GET");
  assert.equal(ownerChunk.status, 200);
  assert.equal(ownerChunk.headers.get("x-nish-file-share-chunk-index"), "0");
  assert.equal(ownerChunk.headers.get("x-nish-file-share-chunk-count"), "1");
  assert.equal(ownerChunk.headers.get("x-nish-file-share-total-size"), String(bytes.byteLength));
  assert.equal(ownerChunk.headers.get("content-length"), String(bytes.byteLength));
  assert.match(ownerChunk.headers.get("content-disposition"), /^inline;/);
  assert.deepEqual(new Uint8Array(await ownerChunk.arrayBuffer()), bytes);

  const anonymous = await state.handlers.dispatch(requestFor(ownerPath, { user: null }), TEST_ENV, ownerParts, "GET");
  assert.equal(anonymous.status, 401);
  const anotherOwner = await state.handlers.dispatch(requestFor(ownerPath, { user: OTHER }), TEST_ENV, ownerParts, "GET");
  assert.equal(anotherOwner.status, 404);
  const invalidChunk = await state.handlers.dispatch(requestFor(`/files/${file.id}/download?chunk=20`), TEST_ENV, ownerParts, "GET");
  assert.equal(invalidChunk.status, 404);

  const created = await jsonResult(await state.handlers.dispatch(requestFor(`/files/${file.id}/shares`, {
    method: "POST", body: { password: "correct-horse" },
  }), TEST_ENV, ["files", file.id, "shares"], "POST"));
  const shareId = created.data.share.id;
  const sharePath = `/shares/${shareId}/download?chunk=0`;
  const shareParts = ["shares", shareId, "download"];
  const lockedChunk = await jsonResult(await state.handlers.dispatch(requestFor(sharePath), TEST_ENV, shareParts, "GET"));
  assert.equal(lockedChunk.response.status, 401);
  assert.equal(lockedChunk.data.code, "FILE_SHARE_PASSWORD_REQUIRED");

  const unlocked = await state.handlers.dispatch(requestFor(`/shares/${shareId}/unlock`, {
    method: "POST", body: { password: "correct-horse" },
  }), TEST_ENV, ["shares", shareId, "unlock"], "POST");
  const cookiePair = unlocked.headers.get("set-cookie").split(";", 1)[0];
  const publicChunk = await state.handlers.dispatch(requestFor(sharePath, { headers: { cookie: cookiePair } }), TEST_ENV, shareParts, "GET");
  assert.equal(publicChunk.status, 200);
  assert.equal(publicChunk.headers.get("x-nish-file-share-chunk-count"), "1");
  assert.deepEqual(new Uint8Array(await publicChunk.arrayBuffer()), bytes);
});

test("passwords are hashed, rate-limited, and unlock a scoped HttpOnly download cookie", async () => {
  const state = createTestHandlers();
  const { file, bytes } = await createCompletedFile(state, { content: "locked content" });
  const created = await jsonResult(await state.handlers.dispatch(requestFor(`/files/${file.id}/shares`, {
    method: "POST", body: { password: "correct-horse" },
  }), TEST_ENV, ["files", file.id, "shares"], "POST"));
  assert.equal(created.response.status, 201);
  const stored = state.repository.shares.get(created.data.share.id);
  assert.notEqual(stored.password_hash, "correct-horse");
  assert.doesNotMatch(JSON.stringify(stored), /correct-horse/);

  const lockedDownload = await state.handlers.dispatch(requestFor(`/shares/${created.data.share.id}/download`), TEST_ENV, ["shares", created.data.share.id, "download"], "GET");
  assert.equal(lockedDownload.status, 401);

  const wrong = await jsonResult(await state.handlers.dispatch(requestFor(`/shares/${created.data.share.id}/unlock`, {
    method: "POST", body: { password: "wrong-password" },
  }), TEST_ENV, ["shares", created.data.share.id, "unlock"], "POST"));
  assert.equal(wrong.response.status, 401);
  assert.equal(wrong.data.code, "FILE_SHARE_PASSWORD_INCORRECT");

  const unlocked = await state.handlers.dispatch(requestFor(`/shares/${created.data.share.id}/unlock`, {
    method: "POST", body: { password: "correct-horse" },
  }), TEST_ENV, ["shares", created.data.share.id, "unlock"], "POST");
  assert.equal(unlocked.status, 200);
  const setCookie = unlocked.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, new RegExp(`Path=/api/file-share/shares/${created.data.share.id}`));
  assert.doesNotMatch(setCookie, /correct-horse/);
  const cookiePair = setCookie.split(";", 1)[0];

  const metadata = await jsonResult(await state.handlers.dispatch(requestFor(`/shares/${created.data.share.id}`, {
    headers: { cookie: cookiePair },
  }), TEST_ENV, ["shares", created.data.share.id], "GET"));
  assert.equal(metadata.data.share.canDownload, true);
  const download = await state.handlers.dispatch(requestFor(`/shares/${created.data.share.id}/download`, {
    headers: { cookie: cookiePair },
  }), TEST_ENV, ["shares", created.data.share.id, "download"], "GET");
  assert.equal(download.status, 200);
  assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);
});

test("owners can revoke links and delete files, while other accounts cannot", async () => {
  const state = createTestHandlers();
  const { file } = await createCompletedFile(state);
  const created = await jsonResult(await state.handlers.dispatch(requestFor(`/files/${file.id}/shares`, {
    method: "POST", body: {},
  }), TEST_ENV, ["files", file.id, "shares"], "POST"));
  const shareId = created.data.share.id;

  const otherRevoke = await state.handlers.dispatch(requestFor(`/shares/${shareId}`, { method: "DELETE", user: OTHER }), TEST_ENV, ["shares", shareId], "DELETE");
  assert.equal(otherRevoke.status, 404);
  const active = await state.handlers.dispatch(requestFor(`/shares/${shareId}`), TEST_ENV, ["shares", shareId], "GET");
  assert.equal(active.status, 200);

  const revoked = await state.handlers.dispatch(requestFor(`/shares/${shareId}`, { method: "DELETE" }), TEST_ENV, ["shares", shareId], "DELETE");
  assert.equal(revoked.status, 200);
  const unavailable = await state.handlers.dispatch(requestFor(`/shares/${shareId}`), TEST_ENV, ["shares", shareId], "GET");
  assert.equal(unavailable.status, 404);

  const otherDelete = await state.handlers.dispatch(requestFor(`/files/${file.id}`, { method: "DELETE", user: OTHER }), TEST_ENV, ["files", file.id], "DELETE");
  assert.equal(otherDelete.status, 404);
  assert.equal(state.repository.files.size, 1);

  const deleted = await state.handlers.dispatch(requestFor(`/files/${file.id}`, { method: "DELETE" }), TEST_ENV, ["files", file.id], "DELETE");
  assert.equal(deleted.status, 200);
  assert.equal(state.repository.files.size, 0);
  assert.equal(state.storage.objects.size, 0);
});

test("mutating routes require same-origin requests", async () => {
  const state = createTestHandlers();
  const response = await state.handlers.dispatch(requestFor("/uploads", {
    method: "POST", body: { provider: "buzzheavier", providerKey: "buzzheavier", filename: "x.txt", size: 3 }, origin: "https://attacker.example",
  }), TEST_ENV, ["uploads"], "POST");
  assert.equal(response.status, 403);
  assert.equal(state.repository.uploads.size, 0);
});

test("GoFile uses authenticated content links so uploads do not require Premium direct-link creation", async () => {
  const bytes = new TextEncoder().encode("GoFile chunk bytes");
  const calls = [];
  const selectedToken = "gofile-account-token-example";
  const env = { FILE_SHARE_API_KEYS: `gofile.io=gofile-account-primary-token,gofile.io2=${selectedToken}`, DATABASE_CONNECTION_KEY: DB_KEY };
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url: url.href, method: init.method || "GET", headers: new Headers(init.headers || {}), body: init.body });
    if (url.pathname === "/accounts/getid") return Response.json({ status: "ok", data: { id: "account-id-01" } });
    if (url.pathname === "/accounts/account-id-01") return Response.json({ status: "ok", data: { rootFolder: "root-folder-01" } });
    if (url.pathname === "/contents/createFolder") return Response.json({ status: "ok", data: { id: "private-folder-01", code: "public-code" } });
    if (url.hostname === "upload.gofile.io" && url.pathname === "/uploadfile") {
      const form = init.body;
      assert.equal(form.get("folderId"), "private-folder-01");
      assert.equal(form.get("token"), null);
      assert.equal(form.get("file").name, "nish-test-upload-chunk-00.bin");
      assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${selectedToken}`);
      return Response.json({ status: "ok", data: { id: "stored-object-01" } });
    }
    if (url.pathname === "/contents/stored-object-01") {
      assert.equal(init.method || "GET", "GET");
      assert.match(url.search, /page=1/);
      assert.match(url.search, /pageSize=1/);
      return Response.json({ status: "ok", data: { id: "stored-object-01", link: "https://store.gofile.io/download/stored-object-01?secret=hidden" } });
    }
    if (url.pathname === "/contents" && init.method === "DELETE") {
      assert.deepEqual(JSON.parse(init.body), { contentsId: "stored-object-01" });
      return Response.json({ status: "ok", data: {} });
    }
    if (url.hostname === "store.gofile.io" && url.pathname === "/download/stored-object-01") {
      const downloadHeaders = new Headers(init.headers);
      assert.equal(downloadHeaders.get("authorization"), `Bearer ${selectedToken}`);
      assert.equal(downloadHeaders.get("cookie"), `accountToken=${selectedToken}`);
      return new Response(bytes);
    }
    throw new Error(`Unexpected mock request: ${url.href}`);
  };
  const storage = createFileShareStorage({
    repository: { ensureProviderFolder: async ({ createRemoteFolder }) => createRemoteFolder() },
    fetchImpl,
  });
  const folderId = await storage.ensureProviderFolder({ id: OWNER.id, username: "file_owner" }, "gofile", "gofile.io2", env);
  assert.equal(folderId, "private-folder-01");
  const folderBody = JSON.parse(calls.find(call => call.url.endsWith("/contents/createFolder")).body);
  assert.deepEqual(folderBody, { parentFolderId: "root-folder-01", folderName: "file_owner", public: false });
  assert.equal(calls.find(call => call.url.endsWith("/accounts/getid")).headers.get("authorization"), `Bearer ${selectedToken}`);
  assert.equal(calls.some(call => call.url.includes("/servers") || call.url.includes("/getServer")), false);

  const uploaded = await storage.uploadChunk({ provider: "gofile", providerKey: "gofile.io2", folderId, uploadId: "test-upload", index: 0, bytes, env });
  assert.equal(uploaded.providerId, "stored-object-01");
  assert.ok(uploaded.directUrlCipher.startsWith("v1."));
  assert.equal(calls.some(call => call.url.includes("/directlinks")), false);
  assert.doesNotMatch(uploaded.directUrlCipher, /gofile\.io|secret=hidden|gofile-account-token-example/);
  const downloaded = await storage.downloadChunk("gofile", "gofile.io2", { ...uploaded, byteSize: bytes.byteLength }, env);
  assert.deepEqual(downloaded, bytes);
  await storage.deleteObjects("gofile", "gofile.io2", [{ ...uploaded, status: "ready" }], env);
  const accountRequests = calls.filter(call => ["api.gofile.io", "upload.gofile.io"].includes(new URL(call.url).hostname));
  assert.ok(accountRequests.length >= 6);
  assert.ok(accountRequests.every(call => call.headers.get("authorization") === `Bearer ${selectedToken}`));
});

test("Server 2 GoFile upload survives provider rate limits, completes one private file, and downloads its verified bytes", async () => {
  const bytes = new TextEncoder().encode("%PDF-1.7\nprivate Server 2 PDF fixture\n");
  const calls = [];
  const waits = [];
  const token = "gofile-second-account-token";
  const env = {
    FILE_SHARE_API_KEYS: `buzzheavier=buzz-primary-account-token,gofile.io2=${token}`,
    DATABASE_CONNECTION_KEY: DB_KEY,
  };
  let uploadAttempts = 0;
  let contentMetadataAttempts = 0;
  const contentUrl = "https://store.gofile.io/download/direct/direct-link-02/part.pdf";
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers || {});
    calls.push({ url: url.href, method: init.method || "GET", headers, body: init.body });
    if (url.pathname === "/accounts/getid") return Response.json({ status: "ok", data: { id: "account-id-02" } });
    if (url.pathname === "/accounts/account-id-02") return Response.json({ status: "ok", data: { rootFolder: "root-folder-02" } });
    if (url.pathname === "/contents/createFolder") {
      assert.equal(headers.get("authorization"), `Bearer ${token}`);
      return Response.json({ status: "ok", data: { id: "private-folder-02" } });
    }
    if (url.hostname === "upload.gofile.io" && url.pathname === "/uploadfile") {
      uploadAttempts++;
      assert.equal(headers.get("authorization"), `Bearer ${token}`);
      assert.equal(init.body.get("folderId"), "private-folder-02");
      assert.match(init.body.get("file").name, /^nish-[0-9a-f-]{36}-chunk-00\.bin$/i);
      if (uploadAttempts === 1) {
        return Response.json({ status: "error-rateLimit" }, { status: 200 });
      }
      return Response.json({ status: "ok", data: { id: "stored-server2-file-02" } });
    }
    if (url.pathname === "/contents/stored-server2-file-02") {
      contentMetadataAttempts++;
      assert.equal(headers.get("authorization"), `Bearer ${token}`);
      if (contentMetadataAttempts === 1) {
        return Response.json({ status: "error-rateLimit" }, { status: 429, headers: { "retry-after": "0" } });
      }
      return Response.json({ status: "ok", data: { id: "stored-server2-file-02", link: contentUrl } });
    }
    if (url.pathname === "/contents/stored-server2-file-02/directlinks") {
      assert.fail("The ordinary authenticated content link should avoid Premium direct-link creation.");
    }
    if (url.hostname === "store.gofile.io" && url.pathname === "/download/direct/direct-link-02/part.pdf") return new Response(bytes);
    throw new Error(`Unexpected mock request: ${url.href} ${init.method || "GET"}`);
  };

  const repository = memoryRepository();
  const storage = createFileShareStorage({
    repository,
    fetchImpl,
    sleepImpl: async milliseconds => waits.push(milliseconds),
  });
  const state = createTestHandlers({ repository, storage });
  const started = await jsonResult(await state.handlers.dispatch(requestFor("/uploads", {
    method: "POST",
    body: {
      provider: "gofile",
      providerKey: "gofile.io2",
      filename: "Scan documents20261231_173836.pdf",
      size: bytes.byteLength,
      contentType: "application/pdf",
    },
  }), env, ["uploads"], "POST"));
  assert.equal(started.response.status, 201);
  const uploadId = started.data.upload.id;
  assert.equal(repository.uploads.get(uploadId).provider_key, "gofile.io2");

  const chunk = await jsonResult(await state.handlers.dispatch(requestFor(`/uploads/${uploadId}/chunks/0`, {
    method: "PUT",
    body: bytes,
    contentType: "application/octet-stream",
  }), env, ["uploads", uploadId, "chunks", "0"], "PUT"));
  assert.equal(chunk.response.status, 200);
  assert.deepEqual(chunk.data, { ok: true, index: 0, alreadyStored: false });

  const completed = await jsonResult(await state.handlers.dispatch(requestFor(`/uploads/${uploadId}/complete`, {
    method: "POST",
    body: {},
  }), env, ["uploads", uploadId, "complete"], "POST"));
  assert.equal(completed.response.status, 201);
  assert.equal(completed.data.file.provider, "gofile");
  assert.equal(completed.data.file.providerKey, "gofile.io2");
  assert.equal(repository.uploads.size, 0);
  assert.equal(repository.files.size, 1);
  assert.equal(uploadAttempts, 2);
  assert.equal(contentMetadataAttempts, 2);
  assert.deepEqual(waits, [250, 100]);

  const privateDownload = await state.handlers.dispatch(requestFor(`/files/${completed.data.file.id}/download`), env, ["files", completed.data.file.id, "download"], "GET");
  assert.equal(privateDownload.status, 200);
  assert.equal(privateDownload.headers.get("content-type"), "application/pdf");
  assert.deepEqual(new Uint8Array(await privateDownload.arrayBuffer()), bytes);
  assert.equal(calls.some(call => new URL(call.url).hostname.includes("buzzheavier.com")), false);
  assert.ok(calls.filter(call => ["api.gofile.io", "upload.gofile.io"].includes(new URL(call.url).hostname))
    .every(call => call.headers.get("authorization") === `Bearer ${token}`));
});

test("GoFile provider quota errors are explicit and do not become generic part-upload failures", async () => {
  const env = { FILE_SHARE_API_KEYS: "gofile.io=gofile-account-token-example", DATABASE_CONNECTION_KEY: DB_KEY };
  let uploaded = false;
  const fetchImpl = async input => {
    const url = new URL(input);
    if (url.pathname === "/accounts/getid") return Response.json({ status: "ok", data: { id: "account-id-quota" } });
    if (url.pathname === "/accounts/account-id-quota") return Response.json({ status: "ok", data: { rootFolder: "root-folder-quota" } });
    if (url.pathname === "/contents/createFolder") return Response.json({ status: "ok", data: { id: "private-folder-quota" } });
    if (url.hostname === "upload.gofile.io" && url.pathname === "/uploadfile") {
      uploaded = true;
      return Response.json({ status: "error-limits" }, { status: 403 });
    }
    throw new Error(`Unexpected mock request: ${url.href}`);
  };
  const repository = memoryRepository();
  const storage = createFileShareStorage({ repository, fetchImpl });
  const state = createTestHandlers({ repository, storage });
  const started = await jsonResult(await state.handlers.dispatch(requestFor("/uploads", {
    method: "POST", body: { provider: "gofile", providerKey: "gofile.io", filename: "quota.txt", size: 13 },
  }), env, ["uploads"], "POST"));
  assert.equal(started.response.status, 201);
  const uploadId = started.data.upload.id;
  const result = await jsonResult(await state.handlers.dispatch(requestFor(`/uploads/${uploadId}/chunks/0`, {
    method: "PUT", body: new TextEncoder().encode("quota reached"), contentType: "application/octet-stream",
  }), env, ["uploads", uploadId, "chunks", "0"], "PUT"));
  assert.equal(result.response.status, 502);
  assert.equal(result.data.code, "FILE_SHARE_PROVIDER_QUOTA");
  assert.match(result.data.error, /provider storage or file-count limit/i);
  assert.equal(uploaded, true);
});

test("GoFile downloads replace expired links through authenticated content metadata", async () => {
  const bytes = new TextEncoder().encode("refreshed GoFile bytes");
  const calls = [];
  const token = "gofile-refresh-account-token";
  const env = { FILE_SHARE_API_KEYS: `gofile.io=${token}`, DATABASE_CONNECTION_KEY: DB_KEY };
  const freshDirectUrl = "https://store.gofile.io/download/refreshed-object?secret=fresh";
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers || {});
    calls.push({ url: url.href, method: init.method || "GET", headers });
    if (url.hostname === "store.gofile.io" && url.pathname === "/download/stale-object") {
      return new Response(null, { status: 403 });
    }
    if (url.hostname === "api.gofile.io" && url.pathname === "/contents/stored-object-01") {
      assert.equal(init.method || "GET", "GET");
      assert.equal(headers.get("authorization"), `Bearer ${token}`);
      return Response.json({ status: "ok", data: { id: "stored-object-01", link: freshDirectUrl } });
    }
    if (url.hostname === "store.gofile.io" && url.pathname === "/download/refreshed-object") return new Response(bytes);
    throw new Error(`Unexpected mock request: ${url.href}`);
  };
  const storage = createFileShareStorage({ fetchImpl });
  const directUrlCipher = encryptFileShareProviderUrl("https://store.gofile.io/download/stale-object?secret=expired", env);
  const downloaded = await storage.downloadChunk("gofile", "gofile.io", {
    providerId: "stored-object-01", byteSize: bytes.byteLength, directUrlCipher,
  }, env);
  assert.deepEqual(downloaded, bytes);
  assert.equal(calls.length, 3);
  assert.ok(calls.some(call => call.url.startsWith("https://api.gofile.io/contents/stored-object-01?")));
});

test("GoFile refreshes a stale content link that returns the wrong chunk checksum", async () => {
  const bytes = new TextEncoder().encode("verified GoFile chunk bytes");
  const wrongBytes = new Uint8Array(bytes.byteLength).fill(0x3c);
  const calls = [];
  const token = "gofile-refresh-account-token";
  const env = { FILE_SHARE_API_KEYS: `gofile.io=${token}`, DATABASE_CONNECTION_KEY: DB_KEY };
  const freshDirectUrl = "https://store.gofile.io/download/refreshed-object?secret=fresh";
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url: url.href, method: init.method || "GET" });
    if (url.hostname === "store.gofile.io" && url.pathname === "/download/stale-object") {
      return new Response(wrongBytes, { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.hostname === "api.gofile.io" && url.pathname === "/contents/stored-object-01") {
      assert.equal(init.method || "GET", "GET");
      assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${token}`);
      return Response.json({ status: "ok", data: { id: "stored-object-01", link: freshDirectUrl } });
    }
    if (url.hostname === "store.gofile.io" && url.pathname === "/download/refreshed-object") return new Response(bytes);
    throw new Error(`Unexpected mock request: ${url.href}`);
  };
  const storage = createFileShareStorage({ fetchImpl });
  const directUrlCipher = encryptFileShareProviderUrl("https://store.gofile.io/download/stale-object?secret=expired", env);
  const downloaded = await storage.downloadChunk("gofile", "gofile.io", {
    providerId: "stored-object-01",
    byteSize: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    directUrlCipher,
  }, env);

  assert.deepEqual(downloaded, bytes);
  assert.deepEqual(calls.map(call => new URL(call.url).hostname), ["store.gofile.io", "api.gofile.io", "store.gofile.io"]);
});

test("GoFile upload succeeds without Premium direct links; only downloads need that capability when content metadata has no URL", async () => {
  const env = { FILE_SHARE_API_KEYS: "gofile.io=gofile-account-token-example", DATABASE_CONNECTION_KEY: DB_KEY };
  let directLinkAttempts = 0;
  let contentMetadataAttempts = 0;
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    if (url.hostname === "upload.gofile.io" && url.pathname === "/uploadfile") {
      return Response.json({ status: "ok", data: { id: "stored-object-02" } });
    }
    if (url.pathname === "/contents/stored-object-02") {
      contentMetadataAttempts++;
      return Response.json({ status: "ok", data: { id: "stored-object-02", type: "file" } });
    }
    if (url.pathname === "/contents/stored-object-02/directlinks") {
      directLinkAttempts++;
      return Response.json({ status: "error-notPremium" }, { status: 401 });
    }
    throw new Error(`Unexpected mock request: ${url.href} ${init.method || "GET"}`);
  };
  const storage = createFileShareStorage({ fetchImpl });
  const uploaded = await storage.uploadChunk({
    provider: "gofile", providerKey: "gofile.io", folderId: "folder-01", uploadId: "upload-02", index: 0,
    bytes: new TextEncoder().encode("stored without a Premium direct link"), env,
  });
  assert.equal(uploaded.providerId, "stored-object-02");
  assert.equal(uploaded.directUrlCipher, undefined);
  assert.equal(directLinkAttempts, 0, "upload must not require the Premium direct-link endpoint");

  await assert.rejects(storage.downloadChunk("gofile", "gofile.io", {
    ...uploaded,
    byteSize: Buffer.byteLength("stored without a Premium direct link"),
  }, env), error => error?.capability === true);
  assert.equal(contentMetadataAttempts, 2);
  assert.equal(directLinkAttempts, 1);
});

test("GoFile retains the Premium direct-link API as a download fallback when content metadata has no link", async () => {
  const bytes = new TextEncoder().encode("Premium direct-link fallback bytes");
  const token = "gofile-premium-fallback-token";
  const env = { FILE_SHARE_API_KEYS: `gofile.io=${token}`, DATABASE_CONNECTION_KEY: DB_KEY };
  const directUrl = "https://store.gofile.io/download/fallback-object?ticket=fallback";
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers || {});
    calls.push({ url, method: init.method || "GET", headers });
    if (url.hostname === "api.gofile.io" && url.pathname === "/contents/fallback-object") {
      return Response.json({ status: "ok", data: { id: "fallback-object", type: "file" } });
    }
    if (url.hostname === "api.gofile.io" && url.pathname === "/contents/fallback-object/directlinks") {
      assert.equal(init.method, "POST");
      assert.equal(headers.get("authorization"), `Bearer ${token}`);
      return Response.json({ status: "ok", data: { id: "fallback-link-id", directLink: directUrl } });
    }
    if (url.hostname === "store.gofile.io" && url.pathname === "/download/fallback-object") return new Response(bytes);
    throw new Error(`Unexpected mock request: ${url.href}`);
  };
  const storage = createFileShareStorage({ fetchImpl });
  const downloaded = await storage.downloadChunk("gofile", "gofile.io", {
    providerId: "fallback-object",
    byteSize: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  }, env);

  assert.deepEqual(downloaded, bytes);
  assert.deepEqual(calls.map(call => call.url.pathname), [
    "/contents/fallback-object",
    "/contents/fallback-object/directlinks",
    "/download/fallback-object",
  ]);
});

test("GoFile upload reports stored-object success if link lookup is temporarily unavailable, then resolves the link on download", async () => {
  const bytes = new TextEncoder().encode("stored GoFile bytes");
  const token = "gofile-metadata-retry-token";
  const env = { FILE_SHARE_API_KEYS: `gofile.io=${token}`, DATABASE_CONNECTION_KEY: DB_KEY };
  const calls = [];
  let metadataAttempts = 0;
  const downloadUrl = "https://store.gofile.io/download/late-link-object/file.bin";
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, method: init.method || "GET", headers: new Headers(init.headers || {}) });
    if (url.hostname === "upload.gofile.io" && url.pathname === "/uploadfile") {
      return Response.json({ status: "ok", data: { id: "late-link-object" } });
    }
    if (url.hostname === "api.gofile.io" && url.pathname === "/contents/late-link-object") {
      metadataAttempts++;
      assert.equal(calls.at(-1).headers.get("authorization"), `Bearer ${token}`);
      if (metadataAttempts === 1) return Response.json({ status: "error-temporary" }, { status: 502 });
      return Response.json({ status: "ok", data: { id: "late-link-object", link: downloadUrl } });
    }
    if (url.hostname === "store.gofile.io" && url.pathname === "/download/late-link-object/file.bin") return new Response(bytes);
    throw new Error(`Unexpected mock request: ${url.href}`);
  };
  const storage = createFileShareStorage({ fetchImpl });
  const uploaded = await storage.uploadChunk({
    provider: "gofile", providerKey: "gofile.io", folderId: "folder-01", uploadId: "upload-03", index: 0,
    bytes, env,
  });
  assert.equal(uploaded.providerId, "late-link-object");
  assert.equal(uploaded.directUrlCipher, undefined);

  const downloaded = await storage.downloadChunk("gofile", "gofile.io", {
    ...uploaded,
    byteSize: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  }, env);
  assert.deepEqual(downloaded, bytes);
  assert.equal(metadataAttempts, 2);
  assert.equal(calls.some(call => call.url.pathname.includes("/directlinks")), false);
});

test("provider downloads cap their deadline at 40 seconds to leave Vercel route headroom", async () => {
  const bytes = new Uint8Array([0x31]);
  const deadlines = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    if (init.method === "HEAD") {
      return new Response(null, { status: 200, headers: { "hx-redirect": "https://buzzheavier.com/download/verified-object" } });
    }
    assert.equal(url.pathname, "/download/verified-object");
    return new Response(bytes);
  };
  const storage = createFileShareStorage({
    fetchImpl,
    providerDownloadBudgetMs: 50_000,
    downloadBudgetSignalImpl: milliseconds => {
      deadlines.push(milliseconds);
      return new AbortController().signal;
    },
  });
  const downloaded = await storage.downloadChunk("buzzheavier", "buzzheavier", {
    providerId: "buzz-object-01", byteSize: bytes.byteLength,
  }, TEST_ENV);
  assert.deepEqual(downloaded, bytes);
  assert.deepEqual(deadlines, [40_000]);
});

test("provider download deadline stops both GoFile and BuzzHeavier chains before they outlive a Vercel request", async () => {
  const requests = [];
  const fetchImpl = async (input, init = {}) => {
    const signal = init.signal;
    requests.push({ url: new URL(input), signal });
    return new Promise((_, reject) => {
      const keepAlive = setTimeout(() => {}, 250);
      const fail = () => {
        clearTimeout(keepAlive);
        reject(signal?.reason || new Error("provider request aborted"));
      };
      if (!signal) return fail();
      if (signal.aborted) fail();
      else signal.addEventListener("abort", fail, { once: true });
    });
  };
  const storage = createFileShareStorage({ fetchImpl, providerDownloadBudgetMs: 15 });
  const staleDirectUrl = encryptFileShareProviderUrl("https://store.gofile.io/download/stale-object?secret=hidden", TEST_ENV);

  const firstBuzzRequest = requests.length;
  await assert.rejects(
    storage.downloadChunk("buzzheavier", "buzzheavier", { providerId: "buzz-object-01", byteSize: 1 }, TEST_ENV),
    error => error?.name === "ProviderFault" && error.category === "timeout",
  );
  assert.equal(requests.length - firstBuzzRequest, 1, "an expired budget must prevent another BuzzHeavier retry");
  assert.equal(requests[firstBuzzRequest].url.pathname, "/buzz-object-01/download");
  assert.ok(requests[firstBuzzRequest].signal instanceof AbortSignal);

  const firstGoFileRequest = requests.length;
  await assert.rejects(
    storage.downloadChunk("gofile", "gofile.io", {
      providerId: "stored-object-01", byteSize: 1, directUrlCipher: staleDirectUrl,
    }, TEST_ENV),
    error => error?.name === "ProviderFault" && error.category === "timeout",
  );
  assert.equal(requests.length - firstGoFileRequest, 1, "an expired budget must prevent GoFile link refresh and another fetch");
  assert.equal(requests[firstGoFileRequest].url.hostname, "store.gofile.io");
  assert.ok(requests[firstGoFileRequest].signal instanceof AbortSignal);
});

test("an expired provider download budget returns a safe timeout code from the File Share API", async () => {
  const initial = createTestHandlers();
  const { file } = await createCompletedFile(initial);
  const fetchImpl = async (_input, init = {}) => new Promise((_, reject) => {
    const keepAlive = setTimeout(() => {}, 250);
    const fail = () => {
      clearTimeout(keepAlive);
      reject(init.signal?.reason || new Error("provider request aborted"));
    };
    if (!init.signal) return fail();
    if (init.signal.aborted) fail();
    else init.signal.addEventListener("abort", fail, { once: true });
  });
  const storage = createFileShareStorage({ fetchImpl, providerDownloadBudgetMs: 15 });
  const handlers = createFileShareHandlers({
    repository: initial.repository,
    storage,
    getUserImpl: async () => OWNER,
  });
  const response = await handlers.dispatch(
    requestFor(`/files/${file.id}/download?chunk=0`),
    TEST_ENV,
    ["files", file.id, "download"],
    "GET",
  );
  assert.equal(response.status, 504);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: "The selected storage server did not respond in time. Please try again shortly.",
    code: "FILE_SHARE_PROVIDER_TIMEOUT",
  });
});

test("BuzzHeavier retries transient download lookup and byte-fetch failures once", async () => {
  const bytes = new TextEncoder().encode("retried Buzz chunk bytes");
  const calls = [];
  const env = { FILE_SHARE_API_KEYS: "buzzheavier=buzz-primary-account-token" };
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, method: init.method || "GET" });
    if (url.pathname === "/buzz-object-01/download" && init.method === "GET") {
      const attempts = calls.filter(call => call.url.pathname === "/buzz-object-01/download" && call.method === "GET").length;
      assert.equal(new Headers(init.headers).get("hx-request"), "true");
      if (attempts === 1) return new Response("temporary provider failure", { status: 502 });
      return new Response(null, { status: 200, headers: { "hx-redirect": "/d/buzz-object-01?ticket=short" } });
    }
    if (url.pathname === "/d/buzz-object-01" && init.method === "GET") {
      const attempts = calls.filter(call => call.url.pathname === "/d/buzz-object-01").length;
      if (attempts === 1) return new Response("temporary provider failure", { status: 502 });
      return new Response(bytes);
    }
    throw new Error(`Unexpected mock request: ${url.href}`);
  };
  const storage = createFileShareStorage({ fetchImpl });
  const downloaded = await storage.downloadChunk("buzzheavier", "buzzheavier", {
    providerId: "buzz-object-01",
    byteSize: bytes.byteLength,
  }, env);

  assert.deepEqual(downloaded, bytes);
  assert.equal(calls.filter(call => call.url.pathname === "/buzz-object-01/download" && call.method === "GET").length, 2);
  assert.equal(calls.filter(call => call.url.pathname === "/d/buzz-object-01").length, 2);
});

test("BuzzHeavier Server 2 falls back to its HEAD HX redirect when the GET handshake is unavailable", async () => {
  const bytes = new TextEncoder().encode("verified BuzzHeavier Server 2 bytes");
  const calls = [];
  const env = { FILE_SHARE_API_KEYS: "buzzheavier=buzz-primary-account-token,buzzheavier2=buzz-secondary-account-token" };
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, method: init.method || "GET", headers: new Headers(init.headers || {}) });
    if (url.pathname === "/buzz-object-02/download" && init.method === "GET") return new Response("method unavailable", { status: 405 });
    if (url.pathname === "/buzz-object-02/download" && init.method === "HEAD") {
      return new Response(null, { status: 200, headers: { "hx-redirect": "/d/buzz-object-02?ticket=server-2" } });
    }
    if (url.pathname === "/d/buzz-object-02" && init.method === "GET") return new Response(bytes);
    throw new Error(`Unexpected mock request: ${url.href} ${init.method || "GET"}`);
  };
  const storage = createFileShareStorage({ fetchImpl });
  const downloaded = await storage.downloadChunk("buzzheavier", "buzzheavier2", {
    providerId: "buzz-object-02",
    byteSize: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  }, env);

  assert.deepEqual(downloaded, bytes);
  assert.deepEqual(calls.map(call => [call.method, call.url.pathname]), [
    ["GET", "/buzz-object-02/download"],
    ["HEAD", "/buzz-object-02/download"],
    ["GET", "/d/buzz-object-02"],
  ]);
  assert.ok(calls.slice(0, 2).every(call => call.headers.get("hx-request") === "true"));
});

test("BuzzHeavier keys are used for account folders, uploads, downloads, and deletion", async () => {
  const bytes = new TextEncoder().encode("Buzz chunk bytes");
  const calls = [];
  const selectedToken = "buzz-account-id-example";
  const env = { FILE_SHARE_API_KEYS: `buzzheavier=buzz-primary-account-token,buzzheavier2=${selectedToken}` };
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers || {});
    calls.push({ url: url.href, method: init.method || "GET", headers, body: init.body });
    if (url.pathname === "/api/fs" && (init.method || "GET") === "GET") return Response.json({ code: 200, data: { id: "buzz-root-01" } });
    if (url.pathname === "/api/fs/buzz-root-01" && init.method === "POST") {
      assert.deepEqual(JSON.parse(init.body), { name: "file_owner" });
      return Response.json({ code: 200, data: { id: "buzz-user-folder-01" } });
    }
    if (url.hostname === "w.buzzheavier.com" && url.pathname.startsWith("/buzz-user-folder-01/")) {
      assert.equal(init.method, "PUT");
      assert.equal(headers.get("authorization"), "Bearer buzz-account-id-example");
      assert.deepEqual(new Uint8Array(init.body), bytes);
      return Response.json({ code: 200, data: { id: "buzz-object-01" } });
    }
    if (url.pathname === "/buzz-object-01/download" && init.method === "GET") {
      assert.equal(headers.get("hx-request"), "true");
      return new Response(null, { status: 200, headers: { "hx-redirect": "/d/buzz-object-01?ticket=short" } });
    }
    if (url.pathname === "/d/buzz-object-01" && init.method === "GET") return new Response(bytes);
    if (url.pathname === "/api/fs/buzz-object-01" && init.method === "DELETE") return Response.json({ code: 200, data: null });
    throw new Error(`Unexpected mock request: ${url.href}`);
  };
  const storage = createFileShareStorage({
    repository: { ensureProviderFolder: async ({ createRemoteFolder }) => createRemoteFolder() },
    fetchImpl,
  });
  const folderId = await storage.ensureProviderFolder({ id: OWNER.id, username: OWNER.username }, "buzzheavier", "buzzheavier2", env);
  assert.equal(folderId, "buzz-user-folder-01");
  const uploaded = await storage.uploadChunk({ provider: "buzzheavier", providerKey: "buzzheavier2", folderId, uploadId: "test-upload", index: 0, bytes, env });
  assert.equal(uploaded.providerId, "buzz-object-01");
  const downloaded = await storage.downloadChunk("buzzheavier", "buzzheavier2", { ...uploaded, byteSize: bytes.byteLength }, env);
  assert.deepEqual(downloaded, bytes);
  await storage.deleteObjects("buzzheavier", "buzzheavier2", [{ ...uploaded, status: "ready" }], env);
  assert.equal(calls.filter(call => call.method === "DELETE").length, 1);
  const accountRequests = calls.filter(call => new URL(call.url).pathname.startsWith("/api/fs") || new URL(call.url).hostname === "w.buzzheavier.com");
  assert.equal(accountRequests.length, 4);
  assert.ok(accountRequests.every(call => call.headers.get("authorization") === `Bearer ${selectedToken}`));
});
