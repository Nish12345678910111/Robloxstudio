import { createAutoPingerStore, isAutoPingerConnectionError } from "./storage.js";
import { pingTarget } from "./security.js";
import { getAutoPingerWorkerRegion, getAutoPingerWorkerRegions, isAutoPingerUsServer } from "./regions.js";
import { createAutoPingerProcessResourceBudget } from "./processResourceBudget.js";

const DATABASE_RETRY_BASE_MS = 15_000;
const DATABASE_RETRY_MAX_MS = 60_000;
const DATABASE_RETRY_JITTER_FRACTION = 0.2;

function databaseRetryDelay(backoffAttempt, pollIntervalMs, random = Math.random) {
  const exponent = Math.max(0, Math.min(8, backoffAttempt - 1));
  const baseMs = Math.min(DATABASE_RETRY_MAX_MS, Math.max(DATABASE_RETRY_BASE_MS, pollIntervalMs) * (2 ** exponent));
  const randomValue = Number(random());
  const jitterMs = Number.isFinite(randomValue) && randomValue >= 0 && randomValue <= 1
    ? Math.floor(baseMs * DATABASE_RETRY_JITTER_FRACTION * randomValue)
    : 0;
  return Math.min(DATABASE_RETRY_MAX_MS, baseMs + jitterMs);
}

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

