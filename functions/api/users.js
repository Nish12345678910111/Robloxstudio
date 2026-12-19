import { getUser } from "../_lib/auth.js";
import { adminOnlyResponse } from "../_lib/admin-access.js";
import { ensureSchema, listUsers, touchPresence } from "../_lib/db.js";
import { json, sameOrigin } from "../_lib/http.js";

export async function onRequestGet({ request, env }) {
  const user = await getUser(request, env);
  const accessDenied = adminOnlyResponse(user);
  if (accessDenied) return accessDenied;
  try {
    await ensureSchema(env);
    await touchPresence(user.id, env);
    const users = (await listUsers(env))
      .map(item => ({ numericId: Number(item.numeric_id), name: item.name, username: item.username,
        role: item.role, online: item.online, lastOnline: item.last_online_at, isSelf: String(item.numeric_id) === String(user.numeric_id) }));
    return json({ users, total: users.length });
  } catch { return json({ error: "Could not load users right now." }, 503); }
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  const user = await getUser(request, env);
  const accessDenied = adminOnlyResponse(user);
  if (accessDenied) return accessDenied;
  try { await ensureSchema(env); await touchPresence(user.id, env); return json({ ok: true }); }
  catch { return json({ error: "Presence update failed." }, 503); }
}
