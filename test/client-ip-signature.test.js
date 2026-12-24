import test from "node:test";
import assert from "node:assert/strict";
import {
  clientIp,
  prepareVercelApiRequestHeaders,
  signClientIpHeaders,
  verifySignedClientIp,
} from "../functions/_lib/http.js";

const DATABASE_KEY = "client-ip-forwarding-test-key-".padEnd(64, "k");
const NOW = 1_900_000_000_000;
const ENV = { DATABASE_CONNECTION_KEY: DATABASE_KEY };

function headersWithSignedIp(ip, key = DATABASE_KEY, now = NOW) {
  return new Headers(signClientIpHeaders(ip, key, now) || {});
}

test("Pages-to-Vercel client IP signatures are fresh, key-bound, and tamper evident", () => {
  const signed = headersWithSignedIp("203.0.113.27");
  const request = new Request("https://nishcloudphone.vercel.app/api/me", { headers: signed });
  assert.equal(verifySignedClientIp(request, ENV, NOW), "203.0.113.27");
  assert.equal(verifySignedClientIp(request, { DATABASE_CONNECTION_KEY: "wrong-key-".padEnd(64, "w") }, NOW), "");
  assert.equal(verifySignedClientIp(request, ENV, NOW + 120_001), "");
  assert.equal(signClientIpHeaders("203.0.113.27", "short", NOW), null);

  const tampered = new Headers(signed);
  tampered.set("x-ncp-client-ip", "198.51.100.99");
  assert.equal(verifySignedClientIp(new Request("https://nishcloudphone.vercel.app/api/me", { headers: tampered }), ENV, NOW), "");
});

test("clientIp trusts Cloudflare only on Pages, and ignores unsigned forwarding headers on Vercel", () => {
  assert.equal(clientIp(new Request("https://nishproductions.pages.dev/api/auth", {
    headers: { "cf-connecting-ip": "203.0.113.4", "x-forwarded-for": "198.51.100.8" },
  })), "203.0.113.4");
  assert.equal(clientIp(new Request("https://nishcloudphone.vercel.app/api/auth", {
    headers: { "cf-connecting-ip": "198.51.100.8", "x-forwarded-for": "198.51.100.9" },
  }), ENV), "local");
  assert.equal(clientIp(new Request("https://nishcloudphone.vercel.app/api/auth", {
    headers: { "x-vercel-forwarded-for": "203.0.113.10, 10.0.0.1", "x-forwarded-for": "198.51.100.9" },
  }), ENV), "203.0.113.10");
});

test("Vercel API forwarding strips direct client IP claims and keeps only a verified Pages signature", () => {
  const pagesHeaders = new Headers({
    ...signClientIpHeaders("203.0.113.27", DATABASE_KEY, NOW),
    "x-ncp-api-proxy": "cloudflare-pages",
    "x-database-connection-key": DATABASE_KEY,
    "x-forwarded-for": "198.51.100.101",
    "cf-connecting-ip": "198.51.100.102",
    "x-real-ip": "198.51.100.103",
  });
  const pagesRequest = new Request("https://nishcloudphone.vercel.app/api/me", { headers: pagesHeaders });
  const forwardedPagesHeaders = prepareVercelApiRequestHeaders(pagesRequest, ENV, NOW + 1_000);
  assert.equal(forwardedPagesHeaders.get("x-ncp-api-proxy"), "cloudflare-pages");
  assert.equal(forwardedPagesHeaders.get("x-database-connection-key"), DATABASE_KEY);
  assert.equal(forwardedPagesHeaders.get("x-forwarded-for"), null);
  assert.equal(forwardedPagesHeaders.get("cf-connecting-ip"), null);
  assert.equal(forwardedPagesHeaders.get("x-real-ip"), null);
  assert.equal(verifySignedClientIp(new Request("https://nishcloudphone.vercel.app/api/me", { headers: forwardedPagesHeaders }), ENV, NOW + 1_000), "203.0.113.27");

  const directRequest = new Request("https://nishcloudphone.vercel.app/api/me", {
    headers: {
      "x-ncp-api-proxy": "cloudflare-pages",
      "x-database-connection-key": "attacker-controlled-wrong-key".padEnd(64, "x"),
      "x-ncp-client-ip": "198.51.100.200",
      "x-ncp-client-ip-timestamp": String(NOW),
      "x-ncp-client-ip-signature": "A".repeat(43),
      "cf-connecting-ip": "198.51.100.201",
      "x-forwarded-for": "198.51.100.202",
      "x-vercel-forwarded-for": "203.0.113.99, 10.0.0.2",
    },
  });
  const sanitizedDirectHeaders = prepareVercelApiRequestHeaders(directRequest, ENV, NOW + 2_000);
  assert.equal(sanitizedDirectHeaders.get("x-ncp-api-proxy"), null);
  assert.equal(sanitizedDirectHeaders.get("x-database-connection-key"), null);
  assert.equal(sanitizedDirectHeaders.get("x-forwarded-for"), null);
  assert.equal(sanitizedDirectHeaders.get("cf-connecting-ip"), null);
  assert.equal(verifySignedClientIp(new Request(directRequest.url, { headers: sanitizedDirectHeaders }), ENV, NOW + 2_000), "203.0.113.99");
  assert.equal(clientIp(new Request(directRequest.url, { headers: sanitizedDirectHeaders }), ENV, NOW + 2_000), "203.0.113.99");
});
