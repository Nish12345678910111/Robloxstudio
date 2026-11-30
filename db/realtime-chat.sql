-- NishCloudPhone standalone realtime chat schema.
-- Uses existing users_cloudphone rows for account identity only.
-- No Cloud Phone DM, friend, message-request, or push-message tables are read or copied.
-- The application creates these tables automatically on first chat request.

CREATE TABLE IF NOT EXISTS realtime_chat_profiles (
  user_id UUID PRIMARY KEY REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  display_name TEXT,
  bio VARCHAR(240) NOT NULL DEFAULT '',
  avatar_color VARCHAR(24) NOT NULL DEFAULT '#5865f2',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS realtime_chat_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('direct','group')),
  dm_key TEXT UNIQUE,
  name VARCHAR(80),
  description VARCHAR(240) NOT NULL DEFAULT '',
  owner_id UUID REFERENCES users_cloudphone(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind='direct' AND dm_key IS NOT NULL) OR (kind='group' AND dm_key IS NULL))
);
CREATE TABLE IF NOT EXISTS realtime_chat_members (
  conversation_id UUID NOT NULL REFERENCES realtime_chat_conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id,user_id)
);
CREATE INDEX IF NOT EXISTS realtime_chat_members_user_idx ON realtime_chat_members(user_id,joined_at DESC);
CREATE TABLE IF NOT EXISTS realtime_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES realtime_chat_conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  content VARCHAR(4000) NOT NULL,
  reply_to_id UUID REFERENCES realtime_chat_messages(id) ON DELETE SET NULL,
  edited_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (length(content)>0)
);
CREATE INDEX IF NOT EXISTS realtime_chat_messages_conversation_idx ON realtime_chat_messages(conversation_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS realtime_chat_messages_sender_idx ON realtime_chat_messages(sender_id,created_at DESC);
CREATE TABLE IF NOT EXISTS realtime_chat_reactions (
  message_id UUID NOT NULL REFERENCES realtime_chat_messages(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
  emoji VARCHAR(16) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(message_id,user_id,emoji)
);
CREATE INDEX IF NOT EXISTS realtime_chat_reactions_message_idx ON realtime_chat_reactions(message_id);
