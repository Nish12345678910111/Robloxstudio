const SERVICE_COPY = Object.freeze({
  account: Object.freeze({ label: "Account services", available: "Account service is responding.", unavailable: "Account service could not be reached." }),
  file_vault: Object.freeze({ label: "Private file access", available: "Private file access is responding.", degraded: "Some file actions may be unavailable.", unavailable: "Private file access could not be reached.", not_configured: "File access is not configured." }),
  ai_chat: Object.freeze({ label: "Nish AI Chat", issue: "A recent request could not be completed.", recovered: "Service is responding again." }),
  free_ai: Object.freeze({ label: "Public Free AI", issue: "A recent request could not be completed.", recovered: "Service is responding again." }),
  autopinger: Object.freeze({ label: "Auto Pinger", issue: "A recent request could not be completed.", recovered: "Service is responding again." }),
  cloud_phone: Object.freeze({ label: "Cloud Phone", issue: "A recent request could not be completed.", recovered: "Service is responding again." }),
  nish_chat: Object.freeze({ label: "Nish Chat", issue: "A recent request could not be completed.", recovered: "Service is responding again." }),
  telemetry: Object.freeze({ label: "Live metrics", issue: "A recent update could not be completed.", recovered: "Updates are available again." }),
  pdf_studio: Object.freeze({ label: "PDF Studio AI", issue: "A recent request could not be completed.", recovered: "Service is responding again." }),
  api_studio: Object.freeze({ label: "API Studio", issue: "A recent request could not be completed.", recovered: "Service is responding again." }),
});

const VALID_SERVICE_STATUSES = new Set(["available", "degraded", "unavailable", "not_configured", "recovered", "unverified"]);
const STATUS_CACHE_KEY = "ncp-public-service-status-v1";
const STATUS_CACHE_VERSION = 1;
export const STATUS_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1_000;
const MAX_CACHE_ENTRY_CHARACTERS = 16_384;

