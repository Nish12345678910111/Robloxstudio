import test from "node:test";
import assert from "node:assert/strict";
import { createAIStreamResponse } from "../functions/api/ai-chat.js";
import { buildContinuationHistory, findExplicitContinuationTask } from "../cloudflare-pages/src/shared/tempaichat-history.js";
import { observeAIServiceResponse } from "../app/api/service-issue-monitor.js";
import { clearLocalServerIssuesForTests, readServerIssues } from "../functions/_lib/server-issue-feed.js";
import { clearServiceStatusCacheForTests, onRequestGet as serviceStatusGet } from "../functions/api/service-status.js";
import { normalizeServiceStatus } from "../cloudflare-pages/src/shared/client-issue-status.js";

const HEADLINES_REQUEST = "Search today's top news headlines";
const CONNECTION_KEY = "continue-tool-failure-connection-key".padEnd(64, "k");
const MOCK_PROVIDERS = Object.freeze([
  { key: "BAZAARLINK_API_KEY", apiKey: "mock-provider-key", url: "https://mock-provider.example/chat", model: "mock-model", functionCalling: "supported", priority: 0 },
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

function parseEvents(output) {
  return output.split(/\r?\n\r?\n/).flatMap(block => {
    const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    try { return [JSON.parse(data)]; } catch { return []; }
  });
}

function toolCallResponse(id, name, args) {
  return jsonResponse({
    choices: [{ finish_reason: "tool_calls", message: { role: "assistant", tool_calls: [{
      id, type: "function", function: { name, arguments: JSON.stringify(args) },
    }] } }],
  });
}

// Models the provider observed in the reproduction: it calls search_web when
// forced, synthesises normally from a successful result, but returns an
// empty final answer (even to the text-only synthesis retry) whenever the
// search tool result is a failure.
function makeHeadlinesProviderFetch(counters) {
  return async (_url, init) => {
    counters.providerCalls++;
    const body = JSON.parse(init.body);
    counters.toolChoices.push(body.tool_choice ?? "(omitted)");
    if (body.tool_choice?.type === "function" && body.tool_choice.function?.name === "search_web") {
      return toolCallResponse(`search-${counters.providerCalls}`, "search_web", { query: "today's top news headlines" });
    }
    const toolResults = body.messages.filter(message => message.role === "tool").map(message => {
      try { return JSON.parse(message.content); } catch { return {}; }
    });
    if (toolResults.some(result => Array.isArray(result.results) && result.results.length > 0)) {
      return upstreamSse("Here are today's top news headlines: Example headline — https://example.com/story");
    }
    if (toolResults.some(result => result.ok === false)) {
      return jsonResponse({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "" } }] });
    }
    return toolCallResponse(`search-${counters.providerCalls}`, "search_web", { query: "today's top news headlines" });
  };
}

async function runHeadlinesTurn({ messages, currentUserRequest, resumeTaskRequest, searchShouldFail }) {
  const counters = { providerCalls: 0, toolChoices: [] };
  const searchImpl = async () => {
    if (searchShouldFail) throw new Error("private search backend detail");
    return [{ title: "Example headline", url: "https://example.com/story", snippet: "A current example report.", source: "Example" }];
  };
  const response = await createAIStreamResponse({
    messages,
    currentUserRequest,
    ...(resumeTaskRequest ? { resumeTaskRequest } : {}),
    env: { BAZAARLINK_API_KEY: "mock-provider-key" },
    configuredProvidersImpl: () => MOCK_PROVIDERS,
    providerHealthStore: new Map(),
    providerFirstByteTimeoutMs: 1_000,
    providerIdleTimeoutMs: 1_000,
    fetchImpl: makeHeadlinesProviderFetch(counters),
    searchImpl,
  });
  const output = await response.text();
  const events = parseEvents(output);
  return {
    response,
    output,
    events,
    counters,
    content: events.filter(event => event.type === "content").map(event => event.delta || "").join(""),
  };
}

