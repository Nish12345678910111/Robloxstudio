import { lookup as dnsLookup } from "node:dns/promises";
import { spawn as spawnProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { domainToASCII } from "node:url";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";
import { getAutoPingerMetricsPath, isAutoPingerHealthPath } from "./health-paths.js";
import {
  createHttpProxyAgent,
  createRegionalProxyFailover,
  getOxylabsProxyUrl,
  parseAutoPingerProxyUrl,
  parseAutoPingerPublicProxyUrl,
} from "./regional-proxy.js";
import { normalizeAutoPingerRegion } from "./regions.js";

export const AUTO_PINGER_MAX_URL_LENGTH = 2_048;
export const AUTO_PINGER_MAX_KEYWORD_LENGTH = 200;
export const AUTO_PINGER_MAX_KEYWORD_BODY_BYTES = 64 * 1_024;
const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "metadata.azure.internal",
  "metadata.tencentyun.com",
  "instance-data.ec2.internal",
  "100.100.100.200",
]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".home.arpa"];
const SENSITIVE_QUERY_KEYS = new Set([
  "auth", "authorization", "apikey", "accesskey", "bearer", "clientsecret", "credential", "credentials",
  "key", "password", "passwd", "pwd", "secret", "signature", "sig", "token", "accesstoken", "refreshtoken",
]);
const SENSITIVE_QUERY_KEY_PATTERN = /(?:auth|token|secret|password|passwd|credential|api.?key|access.?key|signature)/;
const SAFE_PROXY_REGION_IDS = new Set(["eu", "asia"]);

export class AutoPingerTargetError extends Error {
  constructor(code = "AUTOPINGER_INVALID_TARGET") {
    const messages = {
      AUTOPINGER_INVALID_TARGET: "Enter a valid HTTP or HTTPS URL.",
      AUTOPINGER_TARGET_BLOCKED: "Only public network targets can be monitored.",
      AUTOPINGER_TARGET_CREDENTIALS: "URLs containing credentials are not supported.",
      AUTOPINGER_TARGET_SECRET_QUERY: "Remove credential-like query parameters before saving this URL.",
      AUTOPINGER_DNS_LOOKUP: "The target could not be verified as a public host.",
    };
    super(messages[code] || messages.AUTOPINGER_INVALID_TARGET);
    this.name = "AutoPingerTargetError";
    this.code = code;
  }
}

function hostWithoutBrackets(value) {
  return String(value || "").trim().replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
}

function targetError(code) { return new AutoPingerTargetError(code); }

function safeProxyRegionIds(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(normalizeAutoPingerRegion).filter(region => SAFE_PROXY_REGION_IDS.has(region)))];
}

export function isPublicAddress(value) {
  try {
    const address = ipaddr.process(String(value || "").trim());
    // ipaddr.js classifies RFC1918, loopback, link-local, CGNAT, multicast,
    // documentation, unspecified, and reserved ranges separately from unicast.
    return address.range() === "unicast";
  } catch { return false; }
}

export function parsePublicHttpUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > AUTO_PINGER_MAX_URL_LENGTH) throw targetError("AUTOPINGER_INVALID_TARGET");
  let url;
  try { url = new URL(raw); }
  catch { throw targetError("AUTOPINGER_INVALID_TARGET"); }
  if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.port === "0") {
    throw targetError("AUTOPINGER_INVALID_TARGET");
  }
  if (url.username || url.password) throw targetError("AUTOPINGER_TARGET_CREDENTIALS");
  const hostname = hostWithoutBrackets(url.hostname);
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname) || BLOCKED_SUFFIXES.some(suffix => hostname.endsWith(suffix))) {
    throw targetError("AUTOPINGER_TARGET_BLOCKED");
  }
  if (ipaddr.isValid(hostname) && !isPublicAddress(hostname)) throw targetError("AUTOPINGER_TARGET_BLOCKED");
  for (const key of url.searchParams.keys()) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (SENSITIVE_QUERY_KEYS.has(normalized) || SENSITIVE_QUERY_KEY_PATTERN.test(normalized)) throw targetError("AUTOPINGER_TARGET_SECRET_QUERY");
  }
  // URL fragments are not part of an HTTP request. Do not persist unneeded data.
  url.hash = "";
  if (url.href.length > AUTO_PINGER_MAX_URL_LENGTH) throw targetError("AUTOPINGER_INVALID_TARGET");
  return url;
}

async function defaultLookupAll(hostname) {
  return dnsLookup(hostname, { all: true, verbatim: true });
}

/** Resolve every address and fail closed if any answer is local, private, or special-use. */
export async function resolvePublicHost(hostname, { lookupAll = defaultLookupAll } = {}) {
  const host = hostWithoutBrackets(hostname);
  if (!host || BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some(suffix => host.endsWith(suffix))) {
    throw targetError("AUTOPINGER_TARGET_BLOCKED");
  }
  if (ipaddr.isValid(host)) {
    if (!isPublicAddress(host)) throw targetError("AUTOPINGER_TARGET_BLOCKED");
    const address = ipaddr.process(host);
    return [{ address: address.toString(), family: address.kind() === "ipv4" ? 4 : 6 }];
  }

  let addresses;
  try { addresses = await lookupAll(host); }
  catch { throw targetError("AUTOPINGER_DNS_LOOKUP"); }
  if (!Array.isArray(addresses) || addresses.length < 1) throw targetError("AUTOPINGER_DNS_LOOKUP");
  const normalized = [];
  for (const entry of addresses) {
    const address = String(entry?.address || "").trim();
    if (!address || !isPublicAddress(address)) throw targetError("AUTOPINGER_TARGET_BLOCKED");
    const parsed = ipaddr.process(address);
    normalized.push({ address: parsed.toString(), family: parsed.kind() === "ipv4" ? 4 : 6 });
  }
  return normalized;
}

