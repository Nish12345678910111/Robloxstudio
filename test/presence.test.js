import test from "node:test";
import assert from "node:assert/strict";
import {
  derivePresenceHashes,
  emptyPresenceSnapshot,
  handlePresenceRequest,
  isAllowedPresenceOrigin,
  presenceOptionsResponse,
  recordPresenceWithClient,
} from "../functions/_lib/presence.js";
import { onRequest as middlewareOnRequest } from "../functions/_middleware.js";
import { onRequest as presenceOnRequest, onRequestOptions } from "../functions/api/presence.js";
import { onRequestPost as userPresenceOnRequestPost } from "../functions/api/users/presence.js";
import { POST as vercelPresencePost, OPTIONS as vercelPresenceOptions } from "../app/api/[[...path]]/route.js";
import { presenceServiceForPath, PRESENCE_HEARTBEAT_MS } from "../cloudflare-pages/src/shared/useLivePresence.js";

const ORIGIN = "https://nishproductions.pages.dev";
const STRONG_TEST_SALT = "presence-test-secret-that-is-long-enough-123456";
const TEST_IP = "203.0.113.29";
const TEST_AGENT = "Presence unit test browser";
const TEST_NONCE = "01ab23cd45ef678901ab23cd";
const BASE_SERVICES = { devtools: 0, aichat: 0, chat: 0, cloudphone: 0 };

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
    this.visitKeys = new Set();
    this.totalVisits = 0;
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
        visitKeys: new Set(this.visitKeys),
        totalVisits: this.totalVisits,
      };
      return { rows: [] };
    }
    if (normalized === "commit") { this.transaction = null; return { rows: [] }; }
    if (normalized === "rollback") {
      if (this.transaction) {
        this.sessions = this.transaction.sessions;
        this.visitKeys = this.transaction.visitKeys;
        this.totalVisits = this.transaction.totalVisits;
        this.transaction = null;
      }
      return { rows: [] };
    }
    if (/^(create|alter)\b/.test(normalized)) return { rows: [] };
    if (normalized.includes("pg_advisory_xact_lock")) return { rows: [] };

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
      const [sessionHash, ipHash, service] = params;
      const session = this.sessions.get(sessionHash);
      if (session?.ipHash === ipHash) { session.isActive = true; session.service = service; }
      return { rows: [] };
    }
    if (normalized.startsWith("update live_sessions set service = $3, last_seen = now(), is_active = true")) {
      const [sessionHash, ipHash, service] = params;
      const session = this.sessions.get(sessionHash);
      if (session?.ipHash === ipHash) { session.service = service; session.lastSeen = this.now; session.isActive = true; }
      return { rows: [] };
    }
    if (normalized.startsWith("select is_active,")) {
      const [sessionHash, ipHash] = params;
      const session = this.sessions.get(sessionHash);
      if (!session || session.ipHash !== ipHash) return { rows: [] };
      const ageSeconds = (this.now - session.lastSeen) / 1000;
      return { rows: [{ is_active: session.isActive, retry_after: Math.max(0, Math.ceil(15 - ageSeconds)) }] };
    }
    if (normalized.startsWith("select count(*)::integer as active_count")) {
      const [ipHash] = params;
      const activeCount = [...this.sessions.values()].filter(session =>
        session.ipHash === ipHash && session.isActive && session.lastSeen > this.now - 45_000,
      ).length;
      return { rows: [{ active_count: activeCount }] };
    }
    if (normalized.startsWith("insert into live_sessions")) {
      const [sessionHash, ipHash, service] = params;
      if (this.sessions.has(sessionHash)) return { rows: [] };
      this.sessions.set(sessionHash, { ipHash, service, lastSeen: this.now, isActive: true });
      return { rows: [{ session_hash: sessionHash }] };
    }
    if (normalized.startsWith("insert into presence_visit_keys")) {
      const [sessionHash] = params;
      if (this.visitKeys.has(sessionHash)) return { rows: [] };
      this.visitKeys.add(sessionHash);
      return { rows: [{ session_hash: sessionHash }] };
    }
    if (normalized.startsWith("insert into site_metrics")) {
      this.totalVisits += Number(params[1]);
      return { rows: [] };
    }
    if (normalized.startsWith("select total_count from site_metrics")) {
      return { rows: this.totalVisits ? [{ total_count: this.totalVisits }] : [] };
    }
    if (normalized.startsWith("select count(*)::bigint as live_now")) {
      const [devtools, aichat, chat, cloudphone] = params;
      const live = [...this.sessions.values()].filter(session => session.isActive && session.lastSeen > this.now - 45_000);
      const count = service => live.filter(session => session.service === service).length;
      return { rows: [{ live_now: live.length, devtools: count(devtools), aichat: count(aichat), chat: count(chat), cloudphone: count(cloudphone) }] };
    }

    throw new Error(`Unexpected SQL in presence unit test: ${normalized}`);
  }
}

