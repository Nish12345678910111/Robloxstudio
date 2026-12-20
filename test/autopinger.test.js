import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createAutoPingerHandlers } from "../functions/api/autopinger.js";
import {
  AUTO_PINGER_MONITOR_SCHEMA_DDL,
  AUTO_PINGER_POINTER_SCHEMA_DDL,
  createAutoPingerStore,
  discoverPingerShards,
  isShardCapacityError,
  isShardOverUsage,
  orderPingerShards,
  tryCreateAcrossShards,
  usageConfigForShard,
} from "../workers/suga/storage.js";
import { AUTO_PINGER_PAGE_PATH, getAutoPingerCanonicalRedirect } from "../cloudflare-pages/src/shared/autopinger-routes.js";
import { AUTO_PINGER_DEFAULT_REGION, getAutoPingerRegions } from "../workers/suga/regions.js";
import { AUTO_PINGER_PAGE_META } from "../cloudflare-pages/src/shared/autopinger-seo.js";
import { getNishSitemapEntries } from "../cloudflare-pages/src/shared/nish-devtools-sitemap.js";
import { DIRECTORY_ITEMS } from "../cloudflare-pages/src/shared/productionsDirectoryData.js";
import { onRequest as pagesMiddleware } from "../functions/_middleware.js";

const ORIGIN = "https://nishproductions.pages.dev";
const OWNER = "b9c248e4-9c1a-4c3e-86e9-302b3a74e112";
const MONITOR = "110ad872-2d32-4f67-927a-3ed3af9c2f7c";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

