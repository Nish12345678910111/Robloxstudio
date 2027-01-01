import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  derivePresenceHashes,
  emptyPresenceSnapshot,
  handlePresenceRequest,
  isAllowedPresenceOrigin,
  presenceOptionsResponse,
  readPresenceSnapshot,
  recordPresenceWithClient,
  PRESENCE_AGGREGATE_CACHE_TTL_SECONDS,
  PRESENCE_VISIT_KEY_TTL_HOURS,
  MAX_PRESENCE_VISITS_PER_DAY,
  MAX_PRESENCE_VISITS_PER_IP_PER_DAY,
  MAX_PRESENCE_PRODUCTION_VISITS_PER_DAY,
  MAX_PRESENCE_PRODUCTION_VISITS_PER_IP_PER_DAY,
  PRESENCE_SERVICES,
} from "../functions/_lib/presence.js";
import { signClientIpHeaders } from "../functions/_lib/http.js";
import { onRequest as presenceOnRequest, onRequestOptions } from "../functions/api/presence.js";
import { onRequestPost as userPresenceOnRequestPost } from "../functions/api/users/presence.js";
import { fetchSharedPresenceSnapshot, presenceRouteForPath, presenceServiceForPath, PRESENCE_HEARTBEAT_MS, snapshotFromPresenceHeartbeat } from "../cloudflare-pages/src/shared/useLivePresence.js";
import { PRODUCTION_ROUTE_PATHS, PRODUCTION_SUITES } from "../cloudflare-pages/src/shared/productionsRegistry.ts";
import { PRODUCTION_PRESENCE_SLUGS, getProductionPresenceIdentity } from "../cloudflare-pages/src/shared/production-presence-registry.js";
import { LIVE_TELEMETRY_DASHBOARD_PATH } from "../cloudflare-pages/src/shared/liveTelemetryRoutes.js";
import { TRACKED_ACCOUNT_PRODUCTIONS } from "../cloudflare-pages/src/shared/trackedAccountProductions.js";
import { SPA_NAVIGATION_EVENT, pushSpaRoute } from "../cloudflare-pages/src/shared/spa-navigation.js";

const ORIGIN = "https://nishproductions.pages.dev";
const STRONG_TEST_SALT = "presence-test-secret-that-is-long-enough-123456";
const TEST_CONNECTION_KEY = "presence-proxy-connection-key-".padEnd(64, "p");
const TEST_IP = "203.0.113.29";
const TEST_AGENT = "Presence unit test browser";
const TEST_NONCE = "01ab23cd45ef678901ab23cd";
const BASE_SERVICES = { devtools: 0, aichat: 0, chat: 0, cloudphone: 0, productions: 0, nish1: 0 };
const BASE_SERVICE_VISITS = Object.fromEntries(PRESENCE_SERVICES.map(service => [service, 0]));
const BASE_PRODUCTION_COUNTS = Object.fromEntries(PRODUCTION_PRESENCE_SLUGS.map(slug => [slug, 0]));
const BASE_PRODUCTION_VISITS = Object.fromEntries(PRODUCTION_PRESENCE_SLUGS.map(slug => [slug, 0]));
const VISIT_KEY_TTL_MS = PRESENCE_VISIT_KEY_TTL_HOURS * 60 * 60_000;

