import test from "node:test";
import assert from "node:assert/strict";
import {
  createOfflineServiceStatus,
  normalizeServiceStatus,
  readCachedServiceStatus,
  requestServiceStatus,
  serviceStatusLabel,
  serviceStatusSummary,
  STATUS_CACHE_MAX_AGE_MS,
  writeCachedServiceStatus,
} from "../cloudflare-pages/src/shared/client-issue-status.js";

const now = Date.UTC(2026, 11, 12, 12, 0, 0);
const PRIVATE_MARKER = "private-database-host-and-password";
const CACHE_KEY = "ncp-public-service-status-v2";

function storageWith(value = null) {
  const values = new Map(value == null ? [] : [[CACHE_KEY, value]]);
  return {
    values,
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, entry) { values.set(key, String(entry)); },
  };
}

function validResponse(overrides = {}) {
  return {
    ok: true,
    checkedAt: new Date(now - 5_000).toISOString(),
    services: [
      { id: "database", status: "available", checkedAt: now - 5_000, private: PRIVATE_MARKER },
      { id: "file_vault", status: "available", checkedAt: now - 5_000 },
    ],
    issues: [],
    private: PRIVATE_MARKER,
    ...overrides,
  };
}

function responseWith(data, ok = true) {
  return { ok, async json() { return data; } };
}

test("offline status is explicitly unknown and invents no production rows", () => {
  const fallback = createOfflineServiceStatus();
  assert.equal(fallback.checkedAt, 0);
  assert.equal(fallback.activeCount, 0);
  assert.deepEqual(fallback.services, []);
  assert.deepEqual(fallback.issues, []);
  assert.equal(serviceStatusSummary(fallback, "offline", false), "STATUS OFFLINE");
  assert.equal(serviceStatusSummary(fallback, "offline", true), "CHECKING STATUS");
  assert.equal(serviceStatusLabel("unverified"), "UNKNOWN");
  assert.equal(serviceStatusLabel("unavailable", "cached"), "LAST ISSUE");
});

test("normalization keeps only fixed-copy incidents and recoveries, never healthy service rows", () => {
  const snapshot = normalizeServiceStatus(validResponse({
    services: [
      { id: "database", status: "unavailable", checkedAt: now - 5_000, private: PRIVATE_MARKER },
      { id: "file_vault", status: "available", checkedAt: now - 5_000 },
      { id: "nish_server_us_2", status: "unverified", checkedAt: now - 2_000 },
      { id: "unreviewed_service", status: "unavailable", label: PRIVATE_MARKER },
    ],
    issues: [
      { service: "database", code: "database_unavailable", status: "active", updatedAt: now - 5_000, raw: PRIVATE_MARKER },
      { service: "ai_chat", code: "service_unavailable", status: "active", updatedAt: now - 4_000, raw: PRIVATE_MARKER },
      { service: "nish_server_us_2", code: "server_health_unavailable", status: "active", updatedAt: now - 2_000, raw: PRIVATE_MARKER },
      { service: "database", code: "password=private", status: "active", updatedAt: now, message: PRIVATE_MARKER },
      { service: "unreviewed_service", code: "service_unavailable", status: "active", updatedAt: now },
    ],
  }));

  assert.ok(snapshot);
  assert.equal(snapshot.checkedAt, now - 5_000);
  assert.equal(snapshot.activeCount, 3);
  assert.equal(snapshot.unverifiedCount, 1);
  assert.deepEqual(snapshot.issues.map(issue => issue.label), ["Nish Server 2", "Nish AI Chat", "Nish Database"]);
  assert.deepEqual(snapshot.issues.map(issue => issue.displayStatus), ["check_unavailable", "unavailable", "unavailable"]);
  assert.equal(snapshot.issues[0].message, "The Auto Pinger health check could not confirm Nish Server 2 health. No server outage is confirmed.");
  assert.equal(snapshot.services.some(service => service.id === "unreviewed_service"), false);
  assert.doesNotMatch(JSON.stringify(snapshot), /private-database-host-and-password|password=private|unreviewed_service/);
  assert.equal(normalizeServiceStatus({ ok: true, checkedAt: now, services: [], issues: [] }).issues.length, 0);
  const unknownOnly = normalizeServiceStatus({ ok: true, checkedAt: now, services: [{ id: "database", status: "unknown" }], issues: [] });
  assert.ok(unknownOnly);
  assert.deepEqual(unknownOnly.services, []);
  assert.deepEqual(unknownOnly.issues, []);
});

