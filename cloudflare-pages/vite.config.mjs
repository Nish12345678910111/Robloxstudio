import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { NISH_DEVTOOLS } from "./src/shared/nish-devtools-catalog.js";
import { NISH_DISCORD_TOOLS, NISH_DISCORD_TOOLS_ROOT, getNishDiscordToolPath, getNishDiscordToolSeo } from "./src/shared/nish-discord-tools-seo.js";
import { CLOUDFLARE_HOME_SEO } from "./src/shared/public-home-seo.js";
import { getLegalSeo } from "./src/shared/legal-seo.js";
import { getNishDevToolSeo, getNishDevToolDocumentSeo, NISH_DEVTOOLS_SITE_ORIGIN } from "./src/shared/nish-devtools-seo.js";
import { NISH_DEVTOOL_DOCUMENTS } from "./src/shared/nish-devtools-documents.js";
import { getNishSitemapEntries, renderNishSitemapXml } from "./src/shared/nish-devtools-sitemap.js";
import { FREE_AI_DOCUMENTS, FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_CATALOG, FREE_AI_MODEL_DOCUMENT_PATH, FREE_AI_RANDOM_MODEL } from "./src/shared/free-ai-models.js";
import { FREE_AI_DOCUMENTS_META, FREE_AI_MODELS_META, FREE_AI_PAGE_META, FREE_AI_PAGE_PATH } from "./src/shared/free-ai-seo.js";
import { NISH_AI_CHAT_META, NISH_AI_CHAT_PATH, NISH_AI_PDF_STUDIO_META, NISH_AI_PDF_STUDIO_PATH, NISH_VERCEL_CONNECTOR_DOCUMENT_META, NISH_VERCEL_CONNECTOR_DOCUMENT_PATH, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH } from "./src/shared/nish-ai-seo.js";
import { AUTO_PINGER_PAGE_META } from "./src/shared/autopinger-seo.js";
import { AUTO_PINGER_PAGE_PATH } from "./src/shared/autopinger-routes.js";
import { TEXT_SHARE_PAGE_META, TEXT_SHARE_PAGE_PATH } from "./src/shared/text-share-seo.js";
import { FILE_SHARE_PAGE_META, FILE_SHARE_PAGE_PATH } from "./src/shared/file-share-seo.js";
import { LIVE_TELEMETRY_DASHBOARD_PATH } from "./src/shared/liveTelemetryRoutes.js";
import { LIVE_TELEMETRY_PAGE_META } from "./src/shared/live-telemetry-seo.js";
import { getProductionPath, getProductionSeo, PRODUCTION_SUITES } from "./src/shared/productionsRegistry.ts";
import { DIRECTORY_ITEMS, getProductionsDirectorySeo } from "./src/shared/productionsDirectoryData.js";
import { BROWSER_TOOL_ROUTES, getBrowserToolSeo } from "./src/shared/browser-tools-catalog.js";
import { HOME_PRODUCTIONS_PATH } from "./src/shared/productionsRegistry.ts";
import { PRODUCTIONS_MORE_CATALOG_ITEMS, PRODUCTIONS_MORE_CATEGORIES, PRODUCTIONS_MORE_HUB_PATH, PRODUCTIONS_MORE_TOOLS, getProductionsMoreSeo } from "./src/shared/productionsExpansionCatalog.js";

const root = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = path.resolve(root, "..");
const outputDirectory = path.join(repoRoot, "cloudflare-pages-dist");

function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function replaceMetaTag(html, attribute, name, content) {
  const opening = `<meta ${attribute}="${name}"`;
  const start = html.indexOf(opening);
  const tag = `<meta ${attribute}="${name}" content="${escapeHtml(content)}" />`;
  if (start < 0) return html.replace("</head>", `  ${tag}\n</head>`);
  const end = html.indexOf(">", start);
  if (end < 0) return html;
  return `${html.slice(0, start)}${tag}${html.slice(end + 1)}`;
}

function replaceCanonical(html, url) {
  const opening = '<link rel="canonical"';
  const start = html.indexOf(opening);
  const tag = `<link rel="canonical" href="${escapeHtml(url)}" />`;
  if (start < 0) return html.replace("</head>", `  ${tag}\n</head>`);
  const end = html.indexOf(">", start);
  if (end < 0) return html;
  return `${html.slice(0, start)}${tag}${html.slice(end + 1)}`;
}

function replaceJsonLd(html, data) {
  if (!data) return html;
  const serialized = JSON.stringify(data).replaceAll("<", `${String.fromCharCode(92)}u003c`);
  const tag = `<script id="nish-seo-jsonld" type="application/ld+json">${serialized}</script>`;
  return html.replace("</head>", `  ${tag}\n</head>`);
}

function staticHtmlCandidates(route) {
  const value = String(route || "");
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("..")) throw new Error(`Invalid SEO route path: ${route}`);
  const relative = value.slice(1);
  if (!relative) throw new Error(`Invalid SEO route path: ${route}`);
  return [path.join(outputDirectory, `${relative}.html`), path.join(outputDirectory, relative, "index.html")];
}

