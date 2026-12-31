import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { getPostgresPoolRegistry } from "./postgres-pools.js";

const pools = getPostgresPoolRegistry("vercel");
const schemaRuns = globalThis.__nishVercelConnectorSchemaRuns || (globalThis.__nishVercelConnectorSchemaRuns = new Map());
const dbUrl = env => String(env?.AIVEN_DATABASE_URL || env?.DATABASE_URL || "");

function poolFor(env) {
  const url = dbUrl(env);
  if (!url) throw new Error("Vercel connector storage is not configured.");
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
    application_name: "nish-vercel-connector",
    allowExitOnIdle: true,
  });
  pool.on("error", () => {});
  pools.set(url, pool);
  return pool;
}

const DDL = [
  "CREATE SCHEMA IF NOT EXISTS nish_vercel",
  `CREATE TABLE IF NOT EXISTS nish_vercel.write_proposals (
    id UUID PRIMARY KEY,
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL DEFAULT '',
    project_id TEXT NOT NULL DEFAULT '',
    project_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL CHECK (action IN ('project_create','git_link','git_disconnect','env_set','env_delete','deployment_create','deployment_delete','domain_add','domain_delete')),
    target TEXT NOT NULL CHECK (char_length(target) BETWEEN 1 AND 600),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    preview JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','executing','executed','failed','cancelled','expired')),
    decision TEXT NOT NULL DEFAULT '' CHECK (decision IN ('','allow_once','deny','always_approve','automatic')),
    result_summary TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    decided_at TIMESTAMPTZ,
    decided_by_user_id UUID REFERENCES public.users_cloudphone(id) ON DELETE SET NULL,
    executed_at TIMESTAMPTZ
  )`,
  "CREATE INDEX IF NOT EXISTS nish_vercel_write_proposals_owner_status_idx ON nish_vercel.write_proposals(owner_user_id,status,created_at DESC)",
  "CREATE INDEX IF NOT EXISTS nish_vercel_write_proposals_expiry_idx ON nish_vercel.write_proposals(expires_at) WHERE status='pending'",
  `CREATE TABLE IF NOT EXISTS nish_vercel.write_policies (
    id UUID PRIMARY KEY,
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL DEFAULT '',
    project_id TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL CHECK (action IN ('project_create','git_link','git_disconnect','env_set','env_delete','deployment_create','deployment_delete','domain_add','domain_delete')),
    target TEXT NOT NULL CHECK (char_length(target) BETWEEN 1 AND 600),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (owner_user_id,team_id,project_id,action,target)
  )`,
  "CREATE INDEX IF NOT EXISTS nish_vercel_write_policies_owner_idx ON nish_vercel.write_policies(owner_user_id,updated_at DESC)",
  `CREATE TABLE IF NOT EXISTS nish_vercel.approval_audit (
    id BIGSERIAL PRIMARY KEY,
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    proposal_id UUID NOT NULL REFERENCES nish_vercel.write_proposals(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL DEFAULT '',
    project_id TEXT NOT NULL DEFAULT '',
    project_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('allow_once','deny','always_approve','automatic')),
    outcome TEXT NOT NULL DEFAULT 'approved' CHECK (outcome IN ('approved','executed','failed','denied')),
    decided_at TIMESTAMPTZ NOT NULL,
    finished_at TIMESTAMPTZ
  )`,
  "CREATE INDEX IF NOT EXISTS nish_vercel_approval_audit_owner_idx ON nish_vercel.approval_audit(owner_user_id,decided_at DESC,id DESC)",
  `CREATE TABLE IF NOT EXISTS nish_vercel.rate_limits (
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    bucket TEXT NOT NULL CHECK (bucket IN ('read','write','status','approval')),
    window_started_at TIMESTAMPTZ NOT NULL,
    request_count INTEGER NOT NULL CHECK (request_count >= 1),
    PRIMARY KEY (owner_user_id,bucket)
  )`,
];

export async function ensureVercelConnectorSchema(env = {}) {
  const url = dbUrl(env);
  if (!url) throw new Error("Vercel connector storage is not configured.");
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
  await ensureVercelConnectorSchema(env);
  return poolFor(env).query(sql, params);
}

function dateValue(value, label) {
  const milliseconds = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(String(value || ""));
  if (!Number.isSafeInteger(milliseconds) || Math.abs(milliseconds) > 8.64e15) throw new TypeError(`${label} must be a valid timestamp.`);
  return new Date(milliseconds);
}

