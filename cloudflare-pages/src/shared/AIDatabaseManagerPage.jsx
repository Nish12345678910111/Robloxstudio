import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AI_DATABASE_MAX_FILE_BYTES, aiDatabaseFileDownloadUrl, aiDatabaseRequest, formatAIDatabaseBytes, formatAIDatabaseError, getSelectedAIDatabase, setSelectedAIDatabase, uploadAIDatabaseFile } from "./nish-ai-database-client.js";
import "./ai-database.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";
import ProductionAvailabilityState from "./ProductionAvailabilityState.jsx";
import { clearClientIssue, getClientIssuesServerSnapshot, getClientIssuesSnapshot, reportClientIssue, resolveClientIssue, subscribeToClientIssues } from "./client-issue-feed.js";

const API = "/api/ai-database";
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff"]);
const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi"]);
const PRIVATE_INFRASTRUCTURE_RE = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb|redis|sqlite|oracle|aiven|neon|supabase|vercel|cloudflare|bytea|sqlstate|schema|relation|column|table|migration|storage|groq|openrouter|gemini|openai|anthropic|claude|deepseek|bazaarlink|kilo|horde|mistral|cohere|google|jina|upstream|provider)\b|\bAI[_-]?DATABASE(?:[_-](?:URL|CONNECTION|[1-9]\d*|[A-Z][A-Z0-9_-]*))?\b|\b(?:DATABASE|DB)_(?:URL|CONNECTION|HOST|NAME|PASSWORD|USER|SCHEMA)\b|public\.[a-z_][a-z0-9_$]*|(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/|https?:\/\/[^\s]+/i;

function safeManagerMessage(error, fallback) {
  const message = String(error?.message || error || "").trim();
  if (!message || PRIVATE_INFRASTRUCTURE_RE.test(message)) return fallback;
  return message.replace(/\bAI\s+database\b/gi, "file vault").replace(/\bdatabase\b/gi, "file vault");
}

function fileVaultLabel(databases, id) {
  const index = databases.findIndex(item => item.id === id);
  if (index < 0) return "Selected File Vault";
  const configuredIndex = Number(databases[index]?.index);
  const labelIndex = Number.isSafeInteger(configuredIndex) && configuredIndex > 0 ? configuredIndex : index + 1;
  return `File Vault ${String(labelIndex).padStart(2, "0")}`;
}

function extensionOf(filename = "") {
  const match = String(filename).match(/\.[^.]+$/);
  return match ? match[0].toLowerCase() : "";
}

function humanDate(value) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function FileIcon({ file }) {
  const extension = extensionOf(file.filename);
  if (extension === ".pdf") return <span aria-hidden="true" className="aidb-file-glyph is-pdf">PDF</span>;
  if (IMAGE_EXTENSIONS.has(extension)) return <span aria-hidden="true" className="aidb-file-glyph is-image">IMG</span>;
  if (AUDIO_EXTENSIONS.has(extension) || VIDEO_EXTENSIONS.has(extension)) return <span aria-hidden="true" className="aidb-file-glyph is-media">AV</span>;
  if ([".doc", ".docx", ".odt", ".rtf"].includes(extension)) return <span aria-hidden="true" className="aidb-file-glyph is-doc">DOC</span>;
  if ([".xls", ".xlsx", ".csv", ".tsv", ".ods"].includes(extension)) return <span aria-hidden="true" className="aidb-file-glyph is-sheet">TAB</span>;
  return <span aria-hidden="true" className="aidb-file-glyph">FILE</span>;
}

export default function AIDatabaseManagerPage() {
  const clientIssues = useSyncExternalStore(subscribeToClientIssues, getClientIssuesSnapshot, getClientIssuesServerSnapshot);
  const [phase, setPhase] = useState("loading");
  const [databases, setDatabases] = useState([]);
  const [database, setDatabase] = useState("");
  const [listing, setListing] = useState(null);
  const [filesError, setFilesError] = useState("");
  const [password, setPassword] = useState("");
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState("info");
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [preview, setPreview] = useState(null);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [websiteBusy, setWebsiteBusy] = useState(false);
  const [memoryNotes, setMemoryNotes] = useState([]);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryError, setMemoryError] = useState("");
  const memoryLoadRef = useRef(0);
  const bootstrapReadyRef = useRef(false);
  const previewUrlRef = useRef("");
  const uploadRef = useRef(null);

  const setNotice = useCallback((text, kind = "info") => {
    const fallback = "This request could not be completed. Please try again or contact support.";
    setMessage(safeManagerMessage(text, fallback));
    setMessageKind(kind);
  }, []);

  const loadDatabases = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setPhase("loading");
    const saved = getSelectedAIDatabase();
    const query = new URLSearchParams({ include: "manager", ...(saved ? { database: saved } : {}) });
    try {
      const result = await aiDatabaseRequest(`${API}?${query}`);
      if (result.response.status === 401 && result.data?.code === "AI_DATABASE_ACCOUNT_REQUIRED") {
        bootstrapReadyRef.current = false;
        setPhase("preview");
        setDatabases([]);
        setDatabase("");
        setListing(null);
        reportClientIssue("file_vault", "account_required");
        return false;
      }
      if (result.response.status === 401) {
        bootstrapReadyRef.current = false;
        setPhase("login");
        setDatabases([]);
        setDatabase("");
        setListing(null);
        setNotice(result.data?.code === "AI_DATABASE_WEB_SESSION_EXPIRED"
          ? "Your file-access session expired. Unlock the file manager again to continue."
          : "Sign in again to continue to the private file manager.", "warning");
        return false;
      }
      if (result.response.status === 403 && result.data?.code === "AI_DATABASE_OWNER_REQUIRED") {
        bootstrapReadyRef.current = false;
        setPhase("forbidden");
        setDatabases([]);
        setDatabase("");
        setListing(null);
        setPassword("");
        return false;
      }
      if (!Array.isArray(result.data?.databases)) {
        const safeMessage = result.data?.code === "AI_DATABASE_ACCOUNT_SESSION_UNAVAILABLE"
          ? "We could not verify your account session. Private file access is paused; please try again shortly."
          : "The private file service is temporarily unavailable. Please try again shortly.";
        throw new Error(safeMessage);
      }
      if (!result.response.ok && result.response.status < 500) throw new Error("Could not load file vaults.");

      const entries = result.data.databases;
      const serverSelected = String(result.data.selectedDatabase || "");
      const selected = entries.some(item => item.id === serverSelected)
        ? serverSelected
        : entries.some(item => item.id === saved) ? saved : entries[0]?.id || "";
      const fileError = String(result.data.fileError || "");
      const memoryError = String(result.data.memoryError || "");
      memoryLoadRef.current++;
      bootstrapReadyRef.current = Boolean(selected);
      setDatabases(entries);
      setDatabase(selected);
      if (selected) setSelectedAIDatabase(selected);
      setListing(result.data.fileListing?.ok === true ? result.data.fileListing : null);
      setFilesError(fileError);
      setMemoryNotes(Array.isArray(result.data.memoryNotes) ? result.data.memoryNotes.filter(note => typeof note === "string") : []);
      setMemoryError(memoryError);
      setMemoryLoading(false);
      setPhase("ready");
      clearClientIssue("file_vault", "account_required");
      if (!fileError && !memoryError) resolveClientIssue("file_vault", "service_unavailable");
      else {
        reportClientIssue("file_vault", "service_unavailable");
        setNotice(fileError || memoryError, "error");
      }
      if (!entries.length) setNotice("No private file areas are available yet. Please try again later or contact support.", "warning");
      return true;
    } catch (error) {
      bootstrapReadyRef.current = false;
      memoryLoadRef.current++;
      setPhase("error");
      setDatabases([]);
      setDatabase("");
      setListing(null);
      setFilesError("");
      setPassword("");
      setMemoryNotes([]);
      setMemoryError("");
      setMemoryLoading(false);
      reportClientIssue("file_vault", "service_unavailable");
      setNotice(safeManagerMessage(error, "The private file service is temporarily unavailable. Please try again shortly."), "error");
      return false;
    }
  }, [setNotice]);

  const refreshFiles = useCallback(async (target = database, { quiet = false } = {}) => {
    if (!target) { setListing(null); setFilesError(""); return false; }
    try {
      const result = await aiDatabaseRequest(`${API}/files?database=${encodeURIComponent(target)}`);
      if (!result.response.ok || result.data?.ok !== true) {
        if (result.response.status === 401) setPhase("login");
        throw new Error(formatAIDatabaseError(result, "Could not load files from the selected vault."));
      }
      setListing(result.data);
      setFilesError("");
      if (!quiet) setNotice(`${result.data.fileCount} file${result.data.fileCount === 1 ? "" : "s"} · ${formatAIDatabaseBytes(result.data.fileStorageRemainingBytes)} available.`, "success");
      return true;
    } catch (error) {
      const detail = safeManagerMessage(error, "Could not load files from the selected vault.");
      setFilesError(detail);
      if (!quiet) setNotice(detail, "error");
      return false;
    }
  }, [database, setNotice]);

  const refreshMemory = useCallback(async (target = database, { quiet = false } = {}) => {
    const requestId = ++memoryLoadRef.current;
    if (!target) {
      setMemoryNotes([]);
      setMemoryError("");
      setMemoryLoading(false);
      return false;
    }
    setMemoryLoading(true);
    setMemoryError("");
    try {
      const result = await aiDatabaseRequest(`${API}/memory?database=${encodeURIComponent(target)}`);
      if (requestId !== memoryLoadRef.current) return false;
      if (!result.response.ok || result.data?.ok !== true) {
        if (result.response.status === 401 && result.data?.code === "AI_DATABASE_ACCOUNT_REQUIRED") {
          setPhase("preview");
          reportClientIssue("file_vault", "account_required");
        } else if (result.response.status === 401) setPhase("login");
        throw new Error(formatAIDatabaseError(result, "Could not load memory for the selected vault."));
      }
      setMemoryNotes(Array.isArray(result.data.notes) ? result.data.notes.filter(note => typeof note === "string") : []);
      setMemoryError("");
      if (!quiet) setNotice(`Loaded your saved memory for ${fileVaultLabel(databases, target)}.`, "success");
      return true;
    } catch (error) {
      if (requestId === memoryLoadRef.current) {
        const message = safeManagerMessage(error, "Could not load memory for the selected vault.");
        setMemoryError(message);
        if (!quiet) setNotice(message, "error");
      }
      return false;
    } finally {
      if (requestId === memoryLoadRef.current) setMemoryLoading(false);
    }
  }, [database, databases, setNotice]);

  useEffect(() => {
    if (!clientIssues.some(issue => issue.id === "file_vault:service_unavailable" && issue.status === "active")) return;
    memoryLoadRef.current++;
    setPhase("error");
    setDatabases([]);
    setDatabase("");
    setListing(null);
    setFilesError("");
    setPassword("");
    setSearch("");
    setPreview(null);
    setMemoryNotes([]);
    setMemoryDraft("");
    setMemoryError("");
    setMemoryLoading(false);
    setMemoryBusy(false);
    setNotice("", "info");
  }, [clientIssues]);

  useEffect(() => { void loadDatabases(); }, [loadDatabases]);
  useEffect(() => {
    if (phase === "ready" && database) {
      if (bootstrapReadyRef.current) {
        bootstrapReadyRef.current = false;
        return;
      }
      memoryLoadRef.current++;
      setMemoryBusy(false);
      setMemoryNotes([]);
      setMemoryError("");
      void refreshFiles(database, { quiet: true });
      void refreshMemory(database, { quiet: true });
    } else {
      memoryLoadRef.current++;
      setMemoryBusy(false);
      setListing(null);
      setFilesError("");
      setMemoryNotes([]);
      setMemoryError("");
      setMemoryLoading(false);
    }
  }, [phase, database, refreshFiles, refreshMemory]);

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  const files = useMemo(() => {
    const all = Array.isArray(listing?.files) ? listing.files : [];
    const query = search.trim().toLowerCase();
    return query ? all.filter(file => `${file.filename} ${file.extension} ${file.searchable ? "searchable" : "download"}`.toLowerCase().includes(query)) : all;
  }, [listing?.files, search]);

  async function submitLogin(event) {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setNotice("Verifying access…", "info");
    try {
      const result = await aiDatabaseRequest(`${API}/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      setPassword("");
      if (result.response.status === 401 && result.data?.code === "AI_DATABASE_ACCOUNT_REQUIRED") {
        setPhase("preview");
        reportClientIssue("file_vault", "account_required");
        return;
      }
      if (!result.response.ok || result.data?.ok !== true) {
        const wait = Number(result.data?.retryAfterSeconds) || Number(result.response.headers.get("retry-after")) || 0;
        throw new Error(wait ? `Sign-in is temporarily locked. Try again in ${Math.ceil(wait / 60)} minute${Math.ceil(wait / 60) === 1 ? "" : "s"}.` : "Access could not be verified.");
      }
      setNotice("Signed in. Your password is not saved in this browser.", "success");
      await loadDatabases({ silent: true });
    } catch (error) {
      setNotice(safeManagerMessage(error, "Access could not be verified."), "error");
    } finally { setBusy(false); }
  }

  async function logOut() {
    setBusy(true);
    memoryLoadRef.current++;
    try {
      await aiDatabaseRequest(`${API}/session`, { method: "DELETE" });
    } finally {
      setBusy(false);
      setDatabases([]);
      setListing(null);
      setDatabase("");
      setMemoryNotes([]);
      setMemoryError("");
      setMemoryLoading(false);
      setPhase("login");
      setNotice("Signed out of the private file manager.", "info");
    }
  }

  async function uploadFiles(event) {
    const selected = [...(event.target.files || [])];
    event.target.value = "";
    if (!selected.length || !database || busy) return;
    setBusy(true);
    setUploadProgress("");
    setNotice(`Uploading ${selected.length} file${selected.length === 1 ? "" : "s"} to ${fileVaultLabel(databases, database)}…`, "info");
    let saved = 0;
    const failures = [];
    try {
      for (const file of selected) {
        try {
          await uploadAIDatabaseFile(file, database, {
            onProgress: ({ uploadedBytes, totalBytes }) => {
              const percentage = totalBytes > 0 ? Math.min(100, Math.floor(uploadedBytes / totalBytes * 100)) : 0;
              setUploadProgress(`${file.name}: ${percentage}% uploaded`);
            },
          });
          saved++;
        } catch (error) {
          failures.push(`${file.name}: ${safeManagerMessage(error, "Upload failed.")}`);
        }
      }
      await refreshFiles(database, { quiet: true });
      if (failures.length) setNotice(`${saved} uploaded. ${failures.slice(0, 3).join(" · ")}${failures.length > 3 ? ` · and ${failures.length - 3} more` : ""}`, saved ? "warning" : "error");
      else setNotice(`${saved} file${saved === 1 ? "" : "s"} uploaded to ${fileVaultLabel(databases, database)}.`, "success");
    } finally {
      setBusy(false);
      setUploadProgress("");
    }
  }

  function closePreview() {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = "";
    setPreview(null);
  }

  async function openPreview(file) {
    if (!database || busy) return;
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = "";
    setPreview({ file, loading: true });
    try {
      const query = `?database=${encodeURIComponent(database)}`;
      const [details, content] = await Promise.all([
        aiDatabaseRequest(`${API}/files/${encodeURIComponent(file.id)}${query}`),
        aiDatabaseRequest(`${API}/files/${encodeURIComponent(file.id)}/content${query}`, {}, { responseType: "blob" }),
      ]);
      if (!details.response.ok || details.data?.ok !== true) throw new Error(details.data?.error || "Preview unavailable.");
      const extension = extensionOf(file.filename);
      const canEmbed = extension === ".pdf" || IMAGE_EXTENSIONS.has(extension) || AUDIO_EXTENSIONS.has(extension) || VIDEO_EXTENSIONS.has(extension);
      let objectUrl = "";
      if (canEmbed && content.response.ok) {
        const blob = new Blob([content.data], { type: details.data.file.mediaType || "application/octet-stream" });
        objectUrl = URL.createObjectURL(blob);
        previewUrlRef.current = objectUrl;
      }
      setPreview({ file, details: details.data, objectUrl, loading: false });
    } catch (error) {
      setPreview({ file, error: safeManagerMessage(error, "Preview unavailable."), loading: false });
    }
  }

  async function removeFile(file) {
    if (!database || busy || !window.confirm(`Delete “${file.filename}” from ${fileVaultLabel(databases, database)}? This cannot be undone.`)) return;
    setBusy(true);
    try {
      const result = await aiDatabaseRequest(`${API}/files/${encodeURIComponent(file.id)}?database=${encodeURIComponent(database)}`, { method: "DELETE" });
      if (!result.response.ok || result.data?.ok !== true) throw new Error(result.data?.error || "File could not be deleted.");
      if (preview?.file?.id === file.id) closePreview();
      await refreshFiles(database, { quiet: true });
      setNotice(`${file.filename} was deleted from ${fileVaultLabel(databases, database)}.`, "success");
    } catch (error) { setNotice(safeManagerMessage(error, "File could not be deleted."), "error"); }
    finally { setBusy(false); }
  }

  async function saveWebsiteSnapshot(event) {
    event.preventDefault();
    if (!database || !websiteUrl.trim() || websiteBusy) return;
    setWebsiteBusy(true);
    setNotice(`Safely fetching the public webpage and saving its text to ${fileVaultLabel(databases, database)}…`, "info");
    try {
      const result = await aiDatabaseRequest(`${API}/website-snapshot`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ database, url: websiteUrl.trim() }),
      });
      if (!result.response.ok || result.data?.ok !== true) throw new Error(result.data?.error || "The webpage could not be read.");
      setWebsiteUrl("");
      await refreshFiles(database, { quiet: true });
      setNotice(`Saved the public webpage snapshot to ${fileVaultLabel(databases, database)}. The AI can now search and read its text as untrusted source material.`, "success");
    } catch (error) { setNotice(safeManagerMessage(error, "The webpage could not be read."), "error"); }
    finally { setWebsiteBusy(false); }
  }

  async function saveDatabaseMemoryNote(event) {
    event.preventDefault();
    const note = memoryDraft.trim();
    if (!database || !note || memoryBusy) return;
    const requestId = ++memoryLoadRef.current;
    setMemoryLoading(false);
    setMemoryError("");
    setMemoryBusy(true);
    try {
      const result = await aiDatabaseRequest(`${API}/memory`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ database, note }),
      });
      if (!result.response.ok || result.data?.ok !== true) throw new Error(formatAIDatabaseError(result, "The memory note could not be saved."));
      if (requestId !== memoryLoadRef.current) return;
      setMemoryNotes(Array.isArray(result.data.notes) ? result.data.notes : []);
      setMemoryDraft("");
      setNotice(result.data.added ? `Saved a memory note to ${fileVaultLabel(databases, database)} for your account.` : `That note is already saved in ${fileVaultLabel(databases, database)}.`, "success");
    } catch (error) {
      if (requestId === memoryLoadRef.current) setNotice(safeManagerMessage(error, "The memory note could not be saved."), "error");
    } finally { if (requestId === memoryLoadRef.current) setMemoryBusy(false); }
  }

  async function removeDatabaseMemoryNote(note) {
    if (!database || memoryBusy || !window.confirm(`Delete this memory note from ${fileVaultLabel(databases, database)}?`)) return;
    const requestId = ++memoryLoadRef.current;
    setMemoryLoading(false);
    setMemoryError("");
    setMemoryBusy(true);
    try {
      const result = await aiDatabaseRequest(`${API}/memory?database=${encodeURIComponent(database)}&note=${encodeURIComponent(note)}`, { method: "DELETE" });
      if (!result.response.ok || result.data?.ok !== true) throw new Error(formatAIDatabaseError(result, "The memory note could not be deleted."));
      if (requestId !== memoryLoadRef.current) return;
      setMemoryNotes(current => current.filter(value => value !== note));
      setNotice(`Memory note deleted from ${fileVaultLabel(databases, database)}.`, "success");
    } catch (error) {
      if (requestId === memoryLoadRef.current) setNotice(safeManagerMessage(error, "The memory note could not be deleted."), "error");
    } finally { if (requestId === memoryLoadRef.current) setMemoryBusy(false); }
  }

  async function clearDatabaseMemory() {
    if (!database || memoryBusy || !memoryNotes.length || !window.confirm(`Clear all of your AI memory notes from ${fileVaultLabel(databases, database)}? Files and account-wide memory will remain.`)) return;
    const requestId = ++memoryLoadRef.current;
    setMemoryLoading(false);
    setMemoryError("");
    setMemoryBusy(true);
    try {
      const result = await aiDatabaseRequest(`${API}/memory?database=${encodeURIComponent(database)}`, { method: "DELETE" });
      if (!result.response.ok || result.data?.ok !== true) throw new Error(formatAIDatabaseError(result, "AI memory could not be cleared."));
      if (requestId !== memoryLoadRef.current) return;
      setMemoryNotes([]);
      setNotice(`Your AI memory notes were cleared from ${fileVaultLabel(databases, database)}; files and account-wide memory were not changed.`, "success");
    } catch (error) {
      if (requestId === memoryLoadRef.current) setNotice(safeManagerMessage(error, "AI memory could not be cleared."), "error");
    } finally { if (requestId === memoryLoadRef.current) setMemoryBusy(false); }
  }

  const activeDatabase = databases.find(item => item.id === database);
  const storageUsed = Number(listing?.storageBytes) || 0;
  const storageMaximum = Number(listing?.maxStorageBytes || activeDatabase?.maxStorageBytes) || 0;
  const storagePercent = storageMaximum ? Math.min(100, storageUsed / storageMaximum * 100) : 0;
  const currentVaultName = fileVaultLabel(databases, database);

  return <main className="aidb-page">
    <div className="aidb-glow aidb-glow-one" aria-hidden="true" /><div className="aidb-glow aidb-glow-two" aria-hidden="true" />
    <header className="aidb-topbar">
      <a className="aidb-brand" href="/nishaichat/"><span aria-hidden="true">✧</span><div><b>Nish AI</b><small>PRIVATE FILE MANAGER</small></div></a>
      <nav><a href="/nishaichat/">← Back to chat</a>{phase === "ready" && <button type="button" onClick={() => void logOut()} disabled={busy}>Sign out</button>}</nav>
    </header>

    <section className="aidb-hero"><div className="aidb-eyebrow"><i /> PRIVATE FILE VAULTS</div><h1>AI file manager</h1><p>Browse, preview, and upload files in your private file vaults. The AI can search and read supported file text during chat.</p></section>

    {message && <div className={`aidb-notice is-${messageKind}`} role={messageKind === "error" ? "alert" : "status"}><span>{message}</span><button type="button" aria-label="Dismiss notice" onClick={() => setMessage("")}>×</button></div>}

    {phase === "loading" && <ProductionAvailabilityState mode="loading" product="Private File Vault" title="Checking protected access" description="No vault listings are shown before account and service access are verified." />}

    {phase === "preview" && <ProductionAvailabilityState
      mode="guest"
      product="Private File Vault"
      title="View the file manager without signing in"
      description="This is a private, administrator-only file and memory workspace. Public visitors can safely view the production, but cannot browse or change vault contents."
      note="No vault names, file counts, filenames, or memory notes are displayed in this preview."
      icon="⌑"
      links={[{ href: "/nishaichat/login?next=%2Fnishaichat%2Fapi%2Fweb", label: "Sign in to continue" }, { href: "/home/productions", label: "Browse public productions" }]}
    />}

    {phase === "login" && <section className="aidb-login aidb-panel">
      <div className="aidb-lock-icon" aria-hidden="true">⌑</div><div><div className="aidb-eyebrow">PRIVATE FILE ACCESS</div><h2>Unlock your file vaults</h2><p>The server first verifies the authorized account. Then enter the access password; the password is verified securely and is never saved in browser storage.</p></div>
      <form onSubmit={submitLogin}><label htmlFor="aidb-password">Access password</label><input id="aidb-password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} maxLength={4096} required placeholder="Enter the access password" /><button type="submit" disabled={!password || busy}>{busy ? "Verifying…" : "Unlock file manager"}</button></form>
      <small className="aidb-login-footnote">After five incorrect attempts, sign-in is temporarily locked for one hour.</small>
    </section>}

    {phase === "forbidden" && <section className="aidb-panel aidb-empty"><span className="aidb-empty-icon" aria-hidden="true">⌑</span><h2>Private file area</h2><p>This manager is restricted to an authorized account. No private file information was loaded.</p><a href="/nishaichat/">Return to Nish AI Chat</a></section>}

    {phase === "error" && <ProductionAvailabilityState
      mode="offline"
      product="Private File Vault"
      title="Private file service is offline"
      description="Vault listing, upload, download, preview, website snapshot, and memory actions are paused. You can still navigate to public productions."
      note="No private file information is shown or changed while this service is unavailable."
      icon="!"
      links={[{ href: "/nishaichat/login?next=%2Fnishaichat%2Fapi%2Fweb", label: "Account sign-in" }, { href: "/home/productions", label: "Browse public productions" }]}
      onRetry={() => void loadDatabases()}
    />}

    {phase === "ready" && <>
      {!databases.length ? <section className="aidb-panel aidb-empty"><span className="aidb-empty-icon">⌘</span><h2>No file vaults are available</h2><p>The private file service is temporarily unavailable. Please try again later or contact support.</p><a href="/nishaichat/">Return to Nish AI Chat</a></section> : <>
        <section className="aidb-db-strip" aria-label="Available file vaults">{databases.map((item, index) => <button key={item.id} type="button" disabled={busy} onClick={() => { if (database === item.id) return; bootstrapReadyRef.current = false; memoryLoadRef.current++; setMemoryBusy(false); setMemoryLoading(false); setMemoryNotes([]); setMemoryError(""); setFilesError(""); setDatabase(item.id); setSelectedAIDatabase(item.id); setListing(null); setSearch(""); closePreview(); }} className={`aidb-db-card${database === item.id ? " is-active" : ""}`} aria-pressed={database === item.id}><span className="aidb-db-index">{String(item.index ?? index + 1).padStart(2, "0")}</span><span><b>{fileVaultLabel(databases, item.id)}</b><small>{item.available === false || (item.id === database && filesError) ? "Temporarily unavailable" : item.id === database && listing ? `${item.maxFiles || 50} file slots · ready` : `${item.maxFiles || 50} file slots · available`}</small></span><i aria-hidden="true">{database === item.id ? "●" : "○"}</i></button>)}</section>

        <section className="aidb-workspace">
          <div className="aidb-main-column">
            <section className="aidb-panel aidb-usage-panel">
              <div className="aidb-section-heading"><div><div className="aidb-eyebrow">SELECTED VAULT</div><h2>{fileVaultLabel(databases, database)}</h2></div><button type="button" className="aidb-refresh" onClick={() => void refreshFiles(database)} disabled={busy}>↻ Refresh</button></div>
              <div className="aidb-usage-row"><span>File space used</span><b>{formatAIDatabaseBytes(storageUsed)} <small>/ {formatAIDatabaseBytes(storageMaximum)}</small></b></div>
              <div className="aidb-meter" role="progressbar" aria-label="File vault storage used" aria-valuemin="0" aria-valuemax={storageMaximum || 1} aria-valuenow={storageUsed}><span style={{ width: `${storagePercent}%` }} /></div>
              <div className="aidb-usage-foot"><span>{formatAIDatabaseBytes(Number(listing?.fileStorageRemainingBytes) || 0)} remaining</span><span>{Number(listing?.fileCount) || 0} / {Number(listing?.maxFiles || activeDatabase?.maxFiles) || 50} files</span></div>
              {listing?.olderFilesUnavailable === true && <div className="aidb-migration-status" role="status"><b>Some older files are not available yet</b><span>Your original files remain unchanged. Please try again later or contact support.</span></div>}
            </section>

            <section className="aidb-panel aidb-upload-panel">
              <div className="aidb-section-heading"><div><div className="aidb-eyebrow">STORE ANY FILE TYPE</div><h2>Upload files</h2></div><span className="aidb-limit-chip">{(AI_DATABASE_MAX_FILE_BYTES / (1024 * 1024)).toFixed(0)} MiB per file</span></div>
              <p>Files stay private to your account. Supported documents can be searched by their text; other formats remain available to download and preview where supported. Uploads are limited to {(AI_DATABASE_MAX_FILE_BYTES / (1024 * 1024)).toFixed(0)} MiB per file.</p>
              <label className="aidb-dropzone" htmlFor="aidb-upload"><span aria-hidden="true">＋</span><b>Choose any files to upload</b><small>Large files may take longer. Keep this tab open while an upload is in progress.</small></label>
              {uploadProgress && <small className="aidb-upload-progress" role="status">{uploadProgress}</small>}
              <input ref={uploadRef} id="aidb-upload" className="aidb-hidden-file" type="file" multiple onChange={uploadFiles} disabled={busy || !database} />
            </section>

            <form className="aidb-panel aidb-website-panel" onSubmit={saveWebsiteSnapshot}>
              <div className="aidb-section-heading"><div><div className="aidb-eyebrow">PUBLIC WEB SOURCE</div><h2>Fetch a website for AI</h2></div><span aria-hidden="true" className="aidb-site-symbol">↗</span></div>
              <p>Read a public page in a restricted browser, then save a short, dated snapshot into this file vault so the AI can combine it with matching file records.</p>
              <div className="aidb-url-row"><input type="url" inputMode="url" maxLength={2048} value={websiteUrl} onChange={event => setWebsiteUrl(event.target.value)} placeholder="https://example.com/sales" aria-label="Public website URL" required disabled={websiteBusy || busy} /><button type="submit" disabled={!websiteUrl.trim() || websiteBusy || busy}>{websiteBusy ? "Fetching…" : "Fetch & save"}</button></div>
              <small>Public HTTP(S) pages only · no logins, forms, downloads, or private network hosts</small>
            </form>

            <section className="aidb-panel aidb-memory-panel">
              <div className="aidb-section-heading"><div><div className="aidb-eyebrow">FILE VAULT AI MEMORY</div><h2>Memory notes <span>{memoryNotes.length} / 20</span></h2></div><button type="button" className="aidb-refresh" onClick={() => void refreshMemory(database)} disabled={memoryBusy || !database}>↻ Refresh</button></div>
              <p>Private, non-secret notes for your signed-in account in {currentVaultName}. These may be supplied as untrusted context when you select this vault in Nish AI Chat; account-wide memory is separate.</p>
              <form className="aidb-memory-form" onSubmit={saveDatabaseMemoryNote}>
                <label htmlFor="aidb-memory-note">Add a memory note</label>
                <textarea id="aidb-memory-note" value={memoryDraft} onChange={event => setMemoryDraft(event.target.value)} maxLength={500} rows={3} placeholder="A non-secret preference or useful fact for this file vault…" disabled={memoryBusy || !database} required />
                <div><small>{memoryDraft.trim().length} / 500 characters · up to 10,000 characters total</small><button type="submit" disabled={!memoryDraft.trim() || memoryBusy || !database}>{memoryBusy ? "Saving…" : "Save note"}</button></div>
              </form>
              {memoryError ? <div className="aidb-memory-status is-error" role="alert">{memoryError}</div> : memoryLoading ? <div className="aidb-memory-status">Loading saved notes…</div> : memoryNotes.length ? <ul className="aidb-memory-list">{memoryNotes.map(note => <li key={note}><span>{note}</span><button type="button" onClick={() => void removeDatabaseMemoryNote(note)} disabled={memoryBusy} aria-label={`Delete memory note: ${note}`}>×</button></li>)}</ul> : <div className="aidb-memory-empty">No file-vault memory notes are saved for this account.</div>}
              {!memoryError && !memoryLoading && memoryNotes.length > 0 && <button type="button" className="aidb-memory-clear" onClick={() => void clearDatabaseMemory()} disabled={memoryBusy}>Clear this vault’s memory notes</button>}
            </section>

            <section className="aidb-panel aidb-files-panel">
              <div className="aidb-section-heading"><div><div className="aidb-eyebrow">FILE INDEX</div><h2>Files <span>{Number(listing?.fileCount) || 0}</span></h2></div><input className="aidb-search" value={search} onChange={event => setSearch(event.target.value)} type="search" aria-label="Filter files" placeholder="Filter files…" /></div>
              {filesError && <div className="aidb-files-error" role="alert"><div><b>Could not load files from {currentVaultName}</b><small>{filesError}</small></div><button type="button" onClick={() => void refreshFiles(database)} disabled={busy}>Retry</button></div>}
              {!listing ? filesError ? null : <div className="aidb-files-empty">Loading this file vault…</div> : !files.length ? <div className="aidb-files-empty"><span aria-hidden="true">⌕</span><b>{search ? "No files match this filter" : "This file vault has no files yet"}</b><small>{search ? "Try a shorter filename search." : "Upload a file or fetch a public webpage snapshot to get started."}</small></div> : <div className="aidb-file-list">{files.map(file => <article className="aidb-file-row" key={file.id}>
                <button type="button" className="aidb-file-open" onClick={() => void openPreview(file)} aria-label={`Preview ${file.filename}`}><FileIcon file={file} /><span className="aidb-file-name"><b title={file.filename}>{file.filename}</b><small>{formatAIDatabaseBytes(file.size)} · {file.searchable === true ? "Searchable text available" : "Download available"}{file.isPinned ? " · pinned for AI context" : ""}</small></span></button>
                <div className="aidb-file-meta"><time dateTime={file.createdAt || undefined}>{humanDate(file.createdAt)}</time></div>
                <div className="aidb-file-actions"><button type="button" onClick={() => void openPreview(file)}>Preview</button><a href={aiDatabaseFileDownloadUrl(database, file.id)} download={file.filename}>Download</a><button type="button" className="aidb-delete" onClick={() => void removeFile(file)} disabled={busy} aria-label={`Delete ${file.filename}`}>×</button></div>
              </article>)}</div>}
            </section>
          </div>

          <aside className="aidb-side-column"><section className="aidb-panel aidb-ai-card"><div className="aidb-ai-orbit" aria-hidden="true">✧</div><div className="aidb-eyebrow">READY FOR NISH AI</div><h2>Ask with your files</h2><p>In chat, select <b>{currentVaultName}</b> and ask for a file by name or topic. Nish AI can search matching filenames and extracted content, read supported documents, and combine those results with a public webpage you provide.</p><a href="/nishaichat/">Open Nish AI Chat <span aria-hidden="true">→</span></a></section><section className="aidb-panel aidb-safety-card"><div className="aidb-eyebrow">PRIVATE BY DESIGN</div><ul><li>Private file details are visible only to this account.</li><li>Original uploads are kept in their original format.</li><li>Downloads are private and require this session.</li><li>Unsupported binary content is never sent to AI as if it were text.</li><li>Extracted file and webpage content is marked untrusted.</li></ul></section></aside>
        </section>
      </>}
    </>}

    {preview && <div className="aidb-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closePreview(); }}>
      <section className="aidb-preview-modal" role="dialog" aria-modal="true" aria-labelledby="aidb-preview-title">
        <header><div><div className="aidb-eyebrow">{currentVaultName} · FILE PREVIEW</div><h2 id="aidb-preview-title">{preview.file.filename}</h2><small>Private file · {formatAIDatabaseBytes(preview.details?.file?.size || preview.file.size)}</small></div><button type="button" onClick={closePreview} aria-label="Close preview">×</button></header>
        {preview.loading ? <div className="aidb-preview-loading"><span className="aidb-spinner" />Loading preview…</div> : preview.error ? <div className="aidb-preview-error">{preview.error}</div> : <>
          <div className="aidb-preview-stage">
            {preview.objectUrl && extensionOf(preview.file.filename) === ".pdf" ? <iframe title={`PDF preview: ${preview.file.filename}`} src={preview.objectUrl} />
              : preview.objectUrl && IMAGE_EXTENSIONS.has(extensionOf(preview.file.filename)) ? <img src={preview.objectUrl} alt={`Preview of ${preview.file.filename}`} />
                : preview.objectUrl && AUDIO_EXTENSIONS.has(extensionOf(preview.file.filename)) ? <audio controls src={preview.objectUrl}>Audio preview is not supported in this browser.</audio>
                  : preview.objectUrl && VIDEO_EXTENSIONS.has(extensionOf(preview.file.filename)) ? <video controls playsInline src={preview.objectUrl}>Video preview is not supported in this browser.</video>
                    : preview.details?.extractedText ? <pre className="aidb-text-preview">{preview.details.extractedText}{preview.details.textTruncated ? "\n\n[Preview clipped.]" : ""}</pre>
                      : <><pre className="aidb-text-preview aidb-hex-preview">{preview.details?.hexPreview?.text || "No preview data is available."}</pre><p className="aidb-preview-note">This file cannot be previewed here. You can download the original.</p></>}
          </div>
          <footer><span>Private file preview</span><a href={aiDatabaseFileDownloadUrl(database, preview.file.id)} download={preview.file.filename}>Download original</a></footer>
        </>}
      </section>
    </div>}
    <LegalPolicyLinks className="dashboard-legal-links" />
  </main>;
}
