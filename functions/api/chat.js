import { getUser } from "../_lib/auth.js";
import { ensureSchema, findUserByNumericId, getChatMessages, sendChatMessage, editChatMessage, deleteChatMessage, markChatSeen, getFriendship, getMessageRequest, createMessageRequest } from "../_lib/db.js";
import { notifyFriendMessage } from "../_lib/web-push.js";
import { clientIp, json, sameOrigin } from "../_lib/http.js";
import { VPN_MSG, vpnBlocked } from "../_lib/netguard.js";

const LIMIT = 30;
const messageView = (row, me) => ({ id: row.id, senderId: row.sender_id, recipientId: row.recipient_id,
  content: row.deleted_at ? "" : row.content, deleted: Boolean(row.deleted_at), createdAt: row.created_at,
  editedAt: row.edited_at, seenAt: row.seen_at, mine: row.sender_id === me });

async function guard(request, env, mutate = false) {
  if (mutate && !sameOrigin(request)) return { response: json({ error: "Request blocked." }, 403) };
  const user = await getUser(request, env);
  if (!user) return { response: json({ error: "unauthorized" }, 401) };
  if (await vpnBlocked(clientIp(request))) return { response: json({ error: VPN_MSG }, 403) };
  await ensureSchema(env);
  return { user };
}

export async function onRequestGet({ request, env, params }) {
  try {
    const state = await guard(request, env);
    if (state.response) return state.response;
    const { user } = state;
    const numericId = String(params?.numericId || "");
    if (!/^\d{1,18}$/.test(numericId) || Number(numericId) === Number(user.numeric_id)) return json({ error: "User not found." }, 404);
    const other = await findUserByNumericId(numericId, env);
    if (!other) return json({ error: "User not found." }, 404);
    const url = new URL(request.url), beforeAt = url.searchParams.get("before") || null, beforeId = url.searchParams.get("beforeId") || null;
    const friendship = await getFriendship(user.id, other.id, env);
    const incomingRequestStatus = await getMessageRequest(other.id, user.id, env);
    const outgoingRequestStatus = await getMessageRequest(user.id, other.id, env);
    if (incomingRequestStatus === "declined" || outgoingRequestStatus === "declined") return json({ error: "This message request is no longer available." }, 403);
    await markChatSeen(user.id, other.id, env);
    const rows = await getChatMessages(user.id, other.id, beforeAt, beforeId, LIMIT + 1, env);
    const hasMore = rows.length > LIMIT, page = hasMore ? rows.slice(1) : rows;
    const first = page[0];
    return json({ messages: page.map(row => messageView(row, user.id)), hasMore,
      nextCursor: hasMore && first ? { before: first.created_at, beforeId: first.id } : null,
      user: { numericId: Number(other.numeric_id), name: other.name, username: other.username, role: other.role },
      friendshipStatus: friendship?.status || null,
      messageRequestStatus: incomingRequestStatus || outgoingRequestStatus || null,
      incomingMessageRequest: incomingRequestStatus === "pending",
      canReply: friendship?.status === "accepted" || incomingRequestStatus === "accepted" || outgoingRequestStatus === "accepted" || incomingRequestStatus !== "pending" });
  } catch { return json({ error: "Could not load this conversation." }, 503); }
}

export async function onRequestPost({ request, env, params }) {
  try {
    const state = await guard(request, env, true);
    if (state.response) return state.response;
    const { user } = state, numericId = String(params?.numericId || "");
    if (!/^\d{1,18}$/.test(numericId) || Number(numericId) === Number(user.numeric_id)) return json({ error: "User not found." }, 404);
    const other = await findUserByNumericId(numericId, env);
    if (!other) return json({ error: "User not found." }, 404);
    const body = await request.json().catch(() => ({})), content = String(body.content || "").trim();
    if (!content) return json({ error: "Write a message first." }, 400);
    if (content.length > 4000) return json({ error: "Messages can contain up to 4,000 characters." }, 400);
    const friendship = await getFriendship(user.id, other.id, env);
    let requestStatus = null;
    if (friendship?.status !== "accepted") {
      const incomingRequest = await getMessageRequest(other.id, user.id, env);
      const outgoingRequest = await getMessageRequest(user.id, other.id, env);
      if (incomingRequest === "pending") return json({ error: "Accept this message request before replying." }, 403);
      if (incomingRequest === "declined" || outgoingRequest === "declined") return json({ error: "This message request is no longer available." }, 403);
      if (incomingRequest === "accepted" || outgoingRequest === "accepted") {
        requestStatus = "accepted";
      } else {
        requestStatus = outgoingRequest;
        if (!requestStatus) requestStatus = await createMessageRequest(user.id, other.id, env);
        if (requestStatus !== "pending") return json({ error: "This conversation is not available." }, 403);
      }
    }
    const row = await sendChatMessage(user.id, other.id, content, env);
    if (friendship?.status === "accepted") {
      await notifyFriendMessage(other.id, { title: user.name || user.username, body: content.slice(0,120), url: `/user/${user.numeric_id}/chat` }, env).catch(()=>{});
    }
    return json({ ok: true, message: messageView(row, user.id), messageRequestStatus: requestStatus }, 201);
  } catch { return json({ error: "Could not send the message." }, 503); }
}

export async function onRequestPatch({ request, env, params }) {
  try {
    const state = await guard(request, env, true);
    if (state.response) return state.response;
    const content = String((await request.json().catch(() => ({}))).content || "").trim();
    if (!content || content.length > 4000) return json({ error: "Message must contain 1-4,000 characters." }, 400);
    const row = await editChatMessage(String(params?.messageId || ""), state.user.id, content, env);
    return row ? json({ ok: true, message: messageView(row, state.user.id) }) : json({ error: "Message not found or it is not yours." }, 404);
  } catch { return json({ error: "Could not edit the message." }, 503); }
}

export async function onRequestDelete({ request, env, params }) {
  try {
    const state = await guard(request, env, true);
    if (state.response) return state.response;
    const row = await deleteChatMessage(String(params?.messageId || ""), state.user.id, env);
    return row ? json({ ok: true, id: row.id }) : json({ error: "Message not found or it is not yours." }, 404);
  } catch { return json({ error: "Could not delete the message." }, 503); }
}
