import { useCallback, useEffect, useState } from "react";
import googleDriveIcon from "../../../icons/assets/google-drive.svg";
import googleDocsIcon from "../../../icons/assets/google-docs.svg";
import googleSheetsIcon from "../../../icons/assets/google-sheets.svg";
import googleSlidesIcon from "../../../icons/assets/google-slides.svg";

const GOOGLE_SETUP_PATH = "/nishaichat/google/document";

function messageFrom(data, fallback) {
  return typeof data?.error === "string" && data.error.trim() ? data.error.slice(0, 240) : fallback;
}

export default function GoogleWorkspaceConnectorCard({ account = null }) {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [connectBusy, setConnectBusy] = useState(false);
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
      setNotice("Finish Google authorization in the new tab. This connector requests read-only Drive metadata and Docs, Sheets, and Slides access.");
    } catch (reason) {
      try { authorizationWindow.close(); } catch {}
      setError(reason?.message || "Google connection could not be started.");
    } finally { setConnectBusy(false); }
  }

  async function disconnectAccount() {
    if (connectBusy || !window.confirm("Disconnect Google Workspace from this Nish account? The saved encrypted authorization will be removed.")) return;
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
      setNotice("The encrypted Google authorization was removed from this Nish account. To revoke Google's grant too, remove Nish AI Chat from your Google Account connections.");
      await load();
    } catch (reason) { setError(reason?.message || "Google Workspace could not be disconnected."); }
    finally { setConnectBusy(false); }
  }

  const configured = status?.configured === true;
  const connected = status?.connected === true;
  const accountName = status?.account?.name || status?.account?.email || "Google account";

  return <article className="temp-ai-connector-card temp-ai-google-connector-card">
    <div className="temp-ai-connector-card-top">
      <span className="temp-ai-google-connector-icon" aria-hidden="true"><img src={googleDriveIcon} alt="" /></span>
      <div className="temp-ai-connector-title"><b>Google Workspace</b><small>Search Google Drive file names and read Google Docs, Sheets, and Slides. Read-only access; no file changes.</small></div>
      {loading ? <span className="temp-ai-connector-status">Checking…</span> : <span className={`temp-ai-connector-status ${connected ? "is-active" : ""}`}>{connected ? "Connected" : configured ? "Ready to connect" : "Setup required"}</span>}
    </div>
    <div className="temp-ai-google-product-icons" aria-label="Included Google Workspace apps">
      <span><img src={googleDriveIcon} alt="" />Drive</span>
      <span><img src={googleDocsIcon} alt="" />Docs</span>
      <span><img src={googleSheetsIcon} alt="" />Sheets</span>
      <span><img src={googleSlidesIcon} alt="" />Slides</span>
    </div>
    {!account?.id && <p className="temp-ai-connectors-muted">Sign in to connect your own Google account.</p>}
    {loading && account?.id && <p className="temp-ai-connectors-muted" role="status">Checking Google Workspace status…</p>}
    {!loading && status && <>
      {!configured && <p className="temp-ai-connectors-warning">The site administrator must configure the Google OAuth web client, server-side credential encryption, and PostgreSQL storage before accounts can connect.</p>}
      {configured && !connected && <div className="temp-ai-google-connector-actions"><p className="temp-ai-connectors-muted">Each Nish account connects its own Google identity. OAuth tokens stay encrypted on the server and are never sent to this browser or the AI model.</p><button type="button" disabled={connectBusy || !account?.id} onClick={() => void connectAccount()}>{connectBusy ? "Opening Google…" : "Connect Google account"}</button></div>}
      {connected && <>
        <div className="temp-ai-connector-account"><span>Your Google account</span><b>{accountName}</b><span className="temp-ai-connector-status is-active">Read only</span></div>
        <p className="temp-ai-google-safety-note">Nish AI Chat can find files by name and read text from Docs, cell values from Sheets, and slide text from Slides. It cannot create, edit, share, or delete Drive files.</p>
        <div className="temp-ai-google-connector-actions">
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
