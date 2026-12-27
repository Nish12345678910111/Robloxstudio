import { createHash } from "node:crypto";
import { dbConfigured, dbHealth } from "../_lib/db.js";
import { probeAIDatabaseAvailability } from "../_lib/ai-database.js";
import { parseAutoPingerHealthTargets } from "../_lib/autopinger-health-targets.js";
import { hasValidDatabaseConnectionKey } from "../_lib/connection-key.js";
import { json } from "../_lib/http.js";
import { getServerIssueCopy, isValidServerIssue, readServerIssues, reportServerIssue, resolveServerIssue } from "../_lib/server-issue-feed.js";
import { getAutoPingerRegions } from "../../workers/suga/regions.js";
import { probeAutoPingerHealth } from "../../workers/suga/security.js";

const CHECK_TIMEOUT_MS = 2_500;
const SERVER_HEALTH_TIMEOUT_MS = 2_200;
const ISSUE_READ_TIMEOUT_MS = 1_200;
const SNAPSHOT_TTL_MS = 10_000;
const CACHE = globalThis.__ncpPublicServiceStatusCache || (globalThis.__ncpPublicServiceStatusCache = new Map());
const TIMEOUT = Symbol("service-check-timeout");
const SERVER_SERVICE_IDS = Object.freeze({ us: "nish_server_us", "us-2": "nish_server_us_2", "us-3": "nish_server_us_3" });
const SERVICE_HEALTH_IDS = new Set(["database", "file_vault", ...Object.values(SERVER_SERVICE_IDS)]);
const MAX_ISSUES = 12;

function configuredTargets(env = {}) {
  const databases = Object.entries(env || {})
    .filter(([key, value]) => /^(?:AIVEN_DATABASE_URL|DATABASE_URL|AI_DATABASE_URL_[1-9]\d*)$/i.test(key) && String(value || "").trim())
    .sort(([left], [right]) => left.localeCompare(right));
  const pinger = {
    regions: String(env.AUTO_PINGER_REGIONS || ""),
    healthUrl: String(env.AUTO_PINGER_HEALTH_URL || ""),
    healthUrls: String(env.AUTO_PINGER_HEALTH_URLS || ""),
    authKey: createHash("sha256").update(String(env.AUTO_PINGER_AUTH_KEY || ""), "utf8").digest("hex"),
  };
  return JSON.stringify({ databases, pinger });
}

function cacheKey(env) {
  return createHash("sha256").update(configuredTargets(env), "utf8").digest("hex");
}

async function bounded(operation, timeoutMs, fallback) {
  let timer;
  const work = Promise.resolve().then(operation).catch(() => fallback);
  work.catch(() => {});
  const result = await Promise.race([
    work,
    new Promise(resolve => { timer = setTimeout(() => resolve(TIMEOUT), timeoutMs); }),
  ]);
  clearTimeout(timer);
  return result === TIMEOUT ? fallback : result;
}

function safeTimestamp(value, fallback = 0) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : fallback;
  if (Number.isFinite(Number(value)) && Number(value) > 0) return Number(value);
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
  return fallback;
}

function issueRecord(service, code, status, firstSeenAt, updatedAt) {
  if (!isValidServerIssue(service, code) || !["active", "resolved"].includes(status)) return null;
  const copy = getServerIssueCopy(service);
  const timestamp = safeTimestamp(updatedAt);
  if (!copy || !timestamp) return null;
  const firstSeen = safeTimestamp(firstSeenAt, timestamp);
  return Object.freeze({
    id: `${service}:${code}`,
    service,
    code,
    label: copy.label,
    message: status === "resolved" ? `${copy.message} Recovery was observed.` : copy.message,
    severity: copy.severity,
    status,
    firstSeenAt: firstSeen,
    updatedAt: timestamp,
  });
}

function normalizeStoredIssue(issue) {
  if (!issue || typeof issue !== "object") return null;
  const service = typeof issue.service === "string" ? issue.service : "";
  const code = typeof issue.code === "string" ? issue.code : "";
  const status = issue.status === "resolved" ? "resolved" : issue.status === "active" ? "active" : "";
  return issueRecord(service, code, status, issue.firstSeenAt, issue.updatedAt);
}

function schedule(task, scheduleImpl) {
  try {
    if (typeof scheduleImpl === "function") scheduleImpl(task);
    else void Promise.resolve().then(task).catch(() => {});
  } catch { void Promise.resolve().then(task).catch(() => {}); }
}

function storeLatestIssue(byId, issue) {
  if (!issue) return;
  const previous = byId.get(issue.id);
  if (!previous || issue.updatedAt >= previous.updatedAt) byId.set(issue.id, issue);
}

