import { createHmac, timingSafeEqual } from "node:crypto";
import { hasValidDatabaseConnectionKey } from "./connection-key.js";

const CLIENT_IP_SIGNATURE_TOLERANCE_MS = 120_000;
const MIN_CLIENT_IP_SECRET_BYTES = 32;

function safeIpHeader(value, maximum = 128) {
  const candidate = String(value || "").split(",", 1)[0].trim();
  return candidate && candidate.length <= maximum && !/[\s,\u0000-\u001f\u007f]/.test(candidate) ? candidate : "";
}

function signingKey(value) {
  const secret = String(value || "").trim();
  return Buffer.byteLength(secret, "utf8") >= MIN_CLIENT_IP_SECRET_BYTES ? secret : "";
}

export function signClientIpHeaders(ipValue, secretValue, now = Date.now()) {
  const ip = safeIpHeader(ipValue);
  const secret = signingKey(secretValue);
  const timestamp = Number(now);
  if (!ip || !secret || !Number.isSafeInteger(timestamp) || timestamp <= 0) return null;
  const timestampText = String(timestamp);
  const signature = createHmac("sha256", secret).update(`${ip}.${timestampText}`, "utf8").digest("base64url");
  return {
    "x-ncp-client-ip": ip,
    "x-ncp-client-ip-timestamp": timestampText,
    "x-ncp-client-ip-signature": signature,
  };
}

export function verifySignedClientIp(request, env = {}, now = Date.now()) {
  const ip = safeIpHeader(request.headers.get("x-ncp-client-ip"));
  const timestampText = String(request.headers.get("x-ncp-client-ip-timestamp") || "").trim();
  const signature = String(request.headers.get("x-ncp-client-ip-signature") || "").trim();
  const secret = signingKey(env?.DATABASE_CONNECTION_KEY);
  const timestamp = Number(timestampText);
  if (!ip || !secret || !/^[\d]{1,16}$/.test(timestampText) || !Number.isSafeInteger(timestamp) ||
      Math.abs(Number(now) - timestamp) > CLIENT_IP_SIGNATURE_TOLERANCE_MS || !/^[A-Za-z0-9_-]{43}$/.test(signature)) return "";
  const expected = createHmac("sha256", secret).update(`${ip}.${timestampText}`, "utf8").digest();
  let supplied;
  try { supplied = Buffer.from(signature, "base64url"); } catch { return ""; }
  return supplied.length === expected.length && timingSafeEqual(supplied, expected) ? ip : "";
}

function requestHost(request) {
  try { return new URL(request.url).hostname.toLowerCase(); }
  catch { return ""; }
}

function localHost(host) {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
}

function pagesRuntime(request, env) {
  const host = requestHost(request);
  return Boolean(env?.CF_PAGES_BRANCH) || host === "nishproductions.pages.dev" || host.endsWith(".pages.dev");
}

export function clientIp(request, env = {}, now = Date.now()) {
  const signed = verifySignedClientIp(request, env, now);
  if (signed) return signed;

  // Pages owns cf-connecting-ip at the edge. On Vercel, never fall back to
  // browser-controlled forwarding headers; use only platform-owned headers.
  if (pagesRuntime(request, env)) return safeIpHeader(request.headers.get("cf-connecting-ip")) || "local";
  if (localHost(requestHost(request))) {
    return safeIpHeader(request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")) || "local";
  }
  return safeIpHeader(request.headers.get("x-vercel-forwarded-for") || request.headers.get("x-real-ip")) || "local";
}

const VERCEL_API_FORWARDING_HEADERS = Object.freeze([
  "cf-connecting-ip", "cf-ipcountry", "cf-ray", "forwarded", "x-forwarded-for",
  "x-forwarded-host", "x-forwarded-port", "x-forwarded-proto", "x-forwarded-server",
  "x-forwarded-ssl", "x-real-ip", "x-ncp-client-ip", "x-ncp-client-ip-timestamp",
  "x-ncp-client-ip-signature",
]);

/** Strip user-controlled IP headers and re-stamp only a verified Pages IP or Vercel platform IP. */
export function prepareVercelApiRequestHeaders(request, env = {}, now = Date.now()) {
  const secret = String(env?.DATABASE_CONNECTION_KEY || "").trim();
  const hasTrustedPagesKey = request.headers.get("x-ncp-api-proxy") === "cloudflare-pages" &&
    hasValidDatabaseConnectionKey(request.headers.get("x-database-connection-key"), secret);
  const signedPagesIp = hasTrustedPagesKey
    ? verifySignedClientIp(request, { DATABASE_CONNECTION_KEY: secret }, now)
    : "";
  const platformIp = safeIpHeader(request.headers.get("x-vercel-forwarded-for") || request.headers.get("x-real-ip"));
  const headers = new Headers(request.headers);
  for (const name of VERCEL_API_FORWARDING_HEADERS) headers.delete(name);

  if (hasTrustedPagesKey && signedPagesIp) {
    const freshSignature = signClientIpHeaders(signedPagesIp, secret, now);
    if (freshSignature) {
      for (const [name, value] of Object.entries(freshSignature)) headers.set(name, value);
      return headers;
    }
  }

  // Invalid or direct markers are removed so the route-level guard rejects the
  // request. A platform-derived address may still be signed for safe diagnostics.
  headers.delete("x-ncp-api-proxy");
  headers.delete("x-ncp-tempaichat-proxy");
  headers.delete("x-database-connection-key");
  const signedPlatformIp = signClientIpHeaders(platformIp, secret, now);
  if (signedPlatformIp) {
    for (const [name, value] of Object.entries(signedPlatformIp)) headers.set(name, value);
  }
  return headers;
}

export async function readLimitedBody(request, maxBytes) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new RangeError("Request body is too large.");
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new RangeError("Request body is too large.");
      }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store, max-age=0",
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}

export function cookieValue(request, name) {
  const cookie = request.headers.get("cookie") || "";
  for (const part of cookie.split(";")) {
    const i = part.indexOf("=");
    if (i < 0 || part.slice(0, i).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return part.slice(i + 1).trim(); }
  }
  return null;
}

export function appendSessionCookie(response, value, maxAge = 7 * 24 * 3600) {
  response.headers.append("set-cookie", `ncp_session=${encodeURIComponent(value)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`);
  return response;
}

export function clearSessionCookie(response) {
  response.headers.append("set-cookie", "ncp_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
  return response;
}

export function sameOrigin(request) {
  const method = String(request.method || "").toUpperCase();
  const origin = request.headers.get("origin");
  if (!origin) return method === "GET" || method === "HEAD" || method === "OPTIONS";
  try {
    const parsed = new URL(origin);
    const target = new URL(request.url);
    if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) return false;
    return parsed.origin.toLowerCase() === target.origin.toLowerCase();
  } catch { return false; }
}
