import { createAutoPingerProcessResourceSampler } from "./telegram-bot/src/resourceMetrics.js";

const DEFAULT_CPU_THRESHOLD_PERCENT = 10;
const DEFAULT_CONTAINER_MEMORY_THRESHOLD_PERCENT = 90;
const DEFAULT_MEMORY_THRESHOLD_MB = 128;
const MIN_FALLBACK_MEMORY_THRESHOLD_MB = 128;
const MAX_MEMORY_THRESHOLD_MB = 1_048_576;
const BYTES_PER_MB = 1_000_000;

function parseThreshold(value, fallback, minimum, maximum, name) {
  if (value == null || String(value).trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }
  return parsed;
}

/**
 * Per-child soft admission control for an Auto Pinger scheduler process.
 * Samples this Node process only; it never reads host-wide process listings.
 * CPU uses this process's usage delta. Memory pauses are driven first by the
 * shared cgroup's real allocation usage; the legacy per-process RSS-growth
 * limit is a conservative fallback only when the cgroup denominator is absent.
 * Thresholds pause new queue claims, not the OS or already-running work.
 */
export function createAutoPingerProcessResourceBudget({
  env = process.env,
  sampleResources = createAutoPingerProcessResourceSampler({ includeProcessRssBytes: true }),
} = {}) {
  const cpuThresholdPercent = parseThreshold(
    env.AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT,
    DEFAULT_CPU_THRESHOLD_PERCENT,
    1,
    100,
    "AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT",
  );
  const containerMemoryThresholdPercent = parseThreshold(
    env.AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT,
    DEFAULT_CONTAINER_MEMORY_THRESHOLD_PERCENT,
    50,
    100,
    "AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT",
  );
  // Older deployments may still set this to 50 MB. Clamp the fallback upward so
  // ordinary Node warm-up or a small allocation burst cannot stop a worker.
  const configuredMemoryThresholdMb = parseThreshold(
    env.AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB,
    DEFAULT_MEMORY_THRESHOLD_MB,
    1,
    MAX_MEMORY_THRESHOLD_MB,
    "AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB",
  );
  const memoryThresholdMb = Math.max(MIN_FALLBACK_MEMORY_THRESHOLD_MB, configuredMemoryThresholdMb);
  const memoryThresholdBytes = memoryThresholdMb * BYTES_PER_MB;
  let initialProcessRssBytes = null;

  return Object.freeze({
    async check() {
      let usage;
      try { usage = await sampleResources(); }
      catch { return { allowed: true, reason: null }; }

      const processRssBytes = Number.isSafeInteger(usage?.processRssBytes) && usage.processRssBytes >= 0
        ? usage.processRssBytes
        : null;
      if (processRssBytes != null) initialProcessRssBytes ??= processRssBytes;

      const containerMemoryPercent = usage?.containerMemoryPercent == null ? Number.NaN : Number(usage.containerMemoryPercent);
      if (Number.isFinite(containerMemoryPercent) && containerMemoryPercent >= 0 && containerMemoryPercent <= 100) {
        if (containerMemoryPercent >= containerMemoryThresholdPercent) {
          return {
            allowed: false,
            reason: "memory",
            resourceMetrics: {
              containerMemoryPercent: Math.round(containerMemoryPercent * 10) / 10,
              containerMemoryThresholdPercent,
              ...(usage?.memoryPercent != null && Number.isFinite(Number(usage.memoryPercent)) ? {
                processMemoryPercent: Math.round(Number(usage.memoryPercent) * 10) / 10,
              } : {}),
            },
          };
        }
        // The cgroup value already includes every worker and the Telegram child;
        // do not mistake one process's normal RSS growth for service pressure.
        return checkCpu(usage, cpuThresholdPercent);
      }

      if (processRssBytes != null) {
        const rssGrowthBytes = processRssBytes - initialProcessRssBytes;
        if (rssGrowthBytes >= memoryThresholdBytes) {
          const toMegabytes = bytes => Math.round((bytes / BYTES_PER_MB) * 10) / 10;
          return {
            allowed: false,
            reason: "memory",
            resourceMetrics: {
              processRssMb: toMegabytes(processRssBytes),
              baselineRssMb: toMegabytes(initialProcessRssBytes),
              rssGrowthMb: toMegabytes(rssGrowthBytes),
              rssThresholdMb: memoryThresholdMb,
            },
          };
        }
      }
      return checkCpu(usage, cpuThresholdPercent);
    },
  });
}

function checkCpu(usage, cpuThresholdPercent) {
  const cpuPercent = usage?.cpuPercent == null ? Number.NaN : Number(usage.cpuPercent);
  if (Number.isFinite(cpuPercent) && cpuPercent >= cpuThresholdPercent) return { allowed: false, reason: "cpu" };
  return { allowed: true, reason: null };
}