function continueTurnRequest() {
  // Exactly what the chat client sends for a typed "Continue" (or the retry
  // button) after an interrupted reply: the prior task messages plus the
  // continuation prompt, currentUserRequest "Continue", and the original
  // task echoed back as resumeTaskRequest.
  const conversation = [
    { id: "u1", role: "user", content: HEADLINES_REQUEST },
    { id: "a1", role: "assistant", content: "Here are today's top news headlines: Example headline — https://example.com/story", interrupted: true },
  ];
  const task = findExplicitContinuationTask(conversation, "Continue");
  assert.ok(task, "fixture must be recognised as an explicit continuation");
  const messages = buildContinuationHistory(
    [...conversation, { id: "u2", role: "user", content: "Continue" }],
    task,
    "Continue",
  );
  return { messages, currentUserRequest: "Continue", resumeTaskRequest: HEADLINES_REQUEST };
}

test("Continue after a successful search: a failed search retry still returns assistant text, never silence", async () => {
  const first = await runHeadlinesTurn({
    messages: [{ role: "user", content: HEADLINES_REQUEST }],
    currentUserRequest: HEADLINES_REQUEST,
    searchShouldFail: false,
  });
  assert.equal(first.response.status, 200);
  assert.match(first.content, /today's top news headlines: Example headline/i);
  assert.ok(first.events.some(event => event.type === "tool" && event.name === "search_web" && event.state === "complete"));
  assert.equal(first.events.some(event => event.type === "error"), false);
  assert.equal(first.events.at(-1).type, "done");

  // The exact reproduced sequence: Continue, Continue, Continue — each time
  // the resumed search fails and the provider gives no final answer at all.
  for (let attempt = 1; attempt <= 3; attempt++) {
    const result = await runHeadlinesTurn({ ...continueTurnRequest(), searchShouldFail: true });
    const failedSearchSteps = result.events.filter(event => event.type === "tool" && event.name === "search_web" && event.state === "failed");
    assert.equal(result.response.status, 200, `Continue attempt ${attempt} stays inside a 200 SSE response`);
    assert.equal(failedSearchSteps.length, 1, `Continue attempt ${attempt} runs exactly one failed search step`);
    assert.match(failedSearchSteps[0].summary, /^Failed · Web search is temporarily unavailable/);
    // The ordinary post-tool pass and the text-only synthesis retry both ran…
    assert.deepEqual(result.counters.toolChoices, [
      { type: "function", function: { name: "search_web" } },
      "auto",
      "(omitted)",
    ], `Continue attempt ${attempt} gives the model an automatic pass and a text-only synthesis pass`);
    // …and when both produce nothing, the user still gets real assistant text.
    assert.match(result.content, /web search failed: Web search is temporarily unavailable/i, `Continue attempt ${attempt} must explain the actual failed step instead of ending in silence`);
    assert.match(result.content, /Next step: Use another safe source or continue without unverified current information/i);
    assert.doesNotMatch(result.output, /private search backend detail/);
    assert.equal(result.events.some(event => event.type === "error"), false, `Continue attempt ${attempt} must not end with a terminal error event`);
    assert.equal(result.events.at(-1).type, "done");
  }
});

test("a failed browser-tool result carried in on continuation also falls back to text instead of silence", async () => {
  const userMessage = "Find the application config file and tell me its setting.";
  const firstCounters = { providerCalls: 0, toolChoices: [] };
  const first = await createAIStreamResponse({
    messages: [{ role: "user", content: userMessage }],
    currentUserRequest: userMessage,
    env: { BAZAARLINK_API_KEY: "mock-provider-key" },
    configuredProvidersImpl: () => MOCK_PROVIDERS,
    providerHealthStore: new Map(),
    providerFirstByteTimeoutMs: 1_000,
    providerIdleTimeoutMs: 1_000,
    fetchImpl: async () => {
      firstCounters.providerCalls++;
      return toolCallResponse("cli-missing-file", "run_virtual_cli", { command: "cat src/config.js" });
    },
  });
  const firstEvents = parseEvents(await first.text());
  const handoff = firstEvents.find(event => event.type === "handoff");
  assert.ok(handoff, "first turn hands the browser tool to the client");

  let continuationCalls = 0;
  const resumed = await createAIStreamResponse({
    messages: [{ role: "user", content: userMessage }],
    currentUserRequest: userMessage,
    continuation: handoff.continuation,
    clientToolResults: [{
      id: handoff.calls[0].callId,
      name: "run_virtual_cli",
      ok: false,
      content: "cat: src/config.js: No such file or directory",
      error: "File not found: src/config.js",
      stderr: "cat: src/config.js: No such file or directory",
      hint: "Inspect the workspace tree and use the actual configuration file path.",
    }],
    env: { BAZAARLINK_API_KEY: "mock-provider-key" },
    configuredProvidersImpl: () => MOCK_PROVIDERS,
    providerHealthStore: new Map(),
    providerFirstByteTimeoutMs: 1_000,
    providerIdleTimeoutMs: 1_000,
    fetchImpl: async () => {
      continuationCalls++;
      return jsonResponse({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "" } }] });
    },
  });
  const events = parseEvents(await resumed.text());
  const content = events.filter(event => event.type === "content").map(event => event.delta || "").join("");
  assert.equal(continuationCalls, 2, "the continuation gets an automatic pass and a text-only synthesis pass");
  assert.match(content, /browser command failed: File not found: src\/config\.js/i);
  assert.match(content, /Inspect the workspace tree and use the actual configuration file path/i);
  assert.doesNotMatch(content, /cat: src\/config\.js: No such file or directory/i, "raw stderr is not copied into the last-resort assistant response");
  assert.equal(events.some(event => event.type === "error"), false);
  assert.equal(events.at(-1).type, "done");
});

