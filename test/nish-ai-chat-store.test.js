import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserWorkspaceStore, MAX_LOCAL_WORKSPACE_BYTES } from "../cloudflare-pages/src/shared/nish-ai-workspace-storage.js";
import {
  cleanChatTitle,
  createBrowserChatStore,
  createChatRecord,
  normalizeChatRecord,
  suggestedChatTitle,
} from "../cloudflare-pages/src/shared/nish-ai-chat-store.js";

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(key); },
    values,
  };
}

test("browser-saved chats persist through the localStorage fallback and remain isolated by account", async () => {
  const storage = memoryStorage();
  const store = createBrowserChatStore({ indexedDBImpl: null, storage });
  const chat = createChatRecord("account-a", { title: "A deliberately long user-selected title with many words" });
  chat.titleSource = "user";
  chat.messages = [
    { id: "user-1", role: "user", content: "Remember the blue garden." },
    { id: "assistant-1", role: "assistant", content: "I will remember it.", artifacts: [{ id: "file-1", filename: "garden.pdf", mediaType: "application/pdf", content: "temporary file bytes" }] },
  ];
  chat.memorySummary = "The user is planning a blue garden.";
  chat.memoryThrough = 1;
  chat.pinnedFiles = [{ filename: "notes/plan.md", content: "Use blue flowers." }];
  chat.workspaceFiles = [{ filename: "src/main.lua", content: "print('hello')" }];

  const saved = await store.save(chat);
  assert.equal(saved.title, "A deliberately long user-selected title with many words");
  assert.equal(saved.titleSource, "user");
  assert.equal(saved.messages[1].artifacts[0].expired, undefined);
  assert.equal(saved.messages[1].artifacts[0].content, "temporary file bytes");
  assert.match(JSON.stringify(saved), /temporary file bytes/);

  const delivery = normalizeChatRecord({
    id: "delivery-chat",
    accountId: "account-a",
    messages: [{
      id: "delivery-answer",
      role: "assistant",
      content: "The report is ready.",
      artifacts: [{ id: "33333333-3333-4333-8333-333333333333", filename: "report.txt", mediaType: "text/plain", content: "delivered bytes" }],
      pinnedArtifacts: [{ id: "33333333-3333-4333-8333-333333333333", filename: "report.txt", mediaType: "text/plain", byteLength: 15, extra: "discarded" }],
    }],
  }, "account-a");
  assert.deepEqual(delivery.messages[0].pinnedArtifacts, [{ id: "33333333-3333-4333-8333-333333333333", filename: "report.txt", mediaType: "text/plain", byteLength: 15 }]);
  assert.equal(JSON.stringify(delivery.messages[0].pinnedArtifacts).includes("delivered bytes"), false);
  const unsafeDelivery = normalizeChatRecord({
    id: "unsafe-delivery-chat",
    accountId: "account-a",
    messages: [{
      id: "unsafe-answer", role: "assistant", content: "",
      pinnedArtifacts: [
        { id: "not-a-uuid", filename: "unsafe.txt", mediaType: "text/plain", byteLength: 5 },
        { id: "44444444-4444-4444-8444-444444444444", filename: "../unsafe.txt", mediaType: "text/plain", byteLength: 5 },
      ],
    }],
  }, "account-a");
  assert.equal(unsafeDelivery.messages[0].pinnedArtifacts, undefined);

  const pinnedArtifactId = index => `77777777-7777-4777-8777-${String(index).padStart(12, "0")}`;
  const boundedRefs = normalizeChatRecord({
    id: "bounded-delivery-chat",
    accountId: "account-a",
    messages: [{ id: "bounded-answer", role: "assistant", content: "",
      pinnedArtifacts: Array.from({ length: 21 }, (_, index) => ({
        id: pinnedArtifactId(index + 1), filename: `file-${index + 1}.txt`, mediaType: "text/plain", byteLength: 1,
      })),
    }],
  }, "account-a");
  assert.equal(boundedRefs.messages[0].pinnedArtifacts.length, 20);
  assert.equal(boundedRefs.messages[0].pinnedArtifacts[0].id, pinnedArtifactId(2), "persistence keeps only the newest 20 confirmations");
  const byteBoundedRefs = normalizeChatRecord({
    id: "byte-bounded-delivery-chat",
    accountId: "account-a",
    messages: [{ id: "byte-bounded-answer", role: "assistant", content: "",
      pinnedArtifacts: [
        { id: pinnedArtifactId(30), filename: "large-a.pdf", mediaType: "application/pdf", byteLength: 5 * 1024 * 1024 },
        { id: pinnedArtifactId(31), filename: "large-b.pdf", mediaType: "application/pdf", byteLength: 5 * 1024 * 1024 + 1 },
        { id: pinnedArtifactId(32), filename: "unsafe.txt", mediaType: "text/plain\r\nset-cookie: leaked", byteLength: 1 },
      ],
    }],
  }, "account-a");
  assert.deepEqual(byteBoundedRefs.messages[0].pinnedArtifacts.map(file => file.id), [pinnedArtifactId(30)],
    "stored references enforce the aggregate 10 MiB cap and reject header-injection MIME values");

  const loaded = await store.get("account-a", chat.id);
  assert.equal(loaded.memorySummary, chat.memorySummary);
  assert.equal(loaded.workspaceFiles[0].filename, "src/main.lua");
  assert.equal(loaded.pinnedFiles[0].content, "Use blue flowers.");
  assert.equal(await store.get("account-b", chat.id), null);
  assert.equal((await store.list("account-a")).length, 1);
  assert.throws(() => normalizeChatRecord({ ...chat, accountId: "account-b" }, "account-a"), /does not belong/);

  store.setActiveChatId("account-a", chat.id);
  assert.equal(store.getActiveChatId("account-a"), chat.id);
  await store.remove("account-a", chat.id);
  assert.equal(await store.get("account-a", chat.id), null);
  assert.equal(store.getActiveChatId("account-a"), "");
});

