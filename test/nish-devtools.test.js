import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { NISH_DEVTOOLS, NISH_DEVTOOLS_CATEGORIES, NISH_DEVTOOL_BY_SLUG } from "../cloudflare-pages/src/shared/nish-devtools-catalog.js";
import { NISH_DEVTOOLS_EXPANDED, EXPANDED_NISH_DEVTOOL_BY_SLUG } from "../cloudflare-pages/src/shared/nish-devtools-expanded-catalog.js";
import { EXTRA_NISH_DEVTOOLS } from "../cloudflare-pages/src/shared/nish-devtools-extra-catalog.js";
import { EXTRA_NISH_DEVTOOL_SLUGS, NISH_FANCY_FONT_STYLES, runExtraNishDevTool } from "../cloudflare-pages/src/shared/nish-devtools-extra.js";
import { getNishDevToolSeo, getNishDevToolDocumentSeo, NISH_DEVTOOLS_SITE_ORIGIN, NISH_DEVTOOLS_TOOL_COUNT } from "../cloudflare-pages/src/shared/nish-devtools-seo.js";
import { NISH_DISCORD_TOOLS, NISH_DISCORD_TOOLS_ROOT, getNishDiscordToolPath } from "../cloudflare-pages/src/shared/nish-discord-tools-seo.js";
import { CLOUDFLARE_HOME_SEO } from "../cloudflare-pages/src/shared/public-home-seo.js";
import { NISH_DEVTOOL_DOCUMENTS, NISH_DEVTOOL_DOCUMENT_BY_SLUG, getNishDevToolDocument, groupNishDevToolDocuments } from "../cloudflare-pages/src/shared/nish-devtools-documents.js";
import { parseNishToolDocumentRoute } from "../cloudflare-pages/src/shared/nish-devtools-document-routes.js";
import { renderNishSitemapXml } from "../cloudflare-pages/src/shared/nish-devtools-sitemap.js";
import { FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH } from "../cloudflare-pages/src/shared/free-ai-models.js";
import { FREE_AI_DOCUMENTS_META, FREE_AI_MODELS_META, FREE_AI_PAGE_META, FREE_AI_PAGE_PATH } from "../cloudflare-pages/src/shared/free-ai-seo.js";
import { NISH_AI_CHAT_META, NISH_AI_CHAT_PATH, NISH_AI_PDF_STUDIO_META, NISH_AI_PDF_STUDIO_PATH, NISH_VERCEL_CONNECTOR_DOCUMENT_META, NISH_VERCEL_CONNECTOR_DOCUMENT_PATH, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH } from "../cloudflare-pages/src/shared/nish-ai-seo.js";
import { REPLACEMENT_TOOL_SLUGS } from "../cloudflare-pages/src/shared/nish-devtools-replacement-processor.js";
import { HOME_PRODUCTIONS_PATH, PRODUCTION_ROUTE_PATHS } from "../cloudflare-pages/src/shared/productionsRegistry.ts";
import { LIVE_TELEMETRY_DASHBOARD_PATH } from "../cloudflare-pages/src/shared/liveTelemetryRoutes.js";
import { FILE_SHARE_PAGE_PATH } from "../cloudflare-pages/src/shared/file-share-seo.js";
import { PRODUCTIONS_MORE_HUB_PATH, PRODUCTIONS_MORE_ROUTE_PATHS } from "../cloudflare-pages/src/shared/productionsExpansionCatalog.js";
import { BROWSER_TOOL_ROUTES, getBrowserToolRouteBySource } from "../cloudflare-pages/src/shared/browser-tools-catalog.js";
import { REQUESTED_USER_DEVTOOLS, REQUESTED_USER_DEVTOOL_GROUPS } from "../cloudflare-pages/src/shared/nish-devtools-user-catalog.js";
import { runExpandedNishDevTool } from "../cloudflare-pages/src/shared/nish-devtools-expanded-processor.js";
import { byteLength, bytesToBase64, formatBytes, runNishDevTool, sizeDelta } from "../cloudflare-pages/src/shared/nish-devtools-core.js";
import { createNishDevToolRouteOptions, createNishDevToolRoutePayload } from "../cloudflare-pages/src/shared/nish-devtools-output-routing.js";
import { matchesFileAccept } from "../cloudflare-pages/src/shared/nish-devtools-expanded-utils.js";
import { NISH_DEVTOOLS_EXTERNAL_REQUEST_DISCLOSURES } from "../cloudflare-pages/src/shared/nish-devtools-network-disclosures.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

const requiredSlugs = [
  "base64", "url-encoder", "json-formatter", "jwt-decoder", "hash-generator", "uuid-generator", "regex-tester", "timestamp-converter", "html-entities", "hex-ascii",
  "json-csv", "yaml-json", "text-diff", "password-generator", "color-converter", "image-base64", "svg-optimizer", "qr-generator", "markdown-preview", "css-minifier",
  "sql-formatter", "cron-parser", "chmod-calculator", "cidr-subnet", "case-converter", "word-counter", "lorem-ipsum", "number-base", "user-agent-parser", "rot13-cipher",
  "video-fps", "video-compressor", "video-to-audio", "video-trimmer", "video-to-gif", "audio-converter", "audio-trimmer", "image-compressor", "image-resizer", "image-converter",
  "favicon-generator", "exif-remover", "color-palette", "pdf-merger", "pdf-splitter", "images-to-pdf", "zip-manager", "screen-recorder", "voice-recorder", "unit-converter",
  "fancy-font-generator", "gothic-fraktur-text", "cursive-script-text", "outline-bubble-text", "small-caps-generator", "zalgo-glitch-text", "upside-down-text", "aesthetic-vaporwave-text", "strikethrough-underline-text",
  "ascii-banner-generator", "text-cleaner-normalizer", "find-replace-batch", "line-sorter-deduper", "text-prefix-suffix", "morse-braille-translator",
  "video-speed", "video-reverser", "video-rotate-flip", "video-mute", "video-frame-grabber", "video-shorts-padder", "subtitle-converter", "video-merger", "video-bitrate-calc", "thumbnail-previewer",
  "audio-speed-pitch", "audio-volume-booster", "audio-effects", "audio-merger", "tone-generator", "bpm-metronome", "mic-tester", "text-to-speech", "focus-sound-mixer", "audio-channel-splitter",
  "image-blur-censor", "image-watermark", "meme-generator", "sprite-sheet-cutter", "css-gradient-glass", "image-collage", "color-blindness-sim", "ascii-image-art", "dpi-print-calc", "mouse-cps-tester",
  "pdf-rotator-reorder", "pdf-text-extractor", "pdf-watermark", "csv-table-editor", "invoice-pdf-maker", "pomodoro-stopwatch", "dead-pixel-tester", "keyboard-tester", "date-diff-calc", "wheel-spinner",
  "file-encryptor", "totp-authenticator", "ssl-cert-decoder", "ssh-key-generator", "network-webrtc-check", "data-uri-inspector", "utm-link-builder", "timezone-planner", "password-strength", "lua-json-converter",
];

