import React, { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import Dashboard from "./shared/Dashboard.jsx";
import HilltopAd from "./shared/HilltopAd.jsx";
import Login from "./shared/Login.jsx";
import PhoneRoute from "./shared/PhoneRoute.jsx";
import LegalRoute from "./shared/LegalRoute.jsx";
import PublicHome from "./shared/PublicHome.jsx";
import SiteAccessibilityFrame from "./shared/SiteAccessibilityFrame.jsx";
import { useLivePresence } from "./shared/useLivePresence.js";
import UsersChatPage from "./shared/UsersChatPage.jsx";
import TempAIChatPage from "./shared/TempAIChatPage.jsx";
import AIDatabaseManagerPage from "./shared/AIDatabaseManagerPage.jsx";
import AIPDFStudioPage from "./shared/AIPDFStudioPage.jsx";
import ProductionAccessDenied from "./shared/ProductionAccessDenied.jsx";
import GlobalToolNavigator from "./shared/GlobalToolNavigator.jsx";
import { configureMotionPreference } from "./shared/motion-preferences.js";
import { clearClientIssue, reportClientIssue, resolveClientIssue } from "./shared/client-issue-feed.js";
import ProductionAvailabilityState from "./shared/ProductionAvailabilityState.jsx";
import ClientIssuePanel from "./shared/ClientIssuePanel.jsx";
const FreeAIPage = lazy(() => import("./shared/FreeAIPage.jsx"));
const AutoPingerPage = lazy(() => import("./shared/AutoPingerPage.jsx"));
const FreeAIDocumentsPage = lazy(() => import("./shared/FreeAIDocumentsPage.jsx"));
const FreeAIModelsPage = lazy(() => import("./shared/FreeAIModelsPage.jsx"));
const VercelConnectorDocumentPage = lazy(() => import("./shared/VercelConnectorDocumentPage.jsx"));
const GoogleWorkspaceConnectorDocumentPage = lazy(() => import("./shared/GoogleWorkspaceConnectorDocumentPage.jsx"));
const ProductionsDirectoryPage = lazy(() => import("./shared/ProductionsDirectoryPage.jsx"));
const LiveTelemetryDashboard = lazy(() => import("./shared/LiveTelemetryDashboard.jsx"));
const ProductionsExpansionCatalog = lazy(() => import("./shared/ProductionsExpansionCatalog.jsx"));
const ProductionsExpansionTool = lazy(() => import("./shared/ProductionsExpansionTool.jsx"));
const ProductionSuitePage = lazy(() => import("./shared/ProductionSuitePage.jsx"));
const TextSharePage = lazy(() => import("./shared/TextSharePage.jsx"));
const FileSharePage = lazy(() => import("./shared/FileSharePage.jsx"));
const NishDevToolsPage = lazy(() => import("./shared/NishDevToolsPage.jsx"));
const NishDevToolsDocumentsPage = lazy(() => import("./shared/NishDevToolsDocumentsPage.jsx"));
const NishDiscordToolsPage = lazy(() => import("./shared/NishDiscordToolsPage.jsx"));
const DiscordWebhookStudio = lazy(() => import("./shared/DiscordWebhookStudio.jsx"));
const LuauAuditorTool = lazy(() => import("./shared/LuauAuditorTool.jsx"));
import { parseNishToolDocumentRoute } from "./shared/nish-devtools-document-routes.js";
import { getNishDiscordToolPath, NISH_DISCORD_TOOL_BY_SLUG, NISH_DISCORD_TOOLS_ROOT, resolveNishDiscordToolSlug } from "./shared/nish-discord-tools-seo.js";
import { FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH, FREE_AI_PAGE_PATH } from "./shared/free-ai-models.js";
import { NISH_VERCEL_CONNECTOR_DOCUMENT_PATH, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH } from "./shared/nish-ai-seo.js";
import { HOME_PRODUCTIONS_PATH, resolveProductionRoute } from "./shared/productionsRegistry.ts";
import { LIVE_TELEMETRY_DASHBOARD_PATH } from "./shared/liveTelemetryRoutes.js";
import { AUTO_PINGER_PAGE_PATH, getAutoPingerCanonicalRedirect } from "./shared/autopinger-routes.js";
import { PRODUCTIONS_MORE_BASE_PATH, PRODUCTIONS_MORE_HUB_PATH, getProductionsMoreToolByPath } from "./shared/productionsExpansionCatalog.js";
import { getBrowserToolRouteByPath } from "./shared/browser-tools-catalog.js";
import "./shared/globals.css";

const BUSY = "The cloud phone service is temporarily unavailable. Please try again.";

function Loading({ text = "Loading your cloud phone…" }) {
  return <main className="wrap"><div className="notFound"><div className="spin" /><p className="muted">{text}</p></div></main>;
}

class BrowserToolErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { reportClientIssue("production", "operation_failed"); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="wrap"><div className="notFound"><div className="nfIcon">⚠</div><h1>{this.props.title || "Browser tool"} could not load</h1><p className="muted">This tool is isolated from the rest of the catalog. You can retry the page or return to the browser tools directory.</p><button className="primary" type="button" onClick={() => { clearClientIssue("production", "operation_failed"); window.location.reload(); }}>Retry this tool</button><p><a href={PRODUCTIONS_MORE_HUB_PATH}>Browse other tools</a> · <a href="/nishdevtools">Open DevTools directory</a></p></div></main>;
  }
}

