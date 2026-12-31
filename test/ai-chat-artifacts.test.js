import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { Pool } from "pg";
import {
  AI_CHAT_ARTIFACT_MAX_BYTES,
  AI_CHAT_ARTIFACT_MAX_COUNT,
  AI_CHAT_ARTIFACT_TTL_SECONDS,
  AI_CHAT_ARTIFACT_MAX_USER_BYTES,
  deleteAIChatArtifact,
  getAIChatArtifact,
  saveAIChatArtifact,
} from "../functions/_lib/db.js";
import { createAIChatArtifactHandlers, onRequestGet as pagesArtifactGet, onRequestHead as pagesArtifactHead } from "../functions/api/ai-artifacts.js";
import { onRequest as pagesMiddleware } from "../functions/_middleware.js";
import { onRequestGet as idRouteGet, onRequestHead as idRouteHead } from "../functions/api/ai-artifacts/[id].js";
import { GET as vercelCatchallGet, HEAD as vercelCatchallHead } from "../app/api/[[...path]]/route.js";
import { fetchVerifiedServerPdf, isServerStoredPdfArtifact, normalizeServerStoredPdfArtifact } from "../cloudflare-pages/src/shared/nish-ai-chat-artifacts.js";
import { filterPinnedChatArtifacts, normalizePinnedArtifactFiles, resolveSavedChatFile } from "../cloudflare-pages/src/shared/nish-ai-chat-files.js";
import { restoreTemporaryConversation, serializeTemporaryConversation } from "../cloudflare-pages/src/shared/tempaichat-history.js";

const ORIGIN = "https://nish.test";
const OWNER_A = "11111111-1111-4111-8111-111111111111";
const OWNER_B = "22222222-2222-4222-8222-222222222222";
const REQUEST_KEY = "33333333-3333-4333-8333-333333333333";
const PDF_ID = "44444444-4444-4444-8444-444444444444";
const DATABASE_URL = "postgres://artifact-test:artifact-test@127.0.0.1:5432/ai_artifacts_test?sslmode=disable";

async function pdfFixture(pageCount = 5) {
  const document = await PDFDocument.create();
  for (let index = 0; index < pageCount; index++) document.addPage();
  const bytes = new Uint8Array(await document.save());
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), pageCount };
}

function artifactInput(filename, pdf, previewSpec = { kind: "nish-pdf-svg", pageCount: pdf.pageCount }) {
  return { filename, mediaType: "application/pdf", bytes: pdf.bytes, size: pdf.bytes.byteLength, sha256: pdf.sha256, pageCount: pdf.pageCount, previewSpec };
}

function makeRequest(id, { user = OWNER_A, method = "GET", headers = {} } = {}) {
  const requestHeaders = new Headers(headers);
  if (user) requestHeaders.set("x-test-user", user);
  return new Request(`${ORIGIN}/api/ai-artifacts/${id}`, { method, headers: requestHeaders });
}

function createMemoryArtifactRepository(records) {
  return {
    async get(userId, id) {
      const record = records.get(id);
      if (!record || record.userId !== userId || Date.parse(record.expiresAt) <= Date.now()) return null;
      return {
        id: record.id,
        filename: record.filename,
        mediaType: record.mediaType,
        size: record.size,
        sha256: record.sha256,
        pageCount: record.pageCount,
        previewSpec: record.previewSpec,
        expiresAt: record.expiresAt,
        bytes: new Uint8Array(record.bytes),
      };
    },
  };
}

function storedRecord(id, userId, pdf, overrides = {}) {
  return {
    id,
    userId,
    filename: "trees-field-guide.pdf",
    mediaType: "application/pdf",
    size: pdf.bytes.byteLength,
    sha256: pdf.sha256,
    pageCount: pdf.pageCount,
    previewSpec: { kind: "nish-pdf-svg", pageCount: pdf.pageCount, svg: "<svg xmlns=\"http://www.w3.org/2000/svg\"/>" },
    expiresAt: new Date(Date.now() + AI_CHAT_ARTIFACT_TTL_SECONDS * 1_000).toISOString(),
    bytes: new Uint8Array(pdf.bytes),
    ...overrides,
  };
}

