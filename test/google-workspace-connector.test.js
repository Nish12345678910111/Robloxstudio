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
const ALL_GRANTED_SCOPES = "openid email profile https://www.googleapis.com/auth/drive.metadata.readonly https://www.googleapis.com/auth/documents.readonly https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/presentations.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/gmail.send";

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

class MemoryStore {
  constructor() { this.connections = new Map(); this.connectStates = new Map(); this.writeProposals = new Map(); this.writePolicies = new Map(); this.limits = new Map(); }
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
    if (previous && previous.googleSubject !== connection.googleSubject) {
      for (const [key, policy] of this.writePolicies) if (policy.ownerUserId === ownerUserId && policy.googleSubject !== connection.googleSubject) this.writePolicies.delete(key);
    }
    const row = { ...structuredClone(connection), ownerUserId, connectedAt: previous?.connectedAt || new Date(NOW).toISOString() };
    this.connections.set(ownerUserId, row);
    return structuredClone(row);
  }
  policyKey(ownerUserId, googleSubject, policyScope) { return `${ownerUserId}:${googleSubject}:${policyScope}`; }
  async getWritePolicy(ownerUserId, googleSubject, action) {
    if (!["docs_create", "sheets_create", "slides_create"].includes(action)) return null;
    return structuredClone(this.writePolicies.get(this.policyKey(ownerUserId, googleSubject, "all_create"))
      || this.writePolicies.get(this.policyKey(ownerUserId, googleSubject, action)) || null);
  }
  async listWritePolicies(ownerUserId) {
    const connection = this.connections.get(ownerUserId);
    if (!connection) return [];
    return [...this.writePolicies.values()]
      .filter(policy => policy.ownerUserId === ownerUserId && policy.googleSubject === connection.googleSubject)
      .map(policy => structuredClone(policy));
  }
  async saveWritePolicy({ ownerUserId, googleSubject, policyScope }) {
    if (!["all_create", "docs_create", "sheets_create", "slides_create"].includes(policyScope)) throw new TypeError("Invalid test policy scope");
    const connection = this.connections.get(ownerUserId);
    if (!connection || connection.googleSubject !== googleSubject) throw new Error("Google account changed");
    if (!connection.grantedScopes.includes("https://www.googleapis.com/auth/drive.file")) throw new Error("Google create scope required");
    if (policyScope === "all_create") {
      for (const [key, policy] of this.writePolicies) if (policy.ownerUserId === ownerUserId && policy.googleSubject === googleSubject && policy.policyScope !== "all_create") this.writePolicies.delete(key);
    } else {
      const global = this.writePolicies.get(this.policyKey(ownerUserId, googleSubject, "all_create"));
      if (global) return structuredClone(global);
    }
    const key = this.policyKey(ownerUserId, googleSubject, policyScope);
    const policy = { ownerUserId, googleSubject, policyScope, createdAt: new Date(NOW).toISOString() };
    this.writePolicies.set(key, policy);
    return structuredClone(policy);
  }
  async removeWritePolicy(ownerUserId, policyScope) {
    const connection = this.connections.get(ownerUserId);
    if (!connection) return { removed: false };
    const removed = this.writePolicies.delete(this.policyKey(ownerUserId, connection.googleSubject, policyScope));
    return { removed };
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
    for (const [key, policy] of this.writePolicies) if (policy.ownerUserId === ownerUserId) this.writePolicies.delete(key);
    for (const [hash, state] of this.connectStates) if (state.ownerUserId === ownerUserId) this.connectStates.delete(hash);
    for (const proposal of this.writeProposals.values()) if (proposal.ownerUserId === ownerUserId && proposal.status === "pending") { proposal.status = "cancelled"; proposal.payloadEnvelope = null; }
    return existed;
  }
  async saveWriteProposal(proposal) {
    const row = { ...structuredClone(proposal), status: "pending", resultSummary: "" };
    this.writeProposals.set(row.id, row);
    return structuredClone(row);
  }
  async listPendingWriteProposals(ownerUserId, _env, now = NOW) {
    return [...this.writeProposals.values()].filter(row => row.ownerUserId === ownerUserId && row.status === "pending" && new Date(row.expiresAt).getTime() > Number(now)).map(row => structuredClone(row));
  }
  async claimWriteProposal(ownerUserId, proposalId, now = NOW) {
    const row = this.writeProposals.get(proposalId);
    if (!row || row.ownerUserId !== ownerUserId) return { proposal: null, reason: "not_found" };
    if (row.status !== "pending") return { proposal: structuredClone(row), reason: row.status };
    if (new Date(row.expiresAt).getTime() <= Number(now)) { row.status = "expired"; row.payloadEnvelope = null; return { proposal: structuredClone(row), reason: "expired" }; }
    row.status = "executing";
    row.decidedAt = new Date(Number(now));
    return { proposal: structuredClone(row), reason: "claimed" };
  }
  async cancelWriteProposal(ownerUserId, proposalId) {
    const row = this.writeProposals.get(proposalId);
    if (!row || row.ownerUserId !== ownerUserId || row.status !== "pending") return false;
    row.status = "cancelled";
    row.payloadEnvelope = null;
    row.resultSummary = "Denied. No Google or Gmail action was performed.";
    return true;
  }
  async finalizeWriteProposal(ownerUserId, proposalId, status, resultSummary, _env, _now, resultFile = null) {
    const row = this.writeProposals.get(proposalId);
    if (!row || row.ownerUserId !== ownerUserId || row.status !== "executing") return false;
    row.status = status === "executed" ? "executed" : "failed";
    row.payloadEnvelope = null;
    row.resultSummary = resultSummary;
    row.resultFile = status === "executed" && resultFile ? structuredClone(resultFile) : null;
    return true;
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

function createMockGoogleApi({ store, nowRef, failDocPopulate = false, failDocCleanup = false, failGmailSend = false, unknownGmailSend = false, failGmailDraft = false, expectedDocTitle = "Trees: A Brief Guide", omitAuthorizationScope = false, authorizationScopeResponse = ALL_GRANTED_SCOPES } = {}) {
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
        ...(!omitAuthorizationScope ? { scope: authorizationScopeResponse } : {}),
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
    apiCalls.push({ url: url.toString(), method: init.method || "GET", authorization: init.headers?.authorization || "", body: init.body ? JSON.parse(init.body) : null });
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    if (url.origin === "https://openidconnect.googleapis.com") {
      assert.equal(init.headers.authorization, `Bearer ${currentAccessToken}`);
      return jsonResponse({ sub: "google-subject-009988", email: "workspace-user@example.test", email_verified: true, name: "Workspace User" });
    }
    if (url.origin === "https://gmail.googleapis.com" && url.pathname === "/gmail/v1/users/me/messages" && (init.method || "GET") === "GET") {
      assert.equal(init.headers.authorization, `Bearer ${currentAccessToken}`);
      assert.equal(url.searchParams.get("fields"), "messages(id,threadId),resultSizeEstimate");
      return jsonResponse({ resultSizeEstimate: 2, messages: [
        { id: "gmail-message-001", threadId: "gmail-thread-001" },
        { id: "gmail-html-001", threadId: "gmail-thread-001" },
      ] });
    }
    if (url.origin === "https://gmail.googleapis.com" && url.pathname === "/gmail/v1/users/me/messages/gmail-message-001" && (init.method || "GET") === "GET") {
      assert.equal(url.searchParams.get("format"), "full");
      return jsonResponse({
        id: "gmail-message-001", threadId: "gmail-thread-001", internalDate: String(NOW),
        snippet: "Quarterly plans attached",
        payload: { mimeType: "multipart/mixed", headers: [
          { name: "From", value: "sender@example.test" },
          { name: "To", value: "workspace-user@example.test" },
          { name: "Subject", value: "Quarterly plans" },
          { name: "Date", value: "Thu, 12 Dec 2026 12:00:00 +0000" },
        ], parts: [
          { mimeType: "text/plain", body: { data: Buffer.from("Project plan\nAPI_KEY=private-gmail-secret-1234567890\n", "utf8").toString("base64url") } },
          { mimeType: "application/pdf", filename: "financial-statement.pdf", body: { attachmentId: "must-not-be-downloaded" } },
        ] },
      });
    }
    if (url.origin === "https://gmail.googleapis.com" && url.pathname === "/gmail/v1/users/me/messages/gmail-html-001" && (init.method || "GET") === "GET") {
      return jsonResponse({
        id: "gmail-html-001", threadId: "gmail-thread-001", payload: { mimeType: "text/html", headers: [
          { name: "From", value: "sender@example.test" }, { name: "Subject", value: "HTML excerpt" },
        ], body: { data: Buffer.from("<p>Hello&nbsp;<b>team</b></p><script>secret()</script>", "utf8").toString("base64url") } },
      });
    }
    if (url.origin === "https://gmail.googleapis.com" && url.pathname === "/gmail/v1/users/me/drafts" && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.equal(typeof body.message?.raw, "string");
      assert.ok(body.message.raw.length < 40_000);
      if (failGmailDraft) return jsonResponse({ error: "draft denied" }, 403);
      return jsonResponse({ id: "gmail-draft-001", message: { id: "gmail-message-001", threadId: "gmail-thread-001" } });
    }
    if (url.origin === "https://gmail.googleapis.com" && url.pathname === "/gmail/v1/users/me/messages/send" && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.equal(typeof body.raw, "string");
      assert.ok(body.raw.length < 40_000);
      if (unknownGmailSend) throw new TypeError("Simulated lost connection after submission");
      if (failGmailSend) return jsonResponse({ error: "temporarily unavailable" }, 503);
      return jsonResponse({ id: "gmail-sent-001", threadId: "gmail-thread-001" });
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
    if (url.origin === "https://www.googleapis.com" && url.pathname === "/drive/v3/files/created-doc-001" && init.method === "DELETE") {
      return failDocCleanup ? jsonResponse({ error: "delete denied" }, 403) : jsonResponse({ id: "created-doc-001" });
    }
    if (url.origin === "https://docs.googleapis.com" && url.pathname === "/v1/documents" && init.method === "POST") {
      assert.equal(init.headers.authorization, `Bearer ${currentAccessToken}`);
      assert.deepEqual(JSON.parse(init.body), { title: expectedDocTitle });
      return jsonResponse({ documentId: "created-doc-001", title: expectedDocTitle });
    }
    if (url.origin === "https://docs.googleapis.com" && url.pathname === "/v1/documents/created-doc-001:batchUpdate" && init.method === "POST") {
      assert.equal(init.headers.authorization, `Bearer ${currentAccessToken}`);
      const insertedText = JSON.parse(init.body).requests[0].insertText.text;
      assert.equal(typeof insertedText, "string");
      assert.ok(insertedText.length > 0 && insertedText.length <= 16_000);
      return failDocPopulate ? jsonResponse({ error: "populate denied" }, 403) : jsonResponse({ documentId: "created-doc-001", replies: [{}] });
    }
    if (url.origin === "https://docs.googleapis.com") {
      assert.equal(url.pathname, "/v1/documents/doc-file-001");
      return jsonResponse({ documentId: "doc-file-001", title: "Planning notes", body: { content: [
        { paragraph: { elements: [{ textRun: { content: "Quarterly planning\n" } }, { textRun: { content: "API_KEY = \"private-google-secret-1234567890\"\n" } }] } },
        { table: { tableRows: [{ tableCells: [{ content: [{ paragraph: { elements: [{ textRun: { content: "Forecast table\n" } }] } }] }] }] } },
      ] } });
    }
    if (url.origin === "https://sheets.googleapis.com" && url.pathname === "/v4/spreadsheets" && init.method === "POST") {
      assert.deepEqual(JSON.parse(init.body), { properties: { title: "Trees" }, sheets: [{ properties: { title: "Tree Facts", index: 0 } }] });
      return jsonResponse({ spreadsheetId: "created-sheet-001", properties: { title: "Trees" }, spreadsheetUrl: "https://docs.google.com/spreadsheets/d/created-sheet-001/edit" });
    }
    if (url.origin === "https://sheets.googleapis.com" && url.pathname.includes("created-sheet-001/values/") && init.method === "PUT") {
      assert.equal(url.searchParams.get("valueInputOption"), "RAW");
      assert.deepEqual(JSON.parse(init.body).values[0], ["Tree", "Benefit"]);
      assert.ok(init.headers.authorization.startsWith("Bearer "));
      return jsonResponse({ updatedCells: 4, updatedRows: 2 });
    }
    if (url.origin === "https://sheets.googleapis.com") {
      assert.equal(url.pathname, "/v4/spreadsheets/sheet-file-001/values/'Quarter%201'!A1%3AB2");
      assert.equal(url.searchParams.get("valueRenderOption"), "FORMATTED_VALUE");
      return jsonResponse({ range: "'Quarter 1'!A1:B2", majorDimension: "ROWS", values: [["Item", "Value"], ["Token", "TOKEN=sheet-secret-value-1234567890"]] });
    }
    if (url.origin === "https://slides.googleapis.com" && url.pathname === "/v1/presentations" && init.method === "POST") {
      assert.deepEqual(JSON.parse(init.body), { title: "Trees: The Living World" });
      return jsonResponse({ presentationId: "created-slides-001", title: "Trees: The Living World", slides: [] });
    }
    if (url.origin === "https://slides.googleapis.com" && url.pathname === "/v1/presentations/created-slides-001:batchUpdate" && init.method === "POST") {
      const requests = JSON.parse(init.body).requests;
      assert.ok(requests.some(request => request.createSlide?.objectId));
      assert.ok(requests.some(request => request.insertText?.text === "What is a tree?"));
      return jsonResponse({ presentationId: "created-slides-001", replies: [] });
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
  assert.ok(scopes.includes("https://www.googleapis.com/auth/drive.file"), "file creation uses the per-file Drive scope rather than broad Drive access");
  assert.ok(scopes.includes("https://www.googleapis.com/auth/gmail.readonly"));
  assert.ok(scopes.includes("https://www.googleapis.com/auth/gmail.compose"));
  assert.ok(scopes.includes("https://www.googleapis.com/auth/gmail.send"));
  assert.ok(!scopes.some(scope => scope === "https://www.googleapis.com/auth/drive"), "the connector never requests broad Drive access");
  assert.ok(mock.service.forUser(USER_ID));
  return { state, hash };
}

test("Google Workspace exposes bounded read tools and approval-proposed file creation tools", () => {
  const names = GOOGLE_WORKSPACE_TOOL_DEFINITIONS.map(item => item.function.name);
  assert.deepEqual(names, ["google_drive_search_files", "google_drive_get_file", "google_docs_get_document", "google_sheets_get_values", "google_slides_get_presentation", "google_gmail_search_messages", "google_gmail_get_message", "google_docs_create_document", "google_sheets_create_spreadsheet", "google_slides_create_presentation", "google_gmail_create_draft", "google_gmail_send_message"]);
  assert.ok(GOOGLE_WORKSPACE_TOOL_DEFINITIONS.every(item => item.function.parameters.additionalProperties === false));
  assert.ok(GOOGLE_WORKSPACE_TOOL_DEFINITIONS.every(item => /\b(?:read|search)\b|approval/i.test(item.function.description)));
  assert.ok(names.filter(name => /create|send/.test(name)).every(name => /approved|approval/i.test(GOOGLE_WORKSPACE_TOOL_DEFINITIONS.find(item => item.function.name === name).function.description)));
  assert.ok(/one-time individual approval/.test(GOOGLE_WORKSPACE_TOOL_DEFINITIONS.find(item => item.function.name === "google_gmail_send_message").function.description));
  assert.ok(!names.some(name => /delete|share/.test(name)), "there are no Google delete or share tools");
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
  assert.ok(saved.grantedScopes.includes("https://www.googleapis.com/auth/drive.file"));

  const status = await mock.service.getStatus(USER_ID);
  assert.equal(status.connected, true);
  assert.equal(status.canCreateFiles, true);
  assert.equal(status.scopeStatusKnown, true);
  assert.equal(status.permissions.length, 8);
  assert.equal(status.canReadGmail, true);
  assert.equal(status.canCreateGmailDrafts, true);
  assert.equal(status.canSendGmail, true);
  assert.deepEqual(status.missingPermissions, []);
  assert.equal(status.account.email, "workspace-user@example.test");
  assert.equal(JSON.stringify(status).includes(ACCESS_TOKEN), false);
  assert.equal(JSON.stringify(status).includes(REFRESH_TOKEN), false);
  await assert.rejects(mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" }), error => error.code === "GOOGLE_OAUTH_STATE_INVALID");
});

test("an OAuth token response with omitted scope records the requested scopes instead of leaving the connector falsely read-only", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef, omitAuthorizationScope: true });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  const status = await mock.service.getStatus(USER_ID);
  assert.equal(status.canCreateFiles, true);
  assert.equal(status.scopeStatusKnown, true);
  assert.deepEqual(status.missingPermissions, []);
  assert.ok(status.permissions.every(permission => permission.granted));
});

test("Google Workspace status names every requested scope missing from the saved account grant", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({
    store,
    nowRef,
    authorizationScopeResponse: "openid email profile https://www.googleapis.com/auth/drive.metadata.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/gmail.send",
  });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  const status = await mock.service.getStatus(USER_ID);
  assert.equal(status.canCreateFiles, true);
  assert.deepEqual(status.missingPermissions.map(permission => permission.key), ["docs_read", "sheets_read", "slides_read"]);
  assert.deepEqual(status.missingPermissions.map(permission => permission.scope), [
    "https://www.googleapis.com/auth/documents.readonly",
    "https://www.googleapis.com/auth/spreadsheets.readonly",
    "https://www.googleapis.com/auth/presentations.readonly",
  ]);
  assert.ok(status.missingPermissions.every(permission => permission.granted === false));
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

test("Gmail search and message reads require the separate Gmail read grant and return bounded sanitized text without attachments", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });

  const results = await mock.service.executeTool("google_gmail_search_messages", { query: "from:sender@example.test newer_than:14d", limit: 2 }, { userId: USER_ID });
  assert.equal(results.resultSizeEstimate, 2);
  assert.deepEqual(results.messages, [
    { id: "gmail-message-001", threadId: "gmail-thread-001" },
    { id: "gmail-html-001", threadId: "gmail-thread-001" },
  ]);
  const message = await mock.service.executeTool("google_gmail_get_message", { messageId: "gmail-message-001", maxCharacters: 4_000 }, { userId: USER_ID });
  assert.deepEqual(message.account, { email: "workspace-user@example.test" });
  assert.equal(message.message.subject, "Quarterly plans");
  assert.equal(message.message.from, "sender@example.test");
  assert.match(message.message.body, /Project plan/);
  assert.match(message.message.body, /API_KEY=\[REDACTED\]/);
  assert.equal(message.message.body.includes("private-gmail-secret-1234567890"), false);
  assert.equal("attachments" in message.message, false);
  assert.equal(mock.apiCalls.some(call => call.url.includes("must-not-be-downloaded")), false);
  const htmlMessage = await mock.service.executeTool("google_gmail_get_message", { messageId: "gmail-html-001" }, { userId: USER_ID });
  assert.match(htmlMessage.message.body, /Hello team/);
  assert.doesNotMatch(htmlMessage.message.body, /secret\(\)/);
  assert.ok(mock.apiCalls.every(call => call.method === "GET"), "Gmail reads use only read-only HTTP requests");

  const connection = store.connections.get(USER_ID);
  connection.grantedScopes = connection.grantedScopes.filter(scope => scope !== "https://www.googleapis.com/auth/gmail.readonly");
  assert.equal((await mock.service.getStatus(USER_ID)).canReadGmail, false);
  const callsBeforeDeniedRead = mock.apiCalls.length;
  await assert.rejects(mock.service.executeTool("google_gmail_search_messages", { query: "from:sender@example.test" }, { userId: USER_ID }), error => error.code === "GOOGLE_GMAIL_SCOPE_REQUIRED");
  assert.equal(mock.apiCalls.length, callsBeforeDeniedRead, "missing Gmail read permission is blocked before an API call");
});

