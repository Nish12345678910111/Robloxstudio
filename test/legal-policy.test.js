import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const sharedLinks = read("../cloudflare-pages/src/shared/LegalPolicyLinks.jsx");
const legalPage = read("../cloudflare-pages/src/shared/LegalRoute.jsx");
const home = read("../cloudflare-pages/src/shared/PublicHome.jsx");
const productionsDirectory = read("../cloudflare-pages/src/shared/ProductionsDirectoryPage.jsx");
const dashboard = read("../cloudflare-pages/src/shared/Dashboard.jsx");
const aiDatabaseManager = read("../cloudflare-pages/src/shared/AIDatabaseManagerPage.jsx");
const aiChatPage = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
const aiChatTools = read("../cloudflare-pages/src/shared/TempAIChatTools.jsx");
const devtoolsWorkspaces = read("../cloudflare-pages/src/shared/NishDevToolsExpandedWorkspaces.jsx");
const devtoolsNetworkDisclosures = read("../cloudflare-pages/src/shared/nish-devtools-network-disclosures.js");
const browserToolDescriptions = read("../cloudflare-pages/src/shared/nish-ai-browser-tools.js");
const chatToolDescriptions = read("../cloudflare-pages/src/shared/tempaichat-tools.js");
const chatHistory = read("../cloudflare-pages/src/shared/tempaichat-history.js");
const devtoolsProcessor = read("../cloudflare-pages/src/shared/nish-devtools-user-developer.js");

test("one shared Terms and Privacy policy covers every Nish Productions product", () => {
  assert.match(sharedLinks, /href="\/terms">Terms of Service/);
  assert.match(sharedLinks, /href="\/privacy">Privacy Policy/);
  assert.match(legalPage, /Nish Productions/);
  assert.match(legalPage, /Cloud Phone, Nish Chat, Nish AI Chat, Nish Text Share, Nish DevTools, Nish Discord Tools, BloxForge, PDF Studio/);
  assert.match(legalPage, /Nish AI Chat and AI features/);
  assert.match(legalPage, /Browser tools and external services/);
  assert.match(legalPage, /Cloud Phone and community features/);
  assert.doesNotMatch(legalPage, /\b(?:database|PostgreSQL|HilltopAds|Wikimedia|Open-Meteo|Coinbase|mcsrvstat\.us|r\.jina\.ai|Groq|OpenRouter)\b/i);
});

test("the home page keeps its productions directory without a More Productions button", () => {
  assert.doesNotMatch(home, /BrowserToolsCatalog|browser-tools-catalog/);
  assert.match(home, /className="np-view-all-productions" href=\{cloudflareHref\("\/home\/productions", deployment\)\}/);
  assert.doesNotMatch(home, /np-more-productions-link|More Productions/);
  assert.match(productionsDirectory, /className="production-home-link production-more-link" href="\/home\/productions\/more\/all" aria-label="Explore More Productions">More Productions/);
  assert.match(home, /<footer className="np-site-footer">[\s\S]*<nav aria-label="Footer links">/);
  assert.match(home, /<a href=\{cloudflareHref\(LIVE_TELEMETRY_DASHBOARD_PATH, deployment\)\}>Live dashboard<\/a><a href="\/terms">Terms of Service<\/a><a href="\/privacy">Privacy Policy<\/a>/);
});

test("all production and tool workspaces link to both shared policies", () => {
  const pages = [
    "ProductionsDirectoryPage.jsx",
    "ProductionSuitePage.jsx",
    "ProductionToolWorkspace.jsx",
    "ProductionsExpansionTool.jsx",
    "NishDiscordToolsPage.jsx",
    "DiscordWebhookStudio.jsx",
    "LuauAuditorTool.jsx",
    "NishDevToolsPage.jsx",
    "NishDevToolsDocumentsPage.jsx",
    "FreeAIPage.jsx",
    "FreeAIDocumentsPage.jsx",
    "FreeAIModelsPage.jsx",
    "AIPDFStudioPage.jsx",
    "AIDatabaseManagerPage.jsx",
    "TempAIChatPage.jsx",
    "UsersChatPage.jsx",
    "Dashboard.jsx",
    "PhoneRoute.jsx",
    "AccountMenu.jsx",
    "ProductionAccessDenied.jsx",
  ];
  for (const page of pages) {
    assert.match(read(`../cloudflare-pages/src/shared/${page}`), /LegalPolicyLinks/, `${page} includes Terms and Privacy links`);
  }
});

test("Cloud Phone no longer displays internal database or configured-key status", () => {
  assert.doesNotMatch(dashboard, /fetch\("\/api\/keys"|health\.keys|health\.db|Database:/);
  assert.match(dashboard, /LegalPolicyLinks/);
});

test("AI and tool interfaces avoid publishing internal provider and storage details", () => {
  const managerUi = aiDatabaseManager.slice(aiDatabaseManager.indexOf("return <main"));
  assert.doesNotMatch(managerUi, /\b(?:PostgreSQL|BYTEA|Vercel|Cloudflare)\b|AI_DATABASE_URL_\d|AI_Database_\d|item\.label \|\| item\.id|preview\.details\?\.database/i);
  assert.match(managerUi, /fileVaultLabel/);
  assert.doesNotMatch(managerUi, /SHA-256|checksum|upload session|resumable for|sequential chunks|Download SHA-256/i);
  const errorCopyStart = aiChatPage.indexOf("const descriptions = {");
  const errorCopyEnd = aiChatPage.indexOf("const description = descriptions[reason];", errorCopyStart);
  assert.ok(errorCopyStart >= 0 && errorCopyEnd > errorCopyStart);
  const errorCopy = [...aiChatPage.slice(errorCopyStart, errorCopyEnd).matchAll(/:\s*"([^"]*)"/g)].map(match => match[1]).join(" ");
  assert.doesNotMatch(errorCopy, /provider|upstream/i);
  const safeSearchParser = aiChatPage.slice(aiChatPage.indexOf("function safeSearchResults"), aiChatPage.indexOf("async function readEvents"));
  assert.doesNotMatch(safeSearchParser, /result\.provider/);
  assert.match(aiChatPage, /<small>Private file ·/);
  assert.match(aiChatPage, /search_database_files: "Search file vault"/);
  assert.match(aiChatPage, /aria-label="Private files"/);
  assert.doesNotMatch(aiChatPage, /Private AI database files/);
  assert.doesNotMatch(aiChatTools, /Jina|r\.jina\.ai/i);
  assert.doesNotMatch(browserToolDescriptions, /Jina|r\.jina\.ai|Cloudflare DNS-over-HTTPS/i);
  const chatToolCatalog = chatToolDescriptions.slice(0, chatToolDescriptions.indexOf("async function readJinaMarkdown"));
  assert.doesNotMatch(chatToolCatalog, /Jina|r\.jina\.ai|provider fallback|external AI-provider/i);
  assert.doesNotMatch(chatHistory, /result\.provider/);
  assert.match(devtoolsWorkspaces, /getNishDevToolsExternalRequestDisclosure/);
  assert.match(devtoolsNetworkDisclosures, /Cloudflare DNS-over-HTTPS/);
  assert.match(devtoolsNetworkDisclosures, /rdap\.org/);
  assert.doesNotMatch(devtoolsProcessor, /report\.dnsLookup = \{ provider:/);
});
