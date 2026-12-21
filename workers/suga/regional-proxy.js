import { HttpProxyAgent } from "http-proxy-agent";
import { HttpsProxyAgent } from "https-proxy-agent";
import { getAutoPingerProxyRegion, normalizeAutoPingerRegion } from "./regions.js";

const OXYLABS_PROXY_HOST = "pr.oxylabs.io";
const OXYLABS_PROXY_PORT = "7777";
const MAX_PROXY_URL_LENGTH = 2_048;
const OXYLABS_USERNAME_RE = /^customer-[A-Za-z0-9._-]{1,240}$/;
const OXYLABS_LOCATION_TAG_RE = /(?:^|-)\b(?:cc-[a-z]{2}|cn-[a-z]{2}|city-[a-z0-9_]+|st-[a-z0-9_]+|asn-\d+|geohash-[a-z0-9]+|sessid-[a-z0-9]+)(?:-|$)/i;

function decoded(value) {
  try { return decodeURIComponent(String(value || "")); }
  catch { return ""; }
}

/**
 * Parse only the documented Oxylabs Residential Proxy gateway shape. HTTPS is
 * required so Basic proxy credentials are encrypted on the Suga-to-gateway hop.
 * The URL is a Sensitive Suga setting and is never returned to browser responses.
 */
function parseOxylabsProxyUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > MAX_PROXY_URL_LENGTH) return null;
  let url;
  try { url = new URL(raw); }
  catch { return null; }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== OXYLABS_PROXY_HOST
      || url.port !== OXYLABS_PROXY_PORT || (url.pathname !== "" && url.pathname !== "/")
      || url.search || url.hash) return null;

  const username = decoded(url.username);
  const password = decoded(url.password);
  if (!OXYLABS_USERNAME_RE.test(username) || OXYLABS_LOCATION_TAG_RE.test(username)
      || !password || password.length > 1_024) return null;
  return { url, username, password };
}

/** Region IDs whose HTTP(S) targets are routed through the one Oxylabs gateway. */
export function getOxylabsProxyRegions(value) {
  if (!parseOxylabsProxyUrl(value)) return Object.freeze([]);
  return Object.freeze(["eu", "asia"]);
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

/**
 * Return a Node HTTP agent for one request through the configured Oxylabs
 * gateway. HTTP targets use absolute-form forwarding; HTTPS targets use CONNECT.
 */
export function createOxylabsProxyAgent(proxyUrl, targetProtocol) {
  if (targetProtocol === "http:") return new HttpProxyAgent(proxyUrl);
  if (targetProtocol === "https:") return new HttpsProxyAgent(proxyUrl);
  throw new TypeError("Unsupported Auto Pinger target protocol.");
}