test("Gmail draft creation is encrypted, account-bound, always individually approved, and idempotent", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  const callsAfterConnect = mock.apiCalls.length;
  const exactEmail = {
    to: ["friend@example.test"],
    cc: ["copy@example.test"],
    bcc: ["blind@example.test"],
    subject: "A café update",
    body: "Hello friend.\nThe next project review is Friday.",
  };

  const proposal = await mock.service.executeTool("google_gmail_create_draft", exactEmail, { userId: USER_ID });
  assert.equal(proposal.pending, true);
  assert.equal(proposal.approvalRequired, true);
  assert.equal(proposal.uiProposal.action, "gmail_draft");
  assert.equal(proposal.uiProposal.approvalAvailable, true);
  assert.equal(proposal.uiProposal.preview.from, "workspace-user@example.test");
  assert.deepEqual(proposal.uiProposal.preview.to, exactEmail.to);
  assert.deepEqual(proposal.uiProposal.preview.cc, exactEmail.cc);
  assert.deepEqual(proposal.uiProposal.preview.bcc, exactEmail.bcc);
  assert.equal(proposal.uiProposal.preview.subject, exactEmail.subject);
  assert.equal(proposal.uiProposal.preview.body, exactEmail.body);
  assert.equal(mock.apiCalls.length, callsAfterConnect, "preparing a draft never calls the Gmail write API");
  const storedProposal = store.writeProposals.get(proposal.uiProposal.id);
  assert.equal(storedProposal.target, "Gmail draft creation");
  assert.equal(JSON.stringify(storedProposal).includes("friend@example.test"), false, "recipient addresses are encrypted, not written to proposal metadata");
  assert.equal(JSON.stringify(storedProposal).includes(exactEmail.subject), false);
  assert.equal(JSON.stringify(storedProposal).includes("Hello friend"), false);

  await assert.rejects(mock.service.decideProposal(USER_ID, proposal.uiProposal.id, "always_tool"), error => error.code === "GOOGLE_GMAIL_INDIVIDUAL_APPROVAL_REQUIRED");
  assert.equal(storedProposal.status, "pending", "attempting to save an automatic Gmail rule leaves the card awaiting the owner's choice");
  assert.equal(mock.apiCalls.length, callsAfterConnect);
  const created = await mock.service.decideProposal(USER_ID, proposal.uiProposal.id, "approve");
  assert.equal(created.status, "executed");
  assert.match(created.summary, /Gmail confirmed creating one draft/);
  assert.doesNotMatch(created.summary, /friend@example\.test|A café update|Hello friend/);
  assert.equal(mock.apiCalls.length, callsAfterConnect + 1);
  const gmailWrite = mock.apiCalls.at(-1);
  assert.equal(gmailWrite.method, "POST");
  assert.equal(new URL(gmailWrite.url).pathname, "/gmail/v1/users/me/drafts");
  const rawMessage = Buffer.from(gmailWrite.body.message.raw, "base64url").toString("utf8");
  const [headers, encodedBody] = rawMessage.split("\r\n\r\n");
  assert.match(headers, /To: friend@example\.test/);
  assert.match(headers, /Cc: copy@example\.test/);
  assert.match(headers, /Bcc: blind@example\.test/);
  assert.match(headers, /Subject: =\?UTF-8\?B\?/);
  assert.equal(Buffer.from(encodedBody.replace(/\s/g, ""), "base64").toString("utf8"), exactEmail.body);
  const repeated = await mock.service.decideProposal(USER_ID, proposal.uiProposal.id, "approve");
  assert.equal(repeated.status, "executed");
  assert.equal(repeated.idempotent, true);
  assert.equal(mock.apiCalls.length, callsAfterConnect + 1, "reapproving the same draft card never creates another draft");
});