test("legacy tab transcripts migrate once into browser-saved chat history", async () => {
  const store = createBrowserChatStore({ indexedDBImpl: null, storage: memoryStorage() });
  const session = memoryStorage();
  const accountId = "legacy account";
  const key = `nish-tempaichat-session-v1:${encodeURIComponent(accountId)}`;
  session.setItem(key, JSON.stringify([
    { id: "legacy-user", role: "user", content: "Please remember this old chat." },
    { id: "legacy-assistant", role: "assistant", content: "I found the old transcript.", artifacts: [{ filename: "old.txt", mediaType: "text/plain", content: "not migrated" }] },
  ]));

  const migrated = await store.migrateLegacySession(accountId, session);
  assert.ok(migrated);
  assert.equal(migrated.title, "Restored chat");
  assert.equal(migrated.messages.length, 2);
  assert.equal(migrated.messages[1].artifacts[0].expired, true);
  assert.equal(session.getItem(key), null);
  assert.equal((await store.list(accountId))[0].id, migrated.id);
  assert.equal(await store.migrateLegacySession(accountId, session), null);
});

test("titles stay readable, user renames are preserved, and saved file paths are safe", () => {
  const title = "A user-chosen title with several specific descriptive words preserved";
  assert.equal(cleanChatTitle(`  ${title}  `), title);
  assert.equal(cleanChatTitle("  Hello\n<world>  "), "Hello world");
  assert.equal(cleanChatTitle("  ", ""), "");
  assert.equal(suggestedChatTitle("Create a detailed garden plan with a blue border and a pond."), "Create a detailed garden plan with a blue");

  const normalized = normalizeChatRecord({
    id: "chat-1",
    accountId: "owner",
    title,
    titleSource: "user",
    workspaceFiles: [
      { filename: "src/main.lua", content: "print('hello')" },
      { filename: "../private.txt", content: "unsafe" },
    ],
  }, "owner");
  assert.equal(normalized.title, title);
  assert.equal(normalized.titleSource, "user");
  assert.deepEqual(normalized.workspaceFiles, [{ filename: "src/main.lua", content: "print('hello')" }]);
  assert.throws(() => normalizeChatRecord({ id: "chat-1", accountId: "someone-else" }, "owner"), /does not belong/);
});

test("the in-memory fallback supports chat operations when browser storage APIs are blocked", async () => {
  const store = createBrowserChatStore({ indexedDBImpl: null, storage: null });
  const chat = createChatRecord("owner", { title: "Private draft" });
  await store.save(chat);
  assert.equal((await store.list("owner"))[0].title, "Private draft");
  assert.equal((await store.get("owner", chat.id)).id, chat.id);
  await store.remove("owner", chat.id);
  assert.deepEqual(await store.list("owner"), []);
});