function expectedSeoMetadataByPath() {
  const expected = new Map();
  const add = metadata => {
    if (!metadata?.canonical) throw new Error("A sitemap page is missing canonical SEO metadata.");
    const url = new URL(metadata.canonical);
    if (url.origin !== NISH_DEVTOOLS_SITE_ORIGIN || url.search || url.hash) throw new Error(`Invalid canonical SEO URL: ${metadata.canonical}`);
    const previous = expected.get(url.pathname);
    if (previous && (previous.title !== metadata.title || previous.description !== metadata.description || previous.canonical !== metadata.canonical)) {
      throw new Error(`Conflicting SEO metadata is registered for ${url.pathname}`);
    }
    expected.set(url.pathname, metadata);
  };

  for (const metadata of [
    CLOUDFLARE_HOME_SEO,
    getProductionsDirectorySeo(),
    getProductionsMoreSeo(PRODUCTIONS_MORE_HUB_PATH),
    getNishDevToolSeo(),
    getNishDevToolDocumentSeo(),
    getNishDiscordToolSeo(),
    FREE_AI_PAGE_META,
    NISH_AI_CHAT_META,
    NISH_AI_PDF_STUDIO_META,
    NISH_VERCEL_CONNECTOR_DOCUMENT_META,
    NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META,
    FREE_AI_DOCUMENTS_META,
    FREE_AI_MODELS_META,
    AUTO_PINGER_PAGE_META,
    TEXT_SHARE_PAGE_META,
    FILE_SHARE_PAGE_META,
    LIVE_TELEMETRY_PAGE_META,
    getLegalSeo(false),
    getLegalSeo(true),
  ]) add(metadata);
  for (const tool of NISH_DEVTOOLS) add(getNishDevToolSeo(tool));
  for (const document of NISH_DEVTOOL_DOCUMENTS) add(getNishDevToolDocumentSeo(document));
  for (const tool of NISH_DISCORD_TOOLS) add(getNishDiscordToolSeo(tool.slug));
  for (const suite of PRODUCTION_SUITES) {
    add(getProductionSeo(suite.slug));
    for (const tool of suite.tools) add(getProductionSeo(suite.slug, tool.slug));
  }
  for (const tool of PRODUCTIONS_MORE_TOOLS) add(getProductionsMoreSeo(tool.path));
  for (const route of BROWSER_TOOL_ROUTES) {
    if (route.family !== "nishdiscordtools") add(getBrowserToolSeo(route));
  }
  return expected;
}

function getStaticSeoToolRoutes() {
  const paths = [
    ...NISH_DEVTOOLS.map(tool => new URL(getNishDevToolSeo(tool).canonical).pathname),
    ...NISH_DISCORD_TOOLS.map(tool => new URL(getNishDiscordToolSeo(tool.slug).canonical).pathname),
    ...PRODUCTION_SUITES.flatMap(suite => suite.tools.map(tool => new URL(getProductionSeo(suite.slug, tool.slug).canonical).pathname)),
    ...PRODUCTIONS_MORE_TOOLS.map(tool => tool.path),
    ...BROWSER_TOOL_ROUTES.filter(route => route.family !== "nishdiscordtools").map(route => new URL(getBrowserToolSeo(route).canonical).pathname),
    NISH_AI_CHAT_PATH,
    NISH_AI_PDF_STUDIO_PATH,
    AUTO_PINGER_PAGE_PATH,
    TEXT_SHARE_PAGE_PATH,
    FILE_SHARE_PAGE_PATH,
  ];
  return new Set(paths);
}

async function verifyStaticSeoRoutes() {
  const sitemapEntries = getNishSitemapEntries();
  const expectedMetadata = expectedSeoMetadataByPath();
  if (expectedMetadata.size !== sitemapEntries.length) throw new Error(`SEO metadata covers ${expectedMetadata.size} routes; the sitemap has ${sitemapEntries.length}.`);
  const sitemapXml = await readFile(path.join(outputDirectory, "sitemap.xml"), "utf8");
  const sitemapLocations = new Set(sitemapXml.split("<loc>").slice(1).map(entry => entry.split("</loc>", 1)[0]));
  const toolRoutes = getStaticSeoToolRoutes();
  for (const entry of sitemapEntries) {
    const routeUrl = new URL(entry.url);
    const route = routeUrl.pathname;
    const metadata = expectedMetadata.get(route);
    if (routeUrl.origin !== NISH_DEVTOOLS_SITE_ORIGIN || !sitemapLocations.has(entry.url) || !metadata || metadata.canonical !== entry.url) {
      throw new Error(`Sitemap is missing canonical route metadata for ${entry.url}`);
    }
    let html;
    let resolvedPath = "";
    for (const candidate of staticHtmlCandidates(route)) {
      try { html = await readFile(candidate, "utf8"); resolvedPath = candidate; break; }
      catch (error) { if (error?.code !== "ENOENT") throw error; }
    }
    if (!html) throw new Error(`Missing route-specific static HTML for ${route}`);

    const canonicalPrefix = '<link rel="canonical" href="';
    const canonicalStart = html.indexOf(canonicalPrefix);
    const canonicalEnd = canonicalStart < 0 ? -1 : html.indexOf('"', canonicalStart + canonicalPrefix.length);
    const canonical = canonicalEnd < 0 ? "" : html.slice(canonicalStart + canonicalPrefix.length, canonicalEnd);
    if (canonical !== entry.url) throw new Error(`Canonical mismatch for ${route} in ${resolvedPath}: expected ${entry.url}, received ${canonical || "none"}`);

    const titleStart = html.indexOf("<title>");
    const titleEnd = titleStart < 0 ? -1 : html.indexOf("</title>", titleStart);
    const title = titleEnd < 0 ? "" : html.slice(titleStart + "<title>".length, titleEnd);
    const metaValue = (attribute, name) => {
      const prefix = `<meta ${attribute}="${name}" content="`;
      const start = html.indexOf(prefix);
      if (start < 0) return "";
      const end = html.indexOf('"', start + prefix.length);
      return end < 0 ? "" : html.slice(start + prefix.length, end);
    };
    const description = metaValue("name", "description");
    const robots = metaValue("name", "robots");
    const expectedTitle = escapeHtml(metadata.title);
    const expectedDescription = escapeHtml(metadata.description);
    if (title !== expectedTitle || description !== expectedDescription || robots.toLowerCase().includes("noindex")) {
      throw new Error(`Static title, description, or indexability mismatch for ${route}`);
    }
    if (metaValue("name", "keywords") !== escapeHtml(metadata.keywords.join(", "))
      || metaValue("property", "og:title") !== expectedTitle || metaValue("property", "og:description") !== expectedDescription
      || metaValue("property", "og:url") !== escapeHtml(entry.url) || metaValue("property", "og:type") !== "website"
      || metaValue("property", "og:site_name") !== escapeHtml(metadata.siteName || "Nish DevTools")
      || metaValue("name", "twitter:card") !== "summary" || metaValue("name", "twitter:title") !== expectedTitle
      || metaValue("name", "twitter:description") !== expectedDescription) {
      throw new Error(`Open Graph or Twitter metadata mismatch for ${route}`);
    }

    if (toolRoutes.has(route) || route === "/home") {
      const jsonLdPrefix = '<script id="nish-seo-jsonld" type="application/ld+json">';
      const jsonLdStart = html.indexOf(jsonLdPrefix);
      const jsonLdEnd = jsonLdStart < 0 ? -1 : html.indexOf("</script>", jsonLdStart + jsonLdPrefix.length);
      let graph;
      try { graph = JSON.parse(jsonLdEnd < 0 ? "null" : html.slice(jsonLdStart + jsonLdPrefix.length, jsonLdEnd)); }
      catch { throw new Error(`Invalid JSON-LD for indexed route ${route}`); }
      const nodes = Array.isArray(graph?.["@graph"]) ? graph["@graph"] : [graph];
      if (route === "/home") {
        const website = nodes.find(node => node?.["@type"] === "WebSite");
        const organization = nodes.find(node => node?.["@type"] === "Organization");
        if (website?.name !== metadata.siteName || website?.url !== metadata.canonical
          || website?.publisher?.["@id"] !== organization?.["@id"]
          || organization?.name !== metadata.siteName || organization?.url !== metadata.canonical) {
          throw new Error("Cloudflare homepage must publish consistent Nish Productions WebSite and Organization JSON-LD");
        }
        if (metaValue("name", "application-name") !== "Nish Productions"
          || !html.includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg" sizes="any" />')) {
          throw new Error("Cloudflare homepage is missing Nish Productions application identity or its branded favicon");
        }
        const icon = await readFile(path.join(outputDirectory, "favicon.svg"), "utf8");
        if (!icon.includes("<title>Nish Productions</title>")) throw new Error("The published favicon must identify Nish Productions");
      }
      if (toolRoutes.has(route) && !nodes.some(node => node?.["@type"] === "SoftwareApplication" || node?.["@type"] === "WebApplication" || (Array.isArray(node?.["@type"]) && node["@type"].some(type => type === "SoftwareApplication" || type === "WebApplication")))) {
        throw new Error(`Tool route ${route} is missing SoftwareApplication/WebApplication JSON-LD`);
      }
    }
  }
  if (sitemapLocations.size !== sitemapEntries.length) throw new Error(`Sitemap contains ${sitemapLocations.size} entries; expected exactly ${sitemapEntries.length} canonical routes`);
  const robots = await readFile(path.join(outputDirectory, "robots.txt"), "utf8");
  const robotsRules = robots.split("\n").map(line => line.trim().toLowerCase());
  const blocksMoreProductions = robotsRules.some(line => {
    if (!line.startsWith("disallow:")) return false;
    const rule = line.slice("disallow:".length).trim();
    return rule && PRODUCTIONS_MORE_HUB_PATH.startsWith(rule.split("*")[0].replace(/\$$/, ""));
  });
  if (!robotsRules.includes("allow: /") || !robots.includes(`Sitemap: ${NISH_DEVTOOLS_SITE_ORIGIN}/sitemap.xml`) || blocksMoreProductions) {
    throw new Error("robots.txt must allow public routes and reference the canonical sitemap without blocking More Productions");
  }
  console.info(`[static seo] Verified ${sitemapEntries.length} canonical pages and ${toolRoutes.size} SoftwareApplication/WebApplication routes.`);
}

