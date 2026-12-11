import { onRequestPost as authPost } from "../../../functions/api/auth.js";
import { onRequestPost as logoutPost } from "../../../functions/api/logout.js";
import { onRequestGet as meGet, onRequestPatch as mePatch, onRequestDelete as meDelete } from "../../../functions/api/me.js";
import { onRequestGet as keysGet } from "../../../functions/api/keys.js";
import { onRequestGet as directiveGet } from "../../../functions/api/phone-directive.js";
import { onRequestGet as phonesGet, onRequestPost as phonesPost } from "../../../functions/api/phones.js";
import { onRequestGet as phoneGet } from "../../../functions/api/phones/[id].js";
import { onRequestPost as phoneStop } from "../../../functions/api/phones/[runId]/stop.js";
import { onRequestDelete as phoneDelete } from "../../../functions/api/phones/[runId]/delete.js";
import { onRequestGet as usersGet, onRequestPost as presencePost } from "../../../functions/api/users.js";
import { onRequestGet as chatGet, onRequestPost as chatPost, onRequestPatch as chatPatch, onRequestDelete as chatDelete } from "../../../functions/api/chat.js";
import { onRequestGet as friendsGet, onRequestPost as friendsPost, onRequestPatch as friendsPatch, onRequestDelete as friendsDelete } from "../../../functions/api/friends.js";
import { onRequestGet as messageRequestsGet, onRequestPost as messageRequestsPost } from "../../../functions/api/message-requests.js";
import { onRequestGet as pushGet, onRequestPost as pushPost, onRequestDelete as pushDelete } from "../../../functions/api/push.js";
import { onRequestPost as aiChatPost } from "../../../functions/api/ai-chat.js";
import { json } from "../../../functions/_lib/http.js";
import { hasValidDatabaseConnectionKey } from "../../../functions/_lib/connection-key.js";
import { envWithTrustedAIProviderKey } from "../../../functions/_lib/ai-proxy.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// AI responses can make multiple provider/search calls before their SSE stream completes.
export const maxDuration = 60;

const env = process.env;
async function dispatch(request, context, method) {
  const proxyMarker = request.headers.get("x-ncp-api-proxy");
  const trustedPagesProxy = proxyMarker === "cloudflare-pages" &&
    hasValidDatabaseConnectionKey(request.headers.get("x-database-connection-key"), env.DATABASE_CONNECTION_KEY);
  if (proxyMarker !== null && !trustedPagesProxy) return json({ error: "unauthorized" }, 401);

  const route = await context?.params || {};
  const parts = Array.isArray(route.path) ? route.path : [];
  if (parts.length === 1 && parts[0] === "auth" && method === "POST") {
    return authPost({ request, env });
  }
  if (parts.length === 1 && parts[0] === "logout" && method === "POST") {
    return logoutPost({ request, env });
  }
  if (parts.length === 1 && parts[0] === "me") {
    if (method === "GET") return meGet({ request, env });
    if (method === "PATCH") return mePatch({ request, env });
    if (method === "DELETE") return meDelete({ request, env });
  }
  if (parts.length === 1 && parts[0] === "users") {
    if (method === "GET") return usersGet({ request, env });
  }
  if (parts.length === 1 && parts[0] === "presence" && method === "POST") return presencePost({ request, env });
  if (parts.length === 1 && parts[0] === "message-requests" && method === "GET") return messageRequestsGet({ request, env });
  if (parts.length === 2 && parts[0] === "message-requests" && method === "POST") return messageRequestsPost({ request, env, params: { numericId: parts[1] } });
  if (parts.length === 1 && parts[0] === "push") {
    if (method === "GET") return pushGet({ request, env });
    if (method === "POST") return pushPost({ request, env });
    if (method === "DELETE") return pushDelete({ request, env });
  }
  if (parts.length === 1 && parts[0] === "ai-chat" && method === "POST") {
    return aiChatPost({ request, env: envWithTrustedAIProviderKey(request, env, trustedPagesProxy) });
  }
  if (parts.length === 1 && parts[0] === "friends") {
    if (method === "GET") return friendsGet({ request, env });
    if (method === "POST") return friendsPost({ request, env });
  }
  if (parts.length === 2 && parts[0] === "friends") {
    if (method === "PATCH") return friendsPatch({ request, env, params: { numericId: parts[1] } });
    if (method === "DELETE") return friendsDelete({ request, env, params: { numericId: parts[1] } });
  }
  if (parts.length === 3 && parts[0] === "users" && parts[2] === "chat") {
    if (method === "GET") return chatGet({ request, env, params: { numericId: parts[1] } });
    if (method === "POST") return chatPost({ request, env, params: { numericId: parts[1] } });
  }
  if (parts.length === 2 && parts[0] === "chat") {
    if (method === "PATCH") return chatPatch({ request, env, params: { messageId: parts[1] } });
    if (method === "DELETE") return chatDelete({ request, env, params: { messageId: parts[1] } });
  }
  if (parts.length === 1 && parts[0] === "phone-directive" && method === "GET") {
    return directiveGet({ request, env });
  }
  if (parts.length === 1 && parts[0] === "keys" && method === "GET") {
    return keysGet({ request, env });
  }
  if (parts.length === 1 && parts[0] === "phones") {
    if (method === "GET") return phonesGet({ request, env });
    if (method === "POST") return phonesPost({ request, env });
  }
  if (parts.length === 2 && parts[0] === "phones" && method === "GET") {
    return phoneGet({ request, env, params: { id: parts[1] } });
  }
  if (parts.length === 3 && parts[0] === "phones" && parts[2] === "stop" && method === "POST") {
    return phoneStop({ request, env, params: { runId: parts[1] } });
  }
  if (parts.length === 3 && parts[0] === "phones" && parts[2] === "delete" && method === "DELETE") {
    return phoneDelete({ request, env, params: { runId: parts[1] } });
  }
  return json({ error: "not found" }, 404);
}

export const GET = (request, context) => dispatch(request, context, "GET");
export const POST = (request, context) => dispatch(request, context, "POST");
export const DELETE = (request, context) => dispatch(request, context, "DELETE");
export const PATCH = (request, context) => dispatch(request, context, "PATCH");
