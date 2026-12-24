import { createHash, createHmac } from "node:crypto";
import { withDatabaseClient } from "./db.js";
import { json, readLimitedBody } from "./http.js";
import { PRODUCTION_PRESENCE_SLUGS } from "../../cloudflare-pages/src/shared/production-presence-registry.js";

export const PRESENCE_SERVICES = Object.freeze(["home", "cloudphone", "chat", "aichat", "devtools", "productions", "nish1"]);
export const PRESENCE_ORIGIN = "https://nishproductions.pages.dev";
export const PRESENCE_TTL_SECONDS = 45;
export const PRESENCE_AGGREGATE_CACHE_TTL_SECONDS = 10;
export const HEARTBEAT_INTERVAL_SECONDS = 15;
export const MAX_ACTIVE_SESSIONS_PER_IP = 5;
const MAX_REQUEST_BYTES = 2048;
const VISIT_METRIC_KEY = "total_visits";
const PRESENCE_AGGREGATE_CACHE_KEY = "public-aggregate-v1";
const PRESENCE_AGGREGATE_CACHE_LOCK = "nish-presence-aggregate-v1";
const DEVELOPMENT_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const PRESENCE_SERVICES_SET = new Set(PRESENCE_SERVICES);
const PRODUCTION_PRESENCE_SLUG_SET = new Set(PRODUCTION_PRESENCE_SLUGS);
const PRODUCTION_PRESENCE_SERVICE_SET = new Set(["productions", "nish1"]);
const ALLOWED_BODY_KEYS = new Set(["service", "nonce", "action", "productionSlug"]);
const SERVICE_COUNT_ORDER = ["devtools", "aichat", "chat", "cloudphone", "productions", "nish1"];

const schemaRuns = globalThis.__nishPresenceSchemaRuns || (globalThis.__nishPresenceSchemaRuns = new Map());

