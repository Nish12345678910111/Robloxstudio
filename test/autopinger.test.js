import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createAutoPingerHandlers, parseAutoPingerHealthTargets } from "../functions/api/autopinger.js";
import { getPostgresPoolRegistry } from "../functions/_lib/postgres-pools.js";
import { createAutoPingerHealthServer } from "../workers/suga/health.mjs";
import { probeAutoPingerHealth } from "../workers/suga/security.js";
import {
  AUTO_PINGER_DATA_TABLE,
  AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT,
  AUTO_PINGER_MONITOR_SCHEMA_DDL,
  createAutoPingerStore,
  discoverAutoPingerDatabase,
} from "../workers/suga/storage.js";
import { discoverLegacyAutoPingerSources, migrateLegacyAutoPingerData } from "../scripts/migrate-autopinger-to-aiven.mjs";
import { AUTO_PINGER_PAGE_PATH, getAutoPingerCanonicalRedirect } from "../cloudflare-pages/src/shared/autopinger-routes.js";
import { AUTO_PINGER_DEFAULT_REGION, getAutoPingerRegions } from "../workers/suga/regions.js";
import { AUTO_PINGER_PAGE_META } from "../cloudflare-pages/src/shared/autopinger-seo.js";
import { recommendedAutoPingerServerId } from "../cloudflare-pages/src/shared/auto-pinger-server-selection.js";
import { getNishSitemapEntries } from "../cloudflare-pages/src/shared/nish-devtools-sitemap.js";
import { DIRECTORY_ITEMS } from "../cloudflare-pages/src/shared/productionsDirectoryData.js";
import { onRequest as pagesMiddleware } from "../functions/_middleware.js";

const ORIGIN = "https://nishproductions.pages.dev";
const OWNER = "b9c248e4-9c1a-4c3e-86e9-302b3a74e112";
const MONITOR = "110ad872-2d32-4f67-927a-3ed3af9c2f7c";
const TEST_DATABASE_CONNECTION_KEY = "pages-proxy-test-key-".padEnd(64, "p");
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

function request(path, { method = "GET", body, origin = method === "GET" ? undefined : ORIGIN } = {}) {
  const headers = new Headers();
  if (origin) headers.set("origin", origin);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request(`${ORIGIN}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

function connectThroughPoolQuery(pool) {
  pool.connect = async () => ({
    query: (...args) => pool.query(...args),
    release() {},
  });
  return pool;
}

test("Auto Pinger aliases redirect to the canonical dashboard while retaining query and fragment", () => {
  const canonical = `${AUTO_PINGER_PAGE_PATH}?source=old#monitors`;
  assert.equal(getAutoPingerCanonicalRedirect("/nish1/autopinger", "?source=old", "#monitors"), canonical);
  assert.equal(getAutoPingerCanonicalRedirect("/nish1/autopinger/", "?source=old", "#monitors"), canonical);
  assert.equal(getAutoPingerCanonicalRedirect("/nish1/autopinger/bot/", "?tab=1", "#top"), `${AUTO_PINGER_PAGE_PATH}?tab=1#top`);
  assert.equal(getAutoPingerCanonicalRedirect(AUTO_PINGER_PAGE_PATH), null);

  const redirects = read("../cloudflare-pages/public/_redirects");
  assert.match(redirects, /^\/nish1\/autopinger \/nish1\/autopinger\/bot 301$/m);
  assert.match(redirects, /^\/nish1\/autopinger\/ \/nish1\/autopinger\/bot 301$/m);
  assert.match(redirects, /^\/nish1\/autopinger\/bot\/ \/nish1\/autopinger\/bot 301$/m);
});

test("US-only Auto Pinger deployment documents one shared Render service, process metrics, and authenticated health", () => {
  const deployment = read("../docs/separate-services.md");
  const workerReadme = read("../workers/suga/README.md");
  const sugaDockerfile = read("../workers/suga/Dockerfile");
  const botReadme = read("../services/nish-ai-telegramme/README.md");
  const rootEnvExample = read("../.env.example");
  const sugaEnvExample = read("../workers/suga/.env.example");
  const telegramEnvExample = read("../services/nish-ai-telegramme/.env.example");
  const page = read("../cloudflare-pages/src/shared/AutoPingerPage.jsx");
  const serverSelection = read("../cloudflare-pages/src/shared/ServerSelectionList.jsx");
  const apiRoute = read("../app/api/[[...path]]/route.js");
  const pagesMiddlewareSource = read("../functions/_middleware.js");
  assert.match(deployment, /NISH SERVER 1/);
  assert.match(deployment, /NISH SERVER 2/);
  assert.match(deployment, /NISH SERVER 3/);
  assert.match(deployment, /one Render Web Service/i);
  assert.match(deployment, /exactly three Auto Pinger workers\s+and one Telegram process/i);
  assert.match(deployment, /https:\/\/auto-ping-and-telegrame\.onrender\.com\/health\/autopinger/);
  assert.match(deployment, /one shared root health URL/i);
  assert.match(deployment, /AUTO_PINGER_HEALTH_URL=/);
  assert.match(deployment, /initial\s+sample/i);
  assert.match(deployment, /AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT=10/);
  assert.match(deployment, /AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT=90/);
  assert.match(deployment, /AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB=128/);
  assert.match(deployment, /soft scheduler admission settings/i);
  assert.match(deployment, /impose an OS\/provider limit/i);
  assert.match(deployment, /missing or stale worker remains\s+`unavailable`/);
  assert.match(deployment, /AUTO_PINGER_AUTH_KEY/);
  assert.match(deployment, /\/usr\/bin\/ping/);
  assert.match(workerReadme, /cap_net_raw\+ep/);
  assert.match(workerReadme, /one Render service/i);
  assert.match(workerReadme, /process-level/i);
  assert.match(botReadme, /node combined\.mjs/);
  assert.match(sugaDockerfile, /iputils-ping/);
  assert.match(sugaDockerfile, /setcap cap_net_raw\+ep/);
  assert.match(sugaDockerfile, /USER node/);
  assert.match(sugaDockerfile, /npm ci --omit=dev/);
  assert.match(sugaDockerfile, /CMD \["node", "combined\.mjs"\]/);
  for (const example of [rootEnvExample, sugaEnvExample, telegramEnvExample]) {
    assert.match(example, /AUTO_PINGER_AUTH_KEY/);
    assert.doesNotMatch(example, /AUTO_PINGER_METRICS_TOKEN/);
  }
  for (const source of [deployment, workerReadme, rootEnvExample, sugaEnvExample, telegramEnvExample, page, serverSelection]) {
    assert.doesNotMatch(source, /Germany|Singapore|Europe|Asia|AUTO_PINGER_EU|AUTO_PINGER_ASIA|OXYLABS|public.proxy/i);
  }
  assert.match(page, /ICMP checks require the selected Nish Server/);
  assert.doesNotMatch(page, /AUTO_PINGER_AUTH_KEY/);
  assert.match(serverSelection, /One shared health URL checks all three worker processes/);
  assert.match(serverSelection, /share one Render service and host/);
  assert.match(serverSelection, /health latency/);
  assert.doesNotMatch(serverSelection, /unique health URL|separate health URL/);
  assert.match(apiRoute, /const env = process\.env/);
  assert.match(apiRoute, /dispatchAutoPingerRequest\(request, env/);
  assert.match(pagesMiddlewareSource, /const VERCEL_API_ORIGIN = "https:\/\/nishcloudphone\.vercel\.app"/);
});

test("production Pages proxies Auto Pinger requests to Vercel without forwarding Pages-only region or database settings", async () => {
  const previousFetch = globalThis.fetch;
  let upstreamRequest;
  let pagesHandlerCalls = 0;
  globalThis.fetch = async value => {
    upstreamRequest = value;
    return new Response(JSON.stringify({ monitors: [], servers: [] }), { headers: { "content-type": "application/json" } });
  };
  try {
    const response = await pagesMiddleware({
      request: request("/api/autopinger/monitors"),
      env: {
        CF_PAGES_BRANCH: "main",
        DATABASE_CONNECTION_KEY: TEST_DATABASE_CONNECTION_KEY,
        AUTO_PINGER_REGIONS: "us",
        AIVEN_DATABASE_URL: "postgres://pages-only-secret@example.invalid/db?sslmode=require",
      },
      next: async () => {
        pagesHandlerCalls += 1;
        return new Response("unexpected Pages handler");
      },
    });
    assert.equal(response.status, 200);
    assert.equal(pagesHandlerCalls, 0);
    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/autopinger/monitors");
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), TEST_DATABASE_CONNECTION_KEY);
    assert.equal(upstreamRequest.headers.get("auto_pinger_regions"), null);
    assert.equal(upstreamRequest.headers.get("aiven_database_url"), null);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("US location exposes exactly three named instance slots and ignores legacy locations", () => {
  const servers = [
    { id: "us", label: "NISH SERVER 1" },
    { id: "us-2", label: "NISH SERVER 2" },
    { id: "us-3", label: "NISH SERVER 3" },
  ];
  assert.equal(AUTO_PINGER_DEFAULT_REGION, "us");
  assert.deepEqual(getAutoPingerRegions({}), []);
  assert.deepEqual(getAutoPingerRegions({ AUTO_PINGER_REGIONS: "" }), []);
  assert.deepEqual(getAutoPingerRegions({ AUTO_PINGER_REGIONS: "us" }), servers);
  assert.deepEqual(getAutoPingerRegions({ AUTO_PINGER_REGIONS: "us,us,us-2,unknown" }), servers);
  assert.deepEqual(getAutoPingerRegions({ AUTO_PINGER_REGIONS: "unknown" }), []);
});

test("server recommendations require both secure usage readings and rank by load then latency", () => {
  const servers = [{ id: "us" }, { id: "us-2" }, { id: "us-3" }, { id: "partial" }, { id: "unhealthy" }];
  const checks = {
    us: { status: "healthy", cpuPercent: 35, memoryPercent: 38, latencyMs: 40 },
    "us-2": { status: "healthy", cpuPercent: 40, memoryPercent: 45, latencyMs: 90 },
    "us-3": { status: "healthy", cpuPercent: 45, memoryPercent: 35, latencyMs: 60 },
    partial: { status: "healthy", cpuPercent: 0, memoryPercent: null, latencyMs: 1 },
    unhealthy: { status: "unavailable", cpuPercent: 0, memoryPercent: 0, latencyMs: 1 },
  };
  assert.equal(recommendedAutoPingerServerId(servers, checks), "us", "lowest maximum CPU/RAM load wins");
  checks.us = { ...checks.us, cpuPercent: 50, memoryPercent: 50, latencyMs: 30 };
  checks["us-2"] = { ...checks["us-2"], cpuPercent: 50, memoryPercent: 50, latencyMs: 20 };
  checks["us-3"] = { ...checks["us-3"], cpuPercent: 50, memoryPercent: 50, latencyMs: 10 };
  assert.equal(recommendedAutoPingerServerId(servers, checks), "us-3", "latency breaks equal-load ties");
  checks["us-3"].latencyMs = checks["us-2"].latencyMs;
  assert.equal(recommendedAutoPingerServerId(servers, checks), "us-2", "configured list order breaks remaining ties");
});

test("Auto Pinger restores live per-slot CPU, RAM, health latency, and shared-host disclosure", () => {
  const page = read("../cloudflare-pages/src/shared/AutoPingerPage.jsx");
  const list = read("../cloudflare-pages/src/shared/ServerSelectionList.jsx");
  const styles = read("../cloudflare-pages/src/shared/auto-pinger-server-list.css");
  assert.ok(page.includes("ServerSelectionList"));
  assert.ok(page.includes("SERVER_HEALTH_API = \"/api/autopinger/servers/latency\""));
  assert.ok(page.includes("SERVER_HEALTH_POLL_MS = 10_000"));
  assert.ok(page.includes("MONITOR_LIST_POLL_MS = 10_000"));
  assert.match(page, /setInterval\(\(\) => \{ void refreshMonitorList\(\); \}, MONITOR_LIST_POLL_MS\)/);
  assert.ok(page.includes("preserveOnError: true"));
  assert.ok(page.includes("fetch(SERVER_HEALTH_API"));
  assert.match(page, /check\.cpuPercent/);
  assert.match(page, /check\.memoryPercent/);
  assert.match(page, /check\.latencyMs/);
  assert.match(page, /check\.status === "unavailable" \|\| check\.status === "misconfigured"/);
  assert.doesNotMatch(page, /SearchableServerPicker|filterPingServers|role="combobox"/);
  assert.ok(list.includes("const listLabel = `${label}${servers.length === 1 ? \"\" : \"s\"} (${servers.length})`"));
  assert.ok(list.includes("aria-pressed={selected}"));
  assert.ok(list.includes("Select ${server.label}"));
  assert.ok(list.includes("process-level CPU and RAM"));
  assert.ok(list.includes("share one Render service and host"));
  assert.ok(list.includes("health latency"));
  assert.ok(list.includes("role=\"meter\""));
  assert.ok(list.includes("cpuPercent"));
  assert.ok(list.includes("memoryPercent"));
  assert.ok(list.includes("disabled={disabled || !configured}"));
  assert.doesNotMatch(list, /unique health URL|separate machine readings/i);
  assert.doesNotMatch(list, /Proxy|Germany|Singapore|Europe|Asia/);
  assert.ok(styles.includes(".auto-pinger-server-row"));
  assert.ok(styles.includes(".auto-pinger-server-usage-track"));
  assert.ok(styles.includes(".auto-pinger-server-latency"));
  assert.ok(styles.includes("@media (max-width: 480px)"));
});

test("the canonical dashboard has route-specific SEO, JSON-LD, sitemap, directory, and indexability wiring", async () => {
  assert.equal(AUTO_PINGER_PAGE_META.canonical, `${ORIGIN}${AUTO_PINGER_PAGE_PATH}`);
  assert.ok(AUTO_PINGER_PAGE_META.jsonLd["@graph"].some(item => item["@type"] === "SoftwareApplication"));
  const sitemap = getNishSitemapEntries().map(item => item.url);
  assert.ok(sitemap.includes(`${ORIGIN}${AUTO_PINGER_PAGE_PATH}`));
  assert.ok(!sitemap.includes(`${ORIGIN}/nish1/autopinger`));
  assert.ok(DIRECTORY_ITEMS.some(item => item.href === AUTO_PINGER_PAGE_PATH && item.badge === "Account"));

  const response = await pagesMiddleware({
    request: new Request(`${ORIGIN}${AUTO_PINGER_PAGE_PATH}`),
    next: async () => new Response("ok"),
  });
  assert.equal(response.headers.get("X-Robots-Tag"), null);
  assert.match(response.headers.get("Content-Security-Policy"), /default-src 'self'/);
  const buildConfig = read("../cloudflare-pages/vite.config.mjs");
  const page = read("../cloudflare-pages/src/shared/AutoPingerPage.jsx");
  assert.match(buildConfig, /AUTO_PINGER_PAGE_META/);
  assert.match(buildConfig, /renderAutoPingerFallback/);
  assert.match(page, /auto-pinger-server/);
  assert.match(page, /LAST PINGED/);
  assert.match(page, /NISH SERVER/);
  assert.match(page, /serverConfigStatus === "loading"/);
  assert.match(page, /data\.monitors\.some\(monitor => !monitor \|\| typeof monitor !== "object" \|\| Array\.isArray\(monitor\) \|\| typeof monitor\.id !== "string" \|\| typeof monitor\.targetUrl !== "string"\)/);
  assert.match(page, /Checking saved monitors and public server settings before enabling account-backed controls/);
  assert.match(page, /serverConfigStatus === "ready" && !servers\.length/);
  assert.match(page, /No Nish Servers are available right now/);
});

test("All Productions has a keyboard-friendly searchable selector on desktop and mobile", () => {
  const page = read("../cloudflare-pages/src/shared/ProductionsDirectoryPage.jsx");
  const styles = read("../cloudflare-pages/src/shared/productions-directory.css");
  assert.match(page, /role="combobox"/);
  assert.match(page, /aria-autocomplete="list"/);
  assert.match(page, /role="listbox"/);
  assert.match(page, /Use ↑ ↓ and Enter to select/);
  assert.match(page, /DIRECTORY_ITEMS\.filter/);
  assert.match(styles, /\.production-selection-results/);
  assert.match(styles, /@media\(max-width:720px\)/);
});

test("unauthenticated monitor reads return a clean account gate without querying saved targets", async () => {
  let listCalls = 0;
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => null,
    store: { listMonitors: async () => { listCalls++; return [{ targetUrl: "https://private.example" }]; } },
  });
  const response = await handlers.dispatch(request("/api/autopinger/monitors"), {}, ["monitors"], "GET");
  const text = await response.text();
  assert.equal(response.status, 401);
  assert.equal(listCalls, 0);
  assert.match(text, /Sign in to use Auto Pinger/);
  assert.doesNotMatch(text, /private\.example/);

  const page = read("../cloudflare-pages/src/shared/AutoPingerPage.jsx");
  assert.match(page, /access === "guest"/);
  assert.match(page, /access === "signed-in"/);
  assert.match(page, /No monitor URLs, results, or server configuration are loaded or changed in this public preview/);
});