test("AI artifact PostgreSQL writes are bounded, owner-scoped, quota-locked, and idempotent", async () => {
  const originalConnect = Pool.prototype.connect;
  const originalQuery = Pool.prototype.query;
  const records = new Map();
  const calls = [];
  const projectRow = record => ({
    id: record.id,
    filename: record.filename,
    media_type: record.mediaType,
    file_size: record.bytes.byteLength,
    file_bytes: Buffer.from(record.bytes),
    sha256: record.sha256,
    page_count: record.pageCount,
    preview_spec: structuredClone(record.previewSpec),
    created_at: new Date(record.createdAt),
    expires_at: new Date(record.expiresAt),
  });
  const makeClient = async (sql, params = []) => {
    const normalized = String(sql).replace(/\s+/g, " ").trim().toLowerCase();
    calls.push({ sql: String(sql), params });
    if (["begin", "commit", "rollback"].includes(normalized)) return { rows: [] };
    if (normalized.includes("pg_advisory_xact_lock")) return { rows: [] };
    if (normalized.startsWith("delete from nish_ai_chat_artifacts_cloudphone") && normalized.includes("where id in")) {
      const now = Date.now();
      for (const [id, row] of records) if (Date.parse(row.expiresAt) <= now) records.delete(id);
      return { rows: [] };
    }
    if (normalized.startsWith("select") && normalized.includes("where user_id=$1 and id=$2")) {
      const row = records.get(params[1]);
      return { rows: row?.userId === params[0] && Date.parse(row.expiresAt) > Date.now() ? [{ ...projectRow(row), file_bytes: Buffer.from(row.bytes) }] : [] };
    }
    if (normalized.startsWith("delete from nish_ai_chat_artifacts_cloudphone where user_id=$1 and id=$2")) {
      const row = records.get(params[1]);
      if (row?.userId === params[0]) { records.delete(params[1]); return { rows: [{ id: params[1] }] }; }
      return { rows: [] };
    }
    if (normalized.startsWith("select") && normalized.includes("request_key")) {
      const row = [...records.values()].find(item => item.userId === params[0] && item.requestKey === params[1] && Date.parse(item.expiresAt) > Date.now());
      return { rows: row ? [projectRow(row)] : [] };
    }
    if (normalized.startsWith("select count(*)::integer as artifact_count")) {
      const owned = [...records.values()].filter(item => item.userId === params[0] && Date.parse(item.expiresAt) > Date.now());
      const rowOverhead = Number(params[1]) || 0;
      const storageBytes = owned.reduce((sum, item) => sum + item.bytes.byteLength + Buffer.byteLength(JSON.stringify(item.previewSpec) || "", "utf8") + rowOverhead, 0);
      return { rows: [{ artifact_count: owned.length, storage_bytes: String(storageBytes) }] };
    }
    if (normalized.startsWith("insert into nish_ai_chat_artifacts_cloudphone")) {
      const [userId, requestKey, filename, bytes, sha256, pageCount, previewJson, ttlSeconds] = params;
      const record = {
        id: randomUUID(), userId, requestKey, filename, mediaType: "application/pdf",
        bytes: new Uint8Array(bytes), sha256, pageCount: Number(pageCount), previewSpec: JSON.parse(previewJson),
        createdAt: Date.now(), expiresAt: new Date(Date.now() + Number(ttlSeconds) * 1_000).toISOString(),
      };
      records.set(record.id, record);
      return { rows: [projectRow(record)] };
    }
    return { rows: [] };
  };
  Pool.prototype.connect = async function() {
    return { query: makeClient, release() {} };
  };
  Pool.prototype.query = makeClient;
  try {
    const pdf = await pdfFixture(5);
    const first = await saveAIChatArtifact(OWNER_A, REQUEST_KEY, artifactInput("trees-field-guide.pdf", pdf), { DATABASE_URL }, { maxCount: 1 });
    assert.equal(first.created, true);
    assert.equal(first.mediaType, "application/pdf");
    assert.equal(first.pageCount, 5);
    assert.equal(first.size, pdf.bytes.byteLength);
    assert.equal(first.sha256, pdf.sha256);
    assert.ok(Date.parse(first.expiresAt) > Date.now());
    assert.equal(records.size, 1);

    const duplicate = await saveAIChatArtifact(OWNER_A, REQUEST_KEY, artifactInput("different-name.pdf", await pdfFixture(1)), { DATABASE_URL }, { maxCount: 1 });
    assert.equal(duplicate.created, false, "a repeated request key returns the existing file before quota checks");
    assert.equal(duplicate.id, first.id);
    assert.equal(duplicate.filename, first.filename);
    assert.equal(duplicate.sha256, first.sha256);
    assert.equal(records.size, 1);

    await assert.rejects(() => saveAIChatArtifact(OWNER_A, "55555555-5555-4555-8555-555555555555", artifactInput("second.pdf", pdf), { DATABASE_URL }, { maxCount: 1 }), error => error.code === "AI_CHAT_ARTIFACT_COUNT_QUOTA_EXCEEDED");
    const otherOwner = await saveAIChatArtifact(OWNER_B, "66666666-6666-4666-8666-666666666666", artifactInput("private.pdf", pdf), { DATABASE_URL }, { maxCount: 1 });
    assert.equal(otherOwner.created, true, "one account cannot consume another owner's quota");
    assert.equal(records.size, 2);
    assert.equal(AI_CHAT_ARTIFACT_MAX_BYTES, 8 * 1024 * 1024);
    assert.equal(AI_CHAT_ARTIFACT_MAX_COUNT, 2);
    assert.equal(AI_CHAT_ARTIFACT_MAX_USER_BYTES, 16 * 1024 * 1024);
    assert.equal(AI_CHAT_ARTIFACT_TTL_SECONDS, 86_400);
    const usageQuery = calls.find(call => /select count\(\*\)::integer as artifact_count/i.test(call.sql));
    assert.ok(usageQuery);
    assert.match(usageQuery.sql, /octet_length\(preview_spec::text\)/i, "PDF preview metadata is included in per-owner storage accounting");
    assert.ok(calls.some(call => /delete from nish_ai_chat_artifacts_cloudphone where user_id=\$1 and expires_at<=now\(\)/i.test(call.sql) && call.params[0] === OWNER_A), "expired rows owned by the saving account are pruned before quota checks");
    assert.ok(calls.some(call => /pg_advisory_xact_lock/.test(call.sql) && call.params[0] === `nish-ai-artifacts:${OWNER_A}`));
    const ownerSelects = calls.filter(call => /^\s*select\b/i.test(call.sql) && /nish_ai_chat_artifacts_cloudphone/i.test(call.sql));
    assert.ok(ownerSelects.every(call => call.sql.includes("user_id=$1") && [OWNER_A, OWNER_B].includes(call.params[0])), JSON.stringify(ownerSelects.map(call => ({ sql: call.sql, params: call.params }))));
    const insert = calls.find(call => /insert into nish_ai_chat_artifacts_cloudphone/i.test(call.sql));
    assert.equal(insert.params[0], OWNER_A, "the persisted owner is never supplied by PDF tool arguments");

    const retrieved = await getAIChatArtifact(OWNER_A, first.id, { DATABASE_URL });
    assert.equal(retrieved.id, first.id);
    assert.deepEqual(retrieved.bytes, pdf.bytes);
    assert.equal(await getAIChatArtifact(OWNER_B, first.id, { DATABASE_URL }), null);
    assert.equal(await deleteAIChatArtifact(OWNER_B, first.id, { DATABASE_URL }), false);
    assert.equal(await deleteAIChatArtifact(OWNER_A, first.id, { DATABASE_URL }), true);
  } finally {
    Pool.prototype.connect = originalConnect;
    Pool.prototype.query = originalQuery;
  }
});

