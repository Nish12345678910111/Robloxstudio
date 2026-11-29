import { getUser } from "../_lib/auth.js";
import { ensureSchema, listUsers, touchPresence } from "../_lib/db.js";
import { clientIp, json, sameOrigin } from "../_lib/http.js";
import { VPN_MSG, vpnBlocked } from "../_lib/netguard.js";

export async function onRequestGet({ request, env }) {
  const user = await getUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (await vpnBlocked(clientIp(request))) return json({ error: VPN_MSG }, 403);
  try {
    await ensureSchema(env);
    await touchPresence(user.id, env);
    const users = (await listUsers(env)).filter(item => String(item.numeric_id) !== String(user.numeric_id))
      .map(item => ({ numericId: Number(item.numeric_id), name: item.name, username: item.username,
        role: item.role, online: item.online, lastOnline: item.last_online_at }));
    return json({ users, total: users.length });
  } catch { return json({ error: "Could not load users right now." }, 503); }
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  const user = await getUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);
  try { await ensureSchema(env); await touchPresence(user.id, env); return json({ ok: true }); }
  catch { return json({ error: "Presence update failed." }, 503); }
}
