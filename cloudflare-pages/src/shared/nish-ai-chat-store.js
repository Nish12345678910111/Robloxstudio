import { createBrowserWorkspaceStore, MAX_LOCAL_WORKSPACE_BYTES } from "./nish-ai-workspace-storage.js";
import { sanitizeAIWorkflowState } from "./nish-ai-workflow-state.js";
import { normalizeAIDatabaseDownloadCards } from "./nish-ai-database-client.js";
import { synchronizeTurnVersions } from "./nish-ai-chat-versions.js";
import { normalizeServerStoredPdfArtifact } from "./nish-ai-chat-artifacts.js";

const DB_NAME = "nish-ai-chat-browser";
const DB_VERSION = 1;
const OBJECT_STORE = "chats";
const STORAGE_PREFIX = "nish-ai-chat-local-v1";
const MAX_TITLE_CHARS = 72;
const MAX_PINNED_FILES = 40;
const MAX_PINNED_CHARS = 24_000;
const MAX_CHAT_MEMORY_NOTES = 20;
const MAX_CHAT_MEMORY_NOTE_CHARS = 500;
const MAX_STORED_TURN_VERSIONS = 100;
const MAX_STORED_TURN_FOLLOWING_MESSAGES = 200;

const now = () => Date.now();
const makeId = () => globalThis.crypto?.randomUUID?.() || `chat-${now()}-${Math.random().toString(36).slice(2)}`;

function safeStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

function cleanText(value, max = 100_000) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function safeFilePath(value) {
  const raw = String(value || "").trim().replaceAll("\\", "/");
  if (!raw || raw.length > 188 || /^[a-z]:/i.test(raw) || /[\u0000-\u001f]/.test(raw)) return "";
  const parts = raw.split("/");
  if (parts.includes("..")) return "";
  const path = parts.filter(part => part && part !== ".").join("/");
  return path && path.length <= 180 ? path : "";
}

function normalizeMemoryNotes(value) {
  if (!Array.isArray(value)) return [];
  const notes = [];
  let total = 0;
  for (const item of value.slice(0, MAX_CHAT_MEMORY_NOTES)) {
    const note = cleanText(item, MAX_CHAT_MEMORY_NOTE_CHARS).trim();
    if (!note || notes.includes(note)) continue;
    if (total + note.length > 10_000) break;
    notes.push(note);
    total += note.length;
  }
  return notes;
}

function normalizeFiles(value, maxFiles = Number.POSITIVE_INFINITY, maxChars = Number.POSITIVE_INFINITY) {
  const source = Array.isArray(value)
    ? value.map(item => [item?.filename || item?.path, item?.content])
    : value && typeof value === "object" ? Object.entries(value) : [];
  const files = [];
  const seen = new Set();
  let total = 0;
  for (const [rawPath, rawContent] of source) {
    const path = safeFilePath(rawPath);
    if (!path || seen.has(path) || typeof rawContent !== "string" || files.length >= maxFiles) continue;
    const remaining = maxChars - total;
    if (remaining <= 0) break;
    const content = rawContent.slice(0, remaining);
    files.push({ filename: path, content });
    seen.add(path);
    total += content.length;
  }
  return files;
}

function safeResults(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 6).flatMap(result => {
    if (!result || typeof result !== "object") return [];
    let url;
    try { url = new URL(String(result.url || "")); } catch { return []; }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 2_000) return [];
    const title = cleanText(result.title, 240).trim();
    if (!title) return [];
    return [{ title, url: url.href, snippet: cleanText(result.snippet, 420) }];
  });
}

function safeToolUsage(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(-100).flatMap((tool, index) => {
    if (!tool || typeof tool !== "object" || typeof tool.name !== "string") return [];
    const stored = {
      key: cleanText(String(tool.key || tool.id || index), 160),
      name: cleanText(tool.name, 80),
      state: ["running", "complete", "failed"].includes(tool.state) ? tool.state : "complete",
      summary: cleanText(tool.summary, 120),
      ...(typeof tool.query === "string" ? { query: cleanText(tool.query, 240) } : {}),
      ...(tool.name === "search_web" ? { results: safeResults(tool.results) } : {}),
    };
    if (tool.name === "run_virtual_cli") {
      stored.command = cleanText(tool.command ?? tool.query, 500);
      stored.stdout = cleanText(tool.stdout, 20_000);
      stored.stderr = cleanText(tool.stderr ?? tool.error, 10_000);
      const exitCode = Number(tool.exitCode);
      if (Number.isSafeInteger(exitCode)) stored.exitCode = exitCode;
    }
    return [stored];
  });
}

