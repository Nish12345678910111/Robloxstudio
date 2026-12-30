import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildContinuationHistory,
  explicitResumeTaskRequest,
  findExplicitContinuationTask,
  findLatestConversationTask,
  findLatestInterruptedTask,
  isContinuationRequest,
  restoreTemporaryConversation,
  serializeTemporaryConversation,
} from "../cloudflare-pages/src/shared/tempaichat-history.js";
import { createBrowserChatStore, createChatRecord } from "../cloudflare-pages/src/shared/nish-ai-chat-store.js";
import { MAX_AI_WORKFLOW_STATE_CHARS, sanitizeAIWorkflowState } from "../cloudflare-pages/src/shared/nish-ai-workflow-state.js";

function pendingWorkflowState(overrides = {}) {
  return {
    continuation: [
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "provider-call-1", type: "function", function: { name: "run_virtual_cli", arguments: JSON.stringify({ command: "pwd" }) } }],
        reasoning_details: [{ type: "reasoning.text", text: "PRIVATE PROVIDER REASONING MUST NOT BE STORED IN THE BROWSER." }],
        _reasoningProviderKey: "BAZAARLINK_API_KEY",
        reasoning_envelope: "v1.BAZAARLINK_API_KEY.0123456789abcdef01234567.0123456789abcdef0123456789abcdef",
      },
    ],
    calls: [
      { id: 1, callId: "client-call-1", name: "run_virtual_cli", args: { command: "pwd" } },
      { id: 2, callId: "client-call-2", name: "run_virtual_cli", args: { command: "ls" } },
    ],
    clientToolResults: [
      { id: "client-call-1", name: "run_virtual_cli", ok: true, content: "Already completed output", summary: "Completed once" },
    ],
    startedClientToolCallIds: ["client-call-1", "client-call-2"],
    resumePendingHandoff: true,
    ...overrides,
  };
}

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); },
  };
}

test("workflow snapshots validate partial tool progress and preserve started call IDs across reload", async () => {
  const state = sanitizeAIWorkflowState(pendingWorkflowState());
  assert.ok(state);
  assert.equal(state.resumePendingHandoff, true);
  assert.deepEqual(state.clientToolResults.map(result => result.id), ["client-call-1"]);
  assert.deepEqual(state.startedClientToolCallIds, ["client-call-1", "client-call-2"]);
  assert.equal(state.continuation[0].reasoning_envelope, "v1.BAZAARLINK_API_KEY.0123456789abcdef01234567.0123456789abcdef0123456789abcdef");
  assert.equal(state.continuation[0].reasoning_details, undefined);
  assert.equal(state.continuation[0]._reasoningProviderKey, undefined);
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE PROVIDER REASONING MUST NOT BE STORED/);

  const temporary = serializeTemporaryConversation([
    { id: "user-task", role: "user", content: "Inspect the workspace." },
    { id: "assistant-task", role: "assistant", content: "The first command completed.", interrupted: true, workflowState: state },
  ]);
  const restored = restoreTemporaryConversation(temporary);
  assert.equal(restored[1].workflowState.resumePendingHandoff, true);
  assert.deepEqual(restored[1].workflowState.startedClientToolCallIds, ["client-call-1", "client-call-2"]);
  assert.deepEqual(restored[1].workflowState.clientToolResults.map(result => result.id), ["client-call-1"]);
  assert.equal(restored[1].workflowState.continuation[0].reasoning_envelope, state.continuation[0].reasoning_envelope);
  assert.doesNotMatch(temporary, /PRIVATE PROVIDER REASONING MUST NOT BE STORED/);

  const store = createBrowserChatStore({ indexedDBImpl: null, storage: memoryStorage() });
  const chat = createChatRecord("workflow-owner", { id: "workflow-chat" });
  chat.messages = [
    { id: "user-task", role: "user", content: "Inspect the workspace." },
    { id: "assistant-task", role: "assistant", content: "The first command completed.", interrupted: true, workflowState: state },
  ];
  await store.save(chat);
  const saved = await store.get("workflow-owner", chat.id);
  assert.equal(saved.messages[1].workflowState.resumePendingHandoff, true);
  assert.deepEqual(saved.messages[1].workflowState.startedClientToolCallIds, ["client-call-1", "client-call-2"]);
  assert.equal(saved.messages[1].workflowState.continuation[0].reasoning_envelope, state.continuation[0].reasoning_envelope);
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE PROVIDER REASONING MUST NOT BE STORED/);
});

