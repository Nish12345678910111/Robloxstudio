import { createAutoPingerStore } from "./storage.js";
import { pingTarget } from "./security.js";
import { getAutoPingerWorkerRegion } from "./regions.js";
import { getAutoPingerProxyUrls, isAutoPingerPublicProxyFeedsEnabled } from "./regional-proxy.js";

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

export function sugaConfig(env = {}) {
  const jitterPercent = Number(env.AUTO_PINGER_JITTER_PERCENT);
  return Object.freeze({
    pollIntervalMs: boundedInteger(env.AUTO_PINGER_POLL_INTERVAL_MS, 10_000, 1_000, 60_000),
    maxConcurrentPings: boundedInteger(env.AUTO_PINGER_MAX_CONCURRENT_PINGS, 2, 1, 20),
    maxBufferedMonitors: boundedInteger(env.AUTO_PINGER_MAX_BUFFERED_MONITORS, 25, 1, 200),
    requestTimeoutMs: boundedInteger(env.AUTO_PINGER_REQUEST_TIMEOUT_MS, 30_000, 250, 30_000),
    proxySlowConnectMs: boundedInteger(env.AUTO_PINGER_PROXY_SLOW_CONNECT_MS, 5_000, 250, 30_000),
    publicProxyFeedsEnabled: isAutoPingerPublicProxyFeedsEnabled(env),
    publicProxyCacheMs: boundedInteger(env.AUTO_PINGER_PUBLIC_PROXY_CACHE_MS, 60_000, 15_000, 900_000),
    jitterFraction: Number.isFinite(jitterPercent) && jitterPercent >= 0 && jitterPercent <= 50 ? jitterPercent / 100 : 0.1,
    region: getAutoPingerWorkerRegion(env),
    claimRegions: Object.freeze(["us", "eu", "asia"]),
  });
}

function safeLog(logger, level, fields, region) {
  const safe = { ...fields };
  if (safe.error) {
    safe.error = {
      name: String(safe.error?.name || "Error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48),
      code: String(safe.error?.code || "unknown").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 36) || "unknown",
    };
  }
  const prefix = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(String(region || ""))
    ? `[${region}-auto-pinger]`
    : "[auto-pinger]";
  logger?.[level]?.(`${prefix} ${JSON.stringify(safe)}`);
}

const SAFE_PROXY_LOG_EVENTS = new Set([
  "proxy-attempt-skipped",
  "proxy-connect-started",
  "proxy-connect-ready",
  "proxy-connect-rejected",
  "proxy-connect-failed",
  "proxy-request-failed",
  "proxy-attempt-finished",
]);
const SAFE_PROXY_LOG_TYPES = new Set(["configured_gateway", "public_feed"]);
const SAFE_PROXY_ERROR_CLASSES = new Set([
  "timeout", "blocked_target", "dns_error", "tls_error", "connect_error", "request_error", "slow_connect_timeout",
]);
const SAFE_PROXY_RESULTS = new Set([
  "http_response", "http_error", "keyword_match", "keyword_missing", "keyword_unverified",
  "proxy_error", "proxy_unavailable", "timeout", "blocked_target", "dns_error", "request_error",
]);
const SAFE_PROXY_SKIP_REASONS = new Set([
  "no_valid_endpoint", "no_ordered_endpoint", "public_proxy_requires_https", "icmp_unsupported",
]);

function safeProxyLogFields(details, monitorRegion) {
  if (!details || !SAFE_PROXY_LOG_EVENTS.has(details.event)
      || !["eu", "asia"].includes(monitorRegion) || details.region !== monitorRegion) return null;
  const safe = { event: details.event, region: monitorRegion };
  if (SAFE_PROXY_LOG_TYPES.has(details.proxyType)) safe.proxyType = details.proxyType;
  if (Number.isInteger(details.attempt) && details.attempt >= 1 && details.attempt <= 3) safe.attempt = details.attempt;
  if (Number.isInteger(details.attemptLimit) && details.attemptLimit >= 1 && details.attemptLimit <= 3) safe.attemptLimit = details.attemptLimit;
  if (typeof details.connectionStarted === "boolean") safe.connectionStarted = details.connectionStarted;
  if (typeof details.connectionReady === "boolean") safe.connectionReady = details.connectionReady;
  if (SAFE_PROXY_RESULTS.has(details.result)) safe.result = details.result;
  if (Number.isInteger(details.statusCode) && details.statusCode >= 100 && details.statusCode <= 599) safe.statusCode = details.statusCode;
  if (Number.isFinite(details.latencyMs) && details.latencyMs >= 0) safe.latencyMs = Math.min(300_000, Math.round(details.latencyMs));
  if (SAFE_PROXY_ERROR_CLASSES.has(details.errorClass)) safe.errorClass = details.errorClass;
  if (SAFE_PROXY_SKIP_REASONS.has(details.reason)) safe.reason = details.reason;
  return safe;
}

async function mapConcurrent(values, concurrency, operation) {
  const items = Array.from(values || []);
  let cursor = 0;
  const workerCount = Math.min(items.length, Math.max(1, concurrency));
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      await operation(items[index], index);
    }
  }));
}

