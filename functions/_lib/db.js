import { Pool } from "pg";
import { hashPassword } from "./passwords.js";
import { safeDatabaseErrorDetails } from "./db-diagnostics.js";

const root = globalThis;
const pools = root.__ncpPagesPools || (root.__ncpPagesPools = new Map());
const schemaRuns = root.__ncpPagesSchemaRuns || (root.__ncpPagesSchemaRuns = new Map());
const dbUrl = env => String(env.AIVEN_DATABASE_URL || env.DATABASE_URL || "");
export const dbConfigured = env => Boolean(dbUrl(env));

// Include only the routable endpoint in server-side diagnostics. Never log the
// username, password, database name, query parameters, or full connection URL.
export function safeDatabaseTarget(env) {
  try {
    const url = new URL(dbUrl(env));
    if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("unsupported database URL");
    return { databaseHost: url.hostname || "not-provided", databasePort: url.port || "5432" };
  } catch {
    return { databaseHost: "unparseable", databasePort: "unparseable" };
  }
}

function pool(env) {
  const cs = dbUrl(env);
  if (!cs) throw new Error("Database is not configured");
  if (pools.has(cs)) return pools.get(cs);
  let connectionString = cs, ssl;
  try {
    const url = new URL(cs);
    const mode = url.searchParams.get("sslmode");
    if (mode) {
      url.searchParams.delete("sslmode");
      connectionString = url.toString();
      if (mode !== "disable") ssl = { rejectUnauthorized: !["require", "prefer", "allow"].includes(mode) };
    }
  } catch {}
  const p = new Pool({
    connectionString, ...(ssl ? { ssl } : {}),
    max: 1, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10000,
    query_timeout: 12000,
    // Workers may suspend idle timers; expire server-side sessions promptly so
    // abandoned isolates do not accumulate idle PostgreSQL backends.
    options: "-c idle_session_timeout=30s",
    application_name: "nishcloudphone-pages", allowExitOnIdle: true,
  });
  p.on("error", error => {
    console.error("[nishcloudphone db]", "idle pool client error", safeDatabaseErrorDetails(error));
  });
  pools.set(cs, p);
  return p;
}

