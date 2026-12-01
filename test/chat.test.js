import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequest } from "../functions/api/realtime-chat/[[path]].js";
import { GET as vercelGet } from "../app/api/[[...path]]/route.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("Realtime Chat requires an authenticated session before touching its database", async () => {
  const response = await onRequest({
    request: new Request("https://nishproductions.pages.dev/api/realtime-chat"),
    env: {}, params: { path: [] },
  });
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /sign in/i);
});

test("Realtime Chat blocks cross-origin mutations before database access", async () => {
  const response = await onRequest({
    request: new Request("https://nishproductions.pages.dev/api/realtime-chat/servers", {
      method: "POST",
      headers: { origin: "https://untrusted.example", "content-type": "application/json" },
      body: JSON.stringify({ name: "Nope" }),
    }),
    env: {}, params: { path: ["servers"] },
  });
  assert.equal(response.status, 403);
});

test("Vercel keeps the legacy private-chat API and Realtime Chat API routed separately", async () => {
  const realtime = await vercelGet(
    new Request("https://nishcloudphone.vercel.app/api/realtime-chat"),
    { params: Promise.resolve({ path: ["realtime-chat"] }) },
  );
  assert.equal(realtime.status, 401);

  const legacy = await vercelGet(
    new Request("https://nishcloudphone.vercel.app/api/users/1000001/chat"),
    { params: Promise.resolve({ path: ["users", "1000001", "chat"] }) },
  );
  assert.equal(legacy.status, 401);
});

test("Cloud Phone retains Nish Chat friends and message requests alongside Realtime Chat", () => {
  const cloudflareRoutes = read("../cloudflare-pages/src/main.jsx");
  const dashboard = read("../cloudflare-pages/src/shared/Dashboard.jsx");
  const usersChat = read("../cloudflare-pages/src/shared/UsersChat.jsx");
  const legacyApi = read("../functions/api/chat.js");
  const friendsApi = read("../functions/api/friends.js");
  const requestsApi = read("../functions/api/message-requests.js");

  assert.ok(cloudflareRoutes.includes('if (path === "/chat") return <RealtimeChat />;'));
  assert.ok(cloudflareRoutes.includes("const userChatMatch = path.match("));
  assert.match(dashboard, /<UsersChat user=\{user\} initialUserId=\{initialUserId\}/);
  assert.match(usersChat, /Message requests/);
  assert.match(usersChat, /Incoming friend requests/);
  assert.match(usersChat, /async function friendAction/);
  assert.match(usersChat, /async function respondMessageRequest/);
  assert.match(usersChat, /\/api\/users\//);
  assert.match(legacyApi, /messageRequestStatus/);
  assert.match(friendsApi, /createFriendRequest/);
  assert.match(friendsApi, /respondFriendRequest/);
  assert.match(requestsApi, /listMessageRequests/);
  assert.match(requestsApi, /respondMessageRequest/);
});

test("Realtime Chat shows joined servers, a member roster, direct messages, and edit/delete controls", () => {
  const ui = read("../cloudflare-pages/src/shared/RealtimeChat.jsx");
  const api = read("../functions/api/realtime-chat/[[path]].js");
  const extras = read("../functions/api/realtime-chat/extras.js");
  const schema = read("../functions/_lib/realtime-chat.js");
  const staticSchema = read("../db/realtime-chat.sql");
  const routes = read("../app/api/[[...path]]/route.js");

  assert.match(routes, /if \(parts\[0\] === "realtime-chat"\)/);
  assert.match(ui, /My servers/);
  assert.match(ui, /Direct messages/);
  assert.match(ui, /Show members/);
  assert.match(ui, /server\.members/);
  assert.match(ui, /const openDirect =/);
  assert.match(ui, /method: "PATCH"/);
  assert.match(ui, /method: "DELETE"/);
  assert.match(ui, /\?scope=server/);
  assert.match(ui, /toggleBookmark/);
  assert.match(ui, /\/drafts\//);
  assert.match(api, /realtime_chat_server_messages message SET content/);
  assert.match(api, /realtime_chat_messages message SET content/);
  assert.match(api, /channel_member/);
  assert.match(extras, /member_timed_out/);
  assert.match(extras, /channel_settings_updated/);
  assert.match(extras, /realtime_chat_audit_logs/);
  assert.match(extras, /realtime_chat_dm_bookmarks/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS realtime_chat_channel_members/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS realtime_chat_dm_drafts/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS realtime_chat_notification_overrides/);
  assert.match(staticSchema, /CREATE TABLE IF NOT EXISTS realtime_chat_server_bans/);
  assert.doesNotMatch(schema, /CREATE TABLE IF NOT EXISTS chat_messages_cloudphone\s*\(\s*conversation_id/i);
});
