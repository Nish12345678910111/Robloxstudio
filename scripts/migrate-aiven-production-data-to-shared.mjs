import { createHash } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { Pool } from "pg";
import { NISH_PRODUCTIONS_DATA_SCHEMA_SQL } from "../functions/_lib/nish-productions-data.js";

export const MIGRATION_CONFIRMATION = "COPY_21_AIVEN_PRODUCTION_TABLES";
export const MIGRATION_PRODUCTION_KEY_PREFIX = "legacy.aiven.public.";

const defineTable = (tableName, primaryKey, options = {}) => Object.freeze({
  tableName,
  primaryKey: Object.freeze([...primaryKey]),
  binaryColumns: Object.freeze([...(options.binaryColumns || [])]),
});

/**
 * Strict allowlist: these are the 21 Aiven public tables referenced by the
 * current Robloxstudio production code and confirmed in the supplied
 * schema-only export. Never expand this from database metadata or user input.
 */
export const AIVEN_PRODUCTION_SOURCE_TABLES = Object.freeze([
  defineTable("users_cloudphone", ["id"]),
  defineTable("phones_cloudphone", ["id"]),
  defineTable("chat_messages_cloudphone", ["id"]),
  defineTable("friendships_cloudphone", ["user_low_id", "user_high_id"]),
  defineTable("message_requests_cloudphone", ["sender_id", "recipient_id"]),
  defineTable("push_subscriptions_cloudphone", ["id"]),
  defineTable("nish_ai_chat_artifacts_cloudphone", ["id"], { binaryColumns: ["file_bytes"] }),
  defineTable("nish_ai_memory_cloudphone", ["user_id", "note"]),
  defineTable("AUTO_PINGER_DATA", ["id"]),
  defineTable("site_metrics", ["metric_key"]),
  defineTable("presence_visit_keys", ["session_hash"]),
  defineTable("presence_service_visit_keys", ["session_hash", "service"]),
  defineTable("presence_service_metrics", ["service"]),
  defineTable("presence_production_visit_keys", ["session_hash", "production_slug"]),
  defineTable("presence_production_metrics", ["production_slug"]),
  defineTable("live_sessions", ["session_hash"]),
  defineTable("presence_aggregate_cache", ["cache_key"]),
  defineTable("nish_cloudphone_auth_attempts", ["address_hash"]),
  defineTable("nish_ai_chat_rate_limit_attempts", ["rate_key_hash"]),
  defineTable("nish_server_issue_feed", ["service", "issue_code"]),
  defineTable("AUTO_PINGER_SCHEMA_MIGRATIONS", ["migration_key"]),
]);

const QUOTED_SOURCE_NAMES = new Set(AIVEN_PRODUCTION_SOURCE_TABLES.map(table => table.tableName));
const TABLE_NAMES = Object.freeze(AIVEN_PRODUCTION_SOURCE_TABLES.map(table => table.tableName));

function quoteIdentifier(identifier) {
  return `"${String(identifier).replaceAll('"', '""')}"`;
}

export function migrationProductionKey(tableName) {
  if (!QUOTED_SOURCE_NAMES.has(tableName)) throw new TypeError("Source table is not in the approved production allowlist.");
  return `${MIGRATION_PRODUCTION_KEY_PREFIX}${tableName}`;
}

export function sourceRecordIdSql(table, alias = "src") {
  if (!QUOTED_SOURCE_NAMES.has(table?.tableName)) throw new TypeError("Source table is not in the approved production allowlist.");
  const values = table.primaryKey.map(column => `${alias}.${quoteIdentifier(column)}::text`);
  return values.length === 1 ? values[0] : `jsonb_build_array(${values.join(", ")})::text`;
}

