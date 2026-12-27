import test from "node:test";
import assert from "node:assert/strict";
import {
  clearPresenceSnapshotRequestCacheForTests,
  PRESENCE_REQUEST_CACHE_TTL_MS,
  PRESENCE_SERVICES,
  readPresenceSnapshot,
} from "../functions/_lib/presence.js";
import { DB_POOL_IDLE_TIMEOUT_MS, DB_SERVER_IDLE_SESSION_TIMEOUT_SECONDS } from "../functions/_lib/db.js";
import { getPostgresPoolRegistry } from "../functions/_lib/postgres-pools.js";

const databaseUrl = "postgres://presence-cache-test.example/public-aggregate";
const baseServices = { devtools: 0, aichat: 0, chat: 0, cloudphone: 0, productions: 0, nish1: 0 };
const snapshot = {
  totalVisits: 82,
  liveNow: 4,
  services: { ...baseServices, aichat: 2, chat: 2 },
  serviceVisits: Object.fromEntries(PRESENCE_SERVICES.map(service => [service, 0])),
  productionCounts: {},
  productionVisits: {},
};

test("public homepage reads share one warm-isolate database connection for the aggregate cache window", async () => {
  const registry = getPostgresPoolRegistry("server");
  const previousPool = registry.get(databaseUrl);
  let connections = 0;
  let releases = 0;
  let aggregateReads = 0;
  const client = {
    async query(sql) {
      const normalized = String(sql).replace(/\s+/g, " ").trim().toLowerCase();
      if (normalized.startsWith("select snapshot, observed_at")) {
        aggregateReads++;
        return { rows: [{ snapshot, observed_at: new Date(Date.UTC(2026, 11, 12, 12)), age_seconds: 0 }] };
      }
      return { rows: [] };
    },
    release() { releases++; },
  };
  registry.set(databaseUrl, {
    on() {},
    async connect() { connections++; return client; },
    async end() {},
  });
  clearPresenceSnapshotRequestCacheForTests();
  try {
    const context = { env: { DATABASE_URL: databaseUrl }, trustedVercelProxy: true };
    const first = await readPresenceSnapshot(context);
    const second = await readPresenceSnapshot(context);
    assert.deepEqual(second, first);
    assert.equal(first.totalVisits, 82);
    assert.equal(connections, 1, "the repeated visitor/page request reuses the local snapshot instead of opening another DB client");
    assert.equal(releases, 1, "the one borrowed client is returned promptly after the transaction");
    assert.equal(aggregateReads, 1);
    assert.equal(PRESENCE_REQUEST_CACHE_TTL_MS, 10_000);
  } finally {
    clearPresenceSnapshotRequestCacheForTests();
    registry.delete(databaseUrl);
    if (previousPool) registry.set(databaseUrl, previousPool);
  }
});

test("website-facing PostgreSQL pools expire idle sockets quickly with a server-side timeout backstop", () => {
  assert.equal(DB_POOL_IDLE_TIMEOUT_MS, 1_000);
  assert.equal(DB_SERVER_IDLE_SESSION_TIMEOUT_SECONDS, 5);
});
