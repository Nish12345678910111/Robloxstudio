import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FREE_API_PROVIDER_TOOLS, configuredAIProviders, createFreeAIEnvironment, getFreeAIStatusSnapshot, onRequestFreeGet, onRequestFreeOptions, onRequestFreePost } from "../functions/api/ai-chat.js";
import { consumeFreeAIRateLimit } from "../functions/_lib/free-ai-rate-limit.js";
import { configuredVisionProviders } from "../functions/api/vision.js";
import { onRequest as pagesFreeAIRelay } from "../functions/free_ai/web/api.js";
import { GET as vercelFreeAIGet, HEAD as vercelFreeAIHead, OPTIONS as vercelFreeAIOptions, POST as vercelFreeAIPost } from "../app/api/free-ai/route.js";

function userMessageRequest({ body, headers = {} } = {}) {
  return new Request("https://nishproductions.pages.dev/free_ai/web/api", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body || { messages: [{ role: "user", content: "Hello" }], currentUserRequest: "Hello" }),
  });
}

function upstreamSse(events) {
  return new Response([...events.map(event => `data: ${JSON.stringify(event)}\n\n`), "data: [DONE]\n\n"].join(""), {
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

test("Free AI browser waits for a matching pinned_files event before exposing an artifact", () => {
  const page = readFileSync(new URL("../cloudflare-pages/src/shared/FreeAIPage.jsx", import.meta.url), "utf8");
  assert.match(page, /payload\.type === "artifact" && payload\.artifact && typeof payload\.artifact\.content === "string"[\s\S]*?requestArtifactEvents\.set\(id, payload\.artifact\)/);
  assert.match(page, /payload\.type === "pinned_files" && Array\.isArray\(payload\.files\)/);
  assert.match(page, /normalizePinnedArtifactFiles\(payload\.files, \[\.\.\.requestArtifactEvents\.values\(\)\]\)/);
  assert.match(page, /artifacts: \[\.\.\.merged\.values\(\)\]\.slice\(-20\)/);
  assert.match(page, /consume only file IDs listed in <code>pinned_files<\/code>/);
});

test("free AI environment is an allowlisted free-only configuration", () => {
  const env = createFreeAIEnvironment({
    DATABASE_CONNECTION_KEY: "database-secret",
    AI_DATABASE_URL_1: "postgres://private",
    OPENAI_API_KEY: "paid-provider-secret",
    GROQ_API_KEY: "another-provider-secret",
    KILO_AI_GATEWAY_ENABLED: "false",
    KILO_AI_GATEWAY_MODEL: "vendor/private-model",
    KILO_AI_GATEWAY_VISION_MODEL: "custom/vision:free",
    OPENROUTER_API_KEY: "openrouter-free-key",
  });
  assert.equal(env.KILO_AI_GATEWAY_ENABLED, "true");
  assert.equal(env.KILO_AI_GATEWAY_MODEL, "kilo-auto/free");
  assert.equal(env.KILO_AI_GATEWAY_VISION_MODEL, "nvidia/nemotron-3.5-super-vl:free", "the public route ignores unverified vision-model overrides");
  assert.equal(env.OPENROUTER_API_KEY, "openrouter-free-key");
  assert.equal(env.OPENROUTER_MODEL, "openrouter/free");
  assert.equal(env.GROQ_API_KEY, "another-provider-secret");
  assert.equal(env.GROQ_MODEL, "openai/gpt-oss-120b");
  assert.equal("DATABASE_CONNECTION_KEY" in env, false);
  assert.equal("AI_DATABASE_URL_1" in env, false);
  assert.equal("OPENAI_API_KEY" in env, false);
  assert.deepEqual(env.__FREE_AI_PROVIDER_ORDER, ["OPENROUTER_API_KEY", "GROQ_API_KEY", "KILO_AI_GATEWAY_API_KEY", "AI_HORDE_API_KEY"]);
  const toolNames = FREE_API_PROVIDER_TOOLS.map(tool => tool.function.name);
  for (const databaseTool of ["search_database_files", "load_database_file", "pin_file", "search_ai_database_files", "read_ai_database_file"]) {
    assert.equal(toolNames.includes(databaseTool), false, `${databaseTool} is unavailable on the public endpoint`);
  }
  for (const clientOnlyTool of ["run_virtual_cli", "run_curl", "set_chat_title", "recall_chat_memory", "save_chat_memory_note", "clear_workspace_files"]) {
    assert.equal(toolNames.includes(clientOnlyTool), false, `${clientOnlyTool} is not a server-side public tool`);
  }
});

test("free API only exposes explicitly ordered free-tier providers and supports anonymous or keyed AI Horde", () => {
  const accountId = "0123456789abcdef0123456789abcdef";
  const env = createFreeAIEnvironment({
    FREE_AI_PROVIDER_ORDER: "groq, aihorde; gemini cloudflare openrouter kilo openai unknown",
    FREE_AI_GEMINI_MODEL: "gemini-3.8-flash",
    FREE_AI_CLOUDFLARE_MODEL: "@cf/openai/gpt-oss-20b",
    FREE_AI_OPENROUTER_MODEL: "vendor/not-a-free-model",
    FREE_AI_HORDE_MODEL: "koboldcpp/Meta-Llama-3.1-8B-Instruct",
    AI_HORDE_API_KEY: "horde-private-key",
    GROQ_API_KEY: "groq-private-key",
    GEMINI_API_KEY: "gemini-private-key",
    CLOUDFLARE_WORKERS_AI_API_KEY: "cloudflare-private-key",
    CLOUDFLARE_ACCOUNT_ID: accountId,
    OPENROUTER_API_KEY: "openrouter-private-key",
    OPENAI_API_KEY: "paid-provider-secret",
    DATABASE_CONNECTION_KEY: "database-secret",
  });
  const expectedOrder = [
    "GROQ_API_KEY", "AI_HORDE_API_KEY", "GEMINI_API_KEY", "CLOUDFLARE_WORKERS_AI_API_KEY", "OPENROUTER_API_KEY", "KILO_AI_GATEWAY_API_KEY",
  ];
  assert.deepEqual(env.__FREE_AI_PROVIDER_ORDER, expectedOrder);
  const configuredProviders = configuredAIProviders(env, new Map(), Date.now(), () => 0);
  assert.deepEqual([...new Set(configuredProviders.map(provider => provider.key))], expectedOrder);
  assert.deepEqual(configuredProviders.filter(provider => provider.key === "CLOUDFLARE_WORKERS_AI_API_KEY").map(provider => provider.model), ["@cf/openai/gpt-oss-20b"], "the public free route excludes Cloudflare's potentially paid 120B backup");
  assert.equal(env.AI_HORDE_API_KEY, "horde-private-key");
  assert.equal(env.AI_HORDE_MODEL, "koboldcpp/Meta-Llama-3.1-8B-Instruct");
  assert.equal(env.GROQ_API_KEY, "groq-private-key");
  assert.equal(env.GROQ_MODEL, "openai/gpt-oss-120b");
  assert.deepEqual(configuredProviders.filter(provider => provider.key === "GROQ_API_KEY").map(provider => provider.model), ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);
  assert.equal(env.GEMINI_API_KEY, "gemini-private-key");
  assert.equal(env.GEMINI_MODEL, "gemini-3.8-flash");
  assert.equal(env.CLOUDFLARE_WORKERS_AI_MODEL, "@cf/openai/gpt-oss-20b");
  assert.equal(env.CLOUDFLARE_WORKERS_AI_API_KEY, "cloudflare-private-key");
  assert.equal(env.CLOUDFLARE_ACCOUNT_ID, accountId);
  assert.equal(env.OPENROUTER_API_KEY, "openrouter-private-key");
  assert.equal(env.OPENROUTER_MODEL, "openrouter/free", "the free route rejects a non-free OpenRouter model override");
  assert.equal("OPENAI_API_KEY" in env, false);
  assert.equal("DATABASE_CONNECTION_KEY" in env, false);
  assert.doesNotMatch(JSON.stringify(env), /paid-provider-secret|database-secret/);

  const anonymousHorde = createFreeAIEnvironment({ FREE_AI_PROVIDER_ORDER: "aihorde" });
  assert.equal(anonymousHorde.AI_HORDE_ANONYMOUS_ENABLED, "true");
  assert.equal("AI_HORDE_API_KEY" in anonymousHorde, false);
  assert.deepEqual(anonymousHorde.__FREE_AI_PROVIDER_ORDER, ["AI_HORDE_API_KEY"]);
  const variantHordeModel = createFreeAIEnvironment({ FREE_AI_PROVIDER_ORDER: "aihorde", FREE_AI_HORDE_MODEL: "koboldcpp/model:variant" });
  assert.equal(variantHordeModel.AI_HORDE_MODEL, "koboldcpp/Meta-Llama-3.1-8B-Instruct", "AI Horde rejects model IDs containing a colon");
});

test("public free model candidates stay within provider allowlists and rotate without using paid backups", () => {
  const env = createFreeAIEnvironment({
    FREE_AI_PROVIDER_ORDER: "openrouter,bazaarlink,kilo,groq",
    OPENROUTER_API_KEY: "openrouter-secret",
    FREE_AI_OPENROUTER_MODEL: "vendor/private-model",
    OPENROUTER_BACKUP_MODELS: "vendor/paid-model,another/paid-model",
    BAZAARLINK_API_KEY: "bazaarlink-secret",
    FREE_AI_BAZAARLINK_MODEL: "openai/gpt-4o-mini",
    BAZAARLINK_BACKUP_MODELS: "openai/gpt-4o-mini",
    FREE_AI_KILO_MODEL: "vendor/not-free",
    GROQ_API_KEY: "groq-secret",
  });
  const first = configuredAIProviders(env, new Map(), Date.now(), () => 0);
  const rotated = configuredAIProviders(env, new Map(), Date.now(), () => 0.999);
  const firstOpenRouterModels = first.filter(provider => provider.key === "OPENROUTER_API_KEY").map(provider => provider.model);
  const rotatedOpenRouterModels = rotated.filter(provider => provider.key === "OPENROUTER_API_KEY").map(provider => provider.model);
  assert.equal(firstOpenRouterModels[0], "openrouter/free");
  assert.equal(rotatedOpenRouterModels[0], "z-ai/glm-5.3:free");
  assert.deepEqual(new Set(rotatedOpenRouterModels), new Set(firstOpenRouterModels));
  assert.ok(firstOpenRouterModels.every(model => model === "openrouter/free" || model.endsWith(":free")));
  assert.deepEqual(first.filter(provider => provider.key === "BAZAARLINK_API_KEY").map(provider => provider.model), ["auto:free"]);
  assert.deepEqual(first.filter(provider => provider.key === "KILO_AI_GATEWAY_API_KEY").map(provider => provider.model), ["kilo-auto/free"]);
  assert.deepEqual(first.filter(provider => provider.key === "GROQ_API_KEY").map(provider => provider.model), ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);
  assert.deepEqual(rotated.filter(provider => provider.key === "GROQ_API_KEY").map(provider => provider.model), ["openai/gpt-oss-20b", "openai/gpt-oss-120b"]);
  assert.equal(first.some(provider => /paid-model|gpt-4o-mini|private-model|groq-secret/.test(provider.model)), false);
  assert.equal(first.find(provider => provider.key === "BAZAARLINK_API_KEY").url, "https://bazaarlink.ai/api/v1/chat/completions");
});

test("public Free AI can use Groq's allowlisted GPT-OSS models without leaking its key", async () => {
  let captured;
  const response = await onRequestFreePost({
    request: userMessageRequest(),
    env: {
      FREE_AI_PROVIDER_ORDER: "groq",
      FREE_AI_GROQ_MODEL: "openai/gpt-oss-20b",
      GROQ_API_KEY: "groq-private-key",
      OPENAI_API_KEY: "must-not-be-forwarded",
      DATABASE_CONNECTION_KEY: "database-secret",
    },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    fetchImpl: async (url, init) => {
      captured = { url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) };
      return upstreamSse([
        { choices: [{ delta: { content: "Groq completed the public request." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  assert.equal(captured.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(captured.headers.get("authorization"), "Bearer groq-private-key");
  assert.equal(captured.body.model, "openai/gpt-oss-20b");
  assert.ok(captured.body.tools.some(tool => tool.function.name === "pin_file_for_delivery"));
  const stream = await response.text();
  assert.match(stream, /Groq completed the public request/);
  assert.doesNotMatch(stream, /groq-private-key|must-not-be-forwarded|database-secret/);
});

test("Free API emits a bounded pinned_files confirmation only for a matching generated artifact", async () => {
  const providerCalls = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: {
      messages: [{ role: "user", content: "Create a small JSON file named delivery.json." }],
      currentUserRequest: "Create a small JSON file named delivery.json.",
    } }),
    env: { FREE_AI_PROVIDER_ORDER: "groq", GROQ_API_KEY: "free-delivery-provider-key" },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    fetchImpl: async (_url, init) => {
      const request = JSON.parse(init.body);
      providerCalls.push(request);
      if (providerCalls.length === 1) return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
        role: "assistant", tool_calls: [{ id: "free-create", type: "function", function: {
          name: "create_json_file", arguments: JSON.stringify({ filename: "delivery", data: { ready: true } }),
        } }],
      } }] }), { headers: { "content-type": "application/json" } });
      if (providerCalls.length === 2) {
        const result = providerCalls.at(-1).messages.filter(message => message.role === "tool").map(message => {
          try { return JSON.parse(message.content); } catch { return null; }
        }).find(value => value?.artifactId);
        assert.ok(result?.artifactId);
        return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
          role: "assistant", tool_calls: [{ id: "free-pin", type: "function", function: {
            name: "pin_file_for_delivery", arguments: JSON.stringify({ artifact_ids: [result.artifactId] }),
          } }],
        } }] }), { headers: { "content-type": "application/json" } });
      }
      const pinResult = request.messages.filter(message => message.role === "tool").map(message => {
        try { return JSON.parse(message.content); } catch { return null; }
      }).find(value => value?.artifactIds);
      assert.equal(pinResult?.artifactIds?.length, 1);
      return upstreamSse([
        { choices: [{ delta: { content: "The file is ready." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const stream = await response.text();
  const events = stream.split(/\r?\n\r?\n/).flatMap(block => {
    const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    try { return [JSON.parse(data)]; } catch { return []; }
  });
  const artifactIndex = events.findIndex(event => event.type === "artifact");
  const pinIndex = events.findIndex(event => event.type === "pinned_files");
  assert.ok(artifactIndex >= 0 && pinIndex > artifactIndex);
  const artifact = events[artifactIndex].artifact;
  assert.deepEqual(events[pinIndex].files, [{
    id: artifact.id,
    filename: "delivery.json",
    mediaType: "application/json",
    byteLength: new TextEncoder().encode(artifact.content).byteLength,
  }]);
  assert.equal(events.at(-1).type, "done");
  assert.doesNotMatch(stream, /free-delivery-provider-key/);
});

test("free GET status is credential-free, reflects selected capabilities, and labels dynamic upstream availability", async () => {
  const env = {
    FREE_AI_PROVIDER_ORDER: "aihorde,bazaarlink,gemini,openrouter,kilo,groq,openai",
    AI_HORDE_API_KEY: "horde-private-key",
    FREE_AI_HORDE_MODEL: "koboldcpp/Meta-Llama-3.1-8B-Instruct",
    BAZAARLINK_API_KEY: "bazaarlink-private-key",
    GEMINI_API_KEY: "gemini-private-key",
    OPENROUTER_API_KEY: "openrouter-private-key",
    FREE_AI_OPENROUTER_MODEL: "vendor/not-free",
    GROQ_API_KEY: "groq-private-key",
    OPENAI_API_KEY: "paid-openai-key",
  };
  const snapshot = getFreeAIStatusSnapshot(env);
  assert.deepEqual(snapshot.providerOrder, ["aihorde", "bazaarlink", "gemini", "openrouter", "kilo", "groq"]);
  assert.deepEqual(snapshot.providers.map(provider => provider.id), snapshot.providerOrder);
  const byId = Object.fromEntries(snapshot.providers.map(provider => [provider.id, provider]));
  assert.equal(byId.aihorde.modelAvailability, "dynamic_workers");
  assert.equal(byId.aihorde.functionCalling, "worker_dependent");
  assert.equal(byId.bazaarlink.models[0], "auto:free");
  assert.equal(byId.bazaarlink.functionCalling, "best_effort");
  assert.equal(byId.gemini.functionCalling, "supported");
  assert.equal(byId.groq.functionCalling, "supported");
  assert.deepEqual(byId.groq.models, ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);
  assert.equal(byId.openrouter.models[0], "openrouter/free");
  assert.equal(byId.kilo.modelAvailability, "dynamic_free_router");
  assert.equal(snapshot.capabilities.text, true);
  assert.equal(snapshot.capabilities.serverTools.available, true);
  assert.deepEqual(snapshot.capabilities.functionCalling.reliableProviders, ["Gemini", "Groq"]);
  assert.equal(snapshot.capabilities.vision.available, true);
  assert.ok(snapshot.capabilities.vision.providers.some(provider => provider.id === "openrouter"));
  assert.ok(snapshot.capabilities.vision.providers.some(provider => provider.id === "gemini"));
  assert.ok(snapshot.capabilities.vision.providers.some(provider => provider.id === "kilo"));
  assert.equal(snapshot.capabilities.vision.providers.some(provider => provider.id === "aihorde"), false, "AI Horde text workers are not assumed to accept images");
  assert.match(snapshot.note, /does not probe upstream health, quota, or billing/);
  assert.doesNotMatch(JSON.stringify(snapshot), /horde-private-key|bazaarlink-private-key|gemini-private-key|openrouter-private-key|groq-private-key|paid-openai-key/);
  const unconfigured = getFreeAIStatusSnapshot({ FREE_AI_PROVIDER_ORDER: "openrouter" });
  assert.equal(unconfigured.capabilities.serverTools.available, false);
  assert.equal(unconfigured.capabilities.serverTools.count, 0);

  const response = onRequestFreeGet({
    request: new Request("https://nishproductions.pages.dev/free_ai/web/api"),
    env,
  });
  assert.deepEqual((await response.json()).providerStatus, snapshot);
});

test("free-only environment enables the anonymous vision candidate without an authorization key", () => {
  const providers = configuredVisionProviders(createFreeAIEnvironment({}));
  const anonymous = providers.find(provider => provider.name === "kilo");
  assert.ok(anonymous);
  assert.equal(anonymous.apiKey, "");
  assert.equal(anonymous.model, "nvidia/nemotron-3.5-super-vl:free");
});

test("free API advertises unauthenticated streaming and answers preflight without database configuration", async () => {
  const get = onRequestFreeGet({ request: new Request("https://nishproductions.pages.dev/free_ai/web/api") });
  assert.equal(get.status, 200);
  assert.equal(get.headers.get("access-control-allow-origin"), "*");
  assert.equal((await get.json()).authenticationRequired, false);

  const options = await onRequestFreeOptions({ request: new Request("https://nishproductions.pages.dev/free_ai/web/api", { method: "OPTIONS" }) });
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("access-control-allow-headers"), "Content-Type");
  assert.match(options.headers.get("cache-control"), /no-store/);
});

test("free API runs with a fixed anonymous identity and never passes cookies or database credentials to chat", async () => {
  let captured;
  let rateAddress = "";
  const request = userMessageRequest({
    headers: { cookie: "ncp_session=must-not-be-read-or-forwarded", authorization: "Bearer caller-secret", "cf-connecting-ip": "203.0.113.24" },
  });
  const response = await onRequestFreePost({
    request,
    env: {
      DATABASE_CONNECTION_KEY: "database-secret",
      AI_DATABASE_URL_1: "postgres://private",
      OPENAI_API_KEY: "paid-provider-secret",
      SESSION_SECRET: "session-secret",
    },
    rateLimitImpl(address) { rateAddress = address; return { limited: false, retryAfterSeconds: 0 }; },
    createAIStreamResponseImpl: async options => {
      captured = options;
      return new Response("data: {\"type\":\"done\"}\n\n", { headers: { "content-type": "text/event-stream", "set-cookie": "unexpected=1; Secure" } });
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal(rateAddress, "203.0.113.24");
  assert.equal(captured.userId, "free-api-anonymous");
  assert.equal(captured.directApiClient, true);
  assert.equal(captured.strictToolAllowlist, true);
  assert.deepEqual(captured.providerToolsOverride.map(tool => tool.function.name), FREE_API_PROVIDER_TOOLS.map(tool => tool.function.name));
  assert.equal(captured.selectedDatabaseId, "");
  assert.equal(captured.allowAIDatabaseTools, false);
  assert.equal(captured.registerPdfArtifactImpl, null);
  assert.equal(captured.deletePdfArtifactImpl, null);
  assert.equal(captured.env.KILO_AI_GATEWAY_ENABLED, "true");
  assert.equal("DATABASE_CONNECTION_KEY" in captured.env, false);
  assert.equal("AI_DATABASE_URL_1" in captured.env, false);
  assert.equal("OPENAI_API_KEY" in captured.env, false);
  assert.equal("cookie" in captured, false);
  assert.equal("authorization" in captured, false);
});

test("free API can opt into the anonymous Horde route without exposing unrelated Vercel secrets", async () => {
  let captured;
  const response = await onRequestFreePost({
    request: userMessageRequest({ headers: { cookie: "ncp_session=not-forwarded", authorization: "Bearer caller-secret" } }),
    env: {
      FREE_AI_PROVIDER_ORDER: "aihorde",
      FREE_AI_HORDE_MODEL: "koboldcpp/Meta-Llama-3.1-8B-Instruct",
      DATABASE_CONNECTION_KEY: "database-secret",
      AI_DATABASE_URL_1: "postgres://private",
      SESSION_SECRET: "session-secret",
      OPENAI_API_KEY: "paid-provider-secret",
    },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    fetchImpl: async (url, init) => {
      captured = { url: String(url), init, body: JSON.parse(init.body) };
      return upstreamSse([
        { choices: [{ delta: { content: "A community worker answered." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  assert.equal(captured.url, "https://oai.aihorde.net/v1/chat/completions");
  assert.equal(captured.init.headers.authorization, "Bearer 0000000000");
  assert.equal(captured.body.model, "koboldcpp/Meta-Llama-3.1-8B-Instruct");
  assert.equal(captured.body.max_tokens, 512);
  assert.equal(captured.body.stream, true);
  assert.doesNotMatch(JSON.stringify(captured), /database-secret|postgres:\/\/private|session-secret|paid-provider-secret|caller-secret|ncp_session/);
  assert.match(await response.text(), /A community worker answered/);
});

test("forced public tool requests prefer models with documented function calling over worker-dependent Horde", async () => {
  const requestText = "What is the weather in Delhi right now?";
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { messages: [{ role: "user", content: requestText }], currentUserRequest: requestText } }),
    env: {
      FREE_AI_PROVIDER_ORDER: "aihorde,gemini",
      AI_HORDE_API_KEY: "horde-private-key",
      GEMINI_API_KEY: "gemini-private-key",
    },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    searchImpl: async query => [{ title: "Delhi weather", url: "https://weather.example/delhi", snippet: `Current conditions for ${query}.` }],
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      attempts.push({ url: String(url), body });
      if (attempts.length === 1) return new Response(JSON.stringify({ choices: [{
        finish_reason: "tool_calls",
        message: { role: "assistant", content: null, tool_calls: [{
          id: "public-weather-search", type: "function",
          function: { name: "search_web", arguments: JSON.stringify({ query: "current weather Delhi" }) },
        }] },
      }] }), { headers: { "content-type": "application/json" } });
      return upstreamSse([
        { choices: [{ delta: { content: "I found a current weather source for Delhi." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "the forced tool turn prefers the documented function-calling provider");
  assert.equal(attempts[1].url, "https://oai.aihorde.net/v1/chat/completions", "the final synthesis may use the provider-order fallback after the forced tool is complete");
  assert.deepEqual(attempts[0].body.tool_choice, { type: "function", function: { name: "search_web" } });
  assert.equal(attempts[1].body.tool_choice, "auto");
  assert.match(stream, /I found a current weather source for Delhi/);
});

test("public BazaarLink uses the examples/LLMprobe API base and the free auto router", async () => {
  let captured;
  const diagnostics = [];
  const response = await onRequestFreePost({
    request: userMessageRequest(),
    env: { FREE_AI_PROVIDER_ORDER: "bazaarlink", BAZAARLINK_API_KEY: "bazaarlink-private-key" },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: record => diagnostics.push(record),
    fetchImpl: async (url, init) => {
      captured = { url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) };
      return upstreamSse([
        { choices: [{ delta: { content: "The free model router answered." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  assert.equal(captured.url, "https://bazaarlink.ai/api/v1/chat/completions");
  assert.equal(captured.headers.get("authorization"), "Bearer bazaarlink-private-key");
  assert.equal(captured.body.model, "auto:free");
  assert.equal(captured.body.stream, true);
  assert.equal(captured.body.tool_choice, "auto");
  assert.ok(captured.body.tools.some(tool => tool.function.name === "search_web"));
  assert.match(await response.text(), /The free model router answered/);
  assert.deepEqual(diagnostics.map(record => [record.event, record.provider]), [["selected", "bazaarlink"]]);
  assert.doesNotMatch(JSON.stringify(diagnostics), /bazaarlink-private-key|Hello|system prompt/);
});

test("public free-route diagnostics report a safe upstream failure and successful provider failover", async () => {
  const diagnostics = [];
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest(),
    env: { FREE_AI_PROVIDER_ORDER: "bazaarlink,aihorde", BAZAARLINK_API_KEY: "bazaarlink-failover-secret" },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: record => diagnostics.push(record),
    fetchImpl: async (url, init) => {
      attempts.push({ url: String(url), body: JSON.parse(init.body) });
      if (String(url).includes("bazaarlink")) return new Response("private provider response with secret details", { status: 503 });
      return upstreamSse([
        { choices: [{ delta: { content: "The selected fallback completed the request." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.deepEqual(attempts.map(attempt => attempt.url), [
    "https://bazaarlink.ai/api/v1/chat/completions",
    "https://oai.aihorde.net/v1/chat/completions",
  ]);
  assert.match(stream, /The selected fallback completed the request/);
  assert.doesNotMatch(stream, /provider_diagnostics|private provider response/);
  assert.deepEqual(diagnostics.map(record => [record.event, record.provider, record.status, record.reason]), [
    ["failure", "bazaarlink", 503, "upstream_error"],
    ["selected", "aihorde", 200, undefined],
  ]);
  assert.equal(diagnostics[0].requestId, diagnostics[1].requestId);
  assert.doesNotMatch(JSON.stringify(diagnostics), /bazaarlink-failover-secret|private provider response|Hello/);
});

test("free API rejects account/database fields before starting a model request", async () => {
  let started = false;
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { messages: [{ role: "user", content: "Hello" }], selectedAIDatabase: "1" } }),
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    createAIStreamResponseImpl: async () => { started = true; return new Response(); },
  });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, "AI_DATABASE_UNAVAILABLE");
  assert.equal(started, false);
});

test("free API rejects saved-memory and client-handoff state rather than restoring it", async () => {
  for (const body of [
    { messages: [{ role: "user", content: "Hello" }], memoryNotes: ["saved account note"] },
    { messages: [{ role: "user", content: "Hello" }], savedChatsIndex: [] },
    { messages: [{ role: "user", content: "Hello" }], clientToolResults: [] },
    { messages: [{ role: "user", content: "Hello" }], continuationMessages: [] },
    { messages: [{ role: "user", content: "Continue" }], resumeTaskRequest: "Earlier task" },
    { messages: [{ role: "user", content: "Hello" }], action: "summarize" },
    { messages: [{ role: "user", content: "Hello" }], generateTitle: true },
  ]) {
    let started = false;
    const response = await onRequestFreePost({
      request: userMessageRequest({ body }),
      rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
      createAIStreamResponseImpl: async () => { started = true; return new Response(); },
    });
    assert.equal(response.status, body.action || body.generateTitle ? 400 : 403);
    assert.equal(started, false);
  }
});

test("free API validates JSON and applies a retry-after response to throttled callers", async () => {
  const malformed = await onRequestFreePost({
    request: new Request("https://nishproductions.pages.dev/free_ai/web/api", { method: "POST", headers: { "content-type": "application/json" }, body: "{" }),
  });
  assert.equal(malformed.status, 400);

  const limited = await onRequestFreePost({
    request: userMessageRequest(),
    rateLimitImpl: () => ({ limited: true, retryAfterSeconds: 42 }),
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "42");
  assert.equal((await limited.json()).code, "FREE_AI_RATE_LIMIT");
});

test("free API rate limiter enforces best-effort per-address minute and hour windows", () => {
  const minuteAddress = `free-minute-${crypto.randomUUID()}`;
  const start = 1_900_000_000_000;
  for (let index = 0; index < 8; index++) assert.equal(consumeFreeAIRateLimit(minuteAddress, start).limited, false);
  const minuteLimited = consumeFreeAIRateLimit(minuteAddress, start);
  assert.equal(minuteLimited.limited, true);
  assert.equal(minuteLimited.retryAfterSeconds, 60);
  assert.equal(consumeFreeAIRateLimit(minuteAddress, start + 60_001).limited, false);

  const hourAddress = `free-hour-${crypto.randomUUID()}`;
  for (let index = 0; index < 60; index++) assert.equal(consumeFreeAIRateLimit(hourAddress, start + index * 59_000).limited, false);
  const hourLimited = consumeFreeAIRateLimit(hourAddress, start + 60 * 59_000);
  assert.equal(hourLimited.limited, true);
  assert.equal(hourLimited.retryAfterSeconds > 0, true);
});

test("Vercel public route returns status metadata and streams an anonymous free completion", async () => {
  const get = await vercelFreeAIGet(new Request("https://nishcloudphone.vercel.app/api/free-ai"));
  assert.equal(get.status, 200);
  assert.equal((await get.json()).authenticationRequired, false);
  const head = await vercelFreeAIHead(new Request("https://nishcloudphone.vercel.app/api/free-ai", { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const options = await vercelFreeAIOptions(new Request("https://nishcloudphone.vercel.app/api/free-ai", { method: "OPTIONS" }));
  assert.equal(options.status, 204);

  const previousFetch = globalThis.fetch;
  const providerRequests = [];
  globalThis.fetch = async (input, init) => {
    providerRequests.push({ url: String(input), init, body: JSON.parse(init.body) });
    return upstreamSse([
      { choices: [{ delta: { content: "A rainbow forms when raindrops bend, reflect, and disperse sunlight." }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
    ]);
  };
  try {
    const response = await vercelFreeAIPost(new Request("https://nishcloudphone.vercel.app/api/free-ai", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "ncp_session=ignored", "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}` },
      body: JSON.stringify({ messages: [{ role: "user", content: "Explain rainbows briefly." }], currentUserRequest: "Explain rainbows briefly." }),
    }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    const stream = await response.text();
    assert.match(stream, /A rainbow forms when raindrops bend/);
    assert.match(stream, /"type":"done"/);
    assert.equal(providerRequests.length, 1);
    assert.equal(providerRequests[0].url, "https://ai-gateway.kilo.ai/api/v1/chat/completions");
    assert.equal(providerRequests[0].init.headers.authorization, undefined);
    assert.equal(providerRequests[0].body.model, "kilo-auto/free");
    const offeredToolNames = providerRequests[0].body.tools.map(tool => tool.function.name);
    assert.equal(offeredToolNames.includes("search_database_files"), false);
    assert.equal(offeredToolNames.includes("run_virtual_cli"), false);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("Pages relay uses a clean upstream request and does not forward a browser cookie or credentials", async () => {
  const previousFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (input, init) => {
    captured = { url: String(input), init };
    return new Response("data: {\"type\":\"done\"}\n\n", {
      headers: { "content-type": "text/event-stream", "set-cookie": "unexpected=1; Secure" },
    });
  };
  try {
    const request = new Request("https://nishproductions.pages.dev/free_ai/web/api", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "ncp_session=not-forwarded",
        authorization: "Bearer not-forwarded",
        "x-forwarded-for": "203.0.113.66",
        "cf-connecting-ip": "203.0.113.45",
      },
      body: JSON.stringify({ messages: [{ role: "user", content: "Hello" }] }),
    });
    const response = await pagesFreeAIRelay({ request });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(response.headers.get("set-cookie"), null);
    assert.match(response.headers.get("x-request-id"), /^[0-9a-f-]{36}$/i);
    assert.equal(captured.url, "https://nishcloudphone.vercel.app/api/free-ai");
    assert.equal(captured.init.redirect, "follow");
    assert.equal(captured.init.headers.get("cookie"), null);
    assert.equal(captured.init.headers.get("authorization"), null);
    assert.equal(captured.init.headers.get("x-forwarded-for"), "203.0.113.45");
    assert.equal(captured.init.headers.get("x-database-connection-key"), null);
    assert.equal(captured.init.headers.get("x-ncp-api-proxy"), null);
    assert.equal(captured.init.body.includes("Hello"), true);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("Pages relay correlates fetch failures without logging request or error contents", async () => {
  const previousFetch = globalThis.fetch;
  const previousConsoleError = console.error;
  const logged = [];
  globalThis.fetch = async () => { throw new TypeError("network failure; private prompt must not be logged"); };
  console.error = value => logged.push(String(value));
  try {
    const response = await pagesFreeAIRelay({
      request: new Request("https://nishproductions.pages.dev/free_ai/web/api", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "private prompt" }] }),
      }),
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("retry-after"), "3");
    const requestId = response.headers.get("x-request-id");
    assert.match(requestId, /^[0-9a-f-]{36}$/i);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "The free AI service is temporarily unavailable. Please retry.",
    });
    assert.equal(logged.length, 1);
    assert.deepEqual(JSON.parse(logged[0]), {
      source: "free-ai-relay",
      event: "upstream_failure",
      requestId,
      stage: "fetch",
      name: "TypeError",
    });
    assert.doesNotMatch(JSON.stringify(logged), /private prompt|network failure/);
  } finally {
    globalThis.fetch = previousFetch;
    console.error = previousConsoleError;
  }
});

test("Pages relay passes upstream HTTP errors through rather than mislabeling them as relay failures", async () => {
  const previousFetch = globalThis.fetch;
  const providerError = JSON.stringify({ ok: false, error: "The upstream provider returned an error." });
  globalThis.fetch = async () => new Response(providerError, {
    status: 503,
    headers: { "content-type": "application/json", "x-request-id": "vercel-request-id" },
  });
  try {
    const response = await pagesFreeAIRelay({
      request: new Request("https://nishproductions.pages.dev/free_ai/web/api", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "Hello" }] }),
      }),
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("x-request-id"), "vercel-request-id");
    assert.equal(response.headers.get("retry-after"), null);
    assert.deepEqual(await response.json(), JSON.parse(providerError));
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("Pages relay forwards an SSE body incrementally without buffering it", async () => {
  const previousFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  let releaseSecondChunk;
  const sseBody = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`data: {"type":"content","delta":"first"}\n\n`));
      releaseSecondChunk = () => {
        controller.enqueue(encoder.encode(`data: {"type":"done"}\n\n`));
        controller.close();
      };
    },
  });
  globalThis.fetch = async () => new Response(sseBody, { headers: { "content-type": "text/event-stream" } });
  try {
    const response = await pagesFreeAIRelay({
      request: new Request("https://nishproductions.pages.dev/free_ai/web/api", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "Hello" }] }),
      }),
    });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const first = await reader.read();
    assert.match(new TextDecoder().decode(first.value), /first/);
    const waitingForSecond = reader.read();
    let resolved = false;
    void waitingForSecond.then(() => { resolved = true; });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(resolved, false, "the relay must leave the provider stream open while awaiting later tokens");
    releaseSecondChunk();
    const second = await waitingForSecond;
    assert.match(new TextDecoder().decode(second.value), /done/);
    assert.equal((await reader.read()).done, true);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("Pages-to-Vercel Free AI POST streams a minimal chat completion end to end", async () => {
  const previousFetch = globalThis.fetch;
  const relayRequests = [];
  const providerRequests = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://nishcloudphone.vercel.app/api/free-ai") {
      relayRequests.push({ url, init, headers: new Headers(init.headers) });
      return vercelFreeAIPost(new Request(url, {
        method: init.method,
        headers: init.headers,
        body: init.body,
        redirect: init.redirect,
        signal: init.signal,
      }));
    }
    providerRequests.push({ url, init, body: JSON.parse(init.body) });
    return upstreamSse([
      { choices: [{ delta: { content: "Hello from the streamed Free AI response." }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
    ]);
  };
  try {
    const response = await pagesFreeAIRelay({
      request: new Request("https://nishproductions.pages.dev/free_ai/web/api", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "ncp_session=must-not-forward",
          authorization: "Bearer must-not-forward",
          "cf-connecting-ip": `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
        },
        body: JSON.stringify({ messages: [{ role: "user", content: "Hello" }] }),
      }),
    });

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/event-stream/i);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.match(response.headers.get("x-request-id"), /^[0-9a-f-]{36}$/i);
    const stream = await response.text();
    assert.match(stream, /Hello from the streamed Free AI response/);
    assert.match(stream, /"type":"done"/);

    assert.equal(relayRequests.length, 1);
    assert.equal(relayRequests[0].url, "https://nishcloudphone.vercel.app/api/free-ai");
    assert.equal(relayRequests[0].init.method, "POST");
    assert.equal(relayRequests[0].init.redirect, "follow");
    assert.equal(relayRequests[0].headers.get("cookie"), null);
    assert.equal(relayRequests[0].headers.get("authorization"), null);
    assert.deepEqual(JSON.parse(relayRequests[0].init.body), { messages: [{ role: "user", content: "Hello" }] });

    assert.equal(providerRequests.length, 1);
    assert.equal(providerRequests[0].url, "https://ai-gateway.kilo.ai/api/v1/chat/completions");
    assert.equal(providerRequests[0].body.model, "kilo-auto/free");
    assert.equal(providerRequests[0].body.stream, true);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
