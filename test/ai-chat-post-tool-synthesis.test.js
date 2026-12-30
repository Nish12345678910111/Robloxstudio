import test from "node:test";
import assert from "node:assert/strict";
import { createAIStreamResponse, onRequestFreePost, onRequestPost, searchPublicWeb } from "../functions/api/ai-chat.js";
import { onRequest as tempAIChatApi } from "../functions/tempaichat/api.js";

const FILE_REQUEST = "Search the web for latest Delhi news and write it in a txt file.";
const HEADLINES_REQUEST = "Today's top news headlines, please.";
const NEWS_FEED = `<rss><channel><item><title>Latest Delhi report - Example</title><link>https://news.example/story</link><pubDate>${new Date().toUTCString()}</pubDate><source url="https://example.com">Example</source><description><![CDATA[&lt;a href=\"https://example.com/story\"&gt;Read today's report&lt;/a&gt; and a cut-off fragment <font co]]></description></item></channel></rss>`;
const AI_ENV = Object.freeze({
  BAZAARLINK_API_KEY: "local-test-provider-key",
  GROQ_API_KEY: "local-test-provider-key",
  GEMINI_API_KEY: "local-test-provider-key",
});
const PRIVATE_API_ENV = Object.freeze({
  ...AI_ENV,
  DATABASE_CONNECTION_KEY: "local-test-connection-key-".padEnd(64, "l"),
});
const MOCK_PROVIDERS = Object.freeze([
  { key: "GROQ_API_KEY", apiKey: "mock-groq-key", url: "https://mock-groq.example/chat", model: "mock-groq-model", functionCalling: "supported", priority: 0 },
  { key: "GEMINI_API_KEY", apiKey: "mock-gemini-key", url: "https://mock-gemini.example/chat", model: "mock-gemini-model", functionCalling: "supported", priority: 1 },
  { key: "BAZAARLINK_API_KEY", apiKey: "mock-bazaarlink-key", url: "https://mock-bazaarlink.example/chat", model: "mock-bazaarlink-model", functionCalling: "supported", priority: 2 },
]);

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

function upstreamSse(text) {
  const events = [
    { choices: [{ delta: { content: text }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
  ];
  return new Response([...events.map(event => `data: ${JSON.stringify(event)}\n\n`), "data: [DONE]\n\n"].join(""), {
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

function parseEvents(stream) {
  return stream.split(/\r?\n\r?\n/).flatMap(block => {
    const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    try { return [JSON.parse(data)]; } catch { return []; }
  });
}

function makeSearchImpl() {
  return (query, options = {}) => searchPublicWeb(query, {
    env: options.env || {},
    signal: options.signal,
    fetchImpl: async () => new Response(NEWS_FEED, { headers: { "content-type": "application/rss+xml" } }),
  });
}

function makeProviderFetch({ attempts, userRequest }) {
  const wantsTextFile = /\b(?:write|save|create)\b[\s\S]*\b(?:txt|text file)\b/i.test(userRequest);
  return async (url, init) => {
    const body = JSON.parse(init.body);
    const serializedMessages = JSON.stringify(body.messages);
    const containsRawMarkup = /<a\s+href|<font\s+co/i.test(serializedMessages);
    attempts.push({ url: String(url), body, containsRawMarkup });
    assert.equal(body.tools.some(tool => tool.function.name === "web_search"), false, "all chat surfaces use server-side search_web instead of the failing browser search endpoint");

    // This models the original post-search provider failure: reject tool-result
    // contexts that still carry markup, including truncated tags, with HTTP 413.
    if (containsRawMarkup && body.messages.some(message => message.role === "tool")) {
      return new Response("Simulated upstream rejection of raw search-result markup.", { status: 413 });
    }

    if (body.tool_choice?.type === "function" && body.tool_choice.function?.name === "search_web") {
      return jsonResponse({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", tool_calls: [{
        id: "search-latest-news", type: "function", function: { name: "search_web", arguments: JSON.stringify({ query: userRequest }) },
      }] } }] });
    }

    const toolResults = body.messages.filter(message => message.role === "tool").map(message => {
      try { return JSON.parse(message.content); } catch { return {}; }
    });
    const hasSearchResult = toolResults.some(result => Array.isArray(result.results));
    const hasSavedTextFile = toolResults.some(result => result.filename === "latest-delhi-news.txt");
    if ((body.tool_choice === "auto" || body.tool_choice?.type === "function" && body.tool_choice.function?.name === "create_text_file")
      && hasSearchResult && wantsTextFile && !hasSavedTextFile) {
      return jsonResponse({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", tool_calls: [{
        id: "write-latest-delhi-news", type: "function", function: { name: "create_text_file", arguments: JSON.stringify({
          filename: "latest-delhi-news.txt",
          mediaType: "text/plain",
          content: "Latest Delhi news: the dated source reports a current update. Source: https://news.example/story",
          final: true,
        }) },
      }] } }] });
    }
    const finalAnswer = wantsTextFile
      ? "I searched the latest Delhi news and saved the result to latest-delhi-news.txt."
      : "Here are today's top news headlines, based on the current search result: Latest Delhi report - Example.";
    return upstreamSse(finalAnswer);
  };
}

