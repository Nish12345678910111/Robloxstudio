import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PRODUCTIONS_MORE_BASE_PATH,
  PRODUCTIONS_MORE_CATEGORIES,
  PRODUCTIONS_MORE_CATALOG_ITEMS,
  PRODUCTIONS_MORE_HUB_PATH,
  PRODUCTIONS_MORE_ROUTE_PATHS,
  PRODUCTIONS_MORE_TOOLS,
  getProductionsMoreSeo,
  getProductionsMoreToolByPath,
} from "../cloudflare-pages/src/shared/productionsExpansionCatalog.js";
import { PRODUCTION_SUITES } from "../cloudflare-pages/src/shared/productionsRegistry.ts";
import { BROWSER_TOOL_ROUTES } from "../cloudflare-pages/src/shared/browser-tools-catalog.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const home = read("../cloudflare-pages/src/shared/PublicHome.jsx");
const homeStyles = read("../cloudflare-pages/src/shared/globals.css");
const routes = read("../cloudflare-pages/src/main.jsx");
const redirects = read("../cloudflare-pages/public/_redirects");
const toolPage = read("../cloudflare-pages/src/shared/ProductionsExpansionTool.jsx");
const catalogPage = read("../cloudflare-pages/src/shared/ProductionsExpansionCatalog.jsx");
const middleware = read("../functions/_middleware.js");
const headers = read("../cloudflare-pages/public/_headers");
const vite = read("../cloudflare-pages/vite.config.mjs");
const robots = read("../cloudflare-pages/public/robots.txt");

const REQUIRED_TOOLS = [
  "/pdf-tools", "/watermark-studio", "/favicon-pack", "/device-info", "/typing-test", "/sketchpad",
  "/screen-recorder", "/code-shot", "/habit-tracker", "/scratchpad", "/sound-tester", "/text-encryptor",
];

test("More Productions registers exactly twelve unique browser-only tool routes and six catalog categories", () => {
  assert.deepEqual(PRODUCTIONS_MORE_ROUTE_PATHS, REQUIRED_TOOLS);
  assert.equal(PRODUCTIONS_MORE_TOOLS.length, 12);
  assert.equal(new Set(PRODUCTIONS_MORE_ROUTE_PATHS).size, 12);
  assert.deepEqual(PRODUCTIONS_MORE_CATEGORIES, ["All", "PDF & Files", "Media & Design", "Developer", "Productivity", "Roblox & Discord"]);
  assert.equal(PRODUCTIONS_MORE_CATALOG_ITEMS.length, PRODUCTION_SUITES.length + PRODUCTION_SUITES.reduce((sum, suite) => sum + suite.tools.length, 0) + BROWSER_TOOL_ROUTES.filter(route => route.source.type !== "production").length + 12);
  assert.ok(PRODUCTIONS_MORE_CATALOG_ITEMS.some(item => item.kind === "Browser utility" && item.category === "Roblox & Discord"));
  assert.ok(PRODUCTIONS_MORE_CATALOG_ITEMS.some(item => item.kind === "Production suite"));
  assert.ok(PRODUCTIONS_MORE_CATALOG_ITEMS.some(item => item.kind.endsWith("tool") && !item.isNew));
  assert.ok(PRODUCTIONS_MORE_CATALOG_ITEMS.filter(item => item.isNew).length === 12);
  for (const path of REQUIRED_TOOLS) {
    const tool = getProductionsMoreToolByPath(path);
    assert.ok(tool, `${path} resolves`);
    assert.equal(tool.clientOnly, true);
    assert.equal(getProductionsMoreToolByPath(`${path.toUpperCase()}/?from=test`), tool);
  }
  assert.equal(getProductionsMoreToolByPath("/not-a-production-tool"), null);
});

test("hub and tool SEO metadata is unique, canonical, and includes breadcrumb, HowTo, and FAQ data", () => {
  const hub = getProductionsMoreSeo(PRODUCTIONS_MORE_HUB_PATH);
  assert.equal(hub.canonical, `https://nishproductions.pages.dev${PRODUCTIONS_MORE_HUB_PATH}`);
  assert.ok(hub.title && hub.description);
  assert.ok(hub.guide.length >= 3);
  assert.ok(hub.faqs.length >= 2);
  const titles = new Set([hub.title]);
  const descriptions = new Set([hub.description]);
  for (const tool of PRODUCTIONS_MORE_TOOLS) {
    const seo = getProductionsMoreSeo(tool.path);
    assert.equal(seo.canonical, `https://nishproductions.pages.dev${tool.path}`);
    assert.ok(seo.title.length <= 70, `${tool.path} title is concise`);
    assert.ok(seo.description.length <= 160, `${tool.path} description is concise`);
    assert.ok(!titles.has(seo.title), `${tool.path} title is unique`);
    assert.ok(!descriptions.has(seo.description), `${tool.path} description is unique`);
    assert.ok(seo.keywords.length >= 4);
    assert.ok(seo.guide.length >= 3);
    assert.ok(seo.faqs.length >= 2);
    const graph = seo.jsonLd["@graph"];
    assert.ok(graph.some(item => item["@type"] === "SoftwareApplication"));
    assert.ok(graph.some(item => item["@type"] === "BreadcrumbList"));
    assert.ok(graph.some(item => item["@type"] === "HowTo"));
    assert.ok(graph.some(item => item["@type"] === "FAQPage"));
    assert.ok(graph.find(item => item["@type"] === "BreadcrumbList").itemListElement.length >= 4);
    titles.add(seo.title); descriptions.add(seo.description);
  }
});

