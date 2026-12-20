import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRODUCTIONS_MORE_BASE_PATH, PRODUCTIONS_MORE_CATEGORIES, PRODUCTIONS_MORE_CATALOG_ITEMS, PRODUCTIONS_MORE_HUB_PATH, PRODUCTIONS_MORE_ROUTE_PATHS, PRODUCTIONS_MORE_TOOLS, getProductionsMoreSeo, getProductionsMoreToolByPath } from "../cloudflare-pages/src/shared/productionsExpansionCatalog.js";
import { getNishSitemapEntries } from "../cloudflare-pages/src/shared/nish-devtools-sitemap.js";
import { onRequest } from "../functions/_middleware.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const home = read("../cloudflare-pages/src/shared/PublicHome.jsx");
const productionsDirectory = read("../cloudflare-pages/src/shared/ProductionsDirectoryPage.jsx");
const directoryStyles = read("../cloudflare-pages/src/shared/productions-directory.css");
const routes = read("../cloudflare-pages/src/main.jsx");
const redirects = read("../cloudflare-pages/public/_redirects");
const catalog = read("../cloudflare-pages/src/shared/ProductionsExpansionCatalog.jsx");
const catalogRegistry = read("../cloudflare-pages/src/shared/productionsExpansionCatalog.js");
const toolPage = read("../cloudflare-pages/src/shared/ProductionsExpansionTool.jsx");
const middleware = read("../functions/_middleware.js");
const headers = read("../cloudflare-pages/public/_headers");
const vite = read("../cloudflare-pages/vite.config.mjs");
const robots = read("../cloudflare-pages/public/robots.txt");
const sitemap = read("../cloudflare-pages/public/sitemap.xml");
const ad = read("../cloudflare-pages/src/shared/HilltopAd.jsx");
const adStyles = read("../cloudflare-pages/src/shared/HilltopAd.css");

const REQUIRED_TOOLS = [
  "/pdf-tools", "/watermark-studio", "/favicon-pack", "/device-info", "/typing-test", "/sketchpad",
  "/screen-recorder", "/code-shot", "/habit-tracker", "/scratchpad", "/sound-tester", "/text-encryptor",
];

test("the restored catalog exposes its 12 canonical standalone utilities and detailed tool SEO", () => {
  assert.equal(PRODUCTIONS_MORE_BASE_PATH, "/home/productions/more");
  assert.equal(PRODUCTIONS_MORE_HUB_PATH, `${PRODUCTIONS_MORE_BASE_PATH}/all`);
  assert.deepEqual(PRODUCTIONS_MORE_ROUTE_PATHS, REQUIRED_TOOLS);
  assert.equal(PRODUCTIONS_MORE_TOOLS.length, 12);
  assert.equal(new Set(PRODUCTIONS_MORE_ROUTE_PATHS).size, 12);

  for (const route of REQUIRED_TOOLS) {
    const tool = getProductionsMoreToolByPath(route);
    assert.ok(tool, `${route} resolves`);
    assert.equal(tool.clientOnly, true);
    assert.equal(getProductionsMoreToolByPath(`${route.toUpperCase()}/?from=test`), tool);
    const metadata = getProductionsMoreSeo(route);
    assert.equal(metadata.canonical, `https://nishproductions.pages.dev${route}`);
    assert.ok(metadata.title.includes(tool.title));
    assert.equal(metadata.description, tool.description);
    const graph = metadata.jsonLd["@graph"];
    const application = graph.find(item => item["@type"] === "SoftwareApplication" || item["@type"] === "WebApplication");
    assert.ok(application, `${route} has application JSON-LD`);
    assert.equal(application.url, metadata.canonical);
    const breadcrumb = graph.find(item => item["@type"] === "BreadcrumbList");
    assert.deepEqual(breadcrumb.itemListElement.map(item => item.name), ["Nish Productions", "All Productions", "More Productions", tool.shortTitle]);
    assert.equal(breadcrumb.itemListElement.at(-1).item, metadata.canonical);
  }
  assert.equal(getProductionsMoreToolByPath("/not-a-production-tool"), null);
});

