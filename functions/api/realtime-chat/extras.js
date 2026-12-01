import { chatQuery } from "../../_lib/realtime-chat.js";
import { json } from "../../_lib/http.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail = (message, status = 400) => json({ error: message }, status);
const text = (value, limit) => String(value ?? "").trim().slice(0, limit);
const channelName = value => text(value, 40).toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

async function serverAccess(serverId, userId, env) {
  const { rows } = await chatQuery(env,
    `SELECT server.id,server.owner_id,server.is_locked,member.role
     FROM realtime_chat_servers server
     LEFT JOIN realtime_chat_server_members member ON member.server_id=server.id AND member.user_id=$2
     WHERE server.id=$1 LIMIT 1`, [serverId, userId]);
  return rows[0] || null;
}

function canManageServer(server, userId) {
  return Boolean(server && (String(server.owner_id) === String(userId) || ["owner", "admin"].includes(server.role)));
}

async function channelAccess(channelId, userId, env) {
  const { rows } = await chatQuery(env,
    `SELECT channel.id,channel.server_id,channel.name,channel.channel_type,channel.is_private,
            channel.is_locked,channel.is_nsfw,channel.slow_mode_seconds,channel.category_id,
            server.owner_id,server.is_locked AS server_locked,member.role,
            EXISTS(SELECT 1 FROM realtime_chat_channel_members access
                   WHERE access.channel_id=channel.id AND access.user_id=$2) AS channel_member
     FROM realtime_chat_channels channel
     JOIN realtime_chat_servers server ON server.id=channel.server_id
     LEFT JOIN realtime_chat_server_members member ON member.server_id=server.id AND member.user_id=$2
     WHERE channel.id=$1 LIMIT 1`, [channelId, userId]);
  const channel = rows[0];
  if (!channel || (!channel.role && String(channel.owner_id) !== String(userId))) return null;
  const manager = canManageServer(channel, userId);
  if (channel.is_private && !channel.channel_member && !manager) return null;
  return { ...channel, manager };
}

async function writeAudit(env, serverId, actorId, action, targetId = null, details = {}) {
  await chatQuery(env,
    `INSERT INTO realtime_chat_audit_logs(server_id,actor_id,action,target_id,details)
     VALUES($1,$2,$3,$4,$5::jsonb)`,
    [serverId, actorId, action, targetId, JSON.stringify(details)]);
}

async function updateServer(request, env, user, serverId) {
  if (!UUID.test(serverId)) return fail("Invalid server.", 404);
  const access = await serverAccess(serverId, user.id, env);
  if (!access) return fail("Server not found.", 404);
  if (!canManageServer(access, user.id)) return fail("Only server admins can change server settings.", 403);
  const body = await request.json().catch(() => ({}));
  const name = text(body.name, 60);
  const description = text(body.description, 240);
  if (name.length < 2 || typeof body.isPublic !== "boolean" || typeof body.isLocked !== "boolean") {
    return fail("Choose a server name, visibility, and lock state.");
  }
  const { rows } = await chatQuery(env,
    `UPDATE realtime_chat_servers SET name=$2,description=$3,is_public=$4,is_locked=$5
     WHERE id=$1 RETURNING id,name,description,icon_color,is_public,is_locked`,
    [serverId, name, description, body.isPublic, body.isLocked]);
  await writeAudit(env, serverId, user.id, "server_settings_updated", serverId,
    { name, isPublic: body.isPublic, isLocked: body.isLocked });
  return json({ server: rows[0] });
}

