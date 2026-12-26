const MAX_CLIENT_ISSUES = 12;
const MAX_ISSUE_AGE_MS = 24 * 60 * 60 * 1000;
const EMPTY_ISSUES = Object.freeze([]);

// Small in-memory flags used by individual pages to pause protected controls.
// Cross-production reporting is sourced only from the server status endpoint.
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
    service_unavailable: Object.freeze({ label: "Nish AI Chat", message: "The AI service is temporarily unavailable. Existing private content stays protected.", severity: "error" }),
    memory_unavailable: Object.freeze({ label: "Account memory", message: "Account memory could not be verified. Memory writes are paused; chat history remains separate.", severity: "error" }),
  }),
  file_vault: Object.freeze({
    service_unavailable: Object.freeze({ label: "Private File Vault", message: "Private file access is temporarily unavailable. File and memory actions are paused.", severity: "error" }),
    account_required: Object.freeze({ label: "Private File Vault", message: "A verified authorized account is required. No private file details were loaded.", severity: "info" }),
  }),
  ai_artifacts: Object.freeze({
    service_unavailable: Object.freeze({ label: "Private AI artifacts", message: "Stored AI artifact service is unavailable. Secure download actions are paused; local PDF files are unaffected.", severity: "error" }),
  }),
  pdf_studio: Object.freeze({
    account_required: Object.freeze({ label: "PDF Studio AI", message: "AI requests need a verified account. Local PDF tools remain available.", severity: "info" }),
    ai_unavailable: Object.freeze({ label: "PDF Studio AI", message: "AI actions are unavailable. Local PDF processing remains available.", severity: "error" }),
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

const subscribers = new Set();
let issues = EMPTY_ISSUES;

function copyFor(service, code) {
  if (typeof service !== "string" || typeof code !== "string" || !Object.hasOwn(ISSUE_COPY, service)) return null;
  return Object.hasOwn(ISSUE_COPY[service], code) ? ISSUE_COPY[service][code] : null;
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

export function getClientIssuesSnapshot() { return issues; }
export function getClientIssuesServerSnapshot() { return EMPTY_ISSUES; }

export function pruneExpiredClientIssues(now = Date.now()) {
  const timestamp = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const fresh = issues.filter(item => Number.isFinite(item.updatedAt) && timestamp - item.updatedAt <= MAX_ISSUE_AGE_MS);
  if (fresh.length === issues.length) return false;
  issues = fresh.length ? Object.freeze(fresh) : EMPTY_ISSUES;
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
    id, service, code, label: copy.label, message: copy.message, severity: copy.severity,
    status: "active", firstSeenAt: existing?.firstSeenAt || timestamp, updatedAt: timestamp,
  });
  issues = Object.freeze([...issues.filter(item => item.id !== id), next].slice(-MAX_CLIENT_ISSUES));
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
  notify();
  return true;
}

export function clearClientIssue(service, code) {
  if (!copyFor(service, code)) return false;
  const id = `${service}:${code}`;
  const next = issues.filter(item => item.id !== id);
  if (next.length === issues.length) return false;
  issues = next.length ? Object.freeze(next) : EMPTY_ISSUES;
  notify();
  return true;
}

export function clearResolvedClientIssues() {
  const next = issues.filter(item => item.status === "active");
  if (next.length === issues.length) return false;
  issues = next.length ? Object.freeze(next) : EMPTY_ISSUES;
  notify();
  return true;
}

// Kept as no-op compatibility exports; browser fetch/runtime errors are not
// collected or persisted. Server-side outcomes feed the shared issue panel.
export function installClientApiIssueMonitor() { return () => {}; }
export function installGlobalClientErrorMonitor() { return () => {}; }

export const CLIENT_ISSUE_LIMIT = MAX_CLIENT_ISSUES;
