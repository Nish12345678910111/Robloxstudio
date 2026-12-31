import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createGoogleWorkspaceConnectorService,
  encryptGoogleOAuthToken,
  GOOGLE_WORKSPACE_TOOL_DEFINITIONS,
} from "../functions/_lib/google-workspace-connector.js";

const USER_ID = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const OTHER_USER_ID = "a12a8de7-5f4f-4a48-9c5a-cc6d9a451bcc";
const DATABASE_URL = "postgres://google-workspace.test.invalid/unit-tests";
const ACCESS_TOKEN = "google-access-token-test-only-value-123456";
const REFRESH_TOKEN = "google-refresh-token-test-only-value-456789";
const REFRESHED_TOKEN = "google-access-token-refreshed-test-only-789012";
const ENV = Object.freeze({
  GOOGLE_OAUTH_CLIENT_ID: "1234567890-google-client.apps.googleusercontent.com",
  GOOGLE_OAUTH_CLIENT_SECRET: "google-client-secret-test-only-0123456789",
  GOOGLE_OAUTH_REDIRECT_URI: "https://nishproductions.pages.dev/api/google/callback",
  GOOGLE_CREDENTIAL_ENCRYPTION_KEY: "test-only-google-encryption-key-random-material-0123456789",
  DATABASE_URL,
});
const NOW = 1_800_000_000_000;

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

class MemoryStore {
  constructor() { this.connections = new Map(); this.connectStates = new Map(); this.limits = new Map(); }
  async saveConnectState(ownerUserId, stateHash, expiresAt) { this.connectStates.set(stateHash, { ownerUserId, expiresAt }); }
  async getConnectState(stateHash, _env, now = NOW) {
    const row = this.connectStates.get(stateHash);
    return row && new Date(row.expiresAt).getTime() > Number(now) ? { ...row } : null;
  }
  async consumeConnectState(stateHash, ownerUserId, _env, now = NOW) {
    const row = this.connectStates.get(stateHash);
    if (!row || row.ownerUserId !== ownerUserId || new Date(row.expiresAt).getTime() <= Number(now)) return false;
    this.connectStates.delete(stateHash);
    return true;
  }
  async getConnection(ownerUserId) { return this.connections.has(ownerUserId) ? structuredClone(this.connections.get(ownerUserId)) : null; }
  async saveConnection(ownerUserId, connection) {
    const previous = this.connections.get(ownerUserId);
    const row = { ownerUserId, ...structuredClone(connection), connectedAt: previous?.connectedAt || new Date(NOW).toISOString() };
    this.connections.set(ownerUserId, row);
    return structuredClone(row);
  }
  async updateAccessToken(ownerUserId, googleSubject, accessTokenEnvelope, refreshTokenEnvelope, accessTokenExpiresAt) {
    const current = this.connections.get(ownerUserId);
    if (!current || current.googleSubject !== googleSubject) return null;
    const row = { ...current, accessTokenEnvelope: structuredClone(accessTokenEnvelope), accessTokenExpiresAt };
    if (refreshTokenEnvelope) row.refreshTokenEnvelope = structuredClone(refreshTokenEnvelope);
    this.connections.set(ownerUserId, row);
    return structuredClone(row);
  }
  async disconnect(ownerUserId) {
    const existed = this.connections.delete(ownerUserId);
    for (const [hash, state] of this.connectStates) if (state.ownerUserId === ownerUserId) this.connectStates.delete(hash);
    return existed;
  }
  async consumeRateLimit(ownerUserId, bucket, maximum, windowMs, now) {
    const key = `${ownerUserId}:${bucket}`;
    const prior = this.limits.get(key);
    const windowStart = !prior || Number(now) - prior.startedAt >= windowMs ? Number(now) : prior.startedAt;
    const count = windowStart === Number(now) && (!prior || Number(now) - prior.startedAt >= windowMs) ? 1 : (prior?.count || 0) + 1;
    this.limits.set(key, { startedAt: windowStart, count });
    return { allowed: count <= maximum, retryAfterSeconds: 60, count };
  }
}

