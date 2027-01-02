import { useCallback, useEffect, useRef, useState } from "react";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";
import { usePageMeta } from "./usePageMeta.js";
import { FILE_SHARE_PAGE_META, FILE_SHARE_PUBLIC_META } from "./file-share-seo.js";
import { downloadAndSaveFile } from "./file-share-download.js";
import {
  FILE_SHARE_DOWNLOAD_FRAME_MESSAGE_TYPE,
  fileShareDownloadWindowPath,
  startFileShareDownloadFrame,
} from "./file-share-download-window.js";
import { uploadFileShareChunk } from "./file-share-upload.js";
import "./file-share.css";

const API = "/api/file-share";
const FILE_SHARE_DOWNLOAD_META = Object.freeze({
  title: "Secure download · Nish File Share",
  description: "Downloading a file through Nish File Share.",
});
const MAX_FILE_BYTES = 45 * 1024 * 1024;
const CHUNK_BYTES = 3 * 1024 * 1024;

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown size";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KiB", "MiB", "GiB"];
  let amount = bytes / 1024;
  let unit = units[0];
  for (let index = 1; amount >= 1024 && index < units.length; index++) {
    amount /= 1024;
    unit = units[index];
  }
  return `${amount.toFixed(amount >= 10 ? 1 : 2)} ${unit}`;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date)
    : "Unavailable";
}

function fileServerLabel(file, servers) {
  const key = String(file?.providerKey || "");
  const serverIndex = servers.findIndex(server => server.key === key);
  return serverIndex >= 0 ? `Server ${serverIndex + 1}` : "Storage server";
}

function shareHref(id) {
  return new URL(`/nish1/file-share/s/${encodeURIComponent(id)}`, window.location.origin).href;
}

async function apiRequest(path, { method = "GET", body } = {}) {
  const headers = new Headers({ accept: "application/json" });
  const init = { method, headers, cache: "no-store", credentials: "same-origin" };
  if (body !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(body);
  }
  const response = await fetch(path, init);
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

function errorMessage(response, data, fallback) {
  if (data?.error && typeof data.error === "string") return data.error;
  if (response?.status === 401) return "Sign in to manage your files.";
  return fallback;
}

function safeDownloadWindowError(value, fallback = "This file could not be downloaded right now. Please try again shortly.") {
  const message = String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return message && message.length <= 300 && !/https?:\/\/|\b(?:[a-z0-9-]+\.)*vercel\.app\b|\b(?:[a-z0-9-]+\.)*(?:gofile\.io|buzzheavier\.com)\b/i.test(message)
    ? message
    : fallback;
}

function postFileShareDownloadFrameMessage(status, error = "") {
  try {
    if (window.parent === window) return false;
    window.parent.postMessage({
      type: FILE_SHARE_DOWNLOAD_FRAME_MESSAGE_TYPE,
      status,
      ...(error ? { error: safeDownloadWindowError(error) } : {}),
    }, window.location.origin);
    return true;
  } catch { return false; }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(String(text));
    return true;
  } catch {
    try {
      const field = document.createElement("textarea");
      field.value = String(text);
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.append(field);
      field.select();
      const copied = document.execCommand("copy");
      field.remove();
      return copied;
    } catch { return false; }
  }
}

function BrandHeader({ publicPage = false }) {
  return <header className="file-share-topbar">
    <a className="file-share-brand" href="/home"><span aria-hidden="true">n</span><b>Nish Productions</b></a>
    <nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i>{publicPage ? <a href="/nish1/file-share">File Share</a> : <span>File Share</span>}</nav>
    <a className="file-share-top-link" href={publicPage ? "/nish1/file-share" : "/home/productions"}>{publicPage ? "File Share home ↗" : "All Productions ↗"}</a>
  </header>;
}

function SignInNotice() {
  return <section className="file-share-panel file-share-signin">
    <div className="file-share-icon" aria-hidden="true">🔐</div>
    <h2>Sign in to upload files</h2>
    <p>Uploads and file management are available only to signed-in users. Public share links can be opened without an account.</p>
    <a className="file-share-primary" href="/home/account/login?next=%2Fnish1%2Ffile-share">Sign in to continue</a>
  </section>;
}

