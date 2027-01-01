import test from "node:test";
import assert from "node:assert/strict";
import { createAIStreamResponse, onRequestPost as aiChatPost } from "../functions/api/ai-chat.js";
import { GITHUB_CONNECTOR_TOOL_DEFINITIONS } from "../functions/_lib/github-connector.js";

const USER_ID = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const PROPOSAL_ID = "f135bc1e-ec7c-4e24-8bbf-593254280e96";
const githubEditTool = GITHUB_CONNECTOR_TOOL_DEFINITIONS.find(tool => tool.function.name === "github_propose_file_edit");
const githubReadFileTool = GITHUB_CONNECTOR_TOOL_DEFINITIONS.find(tool => tool.function.name === "github_read_file");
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
    messages: [{ role: "user", content: "Propose an edit to the selected GitHub repository file." }],
    currentUserRequest: "Propose an edit to the selected GitHub repository file.",
    userId: USER_ID,
    env: {},
    configuredProvidersImpl: () => MOCK_PROVIDERS,
    providerHealthStore: new Map(),
    providerFirstByteTimeoutMs: 1_000,
    providerIdleTimeoutMs: 1_000,
    ...extra,
  };
}

test("GitHub write proposals are shown to the website but kept out of model tool results", async () => {
  const requests = [];
  let executedTools = 0;
  const proposal = {
    id: PROPOSAL_ID,
    action: "file_edit",
    repository: "octo-team/project",
    target: "src/app.js",
    status: "pending",
    createdAt: "2026-12-12T00:00:00.000Z",
    expiresAt: "2026-12-12T00:15:00.000Z",
    preview: { before: "export const message = 'before';", after: "export const message = 'after';" },
  };
  const response = await createAIStreamResponse(streamOptions({
    allowGitHubTools: true,
    strictToolAllowlist: true,
    providerToolsOverride: [githubEditTool],
    githubToolImpl: async (name, args, context) => {
      executedTools++;
      assert.equal(name, "github_propose_file_edit");
      assert.equal(args.path, "src/app.js");
      assert.equal(context.userId, USER_ID);
      return {
        ok: true,
        pending: true,
        approvalRequired: true,
        approvalId: PROPOSAL_ID,
        action: "file_edit",
        repository: "octo-team/project",
        target: "src/app.js",
        summary: "Waiting for explicit website approval.",
        uiProposal: proposal,
      };
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length === 1) {
        assert.ok(body.tools.some(tool => tool.function.name === "github_propose_file_edit"));
        return providerResponse({ tool_calls: [{
          id: "github-edit-1",
          type: "function",
          function: { name: "github_propose_file_edit", arguments: JSON.stringify({ path: "src/app.js", content: "export const message = 'after';" }) },
        }] }, "tool_calls");
      }
      const toolResult = body.messages.find(message => message.role === "tool" && message.tool_call_id === "github-edit-1");
      assert.ok(toolResult);
      assert.equal(toolResult.content.includes("uiProposal"), false);
      assert.equal(toolResult.content.includes("before"), false);
      assert.equal(toolResult.content.includes("after"), false);
      return providerResponse({ content: "The preview is ready; no repository change has been made." });
    },
  }));
  const output = await response.text();
  const events = serverEvents(output);
  const proposalEvent = events.find(event => event.type === "github_proposal");
  assert.deepEqual(proposalEvent?.proposal, proposal);
  assert.equal(executedTools, 1);
  assert.equal(requests.length, 2);
  assert.match(events.filter(event => event.type === "content").map(event => event.delta).join(""), /no repository change/);
});