function createMockGoogleApi({ store, nowRef } = {}) {
  const oauthCalls = [];
  const apiCalls = [];
  let currentAccessToken = ACCESS_TOKEN;
  const oauthFetchImpl = async (url, init) => {
    assert.equal(url, "https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(init.body);
    oauthCalls.push({ url, method: init.method, form: Object.fromEntries(form) });
    if (form.get("grant_type") === "authorization_code") {
      assert.equal(form.get("code"), "oauth-code-test");
      assert.equal(form.get("redirect_uri"), ENV.GOOGLE_OAUTH_REDIRECT_URI);
      return jsonResponse({
        access_token: ACCESS_TOKEN,
        refresh_token: REFRESH_TOKEN,
        expires_in: 3_600,
        token_type: "Bearer",
        scope: "openid email profile https://www.googleapis.com/auth/drive.metadata.readonly https://www.googleapis.com/auth/documents.readonly https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/presentations.readonly",
      });
    }
    if (form.get("grant_type") === "refresh_token") {
      assert.equal(form.get("refresh_token"), REFRESH_TOKEN);
      currentAccessToken = REFRESHED_TOKEN;
      return jsonResponse({ access_token: REFRESHED_TOKEN, expires_in: 3_600, token_type: "Bearer" });
    }
    throw new Error(`Unexpected Google OAuth grant: ${form.get("grant_type")}`);
  };
  const fetchImpl = async (urlValue, init = {}) => {
    const url = new URL(urlValue);
    apiCalls.push({ url: url.toString(), method: init.method || "GET", authorization: init.headers?.authorization || "" });
    assert.equal(init.method || "GET", "GET", "Workspace API calls are read-only");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    if (url.origin === "https://openidconnect.googleapis.com") {
      assert.equal(init.headers.authorization, `Bearer ${currentAccessToken}`);
      return jsonResponse({ sub: "google-subject-009988", email: "workspace-user@example.test", email_verified: true, name: "Workspace User" });
    }
    if (url.origin === "https://www.googleapis.com" && url.pathname === "/drive/v3/files") {
      assert.equal(init.headers.authorization, `Bearer ${currentAccessToken}`);
      assert.equal(url.searchParams.get("orderBy"), "modifiedTime desc");
      assert.match(url.searchParams.get("q"), /name contains/);
      assert.doesNotMatch(url.searchParams.get("q"), /fullText/);
      return jsonResponse({ files: [
        { id: "drive-file-001", name: "Budget plan", mimeType: "application/vnd.google-apps.document", modifiedTime: "2026-12-10T10:00:00.000Z", webViewLink: "https://docs.google.com/document/d/drive-file-001/edit", description: "Planning document" },
        { id: "drive-file-002", name: "Unsafe link", mimeType: "application/pdf", webViewLink: "https://attacker.example/steal" },
      ] });
    }
    if (url.origin === "https://www.googleapis.com" && url.pathname === "/drive/v3/files/drive-file-001") {
      return jsonResponse({ id: "drive-file-001", name: "Budget plan", mimeType: "application/vnd.google-apps.document", webViewLink: "https://docs.google.com/document/d/drive-file-001/edit" });
    }
    if (url.origin === "https://docs.googleapis.com") {
      assert.equal(url.pathname, "/v1/documents/doc-file-001");
      return jsonResponse({ documentId: "doc-file-001", title: "Planning notes", body: { content: [
        { paragraph: { elements: [{ textRun: { content: "Quarterly planning\n" } }, { textRun: { content: "API_KEY = \"private-google-secret-1234567890\"\n" } }] } },
        { table: { tableRows: [{ tableCells: [{ content: [{ paragraph: { elements: [{ textRun: { content: "Forecast table\n" } }] } }] }] }] } },
      ] } });
    }
    if (url.origin === "https://sheets.googleapis.com") {
      assert.equal(url.pathname, "/v4/spreadsheets/sheet-file-001/values/'Quarter%201'!A1%3AB2");
      assert.equal(url.searchParams.get("valueRenderOption"), "FORMATTED_VALUE");
      return jsonResponse({ range: "'Quarter 1'!A1:B2", majorDimension: "ROWS", values: [["Item", "Value"], ["Token", "TOKEN=sheet-secret-value-1234567890"]] });
    }
    if (url.origin === "https://slides.googleapis.com") {
      assert.equal(url.pathname, "/v1/presentations/slides-file-001");
      return jsonResponse({ presentationId: "slides-file-001", title: "Quarterly review", slides: [{ pageElements: [{ shape: { text: { textElements: [
        { textRun: { content: "Q4 results\n" } },
        { textRun: { content: "PASSWORD: slide-secret-value-1234567890\n" } },
      ] } } }] }] });
    }
    throw new Error(`Unexpected Google API request: ${url.toString()}`);
  };
  const service = createGoogleWorkspaceConnectorService({
    store,
    env: ENV,
    fetchImpl,
    oauthFetchImpl,
    now: () => nowRef.value,
    userId: USER_ID,
  });
  return { service, oauthCalls, apiCalls, get currentAccessToken() { return currentAccessToken; }, oauthFetchImpl, fetchImpl };
}

async function connect(mock) {
  const started = await mock.service.beginConnection(USER_ID);
  const authorizeUrl = new URL(started.authorizeUrl);
  const state = authorizeUrl.searchParams.get("state");
  const hash = createHash("sha256").update(state, "utf8").digest("hex");
  assert.equal(mock.service.configured(), true);
  assert.equal(authorizeUrl.origin, "https://accounts.google.com");
  assert.equal(authorizeUrl.pathname, "/o/oauth2/v2/auth");
  assert.equal(authorizeUrl.searchParams.get("redirect_uri"), ENV.GOOGLE_OAUTH_REDIRECT_URI);
  assert.equal(authorizeUrl.searchParams.get("response_type"), "code");
  assert.equal(authorizeUrl.searchParams.get("access_type"), "offline");
  assert.equal(authorizeUrl.searchParams.get("prompt"), "consent select_account");
  const scopes = authorizeUrl.searchParams.get("scope").split(" ");
  assert.ok(scopes.includes("https://www.googleapis.com/auth/drive.metadata.readonly"));
  assert.ok(scopes.includes("https://www.googleapis.com/auth/documents.readonly"));
  assert.ok(scopes.includes("https://www.googleapis.com/auth/spreadsheets.readonly"));
  assert.ok(scopes.includes("https://www.googleapis.com/auth/presentations.readonly"));
  assert.ok(!scopes.some(scope => /(?:^|\/)drive(?:$|\/)/.test(scope)), "the connector does not request broad Drive read/write access");
  assert.ok(mock.service.forUser(USER_ID));
  return { state, hash };
}

test("Google Workspace exposes read-only Drive, Docs, Sheets, and Slides tools", () => {
  const names = GOOGLE_WORKSPACE_TOOL_DEFINITIONS.map(item => item.function.name);
  assert.deepEqual(names, ["google_drive_search_files", "google_drive_get_file", "google_docs_get_document", "google_sheets_get_values", "google_slides_get_presentation"]);
  assert.ok(GOOGLE_WORKSPACE_TOOL_DEFINITIONS.every(item => item.function.parameters.additionalProperties === false));
  assert.ok(GOOGLE_WORKSPACE_TOOL_DEFINITIONS.every(item => /read-only|read\s|search/i.test(item.function.description)));
  assert.ok(!names.some(name => /create|edit|delete|share|write/i.test(name)));
});

test("per-user OAuth state is single-use, account-bound, and encrypted tokens never appear in status or storage plaintext", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef });
  const { state, hash } = await connect(mock);
  assert.equal(store.connectStates.has(hash), true);
  assert.equal(store.connectStates.has(state), false, "the raw OAuth state is never stored");
  assert.ok(/^[0-9a-f]{64}$/.test(hash));
  await assert.rejects(mock.service.completeConnection(OTHER_USER_ID, { state, code: "oauth-code-test" }), error => error.code === "GOOGLE_ACCOUNT_MISMATCH");

  const connected = await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  assert.equal(connected.connected, true);
  assert.deepEqual(connected.account, { email: "workspace-user@example.test", name: "Workspace User" });
  const saved = await store.getConnection(USER_ID);
  assert.equal(saved.googleSubject, "google-subject-009988");
  assert.equal(saved.accessTokenExpiresAt.getTime(), NOW + 3_600_000);
  assert.ok(saved.accessTokenEnvelope);
  assert.ok(saved.refreshTokenEnvelope);
  assert.equal(JSON.stringify(saved).includes(ACCESS_TOKEN), false);
  assert.equal(JSON.stringify(saved).includes(REFRESH_TOKEN), false);
  assert.equal(JSON.stringify(saved.accessTokenEnvelope).includes("accessToken"), false);
  assert.ok(saved.grantedScopes.includes("https://www.googleapis.com/auth/documents.readonly"));

  const status = await mock.service.getStatus(USER_ID);
  assert.equal(status.connected, true);
  assert.equal(status.account.email, "workspace-user@example.test");
  assert.equal(JSON.stringify(status).includes(ACCESS_TOKEN), false);
  assert.equal(JSON.stringify(status).includes(REFRESH_TOKEN), false);
  await assert.rejects(mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" }), error => error.code === "GOOGLE_OAUTH_STATE_INVALID");
});

