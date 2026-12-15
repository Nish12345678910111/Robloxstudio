export const MAX_AI_WORKFLOW_STATE_CHARS = 360_000;
const MAX_WORKFLOW_MESSAGES = 64;
const MAX_WORKFLOW_CALLS = 20;
const MAX_WORKFLOW_ARGUMENT_CHARS = 48_000;
const MAX_WORKFLOW_TOOL_RESULT_CHARS = 8_000;

function cleanText(value, limit) {
  return typeof value === "string" && value.length <= limit ? value : null;
}

function safeReasoningFields(item) {
  const fields = {};
  if (Array.isArray(item.reasoning_details)) {
    try {
      const details = JSON.parse(JSON.stringify(item.reasoning_details.slice(0, 32)));
      const serialized = JSON.stringify(details);
      if (serialized.length <= 16_000 && details.every(detail => detail && typeof detail === "object" && !Array.isArray(detail) && typeof detail.type === "string" && detail.type.trim())) {
        fields.reasoning_details = details;
      }
    } catch {}
  }
  const providerKey = cleanText(item._reasoningProviderKey, 64);
  if (providerKey && /^[A-Za-z0-9_-]+$/.test(providerKey)) fields._reasoningProviderKey = providerKey;
  return fields;
}

function cleanContinuationMessage(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  if (item.role === "assistant" && Array.isArray(item.tool_calls)) {
    if (!item.tool_calls.length || item.tool_calls.length > MAX_WORKFLOW_CALLS || (item.content !== null && item.content !== undefined && item.content !== "")) return null;
    const toolCalls = [];
    for (const call of item.tool_calls) {
      const id = cleanText(call?.id, 120);
      const name = cleanText(call?.function?.name, 80);
      const args = cleanText(call?.function?.arguments, MAX_WORKFLOW_ARGUMENT_CHARS);
      if (!id || !name || !args) return null;
      try {
        const parsed = JSON.parse(args);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      } catch { return null; }
      toolCalls.push({ id, type: "function", function: { name, arguments: args } });
    }
    return { role: "assistant", content: null, tool_calls: toolCalls, ...safeReasoningFields(item) };
  }
  if (item.role === "assistant") {
    const content = cleanText(item.content, 100_000);
    return content === null ? null : { role: "assistant", content, ...safeReasoningFields(item) };
  }
  if (item.role === "user") {
    const content = cleanText(item.content, 8_000);
    return content === null || !content.trim() ? null : { role: "user", content };
  }
  if (item.role === "tool") {
    const toolCallId = cleanText(item.tool_call_id, 120);
    const content = cleanText(item.content, MAX_WORKFLOW_TOOL_RESULT_CHARS);
    return !toolCallId || content === null ? null : { role: "tool", tool_call_id: toolCallId, content };
  }
  return null;
}

function cleanPendingCall(call) {
  if (!call || typeof call !== "object" || Array.isArray(call)) return null;
  const id = Number(call.id);
  const callId = cleanText(call.callId, 120);
  const name = cleanText(call.name, 80);
  if (!Number.isSafeInteger(id) || id < 1 || !callId || !/^[A-Za-z0-9_-]{1,120}$/.test(callId) || !name || !call.args || typeof call.args !== "object" || Array.isArray(call.args)) return null;
  try {
    const args = JSON.parse(JSON.stringify(call.args));
    if (JSON.stringify(args).length > MAX_WORKFLOW_ARGUMENT_CHARS) return null;
    return { id, callId, name, args };
  } catch { return null; }
}

function cleanClientResult(result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  const id = cleanText(result.id, 120);
  const name = cleanText(result.name, 80);
  if (!id || !/^[A-Za-z0-9_-]{1,120}$/.test(id) || !name || typeof result.ok !== "boolean") return null;
  const content = cleanText(result.content ?? "", 7_500);
  const summary = cleanText(result.summary ?? "", 120);
  const error = result.error === undefined ? undefined : cleanText(result.error, 1_000);
  const stderr = result.stderr === undefined ? undefined : cleanText(result.stderr, 2_400);
  const hint = result.hint === undefined ? undefined : cleanText(result.hint, 600);
  if (content === null || summary === null || error === null && result.error !== undefined || stderr === null && result.stderr !== undefined || hint === null && result.hint !== undefined) return null;
  const artifacts = [];
  for (const artifact of (Array.isArray(result.artifacts) ? result.artifacts : []).slice(0, 8)) {
    if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) continue;
    const filename = cleanText(artifact.filename, 120);
    const mediaType = cleanText(artifact.mediaType, 80);
    const size = Number(artifact.size);
    if (!filename || !mediaType) continue;
    artifacts.push({ filename, mediaType, ...(Number.isFinite(size) && size >= 0 ? { size: Math.min(size, 20_000_000) } : {}) });
  }
  return {
    id,
    name,
    ok: result.ok,
    content,
    summary,
    ...(error !== undefined ? { error } : {}),
    ...(stderr !== undefined ? { stderr } : {}),
    ...(hint !== undefined ? { hint } : {}),
    ...(artifacts.length ? { artifacts } : {}),
  };
}

export function sanitizeAIWorkflowState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  try {
    if (!Array.isArray(value.continuation) || value.continuation.length > MAX_WORKFLOW_MESSAGES) return null;
    const continuation = value.continuation.map(cleanContinuationMessage);
    if (continuation.some(item => item === null)) return null;
    const calls = Array.isArray(value.calls) ? value.calls : [];
    const results = Array.isArray(value.clientToolResults) ? value.clientToolResults : [];
    if (calls.length > MAX_WORKFLOW_CALLS || results.length > MAX_WORKFLOW_CALLS) return null;
    const cleanCalls = calls.map(cleanPendingCall);
    const cleanResults = results.map(cleanClientResult);
    if (cleanCalls.some(item => item === null) || cleanResults.some(item => item === null)) return null;
    const byId = new Map(cleanCalls.map(call => [call.callId, call]));
    if (byId.size !== cleanCalls.length || cleanResults.some(result => byId.get(result.id)?.name !== result.name)) return null;
    const resultIds = new Set(cleanResults.map(result => result.id));
    if (resultIds.size !== cleanResults.length) return null;
    const rawStartedIds = value.startedClientToolCallIds === undefined ? cleanResults.map(result => result.id) : value.startedClientToolCallIds;
    if (!Array.isArray(rawStartedIds) || rawStartedIds.length > MAX_WORKFLOW_CALLS) return null;
    const startedClientToolCallIds = rawStartedIds.map(id => cleanText(id, 120));
    if (startedClientToolCallIds.some(id => !id || !/^[A-Za-z0-9_-]{1,120}$/.test(id) || !byId.has(id))
      || new Set(startedClientToolCallIds).size !== startedClientToolCallIds.length
      || cleanResults.some(result => !startedClientToolCallIds.includes(result.id))) return null;
    const resumePendingHandoff = value.resumePendingHandoff === true;
    if (resumePendingHandoff && !cleanCalls.length) return null;
    if (!resumePendingHandoff && cleanCalls.length && cleanResults.length !== cleanCalls.length) return null;
    const state = {
      continuation,
      calls: cleanCalls,
      clientToolResults: cleanResults,
      startedClientToolCallIds,
      resumePendingHandoff,
    };
    const serialized = JSON.stringify(state);
    if (serialized.length > MAX_AI_WORKFLOW_STATE_CHARS) return null;
    return JSON.parse(serialized);
  } catch { return null; }
}