test("a database issue stays distinct from a server whose health check is merely unavailable", () => {
  const snapshot = normalizeServiceStatus(validResponse({
    services: [
      { id: "database", status: "unavailable", checkedAt: now - 1_000 },
      { id: "nish_server_us", status: "unverified", checkedAt: now - 1_000 },
    ],
    issues: [
      { service: "database", code: "database_unavailable", status: "active", updatedAt: now - 1_000 },
    ],
  }));
  assert.ok(snapshot);
  assert.deepEqual(snapshot.issues.map(issue => [issue.service, issue.displayStatus]), [["database", "unavailable"]]);
  assert.equal(snapshot.unverifiedCount, 1);
  assert.equal(serviceStatusSummary(snapshot, "live", false), "1 ACTIVE ISSUE");
  assert.notEqual(snapshot.issues[0].label, "Nish Server 1");
});

test("a confirmed server health result reports the affected server and its fixed recovery copy", () => {
  const snapshot = normalizeServiceStatus(validResponse({
    services: [
      { id: "nish_server_us_3", status: "recovered", checkedAt: now - 1_000 },
    ],
    issues: [
      { service: "nish_server_us_3", code: "server_health_unavailable", status: "resolved", updatedAt: now - 1_000 },
    ],
  }));
  assert.ok(snapshot);
  assert.equal(snapshot.issues.length, 1);
  assert.equal(snapshot.issues[0].label, "Nish Server 3");
  assert.equal(snapshot.issues[0].displayStatus, "recovered");
  assert.match(snapshot.issues[0].message, /health checks are responding again/i);
  assert.equal(serviceStatusLabel(snapshot.issues[0].displayStatus), "RECOVERED");
});

test("a successful database health check creates a recovery entry even if outage persistence failed", async () => {
  const previous = normalizeServiceStatus(validResponse({
    services: [{ id: "database", status: "unavailable", checkedAt: now - 5_000 }],
    issues: [{ service: "database", code: "database_unavailable", status: "active", firstSeenAt: now - 10_000, updatedAt: now - 5_000 }],
  }));
  const result = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    lastGoodSnapshot: previous,
    now,
    fetchImpl: async () => responseWith(validResponse({
      checkedAt: new Date(now).toISOString(),
      services: [{ id: "database", status: "available", checkedAt: now }],
      issues: [],
    })),
  });
  assert.equal(result.source, "live");
  assert.equal(result.snapshot.activeCount, 0);
  assert.equal(result.snapshot.issues.length, 1);
  assert.equal(result.snapshot.issues[0].service, "database");
  assert.equal(result.snapshot.issues[0].status, "resolved");
  assert.equal(result.snapshot.issues[0].displayStatus, "recovered");
  assert.equal(result.snapshot.issues[0].firstSeenAt, now - 10_000);
  assert.equal(result.snapshot.issues[0].updatedAt, now);
});

test("a server check that cannot confirm recovery remains explicitly unconfirmed", async () => {
  const previous = normalizeServiceStatus(validResponse({
    services: [{ id: "nish_server_us_2", status: "unavailable", checkedAt: now - 5_000 }],
    issues: [{ service: "nish_server_us_2", code: "server_health_unavailable", status: "active", updatedAt: now - 5_000 }],
  }));
  const result = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    lastGoodSnapshot: previous,
    now,
    fetchImpl: async () => responseWith(validResponse({
      checkedAt: new Date(now).toISOString(),
      services: [{ id: "nish_server_us_2", status: "unverified", checkedAt: now }],
      issues: [],
    })),
  });
  assert.equal(result.snapshot.activeCount, 1);
  assert.equal(result.snapshot.issues[0].status, "active");
  assert.equal(result.snapshot.issues[0].displayStatus, "check_unavailable");
  assert.match(result.snapshot.issues[0].message, /No server outage is confirmed/);
});

test("initial fetch failure returns an empty unknown state and does not cache invented services", async () => {
  const storage = storageWith();
  let requestOptions;
  const result = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    storage,
    now,
    fetchImpl: async (_url, options) => {
      requestOptions = options;
      throw new TypeError("network down; do not expose this detail");
    },
  });
  assert.equal(requestOptions.credentials, "omit");
  assert.equal(requestOptions.cache, "no-store");
  assert.equal(result.success, false);
  assert.equal(result.source, "offline");
  assert.equal(result.snapshot.checkedAt, 0);
  assert.deepEqual(result.snapshot.services, []);
  assert.equal(storage.values.size, 0);
});