function UploadControls({ onUpload, busy, status, servers, serverStatus }) {
  const [files, setFiles] = useState([]);
  const [selectionError, setSelectionError] = useState("");
  const chooseFiles = event => {
    const selected = Array.from(event.currentTarget.files || []);
    setFiles(selected);
    setSelectionError("");
    event.currentTarget.value = "";
  };
  return <section className="file-share-panel" aria-labelledby="file-share-upload-heading">
    <div className="file-share-section-heading"><div><p className="file-share-eyebrow">PRIVATE FILE AREA</p><h2 id="file-share-upload-heading">Upload files</h2></div><span className="file-share-limit">45 MiB per file</span></div>
    <p className="file-share-copy">Select one or many files, then choose where this batch should be stored. Each upload goes to one server only; files are never mirrored.</p>
    <label className="file-share-drop" htmlFor="file-share-input">
      <span className="file-share-drop-icon" aria-hidden="true">＋</span>
      <strong>Choose files from your device</strong>
      <span>There is no app-imposed file-count cap.</span>
    </label>
    <input id="file-share-input" className="file-share-input" type="file" multiple onChange={chooseFiles} disabled={busy} />
    {selectionError && <p className="file-share-error" role="alert">{selectionError}</p>}
    {files.length > 0 && <div className="file-share-selected" aria-live="polite">
      <div><strong>{files.length} selected</strong><span>{formatBytes(files.reduce((sum, file) => sum + file.size, 0))} total</span></div>
      <ul>{files.map((file, index) => <li key={`${file.name}:${file.size}:${index}`}>
        <span className="file-share-file-name">{file.name}</span><span>{formatBytes(file.size)}</span>
        {file.size > MAX_FILE_BYTES && <b className="file-share-badge file-share-badge-error">Over 45 MiB</b>}
      </li>)}</ul>
    </div>}
    <div className="file-share-servers" aria-label="Choose a storage destination">
      {servers.map((server, index) => <button key={server.key} className="file-share-server-button" type="button" disabled={busy || !files.length} onClick={() => onUpload(files, server)}>
        <span className="file-share-server-number">{server.label || `Server ${index + 1}`}</span>
      </button>)}
      {!servers.length && serverStatus === "loading" && <p className="file-share-muted" role="status">Loading configured storage accounts…</p>}
      {!servers.length && serverStatus === "ready" && <p className="file-share-error" role="status">No storage keys are configured. Add provider entries to FILE_SHARE_API_KEYS in Vercel.</p>}
      {!servers.length && serverStatus === "unavailable" && <p className="file-share-error" role="status">Storage options are unavailable. Refresh your file list to try again.</p>}
    </div>
    {busy && <div className="file-share-progress" role="status"><span className="file-share-spinner" aria-hidden="true" />{status || "Uploading…"}</div>}
  </section>;
}

