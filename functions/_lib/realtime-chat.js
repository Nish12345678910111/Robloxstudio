import { Pool } from "pg";

const root = globalThis;
const pools = root.__ncpRealtimeChatPools || (root.__ncpRealtimeChatPools = new Map());
const schemaRuns = root.__ncpRealtimeChatSchemaRuns || (root.__ncpRealtimeChatSchemaRuns = new Map());
const connectionString = env => String(env.AIVEN_DATABASE_URL || env.DATABASE_URL || "");

function getPool(env) {
  const raw = connectionString(env);
  if (!raw) throw new Error("Database is not configured");
  if (pools.has(raw)) return pools.get(raw);
  let cs = raw, ssl;
  try {
    const url = new URL(raw);
    const mode = url.searchParams.get("sslmode");
    if (mode) {
      url.searchParams.delete("sslmode");
      cs = url.toString();
      if (mode !== "disable") ssl = { rejectUnauthorized: !["require", "prefer", "allow"].includes(mode) };
    }
  } catch {}
  const p = new Pool({
    connectionString: cs, ...(ssl ? { ssl } : {}),
    max: 1, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10000,
    query_timeout: 12000, options: "-c idle_session_timeout=30s",
    application_name: "nishcloudphone-realtime-chat", allowExitOnIdle: true,
  });
  p.on("error", () => {});
  pools.set(raw, p);
  return p;
}

export async function chatQuery(env, sql, values = []) {
  return getPool(env).query(sql, values);
}