function makeChatRequest(url, body) {
  const target = new URL(url);
  return new Request(target, {
    method: "POST",
    headers: { "content-type": "application/json", origin: target.origin },
    body: JSON.stringify(body),
  });
}

async function runSurface(surface, userRequest) {
  const attempts = [];
  const searchImpl = makeSearchImpl();
  const providerFetch = makeProviderFetch({ attempts, userRequest });
  const createStream = options => createAIStreamResponse({
    ...options,
    configuredProvidersImpl: () => MOCK_PROVIDERS,
    providerHealthStore: new Map(),
    providerFirstByteTimeoutMs: 1_000,
    providerIdleTimeoutMs: 1_000,
    fetchImpl: providerFetch,
    searchImpl,
  });
  const chatBody = { messages: [{ role: "user", content: userRequest }], currentUserRequest: userRequest };

  let response;
  if (surface === "website") {
    response = await onRequestPost({
      request: makeChatRequest("https://nishproductions.pages.dev/api/ai-chat", chatBody),
      env: AI_ENV,
      getUserImpl: async () => ({ id: "local-user", username: "local-user", role: "user" }),
      ensureSchemaImpl: async () => {},
      listAIMemoryNotesImpl: async () => [],
      consumeAIRateLimitImpl: async () => ({ limited: false, retryAfterSeconds: 0 }),
      createAIStreamResponseImpl: createStream,
    });
  } else if (surface === "telegram-private-api") {
    response = await tempAIChatApi({
      request: new Request("https://nishproductions.pages.dev/tempaichat/api", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer local-private-api-token" },
        body: JSON.stringify(chatBody),
      }),
      env: {
        TEMPAICHAT_API_TOKEN: "local-private-api-token",
        DATABASE_CONNECTION_KEY: PRIVATE_API_ENV.DATABASE_CONNECTION_KEY,
        VERCEL_AI_URL: "https://nishcloudphone.vercel.app/api/ai-chat",
      },
      authAttemptImpl: async () => ({ ok: true, locked: false }),
      fetchImpl: async (url, init) => onRequestPost({
        request: new Request(url, init),
        env: PRIVATE_API_ENV,
        trustedTempAIChat: true,
        getUserImpl: async () => null,
        consumeAIRateLimitImpl: async () => ({ limited: false, retryAfterSeconds: 0 }),
        createAIStreamResponseImpl: createStream,
      }),
    });
  } else if (surface === "free-ai") {
    response = await onRequestFreePost({
      request: makeChatRequest("https://nishproductions.pages.dev/nishaichat/free_ai/web/api", {
        models: ["gpt-oss-20b", "flash-lite", "auto:free"],
        ...chatBody,
      }),
      env: { ...AI_ENV, FREE_AI_PROVIDER_ORDER: "groq,gemini,bazaarlink" },
      rateLimitImpl: () => ({ limited: false, retryAfterSeconds: 0 }),
      providerHealthStore: new Map(),
      providerModelRandom: () => 0,
      providerDiagnosticLogger: () => {},
      searchImpl,
      fetchImpl: providerFetch,
    });
  } else {
    throw new Error(`Unknown local chat surface: ${surface}`);
  }

  const stream = await response.text();
  return { response, stream, events: parseEvents(stream), attempts };
}

