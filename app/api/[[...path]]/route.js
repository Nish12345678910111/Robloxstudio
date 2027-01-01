import { onRequestPost as authPost } from "../../../functions/api/auth.js";
import { onRequestPost as logoutPost } from "../../../functions/api/logout.js";
import { onRequestGet as meGet, onRequestPatch as mePatch, onRequestDelete as meDelete } from "../../../functions/api/me.js";
import { onRequestGet as keysGet } from "../../../functions/api/keys.js";
import { onRequestGet as directiveGet } from "../../../functions/api/phone-directive.js";
import { onRequestGet as phonesGet, onRequestPost as phonesPost } from "../../../functions/api/phones.js";
import { onRequestGet as phoneGet } from "../../../functions/api/phones/[id].js";
import { onRequestPost as phoneStop } from "../../../functions/api/phones/[runId]/stop.js";
import { onRequestDelete as phoneDelete } from "../../../functions/api/phones/[runId]/delete.js";
import { onRequestGet as usersGet, onRequestPost as userPresencePost } from "../../../functions/api/users.js";
import { handlePresenceRequest, presenceOptionsResponse, readPresenceSnapshot } from "../../../functions/_lib/presence.js";
import { onRequestGet as chatGet, onRequestPost as chatPost, onRequestPatch as chatPatch, onRequestDelete as chatDelete } from "../../../functions/api/chat.js";
import { onRequestGet as friendsGet, onRequestPost as friendsPost, onRequestPatch as friendsPatch, onRequestDelete as friendsDelete } from "../../../functions/api/friends.js";
import { onRequestGet as messageRequestsGet, onRequestPost as messageRequestsPost } from "../../../functions/api/message-requests.js";
import { onRequestGet as pushGet, onRequestPost as pushPost, onRequestDelete as pushDelete } from "../../../functions/api/push.js";
import { onRequestGet as youtubeCaptionsGet } from "../../../functions/api/youtube-captions.js";
import { onRequestGet as aiMemoryGet, onRequestPost as aiMemoryPost, onRequestDelete as aiMemoryDelete } from "../../../functions/api/ai-memory.js";
import { onRequestPost as visionPost } from "../../../functions/api/vision.js";
import { onRequestGet as aiArtifactGet, onRequestHead as aiArtifactHead } from "../../../functions/api/ai-artifacts.js";
import { json } from "../../../functions/_lib/http.js";
import { hasValidDatabaseConnectionKey } from "../../../functions/_lib/connection-key.js";
import { dispatchAIDatabaseRequest } from "../../../functions/api/ai-database.js";
import { dispatchFileShareRequest } from "../../../functions/_lib/file-share.js";
import { dispatchGitHubRequest } from "../../../functions/api/github.js";
import { dispatchVercelRequest } from "../../../functions/api/vercel.js";
import { dispatchGoogleWorkspaceRequest } from "../../../functions/api/google.js";
import { dispatchAutoPingerRequest } from "../../../functions/api/autopinger.js";
import { onRequestGet as serviceStatusGet } from "../../../functions/api/service-status.js";
import { onRequestGet as turnstileSiteKeyGet } from "../../../functions/api/turnstile/site-key.js";
import { onRequestGet as authChallengeGet } from "../../../functions/api/auth/challenge.js";
import { after } from "next/server.js";
import { accountLookupOutcome } from "../../../functions/_lib/auth.js";
import { classifyBackendApiPath, reportServerIssue, resolveServerIssue } from "../../../functions/_lib/server-issue-feed.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Keep a bounded duration for the remaining catch-all APIs. AI chat has a dedicated route.
export const maxDuration = 60;

const env = process.env;
function scheduleServerTask(callback) {
  if (typeof callback !== "function") return;
  try { after(callback); }
  catch { void Promise.resolve().then(callback).catch(() => {}); }
}

