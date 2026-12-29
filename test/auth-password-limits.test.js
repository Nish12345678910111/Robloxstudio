import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { AUTH_MAX_PASSWORD_CHARS, onRequestPost } from "../functions/api/auth.js";

const ORIGIN = "https://nishcloudphone.test";
const env = {
  DATABASE_URL: "postgres://password-limit-test.example/accounts",
  DATABASE_CONNECTION_KEY: "password-limit-test-connection-key-".padEnd(64, "k"),
  SESSION_SECRET: "password-limit-test-session-secret-".padEnd(48, "s"),
  TURNSTILE_SECRET_KEY: "password-limit-test-turnstile-secret",
  TURNSTILE_HOSTNAMES: "nishcloudphone.test",
  VERCEL_ENV: "preview",
};
const originalConnect = Pool.prototype.connect;
const originalQuery = Pool.prototype.query;
const queries = [];

function installFakePostgres() {
  Pool.prototype.connect = async function connect() {
    return {
      async query(sqlValue, params = []) {
        const sql = String(sqlValue).replace(/\s+/g, " ").trim();
        queries.push({ sql, params: [...params] });
        if (/^SELECT attempt_times FROM public\.nish_cloudphone_auth_attempts/i.test(sql)) return { rows: [] };
        return { rows: [] };
      },
      release() {},
    };
  };
  Pool.prototype.query = async function query(sqlValue, params = []) {
    const text = typeof sqlValue === "object" ? sqlValue.text : sqlValue;
    const values = typeof sqlValue === "object" ? sqlValue.values || [] : params;
    const sql = String(text).replace(/\s+/g, " ").trim();
    queries.push({ sql, params: [...values] });
    return { rows: [] };
  };
}

function authRequest(mode, password, fields = {}) {
  return new Request(`${ORIGIN}/api/auth`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ mode, username: "alice", password, ...fields, "cf-turnstile-response": "unit-test-turnstile-token" }),
  });
}

async function submitAuth({ request }) {
  const body = await request.clone().json();
  return onRequestPost({
    request,
    env,
    fetchImpl: async () => new Response(JSON.stringify({
      success: true,
      action: body.mode === "register" ? "signup" : "login",
      hostname: "nishcloudphone.test",
    }), { status: 200, headers: { "content-type": "application/json" } }),
  });
}

before(installFakePostgres);
after(() => {
  Pool.prototype.connect = originalConnect;
  Pool.prototype.query = originalQuery;
});

test("registration accepts 256-character passwords and rejects longer ones consistently with account settings", async () => {
  assert.equal(AUTH_MAX_PASSWORD_CHARS, 256);
  const exactLimit = await submitAuth({
    request: authRequest("register", "p".repeat(AUTH_MAX_PASSWORD_CHARS), {
      name: "Alice Example", agree: false,
    }),
    env,
  });
  assert.equal(exactLimit.status, 400);
  assert.match((await exactLimit.json()).error, /tick the box/);

  const tooLong = await submitAuth({
    request: authRequest("register", "p".repeat(AUTH_MAX_PASSWORD_CHARS + 1), {
      name: "Alice Example", agree: true,
    }),
    env,
  });
  assert.equal(tooLong.status, 400);
  assert.equal((await tooLong.json()).error, "Password must be 256 characters or fewer.");
});

test("login rejects passwords above the shared 256-character account limit", async () => {
  const tooLong = await submitAuth({
    request: authRequest("login", "p".repeat(AUTH_MAX_PASSWORD_CHARS + 1)),
    env,
  });
  assert.equal(tooLong.status, 400);
  assert.equal((await tooLong.json()).error, "Password must be 256 characters or fewer.");

  const exactLimit = await submitAuth({
    request: authRequest("login", "p".repeat(AUTH_MAX_PASSWORD_CHARS)),
    env,
  });
  assert.equal(exactLimit.status, 401);
  assert.equal((await exactLimit.json()).error, "Wrong username or password.");
  assert.ok(queries.some(({ sql }) => /lower\(username\)=lower\(\$1\)/i.test(sql)), "the exact-limit password passes validation and reaches account lookup");
});