function makePresenceRequest({
  body = { service: "cloudphone", nonce: TEST_NONCE },
  origin = ORIGIN,
  ip = TEST_IP,
  userAgent = TEST_AGENT,
  method = "POST",
  contentType = "application/json",
} = {}) {
  const headers = new Headers();
  if (origin !== null) headers.set("origin", origin);
  if (ip !== null) headers.set("cf-connecting-ip", ip);
  if (userAgent !== null) headers.set("user-agent", userAgent);
  if (contentType !== null) headers.set("content-type", contentType);
  return new Request(`${ORIGIN}/api/presence`, {
    method,
    headers,
    ...(body === undefined || method === "GET" || method === "OPTIONS" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

function fingerprint(number) {
  return number.toString(16).padStart(64, "0");
}

class MemoryPresenceClient {
  constructor() {
    this.now = 0;
    this.sessions = new Map();
    this.visitKeys = new Map();
    this.serviceVisitKeys = new Map();
    this.serviceVisitTotals = new Map();
    this.productionVisitKeys = new Map();
    this.productionVisitTotals = new Map();
    this.visitCountOverrides = {
      site: { perIp: null, global: null },
      service: { perIp: null, global: null },
      production: { perIp: null, global: null },
    };
    this.totalVisits = 0;
    this.aggregateCache = null;
    this.aggregateRefreshCount = 0;
    this.queryLog = [];
    this.transaction = null;
  }

  advance(milliseconds) { this.now += milliseconds; }

  async query(sql, params = []) {
    const normalized = String(sql).replace(/\s+/g, " ").trim().toLowerCase();
    this.queryLog.push({ sql: normalized, params: structuredClone(params) });

    if (normalized === "begin") {
      this.transaction = {
        sessions: new Map([...this.sessions].map(([key, value]) => [key, { ...value }])),
        visitKeys: new Map([...this.visitKeys].map(([key, value]) => [key, { ...value }])),
        serviceVisitKeys: new Map([...this.serviceVisitKeys].map(([key, value]) => [key, { ...value }])),
        serviceVisitTotals: new Map(this.serviceVisitTotals),
        productionVisitKeys: new Map([...this.productionVisitKeys].map(([key, value]) => [key, { ...value }])),
        productionVisitTotals: new Map(this.productionVisitTotals),
        totalVisits: this.totalVisits,
        aggregateCache: this.aggregateCache ? structuredClone(this.aggregateCache) : null,
        aggregateRefreshCount: this.aggregateRefreshCount,
      };
      return { rows: [] };
    }
    if (normalized === "commit") { this.transaction = null; return { rows: [] }; }
    if (normalized === "rollback") {
      if (this.transaction) {
        this.sessions = this.transaction.sessions;
        this.visitKeys = this.transaction.visitKeys;
        this.serviceVisitKeys = this.transaction.serviceVisitKeys;
        this.serviceVisitTotals = this.transaction.serviceVisitTotals;
        this.productionVisitKeys = this.transaction.productionVisitKeys;
        this.productionVisitTotals = this.transaction.productionVisitTotals;
        this.totalVisits = this.transaction.totalVisits;
        this.aggregateCache = this.transaction.aggregateCache;
        this.aggregateRefreshCount = this.transaction.aggregateRefreshCount;
        this.transaction = null;
      }
      return { rows: [] };
    }
    if (/^(create|alter)\b/.test(normalized)) return { rows: [] };
    if (normalized.includes("pg_try_advisory_xact_lock")) return { rows: [{ acquired: true }] };
    if (normalized.includes("pg_advisory_xact_lock")) return { rows: [] };
    if (normalized.startsWith("select snapshot, observed_at")) {
      if (!this.aggregateCache) return { rows: [] };
      const ageSeconds = Math.max(0, Math.floor((this.now - this.aggregateCache.observedAt) / 1000));
      return { rows: [{ snapshot: structuredClone(this.aggregateCache.snapshot), observed_at: new Date(this.aggregateCache.observedAt), age_seconds: ageSeconds }] };
    }
    if (normalized.startsWith("insert into presence_aggregate_cache")) {
      const [, encodedSnapshot] = params;
      this.aggregateCache = { snapshot: JSON.parse(encodedSnapshot), observedAt: this.now };
      this.aggregateRefreshCount += 1;
      return { rows: [{ observed_at: new Date(this.now) }] };
    }

    if (normalized.startsWith("delete from live_sessions")) {
      const cutoff = this.now - 45_000;
      for (const [key, session] of this.sessions) if (session.lastSeen <= cutoff) this.sessions.delete(key);
      return { rows: [] };
    }
    if (normalized.startsWith("update live_sessions set is_active = false")) {
      const [sessionHash, ipHash] = params;
      const session = this.sessions.get(sessionHash);
      if (session?.ipHash === ipHash) session.isActive = false;
      return { rows: [] };
    }
    if (normalized.startsWith("update live_sessions set is_active = true, service = $3")) {
      const [sessionHash, ipHash, service, productionSlug] = params;
      const session = this.sessions.get(sessionHash);
      if (session?.ipHash === ipHash) { session.isActive = true; session.service = service; session.productionSlug = productionSlug; }
      return { rows: [] };
    }
    if (normalized.startsWith("update live_sessions set service = $3, last_seen = now(), is_active = true")) {
      const [sessionHash, ipHash, service, productionSlug] = params;
      const session = this.sessions.get(sessionHash);
      if (session?.ipHash === ipHash) { session.service = service; session.productionSlug = productionSlug; session.lastSeen = this.now; session.isActive = true; }
      return { rows: [] };
    }
    if (normalized.startsWith("select is_active,")) {
      const [sessionHash, ipHash] = params;
      const session = this.sessions.get(sessionHash);
      if (!session || session.ipHash !== ipHash) return { rows: [] };
      const ageSeconds = (this.now - session.lastSeen) / 1000;
      return { rows: [{ is_active: session.isActive, production_slug: session.productionSlug, retry_after: Math.max(0, Math.ceil(15 - ageSeconds)) }] };
    }
    if (normalized.startsWith("select count(*)::integer as active_count")) {
      const [ipHash] = params;
      const activeCount = [...this.sessions.values()].filter(session =>
        session.ipHash === ipHash && session.isActive && session.lastSeen > this.now - 45_000,
      ).length;
      return { rows: [{ active_count: activeCount }] };
    }
    if (normalized.startsWith("insert into live_sessions")) {
      const [sessionHash, ipHash, service, productionSlug] = params;
      if (this.sessions.has(sessionHash)) return { rows: [] };
      this.sessions.set(sessionHash, { ipHash, service, productionSlug, lastSeen: this.now, isActive: true });
      return { rows: [{ session_hash: sessionHash }] };
    }
    if (normalized.startsWith("delete from presence_visit_keys")) {
      if (normalized.includes("ctid in")) {
        let removed = 0;
        for (const [key, value] of this.visitKeys) {
          if (value.firstSeen <= this.now - VISIT_KEY_TTL_MS && removed < 500) { this.visitKeys.delete(key); removed++; }
        }
      } else {
        const [sessionHash] = params;
        const value = this.visitKeys.get(sessionHash);
        if (value?.firstSeen <= this.now - VISIT_KEY_TTL_MS) this.visitKeys.delete(sessionHash);
      }
      return { rows: [] };
    }
    if (normalized.startsWith("delete from presence_service_visit_keys")) {
      if (normalized.includes("ctid in")) {
        let removed = 0;
        for (const [key, value] of this.serviceVisitKeys) {
          if (value.firstSeen <= this.now - VISIT_KEY_TTL_MS && removed < 500) { this.serviceVisitKeys.delete(key); removed++; }
        }
      } else {
        const [sessionHash, service] = params;
        const value = this.serviceVisitKeys.get(`${sessionHash}:${service}`);
        if (value?.firstSeen <= this.now - VISIT_KEY_TTL_MS) this.serviceVisitKeys.delete(`${sessionHash}:${service}`);
      }
      return { rows: [] };
    }
    if (normalized.startsWith("delete from presence_production_visit_keys")) {
      if (normalized.includes("ctid in")) {
        let removed = 0;
        for (const [key, value] of this.productionVisitKeys) {
          if (value.firstSeen <= this.now - VISIT_KEY_TTL_MS && removed < 500) { this.productionVisitKeys.delete(key); removed++; }
        }
      } else {
        const [sessionHash, productionSlug] = params;
        const key = `${sessionHash}:${productionSlug}`;
        const value = this.productionVisitKeys.get(key);
        if (value?.firstSeen <= this.now - VISIT_KEY_TTL_MS) this.productionVisitKeys.delete(key);
      }
      return { rows: [] };
    }
    if (normalized.startsWith("select 1 from presence_visit_keys")) {
      const value = this.visitKeys.get(params[0]);
      return { rows: value?.firstSeen > this.now - VISIT_KEY_TTL_MS ? [{ present: 1 }] : [] };
    }
    if (normalized.startsWith("select 1 from presence_service_visit_keys")) {
      const value = this.serviceVisitKeys.get(`${params[0]}:${params[1]}`);
      return { rows: value?.firstSeen > this.now - VISIT_KEY_TTL_MS ? [{ present: 1 }] : [] };
    }
    if (normalized.startsWith("select 1 from presence_production_visit_keys")) {
      const value = this.productionVisitKeys.get(`${params[0]}:${params[1]}`);
      return { rows: value?.firstSeen > this.now - VISIT_KEY_TTL_MS ? [{ present: 1 }] : [] };
    }
    if (normalized.startsWith("select count(*)::integer as visit_count from presence_visit_keys")) {
      const perIp = normalized.includes("where ip_hash=$1");
      const matching = [...this.visitKeys.values()].filter(value => value.firstSeen > this.now - VISIT_KEY_TTL_MS);
      const count = perIp ? matching.filter(value => value.ipHash === params[0]).length : matching.length;
      const override = perIp ? this.visitCountOverrides.site.perIp : this.visitCountOverrides.site.global;
      return { rows: [{ visit_count: override ?? count }] };
    }
    if (normalized.startsWith("select count(*)::integer as visit_count from presence_service_visit_keys")) {
      const perIp = normalized.includes("where ip_hash=$1");
      const matching = [...this.serviceVisitKeys.values()].filter(value => value.firstSeen > this.now - VISIT_KEY_TTL_MS);
      const count = perIp ? matching.filter(value => value.ipHash === params[0]).length : matching.length;
      const override = perIp ? this.visitCountOverrides.service.perIp : this.visitCountOverrides.service.global;
      return { rows: [{ visit_count: override ?? count }] };
    }
    if (normalized.startsWith("select count(*)::integer as visit_count from presence_production_visit_keys")) {
      const perIp = normalized.includes("where ip_hash=$1");
      const matching = [...this.productionVisitKeys.values()].filter(value => value.firstSeen > this.now - VISIT_KEY_TTL_MS);
      const count = perIp ? matching.filter(value => value.ipHash === params[0]).length : matching.length;
      const override = perIp ? this.visitCountOverrides.production.perIp : this.visitCountOverrides.production.global;
      return { rows: [{ visit_count: override ?? count }] };
    }
    if (normalized.startsWith("insert into presence_visit_keys")) {
      const [sessionHash, ipHash] = params;
      if (this.visitKeys.has(sessionHash)) return { rows: [] };
      this.visitKeys.set(sessionHash, { ipHash, firstSeen: this.now });
      return { rows: [{ session_hash: sessionHash }] };
    }
    if (normalized.startsWith("insert into presence_service_visit_keys")) {
      const [sessionHash, service, ipHash] = params;
      const key = `${sessionHash}:${service}`;
      if (this.serviceVisitKeys.has(key)) return { rows: [] };
      this.serviceVisitKeys.set(key, { ipHash, firstSeen: this.now });
      return { rows: [{ session_hash: sessionHash, service }] };
    }
    if (normalized.startsWith("insert into presence_production_visit_keys")) {
      const [sessionHash, productionSlug, ipHash] = params;
      const key = `${sessionHash}:${productionSlug}`;
      if (this.productionVisitKeys.has(key)) return { rows: [] };
      this.productionVisitKeys.set(key, { ipHash, firstSeen: this.now });
      return { rows: [{ session_hash: sessionHash, production_slug: productionSlug }] };
    }
    if (normalized.startsWith("insert into site_metrics")) {
      this.totalVisits += Number(params[1] ?? 1);
      return { rows: [] };
    }
    if (normalized.startsWith("insert into presence_service_metrics") && normalized.includes("select service, count(*)")) return { rows: [] };
    if (normalized.startsWith("insert into presence_service_metrics")) {
      const [service] = params;
      this.serviceVisitTotals.set(service, (this.serviceVisitTotals.get(service) || 0) + 1);
      return { rows: [] };
    }
    if (normalized.startsWith("insert into presence_production_metrics") && normalized.includes("select production_slug, count(*)")) return { rows: [] };
    if (normalized.startsWith("insert into presence_production_metrics")) {
      const [productionSlug] = params;
      this.productionVisitTotals.set(productionSlug, (this.productionVisitTotals.get(productionSlug) || 0) + 1);
      return { rows: [] };
    }
    if (normalized.startsWith("select total_count from site_metrics")) {
      return { rows: this.totalVisits ? [{ total_count: this.totalVisits }] : [] };
    }
    if (normalized.startsWith("select service, total_visits from presence_service_metrics")) {
      return { rows: [...this.serviceVisitTotals].map(([service, total_visits]) => ({ service, total_visits })) };
    }
    if (normalized.startsWith("select production_slug, total_visits from presence_production_metrics")) {
      return { rows: [...this.productionVisitTotals].map(([production_slug, total_visits]) => ({ production_slug, total_visits })) };
    }
    if (normalized.startsWith("select production_slug, count(*)::bigint as live_now")) {
      const [productions, nish1] = params;
      const grouped = new Map();
      for (const session of this.sessions.values()) {
        if (!session.isActive || session.lastSeen <= this.now - 45_000 || !session.productionSlug) continue;
        if (session.service !== productions && session.service !== nish1) continue;
        grouped.set(session.productionSlug, (grouped.get(session.productionSlug) || 0) + 1);
      }
      return { rows: [...grouped].map(([production_slug, live_now]) => ({ production_slug, live_now })) };
    }
    if (normalized.startsWith("select count(*)::bigint as live_now")) {
      const [devtools, aichat, chat, cloudphone, productions, nish1] = params;
      const live = [...this.sessions.values()].filter(session => session.isActive && session.lastSeen > this.now - 45_000);
      const count = service => live.filter(session => session.service === service).length;
      return { rows: [{ live_now: live.length, devtools: count(devtools), aichat: count(aichat), chat: count(chat), cloudphone: count(cloudphone), productions: count(productions), nish1: count(nish1) }] };
    }

    throw new Error(`Unexpected SQL in presence unit test: ${normalized}`);
  }
}

test("presence maps every production route and keeps the existing 25-second heartbeat cadence", () => {
  assert.equal(presenceServiceForPath("/"), "home");
  assert.equal(presenceServiceForPath("/home/"), "home");
  assert.equal(presenceServiceForPath("/cloudphone/device-1"), "cloudphone");
  assert.equal(presenceServiceForPath("/chat/users/123"), "chat");
  assert.equal(presenceServiceForPath("/user/123/chat"), "chat");
  assert.equal(presenceServiceForPath("/nishaichat/login"), "aichat");
  assert.equal(presenceServiceForPath("/tempaichat/login"), "aichat", "the legacy page remains counted during its redirect");
  assert.equal(presenceServiceForPath("/nishdevtools/base64"), "devtools");
  assert.equal(presenceServiceForPath("/privacy"), null);
  assert.ok(PRESENCE_SERVICES.includes("nish1") && PRESENCE_SERVICES.includes("productions"));
  assert.equal(PRODUCTION_PRESENCE_SLUGS.length, PRODUCTION_SUITES.length + TRACKED_ACCOUNT_PRODUCTIONS.length);
  for (const route of PRODUCTION_ROUTE_PATHS) {
    const expectedService = route.startsWith("/nish1/") ? "nish1" : "productions";
    const routeIdentity = getProductionPresenceIdentity(route);
    assert.equal(presenceServiceForPath(route), expectedService, route);
    assert.equal(routeIdentity?.service, expectedService, route);
    assert.ok(routeIdentity?.productionSlug, route);
  }
  assert.deepEqual(getProductionPresenceIdentity("/nish1/garden-studio/soil-volume-planner?source=sample"), {
    service: "nish1",
    productionSlug: "nish1/garden-studio",
  });
  for (const production of TRACKED_ACCOUNT_PRODUCTIONS) {
    const productionPath = new URL(production.href, ORIGIN).pathname;
    assert.deepEqual(getProductionPresenceIdentity(productionPath), { service: "nish1", productionSlug: production.slug });
    assert.equal(presenceServiceForPath(productionPath), "nish1");
  }
  assert.equal(presenceServiceForPath("/nishshed/live_telementary"), "home");
  assert.equal(presenceRouteForPath(LIVE_TELEMETRY_DASHBOARD_PATH)?.service, "home");
  assert.equal(presenceServiceForPath("/nish1/not-a-registered-suite/tool"), null);
  assert.equal(PRESENCE_HEARTBEAT_MS, 25_000);
});

test("the home telemetry fallback reads only a validated same-origin aggregate snapshot", async () => {
  const observedAt = "2026-12-12T12:00:00.000Z";
  let received;
  const snapshot = await fetchSharedPresenceSnapshot(async (url, options) => {
    received = { url, options };
    return new Response(JSON.stringify({ totalVisits: 43, liveNow: 2, observedAt }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });

  assert.equal(received.url, "/api/public-presence-snapshot");
  assert.deepEqual(received.options, {
    method: "GET",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  });
  assert.equal(snapshot.totalVisits, 43);
  assert.equal(snapshot.liveNow, 2);
  assert.equal(snapshot.observedAt, observedAt);
  assert.equal(snapshot.available, true);

  const hookSource = readFileSync(new URL("../cloudflare-pages/src/shared/useLivePresence.js", import.meta.url), "utf8");
  assert.match(hookSource, /await snapshotFromPresenceHeartbeat\(response, route\.service\)/);
});

test("the home dashboard recovers failed heartbeats from the read-only snapshot, while other routes stay unavailable", async () => {
  const observedAt = "2026-12-12T12:00:00.000Z";
  const validSnapshot = { totalVisits: 43, liveNow: 2, observedAt };
  const requests = [];
  const homeSnapshot = await snapshotFromPresenceHeartbeat(
    new Response(JSON.stringify({ error: "heartbeat unavailable" }), { status: 503 }),
    "home",
    async (url, options) => {
      requests.push({ url, options });
      return new Response(JSON.stringify(validSnapshot), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  );
  assert.equal(homeSnapshot.status, "available");
  assert.equal(homeSnapshot.totalVisits, 43);
  assert.equal(homeSnapshot.liveNow, 2);
  assert.equal(homeSnapshot.observedAt, observedAt);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/public-presence-snapshot");

  const otherRoute = await snapshotFromPresenceHeartbeat(
    new Response(JSON.stringify({ error: "heartbeat unavailable" }), { status: 503 }),
    "chat",
    async () => { throw new Error("non-home telemetry must not read the shared fallback"); },
  );
  assert.equal(otherRoute.status, "unavailable");
  assert.equal(otherRoute.totalVisits, null);
});

test("unavailable or incomplete shared presence snapshots are never marked available", async () => {
  await assert.rejects(() => fetchSharedPresenceSnapshot(async () => new Response(
    JSON.stringify({ error: "Live telemetry is unavailable." }),
    { status: 503, headers: { "content-type": "application/json" } },
  )), /snapshot is unavailable/i);
  await assert.rejects(() => fetchSharedPresenceSnapshot(async () => new Response(
    JSON.stringify({ totalVisits: null, liveNow: 0 }),
    { status: 200, headers: { "content-type": "application/json" } },
  )), /snapshot is unavailable/i);
});

test("SPA navigation refreshes presence service after pushState route changes", () => {
  const originalWindow = globalThis.window;
  const listeners = new Map();
  globalThis.window = {
    location: { pathname: "/cloudphone" },
    history: { pushState(_state, _title, url) { this.pathname = String(url); globalThis.window.location.pathname = String(url); } },
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type) { listeners.delete(type); },
    dispatchEvent(event) { listeners.get(event.type)?.(event); },
  };
  try {
    let route = presenceRouteForPath(window.location.pathname);
    const updateRoute = () => { route = presenceRouteForPath(window.location.pathname); };
    window.addEventListener(SPA_NAVIGATION_EVENT, updateRoute);
    const hookSource = readFileSync(new URL("../cloudflare-pages/src/shared/useLivePresence.js", import.meta.url), "utf8");
    const chatSource = readFileSync(new URL("../cloudflare-pages/src/shared/UsersChat.jsx", import.meta.url), "utf8");
    const dashboardSource = readFileSync(new URL("../cloudflare-pages/src/shared/Dashboard.jsx", import.meta.url), "utf8");

    assert.equal(route.service, "cloudphone");
    pushSpaRoute({ chat: true }, "/user/42/chat");
    assert.equal(route.service, "chat");
    pushSpaRoute({}, "/cloudphone");
    assert.equal(route.service, "cloudphone");
    assert.match(hookSource, /addEventListener\(SPA_NAVIGATION_EVENT, onPopState\)/);
    assert.match(chatSource, /pushSpaRoute\(\{ chat: true \}, profilePath\(id\)\)/);
    assert.match(dashboardSource, /pushSpaRoute\(\{\}, "\/cloudphone"\)/);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test("browser-only production heartbeats carry only a registered suite slug and return aggregate counts", async () => {
  const client = new MemoryPresenceClient();
  const response = await handlePresenceRequest({
    request: makePresenceRequest({ body: { service: "nish1", productionSlug: "nish1/garden-studio", nonce: TEST_NONCE } }),
    env: { DATABASE_URL: "postgres://presence-test.example/production-route", SESSION_SECRET: STRONG_TEST_SALT },
  }, { withClient: async (_env, operation) => operation(client) });
  const snapshot = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(snapshot.productionCounts, { ...BASE_PRODUCTION_COUNTS, "nish1/garden-studio": 1 });
  assert.deepEqual(snapshot.productionVisits, { ...BASE_PRODUCTION_VISITS, "nish1/garden-studio": 1 });
  assert.equal(snapshot.services.nish1, 1);
  assert.doesNotMatch(JSON.stringify(snapshot), /sessionHash|ipHash|productionPath|203\.0\.113\.29/);
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("production_slug")));
});

test("File Share activity is accepted and counted under its own aggregate production slug", async () => {
  const identity = getProductionPresenceIdentity("/nish1/file-share/");
  assert.deepEqual(identity, { service: "nish1", productionSlug: "nish1/file-share" });
  const client = new MemoryPresenceClient();
  const response = await handlePresenceRequest({
    request: makePresenceRequest({ body: { ...identity, nonce: TEST_NONCE } }),
    env: { DATABASE_URL: "postgres://presence-test.example/file-share-route", SESSION_SECRET: STRONG_TEST_SALT },
  }, { withClient: async (_env, operation) => operation(client) });
  const snapshot = await response.json();
  assert.equal(response.status, 200);
  assert.equal(snapshot.productionCounts["nish1/file-share"], 1);
  assert.equal(snapshot.productionVisits["nish1/file-share"], 1);
  assert.equal(snapshot.services.nish1, 1);
});

test("presence CORS allows only the exact production origin and local development hosts", () => {
  assert.equal(isAllowedPresenceOrigin(ORIGIN), true);
  assert.equal(isAllowedPresenceOrigin("http://localhost:5173"), true);
  assert.equal(isAllowedPresenceOrigin("http://127.0.0.1:8788"), true);
  assert.equal(isAllowedPresenceOrigin("http://[::1]:5173"), true);
  assert.equal(isAllowedPresenceOrigin("https://preview.nishproductions.pages.dev"), false);
  assert.equal(isAllowedPresenceOrigin("https://pages.dev"), false);
  assert.equal(isAllowedPresenceOrigin("https://attacker.example"), false);
  assert.equal(isAllowedPresenceOrigin("https://unlisted.example"), false);
  assert.equal(isAllowedPresenceOrigin(`${ORIGIN}/`), false);
  assert.equal(isAllowedPresenceOrigin("null"), false);
});

test("presence preflight grants only the exact configured origin", async () => {
  const allowed = presenceOptionsResponse(new Request(`${ORIGIN}/api/presence`, {
    method: "OPTIONS",
    headers: { origin: ORIGIN },
  }));
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(allowed.headers.get("access-control-allow-methods"), "POST, OPTIONS");
  assert.equal(allowed.headers.get("access-control-allow-credentials"), null);

  const blocked = presenceOptionsResponse(new Request(`${ORIGIN}/api/presence`, {
    method: "OPTIONS",
    headers: { origin: "https://attacker.example" },
  }));
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get("access-control-allow-origin"), null);

  const trustedOrigin = "https://trusted-runtime.example";
  const trustedRequest = new Request(`${trustedOrigin}/api/presence`, {
    method: "OPTIONS",
    headers: { origin: trustedOrigin },
  });
  const trustedPreflight = presenceOptionsResponse(trustedRequest, { trustedVercelProxy: true });
  assert.equal(trustedPreflight.status, 204);
  assert.equal(trustedPreflight.headers.get("access-control-allow-origin"), trustedOrigin);
});

test("Cloudflare Pages presence route exposes OPTIONS and returns a safe 405 for GET", async () => {
  const preflight = await onRequestOptions({ request: new Request(`${ORIGIN}/api/presence`, {
    method: "OPTIONS",
    headers: { origin: ORIGIN },
  }) });
  assert.equal(preflight.status, 204);

  const get = await presenceOnRequest({ request: new Request(`${ORIGIN}/api/presence`, {
    method: "GET",
    headers: { origin: ORIGIN },
  }), env: {} });
  assert.equal(get.status, 405);
  assert.deepEqual(await get.json(), { error: "Method not allowed." });

  const userPing = await userPresenceOnRequestPost({
    request: new Request(`${ORIGIN}/api/users/presence`, {
      method: "POST",
      headers: { origin: ORIGIN },
    }),
    env: {},
  });
  assert.equal(userPing.status, 401);
  assert.deepEqual(await userPing.json(), { error: "unauthorized" });
});

test("presence fingerprints are keyed, server-derived, and validate the short nonce", () => {
  const first = derivePresenceHashes({ ip: TEST_IP, userAgent: TEST_AGENT, nonce: TEST_NONCE, secret: STRONG_TEST_SALT });
  const second = derivePresenceHashes({ ip: TEST_IP, userAgent: TEST_AGENT, nonce: TEST_NONCE, secret: `${STRONG_TEST_SALT}x` });
  const differentTab = derivePresenceHashes({ ip: TEST_IP, userAgent: TEST_AGENT, nonce: `${TEST_NONCE}x`, secret: STRONG_TEST_SALT });
  assert.match(first.ipHash, /^[a-f0-9]{64}$/);
  assert.match(first.sessionHash, /^[a-f0-9]{64}$/);
  assert.notEqual(first.ipHash, second.ipHash);
  assert.notEqual(first.sessionHash, second.sessionHash);
  assert.notEqual(first.sessionHash, differentTab.sessionHash);
  assert.equal(JSON.stringify(first).includes(TEST_IP), false);
  assert.throws(() => derivePresenceHashes({ ip: TEST_IP, userAgent: TEST_AGENT, nonce: "short", secret: STRONG_TEST_SALT }));
  assert.throws(() => derivePresenceHashes({ ip: TEST_IP, userAgent: TEST_AGENT, nonce: 12345678901234567890, secret: STRONG_TEST_SALT }));
  assert.throws(() => derivePresenceHashes({ ip: TEST_IP, userAgent: TEST_AGENT, nonce: TEST_NONCE, secret: "weak" }));
});

test("unset or unreachable presence storage returns an accurate outage signal and sanitized server diagnostics", async () => {
  let connectCalls = 0;
  const logs = [];
  const logger = { warn: (...args) => logs.push(args) };
  const noDatabase = await handlePresenceRequest({
    request: makePresenceRequest(),
    env: { SESSION_SECRET: STRONG_TEST_SALT, AIVEN_DATABASE_URL: "postgres://legacy-test.invalid/presence" },
  }, { logger, withClient: async () => { connectCalls += 1; throw new Error("should not connect"); } });
  assert.equal(noDatabase.status, 503);
  assert.deepEqual(await noDatabase.json(), { error: "Live telemetry is temporarily unavailable." });
  assert.equal(connectCalls, 0);

  const unavailable = await handlePresenceRequest({
    request: makePresenceRequest(),
    env: { DATABASE_URL: "postgres://test.invalid/presence", SESSION_SECRET: STRONG_TEST_SALT },
  }, { logger, withClient: async () => { connectCalls += 1; throw Object.assign(new Error("connection password=must-not-leak"), { code: "ENOTFOUND" }); } });
  assert.equal(unavailable.status, 503);
  const unavailableText = await unavailable.text();
  assert.deepEqual(JSON.parse(unavailableText), { error: "Live telemetry is temporarily unavailable." });
  assert.doesNotMatch(`${unavailableText}${JSON.stringify(logs)}`, /must-not-leak|postgres:|legacy-test|test\.invalid|password=/);
  assert.equal(connectCalls, 1);
  const diagnosticEvents = logs.map(([line]) => JSON.parse(String(line).replace(/^\[nish telemetry\] /, "")));
  assert.deepEqual(diagnosticEvents, [
    { event: "heartbeat-not-configured", name: "Error", code: "PRESENCE_DATABASE_NOT_CONFIGURED" },
    { event: "heartbeat-write-failed", name: "Error", code: "ENOTFOUND" },
  ]);
});

test("presence rejects invalid services, oversized payloads, and missing Cloudflare IPs before database access", async () => {
  let connectCalls = 0;
  const dependencies = { withClient: async () => { connectCalls += 1; throw new Error("not expected"); } };
  const env = { DATABASE_URL: "postgres://test.invalid/presence", SESSION_SECRET: STRONG_TEST_SALT };

  const badService = await handlePresenceRequest({
    request: makePresenceRequest({ body: { service: "admin", nonce: TEST_NONCE } }), env,
  }, dependencies);
  assert.equal(badService.status, 400);

  const badExtraField = await handlePresenceRequest({
    request: makePresenceRequest({ body: { service: "chat", nonce: TEST_NONCE, ip: TEST_IP } }), env,
  }, dependencies);
  assert.equal(badExtraField.status, 400);

  for (const body of [
    { service: "nish1", nonce: TEST_NONCE },
    { service: "nish1", productionSlug: "bloxforge", nonce: TEST_NONCE },
    { service: "productions", productionSlug: "nish1/garden-studio", nonce: TEST_NONCE },
    { service: "chat", productionSlug: "nish1/garden-studio", nonce: TEST_NONCE },
  ]) {
    const invalidProduction = await handlePresenceRequest({ request: makePresenceRequest({ body }), env }, dependencies);
    assert.equal(invalidProduction.status, 400);
  }

  const missingIp = await handlePresenceRequest({
    request: makePresenceRequest({ ip: null }), env,
  }, dependencies);
  assert.equal(missingIp.status, 400);

  const tooLarge = await handlePresenceRequest({
    request: makePresenceRequest({ body: "x".repeat(2050) }), env,
  }, dependencies);
  assert.equal(tooLarge.status, 413);
  assert.equal(connectCalls, 0);
});

test("trusted Vercel presence uses the Pages-owned client IP header after Cloudflare proxying", async () => {
  const client = new MemoryPresenceClient();
  let helperEnvironment;
  const origin = "https://nishcloudphone.vercel.app";
  const response = await handlePresenceRequest({
    request: new Request(`${origin}/api/presence`, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "user-agent": TEST_AGENT,
        ...signClientIpHeaders(TEST_IP, TEST_CONNECTION_KEY),
      },
      body: JSON.stringify({ service: "aichat", nonce: TEST_NONCE }),
    }),
    env: {
      AIVEN_DATABASE_URL: "postgres://presence-test.example/trusted-vercel-presence",
      SESSION_SECRET: STRONG_TEST_SALT,
      DATABASE_CONNECTION_KEY: TEST_CONNECTION_KEY,
    },
    trustedVercelProxy: true,
  }, {
    withClient: async (databaseEnv, operation) => {
      helperEnvironment = databaseEnv;
      return operation(client);
    },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    totalVisits: 1,
    liveNow: 1,
    services: { ...BASE_SERVICES, aichat: 1 },
    serviceVisits: { ...BASE_SERVICE_VISITS, aichat: 1 },
    productionCounts: BASE_PRODUCTION_COUNTS,
    productionVisits: BASE_PRODUCTION_VISITS,
  });
  assert.equal(helperEnvironment.AIVEN_DATABASE_URL, "postgres://presence-test.example/trusted-vercel-presence");
  assert.ok(client.queryLog.some(({ sql, params }) => sql.includes("pg_advisory_xact_lock") && /^[a-f0-9]{64}$/.test(params[0])));
});

test("direct Pages presence never trusts a caller-supplied Vercel client-IP header", async () => {
  let connectCalls = 0;
  const response = await handlePresenceRequest({
    request: new Request(`${ORIGIN}/api/presence`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "user-agent": TEST_AGENT,
        "x-ncp-client-ip": TEST_IP,
      },
      body: JSON.stringify({ service: "home", nonce: TEST_NONCE }),
    }),
    env: { DATABASE_URL: "postgres://presence-test.example/untrusted", SESSION_SECRET: STRONG_TEST_SALT },
  }, { withClient: async () => { connectCalls += 1; throw new Error("not expected"); } });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Client IP unavailable." });
  assert.equal(connectCalls, 0);
});

test("read-only presence snapshot uses the trusted database without creating a visitor heartbeat", async () => {
  const client = new MemoryPresenceClient();
  const now = Date.UTC(2026, 11, 12, 12, 0, 0);
  client.now = now;
  client.totalVisits = 1234;
  client.sessions.set(fingerprint(10), {
    ipHash: fingerprint(11),
    service: "aichat",
    lastSeen: now - 10_000,
    isActive: true,
  });
  let helperEnvironment;
  const snapshot = await readPresenceSnapshot({
    env: {
      AIVEN_DATABASE_URL: "postgres://presence-test.example/read-only-snapshot",
      DATABASE_URL: "postgres://presence-test.example/ignored-direct-db",
    },
    trustedVercelProxy: true,
  }, {
    now: () => now,
    withClient: async (databaseEnv, operation) => {
      helperEnvironment = databaseEnv;
      return operation(client);
    },
  });
  assert.deepEqual(snapshot, {
    totalVisits: 1234,
    liveNow: 1,
    services: { ...BASE_SERVICES, aichat: 1 },
    serviceVisits: BASE_SERVICE_VISITS,
    productionCounts: BASE_PRODUCTION_COUNTS,
    productionVisits: BASE_PRODUCTION_VISITS,
    observedAt: new Date(now).toISOString(),
    sessionWindowSeconds: 45,
  });
  assert.equal(helperEnvironment.AIVEN_DATABASE_URL, "postgres://presence-test.example/read-only-snapshot");
  assert.equal(client.totalVisits, 1234);
  assert.equal(client.sessions.size, 1);
  assert.ok(!client.queryLog.some(({ sql }) => /^(?:insert|update|delete)\s+(?:into\s+)?(?:live_sessions|site_metrics|presence_visit_keys|presence_service_visit_keys|presence_service_metrics|presence_production_visit_keys)/.test(sql)));

  let connectCalls = 0;
  await assert.rejects(readPresenceSnapshot({ env: { AIVEN_DATABASE_URL: "" }, trustedVercelProxy: true }, {
    withClient: async () => { connectCalls++; throw new Error("must not connect"); },
  }), /temporarily unavailable/i);
  assert.equal(connectCalls, 0);
});

test("read-only snapshots retry transient DNS failures once and stop after bounded connection-capacity retries", async () => {
  const logs = [];
  const delays = [];
  const client = new MemoryPresenceClient();
  client.now = Date.UTC(2026, 11, 12, 12, 0, 0);
  let attempts = 0;
  const snapshot = await readPresenceSnapshot({
    env: { AIVEN_DATABASE_URL: "postgres://private-user:private-password@presence-test.example/retry-dns" },
    trustedVercelProxy: true,
  }, {
    logger: { warn: (...args) => logs.push(args) },
    random: () => 0,
    waitForRetry: async milliseconds => delays.push(milliseconds),
    withClient: async (_env, operation) => {
      attempts++;
      if (attempts === 1) throw Object.assign(new Error("private host and password must not be logged"), { code: "ENOTFOUND" });
      return operation(client);
    },
  });
  assert.equal(attempts, 2);
  assert.deepEqual(delays, [250]);
  assert.equal(Number.isSafeInteger(snapshot.totalVisits), true);
  assert.deepEqual(logs.map(([line]) => JSON.parse(line.replace(/^\[nish telemetry\] /, ""))), [
    { event: "snapshot-read-retry", name: "Error", code: "ENOTFOUND", attempt: 1 },
  ]);
  assert.doesNotMatch(JSON.stringify(logs), /private-user|private-password|presence-test\.example|private host/);

  const exhaustedLogs = [];
  const exhaustedDelays = [];
  let capacityAttempts = 0;
  await assert.rejects(() => readPresenceSnapshot({
    env: { AIVEN_DATABASE_URL: "postgres://private-user:private-password@presence-test.example/retry-capacity" },
    trustedVercelProxy: true,
  }, {
    logger: { warn: (...args) => exhaustedLogs.push(args) },
    random: () => 0,
    waitForRetry: async milliseconds => exhaustedDelays.push(milliseconds),
    withClient: async () => {
      capacityAttempts++;
      throw Object.assign(new Error("remaining connection slots are reserved; secret must not appear"), { code: "53300" });
    },
  }), error => error.code === "53300");
  assert.equal(capacityAttempts, 2, "the capacity path stops after one retry");
  assert.deepEqual(exhaustedDelays, [750]);
  assert.deepEqual(exhaustedLogs.map(([line]) => JSON.parse(line.replace(/^\[nish telemetry\] /, ""))), [
    { event: "snapshot-read-retry", name: "Error", code: "53300", attempt: 1 },
    { event: "snapshot-read-failed", name: "Error", code: "53300" },
  ]);
  assert.doesNotMatch(JSON.stringify(exhaustedLogs), /private-user|private-password|presence-test\.example|secret must not appear/);
});

test("read-only snapshot waits briefly for a concurrent cold-cache refresh without inventing counts", async () => {
  const client = new MemoryPresenceClient();
  client.now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const cachedSnapshot = {
    totalVisits: 88,
    liveNow: 3,
    services: { ...BASE_SERVICES, chat: 2, aichat: 1 },
    serviceVisits: { ...BASE_SERVICE_VISITS, chat: 2, aichat: 1 },
    productionCounts: BASE_PRODUCTION_COUNTS,
    productionVisits: BASE_PRODUCTION_VISITS,
  };
  const originalQuery = client.query.bind(client);
  client.query = async (sql, params = []) => {
    const normalized = String(sql).replace(/\s+/g, " ").trim().toLowerCase();
    if (normalized.includes("pg_try_advisory_xact_lock")) {
      client.queryLog.push({ sql: normalized, params: structuredClone(params) });
      return { rows: [{ acquired: false }] };
    }
    return originalQuery(sql, params);
  };

  let contentionWait = 0;
  const context = {
    env: { AIVEN_DATABASE_URL: "postgres://presence-test.example/concurrent-cache-warmup" },
    trustedVercelProxy: true,
  };
  const snapshot = await readPresenceSnapshot(context, {
    withClient: async (_env, operation) => operation(client),
    waitForCache: async milliseconds => {
      contentionWait = milliseconds;
      client.aggregateCache = { snapshot: structuredClone(cachedSnapshot), observedAt: client.now - 1_000 };
    },
  });

  assert.equal(contentionWait, 100);
  assert.deepEqual(snapshot, {
    ...cachedSnapshot,
    observedAt: new Date(client.now - 1_000).toISOString(),
    sessionWindowSeconds: 45,
  });
  assert.equal(client.aggregateRefreshCount, 0, "a waiter reuses the other transaction's cache rather than rerunning counts");
  assert.equal(client.queryLog.filter(({ sql }) => sql.startsWith("select count(*)::bigint as live_now")).length, 0);

  const stillCold = new MemoryPresenceClient();
  stillCold.now = client.now;
  const originalColdQuery = stillCold.query.bind(stillCold);
  stillCold.query = async (sql, params = []) => {
    const normalized = String(sql).replace(/\s+/g, " ").trim().toLowerCase();
    if (normalized.includes("pg_try_advisory_xact_lock")) {
      stillCold.queryLog.push({ sql: normalized, params: structuredClone(params) });
      return { rows: [{ acquired: false }] };
    }
    return originalColdQuery(sql, params);
  };
  const coldCacheLogs = [];
  const unavailable = await readPresenceSnapshot(context, {
    logger: { warn: (...args) => coldCacheLogs.push(args) },
    withClient: async (_env, operation) => operation(stillCold),
    waitForCache: async () => {},
  });
  assert.equal(unavailable.totalVisits, null, "a cache that remains absent stays explicitly unavailable instead of becoming zero");
  assert.deepEqual(coldCacheLogs.map(([line]) => JSON.parse(line.replace(/^\[nish telemetry\] /, ""))), [
    { event: "snapshot-unavailable", name: "Error", code: "PRESENCE_SNAPSHOT_CACHE_NOT_READY" },
  ]);
  assert.equal(stillCold.aggregateRefreshCount, 0);
});

test("aggregate counts use one shared Aiven/Postgres snapshot cache between refresh windows", async () => {
  const client = new MemoryPresenceClient();
  client.now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const context = {
    env: { AIVEN_DATABASE_URL: "postgres://presence-test.example/aggregate-cache" },
    trustedVercelProxy: true,
  };
  const dependencies = {
    withClient: async (_env, operation) => operation(client),
  };

  const first = await readPresenceSnapshot(context, dependencies);
  assert.equal(client.aggregateRefreshCount, 1);
  assert.equal(client.queryLog.filter(({ sql }) => sql.startsWith("select count(*)::bigint as live_now")).length, 1);
  assert.equal(client.queryLog.filter(({ sql }) => sql.startsWith("select production_slug, count(*)::bigint as live_now")).length, 1);
  assert.ok(client.queryLog.some(({ sql }) => sql.startsWith("insert into presence_aggregate_cache")));

  client.advance((PRESENCE_AGGREGATE_CACHE_TTL_SECONDS - 1) * 1000);
  const cached = await readPresenceSnapshot(context, dependencies);
  assert.deepEqual(cached, first);
  assert.equal(client.aggregateRefreshCount, 1, "fresh snapshots skip the live-session COUNT query");
  assert.equal(client.queryLog.filter(({ sql }) => sql.startsWith("select count(*)::bigint as live_now")).length, 1);
  assert.equal(client.queryLog.filter(({ sql }) => sql.startsWith("select production_slug, count(*)::bigint as live_now")).length, 1);

  client.advance(2_000);
  await readPresenceSnapshot(context, dependencies);
  assert.equal(client.aggregateRefreshCount, 2, "one request refreshes a stale aggregate for all viewers");
  assert.equal(client.queryLog.filter(({ sql }) => sql.startsWith("select count(*)::bigint as live_now")).length, 2);
  assert.equal(client.queryLog.filter(({ sql }) => sql.startsWith("select production_slug, count(*)::bigint as live_now")).length, 2);
});

test("presence returns per-production aggregates without exposing visitor or network identity", async () => {
  const client = new MemoryPresenceClient();
  const result = await recordPresenceWithClient(client, {
    sessionHash: fingerprint(901),
    ipHash: fingerprint(902),
    service: "nish1",
    productionSlug: "nish1/circuit-studio",
  });
  assert.equal(result.status, 200);
  assert.equal(result.snapshot.liveNow, 1);
  assert.equal(result.snapshot.services.nish1, 1);
  assert.equal(result.snapshot.services.productions, 0);
  assert.deepEqual(result.snapshot.productionCounts, { ...BASE_PRODUCTION_COUNTS, "nish1/circuit-studio": 1 });
  assert.deepEqual(result.snapshot.productionVisits, { ...BASE_PRODUCTION_VISITS, "nish1/circuit-studio": 1 });
  assert.equal(result.snapshot.serviceVisits.nish1, 1);
  assert.deepEqual(Object.keys(result.snapshot).sort(), ["liveNow", "productionCounts", "productionVisits", "serviceVisits", "services", "totalVisits"].sort());
  assert.doesNotMatch(JSON.stringify(result.snapshot), new RegExp(`${fingerprint(901)}|${fingerprint(902)}`));
  assert.equal(client.sessions.get(fingerprint(901)).productionSlug, "nish1/circuit-studio");
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("group by production_slug")));
});

test("presence handler only uses DATABASE_URL, persists keyed visit data, and parameterizes identity values", async () => {
  const client = new MemoryPresenceClient();
  let helperEnvironment;
  const response = await handlePresenceRequest({
    request: makePresenceRequest({ body: { service: "chat", nonce: TEST_NONCE } }),
    env: {
      DATABASE_URL: "postgres://presence-test.example/presence-db",
      AIVEN_DATABASE_URL: "postgres://legacy-test.example/should-not-be-used",
      SESSION_SECRET: STRONG_TEST_SALT,
    },
  }, {
    withClient: async (databaseEnv, operation) => {
      helperEnvironment = databaseEnv;
      return operation(client);
    },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    totalVisits: 1,
    liveNow: 1,
    services: { ...BASE_SERVICES, chat: 1 },
    serviceVisits: { ...BASE_SERVICE_VISITS, chat: 1 },
    productionCounts: BASE_PRODUCTION_COUNTS,
    productionVisits: BASE_PRODUCTION_VISITS,
  });
  assert.equal(helperEnvironment.DATABASE_URL, "postgres://presence-test.example/presence-db");
  assert.equal(helperEnvironment.AIVEN_DATABASE_URL, "");
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("create table if not exists site_metrics")));
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("create table if not exists live_sessions")));
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("create table if not exists presence_visit_keys")));
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("create table if not exists presence_service_visit_keys")));
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("create table if not exists presence_service_metrics")));
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("create table if not exists presence_production_visit_keys")));
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("pg_advisory_xact_lock")));
  const statements = JSON.stringify(client.queryLog);
  for (const rawValue of [TEST_IP, TEST_AGENT, TEST_NONCE, STRONG_TEST_SALT, "legacy-test.example"]) {
    assert.equal(statements.includes(rawValue), false, `raw value leaked into database statements: ${rawValue}`);
  }
  assert.ok(client.queryLog.some(({ sql, params }) => sql.includes("insert into live_sessions") && /^[a-f0-9]{64}$/.test(params[0])));
});

