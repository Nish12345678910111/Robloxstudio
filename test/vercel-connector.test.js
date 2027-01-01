import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createVercelConnectorService,
  encryptVercelAccessToken,
  encryptVercelEnvironmentValue,
  VERCEL_CONNECTOR_TOOL_DEFINITIONS,
} from "../functions/_lib/vercel-connector.js";
import { createVercelHandlers } from "../functions/api/vercel.js";

const USER_ID = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const OTHER_USER_ID = "a12a8de7-5f4f-4a48-9c5a-cc6d9a451bcc";
const PROPOSAL_ID = "f135bc1e-ec7c-4e24-8bbf-593254280e96";
const PROJECT_ID = "prj_0123456789abcdef";
const GITHUB_REPO_ID = 123456789;
const VERCEL_USER_TOKEN = "vercel-user-oauth-token-for-test-only-do-not-return";
const VERCEL_REFRESHED_TOKEN = "vercel-refreshed-installation-token-test-only";
const ENV = Object.freeze({
  VERCEL_OAUTH_CLIENT_ID: "oac_test_integration_123",
  VERCEL_OAUTH_CLIENT_SECRET: "vercel-oauth-client-secret-test-only",
  VERCEL_OAUTH_INTEGRATION_SLUG: "nish_ai_chat",
  VERCEL_OAUTH_REDIRECT_URI: "https://nishproductions.pages.dev/api/vercel/callback",
  VERCEL_CREDENTIAL_ENCRYPTION_KEY: "test-only-random-vercel-credential-encryption-key-1234567890",
  VERCEL_TEAM_ID: "team_abcdef123456",
  VERCEL_ENV_ENCRYPTION_KEY: "test-only-random-environment-encryption-key-1234567890",
});

function jsonResponse(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
}

function projectRecord(overrides = {}) {
  return {
    id: PROJECT_ID,
    name: "my-app",
    framework: "nextjs",
    rootDirectory: "apps/web",
    teamId: ENV.VERCEL_TEAM_ID,
    link: { type: "github", repo: "octo-team/my-app", repoId: GITHUB_REPO_ID },
    ...overrides,
  };
}

class MemoryStore {
  constructor(now = () => 1_800_000_000_000) {
    this.now = now;
    this.proposals = new Map();
    this.policies = new Map();
    this.activity = [];
    this.limits = new Map();
    this.connections = new Map();
    this.connectStates = new Map();
  }
  policyKey(owner, teamId, projectId, action, target) { return [owner, teamId || "", projectId || "", action, target].join("|"); }
  async saveConnectState(owner, stateHash, expiresAt) { this.connectStates.set(stateHash, { ownerUserId: owner, expiresAt }); }
  async getConnectState(stateHash, _env, now = this.now()) {
    const row = this.connectStates.get(stateHash);
    return row && Number(row.expiresAt) > Number(now) ? { ...row } : null;
  }
  async consumeConnectState(stateHash, owner, _env, now = this.now()) {
    const row = this.connectStates.get(stateHash);
    if (!row || row.ownerUserId !== owner || Number(row.expiresAt) <= Number(now)) return false;
    this.connectStates.delete(stateHash);
    return true;
  }
  async getConnection(owner) { return this.connections.get(owner) ? structuredClone(this.connections.get(owner)) : null; }
  async saveConnection(owner, connection) {
    const current = this.connections.get(owner);
    if (current?.vercelUserId !== connection.vercelUserId) {
      for (const proposal of this.proposals.values()) if (proposal.ownerUserId === owner && proposal.status === "pending") {
        Object.assign(proposal, { status: "cancelled", decision: "deny", decidedAt: new Date(this.now()), payload: {}, preview: {}, resultSummary: "Vercel account changed; no Vercel change was made." });
      }
      for (const [key, policy] of this.policies) if (policy.ownerUserId === owner) this.policies.delete(key);
    }
    const row = { ownerUserId: owner, ...structuredClone(connection), connectedAt: current?.connectedAt || new Date(this.now()).toISOString() };
    this.connections.set(owner, row);
    return structuredClone(row);
  }
  async updateAccessToken(owner, installationId, vercelUserId, accessTokenEnvelope, accessTokenExpiresAt) {
    const current = this.connections.get(owner);
    if (!current || current.installationId !== installationId || current.vercelUserId !== vercelUserId) return null;
    const updated = { ...current, accessTokenEnvelope: structuredClone(accessTokenEnvelope), accessTokenExpiresAt, updatedAt: new Date(this.now()).toISOString() };
    this.connections.set(owner, updated);
    return structuredClone(updated);
  }
  async disconnect(owner, _env, now = this.now()) {
    const existed = this.connections.delete(owner);
    for (const [id, proposal] of this.proposals) if (proposal.ownerUserId === owner && proposal.status === "pending") {
      Object.assign(proposal, { status: "cancelled", decision: "deny", decidedAt: new Date(now), payload: {}, preview: {}, resultSummary: "Vercel account disconnected; no Vercel change was made." });
    }
    for (const [key, policy] of this.policies) if (policy.ownerUserId === owner) this.policies.delete(key);
    for (const [hash, state] of this.connectStates) if (state.ownerUserId === owner) this.connectStates.delete(hash);
    return existed;
  }
  async saveProposal(value) {
    if ([...this.proposals.values()].filter(item => item.ownerUserId === value.ownerUserId && item.status === "pending" && new Date(item.expiresAt).getTime() > Number(value.createdAt)).length >= 10) {
      const error = new Error("Approval queue full");
      error.code = "VERCEL_APPROVAL_QUEUE_FULL";
      throw error;
    }
    const row = { ...structuredClone(value), status: "pending", decision: "", resultSummary: "", decidedAt: null, executedAt: null };
    this.proposals.set(row.id, row);
    return structuredClone(row);
  }
  async getProposal(owner, id) {
    const row = this.proposals.get(id);
    return row?.ownerUserId === owner ? structuredClone(row) : null;
  }
  async listPendingProposals(owner, _env, now = this.now()) {
    return [...this.proposals.values()].filter(item => item.ownerUserId === owner && item.status === "pending" && new Date(item.expiresAt).getTime() > Number(now)).map(item => structuredClone(item));
  }
  async getWritePolicy(owner, teamId, projectId, action, target) {
    return this.policies.get(this.policyKey(owner, teamId, projectId, action, target)) || null;
  }
  async listWritePolicies(owner) { return [...this.policies.values()].filter(item => item.ownerUserId === owner).map(item => ({ ...item })); }
  async removeWritePolicy(owner, id) {
    for (const [key, item] of this.policies) if (item.ownerUserId === owner && item.id === id) return this.policies.delete(key);
    return false;
  }
  async claimProposal(owner, id, now, _env, options = {}) {
    const proposal = this.proposals.get(id);
    if (!proposal || proposal.ownerUserId !== owner) return { proposal: null, reason: "not_found" };
    if (proposal.status !== "pending") return { proposal: structuredClone(proposal), reason: proposal.status };
    if (new Date(proposal.expiresAt).getTime() <= Number(now)) {
      proposal.status = "expired";
      proposal.payload = {};
      return { proposal: structuredClone(proposal), reason: "expired" };
    }
    const decision = ["allow_once", "always_approve", "automatic"].includes(options.decision) ? options.decision : "allow_once";
    if (proposal.action === "project_delete" && decision !== "allow_once") return { proposal: structuredClone(proposal), reason: "individual_approval_required" };
    if (proposal.action === "env_set") {
      if (decision !== "allow_once") return { proposal: structuredClone(proposal), reason: "individual_approval_required" };
      if (!options.encryptedValue) return { proposal: structuredClone(proposal), reason: "secret_required" };
      proposal.payload = { ...proposal.payload, encryptedValue: structuredClone(options.encryptedValue) };
    } else if (options.encryptedValue !== undefined) return { proposal: structuredClone(proposal), reason: "unexpected_secret" };

    const key = this.policyKey(owner, proposal.teamId, proposal.projectId, proposal.action, proposal.target);
    if (decision === "automatic" && !this.policies.has(key)) return { proposal: structuredClone(proposal), reason: "policy_missing" };
    if (decision === "always_approve") {
      this.policies.set(key, { id: randomUUID(), ownerUserId: owner, teamId: proposal.teamId, projectId: proposal.projectId, action: proposal.action, target: proposal.target, createdAt: new Date(now), updatedAt: new Date(now) });
    }
    proposal.status = "executing";
    proposal.decision = decision;
    proposal.decidedAt = new Date(now);
    this.activity.unshift({ id: String(this.activity.length + 1), ownerUserId: owner, teamId: proposal.teamId, projectId: proposal.projectId, projectName: proposal.projectName, action: proposal.action, target: proposal.target, decision, outcome: "approved", decidedAt: new Date(now), finishedAt: null });
    return { proposal: structuredClone(proposal), reason: "claimed" };
  }
  async finalizeProposal(owner, id, status, resultSummary, _env, now = this.now()) {
    const proposal = this.proposals.get(id);
    if (!proposal || proposal.ownerUserId !== owner || proposal.status !== "executing") return false;
    Object.assign(proposal, { status, resultSummary: String(resultSummary || "").slice(0, 300), payload: {}, executedAt: new Date(now) });
    const activity = this.activity.find(item => item.ownerUserId === owner && item.projectId === proposal.projectId && item.target === proposal.target && !item.finishedAt);
    if (activity) { activity.outcome = status; activity.finishedAt = new Date(now); }
    return true;
  }
  async cancelProposal(owner, id, _env, now = this.now()) {
    const proposal = this.proposals.get(id);
    if (!proposal || proposal.ownerUserId !== owner || proposal.status !== "pending") return false;
    Object.assign(proposal, { status: "cancelled", decision: "deny", decidedAt: new Date(now), payload: {}, resultSummary: "Denied. No Vercel change was made." });
    this.activity.unshift({ id: String(this.activity.length + 1), ownerUserId: owner, teamId: proposal.teamId, projectId: proposal.projectId, projectName: proposal.projectName, action: proposal.action, target: proposal.target, decision: "deny", outcome: "denied", decidedAt: new Date(now), finishedAt: new Date(now) });
    return true;
  }
  async listActivity(owner, _env, limit = 10) { return this.activity.filter(item => item.ownerUserId === owner).slice(0, limit).map(item => ({ ...item })); }
  async consumeRateLimit(owner, bucket, maximum, windowMs, now) {
    const key = `${owner}:${bucket}`;
    let row = this.limits.get(key);
    if (!row || Number(now) - row.startedAt >= windowMs) row = { startedAt: Number(now), count: 0 };
    row.count++;
    this.limits.set(key, row);
    return { allowed: row.count <= maximum, retryAfterSeconds: Math.max(1, Math.ceil((row.startedAt + windowMs - Number(now)) / 1_000)) };
  }
}

