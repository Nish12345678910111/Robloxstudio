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

function storageWith(value = null) {
  const values = new Map(value == null ? [] : [["ncp-public-service-status-v1", value]]);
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
      { id: "account", status: "available", checkedAt: new Date(now - 5_000).toISOString(), private: PRIVATE_MARKER },
      { id: "file_vault", status: "unavailable", checkedAt: new Date(now - 5_000).toISOString() },
    ],
    issues: [
      { service: "file_vault", code: "service_unavailable", status: "active", updatedAt: now - 5_000, raw: PRIVATE_MARKER },
    ],
    private: PRIVATE_MARKER,
    ...overrides,
  };
}

function responseWith(data, ok = true) {
  return { ok, async json() { return data; } };
}

test("offline status remains renderable with explicit unknown states and no invented health result", () => {
  const fallback = createOfflineServiceStatus();
  assert.equal(fallback.checkedAt, 0);
  assert.equal(fallback.activeCount, 0);
  assert.equal(fallback.services.length, 10);
  assert.ok(fallback.services.every(service => service.status === "unverified" && service.checkedAt === 0));
  assert.ok(fallback.services.every(service => /health is unknown/i.test(service.message)));
  assert.equal(serviceStatusSummary(fallback, "offline", false), "CHECK OFFLINE");
  assert.equal(serviceStatusSummary(fallback, "offline", true), "CHECKING SERVICES");
  assert.equal(serviceStatusLabel("unverified"), "UNKNOWN");
  assert.equal(serviceStatusLabel("available", "cached"), "LAST AVAILABLE");
  assert.equal(serviceStatusLabel("unavailable", "cached"), "LAST ISSUE");
});

test("service status normalization accepts only allowlisted rows and fixed copy", () => {
  const snapshot = normalizeServiceStatus(validResponse({
    services: [
      ...validResponse().services,
      { id: "unreviewed_service", status: "available", label: PRIVATE_MARKER },
    ],
  }));
  assert.ok(snapshot);
  assert.equal(snapshot.checkedAt, now - 5_000);
  assert.equal(snapshot.activeCount, 1);
  assert.deepEqual(snapshot.services.map(service => service.id), ["file_vault", "account"]);
  assert.equal(snapshot.services.find(service => service.id === "file_vault").message, "Private file access could not be reached.");
  assert.doesNotMatch(JSON.stringify(snapshot), /private-database-host-and-password|unreviewed_service/);
  assert.equal(normalizeServiceStatus({ ok: true, checkedAt: now, services: [] }), null);
  assert.equal(normalizeServiceStatus({ ok: true, checkedAt: now, services: [{ id: "account", status: "unknown" }] }), null);
});

test("live unverified checks or failed services are never summarized as healthy", () => {
  const dbUnavailable = normalizeServiceStatus(validResponse({
    services: [
      { id: "account", status: "unverified", checkedAt: now - 5_000 },
      { id: "file_vault", status: "unverified", checkedAt: now - 5_000 },
    ],
    issues: [],
  }));
  assert.ok(dbUnavailable);
  assert.equal(dbUnavailable.activeCount, 0);
  assert.equal(serviceStatusSummary(dbUnavailable, "live", false), "Checks incomplete");
  assert.ok(dbUnavailable.services.every(service => /health could not be confirmed/i.test(service.message)));

  const serverDown = normalizeServiceStatus(validResponse({
    services: [{ id: "account", status: "unavailable", checkedAt: now - 5_000 }],
    issues: [],
  }));
  assert.equal(serviceStatusSummary(serverDown, "live", false), "Service attention needed");
  assert.notEqual(serviceStatusSummary(dbUnavailable, "live", false), "No issues reported");
});

test("initial fetch failure shows all services as unknown and offers a useful offline fallback", async () => {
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
  assert.ok(result.snapshot.services.every(service => service.status === "unverified"));
  assert.ok(result.snapshot.services.every(service => /health is unknown/i.test(service.message)));
  assert.equal(storage.values.size, 0);
});

test("an initial fetch failure can use validated saved status, but labels it last known", async () => {
  const storage = storageWith();
  const live = normalizeServiceStatus(validResponse());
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
  assert.equal(serviceStatusLabel("available", result.source), "LAST AVAILABLE");
  assert.match(result.snapshot.services.find(service => service.id === "account").message, /responding/);
});

