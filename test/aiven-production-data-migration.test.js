import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  AIVEN_PRODUCTION_SOURCE_TABLES,
  MIGRATION_CONFIRMATION,
  MIGRATION_PRODUCTION_KEY_PREFIX,
  buildArtifactChecksumSql,
  buildCopySql,
  buildVerificationSql,
  migrationProductionKey,
  parseMigrationArguments,
  runAivenProductionDataMigration,
  sourceDataSql,
  sourceRecordIdSql,
} from "../scripts/migrate-aiven-production-data-to-shared.mjs";
import { NISH_PRODUCTIONS_DATA_SCHEMA_SQL } from "../functions/_lib/nish-productions-data.js";

const tableByName = new Map(AIVEN_PRODUCTION_SOURCE_TABLES.map(table => [table.tableName, table]));
const artifactBytes = Buffer.from("%PDF-1.7\nchecksum-test\n%%EOF\n", "utf8");
const artifactSha256 = createHash("sha256").update(artifactBytes).digest("hex");
const artifactId = "00000000-0000-4000-8000-000000000001";

function fakeMigrationPool({ corruptArtifactBytes = false, omitArtifactSha256Column = false } = {}) {
  const statements = [];
  const targetColumns = [
    { column_name: "production_key", data_type: "text", is_nullable: "NO", column_default: null },
    { column_name: "record_id", data_type: "text", is_nullable: "NO", column_default: null },
    { column_name: "data", data_type: "jsonb", is_nullable: "NO", column_default: null },
    { column_name: "created_at", data_type: "timestamp with time zone", is_nullable: "NO", column_default: "now()" },
    { column_name: "updated_at", data_type: "timestamp with time zone", is_nullable: "NO", column_default: "now()" },
  ];
  const client = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes("FROM information_schema.columns") && sql.includes("table_name = 'nish_productions_data'")) {
        return { rows: targetColumns };
      }
      if (sql.includes("FROM information_schema.columns") && sql.includes("table_name = ANY")) {
        const rows = AIVEN_PRODUCTION_SOURCE_TABLES.flatMap(table => [
          ...table.primaryKey.map(column_name => ({ table_name: table.tableName, column_name, data_type: "text", udt_name: "text", ordinal_position: 1 })),
          ...table.binaryColumns.map(column_name => ({ table_name: table.tableName, column_name, data_type: "bytea", udt_name: "bytea", ordinal_position: 99 })),
          ...(table.tableName === "nish_ai_chat_artifacts_cloudphone" && !omitArtifactSha256Column
            ? [{ table_name: table.tableName, column_name: "sha256", data_type: "text", udt_name: "text", ordinal_position: 98 }]
            : []),
        ]);
        return { rows };
      }
      if (sql.includes("FROM information_schema.table_constraints") && sql.includes("table_name = 'nish_productions_data'")) {
        return { rows: [{ primary_key_columns: ["production_key", "record_id"] }] };
      }
      if (sql.includes("FROM information_schema.table_constraints") && sql.includes("table_name = ANY")) {
        return { rows: AIVEN_PRODUCTION_SOURCE_TABLES.map(table => ({
          table_name: table.tableName,
          primary_key_columns: [...table.primaryKey],
        })) };
      }
      if (sql.includes("pg_total_relation_size")) {
        return { rows: AIVEN_PRODUCTION_SOURCE_TABLES.map(table => ({
          table_name: table.tableName,
          estimated_rows: "3",
          relation_bytes: "120",
        })) };
      }
      if (sql.includes("to_regclass($1)")) return { rows: [{ relation: null }] };
      if (sql.includes("AS target_file_bytes_base64")) {
        if (values[1] !== null) return { rows: [] };
        const targetBytes = corruptArtifactBytes ? Buffer.from("corrupt destination bytes") : artifactBytes;
        return { rows: [{
          record_id: artifactId,
          file_bytes: artifactBytes,
          source_sha256: artifactSha256,
          target_file_bytes_base64: targetBytes.toString("base64"),
          target_file_bytes_encoding: "base64",
          target_sha256: artifactSha256,
        }] };
      }
      if (sql.startsWith("CREATE TABLE IF NOT EXISTS public.nish_productions_data")) return { rows: [], rowCount: 0 };
      if (sql.startsWith("INSERT INTO public.nish_productions_data AS stored")) return { rows: [], rowCount: 1 };
      if (sql.startsWith("SELECT") && sql.includes("AS source_rows")) {
        return { rows: [{ source_rows: "1", target_rows: "1", mismatched_rows: "0" }] };
      }
      if (/^(?:BEGIN|SET LOCAL|COMMIT|ROLLBACK)/.test(sql.trim())) return { rows: [], rowCount: 0 };
      throw new Error("Unexpected SQL in migration test.");
    },
    release() {},
  };
  const pool = {
    async connect() { return client; },
    async end() {},
  };
  return { statements, poolFactory: () => pool };
}

