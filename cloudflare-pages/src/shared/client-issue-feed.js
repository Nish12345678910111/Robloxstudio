import { FREE_AI_API_PATH } from "./free-ai-models.js";

const MAX_CLIENT_ISSUES = 12;
const EMPTY_ISSUES = Object.freeze([]);

// This is a local, in-memory status feed. Only fixed, reviewed issue codes and
// copy can enter it; request URLs, response bodies, account values, and errors
// are intentionally never retained or sent anywhere.
const ISSUE_COPY = Object.freeze({
  account: Object.freeze({
    session_unavailable: Object.freeze({ label: "Account", message: "Account status could not be verified. Account-only actions are paused.", severity: "error" }),
    login_pending: Object.freeze({ label: "Sign-in", message: "Sign-in is in progress.", severity: "info" }),
    login_rejected: Object.freeze({ label: "Sign-in", message: "The sign-in attempt was not accepted. Check the form and try again.", severity: "warning" }),
    login_unavailable: Object.freeze({ label: "Sign-in", message: "The sign-in service could not complete the request.", severity: "error" }),
    signup_pending: Object.freeze({ label: "Account creation", message: "Account creation is in progress.", severity: "info" }),
    signup_rejected: Object.freeze({ label: "Account creation", message: "The account creation request was not completed.", severity: "warning" }),
    signup_unavailable: Object.freeze({ label: "Account creation", message: "The account creation service could not complete the request.", severity: "error" }),
  }),
  autopinger: Object.freeze({
    account_required: Object.freeze({ label: "Auto Pinger", message: "Saved monitors need a verified account. The public preview does not load or change them.", severity: "info" }),
    service_unavailable: Object.freeze({ label: "Auto Pinger", message: "Saved monitor service is unavailable. Monitor actions are paused.", severity: "error" }),
  }),
  servers: Object.freeze({
    health_unavailable: Object.freeze({ label: "Nish Servers", message: "A server health check did not complete. No server metrics are being inferred.", severity: "warning" }),
  }),
  ai_chat: Object.freeze({
    account_required: Object.freeze({ label: "Nish AI Chat", message: "The saved workspace needs a verified account. Public Free AI remains a separate option.", severity: "info" }),
    service_unavailable: Object.freeze({ label: "Nish AI Chat", message: "The account-backed AI service is unavailable. Private database access remains protected; no anonymous fallback is enabled.", severity: "error" }),
    memory_unavailable: Object.freeze({ label: "Account memory", message: "Account memory could not be verified. Memory writes are paused; chat history remains separate.", severity: "error" }),
  }),
  file_vault: Object.freeze({
    service_unavailable: Object.freeze({ label: "Private File Vault", message: "The private file service is unavailable. Stored file and memory actions are paused.", severity: "error" }),
    account_required: Object.freeze({ label: "Private File Vault", message: "A verified authorized account is required. No private file details were loaded.", severity: "info" }),
  }),
  ai_artifacts: Object.freeze({
    service_unavailable: Object.freeze({ label: "Private AI artifacts", message: "Stored AI artifact service is unavailable. Secure download actions are paused; local PDF files are unaffected.", severity: "error" }),
  }),
  pdf_studio: Object.freeze({
    account_required: Object.freeze({ label: "PDF Studio AI", message: "AI requests need a verified account. Local PDF tools remain available.", severity: "info" }),
    ai_unavailable: Object.freeze({ label: "PDF Studio AI", message: "AI actions are unavailable. Local PDF processing remains available; no database fallback is used.", severity: "error" }),
    local_operation_failed: Object.freeze({ label: "PDF Studio", message: "A local PDF operation could not complete. The file stays in this browser.", severity: "warning" }),
  }),
  cloud_phone: Object.freeze({
    service_unavailable: Object.freeze({ label: "Cloud Phone", message: "Cloud Phone could not verify its service. Private phone details are not shown.", severity: "error" }),
    account_required: Object.freeze({ label: "Cloud Phone", message: "A verified administrator account is required. No phone details were loaded.", severity: "info" }),
  }),
  nish_chat: Object.freeze({
    service_unavailable: Object.freeze({ label: "Nish Chat", message: "Nish Chat could not verify its service. Private conversations are not shown.", severity: "error" }),
    account_required: Object.freeze({ label: "Nish Chat", message: "A verified administrator account is required. No conversations were loaded.", severity: "info" }),
  }),
  production: Object.freeze({
    operation_failed: Object.freeze({ label: "Production tool", message: "A production operation could not complete. Review the message on that tool.", severity: "warning" }),
    api_request_failed: Object.freeze({ label: "API Studio", message: "The direct request did not complete. Only the endpoint you chose was contacted.", severity: "warning" }),
    service_unavailable: Object.freeze({ label: "Production service", message: "A production service returned an unavailable response.", severity: "error" }),
  }),
  free_ai: Object.freeze({
    service_unavailable: Object.freeze({ label: "Public Free AI", message: "Public Free AI is unavailable. It remains separate from account-backed Nish AI Chat.", severity: "error" }),
  }),
  telemetry: Object.freeze({
    snapshot_unavailable: Object.freeze({ label: "Aggregate telemetry", message: "The shared aggregate snapshot is unavailable. Counts remain unavailable rather than estimated.", severity: "warning" }),
  }),
  runtime: Object.freeze({
    uncaught_error: Object.freeze({ label: "Browser runtime", message: "A browser-side script error was detected. Sensitive error details are not collected.", severity: "error" }),
    unhandled_rejection: Object.freeze({ label: "Browser runtime", message: "An unhandled browser operation was detected. Sensitive error details are not collected.", severity: "error" }),
  }),
});