function mockVercelFetch({ project = projectRecord(), envRows, deploymentRows, onEnvironmentWrite, onEnvironmentDelete, onDeploymentCreate, onDeploymentDelete, onDomainWrite, onProjectCreate, onProjectUpdate, onProjectDelete } = {}) {
  const calls = [];
  const variables = envRows || [{
    id: "env_abcdefgh1234",
    key: "EXISTING_KEY",
    value: "never-return-this-existing-secret-value",
    type: "encrypted",
    target: ["production"],
    gitBranch: null,
    comment: "safe metadata",
  }];
  const deployments = deploymentRows || [{ uid: "dpl_abcdefgh1234", name: "my-app", url: "my-app-preview.vercel.app", readyState: "READY", target: "production", projectId: PROJECT_ID, meta: { githubCommitRef: "main" } }];
  const fetchImpl = async (urlValue, init = {}) => {
    const url = new URL(urlValue);
    const method = String(init.method || "GET").toUpperCase();
    const requestHeaders = new Headers(init.headers || {});
    const body = !init.body ? null : requestHeaders.get("content-type")?.includes("application/x-www-form-urlencoded")
      ? Object.fromEntries(new URLSearchParams(String(init.body)))
      : JSON.parse(String(init.body));
    calls.push({ url, method, headers: requestHeaders, body });
    if (url.origin !== "https://api.vercel.com") return jsonResponse({ error: "bad origin" }, 500);
    if (method === "POST" && url.pathname === "/v2/oauth/access_token") {
      if (body?.grant_type === "client_credentials") return jsonResponse({ access_token: VERCEL_REFRESHED_TOKEN, token_type: "Bearer", installation_id: body.installation_id, expires_in: 3600 });
      return jsonResponse({ access_token: VERCEL_USER_TOKEN, token_type: "Bearer", installation_id: "icfg_install_123", user_id: "usr_123", team_id: null, expires_in: 3600 });
    }
    if (method === "GET" && url.pathname === "/v2/user") return jsonResponse({ user: { id: "usr_123", username: "nish-admin", name: "Nish Admin", email: "admin@example.test" } });
    if (method === "GET" && url.pathname === "/v2/teams") return jsonResponse({ teams: [{ id: ENV.VERCEL_TEAM_ID, slug: "nish-team", name: "Nish Team" }] });
    if (method === "GET" && url.pathname === "/v9/projects") return jsonResponse({ projects: [project] });
    if (method === "GET" && [String(project.id || ""), String(project.name || "")].some(ref => ref && url.pathname === `/v9/projects/${ref}`)) return jsonResponse({ project });
    if (method === "GET" && url.pathname === `/v10/projects/${PROJECT_ID}/env`) return jsonResponse({ envs: variables });
    if (method === "GET" && url.pathname === "/v6/deployments") return jsonResponse({ deployments });
    if (method === "GET" && url.pathname.startsWith("/v13/deployments/")) {
      const id = url.pathname.split("/").at(-1);
      return jsonResponse({ uid: id, name: "my-app", url: "my-app-preview.vercel.app", readyState: "READY", target: "production", projectId: PROJECT_ID, meta: { githubCommitRef: "main" } });
    }
    if (method === "GET" && url.pathname.startsWith("/v2/deployments/") && url.pathname.endsWith("/events")) {
      return jsonResponse({ events: [{ type: "stdout", text: "TOKEN=production-secret-value-1234567890" }, { type: "stdout", text: "Build completed." }] });
    }
    if (method === "GET" && url.pathname === `/v9/projects/${PROJECT_ID}/domains`) return jsonResponse({ domains: [{ name: "my-app.example.test", verified: true }] });
    if (url.pathname === `/v10/projects/${PROJECT_ID}/env` && ["POST", "PATCH"].includes(method)) {
      onEnvironmentWrite?.({ method, body, url });
      return jsonResponse({ id: "env_new123456", key: body?.key, value: body?.value, target: body?.target, type: body?.type });
    }
    if (url.pathname.startsWith(`/v10/projects/${PROJECT_ID}/env/`) && method === "DELETE") {
      onEnvironmentDelete?.({ method, url });
      return new Response(null, { status: 204 });
    }
    if (url.pathname.includes("/domains") && ["POST", "DELETE"].includes(method)) {
      onDomainWrite?.({ method, url, body });
      return new Response(null, { status: 204 });
    }
    if (method === "POST" && url.pathname === "/v13/deployments") {
      onDeploymentCreate?.(body);
      return jsonResponse({ uid: "dpl_new123456", name: body.name, url: "my-app-new.vercel.app", readyState: "QUEUED", target: body.target, projectId: body.project });
    }
    if (method === "POST" && url.pathname === "/v11/projects") {
      onProjectCreate?.(body);
      return jsonResponse({ project: { ...project, id: "prj_new123456", name: body.name } });
    }
    if (method === "PATCH" && url.pathname === `/v10/projects/${PROJECT_ID}`) {
      onProjectUpdate?.({ body, url });
      return jsonResponse({ project: { ...project, ...body } });
    }
    if (method === "DELETE" && url.pathname === `/v9/projects/${project.id}`) {
      onProjectDelete?.({ method, url });
      return new Response(null, { status: 204 });
    }
    if (method === "DELETE" && url.pathname.startsWith("/v13/deployments/")) {
      onDeploymentDelete?.({ method, url });
      return new Response(null, { status: 204 });
    }
    return jsonResponse({ error: "not found" }, 404);
  };
  return { fetchImpl, calls };
}