test("presence heartbeats enforce the 15-second interval and dedupe visits for the 24-hour key TTL", async () => {
  const client = new MemoryPresenceClient();
  const identity = derivePresenceHashes({ ip: TEST_IP, userAgent: TEST_AGENT, nonce: TEST_NONCE, secret: STRONG_TEST_SALT });
  const session = { ...identity, service: "cloudphone" };

  const first = await recordPresenceWithClient(client, session);
  assert.equal(first.status, 200);
  assert.equal(first.snapshot.totalVisits, 1);
  assert.equal(first.snapshot.liveNow, 1);
  assert.equal(first.snapshot.services.cloudphone, 1);
  assert.equal(first.snapshot.serviceVisits.cloudphone, 1);

  const tooSoon = await recordPresenceWithClient(client, session);
  assert.equal(tooSoon.status, 429);
  assert.equal(tooSoon.retryAfter, 15);
  assert.equal(tooSoon.snapshot.totalVisits, 1);

  client.advance(15_000);
  const nextHeartbeat = await recordPresenceWithClient(client, { ...session, service: "chat" });
  assert.equal(nextHeartbeat.status, 200);
  assert.equal(nextHeartbeat.snapshot.totalVisits, 1);
  assert.equal(nextHeartbeat.snapshot.services.cloudphone, 0);
  assert.equal(nextHeartbeat.snapshot.services.chat, 1);
  assert.equal(nextHeartbeat.snapshot.serviceVisits.cloudphone, 1);
  assert.equal(nextHeartbeat.snapshot.serviceVisits.chat, 1, "a tab has its own visit counter for each service it opens");

  const left = await recordPresenceWithClient(client, { ...session, service: "chat", action: "leave" });
  assert.equal(left.snapshot.liveNow, 1, "the shared aggregate may remain fresh for up to ten seconds after a leave");
  assert.equal(client.sessions.get(identity.sessionHash).isActive, false);
  const reactivated = await recordPresenceWithClient(client, { ...session, service: "chat" });
  assert.equal(reactivated.status, 429);
  assert.equal(reactivated.snapshot.liveNow, 1);
  assert.equal(client.sessions.get(identity.sessionHash).isActive, true);
  assert.equal(reactivated.snapshot.totalVisits, 1);

  client.advance(46_000);
  const afterPrune = await recordPresenceWithClient(client, { ...session, service: "chat" });
  assert.equal(afterPrune.status, 200);
  assert.equal(afterPrune.snapshot.liveNow, 1);
  assert.equal(afterPrune.snapshot.totalVisits, 1);
  assert.equal(client.visitKeys.size, 1);

  client.advance(VISIT_KEY_TTL_MS);
  const afterVisitTtl = await recordPresenceWithClient(client, session);
  assert.equal(afterVisitTtl.status, 200);
  assert.equal(afterVisitTtl.snapshot.totalVisits, 2, "the same tab can count again only after its 24-hour visit key expires");
  assert.equal(afterVisitTtl.snapshot.serviceVisits.cloudphone, 2, "per-service visits follow the same daily dedupe window");
  assert.equal(client.visitKeys.size, 1, "the expired row is replaced rather than accumulated");
});

