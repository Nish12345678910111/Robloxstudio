import { pathToFileURL } from "node:url";
import { createAutoPingerStore } from "./storage.js";
import { createSugaScheduler } from "./scheduler.js";

export { createSugaScheduler, sugaConfig } from "./scheduler.js";
export { createAutoPingerStore, discoverAutoPingerDatabase } from "./storage.js";
export { AutoPingerTargetError, parsePublicHttpUrl, parsePublicIcmpHost, pingIcmpTarget, pingTarget, probeAutoPingerHealth, resolvePublicHost, validateIcmpTarget, validateTargetUrl } from "./security.js";
export { AUTO_PINGER_DEFAULT_REGION, getAutoPingerRegionLabel, getAutoPingerRegions, getAutoPingerWorkerRegion, normalizeAutoPingerRegion } from "./regions.js";

export async function runSugaWorker({ env = process.env, logger = console } = {}) {
  const store = createAutoPingerStore({ logger });
  const scheduler = createSugaScheduler({ env, store, logger });
  const stop = new AbortController();
  const handleStop = () => stop.abort();
  process.once("SIGINT", handleStop);
  process.once("SIGTERM", handleStop);
  try { return await scheduler.run({ signal: stop.signal }); }
  finally {
    process.removeListener("SIGINT", handleStop);
    process.removeListener("SIGTERM", handleStop);
    await store.close();
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (invokedPath && invokedPath === import.meta.url) {
  runSugaWorker().catch(error => {
    // Only classify the failure. Never serialize the raw URL, message, or stack.
    console.error(`[suga] ${JSON.stringify({
      event: "worker-exited",
      name: String(error?.name || "Error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48),
      code: String(error?.code || "unknown").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 36) || "unknown",
    })}`);
    process.exitCode = 1;
  });
}
