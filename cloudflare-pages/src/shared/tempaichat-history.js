import { sanitizeAIWorkflowState } from "./nish-ai-workflow-state.js";
import { normalizeAIDatabaseDownloadCards } from "./nish-ai-database-client.js";
import { normalizeServerStoredPdfArtifact } from "./nish-ai-chat-artifacts.js";

const MAX_HISTORY_MESSAGES = 64;
const MAX_HISTORY_MESSAGE_CHARS = 8_000;
const MAX_HISTORY_CONTEXT_CHARS = 80_000;
const MAX_SESSION_MESSAGES = 200;
const MAX_SESSION_MESSAGE_CHARS = 18_000;
const MAX_SESSION_STORAGE_CHARS = 3_600_000;
const SESSION_STORAGE_PREFIX = "nish-tempaichat-session-v1";
const TOOL_NAMES = new Set([
  "search_web", "calculate", "convert_units", "get_current_time", "create_text_file",
  "create_pdf_file", "create_json_file", "create_csv_file", "create_svg_image",
  "deep_scrape", "bulk_links", "html_sandbox", "python_runner", "js_worker",
  "image_ocr", "image_convert", "qr", "chart", "mermaid", "zip", "pdf", "youtube", "wiki",
  "weather", "currency", "game_lookup", "tts", "set_chat_title", "run_virtual_cli",
  "verify_output", "queue_agent_steps", "pin_files_to_context",
]);
const STORED_ARTIFACT_TYPES = new Set([
  "application/pdf", "image/svg+xml", "text/plain", "text/markdown", "application/json", "text/html", "text/csv;charset=utf-8",
  "text/css", "text/javascript", "text/x-typescript", "text/jsx", "text/tsx", "application/xml", "text/yaml", "application/toml",
  "text/x-python", "text/x-java", "application/sql", "text/x-shellscript", "text/x-go", "text/x-rust", "text/x-c", "text/x-c++src",
  "image/png", "image/jpeg", "image/webp", "application/zip",
]);

function safeSearchResults(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 6).flatMap(result => {
    if (!result || typeof result !== "object") return [];
    let url;
    try { url = new URL(String(result.url || "")); } catch { return []; }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 2_000) return [];
    const title = String(result.title || "").trim().slice(0, 240);
    if (!title) return [];
    const publishedAt = typeof result.publishedAt === "string" && Number.isFinite(Date.parse(result.publishedAt))
      ? result.publishedAt.slice(0, 32)
      : "";
    return [{
      title,
      url: url.href,
      snippet: typeof result.snippet === "string" ? result.snippet.slice(0, 420) : "",
      ...(typeof result.source === "string" ? { source: result.source.slice(0, 100) } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    }];
  });
}

function safeToolUsage(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(-80).flatMap((tool, index) => {
    if (!tool || typeof tool !== "object" || !TOOL_NAMES.has(tool.name)) return [];
    const id = String(tool.key || tool.id || index).slice(0, 160);
    const state = ["running", "complete", "failed"].includes(tool.state) ? tool.state : "complete";
    return [{
      key: id,
      name: tool.name,
      state,
      summary: typeof tool.summary === "string" ? tool.summary.slice(0, 120) : "",
      ...(typeof tool.query === "string" ? { query: tool.query.slice(0, 240) } : {}),
      ...(tool.name === "search_web" ? { results: safeSearchResults(tool.results) } : {}),
    }];
  });
}

function safeStoredArtifacts(value, expired = false) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).flatMap((artifact, index) => {
    if (!artifact || typeof artifact !== "object") return [];
    const filename = String(artifact.filename || "").trim().slice(0, 180);
    const mediaType = String(artifact.mediaType || "").trim().slice(0, 80);
    if (!filename || !STORED_ARTIFACT_TYPES.has(mediaType)) return [];
    const serverPdf = normalizeServerStoredPdfArtifact(artifact);
    if (serverPdf) return [serverPdf];
    return [{
      id: String(artifact.id || `expired-${index}`).slice(0, 160),
      filename,
      mediaType,
      expired: expired || artifact.expired === true,
    }];
  });
}

