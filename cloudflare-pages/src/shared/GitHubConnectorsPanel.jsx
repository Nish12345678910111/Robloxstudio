import { useCallback, useEffect, useMemo, useState } from "react";

function messageFrom(data, fallback) {
  return typeof data?.error === "string" && data.error.trim() ? data.error.slice(0, 240) : fallback;
}

export default function GitHubConnectorsPanel({ account = null, onClose, onStatusChange }) {
  const [search, setSearch] = useState("");
  const [repositorySearch, setRepositorySearch] = useState("");
  const [status, setStatus] = useState(null);
  const [activity, setActivity] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const updateStatus = useCallback(value => {
    setStatus(value);
    onStatusChange?.(value);
  }, [onStatusChange]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/github/status", { cache: "no-store", credentials: "same-origin" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(messageFrom(data, response.status === 401 ? "Sign in to manage connectors." : "GitHub status is unavailable."));
      updateStatus(data);
      if (data.connected) {
        const activityResponse = await fetch("/api/github/activity", { cache: "no-store", credentials: "same-origin" });
        const activityData = await activityResponse.json().catch(() => ({}));
        if (activityResponse.ok) setActivity(Array.isArray(activityData.activity) ? activityData.activity.slice(0, 8) : []);
      } else setActivity([]);
    } catch (reason) {
      setError(reason?.message || "GitHub status is unavailable.");
    } finally { setLoading(false); }
  }, [updateStatus]);

  useEffect(() => {
    void loadStatus();
    const onFocus = () => { void loadStatus(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadStatus]);

  const connectors = useMemo(() => [
    { id: "github", name: "GitHub", keywords: "github code repository pull request issue commits actions workflows runs", description: "Read a selected repository, inspect Actions workflows, and propose reviewed changes or workflow runs." },
  ].filter(item => `${item.name} ${item.keywords} ${item.description}`.toLowerCase().includes(search.trim().toLowerCase())), [search]);

  const repositories = useMemo(() => {
    const rows = Array.isArray(status?.repositories) ? status.repositories : [];
    return rows.filter(item => String(item.fullName || "").toLowerCase().includes(repositorySearch.trim().toLowerCase()));
  }, [status?.repositories, repositorySearch]);

  async function selectRepository(event) {
    const repositoryId = event.target.value;
    if (!repositoryId) return;
    setSelecting(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/github/repository", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repositoryId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(messageFrom(data, "The active repository could not be changed."));
      setNotice(`Active repository: ${data.selectedRepository?.fullName || "updated"}`);
      await loadStatus();
    } catch (reason) { setError(reason?.message || "The active repository could not be changed."); }
    finally { setSelecting(false); }
  }

  async function disconnect() {
    setSelecting(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/github/disconnect", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" }, body: "{}",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(messageFrom(data, "GitHub could not be disconnected from this Nish account."));
      setNotice("GitHub was disconnected from this Nish account. Its GitHub installation remains unchanged.");
      await loadStatus();
    } catch (reason) { setError(reason?.message || "GitHub could not be disconnected."); }
    finally { setSelecting(false); }
  }

  const connected = status?.connected === true;
  const activeRepositoryId = status?.selectedRepository?.id ? String(status.selectedRepository.id) : "";
  const isSignedIn = Boolean(account?.id);
  const connectorStatus = connected ? String(status?.status || "active") : "disconnected";

  return <div className="temp-ai-connectors-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose?.(); }}>
    <section className="temp-ai-connectors-panel" role="dialog" aria-modal="true" aria-labelledby="temp-ai-connectors-title">
      <header className="temp-ai-connectors-header">
        <div><small>ACCOUNT INTEGRATIONS</small><h2 id="temp-ai-connectors-title">Connectors</h2><p>Connect tools to Nish AI Chat with repository access you control.</p></div>
        <button type="button" aria-label="Close Connectors" onClick={onClose}>×</button>
      </header>
      <label className="temp-ai-connectors-search"><span aria-hidden="true">⌕</span><input autoFocus type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search connectors" aria-label="Search connectors" /></label>
      {connectors.length ? connectors.map(connector => <article className="temp-ai-connector-card" key={connector.id}>
        <div className="temp-ai-connector-card-top">
          <span className="temp-ai-connector-icon" aria-hidden="true">⑂</span>
          <div className="temp-ai-connector-title"><b>{connector.name}</b><small>{connector.description}</small></div>
          {connected ? <span className={`temp-ai-connector-status is-${connectorStatus}`}>{connectorStatus === "active" ? "Connected" : connectorStatus === "suspended" ? "Suspended" : "Revoked"}</span> : <span className="temp-ai-connector-status">Not connected</span>}
        </div>
        {loading ? <p className="temp-ai-connectors-muted" role="status">Checking GitHub connection…</p> : <>
          {status?.configured === false && <p className="temp-ai-connectors-warning">GitHub App setup is not complete. Ask the Nish AI Chat administrator to configure the encrypted Vercel settings.</p>}
          {connected && <>
            <div className="temp-ai-connector-account"><span>GitHub account</span><b>@{status.accountLogin || "unknown"}</b><span className={`temp-ai-connector-status is-${status.status || "active"}`}>{status.status === "suspended" ? "Suspended" : status.status === "revoked" ? "Revoked" : "Active"}</span></div>
            {status.status === "active" && <div className="temp-ai-repository-picker">
              <label htmlFor="temp-ai-github-repository">Active repository</label>
              <input type="search" value={repositorySearch} onChange={event => setRepositorySearch(event.target.value)} placeholder="Find an installed repository" aria-label="Find an installed repository" />
              <select id="temp-ai-github-repository" value={activeRepositoryId} disabled={selecting || !repositories.length} onChange={selectRepository}>
                <option value="">{repositories.length ? "Select a repository before using GitHub tools" : "No repositories are available to this installation"}</option>
                {repositories.map(repository => <option key={repository.id} value={repository.id}>{repository.fullName}{repository.private ? " · private" : ""}</option>)}
              </select>
              <small>Tools receive an installation token scoped to this one active repository. Change the GitHub App's installed repository access in GitHub Settings.</small>
            </div>}
            {status.status === "suspended" && <p className="temp-ai-connectors-warning">This App installation is suspended. Restore it in GitHub, then refresh this panel.</p>}
            {status.status === "revoked" && <p className="temp-ai-connectors-warning">The installation was removed or revoked. Reconnect the GitHub App to continue.</p>}
            <div className="temp-ai-connector-actions">
              <a href="https://github.com/settings/installations" target="_blank" rel="noopener noreferrer">Manage in GitHub ↗</a>
              {status.status === "revoked" && <a href="/api/github/connect" target="_blank" rel="noopener noreferrer">Reconnect ↗</a>}
              <button type="button" className="is-danger" disabled={selecting} onClick={disconnect}>Disconnect</button>
            </div>
          </>}
          {!connected && <div className="temp-ai-connector-actions">
            <button type="button" disabled={!isSignedIn || status?.configured !== true} onClick={() => window.open("/api/github/connect", "_blank", "noopener,noreferrer")}>Connect GitHub</button>
            {!isSignedIn && <small>Sign in to connect a GitHub App installation.</small>}
          </div>}
        </>}
      </article>) : <p className="temp-ai-connectors-empty">No connectors match “{search.trim()}”.</p>}
      {notice && <p className="temp-ai-connectors-notice" role="status">{notice}</p>}
      {error && <p className="temp-ai-connectors-error" role="alert">{error}</p>}
      <div className="temp-ai-connectors-footer"><span>Only GitHub App installations and repositories granted in GitHub are available.</span><button type="button" onClick={() => void loadStatus()} disabled={loading}>Refresh status</button></div>
      {connected && activity.length > 0 && <section className="temp-ai-github-activity" aria-label="Recent GitHub connector activity">
        <h3>Recent approved activity</h3>
        <ul>{activity.map(entry => <li key={entry.id}><span><b>{String(entry.action || "GitHub action").replaceAll("_", " ")}</b><small>{entry.repository} · {entry.target}</small></span><small className={`is-${entry.outcome}`}>{entry.outcome}</small></li>)}</ul>
      </section>}
    </section>
  </div>;
}