test("provider failures leave completed browser handoffs resumable after reload without replaying side effects", () => {
  const state = sanitizeAIWorkflowState(pendingWorkflowState({
    calls: [{ id: 1, callId: "client-call-1", name: "run_virtual_cli", args: { command: "pwd" } }],
    clientToolResults: [{ id: "client-call-1", name: "run_virtual_cli", ok: true, content: "Workspace root", summary: "Complete" }],
    startedClientToolCallIds: ["client-call-1"],
    resumePendingHandoff: false,
  }));
  assert.ok(state);
  const stored = serializeTemporaryConversation([
    { id: "user-create", role: "user", content: "Create a file in my browser workspace." },
    { id: "assistant-failed", role: "assistant", content: "", interrupted: true, workflowState: state },
  ]);
  const restored = restoreTemporaryConversation(stored);
  const task = findLatestInterruptedTask(restored);
  assert.equal(task.assistantMessage.id, "assistant-failed");
  assert.deepEqual(task.assistantMessage.workflowState.clientToolResults.map(result => result.id), ["client-call-1"]);
  assert.equal(task.assistantMessage.workflowState.resumePendingHandoff, false);
  const history = buildContinuationHistory(restored, task, "Continue");
  assert.match(history.at(-1).content, /Create a file in my browser workspace/);
  assert.match(history.at(-1).content, /Continue the most recent task/);

  const page = readFileSync(new URL("../cloudflare-pages/src/shared/TempAIChatPage.jsx", import.meta.url), "utf8");
  const requestStart = page.indexOf("async function requestAssistant(");
  const failureStart = page.indexOf("if (activeRequestRef.current?.abort !== abort) return false;", requestStart);
  const failureEnd = page.indexOf("} finally {", failureStart);
  const failureFlow = page.slice(failureStart, failureEnd);
  assert.match(failureFlow, /interrupted: true/);
  assert.match(failureFlow, /workflowState \? \{ workflowState \} : \{\}/);
  assert.match(failureFlow, /Completed browser-tool results are saved; continue to resume the task without repeating them/);
  assert.match(page, /retryActionLabel = retryRequest\?\.workflowState\?\.clientToolResults\?\.length \? "Continue" : "Retry"/);

  const streamErrorStart = page.indexOf('} else if (event.type === "error") {');
  const streamErrorEnd = page.indexOf('} else if (event.type === "done") {', streamErrorStart);
  const streamErrorHandler = page.slice(streamErrorStart, streamErrorEnd);
  assert.ok(streamErrorStart >= 0 && streamErrorEnd > streamErrorStart);
  assert.match(streamErrorHandler, /streamError = aiStreamErrorMessage\(event\)/);
  assert.doesNotMatch(streamErrorHandler, /reportClientIssue/);
  assert.doesNotMatch(page, /reportClientIssue\("ai_chat", "service_unavailable"\)/, "one request-level provider failure must not permanently disable new chat or memory writes");
  assert.match(page, /getClientIssuesSnapshot\(\)\.some\(issue => issue\.id === "ai_chat:service_unavailable" && issue\.status === "active"\)/, "retry checks the issue feed after synchronously clearing a stale outage flag");
  assert.match(page, /onRetry=\{\(\) => \{\s*clearClientIssue\("ai_chat", "service_unavailable"\);\s*if \(retryRequest\) retryLastRequestRef\.current\?\.\(\);\s*else setError\(""\);\s*\}\}/);
  assert.doesNotMatch(page, /clearClientIssue\("ai_chat", "service_unavailable"\); location\.reload\(\)/);
});

test("workflow snapshots reject mismatched, duplicate, incomplete, and oversized recovery state", () => {
  assert.equal(sanitizeAIWorkflowState(pendingWorkflowState({
    clientToolResults: [{ id: "unknown-call", name: "run_virtual_cli", ok: true, content: "fake", summary: "fake" }],
  })), null);
  assert.equal(sanitizeAIWorkflowState(pendingWorkflowState({ startedClientToolCallIds: ["client-call-1", "client-call-1"] })), null);
  assert.equal(sanitizeAIWorkflowState(pendingWorkflowState({ startedClientToolCallIds: ["unknown-call"] })), null);
  assert.equal(sanitizeAIWorkflowState(pendingWorkflowState({ resumePendingHandoff: false })), null);

  const malformedEnvelope = pendingWorkflowState();
  malformedEnvelope.continuation[0].reasoning_envelope = "v1.BAZAARLINK_API_KEY.not-hex.not-ciphertext";
  const sanitizedMalformedEnvelope = sanitizeAIWorkflowState(malformedEnvelope);
  assert.ok(sanitizedMalformedEnvelope);
  assert.equal(sanitizedMalformedEnvelope.continuation[0].reasoning_envelope, undefined);
  assert.equal(sanitizedMalformedEnvelope.continuation[0].reasoning_details, undefined);
  assert.equal(sanitizedMalformedEnvelope.continuation[0]._reasoningProviderKey, undefined);

  const oversized = {
    continuation: Array.from({ length: 4 }, (_, index) => ({ role: "assistant", content: `${index}${"x".repeat(99_999)}` })),
    calls: [], clientToolResults: [], startedClientToolCallIds: [], resumePendingHandoff: false,
  };
  assert.ok(JSON.stringify(oversized).length > MAX_AI_WORKFLOW_STATE_CHARS);
  assert.equal(sanitizeAIWorkflowState(oversized), null);
});