test("Cloudflare presence hook maps the supported routes and uses a 25-second heartbeat cadence", () => {
  assert.equal(presenceServiceForPath("/"), "home");
  assert.equal(presenceServiceForPath("/home/"), "home");
  assert.equal(presenceServiceForPath("/cloudphone/device-1"), "cloudphone");
  assert.equal(presenceServiceForPath("/chat/users/123"), "chat");
  assert.equal(presenceServiceForPath("/user/123/chat"), "chat");
  assert.equal(presenceServiceForPath("/tempaichat/login"), "aichat");
  assert.equal(presenceServiceForPath("/nishdevtools/base64"), "devtools");
  assert.equal(presenceServiceForPath("/privacy"), null);
  assert.equal(PRESENCE_HEARTBEAT_MS, 25_000);
});

test("presence CORS allows only the exact production origin and local development hosts", () => {
  assert.equal(isAllowedPresenceOrigin(ORIGIN), true);
  assert.equal(isAllowedPresenceOrigin("http://localhost:5173"), true);
  assert.equal(isAllowedPresenceOrigin("http://127.0.0.1:8788"), true);
  assert.equal(isAllowedPresenceOrigin("http://[::1]:5173"), true);
  assert.equal(isAllowedPresenceOrigin("https://preview.nishproductions.pages.dev"), false);
  assert.equal(isAllowedPresenceOrigin("https://pages.dev"), false);
  assert.equal(isAllowedPresenceOrigin("https://attacker.example"), false);
  assert.equal(isAllowedPresenceOrigin("https://nishcloudphone.vercel.app"), false);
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

  const proxyOrigin = "https://nishcloudphone.vercel.app";
  const proxyRequest = new Request(`${ORIGIN}/api/presence`, {
    method: "OPTIONS",
    headers: { origin: proxyOrigin },
  });
  assert.equal(presenceOptionsResponse(proxyRequest).status, 403);
  const trustedProxyPreflight = presenceOptionsResponse(proxyRequest, { trustedVercelProxy: true });
  assert.equal(trustedProxyPreflight.status, 204);
  assert.equal(trustedProxyPreflight.headers.get("access-control-allow-origin"), proxyOrigin);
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

test("Vercel routes telemetry only for a verified Pages proxy and accepts its rewritten origin", async () => {
  const keyName = "DATABASE_CONNECTION_KEY";
  const previousKey = process.env[keyName];
  const databaseNames = ["AIVEN_DATABASE_URL", "DATABASE_URL", "SESSION_SALT", "JWT_SECRET", "SESSION_SECRET"];
  const previousBindings = new Map(databaseNames.map(name => [name, process.env[name]]));
  const proxyKey = "presence-proxy-test-key-not-a-secret";
  for (const name of databaseNames) delete process.env[name];
  process.env[keyName] = proxyKey;

  const requestHeaders = {
    origin: "https://nishcloudphone.vercel.app",
    "x-ncp-api-proxy": "cloudflare-pages",
    "x-database-connection-key": proxyKey,
    "cf-connecting-ip": TEST_IP,
    "user-agent": TEST_AGENT,
    "content-type": "application/json",
  };
  const context = { params: Promise.resolve({ path: ["presence"] }) };
  try {
    const request = new Request("https://nishcloudphone.vercel.app/api/presence", {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify({ service: "cloudphone", nonce: TEST_NONCE }),
    });
    const response = await vercelPresencePost(request, context);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), emptyPresenceSnapshot());

    const preflight = await vercelPresenceOptions(new Request("https://nishcloudphone.vercel.app/api/presence", {
      method: "OPTIONS",
      headers: requestHeaders,
    }), context);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "https://nishcloudphone.vercel.app");

    const directRequest = new Request("https://nishcloudphone.vercel.app/api/presence", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ service: "cloudphone", nonce: TEST_NONCE }),
    });
    const direct = await vercelPresencePost(directRequest, context);
    assert.equal(direct.status, 404);

    const userPresence = await vercelPresencePost(new Request("https://nishcloudphone.vercel.app/api/users/presence", {
      method: "POST",
      headers: requestHeaders,
    }), { params: Promise.resolve({ path: ["users", "presence"] }) });
    assert.equal(userPresence.status, 401);
    assert.deepEqual(await userPresence.json(), { error: "unauthorized" });

    const invalidProxyRequest = new Request("https://nishcloudphone.vercel.app/api/presence", {
      method: "POST",
      headers: { ...requestHeaders, "x-database-connection-key": "wrong-key" },
      body: JSON.stringify({ service: "cloudphone", nonce: TEST_NONCE }),
    });
    const invalidProxy = await vercelPresencePost(invalidProxyRequest, context);
    assert.equal(invalidProxy.status, 401);
  } finally {
    if (previousKey === undefined) delete process.env[keyName];
    else process.env[keyName] = previousKey;
    for (const [name, value] of previousBindings) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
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

test("unset or unreachable presence storage fails soft without revealing configuration", async () => {
  let connectCalls = 0;
  const noDatabase = await handlePresenceRequest({
    request: makePresenceRequest(),
    env: { SESSION_SALT: STRONG_TEST_SALT, AIVEN_DATABASE_URL: "postgres://legacy-test.invalid/presence" },
  }, { withClient: async () => { connectCalls += 1; throw new Error("should not connect"); } });
  assert.equal(noDatabase.status, 200);
  assert.deepEqual(await noDatabase.json(), emptyPresenceSnapshot());
  assert.equal(connectCalls, 0);

  const unavailable = await handlePresenceRequest({
    request: makePresenceRequest(),
    env: { DATABASE_URL: "postgres://test.invalid/presence", SESSION_SALT: STRONG_TEST_SALT },
  }, { withClient: async () => { connectCalls += 1; throw new Error("connection password=must-not-leak"); } });
  assert.equal(unavailable.status, 200);
  const unavailableText = await unavailable.text();
  assert.deepEqual(JSON.parse(unavailableText), emptyPresenceSnapshot());
  assert.doesNotMatch(unavailableText, /must-not-leak|postgres:/);
  assert.equal(connectCalls, 1);
});

test("presence rejects invalid services, oversized payloads, and missing Cloudflare IPs before database access", async () => {
  let connectCalls = 0;
  const dependencies = { withClient: async () => { connectCalls += 1; throw new Error("not expected"); } };
  const env = { DATABASE_URL: "postgres://test.invalid/presence", SESSION_SALT: STRONG_TEST_SALT };

  const badService = await handlePresenceRequest({
    request: makePresenceRequest({ body: { service: "admin", nonce: TEST_NONCE } }), env,
  }, dependencies);
  assert.equal(badService.status, 400);

  const badExtraField = await handlePresenceRequest({
    request: makePresenceRequest({ body: { service: "chat", nonce: TEST_NONCE, ip: TEST_IP } }), env,
  }, dependencies);
  assert.equal(badExtraField.status, 400);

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

test("presence handler only uses DATABASE_URL, persists keyed visit data, and parameterizes identity values", async () => {
  const client = new MemoryPresenceClient();
  let helperEnvironment;
  const response = await handlePresenceRequest({
    request: makePresenceRequest({ body: { service: "chat", nonce: TEST_NONCE } }),
    env: {
      DATABASE_URL: "postgres://presence-test.example/presence-db",
      AIVEN_DATABASE_URL: "postgres://legacy-test.example/should-not-be-used",
      SESSION_SALT: STRONG_TEST_SALT,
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
  });
  assert.equal(helperEnvironment.DATABASE_URL, "postgres://presence-test.example/presence-db");
  assert.equal(helperEnvironment.AIVEN_DATABASE_URL, "");
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("create table if not exists site_metrics")));
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("create table if not exists live_sessions")));
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("create table if not exists presence_visit_keys")));
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("pg_advisory_xact_lock")));
  const statements = JSON.stringify(client.queryLog);
  for (const rawValue of [TEST_IP, TEST_AGENT, TEST_NONCE, STRONG_TEST_SALT, "legacy-test.example"]) {
    assert.equal(statements.includes(rawValue), false, `raw value leaked into database statements: ${rawValue}`);
  }
  assert.ok(client.queryLog.some(({ sql, params }) => sql.includes("insert into live_sessions") && /^[a-f0-9]{64}$/.test(params[0])));
});