export function getTemporarySessionKey(account) {
  const accountId = String(account?.id ?? account?.username ?? "").trim();
  return accountId ? `${SESSION_STORAGE_PREFIX}:${encodeURIComponent(accountId)}` : "";
}

export function serializeTemporaryConversation(conversation, { interruptedAssistantId = "" } = {}) {
  let stored = (Array.isArray(conversation) ? conversation : []).slice(-MAX_SESSION_MESSAGES).flatMap((message, index) => {
    if (!message || !["user", "assistant"].includes(message.role)) return [];
    const content = typeof message.content === "string" ? message.content.slice(-MAX_SESSION_MESSAGE_CHARS) : "";
    let toolUsage = message.role === "assistant" ? safeToolUsage(message.toolUsage) : [];
    const artifacts = message.role === "assistant" ? safeStoredArtifacts(message.artifacts, true) : [];
    const databaseFileCards = message.role === "assistant" ? normalizeAIDatabaseDownloadCards(message.databaseFileCards) : [];
    const workflowState = message.role === "assistant" ? sanitizeAIWorkflowState(message.workflowState) : null;
    const id = String(message.id || `restored-${index}`).slice(0, 160);
    const interrupted = Boolean(message.interrupted || id === String(interruptedAssistantId));
    if (interrupted) toolUsage = toolUsage.map(tool => tool.state === "running" ? { ...tool, state: "failed", summary: "Response interrupted" } : tool);
    if (message.role === "assistant" && !content.trim() && !toolUsage.length && !artifacts.length && !databaseFileCards.length && !workflowState && !interrupted && message.incomplete !== true && !(typeof message.visionDescription === "string" && message.visionDescription.trim())) return [];
    return [{
      id,
      role: message.role,
      content,
      ...(message.superseded ? { superseded: true } : {}),
      ...(message.clientToolResult === true ? { clientToolResult: true } : {}),
      ...(typeof message.regeneratedFrom === "string" ? { regeneratedFrom: message.regeneratedFrom.slice(0, 160) } : {}),
      ...(message.role === "assistant" && typeof message.visionDescription === "string" && message.visionDescription.trim() ? { visionDescription: message.visionDescription.slice(0, 12_000) } : {}),
      ...(interrupted ? { interrupted: true } : {}),
      ...(message.incomplete === true ? { incomplete: true, incompleteReason: message.incompleteReason === "text_file" ? "text_file" : "output_limit" } : {}),
      ...(workflowState ? { workflowState } : {}),
      ...(toolUsage.length ? { toolUsage } : {}),
      ...(artifacts.length ? { artifacts } : {}),
      ...(databaseFileCards.length ? { databaseFileCards } : {}),
    }];
  });
  let serialized = JSON.stringify(stored);
  while (stored.length > 1 && serialized.length > MAX_SESSION_STORAGE_CHARS) {
    stored = stored.slice(1);
    serialized = JSON.stringify(stored);
  }
  return serialized;
}

export function restoreTemporaryConversation(serialized) {
  let value;
  try { value = JSON.parse(String(serialized || "")); } catch { return []; }
  if (!Array.isArray(value)) return [];
  return value.slice(-MAX_SESSION_MESSAGES).flatMap((message, index) => {
    if (!message || !["user", "assistant"].includes(message.role)) return [];
    const content = typeof message.content === "string" ? message.content.slice(-MAX_SESSION_MESSAGE_CHARS) : "";
    const toolUsage = message.role === "assistant"
      ? safeToolUsage(message.toolUsage).map(tool => tool.state === "running" ? { ...tool, state: "failed", summary: "Response interrupted" } : tool)
      : [];
    const artifacts = message.role === "assistant" ? safeStoredArtifacts(message.artifacts, true) : [];
    const databaseFileCards = message.role === "assistant" ? normalizeAIDatabaseDownloadCards(message.databaseFileCards) : [];
    const workflowState = message.role === "assistant" ? sanitizeAIWorkflowState(message.workflowState) : null;
    if (message.role === "assistant" && !content.trim() && !toolUsage.length && !artifacts.length && !databaseFileCards.length && !workflowState && message.interrupted !== true && message.incomplete !== true && !(typeof message.visionDescription === "string" && message.visionDescription.trim())) return [];
    return [{
      id: String(message.id || `restored-${index}`).slice(0, 160),
      role: message.role,
      content,
      ...(message.superseded === true ? { superseded: true } : {}),
      ...(message.clientToolResult === true ? { clientToolResult: true } : {}),
      ...(typeof message.regeneratedFrom === "string" ? { regeneratedFrom: message.regeneratedFrom.slice(0, 160) } : {}),
      ...(message.role === "assistant" && typeof message.visionDescription === "string" && message.visionDescription.trim() ? { visionDescription: message.visionDescription.slice(0, 12_000) } : {}),
      ...(message.interrupted === true ? { interrupted: true } : {}),
      ...(message.incomplete === true ? { incomplete: true, incompleteReason: message.incompleteReason === "text_file" ? "text_file" : "output_limit" } : {}),
      ...(workflowState ? { workflowState } : {}),
      ...(toolUsage.length ? { toolUsage } : {}),
      ...(artifacts.length ? { artifacts } : {}),
      ...(databaseFileCards.length ? { databaseFileCards } : {}),
    }];
  });
}

