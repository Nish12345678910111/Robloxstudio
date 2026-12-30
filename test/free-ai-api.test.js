import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FREE_API_PROVIDER_TOOLS, configuredAIProviders, createFreeAIEnvironment, getFreeAIModelSelectionSnapshot, onRequestFreeGet, onRequestFreeOptions, onRequestFreePost } from "../functions/api/ai-chat.js";
import { FREE_AI_API_PATH, FREE_AI_MAX_MODEL_CHOICES, FREE_AI_MODEL_CATALOG, FREE_AI_MODEL_IDS, FREE_AI_RANDOM_MODEL, FREE_AI_RANDOM_MODEL_IDS, getFreeAIPlaygroundModelSelection } from "../cloudflare-pages/src/shared/free-ai-models.js";
import { consumeFreeAIRateLimit } from "../functions/_lib/free-ai-rate-limit.js";
import { signClientIpHeaders, verifySignedClientIp } from "../functions/_lib/http.js";
import { onRequest as pagesFreeAIRelay } from "../functions/nishaichat/free_ai/web/api.js";
import { onRequest as legacyPagesFreeAIRelay } from "../functions/free_ai/web/api.js";
import { configuredVisionProviders } from "../functions/api/vision.js";
import { GET as vercelFreeAIGet, HEAD as vercelFreeAIHead, OPTIONS as vercelFreeAIOptions, POST as vercelFreeAIPost } from "../app/api/free-ai/route.js";

const EXPECTED_PUBLIC_MODEL_IDS = Object.freeze([
  "auto:free", "gpt-oss-20b", "gpt-oss-120b", "vision-27b", "flash-lite", "community-free", "gateway-free", "volunteer-chat",
]);
const EXPECTED_RANDOM_MODEL_IDS = Object.freeze([...EXPECTED_PUBLIC_MODEL_IDS]);
const EXPECTED_PUBLIC_GROQ_MODEL_TARGETS = Object.freeze([
  Object.freeze(["gpt-oss-20b", "openai/gpt-oss-20b"]),
  Object.freeze(["gpt-oss-120b", "openai/gpt-oss-120b"]),
  Object.freeze(["vision-27b", "qwen/qwen3.8-27b"]),
]);
const EXPECTED_PUBLIC_GEMINI_MODEL_TARGETS = Object.freeze([
  Object.freeze(["flash-lite", "gemini-3.1-flash-lite"]),
]);
const EXPECTED_PUBLIC_CLOUDFLARE_MODEL_TARGETS = Object.freeze([
  Object.freeze(["gpt-oss-20b", "@cf/openai/gpt-oss-20b"]),
]);
const EXPECTED_PUBLIC_OPENROUTER_MODELS = Object.freeze([
  "openrouter/free",
  "nvidia/nemotron-3.5-super-vl:free",
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
  "recursive/flint-v1.1:free",
  "z-ai/glm-5.3:free",
]);
const EXPECTED_PUBLIC_GROQ_MODELS = Object.freeze(EXPECTED_PUBLIC_GROQ_MODEL_TARGETS.map(([, upstream]) => upstream));
const EXPECTED_PUBLIC_GEMINI_MODELS = Object.freeze(EXPECTED_PUBLIC_GEMINI_MODEL_TARGETS.map(([, upstream]) => upstream));
const SUNSET_IMAGE_REQUEST = "Create a detailed sunset-over-the-sea illustration with a glowing sun at the horizon, a colorful cloud-filled sky, reflected light across layered water, and a rocky foreground shoreline.";
const SPARSE_SUNSET_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520"><rect width="800" height="520" fill="#ffffff"/><path d="M0 440Q400 390 800 440L800 520H0Z" fill="#172e3c"/></svg>';
const SUNSET_IMAGE_SVG = readFileSync(new URL("./fixtures/sunset-over-sea.svg", import.meta.url), "utf8").trim();
const originalDatabaseConnectionKey = process.env.DATABASE_CONNECTION_KEY;
const FREE_AI_PROXY_KEY = "free-ai-test-proxy-key-".padEnd(64, "x");
const RELAY_ENV = Object.freeze({ DATABASE_CONNECTION_KEY: FREE_AI_PROXY_KEY });
process.env.DATABASE_CONNECTION_KEY = FREE_AI_PROXY_KEY;
after(() => {
  if (originalDatabaseConnectionKey === undefined) delete process.env.DATABASE_CONNECTION_KEY;
  else process.env.DATABASE_CONNECTION_KEY = originalDatabaseConnectionKey;
});

function trustedFreeAIHeaders(headers = {}) {
  const address = headers["cf-connecting-ip"] || headers["x-forwarded-for"] || "203.0.113.70";
  return {
    ...headers,
    ...signClientIpHeaders(address, FREE_AI_PROXY_KEY),
    "x-ncp-api-proxy": "cloudflare-pages",
    "x-database-connection-key": FREE_AI_PROXY_KEY,
  };
}

const relayWithConfiguredSecret = options => pagesFreeAIRelay({ ...options, env: RELAY_ENV });

function userMessageRequest({ body, headers = {} } = {}) {
  return new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body || { messages: [{ role: "user", content: "Hello" }], currentUserRequest: "Hello" }),
  });
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

