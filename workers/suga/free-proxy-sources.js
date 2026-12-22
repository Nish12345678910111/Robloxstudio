import ipaddr from "ipaddr.js";
import { pingTarget } from "./security.js";
import { getAutoPingerProxyRegion, normalizeAutoPingerRegion } from "./regions.js";
import {
  isAutoPingerPublicProxyFeedsEnabled,
  parseAutoPingerPublicProxyUrl,
} from "./regional-proxy.js";

// Only feeds with a no-key public list are included here. A source's country,
// uptime, anonymity, or "HTTPS" label is only a hint; every endpoint is checked
// against the expected Cloudflare trace location before it enters the pool.
export const AUTO_PINGER_PUBLIC_PROXY_FEED_PROVIDERS = Object.freeze([
  "proxyscrape",
  "geonode",
  "proxywing",
  "iplocate",
  "freeproxyworld",
  "spysone",
  "iproyal",
]);

const MAX_FEED_BYTES = 512 * 1_024;
const MAX_FEED_CANDIDATES_PER_PROVIDER = 2;
// Cap each region refresh at seven candidates and validate them serially so a
// newly due EU/Asia monitor cannot fan out a burst of proxy probes.
const MAX_PUBLIC_PROXY_CANDIDATES_PER_REGION = AUTO_PINGER_PUBLIC_PROXY_FEED_PROVIDERS.length;
const PUBLIC_PROXY_VALIDATION_CONCURRENCY = 1;
const FEED_REQUEST_TIMEOUT_MS = 5_000;
const PROXY_REGION_PROBE_TIMEOUT_MS = 3_000;
const CLOUDFLARE_TRACE_URL = "https://www.cloudflare.com/cdn-cgi/trace";
const COUNTRY_NAMES = Object.freeze({ DE: "Germany", SG: "Singapore" });
const HTML_FEED_PROVIDERS = new Set(["freeproxyworld", "spysone", "iproyal"]);

function publicIpLiteral(value) {
  const raw = String(value || "").trim().replace(/^\[|\]$/g, "");
  if (!ipaddr.isValid(raw)) return "";
  try {
    const address = ipaddr.process(raw);
    if (address.range() !== "unicast") return "";
    return address.toString();
  } catch { return ""; }
}

/** Public feeds describe proxy capability, not proxy transport security. */
function publicHttpProxyUrl(ip, port) {
  const address = publicIpLiteral(ip);
  const numericPort = Number(port);
  if (!address || !Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65_535) return "";
  const host = address.includes(":") ? `[${address}]` : address;
  return parseAutoPingerPublicProxyUrl(`http://${host}:${numericPort}/`);
}

function normalizedCountry(value) {
  const country = String(value || "").trim().toUpperCase();
  return Object.hasOwn(COUNTRY_NAMES, country) ? country : "";
}

function matchesCountryCode(value, expected) {
  return String(value || "").trim().toUpperCase() === expected;
}

function matchesCountryName(value, expected) {
  const text = String(value || "").trim().toLowerCase();
  return text === expected.toLowerCase() || text === COUNTRY_NAMES[expected].toLowerCase();
}

function addCandidate(candidates, seen, endpoint) {
  if (!endpoint || seen.has(endpoint)) return false;
  seen.add(endpoint);
  candidates.push(endpoint);
  return true;
}

/** Parse the documented ProxyScrape v4 JSON response for HTTP proxies with CONNECT support. */
export function parseProxyScrapeFeed(payload, countryCode) {
  const country = normalizedCountry(countryCode);
  if (!country) return Object.freeze([]);
  const rows = Array.isArray(payload?.proxies) ? payload.proxies : [];
  const candidates = [];
  const seen = new Set();
  for (const item of rows) {
    if (!item || item.alive !== true || item.ssl !== true
        || String(item.protocol || "").toLowerCase() !== "http"
        || String(item.anonymity || "").toLowerCase() !== "elite"
        || !matchesCountryCode(item.ip_data?.countryCode, country)) continue;
    const timeout = Number(item.timeout);
    if (Number.isFinite(timeout) && timeout > 8_000) continue;
    addCandidate(candidates, seen, publicHttpProxyUrl(item.ip, item.port));
    if (candidates.length >= MAX_FEED_CANDIDATES_PER_PROVIDER) break;
  }
  return Object.freeze(candidates);
}

