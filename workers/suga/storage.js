import { Pool } from "pg";
import { getPostgresPoolRegistry } from "./postgres-pools.js";
import { AUTO_PINGER_DEFAULT_REGION, isAutoPingerUsServer, normalizeAutoPingerRegion } from "./regions.js";

const defaultPoolFactory = options => new Pool(options);

export const AUTO_PINGER_DATA_TABLE = '"AUTO_PINGER_DATA"';
// Kept as an alias for callers that describe these rows as monitors.
export const AUTO_PINGER_MONITOR_TABLE = AUTO_PINGER_DATA_TABLE;
export const AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT = 25;
export const AUTO_PINGER_MIN_INTERVAL_SECONDS = 30;
export const AUTO_PINGER_MAX_INTERVAL_SECONDS = 86_400;
export const AUTO_PINGER_MONITOR_SCHEMA_DDL = Object.freeze([
  `DO $$ BEGIN
    IF to_regclass('public."AUTO_PINGER_DATA"') IS NULL
       AND to_regclass('public.nish_auto_pinger_monitors') IS NOT NULL THEN
      ALTER TABLE public.nish_auto_pinger_monitors RENAME TO "AUTO_PINGER_DATA";
    END IF;
  END; $$`,
  `CREATE TABLE IF NOT EXISTS public.${AUTO_PINGER_DATA_TABLE} (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    target_url TEXT NOT NULL CHECK (char_length(target_url) BETWEEN 1 AND 2048),
    method TEXT NOT NULL CHECK (method IN ('GET','HEAD')),
    monitor_type TEXT NOT NULL DEFAULT 'http' CHECK (monitor_type IN ('http','keyword','icmp')),
    keyword TEXT CHECK (keyword IS NULL OR char_length(keyword) BETWEEN 1 AND 200),
    interval_seconds INTEGER NOT NULL CHECK (interval_seconds BETWEEN ${AUTO_PINGER_MIN_INTERVAL_SECONDS} AND ${AUTO_PINGER_MAX_INTERVAL_SECONDS}),
    ping_region TEXT NOT NULL DEFAULT '${AUTO_PINGER_DEFAULT_REGION}' CHECK (ping_region IN ('us','us-2','us-3')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    next_ping_at TIMESTAMPTZ,
    manual_ping_requested_at TIMESTAMPTZ,
    last_result TEXT CONSTRAINT auto_pinger_last_result_check CHECK (last_result IS NULL OR last_result IN (
      'http_response','http_error','keyword_match','keyword_missing','keyword_unverified',
      'icmp_response','icmp_timeout','icmp_error','icmp_unavailable','timeout','dns_error',
      'blocked_target','tls_error','connect_error','request_error')),
    last_status_code SMALLINT CHECK (last_status_code IS NULL OR last_status_code BETWEEN 100 AND 599),
    last_latency_ms INTEGER CHECK (last_latency_ms IS NULL OR last_latency_ms BETWEEN 0 AND 300000),
    last_checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE public.${AUTO_PINGER_DATA_TABLE} ADD COLUMN IF NOT EXISTS ping_region TEXT NOT NULL DEFAULT '${AUTO_PINGER_DEFAULT_REGION}' CHECK (ping_region IN ('us','us-2','us-3'))`,
  `ALTER TABLE public.${AUTO_PINGER_DATA_TABLE} ADD COLUMN IF NOT EXISTS monitor_type TEXT NOT NULL DEFAULT 'http' CHECK (monitor_type IN ('http','keyword','icmp'))`,
  `ALTER TABLE public.${AUTO_PINGER_DATA_TABLE} ADD COLUMN IF NOT EXISTS keyword TEXT CHECK (keyword IS NULL OR char_length(keyword) BETWEEN 1 AND 200)`,
  `ALTER TABLE public.${AUTO_PINGER_DATA_TABLE} ADD COLUMN IF NOT EXISTS manual_ping_requested_at TIMESTAMPTZ`,
  `DO $$ DECLARE item RECORD; BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.${AUTO_PINGER_DATA_TABLE}'::regclass AND conname='auto_pinger_last_result_check_v3') THEN
      FOR item IN SELECT c.conname FROM pg_constraint c
        WHERE c.conrelid='public.${AUTO_PINGER_DATA_TABLE}'::regclass AND c.contype='c'
          AND EXISTS (SELECT 1 FROM unnest(c.conkey) AS keynum(attnum)
            JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=keynum.attnum WHERE a.attname='last_result')
      LOOP EXECUTE format('ALTER TABLE public.${AUTO_PINGER_DATA_TABLE} DROP CONSTRAINT %I',item.conname); END LOOP;
      UPDATE public.${AUTO_PINGER_DATA_TABLE}
      SET last_result='request_error'
      WHERE last_result IN ('proxy_unavailable','proxy_error','proxy_unsupported');
      ALTER TABLE public.${AUTO_PINGER_DATA_TABLE} ADD CONSTRAINT auto_pinger_last_result_check_v3 CHECK (last_result IS NULL OR last_result IN (
        'http_response','http_error','keyword_match','keyword_missing','keyword_unverified',
        'icmp_response','icmp_timeout','icmp_error','icmp_unavailable','timeout','dns_error',
        'blocked_target','tls_error','connect_error','request_error'));
    END IF;
  END; $$`,
  `CREATE INDEX IF NOT EXISTS nish_auto_pinger_owner_created_idx ON public.${AUTO_PINGER_DATA_TABLE}(user_id,created_at DESC,id DESC)`,
  `CREATE INDEX IF NOT EXISTS nish_auto_pinger_due_idx ON public.${AUTO_PINGER_DATA_TABLE}(next_ping_at,id) WHERE next_ping_at IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS nish_auto_pinger_region_due_idx ON public.${AUTO_PINGER_DATA_TABLE}(ping_region,next_ping_at,id) WHERE next_ping_at IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS public."AUTO_PINGER_SCHEMA_MIGRATIONS" (
    migration_key TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `WITH migration AS (
    INSERT INTO public."AUTO_PINGER_SCHEMA_MIGRATIONS" (migration_key)
    VALUES ('us-only-server-ids-v1')
    ON CONFLICT DO NOTHING
    RETURNING migration_key
  )
  UPDATE public.${AUTO_PINGER_DATA_TABLE}
  SET ping_region='us',
      updated_at=now()
  WHERE ping_region NOT IN ('us','us-2','us-3')
    AND EXISTS (SELECT 1 FROM migration)`,
  `DO $$ DECLARE item RECORD; BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.${AUTO_PINGER_DATA_TABLE}'::regclass AND conname='auto_pinger_server_region_check_v1') THEN
      FOR item IN SELECT c.conname FROM pg_constraint c
        WHERE c.conrelid='public.${AUTO_PINGER_DATA_TABLE}'::regclass AND c.contype='c'
          AND EXISTS (SELECT 1 FROM unnest(c.conkey) AS keynum(attnum)
            JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=keynum.attnum WHERE a.attname='ping_region')
      LOOP EXECUTE format('ALTER TABLE public.${AUTO_PINGER_DATA_TABLE} DROP CONSTRAINT %I',item.conname); END LOOP;
      ALTER TABLE public.${AUTO_PINGER_DATA_TABLE} ADD CONSTRAINT auto_pinger_server_region_check_v1 CHECK (ping_region IN ('us','us-2','us-3'));
    END IF;
  END; $$`,
]);

const ACCOUNT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONITOR_ID_RE = ACCOUNT_ID_RE;
// 53100 is PostgreSQL's disk_full SQLSTATE. Other class-53 codes are not
// storage exhaustion; in particular 53300 means too_many_connections.
const STORAGE_CAPACITY_CODES = new Set(["53100"]);
const CONNECTION_CODES = new Set([
  "08000", "08001", "08003", "08006", "53300", "57P01", "57P02", "57P03",
  "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
]);
const PUBLIC_MONITOR_COLUMNS = `id,user_id,target_url,method,monitor_type,keyword,interval_seconds,ping_region,enabled,next_ping_at,
  last_result,last_status_code,last_latency_ms,last_checked_at,created_at,updated_at`;
const RESULT_TYPES = new Set([
  "http_response", "http_error", "keyword_match", "keyword_missing", "keyword_unverified",
  "icmp_response", "icmp_timeout", "icmp_error", "icmp_unavailable",
  "timeout", "dns_error", "blocked_target", "tls_error", "connect_error", "request_error",
]);
const MONITOR_TYPES = new Set(["http", "keyword", "icmp"]);
const MAX_KEYWORD_CHARS = 200;
const API_READ_ATTEMPTS = 2;
const API_READ_RETRY_DELAY_MS = 250;
const AUTO_PINGER_SCHEMA_ADVISORY_LOCK_KEY = "nish-auto-pinger-schema:v1";

function autoPingerError(code, message = "Auto Pinger storage is temporarily unavailable.") {
  return Object.assign(new Error(message), { name: "AutoPingerStorageError", code });
}

function safePostgresUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 8_192) return "";
  try {
    const parsed = new URL(raw);
    if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname || parsed.username.length > 256 || parsed.password.length > 1_024) return "";
    return raw;
  } catch { return ""; }
}

/** Return the same Aiven PostgreSQL target used by account creation. */
export function discoverAutoPingerDatabase(env = {}) {
  const key = String(env?.AIVEN_DATABASE_URL || "").trim() ? "AIVEN_DATABASE_URL" : "DATABASE_URL";
  const connectionString = safePostgresUrl(env?.[key] || "");
  return connectionString ? Object.freeze({ key, connectionString }) : null;
}

function databaseTarget(value) {
  const connectionString = safePostgresUrl(value?.connectionString);
  if (!connectionString) throw autoPingerError("AUTOPINGER_INVALID_DATABASE_CONFIGURATION");
  return { key: String(value?.key || "AIVEN_DATABASE_URL"), connectionString };
}

function isStorageCapacityError(error) {
  const code = String(error?.code || "").toUpperCase();
  if (STORAGE_CAPACITY_CODES.has(code)) return true;
  if (CONNECTION_CODES.has(code) || /^08[A-Z0-9]{3}$/.test(code) || /^ECONN/.test(code)) return false;
  const message = String(error?.message || "").toLowerCase();
  return [
    "database is full", "database storage full", "database storage limit", "disk full", "disk quota",
    "no space left on device", "out of disk space", "out of storage", "storage limit", "storage quota",
    "storage capacity exceeded",
  ].some(term => message.includes(term));
}

function isConnectionCapacityError(error) {
  const code = String(error?.code || "").toUpperCase();
  if (code === "53300") return true;
  const message = String(error?.message || "").toLowerCase();
  return [
    "too many connections", "too many clients", "remaining connection slots are reserved", "connection limit exceeded",
  ].some(term => message.includes(term));
}

export function isAutoPingerConnectionError(error) {
  const code = String(error?.code || "").toUpperCase();
  if (CONNECTION_CODES.has(code) || /^08[A-Z0-9]{3}$/.test(code) || /^ECONN/.test(code)) return true;
  const message = String(error?.message || "").toLowerCase();
  return [
    "connection terminated", "connection timeout", "server closed the connection", "socket hang up", "timed out", "broken pipe",
    "getaddrinfo enotfound", "getaddrinfo eai_again", "name or service not known", "temporary failure in name resolution",
    "dns lookup failed", "cannot connect to the specified address", "connection refused", "network is unreachable",
    "host is unreachable", "too many connections", "too many clients", "remaining connection slots are reserved",
    "connection limit exceeded",
  ].some(term => message.includes(term));
}

function safeLogError(logger, event, error, attempt = null) {
  const fields = {
    event,
    name: String(error?.name || "Error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48),
    code: String(error?.code || "unknown").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 36) || "unknown",
    ...(Number.isSafeInteger(attempt) && attempt > 0 ? { attempt } : {}),
  };
  try { logger?.warn?.(`[suga storage] ${JSON.stringify(fields)}`); } catch { /* Diagnostics never change retry or work outcomes. */ }
}

const AUTO_PINGER_POOL_MAX_CONNECTIONS_PER_PROCESS = 1;
const AUTO_PINGER_WORKER_IDLE_TIMEOUT_MS = 30_000;
const AUTO_PINGER_WORKER_MAX_LIFETIME_SECONDS = 5 * 60 * 60;

function poolOptions(connectionString, applicationName, worker = false) {
  let normalized = connectionString;
  let ssl;
  try {
    const url = new URL(connectionString);
    const mode = String(url.searchParams.get("sslmode") || "").toLowerCase();
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const localHost = host === "localhost" || host === "::1" || /^127\./.test(host);
    if (mode) {
      url.searchParams.delete("sslmode");
      normalized = url.toString();
      if (mode === "disable") {
        if (!localHost) throw new Error("remote database connections require SSL");
        ssl = false;
      } else if (["require", "prefer", "allow"].includes(mode)) ssl = { rejectUnauthorized: false };
      else if (["verify-ca", "verify-full"].includes(mode)) ssl = { rejectUnauthorized: true };
      else throw new Error("unsupported ssl mode");
    } else if (!localHost) {
      ssl = { rejectUnauthorized: true };
    }
  } catch (error) {
    if (error?.message === "unsupported ssl mode" || error?.message === "remote database connections require SSL") {
      throw autoPingerError("AUTOPINGER_INVALID_DATABASE_CONFIGURATION");
    }
  }
  return {
    connectionString: normalized,
    ...(ssl === false ? { ssl: false } : ssl ? { ssl } : {}),
    // The combined Render service starts three worker processes, each with one
    // client maximum: at most three long-lived Auto Pinger sockets, not 15 per
    // child. Other application runtimes have their own independently capped pools.
    max: AUTO_PINGER_POOL_MAX_CONNECTIONS_PER_PROCESS,
    ...(worker ? {
      // Close stale idle sockets after a quiet period. pg-pool only removes idle
      // clients; checked-out queries and result saves finish before lifetime rotation.
      idleTimeoutMillis: AUTO_PINGER_WORKER_IDLE_TIMEOUT_MS,
      maxLifetimeSeconds: AUTO_PINGER_WORKER_MAX_LIFETIME_SECONDS,
    } : {
      // Serverless API pools should not retain sockets across warm requests longer
      // than necessary; the Suga worker uses a separate long-lived pool below.
      idleTimeoutMillis: 5_000,
    }),
    connectionTimeoutMillis: worker ? 5_000 : 10_000,
    query_timeout: worker ? 8_000 : 12_000,
    // Keep PostgreSQL from retaining an idle socket if the process is suspended
    // before pg-pool's local idle timer can run. This does not terminate active queries.
    options: worker ? "-c idle_session_timeout=60s" : "-c idle_session_timeout=30s",
    application_name: applicationName,
    allowExitOnIdle: true,
  };
}

function assertAccountId(value) {
  const accountId = String(value || "").trim();
  if (!ACCOUNT_ID_RE.test(accountId)) throw autoPingerError("AUTOPINGER_INVALID_ACCOUNT");
  return accountId;
}

function assertMonitorId(value) {
  const monitorId = String(value || "").trim();
  return MONITOR_ID_RE.test(monitorId) ? monitorId : "";
}

function normalizeUsServerRegion(value) {
  const region = normalizeAutoPingerRegion(value);
  return isAutoPingerUsServer(region) ? region : "";
}

function dateValue(value) {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function publicMonitorRecord(row) {
  if (!row) return null;
  const rawType = String(row.monitor_type ?? row.monitorType ?? "http").toLowerCase();
  const monitorType = MONITOR_TYPES.has(rawType) ? rawType : "http";
  return {
    id: String(row.id || ""),
    targetUrl: String(row.target_url ?? row.targetUrl ?? ""),
    monitorType,
    method: monitorType === "icmp" ? "ICMP" : String(row.method || "GET"),
    keyword: monitorType === "keyword" ? String(row.keyword ?? "") : null,
    intervalSeconds: Number(row.interval_seconds ?? row.intervalSeconds) || 30,
    serverRegion: normalizeUsServerRegion(row.ping_region ?? row.serverRegion) || AUTO_PINGER_DEFAULT_REGION,
    enabled: row.enabled !== false,
    nextPingAt: dateValue(row.next_ping_at ?? row.nextPingAt),
    lastResult: row.last_result ?? row.lastResult ?? null,
    lastStatusCode: row.last_status_code == null && row.lastStatusCode == null ? null : Number(row.last_status_code ?? row.lastStatusCode),
    lastLatencyMs: row.last_latency_ms == null && row.lastLatencyMs == null ? null : Number(row.last_latency_ms ?? row.lastLatencyMs),
    lastCheckedAt: dateValue(row.last_checked_at ?? row.lastCheckedAt),
    createdAt: dateValue(row.created_at ?? row.createdAt),
    updatedAt: dateValue(row.updated_at ?? row.updatedAt),
  };
}

/** Build the same PostgreSQL repository for Cloudflare Pages Functions and Suga. */
export function createAutoPingerStore({ poolFactory = defaultPoolFactory, logger = console } = {}) {
  const localPools = new Map();
  const ownedPools = new Set();
  const schemaRuns = new Map();

  function poolRegistry(worker = false) {
    // API pools share the serverless isolate registry with account/auth queries.
    // Each scheduler process owns its own worker pool; its process itself is the
    // isolation boundary for the one long-lived Suga client.
    if (worker || poolFactory !== defaultPoolFactory) return localPools;
    return getPostgresPoolRegistry("server");
  }

  function poolFor(database, worker = false) {
    const target = databaseTarget(database);
    const registry = poolRegistry(worker);
    if (registry.has(target.connectionString)) return registry.get(target.connectionString);
    const instance = poolFactory(poolOptions(target.connectionString, worker ? "nish-suga-autopinger" : "nish-autopinger-api", worker));
    instance?.on?.("error", error => safeLogError(logger, "idle-pool-error", error));
    registry.set(target.connectionString, instance);
    if (worker || poolFactory !== defaultPoolFactory) ownedPools.add({ registry, key: target.connectionString, pool: instance });
    return instance;
  }

  async function resetPool(database, worker = false) {
    const key = databaseTarget(database).connectionString;
    const registry = poolRegistry(worker);
    const previous = registry.get(key);
    if (!previous) return;
    registry.delete(key);
    for (const owned of ownedPools) if (owned.registry === registry && owned.key === key) ownedPools.delete(owned);
    try { await previous.end?.(); } catch { /* A failed connection is already unusable. */ }
  }

  function connectionRetryDelay(error, attempt = 0) {
    const baseMs = String(error?.code || "").toUpperCase() === "53300" ? 750 : API_READ_RETRY_DELAY_MS;
    const exponentialMs = Math.min(2_000, baseMs * (2 ** Math.max(0, attempt)));
    // Small per-process jitter prevents the three Render workers from reopening
    // together after a shared DNS or connection-capacity interruption.
    const randomValue = Number(Math.random());
    const jitterMs = Number.isFinite(randomValue) && randomValue >= 0 && randomValue <= 1
      ? Math.floor(exponentialMs * 0.2 * randomValue)
      : 0;
    return Math.min(2_000, exponentialMs + jitterMs);
  }

  async function connectClient(database, worker = false, retryConnect = true) {
    const attempts = retryConnect ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try { return await poolFor(database, worker).connect(); }
      catch (error) {
        if (!isAutoPingerConnectionError(error)
            || attempt + 1 >= attempts
            || (worker && isConnectionCapacityError(error))) throw error;
        safeLogError(logger, worker ? "database-worker-connect-retry" : "database-connect-retry", error, attempt + 1);
        await resetPool(database, worker);
        await new Promise(resolve => setTimeout(resolve, connectionRetryDelay(error, attempt)));
      }
    }
    throw autoPingerError("AUTOPINGER_DATABASE_UNAVAILABLE");
  }

  // Only idempotent reads and schema bootstrap use this recovery path. Mutations
  // must not be replayed after a disconnect because the database may have committed.
  async function retryIdempotentApiOperation(database, operation, retryEvent = "database-read-retry") {
    for (let attempt = 0; attempt < API_READ_ATTEMPTS; attempt++) {
      try { return await operation(); }
      catch (error) {
        if (!isAutoPingerConnectionError(error) || attempt + 1 >= API_READ_ATTEMPTS) throw error;
        safeLogError(logger, retryEvent, error, attempt + 1);
        await resetPool(database);
        await new Promise(resolve => setTimeout(resolve, connectionRetryDelay(error, attempt)));
      }
    }
  }

  async function prepareSchema(database, worker = false) {
    const target = databaseTarget(database);
    const key = `${worker ? "worker" : "api"}:${target.connectionString}`;
    if (schemaRuns.has(key)) return schemaRuns.get(key);
    const task = (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        let client;
        let inTransaction = false;
        let releaseError;
        try {
          client = await connectClient(target, worker, false);
          // Every Suga region and each cold Vercel instance can bootstrap the same
          // shared Aiven schema at once. Keep the lock and DDL on one transaction so
          // catalog migrations cannot race across those processes.
          await client.query("BEGIN");
          inTransaction = true;
          await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [AUTO_PINGER_SCHEMA_ADVISORY_LOCK_KEY]);
          for (const statement of AUTO_PINGER_MONITOR_SCHEMA_DDL) await client.query(statement);
          await client.query("COMMIT");
          inTransaction = false;
          return;
        } catch (error) {
          if (isAutoPingerConnectionError(error)) releaseError = error;
          if (inTransaction) await client.query("ROLLBACK").catch(() => {});
          if (!isAutoPingerConnectionError(error)
              || attempt > 0
              || (worker && isConnectionCapacityError(error))) throw error;
          safeLogError(logger, worker ? "database-worker-schema-retry" : "database-schema-retry", error, attempt + 1);
          client?.release(releaseError);
          client = null;
          await resetPool(target, worker);
          await new Promise(resolve => setTimeout(resolve, connectionRetryDelay(error, attempt)));
        } finally {
          client?.release(releaseError);
        }
      }
    })();
    schemaRuns.set(key, task);
    try { await task; }
    catch (error) {
      if (schemaRuns.get(key) === task) schemaRuns.delete(key);
      throw error;
    }
  }

  function requiredDatabase(env = {}) {
    const database = discoverAutoPingerDatabase(env);
    if (!database) throw autoPingerError("AUTOPINGER_DATABASE_UNAVAILABLE");
    return database;
  }

  async function listMonitors(accountId, env = {}) {
    const owner = assertAccountId(accountId);
    const database = requiredDatabase(env);
    try {
      return await retryIdempotentApiOperation(database, async () => {
        await prepareSchema(database);
        const { rows } = await poolFor(database).query(
          `SELECT ${PUBLIC_MONITOR_COLUMNS} FROM public.${AUTO_PINGER_DATA_TABLE} WHERE user_id=$1 ORDER BY created_at DESC,id DESC`, [owner]);
        return rows.map(publicMonitorRecord);
      });
    } catch (error) {
      safeLogError(logger, "database-read-failed", error);
      throw autoPingerError("AUTOPINGER_READ_UNAVAILABLE");
    }
  }

  async function createMonitor(accountId, input, env = {}) {
    const owner = assertAccountId(accountId);
    const monitorType = String(input?.monitorType || "http").toLowerCase();
    const keyword = monitorType === "keyword" ? String(input?.keyword || "").trim() : null;
    const validKeyword = typeof keyword === "string" && keyword.length > 0 && keyword.length <= MAX_KEYWORD_CHARS
      && ![...keyword].some(char => { const code = char.charCodeAt(0); return code < 32 || code === 127; });
    const method = monitorType === "icmp" || monitorType === "keyword" ? "GET" : String(input?.method || "GET").toUpperCase();
    if (!MONITOR_TYPES.has(monitorType)) throw autoPingerError("AUTOPINGER_INVALID_MONITOR_TYPE");
    if ((monitorType === "keyword" && !validKeyword) || (monitorType !== "keyword" && input?.keyword != null && String(input.keyword).trim())) {
      throw autoPingerError("AUTOPINGER_INVALID_KEYWORD");
    }
    if (monitorType === "http" && !["GET", "HEAD"].includes(method)) throw autoPingerError("AUTOPINGER_INVALID_METHOD");
    const pingRegion = normalizeUsServerRegion(input?.serverRegion ?? input?.pingRegion ?? AUTO_PINGER_DEFAULT_REGION);
    if (!pingRegion) throw autoPingerError("AUTOPINGER_INVALID_REGION");
    const database = requiredDatabase(env);
    try {
      // Schema statements are idempotent, so recover a transient connection loss
      // during cold-start bootstrap without replaying the monitor INSERT.
      await retryIdempotentApiOperation(database, () => prepareSchema(database), "database-schema-retry");
      const client = await poolFor(database).connect();
      let transaction = false;
      let releaseError;
      try {
        await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        transaction = true;
        // Acquire this owner-scoped lock in its own statement. The following count
        // therefore gets a fresh READ COMMITTED snapshot after any wait, so two
        // concurrent creates cannot both pass the monitor cap.
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`nish-auto-pinger-monitor:${owner.toLowerCase()}`]);
        const { rows } = await client.query(
          `WITH owned AS (
             SELECT count(*)::integer AS monitor_count
             FROM public.${AUTO_PINGER_DATA_TABLE}
             WHERE user_id=$1
           )
           INSERT INTO public.${AUTO_PINGER_DATA_TABLE}
            (user_id,target_url,method,interval_seconds,ping_region,monitor_type,keyword,enabled,next_ping_at)
           SELECT $1,$2,$3,$4,$5,$6,$7,TRUE,now() + interval '10 seconds' + random() * interval '20 seconds'
           FROM owned WHERE monitor_count < $8
           RETURNING ${PUBLIC_MONITOR_COLUMNS}`,
          [owner, input.targetUrl, method, input.intervalSeconds, pingRegion, monitorType, keyword, AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT]);
        if (!rows[0]) throw autoPingerError("AUTOPINGER_MONITOR_LIMIT");
        await client.query("COMMIT");
        transaction = false;
        return publicMonitorRecord(rows[0]);
      } catch (error) {
        if (isAutoPingerConnectionError(error)) releaseError = error;
        if (transaction) await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release(releaseError);
      }
    } catch (error) {
      if (error?.code === "AUTOPINGER_MONITOR_LIMIT" || error?.code === "AUTOPINGER_INVALID_REGION") throw error;
      safeLogError(logger, "database-write-failed", error);
      if (isStorageCapacityError(error)) throw autoPingerError("AUTOPINGER_STORAGE_FULL");
      throw autoPingerError("AUTOPINGER_WRITE_UNAVAILABLE");
    }
  }

  async function findMonitor(accountId, monitorId, env = {}) {
    const owner = assertAccountId(accountId);
    const id = assertMonitorId(monitorId);
    if (!id) return null;
    const database = requiredDatabase(env);
    try {
      return await retryIdempotentApiOperation(database, async () => {
        await prepareSchema(database);
        const { rows } = await poolFor(database).query(
          `SELECT ${PUBLIC_MONITOR_COLUMNS} FROM public.${AUTO_PINGER_DATA_TABLE} WHERE user_id=$1 AND id=$2 LIMIT 1`, [owner, id]);
        return rows[0] ? publicMonitorRecord(rows[0]) : null;
      });
    } catch (error) {
      safeLogError(logger, "database-lookup-failed", error);
      throw autoPingerError("AUTOPINGER_READ_UNAVAILABLE");
    }
  }

  async function updateMonitor(accountId, monitorId, input, env = {}) {
    const owner = assertAccountId(accountId);
    const id = assertMonitorId(monitorId);
    if (!id) return null;
    const pingRegion = input?.serverRegion === undefined ? null : normalizeUsServerRegion(input.serverRegion);
    if (input?.serverRegion !== undefined && !pingRegion) throw autoPingerError("AUTOPINGER_INVALID_REGION");
    const monitorType = input?.monitorType === undefined ? null : String(input.monitorType).toLowerCase();
    if (monitorType !== null && !MONITOR_TYPES.has(monitorType)) throw autoPingerError("AUTOPINGER_INVALID_MONITOR_TYPE");
    const keyword = input?.keyword === undefined ? null : input.keyword == null ? null : String(input.keyword).trim();
    if (keyword && (keyword.length > MAX_KEYWORD_CHARS || [...keyword].some(char => { const code = char.charCodeAt(0); return code < 32 || code === 127; }))) throw autoPingerError("AUTOPINGER_INVALID_KEYWORD");
    if (monitorType === "keyword" && input?.keyword !== undefined && !keyword) throw autoPingerError("AUTOPINGER_INVALID_KEYWORD");
    if (monitorType && monitorType !== "keyword" && keyword) throw autoPingerError("AUTOPINGER_INVALID_KEYWORD");
    const method = monitorType && monitorType !== "http" ? "GET" : input?.method ?? null;
    if (method !== null && !["GET", "HEAD"].includes(String(method).toUpperCase())) throw autoPingerError("AUTOPINGER_INVALID_METHOD");
    const database = requiredDatabase(env);
    try {
      await prepareSchema(database);
      const { rows } = await poolFor(database).query(
        `UPDATE public.${AUTO_PINGER_DATA_TABLE}
         SET target_url=COALESCE($3,target_url),
             monitor_type=COALESCE($8::text,monitor_type),
             method=CASE WHEN COALESCE($8::text,monitor_type) IN ('keyword','icmp') THEN 'GET' ELSE COALESCE($4,method) END,
             keyword=CASE WHEN $9::boolean THEN $10::text ELSE keyword END,
             interval_seconds=COALESCE($5,interval_seconds),
             enabled=COALESCE($6,enabled),
             ping_region=COALESCE($7,ping_region),
             next_ping_at=CASE
               WHEN $6::boolean IS TRUE THEN now()
               WHEN $6::boolean IS FALSE THEN NULL
               WHEN ($3::text IS NOT NULL OR $4::text IS NOT NULL OR $5::integer IS NOT NULL OR $7::text IS NOT NULL OR $8::text IS NOT NULL OR $9::boolean IS TRUE) THEN CASE WHEN enabled THEN now() ELSE next_ping_at END
               ELSE next_ping_at
             END,
             updated_at=now()
         WHERE user_id=$1 AND id=$2 RETURNING ${PUBLIC_MONITOR_COLUMNS}`,
        [owner, id, input.targetUrl ?? null, method, input.intervalSeconds ?? null, input.enabled ?? null, pingRegion, monitorType, input.keyword !== undefined, keyword]);
      return rows[0] ? publicMonitorRecord(rows[0]) : null;
    } catch (error) {
      safeLogError(logger, "database-update-failed", error);
      if (isStorageCapacityError(error)) throw autoPingerError("AUTOPINGER_STORAGE_FULL");
      throw autoPingerError("AUTOPINGER_WRITE_UNAVAILABLE");
    }
  }

  async function deleteMonitor(accountId, monitorId, env = {}) {
    const owner = assertAccountId(accountId);
    const id = assertMonitorId(monitorId);
    if (!id) return false;
    const database = requiredDatabase(env);
    try {
      await prepareSchema(database);
      const { rows } = await poolFor(database).query(
        `DELETE FROM public.${AUTO_PINGER_DATA_TABLE} WHERE user_id=$1 AND id=$2 RETURNING id`, [owner, id]);
      return Boolean(rows[0]);
    } catch (error) {
      safeLogError(logger, "database-delete-failed", error);
      throw autoPingerError("AUTOPINGER_WRITE_UNAVAILABLE");
    }
  }

  async function requestImmediatePing(accountId, monitorId, env = {}) {
    const owner = assertAccountId(accountId);
    const id = assertMonitorId(monitorId);
    if (!id) return false;
    const database = requiredDatabase(env);
    try {
      await prepareSchema(database);
      const { rows } = await poolFor(database).query(
        `UPDATE public.${AUTO_PINGER_DATA_TABLE}
         SET next_ping_at=now(),updated_at=now(),manual_ping_requested_at=now()
         WHERE user_id=$1 AND id=$2
           AND enabled IS TRUE
           AND (manual_ping_requested_at IS NULL OR manual_ping_requested_at <= now() - interval_seconds * interval '1 second')
           AND (last_checked_at IS NULL OR last_checked_at <= now() - interval_seconds * interval '1 second')
         RETURNING id`,
        [owner, id]);
      if (rows[0]) return true;
      const existing = await poolFor(database).query(
        `SELECT enabled FROM public.${AUTO_PINGER_DATA_TABLE} WHERE user_id=$1 AND id=$2 LIMIT 1`, [owner, id]);
      if (existing.rows[0]?.enabled === false) throw autoPingerError("AUTOPINGER_MONITOR_DISABLED");
      if (existing.rows[0]) throw autoPingerError("AUTOPINGER_PING_COOLDOWN");
      return false;
    } catch (error) {
      if (["AUTOPINGER_MONITOR_DISABLED", "AUTOPINGER_PING_COOLDOWN"].includes(error?.code)) throw error;
      safeLogError(logger, "database-ping-queue-failed", error);
      throw autoPingerError("AUTOPINGER_WRITE_UNAVAILABLE");
    }
  }

  async function claimDueMonitors(databaseValue, limit = 50, options = {}) {
    const database = databaseTarget(databaseValue);
    const batchLimit = Math.min(200, Math.max(1, Math.floor(Number(limit) || 1)));
    const configuredRegions = Array.isArray(options.regions)
      ? [...new Set(options.regions.map(normalizeUsServerRegion).filter(Boolean))].slice(0, 3)
      : [];
    const pingRegions = configuredRegions.length
      ? configuredRegions
      : [normalizeUsServerRegion(options.region ?? AUTO_PINGER_DEFAULT_REGION)].filter(Boolean);
    if (!pingRegions.length) throw autoPingerError("AUTOPINGER_INVALID_REGION");
    const regionCondition = pingRegions.length === 1 ? "ping_region=$1" : "ping_region=ANY($1::text[])";
    const regionParameter = pingRegions.length === 1 ? pingRegions[0] : pingRegions;
    const nowMs = Number(options.now ?? Date.now());
    const nowDate = new Date(nowMs);
    if (!Number.isFinite(nowDate.getTime())) throw autoPingerError("AUTOPINGER_INVALID_SCHEDULER_TIME");
    const jitter = Math.min(0.5, Math.max(0, Number(options.jitterFraction) || 0));
    const random = typeof options.random === "function" ? options.random : Math.random;
    await prepareSchema(database, true);
    const client = await connectClient(database, true);
    let transaction = false;
    let releaseError;
    try {
      await client.query("BEGIN");
      transaction = true;
      const { rows } = await client.query(
        `SELECT id,user_id,target_url,method,monitor_type,keyword,interval_seconds,ping_region,enabled
         FROM public.${AUTO_PINGER_DATA_TABLE}
         WHERE ${regionCondition} AND enabled IS TRUE
           AND next_ping_at IS NOT NULL AND next_ping_at <= $2
         ORDER BY next_ping_at,id LIMIT $3 FOR UPDATE SKIP LOCKED`, [regionParameter, nowDate, batchLimit]);
      const claimed = [];
      for (const row of rows) {
        const intervalSeconds = Math.max(AUTO_PINGER_MIN_INTERVAL_SECONDS, Number(row.interval_seconds) || AUTO_PINGER_MIN_INTERVAL_SECONDS);
        const jittered = intervalSeconds * (1 + ((Math.min(1, Math.max(0, Number(random()) || 0)) * 2 - 1) * jitter));
        const nextPingAt = row.enabled === false ? null : new Date(nowMs + Math.max(AUTO_PINGER_MIN_INTERVAL_SECONDS, Math.round(jittered)) * 1_000);
        await client.query(
          `UPDATE public.${AUTO_PINGER_DATA_TABLE} SET next_ping_at=$2,updated_at=now() WHERE id=$1`,
          [row.id, nextPingAt]);
        claimed.push({
          id: String(row.id),
          userId: String(row.user_id),
          targetUrl: String(row.target_url),
          monitorType: MONITOR_TYPES.has(String(row.monitor_type || "http").toLowerCase()) ? String(row.monitor_type || "http").toLowerCase() : "http",
          keyword: row.keyword == null ? null : String(row.keyword),
          method: String(row.method || "GET"),
          intervalSeconds,
          serverRegion: normalizeUsServerRegion(row.ping_region) || AUTO_PINGER_DEFAULT_REGION,
          enabled: row.enabled !== false,
        });
      }
      await client.query("COMMIT");
      transaction = false;
      return claimed;
    } catch (error) {
      if (isAutoPingerConnectionError(error)) releaseError = error;
      if (transaction) await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(releaseError); }
  }

  async function recordPingResult(databaseValue, monitorId, result) {
    const database = databaseTarget(databaseValue);
    const id = assertMonitorId(monitorId);
    const resultName = String(result?.result || "");
    if (!id || !RESULT_TYPES.has(resultName)) return false;
    const statusCode = Number.isInteger(result.statusCode) && result.statusCode >= 100 && result.statusCode <= 599 ? result.statusCode : null;
    const latencyMs = result.latencyMs == null ? null : Number.isFinite(Number(result.latencyMs)) ? Math.min(300_000, Math.max(0, Math.round(Number(result.latencyMs)))) : null;
    const checkedAt = new Date(result.checkedAt || Date.now());
    if (!Number.isFinite(checkedAt.getTime())) return false;
    const { rows } = await poolFor(database, true).query(
      `UPDATE public.${AUTO_PINGER_DATA_TABLE}
       SET last_result=$2,last_status_code=$3,last_latency_ms=$4,last_checked_at=$5,updated_at=now()
       WHERE id=$1 RETURNING id`, [id, resultName, statusCode, latencyMs, checkedAt]);
    return Boolean(rows[0]);
  }

  async function scanDatabase(env = {}) {
    const database = discoverAutoPingerDatabase(env);
    if (!database) return { database: null, ok: false };
    try {
      await prepareSchema(database, true);
      return { database, ok: true };
    } catch (error) {
      safeLogError(logger, "database-scan-unavailable", error);
      return { database, ok: false };
    }
  }

  return Object.freeze({
    discoverDatabase: discoverAutoPingerDatabase,
    ensureDatabaseSchema: prepareSchema,
    listMonitors,
    createMonitor,
    findMonitor,
    updateMonitor,
    deleteMonitor,
    requestImmediatePing,
    claimDueMonitors,
    recordPingResult,
    scanDatabase,
    close: async () => {
      const closing = [...ownedPools];
      ownedPools.clear();
      await Promise.allSettled(closing.map(async ({ registry, key, pool }) => {
        if (registry.get(key) === pool) registry.delete(key);
        await pool.end?.();
      }));
    },
  });
}