const SURFACES = ["website", "telegram-private-api", "free-ai"];

test("search-result snippets remove decoded tags and incomplete trailing markup", async () => {
  const results = await makeSearchImpl()(FILE_REQUEST);
  assert.equal(results.length, 1);
  assert.equal(results[0].snippet, "Read today's report and a cut-off fragment");
  assert.doesNotMatch(results[0].snippet, /<a\s+href|<font\s+co/i);
});

for (const surface of SURFACES) {
  test(`${surface} completes search, text-file creation, and final synthesis without raw markup`, async () => {
    const result = await runSurface(surface, FILE_REQUEST);
    assert.equal(result.response.status, 200);
    assert.equal(result.attempts.length, 3, "forced search, automatic file creation, and automatic final synthesis each succeed once");
    assert.deepEqual(result.attempts.map(attempt => attempt.body.tool_choice), [
      { type: "function", function: { name: "search_web" } },
      { type: "function", function: { name: "create_text_file" } },
      "auto",
    ]);
    assert.ok(result.attempts.every(attempt => !attempt.containsRawMarkup), "provider messages must contain no raw or truncated tags");
    const searchResultMessage = result.attempts[1].body.messages.find(message => message.role === "tool");
    assert.ok(searchResultMessage);
    assert.equal(JSON.parse(searchResultMessage.content).results[0].snippet, "Read today's report and a cut-off fragment");
    assert.equal(JSON.parse(searchResultMessage.content).results[0].sourceUrl, "https://example.com/");
    assert.ok(result.events.some(event => event.type === "tool" && event.name === "search_web" && event.state === "complete"));
    const activityResult = result.events.find(event => event.type === "tool_result" && event.name === "search_web");
    assert.equal(activityResult.results[0].snippet, "Read today's report and a cut-off fragment");
    assert.equal(activityResult.results[0].sourceUrl, "https://example.com/");
    assert.ok(result.events.some(event => event.type === "tool" && event.name === "create_text_file" && event.state === "complete"));
    assert.ok(result.events.some(event => event.type === "artifact" && event.artifact?.filename === "latest-delhi-news.txt"));
    assert.ok(result.events.some(event => event.type === "content" && /saved the result to latest-delhi-news\.txt/.test(event.delta)));
    assert.equal(result.events.some(event => event.type === "error"), false);
    assert.equal(result.events.at(-1).type, "done");
  });

  test(`${surface} synthesizes today's top news headlines after forced search`, async () => {
    const result = await runSurface(surface, HEADLINES_REQUEST);
    assert.equal(result.response.status, 200);
    assert.equal(result.attempts.length, 2, "forced search is followed by one successful automatic synthesis");
    assert.deepEqual(result.attempts.map(attempt => attempt.body.tool_choice), [
      { type: "function", function: { name: "search_web" } },
      "auto",
    ]);
    assert.ok(result.attempts.every(attempt => !attempt.containsRawMarkup));
    assert.ok(result.events.some(event => event.type === "tool_result" && event.name === "search_web"));
    assert.ok(result.events.some(event => event.type === "content" && /today's top news headlines/i.test(event.delta)));
    assert.equal(result.events.some(event => event.type === "error"), false);
    assert.equal(result.events.at(-1).type, "done");
  });
}