function renderSeoHead(template, metadata, tool = null, toolDocument = null) {
  let html = template;
  const titleStart = html.indexOf("<title>");
  const titleEnd = html.indexOf("</title>", titleStart);
  if (titleStart >= 0 && titleEnd >= 0) html = `${html.slice(0, titleStart)}<title>${escapeHtml(metadata.title)}</title>${html.slice(titleEnd + "</title>".length)}`;
  else html = html.replace("</head>", `  <title>${escapeHtml(metadata.title)}</title>\n</head>`);

  const tags = [
    ["name", "description", metadata.description],
    ["name", "keywords", metadata.keywords.join(", ")],
    ["property", "og:title", metadata.title],
    ["property", "og:description", metadata.description],
    ["property", "og:type", "website"],
    ["property", "og:url", metadata.canonical],
    ["property", "og:site_name", metadata.siteName || "Nish DevTools"],
    ["name", "twitter:card", "summary"],
    ["name", "twitter:title", metadata.title],
    ["name", "twitter:description", metadata.description],
  ];
  for (const [attribute, name, content] of tags) html = replaceMetaTag(html, attribute, name, content);
  html = replaceCanonical(html, metadata.canonical);
  html = replaceJsonLd(html, metadata.jsonLd);
  if (tool) {
    const fallback = `<noscript><main><h1>${escapeHtml(tool.title)}</h1><p>${escapeHtml(tool.description)}</p><p>${escapeHtml(tool.notes)}</p><a href="/nishdevtools">Browse all Nish DevTools</a></main></noscript>`;
    html = html.replace('<div id="root"></div>', `<div id="root"></div>${fallback}`);
  } else if (toolDocument) {
    const features = toolDocument.features.map(feature => `<li>${escapeHtml(feature)}</li>`).join("");
    const steps = toolDocument.steps.map(step => `<li>${escapeHtml(step)}</li>`).join("");
    const fallback = `<noscript><main><p>Tool document #${toolDocument.number} · ${escapeHtml(toolDocument.category)}</p><h1>${escapeHtml(toolDocument.title)}</h1><p>${escapeHtml(toolDocument.purpose)}</p><h2>Features</h2><ul>${features}</ul><h2>How to use it</h2><ol>${steps}</ol><p>${escapeHtml(toolDocument.notes)}</p><a href="/nishdevtools/${encodeURIComponent(toolDocument.slug)}">Open Tool</a> · <a href="/nishdevtools/tool-documents">All tool documents</a></main></noscript>`;
    html = html.replace('<div id="root"></div>', `<div id="root"></div>${fallback}`);
  }
  return html;
}

