import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("account edits and global logout invalidate old shared sessions", () => {
  const auth = read("../functions/_lib/auth.js");
  const db = read("../functions/_lib/db.js");
  const logout = read("../functions/api/logout.js");
  const accountApi = read("../functions/api/me.js");
  const nextApi = read("../app/api/[[...path]]/route.js");

  assert.match(auth, /sv: Number\(user\.session_version/);
  assert.match(auth, /Number\(user\.session_version \?\? 1\) !== session\.sessionVersion/);
  assert.match(db, /session_version=session_version\+1/);
  assert.match(db, /ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1/);
  assert.match(db, /WHERE role='admin' LIMIT 1/);
  assert.match(logout, /revokeUserSessions\(user\.id, env\)/);
  assert.match(accountApi, /verifyPassword\(currentPassword, existing\.password_hash\)/);
  assert.match(accountApi, /hashPassword\(newPassword\)/);
  assert.match(accountApi, /appendSessionCookie/);
  assert.match(nextApi, /method === "PATCH"\) return mePatch/);
});

test("account menu is available across all authenticated production areas", () => {
  const menu = read("../cloudflare-pages/src/shared/AccountMenu.jsx");
  const dashboard = read("../cloudflare-pages/src/shared/Dashboard.jsx");
  const phone = read("../cloudflare-pages/src/shared/PhoneRoute.jsx");
  const chat = read("../cloudflare-pages/src/shared/UsersChatPage.jsx");
  const ai = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const login = read("../cloudflare-pages/src/shared/Login.jsx");

  assert.match(menu, /aria-label="Open account menu"/);
  assert.match(menu, /aria-label="Close account menu"/);
  assert.match(menu, /Edit account/);
  assert.match(menu, /Log out everywhere/);
  assert.match(menu, /Delete account/);
  assert.doesNotMatch(menu, /vercel\.app/i);
  assert.match(menu, /CLOUDFLARE_SITE = "https:\/\/nishproductions\.pages\.dev"/);
  assert.match(menu, /href="\/cloudphone\/"/);
  assert.match(menu, /href=\{`\$\{CLOUDFLARE_SITE\}\/chat\/`\}/);
  assert.match(menu, /href=\{`\$\{CLOUDFLARE_SITE\}\/nishaichat\/`\}/);
  assert.match(menu, /currentPassword/);
  assert.match(dashboard, /<AccountMenu user=\{user\} currentProduct="Cloud Phone"/);
  assert.match(phone, /<AccountMenu user=\{state\.user\}/);
  assert.match(chat, /<AccountMenu user=\{account\} currentProduct="Nish Chat"/);
  assert.match(ai, /<AccountMenu user=\{account\} currentProduct="Nish AI Chat"/);
  assert.doesNotMatch(chat, /vercel\.app/i);
  assert.match(chat, /href="\/cloudphone\/"/);
  assert.match(ai, /CLOUDFLARE_CHAT = "https:\/\/nishproductions\.pages\.dev\/chat\/"/);
  assert.match(ai, /href=\{CLOUDFLARE_CHAT\}/);
  assert.match(login, /productTitle === "Nish AI Chat" \? "✧"/);
  assert.match(login, /productTitle === "Nish Chat" \? "✦"/);
  assert.match(login, /href=\{`\$\{authBase\}\/login\$\{nextQuery\}`\}/);
  assert.match(login, /href=\{`\$\{authBase\}\/signup\$\{nextQuery\}`\}/);
});

test("Nish AI Chat saves per-account conversations locally and keeps server transcripts disabled", () => {
  const ai = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const history = read("../cloudflare-pages/src/shared/tempaichat-history.js");
  const store = read("../cloudflare-pages/src/shared/nish-ai-chat-store.js");
  const api = read("../functions/api/ai-chat.js");
  assert.match(ai, /createBrowserChatStore/);
  assert.match(ai, /storeRef\.current\.list\(owner\)/);
  assert.match(ai, /storeRef\.current\.migrateLegacySession\(owner\)/);
  assert.match(ai, /window\.addEventListener\("pagehide", endTemporaryPage\)/);
  assert.match(ai, /buildConversationContext/);
  assert.doesNotMatch(ai, /window\.sessionStorage\.getItem|serializeTemporaryConversation/);
  assert.match(store, /indexedDBImpl = globalThis\.indexedDB/);
  assert.match(store, /localStorage/);
  assert.match(store, /migrateLegacySession/);
  assert.match(store, /MAX_PINNED_CHARS = 24_000/);
  assert.match(history, /MAX_HISTORY_MESSAGES = 64/);
  assert.match(history, /message\.interrupted/);
  assert.doesNotMatch(api, /chat_messages_cloudphone|INSERT INTO|UPDATE .*messages/i);
});
