import { createHash } from "node:crypto";
import { getUserOrThrow } from "../_lib/auth.js";
import { json, readLimitedBody, sameOrigin } from "../_lib/http.js";
import {
  AUTO_PINGER_MAX_INTERVAL_SECONDS,
  AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT,
  AUTO_PINGER_MIN_INTERVAL_SECONDS,
  createAutoPingerStore,
} from "../../workers/suga/storage.js";
import { parsePublicHttpUrl, probeAutoPingerHealth, validateIcmpTarget, validateTargetUrl } from "../../workers/suga/security.js";
import { getAutoPingerRegions, isAutoPingerUsServer, normalizeAutoPingerRegion } from "../../workers/suga/regions.js";
import { isAutoPingerHealthPath } from "../../workers/suga/health-paths.js";

const MAX_REQUEST_BYTES = 8_192;
const METHODS = new Set(["GET", "HEAD"]);
const MONITOR_TYPES = new Set(["http", "keyword", "icmp"]);
const MAX_KEYWORD_CHARS = 200;
const DEFAULT_INTERVAL_SECONDS = 60;
const ICMP_SERVER_UNAVAILABLE_MESSAGE = "Choose a configured US Nish Server for ICMP checks.";
const defaultStore = createAutoPingerStore();

function badRequest(message = "Invalid Auto Pinger request.") {
  return json({ error: message }, 400);
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function parseBody(request) {
  let raw;
  try { raw = await readLimitedBody(request, MAX_REQUEST_BYTES); }
  catch (error) {
    if (error instanceof RangeError) return { response: json({ error: "Auto Pinger request is too large." }, 413) };
    return { response: badRequest() };
  }
  let body;
  try { body = JSON.parse(raw); }
  catch { return { response: badRequest() }; }
  if (!plainObject(body)) return { response: badRequest() };
  return { body };
}

function allowedProperties(body, allowed) {
  return Object.keys(body).every(key => allowed.has(key));
}

function normalizeMethod(value, fallback = "GET") {
  const method = String(value ?? fallback).trim().toUpperCase();
  return METHODS.has(method) ? method : "";
}

function normalizeMonitorType(value, fallback = "http") {
  const type = String(value ?? fallback).trim().toLowerCase();
  return MONITOR_TYPES.has(type) ? type : "";
}

function normalizeKeyword(value) {
  if (typeof value !== "string") return "";
  const keyword = value.trim();
  if (!keyword || keyword.length > MAX_KEYWORD_CHARS || [...keyword].some(char => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  })) return "";
  return keyword;
}

function normalizeInterval(value, fallback = DEFAULT_INTERVAL_SECONDS) {
  const interval = Number(value ?? fallback);
  return Number.isInteger(interval) && interval >= AUTO_PINGER_MIN_INTERVAL_SECONDS && interval <= AUTO_PINGER_MAX_INTERVAL_SECONDS
    ? interval
    : null;
}

function allowedServerRegion(value, env = {}) {
  const regions = getAutoPingerRegions(env);
  const region = normalizeAutoPingerRegion(value ?? regions[0]?.id ?? "");
  return regions.some(item => item.id === region) ? region : "";
}

const MAX_HEALTH_URLS_CONFIG_CHARS = 8_192;

function markSharedHealthUrl(targets, servers, value) {
  if (typeof value !== "string" || value.length > 2_048) throw new Error("Invalid shared health URL.");
  const rawUrl = new URL(value);
  if (rawUrl.protocol !== "https:"
      || !["/health/autopinger", "/health/autopingerupstream"].includes(rawUrl.pathname)
      || rawUrl.search || rawUrl.hash || rawUrl.port) throw new Error("Invalid shared health URL.");
  const url = parsePublicHttpUrl(value);
  for (const server of servers) targets.set(server.id, { status: "configured", url: url.href });
}

function markAllHealthTargets(targets, servers, status) {
  for (const server of servers) targets.set(server.id, { status });
}

