import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { getPostgresPoolRegistry } from "./postgres-pools.js";

const pools = getPostgresPoolRegistry("github");
const schemaRuns = globalThis.__nishGitHubConnectorSchemaRuns || (globalThis.__nishGitHubConnectorSchemaRuns = new Map());
const dbUrl = env => String(env?.AIVEN_DATABASE_URL || env?.DATABASE_URL || "");

function poolFor(env) {
  const url = dbUrl(env);
  if (!url) throw new Error("GitHub connector storage is not configured.");
  if (pools.has(url)) return pools.get(url);
  let connectionString = url;
  let ssl;
  try {
    const parsed = new URL(url);
    const mode = parsed.searchParams.get("sslmode");
    if (mode) {
      parsed.searchParams.delete("sslmode");
      connectionString = parsed.toString();
      if (mode !== "disable") ssl = { rejectUnauthorized: !["require", "prefer", "allow"].includes(mode) };
    }
  } catch {}
  const pool = new Pool({
    connectionString,
    ...(ssl ? { ssl } : {}),
    max: 1,
    idleTimeoutMillis: 1_000,
    connectionTimeoutMillis: 5_000,
    query_timeout: 12_000,
    options: "-c idle_session_timeout=5s",
    application_name: "nish-github-connector",
    allowExitOnIdle: true,
  });
  pool.on("error", () => {});
  pools.set(url, pool);
  return pool;
}

