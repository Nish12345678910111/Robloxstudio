import test from "node:test";
import assert from "node:assert/strict";
import { createPublicPresenceSnapshotHandler } from "../app/api/public-presence-snapshot/route.js";
import { PRODUCTION_PRESENCE_SLUGS } from "../cloudflare-pages/src/shared/production-presence-registry.js";

const now = Date.UTC(2026, 11, 12, 12, 0, 0);
const services = { devtools: 1, aichat: 2, chat: 3, cloudphone: 4, productions: 5, nish1: 6 };
const serviceVisits = { home: 10, ...services };
const countsByProduction = Object.fromEntries(PRODUCTION_PRESENCE_SLUGS.map((slug, index) => [slug, index + 1]));

function snapshot(overrides = {}) {
  return {
    totalVisits: 125,
    liveNow: 7,
    services,
    serviceVisits,
    productionCounts: countsByProduction,
    productionVisits: countsByProduction,
    observedAt: new Date(now - 2_000).toISOString(),
    sessionWindowSeconds: 45,
    ...overrides,
  };
}

test("Vercel homepage telemetry returns only a timestamped aggregate and schedules recovery", async () => {
  const env = { AIVEN_DATABASE_URL: "private database configuration" };
  const scheduled = [];
  const resolved = [];
  let readArgs;
  const handler = createPublicPresenceSnapshotHandler({
    env,
    now: () => now,
    readSnapshotImpl: async (...args) => { readArgs = args; return snapshot({ visitor: "private session detail" }); },
    scheduleImpl: task => scheduled.push(task),
    resolveImpl: async (...args) => resolved.push(args),
    reportImpl: async () => assert.fail("a successful snapshot must not report an outage"),
  });

  const response = await handler();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /s-maxage=10/);
  assert.deepEqual(readArgs[0], { env, trustedVercelProxy: true });
  const result = await response.json();
  assert.equal(result.totalVisits, 125);
  assert.equal(result.liveNow, 7);
  assert.equal(result.services.nish1, 6);
  assert.equal(result.serviceVisits.home, 10);
  assert.equal(result.productionCounts[PRODUCTION_PRESENCE_SLUGS[0]], 1);
  assert.equal(result.observedAt, new Date(now - 2_000).toISOString());
  assert.equal(result.sessionWindowSeconds, 45);
  assert.equal("visitor" in result, false);
  assert.doesNotMatch(JSON.stringify(result), /private session|private database|AIVEN_DATABASE_URL/);
  assert.equal(scheduled.length, 1);
  await scheduled.shift()();
  assert.deepEqual(resolved, [["telemetry", "service_unavailable", env]]);
});

test("invalid service counts fail closed instead of being silently reported as zero", async () => {
  const scheduled = [];
  let reports = 0;
  const handler = createPublicPresenceSnapshotHandler({
    env: {},
    now: () => now,
    readSnapshotImpl: async () => snapshot({ services: { ...services, chat: -1 } }),
    scheduleImpl: task => scheduled.push(task),
    reportImpl: async () => { reports++; },
    logger: { warn() {} },
  });

  const response = await handler();
  assert.equal(response.status, 503);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.deepEqual(await response.json(), { error: "Live telemetry is temporarily unavailable." });
  await scheduled.shift()();
  assert.equal(reports, 1);
});

test("unavailable and stale Vercel snapshots stay uncacheable and report telemetry downtime", async () => {
  const scheduled = [];
  const reports = [];
  const logs = [];
  const failure = createPublicPresenceSnapshotHandler({
    env: {},
    now: () => now,
    readSnapshotImpl: async () => { throw Object.assign(new Error("password=private; database host hidden"), { code: "ENOTFOUND" }); },
    scheduleImpl: task => scheduled.push(task),
    reportImpl: async (...args) => reports.push(args),
    resolveImpl: async () => assert.fail("failed telemetry must not be marked recovered"),
    logger: { warn: (...args) => logs.push(args) },
  });
  const failedResponse = await failure();
  assert.equal(failedResponse.status, 503);
  assert.match(failedResponse.headers.get("cache-control"), /no-store/);
  assert.deepEqual(await failedResponse.json(), { error: "Live telemetry is temporarily unavailable." });
  assert.deepEqual(logs.map(([line]) => JSON.parse(line.replace(/^\[nish telemetry\] /, ""))), [
    { event: "snapshot-read-failed", name: "Error", code: "ENOTFOUND" },
  ]);
  assert.doesNotMatch(JSON.stringify(logs), /password=private|database host/);
  assert.equal(scheduled.length, 1);
  await scheduled.shift()();
  assert.deepEqual(reports, [["telemetry", "service_unavailable", {}]]);

  const staleLogs = [];
  const staleScheduled = [];
  const stale = createPublicPresenceSnapshotHandler({
    env: {},
    now: () => now,
    readSnapshotImpl: async () => snapshot({ observedAt: new Date(now - 91_000).toISOString() }),
    scheduleImpl: task => staleScheduled.push(task),
    reportImpl: async () => {},
    logger: { warn: (...args) => staleLogs.push(args) },
  });
  const staleResponse = await stale();
  assert.equal(staleResponse.status, 503);
  assert.match(staleResponse.headers.get("cache-control"), /no-store/);
  assert.deepEqual(staleLogs.map(([line]) => JSON.parse(line.replace(/^\[nish telemetry\] /, ""))), [
    { event: "snapshot-unavailable", code: "PRESENCE_SNAPSHOT_NOT_READY" },
  ]);
  assert.equal(staleScheduled.length, 1);
});