async function dispatch(request, context, method) {
  const proxyMarker = request.headers.get("x-ncp-api-proxy");
  const trustedPagesProxy = proxyMarker === "cloudflare-pages" &&
    hasValidDatabaseConnectionKey(request.headers.get("x-database-connection-key"), env.DATABASE_CONNECTION_KEY);
  // This app serves only the trusted Cloudflare Pages relay. Reject absent as
  // well as malformed markers so direct Vercel requests cannot spoof client IPs.
  if (!trustedPagesProxy) return json({ error: "unauthorized" }, 401);

  const route = await context?.params || {};
  const parts = Array.isArray(route.path) ? route.path : [];
  if (parts.length === 2 && parts[0] === "ai-artifacts") {
    const params = { id: parts[1] };
    if (method === "GET") return aiArtifactGet({ request, env, params });
    if (method === "HEAD") return aiArtifactHead({ request, env, params });
  }
  if (parts[0] === "file-share") {
    return dispatchFileShareRequest(request, env, parts.slice(1), method);
  }
  if (parts[0] === "ai-database") {
    if (!trustedPagesProxy) return json({ ok: false, error: "Not found." }, 404);
    return dispatchAIDatabaseRequest(request, env, parts.slice(1));
  }
  if (parts[0] === "github") {
    return dispatchGitHubRequest(request, env, parts.slice(1), method);
  }
  if (parts[0] === "vercel") {
    return dispatchVercelRequest(request, env, parts.slice(1), method);
  }
  if (parts[0] === "google") {
    return dispatchGoogleWorkspaceRequest(request, env, parts.slice(1), method);
  }
  if (parts[0] === "autopinger") {
    if (!trustedPagesProxy) return json({ error: "not found" }, 404);
    return dispatchAutoPingerRequest(request, env, parts.slice(1), method);
  }
  if (parts.length === 1 && parts[0] === "service-status" && method === "GET") {
    return serviceStatusGet({ request, env, scheduleImpl: scheduleServerTask });
  }
  if (parts.length === 2 && parts[0] === "turnstile" && parts[1] === "site-key" && method === "GET") {
    return turnstileSiteKeyGet({ request, env });
  }
  if (parts.length === 2 && parts[0] === "auth" && parts[1] === "challenge" && method === "GET") {
    return authChallengeGet({ request, env });
  }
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
  if (parts.length === 2 && parts[0] === "users" && parts[1] === "presence" && method === "POST") {
    return userPresencePost({ request, env });
  }
  if (parts.length === 1 && parts[0] === "presence") {
    // Live telemetry is available only through the authenticated Pages proxy;
    // keep this endpoint separate from the authenticated user-presence API.
    if (!trustedPagesProxy) return json({ error: "not found" }, 404);
    if (method === "OPTIONS") return presenceOptionsResponse(request, { trustedVercelProxy: true });
    return handlePresenceRequest({ request, env, trustedVercelProxy: true });
  }
  if (parts.length === 2 && parts[0] === "presence" && parts[1] === "snapshot") {
    // This read-only aggregate avoids manufacturing a new browser heartbeat just
    // to inspect counts. The Vercel origin is never a public unauthenticated route.
    if (!trustedPagesProxy) return json({ error: "not found" }, 404);
    if (method !== "GET") return json({ error: "method not allowed" }, 405, { allow: "GET" });
    try {
      return json(await readPresenceSnapshot({ env, trustedVercelProxy: true }));
    } catch {
      return json({ error: "Live telemetry is unavailable." }, 503);
    }
  }
  if (parts.length === 1 && parts[0] === "message-requests" && method === "GET") return messageRequestsGet({ request, env });
  if (parts.length === 2 && parts[0] === "message-requests" && method === "POST") return messageRequestsPost({ request, env, params: { numericId: parts[1] } });
  if (parts.length === 1 && parts[0] === "push") {
    if (method === "GET") return pushGet({ request, env });
    if (method === "POST") return pushPost({ request, env });
    if (method === "DELETE") return pushDelete({ request, env });
  }
  if (parts.length === 1 && parts[0] === "youtube-captions" && method === "GET") {
    return youtubeCaptionsGet({ request, env });
  }
  if (parts.length === 1 && parts[0] === "ai-memory") {
    if (method === "GET") return aiMemoryGet({ request, env });
    if (method === "POST") return aiMemoryPost({ request, env });
    if (method === "DELETE") return aiMemoryDelete({ request, env });
  }
  if (parts.length === 1 && parts[0] === "vision" && method === "POST") {
    return visionPost({ request, env, trustedTempAIChat: trustedPagesProxy && request.headers.get("x-ncp-tempaichat-proxy") === "bearer-api" });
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

async function dispatchWithServerIssueReporting(request, context, method) {
  let service = "";
  try { service = classifyBackendApiPath(new URL(request.url).pathname); } catch {}
  try {
    let response = await dispatch(request, context, method);
    const accountOutcome = accountLookupOutcome(request);
    if (accountOutcome === "unavailable") {
      if (service !== "account") scheduleServerTask(() => reportServerIssue("account", "service_unavailable", env));
      // Some handlers preserve their legacy unauthorized response when the
      // account helper catches a store error. Convert only that known failure;
      // invalid or revoked sessions remain indistinguishable 401 responses.
      if (response.status === 401 || response.status === 403) {
        response = json({ error: "Account verification is temporarily unavailable. Please try again shortly.", code: "ACCOUNT_CHECK_UNAVAILABLE" }, 503);
      }
    } else if (accountOutcome === "available" && (service !== "account" || response.status < 500)) {
      scheduleServerTask(() => resolveServerIssue("account", "service_unavailable", env));
    }
    if (service && response.status >= 500) {
      scheduleServerTask(() => reportServerIssue(service, "service_unavailable", env));
    } else if (service && response.status >= 200 && response.status < 400 && accountOutcome !== "unavailable") {
      scheduleServerTask(() => resolveServerIssue(service, "service_unavailable", env));
    }
    return response;
  } catch (error) {
    const accountOutcome = accountLookupOutcome(request);
    if (accountOutcome === "unavailable" && service !== "account") scheduleServerTask(() => reportServerIssue("account", "service_unavailable", env));
    if (service) scheduleServerTask(() => reportServerIssue(service, "service_unavailable", env));
    throw error;
  }
}

export const GET = (request, context) => dispatchWithServerIssueReporting(request, context, "GET");
export const HEAD = (request, context) => dispatchWithServerIssueReporting(request, context, "HEAD");
export const POST = (request, context) => dispatchWithServerIssueReporting(request, context, "POST");
export const PUT = (request, context) => dispatchWithServerIssueReporting(request, context, "PUT");
export const DELETE = (request, context) => dispatchWithServerIssueReporting(request, context, "DELETE");
export const PATCH = (request, context) => dispatchWithServerIssueReporting(request, context, "PATCH");
export const OPTIONS = (request, context) => dispatchWithServerIssueReporting(request, context, "OPTIONS");