export function sourceDataSql(table, alias = "src") {
  if (!QUOTED_SOURCE_NAMES.has(table?.tableName)) throw new TypeError("Source table is not in the approved production allowlist.");
  if (table.binaryColumns.length === 0) return `to_jsonb(${alias})`;
  if (table.tableName !== "nish_ai_chat_artifacts_cloudphone" || table.binaryColumns.length !== 1 || table.binaryColumns[0] !== "file_bytes") {
    throw new TypeError("Unexpected binary-column mapping for an approved source table.");
  }
  return `(to_jsonb(${alias}) - 'file_bytes') || jsonb_build_object(
    'file_bytes', encode(${alias}."file_bytes", 'base64'),
    'file_bytes_encoding', 'base64'
  )`;
}

export function buildCopySql(table) {
  if (!QUOTED_SOURCE_NAMES.has(table?.tableName)) throw new TypeError("Source table is not in the approved production allowlist.");
  const relation = `public.${quoteIdentifier(table.tableName)}`;
  const recordId = sourceRecordIdSql(table);
  const data = sourceDataSql(table);
  return `INSERT INTO public.nish_productions_data AS stored
    (production_key, record_id, data)
  SELECT $1, ${recordId}, ${data}
  FROM ${relation} AS src
  ON CONFLICT (production_key, record_id) DO UPDATE SET
    data = EXCLUDED.data,
    updated_at = now()
  WHERE stored.data IS DISTINCT FROM EXCLUDED.data`;
}

export function buildVerificationSql(table) {
  if (!QUOTED_SOURCE_NAMES.has(table?.tableName)) throw new TypeError("Source table is not in the approved production allowlist.");
  const relation = `public.${quoteIdentifier(table.tableName)}`;
  const recordId = sourceRecordIdSql(table);
  const data = sourceDataSql(table);
  return `SELECT
    (SELECT count(*)::text FROM ${relation}) AS source_rows,
    (SELECT count(*)::text FROM public.nish_productions_data WHERE production_key = $1) AS target_rows,
    (SELECT count(*)::text
      FROM ${relation} AS src
      LEFT JOIN public.nish_productions_data AS stored
        ON stored.production_key = $1 AND stored.record_id = ${recordId}
      WHERE stored.record_id IS NULL OR stored.data IS DISTINCT FROM ${data}
    ) AS mismatched_rows`;
}

export function buildArtifactChecksumSql() {
  const table = AIVEN_PRODUCTION_SOURCE_TABLES.find(item => item.tableName === "nish_ai_chat_artifacts_cloudphone");
  if (!table) throw new Error("The approved artifact table mapping is missing.");
  return `SELECT
    src.id::text AS record_id,
    src.file_bytes,
    src.sha256 AS source_sha256,
    stored.data->>'file_bytes' AS target_file_bytes_base64,
    stored.data->>'file_bytes_encoding' AS target_file_bytes_encoding,
    stored.data->>'sha256' AS target_sha256
  FROM public.${quoteIdentifier(table.tableName)} AS src
  LEFT JOIN public.nish_productions_data AS stored
    ON stored.production_key = $1 AND stored.record_id = src.id::text
  WHERE ($2::uuid IS NULL OR src.id > $2::uuid)
  ORDER BY src.id
  LIMIT 1`;
}

const SOURCE_INVENTORY_SQL = `
  SELECT table_name, column_name, data_type, udt_name, ordinal_position
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = ANY($1::text[])
  ORDER BY table_name, ordinal_position
`;

const SOURCE_PRIMARY_KEYS_SQL = `
  SELECT tc.table_name::text AS table_name,
    array_agg(kcu.column_name::text ORDER BY kcu.ordinal_position) AS primary_key_columns
  FROM information_schema.table_constraints AS tc
  JOIN information_schema.key_column_usage AS kcu
    ON kcu.constraint_catalog = tc.constraint_catalog
    AND kcu.constraint_schema = tc.constraint_schema
    AND kcu.constraint_name = tc.constraint_name
    AND kcu.table_schema = tc.table_schema
    AND kcu.table_name = tc.table_name
  WHERE tc.table_schema = 'public'
    AND tc.constraint_type = 'PRIMARY KEY'
    AND tc.table_name = ANY($1::text[])
  GROUP BY tc.table_name
`;

