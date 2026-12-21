import { pathToFileURL } from "node:url";
import { createAutoPingerStore } from "./storage.js";
import { createSugaScheduler } from "./scheduler.js";
import { createAutoPingerHealthServer } from "./health.mjs";
import { createAutoPingerPublicProxyPool } from "./free-proxy-sources.js";
import { getAutoPingerWorkerRegion } from "./regions.js";

export { createSugaScheduler, sugaConfig } from "./scheduler.js";
export { createAutoPingerStore, discoverAutoPingerDatabase } from "./storage.js";
export { AUTO_PINGER_HEALTH_PATHS, createAutoPingerHealthServer } from "./health.mjs";
export { createAutoPingerResourceSampler } from "./telegram-bot/src/resourceMetrics.js";
export { AutoPingerTargetError, parsePublicHttpUrl, parsePublicIcmpHost, pingIcmpTarget, pingTarget, probeAutoPingerHealth, probeAutoPingerMetrics, resolvePublicHost, validateIcmpTarget, validateTargetUrl } from "./security.js";
export { AUTO_PINGER_DEFAULT_REGION, getAutoPingerProxyRegion, getAutoPingerRegionLabel, getAutoPingerRegions, getAutoPingerWorkerRegion, isAutoPingerProxyRegion, normalizeAutoPingerRegion } from "./regions.js";
export {
  AUTO_PINGER_MAX_PROXY_URLS_PER_REGION,
  createHttpProxyAgent,
  createOxylabsProxyAgent,
  createRegionalProxyFailover,
  getAutoPingerProxyRegions,
  getAutoPingerProxyUrls,
  getOxylabsProxyRegions,
  getOxylabsProxyUrl,
  isAutoPingerPublicProxyFeedsEnabled,
  parseAutoPingerProxyUrl,
  parseAutoPingerPublicProxyUrl,
} from "./regional-proxy.js";
export {
  AUTO_PINGER_PUBLIC_PROXY_FEED_PROVIDERS,
  createAutoPingerPublicProxyPool,
  parseFreeProxyWorldFeed,
  parseGeonodeFeed,
  parseIPLocateFeed,
  parseIproyalFeed,
  parseProxyScrapeFeed,
  parseProxyWingFeed,
  parseSpysOneFeed,
} from "./free-proxy-sources.js";

export async function runSugaWorker({ env = process.env, logger = console } = {}) {
  const region = getAutoPingerWorkerRegion(env);
  const stop = new AbortController();
  const handleStop = () => stop.abort();
  process.once("SIGINT", handleStop);
  process.once("SIGTERM", handleStop);
  let healthServer;
  let store;
  try {
    healthServer = createAutoPingerHealthServer({ env, logger });
    if (healthServer) await healthServer.listen();
    const storageLogger = {
      warn(...args) {
        const message = String(args[0] || "").replace(/^\[suga storage\]\s*/, "");
        logger?.warn?.(`[${region}-auto-pinger] ${message}`, ...args.slice(1));
      },
    };
    store = createAutoPingerStore({ logger: storageLogger });
    const publicProxyPool = createAutoPingerPublicProxyPool({
      env,
      onRefresh: summary => {
        const fields = {
          event: "public-proxy-pool-refreshed",
          region: summary.region,
          sourceCount: summary.sourceCount,
          listedCandidateCount: summary.listedCandidateCount,
          countryVerifiedCandidateCount: summary.countryVerifiedCandidateCount,
        };
        logger?.info?.(`[${region}-auto-pinger] ${JSON.stringify(fields)}`);
      },
    });
    const scheduler = createSugaScheduler({ env, store, logger, publicProxyPool });
    return await scheduler.run({ signal: stop.signal });
  } finally {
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