test("an unavailable account database is not misreported as an invalid Auto Pinger session", async () => {
  const logs = [];
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => { throw Object.assign(new Error("temporary PostgreSQL failure"), { code: "53300" }); },
    logger: { warn: (...args) => logs.push(args) },
  });
  const response = await handlers.dispatch(request("/api/autopinger/monitors"), {}, ["monitors"], "GET");
  const text = await response.text();
  assert.equal(response.status, 503);
  assert.doesNotMatch(text, /53300|temporary PostgreSQL failure/);
  assert.ok(logs.some(([, fields]) => fields?.operation === "session_lookup"));
});

test("the API allowlists monitor fields and never persists submitted username, password, headers, or credentials", async () => {
  let storedInput = null;
  const store = {
    createMonitor: async (_owner, input) => {
      storedInput = input;
      return { id: MONITOR, ...input, enabled: true, lastResult: null, lastStatusCode: null, lastLatencyMs: null };
    },
  };
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    store,
    validateTargetImpl: async value => new URL(value).href,
  });
  const rejected = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60, username: "alice", password: "plain-secret", headers: { authorization: "secret" } },
  }), {}, ["monitors"], "POST");
  assert.equal(rejected.status, 400);
  assert.equal(storedInput, null);
  assert.doesNotMatch(await rejected.text(), /alice|plain-secret|authorization/);

  const saved = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", method: "HEAD", intervalSeconds: 300 },
  }), {
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({ us: "https://us-health.example/health/autopinger" }),
  }, ["monitors"], "POST");
  assert.equal(saved.status, 201);
  assert.deepEqual(storedInput, { targetUrl: "https://status.example/health", method: "HEAD", intervalSeconds: 300, serverRegion: "us" });
  assert.doesNotMatch(await saved.text(), /username|password|alice|plain-secret|headers|shard/i);

  const monitorSchema = AUTO_PINGER_MONITOR_SCHEMA_DDL.join("\n");
  assert.equal(AUTO_PINGER_DATA_TABLE, '"AUTO_PINGER_DATA"');
  assert.match(monitorSchema, /CREATE TABLE IF NOT EXISTS public\."AUTO_PINGER_DATA"/);
  assert.match(monitorSchema, /user_id UUID NOT NULL/);
  assert.match(monitorSchema, /target_url TEXT NOT NULL/);
  assert.match(monitorSchema, /ping_region TEXT NOT NULL/);
  assert.match(monitorSchema, /monitor_type TEXT NOT NULL DEFAULT 'http'/);
  assert.match(monitorSchema, /keyword TEXT/);
  assert.match(monitorSchema, /keyword_match/);
  assert.match(monitorSchema, /icmp_response/);
  assert.match(monitorSchema, /ping_region IN \('us','us-2','us-3'\)/);
  assert.doesNotMatch(monitorSchema, /Europe|Asia|Germany|Singapore/);
  assert.match(monitorSchema, /auto_pinger_last_result_check_v3/);
  assert.match(monitorSchema, /SET last_result='request_error'/);
  assert.match(monitorSchema, /last_result TEXT/);
  assert.match(monitorSchema, /last_status_code SMALLINT/);
  assert.match(monitorSchema, /last_latency_ms INTEGER/);
  assert.match(monitorSchema, /ADD COLUMN IF NOT EXISTS ping_region/);
  assert.doesNotMatch(monitorSchema, /username|password|FOREIGN KEY|REFERENCES|ON DELETE|CASCADE|nish_auto_pinger_account_shards/i);
  assert.doesNotMatch(read("../db/schema.sql"), /nish_auto_pinger_account_shards/);
});