function renderDocumentsHubFallback() {
  const categories = [...new Set(NISH_DEVTOOL_DOCUMENTS.map(document => document.category))];
  const sections = categories.map(category => {
    const links = NISH_DEVTOOL_DOCUMENTS.filter(document => document.category === category).map(document => `<li><a href="/nishdevtools/tool-documents/${encodeURIComponent(document.slug)}">Tool #${document.number}: ${escapeHtml(document.title)}</a> — ${escapeHtml(document.description)}</li>`).join("");
    return `<section><h2>${escapeHtml(category)}</h2><ul>${links}</ul></section>`;
  }).join("");
  return `<noscript><main><p>Nish DevTools · Documentation</p><h1>Tool documents for ${NISH_DEVTOOL_DOCUMENTS.length} browser tools</h1><p>Browse purpose, features, instructions, use cases, and related documents for every Nish DevTool.</p>${sections}</main></noscript>`;
}

function renderFreeAIPageFallback() {
  return `<noscript><main><h1>Free AI Chat &amp; API</h1><p>Try a stateless, password-free AI chat and streaming JSON API. No account or phone number required.</p><p>The API accepts bounded conversation history and returns a Server-Sent Events stream.</p><a href="${FREE_AI_PAGE_PATH}#api">Read the API guide</a> · <a href="${FREE_AI_MODEL_DOCUMENT_PATH}">View model IDs</a></main></noscript>`;
}

function renderFreeAIDocumentsFallback() {
  const documents = FREE_AI_DOCUMENTS.map(document => `<li><a href="${escapeHtml(document.href)}">${escapeHtml(document.title)}</a> — ${escapeHtml(document.description)}</li>`).join("");
  return `<noscript><main><h1>Free AI documentation</h1><p>Browse the public API guide, model IDs, and privacy and availability notes.</p><ul>${documents}</ul></main></noscript>`;
}

function renderVercelConnectorDocumentationFallback() {
  const githubUrl = "https://github.com/Nish12345678910111/Robloxstudio/blob/main/docs/vercel-connector-setup.md";
  return `<noscript><main><h1>Nish AI Chat Vercel Connector Setup</h1><p>Connect a personal Vercel account with per-user OAuth, encrypted grants, approval-gated changes, and signed Marketplace webhooks.</p><p><a href="${escapeHtml(githubUrl)}">Read the complete setup guide on GitHub</a> · <a href="/nishaichat">Return to Nish AI Chat</a></p></main></noscript>`;
}

function renderGoogleWorkspaceConnectorDocumentationFallback() {
  const githubUrl = "https://github.com/Nish12345678910111/Robloxstudio/blob/main/docs/google-workspace-connector-setup.md";
  return `<noscript><main><h1>Nish AI Chat Google Workspace Connector Setup</h1><p>Configure per-user Google Workspace read access and approval-gated creation of new Docs, Sheets, and Slides with encrypted server-side OAuth tokens.</p><p><a href="${escapeHtml(githubUrl)}">Read the complete setup guide on GitHub</a> · <a href="/nishaichat">Return to Nish AI Chat</a></p></main></noscript>`;
}

function renderFreeAIModelsFallback() {
  const models = FREE_AI_MODEL_CATALOG.map(model => `<li><code>${escapeHtml(model.id)}</code> — ${escapeHtml(model.label)}. ${escapeHtml(model.description)} ${model.random ? `Included in ${FREE_AI_RANDOM_MODEL}.` : "Explicit selection only."}</li>`).join("");
  return `<noscript><main><h1>Available model IDs</h1><p>Use one of these provider-neutral aliases with the Free AI API. Availability can change.</p><ul>${models}</ul><a href="${FREE_AI_PAGE_PATH}#api">Return to the Free AI API guide</a></main></noscript>`;
}

function renderAutoPingerFallback() {
  return `<noscript><main><p>Nish Productions · Account-based endpoint monitoring</p><h1>Auto Pinger</h1><p>Schedule HTTP and HTTPS checks for public endpoints, pause or resume monitors, and review the latest status and latency.</p><p>Sign in is required before saved monitor targets are shown. Loopback, private, reserved, and cloud metadata targets are blocked. URLs containing credentials are not supported.</p><p><a href="/home/account/login?next=%2Fnish1%2Fautopinger%2Fbot">Sign in</a> · <a href="/home/account/signup?next=%2Fnish1%2Fautopinger%2Fbot">Create an account</a></p><a href="/home">Nish Productions</a></main></noscript>`;
}

function renderDiscordHubFallback() {
  const links = NISH_DISCORD_TOOLS.map(tool => `<li><a href="${escapeHtml(getNishDiscordToolPath(tool.slug))}">${escapeHtml(tool.title)}</a> — ${escapeHtml(tool.description)}</li>`).join("");
  const faq = getNishDiscordToolSeo("").jsonLd["@graph"].find(node => node["@type"] === "FAQPage");
  const questions = faq.mainEntity.map(item => `<section><h2>${escapeHtml(item.name)}</h2><p>${escapeHtml(item.acceptedAnswer.text)}</p></section>`).join("");
  return `<noscript><main><p>Nish Productions · Browser-only Discord utilities</p><h1>Nish Discord Tools</h1><p>Build polls, webhook embeds, timestamps, bot invites, server plans, and share previews with browser-first utilities.</p><ul>${links}</ul><h2>Privacy and use</h2>${questions}</main></noscript>`;
}

function renderDiscordToolFallback(tool) {
  const faqs = (tool.faqs || []).map(([question, answer]) => `<section><h2>${escapeHtml(question)}</h2><p>${escapeHtml(answer)}</p></section>`).join("");
  const path = getNishDiscordToolPath(tool.slug);
  return `<noscript><main><p>Nish Discord Tools · ${escapeHtml(tool.category)}</p><h1>${escapeHtml(tool.title)}</h1><p>${escapeHtml(tool.description)}</p><p>Use this browser-based tool to review a local preview, generate or validate output, and export it when available.</p><p>Inputs are processed in this browser by default; no Nish server or backend proxy is used. If you choose a network action, this browser connects directly to the named provider, and CORS may limit access.</p><h2>Quick answers</h2>${faqs}<a href="${escapeHtml(path || NISH_DISCORD_TOOLS_ROOT)}">Open ${escapeHtml(tool.shortTitle)}</a> · <a href="${NISH_DISCORD_TOOLS_ROOT}">All Discord tools</a></main></noscript>`;
}