const SOURCE_SIZE_ESTIMATES_SQL = `
  SELECT c.relname AS table_name,
    GREATEST(c.reltuples::bigint, 0)::text AS estimated_rows,
    pg_total_relation_size(c.oid)::text AS relation_bytes
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = ANY($1::text[])
    AND c.relkind IN ('r', 'p')
`;

const TARGET_COLUMNS_SQL = `
  SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'nish_productions_data'
  ORDER BY ordinal_position
`;

const TARGET_PRIMARY_KEY_SQL = `
  SELECT array_agg(kcu.column_name::text ORDER BY kcu.ordinal_position) AS primary_key_columns
  FROM information_schema.table_constraints AS tc
  JOIN information_schema.key_column_usage AS kcu
    ON kcu.constraint_catalog = tc.constraint_catalog
    AND kcu.constraint_schema = tc.constraint_schema
    AND kcu.constraint_name = tc.constraint_name
    AND kcu.table_schema = tc.table_schema
    AND kcu.table_name = tc.table_name
  WHERE tc.table_schema = 'public'
    AND tc.table_name = 'nish_productions_data'
    AND tc.constraint_type = 'PRIMARY KEY'
`;

function sameStringArray(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

function validateSourceInventory(columns, primaryKeys) {
  const columnsByTable = new Map();
  for (const column of columns) {
    if (!columnsByTable.has(column.table_name)) columnsByTable.set(column.table_name, new Map());
    columnsByTable.get(column.table_name).set(column.column_name, column);
  }
  const keysByTable = new Map(primaryKeys.map(row => [row.table_name, row.primary_key_columns]));
  const problems = [];

  for (const table of AIVEN_PRODUCTION_SOURCE_TABLES) {
    const tableColumns = columnsByTable.get(table.tableName);
    if (!tableColumns) {
      problems.push(`${table.tableName}: missing from public schema`);
      continue;
    }
    for (const keyColumn of table.primaryKey) {
      if (!tableColumns.has(keyColumn)) problems.push(`${table.tableName}: expected key column is missing`);
    }
    if (!sameStringArray(keysByTable.get(table.tableName), table.primaryKey)) {
      problems.push(`${table.tableName}: primary key does not match the approved migration mapping`);
    }
    for (const binaryColumn of table.binaryColumns) {
      const column = tableColumns.get(binaryColumn);
      if (!column || column.udt_name !== "bytea") problems.push(`${table.tableName}: expected binary column is missing or incompatible`);
    }
    if (table.tableName === "nish_ai_chat_artifacts_cloudphone") {
      const checksumColumn = tableColumns.get("sha256");
      if (!checksumColumn || checksumColumn.data_type !== "text") problems.push(`${table.tableName}: expected SHA-256 checksum column is missing or incompatible`);
    }
  }

  if (problems.length) throw new Error(`Aiven source-schema preflight failed: ${problems.join("; ")}`);
}

function validateTargetSchema(columns, primaryKeyRow) {
  const expected = new Map([
    ["production_key", { data_type: "text", is_nullable: "NO" }],
    ["record_id", { data_type: "text", is_nullable: "NO" }],
    ["data", { data_type: "jsonb", is_nullable: "NO" }],
    ["created_at", { data_type: "timestamp with time zone", is_nullable: "NO" }],
    ["updated_at", { data_type: "timestamp with time zone", is_nullable: "NO" }],
  ]);
  const actual = new Map(columns.map(column => [column.column_name, column]));
  const problems = [];
  if (actual.size !== expected.size) problems.push("unexpected or missing target columns");
  for (const [name, schema] of expected) {
    const column = actual.get(name);
    if (!column || column.data_type !== schema.data_type || column.is_nullable !== schema.is_nullable) {
      problems.push(`incompatible target column ${name}`);
      continue;
    }
    if (["created_at", "updated_at"].includes(name) && !String(column.column_default || "").toLowerCase().includes("now()")) {
      problems.push(`target column ${name} must default to now()`);
    }
  }
  if (!sameStringArray(primaryKeyRow?.primary_key_columns, ["production_key", "record_id"])) {
    problems.push("target primary key must be (production_key, record_id)");
  }
  if (problems.length) throw new Error(`Shared-table schema preflight failed: ${problems.join("; ")}`);
}

async function relationExists(client, qualifiedName) {
  const result = await client.query("SELECT to_regclass($1)::text AS relation", [qualifiedName]);
  return Boolean(result.rows?.[0]?.relation);
}

async function inspectDatabase(client) {
  const [columnsResult, keysResult, sizesResult, targetExists] = await Promise.all([
    client.query(SOURCE_INVENTORY_SQL, [TABLE_NAMES]),
    client.query(SOURCE_PRIMARY_KEYS_SQL, [TABLE_NAMES]),
    client.query(SOURCE_SIZE_ESTIMATES_SQL, [TABLE_NAMES]),
    relationExists(client, "public.nish_productions_data"),
  ]);
  validateSourceInventory(columnsResult.rows || [], keysResult.rows || []);

  let target = { exists: targetExists, compatible: null };
  if (targetExists) {
    const [targetColumns, targetPrimaryKey] = await Promise.all([
      client.query(TARGET_COLUMNS_SQL),
      client.query(TARGET_PRIMARY_KEY_SQL),
    ]);
    validateTargetSchema(targetColumns.rows || [], targetPrimaryKey.rows?.[0]);
    target = { exists: true, compatible: true };
  }

  const estimates = new Map((sizesResult.rows || []).map(row => [row.table_name, row]));
  const tables = AIVEN_PRODUCTION_SOURCE_TABLES.map(table => {
    const estimate = estimates.get(table.tableName);
    if (!estimate) throw new Error(`Aiven storage estimate is unavailable for ${table.tableName}.`);
    return {
      table: table.tableName,
      productionKey: migrationProductionKey(table.tableName),
      primaryKey: [...table.primaryKey],
      estimatedRows: estimate.estimated_rows,
      sourceRelationBytes: estimate.relation_bytes,
    };
  });
  const estimatedSourceBytes = tables.reduce((total, table) => total + BigInt(table.sourceRelationBytes), 0n).toString();
  return Object.freeze({ target, tables, estimatedSourceBytes });
}

function isLocalHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "::1" || /^127\./.test(host);
}