/** Parse operator-owned health targets. One root URL is shared by all worker slots. */
export function parseAutoPingerHealthTargets(env = {}, servers = getAutoPingerRegions(env)) {
  const targets = new Map(servers.map(server => [server.id, { status: "not_configured" }]));
  const oneSharedUrl = String(env.AUTO_PINGER_HEALTH_URL || "").trim();
  if (oneSharedUrl) {
    try { markSharedHealthUrl(targets, servers, oneSharedUrl); }
    catch { markAllHealthTargets(targets, servers, "misconfigured"); }
    return targets;
  }

  const raw = String(env.AUTO_PINGER_HEALTH_URLS || "").trim();
  if (!raw) return targets;
  if (raw.length > MAX_HEALTH_URLS_CONFIG_CHARS) {
    markAllHealthTargets(targets, servers, "misconfigured");
    return targets;
  }

  // Accept a single URL in the legacy plural setting during migration to the
  // simpler AUTO_PINGER_HEALTH_URL variable.
  if (!raw.startsWith("{")) {
    try { markSharedHealthUrl(targets, servers, raw); }
    catch { markAllHealthTargets(targets, servers, "misconfigured"); }
    return targets;
  }

  let configured;
  try { configured = JSON.parse(raw); }
  catch {
    markAllHealthTargets(targets, servers, "misconfigured");
    return targets;
  }
  if (!plainObject(configured)) {
    markAllHealthTargets(targets, servers, "misconfigured");
    return targets;
  }

  const configuredSlots = servers.filter(server => Object.hasOwn(configured, server.id));
  if (configuredSlots.length === 1) {
    try {
      // Backward-compatible single-entry maps such as {"us":"https://.../health/autopinger"}
      // describe the combined root endpoint, so apply it to all worker slots.
      markSharedHealthUrl(targets, servers, configured[configuredSlots[0].id]);
      return targets;
    } catch { /* A region-prefixed URL remains scoped to its named worker below. */ }
  }

  const serversByHostname = new Map();
  for (const server of servers) {
    if (!Object.hasOwn(configured, server.id)) continue;
    const value = configured[server.id];
    try {
      if (typeof value !== "string" || value.length > 2_048) throw new Error();
      const rawUrl = new URL(value);
      if (rawUrl.protocol !== "https:" || !isAutoPingerHealthPath(rawUrl.pathname, server.id) || rawUrl.search || rawUrl.hash || rawUrl.port) throw new Error();
      const url = parsePublicHttpUrl(value);
      const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
      const sharedHost = serversByHostname.get(hostname);
      if (sharedHost) {
        // One shared service is valid only when every slot uses the exact same
        // root URL. Distinct paths on one host do not prove distinct region data.
        if (sharedHost.url !== url.href || sharedHost.conflicted) {
          for (const id of sharedHost.ids) targets.set(id, { status: "misconfigured" });
          targets.set(server.id, { status: "misconfigured" });
          sharedHost.ids.add(server.id);
          sharedHost.conflicted = true;
          continue;
        }
        sharedHost.ids.add(server.id);
      } else {
        serversByHostname.set(hostname, { url: url.href, ids: new Set([server.id]), conflicted: false });
      }
      targets.set(server.id, { status: "configured", url: url.href });
    } catch {
      targets.set(server.id, { status: "misconfigured" });
    }
  }
  return targets;
}

function hasConfiguredHealthTarget(serverId, env = {}) {
  const target = parseAutoPingerHealthTargets(env, getAutoPingerRegions(env)).get(serverId);
  return target?.status === "configured";
}

const SAFE_API_ERROR_OPERATIONS = new Set([
  "session_lookup", "list_monitors", "validate_target", "create_monitor", "find_monitor",
  "update_monitor", "delete_monitor", "queue_ping",
]);

function safeServerLog(logger, error, operation) {
  logger?.warn?.("[autopinger api] request failed", {
    operation: SAFE_API_ERROR_OPERATIONS.has(operation) ? operation : "unknown",
    name: String(error?.name || "Error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48),
    code: String(error?.code || "unknown").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 36) || "unknown",
  });
}