test("daily site and production visit budgets cap counters while live presence stays available", async () => {
  const ipHash = "c".repeat(64);
  const siteIpLimited = new MemoryPresenceClient();
  siteIpLimited.visitCountOverrides.site.perIp = MAX_PRESENCE_VISITS_PER_IP_PER_DAY;
  const siteIpResult = await recordPresenceWithClient(siteIpLimited, {
    sessionHash: fingerprint(201), ipHash, service: "devtools",
  });
  assert.equal(siteIpResult.status, 200);
  assert.equal(siteIpResult.snapshot.liveNow, 1);
  assert.equal(siteIpResult.snapshot.totalVisits, 0);
  assert.equal(siteIpLimited.visitKeys.size, 0);
  assert.equal(siteIpLimited.sessions.size, 1, "a visit-counter budget does not suppress the live heartbeat");

  const siteGlobalLimited = new MemoryPresenceClient();
  siteGlobalLimited.visitCountOverrides.site.global = MAX_PRESENCE_VISITS_PER_DAY;
  const siteGlobalResult = await recordPresenceWithClient(siteGlobalLimited, {
    sessionHash: fingerprint(202), ipHash, service: "devtools",
  });
  assert.equal(siteGlobalResult.status, 200);
  assert.equal(siteGlobalResult.snapshot.totalVisits, 0);
  assert.equal(siteGlobalLimited.visitKeys.size, 0);
  assert.ok(siteGlobalLimited.queryLog.some(({ sql }) => sql.startsWith("select count(*)::integer as visit_count from presence_visit_keys")));

  const productionSlug = PRODUCTION_PRESENCE_SLUGS.find(slug => !slug.startsWith("nish1/"));
  assert.ok(productionSlug);
  const productionService = "productions";
  const productionIpLimited = new MemoryPresenceClient();
  productionIpLimited.visitCountOverrides.production.perIp = MAX_PRESENCE_PRODUCTION_VISITS_PER_IP_PER_DAY;
  const productionIpResult = await recordPresenceWithClient(productionIpLimited, {
    sessionHash: fingerprint(203), ipHash, service: productionService, productionSlug,
  });
  assert.equal(productionIpResult.status, 200);
  assert.equal(productionIpResult.snapshot.totalVisits, 1, "the independent site counter still records the visit");
  assert.equal(productionIpResult.snapshot.productionVisits[productionSlug], 0);
  assert.equal(productionIpLimited.productionVisitKeys.size, 0);

  const productionGlobalLimited = new MemoryPresenceClient();
  productionGlobalLimited.visitCountOverrides.production.global = MAX_PRESENCE_PRODUCTION_VISITS_PER_DAY;
  const productionGlobalResult = await recordPresenceWithClient(productionGlobalLimited, {
    sessionHash: fingerprint(204), ipHash, service: productionService, productionSlug,
  });
  assert.equal(productionGlobalResult.status, 200);
  assert.equal(productionGlobalResult.snapshot.totalVisits, 1);
  assert.equal(productionGlobalResult.snapshot.productionVisits[productionSlug], 0);
  assert.equal(productionGlobalLimited.productionVisitKeys.size, 0);
  assert.ok(productionGlobalLimited.queryLog.some(({ sql }) => sql.startsWith("select count(*)::integer as visit_count from presence_production_visit_keys")));
});