const textFile = (name, content, type = "text/plain") => new File([content], name, { type });

test("Nish DevTools exposes all 800 unique browser-local tool routes and 200 requested tools", () => {
  assert.equal(NISH_DEVTOOLS.length, 800);
  assert.equal(NISH_DEVTOOLS_TOOL_COUNT, 800);
  assert.equal(new Set(NISH_DEVTOOLS.map(item => item.slug)).size, 800);
  assert.deepEqual(NISH_DEVTOOLS.slice(0, requiredSlugs.length).map(item => item.slug), requiredSlugs);
  assert.deepEqual(NISH_DEVTOOLS_CATEGORIES, ["Text & Fonts", "Code & Data", "Images & Design", "PDF & Documents", "Video & Audio", "Calculators", "Privacy & Security", "Games & Fun", "Planning & Productivity", "Device Tools", "Video Editing & Motion", "Media, Design & Visual Assets", "Everyday Calculators & Text Tools", "Developer & Coding Tools"]);
  assert.equal(NISH_DEVTOOL_BY_SLUG.size, 800);
  assert.equal(NISH_DEVTOOLS_EXPANDED.length, 685);
  assert.equal(EXPANDED_NISH_DEVTOOL_BY_SLUG.size, 685);
  assert.equal(REPLACEMENT_TOOL_SLUGS.size, 100);
  assert.ok([...REPLACEMENT_TOOL_SLUGS].every(slug => EXPANDED_NISH_DEVTOOL_BY_SLUG.has(slug)));
  assert.deepEqual(Object.fromEntries(NISH_DEVTOOLS_CATEGORIES.map(category => [category, NISH_DEVTOOLS_EXPANDED.filter(item => item.category === category).length])), {
    "Text & Fonts": 62, "Code & Data": 104, "Images & Design": 74, "PDF & Documents": 44, "Video & Audio": 51,
    "Calculators": 69, "Privacy & Security": 33, "Games & Fun": 18, "Planning & Productivity": 18, "Device Tools": 12,
    "Video Editing & Motion": 50, "Media, Design & Visual Assets": 50, "Everyday Calculators & Text Tools": 50, "Developer & Coding Tools": 50,
  });
  assert.equal(EXTRA_NISH_DEVTOOLS.length, 65);
  assert.equal(EXTRA_NISH_DEVTOOL_SLUGS.size, 750);
  assert.equal(REQUESTED_USER_DEVTOOLS.length, 200);
  assert.deepEqual(REQUESTED_USER_DEVTOOL_GROUPS.map(group => [group.category, group.kind, group.slugs.length]), [
    ["Video Editing & Motion", "video", 50], ["Media, Design & Visual Assets", "design", 50],
    ["Everyday Calculators & Text Tools", "everyday", 50], ["Developer & Coding Tools", "developer", 50],
  ]);
  assert.equal(new Set(REQUESTED_USER_DEVTOOLS.map(item => item.slug)).size, 200);
  assert.ok(REQUESTED_USER_DEVTOOLS.every(item => EXPANDED_NISH_DEVTOOL_BY_SLUG.get(item.slug)?.userToolGroup === item.userToolGroup));
  for (const item of NISH_DEVTOOLS_EXPANDED) assert.ok(EXTRA_NISH_DEVTOOL_SLUGS.has(item.slug));
  assert.deepEqual(EXTRA_NISH_DEVTOOLS.map(item => item.slug), requiredSlugs.slice(50));
  for (const item of NISH_DEVTOOLS) {
    assert.equal(NISH_DEVTOOL_BY_SLUG.get(item.slug), item, `${item.slug} should resolve from its unique route`);
    assert.ok(item.title && item.description && item.notes, `${item.slug} needs a title, description, and plain-English tip`);
    assert.ok(NISH_DEVTOOLS_CATEGORIES.includes(item.category), `${item.slug} must use a visible category`);
    assert.ok(item.accept, `${item.slug} needs an input file rule`);
    assert.ok(Array.isArray(item.controls), `${item.slug} needs a control list`);
    assert.ok(item.extension, `${item.slug} needs an output extension`);
  }

  const catalog = read("../cloudflare-pages/src/shared/nish-devtools-catalog.js");
  const extraCatalog = read("../cloudflare-pages/src/shared/nish-devtools-extra-catalog.js");
  assert.match(catalog, /increases file size by about 33%/);
  assert.match(catalog, /Download the result as a \.txt file/);
  assert.match(catalog, /upload that Base64 \.txt later to restore the original file on your device/);
  assert.match(extraCatalog, /Fonts & Text/);
  assert.match(extraCatalog, /tone-generator/);
  assert.match(extraCatalog, /lua-json-converter/);
  assert.equal(NISH_DEVTOOL_BY_SLUG.get("file-encryptor").controls.find(control => control.key === "password")?.type, "password");
  assert.equal(EXPANDED_NISH_DEVTOOL_BY_SLUG.get("aes-text-encrypt-decrypt").controls.find(control => control.key === "password")?.type, "password");
  const workspaces = read("../cloudflare-pages/src/shared/NishDevToolsExpandedWorkspaces.jsx");
  assert.match(workspaces, /type === "password" \? "new-password"/);
});

test("direct-network DevTools name the destination and fields sent by each lookup", () => {
  assert.deepEqual(Object.keys(NISH_DEVTOOLS_EXTERNAL_REQUEST_DISCLOSURES).sort(), [
    "curl-runner-api-tester", "dns-whois-ssl-lookup", "graphql-playground-client", "my-public-ip-network-info", "youtube-thumbnail-downloader",
  ]);
  assert.match(NISH_DEVTOOLS_EXTERNAL_REQUEST_DISCLOSURES["curl-runner-api-tester"], /URL, HTTP method, and allowed custom headers/);
  assert.match(NISH_DEVTOOLS_EXTERNAL_REQUEST_DISCLOSURES["curl-runner-api-tester"], /JSON body/);
  assert.match(NISH_DEVTOOLS_EXTERNAL_REQUEST_DISCLOSURES["graphql-playground-client"], /GraphQL query, variables, and optional operation name/);
  assert.match(NISH_DEVTOOLS_EXTERNAL_REQUEST_DISCLOSURES["dns-whois-ssl-lookup"], /Cloudflare DNS-over-HTTPS/);
  assert.match(NISH_DEVTOOLS_EXTERNAL_REQUEST_DISCLOSURES["dns-whois-ssl-lookup"], /rdap\.org/);
  assert.match(NISH_DEVTOOLS_EXTERNAL_REQUEST_DISCLOSURES["my-public-ip-network-info"], /ipify receives your public IP address/);
  assert.match(NISH_DEVTOOLS_EXTERNAL_REQUEST_DISCLOSURES["youtube-thumbnail-downloader"], /img\.youtube\.com/);

  const workspaces = read("../cloudflare-pages/src/shared/NishDevToolsExpandedWorkspaces.jsx");
  const requested = read("../cloudflare-pages/src/shared/nish-devtools-requested-tools.js");
  assert.match(workspaces, /getNishDevToolsExternalRequestDisclosure\(tool\.slug\)/);
  assert.match(workspaces, /Cloudflare DNS-over-HTTPS/);
  assert.match(requested, /api64\.ipify\.org/);
  assert.match(requested, /img\.youtube\.com/);
});