export function buildConversationContext(conversation) {
  const source = Array.isArray(conversation) ? conversation : [];
  const normalized = [];
  for (let sourceIndex = 0; sourceIndex < source.length; sourceIndex++) {
    const message = source[sourceIndex];
    if (!message || message.superseded || !["user", "assistant"].includes(message.role)) continue;
    const rawContent = String(message.content || "").trim();
    if (!rawContent) continue;
    const content = rawContent.length > MAX_HISTORY_MESSAGE_CHARS
      ? rawContent.slice(-MAX_HISTORY_MESSAGE_CHARS)
      : rawContent;
    const entry = { role: message.role, content, sourceStart: sourceIndex, sourceEnd: sourceIndex + 1 };
    const previous = normalized.at(-1);
    if (previous?.role === entry.role) {
      if (entry.role === "user") previous.content = `${previous.content}\n\n${entry.content}`.slice(-MAX_HISTORY_MESSAGE_CHARS);
      else previous.content = entry.content;
      previous.sourceEnd = entry.sourceEnd;
    } else normalized.push(entry);
  }
  while (normalized[0]?.role === "assistant") normalized.shift();

  let recent = normalized.slice(-(MAX_HISTORY_MESSAGES - 1));
  while (recent[0]?.role === "assistant") recent.shift();
  while (recent.length > 1 && recent.reduce((total, message) => total + message.content.length, 0) > MAX_HISTORY_CONTEXT_CHARS) {
    recent.shift();
    while (recent[0]?.role === "assistant") recent.shift();
  }
  return {
    messages: recent.map(({ role, content }) => ({ role, content })),
    historyStart: recent[0]?.sourceStart ?? source.length,
  };
}

export function buildConversationHistory(conversation) {
  return buildConversationContext(conversation).messages;
}

const CONTINUATION_REQUEST = /^(?:please\s+)?(?:continue|keep\s+going|go\s+on|resume|finish(?:\s+(?:it|this|that|the\s+(?:task|answer|reply)))?|pick\s+up(?:\s+where\s+you\s+left\s+off)?)(?:\s+(?:from\s+where\s+you\s+left\s+off|the\s+latest\s+(?:task|one)|the\s+last\s+task))?$/i;

export function isContinuationRequest(value) {
  const text = String(value || "").trim().replace(/^[.!?…\s]+|[.!?…\s]+$/g, "").replace(/\s+/g, " ");
  return text.length > 0 && text.length <= 120 && CONTINUATION_REQUEST.test(text);
}

function isGeneratedContinuationPrompt(value) {
  const text = String(value || "").trim();
  return text.startsWith("Continue the most recent task in this conversation.")
    && text.includes("\n\nLatest user request:")
    && text.includes("\n\nThe user's continuation message was:");
}