test("Gmail send needs its separate scope and an uncertain outcome is never retried for the same approval", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef, unknownGmailSend: true });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  const proposal = await mock.service.executeTool("google_gmail_send_message", {
    to: ["recipient@example.test"], subject: "Send only after review", body: "A short approved message.",
  }, { userId: USER_ID });
  assert.equal(proposal.pending, true);
  assert.equal(proposal.uiProposal.action, "gmail_send");
  assert.equal(proposal.uiProposal.preview.from, "workspace-user@example.test");
  const writesBeforeApproval = mock.apiCalls.length;
  const result = await mock.service.decideProposal(USER_ID, proposal.uiProposal.id, "approve");
  assert.equal(result.status, "failed");
  assert.equal(result.uncertain, true);
  assert.match(result.summary, /outcome is uncertain/);
  assert.match(result.summary, /Sent mail or Drafts/);
  assert.equal(store.writeProposals.get(proposal.uiProposal.id).status, "failed");
  assert.equal(store.writeProposals.get(proposal.uiProposal.id).payloadEnvelope, null);
  assert.equal(mock.apiCalls.length, writesBeforeApproval + 1);
  const sendCall = mock.apiCalls.at(-1);
  assert.equal(sendCall.method, "POST");
  assert.equal(new URL(sendCall.url).pathname, "/gmail/v1/users/me/messages/send");
  const retry = await mock.service.decideProposal(USER_ID, proposal.uiProposal.id, "approve");
  assert.equal(retry.status, "failed");
  assert.equal(retry.uncertain, true);
  assert.equal(retry.idempotent, true);
  assert.equal(mock.apiCalls.length, writesBeforeApproval + 1, "a retry of the same possibly-sent approval makes no second send request");
});