function safeTimeline(value) {
  if (!Array.isArray(value)) return [];
  const blocks = [];
  let totalChars = 0;
  for (const [index, block] of value.slice(-100).entries()) {
    if (!block || typeof block !== "object" || !["answer", "tool"].includes(block.type)) continue;
    const stored = {
      id: cleanText(String(block.id || `timeline-${index}`), 160),
      ...(typeof block.attemptId === "string" ? { attemptId: cleanText(block.attemptId, 160) } : {}),
      type: block.type,
    };
    if (block.type === "tool") {
      const toolKey = cleanText(String(block.toolKey || ""), 160);
      if (!toolKey) continue;
      stored.toolKey = toolKey;
    } else {
      if (typeof block.text !== "string") continue;
      const remaining = 300_000 - totalChars;
      if (remaining <= 0) break;
      const text = cleanText(block.text, Math.min(100_000, remaining));
      if (!text) continue;
      stored.text = text;
      totalChars += text.length;
    }
    if (block.status === "interrupted") stored.status = "interrupted";
    blocks.push(stored);
  }
  return blocks;
}

function safeWorkspaceFileRefs(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.flatMap(item => {
    const filename = safeFilePath(item);
    if (!filename || seen.has(filename)) return [];
    seen.add(filename);
    return [filename];
  });
}

function safePinnedFileRefs(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.slice(0, MAX_PINNED_FILES).flatMap(file => {
    const filename = safeFilePath(typeof file === "string" ? file : file?.filename || file?.path);
    if (!filename || seen.has(filename) || typeof file === "object" && file?.isPinned === false) return [];
    seen.add(filename);
    return [{ filename, isPinned: true }];
  });
}

const PINNED_ARTIFACT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function safePinnedArtifactRefs(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const output = [];
  let totalBytes = 0;
  for (const file of value.slice(-20)) {
    const id = typeof file?.id === "string" ? file.id : "";
    const filename = safeFilePath(file?.filename);
    const mediaType = cleanText(file?.mediaType, 120).trim();
    const byteLength = Number(file?.byteLength);
    if (!PINNED_ARTIFACT_ID_RE.test(id) || seen.has(id) || !filename
      || !/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+(?:;charset=[A-Za-z0-9_-]+)?$/i.test(mediaType)
      || !Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > 10 * 1024 * 1024
      || totalBytes + byteLength > 10 * 1024 * 1024) continue;
    const stored = { id, filename, mediaType, byteLength };
    if (mediaType === "application/pdf" && file.downloadUrl === `/api/ai-artifacts/${id}`) stored.downloadUrl = file.downloadUrl;
    output.push(stored);
    seen.add(id);
    totalBytes += byteLength;
  }
  return output;
}

function safeArtifacts(value) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((artifact, index) => {
    if (!artifact || typeof artifact !== "object") return [];
    const rawFilename = cleanText(artifact.filename, 188).trim();
    const filename = safeFilePath(rawFilename) || safeFilePath(rawFilename.split(/[\\/]/).filter(Boolean).at(-1));
    const mediaType = cleanText(artifact.mediaType, 120).trim();
    if (!filename || !mediaType) return [];
    const stored = { id: cleanText(String(artifact.id || `file-${index}`), 160), filename, mediaType };
    if (artifact.isPinned === true) stored.isPinned = true;
    const serverPdf = normalizeServerStoredPdfArtifact(artifact);
    if (serverPdf) return [{ ...serverPdf, ...(artifact.isPinned === true ? { isPinned: true } : {}) }];
    if (typeof artifact.content === "string") {
      stored.content = artifact.content;
      if (artifact.encoding === "base64") stored.encoding = "base64";
      const size = Number(artifact.size);
      if (Number.isFinite(size) && size >= 0) stored.size = size;
      if (artifact.interactive === true) stored.interactive = true;
      if (artifact.interactiveChart && typeof artifact.interactiveChart === "object" && JSON.stringify(artifact.interactiveChart).length <= 12_000) {
        stored.interactiveChart = artifact.interactiveChart;
      }
      if (artifact.previewSpec && typeof artifact.previewSpec === "object") {
        try {
          const previewJson = JSON.stringify(artifact.previewSpec);
          if (previewJson.length <= 180_000) stored.previewSpec = JSON.parse(previewJson);
        } catch {}
      }
      if (artifact.expired === true) stored.expired = true;
    } else stored.expired = true;
    return [stored];
  });
}

