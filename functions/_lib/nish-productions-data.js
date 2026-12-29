export const NISH_PRODUCTIONS_DATA_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS public.nish_productions_data (
  production_key TEXT NOT NULL,
  record_id TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT nish_productions_data_pk PRIMARY KEY (production_key, record_id)
)`;

export const NISH_PRODUCTIONS_DATA_UPSERT_SQL = `
  INSERT INTO public.nish_productions_data
    (production_key, record_id, data)
  VALUES ($1, $2, $3::jsonb)
  ON CONFLICT (production_key, record_id) DO UPDATE SET
    data = EXCLUDED.data,
    updated_at = now()
  RETURNING production_key, record_id, data, created_at, updated_at
`;

export const NISH_PRODUCTIONS_DATA_GET_SQL = `
  SELECT production_key, record_id, data, created_at, updated_at
  FROM public.nish_productions_data
  WHERE production_key = $1 AND record_id = $2
  LIMIT 1
`;

/**
 * Build a cached, injectable schema callback for the one-table path. `execute`
 * must run only the supplied statement; callers should not pass the broad
 * application schema initializer here.
 */
export function createNishProductionsDataSchemaEnsurer({
  execute,
  databaseKey,
  retry = operation => operation(),
  schemaRuns = new Map(),
} = {}) {
  if (typeof execute !== "function" || typeof databaseKey !== "function" || typeof retry !== "function" || !(schemaRuns instanceof Map)) {
    throw new TypeError("Production data schema setup requires a query, database key, retry, and cache.");
  }

  return async function ensureNishProductionsDataSchema(env) {
    const key = databaseKey(env);
    if (typeof key !== "string" || !key) throw new Error("Database is not configured");
    if (schemaRuns.has(key)) return schemaRuns.get(key);

    const ready = Promise.resolve().then(() => retry(
      () => execute(env, NISH_PRODUCTIONS_DATA_SCHEMA_SQL),
      env,
    ));
    schemaRuns.set(key, ready);
    try { await ready; }
    catch (error) {
      if (schemaRuns.get(key) === ready) schemaRuns.delete(key);
      throw error;
    }
    return ready;
  };
}

function requiredKey(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${label} must be a non-empty string.`);
  return value.trim();
}

function encodeJson(value) {
  if (value === undefined) throw new TypeError("Production data must be JSON-serializable.");
  try {
    const encoded = JSON.stringify(value);
    if (typeof encoded !== "string") throw new TypeError("Production data must be JSON-serializable.");
    return encoded;
  } catch {
    throw new TypeError("Production data must be JSON-serializable.");
  }
}

/**
 * Create a narrow repository for the additive shared JSONB table. The injected
 * schema callback must create only nish_productions_data; it must not invoke
 * the broader application schema bootstrap when a future feature opts in.
 */
export function createNishProductionsDataRepository({ execute, ensureSchema } = {}) {
  if (typeof execute !== "function" || typeof ensureSchema !== "function") {
    throw new TypeError("Production data storage requires query and schema functions.");
  }

  return Object.freeze({
    async upsert({ productionKey, recordId, data } = {}, env) {
      const key = requiredKey(productionKey, "productionKey");
      const id = requiredKey(recordId, "recordId");
      const encoded = encodeJson(data);
      await ensureSchema(env);
      const result = await execute(env, NISH_PRODUCTIONS_DATA_UPSERT_SQL, [key, id, encoded]);
      return result?.rows?.[0] || null;
    },

    async get(productionKey, recordId, env) {
      const key = requiredKey(productionKey, "productionKey");
      const id = requiredKey(recordId, "recordId");
      await ensureSchema(env);
      const result = await execute(env, NISH_PRODUCTIONS_DATA_GET_SQL, [key, id]);
      return result?.rows?.[0] || null;
    },
  });
}
