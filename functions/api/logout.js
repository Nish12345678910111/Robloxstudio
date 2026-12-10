import { getUser } from "../_lib/auth.js";
import { ensureSchema, revokeUserSessions } from "../_lib/db.js";
import { clearSessionCookie, json, sameOrigin } from "../_lib/http.js";

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  try { await ensureSchema(env); }
  catch { return clearSessionCookie(json({ error: "Signed out on this page, but global sign-out is temporarily unavailable." }, 503)); }
  const user = await getUser(request, env);
  if (user) {
    try {
      await revokeUserSessions(user.id, env);
    } catch {
      return clearSessionCookie(json({ error: "Signed out on this page, but could not sign out other sessions. Please try again." }, 503));
    }
  }
  return clearSessionCookie(json({ ok: true }));
}
