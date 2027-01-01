import { createHash } from "node:crypto";
import { dbConfigured, withDatabaseClient } from "./db.js";

const MAX_ISSUES = 12;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const ISSUE_COPY = Object.freeze({
  account: Object.freeze({
    label: "Account services",
    message: "Account access could not be verified. Sign-in and account-only actions may be paused.",
    severity: "error",
  }),
  database: Object.freeze({
    label: "Nish Database",
    message: "The Nish database health check failed. Database-backed account and Auto Pinger actions may be affected.",
    severity: "error",
  }),
  nish_server_us: Object.freeze({
    label: "Nish Server 1",
    message: "The authenticated Auto Pinger health check confirmed Nish Server 1 is unavailable.",
    severity: "error",
  }),
  nish_server_us_2: Object.freeze({
    label: "Nish Server 2",
    message: "The authenticated Auto Pinger health check confirmed Nish Server 2 is unavailable.",
    severity: "error",
  }),
  nish_server_us_3: Object.freeze({
    label: "Nish Server 3",
    message: "The authenticated Auto Pinger health check confirmed Nish Server 3 is unavailable.",
    severity: "error",
  }),
  file_vault: Object.freeze({
    label: "Private file access",
    message: "Private file access is temporarily unavailable. File and memory actions are paused.",
    severity: "error",
  }),
  file_share: Object.freeze({
    label: "File Share",
    message: "File Share could not complete a recent upload or download. Private links remain guarded.",
    severity: "error",
  }),
  ai_chat: Object.freeze({
    label: "Nish AI Chat",
    message: "Nish AI Chat could not complete a recent request. New AI actions may be paused.",
    severity: "error",
  }),
  free_ai: Object.freeze({
    label: "Public Free AI",
    message: "Public Free AI could not complete a recent request. Try again shortly.",
    severity: "error",
  }),
  autopinger: Object.freeze({
    label: "Auto Pinger",
    message: "Auto Pinger could not complete a recent request. Monitor actions may be paused.",
    severity: "error",
  }),
  cloud_phone: Object.freeze({
    label: "Cloud Phone",
    message: "Cloud Phone could not complete a recent request. Account-backed phone actions may be paused.",
    severity: "error",
  }),
  nish_chat: Object.freeze({
    label: "Nish Chat",
    message: "Nish Chat could not complete a recent request. Private conversations remain protected.",
    severity: "error",
  }),
  telemetry: Object.freeze({
    label: "Aggregate telemetry",
    message: "The aggregate service status could not be read. Counts remain unavailable rather than estimated.",
    severity: "warning",
  }),
  pdf_studio: Object.freeze({
    label: "PDF Studio AI",
    message: "A recent AI document request could not be completed. Local PDF tools remain available.",
    severity: "warning",
  }),
  api_studio: Object.freeze({
    label: "API Studio",
    message: "A recent API Studio request could not be completed. Review the selected destination and try again.",
    severity: "warning",
  }),
});
const SPECIAL_ISSUE_CODES = new Map([
  ["database", "database_unavailable"],
  ["nish_server_us", "server_health_unavailable"],
  ["nish_server_us_2", "server_health_unavailable"],
  ["nish_server_us_3", "server_health_unavailable"],
]);
const ROOT = globalThis;
const issueState = ROOT.__ncpServerIssueFeed || (ROOT.__ncpServerIssueFeed = new Map());
const schemaTasks = ROOT.__ncpServerIssueSchemaTasks || (ROOT.__ncpServerIssueSchemaTasks = new Map());
const resolutionAttempts = ROOT.__ncpServerIssueResolutionAttempts || (ROOT.__ncpServerIssueResolutionAttempts = new Map());
const RESOLUTION_CHECK_INTERVAL_MS = 30_000;
const TABLE_SQL = `CREATE TABLE IF NOT EXISTS nish_server_issue_feed (
  service TEXT NOT NULL,
  issue_code TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','resolved')),
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  occurrences INTEGER NOT NULL DEFAULT 1 CHECK (occurrences BETWEEN 1 AND 1000000),
  PRIMARY KEY (service, issue_code)
)`;

function validIssue(service, code) {
  if (typeof service !== "string" || !Object.hasOwn(ISSUE_COPY, service) || typeof code !== "string") return false;
  return code === (SPECIAL_ISSUE_CODES.get(service) || "service_unavailable");
}

