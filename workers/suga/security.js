import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";

export const AUTO_PINGER_MAX_URL_LENGTH = 2_048;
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

function elapsedSince(start, clock) {
  return Math.min(300_000, Math.max(0, Math.round(Number(clock()) - start)));
}

/** One bounded HTTP(S) request. Redirects are intentionally not followed and response bodies are discarded. */
export async function pingTarget(monitor, {
  timeoutMs = 8_000,
  clock = Date.now,
  lookupAll = defaultLookupAll,
  requestImpl = defaultRequest,
} = {}) {
  const startedAt = Number(clock());
  const checkedAtNow = () => {
    const value = Number(clock());
    return new Date(Number.isFinite(value) ? value : Date.now()).toISOString();
  };
  let url;
  try {
    // The socket-level lookup below resolves and checks every address under the
    // same AbortController deadline as the HTTP request.
    url = parsePublicHttpUrl(monitor?.targetUrl);
  } catch (error) {
    const result = error?.code === "AUTOPINGER_TARGET_BLOCKED"
      ? "blocked_target"
      : error?.code === "AUTOPINGER_DNS_LOOKUP" ? "dns_error" : "request_error";
    return { result, statusCode: null, latencyMs: elapsedSince(startedAt, clock), checkedAt: checkedAtNow() };
  }

  const method = String(monitor?.method || "GET").toUpperCase();
  if (!["GET", "HEAD"].includes(method)) {
    return { result: "request_error", statusCode: null, latencyMs: elapsedSince(startedAt, clock), checkedAt: checkedAtNow() };
  }
  const controller = new AbortController();
  const boundedTimeout = Math.min(30_000, Math.max(250, Math.floor(Number(timeoutMs) || 8_000)));
  const timer = setTimeout(() => controller.abort(), boundedTimeout);
  const options = {
    method,
    signal: controller.signal,
    lookup: createPublicLookup(lookupAll),
    agent: false,
    maxHeaderSize: 16_384,
    headers: {
      "user-agent": "Suga-Auto-Pinger/1.0",
      accept: "*/*",
      "cache-control": "no-cache",
    },
  };

  return new Promise(resolve => {
    let settled = false;
    const finish = (result, statusCode = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        result,
        statusCode: Number.isInteger(statusCode) && statusCode >= 100 && statusCode <= 599 ? statusCode : null,
        latencyMs: elapsedSince(startedAt, clock),
        checkedAt: checkedAtNow(),
      });
    };

    let request;
    try {
      request = requestImpl(url, options, response => {
        const statusCode = Number(response?.statusCode);
        const result = statusCode >= 200 && statusCode < 400 ? "http_response" : "http_error";
        // Status and headers are enough for an uptime check. Never buffer the response body.
        finish(result, statusCode);
        try { response?.destroy?.(); } catch {}
      });
    } catch {
      finish("request_error");
      return;
    }
    controller.signal.addEventListener("abort", () => {
      if (typeof request?.destroy !== "function") { finish("timeout"); return; }
      try { request.destroy(Object.assign(new Error("Request timed out."), { code: "ABORT_ERR" })); }
      catch { finish("timeout"); }
    }, { once: true });
    request?.on?.("error", error => finish(classifyRequestError(error, controller.signal.aborted)));
    try { request?.end?.(); }
    catch { finish("request_error"); }
  }).finally(() => clearTimeout(timer));
}
