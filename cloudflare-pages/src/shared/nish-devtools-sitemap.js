import { NISH_DEVTOOLS } from "./nish-devtools-catalog.js";
import { NISH_DEVTOOL_DOCUMENTS } from "./nish-devtools-documents.js";
import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import { getBrowserToolRouteBySource, BROWSER_TOOL_ROUTES } from "./browser-tools-catalog.js";
import { getNishDiscordToolPath, NISH_DISCORD_TOOLS, NISH_DISCORD_TOOLS_ROOT } from "./nish-discord-tools-seo.js";
import { FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH } from "./free-ai-models.js";
import { FREE_AI_PAGE_PATH } from "./free-ai-seo.js";
import { NISH_AI_CHAT_PATH, NISH_AI_PDF_STUDIO_PATH, NISH_VERCEL_CONNECTOR_DOCUMENT_PATH, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH } from "./nish-ai-seo.js";
import { AUTO_PINGER_PAGE_PATH } from "./autopinger-routes.js";
import { TEXT_SHARE_PAGE_PATH } from "./text-share-seo.js";
import { FILE_SHARE_PAGE_PATH } from "./file-share-seo.js";
import { HOME_PRODUCTIONS_PATH, PRODUCTION_ROUTE_PATHS } from "./productionsRegistry.ts";
import { LIVE_TELEMETRY_DASHBOARD_PATH } from "./liveTelemetryRoutes.js";
import { PRODUCTIONS_MORE_HUB_PATH, PRODUCTIONS_MORE_ROUTE_PATHS } from "./productionsExpansionCatalog.js";

const STATIC_PAGES = Object.freeze([
  ["/home", "1.0"],
  [HOME_PRODUCTIONS_PATH, "0.95"],
  [LIVE_TELEMETRY_DASHBOARD_PATH, "0.7"],
  [PRODUCTIONS_MORE_HUB_PATH, "0.9"],
  ["/nishdevtools", "0.95"],
  ["/nishdevtools/tool-documents", "0.8"],
  [NISH_DISCORD_TOOLS_ROOT, "0.8"],
  [NISH_AI_CHAT_PATH, "0.85"],
  [NISH_VERCEL_CONNECTOR_DOCUMENT_PATH, "0.75"],
  [NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH, "0.75"],
  [NISH_AI_PDF_STUDIO_PATH, "0.8"],
  [FREE_AI_PAGE_PATH, "0.85"],
  [FREE_AI_DOCUMENTS_PATH, "0.75"],
  [FREE_AI_MODEL_DOCUMENT_PATH, "0.7"],
  [AUTO_PINGER_PAGE_PATH, "0.75"],
  [TEXT_SHARE_PAGE_PATH, "0.8"],
  [FILE_SHARE_PAGE_PATH, "0.8"],
  ["/terms", "0.3"],
  ["/privacy", "0.3"],
]);

const escapeXml = value => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&apos;");

function safeBuildDate(value) {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  if (!Number.isFinite(date.getTime())) throw new Error("The sitemap last-modified date must be valid.");
  return date.toISOString().slice(0, 10);
}

function normalizeOrigin(value) {
  const base = new URL(value);
  if (base.protocol !== "https:" || base.username || base.password || base.port || base.pathname !== "/" || base.search || base.hash) {
    throw new Error("The sitemap origin must be a public HTTPS origin without credentials, a custom port, or a path.");
  }
  return base.origin;
}

function routeUrl(origin, path) {
  const normalizedPath = String(path || "");
  if (!normalizedPath.startsWith("/") || normalizedPath.startsWith("//") || /[?#\s]/.test(normalizedPath)) {
    throw new Error(`Invalid canonical sitemap route: ${normalizedPath}`);
  }
  return `${origin}${normalizedPath}`;
}

function requireSlug(item, label) {
  const slug = String(item?.slug || "").trim();
  if (!slug || slug.includes("/") || slug.includes("\\")) throw new Error(`${label} entries need a valid slug.`);
  return encodeURIComponent(slug);
}

/**
 * Build exactly one canonical URL per public page. Aliases such as /devtools,
 * trailing-slash redirects, sign-in pages, the protected /cloudphone and /chat
 * apps, dynamic account/profile routes, API routes, and the root redirect are
 * intentionally excluded. Public guide pages, suite routes, and individual tools
 * are included from their registries so the sitemap stays synchronized.
 */
export function getNishSitemapEntries({
  tools = NISH_DEVTOOLS,
  documents = NISH_DEVTOOL_DOCUMENTS,
  discordTools = NISH_DISCORD_TOOLS,
  productionPaths = PRODUCTION_ROUTE_PATHS,
  origin = NISH_DEVTOOLS_SITE_ORIGIN,
} = {}) {
  const canonicalOrigin = normalizeOrigin(origin);
  const entries = STATIC_PAGES.map(([path, priority]) => ({ url: routeUrl(canonicalOrigin, path), priority }));

  for (const tool of tools) {
    const slug = requireSlug(tool, "Nish DevTools tool");
    const expansionRoute = getBrowserToolRouteBySource("devtool", { slug: tool.slug });
    entries.push({ url: routeUrl(canonicalOrigin, expansionRoute?.path || `/nishdevtools/${slug}`), priority: expansionRoute ? "0.8" : "0.7" });
  }
  for (const tool of discordTools) {
    const route = getNishDiscordToolPath(tool?.slug);
    if (!route) throw new Error(`Unknown Discord tool slug: ${String(tool?.slug || "")}`);
    const expansionRoute = getBrowserToolRouteBySource("discord", { slug: tool?.slug });
    entries.push({ url: routeUrl(canonicalOrigin, route), priority: expansionRoute ? "0.8" : "0.75" });
  }
  for (const document of documents) {
    const slug = requireSlug(document, "Nish DevTools document");
    entries.push({ url: routeUrl(canonicalOrigin, `/nishdevtools/tool-documents/${slug}`), priority: "0.6" });
  }
  for (const path of productionPaths) {
    const segments = path.split("/").filter(Boolean);
    const expansionRoute = segments.length === 2
      ? getBrowserToolRouteBySource("production", { suiteSlug: segments[0], toolSlug: segments[1] })
      : null;
    entries.push({ url: routeUrl(canonicalOrigin, expansionRoute?.path || path), priority: expansionRoute ? "0.8" : segments.length === 1 ? "0.85" : "0.7" });
  }
  for (const item of BROWSER_TOOL_ROUTES) {
    if (item.source.type === "custom") entries.push({ url: routeUrl(canonicalOrigin, item.path), priority: "0.8" });
  }
  for (const path of PRODUCTIONS_MORE_ROUTE_PATHS) entries.push({ url: routeUrl(canonicalOrigin, path), priority: "0.8" });

  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.url)) throw new Error(`Duplicate sitemap URL: ${entry.url}`);
    seen.add(entry.url);
  }
  return entries;
}

export function renderNishSitemapXml({
  tools = NISH_DEVTOOLS,
  documents = NISH_DEVTOOL_DOCUMENTS,
  origin = NISH_DEVTOOLS_SITE_ORIGIN,
  discordTools = NISH_DISCORD_TOOLS,
  productionPaths = PRODUCTION_ROUTE_PATHS,
  lastmod = new Date(),
} = {}) {
  const modified = safeBuildDate(lastmod);
  const entries = getNishSitemapEntries({ tools, documents, origin, discordTools, productionPaths });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.map(({ url, priority }) => `  <url>\n    <loc>${escapeXml(url)}</loc>\n    <lastmod>${modified}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${priority}</priority>\n  </url>`).join("\n")}\n</urlset>\n`;
}