test("More Productions is a searchable, category-filtered core hub with complete crawlable item links", () => {
  const metadata = getProductionsMoreSeo(PRODUCTIONS_MORE_HUB_PATH);
  assert.equal(metadata.canonical, `https://nishproductions.pages.dev${PRODUCTIONS_MORE_HUB_PATH}`);
  assert.match(metadata.title, /More Productions/);
  assert.ok(metadata.description.length > 50);
  const graph = metadata.jsonLd["@graph"];
  const page = graph.find(item => item["@type"] === "CollectionPage");
  const list = page.mainEntity;
  assert.equal(list["@type"], "ItemList");
  assert.equal(list.numberOfItems, PRODUCTIONS_MORE_CATALOG_ITEMS.length);
  assert.deepEqual(list.itemListElement.map(item => item.url), PRODUCTIONS_MORE_CATALOG_ITEMS.map(item => `https://nishproductions.pages.dev${item.path}`));

  assert.match(catalog, /type="search"/);
  assert.match(catalog, /Filter by category/);
  for (const category of PRODUCTIONS_MORE_CATEGORIES) assert.ok(catalogRegistry.includes(`"${category}"`));
  assert.match(catalog, /href=\{item\.path\}/, "catalog cards use real path anchors");
  assert.match(catalog, /requestAnimationFrame/);
  assert.match(catalog, /cancelAnimationFrame/);
  assert.match(catalog, /BATCH_SIZE = 18/);
  assert.match(catalog, /role="progressbar"/);
  assert.match(catalog, /aria-valuemin=\{0\} aria-valuemax=\{100\}/);
  assert.match(catalog, /setProgress\(Math\.min\(100/);
  assert.match(routes, /BrowserToolErrorBoundary key=\{PRODUCTIONS_MORE_HUB_PATH\}/);
  assert.match(catalog, /href="\/nishdevtools"/);
  assert.match(catalog, /href="\/nishdiscordtools"/);
});

test("Cloudflare Pages and client routing render the hub while legacy More routes redirect cleanly", () => {
  assert.match(routes, /lazy\(\(\) => import\("\.\/shared\/ProductionsExpansionCatalog\.jsx"\)\)/);
  assert.match(routes, /if \(lowerPath === PRODUCTIONS_MORE_BASE_PATH\.toLowerCase\(\)\)/);
  assert.match(routes, /to=\{`\$\{PRODUCTIONS_MORE_HUB_PATH\}\$\{window\.location\.search\}\$\{window\.location\.hash\}`\} text="Opening More Productions…"/);
  assert.match(routes, /if \(lowerPath === PRODUCTIONS_MORE_HUB_PATH\.toLowerCase\(\)\)/);
  assert.match(routes, /BrowserToolErrorBoundary key=\{PRODUCTIONS_MORE_HUB_PATH\} title="More Productions"/);
  assert.match(routes, /<ProductionsExpansionCatalog \/>/);
  assert.match(redirects, /^\/home\/productions\/more \/home\/productions\/more\/all 301$/m);
  assert.match(redirects, /^\/home\/productions\/more\/ \/home\/productions\/more\/all 301$/m);
  assert.match(redirects, /^\/home\/productions\/more\/all\/ \/home\/productions\/more\/all 301$/m);
  assert.doesNotMatch(redirects, /^\/home\/productions\/more\/all\s+\/home\/productions\s+301$/m);
});

test("home keeps its production cards while More Productions lives on the All Productions page", () => {
  assert.match(home, /featuredProjects\.map\(\(project, index\) => <ProjectCard/);
  assert.match(home, /className="np-project-grid" id="featured-project-cards"/);
  assert.match(home, /className="np-view-all-productions" href=\{cloudflareHref\("\/home\/productions", deployment\)\}/);
  assert.doesNotMatch(home, /np-more-productions-link|More Productions|\/home\/productions\/more\/all/);
  assert.doesNotMatch(home, /\/home\/productions\/more#|#\/home\/productions\/more/);
  assert.match(productionsDirectory, /className="production-home-link production-more-link" href="\/home\/productions\/more\/all" aria-label="Explore More Productions">More Productions/);
  assert.match(productionsDirectory, /import "\.\/productions-directory\.css"/);
  assert.match(directoryStyles, /\.production-more-link\s*\{/);
});

test("sitemap and robots list the public canonical hub and all 12 utilities", () => {
  const entries = getNishSitemapEntries();
  assert.ok(entries.some(entry => entry.url === `https://nishproductions.pages.dev${PRODUCTIONS_MORE_HUB_PATH}`));
  assert.ok(sitemap.includes(`<loc>https://nishproductions.pages.dev${PRODUCTIONS_MORE_HUB_PATH}</loc>`));
  for (const route of REQUIRED_TOOLS) {
    assert.ok(entries.some(entry => entry.url === `https://nishproductions.pages.dev${route}`), `${route} is in the sitemap registry`);
    assert.ok(sitemap.includes(`<loc>https://nishproductions.pages.dev${route}</loc>`), `${route} is in the generated sitemap`);
  }
  assert.ok(robots.includes("Allow: /"));
  assert.ok(robots.includes(`Allow: ${PRODUCTIONS_MORE_HUB_PATH}`));
  assert.ok(robots.includes("Sitemap: https://nishproductions.pages.dev/sitemap.xml"));
  assert.match(vite, /renderMoreProductionsHubFallback/);
  assert.match(vite, /verifyStaticSeoRoutes\(\)/);
  assert.match(vite, /Canonical mismatch for \$\{route\}/);
  assert.match(vite, /Open Graph or Twitter metadata mismatch/);
  assert.match(vite, /getNishSitemapEntries\(\)/);
});

test("the hub and standalone utility routes remain indexable behind security middleware", async () => {
  assert.match(middleware, /path === PRODUCTIONS_MORE_HUB_PATH/);
  assert.match(middleware, /isPublicIndexablePage/);
  assert.match(headers, /Content-Security-Policy:/);
  assert.match(headers, /X-Content-Type-Options: nosniff/);
  assert.doesNotMatch(headers, /X-Robots-Tag:\s*noindex/i);
  for (const path of [PRODUCTIONS_MORE_HUB_PATH, ...REQUIRED_TOOLS]) {
    const response = await onRequest({
      request: new Request(`https://nishproductions.pages.dev${path}`),
      next: async () => new Response("ok"),
    });
    assert.equal(response.headers.get("X-Robots-Tag"), null, `${path} remains indexable`);
    assert.match(response.headers.get("Content-Security-Policy"), /default-src 'self'/);
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  }
});

test("standalone tool inputs render safely and restrict external URLs and links", () => {
  assert.match(toolPage, /function validHttpUrl\(value\)/);
  assert.match(toolPage, /\["http:", "https:"\]\.includes\(url\.protocol\)/);
  assert.match(toolPage, /!url\.username && !url\.password/);
  assert.match(toolPage, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(toolPage, /innerHTML|dangerouslySetInnerHTML|\beval\s*\(|\bnew\s+Function\s*\(/);
  assert.doesNotMatch(toolPage, /\bfetch\s*\(/, "these standalone utilities do not use a server or remote API");
  assert.doesNotMatch(toolPage, /^\s*console\.(?:log|debug|info|warn|error)\s*\(/m, "private input is not logged");
  assert.match(toolPage, /More Productions/);
});

test("local file URLs, timers, media tracks, and AudioContext resources are cleaned up", () => {
  assert.match(toolPage, /URL\.createObjectURL/);
  assert.match(toolPage, /URL\.revokeObjectURL/);
  assert.match(toolPage, /clearTimeout\(timer\)/);
  assert.match(toolPage, /clearInterval\(timer\)/);
  assert.match(toolPage, /stopTracks\(displayStream\.current\)/);
  assert.match(toolPage, /contextRef\.current\.close\(\)/);
  assert.match(toolPage, /context\.close\(\)/);
  assert.match(toolPage, /mounted\.current = false/);
});

test("fixed-height ad slots fail softly when blocked without pushing content around", () => {
  assert.match(ad, /script\.addEventListener\("error"/);
  assert.match(ad, /Ad unavailable\. You can continue using the service\./);
  assert.match(adStyles, /height:124px;min-height:124px;max-height:124px/);
  assert.match(adStyles, /height:88px;min-height:88px;max-height:88px/);
  assert.match(adStyles, /hilltopAdFallback/);
});
