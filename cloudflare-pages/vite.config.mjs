import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { NISH_DEVTOOLS } from "./src/shared/nish-devtools-catalog.js";
import { CLOUDFLARE_HOME_SEO } from "./src/shared/public-home-seo.js";
import { getNishDevToolSeo } from "./src/shared/nish-devtools-seo.js";
import { renderNishSitemapXml } from "./src/shared/nish-devtools-sitemap.js";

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

function renderSeoHead(template, metadata, tool = null) {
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
  if (tool) {
    const fallback = `<noscript><main><h1>${escapeHtml(tool.title)}</h1><p>${escapeHtml(tool.description)}</p><p>${escapeHtml(tool.notes)}</p><a href="/nishdevtools">Browse all Nish DevTools</a></main></noscript>`;
    html = html.replace('<div id="root"></div>', `<div id="root"></div>${fallback}`);
  }
  return html;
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
      const hubPath = path.join(outputDirectory, "nishdevtools", "index.html");
      await mkdir(path.dirname(hubPath), { recursive: true });
      await writeFile(hubPath, renderSeoHead(template, getNishDevToolSeo()), "utf8");
      for (const tool of NISH_DEVTOOLS) {
        const pagePath = path.join(outputDirectory, "nishdevtools", `${tool.slug}.html`);
        await writeFile(pagePath, renderSeoHead(template, getNishDevToolSeo(tool), tool), "utf8");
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
