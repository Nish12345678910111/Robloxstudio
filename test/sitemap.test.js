import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NISH_DEVTOOLS } from "../cloudflare-pages/src/shared/nish-devtools-catalog.js";
import { NISH_ONLINE_GAMES } from "../cloudflare-pages/src/shared/nish-online-games-catalog.js";
import { NISH_DEVTOOL_DOCUMENTS } from "../cloudflare-pages/src/shared/nish-devtools-documents.js";
import { NISH_DEVTOOLS_SITE_ORIGIN } from "../cloudflare-pages/src/shared/nish-devtools-seo.js";
import { FREE_AI_API_PATH, FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH } from "../cloudflare-pages/src/shared/free-ai-models.js";
import { FREE_AI_PAGE_PATH } from "../cloudflare-pages/src/shared/free-ai-seo.js";
import { AUTO_PINGER_PAGE_PATH } from "../cloudflare-pages/src/shared/autopinger-routes.js";
import { FILE_SHARE_PAGE_PATH } from "../cloudflare-pages/src/shared/file-share-seo.js";
import { NISH_AI_CHAT_META, NISH_AI_CHAT_PATH, NISH_AI_PDF_STUDIO_META, NISH_AI_PDF_STUDIO_PATH, NISH_VERCEL_CONNECTOR_DOCUMENT_META, NISH_VERCEL_CONNECTOR_DOCUMENT_PATH, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH } from "../cloudflare-pages/src/shared/nish-ai-seo.js";
import { getNishDiscordToolPath, NISH_DISCORD_TOOLS, NISH_DISCORD_TOOLS_ROOT } from "../cloudflare-pages/src/shared/nish-discord-tools-seo.js";
import { DIRECTORY_ITEMS } from "../cloudflare-pages/src/shared/productionsDirectoryData.js";
import { HOME_PRODUCTIONS_PATH, PRODUCTION_ROUTE_PATHS, PRODUCTION_SUITES } from "../cloudflare-pages/src/shared/productionsRegistry.ts";
import { LIVE_TELEMETRY_DASHBOARD_PATH } from "../cloudflare-pages/src/shared/liveTelemetryRoutes.js";
import { BROWSER_TOOL_ROUTES, getBrowserToolRouteBySource } from "../cloudflare-pages/src/shared/browser-tools-catalog.js";
import { PRODUCTIONS_MORE_HUB_PATH, PRODUCTIONS_MORE_ROUTE_PATHS } from "../cloudflare-pages/src/shared/productionsExpansionCatalog.js";
import { renderNishSitemapXml } from "../cloudflare-pages/src/shared/nish-devtools-sitemap.js";

const readSitemap = () => readFileSync(new URL("../cloudflare-pages/public/sitemap.xml", import.meta.url), "utf8");
const locations = xml => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);

function currentSitemapDate(xml) {
  const date = xml.match(/<lastmod>(\d{4}-\d\d-\d\d)<\/lastmod>/)?.[1];
  assert.ok(date, "every sitemap item has an ISO calendar-date lastmod");
  return date;
}

