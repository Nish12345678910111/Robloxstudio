const SERVICE_COPY = Object.freeze({
  account: Object.freeze({
    label: "Account services",
    issue: "Account services could not be verified. Sign-in and account actions may be affected.",
    recovered: "Account service checks are responding again.",
    severity: "error",
  }),
  database: Object.freeze({
    label: "Nish Database",
    issue: "The Nish database health check failed. Database-backed account and Auto Pinger actions may be affected.",
    check_unavailable: "The most recent database issue remains unresolved, but the current health check could not confirm availability.",
    recovered: "The Nish database responded again.",
    severity: "error",
  }),
  file_vault: Object.freeze({
    label: "Private file access",
    issue: "Private file access could not be verified. File and memory actions may be affected.",
    degraded: "Some private file actions may be unavailable.",
    check_unavailable: "The most recent file-access issue remains unresolved, but the current health check could not confirm availability.",
    recovered: "Private file checks are responding again.",
    severity: "error",
  }),
  ai_chat: Object.freeze({
    label: "Nish AI Chat",
    issue: "Nish AI Chat could not complete a recent request. New AI actions may be paused.",
    recovered: "Nish AI Chat completed a request again.",
    severity: "error",
  }),
  free_ai: Object.freeze({
    label: "Public Free AI",
    issue: "Public Free AI could not complete a recent request. Try again shortly.",
    recovered: "Public Free AI completed a request again.",
    severity: "error",
  }),
  autopinger: Object.freeze({
    label: "Auto Pinger",
    issue: "Auto Pinger could not complete a recent request. Monitor actions may be paused.",
    recovered: "Auto Pinger completed a request again.",
    severity: "error",
  }),
  nish_server_us: Object.freeze({
    label: "Nish Server 1",
    issue: "The authenticated Auto Pinger health check confirmed Nish Server 1 is unavailable.",
    check_unavailable: "The Auto Pinger health check could not confirm Nish Server 1 health. No server outage is confirmed.",
    recovered: "Nish Server 1 health checks are responding again.",
    severity: "error",
  }),
  nish_server_us_2: Object.freeze({
    label: "Nish Server 2",
    issue: "The authenticated Auto Pinger health check confirmed Nish Server 2 is unavailable.",
    check_unavailable: "The Auto Pinger health check could not confirm Nish Server 2 health. No server outage is confirmed.",
    recovered: "Nish Server 2 health checks are responding again.",
    severity: "error",
  }),
  nish_server_us_3: Object.freeze({
    label: "Nish Server 3",
    issue: "The authenticated Auto Pinger health check confirmed Nish Server 3 is unavailable.",
    check_unavailable: "The Auto Pinger health check could not confirm Nish Server 3 health. No server outage is confirmed.",
    recovered: "Nish Server 3 health checks are responding again.",
    severity: "error",
  }),
  cloud_phone: Object.freeze({
    label: "Cloud Phone",
    issue: "Cloud Phone could not complete a recent request. Account-backed phone actions may be paused.",
    recovered: "Cloud Phone completed a request again.",
    severity: "error",
  }),
  nish_chat: Object.freeze({
    label: "Nish Chat",
    issue: "Nish Chat could not complete a recent request. Private conversations remain protected.",
    recovered: "Nish Chat completed a request again.",
    severity: "error",
  }),
  telemetry: Object.freeze({
    label: "Live metrics",
    issue: "A public metrics update could not be completed. Counts may be delayed.",
    recovered: "Public metrics updated again.",
    severity: "warning",
  }),
  pdf_studio: Object.freeze({
    label: "PDF Studio AI",
    issue: "A recent AI document request could not be completed. Local PDF tools remain available.",
    recovered: "PDF Studio AI completed a request again.",
    severity: "warning",
  }),
  api_studio: Object.freeze({
    label: "API Studio",
    issue: "A recent API Studio request could not be completed. Review the selected destination and try again.",
    recovered: "API Studio completed a request again.",
    severity: "warning",
  }),
});

