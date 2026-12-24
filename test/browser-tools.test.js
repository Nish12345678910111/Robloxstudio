import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BROWSER_TOOL_PATHS,
  BROWSER_TOOL_ROUTES,
  BROWSER_TOOLS_ORIGIN,
  getBrowserToolRouteByPath,
  getBrowserToolRouteBySource,
  getBrowserToolSeo,
  normalizeBrowserToolPath,
} from "../cloudflare-pages/src/shared/browser-tools-catalog.js";
import { NISH_DEVTOOLS, NISH_DEVTOOL_BY_SLUG } from "../cloudflare-pages/src/shared/nish-devtools-catalog.js";
import { NISH_DISCORD_TOOL_BY_SLUG, getNishDiscordToolPath, getNishDiscordToolSeo } from "../cloudflare-pages/src/shared/nish-discord-tools-seo.js";
import { getNishDevToolSeo } from "../cloudflare-pages/src/shared/nish-devtools-seo.js";
import { getProductionSeo, PRODUCTIONS_BY_SLUG } from "../cloudflare-pages/src/shared/productionsRegistry.ts";
import { getNishDevToolSample } from "../cloudflare-pages/src/shared/nish-devtools-samples.js";
import { runNishDevTool } from "../cloudflare-pages/src/shared/nish-devtools-core.js";
import { auditLuauSource } from "../cloudflare-pages/src/shared/luau-auditor.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

function seoFor(route) {
  if (route.source.type === "discord") return getNishDiscordToolSeo(route.source.slug);
  if (route.source.type === "devtool") return getNishDevToolSeo(NISH_DEVTOOL_BY_SLUG.get(route.source.slug));
  if (route.source.type === "production") return getProductionSeo(route.source.suiteSlug, route.source.toolSlug);
  return getBrowserToolSeo(route);
}

test("the browser-tool inventory matches the 51 requested canonical leaf routes", () => {
  assert.equal(BROWSER_TOOL_ROUTES.length, 51);
  assert.equal(BROWSER_TOOL_PATHS.length, 51);
  assert.equal(new Set(BROWSER_TOOL_PATHS).size, 51);
  assert.equal(BROWSER_TOOL_ROUTES.filter(route => route.family === "nishdiscordtools").length, 9);
  assert.equal(BROWSER_TOOL_ROUTES.filter(route => route.family === "devtools").length, 12);
  assert.equal(BROWSER_TOOL_ROUTES.filter(route => route.family === "tools").length, 30);
  assert.equal(BROWSER_TOOL_ROUTES.filter(route => route.category === "Roblox & Creator").length, 10);
  assert.equal(BROWSER_TOOL_ROUTES.filter(route => route.category === "Everyday & Operations").length, 20);
  assert.equal(BROWSER_TOOL_ROUTES.filter(route => route.source.type === "devtool").length, 36);
  assert.equal(BROWSER_TOOL_ROUTES.filter(route => route.source.type === "production").length, 5);
  assert.equal(BROWSER_TOOL_ROUTES.filter(route => route.source.type === "discord").length, 9);
  assert.equal(BROWSER_TOOL_ROUTES.filter(route => route.source.type === "custom").length, 1);
  assert.deepEqual(BROWSER_TOOL_ROUTES.filter(route => route.source.type === "custom").map(route => route.path), ["/tools/luau-auditor"]);

  for (const route of BROWSER_TOOL_ROUTES) {
    assert.equal(getBrowserToolRouteByPath(route.path), route);
    assert.equal(getBrowserToolRouteByPath(`${route.path.toUpperCase()}/`), route);
    assert.equal(normalizeBrowserToolPath(`${route.path}/?view=full`), route.path);
    assert.equal(route.clientOnly, true);
    assert.ok(route.title && route.description && route.keywords.length >= 4);
    assert.equal(route.guide.length, 3);
    assert.ok(route.faqs.length >= 2);
    if (route.source.type === "devtool") {
      assert.ok(NISH_DEVTOOL_BY_SLUG.has(route.source.slug), `${route.path} reuses a registered DevTool processor`);
      assert.equal(getBrowserToolRouteBySource("devtool", { slug: route.source.slug }), route);
    } else if (route.source.type === "discord") {
      assert.ok(NISH_DISCORD_TOOL_BY_SLUG.has(route.source.slug), `${route.path} reuses a registered Discord tool`);
      assert.equal(getNishDiscordToolPath(route.source.slug), route.path);
    } else if (route.source.type === "production") {
      const suite = PRODUCTIONS_BY_SLUG.get(route.source.suiteSlug);
      assert.ok(suite?.tools.some(tool => tool.slug === route.source.toolSlug), `${route.path} reuses a registered production tool`);
      assert.equal(getBrowserToolRouteBySource("production", route.source), route);
    }
  }
  assert.equal(getBrowserToolRouteByPath("/tools/not-a-real-tool"), null);
});

