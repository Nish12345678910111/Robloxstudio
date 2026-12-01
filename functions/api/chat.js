import { getUser } from "../_lib/auth.js";
import { chatQuery, chatTransaction, dbConfigured, ensureSchema } from "../_lib/db.js";
import { json, sameOrigin } from "../_lib/http.js";

const USERNAME_RE = /^[A-Za-z0-9_.-]{3,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_MESSAGE = 2000;
const CHANNEL_PERMISSION = Object.freeze({ VIEW: 1n, SEND: 2n, MANAGE_CHANNELS: 4n, MANAGE_SERVER: 8n, MANAGE_MESSAGES: 16n });
const CHANNEL_VIEW_FILTER_SQL = `AND NOT EXISTS (
  SELECT 1 FROM chat_channels_cloudphone visible_channel
  WHERE visible_channel.conversation_id=conversation.id
    AND NOT EXISTS (
      SELECT 1 FROM chat_servers_cloudphone visible_server
      JOIN chat_server_members_cloudphone visible_member
        ON visible_member.server_id=visible_server.id AND visible_member.user_id=$1
      LEFT JOIN chat_server_member_roles_cloudphone visible_assignment
        ON visible_assignment.server_id=visible_server.id AND visible_assignment.user_id=$1
           AND (visible_assignment.expires_at IS NULL OR visible_assignment.expires_at>now())
      LEFT JOIN chat_server_roles_cloudphone visible_role
        ON visible_role.server_id=visible_assignment.server_id AND visible_role.id=visible_assignment.role_id
      LEFT JOIN chat_channel_role_overrides_cloudphone visible_override
        ON visible_override.channel_id=visible_channel.id AND visible_override.role_id=visible_assignment.role_id
      WHERE visible_server.id=visible_channel.server_id
      GROUP BY visible_server.id
      HAVING ((CASE WHEN visible_server.owner_id=$1
                       OR (COALESCE(bit_or(visible_role.permission_mask),0) & 512::bigint) <> 0
                THEN 1023::bigint
                ELSE (COALESCE(bit_or(visible_role.permission_mask),0)
                      | COALESCE(bit_or(visible_override.allow_mask),0))
                     & ~COALESCE(bit_or(visible_override.deny_mask),0)
             END) & 1::bigint) <> 0
    )
)`;

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function pairIds(first, second) {
  return [String(first), String(second)].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
}

function directKey(first, second) {
  return pairIds(first, second).join(":");
}

function cleanText(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

async function isBlocked(client, first, second) {
  const { rows } = await client.query(
    `SELECT 1 FROM chat_blocks_cloudphone
     WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)
     LIMIT 1`, [first, second]);
  return rows.length > 0;
}

async function assertNoDirectBlock(client, conversationId, userId) {
  const { rows } = await client.query(
    `SELECT 1 FROM chat_conversations_cloudphone c
     JOIN chat_conversation_members_cloudphone other
       ON other.conversation_id=c.id AND other.user_id<>$2 AND other.hidden_at IS NULL
     JOIN chat_blocks_cloudphone b
       ON (b.blocker_id=$2 AND b.blocked_id=other.user_id)
          OR (b.blocked_id=$2 AND b.blocker_id=other.user_id)
     WHERE c.id=$1 AND c.kind='direct' LIMIT 1`, [conversationId, userId]);
  if (rows.length) throw fail("That conversation isn’t available.", 404);
}

async function getChannelPermissionMask(client, channelId, serverId, userId) {
  const { rows } = await client.query(
    `SELECT server.owner_id,
            COALESCE(bit_or(role.permission_mask),0)::text AS base_mask,
            COALESCE(bit_or(override.allow_mask),0)::text AS allow_mask,
            COALESCE(bit_or(override.deny_mask),0)::text AS deny_mask
     FROM chat_channels_cloudphone channel
     JOIN chat_servers_cloudphone server ON server.id=channel.server_id
     JOIN chat_server_members_cloudphone member ON member.server_id=server.id AND member.user_id=$3
     LEFT JOIN chat_server_member_roles_cloudphone assignment
       ON assignment.server_id=server.id AND assignment.user_id=member.user_id
          AND (assignment.expires_at IS NULL OR assignment.expires_at>now())
     LEFT JOIN chat_server_roles_cloudphone role
       ON role.server_id=assignment.server_id AND role.id=assignment.role_id
     LEFT JOIN chat_channel_role_overrides_cloudphone override
       ON override.channel_id=channel.id AND override.role_id=assignment.role_id
     WHERE channel.id=$1 AND channel.server_id=$2 GROUP BY server.id`, [channelId, serverId, userId]);
  if (!rows.length) return null;
  if (String(rows[0].owner_id) === String(userId)) return 1023n;
  const base = BigInt(rows[0].base_mask || "0");
  if ((base & 512n) !== 0n) return 1023n;
  const allow = BigInt(rows[0].allow_mask || "0");
  const deny = BigInt(rows[0].deny_mask || "0");
  return (base | allow) & ~deny;
}

async function setNotificationPreference(userId, conversationId, mode, env) {
  if (!UUID_RE.test(String(conversationId || ""))) throw fail("Choose a conversation first.");
  const nextMode = String(mode || "");
  if (!["all", "mentions", "nothing"].includes(nextMode)) throw fail("Choose all notifications, mentions only, or muted.");
  return chatTransaction(env, async client => {
    await assertConversationAccess(client, conversationId, userId);
    await client.query(
      `INSERT INTO chat_notification_overrides_cloudphone (user_id,conversation_id,mode,muted_until)
       VALUES ($1,$2,$3,NULL)
       ON CONFLICT (user_id,conversation_id) DO UPDATE SET mode=EXCLUDED.mode,muted_until=NULL`,
      [userId, conversationId, nextMode]);
    return { ok: true, mode: nextMode };
  });
}

async function assertConversationAccess(client, conversationId, userId, { requireSend = false, requireManageMessages = false } = {}) {
  const { rows } = await client.query(
    `SELECT conversation.kind, member.request_state, member.hidden_at,
            channel.id AS channel_id, channel.server_id, channel.channel_type,
            channel.is_locked AS channel_locked, server.is_locked AS server_locked,
            server_member.timed_out_until
     FROM chat_conversations_cloudphone conversation
     JOIN chat_conversation_members_cloudphone member ON member.conversation_id=conversation.id
     LEFT JOIN chat_channels_cloudphone channel ON channel.conversation_id=conversation.id
     LEFT JOIN chat_servers_cloudphone server ON server.id=channel.server_id
     LEFT JOIN chat_server_members_cloudphone server_member
       ON server_member.server_id=channel.server_id AND server_member.user_id=member.user_id
     WHERE conversation.id=$1 AND member.user_id=$2
       AND member.request_state='accepted' AND member.hidden_at IS NULL LIMIT 1`, [conversationId, userId]);
  const conversation = rows[0];
  if (!conversation) throw fail("That conversation isn’t available.", 404);
  if (conversation.kind === "direct") await assertNoDirectBlock(client, conversationId, userId);
  let permissions = null;
  let canModerateMessages = false;
  if (conversation.channel_id) {
    permissions = await getChannelPermissionMask(client, conversation.channel_id, conversation.server_id, userId);
    if (permissions === null || (permissions & CHANNEL_PERMISSION.VIEW) === 0n) {
      throw fail("That channel isn’t available.", 404);
    }
    const canManageServer = (permissions & CHANNEL_PERMISSION.MANAGE_SERVER) !== 0n;
    canModerateMessages = (permissions & CHANNEL_PERMISSION.MANAGE_MESSAGES) !== 0n || canManageServer;
    if (requireSend && (permissions & CHANNEL_PERMISSION.SEND) === 0n) {
      throw fail("You can read this channel but can’t send messages.", 403);
    }
    if (requireSend && (conversation.channel_locked || conversation.server_locked) && !canManageServer) {
      throw fail("This channel is locked for moderation.", 423);
    }
    if (requireSend && conversation.channel_type === "announcement" && !canModerateMessages) {
      throw fail("Only moderators can post in this announcement channel.", 403);
    }
    if (requireSend && conversation.timed_out_until && new Date(conversation.timed_out_until).getTime() > Date.now() && !canModerateMessages) {
      throw fail("You’re temporarily timed out from sending messages in this server.", 403);
    }
    if (requireManageMessages && !canModerateMessages) {
      throw fail("You need message-management permission to pin messages here.", 403);
    }
  }
  return { ...conversation, permissions, canModerateMessages };
}

async function areFriends(client, first, second) {
  const [userA, userB] = pairIds(first, second);
  const { rows } = await client.query(
    `SELECT 1 FROM chat_friendships_cloudphone WHERE user_a=$1 AND user_b=$2 LIMIT 1`, [userA, userB]);
  return rows.length > 0;
}

async function createDirectConversation(userId, targetId, env, allowMessageRequest) {
  if (!UUID_RE.test(String(targetId || ""))) throw fail("Choose a valid account.");
  if (String(userId) === String(targetId)) throw fail("You can’t start a chat with yourself.");

  return chatTransaction(env, async client => {
    const target = await client.query(
      `SELECT id FROM users_cloudphone WHERE id=$1 LIMIT 1`, [targetId]);
    if (!target.rows.length) throw fail("That account could not be found.", 404);
    if (await isBlocked(client, userId, targetId)) throw fail("This conversation is unavailable.", 403);
    const friends = await areFriends(client, userId, targetId);
    if (!friends && !allowMessageRequest) throw fail("Send a friend request before starting a direct message.", 403);

    const key = directKey(userId, targetId);
    const inserted = await client.query(
      `INSERT INTO chat_conversations_cloudphone (kind, direct_key, created_by)
       VALUES ('direct', $1, $2)
       ON CONFLICT (direct_key) DO UPDATE
         SET updated_at=chat_conversations_cloudphone.updated_at
       RETURNING id`, [key, userId]);
    const conversationId = inserted.rows[0].id;

    await client.query(
      `INSERT INTO chat_conversation_members_cloudphone
         (conversation_id, user_id, role, request_state, last_read_at)
       VALUES ($1, $2, 'owner', 'accepted', now())
       ON CONFLICT (conversation_id, user_id) DO UPDATE
         SET request_state='accepted', hidden_at=NULL`, [conversationId, userId]);

    if (friends) {
      await client.query(
        `INSERT INTO chat_conversation_members_cloudphone
           (conversation_id, user_id, role, request_state)
         VALUES ($1, $2, 'member', 'accepted')
         ON CONFLICT (conversation_id, user_id) DO UPDATE
           SET request_state='accepted', hidden_at=NULL`, [conversationId, targetId]);
    } else {
      await client.query(
        `INSERT INTO chat_conversation_members_cloudphone
           (conversation_id, user_id, role, request_state)
         VALUES ($1, $2, 'member', 'pending')
         ON CONFLICT (conversation_id, user_id) DO NOTHING`, [conversationId, targetId]);
      const state = await client.query(
        `SELECT request_state, hidden_at FROM chat_conversation_members_cloudphone
         WHERE conversation_id=$1 AND user_id=$2`, [conversationId, targetId]);
      if (state.rows[0]?.request_state === "declined" || state.rows[0]?.hidden_at) {
        throw fail("This person isn’t accepting messages right now.", 403);
      }
    }

    return { conversationId, messageRequest: !friends };
  });
}

async function getOverview(userId, env) {
  const [friendResult, requestResult, conversationResult, messageRequestResult, blockedResult, selfPresenceResult] = await Promise.all([
    chatQuery(env,
      `SELECT u.id, u.name, u.username, f.created_at AS since,
              CASE WHEN p.updated_at > now()-interval '75 seconds' AND NOT p.is_invisible THEN p.status ELSE 'offline' END AS presence,
              CASE WHEN p.updated_at > now()-interval '75 seconds'
                         AND (p.custom_status_expires_at IS NULL OR p.custom_status_expires_at > now())
                   THEN p.custom_status ELSE NULL END AS custom_status,
              CASE WHEN p.updated_at > now()-interval '75 seconds'
                         AND (p.custom_status_expires_at IS NULL OR p.custom_status_expires_at > now())
                   THEN p.custom_status_emoji ELSE NULL END AS custom_status_emoji
       FROM chat_friendships_cloudphone f
       JOIN users_cloudphone u ON u.id=CASE WHEN f.user_a=$1 THEN f.user_b ELSE f.user_a END
       LEFT JOIN chat_presence_cloudphone p ON p.user_id=u.id
       WHERE f.user_a=$1 OR f.user_b=$1
       ORDER BY lower(u.username)`, [userId]),
    chatQuery(env,
      `SELECT r.id, r.sender_id, r.receiver_id, r.created_at,
              s.username AS sender_username, s.name AS sender_name,
              t.username AS receiver_username, t.name AS receiver_name
       FROM chat_friend_requests_cloudphone r
       JOIN users_cloudphone s ON s.id=r.sender_id
       JOIN users_cloudphone t ON t.id=r.receiver_id
       WHERE r.status='pending' AND (r.sender_id=$1 OR r.receiver_id=$1)
       ORDER BY r.created_at DESC`, [userId]),
    chatQuery(env,
      `SELECT c.id, c.kind, c.name, c.topic, c.created_at, c.updated_at,
         (SELECT count(*)::int FROM chat_conversation_members_cloudphone cm
          WHERE cm.conversation_id=c.id AND cm.hidden_at IS NULL) AS member_count,
         COALESCE((SELECT json_agg(json_build_object(
           'id', u.id, 'username', u.username, 'name', u.name,
           'role', cm.role, 'requestState', cm.request_state,
           'presence', CASE WHEN p.updated_at > now()-interval '75 seconds' AND NOT p.is_invisible THEN p.status ELSE 'offline' END,
           'customStatus', CASE WHEN p.updated_at > now()-interval '75 seconds'
                                AND (p.custom_status_expires_at IS NULL OR p.custom_status_expires_at > now()) THEN p.custom_status ELSE NULL END,
           'customStatusEmoji', CASE WHEN p.updated_at > now()-interval '75 seconds'
                                     AND (p.custom_status_expires_at IS NULL OR p.custom_status_expires_at > now()) THEN p.custom_status_emoji ELSE NULL END
         ) ORDER BY lower(u.username))
         FROM chat_conversation_members_cloudphone cm
         JOIN users_cloudphone u ON u.id=cm.user_id
         LEFT JOIN chat_presence_cloudphone p ON p.user_id=u.id
         WHERE cm.conversation_id=c.id AND cm.hidden_at IS NULL), '[]'::json) AS members,
         (SELECT json_build_object(
           'body', m.body, 'createdAt', m.created_at, 'senderId', m.sender_id,
           'senderName', COALESCE(u.name, 'Former member')
         ) FROM chat_messages_cloudphone m
         LEFT JOIN users_cloudphone u ON u.id=m.sender_id
         WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message,
         (SELECT count(*)::int FROM chat_messages_cloudphone m
          WHERE m.conversation_id=c.id AND m.sender_id<>$1
            AND m.created_at > COALESCE(mine.last_read_at, 'epoch'::timestamptz)) AS unread_count,
         (SELECT count(*)::int FROM chat_message_mentions_cloudphone mention
          WHERE mention.conversation_id=c.id AND mention.user_id=$1
            AND mention.created_at > COALESCE(mine.last_read_at, 'epoch'::timestamptz)) AS mention_count
       FROM chat_conversations_cloudphone c
       JOIN chat_conversation_members_cloudphone mine ON mine.conversation_id=c.id
       WHERE mine.user_id=$1 AND mine.request_state='accepted' AND mine.hidden_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM chat_channels_cloudphone channel WHERE channel.conversation_id=c.id)
         AND (c.kind='group' OR NOT EXISTS (
           SELECT 1 FROM chat_blocks_cloudphone b
           JOIN chat_conversation_members_cloudphone other ON other.conversation_id=c.id AND other.user_id=b.blocked_id
           WHERE b.blocker_id=$1
         ))
         AND (c.kind='group' OR NOT EXISTS (
           SELECT 1 FROM chat_blocks_cloudphone b
           JOIN chat_conversation_members_cloudphone other ON other.conversation_id=c.id AND other.user_id=b.blocker_id
           WHERE b.blocked_id=$1
         ))
       ORDER BY c.updated_at DESC`, [userId]),
    chatQuery(env,
      `SELECT c.id AS conversation_id, c.created_at,
              u.id AS user_id, u.name, u.username,
              (SELECT json_build_object('body', m.body, 'createdAt', m.created_at, 'senderId', m.sender_id)
               FROM chat_messages_cloudphone m WHERE m.conversation_id=c.id
               ORDER BY m.created_at DESC LIMIT 1) AS last_message
       FROM chat_conversation_members_cloudphone mine
       JOIN chat_conversations_cloudphone c ON c.id=mine.conversation_id AND c.kind='direct'
       JOIN chat_conversation_members_cloudphone other
         ON other.conversation_id=c.id AND other.user_id<>mine.user_id AND other.hidden_at IS NULL
       JOIN users_cloudphone u ON u.id=other.user_id
       WHERE mine.user_id=$1 AND mine.request_state='pending' AND mine.hidden_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM chat_blocks_cloudphone blocked
           WHERE (blocked.blocker_id=$1 AND blocked.blocked_id=other.user_id)
              OR (blocked.blocked_id=$1 AND blocked.blocker_id=other.user_id)
         )
       ORDER BY c.updated_at DESC`, [userId]),
    chatQuery(env,
      `SELECT u.id, u.name, u.username, b.created_at
       FROM chat_blocks_cloudphone b
       JOIN users_cloudphone u ON u.id=b.blocked_id
       WHERE b.blocker_id=$1 ORDER BY lower(u.username)`, [userId]),
    chatQuery(env,
      `SELECT status, is_invisible, custom_status, custom_status_emoji, custom_status_expires_at, updated_at
       FROM chat_presence_cloudphone WHERE user_id=$1 LIMIT 1`, [userId]),
  ]);

  const requests = requestResult.rows;
  const selfPresence = selfPresenceResult.rows[0];
  const statusIsFresh = selfPresence?.updated_at && new Date(selfPresence.updated_at).getTime() > Date.now() - 75_000;
  const customStatusIsFresh = statusIsFresh && (!selfPresence.custom_status_expires_at || new Date(selfPresence.custom_status_expires_at).getTime() > Date.now());
  const conversations = conversationResult.rows.map(row => ({
    ...row,
    memberCount: Number(row.member_count || 0),
    members: row.members || [],
    lastMessage: row.last_message || null,
    unreadCount: Number(row.unread_count || 0),
    mentionCount: Number(row.mention_count || 0),
  }));
  const messageRequests = messageRequestResult.rows.filter(row => row.last_message);
  return {
    ok: true,
    presence: {
      status: !statusIsFresh ? "offline" : selfPresence.is_invisible ? "invisible" : selfPresence.status,
      customStatus: customStatusIsFresh ? selfPresence.custom_status || "" : "",
      customStatusEmoji: customStatusIsFresh ? selfPresence.custom_status_emoji || "" : "",
      customStatusExpiresAt: customStatusIsFresh ? selfPresence.custom_status_expires_at : null,
    },
    friends: friendResult.rows,
    incomingFriendRequests: requests.filter(row => String(row.receiver_id) === String(userId)),
    outgoingFriendRequests: requests.filter(row => String(row.sender_id) === String(userId)),
    conversations,
    messageRequests,
    blockedUsers: blockedResult.rows,
  };
}

async function getConversation(userId, conversationId, env, focusMessageId = null) {
  if (!UUID_RE.test(String(conversationId || ""))) throw fail("Choose a conversation first.");
  if (focusMessageId && !UUID_RE.test(String(focusMessageId))) throw fail("Choose a valid message.");
  const { rows: convRows } = await chatQuery(env,
    `SELECT c.id, c.kind, c.name, c.topic, c.created_by, c.created_at, c.updated_at,
            mine.request_state,
            COALESCE(notification.mode,'all') AS "notificationMode", notification.muted_until AS "mutedUntil",
            channel.id AS "channelId", channel.server_id AS "serverId",
            channel.channel_type AS "channelType", channel.is_private AS "isPrivate",
            channel.is_nsfw AS "isNsfw", channel.slow_mode_seconds AS "slowModeSeconds",
            channel.is_locked AS "channelLocked", server.is_locked AS "serverLocked",
            server.name AS "serverName", server.owner_id AS "serverOwnerId",
            server_member.is_shadowbanned AS "isShadowbanned"
     FROM chat_conversations_cloudphone c
     JOIN chat_conversation_members_cloudphone mine ON mine.conversation_id=c.id
     LEFT JOIN chat_notification_overrides_cloudphone notification
       ON notification.user_id=mine.user_id AND notification.conversation_id=mine.conversation_id
     LEFT JOIN chat_channels_cloudphone channel ON channel.conversation_id=c.id
     LEFT JOIN chat_servers_cloudphone server ON server.id=channel.server_id
     LEFT JOIN chat_server_members_cloudphone server_member ON server_member.server_id=channel.server_id AND server_member.user_id=$2
     WHERE c.id=$1 AND mine.user_id=$2 AND mine.hidden_at IS NULL AND mine.request_state='accepted'
       AND (channel.id IS NULL OR EXISTS (
         SELECT 1 FROM chat_server_members_cloudphone member WHERE member.server_id=channel.server_id AND member.user_id=$2
       ))
     LIMIT 1`, [conversationId, userId]);
  if (!convRows.length) throw fail("That conversation isn’t available.", 404);
  if (convRows[0].kind === "direct") {
    const blocked = await chatQuery(env,
      `SELECT 1 FROM chat_blocks_cloudphone b
       JOIN chat_conversation_members_cloudphone other ON other.conversation_id=$1 AND other.user_id<>$2
       WHERE (b.blocker_id=$2 AND b.blocked_id=other.user_id)
          OR (b.blocked_id=$2 AND b.blocker_id=other.user_id)
       LIMIT 1`, [conversationId, userId]);
    if (blocked.rows.length) throw fail("That conversation isn’t available.", 404);
  }
  let channelPermissionMask = 0n;
  if (convRows[0].channelId) {
    channelPermissionMask = await getChannelPermissionMask(
      { query: (sql, params) => chatQuery(env, sql, params) },
      convRows[0].channelId, convRows[0].serverId, userId);
    if (channelPermissionMask === null || (channelPermissionMask & CHANNEL_PERMISSION.VIEW) === 0n) throw fail("That channel isn’t available.", 404);
  }
  if (focusMessageId) {
    const target = await chatQuery(env,
      `SELECT 1 FROM chat_messages_cloudphone WHERE id=$1 AND conversation_id=$2 LIMIT 1`, [focusMessageId, conversationId]);
    if (!target.rows.length) throw fail("That message isn’t in this conversation.", 404);
  }

  const [members, messages, typing] = await Promise.all([
    chatQuery(env,
      `SELECT u.id, u.username, u.name, m.role, m.request_state AS "requestState",
              CASE WHEN p.updated_at > now()-interval '75 seconds' AND NOT p.is_invisible THEN p.status ELSE 'offline' END AS presence,
              CASE WHEN p.updated_at > now()-interval '75 seconds'
                         AND (p.custom_status_expires_at IS NULL OR p.custom_status_expires_at > now()) THEN p.custom_status ELSE NULL END AS "customStatus",
              CASE WHEN p.updated_at > now()-interval '75 seconds'
                         AND (p.custom_status_expires_at IS NULL OR p.custom_status_expires_at > now()) THEN p.custom_status_emoji ELSE NULL END AS "customStatusEmoji"
       FROM chat_conversation_members_cloudphone m
       JOIN users_cloudphone u ON u.id=m.user_id
       LEFT JOIN chat_presence_cloudphone p ON p.user_id=u.id
       WHERE m.conversation_id=$1 AND m.hidden_at IS NULL
       ORDER BY CASE WHEN m.role='owner' THEN 0 ELSE 1 END, lower(u.username)`, [conversationId]),
    chatQuery(env,
      `WITH visible AS (
         SELECT message.id, message.body, message.created_at, message.sender_id,
                message.reply_to_id, message.edited_at, message.is_pinned
         FROM chat_messages_cloudphone message
         WHERE message.conversation_id=$1
           AND (message.sender_id=$2 OR NOT EXISTS (
             SELECT 1 FROM chat_channels_cloudphone channel
             JOIN chat_server_members_cloudphone sender_member ON sender_member.server_id=channel.server_id
             WHERE channel.conversation_id=$1 AND sender_member.user_id=message.sender_id
               AND sender_member.is_shadowbanned=true
           ))
       ),
       focus AS (
         SELECT id, created_at FROM visible WHERE id=$3::uuid
       ),
       recent AS (
         SELECT id, body, created_at, sender_id, reply_to_id, edited_at, is_pinned
         FROM visible WHERE $3::uuid IS NULL
         ORDER BY created_at DESC, id DESC LIMIT 100
       ),
       previous AS (
         SELECT id, body, created_at, sender_id, reply_to_id, edited_at, is_pinned
         FROM visible
         WHERE $3::uuid IS NOT NULL
           AND (created_at, id) < (SELECT created_at, id FROM focus)
         ORDER BY created_at DESC, id DESC LIMIT 25
       ),
       next_messages AS (
         SELECT id, body, created_at, sender_id, reply_to_id, edited_at, is_pinned
         FROM visible
         WHERE $3::uuid IS NOT NULL
           AND (created_at, id) >= (SELECT created_at, id FROM focus)
         ORDER BY created_at, id LIMIT 26
       ),
       selected AS (
         SELECT * FROM recent WHERE $3::uuid IS NULL
         UNION ALL SELECT * FROM previous WHERE $3::uuid IS NOT NULL
         UNION ALL SELECT * FROM next_messages WHERE $3::uuid IS NOT NULL
       )
       SELECT m.id, m.body, m.created_at AS "createdAt", m.sender_id AS "senderId",
              m.reply_to_id AS "replyToId", m.edited_at AS "editedAt", m.is_pinned AS "isPinned",
              EXISTS (SELECT 1 FROM chat_message_bookmarks_cloudphone bookmark
                      WHERE bookmark.message_id=m.id AND bookmark.user_id=$2) AS "isBookmarked",
              COALESCE(u.name, 'Former member') AS "senderName", u.username AS "senderUsername",
              COALESCE(reactions.items, '[]'::json) AS reactions,
              (SELECT json_build_object('id', parent.id, 'body', parent.body,
                        'senderName', COALESCE(parent_user.name, 'Former member'))
               FROM chat_messages_cloudphone parent
               LEFT JOIN users_cloudphone parent_user ON parent_user.id=parent.sender_id
               WHERE parent.id=m.reply_to_id) AS "replyTo"
       FROM selected m
       LEFT JOIN users_cloudphone u ON u.id=m.sender_id
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object('emoji', grouped.emoji, 'count', grouped.count, 'reacted', grouped.reacted)
                         ORDER BY grouped.emoji) AS items
         FROM (
           SELECT emoji, count(*)::int AS count, bool_or(user_id=$2) AS reacted
           FROM chat_message_reactions_cloudphone WHERE message_id=m.id GROUP BY emoji
         ) grouped
       ) reactions ON true
       ORDER BY m.created_at ASC, m.id ASC`, [conversationId, userId, focusMessageId]),
    chatQuery(env,
      `SELECT u.id, u.username, u.name
       FROM chat_typing_cloudphone t
       JOIN chat_conversation_members_cloudphone membership
         ON membership.conversation_id=t.conversation_id AND membership.user_id=t.user_id
       JOIN users_cloudphone u ON u.id=t.user_id
       WHERE t.conversation_id=$1 AND t.user_id<>$2
         AND t.updated_at > now()-interval '12 seconds'
         AND membership.request_state='accepted' AND membership.hidden_at IS NULL`, [conversationId, userId]),
  ]);
  return { ok: true, conversation: {
    ...convRows[0],
    canManageMessages: (channelPermissionMask & (CHANNEL_PERMISSION.MANAGE_MESSAGES | CHANNEL_PERMISSION.MANAGE_SERVER)) !== 0n,
    members: members.rows, messages: messages.rows, typingUsers: typing.rows,
  } };
}

async function searchUsers(userId, query, env) {
  const term = cleanText(query, 32).toLowerCase();
  if (term.length < 2) return { ok: true, users: [] };
  const escaped = term.replace(/[\\%_]/g, "\\$&");
  const { rows } = await chatQuery(env,
    `SELECT u.id, u.name, u.username,
       EXISTS (SELECT 1 FROM chat_friendships_cloudphone f
         WHERE (f.user_a=$1 AND f.user_b=u.id) OR (f.user_b=$1 AND f.user_a=u.id)) AS is_friend,
       EXISTS (SELECT 1 FROM chat_friend_requests_cloudphone r
         WHERE r.status='pending' AND r.sender_id=$1 AND r.receiver_id=u.id) AS request_sent,
       EXISTS (SELECT 1 FROM chat_friend_requests_cloudphone r
         WHERE r.status='pending' AND r.sender_id=u.id AND r.receiver_id=$1) AS request_received
     FROM users_cloudphone u
     WHERE u.id<>$1 AND lower(u.username) LIKE $2 ESCAPE '\\'
       AND NOT EXISTS (SELECT 1 FROM chat_blocks_cloudphone b
         WHERE (b.blocker_id=$1 AND b.blocked_id=u.id) OR (b.blocker_id=u.id AND b.blocked_id=$1))
     ORDER BY lower(u.username) LIMIT 12`, [userId, `${escaped}%`]);
  return { ok: true, users: rows };
}

async function sendFriendRequest(userId, username, env) {
  const value = cleanText(username, 32);
  if (!USERNAME_RE.test(value)) throw fail("Enter a username with 3–32 letters, numbers, dots, dashes or underscores.");
  const { rows: targets } = await chatQuery(env,
    `SELECT id, username FROM users_cloudphone WHERE lower(username)=lower($1) LIMIT 1`, [value]);
  const target = targets[0];
  if (!target) throw fail("We couldn’t find that account. Check the username and try again.", 404);
  if (target.id === userId) throw fail("You can’t add yourself.");

  return chatTransaction(env, async client => {
    if (await isBlocked(client, userId, target.id)) throw fail("This account isn’t available for friend requests.", 403);
    if (await areFriends(client, userId, target.id)) throw fail("You’re already friends.", 409);
    const existing = await client.query(
      `SELECT id, sender_id FROM chat_friend_requests_cloudphone
       WHERE status='pending' AND ((sender_id=$1 AND receiver_id=$2) OR (sender_id=$2 AND receiver_id=$1))
       LIMIT 1`, [userId, target.id]);
    if (existing.rows.length) {
      if (existing.rows[0].sender_id === userId) throw fail("A friend request is already pending.", 409);
      throw fail("They already sent you a request. Open Requests to respond.", 409);
    }
    await client.query(
      `INSERT INTO chat_friend_requests_cloudphone (sender_id, receiver_id) VALUES ($1, $2)`, [userId, target.id]);
    return { ok: true, message: `Friend request sent to @${target.username}.` };
  });
}

async function respondFriendRequest(userId, requestId, accept, env) {
  if (!UUID_RE.test(String(requestId || ""))) throw fail("That friend request isn’t available.");
  return chatTransaction(env, async client => {
    const { rows } = await client.query(
      `SELECT id, sender_id, receiver_id FROM chat_friend_requests_cloudphone
       WHERE id=$1 AND receiver_id=$2 AND status='pending' FOR UPDATE`, [requestId, userId]);
    const request = rows[0];
    if (!request) throw fail("That friend request has already changed.", 404);
    if (accept) {
      if (await isBlocked(client, userId, request.sender_id)) throw fail("Unblock this account before accepting.", 403);
      const [userA, userB] = pairIds(userId, request.sender_id);
      await client.query(
        `INSERT INTO chat_friendships_cloudphone (user_a, user_b) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userA, userB]);
    }
    await client.query(
      `UPDATE chat_friend_requests_cloudphone SET status=$2, updated_at=now() WHERE id=$1`,
      [requestId, accept ? "accepted" : "declined"]);
    return { ok: true };
  });
}

async function cancelFriendRequest(userId, requestId, env) {
  if (!UUID_RE.test(String(requestId || ""))) throw fail("That friend request isn’t available.");
  const { rowCount } = await chatQuery(env,
    `UPDATE chat_friend_requests_cloudphone SET status='cancelled', updated_at=now()
     WHERE id=$1 AND sender_id=$2 AND status='pending'`, [requestId, userId]);
  if (!rowCount) throw fail("That friend request has already changed.", 404);
  return { ok: true };
}

async function removeFriend(userId, targetId, env) {
  if (!UUID_RE.test(String(targetId || ""))) throw fail("Choose a friend first.");
  if (userId === targetId) throw fail("You can’t remove yourself.");
  const [userA, userB] = pairIds(userId, targetId);
  await chatQuery(env,
    `DELETE FROM chat_friendships_cloudphone WHERE user_a=$1 AND user_b=$2`, [userA, userB]);
  return { ok: true };
}

async function createGroup(userId, name, selectedIds, env) {
  const members = [...new Set((Array.isArray(selectedIds) ? selectedIds : []).map(String))]
    .filter(id => id && id !== userId);
  if (members.length < 1 || members.length > 9 || members.some(id => !UUID_RE.test(id))) {
    throw fail("Choose between 1 and 9 friends for your group.");
  }
  const groupName = cleanText(name, 60) || "New group";

  return chatTransaction(env, async client => {
    for (const friendId of members) {
      if (await isBlocked(client, userId, friendId)) throw fail("One of those accounts isn’t available.", 403);
      if (!await areFriends(client, userId, friendId)) throw fail("Groups can only include your friends.", 403);
    }
    const inserted = await client.query(
      `INSERT INTO chat_conversations_cloudphone (kind, name, created_by)
       VALUES ('group', $1, $2) RETURNING id`, [groupName, userId]);
    const conversationId = inserted.rows[0].id;
    await client.query(
      `INSERT INTO chat_conversation_members_cloudphone
       (conversation_id, user_id, role, request_state, last_read_at)
       VALUES ($1, $2, 'owner', 'accepted', now())`, [conversationId, userId]);
    for (const friendId of members) {
      await client.query(
        `INSERT INTO chat_conversation_members_cloudphone
         (conversation_id, user_id, role, request_state)
         VALUES ($1, $2, 'member', 'accepted')`, [conversationId, friendId]);
    }
    return { ok: true, conversationId };
  });
}

async function sendMessage(userId, body, env) {
  const message = String(body.message ?? "").trim();
  if (!message) throw fail("Write a message first.");
  if (message.length > MAX_MESSAGE) throw fail(`Messages must be ${MAX_MESSAGE} characters or fewer.`);
  const replyToId = body.replyToId ? String(body.replyToId) : null;
  if (replyToId && !UUID_RE.test(replyToId)) throw fail("That reply target isn’t available.");

  let conversationId = cleanText(body.conversationId, 64);
  if (body.recipientId) {
    const direct = await createDirectConversation(userId, body.recipientId, env, true);
    conversationId = direct.conversationId;
  }
  if (!UUID_RE.test(conversationId)) throw fail("Choose a conversation or recipient first.");

  return chatTransaction(env, async client => {
    const { rows } = await client.query(
      `SELECT c.kind, mine.request_state, mine.hidden_at,
              channel.id AS channel_id, channel.server_id, channel.channel_type,
              channel.slow_mode_seconds, channel.is_locked AS channel_locked,
              server.is_locked AS server_locked, server_member.timed_out_until
       FROM chat_conversations_cloudphone c
       JOIN chat_conversation_members_cloudphone mine ON mine.conversation_id=c.id
       LEFT JOIN chat_channels_cloudphone channel ON channel.conversation_id=c.id
       LEFT JOIN chat_servers_cloudphone server ON server.id=channel.server_id
       LEFT JOIN chat_server_members_cloudphone server_member
         ON server_member.server_id=channel.server_id AND server_member.user_id=mine.user_id
       WHERE c.id=$1 AND mine.user_id=$2 LIMIT 1`, [conversationId, userId]);
    const membership = rows[0];
    if (!membership || membership.hidden_at || membership.request_state !== "accepted") {
      throw fail("Accept the message request before replying.", 403);
    }
    if (membership.kind === "direct") {
      const { rows: others } = await client.query(
        `SELECT user_id FROM chat_conversation_members_cloudphone
         WHERE conversation_id=$1 AND user_id<>$2 AND hidden_at IS NULL`, [conversationId, userId]);
      for (const other of others) {
        if (await isBlocked(client, userId, other.user_id)) throw fail("This conversation isn’t available.", 403);
      }
      const pending = await client.query(
        `SELECT request_state FROM chat_conversation_members_cloudphone
         WHERE conversation_id=$1 AND user_id<>$2 LIMIT 1`, [conversationId, userId]);
      if (pending.rows[0]?.request_state === "declined") throw fail("This person isn’t accepting messages right now.", 403);
    }
    if (membership.channel_id) {
      const permissions = await getChannelPermissionMask(client, membership.channel_id, membership.server_id, userId);
      if (permissions === null || (permissions & CHANNEL_PERMISSION.VIEW) === 0n) throw fail("That channel isn’t available.", 404);
      const canManageServer = (permissions & CHANNEL_PERMISSION.MANAGE_SERVER) !== 0n;
      const canModerate = (permissions & CHANNEL_PERMISSION.MANAGE_MESSAGES) !== 0n || canManageServer;
      if ((membership.server_locked || membership.channel_locked) && !canManageServer) throw fail("This channel is locked for moderation.", 423);
      if (membership.channel_type === "announcement" && !canModerate) throw fail("Only moderators can post in this announcement channel.", 403);
      if ((permissions & CHANNEL_PERMISSION.SEND) === 0n) throw fail("You can read this channel but can’t send messages.", 403);
      if (membership.timed_out_until && new Date(membership.timed_out_until).getTime() > Date.now() && !canModerate) {
        throw fail("You’re temporarily timed out from sending messages in this server.", 403);
      }
      const slowMode = Number(membership.slow_mode_seconds || 0);
      if (slowMode > 0 && !canModerate) {
        const latest = await client.query(
          `SELECT created_at FROM chat_messages_cloudphone
           WHERE conversation_id=$1 AND sender_id=$2 ORDER BY created_at DESC LIMIT 1`, [conversationId, userId]);
        if (latest.rows.length) {
          const remaining = slowMode - Math.floor((Date.now() - new Date(latest.rows[0].created_at).getTime()) / 1000);
          if (remaining > 0) throw fail(`Slow mode is on. Wait ${remaining} second${remaining === 1 ? "" : "s"}.`, 429);
        }
      }
    }
    if (replyToId) {
      const parent = await client.query(
        `SELECT 1 FROM chat_messages_cloudphone WHERE id=$1 AND conversation_id=$2 LIMIT 1`, [replyToId, conversationId]);
      if (!parent.rows.length) throw fail("That reply target isn’t in this conversation.", 404);
    }
    const inserted = await client.query(
      `INSERT INTO chat_messages_cloudphone (conversation_id, sender_id, body, reply_to_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id, body, created_at AS "createdAt", sender_id AS "senderId", reply_to_id AS "replyToId"`,
      [conversationId, userId, message, replyToId]);
    const mentionNames = [...new Set([...message.matchAll(/@([A-Za-z0-9_.-]{3,32})/g)].map(match => match[1].toLowerCase()))].slice(0, 20);
    if (mentionNames.length) {
      const mentioned = await client.query(
        `SELECT u.id FROM users_cloudphone u
         JOIN chat_conversation_members_cloudphone m ON m.user_id=u.id
         WHERE m.conversation_id=$1 AND m.hidden_at IS NULL AND m.request_state='accepted'
           AND lower(u.username)=ANY($2::text[]) AND u.id<>$3`, [conversationId, mentionNames, userId]);
      for (const recipient of mentioned.rows) {
        await client.query(
          `INSERT INTO chat_message_mentions_cloudphone (message_id, conversation_id, user_id)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [inserted.rows[0].id, conversationId, recipient.id]);
      }
    }
    await client.query(
      `UPDATE chat_conversations_cloudphone SET updated_at=now() WHERE id=$1`, [conversationId]);
    await client.query(
      `UPDATE chat_conversation_members_cloudphone SET last_read_at=now()
       WHERE conversation_id=$1 AND user_id=$2`, [conversationId, userId]);
    return { ok: true, conversationId, message: inserted.rows[0] };
  });
}

async function respondMessageRequest(userId, conversationId, accept, env) {
  if (!UUID_RE.test(String(conversationId || ""))) throw fail("That message request isn’t available.");
  const { rowCount } = await chatQuery(env,
    `UPDATE chat_conversation_members_cloudphone m
     SET request_state=$3, hidden_at=CASE WHEN $3='declined' THEN now() ELSE NULL END,
         last_read_at=CASE WHEN $3='accepted' THEN now() ELSE last_read_at END
     FROM chat_conversations_cloudphone c
     WHERE m.conversation_id=$1 AND m.user_id=$2 AND m.request_state='pending'
       AND c.id=m.conversation_id AND c.kind='direct'`,
    [conversationId, userId, accept ? "accepted" : "declined"]);
  if (!rowCount) throw fail("That message request has already changed.", 404);
  return { ok: true };
}

async function blockUser(userId, targetId, env) {
  if (!UUID_RE.test(String(targetId || "")) || userId === targetId) throw fail("Choose a valid account.");
  return chatTransaction(env, async client => {
    const target = await client.query(`SELECT id FROM users_cloudphone WHERE id=$1`, [targetId]);
    if (!target.rows.length) throw fail("That account could not be found.", 404);
    await client.query(
      `INSERT INTO chat_blocks_cloudphone (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, targetId]);
    const [userA, userB] = pairIds(userId, targetId);
    await client.query(
      `DELETE FROM chat_friendships_cloudphone WHERE user_a=$1 AND user_b=$2`, [userA, userB]);
    await client.query(
      `UPDATE chat_friend_requests_cloudphone SET status='cancelled', updated_at=now()
       WHERE status='pending' AND ((sender_id=$1 AND receiver_id=$2) OR (sender_id=$2 AND receiver_id=$1))`,
      [userId, targetId]);
    await client.query(
      `UPDATE chat_conversation_members_cloudphone mine SET hidden_at=now()
       FROM chat_conversations_cloudphone c
       WHERE mine.conversation_id=c.id AND c.kind='direct' AND c.direct_key=$3 AND mine.user_id=$1`,
      [userId, targetId, directKey(userId, targetId)]);
    return { ok: true };
  });
}

async function unblockUser(userId, targetId, env) {
  if (!UUID_RE.test(String(targetId || ""))) throw fail("Choose a valid account.");
  await chatQuery(env,
    `DELETE FROM chat_blocks_cloudphone WHERE blocker_id=$1 AND blocked_id=$2`, [userId, targetId]);
  return { ok: true };
}

async function updateGroupDetails(userId, conversationId, name, topic, env) {
  if (!UUID_RE.test(String(conversationId || ""))) throw fail("Choose a group first.");
  const groupName = cleanText(name, 60);
  const groupTopic = cleanText(topic, 200) || null;
  if (!groupName) throw fail("Group names must contain at least one character.");
  return chatTransaction(env, async client => {
    const { rows } = await client.query(
      `UPDATE chat_conversations_cloudphone c SET name=$3, topic=$4, updated_at=now()
       FROM chat_conversation_members_cloudphone owner
       WHERE c.id=$1 AND c.kind='group' AND owner.conversation_id=c.id
         AND owner.user_id=$2 AND owner.role='owner' AND owner.request_state='accepted'
         AND owner.hidden_at IS NULL
       RETURNING c.name, c.topic`, [conversationId, userId, groupName, groupTopic]);
    if (!rows.length) throw fail("Only the active group owner can edit these details.", 403);
    return { ok: true, group: rows[0] };
  });
}

async function addGroupMembers(userId, conversationId, selectedIds, env) {
  if (!UUID_RE.test(String(conversationId || ""))) throw fail("Choose a group first.");
  const invitees = [...new Set((Array.isArray(selectedIds) ? selectedIds : []).map(String))]
    .filter(id => id && id !== String(userId));
  if (!invitees.length || invitees.length > 9 || invitees.some(id => !UUID_RE.test(id))) {
    throw fail("Choose between 1 and 9 friends to invite.");
  }
  return chatTransaction(env, async client => {
    const group = await client.query(
      `SELECT c.id FROM chat_conversations_cloudphone c
       JOIN chat_conversation_members_cloudphone owner ON owner.conversation_id=c.id
       WHERE c.id=$1 AND c.kind='group' AND owner.user_id=$2 AND owner.role='owner'
         AND owner.request_state='accepted' AND owner.hidden_at IS NULL FOR UPDATE OF c`, [conversationId, userId]);
    if (!group.rows.length) throw fail("Only the active group owner can invite members.", 403);
    const existing = await client.query(
      `SELECT count(*)::int AS count FROM chat_conversation_members_cloudphone
       WHERE conversation_id=$1 AND hidden_at IS NULL AND request_state='accepted'`, [conversationId]);
    let slots = 10 - Number(existing.rows[0]?.count || 0);
    for (const invitee of invitees) {
      if (slots <= 0) throw fail("This group is full. Groups can have up to 10 members.");
      if (await isBlocked(client, userId, invitee)) throw fail("One of those accounts isn’t available.", 403);
      if (!await areFriends(client, userId, invitee)) throw fail("Groups can only include your friends.", 403);
      const user = await client.query(`SELECT 1 FROM users_cloudphone WHERE id=$1`, [invitee]);
      if (!user.rows.length) throw fail("One of those accounts could not be found.", 404);
      const inserted = await client.query(
        `INSERT INTO chat_conversation_members_cloudphone
         (conversation_id, user_id, role, request_state, hidden_at, joined_at)
         VALUES ($1, $2, 'member', 'accepted', NULL, now())
         ON CONFLICT (conversation_id, user_id) DO UPDATE
           SET role='member', request_state='accepted', hidden_at=NULL, joined_at=now()
         WHERE chat_conversation_members_cloudphone.hidden_at IS NOT NULL OR chat_conversation_members_cloudphone.request_state<>'accepted'
         RETURNING user_id`, [conversationId, invitee]);
      if (inserted.rows.length) slots--;
    }
    await client.query(`UPDATE chat_conversations_cloudphone SET updated_at=now() WHERE id=$1`, [conversationId]);
    return { ok: true };
  });
}

async function removeGroupMember(userId, conversationId, memberId, env) {
  if (!UUID_RE.test(String(conversationId || "")) || !UUID_RE.test(String(memberId || "")) || String(memberId) === String(userId)) {
    throw fail("Choose an active member to remove.");
  }
  return chatTransaction(env, async client => {
    const owner = await client.query(
      `SELECT 1 FROM chat_conversations_cloudphone c
       JOIN chat_conversation_members_cloudphone mine ON mine.conversation_id=c.id
       WHERE c.id=$1 AND c.kind='group' AND mine.user_id=$2 AND mine.role='owner'
         AND mine.request_state='accepted' AND mine.hidden_at IS NULL FOR UPDATE OF c`, [conversationId, userId]);
    if (!owner.rows.length) throw fail("Only the active group owner can remove members.", 403);
    const { rowCount } = await client.query(
      `UPDATE chat_conversation_members_cloudphone target SET hidden_at=now()
       WHERE target.conversation_id=$1 AND target.user_id=$2 AND target.role='member'
         AND target.request_state='accepted' AND target.hidden_at IS NULL`, [conversationId, memberId]);
    if (!rowCount) throw fail("That member is no longer in this group.", 404);
    await client.query(`UPDATE chat_conversations_cloudphone SET updated_at=now() WHERE id=$1`, [conversationId]);
    return { ok: true };
  });
}

async function transferGroupOwner(userId, conversationId, memberId, env) {
  if (!UUID_RE.test(String(conversationId || "")) || !UUID_RE.test(String(memberId || "")) || String(memberId) === String(userId)) {
    throw fail("Choose another active group member.");
  }
  return chatTransaction(env, async client => {
    const owner = await client.query(
      `SELECT 1 FROM chat_conversations_cloudphone c
       JOIN chat_conversation_members_cloudphone mine ON mine.conversation_id=c.id
       JOIN chat_conversation_members_cloudphone target ON target.conversation_id=c.id AND target.user_id=$3
       WHERE c.id=$1 AND c.kind='group' AND mine.user_id=$2 AND mine.role='owner'
         AND mine.request_state='accepted' AND mine.hidden_at IS NULL
         AND target.request_state='accepted' AND target.hidden_at IS NULL FOR UPDATE OF c`, [conversationId, userId, memberId]);
    if (!owner.rows.length) throw fail("Only the active group owner can transfer ownership to a current member.", 403);
    await client.query(
      `UPDATE chat_conversation_members_cloudphone SET role='member'
       WHERE conversation_id=$1 AND user_id=$2`, [conversationId, userId]);
    await client.query(
      `UPDATE chat_conversation_members_cloudphone SET role='owner'
       WHERE conversation_id=$1 AND user_id=$2`, [conversationId, memberId]);
    await client.query(`UPDATE chat_conversations_cloudphone SET updated_at=now() WHERE id=$1`, [conversationId]);
    return { ok: true };
  });
}

async function leaveConversation(userId, conversationId, env) {
  if (!UUID_RE.test(String(conversationId || ""))) throw fail("Choose a conversation first.");
  return chatTransaction(env, async client => {
    const { rows } = await client.query(
      `SELECT c.kind, member.role FROM chat_conversations_cloudphone c
       JOIN chat_conversation_members_cloudphone member ON member.conversation_id=c.id
       WHERE c.id=$1 AND member.user_id=$2 AND member.hidden_at IS NULL
         AND member.request_state='accepted' FOR UPDATE OF c`, [conversationId, userId]);
    if (!rows.length || rows[0].kind !== "group") throw fail("That group is no longer available.", 404);
    if (rows[0].role === "owner") {
      const nextOwner = await client.query(
        `SELECT user_id FROM chat_conversation_members_cloudphone
         WHERE conversation_id=$1 AND user_id<>$2 AND request_state='accepted' AND hidden_at IS NULL
         ORDER BY joined_at, user_id LIMIT 1 FOR UPDATE`, [conversationId, userId]);
      if (nextOwner.rows.length) {
        await client.query(
          `UPDATE chat_conversation_members_cloudphone SET role='owner'
           WHERE conversation_id=$1 AND user_id=$2`, [conversationId, nextOwner.rows[0].user_id]);
      }
    }
    await client.query(
      `UPDATE chat_conversation_members_cloudphone SET hidden_at=now()
       WHERE conversation_id=$1 AND user_id=$2 AND hidden_at IS NULL`, [conversationId, userId]);
    await client.query(`UPDATE chat_conversations_cloudphone SET updated_at=now() WHERE id=$1`, [conversationId]);
    return { ok: true };
  });
}

async function markConversationRead(userId, conversationId, env) {
  if (!UUID_RE.test(String(conversationId || ""))) throw fail("Choose a conversation first.");
  return chatTransaction(env, async client => {
    await assertConversationAccess(client, conversationId, userId);
    await client.query(
      `UPDATE chat_conversation_members_cloudphone
       SET last_read_at=now()
       WHERE conversation_id=$1 AND user_id=$2 AND request_state='accepted' AND hidden_at IS NULL`,
      [conversationId, userId]);
    return { ok: true };
  });
}

async function heartbeat(userId, env) {
  await chatQuery(env,
    `INSERT INTO chat_presence_cloudphone (user_id, status, updated_at)
     VALUES ($1, 'online', now())
     ON CONFLICT (user_id) DO UPDATE SET updated_at=now()`, [userId]);
  await chatQuery(env,
    `DELETE FROM chat_typing_cloudphone WHERE updated_at < now()-interval '2 minutes'`);
  return { ok: true };
}

async function updatePresence(userId, status, customStatus, emoji, expiresIn, env) {
  const nextStatus = String(status || "online").toLowerCase();
  if (!["online", "idle", "dnd", "invisible"].includes(nextStatus)) throw fail("Choose online, idle, do not disturb or appear offline.");
  const custom = cleanText(customStatus, 80) || null;
  const statusEmoji = custom ? cleanText(emoji, 8) || null : null;
  const expires = custom ? Number(expiresIn || 0) : 0;
  if (![0, 15, 60, 240, 1440].includes(expires)) throw fail("Choose a supported custom-status expiration.");
  const invisible = nextStatus === "invisible";
  const storedStatus = invisible ? "online" : nextStatus;
  await chatQuery(env,
    `INSERT INTO chat_presence_cloudphone
       (user_id, status, is_invisible, custom_status, custom_status_emoji, custom_status_expires_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $6::int=0 THEN NULL ELSE now()+($6::int * interval '1 minute') END, now())
     ON CONFLICT (user_id) DO UPDATE SET
       status=EXCLUDED.status, is_invisible=EXCLUDED.is_invisible,
       custom_status=EXCLUDED.custom_status, custom_status_emoji=EXCLUDED.custom_status_emoji,
       custom_status_expires_at=EXCLUDED.custom_status_expires_at, updated_at=now()`,
    [userId, storedStatus, invisible, custom, statusEmoji, expires]);
  return { ok: true, presence: { status: nextStatus, customStatus: custom, customStatusEmoji: statusEmoji } };
}

async function updateTyping(userId, conversationId, typing, env) {
  if (!UUID_RE.test(String(conversationId || ""))) throw fail("Choose a conversation first.");
  return chatTransaction(env, async client => {
    const { rows } = await client.query(
      `SELECT c.kind, channel.id AS channel_id, channel.server_id
       FROM chat_conversations_cloudphone c
       JOIN chat_conversation_members_cloudphone m ON m.conversation_id=c.id
       LEFT JOIN chat_channels_cloudphone channel ON channel.conversation_id=c.id
       WHERE c.id=$1 AND m.user_id=$2 AND m.request_state='accepted' AND m.hidden_at IS NULL
       LIMIT 1`, [conversationId, userId]);
    if (!rows.length) throw fail("That conversation isn’t available.", 404);
    if (rows[0].channel_id) {
      const permissions = await getChannelPermissionMask(client, rows[0].channel_id, rows[0].server_id, userId);
      if (permissions === null || (permissions & (CHANNEL_PERMISSION.VIEW | CHANNEL_PERMISSION.SEND)) !== (CHANNEL_PERMISSION.VIEW | CHANNEL_PERMISSION.SEND)) {
        throw fail("That channel isn’t available.", 404);
      }
    }
    if (rows[0].kind === "direct") {
      const { rows: others } = await client.query(
        `SELECT user_id FROM chat_conversation_members_cloudphone
         WHERE conversation_id=$1 AND user_id<>$2 AND hidden_at IS NULL`, [conversationId, userId]);
      for (const other of others) if (await isBlocked(client, userId, other.user_id)) throw fail("That conversation isn’t available.", 404);
    }
    if (typing === true) {
      await client.query(
        `INSERT INTO chat_typing_cloudphone (conversation_id, user_id, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (conversation_id, user_id) DO UPDATE SET updated_at=now()`, [conversationId, userId]);
    } else {
      await client.query(`DELETE FROM chat_typing_cloudphone WHERE conversation_id=$1 AND user_id=$2`, [conversationId, userId]);
    }
    return { ok: true };
  });
}

async function toggleReaction(userId, messageId, emoji, env) {
  const allowed = new Set(["👍", "❤️", "😂", "🎉", "👀", "😮", "😢", "🔥"]);
  if (!UUID_RE.test(String(messageId || "")) || !allowed.has(String(emoji || ""))) throw fail("Choose a valid reaction.");
  return chatTransaction(env, async client => {
    const { rows } = await client.query(
      `SELECT m.conversation_id FROM chat_messages_cloudphone m
       JOIN chat_conversation_members_cloudphone member ON member.conversation_id=m.conversation_id
       WHERE m.id=$1 AND member.user_id=$2 AND member.request_state='accepted'
         AND member.hidden_at IS NULL FOR UPDATE OF m`, [messageId, userId]);
    if (!rows.length) throw fail("That message isn’t available.", 404);
    await assertConversationAccess(client, rows[0].conversation_id, userId);
    const removed = await client.query(
      `DELETE FROM chat_message_reactions_cloudphone
       WHERE message_id=$1 AND user_id=$2 AND emoji=$3 RETURNING message_id`, [messageId, userId, emoji]);
    if (removed.rows.length) return { ok: true, reacted: false };
    await client.query(
      `INSERT INTO chat_message_reactions_cloudphone (message_id, user_id, emoji)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [messageId, userId, emoji]);
    return { ok: true, reacted: true };
  });
}

async function togglePin(userId, messageId, env) {
  if (!UUID_RE.test(String(messageId || ""))) throw fail("Choose a valid message.");
  return chatTransaction(env, async client => {
    const found = await client.query(
      `SELECT message.conversation_id FROM chat_messages_cloudphone message
       JOIN chat_conversation_members_cloudphone member ON member.conversation_id=message.conversation_id
       WHERE message.id=$1 AND member.user_id=$2 AND member.request_state='accepted'
         AND member.hidden_at IS NULL FOR UPDATE OF message`, [messageId, userId]);
    if (!found.rows.length) throw fail("That message isn’t available.", 404);
    await assertConversationAccess(client, found.rows[0].conversation_id, userId, { requireManageMessages: true });
    const { rows } = await client.query(
      `UPDATE chat_messages_cloudphone
       SET is_pinned=NOT is_pinned,
           pinned_by=CASE WHEN is_pinned THEN NULL ELSE $2 END,
           pinned_at=CASE WHEN is_pinned THEN NULL ELSE now() END
       WHERE id=$1 RETURNING is_pinned`, [messageId, userId]);
    return { ok: true, pinned: rows[0].is_pinned };
  });
}

async function toggleBookmark(userId, messageId, env) {
  if (!UUID_RE.test(String(messageId || ""))) throw fail("Choose a valid message.");
  return chatTransaction(env, async client => {
    const found = await client.query(
      `SELECT message.conversation_id FROM chat_messages_cloudphone message
       JOIN chat_conversation_members_cloudphone member ON member.conversation_id=message.conversation_id
       WHERE message.id=$1 AND member.user_id=$2 AND member.request_state='accepted'
         AND member.hidden_at IS NULL FOR UPDATE OF message`, [messageId, userId]);
    if (!found.rows.length) throw fail("That message isn’t available.", 404);
    await assertConversationAccess(client, found.rows[0].conversation_id, userId);
    const removed = await client.query(
      `DELETE FROM chat_message_bookmarks_cloudphone WHERE message_id=$1 AND user_id=$2 RETURNING message_id`,
      [messageId, userId]);
    if (removed.rows.length) return { ok: true, bookmarked: false };
    await client.query(
      `INSERT INTO chat_message_bookmarks_cloudphone (user_id,message_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [userId, messageId]);
    return { ok: true, bookmarked: true };
  });
}

async function editMessage(userId, messageId, content, env) {
  const body = String(content ?? "").trim();
  if (!UUID_RE.test(String(messageId || "")) || !body) throw fail("Write a message before saving.");
  if (body.length > MAX_MESSAGE) throw fail(`Messages must be ${MAX_MESSAGE} characters or fewer.`);
  return chatTransaction(env, async client => {
    const found = await client.query(
      `SELECT m.body, m.conversation_id FROM chat_messages_cloudphone m
       JOIN chat_conversation_members_cloudphone member ON member.conversation_id=m.conversation_id
       WHERE m.id=$1 AND m.sender_id=$2 AND member.user_id=$2 AND member.request_state='accepted'
         AND member.hidden_at IS NULL FOR UPDATE OF m`, [messageId, userId]);
    if (!found.rows.length) throw fail("You can only edit your own messages in an open conversation.", 404);
    await assertConversationAccess(client, found.rows[0].conversation_id, userId, { requireSend: true });
    await client.query(
      `INSERT INTO chat_message_edits_cloudphone (message_id, editor_id, previous_body)
       VALUES ($1, $2, $3)`, [messageId, userId, found.rows[0].body]);
    await client.query(
      `UPDATE chat_messages_cloudphone SET body=$2, edited_at=now() WHERE id=$1`, [messageId, body]);
    await client.query(`DELETE FROM chat_message_mentions_cloudphone WHERE message_id=$1`, [messageId]);
    const names = [...new Set([...body.matchAll(/@([A-Za-z0-9_.-]{3,32})/g)].map(match => match[1].toLowerCase()))].slice(0, 20);
    if (names.length) {
      const mentioned = await client.query(
        `SELECT u.id FROM users_cloudphone u
         JOIN chat_conversation_members_cloudphone m ON m.user_id=u.id
         WHERE m.conversation_id=$1 AND m.hidden_at IS NULL AND m.request_state='accepted'
           AND lower(u.username)=ANY($2::text[]) AND u.id<>$3`, [found.rows[0].conversation_id, names, userId]);
      for (const recipient of mentioned.rows) await client.query(
        `INSERT INTO chat_message_mentions_cloudphone (message_id, conversation_id, user_id)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [messageId, found.rows[0].conversation_id, recipient.id]);
    }
    await client.query(`UPDATE chat_conversations_cloudphone SET updated_at=now() WHERE id=$1`, [found.rows[0].conversation_id]);
    return { ok: true };
  });
}

async function deleteMessage(userId, messageId, env) {
  if (!UUID_RE.test(String(messageId || ""))) throw fail("Choose a valid message.");
  return chatTransaction(env, async client => {
    const found = await client.query(
      `SELECT message.conversation_id, message.sender_id FROM chat_messages_cloudphone message
       JOIN chat_conversation_members_cloudphone member ON member.conversation_id=message.conversation_id
       WHERE message.id=$1 AND member.user_id=$2
         AND member.request_state='accepted' AND member.hidden_at IS NULL FOR UPDATE OF message`, [messageId, userId]);
    if (!found.rows.length) throw fail("That message isn’t available.", 404);
    const access = await assertConversationAccess(client, found.rows[0].conversation_id, userId);
    if (String(found.rows[0].sender_id) !== String(userId) && !access.canModerateMessages) {
      throw fail("You can only delete your own messages in this conversation.", 403);
    }
    await client.query(`DELETE FROM chat_messages_cloudphone WHERE id=$1`, [messageId]);
    await client.query(`UPDATE chat_conversations_cloudphone SET updated_at=now() WHERE id=$1`, [found.rows[0].conversation_id]);
    return { ok: true };
  });
}

async function getMessageHistory(userId, messageId, env) {
  if (!UUID_RE.test(String(messageId || ""))) throw fail("Choose a valid message.");
  const access = await chatQuery(env,
    `SELECT message.conversation_id FROM chat_messages_cloudphone message
     JOIN chat_conversation_members_cloudphone member ON member.conversation_id=message.conversation_id
     WHERE message.id=$1 AND member.user_id=$2 AND member.request_state='accepted' AND member.hidden_at IS NULL
     LIMIT 1`, [messageId, userId]);
  if (!access.rows.length) throw fail("That message isn’t available.", 404);
  await assertConversationAccess({ query: (sql, params) => chatQuery(env, sql, params) }, access.rows[0].conversation_id, userId);
  const { rows } = await chatQuery(env,
    `SELECT previous_body AS "previousBody", edited_at AS "editedAt"
     FROM chat_message_edits_cloudphone WHERE message_id=$1
     ORDER BY edited_at DESC LIMIT 20`, [messageId]);
  return { ok: true, history: rows };
}

function parseSearch(raw) {
  const parts = String(raw || "").match(/(?:[^\s\"]+|\"[^\"]*\")+/g) || [];
  const filters = { text: [], from: null, in: null, hasLink: false, after: null, before: null };
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower.startsWith("from:")) filters.from = part.slice(5).replace(/^@/, "").replaceAll('"', "").slice(0, 32) || null;
    else if (lower.startsWith("in:")) filters.in = part.slice(3).replaceAll('"', "").slice(0, 60) || null;
    else if (lower === "has:link") filters.hasLink = true;
    else if (lower.startsWith("after:")) filters.after = part.slice(6);
    else if (lower.startsWith("before:")) filters.before = part.slice(7);
    else filters.text.push(part.replaceAll('"', ""));
  }
  return filters;
}

function validSearchDate(value, label) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw fail(`${label} must use YYYY-MM-DD.`);
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) {
    throw fail(`${label} isn’t a valid calendar date.`);
  }
  return value;
}

async function searchMessages(userId, raw, env) {
  const filters = parseSearch(cleanText(raw, 250));
  const text = filters.text.join(" ").trim();
  if (text.length < 2 && !filters.from && !filters.in && !filters.hasLink && !filters.after && !filters.before) return { ok: true, results: [] };
  const after = validSearchDate(filters.after, "after");
  const before = validSearchDate(filters.before, "before");
  if (after && before && after > before) throw fail("The after date must be before or equal to the before date.");
  const { rows } = await chatQuery(env,
    `SELECT message.id, message.conversation_id AS "conversationId", message.body,
            message.created_at AS "createdAt", sender.id AS "senderId", sender.name AS "senderName",
            sender.username AS "senderUsername", conversation.kind, conversation.name
     FROM chat_messages_cloudphone message
     JOIN chat_conversation_members_cloudphone mine ON mine.conversation_id=message.conversation_id
     JOIN chat_conversations_cloudphone conversation ON conversation.id=message.conversation_id
     LEFT JOIN users_cloudphone sender ON sender.id=message.sender_id
     WHERE mine.user_id=$1 AND mine.request_state='accepted' AND mine.hidden_at IS NULL
       AND ($2::text='' OR to_tsvector('simple', message.body) @@ websearch_to_tsquery('simple', $2))
       AND ($3::text IS NULL OR lower(sender.username)=lower($3))
       AND ($4::text IS NULL OR (conversation.kind='group' AND conversation.name ILIKE '%'||$4||'%')
            OR (conversation.kind='direct' AND EXISTS (
              SELECT 1 FROM chat_conversation_members_cloudphone other
              JOIN users_cloudphone person ON person.id=other.user_id
              WHERE other.conversation_id=conversation.id AND other.user_id<>$1
                AND (person.username ILIKE '%'||$4||'%' OR person.name ILIKE '%'||$4||'%')
            )))
       AND (NOT $5::boolean OR message.body ~* 'https?://')
       AND ($6::date IS NULL OR message.created_at >= $6::date)
       AND ($7::date IS NULL OR message.created_at < $7::date + interval '1 day')
       AND NOT EXISTS (
         SELECT 1 FROM chat_blocks_cloudphone b
         JOIN chat_conversation_members_cloudphone other ON other.conversation_id=conversation.id
         WHERE conversation.kind='direct' AND other.user_id<>$1
           AND ((b.blocker_id=$1 AND b.blocked_id=other.user_id) OR (b.blocker_id=other.user_id AND b.blocked_id=$1))
       )
       AND (message.sender_id=$1 OR NOT EXISTS (
         SELECT 1 FROM chat_channels_cloudphone shadow_channel
         JOIN chat_server_members_cloudphone shadow_member ON shadow_member.server_id=shadow_channel.server_id
         WHERE shadow_channel.conversation_id=message.conversation_id
           AND shadow_member.user_id=message.sender_id AND shadow_member.is_shadowbanned=true
       ))
       ${CHANNEL_VIEW_FILTER_SQL}
     ORDER BY message.created_at DESC LIMIT 40`,
    [userId, text, filters.from, filters.in, filters.hasLink, after, before]);
  return { ok: true, results: rows };
}

async function getMessageDraft(userId, conversationId, env) {
  if (!UUID_RE.test(String(conversationId || ""))) throw fail("Choose a conversation first.");
  await assertConversationAccess({ query: (sql, params) => chatQuery(env, sql, params) }, conversationId, userId);
  const { rows } = await chatQuery(env,
    `SELECT draft.body FROM chat_message_drafts_cloudphone draft
     WHERE draft.user_id=$1 AND draft.conversation_id=$2 LIMIT 1`, [userId, conversationId]);
  return { ok: true, body: rows[0]?.body || "" };
}

async function saveMessageDraft(userId, conversationId, rawBody, env) {
  if (!UUID_RE.test(String(conversationId || ""))) throw fail("Choose a conversation first.");
  const body = String(rawBody ?? "");
  if (body.length > MAX_MESSAGE) throw fail(`Drafts must be ${MAX_MESSAGE} characters or fewer.`);
  return chatTransaction(env, async client => {
    await assertConversationAccess(client, conversationId, userId, { requireSend: true });
    if (!body.trim()) {
      await client.query(`DELETE FROM chat_message_drafts_cloudphone WHERE user_id=$1 AND conversation_id=$2`, [userId, conversationId]);
      return { ok: true, saved: false };
    }
    await client.query(
      `INSERT INTO chat_message_drafts_cloudphone (user_id,conversation_id,body,updated_at)
       VALUES ($1,$2,$3,now())
       ON CONFLICT (user_id,conversation_id) DO UPDATE SET body=EXCLUDED.body,updated_at=now()`,
      [userId, conversationId, body]);
    return { ok: true, saved: true };
  });
}

async function getSavedMessages(userId, env) {
  const { rows } = await chatQuery(env,
    `SELECT message.id, message.conversation_id AS "conversationId", message.body,
            message.created_at AS "createdAt", message.sender_id AS "senderId",
            sender.name AS "senderName", sender.username AS "senderUsername",
            conversation.kind, conversation.name,
            channel.name AS "channelName", server.name AS "serverName",
            bookmark.created_at AS "bookmarkedAt"
     FROM chat_message_bookmarks_cloudphone bookmark
     JOIN chat_messages_cloudphone message ON message.id=bookmark.message_id
     JOIN chat_conversations_cloudphone conversation ON conversation.id=message.conversation_id
     JOIN chat_conversation_members_cloudphone mine ON mine.conversation_id=conversation.id
       AND mine.user_id=$1 AND mine.request_state='accepted' AND mine.hidden_at IS NULL
     LEFT JOIN users_cloudphone sender ON sender.id=message.sender_id
     LEFT JOIN chat_channels_cloudphone channel ON channel.conversation_id=conversation.id
     LEFT JOIN chat_servers_cloudphone server ON server.id=channel.server_id
     WHERE bookmark.user_id=$1
       AND NOT EXISTS (
         SELECT 1 FROM chat_blocks_cloudphone blocked
         JOIN chat_conversation_members_cloudphone other ON other.conversation_id=conversation.id
         WHERE conversation.kind='direct' AND other.user_id<>$1
           AND ((blocked.blocker_id=$1 AND blocked.blocked_id=other.user_id)
             OR (blocked.blocker_id=other.user_id AND blocked.blocked_id=$1))
       )
       AND (message.sender_id=$1 OR NOT EXISTS (
         SELECT 1 FROM chat_channels_cloudphone shadow_channel
         JOIN chat_server_members_cloudphone shadow_member ON shadow_member.server_id=shadow_channel.server_id
         WHERE shadow_channel.conversation_id=message.conversation_id
           AND shadow_member.user_id=message.sender_id AND shadow_member.is_shadowbanned=true
       ))
       ${CHANNEL_VIEW_FILTER_SQL}
     ORDER BY bookmark.created_at DESC LIMIT 60`, [userId]);
  return { ok: true, messages: rows };
}

export async function onRequestGet({ request, env }) {
  const user = await getUser(request, env);
  if (!user) return json({ error: "Please log in to use Nish Chat." }, 401);
  if (!dbConfigured(env)) return json({ error: "Chat is temporarily unavailable." }, 503);
  try {
    await ensureSchema(env);
    const url = new URL(request.url);
    const messageHistory = url.searchParams.get("messageHistory");
    if (messageHistory !== null) return json(await getMessageHistory(user.id, messageHistory, env));
    const draftFor = url.searchParams.get("draftFor");
    if (draftFor !== null) return json(await getMessageDraft(user.id, draftFor, env));
    if (url.searchParams.has("saved")) return json(await getSavedMessages(user.id, env));
    const messageSearch = url.searchParams.get("messageSearch");
    if (messageSearch !== null) return json(await searchMessages(user.id, messageSearch, env));
    const search = url.searchParams.get("search");
    if (search !== null) return json(await searchUsers(user.id, search, env));
    const conversationId = url.searchParams.get("conversationId");
    if (conversationId) return json(await getConversation(user.id, conversationId, env, url.searchParams.get("focusMessageId")));
    return json(await getOverview(user.id, env));
  } catch (error) {
    return json({ error: error.status ? error.message : "Chat is temporarily unavailable." }, error.status || 503);
  }
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  const user = await getUser(request, env);
  if (!user) return json({ error: "Please log in to use Nish Chat." }, 401);
  if (!dbConfigured(env)) return json({ error: "Chat is temporarily unavailable." }, 503);
  try {
    await ensureSchema(env);
    const body = await request.json().catch(() => ({}));
    let result;
    switch (body.action) {
      case "send_friend_request": result = await sendFriendRequest(user.id, body.username, env); break;
      case "respond_friend_request": result = await respondFriendRequest(user.id, body.requestId, body.accept === true, env); break;
      case "cancel_friend_request": result = await cancelFriendRequest(user.id, body.requestId, env); break;
      case "remove_friend": result = await removeFriend(user.id, String(body.userId || ""), env); break;
      case "open_dm": {
        const direct = await createDirectConversation(user.id, body.userId, env, false);
        result = { ok: true, conversationId: direct.conversationId };
        break;
      }
      case "create_group": result = await createGroup(user.id, body.name, body.memberIds, env); break;
      case "group_details": result = await updateGroupDetails(user.id, body.conversationId, body.name, body.topic, env); break;
      case "group_add_members": result = await addGroupMembers(user.id, body.conversationId, body.memberIds, env); break;
      case "group_remove_member": result = await removeGroupMember(user.id, body.conversationId, body.memberId, env); break;
      case "group_transfer_owner": result = await transferGroupOwner(user.id, body.conversationId, body.memberId, env); break;
      case "send_message": result = await sendMessage(user.id, body, env); break;
      case "respond_message_request": result = await respondMessageRequest(user.id, body.conversationId, body.accept === true, env); break;
      case "block_user": result = await blockUser(user.id, String(body.userId || ""), env); break;
      case "unblock_user": result = await unblockUser(user.id, String(body.userId || ""), env); break;
      case "leave_group": result = await leaveConversation(user.id, body.conversationId, env); break;
      case "mark_read": result = await markConversationRead(user.id, body.conversationId, env); break;
      case "set_notification_preference": result = await setNotificationPreference(user.id, body.conversationId, body.mode, env); break;
      case "save_draft": result = await saveMessageDraft(user.id, body.conversationId, body.body, env); break;
      case "presence_heartbeat": result = await heartbeat(user.id, env); break;
      case "set_presence": result = await updatePresence(user.id, body.status, body.customStatus, body.customStatusEmoji, body.customStatusExpiresIn, env); break;
      case "typing": result = await updateTyping(user.id, body.conversationId, body.typing === true, env); break;
      case "toggle_reaction": result = await toggleReaction(user.id, body.messageId, body.emoji, env); break;
      case "toggle_pin": result = await togglePin(user.id, body.messageId, env); break;
      case "toggle_bookmark": result = await toggleBookmark(user.id, body.messageId, env); break;
      case "edit_message": result = await editMessage(user.id, body.messageId, body.message, env); break;
      case "delete_message": result = await deleteMessage(user.id, body.messageId, env); break;
      default: throw fail("Choose a supported chat action.");
    }
    return json(result);
  } catch (error) {
    const status = error.status || (error.code === "23505" ? 409 : 503);
    const message = error.status || error.code === "23505"
      ? error.message || "That request already exists."
      : "Chat is temporarily unavailable. Please try again.";
    return json({ error: message }, status);
  }
}
