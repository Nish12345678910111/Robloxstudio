const MAX_HISTORY_MESSAGES = 64;
const MAX_HISTORY_MESSAGE_CHARS = 8_000;
const MAX_HISTORY_CONTEXT_CHARS = 52_000;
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
      ...(typeof result.provider === "string" ? { provider: result.provider.slice(0, 40) } : {}),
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
    const id = String(message.id || `restored-${index}`).slice(0, 160);
    const interrupted = Boolean(message.interrupted || id === String(interruptedAssistantId));
    if (interrupted) toolUsage = toolUsage.map(tool => tool.state === "running" ? { ...tool, state: "failed", summary: "Response interrupted" } : tool);
    if (message.role === "assistant" && !content.trim() && !toolUsage.length && !artifacts.length && !interrupted && message.incomplete !== true && !(typeof message.visionDescription === "string" && message.visionDescription.trim())) return [];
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
      ...(toolUsage.length ? { toolUsage } : {}),
      ...(artifacts.length ? { artifacts } : {}),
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
    if (message.role === "assistant" && !content.trim() && !toolUsage.length && !artifacts.length && message.interrupted !== true && message.incomplete !== true && !(typeof message.visionDescription === "string" && message.visionDescription.trim())) return [];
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
      ...(toolUsage.length ? { toolUsage } : {}),
      ...(artifacts.length ? { artifacts } : {}),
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