test("a refresh failure after a successful fetch retains the validated snapshot as stale, not live", async () => {
  const storage = storageWith();
  const live = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    storage,
    now,
    fetchImpl: async () => responseWith(validResponse()),
  });
  assert.equal(live.source, "live");
  assert.equal(live.success, true);

  const failedRefresh = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    storage,
    lastGoodSnapshot: live.snapshot,
    now: now + 15_000,
    fetchImpl: async () => { throw new TypeError("database connection failed"); },
  });
  assert.equal(failedRefresh.source, "cached");
  assert.equal(failedRefresh.success, false);
  assert.equal(failedRefresh.snapshot.activeCount, 1);
  assert.deepEqual(failedRefresh.snapshot.services.map(({ id, status }) => [id, status]), [
    ["file_vault", "unavailable"],
    ["account", "available"],
  ]);
  assert.equal(serviceStatusLabel("available", failedRefresh.source), "LAST AVAILABLE");
  assert.equal(serviceStatusLabel("unavailable", failedRefresh.source), "LAST ISSUE");
});

test("a successful retry recovers from stale/offline mode and replaces the last-known snapshot", async () => {
  const storage = storageWith();
  const first = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    storage,
    now,
    fetchImpl: async () => responseWith(validResponse()),
  });
  const failedRefresh = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    storage,
    lastGoodSnapshot: first.snapshot,
    now: now + 15_000,
    fetchImpl: async () => { throw new TypeError("temporary outage"); },
  });
  assert.equal(failedRefresh.source, "cached");

  const recoveredData = validResponse({
    checkedAt: now + 30_000,
    services: [
      { id: "account", status: "available", checkedAt: now + 30_000 },
      { id: "file_vault", status: "available", checkedAt: now + 30_000 },
    ],
    issues: [],
  });
  const recovered = await requestServiceStatus({
    endpoint: "/api/public-service-status",
    storage,
    lastGoodSnapshot: failedRefresh.snapshot,
    now: now + 30_000,
    fetchImpl: async () => responseWith(recoveredData),
  });

  assert.equal(recovered.source, "live");
  assert.equal(recovered.success, true);
  assert.equal(recovered.snapshot.activeCount, 0);
  assert.ok(recovered.snapshot.services.every(service => service.status === "available"));
  assert.equal(readCachedServiceStatus(storage, now + 31_000).activeCount, 0);
  assert.equal(serviceStatusLabel("available", recovered.source), "AVAILABLE");
});

test("last-known status round-trips as a minimal sanitized cache", () => {
  const storage = storageWith();
  const live = normalizeServiceStatus(validResponse());
  assert.ok(live);
  assert.equal(writeCachedServiceStatus(storage, live, now), true);
  const serialized = storage.values.get("ncp-public-service-status-v1");
  assert.ok(serialized);
  assert.doesNotMatch(serialized, /private-database-host-and-password|message|raw|postgres/);

  const cached = readCachedServiceStatus(storage, now + 1_000);
  assert.ok(cached);
  assert.equal(cached.checkedAt, live.checkedAt);
  assert.equal(cached.activeCount, 1);
  assert.deepEqual(cached.services.map(({ id, status }) => [id, status]), [
    ["file_vault", "unavailable"],
    ["account", "available"],
  ]);
});

test("expired, future-dated, malformed, and unknown-service cache entries fail closed", () => {
  const snapshot = normalizeServiceStatus(validResponse());
  const expiredStorage = storageWith();
  assert.equal(writeCachedServiceStatus(expiredStorage, snapshot, now), true);
  assert.equal(readCachedServiceStatus(expiredStorage, now + STATUS_CACHE_MAX_AGE_MS + 1), null);

  const futureStorage = storageWith(JSON.stringify({
    version: 1,
    savedAt: now + 10 * 60_000,
    checkedAt: now + 10 * 60_000,
    activeCount: 0,
    services: [{ id: "account", status: "available", checkedAt: now }],
  }));
  assert.equal(readCachedServiceStatus(futureStorage, now), null);

  const invalidServiceStorage = storageWith(JSON.stringify({
    version: 1,
    savedAt: now,
    checkedAt: now,
    activeCount: 0,
    services: [{ id: "unreviewed_service", status: "available", checkedAt: now }],
  }));
  assert.equal(readCachedServiceStatus(invalidServiceStorage, now), null);
  assert.equal(readCachedServiceStatus(storageWith("not-json"), now), null);
  assert.equal(readCachedServiceStatus(storageWith("x".repeat(20_000)), now), null);
});

test("browser storage denial never prevents the panel from rendering its offline state", () => {
  const deniedStorage = {
    getItem() { throw new Error("storage disabled"); },
    setItem() { throw new Error("storage disabled"); },
  };
  const snapshot = normalizeServiceStatus(validResponse());
  assert.equal(readCachedServiceStatus(deniedStorage, now), null);
  assert.equal(writeCachedServiceStatus(deniedStorage, snapshot, now), false);
  assert.equal(createOfflineServiceStatus().services.length, 10);
});
