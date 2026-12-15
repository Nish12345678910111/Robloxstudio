export const CHAT_MESSAGE_PAGE_SIZE = 25;
export const DEFAULT_MEMORY_LIMIT = 20;
export const CURRENT_HISTORY_INDEX_MAX_BYTES = 300_000;
export const SAVED_CHATS_INDEX_MAX_BYTES = 23_000;

const MAX_CURRENT_HISTORY_MESSAGES = 8_000;
const MAX_CURRENT_HISTORY_MESSAGE_CHARS = 100_000;
const MAX_SAVED_CHATS = 100;
const MAX_SAVED_MESSAGES_PER_CHAT = 12;
const MAX_SAVED_MESSAGE_CHARS = 2_000;
const MAX_SAVED_SUMMARY_CHARS = 2_000;
const MAX_SAVED_MEMORY_NOTES = 5;
const MAX_SAVED_MEMORY_NOTE_CHARS = 500;
const MAX_INDEXED_SAVED_EXCERPTS = 6;

export function getVisibleMessageWindow(messages, visibleCount = CHAT_MESSAGE_PAGE_SIZE) {
  const source = Array.isArray(messages) ? messages : [];
  const requested = Number.isSafeInteger(Number(visibleCount)) ? Math.max(CHAT_MESSAGE_PAGE_SIZE, Number(visibleCount)) : CHAT_MESSAGE_PAGE_SIZE;
  const start = Math.max(0, source.length - requested);
  return { messages: source.slice(start), start, earlierCount: start };
}

export function getNextVisibleMessageCount(currentCount, totalMessages, loadAll = false) {
  const total = Number.isSafeInteger(Number(totalMessages)) ? Math.max(0, Number(totalMessages)) : 0;
  const current = Number.isSafeInteger(Number(currentCount)) ? Math.max(0, Number(currentCount)) : CHAT_MESSAGE_PAGE_SIZE;
  return loadAll ? total : Math.min(total, current + CHAT_MESSAGE_PAGE_SIZE);
}

export function shouldLoadOlderMessages(scrollTop, earlierCount) {
  return Number(earlierCount) > 0 && Number(scrollTop) <= 120;
}

export function restoreScrollTopAfterPrepend(previousScrollHeight, previousScrollTop, nextScrollHeight) {
  const beforeHeight = Math.max(0, Number(previousScrollHeight) || 0);
  const beforeTop = Math.max(0, Number(previousScrollTop) || 0);
  const afterHeight = Math.max(beforeHeight, Number(nextScrollHeight) || 0);
  return beforeTop + afterHeight - beforeHeight;
}

export function utf8ByteLength(value) {
  const text = String(value ?? "");
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text).byteLength;
  return unescape(encodeURIComponent(text)).length;
}

function compactMemoryExcerpt(value, limit) {
  const text = String(value ?? "").trim();
  if (text.length <= limit) return text;
  const marker = "\n…[middle omitted]…\n";
  if (limit <= marker.length + 2) return text.slice(0, limit);
  const available = limit - marker.length;
  const head = Math.ceil(available * 0.62);
  const tail = available - head;
  return `${text.slice(0, head)}${marker}${tail ? text.slice(-tail) : ""}`;
}

export function sanitizeCurrentHistoryIndex(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_CURRENT_HISTORY_MESSAGES) throw new Error("Current chat history must contain at most 8,000 messages.");
  const messages = value.flatMap(message => {
    if (!message || typeof message !== "object" || !["user", "assistant"].includes(message.role) || typeof message.content !== "string") throw new Error("Current chat history contains an invalid message.");
    if (message.content.length > CURRENT_HISTORY_INDEX_MAX_BYTES) throw new Error("A current-chat message exceeds the 300 KB request limit.");
    return message.content.trim() ? [{ role: message.role, content: message.content }] : [];
  });
  if (utf8ByteLength(JSON.stringify(messages)) > CURRENT_HISTORY_INDEX_MAX_BYTES) throw new Error("Current chat history must be smaller than 300 KB.");
  return messages;
}