test("every requested leaf route has unique index metadata and FAQ/HowTo data", () => {
  const titles = new Set();
  const descriptions = new Set();
  for (const route of BROWSER_TOOL_ROUTES) {
    const metadata = seoFor(route);
    assert.ok(metadata.title && metadata.title.length <= 70, `${route.path} has a concise unique title`);
    assert.ok(metadata.description && metadata.description.length <= 160, `${route.path} has a concise description`);
    assert.equal(metadata.canonical, `${BROWSER_TOOLS_ORIGIN}${route.path}`);
    assert.ok(metadata.keywords.length >= 4, `${route.path} has search keywords`);
    const breadcrumb = metadata.jsonLd["@graph"].find(node => node["@type"] === "BreadcrumbList");
    const expectedParent = route.family === "nishdiscordtools" ? `${BROWSER_TOOLS_ORIGIN}/nishdiscordtools` : route.family === "devtools" ? `${BROWSER_TOOLS_ORIGIN}/nishdevtools` : `${BROWSER_TOOLS_ORIGIN}/home/productions`;
    assert.equal(breadcrumb.itemListElement[1].item, expectedParent, `${route.path} has a live canonical parent breadcrumb`);
    assert.ok(metadata.jsonLd["@graph"].some(node => node["@type"] === "SoftwareApplication"), `${route.path} has software metadata`);
    assert.ok(metadata.jsonLd["@graph"].some(node => node["@type"] === "FAQPage"), `${route.path} has FAQ schema`);
    assert.ok(!titles.has(metadata.title), `duplicate title: ${metadata.title}`);
    assert.ok(!descriptions.has(metadata.description), `duplicate description: ${metadata.description}`);
    titles.add(metadata.title);
    descriptions.add(metadata.description);
  }
  assert.equal(titles.size, 51);
  assert.equal(descriptions.size, 51);
});

test("mapped DevTools routes provide valid samples for text tools and local media tools", async () => {
  const jsonCsvTool = NISH_DEVTOOL_BY_SLUG.get("json-csv");
  const jsonCsvSample = getNishDevToolSample(jsonCsvTool);
  const csv = await runNishDevTool(jsonCsvTool.slug, jsonCsvSample.input, [], jsonCsvSample.options);
  assert.match(csv.text, /name,score/);
  assert.match(csv.text, /Ada,92/);

  const jwtTool = NISH_DEVTOOL_BY_SLUG.get("jwt-decoder");
  const jwtSample = getNishDevToolSample(jwtTool);
  const decodedJwt = await runNishDevTool(jwtTool.slug, jwtSample.input, [], jwtSample.options);
  assert.equal(JSON.parse(decodedJwt.text).verified, false);

  const unitTool = NISH_DEVTOOL_BY_SLUG.get("unit-converter");
  const unitSample = getNishDevToolSample(unitTool);
  const unitResult = await runNishDevTool(unitTool.slug, unitSample.input, [], unitSample.options);
  assert.match(unitResult.text, /1024 MB = 1024000 kB/);

  for (const slug of ["image-converter", "thumbnail-previewer"]) {
    const sample = getNishDevToolSample(NISH_DEVTOOL_BY_SLUG.get(slug));
    assert.equal(sample.sampleFiles.length, 1, `${slug} loads a safe local image sample`);
    assert.equal(sample.sampleFiles[0].type, "image/svg+xml");
    assert.match(sample.note, /generated locally and never uploaded/);
  }
  const audioSample = getNishDevToolSample(NISH_DEVTOOL_BY_SLUG.get("audio-converter"));
  assert.equal(audioSample.input, "");
  assert.equal(audioSample.sampleFiles.length, 0);
  assert.match(audioSample.note, /Choose a local media file/);

  const thumbnailRoute = getBrowserToolRouteByPath("/tools/yt-preview");
  assert.match(thumbnailRoute.description, /downloaded YouTube or social image/);
  assert.match(thumbnailRoute.description, /never uploaded/);
});

