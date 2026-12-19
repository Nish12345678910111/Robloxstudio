import React, { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import Dashboard from "./shared/Dashboard.jsx";
import HilltopAd from "./shared/HilltopAd.jsx";
import Login from "./shared/Login.jsx";
import PhoneRoute from "./shared/PhoneRoute.jsx";
import LegalRoute from "./shared/LegalRoute.jsx";
import PublicHome from "./shared/PublicHome.jsx";
import { useLivePresence } from "./shared/useLivePresence.js";
import UsersChatPage from "./shared/UsersChatPage.jsx";
import TempAIChatPage from "./shared/TempAIChatPage.jsx";
import AIDatabaseManagerPage from "./shared/AIDatabaseManagerPage.jsx";
import AIPDFStudioPage from "./shared/AIPDFStudioPage.jsx";
const FreeAIPage = lazy(() => import("./shared/FreeAIPage.jsx"));
const FreeAIDocumentsPage = lazy(() => import("./shared/FreeAIDocumentsPage.jsx"));
const FreeAIModelsPage = lazy(() => import("./shared/FreeAIModelsPage.jsx"));
const NishDevToolsPage = lazy(() => import("./shared/NishDevToolsPage.jsx"));
const NishDevToolsDocumentsPage = lazy(() => import("./shared/NishDevToolsDocumentsPage.jsx"));
import { parseNishToolDocumentRoute } from "./shared/nish-devtools-document-routes.js";
import { FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH, FREE_AI_PAGE_PATH } from "./shared/free-ai-models.js";
import "./shared/globals.css";

const BUSY = "The cloud phone service is temporarily unavailable. Please try again.";

function Loading({ text = "Loading your cloud phone…" }) {
  return <main className="wrap"><div className="notFound"><div className="spin" /><p className="muted">{text}</p></div></main>;
}

function RouteRedirect({ to, text = "Opening the requested page…" }) {
  useEffect(() => { location.replace(to); }, [to]);
  return <Loading text={text} />;
}

function Problem({ text = BUSY, action = "Try again", onAction = () => location.reload() }) {
  return <main className="wrap"><div className="notFound"><div className="nfIcon">📱</div><h1>Cloud phone</h1>
    <p className="muted">{text}</p><button className="primary" onClick={onAction}>{action}</button>
    <p><a href="/cloudphone/login">Back to login</a> · <a href="/home">Nish Productions</a></p></div></main>;
}

function safeNextPath(value) {
  const candidate = String(value || "");
  if (!candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\")) return "/cloudphone";
  try {
    const url = new URL(candidate, location.origin);
    return url.origin === location.origin ? `${url.pathname}${url.search}${url.hash}` : "/cloudphone";
  } catch { return "/cloudphone"; }
}

function LoginRoute({ initialMode = "login", productTitle = "NishCloudPhone", defaultNext = "/cloudphone" }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let live = true;
    const params = new URLSearchParams(location.search);
    const next = safeNextPath(params.get("next") || defaultNext);
    fetch("/api/me", { cache: "no-store" }).then(async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))
      .then(({ ok, data }) => {
        if (!live) return;
        if (ok && data.user) { location.replace(next); return; }
        setResult({ configured: data.configured !== false, error: data.error || "", next });
      }).catch(() => { if (live) setResult({ configured: true, error: "", next }); });
    return () => { live = false; };
  }, []);
  if (!result) return <Loading text={initialMode === "register" ? "Preparing your free account…" : "Preparing secure login…"} />;
  return <Login configured={result.configured} initialMode={initialMode} next={result.next} productTitle={productTitle} adSlot={<HilltopAd />} />;
}

function DashboardRoute({ initialUserId = null }) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let live = true;
    fetch("/api/me", { cache: "no-store" }).then(async r => ({ status: r.status, data: await r.json().catch(() => ({})) }))
      .then(({ status, data }) => {
        if (!live) return;
        if (status === 401) { location.replace("/cloudphone/login"); return; }
        if (!data.user) { setState({ error: true }); return; }
        setState({ user: data.user, tokenReady: Boolean(data.tokenReady) });
      }).catch(() => { if (live) setState({ error: true }); });
    return () => { live = false; };
  }, []);
  if (state.loading) return <Loading />;
  if (state.error) return <Problem />;
  return <Dashboard user={state.user} tokenReady={state.tokenReady} adSlot={<HilltopAd />} initialUserId={initialUserId} />;
}

