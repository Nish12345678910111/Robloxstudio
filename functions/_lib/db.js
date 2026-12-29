import { createHash } from "node:crypto";
import { Pool } from "pg";
import { hashPassword } from "./passwords.js";
import { getPostgresPoolRegistry } from "./postgres-pools.js";
import { createNishProductionsDataRepository, createNishProductionsDataSchemaEnsurer } from "./nish-productions-data.js";

const pools = getPostgresPoolRegistry("server");
const root = globalThis;
const schemaRuns = root.__ncpPagesSchemaRuns || (root.__ncpPagesSchemaRuns = new Map());
const nishProductionsDataSchemaRuns = root.__ncpNishProductionsDataSchemaRuns || (root.__ncpNishProductionsDataSchemaRuns = new Map());
export const AUTH_RATE_LIMIT_WINDOW_MS = 60_000;
export const DB_POOL_IDLE_TIMEOUT_MS = 1_000;
export const DB_SERVER_IDLE_SESSION_TIMEOUT_SECONDS = 5;
export const MAX_USER_ACCOUNT_COUNT = 25_000;
export const MAX_PHONE_HISTORY_ROWS_PER_USER = 50;
export const PHONE_CREATE_COOLDOWN_SECONDS = 8;
const AUTH_RATE_LIMIT_RETENTION_MS = 10 * 60_000;
const dbUrl = env => String(env.AIVEN_DATABASE_URL || env.DATABASE_URL || "");
export const dbConfigured = env => Boolean(dbUrl(env));

function pool(env) {
  const cs = dbUrl(env);
  if (!cs) throw new Error("Database is not configured");
  if (pools.has(cs)) return pools.get(cs);
  let connectionString = cs, ssl;
  try {
    const url = new URL(cs);
    const mode = url.searchParams.get("sslmode");
    if (mode) {
      url.searchParams.delete("sslmode");
      connectionString = url.toString();
      if (mode !== "disable") ssl = { rejectUnauthorized: !["require", "prefer", "allow"].includes(mode) };
    }
  } catch {}
  const p = new Pool({
    connectionString, ...(ssl ? { ssl } : {}),
    max: 1, idleTimeoutMillis: DB_POOL_IDLE_TIMEOUT_MS, connectionTimeoutMillis: 5000,
    query_timeout: 12000,
    // The public homepage and visitors can touch this pool briefly. Close an
    // idle socket quickly in Node, with PostgreSQL as a backstop when a warm
    // serverless isolate is suspended before the client timer runs.
    options: `-c idle_session_timeout=${DB_SERVER_IDLE_SESSION_TIMEOUT_SECONDS}s`,
    application_name: "nishcloudphone-pages", allowExitOnIdle: true,
  });
  // Consume idle pool errors without emitting driver or infrastructure details.
  p.on("error", () => {});
  pools.set(cs, p);
  return p;
}

const CONNECTION_ERRORS = new Set([
  "ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
  "57P01", "57P02", "57P03", "08000", "08003", "08006", "08001", "53300",
]);
export function isDatabaseConnectionError(error) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  if (CONNECTION_ERRORS.has(code) || /^08[A-Z0-9]{3}$/.test(code) || /^ECONN/.test(code)) return true;
  const message = String(error.message || "").toLowerCase();
  return [
    "connection terminated", "connection timeout", "server closed the connection",
    "too many connections", "too many clients", "remaining connection slots are reserved",
    "connection limit exceeded", "socket hang up", "econnreset", "proxy request failed",
    "cannot connect to the specified address", "getaddrinfo eai_again", "getaddrinfo enotfound",
  ].some(part => message.includes(part));
}
const isConnectionError = isDatabaseConnectionError;
function connectionRetryDelay(error, attempt = 0) {
  return error?.code === "53300"
    ? Math.min(2_000, 750 * (attempt + 1))
    : 250 * (attempt + 1);
}
async function resetPool(env) {
  const cs = dbUrl(env), old = pools.get(cs);
  pools.delete(cs);
  if (old) { try { await old.end(); } catch {} }
}

// Retry one idempotent operation after a dropped PostgreSQL connection. Never
// use this for arbitrary writes unless their conflict handling makes replay safe.
export async function retryConnectionOnce(operation, onRetry) {
  try { return await operation(); }
  catch (error) {
    if (!isConnectionError(error)) throw error;
    await onRetry?.(error);
    await new Promise(resolve => setTimeout(resolve, connectionRetryDelay(error)));
    return operation();
  }
}

// A connection can fail after PostgreSQL has committed a mutation but before
// the client receives its response. Retry only read-only statements; replaying
// INSERT/UPDATE/DELETE could duplicate or undo a successful operation.
const READ_ONLY_SQL = /^\s*(?:SELECT|SHOW|VALUES)\b/i;
async function query(env, sql, params = [], { attempts: requestedAttempts, timeoutMs } = {}) {
  const defaultAttempts = READ_ONLY_SQL.test(sql) ? 3 : 1;
  const attempts = Number.isSafeInteger(requestedAttempts) ? Math.max(1, Math.min(3, requestedAttempts)) : defaultAttempts;
  const statement = Number.isSafeInteger(timeoutMs) && timeoutMs > 0
    ? { text: sql, values: params, query_timeout: Math.min(timeoutMs, 12_000) }
    : null;
  let last;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { return statement ? await pool(env).query(statement) : await pool(env).query(sql, params); }
    catch (error) {
      last = error;
      if (!isConnectionError(error)) throw error;
      await resetPool(env);
      if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, connectionRetryDelay(error, attempt)));
    }
  }
  throw last;
}

// Provide a server-only pooled client for transactional Cloudflare Functions.
// The connection URL remains in this module's server runtime and is never
// returned or serialized to the browser.
export async function withDatabaseClient(env, operation) {
  if (!dbConfigured(env)) throw new Error("Database is not configured");
  const client = await pool(env).connect();
  let releaseError;
  try { return await operation(client); }
  catch (error) {
    if (isConnectionError(error)) releaseError = error;
    throw error;
  } finally { client.release(releaseError); }
}