test("monitor choices expose three US slots and one shared root health URL enables each slot", async () => {
  let saved = null;
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    store: {
      listMonitors: async () => [],
      createMonitor: async (_owner, input) => { saved = input; return { id: MONITOR, ...input }; },
    },
    validateTargetImpl: async value => new URL(value).href,
  });
  const expectedServers = [
    { id: "us", label: "NISH SERVER 1" },
    { id: "us-2", label: "NISH SERVER 2" },
    { id: "us-3", label: "NISH SERVER 3" },
  ];
  const currentUrl = "https://us-health.example/health/autopinger";
  const usOnly = await handlers.dispatch(request("/api/autopinger/monitors"), { AUTO_PINGER_REGIONS: "us" }, ["monitors"], "GET");
  assert.deepEqual((await usOnly.json()).servers, expectedServers);

  const env = { AUTO_PINGER_REGIONS: "us", AUTO_PINGER_HEALTH_URLS: JSON.stringify({ us: currentUrl }) };
  const get = await handlers.dispatch(request("/api/autopinger/monitors"), env, ["monitors"], "GET");
  const listing = await get.json();
  assert.deepEqual(listing.servers, expectedServers);
  assert.equal(listing.defaultServerRegion, "us");

  const unconfigured = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60 },
  }), { AUTO_PINGER_REGIONS: "" }, ["monitors"], "POST");
  assert.equal(unconfigured.status, 400);

  const serverTwoAccepted = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60, serverRegion: "us-2" },
  }), env, ["monitors"], "POST");
  assert.equal(serverTwoAccepted.status, 201, "the root URL mapped once to us is inherited by the other shared-service slots");
  assert.equal(saved.serverRegion, "us-2");

  const twoUrlEnv = {
    ...env,
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({ us: currentUrl, "us-2": "https://us-two.example/health/autopinger" }),
  };
  const accepted = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60, serverRegion: "us-2" },
  }), twoUrlEnv, ["monitors"], "POST");
  assert.equal(accepted.status, 201);
  assert.equal(saved.serverRegion, "us-2");

  const rejected = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60, serverRegion: "legacy-lane" },
  }), twoUrlEnv, ["monitors"], "POST");
  assert.equal(rejected.status, 400);
  assert.match(await rejected.text(), /available Nish Servers/i);
});

test("keyword and ICMP monitor types are authenticated, validated, and passed to persistence distinctly", async () => {
  const saved = [];
  const icmpTargets = [];
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    store: {
      createMonitor: async (_owner, input) => { saved.push(input); return { id: MONITOR, ...input }; },
      updateMonitor: async (_owner, _id, input) => ({ id: MONITOR, ...input }),
    },
    validateTargetImpl: async value => new URL(value).href,
    validateIcmpTargetImpl: async value => { icmpTargets.push(value); return value.toLowerCase(); },
  });
  const env = {
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({ us: "https://us-health.example/health/autopinger" }),
  };
  const keyword = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", monitorType: "keyword", keyword: "READY", method: "GET", intervalSeconds: 60, serverRegion: "us" },
  }), env, ["monitors"], "POST");
  assert.equal(keyword.status, 201);
  assert.deepEqual(saved[0], { targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60, serverRegion: "us", monitorType: "keyword", keyword: "READY" });

  const icmp = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "Example.COM", monitorType: "icmp", method: "GET", intervalSeconds: 60, serverRegion: "us" },
  }), env, ["monitors"], "POST");
  assert.equal(icmp.status, 201);
  assert.equal(icmpTargets[0], "Example.COM");
  assert.deepEqual(saved[1], { targetUrl: "example.com", method: "GET", intervalSeconds: 60, serverRegion: "us", monitorType: "icmp" });

  const patched = await handlers.dispatch(request(`/api/autopinger/monitors/${MONITOR}`, {
    method: "PATCH",
    body: { targetUrl: "https://status.example/new", monitorType: "keyword", keyword: "OK", method: "GET" },
  }), env, ["monitors", MONITOR], "PATCH");
  assert.equal(patched.status, 200);
  assert.deepEqual(await patched.json(), { monitor: { id: MONITOR, targetUrl: "https://status.example/new", monitorType: "keyword", keyword: "OK", method: "GET" } });

  for (const body of [
    { targetUrl: "https://status.example/health", monitorType: "keyword", keyword: "ready", method: "HEAD", intervalSeconds: 60, serverRegion: "us" },
    { targetUrl: "https://status.example/health", monitorType: "keyword", keyword: "", method: "GET", intervalSeconds: 60, serverRegion: "us" },
    { targetUrl: "https://status.example/health", monitorType: "icmp", keyword: "not allowed", method: "GET", intervalSeconds: 60, serverRegion: "us" },
    { targetUrl: "https://status.example/health", monitorType: "unknown", method: "GET", intervalSeconds: 60, serverRegion: "us" },
  ]) {
    const response = await handlers.dispatch(request("/api/autopinger/monitors", { method: "POST", body }), env, ["monitors"], "POST");
    assert.equal(response.status, 400);
  }
});

test("ICMP is available on each configured US instance and rejects unknown instance IDs", async () => {
  let existing = { monitorType: "icmp", serverRegion: "us" };
  const created = [];
  const updated = [];
  let icmpValidationCalls = 0;
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    store: {
      findMonitor: async () => existing,
      createMonitor: async (_owner, input) => { created.push(input); return { id: MONITOR, ...input }; },
      updateMonitor: async (_owner, _id, input) => { updated.push(input); return { id: MONITOR, ...input }; },
    },
    validateTargetImpl: async value => new URL(value).href,
    validateIcmpTargetImpl: async value => { icmpValidationCalls++; return value.toLowerCase(); },
  });
  const env = {
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({
      us: "https://one.example/health/autopinger",
      "us-2": "https://two.example/health/autopinger",
      "us-3": "https://three.example/health/autopinger",
    }),
  };
  const requestIcmp = (serverRegion = "us") => request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "8.8.8.8", monitorType: "icmp", method: "GET", intervalSeconds: 60, serverRegion },
  });

  for (const serverRegion of ["us", "us-2", "us-3"]) {
    const response = await handlers.dispatch(requestIcmp(serverRegion), env, ["monitors"], "POST");
    assert.equal(response.status, 201);
    assert.equal(created.at(-1).serverRegion, serverRegion);
  }
  const unknownInstance = await handlers.dispatch(requestIcmp("legacy-lane"), env, ["monitors"], "POST");
  assert.equal(unknownInstance.status, 400);
  assert.match(await unknownInstance.text(), /available Nish Servers/i);
  assert.equal(icmpValidationCalls, 3, "unknown instance IDs are rejected before target validation");

  const invalidMove = await handlers.dispatch(request(`/api/autopinger/monitors/${MONITOR}`, {
    method: "PATCH", body: { serverRegion: "legacy-lane" },
  }), env, ["monitors", MONITOR], "PATCH");
  assert.equal(invalidMove.status, 400);
  assert.equal(updated.length, 0);

  existing = { monitorType: "icmp", serverRegion: "us-2" };
  const targetChange = await handlers.dispatch(request(`/api/autopinger/monitors/${MONITOR}`, {
    method: "PATCH", body: { targetUrl: "https://status.example/health" },
  }), env, ["monitors", MONITOR], "PATCH");
  assert.equal(targetChange.status, 200, "ICMP edits stay valid on a configured US instance");
  assert.equal(updated.length, 1);

  existing = { monitorType: "http", serverRegion: "us-3" };
  const typeChange = await handlers.dispatch(request(`/api/autopinger/monitors/${MONITOR}`, {
    method: "PATCH", body: { targetUrl: "8.8.8.8", monitorType: "icmp", method: "GET" },
  }), env, ["monitors", MONITOR], "PATCH");
  assert.equal(typeChange.status, 200);
  assert.equal(updated.length, 2);
});

test("Vercel accepts a single shared health URL and parses only each region's combined worker result", async () => {
  const authKey = "f".repeat(64);
  const sharedUrl = "https://auto-ping-and-telegrame.onrender.com/health/autopinger";
  const urls = { us: sharedUrl, "us-2": sharedUrl, "us-3": sharedUrl };
  const env = {
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URL: sharedUrl,
    AUTO_PINGER_AUTH_KEY: authKey,
  };
  const targets = parseAutoPingerHealthTargets(env);
  assert.deepEqual([...targets].map(([region, target]) => [region, target.status, target.url]), [
    ["us", "configured", sharedUrl],
    ["us-2", "configured", sharedUrl],
    ["us-3", "configured", sharedUrl],
  ], "one shared root health URL configures every Vercel worker slot");
  const singleEntryLegacyMap = parseAutoPingerHealthTargets({
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({ us: sharedUrl }),
  });
  assert.deepEqual([...singleEntryLegacyMap].map(([, target]) => target.status), ["configured", "configured", "configured"],
    "the existing us-only URL map is upgraded compatibly to the combined endpoint");

  const differentPaths = parseAutoPingerHealthTargets({
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({
      us: sharedUrl,
      "us-2": "https://auto-ping-and-telegrame.onrender.com/us-2/health/autopinger",
      "us-3": "https://auto-ping-and-telegrame.onrender.com/us-3/health/autopinger",
    }),
  });
  assert.deepEqual([...differentPaths].map(([, target]) => target.status), [
    "misconfigured", "misconfigured", "misconfigured",
  ], "one hostname with region paths is not accepted as an alternate shared-payload contract");

  const unsafeAndMissing = parseAutoPingerHealthTargets({
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({
      us: sharedUrl,
      "us-2": "https://auto-ping-and-telegrame.onrender.com/health/autopinger?token=must-not-leak",
    }),
  });
  assert.equal(unsafeAndMissing.get("us").status, "configured");
  assert.equal(unsafeAndMissing.get("us-2").status, "misconfigured");
  assert.equal(unsafeAndMissing.get("us-3").status, "not_configured");
  assert.doesNotMatch(JSON.stringify([...unsafeAndMissing]), /must-not-leak/);

  const bomPrefixedTargets = parseAutoPingerHealthTargets({
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: `\uFEFF${JSON.stringify(urls)}`,
  });
  assert.deepEqual([...bomPrefixedTargets].map(([, target]) => target.status), ["configured", "configured", "configured"]);

  const healthyByRegion = {
    us: { cpuPercent: 11.1, memoryPercent: 21.1 },
    "us-2": { cpuPercent: 22.2, memoryPercent: 32.2 },
    "us-3": { cpuPercent: 33.3, memoryPercent: 43.3 },
  };
  const checked = [];
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    probeHealthImpl: async (url, region, options) => {
      checked.push({ url, region, authKey: options.authKey, timeoutMs: options.timeoutMs });
      return {
        status: "healthy",
        latencyMs: 20 + ["us", "us-2", "us-3"].indexOf(region),
        checkedAt: "2026-12-12T00:00:00.000Z",
        ...healthyByRegion[region],
        metricsAvailable: true,
      };
    },
  });
  const response = await handlers.dispatch(request("/api/autopinger/servers/latency"), env, ["servers", "latency"], "GET");
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(checked, ["us", "us-2", "us-3"].map(region => ({
    url: sharedUrl, region, authKey, timeoutMs: 1_800,
  })));
  assert.deepEqual(data.servers, [
    { id: "us", status: "healthy", latencyMs: 20, cpuPercent: 11.1, memoryPercent: 21.1, metricsAvailable: true, metricsApplicable: true, checkedAt: "2026-12-12T00:00:00.000Z" },
    { id: "us-2", status: "healthy", latencyMs: 21, cpuPercent: 22.2, memoryPercent: 32.2, metricsAvailable: true, metricsApplicable: true, checkedAt: "2026-12-12T00:00:00.000Z" },
    { id: "us-3", status: "healthy", latencyMs: 22, cpuPercent: 33.3, memoryPercent: 43.3, metricsAvailable: true, metricsApplicable: true, checkedAt: "2026-12-12T00:00:00.000Z" },
  ]);
  assert.equal(JSON.stringify(data).includes(authKey), false, "the shared auth key never reaches the browser");
  assert.doesNotMatch(JSON.stringify(data), /auto-ping-and-telegrame|Bearer|AUTO_PINGER_AUTH_KEY/);

  const guest = createAutoPingerHandlers({ getUserImpl: async () => null, probeHealthImpl: async () => { throw new Error("must not probe for guests"); } });
  assert.equal((await guest.dispatch(request("/api/autopinger/servers/latency"), env, ["servers", "latency"], "GET")).status, 401);
});