const HEALTH_PROBE_LOG_INTERVAL_MS = 60_000;
const HEALTHY_LATENCY_CACHE_TTL_MS = 20_000;
const HEALTH_PROBE_FAILURES = new Set([
  "invalid_auth_key", "invalid_health_url", "invalid_region", "request_aborted", "body_too_large",
  "http_status", "content_type", "invalid_json", "identity_mismatch", "worker_unavailable", "response_error", "timeout",
  "blocked_target", "dns_error", "tls_error", "connect_error", "request_error", "probe_error",
]);
const HEALTH_PROBE_SHAPE_TYPES = new Set([
  "no_response", "empty", "invalid_json", "truncated", "null", "array", "object", "string", "number", "boolean",
]);
const HEALTH_PROBE_FIELD_NAMES = new Set(["ok", "service", "region", "workers", "error"]);
const HEALTH_PROBE_FIELD_TYPES = new Set(["string", "number", "boolean", "object", "array", "null", "undefined"]);

function boundedCount(value) {
  return Number.isInteger(value) && value >= 0 ? Math.min(value, 2_049) : 0;
}

function healthProbeLogFields(region, diagnostic = {}) {
  const rawShape = plainObject(diagnostic.bodyShape) ? diagnostic.bodyShape : {};
  const rawFields = plainObject(rawShape.fields) ? rawShape.fields : {};
  const fields = {};
  for (const name of HEALTH_PROBE_FIELD_NAMES) {
    if (HEALTH_PROBE_FIELD_TYPES.has(rawFields[name])) fields[name] = rawFields[name];
  }
  const shapeType = HEALTH_PROBE_SHAPE_TYPES.has(rawShape.type) ? rawShape.type : "unknown";
  const accepted = diagnostic.accepted === true;
  return {
    region: normalizeAutoPingerRegion(region) || "unknown",
    httpStatus: Number.isInteger(diagnostic.httpStatus) && diagnostic.httpStatus >= 100 && diagnostic.httpStatus <= 599
      ? diagnostic.httpStatus
      : null,
    contentType: ["application/json", "other", "missing"].includes(diagnostic.contentType) ? diagnostic.contentType : "missing",
    bodyBytes: boundedCount(diagnostic.bodyBytes),
    bodyShape: {
      type: shapeType,
      ...(shapeType === "object" ? {
        fields,
        fieldCount: boundedCount(rawShape.fieldCount),
        unknownFieldCount: boundedCount(rawShape.unknownFieldCount),
      } : {}),
    },
    identity: {
      okIsTrue: diagnostic.identity?.okIsTrue === true,
      serviceMatches: diagnostic.identity?.serviceMatches === true,
      regionMatches: diagnostic.identity?.regionMatches === true,
    },
    accepted,
    failure: accepted ? null : (HEALTH_PROBE_FAILURES.has(diagnostic.failure) ? diagnostic.failure : "unknown"),
  };
}

function serverError(error, logger, operation) {
  safeServerLog(logger, error, operation);
  if (error?.code === "AUTOPINGER_MONITOR_LIMIT") {
    return json({ error: `You can save up to ${AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT} monitors. Delete a target explicitly to make room.` }, 429);
  }
  if (error?.code === "AUTOPINGER_STORAGE_FULL") {
    return json({ error: "Monitor storage is temporarily full. Your target was not saved; please try again later." }, 503);
  }
  if (error?.code === "AUTOPINGER_MONITOR_DISABLED") {
    return json({ error: "This monitor is paused. Resume it before requesting a manual check." }, 409);
  }
  if (error?.code === "AUTOPINGER_PING_COOLDOWN") {
    return json({ error: "This monitor was pinged recently. Wait for its next scheduled interval before requesting another check." }, 429);
  }
  return json({ error: "There was a server error. Please try again shortly." }, 503);
}