function isConfirmedWorkerUnavailable(diagnostic, region) {
  return diagnostic?.failure === "worker_unavailable"
    && diagnostic.httpStatus === 200
    && diagnostic.contentType === "application/json"
    && diagnostic.identity?.serviceMatches === true
    && diagnostic.identity?.regionMatches === true
    && typeof region === "string";
}

async function checkAutoPingerServer({ server, target, env, probeHealthImpl }) {
  if (!target || target.status !== "configured" || !target.url) {
    return { status: "unverified", checkedAt: 0, confirmedUnavailable: false };
  }

  let diagnostic = null;
  const result = await bounded(() => probeHealthImpl(target.url, server.id, {
    authKey: String(env.AUTO_PINGER_AUTH_KEY || "").trim(),
    timeoutMs: 1_800,
    onDiagnostic: value => { diagnostic = value; },
  }), SERVER_HEALTH_TIMEOUT_MS, { status: "unavailable" });
  const checkedAt = safeTimestamp(result?.checkedAt);
  if (result?.status === "healthy") {
    return { status: "available", checkedAt, confirmedUnavailable: false };
  }
  if (isConfirmedWorkerUnavailable(diagnostic, server.id)) {
    return { status: "unavailable", checkedAt, confirmedUnavailable: true };
  }
  return { status: "unverified", checkedAt, confirmedUnavailable: false };
}

async function buildSnapshot(env, now, {
  dbConfiguredImpl = dbConfigured,
  dbHealthImpl = dbHealth,
  vaultHealthImpl = probeAIDatabaseAvailability,
  regionsImpl = getAutoPingerRegions,
  healthTargetsImpl = parseAutoPingerHealthTargets,
  probeHealthImpl = probeAutoPingerHealth,
  readIssuesImpl = readServerIssues,
  scheduleImpl,
} = {}) {
  const key = cacheKey(env);
  const cached = CACHE.get(key);
  if (cached && cached.expiresAt > now) return cached.value;

  const checkedAt = new Date(now).toISOString();
  const databaseConfigured = dbConfiguredImpl(env) === true;
  let servers = [];
  let healthTargets = new Map();
  try {
    servers = regionsImpl(env);
    if (!Array.isArray(servers)) servers = [];
    healthTargets = healthTargetsImpl(env, servers);
    if (!(healthTargets instanceof Map)) healthTargets = new Map();
  } catch {
    servers = [];
    healthTargets = new Map();
  }

  const [databaseCheck, vaultCheck, storedIssues, serverChecks] = await Promise.all([
    databaseConfigured
      ? bounded(() => dbHealthImpl(env), CHECK_TIMEOUT_MS, { ok: false })
      : Promise.resolve(null),
    bounded(() => vaultHealthImpl(env), CHECK_TIMEOUT_MS, { status: "unverified" }),
    bounded(() => readIssuesImpl(env, now), ISSUE_READ_TIMEOUT_MS, []),
    Promise.all(servers.map(async server => ({
      server,
      target: healthTargets.get(server.id),
      result: await checkAutoPingerServer({
        server,
        target: healthTargets.get(server.id),
        env,
        probeHealthImpl,
      }),
    }))),
  ]);

  const databaseStatus = databaseConfigured ? databaseCheck?.ok === true ? "available" : "unavailable" : "";
  const vaultStatuses = new Set(["available", "degraded", "not_configured", "unavailable"]);
  const vaultStatus = vaultStatuses.has(vaultCheck?.status) ? vaultCheck.status : "unverified";
  const byId = new Map();
  for (const item of Array.isArray(storedIssues) ? storedIssues : []) storeLatestIssue(byId, normalizeStoredIssue(item));

  if (databaseConfigured) {
    if (databaseStatus === "unavailable") {
      storeLatestIssue(byId, issueRecord("database", "database_unavailable", "active", now, now));
      schedule(() => reportServerIssue("database", "database_unavailable", env, now), scheduleImpl);
    } else if (byId.get("database:database_unavailable")?.status === "active") {
      storeLatestIssue(byId, issueRecord("database", "database_unavailable", "resolved", byId.get("database:database_unavailable").firstSeenAt, now));
      schedule(() => resolveServerIssue("database", "database_unavailable", env, now), scheduleImpl);
    }
  }

  if (vaultStatus === "degraded" || vaultStatus === "unavailable") {
    storeLatestIssue(byId, issueRecord("file_vault", "service_unavailable", "active", now, now));
    schedule(() => reportServerIssue("file_vault", "service_unavailable", env, now), scheduleImpl);
  } else if (vaultStatus === "available" && byId.get("file_vault:service_unavailable")?.status === "active") {
    storeLatestIssue(byId, issueRecord("file_vault", "service_unavailable", "resolved", byId.get("file_vault:service_unavailable").firstSeenAt, now));
    schedule(() => resolveServerIssue("file_vault", "service_unavailable", env, now), scheduleImpl);
  }

  for (const { server, result } of serverChecks) {
    const service = SERVER_SERVICE_IDS[server.id];
    if (!service) continue;
    const issueId = `${service}:server_health_unavailable`;
    if (result.confirmedUnavailable) {
      storeLatestIssue(byId, issueRecord(service, "server_health_unavailable", "active", now, now));
      schedule(() => reportServerIssue(service, "server_health_unavailable", env, now), scheduleImpl);
    } else if (result.status === "available" && byId.get(issueId)?.status === "active") {
      storeLatestIssue(byId, issueRecord(service, "server_health_unavailable", "resolved", byId.get(issueId).firstSeenAt, now));
      schedule(() => resolveServerIssue(service, "server_health_unavailable", env, now), scheduleImpl);
    }
  }

  const issues = [...byId.values()]
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, MAX_ISSUES);
  const serviceRows = new Map();
  const addService = (service, status, timestamp = now) => {
    const copy = getServerIssueCopy(service);
    if (!copy || !["available", "degraded", "unavailable", "recovered", "unverified"].includes(status)) return;
    serviceRows.set(service, {
      id: service,
      label: copy.label,
      status,
      checkedAt: safeTimestamp(timestamp) ? new Date(safeTimestamp(timestamp)).toISOString() : null,
    });
  };

  if (databaseConfigured) addService("database", databaseStatus, now);
  if (vaultStatus !== "not_configured") addService("file_vault", vaultStatus, now);
  for (const { server, result } of serverChecks) {
    const service = SERVER_SERVICE_IDS[server.id];
    if (!service) continue;
    addService(service, result.status, result.checkedAt || now);
  }
  if (["unverified", "not_configured"].includes(vaultStatus) && byId.has("file_vault:service_unavailable")) {
    addService("file_vault", "unverified", now);
  }
  if (!databaseConfigured && byId.has("database:database_unavailable")) addService("database", "unverified", now);

  for (const issue of issues) {
    if (serviceRows.has(issue.service)) continue;
    const status = issue.status === "resolved" ? "recovered"
      : SERVICE_HEALTH_IDS.has(issue.service) ? "unverified" : "unavailable";
    addService(issue.service, status, issue.updatedAt);
  }

  const statusByService = new Map([...serviceRows.values()].map(service => [service.id, service.status]));
  const publicIssues = issues.map(issue => ({
    ...issue,
    displayStatus: issue.status === "resolved" ? "recovered"
      : SERVICE_HEALTH_IDS.has(issue.service) && statusByService.get(issue.service) === "unverified"
        ? "check_unavailable"
        : statusByService.get(issue.service) === "degraded" ? "degraded" : "unavailable",
  }));
  const activeCount = publicIssues.filter(issue => issue.status === "active").length;
  const unverifiedCount = [...serviceRows.values()].filter(service => service.status === "unverified").length;
  const value = Object.freeze({
    ok: true,
    checkedAt,
    status: activeCount ? "issues" : "clear",
    activeCount,
    unverifiedCount,
    services: [...serviceRows.values()],
    issues: publicIssues,
  });
  CACHE.set(key, { value, expiresAt: now + SNAPSHOT_TTL_MS });
  if (CACHE.size > 16) CACHE.delete(CACHE.keys().next().value);
  return value;
}

