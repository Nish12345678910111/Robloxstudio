import { useEffect, useMemo, useState } from "react";
import "./service-status.css";

const SERVICE_COPY = Object.freeze({
  account: Object.freeze({ label: "Account services", available: "A server-side account-store check succeeded.", unavailable: "The server could not verify account-service health." }),
  file_vault: Object.freeze({ label: "Private file access", available: "A read-only check of configured private-file services succeeded.", degraded: "Some configured private-file services did not pass the read-only check.", unavailable: "The server could not verify private-file service health.", not_configured: "No private-file service is configured for this deployment." }),
  ai_chat: Object.freeze({ label: "Nish AI Chat", issue: "A recent server-side request failed. This shared status is not limited to this browser.", recovered: "A successful server-side response was observed after the issue." }),
  free_ai: Object.freeze({ label: "Public Free AI", issue: "A recent server-side request failed. This shared status is not limited to this browser.", recovered: "A successful server-side response was observed after the issue." }),
  autopinger: Object.freeze({ label: "Auto Pinger", issue: "A recent server-side request failed. This shared status is not limited to this browser.", recovered: "A successful server-side response was observed after the issue." }),
  cloud_phone: Object.freeze({ label: "Cloud Phone", issue: "A recent server-side request failed. This shared status is not limited to this browser.", recovered: "A successful server-side response was observed after the issue." }),
  nish_chat: Object.freeze({ label: "Nish Chat", issue: "A recent server-side request failed. This shared status is not limited to this browser.", recovered: "A successful server-side response was observed after the issue." }),
  telemetry: Object.freeze({ label: "Aggregate telemetry", issue: "A recent server-side request failed. This shared status is not limited to this browser.", recovered: "A successful server-side response was observed after the issue." }),
  pdf_studio: Object.freeze({ label: "PDF Studio AI", issue: "A recent server-side request failed. This shared status is not limited to this browser.", recovered: "A successful server-side response was observed after the issue." }),
  api_studio: Object.freeze({ label: "API Studio", issue: "A recent server-side request failed. This shared status is not limited to this browser.", recovered: "A successful server-side response was observed after the issue." }),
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
          : status === "recovered" ? copy.recovered || "A successful server-side response was observed after the issue."
            : status === "unavailable" ? copy.issue || copy.unavailable || "A server-side health check did not pass."
              : "No recent server-side outcome is recorded for this service.";
    return [{
      id: service.id,
      label: copy.label,
      status,
      message,
      checkedAt: timestamp(service.checkedAt) || issue?.updatedAt || 0,
    }];
  }) : [];
  return { services, checkedAt: timestamp(value.checkedAt), activeCount: issues.filter(issue => issue.status === "active").length };
}

function statusLabel(status) {
  if (status === "available") return "AVAILABLE";
  if (status === "degraded") return "DEGRADED";
  if (status === "unavailable") return "ISSUE";
  if (status === "not_configured") return "NOT CONFIGURED";
  if (status === "recovered") return "RECOVERED";
  return "NOT VERIFIED";
}

export default function ClientIssuePanel({ endpoint = "/api/service-status" } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const services = useMemo(() => snapshot?.services || [], [snapshot]);
  const activeCount = snapshot?.activeCount || 0;
  const statusText = failed
    ? snapshot ? "Refresh failed" : "Status unavailable"
    : loading ? "Checking services"
      : activeCount ? `${activeCount} issue${activeCount === 1 ? "" : "s"}`
        : "Shared server status";

  useEffect(() => {
    let mounted = true;
    let inFlight = false;
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(endpoint, {
          method: "GET",
          headers: { accept: "application/json" },
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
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
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [endpoint]);

  return <aside className="client-issue-panel" aria-label="Shared server service status">
    <div className="client-issue-panel-heading">
      <div><p>SHARED SERVER STATUS <i /></p><h2>Service status</h2></div>
      <span className={`client-issue-summary${activeCount || failed ? " has-issues" : ""}`}><i aria-hidden="true" />{statusText}</span>
    </div>
    <div className="client-issue-scroll" role="log" aria-live="polite" aria-relevant="additions text" tabIndex={0}>
      {services.length ? <ol>
        {services.map(service => <li key={service.id} className={`client-issue-row is-${service.status}`}>
          <span className="client-issue-dot" aria-hidden="true" />
          <span className="client-issue-copy"><b>{service.label}</b><small>{service.message}</small></span>
          <span className="client-issue-meta"><b>{statusLabel(service.status)}</b><time>{formatTime(service.checkedAt)}</time></span>
        </li>)}
      </ol> : <p className="client-issue-empty"><span aria-hidden="true">{failed ? "!" : "✦"}</span>{failed ? "Server status could not be loaded. Try again shortly." : loading ? "Checking production services…" : "No server status is available yet."}</p>}
    </div>
    <div className="client-issue-panel-foot"><p>Shared server-side checks and fixed issue categories are shown here. Some services remain unverified until a server-side check runs. No account values, request content, or raw errors are included.</p><span className="client-issue-updated">{snapshot?.checkedAt ? `Checked ${formatTime(snapshot.checkedAt)}` : ""}</span></div>
  </aside>;
}
