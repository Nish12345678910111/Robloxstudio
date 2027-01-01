import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createGoogleWorkspaceHandlers } from "../functions/api/google.js";
import { GoogleWorkspaceConnectorError } from "../functions/_lib/google-workspace-connector.js";
import { onRequest as pagesMiddleware } from "../functions/_middleware.js";
import { GET as vercelApiGet, POST as vercelApiPost } from "../app/api/[[...path]]/route.js";
import {
  NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META,
  NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH,
} from "../cloudflare-pages/src/shared/nish-ai-seo.js";
import { getNishSitemapEntries, renderNishSitemapXml } from "../cloudflare-pages/src/shared/nish-devtools-sitemap.js";

const USER_ID = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const OTHER_USER_ID = "a12a8de7-5f4f-4a48-9c5a-cc6d9a451bcc";
const PAGES_ORIGIN = "https://nishproductions.pages.dev";
const API_ORIGIN = "https://nishcloudphone.vercel.app";
const REDIRECT_URI = `${PAGES_ORIGIN}/api/google/callback`;
const STATE = "S3l0c3RhZ2UtZXhhbXBsZS1zdGF0ZS1ub3QtcmVhbCE".padEnd(43, "x");
const DATABASE_CONNECTION_KEY = "google-routes-test-connection-key-".padEnd(64, "g");
const ENV = { GOOGLE_OAUTH_REDIRECT_URI: REDIRECT_URI, DATABASE_CONNECTION_KEY };
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const realFetch = globalThis.fetch;