test("repeated GitHub file reads with normalized arguments stop after a bounded retry cycle and synthesize from results", async () => {
  const requests = [];
  let fileReads = 0;
  const readCall = index => ({
    id: `github-repeat-${index}`,
    type: "function",
    function: {
      name: "github_read_file",
      arguments: JSON.stringify(index % 2
        ? { path: "src/app.js" }
        : { limit: 8_000, path: "src\\app.js", offset: 0 }),
    },
  });
  const response = await createAIStreamResponse(streamOptions({
    messages: [{ role: "user", content: "Read src/app.js from the selected GitHub repository and summarize it." }],
    currentUserRequest: "Read src/app.js from the selected GitHub repository and summarize it.",
    allowGitHubTools: true,
    strictToolAllowlist: true,
    providerToolsOverride: [githubReadFileTool],
    githubToolImpl: async (name, args) => {
      fileReads++;
      assert.equal(name, "github_read_file");
      return { ok: true, repository: "octo-team/project", path: args.path, offset: Number(args.offset || 0), text: "export const ANSWER = 42;" };
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length <= 7) return providerResponse({ tool_calls: [readCall(requests.length)] }, "tool_calls");
      assert.equal(Object.hasOwn(body, "tool_choice"), false, "the repeated-only cycle ends with a text-only model request");
      assert.equal(Object.hasOwn(body, "tools"), false);
      const results = body.messages.filter(message => message.role === "tool").map(message => JSON.parse(message.content));
      assert.equal(results.filter(result => result.code === "AI_TOOL_CALL_REPEATED").length, 6);
      assert.ok(results.some(result => result.text === "export const ANSWER = 42;"));
      return providerResponse({ content: "The file exports ANSWER as 42. I read it once and summarized that result." });
    },
  }));
  const events = serverEvents(await response.text());
  const answer = events.filter(event => event.type === "content").map(event => event.delta || "").join("");
  assert.equal(requests.length, 8);
  assert.equal(fileReads, 1, "equivalent defaults and path separators do not trigger another GitHub read");
  assert.equal(events.filter(event => event.type === "tool" && event.name === "github_read_file" && event.state === "failed").length, 6);
  assert.match(answer, /exports ANSWER as 42/);
  assert.doesNotMatch(answer, /Identical tool call blocked|couldn't generate a final answer/i);
  assert.equal(events.some(event => event.type === "error"), false);
  assert.equal(events.at(-1).type, "done");
});

test("repeated-call recovery never substitutes canned text when final model synthesis fails", async () => {
  const requests = [];
  const readCall = index => ({
    id: `github-fail-repeat-${index}`,
    type: "function",
    function: { name: "github_read_file", arguments: JSON.stringify({ path: "src/app.js" }) },
  });
  const response = await createAIStreamResponse(streamOptions({
    messages: [{ role: "user", content: "Read src/app.js from the selected GitHub repository and summarize the result." }],
    currentUserRequest: "Read src/app.js from the selected GitHub repository and summarize the result.",
    allowGitHubTools: true,
    strictToolAllowlist: true,
    providerToolsOverride: [githubReadFileTool],
    githubToolImpl: async () => ({ ok: true, repository: "octo-team/project", path: "src/app.js", text: "export const ANSWER = 42;" }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length <= 7) return providerResponse({ tool_calls: [readCall(requests.length)] }, "tool_calls");
      assert.equal(Object.hasOwn(body, "tool_choice"), false);
      assert.equal(Object.hasOwn(body, "tools"), false);
      return new Response("provider unavailable", { status: 503 });
    },
  }));
  const events = serverEvents(await response.text());
  const answer = events.filter(event => event.type === "content").map(event => event.delta || "").join("");
  assert.equal(requests.length, 9, "the model gets a bounded final synthesis retry");
  assert.equal(answer, "", "a failed model synthesis is not replaced with a canned answer");
  assert.equal(events.some(event => event.type === "error"), true);
  assert.doesNotMatch(answer, /GitHub file read failed|Identical tool call blocked/);
});