test("DevTools output routing searches every other route and preserves text, SVG, and binary files safely", async () => {
  const routeOptions = createNishDevToolRouteOptions(NISH_DEVTOOLS, "base64");
  assert.equal(routeOptions.length, NISH_DEVTOOLS.length - 1);
  assert.ok(routeOptions.every(option => option.value !== "base64"));
  assert.ok(routeOptions.some(option => option.value === "video-trimmer" && /Video & Audio/.test(option.searchText)));
  assert.ok(routeOptions.some(option => option.value === "json-formatter" && /JSON Formatter/.test(option.label)));

  const textResult = await runNishDevTool("json-formatter", '{"name":"Ada"}', [], { mode: "Pretty print" });
  const textRoute = createNishDevToolRoutePayload(textResult);
  assert.equal(textRoute.kind, "text");
  assert.equal(textRoute.input, textResult.text);
  assert.deepEqual(textRoute.files, []);

  const svgText = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4" /></svg>';
  const svgRoute = createNishDevToolRoutePayload({
    filename: "artwork.svg", mediaType: "image/svg+xml", text: svgText, blob: new Blob([svgText], { type: "image/svg+xml" }),
  });
  assert.equal(svgRoute.kind, "text");
  assert.equal(svgRoute.input, svgText);

  const bytes = Uint8Array.of(0, 1, 127, 255);
  const binaryRoute = createNishDevToolRoutePayload({
    filename: "reports/quarterly.pdf", mediaType: "application/pdf", text: "PDF created locally.", blob: new Blob([bytes], { type: "application/pdf" }),
  });
  assert.equal(binaryRoute.kind, "file");
  assert.equal(binaryRoute.filename, "quarterly.pdf");
  assert.equal(binaryRoute.files.length, 1);
  assert.equal(binaryRoute.files[0].name, "quarterly.pdf");
  assert.equal(binaryRoute.files[0].type, "application/pdf");
  assert.deepEqual([...new Uint8Array(await binaryRoute.files[0].arrayBuffer())], [...bytes]);
});

test("all 800 tools have complete structured documentation, category groups, and nearby guides", () => {
  assert.equal(NISH_DEVTOOL_DOCUMENTS.length, NISH_DEVTOOLS.length);
  assert.equal(NISH_DEVTOOL_DOCUMENT_BY_SLUG.size, NISH_DEVTOOLS.length);
  assert.deepEqual(NISH_DEVTOOL_DOCUMENTS.map(document => document.slug), NISH_DEVTOOLS.map(tool => tool.slug));
  const groups = groupNishDevToolDocuments();
  assert.equal(groups.reduce((total, group) => total + group.documents.length, 0), NISH_DEVTOOLS.length);
  assert.deepEqual(groups.map(group => group.category), NISH_DEVTOOLS_CATEGORIES);
  for (const [index, document] of NISH_DEVTOOL_DOCUMENTS.entries()) {
    assert.equal(document.number, index + 1, `${document.slug} has a stable catalogue number`);
    assert.equal(getNishDevToolDocument(document.slug), document);
    assert.ok(document.title && document.category && document.description && document.purpose && document.notes, `${document.slug} has core guide copy`);
    assert.ok(document.features.length >= 3, `${document.slug} has feature details`);
    assert.ok(document.steps.length >= 3, `${document.slug} has actionable steps`);
    assert.ok(document.useCases.length >= 3, `${document.slug} has practical use cases`);
    assert.ok(document.inputGuidance && document.outputGuidance, `${document.slug} explains input and output`);
    assert.ok(document.relatedSlugs.length > 0 || document.adjacentSlugs.length > 0, `${document.slug} links to related or adjacent guides`);
    assert.ok([...document.relatedSlugs, ...document.adjacentSlugs].every(slug => slug !== document.slug && NISH_DEVTOOL_DOCUMENT_BY_SLUG.has(slug)), `${document.slug} uses valid cross-links`);
  }
});

test("documentation routes accept hyphenated and URL-encoded tool documents paths", () => {
  assert.deepEqual(parseNishToolDocumentRoute("/nishdevtools/tool-documents"), { slug: "", isIndex: true, canonicalBase: "/nishdevtools/tool-documents" });
  assert.deepEqual(parseNishToolDocumentRoute("/nishdevtools/tool-documents/base64"), { slug: "base64", isIndex: false, canonicalBase: "/nishdevtools/tool-documents" });
  assert.deepEqual(parseNishToolDocumentRoute("/nishdevtools/tool%20documents"), { slug: "", isIndex: true, canonicalBase: "/nishdevtools/tool-documents" });
  assert.deepEqual(parseNishToolDocumentRoute("/nishdevtools/tool%20documents/base64"), { slug: "base64", isIndex: false, canonicalBase: "/nishdevtools/tool-documents" });
  assert.equal(parseNishToolDocumentRoute("/nishdevtools/other-page"), null);
  assert.equal(parseNishToolDocumentRoute("/nishdevtools/tool%20documents/%E0%A4%A"), null);
});