function request(path, { method = "GET", origin = PAGES_ORIGIN, cookie = "", body, headers: extraHeaders = {}, host = PAGES_ORIGIN } = {}) {
  const url = new URL(`/api/google/${path}`, host);
  return new Request(url, {
    method,
    headers: {
      ...(origin ? { origin } : {}),
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...extraHeaders,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function handlersFor(service, { user = { id: USER_ID }, serviceFactory, getUserImpl } = {}) {
  const users = [];
  const factory = serviceFactory || (() => ({
    forUser(id) {
      users.push(id);
      return service;
    },
  }));
  return {
    users,
    handlers: createGoogleWorkspaceHandlers({ serviceFactory: factory, getUserImpl: getUserImpl || (async () => user) }),
  };
}

test("Google status, connect, and disconnect handlers are owner-scoped, same-origin, no-store endpoints", async () => {
  const calls = [];
  const authorizeUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorizeUrl.searchParams.set("state", STATE);
  authorizeUrl.searchParams.set("client_id", "test-client.apps.googleusercontent.com");
  const service = {
    async getStatus(userId) { calls.push(["status", userId]); return { ok: true, configured: true, connected: true, account: { email: "account@example.test", name: "Workspace User" } }; },
    async beginConnection(userId) { calls.push(["connect", userId]); return { ok: true, authorizeUrl: authorizeUrl.toString() }; },
    async disconnectAccount(userId) { calls.push(["disconnect", userId]); return { ok: true, disconnected: true }; },
  };
  const { handlers, users } = handlersFor(service);

  const status = await handlers.dispatch(request("status"), ENV, ["status"], "GET");
  assert.equal(status.status, 200);
  assert.equal(status.headers.get("cache-control"), "no-store, no-cache, must-revalidate");
  assert.equal((await status.json()).account.email, "account@example.test");

  const crossOrigin = await handlers.dispatch(request("connect", { method: "POST", origin: "https://attacker.example", body: {} }), ENV, ["connect"], "POST");
  assert.equal(crossOrigin.status, 403);
  assert.equal(calls.some(([name]) => name === "connect"), false, "a cross-origin request cannot begin OAuth");

  const connect = await handlers.dispatch(request("connect", { method: "POST", body: {} }), ENV, ["connect"], "POST");
  assert.equal(connect.status, 200);
  const connectResult = await connect.json();
  assert.equal(new URL(connectResult.authorizeUrl).origin, "https://accounts.google.com");
  assert.equal(new URL(connectResult.authorizeUrl).searchParams.get("state"), STATE);
  const setCookie = connect.headers.get("set-cookie");
  assert.match(setCookie, /^nish_google_connect_state=/);
  assert.match(setCookie, /Path=\/api\/google\/callback/);
  assert.match(setCookie, /Max-Age=600/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Lax/);

  const disconnect = await handlers.dispatch(request("disconnect", { method: "POST", body: {} }), ENV, ["disconnect"], "POST");
  assert.equal(disconnect.status, 200);
  assert.equal((await disconnect.json()).disconnected, true);
  assert.deepEqual(calls, [["status", USER_ID], ["connect", USER_ID], ["disconnect", USER_ID]]);
  assert.deepEqual(users, [USER_ID, USER_ID, USER_ID]);

  const guest = createGoogleWorkspaceHandlers({ serviceFactory: () => { throw new Error("must not construct connector for guest"); }, getUserImpl: async () => null });
  const guestStatus = await guest.dispatch(request("status"), ENV, ["status"], "GET");
  assert.equal(guestStatus.status, 401);
  assert.match((await guestStatus.json()).error, /Sign in/);

  const unsupportedMethod = await handlers.dispatch(request("status", { method: "PATCH" }), ENV, ["status"], "PATCH");
  assert.equal(unsupportedMethod.status, 405);
  assert.equal(unsupportedMethod.headers.get("allow"), "GET, POST");
});

test("Google file approval routes remain same-origin and dispatch only owner-scoped proposal decisions", async () => {
  const calls = [];
  const proposal = { id: "55555555-5555-4555-8555-555555555555", action: "docs_create", status: "pending", target: "Trees guide", preview: { title: "Trees guide" } };
  const service = {
    async listPendingProposals(userId) { calls.push(["list", userId]); return { ok: true, proposals: [proposal] }; },
    async decideProposal(userId, proposalId, decision) { calls.push(["decide", userId, proposalId, decision]); return { ok: true, status: decision === "approve" ? "executed" : "cancelled", proposalId }; },
  };
  const { handlers, users } = handlersFor(service);
  const listed = await handlers.dispatch(request("approvals"), ENV, ["approvals"], "GET");
  assert.equal(listed.status, 200);
  assert.equal(listed.headers.get("cache-control"), "no-store, no-cache, must-revalidate");
  assert.deepEqual((await listed.json()).proposals, [proposal]);

  const blocked = await handlers.dispatch(request("approvals", { method: "POST", origin: "https://attacker.example", body: { proposalId: proposal.id, decision: "approve" } }), ENV, ["approvals"], "POST");
  assert.equal(blocked.status, 403);
  assert.equal(calls.some(([name]) => name === "decide"), false);

  const approved = await handlers.dispatch(request("approvals", { method: "POST", body: { proposalId: proposal.id, decision: "approve" } }), ENV, ["approvals"], "POST");
  assert.equal(approved.status, 200);
  assert.deepEqual(await approved.json(), { ok: true, status: "executed", proposalId: proposal.id });
  assert.deepEqual(calls, [["list", USER_ID], ["decide", USER_ID, proposal.id, "approve"]]);
  assert.deepEqual(users, [USER_ID, USER_ID]);
});

test("Google automatic-approval rules are revoked only through the owner-scoped same-origin handler", async () => {
  const calls = [];
  const service = {
    async revokeApprovalPolicy(userId, policyScope) {
      calls.push([userId, policyScope]);
      return { ok: true, removed: true, policyScope, approvalPolicies: [], summary: "Saved rule revoked." };
    },
  };
  const { handlers, users } = handlersFor(service);
  const blocked = await handlers.dispatch(request("policies/revoke", {
    method: "POST", origin: "https://attacker.example", body: { policyScope: "all_create" },
  }), ENV, ["policies", "revoke"], "POST");
  assert.equal(blocked.status, 403);
  assert.deepEqual(calls, []);

  const revoked = await handlers.dispatch(request("policies/revoke", {
    method: "POST", body: { policyScope: "all_create" },
  }), ENV, ["policies", "revoke"], "POST");
  assert.equal(revoked.status, 200);
  assert.equal(revoked.headers.get("cache-control"), "no-store, no-cache, must-revalidate");
  assert.deepEqual(await revoked.json(), { ok: true, removed: true, policyScope: "all_create", approvalPolicies: [], summary: "Saved rule revoked." });
  assert.deepEqual(calls, [[USER_ID, "all_create"]]);
  assert.deepEqual(users, [USER_ID]);
});

test("Google connect and disconnect reject malformed or oversized JSON before starting OAuth work", async () => {
  let starts = 0;
  let disconnects = 0;
  const service = {
    async beginConnection() { starts++; return { ok: true, authorizeUrl: `https://accounts.google.com/o/oauth2/v2/auth?state=${STATE}` }; },
    async disconnectAccount() { disconnects++; return { ok: true, disconnected: true }; },
  };
  const { handlers } = handlersFor(service);
  for (const [path, body, expectedStatus] of [
    ["connect", "{malformed", 400],
    ["disconnect", "{}".padEnd(8_193, " "), 413],
  ]) {
    const invalid = new Request(`${PAGES_ORIGIN}/api/google/${path}`, {
      method: "POST",
      headers: { origin: PAGES_ORIGIN, "content-type": "application/json" },
      body,
    });
    const response = await handlers.dispatch(invalid, ENV, [path], "POST");
    assert.equal(response.status, expectedStatus);
    assert.equal((await response.json()).code, "GOOGLE_REQUEST_INVALID");
  }
  assert.equal(starts, 0);
  assert.equal(disconnects, 0);
});

test("Google OAuth callback requires the matching HttpOnly state cookie and redirects safely to the public chat", async () => {
  const completed = [];
  const service = {
    async completeConnection(userId, value) { completed.push({ userId, ...value }); return { ok: true, connected: true }; },
  };
  const { handlers } = handlersFor(service);
  const good = new Request(`${PAGES_ORIGIN}/api/google/callback?code=one-time-google-code&state=${STATE}`, {
    headers: { cookie: `ncp_session=site-user; nish_google_connect_state=${STATE}` },
  });
  const response = await handlers.dispatch(good, ENV, ["callback"], "GET");
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), `${PAGES_ORIGIN}/nishaichat?google=connected`);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.match(response.headers.get("set-cookie"), /nish_google_connect_state=;/);
  assert.match(response.headers.get("set-cookie"), /Max-Age=0/);
  assert.deepEqual(completed, [{ userId: USER_ID, state: STATE, code: "one-time-google-code", error: "" }]);

  const wrongCookie = new Request(`${PAGES_ORIGIN}/api/google/callback?code=one-time-google-code&state=${STATE}`, {
    headers: { cookie: `ncp_session=site-user; nish_google_connect_state=${"x".repeat(43)}` },
  });
  const denied = await handlers.dispatch(wrongCookie, ENV, ["callback"], "GET");
  assert.equal(denied.status, 303);
  assert.equal(denied.headers.get("location"), `${PAGES_ORIGIN}/nishaichat?google=error`);
  assert.equal(completed.length, 1, "a callback with a mismatched state never reaches the OAuth service");

  const cancelledService = {
    async completeConnection(_userId, value) {
      assert.equal(value.error, "access_denied");
      throw new GoogleWorkspaceConnectorError("Google account connection was cancelled or denied.", 400, "GOOGLE_OAUTH_CANCELLED");
    },
  };
  const cancelled = await handlersFor(cancelledService).handlers.dispatch(new Request(`${PAGES_ORIGIN}/api/google/callback?error=access_denied&state=${STATE}`, {
    headers: { cookie: `nish_google_connect_state=${STATE}` },
  }), ENV, ["callback"], "GET");
  assert.equal(cancelled.headers.get("location"), `${PAGES_ORIGIN}/nishaichat?google=cancelled`);
});

test("Google callback trusts only the authenticated Pages proxy origin and connector failures do not leak server details", async () => {
  let completed = 0;
  const service = { async completeConnection() { completed++; return { ok: true }; } };
  const { handlers } = handlersFor(service);
  const invalidPublicOrigin = new Request(`${API_ORIGIN}/api/google/callback?code=oauth-code&state=${STATE}`, {
    headers: {
      cookie: `nish_google_connect_state=${STATE}`,
      "x-ncp-api-proxy": "cloudflare-pages",
      "x-database-connection-key": "wrong-test-connection-key-".padEnd(64, "x"),
      "x-ncp-public-origin": "https://attacker.example",
    },
  });
  const rejected = await handlers.dispatch(invalidPublicOrigin, ENV, ["callback"], "GET");
  assert.equal(rejected.headers.get("location"), `${API_ORIGIN}/nishaichat?google=error`);
  assert.equal(completed, 0, "an untrusted proxy header cannot choose the OAuth callback origin");

  const trustedPublicOrigin = new Request(`${API_ORIGIN}/api/google/callback?code=oauth-code&state=${STATE}`, {
    headers: {
      cookie: `nish_google_connect_state=${STATE}`,
      "x-ncp-api-proxy": "cloudflare-pages",
      "x-database-connection-key": DATABASE_CONNECTION_KEY,
      "x-ncp-public-origin": PAGES_ORIGIN,
    },
  });
  const accepted = await handlers.dispatch(trustedPublicOrigin, ENV, ["callback"], "GET");
  assert.equal(accepted.headers.get("location"), `${PAGES_ORIGIN}/nishaichat?google=connected`);
  assert.equal(completed, 1);

  const limited = createGoogleWorkspaceHandlers({
    serviceFactory: () => ({ forUser: () => ({ async getStatus() { throw new GoogleWorkspaceConnectorError("Please wait before trying again.", 429, "GOOGLE_CONNECTOR_RATE_LIMIT", { retryAfterSeconds: 9 }); } }) }),
    getUserImpl: async () => ({ id: USER_ID }),
  });
  const response = await limited.dispatch(request("status"), ENV, ["status"], "GET");
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "9");
  const payload = await response.json();
  assert.deepEqual(payload, { ok: false, error: "Please wait before trying again.", code: "GOOGLE_CONNECTOR_RATE_LIMIT" });
  assert.doesNotMatch(JSON.stringify(payload), /secret|stack|DATABASE_URL/);
});

test("Cloudflare Pages proxies Google OAuth with the browser session and replaces untrusted callback-origin headers", async () => {
  let upstreamRequest;
  globalThis.fetch = async requestValue => {
    upstreamRequest = requestValue;
    return new Response(null, { status: 303, headers: {
      location: `${PAGES_ORIGIN}/nishaichat?google=connected`,
      "set-cookie": "nish_google_connect_state=; Path=/api/google/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
    } });
  };
  try {
    const callback = await pagesMiddleware({
      request: new Request(`${PAGES_ORIGIN}/api/google/callback?code=one-time-google-code&state=${STATE}`, {
        headers: {
          cookie: `ncp_session=signed-in; nish_google_connect_state=${STATE}`,
          origin: "https://accounts.google.com",
          "x-ncp-public-origin": "https://attacker.example",
          "x-ncp-api-proxy": "browser-spoofed",
          "x-database-connection-key": "browser-spoofed-key",
        },
      }),
      env: { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY },
      next: async () => new Response("unexpected Pages route", { status: 404 }),
    });
    assert.equal(upstreamRequest.url, `${API_ORIGIN}/api/google/callback?code=one-time-google-code&state=${STATE}`);
    assert.equal(upstreamRequest.headers.get("cookie"), `ncp_session=signed-in; nish_google_connect_state=${STATE}`);
    assert.equal(upstreamRequest.headers.get("origin"), API_ORIGIN);
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), DATABASE_CONNECTION_KEY);
    assert.equal(upstreamRequest.headers.get("x-ncp-public-origin"), PAGES_ORIGIN);
    assert.equal(callback.status, 303);
    assert.equal(callback.headers.get("location"), `${PAGES_ORIGIN}/nishaichat?google=connected`);
    assert.match(callback.headers.get("set-cookie"), /nish_google_connect_state=;/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Google route is dispatched only by the authenticated trusted Vercel catch-all", async () => {
  const previousConnectionKey = process.env.DATABASE_CONNECTION_KEY;
  process.env.DATABASE_CONNECTION_KEY = DATABASE_CONNECTION_KEY;
  const dispatch = (method, path, headers = {}) => {
    const requestValue = new Request(`${API_ORIGIN}/api/${path}`, {
      method,
      headers: {
        origin: API_ORIGIN,
        ...(method === "POST" ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
    const context = { params: Promise.resolve({ path: path.split("/") }) };
    return method === "GET" ? vercelApiGet(requestValue, context) : vercelApiPost(requestValue, context);
  };
  try {
    const direct = await dispatch("GET", "google/status");
    assert.equal(direct.status, 401);
    assert.deepEqual(await direct.json(), { error: "unauthorized" });

    const forwarded = await dispatch("GET", "google/status", {
      "x-ncp-api-proxy": "cloudflare-pages",
      "x-database-connection-key": DATABASE_CONNECTION_KEY,
    });
    assert.equal(forwarded.status, 401);
    assert.match((await forwarded.json()).error, /Sign in to use the Google Workspace connector/,
      "the trusted catch-all reaches Google account authentication rather than a generic not-found route");
  } finally {
    if (previousConnectionKey === undefined) delete process.env.DATABASE_CONNECTION_KEY;
    else process.env.DATABASE_CONNECTION_KEY = previousConnectionKey;
  }
});

test("Google setup documentation is a public SEO route with a canonical sitemap entry and generated fallback", async () => {
  assert.equal(NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH, "/nishaichat/google/document");
  assert.equal(NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META.canonical, `${PAGES_ORIGIN}${NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH}`);
  assert.match(NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META.title, /Google Workspace Connector Setup/);
  assert.match(NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META.description, /approval-gated creation/i);
  const entries = getNishSitemapEntries();
  const entry = entries.find(item => item.url === `${PAGES_ORIGIN}${NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH}`);
  assert.deepEqual(entry, { url: `${PAGES_ORIGIN}/nishaichat/google/document`, priority: "0.75" });
  const sitemap = renderNishSitemapXml({ lastmod: "2026-12-12" });
  assert.match(sitemap, new RegExp(`<loc>${PAGES_ORIGIN}/nishaichat/google/document</loc>`));

  const main = read("../cloudflare-pages/src/main.jsx");
  assert.match(main, /GoogleWorkspaceConnectorDocumentPage = lazy\(\(\) => import\("\.\/shared\/GoogleWorkspaceConnectorDocumentPage\.jsx"\)\)/);
  assert.match(main, /path === NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH/);
  const middleware = read("../functions/_middleware.js");
  assert.match(middleware, /path === NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH/);
  const appRoute = read("../app/api/[[...path]]/route.js");
  assert.match(appRoute, /if \(parts\[0\] === "google"\)[\s\S]*dispatchGoogleWorkspaceRequest\(request, env, parts\.slice\(1\), method\)/);
  const vite = read("../cloudflare-pages/vite.config.mjs");
  assert.match(vite, /renderGoogleWorkspaceConnectorDocumentationFallback/);
  assert.match(vite, /NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH\.slice\(1\)/);
  assert.match(vite, /docs\/google-workspace-connector-setup\.md/);
  assert.match(vite, /approval-gated creation of new Docs, Sheets, and Slides/);

  const guide = read("../docs/google-workspace-connector-setup.md");
  for (const variable of ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_URI", "GOOGLE_CREDENTIAL_ENCRYPTION_KEY", "AIVEN_DATABASE_URL", "DATABASE_URL"]) {
    assert.ok(guide.includes(variable), `${variable} is documented`);
  }
  assert.ok(guide.includes("https://www.googleapis.com/auth/drive.file"));
  assert.match(guide, /Grant file creation[\s\S]*additional consent/i);
  assert.match(guide, /plaintext database metadata contains only the file type and bounded counts/i);
  const card = read("../cloudflare-pages/src/shared/GoogleWorkspaceConnectorCard.jsx");
  assert.match(card, /Grant file creation/);
  assert.match(card, /Read access only/);
  assert.match(card, /scopeStatusKnown/);
  assert.match(card, /missingPermissions/);
  assert.match(card, /Google Workspace permission checklist/);
  assert.match(card, /do not treat an unavailable checklist as proof that your account is read-only/i);
  assert.match(card, /approval/);
  for (const provider of ["google-drive.svg", "google-docs.svg", "google-sheets.svg", "google-slides.svg"]) assert.ok(card.includes(provider));
});