function postgresPoolOptions(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 8_192) throw new Error("AIVEN_DATABASE_URL is not configured.");
  let parsed;
  try { parsed = new URL(raw); }
  catch { throw new Error("AIVEN_DATABASE_URL is not a valid PostgreSQL URL."); }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname) {
    throw new Error("AIVEN_DATABASE_URL must be a PostgreSQL URL.");
  }

  let ssl;
  const mode = String(parsed.searchParams.get("sslmode") || "").toLowerCase();
  if (mode) {
    parsed.searchParams.delete("sslmode");
    if (mode === "disable") {
      if (!isLocalHost(parsed.hostname)) throw new Error("Remote Aiven connections must use SSL.");
      ssl = false;
    } else if (["require", "prefer", "allow"].includes(mode)) ssl = { rejectUnauthorized: false };
    else if (["verify-ca", "verify-full"].includes(mode)) ssl = { rejectUnauthorized: true };
    else throw new Error("AIVEN_DATABASE_URL has an unsupported sslmode.");
  } else if (!isLocalHost(parsed.hostname)) {
    ssl = { rejectUnauthorized: true };
  }

  return {
    connectionString: parsed.toString(),
    ...(ssl === false ? { ssl: false } : ssl ? { ssl } : {}),
    max: 1,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 8_000,
    application_name: "nish-productions-data-copy",
    allowExitOnIdle: true,
  };
}