test("server health checks fail closed when AUTO_PINGER_AUTH_KEY is missing or invalid", async () => {
  const healthCalls = [];
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    probeHealthImpl: async (...args) => { healthCalls.push(args); throw new Error("must not probe without the shared key"); },
  });
  for (const authKey of [undefined, "short", "contains whitespace" ]) {
    const env = {
      AUTO_PINGER_REGIONS: "us",
      AUTO_PINGER_HEALTH_URLS: JSON.stringify({ us: "https://us-health.example/health/autopinger" }),
      ...(authKey === undefined ? {} : { AUTO_PINGER_AUTH_KEY: authKey }),
    };
    const response = await handlers.dispatch(request("/api/autopinger/servers/latency"), env, ["servers", "latency"], "GET");
    assert.deepEqual(await response.json(), { servers: [
      { id: "us", status: "misconfigured", latencyMs: null, cpuPercent: null, memoryPercent: null, metricsAvailable: false, metricsApplicable: true, checkedAt: null },
      { id: "us-2", status: "misconfigured", latencyMs: null, cpuPercent: null, memoryPercent: null, metricsAvailable: false, metricsApplicable: true, checkedAt: null },
      { id: "us-3", status: "misconfigured", latencyMs: null, cpuPercent: null, memoryPercent: null, metricsAvailable: false, metricsApplicable: true, checkedAt: null },
    ] });
  }
  assert.equal(healthCalls.length, 0, "no health request occurs without a valid shared key");
});

test("health cache is region-specific when one shared URL serves all three slots", async () => {
  const token = "d".repeat(64);
  const sharedUrl = "https://auto-ping-and-telegrame.onrender.com/health/autopinger";
  const env = {
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({ us: sharedUrl }),
    AUTO_PINGER_AUTH_KEY: token,
  };
  const healthCalls = [];
  let now = Date.parse("2026-12-12T00:00:00.000Z");
  let metricGeneration = 0;
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    clock: () => now,
    probeHealthImpl: async (url, region, options) => {
      healthCalls.push({ url, authKey: options.authKey, region, timeoutMs: options.timeoutMs });
      const index = ["us", "us-2", "us-3"].indexOf(region);
      return {
        status: "healthy",
        latencyMs: 20 + index,
        cpuPercent: 10 * (index + 1) + metricGeneration,
        memoryPercent: 20 + 10 * index + metricGeneration,
        metricsAvailable: true,
        checkedAt: "2026-12-12T00:00:00.000Z",
      };
    },
  });
  const response = await handlers.dispatch(request("/api/autopinger/servers/latency"), env, ["servers", "latency"], "GET");
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(healthCalls, ["us", "us-2", "us-3"].map(region => ({
    url: sharedUrl, authKey: token, region, timeoutMs: 1_800,
  })));
  assert.deepEqual(data.servers.map(server => [server.id, server.cpuPercent, server.memoryPercent]), [
    ["us", 10, 20], ["us-2", 20, 30], ["us-3", 30, 40],
  ], "no region receives another worker's values from the shared response");
  assert.equal(JSON.stringify(data).includes(token), false);
  assert.doesNotMatch(JSON.stringify(data), /auto-ping-and-telegrame|Bearer/);

  const cachedResponse = await handlers.dispatch(request("/api/autopinger/servers/latency"), env, ["servers", "latency"], "GET");
  assert.deepEqual((await cachedResponse.json()).servers, data.servers);
  assert.equal(healthCalls.length, 3, "each region reuses only its own result inside the 5-second cache window");

  metricGeneration = 1;
  now += 5_001;
  const refreshedResponse = await handlers.dispatch(request("/api/autopinger/servers/latency"), env, ["servers", "latency"], "GET");
  const refreshedServers = (await refreshedResponse.json()).servers;
  assert.equal(refreshedResponse.status, 200);
  assert.equal(healthCalls.length, 6, "all region-specific cache entries refresh after expiry");
  assert.deepEqual(refreshedServers.map(server => [server.id, server.cpuPercent, server.memoryPercent]), [
    ["us", 11, 21], ["us-2", 21, 31], ["us-3", 31, 41],
  ], "new per-worker metrics replace the previous cached readings");

  await handlers.dispatch(request("/api/autopinger/servers/latency"), {
    ...env,
    AUTO_PINGER_AUTH_KEY: "c".repeat(64),
  }, ["servers", "latency"], "GET");
  assert.equal(healthCalls.length, 9, "key rotation cannot reuse a probe from the previous credential");
});

test("a legacy us-only root URL map serves each worker from the shared combined response", async () => {
  const token = "a".repeat(64);
  const checkedRegions = [];
  const sharedUrl = "https://server-one.example/health/autopinger";
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    probeHealthImpl: async (url, region) => {
      checkedRegions.push({ url, region });
      const index = ["us", "us-2", "us-3"].indexOf(region);
      return {
        status: "healthy",
        latencyMs: 20 + index,
        cpuPercent: 12.5 + index,
        memoryPercent: 33.3 + index,
        metricsAvailable: true,
        checkedAt: "2026-12-12T00:00:00.000Z",
      };
    },
  });
  const response = await handlers.dispatch(request("/api/autopinger/servers/latency"), {
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({ us: sharedUrl }),
    AUTO_PINGER_AUTH_KEY: token,
  }, ["servers", "latency"], "GET");
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(checkedRegions, ["us", "us-2", "us-3"].map(region => ({ url: sharedUrl, region })));
  assert.deepEqual(data.servers.map(server => [server.id, server.status, server.cpuPercent, server.memoryPercent]), [
    ["us", "healthy", 12.5, 33.3],
    ["us-2", "healthy", 13.5, 34.3],
    ["us-3", "healthy", 14.5, 35.3],
  ]);
  assert.equal(JSON.stringify(data).includes(token), false);
  assert.doesNotMatch(JSON.stringify(data), /server-one\.example/);
});

test("a standalone health identity never fabricates process metrics when only the shared worker is known", async () => {
  const workerKey = "e".repeat(64);
  const apiKey = "f".repeat(64);
  const health = createAutoPingerHealthServer({
    env: {
      PORT: "0",
      HOST: "127.0.0.1",
      AUTO_PINGER_REGION: "us",
      AUTO_PINGER_AUTH_KEY: workerKey,
    },
    logger: { info() {} },
    sampleResources: async () => ({ cpuPercent: 23.4, memoryPercent: 51.2 }),
  });
  const address = await health.listen();
  const localSugaOrigin = `http://127.0.0.1:${address.port}`;
  const lookupAll = async () => [{ address: "8.8.8.8", family: 4 }];
  const localSugaTransport = (url, options, onResponse) => {
    const requestImpl = new EventEmitter();
    requestImpl.destroy = error => {
      if (error) queueMicrotask(() => requestImpl.emit("error", error));
      return requestImpl;
    };
    requestImpl.end = () => {
      void (async () => {
        const upstream = await fetch(`${localSugaOrigin}${url.pathname}`, { headers: options.headers });
        const body = Buffer.from(await upstream.arrayBuffer());
        const response = new EventEmitter();
        response.statusCode = upstream.status;
        response.headers = { "content-type": upstream.headers.get("content-type") || "" };
        onResponse(response);
        if (body.length) response.emit("data", body);
        response.emit("end");
      })().catch(error => requestImpl.emit("error", error));
    };
    return requestImpl;
  };
  const logs = [];
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    probeHealthImpl: (url, region, options) => probeAutoPingerHealth(url, region, {
      ...options,
      lookupAll,
      requestImpl: localSugaTransport,
    }),
    logger: {
      info: (...args) => logs.push(["info", ...args]),
      warn: (...args) => logs.push(["warn", ...args]),
    },
  });
  const env = {
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({ us: "https://health.example.test/health/autopinger" }),
    AUTO_PINGER_AUTH_KEY: apiKey,
  };
  try {
    const failed = await handlers.dispatch(request("/api/autopinger/servers/latency"), env, ["servers", "latency"], "GET");
    const unavailable = (await failed.json()).servers[0];
    assert.equal(unavailable.id, "us");
    assert.equal(unavailable.status, "unavailable");
    assert.equal(unavailable.latencyMs, null);
    assert.equal(unavailable.cpuPercent, null);
    assert.equal(unavailable.memoryPercent, null);

    const failureLog = logs.find(([level, message]) => level === "warn" && message === "[autopinger api] health probe response");
    assert.ok(failureLog);
    assert.equal(failureLog[2].httpStatus, 404);
    assert.equal(failureLog[2].contentType, "application/json");
    assert.equal(failureLog[2].bodyShape.type, "object");
    assert.deepEqual(failureLog[2].bodyShape.fields, { ok: "boolean", error: "string" });
    assert.equal(failureLog[2].failure, "http_status");
    assert.doesNotMatch(JSON.stringify(failureLog), /Not found|Bearer|eeee|ffff/);
    assert.doesNotMatch(JSON.stringify(unavailable), /httpStatus|bodyShape|Not found/);

    const recovered = await handlers.dispatch(request("/api/autopinger/servers/latency"), {
      ...env,
      AUTO_PINGER_AUTH_KEY: workerKey,
    }, ["servers", "latency"], "GET");
    const healthy = (await recovered.json()).servers[0];
    assert.equal(healthy.status, "healthy");
    assert.equal(healthy.cpuPercent, null);
    assert.equal(healthy.memoryPercent, null);
    assert.equal(healthy.metricsAvailable, false, "missing metrics stay unavailable rather than borrowing host-wide numbers");
    assert.ok(Number.isFinite(healthy.latencyMs));
    assert.ok(logs.some(([level, message, fields]) => level === "info"
      && message === "[autopinger api] health probe response"
      && fields.httpStatus === 200
      && fields.bodyShape.fields.region === "string"));
    assert.doesNotMatch(JSON.stringify(logs), /eeee|ffff|Bearer|private response|23\.4|51\.2/);
  } finally {
    await health.close();
  }
});