function waitFor(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

function failedPingResult(clock) {
  return { result: "request_error", statusCode: null, latencyMs: null, checkedAt: new Date(clock()).toISOString() };
}

export function createSugaScheduler({
  env = process.env,
  store = createAutoPingerStore(),
  ping = pingTarget,
  logger = console,
  clock = Date.now,
  random = Math.random,
  publicProxyPool = null,
} = {}) {
  const config = sugaConfig(env);
  const oxylabsProxyUrl = String(env?.AUTO_PINGER_OXYLABS_PROXY_URL || "").trim();
  const regionalProxyUrls = Object.freeze({
    eu: getAutoPingerProxyUrls(env, "eu"),
    asia: getAutoPingerProxyUrls(env, "asia"),
  });
  const log = (level, fields) => safeLog(logger, level, fields, config.region);
  let ticking = false;
  let missingDatabaseLogged = false;
  let databaseConnectedLogged = false;
  let databaseFailureLogged = false;

  async function tick() {
    if (ticking) return { skipped: true, scannedDatabases: 0, claimed: 0, completed: 0 };
    ticking = true;
    try {
      const database = store.discoverDatabase(env);
      if (!database) {
        databaseConnectedLogged = false;
        databaseFailureLogged = false;
        return { skipped: false, scannedDatabases: 0, claimed: 0, completed: 0 };
      }
      let rows = [];
      let scannedDatabases = 1;
      try {
        await store.ensureDatabaseSchema(database, true);
        rows = await store.claimDueMonitors(database, config.maxBufferedMonitors, {
          now: clock(),
          jitterFraction: config.jitterFraction,
          random,
          regions: config.claimRegions,
        });
        if (!databaseConnectedLogged) log("info", { event: "database-connected", databaseKey: database.key });
        databaseConnectedLogged = true;
        databaseFailureLogged = false;
      } catch (error) {
        if (!databaseFailureLogged) log("warn", { event: "database-scan-skipped", databaseKey: database.key, error });
        databaseConnectedLogged = false;
        databaseFailureLogged = true;
      }
      const due = Array.from(rows || []).slice(0, config.maxBufferedMonitors);

      let completed = 0;
      await mapConcurrent(due, config.maxConcurrentPings, async monitor => {
        let result;
        const monitorRegion = monitor.serverRegion || "us";
        const monitorType = monitor.monitorType || "http";
        const targetUrl = String(monitor.targetUrl || "");
        const configuredProxyUrls = regionalProxyUrls[monitorRegion] || [];
        let publicProxyUrls = [];
        if (config.publicProxyFeedsEnabled && ["eu", "asia"].includes(monitorRegion)
            && monitorType !== "icmp" && /^https:\/\//i.test(targetUrl)
            && typeof publicProxyPool?.getProxyUrls === "function") {
          try {
            const candidates = await publicProxyPool.getProxyUrls(monitorRegion);
            if (Array.isArray(candidates)) publicProxyUrls = candidates;
          } catch { publicProxyUrls = []; }
        }
        try {
          result = await ping({ targetUrl: monitor.targetUrl, monitorType: monitor.monitorType || "http", keyword: monitor.keyword ?? null, method: monitor.method, serverRegion: monitorRegion }, {
            timeoutMs: config.requestTimeoutMs,
            proxySlowConnectMs: config.proxySlowConnectMs,
            clock,
            region: monitorRegion,
            oxylabsProxyUrl,
            proxyUrls: [...configuredProxyUrls, ...publicProxyUrls],
            onProxyEvent: details => {
              const safeFields = safeProxyLogFields(details, monitorRegion);
              if (safeFields) log("info", safeFields);
            },
          });
        } catch {
          result = failedPingResult(clock);
        }
        if (Number.isInteger(result?.proxyAttempts) && result.proxyAttempts > 1) {
          log("info", { event: "regional-proxy-failover", region: monitor.serverRegion || "unknown", attempts: result.proxyAttempts });
        }
        try {
          const saved = await store.recordPingResult(database, monitor.id, result);
          if (saved) completed++;
          else log("warn", { event: "ping-result-save-failed" });
        } catch (error) {
          log("warn", { event: "ping-result-save-failed", error });
        }
      });
      return { skipped: false, scannedDatabases, claimed: due.length, completed };
    } finally { ticking = false; }
  }

  async function run({ signal } = {}) {
    log("info", {
      event: "worker-started",
      pingRegion: config.region,
      pollIntervalMs: config.pollIntervalMs,
      maxConcurrentPings: config.maxConcurrentPings,
      maxBufferedMonitors: config.maxBufferedMonitors,
      requestTimeoutMs: config.requestTimeoutMs,
      proxySlowConnectMs: config.proxySlowConnectMs,
      publicProxyFeedsEnabled: config.publicProxyFeedsEnabled,
      publicProxyCacheMs: config.publicProxyCacheMs,
    });
    while (!signal?.aborted) {
      const startedAt = Number(clock());
      const result = await tick();
      if (result.scannedDatabases === 0) {
        if (!missingDatabaseLogged) {
          log("warn", { event: "database-not-configured", requiredVariable: "AIVEN_DATABASE_URL" });
        }
        missingDatabaseLogged = true;
      } else {
        missingDatabaseLogged = false;
        if (result.claimed) log("info", { event: "batch-complete", ...result });
      }
      const elapsed = Math.max(0, Number(clock()) - startedAt);
      await waitFor(Math.max(0, config.pollIntervalMs - elapsed), signal);
    }
    return { stopped: true };
  }

  return Object.freeze({ config, tick, run });
}
