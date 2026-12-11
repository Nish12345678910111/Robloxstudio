import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const home = read("../cloudflare-pages/src/shared/PublicHome.jsx");
const homeStyles = read("../cloudflare-pages/src/shared/globals.css");
const homeMetadata = read("../app/home/page.js");
const wranglerConfig = read("../wrangler.jsonc");
const readmeLead = read("../README.md").split("\n").slice(0, 3).join("\n");
const cloudflareRoutes = read("../cloudflare-pages/src/main.jsx");
const cloudflareRedirects = read("../cloudflare-pages/public/_redirects");
const rootPage = read("../app/page.js");
const rootCloudPhone = read("../app/cloudphone/CloudPhoneDashboard.jsx");
const rootLayout = read("../app/layout.js");
const login = read("../cloudflare-pages/src/shared/Login.jsx");
const dashboard = read("../cloudflare-pages/src/shared/Dashboard.jsx");
const phoneRoute = read("../cloudflare-pages/src/shared/PhoneRoute.jsx");
const cloudflareShell = read("../cloudflare-pages/index.html");
const cloudflareMiddleware = read("../functions/_middleware.js");
const cloudphoneLayout = read("../app/cloudphone/layout.js");
const vercelRobots = read("../app/robots.js");
const legalPage = read("../cloudflare-pages/src/shared/LegalRoute.jsx");
const vercelTerms = read("../app/terms/page.js");
const vercelPrivacy = read("../app/privacy/page.js");
const pageSources = [home, cloudflareRoutes, login, dashboard, phoneRoute, legalPage, vercelTerms, vercelPrivacy].join("\n");

test("Vercel public home sends apps to their canonical deployments while Cloudflare stays same-origin", () => {
  assert.match(home, /id="np-hero-title"/);
  assert.match(home, /Your projects\.<br \/><em>One click away\.<\/em>/);
  assert.match(home, /const VERCEL_CLOUD_PHONE = "https:\/\/nishcloudphone\.vercel\.app"/);
  assert.match(home, /const CLOUDFLARE_SITE = "https:\/\/nishproductions\.pages\.dev"/);
  assert.match(home, /function cloudflareHref\(path, deployment\)/);
  assert.match(home, /return deployment === "vercel" \? `\$\{CLOUDFLARE_SITE\}\$\{path\}` : path/);
  assert.match(home, /function getFeaturedProjects\(deployment\)/);
  assert.match(home, /export default function PublicHome\(\{ deployment = "cloudflare" \}\)/);
  assert.match(home, /className="np-header-cta" href=\{VERCEL_CLOUD_PHONE\}/);
  assert.match(home, /href="#deployments">Explore projects/);
  assert.match(home, /href: VERCEL_CLOUD_PHONE/);
  assert.match(home, /href: cloudflareHref\("\/chat\/", deployment\)/);
  assert.match(home, /href: cloudflareHref\("\/tempaichat\/", deployment\)/);
  assert.match(home, /action: "Open Cloud Phone"/);
  assert.match(home, /getFeaturedProjects\(deployment\)/);
  assert.match(homeMetadata, /<PublicHome deployment="vercel" \/>/);
  assert.match(cloudflareRoutes, /path === "\/home"\) return <PublicHome \/>/);
  assert.match(wranglerConfig, /"name": "nishproductions"/);
  assert.equal((home.match(/name: "Nish Cloud Phone"/g) || []).length, 1);
  assert.equal((home.match(/featured: true/g) || []).length, 1);
  assert.match(home, /id="deployments"/);
  assert.match(home, /DEPLOYMENT DIRECTORY/);
  assert.match(home, /<CloudPhonePreview \/>/);
  assert.match(home, /map\(\(project, index\) => <ProjectCard key=\{project\.name\} project=\{project\} index=\{index\} \/>\)/);
  assert.match(home, /href=\{cloudflareHref\("\/chat\/", deployment\)\}/);
  assert.match(home, /href=\{cloudflareHref\("\/tempaichat\/", deployment\)\}/);
  assert.match(home, /href=\{VERCEL_CLOUD_PHONE\}/);
  assert.doesNotMatch(homeStyles, /GitHub|github|Cloudflare|cloudflare|Vercel|vercel/i);
  assert.match(cloudflareShell, /Nish Cloud Phone — Android in your browser \| Nish Productions/);
  assert.match(homeMetadata, /Nish Cloud Phone — Android in your browser \| Nish Productions/);
  assert.match(homeMetadata, /description: "Launch and manage a private cloud Android session from your browser with Nish Cloud Phone\."/);
  assert.doesNotMatch(homeMetadata, /on Cloudflare Pages|GitHub|pages\.dev/i);
  assert.doesNotMatch(cloudflareShell, /GitHub|Cloudflare|Vercel|pages\.dev/i);
  assert.match(readmeLead, /project directory lives at `\/home`/);
  assert.match(readmeLead, /Cloud Phone opens from the Vercel site root/);
  assert.doesNotMatch(legalPage, /GitHub|Cloudflare|Vercel|pages\.dev/i);
});

