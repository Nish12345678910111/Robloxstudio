import test from "node:test";
import assert from "node:assert/strict";
import { createAutoPingerProcessResourceBudget } from "../workers/suga/processResourceBudget.js";
import { createSugaScheduler } from "../workers/suga/scheduler.js";
import { createAutoPingerProcessResourceSampler } from "../services/nish-ai-telegramme/src/resourceMetrics.js";

const MB = 1_000_000;

test("each Auto Pinger process applies its CPU threshold and pauses only for shared cgroup pressure", async () => {
  const snapshots = [
    [
      { cpuPercent: 9.9, processRssBytes: 80 * MB, memoryPercent: 16, containerMemoryPercent: 55 },
      { cpuPercent: 9.9, processRssBytes: 180 * MB, memoryPercent: 36, containerMemoryPercent: 70 },
    ],
    [
      { cpuPercent: 10, processRssBytes: 60 * MB, memoryPercent: 12, containerMemoryPercent: 50 },
      { cpuPercent: 1, processRssBytes: 60 * MB, memoryPercent: 12, containerMemoryPercent: 50 },
    ],
    [
      { cpuPercent: 3, processRssBytes: 100 * MB, memoryPercent: 20, containerMemoryPercent: 91 },
      { cpuPercent: 3, processRssBytes: 150 * MB, memoryPercent: 30, containerMemoryPercent: 89 },
    ],
  ];
  const positions = [0, 0, 0];
  const budgets = snapshots.map((sequence, index) => createAutoPingerProcessResourceBudget({
    env: {},
    sampleResources: async () => sequence[Math.min(positions[index]++, sequence.length - 1)],
  }));

  assert.deepEqual(await budgets[0].check(), { allowed: true, reason: null });
  assert.deepEqual(await budgets[1].check(), { allowed: false, reason: "cpu" });
  assert.deepEqual(await budgets[2].check(), {
    allowed: false,
    reason: "memory",
    resourceMetrics: { containerMemoryPercent: 91, containerMemoryThresholdPercent: 90, processMemoryPercent: 20 },
  }, "only actual shared-container pressure reaches the memory admission threshold");

  assert.deepEqual(await budgets[0].check(), { allowed: true, reason: null }, "normal process RSS growth does not pause a worker when cgroup headroom is available");
  assert.deepEqual(await budgets[1].check(), { allowed: true, reason: null }, "the CPU threshold recovers for the process whose own usage fell");
  assert.deepEqual(await budgets[2].check(), { allowed: true, reason: null }, "a container below the configured memory threshold resumes");
});

test("the process sampler reports each child's CPU delta and RSS without using cgroup-wide usage as a worker value", async () => {
  let now = 1_000;
  let cpuMicros = 1_000_000;
  let rssBytes = 50 * MB;
  const processImpl = {
    cpuUsage: () => ({ user: cpuMicros, system: 0 }),
    memoryUsage: () => ({ rss: rssBytes }),
  };
  const readFileImpl = async path => {
    if (path === "/sys/fs/cgroup/cpu.max") return "100000 100000";
    if (path === "/sys/fs/cgroup/cpu.stat") return "usage_usec 990000000";
    if (path === "/sys/fs/cgroup/memory.current") return "900000000";
    if (path === "/sys/fs/cgroup/memory.max") return "1000000000";
    throw Object.assign(new Error("missing cgroup file"), { code: "ENOENT" });
  };
  const sampler = createAutoPingerProcessResourceSampler({
    processImpl,
    readFileImpl,
    clock: () => now,
    parallelismImpl: () => 1,
    includeProcessRssBytes: true,
  });
  assert.deepEqual(await sampler(), { cpuPercent: null, memoryPercent: 5, processRssBytes: 50 * MB, containerMemoryPercent: 90 });
  now += 1_000;
  cpuMicros += 100_000;
  rssBytes = 60 * MB;
  assert.deepEqual(await sampler(), { cpuPercent: 10, memoryPercent: 6, processRssBytes: 60 * MB, containerMemoryPercent: 90 });
});

