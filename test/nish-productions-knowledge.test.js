import test from "node:test";
import assert from "node:assert/strict";
import { buildNishProductionCatalog } from "../functions/_lib/build-nish-production-catalog.js";
import { NISH_PRODUCTION_CATALOG } from "../functions/_lib/nish-production-catalog.js";
import {
  NISH_KNOWLEDGE_TOOL_IDS,
  NISH_KNOWLEDGE_TOOLS,
  executeNishKnowledgeTool,
} from "../functions/_lib/nish-knowledge-tools.js";
import {
  AI_CLIENT_TOOL_DEFINITIONS,
  AI_PROVIDER_TOOLS,
  AI_TOOLS,
  DIRECT_API_PROVIDER_TOOLS,
  FREE_API_PROVIDER_TOOLS,
} from "../functions/api/ai-chat.js";

const EXPECTED_TOOLS = [
  "nish_productions_overview",
  "search_nish_production_catalog",
  "get_nish_production_details",
  "list_nish_suite_tools",
  "get_nish_chat_capabilities",
  "get_nish_public_api_catalog",
  "get_nish_api_quickstart",
  "get_nish_free_api_catalog",
  "get_nish_live_presence",
  "get_nish_memory_privacy_guide",
];

test("the generated Nish production snapshot stays synchronized with its catalog sources", () => {
  assert.deepEqual(NISH_PRODUCTION_CATALOG, buildNishProductionCatalog());
  assert.deepEqual(NISH_PRODUCTION_CATALOG.counts, {
    directoryEntries: 39,
    standaloneProductions: 7,
    productionSuites: 32,
    suiteTools: 146,
    existingBrowserUtilities: 46,
    newBrowserTools: 12,
    moreCatalogEntries: 236,
  });
});

test("ten Nish knowledge tools are distinct server tools available to Telegram and API providers", () => {
  assert.deepEqual(NISH_KNOWLEDGE_TOOL_IDS, EXPECTED_TOOLS);
  assert.deepEqual(NISH_KNOWLEDGE_TOOLS.map(tool => tool.function.name), EXPECTED_TOOLS);
  for (const [label, tools] of [
    ["server", AI_TOOLS],
    ["combined provider", AI_PROVIDER_TOOLS],
    ["direct API", DIRECT_API_PROVIDER_TOOLS],
    ["free API", FREE_API_PROVIDER_TOOLS],
  ]) {
    const names = tools.map(tool => tool.function.name);
    assert.equal(new Set(names).size, names.length, `${label} registry contains no duplicates`);
    for (const name of EXPECTED_TOOLS) assert.equal(names.filter(item => item === name).length, 1, `${name} is listed once in ${label}`);
  }
  for (const name of EXPECTED_TOOLS) assert.equal(AI_CLIENT_TOOL_DEFINITIONS.some(tool => tool.function.name === name), false, `${name} runs server-side, not as an untrusted Telegram client handoff`);
});

test("the overview and catalog tools distinguish build-time production counts from live usage", async () => {
  const overview = await executeNishKnowledgeTool("nish_productions_overview", {});
  assert.equal(overview.name, "Nish Productions");
  assert.equal(overview.counts.moreCatalogEntries, 236);
  assert.equal(overview.counts.productionSuites, 32);
  assert.match(overview.countExplanation, /not live users, visits, or production usage/i);
  assert.match(overview.catalogSnapshot, /Build-time repository catalog snapshot/);

  const search = await executeNishKnowledgeTool("search_nish_production_catalog", { query: "Auto Pinger", limit: 4 });
  assert.ok(search.matches.some(item => item.name === "Nish Auto Pinger"));
  assert.ok(search.matches.every(item => item.url.startsWith("https://nishproductions.pages.dev/")));
  await assert.rejects(executeNishKnowledgeTool("search_nish_production_catalog", { query: "x", limit: 13 }), /limit/i);

  const cloudPhone = await executeNishKnowledgeTool("get_nish_production_details", { nameOrPath: "Nish Cloud Phone" });
  assert.equal(cloudPhone.matches[0].locked, true);
  assert.equal(cloudPhone.matches[0].badge, "Locked");

  const suite = await executeNishKnowledgeTool("list_nish_suite_tools", { suiteName: "BloxForge", limit: 2 });
  assert.equal(suite.exactMatch, true);
  assert.equal(suite.totalTools, 12);
  assert.equal(suite.tools.length, 2);
  assert.ok(suite.tools.every(item => item.clientOnly === true));
  assert.match(suite.note, /not server-executed Telegram AI tools/i);
});

