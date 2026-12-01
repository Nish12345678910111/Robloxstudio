import { getUser } from "../_lib/auth.js";
import { chatQuery, chatTransaction, dbConfigured, ensureSchema } from "../_lib/db.js";
import { json, sameOrigin } from "../_lib/http.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ROLE_PERMISSIONS = Object.freeze({
  VIEW_CHANNEL: 1n,
  SEND_MESSAGES: 2n,
  MANAGE_CHANNELS: 4n,
  MANAGE_SERVER: 8n,
  MANAGE_MESSAGES: 16n,
  MANAGE_ROLES: 32n,
  CREATE_INVITE: 64n,
  MODERATE_MEMBERS: 128n,
  MANAGE_EVENTS: 256n,
  ADMINISTRATOR: 512n,
});
const OWNER_MASK = Object.values(ROLE_PERMISSIONS).reduce((mask, value) => mask | value, 0n);

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function cleanText(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function channelName(value) {
  return cleanText(value, 80).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
}

function asBoolean(value) {
  return value === true || value === "true";
}

async function requirePermission(client, serverId, userId, permission) {
  const { rows } = await client.query(
    `SELECT s.owner_id, COALESCE(bit_or(role.permission_mask), 0)::text AS permission_mask
     FROM chat_servers_cloudphone s
     JOIN chat_server_members_cloudphone member ON member.server_id=s.id AND member.user_id=$2
     LEFT JOIN chat_server_member_roles_cloudphone assignment
       ON assignment.server_id=s.id AND assignment.user_id=member.user_id
          AND (assignment.expires_at IS NULL OR assignment.expires_at > now())
     LEFT JOIN chat_server_roles_cloudphone role
       ON role.server_id=assignment.server_id AND role.id=assignment.role_id
     WHERE s.id=$1
     GROUP BY s.id`, [serverId, userId]);
  if (!rows.length) throw fail("This server is unavailable.", 404);
  if (String(rows[0].owner_id) === String(userId)) return OWNER_MASK;
  const mask = BigInt(rows[0].permission_mask || "0");
  if ((mask & ROLE_PERMISSIONS.ADMINISTRATOR) !== 0n) return OWNER_MASK;
  if ((mask & permission) !== permission) throw fail("You don’t have permission to do that in this server.", 403);
  return mask;
}

async function getMemberPermissions(client, serverId, userId) {
  const { rows } = await client.query(
    `SELECT s.owner_id, COALESCE(bit_or(role.permission_mask), 0)::text AS permission_mask
     FROM chat_servers_cloudphone s
     JOIN chat_server_members_cloudphone member ON member.server_id=s.id AND member.user_id=$2
     LEFT JOIN chat_server_member_roles_cloudphone assignment
       ON assignment.server_id=s.id AND assignment.user_id=member.user_id
          AND (assignment.expires_at IS NULL OR assignment.expires_at > now())
     LEFT JOIN chat_server_roles_cloudphone role
       ON role.server_id=assignment.server_id AND role.id=assignment.role_id
     WHERE s.id=$1
     GROUP BY s.id`, [serverId, userId]);
  if (!rows.length || String(rows[0].owner_id) === String(userId)) return rows.length ? OWNER_MASK : null;
  const mask = BigInt(rows[0].permission_mask || "0");
  return (mask & ROLE_PERMISSIONS.ADMINISTRATOR) !== 0n ? OWNER_MASK : mask;
}

async function getChannelPermissions(client, channelId, userId, serverId) {
  const base = await getMemberPermissions(client, serverId, userId);
  if (base === null) return null;
  if ((base & ROLE_PERMISSIONS.ADMINISTRATOR) !== 0n) return OWNER_MASK;
  const { rows } = await client.query(
    `SELECT COALESCE(bit_or(override.allow_mask), 0)::text AS allow_mask,
            COALESCE(bit_or(override.deny_mask), 0)::text AS deny_mask
     FROM chat_channels_cloudphone channel
     LEFT JOIN chat_server_member_roles_cloudphone assignment
       ON assignment.server_id=channel.server_id AND assignment.user_id=$2
          AND (assignment.expires_at IS NULL OR assignment.expires_at > now())
     LEFT JOIN chat_channel_role_overrides_cloudphone override
       ON override.channel_id=channel.id AND override.role_id=assignment.role_id
     WHERE channel.id=$1 AND channel.server_id=$3`, [channelId, userId, serverId]);
  if (!rows.length) return null;
  const allow = BigInt(rows[0].allow_mask || "0");
  const deny = BigInt(rows[0].deny_mask || "0");
  return (base | allow) & ~deny;
}

async function hashInvite(code) {
  const data = new TextEncoder().encode(String(code || "").trim());
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function newInviteCode() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function listServers(userId, env) {
  const [memberResult, discoveryResult] = await Promise.all([
    chatQuery(env,
      `SELECT server.id, server.name, server.description, server.vanity_slug AS "vanitySlug",
              server.is_locked AS "isLocked", member.nickname, member.joined_at AS "joinedAt",
              (SELECT count(*)::int FROM chat_server_members_cloudphone count_member WHERE count_member.server_id=server.id) AS "memberCount"
       FROM chat_server_members_cloudphone member
       JOIN chat_servers_cloudphone server ON server.id=member.server_id
       WHERE member.user_id=$1 ORDER BY server.name`, [userId]),
    chatQuery(env,
      `SELECT server.id, server.name, server.description, server.vanity_slug AS "vanitySlug",
              (SELECT count(*)::int FROM chat_server_members_cloudphone member WHERE member.server_id=server.id) AS "memberCount"
       FROM chat_servers_cloudphone server WHERE server.is_public=true
       ORDER BY "memberCount" DESC, server.created_at DESC LIMIT 24`),
  ]);
  return {
    ok: true,
    servers: memberResult.rows.map(row => ({ ...row, memberCount: Number(row.memberCount || 0) })),
    discovery: discoveryResult.rows.map(row => ({ ...row, memberCount: Number(row.memberCount || 0) })),
  };
}

async function searchServers(raw, env) {
  const term = cleanText(raw, 100);
  if (term.length < 2) return { ok: true, servers: [] };
  const escaped = term.replace(/[\\%_]/g, "\\$&");
  const { rows } = await chatQuery(env,
    `SELECT server.id, server.name, server.description, server.vanity_slug AS "vanitySlug",
            (SELECT count(*)::int FROM chat_server_members_cloudphone member WHERE member.server_id=server.id) AS "memberCount"
     FROM chat_servers_cloudphone server
     WHERE server.is_public=true AND (server.name ILIKE '%'||$1||'%' OR server.description ILIKE '%'||$1||'%')
     ORDER BY "memberCount" DESC, lower(server.name) LIMIT 24`, [escaped]);
  return { ok: true, servers: rows.map(row => ({ ...row, memberCount: Number(row.memberCount || 0) })) };
}

async function getServer(userId, serverId, env) {
  if (!UUID_RE.test(String(serverId || ""))) throw fail("Choose a server first.");
  const { rows: serverRows } = await chatQuery(env,
    `SELECT server.id, server.name, server.description, server.vanity_slug AS "vanitySlug",
            server.is_public AS "isPublic", server.is_locked AS "isLocked",
            server.created_at AS "createdAt", server.owner_id AS "ownerId",
            member.nickname, member.accepted_rules_at AS "acceptedRulesAt", member.is_shadowbanned AS "isShadowbanned",
            member.timed_out_until AS "timedOutUntil",
            (SELECT count(*)::int FROM chat_server_members_cloudphone count_member WHERE count_member.server_id=server.id) AS "memberCount"
     FROM chat_servers_cloudphone server
     JOIN chat_server_members_cloudphone member ON member.server_id=server.id AND member.user_id=$2
     WHERE server.id=$1 LIMIT 1`, [serverId, userId]);
  if (!serverRows.length) throw fail("Join this server to open it.", 403);
  const [categories, channels, roles, members] = await Promise.all([
    chatQuery(env,
      `SELECT id, name, position FROM chat_server_categories_cloudphone
       WHERE server_id=$1 ORDER BY position, lower(name)`, [serverId]),
    chatQuery(env,
      `SELECT channel.id, channel.conversation_id AS "conversationId", channel.name, channel.description,
              channel.channel_type AS type, channel.category_id AS "categoryId", channel.position,
              channel.is_private AS "isPrivate", channel.is_nsfw AS "isNsfw",
              channel.slow_mode_seconds AS "slowModeSeconds", channel.message_ttl_seconds AS "messageTtlSeconds",
              channel.is_locked AS "isLocked", conversation_member.last_read_at AS "lastReadAt",
              (SELECT COALESCE(json_agg(channel_member.user_id ORDER BY channel_member.joined_at), '[]'::json)
               FROM chat_conversation_members_cloudphone channel_member
               JOIN chat_server_members_cloudphone server_member
                 ON server_member.server_id=channel.server_id AND server_member.user_id=channel_member.user_id
               WHERE channel_member.conversation_id=channel.conversation_id
                 AND channel_member.request_state='accepted' AND channel_member.hidden_at IS NULL) AS "memberIds",
              (SELECT count(*)::int FROM chat_messages_cloudphone message
               WHERE message.conversation_id=channel.conversation_id AND message.sender_id<>$2
                 AND message.created_at>COALESCE(conversation_member.last_read_at, 'epoch'::timestamptz)) AS "unreadCount"
       FROM chat_channels_cloudphone channel
       JOIN chat_conversation_members_cloudphone conversation_member
         ON conversation_member.conversation_id=channel.conversation_id AND conversation_member.user_id=$2
        AND conversation_member.hidden_at IS NULL AND conversation_member.request_state='accepted'
       WHERE channel.server_id=$1
       ORDER BY channel.position, lower(channel.name)`, [serverId, userId]),
    chatQuery(env,
      `SELECT role.id, role.name, role.color, role.position, role.permission_mask AS "permissionMask", role.is_default AS "isDefault"
       FROM chat_server_roles_cloudphone role
       WHERE role.server_id=$1 ORDER BY role.position DESC, lower(role.name)`, [serverId]),
    chatQuery(env,
      `SELECT member.user_id AS id, COALESCE(member.nickname, account.name) AS name,
              account.username, member.nickname, member.joined_at AS "joinedAt",
              member.is_shadowbanned AS "isShadowbanned", member.timed_out_until AS "timedOutUntil",
              COALESCE((SELECT json_agg(json_build_object('id', role.id, 'name', role.name, 'color', role.color, 'isDefault', role.is_default)
                                         ORDER BY role.position DESC)
               FROM chat_server_member_roles_cloudphone assignment
               JOIN chat_server_roles_cloudphone role ON role.id=assignment.role_id AND role.server_id=assignment.server_id
               WHERE assignment.server_id=member.server_id AND assignment.user_id=member.user_id
                 AND (assignment.expires_at IS NULL OR assignment.expires_at>now())), '[]'::json) AS roles
       FROM chat_server_members_cloudphone member
       JOIN users_cloudphone account ON account.id=member.user_id
       WHERE member.server_id=$1
       ORDER BY lower(COALESCE(member.nickname,account.name)), lower(account.username) LIMIT 200`, [serverId]),
  ]);
  const query = (sql, params) => chatQuery(env, sql, params);
  const permissions = await getMemberPermissions({ query }, serverId, userId);
  const permissionMask = permissions === null ? 0n : permissions;
  const visibleChannels = [];
  for (const channel of channels.rows) {
    const channelPermissions = await getChannelPermissions({ query }, channel.id, userId, serverId);
    if (channelPermissions !== null && (channelPermissions & ROLE_PERMISSIONS.VIEW_CHANNEL) !== 0n) visibleChannels.push(channel);
  }
  const canManage = (permissionMask & ROLE_PERMISSIONS.MANAGE_SERVER) !== 0n;
  const auditLog = canManage ? await chatQuery(env,
    `SELECT audit.action, audit.target_id AS "targetId", audit.details,
            audit.created_at AS "createdAt", actor.name AS "actorName", actor.username AS "actorUsername",
            target.name AS "targetName", target.username AS "targetUsername"
     FROM chat_server_audit_logs_cloudphone audit
     LEFT JOIN users_cloudphone actor ON actor.id=audit.actor_id
     LEFT JOIN users_cloudphone target ON target.id=audit.target_id
     WHERE audit.server_id=$1 ORDER BY audit.created_at DESC LIMIT 100`, [serverId]) : { rows: [] };
  const canModerateMembers = (permissionMask & (ROLE_PERMISSIONS.MODERATE_MEMBERS | ROLE_PERMISSIONS.MANAGE_SERVER)) !== 0n;
  const bans = canModerateMembers ? await chatQuery(env,
    `SELECT ban.user_id AS id, banned_user.name, banned_user.username, ban.reason,
            ban.created_at AS "createdAt", ban.expires_at AS "expiresAt"
     FROM chat_server_bans_cloudphone ban
     JOIN users_cloudphone banned_user ON banned_user.id=ban.user_id
     WHERE ban.server_id=$1 AND (ban.expires_at IS NULL OR ban.expires_at>now())
     ORDER BY ban.created_at DESC LIMIT 200`, [serverId]) : { rows: [] };
  return {
    ok: true,
    server: {
      ...serverRows[0], memberCount: Number(serverRows[0].memberCount || 0),
      permissions: permissionMask.toString(),
      canManage,
      canManageChannels: (permissionMask & ROLE_PERMISSIONS.MANAGE_CHANNELS) !== 0n,
      canManageRoles: (permissionMask & ROLE_PERMISSIONS.MANAGE_ROLES) !== 0n,
      canCreateInvite: (permissionMask & ROLE_PERMISSIONS.CREATE_INVITE) !== 0n,
      canModerateMembers,
      categories: categories.rows, channels: visibleChannels, roles: roles.rows, members: members.rows,
      bans: bans.rows, auditLog: auditLog.rows,
    },
  };
}

async function createServer(userId, body, env) {
  const name = cleanText(body.name, 60);
  const description = cleanText(body.description, 500);
  if (name.length < 2) throw fail("Server names must be at least 2 characters.");
  return chatTransaction(env, async client => {
    const serverResult = await client.query(
      `INSERT INTO chat_servers_cloudphone (owner_id, name, description, is_public)
       VALUES ($1,$2,$3,$4) RETURNING id`, [userId, name, description, body.isPublic !== false]);
    const serverId = serverResult.rows[0].id;
    const everyone = await client.query(
      `INSERT INTO chat_server_roles_cloudphone (server_id, name, color, position, permission_mask, is_default)
       VALUES ($1,'@everyone','#9499a6',0,3,true) RETURNING id`, [serverId]);
    const ownerRole = await client.query(
      `INSERT INTO chat_server_roles_cloudphone (server_id, name, color, position, permission_mask)
       VALUES ($1,'Owner','#e0b96d',1000,$2) RETURNING id`, [serverId, OWNER_MASK.toString()]);
    await client.query(
      `INSERT INTO chat_server_members_cloudphone (server_id, user_id, accepted_rules_at) VALUES ($1,$2,now())`, [serverId, userId]);
    await client.query(
      `INSERT INTO chat_server_member_roles_cloudphone (server_id,user_id,role_id,assigned_by)
       VALUES ($1,$2,$3,$2),($1,$2,$4,$2)`, [serverId, userId, everyone.rows[0].id, ownerRole.rows[0].id]);
    const category = await client.query(
      `INSERT INTO chat_server_categories_cloudphone (server_id,name,position) VALUES ($1,'Text Channels',0) RETURNING id`, [serverId]);
    const conversation = await client.query(
      `INSERT INTO chat_conversations_cloudphone (kind,name,created_by) VALUES ('group','general',$1) RETURNING id`, [userId]);
    await client.query(
      `INSERT INTO chat_conversation_members_cloudphone (conversation_id,user_id,role,request_state,last_read_at)
       VALUES ($1,$2,'owner','accepted',now())`, [conversation.rows[0].id, userId]);
    await client.query(
      `INSERT INTO chat_channels_cloudphone (server_id,conversation_id,category_id,name,description,channel_type,position)
       VALUES ($1,$2,$3,'general','Start the conversation here.','text',0)`, [serverId, conversation.rows[0].id, category.rows[0].id]);
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id,details)
       VALUES ($1,$2,'server_created',$1,jsonb_build_object('name',$3))`, [serverId, userId, name]);
    return { ok: true, serverId, conversationId: conversation.rows[0].id };
  });
}

async function updateServer(userId, body, env) {
  const serverId = String(body.serverId || "");
  const name = cleanText(body.name, 60);
  const description = cleanText(body.description, 500);
  if (!UUID_RE.test(serverId) || name.length < 2 || typeof body.isPublic !== "boolean" || typeof body.isLocked !== "boolean") {
    throw fail("Enter a server name and choose its visibility and lock state.");
  }
  return chatTransaction(env, async client => {
    await requirePermission(client, serverId, userId, ROLE_PERMISSIONS.MANAGE_SERVER);
    const { rows } = await client.query(
      `UPDATE chat_servers_cloudphone SET name=$2,description=$3,is_public=$4,is_locked=$5,updated_at=now()
       WHERE id=$1 RETURNING id,name,description,is_public AS "isPublic",is_locked AS "isLocked"`,
      [serverId, name, description, body.isPublic, body.isLocked]);
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id,details)
       VALUES ($1,$2,'server_settings_updated',$1,jsonb_build_object('name',$3,'public',$4,'locked',$5))`,
      [serverId, userId, name, body.isPublic, body.isLocked]);
    return { ok: true, server: rows[0] };
  });
}

