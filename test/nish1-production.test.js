import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NISH1_PRODUCTION_SUITES } from "../cloudflare-pages/src/shared/nish1-production-catalog.js";
import { isExpectedNish1InputError, NISH1_EXPERIENCES, runNish1ProductionTool } from "../cloudflare-pages/src/shared/nish1-production-processors.js";
import { clearClientIssue, getClientIssuesSnapshot } from "../cloudflare-pages/src/shared/client-issue-feed.js";
import { NISH1_TOOL_SAMPLES, makeNish1SampleFiles } from "../cloudflare-pages/src/shared/nish1-production-samples.js";
import { getProductionNetworkDisclosure } from "../cloudflare-pages/src/shared/production-network-disclosures.js";
import { getProductionPath, getProductionSeo, HOME_PRODUCTIONS_PATH, PRODUCTION_ROUTE_PATHS, PRODUCTION_SEARCH_INTENT_KEYWORDS, PRODUCTION_SUITES, resolveProductionRoute } from "../cloudflare-pages/src/shared/productionsRegistry.ts";
import { DIRECTORY_ITEMS, getProductionsDirectorySeo, PRODUCTION_DIRECTORY_SEARCH_INTENT_KEYWORDS } from "../cloudflare-pages/src/shared/productionsDirectoryData.js";
import { onRequest } from "../functions/_middleware.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const FILE_EXPERIENCES = new Set([
  "pdf-compress", "pdf-convert", "pdf-sign", "pdf-ocr", "image-resize", "image-convert", "background-remover", "screenshot-annotator",
  "gif-maker", "audio-trimmer", "audio-convert", "video-trimmer", "video-details",
]);
const EXTERNAL_EXPERIENCES = new Set(["api-tester", "api-response-viewer"]);
const EMBEDDED_EXPERIENCES = new Set(["expansion:pdf-tools", "expansion:scratchpad", "expansion:habit-tracker"]);

test("the 26 Nish1 suites and their tool routes use only the /nish1/ family", () => {
  const suites = PRODUCTION_SUITES.filter(suite => suite.slug.startsWith("nish1/"));
  const tools = suites.flatMap(suite => suite.tools);
  assert.equal(suites.length, 26);
  assert.equal(tools.length, 81);
  assert.equal(suites.find(suite => suite.slug === "nish1/nishonlinegames")?.tools.length, 9);
  assert.deepEqual(suites.filter(suite => ["circuit-studio", "garden-studio", "team-ops", "interior-planner", "shipping-studio"].some(slug => suite.slug === `nish1/${slug}`)).map(suite => suite.slug), ["nish1/circuit-studio", "nish1/garden-studio", "nish1/team-ops", "nish1/interior-planner", "nish1/shipping-studio"]);
  assert.ok(tools.every(tool => tool.clientOnly === true));
  assert.ok(suites.every(suite => getProductionPath(suite.slug) === `/${suite.slug}`));
  assert.ok(tools.every(tool => getProductionPath(suites.find(suite => suite.tools.includes(tool)).slug, tool.slug).startsWith("/nish1/")));
  assert.equal(resolveProductionRoute("/nish1/document-studio")?.suite.slug, "nish1/document-studio");
  assert.equal(resolveProductionRoute("/nish1/document-studio/pdf-workbench")?.tool.slug, "pdf-workbench");
  assert.equal(getProductionSeo("nish1/document-studio", "pdf-workbench").canonical, "https://nishproductions.pages.dev/nish1/document-studio/pdf-workbench");
  assert.ok(PRODUCTION_ROUTE_PATHS.includes("/bloxforge/luau-formatter"), "existing production URLs remain unchanged");
  assert.ok(!PRODUCTION_ROUTE_PATHS.includes("/nish1/bloxforge/luau-formatter"), "legacy suites are not migrated into the new family");
  assert.equal(PRODUCTION_ROUTE_PATHS.length, 188);
});

