import { getUser, getUserOrThrow, makeSession, tokenConfigured } from "../_lib/auth.js";
import { deletePhoneRow, deleteUserAccount, ensureSchema, findUser, listOwnerPhoneRows, revokeUserSessions, saveLastIp, setPhoneStatus, updateUserAccount } from "../_lib/db.js";
import { cancelRun, cloudPhoneWorkflowEnv, deleteRun, findRunsByPhoneIds, getRunStatus } from "../_lib/github.js";
import { hashPassword, verifyPassword } from "../_lib/passwords.js";
import { appendSessionCookie, clearSessionCookie, clientIp, json, readLimitedBody, sameOrigin } from "../_lib/http.js";
import { deleteAIDatabaseUserData } from "../_lib/ai-database.js";

const BUSY = "Many users are using free cloud phones, try again later.";
const USER_RE = /^[A-Za-z0-9_.-]{3,32}$/;
const accountChanges = new Map();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function accountChangeThrottled(userId) {
  const now = Date.now();
  const recent = (accountChanges.get(userId) || []).filter(time => now - time < 60_000);
  recent.push(now);
  accountChanges.set(userId, recent);
  if (accountChanges.size > 2000) {
    for (const [key, times] of accountChanges) if (!times.some(time => now - time < 60_000)) accountChanges.delete(key);
  }
  return recent.length > 8;
}

function publicAccount(user) {
  return { id: user.id, numeric_id: user.numeric_id, name: user.name, username: user.username, role: user.role };
}

export async function onRequestGet({ request, env }) {
  let user;
  try { user = await getUserOrThrow(request, env); }
  catch {
    return json({ error: "Account verification is temporarily unavailable. Please try again shortly.", code: "ACCOUNT_CHECK_UNAVAILABLE" }, 503);
  }
  if (!user) {
    // Keep authentication failures indistinguishable from service configuration.
    return json({ error: "unauthorized" }, 401);
  }
  // The account dashboard needs the existing workflow readiness signal. The
  // last-IP write only occurs when the address actually changes.
  await saveLastIp(user.id, clientIp(request, env), env).catch(() => {});
  return json({
    user,
    configured: Boolean(env.AIVEN_DATABASE_URL || env.DATABASE_URL),
    tokenReady: tokenConfigured(env),
  });
}

export async function onRequestPatch({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  let raw;
  try { raw = await readLimitedBody(request, 8_192); }
  catch { return json({ error: "Account update is too large." }, 413); }
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: "Invalid account update." }, 400); }

  try {
    await ensureSchema(env);
    const user = await getUser(request, env);
    if (!user) return json({ error: "unauthorized" }, 401);
    if (accountChangeThrottled(user.id)) return json({ error: "Too many account changes. Wait a minute and try again." }, 429);

    const currentPassword = String(body.currentPassword || "");
    if (!currentPassword || currentPassword.length > 256) return json({ error: "Enter your current password to confirm this change." }, 400);
    const existing = await findUser(user.username, env);
    if (!existing || !await verifyPassword(currentPassword, existing.password_hash)) {
      return json({ error: "Current password is incorrect." }, 401);
    }

    const name = String(body.name ?? user.name).trim();
    const username = String(body.username ?? user.username).trim();
    const newPassword = String(body.newPassword || "");
    if (name.length < 2 || name.length > 60) return json({ error: "Display name must be 2-60 characters." }, 400);
    if (!USER_RE.test(username)) return json({ error: "Username must be 3-32 chars: letters, numbers, _ . -" }, 400);
    if (username.toLowerCase() === "admin" && user.role !== "admin") return json({ error: "That username is reserved." }, 400);
    if (newPassword && (newPassword.length < 8 || newPassword.length > 256)) {
      return json({ error: "New password must be 8-256 characters." }, 400);
    }

    if (username.toLowerCase() !== user.username.toLowerCase()) {
      const collision = await findUser(username, env);
      if (collision && collision.id !== user.id) return json({ error: "That username is already taken." }, 409);
    }

    const passwordHash = newPassword ? await hashPassword(newPassword) : null;
    let updated;
    try {
      updated = await updateUserAccount(user.id, { name, username, passwordHash }, env);
    } catch (error) {
      if (error?.code === "23505") return json({ error: "That username is already taken." }, 409);
      throw error;
    }
    if (!updated) return json({ error: "Account could not be updated." }, 404);
    const account = publicAccount(updated);
    const token = await makeSession({ ...account, session_version: updated.session_version }, env);
    return appendSessionCookie(json({ ok: true, user: account }), token);
  } catch {
    return json({ error: "Could not update your account right now. Please try again." }, 503);
  }
}