/** Parse GeoNode's public JSON API response, keeping only same-country CONNECT-capable proxies. */
export function parseGeonodeFeed(payload, countryCode) {
  const country = normalizedCountry(countryCode);
  if (!country) return Object.freeze([]);
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const candidates = [];
  const seen = new Set();
  for (const item of rows) {
    const protocols = Array.isArray(item?.protocols)
      ? item.protocols.map(value => String(value).trim().toLowerCase())
      : [];
    if (!item || !matchesCountryCode(item.country, country) || !protocols.includes("https")
        || String(item.anonymityLevel || "").toLowerCase() !== "elite") continue;
    // "https" in public-list metadata means it can tunnel HTTPS destinations;
    // it does not prove TLS between this worker and the proxy itself.
    addCandidate(candidates, seen, publicHttpProxyUrl(item.ip, item.port));
    if (candidates.length >= MAX_FEED_CANDIDATES_PER_PROVIDER) break;
  }
  return Object.freeze(candidates);
}

/** Parse ProxyWing's no-key JSON list for elite HTTP proxies that support HTTPS CONNECT. */
export function parseProxyWingFeed(payload, countryCode) {
  const country = normalizedCountry(countryCode);
  if (!country) return Object.freeze([]);
  const rows = Array.isArray(payload?.proxies) ? payload.proxies : [];
  const candidates = [];
  const seen = new Set();
  for (const item of rows) {
    const protocol = String(item?.protocol || "").toLowerCase();
    if (!item || !matchesCountryName(item.country, country)
        || !(item.https === true || protocol === "https")
        || String(item.anonymity || "").toLowerCase() !== "elite") continue;
    addCandidate(candidates, seen, publicHttpProxyUrl(item.ip, item.port));
    if (candidates.length >= MAX_FEED_CANDIDATES_PER_PROVIDER) break;
  }
  return Object.freeze(candidates);
}

/**
 * Parse an IPLocate country-specific public list (plain text or GitHub's
 * base64 Contents shape). SOCKS entries and non-public IPs are discarded.
 */