function request(path, { method = "GET", body, origin = method === "GET" ? undefined : ORIGIN } = {}) {
  const headers = new Headers();
  if (origin) headers.set("origin", origin);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request(`${ORIGIN}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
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

test("ping-server options use configured regions and default to a US worker", () => {
  assert.equal(AUTO_PINGER_DEFAULT_REGION, "us");
  assert.deepEqual(getAutoPingerRegions({}), []);
  assert.deepEqual(getAutoPingerRegions({ SUGA_PINGER_REGIONS: "" }), []);
  assert.deepEqual(getAutoPingerRegions({ SUGA_PINGER_REGIONS: "us" }), [{ id: "us", label: "US server · United States" }]);
  assert.deepEqual(getAutoPingerRegions({ SUGA_PINGER_REGIONS: "us,eu,us,not a region" }), [
    { id: "us", label: "US server · United States" },
    { id: "eu", label: "Europe server" },
  ]);
  assert.deepEqual(getAutoPingerRegions({ SUGA_PINGER_REGIONS: "constructor" }), [
    { id: "constructor", label: "CONSTRUCTOR server" },
  ]);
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
  assert.match(page, /PING SERVER/);
  assert.match(page, /No ping servers are configured/);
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
  assert.match(page, /No monitor URLs are shown before your session is verified/);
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
  }), { SUGA_PINGER_REGIONS: "us" }, ["monitors"], "POST");
  assert.equal(saved.status, 201);
  assert.deepEqual(storedInput, { targetUrl: "https://status.example/health", method: "HEAD", intervalSeconds: 300, serverRegion: "us" });
  assert.doesNotMatch(await saved.text(), /username|password|alice|plain-secret|headers|shard/i);

  const monitorSchema = AUTO_PINGER_MONITOR_SCHEMA_DDL.join("\n");
  const pointerSchema = AUTO_PINGER_POINTER_SCHEMA_DDL;
  for (const schema of [monitorSchema, pointerSchema]) {
    assert.doesNotMatch(schema, /username|password|FOREIGN KEY|REFERENCES|ON DELETE|CASCADE/i);
  }
  assert.match(pointerSchema, /account_id UUID PRIMARY KEY/);
  assert.match(pointerSchema, /shard_key TEXT NOT NULL/);
  assert.match(monitorSchema, /user_id UUID NOT NULL/);
  assert.match(monitorSchema, /target_url TEXT NOT NULL/);
  assert.match(monitorSchema, /ping_region TEXT NOT NULL/);
  assert.match(monitorSchema, /ADD COLUMN IF NOT EXISTS ping_region/);
  assert.match(monitorSchema, /nish_auto_pinger_region_due_idx/);
});

test("monitor server choices are returned from configuration and unavailable regions cannot be selected", async () => {
  let saved = null;
  const handlers = createAutoPingerHandlers({
    getUserImpl: async () => ({ id: OWNER }),
    store: {
      listMonitors: async () => [],
      createMonitor: async (_owner, input) => { saved = input; return { id: MONITOR, ...input }; },
    },
    validateTargetImpl: async value => new URL(value).href,
  });
  const env = { SUGA_PINGER_REGIONS: "us,eu" };
  const get = await handlers.dispatch(request("/api/autopinger/monitors"), env, ["monitors"], "GET");
  const listing = await get.json();
  assert.deepEqual(listing.servers, [
    { id: "us", label: "US server · United States" },
    { id: "eu", label: "Europe server" },
  ]);
  assert.equal(listing.defaultServerRegion, "us");

  const unconfigured = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60 },
  }), { SUGA_PINGER_REGIONS: "" }, ["monitors"], "POST");
  assert.equal(unconfigured.status, 400);

  const accepted = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60, serverRegion: "eu" },
  }), env, ["monitors"], "POST");
  assert.equal(accepted.status, 201);
  assert.equal(saved.serverRegion, "eu");

  const rejected = await handlers.dispatch(request("/api/autopinger/monitors", {
    method: "POST",
    body: { targetUrl: "https://status.example/health", method: "GET", intervalSeconds: 60, serverRegion: "asia" },
  }), env, ["monitors"], "POST");
  assert.equal(rejected.status, 400);
  assert.match(await rejected.text(), /available ping servers/i);
});

test("storage changes an existing monitor's server region and queues its next ping", async () => {
  const queries = [];
  const shardUrl = "postgres://monitor:secret@pinger-one.neon.tech/pings?sslmode=require";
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
  const poolFactory = () => ({
    on() {},
    async query(sqlValue, params = []) {
      const sql = String(sqlValue).replace(/\\s+/g, " ").trim();
      queries.push({ sql, params: [...params] });
      if (/^(CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql)) return { rows: [] };
      if (sql.startsWith("SELECT id,user_id,target_url")) return { rows: [original] };
      if (sql.startsWith("UPDATE public.nish_auto_pinger_monitors")) {
        return { rows: [{ ...original, ping_region: params[6], next_ping_at: new Date(), updated_at: new Date() }] };
      }
      throw new Error(`Unexpected query in fake database: ${sql}`);
    },
  });
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  const monitor = await store.updateMonitor(OWNER, MONITOR, { serverRegion: "eu" }, {
    NEON_DATABASE_PINGER_1: shardUrl,
  });
  assert.equal(monitor.serverRegion, "eu");
  const update = queries.find(call => call.sql.startsWith("UPDATE public.nish_auto_pinger_monitors"));
  assert.ok(update.sql.includes("ping_region=COALESCE($7,ping_region)"));
  assert.ok(update.sql.includes("$7::text IS NOT NULL"));
  assert.equal(update.params[6], "eu");
  await assert.rejects(() => store.updateMonitor(OWNER, MONITOR, { serverRegion: "not a region" }, {
    NEON_DATABASE_PINGER_1: shardUrl,
  }), error => error.code === "AUTOPINGER_INVALID_REGION");
  await store.close();
});

test("shard discovery sorts indexed Neon bindings and de-duplicates usable Vercel/Neon SSL URLs", () => {
  const env = {
    AIVEN_DATABASE_URL: "postgres://account:secret@account-db.neon.tech/accounts?sslmode=require",
    NEON_DATABASE_PINGER_3: "postgres://monitor:secret@pinger-three.neon.tech/pings3?sslmode=require",
    NEON_DATABASE_PINGER_1: "postgres://monitor:secret@pinger-one.neon.tech/pings1?sslmode=require",
    NEON_DATABASE_PINGER_2: "postgres://monitor:secret@pinger-two.neon.tech/pings2?sslmode=require",
    POSTGRES_URL_NON_POOLING: "postgres://monitor:secret@ep-extra.neon.tech/pings-extra?sslmode=require",
    POSTGRES_URL: "postgres://monitor:secret@ep-extra-pooler.neon.tech/pings-extra?sslmode=require",
    NEON_DATABASE_URL: "postgres://account:secret@account-db.neon.tech/accounts?sslmode=require",
    DATABASE_URL: "postgres://account:secret@account-db.neon.tech/accounts?sslmode=require",
  };
  const shards = discoverPingerShards(env);
  assert.deepEqual(shards.map(item => item.key), [
    "NEON_DATABASE_PINGER_1", "NEON_DATABASE_PINGER_2", "NEON_DATABASE_PINGER_3", "POSTGRES_URL_NON_POOLING",
  ]);
  assert.deepEqual(shards.map(item => item.index), [1, 2, 3, 4]);
  assert.equal(new Set(shards.map(item => item.connectionString)).size, shards.length);
  assert.deepEqual(orderPingerShards(shards, "NEON_DATABASE_PINGER_2").map(item => item.key), [
    "NEON_DATABASE_PINGER_2", "NEON_DATABASE_PINGER_3", "POSTGRES_URL_NON_POOLING", "NEON_DATABASE_PINGER_1",
  ]);
});

test("full and thresholded shards fail over to the next available shard without deleting data", async () => {
  const shards = [
    { key: "first", index: 1 },
    { key: "second", index: 2 },
    { key: "third", index: 3 },
  ];
  const attempted = [];
  const logger = { warn() { throw new Error("Unexpected log for an expected quota error."); } };
  const result = await tryCreateAcrossShards({
    shards,
    preferredKey: "first",
    logger,
    isOverThreshold: async shard => shard.key === "first",
    write: async shard => {
      attempted.push(shard.key);
      if (shard.key === "second") throw Object.assign(new Error("quota reached"), { code: "53100" });
      return { savedOn: shard.key };
    },
  });
  assert.deepEqual(attempted, ["second", "third"]);
  assert.deepEqual(result, { savedOn: "third" });
  assert.equal(isShardCapacityError({ code: "53100" }), true);
  assert.equal(isShardCapacityError({ message: "database storage limit exceeded" }), true);

  const shard = { key: "NEON_DATABASE_PINGER_1", index: 1, explicit: true };
  const config = usageConfigForShard({
    NEON_DATABASE_PINGER_MAX_STORAGE_BYTES: "20000000",
    NEON_DATABASE_PINGER_MAX_STORAGE_BYTES_1: "10000000",
    NEON_DATABASE_PINGER_USAGE_THRESHOLD_PERCENT: "90",
  }, shard);
  assert.equal(config.thresholdBytes, 9_000_000);
  assert.equal(isShardOverUsage(9_000_000, config), true);
  assert.equal(isShardOverUsage(8_999_999, config), false);
  await assert.rejects(() => tryCreateAcrossShards({ shards: [shards[0]], isOverThreshold: async () => true, write: async () => null }), error => error.code === "AUTOPINGER_STORAGE_FULL");

  const schema = read("../workers/suga/schema.sql").replace(/^--.*$/gm, "");
  assert.doesNotMatch(schema, /ON DELETE|CASCADE|FOREIGN KEY|REFERENCES|DROP TABLE/i);
});

test("storage writes rotate from a full shard and keep only the pointer on the account database", async () => {
  const queries = [];
  const insertHosts = [];
  let savedPointer = "";
  const poolFactory = options => {
    const hostname = new URL(options.connectionString).hostname;
    return {
      on() {},
      async query(sqlValue, params = []) {
        const sql = String(sqlValue).replace(/\\s+/g, " ").trim();
        queries.push({ hostname, sql, params: [...params] });
        const lower = sql.toLowerCase();
        if (lower.startsWith("create table") || lower.startsWith("create index") || lower.startsWith("alter table")) return { rows: [] };
        if (lower.startsWith("select count(*)::integer as monitor_count")) return { rows: [{ monitor_count: 0 }] };
        if (lower.startsWith("select pg_database_size")) return { rows: [{ database_size_bytes: "1000" }] };
        if (lower.startsWith("select shard_key from public.nish_auto_pinger_account_shards")) {
          return { rows: [{ shard_key: "NEON_DATABASE_PINGER_1" }] };
        }
        if (lower.startsWith("insert into public.nish_auto_pinger_account_shards")) {
          savedPointer = params[1];
          return { rows: [] };
        }
        if (lower.startsWith("insert into public.nish_auto_pinger_monitors")) {
          insertHosts.push(hostname);
          if (hostname === "pinger-one.neon.tech") throw Object.assign(new Error("shard quota reached"), { code: "53100" });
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
        throw new Error(`Unexpected query in fake database: ${sql}`);
      },
    };
  };
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  const env = {
    AIVEN_DATABASE_URL: "postgres://account:secret@account-db.neon.tech/accounts?sslmode=require",
    NEON_DATABASE_PINGER_1: "postgres://monitor:secret@pinger-one.neon.tech/pings1?sslmode=require",
    NEON_DATABASE_PINGER_2: "postgres://monitor:secret@pinger-two.neon.tech/pings2?sslmode=require",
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
  assert.deepEqual(insertHosts, ["pinger-one.neon.tech", "pinger-two.neon.tech"]);
  assert.equal(savedPointer, "NEON_DATABASE_PINGER_2");
  const pointerQueries = queries.filter(call => call.hostname === "account-db.neon.tech");
  assert.ok(pointerQueries.some(call => call.sql.includes("nish_auto_pinger_account_shards")));
  assert.ok(pointerQueries.every(call => !call.params.includes("https://status.example/health")));
  const monitorInsert = queries.find(call => call.sql.toLowerCase().startsWith("insert into public.nish_auto_pinger_monitors"));
  assert.deepEqual(monitorInsert.params, [OWNER, "https://status.example/health", "GET", 60, "us"]);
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
  assert.match(text, /temporarily unavailable/i);
  assert.doesNotMatch(text, /postgres|neon|secret|password|production|stack|internal details/i);
  assert.doesNotMatch(JSON.stringify(logs), /postgres:\/\/|secret|password|production|internal details/i);
});