function serviceFixture(options = {}) {
  const store = options.store || new MemoryStore(options.now);
  const env = options.env || ENV;
  const mock = options.mock || mockVercelFetch(options);
  if (options.withoutConnection !== true) {
    store.connections.set(options.userId || USER_ID, {
      ownerUserId: options.userId || USER_ID,
      accessTokenEnvelope: encryptVercelAccessToken(VERCEL_USER_TOKEN, env),
      installationId: "icfg_install_123",
      accessTokenExpiresAt: null,
      vercelUserId: "usr_123",
      username: "nish-admin",
      name: "Nish Admin",
      connectedAt: new Date((options.now || (() => 1_800_000_000_000))()).toISOString(),
    });
  }
  const service = createVercelConnectorService({ store, env, fetchImpl: mock.fetchImpl, oauthFetchImpl: options.oauthFetchImpl || mock.fetchImpl, now: options.now || (() => 1_800_000_000_000) });
  return { store, mock, service };
}

const toolDefinition = name => VERCEL_CONNECTOR_TOOL_DEFINITIONS.find(item => item.function.name === name);

test("Vercel connector tool catalog exposes bounded operations and never accepts an environment value from the model", () => {
  const names = new Set(VERCEL_CONNECTOR_TOOL_DEFINITIONS.map(item => item.function.name));
  for (const name of [
    "vercel_get_account", "vercel_list_teams", "vercel_list_projects", "vercel_get_project",
    "vercel_list_project_environment_variables", "vercel_list_deployments", "vercel_get_deployment",
    "vercel_get_deployment_logs", "vercel_list_project_domains", "vercel_propose_create_project",
    "vercel_propose_link_github_repository", "vercel_propose_set_environment_variable",
    "vercel_propose_deployment", "vercel_propose_add_domain", "vercel_propose_remove_domain",
  ]) assert.ok(names.has(name), `expected ${name}`);
  const environmentTool = toolDefinition("vercel_propose_set_environment_variable");
  assert.ok(environmentTool);
  assert.equal(Object.hasOwn(environmentTool.function.parameters.properties, "value"), false);
  assert.equal(environmentTool.function.parameters.additionalProperties, false);
});

test("Vercel OAuth preserves an underscored Marketplace slug and stores each user's access token only as an encrypted grant", async () => {
  const { service, store, mock } = serviceFixture({ withoutConnection: true });
  assert.equal(service.configured(), true);
  const unsafeSlugService = serviceFixture({
    env: { ...ENV, VERCEL_OAUTH_INTEGRATION_SLUG: "nish_ai_chat/../other" },
    withoutConnection: true,
  }).service;
  assert.equal(unsafeSlugService.configured(), false, "path delimiters must not be accepted as part of a slug");
  const started = await service.beginConnection(USER_ID);
  const authorizeUrl = new URL(started.authorizeUrl);
  assert.equal(authorizeUrl.origin, "https://vercel.com");
  assert.equal(authorizeUrl.pathname, "/integrations/nish_ai_chat/new");
  assert.equal(authorizeUrl.searchParams.has("redirectUri"), false, "Vercel uses its registered Redirect Login URL; the callback URL is not a Marketplace URL override");
  const state = authorizeUrl.searchParams.get("state");
  assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(JSON.stringify([...store.connectStates.keys()]).includes(state), false, "only a one-way state hash is persisted");
  const stateHash = [...store.connectStates.keys()][0];
  assert.equal(store.connectStates.get(stateHash).ownerUserId, USER_ID);
  await assert.rejects(() => service.completeConnection(OTHER_USER_ID, { state, code: "oauth-test-code" }), error => error.code === "VERCEL_OAUTH_STATE_INVALID");

  const connected = await service.completeConnection(USER_ID, { state, code: "oauth-test-code" });
  assert.equal(connected.connected, true);
  assert.equal(connected.account.username, "nish-admin");
  const saved = store.connections.get(USER_ID);
  assert.equal(saved.vercelUserId, "usr_123");
  assert.doesNotMatch(JSON.stringify(saved), new RegExp(VERCEL_USER_TOKEN));
  assert.equal(JSON.stringify(saved.accessTokenEnvelope).includes(VERCEL_USER_TOKEN), false);
  const exchange = mock.calls.find(call => call.url.pathname === "/v2/oauth/access_token");
  assert.ok(exchange);
  assert.equal(exchange.url.search, "", "OAuth client secrets and authorization codes stay out of request URLs");
  assert.equal(exchange.body.client_id, ENV.VERCEL_OAUTH_CLIENT_ID);
  assert.equal(exchange.body.client_secret, ENV.VERCEL_OAUTH_CLIENT_SECRET);
  assert.equal(exchange.body.grant_type, "authorization_code");
  assert.equal(exchange.body.code, "oauth-test-code");
  assert.equal(exchange.body.redirect_uri, ENV.VERCEL_OAUTH_REDIRECT_URI);
  assert.equal(saved.installationId, "icfg_install_123");
  assert.equal(saved.accessTokenExpiresAt.getTime(), 1_800_000_000_000 + 3_600_000);
  assert.ok(mock.calls.some(call => call.url.pathname === "/v2/user" && call.headers.get("authorization") === `Bearer ${VERCEL_USER_TOKEN}`));
  await assert.rejects(() => service.completeConnection(USER_ID, { state, code: "oauth-test-code" }), error => error.code === "VERCEL_OAUTH_STATE_INVALID");

  const status = await service.getStatus(USER_ID);
  assert.equal(status.connected, true);
  assert.equal(status.account.username, "nish-admin");
  assert.doesNotMatch(JSON.stringify([connected, status]), new RegExp(VERCEL_USER_TOKEN));
});