test("trusted Pages proxy uses Vercel Aiven and SESSION_SECRET bindings without broadening browser origins", async () => {
  const client = new MemoryPresenceClient();
  const vercelEnvironment = {
    AIVEN_DATABASE_URL: "postgres://vercel-presence-test.example/existing-db",
    SESSION_SECRET: STRONG_TEST_SALT,
  };
  let helperEnvironment;
  const proxyRequest = makePresenceRequest({
    origin: "https://nishcloudphone.vercel.app",
    body: { service: "cloudphone", nonce: TEST_NONCE },
  });
  const response = await handlePresenceRequest({
    request: proxyRequest,
    env: vercelEnvironment,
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
    services: { ...BASE_SERVICES, cloudphone: 1 },
  });
  assert.equal(helperEnvironment, vercelEnvironment);
  assert.equal(helperEnvironment.AIVEN_DATABASE_URL, "postgres://vercel-presence-test.example/existing-db");
  assert.equal(helperEnvironment.DATABASE_URL, undefined);
  assert.ok(client.queryLog.some(({ sql }) => sql.includes("create table if not exists site_metrics")));

  let untrustedConnectCalls = 0;
  const untrusted = await handlePresenceRequest({
    request: proxyRequest,
    env: vercelEnvironment,
  }, { withClient: async () => { untrustedConnectCalls += 1; throw new Error("must not connect"); } });
  assert.equal(untrusted.status, 403);
  assert.equal(untrustedConnectCalls, 0);
});