test("authenticated PDF downloads verify ownership, bytes, filename, MIME type, hash, and page count", async () => {
  const pdf = await pdfFixture(5);
  const records = new Map([[PDF_ID, storedRecord(PDF_ID, OWNER_A, pdf)]]);
  let schemaCalls = 0;
  let authCalls = 0;
  const handlers = createAIChatArtifactHandlers({
    getUserImpl: async request => { authCalls++; return request.headers.get("x-test-user") ? { id: request.headers.get("x-test-user") } : null; },
    ensureSchemaImpl: async () => { schemaCalls++; },
    repository: createMemoryArtifactRepository(records),
  });

  const unauthorized = await handlers.download(makeRequest(PDF_ID, { user: "" }), {}, { id: PDF_ID });
  assert.equal(unauthorized.status, 401);
  assert.equal(schemaCalls, 0, "unauthorized requests do not initialize or query the artifact registry");

  const crossOrigin = await handlers.download(makeRequest(PDF_ID, { headers: { origin: "https://attacker.test" } }), {}, { id: PDF_ID });
  assert.equal(crossOrigin.status, 403);
  assert.equal(schemaCalls, 0);

  const wrongOwner = await handlers.download(makeRequest(PDF_ID, { user: OWNER_B }), {}, { id: PDF_ID });
  assert.equal(wrongOwner.status, 404, "another account cannot distinguish a private artifact from a missing one");

  const response = await handlers.download(makeRequest(PDF_ID), {}, { id: PDF_ID });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("content-length"), String(pdf.bytes.byteLength));
  assert.equal(response.headers.get("x-artifact-sha256"), pdf.sha256);
  assert.equal(response.headers.get("x-pdf-page-count"), "5");
  assert.match(response.headers.get("content-disposition"), /attachment; filename="trees-field-guide\.pdf"/);
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
  const responseBytes = new Uint8Array(await response.arrayBuffer());
  assert.deepEqual(responseBytes, pdf.bytes);
  assert.equal((await PDFDocument.load(responseBytes)).getPageCount(), 5);
  assert.equal(createHash("sha256").update(responseBytes).digest("hex"), pdf.sha256);
  assert.ok(schemaCalls > 0);
  assert.ok(authCalls >= 3);

  const head = await handlers.download(makeRequest(PDF_ID, { method: "HEAD" }), {}, { id: PDF_ID });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(pdf.bytes.byteLength));
  assert.equal(await head.text(), "");
});

