import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequestGet, onRequestPost } from "../functions/api/chat.js";
import { onRequestGet as communitiesGet, onRequestPost as communitiesPost } from "../functions/api/communities.js";
import { GET as vercelGet } from "../app/api/[[...path]]/route.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("chat API requires an authenticated session before reading chat data", async () => {
  const request = new Request("https://nishproductions.pages.dev/api/chat");
  const response = await onRequestGet({ request, env: {} });
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /log in/i);
});

test("chat API rejects cross-origin mutations", async () => {
  const request = new Request("https://nishproductions.pages.dev/api/chat", {
    method: "POST",
    headers: { origin: "https://untrusted.example", "content-type": "application/json" },
    body: JSON.stringify({ action: "send_friend_request", username: "someone" }),
  });
  const response = await onRequestPost({ request, env: {} });
  assert.equal(response.status, 403);
});

test("community API requires authentication before reading or mutating server data", async () => {
  const get = await communitiesGet({ request: new Request("https://nishproductions.pages.dev/api/communities"), env: {} });
  assert.equal(get.status, 401);
  const post = await communitiesPost({
    request: new Request("https://nishproductions.pages.dev/api/communities", {
      method: "POST", headers: { origin: "https://untrusted.example", "content-type": "application/json" },
      body: JSON.stringify({ action: "create_server", name: "Nope" }),
    }), env: {},
  });
  assert.equal(post.status, 403);
});

test("Vercel API adapter routes chat and community requests to authenticated handlers", async () => {
  const chatRequest = new Request("https://nishcloudphone.vercel.app/api/chat");
  const chatResponse = await vercelGet(chatRequest, { params: Promise.resolve({ path: ["chat"] }) });
  assert.equal(chatResponse.status, 401);
  assert.match((await chatResponse.json()).error, /log in/i);

  const communityRequest = new Request("https://nishcloudphone.vercel.app/api/communities");
  const communityResponse = await vercelGet(communityRequest, { params: Promise.resolve({ path: ["communities"] }) });
  assert.equal(communityResponse.status, 401);
  assert.match((await communityResponse.json()).error, /log in/i);
});

test("Nish Chat exposes DMs, groups, friend and message requests with a square responsive UI", () => {
  const route = read("../cloudflare-pages/src/main.jsx");
  const chat = read("../cloudflare-pages/src/shared/Chat.jsx");
  const styles = read("../cloudflare-pages/src/shared/chat.css");
  const api = read("../functions/api/chat.js");
  const communities = read("../functions/api/communities.js");
  const schema = read("../functions/_lib/db.js");
  const staticSchema = read("../db/schema.sql");

  assert.match(route, /path === "\/chat"\) return <ChatRoute \/>/);
  assert.match(chat, /New message/);
  assert.match(chat, /Create a group/);
  assert.match(chat, /Friend requests/);
  assert.match(chat, /Message requests/);
  assert.match(chat, /Block account/);
  assert.match(api, /case "send_friend_request"/);
  assert.match(api, /case "create_group"/);
  assert.match(api, /case "respond_message_request"/);
  assert.match(api, /case "toggle_reaction"/);
  assert.match(api, /access\.canModerateMessages/);
  const accessCheck = api.match(/async function assertConversationAccess[\s\S]*?\n}\n/);
  assert.ok(accessCheck, "conversation access check exists");
  assert.match(accessCheck[0], /canModerateMessages/);
  assert.doesNotMatch(accessCheck[0], /\bcanModerate\b/);
  assert.match(chat, /canDelete=\{Boolean\(conversation\?\.canManageMessages\)\}/);
  assert.match(api, /case "toggle_bookmark"/);
  assert.match(api, /case "set_notification_preference"/);
  assert.match(chat, /notificationLabel/);
  assert.match(api, /CHANNEL_VIEW_FILTER_SQL/);
  assert.match(api, /request_state='accepted'/);
  assert.match(api, /function getSavedMessages/);
  assert.match(api, /case "save_draft"/);
  assert.match(api, /chat_message_drafts_cloudphone/);
  assert.match(chat, /SavedMessagesPanel/);
  assert.match(chat, /draftFor=/);
  assert.match(api, /case "group_add_members"/);
  assert.match(communities, /case "create_server"/);
  assert.match(communities, /case "update_server"/);
  assert.match(chat, /serverSettings/);
  assert.match(communities, /chat_server_audit_logs_cloudphone/);
  assert.match(chat, /serverAuditLog/);
  assert.match(communities, /case "create_category"/);
  assert.match(communities, /case "create_role"/);
  assert.match(communities, /case "set_member_roles"/);
  assert.match(communities, /case "moderate_member"/);
  assert.match(communities, /chat_server_bans_cloudphone/);
  assert.match(chat, /serverMembers/);
  assert.match(chat, /memberModeration/);
  assert.match(communities, /case "create_channel"/);
  assert.match(communities, /case "update_channel"/);
  assert.match(communities, /case "delete_channel"/);
  assert.match(chat, /channelSettings/);
  assert.match(communities, /case "create_invite"/);
  assert.match(communities, /case "leave_server"/);
  assert.match(communities, /case "delete_server"/);
  assert.match(communities, /bit_or\(role.permission_mask\)/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS chat_messages_cloudphone/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS chat_servers_cloudphone/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS chat_server_roles_cloudphone/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS chat_message_drafts_cloudphone/);
  assert.match(staticSchema, /CREATE TABLE IF NOT EXISTS chat_servers_cloudphone/);
  assert.match(staticSchema, /CREATE TABLE IF NOT EXISTS chat_channel_role_overrides_cloudphone/);
  assert.doesNotMatch(staticSchema, /chat_(?:wallets|transactions|virtual_currency)_cloudphone/i);
  assert.match(styles, /\.chat-app button\s*\{[^}]*border-radius:\s*2px/s);
  assert.match(styles, /@media\s*\(max-width:\s*690px\)/);
  assert.match(styles, /\.chat-saved-list/);
});