async function createCategory(userId, body, env) {
  const serverId = String(body.serverId || "");
  const name = cleanText(body.name, 60);
  if (!UUID_RE.test(serverId) || !name) throw fail("Enter a category name.");
  return chatTransaction(env, async client => {
    await requirePermission(client, serverId, userId, ROLE_PERMISSIONS.MANAGE_CHANNELS);
    const { rows } = await client.query(
      `INSERT INTO chat_server_categories_cloudphone (server_id,name,position)
       VALUES ($1,$2,COALESCE((SELECT max(position)+1 FROM chat_server_categories_cloudphone WHERE server_id=$1),0))
       RETURNING id,name,position`, [serverId, name]);
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id,details)
       VALUES ($1,$2,'category_created',$3,jsonb_build_object('name',$4))`, [serverId, userId, rows[0].id, name]);
    return { ok: true, category: rows[0] };
  });
}

async function createRole(userId, body, env) {
  const serverId = String(body.serverId || "");
  const name = cleanText(body.name, 32);
  const color = String(body.color || "#9b8cff").trim();
  const names = [...new Set(Array.isArray(body.permissions) ? body.permissions.map(String) : [])];
  if (!UUID_RE.test(serverId) || name.length < 1 || !/^#[0-9a-f]{6}$/i.test(color)) {
    throw fail("Enter a role name and a valid six-digit color.");
  }
  if (names.length > Object.keys(ROLE_PERMISSIONS).length || names.some(permission => !(permission in ROLE_PERMISSIONS))) {
    throw fail("Choose supported role permissions.");
  }
  const permissionMask = names.reduce((mask, permission) => mask | ROLE_PERMISSIONS[permission], 0n);
  return chatTransaction(env, async client => {
    const actorMask = await requirePermission(client, serverId, userId, ROLE_PERMISSIONS.MANAGE_ROLES);
    const { rows: serverRows } = await client.query(`SELECT owner_id FROM chat_servers_cloudphone WHERE id=$1`, [serverId]);
    const isOwner = String(serverRows[0]?.owner_id) === String(userId);
    if (!isOwner && (permissionMask & ~actorMask) !== 0n) {
      throw fail("You can’t create a role with permissions you don’t have.", 403);
    }
    const { rows: roleCount } = await client.query(
      `SELECT count(*)::int AS count FROM chat_server_roles_cloudphone WHERE server_id=$1`, [serverId]);
    if (Number(roleCount[0]?.count || 0) >= 50) throw fail("A server can have up to 50 roles.");
    const { rows } = await client.query(
      `INSERT INTO chat_server_roles_cloudphone (server_id,name,color,position,permission_mask)
       VALUES ($1,$2,$3,COALESCE((SELECT max(position) FROM chat_server_roles_cloudphone
                                  WHERE server_id=$1 AND name<>'Owner'),0)+1,$4)
       RETURNING id,name,color,position,permission_mask AS "permissionMask",is_default AS "isDefault"`,
      [serverId, name, color, permissionMask.toString()]);
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id,details)
       VALUES ($1,$2,'role_created',$3,jsonb_build_object('name',$4,'permissionMask',$5))`,
      [serverId, userId, rows[0].id, name, permissionMask.toString()]);
    return { ok: true, role: rows[0] };
  });
}