test("the scheduler awaits its own worker admission check before touching the queue", async () => {
  let usage = { cpuPercent: 10.1, processRssBytes: 80 * MB, containerMemoryPercent: 89 };
  let databaseReads = 0;
  let claims = 0;
  const budget = createAutoPingerProcessResourceBudget({ env: {}, sampleResources: async () => usage });
  const scheduler = createSugaScheduler({
    env: { AUTO_PINGER_REGION: "us" },
    budget,
    store: {
      discoverDatabase: () => { databaseReads++; return null; },
      claimDueMonitors: async () => { claims++; return []; },
    },
    logger: { info() {}, warn() {} },
  });

  assert.deepEqual(await scheduler.tick(), { skipped: true, reason: "cpu", scannedDatabases: 0, claimed: 0, completed: 0 });
  usage = { cpuPercent: 2, processRssBytes: 130 * MB, memoryPercent: 26, containerMemoryPercent: 91 };
  assert.deepEqual(await scheduler.tick(), {
    skipped: true,
    reason: "memory",
    resourceMetrics: { containerMemoryPercent: 91, containerMemoryThresholdPercent: 90, processMemoryPercent: 26 },
    scannedDatabases: 0,
    claimed: 0,
    completed: 0,
  });
  assert.equal(databaseReads, 0, "soft admission pause happens before queue/database work");
  assert.equal(claims, 0);
  usage = { cpuPercent: 2, processRssBytes: 160 * MB, memoryPercent: 32, containerMemoryPercent: 89 };
  assert.deepEqual(await scheduler.tick(), { skipped: false, scannedDatabases: 0, claimed: 0, completed: 0 });
  assert.equal(databaseReads, 1, "a worker resumes queue discovery after shared memory pressure clears");
});

test("resource thresholds are configurable, legacy RSS limits are clamped, and sensor failures stay fail-open", async () => {
  const sampled = [];
  const initialRss = 60 * MB;
  let processRssBytes = initialRss;
  let containerMemoryPercent = 79;
  const budget = createAutoPingerProcessResourceBudget({
    env: {
      AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT: "15",
      AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB: "60",
      AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT: "80",
    },
    sampleResources: async () => ({ cpuPercent: 14.9, processRssBytes, containerMemoryPercent }),
  });
  assert.deepEqual(await budget.check(), { allowed: true, reason: null });
  containerMemoryPercent = 80;
  assert.deepEqual(await budget.check(), {
    allowed: false,
    reason: "memory",
    resourceMetrics: { containerMemoryPercent: 80, containerMemoryThresholdPercent: 80 },
  }, "the configured shared-container threshold is honored");
  containerMemoryPercent = null;
  processRssBytes = initialRss + 127 * MB;
  assert.deepEqual(await budget.check(), { allowed: true, reason: null }, "normal RSS growth below the safe fallback floor does not pause a worker");
  processRssBytes = initialRss + 128 * MB;
  assert.deepEqual(await budget.check(), {
    allowed: false,
    reason: "memory",
    resourceMetrics: { processRssMb: 188, baselineRssMb: 60, rssGrowthMb: 128, rssThresholdMb: 128 },
  }, "a configured legacy threshold below 128 MB is clamped to avoid false positives");

  const unavailable = createAutoPingerProcessResourceBudget({
    env: {},
    sampleResources: async () => { sampled.push(true); throw new Error("private sampling detail"); },
  });
  assert.deepEqual(await unavailable.check(), { allowed: true, reason: null });
  assert.deepEqual(sampled, [true]);
  assert.throws(() => createAutoPingerProcessResourceBudget({
    env: { AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT: "0" },
    sampleResources: async () => ({}),
  }), /AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT must be an integer between 1 and 100/);
  assert.throws(() => createAutoPingerProcessResourceBudget({
    env: { AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB: "not-a-number" },
    sampleResources: async () => ({}),
  }), /AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB must be an integer between 1 and 1048576/);
});