test("Vercel API calls use only the connected site user's own credential", async () => {
  const { service, mock, store } = serviceFixture();
  const otherToken = "different-site-user-vercel-oauth-token-only";
  store.connections.set(OTHER_USER_ID, {
    ownerUserId: OTHER_USER_ID,
    accessTokenEnvelope: encryptVercelAccessToken(otherToken, ENV),
    installationId: "icfg_other_123",
    accessTokenExpiresAt: null,
    vercelUserId: "usr_other",
    username: "other-user",
    name: "Other User",
  });
  await service.getStatus(USER_ID);
  await service.getStatus(OTHER_USER_ID);
  const userOneCalls = mock.calls.filter(call => call.headers.get("authorization") === `Bearer ${VERCEL_USER_TOKEN}`);
  const userTwoCalls = mock.calls.filter(call => call.headers.get("authorization") === `Bearer ${otherToken}`);
  assert.equal(userOneCalls.length, 3);
  assert.equal(userTwoCalls.length, 3);
  assert.equal(mock.calls.some(call => call.headers.get("authorization") === `Bearer ${ENV.VERCEL_OAUTH_CLIENT_SECRET}`), false);
});

test("short-lived Vercel grants renew with the matching installation ID and persist only an encrypted replacement", async () => {
  const now = () => 1_800_000_000_000;
  const { service, mock, store } = serviceFixture({ now });
  const connection = store.connections.get(USER_ID);
  connection.accessTokenExpiresAt = new Date(now() + 30_000);

  const status = await service.getStatus(USER_ID);
  assert.equal(status.connected, true);
  const renewal = mock.calls.find(call => call.url.pathname === "/v2/oauth/access_token" && call.body?.grant_type === "client_credentials");
  assert.ok(renewal);
  assert.deepEqual(renewal.body, {
    client_id: ENV.VERCEL_OAUTH_CLIENT_ID,
    client_secret: ENV.VERCEL_OAUTH_CLIENT_SECRET,
    grant_type: "client_credentials",
    installation_id: "icfg_install_123",
  });
  const updated = store.connections.get(USER_ID);
  assert.equal(updated.accessTokenExpiresAt.getTime(), now() + 3_600_000);
  assert.doesNotMatch(JSON.stringify(updated), new RegExp(VERCEL_REFRESHED_TOKEN));
  assert.ok(mock.calls.some(call => call.url.pathname === "/v2/user" && call.headers.get("authorization") === `Bearer ${VERCEL_REFRESHED_TOKEN}`));
  assert.ok(mock.calls.some(call => call.url.pathname === "/v2/teams" && call.headers.get("authorization") === `Bearer ${VERCEL_REFRESHED_TOKEN}`));
  assert.doesNotMatch(JSON.stringify(status), new RegExp(VERCEL_REFRESHED_TOKEN));
});

test("Vercel read tools return safe metadata and redact environment and deployment-log secrets", async () => {
  const { service, mock } = serviceFixture();
  const status = await service.getStatus(USER_ID);
  assert.equal(status.configured, true);
  assert.equal(status.account.username, "nish-admin");
  assert.equal(status.defaultTeamId, ENV.VERCEL_TEAM_ID);
  assert.equal(status.environmentEncryptionConfigured, true);
  assert.ok(mock.calls.every(call => call.headers.get("authorization") === `Bearer ${VERCEL_USER_TOKEN}`));

  const envList = await service.executeTool("vercel_list_project_environment_variables", { project: "my-app" }, { userId: USER_ID });
  assert.equal(envList.variables[0].name, "EXISTING_KEY");
  assert.equal(Object.hasOwn(envList.variables[0], "value"), false);
  assert.doesNotMatch(JSON.stringify(envList), /never-return-this-existing-secret-value/);

  const logs = await service.executeTool("vercel_get_deployment_logs", { deploymentId: "dpl_abcdefgh1234" }, { userId: USER_ID });
  assert.match(JSON.stringify(logs), /TOKEN=\[REDACTED\]/);
  assert.doesNotMatch(JSON.stringify(logs), /production-secret-value-1234567890/);
  assert.match(JSON.stringify(logs), /Build completed/);
  assert.equal(logs.note.includes("untrusted deployment output"), true);
  assert.doesNotMatch(JSON.stringify([status, envList, logs]), new RegExp(VERCEL_USER_TOKEN));
});

test("Vercel account, teams, projects, deployment status, and domains can be discovered with safe metadata", async () => {
  const { service } = serviceFixture();
  const account = await service.executeTool("vercel_get_account", {}, { userId: USER_ID });
  assert.equal(account.account.username, "nish-admin");
  assert.deepEqual(account.teams.map(team => team.id), [ENV.VERCEL_TEAM_ID]);
  assert.equal(account.account.defaultTeamId, ENV.VERCEL_TEAM_ID);

  const teams = await service.executeTool("vercel_list_teams", { limit: 5 }, { userId: USER_ID });
  assert.equal(teams.teams[0].slug, "nish-team");
  const projects = await service.executeTool("vercel_list_projects", { search: "app" }, { userId: USER_ID });
  assert.equal(projects.projects.length, 1);
  assert.equal(projects.projects[0].gitRepository, "octo-team/my-app");
  assert.equal(projects.projects[0].gitRepositoryId, String(GITHUB_REPO_ID));

  const project = await service.executeTool("vercel_get_project", { project: PROJECT_ID }, { userId: USER_ID });
  assert.equal(project.project.rootDirectory, "apps/web");
  const deployments = await service.executeTool("vercel_list_deployments", { project: "my-app", limit: 2, state: "READY" }, { userId: USER_ID });
  assert.equal(deployments.deployments[0].state, "READY");
  assert.equal(deployments.deployments[0].gitBranch, "main");
  const deployment = await service.executeTool("vercel_get_deployment", { deploymentId: "dpl_abcdefgh1234" }, { userId: USER_ID });
  assert.equal(deployment.deployment.id, "dpl_abcdefgh1234");
  const domains = await service.executeTool("vercel_list_project_domains", { project: "my-app" }, { userId: USER_ID });
  assert.deepEqual(domains.domains, [{ name: "my-app.example.test", verified: true, gitBranch: "", redirect: "" }]);
});