async function updateChannel(request, env, user, serverId, channelId) {
  if (!UUID.test(serverId) || !UUID.test(channelId)) return fail("Invalid channel.", 404);
  const server = await serverAccess(serverId, user.id, env);
  if (!server) return fail("Server not found.", 404);
  if (!canManageServer(server, user.id)) return fail("Only server admins can change channels.", 403);
  const { rows: existing } = await chatQuery(env,
    `SELECT id,name FROM realtime_chat_channels WHERE id=$1 AND server_id=$2`, [channelId, serverId]);
  if (!existing.length) return fail("Channel not found.", 404);
  const body = await request.json().catch(() => ({}));
  const name = channelName(body.name);
  const type = ["text", "announcement"].includes(body.type) ? body.type : "text";
  const topic = text(body.topic, 120);
  const description = text(body.description, 240);
  const slowMode = Number(body.slowModeSeconds ?? 0);
  const categoryId = body.categoryId ? String(body.categoryId) : null;
  if (!name || !Number.isInteger(slowMode) || slowMode < 0 || slowMode > 21600) return fail("Choose a valid channel name and slow-mode value.");
  if (categoryId) {
    if (!UUID.test(categoryId)) return fail("Choose a valid channel category.");
    const category = await chatQuery(env,
      `SELECT 1 FROM realtime_chat_categories WHERE id=$1 AND server_id=$2`, [categoryId, serverId]);
    if (!category.rows.length) return fail("That category is not in this server.", 400);
  }
  const isPrivate = body.isPrivate === true;
  const isNsfw = body.isNsfw === true;
  const isLocked = body.isLocked === true;
  const numericIds = [...new Set((Array.isArray(body.memberIds) ? body.memberIds : []).map(String))];
  if (numericIds.length > 100 || numericIds.some(id => !/^\d{1,18}$/.test(id))) return fail("Choose up to 100 valid channel members.");
  const joined = await chatQuery(env,
    `SELECT member.user_id,user.numeric_id FROM realtime_chat_server_members member
     JOIN users_cloudphone user ON user.id=member.user_id
     WHERE member.server_id=$1 AND (user.id=$2 OR user.numeric_id=ANY($3::bigint[]))`,
    [serverId, user.id, numericIds]);
  if (isPrivate && joined.rows.length !== new Set([String(user.numeric_id), ...numericIds]).size) {
    return fail("Private channels can only include current server members.", 403);
  }
  const memberUuids = joined.rows.map(row => row.user_id);
  await chatQuery(env,
    `UPDATE realtime_chat_channels SET name=$3,channel_type=$4,topic=$5,description=$6,
            category_id=$7,is_private=$8,is_nsfw=$9,slow_mode_seconds=$10,is_locked=$11
     WHERE id=$1 AND server_id=$2`,
    [channelId, serverId, name, type, topic, description, categoryId, isPrivate, isNsfw, slowMode, isLocked]);
  if (isPrivate) {
    if (!memberUuids.some(id => String(id) === String(user.id))) memberUuids.push(user.id);
    await chatQuery(env,
      `DELETE FROM realtime_chat_channel_members WHERE channel_id=$1 AND NOT (user_id=ANY($2::uuid[]))`,
      [channelId, memberUuids]);
    for (const memberId of memberUuids) await chatQuery(env,
      `INSERT INTO realtime_chat_channel_members(channel_id,user_id,added_by)
       VALUES($1,$2,$3) ON CONFLICT(channel_id,user_id) DO NOTHING`, [channelId, memberId, user.id]);
  } else {
    await chatQuery(env, `DELETE FROM realtime_chat_channel_members WHERE channel_id=$1`, [channelId]);
  }
  await writeAudit(env, serverId, user.id, "channel_settings_updated", channelId,
    { name, isPrivate, isNsfw, isLocked, slowModeSeconds: slowMode });
  return json({ ok: true, channelId });
}

async function deleteChannel(env, user, serverId, channelId) {
  if (!UUID.test(serverId) || !UUID.test(channelId)) return fail("Invalid channel.", 404);
  const server = await serverAccess(serverId, user.id, env);
  if (!server) return fail("Server not found.", 404);
  if (!canManageServer(server, user.id)) return fail("Only server admins can delete channels.", 403);
  const { rows } = await chatQuery(env,
    `SELECT name FROM realtime_chat_channels WHERE id=$1 AND server_id=$2`, [channelId, serverId]);
  if (!rows.length) return fail("Channel not found.", 404);
  await writeAudit(env, serverId, user.id, "channel_deleted", channelId, { name: rows[0].name });
  await chatQuery(env, `DELETE FROM realtime_chat_channels WHERE id=$1 AND server_id=$2`, [channelId, serverId]);
  return json({ ok: true, channelId });
}