function mapProposal(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id),
    teamId: String(row.team_id || ""),
    projectId: String(row.project_id || ""),
    projectName: String(row.project_name || ""),
    action: String(row.action),
    target: String(row.target),
    payload: row.payload && typeof row.payload === "object" ? row.payload : {},
    preview: row.preview && typeof row.preview === "object" ? row.preview : {},
    status: String(row.status),
    decision: String(row.decision || ""),
    resultSummary: String(row.result_summary || ""),
    createdAt: row.created_at ?? null,
    expiresAt: row.expires_at ?? null,
    decidedAt: row.decided_at ?? null,
    executedAt: row.executed_at ?? null,
  };
}

function safeCount(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function validEncryptedValueEnvelope(value) {
  return value && typeof value === "object" && !Array.isArray(value) && value.version === 1
    && typeof value.iv === "string" && /^[A-Za-z0-9_-]{16}$/.test(value.iv)
    && typeof value.tag === "string" && /^[A-Za-z0-9_-]{22}$/.test(value.tag)
    && typeof value.ciphertext === "string" && value.ciphertext.length <= 100_000
    && /^[A-Za-z0-9_-]+$/.test(value.ciphertext);
}

export const vercelConnectorStore = Object.freeze({
  async saveProposal(proposal, env) {
    const createdAt = dateValue(proposal.createdAt, "Vercel proposal creation time");
    const expiresAt = dateValue(proposal.expiresAt, "Vercel proposal expiry");
    await ensureVercelConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      await client.query(`UPDATE nish_vercel.write_proposals SET status='expired',payload='{}'::jsonb,preview='{}'::jsonb
        WHERE owner_user_id=$1 AND status='pending' AND expires_at <= $2`, [proposal.ownerUserId, createdAt]);
      const count = await client.query("SELECT count(*)::integer AS pending_count FROM nish_vercel.write_proposals WHERE owner_user_id=$1 AND status='pending'", [proposal.ownerUserId]);
      if (safeCount(count.rows[0]?.pending_count) >= 10) {
        const error = new Error("There are already 10 pending Vercel approvals. Review or deny one before proposing another write.");
        error.code = "VERCEL_APPROVAL_QUEUE_FULL";
        throw error;
      }
      const { rows } = await client.query(`INSERT INTO nish_vercel.write_proposals
        (id,owner_user_id,team_id,project_id,project_name,action,target,payload,preview,status,created_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,'pending',$10,$11) RETURNING *`, [
        proposal.id || randomUUID(), proposal.ownerUserId, proposal.teamId || "", proposal.projectId || "", proposal.projectName || "",
        proposal.action, proposal.target, JSON.stringify(proposal.payload || {}), JSON.stringify(proposal.preview || {}), createdAt, expiresAt,
      ]);
      await client.query("COMMIT");
      return mapProposal(rows[0]);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async getProposal(ownerUserId, proposalId, env) {
    const { rows } = await query(env, "SELECT * FROM nish_vercel.write_proposals WHERE owner_user_id=$1 AND id=$2 LIMIT 1", [ownerUserId, proposalId]);
    return mapProposal(rows[0]);
  },

  async listPendingProposals(ownerUserId, env, now = Date.now()) {
    const time = new Date(Number(now));
    await query(env, `UPDATE nish_vercel.write_proposals SET status='expired',payload='{}'::jsonb,preview='{}'::jsonb
      WHERE owner_user_id=$1 AND status='pending' AND expires_at <= $2`, [ownerUserId, time]);
    const { rows } = await query(env, `SELECT * FROM nish_vercel.write_proposals
      WHERE owner_user_id=$1 AND status='pending' AND expires_at > $2 ORDER BY created_at DESC LIMIT 10`, [ownerUserId, time]);
    return rows.map(mapProposal);
  },

  async claimProposal(ownerUserId, proposalId, now, env, options = {}) {
    const decision = ["allow_once", "always_approve", "automatic"].includes(options?.decision) ? options.decision : "allow_once";
    const decidedAt = new Date(Number(now));
    await ensureVercelConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query("SELECT * FROM nish_vercel.write_proposals WHERE owner_user_id=$1 AND id=$2 FOR UPDATE", [ownerUserId, proposalId]);
      let proposal = mapProposal(rows[0]);
      if (!proposal) { await client.query("COMMIT"); return { proposal: null, reason: "not_found" }; }
      if (proposal.status !== "pending") { await client.query("COMMIT"); return { proposal, reason: proposal.status }; }
      if (new Date(proposal.expiresAt).getTime() <= Number(now)) {
        await client.query("UPDATE nish_vercel.write_proposals SET status='expired',payload='{}'::jsonb,preview='{}'::jsonb WHERE owner_user_id=$1 AND id=$2", [ownerUserId, proposalId]);
        await client.query("COMMIT");
        return { proposal: { ...proposal, status: "expired" }, reason: "expired" };
      }
      if (proposal.action === "env_set") {
        if (decision !== "allow_once") { await client.query("COMMIT"); return { proposal, reason: "individual_approval_required" }; }
        if (!validEncryptedValueEnvelope(options?.encryptedValue)) { await client.query("COMMIT"); return { proposal, reason: "secret_required" }; }
        const updated = await client.query(`UPDATE nish_vercel.write_proposals SET payload=payload || $3::jsonb
          WHERE owner_user_id=$1 AND id=$2 AND status='pending' RETURNING *`,
        [ownerUserId, proposalId, JSON.stringify({ encryptedValue: options.encryptedValue })]);
        proposal = mapProposal(updated.rows[0]);
      } else if (options?.encryptedValue !== undefined) {
        await client.query("COMMIT");
        return { proposal, reason: "unexpected_secret" };
      }
      if (decision === "automatic") {
        const policy = await client.query(`SELECT id FROM nish_vercel.write_policies
          WHERE owner_user_id=$1 AND team_id=$2 AND project_id=$3 AND action=$4 AND target=$5 FOR UPDATE`,
        [ownerUserId, proposal.teamId, proposal.projectId, proposal.action, proposal.target]);
        if (!policy.rows[0]) { await client.query("COMMIT"); return { proposal, reason: "policy_missing" }; }
      }
      if (decision === "always_approve") {
        await client.query(`INSERT INTO nish_vercel.write_policies
          (id,owner_user_id,team_id,project_id,action,target,created_at,updated_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$7)
          ON CONFLICT(owner_user_id,team_id,project_id,action,target) DO UPDATE SET updated_at=EXCLUDED.updated_at`,
        [randomUUID(), ownerUserId, proposal.teamId, proposal.projectId, proposal.action, proposal.target, decidedAt]);
      }
      await client.query(`UPDATE nish_vercel.write_proposals SET status='executing',decision=$3,decided_at=$4,decided_by_user_id=$1
        WHERE owner_user_id=$1 AND id=$2 AND status='pending'`, [ownerUserId, proposalId, decision, decidedAt]);
      await client.query(`INSERT INTO nish_vercel.approval_audit
        (owner_user_id,proposal_id,team_id,project_id,project_name,action,target,decision,outcome,decided_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'approved',$9)`, [ownerUserId, proposalId, proposal.teamId, proposal.projectId, proposal.projectName, proposal.action, proposal.target, decision, decidedAt]);
      await client.query("COMMIT");
      return { proposal: { ...proposal, status: "executing", decision, decidedAt }, reason: "claimed" };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async finalizeProposal(ownerUserId, proposalId, status, resultSummary, env, now = Date.now()) {
    const nextStatus = status === "executed" ? "executed" : "failed";
    const summary = String(resultSummary || "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 300);
    const finishedAt = new Date(Number(now));
    await ensureVercelConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(`UPDATE nish_vercel.write_proposals SET status=$3,result_summary=$4,
        payload='{}'::jsonb,executed_at=$5 WHERE owner_user_id=$1 AND id=$2 AND status='executing' RETURNING id`,
      [ownerUserId, proposalId, nextStatus, summary, finishedAt]);
      if (rows[0]) await client.query(`UPDATE nish_vercel.approval_audit SET outcome=$3,finished_at=$4
        WHERE owner_user_id=$1 AND proposal_id=$2`, [ownerUserId, proposalId, nextStatus, finishedAt]);
      await client.query("COMMIT");
      return Boolean(rows[0]);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async cancelProposal(ownerUserId, proposalId, env, now = Date.now()) {
    const decidedAt = new Date(Number(now));
    await ensureVercelConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(`UPDATE nish_vercel.write_proposals SET status='cancelled',decision='deny',
        decided_at=$3,decided_by_user_id=$1,result_summary='Denied by the signed-in user; no Vercel change was made.',payload='{}'::jsonb
        WHERE owner_user_id=$1 AND id=$2 AND status='pending' RETURNING *`, [ownerUserId, proposalId, decidedAt]);
      if (rows[0]) {
        const proposal = mapProposal(rows[0]);
        await client.query(`INSERT INTO nish_vercel.approval_audit
          (owner_user_id,proposal_id,team_id,project_id,project_name,action,target,decision,outcome,decided_at,finished_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,'deny','denied',$8,$8)`,
        [ownerUserId, proposalId, proposal.teamId, proposal.projectId, proposal.projectName, proposal.action, proposal.target, decidedAt]);
      }
      await client.query("COMMIT");
      return Boolean(rows[0]);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async getWritePolicy(ownerUserId, teamId, projectId, action, target, env) {
    const { rows } = await query(env, `SELECT id,team_id,project_id,action,target,created_at,updated_at
      FROM nish_vercel.write_policies WHERE owner_user_id=$1 AND team_id=$2 AND project_id=$3 AND action=$4 AND target=$5 LIMIT 1`,
    [ownerUserId, teamId || "", projectId || "", action, target]);
    const row = rows[0];
    return row ? { id: String(row.id), teamId: String(row.team_id || ""), projectId: String(row.project_id || ""), action: String(row.action), target: String(row.target), createdAt: row.created_at ?? null, updatedAt: row.updated_at ?? null } : null;
  },

  async listWritePolicies(ownerUserId, env) {
    const { rows } = await query(env, `SELECT id,team_id,project_id,action,target,created_at,updated_at
      FROM nish_vercel.write_policies WHERE owner_user_id=$1 ORDER BY updated_at DESC LIMIT 100`, [ownerUserId]);
    return rows.map(row => ({ id: String(row.id), teamId: String(row.team_id || ""), projectId: String(row.project_id || ""), action: String(row.action), target: String(row.target), createdAt: row.created_at ?? null, updatedAt: row.updated_at ?? null }));
  },

  async removeWritePolicy(ownerUserId, policyId, env) {
    const { rows } = await query(env, "DELETE FROM nish_vercel.write_policies WHERE owner_user_id=$1 AND id=$2 RETURNING id", [ownerUserId, policyId]);
    return Boolean(rows[0]);
  },

  async listActivity(ownerUserId, env, limit = 10) {
    const boundedLimit = Math.max(1, Math.min(20, Number(limit) || 10));
    const { rows } = await query(env, `SELECT id,team_id,project_id,project_name,action,target,decision,outcome,decided_at,finished_at
      FROM nish_vercel.approval_audit WHERE owner_user_id=$1 ORDER BY decided_at DESC,id DESC LIMIT $2`, [ownerUserId, boundedLimit]);
    return rows.map(row => ({ id: String(row.id), teamId: String(row.team_id || ""), projectId: String(row.project_id || ""), projectName: String(row.project_name || ""), action: String(row.action), target: String(row.target), decision: String(row.decision), outcome: String(row.outcome), decidedAt: row.decided_at ?? null, finishedAt: row.finished_at ?? null }));
  },

  async consumeRateLimit(ownerUserId, bucket, maximum, windowMs, now, env) {
    const normalizedBucket = ["read", "write", "status", "approval"].includes(bucket) ? bucket : "read";
    const time = new Date(Number(now));
    const { rows } = await query(env, `INSERT INTO nish_vercel.rate_limits(owner_user_id,bucket,window_started_at,request_count)
      VALUES($1,$2,$3,1)
      ON CONFLICT(owner_user_id,bucket) DO UPDATE SET
        window_started_at=CASE WHEN nish_vercel.rate_limits.window_started_at <= EXCLUDED.window_started_at - ($4 * interval '1 millisecond')
          THEN EXCLUDED.window_started_at ELSE nish_vercel.rate_limits.window_started_at END,
        request_count=CASE WHEN nish_vercel.rate_limits.window_started_at <= EXCLUDED.window_started_at - ($4 * interval '1 millisecond')
          THEN 1 ELSE nish_vercel.rate_limits.request_count+1 END
      RETURNING request_count,window_started_at`, [ownerUserId, normalizedBucket, time, windowMs]);
    const count = safeCount(rows[0]?.request_count);
    const windowStart = new Date(rows[0]?.window_started_at || time).getTime();
    return { allowed: count <= maximum, retryAfterSeconds: Math.max(1, Math.ceil((windowStart + windowMs - Number(now)) / 1_000)), count };
  },
});