const VALID_SERVICE_STATUSES = new Set(["available", "degraded", "unavailable", "not_configured", "recovered", "unverified"]);
const ACTIVE_INCIDENT_TYPES = new Set(["unavailable", "degraded"]);
const INCIDENT_DISPLAY_TYPES = new Set(["unavailable", "degraded", "check_unavailable", "recovered"]);
const SERVICE_HEALTH_IDS = new Set(["database", "file_vault", "nish_server_us", "nish_server_us_2", "nish_server_us_3"]);
const STATUS_CACHE_KEY = "ncp-public-service-status-v2";
const STATUS_CACHE_VERSION = 2;
export const STATUS_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1_000;
const MAX_CACHE_ENTRY_CHARACTERS = 16_384;
const MAX_INCIDENTS = 12;
const MAX_SERVICES = 24;

function issueCodeAllowed(service, code) {
  if (service === "database") return code === "database_unavailable";
  if (service.startsWith("nish_server_")) return code === "server_health_unavailable";
  return code === "service_unavailable";
}

function issueCodeForService(service) {
  return service === "database" ? "database_unavailable"
    : service.startsWith("nish_server_") ? "server_health_unavailable" : "service_unavailable";
}

export function statusTimestamp(value) {
  if (Number.isFinite(Number(value)) && Number(value) > 0) return Number(value);
  if (typeof value !== "string") return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function serviceMessage(copy, status) {
  if (status === "degraded") return copy.degraded || copy.issue || "Some service checks did not pass.";
  if (status === "check_unavailable") return copy.check_unavailable || "The most recent issue is still unresolved, but the current health check could not verify it.";
  if (status === "not_configured") return copy.not_configured || copy.issue || "This service is not configured.";
  if (status === "recovered") return copy.recovered || "Recovery was observed on a later check.";
  return copy.issue || "A production service issue was observed.";
}

function incidentRecord({ service, code, status, displayStatus, firstSeenAt, updatedAt }) {
  if (typeof service !== "string" || !Object.hasOwn(SERVICE_COPY, service) || !issueCodeAllowed(service, code)
      || !["active", "resolved"].includes(status)) return null;
  const copy = SERVICE_COPY[service];
  const type = status === "resolved" ? "recovered"
    : INCIDENT_DISPLAY_TYPES.has(displayStatus) && displayStatus !== "recovered" ? displayStatus
      : copy.severity === "warning" ? "degraded" : "unavailable";
  const updated = statusTimestamp(updatedAt);
  if (!updated) return null;
  return {
    id: `${service}:${code}`,
    service,
    code,
    label: copy.label,
    status,
    displayStatus: type,
    message: serviceMessage(copy, type),
    firstSeenAt: statusTimestamp(firstSeenAt) || updated,
    updatedAt: updated,
  };
}

function deduplicateIssues(candidates) {
  const byId = new Map();
  for (const issue of candidates) {
    const previous = byId.get(issue.id);
    if (!previous || issue.updatedAt >= previous.updatedAt) byId.set(issue.id, issue);
  }
  return [...byId.values()].sort((left, right) => right.updatedAt - left.updatedAt).slice(0, MAX_INCIDENTS);
}

/** Reduce a public API response to reviewed service IDs and actual incidents only. */
export function normalizeServiceStatus(value) {
  if (!value || typeof value !== "object" || value.ok !== true || !Array.isArray(value.services)) return null;
  const checkedAt = statusTimestamp(value.checkedAt);
  if (!checkedAt) return null;

  const services = value.services.slice(0, MAX_SERVICES).flatMap(service => {
    if (!service || typeof service !== "object" || typeof service.id !== "string"
        || !Object.hasOwn(SERVICE_COPY, service.id) || !VALID_SERVICE_STATUSES.has(service.status)) return [];
    const copy = SERVICE_COPY[service.id];
    return [{
      id: service.id,
      label: copy.label,
      status: service.status,
      checkedAt: statusTimestamp(service.checkedAt),
    }];
  });
  const serviceById = new Map(services.map(service => [service.id, service]));
  const issueCandidates = Array.isArray(value.issues) ? value.issues.slice(0, MAX_INCIDENTS).flatMap(issue => {
    if (!issue || typeof issue !== "object" || typeof issue.service !== "string"
        || !Object.hasOwn(SERVICE_COPY, issue.service) || !issueCodeAllowed(issue.service, issue.code)
        || !["active", "resolved"].includes(issue.status)) return [];
    const serviceStatus = serviceById.get(issue.service)?.status;
    const displayStatus = issue.status === "resolved" ? "recovered"
      : INCIDENT_DISPLAY_TYPES.has(issue.displayStatus) && issue.displayStatus !== "recovered" ? issue.displayStatus
        : SERVICE_HEALTH_IDS.has(issue.service) && serviceStatus === "unverified" ? "check_unavailable"
          : ACTIVE_INCIDENT_TYPES.has(serviceStatus) ? serviceStatus : "";
    const updatedAt = statusTimestamp(issue.updatedAt) || statusTimestamp(issue.checkedAt) || checkedAt;
    const record = incidentRecord({
      service: issue.service,
      code: issue.code,
      status: issue.status,
      displayStatus,
      firstSeenAt: issue.firstSeenAt,
      updatedAt,
    });
    return record ? [record] : [];
  }) : [];
  const incidentById = new Map(deduplicateIssues(issueCandidates).map(issue => [issue.id, issue]));

  for (const service of services) {
    if (!ACTIVE_INCIDENT_TYPES.has(service.status) && service.status !== "recovered") continue;
    const code = issueCodeForService(service.id);
    const id = `${service.id}:${code}`;
    const status = service.status === "recovered" ? "resolved" : "active";
    const inferred = incidentRecord({
      service: service.id,
      code,
      status,
      displayStatus: service.status,
      firstSeenAt: service.checkedAt || checkedAt,
      updatedAt: service.checkedAt || checkedAt,
    });
    const previous = incidentById.get(id);
    if (inferred && (!previous || inferred.updatedAt >= previous.updatedAt)) {
      incidentById.set(id, previous?.status === "active" && status === "active"
        ? { ...inferred, firstSeenAt: previous.firstSeenAt }
        : inferred);
    }
  }

  // A live, successful check is a recovery confirmation even if the issue-feed
  // write failed while the database or Auto Pinger was unavailable.
  for (const [id, issue] of [...incidentById]) {
    if (issue.status !== "active") continue;
    const service = serviceById.get(issue.service);
    if (!service || !["available", "recovered"].includes(service.status)) continue;
    const recovered = incidentRecord({
      service: issue.service,
      code: issue.code,
      status: "resolved",
      displayStatus: "recovered",
      firstSeenAt: issue.firstSeenAt,
      updatedAt: Math.max(checkedAt, service.checkedAt || 0),
    });
    if (recovered) incidentById.set(id, recovered);
  }

  const issues = [...incidentById.values()]
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, MAX_INCIDENTS);
  const priority = { unavailable: 0, degraded: 1, check_unavailable: 2, recovered: 3, available: 4, unverified: 5, not_configured: 6 };
  services.sort((left, right) => (priority[left.status] ?? 9) - (priority[right.status] ?? 9));
  return {
    services,
    issues,
    checkedAt,
    activeCount: issues.filter(issue => issue.status === "active").length,
    unverifiedCount: services.filter(service => service.status === "unverified").length,
  };
}