test("Cloudflare sitemap lists canonical public routes exactly once", () => {
  const xml = readSitemap();
  const urls = locations(xml);
  const sitemapPaths = urls.map(url => new URL(url).pathname);
  const publicPaths = ["/home", HOME_PRODUCTIONS_PATH, LIVE_TELEMETRY_DASHBOARD_PATH, PRODUCTIONS_MORE_HUB_PATH, "/nishdevtools", "/nishdevtools/tool-documents", NISH_DISCORD_TOOLS_ROOT, NISH_AI_CHAT_PATH, NISH_VERCEL_CONNECTOR_DOCUMENT_PATH, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH, NISH_AI_PDF_STUDIO_PATH, FREE_AI_PAGE_PATH, FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH, AUTO_PINGER_PAGE_PATH, "/nish1/text-share/", FILE_SHARE_PAGE_PATH, "/terms", "/privacy"];
  const freeAIPage = readFileSync(new URL("../cloudflare-pages/src/shared/FreeAIPage.jsx", import.meta.url), "utf8");
  const documentsHub = readFileSync(new URL("../cloudflare-pages/src/shared/FreeAIDocumentsPage.jsx", import.meta.url), "utf8");
  const modelDocument = readFileSync(new URL("../cloudflare-pages/src/shared/FreeAIModelsPage.jsx", import.meta.url), "utf8");
  const robots = readFileSync(new URL("../cloudflare-pages/public/robots.txt", import.meta.url), "utf8");
  const toolUrls = NISH_DEVTOOLS.map(tool => `${NISH_DEVTOOLS_SITE_ORIGIN}${getBrowserToolRouteBySource("devtool", { slug: tool.slug })?.path || `/nishdevtools/${encodeURIComponent(tool.slug)}`}`);
  const discordToolUrls = NISH_DISCORD_TOOLS.map(tool => `${NISH_DEVTOOLS_SITE_ORIGIN}${getNishDiscordToolPath(tool.slug)}`);
  const documentUrls = NISH_DEVTOOL_DOCUMENTS.map(document => `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdevtools/tool-documents/${encodeURIComponent(document.slug)}`);
  const productionUrls = PRODUCTION_ROUTE_PATHS.map(route => {
    const [suiteSlug, toolSlug] = route.split("/").filter(Boolean);
    return `${NISH_DEVTOOLS_SITE_ORIGIN}${getBrowserToolRouteBySource("production", { suiteSlug, toolSlug })?.path || route}`;
  });
  const customToolUrls = BROWSER_TOOL_ROUTES.filter(route => route.source.type === "custom").map(route => `${NISH_DEVTOOLS_SITE_ORIGIN}${route.path}`);
  const expansionToolUrls = PRODUCTIONS_MORE_ROUTE_PATHS.map(route => `${NISH_DEVTOOLS_SITE_ORIGIN}${route}`);

  assert.equal(NISH_DEVTOOLS.length, 800);
  assert.equal(NISH_DEVTOOL_DOCUMENTS.length, 800);
  assert.equal(PRODUCTION_SUITES.length, 33);
  assert.equal(PRODUCTION_ROUTE_PATHS.length, 188);
  assert.equal(urls.length, publicPaths.length + toolUrls.length + discordToolUrls.length + documentUrls.length + productionUrls.length + customToolUrls.length + expansionToolUrls.length);
  assert.equal(urls.length, 1_859);
  for (const protectedAppPath of ["/cloudphone", "/chat", "/cloudphone/login", "/chat/login"]) {
    assert.ok(!sitemapPaths.includes(protectedAppPath), `${protectedAppPath} stays outside the public sitemap`);
  }
  assert.equal(sitemapPaths.some(path => path.startsWith("/cloudphone/") || path.startsWith("/chat/")), false, "protected app instances and chat profiles are not submitted for indexing");
  assert.equal(DIRECTORY_ITEMS.length, 42);
  for (const item of DIRECTORY_ITEMS) {
    const directoryUrl = `${NISH_DEVTOOLS_SITE_ORIGIN}${item.href}`;
    if (item.locked) assert.ok(!urls.includes(directoryUrl), `${item.name} stays listed but its administrator-only page is not indexed`);
    else assert.ok(urls.includes(directoryUrl), `${item.name} is included in the canonical sitemap`);
  }
  for (const game of NISH_ONLINE_GAMES) {
    const gameUrl = `${NISH_DEVTOOLS_SITE_ORIGIN}/nish1/nishonlinegames/${game.id}`;
    assert.ok(urls.includes(gameUrl), `${game.title} has a canonical sitemap URL`);
  }
  assert.equal(NISH_AI_CHAT_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_AI_CHAT_PATH}`);
  assert.equal(NISH_AI_PDF_STUDIO_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_AI_PDF_STUDIO_PATH}`);
  assert.equal(NISH_VERCEL_CONNECTOR_DOCUMENT_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_VERCEL_CONNECTOR_DOCUMENT_PATH}`);
  assert.equal(NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH}`);
  assert.ok(urls.includes(NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META.canonical));
  assert.ok(freeAIPage.includes('id="api"'), "the Free AI API guide is embedded in the canonical page listed in the sitemap");
  assert.ok(freeAIPage.includes("A simple streaming API"));
  assert.ok(freeAIPage.includes("random:free"));
  assert.ok(documentsHub.includes("FREE_AI_DOCUMENTS"));
  assert.ok(modelDocument.includes("FREE_AI_MODEL_CATALOG"));
  assert.doesNotMatch(`${freeAIPage}${documentsHub}${modelDocument}`, /Groq|OpenRouter|Cloudflare|BazaarLink|AI Horde|Kilo|Gemini|Providers &amp; capabilities/);
  assert.doesNotMatch(freeAIPage, /providerStatus|providerOrder|CONFIGURATION SNAPSHOT/);
  assert.ok(robots.includes("Allow: /\n"));
  assert.ok(robots.includes(`Sitemap: ${NISH_DEVTOOLS_SITE_ORIGIN}/sitemap.xml`), "robots.txt advertises the canonical sitemap for webmaster submissions");
  assert.ok(robots.includes(`Disallow: ${FREE_AI_API_PATH}`));
  assert.doesNotMatch(robots, /Disallow: \/nishaichat\s*$/m, "the public Nish AI Chat path is not blocked wholesale");
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_PAGE_PATH}`));
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_DOCUMENTS_PATH}`));
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_MODEL_DOCUMENT_PATH}`));
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${HOME_PRODUCTIONS_PATH}`));
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${PRODUCTIONS_MORE_HUB_PATH}`));
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}/bloxforge/luau-formatter`));
  assert.ok(urls.every(url => url.startsWith(`${NISH_DEVTOOLS_SITE_ORIGIN}/`)));
  assert.equal(urls.some(url => url.includes("nishcloudphone.vercel.app")), false, "only canonical public page URLs go in the Pages sitemap");
  assert.equal(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}/`), false, "the root is a redirect, not a canonical sitemap page");
  assert.equal(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}/devtools`), false, "legacy DevTools aliases are excluded");
  assert.equal(new Set(urls).size, urls.length);
  assert.deepEqual(urls.slice(0, publicPaths.length), publicPaths.map(path => `${NISH_DEVTOOLS_SITE_ORIGIN}${path}`));
  let cursor = publicPaths.length;
  assert.deepEqual(urls.slice(cursor, cursor += toolUrls.length), toolUrls);
  assert.deepEqual(urls.slice(cursor, cursor += discordToolUrls.length), discordToolUrls);
  assert.deepEqual(urls.slice(cursor, cursor += documentUrls.length), documentUrls);
  assert.deepEqual(urls.slice(cursor, cursor += productionUrls.length), productionUrls);
  assert.deepEqual(urls.slice(cursor, cursor += customToolUrls.length), customToolUrls);
  assert.deepEqual(urls.slice(cursor), expansionToolUrls);
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${PRODUCTIONS_MORE_HUB_PATH}`), "the restored More Productions hub is indexed canonically");
  for (const path of PRODUCTIONS_MORE_ROUTE_PATHS) {
    const entry = xml.split("<url>").find(block => block.includes(`<loc>${NISH_DEVTOOLS_SITE_ORIGIN}${path}</loc>`));
    assert.ok(entry, `${path} is in the sitemap`);
    assert.match(entry, /<changefreq>weekly<\/changefreq>/);
    assert.match(entry, /<priority>0\.8<\/priority>/);
    assert.match(entry, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  }
  assert.ok(BROWSER_TOOL_ROUTES.every(route => urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${route.path}`)));
  assert.equal(xml, renderNishSitemapXml({ lastmod: currentSitemapDate(xml) }));
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'));
  assert.equal([...xml.matchAll(/<changefreq>weekly<\/changefreq>/g)].length, urls.length);
  assert.equal([...xml.matchAll(/<priority>0(?:\.\d+)?<\/priority>|<priority>1(?:\.0+)?<\/priority>/g)].length, urls.length);
  assert.equal([...xml.matchAll(/<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/g)].length, urls.length);
});

