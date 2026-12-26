import { readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";

const CPU_V2_PATHS = {
  quota: "/sys/fs/cgroup/cpu.max",
  stats: "/sys/fs/cgroup/cpu.stat",
};
const MEMORY_V2_PATHS = {
  current: "/sys/fs/cgroup/memory.current",
  limit: "/sys/fs/cgroup/memory.max",
};
const CPU_V1_PATHS = {
  quota: ["/sys/fs/cgroup/cpu/cpu.cfs_quota_us", "/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_quota_us"],
  period: ["/sys/fs/cgroup/cpu/cpu.cfs_period_us", "/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_period_us"],
  usage: ["/sys/fs/cgroup/cpuacct/cpuacct.usage", "/sys/fs/cgroup/cpu,cpuacct/cpuacct.usage"],
};
const MEMORY_V1_PATHS = {
  current: ["/sys/fs/cgroup/memory/memory.usage_in_bytes"],
  limit: ["/sys/fs/cgroup/memory/memory.limit_in_bytes"],
};
const MAX_UNLIMITED_MEMORY_BYTES = 1n << 60n;

function parseInteger(value) {
  const parsed = String(value ?? "").trim();
  if (!/^\d+$/.test(parsed)) return null;
  try { return BigInt(parsed); } catch { return null; }
}

function usageMicrosFromStat(value) {
  const line = String(value || "").split(/\r?\n/).find(entry => /^usage_usec\s+\d+$/.test(entry.trim()));
  if (line) return parseInteger(line.trim().split(/\s+/)[1]);
  const nanoLine = String(value || "").split(/\r?\n/).find(entry => /^usage_nsec\s+\d+$/.test(entry.trim()));
  const nanoseconds = nanoLine ? parseInteger(nanoLine.trim().split(/\s+/)[1]) : null;
  return nanoseconds == null ? null : nanoseconds / 1_000n;
}

async function readText(readFileImpl, path) {
  try { return String(await readFileImpl(path, "utf8")).trim(); }
  catch { return null; }
}

async function readFirstText(readFileImpl, paths) {
  for (const path of paths) {
    const value = await readText(readFileImpl, path);
    if (value != null) return value;
  }
  return null;
}

function parseV2CpuLimit(value, parallelism) {
  const [quotaText, periodText] = String(value || "").split(/\s+/);
  const period = parseInteger(periodText);
  if (!period || period <= 0n) return parallelism;
  if (quotaText === "max") return parallelism;
  const quota = parseInteger(quotaText);
  if (!quota || quota <= 0n) return null;
  return Number(quota) / Number(period);
}

function parseV1CpuLimit(quotaText, periodText, parallelism) {
  const quota = parseInteger(quotaText);
  const period = parseInteger(periodText);
  if (String(quotaText || "").trim() === "-1") return parallelism;
  if (!quota || !period || quota <= 0n || period <= 0n) return null;
  return Number(quota) / Number(period);
}

function boundedPercent(numerator, denominator) {
  if (numerator == null || denominator == null || numerator < 0n || denominator <= 0n) return null;
  const percent = Number(numerator) / Number(denominator) * 100;
  if (!Number.isFinite(percent)) return null;
  return Math.round(Math.min(100, Math.max(0, percent)) * 10) / 10;
}

async function readContainerSnapshot({ readFileImpl, parallelism }) {
  const [v2CpuLimit, v2CpuStats, v2MemoryCurrent, v2MemoryLimit] = await Promise.all([
    readText(readFileImpl, CPU_V2_PATHS.quota),
    readText(readFileImpl, CPU_V2_PATHS.stats),
    readText(readFileImpl, MEMORY_V2_PATHS.current),
    readText(readFileImpl, MEMORY_V2_PATHS.limit),
  ]);
  const v2CpuUsage = usageMicrosFromStat(v2CpuStats);
  let cpuUsageMicros = v2CpuUsage;
  let cpuLimitCores = v2CpuUsage == null ? null : parseV2CpuLimit(v2CpuLimit, parallelism);

  if (cpuUsageMicros == null) {
    const [v1Quota, v1Period, v1Usage] = await Promise.all([
      readFirstText(readFileImpl, CPU_V1_PATHS.quota),
      readFirstText(readFileImpl, CPU_V1_PATHS.period),
      readFirstText(readFileImpl, CPU_V1_PATHS.usage),
    ]);
    const usageNanos = parseInteger(v1Usage);
    if (usageNanos != null) {
      cpuUsageMicros = usageNanos / 1_000n;
      cpuLimitCores = parseV1CpuLimit(v1Quota, v1Period, parallelism);
    }
  }

  let memoryUsedBytes = parseInteger(v2MemoryCurrent);
  let memoryLimitBytes = parseInteger(v2MemoryLimit);
  if (memoryUsedBytes == null) {
    const [v1Current, v1Limit] = await Promise.all([
      readFirstText(readFileImpl, MEMORY_V1_PATHS.current),
      readFirstText(readFileImpl, MEMORY_V1_PATHS.limit),
    ]);
    memoryUsedBytes = parseInteger(v1Current);
    memoryLimitBytes = parseInteger(v1Limit);
  }
  if (memoryLimitBytes != null && memoryLimitBytes >= MAX_UNLIMITED_MEMORY_BYTES) memoryLimitBytes = null;
  if (String(v2MemoryLimit || "").trim() === "max") memoryLimitBytes = null;
  return { cpuUsageMicros, cpuLimitCores, memoryUsedBytes, memoryLimitBytes };
}

/**
 * Sample the containing cgroup, not host-wide process listings. Values remain
 * null when the runtime does not expose a reliable CPU or memory quota.
 */
export function createAutoPingerResourceSampler({
  readFileImpl = readFile,
  clock = Date.now,
  parallelismImpl = availableParallelism,
} = {}) {
  let previousCpu = null;
  return async function sampleAutoPingerResources() {
    let parallelism = 1;
    try {
      const count = Number(parallelismImpl());
      if (Number.isSafeInteger(count) && count > 0 && count <= 256) parallelism = count;
    } catch { /* A quota below can still provide a CPU denominator. */ }

    const snapshot = await readContainerSnapshot({ readFileImpl, parallelism });
    const now = Number(clock());
    let cpuPercent = null;
    if (Number.isFinite(now) && snapshot.cpuUsageMicros != null && Number.isFinite(snapshot.cpuLimitCores) && snapshot.cpuLimitCores > 0
        && previousCpu && now > previousCpu.at && snapshot.cpuUsageMicros >= previousCpu.usageMicros) {
      const elapsedMicros = BigInt(Math.round((now - previousCpu.at) * 1_000));
      const usedMicros = snapshot.cpuUsageMicros - previousCpu.usageMicros;
      if (elapsedMicros > 0n) {
        const percent = Number(usedMicros) / Number(elapsedMicros) / snapshot.cpuLimitCores * 100;
        if (Number.isFinite(percent)) cpuPercent = Math.round(Math.min(100, Math.max(0, percent)) * 10) / 10;
      }
    }
    if (Number.isFinite(now) && snapshot.cpuUsageMicros != null) {
      previousCpu = { at: now, usageMicros: snapshot.cpuUsageMicros };
    } else {
      previousCpu = null;
    }

    return Object.freeze({
      cpuPercent,
      memoryPercent: boundedPercent(snapshot.memoryUsedBytes, snapshot.memoryLimitBytes),
    });
  };
}

/**
 * Sample this Node worker process against the containing Suga service's cgroup
 * limits. The CPU/RAM values are process-specific shares of the one service's
 * allocation, not isolated container measurements.
 */
export function createAutoPingerProcessResourceSampler({
  processImpl = process,
  readFileImpl = readFile,
  clock = Date.now,
  parallelismImpl = availableParallelism,
  includeProcessRssBytes = false,
} = {}) {
  let previousCpu = null;
  return async function sampleAutoPingerProcessResources() {
    let parallelism = 1;
    try {
      const count = Number(parallelismImpl());
      if (Number.isSafeInteger(count) && count > 0 && count <= 256) parallelism = count;
    } catch { /* A cgroup quota can still provide the CPU denominator. */ }

    const snapshot = await readContainerSnapshot({ readFileImpl, parallelism });
    const now = Number(clock());
    let processCpuMicros = null;
    try {
      const usage = processImpl.cpuUsage();
      const total = Number(usage?.user) + Number(usage?.system);
      if (Number.isSafeInteger(total) && total >= 0) processCpuMicros = BigInt(total);
    } catch { /* CPU remains unavailable without a trustworthy process counter. */ }

    let cpuPercent = null;
    if (Number.isFinite(now) && processCpuMicros != null
        && Number.isFinite(snapshot.cpuLimitCores) && snapshot.cpuLimitCores > 0
        && previousCpu && now > previousCpu.at && processCpuMicros >= previousCpu.usageMicros) {
      const elapsedMicros = BigInt(Math.round((now - previousCpu.at) * 1_000));
      const usedMicros = processCpuMicros - previousCpu.usageMicros;
      if (elapsedMicros > 0n) {
        const percent = Number(usedMicros) / Number(elapsedMicros) / snapshot.cpuLimitCores * 100;
        if (Number.isFinite(percent)) cpuPercent = Math.round(Math.min(100, Math.max(0, percent)) * 10) / 10;
      }
    }
    previousCpu = Number.isFinite(now) && processCpuMicros != null
      ? { at: now, usageMicros: processCpuMicros }
      : null;

    let rssBytes = null;
    try {
      const rss = Number(processImpl.memoryUsage()?.rss);
      if (Number.isSafeInteger(rss) && rss >= 0) rssBytes = BigInt(rss);
    } catch { /* RAM remains unavailable without a process RSS snapshot. */ }

    return Object.freeze({
      cpuPercent,
      memoryPercent: boundedPercent(rssBytes, snapshot.memoryLimitBytes),
      ...(includeProcessRssBytes ? {
        processRssBytes: rssBytes != null && rssBytes <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rssBytes) : null,
        containerMemoryPercent: boundedPercent(snapshot.memoryUsedBytes, snapshot.memoryLimitBytes),
      } : {}),
    });
  };
}
