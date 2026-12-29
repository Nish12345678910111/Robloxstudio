import test from "node:test";
import assert from "node:assert/strict";
import {
  getTurnstileHostnames,
  getTurnstileSiteKey,
  TURNSTILE_MAX_TOKEN_CHARS,
  TURNSTILE_SITEVERIFY_URL,
  verifyTurnstileToken,
} from "../functions/_lib/turnstile.js";
import { onRequestGet as turnstileSiteKeyGet } from "../functions/api/turnstile/site-key.js";

const SITE_KEY = "0x4AAAAAAHGDTIDL30Dl7Ri3";
const HOST = "nishproductions.pages.dev";
const configuredEnv = {
  TURNSTILE_SITE_KEY: SITE_KEY,
  TURNSTILE_SECRET_KEY: "unit-test-only-secret",
  TURNSTILE_HOSTNAMES: HOST,
  CF_PAGES_BRANCH: "main",
};

function siteverifyResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("Turnstile configuration accepts one exact public site key and normalized production hostnames", () => {
  assert.equal(getTurnstileSiteKey(configuredEnv), SITE_KEY);
  assert.equal(getTurnstileSiteKey({ TURNSTILE_SITE_KEY: "  " }), "");
  assert.equal(getTurnstileSiteKey({ TURNSTILE_SITE_KEY: "0x bad key" }), "");
  assert.deepEqual([...getTurnstileHostnames({
    TURNSTILE_HOSTNAMES: "NishProductions.Pages.Dev.,nishproductions.pages.dev",
    CF_PAGES_BRANCH: "main",
  })], [HOST]);
  assert.equal(getTurnstileHostnames({ TURNSTILE_HOSTNAMES: "*.pages.dev", CF_PAGES_BRANCH: "main" }).size, 0);
  assert.equal(getTurnstileHostnames({ TURNSTILE_HOSTNAMES: "localhost", CF_PAGES_BRANCH: "main" }).size, 0);
  assert.equal(getTurnstileHostnames({ TURNSTILE_HOSTNAMES: "127.0.0.1", VERCEL_ENV: "production" }).size, 0);
  assert.deepEqual([...getTurnstileHostnames({ TURNSTILE_HOSTNAMES: "localhost", VERCEL_ENV: "preview" })], ["localhost"]);
});

test("the site-key endpoint publishes only the validated public key with no-store caching", async () => {
  const response = turnstileSiteKeyGet({ env: configuredEnv });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
  assert.deepEqual(await response.json(), { siteKey: SITE_KEY });
  const unavailable = turnstileSiteKeyGet({ env: {} });
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: "Security verification is temporarily unavailable." });
});

test("server-side Siteverify validates a single-use token, action, and the exact allowed frontend hostname", async () => {
  let requestUrl = "";
  let requestInit;
  const result = await verifyTurnstileToken({
    token: "valid-test-token",
    action: "login",
    remoteIp: "203.0.113.24",
    env: configuredEnv,
    fetchImpl: async (url, init) => {
      requestUrl = url;
      requestInit = init;
      return siteverifyResponse({ success: true, action: "login", hostname: HOST });
    },
  });
  assert.deepEqual(result, { ok: true, unavailable: false });
  assert.equal(requestUrl, TURNSTILE_SITEVERIFY_URL);
  assert.equal(requestInit.method, "POST");
  assert.match(requestInit.headers["content-type"], /application\/x-www-form-urlencoded/i);
  const body = new URLSearchParams(requestInit.body);
  assert.equal(body.get("secret"), configuredEnv.TURNSTILE_SECRET_KEY);
  assert.equal(body.get("response"), "valid-test-token");
  assert.equal(body.get("remoteip"), "203.0.113.24");
  assert.equal(body.has("action"), false, "the action is verified against Cloudflare's response rather than trusted from request input");
});

test("Siteverify rejects missing, oversized, failed, replayed, mismatched-action, and off-host tokens", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return siteverifyResponse({ success: true, action: "signup", hostname: "evil.example" });
  };
  assert.deepEqual(await verifyTurnstileToken({ token: "", action: "login", env: configuredEnv, fetchImpl }), { ok: false, unavailable: false });
  assert.deepEqual(await verifyTurnstileToken({ token: "x".repeat(TURNSTILE_MAX_TOKEN_CHARS + 1), action: "login", env: configuredEnv, fetchImpl }), { ok: false, unavailable: false });
  assert.deepEqual(await verifyTurnstileToken({ token: "token", action: "login bad", env: configuredEnv, fetchImpl }), { ok: false, unavailable: false });
  assert.equal(calls, 0, "malformed token data is rejected before contacting Siteverify");

  assert.deepEqual(await verifyTurnstileToken({ token: "replayed-token", action: "login", env: configuredEnv, fetchImpl }), { ok: false, unavailable: false });
  assert.deepEqual(await verifyTurnstileToken({ token: "wrong-action", action: "login", env: configuredEnv, fetchImpl: async () => siteverifyResponse({ success: true, action: "signup", hostname: HOST }) }), { ok: false, unavailable: false });
  assert.deepEqual(await verifyTurnstileToken({ token: "failed-token", action: "login", env: configuredEnv, fetchImpl: async () => siteverifyResponse({ success: false, action: "login", hostname: HOST }) }), { ok: false, unavailable: false });
});

test("missing production configuration and Siteverify outages fail closed as unavailable", async () => {
  assert.deepEqual(await verifyTurnstileToken({ token: "token", action: "login", env: {}, fetchImpl: async () => siteverifyResponse({ success: true }) }), { ok: false, unavailable: true });
  assert.deepEqual(await verifyTurnstileToken({ token: "token", action: "login", env: configuredEnv, fetchImpl: async () => { throw new Error("network unavailable"); } }), { ok: false, unavailable: true });
  assert.deepEqual(await verifyTurnstileToken({ token: "token", action: "login", env: configuredEnv, fetchImpl: async () => siteverifyResponse({}, 503) }), { ok: false, unavailable: true });
  assert.deepEqual(await verifyTurnstileToken({ token: "token", action: "login", env: configuredEnv, fetchImpl: async () => new Response("invalid JSON") }), { ok: false, unavailable: true });
});