test("directory, suite, and global navigation can find individual tool names", () => {
  const directory = read("../cloudflare-pages/src/shared/ProductionsDirectoryPage.jsx");
  const directoryData = read("../cloudflare-pages/src/shared/productionsDirectoryData.js");
  const suitePage = read("../cloudflare-pages/src/shared/ProductionSuitePage.jsx");
  const globalSearch = read("../cloudflare-pages/src/shared/GlobalToolNavigator.jsx");
  assert.equal(getProductionsDirectorySeo().canonical, `https://nishproductions.pages.dev${HOME_PRODUCTIONS_PATH}`);
  const documentStudio = DIRECTORY_ITEMS.find(item => item.suiteSlug === "nish1/document-studio");
  assert.ok(documentStudio.searchTerms.toLowerCase().includes("pdf optimizer"));
  assert.ok(documentStudio.searchTerms.toLowerCase().includes("pdf workbench"));
  const fileShare = DIRECTORY_ITEMS.find(item => item.href === "/nish1/file-share/");
  assert.equal(fileShare?.name, "Nish File Share");
  assert.equal(fileShare?.badge, "Account");
  assert.match(fileShare.searchTerms, /file sharing.*upload files/i);
  const telemetry = read("../cloudflare-pages/src/shared/LiveTelemetryDashboard.jsx");
  assert.match(telemetry, /TRACKED_ACCOUNT_PRODUCTIONS/);
  assert.match(telemetry, /productionCounts\?\.\[production\.slug\]/);
  assert.match(telemetry, /production\.href \|\| getProductionPath\(production\.slug\)/);
  assert.match(directory, /item\.searchTerms/);
  assert.match(directoryData, /tool\.title[\s\S]*tool\.description[\s\S]*tool\.keywords/);
  assert.ok(suitePage.includes("tool.title} ${tool.description} ${tool.keywords.join"));
  assert.match(globalSearch, /suite\.tools\.map\(tool => \(\{ title: tool\.title, href: getProductionPath\(suite\.slug, tool\.slug\)/);
});

test("644 unique search-intent keywords are distributed across relevant production metadata", () => {
  const keywordSet = new Set(PRODUCTION_SEARCH_INTENT_KEYWORDS);
  const allKeywords = [...PRODUCTION_SEARCH_INTENT_KEYWORDS, ...PRODUCTION_DIRECTORY_SEARCH_INTENT_KEYWORDS];
  assert.equal(PRODUCTION_SEARCH_INTENT_KEYWORDS.length, 155 * 4);
  assert.equal(PRODUCTION_DIRECTORY_SEARCH_INTENT_KEYWORDS.length, 24);
  assert.equal(allKeywords.length, 644);
  assert.equal(new Set(allKeywords).size, 644);

  for (const suite of PRODUCTION_SUITES) {
    for (const tool of suite.tools) {
      const toolKeywords = tool.keywords.filter(keyword => keywordSet.has(keyword));
      assert.equal(toolKeywords.length, 4, `${suite.slug}/${tool.slug} has four specific search phrases`);
      const metadata = getProductionSeo(suite.slug, tool.slug);
      assert.ok(toolKeywords.every(keyword => metadata.keywords.includes(keyword)), `${suite.slug}/${tool.slug} exposes its phrases in route metadata`);
    }
  }
  const directoryMetadata = getProductionsDirectorySeo();
  assert.ok(PRODUCTION_DIRECTORY_SEARCH_INTENT_KEYWORDS.every(keyword => directoryMetadata.keywords.includes(keyword)));
});

test("all 71 custom experience IDs are registered exactly once and route to a processor or preserved More Productions app", () => {
  const tools = NISH1_PRODUCTION_SUITES.flatMap(suite => suite.tools);
  const ids = [...new Set(tools.map(tool => tool.experience).filter(Boolean))];
  const gameTools = tools.filter(tool => tool.kind === "browser-game");
  assert.equal(gameTools.length, 9);
  assert.ok(gameTools.every(tool => !tool.experience), "the dedicated arcade workspace is routed without generic tool processing");
  assert.equal(ids.length, 71);
  assert.deepEqual(ids.filter(id => !NISH1_EXPERIENCES.includes(id)), []);
  assert.deepEqual(NISH1_EXPERIENCES.filter(id => !ids.includes(id)), []);
  assert.equal(new Set(NISH1_EXPERIENCES).size, NISH1_EXPERIENCES.length);
  const expansion = read("../cloudflare-pages/src/shared/ProductionsExpansionTool.jsx");
  const workspace = read("../cloudflare-pages/src/shared/Nish1ProductionToolWorkspace.jsx");
  assert.match(expansion, /export function ProductionsExpansionToolContent/);
  assert.match(workspace, /ProductionsExpansionToolContent slug=\{ALIAS_SLUGS\[experience\]\}/);
  assert.match(workspace, /runNish1ProductionTool\(experience, form, inputFile, fileList\)/);
  assert.ok(ids.includes("expansion:pdf-tools") && ids.includes("expansion:scratchpad") && ids.includes("expansion:habit-tracker"));
});

test("safe non-file sample inputs produce results for all local text and data tools", async () => {
  const ids = [...new Set(NISH1_PRODUCTION_SUITES.flatMap(suite => suite.tools.map(tool => tool.experience).filter(Boolean)))].filter(id => !FILE_EXPERIENCES.has(id) && !EXTERNAL_EXPERIENCES.has(id) && !EMBEDDED_EXPERIENCES.has(id));
  const failures = [];
  for (const id of ids) {
    try {
      const result = await runNish1ProductionTool(id, { ...(NISH1_TOOL_SAMPLES[id] || {}) });
      assert.equal(typeof result.text, "string");
      assert.ok(result.text.length > 0, "sample output is non-empty");
      assert.ok(result.filename, "sample includes a download filename");
    } catch (error) { failures.push(`${id}: ${error.message}`); }
  }
  assert.deepEqual(failures, []);
});

test("API Studio rejects insecure and private targets before any browser request", async () => {
  for (const url of ["http://example.com", "https://localhost", "https://127.0.0.1", "https://10.1.2.3", "https://172.16.0.4", "https://[::1]"]) {
    await assert.rejects(() => runNish1ProductionTool("api-tester", { url }), /HTTPS|Local and private-network/);
  }
  await assert.rejects(() => runNish1ProductionTool("api-tester", { url: "https://user:pass@example.com" }), /credentials/);
});

test("expected Nish1 input validation is not classified as a production failure", () => {
  assert.equal(isExpectedNish1InputError(new Error("Enter CSV data first.")), true);
  assert.equal(isExpectedNish1InputError(new Error("Choose a local PDF first.")), true);
  assert.equal(isExpectedNish1InputError(new Error("Indent spaces must be between 0 and 8.")), true);
  assert.equal(isExpectedNish1InputError(new Error("That spacing would produce too many rows.")), true);
  assert.equal(isExpectedNish1InputError(new Error("Canvas is not available in this browser.")), false);
  assert.equal(isExpectedNish1InputError(new Error("The endpoint did not respond within 10 seconds.")), false);
});

test("API Studio request options match the destination, data, and cookie/referrer disclosure", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
  };
  try {
    await runNish1ProductionTool("api-tester", {
      url: "https://api.example.test/v1/records?source=sample",
      method: "POST",
      headers: JSON.stringify({ Authorization: "Bearer sample-secret", "X-Request-Tag": "sample" }),
      body: JSON.stringify({ name: "sample record" }),
    });
    await runNish1ProductionTool("api-response-viewer", {
      url: "https://api.example.test/v1/records?format=json",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "https://api.example.test/v1/records?source=sample");
  assert.equal(requests[0].options.method, "POST");
  assert.deepEqual(requests[0].options.headers, { Authorization: "Bearer sample-secret", "X-Request-Tag": "sample" });
  assert.equal(requests[0].options.body, JSON.stringify({ name: "sample record" }));
  assert.equal(requests[1].url, "https://api.example.test/v1/records?format=json");
  assert.equal(requests[1].options.method, "GET");
  assert.equal(requests[1].options.body, undefined);
  for (const { options } of requests) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.equal(options.redirect, "error");
  }

  assert.match(getProductionNetworkDisclosure("api-tester"), /selected method, optional custom request headers/);
  assert.match(getProductionNetworkDisclosure("api-response-viewer"), /direct GET request/);
  assert.match(getProductionNetworkDisclosure("api-tester"), /Browser-managed cookies and the referrer are omitted/);
  assert.match(getProductionNetworkDisclosure("api-tester"), /no Nish proxy/i);
});

test("API Studio surfaces only a fixed safe issue for failed direct requests and resolves it on recovery", async () => {
  const originalFetch = globalThis.fetch;
  const url = "https://api.example.test/status?private=never-store";
  clearClientIssue("production", "api_request_failed");
  try {
    globalThis.fetch = async () => new Response("private response body", { status: 503 });
    await runNish1ProductionTool("api-tester", { url });
    let issue = getClientIssuesSnapshot().find(item => item.id === "production:api_request_failed");
    assert.equal(issue?.status, "active");
    assert.doesNotMatch(JSON.stringify(issue), /private response|api\.example|never-store/);

    globalThis.fetch = async () => { throw new TypeError("private token=not-retained"); };
    await assert.rejects(() => runNish1ProductionTool("api-tester", { url }), /failed or was blocked by CORS/);
    issue = getClientIssuesSnapshot().find(item => item.id === "production:api_request_failed");
    assert.equal(issue?.status, "active");
    assert.doesNotMatch(JSON.stringify(issue), /private token|api\.example|never-store/);

    globalThis.fetch = async () => new Response("private response body", { status: 200, headers: { "content-type": "text/html" } });
    await assert.rejects(() => runNish1ProductionTool("api-response-viewer", { url }), /valid JSON/);
    issue = getClientIssuesSnapshot().find(item => item.id === "production:api_request_failed");
    assert.equal(issue?.status, "active", "a response parsing failure after receiving a response is still an API Studio failure");
    assert.doesNotMatch(JSON.stringify(issue), /private response|api\.example|never-store/);

    globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    await runNish1ProductionTool("api-tester", { url });
    issue = getClientIssuesSnapshot().find(item => item.id === "production:api_request_failed");
    assert.equal(issue?.status, "resolved");
  } finally {
    globalThis.fetch = originalFetch;
    clearClientIssue("production", "api_request_failed");
  }
});

test("generated PDF sample exercises local signing and lossless optimization", async () => {
  const [file] = await makeNish1SampleFiles("pdf-sign", {});
  assert.ok(file);
  assert.equal(file.type, "application/pdf");
  const signed = await runNish1ProductionTool("pdf-sign", { signature: "Sample Name", page: 1 }, file);
  assert.equal(signed.mimeType, "application/pdf");
  assert.ok(signed.blob.size > 0);
  assert.match(signed.text, /not a certificate-backed digital signature/);
  const optimized = await runNish1ProductionTool("pdf-compress", {}, file);
  assert.equal(optimized.mimeType, "application/pdf");
  assert.ok(optimized.blob.size > 0);
});

test("all added suites render their client-side workspace with local samples, privacy copy, and responsive styling", () => {
  const suitePage = read("../cloudflare-pages/src/shared/ProductionSuitePage.jsx");
  const workspace = read("../cloudflare-pages/src/shared/Nish1ProductionToolWorkspace.jsx");
  const samples = read("../cloudflare-pages/src/shared/nish1-production-samples.js");
  const styles = read("../cloudflare-pages/src/shared/nish1-production.css");
  const middleware = read("../functions/_middleware.js");
  const vite = read("../cloudflare-pages/vite.config.mjs");
  assert.match(suitePage, /Nish1ProductionToolWorkspace/);
  assert.match(workspace, /Try sample/);
  assert.match(workspace, /reportClientIssue\("production", "operation_failed"\)/);
  assert.match(workspace, /!isExpectedNish1InputError\(caught\)/);
  assert.match(workspace, /resolveClientIssue\("production", "operation_failed"\)/);
  assert.match(workspace, /Requests go directly from your browser to the endpoint you choose/);
  assert.doesNotMatch(workspace, /Direct HTTPS request · no Nish backend|Local processing/);
  assert.match(samples, /makeNish1SampleFiles/);
  assert.match(samples, /makeSamplePdf/);
  assert.match(samples, /makeSampleImage/);
  assert.match(styles, /@media\(max-width:820px\)/);
  assert.match(middleware, /PUBLIC_NISH1_PRODUCTION_PATHS/);
  assert.match(vite, /renderProductionToolFallback\(suite, tool, toolMetadata\)/);
});

test("Nish1 suite and tool pages are runtime-indexable through security middleware", async () => {
  const routes = NISH1_PRODUCTION_SUITES.flatMap(suite => [`/${suite.slug}`, ...suite.tools.map(tool => `/${suite.slug}/${tool.slug}`)]);
  assert.equal(routes.length, 107);
  for (const path of routes) {
    const response = await onRequest({
      request: new Request(`https://nishproductions.pages.dev${path}`),
      next: async () => new Response("ok"),
    });
    assert.equal(response.headers.get("X-Robots-Tag"), null, `${path} should remain indexable`);
    assert.match(response.headers.get("Content-Security-Policy"), /default-src 'self'/);
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  }
  const unknown = await onRequest({
    request: new Request("https://nishproductions.pages.dev/nish1/not-a-production"),
    next: async () => new Response("ok"),
  });
  assert.equal(unknown.headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");
});