function App() {
  const presence = useLivePresence();
  const path = (window.location.pathname || "/").replace(/\/+$/, "") || "/";
  const lowerPath = path.toLowerCase();
  if (path === "/") return <RouteRedirect to="/home" text="Taking you to Nish Productions…" />;
  if (path === "/login") return <RouteRedirect to="/cloudphone/login" text="Moving login into Cloud Phone…" />;
  if (path === "/home") return <PublicHome presence={presence} />;
  if (path === "/nishdevtools" || path.startsWith("/nishdevtools/")) {
    const documentRoute = parseNishToolDocumentRoute(path);
    return <Suspense fallback={<Loading text="Loading Nish DevTools…" />}>
      {documentRoute ? <NishDevToolsDocumentsPage route={documentRoute} /> : <NishDevToolsPage />}
    </Suspense>;
  }
  if (path === "/chat/login") return <LoginRoute productTitle="Nish Chat" defaultNext="/chat" />;
  if (path === "/chat/signup") return <LoginRoute initialMode="register" productTitle="Nish Chat" defaultNext="/chat" />;
  if (path === "/chat") return <UsersChatPage />;
  if (path === "/tempaichat" || path.startsWith("/tempaichat/")) {
    const canonicalPath = path.replace(/^\/tempaichat(?=\/|$)/, "/nishaichat");
    return <RouteRedirect to={`${canonicalPath}${window.location.search}`} text="Moving Nish AI Chat to its new address…" />;
  }
  if (lowerPath === FREE_AI_DOCUMENTS_PATH.toLowerCase()) return <Suspense fallback={<Loading text="Loading Free AI documents…" />}><FreeAIDocumentsPage /></Suspense>;
  if (lowerPath === FREE_AI_MODEL_DOCUMENT_PATH.toLowerCase()) return <Suspense fallback={<Loading text="Loading model documentation…" />}><FreeAIModelsPage /></Suspense>;
  if (lowerPath === FREE_AI_PAGE_PATH.toLowerCase()) {
    if (path !== FREE_AI_PAGE_PATH) return <RouteRedirect to={`${FREE_AI_PAGE_PATH}${window.location.search}`} text="Opening Free AI…" />;
    return <Suspense fallback={<Loading text="Loading Free AI…" />}><FreeAIPage /></Suspense>;
  }
  if (["/free_ai", "/free_ai/web", "/nishaichat/free_ai"].includes(lowerPath)) {
    return <RouteRedirect to={`${FREE_AI_PAGE_PATH}${window.location.search}`} text="Opening Free AI…" />;
  }
  if (path === "/nishaichat/api/web") return <AIDatabaseManagerPage />;
  if (path === "/nishaichat/pdf-studio") return <AIPDFStudioPage />;
  if (path === "/nishaichat") return <TempAIChatPage />;
  if (path === "/nishaichat/login") return <LoginRoute productTitle="Nish AI Chat" defaultNext="/nishaichat" />;
  if (path === "/nishaichat/signup") return <LoginRoute initialMode="register" productTitle="Nish AI Chat" defaultNext="/nishaichat" />;
  const chatProfile = path.match(/^\/chat\/users\/(\d+)$/);
  if (chatProfile) return <UsersChatPage initialUserId={chatProfile[1]} />;
  if (path === "/terms") return <LegalRoute />;
  if (path === "/privacy") return <LegalRoute privacy />;
  if (path === "/cloudphone") return <DashboardRoute />;
  const userChatMatch = path.match(/^\/user\/(\d+)\/chat$/);
  if (userChatMatch) return <DashboardRoute initialUserId={userChatMatch[1]} />;
  if (path === "/cloudphone/login") return <LoginRoute initialMode="login" />;
  if (path === "/cloudphone/signup") return <LoginRoute initialMode="register" />;
  if (path.startsWith("/cloudphone/")) {
    let id = "";
    try { id = decodeURIComponent(path.slice("/cloudphone/".length)); } catch {}
    return id && !id.includes("/") ? <PhoneRoute phoneId={id} /> : <Problem text="Cloud phone not found." />;
  }
  return <main className="wrap"><div className="notFound"><div className="nfIcon">✦</div><h1>Page not found</h1><p className="muted">That link doesn’t lead to a Nish Productions development.</p><a className="btnLink" href="/home">Back to Nish Productions</a></div></main>;
}

createRoot(document.getElementById("root")).render(<App />);
