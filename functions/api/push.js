import { getUser } from "../_lib/auth.js";
import { adminOnlyResponse } from "../_lib/admin-access.js";
import { ensureSchema, savePushSubscription, deletePushSubscription } from "../_lib/db.js";
import { json, readLimitedBody, sameOrigin } from "../_lib/http.js";

const MAX_PUSH_REQUEST_BYTES = 4_096;
const PUSH_KEY_RE = /^[A-Za-z0-9_-]+={0,2}$/;

async function guard(request, env, mutate = false) {
  if (mutate && !sameOrigin(request)) return { response: json({ error: "Request blocked." }, 403) };
  const user = await getUser(request, env);
  const accessDenied = adminOnlyResponse(user);
  if (accessDenied) return { response: accessDenied };
  await ensureSchema(env);
  return { user };
}

async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(String(request.headers.get("content-type") || ""))) {
    throw Object.assign(new Error("Send a JSON request."), { status: 415 });
  }
  const raw = await readLimitedBody(request, MAX_PUSH_REQUEST_BYTES);
  const body = JSON.parse(raw);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid JSON object.");
  return body;
}

function validEndpoint(value) {
  if (typeof value !== "string" || value.length < 1 || value.length > 2_048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}

function validKeys(keys) {
  return keys && typeof keys === "object" && !Array.isArray(keys)
    && typeof keys.p256dh === "string" && keys.p256dh.length >= 16 && keys.p256dh.length <= 256 && PUSH_KEY_RE.test(keys.p256dh)
    && typeof keys.auth === "string" && keys.auth.length >= 16 && keys.auth.length <= 128 && PUSH_KEY_RE.test(keys.auth);
}

export async function onRequestGet({ request, env }) {
  try {
    const state = await guard(request, env);
    if (state.response) return state.response;
    return json({ publicKey: String(env.VAPID_PUBLIC_KEY || ""), configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) });
  } catch { return json({ error: "Could not load notification settings." }, 503); }
}

export async function onRequestPost({ request, env }) {
  let state;
  try { state = await guard(request, env, true); }
  catch { return json({ error: "Could not save notification settings." }, 503); }
  if (state.response) return state.response;

  let subscription;
  try { subscription = await readJson(request); }
  catch (error) {
    const tooLarge = error instanceof RangeError;
    const status = tooLarge ? 413 : (error?.status || 400);
    return json({ error: tooLarge ? "Push subscription request is too large." : "Invalid push subscription." }, status);
  }
  if (!validEndpoint(subscription.endpoint) || !validKeys(subscription.keys)) {
    return json({ error: "Invalid push subscription." }, 400);
  }
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return json({ error: "Push notifications are not configured yet." }, 503);

  try {
    await savePushSubscription(state.user.id, subscription, env);
    return json({ ok: true });
  } catch (error) {
    if (error?.code === "PUSH_SUBSCRIPTION_LIMIT") return json({ error: "This account has reached its push subscription limit." }, 409);
    if (error?.code === "PUSH_SUBSCRIPTION_OWNED") return json({ error: "This endpoint is already attached to another account." }, 409);
    if (error?.code === "PUSH_SUBSCRIPTION_INVALID") return json({ error: "Invalid push subscription." }, 400);
    return json({ error: "Could not save notification settings." }, 503);
  }
}

export async function onRequestDelete({ request, env }) {
  let state;
  try { state = await guard(request, env, true); }
  catch { return json({ error: "Could not disable notifications." }, 503); }
  if (state.response) return state.response;

  let body;
  try { body = await readJson(request); }
  catch (error) {
    const tooLarge = error instanceof RangeError;
    return json({ error: tooLarge ? "Push subscription request is too large." : "Invalid subscription." }, tooLarge ? 413 : (error?.status || 400));
  }
  if (!validEndpoint(body.endpoint)) return json({ error: "Invalid subscription." }, 400);
  try {
    await deletePushSubscription(body.endpoint, state.user.id, env);
    return json({ ok: true });
  } catch { return json({ error: "Could not disable notifications." }, 503); }
}