function RouteRedirect({ to, text = "Opening the requested page…" }) {
  useEffect(() => { location.replace(to); }, [to]);
  return <Loading text={text} />;
}

function Problem({ text = BUSY, action = "Try again", onAction = () => location.reload() }) {
  return <main className="wrap"><div className="notFound"><div className="nfIcon">📱</div><h1>Cloud phone</h1>
    <p className="muted">{text}</p><button className="primary" onClick={onAction}>{action}</button>
    <p><a href="/home/account/login?next=%2Fcloudphone">Back to account portal</a> · <a href="/home">Nish Productions</a></p></div></main>;
}

function safeNextPath(value, fallback = "/home") {
  const candidate = String(value || "");
  if (!candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\")) return fallback;
  try {
    const url = new URL(candidate, location.origin);
    return url.origin === location.origin ? `${url.pathname}${url.search}${url.hash}` : fallback;
  } catch { return fallback; }
}

function safeAccountNextPath(value, fallback = "/home") {
  const next = safeNextPath(value, fallback);
  return /^\/home\/account(?:\/|$)/i.test(next) ? fallback : next;
}

function AccountPortalRedirect({ mode = "login", defaultNext = "/home" }) {
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const next = safeAccountNextPath(params.get("next") || defaultNext);
    const query = next === "/home" ? "" : `?next=${encodeURIComponent(next)}`;
    location.replace(`/home/account/${mode}${query}`);
  }, [mode, defaultNext]);
  return <Loading text={mode === "signup" ? "Opening the shared account creator…" : "Opening the shared sign-in portal…"} />;
}

function AccountPortalRoute({ initialMode = "login" }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let live = true;
    const params = new URLSearchParams(location.search);
    const next = safeAccountNextPath(params.get("next") || "/home");
    fetch("/api/me", { cache: "no-store" }).then(async response => ({ response, data: await response.json().catch(() => ({})) }))
      .then(({ response, data }) => {
        if (!live) return;
        if (response.status >= 500) {
          reportClientIssue("account", "session_unavailable");
          setResult({ unavailable: true, next });
          return;
        }
        resolveClientIssue("account", "session_unavailable");
        if (response.ok && data.user) { location.replace(next); return; }
        setResult({ configured: data.configured !== false, next });
      }).catch(() => {
        if (live) {
          reportClientIssue("account", "session_unavailable");
          setResult({ unavailable: true, next });
        }
      });
    return () => { live = false; };
  }, []);
  if (!result) return <ProductionAvailabilityState mode="loading" product="Nish account portal" title={initialMode === "register" ? "Preparing account creation" : "Preparing secure sign-in"} description="Checking account access without exposing any account information." />;
  if (result.unavailable) return <main className="loginWrap account-portal-shell"><ProductionAvailabilityState mode="offline" product="Nish account portal" title="Account service is temporarily unavailable" description="Sign-in and account creation are paused until the account service can be verified. No account details are displayed." links={[{ href: "/home", label: "Return to home" }, { href: "/home/productions", label: "Browse public productions" }]} onRetry={() => location.reload()} /><ClientIssuePanel /></main>;
  return <Login configured={result.configured} initialMode={initialMode} next={result.next} productTitle="Nish Productions" authBase="/home/account" adSlot={<HilltopAd />} />;
}