function listConversationTasks(conversation) {
  const source = Array.isArray(conversation) ? conversation : [];
  const userIndexes = [];
  for (let index = 0; index < source.length; index++) {
    const message = source[index];
    if (message?.role === "user" && message.superseded !== true && !isContinuationRequest(message.content)) userIndexes.push(index);
  }
  return userIndexes.map((userIndex, taskIndex) => {
    const nextUserIndex = userIndexes[taskIndex + 1] ?? source.length;
    let assistantIndex = -1;
    for (let index = userIndex + 1; index < nextUserIndex; index++) {
      if (source[index]?.role === "assistant" && source[index].superseded !== true && source[index].clientToolResult !== true) assistantIndex = index;
    }
    return { userIndex, assistantIndex, userMessage: source[userIndex], assistantMessage: assistantIndex >= 0 ? source[assistantIndex] : null };
  });
}

export function findLatestConversationTask(conversation) {
  return listConversationTasks(conversation).at(-1) || null;
}

export function findLatestInterruptedTask(conversation) {
  const task = findLatestConversationTask(conversation);
  const assistantMessage = task?.assistantMessage;
  return assistantMessage && (assistantMessage.incomplete === true || assistantMessage.interrupted === true) ? task : null;
}

export function findExplicitContinuationTask(conversation, userPrompt, hasImage = false) {
  if (hasImage || !isContinuationRequest(userPrompt)) return null;
  return findLatestInterruptedTask(conversation);
}

export function explicitResumeTaskRequest(currentUserRequest, resumeTaskRequest) {
  if (!isContinuationRequest(currentUserRequest)) return "";
  return String(resumeTaskRequest || "").trim().slice(0, 8_000);
}

export function buildContinuationPrompt(taskMessage, progressMessage, userPrompt = "Continue") {
  const task = String(taskMessage || "").trim().slice(0, 2_800);
  const progress = String(progressMessage || "").trim().slice(-2_800);
  return [
    "Continue the most recent task in this conversation. Do not resume an older or unrelated request, even if it remains visible in the chat history.",
    `Latest user request: ${task || "Use the latest user request above."}`,
    progress ? `Progress already delivered: ${progress}` : "The last response did not leave a complete user-facing result.",
    `The user's continuation message was: ${String(userPrompt || "Continue").trim().slice(0, 120)}`,
    "Resume from the exact stopping point, retain completed tool work, do not repeat completed output, and finish only this latest request. If it already succeeded, provide the missing direct completion; do not create an unrelated artifact.",
  ].join("\n\n").slice(0, MAX_HISTORY_MESSAGE_CHARS);
}

export function buildContinuationHistory(conversation, task, userPrompt = "Continue") {
  const source = Array.isArray(conversation) ? conversation : [];
  if (!task || !Number.isSafeInteger(task.userIndex) || task.userIndex < 0) return buildConversationHistory(source);
  const end = Number.isSafeInteger(task.assistantIndex) && task.assistantIndex >= 0 ? task.assistantIndex : source.length;
  // Continuation messages are control signals, not new task intent. Keeping a
  // stale "Continue" user turn here makes the server treat it as the prior task
  // and reject an otherwise valid resume target.
  const historySource = source.slice(0, end).filter((message, index) => {
    if (index === task.userIndex || message?.role !== "user") return true;
    return !isContinuationRequest(message.content) && !isGeneratedContinuationPrompt(message.content);
  });
  const history = buildConversationHistory(historySource);
  const progress = String(task.assistantMessage?.content || "").trim();
  if (progress) {
    if (history.at(-1)?.role === "user") history.push({ role: "assistant", content: progress.slice(-MAX_HISTORY_MESSAGE_CHARS) });
    else if (history.at(-1)?.role === "assistant" && !history.at(-1).content.includes(progress)) {
      history[history.length - 1] = { ...history.at(-1), content: `${history.at(-1).content}\n\n${progress}`.slice(-MAX_HISTORY_MESSAGE_CHARS) };
    }
  }
  const prompt = buildContinuationPrompt(task.userMessage?.content, progress, userPrompt);
  if (history.at(-1)?.role === "assistant") history.push({ role: "user", content: prompt });
  else if (history.at(-1)?.role === "user") history[history.length - 1] = { role: "user", content: prompt };
  else history.push({ role: "user", content: prompt });
  return buildConversationHistory(history);
}
