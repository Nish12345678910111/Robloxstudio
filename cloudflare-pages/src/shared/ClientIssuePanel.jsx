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
  const services = useMemo(() => snapshot?.services || [], [snapshot]);
  const activeCount = snapshot?.activeCount || 0;
  const hasUnverifiedServices = services.some(service => service.status === "unverified");
  const hasReportedProblems = activeCount > 0 || services.some(service => ["degraded", "unavailable"].includes(service.status));
  const hasIncompleteStatus = services.some(service => ["unverified", "not_configured"].includes(service.status));
  const statusText = serviceStatusSummary(snapshot, snapshotSource, loading);
  const footerMessage = snapshotSource === "cached"
    ? "Live check failed; this is the last saved result. Current health may differ."
    : snapshotSource === "offline" && !loading
      ? "Live status is offline; services are marked unknown and will retry."
      : hasUnverifiedServices
        ? "Some checks could not confirm current health; updates will retry automatically."
        : "Updates automatically every 15 seconds.";
  const updatedMessage = snapshotSource === "cached"
    ? `Last successful check ${formatTime(snapshot.checkedAt)}`
    : snapshotSource === "offline" ? "No saved status on this device"
      : snapshot?.checkedAt ? `Updated ${formatTime(snapshot.checkedAt)}` : "";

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
    const interval = window.setInterval(load, 15_000);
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

  return <aside className={`client-issue-panel${snapshotSource !== "live" ? ` is-${snapshotSource}` : ""}`} aria-label="Production service status">
    <div className="client-issue-panel-heading">
      <div><p>PRODUCTION STATUS <i /></p><h2>Service status</h2></div>
      <span className={`client-issue-summary${hasReportedProblems ? " has-issues" : ""}${hasIncompleteStatus && !hasReportedProblems ? " is-incomplete" : ""}${snapshotSource !== "live" ? " is-stale" : ""}`}>
        <i aria-hidden="true" />{statusText}
      </span>
    </div>
    <div className="client-issue-scroll" role="region" aria-label="Service availability details" aria-live="polite" aria-relevant="text" aria-busy={loading} tabIndex={0}>
      {services.length ? <ol>
        {services.map(service => <li key={service.id} className={`client-issue-row is-${service.status}`}>
          <span className="client-issue-dot" aria-hidden="true" />
          <span className="client-issue-copy"><b>{service.label}</b><small>{service.message}</small></span>
          <span className="client-issue-meta">
            <b>{serviceStatusLabel(service.status, snapshotSource)}</b>
            <time dateTime={isoTime(service.checkedAt)}>{formatTime(service.checkedAt)}</time>
          </span>
        </li>)}
      </ol> : <p className="client-issue-empty"><span aria-hidden="true">!</span>Service health is unknown until a status check succeeds.</p>}
    </div>
    <div className="client-issue-panel-foot">
      <div><p>{footerMessage}</p><span className="client-issue-updated">{updatedMessage}</span></div>
      <button type="button" onClick={() => { setLoading(true); setRefreshNonce(current => current + 1); }} disabled={loading} aria-label="Refresh service status">{loading ? "Checking…" : "Refresh"}</button>
    </div>
  </aside>;
}
