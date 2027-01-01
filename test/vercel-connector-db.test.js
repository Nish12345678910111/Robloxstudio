import test from "node:test";
import assert from "node:assert/strict";
import { getPostgresPoolRegistry } from "../functions/_lib/postgres-pools.js";
import { vercelConnectorStore } from "../functions/_lib/vercel-connector-db.js";

const DATABASE_URL = "postgres://vercel-connector-regression.invalid/unit-tests";
const PROJECT_DELETE_DATABASE_URL = "postgres://vercel-connector-regression.invalid/project-delete-unit-tests";
const OWNER = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const OTHER_OWNER = "a12a8de7-5f4f-4a48-9c5a-cc6d9a451bcc";
const PROPOSAL_ID = "f135bc1e-ec7c-4e24-8bbf-593254280e96";
const TEAM_ID = "team_abcdef123456";
const PROJECT_ID = "prj_0123456789abcdef";

function createPgFixture() {
  const calls = [];
  const proposals = new Map();
  const policies = new Map();
  const connections = new Map();
  const connectStates = new Map();
  const audits = [];
  const respond = async (sqlValue, params = []) => {
    const sql = String(sqlValue);
    calls.push({ sql, params });
    const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();
    if (normalized === "begin" || normalized === "commit" || normalized === "rollback" || normalized.startsWith("create ") || normalized.startsWith("alter ")) return { rows: [], rowCount: 0 };
    if (normalized.startsWith("insert into nish_vercel.connect_states")) {
      const [stateHash, ownerUserId, expiresAt] = params;
      const row = { state_hash: stateHash, owner_user_id: ownerUserId, expires_at: expiresAt };
      connectStates.set(stateHash, row);
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("select owner_user_id,expires_at from nish_vercel.connect_states")) {
      const row = connectStates.get(String(params[0]));
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("delete from nish_vercel.connect_states where state_hash=$1 and owner_user_id=$2")) {
      const row = connectStates.get(String(params[0]));
      if (!row || row.owner_user_id !== params[1]) return { rows: [], rowCount: 0 };
      connectStates.delete(String(params[0]));
      return { rows: [{ owner_user_id: params[1] }], rowCount: 1 };
    }
    if (normalized.startsWith("delete from nish_vercel.connect_states where owner_user_id=$1")) {
      for (const [hash, row] of connectStates) if (row.owner_user_id === params[0]) connectStates.delete(hash);
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("insert into nish_vercel.user_connections")) {
      const row = {
        owner_user_id: params[0], access_token_envelope: JSON.parse(params[1]), installation_id: params[2], access_token_expires_at: params[3],
        vercel_user_id: params[4], username: params[5], name: params[6], connected_at: new Date(), updated_at: new Date(),
      };
      connections.set(params[0], row);
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("update nish_vercel.user_connections set access_token_envelope=$4::jsonb")) {
      const row = connections.get(String(params[0]));
      if (!row || row.installation_id !== params[1] || row.vercel_user_id !== params[2]) return { rows: [], rowCount: 0 };
      row.access_token_envelope = JSON.parse(params[3]);
      row.access_token_expires_at = params[4];
      row.updated_at = new Date();
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("select vercel_user_id from nish_vercel.user_connections where owner_user_id=$1 for update")) {
      const row = connections.get(String(params[0]));
      return { rows: row ? [{ vercel_user_id: row.vercel_user_id }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("select * from nish_vercel.user_connections where owner_user_id=$1")) {
      const row = connections.get(String(params[0]));
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("select owner_user_id from nish_vercel.user_connections where owner_user_id=$1 for update")) {
      const row = connections.get(String(params[0]));
      return { rows: row ? [{ owner_user_id: params[0] }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("select owner_user_id from nish_vercel.user_connections where installation_id=$1 order by owner_user_id")) {
      const rows = [...connections.values()].filter(row => row.installation_id === params[0]).map(row => ({ owner_user_id: row.owner_user_id }));
      return { rows, rowCount: rows.length };
    }
    if (normalized.startsWith("select id from public.users_cloudphone where id=$1 for update")) return { rows: [{ id: params[0] }], rowCount: 1 };
    if (normalized.startsWith("select installation_id from nish_vercel.user_connections where owner_user_id=$1 for update")) {
      const row = connections.get(String(params[0]));
      return { rows: row ? [{ installation_id: row.installation_id }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("delete from nish_vercel.user_connections where owner_user_id=$1 and installation_id=$2 returning owner_user_id")) {
      const row = connections.get(String(params[0]));
      if (!row || row.installation_id !== params[1]) return { rows: [], rowCount: 0 };
      connections.delete(String(params[0]));
      return { rows: [{ owner_user_id: params[0] }], rowCount: 1 };
    }
    if (normalized.startsWith("delete from nish_vercel.user_connections where owner_user_id=$1")) {
      const existed = connections.delete(String(params[0]));
      return { rows: existed ? [{ owner_user_id: params[0] }] : [], rowCount: existed ? 1 : 0 };
    }
    if (normalized.startsWith("delete from nish_vercel.write_policies where owner_user_id=$1") && !normalized.includes("and id=$2")) {
      for (const [id, row] of policies) if (row.owner_user_id === params[0]) policies.delete(id);
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("update nish_vercel.write_proposals set status='cancelled'")) {
      const reason = normalized.includes("vercel account changed") ? "Vercel account changed; no Vercel change was made." : normalized.includes("vercel integration was removed") ? "Vercel integration was removed; no Vercel change was made." : "Vercel account disconnected; no Vercel change was made.";
      for (const row of proposals.values()) if (row.owner_user_id === params[0] && row.status === "pending") Object.assign(row, {
        status: "cancelled", decision: "deny", decided_at: params[1], result_summary: reason, payload: {}, preview: {},
      });
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("update nish_vercel.write_proposals set status='expired'")) return { rows: [], rowCount: 0 };
    if (normalized.startsWith("select count(*)::integer as pending_count")) return { rows: [{ pending_count: 0 }] };
    if (normalized.startsWith("insert into nish_vercel.write_proposals")) {
      const row = {
        id: params[0], owner_user_id: params[1], team_id: params[2], project_id: params[3], project_name: params[4],
        action: params[5], target: params[6], payload: JSON.parse(params[7]), preview: JSON.parse(params[8]),
        status: "pending", decision: "", result_summary: "", created_at: params[9], expires_at: params[10], decided_at: null, executed_at: null,
      };
      proposals.set(row.id, row);
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("select * from nish_vercel.write_proposals where owner_user_id=$1 and id=$2 for update") || normalized.startsWith("select * from nish_vercel.write_proposals where owner_user_id=$1 and id=$2 limit 1")) {
      const row = proposals.get(String(params[1]));
      return { rows: row && row.owner_user_id === params[0] ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("insert into nish_vercel.write_policies")) {
      const [id, ownerUserId, teamId, projectId, action, target, createdAt] = params;
      const policy = { id, owner_user_id: ownerUserId, team_id: teamId, project_id: projectId, action, target, created_at: createdAt, updated_at: createdAt };
      policies.set(id, policy);
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith("update nish_vercel.write_proposals set status='executing'")) {
      const row = proposals.get(String(params[1]));
      if (row?.owner_user_id === params[0] && row.status === "pending") Object.assign(row, { status: "executing", decision: params[2], decided_at: params[3] });
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("insert into nish_vercel.approval_audit")) {
      audits.push({ params });
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith("select id,team_id,project_id,action,target,created_at,updated_at from nish_vercel.write_policies where owner_user_id=$1 and team_id=$2")) {
      const policy = [...policies.values()].find(item => item.owner_user_id === params[0] && item.team_id === params[1] && item.project_id === params[2] && item.action === params[3] && item.target === params[4]);
      return { rows: policy ? [policy] : [], rowCount: policy ? 1 : 0 };
    }
    if (normalized.startsWith("select id,team_id,project_id,action,target,created_at,updated_at from nish_vercel.write_policies where owner_user_id=$1")) {
      return { rows: [...policies.values()].filter(item => item.owner_user_id === params[0]), rowCount: policies.size };
    }
    if (normalized.startsWith("delete from nish_vercel.write_policies where owner_user_id=$1 and id=$2 returning id")) {
      const policy = policies.get(String(params[1]));
      if (!policy || policy.owner_user_id !== params[0]) return { rows: [], rowCount: 0 };
      policies.delete(policy.id);
      return { rows: [{ id: policy.id }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  const pool = { query: respond, async connect() { return { query: respond, release() {} }; } };
  return { calls, proposals, policies, connections, connectStates, audits, pool };
}

test("Vercel OAuth states are one-use and owner-bound; encrypted grants and disconnect cleanup are account-scoped", async () => {
  const fixture = createPgFixture();
  const registry = getPostgresPoolRegistry("vercel");
  registry.set(DATABASE_URL, fixture.pool);
  const env = { DATABASE_URL };
  const now = 1_798_689_167_009;
  const stateHash = "a".repeat(64);
  const otherStateHash = "b".repeat(64);
  const envelope = { version: 1, iv: "1234567890abcdef", tag: "abcdefghij123456789012", ciphertext: "U29tZVZlcmNlbFRva2Vu" };
  try {
    await vercelConnectorStore.saveConnectState(OWNER, stateHash, now + 600_000, env);
    await vercelConnectorStore.saveConnectState(OTHER_OWNER, otherStateHash, now + 600_000, env);
    assert.equal((await vercelConnectorStore.getConnectState(stateHash, env, now)).ownerUserId, OWNER);
    assert.equal(await vercelConnectorStore.consumeConnectState(stateHash, OTHER_OWNER, env, now), false);
    assert.equal(await vercelConnectorStore.consumeConnectState(stateHash, OWNER, env, now), true);
    assert.equal(await vercelConnectorStore.getConnectState(stateHash, env, now), null, "a consumed state cannot be replayed");

    const expiresAt = new Date(now + 3_600_000);
    const saved = await vercelConnectorStore.saveConnection(OWNER, {
      accessTokenEnvelope: envelope, installationId: "icfg_install_123", accessTokenExpiresAt: expiresAt,
      vercelUserId: "usr_123", username: "nish-admin", name: "Nish Admin",
    }, env);
    assert.equal(saved.ownerUserId, OWNER);
    assert.deepEqual(saved.accessTokenEnvelope, envelope);
    assert.equal(saved.installationId, "icfg_install_123");
    assert.equal(new Date(saved.accessTokenExpiresAt).getTime(), expiresAt.getTime());
    assert.equal(await vercelConnectorStore.getConnection(OTHER_OWNER, env), null, "a user cannot read another account's encrypted grant");
    const refreshedEnvelope = { ...envelope, ciphertext: "UmVmcmVzaGVkVmVyY2VsVG9rZW4" };
    const refreshed = await vercelConnectorStore.updateAccessToken(OWNER, "icfg_install_123", "usr_123", refreshedEnvelope, new Date(now + 7_200_000), env);
    assert.deepEqual(refreshed.accessTokenEnvelope, refreshedEnvelope);
    assert.equal(new Date(refreshed.accessTokenExpiresAt).getTime(), now + 7_200_000);
    assert.equal(await vercelConnectorStore.updateAccessToken(OWNER, "icfg_other_456", "usr_123", envelope, expiresAt, env), null,
      "renewal cannot overwrite a grant after its installation identity changes");

    const proposal = await vercelConnectorStore.saveProposal({
      id: PROPOSAL_ID, ownerUserId: OWNER, teamId: TEAM_ID, projectId: PROJECT_ID, projectName: "my-app",
      action: "domain_add", target: "my-app: app.example.test", payload: { domain: "app.example.test" }, preview: { domain: "app.example.test" },
      createdAt: now, expiresAt: now + 900_000,
    }, env);
    fixture.policies.set("owner-policy", { id: "owner-policy", owner_user_id: OWNER });
    fixture.policies.set("other-policy", { id: "other-policy", owner_user_id: OTHER_OWNER });
    const disconnected = await vercelConnectorStore.disconnect(OWNER, env, now + 1_000);
    assert.equal(disconnected, true, JSON.stringify(fixture.calls.filter(call => /user_connections|write_proposals SET status='cancelled'/i.test(call.sql)).map(call => ({ sql: call.sql, params: call.params }))));
    assert.equal(await vercelConnectorStore.getConnection(OWNER, env), null);
    assert.equal((await vercelConnectorStore.getProposal(OWNER, proposal.id, env)).status, "cancelled");
    assert.equal(fixture.policies.has("owner-policy"), false);
    assert.equal(fixture.policies.has("other-policy"), true, "disconnect leaves other site users' approval rules untouched");
    assert.equal(fixture.connectStates.has(otherStateHash), true, "disconnect leaves other users' OAuth states untouched");
    assert.ok(fixture.calls.some(call => call.sql.trim() === "BEGIN"));
    assert.ok(fixture.calls.some(call => call.sql.trim() === "COMMIT"));
  } finally { registry.delete(DATABASE_URL); }
});

test("Vercel configuration-removal webhooks disconnect only matching installations and clear their pending data", async () => {
  const fixture = createPgFixture();
  const registry = getPostgresPoolRegistry("vercel");
  registry.set(DATABASE_URL, fixture.pool);
  const env = { DATABASE_URL };
  const now = 1_798_689_167_009;
  fixture.connections.set(OWNER, { owner_user_id: OWNER, installation_id: "icfg_removed_123" });
  fixture.connections.set(OTHER_OWNER, { owner_user_id: OTHER_OWNER, installation_id: "icfg_kept_456" });
  fixture.proposals.set(PROPOSAL_ID, { id: PROPOSAL_ID, owner_user_id: OWNER, status: "pending", payload: { encryptedValue: "secret" }, preview: { safe: true } });
  fixture.proposals.set("b135bc1e-ec7c-4e24-8bbf-593254280e96", { id: "b135bc1e-ec7c-4e24-8bbf-593254280e96", owner_user_id: OTHER_OWNER, status: "pending", payload: { safe: true }, preview: { safe: true } });
  fixture.policies.set("owner-policy", { id: "owner-policy", owner_user_id: OWNER });
  fixture.policies.set("other-policy", { id: "other-policy", owner_user_id: OTHER_OWNER });
  fixture.connectStates.set("a".repeat(64), { state_hash: "a".repeat(64), owner_user_id: OWNER });
  fixture.connectStates.set("b".repeat(64), { state_hash: "b".repeat(64), owner_user_id: OTHER_OWNER });
  try {
    assert.equal(await vercelConnectorStore.disconnectInstallation("icfg_removed_123", env, now), 1);
    assert.equal(fixture.connections.has(OWNER), false);
    assert.equal(fixture.connections.get(OTHER_OWNER).installation_id, "icfg_kept_456");
    assert.equal(fixture.proposals.get(PROPOSAL_ID).status, "cancelled");
    assert.deepEqual(fixture.proposals.get(PROPOSAL_ID).payload, {});
    assert.equal(fixture.proposals.get("b135bc1e-ec7c-4e24-8bbf-593254280e96").status, "pending");
    assert.equal(fixture.policies.has("owner-policy"), false);
    assert.equal(fixture.policies.has("other-policy"), true);
    assert.equal(fixture.connectStates.has("a".repeat(64)), false);
    assert.equal(fixture.connectStates.has("b".repeat(64)), true);
    assert.ok(fixture.calls.some(call => call.sql.trim() === "BEGIN"));
    assert.ok(fixture.calls.some(call => call.sql.trim() === "COMMIT"));
  } finally { registry.delete(DATABASE_URL); }
});

test("first OAuth connection or reconnecting a different Vercel identity clears stale approvals and rules atomically", async () => {
  const fixture = createPgFixture();
  const registry = getPostgresPoolRegistry("vercel");
  registry.set(DATABASE_URL, fixture.pool);
  const env = { DATABASE_URL };
  const envelope = { version: 1, iv: "1234567890abcdef", tag: "abcdefghij123456789012", ciphertext: "U29tZVZlcmNlbFRva2Vu" };
  try {
    fixture.proposals.set(PROPOSAL_ID, { id: PROPOSAL_ID, owner_user_id: OWNER, status: "pending", payload: { safe: true }, preview: { safe: true } });
    fixture.policies.set("legacy-policy", { id: "legacy-policy", owner_user_id: OWNER });
    await vercelConnectorStore.saveConnection(OWNER, { accessTokenEnvelope: envelope, installationId: "icfg_old_123", accessTokenExpiresAt: null, vercelUserId: "usr_123", username: "old-user", name: "Old User" }, env);
    assert.equal(fixture.proposals.get(PROPOSAL_ID).status, "cancelled", "legacy shared-token previews are invalidated on first OAuth connect");
    assert.equal(fixture.policies.has("legacy-policy"), false, "legacy shared-token rules do not carry over");
    fixture.proposals.set(PROPOSAL_ID, { id: PROPOSAL_ID, owner_user_id: OWNER, status: "pending", payload: { safe: true }, preview: { safe: true } });
    fixture.policies.set("owner-policy", { id: "owner-policy", owner_user_id: OWNER });
    fixture.policies.set("other-policy", { id: "other-policy", owner_user_id: OTHER_OWNER });

    const updated = await vercelConnectorStore.saveConnection(OWNER, {
      accessTokenEnvelope: { ...envelope, ciphertext: "T3RoZXJWZXJjZWxUb2tlbg" }, installationId: "icfg_new_456", accessTokenExpiresAt: null,
      vercelUserId: "usr_456", username: "new-user", name: "New User",
    }, env);
    assert.equal(updated.vercelUserId, "usr_456");
    assert.equal(updated.installationId, "icfg_new_456");
    assert.equal(fixture.proposals.get(PROPOSAL_ID).status, "cancelled");
    assert.deepEqual(fixture.proposals.get(PROPOSAL_ID).payload, {});
    assert.equal(fixture.policies.has("owner-policy"), false);
    assert.equal(fixture.policies.has("other-policy"), true);
    assert.ok(fixture.calls.some(call => call.sql.trim() === "BEGIN"));
    assert.ok(fixture.calls.some(call => call.sql.trim() === "COMMIT"));
  } finally { registry.delete(DATABASE_URL); }
});

test("Vercel project-deletion proposals persist under the updated schema but can only be claimed once individually", async () => {
  const fixture = createPgFixture();
  const registry = getPostgresPoolRegistry("vercel");
  registry.set(PROJECT_DELETE_DATABASE_URL, fixture.pool);
  const env = { DATABASE_URL: PROJECT_DELETE_DATABASE_URL };
  const now = 1_798_689_167_009;
  const target = "3d-game-project (prj_TMfGas6NiYbChfocQbZHpqyc6EuW)";
  try {
    const proposal = await vercelConnectorStore.saveProposal({
      id: PROPOSAL_ID, ownerUserId: OWNER, teamId: TEAM_ID,
      projectId: "prj_TMfGas6NiYbChfocQbZHpqyc6EuW", projectName: "3d-game-project",
      action: "project_delete", target,
      payload: { projectId: "prj_TMfGas6NiYbChfocQbZHpqyc6EuW", projectName: "3d-game-project" },
      preview: { project: "3d-game-project", projectId: "prj_TMfGas6NiYbChfocQbZHpqyc6EuW", teamName: "Workspace" },
      createdAt: now, expiresAt: now + 900_000,
    }, env);
    assert.equal(proposal.action, "project_delete");
    assert.equal(proposal.status, "pending");
    const proposalConstraint = fixture.calls.find(call => /ALTER TABLE nish_vercel\.write_proposals ADD CONSTRAINT write_proposals_action_check/i.test(call.sql));
    assert.ok(proposalConstraint, "existing installations receive the expanded write-proposal action constraint");
    assert.match(proposalConstraint.sql, /'project_delete'/);
    const policiesConstraint = fixture.calls.find(call => /CREATE TABLE IF NOT EXISTS nish_vercel\.write_policies/i.test(call.sql));
    assert.ok(policiesConstraint);
    assert.doesNotMatch(policiesConstraint.sql, /'project_delete'/, "automatic policy schema intentionally excludes destructive project deletion");

    for (const decision of ["always_approve", "automatic"]) {
      const blocked = await vercelConnectorStore.claimProposal(OWNER, PROPOSAL_ID, now + 1_000, env, { decision });
      assert.equal(blocked.reason, "individual_approval_required");
      assert.equal(blocked.proposal.status, "pending");
    }
    assert.equal(fixture.policies.size, 0);
    assert.equal(fixture.audits.length, 0);

    const approved = await vercelConnectorStore.claimProposal(OWNER, PROPOSAL_ID, now + 2_000, env, { decision: "allow_once" });
    assert.equal(approved.reason, "claimed");
    assert.equal(approved.proposal.status, "executing");
    assert.equal(approved.proposal.decision, "allow_once");
    assert.equal(fixture.policies.size, 0);
    assert.equal(fixture.audits.length, 1);
    assert.equal(fixture.audits[0].params[7], "allow_once");
  } finally { registry.delete(PROJECT_DELETE_DATABASE_URL); }
});

test("Vercel proposal and always-approve persistence is account-bound to the exact team/project/action/target and revocable", async () => {
  const fixture = createPgFixture();
  const registry = getPostgresPoolRegistry("vercel");
  registry.set(DATABASE_URL, fixture.pool);
  const env = { DATABASE_URL };
  const now = 1_798_689_167_009;
  const expiresAt = now + 900_000;
  const target = "my-app: octo-team/my-app → production · main";
  try {
    const saved = await vercelConnectorStore.saveProposal({
      id: PROPOSAL_ID,
      ownerUserId: OWNER,
      teamId: TEAM_ID,
      projectId: PROJECT_ID,
      projectName: "my-app",
      action: "deployment_create",
      target,
      payload: { gitRepositoryId: 123456789, ref: "main" },
      preview: { repository: "octo-team/my-app", target: "production", ref: "main" },
      createdAt: now,
      expiresAt,
    }, env);
    assert.equal(saved.status, "pending");
    const insert = fixture.calls.find(call => call.sql.includes("INSERT INTO nish_vercel.write_proposals"));
    assert.ok(insert);
    assert.equal(insert.params[1], OWNER);
    assert.equal(insert.params[2], TEAM_ID);
    assert.equal(insert.params[3], PROJECT_ID);
    assert.equal(insert.params[5], "deployment_create");
    assert.equal(insert.params[6], target);
    assert.ok(insert.params[9] instanceof Date);
    assert.equal(insert.params[9].getTime(), now);
    assert.ok(insert.params[10] instanceof Date);
    assert.equal(insert.params[10].getTime(), expiresAt);

    const claimed = await vercelConnectorStore.claimProposal(OWNER, PROPOSAL_ID, now + 1_000, env, { decision: "always_approve" });
    assert.equal(claimed.reason, "claimed");
    assert.equal(claimed.proposal.status, "executing");
    assert.equal(claimed.proposal.decision, "always_approve");
    assert.equal(fixture.audits.length, 1);
    const policyInsert = fixture.calls.find(call => call.sql.includes("INSERT INTO nish_vercel.write_policies"));
    assert.ok(policyInsert);
    assert.deepEqual(policyInsert.params.slice(1, 6), [OWNER, TEAM_ID, PROJECT_ID, "deployment_create", target]);
    assert.equal(fixture.calls.some(call => /SELECT id FROM nish_vercel\.write_policies[\s\S]*FOR UPDATE/i.test(call.sql)), false, "an explicit always-approve decision inserts its exact policy rather than requiring an earlier rule");

    const exact = await vercelConnectorStore.getWritePolicy(OWNER, TEAM_ID, PROJECT_ID, "deployment_create", target, env);
    assert.equal(exact.id, policyInsert.params[0]);
    assert.equal(exact.target, target);
    assert.equal(await vercelConnectorStore.getWritePolicy(OWNER, TEAM_ID, PROJECT_ID, "deployment_delete", target, env), null, "a different action does not match");
    assert.equal(await vercelConnectorStore.getWritePolicy(OWNER, TEAM_ID, "prj_other", "deployment_create", target, env), null, "a different project does not match");
    assert.equal(await vercelConnectorStore.getWritePolicy(OTHER_OWNER, TEAM_ID, PROJECT_ID, "deployment_create", target, env), null, "another account cannot inherit the saved rule");
    assert.equal((await vercelConnectorStore.listWritePolicies(OWNER, env)).length, 1);
    assert.equal((await vercelConnectorStore.listWritePolicies(OTHER_OWNER, env)).length, 0);

    assert.equal(await vercelConnectorStore.removeWritePolicy(OTHER_OWNER, exact.id, env), false, "policy revocation is owner-scoped");
    assert.equal(await vercelConnectorStore.removeWritePolicy(OWNER, exact.id, env), true);
    assert.equal(await vercelConnectorStore.getWritePolicy(OWNER, TEAM_ID, PROJECT_ID, "deployment_create", target, env), null);
    const revoke = fixture.calls.filter(call => call.sql.includes("DELETE FROM nish_vercel.write_policies")).at(-1);
    assert.equal(revoke.params[0], OWNER);
    assert.equal(revoke.params[1], exact.id);
  } finally { registry.delete(DATABASE_URL); }
});
