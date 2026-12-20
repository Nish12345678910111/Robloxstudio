import { Pool } from "pg";
import { AUTO_PINGER_DEFAULT_REGION, normalizeAutoPingerRegion } from "./regions.js";

export const AUTO_PINGER_MONITOR_TABLE = "nish_auto_pinger_monitors";
export const AUTO_PINGER_POINTER_TABLE = "nish_auto_pinger_account_shards";
export const AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT = 25;
export const AUTO_PINGER_MIN_INTERVAL_SECONDS = 30;
export const AUTO_PINGER_MAX_INTERVAL_SECONDS = 86_400;
export const AUTO_PINGER_DEFAULT_USAGE_THRESHOLD_PERCENT = 85;
export const AUTO_PINGER_DEFAULT_SHARD_LIMIT_BYTES = 450 * 1024 * 1024;
export const AUTO_PINGER_MONITOR_SCHEMA_DDL = Object.freeze([
  `CREATE TABLE IF NOT EXISTS public.${AUTO_PINGER_MONITOR_TABLE} (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    target_url TEXT NOT NULL CHECK (char_length(target_url) BETWEEN 1 AND 2048),
    method TEXT NOT NULL CHECK (method IN ('GET','HEAD')),
    interval_seconds INTEGER NOT NULL CHECK (interval_seconds BETWEEN ${AUTO_PINGER_MIN_INTERVAL_SECONDS} AND ${AUTO_PINGER_MAX_INTERVAL_SECONDS}),
    ping_region TEXT NOT NULL DEFAULT '${AUTO_PINGER_DEFAULT_REGION}' CHECK (ping_region ~ '^[a-z0-9][a-z0-9-]{0,31}$'),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    next_ping_at TIMESTAMPTZ,
    last_result TEXT CHECK (last_result IS NULL OR last_result IN ('http_response','http_error','timeout','dns_error','blocked_target','tls_error','connect_error','request_error')),
    last_status_code SMALLINT CHECK (last_status_code IS NULL OR last_status_code BETWEEN 100 AND 599),
    last_latency_ms INTEGER CHECK (last_latency_ms IS NULL OR last_latency_ms BETWEEN 0 AND 300000),
    last_checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE public.${AUTO_PINGER_MONITOR_TABLE} ADD COLUMN IF NOT EXISTS ping_region TEXT NOT NULL DEFAULT '${AUTO_PINGER_DEFAULT_REGION}' CHECK (ping_region ~ '^[a-z0-9][a-z0-9-]{0,31}$')`,
  `CREATE INDEX IF NOT EXISTS nish_auto_pinger_owner_created_idx ON public.${AUTO_PINGER_MONITOR_TABLE}(user_id,created_at DESC,id DESC)`,
  `CREATE INDEX IF NOT EXISTS nish_auto_pinger_due_idx ON public.${AUTO_PINGER_MONITOR_TABLE}(next_ping_at,id) WHERE next_ping_at IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS nish_auto_pinger_region_due_idx ON public.${AUTO_PINGER_MONITOR_TABLE}(ping_region,next_ping_at,id) WHERE next_ping_at IS NOT NULL`,
]);
export const AUTO_PINGER_POINTER_SCHEMA_DDL = `CREATE TABLE IF NOT EXISTS public.${AUTO_PINGER_POINTER_TABLE} (
  account_id UUID PRIMARY KEY,
  shard_key TEXT NOT NULL CHECK (char_length(shard_key) BETWEEN 1 AND 64),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

const ACCOUNT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONITOR_ID_RE = ACCOUNT_ID_RE;
const FALLBACK_CONNECTION_KEYS = Object.freeze([
  "POSTGRES_URL_NON_POOLING",
  "POSTGRES_URL",
  "NEON_DATABASE_URL_UNPOOLED",
  "NEON_DATABASE_URL",
  "VERCEL_POSTGRES_URL_NON_POOLING",
  "VERCEL_POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
]);
const CAPACITY_CODES = new Set(["53100", "53200", "53300", "53400", "54000"]);
const CONNECTION_CODES = new Set([
  "08000", "08001", "08003", "08006", "57P01", "57P02", "57P03",
  "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
]);
const PUBLIC_MONITOR_COLUMNS = `id,user_id,target_url,method,interval_seconds,ping_region,enabled,next_ping_at,
  last_result,last_status_code,last_latency_ms,last_checked_at,created_at,updated_at`;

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

function databaseFingerprint(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase().replace(/-pooler(?=\.)/g, "");
    const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
    return `${url.protocol}//${host}/${database}`;
  } catch { return ""; }
}