test("sitemap renderer supports a scoped catalogue and rejects duplicate canonical URLs", () => {
  const selectedTools = NISH_DEVTOOLS.slice(0, 3);
  const selectedDocuments = NISH_DEVTOOL_DOCUMENTS.slice(0, 2);
  const xml = renderNishSitemapXml({ tools: selectedTools, documents: selectedDocuments, origin: "https://example.test", lastmod: "2026-12-12" });
  const urls = locations(xml);
  const browserCustomCount = BROWSER_TOOL_ROUTES.filter(route => route.source.type === "custom").length;
  assert.equal(urls.length, 19 + selectedTools.length + NISH_DISCORD_TOOLS.length + selectedDocuments.length + PRODUCTION_ROUTE_PATHS.length + browserCustomCount + PRODUCTIONS_MORE_ROUTE_PATHS.length);
  assert.ok(urls.includes(`https://example.test${NISH_DISCORD_TOOLS_ROOT}`));
  assert.ok(urls.includes("https://example.test/home/productions"));
  assert.ok(urls.includes(`https://example.test${PRODUCTIONS_MORE_HUB_PATH}`));
  for (const tool of selectedTools) {
    const canonicalRoute = getBrowserToolRouteBySource("devtool", { slug: tool.slug })?.path || `/nishdevtools/${encodeURIComponent(tool.slug)}`;
    assert.ok(urls.includes(`https://example.test${canonicalRoute}`));
  }
  for (const document of selectedDocuments) assert.ok(urls.includes(`https://example.test/nishdevtools/tool-documents/${document.slug}`));
  for (const tool of NISH_DISCORD_TOOLS) assert.ok(urls.includes(`https://example.test${getNishDiscordToolPath(tool.slug)}`));
  for (const route of PRODUCTION_ROUTE_PATHS) {
    const [suiteSlug, toolSlug] = route.split("/").filter(Boolean);
    const canonicalRoute = getBrowserToolRouteBySource("production", { suiteSlug, toolSlug })?.path || route;
    assert.ok(urls.includes(`https://example.test${canonicalRoute}`));
  }
  for (const route of BROWSER_TOOL_ROUTES.filter(item => item.source.type === "custom")) assert.ok(urls.includes(`https://example.test${route.path}`));
  assert.ok(urls.includes(`https://example.test${PRODUCTIONS_MORE_HUB_PATH}`), "scoped sitemaps keep the canonical More Productions hub");
  for (const route of PRODUCTIONS_MORE_ROUTE_PATHS) assert.ok(urls.includes(`https://example.test${route}`));
  assert.ok(xml.includes("<lastmod>2026-12-12</lastmod>"));
  assert.throws(() => renderNishSitemapXml({ tools: [{ slug: "duplicate" }, { slug: "duplicate" }], documents: [], discordTools: [], productionPaths: [], origin: "https://example.test" }), /Duplicate sitemap URL/);
  assert.throws(() => renderNishSitemapXml({ origin: "http://example.test" }), /public HTTPS origin/);
});
