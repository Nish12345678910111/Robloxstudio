import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRODUCTION_SUITES } from "../cloudflare-pages/src/shared/productionsRegistry.ts";
import { getProductionsDirectorySeo } from "../cloudflare-pages/src/shared/productionsDirectoryData.js";
import { getProductionsMoreSeo } from "../cloudflare-pages/src/shared/productionsExpansionCatalog.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const suite = slug => PRODUCTION_SUITES.find(item => item.slug === slug);
const faqText = faqs => faqs.map(([question, answer]) => `${question}\n${answer}`).join("\n");

test("suite copy distinguishes local work, direct API requests, remote media, AI handoff, and presence telemetry", () => {
  const local = suite("bloxforge");
  const api = suite("nish1/api-studio");
  const creator = suite("creator-tools");
  const prompts = suite("ai-prompts");
  assert.ok(local && api && creator && prompts);

  assert.match(faqText(local.faqs), /Most calculations and local-file processing happen in your browser/);
  assert.match(faqText(local.faqs), /browser-generated tab nonce/);
  assert.match(faqText(local.faqs), /24-hour TTL/);
  assert.match(faqText(local.faqs), /does not include form text or file bytes/);
  assert.match(faqText(api.faqs), /directly to that server/);
  assert.match(faqText(api.faqs), /No Nish proxy is used/);
  const directApiTool = api.tools.find(tool => tool.experience === "api-tester");
  const responseViewer = api.tools.find(tool => tool.experience === "api-response-viewer");
  assert.ok(directApiTool && responseViewer);
  assert.match(faqText(directApiTool.faqs), /selected method, optional custom request headers/);
  assert.match(faqText(directApiTool.faqs), /body you entered \(up to 200,000 characters\)/);
  assert.match(faqText(responseViewer.faqs), /direct GET request/);
  assert.match(faqText(directApiTool.faqs), /Browser-managed cookies and the referrer are omitted/);
  assert.match(faqText(directApiTool.faqs), /CORS policy applies/);
  assert.match(faqText(creator.faqs), /loads the selected public thumbnail directly from img\.youtube\.com/);
  assert.match(faqText(creator.faqs), /network address and standard request metadata/);
  assert.match(faqText(prompts.faqs), /transfers selected prompt text/);

  const thumbnailTool = creator.tools.find(tool => tool.kind === "youtube-thumbnail");
  const promptTool = prompts.tools.find(tool => tool.kind === "prompt-library");
  assert.match(faqText(thumbnailTool.faqs), /video ID is part of the image URL/);
  assert.match(faqText(promptTool.faqs), /not submitted automatically/);
});