test("expired, malformed, tampered, and unknown-owner PDF records never return bytes", async () => {
  const pdf = await pdfFixture(2);
  const valid = storedRecord(PDF_ID, OWNER_A, pdf);
  const expiredId = "77777777-7777-4777-8777-777777777777";
  const badHashId = "88888888-8888-4888-8888-888888888888";
  const badBytesId = "99999999-9999-4999-8999-999999999999";
  const malformedId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const records = new Map([
    [PDF_ID, valid],
    [expiredId, storedRecord(expiredId, OWNER_A, pdf, { expiresAt: new Date(Date.now() - 1_000).toISOString() })],
    [badHashId, storedRecord(badHashId, OWNER_A, pdf, { sha256: "a".repeat(64) })],
    [badBytesId, storedRecord(badBytesId, OWNER_A, pdf, { bytes: new Uint8Array([1, 2, 3]), size: 3 })],
    [malformedId, storedRecord(malformedId, OWNER_A, pdf, { filename: "../../private.pdf" })],
  ]);
  const handlers = createAIChatArtifactHandlers({
    getUserImpl: async request => ({ id: request.headers.get("x-test-user") || OWNER_A }),
    ensureSchemaImpl: async () => {},
    repository: createMemoryArtifactRepository(records),
  });
  for (const id of [expiredId, badHashId, badBytesId, malformedId, "not-a-uuid"]) {
    const response = await handlers.download(makeRequest(id), {}, { id });
    assert.equal(response.status, 404, `${id} is hidden behind the same not-found response`);
    assert.doesNotMatch(response.headers.get("content-type") || "", /application\/pdf/);
  }
});

