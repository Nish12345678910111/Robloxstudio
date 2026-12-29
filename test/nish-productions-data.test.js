import test from "node:test";
import assert from "node:assert/strict";
import {
  createNishProductionsDataRepository,
  createNishProductionsDataSchemaEnsurer,
  NISH_PRODUCTIONS_DATA_GET_SQL,
  NISH_PRODUCTIONS_DATA_SCHEMA_SQL,
  NISH_PRODUCTIONS_DATA_UPSERT_SQL,
} from "../functions/_lib/nish-productions-data.js";

const TEST_ENV = Object.freeze({ database: "test-only" });

test("the additive Aiven table has the requested columns and composite primary key only", () => {
  const sql = NISH_PRODUCTIONS_DATA_SCHEMA_SQL;
  assert.match(sql, /^CREATE TABLE IF NOT EXISTS public\.nish_productions_data\b/i);
  assert.match(sql, /production_key TEXT NOT NULL/i);
  assert.match(sql, /record_id TEXT NOT NULL/i);
  assert.match(sql, /data JSONB NOT NULL/i);
  assert.match(sql, /created_at TIMESTAMPTZ NOT NULL DEFAULT now\(\)/i);
  assert.match(sql, /updated_at TIMESTAMPTZ NOT NULL DEFAULT now\(\)/i);
  assert.match(sql, /PRIMARY KEY\s*\(production_key,\s*record_id\)/i);
  assert.doesNotMatch(sql, /\b(?:ALTER|DROP|DELETE|UPDATE)\b/i);
  assert.doesNotMatch(sql, /users_ips|users_cloudphone|chat_messages_cloudphone|AUTO_PINGER_DATA|presence_/i);
});

test("production JSON rows round-trip independently for different production keys", async () => {
  const rows = new Map();
  const statements = [];
  const schemaStatements = [];
  let ensureRequests = 0;
  let clock = 0;

  const isolatedSchema = createNishProductionsDataSchemaEnsurer({
    execute: async (_env, sql) => { schemaStatements.push(sql); },
    databaseKey: env => env.database,
  });
  const ensureSchema = async env => {
    ensureRequests++;
    await isolatedSchema(env);
  };

  async function execute(_env, sql, params = []) {
    statements.push({ sql, params });
    if (sql === NISH_PRODUCTIONS_DATA_UPSERT_SQL) {
      const [productionKey, recordId, encoded] = params;
      const compoundKey = `${productionKey}\u0000${recordId}`;
      const existing = rows.get(compoundKey);
      const now = `test-time-${++clock}`;
      const row = {
        production_key: productionKey,
        record_id: recordId,
        data: JSON.parse(encoded),
        created_at: existing?.created_at || now,
        updated_at: now,
      };
      rows.set(compoundKey, row);
      return { rows: [{ ...row }] };
    }
    if (sql === NISH_PRODUCTIONS_DATA_GET_SQL) {
      const [productionKey, recordId] = params;
      const row = rows.get(`${productionKey}\u0000${recordId}`);
      return { rows: row ? [{ ...row }] : [] };
    }
    throw new Error("Unexpected SQL statement in the isolated repository test.");
  }

  const repository = createNishProductionsDataRepository({ execute, ensureSchema });
  const monitor = await repository.upsert({
    productionKey: "autopinger",
    recordId: "monitor-001",
    data: { targetUrl: "https://example.test/health", intervalSeconds: 60 },
  }, TEST_ENV);
  const presence = await repository.upsert({
    productionKey: "presence",
    recordId: "homepage",
    data: { activeSessions: 12, totalVisits: 42 },
  }, TEST_ENV);

  assert.deepEqual((await repository.get("autopinger", "monitor-001", TEST_ENV))?.data, {
    targetUrl: "https://example.test/health",
    intervalSeconds: 60,
  });
  assert.deepEqual((await repository.get("presence", "homepage", TEST_ENV))?.data, {
    activeSessions: 12,
    totalVisits: 42,
  });
  assert.equal(monitor.production_key, "autopinger");
  assert.equal(presence.production_key, "presence");
  assert.equal(rows.size, 2);
  assert.equal(ensureRequests, 4);
  assert.deepEqual(schemaStatements, [NISH_PRODUCTIONS_DATA_SCHEMA_SQL]);
  assert.equal(statements.length, 4);
});

test("the real isolated schema callback and repository never issue SQL against existing tables", async () => {
  const statements = [];
  const schemaStatements = [];
  const ensureSchema = createNishProductionsDataSchemaEnsurer({
    execute: async (_env, sql) => { schemaStatements.push(sql); statements.push(sql); },
    databaseKey: env => env.database,
  });
  const repository = createNishProductionsDataRepository({
    execute: async (_env, sql) => { statements.push(sql); return { rows: [] }; },
    ensureSchema,
  });

  await repository.upsert({ productionKey: "future_feature", recordId: "one", data: { ok: true } }, TEST_ENV);
  await repository.get("future_feature", "one", TEST_ENV);

  assert.deepEqual(schemaStatements, [NISH_PRODUCTIONS_DATA_SCHEMA_SQL]);
  assert.deepEqual(statements, [
    NISH_PRODUCTIONS_DATA_SCHEMA_SQL,
    NISH_PRODUCTIONS_DATA_UPSERT_SQL,
    NISH_PRODUCTIONS_DATA_GET_SQL,
  ]);
  const combined = statements.join("\n");
  assert.match(combined, /public\.nish_productions_data/);
  assert.doesNotMatch(combined, /users_ips|users_cloudphone|chat_messages_cloudphone|AUTO_PINGER_DATA|presence_visit_keys|nish_ai_files_cloudphone/i);
  assert.doesNotMatch(combined, /\b(?:ALTER|DROP|DELETE)\b/i);
});

test("schema initialization is cached per database and retries cleanly after failure", async () => {
  let attempts = 0;
  const schemaRuns = new Map();
  const ensureSchema = createNishProductionsDataSchemaEnsurer({
    databaseKey: env => env.database,
    schemaRuns,
    execute: async (_env, sql) => {
      assert.equal(sql, NISH_PRODUCTIONS_DATA_SCHEMA_SQL);
      attempts++;
      if (attempts === 1) throw new Error("test failure");
    },
  });

  await assert.rejects(ensureSchema(TEST_ENV), /test failure/);
  assert.equal(schemaRuns.size, 0);
  await Promise.all([ensureSchema(TEST_ENV), ensureSchema(TEST_ENV)]);
  assert.equal(attempts, 2);
  assert.equal(schemaRuns.size, 1);
});

test("repository rejects missing keys and non-serializable JSON before issuing SQL", async () => {
  let calls = 0;
  const repository = createNishProductionsDataRepository({
    execute: async () => { calls++; return { rows: [] }; },
    ensureSchema: async () => { calls++; },
  });
  const circular = {};
  circular.self = circular;

  await assert.rejects(repository.upsert({ productionKey: " ", recordId: "one", data: {} }, TEST_ENV), /productionKey/);
  await assert.rejects(repository.upsert({ productionKey: "autopinger", recordId: "one", data: circular }, TEST_ENV), /JSON-serializable/);
  assert.equal(calls, 0);
});