test("Gmail draft and send require separate owner-granted scopes", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const grantedWithoutSend = ALL_GRANTED_SCOPES.replace(" https://www.googleapis.com/auth/gmail.send", "");
  const mock = createMockGoogleApi({ store, nowRef, authorizationScopeResponse: grantedWithoutSend });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  const status = await mock.service.getStatus(USER_ID);
  assert.equal(status.canCreateGmailDrafts, true);
  assert.equal(status.canSendGmail, false);
  assert.deepEqual(status.missingPermissions.map(permission => permission.key), ["gmail_send"]);
  const pendingDraft = await mock.service.executeTool("google_gmail_create_draft", { to: ["friend@example.test"], subject: "Draft", body: "Body." }, { userId: USER_ID });
  assert.equal(pendingDraft.pending, true);
  await assert.rejects(mock.service.executeTool("google_gmail_send_message", { to: ["friend@example.test"], subject: "Send", body: "Body." }, { userId: USER_ID }), error => error.code === "GOOGLE_GMAIL_SCOPE_REQUIRED");
  await mock.service.decideProposal(USER_ID, pendingDraft.uiProposal.id, "deny");
  assert.equal(mock.apiCalls.some(call => call.method === "POST" && call.url.includes("gmail.googleapis.com")), false);
});

