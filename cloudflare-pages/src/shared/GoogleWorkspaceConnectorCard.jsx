import { useCallback, useEffect, useState } from "react";
import googleDriveIcon from "../../../icons/assets/google-drive.svg";
import googleDocsIcon from "../../../icons/assets/google-docs.svg";
import googleSheetsIcon from "../../../icons/assets/google-sheets.svg";
import googleSlidesIcon from "../../../icons/assets/google-slides.svg";

const GOOGLE_SETUP_PATH = "/nishaichat/google/document";

function messageFrom(data, fallback) {
  return typeof data?.error === "string" && data.error.trim() ? data.error.slice(0, 240) : fallback;
}

function approvalPolicyLabel(policyScope) {
  return policyScope === "all_create" ? "All Google file-creation tools"
    : policyScope === "docs_create" ? "Create Google Docs"
      : policyScope === "sheets_create" ? "Create Google Sheets"
        : policyScope === "slides_create" ? "Create Google Slides presentations"
          : "Unknown Google tool";
}

function policyDate(value) {
  const date = new Date(value || 0);
  return Number.isFinite(date.getTime()) && date.getTime() > 0
    ? `Saved ${date.toLocaleDateString([], { dateStyle: "medium" })}`
    : "Saved approval rule";
}

export default function GoogleWorkspaceConnectorCard({ account = null }) {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [connectBusy, setConnectBusy] = useState(false);
  const [busyPolicyScope, setBusyPolicyScope] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    if (!account?.id) {
      setLoading(false);
      setStatus(null);
      setError("");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/google/status", { cache: "no-store", credentials: "same-origin" });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) throw new Error("Sign in to manage the Google Workspace connector.");
      if (!response.ok) throw new Error(messageFrom(data, "Google Workspace status is unavailable."));
      setStatus(data);
    } catch (reason) {
      setError(reason?.message || "Google Workspace status is unavailable.");
    } finally { setLoading(false); }
  }, [account?.id]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("google");
    if (!result) return;
    setNotice(result === "connected" ? "Your Google account is connected." : result === "cancelled" ? "Google account connection was cancelled." : "Google could not connect. Check the setup guide and try again.");
    const url = new URL(window.location.href);
    url.searchParams.delete("google");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    if (result === "connected") void load();
  }, [load]);

  useEffect(() => {
    const onFocus = () => { void load(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  async function connectAccount() {
    if (connectBusy) return;
    const authorizationWindow = window.open("about:blank", "_blank");
    if (!authorizationWindow) {
      setError("Allow pop-ups for this site to connect your Google account in a new tab.");
      return;
    }
    try { authorizationWindow.opener = null; } catch {}
    setConnectBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/google/connect", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" }, body: "{}",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(messageFrom(data, "Google connection could not be started."));
      const authorizeUrl = new URL(data.authorizeUrl);
      if (authorizeUrl.origin !== "https://accounts.google.com" || authorizeUrl.pathname !== "/o/oauth2/v2/auth") throw new Error("The Google authorization link was invalid.");
      authorizationWindow.location.replace(authorizeUrl.toString());
      const missingPermissions = Array.isArray(status?.missingPermissions) ? status.missingPermissions : [];
      const missingCreateGrant = missingPermissions.some(permission => permission?.key === "create_files");
      setNotice(status?.connected && missingCreateGrant && missingPermissions.length === 1
        ? "Finish Google authorization in the new tab and grant the missing drive.file permission. File creation becomes available after Google saves the consent; Nish's saved approval rules still apply."
        : status?.connected && missingPermissions.length
          ? "Finish Google authorization in the new tab and approve the missing Google Workspace permissions listed in this panel."
          : status?.connected && status?.scopeStatusKnown !== true
            ? "Finish Google authorization in the new tab. This server did not report scope details; refresh this panel after returning to check the current deployment."
            : "Finish Google authorization in the new tab. The connector can read existing supported files and create new Docs, Sheets, and Slides using one-time confirmation or a matching saved rule.");
    } catch (reason) {
      try { authorizationWindow.close(); } catch {}
      setError(reason?.message || "Google connection could not be started.");
    } finally { setConnectBusy(false); }
  }

  async function revokeApprovalPolicy(policyScopeValue) {
    const policyScope = String(policyScopeValue || "");
    if (!policyScope || busyPolicyScope) return;
    setBusyPolicyScope(policyScope);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/google/policies/revoke", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ policyScope }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(messageFrom(data, "The Google automatic-approval rule could not be revoked."));
      if (Array.isArray(data.approvalPolicies)) {
        setStatus(current => current ? { ...current, approvalPolicies: data.approvalPolicies } : current);
      }
      setNotice(data.summary || (data.removed ? "Saved rule revoked. Future matching file creations will ask again." : "That saved Google rule was already removed."));
    } catch (reason) { setError(reason?.message || "The Google automatic-approval rule could not be revoked."); }
    finally { setBusyPolicyScope(""); }
  }

  async function disconnectAccount() {
    if (connectBusy || !window.confirm("Disconnect Google Workspace from this Nish account? The encrypted authorization, pending proposals, and saved automatic-approval rules will be removed.")) return;
    setConnectBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/google/disconnect", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" }, body: "{}",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(messageFrom(data, "Google Workspace could not be disconnected."));
      setNotice("The encrypted Google authorization, pending proposals, and saved approval rules were removed from this Nish account. To revoke Google's grant too, remove Nish AI Chat from your Google Account connections.");
      await load();
    } catch (reason) { setError(reason?.message || "Google Workspace could not be disconnected."); }
    finally { setConnectBusy(false); }
  }

  const configured = status?.configured === true;
  const connected = status?.connected === true;
  const canCreateFiles = status?.canCreateFiles === true;
  const permissions = Array.isArray(status?.permissions) ? status.permissions : [];
  const scopeStatusKnown = status?.scopeStatusKnown === true && permissions.length > 0;
  const missingPermissions = Array.isArray(status?.missingPermissions)
    ? status.missingPermissions
    : scopeStatusKnown ? permissions.filter(permission => permission?.granted !== true) : [];
  const missingCreateGrant = missingPermissions.some(permission => permission?.key === "create_files");
  const missingReadPermissions = missingPermissions.filter(permission => permission?.access === "read");
  const needsPermissionUpdate = connected && (!scopeStatusKnown || missingPermissions.length > 0);
  const permissionActionLabel = missingPermissions.length > 1 ? "Grant missing permissions"
    : missingCreateGrant ? "Grant file creation"
      : missingPermissions.length ? "Grant missing permissions"
        : "Refresh Google permissions";
  const connectorStatusLabel = loading ? "Checking…"
    : connected ? !scopeStatusKnown ? "Permissions unverified"
      : missingPermissions.length ? "Google permissions missing"
        : "Connected · file creation enabled"
      : configured ? "Ready to connect" : "Setup required";
  const connectorStatusActive = connected && scopeStatusKnown && missingPermissions.length === 0;
  const accountPermissionLabel = !scopeStatusKnown ? "Permissions unverified"
    : missingPermissions.length === 0 ? "Create with approval rules"
      : !canCreateFiles && missingReadPermissions.length === 0 ? "Read access only"
        : "Permissions incomplete";
  const accountName = status?.account?.name || status?.account?.email || "Google account";
  const approvalPolicies = Array.isArray(status?.approvalPolicies)
    ? status.approvalPolicies.filter(policy => ["all_create", "docs_create", "sheets_create", "slides_create"].includes(policy?.policyScope))
    : [];

  return <article className="temp-ai-connector-card temp-ai-google-connector-card">
    <div className="temp-ai-connector-card-top">
      <span className="temp-ai-google-connector-icon" aria-hidden="true"><img src={googleDriveIcon} alt="" /></span>
      <div className="temp-ai-connector-title"><b>Google Workspace</b><small>Search and read Drive files and Gmail. Confirm each new file once or save a file-creation rule; Gmail drafts and sends always need your individual approval.</small></div>
      <span className={`temp-ai-connector-status ${connectorStatusActive ? "is-active" : ""}`}>{connectorStatusLabel}</span>
    </div>
    <div className="temp-ai-google-product-icons" aria-label="Included Google Workspace apps">
      <span><img src={googleDriveIcon} alt="" />Drive</span>
      <span><img src={googleDocsIcon} alt="" />Docs</span>
      <span><img src={googleSheetsIcon} alt="" />Sheets</span>
      <span><img src={googleSlidesIcon} alt="" />Slides</span>
      <span className="temp-ai-google-gmail-product">Gmail</span>
    </div>
    {!account?.id && <p className="temp-ai-connectors-muted">Sign in to connect your own Google account.</p>}
    {loading && account?.id && <p className="temp-ai-connectors-muted" role="status">Checking Google Workspace status…</p>}
    {!loading && status && <>
      {!configured && <p className="temp-ai-connectors-warning">The site administrator must configure the Google OAuth web client, server-side credential encryption, and PostgreSQL storage before accounts can connect.</p>}
      {configured && !connected && <div className="temp-ai-google-connector-actions"><p className="temp-ai-connectors-muted">Each Nish account connects its own Google identity. OAuth tokens stay encrypted on the server and are never sent to this browser or the AI model.</p><button type="button" disabled={connectBusy || !account?.id} onClick={() => void connectAccount()}>{connectBusy ? "Opening Google…" : "Connect Google account"}</button></div>}
      {connected && <>
        <div className="temp-ai-connector-account"><span>Your Google account</span><b>{accountName}</b><span className={`temp-ai-connector-status ${connectorStatusActive ? "is-active" : ""}`}>{accountPermissionLabel}</span></div>
        <p className="temp-ai-google-safety-note">Existing Drive files and Gmail messages are read-only. New Docs, Sheets, and Slides need your confirmation unless a saved file-creation rule matches. Every Gmail draft or send always needs its own approval showing the exact account, recipients, subject, and body; Gmail never inherits a file-creation rule. There are no general Drive edit, share, or delete tools.</p>
        <section className="temp-ai-google-permission-checklist" aria-label="Google Workspace permission checklist">
          <h3>Google Workspace permissions</h3>
          {scopeStatusKnown ? <ul>{permissions.map(permission => <li key={permission.key} className={permission.granted ? "is-granted" : "is-missing"}>
            <span><b>{permission.label}</b><code>{permission.scope}</code></span>
            <strong>{permission.granted ? "Granted" : "Missing"}</strong>
          </li>)}</ul> : <p className="temp-ai-google-permission-note">This server did not return a permission checklist. The current access status cannot be confirmed; refresh or update the Google authorization, then check again.</p>}
          {scopeStatusKnown && <p className="temp-ai-google-permission-note">This list reflects the scopes Google returned for this saved account authorization. Project-level scopes are managed separately in Google Auth Platform → Data Access.</p>}
        </section>
        {scopeStatusKnown && missingPermissions.length > 0 && <p className="temp-ai-connectors-warning">Missing from this saved Google authorization: <b>{missingPermissions.map(permission => permission.label).join("; ")}</b>. Verify these exact scopes are listed under Google Auth Platform → Data Access for the same Cloud project as this OAuth client, then choose the button below and approve them for this Google account.</p>}
        {scopeStatusKnown && missingPermissions.length === 0 && <p className="temp-ai-google-permission-success">Google reports all requested Workspace scopes are present for this account. File creation follows your saved rule or one-time approval; Gmail drafts and sends still require individual approval every time.</p>}
        {!scopeStatusKnown && <p className="temp-ai-connectors-warning">If this message remains after refreshing, the latest Google connector backend may not be deployed. Do not treat an unavailable checklist as proof that your account is read-only.</p>}
        <section className="temp-ai-google-policy-list" aria-label="Saved Google file-creation rules">
          <h3>Saved file-creation rules</h3>
          <p>Rules apply only to the Google account shown above and only to new-file creation. Revoke a rule to require confirmation again.</p>
          {approvalPolicies.length ? <ul>{approvalPolicies.map(policy => <li key={policy.policyScope}>
            <span><b>{approvalPolicyLabel(policy.policyScope)}</b><small>{policyDate(policy.createdAt)}</small></span>
            <button type="button" disabled={Boolean(busyPolicyScope)} onClick={() => void revokeApprovalPolicy(policy.policyScope)}>{busyPolicyScope === policy.policyScope ? "Revoking…" : "Revoke"}</button>
          </li>)}</ul> : <p className="temp-ai-google-policy-empty">No saved rules. Each new Google file will ask for confirmation.</p>}
        </section>
        <div className="temp-ai-google-connector-actions">
          {needsPermissionUpdate && <button type="button" disabled={connectBusy} onClick={() => void connectAccount()}>{connectBusy ? "Opening Google…" : permissionActionLabel}</button>}
          <a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer">Manage Google access ↗</a>
          <button type="button" className="is-danger" disabled={connectBusy} onClick={() => void disconnectAccount()}>{connectBusy ? "Working…" : "Disconnect Google"}</button>
        </div>
      </>}
    </>}
    <div className="temp-ai-google-connector-actions temp-ai-google-connector-footer-actions">
      <a href={GOOGLE_SETUP_PATH} target="_blank" rel="noopener noreferrer">Google setup guide ↗</a>
      <button type="button" disabled={loading || !account?.id} onClick={() => void load()}>Refresh Google status</button>
    </div>
    {notice && <p className="temp-ai-connectors-notice" role="status">{notice}</p>}
    {error && <p className="temp-ai-connectors-error" role="alert">{error}</p>}
  </article>;
}
