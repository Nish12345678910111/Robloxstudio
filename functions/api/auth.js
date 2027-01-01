import { makeSession, sessionSecretConfigured } from "../_lib/auth.js";
import { createUser, dbConfigured, ensureSchema, findUser, recordAuthRateLimitAttempt, saveLastIp, touchLogin } from "../_lib/db.js";
import { verifyPassword } from "../_lib/passwords.js";
import { appendSessionCookie, clientIp, json, readLimitedBody, sameOrigin } from "../_lib/http.js";
import { verifyTurnstileToken } from "../_lib/turnstile.js";
import { verifyAuthProofOfWork } from "../_lib/auth-proof-of-work.js";

const AUTH_BUSY = "Login is temporarily unavailable. Please try again shortly.";
const SESSION_SETUP = "Secure sign-in is temporarily unavailable. Please try again later or contact support.";
const AUTH_MAX_BODY_BYTES = 8_192;
export const AUTH_MAX_PASSWORD_CHARS = 256;
const ACCOUNT_LOGIN_LIMIT = 30;
const USER_RE = /^[A-Za-z0-9_.-]{3,32}$/;
function clean(value, max) { return String(value || "").trim().slice(0, max); }
export function safeAuthErrorDetails() {
  return Object.freeze({ service: "account", code: "service_unavailable" });
}

function logAuthFailure() {
  // Account diagnostics expose only the reviewed service/category pair.
  console.warn("[ncp service status] account issue observed", safeAuthErrorDetails());
}

async function sessionResponse(user, env) {
  const pub = { id: user.id, numeric_id: user.numeric_id, name: user.name, username: user.username, role: user.role };
  const token = await makeSession({ ...pub, session_version: user.session_version ?? 1 }, env);
  return appendSessionCookie(json({ ok: true, user: pub }, 200), token);
}