const CONNECTION_ERRORS = new Set(["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "ENOTFOUND", "57P01", "57P02", "57P03", "08000", "08003", "08006", "08001", "53300"]);
function isConnectionError(error) {
  if (!error) return false;
  if (CONNECTION_ERRORS.has(error.code)) return true;
  const message = String(error.message || "").toLowerCase();
  return [
    "connection terminated", "connection timeout", "server closed the connection",
    "too many clients", "socket hang up", "econnreset", "proxy request failed",
    "cannot connect to the specified address",
  ].some(part => message.includes(part));
}
async function resetPool(env) {
  const cs = dbUrl(env), old = pools.get(cs);
  pools.delete(cs);
  if (old) { try { await old.end(); } catch {} }
}

// Retry one idempotent operation after a dropped PostgreSQL connection. Never
// use this for arbitrary writes unless their conflict handling makes replay safe.
export async function retryConnectionOnce(operation, onRetry) {
  try { return await operation(); }
  catch (error) {
    if (!isConnectionError(error)) throw error;
    console.warn("[nishcloudphone db]", "retrying idempotent operation after connection failure", safeDatabaseErrorDetails(error));
    await onRetry?.(error);
    await new Promise(resolve => setTimeout(resolve, 250));
    return operation();
  }
}

// A connection can fail after PostgreSQL has committed a mutation but before
// the client receives its response. Retry only read-only statements; replaying
// INSERT/UPDATE/DELETE could duplicate or undo a successful operation.
const READ_ONLY_SQL = /^\s*(?:SELECT|SHOW|VALUES)\b/i;
async function query(env, sql, params = []) {
  const attempts = READ_ONLY_SQL.test(sql) ? 3 : 1;
  let last;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { return await pool(env).query(sql, params); }
    catch (error) {
      last = error;
      if (!isConnectionError(error)) throw error;
      console.warn("[nishcloudphone db]", "query connection failed; resetting pool", safeDatabaseErrorDetails(error));
      await resetPool(env);
      if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw last;
}

export async function chatQuery(env, sql, params = []) {
  return query(env, sql, params);
}

export async function chatTransaction(env, operation) {
  const client = await pool(env).connect();
  let inTransaction = false, releaseError;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    const result = await operation(client);
    await client.query("COMMIT");
    inTransaction = false;
    return result;
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release(releaseError);
  }
}

const DDL = [
  `CREATE TABLE IF NOT EXISTS users_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_login_at TIMESTAMPTZ)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_cloudphone_username_lower_idx ON users_cloudphone (lower(username))`,
  `CREATE TABLE IF NOT EXISTS phones_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), phone_id TEXT NOT NULL UNIQUE,
      run_id BIGINT, owner_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'starting', edition TEXT NOT NULL DEFAULT 'android11',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), deleted_at TIMESTAMPTZ)`,
  `CREATE INDEX IF NOT EXISTS phones_cloudphone_owner_idx ON phones_cloudphone(owner_id, deleted_at)`,
  `CREATE INDEX IF NOT EXISTS phones_cloudphone_run_idx ON phones_cloudphone(run_id)`,
  `ALTER TABLE phones_cloudphone ADD COLUMN IF NOT EXISTS viewer_url TEXT`,
  `ALTER TABLE phones_cloudphone ADD COLUMN IF NOT EXISTS tunnel_url TEXT`,
  `ALTER TABLE phones_cloudphone ADD COLUMN IF NOT EXISTS phone_password TEXT`,
  `ALTER TABLE users_cloudphone ADD COLUMN IF NOT EXISTS signup_ip TEXT`,
  `ALTER TABLE users_cloudphone ADD COLUMN IF NOT EXISTS last_ip TEXT`,
  `CREATE TABLE IF NOT EXISTS chat_friendships_cloudphone (
      user_a UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      user_b UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_a, user_b),
      CHECK (user_a < user_b)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_friend_requests_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sender_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      receiver_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','cancelled')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (sender_id <> receiver_id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS chat_friend_requests_pending_pair_idx
      ON chat_friend_requests_cloudphone (LEAST(sender_id, receiver_id), GREATEST(sender_id, receiver_id))
      WHERE status = 'pending'`,
  `CREATE INDEX IF NOT EXISTS chat_friend_requests_inbox_idx
      ON chat_friend_requests_cloudphone (receiver_id, created_at DESC) WHERE status = 'pending'`,
  `CREATE TABLE IF NOT EXISTS chat_conversations_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      kind TEXT NOT NULL CHECK (kind IN ('direct','group')),
      name TEXT,
      topic TEXT CHECK (topic IS NULL OR length(topic) <= 200),
      direct_key TEXT UNIQUE,
      created_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK ((kind = 'direct' AND direct_key IS NOT NULL) OR (kind = 'group' AND direct_key IS NULL))
  )`,
  `ALTER TABLE chat_conversations_cloudphone ADD COLUMN IF NOT EXISTS topic TEXT`,
  `CREATE TABLE IF NOT EXISTS chat_conversation_members_cloudphone (
      conversation_id UUID NOT NULL REFERENCES chat_conversations_cloudphone(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
      request_state TEXT NOT NULL DEFAULT 'accepted' CHECK (request_state IN ('accepted','pending','declined')),
      last_read_at TIMESTAMPTZ,
      hidden_at TIMESTAMPTZ,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (conversation_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS chat_conversation_members_user_idx
      ON chat_conversation_members_cloudphone (user_id, request_state, hidden_at)`,
  `CREATE TABLE IF NOT EXISTS chat_messages_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      conversation_id UUID NOT NULL REFERENCES chat_conversations_cloudphone(id) ON DELETE CASCADE,
      sender_id UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
      body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      reply_to_id UUID REFERENCES chat_messages_cloudphone(id) ON DELETE SET NULL,
      edited_at TIMESTAMPTZ,
      is_pinned BOOLEAN NOT NULL DEFAULT false,
      pinned_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
      pinned_at TIMESTAMPTZ
  )`,
  `ALTER TABLE chat_messages_cloudphone ADD COLUMN IF NOT EXISTS reply_to_id UUID REFERENCES chat_messages_cloudphone(id) ON DELETE SET NULL`,
  `ALTER TABLE chat_messages_cloudphone ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ`,
  `ALTER TABLE chat_messages_cloudphone ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE chat_messages_cloudphone ADD COLUMN IF NOT EXISTS pinned_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL`,
  `ALTER TABLE chat_messages_cloudphone ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS chat_messages_conversation_created_idx
      ON chat_messages_cloudphone (conversation_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS chat_messages_pinned_idx
      ON chat_messages_cloudphone (conversation_id, pinned_at DESC) WHERE is_pinned`,
  `CREATE INDEX IF NOT EXISTS chat_messages_search_idx
      ON chat_messages_cloudphone USING GIN (to_tsvector('simple', body))`,
  `CREATE TABLE IF NOT EXISTS chat_message_reactions_cloudphone (
      message_id UUID NOT NULL REFERENCES chat_messages_cloudphone(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL CHECK (length(emoji) BETWEEN 1 AND 16),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (message_id, user_id, emoji)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_message_mentions_cloudphone (
      message_id UUID NOT NULL REFERENCES chat_messages_cloudphone(id) ON DELETE CASCADE,
      conversation_id UUID NOT NULL REFERENCES chat_conversations_cloudphone(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (message_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS chat_message_mentions_unread_idx
      ON chat_message_mentions_cloudphone (user_id, conversation_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS chat_message_edits_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      message_id UUID NOT NULL REFERENCES chat_messages_cloudphone(id) ON DELETE CASCADE,
      editor_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      previous_body TEXT NOT NULL,
      edited_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS chat_presence_cloudphone (
      user_id UUID PRIMARY KEY REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online','idle','dnd')),
      is_invisible BOOLEAN NOT NULL DEFAULT false,
      custom_status TEXT CHECK (custom_status IS NULL OR length(custom_status) <= 80),
      custom_status_emoji TEXT CHECK (custom_status_emoji IS NULL OR length(custom_status_emoji) <= 8),
      custom_status_expires_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE chat_presence_cloudphone ADD COLUMN IF NOT EXISTS is_invisible BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE chat_presence_cloudphone ADD COLUMN IF NOT EXISTS custom_status_emoji TEXT`,
  `ALTER TABLE chat_presence_cloudphone ADD COLUMN IF NOT EXISTS custom_status_expires_at TIMESTAMPTZ`,
  `DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_class WHERE oid=to_regclass('chat_presence_cloudphone') AND relpersistence='u') THEN
          ALTER TABLE chat_presence_cloudphone SET LOGGED;
      END IF;
  END $$`,
  `CREATE TABLE IF NOT EXISTS chat_typing_cloudphone (
      conversation_id UUID NOT NULL REFERENCES chat_conversations_cloudphone(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (conversation_id, user_id)
  )`,
  `DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_class WHERE oid=to_regclass('chat_typing_cloudphone') AND relpersistence='u') THEN
          ALTER TABLE chat_typing_cloudphone SET LOGGED;
      END IF;
  END $$`,
  `CREATE INDEX IF NOT EXISTS chat_typing_updated_idx
      ON chat_typing_cloudphone (updated_at)`,
  `CREATE INDEX IF NOT EXISTS chat_message_edits_message_idx
      ON chat_message_edits_cloudphone (message_id, edited_at DESC)`,
  `CREATE INDEX IF NOT EXISTS chat_message_reactions_user_idx
      ON chat_message_reactions_cloudphone (user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS chat_blocks_cloudphone (
      blocker_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      blocked_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (blocker_id, blocked_id),
      CHECK (blocker_id <> blocked_id)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_servers_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
      description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
      vanity_slug TEXT UNIQUE,
      is_public BOOLEAN NOT NULL DEFAULT true,
      is_locked BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS chat_servers_discovery_idx ON chat_servers_cloudphone (is_public, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS chat_server_members_cloudphone (
      server_id UUID NOT NULL REFERENCES chat_servers_cloudphone(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      nickname TEXT CHECK (nickname IS NULL OR length(nickname) <= 32),
      accepted_rules_at TIMESTAMPTZ,
      is_shadowbanned BOOLEAN NOT NULL DEFAULT false,
      timed_out_until TIMESTAMPTZ,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (server_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS chat_server_members_user_idx ON chat_server_members_cloudphone (user_id, joined_at DESC)`,
  `CREATE TABLE IF NOT EXISTS chat_server_bans_cloudphone (
      server_id UUID NOT NULL REFERENCES chat_servers_cloudphone(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      banned_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
      reason TEXT NOT NULL DEFAULT '' CHECK (length(reason) <= 300),
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (server_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS chat_server_bans_server_idx ON chat_server_bans_cloudphone (server_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS chat_server_roles_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      server_id UUID NOT NULL REFERENCES chat_servers_cloudphone(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 32),
      color TEXT NOT NULL DEFAULT '#9b8cff' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
      position INTEGER NOT NULL DEFAULT 0,
      permission_mask BIGINT NOT NULL DEFAULT 3 CHECK (permission_mask >= 0),
      is_default BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (server_id, name),
      UNIQUE (server_id, id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS chat_server_default_role_idx ON chat_server_roles_cloudphone (server_id) WHERE is_default`,
  `CREATE TABLE IF NOT EXISTS chat_server_member_roles_cloudphone (
      server_id UUID NOT NULL,
      user_id UUID NOT NULL,
      role_id UUID NOT NULL,
      assigned_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (server_id, user_id, role_id),
      FOREIGN KEY (server_id, user_id) REFERENCES chat_server_members_cloudphone(server_id, user_id) ON DELETE CASCADE,
      FOREIGN KEY (server_id, role_id) REFERENCES chat_server_roles_cloudphone(server_id, id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS chat_server_member_roles_user_idx ON chat_server_member_roles_cloudphone (server_id, user_id, expires_at)`,
  `CREATE TABLE IF NOT EXISTS chat_server_categories_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      server_id UUID NOT NULL REFERENCES chat_servers_cloudphone(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (server_id, name),
      UNIQUE (server_id, id)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_channels_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      server_id UUID NOT NULL REFERENCES chat_servers_cloudphone(id) ON DELETE CASCADE,
      conversation_id UUID NOT NULL UNIQUE REFERENCES chat_conversations_cloudphone(id) ON DELETE CASCADE,
      category_id UUID REFERENCES chat_server_categories_cloudphone(id) ON DELETE SET NULL,
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
      description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 300),
      channel_type TEXT NOT NULL DEFAULT 'text' CHECK (channel_type IN ('text','announcement','forum','voice','stage')),
      position INTEGER NOT NULL DEFAULT 0,
      is_private BOOLEAN NOT NULL DEFAULT false,
      is_nsfw BOOLEAN NOT NULL DEFAULT false,
      slow_mode_seconds INTEGER NOT NULL DEFAULT 0 CHECK (slow_mode_seconds BETWEEN 0 AND 21600),
      message_ttl_seconds INTEGER NOT NULL DEFAULT 0 CHECK (message_ttl_seconds BETWEEN 0 AND 31536000),
      is_locked BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (server_id, name)
  )`,
  `CREATE INDEX IF NOT EXISTS chat_channels_server_position_idx ON chat_channels_cloudphone (server_id, category_id, position)`,
  `CREATE INDEX IF NOT EXISTS chat_channels_conversation_idx ON chat_channels_cloudphone (conversation_id)`,
  `CREATE TABLE IF NOT EXISTS chat_channel_role_overrides_cloudphone (
      channel_id UUID NOT NULL REFERENCES chat_channels_cloudphone(id) ON DELETE CASCADE,
      role_id UUID NOT NULL REFERENCES chat_server_roles_cloudphone(id) ON DELETE CASCADE,
      allow_mask BIGINT NOT NULL DEFAULT 0 CHECK (allow_mask >= 0),
      deny_mask BIGINT NOT NULL DEFAULT 0 CHECK (deny_mask >= 0),
      PRIMARY KEY (channel_id, role_id)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_server_invites_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      server_id UUID NOT NULL REFERENCES chat_servers_cloudphone(id) ON DELETE CASCADE,
      creator_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL UNIQUE,
      max_uses INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
      uses INTEGER NOT NULL DEFAULT 0 CHECK (uses >= 0),
      expires_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS chat_server_invites_server_idx ON chat_server_invites_cloudphone (server_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS chat_server_templates_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
      snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
      is_public BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS chat_server_folders_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (user_id, name),
      UNIQUE (user_id, id)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_server_folder_members_cloudphone (
      user_id UUID NOT NULL,
      folder_id UUID NOT NULL,
      server_id UUID NOT NULL REFERENCES chat_servers_cloudphone(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, server_id),
      FOREIGN KEY (user_id, folder_id) REFERENCES chat_server_folders_cloudphone(user_id, id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS chat_server_audit_logs_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      server_id UUID NOT NULL REFERENCES chat_servers_cloudphone(id) ON DELETE CASCADE,
      actor_id UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      target_id UUID,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS chat_server_audit_logs_server_idx ON chat_server_audit_logs_cloudphone (server_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS chat_user_profiles_cloudphone (
      user_id UUID PRIMARY KEY REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      bio TEXT NOT NULL DEFAULT '' CHECK (length(bio) <= 300),
      pronouns TEXT NOT NULL DEFAULT '' CHECK (length(pronouns) <= 40),
      accent_color TEXT NOT NULL DEFAULT '#8f83ff' CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
      birth_month SMALLINT CHECK (birth_month BETWEEN 1 AND 12),
      birth_day SMALLINT CHECK (birth_day BETWEEN 1 AND 31),
      visibility TEXT NOT NULL DEFAULT 'friends' CHECK (visibility IN ('public','friends','private')),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS chat_friend_aliases_cloudphone (
      owner_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      friend_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      alias TEXT NOT NULL CHECK (length(alias) BETWEEN 1 AND 40),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (owner_id, friend_id),
      CHECK (owner_id <> friend_id)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_user_notes_cloudphone (
      owner_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      target_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (owner_id, target_id),
      CHECK (owner_id <> target_id)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_notification_overrides_cloudphone (
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      conversation_id UUID NOT NULL REFERENCES chat_conversations_cloudphone(id) ON DELETE CASCADE,
      mode TEXT NOT NULL DEFAULT 'all' CHECK (mode IN ('all','mentions','nothing')),
      muted_until TIMESTAMPTZ,
      PRIMARY KEY (user_id, conversation_id)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_message_bookmarks_cloudphone (
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      message_id UUID NOT NULL REFERENCES chat_messages_cloudphone(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, message_id)
  )`,
  `CREATE INDEX IF NOT EXISTS chat_message_bookmarks_user_idx
      ON chat_message_bookmarks_cloudphone (user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS chat_message_drafts_cloudphone (
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      conversation_id UUID NOT NULL REFERENCES chat_conversations_cloudphone(id) ON DELETE CASCADE,
      body TEXT NOT NULL CHECK (length(body) <= 2000),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, conversation_id)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_search_history_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      query TEXT NOT NULL CHECK (length(query) <= 250),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS chat_search_history_user_idx ON chat_search_history_cloudphone (user_id, created_at DESC)`,
];

export async function dbHealth(env) {
  if (!dbConfigured(env)) return { ok: false, code: "no-env", codeKind: "configuration" };
  try { await query(env, "SELECT 1"); return { ok: true, code: null, codeKind: null }; }
  catch (error) {
    const details = safeDatabaseErrorDetails(error);
    return { ok: false, code: details.code, codeKind: details.codeKind, classification: details.classification };
  }
}

async function initializeSchema(env) {
  const client = await pool(env).connect();
  let releaseError;
  try {
    await client.query("SET lock_timeout = '4s'");
    for (const sql of DDL) await client.query(sql);
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    throw error;
  } finally { client.release(releaseError); }
  await ensureAdmin(env);
  await query(env, "SELECT 1 FROM phones_cloudphone LIMIT 1");
}

export async function ensureSchema(env) {
  const cs = dbUrl(env);
  if (!cs) throw new Error("Database is not configured");
  if (schemaRuns.has(cs)) return schemaRuns.get(cs);

  // DDL is idempotent; a brief Aiven restart/OOM disconnect can safely retry
  // once with a fresh pool instead of failing the user's first login attempt.
  const ready = retryConnectionOnce(() => initializeSchema(env), () => resetPool(env));
  schemaRuns.set(cs, ready);
  try { await ready; }
  catch (error) {
    if (schemaRuns.get(cs) === ready) schemaRuns.delete(cs);
    throw error;
  }
  return ready;
}

export async function ensureAdmin(env) {
  const password = String(env.ADMIN_PASSWORD || "");
  if (!password) return;
  const existing = await findUser("admin", env);
  if (existing) return;
  const passwordHash = await hashPassword(password);
  await query(env,
    `INSERT INTO users_cloudphone (name, username, password_hash, role) VALUES ('Administrator','admin',$1,'admin') ON CONFLICT (username) DO NOTHING`,
    [passwordHash]);
}

// Serialize registrations by IP inside Postgres so two concurrent requests
// cannot both pass the one-signup-per-IP/30-day rule.
export async function createUser(name, username, password, ip, env) {
  if (ip) {
    const { rows } = await query(env,
      `SELECT 1 FROM users_cloudphone WHERE signup_ip=$1 AND created_at > now()-interval '30 days' LIMIT 1`, [ip]);
    if (rows.length) return { blockedByIp: true };
  }
  const passwordHash = await hashPassword(password);
  const client = await pool(env).connect();
  let inTransaction = false, releaseError;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    if (ip) {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`ncp-signup:${ip}`]);
      const { rows } = await client.query(
        `SELECT 1 FROM users_cloudphone WHERE signup_ip=$1 AND created_at > now()-interval '30 days' LIMIT 1`, [ip]);
      if (rows.length) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return { blockedByIp: true };
      }
    }
    let result;
    try {
      result = await client.query(
        `INSERT INTO users_cloudphone (name, username, password_hash, signup_ip, last_ip) VALUES ($1,$2,$3,$4,$4) RETURNING id,name,username,role`,
        [name, username, passwordHash, ip || null]);
    } catch (error) {
      if (error.code === "23505") {
        await client.query("ROLLBACK");
        inTransaction = false;
        return { usernameTaken: true };
      }
      throw error;
    }
    await client.query("COMMIT");
    inTransaction = false;
    return result.rows[0];
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function findUser(username, env) {
  const { rows } = await query(env, `SELECT * FROM users_cloudphone WHERE lower(username)=lower($1) LIMIT 1`, [username]);
  return rows[0] || null;
}
export async function findUserById(id, env) {
  const { rows } = await query(env, `SELECT id,name,username,role FROM users_cloudphone WHERE id=$1 LIMIT 1`, [id]);
  return rows[0] || null;
}