/** Explicitly unknown local status; no production rows are invented on a failed status request. */
export function createOfflineServiceStatus() {
  return { services: [], issues: [], checkedAt: 0, activeCount: 0, unverifiedCount: 0 };
}

function normalizeCachedIssues(rawIssues, nowMs) {
  if (!Array.isArray(rawIssues) || rawIssues.length > MAX_INCIDENTS) return null;
  const issues = [];
  for (const item of rawIssues) {
    if (!item || typeof item !== "object" || typeof item.service !== "string"
        || !Object.hasOwn(SERVICE_COPY, item.service) || !issueCodeAllowed(item.service, item.code)
        || !["active", "resolved"].includes(item.status)) return null;
    const updatedAt = statusTimestamp(item.updatedAt);
    const firstSeenAt = statusTimestamp(item.firstSeenAt) || updatedAt;
    const displayStatus = item.status === "resolved" ? "recovered"
      : INCIDENT_DISPLAY_TYPES.has(item.displayStatus) && item.displayStatus !== "recovered" ? item.displayStatus : "";
    if (!updatedAt || !firstSeenAt || !displayStatus
        || updatedAt > nowMs + MAX_CLOCK_SKEW_MS || firstSeenAt > nowMs + MAX_CLOCK_SKEW_MS
        || nowMs - updatedAt > STATUS_CACHE_MAX_AGE_MS || nowMs - firstSeenAt > STATUS_CACHE_MAX_AGE_MS) return null;
    const safe = incidentRecord({
      service: item.service,
      code: item.code,
      status: item.status,
      displayStatus,
      firstSeenAt,
      updatedAt,
    });
    if (!safe) return null;
    issues.push(safe);
  }
  return deduplicateIssues(issues);
}