function DashboardRoute({ initialUserId = null }) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let live = true;
    fetch("/api/me", { cache: "no-store" }).then(async response => ({ response, status: response.status, data: await response.json().catch(() => ({})) }))
      .then(({ response, status, data }) => {
        if (!live) return;
        if (status === 401) { reportClientIssue("cloud_phone", "account_required"); setState({ guest: true }); return; }
        if (!response.ok) { reportClientIssue("cloud_phone", "service_unavailable"); setState({ offline: true }); return; }
        if (!data.user) { reportClientIssue("cloud_phone", "account_required"); setState({ guest: true }); return; }
        if (data.user.role !== "admin") { setState({ denied: true }); return; }
        setState({ user: data.user, tokenReady: Boolean(data.tokenReady) });
      }).catch(() => { if (live) { reportClientIssue("cloud_phone", "service_unavailable"); setState({ offline: true }); } });
    return () => { live = false; };
  }, []);
  if (state.loading) return <ProductionAvailabilityState mode="loading" product="Cloud Phone" title="Checking administrator access" description="Private phone details remain hidden until the account service verifies access." />;
  if (state.denied) return <ProductionAccessDenied product="Cloud Phone" />;
  if (state.guest) return <ProductionAvailabilityState mode="guest" product="Cloud Phone" title="View Cloud Phone without signing in" description="Cloud Phone sessions are private and administrator-only. The public preview keeps account-specific phone lists and controls hidden." note="No phone records, identifiers, or credentials are loaded or changed in this preview." icon="☁" links={[{ href: "/home/account/login?next=%2Fcloudphone", label: "Administrator sign-in" }, { href: "/home/productions", label: "Browse public productions" }]} />;
  if (state.offline || state.error) return <ProductionAvailabilityState mode="offline" product="Cloud Phone" title="Cloud Phone is temporarily unavailable" description="The account-backed phone service could not be verified. Private phone sessions and controls are paused." icon="☁" links={[{ href: "/home/productions", label: "Browse public productions" }, { href: "/home/account/login?next=%2Fcloudphone", label: "Account sign-in" }]} onRetry={() => { clearClientIssue("cloud_phone", "service_unavailable"); clearClientIssue("cloud_phone", "account_required"); clearClientIssue("account", "session_unavailable"); location.reload(); }} />;
  return <Dashboard user={state.user} tokenReady={state.tokenReady} adSlot={<HilltopAd />} initialUserId={initialUserId} />;
}