const DDL = [
  `CREATE TABLE IF NOT EXISTS users_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), numeric_id BIGINT GENERATED BY DEFAULT AS IDENTITY (START WITH 1000000) UNIQUE NOT NULL, name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
      session_version INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_login_at TIMESTAMPTZ, last_seen_at TIMESTAMPTZ)`,
  `ALTER TABLE users_cloudphone ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE users_cloudphone ADD COLUMN IF NOT EXISTS text_share_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_cloudphone_username_lower_idx ON users_cloudphone (lower(username))`,
  `CREATE TABLE IF NOT EXISTS phones_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), phone_id TEXT NOT NULL UNIQUE,
      run_id BIGINT, owner_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'starting', edition TEXT NOT NULL DEFAULT 'android11',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), deleted_at TIMESTAMPTZ)`,
  `CREATE INDEX IF NOT EXISTS phones_cloudphone_owner_idx ON phones_cloudphone(owner_id, deleted_at)`,
  `CREATE INDEX IF NOT EXISTS phones_cloudphone_run_idx ON phones_cloudphone(run_id)`,
  `ALTER TABLE phones_cloudphone ADD COLUMN IF NOT EXISTS viewer_url TEXT`,
  `ALTER TABLE phones_cloudphone ADD COLUMN IF NOT EXISTS tunnel_url TEXT`,
  `ALTER TABLE phones_cloudphone ADD COLUMN IF NOT EXISTS phone_password TEXT`,
  `ALTER TABLE users_cloudphone ADD COLUMN IF NOT EXISTS numeric_id BIGINT GENERATED BY DEFAULT AS IDENTITY (START WITH 1000000)`,
  `ALTER TABLE users_cloudphone ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_cloudphone_numeric_id_idx ON users_cloudphone(numeric_id)`,
  `CREATE TABLE IF NOT EXISTS chat_messages_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sender_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      recipient_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      content TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      edited_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ,
      seen_at TIMESTAMPTZ,
      CHECK (sender_id <> recipient_id)
    )`,
  `CREATE INDEX IF NOT EXISTS chat_messages_cloudphone_pair_idx ON chat_messages_cloudphone(sender_id,recipient_id,created_at DESC,id DESC)`,
  `CREATE INDEX IF NOT EXISTS chat_messages_cloudphone_reverse_idx ON chat_messages_cloudphone(recipient_id,sender_id,created_at DESC,id DESC)`,

  `CREATE TABLE IF NOT EXISTS friendships_cloudphone (
      user_low_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      user_high_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      requested_by UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_low_id,user_high_id),
      CHECK (user_low_id < user_high_id),
      CHECK (requested_by = user_low_id OR requested_by = user_high_id)
    )`,
  `CREATE INDEX IF NOT EXISTS friendships_cloudphone_incoming_idx ON friendships_cloudphone(user_high_id,status,created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS friendships_cloudphone_outgoing_idx ON friendships_cloudphone(requested_by,status,created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS chat_messages_cloudphone_recipient_idx ON chat_messages_cloudphone(recipient_id,sender_id,seen_at)`,
  `CREATE TABLE IF NOT EXISTS message_requests_cloudphone (
      sender_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      recipient_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY(sender_id,recipient_id),
      CHECK(sender_id <> recipient_id)
    )`,
  `CREATE INDEX IF NOT EXISTS message_requests_recipient_idx ON message_requests_cloudphone(recipient_id,status,updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
  `CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions_cloudphone(user_id)`,
  `ALTER TABLE users_cloudphone ADD COLUMN IF NOT EXISTS signup_ip TEXT`,
  `ALTER TABLE users_cloudphone ADD COLUMN IF NOT EXISTS last_ip TEXT`,
  `CREATE INDEX IF NOT EXISTS users_cloudphone_signup_ip_idx ON users_cloudphone (signup_ip, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS nish_ai_chat_artifacts_cloudphone (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      request_key UUID NOT NULL,
      filename TEXT NOT NULL CHECK (char_length(filename) BETWEEN 5 AND 120),
      media_type TEXT NOT NULL DEFAULT 'application/pdf' CHECK (media_type = 'application/pdf'),
      file_bytes BYTEA NOT NULL CHECK (octet_length(file_bytes) BETWEEN 1 AND 8388608),
      sha256 TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
      page_count SMALLINT NOT NULL CHECK (page_count BETWEEN 1 AND 12),
      preview_spec JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      UNIQUE (user_id, request_key)
    )`,
  `CREATE INDEX IF NOT EXISTS nish_ai_chat_artifacts_owner_expiry_idx ON nish_ai_chat_artifacts_cloudphone(user_id, expires_at DESC, id)`,
  `CREATE INDEX IF NOT EXISTS nish_ai_chat_artifacts_expiry_idx ON nish_ai_chat_artifacts_cloudphone(expires_at)`,
  `CREATE TABLE IF NOT EXISTS nish_ai_memory_cloudphone (
      user_id UUID NOT NULL REFERENCES users_cloudphone(id) ON DELETE CASCADE,
      note TEXT NOT NULL CHECK (char_length(note) BETWEEN 1 AND 500),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, note))`,
  `CREATE INDEX IF NOT EXISTS nish_ai_memory_user_created_idx ON nish_ai_memory_cloudphone(user_id, created_at ASC)`,
  `CREATE TABLE IF NOT EXISTS nish_cloudphone_auth_attempts (
      address_hash TEXT PRIMARY KEY,
      attempt_times TIMESTAMPTZ[] NOT NULL DEFAULT ARRAY[]::TIMESTAMPTZ[],
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS nish_cloudphone_auth_attempts_updated_idx ON nish_cloudphone_auth_attempts(updated_at)`,
  `CREATE TABLE IF NOT EXISTS nish_ai_chat_rate_limit_attempts (
      rate_key_hash TEXT PRIMARY KEY CHECK (rate_key_hash ~ '^[a-f0-9]{64}$'),
      attempt_times TIMESTAMPTZ[] NOT NULL DEFAULT ARRAY[]::TIMESTAMPTZ[],
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS nish_ai_chat_rate_limit_attempts_updated_idx ON nish_ai_chat_rate_limit_attempts(updated_at)`,
  `CREATE TABLE IF NOT EXISTS nish_server_issue_feed (
      service TEXT NOT NULL,
      issue_code TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active','resolved')),
      first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
      resolved_at TIMESTAMPTZ,
      occurrences INTEGER NOT NULL DEFAULT 1 CHECK (occurrences BETWEEN 1 AND 1000000),
      PRIMARY KEY (service, issue_code)
    )`,
];

export async function dbHealth(env) {
  if (!dbConfigured(env)) return { ok: false };
  try { await query(env, "SELECT 1"); return { ok: true }; }
  catch { return { ok: false }; }
}

async function initializeSchema(env) {
  const client = await pool(env).connect();
  let releaseError;
  try {
    await client.query("SET lock_timeout = '4s'");
    for (const sql of DDL) await client.query(sql);
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    throw error;
  } finally { client.release(releaseError); }
  await ensureAdmin(env);
  await query(env, "SELECT 1 FROM phones_cloudphone LIMIT 1");
}

export async function ensureSchema(env) {
  const cs = dbUrl(env);
  if (!cs) throw new Error("Database is not configured");
  if (schemaRuns.has(cs)) return schemaRuns.get(cs);

  // DDL is idempotent; a brief Aiven restart/OOM disconnect can safely retry
  // once with a fresh pool instead of failing the user's first login attempt.
  const ready = retryConnectionOnce(() => initializeSchema(env), () => resetPool(env));
  schemaRuns.set(cs, ready);
  try { await ready; }
  catch (error) {
    if (schemaRuns.get(cs) === ready) schemaRuns.delete(cs);
    throw error;
  }
  return ready;
}

/** Create only the additive shared JSONB table, without running other DDL. */
export const ensureNishProductionsDataSchema = createNishProductionsDataSchemaEnsurer({
  execute: (env, sql) => query(env, sql),
  databaseKey: dbUrl,
  retry: (operation, env) => retryConnectionOnce(operation, () => resetPool(env)),
  schemaRuns: nishProductionsDataSchemaRuns,
});

const nishProductionsDataRepository = createNishProductionsDataRepository({
  execute: (env, sql, params) => query(env, sql, params),
  ensureSchema: ensureNishProductionsDataSchema,
});

/** Store/update one production-owned JSON document using its namespaced key. */
export const upsertNishProductionData = nishProductionsDataRepository.upsert;

/** Read one JSON document without querying or touching any other table. */
export const getNishProductionData = nishProductionsDataRepository.get;

// Keep login and registration throttles durable across serverless isolates.
// The opaque key and per-key advisory lock follow the Postgres authentication
// attempt pattern used by nish_ai_api_auth_attempts.
export async function recordAuthRateLimitAttempt(key, limit, env, now = Date.now()) {
  const rawKey = String(key || "").trim().slice(0, 512);
  if (!rawKey) throw new Error("An authentication rate-limit key is required.");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError("The authentication rate limit is invalid.");
  if (!dbConfigured(env)) throw new Error("Database is not configured");

  const addressHash = createHash("sha256").update(rawKey, "utf8").digest("hex");
  const numericNow = Number(now);
  const nowMs = Number.isFinite(numericNow) ? numericNow : Date.now();
  const nowDate = new Date(nowMs);
  if (!Number.isFinite(nowDate.getTime())) throw new RangeError("The authentication rate-limit time is invalid.");

  const client = await pool(env).connect();
  let inTransaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`ncp-auth-rate:${addressHash}`]);
    const { rows } = await client.query(
      "SELECT attempt_times FROM public.nish_cloudphone_auth_attempts WHERE address_hash=$1 FOR UPDATE", [addressHash]);
    const stored = Array.isArray(rows[0]?.attempt_times) ? rows[0].attempt_times : [];
    const recent = stored.flatMap(value => {
      const attemptedAt = value instanceof Date ? value.getTime() : new Date(value).getTime();
      return Number.isFinite(attemptedAt) && nowMs - attemptedAt < AUTH_RATE_LIMIT_WINDOW_MS
        ? [new Date(attemptedAt)]
        : [];
    });
    recent.push(nowDate);
    const attempts = recent.slice(-limit - 1);
    const allowed = attempts.length <= limit;
    await client.query(`INSERT INTO public.nish_cloudphone_auth_attempts(address_hash,attempt_times,updated_at)
      VALUES($1,$2::timestamptz[],$3)
      ON CONFLICT(address_hash) DO UPDATE SET attempt_times=EXCLUDED.attempt_times,updated_at=EXCLUDED.updated_at`,
    [addressHash, attempts, nowDate]);

    // Prune stale identities in small indexed batches; discarded rows are far
    // older than the one-minute decision window and contain no raw identifiers.
    await client.query(`DELETE FROM public.nish_cloudphone_auth_attempts
      WHERE address_hash IN (
        SELECT address_hash FROM public.nish_cloudphone_auth_attempts
        WHERE updated_at<$1 ORDER BY updated_at LIMIT 100
      )`, [new Date(nowMs - AUTH_RATE_LIMIT_RETENTION_MS)]);
    await client.query("COMMIT");
    inTransaction = false;

    const unlockAt = attempts.length > limit
      ? new Date(attempts[attempts.length - limit].getTime() + AUTH_RATE_LIMIT_WINDOW_MS).getTime()
      : nowMs;
    return {
      allowed,
      attemptCount: attempts.length,
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((unlockAt - nowMs) / 1_000)),
    };
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

const AI_CHAT_RATE_LIMIT_RETENTION_MS = 2 * 60 * 60_000;

/**
 * Atomically consume one or more durable rolling-window rate-limit buckets.
 * Bucket keys are hashed before storage or advisory-lock use; only timestamps,
 * digests, and update times are persisted. Blocked retries are not counted.
 */
export async function consumeDatabaseRateLimits(buckets, env, now = Date.now()) {
  if (!Array.isArray(buckets) || buckets.length < 1 || buckets.length > 8) {
    throw new RangeError("The database rate-limit buckets are invalid.");
  }
  if (!dbConfigured(env)) throw new Error("Database is not configured");
  const nowMs = Number(now);
  const nowDate = new Date(nowMs);
  if (!Number.isFinite(nowMs) || !Number.isFinite(nowDate.getTime())) throw new RangeError("The database rate-limit time is invalid.");

  const normalized = buckets.map(bucket => {
    const key = String(bucket?.key || "").trim();
    const limit = Number(bucket?.limit);
    const windowMs = Number(bucket?.windowMs);
    if (!key || key.length > 512 || !Number.isSafeInteger(limit) || limit < 1 || limit > 10_000
      || !Number.isSafeInteger(windowMs) || windowMs < 1_000 || windowMs > 24 * 60 * 60_000) {
      throw new RangeError("A database rate-limit bucket is invalid.");
    }
    return {
      rateKeyHash: createHash("sha256").update(key, "utf8").digest("hex"),
      limit,
      windowMs,
      recent: [],
      storedCount: 0,
    };
  }).sort((a, b) => a.rateKeyHash.localeCompare(b.rateKeyHash));
  if (new Set(normalized.map(bucket => bucket.rateKeyHash)).size !== normalized.length) {
    throw new RangeError("Database rate-limit bucket keys must be unique.");
  }

  const client = await pool(env).connect();
  let inTransaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    for (const bucket of normalized) {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`ncp-ai-rate:${bucket.rateKeyHash}`]);
    }

    for (const bucket of normalized) {
      const { rows } = await client.query(
        "SELECT attempt_times FROM public.nish_ai_chat_rate_limit_attempts WHERE rate_key_hash=$1 FOR UPDATE",
        [bucket.rateKeyHash],
      );
      const stored = Array.isArray(rows[0]?.attempt_times) ? rows[0].attempt_times : [];
      bucket.storedCount = stored.length;
      bucket.recent = stored.flatMap(value => {
        const attemptedAt = value instanceof Date ? value.getTime() : new Date(value).getTime();
        return Number.isFinite(attemptedAt) && nowMs - attemptedAt < bucket.windowMs ? [new Date(attemptedAt)] : [];
      }).sort((a, b) => a.getTime() - b.getTime());
    }

    const limitedBuckets = normalized.filter(bucket => bucket.recent.length >= bucket.limit);
    const limited = limitedBuckets.length > 0;
    const unlockAt = limited
      ? Math.max(...limitedBuckets.map(bucket => bucket.recent[bucket.recent.length - bucket.limit].getTime() + bucket.windowMs))
      : nowMs;

    for (const bucket of normalized) {
      const attempts = limited ? bucket.recent : [...bucket.recent, nowDate];
      if (!limited || attempts.length !== bucket.storedCount) {
        if (attempts.length) {
          const updatedAt = limited ? attempts.at(-1) : nowDate;
          await client.query(`INSERT INTO public.nish_ai_chat_rate_limit_attempts(rate_key_hash,attempt_times,updated_at)
            VALUES($1,$2::timestamptz[],$3)
            ON CONFLICT(rate_key_hash) DO UPDATE SET attempt_times=EXCLUDED.attempt_times,updated_at=EXCLUDED.updated_at`,
          [bucket.rateKeyHash, attempts, updatedAt]);
        } else if (bucket.storedCount) {
          await client.query("DELETE FROM public.nish_ai_chat_rate_limit_attempts WHERE rate_key_hash=$1", [bucket.rateKeyHash]);
        }
      }
    }

    await client.query(`DELETE FROM public.nish_ai_chat_rate_limit_attempts
      WHERE rate_key_hash IN (
        SELECT rate_key_hash FROM public.nish_ai_chat_rate_limit_attempts
        WHERE updated_at<$1 ORDER BY updated_at LIMIT 100
      )`, [new Date(nowMs - AI_CHAT_RATE_LIMIT_RETENTION_MS)]);
    await client.query("COMMIT");
    inTransaction = false;

    return {
      limited,
      retryAfterSeconds: limited ? Math.max(1, Math.ceil((unlockAt - nowMs) / 1_000)) : 0,
    };
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function ensureAdmin(env) {
  const password = String(env.ADMIN_PASSWORD || "");
  if (!password) return;
  const { rows } = await query(env, `SELECT id FROM users_cloudphone WHERE role='admin' LIMIT 1`);
  if (rows.length) return;
  const passwordHash = await hashPassword(password);
  await query(env,
    `INSERT INTO users_cloudphone (name, username, password_hash, role) VALUES ('Administrator','admin',$1,'admin') ON CONFLICT (username) DO NOTHING`,
    [passwordHash]);
}

// Serialize registrations by IP inside Postgres so two concurrent requests
// cannot both pass the one-signup-per-IP/30-day rule.
export async function createUser(name, username, password, ip, env) {
  if (ip) {
    const { rows } = await query(env,
      `SELECT 1 FROM users_cloudphone WHERE signup_ip=$1 AND created_at > now()-interval '30 days' LIMIT 1`, [ip]);
    if (rows.length) return { blockedByIp: true };
  }
  const passwordHash = await hashPassword(password);
  const client = await pool(env).connect();
  let inTransaction = false, releaseError;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    // Serialize new accounts across isolates so the static global ceiling is
    // enforced even when several registrations race at the final slot.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["ncp-user-account-cap-v1"]);
    const accountCount = await client.query("SELECT COUNT(*)::bigint AS account_count FROM users_cloudphone");
    if (Number(accountCount.rows?.[0]?.account_count) >= MAX_USER_ACCOUNT_COUNT) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return { accountLimitReached: true };
    }
    if (ip) {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`ncp-signup:${ip}`]);
      const { rows } = await client.query(
        `SELECT 1 FROM users_cloudphone WHERE signup_ip=$1 AND created_at > now()-interval '30 days' LIMIT 1`, [ip]);
      if (rows.length) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return { blockedByIp: true };
      }
    }
    let result;
    try {
      result = await client.query(
        `INSERT INTO users_cloudphone (name, username, password_hash, signup_ip, last_ip) VALUES ($1,$2,$3,$4,$4) RETURNING id,numeric_id,name,username,role,session_version`,
        [name, username, passwordHash, ip || null]);
    } catch (error) {
      if (error.code === "23505") {
        await client.query("ROLLBACK");
        inTransaction = false;
        return { usernameTaken: true };
      }
      throw error;
    }
    await client.query("COMMIT");
    inTransaction = false;
    return result.rows[0];
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function findUser(username, env) {
  // Login lookups fail quickly during a database incident rather than spending
  // several retry windows before the route can return a generic service error.
  const { rows } = await query(env, `SELECT * FROM users_cloudphone WHERE lower(username)=lower($1) LIMIT 1`, [username], { attempts: 1, timeoutMs: 4_000 });
  return rows[0] || null;
}
export async function findUserById(id, env) {
  // Session verification is a latency-sensitive protected-access gate. One
  // bounded lookup is enough; callers fail closed and can safely retry later.
  const { rows } = await query(env, `SELECT id,numeric_id,name,username,role,last_seen_at,session_version FROM users_cloudphone WHERE id=$1 LIMIT 1`, [id], { attempts: 1, timeoutMs: 4_000 });
  return rows[0] || null;
}

export async function listTextShareIds(userId, env) {
  const { rows } = await query(env, "SELECT text_share_ids FROM users_cloudphone WHERE id=$1 LIMIT 1", [userId]);
  return Array.isArray(rows[0]?.text_share_ids)
    ? [...new Set(rows[0].text_share_ids.filter(id => typeof id === "string" && /^[A-Za-z0-9_-]{12}$/.test(id)))].slice(0, 100)
    : [];
}

export async function addTextShareId(userId, shareId, env, maxShares = 100) {
  if (!/^[A-Za-z0-9_-]{12}$/.test(String(shareId || ""))) throw new TypeError("The shared text ID is invalid.");
  const limit = Number(maxShares);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError("The shared text account limit is invalid.");
  const client = await pool(env).connect();
  let inTransaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    const { rows } = await client.query("SELECT text_share_ids FROM users_cloudphone WHERE id=$1 FOR UPDATE", [userId]);
    if (!rows[0]) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return null;
    }
    const current = Array.isArray(rows[0].text_share_ids)
      ? [...new Set(rows[0].text_share_ids.filter(id => typeof id === "string" && /^[A-Za-z0-9_-]{12}$/.test(id)))]
      : [];
    if (current.includes(shareId)) {
      await client.query("COMMIT");
      inTransaction = false;
      return current;
    }
    if (current.length >= limit) {
      const error = new Error("This account has reached the active shared-text limit.");
      error.code = "TEXT_SHARE_ACCOUNT_LIMIT";
      throw error;
    }
    current.push(shareId);
    await client.query("UPDATE users_cloudphone SET text_share_ids=$2::text[] WHERE id=$1", [userId, current]);
    await client.query("COMMIT");
    inTransaction = false;
    return current;
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function removeTextShareIds(shareIds, env) {
  const ids = [...new Set((Array.isArray(shareIds) ? shareIds : [shareIds])
    .filter(id => typeof id === "string" && /^[A-Za-z0-9_-]{12}$/.test(id)))].slice(0, 100);
  if (!ids.length) return { rowCount: 0 };
  return query(env, `UPDATE users_cloudphone
    SET text_share_ids = ARRAY(
      SELECT existing_id FROM unnest(text_share_ids) AS existing(existing_id)
      WHERE NOT (existing_id = ANY($1::text[]))
    )
    WHERE text_share_ids && $1::text[]`, [ids]);
}

export async function updateUserAccount(id, { name, username, passwordHash = null }, env) {
  const { rows } = await query(env, `UPDATE users_cloudphone
    SET name=$2,username=$3,password_hash=COALESCE($4,password_hash),
        session_version=session_version+1,last_seen_at=now()
    WHERE id=$1
    RETURNING id,numeric_id,name,username,role,last_seen_at,session_version`,
  [id,name,username,passwordHash]);
  return rows[0] || null;
}

export async function revokeUserSessions(id, env) {
  const { rows } = await query(env, `UPDATE users_cloudphone SET session_version=session_version+1 WHERE id=$1 RETURNING id`, [id]);
  return Boolean(rows[0]);
}

export async function touchLogin(id, env) { return query(env, `UPDATE users_cloudphone SET last_login_at=now(),last_seen_at=now() WHERE id=$1`, [id]); }
export async function touchPresence(id, env) {
  return query(env, `UPDATE users_cloudphone SET last_seen_at=now()
    WHERE id=$1 AND (last_seen_at IS NULL OR last_seen_at <= now()-interval '30 seconds')`, [id]);
}
export async function findUserByNumericId(numericId, env) {
  const { rows } = await query(env, `SELECT id,numeric_id,name,username,role,last_seen_at FROM users_cloudphone WHERE numeric_id=$1 LIMIT 1`, [numericId]);
  return rows[0] || null;
}
export async function listUsers(env) {
  const { rows } = await query(env, `SELECT numeric_id,name,username,role,created_at,last_seen_at,
    COALESCE(last_seen_at,last_login_at) AS last_online_at,
    COALESCE(last_seen_at > now()-interval '90 seconds',false) AS online
    FROM users_cloudphone ORDER BY COALESCE(last_seen_at > now()-interval '90 seconds',false) DESC, COALESCE(last_seen_at,last_login_at,created_at) DESC, numeric_id ASC LIMIT 1000`);
  return rows;
}

const friendProjection = `SELECT u.numeric_id,u.name,u.username,u.role,
  COALESCE(u.last_seen_at > now()-interval '90 seconds',false) AS online,
  COALESCE(u.last_seen_at,u.last_login_at,u.created_at) AS last_online_at`;
export async function listFriendData(userId, env) {
  const base = `FROM friendships_cloudphone f JOIN users_cloudphone u
    ON u.id = CASE WHEN f.user_low_id=$1 THEN f.user_high_id ELSE f.user_low_id END`;
  const [friends,incoming,outgoing] = await Promise.all([
    query(env, `${friendProjection} ${base} WHERE (f.user_low_id=$1 OR f.user_high_id=$1) AND f.status='accepted' ORDER BY u.username`,[userId]),
    query(env, `${friendProjection} ${base} WHERE f.user_high_id=$1 AND f.status='pending' AND f.requested_by<>$1 ORDER BY f.created_at DESC`,[userId]),
    query(env, `${friendProjection} ${base} WHERE (f.user_low_id=$1 OR f.user_high_id=$1) AND f.status='pending' AND f.requested_by=$1 ORDER BY f.created_at DESC`,[userId])
  ]);
  const map = rows => rows.map(row => ({ numericId:Number(row.numeric_id),name:row.name,username:row.username,role:row.role,online:row.online,lastOnline:row.last_online_at }));
  return { friends:map(friends.rows), incomingRequests:map(incoming.rows), outgoingRequests:map(outgoing.rows) };
}
export async function createFriendRequest(userId, otherId, env) {
  const { rows } = await query(env, `INSERT INTO friendships_cloudphone(user_low_id,user_high_id,requested_by)
    VALUES(CASE WHEN $1::uuid < $2::uuid THEN $1::uuid ELSE $2::uuid END,
           CASE WHEN $1::uuid < $2::uuid THEN $2::uuid ELSE $1::uuid END,$1)
    ON CONFLICT(user_low_id,user_high_id) DO NOTHING
    RETURNING user_low_id,user_high_id,requested_by,status`,[userId,otherId]);
  if (rows[0]) return { created:true, status:rows[0].status, requestedByMe:true };
  const existing = await getFriendship(userId,otherId,env);
  return { created:false, status:existing?.status || null, requestedByMe:existing?.requested_by===userId };
}
export async function getFriendship(userId, otherId, env) {
  const { rows } = await query(env, `SELECT user_low_id,user_high_id,requested_by,status FROM friendships_cloudphone
    WHERE user_low_id=CASE WHEN $1::uuid < $2::uuid THEN $1::uuid ELSE $2::uuid END
      AND user_high_id=CASE WHEN $1::uuid < $2::uuid THEN $2::uuid ELSE $1::uuid END LIMIT 1`,[userId,otherId]);
  return rows[0] || null;
}
export async function respondFriendRequest(userId, otherId, action, env) {
  if (action === "accept") {
    const { rows } = await query(env, `UPDATE friendships_cloudphone SET status='accepted',updated_at=now()
      WHERE user_low_id=CASE WHEN $1::uuid < $2::uuid THEN $1::uuid ELSE $2::uuid END
        AND user_high_id=CASE WHEN $1::uuid < $2::uuid THEN $2::uuid ELSE $1::uuid END
        AND status='pending' AND requested_by<>$1
      RETURNING status`,[userId,otherId]);
    if (rows[0]) {
      await query(env, `UPDATE message_requests_cloudphone SET status='accepted',updated_at=now()
        WHERE sender_id=$2 AND recipient_id=$1 AND status='pending'`, [userId,otherId]);
      return true;
    }
    return false;
  }
  const { rows } = await query(env, `DELETE FROM friendships_cloudphone
    WHERE user_low_id=CASE WHEN $1::uuid < $2::uuid THEN $1::uuid ELSE $2::uuid END
      AND user_high_id=CASE WHEN $1::uuid < $2::uuid THEN $2::uuid ELSE $1::uuid END
      AND status='pending' AND requested_by<>$1 RETURNING status`,[userId,otherId]);
  return Boolean(rows[0]);
}
export async function removeFriendship(userId, otherId, env) {
  const { rows } = await query(env, `DELETE FROM friendships_cloudphone
    WHERE user_low_id=CASE WHEN $1::uuid < $2::uuid THEN $1::uuid ELSE $2::uuid END
      AND user_high_id=CASE WHEN $1::uuid < $2::uuid THEN $2::uuid ELSE $1::uuid END
    RETURNING status,requested_by`,[userId,otherId]);
  return rows[0] || null;
}
export async function getChatMessages(meId, otherId, beforeAt, beforeId, limit, env) {
  const params=[meId,otherId];
  let cursor="";
  if(beforeAt && beforeId){ params.push(beforeAt,beforeId); cursor=` AND (created_at,id) < ($3::timestamptz,$4::uuid)`; }
  params.push(limit);
  const { rows }=await query(env, `SELECT id,sender_id,recipient_id,content,created_at,edited_at,deleted_at,seen_at
    FROM chat_messages_cloudphone
    WHERE ((sender_id=$1 AND recipient_id=$2) OR (sender_id=$2 AND recipient_id=$1))${cursor}
    ORDER BY created_at DESC,id DESC LIMIT $${params.length}`,params);
  return rows.reverse();
}
export async function sendChatMessage(senderId, recipientId, content, env) {
  const { rows }=await query(env, `INSERT INTO chat_messages_cloudphone(sender_id,recipient_id,content)
    VALUES($1,$2,$3) RETURNING id,sender_id,recipient_id,content,created_at,edited_at,deleted_at,seen_at`,[senderId,recipientId,content]);
  return rows[0];
}
export async function editChatMessage(messageId, senderId, content, env) {
  const { rows }=await query(env, `UPDATE chat_messages_cloudphone SET content=$3,edited_at=now()
    WHERE id=$1 AND sender_id=$2 AND deleted_at IS NULL
    RETURNING id,sender_id,recipient_id,content,created_at,edited_at,deleted_at,seen_at`,[messageId,senderId,content]);
  return rows[0] || null;
}
export async function deleteChatMessage(messageId, senderId, env) {
  const { rows }=await query(env, `UPDATE chat_messages_cloudphone SET content='',deleted_at=now(),edited_at=NULL
    WHERE id=$1 AND sender_id=$2 AND deleted_at IS NULL RETURNING id`,[messageId,senderId]);
  return rows[0] || null;
}
export async function markChatSeen(viewerId, otherId, env) {
  return query(env, `UPDATE chat_messages_cloudphone SET seen_at=now()
    WHERE sender_id=$2 AND recipient_id=$1 AND seen_at IS NULL AND deleted_at IS NULL`,[viewerId,otherId]);
}

export async function getMessageRequest(senderId, recipientId, env) {
  const { rows } = await query(env, `SELECT status FROM message_requests_cloudphone WHERE sender_id=$1 AND recipient_id=$2 LIMIT 1`, [senderId,recipientId]);
  return rows[0]?.status || null;
}
export async function createMessageRequest(senderId, recipientId, env) {
  const { rows } = await query(env, `INSERT INTO message_requests_cloudphone(sender_id,recipient_id,status)
    VALUES($1,$2,'pending') ON CONFLICT(sender_id,recipient_id) DO UPDATE SET updated_at=now()
    RETURNING status`, [senderId,recipientId]);
  return rows[0]?.status || null;
}
export async function listMessageRequests(recipientId, env) {
  const { rows } = await query(env, `SELECT u.numeric_id,u.name,u.username,u.role,
      COALESCE(u.last_seen_at > now()-interval '90 seconds',false) AS online,
      COALESCE(u.last_seen_at,u.last_login_at,u.created_at) AS last_online_at,
      m.content AS preview,m.created_at AS message_at
    FROM message_requests_cloudphone r
    JOIN users_cloudphone u ON u.id=r.sender_id
    LEFT JOIN LATERAL (
      SELECT content,created_at FROM chat_messages_cloudphone
      WHERE sender_id=r.sender_id AND recipient_id=r.recipient_id AND deleted_at IS NULL
      ORDER BY created_at DESC,id DESC LIMIT 1
    ) m ON true
    WHERE r.recipient_id=$1 AND r.status='pending'
    ORDER BY COALESCE(m.created_at,r.updated_at) DESC`, [recipientId]);
  return rows.map(row=>({numericId:Number(row.numeric_id),name:row.name,username:row.username,role:row.role,
    online:row.online,lastOnline:row.last_online_at,preview:row.preview||"",messageAt:row.message_at}));
}
export async function respondMessageRequest(recipientId, senderId, action, env) {
  const status=action==="accept"?"accepted":"declined";
  const { rows } = await query(env, `UPDATE message_requests_cloudphone SET status=$3,updated_at=now()
    WHERE recipient_id=$1 AND sender_id=$2 AND status='pending' RETURNING status`, [recipientId,senderId,status]);
  return Boolean(rows[0]);
}
export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 5;
const PUSH_ENDPOINT_RE = /^https:\/\//i;
const PUSH_KEY_RE = /^[A-Za-z0-9_-]+={0,2}$/;

export async function savePushSubscription(userId, subscription, env) {
  const owner = String(userId || "");
  const endpoint = String(subscription?.endpoint || "");
  const p256dh = String(subscription?.keys?.p256dh || "");
  const auth = String(subscription?.keys?.auth || "");
  if (!owner || endpoint.length > 2048 || !PUSH_ENDPOINT_RE.test(endpoint)
    || p256dh.length < 16 || p256dh.length > 256 || !PUSH_KEY_RE.test(p256dh)
    || auth.length < 16 || auth.length > 128 || !PUSH_KEY_RE.test(auth)) {
    throw Object.assign(new TypeError("Push subscription fields are invalid."), { code: "PUSH_SUBSCRIPTION_INVALID" });
  }
  let parsedEndpoint;
  try { parsedEndpoint = new URL(endpoint); } catch {}
  if (!parsedEndpoint || parsedEndpoint.protocol !== "https:" || parsedEndpoint.username || parsedEndpoint.password) {
    throw Object.assign(new TypeError("Push subscription endpoint is invalid."), { code: "PUSH_SUBSCRIPTION_INVALID" });
  }

  const client = await pool(env).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`ncp-push-subscriptions:${owner}`]);
    const existing = await client.query("SELECT user_id FROM push_subscriptions_cloudphone WHERE endpoint=$1 FOR UPDATE", [endpoint]);
    if (existing.rows[0] && String(existing.rows[0].user_id) !== owner) {
      throw Object.assign(new Error("This push endpoint is already attached to another account."), { code: "PUSH_SUBSCRIPTION_OWNED" });
    }
    if (!existing.rows[0]) {
      const count = await client.query("SELECT count(*)::integer AS subscription_count FROM push_subscriptions_cloudphone WHERE user_id=$1", [owner]);
      if (Number(count.rows[0]?.subscription_count) >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
        throw Object.assign(new Error("This account has reached its push subscription limit."), { code: "PUSH_SUBSCRIPTION_LIMIT" });
      }
    }
    const saved = await client.query(`INSERT INTO push_subscriptions_cloudphone(user_id,endpoint,p256dh,auth)
      VALUES($1,$2,$3,$4) ON CONFLICT(endpoint) DO UPDATE SET
        p256dh=EXCLUDED.p256dh,auth=EXCLUDED.auth,updated_at=now()
      WHERE push_subscriptions_cloudphone.user_id=EXCLUDED.user_id
      RETURNING id`, [owner, endpoint, p256dh, auth]);
    if (!saved.rows[0]) throw Object.assign(new Error("This push endpoint is already attached to another account."), { code: "PUSH_SUBSCRIPTION_OWNED" });
    await client.query("COMMIT");
    transaction = false;
    return saved.rows[0];
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}
export async function listPushSubscriptions(userId, env) {
  const { rows } = await query(env, `SELECT endpoint,p256dh,auth FROM push_subscriptions_cloudphone WHERE user_id=$1 LIMIT ${MAX_PUSH_SUBSCRIPTIONS_PER_USER}`, [userId]);
  return rows;
}
export async function deletePushSubscription(endpoint, userId, env) {
  return query(env, `DELETE FROM push_subscriptions_cloudphone WHERE endpoint=$1 AND user_id=$2`, [endpoint, userId]);
}

export async function saveLastIp(id, ip, env) {
  return query(env, `UPDATE users_cloudphone SET last_ip=$2
    WHERE id=$1 AND last_ip IS DISTINCT FROM $2`, [id, ip]);
}

export async function deleteUserAccount(id, env) {
  const client = await pool(env).connect();
  let transaction = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    // Auto Pinger may not have been initialized in this database. Isolate the
    // optional cleanup so a missing worker table does not abort account removal.
    await client.query("SAVEPOINT nish_account_monitor_cleanup");
    try {
      await client.query('DELETE FROM public."AUTO_PINGER_DATA" WHERE user_id=$1', [id]);
      await client.query("RELEASE SAVEPOINT nish_account_monitor_cleanup");
    } catch (error) {
      await client.query("ROLLBACK TO SAVEPOINT nish_account_monitor_cleanup").catch(() => {});
      await client.query("RELEASE SAVEPOINT nish_account_monitor_cleanup").catch(() => {});
      if (error?.code !== "42P01") throw error;
    }
    const result = await client.query("DELETE FROM users_cloudphone WHERE id=$1 RETURNING id", [id]);
    await client.query("COMMIT");
    transaction = false;
    return result;
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export const AI_CHAT_ARTIFACT_MAX_BYTES = 8 * 1024 * 1024;
export const AI_CHAT_ARTIFACT_MAX_COUNT = 2;
export const AI_CHAT_ARTIFACT_MAX_USER_BYTES = 16 * 1024 * 1024;
export const AI_CHAT_ARTIFACT_TTL_SECONDS = 24 * 60 * 60;
const AI_CHAT_ARTIFACT_ROW_OVERHEAD_BYTES = 512;
const AI_CHAT_ARTIFACT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class AIChatArtifactQuotaError extends Error {
  constructor(code = "AI_CHAT_ARTIFACT_QUOTA_EXCEEDED") {
    super(code === "AI_CHAT_ARTIFACT_COUNT_QUOTA_EXCEEDED"
      ? "This account has reached its temporary PDF download limit. Remove an older PDF or try again after an existing download expires."
      : "Temporary PDF storage is full for this account. Remove an older PDF or try again after an existing download expires.");
    this.name = "AIChatArtifactQuotaError";
    this.code = code;
  }
}

function aiChatArtifactRecord(row, includeBytes = false) {
  if (!row) return null;
  const expiresAt = row.expires_at ?? row.expiresAt ?? null;
  const createdAt = row.created_at ?? row.createdAt ?? null;
  const record = {
    id: String(row.id || ""),
    filename: String(row.filename || ""),
    mediaType: String(row.media_type || row.mediaType || "application/pdf"),
    size: Number(row.file_size ?? row.size) || 0,
    sha256: String(row.sha256 || ""),
    pageCount: Number(row.page_count ?? row.pageCount) || 0,
    previewSpec: row.preview_spec ?? row.previewSpec ?? null,
    createdAt: createdAt ? new Date(createdAt).toISOString() : null,
    expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
  };
  if (includeBytes) {
    const bytes = row.file_bytes ?? row.bytes;
    record.bytes = bytes instanceof Uint8Array ? new Uint8Array(bytes) : new Uint8Array(bytes || []);
  }
  return record;
}

const AI_CHAT_ARTIFACT_RETURNING = `id,filename,media_type,octet_length(file_bytes)::integer AS file_size,sha256,page_count,preview_spec,created_at,expires_at`;

export async function saveAIChatArtifact(userId, requestKey, artifact, env, limits = {}) {
  const key = String(requestKey || "");
  const filename = String(artifact?.filename || "");
  const bytes = artifact?.bytes instanceof Uint8Array ? artifact.bytes : null;
  const pageCount = Number(artifact?.pageCount);
  const sha256 = String(artifact?.sha256 || "").toLowerCase();
  const previewSpec = artifact?.previewSpec;
  let previewJson;
  try { previewJson = JSON.stringify(previewSpec); } catch {}
  const maxBytes = Math.min(AI_CHAT_ARTIFACT_MAX_BYTES, Number(limits.maxBytes) || AI_CHAT_ARTIFACT_MAX_BYTES);
  const maxCount = Math.min(AI_CHAT_ARTIFACT_MAX_COUNT, Number(limits.maxCount) || AI_CHAT_ARTIFACT_MAX_COUNT);
  const maxUserBytes = Math.min(AI_CHAT_ARTIFACT_MAX_USER_BYTES, Number(limits.maxUserBytes) || AI_CHAT_ARTIFACT_MAX_USER_BYTES);
  const ttlSeconds = Math.min(AI_CHAT_ARTIFACT_TTL_SECONDS, Number(limits.ttlSeconds) || AI_CHAT_ARTIFACT_TTL_SECONDS);
  if (!AI_CHAT_ARTIFACT_UUID_RE.test(key)) throw new TypeError("PDF registration request key is invalid.");
  if (!/^[A-Za-z0-9_. ()-]{1,116}\.pdf$/i.test(filename) || filename.includes("..")) throw new TypeError("PDF filename is invalid.");
  if (artifact?.mediaType !== "application/pdf" || !bytes?.byteLength || bytes.byteLength > maxBytes) throw new RangeError(`Generated PDF bytes must contain 1-${maxBytes} bytes.`);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new TypeError("Generated PDF checksum is invalid.");
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 12 || previewSpec?.pageCount !== pageCount || !previewJson || Buffer.byteLength(previewJson, "utf8") > 180_000) {
    throw new TypeError("Generated PDF page metadata is invalid.");
  }
  if (!Number.isSafeInteger(maxCount) || maxCount < 1 || !Number.isSafeInteger(maxUserBytes) || maxUserBytes < 1 || !Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1) {
    throw new TypeError("PDF registration limits are invalid.");
  }

  const operation = async () => {
    const client = await pool(env).connect();
    let transaction = false, releaseError;
    try {
      await client.query("BEGIN");
      transaction = true;
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`nish-ai-artifacts:${userId}`]);
      await client.query(`DELETE FROM nish_ai_chat_artifacts_cloudphone
        WHERE id IN (SELECT id FROM nish_ai_chat_artifacts_cloudphone WHERE expires_at <= now() ORDER BY expires_at LIMIT 100)`);
      // A per-owner sweep keeps expired previews from blocking a fresh quota
      // check even when a shared cleanup batch is already exhausted.
      await client.query("DELETE FROM nish_ai_chat_artifacts_cloudphone WHERE user_id=$1 AND expires_at<=now()", [userId]);
      const existing = await client.query(
        `SELECT ${AI_CHAT_ARTIFACT_RETURNING} FROM nish_ai_chat_artifacts_cloudphone
         WHERE user_id=$1 AND request_key=$2 AND expires_at>now() LIMIT 1 FOR UPDATE`, [userId, key]);
      if (existing.rows[0]) {
        await client.query("COMMIT");
        transaction = false;
        return { ...aiChatArtifactRecord(existing.rows[0]), created: false };
      }
      const usage = await client.query(
        `SELECT count(*)::integer AS artifact_count,
          COALESCE(sum(octet_length(file_bytes) + octet_length(preview_spec::text) + $2),0)::bigint AS storage_bytes
         FROM nish_ai_chat_artifacts_cloudphone WHERE user_id=$1 AND expires_at>now()`, [userId, AI_CHAT_ARTIFACT_ROW_OVERHEAD_BYTES]);
      const count = Number(usage.rows[0]?.artifact_count) || 0;
      const usedBytes = Number(usage.rows[0]?.storage_bytes) || 0;
      const newArtifactBytes = bytes.byteLength + Buffer.byteLength(previewJson, "utf8") + AI_CHAT_ARTIFACT_ROW_OVERHEAD_BYTES;
      if (count >= maxCount) throw new AIChatArtifactQuotaError("AI_CHAT_ARTIFACT_COUNT_QUOTA_EXCEEDED");
      if (usedBytes + newArtifactBytes > maxUserBytes) throw new AIChatArtifactQuotaError();
      const inserted = await client.query(
        `INSERT INTO nish_ai_chat_artifacts_cloudphone
          (user_id,request_key,filename,media_type,file_bytes,sha256,page_count,preview_spec,expires_at)
         VALUES ($1,$2,$3,'application/pdf',$4,$5,$6,$7::jsonb,now()+($8::integer*interval '1 second'))
         RETURNING ${AI_CHAT_ARTIFACT_RETURNING}`,
        [userId, key, filename, Buffer.from(bytes), sha256, pageCount, previewJson, ttlSeconds]);
      await client.query("COMMIT");
      transaction = false;
      return { ...aiChatArtifactRecord(inserted.rows[0]), created: true };
    } catch (error) {
      if (isConnectionError(error)) releaseError = error;
      if (transaction) await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(releaseError); }
  };
  return retryConnectionOnce(operation, () => resetPool(env));
}

export async function getAIChatArtifact(userId, artifactId, env) {
  if (!AI_CHAT_ARTIFACT_UUID_RE.test(String(artifactId || ""))) return null;
  const { rows } = await query(env,
    `SELECT ${AI_CHAT_ARTIFACT_RETURNING},file_bytes FROM nish_ai_chat_artifacts_cloudphone
     WHERE user_id=$1 AND id=$2 AND expires_at>now() LIMIT 1`, [userId, artifactId]);
  return aiChatArtifactRecord(rows[0], true);
}

export async function deleteAIChatArtifact(userId, artifactId, env) {
  if (!AI_CHAT_ARTIFACT_UUID_RE.test(String(artifactId || ""))) return false;
  const { rows } = await query(env,
    `DELETE FROM nish_ai_chat_artifacts_cloudphone WHERE user_id=$1 AND id=$2 RETURNING id`, [userId, artifactId]);
  return Boolean(rows[0]);
}

export class AIMemoryQuotaError extends Error {
  constructor() { super("Persistent account memory is full. Remove an older note before saving another."); this.name = "AIMemoryQuotaError"; this.code = "AI_MEMORY_QUOTA_EXCEEDED"; }
}

export async function listAIMemoryNotes(userId, env) {
  const { rows } = await query(env, `SELECT note,created_at FROM nish_ai_memory_cloudphone WHERE user_id=$1 ORDER BY created_at ASC,note ASC LIMIT 20`, [userId]);
  return rows;
}

export async function addAIMemoryNote(userId, note, env, { maxNotes = 20, maxChars = 10_000 } = {}) {
  const client = await pool(env).connect();
  let transaction = false, releaseError;
  try {
    await client.query("BEGIN");
    transaction = true;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`nish-ai-memory:${userId}`]);
    const { rows } = await client.query(`SELECT note FROM nish_ai_memory_cloudphone WHERE user_id=$1 ORDER BY created_at ASC,note ASC`, [userId]);
    if (rows.some(row => row.note === note)) {
      await client.query("COMMIT");
      transaction = false;
      return { added: false, notes: rows.map(row => row.note) };
    }
    const totalChars = rows.reduce((total, row) => total + String(row.note || "").length, 0);
    if (rows.length >= maxNotes || totalChars + note.length > maxChars) throw new AIMemoryQuotaError();
    await client.query(`INSERT INTO nish_ai_memory_cloudphone(user_id,note) VALUES($1,$2)`, [userId, note]);
    await client.query("COMMIT");
    transaction = false;
    return { added: true, notes: [...rows.map(row => row.note), note] };
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function deleteAIMemoryNotes(userId, env) {
  return query(env, `DELETE FROM nish_ai_memory_cloudphone WHERE user_id=$1`, [userId]);
}

// The user row lock serializes the active-session cap, per-account cooldown,
// and small retained history across serverless isolates.
export async function createPhoneRow(ownerId, phoneId, edition, env, maxActive = null) {
  const client = await pool(env).connect();
  let inTransaction = false, releaseError;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    await client.query(`SELECT id FROM users_cloudphone WHERE id=$1 FOR UPDATE`, [ownerId]);
    await client.query(`DELETE FROM phones_cloudphone
      WHERE owner_id=$1 AND (deleted_at IS NOT NULL OR status IN ('completed','failed','stopped','busy'))
        AND updated_at < now()-interval '7 days'`, [ownerId]);
    const latest = await client.query(`SELECT created_at FROM phones_cloudphone
      WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 1`, [ownerId]);
    const lastCreatedAt = latest.rows[0]?.created_at ? new Date(latest.rows[0].created_at).getTime() : 0;
    if (lastCreatedAt > 0 && Date.now() - lastCreatedAt < PHONE_CREATE_COOLDOWN_SECONDS * 1_000) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return { rateLimited: true };
    }
    const history = await client.query("SELECT count(*)::integer AS c FROM phones_cloudphone WHERE owner_id=$1", [ownerId]);
    if (Number(history.rows[0]?.c) >= MAX_PHONE_HISTORY_ROWS_PER_USER) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return { historyLimitReached: true };
    }
    if (maxActive !== null) {
      const { rows } = await client.query(
        `SELECT count(*)::int AS c FROM phones_cloudphone
         WHERE owner_id=$1 AND deleted_at IS NULL
           AND status IN ('starting','queued','in_progress','running','deleting')`, [ownerId]);
      if (rows[0].c >= maxActive) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return null;
      }
    }
    const { rows } = await client.query(
      `INSERT INTO phones_cloudphone (owner_id,phone_id,edition) VALUES ($1,$2,$3) RETURNING *`, [ownerId, phoneId, edition]);
    await client.query("COMMIT");
    inTransaction = false;
    return rows[0];
  } catch (error) {
    if (isConnectionError(error)) releaseError = error;
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(releaseError); }
}

export async function listPhoneRows(user, env) {
  const { rows } = user.role === "admin"
    ? await query(env, `SELECT p.*,u.username AS owner_username FROM phones_cloudphone p LEFT JOIN users_cloudphone u ON u.id=p.owner_id WHERE p.deleted_at IS NULL ORDER BY p.created_at DESC LIMIT 200`)
    : await query(env, `SELECT p.*,u.username AS owner_username FROM phones_cloudphone p LEFT JOIN users_cloudphone u ON u.id=p.owner_id WHERE p.deleted_at IS NULL AND p.owner_id=$1 ORDER BY p.created_at DESC LIMIT 200`, [user.id]);
  return rows;
}
export async function listOwnerPhoneRows(ownerId, env) {
  const { rows } = await query(env,
    `SELECT p.*,u.username AS owner_username FROM phones_cloudphone p JOIN users_cloudphone u ON u.id=p.owner_id WHERE p.owner_id=$1 ORDER BY p.created_at DESC`, [ownerId]);
  return rows;
}
export async function linkRun(phoneId, runId, status, env) {
  return query(env, `UPDATE phones_cloudphone SET run_id=COALESCE(run_id,$2),status=$3,updated_at=now() WHERE phone_id=$1 AND deleted_at IS NULL`, [phoneId, runId || null, status]);
}
export async function getPhoneRowById(phoneId, env) {
  const { rows } = await query(env, `SELECT * FROM phones_cloudphone WHERE phone_id=$1 AND deleted_at IS NULL LIMIT 1`, [phoneId]);
  return rows[0] || null;
}
export async function getPhoneByRun(runId, env) {
  const { rows } = await query(env, `SELECT * FROM phones_cloudphone WHERE run_id=$1 AND deleted_at IS NULL LIMIT 1`, [runId]);
  return rows[0] || null;
}
export async function deletePhoneRow(phoneId, env) { return query(env, `DELETE FROM phones_cloudphone WHERE phone_id=$1`, [phoneId]); }
export async function markPhoneDeletedByRun(runId, env) { return query(env, `DELETE FROM phones_cloudphone WHERE run_id=$1`, [runId]); }
export async function getPhoneForUser(user, id, env) {
  const { rows } = await query(env,
    `SELECT p.*,u.username AS owner_username FROM phones_cloudphone p LEFT JOIN users_cloudphone u ON u.id=p.owner_id
     WHERE p.deleted_at IS NULL AND (p.phone_id=$1 OR p.run_id::text=$1) AND ($2 OR p.owner_id=$3) LIMIT 1`,
    [id, user.role === "admin", user.id]);
  return rows[0] || null;
}
export async function setPhoneStatus(phoneId, status, env) {
  return query(env, `UPDATE phones_cloudphone SET status=$2,updated_at=now() WHERE phone_id=$1`, [phoneId, status]);
}
