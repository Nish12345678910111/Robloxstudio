import { HttpProxyAgent } from "http-proxy-agent";
import { HttpsProxyAgent } from "https-proxy-agent";
import ipaddr from "ipaddr.js";
import { getAutoPingerProxyRegion, normalizeAutoPingerRegion } from "./regions.js";

const OXYLABS_PROXY_HOST = "pr.oxylabs.io";
const OXYLABS_PROXY_PORT = "7777";
const MAX_PROXY_URL_LENGTH = 2_048;
export const AUTO_PINGER_MAX_PROXY_URLS_PER_REGION = 10;
const OXYLABS_USERNAME_RE = /^customer-[A-Za-z0-9._-]{1,240}$/;
const OXYLABS_LOCATION_TAG_RE = /(?:^|-)\b(?:cc-[a-z]{2}|cn-[a-z]{2}|city-[a-z0-9_]+|st-[a-z0-9_]+|asn-\d+|geohash-[a-z0-9]+|sessid-[a-z0-9]+)(?:-|$)/i;

function decoded(value) {
  try { return decodeURIComponent(String(value || "")); }
  catch { return ""; }
}

/**
 * Parse one operator-configured HTTPS proxy gateway. TLS to the gateway is
 * required so proxy credentials are not sent in clear text. This intentionally
 * accepts only an HTTPS proxy URL (not a public HTTP/SOCKS endpoint or URL list).
 */
export function parseAutoPingerProxyUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > MAX_PROXY_URL_LENGTH) return "";
  let url;
  try { url = new URL(raw); }
  catch { return ""; }
  if (url.protocol !== "https:" || !url.hostname || (url.pathname !== "" && url.pathname !== "/")
      || url.search || url.hash) return "";
  const username = decoded(url.username);
  const password = decoded(url.password);
  const hasUsername = username.length > 0;
  const hasPassword = password.length > 0;
  if (hasUsername !== hasPassword || username.length > 512 || password.length > 1_024
      || /[\u0000-\u001f\u007f]/.test(username) || /[\u0000-\u001f\u007f]/.test(password)) return "";
  return url.href;
}

/**
 * Parse an unauthenticated open HTTP proxy from a public list. Only public IP
 * literals are accepted to prevent feeds from turning the worker into an SSRF
 * scanner. Callers must use these entries only for HTTPS target URLs so the
 * target payload remains protected by end-to-end TLS.
 */
export function parseAutoPingerPublicProxyUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > MAX_PROXY_URL_LENGTH) return "";
  let url;
  try { url = new URL(raw); }
  catch { return ""; }
  if (url.protocol !== "http:" || !url.hostname || (url.pathname !== "" && url.pathname !== "/")
      || url.search || url.hash || url.username || url.password) return "";
  const rawHost = url.hostname.startsWith("[") && url.hostname.endsWith("]")
    ? url.hostname.slice(1, -1)
    : url.hostname;
  if (!ipaddr.isValid(rawHost)) return "";
  let address;
  try { address = ipaddr.process(rawHost); }
  catch { return ""; }
  if (address.range() !== "unicast") return "";
  const port = url.port || "80";
  const parsedPort = Number(port);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65_535) return "";
  const host = address.kind() === "ipv6" ? `[${address.toString()}]` : address.toString();
  return `http://${host}:${parsedPort}/`;
}

function parseProxyEndpointUrl(value) {
  return parseAutoPingerProxyUrl(value) || parseAutoPingerPublicProxyUrl(value);
}

function parseProxyUrlList(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > AUTO_PINGER_MAX_PROXY_URLS_PER_REGION * MAX_PROXY_URL_LENGTH + 1_024) return [];
  let values;
  try {
    const parsed = JSON.parse(raw);
    values = typeof parsed === "string" ? [parsed] : parsed;
  } catch {
    values = [raw];
  }
  if (!Array.isArray(values) || values.length < 1 || values.length > AUTO_PINGER_MAX_PROXY_URLS_PER_REGION) return [];
  const urls = values.map(parseAutoPingerProxyUrl);
  if (urls.some(url => !url)) return [];
  return [...new Set(urls)];
}

/** Parse region-specific HTTPS proxy endpoints from Sensitive Suga settings. */
export function getAutoPingerProxyUrls(env = {}, regionValue) {
  const region = normalizeAutoPingerRegion(regionValue);
  if (region !== "eu" && region !== "asia") return Object.freeze([]);
  const settingName = region === "eu" ? "AUTO_PINGER_EU_PROXY_URLS" : "AUTO_PINGER_ASIA_PROXY_URLS";
  if (String(env?.[settingName] || "").trim()) {
    return Object.freeze(parseProxyUrlList(env[settingName]));
  }
  // Backward-compatible single Oxylabs gateway. Its country-tagged username
  // directs EU checks to Germany and Asia checks to Singapore.
  const oxylabs = getOxylabsProxyUrl(env?.AUTO_PINGER_OXYLABS_PROXY_URL, region);
  return Object.freeze(oxylabs ? [oxylabs] : []);
}

/** Whether the no-key public feeds are available as an automatic fallback. */
export function isAutoPingerPublicProxyFeedsEnabled(env = {}) {
  const value = String(env?.AUTO_PINGER_PUBLIC_PROXY_FEEDS ?? "true").trim().toLowerCase();
  return !["0", "false", "no", "off", "disabled"].includes(value);
}

/** Region IDs with a syntactically valid operator-configured HTTPS gateway. */
export function getAutoPingerProxyRegions(env = {}) {
  return Object.freeze(["eu", "asia"].filter(region => getAutoPingerProxyUrls(env, region).length > 0));
}