test("environment values are collected only by the masked approval request, encrypted at rest, and erased after Vercel applies them", async () => {
  const written = [];
  const { service, store, mock } = serviceFixture({ onEnvironmentWrite: request => written.push(request) });
  const secret = "DATABASE_URL=postgres://private-secret.example/db?password=not-for-ai-model";
  const proposal = await service.executeTool("vercel_propose_set_environment_variable", {
    project: "my-app", name: "DATABASE_URL", target: ["production", "preview"],
  }, { userId: USER_ID });
  assert.equal(proposal.approvalRequired, true);
  assert.equal(proposal.uiProposal.action, "env_set");
  assert.equal(proposal.uiProposal.preview.name, "DATABASE_URL");
  assert.match(proposal.uiProposal.preview.value, /approval card/);
  let stored = store.proposals.get(proposal.approvalId);
  assert.equal(Object.hasOwn(stored.payload, "encryptedValue"), false, "no secret is requested from the model or stored before the owner enters it");
  assert.doesNotMatch(JSON.stringify(proposal), /DATABASE_URL=postgres|not-for-ai-model/);
  assert.equal(store.policies.size, 0, "secret updates cannot use saved automatic approvals");

  const approved = await service.decideProposal(USER_ID, proposal.approvalId, "allow_once", secret);
  assert.equal(approved.status, "executed");
  assert.equal(approved.decision, "allow_once");
  assert.doesNotMatch(JSON.stringify(approved), /DATABASE_URL=postgres|not-for-ai-model/);
  assert.equal(written.length, 1);
  assert.equal(written[0].method, "POST");
  assert.equal(written[0].body.key, "DATABASE_URL");
  assert.equal(written[0].body.value, secret);
  assert.equal(written[0].body.type, "encrypted");
  assert.deepEqual(written[0].body.target, ["production", "preview"]);

  stored = store.proposals.get(proposal.approvalId);
  assert.equal(stored.status, "executed");
  assert.deepEqual(stored.payload, {}, "the server removes the ciphertext once the approved request has finished");
  const history = JSON.stringify({ stored, pending: await service.listPendingApprovals(USER_ID), activity: await service.listActivity(USER_ID), policies: await service.listWritePolicies(USER_ID) });
  assert.doesNotMatch(history, /DATABASE_URL=postgres|not-for-ai-model/);
  assert.doesNotMatch(JSON.stringify(mock.calls.filter(call => call.method === "GET")), /DATABASE_URL=postgres/);
});

test("environment changes cannot be automatically approved, and denied values are never sent or retained", async () => {
  const writes = [];
  const { service, store, mock } = serviceFixture({ onEnvironmentWrite: request => writes.push(request) });
  const proposal = await service.executeTool("vercel_propose_set_environment_variable", { project: "my-app", name: "API_SECRET" }, { userId: USER_ID });
  await assert.rejects(() => service.decideProposal(USER_ID, proposal.approvalId, "always_approve", "should-never-be-sent"), error => error.code === "VERCEL_ENV_ALWAYS_APPROVE_BLOCKED");
  assert.equal(store.proposals.get(proposal.approvalId).status, "pending");
  assert.equal(writes.length, 0);

  const denied = await service.decideProposal(USER_ID, proposal.approvalId, "deny", "ignored-and-not-stored");
  assert.equal(denied.status, "cancelled");
  assert.equal(writes.length, 0);
  assert.deepEqual(store.proposals.get(proposal.approvalId).payload, {});
  assert.doesNotMatch(JSON.stringify([...store.proposals.values(), ...store.activity, ...mock.calls]), /ignored-and-not-stored|should-never-be-sent/);

  const withoutKey = serviceFixture({ env: { ...ENV, VERCEL_ENV_ENCRYPTION_KEY: "" } }).service;
  await assert.rejects(() => withoutKey.executeTool("vercel_propose_set_environment_variable", { project: "my-app", name: "API_SECRET" }, { userId: USER_ID }), error => error.code === "VERCEL_ENV_ENCRYPTION_KEY_MISSING");
});

test("Vercel saved rules are scoped to exact project/team/action/target and can be revoked", async () => {
  const writes = [];
  const { service, store } = serviceFixture({ onDomainWrite: request => writes.push(request) });
  const first = await service.executeTool("vercel_propose_add_domain", { project: "my-app", domain: "app.example.test" }, { userId: USER_ID });
  assert.equal(first.approvalRequired, true);
  const approved = await service.decideProposal(USER_ID, first.approvalId, "always_approve");
  assert.equal(approved.status, "executed");
  assert.equal(approved.decision, "always_approve");
  assert.equal(writes.length, 1);

  const policies = await service.listWritePolicies(USER_ID);
  assert.equal(policies.policies.length, 1);
  assert.equal(policies.policies[0].projectId, PROJECT_ID);
  assert.equal(policies.policies[0].teamId, ENV.VERCEL_TEAM_ID);
  assert.equal(policies.policies[0].action, "domain_add");
  assert.equal(policies.policies[0].target, "my-app: app.example.test");

  const matching = await service.executeTool("vercel_propose_add_domain", { project: "my-app", domain: "app.example.test" }, { userId: USER_ID });
  assert.equal(matching.status, "executed");
  assert.equal(matching.uiProposal.decision, "automatic");
  assert.equal(writes.length, 2);
  const differentTarget = await service.executeTool("vercel_propose_add_domain", { project: "my-app", domain: "other.example.test" }, { userId: USER_ID });
  assert.equal(differentTarget.approvalRequired, true);
  assert.equal(writes.length, 2);

  assert.equal((await service.removeWritePolicy(USER_ID, policies.policies[0].id)).removed, true);
  const afterRevoke = await service.executeTool("vercel_propose_add_domain", { project: "my-app", domain: "app.example.test" }, { userId: USER_ID });
  assert.equal(afterRevoke.approvalRequired, true);
  assert.equal(writes.length, 2);
});

test("project creation and GitHub repository linking stay pending until the exact reviewed action is approved", async () => {
  const createdProjects = [];
  const projectUpdates = [];
  const { service, store, mock } = serviceFixture({
    onProjectCreate: body => createdProjects.push(body),
    onProjectUpdate: request => projectUpdates.push(request),
  });

  const create = await service.executeTool("vercel_propose_create_project", {
    name: "new-site", framework: "nextjs", rootDirectory: "apps/site", gitRepository: "octo-team/new-site",
  }, { userId: USER_ID });
  assert.equal(create.approvalRequired, true);
  assert.equal(create.uiProposal.action, "project_create");
  assert.equal(createdProjects.length, 0);
  assert.deepEqual(store.proposals.get(create.approvalId).payload.gitRepository, { type: "github", repo: "octo-team/new-site" });
  const projectCreated = await service.decideProposal(USER_ID, create.approvalId, "allow_once");
  assert.equal(projectCreated.status, "executed");
  assert.equal(projectCreated.project.id, "prj_new123456");
  assert.deepEqual(createdProjects[0], { name: "new-site", framework: "nextjs", rootDirectory: "apps/site", gitRepository: { type: "github", repo: "octo-team/new-site" } });

  const link = await service.executeTool("vercel_propose_link_github_repository", { project: "my-app", repository: "another-org/service" }, { userId: USER_ID });
  assert.equal(link.approvalRequired, true);
  assert.equal(link.uiProposal.action, "git_link");
  assert.equal(link.uiProposal.preview.currentRepository, "octo-team/my-app");
  assert.equal(link.uiProposal.preview.repository, "another-org/service");
  assert.equal(projectUpdates.length, 0);
  const linked = await service.decideProposal(USER_ID, link.approvalId, "allow_once");
  assert.equal(linked.status, "executed");
  assert.deepEqual(projectUpdates[0].body, { gitRepository: { type: "github", repo: "another-org/service" } });
  assert.equal(projectUpdates[0].url.pathname, `/v10/projects/${PROJECT_ID}`);

  const disconnect = await service.executeTool("vercel_propose_disconnect_github_repository", { project: "my-app" }, { userId: USER_ID });
  assert.equal(disconnect.approvalRequired, true);
  assert.equal(disconnect.uiProposal.action, "git_disconnect");
  assert.equal(projectUpdates.length, 1);
  const disconnected = await service.decideProposal(USER_ID, disconnect.approvalId, "allow_once");
  assert.equal(disconnected.status, "executed");
  assert.deepEqual(projectUpdates[1].body, { gitRepository: null });
  assert.equal(mock.calls.filter(call => call.method === "POST" && call.url.pathname === "/v11/projects").length, 1);
});

