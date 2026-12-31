import test from "node:test";
import assert from "node:assert/strict";
import { getPostgresPoolRegistry } from "../functions/_lib/postgres-pools.js";
import { githubConnectorStore } from "../functions/_lib/github-connector-db.js";

const DATABASE_URL = "postgres://github-connector-regression.invalid/unit-tests";
const USER_ID = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const PROPOSAL_ID = "f135bc1e-ec7c-4e24-8bbf-593254280e96";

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