function sseStream(events) {
  return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

async function observeStream(response, service) {
  const scheduled = [];
  const reports = [];
  const resolves = [];
  const observed = observeAIServiceResponse(response, service, {}, {
    scheduleImpl: task => scheduled.push(task),
    reportImpl: async (...args) => reports.push(args),
    resolveImpl: async (...args) => resolves.push(args),
  });
  const text = await observed.text();
  for (const task of scheduled.splice(0)) await task();
  return { text, reports, resolves };
}

test("service-status observer never counts repeated handled tool failures inside 200 responses as an outage", async () => {
  // Pre-fix stream shape, repeated three times (the three Continues): one
  // handled failed search step, then a terminal provider-failure error.
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { reports, resolves } = await observeStream(sseStream([
      { type: "tool", id: 1, name: "search_web", state: "running" },
      { type: "tool", id: 1, name: "search_web", state: "failed", summary: "Failed · Web search is temporarily unavailable." },
      { type: "error", code: "AI_PROVIDER_FAILURE", error: "The AI service is temporarily unavailable. Please try again." },
    ]), "ai_chat");
    assert.deepEqual(reports, [], `handled tool failure attempt ${attempt} must not be reported as a service outage`);
    assert.deepEqual(resolves, [], `handled tool failure attempt ${attempt} is neutral, not a recovery claim`);
  }

  // The same terminal error with no preceding failed tool is still genuine
  // provider-outage evidence and is still reported.
  const genuine = await observeStream(sseStream([
    { type: "error", code: "AI_PROVIDER_FAILURE", error: "The AI service is temporarily unavailable. Please try again." },
  ]), "ai_chat");
  assert.deepEqual(genuine.reports, [["ai_chat", "service_unavailable", {}]]);

  // And an HTTP-level 5xx is still reported immediately.
  const scheduled = [];
  const reports = [];
  const unavailable = observeAIServiceResponse(
    new Response("{}", { status: 503, headers: { "content-type": "application/json" } }),
    "ai_chat",
    {},
    {
      scheduleImpl: task => scheduled.push(task),
      reportImpl: async (...args) => reports.push(args),
      resolveImpl: async () => {},
    },
  );
  await unavailable.text();
  for (const task of scheduled.splice(0)) await task();
  assert.deepEqual(reports, [["ai_chat", "service_unavailable", {}]]);
});

