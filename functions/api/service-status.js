import { createHash } from "node:crypto";
import { dbHealth } from "../_lib/db.js";
import { probeAIDatabaseAvailability } from "../_lib/ai-database.js";
import { hasValidDatabaseConnectionKey } from "../_lib/connection-key.js";
import { json } from "../_lib/http.js";
import { getServerIssueCopy, readServerIssues, reportServerIssue, resolveServerIssue } from "../_lib/server-issue-feed.js";

const CHECK_TIMEOUT_MS = 2_500;
const ISSUE_READ_TIMEOUT_MS = 1_200;
const SNAPSHOT_TTL_MS = 10_000;
const CACHE = globalThis.__ncpPublicServiceStatusCache || (globalThis.__ncpPublicServiceStatusCache = new Map());
const SERVICES = Object.freeze(["ai_chat", "free_ai", "autopinger", "cloud_phone", "nish_chat", "telemetry", "pdf_studio", "api_studio"]);
const UNAVAILABLE_COPY = Object.freeze({
  account: "Account services are temporarily unavailable. Sign-in and account-only actions may be paused.",
  file_vault: "Private file access is temporarily unavailable. File and memory actions are paused.",
});
const TIMEOUT = Symbol("service-check-timeout");

function configuredTargets(env = {}) {
  return Object.entries(env || {}).filter(([key, value]) =>
    (/^(?:AIVEN_DATABASE_URL|DATABASE_URL|AI_DATABASE_URL_[1-9]\d*)$/i.test(key)) && String(value || "").trim())
    .map(([key, value]) => `${key}:${String(value)}`)
    .join("\0");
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

function makeIssue(service, status, checkedAt, timestamp) {
  if (status !== "unavailable" && status !== "degraded" && status !== "not_configured") return null;
  const copy = getServerIssueCopy(service);
  if (!copy) return null;
  return Object.freeze({
    id: `${service}:service_unavailable`,
    service,
    code: "service_unavailable",
    label: copy.label,
    message: service === "file_vault" && status === "degraded"
      ? "Some private file actions are temporarily unavailable. Please try again shortly."
      : UNAVAILABLE_COPY[service] || copy.message,
    severity: copy.severity,
    status: "active",
    firstSeenAt: timestamp,
    updatedAt: timestamp,
    checkedAt,
  });
}

function normalizeStoredIssue(issue) {
  if (!issue || typeof issue !== "object" || !SERVICES.includes(issue.service)
      || issue.code !== "service_unavailable") return null;
  const status = issue.status === "resolved" ? "resolved" : issue.status === "active" ? "active" : "";
  const copy = getServerIssueCopy(issue.service);
  if (!status || !copy || !Number.isFinite(Number(issue.updatedAt))) return null;
  return Object.freeze({
    id: `${issue.service}:service_unavailable`,
    service: issue.service,
    code: "service_unavailable",
    label: copy.label,
    message: status === "resolved" ? `${copy.message} Recovery was observed.` : copy.message,
    severity: copy.severity,
    status,
    firstSeenAt: Number(issue.firstSeenAt) || Number(issue.updatedAt),
    updatedAt: Number(issue.updatedAt),
  });
}

function schedule(task, scheduleImpl) {
  try {
    if (typeof scheduleImpl === "function") scheduleImpl(task);
    else void Promise.resolve().then(task).catch(() => {});
  } catch { void Promise.resolve().then(task).catch(() => {}); }
}

async function buildSnapshot(env, now, {
  dbHealthImpl = dbHealth,
  vaultHealthImpl = probeAIDatabaseAvailability,
  readIssuesImpl = readServerIssues,
  scheduleImpl,
} = {}) {
  const key = cacheKey(env);
  const cached = CACHE.get(key);
  if (cached && cached.expiresAt > now) return cached.value;

  const checkedAt = new Date(now).toISOString();
  const [accountCheck, vaultCheck, storedIssues] = await Promise.all([
    bounded(() => dbHealthImpl(env), CHECK_TIMEOUT_MS, { ok: false }),
    bounded(() => vaultHealthImpl(env), CHECK_TIMEOUT_MS, { status: "unavailable" }),
    bounded(() => readIssuesImpl(env, now), ISSUE_READ_TIMEOUT_MS, []),
  ]);
  const accountStatus = accountCheck?.ok === true ? "available" : "unavailable";
  const vaultStatus = ["available", "degraded", "not_configured", "unavailable"].includes(vaultCheck?.status)
    ? vaultCheck.status
    : "unavailable";

  schedule(() => accountStatus === "available"
    ? resolveServerIssue("account", "service_unavailable", env, now)
    : reportServerIssue("account", "service_unavailable", env, now), scheduleImpl);
  schedule(() => vaultStatus === "available"
    ? resolveServerIssue("file_vault", "service_unavailable", env, now)
    : reportServerIssue("file_vault", "service_unavailable", env, now), scheduleImpl);

  const byService = new Map();
  for (const item of Array.isArray(storedIssues) ? storedIssues : []) {
    const issue = normalizeStoredIssue(item);
    if (!issue) continue;
    const previous = byService.get(issue.service);
    if (!previous || issue.updatedAt >= previous.updatedAt) byService.set(issue.service, issue);
  }
  for (const [service, status] of [["account", accountStatus], ["file_vault", vaultStatus]]) {
    const synthetic = makeIssue(service, status, checkedAt, now);
    if (synthetic) byService.set(service, synthetic);
    else if (byService.get(service)?.status === "active") {
      const previous = byService.get(service);
      const copy = getServerIssueCopy(service);
      byService.set(service, Object.freeze({
        ...previous,
        message: `${copy.message} Recovery was observed.`,
        status: "resolved",
        updatedAt: now,
        checkedAt,
      }));
    }
  }

  const issues = [...byService.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12);
  const activeCount = issues.filter(issue => issue.status === "active").length;
  const services = [
    { id: "account", label: "Account services", status: accountStatus, checkedAt },
    { id: "file_vault", label: "Private file access", status: vaultStatus, checkedAt },
    ...SERVICES.map(service => {
      const issue = byService.get(service);
      const status = issue?.status === "active" ? "unavailable" : issue?.status === "resolved" ? "recovered" : "unverified";
      return { id: service, label: getServerIssueCopy(service).label, status, checkedAt: issue?.checkedAt || null };
    }),
  ];
  const value = Object.freeze({
    ok: true,
    checkedAt,
    status: activeCount ? "issues" : "clear",
    activeCount,
    services,
    issues,
  });
  CACHE.set(key, { value, expiresAt: now + SNAPSHOT_TTL_MS });
  if (CACHE.size > 16) CACHE.delete(CACHE.keys().next().value);
  return value;
}

export async function onRequestGet({ request, env = {}, now = Date.now, dbHealthImpl, vaultHealthImpl, readIssuesImpl, scheduleImpl } = {}) {
  const trustedProxy = request?.headers?.get("x-ncp-api-proxy") === "cloudflare-pages"
    && hasValidDatabaseConnectionKey(request.headers.get("x-database-connection-key"), String(env?.DATABASE_CONNECTION_KEY || ""));
  if (!trustedProxy) return json({ error: "Not found." }, 404);
  const timestamp = Number(typeof now === "function" ? now() : now);
  const checkedAt = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now();
  try {
    const snapshot = await buildSnapshot(env, checkedAt, { dbHealthImpl, vaultHealthImpl, readIssuesImpl, scheduleImpl });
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