/** Region IDs routed through the documented single Oxylabs gateway (legacy API). */
export function getOxylabsProxyRegions(value) {
  return parseOxylabsProxyUrl(value) ? Object.freeze(["eu", "asia"]) : Object.freeze([]);
}

function parseOxylabsProxyUrl(value) {
  const proxyUrl = parseAutoPingerProxyUrl(value);
  if (!proxyUrl) return null;
  const url = new URL(proxyUrl);
  if (url.hostname.toLowerCase() !== OXYLABS_PROXY_HOST || url.port !== OXYLABS_PROXY_PORT) return null;
  const username = decoded(url.username);
  const password = decoded(url.password);
  if (!OXYLABS_USERNAME_RE.test(username) || OXYLABS_LOCATION_TAG_RE.test(username) || !password) return null;
  return { url, username, password };
}

/** Create a region-specific gateway URL using Oxylabs' documented `-cc-XX` tag. */
export function getOxylabsProxyUrl(value, regionValue) {
  const region = normalizeAutoPingerRegion(regionValue);
  const location = getAutoPingerProxyRegion(region);
  const credentials = parseOxylabsProxyUrl(value);
  if (!location || !credentials) return "";
  const regional = new URL(credentials.url.href);
  regional.username = `${credentials.username}-cc-${location.countryCode}`;
  regional.password = credentials.password;
  return regional.href;
}

/** Create an HTTP(S) proxy agent for a single configured proxy gateway. */
export function createOxylabsProxyAgent(proxyUrl, targetProtocol) {
  const secureProxyUrl = parseAutoPingerProxyUrl(proxyUrl);
  if (!secureProxyUrl) throw new TypeError("Auto Pinger requires a valid HTTPS proxy gateway.");
  if (targetProtocol === "http:") return new HttpProxyAgent(secureProxyUrl);
  if (targetProtocol === "https:") return new HttpsProxyAgent(secureProxyUrl);
  throw new TypeError("Unsupported Auto Pinger target protocol.");
}

/**
 * A small in-memory circuit breaker for each region's configured proxy pool.
 * Failed endpoints cool down briefly; successful endpoints remain eligible.
 * Region lists are kept separate so EU can never fail over through Asia/US.
 */
export function createRegionalProxyFailover({ cooldownMs = 30_000, clock = Date.now } = {}) {
  const health = new Map();
  const cursors = new Map();
  const cooldown = Math.max(1_000, Math.min(300_000, Math.floor(Number(cooldownMs) || 30_000)));

  function stateKey(region, url) { return `${region}\u0000${url}`; }
  function nowValue() {
    const value = Number(clock());
    return Number.isFinite(value) ? value : Date.now();
  }

  return Object.freeze({
    order(regionValue, proxyUrls) {
      const region = normalizeAutoPingerRegion(regionValue);
      const urls = [...new Set((Array.isArray(proxyUrls) ? proxyUrls : []).map(parseProxyEndpointUrl).filter(Boolean))];
      if (!region || !urls.length) return Object.freeze([]);
      const now = nowValue();
      const cursor = (cursors.get(region) || 0) % urls.length;
      const rank = url => {
        const item = health.get(stateKey(region, url));
        const cooling = item?.cooldownUntil > now;
        const originalIndex = urls.indexOf(url);
        const distance = (originalIndex - cursor + urls.length) % urls.length;
        return { url, cooling, cooldownUntil: item?.cooldownUntil || 0, distance };
      };
      const ordered = urls.map(rank).sort((left, right) => {
        if (left.cooling !== right.cooling) return left.cooling ? 1 : -1;
        if (left.cooling && right.cooling && left.cooldownUntil !== right.cooldownUntil) return left.cooldownUntil - right.cooldownUntil;
        return left.distance - right.distance;
      }).map(item => item.url);
      return Object.freeze(ordered);
    },
    report(regionValue, proxyUrl, succeeded, proxyUrls = []) {
      const region = normalizeAutoPingerRegion(regionValue);
      const url = parseProxyEndpointUrl(proxyUrl);
      if (!region || !url) return;
      const key = stateKey(region, url);
      if (succeeded) health.set(key, { cooldownUntil: 0 });
      else health.set(key, { cooldownUntil: nowValue() + cooldown });
      const urls = [...new Set((Array.isArray(proxyUrls) ? proxyUrls : []).map(parseProxyEndpointUrl).filter(Boolean))];
      const index = urls.indexOf(url);
      if (index >= 0) cursors.set(region, succeeded ? index : (index + 1) % urls.length);
      // Bound retained circuit state if an operator rotates the configured list.
      while (health.size > AUTO_PINGER_MAX_PROXY_URLS_PER_REGION * 4) health.delete(health.keys().next().value);
    },
  });
}

/**
 * Return an agent for one request through a configured HTTPS gateway or an
 * unauthenticated public HTTP proxy. Public entries are limited to HTTPS
 * targets, where the target connection remains protected by TLS.
 */
export function createHttpProxyAgent(proxyUrl, targetProtocol) {
  const secureProxyUrl = parseAutoPingerProxyUrl(proxyUrl);
  const publicProxyUrl = parseAutoPingerPublicProxyUrl(proxyUrl);
  const endpoint = secureProxyUrl || publicProxyUrl;
  if (!endpoint) throw new TypeError("Auto Pinger requires a valid proxy endpoint.");
  if (publicProxyUrl && targetProtocol !== "https:") {
    throw new TypeError("Public HTTP proxies may only carry end-to-end HTTPS target requests.");
  }
  if (targetProtocol === "http:") return new HttpProxyAgent(endpoint);
  if (targetProtocol === "https:") return new HttpsProxyAgent(endpoint);
  throw new TypeError("Unsupported Auto Pinger target protocol.");
}