test("sitemap and SEO metadata cover canonical public pages, all DevTools routes, all Discord tools, and all tool documents", () => {
  const sitemap = read("../cloudflare-pages/public/sitemap.xml");
  const urls = sitemap.split("<loc>").slice(1).map(entry => entry.split("</loc>")[0]);
  const robots = read("../cloudflare-pages/public/robots.txt");
  const seoModule = read("../cloudflare-pages/src/shared/nish-devtools-seo.js");
  const homeSeoModule = read("../cloudflare-pages/src/shared/public-home-seo.js");
  const page = read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx");
  const pageMetaHook = read("../cloudflare-pages/src/shared/usePageMeta.js");
  const documentSeo = read("../cloudflare-pages/src/shared/document-seo.js");
  const viteConfig = read("../cloudflare-pages/vite.config.mjs");
  const shell = read("../cloudflare-pages/index.html");
  const freeAIPage = read("../cloudflare-pages/src/shared/FreeAIPage.jsx");
  const freeAIModelsPage = read("../cloudflare-pages/src/shared/FreeAIModelsPage.jsx");
  const freeAIModels = read("../cloudflare-pages/src/shared/free-ai-models.js");
  const aiChatPage = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const aiPdfPage = read("../cloudflare-pages/src/shared/AIPDFStudioPage.jsx");
  const vercelConnectorDocumentPage = read("../cloudflare-pages/src/shared/VercelConnectorDocumentPage.jsx");
  const vercelConnectorGuide = read("../docs/vercel-connector-setup.md");
  const googleConnectorDocumentPage = read("../cloudflare-pages/src/shared/GoogleWorkspaceConnectorDocumentPage.jsx");
  const googleConnectorGuide = read("../docs/google-workspace-connector-setup.md");

  const publicUrls = ["/home", HOME_PRODUCTIONS_PATH, LIVE_TELEMETRY_DASHBOARD_PATH, PRODUCTIONS_MORE_HUB_PATH, "/nishdevtools", "/nishdevtools/tool-documents", NISH_DISCORD_TOOLS_ROOT, NISH_AI_CHAT_PATH, NISH_VERCEL_CONNECTOR_DOCUMENT_PATH, NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH, NISH_AI_PDF_STUDIO_PATH, FREE_AI_PAGE_PATH, FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH, "/nish1/autopinger/bot", "/nish1/text-share/", FILE_SHARE_PAGE_PATH, "/terms", "/privacy"].map(path => `${NISH_DEVTOOLS_SITE_ORIGIN}${path}`);
  const expectedDevtoolUrls = NISH_DEVTOOLS.map(tool => `${NISH_DEVTOOLS_SITE_ORIGIN}${getBrowserToolRouteBySource("devtool", { slug: tool.slug })?.path || `/nishdevtools/${tool.slug}`}`);
  const expectedProductionUrls = PRODUCTION_ROUTE_PATHS.map(path => {
    const [suiteSlug, toolSlug] = path.split("/").filter(Boolean);
    return `${NISH_DEVTOOLS_SITE_ORIGIN}${getBrowserToolRouteBySource("production", { suiteSlug, toolSlug })?.path || path}`;
  });
  const customUrls = BROWSER_TOOL_ROUTES.filter(route => route.source.type === "custom").map(route => `${NISH_DEVTOOLS_SITE_ORIGIN}${route.path}`);
  const expansionUrls = PRODUCTIONS_MORE_ROUTE_PATHS.map(route => `${NISH_DEVTOOLS_SITE_ORIGIN}${route}`);
  const expectedUrls = 19 + NISH_DEVTOOLS.length + NISH_DISCORD_TOOLS.length + NISH_DEVTOOL_DOCUMENTS.length + PRODUCTION_ROUTE_PATHS.length + customUrls.length + expansionUrls.length;
  assert.equal(urls.length, expectedUrls);
  assert.equal(new Set(urls).size, expectedUrls);
  assert.deepEqual(urls.slice(0, publicUrls.length), publicUrls);
  assert.equal(getNishDevToolSeo().canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdevtools`);
  assert.deepEqual(urls.slice(publicUrls.length, publicUrls.length + NISH_DEVTOOLS.length), expectedDevtoolUrls);
  assert.deepEqual(urls.slice(publicUrls.length + NISH_DEVTOOLS.length, publicUrls.length + NISH_DEVTOOLS.length + NISH_DISCORD_TOOLS.length), NISH_DISCORD_TOOLS.map(tool => `${NISH_DEVTOOLS_SITE_ORIGIN}${getNishDiscordToolPath(tool.slug)}`));
  const documentOffset = publicUrls.length + NISH_DEVTOOLS.length + NISH_DISCORD_TOOLS.length;
  assert.deepEqual(urls.slice(documentOffset, documentOffset + NISH_DEVTOOL_DOCUMENTS.length), NISH_DEVTOOL_DOCUMENTS.map(document => `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdevtools/tool-documents/${document.slug}`));
  const productionOffset = documentOffset + NISH_DEVTOOL_DOCUMENTS.length;
  assert.deepEqual(urls.slice(productionOffset, productionOffset + PRODUCTION_ROUTE_PATHS.length), expectedProductionUrls);
  const customOffset = productionOffset + PRODUCTION_ROUTE_PATHS.length;
  assert.deepEqual(urls.slice(customOffset, customOffset + customUrls.length), customUrls);
  assert.deepEqual(urls.slice(customOffset + customUrls.length), expansionUrls);
  assert.ok(urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${PRODUCTIONS_MORE_HUB_PATH}`), "the canonical More Productions hub is indexed");
  assert.ok(BROWSER_TOOL_ROUTES.every(route => urls.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${route.path}`)));
  assert.equal(getNishDevToolDocumentSeo().canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdevtools/tool-documents`);
  const sitemapLastmod = sitemap.match(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/)?.[1];
  assert.ok(sitemapLastmod && Number.isFinite(Date.parse(`${sitemapLastmod}T00:00:00Z`)));
  assert.equal(sitemap, renderNishSitemapXml({ lastmod: sitemapLastmod }));
  assert.ok(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(sitemap.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'));
  assert.ok(robots.includes("User-agent: *\nAllow: /\n"));
  assert.ok(robots.includes(`Sitemap: ${NISH_DEVTOOLS_SITE_ORIGIN}/sitemap.xml`));
  assert.ok(robots.includes(`Allow: ${FREE_AI_DOCUMENTS_PATH}`));
  assert.ok(robots.includes(`Allow: ${FREE_AI_MODEL_DOCUMENT_PATH}`));
  assert.ok(sitemap.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_DOCUMENTS_PATH}`));
  assert.ok(sitemap.includes(`${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_MODEL_DOCUMENT_PATH}`));
  assert.equal(FREE_AI_PAGE_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_PAGE_PATH}`);
  assert.equal(FREE_AI_DOCUMENTS_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_DOCUMENTS_PATH}`);
  assert.equal(FREE_AI_MODELS_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_MODEL_DOCUMENT_PATH}`);
  assert.equal(NISH_AI_CHAT_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_AI_CHAT_PATH}`);
  assert.equal(NISH_AI_PDF_STUDIO_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_AI_PDF_STUDIO_PATH}`);
  assert.equal(NISH_VERCEL_CONNECTOR_DOCUMENT_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_VERCEL_CONNECTOR_DOCUMENT_PATH}`);
  assert.equal(NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH}`);
  assert.ok(urls.includes(NISH_AI_CHAT_META.canonical));
  assert.ok(urls.includes(NISH_AI_PDF_STUDIO_META.canonical));
  assert.ok(urls.includes(NISH_VERCEL_CONNECTOR_DOCUMENT_META.canonical));
  assert.ok(urls.includes(NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META.canonical));
  assert.ok(vercelConnectorDocumentPage.includes("vercel-connector-setup.md?raw"));
  assert.ok(googleConnectorDocumentPage.includes("google-workspace-connector-setup.md?raw"));
  assert.ok(googleConnectorGuide.includes("GOOGLE_OAUTH_CLIENT_ID"));
  assert.ok(vercelConnectorDocumentPage.includes("GITHUB_SETUP_GUIDE"));
  for (const requiredListingValue of [
    "https://nishproductions.pages.dev/nishaichat",
    "https://nishcloudphone.vercel.app",
    "https://nishproductions.pages.dev/api/vercel/callback",
    "https://nishcloudphone.vercel.app/api/vercel/webhook",
    "https://nishproductions.pages.dev/nishaichat/vercel/document",
    "icons/assets/nish-ai-integration-logo.png",
    "icons/assets/vercel-marketplace-featured.png",
    "VERCEL_OAUTH_CLIENT_ID",
    "VERCEL_OAUTH_CLIENT_SECRET",
    "VERCEL_OAUTH_INTEGRATION_SLUG",
  ]) assert.ok(vercelConnectorGuide.includes(requiredListingValue), `Marketplace setup guide includes ${requiredListingValue}`);
  assert.ok(viteConfig.includes("NISH_VERCEL_CONNECTOR_DOCUMENT_META"));
  assert.ok(viteConfig.includes("NISH_VERCEL_CONNECTOR_DOCUMENT_PATH.slice(1)"));
  assert.ok(viteConfig.includes("NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META"));
  assert.ok(viteConfig.includes("NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH.slice(1)"));
  assert.ok(aiChatPage.includes("usePageMeta(NISH_AI_CHAT_META)"));
  assert.ok(aiPdfPage.includes("usePageMeta(NISH_AI_PDF_STUDIO_META)"));
  assert.ok(viteConfig.includes("NISH_AI_CHAT_META"));
  assert.ok(viteConfig.includes("NISH_AI_PDF_STUDIO_META"));
  assert.ok(viteConfig.includes("FREE_AI_PAGE_META"));
  assert.ok(viteConfig.includes("FREE_AI_DOCUMENTS_META"));
  assert.ok(viteConfig.includes("FREE_AI_MODELS_META"));
  assert.ok(viteConfig.includes("renderFreeAIDocumentsFallback"));
  assert.ok(viteConfig.includes("renderFreeAIModelsFallback"));
  assert.ok(viteConfig.includes("FREE_AI_DOCUMENTS_PATH.slice(1)"));
  assert.ok(viteConfig.includes("FREE_AI_MODEL_DOCUMENT_PATH.slice(1)"));
  assert.ok(viteConfig.includes("FREE_AI_PAGE_PATH.slice(1)"));
  assert.ok(freeAIPage.includes("random:free"));
  assert.ok(freeAIModelsPage.includes("FREE_AI_MODEL_CATALOG"));
  assert.ok(freeAIModels.includes("export const FREE_AI_MODEL_IDS = Object.freeze(FREE_AI_MODEL_CATALOG.map(model => model.id))"));
  assert.ok(freeAIModels.includes("export const FREE_AI_RANDOM_MODEL = \"random:free\""));
  assert.doesNotMatch(`${freeAIPage}${freeAIModelsPage}`, /Groq|OpenRouter|Cloudflare|BazaarLink|AI Horde|Kilo|Gemini|Providers &amp; capabilities/);
  assert.ok(seoModule.includes("Free Online"));
  assert.ok(seoModule.includes("Base64 Encoder & Decoder"));
  assert.equal(CLOUDFLARE_HOME_SEO.title, "Nish Productions | Official Website");
  assert.ok(CLOUDFLARE_HOME_SEO.description.includes("Nish AI Chat"));
  assert.ok(CLOUDFLARE_HOME_SEO.description.includes("Cloud Phone and Nish Chat are restricted to administrators"));
  assert.ok(homeSeoModule.includes("Nish Cloud Phone"));
  assert.doesNotMatch(homeSeoModule, /NISH_DEVTOOLS_TOOL_COUNT|NISH_DISCORD_TOOLS/);
  assert.ok(homeSeoModule.includes("/home"));
  assert.ok(viteConfig.includes("CLOUDFLARE_HOME_SEO"));
  assert.ok(viteConfig.includes('"home.html"'));
  assert.ok(page.includes("getNishDevToolSeo(tool)"));
  assert.ok(page.includes("usePageMeta(pageMetadata)"));
  assert.ok(pageMetaHook.includes("applyDocumentSeo(metadata)"));
  assert.ok(documentSeo.includes("element.content = content"));
  assert.ok(viteConfig.includes("staticToolSeoPages"));
  assert.ok(viteConfig.includes("getNishDevToolSeo(tool)"));
  assert.ok(viteConfig.includes("getNishDevToolDocumentSeo(document)"));
  assert.ok(viteConfig.includes("\"tool-documents.html\""));
  assert.ok(viteConfig.includes("replaceJsonLd"));
  assert.ok(viteConfig.includes("renderNishSitemapXml({ lastmod:"));
  assert.ok(documentSeo.includes("nish-seo-jsonld"));
  assert.ok(shell.includes('property="og:title"'));
  assert.ok(shell.includes('property="og:description"'));

  assert.equal(getNishDevToolSeo(NISH_DEVTOOL_BY_SLUG.get("base64")).title, "Free Online Base64 Encoder & Decoder - Nish DevTools");
  for (const tool of NISH_DEVTOOLS) {
    const metadata = getNishDevToolSeo(tool);
    assert.ok(metadata.title.startsWith("Free Online "), `${tool.slug} needs an explicit search phrase in its title`);
    assert.ok(metadata.title.length <= 65, `${tool.slug} title should stay concise in search results`);
    assert.ok(!metadata.title.includes("Online Online"), `${tool.slug} should not repeat the word online`);
    assert.ok(metadata.description.length <= 160, `${tool.slug} description should be concise enough for search snippets`);
    assert.ok(metadata.keywords.length >= 4, `${tool.slug} needs several relevant search phrases`);
    const browserRoute = getBrowserToolRouteBySource("devtool", { slug: tool.slug });
    assert.equal(metadata.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}${browserRoute?.path || `/nishdevtools/${tool.slug}`}`);
    assert.equal(metadata.jsonLd["@graph"][0]["@type"], "SoftwareApplication", `${tool.slug} needs software JSON-LD`);
  }
  for (const document of NISH_DEVTOOL_DOCUMENTS) {
    const metadata = getNishDevToolDocumentSeo(document);
    assert.equal(metadata.canonical, `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdevtools/tool-documents/${document.slug}`);
    assert.ok(metadata.title.length <= 70, `${document.slug} guide title should stay readable in search results`);
    assert.ok(metadata.description.length <= 160, `${document.slug} guide description should be concise`);
    assert.equal(metadata.jsonLd["@graph"][0]["@type"], "TechArticle");
    assert.equal(metadata.jsonLd["@graph"][1]["@type"], "HowTo");
  }
});

test("Cloudflare DevTools routes, search, category filters, page metadata, and isolated headers are wired", () => {
  const routes = read("../cloudflare-pages/src/main.jsx");
  const page = read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx");
  const documentsPage = read("../cloudflare-pages/src/shared/NishDevToolsDocumentsPage.jsx");
  const workspaces = read("../cloudflare-pages/src/shared/NishDevToolsWorkspaces.jsx");
  const styles = read("../cloudflare-pages/src/shared/nishdevtools.css");
  const headers = read("../cloudflare-pages/public/_headers");
  const core = read("../cloudflare-pages/src/shared/nish-devtools-core.js");
  const media = read("../cloudflare-pages/src/shared/nish-devtools-media.js");

  assert.match(routes, /path === "\/nishdevtools" \|\| path\.startsWith\("\/nishdevtools\/"\)/);
  assert.match(routes, /lazy\(\(\) => import\("\.\/shared\/NishDevToolsPage\.jsx"\)\)/);
  assert.match(routes, /parseNishToolDocumentRoute\(path\)/);
  assert.match(routes, /NishDevToolsDocumentsPage route=\{documentRoute\}/);
  assert.match(page, /pushSpaRoute\(\{\}, destination\)/);
  assert.match(page, /Review each tool's data-flow note before using external requests/);
  assert.doesNotMatch(page, /Your files stay in this browser\. Nothing is uploaded\./);
  assert.match(page, /nd-drawer-documents-link/);
  assert.match(page, /nd-floating-drawer-toggle/);
  assert.match(page, /title="Browse Tools"/);
  assert.match(page, /className="nd-hamburger-lines" aria-hidden="true"><i \/><i \/><i \/>/);
  assert.match(page, /event\.key === "Escape"/);
  assert.match(page, /aria-modal=\{drawerOpen \? "true" : undefined\}/);
  assert.match(page, /Open Tool Document/);
  assert.match(documentsPage, /Search \$\{NISH_DEVTOOL_DOCUMENTS\.length\} tool documents/);
  assert.match(documentsPage, /Filter tool documents by category/);
  assert.match(documentsPage, /groupNishDevToolDocuments/);
  assert.match(documentsPage, /Step-by-step guide/);
  assert.match(documentsPage, /When it’s useful/);
  assert.match(documentsPage, /Related tool documents/);
  assert.match(documentsPage, /Adjacent documents/);
  assert.match(documentsPage, /Open Tool/);
  assert.match(styles, /\.nd-drawer-documents-link/);
  assert.match(styles, /\.nd-tool-document-link/);
  assert.match(styles, /\.nd-floating-drawer-toggle\{position:fixed/);
  assert.match(styles, /\.nd-hamburger-lines i\{width:18px;height:2px/);
  assert.match(page, /pushSpaRoute\(\{\}, destination\)/);
  assert.ok(page.includes("usePageMeta(pageMetadata)"));
  assert.ok(page.includes("getNishDevToolSeo(tool)"));
  assert.ok(read("../cloudflare-pages/src/shared/usePageMeta.js").includes("applyDocumentSeo(metadata)"));
  assert.ok(read("../cloudflare-pages/src/shared/document-seo.js").includes("metadata.canonical"));
  assert.match(workspaces, /type="file"/);
  assert.match(workspaces, /onDrop=/);
  assert.ok(page.includes("Search ${NISH_DEVTOOLS.length} tools (e.g. Base64, Gothic Fonts, Video FPS, JSON, PDF)"));
  assert.match(page, /TOOL_SEARCH_PLACEHOLDER/);
  assert.match(page, /NISH_DEVTOOLS_CATEGORIES/);
  assert.match(page, /TOOL_FILTERS\.map\(filter/);
  assert.deepEqual(NISH_DEVTOOLS_CATEGORIES, ["Text & Fonts", "Code & Data", "Images & Design", "PDF & Documents", "Video & Audio", "Calculators", "Privacy & Security", "Games & Fun", "Planning & Productivity", "Device Tools", "Video Editing & Motion", "Media, Design & Visual Assets", "Everyday Calculators & Text Tools", "Developer & Coding Tools"]);
  assert.match(page, /← Back to All Tools/);
  assert.match(page, /Copy Result/);
  assert.match(workspaces, /Upload File/);
  assert.match(page, /CodeWorkspace/);
  assert.match(page, /MediaWorkspace/);
  assert.match(page, /VisualWorkspace/);
  assert.match(page, /DocumentWorkspace/);
  assert.match(page, />Download</);
  assert.match(page, />Swap</);
  assert.match(page, />Clear</);
  assert.match(page, /Step 1/);
  assert.match(page, /Step 2/);
  assert.match(page, /Original: \$\{formatBytes\(currentInputBytes\)\} → Result:/);
  assert.match(page, /tool\.notes/);
  assert.match(page, /setCategory/);
  assert.match(page, /nd-interactive-panel/);
  assert.match(page, /Copy style/);
  assert.match(page, /result\.styleResults/);
  assert.match(page, /Download/);
  assert.match(styles, /@media \(max-width: 820px\)/);
  assert.match(styles, /\.nd-sidebar\.is-open/);
  assert.match(styles, /\.nd-screen-test-overlay/);
  assert.match(styles, /\.nd-style-results/);
  assert.match(styles, /min-height: 48px/);
  assert.match(headers, /\/nishdevtools\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: credentialless\n  Permissions-Policy: camera=\(self\), microphone=\(self\), geolocation=\(\)/);
  assert.match(headers, /\/nishdevtools\/\*\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: credentialless\n  Permissions-Policy: camera=\(self\), microphone=\(self\), geolocation=\(\)/);

  assert.match(core, /EXTRA_NISH_DEVTOOL_SLUGS/);
  assert.match(core, /await import\("\.\/nish-devtools-extra\.js"\)/);
  assert.doesNotMatch(core, /from ["']\.\/nish-devtools-extra\.js["']/);
  assert.match(core, /runExtraNishDevTool/);
  for (const slug of ["video-speed", "video-reverser", "video-frame-grabber", "video-merger", "audio-speed-pitch", "audio-volume-booster", "audio-effects", "audio-merger", "audio-channel-splitter"]) {
    assert.ok(media.includes(`"${slug}"`), `${slug} needs a browser-local media processor`);
  }
});

test("DevTools file acceptance covers dropped files and image-to-PDF reports filenames for unsupported inputs", async () => {
  assert.equal(matchesFileAccept({ name: "photo.JPG", type: "" }, "image/*"), true, "extension fallback handles image files whose browser MIME type is blank");
  assert.equal(matchesFileAccept({ name: "photo.webp", type: "application/octet-stream" }, "image/*"), true);
  assert.equal(matchesFileAccept({ name: "movie.mp4", type: "" }, "video/*"), true);
  assert.equal(matchesFileAccept({ name: "notes.txt", type: "text/plain" }, "image/*"), false);
  assert.equal(matchesFileAccept({ name: "report.pdf", type: "" }, ".pdf,application/pdf"), true);
  assert.equal(matchesFileAccept({ name: "any.bin", type: "" }, "*/*"), true);
  assert.match(read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx"), /matchesFileAccept\(file, tool\?\.accept\)/, "the shared rule is used for both file-picker and drag-and-drop inputs");

  const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");
  const noMimePng = new File([pngBytes], "portrait.png", { type: "" });
  const result = await runNishDevTool("images-to-pdf", "", [noMimePng], {});
  assert.equal(result.filename, "images.pdf");
  assert.equal(result.mediaType, "application/pdf");
  assert.equal((await PDFDocument.load(await result.blob.arrayBuffer())).getPageCount(), 1, "a valid image with a missing MIME type is recognized from its extension");

  const unsupported = new File(["not an image"], "notes.txt", { type: "text/plain" });
  await assert.rejects(runNishDevTool("images-to-pdf", "", [unsupported], {}), /notes\.txt.*Choose image files only/);
  const corrupt = new File(["broken image bytes"], "vacation.gif", { type: "image/gif" });
  await assert.rejects(runNishDevTool("images-to-pdf", "", [corrupt], {}), /vacation\.gif.*damaged or use a format/);
});

test("Base64 file encoding uses a .txt artifact, reports about 33% overhead, and restores original bytes", async () => {
  const original = Uint8Array.of(0, 127, 255);
  const file = new File([original], "pixel.png", { type: "image/png" });
  const encoded = await runNishDevTool("base64", "", [file], { mode: "Encode" });
  assert.equal(encoded.filename, "pixel.base64.txt");
  assert.equal(encoded.text, bytesToBase64(original));
  assert.equal(byteLength(file), 3);
  assert.equal(byteLength(encoded.text), 4);
  assert.equal(sizeDelta(byteLength(file), byteLength(encoded.text)), "33.3% overhead");
  assert.match(formatBytes(byteLength(encoded.text)), /4 B/);

  const encodedFile = textFile("pixel.base64.txt", encoded.text);
  const decoded = await runNishDevTool("base64", "", [encodedFile], { mode: "Decode", filename: "restored.png", mimeType: "image/png" });
  assert.equal(decoded.filename, "restored.png");
  assert.equal(decoded.mediaType, "image/png");
  assert.deepEqual([...new Uint8Array(await decoded.blob.arrayBuffer())], [...original]);

  const dataUri = await runNishDevTool("base64", `data:image/png;base64,${encoded.text}`, [], { mode: "Decode" });
  assert.equal(dataUri.mediaType, "image/png");
  assert.deepEqual([...new Uint8Array(await dataUri.blob.arrayBuffer())], [...original]);
  await assert.rejects(runNishDevTool("base64", "not base64!", [], { mode: "Decode" }), /valid Base64/);
});

test("core data converters format JSON, round-trip URLs and CSV, parse YAML, and convert UTF-8 text", async () => {
  const formatted = await runNishDevTool("json-formatter", '{"name":"Ada","active":true}', [], { mode: "Pretty print" });
  assert.deepEqual(JSON.parse(formatted.text), { name: "Ada", active: true });
  assert.match(formatted.text, /\n  "name": "Ada"/);

  const minified = await runNishDevTool("json-formatter", '{ "name": "Ada" }', [], { mode: "Minify" });
  assert.equal(minified.text, '{"name":"Ada"}');

  const encodedUrl = await runNishDevTool("url-encoder", "Delhi, India & weather", [], { mode: "Encode component" });
  assert.equal(encodedUrl.text, "Delhi%2C%20India%20%26%20weather");
  assert.equal((await runNishDevTool("url-encoder", encodedUrl.text, [], { mode: "Decode component" })).text, "Delhi, India & weather");

  const csv = await runNishDevTool("json-csv", JSON.stringify([{ name: "Ada", city: "New, York" }]), [], { mode: "JSON to CSV" });
  assert.equal(csv.text.split(/\r?\n/)[0], "name,city");
  assert.match(csv.text, /Ada,"New, York"/);
  const json = await runNishDevTool("json-csv", csv.text, [], { mode: "CSV to JSON" });
  assert.deepEqual(JSON.parse(json.text), [{ name: "Ada", city: "New, York" }]);

  const yaml = await runNishDevTool("yaml-json", "name: Ada\nactive: true\n", [], { mode: "YAML to JSON" });
  assert.deepEqual(JSON.parse(yaml.text), { name: "Ada", active: true });
  const hex = await runNishDevTool("hex-ascii", "Nish", [], { mode: "Text to hex" });
  assert.equal(hex.text, "4e697368");
  assert.equal((await runNishDevTool("hex-ascii", hex.text, [], { mode: "Hex to text" })).text, "Nish");
  const entities = await runNishDevTool("html-entities", "<Nish & AI>", [], { mode: "Encode" });
  assert.equal(entities.text, "&lt;Nish &amp; AI&gt;");
  const convertedUnit = await runNishDevTool("unit-converter", "1024", [], { unitFamily: "Storage (binary)", fromUnit: "B", toUnit: "KiB" });
  assert.equal(convertedUnit.text, "1024 B = 1 KiB");
});

test("all-in-one and specialized Unicode text tools produce copy-ready, readable styles", async () => {
  const fancy = await runNishDevTool("fancy-font-generator", "Hello 123", [], { styleGroup: "All styles" });
  assert.equal(NISH_FANCY_FONT_STYLES.length, 33);
  assert.equal(fancy.styleResults.length, 33);
  assert.ok(fancy.styleResults.some(style => style.name === "Gothic / Fraktur" && style.value.includes("𝔢")));
  assert.ok(fancy.styleResults.some(style => style.name === "Circled" && style.value.includes("①")));
  assert.ok(fancy.styleResults.some(style => style.name === "Bold" && style.value.includes("𝐇")));
  assert.ok(fancy.styleResults.some(style => style.name === "Parenthesized" && style.value.startsWith("🄗")));
  assert.ok(fancy.styleResults.every(style => !style.value.includes("\uFFFD")));

  assert.match((await runNishDevTool("gothic-fraktur-text", "Gothic", [], {})).text, /𝔊𝔬𝔱𝔥𝔦𝔠/);
  assert.match((await runNishDevTool("cursive-script-text", "Hello", [], {})).text, /ℋℯ𝓁𝓁ℴ/);
  assert.match((await runNishDevTool("outline-bubble-text", "Hi", [], {})).text, /Ⓗⓘ/);
  assert.equal((await runNishDevTool("small-caps-generator", "Hello", [], { mode: "Small caps" })).text, "Hᴇʟʟᴏ");
  assert.ok((await runNishDevTool("zalgo-glitch-text", "Hello", [], { intensity: "Light" })).text.length > 5);
  assert.equal((await runNishDevTool("upside-down-text", "Hello", [], { mode: "Reverse order" })).text, "olleH");
  assert.equal((await runNishDevTool("word-order-reverser", "one two three", [], {})).text, "three two one");
  assert.equal((await runNishDevTool("line-reverser", "first\nlast", [], {})).text, "last\nfirst");
  assert.equal((await runNishDevTool("aesthetic-vaporwave-text", "Hello", [], {})).text, "Ｈｅｌｌｏ");
  assert.equal((await runNishDevTool("strikethrough-underline-text", "abc", [], { mode: "Strike through" })).text, "a̶b̶c̶");
  assert.match((await runNishDevTool("ascii-banner-generator", "NISH", [], {})).text, /█/);
  assert.equal((await runNishDevTool("text-cleaner-normalizer", "  hello\u200b  ", [], { trimLines: true })).text, "hello");
  assert.equal((await runNishDevTool("find-replace-batch", "old old", [], { rules: "old => new\nnew => done" })).text, "done done");
  assert.equal((await runNishDevTool("line-sorter-deduper", "b\na\nb", [], { mode: "Remove duplicates" })).text, "b\na");
  assert.equal((await runNishDevTool("text-prefix-suffix", "a\nb", [], { prefix: "{n}: " })).text, "1: a\n2: b");
  assert.equal((await runNishDevTool("morse-braille-translator", "hi", [], { mode: "Text to Morse" })).text, ".... ..");
});

test("new GPA calculator separates whitespace/comma/semicolon marks and world clock accepts newline-separated timezones", async () => {
  const grades = await runNishDevTool("cgpa-gpa-percentage-calc", "", [], {
    marks: "80 90, 70; 100", maximumMarks: 100, gpaScale: 10,
  });
  assert.match(grades.text, /Subjects: 4/);
  assert.match(grades.text, /Average marks: 85\.00 \/ 100/);
  assert.match(grades.text, /Percentage: 85\.00%/);

  const clock = await runNishDevTool("world-clock-stopwatch-timer", "", [], {
    timezones: "Asia/Kolkata\nAmerica/New_York,UTC", timerSeconds: 30,
  });
  const report = JSON.parse(clock.text);
  assert.deepEqual(report.clocks.map(item => item.timeZone), ["Asia/Kolkata", "America/New_York", "UTC"]);
  assert.ok(report.clocks.every(item => item.local && !item.error));
});

test("the extra browser-local converters safely handle text, dates, data URIs, links, and Lua tables", async () => {
  const csvFile = textFile("rows.csv", 'name,quote\r\nAda,"New,\r\nYork"');
  const table = await runNishDevTool("csv-table-editor", "", [csvFile], {});
  assert.match(table.text, /Ada,"New,\r\nYork"/);
  assert.match(table.previewHtml, /New,/);
  assert.doesNotMatch(table.previewHtml, /<script/);

  const subtitle = await runNishDevTool("subtitle-converter", "1\n00:00:01,000 --> 00:00:02,000\nHello", [], { format: "VTT", offsetMs: 500 });
  assert.match(subtitle.text, /^WEBVTT/);
  assert.match(subtitle.text, /00:00:01\.500 --> 00:00:02\.500/);

  const data = await runExtraNishDevTool("data-uri-inspector", "data:text/plain,Hello%20Nish", [], { filename: "hello.txt" });
  assert.equal(data.text, "Hello Nish");
  assert.equal(data.filename, "hello.txt");
  assert.equal(new TextDecoder().decode(await data.blob.arrayBuffer()), "Hello Nish");

  const tagged = await runNishDevTool("utm-link-builder", "https://example.test/page?x=1", [], { source: "newsletter", medium: "email", campaign: "spring" });
  assert.equal(new URL(tagged.text).searchParams.get("utm_campaign"), "spring");
  const stripped = await runNishDevTool("utm-link-builder", tagged.text, [], { mode: "Remove tracking tags" });
  assert.equal(new URL(stripped.text).searchParams.get("utm_source"), null);

  const lua = await runNishDevTool("lua-json-converter", "return { name = 'Nish', enabled = true, values = { 2, 3 } }", [], { mode: "Lua table to JSON" });
  assert.deepEqual(JSON.parse(lua.text), { name: "Nish", enabled: true, values: [2, 3] });
  const reversed = await runNishDevTool("lua-json-converter", lua.text, [], { mode: "JSON to Lua table" });
  assert.match(reversed.text, /return \{/);
  assert.match(reversed.text, /name = 'Nish'/);

  const date = await runNishDevTool("date-diff-calc", "", [], { startDate: "2024-01-01", endDate: "2024-01-10" });
  assert.match(date.text, /Total days: 9/);
  const time = await runNishDevTool("timezone-planner", "", [], { date: "2026-01-01", time: "09:00", fromZone: "Asia/Kolkata", toZone: "UTC" });
  assert.match(time.text, /03:30 UTC/);
});

test("browser-produced WAV and CSS/PDF tool outputs use safe filenames and expected formats", async () => {
  const tone = await runNishDevTool("tone-generator", "", [], { frequency: 440, duration: 0.2, waveform: "Sine" });
  assert.equal(tone.mediaType, "audio/wav");
  assert.equal(tone.filename, "tone-440hz.wav");
  assert.equal(new TextDecoder().decode(await tone.blob.slice(0, 4).arrayBuffer()), "RIFF");

  const css = await runNishDevTool("css-gradient-glass", "", [], { startColor: "#000", endColor: "#fff", blur: 8 });
  assert.match(css.text, /linear-gradient\(135deg, #000, #fff\)/);
  assert.match(css.previewHtml, /backdrop-filter/);
  const print = await runNishDevTool("dpi-print-calc", "", [], { width: 3000, height: 2400, dpi: 300 });
  assert.match(print.text, /10\.00 × 8\.00 in/);

  const invoice = await runNishDevTool("invoice-pdf-maker", "", [], { business: "Nish", customer: "Ada", item: "Review", quantity: 2, unitPrice: 15, currency: "₹" });
  assert.equal(invoice.mediaType, "application/pdf");
  assert.ok(new TextDecoder().decode(await invoice.blob.slice(0, 8).arrayBuffer()).startsWith("%PDF-1."));

  const items = Array.from({ length: 37 }, (_, index) => ({ description: `Service ${index + 1}`, quantity: index + 1, unitPrice: 10.25 }));
  const multiItemInvoice = await runNishDevTool("invoice-pdf-maker", "", [], { business: "Nish", customer: "Ada", currency: "INR", items });
  assert.match(multiItemInvoice.text, /37 line items/);
  const { PDFDocument } = await import("pdf-lib");
  const parsedInvoice = await PDFDocument.load(await multiItemInvoice.blob.arrayBuffer());
  assert.equal(parsedInvoice.getPageCount(), 3);
});

test("virtual-only tools return clear local instructions and no network-backed claims", async () => {
  const cases = [
    ["mic-tester", "microphone-test-info.txt"], ["text-to-speech", "speech-reader-info.txt"], ["mouse-cps-tester", "mouse-test-info.txt"],
    ["pomodoro-stopwatch", "pomodoro-info.txt"], ["dead-pixel-tester", "screen-test-info.txt"], ["keyboard-tester", "keyboard-test-info.txt"],
  ];
  for (const [slug, filename] of cases) {
    const output = await runNishDevTool(slug, "", [], {});
    assert.equal(output.filename, filename);
    assert.match(output.text, /browser|local|key|screen|microphone|click|timer/i);
  }
  await assert.rejects(runExtraNishDevTool("missing-extra-tool", "", [], {}), /not available in the browser/);
});
