export const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_MAX_TOKEN_CHARS = 2_048;
export const TURNSTILE_VERIFY_TIMEOUT_MS = 10_000;

const ACTION_RE = /^[A-Za-z0-9_-]{1,32}$/;
const SITE_KEY_RE = /^0x[A-Za-z0-9_-]{6,254}$/;
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isIpv4(value) {
  const parts = String(value || "").split(".");
  return parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function isIpv6(value) {
  let address = String(value || "").toLowerCase();
  if (!address.includes(":") || !/^[0-9a-f:.]+$/.test(address) || (address.match(/::/g) || []).length > 1) return false;
  if (address.includes(".")) {
    const separator = address.lastIndexOf(":");
    if (separator < 0 || !isIpv4(address.slice(separator + 1))) return false;
    address = `${address.slice(0, separator)}:0:0`;
  }
  const compressed = address.includes("::");
  const groups = address.split(":").filter(Boolean);
  if (!groups.every(group => /^[0-9a-f]{1,4}$/.test(group))) return false;
  return compressed ? groups.length < 8 : groups.length === 8;
}

function isIpAddress(value) {
  return isIpv4(value) || isIpv6(value);
}

function normalizeHostname(value) {
  const hostname = String(value || "").trim().toLowerCase().replace(/\.+$/, "");
  if (!hostname || hostname.length > 253 || hostname.includes("*") || isIpAddress(hostname)) return "";
  const labels = hostname.split(".");
  return labels.every(label => HOST_LABEL_RE.test(label)) ? hostname : "";
}

function isLoopbackOrLocal(hostname) {
  return hostname === "localhost" || hostname.endsWith(".localhost") || isIpAddress(hostname);
}

export function getTurnstileSiteKey(env = {}) {
  const siteKey = String(env?.TURNSTILE_SITE_KEY || "").trim();
  return SITE_KEY_RE.test(siteKey) ? siteKey : "";
}

export function getTurnstileHostnames(env = {}) {
  const raw = String(env?.TURNSTILE_HOSTNAMES || "");
  const values = raw.split(",").map(normalizeHostname);
  if (!values.length || values.some(hostname => !hostname)) return new Set();
  const hostnames = new Set(values);
  const isProduction = String(env?.VERCEL_ENV || "").toLowerCase() === "production"
    || String(env?.CF_PAGES_BRANCH || "").toLowerCase() === "main";
  if (isProduction && [...hostnames].some(isLoopbackOrLocal)) return new Set();
  return hostnames;
}

function failed(unavailable = false) {
  return Object.freeze({ ok: false, unavailable });
}

/** Redeem a single-use Turnstile response on the server and bind it to one action and host. */
export async function verifyTurnstileToken({
  token,
  action,
  remoteIp = "",
  env = {},
  fetchImpl = globalThis.fetch,
  timeoutMs = TURNSTILE_VERIFY_TIMEOUT_MS,
} = {}) {
  const secret = String(env?.TURNSTILE_SECRET_KEY || "").trim();
  const hostnames = getTurnstileHostnames(env);
  if (!secret || !hostnames.size) return failed(true);
  if (typeof token !== "string" || !token.trim() || token.length > TURNSTILE_MAX_TOKEN_CHARS || !ACTION_RE.test(String(action || ""))) {
    return failed(false);
  }
  if (typeof fetchImpl !== "function") return failed(true);

  const body = new URLSearchParams({ secret, response: token });
  const ip = String(remoteIp || "").trim();
  if (isIpAddress(ip)) body.set("remoteip", ip);

  let response;
  try {
    response = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return failed(true);
  }
  if (!response?.ok || typeof response.json !== "function") return failed(true);

  let result;
  try { result = await response.json(); }
  catch { return failed(true); }
  if (result?.success !== true || result.action !== action) return failed(false);
  const verifiedHostname = normalizeHostname(result.hostname);
  if (!verifiedHostname || !hostnames.has(verifiedHostname)) return failed(false);
  return Object.freeze({ ok: true, unavailable: false });
}