test("presence admits no more than five recent sessions for one keyed IP", async () => {
  const client = new MemoryPresenceClient();
  const ipHash = "a".repeat(64);
  const accepted = [];
  for (let index = 1; index <= 5; index += 1) {
    accepted.push(await recordPresenceWithClient(client, {
      sessionHash: fingerprint(index),
      ipHash,
      service: "devtools",
    }));
  }
  assert.ok(accepted.every(result => result.status === 200));
  assert.equal(accepted.at(-1).snapshot.liveNow, 1, "heartbeat responses may reuse a fresh shared aggregate");
  assert.equal(client.sessions.size, 5);
  assert.equal(client.totalVisits, 5);

  const limited = await recordPresenceWithClient(client, {
    sessionHash: fingerprint(6),
    ipHash,
    service: "devtools",
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.retryAfter, 45);
  assert.equal(limited.snapshot.liveNow, 1, "the rate-limited response may use the same fresh aggregate");
  assert.equal(limited.snapshot.totalVisits, 1);
  assert.equal(client.sessions.size, 5);
  assert.equal(client.totalVisits, 5);

  client.advance(46_000);
  const expired = await recordPresenceWithClient(client, {
    sessionHash: fingerprint(6),
    ipHash,
    service: "devtools",
  });
  assert.equal(expired.status, 200);
  assert.equal(expired.snapshot.liveNow, 1);
  assert.equal(expired.snapshot.totalVisits, 6);
});

test("a recently left session cannot reactivate above the five-session IP cap", async () => {
  const client = new MemoryPresenceClient();
  const ipHash = "b".repeat(64);
  for (let index = 1; index <= 5; index += 1) {
    await recordPresenceWithClient(client, {
      sessionHash: fingerprint(index + 100),
      ipHash,
      service: "chat",
    });
  }

  const firstSessionHash = fingerprint(101);
  const left = await recordPresenceWithClient(client, {
    sessionHash: firstSessionHash,
    ipHash,
    service: "chat",
    action: "leave",
  });
  assert.equal(left.snapshot.liveNow, 1, "the aggregate cache is not refreshed for every heartbeat");
  assert.equal([...client.sessions.values()].filter(session => session.isActive).length, 4);

  const replacement = await recordPresenceWithClient(client, {
    sessionHash: fingerprint(106),
    ipHash,
    service: "chat",
  });
  assert.equal(replacement.status, 200);
  assert.equal(replacement.snapshot.liveNow, 1);
  assert.equal([...client.sessions.values()].filter(session => session.isActive).length, 5);

  client.advance(15_000);
  const attemptedReactivation = await recordPresenceWithClient(client, {
    sessionHash: firstSessionHash,
    ipHash,
    service: "chat",
  });
  assert.equal(attemptedReactivation.status, 429);
  assert.equal(attemptedReactivation.snapshot.liveNow, 5);
  assert.equal(client.sessions.get(firstSessionHash).isActive, false);
});