test("Cloudflare Pages and the Vercel catch-all route generated PDF IDs to the authenticated GET and HEAD handlers", async () => {
  assert.equal(idRouteGet, pagesArtifactGet);
  assert.equal(idRouteHead, pagesArtifactHead);
  const invalidRequest = new Request(`${ORIGIN}/api/ai-artifacts/not-a-uuid`);
  const pagesInvalid = await pagesArtifactGet({ request: invalidRequest, env: {}, params: { id: "not-a-uuid" } });
  assert.equal(pagesInvalid.status, 404);
  const vercelInvalid = await vercelCatchallGet(invalidRequest, { params: { path: ["ai-artifacts", "not-a-uuid"] } });
  assert.equal(vercelInvalid.status, 401, "direct Vercel requests are rejected before route lookup unless they carry the trusted Pages relay marker");

  const validRequest = new Request(`${ORIGIN}/api/ai-artifacts/${PDF_ID}`, { headers: { origin: ORIGIN } });
  const pagesGet = await pagesArtifactGet({ request: validRequest, env: {}, params: { id: PDF_ID } });
  assert.equal(pagesGet.status, 401, "the Pages dynamic route reaches authentication without initializing a database for a guest");
  const pagesHead = await pagesArtifactHead({ request: new Request(validRequest.url, { method: "HEAD", headers: { origin: ORIGIN } }), env: {}, params: { id: PDF_ID } });
  assert.equal(pagesHead.status, 401);
  const vercelGet = await vercelCatchallGet(validRequest, { params: { path: ["ai-artifacts", PDF_ID] } });
  assert.equal(vercelGet.status, 401, "the Vercel catch-all dispatches the protected route rather than a generic 404");
  const vercelHead = await vercelCatchallHead(new Request(validRequest.url, { method: "HEAD", headers: { origin: ORIGIN } }), { params: { path: ["ai-artifacts", PDF_ID] } });
  assert.equal(vercelHead.status, 401);
});

