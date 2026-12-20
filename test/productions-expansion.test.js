import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PRODUCTIONS_MORE_BASE_PATH,
  PRODUCTIONS_MORE_HUB_PATH,
  PRODUCTIONS_MORE_ROUTE_PATHS,
  PRODUCTIONS_MORE_TOOLS,
  getProductionsMoreSeo,
  getProductionsMoreToolByPath,
} from "../cloudflare-pages/src/shared/productionsExpansionCatalog.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const home = read("../cloudflare-pages/src/shared/PublicHome.jsx");
const homeStyles = read("../cloudflare-pages/src/shared/globals.css");
const routes = read("../cloudflare-pages/src/main.jsx");
const redirects = read("../cloudflare-pages/public/_redirects");
const toolPage = read("../cloudflare-pages/src/shared/ProductionsExpansionTool.jsx");
const luauPage = read("../cloudflare-pages/src/shared/LuauAuditorTool.jsx");
const browserCatalog = read("../cloudflare-pages/src/shared/browser-tools-catalog.js");
const middleware = read("../functions/_middleware.js");
const headers = read("../cloudflare-pages/public/_headers");
const vite = read("../cloudflare-pages/vite.config.mjs");
const robots = read("../cloudflare-pages/public/robots.txt");
const sitemap = read("../cloudflare-pages/public/sitemap.xml");

const REQUIRED_TOOLS = [
  "/pdf-tools", "/watermark-studio", "/favicon-pack", "/device-info", "/typing-test", "/sketchpad",
  "/screen-recorder", "/code-shot", "/habit-tracker", "/scratchpad", "/sound-tester", "/text-encryptor",
];

test("legacy More Productions URLs redirect to All Productions and standalone utilities remain registered", () => {
  assert.equal(PRODUCTIONS_MORE_BASE_PATH, "/home/productions/more");
  assert.equal(PRODUCTIONS_MORE_HUB_PATH, `${PRODUCTIONS_MORE_BASE_PATH}/all`);
  assert.deepEqual(PRODUCTIONS_MORE_ROUTE_PATHS, REQUIRED_TOOLS);
  assert.equal(PRODUCTIONS_MORE_TOOLS.length, 12);
  assert.equal(new Set(PRODUCTIONS_MORE_ROUTE_PATHS).size, 12);
  for (const path of REQUIRED_TOOLS) {
    const tool = getProductionsMoreToolByPath(path);
    assert.ok(tool, `${path} resolves`);
    assert.equal(tool.clientOnly, true);
    assert.equal(getProductionsMoreToolByPath(`${path.toUpperCase()}/?from=test`), tool);
    const metadata = getProductionsMoreSeo(path);
    assert.equal(metadata.canonical, `https://nishproductions.pages.dev${path}`);
    const breadcrumb = metadata.jsonLd["@graph"].find(item => item["@type"] === "BreadcrumbList");
    assert.equal(breadcrumb.itemListElement[1].name, "All Productions");
    assert.equal(breadcrumb.itemListElement[1].item, "https://nishproductions.pages.dev/home/productions");
  }
  assert.equal(getProductionsMoreToolByPath("/not-a-production-tool"), null);
  assert.equal(getProductionsMoreSeo(PRODUCTIONS_MORE_HUB_PATH), null, "the retired hub has no page metadata");
  assert.match(routes, /lowerPath === PRODUCTIONS_MORE_BASE_PATH\.toLowerCase\(\) \|\| lowerPath === PRODUCTIONS_MORE_HUB_PATH\.toLowerCase\(\)/);
  assert.match(routes, /RouteRedirect to=\{`\$\{HOME_PRODUCTIONS_PATH\}\$\{window\.location\.search\}\$\{window\.location\.hash\}`\} text="Opening All Productions…"/);
  assert.doesNotMatch(routes, /ProductionsExpansionCatalog/);
  assert.match(redirects, /^\/home\/productions\/more \/home\/productions 301$/m);
  assert.match(redirects, /^\/home\/productions\/more\/ \/home\/productions 301$/m);
  assert.match(redirects, /^\/home\/productions\/more\/all \/home\/productions 301$/m);
  assert.match(redirects, /^\/home\/productions\/more\/all\/ \/home\/productions 301$/m);
});

test("home exposes All Productions but no More Productions button or URL", () => {
  assert.doesNotMatch(home, /More Productions|np-more-productions-link|\/home\/productions\/more/);
  assert.match(home, /<a href=\{cloudflareHref\("\/home\/productions", deployment\)\}>All Productions<\/a>/);
  assert.match(home, /className="np-view-all-productions" href=\{cloudflareHref\("\/home\/productions", deployment\)\}/);
  assert.doesNotMatch(homeStyles, /np-more-productions-link/);
  assert.doesNotMatch(home, /BrowserToolsCatalog|browser-tools-catalog/);
  assert.match(home, /Footer policies[\s\S]*Terms of Service[\s\S]*Privacy Policy/);
});

