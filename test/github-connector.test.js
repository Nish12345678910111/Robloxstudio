import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify as verifySignature } from "node:crypto";
import {
  createGitHubAppJwt,
  createGitHubConnectorService,
  GITHUB_CONNECTOR_TOOL_DEFINITIONS,
  GITHUB_CONNECTOR_TOOL_NAMES,
  signGitHubWebhookBody,
  verifyGitHubWebhookSignature,
} from "../functions/_lib/github-connector.js";
import { createGitHubHandlers } from "../functions/api/github.js";

const USER_ID = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const INSTALLATION_ID = "42";
const REPOSITORY_ID = "123456";
const INSTALLATION_TOKEN = "ghs_very_sensitive_installation_token_ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const APP_ENV = Object.freeze({
  GITHUB_APP_ID: "987654",
  GITHUB_APP_CLIENT_ID: "Iv1.test-client-id",
  GITHUB_APP_CLIENT_SECRET: "github-app-client-secret-for-test-only".padEnd(56, "x"),
  GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  GITHUB_APP_SLUG: "nish-test-app",
  GITHUB_APP_WEBHOOK_SECRET: "test-webhook-secret-value",
});

function jsonResponse(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
}

function installationRecord(overrides = {}) {
  return {
    ownerUserId: USER_ID,
    installationId: INSTALLATION_ID,
    accountLogin: "octo-team",
    accountType: "Organization",
    status: "active",
    selectedRepositoryId: REPOSITORY_ID,
    selectedRepositoryFullName: "octo-team/project",
    selectedRepositoryDefaultBranch: "main",
    connectedAt: new Date(1_700_000_000_000),
    updatedAt: new Date(1_700_000_000_000),
    revokedAt: null,
    ...overrides,
  };
}

class MemoryStore {
  constructor() {
    this.installations = new Map([[USER_ID, installationRecord()]]);
    this.states = new Map();
    this.proposals = new Map();
    this.audit = [];
    this.limits = new Map();
  }
  async getInstallation(owner) { return this.installations.get(owner) || null; }
  async saveConnectState(owner, hash, expiresAt) { this.states.set(hash, { ownerUserId: owner, expiresAt: new Date(expiresAt) }); }
  async getConnectState(hash, _env, now = Date.now()) {
    const row = this.states.get(hash);
    return row && row.expiresAt.getTime() > now ? row : null;
  }
  async consumeConnectState(hash, owner, _env, now = Date.now()) {
    const row = await this.getConnectState(hash, _env, now);
    if (!row || row.ownerUserId !== owner) return false;
    this.states.delete(hash);
    return true;
  }
  async saveInstallation(record) {
    const saved = installationRecord({ ...record, status: "active", selectedRepositoryId: null, selectedRepositoryFullName: "", selectedRepositoryDefaultBranch: "" });
    this.installations.set(record.ownerUserId, saved);
    return saved;
  }
  async updateInstallation(owner, patch = {}) {
    const row = this.installations.get(owner);
    if (!row) return null;
    Object.assign(row, patch, { updatedAt: new Date() });
    if (patch.status === "revoked") row.revokedAt = new Date();
    if (patch.status === "active") row.revokedAt = null;
    return row;
  }
  async setSelectedRepository(owner, repository) {
    const row = this.installations.get(owner);
    if (!row || row.status !== "active") return null;
    Object.assign(row, { selectedRepositoryId: String(repository.id), selectedRepositoryFullName: repository.fullName, selectedRepositoryDefaultBranch: repository.defaultBranch });
    return row;
  }
  async clearSelectedRepository(owner, expectedId = null) {
    const row = this.installations.get(owner);
    if (!row || expectedId !== null && String(row.selectedRepositoryId) !== String(expectedId)) return null;
    Object.assign(row, { selectedRepositoryId: null, selectedRepositoryFullName: "", selectedRepositoryDefaultBranch: "" });
    return row;
  }
  async markInstallationById(id, status) {
    for (const row of this.installations.values()) if (String(row.installationId) === String(id)) {
      await this.updateInstallation(row.ownerUserId, { status });
      if (status === "revoked") await this.clearSelectedRepository(row.ownerUserId);
    }
  }
  async removeRepositoriesById(id, ids) {
    for (const row of this.installations.values()) if (String(row.installationId) === String(id) && ids.map(String).includes(String(row.selectedRepositoryId))) {
      await this.clearSelectedRepository(row.ownerUserId, row.selectedRepositoryId);
    }
  }
  async disconnect(owner) {
    this.installations.delete(owner);
    for (const proposal of this.proposals.values()) if (proposal.ownerUserId === owner && proposal.status === "pending") proposal.status = "cancelled";
  }
  async saveProposal(proposal) {
    const installation = this.installations.get(proposal.ownerUserId);
    if (!installation || installation.status !== "active" || installation.installationId !== proposal.installationId || installation.selectedRepositoryId !== proposal.repositoryId) {
      const error = new Error("The selected GitHub repository changed before the preview could be saved.");
      error.code = "GITHUB_REPOSITORY_CHANGED";
      throw error;
    }
    const row = { ...proposal, status: "pending", resultSummary: "" };
    this.proposals.set(row.id, row);
    return row;
  }
  async getProposal(owner, id) {
    const row = this.proposals.get(id);
    return row?.ownerUserId === owner ? row : null;
  }
  async listPendingProposals(owner, _env, now = Date.now()) {
    return [...this.proposals.values()].filter(row => row.ownerUserId === owner && row.status === "pending" && row.expiresAt > now);
  }
  async claimProposal(owner, id, now) {
    const proposal = await this.getProposal(owner, id);
    const installation = this.installations.get(owner);
    if (!proposal) return { proposal: null, reason: "not_found" };
    if (proposal.status !== "pending") return { proposal, reason: proposal.status };
    if (proposal.expiresAt <= now) { proposal.status = "expired"; return { proposal, reason: "expired" }; }
    if (!installation || installation.status !== "active" || installation.installationId !== proposal.installationId || installation.selectedRepositoryId !== proposal.repositoryId) {
      return { proposal, reason: "repository_changed" };
    }
    proposal.status = "executing";
    proposal.approvedAt = new Date(now);
    proposal.approvedByUserId = owner;
    this.audit.push({ ownerUserId: owner, approvedByUserId: owner, repository: proposal.repository, action: proposal.action, target: proposal.target, proposalId: id, approvedAt: proposal.approvedAt, outcome: "approved" });
    return { proposal, reason: "claimed" };
  }
  async finalizeProposal(owner, id, status, resultSummary, _env, now = Date.now()) {
    const proposal = await this.getProposal(owner, id);
    if (!proposal) return false;
    Object.assign(proposal, { status, resultSummary, payload: {}, preview: {}, executedAt: new Date(now) });
    const audit = this.audit.find(row => row.proposalId === id);
    if (audit) Object.assign(audit, { outcome: status, finishedAt: new Date(now) });
    return true;
  }
  async cancelProposal(owner, id) {
    const proposal = await this.getProposal(owner, id);
    if (!proposal || proposal.status !== "pending") return false;
    Object.assign(proposal, { status: "cancelled", payload: {}, preview: {} });
    return true;
  }
  async listActivity(owner) { return this.audit.filter(row => row.ownerUserId === owner); }
  async consumeRateLimit(owner, bucket, maximum, windowMs, now) {
    const key = `${owner}:${bucket}`;
    let row = this.limits.get(key);
    if (!row || now - row.windowStartedAt >= windowMs) row = { windowStartedAt: now, count: 0 };
    row.count++;
    this.limits.set(key, row);
    return { allowed: row.count <= maximum, retryAfterSeconds: Math.ceil((row.windowStartedAt + windowMs - now) / 1_000) };
  }
}