test("Google file creation stages encrypted owner-bound proposals and writes Docs, Sheets, and Slides only after one-time approval", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  const callsAfterConnect = mock.apiCalls.length;

  const docContent = "Trees store carbon, provide habitat, and protect soil.";
  const docProposal = await mock.service.executeTool("google_docs_create_document", { title: "Trees: A Brief Guide", content: docContent }, { userId: USER_ID });
  assert.equal(docProposal.pending, true);
  assert.equal(docProposal.approvalRequired, true);
  assert.equal(docProposal.uiProposal.approvalAvailable, true);
  assert.equal(docProposal.uiProposal.preview.title, "Trees: A Brief Guide");
  assert.equal(docProposal.uiProposal.preview.characterCount, docContent.length);
  assert.equal("excerpt" in docProposal.uiProposal.preview, false);
  assert.equal(JSON.stringify(docProposal.uiProposal).includes(docContent), false, "the action card never receives the document body");
  assert.equal(mock.apiCalls.length, callsAfterConnect, "proposing a file performs no Google write request");
  const storedDocProposal = store.writeProposals.get(docProposal.uiProposal.id);
  assert.equal(storedDocProposal.status, "pending");
  assert.equal(storedDocProposal.target, "Google Doc");
  assert.equal(storedDocProposal.preview.title, undefined);
  assert.equal(JSON.stringify(storedDocProposal).includes("Trees: A Brief Guide"), false, "file titles are encrypted with their contents rather than stored in plaintext proposal metadata");
  assert.equal(JSON.stringify(storedDocProposal).includes(docContent), false, "pending file contents are encrypted at rest");
  await assert.rejects(mock.service.decideProposal(OTHER_USER_ID, docProposal.uiProposal.id, "approve"), error => error.code === "GOOGLE_ACCOUNT_MISMATCH");

  const createdDoc = await mock.service.decideProposal(USER_ID, docProposal.uiProposal.id, "approve");
  assert.equal(createdDoc.status, "executed");
  assert.equal(createdDoc.file.url, "https://docs.google.com/document/d/created-doc-001/edit");
  assert.equal(store.writeProposals.get(docProposal.uiProposal.id).payloadEnvelope, null);
  const writesAfterFirstApproval = mock.apiCalls.length;
  const retriedDoc = await mock.service.decideProposal(USER_ID, docProposal.uiProposal.id, "approve");
  assert.equal(retriedDoc.status, "executed");
  assert.equal(retriedDoc.idempotent, true);
  assert.deepEqual(retriedDoc.file, createdDoc.file, "a repeated approval returns the existing file instead of creating a duplicate");
  assert.equal(mock.apiCalls.length, writesAfterFirstApproval, "an idempotent approval retry makes no second Google write");

  const sheetProposal = await mock.service.executeTool("google_sheets_create_spreadsheet", {
    title: "Trees",
    sheetName: "Tree Facts",
    values: [["Tree", "Benefit"], ["Oak", "Habitat"]],
  }, { userId: USER_ID });
  assert.equal(sheetProposal.uiProposal.preview.title, "Trees");
  assert.equal(sheetProposal.uiProposal.preview.rowCount, 2);
  assert.equal("sheetName" in sheetProposal.uiProposal.preview, false);
  assert.equal(JSON.stringify(sheetProposal.uiProposal).includes("Oak"), false, "sheet cell values never reach the action card");
  assert.equal(JSON.stringify(store.writeProposals.get(sheetProposal.uiProposal.id)).includes("Tree Facts"), false, "sheet tab names are encrypted with the grid");
  const createdSheet = await mock.service.decideProposal(USER_ID, sheetProposal.uiProposal.id, "approve");
  assert.equal(createdSheet.status, "executed");
  assert.equal(createdSheet.file.url, "https://docs.google.com/spreadsheets/d/created-sheet-001/edit");

  const slidesProposal = await mock.service.executeTool("google_slides_create_presentation", {
    title: "Trees: The Living World",
    slides: [{ title: "What is a tree?", body: "Trees are perennial plants with woody stems." }],
  }, { userId: USER_ID });
  assert.equal(slidesProposal.uiProposal.preview.title, "Trees: The Living World");
  assert.equal(JSON.stringify(slidesProposal.uiProposal).includes("What is a tree?"), false, "slide text never reaches the action card");
  assert.equal(JSON.stringify(store.writeProposals.get(slidesProposal.uiProposal.id)).includes("What is a tree?"), false, "slide titles and bodies are encrypted at rest");
  const createdSlides = await mock.service.decideProposal(USER_ID, slidesProposal.uiProposal.id, "approve");
  assert.equal(createdSlides.status, "executed");
  assert.equal(createdSlides.file.url, "https://docs.google.com/presentation/d/created-slides-001/edit");

  const deniedProposal = await mock.service.executeTool("google_docs_create_document", { title: "Not created", content: "This will be denied." }, { userId: USER_ID });
  const beforeDeny = mock.apiCalls.length;
  const denied = await mock.service.decideProposal(USER_ID, deniedProposal.uiProposal.id, "deny");
  assert.equal(denied.status, "cancelled");
  assert.equal(mock.apiCalls.length, beforeDeny, "denying a proposal never calls Google write APIs");
  await assert.rejects(mock.service.executeTool("google_docs_create_document", { title: "API_KEY=private-google-secret-1234567890", content: "Safe content." }, { userId: USER_ID }), error => error.code === "GOOGLE_CONTENT_CONTAINS_CREDENTIAL");
  assert.ok(mock.apiCalls.some(call => call.method === "POST" && call.url.includes("documents")));
  assert.ok(mock.apiCalls.some(call => call.method === "PUT" && call.url.includes("spreadsheets")));
  assert.ok(mock.apiCalls.some(call => call.method === "POST" && call.url.includes("presentations")));
});

