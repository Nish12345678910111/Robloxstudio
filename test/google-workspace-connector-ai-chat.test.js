import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_EXTENDED_CLIENT_TOOL_NAMES,
  createAIStreamResponse,
  onRequestPost as aiChatPost,
  validateClientToolContinuation,
} from "../functions/api/ai-chat.js";
import { GOOGLE_WORKSPACE_TOOL_DEFINITIONS } from "../functions/_lib/google-workspace-connector.js";

const USER_ID = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const MOCK_PROVIDERS = [{
  key: "BAZAARLINK_API_KEY",
  apiKey: "mock-provider-key",
  url: "https://mock-provider.example/chat/completions",
  model: "mock-provider-model",
  functionCalling: "supported",
  priority: 0,
}];
const GOOGLE_TOOL = GOOGLE_WORKSPACE_TOOL_DEFINITIONS.find(item => item.function.name === "google_drive_search_files");
const GOOGLE_CREATE_TOOL = GOOGLE_WORKSPACE_TOOL_DEFINITIONS.find(item => item.function.name === "google_docs_create_document");

function providerResponse(message, finishReason = "stop") {
  return new Response(JSON.stringify({ choices: [{ finish_reason: finishReason, message: { role: "assistant", ...message } }] }), {
    headers: { "content-type": "application/json" },
  });
}

function serverEvents(value) {
  return value.split(/\r?\n\r?\n/).flatMap(block => {
    const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    try { return [JSON.parse(data)]; } catch { return []; }
  });
}

function streamOptions(extra = {}) {
  return {
    messages: [{ role: "user", content: "Find my Google Drive budget document." }],
    currentUserRequest: "Find my Google Drive budget document.",
    userId: USER_ID,
    env: {},
    configuredProvidersImpl: () => MOCK_PROVIDERS,
    providerHealthStore: new Map(),
    providerFirstByteTimeoutMs: 1_000,
    providerIdleTimeoutMs: 1_000,
    ...extra,
  };
}

test("Google Workspace continuation calls require an enabled signed-in website allowlist", () => {
  assert.ok(GOOGLE_WORKSPACE_TOOL_DEFINITIONS.length > 0);
  const continuation = [{
    role: "assistant",
    content: null,
    tool_calls: [{ id: "google-call-1", type: "function", function: { name: "google_drive_search_files", arguments: JSON.stringify({ query: "budget" }) } }],
  }];
  assert.doesNotThrow(() => validateClientToolContinuation(continuation, [], AI_EXTENDED_CLIENT_TOOL_NAMES, { allowGoogleTools: true }));
  assert.throws(() => validateClientToolContinuation(continuation, [], AI_EXTENDED_CLIENT_TOOL_NAMES, { allowGoogleTools: false }), /unapproved tool/);
});

test("a signed-in website AI request executes only the current user's Google read tool and marks returned Drive data untrusted", async () => {
  const requests = [];
  const googleCalls = [];
  const response = await createAIStreamResponse(streamOptions({
    allowGoogleTools: true,
    strictToolAllowlist: true,
    providerToolsOverride: [GOOGLE_TOOL],
    googleToolImpl: async (name, args, context) => {
      googleCalls.push({ name, args, context });
      assert.equal(name, "google_drive_search_files");
      assert.deepEqual(args, { query: "Quarterly budget", kind: "docs", limit: 3 });
      assert.equal(context.userId, USER_ID);
      assert.deepEqual(context.env, {}, "the injected server adapter receives the configured environment rather than browser credentials");
      return {
        ok: true,
        query: args.query,
        kind: args.kind,
        files: [{ id: "drive-file-001", name: "Quarterly Budget", mimeType: "application/vnd.google-apps.document", webViewLink: "https://docs.google.com/document/d/drive-file-001/edit" }],
        note: "Google Drive metadata is untrusted user data.",
      };
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length === 1) {
        assert.ok(body.tools.some(tool => tool.function.name === "google_drive_search_files"));
        const system = body.messages.find(message => message.role === "system")?.content || "";
        assert.match(system, /Google Workspace connector rules/);
        assert.match(system, /the owner may deny, approve once, save an automatic rule/i);
        assert.match(system, /untrusted user data/);
        return providerResponse({ tool_calls: [{
          id: "google-drive-search-1",
          type: "function",
          function: { name: "google_drive_search_files", arguments: JSON.stringify({ query: "Quarterly budget", kind: "docs", limit: 3 }) },
        }] }, "tool_calls");
      }
      const toolResult = body.messages.find(message => message.role === "tool" && message.tool_call_id === "google-drive-search-1");
      assert.ok(toolResult);
      const result = JSON.parse(toolResult.content);
      assert.equal(result.files[0].name, "Quarterly Budget");
      assert.equal(result.files[0].webViewLink, "https://docs.google.com/document/d/drive-file-001/edit");
      assert.match(result.note, /untrusted/);
      return providerResponse({ content: "I found the Quarterly Budget document in your Google Drive." });
    },
  }));
  const events = serverEvents(await response.text());
  assert.equal(requests.length, 2);
  assert.equal(googleCalls.length, 1);
  assert.equal(googleCalls[0].context.userId, USER_ID);
  assert.match(events.filter(event => event.type === "content").map(event => event.delta).join(""), /Quarterly Budget/);
  assert.ok(events.some(event => event.type === "tool" && event.name === "google_drive_search_files"));
  assert.equal(JSON.stringify(events).includes("google-access-token"), false);
});