export async function touchLogin(id, env) { return query(env, `UPDATE users_cloudphone SET last_login_at=now() WHERE id=$1`, [id]); }
export async function saveLastIp(id, ip, env) { return query(env, `UPDATE users_cloudphone SET last_ip=$2 WHERE id=$1`, [id, ip]); }
export async function deleteUserAccount(id, env) { return query(env, `DELETE FROM users_cloudphone WHERE id=$1`, [id]); }

// The user row lock makes the 5-phone cap atomic across concurrent requests.
export async function createPhoneRow(ownerId, phoneId, edition, env, maxActive = null) {
  const client = await pool(env).connect();
  let inTransaction = false, releaseError;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    await client.query(`SELECT id FROM users_cloudphone WHERE id=$1 FOR UPDATE`, [ownerId]);
    if (maxActive !== null) {
      const { rows } = await client.query(
        `SELECT count(*)::int AS c FROM phones_cloudphone WHERE owner_id=$1 AND deleted_at IS NULL AND status <> 'busy'`, [ownerId]);
      if (rows[0].c >= maxActive) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return null;
      }
    }
    const { rows } = await client.query(
      `INSERT INTO phones_cloudphone (owner_id,phone_id,edition) VALUES ($1,$2,$3) RETURNING *`, [ownerId, phoneId, edition]);
    await client.query("COMMIT");
    inTransaction = false;
    return rows[0];
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function listPhoneRows(user, env) {
  const { rows } = user.role === "admin"
    ? await query(env, `SELECT p.*,u.username AS owner_username FROM phones_cloudphone p LEFT JOIN users_cloudphone u ON u.id=p.owner_id WHERE p.deleted_at IS NULL ORDER BY p.created_at DESC`)
    : await query(env, `SELECT p.*,u.username AS owner_username FROM phones_cloudphone p LEFT JOIN users_cloudphone u ON u.id=p.owner_id WHERE p.deleted_at IS NULL AND p.owner_id=$1 ORDER BY p.created_at DESC`, [user.id]);
  return rows;
}
export async function listOwnerPhoneRows(ownerId, env) {
  const { rows } = await query(env,
    `SELECT p.*,u.username AS owner_username FROM phones_cloudphone p JOIN users_cloudphone u ON u.id=p.owner_id WHERE p.owner_id=$1 ORDER BY p.created_at DESC`, [ownerId]);
  return rows;
}
export async function linkRun(phoneId, runId, status, env) {
  return query(env, `UPDATE phones_cloudphone SET run_id=COALESCE(run_id,$2),status=$3,updated_at=now() WHERE phone_id=$1 AND deleted_at IS NULL`, [phoneId, runId || null, status]);
}
export async function getPhoneRowById(phoneId, env) {
  const { rows } = await query(env, `SELECT * FROM phones_cloudphone WHERE phone_id=$1 AND deleted_at IS NULL LIMIT 1`, [phoneId]);
  return rows[0] || null;
}
export async function getPhoneByRun(runId, env) {
  const { rows } = await query(env, `SELECT * FROM phones_cloudphone WHERE run_id=$1 AND deleted_at IS NULL LIMIT 1`, [runId]);
  return rows[0] || null;
}
export async function deletePhoneRow(phoneId, env) { return query(env, `DELETE FROM phones_cloudphone WHERE phone_id=$1`, [phoneId]); }
export async function markPhoneDeletedByRun(runId, env) { return query(env, `DELETE FROM phones_cloudphone WHERE run_id=$1`, [runId]); }
export async function getPhoneForUser(user, id, env) {
  const { rows } = await query(env,
    `SELECT p.*,u.username AS owner_username FROM phones_cloudphone p LEFT JOIN users_cloudphone u ON u.id=p.owner_id
     WHERE p.deleted_at IS NULL AND (p.phone_id=$1 OR p.run_id::text=$1) AND ($2 OR p.owner_id=$3) LIMIT 1`,
    [id, user.role === "admin", user.id]);
  return rows[0] || null;
}
export async function setPhoneStatus(phoneId, status, env) {
  return query(env, `UPDATE phones_cloudphone SET status=$2,updated_at=now() WHERE phone_id=$1`, [phoneId, status]);
}