test("the Luau auditor reports static suggestions without matching comments or string literals", () => {
  const report = auditLuauSource(`-- loadstring(\"do not report comments\") require(12345)
local harmless = \"HttpService:GetAsync(\\\"https://example.test\\\")\"
local event = game.ReplicatedStorage.Request

event.OnServerEvent:Connect(function(player, assetId)
    local module = require(123456789)
    local code = loadstring(source)
    while true do task.wait() end
end)`);
  const ids = new Set(report.findings.map(item => item.id));
  assert.ok(ids.has("remote-server"));
  assert.ok(ids.has("asset-require"));
  assert.ok(ids.has("loadstring"));
  assert.ok(ids.has("busy-loop"));
  assert.equal(report.findings.filter(item => item.id === "legacy-wait").length, 0, "task.wait is not treated as legacy wait");
  assert.equal(report.findings.filter(item => item.id === "server-http").length, 0, "HTTP-like text in a string is ignored");
  assert.ok(report.findings.every(item => item.line > 0 && item.snippet));
  assert.match(report.note, /does not execute Luau/);
  const masked = auditLuauSource(`--[[ loadstring(source) require(555) ]]
local hidden = [=[while true do HttpService:GetAsync(url) end]=]
HttpService:GetAsync(url)`);
  assert.deepEqual(masked.findings.map(item => item.id), ["server-http"]);
  assert.equal(masked.findings[0].line, 3);
  const datastore = auditLuauSource('local playerDataStore = DataStoreService:GetDataStore("players")\nplayerDataStore:GetAsync("key")');
  assert.deepEqual(datastore.findings.map(item => item.id), ["datastore-read"]);
  assert.throws(() => auditLuauSource("  \n"), /Paste Luau code/);
  assert.throws(() => auditLuauSource("x".repeat(100_001)), /100,000 characters/);
});

test("the catalog and individual workspaces are lazy, progressive, responsive, and isolated", () => {
  const home = read("../cloudflare-pages/src/shared/PublicHome.jsx");
  const productionsDirectory = read("../cloudflare-pages/src/shared/ProductionsDirectoryPage.jsx");
  const catalog = read("../cloudflare-pages/src/shared/BrowserToolsCatalog.jsx");
  const devtools = read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx");
  const discord = read("../cloudflare-pages/src/shared/NishDiscordToolsPage.jsx");
  const app = read("../cloudflare-pages/src/main.jsx");
  const catalogCss = read("../cloudflare-pages/src/shared/browser-tools.css");
  const routeCatalog = read("../cloudflare-pages/src/shared/browser-tools-catalog.js");
  const guidance = read("../cloudflare-pages/src/shared/BrowserToolGuidance.jsx");
  const luauCss = read("../cloudflare-pages/src/shared/luau-auditor.css");
  const shell = read("../cloudflare-pages/index.html");

  assert.doesNotMatch(home, /BrowserToolsCatalog|browser-tools-catalog|<Suspense/, "the home page keeps its production cards free of the tools catalog");
  assert.match(home, /np-view-all-productions/);
  assert.doesNotMatch(home, /np-more-productions-link|\/home\/productions\/more\/all|More Productions/);
  assert.match(productionsDirectory, /production-more-link.*\/home\/productions\/more\/all/s);
  assert.match(catalog, /BATCH_SIZE = 12/);
  assert.match(catalog, /role="progressbar"/);
  assert.match(catalog, /Search browser tools/);
  assert.match(catalog, /Filter browser tools by category/);
  assert.match(devtools, /CATALOG_BATCH_SIZE = 36/);
  assert.match(devtools, /role="progressbar"/);
  assert.match(devtools, /lazy\(\(\) => import\("\.\/NishDevToolsExpandedWorkspaces\.jsx"\)\)/);
  assert.match(devtools, /lazy\(\(\) => import\("\.\/NishDevToolsReplacementWorkspace\.jsx"\)\)/);
  assert.match(devtools, /Loading this tool’s workspace/);
  assert.match(discord, /DISCORD_CATALOG_BATCH_SIZE = 12/);
  assert.match(discord, /Discord catalog reveal progress/);
  assert.match(app, /class BrowserToolErrorBoundary extends React\.Component/);
  assert.match(app, /Retry this tool/);
  assert.match(app, /getBrowserToolRouteByPath\(path\)/);
  assert.match(app, /browserToolRoute\.source\.type === "devtool"/);
  assert.match(app, /browserToolRoute\.source\.type === "production"/);
  assert.match(app, /source\.key === "luau-auditor"/);
  assert.ok(app.includes('if (path === "/devtools")'));
  assert.ok(app.includes('if (path === "/discord-webhook-sender")'));
  assert.match(catalogCss, /@media\(max-width:520px\)/);
  assert.match(luauCss, /@media\(max-width:480px\)/);
  assert.match(guidance, /No Nish data-processing proxy/);
  assert.match(guidance, /External requests are tool-specific/);
  assert.match(routeCatalog, /the destination may receive the URL and request data/i);
  assert.match(routeCatalog, /send requests directly from your browser to Discord/);
  assert.match(catalog, /Some tools send direct requests to a service you choose/);
  assert.doesNotMatch([guidance, routeCatalog, productionsDirectory, catalog].join("\n"), /100% Browser|No Server|No Nish API, proxy, or database/i);
  assert.match(shell, /<meta name="referrer" content="no-referrer-when-downgrade"\s*\/>/);
});