test("the generated checklist PDF metadata remains intact through the authenticated Pages-to-Vercel proxy", async () => {
  const pdf = await pdfFixture(1);
  const filename = "one-page-checklist.pdf";
  const record = storedRecord(PDF_ID, OWNER_A, pdf, { filename });
  const handlers = createAIChatArtifactHandlers({
    getUserImpl: async () => ({ id: OWNER_A }),
    ensureSchemaImpl: async () => {},
    repository: createMemoryArtifactRepository(new Map([[PDF_ID, record]])),
  });
  const artifact = {
    id: PDF_ID,
    filename,
    mediaType: "application/pdf",
    size: pdf.bytes.byteLength,
    sha256: pdf.sha256,
    pageCount: 1,
    downloadUrl: `/api/ai-artifacts/${PDF_ID}`,
    expiresAt: record.expiresAt,
    serverStored: true,
  };
  const proxyKey = "pdf-integrated-pages-proxy-key".padEnd(64, "k");
  const originalFetch = globalThis.fetch;
  let upstreamRequest;
  let proxiedResponse;
  globalThis.fetch = async request => {
    upstreamRequest = request;
    return handlers.download(request, {}, { id: PDF_ID });
  };
  try {
    const blob = await fetchVerifiedServerPdf(artifact, {
      fetchImpl: async (path, options) => {
        const headers = new Headers(options.headers);
        headers.set("origin", ORIGIN);
        headers.set("cookie", "ncp_session=checklist-test-session");
        const request = new Request(new URL(path, ORIGIN), { ...options, headers });
        proxiedResponse = await pagesMiddleware({
          request,
          env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: proxyKey },
          next: async () => new Response("Unexpected Pages route", { status: 404 }),
        });
        return proxiedResponse;
      },
    });
    assert.equal(proxiedResponse.status, 200);
    assert.equal(upstreamRequest.url, `https://nishcloudphone.vercel.app/api/ai-artifacts/${PDF_ID}`);
    assert.equal(proxiedResponse.headers.get("content-type"), "application/pdf");
    assert.match(proxiedResponse.headers.get("content-disposition"), /filename="one-page-checklist\.pdf"/);
    assert.equal(proxiedResponse.headers.get("content-length"), String(artifact.size));
    assert.equal(proxiedResponse.headers.get("x-artifact-sha256"), artifact.sha256);
    assert.equal(proxiedResponse.headers.get("x-pdf-page-count"), "1");
    assert.equal(blob.type, "application/pdf");
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), pdf.bytes);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("browser-side PDF downloads verify server response headers and payload hash before returning a Blob", async () => {
  const pdf = await pdfFixture(5);
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const artifact = {
    id: PDF_ID,
    filename: "trees-field-guide.pdf",
    mediaType: "application/pdf",
    size: pdf.bytes.byteLength,
    sha256: pdf.sha256,
    pageCount: 5,
    downloadUrl: `/api/ai-artifacts/${PDF_ID}`,
    expiresAt,
    serverStored: true,
    previewSpec: { kind: "nish-pdf-svg", pageCount: 5, svg: "<svg/>" },
  };
  assert.equal(isServerStoredPdfArtifact(artifact), true);
  assert.deepEqual(normalizeServerStoredPdfArtifact({ ...artifact, content: "should not be persisted" }), {
    id: PDF_ID,
    filename: artifact.filename,
    mediaType: "application/pdf",
    size: artifact.size,
    sha256: pdf.sha256,
    pageCount: 5,
    downloadUrl: artifact.downloadUrl,
    expiresAt,
    serverStored: true,
    previewSpec: artifact.previewSpec,
  });
  const ref = normalizeServerStoredPdfArtifact(artifact);
  assert.deepEqual(filterPinnedChatArtifacts([ref]), [], "a secure stored PDF is hidden until the server confirms it in pinned_files");
  const pinnedEvent = [{ id: PDF_ID, filename: artifact.filename, mediaType: "application/pdf", byteLength: artifact.size, downloadUrl: artifact.downloadUrl }];
  const pinnedReferences = normalizePinnedArtifactFiles(pinnedEvent, [ref]);
  assert.deepEqual(pinnedReferences, pinnedEvent);
  assert.deepEqual(filterPinnedChatArtifacts([ref], pinnedReferences), [ref]);
  assert.equal(resolveSavedChatFile(artifact.filename, { messages: [{ id: "answer", artifacts: [ref], pinnedArtifacts: pinnedReferences }] }).downloadUrl, artifact.downloadUrl);
  assert.throws(() => resolveSavedChatFile(artifact.filename, { messages: [{ id: "answer", artifacts: [ref] }] }), /Virtual file not found/);
  const restored = restoreTemporaryConversation(serializeTemporaryConversation([{ id: "answer", role: "assistant", content: "", artifacts: [artifact] }]));
  assert.equal(restored[0].artifacts[0].serverStored, true);
  assert.equal(restored[0].artifacts[0].content, undefined, "browser history stores only the protected reference, not the server PDF bytes");
  assert.equal(normalizeServerStoredPdfArtifact({ ...artifact, downloadUrl: "https://attacker.test/steal" }), null);

  let requestUrl = "";
  let requestOptions;
  const blob = await fetchVerifiedServerPdf(artifact, {
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return new Response(pdf.bytes, { status: 200, headers: {
        "content-type": "application/pdf",
        "content-disposition": 'attachment; filename="trees-field-guide.pdf"; filename*=UTF-8\'\'trees-field-guide.pdf',
        "content-length": String(pdf.bytes.byteLength),
        "x-artifact-sha256": pdf.sha256,
        "x-pdf-page-count": "5",
      } });
    },
  });
  assert.equal(requestUrl, `/api/ai-artifacts/${PDF_ID}`);
  assert.equal(requestOptions.credentials, "same-origin");
  assert.equal(requestOptions.cache, "no-store");
  assert.equal(blob.type, "application/pdf");
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), pdf.bytes);

  const edgeResponseBlob = await fetchVerifiedServerPdf(artifact, {
    fetchImpl: async () => new Response(pdf.bytes, { status: 200, headers: {
      "content-type": "application/pdf",
      "content-length": String(pdf.bytes.byteLength + 1),
    } }),
  });
  assert.equal(edgeResponseBlob.type, "application/pdf");
  assert.deepEqual(new Uint8Array(await edgeResponseBlob.arrayBuffer()), pdf.bytes,
    "a proxy may omit disposition/custom verification headers or rewrite content-length; the actual bounded bytes are still checked against stored size and SHA-256");

  await assert.rejects(() => fetchVerifiedServerPdf(artifact, {
    fetchImpl: async () => new Response(null, { status: 401 }),
  }), error => error?.code === "AUTH_REQUIRED");

  await assert.rejects(() => fetchVerifiedServerPdf(artifact, {
    fetchImpl: async () => new Response(pdf.bytes, { status: 200, headers: {
      "content-type": "text/plain", "content-disposition": 'attachment; filename="trees-field-guide.pdf"',
      "content-length": String(pdf.bytes.byteLength), "x-artifact-sha256": pdf.sha256, "x-pdf-page-count": "5",
    } }),
  }), /did not match this PDF's verified metadata/);
});
