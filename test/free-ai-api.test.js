import test from "node:test";
import assert from "node:assert/strict";
import { FREE_API_PROVIDER_TOOLS, configuredAIProviders, createFreeAIEnvironment, onRequestFreeGet, onRequestFreeOptions, onRequestFreePost } from "../functions/api/ai-chat.js";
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
  assert.equal(env.KILO_AI_GATEWAY_VISION_MODEL, "custom/vision:free");
  assert.equal(env.OPENROUTER_API_KEY, "openrouter-free-key");
  assert.equal(env.OPENROUTER_MODEL, "openrouter/free");
  assert.equal("DATABASE_CONNECTION_KEY" in env, false);
  assert.equal("AI_DATABASE_URL_1" in env, false);
  assert.equal("OPENAI_API_KEY" in env, false);
  assert.equal("GROQ_API_KEY" in env, false);
  assert.deepEqual(env.__FREE_AI_PROVIDER_ORDER, ["OPENROUTER_API_KEY", "KILO_AI_GATEWAY_API_KEY"]);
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
    "AI_HORDE_API_KEY", "GEMINI_API_KEY", "CLOUDFLARE_WORKERS_AI_API_KEY", "OPENROUTER_API_KEY", "KILO_AI_GATEWAY_API_KEY",
  ];
  assert.deepEqual(env.__FREE_AI_PROVIDER_ORDER, expectedOrder);
  const configuredProviders = configuredAIProviders(env, new Map());
  assert.deepEqual([...new Set(configuredProviders.map(provider => provider.key))], expectedOrder);
  assert.deepEqual(configuredProviders.filter(provider => provider.key === "CLOUDFLARE_WORKERS_AI_API_KEY").map(provider => provider.model), ["@cf/openai/gpt-oss-20b"], "the public free route excludes Cloudflare's potentially paid 120B backup");
  assert.equal(env.AI_HORDE_API_KEY, "horde-private-key");
  assert.equal(env.AI_HORDE_MODEL, "koboldcpp/Meta-Llama-3.1-8B-Instruct");
  assert.equal("GROQ_API_KEY" in env, false, "Groq is not enabled as a public free-tier provider until its current free eligibility is verified");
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
    assert.equal(captured.url, "https://nishcloudphone.vercel.app/api/free-ai");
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
