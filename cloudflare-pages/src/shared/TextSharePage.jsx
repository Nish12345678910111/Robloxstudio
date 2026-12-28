import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";
import { usePageMeta } from "./usePageMeta.js";
import { TEXT_SHARE_PAGE_META } from "./text-share-seo.js";
import "./text-share.css";

const API = "/api/text-share";
const BROWSER_LIST_API = `${API}/list`;
const OWNER_TOKENS_KEY = "nish.text-share.owner-tokens.v1";
const SHARE_LIST_CACHE_KEY = "nish.text-share.share-list.v2";
const SHARE_LIST_CACHE_TTL_MS = 5 * 60 * 1_000;
const SHARE_EXPIRY_OPTIONS = Object.freeze([
  { days: 1, label: "1 day" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
]);
const MAX_TEXT_BYTES = 50 * 1_024;
const TEXT_SHARE_ID_RE = /^[A-Za-z0-9_-]{12}$/;
const EDIT_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const DAY_MS = 24 * 60 * 60 * 1_000;

function readOwnerTokens() {
  try {
    const saved = JSON.parse(localStorage.getItem(OWNER_TOKENS_KEY) || "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([id, token]) => TEXT_SHARE_ID_RE.test(id) && EDIT_TOKEN_RE.test(String(token || ""))).slice(-100));
  } catch { return {}; }
}

function writeOwnerTokens(tokens) {
  try {
    localStorage.setItem(OWNER_TOKENS_KEY, JSON.stringify(tokens));
    return true;
  } catch { return false; }
}

function shareListCacheIdentity(accountId, ownerIds) {
  const accountKey = accountId ? `account:${String(accountId)}` : "anonymous";
  return `${accountKey}|${[...ownerIds].map(String).sort().join(",")}`;
}

function readShareListCache(identity, now = Date.now()) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SHARE_LIST_CACHE_KEY) || "null");
    if (!saved || saved.identity !== identity || !Number.isFinite(saved.savedAt) || now - saved.savedAt >= SHARE_LIST_CACHE_TTL_MS || !Array.isArray(saved.shares)) return null;
    const shares = saved.shares.filter(share => share && TEXT_SHARE_ID_RE.test(String(share.id || ""))
      && ["account", "browser"].includes(share.ownerKind) && typeof share.preview === "string");
    return { savedAt: saved.savedAt, shares };
  } catch { return null; }
}

function writeShareListCache(identity, shares, savedAt = Date.now()) {
  const previewOnlyShares = shares.map(share => ({
    id: share.id,
    createdAt: share.createdAt,
    expiresAt: share.expiresAt,
    updatedAt: share.updatedAt,
    requiresPassword: Boolean(share.requiresPassword),
    burnAfterRead: Boolean(share.burnAfterRead),
    preview: String(share.preview || ""),
    previewTruncated: Boolean(share.previewTruncated),
    ownerKind: share.ownerKind,
  }));
  try {
    sessionStorage.setItem(SHARE_LIST_CACHE_KEY, JSON.stringify({ identity, savedAt, shares: previewOnlyShares }));
    return true;
  } catch { return false; }
}

function shareUrl(id) {
  return new URL(`/nish1/text-share/text/${encodeURIComponent(id)}`, window.location.origin).href;
}

function bytesOf(text) {
  return new TextEncoder().encode(String(text || "")).byteLength;
}

function unavailableReadStatus(code) {
  if (code === "TEXT_SHARE_BURNED") return "burned";
  if (code === "TEXT_SHARE_ALREADY_READ") return "already-read";
  return "expired";
}

function expiryLabel(expiresAt, now = Date.now()) {
  const expiry = Date.parse(String(expiresAt || ""));
  if (!Number.isFinite(expiry) || expiry <= now) return "Expired";
  const remaining = expiry - now;
  if (remaining < DAY_MS) return "Expires in less than a day";
  const days = Math.ceil(remaining / DAY_MS);
  return `Expires in ${days} day${days === 1 ? "" : "s"}`;
}