const ISSUE_SESSION_KEY = "nish-client-issues-v1";
const MAX_ISSUE_AGE_MS = 24 * 60 * 60 * 1000;
const subscribers = new Set();
const installedFetchMonitors = new WeakMap();
const installedErrorMonitors = new WeakMap();

function copyFor(service, code) {
  if (typeof service !== "string" || typeof code !== "string") return null;
  if (!Object.hasOwn(ISSUE_COPY, service)) return null;
  const serviceCopy = ISSUE_COPY[service];
  return Object.hasOwn(serviceCopy, code) ? serviceCopy[code] : null;
}

function issueSessionStorage() {
  try { return globalThis.window?.sessionStorage || null; }
  catch { return null; }
}

function loadPersistedIssues() {
  const storage = issueSessionStorage();
  if (!storage?.getItem) return EMPTY_ISSUES;
  try {
    const stored = JSON.parse(storage.getItem(ISSUE_SESSION_KEY) || "null");
    if (!Array.isArray(stored)) return EMPTY_ISSUES;
    const now = Date.now();
    const safe = stored.slice(-MAX_CLIENT_ISSUES).flatMap(item => {
      const copy = copyFor(item?.service, item?.code);
      const status = item?.status === "resolved" ? "resolved" : item?.status === "active" ? "active" : "";
      const updatedAt = Number(item?.updatedAt);
      const firstSeenAt = Number(item?.firstSeenAt);
      if (!copy || !status || !Number.isFinite(updatedAt) || !Number.isFinite(firstSeenAt) || updatedAt > now + 60_000 || now - updatedAt > MAX_ISSUE_AGE_MS) return [];
      return [Object.freeze({
        id: `${item.service}:${item.code}`,
        service: item.service,
        code: item.code,
        label: copy.label,
        message: status === "resolved" ? `${copy.message} Recovery was observed.` : copy.message,
        severity: copy.severity,
        status,
        firstSeenAt,
        updatedAt,
      })];
    });
    return safe.length ? Object.freeze(safe) : EMPTY_ISSUES;
  } catch { return EMPTY_ISSUES; }
}

let issues = loadPersistedIssues();

function persistIssues() {
  const storage = issueSessionStorage();
  if (!storage?.setItem) return;
  try {
    if (!issues.length) {
      storage.removeItem?.(ISSUE_SESSION_KEY);
      return;
    }
    storage.setItem(ISSUE_SESSION_KEY, JSON.stringify(issues.map(({ service, code, status, firstSeenAt, updatedAt }) => ({ service, code, status, firstSeenAt, updatedAt }))));
  } catch {}
}

function notify() {
  for (const subscriber of [...subscribers]) {
    try { subscriber(); } catch {}
  }
}

export function subscribeToClientIssues(callback) {
  if (typeof callback !== "function") return () => {};
  subscribers.add(callback);
  return () => subscribers.delete(callback);
}

export function getClientIssuesSnapshot() {
  return issues;
}