test("Drive search and file metadata are bounded, read-only, and sanitize unsafe links", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  const results = await mock.service.executeTool("google_drive_search_files", { query: "Budget", kind: "docs", limit: 2 }, { userId: USER_ID });
  assert.equal(results.ok, true);
  assert.equal(results.files.length, 2);
  assert.equal(results.files[0].name, "Budget plan");
  assert.equal(results.files[0].webViewLink, "https://docs.google.com/document/d/drive-file-001/edit");
  assert.equal("webViewLink" in results.files[1], false, "unapproved external links are not returned");
  assert.match(mock.apiCalls.at(-1).url, /mimeType/);
  const metadata = await mock.service.executeTool("google_drive_get_file", { fileId: "drive-file-001" }, { userId: USER_ID });
  assert.equal(metadata.file.id, "drive-file-001");
  assert.ok(mock.apiCalls.every(call => call.method === "GET"));
  assert.equal(JSON.stringify(results).includes(ACCESS_TOKEN), false);
});

test("Docs, Sheets, and Slides return bounded text while redacting credential-like values", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });

  const document = await mock.service.executeTool("google_docs_get_document", { documentId: "doc-file-001", maxCharacters: 4_000 }, { userId: USER_ID });
  assert.equal(document.document.title, "Planning notes");
  assert.match(document.document.text, /Quarterly planning/);
  assert.match(document.document.text, /Forecast table/);
  assert.match(document.document.text, /API_KEY = "\[REDACTED\]"/);
  assert.equal(document.document.text.includes("private-google-secret-1234567890"), false);
  assert.equal(document.document.truncated, false);

  const sheet = await mock.service.executeTool("google_sheets_get_values", { spreadsheetId: "sheet-file-001", range: "'Quarter 1'!A1:B2" }, { userId: USER_ID });
  assert.equal(sheet.rowCount, 2);
  assert.deepEqual(sheet.values[0], ["Item", "Value"]);
  assert.match(sheet.values[1][1], /TOKEN=\[REDACTED\]/);
  assert.equal(sheet.values[1][1].includes("sheet-secret-value"), false);

  const slides = await mock.service.executeTool("google_slides_get_presentation", { presentationId: "slides-file-001", maxCharacters: 4_000 }, { userId: USER_ID });
  assert.equal(slides.presentation.title, "Quarterly review");
  assert.match(slides.presentation.slides[0].text, /Q4 results/);
  assert.match(slides.presentation.slides[0].text, /PASSWORD: \[REDACTED\]/);
  assert.equal(slides.presentation.slides[0].text.includes("slide-secret-value"), false);
  assert.ok(mock.apiCalls.every(call => call.method === "GET"));
});