function upstreamSse(events) {
  return new Response([...events.map(event => `data: ${JSON.stringify(event)}\n\n`), "data: [DONE]\n\n"].join(""), {
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

function serverEvents(output) {
  return output.split(/\r?\n\r?\n/).flatMap(block => {
    const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    try { return [JSON.parse(data)]; } catch { return []; }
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

test("free AI environment allowlists every configured free model from the approved sources", () => {
  const env = createFreeAIEnvironment({
    FREE_AI_PROVIDER_ORDER: "bazaarlink,openrouter,groq,gemini,cloudflare,openai,deepseek,kilo,aihorde",
    DATABASE_CONNECTION_KEY: "database-secret",
    AI_DATABASE_URL_1: "postgres://private",
    OPENAI_API_KEY: "paid-provider-secret",
    OPENROUTER_API_KEY: "openrouter-secret",
    GEMINI_API_KEY: "gemini-secret",
    CLOUDFLARE_WORKERS_AI_API_KEY: "cloudflare-secret",
    CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    DEEPSEEK_API_KEY: "deepseek-secret",
    KILO_AI_GATEWAY_API_KEY: "kilo-secret",
    AI_HORDE_API_KEY: "horde-secret",
    AI_HORDE_MODEL: "vendor/paid-model",
    AI_HORDE_BACKUP_MODELS: "vendor/paid-backup",
    GROQ_API_KEY: "groq-secret",
    BAZAARLINK_API_KEY: "bazaarlink-secret",
    FREE_AI_GROQ_MODEL: "openai/gpt-oss-120b",
    FREE_AI_GEMINI_MODEL: "gemini-3.8-flash",
    FREE_AI_BAZAARLINK_MODEL: "openai/gpt-4o-mini",
    FREE_AI_OPENROUTER_MODEL: "vendor/paid-model",
    FREE_AI_CLOUDFLARE_MODEL: "@cf/meta/llama-3.1-70b-instruct",
    CLOUDFLARE_WORKERS_AI_MODEL: "@cf/meta/llama-3.1-70b-instruct",
    GROQ_BACKUP_MODELS: "vendor/paid-model",
    GEMINI_BACKUP_MODELS: "vendor/paid-model",
    BAZAARLINK_BACKUP_MODELS: "vendor/paid-model",
    OPENROUTER_BACKUP_MODELS: "vendor/paid-model",
    KILO_AI_GATEWAY_BACKUP_MODELS: "vendor/paid-model",
  });
  assert.deepEqual(env.__FREE_AI_PROVIDER_ORDER, ["BAZAARLINK_API_KEY", "OPENROUTER_API_KEY", "GROQ_API_KEY", "GEMINI_API_KEY", "CLOUDFLARE_WORKERS_AI_API_KEY", "KILO_AI_GATEWAY_API_KEY", "AI_HORDE_API_KEY"]);
  assert.deepEqual(env.__FREE_AI_MODEL_ALLOWLISTS, {
    GROQ_API_KEY: [...EXPECTED_PUBLIC_GROQ_MODELS],
    GEMINI_API_KEY: [...EXPECTED_PUBLIC_GEMINI_MODELS],
    CLOUDFLARE_WORKERS_AI_API_KEY: ["@cf/openai/gpt-oss-20b"],
    BAZAARLINK_API_KEY: ["auto:free"],
    OPENROUTER_API_KEY: [...EXPECTED_PUBLIC_OPENROUTER_MODELS],
    KILO_AI_GATEWAY_API_KEY: ["kilo-auto/free"],
    AI_HORDE_API_KEY: ["koboldcpp/Meta-Llama-3.1-8B-Instruct"],
    G4F_API_KEY: ["gpt-4o-mini"],
    G4F_SPACE_AUTO_API_KEY: ["gpt-4o"],
    G4F_SPACE_GROQ_API_KEY: ["openai/gpt-oss-120b"],
    G4F_SPACE_OLLAMA_API_KEY: ["llama3.3"],
    G4F_SPACE_POLLINATIONS_API_KEY: ["openai"],
    G4F_SPACE_NVIDIA_API_KEY: ["meta/llama-3.1-70b-instruct"],
    G4F_SPACE_GEMINI_API_KEY: ["gemini-2.5-flash"],
  });
  assert.equal(env.GROQ_API_KEY, "groq-secret");
  assert.equal(env.GROQ_MODEL, "openai/gpt-oss-120b", "the larger model is included in the configured free model pool");
  assert.equal(env.GEMINI_API_KEY, "gemini-secret");
  assert.equal(env.GEMINI_MODEL, "gemini-3.1-flash-lite", "unlisted Gemini overrides fall back to the fixed Flash-Lite model");
  assert.equal(env.BAZAARLINK_API_KEY, "bazaarlink-secret");
  assert.equal(env.BAZAARLINK_MODEL, "auto:free", "unsupported model overrides fall back to the only allowed BazaarLink model");
  assert.equal(env.OPENROUTER_API_KEY, "openrouter-secret");
  assert.equal(env.OPENROUTER_MODEL, "openrouter/free", "unlisted OpenRouter overrides fall back to the fixed free router");
  assert.equal(env.KILO_AI_GATEWAY_API_KEY, "kilo-secret");
  assert.equal(env.KILO_AI_GATEWAY_MODEL, "kilo-auto/free");
  assert.equal(env.KILO_AI_GATEWAY_ENABLED, "true");
  assert.equal(env.AI_HORDE_API_KEY, "horde-secret");
  assert.equal(env.AI_HORDE_MODEL, "koboldcpp/Meta-Llama-3.1-8B-Instruct", "public Free AI ignores unlisted Horde model overrides");
  assert.equal(env.AI_HORDE_BACKUP_MODELS, "", "public Free AI removes arbitrary Horde model backups");
  assert.equal(env.CLOUDFLARE_WORKERS_AI_API_KEY, "cloudflare-secret");
  assert.equal(env.CLOUDFLARE_WORKERS_AI_MODEL, "@cf/openai/gpt-oss-20b", "unlisted Cloudflare model overrides are reduced to the verified free-tier target");
  assert.equal(env.CLOUDFLARE_ACCOUNT_ID, "0123456789abcdef0123456789abcdef");
  for (const key of ["DATABASE_CONNECTION_KEY", "AI_DATABASE_URL_1", "OPENAI_API_KEY", "DEEPSEEK_API_KEY"]) {
    assert.equal(key in env, false, `${key} is not copied into the public Free AI runtime`);
  }
  assert.equal(env.GROQ_BACKUP_MODELS, "");
  assert.equal(env.GEMINI_BACKUP_MODELS, "");
  assert.equal(env.BAZAARLINK_BACKUP_MODELS, "");
  assert.equal(env.OPENROUTER_BACKUP_MODELS, "");
  assert.equal(env.KILO_AI_GATEWAY_BACKUP_MODELS, "");
  const candidates = configuredAIProviders(env, new Map(), Date.now(), () => 0);
  assert.deepEqual(candidates.map(({ key, model }) => [key, model]), [
    ["BAZAARLINK_API_KEY", "auto:free"],
    ...EXPECTED_PUBLIC_OPENROUTER_MODELS.map(model => ["OPENROUTER_API_KEY", model]),
    ["GROQ_API_KEY", "openai/gpt-oss-120b"],
    ["GROQ_API_KEY", "openai/gpt-oss-20b"],
    ["GROQ_API_KEY", "qwen/qwen3.8-27b"],
    ["GEMINI_API_KEY", "gemini-3.1-flash-lite"],
    ["CLOUDFLARE_WORKERS_AI_API_KEY", "@cf/openai/gpt-oss-20b"],
    ["KILO_AI_GATEWAY_API_KEY", "kilo-auto/free"],
    ["AI_HORDE_API_KEY", "koboldcpp/Meta-Llama-3.1-8B-Instruct"],
  ]);
  const toolNames = FREE_API_PROVIDER_TOOLS.map(tool => tool.function.name);
  for (const databaseTool of ["search_database_files", "load_database_file", "pin_file", "search_ai_database_files", "read_ai_database_file"]) {
    assert.equal(toolNames.includes(databaseTool), false, `${databaseTool} is unavailable on the public endpoint`);
  }
  for (const clientOnlyTool of ["run_virtual_cli", "run_curl", "set_chat_title", "recall_chat_memory", "save_chat_memory_note", "clear_workspace_files"]) {
    assert.equal(toolNames.includes(clientOnlyTool), false, `${clientOnlyTool} is not a server-side public tool`);
  }
});
test("public Free AI defaults to the existing provider allowlist and ignores non-selected secrets", () => {
  const env = createFreeAIEnvironment({
    FREE_AI_PROVIDER_ORDER: "groq,gemini,bazaarlink,openai,deepseek",
    GROQ_API_KEY: "groq-private-key",
    BAZAARLINK_API_KEY: "bazaarlink-private-key",
    OPENROUTER_API_KEY: "openrouter-private-key",
    GEMINI_API_KEY: "gemini-private-key",
    CLOUDFLARE_WORKERS_AI_API_KEY: "cloudflare-private-key",
    CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    OPENAI_API_KEY: "paid-provider-secret",
    DEEPSEEK_API_KEY: "deepseek-private-key",
    KILO_AI_GATEWAY_API_KEY: "kilo-private-key",
    AI_HORDE_API_KEY: "horde-private-key",
    DATABASE_CONNECTION_KEY: "database-secret",
  });
  assert.deepEqual(env.__FREE_AI_PROVIDER_ORDER, ["GROQ_API_KEY", "GEMINI_API_KEY", "BAZAARLINK_API_KEY"]);
  assert.deepEqual([...new Set(configuredAIProviders(env, new Map(), Date.now(), () => 0).map(provider => provider.key))], [
    "GROQ_API_KEY", "GEMINI_API_KEY", "BAZAARLINK_API_KEY",
  ]);
  assert.deepEqual(FREE_AI_MODEL_IDS, EXPECTED_PUBLIC_MODEL_IDS);
  assert.deepEqual([...new Set(configuredAIProviders(env).map(provider => provider.model))].sort(), [
    "auto:free", ...EXPECTED_PUBLIC_GROQ_MODELS, ...EXPECTED_PUBLIC_GEMINI_MODELS,
  ].sort());
  const privateGroqPool = configuredAIProviders({ GROQ_API_KEY: "private-groq-key", GROQ_MODEL: "openai/gpt-oss-20b" });
  assert.deepEqual([...new Set(privateGroqPool.map(provider => provider.model))].sort(), ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);
  assert.equal("OPENROUTER_API_KEY" in env, false);
  assert.equal(env.GEMINI_API_KEY, "gemini-private-key", "Gemini is copied only for the isolated Free AI allowlist");
  assert.equal("CLOUDFLARE_WORKERS_AI_API_KEY" in env, false);
  assert.equal("OPENAI_API_KEY" in env, false);
  assert.equal("DEEPSEEK_API_KEY" in env, false);
  assert.equal("KILO_AI_GATEWAY_API_KEY" in env, false);
  assert.equal("AI_HORDE_API_KEY" in env, false);
  assert.equal("DATABASE_CONNECTION_KEY" in env, false);
  assert.doesNotMatch(JSON.stringify(env), /paid-provider-secret|database-secret|openrouter-private-key|cloudflare-private-key|deepseek-private-key|kilo-private-key|horde-private-key/);

  const noPublicProvider = createFreeAIEnvironment({
    FREE_AI_PROVIDER_ORDER: "cloudflare,openai,deepseek",
    OPENROUTER_API_KEY: "ignored-openrouter",
    GEMINI_API_KEY: "ignored-gemini",
    KILO_AI_GATEWAY_API_KEY: "ignored-kilo",
    AI_HORDE_API_KEY: "ignored-horde",
  });
  assert.deepEqual(noPublicProvider.__FREE_AI_PROVIDER_ORDER, []);
  assert.equal("OPENROUTER_API_KEY" in noPublicProvider, false);
  assert.equal("GEMINI_API_KEY" in noPublicProvider, false);
  assert.equal("KILO_AI_GATEWAY_API_KEY" in noPublicProvider, false);
});
test("public Free AI uses a smaller bounded output-token budget by default", () => {
  assert.equal(createFreeAIEnvironment({}).AI_MAX_COMPLETION_TOKENS, "2048");
  assert.equal(createFreeAIEnvironment({ FREE_AI_MAX_COMPLETION_TOKENS: "3000" }).AI_MAX_COMPLETION_TOKENS, "3000");
  assert.equal(createFreeAIEnvironment({ FREE_AI_MAX_COMPLETION_TOKENS: "16000" }).AI_MAX_COMPLETION_TOKENS, "4096");
  assert.equal(createFreeAIEnvironment({ AI_MAX_COMPLETION_TOKENS: "16000" }).AI_MAX_COMPLETION_TOKENS, "2048", "the private chat budget cannot silently raise the public API budget");
});

test("public free model candidates stay inside each enabled provider's fixed free allowlist", () => {
  const env = createFreeAIEnvironment({
    FREE_AI_PROVIDER_ORDER: "groq,gemini,bazaarlink,openrouter,kilo",
    GROQ_API_KEY: "groq-secret",
    GEMINI_API_KEY: "gemini-secret",
    BAZAARLINK_API_KEY: "bazaarlink-secret",
    OPENROUTER_API_KEY: "openrouter-secret",
    KILO_AI_GATEWAY_API_KEY: "kilo-secret",
    FREE_AI_GROQ_MODEL: "openai/gpt-oss-120b",
    FREE_AI_GEMINI_MODEL: "gemini-3.8-flash",
    FREE_AI_BAZAARLINK_MODEL: "openai/gpt-4o-mini",
    FREE_AI_OPENROUTER_MODEL: "vendor/paid-model",
    GROQ_BACKUP_MODELS: "vendor/paid-model,openai/gpt-oss-120b",
    GEMINI_BACKUP_MODELS: "vendor/paid-model,gemini-3.8-flash",
    BAZAARLINK_BACKUP_MODELS: "openai/gpt-4o-mini",
    OPENROUTER_BACKUP_MODELS: "vendor/paid-model",
    KILO_AI_GATEWAY_BACKUP_MODELS: "vendor/paid-model",
  });
  const candidates = configuredAIProviders(env, new Map(), Date.now(), () => 0);
  assert.deepEqual(candidates.map(({ key, model, url }) => [key, model, url]), [
    ["GROQ_API_KEY", "openai/gpt-oss-120b", "https://api.groq.com/openai/v1/chat/completions"],
    ["GROQ_API_KEY", "openai/gpt-oss-20b", "https://api.groq.com/openai/v1/chat/completions"],
    ["GROQ_API_KEY", "qwen/qwen3.8-27b", "https://api.groq.com/openai/v1/chat/completions"],
    ["GEMINI_API_KEY", "gemini-3.1-flash-lite", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"],
    ["BAZAARLINK_API_KEY", "auto:free", "https://bazaarlink.ai/api/v1/chat/completions"],
    ...EXPECTED_PUBLIC_OPENROUTER_MODELS.map(model => ["OPENROUTER_API_KEY", model, "https://openrouter.ai/api/v1/chat/completions"]),
    ["KILO_AI_GATEWAY_API_KEY", "kilo-auto/free", "https://ai-gateway.kilo.ai/api/v1/chat/completions"],
  ]);
  assert.equal(candidates.some(provider => /paid-model|gpt-4o-mini|groq-secret|gemini-secret|bazaarlink-secret/.test(provider.model)), false);
  assert.deepEqual(FREE_AI_MODEL_IDS, EXPECTED_PUBLIC_MODEL_IDS);
  assert.equal(FREE_AI_MODEL_IDS.includes("openai/gpt-oss-20b"), false, "provider-specific Groq names stay private to the server mapping");
  assert.equal(FREE_AI_MODEL_IDS.includes("gemini-3.1-flash-lite"), false, "provider-specific Gemini names stay private to the server mapping");
  assert.equal(FREE_AI_MODEL_IDS.includes("openrouter/free"), false, "provider-specific dynamic routes stay private to the server mapping");
  assert.equal(FREE_AI_MODEL_IDS.includes("kilo-auto/free"), false, "provider-specific dynamic routes stay private to the server mapping");
});
test("published Free AI model IDs are provider-neutral aliases, not upstream model names", () => {
  assert.deepEqual(FREE_AI_MODEL_IDS, EXPECTED_PUBLIC_MODEL_IDS);
  assert.deepEqual(EXPECTED_PUBLIC_GROQ_MODEL_TARGETS.map(([id]) => id), ["gpt-oss-20b", "gpt-oss-120b", "vision-27b"]);
  assert.deepEqual(EXPECTED_PUBLIC_GEMINI_MODEL_TARGETS.map(([id]) => id), ["flash-lite"]);
  assert.deepEqual(FREE_AI_RANDOM_MODEL_IDS, EXPECTED_RANDOM_MODEL_IDS);
  assert.deepEqual(FREE_AI_MODEL_CATALOG.map(({ id }) => id), FREE_AI_MODEL_IDS);
  assert.deepEqual(FREE_AI_MODEL_CATALOG.map(({ label }) => label), [
    "Automatic free route", "GPT-OSS 20B", "GPT-OSS 120B", "Vision 27B", "Flash-Lite 3.1", "Community Free Pool", "Shared Free Gateway", "Volunteer Worker Pool",
  ]);
  assert.ok(FREE_AI_MODEL_CATALOG.filter(model => model.vision).map(model => model.id).includes("vision-27b"));
  assert.doesNotMatch(JSON.stringify(FREE_AI_MODEL_CATALOG), /\b(?:Gemini|Groq|BazaarLink|OpenRouter|Kilo)\b/i);
  assert.deepEqual(getFreeAIModelSelectionSnapshot(), {
    models: EXPECTED_PUBLIC_MODEL_IDS,
    randomModel: "random:free",
    maxModelChoices: 4,
  });
  const env = createFreeAIEnvironment({
    FREE_AI_PROVIDER_ORDER: "groq,gemini,bazaarlink,openrouter,kilo",
    GROQ_API_KEY: "catalog-groq-key",
    GEMINI_API_KEY: "catalog-gemini-key",
    BAZAARLINK_API_KEY: "catalog-bazaarlink-key",
    OPENROUTER_API_KEY: "catalog-openrouter-key",
    KILO_AI_GATEWAY_API_KEY: "catalog-kilo-key",
  });
  const upstreamModels = [...new Set(configuredAIProviders(env, new Map(), Date.now(), () => 0).map(provider => provider.model))].sort();
  assert.deepEqual(upstreamModels, [
    "auto:free", ...EXPECTED_PUBLIC_GROQ_MODELS, ...EXPECTED_PUBLIC_GEMINI_MODELS,
    ...EXPECTED_PUBLIC_OPENROUTER_MODELS, "kilo-auto/free",
  ].sort());
  assert.equal(FREE_AI_MODEL_IDS.some(model => model.includes("/")), false);
  assert.equal(FREE_AI_MODEL_IDS.some(model => EXPECTED_PUBLIC_GROQ_MODELS.includes(model)), false);
  assert.equal(FREE_AI_MODEL_IDS.some(model => EXPECTED_PUBLIC_GEMINI_MODELS.includes(model)), false);
  assert.ok(FREE_AI_MODEL_CATALOG.filter(model => model.random).every(model => EXPECTED_RANDOM_MODEL_IDS.includes(model.id)));
});
test("public Free AI retains image-quality guidance and emits a complete, on-topic sunset SVG", async () => {
  const providerRequests = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: {
      messages: [{ role: "user", content: SUNSET_IMAGE_REQUEST }],
      currentUserRequest: SUNSET_IMAGE_REQUEST,
    } }),
    env: { FREE_AI_PROVIDER_ORDER: "groq", GROQ_API_KEY: "free-sunset-test-key" },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    fetchImpl: async (_url, init) => {
      const request = JSON.parse(init.body);
      providerRequests.push(request);
      if (providerRequests.length === 1) {
        const imageTool = request.tools.find(tool => tool.function.name === "create_svg_image");
        assert.ok(imageTool, "the public API exposes the shared SVG image tool");
        assert.match(imageTool.function.description, /complete, detailed, subject-faithful/);
        assert.match(request.messages[0].content, /Image-generation quality: create finished, original artwork that unmistakably depicts the user's exact requested subject/);
        assert.match(request.messages[0].content, /For a sunset over water, show a bright sun meeting a defined horizon/);
        return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
          role: "assistant",
          tool_calls: [{ id: "free-sunset-create", type: "function", function: {
            name: "create_svg_image",
            arguments: JSON.stringify({ filename: "sunset-over-sea", svg: SPARSE_SUNSET_SVG }),
          } }],
        } }] }), { headers: { "content-type": "application/json" } });
      }
      if (providerRequests.length === 2) {
        const rejectedImage = request.messages.filter(message => message.role === "tool").map(message => {
          try { return JSON.parse(message.content); } catch { return null; }
        }).find(result => result?.error);
        assert.match(rejectedImage?.error || "", /too sparse/i, "the mostly empty one-wave SVG is rejected with a corrective diagnostic");
        return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
          role: "assistant",
          tool_calls: [{ id: "free-sunset-redraw", type: "function", function: {
            name: "create_svg_image",
            arguments: JSON.stringify({ filename: "sunset-over-sea", svg: SUNSET_IMAGE_SVG }),
          } }],
        } }] }), { headers: { "content-type": "application/json" } });
      }
      if (providerRequests.length === 3) {
        const imageResult = request.messages.filter(message => message.role === "tool").map(message => {
          try { return JSON.parse(message.content); } catch { return null; }
        }).find(result => result?.artifactId);
        assert.ok(imageResult?.artifactId, "the complete SVG is registered as a request-scoped image artifact");
        return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
          role: "assistant",
          tool_calls: [{ id: "free-sunset-pin", type: "function", function: {
            name: "pin_file_for_delivery", arguments: JSON.stringify({ artifact_ids: [imageResult.artifactId] }),
          } }],
        } }] }), { headers: { "content-type": "application/json" } });
      }
      const pinResult = request.messages.filter(message => message.role === "tool").map(message => {
        try { return JSON.parse(message.content); } catch { return null; }
      }).find(result => result?.artifactIds);
      assert.equal(pinResult?.artifactIds?.length, 1);
      return upstreamSse([
        { choices: [{ delta: { content: "The sunset illustration is ready." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });

  assert.equal(response.status, 200);
  const events = serverEvents(await response.text());
  assert.equal(providerRequests.length, 4);
  assert.ok(events.some(event => event.type === "tool" && event.name === "create_svg_image" && event.state === "failed"));
  assert.equal(events.filter(event => event.type === "artifact").length, 1, "the sparse attempt is never emitted as an artifact");
  const artifactIndex = events.findIndex(event => event.type === "artifact");
  const pinIndex = events.findIndex(event => event.type === "pinned_files");
  assert.ok(artifactIndex >= 0 && pinIndex > artifactIndex, "the public API confirms the image artifact before delivery");
  const artifact = events[artifactIndex].artifact;
  assert.equal(artifact.filename, "sunset-over-sea.svg");
  assert.equal(artifact.mediaType, "image/svg+xml");
  assert.match(artifact.content, /viewBox="0 0 800 520"/);
  assert.match(artifact.content, /<circle[^>]+fill="#ffe390"/);
  assert.match(artifact.content, /<line[^>]+y1="310"[^>]+y2="310"/);
  assert.match(artifact.content, /M378 312L422 312/);
  assert.match(artifact.content, /M0 457L59 444/);
  const visibleShapes = artifact.content.match(/<(?:path|rect|circle|ellipse|line|polygon|polyline)\b/g) || [];
  assert.ok(visibleShapes.length >= 25, `the sunset composition contains layered visible shapes (found ${visibleShapes.length})`);
  assert.doesNotMatch(artifact.content, /<script\b|<image\b|<use\b|(?:href|xlink:href)\s*=/i, "the delivered artwork remains self-contained and safe");
  assert.equal(events[pinIndex].files[0].filename, artifact.filename);
  assert.equal(events.at(-1).type, "done");
});

test("public Free AI can use the allowlisted Groq GPT-OSS model without leaking its key", async () => {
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

test("public Free AI maps every alias to its configured allowlisted route without exposing upstream names", async () => {
  const cases = [
    ...EXPECTED_PUBLIC_GROQ_MODEL_TARGETS.map(([id, upstream]) => ({
      id,
      env: { FREE_AI_PROVIDER_ORDER: "groq", GROQ_API_KEY: "groq-map-key" },
      url: "https://api.groq.com/openai/v1/chat/completions",
      upstream,
      authorization: "Bearer groq-map-key",
    })),
    ...EXPECTED_PUBLIC_GEMINI_MODEL_TARGETS.map(([id, upstream]) => ({
      id,
      env: { FREE_AI_PROVIDER_ORDER: "gemini", GEMINI_API_KEY: "gemini-map-key" },
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      upstream,
      authorization: "Bearer gemini-map-key",
    })),
    ...EXPECTED_PUBLIC_CLOUDFLARE_MODEL_TARGETS.map(([id, upstream]) => ({
      id,
      env: {
        FREE_AI_PROVIDER_ORDER: "cloudflare",
        CLOUDFLARE_WORKERS_AI_API_KEY: "cloudflare-map-key",
        CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      },
      url: "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions",
      upstream,
      authorization: "Bearer cloudflare-map-key",
    })),
    {
      id: "auto:free", env: { FREE_AI_PROVIDER_ORDER: "bazaarlink", BAZAARLINK_API_KEY: "bazaar-map-key" },
      url: "https://bazaarlink.ai/api/v1/chat/completions", upstream: "auto:free", authorization: "Bearer bazaar-map-key",
    },
    {
      id: "community-free", env: { FREE_AI_PROVIDER_ORDER: "openrouter", OPENROUTER_API_KEY: "openrouter-map-key" },
      url: "https://openrouter.ai/api/v1/chat/completions", upstream: "openrouter/free",
      authorization: "Bearer openrouter-map-key", fallbacks: EXPECTED_PUBLIC_OPENROUTER_MODELS.slice(1),
    },
    {
      id: "gateway-free", env: { FREE_AI_PROVIDER_ORDER: "kilo" },
      url: "https://ai-gateway.kilo.ai/api/v1/chat/completions", upstream: "kilo-auto/free", authorization: "Bearer anonymous",
    },
    {
      id: "volunteer-chat", env: { FREE_AI_PROVIDER_ORDER: "aihorde" },
      url: "https://oai.aihorde.net/v1/chat/completions",
      upstream: "koboldcpp/Meta-Llama-3.1-8B-Instruct", authorization: null,
    },
  ];
  for (const model of cases) {
    let captured;
    const response = await onRequestFreePost({
      request: userMessageRequest({ body: { model: model.id, messages: [{ role: "user", content: "Hello" }] } }),
      env: model.env,
      rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
      providerHealthStore: new Map(),
      providerModelRandom: () => 0,
      providerDiagnosticLogger: () => {},
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        const headers = new Headers(init.headers);
        captured = {
          url: String(url),
          model: body.model,
          fallbacks: body.models || [],
          authorization: headers.get("authorization"),
        };
        return upstreamSse([
          { choices: [{ delta: { content: "The selected route answered." }, finish_reason: null }] },
          { choices: [{ delta: {}, finish_reason: "stop" }] },
        ]);
      },
    });
    assert.equal(response.status, 200, model.id);
    const stream = await response.text();
    assert.deepEqual(captured, {
      url: model.url,
      model: model.upstream,
      fallbacks: model.fallbacks || [],
      authorization: model.authorization,
    }, model.id);
    assert.deepEqual(serverEvents(stream).filter(event => event.type === "model").map(event => event.modelId), [model.id]);
    assert.doesNotMatch(stream, /groq|gemini|bazaarlink|openrouter|kilo|horde|0000000000|koboldcpp|nvidia|google\/gemma|qwen\/qwen|openai\/gpt-oss|gemini-3\.1-flash-lite|kilo-auto/i);
  }
});
test("gpt-oss-20b retries only its documented free Groq and Cloudflare targets", async () => {
  const attempts = [];
  const accountId = "0123456789abcdef0123456789abcdef";
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { model: "gpt-oss-20b", messages: [{ role: "user", content: "Hello" }] } }),
    env: {
      FREE_AI_PROVIDER_ORDER: "groq,cloudflare",
      GROQ_API_KEY: "free-groq-fallback-key",
      CLOUDFLARE_WORKERS_AI_API_KEY: "free-cloudflare-fallback-key",
      CLOUDFLARE_ACCOUNT_ID: accountId,
      FREE_AI_CLOUDFLARE_MODEL: "@cf/meta/llama-3.1-70b-instruct",
      CLOUDFLARE_WORKERS_AI_MODEL: "@cf/meta/llama-3.1-70b-instruct",
    },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      const authorization = new Headers(init.headers).get("authorization");
      attempts.push({ url: String(url), model: body.model, authorization });
      if (String(url).includes("api.groq.com")) return new Response("private Groq error", { status: 503 });
      return upstreamSse([
        { choices: [{ delta: { content: "The Cloudflare free model answered." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const output = await response.text();
  assert.deepEqual(attempts, [
    { url: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-20b", authorization: "Bearer free-groq-fallback-key" },
    { url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1/chat/completions`, model: "@cf/openai/gpt-oss-20b", authorization: "Bearer free-cloudflare-fallback-key" },
  ]);
  assert.match(output, /The Cloudflare free model answered/);
  assert.deepEqual(serverEvents(output).filter(event => event.type === "model").map(event => event.modelId), ["gpt-oss-20b"]);
  assert.doesNotMatch(output, /private Groq error|free-groq-fallback-key|free-cloudflare-fallback-key|@cf\/meta\/llama/);
});

test("auto:free silently falls back from BazaarLink through keyless Kilo to anonymous AI Horde", async () => {
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { model: "auto:free", messages: [{ role: "user", content: "Hello" }] } }),
    env: { BAZAARLINK_API_KEY: "bazaarlink-auto-secret" },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      const authorization = new Headers(init.headers).get("authorization");
      attempts.push({ url: String(url), model: body.model, maxTokens: body.max_tokens, authorization });
      if (String(url).includes("aihorde.net")) {
        return upstreamSse([
          { choices: [{ delta: { content: "A volunteer worker answered." }, finish_reason: null }] },
          { choices: [{ delta: {}, finish_reason: "stop" }] },
        ]);
      }
      return new Response("private provider failure", { status: 503 });
    },
  });
  assert.equal(response.status, 200);
  const output = await response.text();
  assert.deepEqual(attempts, [
    { url: "https://bazaarlink.ai/api/v1/chat/completions", model: "auto:free", maxTokens: 2_048, authorization: "Bearer bazaarlink-auto-secret" },
    { url: "https://ai-gateway.kilo.ai/api/v1/chat/completions", model: "kilo-auto/free", maxTokens: 1_024, authorization: "Bearer anonymous" },
    { url: "https://oai.aihorde.net/v1/chat/completions", model: "koboldcpp/Meta-Llama-3.1-8B-Instruct", maxTokens: 512, authorization: null },
  ]);
  assert.match(output, /A volunteer worker answered/);
  assert.deepEqual(serverEvents(output).filter(event => event.type === "model").map(event => event.modelId), ["volunteer-chat"]);
  assert.doesNotMatch(output, /private provider failure|bazaarlink-auto-secret|0000000000|kilo-auto|koboldcpp/);
});

test("the community-free alias survives an upstream model fallback without exposing that model ID", async () => {
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { model: "community-free", messages: [{ role: "user", content: "Hello" }] } }),
    env: { FREE_AI_PROVIDER_ORDER: "openrouter", OPENROUTER_API_KEY: "community-fallback-secret" },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      attempts.push({ url: String(url), model: body.model });
      if (body.model === "openrouter/free") return new Response("private routing failure", { status: 404 });
      return upstreamSse([
        { choices: [{ delta: { content: "A free pool fallback answered." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const output = await response.text();
  assert.deepEqual(attempts, [
    { url: "https://openrouter.ai/api/v1/chat/completions", model: "openrouter/free" },
    { url: "https://openrouter.ai/api/v1/chat/completions", model: EXPECTED_PUBLIC_OPENROUTER_MODELS[1] },
  ]);
  assert.match(output, /A free pool fallback answered/);
  assert.deepEqual(serverEvents(output).filter(event => event.type === "model").map(event => event.modelId), ["community-free"]);
  assert.doesNotMatch(output, /community-fallback-secret|openrouter\/free|nvidia\/|private routing failure/i);
});

test("Free AI retries only the fixed free route pool, then follows the next ordered public alias", async () => {
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: {
      models: ["community-free", "gateway-free"],
      messages: [{ role: "user", content: "Hello" }],
      currentUserRequest: "Hello",
    } }),
    env: {
      FREE_AI_PROVIDER_ORDER: "openrouter,kilo",
      OPENROUTER_API_KEY: "openrouter-fallback-secret",
    },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      const headers = new Headers(init.headers);
      attempts.push({ url: String(url), model: body.model, fallbacks: body.models || [], authorization: headers.get("authorization") });
      if (String(url) === "https://openrouter.ai/api/v1/chat/completions") {
        return new Response("private OpenRouter failure", { status: 503 });
      }
      return upstreamSse([
        { choices: [{ delta: { content: "The next free route completed the request." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });

  assert.equal(response.status, 200);
  const output = await response.text();
  assert.deepEqual(attempts.map(({ url, model }) => [url, model]), [
    ...EXPECTED_PUBLIC_OPENROUTER_MODELS.map(model => ["https://openrouter.ai/api/v1/chat/completions", model]),
    ["https://ai-gateway.kilo.ai/api/v1/chat/completions", "kilo-auto/free"],
  ]);
  assert.deepEqual(attempts[0].fallbacks, EXPECTED_PUBLIC_OPENROUTER_MODELS.slice(1));
  assert.ok(attempts.slice(0, -1).every(attempt => attempt.authorization === "Bearer openrouter-fallback-secret"));
  assert.equal(attempts.at(-1).authorization, "Bearer anonymous", "Kilo's keyless route uses its documented anonymous credential");
  assert.match(output, /The next free route completed the request/);
  assert.deepEqual(serverEvents(output).filter(event => event.type === "model").map(event => event.modelId), ["gateway-free"]);
  assert.doesNotMatch(output, /private OpenRouter failure|openrouter-fallback-secret|openrouter\/free|nvidia\/|gemma|kilo-auto/i);
});

test("a single explicit Free AI model is not silently replaced after an upstream failure", async () => {
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { model: "gpt-oss-20b", messages: [{ role: "user", content: "Hello" }] } }),
    env: {
      FREE_AI_PROVIDER_ORDER: "groq,gemini,bazaarlink",
      GROQ_API_KEY: "explicit-groq-key",
      GEMINI_API_KEY: "unused-gemini-key",
      BAZAARLINK_API_KEY: "unused-bazaarlink-key",
    },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async url => {
      attempts.push(String(url));
      return new Response("private upstream error", { status: 503 });
    },
  });
  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.deepEqual(attempts, ["https://api.groq.com/openai/v1/chat/completions"]);
  assert.match(stream, /"type":"error"/);
  assert.doesNotMatch(stream, /private upstream error|unused-gemini-key|unused-bazaarlink-key/);
});

test("Gemini Flash-Lite uses the private server key and the bounded public token budget", async () => {
  let captured;
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { model: "flash-lite", messages: [{ role: "user", content: "Hello" }] } }),
    env: { FREE_AI_PROVIDER_ORDER: "gemini", GEMINI_API_KEY: "gemini-private-key" },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, init) => {
      captured = { url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) };
      return upstreamSse([
        { choices: [{ delta: { content: "Gemini completed the public request." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  assert.equal(captured.url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  assert.equal(captured.headers.get("authorization"), "Bearer gemini-private-key");
  assert.equal(captured.headers.get("x-goog-api-key"), "gemini-private-key");
  assert.equal(captured.body.model, "gemini-3.1-flash-lite");
  assert.equal(captured.body.max_tokens, 1024, "Gemini's lower provider cap keeps public completions bounded");
  assert.ok(captured.body.tools.some(tool => tool.function.name === "pin_file_for_delivery"));
  const stream = await response.text();
  assert.match(stream, /Gemini completed the public request/);
  assert.doesNotMatch(stream, /gemini-private-key/);
});

test("Free AI analyzes attached images through a neutral, configured vision path", async () => {
  const imageBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]).toString("base64");
  const calls = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: {
      model: "flash-lite",
      messages: [{ role: "user", content: "Describe the attached image." }],
      currentUserRequest: "Describe the attached image.",
      visionImage: { imageBase64, mediaType: "image/png" },
    } }),
    env: { FREE_AI_PROVIDER_ORDER: "gemini", GEMINI_API_KEY: "free-vision-secret" },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      const headers = new Headers(init.headers);
      calls.push({ url: String(url), body, headers });
      if (body.stream === false) {
        assert.equal(body.model, "gemini-3.1-flash-lite");
        assert.equal(body.messages[0].content[1].image_url.url, `data:image/png;base64,${imageBase64}`);
        assert.equal(headers.get("x-goog-api-key"), "free-vision-secret");
        return jsonResponse({ choices: [{ message: { content: "A small red kite is flying above a park." } }] });
      }
      assert.ok(body.tools.some(tool => tool.function.name === "analyze_attached_image"));
      assert.equal(headers.get("x-goog-api-key"), "free-vision-secret");
      assert.ok(body.messages.some(message => message.role === "system" && message.content.includes("A small red kite is flying above a park.")));
      return upstreamSse([
        { choices: [{ delta: { content: "The image shows a small red kite flying above a park." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.deepEqual(calls.map(call => [call.url, call.body.model, call.body.stream]), [
    ["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-3.1-flash-lite", false],
    ["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-3.1-flash-lite", true],
  ]);
  assert.match(stream, /The image shows a small red kite flying above a park/);
  assert.doesNotMatch(stream, /free-vision-secret|gemini|bazaarlink|groq|imageBase64|iVBORw/);
  assert.ok(serverEvents(stream).some(event => event.type === "model" && event.modelId === "flash-lite"));
});

test("random:free silently tries the full free pool after failures and keeps the random choice", async () => {
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { model: "random:free", messages: [{ role: "user", content: "Explain one useful way to reduce household food waste." }] } }),
    env: { FREE_AI_PROVIDER_ORDER: "groq,gemini", GROQ_API_KEY: "groq-random-fallback-key", GEMINI_API_KEY: "gemini-random-fallback-key" },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, init) => {
      const model = JSON.parse(init.body).model;
      attempts.push({ url: String(url), model });
      if (model !== "gemini-3.1-flash-lite") return new Response("temporary model failure", { status: 503 });
      return upstreamSse([
        { choices: [{ delta: { content: "A useful step is to plan meals around what you already have." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.deepEqual(attempts, [
    { url: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-20b" },
    { url: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-120b" },
    { url: "https://api.groq.com/openai/v1/chat/completions", model: "qwen/qwen3.8-27b" },
    { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", model: "gemini-3.1-flash-lite" },
  ]);
  assert.match(stream, /A useful step is to plan meals/);
  assert.equal(serverEvents(stream).some(event => event.type === "model"), false, "random selection does not publish or switch to the successful alias");
  assert.doesNotMatch(stream, /groq|gemini|bazaarlink|temporary model failure|qwen\/qwen/);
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

test("Free AI playground keeps named choices single-model and reserves fallback for the automatic pool", () => {
  for (const modelId of FREE_AI_MODEL_IDS) {
    assert.deepEqual(getFreeAIPlaygroundModelSelection(modelId), { model: modelId });
  }
  assert.deepEqual(getFreeAIPlaygroundModelSelection(FREE_AI_RANDOM_MODEL), { model: FREE_AI_RANDOM_MODEL });
  assert.throws(() => getFreeAIPlaygroundModelSelection("unlisted/model"), /Choose a listed model ID/);

  const page = readFileSync(new URL("../cloudflare-pages/src/shared/FreeAIPage.jsx", import.meta.url), "utf8");
  assert.match(page, /Choose a named model to use that choice alone/);
  assert.match(page, /Retry with automatic free models/);
  assert.match(page, /const \[selectedModel, setSelectedModel\] = useState\(FREE_AI_RANDOM_MODEL\)/);
  assert.doesNotMatch(page, /setSelectedModel\(payload\.modelId\)/, "the resolved model event never changes the user's picker choice");
  assert.match(page, /random requests keep the choice private/);
  assert.match(page, /getFreeAIPlaygroundModelSelection\(modelForRequest\)/);
});

test("public GET documents model selection without exposing provider configuration", async () => {
  const snapshot = getFreeAIModelSelectionSnapshot();
  assert.deepEqual(snapshot, {
    models: [...FREE_AI_MODEL_IDS],
    randomModel: FREE_AI_RANDOM_MODEL,
    maxModelChoices: FREE_AI_MAX_MODEL_CHOICES,
  });

  const response = onRequestFreeGet({
    request: new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api"),
    env: {
      FREE_AI_PROVIDER_ORDER: "aihorde,openrouter,groq,bazaarlink",
      AI_HORDE_API_KEY: "horde-private-key",
      OPENROUTER_API_KEY: "openrouter-private-key",
      GROQ_API_KEY: "groq-private-key",
      BAZAARLINK_API_KEY: "bazaarlink-private-key",
    },
  });
  const body = await response.json();
  assert.equal(body.authenticationRequired, false);
  assert.equal(body.endpoint, FREE_AI_API_PATH);
  assert.deepEqual(body.models, FREE_AI_MODEL_IDS);
  assert.equal(body.randomModel, FREE_AI_RANDOM_MODEL);
  assert.deepEqual(body.modelSelection, {
    field: "model",
    multipleField: "models",
    random: "random:free",
    maxChoices: 4,
  });
  assert.equal("providerStatus" in body, false);
  assert.equal("providerOrder" in body, false);
  assert.doesNotMatch(JSON.stringify(body), /providers|horde|openrouter|groq|gemini|bazaarlink|qwen|private-key/i);
});

test("free API defaults to random:free, accepts provider-neutral model IDs, and rejects other names", async () => {
  const cases = [
    [{}, { mode: "random", models: [] }],
    [{ model: "random:free" }, { mode: "random", models: [] }],
    [{ model: "auto:free" }, { mode: "explicit", models: ["auto:free"] }],
    [{ model: "gpt-oss-20b" }, { mode: "explicit", models: ["gpt-oss-20b"] }],
    [{ model: "gpt-oss-120b" }, { mode: "explicit", models: ["gpt-oss-120b"] }],
    [{ model: "vision-27b" }, { mode: "explicit", models: ["vision-27b"] }],
    [{ model: "flash-lite" }, { mode: "explicit", models: ["flash-lite"] }],
    [{ model: "community-free" }, { mode: "explicit", models: ["community-free"] }],
    [{ model: "gateway-free" }, { mode: "explicit", models: ["gateway-free"] }],
    [{ model: "volunteer-chat" }, { mode: "explicit", models: ["volunteer-chat"] }],
    [{ models: ["gpt-oss-20b", "gpt-oss-120b", "vision-27b", "flash-lite"] }, { mode: "explicit", models: ["gpt-oss-20b", "gpt-oss-120b", "vision-27b", "flash-lite"] }],
    [{ models: ["auto:free", "community-free", "gateway-free", "volunteer-chat"] }, { mode: "explicit", models: ["auto:free", "community-free", "gateway-free", "volunteer-chat"] }],
  ];
  for (const [selection, expected] of cases) {
    let captured;
    const response = await onRequestFreePost({
      request: userMessageRequest({ body: { messages: [{ role: "user", content: "Hello" }], currentUserRequest: "Hello", ...selection } }),
      env: { GROQ_API_KEY: "selection-groq-key", BAZAARLINK_API_KEY: "selection-bazaarlink-key" },
      rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
      createAIStreamResponseImpl: async options => {
        captured = options.freeAIModelSelection;
        return new Response("model selection captured", { headers: { "content-type": "text/event-stream" } });
      },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(captured, expected);
  }

  for (const selection of [
    { model: "unknown/model" },
    { model: "openai/gpt-oss-20b" },
    { model: "gemini-3.1-flash-lite" },
    { model: "openrouter/free" },
    { model: "auto:free", models: ["gpt-oss-20b"] },
    { models: ["gpt-oss-20b", "auto:free", "gpt-oss-20b", "auto:free", "gpt-oss-20b"] },
    { models: "gpt-oss-20b" },
    { models: ["random:free", "auto:free"] },
  ]) {
    let started = false;
    const response = await onRequestFreePost({
      request: userMessageRequest({ body: { messages: [{ role: "user", content: "Hello" }], currentUserRequest: "Hello", ...selection } }),
      rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
      createAIStreamResponseImpl: async () => { started = true; return new Response(); },
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "FREE_AI_MODEL_SELECTION_INVALID");
    assert.equal(started, false);
  }
});
test("free API limits fallback attempts to the requested provider-neutral model choices in order", async () => {
  const attempts = [];
  const choices = ["gpt-oss-20b", "auto:free"];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: {
      models: choices,
      messages: [{ role: "user", content: "Hello" }],
      currentUserRequest: "Hello",
    } }),
    env: {
      FREE_AI_PROVIDER_ORDER: "groq,bazaarlink",
      GROQ_API_KEY: "model-selection-groq-key",
      BAZAARLINK_API_KEY: "model-selection-bazaarlink-key",
    },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      attempts.push({ url: String(url), model: body.model, maxTokens: body.max_tokens });
      if (String(url).includes("api.groq.com")) return new Response("temporary failure", { status: 503 });
      return upstreamSse([
        { choices: [{ delta: { content: "The selected fallback completed the request." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.deepEqual(attempts.map(attempt => attempt.model), ["openai/gpt-oss-20b", "auto:free"]);
  assert.deepEqual(attempts.map(attempt => attempt.url), [
    "https://api.groq.com/openai/v1/chat/completions",
    "https://bazaarlink.ai/api/v1/chat/completions",
  ]);
  assert.ok(attempts.every(attempt => attempt.maxTokens <= 4_096));
  assert.match(stream, /The selected fallback completed the request/);
});
test("Free AI tries numbered-only keys in order before continuing to the selected provider fallback", async () => {
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: {
      models: ["gpt-oss-20b", "auto:free"],
      messages: [{ role: "user", content: "Hello" }],
      currentUserRequest: "Hello",
    } }),
    env: {
      FREE_AI_PROVIDER_ORDER: "groq,bazaarlink",
      GROQ_API_KEY_10: "free-groq-ten-key",
      GROQ_API_KEY_2: "free-groq-two-key",
      BAZAARLINK_API_KEY_1: "free-bazaarlink-key",
      OPENROUTER_API_KEY_1: "must-not-enter-free-api",
    },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, options) => {
      const attempt = {
        url: String(url),
        apiKey: String(options.headers.authorization || "").replace(/^Bearer /, ""),
        model: JSON.parse(options.body).model,
      };
      attempts.push(attempt);
      if (attempt.url.includes("api.groq.com")) return new Response("private rate-limit details", { status: 429 });
      return upstreamSse([
        { choices: [{ delta: { content: "The numbered-key fallback succeeded." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });

  assert.equal(response.status, 200);
  assert.match(await response.text(), /The numbered-key fallback succeeded/);
  assert.deepEqual(attempts.map(({ apiKey, model }) => [apiKey, model]), [
    ["free-groq-two-key", "openai/gpt-oss-20b"],
    ["free-groq-ten-key", "openai/gpt-oss-20b"],
    ["free-bazaarlink-key", "auto:free"],
  ]);
});
test("opt-in OpenRouter Free AI supports numbered secrets before trying its next free model", async () => {
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { model: "community-free", messages: [{ role: "user", content: "Hello" }] } }),
    env: {
      FREE_AI_PROVIDER_ORDER: "openrouter",
      OPENROUTER_API_KEY_10: "free-openrouter-ten-key",
      OPENROUTER_API_KEY_2: "free-openrouter-two-key",
    },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: () => {},
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      const headers = new Headers(init.headers);
      attempts.push({ url: String(url), model: body.model, authorization: headers.get("authorization") });
      if (attempts.length === 1) return new Response("private credential failure", { status: 503 });
      return upstreamSse([
        { choices: [{ delta: { content: "The numbered OpenRouter credential answered." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const output = await response.text();
  assert.deepEqual(attempts, [
    { url: "https://openrouter.ai/api/v1/chat/completions", model: "openrouter/free", authorization: "Bearer free-openrouter-two-key" },
    { url: "https://openrouter.ai/api/v1/chat/completions", model: "openrouter/free", authorization: "Bearer free-openrouter-ten-key" },
  ]);
  assert.match(output, /The numbered OpenRouter credential answered/);
  assert.deepEqual(serverEvents(output).filter(event => event.type === "model").map(event => event.modelId), ["community-free"]);
  assert.doesNotMatch(output, /free-openrouter-(?:two|ten)-key|private credential failure/i);
});

test("Cloudflare Free AI accepts numbered server-side tokens but keeps its model allowlist fixed", () => {
  const accountId = "0123456789abcdef0123456789abcdef";
  const env = createFreeAIEnvironment({
    FREE_AI_PROVIDER_ORDER: "cloudflare",
    CLOUDFLARE_ACCOUNT_ID: accountId,
    CLOUDFLARE_WORKERS_AI_API_KEY_10: "cloudflare-token-ten",
    CLOUDFLARE_WORKERS_AI_API_KEY_2: "cloudflare-token-two",
    FREE_AI_CLOUDFLARE_MODEL: "@cf/meta/llama-3.1-70b-instruct",
    CLOUDFLARE_WORKERS_AI_VISION_MODEL: "@cf/moonshotai/kimi-k2.6",
    CLOUDFLARE_WORKERS_AI_VISION_BACKUP_MODELS: "@cf/moonshotai/kimi-k2.6",
  });
  assert.deepEqual(env.__FREE_AI_PROVIDER_ORDER, ["CLOUDFLARE_WORKERS_AI_API_KEY"]);
  assert.equal(env.CLOUDFLARE_WORKERS_AI_API_KEY_2, "cloudflare-token-two");
  assert.equal(env.CLOUDFLARE_WORKERS_AI_API_KEY_10, "cloudflare-token-ten");
  assert.equal(env.CLOUDFLARE_WORKERS_AI_MODEL, "@cf/openai/gpt-oss-20b");
  assert.equal("CLOUDFLARE_WORKERS_AI_VISION_MODEL" in env, false, "the public environment excludes private vision-model overrides");
  assert.equal("CLOUDFLARE_WORKERS_AI_VISION_BACKUP_MODELS" in env, false, "the public environment excludes arbitrary vision fallbacks");
  assert.deepEqual(configuredVisionProviders(env).map(({ name, model }) => [name, model]), [
    ["cloudflare_workers_ai", "@cf/google/gemma-4-26b-a4b-it"],
    ["cloudflare_workers_ai", "@cf/google/gemma-4-26b-a4b-it"],
  ]);
  const candidates = configuredAIProviders(env, new Map(), Date.now(), () => 0)
    .map(({ healthKey, apiKey, model, url }) => [healthKey, apiKey, model, url]);
  assert.deepEqual(candidates, [
    ["CLOUDFLARE_WORKERS_AI_API_KEY_2", "cloudflare-token-two", "@cf/openai/gpt-oss-20b", `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1/chat/completions`],
    ["CLOUDFLARE_WORKERS_AI_API_KEY_10", "cloudflare-token-ten", "@cf/openai/gpt-oss-20b", `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1/chat/completions`],
  ]);
});

test("Free AI defaults to keyed providers plus keyless Kilo and AI Horde routes", () => {
  const env = createFreeAIEnvironment({
    GROQ_API_KEY: "groq-secret",
    GEMINI_API_KEY: "gemini-secret",
    BAZAARLINK_API_KEY: "bazaarlink-secret",
    OPENROUTER_API_KEY: "ignored-openrouter",
    KILO_AI_GATEWAY_API_KEY: "kilo-secret",
    CLOUDFLARE_WORKERS_AI_API_KEY: "ignored-cloudflare",
    CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  });
  assert.deepEqual(env.__FREE_AI_PROVIDER_ORDER, [
    "GROQ_API_KEY", "GEMINI_API_KEY", "BAZAARLINK_API_KEY", "KILO_AI_GATEWAY_API_KEY", "AI_HORDE_API_KEY",
  ]);
  assert.deepEqual(configuredVisionProviders(env).map(({ name, model }) => [name, model]), [
    ["groq", "qwen/qwen3.8-27b"],
    ["gemini", "gemini-3.1-flash-lite"],
    ["bazaarlink", "auto:free"],
  ]);
  assert.equal(env.KILO_AI_GATEWAY_API_KEY, "kilo-secret");
  assert.equal(env.KILO_AI_GATEWAY_ENABLED, "true");
  assert.equal(env.AI_HORDE_ANONYMOUS_ENABLED, "true");
  assert.equal(env.AI_HORDE_MODEL, "koboldcpp/Meta-Llama-3.1-8B-Instruct");
  assert.equal("OPENROUTER_API_KEY" in env, false, "OpenRouter remains opt-in");
  assert.equal("CLOUDFLARE_WORKERS_AI_API_KEY" in env, false, "Cloudflare remains opt-in");

  const keyless = createFreeAIEnvironment({});
  assert.deepEqual(keyless.__FREE_AI_PROVIDER_ORDER, ["KILO_AI_GATEWAY_API_KEY", "AI_HORDE_API_KEY"]);
  assert.equal(keyless.KILO_AI_GATEWAY_ENABLED, "true");
  assert.equal(keyless.AI_HORDE_ANONYMOUS_ENABLED, "true");
  assert.equal("KILO_AI_GATEWAY_API_KEY" in keyless, false);
  assert.equal("AI_HORDE_API_KEY" in keyless, false);
  assert.deepEqual(configuredAIProviders(keyless, new Map(), Date.now(), () => 0).map(({ key, model, apiKey, maxCompletionTokens }) => [key, model, apiKey, maxCompletionTokens]), [
    ["KILO_AI_GATEWAY_API_KEY", "kilo-auto/free", "anonymous", 1_024],
    ["AI_HORDE_API_KEY", "koboldcpp/Meta-Llama-3.1-8B-Instruct", "", 512],
  ]);
  assert.ok(FREE_AI_RANDOM_MODEL_IDS.includes("gateway-free"));
  assert.ok(FREE_AI_RANDOM_MODEL_IDS.includes("volunteer-chat"));
});
test("free API advertises unauthenticated streaming and answers preflight without database configuration", async () => {
  const get = onRequestFreeGet({ request: new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api") });
  assert.equal(get.status, 200);
  assert.equal(get.headers.get("access-control-allow-origin"), "*");
  assert.equal((await get.json()).authenticationRequired, false);

  const options = await onRequestFreeOptions({ request: new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api", { method: "OPTIONS" }) });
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
      GROQ_API_KEY: "public-groq-key",
      BAZAARLINK_API_KEY: "public-bazaarlink-key",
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
  assert.deepEqual(captured.env.__FREE_AI_PROVIDER_ORDER, [
    "GROQ_API_KEY", "BAZAARLINK_API_KEY", "KILO_AI_GATEWAY_API_KEY", "AI_HORDE_API_KEY",
  ]);
  assert.equal(captured.env.GROQ_API_KEY, "public-groq-key");
  assert.equal(captured.env.BAZAARLINK_API_KEY, "public-bazaarlink-key");
  assert.equal("DATABASE_CONNECTION_KEY" in captured.env, false);
  assert.equal("AI_DATABASE_URL_1" in captured.env, false);
  assert.equal("OPENAI_API_KEY" in captured.env, false);
  assert.equal("cookie" in captured, false);
  assert.equal("authorization" in captured, false);
});

test("public Free AI tool requests stay on the Groq and BazaarLink pool", async () => {
  const requestText = "What is the weather in Delhi right now?";
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { model: "gpt-oss-20b", messages: [{ role: "user", content: requestText }], currentUserRequest: requestText } }),
    env: {
      GROQ_API_KEY: "groq-private-key",
      BAZAARLINK_API_KEY: "bazaarlink-private-key",
      OPENROUTER_API_KEY: "must-not-be-used",
      AI_HORDE_API_KEY: "must-not-be-used",
      KILO_AI_GATEWAY_API_KEY: "must-not-be-used",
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
  assert.ok(attempts.every(attempt => attempt.url === "https://api.groq.com/openai/v1/chat/completions"));
  assert.ok(attempts.every(attempt => attempt.body.model === "openai/gpt-oss-20b"));
  assert.deepEqual(attempts[0].body.tool_choice, { type: "function", function: { name: "search_web" } });
  assert.match(stream, /I found a current weather source for Delhi/);
  assert.doesNotMatch(stream, /groq-private-key|must-not-be-used|openai\/gpt-oss-20b/);
});
test("random Free AI selects from keyed providers and the default keyless fallback routes", async () => {
  const selected = [];
  for (const randomValue of [0, 0.999]) {
    const response = await onRequestFreePost({
      request: userMessageRequest({ body: { model: "random:free", messages: [{ role: "user", content: "Hello" }], currentUserRequest: "Hello" } }),
      env: { GROQ_API_KEY: "random-groq-key", GEMINI_API_KEY: "random-gemini-key", BAZAARLINK_API_KEY: "random-bazaarlink-key" },
      rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
      providerHealthStore: new Map(),
      providerModelRandom: () => randomValue,
      providerDiagnosticLogger: () => {},
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        selected.push({ url: String(url), model: body.model });
        return upstreamSse([
          { choices: [{ delta: { content: "The random free model answered." }, finish_reason: null }] },
          { choices: [{ delta: {}, finish_reason: "stop" }] },
        ]);
      },
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /The random free model answered/);
  }
  assert.deepEqual(selected, [
    { url: "https://bazaarlink.ai/api/v1/chat/completions", model: "auto:free" },
    { url: "https://oai.aihorde.net/v1/chat/completions", model: "koboldcpp/Meta-Llama-3.1-8B-Instruct" },
  ]);
});
test("random Free AI can select each opt-in route without exposing provider or model details", async () => {
  const selected = [];
  for (const randomValue of [0.4, 0.999]) {
    const response = await onRequestFreePost({
      request: userMessageRequest({ body: { model: "random:free", messages: [{ role: "user", content: "Hello" }] } }),
      env: {
        FREE_AI_PROVIDER_ORDER: "openrouter,kilo",
        OPENROUTER_API_KEY: "random-openrouter-secret",
      },
      rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
      providerHealthStore: new Map(),
      providerModelRandom: () => randomValue,
      providerDiagnosticLogger: () => {},
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        const headers = new Headers(init.headers);
        selected.push({ url: String(url), model: body.model, authorization: headers.get("authorization") });
        return upstreamSse([
          { choices: [{ delta: { content: "The selected opt-in route answered." }, finish_reason: null }] },
          { choices: [{ delta: {}, finish_reason: "stop" }] },
        ]);
      },
    });
    assert.equal(response.status, 200);
    const stream = await response.text();
    assert.equal(serverEvents(stream).some(event => event.type === "model"), false, "random picks do not reveal which alias was selected");
    assert.match(stream, /The selected opt-in route answered/);
    assert.doesNotMatch(stream, /random-openrouter-secret|openrouter\/free|kilo-auto|ai-gateway\.kilo/i);
  }
  assert.deepEqual(selected, [
    { url: "https://openrouter.ai/api/v1/chat/completions", model: EXPECTED_PUBLIC_OPENROUTER_MODELS[2], authorization: "Bearer random-openrouter-secret" },
    { url: "https://ai-gateway.kilo.ai/api/v1/chat/completions", model: "kilo-auto/free", authorization: "Bearer anonymous" },
  ]);
});

test("explicit public Free AI choices accept only the documented provider-neutral aliases", async () => {
  for (const model of ["koboldcpp/Meta-Llama-3.1-8B-Instruct", "gemini-3.8-flash", "kilo-auto/free", "openai/gpt-oss-20b", "command-a-plus", "self-hosted-chat"]) {
    let started = false;
    const response = await onRequestFreePost({
      request: userMessageRequest({ body: { model, messages: [{ role: "user", content: "Hello" }] } }),
      rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
      createAIStreamResponseImpl: async () => { started = true; return new Response(); },
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "FREE_AI_MODEL_SELECTION_INVALID");
    assert.equal(started, false);
  }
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
  assert.equal(captured.body.tools.some(tool => tool.function.name === "web_search"), false, "the Free API must expose the server search and never the browser-only Jina tool");
  assert.match(await response.text(), /The free model router answered/);
  assert.deepEqual(diagnostics.map(record => [record.event, record.provider]), [["selected", "bazaarlink"]]);
  assert.doesNotMatch(JSON.stringify(diagnostics), /bazaarlink-private-key|Hello|system prompt/);
});

test("public free-route diagnostics report safe Groq-to-BazaarLink failover", async () => {
  const diagnostics = [];
  const attempts = [];
  const response = await onRequestFreePost({
    request: userMessageRequest({ body: { models: ["gpt-oss-20b", "auto:free"], messages: [{ role: "user", content: "Hello" }], currentUserRequest: "Hello" } }),
    env: { FREE_AI_PROVIDER_ORDER: "groq,bazaarlink", GROQ_API_KEY: "groq-failover-secret", BAZAARLINK_API_KEY: "bazaarlink-failover-secret" },
    rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
    providerHealthStore: new Map(),
    providerModelRandom: () => 0,
    providerDiagnosticLogger: record => diagnostics.push(record),
    fetchImpl: async (url, init) => {
      attempts.push({ url: String(url), body: JSON.parse(init.body) });
      if (String(url).includes("api.groq.com")) return new Response("private provider response with secret details", { status: 503 });
      return upstreamSse([
        { choices: [{ delta: { content: "The selected fallback completed the request." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.deepEqual(attempts.map(attempt => attempt.url), [
    "https://api.groq.com/openai/v1/chat/completions",
    "https://bazaarlink.ai/api/v1/chat/completions",
  ]);
  assert.match(stream, /The selected fallback completed the request/);
  assert.doesNotMatch(stream, /provider_diagnostics|private provider response/);
  assert.deepEqual(diagnostics.map(record => [record.event, record.provider, record.status, record.reason]), [
    ["failure", "groq", 503, "upstream_error"],
    ["selected", "bazaarlink", 200, undefined],
  ]);
  assert.equal(diagnostics[0].requestId, diagnostics[1].requestId);
  assert.doesNotMatch(JSON.stringify(diagnostics), /groq-failover-secret|bazaarlink-failover-secret|private provider response|Hello/);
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
    request: new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api", { method: "POST", headers: { "content-type": "application/json" }, body: "{" }),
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

test("free API keeps current-request validation details out of its response", async () => {
  const warnings = [];
  let downstreamCalls = 0;
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.map(value => typeof value === "string" ? value : JSON.stringify(value)).join(" "));
  try {
    const response = await onRequestFreePost({
      request: userMessageRequest({ body: {
        messages: [{ role: "user", content: "Givevnews" }],
        currentUserRequest: "A different request",
      } }),
      env: { BAZAARLINK_API_KEY: "free-ai-intent-validation-test-key" },
      rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
      createAIStreamResponseImpl: async () => { downstreamCalls++; return new Response("unexpected provider call"); },
    });
    assert.equal(response.status, 400);
    const payload = await response.json();
    assert.equal(payload.code, "AI_REQUEST_INVALID");
    assert.equal(payload.error, "I stopped before sending this retry because it did not match the latest chat message. No new tool work was run; your saved chat is unchanged. Select Continue on the latest interrupted reply or resend the task.");
    assert.doesNotMatch(JSON.stringify(payload), /Current user request must match the latest user message/);
    assert.ok(warnings.some(line => line.includes("Current user request must match the latest user message.")));
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(downstreamCalls, 0);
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

test("Vercel public route returns generic status metadata and streams with Groq", async () => {
  const originalGroqKey = process.env.GROQ_API_KEY;
  const originalBazaarKey = process.env.BAZAARLINK_API_KEY;
  process.env.GROQ_API_KEY = "vercel-test-groq-key";
  delete process.env.BAZAARLINK_API_KEY;
  const direct = await vercelFreeAIGet(new Request("https://nishcloudphone.vercel.app/api/free-ai"));
  assert.equal(direct.status, 401, "the provider endpoint rejects direct Vercel-origin access");
  const get = await vercelFreeAIGet(new Request("https://nishcloudphone.vercel.app/api/free-ai", { headers: trustedFreeAIHeaders() }));
  assert.equal(get.status, 200);
  const status = await get.json();
  assert.equal(status.authenticationRequired, false);
  assert.equal(status.endpoint, "/nishaichat/free_ai/web/api");
  const head = await vercelFreeAIHead(new Request("https://nishcloudphone.vercel.app/api/free-ai", { method: "HEAD", headers: trustedFreeAIHeaders() }));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const options = await vercelFreeAIOptions(new Request("https://nishcloudphone.vercel.app/api/free-ai", { method: "OPTIONS", headers: trustedFreeAIHeaders() }));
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
      headers: trustedFreeAIHeaders({ "content-type": "application/json", cookie: "ncp_session=ignored", "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}` }),
      body: JSON.stringify({ model: "gpt-oss-20b", messages: [{ role: "user", content: "Explain rainbows briefly." }], currentUserRequest: "Explain rainbows briefly." }),
    }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    const stream = await response.text();
    assert.match(stream, /A rainbow forms when raindrops bend/);
    assert.match(stream, /"type":"done"/);
    assert.equal(providerRequests.length, 1);
    assert.equal(providerRequests[0].url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(providerRequests[0].init.headers.authorization, "Bearer vercel-test-groq-key");
    assert.equal(providerRequests[0].body.model, "openai/gpt-oss-20b");
    const offeredToolNames = providerRequests[0].body.tools.map(tool => tool.function.name);
    assert.equal(offeredToolNames.includes("search_database_files"), false);
    assert.equal(offeredToolNames.includes("run_virtual_cli"), false);
  } finally {
    globalThis.fetch = previousFetch;
    if (originalGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalGroqKey;
    if (originalBazaarKey === undefined) delete process.env.BAZAARLINK_API_KEY;
    else process.env.BAZAARLINK_API_KEY = originalBazaarKey;
  }
});
test("Vercel Free AI bounds concurrent streams and releases capacity when a client cancels", async () => {
  const previousFetch = globalThis.fetch;
  const originalGroqKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "capacity-test-groq-key";
  const makeRequest = index => new Request("https://nishcloudphone.vercel.app/api/free-ai", {
    method: "POST",
    headers: trustedFreeAIHeaders({
      "content-type": "application/json",
      "x-forwarded-for": `198.51.100.${index + 10}`,
    }),
    body: JSON.stringify({
      model: "gpt-oss-20b",
      messages: [{ role: "user", content: "Keep this response open." }],
      currentUserRequest: "Keep this response open.",
    }),
  });
  globalThis.fetch = async () => new Response(new ReadableStream({ start() {} }), {
    headers: { "content-type": "text/event-stream" },
  });
  const accepted = [];
  try {
    for (let index = 0; index < 4; index++) {
      const response = await vercelFreeAIPost(makeRequest(index));
      assert.equal(response.status, 200);
      accepted.push(response);
    }
    const limited = await vercelFreeAIPost(makeRequest(5));
    assert.equal(limited.status, 503);
    assert.equal(limited.headers.get("retry-after"), "3");
    assert.equal((await limited.json()).code, "FREE_AI_CAPACITY_LIMIT");

    await Promise.all(accepted.map(response => response.body.cancel("test cleanup")));
    const recovered = await vercelFreeAIPost(makeRequest(6));
    assert.equal(recovered.status, 200);
    await recovered.body.cancel("test cleanup");
  } finally {
    for (const response of accepted) {
      try { await response.body?.cancel("test cleanup"); } catch {}
    }
    globalThis.fetch = previousFetch;
    if (originalGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalGroqKey;
  }
});

test("canonical nested Free AI API and legacy API route share the same Pages relay implementation", () => {
  const route = readFileSync(new URL("../functions/nishaichat/free_ai/web/api.js", import.meta.url), "utf8");
  assert.equal(pagesFreeAIRelay, legacyPagesFreeAIRelay);
  assert.match(route, /export \{ onRequest, onRequestOptions \} from "\.\.\/\.\.\/\.\.\/free_ai\/web\/api\.js"/);
  assert.equal(FREE_AI_API_PATH, "/nishaichat/free_ai/web/api");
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
    const request = new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api", {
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
    const response = await relayWithConfiguredSecret({ request });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(response.headers.get("set-cookie"), null);
    assert.match(response.headers.get("x-request-id"), /^[0-9a-f-]{36}$/i);
    assert.equal(captured.url, "https://nishcloudphone.vercel.app/api/free-ai");
    assert.equal(captured.init.redirect, "follow");
    assert.equal(captured.init.headers.get("cookie"), null);
    assert.equal(captured.init.headers.get("authorization"), null);
    assert.equal(captured.init.headers.get("x-forwarded-for"), null, "the relay forwards only the signed client address");
    assert.equal(verifySignedClientIp(new Request("https://nishcloudphone.vercel.app/api/free-ai", { headers: captured.init.headers }), RELAY_ENV), "203.0.113.45");
    assert.equal(captured.init.headers.get("x-database-connection-key"), FREE_AI_PROXY_KEY);
    assert.equal(captured.init.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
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
    const response = await relayWithConfiguredSecret({
      request: new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api", {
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
    const response = await relayWithConfiguredSecret({
      request: new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api", {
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
    const response = await relayWithConfiguredSecret({
      request: new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api", {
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
  const originalGroqKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "relay-test-groq-key";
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
    const response = await relayWithConfiguredSecret({
      request: new Request("https://nishproductions.pages.dev/nishaichat/free_ai/web/api", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "ncp_session=must-not-forward",
          authorization: "Bearer must-not-forward",
          "cf-connecting-ip": `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
        },
        body: JSON.stringify({ model: "gpt-oss-20b", messages: [{ role: "user", content: "Hello" }] }),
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
    assert.deepEqual(JSON.parse(relayRequests[0].init.body), { model: "gpt-oss-20b", messages: [{ role: "user", content: "Hello" }] });

    assert.equal(providerRequests.length, 1);
    assert.equal(providerRequests[0].url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(providerRequests[0].body.model, "openai/gpt-oss-20b");
    assert.equal(providerRequests[0].body.stream, true);
  } finally {
    globalThis.fetch = previousFetch;
    if (originalGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalGroqKey;
  }
});