export function statusTimestamp(value) {
  if (Number.isFinite(Number(value)) && Number(value) > 0) return Number(value);
  if (typeof value !== "string") return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function serviceMessage(copy, status) {
  if (status === "available") return copy.available || "Service is responding.";
  if (status === "degraded") return copy.degraded || copy.unavailable || "Some service checks did not pass.";
  if (status === "not_configured") return copy.not_configured || "This service is not configured.";
  if (status === "recovered") return copy.recovered || "Service is responding again.";
  if (status === "unavailable") return copy.issue || copy.unavailable || "A recent check did not pass.";
  return "Current health could not be confirmed.";
}

/** Reduce a public API response to the reviewed service IDs and fixed customer-facing copy. */
export function normalizeServiceStatus(value) {
  if (!value || typeof value !== "object" || value.ok !== true || !Array.isArray(value.services)) return null;
  const checkedAt = statusTimestamp(value.checkedAt);
  if (!checkedAt) return null;

  const issues = Array.isArray(value.issues) ? value.issues.slice(0, 12).flatMap(issue => {
    if (!issue || typeof issue !== "object" || typeof issue.service !== "string"
        || !Object.hasOwn(SERVICE_COPY, issue.service) || issue.code !== "service_unavailable"
        || !["active", "resolved"].includes(issue.status)) return [];
    const updatedAt = statusTimestamp(issue.updatedAt);
    if (!updatedAt) return [];
    return [{ service: issue.service, status: issue.status, updatedAt }];
  }) : [];
  const issueByService = new Map();
  for (const issue of issues) {
    const previous = issueByService.get(issue.service);
    if (!previous || issue.updatedAt >= previous.updatedAt) issueByService.set(issue.service, issue);
  }

  const services = value.services.slice(0, 12).flatMap(service => {
    if (!service || typeof service !== "object" || typeof service.id !== "string"
        || !Object.hasOwn(SERVICE_COPY, service.id) || !VALID_SERVICE_STATUSES.has(service.status)) return [];
    const copy = SERVICE_COPY[service.id];
    const issue = issueByService.get(service.id);
    const status = issue?.status === "resolved" ? "recovered"
      : issue?.status === "active" && service.status === "unverified" ? "unavailable" : service.status;
    return [{
      id: service.id,
      label: copy.label,
      status,
      message: serviceMessage(copy, status),
      checkedAt: statusTimestamp(service.checkedAt) || issue?.updatedAt || 0,
    }];
  });
  if (!services.length) return null;

  const priority = { unavailable: 0, degraded: 1, not_configured: 2, recovered: 3, available: 4, unverified: 5 };
  services.sort((left, right) => (priority[left.status] ?? 9) - (priority[right.status] ?? 9));
  return { services, checkedAt, activeCount: issues.filter(issue => issue.status === "active").length };
}

/** Explicitly unknown local status; never imply a healthy or failed backend without a response. */
export function createOfflineServiceStatus() {
  return {
    services: Object.entries(SERVICE_COPY).map(([id, copy]) => ({
      id,
      label: copy.label,
      status: "unverified",
      message: "Current health is unknown because the live status service could not be reached.",
      checkedAt: 0,
    })),
    checkedAt: 0,
    activeCount: 0,
  };
}

function normalizedSavedSnapshot(snapshot, nowMs) {
  const checkedAt = statusTimestamp(snapshot?.checkedAt);
  if (!Number.isFinite(nowMs) || nowMs <= 0 || !checkedAt
      || checkedAt > nowMs + MAX_CLOCK_SKEW_MS || nowMs - checkedAt > STATUS_CACHE_MAX_AGE_MS
      || !Array.isArray(snapshot?.services) || snapshot.services.length < 1 || snapshot.services.length > 12) return null;
  const services = snapshot.services.map(service => ({
    id: service?.id,
    status: service?.status,
    checkedAt: statusTimestamp(service?.checkedAt) || checkedAt,
  }));
  if (services.some(service => service.checkedAt > nowMs + MAX_CLOCK_SKEW_MS
      || nowMs - service.checkedAt > STATUS_CACHE_MAX_AGE_MS)) return null;
  const safe = normalizeServiceStatus({ ok: true, checkedAt, services });
  if (!safe) return null;
  const activeCount = Number.isInteger(snapshot.activeCount) && snapshot.activeCount >= 0 && snapshot.activeCount <= 12
    ? snapshot.activeCount : safe.activeCount;
  return { ...safe, activeCount };
}

function cacheEnvelope(snapshot, now) {
  const safe = normalizedSavedSnapshot(snapshot, now);
  if (!safe) return null;
  return {
    version: STATUS_CACHE_VERSION,
    savedAt: Number(now),
    checkedAt: safe.checkedAt,
    activeCount: safe.activeCount,
    services: safe.services.map(({ id, status, checkedAt: serviceCheckedAt }) => ({
      id,
      status,
      checkedAt: serviceCheckedAt || safe.checkedAt,
    })),
  };
}

/** Keep only a small, sanitized service snapshot; browser storage failures are non-fatal. */
export function writeCachedServiceStatus(storage, snapshot, now = Date.now()) {
  const nowMs = Number(now);
  if (!storage || !Number.isFinite(nowMs) || nowMs <= 0) return false;
  const envelope = cacheEnvelope(snapshot, nowMs);
  if (!envelope) return false;
  try {
    const serialized = JSON.stringify(envelope);
    if (serialized.length > MAX_CACHE_ENTRY_CHARACTERS) return false;
    storage.setItem(STATUS_CACHE_KEY, serialized);
    return true;
  } catch { return false; }
}

/** Validate persisted data again before rendering it as a clearly stale last-known state. */
export function readCachedServiceStatus(storage, now = Date.now()) {
  const nowMs = Number(now);
  if (!storage || !Number.isFinite(nowMs) || nowMs <= 0) return null;
  try {
    const serialized = storage.getItem(STATUS_CACHE_KEY);
    if (typeof serialized !== "string" || !serialized || serialized.length > MAX_CACHE_ENTRY_CHARACTERS) return null;
    const cached = JSON.parse(serialized);
    const savedAt = statusTimestamp(cached?.savedAt);
    const checkedAt = statusTimestamp(cached?.checkedAt);
    if (cached?.version !== STATUS_CACHE_VERSION || !savedAt || !checkedAt
        || !Number.isInteger(cached.activeCount) || cached.activeCount < 0 || cached.activeCount > 12
        || savedAt > nowMs + MAX_CLOCK_SKEW_MS || checkedAt > nowMs + MAX_CLOCK_SKEW_MS
        || checkedAt > savedAt + MAX_CLOCK_SKEW_MS
        || nowMs - savedAt > STATUS_CACHE_MAX_AGE_MS || nowMs - checkedAt > STATUS_CACHE_MAX_AGE_MS
        || !Array.isArray(cached.services) || cached.services.length < 1 || cached.services.length > 12) return null;
    const services = cached.services.map(service => ({
      id: service?.id,
      status: service?.status,
      checkedAt: statusTimestamp(service?.checkedAt) || checkedAt,
    }));
    if (services.some(service => service.checkedAt > nowMs + MAX_CLOCK_SKEW_MS
        || service.checkedAt > savedAt + MAX_CLOCK_SKEW_MS
        || nowMs - service.checkedAt > STATUS_CACHE_MAX_AGE_MS)) return null;
    const safe = normalizeServiceStatus({ ok: true, checkedAt, services });
    return safe ? { ...safe, activeCount: cached.activeCount } : null;
  } catch { return null; }
}

function inMemorySnapshot(snapshot, nowMs) {
  if (!snapshot || !Array.isArray(snapshot.services)) return null;
  return normalizedSavedSnapshot(snapshot, nowMs);
}

/** Load a live snapshot or choose a sanitized stale/offline fallback for the panel. */
export async function requestServiceStatus({
  endpoint,
  fetchImpl = globalThis.fetch,
  storage,
  lastGoodSnapshot,
  signal,
  now = Date.now(),
}) {
  try {
    if (typeof fetchImpl !== "function") throw new Error("status fetch unavailable");
    const response = await fetchImpl(endpoint, {
      method: "GET",
      headers: { accept: "application/json" },
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal,
    });
    const data = await response.json().catch(() => null);
    const safe = response.ok ? normalizeServiceStatus(data) : null;
    if (!safe) throw new Error("status snapshot unavailable");
    writeCachedServiceStatus(storage, safe, now);
    return { snapshot: safe, source: "live", success: true };
  } catch {
    const cached = inMemorySnapshot(lastGoodSnapshot, Number(now)) || readCachedServiceStatus(storage, now);
    if (cached) return { snapshot: cached, source: "cached", success: false };
    return { snapshot: createOfflineServiceStatus(), source: "offline", success: false };
  }
}

export function serviceStatusSummary(snapshot, source = "live", loading = false) {
  const services = Array.isArray(snapshot?.services) ? snapshot.services : [];
  const activeCount = Number.isInteger(snapshot?.activeCount) && snapshot.activeCount > 0
    ? snapshot.activeCount : 0;
  if (source === "cached") {
    return activeCount ? `STALE · ${activeCount} ISSUE${activeCount === 1 ? "" : "S"}` : "STALE · LAST KNOWN";
  }
  if (source === "offline") return loading ? "CHECKING SERVICES" : "CHECK OFFLINE";

  const hasUnverified = services.some(service => service?.status === "unverified");
  const hasAttentionNeeded = services.some(service => ["degraded", "unavailable"].includes(service?.status));
  const hasUnconfigured = services.some(service => service?.status === "not_configured");
  if (activeCount) return `${activeCount} issue${activeCount === 1 ? "" : "s"}${hasUnverified ? " · checks incomplete" : ""}`;
  if (hasUnverified) return "Checks incomplete";
  if (hasAttentionNeeded) return "Service attention needed";
  if (hasUnconfigured) return "Setup incomplete";
  return loading ? "Refreshing" : "No issues reported";
}

export function serviceStatusLabel(status, source = "live") {
  const label = status === "available" ? "AVAILABLE"
    : status === "degraded" ? "DEGRADED"
      : status === "unavailable" ? "ISSUE"
        : status === "not_configured" ? "NOT CONFIGURED"
          : status === "recovered" ? "RECOVERED" : "UNKNOWN";
  return source === "cached" && status !== "unverified" ? `LAST ${label}` : label;
}
