import { createHash } from "node:crypto";
import {
  AI_FILE_CONTEXT_CHARS,
  AI_FILE_MAX_BYTES,
  aiFileCapability,
  aiFileContextText,
  aiFileMediaType,
  aiFileSafeFilename,
  extractAIFileText,
  normalizeAIFileExtension,
} from "./ai-file-extract.js";
import { json, readLimitedBody } from "./http.js";
import { matchesBearerToken } from "./tempaichat-auth.js";
import { callNishAIFromTelegram, describeTelegramImage } from "./telegram-ai-client.js";
import { MAX_VISION_IMAGE_BYTES, clipVisionDescription, validateVisionInput } from "./vision-image.js";

const TELEGRAM_API_ORIGIN = "https://api.telegram.org";
const TELEGRAM_FILE_ORIGIN = "https://api.telegram.org/file";
const TELEGRAM_UPDATE_MAX_BYTES = 128 * 1024;
const TELEGRAM_API_RESPONSE_MAX_BYTES = 64 * 1024;
const TELEGRAM_DOWNLOAD_TIMEOUT_MS = 20_000;
const TELEGRAM_API_TIMEOUT_MS = 12_000;
const AI_REQUEST_TIMEOUT_MS = 260_000;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_PER_CONVERSATION = 8;
const CONVERSATION_TTL_MS = 30 * 60_000;
const MAX_CONVERSATIONS = 500;
const MAX_OUTCOMES = 2_000;
const DONE_UPDATE_TTL_MS = 24 * 60 * 60_000;
const PENDING_UPDATE_TTL_MS = 10 * 60_000;
const MAX_HISTORY_MESSAGES = 20;
const MAX_HISTORY_TOTAL_CHARS = 40_000;
const MAX_HISTORY_MESSAGE_CHARS = 8_000;
const MAX_STORED_ATTACHMENTS = 8;
const MAX_STORED_ATTACHMENT_CHARS = 24_000;
const MAX_STORED_VISION_DESCRIPTIONS = 4;
const TELEGRAM_TEXT_LIMIT = 3_500;
const MAX_TELEGRAM_REPLY_CHARS = 24_000;
const ALLOWED_ATTACHMENT_MEDIA_TYPES = new Set([
  "text/plain", "text/markdown", "text/csv", "text/tab-separated-values", "text/html", "text/css", "text/javascript", "text/xml", "text/yaml", "text/x-yaml", "text/x-python", "text/x-shellscript", "text/x-java", "text/x-go", "text/x-rust", "text/x-c", "text/x-c++src",
  "application/json", "application/xml", "application/javascript", "application/yaml", "application/x-yaml", "application/toml", "application/sql",
  "application/pdf", "application/rtf", "text/rtf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "application/vnd.oasis.opendocument.text", "application/vnd.oasis.opendocument.spreadsheet", "application/vnd.oasis.opendocument.presentation",
  "image/svg+xml", "image/png", "image/jpeg", "image/webp", "image/gif", "image/tiff", "image/bmp", "image/heic", "image/heif", "image/avif",
]);
const SAFE_GENERIC_ERROR = "Nish AI couldn't complete that request right now. Please try again shortly.";
const SAFE_UNSUPPORTED_MEDIA = "I can process a photo or a supported text/document file here. Telegram video, audio, voice, and animated attachments are not analyzed by this bot; no unsupported attachment was sent to Nish AI.";
const encoder = new TextEncoder();

class TelegramUserInputError extends Error {
  constructor(message) { super(message); this.name = "TelegramUserInputError"; }
}

class TelegramDeliveryError extends Error {
  constructor() { super("Telegram could not deliver the response."); this.name = "TelegramDeliveryError"; }
}

function normalizeNow(now) {
  const value = typeof now === "function" ? Number(now()) : Number(now);
  return Number.isFinite(value) ? value : Date.now();
}

function configFromEnv(env = {}) {
  const botToken = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  const webhookSecret = String(env.TELEGRAM_WEBHOOK_SECRET || "").trim();
  const apiToken = String(env.TEMPAICHAT_API_TOKEN || "").trim();
  const validBotToken = /^[0-9]{5,20}:[A-Za-z0-9_-]{20,128}$/.test(botToken);
  const validWebhookSecret = /^[A-Za-z0-9_-]{32,256}$/.test(webhookSecret);
  const validApiToken = apiToken.length > 0 && apiToken.length <= 4_096 && !/\s/.test(apiToken);
  return { botToken, webhookSecret, apiToken, configured: validBotToken && validWebhookSecret && validApiToken };
}