async function setMemberRoles(userId, body, env) {
  const serverId = String(body.serverId || "");
  const targetId = String(body.memberId || "");
  const roleIds = [...new Set((Array.isArray(body.roleIds) ? body.roleIds : []).map(String))];
  if (!UUID_RE.test(serverId) || !UUID_RE.test(targetId) || roleIds.length > 20 || roleIds.some(id => !UUID_RE.test(id))) {
    throw fail("Choose a valid server, member and role list.");
  }
  return chatTransaction(env, async client => {
    const actorMask = await requirePermission(client, serverId, userId, ROLE_PERMISSIONS.MANAGE_ROLES);
    const { rows: serverRows } = await client.query(`SELECT owner_id FROM chat_servers_cloudphone WHERE id=$1`, [serverId]);
    const isOwner = String(serverRows[0]?.owner_id) === String(userId);
    if (String(targetId) === String(serverRows[0]?.owner_id)) throw fail("The server owner’s roles can’t be changed.", 403);
    if (!isOwner && String(targetId) === String(userId)) throw fail("You can’t change your own server roles.", 403);
    const { rows: targetRows } = await client.query(
      `SELECT 1 FROM chat_server_members_cloudphone WHERE server_id=$1 AND user_id=$2`, [serverId, targetId]);
    if (!targetRows.length) throw fail("That person isn’t a member of this server.", 404);
    const { rows: selectedRoles } = roleIds.length ? await client.query(
      `SELECT id,name,position,permission_mask AS "permissionMask",is_default AS "isDefault"
       FROM chat_server_roles_cloudphone WHERE server_id=$1 AND id=ANY($2::uuid[])`, [serverId, roleIds]) : { rows: [] };
    if (selectedRoles.length !== roleIds.length || selectedRoles.some(role => role.isDefault || role.name === "Owner")) {
      throw fail("One of those roles isn’t available.");
    }
    if (!isOwner) {
      const { rows: highestRows } = await client.query(
        `SELECT COALESCE(max(role.position),0) AS position
         FROM chat_server_member_roles_cloudphone assignment
         JOIN chat_server_roles_cloudphone role ON role.server_id=assignment.server_id AND role.id=assignment.role_id
         WHERE assignment.server_id=$1 AND assignment.user_id=$2
           AND (assignment.expires_at IS NULL OR assignment.expires_at>now())`, [serverId, userId]);
      const highestPosition = Number(highestRows[0]?.position || 0);
      const { rows: targetPositionRows } = await client.query(
        `SELECT COALESCE(max(role.position),0) AS position
         FROM chat_server_member_roles_cloudphone assignment
         JOIN chat_server_roles_cloudphone role ON role.server_id=assignment.server_id AND role.id=assignment.role_id
         WHERE assignment.server_id=$1 AND assignment.user_id=$2
           AND (assignment.expires_at IS NULL OR assignment.expires_at>now())`, [serverId, targetId]);
      if (Number(targetPositionRows[0]?.position || 0) >= highestPosition) {
        throw fail("You can only change the roles of members below your highest role.", 403);
      }
      for (const role of selectedRoles) {
        const roleMask = BigInt(role.permissionMask || "0");
        if (Number(role.position) >= highestPosition || (roleMask & ~actorMask) !== 0n) {
          throw fail("You can only assign roles below your highest role with permissions you hold.", 403);
        }
      }
    }
    await client.query(
      `DELETE FROM chat_server_member_roles_cloudphone assignment
       USING chat_server_roles_cloudphone role
       WHERE assignment.server_id=$1 AND assignment.user_id=$2
         AND role.server_id=assignment.server_id AND role.id=assignment.role_id AND role.is_default=false`,
      [serverId, targetId]);
    for (const role of selectedRoles) await client.query(
      `INSERT INTO chat_server_member_roles_cloudphone (server_id,user_id,role_id,assigned_by)
       VALUES ($1,$2,$3,$4)`, [serverId, targetId, role.id, userId]);
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id,details)
       VALUES ($1,$2,'member_roles_updated',$3,jsonb_build_object('roles',$4::jsonb))`,
      [serverId, userId, targetId, JSON.stringify(roleIds)]);
    return { ok: true };
  });
}

async function createChannel(userId, body, env) {
  const serverId = String(body.serverId || "");
  const name = channelName(body.name);
  const channelType = String(body.type || "text");
  const description = cleanText(body.description, 300);
  const allowedTypes = new Set(["text", "announcement", "forum", "voice", "stage"]);
  if (!UUID_RE.test(serverId) || !name || !allowedTypes.has(channelType)) throw fail("Choose a valid channel name and type.");
  const slowModeSeconds = Math.max(0, Math.min(21600, Math.trunc(Number(body.slowModeSeconds || 0))));
  const categoryId = body.categoryId ? String(body.categoryId) : null;
  if (categoryId && !UUID_RE.test(categoryId)) throw fail("Choose a valid channel category.");
  const isPrivate = asBoolean(body.isPrivate);
  const isNsfw = asBoolean(body.isNsfw);
  const invited = [...new Set((Array.isArray(body.memberIds) ? body.memberIds : []).map(String))].filter(Boolean);
  if (invited.some(id => !UUID_RE.test(id)) || invited.length > 100) throw fail("Choose valid channel members.");

  return chatTransaction(env, async client => {
    const permissions = await requirePermission(client, serverId, userId, ROLE_PERMISSIONS.MANAGE_CHANNELS);
    if (categoryId) {
      const category = await client.query(`SELECT 1 FROM chat_server_categories_cloudphone WHERE id=$1 AND server_id=$2`, [categoryId, serverId]);
      if (!category.rows.length) throw fail("That category does not belong to this server.");
    }
    const conversation = await client.query(
      `INSERT INTO chat_conversations_cloudphone (kind,name,created_by) VALUES ('group',$1,$2) RETURNING id`, [name, userId]);
    const { rows: channelRows } = await client.query(
      `INSERT INTO chat_channels_cloudphone
       (server_id,conversation_id,category_id,name,description,channel_type,position,is_private,is_nsfw,slow_mode_seconds)
       VALUES ($1,$2,$3,$4,$5,$6,COALESCE((SELECT max(position)+1 FROM chat_channels_cloudphone WHERE server_id=$1 AND category_id IS NOT DISTINCT FROM $3),0),$7,$8,$9)
       RETURNING id`, [serverId, conversation.rows[0].id, categoryId, name, description, channelType, isPrivate, isNsfw, slowModeSeconds]);
    const memberIds = new Set([String(userId), ...invited]);
    if (!isPrivate) {
      const { rows: serverMembers } = await client.query(
        `SELECT user_id FROM chat_server_members_cloudphone WHERE server_id=$1`, [serverId]);
      for (const member of serverMembers) memberIds.add(String(member.user_id));
    }
    for (const memberId of memberIds) {
      const membership = await client.query(
        `SELECT 1 FROM chat_server_members_cloudphone WHERE server_id=$1 AND user_id=$2`, [serverId, memberId]);
      if (!membership.rows.length) throw fail("Private channel invites must be current server members.", 403);
      await client.query(
        `INSERT INTO chat_conversation_members_cloudphone (conversation_id,user_id,role,request_state,last_read_at)
         VALUES ($1,$2,$3,'accepted',CASE WHEN $2=$4 THEN now() ELSE NULL END)
         ON CONFLICT (conversation_id,user_id) DO UPDATE SET hidden_at=NULL,request_state='accepted'`,
        [conversation.rows[0].id, memberId, String(memberId) === String(userId) ? "owner" : "member", userId]);
    }
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id,details)
       VALUES ($1,$2,'channel_created',$3,jsonb_build_object('name',$4,'type',$5,'private',$6))`,
      [serverId, userId, channelRows[0].id, name, channelType, isPrivate]);
    return { ok: true, channelId: channelRows[0].id, conversationId: conversation.rows[0].id, permissions: permissions.toString() };
  });
}