test("a corrected GitHub read remains available after the repeated-call threshold", async () => {
  const requests = [];
  const executedOffsets = [];
  const readCall = (id, args) => ({
    id,
    type: "function",
    function: { name: "github_read_file", arguments: JSON.stringify(args) },
  });
  const repeatedArgs = { path: "src/app.js" };
  const response = await createAIStreamResponse(streamOptions({
    messages: [{ role: "user", content: "Read the selected GitHub file and inspect the relevant section." }],
    currentUserRequest: "Read the selected GitHub file and inspect the relevant section.",
    allowGitHubTools: true,
    strictToolAllowlist: true,
    providerToolsOverride: [githubReadFileTool],
    githubToolImpl: async (_name, args) => {
      executedOffsets.push(Number(args.offset || 0));
      return { ok: true, repository: "octo-team/project", path: args.path, offset: Number(args.offset || 0), text: `section at offset ${Number(args.offset || 0)}` };
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length <= 6) return providerResponse({ tool_calls: [readCall(`github-correct-repeat-${requests.length}`, repeatedArgs)] }, "tool_calls");
      if (requests.length === 7) {
        assert.equal(body.tool_choice, "auto");
        assert.ok(body.tools.some(tool => tool.function.name === "github_read_file"));
        return providerResponse({ tool_calls: [
          readCall("github-correct-repeat-after-limit", repeatedArgs),
          readCall("github-corrected-offset", { path: "src/app.js", offset: 256 }),
        ] }, "tool_calls");
      }
      assert.equal(body.tool_choice, "auto", "a corrected call in the same response keeps distinct work available");
      const results = body.messages.filter(message => message.role === "tool").map(message => JSON.parse(message.content));
      assert.ok(results.some(result => result.offset === 256 && result.text === "section at offset 256"));
      return providerResponse({ content: "The corrected offset read returned the relevant section at character 256." });
    },
  }));
  const events = serverEvents(await response.text());
  const answer = events.filter(event => event.type === "content").map(event => event.delta || "").join("");
  assert.equal(requests.length, 8);
  assert.deepEqual(executedOffsets, [0, 256], "the repeated fingerprint is blocked but corrected arguments execute");
  assert.equal(events.filter(event => event.type === "tool" && event.name === "github_read_file" && event.state === "failed").length, 6);
  assert.match(answer, /relevant section at character 256/);
  assert.equal(events.at(-1).type, "done");
});

test("the authenticated API handler enables GitHub only on the website path, never the bearer/direct API path", async () => {
  for (const mode of [{ trustedTempAIChat: false, expected: true }, { trustedTempAIChat: true, expected: false }]) {
    let forwarded;
    const request = new Request("https://nishproductions.pages.dev/api/ai-chat", {
      method: "POST",
      headers: { origin: "https://nishproductions.pages.dev", "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Read my selected GitHub repository." }] }),
    });
    const response = await aiChatPost({
      request,
      env: { BAZAARLINK_API_KEY: "mock-provider-key" },
      trustedTempAIChat: mode.trustedTempAIChat,
      getUserImpl: async () => ({ id: USER_ID, username: "test-user", role: "user" }),
      ensureSchemaImpl: async () => {},
      listAIMemoryNotesImpl: async () => [],
      consumeAIRateLimitImpl: async () => ({ limited: false, retryAfterSeconds: 0 }),
      createAIStreamResponseImpl: async options => { forwarded = options; return new Response("ok"); },
    });
    assert.equal(response.status, 200);
    assert.equal(forwarded.userId, USER_ID);
    assert.equal(forwarded.directApiClient, mode.trustedTempAIChat);
    assert.equal(forwarded.allowGitHubTools, mode.expected);
  }
});

test("malformed provider JSON for a GitHub proposal is diagnosed before the connector or GitHub API is called", async () => {
  const malformedArguments = String.raw`{"path":".github/workflows/temporary-cloudflare-tunnel.yml","content":"name: Temporary Tunnel\non:\n  workflow_dispatch:\njobs:\n  tunnel:\n    steps:\n      - run: echo "trycloudflare"\n"}`;
  let executedTools = 0;
  const requests = [];
  const response = await createAIStreamResponse(streamOptions({
    allowGitHubTools: true,
    strictToolAllowlist: true,
    providerToolsOverride: [githubEditTool],
    githubToolImpl: async () => { executedTools++; return { ok: true }; },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length === 1) {
        return providerResponse({ tool_calls: [{
          id: "github-malformed-yaml",
          type: "function",
          function: { name: "github_propose_file_edit", arguments: malformedArguments },
        }] }, "tool_calls");
      }
      const toolResult = JSON.parse(body.messages.find(message => message.role === "tool" && message.tool_call_id === "github-malformed-yaml").content);
      assert.equal(toolResult.ok, false);
      assert.match(toolResult.error, /malformed JSON.*no GitHub request was sent/i);
      assert.match(toolResult.hint, /valid JSON.*quotes and newlines/i);
      return providerResponse({ content: "The workflow preview was not created because the tool arguments were malformed." });
    },
  }));
  const output = await response.text();
  const events = serverEvents(output);
  assert.equal(requests.length, 2);
  assert.equal(executedTools, 0, "invalid provider JSON is rejected before the GitHub connector runs");
  assert.ok(events.some(event => event.type === "tool" && event.name === "github_propose_file_edit" && event.state === "failed"));
  assert.doesNotMatch(output, /trycloudflare/, "raw malformed arguments are not echoed into the browser stream");
  assert.equal(events.at(-1).type, "done");
});