export function buildCurrentHistoryIndex(messages, maxBytes = CURRENT_HISTORY_INDEX_MAX_BYTES) {
  const requestedMaxBytes = Number.isSafeInteger(Number(maxBytes)) ? Number(maxBytes) : CURRENT_HISTORY_INDEX_MAX_BYTES;
  const byteLimit = Math.max(0, Math.min(CURRENT_HISTORY_INDEX_MAX_BYTES, requestedMaxBytes));
  const source = (Array.isArray(messages) ? messages : [])
    .filter(message => message && !message.superseded && ["user", "assistant"].includes(message.role) && typeof message.content === "string" && message.content.trim())
    .slice(-MAX_CURRENT_HISTORY_MESSAGES)
    .map(message => ({ role: message.role, content: message.content }));
  if (!source.length || byteLimit === 0) return [];

  const sourceChars = source.reduce((total, message) => total + message.content.length, 0);
  if (sourceChars <= byteLimit * 2 && utf8ByteLength(JSON.stringify(source)) <= byteLimit) return source;

  let index = source.map(message => ({ role: message.role, content: "" }));
  let size = utf8ByteLength(JSON.stringify(index));
  while (index.length && size > byteLimit) {
    index = index.slice(1);
    size = utf8ByteLength(JSON.stringify(index));
  }
  if (!index.length) return [];

  let contentLimit = Math.max(0, Math.min(MAX_CURRENT_HISTORY_MESSAGE_CHARS, Math.floor((byteLimit - size) / index.length)));
  const makeCompactIndex = limit => source.slice(source.length - index.length).map(message => ({
    role: message.role,
    content: compactMemoryExcerpt(message.content, limit),
  }));
  index = makeCompactIndex(contentLimit);
  size = utf8ByteLength(JSON.stringify(index));
  while (size > byteLimit && contentLimit > 0) {
    contentLimit = Math.floor(contentLimit * 0.7);
    index = makeCompactIndex(contentLimit);
    size = utf8ByteLength(JSON.stringify(index));
  }
  while (index.length && size > byteLimit) {
    index = index.slice(1);
    size = utf8ByteLength(JSON.stringify(index));
  }
  return index;
}

function cleanSavedChat(chat) {
  if (!chat || typeof chat !== "object" || Array.isArray(chat)) throw new Error("Saved chat memory index contains an invalid chat.");
  const id = typeof chat.id === "string" ? chat.id.trim().slice(0, 160) : "";
  if (!id) throw new Error("Saved chat memory index contains a chat without an id.");
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  if (messages.length > MAX_SAVED_MESSAGES_PER_CHAT) throw new Error("Saved chat memory index contains too many messages for one chat.");
  const cleanMessages = messages.flatMap(message => {
    if (!message || !["user", "assistant"].includes(message.role) || typeof message.content !== "string") return [];
    const content = compactMemoryExcerpt(message.content, MAX_SAVED_MESSAGE_CHARS);
    const position = Number.isSafeInteger(message.position) && message.position >= 0 && message.position <= 1_000_000 ? message.position : null;
    return content ? [{ role: message.role, content, ...(position !== null ? { position } : {}) }] : [];
  });
  const summary = typeof chat.summary === "string" ? compactMemoryExcerpt(chat.summary, MAX_SAVED_SUMMARY_CHARS) : "";
  const notes = (Array.isArray(chat.notes) ? chat.notes : [])
    .filter(note => typeof note === "string" && note.trim())
    .slice(-MAX_SAVED_MEMORY_NOTES)
    .map(note => compactMemoryExcerpt(note, MAX_SAVED_MEMORY_NOTE_CHARS));
  return {
    id,
    title: typeof chat.title === "string" ? chat.title.trim().slice(0, 120) : "Saved chat",
    updatedAt: Number.isFinite(Number(chat.updatedAt)) ? Number(chat.updatedAt) : 0,
    ...(summary ? { summary } : {}),
    ...(notes.length ? { notes } : {}),
    messages: cleanMessages,
  };
}

export function sanitizeSavedChatsIndex(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_SAVED_CHATS) throw new Error("Saved chat memory index must contain at most 100 chats.");
  const chats = value.map(cleanSavedChat).filter(chat => chat.messages.length > 0);
  if (utf8ByteLength(JSON.stringify(chats)) > SAVED_CHATS_INDEX_MAX_BYTES) {
    throw new Error("Saved chat memory index must be smaller than 24 KB.");
  }
  return chats;
}

