-- Isolated realtime chat storage. Identity still references users_cloudphone.
CREATE TABLE IF NOT EXISTS realtime_chat_profiles (
  user_id UUID PRIMARY KEY REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  display_name TEXT, bio VARCHAR(240) NOT NULL DEFAULT '',
  avatar_color VARCHAR(24) NOT NULL DEFAULT '#5865f2',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS realtime_chat_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), kind TEXT NOT NULL CHECK (kind IN ('direct','group')),
  dm_key TEXT UNIQUE, name VARCHAR(80), description VARCHAR(240) NOT NULL DEFAULT '',
  owner_id UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind='direct' AND dm_key IS NOT NULL) OR (kind='group' AND dm_key IS NULL))
);
CREATE TABLE IF NOT EXISTS realtime_chat_members (
  conversation_id UUID NOT NULL REFERENCES realtime_chat_conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(conversation_id,user_id)
);
CREATE INDEX IF NOT EXISTS realtime_chat_members_user_idx ON realtime_chat_members(user_id,joined_at DESC);
CREATE TABLE IF NOT EXISTS realtime_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES realtime_chat_conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  content VARCHAR(4000) NOT NULL,
  reply_to_id UUID REFERENCES realtime_chat_messages(id) ON DELETE SET NULL,
  edited_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), CHECK (length(content)>0)
);
CREATE INDEX IF NOT EXISTS realtime_chat_messages_conversation_idx ON realtime_chat_messages(conversation_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS realtime_chat_messages_sender_idx ON realtime_chat_messages(sender_id,created_at DESC);
CREATE TABLE IF NOT EXISTS realtime_chat_reactions (
  message_id UUID NOT NULL REFERENCES realtime_chat_messages(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  emoji VARCHAR(16) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(message_id,user_id,emoji)
);
CREATE INDEX IF NOT EXISTS realtime_chat_reactions_message_idx ON realtime_chat_reactions(message_id);
CREATE TABLE IF NOT EXISTS realtime_chat_servers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR(60) NOT NULL,
  description VARCHAR(240) NOT NULL DEFAULT '', icon_color VARCHAR(24) NOT NULL DEFAULT '#5865f2',
  owner_id UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
  is_public BOOLEAN NOT NULL DEFAULT true, is_locked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS realtime_chat_server_members (
  server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','admin','member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(), nickname VARCHAR(32),
  is_shadowbanned BOOLEAN NOT NULL DEFAULT false, timed_out_until TIMESTAMPTZ,
  PRIMARY KEY(server_id,user_id)
);
CREATE INDEX IF NOT EXISTS realtime_chat_server_members_user_idx ON realtime_chat_server_members(user_id,joined_at DESC);
CREATE TABLE IF NOT EXISTS realtime_chat_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
  name VARCHAR(60) NOT NULL, position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(server_id,name)
);
CREATE TABLE IF NOT EXISTS realtime_chat_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
  category_id UUID REFERENCES realtime_chat_categories(id) ON DELETE SET NULL,
  name VARCHAR(40) NOT NULL,
  channel_type TEXT NOT NULL DEFAULT 'text' CHECK(channel_type IN ('text','announcement')),
  topic VARCHAR(120) NOT NULL DEFAULT '', description VARCHAR(240) NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0, is_private BOOLEAN NOT NULL DEFAULT false,
  is_nsfw BOOLEAN NOT NULL DEFAULT false, slow_mode_seconds INTEGER NOT NULL DEFAULT 0,
  is_locked BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(server_id,name)
);
CREATE INDEX IF NOT EXISTS realtime_chat_channels_server_idx ON realtime_chat_channels(server_id,position,created_at);
CREATE TABLE IF NOT EXISTS realtime_chat_channel_members (
  channel_id UUID NOT NULL REFERENCES realtime_chat_channels(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  added_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(channel_id,user_id)
);
CREATE TABLE IF NOT EXISTS realtime_chat_server_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
  channel_id UUID NOT NULL REFERENCES realtime_chat_channels(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  content VARCHAR(4000) NOT NULL,
  reply_to_id UUID REFERENCES realtime_chat_server_messages(id) ON DELETE SET NULL,
  edited_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), CHECK(length(content)>0)
);
CREATE INDEX IF NOT EXISTS realtime_chat_server_messages_channel_idx ON realtime_chat_server_messages(channel_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS realtime_chat_server_messages_sender_idx ON realtime_chat_server_messages(sender_id,created_at DESC);
CREATE TABLE IF NOT EXISTS realtime_chat_server_bans (
  server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  banned_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
  reason VARCHAR(300) NOT NULL DEFAULT '', expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(server_id,user_id)
);
CREATE INDEX IF NOT EXISTS realtime_chat_server_bans_server_idx ON realtime_chat_server_bans(server_id,created_at DESC);
CREATE TABLE IF NOT EXISTS realtime_chat_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
  code_hash TEXT NOT NULL UNIQUE, max_uses INTEGER CHECK(max_uses IS NULL OR max_uses>0),
  uses INTEGER NOT NULL DEFAULT 0 CHECK(uses>=0), expires_at TIMESTAMPTZ, revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS realtime_chat_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id UUID NOT NULL REFERENCES realtime_chat_servers(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
  action TEXT NOT NULL, target_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS realtime_chat_audit_logs_server_idx ON realtime_chat_audit_logs(server_id,created_at DESC);
CREATE TABLE IF NOT EXISTS realtime_chat_dm_bookmarks (
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES realtime_chat_messages(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(user_id,message_id)
);
CREATE TABLE IF NOT EXISTS realtime_chat_server_bookmarks (
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES realtime_chat_server_messages(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(user_id,message_id)
);
CREATE TABLE IF NOT EXISTS realtime_chat_dm_drafts (
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES realtime_chat_conversations(id) ON DELETE CASCADE,
  content VARCHAR(4000) NOT NULL DEFAULT '', updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,conversation_id)
);
CREATE TABLE IF NOT EXISTS realtime_chat_channel_drafts (
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  channel_id UUID NOT NULL REFERENCES realtime_chat_channels(id) ON DELETE CASCADE,
  content VARCHAR(4000) NOT NULL DEFAULT '', updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,channel_id)
);
CREATE TABLE IF NOT EXISTS realtime_chat_notification_overrides (
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  channel_id UUID NOT NULL REFERENCES realtime_chat_channels(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'all' CHECK(mode IN ('all','mentions','nothing')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(user_id,channel_id)
);
-- Idempotent upgrades for installations created before these controls.
ALTER TABLE realtime_chat_servers ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE realtime_chat_server_members ADD COLUMN IF NOT EXISTS nickname VARCHAR(32);
ALTER TABLE realtime_chat_server_members ADD COLUMN IF NOT EXISTS is_shadowbanned BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE realtime_chat_server_members ADD COLUMN IF NOT EXISTS timed_out_until TIMESTAMPTZ;
ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS description VARCHAR(240) NOT NULL DEFAULT '';
ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES realtime_chat_categories(id) ON DELETE SET NULL;
ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS is_nsfw BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS slow_mode_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE realtime_chat_channels ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT false;