test("production directories explain mixed product data flows instead of blanket local-only claims", () => {
  const directory = read("../cloudflare-pages/src/shared/ProductionsDirectoryPage.jsx");
  const suitePage = read("../cloudflare-pages/src/shared/ProductionSuitePage.jsx");
  const workspace = read("../cloudflare-pages/src/shared/ProductionToolWorkspace.jsx");
  const nish1Workspace = read("../cloudflare-pages/src/shared/Nish1ProductionToolWorkspace.jsx");
  const expansionPage = read("../cloudflare-pages/src/shared/ProductionsExpansionCatalog.jsx");
  const presenceDisclosure = read("../cloudflare-pages/src/shared/production-presence-disclosure.js");
  const presenceHook = read("../cloudflare-pages/src/shared/useLivePresence.js");
  const privacyPage = read("../cloudflare-pages/src/shared/LegalRoute.jsx");
  const telemetryPage = read("../cloudflare-pages/src/shared/LiveTelemetryDashboard.jsx");
  const networkDisclosures = read("../cloudflare-pages/src/shared/production-network-disclosures.js");
  const directorySeo = getProductionsDirectorySeo();
  const moreSeo = getProductionsMoreSeo();
  const directoryFaqs = directorySeo.jsonLd["@graph"].find(node => node["@type"] === "FAQPage").mainEntity.map(item => `${item.name}\n${item.acceptedAnswer.text}`).join("\n");
  const expansionFaqs = moreSeo.faqs.map(([question, answer]) => `${question}\n${answer}`).join("\n");

  assert.match(directory, /account-backed Nish apps/);
  assert.match(directory, /direct requests to a destination you choose or load remote media/);
  assert.match(directoryFaqs, /API and webhook tools can send direct requests/);
  assert.match(suitePage, /PRODUCTION_PRESENCE_DISCLOSURE/);
  assert.match(workspace, /PRODUCTION_PRESENCE_DISCLOSURE/);
  assert.match(presenceDisclosure, /browser-generated tab nonce/);
  assert.match(presenceDisclosure, /24-hour TTL with opportunistic cleanup/);
  assert.match(presenceDisclosure, /read-only fallback returns cached aggregate counts without creating a visitor session or forwarding client-IP headers/);
  assert.match(presenceDisclosure, /request omits browser cookies and the referrer/);
  assert.match(presenceDisclosure, /Aggregate visit totals are retained as counts/);
  assert.match(presenceDisclosure, /does not include form text or file bytes/);
  assert.match(presenceHook, /credentials: "omit"/);
  assert.match(presenceHook, /referrerPolicy: "no-referrer"/);
  assert.doesNotMatch(presenceHook, /sendBeacon/);
  assert.match(privacyPage, /PRESENCE_DATA_FLOW_DISCLOSURE/);
  assert.match(telemetryPage, /PRESENCE_DATA_FLOW_DISCLOSURE/);
  assert.match(telemetryPage, /SNAPSHOT AVAILABLE/);
  assert.match(telemetryPage, /Shared snapshot cache · refreshes every 10 seconds/);
  assert.doesNotMatch(telemetryPage, /SNAPSHOT ONLINE|Shared Aiven cache/i);
  assert.match(networkDisclosures, /The destination can see your network address and standard request metadata/);
  assert.match(networkDisclosures, /optional custom request headers/);
  assert.match(networkDisclosures, /Browser-managed cookies and the referrer are omitted/);
  assert.match(networkDisclosures, /video ID is part of the image URL/);
  assert.match(workspace, /getProductionNetworkDisclosure\("youtube-thumbnail"\)/);
  assert.match(workspace, /If you choose Open in Nish AI Chat/);
  assert.match(nish1Workspace, /PRODUCTION_PRESENCE_DISCLOSURE/);
  assert.match(expansionPage, /optional features send direct requests/);
  assert.match(expansionFaqs, /data-flow note/);
  assert.doesNotMatch([directory, expansionPage].join("\n"), /100% browser tools available|100% client-side|No backend<\/span>|without a Nish API, proxy, or database/i);
});

test("Cloud Phone discloses its temporary tunnel, viewer-link token, and user-initiated file transfers", () => {
  const disclosure = read("../cloudflare-pages/src/shared/phone-data-disclosure.js");
  const dashboard = read("../cloudflare-pages/src/shared/Dashboard.jsx");
  const phoneRoute = read("../cloudflare-pages/src/shared/PhoneRoute.jsx");
  const viewer = read("../scripts/mobile-phone/viewer.py");
  const legal = read("../cloudflare-pages/src/shared/LegalRoute.jsx");
  assert.match(disclosure, /temporary Cloudflare Quick Tunnel/);
  assert.match(disclosure, /Screen connections and any APK upload or crash-log request/);
  assert.match(disclosure, /Cloudflare may process connection metadata and tunnel traffic/);
  assert.match(disclosure, /screen links contain a per-phone access token/);
  assert.match(disclosure, /keeps the raw password out of viewer URLs/);
  assert.match(dashboard, /CLOUD_PHONE_DATA_FLOW_DISCLOSURE/);
  assert.match(phoneRoute, /CLOUD_PHONE_DATA_FLOW_DISCLOSURE/);
  assert.match(legal, /CLOUD_PHONE_DATA_FLOW_DISCLOSURE/);
  assert.doesNotMatch([dashboard, phoneRoute, viewer].join("\n"), /[?&]password=/i);
  assert.match(dashboard, /X-Phone-Token/);
  assert.ok(viewer.includes('self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Phone-Token")'));
});

test("browser-tool guidance describes direct third-party requests without claiming all work is local", () => {
  const guidance = read("../cloudflare-pages/src/shared/BrowserToolGuidance.jsx");
  const browserCatalog = read("../cloudflare-pages/src/shared/browser-tools-catalog.js");
  const productionRegistry = read("../cloudflare-pages/src/shared/productionsRegistry.ts");
  assert.match(guidance, /Browser-based workspace/);
  assert.match(guidance, /No Nish data-processing proxy/);
  assert.match(browserCatalog, /direct request to a third-party service or load a remote preview/);
  assert.match(productionRegistry, /Open in Nish AI Chat explicitly hands the selected prompt/);
  assert.match(productionRegistry, /getProductionNetworkDisclosure\(kind\)/);
  assert.doesNotMatch([guidance, browserCatalog, productionRegistry].join("\n"), /100% Browser|No Server|No Nish API or database is used/);
});