async function updateChannel(userId, body, env) {
  const serverId = String(body.serverId || "");
  const channelId = String(body.channelId || "");
  const name = channelName(body.name);
  const channelType = String(body.type || "text");
  const description = cleanText(body.description, 300);
  const allowedTypes = new Set(["text", "announcement", "forum", "voice", "stage"]);
  const slowModeSeconds = Number(body.slowModeSeconds ?? 0);
  const categoryId = body.categoryId ? String(body.categoryId) : null;
  if (!UUID_RE.test(serverId) || !UUID_RE.test(channelId) || !name || !allowedTypes.has(channelType)) {
    throw fail("Choose a valid channel name and type.");
  }
  if (!Number.isInteger(slowModeSeconds) || slowModeSeconds < 0 || slowModeSeconds > 21600) {
    throw fail("Slow mode must be between zero and 21,600 seconds.");
  }
  if (categoryId && !UUID_RE.test(categoryId)) throw fail("Choose a valid channel category.");
  if (typeof body.isPrivate !== "boolean" || typeof body.isNsfw !== "boolean" || typeof body.isLocked !== "boolean") {
    throw fail("Choose the channel visibility, content, and lock settings.");
  }
  const invited = [...new Set((Array.isArray(body.memberIds) ? body.memberIds : []).map(String))].filter(Boolean);
  if (invited.some(id => !UUID_RE.test(id)) || invited.length > 100) throw fail("Choose valid channel members.");

  return chatTransaction(env, async client => {
    await requirePermission(client, serverId, userId, ROLE_PERMISSIONS.MANAGE_CHANNELS);
    const { rows: channels } = await client.query(
      `SELECT id,conversation_id FROM chat_channels_cloudphone
       WHERE id=$1 AND server_id=$2 FOR UPDATE`, [channelId, serverId]);
    if (!channels.length) throw fail("That channel is no longer available.", 404);
    if (categoryId) {
      const category = await client.query(`SELECT 1 FROM chat_server_categories_cloudphone WHERE id=$1 AND server_id=$2`, [categoryId, serverId]);
      if (!category.rows.length) throw fail("That category does not belong to this server.");
    }
    let memberIds = new Set([String(userId), ...invited]);
    if (!body.isPrivate) {
      const { rows: members } = await client.query(`SELECT user_id FROM chat_server_members_cloudphone WHERE server_id=$1`, [serverId]);
      memberIds = new Set(members.map(member => String(member.user_id)));
    } else {
      const { rows: validMembers } = await client.query(
        `SELECT user_id FROM chat_server_members_cloudphone WHERE server_id=$1 AND user_id=ANY($2::uuid[])`,
        [serverId, [...memberIds]]);
      if (validMembers.length !== memberIds.size) throw fail("Private channel invites must be current server members.", 403);
    }
    await client.query(
      `UPDATE chat_channels_cloudphone SET category_id=$3,name=$4,description=$5,channel_type=$6,
              is_private=$7,is_nsfw=$8,slow_mode_seconds=$9,is_locked=$10
       WHERE id=$1 AND server_id=$2`,
      [channelId, serverId, categoryId, name, description, channelType, body.isPrivate, body.isNsfw, slowModeSeconds, body.isLocked]);
    await client.query(`UPDATE chat_conversations_cloudphone SET name=$2,updated_at=now() WHERE id=$1`, [channels[0].conversation_id, name]);
    await client.query(
      `DELETE FROM chat_conversation_members_cloudphone
       WHERE conversation_id=$1 AND NOT (user_id=ANY($2::uuid[]))`, [channels[0].conversation_id, [...memberIds]]);
    for (const memberId of memberIds) await client.query(
      `INSERT INTO chat_conversation_members_cloudphone (conversation_id,user_id,role,request_state,last_read_at)
       VALUES ($1,$2,$3,'accepted',CASE WHEN $2=$4 THEN now() ELSE NULL END)
       ON CONFLICT (conversation_id,user_id) DO UPDATE
         SET role=CASE WHEN EXCLUDED.user_id=$4 THEN 'owner' ELSE 'member' END,
             request_state='accepted',hidden_at=NULL`,
      [channels[0].conversation_id, memberId, String(memberId) === String(userId) ? "owner" : "member", userId]);
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id,details)
       VALUES ($1,$2,'channel_settings_updated',$3,jsonb_build_object('name',$4,'private',$5,'locked',$6))`,
      [serverId, userId, channelId, name, body.isPrivate, body.isLocked]);
    return { ok: true, channelId, conversationId: channels[0].conversation_id };
  });
}

async function deleteChannel(userId, body, env) {
  const serverId = String(body.serverId || "");
  const channelId = String(body.channelId || "");
  if (!UUID_RE.test(serverId) || !UUID_RE.test(channelId)) throw fail("Choose a valid channel.");
  return chatTransaction(env, async client => {
    await requirePermission(client, serverId, userId, ROLE_PERMISSIONS.MANAGE_CHANNELS);
    const { rows } = await client.query(
      `SELECT channel.conversation_id,channel.name FROM chat_channels_cloudphone channel
       WHERE channel.id=$1 AND channel.server_id=$2 FOR UPDATE`, [channelId, serverId]);
    if (!rows.length) throw fail("That channel is no longer available.", 404);
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id,details)
       VALUES ($1,$2,'channel_deleted',$3,jsonb_build_object('name',$4))`, [serverId, userId, channelId, rows[0].name]);
    await client.query(`DELETE FROM chat_conversations_cloudphone WHERE id=$1`, [rows[0].conversation_id]);
    return { ok: true, channelId, conversationId: rows[0].conversation_id };
  });
}