export async function validateTargetUrl(value, options = {}) {
  const url = parsePublicHttpUrl(value);
  await resolvePublicHost(url.hostname, options);
  return url.href;
}

/** Accept only a bare public hostname or IP address for an ICMP echo monitor. */
export function parsePublicIcmpHost(value) {
  const invalid = () => targetError("AUTOPINGER_INVALID_ICMP_TARGET");
  const raw = String(value || "").trim();
  if (!raw || raw.length > 253 || /\s|[/?#@%]/u.test(raw) || /[\u0000-\u001f\u007f]/u.test(raw) || raw.includes(String.fromCharCode(92)) || raw.includes("://")) {
    throw invalid();
  }
  let host = raw;
  if (raw.startsWith("[") && raw.endsWith("]")) host = raw.slice(1, -1);
  else if (raw.includes("[") || raw.includes("]")) throw invalid();

  if (ipaddr.isValid(host)) {
    if (!isPublicAddress(host)) throw targetError("AUTOPINGER_TARGET_BLOCKED");
    return ipaddr.process(host).toString();
  }
  if (host.includes(":") || /[^\p{L}\p{N}.-]/u.test(host)) throw invalid();
  const ascii = domainToASCII(host).toLowerCase().replace(/\.$/, "");
  if (!ascii || ascii.length > 253 || ascii.split(".").some(label => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-"))) {
    throw invalid();
  }
  const normalized = hostWithoutBrackets(ascii);
  if (BLOCKED_HOSTNAMES.has(normalized) || BLOCKED_SUFFIXES.some(suffix => normalized.endsWith(suffix))) {
    throw targetError("AUTOPINGER_TARGET_BLOCKED");
  }
  return normalized;
}

export async function validateIcmpTarget(value, options = {}) {
  const host = parsePublicIcmpHost(value);
  await resolvePublicHost(host, options);
  return host;
}

/** A socket lookup that revalidates DNS at connect time, preventing DNS rebinding to private ranges. */
export function createPublicLookup(lookupAll = defaultLookupAll) {
  return function publicLookup(hostname, options, callback) {
    const settings = typeof options === "function" ? {} : (options || {});
    const done = typeof options === "function" ? options : callback;
    if (typeof done !== "function") return;
    resolvePublicHost(hostname, { lookupAll }).then(addresses => {
      const familyAddresses = settings.family ? addresses.filter(item => item.family === settings.family) : addresses;
      if (!familyAddresses.length) {
        const error = Object.assign(new Error("No safe address is available."), { code: "EAI_ADDRFAMILY" });
        done(error);
        return;
      }
      if (settings.all) done(null, familyAddresses);
      else done(null, familyAddresses[0].address, familyAddresses[0].family);
    }).catch(error => {
      const code = error?.code === "AUTOPINGER_TARGET_BLOCKED" ? "EACCES" : "ENOTFOUND";
      done(Object.assign(new Error("Target address could not be verified."), { code }));
    });
  };
}

function classifyRequestError(error, aborted) {
  if (aborted || error?.name === "AbortError" || error?.code === "ABORT_ERR") return "timeout";
  if (error?.code === "AUTOPINGER_TARGET_BLOCKED" || error?.code === "EACCES") return "blocked_target";
  const code = String(error?.code || "").toUpperCase();
  if (["ENOTFOUND", "EAI_AGAIN", "EAI_FAIL", "EAI_NODATA"].includes(code)) return "dns_error";
  if (/TLS|CERT|SSL/.test(code)) return "tls_error";
  if (["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "EPIPE"].includes(code)) return "connect_error";
  return "request_error";
}

function defaultRequest(url, options, onResponse) {
  const transport = url.protocol === "https:" ? https : http;
  return transport.request(url, options, onResponse);
}

function isProxyGatewayFailure(statusCode, headers = {}) {
  if (statusCode === 407) return true;
  if (![403, 502, 503, 504].includes(statusCode)) return false;
  const names = new Set(Object.keys(headers || {}).map(name => String(name).toLowerCase()));
  return ["proxy-status", "proxy-authenticate", "x-proxy-error", "x-squid-error"].some(name => names.has(name));
}

function elapsedSince(start, clock) {
  return Math.min(300_000, Math.max(0, Math.round(Number(clock()) - start)));
}

function awaitWithAbort(value, signal) {
  if (!signal) return Promise.resolve(value);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (done, result) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      done(result);
    };
    const onAbort = () => finish(reject, Object.assign(new Error("Operation timed out."), { name: "AbortError", code: "ABORT_ERR" }));
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    Promise.resolve(value).then(result => finish(resolve, result), error => finish(reject, error));
  });
}

function safeIcmpResult(result, clock, latencyMs = null) {
  const now = Number(clock());
  return {
    result,
    statusCode: null,
    latencyMs: Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.min(300_000, Math.round(latencyMs)) : null,
    checkedAt: new Date(Number.isFinite(now) ? now : Date.now()).toISOString(),
  };
}

/**
 * One native ICMP echo check. DNS is resolved and every address is checked
 * before a numeric public address is passed to ping, so the child never resolves
 * an attacker-controlled hostname itself. No shell is involved.
 */
export async function pingIcmpTarget(monitor, {
  timeoutMs = 8_000,
  clock = Date.now,
  lookupAll = defaultLookupAll,
  spawnImpl = spawnProcess,
  platform = process.platform,
  signal,
} = {}) {
  let host;
  let addresses;
  try {
    host = parsePublicIcmpHost(monitor?.targetUrl ?? monitor?.target);
    addresses = await resolvePublicHost(host, { lookupAll });
  } catch (error) {
    const result = error?.code === "AUTOPINGER_TARGET_BLOCKED" ? "blocked_target"
      : error?.code === "AUTOPINGER_DNS_LOOKUP" ? "dns_error" : "request_error";
    return safeIcmpResult(result, clock);
  }
  if (signal?.aborted) return safeIcmpResult("icmp_error", clock);
  const address = addresses.find(item => item.family === 4)?.address || addresses[0]?.address;
  if (!address) return safeIcmpResult("dns_error", clock);
  const boundedTimeout = Math.min(30_000, Math.max(250, Math.floor(Number(timeoutMs) || 8_000)));
  const args = platform === "win32"
    ? ["-n", "1", "-w", String(boundedTimeout), address]
    : platform === "darwin"
      ? ["-n", "-c", "1", "-W", String(boundedTimeout), address]
      : ["-n", "-c", "1", "-W", String(Math.max(1, Math.ceil(boundedTimeout / 1_000))), address];

  return new Promise(resolve => {
    let child;
    let settled = false;
    let timedOut = false;
    let output = "";
    const finish = (result, latencyMs = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(safeIcmpResult(result, clock, latencyMs));
    };
    const stop = () => {
      try { child?.kill?.("SIGKILL"); } catch { finish(timedOut ? "icmp_timeout" : "icmp_error"); }
    };
    const onAbort = () => { if (!timedOut) stop(); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, boundedTimeout);
    if (signal?.aborted) { clearTimeout(timer); finish("icmp_error"); return; }
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      child = spawnImpl("ping", args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      finish(error?.code === "ENOENT" ? "icmp_unavailable" : "icmp_error");
      return;
    }
    const capture = chunk => {
      if (output.length >= 8_192) return;
      output += Buffer.from(chunk).toString("utf8").slice(0, 8_192 - output.length);
    };
    child.stdout?.on?.("data", capture);
    child.stderr?.on?.("data", capture);
    child.once?.("error", error => finish(error?.code === "ENOENT" ? "icmp_unavailable" : "icmp_error"));
    child.once?.("close", code => {
      if (settled) return;
      if (timedOut) { finish("icmp_timeout"); return; }
      if (code === 0) {
        const match = output.match(/time[=<] *([0-9]+(?:[.][0-9]+)?) *ms/i);
        finish("icmp_response", match ? Number(match[1]) : null);
      } else if (code === 1) finish("icmp_timeout");
      else finish("icmp_error");
    });
  });
}

function notifyProxyEvent(callback, event, fields = {}) {
  if (typeof callback !== "function") return;
  try { callback(Object.freeze({ event, ...fields })); }
  catch { /* Optional connection diagnostics must never affect monitor results. */ }
}

/** One bounded HTTP(S) request. Redirects are intentionally not followed. */
async function pingTargetViaProxy(monitor, {
  timeoutMs = 8_000,
  proxySlowConnectMs = 5_000,
  clock = Date.now,
  lookupAll = defaultLookupAll,
  requestImpl = defaultRequest,
  proxyAgentFactory = createHttpProxyAgent,
  oxylabsProxyUrl = "",
  proxyUrl,
  region: regionValue,
  spawnImpl = spawnProcess,
  platform = process.platform,
  signal,
  onProxyEvent,
} = {}) {
  const monitorType = String(monitor?.monitorType ?? monitor?.type ?? "http").trim().toLowerCase();
  const region = normalizeAutoPingerRegion(regionValue ?? monitor?.serverRegion ?? "us") || "";
  if (monitorType === "icmp") {
    if (region !== "us") return safeRequestResult("proxy_unsupported", clock);
    return pingIcmpTarget(monitor, { timeoutMs, clock, lookupAll, spawnImpl, platform, signal });
  }

  const keyword = monitorType === "keyword" && typeof monitor?.keyword === "string" ? monitor.keyword.trim() : "";
  const startedAt = Number(clock());
  const checkedAtNow = () => {
    const value = Number(clock());
    return new Date(Number.isFinite(value) ? value : Date.now()).toISOString();
  };
  let url;
  try {
    // Direct-US checks revalidate DNS at connect time below. Proxied checks
    // resolve and pin every target to a public address before sending it to the
    // provider, preventing the remote proxy from resolving a rebinding hostname.
    url = parsePublicHttpUrl(monitor?.targetUrl);
  } catch (error) {
    const result = error?.code === "AUTOPINGER_TARGET_BLOCKED"
      ? "blocked_target"
      : error?.code === "AUTOPINGER_DNS_LOOKUP" ? "dns_error" : "request_error";
    return { result, statusCode: null, latencyMs: elapsedSince(startedAt, clock), checkedAt: checkedAtNow() };
  }

  const method = String(monitor?.method || "GET").toUpperCase();
  const keywordValid = keyword.length > 0 && keyword.length <= AUTO_PINGER_MAX_KEYWORD_LENGTH && ![...keyword].some(char => { const code = char.charCodeAt(0); return code < 32 || code === 127; });
  if (!(["http", "keyword"].includes(monitorType)) || !["GET", "HEAD"].includes(method)
      || (monitorType === "keyword" && (method !== "GET" || !keywordValid))) {
    return { result: "request_error", statusCode: null, latencyMs: elapsedSince(startedAt, clock), checkedAt: checkedAtNow() };
  }

  const isRegionalProxy = region !== "us";
  const regionalProxyUrl = !isRegionalProxy ? "" : proxyUrl !== undefined
    ? parseAutoPingerProxyUrl(proxyUrl) || parseAutoPingerPublicProxyUrl(proxyUrl)
    : getOxylabsProxyUrl(oxylabsProxyUrl, region);
  if (isRegionalProxy && !regionalProxyUrl) return safeRequestResult("proxy_unavailable", clock);
  const proxyType = isRegionalProxy
    ? parseAutoPingerPublicProxyUrl(regionalProxyUrl) ? "public_feed" : "configured_gateway"
    : "direct";
  const reportProxyEvent = (event, fields = {}) => notifyProxyEvent(onProxyEvent, event, {
    region,
    proxyType,
    ...fields,
  });
  if (isRegionalProxy && parseAutoPingerPublicProxyUrl(regionalProxyUrl) && url.protocol !== "https:") {
    reportProxyEvent("proxy-attempt-skipped", { reason: "public_proxy_requires_https" });
    return safeRequestResult("proxy_unavailable", clock);
  }

  const controller = new AbortController();
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const boundedTimeout = Math.min(30_000, Math.max(250, Math.floor(Number(timeoutMs) || 8_000)));
  const boundedProxySlowConnectMs = Math.min(30_000, Math.max(250, Math.floor(Number(proxySlowConnectMs) || 5_000)));
  const timer = setTimeout(() => controller.abort(), boundedTimeout);
  let proxyAgent = null;

  try {
    if (requestSignal.aborted) return safeRequestResult("timeout", clock, elapsedSince(startedAt, clock));

    let requestUrl = url;
    if (isRegionalProxy) {
      let addresses;
      try { addresses = await awaitWithAbort(resolvePublicHost(url.hostname, { lookupAll }), requestSignal); }
      catch (error) {
        if (requestSignal.aborted || error?.name === "AbortError" || error?.code === "ABORT_ERR") {
          return safeRequestResult("timeout", clock, elapsedSince(startedAt, clock));
        }
        const result = error?.code === "AUTOPINGER_TARGET_BLOCKED"
          ? "blocked_target"
          : error?.code === "AUTOPINGER_DNS_LOOKUP" ? "dns_error" : "request_error";
        return safeRequestResult(result, clock, elapsedSince(startedAt, clock));
      }
      if (requestSignal.aborted) return safeRequestResult("timeout", clock, elapsedSince(startedAt, clock));
      const targetAddress = addresses.find(item => item.family === 4) || addresses[0];
      if (!targetAddress) return safeRequestResult("dns_error", clock, elapsedSince(startedAt, clock));

      requestUrl = new URL(url.href);
      const parsedAddress = ipaddr.process(targetAddress.address);
      const pinnedHostname = parsedAddress.kind() === "ipv6" ? `[${parsedAddress.toString()}]` : parsedAddress.toString();
      requestUrl.host = `${pinnedHostname}${url.port ? `:${url.port}` : ""}`;
      try { proxyAgent = proxyAgentFactory(regionalProxyUrl, url.protocol); }
      catch { return safeRequestResult("proxy_unavailable", clock, elapsedSince(startedAt, clock)); }
      if (!proxyAgent || typeof proxyAgent !== "object") return safeRequestResult("proxy_unavailable", clock, elapsedSince(startedAt, clock));
    }

    const headers = {
      "user-agent": "Nish-Auto-Pinger/1.0",
      accept: "*/*",
      "accept-encoding": "identity",
      "cache-control": "no-cache",
      ...(isRegionalProxy ? { host: url.host } : {}),
    };
    const options = {
      method,
      signal: requestSignal,
      lookup: createPublicLookup(lookupAll),
      agent: proxyAgent || false,
      maxHeaderSize: 16_384,
      headers,
      ...(isRegionalProxy && url.protocol === "http:" ? { path: requestUrl.href } : {}),
      ...(isRegionalProxy && url.protocol === "https:" && !ipaddr.isValid(url.hostname)
        ? { servername: url.hostname }
        : {}),
    };

    return await new Promise(resolve => {
      let settled = false;
      let request;
      let proxyConnectTimer = null;
      let proxyConnectionReady = false;
      let proxyConnectionEventSent = false;
      let proxyGatewayDenied = false;
      const markProxyConnectionReady = () => {
        if (settled || proxyConnectionReady) return;
        proxyConnectionReady = true;
        if (proxyConnectTimer) clearTimeout(proxyConnectTimer);
        proxyConnectTimer = null;
        if (isRegionalProxy && !proxyGatewayDenied && !proxyConnectionEventSent) {
          proxyConnectionEventSent = true;
          reportProxyEvent("proxy-connect-ready");
        }
      };
      const onProxyConnect = connection => {
        const connectStatus = Number(connection?.statusCode);
        if (Number.isInteger(connectStatus) && connectStatus !== 200) {
          proxyGatewayDenied = true;
          proxyConnectionEventSent = true;
          reportProxyEvent("proxy-connect-rejected", { statusCode: connectStatus });
          return;
        }
        const socket = connection?.socket;
        // HttpProxyAgent emits proxyConnect after TCP connects. For an HTTPS
        // proxy carrying an HTTP target, also wait for TLS to the gateway.
        if (url.protocol === "http:" && socket?.encrypted && socket.secureConnecting
            && typeof socket.once === "function") {
          const onSecureConnect = () => markProxyConnectionReady();
          socket.once("secureConnect", onSecureConnect);
          if (!socket.secureConnecting) onSecureConnect();
          return;
        }
        // HttpsProxyAgent emits this after the proxy TLS session and CONNECT
        // tunnel are ready; target response time is deliberately excluded.
        markProxyConnectionReady();
      };
      const finish = (result, statusCode = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (proxyConnectTimer) clearTimeout(proxyConnectTimer);
        proxyConnectTimer = null;
        requestSignal.removeEventListener("abort", onAbort);
        resolve({
          result,
          statusCode: Number.isInteger(statusCode) && statusCode >= 100 && statusCode <= 599 ? statusCode : null,
          latencyMs: elapsedSince(startedAt, clock),
          checkedAt: checkedAtNow(),
        });
      };
      const proxyResult = result => isRegionalProxy && !["timeout", "blocked_target", "http_error"].includes(result)
        ? "proxy_error"
        : result;
      const onAbort = () => {
        try { request?.destroy?.(Object.assign(new Error("Request timed out."), { code: "ABORT_ERR" })); }
        catch { finish("timeout"); }
      };
      requestSignal.addEventListener("abort", onAbort, { once: true });
      if (requestSignal.aborted) { finish("timeout"); return; }

      try {
        request = requestImpl(requestUrl, options, response => {
          const statusCode = Number(response?.statusCode);
          if (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599) {
            finish(proxyResult("request_error"));
            try { response?.destroy?.(); } catch {}
            return;
          }
          if (isRegionalProxy && (proxyGatewayDenied || isProxyGatewayFailure(statusCode, response?.headers))) {
            if (!proxyConnectionEventSent) {
              proxyConnectionEventSent = true;
              reportProxyEvent("proxy-connect-rejected", { statusCode });
            }
            finish("proxy_error");
            try { response?.destroy?.(); } catch {}
            return;
          }
          markProxyConnectionReady();
          if (statusCode >= 400) {
            finish("http_error", statusCode);
            try { response?.destroy?.(); } catch {}
            return;
          }
          if (monitorType !== "keyword") {
            // Status and headers are enough for a standard uptime check.
            finish("http_response", statusCode);
            try { response?.destroy?.(); } catch {}
            return;
          }
          const encoding = String(response?.headers?.["content-encoding"] || "identity").toLowerCase();
          if (encoding && encoding !== "identity") {
            finish("keyword_unverified", statusCode);
            try { response?.destroy?.(); } catch {}
            return;
          }
          const decoder = new StringDecoder("utf8");
          const expected = keyword.toLowerCase();
          let body = "";
          let bytes = 0;
          response?.on?.("data", chunk => {
            if (settled) return;
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            const slice = buffer.subarray(0, Math.max(0, AUTO_PINGER_MAX_KEYWORD_BODY_BYTES - bytes));
            bytes += slice.length;
            body += decoder.write(slice);
            if (body.toLowerCase().includes(expected)) {
              finish("keyword_match", statusCode);
              try { response?.destroy?.(); } catch {}
              return;
            }
            if (slice.length < buffer.length) {
              finish("keyword_unverified", statusCode);
              try { response?.destroy?.(); } catch {}
            }
          });
          response?.on?.("error", error => {
            if (settled) return;
            const errorClass = classifyRequestError(error, requestSignal.aborted);
            if (isRegionalProxy) reportProxyEvent("proxy-request-failed", { errorClass });
            finish(proxyResult(errorClass), statusCode);
          });
          response?.on?.("end", () => {
            if (settled) return;
            body += decoder.end();
            finish(body.toLowerCase().includes(expected) ? "keyword_match" : "keyword_missing", statusCode);
          });
        });
      } catch {
        finish(isRegionalProxy ? "proxy_error" : "request_error");
        return;
      }
      request?.on?.("proxyConnect", onProxyConnect);
      request?.on?.("error", error => {
        const errorClass = classifyRequestError(error, requestSignal.aborted);
        if (isRegionalProxy) {
          reportProxyEvent(proxyConnectionReady ? "proxy-request-failed" : "proxy-connect-failed", { errorClass });
        }
        finish(proxyResult(errorClass));
      });
      if (isRegionalProxy && !proxyConnectionReady && !settled) {
        proxyConnectTimer = setTimeout(() => {
          if (settled || proxyConnectionReady) return;
          reportProxyEvent("proxy-connect-failed", { errorClass: "slow_connect_timeout" });
          finish("proxy_error");
          try {
            request?.destroy?.(Object.assign(new Error("Proxy connection setup was too slow."), { code: "AUTOPINGER_PROXY_SLOW_CONNECT" }));
          } catch {}
        }, boundedProxySlowConnectMs);
      }
      if (isRegionalProxy) reportProxyEvent("proxy-connect-started");
      try { request?.end?.(); }
      catch {
        if (isRegionalProxy) reportProxyEvent("proxy-connect-failed", { errorClass: "request_error" });
        finish(isRegionalProxy ? "proxy_error" : "request_error");
      }
    });
  } finally {
    clearTimeout(timer);
    try { proxyAgent?.destroy?.(); } catch {}
  }
}

const defaultRegionalProxyFailover = createRegionalProxyFailover();
const REGIONAL_PROXY_RETRY_RESULTS = new Set(["proxy_unavailable", "proxy_error", "timeout"]);

/** Route regional checks through configured endpoints, retrying only proxy/timeout failures. */
export async function pingTarget(monitor, options = {}) {
  const region = normalizeAutoPingerRegion(options.region ?? monitor?.serverRegion ?? "us") || "";
  const monitorType = String(monitor?.monitorType ?? monitor?.type ?? "http").trim().toLowerCase();
  if (monitorType === "icmp" && region !== "us") {
    notifyProxyEvent(options.onProxyEvent, "proxy-attempt-skipped", { region, reason: "icmp_unsupported" });
    return pingTargetViaProxy(monitor, options);
  }
  if (region === "us" || monitorType === "icmp" || !Array.isArray(options.proxyUrls)) {
    return pingTargetViaProxy(monitor, options);
  }

  const isHttpsTarget = String(monitor?.targetUrl || "").trim().toLowerCase().startsWith("https://");
  const reportProxyEvent = (event, fields = {}) => notifyProxyEvent(options.onProxyEvent, event, { region, ...fields });
  const configured = [...new Set(options.proxyUrls.map(value =>
    parseAutoPingerProxyUrl(value) || (isHttpsTarget ? parseAutoPingerPublicProxyUrl(value) : "")
  ).filter(Boolean))];
  if (!configured.length) {
    reportProxyEvent("proxy-attempt-skipped", { reason: "no_valid_endpoint" });
    return pingTargetViaProxy(monitor, { ...options, proxyUrl: "", oxylabsProxyUrl: "" });
  }
  const failover = options.proxyFailover && typeof options.proxyFailover.order === "function"
    && typeof options.proxyFailover.report === "function"
    ? options.proxyFailover
    : defaultRegionalProxyFailover;
  const ordered = failover.order(region, configured);
  if (!ordered.length) {
    reportProxyEvent("proxy-attempt-skipped", { reason: "no_ordered_endpoint" });
    return pingTargetViaProxy(monitor, { ...options, proxyUrl: "", oxylabsProxyUrl: "" });
  }

  const configuredTimeout = Math.min(30_000, Math.max(250, Math.floor(Number(options.timeoutMs) || 8_000)));
  const maxAttempts = Math.min(3, ordered.length, Math.max(1, Math.floor(configuredTimeout / 250)));
  const attemptTimeoutMs = Math.max(250, Math.floor(configuredTimeout / maxAttempts));
  const clock = typeof options.clock === "function" ? options.clock : Date.now;
  const startedAt = Number(clock());
  let lastResult = null;
  let attempts = 0;
  for (const proxyUrl of ordered.slice(0, maxAttempts)) {
    attempts++;
    const proxyType = parseAutoPingerPublicProxyUrl(proxyUrl) ? "public_feed" : "configured_gateway";
    const reportAttemptEvent = (event, fields = {}) => reportProxyEvent(event, {
      proxyType,
      attempt: attempts,
      attemptLimit: maxAttempts,
      ...fields,
    });
    let connectionStarted = false;
    let connectionReady = false;
    const result = await pingTargetViaProxy(monitor, {
      ...options,
      timeoutMs: attemptTimeoutMs,
      proxyUrl,
      proxyUrls: undefined,
      oxylabsProxyUrl: "",
      onProxyEvent: details => {
        if (!details || typeof details.event !== "string") return;
        if (details.event === "proxy-connect-started") connectionStarted = true;
        if (details.event === "proxy-connect-ready") connectionReady = true;
        const { event, region: _region, proxyType: _proxyType, ...fields } = details;
        reportAttemptEvent(event, fields);
      },
    });
    reportAttemptEvent("proxy-attempt-finished", {
      connectionStarted,
      connectionReady,
      result: String(result?.result || "unknown").slice(0, 40),
      statusCode: Number.isInteger(result?.statusCode) ? result.statusCode : null,
      latencyMs: Number.isFinite(result?.latencyMs) ? Math.max(0, Math.min(300_000, Math.round(result.latencyMs))) : null,
    });
    const proxyFailed = REGIONAL_PROXY_RETRY_RESULTS.has(result?.result);
    failover.report(region, proxyUrl, !proxyFailed, configured);
    if (!proxyFailed || options.signal?.aborted) {
      return attempts > 1 ? { ...result, latencyMs: elapsedSince(startedAt, clock), proxyAttempts: attempts } : result;
    }
    lastResult = result;
  }
  return lastResult
    ? { ...lastResult, latencyMs: elapsedSince(startedAt, clock), proxyAttempts: attempts }
    : pingTargetViaProxy(monitor, { ...options, proxyUrl: "", oxylabsProxyUrl: "" });
}

function safeRequestResult(result, clock = Date.now, latencyMs = null) {
  const now = Number(clock());
  return {
    result,
    statusCode: null,
    latencyMs: Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.min(300_000, Math.round(latencyMs)) : null,
    checkedAt: new Date(Number.isFinite(now) ? now : Date.now()).toISOString(),
  };
}

const HEALTH_RESPONSE_SHAPE_FIELDS = Object.freeze(["ok", "service", "region", "proxyRegions", "publicProxyFeedsEnabled", "error"]);

function healthResponseBodyShape(body) {
  if (!body) return { type: "empty" };
  let payload;
  try { payload = JSON.parse(body); }
  catch { return { type: "invalid_json" }; }
  if (payload === null) return { type: "null" };
  if (Array.isArray(payload)) return { type: "array" };
  if (typeof payload !== "object") return { type: typeof payload };

  const fields = {};
  for (const key of HEALTH_RESPONSE_SHAPE_FIELDS) {
    if (!Object.hasOwn(payload, key)) continue;
    const value = payload[key];
    fields[key] = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  }
  const fieldCount = Object.keys(payload).length;
  return {
    type: "object",
    fields,
    fieldCount,
    unknownFieldCount: Math.max(0, fieldCount - Object.keys(fields).length),
  };
}

function safeHealthContentType(headers) {
  const value = String(headers?.["content-type"] || "").toLowerCase().split(";", 1)[0].trim();
  return value === "application/json" ? "application/json" : value ? "other" : "missing";
}

/**
 * A bounded authenticated Vercel-to-worker probe. Only HTTPS health URLs are
 * accepted, DNS is revalidated at socket connect time, redirects are not followed,
 * and the tiny response must identify the expected region before latency is reported.
 */
export async function probeAutoPingerHealth(value, expectedRegion, {
  authKey = "",
  timeoutMs = 1_800,
  clock = Date.now,
  lookupAll = defaultLookupAll,
  requestImpl = defaultRequest,
  signal,
  onDiagnostic,
} = {}) {
  const startedAt = Number(clock());
  const checkedAtNow = () => {
    const valueNow = Number(clock());
    return new Date(Number.isFinite(valueNow) ? valueNow : Date.now()).toISOString();
  };
  const reportDiagnostic = diagnostic => {
    if (typeof onDiagnostic !== "function") return;
    try {
      onDiagnostic(Object.freeze({
        httpStatus: Number.isInteger(diagnostic.httpStatus) && diagnostic.httpStatus >= 100 && diagnostic.httpStatus <= 599
          ? diagnostic.httpStatus
          : null,
        contentType: ["application/json", "other", "missing"].includes(diagnostic.contentType) ? diagnostic.contentType : "missing",
        bodyBytes: Number.isInteger(diagnostic.bodyBytes) && diagnostic.bodyBytes >= 0 ? Math.min(diagnostic.bodyBytes, 513) : 0,
        bodyShape: Object.freeze({ ...(diagnostic.bodyShape || { type: "no_response" }) }),
        identity: Object.freeze({
          okIsTrue: diagnostic.identity?.okIsTrue === true,
          serviceMatches: diagnostic.identity?.serviceMatches === true,
          regionMatches: diagnostic.identity?.regionMatches === true,
        }),
        accepted: diagnostic.accepted === true,
        failure: diagnostic.accepted === true ? null : String(diagnostic.failure || "request_error"),
      }));
    } catch { /* Diagnostics must never affect the authenticated health probe. */ }
  };
  const unavailable = failure => {
    reportDiagnostic({
      httpStatus: null,
      contentType: "missing",
      bodyBytes: 0,
      bodyShape: { type: "no_response" },
      identity: null,
      accepted: false,
      failure,
    });
    return { status: "unavailable", latencyMs: null, checkedAt: checkedAtNow(), proxyRegions: [], publicProxyFeedsEnabled: false };
  };
  if (typeof authKey !== "string" || authKey.length < 32 || authKey.length > 512
      || !/^[A-Za-z0-9._~+/-]+={0,2}$/.test(authKey)) return unavailable("invalid_auth_key");
  let url;
  try {
    url = parsePublicHttpUrl(value);
    if (url.protocol !== "https:" || !isAutoPingerHealthPath(url.pathname, expectedRegion) || url.search || url.hash || url.port) {
      return unavailable("invalid_health_url");
    }
  } catch {
    return unavailable("invalid_health_url");
  }
  if (typeof expectedRegion !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(expectedRegion)) {
    return unavailable("invalid_region");
  }
  if (signal?.aborted) return unavailable("request_aborted");

  const controller = new AbortController();
  const boundedTimeout = Math.min(5_000, Math.max(250, Math.floor(Number(timeoutMs) || 1_800)));
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), boundedTimeout);

  try {
    return await new Promise(resolve => {
      let settled = false;
      let request;
      let proxyRegions = [];
      let publicProxyFeedsEnabled = false;
      let diagnostic = {
        httpStatus: null,
        contentType: "missing",
        bodyBytes: 0,
        bodyShape: { type: "no_response" },
        identity: null,
      };
      const finish = (healthy, failure = "request_error") => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        requestSignal.removeEventListener("abort", onAbort);
        reportDiagnostic({ ...diagnostic, accepted: healthy, failure: healthy ? null : failure });
        resolve({
          status: healthy ? "healthy" : "unavailable",
          latencyMs: healthy ? elapsedSince(startedAt, clock) : null,
          checkedAt: checkedAtNow(),
          proxyRegions: healthy ? proxyRegions : [],
          publicProxyFeedsEnabled: healthy && publicProxyFeedsEnabled,
        });
      };
      const onAbort = () => {
        try { request?.destroy?.(Object.assign(new Error("Health probe aborted."), { code: "ABORT_ERR" })); }
        catch { /* finish below even if the transport cannot be destroyed */ }
        finish(false, "timeout");
      };
      requestSignal.addEventListener("abort", onAbort, { once: true });
      if (requestSignal.aborted) { finish(false, "request_aborted"); return; }

      try {
        request = requestImpl(url, {
          method: "GET",
          signal: requestSignal,
          lookup: createPublicLookup(lookupAll),
          agent: false,
          maxHeaderSize: 4_096,
          headers: {
            "user-agent": "Nish-Auto-Pinger-Health/1.0",
            accept: "application/json",
            authorization: `Bearer ${authKey}`,
            "cache-control": "no-cache",
          },
        }, response => {
          const rawStatus = Number(response?.statusCode);
          const contentType = safeHealthContentType(response?.headers);
          diagnostic = {
            httpStatus: Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : null,
            contentType,
            bodyBytes: 0,
            bodyShape: { type: "empty" },
            identity: null,
          };
          let body = "";
          let bytes = 0;
          response?.on?.("data", chunk => {
            if (settled) return;
            const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            bytes += data.length;
            diagnostic.bodyBytes = Math.min(bytes, 513);
            if (bytes > 512) {
              diagnostic.bodyShape = { type: "truncated" };
              finish(false, "body_too_large");
              try { request?.destroy?.(); } catch {}
              return;
            }
            body += data.toString("utf8");
          });
          response?.on?.("error", () => {
            diagnostic.bodyShape = healthResponseBodyShape(body);
            finish(false, "response_error");
          });
          response?.on?.("end", () => {
            diagnostic.bodyBytes = Math.min(bytes, 513);
            diagnostic.bodyShape = healthResponseBodyShape(body);
            let payload = null;
            let parsed = false;
            try { payload = JSON.parse(body); parsed = true; }
            catch { /* The shape and failure category are logged without body content. */ }
            diagnostic.identity = {
              okIsTrue: payload?.ok === true,
              serviceMatches: payload?.service === "nish-auto-pinger",
              regionMatches: payload?.region === expectedRegion,
            };
            if (diagnostic.httpStatus !== 200) { finish(false, "http_status"); return; }
            if (contentType !== "application/json") { finish(false, "content_type"); return; }
            if (!parsed) { finish(false, "invalid_json"); return; }
            const healthy = diagnostic.identity.okIsTrue && diagnostic.identity.serviceMatches && diagnostic.identity.regionMatches;
            if (healthy) {
              proxyRegions = safeProxyRegionIds(payload?.proxyRegions);
              publicProxyFeedsEnabled = payload?.publicProxyFeedsEnabled === true;
            }
            finish(healthy, healthy ? null : "identity_mismatch");
          });
        });
      } catch {
        finish(false, "request_error");
        return;
      }
      request?.on?.("error", error => finish(false, classifyRequestError(error, requestSignal.aborted)));
      try { request?.end?.(); }
      catch { finish(false, "request_error"); }
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch the worker's authenticated resource snapshot. The caller keeps the
 * bearer key server-side; only bounded percentages are returned to the API.
 */
export async function probeAutoPingerMetrics(value, authKey, expectedRegion, {
  timeoutMs = 1_800,
  lookupAll = defaultLookupAll,
  requestImpl = defaultRequest,
  signal,
} = {}) {
  const unavailable = () => ({ ok: false, cpuPercent: null, memoryPercent: null });
  if (typeof authKey !== "string" || authKey.length < 32 || authKey.length > 512 || !/^[A-Za-z0-9._~+/-]+={0,2}$/.test(authKey)) return unavailable();
  if (typeof expectedRegion !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(expectedRegion)) return unavailable();
  if (signal?.aborted) return unavailable();

  let url;
  let metricsPath;
  try {
    url = parsePublicHttpUrl(value);
    metricsPath = getAutoPingerMetricsPath(url.pathname);
    if (url.protocol !== "https:" || !isAutoPingerHealthPath(url.pathname, expectedRegion)
        || !metricsPath || url.search || url.hash || url.port) return unavailable();
  } catch {
    return unavailable();
  }
  const metricsUrl = new URL(url.href);
  metricsUrl.pathname = metricsPath;

  const controller = new AbortController();
  const boundedTimeout = Math.min(5_000, Math.max(250, Math.floor(Number(timeoutMs) || 1_800)));
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), boundedTimeout);
  try {
    return await new Promise(resolve => {
      let settled = false;
      let request;
      const finish = result => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        requestSignal.removeEventListener("abort", onAbort);
        resolve(result);
      };
      const onAbort = () => {
        try { request?.destroy?.(Object.assign(new Error("Metrics probe aborted."), { code: "ABORT_ERR" })); }
        catch { finish(unavailable()); }
      };
      requestSignal.addEventListener("abort", onAbort, { once: true });
      if (requestSignal.aborted) { finish(unavailable()); return; }

      try {
        request = requestImpl(metricsUrl, {
          method: "GET",
          signal: requestSignal,
          lookup: createPublicLookup(lookupAll),
          agent: false,
          maxHeaderSize: 4_096,
          headers: {
            "user-agent": "Nish-Auto-Pinger-Metrics/1.0",
            accept: "application/json",
            authorization: `Bearer ${authKey}`,
            "cache-control": "no-cache",
          },
        }, response => {
          const contentType = String(response?.headers?.["content-type"] || "").toLowerCase().split(";", 1)[0].trim();
          let body = "";
          let bytes = 0;
          response?.on?.("data", chunk => {
            if (settled) return;
            const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            bytes += data.length;
            if (bytes > 512) {
              finish(unavailable());
              try { request?.destroy?.(); } catch {}
              return;
            }
            body += data.toString("utf8");
          });
          response?.on?.("error", () => finish(unavailable()));
          response?.on?.("end", () => {
            if (Number(response?.statusCode) !== 200 || contentType !== "application/json") { finish(unavailable()); return; }
            try {
              const payload = JSON.parse(body);
              if (payload?.ok !== true || payload?.service !== "nish-auto-pinger" || payload?.region !== expectedRegion) {
                finish(unavailable());
                return;
              }
              const cpuPercent = Number.isFinite(payload.cpuPercent) && payload.cpuPercent >= 0 && payload.cpuPercent <= 100
                ? Math.round(payload.cpuPercent * 10) / 10
                : null;
              const memoryPercent = Number.isFinite(payload.memoryPercent) && payload.memoryPercent >= 0 && payload.memoryPercent <= 100
                ? Math.round(payload.memoryPercent * 10) / 10
                : null;
              if (cpuPercent == null && memoryPercent == null) { finish(unavailable()); return; }
              finish({ ok: true, cpuPercent, memoryPercent });
            } catch { finish(unavailable()); }
          });
        });
      } catch {
        finish(unavailable());
        return;
      }
      request?.on?.("error", () => finish(unavailable()));
      try { request?.end?.(); }
      catch { finish(unavailable()); }
    });
  } finally {
    clearTimeout(timer);
  }
}
