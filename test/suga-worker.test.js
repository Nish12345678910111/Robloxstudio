import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  AutoPingerTargetError,
  createPublicLookup,
  isPublicAddress,
  parsePublicHttpUrl,
  pingTarget,
  resolvePublicHost,
  validateTargetUrl,
} from "../workers/suga/security.js";
import { createSugaScheduler, sugaConfig } from "../workers/suga/scheduler.js";
import { createAutoPingerStore } from "../workers/suga/storage.js";

const PUBLIC_DNS = async () => [{ address: "8.8.8.8", family: 4 }];

function fakeRequest({ onEnd } = {}) {
  const request = new EventEmitter();
  request.end = () => onEnd?.(request);
  request.destroy = error => {
    if (error) queueMicrotask(() => request.emit("error", error));
    return request;
  };
  return request;
}

test("Auto Pinger accepts public Render endpoints alongside other HTTP(S) hosts", async () => {
  const target = await validateTargetUrl("https://nish-status-demo.onrender.com/health", { lookupAll: PUBLIC_DNS });
  assert.equal(target, "https://nish-status-demo.onrender.com/health");
});

test("Auto Pinger accepts only HTTP(S) public hosts and rejects credentials and credential-like query data", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.4", "192.168.1.1", "169.254.169.254", "100.64.0.1", "192.0.2.10", "224.0.0.1", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPublicAddress(address), false, `${address} must be non-public`);
  }
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(isPublicAddress("2001:4860:4860::8888"), true);

  for (const url of [
    "file:///etc/passwd",
    "ftp://example.com/file",
    "https://localhost/health",
    "https://admin.localhost/health",
    "http://127.0.0.1/health",
    "http://2130706433/health",
    "https://10.2.3.4/health",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/health",
    "https://[::ffff:7f00:1]/health",
    "https://metadata.google.internal/",
    "https://user:pass@example.com/health",
    "https://status.example.com/health?api_key=secret",
    "https://status.example.com/health?access_token=secret",
  ]) {
    assert.throws(() => parsePublicHttpUrl(url), AutoPingerTargetError, url);
  }
  assert.equal(parsePublicHttpUrl("https://example.com/health#section").href, "https://example.com/health");
});

test("DNS validation fails closed on any private answer and resolves all public answers", async () => {
  await assert.rejects(
    () => validateTargetUrl("https://status.example.com/health", { lookupAll: async () => [{ address: "10.0.0.8", family: 4 }] }),
    error => error.code === "AUTOPINGER_TARGET_BLOCKED",
  );
  await assert.rejects(
    () => resolvePublicHost("status.example.com", { lookupAll: async () => [
      { address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 },
    ] }),
    error => error.code === "AUTOPINGER_TARGET_BLOCKED",
  );
  const target = await validateTargetUrl("https://status.example.com/health#ignored", {
    lookupAll: async () => [{ address: "8.8.8.8", family: 4 }, { address: "2001:4860:4860::8888", family: 6 }],
  });
  assert.equal(target, "https://status.example.com/health");
});

test("the socket lookup blocks a DNS change from a public address to a private address", async () => {
  await validateTargetUrl("https://status.example.com/health", { lookupAll: PUBLIC_DNS });
  let lookups = 0;
  let requestCalls = 0;
  const lookupAll = async () => {
    lookups++;
    return [{ address: "127.0.0.1", family: 4 }];
  };
  const result = await pingTarget({ targetUrl: "https://status.example.com/health", method: "GET" }, {
    lookupAll,
    requestImpl: (_url, options) => {
      requestCalls++;
      return fakeRequest({ onEnd: request => options.lookup("status.example.com", {}, error => {
        if (error) request.emit("error", error);
      }) });
    },
  });
  assert.equal(lookups, 1);
  assert.equal(requestCalls, 1);
  assert.equal(result.result, "blocked_target");
  assert.equal(result.statusCode, null);
});

test("each Suga request has an AbortController deadline and records timeout without stack or target data", async () => {
  let signal;
  const result = await pingTarget({ targetUrl: "https://status.example.com/health", method: "HEAD" }, {
    timeoutMs: 250,
    lookupAll: PUBLIC_DNS,
    requestImpl: (_url, options) => {
      signal = options.signal;
      return fakeRequest();
    },
  });
  assert.equal(signal instanceof AbortSignal, true);
  assert.equal(signal.aborted, true);
  assert.equal(result.result, "timeout");
  assert.equal(result.statusCode, null);
  assert.ok(result.latencyMs >= 200);
  assert.equal("targetUrl" in result, false);
});

