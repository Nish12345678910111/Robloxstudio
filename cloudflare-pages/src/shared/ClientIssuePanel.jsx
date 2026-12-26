import { useMemo, useSyncExternalStore } from "react";
import { clearResolvedClientIssues, getClientIssuesServerSnapshot, getClientIssuesSnapshot, subscribeToClientIssues } from "./client-issue-feed.js";
import "./service-status.css";

function formatTime(value) {
  if (!Number.isFinite(value)) return "Time unavailable";
  try { return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value)); }
  catch { return "Time unavailable"; }
}

export default function ClientIssuePanel() {
  const issues = useSyncExternalStore(subscribeToClientIssues, getClientIssuesSnapshot, getClientIssuesServerSnapshot);
  const visibleIssues = useMemo(() => [...issues].reverse(), [issues]);
  const activeCount = issues.filter(item => item.status === "active" && item.severity !== "info").length;
  const resolvedCount = issues.filter(item => item.status === "resolved").length;
  const statusLabel = activeCount ? `${activeCount} active` : issues.length ? "Recent activity" : "Listening in this tab";

  return <aside className="client-issue-panel" aria-label="Recent client-side service issues">
    <div className="client-issue-panel-heading">
      <div><p>LOCAL DIAGNOSTICS <i /> BROWSER SESSION</p><h2>Issue feed</h2></div>
      <span className={`client-issue-summary${activeCount ? " has-issues" : ""}`}><i aria-hidden="true" />{statusLabel}</span>
    </div>
    <div className="client-issue-scroll" role="log" aria-live="polite" aria-relevant="additions text" tabIndex={0}>
      {visibleIssues.length ? <ol>
        {visibleIssues.map(issue => <li key={issue.id} className={`client-issue-row is-${issue.severity}${issue.status === "resolved" ? " is-resolved" : ""}`}>
          <span className="client-issue-dot" aria-hidden="true" />
          <span className="client-issue-copy"><b>{issue.label}</b><small>{issue.message}</small></span>
          <span className="client-issue-meta"><b>{issue.status === "resolved" ? "RECOVERED" : issue.severity === "info" ? "INFO" : "CHECK"}</b><time dateTime={new Date(issue.updatedAt).toISOString()}>{formatTime(issue.updatedAt)}</time></span>
        </li>)}
      </ol> : <p className="client-issue-empty"><span aria-hidden="true">✦</span>No client-visible issues detected in this tab yet.</p>}
    </div>
    <div className="client-issue-panel-foot"><p>Only reviewed status codes and fixed copy are kept in this tab session. No usernames, messages, URLs, IPs, database details, or raw errors are saved or sent. Browser checks may miss backend issues this tab cannot observe.</p><button type="button" onClick={clearResolvedClientIssues} disabled={!resolvedCount}>Clear recovered</button></div>
  </aside>;
}