test("migration allowlist is exactly the 21 approved repository-owned production tables", () => {
  assert.equal(AIVEN_PRODUCTION_SOURCE_TABLES.length, 21);
  assert.deepEqual(AIVEN_PRODUCTION_SOURCE_TABLES.map(table => [table.tableName, [...table.primaryKey]]), [
    ["users_cloudphone", ["id"]],
    ["phones_cloudphone", ["id"]],
    ["chat_messages_cloudphone", ["id"]],
    ["friendships_cloudphone", ["user_low_id", "user_high_id"]],
    ["message_requests_cloudphone", ["sender_id", "recipient_id"]],
    ["push_subscriptions_cloudphone", ["id"]],
    ["nish_ai_chat_artifacts_cloudphone", ["id"]],
    ["nish_ai_memory_cloudphone", ["user_id", "note"]],
    ["AUTO_PINGER_DATA", ["id"]],
    ["site_metrics", ["metric_key"]],
    ["presence_visit_keys", ["session_hash"]],
    ["presence_service_visit_keys", ["session_hash", "service"]],
    ["presence_service_metrics", ["service"]],
    ["presence_production_visit_keys", ["session_hash", "production_slug"]],
    ["presence_production_metrics", ["production_slug"]],
    ["live_sessions", ["session_hash"]],
    ["presence_aggregate_cache", ["cache_key"]],
    ["nish_cloudphone_auth_attempts", ["address_hash"]],
    ["nish_ai_chat_rate_limit_attempts", ["rate_key_hash"]],
    ["nish_server_issue_feed", ["service", "issue_code"]],
    ["AUTO_PINGER_SCHEMA_MIGRATIONS", ["migration_key"]],
  ]);

  for (const excluded of [
    "user_ips", "users", "messages", "dashboard_requests", "realtime_chat_messages",
    "nish_ai_files_cloudphone", "allowed_users", "data", "html", "keys",
  ]) assert.equal(tableByName.has(excluded), false, `${excluded} must not be in the allowlist`);
});

test("destination keys are namespaced per source table and reject non-allowlisted tables", () => {
  assert.equal(migrationProductionKey("users_cloudphone"), `${MIGRATION_PRODUCTION_KEY_PREFIX}users_cloudphone`);
  assert.equal(migrationProductionKey("AUTO_PINGER_DATA"), `${MIGRATION_PRODUCTION_KEY_PREFIX}AUTO_PINGER_DATA`);
  assert.throws(() => migrationProductionKey("user_ips"), /allowlist/);
});

test("single-column record IDs use their source primary key and composite IDs use canonical JSON arrays", () => {
  assert.equal(sourceRecordIdSql(tableByName.get("users_cloudphone")), 'src."id"::text');
  assert.equal(
    sourceRecordIdSql(tableByName.get("friendships_cloudphone")),
    'jsonb_build_array(src."user_low_id"::text, src."user_high_id"::text)::text',
  );
  assert.equal(
    sourceRecordIdSql(tableByName.get("nish_ai_memory_cloudphone")),
    'jsonb_build_array(src."user_id"::text, src."note"::text)::text',
  );
  assert.throws(() => sourceRecordIdSql({ tableName: "user_ips", primaryKey: ["id"], binaryColumns: [] }), /allowlist/);
});

test("all source copy statements write only the new table and read only an allowlisted source", () => {
  for (const table of AIVEN_PRODUCTION_SOURCE_TABLES) {
    const sql = buildCopySql(table);
    assert.match(sql, /^INSERT INTO public\.nish_productions_data AS stored/i);
    assert.match(sql, new RegExp(`FROM public\\."${table.tableName}" AS src`, "i"));
    assert.match(sql, /ON CONFLICT \(production_key, record_id\) DO UPDATE/i);
    assert.doesNotMatch(sql, /\b(?:ALTER|DROP|DELETE)\b/i);
    assert.doesNotMatch(sql, /(?:UPDATE|DELETE)\s+(?:public\.)?"?(?!nish_productions_data\b)[A-Za-z_][A-Za-z0-9_]*"?\s+SET/i);
    assert.equal(migrationProductionKey(table.tableName).startsWith(MIGRATION_PRODUCTION_KEY_PREFIX), true);
  }
});