function renderBrowserToolsCatalogFallback() {
  const categories = [...new Set(BROWSER_TOOL_ROUTES.map(route => route.category))];
  const sections = categories.map(category => {
    const links = BROWSER_TOOL_ROUTES.filter(route => route.category === category)
      .map(route => `<li><a href="${escapeHtml(route.path)}">${escapeHtml(route.title)}</a> — ${escapeHtml(route.description)}</li>`).join("");
    const hub = category === "Discord" ? `<li><a href="${NISH_DISCORD_TOOLS_ROOT}">All Discord tools</a> — Search the full Discord utilities directory.</li>` : "";
    return `<section><h3>${escapeHtml(category)}</h3><ul>${hub}${links}</ul></section>`;
  }).join("");
  return `<noscript><section aria-label="Browser tool directory"><p>Nish Productions · Browser-only utilities</p><h2>Explore 51 browser tools</h2><p>Search, filter, and open focused utilities for Discord, developer tasks, Roblox creators, media, and everyday workflows. Processing stays in this browser; optional provider requests go directly to that provider.</p><p><a href="${PRODUCTIONS_MORE_HUB_PATH}">More Productions</a> · <a href="/home/productions">All Productions</a> · <a href="/nishdevtools">Nish DevTools</a> · <a href="${NISH_DISCORD_TOOLS_ROOT}">Nish Discord Tools</a></p>${sections}</section></noscript>`;
}

function renderMoreProductionsHubFallback() {
  const sections = PRODUCTIONS_MORE_CATEGORIES.filter(category => category !== "All").map(category => {
    const links = PRODUCTIONS_MORE_CATALOG_ITEMS.filter(item => item.category === category).map(item => {
      if (!item.path.startsWith("/") || item.path.startsWith("//")) throw new Error(`More Productions item has a non-canonical internal href: ${item.path}`);
      return `<li><a href="${escapeHtml(item.path)}">${escapeHtml(item.title)}</a> — ${escapeHtml(item.description)}</li>`;
    }).join("");
    return links ? `<section><h2>${escapeHtml(category)}</h2><ul>${links}</ul></section>` : "";
  }).join("");
  const metadata = getProductionsMoreSeo(PRODUCTIONS_MORE_HUB_PATH);
  const questions = metadata.faqs.map(([question, answer]) => `<section><h2>${escapeHtml(question)}</h2><p>${escapeHtml(answer)}</p></section>`).join("");
  return `<noscript><main><p>Nish Productions · Browser-only directory</p><h1>More Productions</h1><p>${escapeHtml(metadata.description)}</p><nav aria-label="Production hubs"><a href="/home">Nish Productions</a> · <a href="/home/productions">All Productions</a> · <a href="/nishdevtools">Nish DevTools</a> · <a href="${NISH_DISCORD_TOOLS_ROOT}">Nish Discord Tools</a></nav>${sections}<h2>Frequently asked questions</h2>${questions}</main></noscript>`;
}

function renderLegalFallback(privacy = false) {
  const metadata = getLegalSeo(privacy);
  const routeName = privacy ? "Privacy Policy" : "Terms of Service";
  return `<noscript><main><h1>${escapeHtml(routeName)}</h1><p>${escapeHtml(metadata.description)}</p><p><a href="/home">Nish Productions</a> · <a href="/terms">Terms of Service</a> · <a href="/privacy">Privacy Policy</a></p></main></noscript>`;
}

function renderBrowserToolFallback(route) {
  const steps = route.guide.map(step => `<li>${escapeHtml(step)}</li>`).join("");
  const faqs = route.faqs.map(([question, answer]) => `<details><summary>${escapeHtml(question)}</summary><p>${escapeHtml(answer)}</p></details>`).join("");
  return `<noscript><main><p>${escapeHtml(route.category)} · 100% Browser · No Server</p><h1>${escapeHtml(route.title)}</h1><p>${escapeHtml(route.description)}</p><p>Processing runs in your browser. No Nish server, backend proxy, or database is used. Any optional third-party request starts only when you choose it and goes directly from this browser.</p><details><summary>How to use ${escapeHtml(route.shortTitle)}</summary><ol>${steps}</ol></details><h2>Quick answers</h2>${faqs}<p><a href="${PRODUCTIONS_MORE_HUB_PATH}">Browse More Productions</a> · <a href="/home/productions">All Productions</a>${route.family === "devtools" ? ' · <a href="/nishdevtools">Nish DevTools directory</a>' : route.family === "nishdiscordtools" ? ` · <a href="${NISH_DISCORD_TOOLS_ROOT}">All Discord tools</a>` : ""}</p></main></noscript>`;
}

