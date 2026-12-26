import { pathToFileURL } from "node:url";
import { createAutoPingerStore } from "./storage.js";
import { createSugaScheduler } from "./scheduler.js";
import { createAutoPingerHealthServer } from "./health.mjs";
import { getAutoPingerWorkerRegion, getAutoPingerWorkerRegions } from "./regions.js";
import { createAutoPingerProcessResourceSampler } from "./telegram-bot/src/resourceMetrics.js";

const AUTO_PINGER_HEALTH_REPORT_INTERVAL_MS = 10_000;

export { createSugaScheduler, sugaConfig } from "./scheduler.js";
export { createAutoPingerStore, discoverAutoPingerDatabase } from "./storage.js";
export { AUTO_PINGER_HEALTH_PATHS, createAutoPingerHealthServer } from "./health.mjs";
export { createAutoPingerProcessResourceSampler, createAutoPingerResourceSampler } from "./telegram-bot/src/resourceMetrics.js";
export { createAutoPingerProcessResourceBudget } from "./processResourceBudget.js";
export { AutoPingerTargetError, parsePublicHttpUrl, parsePublicIcmpHost, pingIcmpTarget, pingTarget, probeAutoPingerHealth, probeAutoPingerMetrics, resolvePublicHost, validateIcmpTarget, validateTargetUrl } from "./security.js";
export { AUTO_PINGER_DEFAULT_REGION, AUTO_PINGER_US_SERVER_IDS, getAutoPingerRegionLabel, getAutoPingerRegions, getAutoPingerWorkerRegion, getAutoPingerWorkerRegions, isAutoPingerUsServer, normalizeAutoPingerRegion } from "./regions.js";
export async function runSugaWorker({ env = process.env, logger = console } = {}) {
  const region = getAutoPingerWorkerRegion(env);
  const regions = getAutoPingerWorkerRegions(env);
  const stop = new AbortController();
  const handleStop = () => stop.abort();
  process.once("SIGINT", handleStop);
  process.once("SIGTERM", handleStop);
  let healthServer;
  let healthReportTimer;
  let store;
  try {
    // A worker always reports its own process usage; the siblings and Telegram
    // share the same Render service cgroup but must never be folded into it.
    const sampleResources = createAutoPingerProcessResourceSampler();
    healthServer = createAutoPingerHealthServer({
      env: { ...env, AUTO_PINGER_REGION: region },
      logger,
      sampleResources,
    });
    if (healthServer) await healthServer.listen();

    if (typeof process.send === "function") {
      let sampling = false;
      const reportWorkerHealth = async () => {
        if (sampling) return;
        sampling = true;
        let usage = { cpuPercent: null, memoryPercent: null };
        try { usage = await sampleResources(); }
        catch { /* Preserve health identity when process metrics are temporarily unavailable. */ }
        const sampledAt = Date.now();
        try {
          for (const healthRegion of regions) {
            try {
              process.send({
                type: "auto-pinger-worker-health",
                region: healthRegion,
                cpuPercent: usage?.cpuPercent,
                memoryPercent: usage?.memoryPercent,
                sampledAt,
              });
            } catch { /* Health reporting must never stop the scheduler. */ }
          }
        } finally { sampling = false; }
      };
      await reportWorkerHealth();
      healthReportTimer = setInterval(() => { void reportWorkerHealth(); }, AUTO_PINGER_HEALTH_REPORT_INTERVAL_MS);
      healthReportTimer.unref?.();
    }

    const storageLogger = {
      warn(...args) {
        const message = String(args[0] || "").replace(/^\[suga storage\]\s*/, "");
        logger?.warn?.(`[${region}-auto-pinger] ${message}`, ...args.slice(1));
      },
    };
    store = createAutoPingerStore({ logger: storageLogger });
    const scheduler = createSugaScheduler({ env, store, logger });
    return await scheduler.run({ signal: stop.signal });
  } finally {
    clearInterval(healthReportTimer);
    process.removeListener("SIGINT", handleStop);
    process.removeListener("SIGTERM", handleStop);
    await Promise.allSettled([store?.close?.(), healthServer?.close?.()]);
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (invokedPath && invokedPath === import.meta.url) {
  runSugaWorker().catch(error => {
    // Only classify the failure. Never serialize the raw URL, message, or stack.
    console.error(`[${getAutoPingerWorkerRegion(process.env)}-auto-pinger] ${JSON.stringify({
      event: "worker-exited",
      name: String(error?.name || "Error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48),
      code: String(error?.code || "unknown").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 36) || "unknown",
    })}`);
    process.exitCode = 1;
  });
}