test("presence heartbeats enforce the 15-second interval, leave state, and dedupe after TTL pruning", async () => {
  const client = new MemoryPresenceClient();
  const identity = derivePresenceHashes({ ip: TEST_IP, userAgent: TEST_AGENT, nonce: TEST_NONCE, secret: STRONG_TEST_SALT });
  const session = { ...identity, service: "cloudphone" };

  const first = await recordPresenceWithClient(client, session);
  assert.equal(first.status, 200);
  assert.equal(first.snapshot.totalVisits, 1);
  assert.equal(first.snapshot.liveNow, 1);
  assert.equal(first.snapshot.services.cloudphone, 1);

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

  const left = await recordPresenceWithClient(client, { ...session, service: "chat", action: "leave" });
  assert.equal(left.snapshot.liveNow, 0);
  const reactivated = await recordPresenceWithClient(client, { ...session, service: "chat" });
  assert.equal(reactivated.status, 429);
  assert.equal(reactivated.snapshot.liveNow, 1);
  assert.equal(reactivated.snapshot.totalVisits, 1);

  client.advance(46_000);
  const afterPrune = await recordPresenceWithClient(client, { ...session, service: "chat" });
  assert.equal(afterPrune.status, 200);
  assert.equal(afterPrune.snapshot.liveNow, 1);
  assert.equal(afterPrune.snapshot.totalVisits, 1);
  assert.equal(client.visitKeys.size, 1);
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
  assert.equal(accepted.at(-1).snapshot.liveNow, 5);

  const limited = await recordPresenceWithClient(client, {
    sessionHash: fingerprint(6),
    ipHash,
    service: "devtools",
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.retryAfter, 45);
  assert.equal(limited.snapshot.liveNow, 5);
  assert.equal(limited.snapshot.totalVisits, 5);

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
  assert.equal(left.snapshot.liveNow, 4);

  const replacement = await recordPresenceWithClient(client, {
    sessionHash: fingerprint(106),
    ipHash,
    service: "chat",
  });
  assert.equal(replacement.status, 200);
  assert.equal(replacement.snapshot.liveNow, 5);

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

test("Cloudflare production middleware proxies telemetry through the authenticated Vercel API", async () => {
  const originalFetch = globalThis.fetch;
  let upstreamRequest;
  let upstreamCalls = 0;
  globalThis.fetch = async request => {
    upstreamRequest = request;
    upstreamCalls += 1;
    return new Response("Vercel presence handler", { status: 200 });
  };
  try {
    const env = { CF_PAGES_BRANCH: "main", DATABASE_CONNECTION_KEY: "presence-proxy-test-key" };
    const allowed = await middlewareOnRequest({
      request: new Request(`${ORIGIN}/api/presence?source=home`, {
        method: "POST",
        headers: {
          origin: ORIGIN,
          "content-type": "application/json",
          "cf-connecting-ip": TEST_IP,
          "user-agent": TEST_AGENT,
        },
        body: JSON.stringify({ service: "home", nonce: TEST_NONCE }),
      }),
      env,
      next: async () => assert.fail("Production telemetry must use the Vercel proxy"),
    });
    assert.equal(await allowed.text(), "Vercel presence handler");
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/presence?source=home");
    assert.equal(upstreamRequest.method, "POST");
    assert.equal(upstreamRequest.headers.get("origin"), "https://nishcloudphone.vercel.app");
    assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
    assert.equal(upstreamRequest.headers.get("x-database-connection-key"), env.DATABASE_CONNECTION_KEY);
    assert.equal(upstreamRequest.headers.get("cf-connecting-ip"), TEST_IP);
    assert.deepEqual(await upstreamRequest.json(), { service: "home", nonce: TEST_NONCE });

    const trailingSlash = await middlewareOnRequest({
      request: new Request(`${ORIGIN}/api/presence/`, {
        method: "OPTIONS",
        headers: { origin: ORIGIN },
      }),
      env,
      next: async () => assert.fail("Production presence preflight must use the Vercel proxy"),
    });
    assert.equal(await trailingSlash.text(), "Vercel presence handler");
    assert.equal(upstreamRequest.url, "https://nishcloudphone.vercel.app/api/presence/");
    assert.equal(upstreamRequest.method, "OPTIONS");

    const callsBeforeOversizedRequest = upstreamCalls;
    const oversized = await middlewareOnRequest({
      request: new Request(`${ORIGIN}/api/presence`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: "x".repeat(2049),
      }),
      env,
      next: async () => assert.fail("Oversized telemetry must be rejected before forwarding"),
    });
    assert.equal(oversized.status, 413);
    assert.deepEqual(await oversized.json(), { error: "Request body too large." });
    assert.equal(upstreamCalls, callsBeforeOversizedRequest);

    const nested = await middlewareOnRequest({
      request: new Request(`${ORIGIN}/api/presence/other`, { method: "POST" }),
      env: { CF_PAGES_BRANCH: "main" },
      next: async () => assert.fail("Production API must not bypass the proxy"),
    });
    assert.equal(nested.status, 503);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