function RouteContent() {
  const presence = useLivePresence();
  useEffect(() => configureMotionPreference(), []);
  const path = (window.location.pathname || "/").replace(/\/+$/, "") || "/";
  const lowerPath = path.toLowerCase();
  if (path === "/") return <RouteRedirect to="/home" text="Taking you to Nish Productions…" />;
  if (path === "/login") return <AccountPortalRedirect mode="login" defaultNext="/home" />;
  if (path === "/home") return <PublicHome presence={presence} />;
  if (path === LIVE_TELEMETRY_DASHBOARD_PATH) return <Suspense fallback={<Loading text="Loading live telemetry…" />}><LiveTelemetryDashboard presence={presence} /></Suspense>;
  if (lowerPath === PRODUCTIONS_MORE_BASE_PATH.toLowerCase()) {
    return <RouteRedirect to={`${PRODUCTIONS_MORE_HUB_PATH}${window.location.search}${window.location.hash}`} text="Opening More Productions…" />;
  }
  if (lowerPath === PRODUCTIONS_MORE_HUB_PATH.toLowerCase()) {
    return <BrowserToolErrorBoundary key={PRODUCTIONS_MORE_HUB_PATH} title="More Productions"><Suspense fallback={<Loading text="Loading More Productions…" />}><ProductionsExpansionCatalog /></Suspense></BrowserToolErrorBoundary>;
  }
  const productionsMoreTool = getProductionsMoreToolByPath(path);
  if (productionsMoreTool) return <BrowserToolErrorBoundary key={productionsMoreTool.path} title={productionsMoreTool.title}><Suspense fallback={<Loading text={`Loading ${productionsMoreTool.shortTitle}…`} />}><ProductionsExpansionTool pathname={productionsMoreTool.path} /></Suspense></BrowserToolErrorBoundary>;
  if (path === HOME_PRODUCTIONS_PATH) return <BrowserToolErrorBoundary key={HOME_PRODUCTIONS_PATH} title="All Productions"><Suspense fallback={<Loading text="Loading all Productions…" />}><ProductionsDirectoryPage /></Suspense></BrowserToolErrorBoundary>;
  const autoPingerRedirect = getAutoPingerCanonicalRedirect(path, window.location.search, window.location.hash);
  if (autoPingerRedirect) return <RouteRedirect to={autoPingerRedirect} text="Opening the canonical Auto Pinger dashboard…" />;
  if (lowerPath === AUTO_PINGER_PAGE_PATH) return <Suspense fallback={<Loading text="Loading Auto Pinger…" />}><AutoPingerPage /></Suspense>;
  if (path === "/nish1/file-share") return <BrowserToolErrorBoundary key={path} title="File Share"><Suspense fallback={<Loading text="Loading File Share…" />}><FileSharePage /></Suspense></BrowserToolErrorBoundary>;
  const ownerFileShareDownloadMatch = path.match(/^\/nish1\/file-share\/download\/owner\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i);
  if (ownerFileShareDownloadMatch) return <BrowserToolErrorBoundary key={path} title="Secure file download"><Suspense fallback={<Loading text="Preparing secure download…" />}><FileSharePage downloadType="owner" downloadId={ownerFileShareDownloadMatch[1]} /></Suspense></BrowserToolErrorBoundary>;
  const sharedFileDownloadMatch = path.match(/^\/nish1\/file-share\/download\/share\/([A-Za-z0-9_-]{24})$/);
  if (sharedFileDownloadMatch) return <BrowserToolErrorBoundary key={path} title="Secure file download"><Suspense fallback={<Loading text="Preparing secure download…" />}><FileSharePage downloadType="share" downloadId={sharedFileDownloadMatch[1]} /></Suspense></BrowserToolErrorBoundary>;
  const fileShareMatch = path.match(/^\/nish1\/file-share\/s\/([A-Za-z0-9_-]{24})$/);
  if (fileShareMatch) return <BrowserToolErrorBoundary key={path} title="Shared file"><Suspense fallback={<Loading text="Loading shared file…" />}><FileSharePage shareId={fileShareMatch[1]} /></Suspense></BrowserToolErrorBoundary>;
  if (path === "/nish1/text-share") return <BrowserToolErrorBoundary key={path} title="Text Share"><Suspense fallback={<Loading text="Loading Text Share…" />}><TextSharePage /></Suspense></BrowserToolErrorBoundary>;
  const sharedTextMatch = path.match(/^\/nish1\/text-share\/text\/([^/]+)$/);
  if (sharedTextMatch) return <BrowserToolErrorBoundary key={path} title="Shared text"><Suspense fallback={<Loading text="Loading shared text…" />}><TextSharePage shareId={sharedTextMatch[1]} /></Suspense></BrowserToolErrorBoundary>;
  const productionRoute = resolveProductionRoute(path);
  if (productionRoute) return <BrowserToolErrorBoundary key={path} title={productionRoute.tool?.shortTitle || productionRoute.suite.shortTitle}><Suspense fallback={<Loading text={`Loading ${productionRoute.suite.shortTitle}…`} />}><ProductionSuitePage suiteSlug={productionRoute.suite.slug} toolSlug={productionRoute.tool?.slug || ""} /></Suspense></BrowserToolErrorBoundary>;
  const browserToolRoute = getBrowserToolRouteByPath(path);
  if (browserToolRoute && browserToolRoute.family !== "nishdiscordtools") {
    const routeContent = browserToolRoute.source.type === "devtool"
      ? <Suspense fallback={<Loading text={`Loading ${browserToolRoute.title}…`} />}><NishDevToolsPage routeBase={`/${browserToolRoute.family}`} /></Suspense>
      : browserToolRoute.source.type === "production"
        ? <Suspense fallback={<Loading text={`Loading ${browserToolRoute.title}…`} />}><ProductionSuitePage suiteSlug={browserToolRoute.source.suiteSlug} toolSlug={browserToolRoute.source.toolSlug} /></Suspense>
        : browserToolRoute.source.type === "custom" && browserToolRoute.source.key === "luau-auditor"
          ? <Suspense fallback={<Loading text={`Loading ${browserToolRoute.title}…`} />}><LuauAuditorTool route={browserToolRoute} /></Suspense>
          : <main className="wrap"><div className="notFound"><h1>Tool route not configured</h1><p className="muted">This browser tool does not have a registered client-side workspace yet.</p><a href={PRODUCTIONS_MORE_HUB_PATH}>Browse tools</a></div></main>;
    return <BrowserToolErrorBoundary key={browserToolRoute.path} title={browserToolRoute.title}>{routeContent}</BrowserToolErrorBoundary>;
  }
  if (path === "/home/account" || path === "/home/account/login") return <AccountPortalRoute initialMode="login" />;
  if (path === "/home/account/signup" || path === "/home/account/register") return <AccountPortalRoute initialMode="register" />;
  if (path === "/discord-webhook-sender") return <RouteRedirect to={`/nishdiscordtools/webhook${window.location.search}`} text="Opening the canonical Discord Webhook Studio…" />;
  if (path === NISH_DISCORD_TOOLS_ROOT || path.startsWith(`${NISH_DISCORD_TOOLS_ROOT}/`)) {
    let discordSlug = "";
    try { discordSlug = decodeURIComponent(path.slice(NISH_DISCORD_TOOLS_ROOT.length).replace(/^\/+/, "")); } catch {}
    const resolvedSlug = resolveNishDiscordToolSlug(discordSlug);
    const discordTool = NISH_DISCORD_TOOL_BY_SLUG.get(resolvedSlug);
    if (discordSlug && !discordTool) return <RouteRedirect to={`${NISH_DISCORD_TOOLS_ROOT}${window.location.search}`} text="Opening Nish Discord Tools…" />;
    if (discordTool) {
      const canonicalPath = getNishDiscordToolPath(resolvedSlug);
      if (path !== canonicalPath) return <RouteRedirect to={`${canonicalPath}${window.location.search}`} text="Opening the canonical Discord tool…" />;
      if (resolvedSlug === "webhook-sender") return <BrowserToolErrorBoundary key={canonicalPath} title={discordTool.title}><Suspense fallback={<Loading text="Loading Discord Webhook Studio…" />}><DiscordWebhookStudio /></Suspense></BrowserToolErrorBoundary>;
      return <BrowserToolErrorBoundary key={canonicalPath} title={discordTool.title}><Suspense fallback={<Loading text="Loading Nish Discord Tools…" />}><NishDiscordToolsPage slug={resolvedSlug} /></Suspense></BrowserToolErrorBoundary>;
    }
    return <Suspense fallback={<Loading text="Loading Nish Discord Tools…" />}><NishDiscordToolsPage slug={resolvedSlug} /></Suspense>;
  }
  if (path === "/devtools/tool-documents" || path.startsWith("/devtools/tool-documents/")) {
    const canonicalDocsPath = path.replace(/^\/devtools(?=\/|$)/, "/nishdevtools");
    return <RouteRedirect to={`${canonicalDocsPath}${window.location.search}`} text="Opening DevTools guides…" />;
  }
  if (path === "/devtools") return <RouteRedirect to={`/nishdevtools${window.location.search}`} text="Opening the canonical DevTools directory…" />;
  if (path.startsWith("/devtools/")) return <Suspense fallback={<Loading text="Loading DevTools…" />}><NishDevToolsPage routeBase="/devtools" /></Suspense>;
  if (path === "/nishdevtools" || path.startsWith("/nishdevtools/")) {
    const documentRoute = parseNishToolDocumentRoute(path);
    return <Suspense fallback={<Loading text="Loading Nish DevTools…" />}>
      {documentRoute ? <NishDevToolsDocumentsPage route={documentRoute} /> : <NishDevToolsPage />}
    </Suspense>;
  }
  if (path === "/chat/login") return <AccountPortalRedirect mode="login" defaultNext="/chat" />;
  if (path === "/chat/signup") return <AccountPortalRedirect mode="signup" defaultNext="/chat" />;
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
  if (path === NISH_VERCEL_CONNECTOR_DOCUMENT_PATH) return <Suspense fallback={<Loading text="Loading Vercel connector documentation…" />}><VercelConnectorDocumentPage /></Suspense>;
  if (path === NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH) return <Suspense fallback={<Loading text="Loading Google Workspace connector documentation…" />}><GoogleWorkspaceConnectorDocumentPage /></Suspense>;
  if (path === "/nishaichat/api/web") return <AIDatabaseManagerPage />;
  if (path === "/nishaichat/pdf-studio") return <AIPDFStudioPage />;
  if (path === "/nishaichat") return <TempAIChatPage />;
  if (path === "/nishaichat/login") return <AccountPortalRedirect mode="login" defaultNext="/nishaichat" />;
  if (path === "/nishaichat/signup") return <AccountPortalRedirect mode="signup" defaultNext="/nishaichat" />;
  const chatProfile = path.match(/^\/chat\/users\/(\d+)$/);
  if (chatProfile) return <UsersChatPage initialUserId={chatProfile[1]} />;
  if (path === "/terms") return <LegalRoute />;
  if (path === "/privacy") return <LegalRoute privacy />;
  if (path === "/cloudphone") return <DashboardRoute />;
  const userChatMatch = path.match(/^\/user\/(\d+)\/chat$/);
  if (userChatMatch) return <DashboardRoute initialUserId={userChatMatch[1]} />;
  if (path === "/cloudphone/login") return <AccountPortalRedirect mode="login" defaultNext="/cloudphone" />;
  if (path === "/cloudphone/signup") return <AccountPortalRedirect mode="signup" defaultNext="/cloudphone" />;
  if (path.startsWith("/cloudphone/")) {
    let id = "";
    try { id = decodeURIComponent(path.slice("/cloudphone/".length)); } catch {}
    return id && !id.includes("/") ? <PhoneRoute key={id} phoneId={id} /> : <Problem text="Cloud phone not found." />;
  }
  return <main className="wrap"><div className="notFound"><div className="nfIcon">✦</div><h1>Page not found</h1><p className="muted">That link doesn’t lead to a Nish Productions development.</p><a className="btnLink" href="/home">Back to Nish Productions</a></div></main>;
}

function App() {
  return <><SiteAccessibilityFrame><RouteContent /></SiteAccessibilityFrame><GlobalToolNavigator /></>;
}

const rootElement = document.getElementById("root");
if (rootElement?.querySelector("[data-static-route-fallback]")) rootElement.replaceChildren();
createRoot(rootElement).render(<App />);
