import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { NISH_DEVTOOLS } from "./src/shared/nish-devtools-catalog.js";
import { NISH_DISCORD_TOOLS, NISH_DISCORD_TOOLS_ROOT, getNishDiscordToolPath, getNishDiscordToolSeo } from "./src/shared/nish-discord-tools-seo.js";
import { CLOUDFLARE_HOME_SEO } from "./src/shared/public-home-seo.js";
import { getNishDevToolSeo, getNishDevToolDocumentSeo } from "./src/shared/nish-devtools-seo.js";
import { NISH_DEVTOOL_DOCUMENTS } from "./src/shared/nish-devtools-documents.js";
import { renderNishSitemapXml } from "./src/shared/nish-devtools-sitemap.js";
import { FREE_AI_DOCUMENTS, FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_CATALOG, FREE_AI_MODEL_DOCUMENT_PATH, FREE_AI_RANDOM_MODEL } from "./src/shared/free-ai-models.js";
import { FREE_AI_DOCUMENTS_META, FREE_AI_MODELS_META, FREE_AI_PAGE_META, FREE_AI_PAGE_PATH } from "./src/shared/free-ai-seo.js";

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

function renderFreeAIModelsFallback() {
  const models = FREE_AI_MODEL_CATALOG.map(model => `<li><code>${escapeHtml(model.id)}</code> — ${escapeHtml(model.label)}. ${escapeHtml(model.description)} ${model.random ? `Included in ${FREE_AI_RANDOM_MODEL}.` : "Explicit selection only."}</li>`).join("");
  return `<noscript><main><h1>Available model IDs</h1><p>Use one of these provider-neutral aliases with the Free AI API. Availability can change.</p><ul>${models}</ul><a href="${FREE_AI_PAGE_PATH}#api">Return to the Free AI API guide</a></main></noscript>`;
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
  return `<noscript><main><p>Nish Discord Tools · ${escapeHtml(tool.category)}</p><h1>${escapeHtml(tool.title)}</h1><p>${escapeHtml(tool.description)}</p><p>Use this browser-based tool to review a local preview, generate or validate output, and export it when available.</p><h2>Quick answers</h2>${faqs}<a href="${escapeHtml(path || NISH_DISCORD_TOOLS_ROOT)}">Open ${escapeHtml(tool.shortTitle)}</a> · <a href="${NISH_DISCORD_TOOLS_ROOT}">All Discord tools</a></main></noscript>`;
}

function staticToolSeoPages() {
  return {
    name: "nish-devtools-static-seo-pages",
    apply: "build",
    async writeBundle() {
      const template = await readFile(path.join(outputDirectory, "index.html"), "utf8");
      const homePath = path.join(outputDirectory, "home.html");
      await writeFile(homePath, renderSeoHead(template, CLOUDFLARE_HOME_SEO), "utf8");
      await writeFile(path.join(outputDirectory, "sitemap.xml"), renderNishSitemapXml(), "utf8");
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
    },
  };
}

export default defineConfig({
  root,
  plugins: [react(), staticToolSeoPages()],
  publicDir: path.join(root, "public"),
  server: { host: "0.0.0.0", fs: { allow: [repoRoot] } },
  build: {
    outDir: outputDirectory,
    emptyOutDir: true,
    sourcemap: false,
  },
});
