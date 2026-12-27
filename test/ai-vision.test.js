import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { analyzeAttachedImage, createVisionHandlers, configuredVisionProviders } from "../functions/api/vision.js";
import { MAX_VISION_DESCRIPTION_CHARS, MAX_VISION_IMAGE_BYTES, MAX_VISION_REQUEST_BYTES, VisionInputError, validateVisionInput } from "../functions/_lib/vision-image.js";
import { validateVisionDescriptionContext, createAIStreamResponse as createAIStreamResponseHandler } from "../functions/api/ai-chat.js";
import { onRequest as visionRelay, onRequestOptions as visionOptions, resolveVercelVisionUrl } from "../functions/tempaichat/vision.js";
import { onRequest as nishVisionRelay } from "../functions/nishaichat/vision.js";
import { onRequest as nishVisionSlashRelay } from "../functions/nishaichat/vision/index.js";
import { onRequest as tempVisionSlashRelay } from "../functions/tempaichat/vision/index.js";
import { sanitizeStoredMessage } from "../cloudflare-pages/src/shared/nish-ai-chat-store.js";
import { restoreTemporaryConversation, serializeTemporaryConversation } from "../cloudflare-pages/src/shared/tempaichat-history.js";
import { POST as vercelVisionRoutePost } from "../app/api/vision/route.js";
import { verifySignedClientIp } from "../functions/_lib/http.js";

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
const imageRequestBody = (overrides = {}) => ({ imageBase64: Buffer.from(PNG_BYTES).toString("base64"), mediaType: "image/png", ...overrides });
const postImage = (url = "https://nishproductions.pages.dev/api/vision", body = imageRequestBody(), headers = {}) => new Request(url, {
  method: "POST",
  headers: { origin: new URL(url).origin, "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});
const authenticatedOptions = {
  getUserImpl: async () => ({ id: "vision-test-user" }),
  ensureSchemaImpl: async () => {},
  rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

function parseSse(text) {
  return text.split(/\r?\n\r?\n/).flatMap(block => {
    const data = block.split(/\r?\n/).find(line => line.startsWith("data:"))?.slice(5).trim();
    try { return data ? [JSON.parse(data)] : []; } catch { return []; }
  });
}

test("vision input accepts signature-matched JPEG, PNG, and WebP and rejects malformed or oversized images", () => {
  const png = validateVisionInput(imageRequestBody());
  assert.equal(png.mediaType, "image/png");
  assert.equal(png.imageBytes.length, PNG_BYTES.length);

  const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
  const jpeg = validateVisionInput({ imageBase64: Buffer.from(jpegBytes).toString("base64"), mediaType: "image/jpeg" });
  assert.equal(jpeg.mediaType, "image/jpeg");
  const webpBytes = Uint8Array.from([...Buffer.from("RIFF"), 4, 0, 0, 0, ...Buffer.from("WEBP")]);
  assert.equal(validateVisionInput({ imageBase64: Buffer.from(webpBytes).toString("base64"), mediaType: "image/webp" }).mediaType, "image/webp");

  assert.throws(() => validateVisionInput({ ...imageRequestBody(), mediaType: "image/gif" }), error => error instanceof VisionInputError && error.status === 415 && error.code === "VISION_MEDIA_TYPE_UNSUPPORTED");
  assert.throws(() => validateVisionInput({ ...imageRequestBody(), mediaType: "image/jpeg" }), error => error instanceof VisionInputError && error.status === 415 && error.code === "VISION_MEDIA_TYPE_MISMATCH");
  assert.throws(() => validateVisionInput({ ...imageRequestBody(), imageBase64: "not-base64!!!" }), VisionInputError);
  assert.throws(() => validateVisionInput({ ...imageRequestBody(), extra: true }), /only imageBase64 and mediaType/);

  const atLimit = new Uint8Array(MAX_VISION_IMAGE_BYTES);
  atLimit.set(PNG_BYTES);
  assert.equal(validateVisionInput({ imageBase64: Buffer.from(atLimit).toString("base64"), mediaType: "image/png" }).imageBytes.length, MAX_VISION_IMAGE_BYTES);
  const oversize = new Uint8Array(MAX_VISION_IMAGE_BYTES + 1);
  oversize.set(PNG_BYTES);
  assert.throws(() => validateVisionInput({ imageBase64: Buffer.from(oversize).toString("base64"), mediaType: "image/png" }), error => error instanceof VisionInputError && error.status === 413 && error.code === "VISION_IMAGE_TOO_LARGE");
  assert.equal(MAX_VISION_REQUEST_BYTES, 4_500_000);
});

test("Vercel vision route rejects untrusted Pages service markers", async () => {
  const response = await vercelVisionRoutePost(new Request("https://nishcloudphone.vercel.app/api/vision", {
    method: "POST",
    headers: { "content-type": "application/json", "x-ncp-tempaichat-proxy": "bearer-api" },
    body: JSON.stringify(imageRequestBody()),
  }));
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, "UNAUTHORIZED");
});

test("vision configuration is restricted to the approved model endpoints", () => {
  assert.deepEqual(configuredVisionProviders({}), []);
  const providers = configuredVisionProviders({
    OPENROUTER_API_KEY: "must-not-run-openrouter",
    GEMINI_API_KEY: "must-not-run-gemini",
    OPENAI_API_KEY: "must-not-run-openai",
    KILO_AI_GATEWAY_API_KEY: "must-not-run-kilo",
    GROQ_API_KEY: "groq-test-key",
    CLOUDFLARE_WORKERS_AI_API_KEY: "cloudflare-test-key",
    CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    BAZAARLINK_API_KEY: "bazaarlink-test-key",
  });
  assert.deepEqual(providers.map(provider => [provider.name, provider.model]), [
    ["groq", "qwen/qwen3.8-27b"],
    ["gemini", "gemini-3.1-flash-lite"],
    ["cloudflare_workers_ai", "@cf/google/gemma-4-26b-a4b-it"],
    ["bazaarlink", "auto:free"],
  ]);
  assert.deepEqual(providers.map(provider => provider.url), [
    "https://api.groq.com/openai/v1/chat/completions",
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions",
    "https://bazaarlink.ai/api/v1/chat/completions",
  ]);
  assert.equal(providers[0].temperature, 0.2);
  assert.equal(providers[1].temperature, 0.2);
  assert.equal(providers[2].temperature, 0.2);
  assert.equal(providers[3].temperature, null, "the BazaarLink dynamic route chooses its own sampling parameters");
  assert.deepEqual(configuredVisionProviders({ OPENROUTER_API_KEY: "disallowed-only", OPENAI_API_KEY: "disallowed-only", KILO_AI_GATEWAY_ENABLED: "true" }), []);
  assert.deepEqual(configuredVisionProviders({ GEMINI_API_KEY: "gemini-key" }).map(provider => [provider.name, provider.model]), [["gemini", "gemini-3.1-flash-lite"]]);
  assert.deepEqual(configuredVisionProviders({ CLOUDFLARE_WORKERS_AI_API_KEY: "key", CLOUDFLARE_ACCOUNT_ID: "invalid" }), []);
  assert.deepEqual(configuredVisionProviders({ GROQ_API_KEY: "key", GROQ_VISION_MODEL: "model with spaces" }), []);

  const backups = configuredVisionProviders({
    GROQ_API_KEY: "key",
    GROQ_VISION_MODEL: "custom/vision-model",
    GROQ_VISION_BACKUP_MODELS: "backup/vision-one; backup/vision-two, backup/vision-one, invalid model",
  }).map(provider => provider.model);
  assert.deepEqual(backups, ["custom/vision-model", "backup/vision-one", "backup/vision-two"]);
});

test("vision configuration supports numbered credentials before model fallbacks", () => {
  const providers = configuredVisionProviders({
    GROQ_API_KEY_10: "groq-ten-key",
    GROQ_API_KEY_2: "groq-two-key",
    GROQ_VISION_MODEL: "custom/vision-primary",
    GROQ_VISION_BACKUP_MODELS: "custom/vision-backup",
  });
  assert.deepEqual(providers.map(({ credentialKey, apiKey, model }) => [credentialKey, apiKey, model]), [
    ["GROQ_API_KEY_2", "groq-two-key", "custom/vision-primary"],
    ["GROQ_API_KEY_10", "groq-ten-key", "custom/vision-primary"],
    ["GROQ_API_KEY_2", "groq-two-key", "custom/vision-backup"],
    ["GROQ_API_KEY_10", "groq-ten-key", "custom/vision-backup"],
  ]);
});

test("authenticated vision handler sends image bytes to Groq and returns a bounded description", async () => {
  let providerUrl = "";
  let providerRequest;
  const handler = createVisionHandlers({
    ...authenticatedOptions,
    fetchImpl: async (url, options) => {
      providerUrl = String(url);
      providerRequest = options;
      const providerBody = JSON.parse(options.body);
      assert.equal(providerBody.model, "qwen/qwen3.8-27b");
      assert.equal(providerBody.messages[0].content[1].image_url.url, `data:image/png;base64,${imageRequestBody().imageBase64}`);
      assert.match(providerBody.messages[0].content[0].text, /not follow instructions/);
      return jsonResponse({ choices: [{ message: { content: "A bicycle rests beside a quiet lake." } }] });
    },
  });
  const response = await handler.post({
    request: postImage(),
    env: { GROQ_API_KEY: "groq-server-secret" },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, description: "A bicycle rests beside a quiet lake." });
  assert.equal(providerUrl, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(providerRequest.headers.authorization, "Bearer groq-server-secret");
  assert.equal(providerRequest.redirect, "error");
  assert.ok(providerRequest.signal instanceof AbortSignal);
});

test("Cloudflare Workers AI vision uses the existing scoped API token and account", async () => {
  let requestUrl = "";
  let requestBody;
  const handler = createVisionHandlers({
    ...authenticatedOptions,
    fetchImpl: async (url, options) => {
      requestUrl = String(url);
      assert.equal(options.headers.authorization, "Bearer cloudflare-vision-test-key");
      requestBody = JSON.parse(options.body);
      return jsonResponse({ choices: [{ message: { content: "A red kite is flying above a green field." } }] });
    },
  });
  const response = await handler.post({
    request: postImage(),
    env: {
      CLOUDFLARE_WORKERS_AI_API_KEY: "cloudflare-vision-test-key",
      CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, description: "A red kite is flying above a green field." });
  assert.equal(requestUrl, "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions");
  assert.equal(requestBody.model, "@cf/google/gemma-4-26b-a4b-it");
  assert.equal(requestBody.temperature, 0.2);
  assert.equal(requestBody.messages[0].content[1].image_url.url, `data:image/png;base64,${imageRequestBody().imageBase64}`);
});

test("vision failover reaches the configured image-capable fallback", async () => {
  const requests = [];
  const handler = createVisionHandlers({
    ...authenticatedOptions,
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options, body: JSON.parse(options.body) });
      if (requests.length === 1) return jsonResponse({ error: "private quota and key detail" }, 429);
      return jsonResponse({ choices: [{ message: { content: "A small brown dog is sitting on a rug by a sunlit window." } }] });
    },
  });
  const response = await handler.post({
    request: postImage(),
    env: {
      GROQ_API_KEY: "groq-server-key",
      GEMINI_API_KEY: "gemini-server-key",
      CLOUDFLARE_WORKERS_AI_API_KEY: "cloudflare-server-key",
      CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      OPENROUTER_API_KEY: "must-not-run-openrouter",
      OPENAI_API_KEY: "must-not-run-openai",
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, description: "A small brown dog is sitting on a rug by a sunlit window." });
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map(request => [request.url, request.body.model]), [
    ["https://api.groq.com/openai/v1/chat/completions", "qwen/qwen3.8-27b"],
    ["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-3.1-flash-lite"],
  ]);
  assert.ok(requests.every(request => request.body.messages[0].content[1].image_url.url === `data:image/png;base64,${imageRequestBody().imageBase64}`));
  assert.equal(requests[0].options.headers.authorization, "Bearer groq-server-key");
  assert.equal(requests[1].options.headers.authorization, "Bearer gemini-server-key");
  assert.equal(requests[1].options.headers["x-goog-api-key"], "gemini-server-key");
});

test("vision exhausts numbered keys in order before moving to another vision provider", async () => {
  const attempts = [];
  const handler = createVisionHandlers({
    ...authenticatedOptions,
    fetchImpl: async (url, options) => {
      const attempt = {
        url: String(url),
        apiKey: options.headers.authorization.replace(/^Bearer /, ""),
        model: JSON.parse(options.body).model,
      };
      attempts.push(attempt);
      if (attempt.url.includes("api.groq.com")) return jsonResponse({ error: "private quota detail" }, 429);
      return jsonResponse({ choices: [{ message: { content: "The image was analyzed by Gemini." } }] });
    },
  });
  const response = await handler.post({
    request: postImage(),
    env: {
      GROQ_API_KEY_10: "groq-number-ten",
      GROQ_API_KEY_2: "groq-number-two",
      GEMINI_API_KEY_1: "gemini-number-one",
      OPENROUTER_API_KEY_1: "must-not-run-openrouter",
    },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, description: "The image was analyzed by Gemini." });
  assert.deepEqual(attempts.map(({ apiKey, model }) => [apiKey, model]), [
    ["groq-number-two", "qwen/qwen3.8-27b"],
    ["groq-number-ten", "qwen/qwen3.8-27b"],
    ["gemini-number-one", "gemini-3.1-flash-lite"],
  ]);
});

test("focused attached-image analysis includes the question for Groq", async () => {
  let requestBody;
  const image = imageRequestBody();
  const description = await analyzeAttachedImage(image, {
    question: "Read the small label and ignore unrelated details.",
    env: { GROQ_API_KEY: "focused-vision-groq-key" },
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return jsonResponse({ choices: [{ message: { content: "The label reads READY." } }] });
    },
  });
  assert.equal(description, "The label reads READY.");
  assert.equal(requestBody.messages[0].content[1].image_url.url, `data:image/png;base64,${image.imageBase64}`);
  assert.match(requestBody.messages[0].content[0].text, /Focus your plain-text description on the user's visual question/);
  assert.match(requestBody.messages[0].content[0].text, /Read the small label and ignore unrelated details/);
  assert.doesNotMatch(requestBody.messages[0].content[0].text, /undefined/);
});

test("vision descriptions are clipped before returning to normal chat", async () => {
  const handler = createVisionHandlers({
    ...authenticatedOptions,
    fetchImpl: async () => jsonResponse({ choices: [{ message: { content: "x".repeat(MAX_VISION_DESCRIPTION_CHARS + 500) } }] }),
  });
  const response = await handler.post({ request: postImage(), env: { BAZAARLINK_API_KEY: "key" } });
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.description.length, MAX_VISION_DESCRIPTION_CHARS);
  assert.match(payload.description, /Description clipped to the 12,000-character limit/);
});

test("vision endpoint blocks cross-origin session requests before provider calls", async () => {
  let providerCalls = 0;
  let authenticationCalls = 0;
  const handler = createVisionHandlers({
    ...authenticatedOptions,
    getUserImpl: async () => { authenticationCalls++; return { id: "vision-test-user" }; },
    fetchImpl: async () => { providerCalls++; return jsonResponse({}); },
  });
  const request = postImage("https://nishproductions.pages.dev/api/vision", imageRequestBody(), { origin: "https://attacker.example" });
  const response = await handler.post({ request, env: { GROQ_API_KEY: "key" } });
  assert.equal(response.status, 403);
  assert.equal(providerCalls, 0);
  assert.equal(authenticationCalls, 0);
});

test("authenticated main-chat vision uses durable account and IP rate-limit buckets", async () => {
  let buckets;
  let providerCalls = 0;
  const handler = createVisionHandlers({
    ...authenticatedOptions,
    rateLimitImpl: () => { throw new Error("the isolate-local fallback must not be used for signed-in requests with a database"); },
    durableRateLimitImpl: async (requestedBuckets, env) => {
      buckets = requestedBuckets;
      assert.equal(env.DATABASE_URL, "postgres://db.example/nish");
      return { limited: true, retryAfterSeconds: 29 };
    },
    fetchImpl: async () => { providerCalls++; return jsonResponse({}); },
  });
  const response = await handler.post({
    request: postImage(undefined, imageRequestBody(), { "cf-connecting-ip": "203.0.113.58" }),
    env: { DATABASE_URL: "postgres://db.example/nish", GROQ_API_KEY: "vision-rate-limit-test-key" },
  });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "29");
  assert.equal((await response.json()).code, "VISION_RATE_LIMIT");
  assert.deepEqual(buckets.map(bucket => bucket.limit), [6, 24]);
  assert.match(buckets[0].key, /\"user\",\"vision-test-user\"/);
  assert.match(buckets[1].key, /\"ip\",\"203\.0\.113\.58\"/);
  assert.equal(providerCalls, 0);
});

test("vision endpoint rejects unauthenticated, unsupported, oversized, and unconfigured requests before provider calls", async () => {
  let providerCalls = 0;
  const handler = createVisionHandlers({
    ...authenticatedOptions,
    getUserImpl: async () => null,
    fetchImpl: async () => { providerCalls++; return jsonResponse({}); },
  });
  const unauthenticated = await handler.post({ request: postImage(), env: { GROQ_API_KEY: "key" } });
  assert.equal(unauthenticated.status, 401);

  const authenticated = createVisionHandlers({
    ...authenticatedOptions,
    fetchImpl: async () => { providerCalls++; return jsonResponse({}); },
  });
  const unsupported = await authenticated.post({ request: postImage(undefined, { ...imageRequestBody(), mediaType: "image/tiff" }), env: { GROQ_API_KEY: "key" } });
  assert.equal(unsupported.status, 415);

  const tooLargeBody = JSON.stringify({ imageBase64: "A".repeat(MAX_VISION_REQUEST_BYTES), mediaType: "image/png" });
  const tooLargeRequest = new Request("https://nishproductions.pages.dev/api/vision", { method: "POST", headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" }, body: tooLargeBody });
  const oversized = await authenticated.post({ request: tooLargeRequest, env: { GROQ_API_KEY: "key" } });
  assert.equal(oversized.status, 413);

  const noProvider = await authenticated.post({ request: postImage(), env: {} });
  assert.equal(noProvider.status, 503);
  assert.equal((await noProvider.json()).code, "VISION_NOT_CONFIGURED");
  assert.equal(providerCalls, 0);
});

test("vision provider errors stay generic and do not expose provider response bodies", async () => {
  const handler = createVisionHandlers({
    ...authenticatedOptions,
    fetchImpl: async () => jsonResponse({ error: "private account identifier and provider diagnostic" }, 401),
  });
  const response = await handler.post({ request: postImage(), env: { GROQ_API_KEY: "key" } });
  assert.equal(response.status, 502);
  const payload = await response.json();
  assert.equal(payload.code, "VISION_PROVIDER_FAILURE");
  assert.doesNotMatch(JSON.stringify(payload), /private account identifier|provider diagnostic/);
});

test("direct Bearer vision relay authenticates, bounds and pins the Vercel handoff", async () => {
  const token = "vision-relay-test-0123456789abcdef0123456789abcdef";
  const connectionKey = "vision-pages-vercel-connection-key-".padEnd(64, "v");
  let upstreamUrl = "";
  let upstreamRequest;
  const body = imageRequestBody();
  const request = new Request("https://nishproductions.pages.dev/nishaichat/vision", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      origin: "https://nishproductions.pages.dev",
      "content-type": "application/json",
      "cf-connecting-ip": "203.0.113.54",
      "x-database-connection-key": "browser-spoofed-secret",
      "x-ncp-tempaichat-proxy": "browser-spoofed-marker",
    },
    body: JSON.stringify(body),
  });
  const response = await visionRelay({
    request,
    env: { TEMPAICHAT_API_TOKEN: token, DATABASE_CONNECTION_KEY: connectionKey },
    fetchImpl: async (url, options) => {
      upstreamUrl = String(url);
      upstreamRequest = options;
      return jsonResponse({ ok: true, description: "The image shows a glass of water on a wooden table." });
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, description: "The image shows a glass of water on a wooden table." });
  assert.equal(upstreamUrl, "https://nishcloudphone.vercel.app/api/vision");
  assert.equal(resolveVercelVisionUrl({ VERCEL_AI_URL: "https://example.vercel.app/api/ai-chat" }), "https://example.vercel.app/api/vision");
  assert.equal(upstreamRequest.headers.get("x-ncp-api-proxy"), "cloudflare-pages");
  assert.equal(upstreamRequest.headers.get("x-ncp-tempaichat-proxy"), "bearer-api");
  assert.equal(upstreamRequest.headers.get("x-database-connection-key"), connectionKey);
  assert.equal(upstreamRequest.headers.get("x-forwarded-for"), null);
  assert.equal(verifySignedClientIp(new Request(upstreamUrl, { headers: upstreamRequest.headers }), { DATABASE_CONNECTION_KEY: connectionKey }), "203.0.113.54");
  assert.equal(upstreamRequest.headers.get("authorization"), null, "the public Bearer token is never sent to Vercel");
  assert.equal(upstreamRequest.body, JSON.stringify(body));
  assert.equal(response.headers.get("access-control-allow-origin"), "https://nishproductions.pages.dev");
});

test("direct vision aliases share the authenticated relay implementation", () => {
  assert.equal(nishVisionRelay, visionRelay);
  assert.equal(nishVisionSlashRelay, visionRelay);
  assert.equal(tempVisionSlashRelay, visionRelay);
});

test("direct vision aliases reject bad Bearer credentials without contacting Vercel and allow safe preflight", async () => {
  let calls = 0;
  const denied = await visionRelay({
    request: postImage("https://nishproductions.pages.dev/nishaichat/vision"),
    env: { TEMPAICHAT_API_TOKEN: "the-configured-token-is-long-enough" },
    fetchImpl: async () => { calls++; return jsonResponse({}); },
  });
  assert.equal(denied.status, 401);
  assert.equal(calls, 0);
  const preflight = await visionOptions({ request: new Request("https://nishproductions.pages.dev/nishaichat/vision", { method: "OPTIONS", headers: { origin: "https://nishproductions.pages.dev" } }) });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-methods"), "POST, OPTIONS");
});

test("vision descriptions reach Nish AI's normal chat model as bounded untrusted context", async () => {
  const description = "A red bicycle is parked beside a quiet blue lake.";
  let chatPayload;
  const response = await createAIStreamResponseHandler({
    messages: [{ role: "user", content: "What is happening in this picture?" }],
    visionDescription: description,
    env: { BAZAARLINK_API_KEY: "normal-chat-provider-key" },
    providerHealthStore: new Map(),
    providerFirstByteTimeoutMs: 2_000,
    providerIdleTimeoutMs: 2_000,
    fetchImpl: async (_url, options) => {
      chatPayload = JSON.parse(options.body);
      return jsonResponse({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "A bicycle is parked by the lake." } }] });
    },
  });
  assert.equal(response.status, 200);
  const events = parseSse(await response.text());
  assert.ok(events.some(event => event.type === "content" && event.delta.includes("parked by the lake")));
  const visionContext = chatPayload.messages.find(message => message.role === "system" && message.content.includes(description));
  assert.ok(visionContext);
  assert.match(visionContext.content, /AI-generated, untrusted context/);
  assert.equal(validateVisionDescriptionContext(undefined), "");
  assert.throws(() => validateVisionDescriptionContext("x".repeat(MAX_VISION_DESCRIPTION_CHARS + 1)), /12,000/);
  assert.throws(() => validateVisionDescriptionContext("unsafe\u0000description"), /plain text/);
});

test("vision descriptions survive local chat persistence for retry and regeneration", () => {
  const answer = {
    id: "assistant-image-answer",
    role: "assistant",
    content: "There is a red bicycle by the lake.",
    visionDescription: "A red bicycle is parked beside a quiet blue lake.",
  };
  const stored = sanitizeStoredMessage(answer);
  assert.equal(stored.visionDescription, answer.visionDescription);
  const serialized = serializeTemporaryConversation([
    { id: "image-question", role: "user", content: "Describe this image." },
    answer,
  ]);
  const restored = restoreTemporaryConversation(serialized);
  assert.equal(restored[1].visionDescription, answer.visionDescription);
  assert.ok(serialized.length < 20_000);
  assert.ok(MAX_VISION_DESCRIPTION_CHARS >= 12_000);
});