export function cleanChatTitle(value, fallback = "New chat") {
  const title = String(value || "").replace(/[<>\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS).trim();
  return title || fallback;
}

export function suggestedChatTitle(value, fallback = "New chat") {
  const clean = String(value || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return fallback;
  const sentence = clean.split(/(?<=[.!?])\s+/)[0] || clean;
  const words = sentence.split(" ").slice(0, 8).join(" ");
  const title = words.length > MAX_TITLE_CHARS ? `${words.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…` : words;
  return title || fallback;
}

export function createChatRecord(accountId, options = {}) {
  const timestamp = now();
  return {
    id: String(options.id || makeId()),
    accountId: String(accountId || ""),
    title: cleanChatTitle(options.title || "", "New chat"),
    titleSource: options.titleSource === "user" ? "user" : "default",
    createdAt: Number(options.createdAt) || timestamp,
    updatedAt: Number(options.updatedAt) || timestamp,
    messages: [],
    memorySummary: "",
    memoryThrough: 0,
    pinnedFiles: [],
    workspaceFiles: [],
    memoryNotes: [],
  };
}

export function sanitizeStoredMessage(message, index = 0, { includeVersions = true } = {}) {
  if (!message || !["user", "assistant"].includes(message.role)) return null;
  const stored = {
    id: cleanText(String(message.id || `message-${index}`), 160),
    role: message.role,
    content: cleanText(message.content, 300_000),
  };
  if (message.superseded === true) stored.superseded = true;
  if (message.interrupted === true) stored.interrupted = true;
  const requestId = message.role === "assistant" && typeof message.requestInfo?.requestId === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(message.requestInfo.requestId)
    ? message.requestInfo.requestId : "";
  const requestElapsedMs = Number(message.requestInfo?.elapsedMs);
  if (requestId) stored.requestInfo = {
    requestId,
    elapsedMs: Number.isFinite(requestElapsedMs) && requestElapsedMs >= 0 ? Math.min(Math.floor(requestElapsedMs), 86_400_000) : 0,
  };
  if (message.incomplete === true) {
    stored.incomplete = true;
    stored.incompleteReason = message.incompleteReason === "text_file" ? "text_file" : "output_limit";
  }
  const workflowState = message.role === "assistant" ? sanitizeAIWorkflowState(message.workflowState) : null;
  if (workflowState) stored.workflowState = workflowState;
  if (message.clientToolResult === true) stored.clientToolResult = true;
  if (typeof message.regeneratedFrom === "string") stored.regeneratedFrom = cleanText(message.regeneratedFrom, 160);
  if (message.role === "assistant" && typeof message.visionDescription === "string") {
    const visionDescription = cleanText(message.visionDescription, 12_000).replaceAll("\u0000", "").trim();
    if (visionDescription) stored.visionDescription = visionDescription;
  }
  if (message.role === "assistant") {
    const workspaceAttachments = safeWorkspaceFileRefs(message.workspaceAttachments);
    if (workspaceAttachments.length) stored.workspaceAttachments = workspaceAttachments;
    const videoAttachmentFilename = safeFilePath(message.videoAttachmentFilename);
    if (videoAttachmentFilename) stored.videoAttachmentFilename = videoAttachmentFilename;
  }
  const toolUsage = safeToolUsage(message.toolUsage);
  // A tool can only be "running" while this page is alive. If a saved record
  // still says running (tab discarded/reloaded mid-tool on mobile), settle it
  // as interrupted so the restored chat offers Continue instead of spinning
  // forever with no way to resume.
  const hadRunningTool = toolUsage.some(tool => tool.state === "running");
  if (hadRunningTool) {
    toolUsage.forEach(tool => {
      if (tool.state === "running") {
        tool.state = "failed";
        tool.summary = "Interrupted";
      }
    });
    if (message.role === "assistant") stored.interrupted = true;
  }
  const artifacts = safeArtifacts(message.artifacts);
  const databaseFileCards = message.role === "assistant" ? normalizeAIDatabaseDownloadCards(message.databaseFileCards) : [];
  const timeline = safeTimeline(message.timeline);
  const pinnedFiles = safePinnedFileRefs(message.pinnedFiles);
  const pinnedArtifacts = message.role === "assistant" ? safePinnedArtifactRefs(message.pinnedArtifacts) : [];
  if (toolUsage.length) stored.toolUsage = toolUsage;
  if (artifacts.length) stored.artifacts = artifacts;
  if (databaseFileCards.length) stored.databaseFileCards = databaseFileCards;
  if (timeline.length) stored.timeline = timeline;
  if (pinnedFiles.length) stored.pinnedFiles = pinnedFiles;
  if (pinnedArtifacts.length) stored.pinnedArtifacts = pinnedArtifacts;

  if (includeVersions && message.role === "user" && Array.isArray(message.versions)) {
    const versions = message.versions.slice(0, MAX_STORED_TURN_VERSIONS).flatMap((version, versionIndex) => {
      if (!version || typeof version !== "object") return [];
      const userMessage = sanitizeStoredMessage(version.userMessage, versionIndex, { includeVersions: false });
      if (!userMessage || userMessage.role !== "user") return [];
      const followingMessages = (Array.isArray(version.followingMessages) ? version.followingMessages : [])
        .slice(0, MAX_STORED_TURN_FOLLOWING_MESSAGES)
        .map((item, messageIndex) => sanitizeStoredMessage(item, messageIndex, { includeVersions: false }))
        .filter(Boolean);
      return [{ userMessage, followingMessages }];
    });
    if (versions.length) {
      const requestedIndex = Number(message.activeVersionIndex);
      const activeVersionIndex = Math.max(0, Math.min(versions.length - 1, Number.isSafeInteger(requestedIndex) ? requestedIndex : 0));
      stored.versions = versions;
      stored.activeVersionIndex = activeVersionIndex;
      stored.content = versions[activeVersionIndex].userMessage.content;
    }
  }
  return stored;
}

export function normalizeChatRecord(chat, accountId = chat?.accountId) {
  if (!chat || typeof chat !== "object") throw new Error("Chat data is invalid.");
  const owner = String(accountId || "");
  if (!owner || String(chat.accountId || owner) !== owner) throw new Error("Chat does not belong to this browser account.");
  const messages = synchronizeTurnVersions(Array.isArray(chat.messages) ? chat.messages : []).map(sanitizeStoredMessage).filter(Boolean);
  const pinnedFiles = normalizeFiles(chat.pinnedFiles, MAX_PINNED_FILES, MAX_PINNED_CHARS);
  const workspaceFiles = normalizeFiles(chat.workspaceFiles);
  const timestamp = now();
  const title = cleanChatTitle(chat.title, "New chat");
  return {
    id: cleanText(String(chat.id || makeId()), 160),
    accountId: owner,
    title,
    titleSource: chat.titleSource === "user" ? "user" : chat.titleSource === "ai" ? "ai" : "default",
    createdAt: Number.isFinite(Number(chat.createdAt)) ? Number(chat.createdAt) : timestamp,
    updatedAt: Number.isFinite(Number(chat.updatedAt)) ? Number(chat.updatedAt) : timestamp,
    messages,
    memorySummary: cleanText(chat.memorySummary, 12_000),
    memoryThrough: Math.max(0, Math.min(messages.length, Math.floor(Number(chat.memoryThrough) || 0))),
    pinnedFiles,
    workspaceFiles,
    memoryNotes: normalizeMemoryNotes(chat.memoryNotes),
  };
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Browser chat storage request failed."));
  });
}

