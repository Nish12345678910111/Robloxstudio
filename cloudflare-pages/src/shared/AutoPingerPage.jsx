import { useEffect, useRef, useState } from "react";
import { AUTO_PINGER_PAGE_META } from "./autopinger-seo.js";
import { AUTO_PINGER_PAGE_PATH } from "./autopinger-routes.js";
import { AUTO_PINGER_DEFAULT_REGION, getAutoPingerRegionLabel, isAutoPingerUsServer } from "../../../workers/suga/regions.js";
import { usePageMeta } from "./usePageMeta.js";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";
import ServerSelectionList from "./ServerSelectionList.jsx";
import ProductionAvailabilityState from "./ProductionAvailabilityState.jsx";
import { clearClientIssue, reportClientIssue, resolveClientIssue } from "./client-issue-feed.js";
import "./auto-pinger.css";

const MONITORS_API = "/api/autopinger/monitors";
const SERVER_HEALTH_API = "/api/autopinger/servers/latency";
const SERVER_HEALTH_POLL_MS = 10_000;
const MONITOR_LIST_POLL_MS = 10_000;
const SERVER_ERROR_MESSAGE = "There was a server error. Please try again shortly.";
const ICMP_SERVER_UNAVAILABLE_MESSAGE = "Choose a configured US Nish Server for ICMP checks.";
const PING_RESULT_POLL_MS = 3_000;
const MAX_PING_RESULT_POLL_ATTEMPTS = 14;
const INTERVALS = [
  [30, "30 seconds"],
  [60, "1 minute"],
  [300, "5 minutes"],
  [900, "15 minutes"],
  [3_600, "1 hour"],
  [21_600, "6 hours"],
  [86_400, "24 hours"],
];

function FixedAdSlot({ position }) {
  return <aside className="auto-pinger-ad" aria-label="Advertisement" data-position={position}>
    <span>ADVERTISEMENT</span>
    <div aria-hidden="true">Reserved placement</div>
  </aside>;
}

function formatTime(value) {
  if (!value) return "Not checked yet";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date) : "Not checked yet";
}

function statusLabel(monitor) {
  const type = monitor.monitorType || "http";
  if (type === "icmp") {
    const labels = { icmp_response: "Host reachable", icmp_timeout: "No ICMP reply", icmp_error: "ICMP check failed", icmp_unavailable: "ICMP unavailable" };
    return labels[monitor.lastResult] || ({ dns_error: "DNS lookup failed", blocked_target: "Target blocked", request_error: "Ping failed" }[monitor.lastResult] || "Not checked yet");
  }
  if (monitor.monitorType === "keyword") {
    if (monitor.lastResult === "keyword_match") return "Keyword found";
    if (monitor.lastResult === "keyword_missing") return "Keyword missing";
    if (monitor.lastResult === "keyword_unverified") return "Keyword check limited";
  }
  if (monitor.lastStatusCode != null) return `HTTP ${monitor.lastStatusCode}`;
  const labels = {
    timeout: "Timed out",
    dns_error: "DNS lookup failed",
    blocked_target: "Target blocked",
    tls_error: "TLS error",
    connect_error: "Connection failed",
    request_error: "Request failed",
  };
  return labels[monitor.lastResult] || "Not checked yet";
}

function statusTone(monitor) {
  if (["http_response", "keyword_match", "icmp_response"].includes(monitor.lastResult)) return "good";
  if (monitor.lastResult === "keyword_unverified") return "neutral";
  if (monitor.lastResult === "http_error" || monitor.lastResult) return "bad";
  return "neutral";
}

function monitorTypeLabel(monitor) {
  if (monitor.monitorType === "icmp") return "ICMP PING";
  if (monitor.monitorType === "keyword") return "KEYWORD · GET";
  return `${monitor.method || "GET"} · HTTP`;
}

function targetFieldLabel(type) {
  return type === "icmp" ? "Public hostname or IP" : "Target URL";
}

function serverLabel(region, servers) {
  return servers.find(server => server.id === region)?.label || getAutoPingerRegionLabel(region);
}

async function readJson(response) {
  return response.json().catch(() => ({}));
}

function userFacingError(error, fallback = SERVER_ERROR_MESSAGE) {
  if (error instanceof TypeError) return SERVER_ERROR_MESSAGE;
  return error instanceof Error ? error.message : fallback;
}

