"use client";

import { useEffect, useRef, useState } from "react";
import "./account-menu.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const CLOUDFLARE_SITE = "https://nishproductions.pages.dev";

export default function AccountMenu({ user, currentProduct = "Cloud Phone" }) {
  const rootRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(user?.name || "");
  const [username, setUsername] = useState(user?.username || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open && !editing) return undefined;
    const onPointer = event => { if (!rootRef.current?.contains(event.target)) setOpen(false); };
    const onKey = event => { if (event.key === "Escape") { setOpen(false); setEditing(false); } };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open, editing]);

  async function logoutEverywhere() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/logout", { method: "POST", cache: "no-store" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setError(data.error || "Could not sign out everywhere. Try again.");
        setBusy(false);
        return;
      }
    } catch {
      setError("Could not reach the account service. Try again.");
      setBusy(false);
      return;
    }
    window.dispatchEvent(new Event("nish-account-logout"));
    const next = location.pathname + location.search;
    location.replace("/home/account/login?next=" + encodeURIComponent(next));
  }

  async function saveAccount(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/me", {
        method: "PATCH", cache: "no-store", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, username, currentPassword, newPassword }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setError(data.error || "Account update failed."); setBusy(false); return; }
      location.reload();
    } catch {
      setError("Could not reach the account service. Try again.");
      setBusy(false);
    }
  }

  async function deleteAccount() {
    if (!window.confirm("Permanently delete your Nish Productions account? This removes your Cloud Phone data and signs you out everywhere.")) return;
    const password = window.prompt("Enter your current password to confirm account deletion.");
    if (password === null) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/me", {
        method: "DELETE", cache: "no-store", headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setError(data.error || "Account deletion failed."); setBusy(false); return; }
      location.replace("/home");
    } catch {
      setError("Could not reach the account service. Try again.");
      setBusy(false);
    }
  }

  const avatar = String(user?.name || user?.username || "U").slice(0, 1).toUpperCase();
  return <div className="account-menu-root" ref={rootRef}>
    <button className="account-avatar-button" type="button" aria-label="Open account menu" aria-expanded={open} aria-controls="account-menu-panel" onClick={() => { setOpen(value => !value); setEditing(false); }}>
      <span>{avatar}</span><i aria-hidden="true" />
    </button>
    {open && <section id="account-menu-panel" className="account-menu-panel" role="dialog" aria-label="Account menu">
      <header className="account-menu-title"><div><small>YOUR ACCOUNT</small><b>{user?.name || user?.username}</b></div>
        <button type="button" className="account-menu-close" aria-label="Close account menu" onClick={() => { setOpen(false); setEditing(false); }}>×</button>
      </header>
      <p className="account-menu-identity">@{user?.username} · users/{user?.numeric_id} · {user?.role === "admin" ? "Administrator" : "Member"}</p>
      {error && !editing && <p className="account-menu-error" role="alert">{error}</p>}
      <nav className="account-menu-links" aria-label="Your Nish Productions apps">
        <a href="/cloudphone/">☁ Cloud Phone</a><a href={`${CLOUDFLARE_SITE}/chat/`}>✦ Nish Chat</a><a href={`${CLOUDFLARE_SITE}/nishaichat/`}>✧ Nish AI Chat</a>
      </nav>
      <LegalPolicyLinks className="account-menu-legal-links" />
      <button className="account-menu-action" type="button" onClick={() => { setEditing(true); setError(""); setName(user?.name || ""); setUsername(user?.username || ""); setCurrentPassword(""); setNewPassword(""); }}>
        Edit account
      </button>
      <button className="account-menu-action account-menu-logout" type="button" disabled={busy} onClick={logoutEverywhere}>
        {busy ? "Signing out…" : "Log out everywhere"}
      </button>
    </section>}
    {editing && <div className="account-modal-scrim" onMouseDown={event => { if (event.target === event.currentTarget) setEditing(false); }}>
      <section className="account-modal" role="dialog" aria-modal="true" aria-labelledby="account-edit-title">
        <header><div><small>ACCOUNT SETTINGS · {currentProduct.toUpperCase()}</small><h2 id="account-edit-title">Edit your account</h2></div>
          <button type="button" className="account-menu-close" aria-label="Close edit account" onClick={() => setEditing(false)}>×</button>
        </header>
        <form onSubmit={saveAccount}>
          <label>Display name<input required minLength={2} maxLength={60} autoComplete="name" value={name} onChange={event => setName(event.target.value)} /></label>
          <label>Username<input required minLength={3} maxLength={32} pattern="[A-Za-z0-9_.-]{3,32}" autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} /></label>
          <label>New password <small>Leave blank to keep your current password</small><input type="password" minLength={8} maxLength={256} autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} /></label>
          <label>Current password <small>Required to confirm changes</small><input required type="password" maxLength={256} autoComplete="current-password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></label>
          {error && <p className="account-menu-error" role="alert">{error}</p>}
          <div className="account-modal-actions">{user?.role === "admin"
            ? <small className="account-menu-identity">Administrator account deletion is disabled.</small>
            : <button type="button" className="account-secondary" disabled={busy} onClick={deleteAccount}>Delete account</button>}
            <span />
            <button type="button" className="account-secondary" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
            <button type="submit" className="account-primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
  </div>;
}