/** Discover numbered Auto Pinger shards first, then one usable Vercel/Neon SSL binding per unique database. */
export function discoverPingerShards(env = {}) {
  const explicit = Object.entries(env || {}).flatMap(([key, value]) => {
    const match = key.match(/^NEON_DATABASE_PINGER_([1-9]\d*)$/i);
    const rawUrl = safePostgresUrl(value);
    const index = Number(match?.[1]);
    return match && Number.isSafeInteger(index) && rawUrl
      ? [{ key, index, connectionString: rawUrl, explicit: true }]
      : [];
  }).sort((a, b) => a.index - b.index || a.key.localeCompare(b.key));

  const shards = [];
  const seen = new Set();
  const add = candidate => {
    const fingerprint = databaseFingerprint(candidate.connectionString);
    if (!fingerprint || seen.has(fingerprint)) return;
    seen.add(fingerprint);
    shards.push(candidate);
  };
  for (const shard of explicit) add(shard);

  const accountDatabase = safePostgresUrl(env?.AIVEN_DATABASE_URL || env?.DATABASE_URL || "");
  const accountFingerprint = accountDatabase ? databaseFingerprint(accountDatabase) : "";
  const nextIndex = explicit.reduce((maximum, item) => Math.max(maximum, item.index), 0) + 1;
  let fallbackIndex = nextIndex;
  for (const key of FALLBACK_CONNECTION_KEYS) {
    const connectionString = safePostgresUrl(env?.[key]);
    if (!connectionString || databaseFingerprint(connectionString) === accountFingerprint) continue;
    const before = shards.length;
    add({ key, index: fallbackIndex, connectionString, explicit: false });
    if (shards.length !== before) fallbackIndex++;
  }
  return shards;
}

export function orderPingerShards(shards, preferredKey = "") {
  if (!Array.isArray(shards) || !shards.length) return [];
  const start = shards.findIndex(shard => shard.key === preferredKey);
  if (start < 0) return [...shards];
  return [...shards.slice(start), ...shards.slice(0, start)];
}

export function usageConfigForShard(env = {}, shard = {}) {
  const numberedLimitValue = shard.explicit && Number.isSafeInteger(shard.index)
    ? env[`NEON_DATABASE_PINGER_MAX_STORAGE_BYTES_${shard.index}`]
    : undefined;
  const numberedLimit = String(numberedLimitValue ?? "").trim();
  const rawLimit = numberedLimit ? numberedLimit : env.NEON_DATABASE_PINGER_MAX_STORAGE_BYTES;
  const parsedLimit = Number(rawLimit);
  const maxBytes = Number.isSafeInteger(parsedLimit) && parsedLimit >= 1_048_576
    ? parsedLimit
    : AUTO_PINGER_DEFAULT_SHARD_LIMIT_BYTES;
  const parsedThreshold = Number(env.NEON_DATABASE_PINGER_USAGE_THRESHOLD_PERCENT);
  const thresholdPercent = Number.isFinite(parsedThreshold) && parsedThreshold >= 1 && parsedThreshold <= 99
    ? parsedThreshold
    : AUTO_PINGER_DEFAULT_USAGE_THRESHOLD_PERCENT;
  return { maxBytes, thresholdPercent, thresholdBytes: Math.floor(maxBytes * thresholdPercent / 100) };
}

export function isShardOverUsage(usageBytes, config) {
  const usage = Number(usageBytes);
  return !Number.isFinite(usage) || usage >= Number(config?.thresholdBytes);
}

