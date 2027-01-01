import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { getPostgresPoolRegistry } from "./postgres-pools.js";

const pools = getPostgresPoolRegistry("google-workspace");
const schemaRuns = globalThis.__nishGoogleWorkspaceConnectorSchemaRuns || (globalThis.__nishGoogleWorkspaceConnectorSchemaRuns = new Map());
const dbUrl = env => String(env?.AIVEN_DATABASE_URL || env?.DATABASE_URL || "");
const GOOGLE_CREATE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const GOOGLE_GMAIL_COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";
const GOOGLE_GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

function poolFor(env) {
  const url = dbUrl(env);
  if (!url) throw new Error("Google Workspace connector storage is not configured.");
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
    application_name: "nish-google-workspace-connector",
    allowExitOnIdle: true,
  });
  pool.on("error", () => {});
  pools.set(url, pool);
  return pool;
}

const DDL = [
  "CREATE SCHEMA IF NOT EXISTS nish_google",
  `CREATE TABLE IF NOT EXISTS nish_google.user_connections (
    owner_user_id UUID PRIMARY KEY REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    google_subject TEXT NOT NULL CHECK (char_length(google_subject) BETWEEN 1 AND 255),
    email TEXT NOT NULL DEFAULT '' CHECK (char_length(email) <= 254),
    name TEXT NOT NULL DEFAULT '' CHECK (char_length(name) <= 160),
    access_token_envelope JSONB NOT NULL,
    refresh_token_envelope JSONB NOT NULL,
    access_token_expires_at TIMESTAMPTZ NOT NULL,
    granted_scopes TEXT[] NOT NULL DEFAULT '{}'::text[],
    connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS nish_google.connect_states (
    state_hash TEXT PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS nish_google_connect_states_expiry_idx ON nish_google.connect_states(expires_at)",
  `CREATE TABLE IF NOT EXISTS nish_google.write_proposals (
    id UUID PRIMARY KEY,
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    google_subject TEXT NOT NULL CHECK (char_length(google_subject) BETWEEN 1 AND 255),
    action TEXT NOT NULL CHECK (action IN ('docs_create','sheets_create','slides_create','gmail_draft','gmail_send')),
    target TEXT NOT NULL CHECK (char_length(target) BETWEEN 1 AND 260),
    payload_envelope JSONB NOT NULL,
    preview JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','executing','executed','failed','cancelled','expired')),
    result_summary TEXT NOT NULL DEFAULT '',
    result_file JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    decided_at TIMESTAMPTZ,
    executed_at TIMESTAMPTZ
  )`,
  "ALTER TABLE nish_google.write_proposals ADD COLUMN IF NOT EXISTS result_file JSONB NOT NULL DEFAULT '{}'::jsonb",
  "ALTER TABLE nish_google.write_proposals DROP CONSTRAINT IF EXISTS write_proposals_action_check",
  "ALTER TABLE nish_google.write_proposals ADD CONSTRAINT write_proposals_action_check CHECK (action IN ('docs_create','sheets_create','slides_create','gmail_draft','gmail_send'))",
  "CREATE INDEX IF NOT EXISTS nish_google_write_proposals_owner_status_idx ON nish_google.write_proposals(owner_user_id,status,created_at DESC)",
  "CREATE INDEX IF NOT EXISTS nish_google_write_proposals_expiry_idx ON nish_google.write_proposals(expires_at) WHERE status='pending'",
  `CREATE TABLE IF NOT EXISTS nish_google.write_policies (
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    google_subject TEXT NOT NULL CHECK (char_length(google_subject) BETWEEN 1 AND 255),
    policy_scope TEXT NOT NULL CHECK (policy_scope IN ('all_create','docs_create','sheets_create','slides_create')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_user_id,google_subject,policy_scope)
  )`,
  "CREATE INDEX IF NOT EXISTS nish_google_write_policies_owner_idx ON nish_google.write_policies(owner_user_id,google_subject)",
  `CREATE TABLE IF NOT EXISTS nish_google.rate_limits (
    owner_user_id UUID NOT NULL REFERENCES public.users_cloudphone(id) ON DELETE CASCADE,
    bucket TEXT NOT NULL CHECK (bucket IN ('read','write','approval','status','oauth')),
    window_started_at TIMESTAMPTZ NOT NULL,
    request_count INTEGER NOT NULL CHECK (request_count >= 1),
    PRIMARY KEY (owner_user_id,bucket)
  )`,
  "ALTER TABLE nish_google.rate_limits DROP CONSTRAINT IF EXISTS rate_limits_bucket_check",
  "ALTER TABLE nish_google.rate_limits ADD CONSTRAINT rate_limits_bucket_check CHECK (bucket IN ('read','write','approval','status','oauth'))",
];

export async function ensureGoogleWorkspaceConnectorSchema(env = {}) {
  const url = dbUrl(env);
  if (!url) throw new Error("Google Workspace connector storage is not configured.");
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
  await ensureGoogleWorkspaceConnectorSchema(env);
  return poolFor(env).query(sql, params);
}

function validEnvelope(value) {
  return value && typeof value === "object" && !Array.isArray(value) && value.version === 1
    && typeof value.iv === "string" && /^[A-Za-z0-9_-]{16}$/.test(value.iv)
    && typeof value.tag === "string" && /^[A-Za-z0-9_-]{22}$/.test(value.tag)
    && typeof value.ciphertext === "string" && value.ciphertext.length <= 16_384
    && /^[A-Za-z0-9_-]+$/.test(value.ciphertext);
}

function timestamp(value, label) {
  const milliseconds = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(String(value || ""));
  if (!Number.isSafeInteger(milliseconds) || Math.abs(milliseconds) > 8.64e15) throw new TypeError(`${label} must be a valid timestamp.`);
  return new Date(milliseconds);
}

function mapConnection(row) {
  if (!row) return null;
  return {
    ownerUserId: String(row.owner_user_id),
    googleSubject: String(row.google_subject || ""),
    email: String(row.email || ""),
    name: String(row.name || ""),
    accessTokenEnvelope: row.access_token_envelope && typeof row.access_token_envelope === "object" ? row.access_token_envelope : null,
    refreshTokenEnvelope: row.refresh_token_envelope && typeof row.refresh_token_envelope === "object" ? row.refresh_token_envelope : null,
    accessTokenExpiresAt: row.access_token_expires_at ?? null,
    grantedScopes: Array.isArray(row.granted_scopes) ? row.granted_scopes.map(String).slice(0, 16) : [],
    connectedAt: row.connected_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

function mapWriteProposalResultFile(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const id = String(value.id || "");
  const kind = String(value.kind || "");
  const title = String(value.title || "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 160);
  if (!/^[A-Za-z0-9_-]{5,256}$/.test(id) || !title) return null;
  const path = kind === "Google Doc" ? `/document/d/${id}/edit`
    : kind === "Google Sheet" ? `/spreadsheets/d/${id}/edit`
      : kind === "Google Slides presentation" ? `/presentation/d/${id}/edit` : "";
  if (!path) return null;
  try {
    const url = new URL(String(value.url || ""));
    if (url.protocol !== "https:" || url.hostname !== "docs.google.com" || url.port || url.pathname !== path
      || url.username || url.password || url.search || url.hash) return null;
    return { id, title, kind, url: url.toString() };
  } catch { return null; }
}

function mapWriteProposal(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id),
    googleSubject: String(row.google_subject || ""),
    action: String(row.action || ""),
    target: String(row.target || ""),
    payloadEnvelope: row.payload_envelope && typeof row.payload_envelope === "object" ? row.payload_envelope : null,
    preview: row.preview && typeof row.preview === "object" && !Array.isArray(row.preview) ? row.preview : {},
    status: String(row.status || "pending"),
    resultSummary: String(row.result_summary || ""),
    resultFile: mapWriteProposalResultFile(row.result_file),
    createdAt: row.created_at ?? null,
    expiresAt: row.expires_at ?? null,
    decidedAt: row.decided_at ?? null,
  };
}

function mapWritePolicy(row) {
  if (!row) return null;
  return { policyScope: String(row.policy_scope || ""), createdAt: row.created_at ?? null };
}

function validWorkspacePayloadEnvelope(value) {
  return value && typeof value === "object" && !Array.isArray(value) && value.version === 1
    && typeof value.iv === "string" && /^[A-Za-z0-9_-]{16}$/.test(value.iv)
    && typeof value.tag === "string" && /^[A-Za-z0-9_-]{22}$/.test(value.tag)
    && typeof value.ciphertext === "string" && value.ciphertext.length <= 65_536
    && /^[A-Za-z0-9_-]+$/.test(value.ciphertext);
}

function safeCount(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

export const googleWorkspaceConnectorStore = Object.freeze({
  async saveConnectState(ownerUserId, stateHash, expiresAt, env) {
    if (typeof stateHash !== "string" || !/^[0-9a-f]{64}$/.test(stateHash)) throw new TypeError("Google OAuth state hash must be SHA-256 hex.");
    const expiry = timestamp(expiresAt, "Google connect-state expiry");
    await query(env, `DELETE FROM nish_google.connect_states WHERE expires_at <= now()
      OR state_hash IN (SELECT state_hash FROM nish_google.connect_states WHERE owner_user_id=$1 ORDER BY created_at DESC OFFSET 5)`, [ownerUserId]);
    await query(env, "INSERT INTO nish_google.connect_states(state_hash,owner_user_id,expires_at) VALUES($1,$2,$3)", [stateHash, ownerUserId, expiry]);
    await query(env, `DELETE FROM nish_google.connect_states
      WHERE state_hash IN (SELECT state_hash FROM nish_google.connect_states WHERE owner_user_id=$1 ORDER BY created_at DESC OFFSET 5)`, [ownerUserId]);
  },

  async getConnectState(stateHash, env, now = Date.now()) {
    if (typeof stateHash !== "string" || !/^[0-9a-f]{64}$/.test(stateHash)) return null;
    const { rows } = await query(env, "SELECT owner_user_id,expires_at FROM nish_google.connect_states WHERE state_hash=$1 AND expires_at > $2 LIMIT 1", [stateHash, new Date(Number(now))]);
    return rows[0] ? { ownerUserId: String(rows[0].owner_user_id), expiresAt: rows[0].expires_at } : null;
  },

  async consumeConnectState(stateHash, ownerUserId, env, now = Date.now()) {
    if (typeof stateHash !== "string" || !/^[0-9a-f]{64}$/.test(stateHash)) return false;
    const { rows } = await query(env, `DELETE FROM nish_google.connect_states
      WHERE state_hash=$1 AND owner_user_id=$2 AND expires_at > $3 RETURNING owner_user_id`, [stateHash, ownerUserId, new Date(Number(now))]);
    return Boolean(rows[0]);
  },

  async getConnection(ownerUserId, env) {
    const { rows } = await query(env, "SELECT * FROM nish_google.user_connections WHERE owner_user_id=$1 LIMIT 1", [ownerUserId]);
    return mapConnection(rows[0]);
  },

  async saveConnection(ownerUserId, connection, env) {
    if (!connection || typeof connection.googleSubject !== "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(connection.googleSubject)) throw new TypeError("Google account subject is invalid.");
    if (!validEnvelope(connection.accessTokenEnvelope) || !validEnvelope(connection.refreshTokenEnvelope)) throw new TypeError("Google OAuth tokens must be stored as valid encrypted envelopes.");
    const expiresAt = timestamp(connection.accessTokenExpiresAt, "Google access-token expiry");
    const email = String(connection.email || "").trim().slice(0, 254);
    const name = String(connection.name || "").trim().replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 160);
    const grantedScopes = Array.isArray(connection.grantedScopes) ? [...new Set(connection.grantedScopes.map(String).filter(scope => /^https:\/\/www\.googleapis\.com\/auth\/[A-Za-z0-9._-]{1,100}$/.test(scope)))].slice(0, 16) : [];
    await query(env, "DELETE FROM nish_google.write_policies WHERE owner_user_id=$1 AND google_subject<>$2", [ownerUserId, connection.googleSubject]);
    const { rows } = await query(env, `INSERT INTO nish_google.user_connections
      (owner_user_id,google_subject,email,name,access_token_envelope,refresh_token_envelope,access_token_expires_at,granted_scopes,connected_at,updated_at)
      VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,now(),now())
      ON CONFLICT(owner_user_id) DO UPDATE SET google_subject=EXCLUDED.google_subject,email=EXCLUDED.email,name=EXCLUDED.name,
        access_token_envelope=EXCLUDED.access_token_envelope,refresh_token_envelope=EXCLUDED.refresh_token_envelope,
        access_token_expires_at=EXCLUDED.access_token_expires_at,granted_scopes=EXCLUDED.granted_scopes,updated_at=now()
      RETURNING *`, [ownerUserId, connection.googleSubject, email, name, JSON.stringify(connection.accessTokenEnvelope), JSON.stringify(connection.refreshTokenEnvelope), expiresAt, grantedScopes]);
    return mapConnection(rows[0]);
  },

  async updateAccessToken(ownerUserId, googleSubject, accessTokenEnvelope, refreshTokenEnvelope, accessTokenExpiresAt, env) {
    if (typeof googleSubject !== "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(googleSubject)) throw new TypeError("Google account subject is invalid.");
    if (!validEnvelope(accessTokenEnvelope) || refreshTokenEnvelope !== null && !validEnvelope(refreshTokenEnvelope)) throw new TypeError("Google OAuth tokens must be stored as valid encrypted envelopes.");
    const expiresAt = timestamp(accessTokenExpiresAt, "Google access-token expiry");
    const { rows } = await query(env, `UPDATE nish_google.user_connections SET access_token_envelope=$3::jsonb,
      refresh_token_envelope=COALESCE($4::jsonb,refresh_token_envelope),access_token_expires_at=$5,updated_at=now()
      WHERE owner_user_id=$1 AND google_subject=$2 RETURNING *`, [ownerUserId, googleSubject, JSON.stringify(accessTokenEnvelope), refreshTokenEnvelope ? JSON.stringify(refreshTokenEnvelope) : null, expiresAt]);
    return mapConnection(rows[0]);
  },

  async getWritePolicy(ownerUserId, googleSubject, action, env) {
    const validAction = ["docs_create", "sheets_create", "slides_create"].includes(action) ? action : "";
    if (!validAction || typeof googleSubject !== "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(googleSubject)) return null;
    const { rows } = await query(env, `SELECT policy_scope,created_at FROM nish_google.write_policies
      WHERE owner_user_id=$1 AND google_subject=$2 AND policy_scope IN ($3,'all_create')
      ORDER BY CASE WHEN policy_scope='all_create' THEN 0 ELSE 1 END LIMIT 1`, [ownerUserId, googleSubject, validAction]);
    return mapWritePolicy(rows[0]);
  },

  async listWritePolicies(ownerUserId, env) {
    const { rows } = await query(env, `SELECT p.policy_scope,p.created_at FROM nish_google.write_policies p
      JOIN nish_google.user_connections c ON c.owner_user_id=p.owner_user_id AND c.google_subject=p.google_subject
      WHERE p.owner_user_id=$1 ORDER BY p.created_at DESC,p.policy_scope ASC`, [ownerUserId]);
    return rows.map(mapWritePolicy);
  },

  async saveWritePolicy({ ownerUserId, googleSubject, policyScope }, env) {
    const validScope = ["all_create", "docs_create", "sheets_create", "slides_create"].includes(policyScope) ? policyScope : "";
    if (!validScope || typeof googleSubject !== "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(googleSubject)) throw new TypeError("Google Workspace approval policy is invalid.");
    await ensureGoogleWorkspaceConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM public.users_cloudphone WHERE id=$1 FOR UPDATE", [ownerUserId]);
      const { rows: connectionRows } = await client.query("SELECT google_subject,granted_scopes FROM nish_google.user_connections WHERE owner_user_id=$1 FOR UPDATE", [ownerUserId]);
      const connection = connectionRows[0];
      if (!connection || connection.google_subject !== googleSubject) {
        const error = new Error("The connected Google account changed before the approval rule could be saved.");
        error.code = "GOOGLE_ACCOUNT_CHANGED";
        throw error;
      }
      if (!Array.isArray(connection.granted_scopes) || !connection.granted_scopes.includes(GOOGLE_CREATE_SCOPE)) {
        const error = new Error("Grant Google file-creation access before saving an automatic approval rule.");
        error.code = "GOOGLE_WRITE_SCOPE_REQUIRED";
        throw error;
      }
      if (validScope === "all_create") {
        await client.query("DELETE FROM nish_google.write_policies WHERE owner_user_id=$1 AND google_subject=$2 AND policy_scope<>$3", [ownerUserId, googleSubject, validScope]);
      } else {
        const { rows: globalRows } = await client.query(`SELECT policy_scope,created_at FROM nish_google.write_policies
          WHERE owner_user_id=$1 AND google_subject=$2 AND policy_scope='all_create' LIMIT 1`, [ownerUserId, googleSubject]);
        if (globalRows[0]) {
          await client.query("COMMIT");
          return mapWritePolicy(globalRows[0]);
        }
      }
      const { rows } = await client.query(`INSERT INTO nish_google.write_policies(owner_user_id,google_subject,policy_scope)
        VALUES($1,$2,$3) ON CONFLICT(owner_user_id,google_subject,policy_scope) DO UPDATE SET created_at=now()
        RETURNING policy_scope,created_at`, [ownerUserId, googleSubject, validScope]);
      await client.query("COMMIT");
      return mapWritePolicy(rows[0]);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async removeWritePolicy(ownerUserId, policyScope, env) {
    const validScope = ["all_create", "docs_create", "sheets_create", "slides_create"].includes(policyScope) ? policyScope : "";
    if (!validScope) throw new TypeError("Google Workspace approval policy is invalid.");
    const { rows } = await query(env, `DELETE FROM nish_google.write_policies
      WHERE owner_user_id=$1 AND google_subject=(SELECT google_subject FROM nish_google.user_connections WHERE owner_user_id=$1)
        AND policy_scope=$2 RETURNING policy_scope,created_at`, [ownerUserId, validScope]);
    return { removed: Boolean(rows[0]), policy: mapWritePolicy(rows[0]) };
  },

  async disconnect(ownerUserId, env) {
    await ensureGoogleWorkspaceConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM public.users_cloudphone WHERE id=$1 FOR UPDATE", [ownerUserId]);
      await client.query("DELETE FROM nish_google.write_policies WHERE owner_user_id=$1", [ownerUserId]);
      const { rows } = await client.query("DELETE FROM nish_google.user_connections WHERE owner_user_id=$1 RETURNING owner_user_id", [ownerUserId]);
      await client.query("DELETE FROM nish_google.connect_states WHERE owner_user_id=$1", [ownerUserId]);
      await client.query(`UPDATE nish_google.write_proposals SET status='cancelled',payload_envelope='{}'::jsonb,
        result_summary='Cancelled because the Google connection was disconnected.'
        WHERE owner_user_id=$1 AND status='pending'`, [ownerUserId]);
      await client.query("COMMIT");
      return Boolean(rows[0]);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async saveWriteProposal(proposal, env) {
    const createdAt = timestamp(proposal.createdAt, "Google write proposal creation time");
    const expiresAt = timestamp(proposal.expiresAt, "Google write proposal expiry");
    const action = ["docs_create", "sheets_create", "slides_create", "gmail_draft", "gmail_send"].includes(proposal.action) ? proposal.action : "";
    const requiredScope = action === "gmail_draft" ? GOOGLE_GMAIL_COMPOSE_SCOPE
      : action === "gmail_send" ? GOOGLE_GMAIL_SEND_SCOPE : GOOGLE_CREATE_SCOPE;
    const googleSubject = String(proposal.googleSubject || "");
    const target = String(proposal.target || "").trim().replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 260);
    const envelope = proposal.payloadEnvelope;
    const preview = proposal.preview && typeof proposal.preview === "object" && !Array.isArray(proposal.preview) ? proposal.preview : {};
    if (!action || !/^[A-Za-z0-9_-]{1,255}$/.test(googleSubject) || !target || !validWorkspacePayloadEnvelope(envelope)) throw new TypeError("Google write proposal is invalid.");
    if (Buffer.byteLength(JSON.stringify(preview), "utf8") > 12_000) throw new TypeError("Google write proposal preview is too large.");
    await ensureGoogleWorkspaceConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM public.users_cloudphone WHERE id=$1 FOR UPDATE", [proposal.ownerUserId]);
      const { rows: connectionRows } = await client.query("SELECT google_subject,granted_scopes FROM nish_google.user_connections WHERE owner_user_id=$1 FOR UPDATE", [proposal.ownerUserId]);
      const currentConnection = connectionRows[0];
      if (!currentConnection || currentConnection.google_subject !== googleSubject) {
        const error = new Error("The connected Google account changed while preparing this file. Start a new proposal.");
        error.code = "GOOGLE_ACCOUNT_CHANGED";
        throw error;
      }
      if (!Array.isArray(currentConnection.granted_scopes) || !currentConnection.granted_scopes.includes(requiredScope)) {
        const gmailAction = action === "gmail_draft" || action === "gmail_send";
        const error = new Error(gmailAction
          ? `Grant Gmail ${action === "gmail_send" ? "send" : "draft creation"} permission in Connectors before preparing this action.`
          : "Grant Google file-creation access in Connectors before preparing a file.");
        error.code = gmailAction ? "GOOGLE_GMAIL_SCOPE_REQUIRED" : "GOOGLE_WRITE_SCOPE_REQUIRED";
        throw error;
      }
      await client.query(`UPDATE nish_google.write_proposals SET status='expired',payload_envelope='{}'::jsonb
        WHERE owner_user_id=$1 AND status='pending' AND expires_at <= $2`, [proposal.ownerUserId, createdAt]);
      const count = await client.query("SELECT count(*)::integer AS pending_count FROM nish_google.write_proposals WHERE owner_user_id=$1 AND status='pending'", [proposal.ownerUserId]);
      if (safeCount(count.rows[0]?.pending_count) >= 10) {
        const error = new Error("There are already 10 pending Google or Gmail approvals. Approve or cancel one before preparing another action.");
        error.code = "GOOGLE_APPROVAL_QUEUE_FULL";
        throw error;
      }
      const { rows } = await client.query(`INSERT INTO nish_google.write_proposals
        (id,owner_user_id,google_subject,action,target,payload_envelope,preview,status,created_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,'pending',$8,$9) RETURNING *`, [
        proposal.id || randomUUID(), proposal.ownerUserId, googleSubject, action, target,
        JSON.stringify(envelope), JSON.stringify(preview), createdAt, expiresAt,
      ]);
      await client.query("COMMIT");
      return mapWriteProposal(rows[0]);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async listPendingWriteProposals(ownerUserId, env, now = Date.now()) {
    const time = new Date(Number(now));
    await query(env, `UPDATE nish_google.write_proposals SET status='expired',payload_envelope='{}'::jsonb
      WHERE owner_user_id=$1 AND status='pending' AND expires_at <= $2`, [ownerUserId, time]);
    const { rows } = await query(env, `SELECT * FROM nish_google.write_proposals
      WHERE owner_user_id=$1 AND status='pending' AND expires_at > $2 ORDER BY created_at DESC LIMIT 10`, [ownerUserId, time]);
    return rows.map(mapWriteProposal);
  },

  async claimWriteProposal(ownerUserId, proposalId, now, env) {
    await ensureGoogleWorkspaceConnectorSchema(env);
    const client = await poolFor(env).connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query("SELECT * FROM nish_google.write_proposals WHERE owner_user_id=$1 AND id=$2 FOR UPDATE", [ownerUserId, proposalId]);
      const proposal = mapWriteProposal(rows[0]);
      if (!proposal) { await client.query("COMMIT"); return { proposal: null, reason: "not_found" }; }
      if (proposal.status !== "pending") { await client.query("COMMIT"); return { proposal, reason: proposal.status }; }
      if (new Date(proposal.expiresAt).getTime() <= Number(now)) {
        await client.query("UPDATE nish_google.write_proposals SET status='expired',payload_envelope='{}'::jsonb WHERE owner_user_id=$1 AND id=$2", [ownerUserId, proposalId]);
        await client.query("COMMIT");
        return { proposal: { ...proposal, status: "expired", payloadEnvelope: null }, reason: "expired" };
      }
      const { rows: claimedRows } = await client.query(`UPDATE nish_google.write_proposals SET status='executing',decided_at=$3
        WHERE owner_user_id=$1 AND id=$2 AND status='pending' RETURNING *`, [ownerUserId, proposalId, new Date(Number(now))]);
      await client.query("COMMIT");
      return { proposal: mapWriteProposal(claimedRows[0]), reason: "claimed" };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  },

  async cancelWriteProposal(ownerUserId, proposalId, env, now = Date.now()) {
    const decidedAt = new Date(Number(now));
    const { rows } = await query(env, `UPDATE nish_google.write_proposals SET status='cancelled',decided_at=$3,
      result_summary='Denied by the signed-in user; no Google or Gmail action was performed.',payload_envelope='{}'::jsonb
      WHERE owner_user_id=$1 AND id=$2 AND status='pending' RETURNING id`, [ownerUserId, proposalId, decidedAt]);
    return Boolean(rows[0]);
  },

  async finalizeWriteProposal(ownerUserId, proposalId, status, resultSummary, env, now = Date.now(), resultFile = null) {
    const nextStatus = status === "executed" ? "executed" : "failed";
    const summary = String(resultSummary || "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 300);
    const safeResultFile = nextStatus === "executed" ? mapWriteProposalResultFile(resultFile) : null;
    const finishedAt = new Date(Number(now));
    const { rows } = await query(env, `UPDATE nish_google.write_proposals SET status=$3,result_summary=$4,result_file=$5::jsonb,
      payload_envelope='{}'::jsonb,executed_at=$6 WHERE owner_user_id=$1 AND id=$2 AND status='executing' RETURNING id`,
    [ownerUserId, proposalId, nextStatus, summary, JSON.stringify(safeResultFile || {}), finishedAt]);
    return Boolean(rows[0]);
  },

  async consumeRateLimit(ownerUserId, bucket, maximum, windowMs, now, env) {
    const normalizedBucket = ["read", "write", "approval", "status", "oauth"].includes(bucket) ? bucket : "read";
    const time = new Date(Number(now));
    const { rows } = await query(env, `INSERT INTO nish_google.rate_limits(owner_user_id,bucket,window_started_at,request_count)
      VALUES($1,$2,$3,1)
      ON CONFLICT(owner_user_id,bucket) DO UPDATE SET
        window_started_at=CASE WHEN nish_google.rate_limits.window_started_at <= EXCLUDED.window_started_at - ($4 * interval '1 millisecond')
          THEN EXCLUDED.window_started_at ELSE nish_google.rate_limits.window_started_at END,
        request_count=CASE WHEN nish_google.rate_limits.window_started_at <= EXCLUDED.window_started_at - ($4 * interval '1 millisecond')
          THEN 1 ELSE nish_google.rate_limits.request_count+1 END
      RETURNING request_count,window_started_at`, [ownerUserId, normalizedBucket, time, windowMs]);
    const count = safeCount(rows[0]?.request_count);
    const windowStart = new Date(rows[0]?.window_started_at || time).getTime();
    return { allowed: count <= maximum, retryAfterSeconds: Math.max(1, Math.ceil((windowStart + windowMs - Number(now)) / 1_000)), count };
  },
});
