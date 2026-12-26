import test from "node:test";
import assert from "node:assert/strict";
import { createAutoPingerProcessResourceBudget } from "../workers/suga/processResourceBudget.js";
import { createSugaScheduler } from "../workers/suga/scheduler.js";
import { createAutoPingerProcessResourceSampler } from "../services/nish-ai-telegramme/src/resourceMetrics.js";

const MB = 1_000_000;

test("each Auto Pinger process applies independent CPU and incremental RSS soft thresholds", async () => {
  const snapshots = [
    [
      { cpuPercent: 9.9, processRssBytes: 80 * MB },
      { cpuPercent: 9.9, processRssBytes: 130 * MB },
    ],
    [
      { cpuPercent: 10, processRssBytes: 60 * MB },
      { cpuPercent: 1, processRssBytes: 60 * MB },
    ],
    [
      { cpuPercent: 3, processRssBytes: 100 * MB },
      { cpuPercent: 3, processRssBytes: 150 * MB },
      { cpuPercent: 3, processRssBytes: 149 * MB },
    ],
  ];
  const positions = [0, 0, 0];
  const budgets = snapshots.map((sequence, index) => createAutoPingerProcessResourceBudget({
    env: {},
    sampleResources: async () => sequence[Math.min(positions[index]++, sequence.length - 1)],
  }));

  assert.deepEqual(await budgets[0].check(), { allowed: true, reason: null }, "an initial Node RSS baseline above 50 MB does not block startup");
  assert.deepEqual(await budgets[1].check(), { allowed: false, reason: "cpu" });
  assert.deepEqual(await budgets[2].check(), { allowed: true, reason: null });

  assert.deepEqual(await budgets[0].check(), {
    allowed: false,
    reason: "memory",
    resourceMetrics: { processRssMb: 130, baselineRssMb: 80, rssGrowthMb: 50, rssThresholdMb: 50 },
  }, "50 MB of growth pauses only that worker and reports its measured RSS delta");
  assert.deepEqual(await budgets[1].check(), { allowed: true, reason: null }, "the CPU threshold recovers for the process whose own usage fell");
  assert.deepEqual(await budgets[2].check(), {
    allowed: false,
    reason: "memory",
    resourceMetrics: { processRssMb: 150, baselineRssMb: 100, rssGrowthMb: 50, rssThresholdMb: 50 },
  });
  assert.deepEqual(await budgets[2].check(), { allowed: true, reason: null }, "a process below its RSS growth allowance resumes");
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
  assert.deepEqual(await sampler(), { cpuPercent: null, memoryPercent: 5, processRssBytes: 50 * MB });
  now += 1_000;
  cpuMicros += 100_000;
  rssBytes = 60 * MB;
  assert.deepEqual(await sampler(), { cpuPercent: 10, memoryPercent: 6, processRssBytes: 60 * MB });
});

test("the scheduler awaits its own worker admission check before touching the queue", async () => {
  let usage = { cpuPercent: 10.1, processRssBytes: 80 * MB };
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
  usage = { cpuPercent: 2, processRssBytes: 130 * MB };
  assert.deepEqual(await scheduler.tick(), {
    skipped: true,
    reason: "memory",
    resourceMetrics: { processRssMb: 130, baselineRssMb: 80, rssGrowthMb: 50, rssThresholdMb: 50 },
    scannedDatabases: 0,
    claimed: 0,
    completed: 0,
  });
  assert.equal(databaseReads, 0, "soft admission pause happens before queue/database work");
  assert.equal(claims, 0);
  usage = { cpuPercent: 2, processRssBytes: 129 * MB };
  assert.deepEqual(await scheduler.tick(), { skipped: false, scannedDatabases: 0, claimed: 0, completed: 0 });
  assert.equal(databaseReads, 1, "a worker whose RSS growth is below its 50 MB allowance resumes queue discovery");
});

test("process admission thresholds are configurable and sensor failures do not invent host usage", async () => {
  const sampled = [];
  let processRssBytes = 59_999_999;
  const budget = createAutoPingerProcessResourceBudget({
    env: {
      AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT: "15",
      AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB: "60",
    },
    sampleResources: async () => ({ cpuPercent: 14.9, processRssBytes }),
  });
  assert.deepEqual(await budget.check(), { allowed: true, reason: null });
  processRssBytes += 60 * MB;
  assert.deepEqual(await budget.check(), {
    allowed: false,
    reason: "memory",
    resourceMetrics: { processRssMb: 120, baselineRssMb: 60, rssGrowthMb: 60, rssThresholdMb: 60 },
  }, "the configured incremental allowance is honored and logged with its effective threshold");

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