async function createInvite(userId, body, env) {
  const serverId = String(body.serverId || "");
  if (!UUID_RE.test(serverId)) throw fail("Choose a server first.");
  const maxUses = body.maxUses == null || body.maxUses === "" ? null : Math.trunc(Number(body.maxUses));
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000)) throw fail("Invite limits must be between 1 and 1,000.");
  const expiresInMinutes = Math.trunc(Number(body.expiresInMinutes || 0));
  if (![0, 15, 60, 1440, 10080].includes(expiresInMinutes)) throw fail("Choose a supported invite expiration.");
  const code = newInviteCode();
  const codeHash = await hashInvite(code);
  const invite = await chatTransaction(env, async client => {
    await requirePermission(client, serverId, userId, ROLE_PERMISSIONS.CREATE_INVITE);
    const { rows } = await client.query(
      `INSERT INTO chat_server_invites_cloudphone (server_id,creator_id,code_hash,max_uses,expires_at)
       VALUES ($1,$2,$3,$4,CASE WHEN $5::int=0 THEN NULL ELSE now()+($5::int*interval '1 minute') END)
       RETURNING id,expires_at AS "expiresAt",max_uses AS "maxUses"`,
      [serverId, userId, codeHash, maxUses, expiresInMinutes]);
    return rows[0];
  });
  return { ok: true, invite: { ...invite, code, href: `/chat?invite=${encodeURIComponent(code)}` } };
}