export async function onRequestPost({ request, env, fetchImpl = globalThis.fetch }) {
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  if (!dbConfigured(env)) return json({ error: "Service setup is in progress. Please try again shortly." }, 503);
  if (!sessionSecretConfigured(env)) return json({ error: SESSION_SETUP }, 503);
  if (!/^application\/json(?:\s*;|$)/i.test(String(request.headers.get("content-type") || ""))) {
    return json({ error: "Send a JSON sign-in request." }, 415);
  }
  let body;
  try {
    body = JSON.parse(await readLimitedBody(request, AUTH_MAX_BODY_BYTES));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new SyntaxError("A JSON object is required.");
  } catch (error) {
    const tooLarge = error instanceof RangeError;
    return json({ error: tooLarge ? "Sign-in request is too large." : "Invalid sign-in request." }, tooLarge ? 413 : 400);
  }
  const mode = body.mode === "register" ? "register" : "login";
  const ip = clientIp(request, env).slice(0, 128);
  const verificationAction = mode === "register" ? "signup" : "login";
  const hasProofOfWork = Object.hasOwn(body, "nish-auth-challenge") || Object.hasOwn(body, "nish-auth-proof");
  if (hasProofOfWork) {
    const proofIsValid = verifyAuthProofOfWork({
      challenge: body["nish-auth-challenge"],
      proof: body["nish-auth-proof"],
      action: verificationAction,
      remoteIp: ip,
      env,
    });
    if (!proofIsValid) {
      return json({ error: "Please complete security verification and try again.", code: "AUTH_PROOF_INVALID" }, 403);
    }
  } else {
    const challenge = await verifyTurnstileToken({
      token: body["cf-turnstile-response"],
      action: verificationAction,
      remoteIp: ip,
      env,
      fetchImpl,
    });
    if (challenge.unavailable) {
      return json({ error: "Security verification is temporarily unavailable. Please try again shortly.", code: "TURNSTILE_UNAVAILABLE" }, 503);
    }
    if (!challenge.ok) {
      return json({ error: "Please complete security verification and try again.", code: "TURNSTILE_INVALID" }, 403);
    }
  }
  try { await ensureSchema(env); } catch {
    logAuthFailure();
    return json({ error: AUTH_BUSY }, 503);
  }
  try {
    if (hasProofOfWork) {
      const proofRate = await recordAuthRateLimitAttempt(JSON.stringify(["bot-proof", body["nish-auth-challenge"]]), 1, env);
      if (!proofRate.allowed) {
        return json({ error: "Please request a new security check and try again.", code: "AUTH_PROOF_REPLAYED" }, 403);
      }
    }
    if (mode === "register") {
      let rate;
      try { rate = await recordAuthRateLimitAttempt(JSON.stringify(["register", ip]), 3, env); }
      catch {
        logAuthFailure();
        return json({ error: AUTH_BUSY }, 503);
      }
      if (!rate.allowed) return json({ error: "Too many sign-up attempts. Wait a minute and try again." }, 429);
      const name = clean(body.name, 60), username = clean(body.username, 32), password = String(body.password || "");
      if (name.length < 2) return json({ error: "Please enter your name." }, 400);
      if (!USER_RE.test(username)) return json({ error: "Username must be 3-32 chars: letters, numbers, _ . -" }, 400);
      if (password.length < 8) return json({ error: "Password must be at least 8 characters." }, 400);
      if (password.length > AUTH_MAX_PASSWORD_CHARS) return json({ error: `Password must be ${AUTH_MAX_PASSWORD_CHARS} characters or fewer.` }, 400);
      if (body.agree !== true) return json({ error: "Please tick the box to agree to the Terms of Service and Privacy Policy." }, 400);
      if (username.toLowerCase() === "admin") return json({ error: "That username is reserved." }, 400);
      if (await findUser(username, env)) return json({ error: "That username is already taken. Try another one." }, 409);
      const user = await createUser(name, username, password, ip, env);
      if (user.accountLimitReached) return json({ error: "Account registration is temporarily at capacity. Please try again later." }, 503);
      if (user.blockedByIp) return json({ error: "An account was already created from this network in the last 30 days. Please login to that account instead." }, 409);
      if (user.usernameTaken) return json({ error: "That username is already taken. Try another one." }, 409);
      return sessionResponse(user, env);
    }

    const username = clean(body.username, 32), password = String(body.password || "");
    if (password.length > AUTH_MAX_PASSWORD_CHARS) return json({ error: `Password must be ${AUTH_MAX_PASSWORD_CHARS} characters or fewer.` }, 400);
    // Enforce both a per-account ceiling (across IPs) and a tighter per-network
    // rolling limit. The durable buckets survive serverless isolate fan-out.
    let accountRate;
    try { accountRate = await recordAuthRateLimitAttempt(JSON.stringify(["login-account", username.toLowerCase()]), ACCOUNT_LOGIN_LIMIT, env); }
    catch {
      logAuthFailure();
      return json({ error: AUTH_BUSY }, 503);
    }
    if (!accountRate.allowed) return json({ error: "Too many attempts for this account. Wait a minute and try again." }, 429);
    const loginLimit = username.toLowerCase() === "admin" ? 5 : 12;
    let rate;
    try { rate = await recordAuthRateLimitAttempt(JSON.stringify(["login", username.toLowerCase(), ip]), loginLimit, env); }
    catch {
      logAuthFailure();
      return json({ error: AUTH_BUSY }, 503);
    }
    if (!rate.allowed) return json({ error: "Too many attempts. Wait a minute and try again." }, 429);
    await new Promise(resolve => setTimeout(resolve, 350));
    const user = await findUser(username, env);
    if (!user || !await verifyPassword(password, user.password_hash)) return json({ error: "Wrong username or password." }, 401);
    await Promise.all([touchLogin(user.id, env), saveLastIp(user.id, ip, env)]).catch(() => {});
    return sessionResponse(user, env);
  } catch {
    logAuthFailure();
    return json({ error: AUTH_BUSY }, 503);
  }
}