function transactionComplete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Browser chat storage transaction failed."));
    transaction.onabort = () => reject(transaction.error || new Error("Browser chat storage transaction was interrupted."));
  });
}

export function createBrowserChatStore({ indexedDBImpl = globalThis.indexedDB, storage = safeStorage() } = {}) {
  let databasePromise = null;
  const memoryFallback = new Map();
  const workspaceStore = createBrowserWorkspaceStore({ indexedDBImpl, storage });
  const prefix = `${STORAGE_PREFIX}:`;

  async function hydrateWorkspace(record, accountId) {
    const normalized = normalizeChatRecord(record, accountId);
    const workspaceFiles = await workspaceStore.load(normalized.id, normalized.workspaceFiles);
    return { ...normalized, workspaceFiles };
  }

  function openDatabase() {
    if (!indexedDBImpl) return Promise.resolve(null);
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
      let request;
      try { request = indexedDBImpl.open(DB_NAME, DB_VERSION); }
      catch (error) { reject(error); return; }
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(OBJECT_STORE)) {
          const store = database.createObjectStore(OBJECT_STORE, { keyPath: "id" });
          store.createIndex("accountId", "accountId", { unique: false });
          store.createIndex("updatedAt", "updatedAt", { unique: false });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => reject(request.error || new Error("IndexedDB is unavailable."));
      request.onblocked = () => reject(new Error("IndexedDB is blocked by another tab."));
    }).catch(error => {
      databasePromise = null;
      throw error;
    });
    return databasePromise;
  }

  function indexKey(accountId) { return `${prefix}index:${encodeURIComponent(String(accountId || ""))}`; }
  function chatKey(accountId, chatId) { return `${prefix}chat:${encodeURIComponent(String(accountId || ""))}:${encodeURIComponent(String(chatId || ""))}`; }
  function activeKey(accountId) { return `${prefix}active:${encodeURIComponent(String(accountId || ""))}`; }

  function getFallbackIndex(accountId) {
    if (!storage) return [...memoryFallback.values()].filter(chat => chat.accountId === String(accountId)).map(chat => chat.id);
    try {
      const parsed = JSON.parse(storage.getItem(indexKey(accountId)) || "[]");
      return Array.isArray(parsed) ? parsed.filter(id => typeof id === "string").slice(0, 2_000) : [];
    } catch { return []; }
  }

  function saveFallback(record) {
    memoryFallback.set(record.id, record);
    if (!storage) return;
    const ids = getFallbackIndex(record.accountId);
    if (!ids.includes(record.id)) ids.unshift(record.id);
    storage.setItem(chatKey(record.accountId, record.id), JSON.stringify(record));
    storage.setItem(indexKey(record.accountId), JSON.stringify(ids.slice(0, 2_000)));
  }

  function readFallback(accountId, chatId) {
    if (!storage) return memoryFallback.get(chatId)?.accountId === String(accountId) ? memoryFallback.get(chatId) : null;
    try {
      const value = JSON.parse(storage.getItem(chatKey(accountId, chatId)) || "null");
      if (value?.accountId === String(accountId)) return normalizeChatRecord(value, accountId);
    } catch {}
    return null;
  }

  async function list(accountId) {
    const owner = String(accountId || "");
    if (!owner) return [];
    try {
      const database = await openDatabase();
      if (database) {
        const transaction = database.transaction(OBJECT_STORE, "readonly");
        const records = await requestResult(transaction.objectStore(OBJECT_STORE).index("accountId").getAll(owner));
        await transactionComplete(transaction);
        const hydrated = await Promise.all(records.map(record => hydrateWorkspace(record, owner)));
        return hydrated.sort((a, b) => b.updatedAt - a.updatedAt);
      }
    } catch {}
    const fallback = getFallbackIndex(owner).map(id => readFallback(owner, id)).filter(Boolean);
    const hydrated = await Promise.all(fallback.map(record => hydrateWorkspace(record, owner)));
    return hydrated.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function get(accountId, chatId) {
    const owner = String(accountId || "");
    const id = String(chatId || "");
    if (!owner || !id) return null;
    try {
      const database = await openDatabase();
      if (database) {
        const transaction = database.transaction(OBJECT_STORE, "readonly");
        const record = await requestResult(transaction.objectStore(OBJECT_STORE).get(id));
        await transactionComplete(transaction);
        return record?.accountId === owner ? hydrateWorkspace(record, owner) : null;
      }
    } catch {}
    const record = readFallback(owner, id);
    return record ? hydrateWorkspace(record, owner) : null;
  }

  async function save(chat) {
    const record = normalizeChatRecord(chat, chat?.accountId);
    await workspaceStore.save(record.id, record.workspaceFiles);
    const chatRecord = normalizeChatRecord({ ...record, workspaceFiles: [] }, record.accountId);
    try {
      const database = await openDatabase();
      if (database) {
        const transaction = database.transaction(OBJECT_STORE, "readwrite");
        transaction.objectStore(OBJECT_STORE).put(chatRecord);
        await transactionComplete(transaction);
        return record;
      }
    } catch (error) {
      if (!storage) throw new Error(`Could not save this chat in your browser: ${error?.message || "storage failed"}`);
    }
    try { saveFallback(chatRecord); return record; }
    catch (error) { throw new Error(`Could not save this chat in your browser: ${error?.message || "storage is full"}`); }
  }

  async function remove(accountId, chatId) {
    const owner = String(accountId || "");
    const id = String(chatId || "");
    if (!owner || !id) return;
    try {
      const database = await openDatabase();
      if (database) {
        const transaction = database.transaction(OBJECT_STORE, "readwrite");
        const store = transaction.objectStore(OBJECT_STORE);
        const existing = await requestResult(store.get(id));
        if (existing?.accountId === owner) store.delete(id);
        await transactionComplete(transaction);
      }
    } catch {}
    if (memoryFallback.get(id)?.accountId === owner) memoryFallback.delete(id);
    await workspaceStore.remove(id);
    if (storage) {
      try {
        storage.removeItem(chatKey(owner, id));
        storage.setItem(indexKey(owner), JSON.stringify(getFallbackIndex(owner).filter(item => item !== id)));
      } catch {}
    }
    if (getActiveChatId(owner) === id) setActiveChatId(owner, "");
  }

  async function clear(accountId) {
    const owner = String(accountId || "");
    if (!owner) return { deleted: 0 };
    const ids = new Set(getFallbackIndex(owner));
    const accountChatPrefix = `${prefix}chat:${encodeURIComponent(owner)}:`;
    if (storage && Number.isSafeInteger(Number(storage.length))) {
      try {
        for (let index = 0; index < Number(storage.length); index++) {
          const key = storage.key?.(index);
          if (!key?.startsWith(accountChatPrefix)) continue;
          try { ids.add(decodeURIComponent(key.slice(accountChatPrefix.length))); } catch {}
        }
      } catch {}
    }
    for (const record of memoryFallback.values()) if (record?.accountId === owner) ids.add(record.id);
    try {
      const database = await openDatabase();
      if (database) {
        const transaction = database.transaction(OBJECT_STORE, "readonly");
        const records = await requestResult(transaction.objectStore(OBJECT_STORE).index("accountId").getAll(owner));
        await transactionComplete(transaction);
        for (const record of records) if (record?.id) ids.add(record.id);
      }
    } catch {}
    for (const id of ids) await remove(owner, id);
    for (const [id, record] of memoryFallback) if (record?.accountId === owner) memoryFallback.delete(id);
    if (storage) {
      try {
        for (let index = Number(storage.length) - 1; index >= 0; index--) {
          const key = storage.key?.(index);
          if (key === indexKey(owner) || key === activeKey(owner) || key?.startsWith(accountChatPrefix)) storage.removeItem(key);
        }
        storage.removeItem(indexKey(owner));
        storage.removeItem(activeKey(owner));
      } catch {}
    }
    setActiveChatId(owner, "");
    return { deleted: ids.size };
  }

  function getActiveChatId(accountId) {
    if (!storage) return "";
    try { return storage.getItem(activeKey(accountId)) || ""; } catch { return ""; }
  }

  function setActiveChatId(accountId, chatId) {
    if (!storage) return;
    try {
      if (chatId) storage.setItem(activeKey(accountId), String(chatId));
      else storage.removeItem(activeKey(accountId));
    } catch {}
  }

  async function migrateLegacySession(accountId, sessionStorageImpl = globalThis.sessionStorage) {
    try {
      const owner = String(accountId || "");
      const key = `nish-tempaichat-session-v1:${encodeURIComponent(owner)}`;
      const raw = sessionStorageImpl?.getItem(key);
      if (!raw) return null;
      const messages = JSON.parse(raw);
      if (!Array.isArray(messages) || !messages.length) return null;
      const record = createChatRecord(owner, { title: "Restored chat" });
      record.messages = messages.map((message, index) => {
        const stored = sanitizeStoredMessage(message, index);
        if (stored?.artifacts) stored.artifacts = stored.artifacts.map(artifact => {
          const { content: _content, ...metadata } = artifact;
          return { ...metadata, expired: true };
        });
        return stored;
      }).filter(Boolean);
      record.updatedAt = now();
      await save(record);
      sessionStorageImpl.removeItem(key);
      return record;
    } catch { return null; }
  }

  return { list, get, save, remove, clear, getActiveChatId, setActiveChatId, migrateLegacySession };
}

export const CHAT_STORE_LIMITS = Object.freeze({ MAX_TITLE_CHARS, MAX_PINNED_FILES, MAX_PINNED_CHARS, MAX_LOCAL_WORKSPACE_BYTES });