export function getClientIssuesServerSnapshot() {
  return EMPTY_ISSUES;
}

export function pruneExpiredClientIssues(now = Date.now()) {
  const timestamp = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const fresh = issues.filter(item => Number.isFinite(item.updatedAt) && timestamp - item.updatedAt <= MAX_ISSUE_AGE_MS);
  if (fresh.length === issues.length) return false;
  issues = fresh.length ? Object.freeze(fresh) : EMPTY_ISSUES;
  persistIssues();
  notify();
  return true;
}

export function reportClientIssue(service, code, now = Date.now()) {
  const copy = copyFor(service, code);
  if (!copy) return false;
  const id = `${service}:${code}`;
  const timestamp = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const existing = issues.find(item => item.id === id);
  const next = Object.freeze({
    id,
    service,
    code,
    label: copy.label,
    message: copy.message,
    severity: copy.severity,
    status: "active",
    firstSeenAt: existing?.firstSeenAt || timestamp,
    updatedAt: timestamp,
  });
  issues = Object.freeze([...issues.filter(item => item.id !== id), next].slice(-MAX_CLIENT_ISSUES));
  persistIssues();
  notify();
  return true;
}

export function resolveClientIssue(service, code, now = Date.now()) {
  const copy = copyFor(service, code);
  if (!copy) return false;
  const id = `${service}:${code}`;
  const existing = issues.find(item => item.id === id);
  if (!existing || existing.status === "resolved") return false;
  const timestamp = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  issues = Object.freeze(issues.map(item => item.id === id
    ? Object.freeze({ ...item, status: "resolved", message: `${copy.message} Recovery was observed.`, updatedAt: timestamp })
    : item));
  persistIssues();
  notify();
  return true;
}

export function clearClientIssue(service, code) {
  if (!copyFor(service, code)) return false;
  const id = `${service}:${code}`;
  const next = issues.filter(item => item.id !== id);
  if (next.length === issues.length) return false;
  issues = Object.freeze(next);
  persistIssues();
  notify();
  return true;
}

export function clearResolvedClientIssues() {
  const next = issues.filter(item => item.status === "active");
  if (next.length === issues.length) return false;
  issues = next.length ? Object.freeze(next) : EMPTY_ISSUES;
  persistIssues();
  notify();
  return true;
}

function sameOriginApiPath(input, target) {
  const origin = target?.location?.origin;
  if (typeof origin !== "string" || !origin) return null;
  const raw = typeof input === "string" || input instanceof URL ? input : input?.url;
  if (typeof raw !== "string" && !(raw instanceof URL)) return null;
  try {
    const url = new URL(String(raw), origin);
    if (url.origin !== origin || (!url.pathname.startsWith("/api/") && url.pathname !== FREE_AI_API_PATH)) return null;
    return url.pathname;
  } catch { return null; }
}

function issueForApiPath(path) {
  if (path === FREE_AI_API_PATH) return ["free_ai", "service_unavailable"];
  if (path === "/api/auth") return null;
  if (path === "/api/me" || path === "/api/logout") return ["account", "session_unavailable"];
  if (path === "/api/users/presence") return null;
  if (path === "/api/autopinger/servers/latency") return ["servers", "health_unavailable"];
  if (path.startsWith("/api/autopinger/")) return ["autopinger", "service_unavailable"];
  if (path === "/api/ai-database" || path.startsWith("/api/ai-database/")) return ["file_vault", "service_unavailable"];
  if (path === "/api/ai-chat") return ["ai_chat", "service_unavailable"];
  if (path === "/api/ai-memory" || path.startsWith("/api/ai-memory/")) return ["ai_chat", "memory_unavailable"];
  if (path === "/api/ai-artifacts" || path.startsWith("/api/ai-artifacts/")) return ["ai_artifacts", "service_unavailable"];
  if (path === "/api/vision" || path === "/api/file-extract" || path === "/api/youtube-captions") return ["production", "service_unavailable"];
  if (path.startsWith("/api/phones")) return ["cloud_phone", "service_unavailable"];
  if (path === "/api/friends" || path.startsWith("/api/friends/") || path === "/api/message-requests" || path.startsWith("/api/message-requests/") || path === "/api/push" || path === "/api/chat" || path.startsWith("/api/chat/") || path === "/api/users" || path.startsWith("/api/users/")) return ["nish_chat", "service_unavailable"];
  if (path === "/api/presence/snapshot") return ["telemetry", "snapshot_unavailable"];
  if (path === "/api/presence") return null;
  return ["production", "service_unavailable"];
}