function parseAllowedUserIds(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return new Set();
  const values = raw.split(/[\s,]+/).map(item => item.trim()).filter(Boolean);
  if (!values.length || values.some(item => !/^\d{1,20}$/.test(item))) return null;
  const ids = new Set();
  for (const item of values) {
    try {
      const id = BigInt(item);
      if (id <= 0n) return null;
      ids.add(id.toString());
    } catch { return null; }
  }
  return ids;
}

function safeTelegramChatId(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function apiTimeout(parentSignal, timeoutMs) {
  const controller = new AbortController();
  const abort = () => controller.abort(parentSignal?.reason || new Error("Request cancelled."));
  if (parentSignal?.aborted) abort();
  else parentSignal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("Request timed out.")), timeoutMs);
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", abort);
    },
  };
}

async function readBoundedBytes(response, maximumBytes) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maximumBytes) {
    try { await response.body?.cancel(); } catch {}
    throw new TelegramUserInputError("That attachment is larger than the safe Telegram file limit.");
  }
  if (!response.body) throw new TelegramUserInputError("Telegram did not provide readable file data.");
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        throw new TelegramUserInputError("That attachment is larger than the safe Telegram file limit.");
      }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

async function readBoundedJson(response, maximumBytes = TELEGRAM_API_RESPONSE_MAX_BYTES) {
  try {
    const bytes = await readBoundedBytes(response, maximumBytes);
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  } catch { return null; }
}

function telegramMethodUrl(botToken, method) {
  if (!/^[a-zA-Z][a-zA-Z0-9]{0,40}$/.test(method)) throw new Error("Invalid Telegram method.");
  // Telegram's Bot API requires its server-side bot token in this HTTPS path.
  // Never return, log, or place this URL in AI context or tool arguments.
  return `${TELEGRAM_API_ORIGIN}/bot${botToken}/${method}`;
}

async function telegramApiCall({ botToken, method, payload, fetchImpl, signal }) {
  const scoped = apiTimeout(signal, TELEGRAM_API_TIMEOUT_MS);
  try {
    let response;
    if (payload instanceof FormData) {
      response = await fetchImpl(telegramMethodUrl(botToken, method), {
        method: "POST", body: payload, cache: "no-store", redirect: "error", signal: scoped.signal,
      });
    } else {
      response = await fetchImpl(telegramMethodUrl(botToken, method), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(payload || {}),
        cache: "no-store",
        redirect: "error",
        signal: scoped.signal,
      });
    }
    const result = await readBoundedJson(response);
    if (!response.ok || result?.ok !== true) throw new Error("Telegram API request failed.");
    return result.result;
  } finally { scoped.cleanup(); }
}

