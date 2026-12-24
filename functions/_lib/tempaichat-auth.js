import { createHash, timingSafeEqual } from "node:crypto";
import { clientIp, signClientIpHeaders, verifySignedClientIp as verifyClientIpSignature } from "./http.js";

const MAX_AUTH_TOKEN_LENGTH = 4_096;
const AUTH_ATTEMPT_TIMEOUT_MS = 8_000;

export function suppliedBearerToken(request) {
  const match = String(request.headers.get("authorization") || "").trim().match(/^Bearer\s+([^\s]+)$/i);
  return match?.[1] || "";
}

export function matchesBearerToken(supplied, expected) {
  const actual = String(supplied || "");
  const configured = String(expected || "");
  const actualWithinLimit = actual.length <= MAX_AUTH_TOKEN_LENGTH;
  const expectedWithinLimit = configured.length > 0 && configured.length <= MAX_AUTH_TOKEN_LENGTH && !/\s/.test(configured);
  const actualDigest = createHash("sha256").update(actual.slice(0, MAX_AUTH_TOKEN_LENGTH), "utf8").digest();
  const expectedDigest = createHash("sha256").update(configured.slice(0, MAX_AUTH_TOKEN_LENGTH), "utf8").digest();
  return actualWithinLimit && expectedWithinLimit && timingSafeEqual(actualDigest, expectedDigest);
}

export function verifySignedClientIp(request, env, now = Date.now()) {
  return verifyClientIpSignature(request, env, now);
}

export async function recordTempAIAuthenticationAttempt({ request, env = {}, valid, fetchImpl = fetch, resolveVercelAIUrl, address = "" }) {
  const connectionKey = String(env?.DATABASE_CONNECTION_KEY || "").trim();
  const base = typeof resolveVercelAIUrl === "function" ? resolveVercelAIUrl(env) : "";
  if (!connectionKey || !base) return { ok: false, unavailable: true };
  let endpoint;
  try {
    endpoint = new URL(base);
    endpoint.pathname = "/api/ai-database/auth-attempt";
    endpoint.search = "";
    endpoint.hash = "";
  } catch { return { ok: false, unavailable: true }; }
  const ip = String(address || clientIp(request, env) || "unknown").trim().slice(0, 128) || "unknown";
  const signedIp = signClientIpHeaders(ip, connectionKey);
  if (!signedIp) return { ok: false, unavailable: true };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("Authentication protection timed out.")), AUTH_ATTEMPT_TIMEOUT_MS);
  try {
    const response = await fetchImpl(endpoint.toString(), {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "x-ncp-api-proxy": "cloudflare-pages",
        "x-ncp-tempaichat-proxy": "auth-attempt",
        "x-database-connection-key": connectionKey,
        ...signedIp,
      },
      body: JSON.stringify({ valid: valid === true }),
    });
    let payload;
    try { payload = await response.json(); } catch { payload = null; }
    if (response.status === 429) return { ok: true, locked: true, retryAfterSeconds: Math.max(1, Number(payload?.retryAfterSeconds) || Number(response.headers.get("retry-after")) || 3_600) };
    if (!response.ok || payload?.ok !== true) return { ok: false, unavailable: true };
    return { ok: true, locked: false, allowed: payload.allowed === true, failures: Number(payload.failures) || 0 };
  } catch {
    return { ok: false, unavailable: true };
  } finally { clearTimeout(timeout); }
}
