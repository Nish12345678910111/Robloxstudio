import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequestPost } from "../functions/api/auth.js";
import { isTurnstilePagePath } from "../functions/_lib/page-csp.js";

const sharedLoginSource = readFileSync(new URL("../cloudflare-pages/src/shared/Login.jsx", import.meta.url), "utf8");

const ORIGIN = "https://nishproductions.pages.dev";
const env = {
  DATABASE_URL: "postgres://test.example/accounts",
  SESSION_SECRET: "unit-test-session-secret-".padEnd(48, "s"),
  TURNSTILE_SECRET_KEY: "unit-test-only-secret",
  TURNSTILE_HOSTNAMES: "nishproductions.pages.dev",
  CF_PAGES_BRANCH: "main",
};

function authRequest({ mode = "login", token = "unit-test-token" } = {}) {
  return new Request(`${ORIGIN}/api/auth`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ mode, username: "alice", password: "not-used", "cf-turnstile-response": token }),
  });
}

function successfulSiteverify(action = "login", hostname = "nishproductions.pages.dev") {
  return async url => {
    assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    return new Response(JSON.stringify({ success: true, action, hostname }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

test("every shared sign-in and sign-up page provides a Turnstile token required by the auth endpoint", () => {
  for (const pathname of [
    "/home/account", "/home/account/login", "/home/account/signup", "/home/account/register",
    "/cloudphone/login", "/cloudphone/signup", "/chat/login", "/chat/signup",
    "/nishaichat/login", "/nishaichat/signup",
  ]) assert.equal(isTurnstilePagePath(pathname), true, `${pathname} receives Turnstile CSP permissions`);

  assert.match(sharedLoginSource, /useTurnstile\(mode === "register" \? "signup" : "login"\)/);
  assert.match(sharedLoginSource, /const turnstileToken = await turnstile\.requestToken\(\)/);
  assert.match(sharedLoginSource, /authBody\["cf-turnstile-response"\] = turnstileToken/);
  assert.match(sharedLoginSource, /turnstile\.status !== "ready"/);
  assert.match(sharedLoginSource, /turnstile\.reset\(\)/);
  assert.match(sharedLoginSource, /className="tiny turnstile-verification-note"/);
});

test("missing and invalid challenges are rejected before sign-in or registration side effects", async () => {
  let fetchCalls = 0;
  const missing = await onRequestPost({
    request: authRequest({ token: "" }),
    env,
    fetchImpl: async () => { fetchCalls++; throw new Error("should not be called"); },
  });
  assert.equal(missing.status, 403);
  assert.equal((await missing.json()).code, "TURNSTILE_INVALID");
  assert.equal(fetchCalls, 0);

  const wrongAction = await onRequestPost({
    request: authRequest({ mode: "register" }),
    env,
    fetchImpl: successfulSiteverify("login"),
  });
  assert.equal(wrongAction.status, 403);
  assert.equal((await wrongAction.json()).code, "TURNSTILE_INVALID");

  const wrongHost = await onRequestPost({
    request: authRequest(),
    env,
    fetchImpl: successfulSiteverify("login", "nishcloudphone.vercel.app"),
  });
  assert.equal(wrongHost.status, 403);
  assert.equal((await wrongHost.json()).code, "TURNSTILE_INVALID");
});

test("missing server configuration and Siteverify outages fail closed with a generic temporary response", async () => {
  const missingConfig = await onRequestPost({
    request: authRequest(),
    env: { ...env, TURNSTILE_SECRET_KEY: "" },
    fetchImpl: async () => { throw new Error("should not be called"); },
  });
  assert.equal(missingConfig.status, 503);
  assert.equal((await missingConfig.json()).code, "TURNSTILE_UNAVAILABLE");

  const outage = await onRequestPost({
    request: authRequest(),
    env,
    fetchImpl: async () => { throw new Error("upstream details are not returned"); },
  });
  assert.equal(outage.status, 503);
  const body = await outage.json();
  assert.equal(body.code, "TURNSTILE_UNAVAILABLE");
  assert.doesNotMatch(body.error, /upstream|secret|challenges\.cloudflare/i);
});