async function moderateMember(request, env, user, serverId, numericId) {
  if (!UUID.test(serverId) || !/^\d{1,18}$/.test(numericId)) return fail("Invalid member.", 404);
  const server = await serverAccess(serverId, user.id, env);
  if (!server) return fail("Server not found.", 404);
  if (!canManageServer(server, user.id)) return fail("Only server admins can moderate members.", 403);
  const { rows: targetRows } = await chatQuery(env,
    `SELECT member.user_id,member.role,account.numeric_id FROM realtime_chat_server_members member
     JOIN users_cloudphone account ON account.id=member.user_id
     WHERE member.server_id=$1 AND account.numeric_id=$2`, [serverId, numericId]);
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || "");
  if (action === "unban") {
    const { rows: banned } = await chatQuery(env,
      `SELECT user_id FROM realtime_chat_server_bans ban JOIN users_cloudphone account ON account.id=ban.user_id
       WHERE ban.server_id=$1 AND account.numeric_id=$2`, [serverId, numericId]);
    if (!banned.length) return fail("That member is not banned.", 404);
    await chatQuery(env, `DELETE FROM realtime_chat_server_bans WHERE server_id=$1 AND user_id=$2`, [serverId, banned[0].user_id]);
    await writeAudit(env, serverId, user.id, "member_unbanned", banned[0].user_id, {});
    return json({ ok: true });
  }
  if (!targetRows.length) return fail("Member not found.", 404);
  const target = targetRows[0];
  if (String(target.user_id) === String(server.owner_id) || String(target.user_id) === String(user.id)) return fail("You cannot moderate this member.", 403);
  if (server.role === "admin" && target.role === "admin") return fail("Only the server owner can moderate another admin.", 403);
  if (action === "timeout") {
    const seconds = Number(body.seconds);
    if (!Number.isInteger(seconds) || seconds < 60 || seconds > 2592000) return fail("Timeout must be between 1 minute and 30 days.");
    await chatQuery(env,
      `UPDATE realtime_chat_server_members SET timed_out_until=now()+($3::int*interval '1 second') WHERE server_id=$1 AND user_id=$2`,
      [serverId, target.user_id, seconds]);
    await writeAudit(env, serverId, user.id, "member_timed_out", target.user_id, { seconds, reason: text(body.reason, 300) });
  } else if (action === "shadowban") {
    if (typeof body.enabled !== "boolean") return fail("Choose whether to enable or remove the shadowban.");
    await chatQuery(env,
      `UPDATE realtime_chat_server_members SET is_shadowbanned=$3 WHERE server_id=$1 AND user_id=$2`,
      [serverId, target.user_id, body.enabled]);
    await writeAudit(env, serverId, user.id, body.enabled ? "member_shadowbanned" : "member_unshadowbanned", target.user_id, { reason: text(body.reason, 300) });
  } else if (action === "kick" || action === "ban") {
    const reason = text(body.reason, 300);
    if (action === "ban") {
      const seconds = body.seconds == null ? 0 : Number(body.seconds);
      if (!Number.isInteger(seconds) || seconds < 0 || seconds > 31536000) return fail("Ban duration must be permanent or up to one year.");
      await chatQuery(env,
        `INSERT INTO realtime_chat_server_bans(server_id,user_id,banned_by,reason,expires_at)
         VALUES($1,$2,$3,$4,CASE WHEN $5::int=0 THEN NULL ELSE now()+($5::int*interval '1 second') END)
         ON CONFLICT(server_id,user_id) DO UPDATE SET banned_by=EXCLUDED.banned_by,reason=EXCLUDED.reason,expires_at=EXCLUDED.expires_at,created_at=now()`,
        [serverId, target.user_id, user.id, reason, seconds]);
    }
    await chatQuery(env,
      `DELETE FROM realtime_chat_channel_members access USING realtime_chat_channels channel
       WHERE access.channel_id=channel.id AND channel.server_id=$1 AND access.user_id=$2`, [serverId, target.user_id]);
    await chatQuery(env, `DELETE FROM realtime_chat_server_members WHERE server_id=$1 AND user_id=$2`, [serverId, target.user_id]);
    await writeAudit(env, serverId, user.id, action === "ban" ? "member_banned" : "member_kicked", target.user_id, { reason });
  } else {
    return fail("Choose timeout, shadowban, kick, ban, or unban.");
  }
  return json({ ok: true });
}

