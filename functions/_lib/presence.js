import { createHash, createHmac } from "node:crypto";
import { withDatabaseClient } from "./db.js";
import { json, readLimitedBody } from "./http.js";

export const PRESENCE_SERVICES = Object.freeze(["home", "cloudphone", "chat", "aichat", "devtools"]);
export const PRESENCE_ORIGIN = "https://nishproductions.pages.dev";
export const PRESENCE_TTL_SECONDS = 45;
export const HEARTBEAT_INTERVAL_SECONDS = 15;
export const MAX_ACTIVE_SESSIONS_PER_IP = 5;
const MAX_REQUEST_BYTES = 2048;
const VISIT_METRIC_KEY = "total_visits";
const DEVELOPMENT_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const PRESENCE_SERVICES_SET = new Set(PRESENCE_SERVICES);
const ALLOWED_BODY_KEYS = new Set(["service", "nonce", "action"]);
const SERVICE_COUNT_ORDER = ["devtools", "aichat", "chat", "cloudphone"];

const schemaRuns = globalThis.__nishPresenceSchemaRuns || (globalThis.__nishPresenceSchemaRuns = new Map());

const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS site_metrics (
    metric_key TEXT PRIMARY KEY,
    total_count BIGINT NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS live_sessions (
    session_hash TEXT PRIMARY KEY,
    service TEXT NOT NULL CHECK (service IN ('home','cloudphone','chat','aichat','devtools')),
    last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ip_hash TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
  )`,
  `ALTER TABLE live_sessions ADD COLUMN IF NOT EXISTS ip_hash TEXT`,
  `ALTER TABLE live_sessions ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`,
  // Keep only the keyed session fingerprint so a pruned live row cannot be
  // mistaken for a first visit when the same tab sends another heartbeat.
  `CREATE TABLE IF NOT EXISTS presence_visit_keys (
    session_hash TEXT PRIMARY KEY,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS live_sessions_expiry_idx ON live_sessions (last_seen)`,
  `CREATE INDEX IF NOT EXISTS live_sessions_service_active_idx ON live_sessions (service, last_seen) WHERE is_active = TRUE`,
  `CREATE INDEX IF NOT EXISTS live_sessions_ip_active_idx ON live_sessions (ip_hash, last_seen) WHERE is_active = TRUE`,
];

export function emptyPresenceSnapshot() {
  return {
    totalVisits: null,
    liveNow: 0,
    services: { devtools: 0, aichat: 0, chat: 0, cloudphone: 0 },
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
  const [metricResult, countsResult] = await Promise.all([
    client.query("SELECT total_count FROM site_metrics WHERE metric_key = $1", [VISIT_METRIC_KEY]),
    client.query(
      `SELECT COUNT(*)::bigint AS live_now,
        COUNT(*) FILTER (WHERE service = $1)::bigint AS devtools,
        COUNT(*) FILTER (WHERE service = $2)::bigint AS aichat,
        COUNT(*) FILTER (WHERE service = $3)::bigint AS chat,
        COUNT(*) FILTER (WHERE service = $4)::bigint AS cloudphone
       FROM live_sessions
       WHERE is_active = TRUE AND last_seen > NOW() - INTERVAL '45 seconds'`,
      SERVICE_COUNT_ORDER,
    ),
  ]);
  const counts = countsResult.rows?.[0] || {};
  return {
    totalVisits: countAsNumber(metricResult.rows?.[0]?.total_count ?? 0),
    liveNow: countAsNumber(counts.live_now),
    services: {
      devtools: countAsNumber(counts.devtools),
      aichat: countAsNumber(counts.aichat),
      chat: countAsNumber(counts.chat),
      cloudphone: countAsNumber(counts.cloudphone),
    },
  };
}

/** Read aggregate telemetry without creating or refreshing a visitor session. */
export async function readPresenceSnapshot({ env, trustedVercelProxy = false }, dependencies = {}) {
  const databaseConfig = presenceDatabaseConfig(env, trustedVercelProxy);
  if (!databaseConfig) throw new Error("Live telemetry is not configured.");
  const connect = dependencies.withClient || withDatabaseClient;
  const snapshot = await connect(databaseConfig.databaseEnv, async client => {
    await ensurePresenceSchema(client, databaseConfig.databaseUrl);
    return readSnapshot(client);
  });
  return { ...snapshot, observedAt: new Date((dependencies.now || Date.now)()).toISOString(), sessionWindowSeconds: PRESENCE_TTL_SECONDS };
}

async function commitWithSnapshot(client, status = 200, retryAfter = null) {
  const snapshot = await readSnapshot(client);
  await client.query("COMMIT");
  return { status, retryAfter, snapshot };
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

export async function recordPresenceWithClient(client, { sessionHash, ipHash, service, action = "heartbeat" }) {
  if (!PRESENCE_SERVICES_SET.has(service)) throw new TypeError("Invalid service.");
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
            "UPDATE live_sessions SET is_active = TRUE, service = $3 WHERE session_hash = $1 AND ip_hash = $2",
            [sessionHash, ipHash, service],
          );
        }
        const result = await commitWithSnapshot(client, 429, retryAfter);
        transactionOpen = false;
        return result;
      }
      await client.query(
        "UPDATE live_sessions SET service = $3, last_seen = NOW(), is_active = TRUE WHERE session_hash = $1 AND ip_hash = $2",
        [sessionHash, ipHash, service],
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
      `INSERT INTO live_sessions (session_hash, ip_hash, service, last_seen, is_active)
       VALUES ($1, $2, $3, NOW(), TRUE)
       ON CONFLICT (session_hash) DO NOTHING
       RETURNING session_hash`,
      [sessionHash, ipHash, service],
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
        "UPDATE live_sessions SET service = $3, last_seen = NOW(), is_active = TRUE WHERE session_hash = $1 AND ip_hash = $2",
        [sessionHash, ipHash, service],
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
      return recordPresenceWithClient(client, { ...hashes, service, action });
    });
    const extraHeaders = result.retryAfter ? { ...headers, "retry-after": String(result.retryAfter) } : headers;
    return json(result.snapshot, result.status, extraHeaders);
  } catch {
    // Analytics is fail-soft: a missing or unreachable database never breaks a site route.
    return json(emptyPresenceSnapshot(), 200, headers);
  }
}