function userSafeTargetError(error) {
  const code = String(error?.code || "");
  if (!code.startsWith("AUTOPINGER_TARGET_") && code !== "AUTOPINGER_INVALID_TARGET" && code !== "AUTOPINGER_INVALID_ICMP_TARGET" && code !== "AUTOPINGER_DNS_LOOKUP") return null;
  const safeMessages = {
    AUTOPINGER_INVALID_TARGET: "Enter a valid HTTP or HTTPS URL.",
    AUTOPINGER_INVALID_ICMP_TARGET: "Enter a public hostname or IP address without a URL, path, or port.",
    AUTOPINGER_TARGET_BLOCKED: "Only public network targets can be monitored.",
    AUTOPINGER_TARGET_CREDENTIALS: "URLs containing credentials are not supported.",
    AUTOPINGER_TARGET_SECRET_QUERY: "Remove credential-like query parameters before saving this URL.",
    AUTOPINGER_DNS_LOOKUP: "The target could not be verified as a public host.",
  };
  return safeMessages[code] || safeMessages.AUTOPINGER_INVALID_TARGET;
}

export function createAutoPingerHandlers({
  getUserImpl = getUserOrThrow,
  store = defaultStore,
  validateTargetImpl = validateTargetUrl,
  validateIcmpTargetImpl = validateIcmpTarget,
  probeHealthImpl = probeAutoPingerHealth,
  logger = console,
  clock = Date.now,
} = {}) {
  const healthProbeLogState = new Map();
  function logHealthProbeDiagnostic(region, diagnostic) {
    const fields = healthProbeLogFields(region, diagnostic);
    const key = fields.region;
    const signature = JSON.stringify(fields);
    const now = Date.now();
    const previous = healthProbeLogState.get(key);
    if (previous?.signature === signature && now - previous.loggedAt < HEALTH_PROBE_LOG_INTERVAL_MS) return;
    healthProbeLogState.delete(key);
    healthProbeLogState.set(key, { signature, loggedAt: now });
    if (healthProbeLogState.size > 16) healthProbeLogState.delete(healthProbeLogState.keys().next().value);
    try {
      const level = fields.accepted ? "info" : "warn";
      logger?.[level]?.("[autopinger api] health probe response", fields);
    } catch { /* Health diagnostics must never affect server status responses. */ }
  }

  const latencyResultCache = new Map();
  async function cachedLatencyResult(target, region, authKey) {
    // Partition on a one-way fingerprint so key rotation cannot reuse a stale
    // health result without retaining the shared key in the cache key.
    const authFingerprint = createHash("sha256").update(authKey, "utf8").digest("hex");
    const key = JSON.stringify([region, target.url, authFingerprint]);
    const now = Number(clock());
    const cached = latencyResultCache.get(key);
    if (cached && cached.expiresAt > now) return cached.promise || cached.value;

    const entry = { expiresAt: now + HEALTHY_LATENCY_CACHE_TTL_MS, value: null, promise: null };
    entry.promise = (async () => {
      let probe = null;
      try {
        probe = await probeHealthImpl(target.url, region, {
          authKey, timeoutMs: 1_800,
          onDiagnostic: diagnostic => logHealthProbeDiagnostic(region, diagnostic),
        });
      } catch {
        logHealthProbeDiagnostic(region, {
          httpStatus: null, contentType: "missing", bodyBytes: 0,
          bodyShape: { type: "no_response" }, accepted: false, failure: "probe_error",
        });
      }
      const healthy = probe?.status === "healthy" && Number.isFinite(probe.latencyMs) && probe.latencyMs >= 0 && probe.latencyMs <= 300_000;
      const checkedAt = typeof probe?.checkedAt === "string" && Number.isFinite(Date.parse(probe.checkedAt))
        ? probe.checkedAt : new Date().toISOString();
      if (!healthy) return { status: "unavailable", latencyMs: null, cpuPercent: null, memoryPercent: null, metricsAvailable: false, metricsApplicable: true, checkedAt };

      const validPercent = value => Number.isFinite(value) && value >= 0 && value <= 100
        ? Math.round(value * 10) / 10 : null;
      const cpuPercent = validPercent(probe.cpuPercent);
      const memoryPercent = validPercent(probe.memoryPercent);
      const metricsAvailable = (probe.metricsAvailable === true || probe.metricsAvailable == null)
        && (cpuPercent != null || memoryPercent != null);
      return {
        status: "healthy", latencyMs: Math.round(probe.latencyMs),
        cpuPercent: metricsAvailable ? cpuPercent : null,
        memoryPercent: metricsAvailable ? memoryPercent : null,
        metricsAvailable, metricsApplicable: true, checkedAt,
      };
    })();
    latencyResultCache.set(key, entry);
    if (latencyResultCache.size > 64) latencyResultCache.delete(latencyResultCache.keys().next().value);
    try {
      entry.value = await entry.promise;
      entry.expiresAt = Number(clock()) + (entry.value.status === "healthy" ? HEALTHY_LATENCY_CACHE_TTL_MS : 15_000);
      return entry.value;
    } finally { entry.promise = null; }
  }

  async function dispatch(request, env = {}, path = [], method = request.method) {
    const verb = String(method || "GET").toUpperCase();
    const parts = Array.isArray(path) ? path.map(value => String(value || "")) : [];
    if (verb !== "GET" && !sameOrigin(request)) return json({ error: "Request blocked." }, 403);

    let user;
    try { user = await getUserImpl(request, env); }
    catch (error) { return serverError(error, logger, "session_lookup"); }
    if (!user?.id) return json({ error: "Sign in to use Auto Pinger." }, 401);

    if (parts.length === 2 && parts[0] === "servers" && parts[1] === "latency" && verb === "GET") {
      const servers = getAutoPingerRegions(env);
      const healthTargets = parseAutoPingerHealthTargets(env, servers);
      const authKey = String(env.AUTO_PINGER_AUTH_KEY || "").trim();
      const canAccessHealth = authKey.length >= 32 && authKey.length <= 512 && /^[A-Za-z0-9._~+/-]+={0,2}$/.test(authKey);
      const checks = await Promise.all(servers.map(async server => {
        const target = healthTargets.get(server.id);
        if (!target || target.status !== "configured") {
          return {
            id: server.id,
            status: target?.status || "not_configured",
            latencyMs: null,
            cpuPercent: null,
            memoryPercent: null,
            metricsAvailable: false,
            metricsApplicable: true,
            checkedAt: null,
          };
        }
        if (!canAccessHealth) {
          return { id: server.id, status: "misconfigured", latencyMs: null, cpuPercent: null, memoryPercent: null, metricsAvailable: false, metricsApplicable: true, checkedAt: null };
        }
        const checked = await cachedLatencyResult(target, server.id, authKey);
        return { id: server.id, ...checked };
      }));
      return json({ servers: checks });
    }

    if (parts.length === 1 && parts[0] === "monitors" && verb === "GET") {
      try {
        const monitors = await store.listMonitors(user.id, env);
        const servers = getAutoPingerRegions(env);
        return json({ monitors, limit: AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT, servers, defaultServerRegion: servers[0]?.id || "" });
      } catch (error) { return serverError(error, logger, "list_monitors"); }
    }

    if (parts.length === 1 && parts[0] === "monitors" && verb === "POST") {
      const parsed = await parseBody(request);
      if (parsed.response) return parsed.response;
      const { body } = parsed;
      if (!allowedProperties(body, new Set(["targetUrl", "method", "monitorType", "keyword", "intervalSeconds", "serverRegion"]))) {
        return badRequest("Use only a target, HTTP method, monitor type, keyword, interval, and available Nish Server. Custom credentials are not supported.");
      }
      const target = String(body.targetUrl || "").trim();
      const monitorType = normalizeMonitorType(body.monitorType);
      const methodValue = normalizeMethod(body.method);
      const intervalSeconds = normalizeInterval(body.intervalSeconds);
      const serverRegion = allowedServerRegion(body.serverRegion, env);
      const keyword = monitorType === "keyword" ? normalizeKeyword(body.keyword) : "";
      if (!monitorType) return badRequest("Choose HTTP, keyword, or ICMP ping monitoring.");
      if (!target || target.length > 2_048) return badRequest("Enter a target URL or hostname up to 2,048 characters.");
      if (!methodValue) return badRequest("Choose GET or HEAD as the HTTP method.");
      if (monitorType === "keyword" && methodValue !== "GET") return badRequest("Keyword checks use GET so the response text can be inspected.");
      if (monitorType === "icmp" && methodValue !== "GET") return badRequest("ICMP ping does not use an HTTP method. Select GET before choosing ICMP.");
      if (monitorType === "keyword" && !keyword) return badRequest(`Enter a keyword to look for (1–${MAX_KEYWORD_CHARS} characters).`);
      if (monitorType !== "keyword" && body.keyword != null && String(body.keyword).trim()) return badRequest("Only keyword monitors accept expected response text.");
      if (intervalSeconds == null) return badRequest(`Choose an interval from ${AUTO_PINGER_MIN_INTERVAL_SECONDS} seconds to ${AUTO_PINGER_MAX_INTERVAL_SECONDS} seconds.`);
      if (!serverRegion) return badRequest("Choose one of the available Nish Servers.");
      if (!hasConfiguredHealthTarget(serverRegion, env)) return badRequest("Configure this Nish Server slot in the shared Auto Pinger health URL map before selecting it.");
      if (monitorType === "icmp" && !isAutoPingerUsServer(serverRegion)) return badRequest(ICMP_SERVER_UNAVAILABLE_MESSAGE);
      let targetUrl;
      try { targetUrl = monitorType === "icmp" ? await validateIcmpTargetImpl(target) : await validateTargetImpl(target); }
      catch (error) {
        const message = userSafeTargetError(error);
        if (message) return badRequest(message);
        return serverError(error, logger, "validate_target");
      }
      const input = { targetUrl, method: methodValue, intervalSeconds, serverRegion };
      if (monitorType !== "http") {
        input.monitorType = monitorType;
        if (monitorType === "keyword") input.keyword = keyword;
      }
      try {
        const monitor = await store.createMonitor(user.id, input, env);
        return json({ monitor }, 201);
      } catch (error) { return serverError(error, logger, "create_monitor"); }
    }

    if (parts.length === 2 && parts[0] === "monitors" && parts[1] && verb === "PATCH") {
      const parsed = await parseBody(request);
      if (parsed.response) return parsed.response;
      const { body } = parsed;
      if (!allowedProperties(body, new Set(["targetUrl", "method", "monitorType", "keyword", "intervalSeconds", "enabled", "serverRegion"]))) {
        return badRequest("Use only a target, HTTP method, monitor type, keyword, interval, pause setting, or available Nish Server. Custom credentials are not supported.");
      }
      if (!Object.keys(body).length) return badRequest();
      const hasType = Object.hasOwn(body, "monitorType");
      const hasKeyword = Object.hasOwn(body, "keyword");
      const monitorType = hasType ? normalizeMonitorType(body.monitorType, "") : null;
      if (hasType && !monitorType) return badRequest("Choose HTTP, keyword, or ICMP ping monitoring.");
      if (hasType && !Object.hasOwn(body, "targetUrl")) return badRequest("Include the target when changing the monitor type.");
      if (hasKeyword && !hasType) return badRequest("Include the monitor type when changing its expected keyword.");
      const keyword = monitorType === "keyword" ? normalizeKeyword(body.keyword) : "";
      if (monitorType === "keyword" && !keyword) return badRequest(`Enter a keyword to look for (1–${MAX_KEYWORD_CHARS} characters).`);
      if (hasType && monitorType !== "keyword" && body.keyword != null && String(body.keyword).trim()) return badRequest("Only keyword monitors accept expected response text.");

      const update = {};
      if (Object.hasOwn(body, "targetUrl")) {
        const target = String(body.targetUrl || "").trim();
        if (!target || target.length > 2_048) return badRequest("Enter a target URL or hostname up to 2,048 characters.");
        try {
          update.targetUrl = (monitorType || "http") === "icmp"
            ? await validateIcmpTargetImpl(target)
            : await validateTargetImpl(target);
        } catch (error) {
          const message = userSafeTargetError(error);
          if (message) return badRequest(message);
          return serverError(error, logger, "validate_target");
        }
      }
      if (Object.hasOwn(body, "method")) {
        const method = normalizeMethod(body.method, "");
        if (!method) return badRequest("Choose GET or HEAD as the HTTP method.");
        if (hasType && monitorType !== "http" && method !== "GET") return badRequest("Keyword checks use GET; ICMP ping does not use an HTTP method.");
        update.method = method;
      }
      if (hasType) {
        update.monitorType = monitorType;
        update.keyword = monitorType === "keyword" ? keyword : null;
        if (monitorType !== "http") update.method = "GET";
      }
      if (Object.hasOwn(body, "intervalSeconds")) {
        update.intervalSeconds = normalizeInterval(body.intervalSeconds, null);
        if (update.intervalSeconds == null) return badRequest(`Choose an interval from ${AUTO_PINGER_MIN_INTERVAL_SECONDS} seconds to ${AUTO_PINGER_MAX_INTERVAL_SECONDS} seconds.`);
      }
      if (Object.hasOwn(body, "serverRegion")) {
        update.serverRegion = allowedServerRegion(body.serverRegion, env);
        if (!update.serverRegion) return badRequest("Choose one of the available Nish Servers.");
        if (!hasConfiguredHealthTarget(update.serverRegion, env)) return badRequest("Configure this Nish Server slot in the shared Auto Pinger health URL map before selecting it.");
      }
      if (hasType || Object.hasOwn(body, "serverRegion") || Object.hasOwn(body, "targetUrl")) {
        let existing = null;
        const requiresExisting = !hasType || !Object.hasOwn(body, "serverRegion");
        if (requiresExisting && typeof store.findMonitor === "function") {
          try { existing = await store.findMonitor(user.id, parts[1], env); }
          catch (error) { return serverError(error, logger, "find_monitor"); }
        }
        const effectiveType = monitorType || existing?.monitorType;
        const effectiveRegion = update.serverRegion || existing?.serverRegion;
        if (effectiveType === "icmp" && !isAutoPingerUsServer(effectiveRegion)) return badRequest(ICMP_SERVER_UNAVAILABLE_MESSAGE);
      }
      if (Object.hasOwn(body, "enabled")) {
        if (typeof body.enabled !== "boolean") return badRequest("The pause setting must be true or false.");
        update.enabled = body.enabled;
      }
      try {
        const monitor = await store.updateMonitor(user.id, parts[1], update, env);
        return monitor ? json({ monitor }) : json({ error: "Monitor not found." }, 404);
      } catch (error) { return serverError(error, logger, "update_monitor"); }
    }

    if (parts.length === 2 && parts[0] === "monitors" && parts[1] && verb === "DELETE") {
      try {
        const deleted = await store.deleteMonitor(user.id, parts[1], env);
        return deleted ? json({ ok: true }) : json({ error: "Monitor not found." }, 404);
      } catch (error) { return serverError(error, logger, "delete_monitor"); }
    }

    if (parts.length === 3 && parts[0] === "monitors" && parts[1] && parts[2] === "ping" && verb === "POST") {
      try {
        const queued = await store.requestImmediatePing(user.id, parts[1], env);
        return queued ? json({ ok: true, queued: true }, 202) : json({ error: "Monitor not found." }, 404);
      } catch (error) { return serverError(error, logger, "queue_ping"); }
    }

    return json({ error: "Not found." }, 404);
  }

  return Object.freeze({ dispatch });
}

const defaultHandlers = createAutoPingerHandlers();
export function dispatchAutoPingerRequest(request, env, path, method) {
  return defaultHandlers.dispatch(request, env, path, method);
}