test("HTTP response status is recorded without following redirects or buffering bodies", async () => {
  let requests = 0;
  let responseDestroyed = false;
  const result = await pingTarget({ targetUrl: "https://status.example.com/health", method: "GET" }, {
    lookupAll: PUBLIC_DNS,
    requestImpl: (_url, _options, onResponse) => {
      requests++;
      return fakeRequest({ onEnd: () => setImmediate(() => onResponse({ statusCode: 302, headers: { location: "http://127.0.0.1/" }, destroy() { responseDestroyed = true; } })) });
    },
  });
  assert.equal(requests, 1);
  assert.equal(responseDestroyed, true);
  assert.equal(result.result, "http_response");
  assert.equal(result.statusCode, 302);
  assert.equal(typeof result.latencyMs, "number");
  assert.ok(result.checkedAt);
});

test("Suga polls only the shared Aiven database and respects bounded buffers and ping concurrency", async () => {
  const database = {
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  };
  const monitorIds = ["33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];
  const schemaTargets = [];
  const claimedRegions = [];
  const records = [];
  const logs = [];
  const store = {
    discoverDatabase: () => database,
    ensureDatabaseSchema: async target => { schemaTargets.push(target.key); },
    claimDueMonitors: async (target, limit, options) => {
      assert.equal(target.key, "AIVEN_DATABASE_URL");
      assert.equal(limit, 2);
      claimedRegions.push(options.region);
      return [
        { id: monitorIds[0], targetUrl: "https://one.example/health", method: "GET" },
        { id: monitorIds[1], targetUrl: "https://two.example/health", method: "HEAD" },
        { id: "55555555-5555-4555-8555-555555555555", targetUrl: "https://extra.example/health", method: "GET" },
      ];
    },
    recordPingResult: async (target, id, result) => { records.push({ key: target.key, id, result }); },
  };
  let active = 0;
  let maxActive = 0;
  const scheduler = createSugaScheduler({
    env: { AUTO_PINGER_REGION: "us-west", AUTO_PINGER_MAX_BUFFERED_MONITORS: "2", AUTO_PINGER_MAX_CONCURRENT_PINGS: "2", AUTO_PINGER_REQUEST_TIMEOUT_MS: "500" },
    store,
    logger: { warn: (...args) => logs.push(args), info: (...args) => logs.push(args) },
    ping: async monitor => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 12));
      active--;
      return { result: "http_response", statusCode: 204, latencyMs: 3, checkedAt: new Date().toISOString() };
    },
  });
  const result = await scheduler.tick();
  assert.equal(result.claimed, 2);
  assert.equal(result.completed, 2);
  assert.equal(result.scannedDatabases, 1);
  assert.deepEqual(schemaTargets, ["AIVEN_DATABASE_URL"]);
  assert.deepEqual(claimedRegions, ["us-west"]);
  assert.ok(maxActive <= 2);
  assert.equal(records.length, 2);
  assert.ok(records.every(item => item.key === "AIVEN_DATABASE_URL" && item.result.statusCode === 204));
  assert.doesNotMatch(JSON.stringify(logs), /account-db|secret|one\.example|two\.example/);
  assert.doesNotMatch(JSON.stringify(records), /targetUrl|one\.example/);
});

test("Suga will not treat legacy Neon shard bindings as a runtime storage fallback", async () => {
  let databaseQueries = 0;
  const store = createAutoPingerStore({
    poolFactory: () => {
      databaseQueries++;
      throw new Error("No database should be opened without AIVEN_DATABASE_URL.");
    },
    logger: { warn() {} },
  });
  const scheduler = createSugaScheduler({
    env: { NEON_DATABASE_PINGER_1: "postgres://monitor:secret@pinger-one.neon.tech/pings?sslmode=require" },
    store,
    logger: { warn() {}, info() {} },
  });
  const result = await scheduler.tick();
  assert.deepEqual(result, { skipped: false, scannedDatabases: 0, claimed: 0, completed: 0 });
  assert.equal(databaseQueries, 0);
  await store.close();
});