test("Vercel project deletion is exact-target, individually approved, and never deletes the linked repository", async () => {
  const confirmedProjectId = "prj_TMfGas6NiYbChfocQbZHpqyc6EuW";
  const confirmedProject = projectRecord({
    id: confirmedProjectId,
    name: "3d-game-project",
    team: { id: ENV.VERCEL_TEAM_ID, name: "Workspace" },
  });
  const projectDeletes = [];
  const { service, store, mock } = serviceFixture({
    project: confirmedProject,
    onProjectDelete: request => projectDeletes.push(request),
  });
  const target = `${confirmedProject.name} (${confirmedProjectId})`;
  const networkCallsBeforeUnconfirmedRequests = mock.calls.length;
  for (const project of ["my-app", PROJECT_ID]) {
    await assert.rejects(
      () => service.executeTool("vercel_propose_delete_project", { project, teamId: ENV.VERCEL_TEAM_ID }, { userId: USER_ID }),
      error => error.code === "VERCEL_PROJECT_DELETE_TARGET_NOT_CONFIRMED",
      `deletion is rejected for unconfirmed project reference ${project}`,
    );
  }
  assert.equal(mock.calls.length, networkCallsBeforeUnconfirmedRequests, "unconfirmed project references are rejected before any Vercel project lookup");
  assert.equal(store.proposals.size, 0, "no deletion preview is stored for another project or for a name-only reference");

  store.policies.set(store.policyKey(USER_ID, ENV.VERCEL_TEAM_ID, confirmedProjectId, "project_delete", target), {
    id: randomUUID(), ownerUserId: USER_ID, teamId: ENV.VERCEL_TEAM_ID,
    projectId: confirmedProjectId, action: "project_delete", target,
  });

  const deniedProposal = await service.executeTool("vercel_propose_delete_project", {
    project: confirmedProjectId, teamId: ENV.VERCEL_TEAM_ID,
  }, { userId: USER_ID });
  assert.equal(deniedProposal.approvalRequired, true, "even a matching legacy/manual rule cannot auto-delete a project");
  assert.equal(deniedProposal.uiProposal.action, "project_delete");
  assert.equal(deniedProposal.uiProposal.projectId, confirmedProjectId);
  assert.equal(deniedProposal.uiProposal.teamId, ENV.VERCEL_TEAM_ID);
  assert.equal(deniedProposal.uiProposal.target, target);
  assert.equal(deniedProposal.uiProposal.preview.project, "3d-game-project");
  assert.equal(deniedProposal.uiProposal.preview.projectId, confirmedProjectId);
  assert.equal(deniedProposal.uiProposal.preview.teamName, "Workspace");
  assert.equal(deniedProposal.uiProposal.preview.gitRepository, "octo-team/my-app");
  assert.match(deniedProposal.uiProposal.preview.effect, /only Vercel project 3d-game-project \(prj_TMfGas6NiYbChfocQbZHpqyc6EuW\)/);
  assert.match(deniedProposal.uiProposal.preview.effect, /linked GitHub repository.*not deleted/i);
  assert.equal(projectDeletes.length, 0, "preparing a proposal does not delete anything");
  assert.deepEqual(store.proposals.get(deniedProposal.approvalId).payload, {
    projectId: confirmedProjectId,
    projectName: "3d-game-project",
  });

  await assert.rejects(
    () => service.decideProposal(USER_ID, deniedProposal.approvalId, "always_approve"),
    error => error.code === "VERCEL_PROJECT_DELETE_ALWAYS_APPROVE_BLOCKED",
  );
  assert.equal(store.proposals.get(deniedProposal.approvalId).status, "pending");
  const denied = await service.decideProposal(USER_ID, deniedProposal.approvalId, "deny");
  assert.equal(denied.status, "cancelled");
  assert.equal(projectDeletes.length, 0, "denial leaves the exact project and linked GitHub repository untouched");

  const staleProposal = await service.executeTool("vercel_propose_delete_project", {
    project: confirmedProjectId, teamId: ENV.VERCEL_TEAM_ID,
  }, { userId: USER_ID });
  confirmedProject.name = "renamed-project-after-preview";
  const staleApproval = await service.decideProposal(USER_ID, staleProposal.approvalId, "allow_once");
  assert.equal(staleApproval.status, "failed");
  assert.equal(staleApproval.code, "VERCEL_PROJECT_CHANGED");
  assert.equal(projectDeletes.length, 0, "the approval cannot delete a project whose name changed after preview");
  confirmedProject.name = "3d-game-project";

  const approvedProposal = await service.executeTool("vercel_propose_delete_project", {
    project: confirmedProjectId, teamId: ENV.VERCEL_TEAM_ID,
  }, { userId: USER_ID });
  assert.equal(approvedProposal.approvalRequired, true, "a saved rule remains unable to approve deletion");
  const approved = await service.decideProposal(USER_ID, approvedProposal.approvalId, "allow_once");
  assert.equal(approved.status, "executed");
  assert.equal(approved.decision, "allow_once");
  assert.match(approved.summary, /Permanently deleted only Vercel project 3d-game-project/);
  assert.equal(projectDeletes.length, 1);
  assert.equal(projectDeletes[0].method, "DELETE");
  assert.equal(projectDeletes[0].url.pathname, `/v9/projects/${confirmedProjectId}`);
  assert.equal(projectDeletes[0].url.searchParams.get("teamId"), ENV.VERCEL_TEAM_ID);
  assert.equal(projectDeletes[0].url.pathname.includes("deployments"), false);
  assert.equal(projectDeletes[0].url.pathname.includes("domains"), false);
  assert.equal(mock.calls.filter(call => call.method === "DELETE").length, 1);
  assert.doesNotMatch(JSON.stringify(store.proposals.get(approvedProposal.approvalId)), /encryptedValue/);

  const legacyProposalId = randomUUID();
  const otherProjectId = PROJECT_ID;
  const legacyTarget = `my-app (${otherProjectId})`;
  store.proposals.set(legacyProposalId, {
    id: legacyProposalId,
    ownerUserId: USER_ID,
    teamId: ENV.VERCEL_TEAM_ID,
    projectId: otherProjectId,
    projectName: "my-app",
    action: "project_delete",
    target: legacyTarget,
    payload: { projectId: otherProjectId, projectName: "my-app" },
    preview: {},
    createdAt: new Date(1_800_000_000_000).toISOString(),
    expiresAt: new Date(1_800_000_900_000).toISOString(),
    status: "pending",
    decision: "",
    resultSummary: "",
    decidedAt: null,
    executedAt: null,
  });
  const legacyApproval = await service.decideProposal(USER_ID, legacyProposalId, "allow_once");
  assert.equal(legacyApproval.status, "failed", "legacy pending proposals are checked again at the approval boundary");
  assert.equal(legacyApproval.code, "VERCEL_PROJECT_DELETE_TARGET_NOT_CONFIRMED");
  assert.equal(projectDeletes.length, 1, "an unconfirmed legacy proposal cannot issue another project DELETE request");
});