test("binary PDF data is explicitly encoded as base64 with a format marker", () => {
  const table = tableByName.get("nish_ai_chat_artifacts_cloudphone");
  const expression = sourceDataSql(table);
  assert.match(expression, /to_jsonb\(src\) - 'file_bytes'/);
  assert.match(expression, /encode\(src\."file_bytes", 'base64'\)/);
  assert.match(expression, /'file_bytes_encoding', 'base64'/);
  assert.match(buildCopySql(table), /file_bytes_encoding/);
  assert.match(buildVerificationSql(table), /file_bytes_encoding/);
  const checksumSql = buildArtifactChecksumSql();
  assert.match(checksumSql, /src\.file_bytes/);
  assert.match(checksumSql, /src\.sha256 AS source_sha256/);
  assert.match(checksumSql, /stored\.data->>'file_bytes'/);
  assert.match(checksumSql, /stored\.data->>'sha256'/);
  assert.match(checksumSql, /ORDER BY src\.id\s+LIMIT 1/);
  assert.doesNotMatch(checksumSql, /\b(?:INSERT|UPDATE|DELETE|ALTER|DROP)\b/i);
});

test("verification queries are read-only and compare complete source rows against the destination", () => {
  for (const table of AIVEN_PRODUCTION_SOURCE_TABLES) {
    const sql = buildVerificationSql(table);
    assert.match(sql, /^SELECT/i);
    assert.match(sql, /source_rows/);
    assert.match(sql, /target_rows/);
    assert.match(sql, /mismatched_rows/);
    assert.match(sql, /IS DISTINCT FROM/);
    assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|ALTER|DROP)\b/i);
  }
});

test("apply mode requires the exact explicit confirmation; dry-run is the safe default", () => {
  assert.deepEqual(parseMigrationArguments(["--dry-run"]), { mode: "dry-run" });
  assert.deepEqual(parseMigrationArguments(["--apply", "--confirm", MIGRATION_CONFIRMATION]), { mode: "apply" });
  assert.throws(() => parseMigrationArguments(["--apply", "--confirm", "yes"]), /confirmation phrase/);
  assert.throws(() => parseMigrationArguments(["--apply"]), /Use --dry-run/);
  assert.throws(() => parseMigrationArguments([]), /Use --dry-run/);
});

test("the imported schema DDL creates only the approved additive JSONB destination", () => {
  assert.match(NISH_PRODUCTIONS_DATA_SCHEMA_SQL, /^CREATE TABLE IF NOT EXISTS public\.nish_productions_data\b/i);
  assert.match(NISH_PRODUCTIONS_DATA_SCHEMA_SQL, /PRIMARY KEY\s*\(production_key,\s*record_id\)/i);
  assert.doesNotMatch(NISH_PRODUCTIONS_DATA_SCHEMA_SQL, /\b(?:ALTER|DROP|DELETE|UPDATE)\b/i);
  assert.doesNotMatch(NISH_PRODUCTIONS_DATA_SCHEMA_SQL, /users_cloudphone|user_ips|AUTO_PINGER_DATA|presence_/i);
});

test("dry-run inspects only schema/storage metadata and performs no database writes", async () => {
  const fake = fakeMigrationPool();
  const report = await runAivenProductionDataMigration({
    args: ["--dry-run"],
    env: { AIVEN_DATABASE_URL: "postgresql://user:password@localhost/test" },
    poolFactory: fake.poolFactory,
  });
  assert.equal(report.mode, "dry-run");
  assert.equal(report.writesPerformed, false);
  assert.equal(report.tables.length, 21);
  assert.equal(report.estimatedSourceBytes, "2520");
  assert.ok(fake.statements.every(({ sql }) => /^\s*SELECT\b/i.test(sql)));
  assert.ok(fake.statements.some(({ sql }) => sql.includes("array_agg(kcu.column_name::text ORDER BY kcu.ordinal_position)")));
});

test("preflight requires the artifact SHA-256 source column before any copy can run", async () => {
  const fake = fakeMigrationPool({ omitArtifactSha256Column: true });
  await assert.rejects(runAivenProductionDataMigration({
    args: ["--dry-run"],
    env: { AIVEN_DATABASE_URL: "postgresql://user:password@localhost/test" },
    poolFactory: fake.poolFactory,
  }), /SHA-256 checksum column is missing or incompatible/);
  assert.ok(fake.statements.every(({ sql }) => /^\s*SELECT\b/i.test(sql)));
});

