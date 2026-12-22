import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { AUTO_PINGER_DATA_TABLE, AUTO_PINGER_MONITOR_SCHEMA_DDL } from "../workers/suga/storage.js";

const LEGACY_TABLE = "public.nish_auto_pinger_monitors";
const PAGE_SIZE = 250;
const LEGACY_FALLBACK_KEYS = Object.freeze([
  "POSTGRES_URL_NON_POOLING",
  "POSTGRES_URL",
  "NEON_DATABASE_URL_UNPOOLED",
  "NEON_DATABASE_URL",
  "VERCEL_POSTGRES_URL_NON_POOLING",
  "VERCEL_POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
]);
const DATA_COLUMNS = Object.freeze([
  "id", "user_id", "target_url", "method", "interval_seconds", "ping_region", "enabled",
  "next_ping_at", "last_result", "last_status_code", "last_latency_ms", "last_checked_at", "created_at", "updated_at",
  "monitor_type", "keyword",
]);
const LEGACY_OPTIONAL_COLUMNS = new Set(["ping_region", "monitor_type", "keyword"]);

function missingLegacyColumn(error, selectedColumns) {
  if (String(error?.code || "") !== "42703") return "";
  const messageMatch = String(error?.message || "").match(/column ["']?([a-z_]+)["']? does not exist/i);
  const column = String(error?.column || messageMatch?.[1] || "").toLowerCase();
  return LEGACY_OPTIONAL_COLUMNS.has(column) && selectedColumns.includes(column) ? column : "";
}

function migrationValues(row, missingColumns) {
  let monitorType = missingColumns.has("monitor_type") ? "http" : String(row.monitor_type || "http").toLowerCase();
  if (!["http", "keyword", "icmp"].includes(monitorType)) monitorType = "http";
  const keyword = missingColumns.has("keyword") || row.keyword == null ? null : String(row.keyword);
  if (monitorType === "keyword" && (!keyword || keyword.length > 200 || [...keyword].some(char => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  }))) monitorType = "http";
  const method = monitorType === "http" && ["GET", "HEAD"].includes(String(row.method || "").toUpperCase())
    ? String(row.method).toUpperCase()
    : "GET";
  return DATA_COLUMNS.map(column => {
    if (column === "method") return method;
    if (column === "ping_region") {
      const region = missingColumns.has(column) ? "us" : String(row.ping_region || "us").trim().toLowerCase();
      return ["us", "us-2", "us-3"].includes(region) ? region : "us";
    }
    if (column === "last_result" && ["proxy_unavailable", "proxy_error", "proxy_unsupported"].includes(row.last_result)) return "request_error";
    if (column === "monitor_type") return monitorType;
    if (column === "keyword") return monitorType === "keyword" ? keyword : null;
    return row[column];
  });
}
const INSERT_SQL = `INSERT INTO public.${AUTO_PINGER_DATA_TABLE} AS stored (${DATA_COLUMNS.join(",")})
  VALUES (${DATA_COLUMNS.map((_, index) => `$${index + 1}`).join(",")})
  ON CONFLICT (id) DO UPDATE SET
    ${DATA_COLUMNS.slice(1).map(column => `${column}=EXCLUDED.${column}`).join(",")}
  WHERE stored.user_id=EXCLUDED.user_id AND stored.updated_at < EXCLUDED.updated_at
  RETURNING id`;

function safePostgresUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 8_192) return "";
  try {
    const url = new URL(raw);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || url.username.length > 256 || url.password.length > 1_024) return "";
    return raw;
  } catch { return ""; }
}

function databaseFingerprint(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase().replace(/-pooler(?=\.)/g, "");
    return `${url.protocol}//${host}/${decodeURIComponent(url.pathname.replace(/^\//, ""))}`;
  } catch { return ""; }
}

/** Discover only legacy read sources. These variables are for this one-time import, not runtime config. */
export function discoverLegacyAutoPingerSources(env = {}) {
  const candidates = Object.entries(env || {}).flatMap(([key, value]) => {
    const match = key.match(/^NEON_DATABASE_PINGER_([1-9]\d*)$/i);
    const connectionString = safePostgresUrl(value);
    const index = Number(match?.[1]);
    return match && Number.isSafeInteger(index) && connectionString
      ? [{ key, index, connectionString }]
      : [];
  }).sort((a, b) => a.index - b.index || a.key.localeCompare(b.key));
  const sources = [];
  const seen = new Set();
  const add = source => {
    const fingerprint = databaseFingerprint(source.connectionString);
    if (!fingerprint || seen.has(fingerprint)) return;
    seen.add(fingerprint);
    sources.push(source);
  };
  for (const candidate of candidates) add(candidate);
  let nextIndex = candidates.reduce((max, item) => Math.max(max, item.index), 0) + 1;
  for (const key of LEGACY_FALLBACK_KEYS) {
    const connectionString = safePostgresUrl(env?.[key]);
    if (!connectionString) continue;
    const before = sources.length;
    add({ key, index: nextIndex, connectionString });
    if (sources.length !== before) nextIndex++;
  }
  return sources;
}