function memoryIndexedDB() {
  const databases = new Map();
  return {
    open(name) {
      let database = databases.get(name);
      let upgraded = false;
      if (!database) {
        const records = new Map();
        const stores = new Set();
        database = {
          objectStoreNames: { contains: store => stores.has(store) },
          createObjectStore(store) { stores.add(store); },
          close() {},
          transaction(_storeName, mode) {
            const transaction = {};
            transaction.objectStore = () => ({
              get(key) {
                const request = {};
                setTimeout(() => { request.result = records.get(key); request.onsuccess?.(); setTimeout(() => transaction.oncomplete?.(), 0); }, 0);
                return request;
              },
              put(value) {
                if (mode !== "readwrite") throw new Error("read-only transaction");
                records.set(value.id, structuredClone(value));
                setTimeout(() => transaction.oncomplete?.(), 0);
              },
              delete(key) {
                if (mode !== "readwrite") throw new Error("read-only transaction");
                records.delete(key);
                setTimeout(() => transaction.oncomplete?.(), 0);
              },
            });
            return transaction;
          },
        };
        databases.set(name, database);
        upgraded = true;
      }
      const request = {};
      setTimeout(() => {
        request.result = database;
        if (upgraded) request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };
}

test("each chat workspace uses localStorage up to 4 MiB and IndexedDB above that threshold", async () => {
  assert.equal(MAX_LOCAL_WORKSPACE_BYTES, 4 * 1024 * 1024);
  const storage = memoryStorage();
  const indexedDBImpl = memoryIndexedDB();
  const chatId = "per-chat-workspace";
  const localStore = createBrowserWorkspaceStore({ indexedDBImpl: null, storage });
  await localStore.save(chatId, [{ filename: "small.txt", content: "saved in local storage" }]);
  assert.equal(JSON.parse(storage.getItem(localStore.localKey(chatId)))[0].filename, "small.txt");

  const largeContent = "x".repeat(MAX_LOCAL_WORKSPACE_BYTES + 16);
  const largeStore = createBrowserWorkspaceStore({ indexedDBImpl, storage });
  await largeStore.save(chatId, [{ filename: "large.txt", content: largeContent }]);
  assert.equal(storage.getItem(largeStore.localKey(chatId)), null);
  const reloadedStore = createBrowserWorkspaceStore({ indexedDBImpl, storage });
  const loaded = await reloadedStore.load(chatId);
  assert.equal(loaded[0].filename, "large.txt");
  assert.equal(loaded[0].content.length, largeContent.length);

  const unavailable = createBrowserWorkspaceStore({ indexedDBImpl: null, storage: memoryStorage() });
  await assert.rejects(unavailable.save("large-chat", [{ filename: "large.txt", content: largeContent }]), /larger than 4 MiB and IndexedDB is not available/);
});

test("a tool still marked running when the chat is saved is restored as interrupted so Continue can resume it", async () => {
  const storage = memoryStorage();
  const store = createBrowserChatStore({ indexedDBImpl: null, storage });
  const chat = createChatRecord("account-a");
  chat.messages = [
    { id: "user-1", role: "user", content: "Run the script and check its output." },
    {
      id: "assistant-1",
      role: "assistant",
      content: "",
      toolUsage: [
        { key: "tool-1", name: "run_virtual_cli", state: "running", summary: "Working in your browser", command: "node script.js", stdout: "", stderr: "" },
        { key: "tool-2", name: "calculate", state: "complete", summary: "4" },
      ],
    },
  ];
  await store.save(chat);
  const restored = (await store.list("account-a"))[0];
  const assistant = restored.messages[1];
  assert.equal(assistant.interrupted, true, "reload mid-tool must surface the interrupted state that enables Continue");
  assert.equal(assistant.toolUsage[0].state, "failed");
  assert.equal(assistant.toolUsage[0].summary, "Interrupted");
  assert.equal(assistant.toolUsage[1].state, "complete", "settled tools are preserved as they were");
});

test("completed tool activity round-trips without being marked interrupted", () => {
  const record = normalizeChatRecord({
    id: "chat-1",
    accountId: "account-a",
    title: "Done",
    messages: [
      { id: "user-1", role: "user", content: "Add two numbers." },
      { id: "assistant-1", role: "assistant", content: "4", toolUsage: [{ key: "tool-1", name: "calculate", state: "complete", summary: "4" }] },
    ],
  }, "account-a");
  assert.equal(record.messages[1].interrupted, undefined);
  assert.equal(record.messages[1].toolUsage[0].state, "complete");
});