async function joinServer(userId, rawCode, env) {
  const code = cleanText(rawCode, 100);
  if (!/^[a-f0-9]{48}$/i.test(code)) throw fail("That invite link is invalid or expired.", 404);
  const codeHash = await hashInvite(code);
  return chatTransaction(env, async client => {
    const { rows } = await client.query(
      `SELECT invite.id, invite.server_id, invite.max_uses, invite.uses, server.name
       FROM chat_server_invites_cloudphone invite
       JOIN chat_servers_cloudphone server ON server.id=invite.server_id
       WHERE invite.code_hash=$1 AND invite.revoked_at IS NULL
         AND (invite.expires_at IS NULL OR invite.expires_at>now())
         AND (invite.max_uses IS NULL OR invite.uses<invite.max_uses)
       FOR UPDATE OF invite`, [codeHash]);
    if (!rows.length) throw fail("That invite link is invalid, expired, or full.", 404);
    const invite = rows[0];
    const activeBan = await client.query(
      `SELECT 1 FROM chat_server_bans_cloudphone
       WHERE server_id=$1 AND user_id=$2 AND (expires_at IS NULL OR expires_at>now()) LIMIT 1`,
      [invite.server_id, userId]);
    if (activeBan.rows.length) throw fail("You’re currently banned from this server.", 403);
    const already = await client.query(
      `SELECT 1 FROM chat_server_members_cloudphone WHERE server_id=$1 AND user_id=$2`, [invite.server_id, userId]);
    if (already.rows.length) return { ok: true, serverId: invite.server_id, alreadyMember: true };
    await client.query(`UPDATE chat_server_invites_cloudphone SET uses=uses+1 WHERE id=$1`, [invite.id]);
    await client.query(`INSERT INTO chat_server_members_cloudphone (server_id,user_id) VALUES ($1,$2)`, [invite.server_id, userId]);
    const { rows: everyone } = await client.query(
      `SELECT id FROM chat_server_roles_cloudphone WHERE server_id=$1 AND is_default=true LIMIT 1`, [invite.server_id]);
    if (everyone.length) await client.query(
      `INSERT INTO chat_server_member_roles_cloudphone (server_id,user_id,role_id,assigned_by) VALUES ($1,$2,$3,$2)`,
      [invite.server_id, userId, everyone[0].id]);
    await client.query(
      `INSERT INTO chat_conversation_members_cloudphone (conversation_id,user_id,role,request_state)
       SELECT channel.conversation_id,$2,'member','accepted'
       FROM chat_channels_cloudphone channel WHERE channel.server_id=$1 AND channel.is_private=false
       ON CONFLICT (conversation_id,user_id) DO UPDATE SET hidden_at=NULL,request_state='accepted'`,
      [invite.server_id, userId]);
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id)
       VALUES ($1,$2,'member_joined',$2)`, [invite.server_id, userId]);
    return { ok: true, serverId: invite.server_id, serverName: invite.name };
  });
}

async function joinPublicServer(userId, rawServerId, env) {
  const serverId = String(rawServerId || "");
  if (!UUID_RE.test(serverId)) throw fail("Choose a community first.");
  return chatTransaction(env, async client => {
    const { rows: servers } = await client.query(
      `SELECT id,name FROM chat_servers_cloudphone WHERE id=$1 AND is_public=true FOR UPDATE`, [serverId]);
    if (!servers.length) throw fail("That community is private or unavailable.", 404);
    const activeBan = await client.query(
      `SELECT 1 FROM chat_server_bans_cloudphone
       WHERE server_id=$1 AND user_id=$2 AND (expires_at IS NULL OR expires_at>now()) LIMIT 1`,
      [serverId, userId]);
    if (activeBan.rows.length) throw fail("You’re currently banned from this community.", 403);
    const existing = await client.query(
      `SELECT 1 FROM chat_server_members_cloudphone WHERE server_id=$1 AND user_id=$2`, [serverId, userId]);
    if (existing.rows.length) return { ok: true, serverId, alreadyMember: true };
    await client.query(`INSERT INTO chat_server_members_cloudphone (server_id,user_id) VALUES ($1,$2)`, [serverId, userId]);
    const everyone = await client.query(
      `SELECT id FROM chat_server_roles_cloudphone WHERE server_id=$1 AND is_default=true LIMIT 1`, [serverId]);
    if (everyone.rows.length) await client.query(
      `INSERT INTO chat_server_member_roles_cloudphone (server_id,user_id,role_id,assigned_by) VALUES ($1,$2,$3,$2)`,
      [serverId, userId, everyone.rows[0].id]);
    await client.query(
      `INSERT INTO chat_conversation_members_cloudphone (conversation_id,user_id,role,request_state)
       SELECT channel.conversation_id,$2,'member','accepted'
       FROM chat_channels_cloudphone channel WHERE channel.server_id=$1 AND channel.is_private=false
       ON CONFLICT (conversation_id,user_id) DO UPDATE SET hidden_at=NULL,request_state='accepted'`,
      [serverId, userId]);
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id)
       VALUES ($1,$2,'member_joined',$2)`, [serverId, userId]);
    return { ok: true, serverId, serverName: servers[0].name };
  });
}