export function sugaConfig(env = {}) {
  const jitterPercent = Number(env.AUTO_PINGER_JITTER_PERCENT);
  const region = getAutoPingerWorkerRegion(env);
  const claimRegions = getAutoPingerWorkerRegions(env);
  return Object.freeze({
    pollIntervalMs: boundedInteger(env.AUTO_PINGER_POLL_INTERVAL_MS, 10_000, 1_000, 60_000),
    maxConcurrentPings: boundedInteger(env.AUTO_PINGER_MAX_CONCURRENT_PINGS, claimRegions.length * 2, 1, 6),
    maxBufferedMonitors: boundedInteger(env.AUTO_PINGER_MAX_BUFFERED_MONITORS, claimRegions.length * 25, 1, 150),
    requestTimeoutMs: boundedInteger(env.AUTO_PINGER_REQUEST_TIMEOUT_MS, 30_000, 250, 30_000),
    jitterFraction: Number.isFinite(jitterPercent) && jitterPercent >= 0 && jitterPercent <= 50 ? jitterPercent / 100 : 0.1,
    region,
    claimRegions,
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
  budget,
} = {}) {
  budget ??= createAutoPingerProcessResourceBudget({ env });
  const config = sugaConfig(env);
  const log = (level, fields) => safeLog(logger, level, fields, config.region);
  let ticking = false;
  let missingDatabaseLogged = false;
  let databaseConnectedLogged = false;
  let databaseFailureLogged = false;
  let databaseRetryAttempt = 0;
  let databaseRetryAt = 0;
  let lastResourcePressureLogged = "";

  async function tick() {
    if (ticking) return { skipped: true, scannedDatabases: 0, claimed: 0, completed: 0 };
    ticking = true;
    try {
      const admission = await budget.check();
      if (!admission.allowed) {
        const reason = ["memory", "cpu"].includes(admission.reason) ? admission.reason : "resource";
        return {
          skipped: true,
          reason,
          ...(admission.resourceMetrics ? { resourceMetrics: admission.resourceMetrics } : {}),
          scannedDatabases: 0,
          claimed: 0,
          completed: 0,
        };
      }
      const database = store.discoverDatabase(env);
      if (!database) {
        databaseConnectedLogged = false;
        databaseFailureLogged = false;
        databaseRetryAttempt = 0;
        databaseRetryAt = 0;
        return { skipped: false, scannedDatabases: 0, claimed: 0, completed: 0 };
      }
      const retryRemainingMs = Number(databaseRetryAt) - Number(clock());
      if (Number.isFinite(retryRemainingMs) && retryRemainingMs > 0) {
        return {
          skipped: true,
          databaseBackoff: true,
          retryInMs: Math.ceil(retryRemainingMs),
          scannedDatabases: 0,
          claimed: 0,
          completed: 0,
        };
      }
      let rows = [];
      let scannedDatabases = 1;
      let retryInMs = 0;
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
        databaseRetryAttempt = 0;
        databaseRetryAt = 0;
      } catch (error) {
        if (!databaseFailureLogged) log("warn", { event: "database-scan-skipped", databaseKey: database.key, error });
        databaseConnectedLogged = false;
        databaseFailureLogged = true;
        if (isAutoPingerConnectionError(error)) {
          databaseRetryAttempt = Math.min(databaseRetryAttempt + 1, 16);
          retryInMs = databaseRetryDelay(databaseRetryAttempt, config.pollIntervalMs, random);
          databaseRetryAt = Number(clock()) + retryInMs;
          log("warn", {
            event: "database-retry-scheduled",
            databaseKey: database.key,
            error,
            backoffAttempt: databaseRetryAttempt,
            retryInMs,
          });
        } else {
          databaseRetryAttempt = 0;
          databaseRetryAt = 0;
        }
      }
      const due = Array.from(rows || []).slice(0, config.maxBufferedMonitors);

      let completed = 0;
      await mapConcurrent(due, config.maxConcurrentPings, async monitor => {
        const monitorRegion = isAutoPingerUsServer(monitor.serverRegion) ? monitor.serverRegion : config.region;
        let result;
        try {
          result = await ping({
            targetUrl: monitor.targetUrl,
            monitorType: monitor.monitorType || "http",
            keyword: monitor.keyword ?? null,
            method: monitor.method,
            serverRegion: monitorRegion,
          }, {
            timeoutMs: config.requestTimeoutMs,
            clock,
            region: monitorRegion,
          });
        } catch {
          result = failedPingResult(clock);
        }
        try {
          const saved = await store.recordPingResult(database, monitor.id, result);
          if (saved) completed++;
          else log("warn", { event: "ping-result-save-failed" });
        } catch (error) {
          log("warn", { event: "ping-result-save-failed", error });
        }
      });
      return {
        skipped: false,
        scannedDatabases,
        claimed: due.length,
        completed,
        ...(retryInMs > 0 ? { retryInMs } : {}),
      };
    } finally { ticking = false; }
  }

  async function run({ signal } = {}) {
    log("info", {
      event: "worker-started",
      pingServer: config.region,
      pollIntervalMs: config.pollIntervalMs,
      maxConcurrentPings: config.maxConcurrentPings,
      maxBufferedMonitors: config.maxBufferedMonitors,
      requestTimeoutMs: config.requestTimeoutMs,
      claimRegions: config.claimRegions,
    });
    while (!signal?.aborted) {
      const startedAt = Number(clock());
      const result = await tick();
      if (result.reason) {
        if (lastResourcePressureLogged !== result.reason) {
          log("warn", {
            event: "resource-pressure-pause",
            reason: result.reason,
            ...(result.resourceMetrics || {}),
          });
        }
        lastResourcePressureLogged = result.reason;
      } else if (!result.skipped && result.scannedDatabases === 0) {
        lastResourcePressureLogged = "";
        if (!missingDatabaseLogged) {
          log("warn", { event: "database-not-configured", requiredVariable: "AIVEN_DATABASE_URL" });
        }
        missingDatabaseLogged = true;
      } else if (!result.skipped) {
        lastResourcePressureLogged = "";
        missingDatabaseLogged = false;
        if (result.claimed) log("info", { event: "batch-complete", ...result });
      }
      const elapsed = Math.max(0, Number(clock()) - startedAt);
      const cadenceWaitMs = Math.max(0, config.pollIntervalMs - elapsed);
      const retryWaitMs = Number(result.retryInMs);
      const waitMs = Number.isFinite(retryWaitMs) && retryWaitMs > 0
        ? Math.min(cadenceWaitMs > 0 ? cadenceWaitMs : config.pollIntervalMs, retryWaitMs)
        : cadenceWaitMs;
      await waitFor(waitMs, signal);
    }
    return { stopped: true };
  }

  return Object.freeze({ config, tick, run });
}