export function parseMigrationArguments(args) {
  if (args.length === 1 && args[0] === "--dry-run") return Object.freeze({ mode: "dry-run" });
  if (args.length === 3 && args[0] === "--apply" && args[1] === "--confirm") {
    if (args[2] !== MIGRATION_CONFIRMATION) throw new Error("Copy mode requires the exact migration confirmation phrase.");
    return Object.freeze({ mode: "apply" });
  }
  throw new Error(`Use --dry-run, or --apply --confirm ${MIGRATION_CONFIRMATION}.`);
}

async function runDryRun(client) {
  const inventory = await inspectDatabase(client);
  return {
    mode: "dry-run",
    writesPerformed: false,
    target: inventory.target,
    estimatedSourceBytes: inventory.estimatedSourceBytes,
    tables: inventory.tables,
  };
}

async function ensureOnlySharedTable(client) {
  await client.query(NISH_PRODUCTIONS_DATA_SCHEMA_SQL);
  const [columns, primaryKey] = await Promise.all([
    client.query(TARGET_COLUMNS_SQL),
    client.query(TARGET_PRIMARY_KEY_SQL),
  ]);
  validateTargetSchema(columns.rows || [], primaryKey.rows?.[0]);
}

async function verifyArtifactChecksums(client, productionKey) {
  const sql = buildArtifactChecksumSql();
  let afterId = null;
  let verified = 0;
  while (true) {
    const result = await client.query(sql, [productionKey, afterId]);
    const row = result.rows?.[0];
    if (!row) return verified;

    const sourceBytes = Buffer.from(row.file_bytes || []);
    const sourceDigest = createHash("sha256").update(sourceBytes).digest("hex");
    const expectedDigest = String(row.source_sha256 || "");
    const targetDigest = String(row.target_sha256 || "");
    const base64 = String(row.target_file_bytes_base64 || "");
    const compactBase64 = base64.replace(/\s+/g, "");
    if (
      row.target_file_bytes_encoding !== "base64" ||
      !/^[0-9a-f]{64}$/i.test(expectedDigest) ||
      expectedDigest.toLowerCase() !== sourceDigest ||
      targetDigest.toLowerCase() !== sourceDigest ||
      !compactBase64 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(compactBase64)
    ) {
      throw new Error("Artifact byte/checksum verification failed; refusing to continue.");
    }
    const targetBytes = Buffer.from(compactBase64, "base64");
    if (
      targetBytes.toString("base64") !== compactBase64 ||
      !targetBytes.equals(sourceBytes) ||
      createHash("sha256").update(targetBytes).digest("hex") !== sourceDigest
    ) {
      throw new Error("Artifact byte/checksum verification failed; refusing to continue.");
    }

    afterId = String(row.record_id || "");
    if (!afterId) throw new Error("Artifact byte/checksum verification failed; refusing to continue.");
    verified++;
  }
}

