"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import UsersChat from "./UsersChat.jsx";
import "./users-chat-page.css";

export default function UsersChatPage({ initialUserId = null }) {
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [toasts, setToasts] = useState([]);
  const toastId = useRef(0);

  useEffect(() => {
    let active = true;
    fetch("/api/me", { cache: "no-store" })
      .then(async response => ({ response, data: await response.json().catch(() => ({})) }))
      .then(({ response, data }) => {
        if (!active) return;
        if (response.status === 401) {
          const next = location.pathname + location.search;
          location.replace("/cloudphone/login?next=" + encodeURIComponent(next));
          return;
        }
        if (!response.ok || !data.user) throw new Error(data.error || "Could not load your account.");
        setAccount(data.user);
        setLoadError("");
      })
      .catch(error => {
        if (active) setLoadError(error.message || "Could not connect. Please try again.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const pushToast = useCallback((kind, text) => {
    if (!text) return;
    const id = ++toastId.current;
    setToasts(current => [...current.slice(-3), { id, kind, text }]);
    window.setTimeout(() => setToasts(current => current.filter(toast => toast.id !== id)), 12000);
  }, []);

  const logout = async () => {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    location.replace("/cloudphone/login?next=%2Fchat");
  };

  if (loading) return <main className="users-chat-route-loading"><span className="users-chat-spinner" />Opening your Nish Chat…</main>;
  if (!account) return <main className="users-chat-route-loading users-chat-route-error">
    <section><b>Could not open your chat.</b><p>{loadError || "Please try again."}</p>
      <button className="primary" onClick={() => location.reload()}>Try again</button>
      <a href="/cloudphone/login?next=%2Fchat">Sign in to your Cloud Phone account</a>
    </section>
  </main>;

  return <main className="users-chat-route">
    <header className="users-chat-route-header">
      <a className="users-chat-brand" href="/chat/" aria-label="Nish Chat home"><span>n</span><b>Nish Chat</b></a>
      <div className="users-chat-account">
        <div className="users-chat-account-avatar">{String(account.name || account.username || "U").slice(0, 1).toUpperCase()}</div>
        <div className="users-chat-account-copy"><b>{account.name || account.username}</b><small>@{account.username} · users/{account.numeric_id}</small></div>
        <a className="users-chat-cloudphone" href="/cloudphone">Cloud Phone</a>
        <button className="users-chat-logout" onClick={logout}>Log out</button>
      </div>
    </header>
    <UsersChat user={account} initialUserId={initialUserId} routeBase="/chat" onToast={pushToast} />
    <div className="toasts" aria-live="polite">{toasts.map(toast => <div key={toast.id} className={`toast ${toast.kind}`} onClick={() => setToasts(items => items.filter(item => item.id !== toast.id))}>
      {toast.kind === "warn" ? "⚠️ " : ""}{toast.text}
    </div>)}</div>
  </main>;
}