export function isValidServerIssue(service, code) {
  return validIssue(service, code);
}

function safeTime(value, fallback = Date.now()) {
  const time = value instanceof Date ? value.getTime() : Number(value);
  return Number.isFinite(time) && time > 0 ? time : fallback;
}

function toIssue(row) {
  const service = String(row?.service || "");
  const code = String(row?.issue_code ?? row?.code ?? "");
  if (!validIssue(service, code)) return null;
  const copy = ISSUE_COPY[service];
  const status = row?.status === "resolved" ? "resolved" : row?.status === "active" ? "active" : "";
  if (!status) return null;
  const now = Date.now();
  const firstSeenAt = safeTime(row.first_seen ?? row.firstSeenAt, now);
  const updatedAt = safeTime(row.last_seen ?? row.updatedAt, firstSeenAt);
  if (now - updatedAt > MAX_AGE_MS || updatedAt > now + 60_000) return null;
  return Object.freeze({
    id: `${service}:${code}`,
    service,
    code,
    label: copy.label,
    message: status === "resolved" ? `${copy.message} Recovery was observed.` : copy.message,
    severity: copy.severity,
    status,
    firstSeenAt,
    updatedAt,
  });
}

function databaseKey(env) {
  const value = String(env?.AIVEN_DATABASE_URL || env?.DATABASE_URL || "");
  return value ? createHash("sha256").update(value, "utf8").digest("hex") : "";
}

async function ensureIssueTable(env) {
  if (!dbConfigured(env)) throw new Error("The issue feed is not configured.");
  const key = databaseKey(env);
  let task = schemaTasks.get(key);
  if (!task) {
    task = withDatabaseClient(env, client => client.query(TABLE_SQL)).catch(error => {
      if (schemaTasks.get(key) === task) schemaTasks.delete(key);
      throw error;
    });
    schemaTasks.set(key, task);
  }
  await task;
}

function updateLocal(service, code, status, now = Date.now()) {
  const id = `${service}:${code}`;
  const previous = issueState.get(id);
  const timestamp = safeTime(now);
  if (status === "resolved" && !previous) return null;
  if (previous && timestamp < safeTime(previous.last_seen, previous.updatedAt)) return toIssue(previous);
  const row = {
    service,
    issue_code: code,
    status,
    first_seen: status === "active" && previous?.status === "active" ? previous.first_seen : timestamp,
    last_seen: timestamp,
    ...(status === "resolved" ? { resolved_at: timestamp } : {}),
    occurrences: status === "active" ? Math.min(1_000_000, Number(previous?.occurrences || 0) + 1) : Number(previous?.occurrences || 1),
  };
  issueState.set(id, row);
  const issue = toIssue(row);
  if (issue) return issue;
  issueState.delete(id);
  return null;
}

async function persistIssue(service, code, status, env, now = Date.now()) {
  await ensureIssueTable(env);
  const timestamp = new Date(safeTime(now));
  await withDatabaseClient(env, client => status === "active"
    ? client.query(`INSERT INTO nish_server_issue_feed
        (service,issue_code,status,first_seen,last_seen,resolved_at,occurrences)
      VALUES($1,$2,'active',$3,$3,NULL,1)
      ON CONFLICT(service,issue_code) DO UPDATE SET
        status='active',
        first_seen=CASE WHEN nish_server_issue_feed.status='active' THEN nish_server_issue_feed.first_seen ELSE EXCLUDED.first_seen END,
        last_seen=EXCLUDED.last_seen,
        resolved_at=NULL,
        occurrences=LEAST(1000000,nish_server_issue_feed.occurrences+1)
      WHERE nish_server_issue_feed.last_seen<=EXCLUDED.last_seen
        AND (nish_server_issue_feed.status<>'active' OR nish_server_issue_feed.last_seen<EXCLUDED.last_seen-interval '30 seconds')`, [service, code, timestamp])
    : client.query(`UPDATE nish_server_issue_feed SET status='resolved',last_seen=$3,resolved_at=$3
      WHERE service=$1 AND issue_code=$2 AND status='active' AND last_seen<=$3`, [service, code, timestamp]));
}