test("account and Auto Pinger APIs share one isolate-scoped PostgreSQL pool without closing it from the monitor store", async () => {
  const databaseUrl = "postgres://shared:secret@account-db.aivencloud.com/shared-pool?sslmode=require";
  const registry = getPostgresPoolRegistry("server");
  const previous = registry.get(databaseUrl);
  let connects = 0;
  let ends = 0;
  const pool = {
    on() {},
    async query() { return { rows: [] }; },
    async connect() {
      connects++;
      return {
        async query() { return { rows: [] }; },
        release() {},
      };
    },
    async end() { ends++; },
  };
  registry.set(databaseUrl, pool);
  const store = createAutoPingerStore({ logger: { warn() {} } });
  try {
    assert.deepEqual(await store.listMonitors(OWNER, { AIVEN_DATABASE_URL: databaseUrl }), []);
    await store.close();
    assert.equal(connects, 1, "schema bootstrap and the monitor read use the registry's existing pool");
    assert.equal(registry.get(databaseUrl), pool, "closing the request-scoped monitor store leaves the auth/session pool warm");
    assert.equal(ends, 0);
  } finally {
    registry.delete(databaseUrl);
    if (previous) registry.set(databaseUrl, previous);
  }
});

test("concurrent Suga workers serialize the shared schema bootstrap with a database advisory lock", async () => {
  const database = {
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  };
  let lockTail = Promise.resolve();
  let activeSchemaTransactions = 0;
  let peakSchemaTransactions = 0;
  let lockAcquisitions = 0;
  const pools = [];

  async function acquireSchemaLock() {
    const previous = lockTail;
    let releaseCurrent;
    lockTail = new Promise(resolve => { releaseCurrent = resolve; });
    await previous;
    activeSchemaTransactions++;
    peakSchemaTransactions = Math.max(peakSchemaTransactions, activeSchemaTransactions);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeSchemaTransactions--;
      releaseCurrent();
    };
  }

  const poolFactory = () => {
    const pool = {
      statements: [],
      on() {},
      async query(sqlValue) { throw new Error(`Schema DDL must use its locked client: ${sqlValue}`); },
      async connect() {
        const client = {
          inTransaction: false,
          releaseLock: null,
          async query(sqlValue, params = []) {
            const sql = String(sqlValue).replace(/\\s+/g, " ").trim();
            pool.statements.push({ sql, params: [...params] });
            if (sql === "BEGIN") {
              assert.equal(client.inTransaction, false);
              client.inTransaction = true;
              return { rows: [] };
            }
            if (sql.startsWith("SELECT pg_advisory_xact_lock")) {
              assert.equal(client.inTransaction, true);
              assert.deepEqual(params, ["nish-auto-pinger-schema:v1"]);
              lockAcquisitions++;
              client.releaseLock = await acquireSchemaLock();
              return { rows: [] };
            }
            if (/^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql) || sql.startsWith("WITH migration AS")) {
              assert.equal(client.inTransaction, true);
              assert.equal(typeof client.releaseLock, "function", "DDL must wait until the shared advisory lock is held");
              await new Promise(resolve => setImmediate(resolve));
              return { rows: [] };
            }
            if (sql === "COMMIT" || sql === "ROLLBACK") {
              assert.equal(client.inTransaction, true);
              client.inTransaction = false;
              client.releaseLock?.();
              client.releaseLock = null;
              return { rows: [] };
            }
            throw new Error(`Unexpected schema bootstrap statement: ${sql}`);
          },
          release() {
            client.releaseLock?.();
            client.releaseLock = null;
          },
        };
        return client;
      },
      async end() {},
    };
    pools.push(pool);
    return pool;
  };

  const stores = Array.from({ length: 3 }, () => createAutoPingerStore({ poolFactory, logger: { warn() {} } }));
  await Promise.all(stores.map(store => store.ensureDatabaseSchema(database, true)));

  assert.equal(pools.length, 3);
  assert.equal(lockAcquisitions, 3);
  assert.equal(peakSchemaTransactions, 1, "the three region workers cannot mutate PostgreSQL catalog state concurrently");
  for (const pool of pools) {
    assert.equal(pool.statements[0].sql, "BEGIN");
    assert.match(pool.statements[1].sql, /^SELECT pg_advisory_xact_lock/);
    assert.equal(pool.statements.filter(item => /^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(item.sql) || item.sql.startsWith("WITH migration AS")).length, AUTO_PINGER_MONITOR_SCHEMA_DDL.length);
    assert.equal(pool.statements.at(-1).sql, "COMMIT");
  }
  await Promise.all(stores.map(store => store.close()));
});

test("storage changes an existing monitor's server region and queues its next ping", async () => {
  const queries = [];
  const databaseUrl = "postgres://account:secret@aiven.example/pings?sslmode=require";
  const original = {
    id: MONITOR,
    user_id: OWNER,
    target_url: "https://status.example/health",
    method: "GET",
    interval_seconds: 60,
    ping_region: "us",
    enabled: true,
    next_ping_at: new Date("2026-01-01T00:00:00.000Z"),
    last_result: null,
    last_status_code: null,
    last_latency_ms: null,
    last_checked_at: null,
    created_at: new Date("2026-01-01T00:00:00.000Z"),
    updated_at: new Date("2026-01-01T00:00:00.000Z"),
  };
  const poolFactory = () => connectThroughPoolQuery({
    on() {},
    async query(sqlValue, params = []) {
      const sql = String(sqlValue).replace(/\s+/g, " ").trim();
      queries.push({ sql, params: [...params] });
      if (/^(BEGIN|COMMIT|ROLLBACK|DO|CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql)
        || sql.startsWith("WITH migration AS")
        || sql.startsWith("SELECT pg_advisory_xact_lock")) return { rows: [] };
      if (sql.startsWith("UPDATE public.\"AUTO_PINGER_DATA\"")) {
        return { rows: [{ ...original, ping_region: params[6], next_ping_at: new Date(), updated_at: new Date() }] };
      }
      throw new Error(`Unexpected query in fake database: ${sql}`);
    },
  });
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  const env = { AIVEN_DATABASE_URL: databaseUrl };
  const monitor = await store.updateMonitor(OWNER, MONITOR, { serverRegion: "us-2" }, env);
  assert.equal(monitor.serverRegion, "us-2");
  const update = queries.find(call => call.sql.startsWith(`UPDATE public.${AUTO_PINGER_DATA_TABLE}`));
  assert.ok(update.sql.includes("ping_region=COALESCE($7,ping_region)"));
  assert.ok(update.sql.includes("$7::text IS NOT NULL"));
  assert.equal(update.params[6], "us-2");
  await assert.rejects(() => store.updateMonitor(OWNER, MONITOR, { serverRegion: "legacy-lane" }, env), error => error.code === "AUTOPINGER_INVALID_REGION");
  await assert.rejects(() => store.updateMonitor(OWNER, MONITOR, { serverRegion: "not a region" }, env), error => error.code === "AUTOPINGER_INVALID_REGION");
  await assert.rejects(() => store.createMonitor(OWNER, {
    targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60, serverRegion: "legacy-lane",
  }, env), error => error.code === "AUTOPINGER_INVALID_REGION");
  await store.close();
});

test("manual monitor pings are repeatable, owner-scoped, and reject paused monitors", async () => {
  const queries = [];
  const otherAccount = "00000000-0000-4000-8000-000000000001";
  let monitorEnabled = true;
  let successfulQueueUpdates = 0;
  const poolFactory = () => connectThroughPoolQuery({
    on() {},
    async end() {},
    async query(sqlValue, params = []) {
      const sql = String(sqlValue).replace(/\s+/g, " ").trim();
      queries.push({ sql, params: [...params] });
      if (/^(BEGIN|COMMIT|ROLLBACK|DO|CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql)
        || sql.startsWith("SELECT pg_advisory_xact_lock")
        || sql.startsWith("WITH migration AS")) return { rows: [] };
      if (sql.startsWith(`UPDATE public.${AUTO_PINGER_DATA_TABLE}`)) {
        assert.match(sql, /WHERE user_id=\$1 AND id=\$2/);
        assert.match(sql, /enabled IS TRUE/);
        assert.doesNotMatch(sql, /manual_ping_requested_at IS NULL|last_checked_at IS NULL/);
        const owned = params[0] === OWNER && params[1] === MONITOR;
        if (owned && monitorEnabled) successfulQueueUpdates++;
        return { rows: owned && monitorEnabled ? [{ id: MONITOR }] : [] };
      }
      if (sql.startsWith(`SELECT enabled FROM public.${AUTO_PINGER_DATA_TABLE}`)) {
        assert.match(sql, /WHERE user_id=\$1 AND id=\$2/);
        const owned = params[0] === OWNER && params[1] === MONITOR;
        return { rows: owned ? [{ enabled: monitorEnabled }] : [] };
      }
      throw new Error(`Unexpected query in manual-ping fixture: ${sql}`);
    },
  });
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  const env = { AIVEN_DATABASE_URL: "postgres://account:secret@aiven.example/pings?sslmode=require" };
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      assert.equal(await store.requestImmediatePing(OWNER, MONITOR, env), true, "every manual request queues another check");
    }
    assert.equal(successfulQueueUpdates, 4);
    assert.equal(await store.requestImmediatePing(otherAccount, MONITOR, env), false, "another account cannot queue this monitor");
    monitorEnabled = false;
    await assert.rejects(() => store.requestImmediatePing(OWNER, MONITOR, env), error => error.code === "AUTOPINGER_MONITOR_DISABLED");
    assert.ok(queries.some(({ sql }) => sql.includes("manual_ping_requested_at=now()")));
  } finally { await store.close(); }

  const queuedOwners = [];
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    store: { requestImmediatePing: async (owner, id) => { queuedOwners.push([owner, id]); return true; } },
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await handlers.dispatch(request(`/api/autopinger/monitors/${MONITOR}/ping`, { method: "POST" }), {}, ["monitors", MONITOR, "ping"], "POST");
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { ok: true, queued: true });
  }
  assert.deepEqual(queuedOwners, Array.from({ length: 3 }, () => [OWNER, MONITOR]));

  const guestHandlers = createAutoPingerHandlers({
    getUserImpl: async () => null,
    store: { requestImmediatePing: async () => { throw new Error("guests must not queue checks"); } },
  });
  const guest = await guestHandlers.dispatch(request(`/api/autopinger/monitors/${MONITOR}/ping`, { method: "POST" }), {}, ["monitors", MONITOR, "ping"], "POST");
  assert.equal(guest.status, 401);

  const pausedHandlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    store: { requestImmediatePing: async () => { throw Object.assign(new Error("paused"), { code: "AUTOPINGER_MONITOR_DISABLED" }); } },
  });
  const paused = await pausedHandlers.dispatch(request(`/api/autopinger/monitors/${MONITOR}/ping`, { method: "POST" }), {}, ["monitors", MONITOR, "ping"], "POST");
  assert.equal(paused.status, 409);
  assert.match((await paused.json()).error, /paused/i);
  const page = read("../cloudflare-pages/src/shared/AutoPingerPage.jsx");
  assert.match(page, /disabled=\{Boolean\(busyKey\) \|\| !monitor\.enabled\}/);
  assert.match(page, /Queue a manual check/);
  assert.doesNotMatch(page, /rate-limited check|AUTOPINGER_PING_COOLDOWN/);
});