async function setNickname(userId, body, env) {
  const serverId = String(body.serverId || "");
  const nickname = cleanText(body.nickname, 32) || null;
  if (!UUID_RE.test(serverId)) throw fail("Choose a server first.");
  const { rowCount } = await chatQuery(env,
    `UPDATE chat_server_members_cloudphone SET nickname=$3
     WHERE server_id=$1 AND user_id=$2`, [serverId, userId, nickname]);
  if (!rowCount) throw fail("Join this server to set a nickname.", 404);
  return { ok: true, nickname };
}

async function moderateMember(userId, body, env) {
  const serverId = String(body.serverId || "");
  const targetId = String(body.memberId || "");
  const action = String(body.moderationAction || "");
  const reason = cleanText(body.reason, 300);
  const timeoutMinutes = Math.trunc(Number(body.expiresInMinutes || 0));
  const validActions = new Set(["timeout", "untimeout", "shadowban", "unshadowban", "kick", "ban", "unban"]);
  if (!UUID_RE.test(serverId) || !UUID_RE.test(targetId) || !validActions.has(action) || targetId === String(userId)) {
    throw fail("Choose an available member and moderation action.");
  }
  if (action === "timeout" && ![5, 15, 60, 1440, 10080].includes(timeoutMinutes)) {
    throw fail("Choose a timeout between 5 minutes and 7 days.");
  }
  if (action === "ban" && ![0, 1440, 10080, 43200].includes(timeoutMinutes)) {
    throw fail("Choose a valid ban duration.");
  }

  return chatTransaction(env, async client => {
    const { rows: serverRows } = await client.query(
      `SELECT server.id,server.owner_id FROM chat_servers_cloudphone server
       JOIN chat_server_members_cloudphone actor ON actor.server_id=server.id AND actor.user_id=$2
       WHERE server.id=$1 FOR UPDATE OF server`, [serverId, userId]);
    if (!serverRows.length) throw fail("This server is unavailable.", 404);
    const serverOwnerId = String(serverRows[0].owner_id);
    const isOwner = serverOwnerId === String(userId);
    const actorMask = await getMemberPermissions(client, serverId, userId);
    if (!isOwner && (actorMask & (ROLE_PERMISSIONS.MODERATE_MEMBERS | ROLE_PERMISSIONS.MANAGE_SERVER)) === 0n) {
      throw fail("You need member-moderation permission to do that.", 403);
    }
    if (targetId === serverOwnerId) throw fail("The server owner can’t be moderated.", 403);
    const { rows: targetUser } = await client.query(`SELECT id FROM users_cloudphone WHERE id=$1`, [targetId]);
    if (!targetUser.length) throw fail("That account could not be found.", 404);
    const { rows: targetMember } = await client.query(
      `SELECT 1 FROM chat_server_members_cloudphone WHERE server_id=$1 AND user_id=$2 FOR UPDATE`, [serverId, targetId]);
    if (action !== "unban" && action !== "ban" && !targetMember.length) {
      throw fail("That person is no longer a member of this server.", 404);
    }
    if (!isOwner && targetMember.length) {
      const { rows: ranks } = await client.query(
        `SELECT assignment.user_id,COALESCE(max(role.position),0)::int AS position
         FROM chat_server_member_roles_cloudphone assignment
         JOIN chat_server_roles_cloudphone role
           ON role.server_id=assignment.server_id AND role.id=assignment.role_id
         WHERE assignment.server_id=$1 AND assignment.user_id=ANY($2::uuid[])
           AND (assignment.expires_at IS NULL OR assignment.expires_at>now())
         GROUP BY assignment.user_id`, [serverId, [userId, targetId]]);
      const positionFor = id => Number(ranks.find(row => String(row.user_id) === String(id))?.position || 0);
      if (positionFor(targetId) >= positionFor(userId)) {
        throw fail("You can only moderate members below your highest role.", 403);
      }
    }

    if (action === "unban") {
      const { rowCount } = await client.query(
        `DELETE FROM chat_server_bans_cloudphone WHERE server_id=$1 AND user_id=$2`, [serverId, targetId]);
      if (!rowCount) throw fail("That account isn’t currently banned.", 404);
    } else if (action === "timeout") {
      await client.query(
        `UPDATE chat_server_members_cloudphone SET timed_out_until=now()+($3::int*interval '1 minute')
         WHERE server_id=$1 AND user_id=$2`, [serverId, targetId, timeoutMinutes]);
    } else if (action === "untimeout") {
      const { rowCount } = await client.query(
        `UPDATE chat_server_members_cloudphone SET timed_out_until=NULL
         WHERE server_id=$1 AND user_id=$2 AND timed_out_until IS NOT NULL`, [serverId, targetId]);
      if (!rowCount) throw fail("That member isn’t currently timed out.", 409);
    } else if (action === "shadowban" || action === "unshadowban") {
      const { rowCount } = await client.query(
        `UPDATE chat_server_members_cloudphone SET is_shadowbanned=$3
         WHERE server_id=$1 AND user_id=$2 AND is_shadowbanned IS DISTINCT FROM $3`,
        [serverId, targetId, action === "shadowban"]);
      if (!rowCount) throw fail(action === "shadowban" ? "That member is already shadowbanned." : "That member isn’t shadowbanned.", 409);
    } else if (action === "ban") {
      await client.query(
        `INSERT INTO chat_server_bans_cloudphone (server_id,user_id,banned_by,reason,expires_at)
         VALUES ($1,$2,$3,$4,CASE WHEN $5::int=0 THEN NULL ELSE now()+($5::int*interval '1 minute') END)
         ON CONFLICT (server_id,user_id) DO UPDATE SET
           banned_by=EXCLUDED.banned_by,reason=EXCLUDED.reason,expires_at=EXCLUDED.expires_at,created_at=now()`,
        [serverId, targetId, userId, reason, timeoutMinutes]);
    }

    if (["kick", "ban"].includes(action) && targetMember.length) {
      await client.query(
        `DELETE FROM chat_conversation_members_cloudphone membership
         USING chat_channels_cloudphone channel
         WHERE channel.server_id=$1 AND membership.conversation_id=channel.conversation_id
           AND membership.user_id=$2`, [serverId, targetId]);
      await client.query(`DELETE FROM chat_server_members_cloudphone WHERE server_id=$1 AND user_id=$2`, [serverId, targetId]);
    }
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id,details)
       VALUES ($1,$2,$3,$4,jsonb_build_object('reason',$5,'expiresInMinutes',$6))`,
      [serverId, userId, `member_${action}`, targetId, reason, timeoutMinutes]);
    return { ok: true, action, memberId: targetId };
  });
}

async function leaveServer(userId, rawServerId, env) {
  const serverId = String(rawServerId || "");
  if (!UUID_RE.test(serverId)) throw fail("Choose a server first.");
  return chatTransaction(env, async client => {
    const { rows } = await client.query(
      `SELECT server.id,server.name,server.owner_id FROM chat_servers_cloudphone server
       JOIN chat_server_members_cloudphone member ON member.server_id=server.id AND member.user_id=$2
       WHERE server.id=$1 FOR UPDATE OF server`, [serverId, userId]);
    if (!rows.length) throw fail("That server membership is unavailable.", 404);
    if (String(rows[0].owner_id) === String(userId)) throw fail("The server owner must delete the server or transfer ownership before leaving.", 409);
    await client.query(
      `INSERT INTO chat_server_audit_logs_cloudphone (server_id,actor_id,action,target_id)
       VALUES ($1,$2,'member_left',$2)`, [serverId, userId]);
    await client.query(
      `DELETE FROM chat_conversation_members_cloudphone membership
       USING chat_channels_cloudphone channel
       WHERE channel.server_id=$1 AND membership.conversation_id=channel.conversation_id
         AND membership.user_id=$2`, [serverId, userId]);
    await client.query(`DELETE FROM chat_server_members_cloudphone WHERE server_id=$1 AND user_id=$2`, [serverId, userId]);
    return { ok: true, serverId, serverName: rows[0].name };
  });
}

async function deleteServer(userId, rawServerId, env) {
  const serverId = String(rawServerId || "");
  if (!UUID_RE.test(serverId)) throw fail("Choose a server first.");
  return chatTransaction(env, async client => {
    const { rows } = await client.query(
      `SELECT id,name,owner_id FROM chat_servers_cloudphone WHERE id=$1 AND owner_id=$2 FOR UPDATE`, [serverId, userId]);
    if (!rows.length) throw fail("Only the server owner can delete an available server.", 404);
    await client.query(
      `DELETE FROM chat_conversations_cloudphone conversation
       USING chat_channels_cloudphone channel
       WHERE channel.server_id=$1 AND channel.conversation_id=conversation.id`, [serverId]);
    await client.query(`DELETE FROM chat_servers_cloudphone WHERE id=$1`, [serverId]);
    return { ok: true, serverId, serverName: rows[0].name };
  });
}

export async function onRequestGet({ request, env }) {
  const user = await getUser(request, env);
  if (!user) return json({ error: "Please log in to use Nish Chat." }, 401);
  if (!dbConfigured(env)) return json({ error: "Chat is temporarily unavailable." }, 503);
  try {
    await ensureSchema(env);
    const url = new URL(request.url);
    if (url.searchParams.has("discover")) return json(await searchServers(url.searchParams.get("discover"), env));
    const serverId = url.searchParams.get("serverId");
    if (serverId) return json(await getServer(user.id, serverId, env));
    return json(await listServers(user.id, env));
  } catch (error) {
    return json({ error: error.status ? error.message : "Community service is temporarily unavailable." }, error.status || 503);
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
      case "create_server": result = await createServer(user.id, body, env); break;
      case "update_server": result = await updateServer(user.id, body, env); break;
      case "create_category": result = await createCategory(user.id, body, env); break;
      case "create_role": result = await createRole(user.id, body, env); break;
      case "set_member_roles": result = await setMemberRoles(user.id, body, env); break;
      case "create_channel": result = await createChannel(user.id, body, env); break;
      case "update_channel": result = await updateChannel(user.id, body, env); break;
      case "delete_channel": result = await deleteChannel(user.id, body, env); break;
      case "create_invite": result = await createInvite(user.id, body, env); break;
      case "join_server": result = await joinServer(user.id, body.code, env); break;
      case "join_public_server": result = await joinPublicServer(user.id, body.serverId, env); break;
      case "set_nickname": result = await setNickname(user.id, body, env); break;
      case "moderate_member": result = await moderateMember(user.id, body, env); break;
      case "leave_server": result = await leaveServer(user.id, body.serverId, env); break;
      case "delete_server": result = await deleteServer(user.id, body.serverId, env); break;
      default: throw fail("Choose a supported community action.");
    }
    return json(result);
  } catch (error) {
    const status = error.status || (error.code === "23505" ? 409 : 503);
    const message = error.status || error.code === "23505"
      ? error.message || "That record already exists."
      : "Community service is temporarily unavailable. Please try again.";
    return json({ error: message }, status);
  }
}