function resolveApiIssue(path) {
  const issue = issueForApiPath(path);
  if (issue?.[0] === "production") {
    resolveClientIssue(...issue);
    return;
  }
  if (path === FREE_AI_API_PATH) resolveClientIssue("free_ai", "service_unavailable");
  else if (path === "/api/ai-chat") resolveClientIssue("ai_chat", "service_unavailable");
  else if (path === "/api/me" || path === "/api/logout") resolveClientIssue("account", "session_unavailable");
  else if (path.startsWith("/api/autopinger/servers/latency")) resolveClientIssue("servers", "health_unavailable");
  else if (path.startsWith("/api/autopinger/")) resolveClientIssue("autopinger", "service_unavailable");
  else if (path === "/api/ai-database" || path.startsWith("/api/ai-database/")) resolveClientIssue("file_vault", "service_unavailable");
  else if (path === "/api/ai-memory" || path.startsWith("/api/ai-memory/")) resolveClientIssue("ai_chat", "memory_unavailable");
  else if (path === "/api/ai-artifacts" || path.startsWith("/api/ai-artifacts/")) resolveClientIssue("ai_artifacts", "service_unavailable");
  else if (path === "/api/phones" || path.startsWith("/api/phones/")) resolveClientIssue("cloud_phone", "service_unavailable");
  else if (path === "/api/friends" || path.startsWith("/api/friends/") || path === "/api/message-requests" || path.startsWith("/api/message-requests/") || path === "/api/push" || path === "/api/chat" || path.startsWith("/api/chat/") || path === "/api/users" || path.startsWith("/api/users/")) resolveClientIssue("nish_chat", "service_unavailable");
  else if (path === "/api/presence/snapshot") resolveClientIssue("telemetry", "snapshot_unavailable");
}

export function installClientApiIssueMonitor(target = globalThis.window) {
  if (!target || typeof target !== "object" || typeof target.fetch !== "function" || !target.location?.origin) return () => {};
  const existing = installedFetchMonitors.get(target);
  if (existing) return existing.cleanup;
  const originalFetch = target.fetch;
  const wrappedFetch = function monitoredFetch(input, init) {
    const path = sameOriginApiPath(input, target);
    const issue = path ? issueForApiPath(path) : null;
    let result;
    try { result = originalFetch.call(target, input, init); }
    catch (error) {
      if (issue && error?.name !== "AbortError") reportClientIssue(...issue);
      return Promise.reject(error);
    }
    if (!path || !issue) return result;
    return Promise.resolve(result).then(response => {
      if (response && Number(response.status) >= 500) reportClientIssue(...issue);
      else if (response) resolveApiIssue(path);
      return response;
    }, error => {
      if (error?.name !== "AbortError") reportClientIssue(...issue);
      throw error;
    });
  };
  try { target.fetch = wrappedFetch; } catch { return () => {}; }
  let active = true;
  const cleanup = () => {
    if (!active) return;
    active = false;
    if (target.fetch === wrappedFetch) {
      try { target.fetch = originalFetch; } catch {}
    }
    installedFetchMonitors.delete(target);
  };
  installedFetchMonitors.set(target, { cleanup, wrappedFetch });
  return cleanup;
}

export function installGlobalClientErrorMonitor(target = globalThis.window) {
  if (!target || typeof target !== "object" || typeof target.addEventListener !== "function") return () => {};
  const existing = installedErrorMonitors.get(target);
  if (existing) return existing.cleanup;
  const onError = event => {
    if (event?.target && event.target !== target) return;
    reportClientIssue("runtime", "uncaught_error");
  };
  const onUnhandledRejection = () => reportClientIssue("runtime", "unhandled_rejection");
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onUnhandledRejection);
  let active = true;
  const cleanup = () => {
    if (!active) return;
    active = false;
    target.removeEventListener?.("error", onError);
    target.removeEventListener?.("unhandledrejection", onUnhandledRejection);
    installedErrorMonitors.delete(target);
  };
  installedErrorMonitors.set(target, { cleanup, onError, onUnhandledRejection });
  return cleanup;
}

export const CLIENT_ISSUE_LIMIT = MAX_CLIENT_ISSUES;