test("expired access tokens refresh server-side and the refresh token remains encrypted", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  nowRef.value += 3_600_000;
  const results = await mock.service.executeTool("google_drive_search_files", { query: "Budget", limit: 1 }, { userId: USER_ID });
  assert.equal(results.files.length, 1);
  assert.equal(mock.oauthCalls.filter(call => call.form.grant_type === "refresh_token").length, 1);
  assert.equal(mock.apiCalls.at(-1).authorization, `Bearer ${REFRESHED_TOKEN}`);
  const saved = await store.getConnection(USER_ID);
  assert.equal(JSON.stringify(saved).includes(REFRESHED_TOKEN), false);
  assert.equal(JSON.stringify(saved).includes(REFRESH_TOKEN), false);
  assert.ok(new Date(saved.accessTokenExpiresAt).getTime() > nowRef.value);
});

test("invalid identifiers, ranges, missing authorization, and changed encryption keys fail closed", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  const before = mock.apiCalls.length;
  await assert.rejects(mock.service.executeTool("google_drive_get_file", { fileId: "../../attacker" }, { userId: USER_ID }), error => error.code === "GOOGLE_FILE_ID_INVALID");
  await assert.rejects(mock.service.executeTool("google_sheets_get_values", { spreadsheetId: "sheet-file-001", range: "A1!B2 or 1=1" }, { userId: USER_ID }), error => error.code === "GOOGLE_SHEETS_RANGE_INVALID");
  assert.equal(mock.apiCalls.length, before);

  const changedKeyService = createGoogleWorkspaceConnectorService({ store, env: { ...ENV, GOOGLE_CREDENTIAL_ENCRYPTION_KEY: "a-different-encryption-key-material-0123456789" }, fetchImpl: mock.fetchImpl, now: () => nowRef.value, userId: USER_ID });
  await assert.rejects(changedKeyService.executeTool("google_drive_search_files", { query: "Budget" }, { userId: USER_ID }), error => error.code === "GOOGLE_TOKEN_DECRYPT_FAILED");
  await assert.rejects(mock.service.executeTool("google_drive_search_files", { query: "Budget" }, { userId: OTHER_USER_ID }), error => error.code === "GOOGLE_ACCOUNT_MISMATCH");
});

test("Google token encryption uses authenticated envelopes and refuses weak keys", () => {
  const token = "google-oauth-token-should-not-appear-in-the-database";
  const envelope = encryptGoogleOAuthToken(token, ENV);
  assert.equal(envelope.version, 1);
  assert.match(envelope.iv, /^[A-Za-z0-9_-]{16}$/);
  assert.match(envelope.tag, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(JSON.stringify(envelope).includes(token), false);
  assert.throws(() => encryptGoogleOAuthToken(token, { GOOGLE_CREDENTIAL_ENCRYPTION_KEY: "short" }), error => error.code === "GOOGLE_CREDENTIAL_ENCRYPTION_KEY_MISSING");
  assert.throws(() => encryptGoogleOAuthToken("short", ENV), error => error.code === "GOOGLE_OAUTH_TOKEN_INVALID");
  const emptyConfigService = createGoogleWorkspaceConnectorService({ store: new MemoryStore(), env: {}, userId: USER_ID });
  assert.equal(emptyConfigService.configured(), false);
  assert.ok(emptyConfigService);
});