test("saved Google file-creation rules match only their owner, Google account, and fixed tool scope and can be revoked", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });

  const firstDoc = await mock.service.executeTool("google_docs_create_document", { title: "Trees: A Brief Guide", content: "Trees store carbon and protect soil." }, { userId: USER_ID });
  assert.equal(firstDoc.pending, true);
  const allowedTool = await mock.service.decideProposal(USER_ID, firstDoc.uiProposal.id, "always_tool");
  assert.equal(allowedTool.status, "executed");
  assert.equal(allowedTool.decision, "always_tool");
  assert.equal(allowedTool.policySaved, true);
  assert.equal(allowedTool.policyScope, "docs_create");
  assert.deepEqual((await mock.service.getStatus(USER_ID)).approvalPolicies.map(policy => policy.policyScope), ["docs_create"]);

  const automaticDoc = await mock.service.executeTool("google_docs_create_document", { title: "Trees: A Brief Guide", content: "A second short guide." }, { userId: USER_ID });
  assert.equal(automaticDoc.automatic, true);
  assert.equal(automaticDoc.pending, false);
  assert.equal(automaticDoc.approvalRequired, false);
  assert.equal(automaticDoc.decision, "automatic");
  assert.equal("uiProposal" in automaticDoc, false);
  assert.match(automaticDoc.summary, /saved rule/);

  const sheetRequest = await mock.service.executeTool("google_sheets_create_spreadsheet", {
    title: "Trees", sheetName: "Tree Facts", values: [["Tree", "Benefit"], ["Oak", "Habitat"]],
  }, { userId: USER_ID });
  assert.equal(sheetRequest.pending, true, "a Docs-only rule does not authorize Sheets creation");
  assert.equal(JSON.stringify(sheetRequest.uiProposal).includes("Oak"), false);
  const allowedAll = await mock.service.decideProposal(USER_ID, sheetRequest.uiProposal.id, "always_google");
  assert.equal(allowedAll.status, "executed");
  assert.equal(allowedAll.decision, "always_google");
  assert.equal(allowedAll.policyScope, "all_create");
  assert.deepEqual((await mock.service.getStatus(USER_ID)).approvalPolicies.map(policy => policy.policyScope), ["all_create"], "the all-tools choice replaces narrower rules");

  const automaticSlides = await mock.service.executeTool("google_slides_create_presentation", {
    title: "Trees: The Living World", slides: [{ title: "What is a tree?", body: "Trees are perennial plants." }],
  }, { userId: USER_ID });
  assert.equal(automaticSlides.automatic, true, "the all-current-creation-tools rule matches the fixed Slides tool");
  assert.equal(automaticSlides.status, "executed");

  const sameGoogleAccount = await store.getConnection(USER_ID);
  await store.saveConnection(OTHER_USER_ID, sameGoogleAccount);
  const otherOwnerService = createGoogleWorkspaceConnectorService({
    store, env: ENV, fetchImpl: mock.fetchImpl, oauthFetchImpl: mock.oauthFetchImpl, now: () => nowRef.value, userId: OTHER_USER_ID,
  });
  const otherOwnerRequest = await otherOwnerService.executeTool("google_docs_create_document", {
    title: "Trees: A Brief Guide", content: "The other Nish owner must confirm this.",
  }, { userId: OTHER_USER_ID });
  assert.equal(otherOwnerRequest.pending, true, "a saved rule is not inherited by another Nish owner, even for the same Google subject");
  const otherOwnerDenied = await otherOwnerService.decideProposal(OTHER_USER_ID, otherOwnerRequest.uiProposal.id, "deny");
  assert.equal(otherOwnerDenied.status, "cancelled");

  await assert.rejects(mock.service.executeTool("google_drive_delete_file", {}, { userId: USER_ID }), error => error.code === "GOOGLE_TOOL_NOT_ALLOWED");
  const revoked = await mock.service.revokeApprovalPolicy(USER_ID, "all_create");
  assert.equal(revoked.removed, true);
  assert.deepEqual(revoked.approvalPolicies, []);
  const afterRevocation = await mock.service.executeTool("google_docs_create_document", { title: "Trees: A Brief Guide", content: "Require confirmation again." }, { userId: USER_ID });
  assert.equal(afterRevocation.pending, true);
  await mock.service.decideProposal(USER_ID, afterRevocation.uiProposal.id, "deny");
});

