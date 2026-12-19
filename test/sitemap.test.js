import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NISH_DEVTOOLS } from "../cloudflare-pages/src/shared/nish-devtools-catalog.js";
import { NISH_DEVTOOL_DOCUMENTS } from "../cloudflare-pages/src/shared/nish-devtools-documents.js";
import { NISH_DEVTOOLS_SITE_ORIGIN } from "../cloudflare-pages/src/shared/nish-devtools-seo.js";
import { FREE_AI_API_PATH, FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH } from "../cloudflare-pages/src/shared/free-ai-models.js";
import { FREE_AI_PAGE_PATH } from "../cloudflare-pages/src/shared/free-ai-seo.js";
import { getNishDiscordToolPath, NISH_DISCORD_TOOLS, NISH_DISCORD_TOOLS_ROOT } from "../cloudflare-pages/src/shared/nish-discord-tools-seo.js";
import { renderNishSitemapXml } from "../cloudflare-pages/src/shared/nish-devtools-sitemap.js";

const readSitemap = () => readFileSync(new URL("../cloudflare-pages/public/sitemap.xml", import.meta.url), "utf8");
const locations = xml => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);

test("Cloudflare sitemap contains all public, tool, and tool-document routes exactly once", () => {
  const xml = readSitemap();
  const urls = locations(xml);
  const publicPaths = ["/home", "/nishdevtools", NISH_DISCORD_TOOLS_ROOT, "/nishdevtools/tool-documents", FREE_AI_PAGE_PATH, FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH, "/terms", "/privacy"];
  const freeAIPage = readFileSync(new URL("../cloudflare-pages/src/shared/FreeAIPage.jsx", import.meta.url), "utf8");
  const documentsHub = readFileSync(new URL("../cloudflare-pages/src/shared/FreeAIDocumentsPage.jsx", import.meta.url), "utf8");
  const modelDocument = readFileSync(new URL("../cloudflare-pages/src/shared/FreeAIModelsPage.jsx", import.meta.url), "utf8");
  const robots = readFileSync(new URL("../cloudflare-pages/public/robots.txt", import.meta.url), "utf8");
  const toolUrls = NISH_DEVTOOLS.map(tool => `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdevtools/${encodeURIComponent(tool.slug)}`);
  const discordToolUrls = NISH_DISCORD_TOOLS.map(tool => `${NISH_DEVTOOLS_SITE_ORIGIN}${getNishDiscordToolPath(tool.slug)}`);
  const documentUrls = NISH_DEVTOOL_DOCUMENTS.map(document => `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdevtools/tool-documents/${encodeURIComponent(document.slug)}`);

  assert.equal(NISH_DEVTOOLS.length, 800);
  assert.equal(NISH_DEVTOOL_DOCUMENTS.length, 800);
  assert.equal(urls.length, publicPaths.length + NISH_DEVTOOLS.length + NISH_DISCORD_TOOLS.length + NISH_DEVTOOL_DOCUMENTS.length);
  assert.equal(urls.length, 1_618);
  assert.ok(freeAIPage.includes('id="api"'), "the Free AI API guide is embedded in the canonical page listed in the sitemap");
  assert.ok(freeAIPage.includes("A simple streaming API"));
  assert.ok(freeAIPage.includes("random:free"));
  assert.ok(documentsHub.includes("FREE_AI_DOCUMENTS"));
  assert.ok(modelDocument.includes("FREE_AI_MODEL_CATALOG"));
  assert.doesNotMatch(`${freeAIPage}${documentsHub}${modelDocument}`, /Groq|OpenRouter|Cloudflare|BazaarLink|AI Horde|Kilo|Gemini|Providers &amp; capabilities/);
  assert.doesNotMatch(freeAIPage, /providerStatus|providerOrder|CONFIGURATION SNAPSHOT/);
  assert.ok(robots.includes(`Allow: ${FREE_AI_PAGE_PATH}\nAllow: ${FREE_AI_DOCUMENTS_PATH}\nAllow: ${FREE_AI_MODEL_DOCUMENT_PATH}`));
  assert.ok(robots.includes(`Disallow: ${FREE_AI_API_PATH}`));
  assert.ok(robots.includes("Disallow: /nishaichat"));
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_PAGE_PATH}`));
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_DOCUMENTS_PATH}`));
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_MODEL_DOCUMENT_PATH}`));
  assert.ok(urls.every(url => url.startsWith(`${NISH_DEVTOOLS_SITE_ORIGIN}/`)));
  assert.equal(urls.some(url => url.includes("nishcloudphone.vercel.app")), false, "only canonical public page URLs go in the Pages sitemap");
  assert.equal(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}/`), false, "the root is a redirect, not a canonical sitemap page");
  assert.equal(new Set(urls).size, urls.length);
  assert.deepEqual(urls.slice(0, publicPaths.length), publicPaths.map(path => `${NISH_DEVTOOLS_SITE_ORIGIN}${path}`));
  assert.deepEqual(urls.slice(publicPaths.length, publicPaths.length + toolUrls.length), toolUrls);
  assert.deepEqual(urls.slice(publicPaths.length + toolUrls.length, publicPaths.length + toolUrls.length + discordToolUrls.length), discordToolUrls);
  assert.deepEqual(urls.slice(publicPaths.length + toolUrls.length + discordToolUrls.length), documentUrls);
  assert.equal(xml, renderNishSitemapXml());
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'));
});

test("sitemap renderer includes paired tool and documentation URLs for the supplied catalogue", () => {
  const selectedTools = NISH_DEVTOOLS.slice(0, 3);
  const xml = renderNishSitemapXml(selectedTools, "https://example.test");
  const urls = locations(xml);
  assert.equal(urls.length, 9 + selectedTools.length * 2 + NISH_DISCORD_TOOLS.length);
  assert.ok(urls.includes(`https://example.test${NISH_DISCORD_TOOLS_ROOT}`));
  for (const tool of selectedTools) {
    assert.ok(urls.includes(`https://example.test/nishdevtools/${tool.slug}`));
    assert.ok(urls.includes(`https://example.test/nishdevtools/tool-documents/${tool.slug}`));
  }
  for (const tool of NISH_DISCORD_TOOLS) assert.ok(urls.includes(`https://example.test${getNishDiscordToolPath(tool.slug)}`));
  assert.throws(() => renderNishSitemapXml([{ slug: "duplicate" }, { slug: "duplicate" }], "https://example.test"), /Duplicate sitemap URL/);
});