const DDL = [
  `CREATE TABLE IF NOT EXISTS realtime_chat_profiles (
    user_id UUID PRIMARY KEY REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    display_name TEXT,
    bio VARCHAR(240) NOT NULL DEFAULT '',
    avatar_color VARCHAR(24) NOT NULL DEFAULT '#5865f2',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind TEXT NOT NULL CHECK (kind IN ('direct','group')),
    dm_key TEXT UNIQUE,
    name VARCHAR(80),
    description VARCHAR(240) NOT NULL DEFAULT '',
    owner_id UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((kind='direct' AND dm_key IS NOT NULL) OR (kind='group' AND dm_key IS NULL))
  )`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_members (
    conversation_id UUID NOT NULL REFERENCES realtime_chat_conversations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (conversation_id,user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS realtime_chat_members_user_idx ON realtime_chat_members(user_id,joined_at DESC)`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES realtime_chat_conversations(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    content VARCHAR(4000) NOT NULL,
    reply_to_id UUID REFERENCES realtime_chat_messages(id) ON DELETE SET NULL,
    edited_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (length(content) > 0)
  )`,
  `CREATE INDEX IF NOT EXISTS realtime_chat_messages_conversation_idx ON realtime_chat_messages(conversation_id,created_at DESC,id DESC)`,
  `CREATE INDEX IF NOT EXISTS realtime_chat_messages_sender_idx ON realtime_chat_messages(sender_id,created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_reactions (
    message_id UUID NOT NULL REFERENCES realtime_chat_messages(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    emoji VARCHAR(16) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(message_id,user_id,emoji)
  )`,
  `CREATE INDEX IF NOT EXISTS realtime_chat_reactions_message_idx ON realtime_chat_reactions(message_id)`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_servers (id UUID PRIMARY KEY DEFAULT gen_random_uuid(),name VARCHAR(60) NOT NULL,description VARCHAR(240) NOT NULL DEFAULT '',icon_color VARCHAR(24) NOT NULL DEFAULT '#5865f2',owner_id UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,is_public BOOLEAN NOT NULL DEFAULT true,created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_server_members (server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','admin','member')),joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(server_id,user_id))`,
  `CREATE INDEX IF NOT EXISTS realtime_chat_server_members_user_idx ON realtime_chat_server_members(user_id,joined_at DESC)`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_channels (id UUID PRIMARY KEY DEFAULT gen_random_uuid(),server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,name VARCHAR(40) NOT NULL,channel_type TEXT NOT NULL DEFAULT 'text' CHECK(channel_type IN ('text','announcement')),topic VARCHAR(120) NOT NULL DEFAULT '',position INTEGER NOT NULL DEFAULT 0,created_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(server_id,name))`,
  `CREATE INDEX IF NOT EXISTS realtime_chat_channels_server_idx ON realtime_chat_channels(server_id,position,created_at)`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_server_messages (id UUID PRIMARY KEY DEFAULT gen_random_uuid(),server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,channel_id UUID NOT NULL REFERENCES realtime_chat_channels(id) ON DELETE CASCADE,sender_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,content VARCHAR(4000) NOT NULL,reply_to_id UUID REFERENCES realtime_chat_server_messages(id) ON DELETE SET NULL,edited_at TIMESTAMPTZ,deleted_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),CHECK(length(content)>0))`,
  `CREATE INDEX IF NOT EXISTS realtime_chat_server_messages_channel_idx ON realtime_chat_server_messages(channel_id,created_at DESC,id DESC)`,
  `CREATE INDEX IF NOT EXISTS realtime_chat_server_messages_sender_idx ON realtime_chat_server_messages(sender_id,created_at DESC)`,
  `ALTER TABLE realtime_chat_servers ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE realtime_chat_server_members ADD COLUMN IF NOT EXISTS nickname VARCHAR(32)`,
  `ALTER TABLE realtime_chat_server_members ADD COLUMN IF NOT EXISTS is_shadowbanned BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE realtime_chat_server_members ADD COLUMN IF NOT EXISTS timed_out_until TIMESTAMPTZ`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(server_id,name)
  )`,
  `ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS description VARCHAR(240) NOT NULL DEFAULT ''`,
  `ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES realtime_chat_categories(id) ON DELETE SET NULL`,
  `ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS is_nsfw BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS slow_mode_seconds INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_channel_members (
    channel_id UUID NOT NULL REFERENCES realtime_chat_channels(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    added_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(channel_id,user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_server_bans (
    server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    banned_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
    reason VARCHAR(300) NOT NULL DEFAULT '',
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(server_id,user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS realtime_chat_server_bans_server_idx ON realtime_chat_server_bans(server_id,created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
    created_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
    code_hash TEXT NOT NULL UNIQUE,
    max_uses INTEGER CHECK(max_uses IS NULL OR max_uses>0),
    uses INTEGER NOT NULL DEFAULT 0 CHECK(uses>=0),
    expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    target_id UUID,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS realtime_chat_audit_logs_server_idx ON realtime_chat_audit_logs(server_id,created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_dm_bookmarks (
    user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    message_id UUID NOT NULL REFERENCES realtime_chat_messages(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id,message_id)
  )`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_server_bookmarks (
    user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    message_id UUID NOT NULL REFERENCES realtime_chat_server_messages(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id,message_id)
  )`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_dm_drafts (
    user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES realtime_chat_conversations(id) ON DELETE CASCADE,
    content VARCHAR(4000) NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id,conversation_id)
  )`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_channel_drafts (
    user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    channel_id UUID NOT NULL REFERENCES realtime_chat_channels(id) ON DELETE CASCADE,
    content VARCHAR(4000) NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id,channel_id)
  )`,
  `CREATE TABLE IF NOT EXISTS realtime_chat_notification_overrides (
    user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
    channel_id UUID NOT NULL REFERENCES realtime_chat_channels(id) ON DELETE CASCADE,
    mode TEXT NOT NULL DEFAULT 'all' CHECK(mode IN ('all','mentions','nothing')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id,channel_id)
  )`
];

export async function ensureRealtimeChatSchema(env) {
  const raw = connectionString(env);
  if (!raw) throw new Error("Database is not configured");
  if (schemaRuns.has(raw)) return schemaRuns.get(raw);
  const ready = (async () => {
    // Existing account rows are used only for identity/authentication. All
    // chat content and conversation state lives in the isolated tables here.
    const { ensureSchema } = await import("./db.js");
    await ensureSchema(env);
    const client = await getPool(env).connect();
    try {
      await client.query("SET lock_timeout='4s'");
      for (const sql of DDL) await client.query(sql);
    } finally { client.release(); }
  })();
  schemaRuns.set(raw, ready);
  try { await ready; }
  catch (error) { if (schemaRuns.get(raw) === ready) schemaRuns.delete(raw); throw error; }
}

export function safeChatUser(row) {
  if (!row) return null;
  return {
    numericId: Number(row.numeric_id),
    username: row.username,
    name: row.display_name || row.name || row.username,
    bio: row.bio || "",
    avatarColor: row.avatar_color || "#5865f2",
    online: Boolean(row.online),
    lastSeenAt: row.last_seen_at || null,
  };
}