export async function onRequestDelete({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  const ip = clientIp(request, env);
  const user = await getUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (user.role === "admin") return json({ error: "The administrator account cannot be deleted through self-service." }, 403);
  let deleteBody;
  try { deleteBody = JSON.parse(await readLimitedBody(request, 8_192)); }
  catch { return json({ error: "Invalid account deletion request." }, 400); }
  const password = String(deleteBody?.password || "");
  if (password.length > 256) return json({ error: "Password is too long." }, 400);
  try {
    const full = await findUser(user.username, env);
    if (!full || !await verifyPassword(String(password || ""), full.password_hash)) {
      return json({ error: "Wrong password - account not deleted." }, 401);
    }

    await ensureSchema(env);
    const workflowEnv = cloudPhoneWorkflowEnv(env);
    const workflowEnvs = [workflowEnv, { ...env, GITHUB_WORKFLOW: "cloud-phone.yml" }];
    const phones = await listOwnerPhoneRows(user.id, env);
    if (phones.length && !tokenConfigured(env)) return json({ error: BUSY }, 503);
    const runsByWorkflow = phones.length
      ? await Promise.all(workflowEnvs.map(candidate => findRunsByPhoneIds(phones.map(phone => phone.phone_id), candidate)))
      : [];

    // Stop and remove every matching workflow run before deleting the account.
    // Keep the account and row if any run is still active or cannot be verified.
    for (const phone of phones) {
      const runIds = new Set([...(phone.run_id ? [String(phone.run_id)] : [])]);
      for (const runsByPhone of runsByWorkflow) {
        for (const runId of runsByPhone.get(phone.phone_id) || []) runIds.add(runId);
      }
      if (!runIds.size && phone.status !== "busy" && Date.now() - new Date(phone.created_at).getTime() <= 10 * 60 * 1000) {
        // A just-dispatched run may not have appeared in either workflow listing yet.
        for (let attempt = 0; attempt < 4 && !runIds.size; attempt++) {
          await wait(1000);
          for (const candidate of workflowEnvs) {
            const recent = await findRunsByPhoneIds([phone.phone_id], candidate, 1);
            for (const runId of recent.get(phone.phone_id) || []) runIds.add(runId);
          }
        }
      }

      if (!runIds.size) {
        const age = Date.now() - new Date(phone.created_at).getTime();
        if (phone.status !== "busy" && age <= 10 * 60 * 1000) {
          return json({ error: "Your cloud phones are still starting. Please try deleting your account again shortly." }, 409);
        }
        // No matching run was found by either successful workflow listing.
        await deletePhoneRow(phone.phone_id, env);
        continue;
      }

      let pending = false;
      for (const runId of runIds) {
        const status = await getRunStatus(runId, workflowEnv);
        if (status === null) continue;
        if (status !== "completed") {
          await setPhoneStatus(phone.phone_id, "deleting", env).catch(() => {});
          await cancelRun(runId, workflowEnv).catch(() => {});
          pending = true;
          continue;
        }
        await deleteRun(runId, workflowEnv).catch(() => null);
        // A successful DELETE response is not enough; verify each run is gone.
        if (await getRunStatus(runId, workflowEnv).catch(() => "unknown") !== null) pending = true;
      }
      if (pending) return json({ error: "Your cloud phones are still stopping. Please try deleting your account again shortly." }, 409);
      await deletePhoneRow(phone.phone_id, env);
    }

    try { await deleteAIDatabaseUserData(user.id, env); }
    catch {
      return json({ error: "Private AI database files and memory could not be safely deleted; your account remains active. Please retry later." }, 503);
    }
    await deleteUserAccount(user.id, env);
    return clearSessionCookie(json({ ok: true }));
  } catch { return json({ error: BUSY }, 503); }
}