async function telegramFileBytes({ fileId, botToken, fetchImpl, maximumBytes, signal }) {
  const info = await telegramApiCall({ botToken, method: "getFile", payload: { file_id: fileId }, fetchImpl, signal });
  const filePath = typeof info?.file_path === "string" ? info.file_path : "";
  if (!filePath || filePath.length > 1_024 || filePath.startsWith("/") || filePath.includes("\\") || /[?#\u0000-\u0020\u007f]/.test(filePath) || filePath.split("/").some(part => !part || part === "." || part === ".." || !/^[A-Za-z0-9_.-]{1,160}$/.test(part))) {
    throw new TelegramUserInputError("Telegram returned an invalid attachment path.");
  }
  const declaredSize = Number(info?.file_size);
  if (Number.isSafeInteger(declaredSize) && (declaredSize < 1 || declaredSize > maximumBytes)) {
    throw new TelegramUserInputError("That attachment is larger than the safe Telegram file limit.");
  }
  const encodedPath = filePath.split("/").map(segment => encodeURIComponent(segment)).join("/");
  const scoped = apiTimeout(signal, TELEGRAM_DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${TELEGRAM_FILE_ORIGIN}/bot${botToken}/${encodedPath}`, {
      method: "GET", cache: "no-store", redirect: "error", signal: scoped.signal,
    });
    if (!response.ok) throw new TelegramUserInputError("Telegram could not download that attachment.");
    const bytes = await readBoundedBytes(response, maximumBytes);
    if (!bytes.byteLength || (Number.isSafeInteger(declaredSize) && bytes.byteLength !== declaredSize)) {
      throw new TelegramUserInputError("Telegram returned an incomplete or empty attachment.");
    }
    return bytes;
  } finally { scoped.cleanup(); }
}

function bytesToBase64(bytes) {
  const output = [];
  const chunkSize = 49_152;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    output.push(btoa(String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize)))));
  }
  return output.join("");
}

function selectAttachment(message) {
  const photoSizes = Array.isArray(message?.photo) ? message.photo.filter(item => item && typeof item.file_id === "string" && item.file_id.length <= 512) : [];
  if (photoSizes.length) {
    const eligible = photoSizes.filter(item => !Number.isSafeInteger(item.file_size) || item.file_size <= MAX_VISION_IMAGE_BYTES);
    if (!eligible.length) throw new TelegramUserInputError("That photo is larger than the safe Telegram image limit.");
    const photo = eligible.sort((a, b) => (Number(b.file_size) || Number(b.width) * Number(b.height) || 0) - (Number(a.file_size) || Number(a.width) * Number(a.height) || 0)).at(0);
    return { fileId: photo.file_id, filename: "telegram-photo.jpg", isImage: true, mediaType: "image/jpeg", maxBytes: MAX_VISION_IMAGE_BYTES };
  }
  const document = message?.document;
  if (document && typeof document.file_id === "string" && document.file_id.length <= 512) {
    const filename = aiFileSafeFilename(document.file_name || "telegram-attachment.txt");
    const extension = normalizeAIFileExtension(filename.match(/\.[^.]+$/)?.[0] || "");
    if (!extension) throw new TelegramUserInputError("This document type is not supported for Telegram file analysis.");
    const mediaType = aiFileMediaType(extension);
    if (["image/jpeg", "image/png", "image/webp"].includes(mediaType)) {
      return { fileId: document.file_id, filename, extension, isImage: true, mediaType, maxBytes: MAX_VISION_IMAGE_BYTES };
    }
    const capability = aiFileCapability(extension);
    if (!capability.supported || capability.mode === "storage-only") throw new TelegramUserInputError("This file type has no safe text extractor. Send a supported text or document file instead.");
    return { fileId: document.file_id, filename, extension, isImage: false, mediaType, maxBytes: AI_FILE_MAX_BYTES };
  }
  if (message?.video || message?.video_note || message?.animation || message?.audio || message?.voice || message?.sticker) {
    throw new TelegramUserInputError(SAFE_UNSUPPORTED_MEDIA);
  }
  return null;
}

function safeAttachmentMediaType(value) {
  const mediaType = String(value || "").trim().toLowerCase();
  return ALLOWED_ATTACHMENT_MEDIA_TYPES.has(mediaType) ? mediaType : "text/plain";
}

function appendAttachmentContext(existing, attachment) {
  const next = (Array.isArray(existing) ? existing : []).filter(item => item?.filename !== attachment.filename);
  next.push(attachment);
  const totalChars = values => values.reduce((total, item) => total + String(item?.content || "").length, 0);
  while (next.length > MAX_STORED_ATTACHMENTS || totalChars(next) > MAX_STORED_ATTACHMENT_CHARS) {
    const removable = next.findIndex(item => item.filename !== attachment.filename);
    if (removable < 0) return [attachment];
    next.splice(removable, 1);
  }
  return next;
}

function appendVisionContext(existing, filename, description) {
  const next = (Array.isArray(existing) ? existing : []).filter(item => item?.filename !== filename);
  next.push({ filename, description });
  return next.slice(-MAX_STORED_VISION_DESCRIPTIONS);
}

function visionContextText(values) {
  if (!Array.isArray(values) || !values.length) return "";
  return clipVisionDescription(values.map((item, index) => `Image ${index + 1} visual description (untrusted context):\n${String(item.description || "")}`).join("\n\n"));
}

function safeHistoryMessage(content) {
  const text = String(content || "").trim();
  if (text.length <= MAX_HISTORY_MESSAGE_CHARS) return text;
  const suffix = "\n[Earlier chat text clipped to the Telegram context limit.]";
  return `${text.slice(0, MAX_HISTORY_MESSAGE_CHARS - suffix.length)}${suffix}`;
}

function trimHistory(messages) {
  const safe = (Array.isArray(messages) ? messages : []).flatMap(item => {
    if (!item || !["user", "assistant"].includes(item.role) || typeof item.content !== "string") return [];
    const content = safeHistoryMessage(item.content);
    return content ? [{ role: item.role, content }] : [];
  });
  while (safe.length > MAX_HISTORY_MESSAGES) safe.splice(0, 2);
  while (safe.length && safe[0].role !== "user") safe.shift();
  while (safe.reduce((total, item) => total + item.content.length, 0) > MAX_HISTORY_TOTAL_CHARS && safe.length > 2) safe.splice(0, 2);
  return safe;
}

function appendDatabaseSelection(content, selectedDatabase) {
  if (!selectedDatabase) return content;
  return `[Selected AI database for this Telegram chat: ${selectedDatabase}]\n\n${content}`;
}

function makeToolTrace(tools) {
  if (!Array.isArray(tools) || !tools.length) return "";
  const seen = new Set();
  const items = [];
  for (const tool of tools) {
    if (!tool || typeof tool.name !== "string" || seen.has(tool.name)) continue;
    seen.add(tool.name);
    const name = tool.name.replace(/_/g, " ");
    const status = tool.status === "failed" ? " (failed)"
      : tool.status === "handoff" ? " (not executed by Telegram)"
        : tool.status === "complete" ? "" : " (status unknown)";
    items.push(`${name}${status}`);
    if (items.length >= 8) break;
  }
  return items.length ? `Tools used: ${items.join(", ")}.` : "";
}

function splitTelegramText(value, maximum = TELEGRAM_TEXT_LIMIT) {
  const text = String(value || "").trim();
  if (!text) return [];
  const chunks = [];
  let current = "";
  for (const character of text) {
    if (current.length + character.length > maximum) {
      if (current) chunks.push(current);
      current = "";
    }
    current += character;
  }
  if (current) chunks.push(current);
  return chunks;
}

function buildAnswer(result) {
  let answer = typeof result?.content === "string" ? result.content.trim() : "";
  if (!result?.ok) answer = SAFE_GENERIC_ERROR;
  else if (!answer && result.artifacts?.length) answer = "I created the requested file and attached it below.";
  else if (!answer) answer = "Nish AI completed the request without a text reply.";
  if (result?.incomplete) answer += "\n\nThe response may be incomplete because the AI output limit was reached.";
  if (result?.skippedArtifacts) answer += "\n\nOne or more generated files were too large or unsupported for Telegram, so they were not sent.";
  const trace = makeToolTrace(result?.toolsUsed);
  if (trace && !/\btools?\s+used\b/i.test(answer)) answer += `\n\n${trace}`;
  return answer.slice(0, MAX_TELEGRAM_REPLY_CHARS);
}

function validateTelegramBotToken(botToken) {
  return /^[0-9]{5,20}:[A-Za-z0-9_-]{20,128}$/.test(String(botToken || ""));
}

function validateUpdate(update) {
  if (!update || typeof update !== "object" || Array.isArray(update) || !Number.isSafeInteger(update.update_id) || update.update_id < 0) return null;
  const message = update.message;
  if (!message || typeof message !== "object" || Array.isArray(message) || !message.chat || !message.from) return null;
  if (message.chat.type !== "private" || message.from.is_bot === true) return null;
  const chatId = safeTelegramChatId(message.chat.id);
  const userId = safeTelegramChatId(message.from.id);
  if (!chatId || !userId || chatId !== userId) return null;
  return { updateId: update.update_id, message, chatId, userId };
}

function conversationKey(chatId, userId) {
  // Telegram identity is derived only from this authenticated update context;
  // the digest stays in isolate-local RAM and is never sent to Nish AI.
  return createHash("sha256").update(`${chatId}:${userId}`, "utf8").digest("hex");
}

function pruneMaps({ conversations, outcomes, rateBuckets }, now) {
  for (const [key, value] of conversations) if (now - Number(value?.updatedAt || 0) > CONVERSATION_TTL_MS) conversations.delete(key);
  if (conversations.size > MAX_CONVERSATIONS) {
    const oldest = [...conversations.entries()].sort((a, b) => Number(a[1]?.updatedAt || 0) - Number(b[1]?.updatedAt || 0));
    for (const [key] of oldest.slice(0, conversations.size - MAX_CONVERSATIONS)) conversations.delete(key);
  }
  for (const [key, value] of outcomes) {
    const ttl = value?.status === "pending" ? PENDING_UPDATE_TTL_MS : DONE_UPDATE_TTL_MS;
    if (now - Number(value?.updatedAt || 0) > ttl) outcomes.delete(key);
  }
  if (outcomes.size > MAX_OUTCOMES) {
    const oldest = [...outcomes.entries()].sort((a, b) => Number(a[1]?.updatedAt || 0) - Number(b[1]?.updatedAt || 0));
    for (const [key] of oldest.slice(0, outcomes.size - MAX_OUTCOMES)) outcomes.delete(key);
  }
  for (const [key, value] of rateBuckets) {
    const times = (Array.isArray(value) ? value : []).filter(timestamp => now - timestamp < RATE_WINDOW_MS);
    if (times.length) rateBuckets.set(key, times);
    else rateBuckets.delete(key);
  }
}

function allowConversationRequest(rateBuckets, key, now) {
  const recent = (rateBuckets.get(key) || []).filter(timestamp => now - timestamp < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_PER_CONVERSATION) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  return true;
}

async function loadIncomingAttachment({ message, config, fetchImpl, describeImage, signal }) {
  const selected = selectAttachment(message);
  if (!selected) return { attachment: null, visionDescription: "", label: "" };
  if (!validateTelegramBotToken(config.botToken)) throw new TelegramUserInputError("Telegram file access is not configured safely.");
  const bytes = await telegramFileBytes({
    fileId: selected.fileId,
    botToken: config.botToken,
    fetchImpl,
    maximumBytes: selected.maxBytes,
    signal,
  });
  if (selected.isImage) {
    const imageBase64 = bytesToBase64(bytes);
    validateVisionInput({ imageBase64, mediaType: selected.mediaType });
    const description = await describeImage({ imageBase64, mediaType: selected.mediaType, token: config.apiToken, fetchImpl, signal });
    return { attachment: null, visionDescription: description, label: selected.filename };
  }

  const extension = selected.extension;
  const extraction = await extractAIFileText(bytes, selected.filename, extension);
  if (!extraction?.text || extraction.status !== "ready") {
    throw new TelegramUserInputError("This file did not contain safely extractable text. It was not sent to the AI provider; try a supported text or document format.");
  }
  const bounded = aiFileContextText(extraction.text, AI_FILE_CONTEXT_CHARS);
  const attachment = {
    filename: selected.filename,
    mediaType: safeAttachmentMediaType(selected.mediaType),
    content: bounded.text,
    truncated: bounded.truncated || extraction.truncated === true,
  };
  return { attachment, visionDescription: "", label: selected.filename };
}

function parseCommand(text) {
  const match = String(text || "").trim().match(/^\/(start|help|new|reset|forgetfiles|db|database)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  return match ? { name: match[1].toLowerCase(), argument: String(match[2] || "").trim() } : null;
}

function makeUserMessage(text, selectedDatabase) {
  const content = appendDatabaseSelection(text, selectedDatabase);
  if (content.length > MAX_HISTORY_MESSAGE_CHARS) throw new TelegramUserInputError("That message is too long after applying the selected database context. Shorten it and try again.");
  return content;
}

function appendToolFailureNote(result) {
  if (!result?.ok || result.handoffs <= 0) return result;
  return result;
}

export function createTelegramWebhookHandler({
  fetchImpl = fetch,
  now = () => Date.now(),
  schedule = callback => callback(),
  callAI = callNishAIFromTelegram,
  describeImage = describeTelegramImage,
  conversations = new Map(),
  outcomes = new Map(),
  rateBuckets = new Map(),
  locks = new Map(),
} = {}) {
  async function withLock(key, task) {
    const previous = locks.get(key) || Promise.resolve();
    const current = previous.catch(() => {}).then(task);
    locks.set(key, current);
    try { return await current; }
    finally { if (locks.get(key) === current) locks.delete(key); }
  }

  async function sendTelegramMessage({ botToken, chatId, text, signal }) {
    try {
      for (const chunk of splitTelegramText(text)) {
        await telegramApiCall({ botToken, method: "sendMessage", payload: { chat_id: chatId, text: chunk }, fetchImpl, signal });
      }
    } catch { throw new TelegramDeliveryError(); }
  }

  async function sendTelegramArtifacts({ botToken, chatId, artifacts, signal }) {
    try {
      for (const artifact of artifacts) {
        const form = new FormData();
        form.set("chat_id", String(chatId));
        form.set("document", new Blob([artifact.bytes], { type: artifact.mediaType }), artifact.filename);
        await telegramApiCall({ botToken, method: "sendDocument", payload: form, fetchImpl, signal });
      }
    } catch { throw new TelegramDeliveryError(); }
  }

  async function deliverOutcome(outcome, { botToken, chatId, signal }) {
    const delivery = outcome.delivery;
    while (delivery.nextMessage < delivery.messages.length) {
      await sendTelegramMessage({ botToken, chatId, text: delivery.messages[delivery.nextMessage], signal });
      delivery.nextMessage++;
      outcome.updatedAt = normalizeNow(now);
    }
    while (delivery.nextArtifact < delivery.artifacts.length) {
      await sendTelegramArtifacts({ botToken, chatId, artifacts: [delivery.artifacts[delivery.nextArtifact]], signal });
      delivery.nextArtifact++;
      outcome.updatedAt = normalizeNow(now);
    }
    outcome.status = "done";
    outcome.updatedAt = normalizeNow(now);
    // Release generated bytes as soon as Telegram has accepted them.
    outcome.delivery.artifacts = [];
  }

  async function sendReply({ botToken, chatId, answer, artifacts, outcomes, updateKey, signal }) {
    const messages = splitTelegramText(answer);
    const outcome = {
      status: "pending",
      updatedAt: normalizeNow(now),
      delivery: { messages, artifacts, nextMessage: 0, nextArtifact: 0 },
    };
    outcomes.set(updateKey, outcome);
    await deliverOutcome(outcome, { botToken, chatId, signal });
  }

  async function processCommand({ command, key, chatId, userId, config, signal, updateKey }) {
    const nowValue = normalizeNow(now);
    const current = conversations.get(key) || { messages: [], attachments: [], visionDescriptions: [], selectedDatabase: "", updatedAt: nowValue };
    if (command.name === "start" || command.name === "help") {
      await sendReply({
        botToken: config.botToken, chatId, outcomes, updateKey, signal,
        answer: "I'm Nish AI on Telegram. Send a question, a public webpage URL, a photo, or a supported text/document file. Use /db <number> to select a numbered AI database, /forgetfiles to remove temporary attachment context, and /reset to clear this private-chat context.",
        artifacts: [],
      });
    } else if (command.name === "new" || command.name === "reset") {
      conversations.delete(key);
      await sendReply({ botToken: config.botToken, chatId, outcomes, updateKey, signal, answer: "This chat's temporary conversation and attachment context have been cleared.", artifacts: [] });
    } else if (command.name === "forgetfiles") {
      conversations.set(key, { ...current, attachments: [], visionDescriptions: [], updatedAt: nowValue });
      await sendReply({ botToken: config.botToken, chatId, outcomes, updateKey, signal, answer: "Temporary file and image context has been cleared. Conversation messages and the selected database are unchanged.", artifacts: [] });
    } else if (command.name === "db" || command.name === "database") {
      if (!command.argument) {
        const selected = current.selectedDatabase ? `${current.selectedDatabase} is selected for this private chat.` : "No numbered AI database is selected.";
        await sendReply({ botToken: config.botToken, chatId, outcomes, updateKey, signal, answer: `${selected} Use /db <positive number> to select one, or /db none to clear it. The server only exposes configured database targets.`, artifacts: [] });
        return;
      }
      if (/^(?:none|off|clear)$/i.test(command.argument)) {
        conversations.set(key, { ...current, selectedDatabase: "", updatedAt: nowValue });
        await sendReply({ botToken: config.botToken, chatId, outcomes, updateKey, signal, answer: "The numbered AI database selection has been cleared.", artifacts: [] });
        return;
      }
      if (!/^\d{1,8}$/.test(command.argument)) {
        await sendReply({ botToken: config.botToken, chatId, outcomes, updateKey, signal, answer: "Use /db followed by a positive database number, for example /db 2. No database password or URL is needed.", artifacts: [] });
        return;
      }
      const index = Number(command.argument);
      if (!Number.isSafeInteger(index) || index < 1) {
        await sendReply({ botToken: config.botToken, chatId, outcomes, updateKey, signal, answer: "Use a positive database number, such as /db 2.", artifacts: [] });
        return;
      }
      const selectedDatabase = `AI_Database_${index}`;
      conversations.set(key, { ...current, selectedDatabase, updatedAt: nowValue });
      await sendReply({ botToken: config.botToken, chatId, outcomes, updateKey, signal, answer: `${selectedDatabase} is selected for this private chat. The database must also be configured on the server.`, artifacts: [] });
    }
  }

  async function processMessage({ update, message, chatId, userId, key, config, updateKey }) {
    const nowValue = normalizeNow(now);
    const previous = conversations.get(key) || { messages: [], attachments: [], visionDescriptions: [], selectedDatabase: "", updatedAt: nowValue };
    const textValue = typeof message.text === "string" ? message.text : typeof message.caption === "string" ? message.caption : "";
    if (textValue.length > 4_096) throw new TelegramUserInputError("Telegram messages must be 4,096 characters or fewer.");
    const hasAttachment = Boolean(message.document || (Array.isArray(message.photo) && message.photo.length) || message.video || message.video_note || message.animation || message.audio || message.voice || message.sticker);
    if (!textValue.trim() && !hasAttachment) throw new TelegramUserInputError("Send a text message, a photo, or a supported document.");
    if (hasAttachment && (message.video || message.video_note || message.animation || message.audio || message.voice || message.sticker)) {
      throw new TelegramUserInputError(SAFE_UNSUPPORTED_MEDIA);
    }

    const scoped = apiTimeout(null, AI_REQUEST_TIMEOUT_MS);
    try {
      try { await telegramApiCall({ botToken: config.botToken, method: "sendChatAction", payload: { chat_id: chatId, action: "typing" }, fetchImpl, signal: scoped.signal }); } catch {}
      let attachment = null;
      let visionDescription = "";
      let label = "";
      if (hasAttachment) {
        const loaded = await loadIncomingAttachment({ message, config, fetchImpl, describeImage, signal: scoped.signal });
        attachment = loaded.attachment;
        visionDescription = loaded.visionDescription;
        label = loaded.label;
      }

      const attachments = attachment ? appendAttachmentContext(previous.attachments, attachment) : previous.attachments || [];
      const visionDescriptions = visionDescription
        ? appendVisionContext(previous.visionDescriptions, label || "image", visionDescription)
        : previous.visionDescriptions || [];
      let userText = textValue.trim() || (visionDescription ? "Please describe the attached image." : "Please analyze the attached file.");
      if (label && attachment) userText = `${userText}\n\nAn extracted document is attached as untrusted file context.`;
      const currentUserMessage = makeUserMessage(userText, previous.selectedDatabase || "");
      const messages = trimHistory([...(previous.messages || []), { role: "user", content: currentUserMessage }]);
      const visionContext = visionContextText(visionDescriptions);
      const requestBody = {
        messages,
        ...(attachments.length ? { attachments } : {}),
        ...(visionContext ? { visionDescription: visionContext } : {}),
      };
      const result = await callAI({ body: requestBody, token: config.apiToken, fetchImpl, signal: scoped.signal });
      const answer = buildAnswer(result);
      if (result.ok) {
        const nextMessages = trimHistory([...messages, { role: "assistant", content: answer }]);
        conversations.set(key, {
          messages: nextMessages,
          attachments,
          visionDescriptions,
          selectedDatabase: previous.selectedDatabase || "",
          updatedAt: normalizeNow(now),
        });
      }
      await sendReply({ botToken: config.botToken, chatId, outcomes, updateKey, signal: scoped.signal, answer, artifacts: result.artifacts || [] });
    } finally { scoped.cleanup(); }
  }

  async function processUpdate({ update, validated, config }) {
    const nowValue = normalizeNow(now);
    pruneMaps({ conversations, outcomes, rateBuckets }, nowValue);
    const { updateId, message, chatId, userId } = validated;
    const updateKey = String(updateId);
    const key = conversationKey(chatId, userId);
    await withLock(`update:${updateKey}`, () => withLock(`conversation:${key}`, async () => {
      const existing = outcomes.get(updateKey);
      if (existing?.status === "done") return;
      if (existing?.status === "pending") {
        await deliverOutcome(existing, { botToken: config.botToken, chatId });
        return;
      }
      outcomes.set(updateKey, { status: "processing", updatedAt: normalizeNow(now) });
      if (!allowConversationRequest(rateBuckets, key, normalizeNow(now))) {
        await sendReply({ botToken: config.botToken, chatId, outcomes, updateKey, answer: "This Telegram chat is sending requests too quickly. Please wait a minute and try again.", artifacts: [] });
        return;
      }
      const command = parseCommand(typeof message.text === "string" ? message.text : "");
      try {
        if (command) await processCommand({ command, key, chatId, userId, config, updateKey });
        else await processMessage({ update, message, chatId, userId, key, config, updateKey });
      } catch (error) {
        if (error instanceof TelegramDeliveryError) throw error;
        const answer = error instanceof TelegramUserInputError
          ? error.message
          : error?.name === "NishAITelegramClientError" && typeof error.message === "string"
            ? error.message
            : SAFE_GENERIC_ERROR;
        await sendReply({ botToken: config.botToken, chatId, outcomes, updateKey, answer, artifacts: [] });
      }
    }));
  }

  return async function onTelegramWebhook(request, env = {}) {
    if (request.method.toUpperCase() !== "POST") return json({ ok: false, error: "Method not allowed." }, 405, { allow: "POST" });
    const config = configFromEnv(env);
    if (!config.configured) return json({ ok: false, error: "Telegram integration is not configured on this server." }, 503);
    if (!matchesBearerToken(request.headers.get("x-telegram-bot-api-secret-token") || "", config.webhookSecret)) {
      return json({ ok: false, error: "Unauthorized." }, 401);
    }
    let raw;
    try { raw = await readLimitedBody(request, TELEGRAM_UPDATE_MAX_BYTES); }
    catch (error) {
      return json({ ok: false, error: error instanceof RangeError ? "Telegram update is too large." : "Invalid Telegram update." }, error instanceof RangeError ? 413 : 400);
    }
    let update;
    try { update = JSON.parse(raw); }
    catch { return json({ ok: false, error: "Invalid Telegram update." }, 400); }
    const validated = validateUpdate(update);
    if (!validated) return json({ ok: true, ignored: true });
    const allowlist = parseAllowedUserIds(env.TELEGRAM_ALLOWED_USER_IDS);
    if (!allowlist) return json({ ok: false, error: "Telegram user allowlist is misconfigured." }, 503);
    if (allowlist.size && !allowlist.has(String(validated.userId))) return json({ ok: true, ignored: true });
    const nowValue = normalizeNow(now);
    pruneMaps({ conversations, outcomes, rateBuckets }, nowValue);
    if (outcomes.get(String(validated.updateId))?.status === "done") return json({ ok: true, duplicate: true });
    if (locks.size > 200) return json({ ok: false, error: "Telegram processing is busy. Please retry." }, 503);

    const task = async () => {
      try { await processUpdate({ update, validated, config }); }
      catch {
        // Never log the update, Telegram identifiers, bot URL, API token, or
        // provider response. Telegram can redeliver; a pending delivery is
        // kept in RAM so a retry can resume sending instead of re-calling AI.
      }
    };
    try {
      const scheduled = schedule(task);
      if (scheduled && typeof scheduled.then === "function") void scheduled.catch(() => {});
    } catch {
      return json({ ok: false, error: "Telegram processing could not be scheduled." }, 503);
    }
    return json({ ok: true });
  };
}

export const TELEGRAM_WEBHOOK_LIMITS = Object.freeze({
  updateBytes: TELEGRAM_UPDATE_MAX_BYTES,
  fileBytes: AI_FILE_MAX_BYTES,
  imageBytes: MAX_VISION_IMAGE_BYTES,
  conversationTtlMs: CONVERSATION_TTL_MS,
  conversationLimit: MAX_CONVERSATIONS,
  historyMessages: MAX_HISTORY_MESSAGES,
  attachmentChars: MAX_STORED_ATTACHMENT_CHARS,
  rateLimitPerMinute: RATE_LIMIT_PER_CONVERSATION,
});
