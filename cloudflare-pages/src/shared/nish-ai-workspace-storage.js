const DB_NAME = "nish-ai-chat-workspaces-v1";
const DB_VERSION = 1;
const OBJECT_STORE = "workspaces";
const LOCAL_PREFIX = "nish_ai_workspace_";
export const MAX_LOCAL_WORKSPACE_BYTES = 4 * 1024 * 1024;
const MAX_WORKSPACE_FILES = 50;
const MAX_WORKSPACE_CHARS = 28_000_000;

function safeStorage(storage) {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage || null; } catch { return null; }
}

function safeChatId(value) {
  const id = String(value || "").trim();
  if (!id || id.length > 160 || /[\u0000-\u001f]/.test(id)) throw new Error("A saved workspace needs a valid chat ID.");
  return id;
}

function safePath(value) {
  const raw = String(value || "").trim().replaceAll("\\", "/");
  if (!raw || raw.length > 188 || /^[a-z]:/i.test(raw) || /[\u0000-\u001f]/.test(raw)) return "";
  const parts = raw.split("/");
  if (parts.includes("..")) return "";
  const path = parts.filter(part => part && part !== ".").join("/");
  return path && path.length <= 180 ? path : "";
}

export function normalizeStoredWorkspace(value) {
  const entries = Array.isArray(value)
    ? value.map(file => [file?.filename || file?.path, file?.content])
    : value && typeof value === "object" ? Object.entries(value) : [];
  const files = [];
  const seen = new Set();
  let total = 0;
  for (const [rawPath, rawContent] of entries) {
    const filename = safePath(rawPath);
    if (!filename || seen.has(filename) || typeof rawContent !== "string" || files.length >= MAX_WORKSPACE_FILES) continue;
    const remaining = MAX_WORKSPACE_CHARS - total;
    if (remaining <= 0) break;
    const content = rawContent.slice(0, remaining);
    files.push({ filename, content });
    seen.add(filename);
    total += content.length;
  }
  return files;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Workspace database request failed."));
  });
}

function transactionComplete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Workspace database transaction failed."));
    transaction.onabort = () => reject(transaction.error || new Error("Workspace database transaction was interrupted."));
  });
}

/** Small workspace snapshots use one localStorage entry per chat; snapshots over 4 MiB move to IndexedDB. */
export function createBrowserWorkspaceStore({ indexedDBImpl = globalThis.indexedDB, storage } = {}) {
  const localStorage = safeStorage(storage);
  let databasePromise = null;
  const memoryFallback = new Map();
  const serializedCache = new Map();

  const localKey = chatId => `${LOCAL_PREFIX}${encodeURIComponent(chatId)}`;

  function openDatabase() {
    if (!indexedDBImpl) return Promise.resolve(null);
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
      let request;
      try { request = indexedDBImpl.open(DB_NAME, DB_VERSION); }
      catch (error) { reject(error); return; }
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(OBJECT_STORE)) database.createObjectStore(OBJECT_STORE, { keyPath: "id" });
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => reject(request.error || new Error("Workspace IndexedDB is unavailable."));
      request.onblocked = () => reject(new Error("Workspace IndexedDB is blocked by another tab."));
    }).catch(error => {
      databasePromise = null;
      throw error;
    });
    return databasePromise;
  }

  async function readIndexed(chatId) {
    const database = await openDatabase();
    if (!database) return null;
    const transaction = database.transaction(OBJECT_STORE, "readonly");
    const record = await requestResult(transaction.objectStore(OBJECT_STORE).get(chatId));
    await transactionComplete(transaction);
    return record && record.id === chatId ? normalizeStoredWorkspace(record.files) : null;
  }

  async function writeIndexed(chatId, files) {
    const database = await openDatabase();
    if (!database) throw new Error("This workspace is larger than 4 MiB and IndexedDB is not available in this browser.");
    const transaction = database.transaction(OBJECT_STORE, "readwrite");
    transaction.objectStore(OBJECT_STORE).put({ id: chatId, files });
    await transactionComplete(transaction);
  }

  async function removeIndexed(chatId) {
    try {
      const database = await openDatabase();
      if (!database) return;
      const transaction = database.transaction(OBJECT_STORE, "readwrite");
      transaction.objectStore(OBJECT_STORE).delete(chatId);
      await transactionComplete(transaction);
    } catch {}
  }

  async function save(chatIdValue, value) {
    const chatId = safeChatId(chatIdValue);
    const files = normalizeStoredWorkspace(value);
    const serialized = JSON.stringify(files);
    const byteLength = new TextEncoder().encode(serialized).byteLength;
    if (serializedCache.get(chatId) === serialized) return files;

    if (byteLength <= MAX_LOCAL_WORKSPACE_BYTES && localStorage) {
      try {
        localStorage.setItem(localKey(chatId), serialized);
        await removeIndexed(chatId);
        memoryFallback.set(chatId, files);
        serializedCache.set(chatId, serialized);
        return files;
      } catch {}
    }

    if (byteLength > MAX_LOCAL_WORKSPACE_BYTES) {
      try {
        await writeIndexed(chatId, files);
        try { localStorage?.removeItem(localKey(chatId)); } catch {}
        memoryFallback.set(chatId, files);
        serializedCache.set(chatId, serialized);
        return files;
      } catch (error) {
        if (!indexedDBImpl) throw error;
        // If IndexedDB failed but the small snapshot fits in localStorage, keep a safe fallback.
        if (byteLength <= MAX_LOCAL_WORKSPACE_BYTES && localStorage) {
          try {
            localStorage.setItem(localKey(chatId), serialized);
            memoryFallback.set(chatId, files);
            serializedCache.set(chatId, serialized);
            return files;
          } catch {}
        }
        throw new Error(`Could not save this chat workspace: ${error?.message || "browser storage is unavailable"}`);
      }
    }

    if (indexedDBImpl) {
      try {
        await writeIndexed(chatId, files);
        memoryFallback.set(chatId, files);
        serializedCache.set(chatId, serialized);
        return files;
      } catch {}
    }
    memoryFallback.set(chatId, files);
    serializedCache.set(chatId, serialized);
    return files;
  }

  async function load(chatIdValue, legacyFiles = []) {
    const chatId = safeChatId(chatIdValue);
    if (localStorage) {
      try {
        const serialized = localStorage.getItem(localKey(chatId));
        if (serialized !== null) {
          const files = normalizeStoredWorkspace(JSON.parse(serialized));
          serializedCache.set(chatId, JSON.stringify(files));
          memoryFallback.set(chatId, files);
          return files;
        }
      } catch {}
    }
    try {
      const files = await readIndexed(chatId);
      if (files) {
        serializedCache.set(chatId, JSON.stringify(files));
        memoryFallback.set(chatId, files);
        return files;
      }
    } catch {}
    const legacy = normalizeStoredWorkspace(legacyFiles);
    if (legacy.length) {
      try { return await save(chatId, legacy); } catch {}
    }
    if (memoryFallback.has(chatId)) return memoryFallback.get(chatId);
    return legacy;
  }

  async function remove(chatIdValue) {
    let chatId;
    try { chatId = safeChatId(chatIdValue); } catch { return; }
    memoryFallback.delete(chatId);
    serializedCache.delete(chatId);
    try { localStorage?.removeItem(localKey(chatId)); } catch {}
    await removeIndexed(chatId);
  }

  return { save, load, remove, localKey };
}