function renderProductionsDirectoryFallback() {
  const cards = DIRECTORY_ITEMS.map(item => {
    const badgeClass = `production-card-badge${item.locked ? " is-locked" : ""}`;
    const launchClass = `production-launch${item.locked ? " is-locked" : ""}`;
    const launchLabel = item.locked ? "Locked" : "Launch";
    const ariaLabel = item.locked ? `Open ${item.shortName}; administrator access required` : `Launch ${item.shortName}`;
    return `<article class="production-card"><div class="production-card-top"><span class="production-card-icon" aria-hidden="true">${escapeHtml(item.icon)}</span><span class="${badgeClass}">${escapeHtml(item.badge)}</span></div><p class="production-card-category">${escapeHtml(item.category)}</p><h2>${escapeHtml(item.name)}</h2><p class="production-card-description">${escapeHtml(item.description)}</p><div class="production-card-bottom"><span class="production-tool-count">${escapeHtml(item.count)}</span><a class="${launchClass}" href="${escapeHtml(item.href)}" aria-label="${escapeHtml(ariaLabel)}">${launchLabel} <b aria-hidden="true">↗</b></a></div></article>`;
  }).join("");
  return `<div class="production-page production-directory-page" data-static-route-fallback="productions-directory"><header class="production-topbar"><a class="production-brand" href="/home"><span aria-hidden="true">n</span><b>Nish Productions</b></a><nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i><span>All Productions</span></nav><a class="production-home-link" href="/home/productions/more/all">More Productions ↗</a></header><main class="production-main"><section class="production-directory-hero"><p class="production-eyebrow">NISH PRODUCTIONS · SUITE DIRECTORY</p><h1>Everything you can make.<br /><em>One launchpad.</em></h1><p>The interactive directory did not start, but you can still open any suite below. Enable JavaScript or reload to use search and filters.</p><div class="production-proof-pills"><span>${DIRECTORY_ITEMS.length} suites &amp; apps</span><span>Browser &amp; connected workflows</span><span>Tool-specific data notes</span></div></section><p class="production-count">All <b>${DIRECTORY_ITEMS.length}</b> productions and suites</p><div class="production-directory-grid">${cards}</div><section class="production-directory-note"><b>Open a suite</b><p>Each suite has focused workspaces, clear instructions, examples, and answers to common questions.</p></section></main><footer class="production-footer"><a href="/home">← Nish Productions</a><span>Browser tools, account-backed apps, and direct connections are labeled by product</span><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></footer></div>`;
}

function renderProductionSuiteFallback(suite, metadata) {
  const links = suite.tools.map(tool => `<li><a href="${escapeHtml(getProductionPath(suite.slug, tool.slug))}">${escapeHtml(tool.title)}</a> — ${escapeHtml(tool.description)}</li>`).join("");
  const faqs = metadata.faqs.map(([question, answer]) => `<section><h2>${escapeHtml(question)}</h2><p>${escapeHtml(answer)}</p></section>`).join("");
  return `<noscript><main><p>${escapeHtml(suite.category)} · ${suite.tools.length} browser tools</p><h1>${escapeHtml(suite.title)}</h1><p>${escapeHtml(suite.description)}</p><p>These tools process data in your browser and do not require a Nish API, backend proxy, or database.</p><h2>Tools in this suite</h2><ul>${links}</ul><h2>Common questions</h2>${faqs}</main></noscript>`;
}

function renderProductionToolFallback(suite, tool, metadata) {
  const steps = tool.guide.map(step => `<li>${escapeHtml(step)}</li>`).join("");
  const faqs = tool.faqs.map(([question, answer]) => `<section><h2>${escapeHtml(question)}</h2><p>${escapeHtml(answer)}</p></section>`).join("");
  return `<noscript><main><p>${escapeHtml(suite.shortTitle)} · Browser-only tool</p><h1>${escapeHtml(tool.title)}</h1><p>${escapeHtml(tool.description)}</p><h2>How to use ${escapeHtml(tool.shortTitle)}</h2><ol>${steps}</ol><p>This tool runs in your browser. It does not use a Nish server, backend proxy, or database. Review platform-specific limits before publishing generated output.</p><h2>Frequently asked questions</h2>${faqs}<p><a href="${escapeHtml(getProductionPath(suite.slug))}">All ${escapeHtml(suite.shortTitle)} tools</a> · <a href="${HOME_PRODUCTIONS_PATH}">All Productions</a></p></main></noscript>`;
}

function renderMoreProductionsToolFallback(tool) {
  const metadata = getProductionsMoreSeo(tool.path);
  const steps = tool.guide.map(step => `<li>${escapeHtml(step)}</li>`).join("");
  const faqs = tool.faqs.map(([question, answer]) => `<section><h2>${escapeHtml(question)}</h2><p>${escapeHtml(answer)}</p></section>`).join("");
  return `<noscript><main><p>${escapeHtml(tool.category)} · 100% browser</p><h1>${escapeHtml(tool.title)}</h1><p>${escapeHtml(tool.description)}</p><p>This tool runs locally in your browser and does not use a Nish server, backend proxy, or database.</p><h2>How to use ${escapeHtml(tool.shortTitle)}</h2><ol>${steps}</ol><h2>Frequently asked questions</h2>${faqs}<p><a href="${PRODUCTIONS_MORE_HUB_PATH}">More Productions</a> · <a href="${HOME_PRODUCTIONS_PATH}">All Productions</a> · <a href="/home">Nish Productions</a></p></main></noscript>`;
}

