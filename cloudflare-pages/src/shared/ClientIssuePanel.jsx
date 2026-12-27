import { useEffect, useMemo, useState } from "react";
import "./service-status.css";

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

function timestamp(value) {
  if (Number.isFinite(Number(value)) && Number(value) > 0) return Number(value);
  if (typeof value !== "string") return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function formatTime(value) {
  const parsed = timestamp(value);
  if (!parsed) return "Not checked";
  try { return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(parsed)); }
  catch { return "Not checked"; }
}

function isoTime(value) {
  const parsed = timestamp(value);
  const date = new Date(parsed);
  return parsed && Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function safeSnapshot(value) {
  if (!value || typeof value !== "object" || value.ok !== true) return null;
  const issues = Array.isArray(value.issues) ? value.issues.slice(0, 12).flatMap(issue => {
    if (!issue || typeof issue !== "object" || typeof issue.service !== "string"
        || !Object.hasOwn(SERVICE_COPY, issue.service) || issue.code !== "service_unavailable"
        || !["active", "resolved"].includes(issue.status)) return [];
    const updatedAt = timestamp(issue.updatedAt);
    if (!updatedAt) return [];
    return [{ service: issue.service, status: issue.status, updatedAt }];
  }) : [];
  const issueByService = new Map();
  for (const issue of issues) {
    const previous = issueByService.get(issue.service);
    if (!previous || issue.updatedAt >= previous.updatedAt) issueByService.set(issue.service, issue);
  }
  const services = Array.isArray(value.services) ? value.services.slice(0, 12).flatMap(service => {
    if (!service || typeof service !== "object" || typeof service.id !== "string"
        || !Object.hasOwn(SERVICE_COPY, service.id) || !VALID_SERVICE_STATUSES.has(service.status)) return [];
    const copy = SERVICE_COPY[service.id];
    const issue = issueByService.get(service.id);
    const status = issue?.status === "resolved" ? "recovered"
      : issue?.status === "active" && service.status === "unverified" ? "unavailable" : service.status;
    const message = status === "available" ? copy.available
      : status === "degraded" ? copy.degraded || copy.unavailable || "Some service checks did not pass."
        : status === "not_configured" ? copy.not_configured || "This service is not configured."
          : status === "recovered" ? copy.recovered || "Service is responding again."
            : status === "unavailable" ? copy.issue || copy.unavailable || "A recent check did not pass."
              : "Waiting for a recent update.";
    return [{
      id: service.id,
      label: copy.label,
      status,
      message,
      checkedAt: timestamp(service.checkedAt) || issue?.updatedAt || 0,
    }];
  }) : [];
  const priority = { unavailable: 0, degraded: 1, not_configured: 2, recovered: 3, available: 4, unverified: 5 };
  services.sort((left, right) => (priority[left.status] ?? 9) - (priority[right.status] ?? 9));
  return { services, checkedAt: timestamp(value.checkedAt), activeCount: issues.filter(issue => issue.status === "active").length };
}

function statusLabel(status) {
  if (status === "available") return "AVAILABLE";
  if (status === "degraded") return "DEGRADED";
  if (status === "unavailable") return "ISSUE";
  if (status === "not_configured") return "NOT CONFIGURED";
  if (status === "recovered") return "RECOVERED";
  return "CHECKING";
}

export default function ClientIssuePanel({ endpoint = "/api/public-service-status" } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const services = useMemo(() => snapshot?.services || [], [snapshot]);
  const activeCount = snapshot?.activeCount || 0;
  const statusText = failed
    ? snapshot ? "Refresh failed" : "Status unavailable"
    : activeCount ? `${activeCount} issue${activeCount === 1 ? "" : "s"}`
      : loading ? "Checking services" : "No active issues";

  useEffect(() => {
    let mounted = true;
    let inFlight = false;
    const controller = new AbortController();
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      if (mounted) setLoading(true);
      try {
        const response = await fetch(endpoint, {
          method: "GET",
          headers: { accept: "application/json" },
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        });
        const data = await response.json().catch(() => null);
        const safe = response.ok ? safeSnapshot(data) : null;
        if (!safe) throw new Error("status unavailable");
        if (mounted) { setSnapshot(safe); setFailed(false); }
      } catch {
        if (mounted) setFailed(true);
      } finally {
        inFlight = false;
        if (mounted) setLoading(false);
      }
    };
    void load();
    const interval = window.setInterval(load, 15_000);
    const onFocus = () => { if (document.visibilityState !== "hidden") void load(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      mounted = false;
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [endpoint, refreshNonce]);

  return <aside className="client-issue-panel" aria-label="Production service status">
    <div className="client-issue-panel-heading">
      <div><p>PRODUCTION STATUS <i /></p><h2>Service status</h2></div>
      <span className={`client-issue-summary${activeCount || failed ? " has-issues" : ""}`}><i aria-hidden="true" />{statusText}</span>
    </div>
    <div className="client-issue-scroll" role="region" aria-label="Service availability details" aria-live="polite" aria-relevant="text" aria-busy={loading} tabIndex={0}>
      {services.length ? <ol>
        {services.map(service => <li key={service.id} className={`client-issue-row is-${service.status}`}>
          <span className="client-issue-dot" aria-hidden="true" />
          <span className="client-issue-copy"><b>{service.label}</b><small>{service.message}</small></span>
          <span className="client-issue-meta"><b>{statusLabel(service.status)}</b><time dateTime={isoTime(service.checkedAt)}>{formatTime(service.checkedAt)}</time></span>
        </li>)}
      </ol> : <p className="client-issue-empty"><span aria-hidden="true">{failed ? "!" : "✦"}</span>{failed ? "Status could not be loaded. Try again shortly." : loading ? "Checking production services…" : "Status is not available yet."}</p>}
    </div>
    <div className="client-issue-panel-foot">
      <div><p>Updates automatically every 15 seconds.</p><span className="client-issue-updated">{snapshot?.checkedAt ? `Updated ${formatTime(snapshot.checkedAt)}` : ""}</span></div>
      <button type="button" onClick={() => { setFailed(false); setLoading(true); setRefreshNonce(current => current + 1); }} disabled={loading} aria-label="Refresh service status">{loading ? "Checking…" : "Refresh"}</button>
    </div>
  </aside>;
}