test("Vercel environment, deployment, and domain deletions are reviewed before destructive API calls", async () => {
  const environmentDeletes = [];
  const deploymentDeletes = [];
  const domainWrites = [];
  const { service, mock } = serviceFixture({
    onEnvironmentDelete: request => environmentDeletes.push(request),
    onDeploymentDelete: request => deploymentDeletes.push(request),
    onDomainWrite: request => domainWrites.push(request),
  });

  const envDelete = await service.executeTool("vercel_propose_delete_environment_variable", {
    project: "my-app", environmentVariableId: "env_abcdefgh1234",
  }, { userId: USER_ID });
  assert.equal(envDelete.approvalRequired, true);
  assert.equal(envDelete.uiProposal.action, "env_delete");
  assert.equal(envDelete.uiProposal.preview.name, "EXISTING_KEY");
  assert.doesNotMatch(JSON.stringify(envDelete), /never-return-this-existing-secret-value/);
  assert.equal(environmentDeletes.length, 0);
  const envDeleted = await service.decideProposal(USER_ID, envDelete.approvalId, "allow_once");
  assert.equal(envDeleted.status, "executed");
  assert.equal(environmentDeletes[0].url.pathname, `/v10/projects/${PROJECT_ID}/env/env_abcdefgh1234`);

  const deploymentDelete = await service.executeTool("vercel_propose_delete_deployment", { deploymentId: "dpl_abcdefgh1234" }, { userId: USER_ID });
  assert.equal(deploymentDelete.approvalRequired, true);
  assert.equal(deploymentDelete.uiProposal.action, "deployment_delete");
  assert.equal(deploymentDelete.uiProposal.preview.deployment.id, "dpl_abcdefgh1234");
  assert.equal(deploymentDeletes.length, 0);
  const denied = await service.decideProposal(USER_ID, deploymentDelete.approvalId, "deny");
  assert.equal(denied.status, "cancelled");
  assert.equal(deploymentDeletes.length, 0, "denial leaves the deployment untouched");

  const confirmedDeploymentDelete = await service.executeTool("vercel_propose_delete_deployment", { deploymentId: "dpl_abcdefgh1234" }, { userId: USER_ID });
  const deploymentRemoved = await service.decideProposal(USER_ID, confirmedDeploymentDelete.approvalId, "allow_once");
  assert.equal(deploymentRemoved.status, "executed");
  assert.equal(deploymentDeletes.length, 1);
  assert.equal(deploymentDeletes[0].url.pathname, "/v13/deployments/dpl_abcdefgh1234");

  const domainDelete = await service.executeTool("vercel_propose_remove_domain", { project: "my-app", domain: "my-app.example.test" }, { userId: USER_ID });
  assert.equal(domainDelete.approvalRequired, true);
  assert.equal(domainDelete.uiProposal.action, "domain_delete");
  assert.equal(domainWrites.length, 0);
  const domainRemoved = await service.decideProposal(USER_ID, domainDelete.approvalId, "allow_once");
  assert.equal(domainRemoved.status, "executed");
  assert.equal(domainWrites[0].method, "DELETE");
  assert.equal(domainWrites[0].url.pathname, `/v9/projects/${PROJECT_ID}/domains/my-app.example.test`);
  assert.ok(mock.calls.some(call => call.method === "DELETE" && call.url.pathname === `/v10/projects/${PROJECT_ID}/env/env_abcdefgh1234`));
});

test("deployment proposals bind the approved target to the current linked GitHub repository", async () => {
  const deploymentBodies = [];
  let currentProject = projectRecord();
  const baseMock = mockVercelFetch({ project: currentProject, onDeploymentCreate: body => deploymentBodies.push(body) });
  const mock = {
    ...baseMock,
    fetchImpl: async (urlValue, init = {}) => {
      const response = await baseMock.fetchImpl(urlValue, init);
      const url = new URL(urlValue);
      if (url.pathname === `/v9/projects/${PROJECT_ID}` || url.pathname === "/v9/projects/my-app") {
        return jsonResponse({ project: currentProject });
      }
      return response;
    },
  };
  const service = serviceFixture({ mock }).service;
  const proposal = await service.executeTool("vercel_propose_deployment", { project: "my-app", ref: "main", target: "production" }, { userId: USER_ID });
  assert.equal(proposal.approvalRequired, true);
  assert.match(proposal.uiProposal.target, /octo-team\/my-app.*production.*main/);
  const approved = await service.decideProposal(USER_ID, proposal.approvalId, "allow_once");
  assert.equal(approved.status, "executed");
  assert.equal(deploymentBodies[0].gitSource.repoId, GITHUB_REPO_ID);
  assert.equal(deploymentBodies[0].gitSource.ref, "main");
  assert.equal(deploymentBodies[0].target, "production");

  currentProject = projectRecord({ link: { type: "github", repo: "another-org/other", repoId: 987654321 } });
  const changed = await service.executeTool("vercel_propose_deployment", { project: "my-app", ref: "release", target: "production" }, { userId: USER_ID });
  currentProject = projectRecord({ link: { type: "github", repo: "changed-org/different", repoId: 222222222 } });
  const rejected = await service.decideProposal(USER_ID, changed.approvalId, "allow_once");
  assert.equal(rejected.status, "failed");
  assert.equal(rejected.code, "VERCEL_PROJECT_CHANGED");
  assert.equal(deploymentBodies.length, 1, "no deployment starts against a repository that changed after preview");
});

test("team scopes reject other teams and Vercel API redirects and non-API origins are never followed", async () => {
  const { service, mock } = serviceFixture();
  await assert.rejects(() => service.executeTool("vercel_list_projects", { teamId: "team_someone_else" }, { userId: USER_ID }), error => error.code === "VERCEL_TEAM_OUT_OF_SCOPE" && error.status === 403);
  assert.equal(mock.calls.length, 0, "a mismatched configured team is rejected before an upstream API call");
  const encryption = encryptVercelEnvironmentValue("contains value", ENV);
  assert.doesNotMatch(JSON.stringify(encryption), /contains value/);
  assert.notDeepEqual(encryption, encryptVercelEnvironmentValue("contains value", ENV), "AES-GCM uses a fresh IV for every proposal value");
  assert.throws(() => encryptVercelEnvironmentValue("x", { VERCEL_ENV_ENCRYPTION_KEY: "short" }), error => error.code === "VERCEL_ENV_ENCRYPTION_KEY_MISSING");
});

