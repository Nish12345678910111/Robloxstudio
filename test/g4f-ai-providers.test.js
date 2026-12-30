import test from "node:test";
import assert from "node:assert/strict";
import {
  configuredAIProviders,
  configuredNishAIChatProviders,
  createAIStreamResponse,
  createFreeAIEnvironment,
  onRequestFreePost,
} from "../functions/api/ai-chat.js";
import { clearG4FModelCatalogCacheForTests } from "../functions/_lib/g4f-model-catalog.js";

const G4F_ROUTES = Object.freeze([
  ["auto", "g4f-auto", "https://g4f.space/api/auto/chat/completions", "https://g4f.space/api/auto/models"],
  ["groq", "g4f-groq", "https://g4f.space/api/groq/chat/completions", "https://g4f.space/api/groq/models"],
  ["ollama", "g4f-ollama", "https://g4f.space/api/ollama/chat/completions", "https://g4f.space/api/ollama/models"],
  ["pollinations", "g4f-pollinations", "https://g4f.space/api/pollinations/chat/completions", "https://g4f.space/api/pollinations/models"],
  ["nvidia", "g4f-nvidia", "https://g4f.space/api/nvidia/chat/completions", "https://g4f.space/api/nvidia/models"],
  ["gemini", "g4f-gemini", "https://g4f.space/api/gemini/chat/completions", "https://g4f.space/api/gemini/models"],
]);

