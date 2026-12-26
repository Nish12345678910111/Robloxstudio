import { getTrustedAIProviderHealth, onRequestPost as aiChatPost } from "../../../functions/api/ai-chat.js";
import { after } from "next/server.js";
import { hasValidDatabaseConnectionKey } from "../../../functions/_lib/connection-key.js";
import { json } from "../../../functions/_lib/http.js";
import { observeAIServiceResponse } from "../service-issue-monitor.js";

async function browsePublicPage(...args) {
  const { browsePublicPage: renderPublicPage } = await import("./headless-browser.js");
  return renderPublicPage(...args);
}

async function fetchPublicJson(...args) {
  const { fetchPublicJson: readPublicJson } = await import("./headless-browser.js");
  return readPublicJson(...args);
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Current-information requests can require several upstream calls before the SSE stream finishes.
export const maxDuration = 300;

const env = process.env;

function trustedPagesProxy(request) {
  return request.headers.get("x-ncp-api-proxy") === "cloudflare-pages" &&
    hasValidDatabaseConnectionKey(request.headers.get("x-database-connection-key"), env.DATABASE_CONNECTION_KEY);
}

export async function GET(request) {
  if (!trustedPagesProxy(request)) return json({ error: "unauthorized" }, 401);
  return getTrustedAIProviderHealth({ request, env });
}

export async function POST(request) {
  const trustedPages = trustedPagesProxy(request);
  const tempAIChatMarker = request.headers.get("x-ncp-tempaichat-proxy");
  const trustedTempAIChat = trustedPages && tempAIChatMarker === "bearer-api";
  if (!trustedPages) return json({ error: "unauthorized" }, 401);
  if (tempAIChatMarker !== null && !trustedTempAIChat) return json({ error: "unauthorized" }, 401);

  const response = await aiChatPost({
    request,
    // The AI provider pool and credentials belong to the Vercel runtime. A
    // trusted Pages relay authenticates this request but never supplies keys.
    env,
    trustedTempAIChat,
    browserImpl: browsePublicPage,
    publicJsonImpl: fetchPublicJson,
  });
  return observeAIServiceResponse(response, "ai_chat", env, { scheduleImpl: task => after(task) });
}