const DDL = [
  "CREATE SCHEMA IF NOT EXISTS nish_github",
  `CREATE TABLE IF NOT EXISTS nish_github.installations (
    owner_user_id UUID PRIMARY KEY REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    installation_id BIGINT NOT NULL UNIQUE CHECK (installation_id > 0),
    account_login TEXT NOT NULL CHECK (char_length(account_login) BETWEEN 1 AND 80),
    account_type TEXT NOT NULL DEFAULT 'User' CHECK (account_type IN ('User','Organization')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
    selected_repository_id BIGINT,
    selected_repository_full_name TEXT,
    selected_repository_default_branch TEXT,
    connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ
  )`,
  `CREATE TABLE IF NOT EXISTS nish_github.repository_permissions (
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    installation_id BIGINT NOT NULL CHECK (installation_id > 0),
    repository_id BIGINT NOT NULL CHECK (repository_id > 0),
    repository_full_name TEXT NOT NULL CHECK (char_length(repository_full_name) BETWEEN 3 AND 202),
    default_branch TEXT NOT NULL DEFAULT 'main' CHECK (char_length(default_branch) BETWEEN 1 AND 150),
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_user_id,installation_id,repository_id)
  )`,
  "CREATE INDEX IF NOT EXISTS nish_github_repository_permissions_name_idx ON nish_github.repository_permissions(owner_user_id,installation_id,lower(repository_full_name))",
  `CREATE TABLE IF NOT EXISTS nish_github.connect_states (
    state_hash TEXT PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS nish_github_connect_states_expiry_idx ON nish_github.connect_states(expires_at)",
  `CREATE TABLE IF NOT EXISTS nish_github.write_proposals (
    id UUID PRIMARY KEY,
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    installation_id BIGINT NOT NULL,
    repository_id BIGINT NOT NULL,
    repository_full_name TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('file_edit','file_delete','create_branch','create_pull_request','issue_comment','create_folder','workflow_dispatch')),
    target TEXT NOT NULL CHECK (char_length(target) BETWEEN 1 AND 300),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    preview JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','executing','executed','failed','cancelled','expired')),
    result_summary TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    approved_at TIMESTAMPTZ,
    approved_by_user_id UUID REFERENCES public.users_cloudphone(id) ON DELETE SET NULL,
    executed_at TIMESTAMPTZ
  )`,
  "ALTER TABLE nish_github.write_proposals DROP CONSTRAINT IF EXISTS write_proposals_action_check",
  "ALTER TABLE nish_github.write_proposals ADD CONSTRAINT write_proposals_action_check CHECK (action IN ('file_edit','file_delete','create_branch','create_pull_request','issue_comment','create_folder','workflow_dispatch'))",
  "ALTER TABLE nish_github.write_proposals ADD COLUMN IF NOT EXISTS decision TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE nish_github.write_proposals ADD COLUMN IF NOT EXISTS decided_by_user_id UUID REFERENCES public.users_cloudphone(id) ON DELETE SET NULL",
  "ALTER TABLE nish_github.write_proposals ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ",
  "ALTER TABLE nish_github.write_proposals DROP CONSTRAINT IF EXISTS write_proposals_decision_check",
  "ALTER TABLE nish_github.write_proposals ADD CONSTRAINT write_proposals_decision_check CHECK (decision IN ('','allow_once','deny','always_approve','automatic'))",
  `CREATE TABLE IF NOT EXISTS nish_github.write_policies (
    id UUID PRIMARY KEY,
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    installation_id BIGINT NOT NULL CHECK (installation_id > 0),
    repository_id BIGINT NOT NULL CHECK (repository_id > 0),
    repository_full_name TEXT NOT NULL CHECK (char_length(repository_full_name) BETWEEN 3 AND 202),
    action TEXT NOT NULL CHECK (action IN ('file_edit','file_delete','create_branch','create_pull_request','issue_comment','create_folder','workflow_dispatch')),
    target TEXT NOT NULL CHECK (char_length(target) BETWEEN 1 AND 300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (owner_user_id,installation_id,repository_id,action,target)
  )`,
  "CREATE INDEX IF NOT EXISTS nish_github_write_policies_owner_idx ON nish_github.write_policies(owner_user_id,updated_at DESC)",
  "CREATE INDEX IF NOT EXISTS nish_github_write_proposals_owner_status_idx ON nish_github.write_proposals(owner_user_id,status,created_at DESC)",
  "CREATE INDEX IF NOT EXISTS nish_github_write_proposals_expiry_idx ON nish_github.write_proposals(expires_at) WHERE status='pending'",
  `CREATE TABLE IF NOT EXISTS nish_github.audit_log (
    id BIGSERIAL PRIMARY KEY,
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    approved_by_user_id UUID REFERENCES public.users_cloudphone(id) ON DELETE SET NULL,
    proposal_id UUID NOT NULL UNIQUE REFERENCES nish_github.write_proposals(id) ON DELETE CASCADE,
    installation_id BIGINT NOT NULL,
    repository_id BIGINT NOT NULL,
    repository_full_name TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    approved_at TIMESTAMPTZ NOT NULL,
    outcome TEXT NOT NULL DEFAULT 'approved' CHECK (outcome IN ('approved','executed','failed')),
    finished_at TIMESTAMPTZ
  )`,
  "CREATE INDEX IF NOT EXISTS nish_github_audit_owner_time_idx ON nish_github.audit_log(owner_user_id,approved_at DESC)",
  `CREATE TABLE IF NOT EXISTS nish_github.rate_limits (
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    bucket TEXT NOT NULL CHECK (bucket IN ('read','write','status','approval')),
    window_started_at TIMESTAMPTZ NOT NULL,
    request_count INTEGER NOT NULL CHECK (request_count >= 1),
    PRIMARY KEY (owner_user_id,bucket)
  )`,
];

export async function ensureGitHubConnectorSchema(env = {}) {
  const url = dbUrl(env);
  if (!url) throw new Error("GitHub connector storage is not configured.");
  if (schemaRuns.has(url)) return schemaRuns.get(url);
  const ready = (async () => {
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      for (const sql of DDL) await client.query(sql);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  })();
  schemaRuns.set(url, ready);
  try { await ready; }
  catch (error) {
    if (schemaRuns.get(url) === ready) schemaRuns.delete(url);
    throw error;
  }
  return ready;
}

async function query(env, sql, params = []) {
  await ensureGitHubConnectorSchema(env);
  return poolFor(env).query(sql, params);
}

function safeCount(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function timestampDate(value, label) {
  let milliseconds;
  if (value instanceof Date) milliseconds = value.getTime();
  else if (typeof value === "number") milliseconds = value;
  else if (typeof value === "string" && value.trim()) {
    const text = value.trim();
    milliseconds = /^[+-]?\d+$/.test(text) ? Number(text) : Date.parse(text);
  }
  if (!Number.isSafeInteger(milliseconds) || Math.abs(milliseconds) > 8.64e15) {
    throw new TypeError(`${label} must be a valid Unix-millisecond timestamp or date.`);
  }
  return new Date(milliseconds);
}

function mapInstallation(row) {
  if (!row) return null;
  const selectedId = row.selected_repository_id === null || row.selected_repository_id === undefined
    ? null : String(row.selected_repository_id);
  return {
    ownerUserId: String(row.owner_user_id),
    installationId: String(row.installation_id),
    accountLogin: String(row.account_login || ""),
    accountType: row.account_type === "Organization" ? "Organization" : "User",
    status: ["active", "suspended", "revoked"].includes(row.status) ? row.status : "revoked",
    selectedRepositoryId: selectedId,
    selectedRepositoryFullName: String(row.selected_repository_full_name || ""),
    selectedRepositoryDefaultBranch: String(row.selected_repository_default_branch || ""),
    connectedAt: row.connected_at ?? null,
    updatedAt: row.updated_at ?? null,
    revokedAt: row.revoked_at ?? null,
  };
}

function mapProposal(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id),
    installationId: String(row.installation_id),
    repositoryId: String(row.repository_id),
    repository: String(row.repository_full_name),
    action: String(row.action),
    target: String(row.target),
    payload: row.payload && typeof row.payload === "object" ? row.payload : {},
    preview: row.preview && typeof row.preview === "object" ? row.preview : {},
    status: String(row.status),
    decision: String(row.decision || ""),
    resultSummary: String(row.result_summary || ""),
    createdAt: row.created_at ?? null,
    expiresAt: row.expires_at ?? null,
    approvedAt: row.approved_at ?? null,
    decidedAt: row.decided_at ?? null,
    executedAt: row.executed_at ?? null,
  };
}

export const githubConnectorStore = Object.freeze({
  async getInstallation(ownerUserId, env) {
    const { rows } = await query(env, "SELECT * FROM nish_github.installations WHERE owner_user_id=$1 LIMIT 1", [ownerUserId]);
    return mapInstallation(rows[0]);
  },

  async saveConnectState(ownerUserId, stateHash, expiresAt, env) {
    await query(env, `DELETE FROM nish_github.connect_states WHERE expires_at <= now()
      OR state_hash IN (SELECT state_hash FROM nish_github.connect_states WHERE owner_user_id=$1 ORDER BY created_at DESC OFFSET 5)`, [ownerUserId]);
    await query(env, "INSERT INTO nish_github.connect_states(state_hash,owner_user_id,expires_at) VALUES($1,$2,$3)", [stateHash, ownerUserId, timestampDate(expiresAt, "GitHub connect-state expiry")]);
  },

  async listRepositoryPermissions(ownerUserId, installationId, env) {
    const { rows } = await query(env, `SELECT repository_id,repository_full_name,default_branch,granted_at
      FROM nish_github.repository_permissions WHERE owner_user_id=$1 AND installation_id=$2
      ORDER BY lower(repository_full_name) LIMIT 1_000`, [ownerUserId, installationId]);
    return rows.map(row => ({
      id: String(row.repository_id),
      fullName: String(row.repository_full_name),
      defaultBranch: String(row.default_branch || "main"),
      grantedAt: row.granted_at ?? null,
    }));
  },

  async saveRepositoryPermission(ownerUserId, installationId, repository, env) {
    const { rows } = await query(env, `INSERT INTO nish_github.repository_permissions
      (owner_user_id,installation_id,repository_id,repository_full_name,default_branch)
      VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(owner_user_id,installation_id,repository_id) DO UPDATE SET
        repository_full_name=EXCLUDED.repository_full_name,default_branch=EXCLUDED.default_branch,granted_at=now()
      RETURNING repository_id,repository_full_name,default_branch,granted_at`,
    [ownerUserId, installationId, repository.id, repository.fullName, repository.defaultBranch || "main"]);
    const row = rows[0];
    return row ? { id: String(row.repository_id), fullName: String(row.repository_full_name), defaultBranch: String(row.default_branch || "main"), grantedAt: row.granted_at ?? null } : null;
  },

  async removeRepositoryPermission(ownerUserId, installationId, repositoryId, env) {
    const { rows } = await query(env, `DELETE FROM nish_github.repository_permissions
      WHERE owner_user_id=$1 AND installation_id=$2 AND repository_id=$3 RETURNING repository_id`, [ownerUserId, installationId, repositoryId]);
    return Boolean(rows[0]);
  },

  async isRepositoryAuthorized(ownerUserId, installationId, repositoryId, env) {
    const { rows } = await query(env, `SELECT 1 FROM nish_github.installations i
      WHERE i.owner_user_id=$1 AND i.installation_id=$2 AND i.status='active' AND i.selected_repository_id=$3
      UNION ALL
      SELECT 1 FROM nish_github.repository_permissions p JOIN nish_github.installations i
        ON i.owner_user_id=p.owner_user_id AND i.installation_id=p.installation_id
      WHERE p.owner_user_id=$1 AND p.installation_id=$2 AND p.repository_id=$3 AND i.status='active' LIMIT 1`,
    [ownerUserId, installationId, repositoryId]);
    return Boolean(rows[0]);
  },

  async getConnectState(stateHash, env, now = Date.now()) {
    const { rows } = await query(env, "SELECT owner_user_id,expires_at FROM nish_github.connect_states WHERE state_hash=$1 AND expires_at > $2 LIMIT 1", [stateHash, new Date(now)]);
    return rows[0] ? { ownerUserId: String(rows[0].owner_user_id), expiresAt: rows[0].expires_at } : null;
  },

  async consumeConnectState(stateHash, ownerUserId, env, now = Date.now()) {
    const { rows } = await query(env, `DELETE FROM nish_github.connect_states
      WHERE state_hash=$1 AND owner_user_id=$2 AND expires_at > $3 RETURNING owner_user_id`, [stateHash, ownerUserId, new Date(now)]);
    return Boolean(rows[0]);
  },

  async saveInstallation({ ownerUserId, installationId, accountLogin, accountType }, env) {
    const { rows } = await query(env, `INSERT INTO nish_github.installations
        (owner_user_id,installation_id,account_login,account_type,status,selected_repository_id,selected_repository_full_name,selected_repository_default_branch,connected_at,updated_at,revoked_at)
      VALUES($1,$2,$3,$4,'active',NULL,NULL,NULL,now(),now(),NULL)
      ON CONFLICT(owner_user_id) DO UPDATE SET installation_id=EXCLUDED.installation_id,
        account_login=EXCLUDED.account_login,account_type=EXCLUDED.account_type,status='active',
        selected_repository_id=NULL,selected_repository_full_name=NULL,selected_repository_default_branch=NULL,
        connected_at=now(),updated_at=now(),revoked_at=NULL
      RETURNING *`, [ownerUserId, installationId, accountLogin, accountType]);
    return mapInstallation(rows[0]);
  },

  async updateInstallation(ownerUserId, { status, accountLogin, accountType } = {}, env) {
    const nextStatus = ["active", "suspended", "revoked"].includes(status) ? status : null;
    const login = typeof accountLogin === "string" && accountLogin ? accountLogin : null;
    const type = accountType === "Organization" || accountType === "User" ? accountType : null;
    const { rows } = await query(env, `UPDATE nish_github.installations SET
      status=COALESCE($2,status), account_login=COALESCE($3,account_login), account_type=COALESCE($4,account_type),
      revoked_at=CASE WHEN $2='revoked' THEN now() WHEN $2='active' THEN NULL ELSE revoked_at END,
      updated_at=now()
      WHERE owner_user_id=$1 RETURNING *`, [ownerUserId, nextStatus, login, type]);
    return mapInstallation(rows[0]);
  },

  async setSelectedRepository(ownerUserId, repository, env) {
    const { rows } = await query(env, `UPDATE nish_github.installations SET
      selected_repository_id=$2, selected_repository_full_name=$3, selected_repository_default_branch=$4,
      updated_at=now()
      WHERE owner_user_id=$1 AND status='active' RETURNING *`, [ownerUserId, repository.id, repository.fullName, repository.defaultBranch || "main"]);
    return mapInstallation(rows[0]);
  },

  async clearSelectedRepository(ownerUserId, expectedRepositoryId, env) {
    const params = [ownerUserId, expectedRepositoryId === undefined || expectedRepositoryId === null ? null : String(expectedRepositoryId)];
    const { rows } = await query(env, `UPDATE nish_github.installations SET
      selected_repository_id=NULL,selected_repository_full_name=NULL,selected_repository_default_branch=NULL,updated_at=now()
      WHERE owner_user_id=$1 AND ($2::bigint IS NULL OR selected_repository_id=$2::bigint) RETURNING *`, params);
    return mapInstallation(rows[0]);
  },

  async markInstallationById(installationId, status, env) {
    const normalized = ["active", "suspended", "revoked"].includes(status) ? status : "revoked";
    const { rows } = await query(env, `UPDATE nish_github.installations SET status=$2,
      revoked_at=CASE WHEN $2='revoked' THEN now() WHEN $2='active' THEN NULL ELSE revoked_at END,
      updated_at=now(),
      selected_repository_id=CASE WHEN $2='revoked' THEN NULL ELSE selected_repository_id END,
      selected_repository_full_name=CASE WHEN $2='revoked' THEN NULL ELSE selected_repository_full_name END,
      selected_repository_default_branch=CASE WHEN $2='revoked' THEN NULL ELSE selected_repository_default_branch END
      WHERE installation_id=$1 RETURNING owner_user_id`, [installationId, normalized]);
    return rows.map(row => String(row.owner_user_id));
  },

  async removeRepositoriesById(installationId, repositoryIds, env) {
    const ids = Array.isArray(repositoryIds) ? repositoryIds.map(String).filter(value => /^\d+$/.test(value)).slice(0, 100) : [];
    if (!ids.length) return 0;
    const { rowCount } = await query(env, `UPDATE nish_github.installations SET
      selected_repository_id=NULL,selected_repository_full_name=NULL,selected_repository_default_branch=NULL,updated_at=now()
      WHERE installation_id=$1 AND selected_repository_id=ANY($2::bigint[])`, [installationId, ids]);
    return safeCount(rowCount);
  },

  async disconnect(ownerUserId, env) {
    await ensureGitHubConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT owner_user_id FROM nish_github.installations WHERE owner_user_id=$1 FOR UPDATE", [ownerUserId]);
      await client.query("UPDATE nish_github.write_proposals SET status='cancelled',decision='deny',decided_by_user_id=$1,decided_at=now(),payload='{}'::jsonb,preview='{}'::jsonb WHERE owner_user_id=$1 AND status='pending'", [ownerUserId]);
      await client.query("DELETE FROM nish_github.write_policies WHERE owner_user_id=$1", [ownerUserId]);
      const { rowCount } = await client.query("DELETE FROM nish_github.installations WHERE owner_user_id=$1", [ownerUserId]);
      await client.query("COMMIT");
      return safeCount(rowCount) > 0;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async saveProposal(proposal, env) {
    const createdAt = timestampDate(proposal?.createdAt, "GitHub proposal creation time");
    const expiresAt = timestampDate(proposal?.expiresAt, "GitHub proposal expiry");
    await ensureGitHubConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      const installed = await client.query(`SELECT installation_id,status,selected_repository_id
        FROM nish_github.installations WHERE owner_user_id=$1 FOR UPDATE`, [proposal.ownerUserId]);
      const activeInstallation = installed.rows[0];
      let explicitlyAllowed = false;
      if (activeInstallation && activeInstallation.status === "active"
        && String(activeInstallation.installation_id) === String(proposal.installationId)
        && String(activeInstallation.selected_repository_id || "") !== String(proposal.repositoryId)) {
        const grant = await client.query(`SELECT repository_id FROM nish_github.repository_permissions
          WHERE owner_user_id=$1 AND installation_id=$2 AND repository_id=$3 FOR UPDATE`,
        [proposal.ownerUserId, proposal.installationId, proposal.repositoryId]);
        explicitlyAllowed = Boolean(grant.rows[0]);
      }
      if (!activeInstallation || activeInstallation.status !== "active"
        || String(activeInstallation.installation_id) !== String(proposal.installationId)
        || (String(activeInstallation.selected_repository_id || "") !== String(proposal.repositoryId) && !explicitlyAllowed)) {
        const error = new Error("The selected GitHub repository changed before the preview could be saved.");
        error.code = "GITHUB_REPOSITORY_CHANGED";
        throw error;
      }
      await client.query(`UPDATE nish_github.write_proposals SET status='expired',payload='{}'::jsonb,preview='{}'::jsonb
        WHERE owner_user_id=$1 AND status='pending' AND expires_at <= $2`, [proposal.ownerUserId, createdAt]);
      const count = await client.query("SELECT count(*)::integer AS pending_count FROM nish_github.write_proposals WHERE owner_user_id=$1 AND status='pending'", [proposal.ownerUserId]);
      if (safeCount(count.rows[0]?.pending_count) >= 10) {
        const error = new Error("There are already 10 pending GitHub approvals. Review or cancel one before proposing another write.");
        error.code = "GITHUB_APPROVAL_QUEUE_FULL";
        throw error;
      }
      const { rows } = await client.query(`INSERT INTO nish_github.write_proposals
        (id,owner_user_id,installation_id,repository_id,repository_full_name,action,target,payload,preview,status,created_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,'pending',$10,$11) RETURNING *`, [
        proposal.id, proposal.ownerUserId, proposal.installationId, proposal.repositoryId, proposal.repository,
        proposal.action, proposal.target, JSON.stringify(proposal.payload), JSON.stringify(proposal.preview),
        createdAt, expiresAt,
      ]);
      await client.query("COMMIT");
      return mapProposal(rows[0]);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async getProposal(ownerUserId, proposalId, env) {
    const { rows } = await query(env, "SELECT * FROM nish_github.write_proposals WHERE owner_user_id=$1 AND id=$2 LIMIT 1", [ownerUserId, proposalId]);
    return mapProposal(rows[0]);
  },

  async listPendingProposals(ownerUserId, env, now = Date.now()) {
    await query(env, `UPDATE nish_github.write_proposals SET status='expired',payload='{}'::jsonb,preview='{}'::jsonb
      WHERE owner_user_id=$1 AND status='pending' AND expires_at <= $2`, [ownerUserId, new Date(now)]);
    const { rows } = await query(env, `SELECT * FROM nish_github.write_proposals
      WHERE owner_user_id=$1 AND status='pending' AND expires_at > $2 ORDER BY created_at DESC LIMIT 10`, [ownerUserId, new Date(now)]);
    return rows.map(mapProposal);
  },

  async claimProposal(ownerUserId, proposalId, now, env, options = {}) {
    const decision = ["allow_once", "always_approve", "automatic"].includes(options?.decision) ? options.decision : "allow_once";
    await ensureGitHubConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      const installations = await client.query(`SELECT installation_id,status,selected_repository_id
        FROM nish_github.installations WHERE owner_user_id=$1 FOR UPDATE`, [ownerUserId]);
      const selected = await client.query("SELECT * FROM nish_github.write_proposals WHERE owner_user_id=$1 AND id=$2 FOR UPDATE", [ownerUserId, proposalId]);
      const row = selected.rows[0];
      if (!row) {
        await client.query("COMMIT");
        return { proposal: null, reason: "not_found" };
      }
      const installation = installations.rows[0];
      const proposal = mapProposal(row);
      if (proposal.status !== "pending") {
        await client.query("COMMIT");
        return { proposal, reason: proposal.status };
      }
      if (new Date(proposal.expiresAt).getTime() <= Number(now)) {
        await client.query("UPDATE nish_github.write_proposals SET status='expired',payload='{}'::jsonb,preview='{}'::jsonb WHERE id=$1", [proposalId]);
        await client.query("COMMIT");
        return { proposal: { ...proposal, status: "expired" }, reason: "expired" };
      }
      let explicitlyAllowed = false;
      if (installation && installation.status === "active" && String(installation.installation_id) === proposal.installationId
        && String(installation.selected_repository_id || "") !== proposal.repositoryId) {
        const grant = await client.query(`SELECT repository_id FROM nish_github.repository_permissions
          WHERE owner_user_id=$1 AND installation_id=$2 AND repository_id=$3 FOR UPDATE`, [ownerUserId, proposal.installationId, proposal.repositoryId]);
        explicitlyAllowed = Boolean(grant.rows[0]);
      }
      if (!installation || installation.status !== "active" || String(installation.installation_id) !== proposal.installationId
        || (String(installation.selected_repository_id || "") !== proposal.repositoryId && !explicitlyAllowed)) {
        await client.query("COMMIT");
        return { proposal, reason: "repository_changed" };
      }
      if (decision === "automatic") {
        const policy = await client.query(`SELECT id FROM nish_github.write_policies
          WHERE owner_user_id=$1 AND installation_id=$2 AND repository_id=$3 AND action=$4 AND target=$5 FOR UPDATE`,
        [ownerUserId, proposal.installationId, proposal.repositoryId, proposal.action, proposal.target]);
        if (!policy.rows[0]) {
          await client.query("COMMIT");
          return { proposal, reason: "policy_missing" };
        }
      }
      const decidedAt = new Date(Number(now));
      if (decision === "always_approve") {
        await client.query(`INSERT INTO nish_github.write_policies
          (id,owner_user_id,installation_id,repository_id,repository_full_name,action,target,created_at,updated_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)
          ON CONFLICT(owner_user_id,installation_id,repository_id,action,target) DO UPDATE SET updated_at=EXCLUDED.updated_at`,
        [randomUUID(), ownerUserId, proposal.installationId, proposal.repositoryId, proposal.repository, proposal.action, proposal.target, decidedAt]);
      }
      await client.query(`UPDATE nish_github.write_proposals SET status='executing',approved_at=$3,approved_by_user_id=$1,
        decision=$4,decided_by_user_id=$1,decided_at=$3
        WHERE owner_user_id=$1 AND id=$2 AND status='pending'`, [ownerUserId, proposalId, decidedAt, decision]);
      await client.query(`INSERT INTO nish_github.audit_log
        (owner_user_id,approved_by_user_id,proposal_id,installation_id,repository_id,repository_full_name,action,target,approved_at,outcome)
        VALUES($1,$1,$2,$3,$4,$5,$6,$7,$8,'approved')`, [ownerUserId, proposalId, proposal.installationId, proposal.repositoryId,
        proposal.repository, proposal.action, proposal.target, decidedAt]);
      await client.query("COMMIT");
      return { proposal: { ...proposal, status: "executing", decision, approvedAt: decidedAt, decidedAt }, reason: "claimed" };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async finalizeProposal(ownerUserId, proposalId, status, resultSummary, env, now = Date.now()) {
    const nextStatus = status === "executed" ? "executed" : "failed";
    const summary = String(resultSummary || "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 300);
    await ensureGitHubConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(`UPDATE nish_github.write_proposals SET status=$3,result_summary=$4,
        payload='{}'::jsonb,preview='{}'::jsonb,executed_at=$5
        WHERE owner_user_id=$1 AND id=$2 AND status='executing' RETURNING id`, [ownerUserId, proposalId, nextStatus, summary, new Date(now)]);
      if (rows[0]) await client.query(`UPDATE nish_github.audit_log SET outcome=$3,finished_at=$4
        WHERE proposal_id=$1 AND owner_user_id=$2`, [proposalId, ownerUserId, nextStatus, new Date(now)]);
      await client.query("COMMIT");
      return Boolean(rows[0]);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async cancelProposal(ownerUserId, proposalId, env, now = Date.now()) {
    const { rows } = await query(env, `UPDATE nish_github.write_proposals SET status='cancelled',decision='deny',
      decided_by_user_id=$1,decided_at=$3,result_summary='Denied by the signed-in user; no GitHub change was made.',payload='{}'::jsonb,preview='{}'::jsonb
      WHERE owner_user_id=$1 AND id=$2 AND status='pending' RETURNING id`, [ownerUserId, proposalId, new Date(Number(now))]);
    return Boolean(rows[0]);
  },

  async getWritePolicy(ownerUserId, installationId, repositoryId, action, target, env) {
    const { rows } = await query(env, `SELECT id,repository_full_name,action,target,created_at,updated_at
      FROM nish_github.write_policies WHERE owner_user_id=$1 AND installation_id=$2 AND repository_id=$3 AND action=$4 AND target=$5 LIMIT 1`,
    [ownerUserId, installationId, repositoryId, action, target]);
    const row = rows[0];
    return row ? { id: String(row.id), repository: String(row.repository_full_name), action: String(row.action), target: String(row.target), createdAt: row.created_at ?? null, updatedAt: row.updated_at ?? null } : null;
  },

  async listWritePolicies(ownerUserId, env) {
    const { rows } = await query(env, `SELECT id,repository_full_name,action,target,created_at,updated_at
      FROM nish_github.write_policies WHERE owner_user_id=$1 ORDER BY updated_at DESC LIMIT 100`, [ownerUserId]);
    return rows.map(row => ({ id: String(row.id), repository: String(row.repository_full_name), action: String(row.action), target: String(row.target), createdAt: row.created_at ?? null, updatedAt: row.updated_at ?? null }));
  },

  async removeWritePolicy(ownerUserId, policyId, env) {
    const { rows } = await query(env, "DELETE FROM nish_github.write_policies WHERE owner_user_id=$1 AND id=$2 RETURNING id", [ownerUserId, policyId]);
    return Boolean(rows[0]);
  },

  async listActivity(ownerUserId, env, limit = 10) {
    const boundedLimit = Math.max(1, Math.min(20, Number(limit) || 10));
    const { rows } = await query(env, `SELECT id,repository_full_name,action,target,approved_at,outcome,finished_at
      FROM nish_github.audit_log WHERE owner_user_id=$1 ORDER BY approved_at DESC,id DESC LIMIT $2`, [ownerUserId, boundedLimit]);
    return rows.map(row => ({
      id: String(row.id),
      repository: String(row.repository_full_name),
      action: String(row.action),
      target: String(row.target),
      approvedAt: row.approved_at,
      outcome: ["approved","executed","failed"].includes(row.outcome) ? row.outcome : "approved",
      finishedAt: row.finished_at ?? null,
    }));
  },

  async consumeRateLimit(ownerUserId, bucket, maximum, windowMs, now, env) {
    const normalizedBucket = ["read","write","status","approval"].includes(bucket) ? bucket : "read";
    const time = new Date(Number(now));
    const { rows } = await query(env, `INSERT INTO nish_github.rate_limits(owner_user_id,bucket,window_started_at,request_count)
      VALUES($1,$2,$3,1)
      ON CONFLICT(owner_user_id,bucket) DO UPDATE SET
        window_started_at=CASE WHEN nish_github.rate_limits.window_started_at <= EXCLUDED.window_started_at - ($4 * interval '1 millisecond')
          THEN EXCLUDED.window_started_at ELSE nish_github.rate_limits.window_started_at END,
        request_count=CASE WHEN nish_github.rate_limits.window_started_at <= EXCLUDED.window_started_at - ($4 * interval '1 millisecond')
          THEN 1 ELSE nish_github.rate_limits.request_count+1 END
      RETURNING request_count,window_started_at`, [ownerUserId, normalizedBucket, time, windowMs]);
    const count = safeCount(rows[0]?.request_count);
    const windowStart = new Date(rows[0]?.window_started_at || time).getTime();
    return {
      allowed: count <= maximum,
      retryAfterSeconds: Math.max(1, Math.ceil((windowStart + windowMs - Number(now)) / 1_000)),
      count,
    };
  },
});
