import test from "node:test";
import assert from "node:assert/strict";
import { getPostgresPoolRegistry } from "../functions/_lib/postgres-pools.js";
import {
  ensureGoogleWorkspaceConnectorSchema,
  googleWorkspaceConnectorStore,
} from "../functions/_lib/google-workspace-connector-db.js";

const DATABASE_URL = "postgres://google-workspace-connector-regression.invalid/unit-tests";
const OWNER = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const OTHER_OWNER = "a12a8de7-5f4f-4a48-9c5a-cc6d9a451bcc";
const NOW = 1_800_000_000_000;
const ENV = { DATABASE_URL };
const ACCESS_ENVELOPE = {
  version: 1,
  iv: "1234567890abcdef",
  tag: "abcdefghij123456789012",
  ciphertext: "ZW5jcnlwdGVkLWdvb2dsZS1hY2Nlc3MtdG9rZW4",
};
const REFRESH_ENVELOPE = {
  ...ACCESS_ENVELOPE,
  ciphertext: "ZW5jcnlwdGVkLWdvb2dsZS1yZWZyZXNoLXRva2Vu",
};

function createPgFixture() {
  const calls = [];
  const connections = new Map();
  const states = new Map();
  const limits = new Map();
  const proposals = new Map();
  const policies = new Map();

  const respond = async (sqlValue, params = []) => {
    const sql = String(sqlValue);
    const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();
    calls.push({ sql, params });
    if (["begin", "commit", "rollback"].includes(normalized) || normalized.startsWith("create ") || normalized.startsWith("alter table")) return { rows: [], rowCount: 0 };

    if (normalized.startsWith("delete from nish_google.connect_states where expires_at <= now()")) {
      const owner = params[0];
      for (const [hash, row] of states) if (new Date(row.expires_at).getTime() <= Date.now()) states.delete(hash);
      const ownStates = [...states.entries()].filter(([, row]) => row.owner_user_id === owner)
        .sort((left, right) => new Date(right[1].created_at).getTime() - new Date(left[1].created_at).getTime());
      for (const [hash] of ownStates.slice(5)) states.delete(hash);
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("insert into nish_google.connect_states")) {
      const [stateHash, ownerUserId, expiresAt] = params;
      const row = { state_hash: stateHash, owner_user_id: ownerUserId, expires_at: expiresAt, created_at: new Date() };
      states.set(stateHash, row);
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("delete from nish_google.connect_states where state_hash in")) {
      const owner = params[0];
      const ownStates = [...states.entries()].filter(([, row]) => row.owner_user_id === owner)
        .sort((left, right) => new Date(right[1].created_at).getTime() - new Date(left[1].created_at).getTime());
      for (const [hash] of ownStates.slice(5)) states.delete(hash);
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("select owner_user_id,expires_at from nish_google.connect_states")) {
      const row = states.get(String(params[0]));
      const valid = row && new Date(row.expires_at).getTime() > new Date(params[1]).getTime();
      return { rows: valid ? [{ owner_user_id: row.owner_user_id, expires_at: row.expires_at }] : [], rowCount: valid ? 1 : 0 };
    }
    if (normalized.startsWith("delete from nish_google.connect_states where state_hash=$1 and owner_user_id=$2")) {
      const row = states.get(String(params[0]));
      if (!row || row.owner_user_id !== params[1] || new Date(row.expires_at).getTime() <= new Date(params[2]).getTime()) return { rows: [], rowCount: 0 };
      states.delete(String(params[0]));
      return { rows: [{ owner_user_id: params[1] }], rowCount: 1 };
    }
    if (normalized.startsWith("delete from nish_google.connect_states where owner_user_id=$1")) {
      for (const [hash, row] of states) if (row.owner_user_id === params[0]) states.delete(hash);
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("select * from nish_google.user_connections where owner_user_id=$1")
      || normalized.startsWith("select google_subject,granted_scopes from nish_google.user_connections where owner_user_id=$1")) {
      const row = connections.get(String(params[0]));
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("delete from nish_google.write_policies where owner_user_id=$1 and google_subject<>$2")) {
      let count = 0;
      for (const [key, row] of policies) if (row.owner_user_id === params[0] && row.google_subject !== params[1]) { policies.delete(key); count++; }
      return { rows: [], rowCount: count };
    }
    if (normalized.startsWith("delete from nish_google.write_policies where owner_user_id=$1 and google_subject=$2 and policy_scope<>$3")) {
      let count = 0;
      for (const [key, row] of policies) if (row.owner_user_id === params[0] && row.google_subject === params[1] && row.policy_scope !== params[2]) { policies.delete(key); count++; }
      return { rows: [], rowCount: count };
    }
    if (normalized.startsWith("delete from nish_google.write_policies where owner_user_id=$1 and google_subject=(select google_subject from nish_google.user_connections where owner_user_id=$1)")) {
      const connection = connections.get(String(params[0]));
      const row = connection && [...policies.values()].find(policy => policy.owner_user_id === params[0] && policy.google_subject === connection.google_subject && policy.policy_scope === params[1]);
      if (!row) return { rows: [], rowCount: 0 };
      policies.delete(`${row.owner_user_id}:${row.google_subject}:${row.policy_scope}`);
      return { rows: [{ policy_scope: row.policy_scope, created_at: row.created_at }], rowCount: 1 };
    }
    if (normalized.startsWith("delete from nish_google.write_policies where owner_user_id=$1")) {
      let count = 0;
      for (const [key, row] of policies) if (row.owner_user_id === params[0]) { policies.delete(key); count++; }
      return { rows: [], rowCount: count };
    }
    if (normalized.startsWith("select p.policy_scope,p.created_at from nish_google.write_policies p")) {
      const connection = connections.get(String(params[0]));
      const rows = [...policies.values()].filter(row => row.owner_user_id === params[0] && connection && row.google_subject === connection.google_subject);
      return { rows, rowCount: rows.length };
    }
    if (normalized.startsWith("select policy_scope,created_at from nish_google.write_policies")) {
      const owner = params[0];
      const subject = params[1];
      const rows = [...policies.values()].filter(row => row.owner_user_id === owner && row.google_subject === subject
        && (normalized.includes("policy_scope in") ? params.length > 2 && (row.policy_scope === params[2] || row.policy_scope === "all_create")
          : normalized.includes("policy_scope='all_create'") ? row.policy_scope === "all_create" : true))
        .sort((left, right) => (left.policy_scope === "all_create" ? -1 : 1) - (right.policy_scope === "all_create" ? -1 : 1));
      return { rows: rows.slice(0, 1), rowCount: Math.min(rows.length, 1) };
    }
    if (normalized.startsWith("insert into nish_google.write_policies")) {
      const [owner, subject, scope] = params;
      const key = `${owner}:${subject}:${scope}`;
      const row = { owner_user_id: owner, google_subject: subject, policy_scope: scope, created_at: new Date(NOW) };
      policies.set(key, row);
      return { rows: [{ policy_scope: row.policy_scope, created_at: row.created_at }], rowCount: 1 };
    }
    if (normalized.startsWith("insert into nish_google.user_connections")) {
      const previous = connections.get(String(params[0]));
      const row = {
        owner_user_id: params[0],
        google_subject: params[1],
        email: params[2],
        name: params[3],
        access_token_envelope: JSON.parse(params[4]),
        refresh_token_envelope: JSON.parse(params[5]),
        access_token_expires_at: params[6],
        granted_scopes: params[7],
        connected_at: previous?.connected_at || new Date(NOW),
        updated_at: new Date(NOW),
      };
      connections.set(String(params[0]), row);
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("update nish_google.user_connections set access_token_envelope=$3::jsonb")) {
      const row = connections.get(String(params[0]));
      if (!row || row.google_subject !== params[1]) return { rows: [], rowCount: 0 };
      row.access_token_envelope = JSON.parse(params[2]);
      if (params[3]) row.refresh_token_envelope = JSON.parse(params[3]);
      row.access_token_expires_at = params[4];
      row.updated_at = new Date(NOW);
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("select id from public.users_cloudphone where id=$1 for update")) return { rows: [{ id: params[0] }], rowCount: 1 };
    if (normalized.startsWith("delete from nish_google.user_connections where owner_user_id=$1 returning owner_user_id")) {
      const existed = connections.delete(String(params[0]));
      return { rows: existed ? [{ owner_user_id: params[0] }] : [], rowCount: existed ? 1 : 0 };
    }
    if (normalized.startsWith("update nish_google.write_proposals set status='expired'")) {
      const [ownerUserId, now] = params;
      let count = 0;
      for (const row of proposals.values()) {
        if (row.owner_user_id === ownerUserId && row.status === "pending" && new Date(row.expires_at).getTime() <= new Date(now).getTime()) {
          row.status = "expired"; row.payload_envelope = {}; count++;
        }
      }
      return { rows: [], rowCount: count };
    }
    if (normalized.startsWith("select count(*)::integer as pending_count from nish_google.write_proposals")) {
      const count = [...proposals.values()].filter(row => row.owner_user_id === params[0] && row.status === "pending").length;
      return { rows: [{ pending_count: count }], rowCount: 1 };
    }
    if (normalized.startsWith("insert into nish_google.write_proposals")) {
      const [id, ownerUserId, googleSubject, action, target, payloadEnvelope, preview, createdAt, expiresAt] = params;
      const row = { id, owner_user_id: ownerUserId, google_subject: googleSubject, action, target, payload_envelope: JSON.parse(payloadEnvelope), preview: JSON.parse(preview), status: "pending", result_summary: "", result_file: {}, created_at: createdAt, expires_at: expiresAt, decided_at: null };
      proposals.set(id, row);
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("select * from nish_google.write_proposals where owner_user_id=$1 and id=$2 for update")) {
      const row = proposals.get(String(params[1]));
      return { rows: row && row.owner_user_id === params[0] ? [row] : [], rowCount: row && row.owner_user_id === params[0] ? 1 : 0 };
    }
    if (normalized.startsWith("update nish_google.write_proposals set status='executing'")) {
      const [ownerUserId, proposalId, decidedAt] = params;
      const row = proposals.get(String(proposalId));
      if (!row || row.owner_user_id !== ownerUserId || row.status !== "pending") return { rows: [], rowCount: 0 };
      row.status = "executing"; row.decided_at = decidedAt;
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("update nish_google.write_proposals set status='cancelled'")) {
      const [ownerUserId, proposalId, decidedAt] = params;
      const row = proposals.get(String(proposalId));
      if (row && row.owner_user_id === ownerUserId && row.status === "pending") {
        row.status = "cancelled"; row.decided_at = decidedAt; row.payload_envelope = {}; row.result_summary = "Denied by the signed-in user; no Google file was created.";
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      if (params.length === 1) {
        let count = 0;
        for (const proposal of proposals.values()) if (proposal.owner_user_id === ownerUserId && proposal.status === "pending") { proposal.status = "cancelled"; proposal.payload_envelope = {}; count++; }
        return { rows: [], rowCount: count };
      }
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("update nish_google.write_proposals set status=$3,result_summary=$4,result_file=$5::jsonb")) {
      const [ownerUserId, proposalId, status, summary, resultFile, executedAt] = params;
      const row = proposals.get(String(proposalId));
      if (!row || row.owner_user_id !== ownerUserId || row.status !== "executing") return { rows: [], rowCount: 0 };
      row.status = status; row.result_summary = summary; row.result_file = JSON.parse(resultFile); row.payload_envelope = {}; row.executed_at = executedAt;
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (normalized.startsWith("select * from nish_google.write_proposals where owner_user_id=$1 and status='pending'")) {
      const [ownerUserId, now] = params;
      const rows = [...proposals.values()].filter(row => row.owner_user_id === ownerUserId && row.status === "pending" && new Date(row.expires_at).getTime() > new Date(now).getTime());
      return { rows, rowCount: rows.length };
    }
    if (normalized.startsWith("insert into nish_google.rate_limits")) {
      const [owner, bucket, proposedStart, windowMs] = params;
      const key = `${owner}:${bucket}`;
      const timestamp = new Date(proposedStart).getTime();
      let row = limits.get(key);
      if (!row || timestamp - row.window_started_at.getTime() >= Number(windowMs)) row = { window_started_at: new Date(timestamp), request_count: 0 };
      row.request_count++;
      limits.set(key, row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    throw new Error(`Unhandled SQL in Google connector database fixture: ${sql}`);
  };

  const pool = {
    query: respond,
    async connect() { return { query: respond, release() {} }; },
  };
  return { calls, connections, states, limits, proposals, policies, pool };
}

test("Google connector PostgreSQL schema stores encrypted per-user grants, hashed one-use states, and bounded rate counters", async () => {
  const fixture = createPgFixture();
  const registry = getPostgresPoolRegistry("google-workspace");
  const runs = globalThis.__nishGoogleWorkspaceConnectorSchemaRuns;
  registry.set(DATABASE_URL, fixture.pool);
  runs?.delete(DATABASE_URL);
  try {
    await ensureGoogleWorkspaceConnectorSchema(ENV);
    const ddlCalls = fixture.calls.filter(call => call.sql.trim().toLowerCase().startsWith("create "));
    assert.equal(ddlCalls.length, 10);
    const ddl = ddlCalls.map(call => call.sql).join("\n");
    const schemaSql = fixture.calls.map(call => call.sql).join("\n");
    assert.match(ddl, /CREATE SCHEMA IF NOT EXISTS nish_google/i);
    assert.match(ddl, /owner_user_id UUID PRIMARY KEY REFERENCES public\.users_cloudphone\(id\) ON DELETE CASCADE/i);
    assert.match(ddl, /access_token_envelope JSONB NOT NULL/i);
    assert.match(ddl, /refresh_token_envelope JSONB NOT NULL/i);
    assert.match(ddl, /access_token_expires_at TIMESTAMPTZ NOT NULL/i);
    assert.doesNotMatch(ddl, /access_token\s+TEXT|refresh_token\s+TEXT/i, "raw OAuth credentials must never be schema columns");
    assert.match(ddl, /state_hash TEXT PRIMARY KEY CHECK \(state_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/i);
    assert.match(ddl, /bucket TEXT NOT NULL CHECK \(bucket IN \('read','write','approval','status','oauth'\)\)/i);
    assert.ok(ddl.includes("nish_google.write_proposals"));
    assert.match(ddl, /action TEXT NOT NULL CHECK \(action IN \('docs_create','sheets_create','slides_create','gmail_draft','gmail_send'\)\)/i);
    assert.match(schemaSql, /ADD CONSTRAINT write_proposals_action_check CHECK \(action IN \('docs_create','sheets_create','slides_create','gmail_draft','gmail_send'\)\)/i);
    assert.match(ddl, /result_file JSONB NOT NULL DEFAULT '\{\}'::jsonb/i);
    assert.match(schemaSql, /ALTER TABLE nish_google\.write_proposals ADD COLUMN IF NOT EXISTS result_file JSONB NOT NULL DEFAULT '\{\}'::jsonb/i);
    assert.match(ddl, /CREATE TABLE IF NOT EXISTS nish_google\.write_policies/i);
    assert.match(ddl, /PRIMARY KEY \(owner_user_id,google_subject,policy_scope\)/i);
    assert.match(ddl, /policy_scope TEXT NOT NULL CHECK \(policy_scope IN \('all_create','docs_create','sheets_create','slides_create'\)\)/i);
    const createCallsBefore = ddlCalls.length;
    await ensureGoogleWorkspaceConnectorSchema(ENV);
    assert.equal(fixture.calls.filter(call => call.sql.trim().toLowerCase().startsWith("create ")).length, createCallsBefore, "schema DDL is cached per database URL after success");
    assert.deepEqual(fixture.calls.filter(call => ["begin", "commit"].includes(call.sql.trim().toLowerCase())).map(call => call.sql.trim().toUpperCase()), ["BEGIN", "COMMIT"]);
  } finally {
    registry.delete(DATABASE_URL);
    runs?.delete(DATABASE_URL);
  }
});

test("Google database store owner-binds and consumes OAuth states once, persists only validated envelopes, refreshes safely, and disconnects one account", async () => {
  const fixture = createPgFixture();
  const registry = getPostgresPoolRegistry("google-workspace");
  const runs = globalThis.__nishGoogleWorkspaceConnectorSchemaRuns;
  registry.set(DATABASE_URL, fixture.pool);
  runs?.delete(DATABASE_URL);
  const stateHash = "a".repeat(64);
  const otherStateHash = "b".repeat(64);
  try {
    await googleWorkspaceConnectorStore.saveConnectState(OWNER, stateHash, NOW + 600_000, ENV);
    await googleWorkspaceConnectorStore.saveConnectState(OTHER_OWNER, otherStateHash, NOW + 600_000, ENV);
    assert.equal((await googleWorkspaceConnectorStore.getConnectState(stateHash, ENV, NOW)).ownerUserId, OWNER);
    assert.equal((await googleWorkspaceConnectorStore.getConnectState(stateHash, ENV, NOW)).expiresAt.getTime(), NOW + 600_000);
    assert.equal(await googleWorkspaceConnectorStore.getConnectState(stateHash, ENV, NOW + 600_000), null, "expired states are not returned");
    assert.equal(await googleWorkspaceConnectorStore.consumeConnectState(stateHash, OTHER_OWNER, ENV, NOW), false);
    assert.equal(await googleWorkspaceConnectorStore.consumeConnectState(stateHash, OWNER, ENV, NOW), true);
    assert.equal(await googleWorkspaceConnectorStore.consumeConnectState(stateHash, OWNER, ENV, NOW), false, "a consumed state cannot be replayed");
    await assert.rejects(googleWorkspaceConnectorStore.saveConnectState(OWNER, "not-a-state-hash", NOW + 600_000, ENV), /SHA-256 hex/);

    const expiresAt = new Date(NOW + 3_600_000);
    const connection = await googleWorkspaceConnectorStore.saveConnection(OWNER, {
      googleSubject: "google-subject_123",
      email: "  account@example.test  ",
      name: " Workspace\n User ",
      accessTokenEnvelope: ACCESS_ENVELOPE,
      refreshTokenEnvelope: REFRESH_ENVELOPE,
      accessTokenExpiresAt: expiresAt,
      grantedScopes: [
        "https://www.googleapis.com/auth/documents.readonly",
        "https://www.googleapis.com/auth/drive.metadata.readonly",
        "https://www.googleapis.com/auth/drive.file",
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/gmail.compose",
        "https://www.googleapis.com/auth/gmail.send",
        "openid",
        "https://evil.example/auth/all",
        "https://www.googleapis.com/auth/documents.readonly",
      ],
    }, ENV);
    assert.equal(connection.ownerUserId, OWNER);
    assert.equal(connection.googleSubject, "google-subject_123");
    assert.equal(connection.email, "account@example.test");
    assert.equal(connection.name, "Workspace  User");
    assert.deepEqual(connection.accessTokenEnvelope, ACCESS_ENVELOPE);
    assert.deepEqual(connection.refreshTokenEnvelope, REFRESH_ENVELOPE);
    assert.equal(new Date(connection.accessTokenExpiresAt).getTime(), expiresAt.getTime());
    assert.deepEqual(connection.grantedScopes, ["https://www.googleapis.com/auth/documents.readonly", "https://www.googleapis.com/auth/drive.metadata.readonly", "https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose", "https://www.googleapis.com/auth/gmail.send"]);
    const savedRow = fixture.connections.get(OWNER);
    assert.equal(JSON.stringify(savedRow).includes("access_token"), true, "database fixture retains only envelope column labels and encrypted values");
    assert.equal(JSON.stringify(savedRow).includes("raw-google-token"), false);
    assert.equal(await googleWorkspaceConnectorStore.getConnection(OTHER_OWNER, ENV), null, "encrypted grants are looked up only by the signed-in owner ID");

    const renewedEnvelope = { ...ACCESS_ENVELOPE, ciphertext: "cmVuZXdlZC1lbmNyeXB0ZWQtZ29vZ2xlLXRva2Vu" };
    const renewed = await googleWorkspaceConnectorStore.updateAccessToken(OWNER, "google-subject_123", renewedEnvelope, null, new Date(NOW + 7_200_000), ENV);
    assert.deepEqual(renewed.accessTokenEnvelope, renewedEnvelope);
    assert.deepEqual(renewed.refreshTokenEnvelope, REFRESH_ENVELOPE, "a refresh without a replacement refresh token preserves the encrypted existing grant");
    assert.equal(new Date(renewed.accessTokenExpiresAt).getTime(), NOW + 7_200_000);
    assert.equal(await googleWorkspaceConnectorStore.updateAccessToken(OWNER, "different-subject", ACCESS_ENVELOPE, null, expiresAt, ENV), null,
      "a stale token refresh cannot overwrite a different Google account connection");
    await assert.rejects(googleWorkspaceConnectorStore.saveConnection(OWNER, {
      googleSubject: "google-subject_123", accessTokenEnvelope: { version: 1 }, refreshTokenEnvelope: REFRESH_ENVELOPE,
      accessTokenExpiresAt: expiresAt,
    }, ENV), /valid encrypted envelopes/);

    const rate1 = await googleWorkspaceConnectorStore.consumeRateLimit(OWNER, "read", 2, 60_000, NOW, ENV);
    const rate2 = await googleWorkspaceConnectorStore.consumeRateLimit(OWNER, "read", 2, 60_000, NOW + 1_000, ENV);
    const rate3 = await googleWorkspaceConnectorStore.consumeRateLimit(OWNER, "read", 2, 60_000, NOW + 2_000, ENV);
    assert.deepEqual([rate1.count, rate2.count, rate3.count], [1, 2, 3]);
    assert.deepEqual([rate1.allowed, rate2.allowed, rate3.allowed], [true, true, false]);
    assert.equal((await googleWorkspaceConnectorStore.consumeRateLimit(OWNER, "read", 2, 60_000, NOW + 60_000, ENV)).count, 1, "a rate-limit window starts over after the configured duration");
    assert.equal((await googleWorkspaceConnectorStore.consumeRateLimit(OTHER_OWNER, "read", 2, 60_000, NOW + 60_000, ENV)).count, 1, "rate counters are scoped to each account");

    const grantedScopes = fixture.connections.get(OWNER).granted_scopes;
    fixture.connections.get(OWNER).granted_scopes = grantedScopes.filter(scope => scope !== "https://www.googleapis.com/auth/drive.file");
    await assert.rejects(googleWorkspaceConnectorStore.saveWriteProposal({
      id: "77777777-7777-4777-8777-777777777777", ownerUserId: OWNER, googleSubject: "google-subject_123", action: "docs_create", target: "Google Doc",
      payloadEnvelope: ACCESS_ENVELOPE, preview: { kind: "Google Doc" }, createdAt: NOW, expiresAt: NOW + 600_000,
    }, ENV), error => error.code === "GOOGLE_WRITE_SCOPE_REQUIRED");
    assert.equal(fixture.proposals.has("77777777-7777-4777-8777-777777777777"), false, "the database store fails closed if the connection lost its write scope before proposal insertion");
    fixture.connections.get(OWNER).granted_scopes = grantedScopes;

    const docsPolicy = await googleWorkspaceConnectorStore.saveWritePolicy({
      ownerUserId: OWNER, googleSubject: "google-subject_123", policyScope: "docs_create",
    }, ENV);
    assert.equal(docsPolicy.policyScope, "docs_create");
    assert.equal((await googleWorkspaceConnectorStore.getWritePolicy(OWNER, "google-subject_123", "docs_create", ENV)).policyScope, "docs_create");
    assert.equal(await googleWorkspaceConnectorStore.getWritePolicy(OWNER, "google-subject_123", "slides_create", ENV), null, "a tool-specific rule does not match another create action");
    assert.equal(await googleWorkspaceConnectorStore.getWritePolicy(OTHER_OWNER, "google-subject_123", "docs_create", ENV), null, "another Nish owner cannot inherit a saved rule");
    assert.deepEqual((await googleWorkspaceConnectorStore.listWritePolicies(OWNER, ENV)).map(policy => policy.policyScope), ["docs_create"]);
    await assert.rejects(googleWorkspaceConnectorStore.saveWritePolicy({ ownerUserId: OWNER, googleSubject: "google-subject_123", policyScope: "drive_delete" }, ENV), /policy is invalid/);
    await assert.rejects(googleWorkspaceConnectorStore.saveWritePolicy({ ownerUserId: OTHER_OWNER, googleSubject: "google-subject_123", policyScope: "docs_create" }, ENV), error => error.code === "GOOGLE_ACCOUNT_CHANGED");

    const withoutCreateScope = grantedScopes.filter(scope => scope !== "https://www.googleapis.com/auth/drive.file");
    fixture.connections.get(OWNER).granted_scopes = withoutCreateScope;
    await assert.rejects(googleWorkspaceConnectorStore.saveWritePolicy({ ownerUserId: OWNER, googleSubject: "google-subject_123", policyScope: "all_create" }, ENV), error => error.code === "GOOGLE_WRITE_SCOPE_REQUIRED");
    fixture.connections.get(OWNER).granted_scopes = grantedScopes;

    const allPolicy = await googleWorkspaceConnectorStore.saveWritePolicy({
      ownerUserId: OWNER, googleSubject: "google-subject_123", policyScope: "all_create",
    }, ENV);
    assert.equal(allPolicy.policyScope, "all_create");
    assert.equal(fixture.policies.size, 1, "a global rule replaces narrower rules for the same owner and Google identity");
    assert.equal((await googleWorkspaceConnectorStore.getWritePolicy(OWNER, "google-subject_123", "slides_create", ENV)).policyScope, "all_create");
    assert.equal((await googleWorkspaceConnectorStore.saveWritePolicy({ ownerUserId: OWNER, googleSubject: "google-subject_123", policyScope: "docs_create" }, ENV)).policyScope, "all_create", "a narrower choice does not weaken an existing all-create rule");
    assert.equal((await googleWorkspaceConnectorStore.removeWritePolicy(OTHER_OWNER, "all_create", ENV)).removed, false, "another owner cannot revoke a saved rule");

    await googleWorkspaceConnectorStore.saveConnection(OWNER, { ...connection, googleSubject: "replacement-google-subject" }, ENV);
    assert.deepEqual(await googleWorkspaceConnectorStore.listWritePolicies(OWNER, ENV), [], "switching the connected Google identity removes the prior account's rules");
    assert.equal(await googleWorkspaceConnectorStore.getWritePolicy(OWNER, "replacement-google-subject", "docs_create", ENV), null, "rules do not transfer to a replacement Google identity");
    await googleWorkspaceConnectorStore.saveConnection(OWNER, connection, ENV);
    assert.equal(await googleWorkspaceConnectorStore.getWritePolicy(OWNER, "google-subject_123", "docs_create", ENV), null, "reconnecting an earlier identity does not restore cleared rules");

    const proposalId = "55555555-5555-4555-8555-555555555555";
    const pendingProposal = await googleWorkspaceConnectorStore.saveWriteProposal({
      id: proposalId,
      ownerUserId: OWNER,
      googleSubject: "google-subject_123",
      action: "docs_create",
      target: "Google Doc",
      payloadEnvelope: ACCESS_ENVELOPE,
      preview: { kind: "Google Doc", characterCount: 40 },
      createdAt: NOW,
      expiresAt: NOW + 600_000,
    }, ENV);
    assert.equal(pendingProposal.id, proposalId);
    assert.equal(pendingProposal.status, "pending");
    assert.deepEqual(pendingProposal.payloadEnvelope, ACCESS_ENVELOPE);
    assert.equal(JSON.stringify(fixture.proposals.get(proposalId)).includes("tree body plaintext"), false);
    assert.equal(JSON.stringify(fixture.proposals.get(proposalId)).includes("Trees guide"), false, "file titles are not persisted in plaintext proposal metadata");
    assert.equal((await googleWorkspaceConnectorStore.listPendingWriteProposals(OWNER, ENV, NOW)).length, 1);
    assert.deepEqual(await googleWorkspaceConnectorStore.claimWriteProposal(OTHER_OWNER, proposalId, NOW, ENV), { proposal: null, reason: "not_found" });
    const claimedProposal = await googleWorkspaceConnectorStore.claimWriteProposal(OWNER, proposalId, NOW, ENV);
    assert.equal(claimedProposal.reason, "claimed");
    assert.equal(claimedProposal.proposal.status, "executing");
    assert.equal((await googleWorkspaceConnectorStore.claimWriteProposal(OWNER, proposalId, NOW, ENV)).reason, "executing", "a Google write proposal can only be claimed once");
    const createdFile = { id: "created-doc-001", title: "Trees guide", kind: "Google Doc", url: "https://docs.google.com/document/d/created-doc-001/edit" };
    assert.equal(await googleWorkspaceConnectorStore.finalizeWriteProposal(OWNER, proposalId, "executed", "Created a Doc.", ENV, NOW + 1, createdFile), true);
    assert.equal(fixture.proposals.get(proposalId).payload_envelope.constructor, Object);
    assert.equal(fixture.proposals.get(proposalId).status, "executed");
    assert.deepEqual((await googleWorkspaceConnectorStore.claimWriteProposal(OWNER, proposalId, NOW + 2, ENV)).proposal.resultFile, createdFile, "an owner-scoped approval retry can recover the same validated Google file link");
    assert.equal((await googleWorkspaceConnectorStore.claimWriteProposal(OTHER_OWNER, proposalId, NOW + 2, ENV)).reason, "not_found", "approval results stay owner-scoped");

    const cancelledId = "66666666-6666-4666-8666-666666666666";
    await googleWorkspaceConnectorStore.saveWriteProposal({
      id: cancelledId,
      ownerUserId: OWNER,
      googleSubject: "google-subject_123",
      action: "sheets_create",
      target: "Google Sheet",
      payloadEnvelope: REFRESH_ENVELOPE,
      preview: { kind: "Google Sheet", rowCount: 1, columnCount: 1 },
      createdAt: NOW,
      expiresAt: NOW + 600_000,
    }, ENV);
    assert.equal(await googleWorkspaceConnectorStore.cancelWriteProposal(OTHER_OWNER, cancelledId, ENV, NOW), false);
    assert.equal(await googleWorkspaceConnectorStore.cancelWriteProposal(OWNER, cancelledId, ENV, NOW), true);
    assert.equal(fixture.proposals.get(cancelledId).status, "cancelled");
    assert.deepEqual(fixture.proposals.get(cancelledId).payload_envelope, {});

    const gmailDraftId = "77777777-7777-4777-8777-777777777777";
    const gmailDraft = await googleWorkspaceConnectorStore.saveWriteProposal({
      id: gmailDraftId, ownerUserId: OWNER, googleSubject: "google-subject_123", action: "gmail_draft",
      target: "Gmail draft creation", payloadEnvelope: ACCESS_ENVELOPE, preview: { summary: "One-time approval required." },
      createdAt: NOW, expiresAt: NOW + 600_000,
    }, ENV);
    assert.equal(gmailDraft.action, "gmail_draft");
    assert.equal(gmailDraft.status, "pending");
    assert.equal(JSON.stringify(fixture.proposals.get(gmailDraftId)).includes("recipient@example.test"), false);
    assert.equal(await googleWorkspaceConnectorStore.cancelWriteProposal(OWNER, gmailDraftId, ENV, NOW), true);
    assert.equal(fixture.proposals.get(gmailDraftId).status, "cancelled");
    const withoutSendScope = grantedScopes.filter(scope => scope !== "https://www.googleapis.com/auth/gmail.send");
    fixture.connections.get(OWNER).granted_scopes = withoutSendScope;
    await assert.rejects(googleWorkspaceConnectorStore.saveWriteProposal({
      id: "88888888-8888-4888-8888-888888888888", ownerUserId: OWNER, googleSubject: "google-subject_123", action: "gmail_send",
      target: "Gmail message send", payloadEnvelope: ACCESS_ENVELOPE, preview: { summary: "One-time approval required." },
      createdAt: NOW, expiresAt: NOW + 600_000,
    }, ENV), error => error.code === "GOOGLE_GMAIL_SCOPE_REQUIRED");
    assert.equal(fixture.proposals.has("88888888-8888-4888-8888-888888888888"), false);
    fixture.connections.get(OWNER).granted_scopes = grantedScopes;
    const gmailSendId = "99999999-9999-4999-8999-999999999999";
    const gmailSend = await googleWorkspaceConnectorStore.saveWriteProposal({
      id: gmailSendId, ownerUserId: OWNER, googleSubject: "google-subject_123", action: "gmail_send",
      target: "Gmail message send", payloadEnvelope: REFRESH_ENVELOPE, preview: { summary: "One-time approval required." },
      createdAt: NOW, expiresAt: NOW + 600_000,
    }, ENV);
    assert.equal(gmailSend.action, "gmail_send");
    const gmailClaim = await googleWorkspaceConnectorStore.claimWriteProposal(OWNER, gmailSendId, NOW, ENV);
    assert.equal(gmailClaim.reason, "claimed");
    assert.equal(await googleWorkspaceConnectorStore.finalizeWriteProposal(OWNER, gmailSendId, "executed", "Gmail confirmed sending one message.", ENV, NOW + 1), true);
    const gmailRetry = await googleWorkspaceConnectorStore.claimWriteProposal(OWNER, gmailSendId, NOW + 2, ENV);
    assert.equal(gmailRetry.reason, "executed", "Gmail approval retries return the saved result without another send");
    assert.equal(gmailRetry.proposal.resultSummary, "Gmail confirmed sending one message.");
    await assert.rejects(googleWorkspaceConnectorStore.saveWriteProposal({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ownerUserId: OWNER, googleSubject: "google-subject_123", action: "gmail_auto",
      target: "Gmail automatic send", payloadEnvelope: ACCESS_ENVELOPE, preview: {}, createdAt: NOW, expiresAt: NOW + 600_000,
    }, ENV), /Google write proposal is invalid/);

    for (let index = 0; index < 10; index++) {
      const id = `00000000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`;
      await googleWorkspaceConnectorStore.saveWriteProposal({
        id, ownerUserId: OWNER, googleSubject: "google-subject_123", action: "docs_create", target: "Google Doc",
        payloadEnvelope: ACCESS_ENVELOPE, preview: { kind: "Google Doc", characterCount: 1 }, createdAt: NOW, expiresAt: NOW + 600_000,
      }, ENV);
    }
    await assert.rejects(googleWorkspaceConnectorStore.saveWriteProposal({
      id: "00000000-0000-4000-8000-000000000999", ownerUserId: OWNER, googleSubject: "google-subject_123", action: "docs_create", target: "Google Doc",
      payloadEnvelope: ACCESS_ENVELOPE, preview: { kind: "Google Doc", characterCount: 1 }, createdAt: NOW, expiresAt: NOW + 600_000,
    }, ENV), error => error.code === "GOOGLE_APPROVAL_QUEUE_FULL");
    assert.ok(fixture.calls.some(call => call.sql.includes("SELECT id FROM public.users_cloudphone WHERE id=$1 FOR UPDATE")), "proposal creation serializes queue-cap checks per signed-in owner");
    assert.ok(fixture.calls.some(call => call.sql.includes("SELECT google_subject,granted_scopes FROM nish_google.user_connections WHERE owner_user_id=$1 FOR UPDATE")), "proposal creation rechecks the connected Google identity and scope under lock");

    await googleWorkspaceConnectorStore.saveWritePolicy({ ownerUserId: OWNER, googleSubject: "google-subject_123", policyScope: "all_create" }, ENV);
    await googleWorkspaceConnectorStore.saveConnectState(OWNER, "c".repeat(64), NOW + 600_000, ENV);
    const disconnected = await googleWorkspaceConnectorStore.disconnect(OWNER, ENV);
    assert.equal(disconnected, true);
    assert.equal(await googleWorkspaceConnectorStore.getConnection(OWNER, ENV), null);
    assert.equal(await googleWorkspaceConnectorStore.getConnection(OTHER_OWNER, ENV), null);
    assert.equal(fixture.policies.size, 0, "disconnect removes saved Google automatic-approval rules");
    assert.equal(fixture.connections.has(OTHER_OWNER), false);
    assert.equal(fixture.states.has("c".repeat(64)), false, "disconnect deletes the owner's pending OAuth state");
    assert.equal(fixture.states.has(otherStateHash), true, "disconnect does not delete another user's OAuth state");
    const queuedProposals = [...fixture.proposals.values()].filter(row => row.id.startsWith("00000000-0000-4000-8000-0000000001"));
    assert.equal(queuedProposals.length, 10);
    assert.ok(queuedProposals.every(row => row.status === "cancelled" && Object.keys(row.payload_envelope).length === 0), "disconnect cancels and clears the owner's pending create payloads");
    assert.ok(fixture.calls.some(call => /SELECT id FROM public\.users_cloudphone WHERE id=\$1 FOR UPDATE/i.test(call.sql)));
    const transactionCommands = fixture.calls.filter(call => ["begin", "commit"].includes(call.sql.trim().toLowerCase())).map(call => call.sql.trim().toUpperCase());
    assert.ok(transactionCommands.includes("BEGIN"));
    assert.ok(transactionCommands.includes("COMMIT"));
  } finally {
    registry.delete(DATABASE_URL);
    runs?.delete(DATABASE_URL);
  }
});