test("a failed refresh uses only validated last-known incidents and labels them stale", async () => {
  const storage = storageWith();
  const live = normalizeServiceStatus(validResponse({
    services: [{ id: "file_vault", status: "unavailable", checkedAt: now - 5_000 }],
    issues: [{ service: "file_vault", code: "service_unavailable", status: "active", updatedAt: now - 5_000 }],
  }));
  assert.equal(writeCachedServiceStatus(storage, live, now), true);
  const result = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    storage,
    now: now + 1_000,
    fetchImpl: async () => responseWith(null, false),
  });
  assert.equal(result.source, "cached");
  assert.equal(result.success, false);
  assert.equal(result.snapshot.activeCount, 1);
  assert.deepEqual(result.snapshot.services, []);
  assert.equal(result.snapshot.issues[0].label, "Private file access");
  assert.equal(serviceStatusLabel("unavailable", result.source), "LAST ISSUE");
});

test("a successful retry marks recovery and replaces the cached active incident", async () => {
  const storage = storageWith();
  const first = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    storage,
    now,
    fetchImpl: async () => responseWith(validResponse({
      services: [{ id: "database", status: "unavailable", checkedAt: now - 5_000 }],
      issues: [{ service: "database", code: "database_unavailable", status: "active", updatedAt: now - 5_000 }],
    })),
  });
  assert.equal(first.snapshot.activeCount, 1);

  const recovered = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    storage,
    lastGoodSnapshot: first.snapshot,
    now: now + 10_000,
    fetchImpl: async () => responseWith(validResponse({
      checkedAt: now + 10_000,
      services: [{ id: "database", status: "available", checkedAt: now + 10_000 }],
      issues: [],
    })),
  });
  assert.equal(recovered.source, "live");
  assert.equal(recovered.success, true);
  assert.equal(recovered.snapshot.activeCount, 0);
  assert.equal(recovered.snapshot.issues[0].status, "resolved");
  assert.equal(readCachedServiceStatus(storage, now + 11_000).issues[0].displayStatus, "recovered");
});

test("cache round-trips only sanitized incident metadata and rejects expired or malformed entries", () => {
  const storage = storageWith();
  const live = normalizeServiceStatus(validResponse({
    services: [{ id: "database", status: "unavailable", checkedAt: now - 5_000 }],
    issues: [{ service: "database", code: "database_unavailable", status: "active", updatedAt: now - 5_000, raw: PRIVATE_MARKER }],
    private: PRIVATE_MARKER,
  }));
  assert.ok(live);
  assert.equal(writeCachedServiceStatus(storage, live, now), true);
  const serialized = storage.values.get(CACHE_KEY);
  assert.ok(serialized);
  assert.doesNotMatch(serialized, /private-database-host-and-password|message|raw|postgres/);

  const cached = readCachedServiceStatus(storage, now + 1_000);
  assert.ok(cached);
  assert.equal(cached.activeCount, 1);
  assert.equal(cached.issues[0].service, "database");
  assert.deepEqual(cached.services, []);
  assert.equal(readCachedServiceStatus(storage, now + STATUS_CACHE_MAX_AGE_MS + 1), null);
  assert.equal(readCachedServiceStatus(storageWith("not-json"), now), null);
  assert.equal(readCachedServiceStatus(storageWith("x".repeat(20_000)), now), null);
});

test("future-dated and unknown-service saved incidents fail closed", () => {
  const futureStorage = storageWith(JSON.stringify({
    version: 2,
    savedAt: now + 10 * 60_000,
    checkedAt: now + 10 * 60_000,
    unverifiedCount: 0,
    issues: [],
  }));
  assert.equal(readCachedServiceStatus(futureStorage, now), null);

  const invalidServiceStorage = storageWith(JSON.stringify({
    version: 2,
    savedAt: now,
    checkedAt: now,
    unverifiedCount: 0,
    issues: [{
      service: "unreviewed_service",
      code: "service_unavailable",
      status: "active",
      displayStatus: "unavailable",
      firstSeenAt: now,
      updatedAt: now,
    }],
  }));
  assert.equal(readCachedServiceStatus(invalidServiceStorage, now), null);
});

test("browser storage denial never prevents status fallback from rendering", () => {
  const deniedStorage = {
    getItem() { throw new Error("storage disabled"); },
    setItem() { throw new Error("storage disabled"); },
  };
  const snapshot = normalizeServiceStatus(validResponse());
  assert.equal(readCachedServiceStatus(deniedStorage, now), null);
  assert.equal(writeCachedServiceStatus(deniedStorage, snapshot, now), false);
  assert.deepEqual(createOfflineServiceStatus().issues, []);
});