export function isShardCapacityError(error) {
  const code = String(error?.code || "").toUpperCase();
  if (CAPACITY_CODES.has(code) || code === "AUTOPINGER_SHARD_THRESHOLD_REACHED") return true;
  const message = String(error?.message || "").toLowerCase();
  return ["quota", "storage limit", "database is full", "disk full", "capacity exceeded", "storage exceeded", "out of storage", "usage limit"].some(term => message.includes(term));
}

function isConnectionError(error) {
  const code = String(error?.code || "").toUpperCase();
  if (CONNECTION_CODES.has(code) || /^08[A-Z0-9]{3}$/.test(code) || /^ECONN/.test(code)) return true;
  const message = String(error?.message || "").toLowerCase();
  return ["connection terminated", "connection timeout", "server closed the connection", "socket hang up", "timed out", "broken pipe"].some(term => message.includes(term));
}

function safeLogError(logger, event, error, shardIndex = undefined) {
  const safe = {
    event,
    name: String(error?.name || "Error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48),
    code: String(error?.code || "unknown").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 36) || "unknown",
    ...(Number.isSafeInteger(shardIndex) ? { shardIndex } : {}),
  };
  logger?.warn?.("[suga storage]", safe);
}

function poolOptions(connectionString, applicationName) {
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
      } else if (["require", "prefer", "allow", "verify-ca", "verify-full"].includes(mode)) ssl = { rejectUnauthorized: true };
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
    max: 1,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 5_000,
    query_timeout: 8_000,
    options: "-c idle_session_timeout=30s",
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

function dateValue(value) {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function publicMonitorRecord(row) {
  if (!row) return null;
  return {
    id: String(row.id || ""),
    targetUrl: String(row.target_url ?? row.targetUrl ?? ""),
    method: String(row.method || "GET"),
    intervalSeconds: Number(row.interval_seconds ?? row.intervalSeconds) || AUTO_PINGER_MIN_INTERVAL_SECONDS,
    serverRegion: normalizeAutoPingerRegion(row.ping_region ?? row.serverRegion) || AUTO_PINGER_DEFAULT_REGION,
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

function mapConcurrent(values, concurrency, operation) {
  const items = Array.from(values || []);
  const output = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(items.length, Math.max(1, Number(concurrency) || 1));
  return Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      output[index] = await operation(items[index], index);
    }
  })).then(() => output);
}

/** The optional callbacks make routing/failover deterministic in tests without opening network sockets. */
export async function tryCreateAcrossShards({ shards, preferredKey = "", isOverThreshold = async () => false, write, logger = console }) {
  const ordered = orderPingerShards(shards, preferredKey);
  let lastError = null;
  let sawCapacity = false;
  for (const shard of ordered) {
    try {
      if (await isOverThreshold(shard)) {
        sawCapacity = true;
        lastError = autoPingerError("AUTOPINGER_SHARD_THRESHOLD_REACHED");
        continue;
      }
      return await write(shard);
    } catch (error) {
      lastError = error;
      sawCapacity ||= isShardCapacityError(error);
      // A full, quota-limited, or unreachable shard must never prevent trying
      // the next configured target. Other failures are also kept server-side.
      if (!isShardCapacityError(error) && !isConnectionError(error)) safeLogError(logger, "shard-write-skipped", error, shard.index);
    }
  }
  throw autoPingerError(sawCapacity || (lastError && isShardCapacityError(lastError))
    ? "AUTOPINGER_STORAGE_FULL"
    : "AUTOPINGER_NO_AVAILABLE_SHARD");
}