function dateLabel(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Unavailable";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(String(text));
      return true;
    }
  } catch {}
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

async function apiRequest(path, { method = "GET", body, editToken = "" } = {}) {
  const headers = new Headers({ accept: "application/json" });
  const init = { method, headers, cache: "no-store", credentials: "same-origin" };
  if (body !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(body);
  }
  if (editToken) headers.set("x-text-share-edit-token", editToken);
  const response = await fetch(path, init);
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

function TopBar({ publicPage = false }) {
  return <header className="text-share-topbar">
    <a className="text-share-brand" href="/home"><span aria-hidden="true">n</span><b>Nish Productions</b></a>
    <nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i><a href="/home/productions">Productions</a><i>/</i>{publicPage ? <a href="/nish1/text-share/">Text Share</a> : <span>Text Share</span>}</nav>
    {publicPage ? <a className="text-share-top-link" href="/nish1/text-share/">Open Text Share ↗</a> : <a className="text-share-top-link" href="/home/productions">All Productions ↗</a>}
  </header>;
}

function TextShareWorkspace() {
  usePageMeta(TEXT_SHARE_PAGE_META);
  const ownerTokensRef = useRef(readOwnerTokens());
  const mountedRef = useRef(false);
  const formRef = useRef(null);
  const [shares, setShares] = useState([]);
  const [account, setAccount] = useState({ status: "checking", user: null });
  const refreshRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [content, setContent] = useState("");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [burnAfterRead, setBurnAfterRead] = useState(false);
  const [expiresInDays, setExpiresInDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copyState, setCopyState] = useState("");
  const byteCount = useMemo(() => bytesOf(content), [content]);
  const editingShare = shares.find(share => share.id === editingId) || null;

  const refresh = useCallback(async ({ force = false } = {}) => {
    setLoading(true);
    setError("");
    try {
      let accountState = { status: "unavailable", user: null };
      try {
        const response = await fetch("/api/me", { cache: "no-store", credentials: "same-origin" });
        const data = await response.json().catch(() => ({}));
        if (response.ok && data.user) accountState = { status: "signed-in", user: data.user };
        else if (response.status === 401) accountState = { status: "anonymous", user: null };
      } catch {}
      if (mountedRef.current) setAccount(accountState);

      const localEntries = Object.entries(ownerTokensRef.current);
      const userId = accountState.status === "signed-in" ? accountState.user?.id : "";
      const cacheIdentity = shareListCacheIdentity(userId, localEntries.map(([id]) => id));
      if (!force && accountState.status !== "unavailable") {
        const cached = readShareListCache(cacheIdentity);
        if (cached) {
          if (mountedRef.current) {
            setShares(cached.shares.map(share => share.ownerKind === "browser"
              ? { ...share, editToken: ownerTokensRef.current[share.id] || "" }
              : share));
            setNotice("Showing your recently cached list. Use Refresh list to check for changes now.");
          }
          return;
        }
      }

      const safeRequest = promise => promise.then(result => ({ result })).catch(error => ({ error }));
      const [accountListResult, browserListResult] = await Promise.all([
        accountState.status === "signed-in" ? safeRequest(apiRequest(API)) : Promise.resolve(null),
        localEntries.length ? safeRequest(apiRequest(BROWSER_LIST_API, {
          method: "POST",
          body: { shares: localEntries.map(([id, editToken]) => ({ id, editToken })) },
        })) : Promise.resolve(null),
      ]);

      const listErrors = [];
      let accountShares = [];
      if (accountState.status === "signed-in") {
        if (!accountListResult?.result) listErrors.push("Account shares could not be loaded right now.");
        else if (!accountListResult.result.response.ok || !Array.isArray(accountListResult.result.data.shares)) {
          listErrors.push(accountListResult.result.data.error || "Account shares could not be loaded right now.");
        } else accountShares = accountListResult.result.data.shares.map(share => ({ ...share, ownerKind: "account" }));
      }

      let localShares = [];
      if (localEntries.length) {
        if (!browserListResult?.result) listErrors.push("Browser-saved shares could not be loaded right now.");
        else if (!browserListResult.result.response.ok || !Array.isArray(browserListResult.result.data.shares)) {
          listErrors.push(browserListResult.result.data.error || "Browser-saved shares could not be loaded right now.");
        } else {
          const data = browserListResult.result.data;
          localShares = data.shares.map(share => ({ ...share, ownerKind: "browser", editToken: ownerTokensRef.current[share.id] || "" }));
          const missingIds = Array.isArray(data.missingIds) ? data.missingIds : [];
          if (missingIds.length) {
            const nextTokens = { ...ownerTokensRef.current };
            for (const id of missingIds) delete nextTokens[id];
            ownerTokensRef.current = nextTokens;
            writeOwnerTokens(nextTokens);
          }
        }
      }

      const seen = new Set();
      const combined = [...accountShares, ...localShares].filter(share => !seen.has(share.id) && seen.add(share.id));
      const nextOwnerIds = Object.keys(ownerTokensRef.current);
      if (mountedRef.current) {
        setShares(combined);
        if (editingId && !combined.some(share => share.id === editingId)) {
          setEditingId("");
          setFormOpen(false);
        }
        if (listErrors.length) {
          setNotice(listErrors.join(" "));
          if (!combined.length && (accountState.status === "signed-in" || localEntries.length)) setError(listErrors.join(" "));
        } else if (accountState.status === "unavailable") {
          setNotice("Account status could not be checked. Browser-saved shares remain available.");
        } else {
          setNotice("");
          writeShareListCache(shareListCacheIdentity(userId, nextOwnerIds), combined);
        }
      }
    } catch (caught) {
      if (mountedRef.current) setError(caught instanceof Error ? caught.message : "Your text shares could not be loaded right now.");
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [editingId]);

  refreshRef.current = refresh;
  useEffect(() => {
    mountedRef.current = true;
    void refreshRef.current?.();
    return () => { mountedRef.current = false; };
  }, []);

  function startCreate() {
    setEditingId("");
    setContent("");
    setPassword("");
    setClearPassword(false);
    setBurnAfterRead(false);
    setExpiresInDays(30);
    setError("");
    setNotice("");
    setFormOpen(true);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  async function startEdit(share) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      let fullContent = share.content;
      if (typeof fullContent !== "string") {
        const { response, data } = await apiRequest(`${API}/${encodeURIComponent(share.id)}`, { editToken: share.editToken || "" });
        if (!response.ok || typeof data?.share?.content !== "string") throw new Error(data.error || "The full text could not be loaded for editing.");
        fullContent = data.share.content;
      }
      setEditingId(share.id);
      setContent(fullContent);
      setPassword("");
      setClearPassword(false);
      setBurnAfterRead(Boolean(share.burnAfterRead));
      setFormOpen(true);
      requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The full text could not be loaded for editing."); }
    finally { setBusy(false); }
  }

  function saveOwnerToken(id, token) {
    const nextTokens = { ...ownerTokensRef.current, [id]: token };
    const limitedTokens = Object.fromEntries(Object.entries(nextTokens).slice(-100));
    ownerTokensRef.current = limitedTokens;
    return writeOwnerTokens(limitedTokens);
  }

  function forgetOwnerToken(id) {
    if (!ownerTokensRef.current[id]) return;
    const nextTokens = { ...ownerTokensRef.current };
    delete nextTokens[id];
    ownerTokensRef.current = nextTokens;
    writeOwnerTokens(nextTokens);
  }

  async function submitShare(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!content.trim()) { setError("Enter some text before saving the share."); return; }
    if (byteCount > MAX_TEXT_BYTES) { setError(`Text must be ${MAX_TEXT_BYTES.toLocaleString()} bytes or less.`); return; }
    setBusy(true);
    try {
      const body = { content, burnAfterRead };
      if (!editingId) body.expiresInDays = expiresInDays;
      if (password) body.password = password;
      if (clearPassword) body.clearPassword = true;
      const method = editingId ? "PATCH" : "POST";
      const path = editingId ? `${API}/${encodeURIComponent(editingId)}` : API;
      const { response, data } = await apiRequest(path, { method, body, editToken: editingShare?.editToken || "" });
      if (!response.ok || !data.ok) throw new Error(data.error || "The share could not be saved right now.");
      let successNotice = editingId ? "Your text share has been updated." : "Your text share is ready.";
      if (data.share?.editToken && data.share?.id) {
        const saved = saveOwnerToken(data.share.id, data.share.editToken);
        successNotice = saved ? "Share created. Its owner controls are saved in this browser." : "Share created. Keep this browser's site data to retain its owner controls.";
      }
      setFormOpen(false);
      setEditingId("");
      setContent("");
      setPassword("");
      setClearPassword(false);
      setBurnAfterRead(false);
      setExpiresInDays(30);
      await refresh({ force: true });
      setNotice(successNotice);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The share could not be saved right now."); }
    finally { setBusy(false); }
  }

  async function copyForShare(share, type) {
    try {
      let value = type === "link" ? shareUrl(share.id) : share.content;
      if (type === "content" && typeof value !== "string") {
        setBusy(true);
        const { response, data } = await apiRequest(`${API}/${encodeURIComponent(share.id)}`, { editToken: share.editToken || "" });
        if (!response.ok || typeof data?.share?.content !== "string") throw new Error(data.error || "The full text could not be loaded for copying.");
        value = data.share.content;
      }
      const copied = await copyText(value);
      setCopyState(copied ? `${share.id}:${type}` : "failed");
      window.setTimeout(() => setCopyState(current => current === `${share.id}:${type}` || current === "failed" ? "" : current), 1_800);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The full text could not be loaded for copying."); }
    finally { setBusy(false); }
  }

  async function destructiveAction(share, action) {
    const isExpire = action === "expire";
    const message = isExpire
      ? "Expire this share now? Anyone with its link will immediately lose access."
      : "Delete this text share now? Anyone with its link will immediately lose access.";
    if (!window.confirm(message)) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const { response, data } = await apiRequest(`${API}/${encodeURIComponent(share.id)}${isExpire ? "/expire" : ""}`, {
        method: isExpire ? "POST" : "DELETE",
        editToken: share.editToken || "",
      });
      if (!response.ok || !data.ok) throw new Error(data.error || "The text share could not be removed right now.");
      forgetOwnerToken(share.id);
      const successNotice = isExpire ? "The share has expired and is no longer available." : "The text share has been deleted.";
      if (editingId === share.id) { setEditingId(""); setFormOpen(false); }
      await refresh({ force: true });
      setNotice(successNotice);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The text share could not be removed right now."); }
    finally { setBusy(false); }
  }

  return <div className="production-page text-share-page">
    <TopBar />
    <main className="text-share-main">
      <section className="text-share-hero">
        <div className="text-share-hero-copy">
          <p className="text-share-eyebrow">NISH TEXT SHARE · SIMPLE, TEMPORARY LINKS</p>
          <h1>Share text.<br /><em>Keep control.</em></h1>
          <p className="text-share-lede">Turn a note, snippet, or draft into a private-by-link page. Add an optional password, keep owner controls, and expire a share whenever you choose.</p>
          <div className="text-share-hero-actions">
            <button className="text-share-primary text-share-add" type="button" onClick={startCreate}><span aria-hidden="true">＋</span> Add text</button>
            {account.status === "signed-in" && <span className="text-share-account-pill"><span aria-hidden="true">●</span> Signed in as @{account.user?.username}</span>}
          </div>
        </div>
        <aside className="text-share-retention-card" aria-label="Automatic deletion notice">
          <span className="text-share-retention-icon" aria-hidden="true">◷</span>
          <div><b>Automatic expiry</b><p>Choose 1, 7, or 30 days; optionally allow one successful read per recipient.</p></div>
        </aside>
      </section>

      <section className="text-share-safety-note" aria-label="Sharing and privacy note">
        <span aria-hidden="true">◉</span>
        <p><b>Share carefully.</b> Anyone with an unprotected link can read its text. Add a strong password for extra privacy, and avoid sharing information you would not want link recipients to see.</p>
      </section>

      {account.status === "anonymous" && <div className="text-share-account-note"><span>Want the same list on your account?</span><a href="/home/account/login?next=%2Fnish1%2Ftext-share%2F">Sign in to save account shares ↗</a><small>Anonymous owner controls stay in this browser. Clearing site data can remove them.</small></div>}
      {account.status === "unavailable" && <div className="text-share-account-note is-muted"><span>Account status could not be checked.</span><small>Browser-saved shares remain available when their owner keys are present.</small></div>}

      {notice && <p className="text-share-message is-success" role="status">{notice}</p>}
      {error && <p className="text-share-message is-error" role="alert">{error}</p>}

      {formOpen && <section className="text-share-composer" ref={formRef} aria-labelledby="text-share-composer-title">
        <div className="text-share-section-heading"><div><p className="text-share-eyebrow">{editingId ? "EDIT SHARE" : "NEW SHARE"}</p><h2 id="text-share-composer-title">{editingId ? "Update your text" : "Add text to share"}</h2></div><button className="text-share-icon-button" type="button" aria-label="Close editor" onClick={() => { setFormOpen(false); setEditingId(""); setError(""); }}>×</button></div>
        <form onSubmit={submitShare}>
          <label className="text-share-field"><span>Your text</span><textarea value={content} onChange={event => setContent(event.target.value)} rows={12} maxLength={MAX_TEXT_BYTES} placeholder="Paste or write the text you want to share…" aria-describedby="text-share-size-note" required /></label>
          <div className={`text-share-size${byteCount > MAX_TEXT_BYTES ? " is-over" : ""}`} id="text-share-size-note"><span>{byteCount.toLocaleString()} / {MAX_TEXT_BYTES.toLocaleString()} UTF-8 bytes</span><span>Text only · 50 KiB maximum</span></div>
          <label className="text-share-field text-share-password-field"><span>{editingId ? "Change password (optional)" : "Password (optional)"}</span><input type="password" value={password} onChange={event => setPassword(event.target.value)} minLength={8} maxLength={256} autoComplete="new-password" placeholder={editingId ? "Leave blank to keep the current password" : "At least 8 characters"} /><small>{editingId ? "Leave blank to keep the existing password." : "Password-protected shares ask readers to enter this before viewing."}</small></label>
          {!editingId && <label className="text-share-field text-share-expiry-field"><span>Automatic expiry</span><select value={expiresInDays} onChange={event => setExpiresInDays(Number(event.target.value))}>{SHARE_EXPIRY_OPTIONS.map(option => <option key={option.days} value={option.days}>{option.label}</option>)}</select><small>The text is automatically deleted at the end of this period.</small></label>}
          <label className="text-share-check text-share-burn-check"><input type="checkbox" checked={burnAfterRead} onChange={event => setBurnAfterRead(event.target.checked)} /><span>One successful read per recipient<small>Your owner preview does not count. Each signed-in account can read once; anonymous readers are recognized by a browser cookie. The share stays available to other recipients until it expires or you remove it.</small></span></label>
          {editingId && editingShare?.requiresPassword && <label className="text-share-check"><input type="checkbox" checked={clearPassword} onChange={event => setClearPassword(event.target.checked)} />Remove the current password</label>}
          <div className="text-share-form-actions"><button className="text-share-primary" type="submit" disabled={busy || !content.trim() || byteCount > MAX_TEXT_BYTES}>{busy ? "Saving…" : editingId ? "Save changes" : "Create share link"}</button><button className="text-share-secondary" type="button" disabled={busy} onClick={() => { setFormOpen(false); setEditingId(""); setError(""); }}>Cancel</button></div>
        </form>
      </section>}

      <section className="text-share-list-section" aria-labelledby="text-share-list-title">
        <div className="text-share-section-heading"><div><p className="text-share-eyebrow">YOUR TEXT LINKS</p><h2 id="text-share-list-title">{account.status === "signed-in" ? "Your shares" : "Saved in this browser"}</h2><p>{account.status === "signed-in" ? "Account shares are available wherever you sign in. Recent lists are briefly cached to reduce database reads." : "Anonymous shares can be managed from the browser that created them. Recent lists are briefly cached to reduce database reads."}</p></div><button className="text-share-secondary text-share-refresh" type="button" onClick={() => void refresh({ force: true })} disabled={loading}>{loading ? "Refreshing…" : "Refresh list"}</button></div>
        {loading ? <div className="text-share-empty" role="status"><span className="text-share-spinner" aria-hidden="true" /><b>Loading your shares…</b><p>Your text is not included in page analytics or search metadata.</p></div>
          : shares.length ? <div className="text-share-list">{shares.map(share => <article className="text-share-card" key={share.id}>
            <div className="text-share-card-top"><div><span className="text-share-card-kicker">{share.ownerKind === "account" ? "ACCOUNT SHARE" : "BROWSER SHARE"} · {share.id}</span><h3>Shared text</h3></div><div className="text-share-card-badges"><span className={`text-share-status${share.requiresPassword ? " is-protected" : ""}`}><i aria-hidden="true">{share.requiresPassword ? "◆" : "↗"}</i>{share.requiresPassword ? "Password protected" : "Link access"}</span>{share.burnAfterRead && <span className="text-share-status is-one-time"><i aria-hidden="true">⌁</i>One read per recipient</span>}</div></div>
            <pre className="text-share-preview" aria-label="Share preview, up to the first 60 lines">{share.preview || ""}{share.previewTruncated ? "\n…" : ""}</pre>
            <div className="text-share-card-meta"><span>{expiryLabel(share.expiresAt)}</span><time dateTime={share.expiresAt}>Deletes {dateLabel(share.expiresAt)}</time><span>Updated {dateLabel(share.updatedAt)}</span></div>
            <div className="text-share-card-actions">
              <button className="text-share-secondary" type="button" disabled={busy} onClick={() => void copyForShare(share, "link")}>{copyState === `${share.id}:link` ? "Copied link" : "Copy link"}</button>
              <button className="text-share-secondary" type="button" disabled={busy} onClick={() => void copyForShare(share, "content")}>{copyState === `${share.id}:content` ? "Copied text" : "Copy content"}</button>
              <button className="text-share-secondary" type="button" disabled={busy} onClick={() => void startEdit(share)}>Edit</button>
              <button className="text-share-warning-button" type="button" disabled={busy} onClick={() => void destructiveAction(share, "expire")}>Expire now</button>
              <button className="text-share-danger-button" type="button" disabled={busy} onClick={() => void destructiveAction(share, "delete")}>Delete</button>
            </div>
          </article>)}</div>
          : <div className="text-share-empty"><span aria-hidden="true">✧</span><b>No active text shares yet</b><p>Start with a short note or snippet. Your first share takes just a moment.</p><button className="text-share-primary" type="button" onClick={startCreate}>＋ Add text</button></div>}
      </section>

      <section className="text-share-faq" aria-labelledby="text-share-faq-title">
        <p className="text-share-eyebrow">GOOD TO KNOW</p><h2 id="text-share-faq-title">A few details before you share</h2>
        <div className="text-share-faq-grid"><details><summary>How long do links work?</summary><p>Choose a 1, 7, or 30-day expiry when you create a link. Expiry is checked whenever it is opened, and cleanup removes expired text from storage.</p></details><details><summary>What does one read per recipient do?</summary><p>Each signed-in account gets one successful read across devices. Anonymous readers are recognized by a first-party browser cookie, so clearing it can create a new anonymous reader identity. Password-protected links count a read only after the correct password. The share remains available to other recipients until it expires or its owner removes it; the creator's preview never counts. Editing the link does not reset a recipient's used read.</p></details><details><summary>Can I edit or remove a share?</summary><p>Yes. Use the owner controls above to edit text, copy its link or content, expire it now, or delete it. Editing does not extend the original deadline.</p></details><details><summary>How do anonymous owner controls work?</summary><p>A private edit key is kept in this browser; only its one-way verification hash is kept with the share. Do not clear this browser's site data if you want to keep managing anonymous links.</p></details></div>
      </section>
    </main>
    <footer className="text-share-footer"><a href="/home/productions">← All Productions</a><span>Text Share · 1, 7, or 30-day expiry</span><LegalPolicyLinks /></footer>
  </div>;
}

function PublicTextShare({ shareId }) {
  const [state, setState] = useState({ status: "loading", share: null, error: "", owner: false });
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [copyState, setCopyState] = useState("");
  const metadata = useMemo(() => ({
    title: "Shared text | Nish Text Share",
    description: "Open a text link shared with Nish Text Share.",
    keywords: [],
    canonical: `${window.location.origin}/nish1/text-share/text/${encodeURIComponent(shareId)}`,
    siteName: "Nish Productions",
  }), [shareId]);
  usePageMeta(metadata);

  useEffect(() => {
    let live = true;
    async function load() {
      if (!TEXT_SHARE_ID_RE.test(shareId)) {
        setState({ status: "missing", share: null, error: "This text link is not valid." });
        return;
      }
      try {
        const editToken = readOwnerTokens()[shareId] || "";
        const { response, data } = await apiRequest(`${API}/${encodeURIComponent(shareId)}`, { editToken });
        if (!live) return;
        if (response.status === 410) { setState({ status: unavailableReadStatus(data.code), share: null, error: data.error || "This text share is no longer available." }); return; }
        if (response.status === 404) { setState({ status: "missing", share: null, error: data.error || "This text link is not available." }); return; }
        if (!response.ok || !data.share) throw new Error(data.error || "This text link could not be loaded right now.");
        setState({ status: data.share.requiresPassword && typeof data.share.content !== "string" ? "locked" : "ready", share: data.share, error: "", owner: Boolean(data.owner) });
      } catch (error) {
        if (live) setState({ status: "unavailable", share: null, error: error instanceof Error ? error.message : "This text link could not be loaded right now." });
      }
    }
    void load();
    return () => { live = false; };
  }, [shareId]);

  async function unlock(event) {
    event.preventDefault();
    setBusy(true);
    setState(current => ({ ...current, error: "" }));
    try {
      const { response, data } = await apiRequest(`${API}/${encodeURIComponent(shareId)}/unlock`, { method: "POST", body: { password } });
      if (response.status === 410) { setState({ status: unavailableReadStatus(data.code), share: null, error: data.error || "This text share is no longer available." }); return; }
      if (!response.ok || !data.share) throw new Error(data.error || "The text could not be unlocked.");
      setState({ status: "ready", share: data.share, error: "", owner: false });
      setPassword("");
    } catch (error) { setState(current => ({ ...current, error: error instanceof Error ? error.message : "The password could not be checked." })); }
    finally { setBusy(false); }
  }

  async function copy(value, type) {
    const copied = await copyText(value);
    setCopyState(copied ? type : "failed");
    window.setTimeout(() => setCopyState(""), 1_800);
  }

  const share = state.share;
  const hasContent = state.status === "ready" && typeof share?.content === "string";
  return <div className="production-page text-share-page text-share-public-page">
    <TopBar publicPage />
    <main className="text-share-main text-share-public-main">
      <section className="text-share-public-card">
        <p className="text-share-eyebrow">NISH TEXT SHARE · PUBLIC LINK</p>
        {state.status === "loading" && <div className="text-share-empty" role="status"><span className="text-share-spinner" aria-hidden="true" /><b>Opening shared text…</b></div>}
        {state.status === "unavailable" && <div className="text-share-public-state"><span className="text-share-state-icon" aria-hidden="true">!</span><h1>Text is temporarily unavailable</h1><p>{state.error}</p><button className="text-share-secondary" type="button" onClick={() => window.location.reload()}>Try again</button></div>}
        {state.status === "already-read" && <div className="text-share-public-state"><span className="text-share-state-icon" aria-hidden="true">⌁</span><h1>You have already opened this text</h1><p>{state.error || "This signed-in account or browser has used its one successful read. Other recipients can still open the share until it expires or its owner removes it."}</p><a className="text-share-primary text-share-link-button" href="/nish1/text-share/">Open Text Share</a></div>}
        {state.status === "burned" && <div className="text-share-public-state"><span className="text-share-state-icon" aria-hidden="true">⌁</span><h1>This one-time link is no longer available</h1><p>{state.error || "Its contents are no longer available."}</p><a className="text-share-primary text-share-link-button" href="/nish1/text-share/">Create a new text share</a></div>}
        {(state.status === "expired" || state.status === "missing") && <div className="text-share-public-state"><span className="text-share-state-icon" aria-hidden="true">◷</span><h1>{state.status === "expired" ? "This text link has expired" : "This text link is unavailable"}</h1><p>{state.error}</p><a className="text-share-primary text-share-link-button" href="/nish1/text-share/">Create a new text share</a></div>}
        {state.status === "locked" && <div className="text-share-locked-state"><span className="text-share-lock-icon" aria-hidden="true">◆</span><h1>Password protected</h1><p>Enter the password provided by the person who shared this text.{state.share?.burnAfterRead ? " Each recipient gets one successful read after entering the correct password." : ""}</p>{state.share?.expiresAt && <div className="text-share-locked-expiry"><span className="text-share-expiry-pill">{expiryLabel(state.share.expiresAt)}</span><time dateTime={state.share.expiresAt}>Expires {dateLabel(state.share.expiresAt)}</time></div>}<form onSubmit={unlock}><label className="text-share-field"><span>Password</span><input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" maxLength={256} required autoFocus /></label>{state.error && <p className="text-share-message is-error" role="alert">{state.error}</p>}<button className="text-share-primary" type="submit" disabled={busy || !password}>{busy ? "Checking…" : "Unlock text"}</button></form></div>}
        {hasContent && <>
          <div className="text-share-public-heading"><div><div className="text-share-card-badges"><span className="text-share-status"><i aria-hidden="true">{share.requiresPassword ? "◆" : "↗"}</i>{share.requiresPassword ? "Password protected" : "Shared text"}</span>{share.burnAfterRead && <span className="text-share-status is-one-time"><i aria-hidden="true">⌁</i>One read per recipient</span>}</div><h1>Shared text</h1></div><span className="text-share-expiry-pill">{expiryLabel(share.expiresAt)}</span></div>
          <pre className="text-share-content">{share.content}</pre>
          <div className="text-share-public-meta"><span>Created {dateLabel(share.createdAt)}</span><time dateTime={share.expiresAt}>Expires {dateLabel(share.expiresAt)}</time></div>
          <div className="text-share-public-actions"><button className="text-share-primary" type="button" onClick={() => void copy(share.content, "content")}>{copyState === "content" ? "Copied text" : "Copy text"}</button><button className="text-share-secondary" type="button" onClick={() => void copy(window.location.href, "link")}>{copyState === "link" ? "Copied link" : "Copy link"}</button></div>
          <p className="text-share-public-note">{share.burnAfterRead ? state.owner ? "Your owner preview does not use a recipient read. Other recipients can each open this share once until it expires or you remove it." : "Your one successful read for this account or browser has been used. The share remains available to other recipients until it expires or its owner removes it; keep this page open if you still need to copy the text." : "This link is temporary and expires automatically. Only share it with people you trust."}</p>
        </>}
      </section>
    </main>
    <footer className="text-share-footer"><a href="/nish1/text-share/">← Text Share</a><span>Text Share · Temporary link</span><LegalPolicyLinks /></footer>
  </div>;
}

export default function TextSharePage({ shareId = "" }) {
  return shareId ? <PublicTextShare shareId={shareId} /> : <TextShareWorkspace />;
}