test("Auto Pinger uses only the shared Aiven account database and ignores legacy shard bindings", () => {
  const aivenUrl = "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require";
  const database = discoverAutoPingerDatabase({
    AIVEN_DATABASE_URL: aivenUrl,
    DATABASE_URL: "postgres://old:secret@fallback.example/old?sslmode=require",
    NEON_DATABASE_PINGER_1: "postgres://monitor:secret@pinger-one.neon.tech/pings?sslmode=require",
    POSTGRES_URL: "postgres://monitor:secret@other.neon.tech/pings?sslmode=require",
  });
  assert.deepEqual(database, { key: "AIVEN_DATABASE_URL", connectionString: aivenUrl });
  assert.deepEqual(discoverAutoPingerDatabase({ DATABASE_URL: aivenUrl }), { key: "DATABASE_URL", connectionString: aivenUrl });
  assert.equal(discoverAutoPingerDatabase({ NEON_DATABASE_PINGER_1: "postgres://monitor:secret@pinger-one.neon.tech/pings" }), null);
  for (const path of ["../.env.example", "../workers/suga/.env.example"]) {
    const example = read(path);
    assert.match(example, /AIVEN_DATABASE_URL=/);
    assert.doesNotMatch(example, /^SUGA_/m);
    assert.doesNotMatch(example, /NEON_DATABASE_PINGER_\d/);
    assert.doesNotMatch(example, /NEON_DATABASE_PINGER_MAX_STORAGE_BYTES|NEON_DATABASE_PINGER_USAGE_THRESHOLD_PERCENT/);
  }
});

test("one-time legacy import copies saved ping data into AUTO_PINGER_DATA without deleting source rows", async () => {
  const sourceUrl = "postgres://monitor:secret@pinger-one.neon.tech/pings?sslmode=require";
  const targetUrl = "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require";
  const sources = discoverLegacyAutoPingerSources({
    NEON_DATABASE_PINGER_2: sourceUrl,
    POSTGRES_URL: "postgres://monitor:secret@pinger-one-pooler.neon.tech/pings?sslmode=require",
  });
  assert.deepEqual(sources.map(source => source.key), ["NEON_DATABASE_PINGER_2"]);

  const importedRow = {
    id: MONITOR,
    user_id: OWNER,
    target_url: "https://status.example/health",
    method: "HEAD",
    interval_seconds: 300,
    ping_region: "legacy-lane",
    enabled: true,
    next_ping_at: new Date("2026-01-01T00:05:00.000Z"),
    last_result: "proxy_error",
    last_status_code: 503,
    last_latency_ms: 45,
    last_checked_at: new Date("2026-01-01T00:00:00.000Z"),
    created_at: new Date("2025-12-31T00:00:00.000Z"),
    updated_at: new Date("2026-01-01T00:00:00.000Z"),
  };
  const imported = [];
  let sourceRead = false;
  const poolFactory = options => {
    const hostname = new URL(options.connectionString).hostname;
    if (hostname === "account-db.aivencloud.com") {
      return {
        async query(sqlValue, params = []) {
          const sql = String(sqlValue).replace(/\s+/g, " ").trim();
          if (/^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE|BEGIN|COMMIT|ROLLBACK)/i.test(sql) || sql.startsWith("WITH migration AS")) return { rows: [] };
          if (sql.startsWith(`INSERT INTO public.${AUTO_PINGER_DATA_TABLE}`)) {
            imported.push({ sql, params: [...params] });
            return { rows: [{ id: params[0] }] };
          }
          throw new Error(`Unexpected Aiven migration query: ${sql}`);
        },
        async end() {},
      };
    }
    if (hostname === "pinger-one.neon.tech") {
      return {
        async query(sqlValue) {
          const sql = String(sqlValue);
          assert.match(sql, /FROM public\.nish_auto_pinger_monitors/);
          if (sql.includes("monitor_type")) throw Object.assign(new Error('column "monitor_type" does not exist'), { code: "42703", column: "monitor_type" });
          if (sql.includes("keyword")) throw Object.assign(new Error('column "keyword" does not exist'), { code: "42703", column: "keyword" });
          if (!sourceRead) {
            sourceRead = true;
            return { rows: [importedRow] };
          }
          return { rows: [] };
        },
        async end() {},
      };
    }
    throw new Error(`Unexpected migration database: ${hostname}`);
  };
  const result = await migrateLegacyAutoPingerData({
    env: { AIVEN_DATABASE_URL: targetUrl, NEON_DATABASE_PINGER_2: sourceUrl },
    poolFactory,
  });
  assert.deepEqual(result, {
    sources: [{ key: "NEON_DATABASE_PINGER_2", rowsRead: 1, imported: 1, alreadyPresent: 0, tableMissing: false }],
    imported: 1,
    alreadyPresent: 0,
  });
  assert.equal(imported.length, 1);
  assert.match(imported[0].sql, /ON CONFLICT \(id\) DO UPDATE/);
  assert.match(imported[0].sql, /stored\.updated_at < EXCLUDED\.updated_at/);
  assert.match(imported[0].sql, /monitor_type,keyword/);
  assert.equal(imported[0].params[0], MONITOR);
  assert.equal(imported[0].params[1], OWNER);
  assert.equal(imported[0].params[2], "https://status.example/health");
  assert.equal(imported[0].params[4], 300);
  assert.equal(imported[0].params[5], "us", "legacy non-US assignments are rehomed to the default US instance");
  assert.equal(imported[0].params[8], "request_error", "legacy proxy outcomes are normalized to a generic failure");
  assert.equal(imported[0].params[9], 503);
  assert.equal(imported[0].params[10], 45);
  assert.equal(imported[0].params[14], "http");
  assert.equal(imported[0].params[15], null);
});

test("legacy migration imports valid ICMP and keyword monitor fields when the source schema has them", async () => {
  const sourceUrl = "postgres://monitor:secret@pinger-two.neon.tech/pings?sslmode=require";
  const targetUrl = "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require";
  const sourceRows = [
    { id: MONITOR, user_id: OWNER, target_url: "8.8.8.8", method: "GET", interval_seconds: 60, ping_region: "us", monitor_type: "icmp", keyword: null, enabled: true, next_ping_at: new Date(), last_result: "icmp_response", last_status_code: null, last_latency_ms: 12, last_checked_at: new Date(), created_at: new Date(), updated_at: new Date() },
    { id: "33333333-3333-4333-8333-333333333333", user_id: OWNER, target_url: "https://status.example/health", method: "GET", interval_seconds: 300, ping_region: "legacy-lane", monitor_type: "keyword", keyword: "READY", enabled: true, next_ping_at: new Date(), last_result: "keyword_match", last_status_code: 200, last_latency_ms: 45, last_checked_at: new Date(), created_at: new Date(), updated_at: new Date() },
  ];
  const imports = [];
  let read = false;
  const poolFactory = options => {
    const host = new URL(options.connectionString).hostname;
    if (host === "account-db.aivencloud.com") return {
      async query(sqlValue, params = []) {
        const sql = String(sqlValue).replace(/\\s+/g, " ").trim();
        if (/^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE|BEGIN|COMMIT|ROLLBACK)/i.test(sql) || sql.startsWith("WITH migration AS")) return { rows: [] };
        if (sql.startsWith(`INSERT INTO public.${AUTO_PINGER_DATA_TABLE}`)) {
          imports.push({ sql, params: [...params] });
          return { rows: [{ id: params[0] }] };
        }
        throw new Error(`Unexpected migration query: ${sql}`);
      },
      async end() {},
    };
    if (host === "pinger-two.neon.tech") return {
      async query(sqlValue) {
        const sql = String(sqlValue);
        assert.match(sql, /monitor_type/);
        assert.match(sql, /keyword/);
        if (!read) { read = true; return { rows: sourceRows }; }
        return { rows: [] };
      },
      async end() {},
    };
    throw new Error(`Unexpected migration database: ${host}`);
  };
  const result = await migrateLegacyAutoPingerData({ env: { AIVEN_DATABASE_URL: targetUrl, NEON_DATABASE_PINGER_1: sourceUrl }, poolFactory });
  assert.equal(result.imported, 2);
  assert.equal(imports.length, 2);
  assert.equal(imports[0].params[14], "icmp");
  assert.equal(imports[0].params[15], null);
  assert.equal(imports[0].params[3], "GET");
  assert.equal(imports[1].params[14], "keyword");
  assert.equal(imports[1].params[15], "READY");
  assert.equal(imports[1].params[8], "keyword_match");
});