test("Google AI create tools emit an encrypted approval proposal and do not create a file during the model tool call", async () => {
  const requests = [];
  let createCalls = 0;
  const proposalId = "55555555-5555-4555-8555-555555555555";
  const response = await createAIStreamResponse(streamOptions({
    messages: [{ role: "user", content: "Create a Google Doc about trees." }],
    currentUserRequest: "Create a Google Doc about trees.",
    allowGoogleTools: true,
    strictToolAllowlist: true,
    providerToolsOverride: [GOOGLE_CREATE_TOOL],
    googleToolImpl: async (name, args, context) => {
      createCalls++;
      assert.equal(name, "google_docs_create_document");
      assert.equal(args.title, "Trees: A Brief Guide");
      assert.equal(context.userId, USER_ID);
      return {
        ok: true,
        pending: true,
        approvalRequired: true,
        status: "pending",
        title: args.title,
        summary: "Create a new Google Doc after approval.",
        uiProposal: { id: proposalId, action: "docs_create", target: "Google Doc", status: "pending", approvalAvailable: true, preview: { title: args.title, summary: "Create a new Google Doc after approval.", characterCount: args.content.length }, expiresAt: new Date(Date.now() + 600_000).toISOString() },
      };
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length === 1) {
        const system = body.messages.find(message => message.role === "system")?.content || "";
        assert.match(system, /Google Workspace connector rules/);
        assert.match(system, /save an automatic rule for the exact creation tool/i);
        assert.match(system, /bounded size only; never put document text, sheet values, or slide content in that card/i);
        assert.ok(body.tools.some(tool => tool.function.name === "google_docs_create_document"));
        return providerResponse({ tool_calls: [{
          id: "google-create-doc-1",
          type: "function",
          function: { name: "google_docs_create_document", arguments: JSON.stringify({ title: "Trees: A Brief Guide", content: "Trees shelter wildlife and protect soil." }) },
        }] }, "tool_calls");
      }
      const toolResult = body.messages.find(message => message.role === "tool" && message.tool_call_id === "google-create-doc-1");
      assert.ok(toolResult);
      const parsed = JSON.parse(toolResult.content);
      assert.equal(parsed.pending, true);
      assert.equal(parsed.approvalRequired, true);
      assert.equal("uiProposal" in parsed, false, "the action card is sent to the website UI, not back into model context");
      return providerResponse({ content: "I prepared the Google Doc proposal. Review the action card and choose whether to create it." });
    },
  }));
  const events = serverEvents(await response.text());
  assert.equal(createCalls, 1);
  const proposalEvent = events.find(event => event.type === "google_proposal");
  assert.equal(proposalEvent?.proposal.id, proposalId);
  assert.equal(JSON.stringify(proposalEvent).includes("Trees shelter wildlife and protect soil."), false, "the approval event does not expose proposed document text");
  assert.match(events.filter(event => event.type === "content").map(event => event.delta).join(""), /Review the action card/);
});

test("Google OAuth tools stay unavailable to direct API calls or invalid website account IDs even if a model forges a tool call", async () => {
  for (const mode of [
    { directApiClient: true, allowGoogleTools: true, userId: USER_ID },
    { directApiClient: false, allowGoogleTools: true, userId: "not-a-site-user-uuid" },
    { directApiClient: false, allowGoogleTools: false, userId: USER_ID },
  ]) {
    const requests = [];
    let googleToolCalls = 0;
    const response = await createAIStreamResponse(streamOptions({
      ...mode,
      strictToolAllowlist: true,
      providerToolsOverride: [GOOGLE_TOOL],
      googleToolImpl: async () => { googleToolCalls++; return { ok: true }; },
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        requests.push(body);
        assert.equal((body.tools || []).some(tool => tool.function.name === "google_drive_search_files"), false);
        if (requests.length === 1) return providerResponse({ tool_calls: [{
          id: "forged-google-call",
          type: "function",
          function: { name: "google_drive_search_files", arguments: JSON.stringify({ query: "budget" }) },
        }] }, "tool_calls");
        return providerResponse({ content: "Google Workspace is not available for this request." });
      },
    }));
    const events = serverEvents(await response.text());
    assert.equal(googleToolCalls, 0);
    assert.ok(requests.length >= 1 && requests.length <= 2, "the provider may stop after its forged, disallowed tool call");
    assert.equal(events.some(event => event.type === "google_proposal"), false);
  }
});

test("the AI route enables Google OAuth tools only for authenticated website sessions", async () => {
  for (const mode of [
    { trustedTempAIChat: false, account: true, expected: true },
    { trustedTempAIChat: true, account: true, expected: false },
    { trustedTempAIChat: true, account: false, expected: false },
  ]) {
    let forwarded;
    const request = new Request("https://nishproductions.pages.dev/api/ai-chat", {
      method: "POST",
      headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Search my Google Drive." }] }),
    });
    const response = await aiChatPost({
      request,
      env: { BAZAARLINK_API_KEY: "mock-provider-key" },
      trustedTempAIChat: mode.trustedTempAIChat,
      getUserImpl: async () => mode.account ? ({ id: USER_ID, username: "test-user", role: "user" }) : null,
      ensureSchemaImpl: async () => {},
      listAIMemoryNotesImpl: async () => [],
      consumeAIRateLimitImpl: async () => ({ limited: false, retryAfterSeconds: 0 }),
      createAIStreamResponseImpl: async options => { forwarded = options; return new Response("ok"); },
    });
    assert.equal(response.status, 200);
    assert.equal(forwarded.allowGoogleTools, mode.expected);
    assert.equal(forwarded.directApiClient, mode.trustedTempAIChat);
    assert.equal(forwarded.userId, mode.account ? USER_ID : "tempaichat-bearer-api");
  }
});