test("Temporary AI Chat is discoverable, private, and uses its own shared-account sign-in route", () => {
  const aiPage = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const aiHistory = read("../cloudflare-pages/src/shared/tempaichat-history.js");
  const aiStyles = read("../cloudflare-pages/src/shared/tempaichat.css");
  const aiLogin = read("../app/tempaichat/login/page.js");
  const aiSignup = read("../app/tempaichat/signup/page.js");
  assert.match(home, /name: "Temporary AI Chat"/);
  assert.ok(home.includes('href: cloudflareHref("/tempaichat/", deployment)'));
  assert.ok(cloudflareRoutes.includes('if (path === "/tempaichat") return <TempAIChatPage />;'));
  assert.ok(cloudflareRoutes.includes('if (path === "/tempaichat/login") return <LoginRoute productTitle="Temporary AI Chat" defaultNext="/tempaichat" />;'));
  assert.match(aiPage, /fetch\("\/api\/ai-chat"/);
  assert.match(aiPage, /Only while this page is open/);
  assert.match(aiPage, /Showing tool usage and brief status only; private reasoning stays private/);
  assert.match(aiPage, /busy && activity && <div className="temp-ai-thinking-box"/);
  assert.match(aiPage, /event\.type === "tool"/);
  assert.match(aiPage, /if \(streamError\) throw new Error\(streamError\)/);
  assert.match(aiPage, /if \(!completed\) throw new Error\("The response ended before it was complete/);
  assert.match(aiPage, /setRetryRequest\(\{ history, assistantMessage, failureText \}\)/);
  assert.match(aiPage, /onClick=\{retryLastRequest\}/);
  assert.match(aiPage, /Current date &amp; time by timezone/);
  assert.match(aiPage, /aria-label="Tools used for this response"/);
  assert.match(aiPage, /setActivity\(""\);\s*updateMessage\(assistantMessage\.id/);
  assert.match(aiPage, /import \{ buildConversationHistory \} from ".\/tempaichat-history\.js"/);
  assert.match(aiHistory, /if \(message\.superseded\) continue/);
  assert.match(aiPage, /async function regenerateMessage/);
  assert.match(aiPage, /superseded: true/);
  assert.match(aiPage, /aria-label=\"Regenerate response\"/);
  assert.match(aiPage, /aria-label=\{speakingMessageId === message\.id \? \"Stop read aloud\" : \"Read aloud\"\}/);
  assert.match(aiPage, /create_pdf_file: \"PDF document\"/);
  assert.match(aiPage, /sandbox=\"\" srcDoc=\{isolatedHtmlPreview/);
  assert.match(aiPage, /application\/pdf.*iframe/s);
  assert.match(aiPage, /Temporary AI Chat/);
  assert.match(aiStyles, /\.temp-ai-thinking-box/);
  assert.match(aiStyles, /\.temp-ai-preview-dialog/);
  assert.match(aiStyles, /\.temp-ai-icon-button/);
  for (const page of [aiLogin, aiSignup]) {
    assert.match(page, /parseSession/);
    assert.match(page, /findUserById/);
    assert.match(page, /productTitle="Temporary AI Chat"/);
  }
  assert.ok(vercelRobots.includes('"/tempaichat"'));
});

test("home page uses layered motion without burdening mobile or reduced-motion users", () => {
  assert.match(home, /<CloudPhonePreview \/>/);
  assert.match(home, /className="np-deploy-preview" aria-hidden="true"/);
  assert.match(homeStyles, /\.np-deploy-window \{[^}]*animation: np-panel-float 6\.8s ease-in-out infinite/);
  assert.match(homeStyles, /animation: np-ring-orbit 30s linear infinite, np-ring-glow 4\.2s/);
  assert.match(homeStyles, /animation: np-ring-orbit-reverse 38s linear infinite, np-ring-glow/);
  assert.match(homeStyles, /\.np-home::before,\.np-home::after \{/);
  assert.match(homeStyles, /animation: np-grid-breathe 18s ease-in-out infinite alternate, np-grid-slide 30s linear infinite/);
  assert.match(homeStyles, /\.np-header-cta::before[^}]*animation: np-button-sweep/);
  assert.match(homeStyles, /animation: np-gradient-flow 5\.2s ease-in-out infinite/);
  assert.match(homeStyles, /\.np-deploy-window::after[^}]*animation: np-window-scan/);
  assert.match(homeStyles, /\.np-deploy-row[^}]*animation: np-rise-in \.55s both, np-row-shimmer/);
  assert.match(homeStyles, /\.np-project-card\.is-featured[^}]*animation: np-rise-in \.55s backwards, np-card-glow/);
  assert.match(homeStyles, /\.np-hero-copy > \.np-eyebrow \{ animation: np-rise-in/);
  assert.match(homeStyles, /\.np-proof-strip > div:nth-child\(3\) \{ animation-delay: \.52s; \}/);
  assert.match(homeStyles, /\.np-deploy-float-one[^}]*animation: np-float-soft/);
  assert.match(homeStyles, /\.np-deploy-spark-one[^}]*animation: np-sparkle/);
  assert.match(homeStyles, /\.np-scroll-cue span[^}]*animation: np-scroll-bob/);
  assert.match(homeStyles, /\.np-nav-drawer\.is-open \.np-drawer-nav a \{ animation: np-drawer-item/);
  assert.match(homeStyles, /\.np-project-card:hover::before/);
  assert.match(homeStyles, /\.np-header-nav a:hover::after/);
  assert.match(homeStyles, /@media \(max-width: 620px\)/);
  assert.match(homeStyles, /\.np-project-grid \{ display: grid; grid-template-columns: minmax\(0, 560px\); justify-content: center;/);
  assert.match(homeStyles, /\.np-project-grid \{ grid-template-columns: 1fr; gap: 11px;/);
  assert.match(homeStyles, /\.np-home-grid,\.np-deploy-halo,\.np-deploy-preview::before,\.np-deploy-preview::after,\.np-deploy-window,\.np-deploy-float,\.np-deploy-spark/);
  assert.match(homeStyles, /\.np-home-grid \{ opacity: \.2; animation: np-grid-breathe-mobile 26s/);
  assert.match(homeStyles, /\.np-deploy-window \{ transform: none; animation: np-panel-float-flat 9s/);
  assert.match(homeStyles, /\.np-button-primary \{ animation-duration: 5\.2s; \}/);
  assert.match(homeStyles, /animation: none;/);
  assert.match(homeStyles, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(homeStyles, /\.np-home,\.np-home::before,\.np-home::after/);
  assert.match(homeStyles, /\.np-home \*, \.np-home \*::before, \.np-home \*::after/);
  assert.match(homeStyles, /animation: none !important;/);
  assert.match(homeStyles, /transition: none !important;/);
  assert.doesNotMatch(homeStyles, /will-change\s*:/);
});

test("site menu opens and closes accessibly with policy links", () => {
  assert.match(home, /aria-expanded=\{menuOpen\}/);
  assert.match(home, /aria-controls="np-site-menu"/);
  assert.match(home, /aria-modal="true"/);
  assert.match(home, /event\.key === "Escape"/);
  assert.match(home, /event\.shiftKey && index <= 0/);
  assert.match(home, /href="\/terms"/);
  assert.match(home, /href="\/privacy"/);
});

test("Terms of Service and Privacy Policy route on Cloudflare and Vercel", () => {
  assert.match(cloudflareRoutes, /path === "\/terms"\) return <LegalRoute \/>/);
  assert.match(cloudflareRoutes, /path === "\/privacy"\) return <LegalRoute privacy \/>/);
  assert.match(legalPage, /privacy \? "Privacy Policy" : "Terms of Service"/);
  assert.match(vercelTerms, /<LegalRoute \/>/);
  assert.match(vercelPrivacy, /<LegalRoute privacy \/>/);
  assert.doesNotMatch(pageSources, /https?:\/\/github\.com\/|href=["'][^"']*(?:\/repos\/|repository)/i);
});

test("Vercel root opens Cloud Phone while the public directory stays at /home", () => {
  assert.match(cloudflareRedirects, /^\/ \/home 301$/m);
  assert.match(cloudflareRoutes, /path === "\/"\) return <RouteRedirect to="\/home"/);
  assert.match(rootPage, /<CloudPhoneDashboard returnTo="\/" \/>/);
  assert.match(rootPage, /robots: \{ index: false, follow: false \}/);
  assert.match(rootCloudPhone, /redirect\(`\/cloudphone\/login\?next=\$\{encodeURIComponent\(returnTo\)\}`\)/);
});

test("Cloud Phone dashboard, authentication, and phone IDs use the /cloudphone area", () => {
  assert.match(cloudflareRoutes, /path === "\/cloudphone"\) return <DashboardRoute/);
  assert.match(cloudflareRoutes, /path === "\/cloudphone\/login"\) return <LoginRoute/);
  assert.match(cloudflareRoutes, /path === "\/cloudphone\/signup"\) return <LoginRoute initialMode="register"/);
  assert.match(cloudflareRoutes, /path\.startsWith\("\/cloudphone\/"\)/);
  assert.match(login, /productTitle === "Temporary AI Chat" \? "\/tempaichat"/);
  assert.match(login, /productTitle === "Nish Chat" \? "\/chat"/);
  assert.match(login, /href=\{`\$\{authBase\}\/signup\$\{nextQuery\}`\}/);
  assert.match(login, /href=\{`\$\{authBase\}\/login\$\{nextQuery\}`\}/);
  assert.match(dashboard, /location\.replace\("\/cloudphone\/login"\)/);
  assert.match(dashboard, /location\.href = "\/cloudphone\/login"/);
  assert.match(phoneRoute, /location\.replace\("\/cloudphone\/login\?next=/);
  assert.match(phoneRoute, /href="\/cloudphone">← My cloud phones/);
});

test("public home is indexable while Cloud Phone pages stay out of search results", () => {
  assert.match(cloudflareShell, /<meta name="robots" content="index, follow"/);
  assert.match(cloudflareMiddleware, /pathname === "\/home"[\s\S]*headers\.delete\("X-Robots-Tag"\)/);
  assert.match(cloudflareMiddleware, /headers\.set\("X-Robots-Tag", "noindex, nofollow, noarchive"\)/);
  assert.match(rootLayout, /robots: \{ index: true, follow: true \}/);
  assert.match(cloudphoneLayout, /index: false, follow: false/);
  assert.match(vercelRobots, /disallow: \["\/api", "\/cloudphone"/);
});