test("monitor creation writes only the monitor and saved-result table on Aiven without quota configuration", async () => {
  const queries = [];
  const insertedHosts = [];
  const poolOptionsSeen = [];
  const poolFactory = options => {
    const hostname = new URL(options.connectionString).hostname;
    poolOptionsSeen.push(options);
    return connectThroughPoolQuery({
      on() {},
      async query(sqlValue, params = []) {
        const sql = String(sqlValue).replace(/\s+/g, " ").trim();
        queries.push({ hostname, sql, params: [...params] });
        if (/^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE|BEGIN|COMMIT|ROLLBACK)/i.test(sql)
          || sql.startsWith("WITH migration AS")
          || sql.startsWith("SELECT pg_advisory_xact_lock")) return { rows: [] };
        if (sql.startsWith("WITH owned AS")) {
          insertedHosts.push(hostname);
          const [userId, targetUrl, method, intervalSeconds, pingRegion] = params;
          return { rows: [{
            id: MONITOR,
            user_id: userId,
            target_url: targetUrl,
            method,
            interval_seconds: intervalSeconds,
            ping_region: pingRegion,
            enabled: true,
            next_ping_at: new Date(),
            last_result: null,
            last_status_code: null,
            last_latency_ms: null,
            last_checked_at: null,
            created_at: new Date(),
            updated_at: new Date(),
          }] };
        }
        throw new Error(`Unexpected query in fake Aiven database: ${sql}`);
      },
      async end() {},
    });
  };
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  const env = {
    AIVEN_DATABASE_URL: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
    NEON_DATABASE_PINGER_1: "postgres://monitor:secret@pinger-one.neon.tech/pings1?sslmode=require",
    NEON_DATABASE_PINGER_MAX_STORAGE_BYTES: "10000000",
    NEON_DATABASE_PINGER_USAGE_THRESHOLD_PERCENT: "85",
  };
  const monitor = await store.createMonitor(OWNER, {
    targetUrl: "https://status.example/health",
    method: "GET",
    intervalSeconds: 60,
  }, env);
  assert.equal(monitor.id, MONITOR);
  assert.equal(monitor.targetUrl, "https://status.example/health");
  assert.equal(monitor.serverRegion, "us");
  assert.equal("shardKey" in monitor, false);
  assert.deepEqual(insertedHosts, ["account-db.aivencloud.com"]);
  assert.deepEqual(poolOptionsSeen.map(options => new URL(options.connectionString).hostname), ["account-db.aivencloud.com"]);
  assert.equal(poolOptionsSeen[0].max, 1);
  assert.equal(poolOptionsSeen[0].idleTimeoutMillis, 5_000);
  assert.equal(poolOptionsSeen[0].maxLifetimeSeconds, undefined);
  assert.equal(poolOptionsSeen[0].options, "-c idle_session_timeout=30s");
  assert.ok(queries.every(call => call.hostname === "account-db.aivencloud.com"));
  assert.ok(queries.some(call => call.sql.includes(`public.${AUTO_PINGER_DATA_TABLE}`)));
  assert.ok(queries.every(call => !/nish_auto_pinger_account_shards/i.test(call.sql)));
  assert.ok(queries.filter(call => /^(SELECT|INSERT|UPDATE|DELETE)/i.test(call.sql)).every(call => !/nish_auto_pinger_monitors/i.test(call.sql)));
  const monitorInsert = queries.find(call => call.sql.startsWith("WITH owned AS"));
  assert.match(monitorInsert.sql, /WITH owned AS/);
  assert.match(monitorInsert.sql, /SELECT count\(\*\)::integer AS monitor_count/);
  assert.match(monitorInsert.sql, /monitor_count < \$8/);
  assert.match(monitorInsert.sql, /interval '10 seconds' \+ random\(\) \* interval '20 seconds'/);
  const beginIndex = queries.findIndex(call => call.sql === "BEGIN ISOLATION LEVEL READ COMMITTED");
  const ownerLockIndex = queries.findIndex(call => call.sql.startsWith("SELECT pg_advisory_xact_lock")
    && call.params[0] === `nish-auto-pinger-monitor:${OWNER}`);
  const insertIndex = queries.findIndex(call => call.sql.startsWith("WITH owned AS"));
  const commitIndex = queries.findIndex((call, index) => index > insertIndex && call.sql === "COMMIT");
  assert.deepEqual(queries[ownerLockIndex].params, [`nish-auto-pinger-monitor:${OWNER}`]);
  assert.ok(beginIndex >= 0 && beginIndex < ownerLockIndex && ownerLockIndex < insertIndex && insertIndex < commitIndex);
  assert.equal(queries.filter(call => call.sql.startsWith("WITH owned AS")).length, 1, "the locked transaction uses one conditional count-and-insert statement");
  assert.deepEqual(monitorInsert.params, [OWNER, "https://status.example/health", "GET", 60, "us", "http", null, AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT]);
  await store.close();
});

test("concurrent monitor creation serializes by owner and cannot exceed the 25-monitor cap", async () => {
  const initialCount = AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT - 1;
  const counts = new Map([[OWNER.toLowerCase(), initialCount]]);
  const lockTails = new Map();
  const queriesByClient = new Map();
  let clientSequence = 0;
  let activeOwnerLocks = 0;
  let peakOwnerLocks = 0;

  async function acquireLock(key) {
    const previous = lockTails.get(key) || Promise.resolve();
    let releaseCurrent;
    const current = new Promise(resolve => { releaseCurrent = resolve; });
    lockTails.set(key, previous.then(() => current));
    await previous;
    activeOwnerLocks++;
    peakOwnerLocks = Math.max(peakOwnerLocks, activeOwnerLocks);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeOwnerLocks--;
      releaseCurrent();
    };
  }

  const poolFactory = () => ({
    on() {},
    async query(sqlValue) {
      const sql = String(sqlValue).replace(/\s+/g, " ").trim();
      if (/^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql) || sql.startsWith("WITH migration AS")) return { rows: [] };
      throw new Error(`Unexpected pool-level query: ${sql}`);
    },
    async connect() {
      const clientId = ++clientSequence;
      const commands = [];
      queriesByClient.set(clientId, commands);
      let releaseLock;
      let pendingOwner;
      let inTransaction = false;
      return {
        async query(sqlValue, params = []) {
          const sql = String(sqlValue).replace(/\s+/g, " ").trim();
          commands.push({ sql, params: [...params] });
          if (sql === "BEGIN" || sql === "BEGIN ISOLATION LEVEL READ COMMITTED") {
            assert.equal(inTransaction, false);
            inTransaction = true;
            return { rows: [] };
          }
          if (sql.startsWith("SELECT pg_advisory_xact_lock")) {
            assert.equal(inTransaction, true);
            releaseLock = await acquireLock(params[0]);
            return { rows: [] };
          }
          if (/^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql) || sql.startsWith("WITH migration AS")) {
            assert.equal(inTransaction, true);
            assert.equal(typeof releaseLock, "function", "schema DDL must stay behind its advisory lock");
            return { rows: [] };
          }
          if (sql.startsWith("WITH owned AS")) {
            assert.equal(inTransaction, true);
            assert.equal(typeof releaseLock, "function", "the owner lock must be held before taking the count snapshot");
            const ownerKey = String(params[0]).toLowerCase();
            if ((counts.get(ownerKey) || 0) >= Number(params[7])) return { rows: [] };
            pendingOwner = ownerKey;
            return { rows: [{
              id: MONITOR,
              user_id: params[0],
              target_url: params[1],
              method: params[2],
              interval_seconds: params[3],
              ping_region: params[4],
              monitor_type: params[5],
              keyword: params[6],
              enabled: true,
              next_ping_at: new Date(),
              last_result: null,
              last_status_code: null,
              last_latency_ms: null,
              last_checked_at: null,
              created_at: new Date(),
              updated_at: new Date(),
            }] };
          }
          if (sql === "COMMIT" || sql === "ROLLBACK") {
            assert.equal(inTransaction, true);
            if (sql === "COMMIT" && pendingOwner) counts.set(pendingOwner, (counts.get(pendingOwner) || 0) + 1);
            pendingOwner = null;
            inTransaction = false;
            releaseLock?.();
            releaseLock = undefined;
            return { rows: [] };
          }
          throw new Error(`Unexpected transaction query: ${sql}`);
        },
        release() {
          releaseLock?.();
          releaseLock = undefined;
        },
      };
    },
    async end() {},
  });

  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  const env = { AIVEN_DATABASE_URL: "postgres://account:secret@aiven.example/pings?sslmode=require" };
  const attempts = Array.from({ length: 8 }, (_, index) => store.createMonitor(OWNER, {
    targetUrl: `https://status.example/concurrent-${index}`,
    method: "GET",
    intervalSeconds: 60,
  }, env));
  const results = await Promise.allSettled(attempts);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected" && result.reason.code === "AUTOPINGER_MONITOR_LIMIT").length, 7);
  assert.equal(counts.get(OWNER.toLowerCase()), AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT);
  assert.equal(peakOwnerLocks, 1);
  assert.equal(queriesByClient.size, 9, "one schema transaction is shared before the eight monitor transactions");
  const commandLists = [...queriesByClient.values()];
  const schemaCommands = commandLists.find(commands => commands.some(command => command.params[0] === "nish-auto-pinger-schema:v1"));
  assert.ok(schemaCommands);
  assert.equal(schemaCommands[0].sql, "BEGIN");
  assert.match(schemaCommands[1].sql, /^SELECT pg_advisory_xact_lock/);
  assert.ok(schemaCommands.some(command => command.sql.includes("ADD COLUMN IF NOT EXISTS ping_region")));
  assert.equal(schemaCommands.at(-1).sql, "COMMIT");
  const ownerCommands = commandLists.filter(commands => commands.some(command => command.sql.startsWith("WITH owned AS")));
  assert.equal(ownerCommands.length, 8);
  for (const commands of ownerCommands) {
    assert.equal(commands.length, 4);
    assert.equal(commands[0].sql, "BEGIN ISOLATION LEVEL READ COMMITTED");
    assert.match(commands[1].sql, /^SELECT pg_advisory_xact_lock/);
    assert.match(commands[2].sql, /^WITH owned AS/);
    assert.ok(["COMMIT", "ROLLBACK"].includes(commands[3].sql));
    assert.deepEqual(commands[1].params, [`nish-auto-pinger-monitor:${OWNER}`]);
  }
  await store.close();
});

