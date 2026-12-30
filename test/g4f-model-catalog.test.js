import test from "node:test";
import assert from "node:assert/strict";
import {
  clearG4FModelCatalogCacheForTests,
  getG4FModelCandidates,
  parseG4FModelCatalog,
} from "../functions/_lib/g4f-model-catalog.js";

const catalogProvider = (overrides = {}) => ({
  modelCatalogUrl: "https://g4f.space/api/auto/models",
  model: "fallback-chat-model",
  fallbackModels: ["fallback-chat-model"],
  maxCatalogModels: 8,
  ...overrides,
});

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("G4F model catalogs accept OpenAI-style and common list envelopes while filtering unsafe/non-chat IDs", () => {
  const expected = ["llama-3.3", "provider/model-v2", "@cf/openai/gpt-oss-20b"];
  const payload = {
    data: [
      { id: "llama-3.3", object: "model" },
      { id: "provider/model-v2" },
      { id: "llama-3.3" },
      { id: "text-embedding-3-large" },
      { id: "image-generation" },
      { id: "audio-transcription" },
      { id: "model<unsafe>" },
      { id: "whitespace model" },
      { id: "" },
      { name: "@cf/openai/gpt-oss-20b" },
    ],
  };
  assert.deepEqual(parseG4FModelCatalog(payload), expected);
  assert.deepEqual(parseG4FModelCatalog(["model-a", { id: "model-b" }, null]), ["model-a", "model-b"]);
  assert.deepEqual(parseG4FModelCatalog({ items: ["model-c"] }), ["model-c"]);
  assert.deepEqual(parseG4FModelCatalog({ models: ["model-d"] }), ["model-d"]);
  assert.deepEqual(parseG4FModelCatalog({ data: "not-a-list" }), []);
});

test("G4F discovery uses the fixed HTTPS catalog host, caches results, and rotates a bounded subset", async () => {
  clearG4FModelCatalogCacheForTests();
  const calls = [];
  const provider = catalogProvider({ maxCatalogModels: 2 });
  const responseModels = ["model-0", "model-1", "model-2", "model-3", "model-4"];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    return jsonResponse({ data: responseModels.map(id => ({ id })) });
  };

  const first = await getG4FModelCandidates({ provider, fetchImpl, now: () => 1_000, randomImpl: () => 0 });
  const rotated = await getG4FModelCandidates({ provider, fetchImpl, now: () => 1_001, randomImpl: () => 0.8 });
  assert.deepEqual(first, ["model-0", "model-1"]);
  assert.deepEqual(rotated, ["model-4", "model-0"]);
  assert.equal(calls.length, 1, "successful catalog entries are reused during the short cache window");
  assert.equal(calls[0].url, "https://g4f.space/api/auto/models");
  assert.equal(calls[0].options.method, "GET");
  assert.equal(calls[0].options.redirect, "error");
  assert.equal("authorization" in calls[0].options.headers, false, "keyless G4F routes omit Authorization");

  const rejectedCalls = [];
  const rejected = await getG4FModelCandidates({
    provider: catalogProvider({ modelCatalogUrl: "https://not-g4f.space/api/auto/models" }),
    fetchImpl: async url => { rejectedCalls.push(String(url)); throw new Error("should not fetch"); },
    now: () => 1_000,
  });
  assert.deepEqual(rejected, ["fallback-chat-model"]);
  assert.deepEqual(rejectedCalls, [], "catalog URLs cannot redirect model discovery to an arbitrary host");
});

test("the hosted G4F catalog uses its server key and keeps only low-usage chat models", async () => {
  clearG4FModelCatalogCacheForTests();
  const provider = catalogProvider({
    modelCatalogUrl: "https://g4f.space/v1/models",
    model: "gpt-4o-mini",
    fallbackModels: ["gpt-4o-mini"],
    modelCatalogPolicy: "low_usage",
    apiKey: "server-only-g4f-secret",
  });
  let calls = 0;
  const models = await getG4FModelCandidates({
    provider,
    randomImpl: () => 0,
    fetchImpl: async (url, options) => {
      calls += 1;
      assert.equal(String(url), "https://g4f.space/v1/models");
      assert.equal(options.headers.authorization, "Bearer server-only-g4f-secret");
      return jsonResponse({ data: [
        { id: "gpt-4o" },
        { id: "gpt-4o-mini" },
        { id: "gemini-2.5-flash-lite" },
        { id: "claude-3-haiku" },
        { id: "deepseek-chat" },
        { id: "text-embedding-3-small" },
      ] });
    },
  });
  assert.deepEqual(models, ["gpt-4o-mini", "gemini-2.5-flash-lite", "claude-3-haiku"]);
  assert.equal(calls, 1);
});

test("G4F discovery safely falls back and briefly caches outages before retrying", async () => {
  clearG4FModelCatalogCacheForTests();
  let now = 10_000;
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    throw new Error("catalog unavailable");
  };
  const provider = catalogProvider();
  assert.deepEqual(await getG4FModelCandidates({ provider, fetchImpl, now: () => now }), ["fallback-chat-model"]);
  now += 10_000;
  assert.deepEqual(await getG4FModelCandidates({ provider, fetchImpl, now: () => now }), ["fallback-chat-model"]);
  assert.equal(calls, 1, "a failed endpoint is retried only after the short failure cache expires");
  now += 21_000;
  assert.deepEqual(await getG4FModelCandidates({ provider, fetchImpl, now: () => now }), ["fallback-chat-model"]);
  assert.equal(calls, 2);
});