export function parseIPLocateFeed(payload, countryCode) {
  const country = normalizedCountry(countryCode);
  if (!country) return Object.freeze([]);
  let content = typeof payload === "string" ? payload : "";
  if (!content && payload?.encoding === "base64" && typeof payload.content === "string") {
    try { content = Buffer.from(payload.content.replace(/\s/g, ""), "base64").toString("utf8"); }
    catch { return Object.freeze([]); }
  }
  if (!content || Buffer.byteLength(content, "utf8") > MAX_FEED_BYTES) return Object.freeze([]);
  const candidates = [];
  const seen = new Set();
  for (const line of content.split(/\r?\n/)) {
    const raw = line.trim();
    if (!raw || raw.startsWith("#")) continue;
    let parsed;
    try { parsed = new URL(raw); }
    catch { continue; }
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password
        || (parsed.pathname !== "" && parsed.pathname !== "/") || parsed.search || parsed.hash) continue;
    const port = parsed.port || (parsed.protocol === "http:" ? 80 : 443);
    addCandidate(candidates, seen, publicHttpProxyUrl(parsed.hostname, port));
    if (candidates.length >= MAX_FEED_CANDIDATES_PER_PROVIDER) break;
  }
  return Object.freeze(candidates);
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;|&#34;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function htmlText(value) {
  return decodeHtml(String(value || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function htmlRows(html) {
  const rows = [];
  for (const match of String(html || "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...match[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => htmlText(cell[1]));
    if (cells.length) rows.push(cells);
  }
  return rows;
}

function parseIpv4Port(value) {
  const match = htmlText(value).match(/\b((?:\d{1,3}\.){3}\d{1,3})\s*:\s*(\d{1,5})\b/);
  return match ? { ip: match[1], port: match[2] } : null;
}

/** Parse FreeProxy.World's country/type-filtered page; this is a best-effort HTML feed, not a documented API. */
export function parseFreeProxyWorldFeed(html, countryCode) {
  const country = normalizedCountry(countryCode);
  if (!country || typeof html !== "string" || html.length > MAX_FEED_BYTES) return Object.freeze([]);
  const candidates = [];
  const seen = new Set();
  for (const cells of htmlRows(html)) {
    if (cells.length < 7 || !matchesCountryName(cells[2], country)
        || !/(?:^|\s)https(?:\s|$)/i.test(cells[5])
        || !["high", "elite"].includes(cells[6].trim().toLowerCase())) continue;
    const ip = htmlText(cells[0]).match(/^(?:\d{1,3}\.){3}\d{1,3}$/)?.[0];
    const port = htmlText(cells[1]).match(/\b\d{1,5}\b/)?.[0];
    addCandidate(candidates, seen, publicHttpProxyUrl(ip, port));
    if (candidates.length >= MAX_FEED_CANDIDATES_PER_PROVIDER) break;
  }
  return Object.freeze(candidates);
}

/** Parse Spys.one country-list rows, only retaining high-anonymity HTTPS/CONNECT proxies. */
export function parseSpysOneFeed(html, countryCode) {
  const country = normalizedCountry(countryCode);
  if (!country || typeof html !== "string" || html.length > MAX_FEED_BYTES) return Object.freeze([]);
  const candidates = [];
  const seen = new Set();
  for (const cells of htmlRows(html)) {
    if (cells.length < 4 || !/^https(?:\b|\s|\()/i.test(cells[1])
        || cells[2].trim().toUpperCase() !== "HIA") continue;
    const listedCountry = cells[3].trim().split(/\s+/)[0].toUpperCase();
    if (listedCountry !== country && !matchesCountryName(listedCountry, country)) continue;
    const endpoint = parseIpv4Port(cells[0]);
    if (endpoint) addCandidate(candidates, seen, publicHttpProxyUrl(endpoint.ip, endpoint.port));
    if (candidates.length >= MAX_FEED_CANDIDATES_PER_PROVIDER) break;
  }
  return Object.freeze(candidates);
}

function iproyalCountryCode(value) {
  const country = String(value || "").trim().toLowerCase();
  if (country === "de" || country === "germany") return "DE";
  if (country === "sg" || country === "singapore") return "SG";
  return "";
}

/**
 * Parse IPRoyal's public list HTML. It has no documented regional feed API;
 * this parser is best-effort and fails closed if the table shape changes.
 */
export function parseIproyalFeed(html, countryCode) {
  const country = normalizedCountry(countryCode);
  if (!country || typeof html !== "string" || html.length > MAX_FEED_BYTES) return Object.freeze([]);
  const candidates = [];
  const seen = new Set();
  const accept = (ip, port, protocol, rowCountry) => {
    if (iproyalCountryCode(rowCountry) !== country || String(protocol || "").trim().toLowerCase() !== "https") return;
    addCandidate(candidates, seen, publicHttpProxyUrl(ip, port));
  };

  for (const cells of htmlRows(html)) {
    if (cells.length < 4) continue;
    accept(cells[0], cells[1], cells[2], cells[3]);
    if (candidates.length >= MAX_FEED_CANDIDATES_PER_PROVIDER) break;
  }

  // Some server-rendered responses expose duplicate label text instead of
  // semantic table cells, e.g. "IP1.2.3.4 PORT8080 Protocolhttps CountryGermany CityBerlin".
  if (candidates.length < MAX_FEED_CANDIDATES_PER_PROVIDER) {
    const text = htmlText(html);
    const rowPattern = /\bIP\s*:?\s*((?:\d{1,3}\.){3}\d{1,3})\s*PORT\s*:?\s*(\d{1,5})\s*Protocol\s*:?\s*([a-z]+)\s*Country\s*:?\s*([^\s]+)\s*City/gi;
    for (const row of text.matchAll(rowPattern)) {
      accept(row[1], row[2], row[3], row[4]);
      if (candidates.length >= MAX_FEED_CANDIDATES_PER_PROVIDER) break;
    }
  }
  return Object.freeze(candidates);
}

function providerFeedUrl(provider, countryCode) {
  const country = normalizedCountry(countryCode);
  if (!country) return "";
  if (provider === "proxyscrape") {
    const url = new URL("https://api.proxyscrape.com/v4/free-proxy-list/get");
    for (const [key, value] of Object.entries({
      request: "displayproxies",
      proxy_format: "protocolipport",
      format: "json",
      protocol: "http",
      timeout: "8000",
      country: country.toLowerCase(),
      ssl: "yes",
      anonymity: "elite",
      limit: "100",
    })) url.searchParams.set(key, value);
    return url.href;
  }
  if (provider === "geonode") {
    const url = new URL("https://proxylist.geonode.com/api/proxy-list");
    for (const [key, value] of Object.entries({
      limit: "100",
      page: "1",
      sort_by: "lastChecked",
      sort_type: "desc",
      protocols: "https",
      country,
    })) url.searchParams.set(key, value);
    return url.href;
  }
  if (provider === "proxywing") {
    const url = new URL("https://proxywing.com/api/free-proxy-list");
    for (const [key, value] of Object.entries({
      format: "json",
      protocol: "https",
      country,
      anonymity: "elite",
      checked_within: "10",
      limit: "20",
      sort: "latency",
    })) url.searchParams.set(key, value);
    return url.href;
  }
  if (provider === "iplocate") {
    return `https://raw.githubusercontent.com/iplocate/free-proxy-list/main/countries/${country}/proxies.txt`;
  }
  if (provider === "freeproxyworld") {
    const url = new URL("https://www.freeproxy.world/");
    url.searchParams.set("country", country);
    url.searchParams.set("type", "https");
    url.searchParams.set("anonymity", "4");
    return url.href;
  }
  if (provider === "spysone") return `https://spys.one/free-proxy-list/${country}/`;
  if (provider === "iproyal") return "https://iproyal.com/free-proxy-list/";
  return "";
}

async function readBoundedResponse(response) {
  const length = Number(response?.headers?.get?.("content-length"));
  if (Number.isFinite(length) && length > MAX_FEED_BYTES) return "";
  const reader = response?.body?.getReader?.();
  if (reader) {
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        total += chunk.length;
        if (total > MAX_FEED_BYTES) {
          try { await reader.cancel(); } catch {}
          return "";
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, total).toString("utf8");
    } catch {
      try { await reader.cancel(); } catch {}
      return "";
    }
  }
  try {
    const text = await response.text();
    return Buffer.byteLength(text, "utf8") <= MAX_FEED_BYTES ? text : "";
  } catch { return ""; }
}

async function fetchProviderFeed(fetchImpl, provider, countryCode) {
  const url = providerFeedUrl(provider, countryCode);
  if (!url || typeof fetchImpl !== "function") return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
      headers: {
        accept: HTML_FEED_PROVIDERS.has(provider) ? "text/html" : provider === "iplocate" ? "text/plain" : "application/json",
        "user-agent": "Mozilla/5.0 (compatible; Nish-Auto-Pinger/1.0)",
      },
    });
    if (!response?.ok) return [];
    const text = await readBoundedResponse(response);
    if (!text) return [];
    if (provider === "iplocate") return parseIPLocateFeed(text, countryCode);
    if (provider === "freeproxyworld") return parseFreeProxyWorldFeed(text, countryCode);
    if (provider === "spysone") return parseSpysOneFeed(text, countryCode);
    if (provider === "iproyal") return parseIproyalFeed(text, countryCode);
    let payload;
    try { payload = JSON.parse(text); }
    catch { return []; }
    if (provider === "proxyscrape") return parseProxyScrapeFeed(payload, countryCode);
    if (provider === "geonode") return parseGeonodeFeed(payload, countryCode);
    if (provider === "proxywing") return parseProxyWingFeed(payload, countryCode);
    return [];
  } catch { return []; }
  finally { clearTimeout(timer); }
}