test("a connected read-only Google grant is explicitly prompted to reauthorize before file creation", async () => {
  const store = new MemoryStore();
  const nowRef = { value: NOW };
  const mock = createMockGoogleApi({ store, nowRef });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  const saved = store.connections.get(USER_ID);
  saved.grantedScopes = saved.grantedScopes.filter(scope => scope !== "https://www.googleapis.com/auth/drive.file");
  const readOnlyStatus = await mock.service.getStatus(USER_ID);
  assert.equal(readOnlyStatus.canCreateFiles, false);
  assert.deepEqual(readOnlyStatus.missingPermissions.map(permission => permission.key), ["create_files"]);
  await assert.rejects(mock.service.executeTool("google_docs_create_document", { title: "Trees", content: "A tree guide." }, { userId: USER_ID }), error => error.code === "GOOGLE_WRITE_SCOPE_REQUIRED");
  assert.equal(mock.apiCalls.length, 1, "the read-only grant cannot call a Google write endpoint");

  const reauthorization = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state: reauthorization.state, code: "oauth-code-test" });
  assert.equal((await mock.service.getStatus(USER_ID)).canCreateFiles, true, "granting drive.file through the connector's reauthorization path enables file proposals");
});

test("Google Doc approval distinguishes a cleaned-up write failure from a partial file that Google would not remove", async () => {
  for (const failDocCleanup of [false, true]) {
    const store = new MemoryStore();
    const nowRef = { value: NOW };
    const mock = createMockGoogleApi({ store, nowRef, failDocPopulate: true, failDocCleanup, expectedDocTitle: "Partial guide" });
    const { state } = await connect(mock);
    await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
    const proposal = await mock.service.executeTool("google_docs_create_document", { title: "Partial guide", content: "Partial Doc content" }, { userId: USER_ID });
    const result = await mock.service.decideProposal(USER_ID, proposal.uiProposal.id, "approve");
    const saved = store.writeProposals.get(proposal.uiProposal.id);
    if (!failDocCleanup) {
      assert.equal(result.ok, false);
      assert.equal(result.status, "failed");
      assert.match(result.error, /temporary blank file was removed/);
      assert.equal(result.file, undefined);
      assert.equal(saved.status, "failed");
      assert.ok(mock.apiCalls.some(call => call.method === "DELETE" && call.url.includes("created-doc-001")));
    } else {
      assert.equal(result.ok, true, "a file that could not be removed is reported as created, not falsely described as absent");
      assert.equal(result.status, "executed");
      assert.equal(result.partial, true);
      assert.ok(result.file.url.includes("created-doc-001"));
      assert.match(result.summary, /file may be blank/);
      assert.equal(saved.status, "executed");
      assert.ok(mock.apiCalls.some(call => call.method === "DELETE" && call.url.includes("created-doc-001")));
    }
    assert.equal(saved.payloadEnvelope, null, "the proposal body is erased after the approval attempt completes");
  }
});

