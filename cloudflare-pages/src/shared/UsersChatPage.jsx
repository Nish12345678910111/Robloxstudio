"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import UsersChat from "./UsersChat.jsx";
import AccountMenu from "./AccountMenu.jsx";
import ProductionAccessDenied from "./ProductionAccessDenied.jsx";
import ProductionAvailabilityState from "./ProductionAvailabilityState.jsx";
import { clearClientIssue, getClientIssuesServerSnapshot, getClientIssuesSnapshot, reportClientIssue, resolveClientIssue, subscribeToClientIssues } from "./client-issue-feed.js";
import "./users-chat-page.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

export default function UsersChatPage({ initialUserId = null }) {
  const clientIssues = useSyncExternalStore(subscribeToClientIssues, getClientIssuesSnapshot, getClientIssuesServerSnapshot);
  const chatServiceUnavailable = clientIssues.some(issue => issue.id === "nish_chat:service_unavailable" && issue.status === "active");
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accountStatus, setAccountStatus] = useState("checking");
  const [toasts, setToasts] = useState([]);
  const toastId = useRef(0);

  useEffect(() => {
    let active = true;
    fetch("/api/me", { cache: "no-store" })
      .then(async response => ({ response, data: await response.json().catch(() => ({})) }))
      .then(({ response, data }) => {
        if (!active) return;
        if (response.status === 401) {
          setAccountStatus("guest");
          reportClientIssue("nish_chat", "account_required");
          return;
        }
        if (response.status === 403) { setAccountStatus("denied"); return; }
        if (!response.ok || !data.user) throw new Error("Account verification is unavailable.");
        setAccount(data.user);
        setAccountStatus("ready");
        clearClientIssue("nish_chat", "account_required");
        resolveClientIssue("account", "session_unavailable");
      })
      .catch(() => {
        if (active) {
          setAccountStatus("offline");
          reportClientIssue("account", "session_unavailable");
        }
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
  const handleSessionExpired = useCallback(() => {
    setAccount(null);
    setAccountStatus("guest");
    reportClientIssue("nish_chat", "account_required");
  }, []);

  if (loading) return <ProductionAvailabilityState mode="loading" product="Nish Chat" title="Checking administrator access" description="Member directory and conversation data stay hidden until an administrator account is verified." />;
  if (accountStatus === "denied" || (account && account.role !== "admin")) return <ProductionAccessDenied product="Nish Chat" />;
  if (accountStatus === "offline") return <ProductionAvailabilityState mode="offline" product="Nish Chat" title="Account service is temporarily unavailable" description="The administrator session could not be verified. Member profiles, conversations, and chat controls are not displayed." note="No private chat data is loaded or changed while account access is unavailable." links={[{ href: "/home/productions", label: "Browse public productions" }, { href: "/home/account/login?next=%2Fchat", label: "Account sign-in" }]} onRetry={() => { clearClientIssue("account", "session_unavailable"); location.reload(); }} />;
  if (accountStatus === "guest" || !account) return <ProductionAvailabilityState mode="guest" product="Nish Chat" title="View Nish Chat without signing in" description="Nish Chat is an administrator-only messaging service. The public preview keeps member directories and conversations private." note="No member names, conversations, or account details are loaded in this preview." icon="✦" links={[{ href: "/home/account/login?next=%2Fchat", label: "Administrator sign-in" }, { href: "/home/productions", label: "Browse public productions" }]} />;
  if (chatServiceUnavailable) return <ProductionAvailabilityState mode="offline" product="Nish Chat" title="Private chat service is unavailable" description="Member directories, conversations, and messaging actions are paused until the service can be reached." note="The offline view hides loaded private chat data and does not create an anonymous database connection." icon="✦" links={[{ href: "/home/productions", label: "Browse public productions" }]} onRetry={() => { clearClientIssue("nish_chat", "service_unavailable"); location.reload(); }} />;

  return <main className="users-chat-route">
    <header className="users-chat-route-header">
      <a className="users-chat-brand" href="/chat/" aria-label="Nish Chat home"><span>n</span><b>Nish Chat</b></a>
      <div className="users-chat-account">
        <div className="users-chat-account-copy"><b>{account.name || account.username}</b><small>@{account.username} · users/{account.numeric_id}</small></div>
        <a className="users-chat-cloudphone" href="/cloudphone/">Cloud Phone</a>
        <AccountMenu user={account} currentProduct="Nish Chat" />
      </div>
    </header>
    <UsersChat user={account} initialUserId={initialUserId} routeBase="/chat" onToast={pushToast} onSessionExpired={handleSessionExpired} />
    <LegalPolicyLinks className="users-chat-legal-links" />
    <div className="toasts" aria-live="polite">{toasts.map(toast => <div key={toast.id} className={`toast ${toast.kind}`} onClick={() => setToasts(items => items.filter(item => item.id !== toast.id))}>
      {toast.kind === "warn" ? "⚠️ " : ""}{toast.text}
    </div>)}</div>
  </main>;
}