function serviceFixture({ fetchImpl, store = new MemoryStore(), now = () => 1_700_000_000_000 } = {}) {
  return { store, service: createGitHubConnectorService({ store, env: APP_ENV, fetchImpl, now }) };
}

const DEFAULT_WORKFLOW_YAML = `name: Deploy
on:
  workflow_dispatch:
    inputs:
      environment:
        description: Choose a deployment environment
        type: choice
        required: true
        options:
          - staging
          - production
      dry_run:
        description: Run without publishing
        type: boolean
        required: false
        default: true
      version:
        description: Release version
        type: string
        required: true
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - run: echo safe
`;

function successApiFetch({ writeFile, workflowYaml = DEFAULT_WORKFLOW_YAML, workflowSha = "e".repeat(40), branchSha = "a".repeat(40), onWorkflowDispatch, workflowRuns = [] } = {}) {
  const calls = [];
  const fetchImpl = async (urlValue, init = {}) => {
    const url = new URL(urlValue);
    const method = String(init.method || "GET").toUpperCase();
    const headers = new Headers(init.headers || {});
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, headers, body });
    if (url.pathname === `/app/installations/${INSTALLATION_ID}/access_tokens` && method === "POST") return jsonResponse({ token: INSTALLATION_TOKEN, expires_at: "2026-12-31T00:00:00Z" });
    if (url.pathname === `/app/installations/${INSTALLATION_ID}` && method === "GET") return jsonResponse({ id: Number(INSTALLATION_ID), account: { login: "octo-team", type: "Organization" }, suspended_at: null });
    if (url.pathname === "/installation/repositories") return jsonResponse({ total_count: 1, repositories: [{ id: Number(REPOSITORY_ID), full_name: "octo-team/project", private: true, default_branch: "main" }] });
    if (url.pathname === "/repos/octo-team/project/git/ref/heads/main") return jsonResponse({ object: { sha: branchSha } });
    if (url.pathname === "/repos/octo-team/project/actions/workflows" && method === "GET") {
      return jsonResponse({ total_count: 1, workflows: [{ id: 123456, name: "Deploy", path: ".github/workflows/deploy.yml", state: "active", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" }] });
    }
    if (url.pathname === "/repos/octo-team/project/actions/workflows/123456" && method === "GET") {
      return jsonResponse({ id: 123456, name: "Deploy", path: ".github/workflows/deploy.yml", state: "active" });
    }
    if (url.pathname === "/repos/octo-team/project/actions/workflows/123456/runs" && method === "GET") return jsonResponse({ total_count: workflowRuns.length, workflow_runs: workflowRuns });
    if (url.pathname === "/repos/octo-team/project/actions/workflows/123456/dispatches" && method === "POST") {
      onWorkflowDispatch?.(body);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/repos/octo-team/project/contents/.github/workflows/deploy.yml" && method === "GET") {
      return jsonResponse({ type: "file", name: "deploy.yml", path: ".github/workflows/deploy.yml", sha: workflowSha, size: Buffer.byteLength(workflowYaml), encoding: "base64", content: Buffer.from(workflowYaml).toString("base64") });
    }
    if (url.pathname === "/repos/octo-team/project/contents/README.md" && method === "GET") {
      const text = "# Private README\nGITHUB_TOKEN=ghp_sensitive_fixture_1234567890\nHello from the selected repository.\n";
      return jsonResponse({ type: "file", name: "README.md", path: "README.md", sha: "b".repeat(40), size: Buffer.byteLength(text), encoding: "base64", content: Buffer.from(text).toString("base64") });
    }
    if (url.pathname === "/repos/octo-team/project/contents/src/app.js" && method === "GET") {
      const text = "export const message = 'before';\n";
      return jsonResponse({ type: "file", name: "app.js", path: "src/app.js", sha: "c".repeat(40), size: Buffer.byteLength(text), encoding: "base64", content: Buffer.from(text).toString("base64") });
    }
    if (url.pathname === "/repos/octo-team/project/contents/src/app.js" && method === "PUT") {
      writeFile?.(body, url);
      return jsonResponse({ content: { path: "src/app.js" }, commit: { sha: "d".repeat(40) } });
    }
    if (url.pathname.startsWith("/repos/octo-team/project/contents/") && method === "PUT") {
      const path = decodeURIComponent(url.pathname.slice("/repos/octo-team/project/contents/".length));
      writeFile?.(body, url);
      return jsonResponse({ content: { path }, commit: { sha: "d".repeat(40) } });
    }
    return jsonResponse({ message: "not found" }, 404);
  };
  return { fetchImpl, calls };
}

function getCookieValue(header, name) {
  const match = String(header || "").split(";").map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : "";
}

test("App JWT claims use current Unix seconds with a bounded GitHub-valid lifetime, and tokens remain scoped and redacted", async () => {
  const fixedNow = 1_700_000_000_000;
  const jwt = createGitHubAppJwt(APP_ENV, fixedNow);
  const [headerPart, payloadPart, signaturePart] = jwt.split(".");
  const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  assert.deepEqual(header, { alg: "RS256", typ: "JWT" });
  assert.equal(payload.iss, APP_ENV.GITHUB_APP_CLIENT_ID);
  assert.equal(payload.iat, Math.floor(fixedNow / 1_000) - 60, "iat is seconds, not the millisecond Date.now() value");
  assert.equal(payload.exp, Math.floor(fixedNow / 1_000) + 480);
  assert.ok(Number.isSafeInteger(payload.iat) && Number.isSafeInteger(payload.exp));
  assert.ok(payload.iat > 1_000_000_000 && payload.exp < 10_000_000_000, "claims remain in the Unix-seconds range accepted by GitHub");
  assert.equal(payload.exp - payload.iat, 540);
  assert.equal(verifySignature("RSA-SHA256", Buffer.from(`${headerPart}.${payloadPart}`), publicKey, Buffer.from(signaturePart, "base64url")), true);

  const mock = successApiFetch();
  const { service } = serviceFixture({ fetchImpl: mock.fetchImpl });
  const result = await service.executeTool("github_read_file", { path: "README.md" }, { userId: USER_ID });
  assert.equal(result.ok, true);
  assert.match(result.text, /Hello from the selected repository/);
  assert.match(result.text, /GITHUB_TOKEN=\[REDACTED\]/);
  assert.doesNotMatch(result.text, /ghp_sensitive_fixture_1234567890/);
  assert.equal("token" in result, false);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(INSTALLATION_TOKEN));
  assert.doesNotMatch(JSON.stringify(result), /BEGIN PRIVATE KEY|Iv1\.test-client-id|github-app-client-secret/);

  const exchange = mock.calls.find(call => call.url.pathname.endsWith("/access_tokens"));
  assert.deepEqual(exchange.body, { repository_ids: [Number(REPOSITORY_ID)] });
  assert.match(exchange.headers.get("authorization"), /^Bearer [A-Za-z0-9_.-]+$/);
  const repoRead = mock.calls.find(call => call.url.pathname.endsWith("/README.md"));
  assert.equal(repoRead.headers.get("authorization"), `Bearer ${INSTALLATION_TOKEN}`);
});

test("GitHub file reads return complete credential-redacted chunks with explicit offsets", async () => {
  const mock = successApiFetch();
  const service = serviceFixture({ fetchImpl: mock.fetchImpl }).service;
  const chunks = [];
  let offset = 0;
  let result;
  for (let index = 0; index < 20; index++) {
    result = await service.executeTool("github_read_file", { path: "README.md", offset, limit: 19 }, { userId: USER_ID });
    assert.equal(result.offset, offset);
    assert.equal(result.text.length <= 19, true);
    chunks.push(result.text);
    if (result.nextOffset === null) break;
    assert.equal(result.nextOffset, offset + result.text.length);
    offset = result.nextOffset;
  }
  assert.equal(result?.nextOffset, null, "all chunks eventually reach the end of the bounded file");
  const text = chunks.join("");
  assert.match(text, /# Private README/);
  assert.match(text, /GITHUB_TOKEN=\[REDACTED\]/);
  assert.match(text, /Hello from the selected repository/);
  assert.doesNotMatch(text, /ghp_sensitive_fixture_1234567890/);
  await assert.rejects(() => service.executeTool("github_read_file", { path: "README.md", offset: -1 }, { userId: USER_ID }), error => error.code === "GITHUB_FILE_OFFSET_INVALID");
  await assert.rejects(() => service.executeTool("github_read_file", { path: "README.md", limit: 8_001 }, { userId: USER_ID }), error => error.code === "GITHUB_FILE_CHUNK_INVALID");
});

test("GitHub workflows are discoverable, inspectable, status-readable, and require a fresh explicit dispatch approval", async () => {
  let dispatchedBody = null;
  const mock = successApiFetch({
    onWorkflowDispatch: body => { dispatchedBody = body; },
    workflowRuns: [{
      id: 789, run_number: 12, event: "workflow_dispatch", status: "completed", conclusion: "success",
      head_branch: "main", head_sha: "f".repeat(40), created_at: "2026-12-12T01:00:00Z", updated_at: "2026-12-12T01:02:00Z",
      name: "Deploy", repository: { full_name: "octo-team/project" },
    }],
  });
  const store = new MemoryStore();
  const service = serviceFixture({ store, fetchImpl: mock.fetchImpl }).service;

  const listed = await service.executeTool("github_list_workflows", { limit: 10 }, { userId: USER_ID });
  assert.equal(listed.repository, "octo-team/project");
  assert.deepEqual(listed.workflows.map(({ id, name, path, state }) => ({ id, name, path, state })), [{ id: 123456, name: "Deploy", path: ".github/workflows/deploy.yml", state: "active" }]);
  assert.equal(listed.truncated, false);

  const options = await service.executeTool("github_get_workflow_dispatch_options", { workflow_id: 123456 }, { userId: USER_ID });
  assert.equal(options.workflow.path, ".github/workflows/deploy.yml");
  assert.equal(options.trigger, "workflow_dispatch");
  assert.deepEqual(options.inputs.map(input => input.name), ["environment", "dry_run", "version"]);
  assert.deepEqual(options.inputs[0].options, ["staging", "production"]);
  assert.equal(options.inputs[1].default, true);
  assert.equal(options.inputs[2].required, true);
  assert.match(options.note, /untrusted data/);

  const runs = await service.executeTool("github_list_workflow_runs", { workflow_id: 123456, branch: "main", limit: 5 }, { userId: USER_ID });
  assert.deepEqual(runs.runs.map(({ id, status, conclusion, url }) => ({ id, status, conclusion, url })), [{ id: 789, status: "completed", conclusion: "success", url: "https://github.com/octo-team/project/actions/runs/789" }]);

  await assert.rejects(() => service.executeTool("github_propose_workflow_dispatch", {
    workflow_id: 123456,
    ref: "main",
    inputs: { environment: "staging", version: "ghp_abcdefghijklmnopqrstuvwxyz123456" },
  }, { userId: USER_ID }), error => error.code === "GITHUB_WORKFLOW_SECRET_INPUT_BLOCKED", "credential-shaped values are blocked even on innocently named input fields");

  const proposed = await service.executeTool("github_propose_workflow_dispatch", {
    workflow_id: 123456,
    ref: "main",
    inputs: { environment: "staging", version: "2026.12.12" },
  }, { userId: USER_ID });
  assert.equal(proposed.ok, true);
  assert.equal(proposed.approvalRequired, true);
  assert.equal(proposed.action, "workflow_dispatch");
  assert.deepEqual(proposed.uiProposal.preview, {
    workflowId: 123456, workflowName: "Deploy", workflowPath: ".github/workflows/deploy.yml", ref: "main",
    inputs: { environment: "staging", dry_run: true, version: "2026.12.12" },
  });
  assert.equal(mock.calls.some(call => call.url.pathname.endsWith("/dispatches") && call.method === "POST"), false, "a tool call creates a preview but does not start a workflow");
  assert.equal(store.audit.length, 0);

  const approved = await service.decideProposal(USER_ID, proposed.approvalId, "approve");
  assert.equal(approved.ok, true);
  assert.equal(approved.status, "executed");
  assert.match(approved.summary, /accepted workflow_dispatch/);
  assert.match(approved.summary, /check Actions run status/);
  assert.doesNotMatch(approved.summary, /completed successfully/i, "dispatch acceptance does not claim the workflow run completed");
  assert.deepEqual(dispatchedBody, { ref: "main", inputs: { environment: "staging", dry_run: true, version: "2026.12.12" } });
  assert.equal(store.audit[0].action, "workflow_dispatch");
  assert.equal(store.audit[0].outcome, "executed");
  assert.deepEqual([...store.proposals.values()][0].payload, {}, "workflow inputs and revision tokens are cleared after approval execution");
});

test("GitHub workflow dispatch blocks credential inputs and refuses a changed workflow after approval", async () => {
  const secretYaml = `name: Deploy
on:
  workflow_dispatch:
    inputs:
      api_token:
        description: Deployment token
        type: string
        required: false
jobs:
  deploy:
    runs-on: ubuntu-latest
`;
  const secretMock = successApiFetch({ workflowYaml: secretYaml });
  const secretStore = new MemoryStore();
  const secretService = serviceFixture({ store: secretStore, fetchImpl: secretMock.fetchImpl }).service;
  const secretOptions = await secretService.executeTool("github_get_workflow_dispatch_options", { workflow_id: 123456 }, { userId: USER_ID });
  assert.deepEqual(secretOptions.inputs, [{ name: "api_token", type: "string", description: "Deployment token", required: false, sensitive: true }]);
  await assert.rejects(() => secretService.executeTool("github_propose_workflow_dispatch", { workflow_id: 123456, inputs: { api_token: "not-a-real-token" } }, { userId: USER_ID }), error => error.code === "GITHUB_WORKFLOW_SECRET_INPUT_BLOCKED");
  assert.equal(secretStore.proposals.size, 0);
  assert.equal(secretMock.calls.some(call => call.url.pathname.endsWith("/dispatches")), false);

  const base = successApiFetch();
  let workflowFileReads = 0;
  const fetchImpl = async (urlValue, init = {}) => {
    const response = await base.fetchImpl(urlValue, init);
    const url = new URL(urlValue);
    if (url.pathname === "/repos/octo-team/project/contents/.github/workflows/deploy.yml" && String(init.method || "GET").toUpperCase() === "GET" && ++workflowFileReads > 1) {
      const file = await response.json();
      file.sha = "f".repeat(40);
      return jsonResponse(file);
    }
    return response;
  };
  const store = new MemoryStore();
  const service = serviceFixture({ store, fetchImpl }).service;
  const proposed = await service.executeTool("github_propose_workflow_dispatch", { workflow_id: 123456, inputs: { environment: "production", version: "1.2.3" } }, { userId: USER_ID });
  const approved = await service.decideProposal(USER_ID, proposed.approvalId, "approve");
  assert.equal(approved.ok, false);
  assert.equal(approved.status, "failed");
  assert.equal(approved.code, "GITHUB_WORKFLOW_CHANGED");
  assert.match(approved.error, /workflow file changed/);
  assert.equal(base.calls.some(call => call.url.pathname.endsWith("/dispatches") && call.method === "POST"), false, "no run starts if the inspected workflow changed after preview");
});

test("invalid GitHub branch refs and repository paths fail before any GitHub API call", async () => {
  const mock = successApiFetch();
  const { service } = serviceFixture({ fetchImpl: mock.fetchImpl });
  const invalidBranches = [
    ["github_propose_file_edit", { path: "src/app.js", content: "safe", branch: "feature/bad name" }],
    ["github_propose_create_pull_request", { title: "Review", head: "feature/good", base: "/main" }],
    ["github_read_file", { path: "README.md", ref: "release\\\\bad" }],
  ];
  for (const [name, args] of invalidBranches) {
    await assert.rejects(() => service.executeTool(name, args, { userId: USER_ID }), error =>
      error.code === "GITHUB_BRANCH_NAME_INVALID" && /Git-compatible name/i.test(error.message), name);
  }
  assert.equal(mock.calls.length, 0, "validation must precede installation-token exchange and repository requests");

  await assert.rejects(() => service.executeTool("github_propose_file_edit", {
    path: "/.github/workflows/invalid.yml", content: "name: invalid", branch: "main",
  }, { userId: USER_ID }), error => error.code === "GITHUB_REPOSITORY_PATH_INVALID" && /Nested paths.*supported/i.test(error.message));
  assert.equal(mock.calls.length, 0, "invalid paths are rejected before GitHub API calls too");
});

test("write tools only create previews until explicit approval and record the approving account", async () => {
  let clock = 1_700_000_000_000;
  let writtenBody = null;
  const mock = successApiFetch({ writeFile: body => { writtenBody = body; } });
  const store = new MemoryStore();
  const { service } = serviceFixture({ store, fetchImpl: mock.fetchImpl, now: () => clock });
  const proposed = await service.executeTool("github_propose_file_edit", { path: "src/app.js", content: "export const message = 'after';\n", message: "Update app message", branch: "main" }, { userId: USER_ID });
  assert.equal(proposed.ok, true);
  assert.equal(proposed.approvalRequired, true);
  assert.equal(proposed.uiProposal.preview.before, "export const message = 'before';\n");
  assert.equal(proposed.uiProposal.preview.after, "export const message = 'after';\n");
  assert.equal([...store.proposals.values()][0].status, "pending");
  assert.equal(mock.calls.some(call => call.url.pathname.startsWith("/repos/") && call.method !== "GET"), false);
  assert.equal(store.audit.length, 0);

  clock += 2_000;
  const approved = await service.decideProposal(USER_ID, proposed.approvalId, "approve");
  assert.equal(approved.ok, true);
  assert.equal(approved.status, "executed");
  assert.equal(writtenBody.message, "Update app message");
  assert.equal(Buffer.from(writtenBody.content, "base64").toString("utf8"), "export const message = 'after';\n");
  assert.equal(writtenBody.sha, "c".repeat(40));
  assert.ok(mock.calls.some(call => call.url.pathname.endsWith("/contents/src/app.js") && call.method === "PUT"));
  assert.equal(store.audit.length, 1);
  assert.equal(store.audit[0].approvedByUserId, USER_ID);
  assert.equal(store.audit[0].repository, "octo-team/project");
  assert.equal(store.audit[0].action, "file_edit");
  assert.equal(store.audit[0].target, "src/app.js");
  assert.equal(store.audit[0].approvedAt.getTime(), clock);
  assert.equal(store.audit[0].outcome, "executed");
  assert.equal([...store.proposals.values()][0].status, "executed");
});

test("a realistic nested Cloudflare Quick Tunnel workflow survives proposal preview and GitHub JSON serialization", async () => {
  let writtenBody = null;
  let writtenUrl = null;
  const workflow = [
    "name: Temporary Cloudflare Quick Tunnel",
    "on:",
    "  workflow_dispatch:",
    "    inputs:",
    "      port:",
    "        description: \"Local HTTP port to expose: quote-safe and user supplied\"",
    "        required: true",
    "        default: \"3000\"",
    "jobs:",
    "  tunnel:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - name: Start a temporary trycloudflare tunnel",
    "        run: |",
    "          cloudflared tunnel --url \"http://127.0.0.1:${{ inputs.port }}\"",
    "          echo \"Cloudflare returns a random trycloudflare.com URL.\"",
  ].join("\n") + "\n";
  const mock = successApiFetch({ writeFile: (body, url) => { writtenBody = body; writtenUrl = url; } });
  const store = new MemoryStore();
  const { service } = serviceFixture({ store, fetchImpl: mock.fetchImpl });
  const proposed = await service.executeTool("github_propose_file_edit", {
    path: ".github/workflows/temporary-cloudflare-tunnel.yml",
    content: workflow,
    branch: "main",
    message: "Add temporary trycloudflare workflow",
  }, { userId: USER_ID });
  assert.equal(proposed.ok, true);
  assert.equal(proposed.uiProposal.target, ".github/workflows/temporary-cloudflare-tunnel.yml");
  assert.equal(proposed.uiProposal.preview.after, workflow);
  assert.equal(mock.calls.some(call => call.method === "PUT"), false, "a proposal never writes before explicit approval");

  const approved = await service.decideProposal(USER_ID, proposed.approvalId, "approve");
  assert.equal(approved.ok, true);
  assert.equal(approved.status, "executed");
  assert.equal(writtenUrl.pathname, "/repos/octo-team/project/contents/.github/workflows/temporary-cloudflare-tunnel.yml");
  assert.equal(writtenBody.message, "Add temporary trycloudflare workflow");
  assert.equal(Buffer.from(writtenBody.content, "base64").toString("utf8"), workflow,
    "the entire JSON request body round-trips colons, quotes, expressions, and newlines without manual concatenation");
  assert.equal(mock.calls.filter(call => call.method === "PUT").length, 1);
  assert.equal(store.audit[0].target, ".github/workflows/temporary-cloudflare-tunnel.yml");
});

test("connect flow is one-time, account-bound, and stores no installation token", async () => {
  const store = new MemoryStore();
  store.installations.clear();
  const mock = successApiFetch();
  const { service } = serviceFixture({ store, fetchImpl: mock.fetchImpl });
  const started = await service.startConnect(USER_ID);
  const connectUrl = new URL(started.url);
  assert.equal(connectUrl.origin, "https://github.com");
  assert.equal(connectUrl.pathname, "/apps/nish-test-app/installations/new");
  assert.equal(connectUrl.searchParams.get("state"), started.state);
  assert.doesNotMatch(started.url, new RegExp(USER_ID));
  const row = [...store.states.values()][0];
  assert.ok(row);
  assert.equal([...store.states.keys()][0].length, 64, "only an HMAC digest is stored");

  const result = await service.completeConnect(USER_ID, { state: started.state, stateCookie: started.state, installationId: INSTALLATION_ID });
  assert.deepEqual(result, { ok: true, connected: true, accountLogin: "octo-team" });
  const installation = await store.getInstallation(USER_ID);
  assert.equal(installation.installationId, INSTALLATION_ID);
  assert.equal(Object.keys(installation).some(key => /token|secret|privateKey/i.test(key)), false);
  await assert.rejects(() => service.completeConnect(USER_ID, { state: started.state, stateCookie: started.state, installationId: INSTALLATION_ID }), error => error.code === "GITHUB_CONNECT_STATE_EXPIRED");
});

test("connector rate limits block further upstream calls and reset after the window", async () => {
  let clock = 1_700_000_000_000;
  const mock = successApiFetch();
  const { service } = serviceFixture({ fetchImpl: mock.fetchImpl, now: () => clock });
  for (let index = 0; index < 60; index++) assert.equal((await service.executeTool("github_read_file", { path: "README.md" }, { userId: USER_ID })).ok, true);
  const callsBeforeBlocked = mock.calls.length;
  await assert.rejects(() => service.executeTool("github_read_file", { path: "README.md" }, { userId: USER_ID }), error => error.status === 429 && error.code === "GITHUB_CONNECTOR_RATE_LIMIT");
  assert.equal(mock.calls.length, callsBeforeBlocked);
  clock += 60_001;
  assert.equal((await service.executeTool("github_read_file", { path: "README.md" }, { userId: USER_ID })).ok, true);
});

test("revoked and suspended installations are distinguished from ordinary permission errors", async () => {
  const revokedStore = new MemoryStore();
  const revokedFetch = async urlValue => {
    const url = new URL(urlValue);
    if (url.pathname === `/app/installations/${INSTALLATION_ID}`) return jsonResponse({ message: "gone" }, 404);
    return jsonResponse({ message: "not found" }, 404);
  };
  const revoked = serviceFixture({ store: revokedStore, fetchImpl: revokedFetch });
  const revokedStatus = await revoked.service.getStatus(USER_ID);
  assert.equal(revokedStatus.status, "revoked");
  assert.equal(revokedStatus.selectedRepository, null);
  assert.equal((await revokedStore.getInstallation(USER_ID)).selectedRepositoryId, null);

  const suspendedStore = new MemoryStore();
  const suspendedFetch = async urlValue => {
    const url = new URL(urlValue);
    if (url.pathname === `/app/installations/${INSTALLATION_ID}`) return jsonResponse({ id: Number(INSTALLATION_ID), account: { login: "octo-team", type: "Organization" }, suspended_at: "2026-12-01T00:00:00Z" });
    return jsonResponse({ message: "not found" }, 404);
  };
  const suspended = serviceFixture({ store: suspendedStore, fetchImpl: suspendedFetch });
  assert.equal((await suspended.service.getStatus(USER_ID)).status, "suspended");
  assert.equal((await suspendedStore.getInstallation(USER_ID)).status, "suspended");
});

test("signed installation webhooks promptly revoke installs and reject invalid signatures", async () => {
  const store = new MemoryStore();
  const service = createGitHubConnectorService({ store, env: APP_ENV, fetchImpl: successApiFetch().fetchImpl });
  const handlers = createGitHubHandlers({ serviceFactory: () => service, getUserImpl: async () => ({ id: USER_ID }) });
  const payload = JSON.stringify({ action: "deleted", installation: { id: Number(INSTALLATION_ID) } });
  const signature = signGitHubWebhookBody(payload, APP_ENV.GITHUB_APP_WEBHOOK_SECRET);
  assert.equal(verifyGitHubWebhookSignature(payload, signature, APP_ENV.GITHUB_APP_WEBHOOK_SECRET), true);
  assert.equal(verifyGitHubWebhookSignature(payload, signature, "wrong-secret"), false);
  const request = new Request("https://nishproductions.pages.dev/api/github/webhook", {
    method: "POST", headers: { "content-type": "application/json", "x-github-event": "installation", "x-hub-signature-256": signature }, body: payload,
  });
  assert.equal((await handlers.dispatch(request, APP_ENV, ["webhook"], "POST")).status, 202);
  assert.equal((await store.getInstallation(USER_ID)).status, "revoked");
  assert.equal((await store.getInstallation(USER_ID)).selectedRepositoryId, null);
});

test("Connect, callback, status, and repository selection are owner-bound and same-origin mutations are enforced", async () => {
  const store = new MemoryStore();
  store.installations.clear();
  const mock = successApiFetch();
  const service = createGitHubConnectorService({ store, env: APP_ENV, fetchImpl: mock.fetchImpl });
  const handlers = createGitHubHandlers({ serviceFactory: () => service, getUserImpl: async () => ({ id: USER_ID }) });

  const start = await handlers.dispatch(new Request("https://nishproductions.pages.dev/api/github/connect"), APP_ENV, ["connect"], "GET");
  assert.equal(start.status, 302);
  assert.match(start.headers.get("location"), /^https:\/\/github\.com\/apps\/nish-test-app\/installations\/new\?state=/);
  const cookieHeader = start.headers.get("set-cookie");
  assert.match(cookieHeader, /HttpOnly; Secure; SameSite=Lax/);
  const state = getCookieValue(cookieHeader, "nish_github_connect_state");
  assert.equal(new URL(start.headers.get("location")).searchParams.get("state"), state);

  const callbackUrl = new URL("https://nishproductions.pages.dev/api/github/callback");
  callbackUrl.searchParams.set("setup_action", "install");
  callbackUrl.searchParams.set("installation_id", INSTALLATION_ID);
  callbackUrl.searchParams.set("state", state);
  const callback = await handlers.dispatch(new Request(callbackUrl, { headers: { cookie: `nish_github_connect_state=${encodeURIComponent(state)}` } }), APP_ENV, ["callback"], "GET");
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get("location"), "/nishaichat?github=connected");
  assert.match(callback.headers.get("set-cookie"), /Max-Age=0/);
  const replay = await handlers.dispatch(new Request(callbackUrl, { headers: { cookie: `nish_github_connect_state=${encodeURIComponent(state)}` } }), APP_ENV, ["callback"], "GET");
  assert.equal(replay.status, 403);

  const status = await handlers.dispatch(new Request("https://nishproductions.pages.dev/api/github/status"), APP_ENV, ["status"], "GET");
  const statusBody = await status.json();
  assert.equal(status.status, 200);
  assert.equal(status.headers.get("cache-control"), "no-store, no-cache, must-revalidate");
  assert.equal(statusBody.connected, true);
  assert.equal(statusBody.status, "active");
  assert.equal(statusBody.repositories[0].fullName, "octo-team/project");

  const selectRequest = new Request("https://nishproductions.pages.dev/api/github/repository", {
    method: "POST", headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" }, body: JSON.stringify({ repositoryId: REPOSITORY_ID }),
  });
  const selected = await handlers.dispatch(selectRequest, APP_ENV, ["repository"], "POST");
  assert.equal(selected.status, 200);
  assert.equal((await selected.json()).selectedRepository.fullName, "octo-team/project");

  const crossOriginDisconnect = new Request("https://nishproductions.pages.dev/api/github/disconnect", {
    method: "POST", headers: { origin: "https://attacker.example", "content-type": "application/json" }, body: "{}",
  });
  assert.equal((await handlers.dispatch(crossOriginDisconnect, APP_ENV, ["disconnect"], "POST")).status, 403);
  assert.equal((await store.getInstallation(USER_ID)).status, "active");
});

test("GitHub tools are bounded, proposal-gated, and omit shell, merge, workflow, and visibility controls", () => {
  const names = [...GITHUB_CONNECTOR_TOOL_NAMES];
  assert.equal(names.length, GITHUB_CONNECTOR_TOOL_DEFINITIONS.length);
  assert.ok(names.includes("github_read_file"));
  assert.ok(names.includes("github_search_code"));
  assert.ok(names.includes("github_compare_refs"));
  assert.ok(names.includes("github_propose_create_folder"));
  assert.ok(names.includes("github_list_workflows"));
  assert.ok(names.includes("github_get_workflow_dispatch_options"));
  assert.ok(names.includes("github_list_workflow_runs"));
  assert.ok(names.includes("github_propose_workflow_dispatch"));
  for (const definition of GITHUB_CONNECTOR_TOOL_DEFINITIONS) {
    assert.equal(definition.function.parameters.additionalProperties, false);
    if (definition.function.name.startsWith("github_propose_")) assert.match(definition.function.description, /explicit(?: website)? approval/i);
  }
  assert.equal(names.some(name => /merge|visibility|shell|bash/i.test(name)), false);
});

test("repository selection rejects uninstalled repositories and each tool gets a fresh single-repository token", async () => {
  const store = new MemoryStore();
  const minted = [];
  const repoReadAuthorizations = [];
  const repositories = [
    { id: Number(REPOSITORY_ID), full_name: "octo-team/project", private: true, default_branch: "main" },
    { id: 654321, full_name: "other-org/sidecar", private: true, default_branch: "trunk" },
  ];
  const fetchImpl = async (urlValue, init = {}) => {
    const url = new URL(urlValue);
    const method = String(init.method || "GET").toUpperCase();
    const headers = new Headers(init.headers || {});
    if (url.pathname === `/app/installations/${INSTALLATION_ID}/access_tokens` && method === "POST") {
      const body = JSON.parse(init.body || "{}");
      const token = `ghs_refresh_${minted.length + 1}_${"x".repeat(40)}`;
      minted.push({ token, body });
      return jsonResponse({ token, expires_at: "2027-01-01T00:00:00Z" });
    }
    if (url.pathname === `/app/installations/${INSTALLATION_ID}`) return jsonResponse({ id: Number(INSTALLATION_ID), account: { login: "octo-team", type: "Organization" }, suspended_at: null });
    if (url.pathname === "/installation/repositories") return jsonResponse({ total_count: repositories.length, repositories });
    if (url.pathname === "/repos/other-org/sidecar/contents/README.md") {
      repoReadAuthorizations.push(headers.get("authorization"));
      const text = "Scoped repository read.";
      return jsonResponse({ type: "file", name: "README.md", path: "README.md", sha: "e".repeat(40), size: Buffer.byteLength(text), encoding: "base64", content: Buffer.from(text).toString("base64") });
    }
    return jsonResponse({ message: "not found" }, 404);
  };
  const { service } = serviceFixture({ store, fetchImpl });

  await assert.rejects(() => service.selectRepository(USER_ID, "999999"), error => error.code === "GITHUB_REPOSITORY_NOT_INSTALLED" && error.status === 403);
  assert.equal((await store.getInstallation(USER_ID)).selectedRepositoryId, REPOSITORY_ID);
  assert.deepEqual(await service.selectRepository(USER_ID, "654321"), {
    ok: true,
    selectedRepository: { id: "654321", fullName: "other-org/sidecar", defaultBranch: "trunk" },
  });

  const first = await service.executeTool("github_read_file", { path: "README.md" }, { userId: USER_ID });
  const second = await service.executeTool("github_read_file", { path: "README.md" }, { userId: USER_ID });
  assert.match(first.text, /Scoped repository read/);
  assert.match(second.text, /Scoped repository read/);
  assert.deepEqual(minted.map(entry => entry.body), [{}, {}, { repository_ids: [654321] }, { repository_ids: [654321] }]);
  assert.deepEqual(repoReadAuthorizations, [`Bearer ${minted[2].token}`, `Bearer ${minted[3].token}`]);
  assert.notEqual(repoReadAuthorizations[0], repoReadAuthorizations[1], "installation credentials are refreshed instead of reused from storage");
  assert.equal(Object.keys(await store.getInstallation(USER_ID)).some(key => /token|secret/i.test(key)), false);
  assert.doesNotMatch(JSON.stringify([first, second]), /ghs_refresh_/);
});

test("installation records, proposals, and disconnect are isolated to the authenticated Nish account", async () => {
  const OTHER_USER_ID = "a12a8de7-5f4f-4a48-9c5a-cc6d9a451bcc";
  const store = new MemoryStore();
  const mock = successApiFetch();
  const { service } = serviceFixture({ store, fetchImpl: mock.fetchImpl });

  const otherStatus = await service.getStatus(OTHER_USER_ID);
  assert.equal(otherStatus.connected, false);
  assert.equal(otherStatus.status, "disconnected");
  await assert.rejects(() => service.executeTool("github_read_file", { path: "README.md" }, { userId: OTHER_USER_ID }), error => error.code === "GITHUB_NOT_CONNECTED");
  assert.deepEqual(await service.listPendingApprovals(OTHER_USER_ID), { ok: true, proposals: [] });
  assert.equal(mock.calls.length, 0, "another account cannot cause upstream installation-token exchange");

  const proposal = await service.executeTool("github_propose_file_edit", { path: "src/app.js", content: "export const message = 'private';\n" }, { userId: USER_ID });
  await assert.rejects(() => service.decideProposal(OTHER_USER_ID, proposal.approvalId, "approve"), error => error.code === "GITHUB_APPROVAL_NOT_FOUND" && error.status === 404);
  assert.equal([...store.proposals.values()][0].status, "pending");
  assert.equal(mock.calls.some(call => call.method === "PUT"), false);

  assert.deepEqual(await service.disconnect(OTHER_USER_ID), { ok: true, connected: false });
  assert.equal((await store.getInstallation(USER_ID)).status, "active");
  assert.ok(await store.getProposal(USER_ID, proposal.approvalId));
});

test("proposal creation and approval stop safely when the selected repository changes", async () => {
  const saveRaceStore = new MemoryStore();
  const saveRaceFetch = successApiFetch();
  let changedBeforeSave = false;
  const fetchBeforeSave = async (urlValue, init = {}) => {
    const response = await saveRaceFetch.fetchImpl(urlValue, init);
    const url = new URL(urlValue);
    if (!changedBeforeSave && url.pathname === "/repos/octo-team/project/contents/src/app.js" && String(init.method || "GET").toUpperCase() === "GET") {
      changedBeforeSave = true;
      Object.assign(saveRaceStore.installations.get(USER_ID), { selectedRepositoryId: "654321", selectedRepositoryFullName: "other-org/sidecar" });
    }
    return response;
  };
  const saveRace = serviceFixture({ store: saveRaceStore, fetchImpl: fetchBeforeSave });
  await assert.rejects(() => saveRace.service.executeTool("github_propose_file_edit", { path: "src/app.js", content: "export const message = 'after';\n" }, { userId: USER_ID }), error => error.code === "GITHUB_REPOSITORY_CHANGED" && error.status === 409);
  assert.equal(saveRaceStore.proposals.size, 0);
  assert.equal(saveRaceFetch.calls.some(call => call.method === "PUT"), false);

  const approvalStore = new MemoryStore();
  const approvalMock = successApiFetch();
  const approvalService = serviceFixture({ store: approvalStore, fetchImpl: approvalMock.fetchImpl }).service;
  const proposal = await approvalService.executeTool("github_propose_file_edit", { path: "src/app.js", content: "export const message = 'after';\n" }, { userId: USER_ID });
  Object.assign(approvalStore.installations.get(USER_ID), { selectedRepositoryId: "654321", selectedRepositoryFullName: "other-org/sidecar" });
  await assert.rejects(() => approvalService.decideProposal(USER_ID, proposal.approvalId, "approve"), error => error.code === "GITHUB_REPOSITORY_CHANGED" && error.status === 409);
  assert.equal([...approvalStore.proposals.values()][0].status, "pending");
  assert.equal(approvalMock.calls.some(call => call.method === "PUT"), false);
});

test("GitHub write conflicts are safely mapped and never expose upstream error bodies", async () => {
  const store = new MemoryStore();
  const base = successApiFetch();
  const upstreamSecret = "private-github-error-body-fixture";
  const fetchImpl = async (urlValue, init = {}) => {
    const url = new URL(urlValue);
    if (url.pathname === "/repos/octo-team/project/contents/src/app.js" && String(init.method || "GET").toUpperCase() === "PUT") {
      return jsonResponse({ message: upstreamSecret }, 409);
    }
    return base.fetchImpl(urlValue, init);
  };
  const service = serviceFixture({ store, fetchImpl }).service;
  const proposal = await service.executeTool("github_propose_file_edit", { path: "src/app.js", content: "export const message = 'after';\n" }, { userId: USER_ID });
  const approval = await service.decideProposal(USER_ID, proposal.approvalId, "approve");
  assert.equal(approval.ok, false);
  assert.equal(approval.status, "failed");
  assert.equal(approval.code, "GITHUB_CONFLICT");
  assert.match(approval.error, /repository has changed/i);
  assert.doesNotMatch(JSON.stringify(approval), new RegExp(upstreamSecret));
  const stored = [...store.proposals.values()][0];
  assert.equal(stored.status, "failed");
  assert.deepEqual(stored.payload, {});
  assert.deepEqual(stored.preview, {});
  assert.equal(store.audit[0].outcome, "failed");
});

test("GitHub upstream errors map to stable safe client errors", async () => {
  const cases = [
    { status: 401, code: "GITHUB_INSTALLATION_REVOKED", publicStatus: 409 },
    { status: 403, code: "GITHUB_ACCESS_DENIED", publicStatus: 403 },
    { status: 403, remaining: "0", code: "GITHUB_API_RATE_LIMITED", publicStatus: 429 },
    { status: 404, code: "GITHUB_RESOURCE_NOT_FOUND", publicStatus: 404 },
    { status: 409, code: "GITHUB_CONFLICT", publicStatus: 409 },
    { status: 422, code: "GITHUB_VALIDATION_FAILED", publicStatus: 422 },
    { status: 429, code: "GITHUB_API_RATE_LIMITED", publicStatus: 429 },
    { status: 503, code: "GITHUB_UPSTREAM_UNAVAILABLE", publicStatus: 502 },
  ];
  for (const scenario of cases) {
    const store = new MemoryStore();
    const fetchImpl = async (urlValue, init = {}) => {
      const url = new URL(urlValue);
      const method = String(init.method || "GET").toUpperCase();
      if (url.pathname === `/app/installations/${INSTALLATION_ID}/access_tokens` && method === "POST") return jsonResponse({ token: INSTALLATION_TOKEN });
      if (url.pathname === "/repos/octo-team/project/contents/README.md") {
        const headers = scenario.remaining ? { "x-ratelimit-remaining": scenario.remaining } : {};
        return jsonResponse({ message: "private upstream failure detail" }, scenario.status, headers);
      }
      return jsonResponse({ message: "not found" }, 404);
    };
    const service = serviceFixture({ store, fetchImpl }).service;
    await assert.rejects(() => service.executeTool("github_read_file", { path: "README.md" }, { userId: USER_ID }), error => {
      assert.equal(error.code, scenario.code);
      assert.equal(error.status, scenario.publicStatus);
      assert.doesNotMatch(error.message, /private upstream failure detail/);
      return true;
    });
  }
});

test("GitHub App credential rejection maps to a safe configuration error without revoking the install", async () => {
  const store = new MemoryStore();
  const appSecretFixture = "private-app-auth-response-detail";
  const fetchImpl = async urlValue => {
    const url = new URL(urlValue);
    if (url.pathname === `/app/installations/${INSTALLATION_ID}/access_tokens`) return jsonResponse({ message: appSecretFixture }, 401);
    return jsonResponse({ message: "not found" }, 404);
  };
  const service = serviceFixture({ store, fetchImpl }).service;
  await assert.rejects(() => service.executeTool("github_read_file", { path: "README.md" }, { userId: USER_ID }), error => {
    assert.equal(error.code, "GITHUB_APP_AUTH_FAILED");
    assert.equal(error.status, 503);
    assert.doesNotMatch(error.message, new RegExp(appSecretFixture));
    return true;
  });
  assert.equal((await store.getInstallation(USER_ID)).status, "active");
  assert.equal((await store.getInstallation(USER_ID)).selectedRepositoryId, REPOSITORY_ID);
});

test("authenticated disconnect cancels the owner's pending previews and API status requires sign-in", async () => {
  const store = new MemoryStore();
  const mock = successApiFetch();
  const service = createGitHubConnectorService({ store, env: APP_ENV, fetchImpl: mock.fetchImpl });
  const proposal = await service.executeTool("github_propose_file_edit", { path: "src/app.js", content: "export const message = 'after';\n" }, { userId: USER_ID });
  const handlers = createGitHubHandlers({ serviceFactory: () => service, getUserImpl: async () => ({ id: USER_ID }) });
  const disconnectRequest = new Request("https://nishproductions.pages.dev/api/github/disconnect", {
    method: "POST", headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" }, body: "{}",
  });
  const disconnected = await handlers.dispatch(disconnectRequest, APP_ENV, ["disconnect"], "POST");
  assert.equal(disconnected.status, 200);
  assert.deepEqual(await disconnected.json(), { ok: true, connected: false });
  assert.equal(await store.getInstallation(USER_ID), null);
  assert.equal((await store.getProposal(USER_ID, proposal.approvalId)).status, "cancelled");
  assert.equal(mock.calls.some(call => call.method === "PUT"), false);

  const unauthenticatedHandlers = createGitHubHandlers({ serviceFactory: () => service, getUserImpl: async () => null });
  const status = await unauthenticatedHandlers.dispatch(new Request("https://nishproductions.pages.dev/api/github/status"), APP_ENV, ["status"], "GET");
  assert.equal(status.status, 401);
  assert.equal(status.headers.get("cache-control"), "no-store, no-cache, must-revalidate");
});

test("webhook lifecycle handles suspend, restore, repository removal, and invalid signed requests", async () => {
  const store = new MemoryStore();
  const mock = successApiFetch();
  const service = createGitHubConnectorService({ store, env: APP_ENV, fetchImpl: mock.fetchImpl });
  await service.handleWebhook({ event: "installation", payload: { action: "suspend", installation: { id: Number(INSTALLATION_ID) } } });
  assert.equal((await store.getInstallation(USER_ID)).status, "suspended");
  await service.handleWebhook({ event: "installation", payload: { action: "unsuspend", installation: { id: Number(INSTALLATION_ID) } } });
  assert.equal((await store.getInstallation(USER_ID)).status, "active");
  await service.handleWebhook({ event: "installation_repositories", payload: { action: "removed", installation: { id: Number(INSTALLATION_ID) }, repositories_removed: [{ id: Number(REPOSITORY_ID) }] } });
  assert.equal((await store.getInstallation(USER_ID)).selectedRepositoryId, null);
  assert.deepEqual(await service.handleWebhook({ event: "issues", payload: { action: "opened", installation: { id: Number(INSTALLATION_ID) } } }), { ok: true });

  let handled = false;
  const handlers = createGitHubHandlers({
    serviceFactory: () => ({ handleWebhook: async () => { handled = true; } }),
    getUserImpl: async () => ({ id: USER_ID }),
  });
  const invalid = new Request("https://nishproductions.pages.dev/api/github/webhook", {
    method: "POST", headers: { "content-type": "application/json", "x-github-event": "installation", "x-hub-signature-256": "sha256=00" },
    body: JSON.stringify({ action: "deleted", installation: { id: Number(INSTALLATION_ID) } }),
  });
  const response = await handlers.dispatch(invalid, APP_ENV, ["webhook"], "POST");
  assert.equal(response.status, 401);
  assert.equal(handled, false);
});