async function copyOneTable(client, table) {
  const productionKey = migrationProductionKey(table.tableName);
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
  try {
    await client.query("SET LOCAL lock_timeout = '4s'");
    await client.query("SET LOCAL statement_timeout = '0'");
    const copied = await client.query(buildCopySql(table), [productionKey]);
    const verification = await client.query(buildVerificationSql(table), [productionKey]);
    const result = verification.rows?.[0] || {};
    const sourceRows = String(result.source_rows ?? "");
    const targetRows = String(result.target_rows ?? "");
    const mismatchedRows = String(result.mismatched_rows ?? "");
    if (!sourceRows || sourceRows !== targetRows || mismatchedRows !== "0") {
      throw new Error(`Post-copy verification failed for ${table.tableName}; refusing to continue.`);
    }
    const binaryChecksumsVerified = table.tableName === "nish_ai_chat_artifacts_cloudphone"
      ? await verifyArtifactChecksums(client, productionKey)
      : null;
    await client.query("COMMIT");
    return Object.freeze({
      table: table.tableName,
      productionKey,
      sourceRows,
      targetRows,
      rowsInsertedOrUpdated: String(copied.rowCount ?? 0),
      mismatchedRows,
      ...(binaryChecksumsVerified === null ? {} : { binaryChecksumsVerified: String(binaryChecksumsVerified) }),
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

export async function runAivenProductionDataMigration({ args, env = process.env, poolFactory = options => new Pool(options) } = {}) {
  const options = parseMigrationArguments(args || []);
  if (options.mode === "apply" && env?.NISH_PRODUCTIONS_DATA_MIGRATION_CONFIRM !== MIGRATION_CONFIRMATION) {
    throw new Error("Copy mode is not confirmed by the migration environment.");
  }
  const poolOptions = postgresPoolOptions(env?.AIVEN_DATABASE_URL);
  const pool = poolFactory(poolOptions);
  try {
    const client = await pool.connect();
    try {
      if (options.mode === "dry-run") return await runDryRun(client);
      // Verify every approved source and any pre-existing target before the
      // first write, then create only the target table if needed.
      await inspectDatabase(client);
      await ensureOnlySharedTable(client);
      const results = [];
      for (const table of AIVEN_PRODUCTION_SOURCE_TABLES) results.push(await copyOneTable(client, table));
      return Object.freeze({ mode: "apply", targetTable: "public.nish_productions_data", tables: results });
    } finally {
      client.release?.();
    }
  } finally {
    await pool.end?.();
  }
}

function safeFailure(error) {
  if (error instanceof Error && !error.code) return error.message;
  const name = String(error?.name || "Error").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 40);
  const code = String(error?.code || "unknown").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 40);
  return `Database request failed (${name}, ${code}); no connection details or row values are logged.`;
}

async function main(args = process.argv.slice(2), env = process.env) {
  try {
    const report = await runAivenProductionDataMigration({ args, env });
    const serializedReport = JSON.stringify(report, null, 2);
    console.log(serializedReport);
    if (env?.GITHUB_ACTIONS === "true") {
      const tableDetails = report.mode === "dry-run"
        ? report.tables.map(table => `${table.table} rows ${table.estimatedRows} bytes ${table.sourceRelationBytes}`)
        : report.tables.map(table => `${table.table} rows ${table.sourceRows} verified ${table.mismatchedRows}${table.binaryChecksumsVerified ? " checksums " + table.binaryChecksumsVerified : ""}`);
      const workflowDiagnostic = report.mode === "dry-run"
        ? [`estimated source bytes ${report.estimatedSourceBytes}`, `target exists ${report.target.exists}`, `target compatible ${report.target.compatible}`, ...tableDetails].join("; ")
        : tableDetails.join("; ");
      const annotation = workflowDiagnostic.replace(/[^A-Za-z0-9 .,;_()/-]/g, " ").replace(/\s+/g, " ").slice(0, 5_000);
      console.log(`::notice title=Aiven migration report::${annotation}`);
      if (env.GITHUB_STEP_SUMMARY) {
        const heading = report.mode === "dry-run" ? "Aiven read-only preflight report" : "Aiven copy verification report";
        await appendFile(env.GITHUB_STEP_SUMMARY, `## ${heading}\n\n${serializedReport}\n`).catch(() => {});
      }
    }
  } catch (error) {
    const failure = safeFailure(error);
    console.error(`[Aiven production data copy] ${failure}`);
    if (env?.GITHUB_ACTIONS === "true") {
      // Surface only a sanitized diagnostic in the Actions annotation/summary;
      // never include connection strings, SQL parameters, or row contents.
      const diagnostic = failure.replace(/[^A-Za-z0-9 .,;_()/-]/g, " ").replace(/\s+/g, " ").slice(0, 400);
      console.log(`::error title=Aiven production data operation failed::${diagnostic}`);
      if (env.GITHUB_STEP_SUMMARY) {
        await appendFile(env.GITHUB_STEP_SUMMARY, `\n## Aiven production data operation failed\n\n${diagnostic}\n`).catch(() => {});
      }
    }
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main();
}
