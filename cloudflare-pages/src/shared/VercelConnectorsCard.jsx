import { useCallback, useEffect, useState } from "react";
import vercelMark from "../../../icons/assets/vercel-mark.svg";

const ACTION_LABELS = Object.freeze({
  project_create: "Create project",
  git_link: "Link GitHub repository",
  git_disconnect: "Disconnect Git provider",
  env_set: "Set environment variable",
  env_delete: "Delete environment variable",
  deployment_create: "Start deployment",
  deployment_delete: "Delete deployment",
  domain_add: "Add domain",
  domain_delete: "Remove domain",
});

function messageFrom(data, fallback) {
  return typeof data?.error === "string" && data.error.trim() ? data.error.slice(0, 240) : fallback;
}

export default function VercelConnectorsCard({ account = null }) {
  const [status, setStatus] = useState(null);
  const [policies, setPolicies] = useState([]);
  const [activity, setActivity] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyPolicyId, setBusyPolicyId] = useState("");
  const [connectBusy, setConnectBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [statusResponse, policyResponse, activityResponse] = await Promise.all([
        fetch("/api/vercel/status", { cache: "no-store", credentials: "same-origin" }),
        fetch("/api/vercel/policies", { cache: "no-store", credentials: "same-origin" }),
        fetch("/api/vercel/activity", { cache: "no-store", credentials: "same-origin" }),
      ]);
      const [statusData, policyData, activityData] = await Promise.all([
        statusResponse.json().catch(() => ({})),
        policyResponse.json().catch(() => ({})),
        activityResponse.json().catch(() => ({})),
      ]);
      if (statusResponse.status === 401 || policyResponse.status === 401) throw new Error("Sign in to manage the Vercel connector.");
      if (!statusResponse.ok) throw new Error(messageFrom(statusData, "Vercel status is unavailable."));
      setStatus(statusData);
      setPolicies(policyResponse.ok && Array.isArray(policyData.policies) ? policyData.policies.slice(0, 100) : []);
      setActivity(activityResponse.ok && Array.isArray(activityData.activity) ? activityData.activity.slice(0, 8) : []);
      if (!policyResponse.ok && !statusData.configured) setError(messageFrom(policyData, "Vercel approval rules are unavailable."));
    } catch (reason) {
      setError(reason?.message || "Vercel status is unavailable.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (account?.id) void load();
    else {
      setLoading(false);
      setStatus(null);
      setPolicies([]);
      setActivity([]);
      setError("");
    }
  }, [account?.id, load]);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("vercel");
    if (!result) return;
    setNotice(result === "connected" ? "Your Vercel account is connected." : result === "cancelled" ? "Vercel account connection was cancelled." : "Vercel could not connect. Check the connector setup and try again.");
    const url = new URL(window.location.href);
    url.searchParams.delete("vercel");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    if (result === "connected") void load();
  }, [load]);

  async function revokePolicy(policyId) {
    const id = String(policyId || "");
    if (!id || busyPolicyId) return;
    setBusyPolicyId(id);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/vercel/policies/revoke", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ policyId: id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(messageFrom(data, "The Vercel approval rule could not be revoked."));
      setNotice(data.removed ? "Always-approve rule revoked. Future matching writes will ask again." : "That approval rule was already removed.");
      await load();
    } catch (reason) { setError(reason?.message || "The Vercel approval rule could not be revoked."); }
    finally { setBusyPolicyId(""); }
  }

  async function connectAccount() {
    if (connectBusy) return;
    const authorizationWindow = window.open("about:blank", "_blank");
    if (!authorizationWindow) {
      setError("Allow pop-ups for this site to connect your Vercel account in a new tab.");
      return;
    }
    try { authorizationWindow.opener = null; } catch {}
    setConnectBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/vercel/connect", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" }, body: "{}",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(messageFrom(data, "Vercel connection could not be started."));
      const authorizeUrl = new URL(data.authorizeUrl);
      if (authorizeUrl.origin !== "https://vercel.com") throw new Error("The Vercel authorization link was invalid.");
      authorizationWindow.location.replace(authorizeUrl.toString());
      setNotice("Finish the Vercel authorization in the new tab, then refresh this panel.");
    } catch (reason) {
      try { authorizationWindow.close(); } catch {}
      setError(reason?.message || "Vercel connection could not be started.");
    } finally { setConnectBusy(false); }
  }

  async function disconnectAccount() {
    if (connectBusy || !window.confirm("Disconnect your Vercel account? Pending approvals and saved Vercel approval rules will be removed.")) return;
    setConnectBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/vercel/disconnect", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" }, body: "{}",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(messageFrom(data, "Your Vercel account could not be disconnected."));
      setNotice("Your saved Vercel authorization, pending approvals, and saved approval rules were removed. To revoke the integration grant, remove the integration from Vercel.");
      await load();
    } catch (reason) { setError(reason?.message || "Your Vercel account could not be disconnected."); }
    finally { setConnectBusy(false); }
  }

  const configured = status?.configured === true;
  const connected = status?.connected === true;
  const teams = Array.isArray(status?.teams) ? status.teams : [];
  const accountName = status?.account?.username || status?.account?.name || "Vercel account";

  return <article className="temp-ai-connector-card temp-ai-vercel-connector-card">
    <div className="temp-ai-connector-card-top">
      <span className="temp-ai-vercel-connector-icon" aria-hidden="true"><img src={vercelMark} alt="" /></span>
      <div className="temp-ai-connector-title"><b>Vercel</b><small>Read project and deployment status, inspect environment-variable names, and request reviewed project, deployment, domain, or environment changes.</small></div>
      {loading ? <span className="temp-ai-connector-status">Checking…</span> : <span className={`temp-ai-connector-status ${connected ? "is-active" : ""}`}>{connected ? "Connected" : configured ? "Ready to connect" : "Setup required"}</span>}
    </div>
    {!account?.id && <p className="temp-ai-connectors-muted">Sign in to connect your own Vercel account.</p>}
    {loading && <p className="temp-ai-connectors-muted" role="status">Checking Vercel status…</p>}
    {!loading && status && <>
      {!configured && <p className="temp-ai-connectors-warning">The site administrator must configure the Vercel OAuth app and encrypted credential storage on the server. No Vercel token is stored in this browser.</p>}
      {configured && !connected && <div className="temp-ai-vercel-connector-actions"><p className="temp-ai-connectors-muted">Connect your Vercel account to use the connector with your own permissions.</p><button type="button" disabled={connectBusy} onClick={() => void connectAccount()}>{connectBusy ? "Opening Vercel…" : "Connect Vercel account"}</button></div>}
      {connected && <>
        <div className="temp-ai-connector-account"><span>Your Vercel account</span><b>{accountName}</b><span className="temp-ai-connector-status is-active">Personal authorization</span></div>
        {status.scopedToTeam && <p className="temp-ai-connectors-muted">The site is restricted to its configured Vercel team, which must also be accessible to your connected account.</p>}
        {teams.length > 0 && <div className="temp-ai-vercel-team-list"><b>Available team scopes</b><ul>{teams.slice(0, 8).map(team => <li key={team.id}>{team.name}<small>{team.id === status.defaultTeamId ? "Default scope" : team.slug || team.id}</small></li>)}</ul></div>}
        {status.environmentEncryptionConfigured !== true && <p className="temp-ai-connectors-warning">Environment-variable updates are disabled until the administrator configures VERCEL_ENV_ENCRYPTION_KEY (at least 32 random characters).</p>}
        <p className="temp-ai-vercel-safety-note">All Vercel writes require approval unless you explicitly save a rule for that exact action and target. Environment-variable values are entered in the masked approval card, encrypted while awaiting approval, and never shown in previews, activity, or chat results. Secret changes always need individual approval.</p>
        <button type="button" disabled={connectBusy} onClick={() => void disconnectAccount()}>{connectBusy ? "Working…" : "Disconnect Vercel"}</button>
      </>}
      {connected && policies.length > 0 && <section className="temp-ai-vercel-policy-list" aria-label="Vercel always-approve rules">
        <h3>Always-approve rules</h3>
        <p>These rules are limited to the exact action and target in the named project and team. Revoke a rule to require approval again.</p>
        <ul>{policies.map(policy => <li key={policy.id}>
          <span><b>{ACTION_LABELS[policy.action] || String(policy.action).replaceAll("_", " ")}</b><small>{policy.projectName || policy.projectId || "Vercel account"}{policy.teamId ? ` · team ${policy.teamId}` : " · personal scope"} · {policy.target}</small></span>
          <button type="button" disabled={Boolean(busyPolicyId)} onClick={() => void revokePolicy(policy.id)}>{busyPolicyId === policy.id ? "Revoking…" : "Revoke"}</button>
        </li>)}</ul>
      </section>}
      {connected && activity.length > 0 && <section className="temp-ai-vercel-activity" aria-label="Recent Vercel approval activity"><h3>Recent approval activity</h3><ul>{activity.map(entry => <li key={entry.id}><span><b>{ACTION_LABELS[entry.action] || String(entry.action || "Vercel action").replaceAll("_", " ")}</b><small>{entry.projectName || entry.projectId || "Vercel"} · {entry.target}</small></span><small className={`is-${entry.outcome}`}>{entry.decision === "automatic" ? "Saved rule" : entry.outcome}</small></li>)}</ul></section>}
    </>}
    {notice && <p className="temp-ai-connectors-notice" role="status">{notice}</p>}
    {error && <p className="temp-ai-connectors-error" role="alert">{error}</p>}
    <div className="temp-ai-vercel-connector-actions"><button type="button" disabled={loading || !account?.id} onClick={() => void load()}>Refresh Vercel status</button></div>
  </article>;
}
