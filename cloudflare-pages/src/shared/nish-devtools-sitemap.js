import { NISH_DEVTOOLS } from "./nish-devtools-catalog.js";
import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import { getNishDiscordToolPath, NISH_DISCORD_TOOLS, NISH_DISCORD_TOOLS_ROOT } from "./nish-discord-tools-seo.js";
import { FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH } from "./free-ai-models.js";
import { FREE_AI_PAGE_PATH } from "./free-ai-seo.js";

// Only canonical, public page URLs belong here. The Vercel deployment is the
// API origin; it is not a second searchable page host for these routes.
const PUBLIC_PAGES = Object.freeze([
  ["/home", "0.9"],
  ["/nishdevtools", "0.9"],
  [NISH_DISCORD_TOOLS_ROOT, "0.8"],
  ["/nishdevtools/tool-documents", "0.8"],
  [FREE_AI_PAGE_PATH, "0.8"],
  [FREE_AI_DOCUMENTS_PATH, "0.75"],
  [FREE_AI_MODEL_DOCUMENT_PATH, "0.75"],
  ["/terms", "0.3"],
  ["/privacy", "0.3"],
]);

const escapeXml = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

export function renderNishSitemapXml(tools = NISH_DEVTOOLS, origin = NISH_DEVTOOLS_SITE_ORIGIN, discordTools = NISH_DISCORD_TOOLS) {
  const base = new URL(origin);
  if (!/^https?:$/.test(base.protocol) || base.username || base.password) throw new Error("The sitemap origin must be a public HTTP or HTTPS URL.");
  const publicUrls = PUBLIC_PAGES.map(([path, priority]) => [`${base.origin}${path}`, priority]);
  const toolUrls = tools.map(tool => [`${base.origin}/nishdevtools/${encodeURIComponent(tool.slug)}`, "0.7"]);
  const discordToolUrls = discordTools.map(tool => {
    const route = getNishDiscordToolPath(tool.slug);
    if (!route) throw new Error(`Unknown Discord tool slug: ${String(tool.slug || "")}`);
    return [`${base.origin}${route}`, "0.7"];
  });
  const toolDocumentUrls = tools.map(tool => [`${base.origin}/nishdevtools/tool-documents/${encodeURIComponent(tool.slug)}`, "0.65"]);
  const entries = [...publicUrls, ...toolUrls, ...discordToolUrls, ...toolDocumentUrls];
  const seen = new Set();
  for (const [url] of entries) {
    if (seen.has(url)) throw new Error(`Duplicate sitemap URL: ${url}`);
    seen.add(url);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.map(([url, priority]) => `  <url>\n    <loc>${escapeXml(url)}</loc>\n    <priority>${priority}</priority>\n  </url>`).join("\n")}\n</urlset>\n`;
}