function normalizedSavedSnapshot(snapshot, nowMs) {
  const checkedAt = statusTimestamp(snapshot?.checkedAt);
  if (!Number.isFinite(nowMs) || nowMs <= 0 || !checkedAt
      || checkedAt > nowMs + MAX_CLOCK_SKEW_MS || nowMs - checkedAt > STATUS_CACHE_MAX_AGE_MS) return null;
  const issues = normalizeCachedIssues(snapshot.issues || [], nowMs);
  if (!issues) return null;
  const unverifiedCount = Number.isInteger(snapshot.unverifiedCount) && snapshot.unverifiedCount >= 0 && snapshot.unverifiedCount <= MAX_SERVICES
    ? snapshot.unverifiedCount : 0;
  return {
    services: [],
    issues,
    checkedAt,
    activeCount: issues.filter(issue => issue.status === "active").length,
    unverifiedCount,
  };
}

function cacheEnvelope(snapshot, now) {
  const safe = normalizedSavedSnapshot(snapshot, now);
  if (!safe) return null;
  return {
    version: STATUS_CACHE_VERSION,
    savedAt: Number(now),
    checkedAt: safe.checkedAt,
    unverifiedCount: safe.unverifiedCount,
    issues: safe.issues.map(({ service, code, status, displayStatus, firstSeenAt, updatedAt }) => ({
      service,
      code,
      status,
      displayStatus,
      firstSeenAt,
      updatedAt,
    })),
  };
}

/** Persist only fixed incident metadata; browser storage failures are non-fatal. */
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

/** Validate persisted incident data again before rendering it as clearly stale last-known information. */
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
        || savedAt > nowMs + MAX_CLOCK_SKEW_MS || checkedAt > nowMs + MAX_CLOCK_SKEW_MS
        || checkedAt > savedAt + MAX_CLOCK_SKEW_MS
        || nowMs - savedAt > STATUS_CACHE_MAX_AGE_MS || nowMs - checkedAt > STATUS_CACHE_MAX_AGE_MS) return null;
    const snapshot = normalizedSavedSnapshot(cached, nowMs);
    if (!snapshot || snapshot.issues.some(issue => issue.updatedAt > savedAt + MAX_CLOCK_SKEW_MS
        || issue.firstSeenAt > savedAt + MAX_CLOCK_SKEW_MS)) return null;
    return snapshot;
  } catch { return null; }
}

function inMemorySnapshot(snapshot, nowMs) {
  if (!snapshot || !Array.isArray(snapshot.issues)) return null;
  return normalizedSavedSnapshot(snapshot, nowMs);
}

