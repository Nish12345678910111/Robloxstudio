import test from "node:test";
import assert from "node:assert/strict";
import { getPostgresPoolRegistry } from "../functions/_lib/postgres-pools.js";
import { githubConnectorStore } from "../functions/_lib/github-connector-db.js";

const DATABASE_URL = "postgres://github-connector-regression.invalid/unit-tests";
const PERMISSION_DATABASE_URL = "postgres://github-repository-permission-regression.invalid/unit-tests";
const USER_ID = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const OTHER_USER_ID = "a12a8de7-5f4f-4a48-9c5a-cc6d9a451bcc";
const PROPOSAL_ID = "f135bc1e-ec7c-4e24-8bbf-593254280e96";
const REVOKED_PENDING_PROPOSAL_ID = "36d7e2de-7626-45a2-b52b-488c813074fe";
const INSTALLATION_ID = "42";
const ACTIVE_REPOSITORY_ID = "123456";
const ADDITIONAL_REPOSITORY_ID = "654321";

function createPermissionPgFixture() {
  const calls = [];
  const grants = new Map();
  const proposals = new Map();
  const audits = [];
  const installation = { owner_user_id: USER_ID, installation_id: INSTALLATION_ID, status: "active", selected_repository_id: ACTIVE_REPOSITORY_ID };
  const grantKey = (owner, install, repository) => `${owner}:${install}:${repository}`;
  const respond = async (sqlValue, params = []) => {
    const sql = String(sqlValue);
    calls.push({ sql, params });
    const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();
    if (["begin", "commit", "rollback"].includes(normalized) || normalized.startsWith("create ") || normalized.startsWith("alter ")) return { rows: [], rowCount: 0 };
    if (normalized.startsWith("select installation_id,status,selected_repository_id from nish_github.installations")) {
      return { rows: params[0] === USER_ID ? [installation] : [], rowCount: params[0] === USER_ID ? 1 : 0 };
    }
    if (normalized.startsWith("select repository_id from nish_github.repository_permissions")) {
      const grant = grants.get(grantKey(params[0], params[1], params[2]));
      return { rows: grant ? [{ repository_id: grant.repository_id }] : [], rowCount: grant ? 1 : 0 };
    }
    if (normalized.startsWith("insert into nish_github.repository_permissions")) {
      const row = { owner_user_id: params[0], installation_id: String(params[1]), repository_id: String(params[2]), repository_full_name: params[3], default_branch: params[4], granted_at: new Date(1_798_689_167_009) };
      grants.set(grantKey(row.owner_user_id, row.installation_id, row.repository_id), row);
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("select repository_id,repository_full_name,default_branch,granted_at from nish_github.repository_permissions")) {
      const rows = [...grants.values()].filter(row => row.owner_user_id === params[0] && row.installation_id === String(params[1]));
      return { rows, rowCount: rows.length };
    }
    if (normalized.startsWith("select 1 from nish_github.installations i")) {
      const authorized = installation.status === "active" && params[0] === USER_ID && params[1] === installation.installation_id
        && (params[2] === installation.selected_repository_id || grants.has(grantKey(params[0], params[1], params[2])));
      return { rows: authorized ? [{ "?column?": 1 }] : [], rowCount: authorized ? 1 : 0 };
    }
    if (normalized.startsWith("delete from nish_github.repository_permissions")) {
      const key = grantKey(params[0], params[1], params[2]);
      const removed = grants.delete(key);
      return { rows: removed ? [{ repository_id: params[2] }] : [], rowCount: removed ? 1 : 0 };
    }
    if (normalized.startsWith("update nish_github.write_proposals set status='expired'")) return { rows: [], rowCount: 0 };
    if (normalized.startsWith("select count(*)::integer as pending_count")) return { rows: [{ pending_count: 0 }], rowCount: 1 };
    if (normalized.startsWith("insert into nish_github.write_proposals")) {
      const row = {
        id: params[0], owner_user_id: params[1], installation_id: String(params[2]), repository_id: String(params[3]),
        repository_full_name: params[4], action: params[5], target: params[6], payload: JSON.parse(params[7]), preview: JSON.parse(params[8]),
        status: "pending", decision: "", result_summary: "", created_at: params[9], expires_at: params[10], approved_at: null, decided_at: null, executed_at: null,
      };
      proposals.set(row.id, row);
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.startsWith("select * from nish_github.write_proposals where owner_user_id=$1 and id=$2 for update")) {
      const row = proposals.get(String(params[1]));
      return { rows: row?.owner_user_id === params[0] ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("update nish_github.write_proposals set status='executing'")) {
      const row = proposals.get(String(params[1]));
      if (row?.owner_user_id === params[0] && row.status === "pending") Object.assign(row, { status: "executing", approved_at: params[2], decided_at: params[2], decision: params[3] });
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("insert into nish_github.audit_log")) { audits.push({ params }); return { rows: [], rowCount: 1 }; }
    if (normalized.startsWith("select * from nish_github.write_proposals where owner_user_id=$1 and id=$2 limit 1")) {
      const row = proposals.get(String(params[1]));
      return { rows: row?.owner_user_id === params[0] ? [row] : [], rowCount: row ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  };
  const pool = { query: respond, async connect() { return { query: respond, release() {} }; } };
  return { calls, grants, proposals, audits, pool };
}

test("GitHub TIMESTAMPTZ parameters convert Unix milliseconds to Date values before PostgreSQL", async () => {
  const calls = [];
  const query = async (sql, params = []) => {
    const statement = String(sql);
    calls.push({ statement, params });
    if (/SELECT installation_id,status,selected_repository_id/i.test(statement)) {
      return { rows: [{ installation_id: "42", status: "active", selected_repository_id: "123456" }] };
    }
    if (/SELECT count\(\*\)::integer AS pending_count/i.test(statement)) return { rows: [{ pending_count: 0 }] };
    if (/INSERT INTO nish_github\.write_proposals/i.test(statement)) {
      return { rows: [{
        id: params[0], owner_user_id: params[1], installation_id: params[2], repository_id: params[3],
        repository_full_name: params[4], action: params[5], target: params[6], payload: JSON.parse(params[7]),
        preview: JSON.parse(params[8]), status: "pending", created_at: params[9], expires_at: params[10], result_summary: "",
      }] };
    }
    return { rows: [], rowCount: 0 };
  };
  const pool = {
    query,
    async connect() { return { query, release() {} }; },
  };
  const registry = getPostgresPoolRegistry("github");
  registry.set(DATABASE_URL, pool);
  const env = { DATABASE_URL };
  const now = 1_798_689_167_009;
  const expiresAt = now + 600_000;
  try {
    await githubConnectorStore.saveConnectState(USER_ID, "a".repeat(64), expiresAt, env);
    const connectInsert = calls.find(call => /INSERT INTO nish_github\.connect_states/i.test(call.statement));
    assert.ok(connectInsert);
    assert.ok(connectInsert.params[2] instanceof Date);
    assert.equal(connectInsert.params[2].getTime(), expiresAt);

    await githubConnectorStore.saveProposal({
      id: PROPOSAL_ID,
      ownerUserId: USER_ID,
      installationId: "42",
      repositoryId: "123456",
      repository: "octo-team/project",
      action: "file_edit",
      target: ".github/workflows/temporary.yml",
      payload: { path: ".github/workflows/temporary.yml", content: "name: test\n" },
      preview: { path: ".github/workflows/temporary.yml" },
      createdAt: now,
      expiresAt,
    }, env);

    const expirySweep = calls.find(call => /expires_at <= \$2/i.test(call.statement));
    assert.ok(expirySweep, "proposal persistence expires older pending previews using the new proposal's creation time");
    assert.ok(expirySweep.params[1] instanceof Date,
      "PostgreSQL TIMESTAMPTZ must not receive a raw millisecond number such as 1798689167009");
    assert.equal(expirySweep.params[1].getTime(), now);
    const proposalInsert = calls.find(call => /INSERT INTO nish_github\.write_proposals/i.test(call.statement));
    assert.ok(proposalInsert);
    assert.ok(proposalInsert.params[9] instanceof Date);
    assert.ok(proposalInsert.params[10] instanceof Date);
    assert.equal(proposalInsert.params[9].getTime(), now);
    assert.equal(proposalInsert.params[10].getTime(), expiresAt);
  } finally {
    registry.delete(DATABASE_URL);
  }
});

test("GitHub additional-repository grants persist per owner and revoked grants prevent pending writes from being claimed", async () => {
  const fixture = createPermissionPgFixture();
  const registry = getPostgresPoolRegistry("github");
  registry.set(PERMISSION_DATABASE_URL, fixture.pool);
  const env = { DATABASE_URL: PERMISSION_DATABASE_URL };
  const proposal = id => ({
    id,
    ownerUserId: USER_ID,
    installationId: INSTALLATION_ID,
    repositoryId: ADDITIONAL_REPOSITORY_ID,
    repository: "other-org/sidecar",
    action: "file_delete",
    target: "README.md",
    payload: { path: "README.md", fileSha: "b".repeat(40) },
    preview: { path: "README.md", after: "(file will be deleted)" },
    createdAt: 1_798_689_167_009,
    expiresAt: 1_798_689_767_009,
  });
  try {
    const grant = await githubConnectorStore.saveRepositoryPermission(USER_ID, INSTALLATION_ID, {
      id: ADDITIONAL_REPOSITORY_ID, fullName: "other-org/sidecar", defaultBranch: "trunk",
    }, env);
    assert.deepEqual({ id: grant.id, fullName: grant.fullName, defaultBranch: grant.defaultBranch }, {
      id: ADDITIONAL_REPOSITORY_ID, fullName: "other-org/sidecar", defaultBranch: "trunk",
    });
    assert.equal((await githubConnectorStore.listRepositoryPermissions(USER_ID, INSTALLATION_ID, env)).length, 1);
    assert.equal((await githubConnectorStore.listRepositoryPermissions(OTHER_USER_ID, INSTALLATION_ID, env)).length, 0);
    assert.equal(await githubConnectorStore.isRepositoryAuthorized(USER_ID, INSTALLATION_ID, ADDITIONAL_REPOSITORY_ID, env), true);
    assert.equal(await githubConnectorStore.isRepositoryAuthorized(OTHER_USER_ID, INSTALLATION_ID, ADDITIONAL_REPOSITORY_ID, env), false);

    const allowedProposal = await githubConnectorStore.saveProposal(proposal(PROPOSAL_ID), env);
    assert.equal(allowedProposal.status, "pending");
    const claimed = await githubConnectorStore.claimProposal(USER_ID, PROPOSAL_ID, 1_798_689_168_000, env, { decision: "allow_once" });
    assert.equal(claimed.reason, "claimed", "an explicit grant allows the owner to approve a proposal for that additional repository");
    assert.equal(claimed.proposal.status, "executing");

    const pendingId = REVOKED_PENDING_PROPOSAL_ID;
    await githubConnectorStore.saveProposal(proposal(pendingId), env);
    assert.equal(await githubConnectorStore.removeRepositoryPermission(USER_ID, INSTALLATION_ID, ADDITIONAL_REPOSITORY_ID, env), true);
    assert.equal(await githubConnectorStore.isRepositoryAuthorized(USER_ID, INSTALLATION_ID, ADDITIONAL_REPOSITORY_ID, env), false);
    assert.equal((await githubConnectorStore.listRepositoryPermissions(USER_ID, INSTALLATION_ID, env)).length, 0);
    const blocked = await githubConnectorStore.claimProposal(USER_ID, pendingId, 1_798_689_169_000, env, { decision: "allow_once" });
    assert.equal(blocked.reason, "repository_changed");
    assert.equal(blocked.proposal.status, "pending", "revoked access does not claim or execute the pending destructive write");
    assert.equal(fixture.proposals.get(pendingId).status, "pending");
    assert.equal(fixture.audits.length, 1, "only the proposal approved while the explicit grant existed reaches the audit approval stage");

    const revoke = fixture.calls.find(call => call.sql.includes("DELETE FROM nish_github.repository_permissions"));
    assert.deepEqual(revoke.params, [USER_ID, INSTALLATION_ID, ADDITIONAL_REPOSITORY_ID]);
  } finally { registry.delete(PERMISSION_DATABASE_URL); }
});