function poolOptions(connectionString, applicationName) {
  let normalized = connectionString;
  let ssl;
  const url = new URL(connectionString);
  const mode = String(url.searchParams.get("sslmode") || "").toLowerCase();
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const localHost = host === "localhost" || host === "::1" || /^127\./.test(host);
  if (mode) {
    url.searchParams.delete("sslmode");
    normalized = url.toString();
    if (mode === "disable") {
      if (!localHost) throw new Error("Remote PostgreSQL migration sources must use SSL.");
      ssl = false;
    } else if (["require", "prefer", "allow"].includes(mode)) {
      ssl = { rejectUnauthorized: false };
    } else if (["verify-ca", "verify-full"].includes(mode)) {
      ssl = { rejectUnauthorized: true };
    } else {
      throw new Error("Unsupported PostgreSQL sslmode in migration URL.");
    }
  } else if (!localHost) {
    ssl = { rejectUnauthorized: true };
  }
  return {
    connectionString: normalized,
    ...(ssl === false ? { ssl: false } : ssl ? { ssl } : {}),
    max: 1,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 8_000,
    query_timeout: 30_000,
    application_name: applicationName,
    allowExitOnIdle: true,
  };
}

function sourceSelect(columns, cursor) {
  const cursorClause = cursor ? "WHERE id > $1::uuid" : "";
  const limitParameter = cursor ? "$2" : "$1";
  const params = cursor ? [cursor, PAGE_SIZE] : [PAGE_SIZE];
  return {
    sql: `SELECT ${columns.join(",")} FROM ${LEGACY_TABLE} ${cursorClause} ORDER BY id ASC LIMIT ${limitParameter}`,
    params,
  };
}

/** Copy legacy monitor rows (including each row's saved latest ping result) without deleting source data. */
export async function migrateLegacyAutoPingerData({ env = process.env, poolFactory = options => new Pool(options) } = {}) {
  const targetUrl = safePostgresUrl(env?.AIVEN_DATABASE_URL);
  if (!targetUrl) throw new Error("A valid AIVEN_DATABASE_URL is required as the migration destination.");
  const targetFingerprint = databaseFingerprint(targetUrl);
  const sources = discoverLegacyAutoPingerSources(env)
    .filter(source => databaseFingerprint(source.connectionString) !== targetFingerprint);
  if (!sources.length) throw new Error("Set one or more legacy NEON_DATABASE_PINGER_N or supported Postgres source URLs for this one-time import.");

  const target = poolFactory(poolOptions(targetUrl, "nish-autopinger-aiven-migration"));
  const sourcePools = sources.map(source => ({ source, pool: poolFactory(poolOptions(source.connectionString, "nish-autopinger-legacy-read")) }));
  let transaction = false;
  try {
    for (const statement of AUTO_PINGER_MONITOR_SCHEMA_DDL) await target.query(statement);
    await target.query("BEGIN");
    transaction = true;
    const results = [];
    for (const { source, pool } of sourcePools) {
      let columns = [...DATA_COLUMNS];
      let cursor = null;
      let rowsRead = 0;
      let imported = 0;
      let alreadyPresent = 0;
      const missingColumns = new Set();
      let tableMissing = false;
      while (!tableMissing) {
        const query = sourceSelect(columns, cursor);
        let result;
        try {
          result = await pool.query(query.sql, query.params);
        } catch (error) {
          if (String(error?.code) === "42P01") {
            tableMissing = true;
            break;
          }
          const missingColumn = missingLegacyColumn(error, columns);
          if (missingColumn) {
            columns = columns.filter(column => column !== missingColumn);
            missingColumns.add(missingColumn);
            continue;
          }
          throw error;
        }
        const batch = result.rows || [];
        if (!batch.length) break;
        for (const row of batch) {
          const values = migrationValues(row, missingColumns);
          const inserted = await target.query(INSERT_SQL, values);
          if (inserted.rows?.[0]) {
            imported++;
          } else {
            const existing = await target.query(
              `SELECT user_id FROM public.${AUTO_PINGER_DATA_TABLE} WHERE id=$1 LIMIT 1`, [row.id]);
            if (!existing.rows?.[0] || String(existing.rows[0].user_id) !== String(row.user_id)) {
              throw new Error("A monitor ID conflicts with a different account in the Aiven database; import rolled back.");
            }
            alreadyPresent++;
          }
          rowsRead++;
        }
        cursor = String(batch.at(-1).id);
      }
      results.push({ key: source.key, rowsRead, imported, alreadyPresent, tableMissing });
    }
    await target.query("COMMIT");
    transaction = false;
    return Object.freeze({ sources: results, imported: results.reduce((sum, item) => sum + item.imported, 0), alreadyPresent: results.reduce((sum, item) => sum + item.alreadyPresent, 0) });
  } catch (error) {
    if (transaction) await target.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await Promise.allSettled([target.end?.(), ...sourcePools.map(({ pool }) => pool.end?.())]);
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (invokedPath && invokedPath === import.meta.url) {
  migrateLegacyAutoPingerData().then(result => {
    console.info("[autopinger migration] complete", result);
  }).catch(error => {
    console.error("[autopinger migration] failed", {
      name: String(error?.name || "Error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48),
      code: String(error?.code || "unknown").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 36) || "unknown",
    });
    process.exitCode = 1;
  });
}