/** Load a live incident feed or choose a sanitized stale/offline fallback. */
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
    const live = response.ok ? normalizeServiceStatus(data) : null;
    if (!live) throw new Error("status snapshot unavailable");
    const safe = withObservedRecoveries(live, lastGoodSnapshot, Number(now));
    writeCachedServiceStatus(storage, safe, now);
    return { snapshot: safe, source: "live", success: true };
  } catch {
    const cached = inMemorySnapshot(lastGoodSnapshot, Number(now)) || readCachedServiceStatus(storage, now);
    if (cached) return { snapshot: cached, source: "cached", success: false };
    return { snapshot: createOfflineServiceStatus(), source: "offline", success: false };
  }
}

function withObservedRecoveries(snapshot, previousSnapshot, nowMs) {
  const previous = inMemorySnapshot(previousSnapshot, nowMs);
  if (!previous?.issues.length) return snapshot;
  const serviceById = new Map(snapshot.services.map(service => [service.id, service]));
  const issues = new Map(snapshot.issues.map(issue => [issue.id, issue]));
  let changed = false;
  for (const oldIssue of previous.issues) {
    if (oldIssue.status !== "active") continue;
    const currentIssue = issues.get(oldIssue.id);
    if (currentIssue?.status === "resolved") continue;
    const currentService = serviceById.get(oldIssue.service);
    if (currentService && ["available", "recovered"].includes(currentService.status)) {
      const recovered = incidentRecord({
        service: oldIssue.service,
        code: oldIssue.code,
        status: "resolved",
        displayStatus: "recovered",
        firstSeenAt: oldIssue.firstSeenAt,
        updatedAt: Math.max(snapshot.checkedAt, currentService.checkedAt || 0),
      });
      if (recovered) {
        issues.set(recovered.id, recovered);
        changed = true;
      }
      continue;
    }
    if (!currentIssue) {
      const unconfirmed = incidentRecord({
        service: oldIssue.service,
        code: oldIssue.code,
        status: "active",
        displayStatus: "check_unavailable",
        firstSeenAt: oldIssue.firstSeenAt,
        updatedAt: oldIssue.updatedAt,
      });
      if (unconfirmed) {
        issues.set(unconfirmed.id, unconfirmed);
        changed = true;
      }
    }
  }
  if (!changed) return snapshot;
  const normalizedIssues = [...issues.values()]
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, MAX_INCIDENTS);
  return {
    ...snapshot,
    issues: normalizedIssues,
    activeCount: normalizedIssues.filter(issue => issue.status === "active").length,
  };
}

export function serviceStatusSummary(snapshot, source = "live", loading = false) {
  const issues = Array.isArray(snapshot?.issues) ? snapshot.issues : [];
  const activeCount = issues.filter(issue => issue?.status === "active").length;
  const unverifiedCount = Number.isInteger(snapshot?.unverifiedCount) ? snapshot.unverifiedCount : 0;
  if (source === "cached") {
    return activeCount ? `STALE · ${activeCount} ISSUE${activeCount === 1 ? "" : "S"}` : "STALE · LAST CHECK";
  }
  if (source === "offline") return loading ? "CHECKING STATUS" : "STATUS OFFLINE";
  if (activeCount) return `${activeCount} ACTIVE ISSUE${activeCount === 1 ? "" : "S"}`;
  if (unverifiedCount > 0) return "NO ISSUES · CHECKS INCOMPLETE";
  return loading ? "REFRESHING" : "NO ACTIVE ISSUES";
}

export function serviceStatusLabel(status, source = "live") {
  const label = status === "unavailable" ? "ISSUE"
    : status === "degraded" ? "DEGRADED"
      : status === "check_unavailable" ? "CHECK UNAVAILABLE"
        : status === "recovered" ? "RECOVERED" : "UNKNOWN";
  return source === "cached" ? `LAST ${label}` : label;
}