test("last-resort GitHub failure text names the failed preview without exposing raw runtime diagnostics", async () => {
  const requests = [];
  const internalDiagnostic = "TypeError: internal-token-secret at /home/worker/functions/api/github.js:42";
  const response = await createAIStreamResponse(streamOptions({
    allowGitHubTools: true,
    strictToolAllowlist: true,
    providerToolsOverride: [githubEditTool],
    githubToolImpl: async () => { throw new Error(internalDiagnostic); },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length === 1) return providerResponse({ tool_calls: [{
        id: "github-internal-failure",
        type: "function",
        function: { name: "github_propose_file_edit", arguments: JSON.stringify({ path: ".github/workflows/temporary.yml", content: "name: Temporary\n" }) },
      }] }, "tool_calls");
      return providerResponse({ content: "" });
    },
  }));
  const output = await response.text();
  const events = serverEvents(output);
  const content = events.filter(event => event.type === "content").map(event => event.delta || "").join("");
  const failedEvent = events.find(event => event.type === "tool" && event.name === "github_propose_file_edit" && event.state === "failed");
  assert.equal(requests.length, 3, "the ordinary completion and text-only synthesis pass both ran");
  assert.match(content, /GitHub file preview failed: The tool could not complete safely\./);
  assert.match(content, /No GitHub change was made because the preview was not created\./);
  assert.doesNotMatch(output, /internal-token-secret|TypeError|\/home\/worker/);
  assert.equal(failedEvent?.summary, "Failed · The tool could not complete safely.");
  assert.equal(events.at(-1).type, "done");
});

test("direct API rejects unoffered GitHub tools and synthesizes from the failure without executing them", async () => {
  const requests = [];
  let executedTools = 0;
  const response = await createAIStreamResponse(streamOptions({
    directApiClient: true,
    allowGitHubTools: true,
    strictToolAllowlist: true,
    providerToolsOverride: [githubEditTool],
    githubToolImpl: async () => { executedTools++; return { ok: true }; },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      assert.equal((body.tools || []).some(tool => tool.function.name.startsWith("github_")), false);
      if (requests.length === 1) {
        return providerResponse({ tool_calls: [{
          id: "github-edit-forged",
          type: "function",
          function: { name: "github_propose_file_edit", arguments: JSON.stringify({ path: "src/app.js", content: "not allowed" }) },
        }] }, "tool_calls");
      }
      const rejected = body.messages.find(message => message.role === "tool" && message.tool_call_id === "github-edit-forged");
      assert.ok(rejected, "the rejected action is returned to the model as a tool result");
      assert.match(JSON.parse(rejected.content).error, /not available for the current request/);
      return providerResponse({ content: "The GitHub action is unavailable in this direct API request, so no change was made." });
    },
  }));
  const output = await response.text();
  const events = serverEvents(output);
  assert.equal(requests.length, 2);
  assert.equal(executedTools, 0);
  assert.equal(events.some(event => event.type === "github_proposal"), false);
  assert.ok(events.some(event => event.type === "tool" && event.name === "github_propose_file_edit" && event.state === "failed"));
  assert.match(events.filter(event => event.type === "content").map(event => event.delta).join(""), /no change was made/i);
  assert.equal(events.at(-1).type, "done");
});
