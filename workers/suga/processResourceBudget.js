import { createAutoPingerProcessResourceSampler } from "./telegram-bot/src/resourceMetrics.js";

const DEFAULT_CPU_THRESHOLD_PERCENT = 10;
const DEFAULT_MEMORY_THRESHOLD_MB = 50;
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
 * Samples this Node process only; it never reads shared cgroup usage as if it
 * belonged to this worker. Thresholds pause new queue claims, not the OS.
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
  const memoryThresholdBytes = parseThreshold(
    env.AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB,
    DEFAULT_MEMORY_THRESHOLD_MB,
    1,
    MAX_MEMORY_THRESHOLD_MB,
    "AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB",
  ) * BYTES_PER_MB;

  return Object.freeze({
    async check() {
      let usage;
      try { usage = await sampleResources(); }
      catch { return { allowed: true, reason: null }; }

      const processRssBytes = Number(usage?.processRssBytes);
      if (Number.isSafeInteger(processRssBytes) && processRssBytes >= memoryThresholdBytes) {
        return { allowed: false, reason: "memory" };
      }
      const cpuPercent = Number(usage?.cpuPercent);
      if (Number.isFinite(cpuPercent) && cpuPercent >= cpuThresholdPercent) {
        return { allowed: false, reason: "cpu" };
      }
      return { allowed: true, reason: null };
    },
  });
}