test("homepage gains only the requested More Productions entry without changing the production grid", () => {
  assert.equal((home.match(/np-more-productions-link/g) || []).length, 1);
  assert.match(home, /np-more-productions-link" href=\{cloudflareHref\("\/home\/productions\/more\/all", deployment\)\}>More Productions/);
  assert.match(homeStyles, /\.np-more-productions-link[\s{]/);
  assert.match(home, /<div className="np-project-grid" id="featured-project-cards">\{featuredProjects\.map\(\(project, index\) => <ProjectCard key=\{project\.name\} project=\{project\} index=\{index\} presence=\{deployment === "cloudflare" \? presence : null\} \/>\)\}<\/div>/);
  assert.match(home, /className="np-view-all-productions" href=\{cloudflareHref\("\/home\/productions", deployment\)\}/);
  assert.doesNotMatch(home, /np-project-grid[^\n]*More Productions/);
  assert.doesNotMatch(home, /BrowserToolsCatalog|browser-tools-catalog/, "the home page ends its production list at More Productions instead of rendering another tools catalog below it");
  assert.ok(home.indexOf("np-more-productions-link") < home.indexOf('<footer className="np-site-footer">'));
  assert.match(home, /Footer policies[\s\S]*Terms of Service[\s\S]*Privacy Policy/);
});

test("catalog routing is lazy, client redirects normalize the base path, and tool routes have isolated boundaries", () => {
  assert.match(routes, /lazy\(\(\) => import\("\.\/shared\/ProductionsExpansionCatalog\.jsx"\)\)/);
  assert.match(routes, /lazy\(\(\) => import\("\.\/shared\/ProductionsExpansionTool\.jsx"\)\)/);
  assert.match(routes, /lowerPath === PRODUCTIONS_MORE_BASE_PATH\.toLowerCase\(\)/);
  assert.match(routes, /to=\{`\$\{PRODUCTIONS_MORE_HUB_PATH\}\$\{window\.location\.search\}\$\{window\.location\.hash\}`\}/);
  assert.match(routes, /BrowserToolErrorBoundary key=\{productionsMoreTool\.path\} title=\{productionsMoreTool\.title\}/);
  assert.match(routes, /getProductionsMoreToolByPath\(path\)/);
  assert.match(redirects, /^\/home\/productions\/more \/home\/productions\/more\/all 301$/m);
  assert.match(redirects, /^\/home\/productions\/more\/ \/home\/productions\/more\/all 301$/m);
  assert.ok(middleware.includes("PRODUCTIONS_MORE_HUB_PATH"));
  for (const path of [PRODUCTIONS_MORE_HUB_PATH, ...REQUIRED_TOOLS]) assert.ok(middleware.includes("PUBLIC_PRODUCTIONS_MORE_PATHS.has(path)"));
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
  assert.ok(catalogPage.includes("PRODUCTIONS_MORE_CATEGORIES"));
  assert.ok(catalogPage.includes("count + BATCH_SIZE"));
  assert.ok(catalogPage.includes("A–Z"));
  assert.ok(catalogPage.includes("Newest"));
  assert.ok(catalogPage.includes("Category"));
});

test("media permissions, secure headers, static route SEO, and robots indexing are configured", () => {
  for (const source of [headers, middleware]) {
    assert.match(source, /microphone=\(self\)/);
    assert.match(source, /display-capture=\(self\)/);
    assert.match(source, /Referrer-Policy/);
  }
  assert.match(middleware, /Content-Security-Policy/);
  assert.match(vite, /renderMoreProductionsHubFallback/);
  assert.match(vite, /renderMoreProductionsToolFallback/);
  assert.match(vite, /PRODUCTIONS_MORE_HUB_PATH\.slice\(1\)/);
  assert.match(vite, /for \(const tool of PRODUCTIONS_MORE_TOOLS\)/);
  assert.match(vite, /allowedHosts: \["\.e2b\.app"\]/);
  assert.doesNotMatch(vite, /allowedHosts: true/);
  assert.ok(robots.includes("User-agent: *\nAllow: /\n"));
  assert.doesNotMatch(robots, /Disallow: \/home\/productions\/more|Disallow: \/(?:pdf-tools|watermark-studio|favicon-pack|device-info|typing-test|sketchpad|screen-recorder|code-shot|habit-tracker|scratchpad|sound-tester|text-encryptor)/);
});