/** Build a small PostgreSQL repository shared by the API and the Suga process. */
export function createAutoPingerStore({ poolFactory = options => new Pool(options), logger = console } = {}) {
  const pools = new Map();
  const schemaRuns = new Map();
  const metadataSchemaRuns = new Map();

  function poolFor(connectionString, applicationName) {
    const safe = safePostgresUrl(connectionString);
    if (!safe) throw autoPingerError("AUTOPINGER_INVALID_DATABASE_CONFIGURATION");
    if (pools.has(safe)) return pools.get(safe);
    const instance = poolFactory(poolOptions(safe, applicationName));
    instance?.on?.("error", error => safeLogError(logger, "idle-pool-error", error));
    pools.set(safe, instance);
    return instance;
  }

  function shardPool(shard, worker = false) {
    return poolFor(shard?.connectionString, worker ? "nish-suga-autopinger" : "nish-autopinger-api");
  }

  function metadataPool(env = {}) {
    const url = safePostgresUrl(env?.AIVEN_DATABASE_URL || env?.DATABASE_URL || "");
    if (!url) throw autoPingerError("AUTOPINGER_METADATA_DATABASE_UNAVAILABLE");
    return poolFor(url, "nish-autopinger-account-pointers");
  }

  async function prepareSchema(cache, cacheKey, operation) {
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    const task = operation();
    cache.set(cacheKey, task);
    try { await task; }
    catch (error) {
      if (cache.get(cacheKey) === task) cache.delete(cacheKey);
      throw error;
    }
  }

  async function ensureMetadataSchema(env = {}) {
    const pool = metadataPool(env);
    const key = safePostgresUrl(env?.AIVEN_DATABASE_URL || env?.DATABASE_URL || "");
    return prepareSchema(metadataSchemaRuns, key, () => pool.query(AUTO_PINGER_POINTER_SCHEMA_DDL));
  }

  async function ensureShardSchema(shard, worker = false) {
    const pool = shardPool(shard, worker);
    const key = shard.connectionString;
    return prepareSchema(schemaRuns, key, async () => {
      for (const statement of AUTO_PINGER_MONITOR_SCHEMA_DDL) await pool.query(statement);
    });
  }

  async function getPreferredShard(accountId, env = {}) {
    const owner = assertAccountId(accountId);
    await ensureMetadataSchema(env);
    const { rows } = await metadataPool(env).query(
      `SELECT shard_key FROM public.${AUTO_PINGER_POINTER_TABLE} WHERE account_id=$1 LIMIT 1`, [owner]);
    return String(rows[0]?.shard_key || "");
  }

  async function setPreferredShard(accountId, shardKey, env = {}) {
    const owner = assertAccountId(accountId);
    const key = String(shardKey || "").trim();
    if (!key || key.length > 64) throw autoPingerError("AUTOPINGER_INVALID_SHARD_POINTER");
    await ensureMetadataSchema(env);
    await metadataPool(env).query(
      `INSERT INTO public.${AUTO_PINGER_POINTER_TABLE}(account_id,shard_key,updated_at)
       VALUES($1,$2,now()) ON CONFLICT(account_id) DO UPDATE SET shard_key=EXCLUDED.shard_key,updated_at=now()`,
      [owner, key]);
  }

  async function readAllOwnedRows(accountId, env = {}, { includeTarget = false } = {}) {
    const owner = assertAccountId(accountId);
    const shards = discoverPingerShards(env);
    if (!shards.length) throw autoPingerError("AUTOPINGER_NO_SHARDS");
    const errors = [];
    const results = await mapConcurrent(shards, 2, async shard => {
      try {
        await ensureShardSchema(shard);
        const select = includeTarget ? PUBLIC_MONITOR_COLUMNS : "count(*)::integer AS monitor_count";
        const { rows } = await shardPool(shard).query(
          `SELECT ${select} FROM public.${AUTO_PINGER_MONITOR_TABLE} WHERE user_id=$1${includeTarget ? " ORDER BY created_at DESC,id DESC" : ""}`,
          [owner]);
        return includeTarget ? rows.map(row => ({ ...row, _shardKey: shard.key })) : Number(rows[0]?.monitor_count) || 0;
      } catch (error) {
        errors.push({ error, index: shard.index });
        return null;
      }
    });
    if (errors.length) {
      for (const item of errors) safeLogError(logger, "shard-read-failed", item.error, item.index);
      throw autoPingerError("AUTOPINGER_READ_UNAVAILABLE");
    }
    return includeTarget ? results.flat() : results.reduce((total, value) => total + value, 0);
  }

  async function countOwnedRowsBestEffort(accountId, env = {}) {
    const owner = assertAccountId(accountId);
    const shards = discoverPingerShards(env);
    if (!shards.length) throw autoPingerError("AUTOPINGER_NO_SHARDS");
    const counts = await mapConcurrent(shards, 2, async shard => {
      try {
        const { rows } = await shardPool(shard).query(
          `SELECT count(*)::integer AS monitor_count FROM public.${AUTO_PINGER_MONITOR_TABLE} WHERE user_id=$1`, [owner]);
        return Number(rows[0]?.monitor_count) || 0;
      } catch (error) {
        // An uninitialized shard has no rows to count. A full or unreachable
        // shard is skipped here so a later available shard can accept writes;
        // list/read operations still fail closed rather than showing partial data.
        if (String(error?.code || "") !== "42P01") safeLogError(logger, "shard-count-skipped", error, shard.index);
        return 0;
      }
    });
    return counts.reduce((total, value) => total + value, 0);
  }

  async function listMonitors(accountId, env = {}) {
    const rows = await readAllOwnedRows(accountId, env, { includeTarget: true });
    return rows.map(publicMonitorRecord).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")) || a.id.localeCompare(b.id));
  }

  async function getDatabaseUsage(shard) {
    await ensureShardSchema(shard);
    const { rows } = await shardPool(shard).query("SELECT pg_database_size(current_database())::bigint AS database_size_bytes");
    return Number(rows[0]?.database_size_bytes);
  }

  async function createMonitor(accountId, input, env = {}) {
    const owner = assertAccountId(accountId);
    const pingRegion = normalizeAutoPingerRegion(input?.serverRegion ?? input?.pingRegion ?? AUTO_PINGER_DEFAULT_REGION);
    if (!pingRegion) throw autoPingerError("AUTOPINGER_INVALID_REGION");
    const shards = discoverPingerShards(env);
    if (!shards.length) throw autoPingerError("AUTOPINGER_NO_SHARDS");
    const existingCount = await countOwnedRowsBestEffort(owner, env);
    if (existingCount >= AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT) throw autoPingerError("AUTOPINGER_MONITOR_LIMIT");
    const preferredKey = await getPreferredShard(owner, env);
    const config = new Map(shards.map(shard => [shard.key, usageConfigForShard(env, shard)]));
    const record = await tryCreateAcrossShards({
      shards,
      preferredKey,
      logger,
      isOverThreshold: async shard => isShardOverUsage(await getDatabaseUsage(shard), config.get(shard.key)),
      write: async shard => {
        const { rows } = await shardPool(shard).query(
          `INSERT INTO public.${AUTO_PINGER_MONITOR_TABLE}
            (user_id,target_url,method,interval_seconds,ping_region,enabled,next_ping_at)
           VALUES($1,$2,$3,$4,$5,TRUE,now()) RETURNING ${PUBLIC_MONITOR_COLUMNS}`,
          [owner, input.targetUrl, input.method, input.intervalSeconds, pingRegion]);
        if (!rows[0]) throw autoPingerError("AUTOPINGER_INSERT_FAILED");
        return { ...rows[0], _shardKey: shard.key };
      },
    });
    try { await setPreferredShard(owner, record._shardKey, env); }
    catch (error) { safeLogError(logger, "shard-pointer-update-failed", error); }
    return publicMonitorRecord(record);
  }

  async function findMonitor(accountId, monitorId, env = {}) {
    const owner = assertAccountId(accountId);
    const id = assertMonitorId(monitorId);
    if (!id) return null;
    const shards = discoverPingerShards(env);
    if (!shards.length) throw autoPingerError("AUTOPINGER_NO_SHARDS");
    let unavailable = false;
    let found = null;
    for (const shard of shards) {
      try {
        await ensureShardSchema(shard);
        const { rows } = await shardPool(shard).query(
          `SELECT ${PUBLIC_MONITOR_COLUMNS} FROM public.${AUTO_PINGER_MONITOR_TABLE} WHERE user_id=$1 AND id=$2 LIMIT 1`, [owner, id]);
        if (rows[0]) { found = { ...rows[0], _shardKey: shard.key }; break; }
      } catch (error) {
        unavailable = true;
        safeLogError(logger, "shard-lookup-failed", error, shard.index);
      }
    }
    if (found) return found;
    if (unavailable) throw autoPingerError("AUTOPINGER_READ_UNAVAILABLE");
    return null;
  }

  async function updateMonitor(accountId, monitorId, input, env = {}) {
    const pingRegion = input?.serverRegion === undefined
      ? null
      : normalizeAutoPingerRegion(input.serverRegion);
    if (input?.serverRegion !== undefined && !pingRegion) throw autoPingerError("AUTOPINGER_INVALID_REGION");
    const found = await findMonitor(accountId, monitorId, env);
    if (!found) return null;
    const shard = discoverPingerShards(env).find(item => item.key === found._shardKey);
    if (!shard) throw autoPingerError("AUTOPINGER_NO_SHARDS");
    const { rows } = await shardPool(shard).query(
      `UPDATE public.${AUTO_PINGER_MONITOR_TABLE}
       SET target_url=COALESCE($3,target_url),
           method=COALESCE($4,method),
           interval_seconds=COALESCE($5,interval_seconds),
           enabled=COALESCE($6,enabled),
           ping_region=COALESCE($7,ping_region),
           next_ping_at=CASE
             WHEN $6::boolean IS TRUE THEN now()
             WHEN $6::boolean IS FALSE THEN NULL
             WHEN ($3::text IS NOT NULL OR $4::text IS NOT NULL OR $5::integer IS NOT NULL OR $7::text IS NOT NULL) THEN CASE WHEN enabled THEN now() ELSE next_ping_at END
             ELSE next_ping_at
           END,
           updated_at=now()
       WHERE user_id=$1 AND id=$2 RETURNING ${PUBLIC_MONITOR_COLUMNS}`,
      [accountId, found.id, input.targetUrl ?? null, input.method ?? null, input.intervalSeconds ?? null, input.enabled ?? null, pingRegion]);
    return rows[0] ? publicMonitorRecord(rows[0]) : null;
  }

  async function deleteMonitor(accountId, monitorId, env = {}) {
    const found = await findMonitor(accountId, monitorId, env);
    if (!found) return false;
    const shard = discoverPingerShards(env).find(item => item.key === found._shardKey);
    if (!shard) throw autoPingerError("AUTOPINGER_NO_SHARDS");
    const { rows } = await shardPool(shard).query(
      `DELETE FROM public.${AUTO_PINGER_MONITOR_TABLE} WHERE user_id=$1 AND id=$2 RETURNING id`, [accountId, found.id]);
    return Boolean(rows[0]);
  }

  async function requestImmediatePing(accountId, monitorId, env = {}) {
    const found = await findMonitor(accountId, monitorId, env);
    if (!found) return false;
    const shard = discoverPingerShards(env).find(item => item.key === found._shardKey);
    if (!shard) throw autoPingerError("AUTOPINGER_NO_SHARDS");
    await shardPool(shard).query(
      `UPDATE public.${AUTO_PINGER_MONITOR_TABLE} SET next_ping_at=now(),updated_at=now() WHERE user_id=$1 AND id=$2`,
      [accountId, found.id]);
    return true;
  }

  async function claimDueMonitors(shard, limit = 50, options = {}) {
    const batchLimit = Math.min(200, Math.max(1, Math.floor(Number(limit) || 1)));
    const pingRegion = normalizeAutoPingerRegion(options.region ?? AUTO_PINGER_DEFAULT_REGION);
    if (!pingRegion) throw autoPingerError("AUTOPINGER_INVALID_REGION");
    const nowMs = Number(options.now ?? Date.now());
    const nowDate = new Date(nowMs);
    if (!Number.isFinite(nowDate.getTime())) throw autoPingerError("AUTOPINGER_INVALID_SCHEDULER_TIME");
    const jitter = Math.min(0.5, Math.max(0, Number(options.jitterFraction) || 0));
    const random = typeof options.random === "function" ? options.random : Math.random;
    await ensureShardSchema(shard, true);
    const pool = shardPool(shard, true);
    const client = await pool.connect();
    let transaction = false;
    let releaseError;
    try {
      await client.query("BEGIN");
      transaction = true;
      const { rows } = await client.query(
        `SELECT id,user_id,target_url,method,interval_seconds,enabled
         FROM public.${AUTO_PINGER_MONITOR_TABLE}
         WHERE ping_region=$1 AND next_ping_at IS NOT NULL AND next_ping_at <= $2
         ORDER BY next_ping_at,id LIMIT $3 FOR UPDATE SKIP LOCKED`, [pingRegion, nowDate, batchLimit]);
      const claimed = [];
      for (const row of rows) {
        const intervalSeconds = Math.max(AUTO_PINGER_MIN_INTERVAL_SECONDS, Number(row.interval_seconds) || AUTO_PINGER_MIN_INTERVAL_SECONDS);
        const jittered = intervalSeconds * (1 + ((Math.min(1, Math.max(0, Number(random()) || 0)) * 2 - 1) * jitter));
        const nextPingAt = row.enabled === false ? null : new Date(nowMs + Math.max(AUTO_PINGER_MIN_INTERVAL_SECONDS, Math.round(jittered)) * 1_000);
        await client.query(
          `UPDATE public.${AUTO_PINGER_MONITOR_TABLE} SET next_ping_at=$2,updated_at=now() WHERE id=$1`,
          [row.id, nextPingAt]);
        claimed.push({
          id: String(row.id),
          userId: String(row.user_id),
          targetUrl: String(row.target_url),
          method: String(row.method || "GET"),
          intervalSeconds,
          enabled: row.enabled !== false,
          shardKey: shard.key,
          shardIndex: shard.index,
        });
      }
      await client.query("COMMIT");
      transaction = false;
      return claimed;
    } catch (error) {
      if (isConnectionError(error)) releaseError = error;
      if (transaction) await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(releaseError); }
  }

  async function recordPingResult(shard, monitorId, result) {
    const id = assertMonitorId(monitorId);
    const resultName = String(result?.result || "");
    const allowed = new Set(["http_response", "http_error", "timeout", "dns_error", "blocked_target", "tls_error", "connect_error", "request_error"]);
    if (!id || !allowed.has(resultName)) return false;
    const statusCode = Number.isInteger(result.statusCode) && result.statusCode >= 100 && result.statusCode <= 599 ? result.statusCode : null;
    const latencyMs = Number.isFinite(Number(result.latencyMs)) ? Math.min(300_000, Math.max(0, Math.round(Number(result.latencyMs)))) : 0;
    const checkedAt = new Date(result.checkedAt || Date.now());
    if (!Number.isFinite(checkedAt.getTime())) return false;
    const { rows } = await shardPool(shard, true).query(
      `UPDATE public.${AUTO_PINGER_MONITOR_TABLE}
       SET last_result=$2,last_status_code=$3,last_latency_ms=$4,last_checked_at=$5,updated_at=now()
       WHERE id=$1 RETURNING id`, [id, resultName, statusCode, latencyMs, checkedAt]);
    return Boolean(rows[0]);
  }

  async function scanShards(env = {}) {
    const shards = discoverPingerShards(env);
    const outcomes = [];
    for (const shard of shards) {
      try {
        await ensureShardSchema(shard, true);
        outcomes.push({ shard, ok: true });
      } catch (error) {
        safeLogError(logger, "shard-scan-unavailable", error, shard.index);
        outcomes.push({ shard, ok: false });
      }
    }
    return outcomes;
  }

  return Object.freeze({
    discoverShards: discoverPingerShards,
    ensureMetadataSchema,
    ensureShardSchema,
    getPreferredShard,
    setPreferredShard,
    listMonitors,
    createMonitor,
    updateMonitor,
    deleteMonitor,
    requestImmediatePing,
    claimDueMonitors,
    recordPingResult,
    scanShards,
    getDatabaseUsage,
    close: async () => { await Promise.allSettled([...pools.values()].map(pool => pool.end?.())); pools.clear(); },
  });
}
