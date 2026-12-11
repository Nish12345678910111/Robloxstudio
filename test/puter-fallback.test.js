import test from "node:test";
import assert from "node:assert/strict";
import { extractPuterText, isPuterFallbackEligible, requestPuterFallback } from "../cloudflare-pages/src/shared/puter-fallback.js";

test("Puter fallback eligibility excludes app limits and missing configuration", () => {
  assert.equal(isPuterFallbackEligible({ status: 429, code: "APP_RATE_LIMIT" }), false);
  assert.equal(isPuterFallbackEligible({ status: 503, code: "AI_NOT_CONFIGURED" }), false);
  assert.equal(isPuterFallbackEligible({ status: 403 }), false);
  assert.equal(isPuterFallbackEligible({ status: 429 }), true);
  assert.equal(isPuterFallbackEligible({ status: 502 }), true);
  assert.equal(isPuterFallbackEligible({ source: "provider" }), true);
});

test("Puter fallback sends only the failed user message and leaves model selection to Puter", async () => {
  let request;
  const answer = await requestPuterFallback([
    { role: "user", content: "Earlier question" },
    { role: "assistant", content: "Earlier answer" },
    { role: "user", content: "Send only this failed message." },
  ], {
    puterClient: { ai: { chat: async (...args) => {
      request = args;
      return { message: { content: "A Puter fallback answer." } };
    } } },
  });

  assert.equal(answer, "A Puter fallback answer.");
  assert.deepEqual(request, [[{ role: "user", content: "Send only this failed message." }]]);
});

test("Puter fallback extracts text without exposing reasoning parts and rejects empty results", () => {
  assert.equal(extractPuterText("Plain response"), "Plain response");
  assert.equal(extractPuterText({ message: { content: "Message response" } }), "Message response");
  assert.equal(extractPuterText({ choices: [{ message: { content: "Choice response" } }] }), "Choice response");
  assert.equal(extractPuterText({ message: { content: [
    { type: "text", text: "Part one" },
    { type: "reasoning", text: "private reasoning" },
    { type: "image", text: "not display text" },
    { text: "Part two" },
  ] } }), "Part onePart two");
  assert.equal(extractPuterText({ message: { content: "   " } }).trim(), "");
});

test("Puter fallback validates the latest turn and honors cancellation before sending", async () => {
  await assert.rejects(
    requestPuterFallback([{ role: "assistant", content: "No user turn" }], { puterClient: { ai: { chat: async () => assert.fail("must not call Puter") } } }),
    /latest user message/,
  );

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    requestPuterFallback([{ role: "user", content: "Do not send" }], { signal: controller.signal, puterClient: { ai: { chat: async () => assert.fail("must not call Puter") } } }),
    { name: "AbortError" },
  );
});

test("stopping a Puter fallback stops waiting without claiming to cancel an in-flight request", async () => {
  const controller = new AbortController();
  let resolveRequest;
  let requestCount = 0;
  const pending = requestPuterFallback([{ role: "user", content: "Already consented message" }], {
    signal: controller.signal,
    puterClient: { ai: { chat: () => {
      requestCount += 1;
      return new Promise(resolve => { resolveRequest = resolve; });
    } } },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requestCount, 1);

  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  resolveRequest({ message: { content: "Late response after the user stopped waiting." } });
});