function staticToolSeoPages() {
  return {
    name: "nish-devtools-static-seo-pages",
    apply: "build",
    async writeBundle() {
      const template = await readFile(path.join(outputDirectory, "index.html"), "utf8");
      const homePath = path.join(outputDirectory, "home.html");
      const homeHtml = renderSeoHead(template, CLOUDFLARE_HOME_SEO).replace('<div id="root"></div>', `<div id="root"></div>${renderBrowserToolsCatalogFallback()}`);
      await writeFile(homePath, homeHtml, "utf8");
      const productionsDirectoryPath = path.join(outputDirectory, `${HOME_PRODUCTIONS_PATH.slice(1)}.html`);
      await mkdir(path.dirname(productionsDirectoryPath), { recursive: true });
      const productionsDirectoryHtml = renderSeoHead(template, getProductionsDirectorySeo());
      await writeFile(productionsDirectoryPath, productionsDirectoryHtml.replace('<div id="root"></div>', `<div id="root">${renderProductionsDirectoryFallback()}</div>`), "utf8");
      const liveTelemetryPath = path.join(outputDirectory, `${LIVE_TELEMETRY_DASHBOARD_PATH.slice(1)}.html`);
      await mkdir(path.dirname(liveTelemetryPath), { recursive: true });
      const liveTelemetryHtml = renderSeoHead(template, LIVE_TELEMETRY_PAGE_META)
        .replace('<div id="root"></div>', '<div id="root"></div><noscript><main><h1>Live Telemetry | Nish Productions</h1><p>Privacy-first aggregate counts summarize current activity across Nish Productions services and browser-only production suites. Visitor identities, IP addresses, and session details are not exposed.</p><p><a href="/home">Return to Nish Productions</a></p></main></noscript>');
      await writeFile(liveTelemetryPath, liveTelemetryHtml, "utf8");
      const moreProductionsPath = path.join(outputDirectory, `${PRODUCTIONS_MORE_HUB_PATH.slice(1)}.html`);
      await mkdir(path.dirname(moreProductionsPath), { recursive: true });
      const moreProductionsHtml = renderSeoHead(template, getProductionsMoreSeo(PRODUCTIONS_MORE_HUB_PATH));
      await writeFile(moreProductionsPath, moreProductionsHtml.replace('<div id="root"></div>', `<div id="root"></div>${renderMoreProductionsHubFallback()}`), "utf8");
      for (const tool of PRODUCTIONS_MORE_TOOLS) {
        const toolPath = path.join(outputDirectory, `${tool.path.slice(1)}.html`);
        await mkdir(path.dirname(toolPath), { recursive: true });
        const toolHtml = renderSeoHead(template, getProductionsMoreSeo(tool.path));
        await writeFile(toolPath, toolHtml.replace('<div id="root"></div>', `<div id="root"></div>${renderMoreProductionsToolFallback(tool)}`), "utf8");
      }
      await writeFile(path.join(outputDirectory, "sitemap.xml"), renderNishSitemapXml({ lastmod: process.env.SITEMAP_LASTMOD || new Date() }), "utf8");
      for (const privacy of [false, true]) {
        const route = privacy ? "/privacy" : "/terms";
        const legalPath = path.join(outputDirectory, `${route.slice(1)}.html`);
        const legalHtml = renderSeoHead(template, getLegalSeo(privacy));
        await writeFile(legalPath, legalHtml.replace('<div id="root"></div>', `<div id="root"></div>${renderLegalFallback(privacy)}`), "utf8");
      }
      const nishAIChatPath = path.join(outputDirectory, `${NISH_AI_CHAT_PATH.slice(1)}.html`);
      const nishAIChatHtml = renderSeoHead(template, NISH_AI_CHAT_META)
        .replace('<div id="root"></div>', '<div id="root"></div><noscript><main><h1>Nish AI Chat</h1><p>Use the Nish Productions AI workspace for conversational help, public-web research, browser-based tools, and file tasks.</p><p><a href="/home/productions">Browse all Productions</a></p></main></noscript>');
      await writeFile(nishAIChatPath, nishAIChatHtml, "utf8");
      const nishAIPdfStudioPath = path.join(outputDirectory, `${NISH_AI_PDF_STUDIO_PATH.slice(1)}.html`);
      await mkdir(path.dirname(nishAIPdfStudioPath), { recursive: true });
      const nishAIPdfStudioHtml = renderSeoHead(template, NISH_AI_PDF_STUDIO_META)
        .replace('<div id="root"></div>', '<div id="root"></div><noscript><main><h1>Nish AI PDF Studio</h1><p>Review, organize, edit, and export PDF files in your browser, with optional Nish AI assistance for document workflows.</p><p><a href="/nishaichat">Open Nish AI Chat</a> · <a href="/home/productions">Browse all Productions</a></p></main></noscript>');
      await writeFile(nishAIPdfStudioPath, nishAIPdfStudioHtml, "utf8");
      const vercelConnectorDocumentPath = path.join(outputDirectory, `${NISH_VERCEL_CONNECTOR_DOCUMENT_PATH.slice(1)}.html`);
      await mkdir(path.dirname(vercelConnectorDocumentPath), { recursive: true });
      const vercelConnectorDocumentHtml = renderSeoHead(template, NISH_VERCEL_CONNECTOR_DOCUMENT_META)
        .replace('<div id="root"></div>', `<div id="root"></div>${renderVercelConnectorDocumentationFallback()}`);
      await writeFile(vercelConnectorDocumentPath, vercelConnectorDocumentHtml, "utf8");
      const googleWorkspaceDocumentPath = path.join(outputDirectory, `${NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH.slice(1)}.html`);
      await mkdir(path.dirname(googleWorkspaceDocumentPath), { recursive: true });
      const googleWorkspaceDocumentHtml = renderSeoHead(template, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META)
        .replace('<div id="root"></div>', `<div id="root"></div>${renderGoogleWorkspaceConnectorDocumentationFallback()}`);
      await writeFile(googleWorkspaceDocumentPath, googleWorkspaceDocumentHtml, "utf8");
      const freeAIPath = path.join(outputDirectory, `${FREE_AI_PAGE_PATH.slice(1)}.html`);
      await mkdir(path.dirname(freeAIPath), { recursive: true });
      const freeAIHtml = renderSeoHead(template, FREE_AI_PAGE_META)
        .replace('<div id="root"></div>', `<div id="root"></div>${renderFreeAIPageFallback()}`);
      await writeFile(freeAIPath, freeAIHtml, "utf8");
      const freeAIDocumentsPath = path.join(outputDirectory, `${FREE_AI_DOCUMENTS_PATH.slice(1)}.html`);
      await mkdir(path.dirname(freeAIDocumentsPath), { recursive: true });
      const freeAIDocumentsHtml = renderSeoHead(template, FREE_AI_DOCUMENTS_META)
        .replace('<div id="root"></div>', `<div id="root"></div>${renderFreeAIDocumentsFallback()}`);
      await writeFile(freeAIDocumentsPath, freeAIDocumentsHtml, "utf8");
      const freeAIModelsPath = path.join(outputDirectory, `${FREE_AI_MODEL_DOCUMENT_PATH.slice(1)}.html`);
      await mkdir(path.dirname(freeAIModelsPath), { recursive: true });
      const freeAIModelsHtml = renderSeoHead(template, FREE_AI_MODELS_META)
        .replace('<div id="root"></div>', `<div id="root"></div>${renderFreeAIModelsFallback()}`);
      await writeFile(freeAIModelsPath, freeAIModelsHtml, "utf8");
      const autoPingerPath = path.join(outputDirectory, `${AUTO_PINGER_PAGE_PATH.slice(1)}.html`);
      await mkdir(path.dirname(autoPingerPath), { recursive: true });
      const autoPingerHtml = renderSeoHead(template, AUTO_PINGER_PAGE_META)
        .replace('<div id="root"></div>', `<div id="root"></div>${renderAutoPingerFallback()}`);
      await writeFile(autoPingerPath, autoPingerHtml, "utf8");
      const fileShareDirectory = path.join(outputDirectory, FILE_SHARE_PAGE_PATH.slice(1));
      await mkdir(fileShareDirectory, { recursive: true });
      const fileShareHtml = renderSeoHead(template, FILE_SHARE_PAGE_META)
        .replace('<div id="root"></div>', '<div id="root"></div><noscript><main><h1>Nish File Share</h1><p>Upload files to a selected storage account and create optional-password links that expire after 30 days.</p><p><a href="/home/productions">Browse all Productions</a></p></main></noscript>');
      await writeFile(path.join(fileShareDirectory, "index.html"), fileShareHtml, "utf8");
      const textShareDirectory = path.join(outputDirectory, TEXT_SHARE_PAGE_PATH.slice(1));
      await mkdir(textShareDirectory, { recursive: true });
      const textShareHtml = renderSeoHead(template, TEXT_SHARE_PAGE_META)
        .replace('<div id="root"></div>', '<div id="root"></div><noscript><main><h1>Nish Text Share</h1><p>Create a shareable text link with an optional password. Shared text expires and is automatically deleted after 30 days.</p><p><a href="/home/productions">Browse all Productions</a></p></main></noscript>');
      await writeFile(path.join(textShareDirectory, "index.html"), textShareHtml, "utf8");
      const hubPath = path.join(outputDirectory, "nishdevtools", "index.html");
      await mkdir(path.dirname(hubPath), { recursive: true });
      await writeFile(hubPath, renderSeoHead(template, getNishDevToolSeo()), "utf8");
      const documentHubPath = path.join(outputDirectory, "nishdevtools", "tool-documents.html");
      const documentHubHtml = renderSeoHead(template, getNishDevToolDocumentSeo());
      await writeFile(documentHubPath, documentHubHtml.replace('<div id="root"></div>', `<div id="root"></div>${renderDocumentsHubFallback()}`), "utf8");
      const discordHubPath = path.join(outputDirectory, NISH_DISCORD_TOOLS_ROOT.slice(1), "index.html");
      await mkdir(path.dirname(discordHubPath), { recursive: true });
      const discordHubHtml = renderSeoHead(template, getNishDiscordToolSeo());
      await writeFile(discordHubPath, discordHubHtml.replace('<div id="root"></div>', `<div id="root"></div>${renderDiscordHubFallback()}`), "utf8");
      for (const tool of NISH_DISCORD_TOOLS) {
        const route = getNishDiscordToolPath(tool.slug);
        if (!route) continue;
        const pagePath = path.join(outputDirectory, `${route.slice(1)}.html`);
        await mkdir(path.dirname(pagePath), { recursive: true });
        const metadata = getNishDiscordToolSeo(tool.slug);
        const pageHtml = renderSeoHead(template, metadata);
        await writeFile(pagePath, pageHtml.replace('<div id="root"></div>', `<div id="root"></div>${renderDiscordToolFallback(tool)}`), "utf8");
      }
      for (const tool of NISH_DEVTOOLS) {
        const pagePath = path.join(outputDirectory, "nishdevtools", `${tool.slug}.html`);
        await writeFile(pagePath, renderSeoHead(template, getNishDevToolSeo(tool), tool), "utf8");
      }
      for (const document of NISH_DEVTOOL_DOCUMENTS) {
        const pagePath = path.join(outputDirectory, "nishdevtools", "tool-documents", `${document.slug}.html`);
        await mkdir(path.dirname(pagePath), { recursive: true });
        await writeFile(pagePath, renderSeoHead(template, getNishDevToolDocumentSeo(document), null, document), "utf8");
      }
      for (const suite of PRODUCTION_SUITES) {
        const suiteDirectory = path.join(outputDirectory, suite.slug);
        await mkdir(suiteDirectory, { recursive: true });
        const suiteMetadata = getProductionSeo(suite.slug);
        const suiteHtml = renderSeoHead(template, suiteMetadata);
        await writeFile(path.join(suiteDirectory, "index.html"), suiteHtml.replace('<div id="root"></div>', `<div id="root"></div>${renderProductionSuiteFallback(suite, suiteMetadata)}`), "utf8");
        for (const tool of suite.tools) {
          const route = getProductionPath(suite.slug, tool.slug);
          const pagePath = path.join(outputDirectory, `${route.slice(1)}.html`);
          await mkdir(path.dirname(pagePath), { recursive: true });
          const toolMetadata = getProductionSeo(suite.slug, tool.slug);
          const toolHtml = renderSeoHead(template, toolMetadata);
          await writeFile(pagePath, toolHtml.replace('<div id="root"></div>', `<div id="root"></div>${renderProductionToolFallback(suite, tool, toolMetadata)}`), "utf8");
        }
      }
      for (const route of BROWSER_TOOL_ROUTES) {
        if (route.family === "nishdiscordtools") continue;
        const pagePath = path.join(outputDirectory, `${route.path.slice(1)}.html`);
        await mkdir(path.dirname(pagePath), { recursive: true });
        const pageHtml = renderSeoHead(template, getBrowserToolSeo(route));
        await writeFile(pagePath, pageHtml.replace('<div id="root"></div>', `<div id="root"></div>${renderBrowserToolFallback(route)}`), "utf8");
      }
      await verifyStaticSeoRoutes();
    },
  };
}

export default defineConfig({
  root,
  plugins: [react(), staticToolSeoPages()],
  publicDir: path.join(root, "public"),
  server: { host: "0.0.0.0", fs: { allow: [repoRoot] } },
  preview: { host: "0.0.0.0", allowedHosts: [".e2b.app"] },
  build: {
    outDir: outputDirectory,
    emptyOutDir: true,
    sourcemap: false,
  },
});
