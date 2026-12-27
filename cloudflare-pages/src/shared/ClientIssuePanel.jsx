import { useEffect, useMemo, useRef, useState } from "react";
import {
  createOfflineServiceStatus,
  readCachedServiceStatus,
  requestServiceStatus,
  serviceStatusLabel,
  serviceStatusSummary,
} from "./client-issue-status.js";
import "./service-status.css";

const STATUS_REQUEST_TIMEOUT_MS = 5_000;
const STATUS_POLL_INTERVAL_MS = 30_000;

function browserStorage() {
  try { return typeof window === "undefined" ? null : window.localStorage; }
  catch { return null; }
}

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

export default function ClientIssuePanel({ endpoint = "/api/public-service-status" } = {}) {
  const [snapshot, setSnapshot] = useState(createOfflineServiceStatus);
  const [snapshotSource, setSnapshotSource] = useState("offline");
  const [loading, setLoading] = useState(true);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const lastGoodSnapshot = useRef(null);
  const issues = useMemo(() => snapshot?.issues || [], [snapshot]);
  const activeCount = snapshot?.activeCount || 0;
  const unverifiedCount = snapshot?.unverifiedCount || 0;
  const statusText = serviceStatusSummary(snapshot, snapshotSource, loading);
  const footerMessage = snapshotSource === "cached"
    ? "Live check failed; showing only last-known incidents. Current health may differ."
    : snapshotSource === "offline" && !loading
      ? "Live status is offline; current production health is unknown and will retry."
      : unverifiedCount > 0
        ? "Only reported issues are listed; some production checks are unverified."
        : "Showing reported issues and recent recoveries. Updates automatically every 30 seconds.";
  const updatedMessage = snapshotSource === "cached"
    ? `Last successful check ${formatTime(snapshot.checkedAt)}`
    : snapshotSource === "offline" ? "No saved incident list on this device"
      : snapshot?.checkedAt ? `Checked ${formatTime(snapshot.checkedAt)}` : "";
  const emptyMessage = snapshotSource === "offline"
    ? loading ? "Checking for production incidents…" : "Nish production health could not be verified; no incident list is available."
    : snapshotSource === "cached"
      ? "The last successful check recorded no incidents. Current health may differ."
      : unverifiedCount > 0
        ? "No active incidents are recorded. Some production checks are unverified."
        : "No active incidents are recorded.";

  useEffect(() => {
    let mounted = true;
    let inFlight = false;
    let activeController = null;

    const cachedAtStart = readCachedServiceStatus(browserStorage());
    if (cachedAtStart) {
      lastGoodSnapshot.current = cachedAtStart;
      setSnapshot(cachedAtStart);
      setSnapshotSource("cached");
    } else {
      setSnapshot(createOfflineServiceStatus());
      setSnapshotSource("offline");
    }

    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      const requestController = new AbortController();
      activeController = requestController;
      const timeout = window.setTimeout(() => requestController.abort(), STATUS_REQUEST_TIMEOUT_MS);
      if (mounted) setLoading(true);
      try {
        const result = await requestServiceStatus({
          endpoint,
          storage: browserStorage(),
          lastGoodSnapshot: lastGoodSnapshot.current,
          signal: requestController.signal,
        });
        lastGoodSnapshot.current = result.source === "offline" ? null : result.snapshot;
        if (mounted) {
          setSnapshot(result.snapshot);
          setSnapshotSource(result.source);
        }
      } finally {
        window.clearTimeout(timeout);
        if (activeController === requestController) activeController = null;
        inFlight = false;
        if (mounted) setLoading(false);
      }
    };

    void load();
    const interval = window.setInterval(load, STATUS_POLL_INTERVAL_MS);
    const onFocus = () => { if (document.visibilityState !== "hidden") void load(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      mounted = false;
      activeController?.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [endpoint, refreshNonce]);

  return <aside className={`client-issue-panel${snapshotSource !== "live" ? ` is-${snapshotSource}` : ""}`} aria-label="Production issues">
    <div className="client-issue-panel-heading">
      <div><p>PRODUCTION STATUS <i /></p><h2>Reported incidents</h2></div>
      <span className={`client-issue-summary${activeCount ? " has-issues" : ""}${snapshotSource === "live" && !activeCount && unverifiedCount > 0 ? " is-incomplete" : ""}${snapshotSource !== "live" ? " is-stale" : ""}`}>
        <i aria-hidden="true" />{statusText}
      </span>
    </div>
    <div className="client-issue-scroll" role="region" aria-label="Reported production incidents" aria-live="polite" aria-relevant="text" aria-busy={loading} tabIndex={0}>
      {issues.length ? <ol>
        {issues.map(issue => <li key={issue.id} className={`client-issue-row is-${issue.displayStatus}`}>
          <span className="client-issue-dot" aria-hidden="true" />
          <span className="client-issue-copy"><b>{issue.label}</b><small>{issue.message}</small></span>
          <span className="client-issue-meta">
            <b>{serviceStatusLabel(issue.displayStatus, snapshotSource)}</b>
            <time dateTime={isoTime(issue.updatedAt)}>{formatTime(issue.updatedAt)}</time>
          </span>
        </li>)}
      </ol> : <p className="client-issue-empty"><span aria-hidden="true">!</span>{emptyMessage}</p>}
    </div>
    <div className="client-issue-panel-foot">
      <div><p>{footerMessage}</p><span className="client-issue-updated">{updatedMessage}</span></div>
      <button type="button" onClick={() => { setLoading(true); setRefreshNonce(current => current + 1); }} disabled={loading} aria-label="Refresh production issues">{loading ? "Checking…" : "Refresh"}</button>
    </div>
  </aside>;
}
