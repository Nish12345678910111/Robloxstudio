import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NISH_DEVTOOLS } from "../cloudflare-pages/src/shared/nish-devtools-catalog.js";
import { NISH_DEVTOOL_DOCUMENTS } from "../cloudflare-pages/src/shared/nish-devtools-documents.js";
import { NISH_DEVTOOLS_SITE_ORIGIN } from "../cloudflare-pages/src/shared/nish-devtools-seo.js";
import { renderNishSitemapXml } from "../cloudflare-pages/src/shared/nish-devtools-sitemap.js";

const readSitemap = () => readFileSync(new URL("../cloudflare-pages/public/sitemap.xml", import.meta.url), "utf8");
const locations = xml => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);

test("Cloudflare sitemap contains all public, tool, and tool-document routes exactly once", () => {
  const xml = readSitemap();
  const urls = locations(xml);
  const publicPaths = ["/", "/home", "/nishdevtools", "/nishdevtools/tool-documents", "/chat", "/nishaichat", "/free_ai/web", "/terms", "/privacy"];
  const freeAIPage = readFileSync(new URL("../cloudflare-pages/src/shared/FreeAIPage.jsx", import.meta.url), "utf8");
  const toolUrls = NISH_DEVTOOLS.map(tool => `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdevtools/${encodeURIComponent(tool.slug)}`);
  const documentUrls = NISH_DEVTOOL_DOCUMENTS.map(document => `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdevtools/tool-documents/${encodeURIComponent(document.slug)}`);

  assert.equal(NISH_DEVTOOLS.length, 800);
  assert.equal(NISH_DEVTOOL_DOCUMENTS.length, 800);
  assert.equal(urls.length, 9 + NISH_DEVTOOLS.length + NISH_DEVTOOL_DOCUMENTS.length);
  assert.equal(urls.length, 1_609);
  assert.ok(freeAIPage.includes('id="api"'), "the Free AI API guide is embedded in the canonical page listed in the sitemap");
  assert.ok(freeAIPage.includes("A simple streaming API"));
  assert.equal(new Set(urls).size, urls.length);
  assert.deepEqual(urls.slice(0, publicPaths.length), publicPaths.map(path => `${NISH_DEVTOOLS_SITE_ORIGIN}${path}`));
  assert.deepEqual(urls.slice(publicPaths.length, publicPaths.length + toolUrls.length), toolUrls);
  assert.deepEqual(urls.slice(publicPaths.length + toolUrls.length), documentUrls);
  assert.equal(xml, renderNishSitemapXml());
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'));
});

test("sitemap renderer includes paired tool and documentation URLs for the supplied catalogue", () => {
  const selectedTools = NISH_DEVTOOLS.slice(0, 3);
  const xml = renderNishSitemapXml(selectedTools, "https://example.test");
  const urls = locations(xml);
  assert.equal(urls.length, 9 + selectedTools.length * 2);
  for (const tool of selectedTools) {
    assert.ok(urls.includes(`https://example.test/nishdevtools/${tool.slug}`));
    assert.ok(urls.includes(`https://example.test/nishdevtools/tool-documents/${tool.slug}`));
  }
  assert.throws(() => renderNishSitemapXml([{ slug: "duplicate" }, { slug: "duplicate" }], "https://example.test"), /Duplicate sitemap URL/);
});