function sampleSavedChatMessages(messages) {
  const source = (Array.isArray(messages) ? messages : []).flatMap((message, position) =>
    !message?.superseded && message?.clientToolResult !== true && ["user", "assistant"].includes(message?.role)
      && typeof message?.content === "string" && message.content.trim()
      ? [{ role: message.role, content: message.content, position }]
      : []);
  if (source.length <= MAX_INDEXED_SAVED_EXCERPTS) return source;
  const firstUser = source.findIndex(message => message.role === "user");
  const firstAssistant = firstUser >= 0 ? source.findIndex((message, index) => index > firstUser && message.role === "assistant") : -1;
  const priorities = [firstUser, firstAssistant, Math.round((source.length - 1) * 0.35), Math.round((source.length - 1) * 0.65), source.length - 3, source.length - 2, source.length - 1, 0];
  const indexes = [];
  for (const index of priorities) {
    if (Number.isSafeInteger(index) && index >= 0 && index < source.length && !indexes.includes(index)) indexes.push(index);
    if (indexes.length >= MAX_INDEXED_SAVED_EXCERPTS) break;
  }
  return indexes.sort((a, b) => a - b).map(index => source[index]);
}

export function buildSavedChatsIndex(chats, activeChatId = "", maxBytes = SAVED_CHATS_INDEX_MAX_BYTES) {
  const requestedMaxBytes = Number.isSafeInteger(Number(maxBytes)) ? Number(maxBytes) : SAVED_CHATS_INDEX_MAX_BYTES;
  const byteLimit = Math.max(0, Math.min(SAVED_CHATS_INDEX_MAX_BYTES, requestedMaxBytes));
  const activeId = String(activeChatId || "");
  const records = (Array.isArray(chats) ? chats : [])
    .filter(chat => chat && typeof chat === "object" && String(chat.id || "") !== activeId)
    .slice()
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  const result = [];
  for (const source of records) {
    const selectedMessages = sampleSavedChatMessages(source.messages);
    const normalized = cleanSavedChat({
      id: source.id,
      title: source.title,
      updatedAt: source.updatedAt,
      summary: source.memorySummary || source.summary || "",
      notes: source.memoryNotes || source.notes || [],
      messages: selectedMessages.map(message => ({
        role: message.role,
        content: compactMemoryExcerpt(message.content, 1_200),
        position: message.position,
      })),
    });
    if (!normalized.messages.length) continue;
    let candidate = normalized;
    while (candidate.messages.length > 0) {
      const trial = [...result, candidate];
      if (trial.length <= MAX_SAVED_CHATS && utf8ByteLength(JSON.stringify(trial)) <= byteLimit) {
        result.push(candidate);
        break;
      }
      if (candidate.messages.length > 3) {
        candidate = { ...candidate, messages: [candidate.messages[0], ...candidate.messages.slice(-2)] };
        continue;
      }
      if (candidate.messages.length > 1) {
        candidate = { ...candidate, messages: candidate.messages.slice(1) };
        continue;
      }
      const message = candidate.messages[0];
      if (message?.content.length > 120) {
        const nextLimit = Math.max(120, Math.floor(message.content.length * 0.7));
        candidate = { ...candidate, messages: [{ ...message, content: compactMemoryExcerpt(message.content, nextLimit) }] };
        continue;
      }
      if (candidate.notes?.length > 1) {
        candidate = { ...candidate, notes: candidate.notes.slice(1) };
        continue;
      }
      if (candidate.notes?.[0]?.length > 80) {
        const nextLimit = Math.max(80, Math.floor(candidate.notes[0].length * 0.7));
        candidate = { ...candidate, notes: [compactMemoryExcerpt(candidate.notes[0], nextLimit)] };
        continue;
      }
      if (candidate.summary?.length > 120) {
        const nextLimit = Math.max(120, Math.floor(candidate.summary.length * 0.7));
        candidate = { ...candidate, summary: compactMemoryExcerpt(candidate.summary, nextLimit) };
        continue;
      }
      if (candidate.title.length > 48) {
        candidate = { ...candidate, title: candidate.title.slice(0, 48) };
        continue;
      }
      break;
    }
    if (result.length >= MAX_SAVED_CHATS) break;
  }
  return result;
}