test("Vercel API handlers authorize any signed-in site user, enforce same-origin writes, and omit cacheable responses", async () => {
  const invoked = [];
  const fakeService = {
    getStatus: async id => { invoked.push(["status", id]); return { ok: true, configured: true }; },
    listPendingApprovals: async id => { invoked.push(["approvals", id]); return { ok: true, proposals: [] }; },
    listActivity: async id => ({ ok: true, activity: [] }),
    listWritePolicies: async id => ({ ok: true, policies: [] }),
    decideProposal: async (...args) => { invoked.push(["decide", ...args]); return { ok: true, status: "executed" }; },
    removeWritePolicy: async (...args) => ({ ok: true, removed: true, args }),
    beginConnection: async id => { invoked.push(["connect", id]); return { ok: true, authorizeUrl: `https://vercel.com/integrations/nish-ai-chat/new?state=${"a".repeat(43)}` }; },
    disconnectAccount: async id => { invoked.push(["disconnect", id]); return { ok: true, disconnected: true }; },
    completeConnection: async (...args) => { invoked.push(["callback", ...args]); return { ok: true, connected: true }; },
  };
  const nonAdmin = createVercelHandlers({ serviceFactory: () => fakeService, getUserImpl: async () => ({ id: USER_ID, role: "user" }) });
  const userStatus = await nonAdmin.dispatch(new Request("https://nishproductions.pages.dev/api/vercel/status"), {}, ["status"], "GET");
  assert.equal(userStatus.status, 200, "a non-admin site account can manage its own Vercel authorization");
  assert.deepEqual(invoked[0], ["status", USER_ID]);
  const connectResponse = await nonAdmin.dispatch(new Request("https://nishproductions.pages.dev/api/vercel/connect", {
    method: "POST", headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" }, body: "{}",
  }), {}, ["connect"], "POST");
  assert.equal(connectResponse.status, 200);
  assert.deepEqual(invoked.at(-1), ["connect", USER_ID]);
  const connectBody = await connectResponse.json();
  const connectCookie = connectResponse.headers.get("set-cookie");
  const connectState = new URL(connectBody.authorizeUrl).searchParams.get("state");
  assert.match(connectCookie, /HttpOnly; Secure; SameSite=Lax/);
  assert.equal(connectCookie.split(";")[0], `vercel_connect_state=${connectState}`);
  const disconnectResponse = await nonAdmin.dispatch(new Request("https://nishproductions.pages.dev/api/vercel/disconnect", {
    method: "POST", headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" }, body: "{}",
  }), {}, ["disconnect"], "POST");
  assert.equal(disconnectResponse.status, 200);
  assert.deepEqual(invoked.at(-1), ["disconnect", USER_ID]);
  const callback = await nonAdmin.dispatch(new Request(`https://nishproductions.pages.dev/api/vercel/callback?code=oauth-code&state=${connectState}`, {
    headers: { cookie: connectCookie.split(";")[0] },
  }), {
    VERCEL_OAUTH_REDIRECT_URI: "https://nishproductions.pages.dev/api/vercel/callback",
  }, ["callback"], "GET");
  assert.equal(callback.status, 303);
  assert.equal(new URL(callback.headers.get("location")).searchParams.get("vercel"), "connected");
  assert.match(callback.headers.get("set-cookie"), /Max-Age=0/);
  assert.deepEqual(invoked.at(-1), ["callback", USER_ID, { state: connectState, code: "oauth-code", error: "" }]);
  const officialCallbackShape = await nonAdmin.dispatch(new Request("https://nishproductions.pages.dev/api/vercel/callback?code=oauth-code&next=https%3A%2F%2Fvercel.com%2Fintegrations%2Fnish-ai-chat%2Fsetup", {
    headers: { cookie: connectCookie.split(";")[0] },
  }), { VERCEL_OAUTH_REDIRECT_URI: "https://nishproductions.pages.dev/api/vercel/callback" }, ["callback"], "GET");
  assert.equal(officialCallbackShape.headers.get("location"), "https://vercel.com/integrations/nish-ai-chat/setup", "callback supports Vercel's documented code-and-next parameters");
  assert.deepEqual(invoked.at(-1), ["callback", USER_ID, { state: connectState, code: "oauth-code", error: "" }]);
  const proxyConnectionKey = "test-pages-vercel-connection-key-1234567890-abcdef";
  const backendCallback = await nonAdmin.dispatch(new Request("https://nishcloudphone.vercel.app/api/vercel/callback?code=oauth-code", {
    headers: {
      cookie: connectCookie.split(";")[0],
      "x-ncp-api-proxy": "cloudflare-pages",
      "x-database-connection-key": proxyConnectionKey,
      "x-ncp-public-origin": "https://nishproductions.pages.dev",
    },
  }), {
    DATABASE_CONNECTION_KEY: proxyConnectionKey,
    VERCEL_OAUTH_REDIRECT_URI: "https://nishproductions.pages.dev/api/vercel/callback",
  }, ["callback"], "GET");
  assert.equal(backendCallback.headers.get("location"), "https://nishproductions.pages.dev/nishaichat?vercel=connected");
  assert.deepEqual(invoked.at(-1), ["callback", USER_ID, { state: connectState, code: "oauth-code", error: "" }]);
  const finishInstall = await nonAdmin.dispatch(new Request(`https://nishproductions.pages.dev/api/vercel/callback?code=oauth-code&state=${connectState}&next=https%3A%2F%2Fvercel.com%2Fintegrations%2Fnish-ai-chat%2Fsetup`, {
    headers: { cookie: connectCookie.split(";")[0] },
  }), { VERCEL_OAUTH_REDIRECT_URI: "https://nishproductions.pages.dev/api/vercel/callback" }, ["callback"], "GET");
  assert.equal(finishInstall.headers.get("location"), "https://vercel.com/integrations/nish-ai-chat/setup");
  const blockedNext = await nonAdmin.dispatch(new Request(`https://nishproductions.pages.dev/api/vercel/callback?code=oauth-code&state=${connectState}&next=https%3A%2F%2Fattacker.example%2F`, {
    headers: { cookie: connectCookie.split(";")[0] },
  }), { VERCEL_OAUTH_REDIRECT_URI: "https://nishproductions.pages.dev/api/vercel/callback" }, ["callback"], "GET");
  assert.equal(new URL(blockedNext.headers.get("location")).origin, "https://nishproductions.pages.dev", "OAuth callback never redirects to a foreign next URL");

  const handlers = createVercelHandlers({ serviceFactory: () => fakeService, getUserImpl: async () => ({ id: USER_ID, role: "admin" }) });
  const status = await handlers.dispatch(new Request("https://nishproductions.pages.dev/api/vercel/status"), {}, ["status"], "GET");
  assert.equal(status.status, 200);
  assert.match(status.headers.get("cache-control"), /no-store/);
  const blocked = await handlers.dispatch(new Request("https://nishproductions.pages.dev/api/vercel/approvals", {
    method: "POST", headers: { origin: "https://attacker.example", "content-type": "application/json" }, body: JSON.stringify({ proposalId: PROPOSAL_ID, decision: "allow_once" }),
  }), {}, ["approvals"], "POST");
  assert.equal(blocked.status, 403);

  const approved = await handlers.dispatch(new Request("https://nishproductions.pages.dev/api/vercel/approvals", {
    method: "POST", headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" },
    body: JSON.stringify({ proposalId: PROPOSAL_ID, decision: "allow_once", environmentValue: "server-only-secret" }),
  }), {}, ["approvals"], "POST");
  assert.equal(approved.status, 200);
  assert.deepEqual(invoked.at(-1), ["decide", USER_ID, PROPOSAL_ID, "allow_once", "server-only-secret"]);
  assert.doesNotMatch(await approved.text(), /server-only-secret/);

  const unauthenticated = createVercelHandlers({ serviceFactory: () => fakeService, getUserImpl: async () => null });
  const noSession = await unauthenticated.dispatch(new Request("https://nishproductions.pages.dev/api/vercel/status"), {}, ["status"], "GET");
  assert.equal(noSession.status, 401);
});
