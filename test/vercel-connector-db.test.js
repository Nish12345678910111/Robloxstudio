import test from "node:test";
import assert from "node:assert/strict";
import { getPostgresPoolRegistry } from "../functions/_lib/postgres-pools.js";
import { vercelConnectorStore } from "../functions/_lib/vercel-connector-db.js";

const DATABASE_URL = "postgres://vercel-connector-regression.invalid/unit-tests";
const OWNER = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const OTHER_OWNER = "a12a8de7-5f4f-4a48-9c5a-cc6d9a451bcc";
const PROPOSAL_ID = "f135bc1e-ec7c-4e24-8bbf-593254280e96";
const TEAM_ID = "team_abcdef123456";
const PROJECT_ID = "prj_0123456789abcdef";

function createPgFixture() {
  const calls = [];
  const proposals = new Map();
  const policies = new Map();
  const audits = [];
  const respond = async (sqlValue, params = []) => {
    const sql = String(sqlValue);
    calls.push({ sql, params });
    const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();
    if (normalized === "begin" || normalized === "commit" || normalized === "rollback" || normalized.startsWith("create ") || normalized.startsWith("alter ")) return { rows: [], rowCount: 0 };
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
    if (normalized.startsWith("select * from nish_vercel.write_proposals where owner_user_id=$1 and id=$2 for update")) {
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
  return { calls, proposals, policies, audits, pool };
}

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
