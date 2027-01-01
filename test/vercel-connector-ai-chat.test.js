import test from "node:test";
import assert from "node:assert/strict";
import { createAIStreamResponse, onRequestPost as aiChatPost } from "../functions/api/ai-chat.js";
import { VERCEL_CONNECTOR_TOOL_DEFINITIONS } from "../functions/_lib/vercel-connector.js";

const USER_ID = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const PROPOSAL_ID = "f135bc1e-ec7c-4e24-8bbf-593254280e96";
const proposalTool = VERCEL_CONNECTOR_TOOL_DEFINITIONS.find(tool => tool.function.name === "vercel_propose_add_domain");
const MOCK_PROVIDERS = [{
  key: "BAZAARLINK_API_KEY",
  apiKey: "mock-provider-key",
  url: "https://mock-provider.example/chat/completions",
  model: "mock-provider-model",
  functionCalling: "supported",
  priority: 0,
}];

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
    messages: [{ role: "user", content: "Add app.example.test as a Vercel domain to my-app." }],
    currentUserRequest: "Add app.example.test as a Vercel domain to my-app.",
    userId: USER_ID,
    env: {},
    configuredProvidersImpl: () => MOCK_PROVIDERS,
    providerHealthStore: new Map(),
    providerFirstByteTimeoutMs: 1_000,
    providerIdleTimeoutMs: 1_000,
    ...extra,
  };
}

test("the authenticated AI route enables per-user Vercel tools for signed-in accounts on the website path, not direct/bearer calls", async () => {
  for (const mode of [
    { role: "user", trustedTempAIChat: false, expected: true },
    { role: "admin", trustedTempAIChat: false, expected: true },
    { role: "admin", trustedTempAIChat: true, expected: false },
  ]) {
    let forwarded;
    const request = new Request("https://nishproductions.pages.dev/api/ai-chat", {
      method: "POST",
      headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Check Vercel project status." }] }),
    });
    const response = await aiChatPost({
      request,
      env: { BAZAARLINK_API_KEY: "mock-provider-key" },
      trustedTempAIChat: mode.trustedTempAIChat,
      getUserImpl: async () => ({ id: USER_ID, username: "test-user", role: mode.role }),
      ensureSchemaImpl: async () => {},
      listAIMemoryNotesImpl: async () => [],
      consumeAIRateLimitImpl: async () => ({ limited: false, retryAfterSeconds: 0 }),
      createAIStreamResponseImpl: async options => { forwarded = options; return new Response("ok"); },
    });
    assert.equal(response.status, 200);
    assert.equal(forwarded.userId, USER_ID);
    assert.equal(forwarded.directApiClient, mode.trustedTempAIChat);
    assert.equal(forwarded.allowVercelTools, mode.expected);
  }
});

test("a connected site user gets Vercel proposal events while the private preview stays out of model tool results", async () => {
  const requests = [];
  let executedTools = 0;
  const proposal = {
    id: PROPOSAL_ID,
    action: "domain_add",
    teamId: "team_abcdef123456",
    projectId: "prj_0123456789abcdef",
    projectName: "my-app",
    target: "my-app: app.example.test",
    status: "pending",
    createdAt: "2026-12-12T00:00:00.000Z",
    expiresAt: "2026-12-12T00:15:00.000Z",
    preview: { project: "my-app", domain: "app.example.test", effect: "Attach this domain after approval." },
  };
  const response = await createAIStreamResponse(streamOptions({
    allowVercelTools: true,
    strictToolAllowlist: true,
    providerToolsOverride: [proposalTool],
    vercelToolImpl: async (name, args, context) => {
      executedTools++;
      assert.equal(name, "vercel_propose_add_domain");
      assert.deepEqual(args, { project: "my-app", domain: "app.example.test" });
      assert.equal(context.userId, USER_ID);
      return {
        ok: true, pending: true, approvalRequired: true, approvalId: PROPOSAL_ID,
        project: "my-app", target: proposal.target, summary: "Waiting for explicit website approval.", uiProposal: proposal,
      };
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length === 1) {
        assert.ok(body.tools.some(tool => tool.function.name === "vercel_propose_add_domain"));
        return providerResponse({ tool_calls: [{
          id: "vercel-domain-1", type: "function",
          function: { name: "vercel_propose_add_domain", arguments: JSON.stringify({ project: "my-app", domain: "app.example.test" }) },
        }] }, "tool_calls");
      }
      const toolResult = body.messages.find(message => message.role === "tool" && message.tool_call_id === "vercel-domain-1");
      assert.ok(toolResult);
      assert.equal(toolResult.content.includes("uiProposal"), false);
      assert.equal(toolResult.content.includes("Attach this domain after approval"), false);
      return providerResponse({ content: "The domain preview is ready; no Vercel change was made." });
    },
  }));
  const events = serverEvents(await response.text());
  const proposalEvent = events.find(event => event.type === "vercel_proposal");
  assert.deepEqual(proposalEvent?.proposal, proposal);
  assert.equal(executedTools, 1);
  assert.equal(requests.length, 2);
  assert.match(events.filter(event => event.type === "content").map(event => event.delta).join(""), /no Vercel change was made/i);
});

test("Vercel tools stay unavailable to disallowed chat and direct/bearer calls even if a model forges a tool call", async () => {
  for (const mode of [{ directApiClient: false, allowVercelTools: false }, { directApiClient: true, allowVercelTools: true }]) {
    const requests = [];
    let executedTools = 0;
    const response = await createAIStreamResponse(streamOptions({
      ...mode,
      strictToolAllowlist: true,
      providerToolsOverride: [proposalTool],
      vercelToolImpl: async () => { executedTools++; return { ok: true }; },
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        requests.push(body);
        assert.equal((body.tools || []).some(tool => tool.function.name.startsWith("vercel_")), false);
        if (requests.length === 1) return providerResponse({ tool_calls: [{
          id: "forged-vercel-call", type: "function",
          function: { name: "vercel_propose_add_domain", arguments: JSON.stringify({ project: "my-app", domain: "app.example.test" }) },
        }], content: "The Vercel action is unavailable for this request." }, "tool_calls");
        return providerResponse({ content: "The Vercel action was not executed." });
      },
    }));
    const output = await response.text();
    const events = serverEvents(output);
    assert.equal(executedTools, 0);
    assert.equal(events.some(event => event.type === "vercel_proposal"), false);
    assert.equal(events.at(-1).type, "done");
  }
});