test("a Google file is reported as created if saving the approval result fails after Google's write succeeds", async () => {
  const store = new MemoryStore();
  store.finalizeWriteProposal = async () => false;
  const mock = createMockGoogleApi({ store, nowRef: { value: NOW }, expectedDocTitle: "Status save" });
  const { state } = await connect(mock);
  await mock.service.completeConnection(USER_ID, { state, code: "oauth-code-test" });
  const proposal = await mock.service.executeTool("google_docs_create_document", { title: "Status save", content: "Partial Doc content" }, { userId: USER_ID });
  const result = await mock.service.decideProposal(USER_ID, proposal.uiProposal.id, "approve");
  assert.equal(result.ok, true);
  assert.equal(result.status, "executed");
  assert.equal(result.resultPersistenceWarning, true);
  assert.ok(result.file.url.includes("created-doc-001"));
  assert.match(result.summary, /file was created, but Nish could not save the approval result/);
  assert.equal(store.writeProposals.get(proposal.uiProposal.id).status, "executing");
  const writesAfterFirstAttempt = mock.apiCalls.length;
  const retry = await mock.service.decideProposal(USER_ID, proposal.uiProposal.id, "approve");
  assert.equal(retry.status, "executing");
  assert.equal(retry.idempotent, true);
  assert.equal(mock.apiCalls.length, writesAfterFirstAttempt, "an unpersisted completion is not re-executed, preventing duplicate Google files");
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