test("the full Continue sequence through the real issue feed does not activate the site-wide unavailable banner", async () => {
  clearLocalServerIssuesForTests();
  clearServiceStatusCacheForTests();
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const scheduled = [];
    const runTasks = async () => { for (const task of scheduled.splice(0)) await task(); };
    const observe = response => observeAIServiceResponse(response, "ai_chat", {}, {
      scheduleImpl: task => scheduled.push(task),
    });

    const firstResponse = await createAIStreamResponse({
      messages: [{ role: "user", content: HEADLINES_REQUEST }],
      currentUserRequest: HEADLINES_REQUEST,
      env: { BAZAARLINK_API_KEY: "mock-provider-key" },
      configuredProvidersImpl: () => MOCK_PROVIDERS,
      providerHealthStore: new Map(),
      providerFirstByteTimeoutMs: 1_000,
      providerIdleTimeoutMs: 1_000,
      fetchImpl: makeHeadlinesProviderFetch({ providerCalls: 0, toolChoices: [] }),
      searchImpl: async () => [{ title: "Example headline", url: "https://example.com/story", snippet: "A current example report.", source: "Example" }],
    });
    await observe(firstResponse).text();
    await runTasks();

    for (let attempt = 1; attempt <= 3; attempt++) {
      const counters = { providerCalls: 0, toolChoices: [] };
      const response = await createAIStreamResponse({
        ...continueTurnRequest(),
        env: { BAZAARLINK_API_KEY: "mock-provider-key" },
        configuredProvidersImpl: () => MOCK_PROVIDERS,
        providerHealthStore: new Map(),
        providerFirstByteTimeoutMs: 1_000,
        providerIdleTimeoutMs: 1_000,
        fetchImpl: makeHeadlinesProviderFetch(counters),
        searchImpl: async () => { throw new Error("private search backend detail"); },
      });
      const events = parseEvents(await observe(response).text());
      await runTasks();
      assert.match(events.filter(event => event.type === "content").map(event => event.delta || "").join(""), /Web search failed/i);
      assert.equal(events.at(-1).type, "done");
    }

    const stored = await readServerIssues({}, Date.now());
    assert.equal(stored.some(issue => issue.service === "ai_chat" && issue.status === "active"), false,
      "no active ai_chat issue may be stored from handled tool failures");

    // The public snapshot the site-wide panel renders (and its client-side
    // normalization) must likewise show no active AI Chat incident.
    const snapshotResponse = await serviceStatusGet({
      request: new Request("https://nish.test/api/service-status", {
        headers: { "x-ncp-api-proxy": "cloudflare-pages", "x-database-connection-key": CONNECTION_KEY },
      }),
      env: { DATABASE_CONNECTION_KEY: CONNECTION_KEY },
      vaultHealthImpl: async () => ({ status: "not_configured" }),
      regionsImpl: () => [],
      scheduleImpl: () => {},
    });
    assert.equal(snapshotResponse.status, 200);
    const snapshot = await snapshotResponse.json();
    assert.equal(snapshot.activeCount, 0);
    assert.equal(snapshot.issues.some(issue => issue.service === "ai_chat" && issue.status === "active"), false);
    const normalized = normalizeServiceStatus(snapshot);
    assert.ok(normalized);
    assert.equal(normalized.activeCount, 0);
    assert.equal(normalized.issues.some(issue => issue.service === "ai_chat" && issue.status === "active"), false,
      "client-side normalization must not surface an ai_chat outage from this sequence");
    assert.ok(warnings.every(([, details]) => details && typeof details.service === "string" && typeof details.code === "string"),
      "any persistence diagnostics remain fixed service/code pairs only");
  } finally {
    console.warn = originalWarn;
    clearServiceStatusCacheForTests();
  }
});
