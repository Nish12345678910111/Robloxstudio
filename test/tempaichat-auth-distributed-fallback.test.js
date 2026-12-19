import test from "node:test";
import assert from "node:assert/strict";
import { onRequest as tempAIChat } from "../functions/tempaichat/api.js";

const token = "rate-limit-fallback-test-0123456789abcdef0123456789abcdef";
const origin = "https://nishproductions.pages.dev";

function requestFor(address, bearer) {
  return new Request(`${origin}/nishaichat/api/web`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${bearer}`,
      "cf-connecting-ip": address,
    },
  });
}

function send(address, bearer, now) {
  return tempAIChat({
    request: requestFor(address, bearer),
    env: { TEMPAICHAT_API_TOKEN: token },
    now,
    authAttemptImpl: async () => ({ ok: false, unavailable: true }),
    fetchImpl: async () => assert.fail("password verification must never reach an AI provider"),
  });
}

test("isolate fallback also limits failed Bearer attempts across rotating IPs without blocking a correct password", async () => {
  const now = Date.now();
  for (let index = 1; index <= 25; index++) {
    const response = await send(`198.51.100.${index}`, `${token}-wrong-${index}`, now);
    assert.equal(response.status, index === 25 ? 429 : 401);
  }

  const rotated = await send("203.0.113.1", `${token}-another-wrong`, now + 1);
  assert.equal(rotated.status, 429);
  assert.equal((await rotated.json()).code, "TEMPAICHAT_AUTH_LOCKED");

  const correct = await send("203.0.113.2", token, now + 2);
  assert.equal(correct.status, 200, "a correct token remains usable during a distributed failure lock");
  assert.deepEqual(await correct.json(), { ok: true, purpose: "web-login" });

  const freshFailure = await send("203.0.113.3", `${token}-wrong-after-success`, now + 3);
  assert.equal(freshFailure.status, 401, "verified access clears the isolate's fallback failure window");
});