async function defaultProxyRegionProbe(proxyUrl, region, pingImpl = pingTarget) {
  const location = getAutoPingerProxyRegion(region);
  if (!location || typeof pingImpl !== "function") return false;
  try {
    const result = await pingImpl({
      targetUrl: CLOUDFLARE_TRACE_URL,
      monitorType: "keyword",
      keyword: `loc=${location.countryCode}`,
      method: "GET",
      serverRegion: region,
    }, {
      region,
      proxyUrls: [proxyUrl],
      timeoutMs: PROXY_REGION_PROBE_TIMEOUT_MS,
      proxySlowConnectMs: 2_000,
    });
    return result?.result === "keyword_match";
  } catch { return false; }
}

async function mapConcurrent(values, concurrency, operation) {
  const items = Array.from(values || []);
  const results = Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(items.length, Math.max(1, concurrency));
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      try { results[index] = await operation(items[index], index); }
      catch { results[index] = null; }
    }
  }));
  return results;
}

function interleave(lists, limit) {
  const result = [];
  const seen = new Set();
  for (let index = 0; result.length < limit; index++) {
    let added = false;
    for (const list of lists) {
      const candidate = list[index];
      if (!candidate || seen.has(candidate)) continue;
      seen.add(candidate);
      result.push(candidate);
      added = true;
      if (result.length >= limit) break;
    }
    if (!added && lists.every(list => index >= list.length)) break;
  }
  return result;
}