test("apply writes only the shared JSONB table and verifies every approved source table", async () => {
  const fake = fakeMigrationPool();
  const report = await runAivenProductionDataMigration({
    args: ["--apply", "--confirm", MIGRATION_CONFIRMATION],
    env: {
      AIVEN_DATABASE_URL: "postgresql://user:password@localhost/test",
      NISH_PRODUCTIONS_DATA_MIGRATION_CONFIRM: MIGRATION_CONFIRMATION,
    },
    poolFactory: fake.poolFactory,
  });

  assert.equal(report.mode, "apply");
  assert.equal(report.targetTable, "public.nish_productions_data");
  assert.equal(report.tables.length, 21);
  assert.ok(report.tables.every(table => table.sourceRows === "1" && table.targetRows === "1" && table.mismatchedRows === "0"));
  assert.equal(tableByName.has("nish_ai_chat_artifacts_cloudphone"), true);
  assert.equal(report.tables.find(table => table.table === "nish_ai_chat_artifacts_cloudphone").binaryChecksumsVerified, "1");
  assert.equal(fake.statements.filter(({ sql }) => sql.startsWith("CREATE TABLE IF NOT EXISTS public.nish_productions_data")).length, 1);
  assert.equal(fake.statements.filter(({ sql }) => sql.startsWith("INSERT INTO public.nish_productions_data AS stored")).length, 21);
  assert.equal(fake.statements.filter(({ sql }) => sql.includes("AS source_rows")).length, 21);
  assert.ok(fake.statements.every(({ sql }) => !/^\s*(?:ALTER|DROP|DELETE)\b/i.test(sql)));
  assert.ok(fake.statements.every(({ sql }) => !/\b(?:UPDATE|DELETE)\s+(?:public\.)?"?(?:users_cloudphone|phones_cloudphone|chat_messages_cloudphone|friendships_cloudphone|message_requests_cloudphone|push_subscriptions_cloudphone|nish_ai_chat_artifacts_cloudphone|nish_ai_memory_cloudphone|AUTO_PINGER_DATA|site_metrics|presence_visit_keys|presence_service_visit_keys|presence_service_metrics|presence_production_visit_keys|presence_production_metrics|live_sessions|presence_aggregate_cache|nish_cloudphone_auth_attempts|nish_ai_chat_rate_limit_attempts|nish_server_issue_feed|AUTO_PINGER_SCHEMA_MIGRATIONS)"?\b/i.test(sql)));
});

test("artifact checksum or byte mismatch rolls back that table instead of reporting a verified copy", async () => {
  const fake = fakeMigrationPool({ corruptArtifactBytes: true });
  await assert.rejects(runAivenProductionDataMigration({
    args: ["--apply", "--confirm", MIGRATION_CONFIRMATION],
    env: {
      AIVEN_DATABASE_URL: "postgresql://user:password@localhost/test",
      NISH_PRODUCTIONS_DATA_MIGRATION_CONFIRM: MIGRATION_CONFIRMATION,
    },
    poolFactory: fake.poolFactory,
  }), /Artifact byte\/checksum verification failed/);
  assert.ok(fake.statements.some(({ sql }) => sql.trim() === "ROLLBACK"));
});

test("copy refuses to connect or write unless both CLI and workflow confirmations match", async () => {
  let poolCreations = 0;
  const poolFactory = () => { poolCreations++; throw new Error("Pool should not be created"); };
  await assert.rejects(runAivenProductionDataMigration({
    args: ["--apply", "--confirm", MIGRATION_CONFIRMATION],
    env: { AIVEN_DATABASE_URL: "postgresql://user:password@localhost/test" },
    poolFactory,
  }), /not confirmed by the migration environment/);
  assert.equal(poolCreations, 0);
});

test("GitHub workflow is manual-only, restricts runs to main, and scopes the Aiven secret to DB steps", async () => {
  const workflow = await readFile(new URL("../.github/workflows/aiven-production-data-copy.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^\s+(?:push|pull_request):/m);
  assert.match(workflow, /refs\/heads\/main/);
  assert.match(workflow, /COPY_21_AIVEN_PRODUCTION_TABLES/);
  assert.match(workflow, /AIVEN_DATABASE_URL: \$\{\{ secrets\.AIVEN_DATABASE_URL \}\}/);
  assert.match(workflow, /--dry-run/);
  assert.match(workflow, /--apply --confirm/);
});