const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS site_metrics (
    metric_key TEXT PRIMARY KEY,
    total_count BIGINT NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS live_sessions (
    session_hash TEXT PRIMARY KEY,
    service TEXT NOT NULL CHECK (service IN ('home','cloudphone','chat','aichat','devtools','productions','nish1')),
    last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ip_hash TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    production_slug TEXT
  )`,
  `ALTER TABLE live_sessions ADD COLUMN IF NOT EXISTS ip_hash TEXT`,
  `ALTER TABLE live_sessions ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE live_sessions ADD COLUMN IF NOT EXISTS production_slug TEXT`,
  `ALTER TABLE live_sessions DROP CONSTRAINT IF EXISTS live_sessions_service_check`,
  `ALTER TABLE live_sessions ADD CONSTRAINT live_sessions_service_check CHECK (service IN ('home','cloudphone','chat','aichat','devtools','productions','nish1'))`,
  // Keep only the keyed session fingerprint so a pruned live row cannot be
  // mistaken for a first visit when the same tab sends another heartbeat.
  `CREATE TABLE IF NOT EXISTS presence_visit_keys (
    session_hash TEXT PRIMARY KEY,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  // Only service-level and production-level aggregate counts are cached.
  // No visitor, IP, session, or user-supplied route detail is stored here.
  `CREATE TABLE IF NOT EXISTS presence_aggregate_cache (
    cache_key TEXT PRIMARY KEY,
    snapshot JSONB NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS live_sessions_expiry_idx ON live_sessions (last_seen)`,
  `CREATE INDEX IF NOT EXISTS live_sessions_service_active_idx ON live_sessions (service, last_seen) WHERE is_active = TRUE`,
  `CREATE INDEX IF NOT EXISTS live_sessions_production_active_idx ON live_sessions (production_slug, last_seen) WHERE is_active = TRUE`,
  `CREATE INDEX IF NOT EXISTS live_sessions_ip_active_idx ON live_sessions (ip_hash, last_seen) WHERE is_active = TRUE`,
];

export function emptyPresenceSnapshot() {
  return {
    totalVisits: null,
    liveNow: 0,
    services: { devtools: 0, aichat: 0, chat: 0, cloudphone: 0, productions: 0, nish1: 0 },
    productionCounts: {},
  };
}

export function isAllowedPresenceOrigin(rawOrigin) {
  if (typeof rawOrigin !== "string" || !rawOrigin || rawOrigin === "null") return false;
  let parsed;
  try { parsed = new URL(rawOrigin); } catch { return false; }
  if (parsed.origin !== rawOrigin || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) return false;
  if (parsed.origin === PRESENCE_ORIGIN) return true;
  return parsed.protocol === "http:" && DEVELOPMENT_HOSTS.has(parsed.hostname);
}

function corsHeaders(origin) {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "Content-Type",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

function requestOriginAllowed(origin, trustedVercelProxy, request) {
  if (trustedVercelProxy) {
    try { return origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return isAllowedPresenceOrigin(origin);
}

export function presenceOptionsResponse(request, { trustedVercelProxy = false } = {}) {
  const origin = request.headers.get("origin") || "";
  if (!requestOriginAllowed(origin, trustedVercelProxy, request)) {
    return json({ error: "Request blocked." }, 403, { vary: "Origin" });
  }
  return new Response(null, { status: 204, headers: corsHeaders(origin) });
}

function secretFromEnv(env) {
  for (const name of ["SESSION_SALT", "JWT_SECRET", "SESSION_SECRET"]) {
    const value = String(env?.[name] || "").trim();
    if (value.length >= 32) return value;
  }
  return "";
}

export function derivePresenceHashes({ ip, userAgent, nonce, secret }) {
  const key = String(secret || "");
  if (key.length < 32) throw new TypeError("A strong server-side presence secret is required.");
  const ipValue = String(ip || "").trim();
  const agentValue = String(userAgent || "").trim().slice(0, 512);
  if (!ipValue || ipValue.length > 64 || /[\s,\u0000-\u001f]/.test(ipValue) || !agentValue) {
    throw new TypeError("Invalid presence identity.");
  }
  if (typeof nonce !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) {
    throw new TypeError("Invalid presence nonce.");
  }
  const ipHash = createHmac("sha256", key).update(`nish-presence-ip-v1\0${ipValue}`, "utf8").digest("hex");
  const sessionHash = createHmac("sha256", key)
    .update(`nish-presence-session-v1\0${ipValue}\0${agentValue}\0${nonce}`, "utf8")
    .digest("hex");
  return { ipHash, sessionHash };
}

function presenceDatabaseConfig(env, trustedVercelProxy) {
  // Direct Pages requests use the DATABASE_URL binding; trusted server-side
  // dispatch can use the same database URL bindings configured for that runtime.
  const databaseUrl = String(trustedVercelProxy
    ? (env?.AIVEN_DATABASE_URL || env?.DATABASE_URL || "")
    : (env?.DATABASE_URL || "")).trim();
  if (!databaseUrl) return null;
  return {
    databaseEnv: trustedVercelProxy ? env : { DATABASE_URL: databaseUrl, AIVEN_DATABASE_URL: "" },
    databaseUrl,
  };
}

async function ensurePresenceSchema(client, databaseUrl) {
  const schemaKey = createHash("sha256").update(databaseUrl).digest("hex");
  let ready = schemaRuns.get(schemaKey);
  if (!ready) {
    ready = (async () => {
      for (const statement of SCHEMA_SQL) await client.query(statement);
    })();
    schemaRuns.set(schemaKey, ready);
  }
  try { await ready; }
  catch (error) {
    if (schemaRuns.get(schemaKey) === ready) schemaRuns.delete(schemaKey);
    throw error;
  }
}

function countAsNumber(value) {
  try {
    const count = BigInt(value ?? 0);
    if (count <= 0n) return 0;
    return count > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(count);
  } catch { return 0; }
}

async function readSnapshot(client) {
  const [metricResult, countsResult, productionRowsResult] = await Promise.all([
    client.query("SELECT total_count FROM site_metrics WHERE metric_key = $1", [VISIT_METRIC_KEY]),
    client.query(
      `SELECT COUNT(*)::bigint AS live_now,
        COUNT(*) FILTER (WHERE service = $1)::bigint AS devtools,
        COUNT(*) FILTER (WHERE service = $2)::bigint AS aichat,
        COUNT(*) FILTER (WHERE service = $3)::bigint AS chat,
        COUNT(*) FILTER (WHERE service = $4)::bigint AS cloudphone,
        COUNT(*) FILTER (WHERE service = $5)::bigint AS productions,
        COUNT(*) FILTER (WHERE service = $6)::bigint AS nish1
       FROM live_sessions
       WHERE is_active = TRUE AND last_seen > NOW() - INTERVAL '45 seconds'`,
      SERVICE_COUNT_ORDER,
    ),
    client.query(
      `SELECT production_slug, COUNT(*)::bigint AS live_now
       FROM live_sessions
       WHERE service IN ($1, $2) AND production_slug IS NOT NULL
         AND is_active = TRUE AND last_seen > NOW() - INTERVAL '45 seconds'
       GROUP BY production_slug`,
      ["productions", "nish1"],
    ),
  ]);
  const counts = countsResult.rows?.[0] || {};
  const productionCounts = Object.fromEntries(PRODUCTION_PRESENCE_SLUGS.map(slug => [slug, 0]));
  for (const row of productionRowsResult.rows || []) {
    const slug = String(row.production_slug || "");
    if (PRODUCTION_PRESENCE_SLUG_SET.has(slug)) productionCounts[slug] = countAsNumber(row.live_now);
  }
  return {
    totalVisits: countAsNumber(metricResult.rows?.[0]?.total_count ?? 0),
    liveNow: countAsNumber(counts.live_now),
    services: {
      devtools: countAsNumber(counts.devtools),
      aichat: countAsNumber(counts.aichat),
      chat: countAsNumber(counts.chat),
      cloudphone: countAsNumber(counts.cloudphone),
      productions: countAsNumber(counts.productions),
      nish1: countAsNumber(counts.nish1),
    },
    productionCounts,
  };
}

function cacheSnapshot(value) {
  let snapshot = value;
  if (typeof snapshot === "string") {
    try { snapshot = JSON.parse(snapshot); } catch { snapshot = null; }
  }
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
  const productionCounts = {};
  for (const [slug, count] of Object.entries(snapshot.productionCounts || {}).slice(0, PRODUCTION_PRESENCE_SLUGS.length)) {
    if (PRODUCTION_PRESENCE_SLUG_SET.has(slug)) productionCounts[slug] = countAsNumber(count);
  }
  return {
    totalVisits: countAsNumber(snapshot.totalVisits),
    liveNow: countAsNumber(snapshot.liveNow),
    services: Object.fromEntries(SERVICE_COUNT_ORDER.map(key => [key, countAsNumber(snapshot.services?.[key])])),
    productionCounts,
  };
}

function cacheObservedAt(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

async function readAggregateCache(client) {
  const result = await client.query(
    `SELECT snapshot, observed_at,
       GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - observed_at))))::integer AS age_seconds
     FROM presence_aggregate_cache
     WHERE cache_key = $1`,
    [PRESENCE_AGGREGATE_CACHE_KEY],
  );
  const row = result.rows?.[0];
  if (!row) return null;
  const snapshot = cacheSnapshot(row.snapshot);
  if (!snapshot) return null;
  return {
    snapshot,
    observedAt: cacheObservedAt(row.observed_at),
    ageSeconds: countAsNumber(row.age_seconds),
  };
}

/**
 * Reuse a shared Aiven/Postgres aggregate and elect one transaction to refresh
 * it when stale. The fast path never runs COUNT(*) for each connected viewer.
 */
async function readCachedSnapshot(client) {
  const cached = await readAggregateCache(client);
  if (cached && cached.ageSeconds < PRESENCE_AGGREGATE_CACHE_TTL_SECONDS) return cached;

  const lock = await client.query(
    "SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS acquired",
    [PRESENCE_AGGREGATE_CACHE_LOCK],
  );
  if (!lock.rows?.[0]?.acquired) {
    // During a cold start, another transaction is filling the cache. Returning
    // an empty aggregate is safer than making every concurrent request count.
    return cached || { snapshot: emptyPresenceSnapshot(), observedAt: new Date().toISOString(), ageSeconds: 0 };
  }

  // Another refresher may have committed between the first read and lock.
  const latest = await readAggregateCache(client);
  if (latest && latest.ageSeconds < PRESENCE_AGGREGATE_CACHE_TTL_SECONDS) return latest;

  const snapshot = await readSnapshot(client);
  const stored = await client.query(
    `INSERT INTO presence_aggregate_cache (cache_key, snapshot, observed_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (cache_key)
     DO UPDATE SET snapshot = EXCLUDED.snapshot, observed_at = EXCLUDED.observed_at
     RETURNING observed_at`,
    [PRESENCE_AGGREGATE_CACHE_KEY, JSON.stringify(snapshot)],
  );
  return { snapshot, observedAt: cacheObservedAt(stored.rows?.[0]?.observed_at), ageSeconds: 0 };
}

/** Read aggregate telemetry without creating or refreshing a visitor session. */
export async function readPresenceSnapshot({ env, trustedVercelProxy = false }, dependencies = {}) {
  const databaseConfig = presenceDatabaseConfig(env, trustedVercelProxy);
  if (!databaseConfig) throw new Error("Live telemetry is not configured.");
  const connect = dependencies.withClient || withDatabaseClient;
  const cached = await connect(databaseConfig.databaseEnv, async client => {
    await ensurePresenceSchema(client, databaseConfig.databaseUrl);
    await client.query("BEGIN");
    try {
      const result = await readCachedSnapshot(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  });
  return { ...cached.snapshot, observedAt: cached.observedAt, sessionWindowSeconds: PRESENCE_TTL_SECONDS };
}

async function commitWithSnapshot(client, status = 200, retryAfter = null) {
  const cached = await readCachedSnapshot(client);
  await client.query("COMMIT");
  return { status, retryAfter, snapshot: cached.snapshot };
}

async function activeSessionCountForIp(client, ipHash) {
  const result = await client.query(
    `SELECT COUNT(*)::integer AS active_count
     FROM live_sessions
     WHERE ip_hash = $1 AND is_active = TRUE AND last_seen > NOW() - INTERVAL '45 seconds'`,
    [ipHash],
  );
  return countAsNumber(result.rows?.[0]?.active_count);
}

function productionRouteFields(service, productionSlug) {
  const hasSlug = productionSlug !== null && productionSlug !== undefined;
  if (PRODUCTION_PRESENCE_SERVICE_SET.has(service)) {
    if (!hasSlug || typeof productionSlug !== "string" || !PRODUCTION_PRESENCE_SLUG_SET.has(productionSlug)) throw new TypeError("Invalid production route.");
    const expectedService = productionSlug.startsWith("nish1/") ? "nish1" : "productions";
    if (service !== expectedService) throw new TypeError("Invalid production route.");
    return { productionSlug };
  }
  if (hasSlug) throw new TypeError("Production details are not allowed for this service.");
  return { productionSlug: null };
}

export async function recordPresenceWithClient(client, { sessionHash, ipHash, service, action = "heartbeat", productionSlug = null }) {
  if (!PRESENCE_SERVICES_SET.has(service)) throw new TypeError("Invalid service.");
  const production = productionRouteFields(service, productionSlug);
  if (!/^[a-f0-9]{64}$/.test(sessionHash) || !/^[a-f0-9]{64}$/.test(ipHash)) {
    throw new TypeError("Invalid session fingerprint.");
  }
  if (action !== "heartbeat" && action !== "leave") throw new TypeError("Invalid presence action.");

  await client.query("BEGIN");
  let transactionOpen = true;
  try {
    // Serialize identity changes per keyed IP across concurrent requests and
    // separate Cloudflare isolates, so the five-session cap is not in memory.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [ipHash]);
    await client.query("DELETE FROM live_sessions WHERE last_seen <= NOW() - INTERVAL '45 seconds'");

    if (action === "leave") {
      await client.query(
        "UPDATE live_sessions SET is_active = FALSE WHERE session_hash = $1 AND ip_hash = $2",
        [sessionHash, ipHash],
      );
      const result = await commitWithSnapshot(client);
      transactionOpen = false;
      return result;
    }

    const existing = await client.query(
      `SELECT is_active,
        GREATEST(0, CEIL(15 - EXTRACT(EPOCH FROM (NOW() - last_seen))))::integer AS retry_after
       FROM live_sessions
       WHERE session_hash = $1 AND ip_hash = $2
       FOR UPDATE`,
      [sessionHash, ipHash],
    );
    const session = existing.rows?.[0];
    if (session) {
      const retryAfter = countAsNumber(session.retry_after);
      if (!session.is_active && await activeSessionCountForIp(client, ipHash) >= MAX_ACTIVE_SESSIONS_PER_IP) {
        const result = await commitWithSnapshot(client, 429, PRESENCE_TTL_SECONDS);
        transactionOpen = false;
        return result;
      }
      if (retryAfter > 0) {
        // A tab can navigate immediately after sending its leave beacon. Allow
        // it back without refreshing last_seen or counting a second visit.
        if (!session.is_active) {
          await client.query(
            "UPDATE live_sessions SET is_active = TRUE, service = $3, production_slug = $4 WHERE session_hash = $1 AND ip_hash = $2",
            [sessionHash, ipHash, service, production.productionSlug],
          );
        }
        const result = await commitWithSnapshot(client, 429, retryAfter);
        transactionOpen = false;
        return result;
      }
      await client.query(
        "UPDATE live_sessions SET service = $3, last_seen = NOW(), is_active = TRUE, production_slug = $4 WHERE session_hash = $1 AND ip_hash = $2",
        [sessionHash, ipHash, service, production.productionSlug],
      );
      const result = await commitWithSnapshot(client);
      transactionOpen = false;
      return result;
    }

    if (await activeSessionCountForIp(client, ipHash) >= MAX_ACTIVE_SESSIONS_PER_IP) {
      const result = await commitWithSnapshot(client, 429, PRESENCE_TTL_SECONDS);
      transactionOpen = false;
      return result;
    }

    const inserted = await client.query(
      `INSERT INTO live_sessions (session_hash, ip_hash, service, last_seen, is_active, production_slug)
       VALUES ($1, $2, $3, NOW(), TRUE, $4)
       ON CONFLICT (session_hash) DO NOTHING
       RETURNING session_hash`,
      [sessionHash, ipHash, service, production.productionSlug],
    );
    if (inserted.rows?.length) {
      const firstVisit = await client.query(
        `INSERT INTO presence_visit_keys (session_hash, first_seen)
         VALUES ($1, NOW())
         ON CONFLICT (session_hash) DO NOTHING
         RETURNING session_hash`,
        [sessionHash],
      );
      if (firstVisit.rows?.length) {
        await client.query(
          `INSERT INTO site_metrics (metric_key, total_count)
           VALUES ($1, $2)
           ON CONFLICT (metric_key)
           DO UPDATE SET total_count = site_metrics.total_count + EXCLUDED.total_count`,
          [VISIT_METRIC_KEY, 1],
        );
      }
    } else {
      // A concurrent duplicate insert is idempotent; only refresh a matching
      // identity, and never associate its row with an unrelated IP hash.
      await client.query(
        "UPDATE live_sessions SET service = $3, last_seen = NOW(), is_active = TRUE, production_slug = $4 WHERE session_hash = $1 AND ip_hash = $2",
        [sessionHash, ipHash, service, production.productionSlug],
      );
    }

    const result = await commitWithSnapshot(client);
    transactionOpen = false;
    return result;
  } catch (error) {
    if (transactionOpen) await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

function parseBody(text) {
  try {
    const value = JSON.parse(text);
    if (!value || Array.isArray(value) || typeof value !== "object") return null;
    return value;
  } catch { return null; }
}

export async function handlePresenceRequest({ request, env, trustedVercelProxy = false }, dependencies = {}) {
  const origin = request.headers.get("origin") || "";
  if (!requestOriginAllowed(origin, trustedVercelProxy, request)) return json({ error: "Request blocked." }, 403, { vary: "Origin" });
  const headers = corsHeaders(origin);
  if (request.method.toUpperCase() !== "POST") return json({ error: "Method not allowed." }, 405, headers);

  const contentType = request.headers.get("content-type") || "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) return json({ error: "JSON body required." }, 415, headers);
  let text;
  try { text = await readLimitedBody(request, MAX_REQUEST_BYTES); }
  catch (error) {
    const tooLarge = error instanceof RangeError;
    return json({ error: tooLarge ? "Request body too large." : "Invalid request." }, tooLarge ? 413 : 400, headers);
  }
  const body = parseBody(text);
  if (!body) return json({ error: "Invalid JSON body." }, 400, headers);
  if (Object.keys(body).some(key => !ALLOWED_BODY_KEYS.has(key))) return json({ error: "Unexpected request field." }, 400, headers);

  const { service, nonce } = body;
  const action = body.action === undefined ? "heartbeat" : body.action;
  if (typeof service !== "string" || !PRESENCE_SERVICES_SET.has(service)) return json({ error: "Invalid service." }, 400, headers);
  if (typeof nonce !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) return json({ error: "Invalid session nonce." }, 400, headers);
  if (action !== "heartbeat" && action !== "leave") return json({ error: "Invalid action." }, 400, headers);
  let production;
  try {
    production = productionRouteFields(service, body.productionSlug ?? null);
  } catch {
    return json({ error: "Invalid production route." }, 400, headers);
  }

  // Direct Pages requests use Cloudflare's native header. For the trusted
  // Pages-to-Vercel relay, middleware strips any client-supplied copy and
  // recreates this dedicated header from that Cloudflare-controlled value.
  // Never trust x-forwarded-for or a browser-provided fallback here.
  const ip = String(trustedVercelProxy
    ? request.headers.get("x-ncp-client-ip") || ""
    : request.headers.get("cf-connecting-ip") || "").trim();
  if (!ip || ip.length > 64 || /[\s,\u0000-\u001f]/.test(ip)) return json({ error: "Client IP unavailable." }, 400, headers);
  const userAgent = String(request.headers.get("user-agent") || "").trim().slice(0, 512);
  if (!userAgent) return json({ error: "User-Agent required." }, 400, headers);

  const secret = secretFromEnv(env);
  const databaseConfig = presenceDatabaseConfig(env, trustedVercelProxy);
  if (!secret || !databaseConfig) return json(emptyPresenceSnapshot(), 200, headers);

  let hashes;
  try { hashes = derivePresenceHashes({ ip, userAgent, nonce, secret }); }
  catch { return json(emptyPresenceSnapshot(), 200, headers); }

  const connect = dependencies.withClient || withDatabaseClient;
  try {
    const result = await connect(databaseConfig.databaseEnv, async client => {
      await ensurePresenceSchema(client, databaseConfig.databaseUrl);
      return recordPresenceWithClient(client, { ...hashes, service, action, ...production });
    });
    const extraHeaders = result.retryAfter ? { ...headers, "retry-after": String(result.retryAfter) } : headers;
    return json(result.snapshot, result.status, extraHeaders);
  } catch {
    // Analytics is fail-soft: a missing or unreachable database never breaks a site route.
    return json(emptyPresenceSnapshot(), 200, headers);
  }
}