test("API, chat access, free-data-source, and memory tools give scoped non-secret guidance", async () => {
  const apiCatalog = await executeNishKnowledgeTool("get_nish_public_api_catalog", {});
  assert.ok(apiCatalog.endpoints.some(item => item.path === "/v1/chat" && item.auth.includes("Bearer")));
  assert.ok(apiCatalog.endpoints.some(item => item.path === "/api/presence/snapshot" && item.auth.includes("trusted Nish Productions Pages proxy")));
  assert.ok(apiCatalog.endpoints.some(item => item.path === "/api/public-presence-snapshot" && item.auth.includes("Public count-only aggregate")));
  assert.match(apiCatalog.note, /separate read-only count-only snapshot route/i);

  const telegram = await executeNishKnowledgeTool("get_nish_api_quickstart", { mode: "telegram" });
  assert.match(telegram.authentication, /@nishaichatbot/);
  assert.match(telegram.authentication, /deleted/);
  assert.match(telegram.authentication, /private login is safer/i);
  assert.doesNotMatch(JSON.stringify(telegram), /password\s*[:=]\s*[^,}]+/i);

  const stateless = await executeNishKnowledgeTool("get_nish_api_quickstart", { mode: "stateless-api" });
  assert.match(stateless.authentication, /NISH_CLIENT_API_TOKEN/);
  assert.match(stateless.persistence, /does not store chat history/i);
  assert.doesNotMatch(JSON.stringify(stateless), /Bearer\s+[A-Za-z0-9_-]{20,}/);

  const caps = await executeNishKnowledgeTool("get_nish_chat_capabilities", {});
  assert.match(JSON.stringify(caps), /every request must mention @nishaichatbot/i);
  assert.match(JSON.stringify(caps), /no tool can be promised to succeed/i);

  const apis = await executeNishKnowledgeTool("get_nish_free_api_catalog", {});
  assert.ok(apis.APIs.some(item => item.name === "Open-Meteo" && item.keyRequired === false));
  assert.ok(apis.APIs.length >= 5);

  const memory = await executeNishKnowledgeTool("get_nish_memory_privacy_guide", {});
  assert.match(memory.telegram, /one user in one chat/i);
  assert.match(memory.limits, /cannot be guaranteed/i);
  assert.match(memory.limits, /Do not save passwords/i);
});

test("live presence only returns a complete, fresh timestamped protected-proxy snapshot", async () => {
  const now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const expected = {
    totalVisits: 1_234,
    liveNow: 9,
    services: { devtools: 3, aichat: 4, chat: 1, cloudphone: 1 },
    observedAt: new Date(now - 20_000).toISOString(),
    sessionWindowSeconds: 45,
  };
  let calledUrl = "";
  let requestInit;
  const result = await executeNishKnowledgeTool("get_nish_live_presence", {}, {
    now: () => now,
    fetchImpl: async (url, init) => {
      calledUrl = String(url);
      requestInit = init;
      return new Response(JSON.stringify(expected), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(calledUrl, "https://nishproductions.pages.dev/api/presence/snapshot");
  assert.equal(requestInit.method, "GET");
  assert.equal(requestInit.redirect, "error");
  assert.equal(requestInit.cache, "no-store");
  assert.equal(result.liveNow, 9);
  assert.equal(result.totalVisits, 1_234);
  assert.equal(result.sessionWindowSeconds, 45);
  assert.equal(result.observedAt, expected.observedAt);
  assert.match(result.meaning, /not unique-person counts/i);

  await assert.rejects(executeNishKnowledgeTool("get_nish_live_presence", {}, {
    now: () => now,
    fetchImpl: async () => new Response(JSON.stringify({ ...expected, observedAt: new Date(now - 120_000).toISOString() }), { status: 200 }),
  }), /stale or incomplete/i);
  await assert.rejects(executeNishKnowledgeTool("get_nish_live_presence", {}, {
    now: () => now,
    fetchImpl: async () => new Response("{}", { status: 503 }),
  }), /no current count was verified/i);
});