export async function onRequestGet({ request, env = {}, now = Date.now, dbConfiguredImpl, dbHealthImpl, vaultHealthImpl, regionsImpl, healthTargetsImpl, probeHealthImpl, readIssuesImpl, scheduleImpl } = {}) {
  const trustedProxy = request?.headers?.get("x-ncp-api-proxy") === "cloudflare-pages"
    && hasValidDatabaseConnectionKey(request.headers.get("x-database-connection-key"), String(env?.DATABASE_CONNECTION_KEY || ""));
  if (!trustedProxy) return json({ error: "Not found." }, 404);
  const timestamp = Number(typeof now === "function" ? now() : now);
  const checkedAt = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now();
  try {
    const snapshot = await buildSnapshot(env, checkedAt, {
      dbConfiguredImpl,
      dbHealthImpl,
      vaultHealthImpl,
      regionsImpl,
      healthTargetsImpl,
      probeHealthImpl,
      readIssuesImpl,
      scheduleImpl,
    });
    return json(snapshot, 200, { "cache-control": "no-store, max-age=0" });
  } catch {
    schedule(() => reportServerIssue("telemetry", "service_unavailable", env), scheduleImpl);
    return json({
      ok: false,
      error: "Service status could not be loaded. Please try again shortly.",
    }, 503, { "cache-control": "no-store, max-age=0" });
  }
}

export function clearServiceStatusCacheForTests() {
  CACHE.clear();
}