/**
 * Build short-lived DE/SG pools from no-key public feeds. Candidates are
 * restricted to public IP literals, country-filtered by each source, and
 * verified through HTTPS to Cloudflare's country trace before use. The public
 * source still cannot establish who operates a proxy or whether it is safe.
 */
export function createAutoPingerPublicProxyPool({
  env = process.env,
  fetchImpl = globalThis.fetch,
  pingImpl = pingTarget,
  validateProxy,
  onRefresh,
  clock = Date.now,
  cacheMs,
  enabled = isAutoPingerPublicProxyFeedsEnabled(env),
} = {}) {
  const configuredCacheMs = Number(cacheMs ?? env?.AUTO_PINGER_PUBLIC_PROXY_CACHE_MS);
  const ttlMs = Number.isSafeInteger(configuredCacheMs) && configuredCacheMs >= 15_000 && configuredCacheMs <= 900_000
    ? configuredCacheMs
    : 60_000;
  const cache = new Map();
  const noPublicProxies = Object.freeze([]);

  async function refresh(region) {
    const location = getAutoPingerProxyRegion(region);
    if (!enabled || !location) return noPublicProxies;
    const providerLists = await Promise.all(AUTO_PINGER_PUBLIC_PROXY_FEED_PROVIDERS.map(provider =>
      fetchProviderFeed(fetchImpl, provider, location.countryCode)));
    const candidates = interleave(providerLists, MAX_PUBLIC_PROXY_CANDIDATES_PER_REGION);
    const verifier = typeof validateProxy === "function"
      ? validateProxy
      : (url, targetRegion) => defaultProxyRegionProbe(url, targetRegion, pingImpl);
    const verified = await mapConcurrent(candidates, PUBLIC_PROXY_VALIDATION_CONCURRENCY, async url => await verifier(url, region) ? url : null);
    const countryVerifiedCandidates = Object.freeze(verified.filter(Boolean).slice(0, MAX_PUBLIC_PROXY_CANDIDATES_PER_REGION));
    try {
      onRefresh?.(Object.freeze({
        region,
        sourceCount: providerLists.filter(list => list.length > 0).length,
        listedCandidateCount: candidates.length,
        countryVerifiedCandidateCount: countryVerifiedCandidates.length,
      }));
    } catch { /* Diagnostics never affect candidate validation or use. */ }
    return countryVerifiedCandidates;
  }

  async function getProxyUrls(regionValue) {
    const region = normalizeAutoPingerRegion(regionValue);
    if (!enabled || !getAutoPingerProxyRegion(region)) return noPublicProxies;
    const now = Number(clock());
    const cached = cache.get(region);
    if (cached?.promise) return cached.promise;
    if (cached && cached.expiresAt > now) return cached.urls;
    const entry = { expiresAt: 0, urls: noPublicProxies, promise: null };
    const promise = refresh(region).then(urls => {
      const refreshedAt = Number(clock());
      entry.urls = urls;
      // Avoid hammering all feeds when they temporarily have no usable exits.
      entry.expiresAt = (Number.isFinite(refreshedAt) ? refreshedAt : Date.now()) + (urls.length ? ttlMs : Math.min(ttlMs, 15_000));
      entry.promise = null;
      return entry.urls;
    }).catch(() => {
      entry.urls = noPublicProxies;
      entry.expiresAt = (Number(clock()) || Date.now()) + Math.min(ttlMs, 15_000);
      entry.promise = null;
      return entry.urls;
    });
    entry.promise = promise;
    cache.set(region, entry);
    return promise;
  }

  return Object.freeze({
    getProxyUrls,
    clear(regionValue) {
      if (regionValue == null) cache.clear();
      else cache.delete(normalizeAutoPingerRegion(regionValue));
    },
  });
}