async function bookmarkMessage(env, user, messageId, scope) {
  if (!UUID.test(messageId)) return fail("Invalid message.", 404);
  if (scope === "server") {
    const { rows } = await chatQuery(env,
      `SELECT message.id,channel.id AS channel_id FROM realtime_chat_server_messages message
       JOIN realtime_chat_channels channel ON channel.id=message.channel_id
       JOIN realtime_chat_server_members member ON member.server_id=channel.server_id AND member.user_id=$2
       WHERE message.id=$1`, [messageId, user.id]);
    if (!rows.length || !await channelAccess(rows[0].channel_id, user.id, env)) return fail("Message not found.", 404);
    const exists = await chatQuery(env,
      `SELECT 1 FROM realtime_chat_server_bookmarks WHERE user_id=$1 AND message_id=$2`, [user.id, messageId]);
    if (exists.rows.length) await chatQuery(env,
      `DELETE FROM realtime_chat_server_bookmarks WHERE user_id=$1 AND message_id=$2`, [user.id, messageId]);
    else await chatQuery(env,
      `INSERT INTO realtime_chat_server_bookmarks(user_id,message_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [user.id, messageId]);
    return json({ ok: true, bookmarked: !exists.rows.length });
  }
  const { rows } = await chatQuery(env,
    `SELECT message.conversation_id FROM realtime_chat_messages message
     JOIN realtime_chat_members member ON member.conversation_id=message.conversation_id AND member.user_id=$2
     WHERE message.id=$1`, [messageId, user.id]);
  if (!rows.length) return fail("Message not found.", 404);
  const exists = await chatQuery(env,
    `SELECT 1 FROM realtime_chat_dm_bookmarks WHERE user_id=$1 AND message_id=$2`, [user.id, messageId]);
  if (exists.rows.length) await chatQuery(env,
    `DELETE FROM realtime_chat_dm_bookmarks WHERE user_id=$1 AND message_id=$2`, [user.id, messageId]);
  else await chatQuery(env,
    `INSERT INTO realtime_chat_dm_bookmarks(user_id,message_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [user.id, messageId]);
  return json({ ok: true, bookmarked: !exists.rows.length });
}

async function savedMessages(env, user) {
  const { rows } = await chatQuery(env,
    `SELECT message.id,message.content,message.created_at AS "createdAt",message.edited_at AS "editedAt",
            account.numeric_id AS "senderId",COALESCE(profile.display_name,account.name) AS "senderName",
            'dm'::text AS scope,conversation.name AS "contextName"
     FROM realtime_chat_dm_bookmarks bookmark
     JOIN realtime_chat_messages message ON message.id=bookmark.message_id
     JOIN realtime_chat_members member ON member.conversation_id=message.conversation_id AND member.user_id=bookmark.user_id
     JOIN realtime_chat_conversations conversation ON conversation.id=message.conversation_id
     JOIN users_cloudphone account ON account.id=message.sender_id
     LEFT JOIN realtime_chat_profiles profile ON profile.user_id=account.id
     WHERE bookmark.user_id=$1 AND message.deleted_at IS NULL
     UNION ALL
     SELECT message.id,message.content,message.created_at AS "createdAt",message.edited_at AS "editedAt",
            account.numeric_id AS "senderId",COALESCE(profile.display_name,account.name) AS "senderName",
            'server'::text AS scope,channel.name AS "contextName"
     FROM realtime_chat_server_bookmarks bookmark
     JOIN realtime_chat_server_messages message ON message.id=bookmark.message_id
     JOIN realtime_chat_channels channel ON channel.id=message.channel_id
     JOIN realtime_chat_server_members member ON member.server_id=channel.server_id AND member.user_id=bookmark.user_id
     JOIN users_cloudphone account ON account.id=message.sender_id
     LEFT JOIN realtime_chat_profiles profile ON profile.user_id=account.id
     WHERE bookmark.user_id=$1 AND message.deleted_at IS NULL
       AND (channel.is_private=false OR EXISTS(SELECT 1 FROM realtime_chat_channel_members cm WHERE cm.channel_id=channel.id AND cm.user_id=$1)
            OR member.role IN ('owner','admin'))
     ORDER BY "createdAt" DESC LIMIT 100`, [user.id]);
  return json({ messages: rows });
}

async function handleDraft(request, env, user, scope, targetId, method) {
  if (!UUID.test(targetId) || !["dm", "channel"].includes(scope)) return fail("Choose a valid draft location.");
  if (scope === "dm") {
    const access = await chatQuery(env,
      `SELECT 1 FROM realtime_chat_members WHERE conversation_id=$1 AND user_id=$2`, [targetId, user.id]);
    if (!access.rows.length) return fail("Conversation not found.", 404);
    if (method === "GET") {
      const { rows } = await chatQuery(env,
        `SELECT content,updated_at AS "updatedAt" FROM realtime_chat_dm_drafts WHERE user_id=$1 AND conversation_id=$2`, [user.id, targetId]);
      return json({ content: rows[0]?.content || "", updatedAt: rows[0]?.updatedAt || null });
    }
    if (method === "DELETE") {
      await chatQuery(env, `DELETE FROM realtime_chat_dm_drafts WHERE user_id=$1 AND conversation_id=$2`, [user.id, targetId]);
      return json({ ok: true });
    }
    const content = text((await request.json().catch(() => ({}))).content, 4000);
    if (!content) await chatQuery(env, `DELETE FROM realtime_chat_dm_drafts WHERE user_id=$1 AND conversation_id=$2`, [user.id, targetId]);
    else await chatQuery(env,
      `INSERT INTO realtime_chat_dm_drafts(user_id,conversation_id,content) VALUES($1,$2,$3)
       ON CONFLICT(user_id,conversation_id) DO UPDATE SET content=EXCLUDED.content,updated_at=now()`, [user.id, targetId, content]);
    return json({ ok: true });
  }
  const access = await channelAccess(targetId, user.id, env);
  if (!access) return fail("Channel not found.", 404);
  if (method === "GET") {
    const { rows } = await chatQuery(env,
      `SELECT content,updated_at AS "updatedAt" FROM realtime_chat_channel_drafts WHERE user_id=$1 AND channel_id=$2`, [user.id, targetId]);
    return json({ content: rows[0]?.content || "", updatedAt: rows[0]?.updatedAt || null });
  }
  if (method === "DELETE") {
    await chatQuery(env, `DELETE FROM realtime_chat_channel_drafts WHERE user_id=$1 AND channel_id=$2`, [user.id, targetId]);
    return json({ ok: true });
  }
  const content = text((await request.json().catch(() => ({}))).content, 4000);
  if (!content) await chatQuery(env, `DELETE FROM realtime_chat_channel_drafts WHERE user_id=$1 AND channel_id=$2`, [user.id, targetId]);
  else await chatQuery(env,
    `INSERT INTO realtime_chat_channel_drafts(user_id,channel_id,content) VALUES($1,$2,$3)
     ON CONFLICT(user_id,channel_id) DO UPDATE SET content=EXCLUDED.content,updated_at=now()`, [user.id, targetId, content]);
  return json({ ok: true });
}

async function channelNotification(request, env, user, channelId, method) {
  const access = await channelAccess(channelId, user.id, env);
  if (!access) return fail("Channel not found.", 404);
  if (method === "GET") {
    const { rows } = await chatQuery(env,
      `SELECT mode FROM realtime_chat_notification_overrides WHERE user_id=$1 AND channel_id=$2`, [user.id, channelId]);
    return json({ mode: rows[0]?.mode || "all" });
  }
  const mode = String((await request.json().catch(() => ({}))).mode || "");
  if (!["all", "mentions", "nothing"].includes(mode)) return fail("Choose all, mentions, or muted.");
  await chatQuery(env,
    `INSERT INTO realtime_chat_notification_overrides(user_id,channel_id,mode) VALUES($1,$2,$3)
     ON CONFLICT(user_id,channel_id) DO UPDATE SET mode=EXCLUDED.mode,updated_at=now()`, [user.id, channelId, mode]);
  return json({ ok: true, mode });
}

export async function handleRealtimeChatExtra({ request, env, user, path, method }) {
  if (path[0] === "saved" && path.length === 1 && method === "GET") return savedMessages(env, user);
  if (path[0] === "messages" && path.length === 3 && path[2] === "bookmark" && method === "POST") {
    const scope = new URL(request.url).searchParams.get("scope") || "dm";
    return bookmarkMessage(env, user, path[1], scope);
  }
  if (path[0] === "drafts" && path.length === 3 && ["GET", "PUT", "DELETE"].includes(method)) {
    return handleDraft(request, env, user, path[1], path[2], method);
  }
  if (path[0] === "channels" && path.length === 3 && path[2] === "notification" && ["GET", "PUT"].includes(method)) {
    return channelNotification(request, env, user, path[1], method);
  }
  if (path[0] === "servers" && path.length === 2 && method === "PATCH") return updateServer(request, env, user, path[1]);
  if (path[0] === "servers" && path.length === 3 && path[2] === "categories" && method === "POST") {
    const serverId = path[1];
    if (!UUID.test(serverId)) return fail("Invalid server.", 404);
    const server = await serverAccess(serverId, user.id, env);
    if (!server) return fail("Server not found.", 404);
    if (!canManageServer(server, user.id)) return fail("Only server admins can add categories.", 403);
    const body = await request.json().catch(() => ({}));
    const name = text(body.name, 60);
    if (name.length < 1) return fail("Category names are required.");
    const { rows } = await chatQuery(env,
      `INSERT INTO realtime_chat_categories(server_id,name,position) VALUES($1,$2,COALESCE((SELECT max(position)+1 FROM realtime_chat_categories WHERE server_id=$1),0)) RETURNING id,name,position`, [serverId, name]);
    await writeAudit(env, serverId, user.id, "category_created", rows[0].id, { name });
    return json({ category: rows[0] }, 201);
  }
  if (path[0] === "servers" && path.length === 4 && path[2] === "channels" && ["PATCH", "DELETE"].includes(method)) {
    return method === "PATCH"
      ? updateChannel(request, env, user, path[1], path[3])
      : deleteChannel(env, user, path[1], path[3]);
  }
  if (path[0] === "servers" && path.length === 3 && path[2] === "audit-log" && method === "GET") {
    const serverId = path[1];
    const server = await serverAccess(serverId, user.id, env);
    if (!server) return fail("Server not found.", 404);
    if (!canManageServer(server, user.id)) return fail("Only server admins can read the audit log.", 403);
    const { rows } = await chatQuery(env,
      `SELECT log.action,log.target_id AS "targetId",log.details,log.created_at AS "createdAt",
              actor.name AS "actorName",actor.username AS "actorUsername",
              target.name AS "targetName",target.username AS "targetUsername"
       FROM realtime_chat_audit_logs log
       LEFT JOIN users_cloudphone actor ON actor.id=log.actor_id
       LEFT JOIN users_cloudphone target ON target.id=log.target_id
       WHERE log.server_id=$1 ORDER BY log.created_at DESC LIMIT 100`, [serverId]);
    return json({ entries: rows });
  }
  if (path[0] === "servers" && path.length === 4 && path[2] === "members" && method === "POST") {
    return moderateMember(request, env, user, path[1], path[3]);
  }
  if (path[0] === "servers" && path.length === 3 && path[2] === "bans" && method === "GET") {
    const serverId = path[1];
    const server = await serverAccess(serverId, user.id, env);
    if (!server) return fail("Server not found.", 404);
    if (!canManageServer(server, user.id)) return fail("Only server admins can view bans.", 403);
    const { rows } = await chatQuery(env,
      `SELECT account.numeric_id AS "numericId",account.name,account.username,ban.reason,
              ban.created_at AS "createdAt",ban.expires_at AS "expiresAt"
       FROM realtime_chat_server_bans ban JOIN users_cloudphone account ON account.id=ban.user_id
       WHERE ban.server_id=$1 AND (ban.expires_at IS NULL OR ban.expires_at>now())
       ORDER BY ban.created_at DESC LIMIT 200`, [serverId]);
    return json({ bans: rows });
  }
  return null;
}