test("Suga reports a missing Aiven URL once instead of repeating legacy shard warnings", async () => {
  const controller = new AbortController();
  const logs = [];
  const scheduler = createSugaScheduler({
    env: {},
    store: { discoverDatabase: () => null },
    logger: {
      info: (...args) => logs.push(args),
      warn: (...args) => {
        logs.push(args);
        if (args[1]?.event === "database-not-configured") controller.abort();
      },
    },
  });
  const result = await scheduler.run({ signal: controller.signal });
  const warnings = logs.filter(args => args[1]?.event === "database-not-configured");
  assert.deepEqual(result, { stopped: true });
  assert.deepEqual(warnings.map(args => args[1]), [{ event: "database-not-configured", requiredVariable: "AIVEN_DATABASE_URL" }]);
  assert.doesNotMatch(JSON.stringify(logs), /no-available-shards|NEON_DATABASE_PINGER/);
});

test("Suga confirms Aiven connectivity with safe logs and suppresses repeated connection warnings", async () => {
  const database = {
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  };
  const logs = [];
  let available = false;
  let claims = 0;
  const scheduler = createSugaScheduler({
    env: {},
    store: {
      discoverDatabase: () => database,
      ensureDatabaseSchema: async () => {
        if (!available) throw Object.assign(new Error("postgres://account:secret@account-db.aivencloud.com/accounts"), { code: "ECONNREFUSED" });
      },
      claimDueMonitors: async () => { claims++; return []; },
    },
    logger: {
      info: (...args) => logs.push(args),
      warn: (...args) => logs.push(args),
    },
  });

  await scheduler.tick();
  await scheduler.tick();
  available = true;
  await scheduler.tick();

  const failures = logs.filter(args => args[1]?.event === "database-scan-skipped");
  const connected = logs.filter(args => args[1]?.event === "database-connected");
  assert.equal(failures.length, 1);
  assert.deepEqual(failures[0][1], {
    event: "database-scan-skipped",
    databaseKey: "AIVEN_DATABASE_URL",
    error: { name: "Error", code: "ECONNREFUSED" },
  });
  assert.deepEqual(connected.map(args => args[1]), [{ event: "database-connected", databaseKey: "AIVEN_DATABASE_URL" }]);
  assert.equal(claims, 1);
  assert.doesNotMatch(JSON.stringify(logs), /secret|account-db\.aivencloud\.com|postgres:\/\//);
});

test("regional worker claims only monitors assigned to its configured ping server", async () => {
  const statements = [];
  const poolFactory = options => ({
    on() {},
    async query(sql) { statements.push(String(sql)); return { rows: [] }; },
    async connect() {
      return {
        async query(sqlValue, params = []) {
          const sql = String(sqlValue);
          statements.push({ sql, params: [...params] });
          if (sql.includes("SELECT id,user_id,target_url,method,interval_seconds,enabled")) return { rows: [] };
          return { rows: [] };
        },
        release() {},
      };
    },
    async end() {},
  });
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  const database = {
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  };
  await store.claimDueMonitors(database, 7, { region: "us-west", now: Date.UTC(2026, 0, 1) });
  const claim = statements.find(item => typeof item === "object" && item.sql.includes("SELECT id,user_id,target_url,method,interval_seconds,enabled"));
  assert.match(claim.sql, /WHERE ping_region=\$1 AND next_ping_at/);
  assert.deepEqual(claim.params, ["us-west", new Date(Date.UTC(2026, 0, 1)), 7]);
  assert.ok(statements.some(item => typeof item === "string" && item.includes("ADD COLUMN IF NOT EXISTS ping_region")));
  await store.close();
});

test("worker scheduler configuration is bounded even when environment values are invalid", () => {
  assert.deepEqual(sugaConfig({
    AUTO_PINGER_POLL_INTERVAL_MS: "1",
    AUTO_PINGER_MAX_CONCURRENT_PINGS: "999",
    AUTO_PINGER_MAX_BUFFERED_MONITORS: "0",
    AUTO_PINGER_REQUEST_TIMEOUT_MS: "-4",
    AUTO_PINGER_JITTER_PERCENT: "90",
  }), {
    pollIntervalMs: 10_000,
    maxConcurrentPings: 2,
    maxBufferedMonitors: 25,
    requestTimeoutMs: 30_000,
    jitterFraction: 0.1,
    region: "us",
  });
});
