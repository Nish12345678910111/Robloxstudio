"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import UsersChat from "./UsersChat.jsx";
import { pushSpaRoute } from "./spa-navigation.js";
import AccountMenu from "./AccountMenu.jsx";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";
import { CLOUD_PHONE_DATA_FLOW_DISCLOSURE } from "./phone-data-disclosure.js";
import ProductionAvailabilityState from "./ProductionAvailabilityState.jsx";
import ProductionAccessDenied from "./ProductionAccessDenied.jsx";
import { clearClientIssue, getClientIssuesServerSnapshot, getClientIssuesSnapshot, reportClientIssue, resolveClientIssue, subscribeToClientIssues } from "./client-issue-feed.js";
const fmt = t => t ? new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
async function phoneAccessToken(password) {
  if (!password) return "";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(password));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
async function embedUrl(p) {
  if (!p.viewerUrl || !p.password) return p.viewerUrl;
  try { return p.viewerUrl + "?t=" + await phoneAccessToken(p.password); }
  catch { return p.viewerUrl; }
}
function PhoneCard({ p, user, onStop, onDelete, onToast, deleting = false }) {
  const [frameUrl, setFrameUrl] = useState(null);
  const tok = frameUrl && frameUrl.includes("?t=") ? frameUrl.split("?t=")[1] : null;
  useEffect(() => { let on = true; embedUrl(p).then(u => { if (on) setFrameUrl(u); }); return () => { on = false; }; }, [p.viewerUrl, p.password]);
  const proxyScreen = p.viewerUrl && tok
    ? p.viewerUrl + "/s/" + tok + "/vnc.html?autoconnect=true&resize=scale&host=&port=0&t=" + tok + "&path=/s/" + tok + "/websockify"
    : frameUrl;
  const screenUrl = p.viewerUrl && p.password ? proxyScreen : frameUrl;
  const live = p.status === "in_progress" && screenUrl;
  // A finished phone (its ~6h session ended, it errored, or it was stopped)
  // must say so - never sit on "starting…" with the timer counting forever.
  const finished = p.status === "completed" || !!p.conclusion;
  const failed = ["failure", "timed_out", "startup_failure", "action_required"].includes(p.conclusion);
  const ranMs = finished && p.createdAt && p.updatedAt ? new Date(p.updatedAt).getTime() - new Date(p.createdAt).getTime() : 0;
  const ranSixH = ranMs >= 5.5 * 3600 * 1000;
  const state = live ? "● LIVE" : p.status === "busy" ? "⏳ Busy — try again later" : finished ? (failed ? "⚠️ Error" : "⏹ Stopped") : (p.status === "starting" || p.status === "in_progress") ? "🚀 Starting…" : p.status === "queued" ? "Queued" : p.status;
  const boxRef = useRef(null);
  const [isFs, setIsFs] = useState(false);
  const [nowS, setNowS] = useState(() => Date.now());
  useEffect(() => { if (live) return; const i = setInterval(() => setNowS(Date.now()), 1000); return () => clearInterval(i); }, [live]);
  const elapsed = p.createdAt ? Math.max(0, Math.floor((nowS - new Date(p.createdAt).getTime()) / 1000)) : 0;
  const elapsedTxt = elapsed >= 3600
    ? `${Math.floor(elapsed / 3600)}:${String(Math.floor((elapsed % 3600) / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`
    : `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
  const startingTooLong = !finished && !live && elapsed > 600; // >10 min: something went wrong
  useEffect(() => {
    const on = () => setIsFs(document.fullscreenElement === boxRef.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  async function toggleFs() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await boxRef.current?.requestFullscreen();
    } catch {}
  }
  async function downloadCrashLog() {
    if (!p.viewerUrl) return;
    onToast?.("ok", "Reading Android crash log…");
    try {
      const url = new URL(p.viewerUrl.replace(/\/+$/, "") + "/crash-log");
      const token = tok || await phoneAccessToken(p.password || "");
      const response = await fetch(url, {
        credentials: "omit",
        ...(token ? { headers: { "X-Phone-Token": token } } : {}),
      });
      const log = await response.text();
      if (!response.ok) {
        onToast?.("warn", log.slice(0, 180) || "Could not read the Android crash log.");
        return;
      }
      if (log.startsWith("No Android crash entries yet.")) {
        onToast?.("warn", "No crash entry yet. Reproduce the force-close, then try again.");
        return;
      }
      const objectUrl = URL.createObjectURL(new Blob([log], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      const phoneId = String(p.phoneId || "phone").replace(/[^a-z0-9_-]/gi, "-");
      link.href = objectUrl;
      link.download = `cloud-phone-${phoneId}-crash-log.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      onToast?.("ok", "Crash log downloaded. Attach it here so I can identify the cause.");
    } catch {
      onToast?.("warn", "Could not reach the phone to read its crash log.");
    }
  }
  return (<section className="card">
    <header className="cardHead"><div><h3>📱 Cloud Phone · {p.edition === "android15-arm64" ? "Android 15 ARM64 · QEMU TCG" : p.edition === "android15" ? "Android 15 x86_64" : "Android 11"}</h3><span className="muted">{p.phoneId} · started {fmt(p.createdAt)}{p.owner && p.owner !== user.username ? ` · by ${p.owner}` : !p.owner && user.role === "admin" && p.ownerStatus === "unavailable" ? " · owner unavailable (unlinked run)" : ""}</span></div>
      <span className={live ? "badge live" : "badge"}>{state}</span></header>
    <div className="credBox">
      <p><b>Url -</b> {p.viewerUrl ? <a href={frameUrl || p.viewerUrl} target="_blank" rel="noreferrer">{p.viewerUrl}</a> : "waiting for connection…"}</p>
      <p><b>Password -</b> {p.password ? <code>{p.password}</code> : "•••••••• (appears when initialized)"}</p>
    </div>
    <p className="phone-privacy-note" role="note">{CLOUD_PHONE_DATA_FLOW_DISCLOSURE}</p>
    <div className="phoneWrap" ref={boxRef}>
      <button className="fsBtn" onClick={toggleFs}>{isFs ? "✕ Exit full screen" : "⛶ Full screen"}</button>
      <div className="phoneBox">
        {live ? <iframe src={screenUrl} title={"Cloud Phone " + p.phoneId} allow="fullscreen; clipboard-read; clipboard-write" /> :
          finished ? <div className="phoneWait"><div style={{ fontSize: 42 }}>{failed ? "⚠️" : "⏹"}</div>
            <p>{failed ? "The cloud phone had an error." : "Cloud phone stopped"}</p>
            <p className="eta">{failed ? "Something went wrong with this cloud phone. Delete it and start a new one." : ranSixH ? "6 hours passed — the max session ended.\nDelete it and start a new cloud phone." : "This session has ended. Delete it and start a new cloud phone."}</p></div> :
          <div className="phoneWait"><div className="spin" /><p>{p.status === "busy" ? "Many users are using free cloud phones, try again later." : startingTooLong ? "The cloud phone had an error.\nIt is taking too long to start — delete it and start a new one." : "Cloud phone starting…\nYour screen will appear here"}</p>
          {p.status !== "busy" && <p className="eta">⏱ {elapsedTxt} elapsed<br />⚡ average start time: ~1:30</p>}</div>}
      </div>
    </div>
    <footer className="cardFoot">
      <span className="footLinks"><a href={`/cloudphone/${encodeURIComponent(p.phoneId)}`}>Open phone ↗</a>{p.viewerUrl ? <a href={proxyScreen || frameUrl || p.viewerUrl} target="_blank" rel="noreferrer">Fallback screen (noVNC) ↗</a> : null}</span>
      <span className="footBtns">
        {live ? <button type="button" title="Download the latest Android crash trace after reproducing the problem" onClick={downloadCrashLog}>📄 Crash log</button> : null}
        {live ? <label className="apkBtn">⬆ Install APK<input type="file" accept=".apk,application/vnd.android.package-archive" hidden onChange={async e => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; onToast?.("ok", "Installing " + f.name + " ..."); try { const token = tok || await phoneAccessToken(p.password || ""); const r = await fetch(p.viewerUrl + "/install-apk", { method: "POST", body: f, credentials: "omit", headers: token ? { "X-Phone-Token": token } : {} }); const j = await r.json().catch(() => ({})); onToast?.(j.ok ? "ok" : "warn", j.message || "Install finished."); } catch { onToast?.("warn", "Could not reach the phone to install."); } }} /></label> : null}
        {(p.status === "in_progress" || p.status === "queued") && <button className="stop" onClick={() => onStop(p.runId)}>⏹ Stop Cloud Phone</button>}
        <button className="del" disabled={deleting} onClick={() => onDelete(p)}>{deleting ? "⌛ Deleting…" : "🗑 Delete Cloud Phone"}</button>
      </span>
    </footer>
  </section>);
}
export default function Dashboard({ user, tokenReady, adSlot = null, initialUserId = null, loginHref = "/home/account/login?next=%2Fcloudphone" }) {
  const clientIssues = useSyncExternalStore(subscribeToClientIssues, getClientIssuesSnapshot, getClientIssuesServerSnapshot);
  const chatServiceUnavailable = clientIssues.some(issue => issue.id === "nish_chat:service_unavailable" && issue.status === "active");
  const [phones, setPhones] = useState([]), [creating, setCreating] = useState(false);
  const [serviceState, setServiceState] = useState("loading");
  const [phoneEdition, setPhoneEdition] = useState("android11");
  const [toasts, setToasts] = useState([]);
  const toastId = useRef(0);
  const pushToast = useCallback((kind, text) => {
    if (!text) return;
    const id = ++toastId.current;
    setToasts(ts => [...ts.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts(ts => ts.filter(t => t.id !== id)), 15000); // auto-remove after 15s
  }, []);
  const setMsg = useCallback(t => pushToast("ok", t), [pushToast]);
  const noticeRef = useRef(null);
  const setNotice = useCallback(t => { // same warning never spams twice in a row
    if (t && t !== noticeRef.current) pushToast("warn", t);
    noticeRef.current = t || null;
  }, [pushToast]);
  const [deletingPhones, setDeletingPhones] = useState(() => new Set());
  const pausePhoneWorkspace = useCallback(nextState => {
    setServiceState(nextState);
    setPhones([]);
    setCreating(false);
    setDeletingPhones(new Set());
    setNotice("");
  }, [setNotice]);
  const handlePhoneServiceError = useCallback(response => {
    if (response?.status === 401) {
      pausePhoneWorkspace("guest");
      reportClientIssue("cloud_phone", "account_required");
    } else if (response?.status === 403) {
      pausePhoneWorkspace("denied");
    } else {
      pausePhoneWorkspace("offline");
      reportClientIssue("cloud_phone", "service_unavailable");
    }
  }, [pausePhoneWorkspace]);
  const handleChatSessionExpired = useCallback(() => {
    pausePhoneWorkspace("guest");
    reportClientIssue("cloud_phone", "account_required");
    reportClientIssue("nish_chat", "account_required");
  }, [pausePhoneWorkspace]);
  const load = useCallback(async () => {
    const response = await fetch("/api/phones", { cache: "no-store" }).catch(() => null);
    if (!response?.ok) {
      handlePhoneServiceError(response);
      return false;
    }
    const data = await response.json().catch(() => null);
    if (!Array.isArray(data?.phones) || data.phones.some(phone => !phone || typeof phone !== "object" || Array.isArray(phone))) {
      handlePhoneServiceError({ status: 502 });
      return false;
    }
    setPhones(data.phones);
    setServiceState("ready");
    setNotice(data.notice || null);
    clearClientIssue("cloud_phone", "account_required");
    resolveClientIssue("cloud_phone", "service_unavailable");
    return true;
  }, [handlePhoneServiceError, setNotice]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const ping = () => fetch("/api/users/presence", { method: "POST" }).catch(() => {});
    ping();
    const timer = setInterval(ping, 30000);
    document.addEventListener("visibilitychange", ping);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", ping); };
  }, []);

  // Poll fast (6s) while anything is starting/running so state changes -
  // especially errors - appear almost instantly; slow (20s) when idle.
  useEffect(() => {
    if (serviceState !== "ready") return undefined;
    const active = phones.some(x => !x.conclusion && x.status !== "completed");
    const i = setInterval(() => { if (!document.hidden) void load(); }, active ? 6000 : 20000);
    return () => clearInterval(i);
  }, [load, phones, serviceState]);
  async function create() {
    if (creating || serviceState !== "ready" || !tokenReady) return;
    const edition = phoneEdition;
    setCreating(true); setMsg("");
    const r = await fetch("/api/phones", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ edition }),
    }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (r?.ok) {
      // Show the card instantly as "starting", don't wait for upstream.
      setPhones(ps => [{ phoneId: d.phoneId, runId: null, edition, owner: user.username,
        status: d.state === "busy" ? "busy" : "starting", createdAt: new Date().toISOString(),
        viewerUrl: null, password: null }, ...ps]);
      if (d.state === "busy") setNotice("Many users are using free cloud phones, try again later.");
      else setMsg(`✅ Android ${edition === "android15-arm64" ? "15 ARM64 (software emulation)" : edition === "android15" ? "15 x86_64 compatibility test" : "11"} phone created — it is starting.`);
      void load();
    } else if (!r || r.status >= 500 || r.status === 401 || r.status === 403) {
      handlePhoneServiceError(r);
    } else setNotice(d.error || "Many users are using free cloud phones, try again later.");
    setCreating(false);
  }
  async function stop(id) {
    if (serviceState !== "ready") return;
    const response = await fetch(`/api/phones/${encodeURIComponent(id)}/stop`, { method: "POST" }).catch(() => null);
    const data = await response?.json().catch(() => ({})) || {};
    if (response?.ok) { setMsg("Stopping cloud phone…"); void load(); }
    else if (!response || response.status >= 500 || response.status === 401 || response.status === 403) handlePhoneServiceError(response);
    else setNotice(data.error || "Many users are using free cloud phones, try again later.");
  }
  async function del(p) {
    if (serviceState !== "ready" || !confirm(`Delete Cloud Phone ${p.phoneId}? A running phone will be stopped first.`)) return;
    const key = p.runId || p.phoneId;
    const deletingId = String(p.phoneId || key);
    if (deletingPhones.has(deletingId)) return;
    setDeletingPhones(current => new Set(current).add(deletingId));
    setMsg(`Deleting ${p.phoneId}… stopping it first, this can take ~30s.`);
    try {
      for (let i = 0; i < 40; i++) {
        const response = await fetch(`/api/phones/${encodeURIComponent(key)}/delete`, { method: "DELETE" }).catch(() => null);
        if (!response) { handlePhoneServiceError(null); return; }
        const data = await response.json().catch(() => ({}));
        if (data.deleted) { setMsg("Cloud phone deleted."); await load(); return; }
        if (!response.ok && response.status !== 202) {
          if (response.status >= 500 || response.status === 401 || response.status === 403) handlePhoneServiceError(response);
          else setNotice(data.error || "Many users are using free cloud phones, try again later.");
          await load();
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 4000));
      }
      setMsg("Delete is taking long - the phone remains listed until the server confirms it has stopped.");
      await load();
    } finally {
      setDeletingPhones(current => {
        const next = new Set(current);
        next.delete(deletingId);
        return next;
      });
    }
  }
  async function logout() { await fetch("/api/logout", { method: "POST" }); location.reload(); }
  const [view, setView] = useState(initialUserId ? "users" : "mine");
  const [sideOpen, setSideOpen] = useState(true);
  useEffect(() => { if (window.innerWidth <= 860) setSideOpen(false); }, []);
  async function delAccount() {
    const pw = prompt("Delete your account forever? Type your password to confirm. Your cloud phones will also be deleted.");
    if (pw === null) return;
    const r = await fetch("/api/me", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw }) }).catch(() => null);
    const d = await r?.json().catch(() => ({})) || {};
    if (r?.ok && d.ok) location.href = loginHref;
    else alert(d.error || "Could not delete account. Please try again.");
  }
  const visibleAll = phones;
  const visible = user.role === "admin" && view === "all" ? visibleAll : visibleAll.filter(p => p.owner === user.username);
  const liveCount = visible.filter(p => p.status === "in_progress" || p.status === "running").length;
  if (serviceState === "loading") return <ProductionAvailabilityState mode="loading" product="Cloud Phone" title="Loading private phone list" description="Cloud Phone details and management controls stay hidden until the account-backed service responds." />;
  if (serviceState === "guest") return <ProductionAvailabilityState mode="guest" product="Cloud Phone" title="View Cloud Phone without signing in" description="Cloud Phone records are private to the verified account. Sign in again to see your phone list and management controls." note="No phone identifiers, statuses, passwords, or viewer URLs are shown in this preview." icon="☁" links={[{ href: loginHref, label: "Administrator sign-in" }, { href: "/home/productions", label: "Browse public productions" }]} />;
  if (serviceState === "denied") return <ProductionAccessDenied product="Cloud Phone" />;
  if (serviceState === "offline") return <ProductionAvailabilityState mode="offline" product="Cloud Phone" title="Private phone service is unavailable" description="The phone list could not be loaded or verified. Create, stop, delete, and account actions are paused." note="No phone records are shown or changed while this offline state is active." icon="☁" links={[{ href: "/home/productions", label: "Browse public productions" }, { href: loginHref, label: "Account sign-in" }]} onRetry={() => { clearClientIssue("cloud_phone", "service_unavailable"); setServiceState("loading"); void load(); }} />;
  return (<div className="shell">
    {!sideOpen && <button className="sideFab" onClick={() => setSideOpen(true)} title="Open sidebar">☰</button>}
    <aside className={sideOpen ? "side" : "side closed"}>
      <div className="brandRow"><div className="brand">☁️📱<div><b>NishCloudPhone</b><span>free cloud phones</span></div></div>
        <button className="sideX" onClick={() => setSideOpen(false)} title="Close sidebar">✕</button></div>
      <div className="userChip"><div className="avatar">{(user.name || user.username || "?").slice(0, 1).toUpperCase()}</div>
        <div><b>{user.name || user.username}</b><span>@{user.username}{user.role === "admin" ? " · 👑 admin" : ""}</span><span className="userChipId">users/{user.numeric_id}</span></div></div>
      <nav>
        <button className={view === "mine" ? "nav on" : "nav"} onClick={() => setView("mine")}>📱 My Cloud Phones</button>
        {user.role === "admin" && <button className={view === "all" ? "nav on" : "nav"} onClick={() => setView("all")}>🌍 Everyone's Cloud Phones</button>}
        <button className={view === "users" ? "nav on" : "nav"} onClick={() => { setView("users"); if (location.pathname !== "/cloudphone") pushSpaRoute({}, "/cloudphone"); }}>👥 Users</button>
      </nav>
      <label className="editionPicker"><span>Android image</span>
        <select value={phoneEdition} onChange={e => setPhoneEdition(e.target.value)}>
          <option value="android11">Android 11 (recommended)</option>
          <option value="android15">Android 15 x86_64 (compatibility test)</option>
          <option value="android15-arm64">Android 15 ARM64 (QEMU software)</option>
        </select>
      </label>
      <aside className="safetyNotice" role="note" aria-label="Account safety">
        <b>Account safety</b>
        <span>Use official Roblox apps only. Emulator support can vary; executors, cheats, exploit tools, and modified clients may break app rules and risk a ban. We cannot bypass third-party enforcement.</span>
      </aside>
      <button className="primary wide" onClick={create} disabled={creating || !tokenReady || serviceState !== "ready"}>{creating ? "Creating…" : "＋ New Cloud Phone"}</button>
      <button className="ghost wide" onClick={logout}>Log out</button>
      <button className="danger wide" onClick={delAccount}>🗑 Delete my account</button>
      <p className="sideNote">🔒 Your phones are private — only you can see them{user.role === "admin" ? ", except you as admin see everyone's" : ""}. Max 5 active phones at once.</p>
    </aside>
    <main className="wrap">
    <header className="top"><button className="burger" onClick={() => setSideOpen(o => !o)} title="Open / close sidebar">{sideOpen ? "✕" : "☰"}</button><div><h1>{view === "users" ? "👥 Users" : user.role === "admin" && view === "all" ? "🌍 Everyone's Cloud Phones" : "📱 My Cloud Phones"}</h1><p className="muted">{view === "users" ? "Browse accounts and chat privately in real time." : "Choose Android 11 or Android 15 · x86_64 / ARM64"}</p></div>
      <AccountMenu user={user} currentProduct="Cloud Phone" />
      </header>
    {adSlot}
    {!tokenReady && <p className="warn">⏳ Cloud phones are busy right now — Many users are using free cloud phones, try again later.</p>}
    <div className="toasts">{toasts.map(t => <div key={t.id} className={"toast " + t.kind} onClick={() => setToasts(ts => ts.filter(x => x.id !== t.id))}>{t.kind === "warn" ? "⚠️ " : ""}{t.text}</div>)}</div>
    {view === "users" ? chatServiceUnavailable ? <ProductionAvailabilityState mode="offline" product="Nish Chat" title="Private messaging is unavailable" description="Member lists, conversations, and messaging actions are paused until the chat service responds." note="The phone dashboard remains separate; no private conversation data is shown in this offline view." icon="✦" links={[{ href: "/home/productions", label: "Browse public productions" }]} onRetry={() => { clearClientIssue("nish_chat", "service_unavailable"); setView("mine"); window.setTimeout(() => setView("users"), 0); }} /> : <UsersChat user={user} initialUserId={initialUserId} onToast={pushToast} onSessionExpired={handleChatSessionExpired} /> : <>
      <div className="stats"><div><b>{visible.length}</b><span>total phones</span></div><div><b>{liveCount}</b><span>running now</span></div><div><b>4 CPU · 12 GB</b><span>per phone (max)</span></div><div><b>~6 h</b><span>max session</span></div></div>
      {visible.length === 0 ? <p className="empty">No phones yet. Hit <b>＋ New Cloud Phone</b> — each click starts a separate cloud phone, so you can run many phones at once. When one initializes, its live screen appears right inside its phone box.</p>
        : <div className="grid">{visible.map(p => <PhoneCard key={p.phoneId || p.runId} p={p} user={user} onStop={stop} onDelete={del} onToast={pushToast} deleting={deletingPhones.has(String(p.phoneId || p.runId))} />)}</div>}
      <button className="fab" onClick={create} disabled={creating || !tokenReady || serviceState !== "ready"} title="New Cloud Phone">{creating ? "…" : "＋"}</button>
    </>}
      <LegalPolicyLinks className="dashboard-legal-links" />
    </main></div>);
}
