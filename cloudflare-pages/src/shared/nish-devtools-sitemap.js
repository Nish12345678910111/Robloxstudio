import { NISH_DEVTOOLS } from "./nish-devtools-catalog.js";
import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";

const PUBLIC_PAGES = Object.freeze([
  ["/", "1.0"],
  ["/home", "0.9"],
  ["/nishdevtools", "0.9"],
  ["/nishdevtools/tool-documents", "0.8"],
  ["/chat", "0.6"],
  ["/nishaichat", "0.6"],
  ["/free_ai/web", "0.7"],
  ["/terms", "0.3"],
  ["/privacy", "0.3"],
]);

const escapeXml = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

export function renderNishSitemapXml(tools = NISH_DEVTOOLS, origin = NISH_DEVTOOLS_SITE_ORIGIN) {
  const base = new URL(origin);
  if (!/^https?:$/.test(base.protocol) || base.username || base.password) throw new Error("The sitemap origin must be a public HTTP or HTTPS URL.");
  const publicUrls = PUBLIC_PAGES.map(([path, priority]) => [`${base.origin}${path}`, priority]);
  const toolUrls = tools.map(tool => [`${base.origin}/nishdevtools/${encodeURIComponent(tool.slug)}`, "0.7"]);
  const toolDocumentUrls = tools.map(tool => [`${base.origin}/nishdevtools/tool-documents/${encodeURIComponent(tool.slug)}`, "0.65"]);
  const entries = [...publicUrls, ...toolUrls, ...toolDocumentUrls];
  const seen = new Set();
  for (const [url] of entries) {
    if (seen.has(url)) throw new Error(`Duplicate sitemap URL: ${url}`);
    seen.add(url);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.map(([url, priority]) => `  <url>\n    <loc>${escapeXml(url)}</loc>\n    <priority>${priority}</priority>\n  </url>`).join("\n")}\n</urlset>\n`;
}