test("monitor creation retries transient idempotent schema setup without replaying its INSERT", async () => {
  const pools = [];
  const logs = [];
  let firstPoolSchemaAttempts = 0;
  let insertAttempts = 0;
  const poolFactory = options => {
    const poolIndex = pools.length;
    const pool = {
      endCalls: 0,
      on() {},
      async query(sqlValue, params = []) {
        const sql = String(sqlValue).replace(/\\s+/g, " ").trim();
        if (/^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE|BEGIN|COMMIT|ROLLBACK)/i.test(sql)
          || sql.startsWith("WITH migration AS")
          || sql.startsWith("SELECT pg_advisory_xact_lock")) {
          if (/^(BEGIN|COMMIT|ROLLBACK)(?:\s|$)/i.test(sql) || sql.startsWith("SELECT pg_advisory_xact_lock")) return { rows: [] };
          if (poolIndex === 0 && firstPoolSchemaAttempts++ === 0) {
            throw Object.assign(new Error("connection terminated"), { code: "08006" });
          }
          return { rows: [] };
        }
        if (sql.startsWith("WITH owned AS")) {
          insertAttempts++;
          return { rows: [{
            id: MONITOR, user_id: params[0], target_url: params[1], method: params[2],
            interval_seconds: params[3], ping_region: params[4], monitor_type: params[5], keyword: params[6],
            enabled: true, next_ping_at: new Date(), last_result: null, last_status_code: null,
            last_latency_ms: null, last_checked_at: null, created_at: new Date(), updated_at: new Date(),
          }] };
        }
        throw new Error(`Unexpected query: ${sql}`);
      },
      async end() { this.endCalls++; },
    };
    connectThroughPoolQuery(pool);
    pools.push(pool);
    assert.ok(options.connectionString);
    return pool;
  };
  const store = createAutoPingerStore({ poolFactory, logger: { warn: (...args) => logs.push(args) } });
  const monitor = await store.createMonitor(OWNER, {
    targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60,
  }, { AIVEN_DATABASE_URL: "postgres://account:secret@aiven.example/pings?sslmode=require" });
  assert.equal(monitor.id, MONITOR);
  assert.equal(pools.length, 2);
  assert.equal(pools[0].endCalls, 1, "the failed connection is discarded before retry");
  assert.equal(insertAttempts, 1, "only the idempotent schema bootstrap is retried");
  assert.ok(logs.some(([message]) => /database-schema-retry/.test(message)));
  assert.doesNotMatch(JSON.stringify(logs), /aiven\\.example|secret|password/i);
  await store.close();
});

test("storage persists keyword settings and ICMP monitor types while keeping legacy HTTP defaults", async () => {
  const inserts = [];
  const updates = [];
  const poolFactory = () => connectThroughPoolQuery({
    on() {},
    async query(sqlValue, params = []) {
      const sql = String(sqlValue).replace(/\\s+/g, " ").trim();
      if (/^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE|BEGIN|COMMIT|ROLLBACK)/i.test(sql)
        || sql.startsWith("WITH migration AS")
        || sql.startsWith("SELECT pg_advisory_xact_lock")) return { rows: [] };
      if (sql.startsWith("WITH owned AS")) {
        inserts.push({ sql, params: [...params] });
        return { rows: [{
          id: MONITOR, user_id: params[0], target_url: params[1], method: params[2],
          interval_seconds: params[3], ping_region: params[4], monitor_type: params[5], keyword: params[6],
          enabled: true, next_ping_at: new Date(), last_result: null, last_status_code: null,
          last_latency_ms: null, last_checked_at: null, created_at: new Date(), updated_at: new Date(),
        }] };
      }
      if (sql.startsWith(`UPDATE public.${AUTO_PINGER_DATA_TABLE}`)) {
        updates.push({ sql, params: [...params] });
        return { rows: [{
          id: MONITOR, user_id: params[0], target_url: params[2], method: params[3] || "GET",
          interval_seconds: params[4] || 60, ping_region: params[6] || "us", monitor_type: params[7] || "http",
          keyword: params[8] ? params[9] : "READY", enabled: true, next_ping_at: new Date(),
          last_result: null, last_status_code: null, last_latency_ms: null, last_checked_at: null,
          created_at: new Date(), updated_at: new Date(),
        }] };
      }
      throw new Error(`Unexpected test query: ${sql}`);
    },
    async end() {},
  });
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  const env = { AIVEN_DATABASE_URL: "postgres://account:secret@aiven.example/pings?sslmode=require" };
  const keyword = await store.createMonitor(OWNER, {
    targetUrl: "https://status.example/health", monitorType: "keyword", keyword: "READY", method: "GET", intervalSeconds: 60, serverRegion: "us",
  }, env);
  const icmp = await store.createMonitor(OWNER, {
    targetUrl: "8.8.8.8", monitorType: "icmp", method: "GET", intervalSeconds: 60, serverRegion: "us",
  }, env);
  assert.equal(keyword.monitorType, "keyword");
  assert.equal(keyword.keyword, "READY");
  assert.equal(keyword.method, "GET");
  assert.equal(icmp.monitorType, "icmp");
  assert.equal(icmp.method, "ICMP");
  assert.equal(icmp.keyword, null);
  assert.ok(inserts.every(item => /monitor_type,keyword/.test(item.sql)));
  assert.deepEqual(inserts.map(item => [item.params[5], item.params[6]]), [["keyword", "READY"], ["icmp", null]]);
  const changed = await store.updateMonitor(OWNER, MONITOR, {
    targetUrl: "https://status.example/new", monitorType: "http", keyword: null, method: "HEAD",
  }, env);
  assert.equal(changed.monitorType, "http");
  assert.equal(changed.keyword, null);
  assert.equal(changed.method, "HEAD");
  assert.match(updates[0].sql, /monitor_type=COALESCE\(\$8::text,monitor_type\)/);
  assert.deepEqual([updates[0].params[7], updates[0].params[8], updates[0].params[9]], ["http", true, null]);
  await store.close();
});

test("Auto Pinger monitor reads reset a stale database pool and retry without mutating saved targets", async () => {
  const pools = [];
  let failedFirstRead = false;
  const row = {
    id: MONITOR,
    user_id: OWNER,
    target_url: "https://status.example/health",
    method: "GET",
    monitor_type: "http",
    keyword: null,
    interval_seconds: 60,
    ping_region: "us",
    enabled: true,
    next_ping_at: new Date("2026-01-01T00:00:00.000Z"),
    last_result: "http_response",
    last_status_code: 200,
    last_latency_ms: 42,
    last_checked_at: new Date("2026-01-01T00:00:00.000Z"),
    created_at: new Date("2025-12-31T00:00:00.000Z"),
    updated_at: new Date("2026-01-01T00:00:00.000Z"),
  };
  const poolFactory = () => {
    const pool = {
      statements: [],
      endCalls: 0,
      on() {},
      async query(sqlValue) {
        const sql = String(sqlValue).replace(/\s+/g, " ").trim();
        pool.statements.push(sql);
        if (/^(BEGIN|COMMIT|ROLLBACK|DO|CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql)
          || sql.startsWith("WITH migration AS")
          || sql.startsWith("SELECT pg_advisory_xact_lock")) return { rows: [] };
        if (sql.startsWith("SELECT id,user_id,")) {
          if (!failedFirstRead) {
            failedFirstRead = true;
            throw Object.assign(new Error("connection terminated"), { code: "08006" });
          }
          return { rows: [row] };
        }
        throw new Error(`Unexpected fake database query: ${sql}`);
      },
      async end() { pool.endCalls += 1; },
    };
    connectThroughPoolQuery(pool);
    pools.push(pool);
    return pool;
  };
  const logs = [];
  const store = createAutoPingerStore({ poolFactory, logger: { warn: (...args) => logs.push(args) } });
  const monitors = await store.listMonitors(OWNER, {
    AIVEN_DATABASE_URL: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  });

  assert.equal(monitors.length, 1);
  assert.equal(monitors[0].id, MONITOR);
  assert.equal(monitors[0].targetUrl, row.target_url);
  assert.equal(pools.length, 2);
  assert.equal(pools[0].endCalls, 1);
  assert.equal(pools[0].statements.filter(sql => sql.startsWith("SELECT id,user_id,")).length, 1);
  assert.equal(pools[1].statements.filter(sql => sql.startsWith("SELECT id,user_id,")).length, 1);
  assert.ok(pools.every(pool => pool.statements.every(sql => !/^(INSERT|UPDATE|DELETE)\b/i.test(sql))));
  assert.match(logs[0][0], /database-read-retry/);
  assert.doesNotMatch(JSON.stringify(logs), /account-db|secret|password/i);

  await store.close();
  assert.equal(pools[1].endCalls, 1);
});

test("Suga saves the latest ping result back into the Aiven AUTO_PINGER_DATA row", async () => {
  const calls = [];
  const store = createAutoPingerStore({
    poolFactory: options => ({
      on() {},
      async query(sqlValue, params = []) {
        calls.push({ host: new URL(options.connectionString).hostname, sql: String(sqlValue).replace(/\s+/g, " ").trim(), params: [...params] });
        return { rows: [{ id: MONITOR }] };
      },
      async end() {},
    }),
    logger: { warn() {} },
  });
  const checkedAt = "2026-01-02T03:04:05.000Z";
  const saved = await store.recordPingResult({
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  }, MONITOR, { result: "http_response", statusCode: 204, latencyMs: 37, checkedAt });
  assert.equal(saved, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].host, "account-db.aivencloud.com");
  assert.match(calls[0].sql, /UPDATE public\."AUTO_PINGER_DATA"/);
  assert.match(calls[0].sql, /last_result=\$2,last_status_code=\$3,last_latency_ms=\$4,last_checked_at=\$5/);
  assert.deepEqual(calls[0].params, [MONITOR, "http_response", 204, 37, new Date(checkedAt)]);
  await store.close();
});

test("API infrastructure failures are reduced to a sanitized client error and sanitized server log", async () => {
  const logs = [];
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    store: { listMonitors: async () => { throw new Error("postgres://secret:password@neon-db.example/production\nStack: internal details"); } },
    logger: { warn: (...args) => logs.push(args) },
  });
  const response = await handlers.dispatch(request("/api/autopinger/monitors"), {}, ["monitors"], "GET");
  const text = await response.text();
  assert.equal(response.status, 503);
  assert.equal(JSON.parse(text).error, "There was a server error. Please try again shortly.");
  assert.doesNotMatch(text, /postgres|neon|secret|password|production|stack|internal details/i);
  assert.deepEqual(logs, [["[autopinger api] request failed", { operation: "list_monitors", name: "Error", code: "unknown" }]]);
  assert.doesNotMatch(JSON.stringify(logs), /postgres:\/\/|secret|password|production|internal details/i);
});

test("monitor creation failures retain only a safe create-operation code in diagnostics", async () => {
  const logs = [];
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    validateTargetImpl: async value => new URL(value).href,
    store: {
      createMonitor: async () => {
        throw Object.assign(new Error("postgres://private-user:private-password@private-db.example/pings"), { code: "ETIMEDOUT" });
      },
    },
    logger: { warn: (...args) => logs.push(args) },
  });
  const response = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60 },
  }), {
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: JSON.stringify({ us: "https://us-health.example/health/autopinger" }),
  }, ["monitors"], "POST");
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "There was a server error. Please try again shortly.");
  assert.deepEqual(logs, [["[autopinger api] request failed", { operation: "create_monitor", name: "Error", code: "ETIMEDOUT" }]]);
  assert.doesNotMatch(JSON.stringify(logs), /private-user|private-password|private-db|status\.example/);
});