function OwnerWorkspace() {
  usePageMeta(FILE_SHARE_PAGE_META);
  const [account, setAccount] = useState({ status: "checking", user: null });
  const [files, setFiles] = useState([]);
  const [servers, setServers] = useState([]);
  const [serverStatus, setServerStatus] = useState("loading");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [passwords, setPasswords] = useState({});
  const [copyState, setCopyState] = useState("");
  const [downloadBusyId, setDownloadBusyId] = useState("");
  const downloadFrameCleanupsRef = useRef(new Set());

  const refresh = useCallback(async () => {
    setLoading(true);
    setServerStatus("loading");
    setError("");
    try {
      const me = await fetch("/api/me", { cache: "no-store", credentials: "same-origin" });
      const accountData = await me.json().catch(() => ({}));
      if (me.status === 401 || !accountData.user) {
        setAccount({ status: me.status === 401 ? "anonymous" : "unavailable", user: null });
        setFiles([]);
        setServers([]);
        setServerStatus("unavailable");
        return;
      }
      if (!me.ok) throw new Error(accountData.error || "Account access could not be checked right now.");
      setAccount({ status: "signed-in", user: accountData.user });
      const { response, data } = await apiRequest(API);
      if (!response.ok || !Array.isArray(data.files)) throw new Error(errorMessage(response, data, "Your files could not be loaded right now."));
      setFiles(data.files);
      setServers(Array.isArray(data.servers) ? data.servers : []);
      setServerStatus("ready");
      setNotice("");
    } catch (caught) {
      setServerStatus("unavailable");
      setError(caught instanceof Error ? caught.message : "File Share is temporarily unavailable.");
      setAccount(current => current.status === "checking" ? { status: "unavailable", user: null } : current);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => () => {
    for (const cleanup of downloadFrameCleanupsRef.current) cleanup();
    downloadFrameCleanupsRef.current.clear();
  }, []);

  const uploadFiles = useCallback(async (selectedFiles, server) => {
    const validFiles = selectedFiles.filter(file => file.size > 0 && file.size <= MAX_FILE_BYTES);
    const invalidCount = selectedFiles.length - validFiles.length;
    setError("");
    setNotice(invalidCount ? `${invalidCount} file${invalidCount === 1 ? " was" : "s were"} skipped because it was empty or exceeded 45 MiB.` : "");
    if (!validFiles.length) {
      if (!invalidCount) setError("Choose at least one file.");
      return;
    }
    setBusy(true);
    let completed = 0;
    let failed = 0;
    try {
      for (const file of validFiles) {
        let uploadId = "";
        let fileComplete = false;
        try {
          setProgress(`Preparing ${file.name} on ${server.label}…`);
          const started = await apiRequest(`${API}/uploads`, {
            method: "POST",
            body: { provider: server.provider, providerKey: server.key, filename: file.name, size: file.size, contentType: file.type || "application/octet-stream" },
          });
          if (!started.response.ok || !started.data.upload?.id) throw new Error(errorMessage(started.response, started.data, `Could not start ${file.name}.`));
          uploadId = started.data.upload.id;
          const totalChunks = Math.ceil(file.size / CHUNK_BYTES);
          for (let index = 0; index < totalChunks; index++) {
            const start = index * CHUNK_BYTES;
            const chunk = file.slice(start, Math.min(file.size, start + CHUNK_BYTES));
            setProgress(`Uploading ${file.name} · part ${index + 1} of ${totalChunks}`);
            const response = await uploadFileShareChunk(`${API}/uploads/${uploadId}/chunks/${index}`, chunk, {
              onRetry: retry => setProgress(`Retrying ${file.name} · part ${index + 1} of ${totalChunks} (attempt ${retry + 1} of 3)`),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(errorMessage(response, data, `Could not upload part ${index + 1} of ${file.name}.`));
          }
          const finished = await apiRequest(`${API}/uploads/${uploadId}/complete`, { method: "POST", body: {} });
          if (!finished.response.ok || !finished.data.file?.id) throw new Error(errorMessage(finished.response, finished.data, `Could not finish ${file.name}.`));
          fileComplete = true;
          completed++;
        } catch (caught) {
          failed++;
          const message = caught instanceof Error ? caught.message : `Could not upload ${file.name}.`;
          setError(current => current ? `${current} ${message}` : message);
        } finally {
          if (uploadId && !fileComplete) {
            await fetch(`${API}/uploads/${uploadId}`, { method: "DELETE", cache: "no-store", credentials: "same-origin" }).catch(() => {});
          }
        }
      }
      if (completed) setNotice(`${completed} file${completed === 1 ? "" : "s"} uploaded to ${server.label}.${failed ? ` ${failed} failed.` : ""}`);
      await refresh();
    } finally {
      setBusy(false);
      setProgress("");
    }
  }, [refresh]);

  const createShare = useCallback(async file => {
    setError("");
    const password = String(passwords[file.id] || "");
    try {
      const { response, data } = await apiRequest(`${API}/files/${file.id}/shares`, { method: "POST", body: { password } });
      if (!response.ok || !data.share?.id) throw new Error(errorMessage(response, data, "A share link could not be created."));
      setPasswords(current => ({ ...current, [file.id]: "" }));
      setNotice(`A 30-day link for ${file.filename} is ready.`);
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "A share link could not be created."); }
  }, [passwords, refresh]);

  const revokeShare = useCallback(async share => {
    setError("");
    try {
      const { response, data } = await apiRequest(`${API}/shares/${share.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(errorMessage(response, data, "This share could not be revoked."));
      setNotice("Share link revoked.");
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "This share could not be revoked."); }
  }, [refresh]);

  const deleteFile = useCallback(async file => {
    if (file.status !== "deleting" && !window.confirm(`Delete “${file.filename}” and its provider chunks? Active share links will stop working.`)) return;
    setError("");
    try {
      const { response, data } = await apiRequest(`${API}/files/${file.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(errorMessage(response, data, "This file could not be deleted right now."));
      setNotice(`${file.filename} and its shares were deleted.`);
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "This file could not be deleted right now."); await refresh(); }
  }, [refresh]);

  const copyShare = useCallback(async share => {
    const copied = await copyText(shareHref(share.id));
    setCopyState(copied ? share.id : "");
    setTimeout(() => setCopyState(current => current === share.id ? "" : current), 1_800);
  }, []);

  const downloadOwnerFile = useCallback(async file => {
    if (downloadBusyId) return;
    setError("");
    setNotice("");
    setDownloadBusyId(file.id);

    let cleanup = null;
    const handleFrameMessage = message => {
      if (message?.status === "preparing") {
        setNotice("Preparing an automatic download through the Cloudflare File Share link…");
      } else if (message?.status === "started") {
        setDownloadBusyId(current => current === file.id ? "" : current);
        setNotice("Download started securely through Nish File Share.");
      } else if (message?.status === "error") {
        setDownloadBusyId(current => current === file.id ? "" : current);
        setNotice("");
        setError(safeDownloadWindowError(message.error, "This file could not be downloaded right now. Please try again shortly."));
      } else if (message?.status === "timeout") {
        setDownloadBusyId(current => current === file.id ? "" : current);
        setNotice("");
        setError("The download is taking longer than expected. Please try again.");
      }
    };
    cleanup = startFileShareDownloadFrame("owner", file.id, handleFrameMessage, {
      onCleanup: () => { if (cleanup) downloadFrameCleanupsRef.current.delete(cleanup); },
    });
    if (cleanup) {
      downloadFrameCleanupsRef.current.add(cleanup);
      setNotice("Preparing an automatic download through the Cloudflare File Share link…");
      return;
    }

    try {
      await downloadAndSaveFile(`${API}/files/${encodeURIComponent(file.id)}/download`, file.filename, { expectedSize: file.size });
      setNotice("Download started securely through Nish File Share.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "This file could not be downloaded right now. Please try again shortly.");
    } finally {
      setDownloadBusyId("");
    }
  }, [downloadBusyId]);

  return <main className="file-share-shell">
    <BrandHeader />
    <section className="file-share-hero">
      <p className="file-share-eyebrow">PRIVATE STORAGE · PUBLIC LINKS ON YOUR TERMS</p>
      <h1>File Share</h1>
      <p>Your files stay in the storage account you choose. Create optional-password links that expire after 30 days, revoke links any time, and delete files when you are done.</p>
      <div className="file-share-proof"><span>Signed-in uploads</span><span>One server per upload</span><span>45 MiB per file</span><span>Secure storage with Nish</span></div>
    </section>
    <div className="file-share-content">
      {loading && account.status === "checking" && <section className="file-share-panel" role="status"><span className="file-share-spinner" aria-hidden="true" /> Checking your account…</section>}
      {!loading && account.status === "anonymous" && <SignInNotice />}
      {!loading && account.status === "unavailable" && <section className="file-share-panel file-share-notice" role="alert"><h2>Account service unavailable</h2><p>Your private file list is hidden until sign-in can be verified.</p><button className="file-share-secondary" type="button" onClick={() => void refresh()}>Try again</button><a href="/home/account/login?next=%2Fnish1%2Ffile-share">Sign in</a></section>}
      {account.status === "signed-in" && <>
        <div className="file-share-account-bar"><span>Signed in as <strong>{account.user?.username || account.user?.name || "account"}</strong></span><button type="button" className="file-share-text-button" onClick={() => void refresh()} disabled={loading}>Refresh list</button></div>
        <UploadControls onUpload={uploadFiles} busy={busy} status={progress} servers={servers} serverStatus={serverStatus} />
        {(error || notice) && <p className={error ? "file-share-error" : "file-share-notice"} role={error ? "alert" : "status"}>{error || notice}</p>}
        <section className="file-share-panel" aria-labelledby="file-share-files-heading">
          <div className="file-share-section-heading"><div><p className="file-share-eyebrow">YOUR ACCOUNT</p><h2 id="file-share-files-heading">Your files <span className="file-share-count">{files.length}</span></h2></div></div>
          {loading ? <p className="file-share-muted">Loading file metadata…</p> : files.length === 0 ? <div className="file-share-empty"><span aria-hidden="true">📁</span><p>No files yet. Upload a file to get started.</p></div> : <div className="file-share-file-list">
            {files.map(file => <article className="file-share-file-card" key={file.id}>
              <div className="file-share-file-heading"><div className="file-share-file-mark" aria-hidden="true">▤</div><div className="file-share-file-title"><h3>{file.filename}</h3><p>{formatBytes(file.size)} · {file.contentType || "application/octet-stream"} · {fileServerLabel(file, servers)}</p></div><span className={`file-share-badge ${file.status === "deleting" ? "file-share-badge-error" : ""}`}>{file.status === "deleting" ? "Deletion pending" : "Private"}</span></div>
              <div className="file-share-file-actions"><label className="file-share-password-field"><span>Optional link password</span><input type="password" autoComplete="new-password" maxLength={256} value={passwords[file.id] || ""} onChange={event => setPasswords(current => ({ ...current, [file.id]: event.target.value }))} placeholder="Leave blank for no password" disabled={file.status !== "ready" || busy} /></label><button type="button" className="file-share-primary" onClick={() => void createShare(file)} disabled={file.status !== "ready" || busy}>Create 30-day link</button>{file.status === "ready" && <><a className="file-share-secondary" href={`${API}/files/${encodeURIComponent(file.id)}/download?inline=1`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${file.filename} in a new tab`}>Open file</a><button type="button" className="file-share-secondary" onClick={() => void downloadOwnerFile(file)} disabled={busy || Boolean(downloadBusyId)} aria-label={`Download ${file.filename}`}>{downloadBusyId === file.id ? "Preparing…" : "Download"}</button></>}<button type="button" className="file-share-danger" onClick={() => void deleteFile(file)} disabled={busy}>{file.status === "deleting" ? "Retry delete" : "Delete file"}</button></div>
              {downloadBusyId === file.id && <p className="file-share-progress" role="status"><span className="file-share-spinner" aria-hidden="true" />Preparing {file.filename} for download…</p>}
              {Array.isArray(file.shares) && file.shares.length > 0 && <div className="file-share-links"><h4>Share links</h4>{file.shares.map(share => {
                const expiresAt = Date.parse(share.expiresAt || "");
                const expired = !Number.isFinite(expiresAt) || expiresAt <= Date.now();
                const revoked = Boolean(share.revokedAt);
                return <div className="file-share-link-row" key={share.id}><div><a href={shareHref(share.id)} target="_blank" rel="noreferrer">{shareHref(share.id)}</a><span>{share.requiresPassword ? "Password protected" : "Anyone with the link"} · {revoked ? "Revoked" : expired ? "Expired" : `Expires ${formatDate(share.expiresAt)}`}</span></div><button type="button" className="file-share-secondary" onClick={() => void copyShare(share)} disabled={revoked || expired}>{copyState === share.id ? "Copied" : "Copy"}</button>{!revoked && !expired && <button type="button" className="file-share-text-button" onClick={() => void revokeShare(share)}>Revoke</button>}</div>;
              })}</div>}
            </article>)}
          </div>}
        </section>
      </>}
      <aside className="file-share-privacy"><strong>Storage and privacy</strong><span>Your files are stored securely through Nish File Share and managed from your account. They stay private unless you create a share link; share passwords are never stored in plaintext.</span></aside>
      <aside className="file-share-privacy"><strong>Live telemetry</strong><span>File Share page activity appears as aggregate active-session and visit counts in the Live Telemetry dashboard. It is separate from file processing and excludes file names, share links, passwords, and file bytes.</span></aside>
    </div>
    <footer className="file-share-footer"><a href="/home">Nish Productions</a><LegalPolicyLinks /></footer>
  </main>;
}

function FileShareDownloadWindow({ downloadType, downloadId }) {
  usePageMeta(FILE_SHARE_DOWNLOAD_META);
  const [status, setStatus] = useState("Checking file access…");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let closeTimer = null;
    let embedded = false;
    try { embedded = window.parent !== window; } catch { embedded = true; }
    if (!embedded) {
      try { if (window.opener) window.opener = null; } catch {}
    } else {
      postFileShareDownloadFrameMessage("preparing");
    }

    const startDownload = async () => {
      try {
        if (!fileShareDownloadWindowPath(downloadType, downloadId)) throw new Error("This download link is invalid.");
        let file = null;
        let downloadPath = "";
        if (downloadType === "owner") {
          const { response, data } = await apiRequest(API);
          if (!response.ok || !Array.isArray(data.files)) {
            throw new Error(safeDownloadWindowError(errorMessage(response, data, "Your files could not be checked right now."), "Your files could not be checked right now."));
          }
          file = data.files.find(item => item?.id === downloadId) || null;
          if (!file || file.status !== "ready") throw new Error("This file is no longer available in your account.");
          downloadPath = `${API}/files/${encodeURIComponent(downloadId)}/download`;
        } else if (downloadType === "share") {
          const { response, data } = await apiRequest(`${API}/shares/${encodeURIComponent(downloadId)}`);
          if (!response.ok || !data.share) {
            throw new Error(safeDownloadWindowError(errorMessage(response, data, "This share is unavailable."), "This share is unavailable."));
          }
          file = data.share;
          if (!file.canDownload) throw new Error("Unlock this share on its File Share page before downloading.");
          downloadPath = `${API}/shares/${encodeURIComponent(downloadId)}/download`;
        } else {
          throw new Error("This download link is invalid.");
        }

        if (!active) return;
        setStatus("Downloading through the Cloudflare File Share link…");
        await downloadAndSaveFile(downloadPath, file.filename, { expectedSize: file.size });
        if (!active) return;
        if (embedded && postFileShareDownloadFrameMessage("started")) return;
        setStatus("Download started. Closing this Cloudflare tab…");
        closeTimer = window.setTimeout(() => {
          try { window.close(); } catch {}
          if (!window.closed && active) setStatus("Your download has started. You can close this tab now.");
        }, 1_200);
      } catch (caught) {
        if (active) {
          const message = safeDownloadWindowError(caught instanceof Error ? caught.message : "This file could not be downloaded right now.");
          if (!embedded || !postFileShareDownloadFrameMessage("error", message)) setError(message);
        }
      }
    };

    void startDownload();
    return () => {
      active = false;
      if (closeTimer !== null) window.clearTimeout(closeTimer);
    };
  }, [downloadId, downloadType]);

  const returnPath = downloadType === "share" && /^[A-Za-z0-9_-]{24}$/.test(String(downloadId || ""))
    ? `/nish1/file-share/s/${encodeURIComponent(downloadId)}`
    : "/nish1/file-share";
  return <main className="file-share-shell file-share-public-shell">
    <BrandHeader publicPage />
    <section className="file-share-hero file-share-public-hero"><p className="file-share-eyebrow">SECURE DOWNLOAD</p><h1>{error ? "Download unavailable" : "Preparing your file"}</h1><p>This download runs through the Cloudflare File Share link. Storage-provider links stay server-side and are not opened in your browser.</p></section>
    <div className="file-share-content file-share-public-content">
      <section className="file-share-panel file-share-public-card" aria-live={error ? "off" : "polite"}>
        <div className="file-share-file-mark" aria-hidden="true">▤</div>
        {error
          ? <><p className="file-share-error" role="alert">{error}</p><a className="file-share-secondary" href={returnPath}>Return to File Share</a></>
          : <><p className="file-share-progress" role="status"><span className="file-share-spinner" aria-hidden="true" />{status}</p>{status.startsWith("Download started") && <button className="file-share-secondary" type="button" onClick={() => { try { window.close(); } catch {} }}>Close this tab</button>}</>}
      </section>
    </div>
    <footer className="file-share-footer"><a href="/home">Nish Productions</a><LegalPolicyLinks /></footer>
  </main>;
}

function PublicSharedFile({ shareId }) {
  usePageMeta(FILE_SHARE_PUBLIC_META);
  const [share, setShare] = useState(null);
  const [loading, setLoading] = useState(true);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const downloadFrameCleanupsRef = useRef(new Set());

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    setError("");
    try {
      const { response, data } = await apiRequest(`${API}/shares/${encodeURIComponent(shareId)}`);
      if (!response.ok || !data.share) throw new Error(errorMessage(response, data, "This share is unavailable."));
      setShare(data.share);
    } catch (caught) { setLoadError(caught instanceof Error ? caught.message : "This share is unavailable."); }
    finally { setLoading(false); }
  }, [shareId]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => () => {
    for (const cleanup of downloadFrameCleanupsRef.current) cleanup();
    downloadFrameCleanupsRef.current.clear();
  }, []);

  const unlock = useCallback(async event => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { response, data } = await apiRequest(`${API}/shares/${encodeURIComponent(shareId)}/unlock`, { method: "POST", body: { password } });
      if (!response.ok || !data.canDownload) throw new Error(errorMessage(response, data, "This share could not be unlocked."));
      setPassword("");
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "This share could not be unlocked."); }
    finally { setBusy(false); }
  }, [password, refresh, shareId]);

  const downloadSharedFile = useCallback(async () => {
    if (!share?.canDownload || downloading) return;
    setDownloading(true);
    setError("");

    let cleanup = null;
    const handleFrameMessage = message => {
      if (message?.status === "preparing") {
        setError("");
      } else if (message?.status === "started") {
        setDownloading(false);
      } else if (message?.status === "error") {
        setError(safeDownloadWindowError(message.error));
        setDownloading(false);
      } else if (message?.status === "timeout") {
        setError("The download is taking longer than expected. Please try again.");
        setDownloading(false);
      }
    };
    cleanup = startFileShareDownloadFrame("share", shareId, handleFrameMessage, {
      onCleanup: () => { if (cleanup) downloadFrameCleanupsRef.current.delete(cleanup); },
    });
    if (cleanup) {
      downloadFrameCleanupsRef.current.add(cleanup);
      return;
    }

    try {
      await downloadAndSaveFile(`${API}/shares/${encodeURIComponent(shareId)}/download`, share.filename, { expectedSize: share.size });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "This file could not be downloaded right now. Please try again shortly.");
    } finally {
      setDownloading(false);
    }
  }, [downloading, share, shareId]);

  return <main className="file-share-shell file-share-public-shell">
    <BrandHeader publicPage />
    <section className="file-share-hero file-share-public-hero"><p className="file-share-eyebrow">PRIVATE FILE LINK</p><h1>Shared file</h1><p>This link is managed by Nish File Share. The file is available until its expiry or until its owner revokes the link.</p></section>
    <div className="file-share-content file-share-public-content">
      {loading && <section className="file-share-panel" role="status"><span className="file-share-spinner" aria-hidden="true" /> Checking this link…</section>}
      {!loading && loadError && <section className="file-share-panel file-share-notice" role="alert"><h2>File unavailable</h2><p>{loadError}</p><a className="file-share-secondary" href="/nish1/file-share">Open File Share</a></section>}
      {!loading && share && <section className="file-share-panel file-share-public-card">
        <div className="file-share-file-mark" aria-hidden="true">▤</div>
        <p className="file-share-eyebrow">SHARED FILE</p>
        <h2>{share.filename}</h2>
        <p className="file-share-muted">{formatBytes(share.size)} · {share.contentType || "application/octet-stream"}</p>
        <p className="file-share-expiry">Expires {formatDate(share.expiresAt)}{share.requiresPassword ? " · Password protected" : ""}</p>
        {share.requiresPassword && !share.canDownload && <form className="file-share-unlock-form" onSubmit={unlock}>
          <label><span>Share password</span><input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" maxLength={256} required disabled={busy} /></label>
          <button className="file-share-primary" type="submit" disabled={busy || !password}>{busy ? "Checking…" : "Unlock file"}</button>
        </form>}
        {share.canDownload && <button type="button" className="file-share-primary file-share-download" onClick={() => void downloadSharedFile()} disabled={downloading}>{downloading ? "Preparing download…" : "Download file"}</button>}
        {downloading && <p className="file-share-progress" role="status"><span className="file-share-spinner" aria-hidden="true" />Preparing your download. This may take a moment…</p>}
        {error && <p className="file-share-error" role="alert">{error}</p>}
      </section>}
      <aside className="file-share-privacy"><strong>Safe sharing</strong><span>Never enter a password unless you trust the person who sent this link. The owner can revoke the link at any time. File Share page activity contributes only aggregate session and visit counts to Live Telemetry; file names, links, passwords, and file bytes are excluded.</span></aside>
    </div>
    <footer className="file-share-footer"><a href="/home">Nish Productions</a><LegalPolicyLinks /></footer>
  </main>;
}

export default function FileSharePage({ shareId = "", downloadType = "", downloadId = "" }) {
  if (downloadType) return <FileShareDownloadWindow downloadType={downloadType} downloadId={downloadId} />;
  return shareId ? <PublicSharedFile shareId={shareId} /> : <OwnerWorkspace />;
}