test("stop, pagehide, and reload recovery persist completed results and never replay a started call", () => {
  const page = readFileSync(new URL("../cloudflare-pages/src/shared/TempAIChatPage.jsx", import.meta.url), "utf8");
  assert.match(page, /window\.addEventListener\("pagehide", endTemporaryPage\)/);
  assert.match(page, /workflowState: active\.workflowState \|\| resumeAssistant\.workflowState/);
  assert.match(page, /const workflowState = sanitizeAIWorkflowState\(active\.workflowState \|\| stoppedAssistant\.workflowState\)/);
  assert.match(page, /if \(priorResults\.has\(callId\)\) return priorResults\.get\(callId\)/);
  assert.match(page, /if \(startedClientToolCallIds\.includes\(callId\)\)[\s\S]*?not repeated to avoid duplicating side effects/);
  assert.match(page, /startedClientToolCallIds = \[\.\.\.startedClientToolCallIds, callId\];\s*await persistWorkflowState\(\);\s*const result = await runClientToolCall\(call\)/);
  assert.match(page, /clientToolResults = \[\.\.\.clientToolResults\.filter\(item => item\.id !== result\.id\), result\];\s*await persistWorkflowState\(\)/);
});

test("unrelated messages stay fresh even when a prior assistant reply is interrupted", () => {
  const taskRequest = "Prepare a detailed quarterly report.";
  const conversation = [
    { id: "user-report", role: "user", content: taskRequest },
    { id: "assistant-report", role: "assistant", content: "The summary is ready.", interrupted: true },
  ];
  const interruptedTask = findLatestInterruptedTask(conversation);
  assert.equal(interruptedTask.userMessage.content, taskRequest);
  assert.equal(findExplicitContinuationTask(conversation, "Givevnews"), null);
  assert.equal(explicitResumeTaskRequest("Givevnews", taskRequest), "");

  const explicitTask = findExplicitContinuationTask(conversation, "Continue");
  assert.equal(explicitTask.userMessage.content, taskRequest);
  assert.equal(explicitResumeTaskRequest("Continue", taskRequest), taskRequest);
  assert.equal(findExplicitContinuationTask(conversation, "Continue", true), null, "an image request is a fresh task, not an implicit continuation");

  const page = readFileSync(new URL("../cloudflare-pages/src/shared/TempAIChatPage.jsx", import.meta.url), "utf8");
  assert.match(page, /findExplicitContinuationTask\(previousMessages, content, Boolean\(selectedImage\)\)/);
  assert.match(page, /explicitResumeTaskRequest\(currentUserRequest, options\.resumeTaskRequest\)/);
  assert.match(page, /\.\.\.\(resumeTaskRequest \? \{ resumeTaskRequest \} : \{\}\)/, "the request body must omit an empty or stale resume target");
});

test("continuation targets only the latest interrupted task and keeps its exact delivered progress", () => {
  assert.equal(isContinuationRequest("Continue"), true);
  assert.equal(isContinuationRequest("Please pick up where you left off."), true);
  assert.equal(isContinuationRequest("Continue the report with a new budget section"), false);

  const olderInterrupted = [
    { id: "user-old", role: "user", content: "Create an old report." },
    { id: "assistant-old", role: "assistant", content: "Old report stopped halfway.", interrupted: true },
    { id: "user-new", role: "user", content: "What is the capital of India?" },
    { id: "assistant-new", role: "assistant", content: "New Delhi." },
  ];
  assert.equal(findLatestInterruptedTask(olderInterrupted), null, "a later completed task must not revive a stale interrupted workflow");
  assert.equal(findLatestConversationTask(olderInterrupted).assistantMessage.id, "assistant-new");

  const resumable = [
    { id: "user-report", role: "user", content: "Prepare a detailed quarterly report." },
    { id: "assistant-first", role: "assistant", content: "The summary and first chart are ready.", interrupted: true },
    { id: "user-continue", role: "user", content: "Continue" },
    { id: "assistant-resume", role: "assistant", content: "The remaining sections are being assembled.", interrupted: true },
  ];
  const task = findLatestInterruptedTask(resumable);
  assert.equal(task.assistantMessage.id, "assistant-resume");
  const history = buildContinuationHistory(resumable, task, "Continue");
  assert.ok(history.some(message => message.role === "user" && message.content.includes("Prepare a detailed quarterly report.")));
  assert.ok(history.some(message => message.role === "assistant" && message.content.includes("remaining sections are being assembled")));
  assert.ok(history.at(-1).role === "user" && history.at(-1).content.includes("Continue the most recent task"));
  assert.equal(history.slice(0, -1).some(message => message.role === "user" && isContinuationRequest(message.content)), false, "old Continue turns are removed from prior task intent");
  assert.equal(history.some(message => message.content.includes("Create an old report")), false);
});