test("standalone tools and browser tool breadcrumbs lead to All Productions", () => {
  assert.match(toolPage, /<a href=\{HOME_PRODUCTIONS_PATH\}>All Productions<\/a>/);
  assert.match(toolPage, /<a href=\{HOME_PRODUCTIONS_PATH\}>← All Productions<\/a>/);
  assert.doesNotMatch(toolPage, /More Productions|PRODUCTIONS_MORE_HUB_PATH/);
  assert.match(luauPage, /href="\/home\/productions">All Productions ↗/);
  assert.match(luauPage, /href="\/home\/productions">← All Productions/);
  assert.doesNotMatch(luauPage, /More Productions|\/home\/productions\/more/);
  assert.match(browserCatalog, /: "\/home\/productions"/);
  assert.match(browserCatalog, /: "All Productions"/);
});

test("retired hub is not emitted or indexed, while live standalone utilities keep sitemap entries", () => {
  assert.doesNotMatch(vite, /renderMoreProductionsHubFallback|moreProductionsPath|PRODUCTIONS_MORE_HUB_PATH/);
  assert.match(vite, /for \(const tool of PRODUCTIONS_MORE_TOOLS\)/);
  assert.match(vite, /renderMoreProductionsToolFallback/);
  assert.match(middleware, /const PUBLIC_PRODUCTIONS_MORE_PATHS = new Set\(PRODUCTIONS_MORE_ROUTE_PATHS\)/);
  assert.doesNotMatch(middleware, /PRODUCTIONS_MORE_HUB_PATH/);
  assert.ok(robots.includes("User-agent: *\nAllow: /\n"));
  assert.doesNotMatch(sitemap, /<loc>https:\/\/nishproductions\.pages\.dev\/home\/productions\/more\/all<\/loc>/);
  for (const path of REQUIRED_TOOLS) assert.ok(sitemap.includes(`<loc>https://nishproductions.pages.dev${path}</loc>`), `${path} remains indexable`);
});

test("tool implementations are browser-only, safely render text, and clean up local resources", () => {
  assert.match(toolPage, /await import\("pdf-lib"\)/);
  assert.match(toolPage, /await import\("fflate"\)/);
  assert.match(toolPage, /getDisplayMedia/);
  assert.match(toolPage, /getUserMedia/);
  assert.match(toolPage, /new MediaRecorder/);
  assert.match(toolPage, /setInterval\(update, 100\)/);
  assert.match(toolPage, /clearInterval\(timer\)/);
  assert.match(toolPage, /copyPages\(source, item\.pageOrder\)/);
  assert.match(toolPage, /pageIndices = positions\.map\(position => selected\.pageOrder\[position\]\)/);
  assert.match(toolPage, /function removeSelectedPage\(\)/);
  assert.match(toolPage, /function getSoundPlan\(effect, frequency, duration\)/);
  assert.match(toolPage, /SOUND_EFFECTS = Object\.freeze/);
  assert.match(toolPage, /URL\.createObjectURL/);
  assert.match(toolPage, /URL\.revokeObjectURL/);
  assert.match(toolPage, /clearTimeout\(timer\)/);
  assert.match(toolPage, /AudioContextConstructor/);
  assert.match(toolPage, /contextRef\.current\.close\(\)/);
  assert.match(toolPage, /crypto\.subtle\.encrypt/);
  assert.match(toolPage, /crypto\.subtle\.decrypt/);
  assert.match(toolPage, /localStorage\.setItem/);
  assert.match(toolPage, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(toolPage, /innerHTML|dangerouslySetInnerHTML|\beval\s*\(|\bnew\s+Function\s*\(/);
  assert.doesNotMatch(toolPage, /\bfetch\s*\(/);
});

test("media permissions, secure headers, and individual utility static SEO pages remain configured", () => {
  for (const source of [headers, middleware]) {
    assert.match(source, /microphone=\(self\)/);
    assert.match(source, /display-capture=\(self\)/);
    assert.match(source, /Referrer-Policy/);
  }
  assert.match(middleware, /Content-Security-Policy/);
  assert.match(vite, /renderMoreProductionsToolFallback/);
  assert.match(vite, /for \(const tool of PRODUCTIONS_MORE_TOOLS\)/);
  assert.match(vite, /allowedHosts: \["\.e2b\.app"\]/);
  assert.doesNotMatch(vite, /allowedHosts: true/);
});