function responseSse(events) {
  const content = [...events.map(event => `data: ${JSON.stringify(event)}\n\n`), "data: [DONE]\n\n"].join("");
  return new Response(content, { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

function parseServerEvents(output) {
  return output.split(/\r?\n\r?\n/).flatMap(block => {
    const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    try { return [JSON.parse(data)]; } catch { return []; }
  });
}

function freeAIRequest(body) {
  return new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("GPT4Free routes are fixed, keyless, and opt-in in main chat and isolated Free AI", () => {
  const enabledEnv = Object.fromEntries(G4F_ROUTES.map(([name]) => [`G4F_SPACE_${name.toUpperCase()}_ENABLED`, "true"]));
  const configured = configuredAIProviders(enabledEnv, new Map(), Date.now(), () => 0);
  assert.deepEqual(configured.map(provider => provider.key), G4F_ROUTES.map(([name]) => `G4F_SPACE_${name.toUpperCase()}_API_KEY`));
  for (const [index, provider] of configured.entries()) {
    const [, , chatUrl, catalogUrl] = G4F_ROUTES[index];
    assert.equal(provider.url, chatUrl);
    assert.equal(provider.modelCatalogUrl, catalogUrl);
    assert.equal(provider.apiKey, "", "a route with no API key configured must stay keyless");
    assert.equal(provider.maxCompletionTokens, 1_024);
    assert.equal(provider.modelAvailability, "dynamic_model_catalog");
  }

  const disabledEvenWithSecret = configuredAIProviders({
    G4F_SPACE_AUTO_API_KEY: "must-not-be-used",
  }, new Map());
  assert.deepEqual(disabledEvenWithSecret, [], "keys alone cannot enable a user-supplied keyless route");
  const enabledWithSecret = configuredAIProviders({
    G4F_SPACE_AUTO_ENABLED: "true",
    G4F_SPACE_AUTO_API_KEY: "must-not-be-used",
    G4F_SPACE_AUTO_API_KEY_1: "must-not-be-used-either",
  }, new Map());
  assert.equal(enabledWithSecret.length, 1);
  assert.equal(enabledWithSecret[0].apiKey, "", "G4F routes never forward configured or numbered API-key values");

  const mainChatProviders = configuredNishAIChatProviders(enabledEnv, new Map(), Date.now(), () => 0);
  assert.deepEqual(mainChatProviders.map(provider => provider.key), configured.map(provider => provider.key));

  const freeEnv = createFreeAIEnvironment({
    FREE_AI_PROVIDER_ORDER: G4F_ROUTES.map(([, id]) => id).join(","),
    ...enabledEnv,
    G4F_SPACE_AUTO_API_KEY: "must-not-enter-public-runtime",
  });
  assert.deepEqual(freeEnv.__FREE_AI_PROVIDER_ORDER, G4F_ROUTES.map(([name]) => `G4F_SPACE_${name.toUpperCase()}_API_KEY`));
  assert.equal("G4F_SPACE_AUTO_API_KEY" in freeEnv, false);
  const freeCandidates = configuredAIProviders(freeEnv, new Map(), Date.now(), () => 0);
  assert.deepEqual(freeCandidates.map(provider => provider.key), G4F_ROUTES.map(([name]) => `G4F_SPACE_${name.toUpperCase()}_API_KEY`));
  assert.ok(freeCandidates.every(provider => provider.apiKey === ""));
});

test("Free AI's automatic route discovers GPT4Free models, retries model failures, and emits only its public alias", async () => {
  clearG4FModelCatalogCacheForTests();
  const attemptedModels = [];
  const diagnostics = [];
  const response = await onRequestFreePost({
    request: freeAIRequest({
      model: "auto:free",
      messages: [{ role: "user", content: "Say hello in one sentence." }],
      currentUserRequest: "Say hello in one sentence.",
    }),
    env: {
      FREE_AI_PROVIDER_ORDER: "g4f-auto",
      G4F_SPACE_AUTO_ENABLED: "true",
    },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: record => diagnostics.push(record),
    fetchImpl: async (url, options) => {
      const target = String(url);
      assert.equal(options.redirect, "error");
      if (target === "https://g4f.space/api/auto/models") {
        assert.equal(options.method, "GET");
        assert.equal("authorization" in options.headers, false);
        return new Response(JSON.stringify({ data: [{ id: "catalog-offline-model" }, { id: "catalog-ready-model" }] }), {
          headers: { "content-type": "application/json" },
        });
      }
      assert.equal(target, "https://g4f.space/api/auto/chat/completions");
      assert.equal("authorization" in options.headers, false, "chat requests to G4F stay keyless");
      const body = JSON.parse(options.body);
      attemptedModels.push(body.model);
      assert.equal(body.stream, true);
      if (body.model === "catalog-offline-model") return new Response("temporarily unavailable", { status: 503 });
      assert.equal(body.model, "catalog-ready-model");
      return responseSse([
        { choices: [{ delta: { content: "Hello from a discovered free model." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });

  assert.equal(response.status, 200);
  const events = parseServerEvents(await response.text());
  assert.deepEqual(attemptedModels, ["catalog-offline-model", "catalog-ready-model"]);
  assert.ok(events.some(event => event.type === "content" && event.delta.includes("discovered free model")));
  assert.deepEqual(events.filter(event => event.type === "model").map(event => event.modelId), ["auto:free"]);
  assert.equal(events.at(-1).type, "done");
  assert.ok(diagnostics.some(event => event.event === "failure"));
  assert.ok(diagnostics.some(event => event.event === "selected"));
  assert.doesNotMatch(JSON.stringify(events), /catalog-offline-model|catalog-ready-model|G4F_SPACE|authorization/i);
});

test("authenticated main chat can use a discovered GPT4Free model without forwarding API keys", async () => {
  clearG4FModelCatalogCacheForTests();
  const attempts = [];
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Say hello." }],
    env: {
      G4F_SPACE_GROQ_ENABLED: "true",
      G4F_SPACE_GROQ_API_KEY: "must-not-be-used",
    },
    userId: "g4f-main-chat-test",
    providerHealthStore: new Map(),
    providerFirstByteTimeoutMs: 80,
    providerIdleTimeoutMs: 80,
    fetchImpl: async (url, options) => {
      const target = String(url);
      if (target === "https://g4f.space/api/groq/models") {
        return new Response(JSON.stringify({ models: ["groq-route-chat"] }), { headers: { "content-type": "application/json" } });
      }
      attempts.push({ target, options });
      assert.equal(target, "https://g4f.space/api/groq/chat/completions");
      assert.equal("authorization" in options.headers, false);
      assert.equal(JSON.parse(options.body).model, "groq-route-chat");
      return responseSse([
        { choices: [{ delta: { content: "The keyless model responded." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  const output = await response.text();
  assert.equal(attempts.length, 1);
  const events = parseServerEvents(output);
  assert.ok(events.some(event => event.type === "content" && event.delta.includes("keyless model responded")));
  assert.equal(events.at(-1).type, "done");
  assert.doesNotMatch(JSON.stringify(events), /must-not-be-used|groq-route-chat/i);
});

test("the Vercel G4F_API_KEY enables only the low-usage hosted route and is never used by keyless routes", async () => {
  clearG4FModelCatalogCacheForTests();
  const apiKey = "server-only-g4f-key";
  const providers = configuredNishAIChatProviders({ G4F_API_KEY: apiKey }, new Map(), Date.now(), () => 0);
  assert.equal(providers.length, 1);
  assert.equal(providers[0].key, "G4F_API_KEY");
  assert.equal(providers[0].url, "https://g4f.space/v1/chat/completions");
  assert.equal(providers[0].modelCatalogUrl, "https://g4f.space/v1/models");
  assert.equal(providers[0].model, "gpt-4o-mini");
  assert.equal(providers[0].maxCompletionTokens, 1_024);

  const freeWithoutOptIn = createFreeAIEnvironment({ G4F_API_KEY: apiKey });
  assert.deepEqual(freeWithoutOptIn.__FREE_AI_PROVIDER_ORDER, ["KILO_AI_GATEWAY_API_KEY", "AI_HORDE_API_KEY"]);
  assert.equal("G4F_API_KEY" in freeWithoutOptIn, false, "the public Free AI route does not spend this key by default");
  const freeWithOptIn = createFreeAIEnvironment({ FREE_AI_PROVIDER_ORDER: "g4f-hosted", G4F_API_KEY: apiKey });
  assert.deepEqual(freeWithOptIn.__FREE_AI_PROVIDER_ORDER, ["G4F_API_KEY"]);
  assert.equal(freeWithOptIn.G4F_API_KEY, apiKey, "the server-side key is copied only after explicit Free AI opt-in");

  let chatRequestCount = 0;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Answer in one short sentence." }],
    env: { G4F_API_KEY: apiKey },
    userId: "g4f-hosted-key-test",
    providerHealthStore: new Map(),
    fetchImpl: async (url, options) => {
      const target = String(url);
      assert.equal(options.headers.authorization, `Bearer ${apiKey}`);
      assert.equal(options.redirect, "error");
      if (target === "https://g4f.space/v1/models") {
        return new Response(JSON.stringify({ data: [
          { id: "gpt-4o" },
          { id: "gpt-4o-mini" },
          { id: "gpt-4.1-nano" },
          { id: "deepseek-chat" },
        ] }), { headers: { "content-type": "application/json" } });
      }
      assert.equal(target, "https://g4f.space/v1/chat/completions");
      const body = JSON.parse(options.body);
      assert.equal(body.model, "gpt-4o-mini", "only model IDs with low-usage markers enter the hosted fallback pool");
      assert.equal(body.max_tokens, 1_024);
      chatRequestCount += 1;
      return responseSse([
        { choices: [{ delta: { content: "The low-usage hosted model replied." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  const output = await response.text();
  assert.equal(chatRequestCount, 1);
  assert.match(output, /low-usage hosted model replied/);
  assert.doesNotMatch(output, /server-only-g4f-key|gpt-4o-mini|deepseek-chat/i);
});

test("Free AI explicitly opts into hosted G4F, uses its server key, and emits only the neutral auto alias", async () => {
  clearG4FModelCatalogCacheForTests();
  const apiKey = "free-ai-hosted-server-key";
  const requests = [];
  const response = await onRequestFreePost({
    request: freeAIRequest({
      model: "auto:free",
      messages: [{ role: "user", content: "Answer in one short sentence." }],
    }),
    env: { FREE_AI_PROVIDER_ORDER: "g4f-hosted", G4F_API_KEY: apiKey },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, options) => {
      const target = String(url);
      requests.push({ target, options });
      assert.equal(options.headers.authorization, `Bearer ${apiKey}`);
      assert.equal(options.redirect, "error");
      if (target === "https://g4f.space/v1/models") {
        return new Response(JSON.stringify({ data: [
          { id: "gpt-4o" },
          { id: "gpt-4o-mini" },
          { id: "gpt-4.1-nano" },
          { id: "deepseek-chat" },
        ] }), { headers: { "content-type": "application/json" } });
      }
      assert.equal(target, "https://g4f.space/v1/chat/completions");
      const body = JSON.parse(options.body);
      assert.equal(body.model, "gpt-4o-mini");
      assert.equal(body.max_tokens, 1_024);
      return responseSse([
        { choices: [{ delta: { content: "The selected route responded." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const output = await response.text();
  const events = parseServerEvents(output);
  assert.deepEqual(requests.map(request => request.target), [
    "https://g4f.space/v1/models",
    "https://g4f.space/v1/chat/completions",
  ]);
  assert.ok(events.some(event => event.type === "model" && event.modelId === "auto:free"));
  assert.ok(events.some(event => event.type === "content" && event.delta.includes("selected route responded")));
  assert.equal(events.at(-1).type, "done");
  assert.doesNotMatch(output, /free-ai-hosted-server-key|gpt-4o-mini|deepseek-chat|g4f-hosted/);
});

test("authenticated chat chooses bounded low-usage models for all configured key providers", () => {
  const env = {
    OPENROUTER_API_KEY: "openrouter-key",
    OPENROUTER_MODEL: "z-ai/glm-5.3:free",
    GROQ_API_KEY: "groq-key",
    GROQ_MODEL: "openai/gpt-oss-120b",
    GROQ_BACKUP_MODELS: "vendor/paid-model",
    GEMINI_API_KEY: "gemini-key",
    CLOUDFLARE_WORKERS_AI_API_KEY: "cloudflare-key",
    CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    OPENAI_API_KEY: "openai-key",
    DEEPSEEK_API_KEY: "deepseek-key",
    BAZAARLINK_API_KEY: "bazaar-key",
    KILO_AI_GATEWAY_ENABLED: "true",
    AI_HORDE_ANONYMOUS_ENABLED: "true",
    G4F_API_KEY: "g4f-key",
    ...Object.fromEntries(G4F_ROUTES.map(([name]) => [`G4F_SPACE_${name.toUpperCase()}_ENABLED`, "true"])),
  };
  const candidates = configuredNishAIChatProviders(env, new Map(), Date.now(), () => 0);
  const byKey = new Map();
  for (const candidate of candidates) if (!byKey.has(candidate.key)) byKey.set(candidate.key, candidate);
  assert.deepEqual([...byKey.keys()], [
    "OPENROUTER_API_KEY", "GROQ_API_KEY", "CLOUDFLARE_WORKERS_AI_API_KEY", "BAZAARLINK_API_KEY",
    "KILO_AI_GATEWAY_API_KEY", "AI_HORDE_API_KEY",
    ...G4F_ROUTES.map(([name]) => `G4F_SPACE_${name.toUpperCase()}_API_KEY`),
    "GEMINI_API_KEY", "DEEPSEEK_API_KEY", "OPENAI_API_KEY", "G4F_API_KEY",
  ]);
  assert.equal(byKey.get("OPENROUTER_API_KEY").model, "openrouter/free", "main chat restores the lowest-usage model even when a higher free target is configured");
  assert.deepEqual(candidates.filter(provider => provider.key === "GROQ_API_KEY").map(provider => provider.model), [
    "openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b",
  ], "main chat ignores provider model and arbitrary backup overrides while keeping only its bounded pool");
  assert.equal(byKey.get("GEMINI_API_KEY").model, "gemini-3.1-flash-lite");
  assert.equal(byKey.get("OPENAI_API_KEY").model, "gpt-4o-mini");
  assert.equal(byKey.get("DEEPSEEK_API_KEY").model, "deepseek-chat");
  assert.equal(byKey.get("G4F_API_KEY").model, "gpt-4o-mini");
  assert.ok(candidates.every(provider => provider.maxCompletionTokens <= 2_048));
  assert.equal(byKey.get("G4F_API_KEY").maxCompletionTokens, 1_024);
});