export function classifyBackendApiPath(pathname) {
  const path = String(pathname || "");
  if (["/api/auth", "/api/me", "/api/logout"].includes(path)) return "account";
  if (path === "/api/ai-database" || path.startsWith("/api/ai-database/")) return "file_vault";
  if (path === "/api/file-share" || path.startsWith("/api/file-share/")) return "file_share";
  if (path === "/api/ai-chat" || path === "/api/ai-memory") return "ai_chat";
  if (path === "/api/free-ai" || path.startsWith("/api/free-ai/")) return "free_ai";
  if (path === "/api/autopinger" || path.startsWith("/api/autopinger/")) return "autopinger";
  if (["/api/phones", "/api/phone-directive", "/api/keys", "/api/push"].includes(path)
      || path.startsWith("/api/phones/")) return "cloud_phone";
  if (path === "/api/friends" || path.startsWith("/api/friends/")
      || path === "/api/message-requests" || path.startsWith("/api/message-requests/")
      || path === "/api/chat" || path.startsWith("/api/chat/")
      || path === "/api/users" || /^\/api\/users\/[^/]+\/chat$/.test(path)) return "nish_chat";
  if (path === "/api/service-status" || path === "/api/presence" || path.startsWith("/api/presence/")
      || path === "/api/public-presence-snapshot") return "telemetry";
  if (path === "/api/ai-artifacts" || path.startsWith("/api/ai-artifacts/")
      || path === "/api/vision" || path === "/api/file-extract" || path === "/api/youtube-captions") return "pdf_studio";
  if (path.startsWith("/api/nish1/")) return "api_studio";
  return "";
}

export async function reportServerIssue(service, code = "service_unavailable", env = {}, now = Date.now()) {
  if (!validIssue(service, code)) return false;
  updateLocal(service, code, "active", now);
  try { await persistIssue(service, code, "active", env, now); }
  catch {
    // Emit only a fixed service/category pair. Driver errors and request context
    // are deliberately omitted so logs cannot contain credentials or user data.
    console.warn("[ncp service status] issue could not be persisted", { service, code });
  }
  return true;
}

export async function resolveServerIssue(service, code = "service_unavailable", env = {}, now = Date.now()) {
  if (!validIssue(service, code)) return false;
  const id = `${service}:${code}`;
  const previous = issueState.get(id);
  const timestamp = safeTime(now);
  if (previous?.status === "resolved") return false;
  if (previous && timestamp < safeTime(previous.last_seen, previous.updatedAt)) return false;
  const lastAttempt = Number(resolutionAttempts.get(id)) || 0;
  if (!previous && timestamp - lastAttempt < RESOLUTION_CHECK_INTERVAL_MS) return false;
  resolutionAttempts.set(id, timestamp);
  updateLocal(service, code, "resolved", timestamp);
  try { await persistIssue(service, code, "resolved", env, timestamp); }
  catch { console.warn("[ncp service status] recovery could not be persisted", { service, code }); }
  return true;
}

export async function readServerIssues(env = {}, now = Date.now(), { limit = MAX_ISSUES } = {}) {
  const timestamp = safeTime(now);
  const safeLimit = Math.max(1, Math.min(MAX_ISSUES, Math.floor(Number(limit) || MAX_ISSUES)));
  let rows = [];
  try {
    await ensureIssueTable(env);
    const result = await withDatabaseClient(env, client => client.query(`SELECT service,issue_code,status,first_seen,last_seen,occurrences
      FROM nish_server_issue_feed WHERE last_seen >= $1 ORDER BY last_seen DESC LIMIT $2`, [new Date(timestamp - MAX_AGE_MS), safeLimit]));
    rows = Array.isArray(result?.rows) ? result.rows : [];
  } catch {
    rows = [...issueState.values()];
  }
  const byId = new Map();
  for (const row of [...rows, ...issueState.values()]) {
    const issue = toIssue(row);
    if (!issue) continue;
    const previous = byId.get(issue.id);
    if (!previous || issue.updatedAt >= previous.updatedAt) byId.set(issue.id, issue);
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, safeLimit);
}

export function getServerIssueCopy(service) {
  return Object.hasOwn(ISSUE_COPY, service) ? ISSUE_COPY[service] : null;
}

export function clearLocalServerIssuesForTests() {
  issueState.clear();
}

export const SERVER_ISSUE_LIMIT = MAX_ISSUES;
