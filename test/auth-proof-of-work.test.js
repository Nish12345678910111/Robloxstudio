import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Pool } from "pg";
import { GET as vercelApiGet } from "../app/api/[[...path]]/route.js";
import { onRequestPost as authPost } from "../functions/api/auth.js";
import { onRequestGet as authChallengeGet } from "../functions/api/auth/challenge.js";
import { solveAuthProofOfWork } from "../cloudflare-pages/src/shared/auth-proof-of-work.js";
import {
  AUTH_PROOF_DIFFICULTY_BITS,
  AUTH_PROOF_TTL_SECONDS,
  createAuthProofChallenge,
  hasLeadingZeroBits,
  verifyAuthProofOfWork,
} from "../functions/_lib/auth-proof-of-work.js";

const PAGES_ORIGIN = "https://nishproductions.pages.dev";
const VERCEL_ORIGIN = "https://nishcloudphone.vercel.app";
const TEST_IP = "203.0.113.41";
const DATABASE_CONNECTION_KEY = "auth-proof-of-work-connection-key-".padEnd(64, "k");
const env = {
  DATABASE_URL: "postgres://auth-proof-of-work-test.example/accounts",
  SESSION_SECRET: "auth-proof-of-work-test-session-secret-".padEnd(48, "s"),
  CF_PAGES_BRANCH: "main",
};

function challengeRequest({ action = "login", origin = PAGES_ORIGIN, ip = TEST_IP } = {}) {
  return new Request(`${PAGES_ORIGIN}/api/auth/challenge?action=${encodeURIComponent(action)}`, {
    headers: { ...(origin ? { origin } : {}), "cf-connecting-ip": ip },
  });
}

function findProof(challenge, difficultyBits = AUTH_PROOF_DIFFICULTY_BITS) {
  for (let counter = 0; counter < 10_000_000; counter++) {
    const proof = String(counter);
    const digest = createHash("sha256").update(`nish-auth-pow-v1:${challenge}:${proof}`, "utf8").digest();
    if (hasLeadingZeroBits(digest, difficultyBits)) return proof;
  }
  throw new Error("Test proof search exceeded its safety bound.");
}

test("first-party fallback issues no-key challenges and rejects malformed or cross-origin requests", async () => {
  const response = await authChallengeGet({ request: challengeRequest(), env });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
  const issued = await response.json();
  assert.equal(issued.method, "proof-of-work");
  assert.equal(issued.difficultyBits, AUTH_PROOF_DIFFICULTY_BITS);
  assert.ok(issued.expiresAt > Date.now());
  assert.ok(issued.expiresAt <= Date.now() + AUTH_PROOF_TTL_SECONDS * 1_000 + 1_000);
  assert.equal("TURNSTILE_SITE_KEY" in env, false);
  assert.equal("TURNSTILE_SECRET_KEY" in env, false);

  const invalidAction = await authChallengeGet({ request: challengeRequest({ action: "reset-password" }), env });
  assert.equal(invalidAction.status, 400);
  const crossOrigin = await authChallengeGet({ request: challengeRequest({ origin: "https://evil.example" }), env });
  assert.equal(crossOrigin.status, 403);
  const missingSecret = await authChallengeGet({ request: challengeRequest(), env: {} });
  assert.equal(missingSecret.status, 503);
});

test("browser proof solver produces a proof accepted by the server verifier", async () => {
  const issued = createAuthProofChallenge({ action: "login", remoteIp: TEST_IP, env });
  const proof = await solveAuthProofOfWork(issued.challenge, issued.difficultyBits);
  assert.equal(verifyAuthProofOfWork({ challenge: issued.challenge, proof, action: "login", remoteIp: TEST_IP, env }), true);
});

