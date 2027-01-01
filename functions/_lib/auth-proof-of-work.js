import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { deriveSessionSubkey } from "./auth.js";

export const AUTH_PROOF_DIFFICULTY_BITS = 15;
export const AUTH_PROOF_TTL_SECONDS = 60;
const ALLOWED_ACTIONS = new Set(["login", "signup"]);
const NONCE_RE = /^[A-Za-z0-9_-]{22}$/;
const IP_HASH_RE = /^[A-Za-z0-9_-]{43}$/;
const TOKEN_PART_RE = /^[A-Za-z0-9_-]+$/;
const MAX_CHALLENGE_CHARS = 1_024;
const MAX_PROOF_CHARS = 12;

function authIpHash(remoteIp, key) {
  const ip = String(remoteIp || "local").trim().slice(0, 128) || "local";
  return createHmac("sha256", key).update(`nish-auth-proof-ip-v1:${ip}`, "utf8").digest("base64url");
}

export function hasLeadingZeroBits(bytes, bitCount) {
  if (!(bytes instanceof Uint8Array) || !Number.isInteger(bitCount) || bitCount < 0 || bitCount > bytes.length * 8) return false;
  const wholeBytes = Math.floor(bitCount / 8);
  for (let index = 0; index < wholeBytes; index++) if (bytes[index] !== 0) return false;
  const remainder = bitCount % 8;
  return remainder === 0 || (bytes[wholeBytes] >>> (8 - remainder)) === 0;
}

/** Issue a short-lived, action- and IP-bound signed proof-of-work challenge. */
export function createAuthProofChallenge({ action, remoteIp = "", env = {}, now = Date.now() } = {}) {
  if (!ALLOWED_ACTIONS.has(String(action || ""))) return null;
  const key = deriveSessionSubkey(env, "auth-proof-of-work");
  const timestamp = Number(now);
  if (!key || !Number.isSafeInteger(timestamp) || timestamp <= 0) return null;

  const issuedAt = Math.floor(timestamp / 1_000);
  const expiresAt = issuedAt + AUTH_PROOF_TTL_SECONDS;
  const payload = {
    version: 1,
    action,
    issuedAt,
    expiresAt,
    difficultyBits: AUTH_PROOF_DIFFICULTY_BITS,
    nonce: randomBytes(16).toString("base64url"),
    ipHash: authIpHash(remoteIp, key),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", key).update(encodedPayload, "utf8").digest("base64url");
  return Object.freeze({
    method: "proof-of-work",
    challenge: `${encodedPayload}.${signature}`,
    difficultyBits: AUTH_PROOF_DIFFICULTY_BITS,
    expiresAt: expiresAt * 1_000,
  });
}

/** Validate the signed challenge and its SHA-256 hashcash proof. */
export function verifyAuthProofOfWork({ challenge, proof, action, remoteIp = "", env = {}, now = Date.now() } = {}) {
  const key = deriveSessionSubkey(env, "auth-proof-of-work");
  if (!key || !ALLOWED_ACTIONS.has(String(action || "")) || typeof challenge !== "string"
    || challenge.length > MAX_CHALLENGE_CHARS || typeof proof !== "string"
    || proof.length > MAX_PROOF_CHARS || !/^(?:0|[1-9]\d{0,11})$/.test(proof)) return false;

  const separator = challenge.indexOf(".");
  if (separator <= 0 || separator !== challenge.lastIndexOf(".")) return false;
  const encodedPayload = challenge.slice(0, separator);
  const encodedSignature = challenge.slice(separator + 1);
  if (!TOKEN_PART_RE.test(encodedPayload) || !TOKEN_PART_RE.test(encodedSignature)
    || Buffer.from(encodedPayload, "base64url").toString("base64url") !== encodedPayload
    || Buffer.from(encodedSignature, "base64url").toString("base64url") !== encodedSignature) return false;

  const expectedSignature = createHmac("sha256", key).update(encodedPayload, "utf8").digest();
  const suppliedSignature = Buffer.from(encodedSignature, "base64url");
  if (suppliedSignature.length !== expectedSignature.length || !timingSafeEqual(suppliedSignature, expectedSignature)) return false;

  let payload;
  try { payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")); }
  catch { return false; }
  const timestamp = Number(now);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return false;
  const nowSeconds = Math.floor(timestamp / 1_000);
  if (!payload || payload.version !== 1 || payload.action !== action
    || !Number.isSafeInteger(payload.issuedAt) || !Number.isSafeInteger(payload.expiresAt)
    || payload.expiresAt - payload.issuedAt !== AUTH_PROOF_TTL_SECONDS
    || payload.issuedAt > nowSeconds + 30 || payload.expiresAt <= nowSeconds
    || nowSeconds - payload.issuedAt > AUTH_PROOF_TTL_SECONDS + 30
    || payload.difficultyBits !== AUTH_PROOF_DIFFICULTY_BITS
    || !NONCE_RE.test(payload.nonce || "") || !IP_HASH_RE.test(payload.ipHash || "")
    || payload.ipHash !== authIpHash(remoteIp, key)) return false;

  const digest = createHash("sha256").update(`nish-auth-pow-v1:${challenge}:${proof}`, "utf8").digest();
  return hasLeadingZeroBits(digest, AUTH_PROOF_DIFFICULTY_BITS);
}