export default function AutoPingerPage() {
  usePageMeta(AUTO_PINGER_PAGE_META);
  const [access, setAccess] = useState("checking");
  const [monitors, setMonitors] = useState([]);
  const [limit, setLimit] = useState(25);
  const [servers, setServers] = useState([]);
  const [serverHealthChecks, setServerHealthChecks] = useState({});
  const [serverConfigStatus, setServerConfigStatus] = useState("loading");
  const [serverRegion, setServerRegion] = useState("");
  const [pageError, setPageError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [pendingPings, setPendingPings] = useState(() => new Set());
  const [targetUrl, setTargetUrl] = useState("");
  const [monitorType, setMonitorType] = useState("http");
  const [keyword, setKeyword] = useState("");
  const [method, setMethod] = useState("GET");
  const [intervalSeconds, setIntervalSeconds] = useState(60);
  const [editingId, setEditingId] = useState("");
  const [editDraft, setEditDraft] = useState({ targetUrl: "", monitorType: "http", keyword: "", method: "GET", intervalSeconds: 60, serverRegion: "" });
  const timers = useRef(new Map());
  const pingPollVersions = useRef(new Map());
  const serverIds = servers.map(server => server.id).join(",");

  function pausePrivateMonitorActions(nextAccess) {
    setAccess(nextAccess);
    setMonitors([]);
    setServers([]);
    setServerHealthChecks({});
    setServerRegion("");
    setServerConfigStatus("failed");
    setPendingPings(new Set());
    setBusyKey("");
    setEditingId("");
    setTargetUrl("");
    setKeyword("");
    setEditDraft({ targetUrl: "", monitorType: "http", keyword: "", method: "GET", intervalSeconds: 60, serverRegion: "" });
    setPageError("");
    setNotice("");
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
    pingPollVersions.current.clear();
  }

  async function fetchMonitorList({ quiet = false, preserveOnError = false, signal } = {}) {
    try {
      const response = await fetch(MONITORS_API, {
        cache: "no-store",
        credentials: "same-origin",
        ...(signal ? { signal } : {}),
      });
      const data = await readJson(response);
      if (signal?.aborted) return false;
      if (response.status === 401) {
        pausePrivateMonitorActions("guest");
        reportClientIssue("autopinger", "account_required");
        return false;
      }
      if (!response.ok || !Array.isArray(data.monitors) || data.monitors.some(monitor => !monitor || typeof monitor !== "object" || Array.isArray(monitor) || typeof monitor.id !== "string" || typeof monitor.targetUrl !== "string")) throw new Error("Saved monitors are unavailable.");
      const nextMonitors = data.monitors;
      setMonitors(nextMonitors);
      setLimit(Number(data.limit) > 0 ? Number(data.limit) : 25);
      const configuredServers = Array.isArray(data.servers)
        ? data.servers.filter(server => server && typeof server.id === "string" && typeof server.label === "string")
        : [];
      const nextServers = configuredServers;
      setServers(nextServers);
      setServerConfigStatus("ready");
      setServerRegion(current => nextServers.some(server => server.id === current)
        ? current
        : (nextServers.some(server => server.id === data.defaultServerRegion) ? data.defaultServerRegion : nextServers[0]?.id || ""));
      if (!quiet) setPageError("");
      clearClientIssue("autopinger", "account_required");
      resolveClientIssue("autopinger", "service_unavailable");
      return nextMonitors;
    } catch {
      if (signal?.aborted) return false;
      reportClientIssue("autopinger", "service_unavailable");
      if (!preserveOnError) {
        pausePrivateMonitorActions("offline");
        setPageError("Saved monitors are temporarily unavailable. No monitor data was changed.");
      }
      return false;
    }
  }

  function finishPingPolling(monitorId, version, { completed = false, delayed = false } = {}) {
    if (pingPollVersions.current.get(monitorId) !== version) return;
    const timer = timers.current.get(monitorId);
    if (timer) clearTimeout(timer);
    timers.current.delete(monitorId);
    pingPollVersions.current.set(monitorId, version + 1);
    setPendingPings(current => {
      const next = new Set(current);
      next.delete(monitorId);
      return next;
    });
    if (completed) setNotice("Ping complete. The latest result is shown.");
    else if (delayed) setNotice("This ping is taking longer than expected. Refresh the list to see the latest result.");
  }

  function cancelPingPolling(monitorId) {
    const timer = timers.current.get(monitorId);
    if (timer) clearTimeout(timer);
    timers.current.delete(monitorId);
    pingPollVersions.current.set(monitorId, (pingPollVersions.current.get(monitorId) || 0) + 1);
    setPendingPings(current => {
      const next = new Set(current);
      next.delete(monitorId);
      return next;
    });
  }

  function schedulePingResultPolling(monitorId, previousCheckedAt, attempt, version) {
    const timer = setTimeout(async () => {
      if (pingPollVersions.current.get(monitorId) !== version) return;
      timers.current.delete(monitorId);
      const refreshed = await fetchMonitorList({ quiet: true });
      if (pingPollVersions.current.get(monitorId) !== version) return;
      if (!Array.isArray(refreshed)) {
        finishPingPolling(monitorId, version, { delayed: true });
        return;
      }
      const latest = refreshed.find(item => item.id === monitorId);
      if (!latest) {
        finishPingPolling(monitorId, version);
        return;
      }
      if (latest.lastCheckedAt && latest.lastCheckedAt !== previousCheckedAt) {
        finishPingPolling(monitorId, version, { completed: true });
        return;
      }
      if (attempt >= MAX_PING_RESULT_POLL_ATTEMPTS) {
        finishPingPolling(monitorId, version, { delayed: true });
        return;
      }
      schedulePingResultPolling(monitorId, previousCheckedAt, attempt + 1, version);
    }, PING_RESULT_POLL_MS);
    timers.current.set(monitorId, timer);
  }

  async function sendApi(path, methodName, body) {
    let response;
    try {
      response = await fetch(path, {
        method: methodName,
        cache: "no-store",
        credentials: "same-origin",
        ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
    } catch {
      pausePrivateMonitorActions("offline");
      reportClientIssue("autopinger", "service_unavailable");
      throw new Error(SERVER_ERROR_MESSAGE);
    }
    const data = await readJson(response);
    if (response.status === 401) {
      pausePrivateMonitorActions("guest");
      reportClientIssue("autopinger", "account_required");
      throw new Error("Sign in to manage saved targets. No monitor data is shown in the public preview.");
    }
    if (!response.ok) {
      if (response.status >= 500) {
        pausePrivateMonitorActions("offline");
        reportClientIssue("autopinger", "service_unavailable");
        throw new Error(SERVER_ERROR_MESSAGE);
      }
      throw new Error(data.error || SERVER_ERROR_MESSAGE);
    }
    resolveClientIssue("autopinger", "service_unavailable");
    return data;
  }

  useEffect(() => {
    let live = true;
    async function verifySession() {
      try {
        const response = await fetch("/api/me", { cache: "no-store", credentials: "same-origin" });
        const data = await readJson(response);
        if (!live) return;
        if (response.status === 401) {
          pausePrivateMonitorActions("guest");
          reportClientIssue("autopinger", "account_required");
          return;
        }
        if (!response.ok) {
          pausePrivateMonitorActions("offline");
          reportClientIssue("account", "session_unavailable");
          setPageError("Account access could not be verified. Saved monitor actions are paused.");
          return;
        }
        if (!data.user) {
          pausePrivateMonitorActions("guest");
          reportClientIssue("autopinger", "account_required");
          return;
        }
        clearClientIssue("autopinger", "account_required");
        resolveClientIssue("account", "session_unavailable");
        setAccess("signed-in");
        await fetchMonitorList({ quiet: true });
      } catch {
        if (live) {
          pausePrivateMonitorActions("offline");
          reportClientIssue("account", "session_unavailable");
          setPageError("Account access could not be verified. Saved monitor actions are paused.");
        }
      }
    }
    void verifySession();
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (access !== "signed-in" || serverConfigStatus !== "ready") return undefined;
    let live = true;
    let pending = false;
    let controller = null;

    async function refreshMonitorList() {
      if (!live || pending) return;
      pending = true;
      controller = new AbortController();
      try {
        await fetchMonitorList({ quiet: true, preserveOnError: true, signal: controller.signal });
      } finally {
        pending = false;
        controller = null;
      }
    }

    const interval = setInterval(() => { void refreshMonitorList(); }, MONITOR_LIST_POLL_MS);
    return () => {
      live = false;
      clearInterval(interval);
      controller?.abort();
    };
  }, [access, serverConfigStatus]);

  useEffect(() => {
    if (access !== "signed-in" || serverConfigStatus !== "ready" || !serverIds) return undefined;
    const ids = serverIds.split(",").filter(Boolean);
    let live = true;
    let pending = false;
    let controller = null;

    async function refreshServerHealth() {
      if (!live || pending) return;
      pending = true;
      controller = new AbortController();
      try {
        const response = await fetch(SERVER_HEALTH_API, {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal,
        });
        const data = await readJson(response);
        if (!live) return;
        if (response.status === 401) {
          pausePrivateMonitorActions("guest");
          reportClientIssue("autopinger", "account_required");
          return;
        }
        if (!response.ok) throw new Error(data.error || SERVER_ERROR_MESSAGE);
        const returned = Array.isArray(data.servers) ? data.servers : [];
        const validPercent = value => Number.isFinite(value) && value >= 0 && value <= 100
          ? Math.round(value * 10) / 10
          : null;
        const next = {};
        for (const id of ids) {
          const check = returned.find(item => item?.id === id);
          const validStatus = ["healthy", "unavailable", "not_configured", "misconfigured"].includes(check?.status);
          const status = validStatus ? check.status : "unavailable";
          const cpuPercent = status === "healthy" ? validPercent(check.cpuPercent) : null;
          const memoryPercent = status === "healthy" ? validPercent(check.memoryPercent) : null;
          const metricsAvailable = status === "healthy" && check.metricsAvailable === true
            && (cpuPercent != null || memoryPercent != null);
          next[id] = {
            status,
            latencyMs: status === "healthy" && Number.isFinite(check.latencyMs) && check.latencyMs >= 0
              ? check.latencyMs
              : null,
            cpuPercent: metricsAvailable ? cpuPercent : null,
            memoryPercent: metricsAvailable ? memoryPercent : null,
            metricsAvailable,
            ...(typeof check.checkedAt === "string" && Number.isFinite(Date.parse(check.checkedAt))
              ? { checkedAt: check.checkedAt }
              : {}),
          };
        }
        setServerHealthChecks(next);
        if (Object.values(next).some(check => check.status === "unavailable" || check.status === "misconfigured")) {
          reportClientIssue("servers", "health_unavailable");
        } else {
          resolveClientIssue("servers", "health_unavailable");
        }
      } catch {
        if (live && !controller?.signal.aborted) {
          reportClientIssue("servers", "health_unavailable");
          setServerHealthChecks(Object.fromEntries(ids.map(id => [id, {
            status: "unavailable", latencyMs: null, cpuPercent: null, memoryPercent: null, metricsAvailable: false,
          }])));
        }
      } finally {
        pending = false;
      }
    }

    void refreshServerHealth();
    const interval = setInterval(() => { void refreshServerHealth(); }, SERVER_HEALTH_POLL_MS);
    return () => {
      live = false;
      clearInterval(interval);
      controller?.abort();
    };
  }, [access, serverConfigStatus, serverIds]);

  useEffect(() => () => {
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
    for (const [monitorId, version] of pingPollVersions.current.entries()) {
      pingPollVersions.current.set(monitorId, version + 1);
    }
  }, []);

  async function createMonitor(event) {
    event.preventDefault();
    if (serverConfigStatus !== "ready" || !servers.some(server => server.id === serverRegion)) {
      setPageError(serverConfigStatus === "failed"
        ? "Nish Server settings are unavailable. Refresh the list and try again."
        : "Choose an available Nish Server before saving.");
      return;
    }
    if (monitorType === "icmp" && !isAutoPingerUsServer(serverRegion)) {
      setPageError(ICMP_SERVER_UNAVAILABLE_MESSAGE);
      return;
    }
    setBusyKey("create");
    setPageError("");
    setNotice("");
    try {
      const data = await sendApi(MONITORS_API, "POST", {
        targetUrl,
        monitorType,
        method: monitorType === "http" ? method : "GET",
        ...(monitorType === "keyword" ? { keyword } : {}),
        intervalSeconds: Number(intervalSeconds),
        serverRegion,
      });
      setMonitors(current => [data.monitor, ...current]);
      setTargetUrl("");
      setNotice("Monitor saved. Its first check is queued.");
    } catch (error) {
      setPageError(userFacingError(error, "Could not save this monitor."));
    } finally { setBusyKey(""); }
  }

  async function updateMonitor(id, changes, successMessage) {
    setBusyKey(id);
    setPageError("");
    setNotice("");
    try {
      const data = await sendApi(`${MONITORS_API}/${encodeURIComponent(id)}`, "PATCH", changes);
      setMonitors(current => current.map(item => item.id === id ? data.monitor : item));
      setEditingId("");
      setNotice(successMessage);
    } catch (error) {
      setPageError(userFacingError(error, "Could not update this monitor."));
    } finally { setBusyKey(""); }
  }

  async function pingNow(monitor) {
    setBusyKey(`ping:${monitor.id}`);
    setPageError("");
    setNotice("");
    try {
      await sendApi(`${MONITORS_API}/${encodeURIComponent(monitor.id)}/ping`, "POST");
      const previous = timers.current.get(monitor.id);
      if (previous) clearTimeout(previous);
      const version = (pingPollVersions.current.get(monitor.id) || 0) + 1;
      pingPollVersions.current.set(monitor.id, version);
      setPendingPings(current => new Set(current).add(monitor.id));
      setNotice("One check has been queued. Waiting for the latest result.");
      schedulePingResultPolling(monitor.id, monitor.lastCheckedAt, 0, version);
    } catch (error) {
      setPageError(userFacingError(error, "Could not queue a check."));
    } finally { setBusyKey(""); }
  }

  async function deleteMonitor(monitor) {
    const confirmed = window.confirm("Delete this saved target and its latest check state? This action cannot be undone.");
    if (!confirmed) return;
    setBusyKey(`delete:${monitor.id}`);
    setPageError("");
    setNotice("");
    try {
      await sendApi(`${MONITORS_API}/${encodeURIComponent(monitor.id)}`, "DELETE");
      cancelPingPolling(monitor.id);
      setMonitors(current => current.filter(item => item.id !== monitor.id));
      setNotice("Target deleted.");
    } catch (error) {
      setPageError(userFacingError(error, "Could not delete this monitor."));
    } finally { setBusyKey(""); }
  }

  function beginEdit(monitor) {
    setEditingId(monitor.id);
    setEditDraft({
      targetUrl: monitor.targetUrl,
      monitorType: monitor.monitorType || "http",
      keyword: monitor.keyword || "",
      method: monitor.method === "HEAD" ? "HEAD" : "GET",
      intervalSeconds: monitor.intervalSeconds,
      serverRegion: servers.some(server => server.id === monitor.serverRegion) ? monitor.serverRegion : "",
    });
    setPageError("");
    setNotice("");
  }

  function saveMonitorEdit(event, monitorId) {
    event.preventDefault();
    if (editDraft.monitorType === "icmp" && editDraft.serverRegion && !isAutoPingerUsServer(editDraft.serverRegion)) {
      setPageError(ICMP_SERVER_UNAVAILABLE_MESSAGE);
      return;
    }
    const changes = {
      ...editDraft,
      method: editDraft.monitorType === "http" ? editDraft.method : "GET",
      keyword: editDraft.monitorType === "keyword" ? editDraft.keyword : null,
      intervalSeconds: Number(editDraft.intervalSeconds),
    };
    if (!changes.serverRegion) delete changes.serverRegion;
    void updateMonitor(monitorId, changes, "Monitor settings updated.");
  }

  const loginUrl = `/home/account/login?next=${encodeURIComponent(AUTO_PINGER_PAGE_PATH)}`;
  const signupUrl = `/home/account/signup?next=${encodeURIComponent(AUTO_PINGER_PAGE_PATH)}`;

  return <div className="auto-pinger-page">
    <div className="auto-pinger-orb auto-pinger-orb-one" aria-hidden="true" />
    <div className="auto-pinger-orb auto-pinger-orb-two" aria-hidden="true" />
    <header className="auto-pinger-header">
      <a className="auto-pinger-brand" href="/home" aria-label="Nish Productions home"><span className="auto-pinger-brand-mark">N</span><span><b>Nish Productions</b><small>MONITORING · AUTO PINGER</small></span></a>
      <nav aria-label="Main navigation"><a href="/home/productions">Productions</a><a href="/home">Home</a></nav>
    </header>

    <main className="auto-pinger-main">
      <section className="auto-pinger-hero">
        <p className="auto-pinger-eyebrow"><span /> PUBLIC ENDPOINT MONITORING</p>
        <h1>Auto <em>Pinger</em></h1>
        <p>Schedule HTTP status checks, GET keyword checks, or ICMP echo pings. Pause monitors, run an on-demand check, and see the latest result and measured latency.</p>
        <div className="auto-pinger-hero-pills"><span>GET / HEAD / KEYWORD / ICMP</span><span>30 seconds–24 hours</span><span>Private targets blocked</span></div>
      </section>

      <FixedAdSlot position="top" />

      {access === "checking" && <ProductionAvailabilityState compact mode="loading" product="Auto Pinger" title="Checking account access" description="Saved monitor data is not requested until account access has been verified." />}

      {access === "guest" && <ProductionAvailabilityState
        compact
        mode="guest"
        product="Auto Pinger"
        title="View Auto Pinger without signing in"
        description="Explore how public HTTP, keyword, and ICMP checks work. Saved targets, server selection, and monitor actions are account-scoped."
        note="No monitor URLs, results, or server configuration are loaded or changed in this public preview."
        icon="⌁"
        links={[{ href: loginUrl, label: "Sign in for saved monitors" }, { href: signupUrl, label: "Create an account" }, { href: "/home/productions", label: "Browse public productions" }]}
      />}

      {access === "offline" && <ProductionAvailabilityState
        compact
        mode="offline"
        product="Auto Pinger"
        title="Saved monitor service is offline"
        description="The production remains visible, but monitor list, save, edit, delete, and check actions are paused until the account service is available."
        note="No monitor URLs, check results, or server settings are shown or changed while this service is unavailable."
        icon="!"
        links={[{ href: loginUrl, label: "Account sign-in" }, { href: "/home/productions", label: "Browse public productions" }]}
        onRetry={() => { clearClientIssue("autopinger", "service_unavailable"); clearClientIssue("account", "session_unavailable"); window.location.reload(); }}
      />}

      {access === "signed-in" && serverConfigStatus === "loading" && <ProductionAvailabilityState compact mode="loading" product="Auto Pinger" title="Loading saved monitor workspace" description="Checking saved monitors and public server settings before enabling account-backed controls." />}

      {access === "signed-in" && serverConfigStatus !== "loading" && <>
        <section className="auto-pinger-dashboard-head">
          <div><p className="auto-pinger-eyebrow">SIGNED-IN DASHBOARD</p><h2>Your monitors</h2><p>{monitors.length} of {limit} saved targets</p></div>
          <button type="button" className="auto-pinger-secondary" onClick={() => void fetchMonitorList()} disabled={Boolean(busyKey)}>Refresh list</button>
        </section>

        {pageError && <p className="auto-pinger-alert" role="alert">{pageError}</p>}
        {notice && <p className="auto-pinger-notice" role="status">{notice}</p>}

        <section className="auto-pinger-create-card" aria-labelledby="auto-pinger-create-title">
          <div className="auto-pinger-card-heading"><div><span className="auto-pinger-section-index">01</span><div><p className="auto-pinger-eyebrow">NEW MONITOR</p><h2 id="auto-pinger-create-title">Add a public endpoint</h2></div></div><span className="auto-pinger-shield" aria-hidden="true">◈</span></div>
          <form onSubmit={createMonitor} className="auto-pinger-form">
            <label className="auto-pinger-field auto-pinger-url-field" htmlFor="auto-pinger-target"><span>{targetFieldLabel(monitorType)}</span><input id="auto-pinger-target" type={monitorType === "icmp" ? "text" : "url"} value={targetUrl} onChange={event => setTargetUrl(event.target.value)} placeholder={monitorType === "icmp" ? "example.com or 8.8.8.8" : "https://status.example.com/health"} maxLength={monitorType === "icmp" ? 253 : 2_048} required autoComplete={monitorType === "icmp" ? "off" : "url"} /></label>
            <div className="auto-pinger-controls">
              <ServerSelectionList
                id="auto-pinger-server"
                label="Nish Server"
                servers={servers}
                value={serverRegion}
                onChange={setServerRegion}
                disabled={serverConfigStatus !== "ready" || !servers.length}
                emptyText={serverConfigStatus === "failed" ? "Nish Servers unavailable" : "No Nish Server configured"}
                healthChecks={serverHealthChecks}
              />
              <label className="auto-pinger-field" htmlFor="auto-pinger-type"><span>Monitor type</span><select id="auto-pinger-type" value={monitorType} onChange={event => { const type = event.target.value; setMonitorType(type); if (type !== "http") setMethod("GET"); }}><option value="http">HTTP status</option><option value="keyword">GET keyword check</option><option value="icmp">ICMP ping</option></select></label>
              {monitorType === "http" && <label className="auto-pinger-field" htmlFor="auto-pinger-method"><span>Method</span><select id="auto-pinger-method" value={method} onChange={event => setMethod(event.target.value)}><option value="GET">GET · response check</option><option value="HEAD">HEAD · headers only</option></select></label>}
              {monitorType === "keyword" && <label className="auto-pinger-field" htmlFor="auto-pinger-keyword"><span>Expected response text</span><input id="auto-pinger-keyword" type="text" value={keyword} onChange={event => setKeyword(event.target.value)} placeholder="Text that must appear" maxLength={200} required /></label>}
              <label className="auto-pinger-field" htmlFor="auto-pinger-interval"><span>Interval</span><select id="auto-pinger-interval" value={intervalSeconds} onChange={event => setIntervalSeconds(Number(event.target.value))}>{INTERVALS.map(([seconds, label]) => <option key={seconds} value={seconds}>{label}</option>)}</select></label>
              <button type="submit" className="auto-pinger-primary auto-pinger-save" disabled={busyKey === "create" || monitors.length >= limit || serverConfigStatus !== "ready" || !servers.length || !serverRegion}>{busyKey === "create" ? "Saving…" : "Save monitor"}<span aria-hidden="true">↗</span></button>
            </div>
          </form>
          {serverConfigStatus === "ready" && !servers.length && <p className="auto-pinger-alert" role="status">No Nish Servers are available right now. Please try again later. If this continues, contact support.</p>}
          {serverConfigStatus === "failed" && !servers.length && <p className="auto-pinger-alert" role="status">Nish Server settings could not be loaded. Refresh the list before adding a monitor.</p>}
          <p className="auto-pinger-privacy-note"><b>Safety &amp; privacy:</b> HTTP(S) checks and ICMP pings accept public hosts only. Local, private, reserved, and cloud metadata addresses are blocked. URLs with embedded login details or credential-like query parameters are rejected. Keyword checks use GET, compare response text case-insensitively, and inspect at most 64 KiB. ICMP checks require the selected Nish Server to support outbound ICMP; some network routes may block it. Custom headers, passwords, and request bodies are not supported or saved.</p>
        </section>

        <section className="auto-pinger-monitor-list" aria-label="Saved monitors">
          {monitors.length === 0
            ? <div className="auto-pinger-empty"><span aria-hidden="true">⌁</span><h3>No monitors yet</h3><p>Add a public status or health endpoint to queue its first check.</p></div>
            : monitors.map((monitor, index) => <article className="auto-pinger-monitor" key={monitor.id}>
              <div className="auto-pinger-monitor-head">
                <div className="auto-pinger-monitor-title"><span className="auto-pinger-monitor-number">{String(index + 1).padStart(2, "0")}</span><div><p className="auto-pinger-eyebrow">{monitorTypeLabel(monitor)} · EVERY {INTERVALS.find(([seconds]) => seconds === monitor.intervalSeconds)?.[1] || `${monitor.intervalSeconds} seconds`}</p><h3 title={monitor.targetUrl}>{monitor.targetUrl}</h3></div></div>
                <span className={`auto-pinger-status ${monitor.enabled ? "enabled" : "paused"}`}><i />{monitor.enabled ? "ACTIVE" : "PAUSED"}</span>
              </div>

              {editingId === monitor.id && <form className="auto-pinger-edit-form" onSubmit={event => saveMonitorEdit(event, monitor.id)}>
                <label className="auto-pinger-field" htmlFor={`edit-target-${monitor.id}`}><span>{targetFieldLabel(editDraft.monitorType)}</span><input id={`edit-target-${monitor.id}`} type={editDraft.monitorType === "icmp" ? "text" : "url"} value={editDraft.targetUrl} onChange={event => setEditDraft(current => ({ ...current, targetUrl: event.target.value }))} placeholder={editDraft.monitorType === "icmp" ? "example.com or 8.8.8.8" : "https://status.example.com/health"} maxLength={editDraft.monitorType === "icmp" ? 253 : 2_048} required /></label>
                <div className="auto-pinger-controls">
                  <ServerSelectionList
                    id={`edit-server-${monitor.id}`}
                    label="Nish Server"
                    servers={servers}
                    value={editDraft.serverRegion}
                    onChange={serverRegion => setEditDraft(current => ({ ...current, serverRegion }))}
                    disabled={serverConfigStatus !== "ready" || !servers.length || busyKey === monitor.id}
                    emptyText={serverConfigStatus === "failed" ? "Nish Servers unavailable" : "No Nish Server configured"}
                    healthChecks={serverHealthChecks}
                  />
                  <label className="auto-pinger-field" htmlFor={`edit-type-${monitor.id}`}><span>Monitor type</span><select id={`edit-type-${monitor.id}`} value={editDraft.monitorType} onChange={event => { const type = event.target.value; setEditDraft(current => ({ ...current, monitorType: type, method: type === "http" ? current.method : "GET" })); }}><option value="http">HTTP status</option><option value="keyword">GET keyword check</option><option value="icmp">ICMP ping</option></select></label>
                  {editDraft.monitorType === "http" && <label className="auto-pinger-field" htmlFor={`edit-method-${monitor.id}`}><span>Method</span><select id={`edit-method-${monitor.id}`} value={editDraft.method} onChange={event => setEditDraft(current => ({ ...current, method: event.target.value }))}><option value="GET">GET</option><option value="HEAD">HEAD</option></select></label>}
                  {editDraft.monitorType === "keyword" && <label className="auto-pinger-field" htmlFor={`edit-keyword-${monitor.id}`}><span>Expected response text</span><input id={`edit-keyword-${monitor.id}`} type="text" value={editDraft.keyword} onChange={event => setEditDraft(current => ({ ...current, keyword: event.target.value }))} maxLength={200} required /></label>}
                  <label className="auto-pinger-field" htmlFor={`edit-interval-${monitor.id}`}><span>Interval</span><select id={`edit-interval-${monitor.id}`} value={editDraft.intervalSeconds} onChange={event => setEditDraft(current => ({ ...current, intervalSeconds: Number(event.target.value) }))}>{INTERVALS.map(([seconds, label]) => <option key={seconds} value={seconds}>{label}</option>)}</select></label>
                </div>
                <div className="auto-pinger-edit-actions"><button type="submit" className="auto-pinger-primary" disabled={busyKey === monitor.id}>{busyKey === monitor.id ? "Saving…" : "Save changes"}</button><button type="button" className="auto-pinger-secondary" onClick={() => setEditingId("")}>Cancel</button></div>
              </form>}

              <div className="auto-pinger-monitor-stats">
                <div className={`auto-pinger-result ${statusTone(monitor)}`}><span>LAST STATUS</span><b>{pendingPings.has(monitor.id) ? "PING QUEUED" : statusLabel(monitor)}</b></div>
                <div><span>LATENCY</span><b>{monitor.lastLatencyMs == null ? "—" : `${monitor.lastLatencyMs} ms`}</b></div>
                <div><span>LAST PINGED</span><b>{formatTime(monitor.lastCheckedAt)}</b></div>
                <div><span>NISH SERVER</span><b>{serverLabel(monitor.serverRegion || AUTO_PINGER_DEFAULT_REGION, servers)}</b></div>
                <div><span>SCHEDULE</span><b>{monitor.enabled ? INTERVALS.find(([seconds]) => seconds === monitor.intervalSeconds)?.[1] || `${monitor.intervalSeconds}s` : "Paused"}</b></div>
              </div>
              <div className="auto-pinger-monitor-actions">
                <button type="button" className="auto-pinger-primary" onClick={() => void pingNow(monitor)} disabled={Boolean(busyKey) || !monitor.enabled} title={monitor.enabled ? "Queue a manual check" : "Resume this monitor before requesting a manual check"}>{busyKey === `ping:${monitor.id}` ? "Queuing…" : "Ping now"}</button>
                <button type="button" className="auto-pinger-secondary" onClick={() => void updateMonitor(monitor.id, { enabled: !monitor.enabled }, monitor.enabled ? "Monitor paused." : "Monitor resumed.")} disabled={Boolean(busyKey)}>{monitor.enabled ? "Pause" : "Resume"}</button>
                <button type="button" className="auto-pinger-secondary" onClick={() => beginEdit(monitor)} disabled={Boolean(busyKey) || editingId === monitor.id}>Edit</button>
                <button type="button" className="auto-pinger-danger" onClick={() => void deleteMonitor(monitor)} disabled={Boolean(busyKey)}>Delete</button>
              </div>
            </article>)}
        </section>
      </>}

      <FixedAdSlot position="bottom" />
    </main>

    <footer className="auto-pinger-footer"><a href="/home">Nish Productions</a><span>Auto Pinger · Public endpoints only</span><LegalPolicyLinks /></footer>
  </div>;
}