test("signed proof-of-work is short-lived, action- and IP-bound, and tamper resistant", () => {
  const now = 1_800_000_000_000;
  const issued = createAuthProofChallenge({ action: "login", remoteIp: TEST_IP, env, now });
  assert.ok(issued);
  const proof = findProof(issued.challenge);
  assert.equal(verifyAuthProofOfWork({ challenge: issued.challenge, proof, action: "login", remoteIp: TEST_IP, env, now }), true);
  assert.equal(verifyAuthProofOfWork({ challenge: issued.challenge, proof, action: "signup", remoteIp: TEST_IP, env, now }), false);
  assert.equal(verifyAuthProofOfWork({ challenge: issued.challenge, proof, action: "login", remoteIp: "203.0.113.42", env, now }), false);
  assert.equal(verifyAuthProofOfWork({ challenge: issued.challenge, proof: "not-a-proof", action: "login", remoteIp: TEST_IP, env, now }), false);
  const tamperedChallenge = `${issued.challenge[0] === "A" ? "B" : "A"}${issued.challenge.slice(1)}`;
  assert.equal(verifyAuthProofOfWork({ challenge: tamperedChallenge, proof, action: "login", remoteIp: TEST_IP, env, now }), false);
  assert.equal(verifyAuthProofOfWork({ challenge: issued.challenge, proof, action: "login", remoteIp: TEST_IP, env: { ...env, SESSION_SECRET: "different-session-secret-".padEnd(48, "d") }, now }), false);
  assert.equal(verifyAuthProofOfWork({ challenge: issued.challenge, proof, action: "login", remoteIp: TEST_IP, env, now: issued.expiresAt + 1_000 }), false);
  assert.equal(createAuthProofChallenge({ action: "other", remoteIp: TEST_IP, env, now }), null);
});

test("trusted Vercel catch-all dispatches the first-party challenge route", async () => {
  const previousConnectionKey = process.env.DATABASE_CONNECTION_KEY;
  const previousSessionSecret = process.env.SESSION_SECRET;
  process.env.DATABASE_CONNECTION_KEY = DATABASE_CONNECTION_KEY;
  process.env.SESSION_SECRET = env.SESSION_SECRET;
  try {
    const request = new Request(`${VERCEL_ORIGIN}/api/auth/challenge?action=signup`, {
      headers: {
        origin: VERCEL_ORIGIN,
        "x-ncp-api-proxy": "cloudflare-pages",
        "x-database-connection-key": DATABASE_CONNECTION_KEY,
      },
    });
    const response = await vercelApiGet(request, { params: Promise.resolve({ path: ["auth", "challenge"] }) });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.method, "proof-of-work");
    assert.equal(verifyAuthProofOfWork({
      challenge: body.challenge,
      proof: findProof(body.challenge),
      action: "signup",
      remoteIp: "local",
      env: process.env,
    }), true);
  } finally {
    if (previousConnectionKey === undefined) delete process.env.DATABASE_CONNECTION_KEY;
    else process.env.DATABASE_CONNECTION_KEY = previousConnectionKey;
    if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSessionSecret;
  }
});

test("auth accepts the signed fallback without Turnstile and blocks proof replay", async () => {
  const challengeResponse = await authChallengeGet({ request: challengeRequest(), env });
  const issued = await challengeResponse.json();
  const proof = findProof(issued.challenge);
  const makeAuthRequest = () => new Request(`${PAGES_ORIGIN}/api/auth`, {
    method: "POST",
    headers: {
      origin: PAGES_ORIGIN,
      "content-type": "application/json",
      "cf-connecting-ip": TEST_IP,
    },
    body: JSON.stringify({
      mode: "login",
      username: "unknown-user",
      password: "not-used",
      "nish-auth-challenge": issued.challenge,
      "nish-auth-proof": proof,
    }),
  });

  const originalConnect = Pool.prototype.connect;
  const originalQuery = Pool.prototype.query;
  const authAttempts = new Map();
  const query = async (statement, parameters = []) => {
    const text = typeof statement === "object" ? statement.text : String(statement);
    const values = typeof statement === "object" ? statement.values || [] : parameters;
    if (/SELECT attempt_times FROM public\.nish_cloudphone_auth_attempts WHERE address_hash=\$1 FOR UPDATE/i.test(text)) {
      return { rows: authAttempts.has(values[0]) ? [{ attempt_times: authAttempts.get(values[0]) }] : [] };
    }
    if (/INSERT INTO public\.nish_cloudphone_auth_attempts\(address_hash,attempt_times,updated_at\)/i.test(text)) {
      authAttempts.set(values[0], values[1]);
    }
    return { rows: [] };
  };
  Pool.prototype.connect = async function connect() { return { query, release() {} }; };
  Pool.prototype.query = query;
  try {
    let externalCalls = 0;
    const options = { env, fetchImpl: async () => { externalCalls++; throw new Error("Turnstile should not be called for a signed fallback."); } };
    const response = await authPost({ request: makeAuthRequest(), ...options });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, "Wrong username or password.");

    const replay = await authPost({ request: makeAuthRequest(), ...options });
    assert.equal(replay.status, 403);
    assert.equal((await replay.json()).code, "AUTH_PROOF_REPLAYED");
    assert.equal(externalCalls, 0);
  } finally {
    Pool.prototype.connect = originalConnect;
    Pool.prototype.query = originalQuery;
  }
});
