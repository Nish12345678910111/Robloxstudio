import { getTrustedAIProviderHealth, onRequestPost as aiChatPost } from "../../../functions/api/ai-chat.js";
import { hasValidDatabaseConnectionKey } from "../../../functions/_lib/connection-key.js";
import { json } from "../../../functions/_lib/http.js";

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

export async function GET(request) {
  return getTrustedAIProviderHealth({ request, env });
}

export async function POST(request) {
  const proxyMarker = request.headers.get("x-ncp-api-proxy");
  const trustedPagesProxy = proxyMarker === "cloudflare-pages" &&
    hasValidDatabaseConnectionKey(request.headers.get("x-database-connection-key"), env.DATABASE_CONNECTION_KEY);
  const tempAIChatMarker = request.headers.get("x-ncp-tempaichat-proxy");
  const trustedTempAIChat = trustedPagesProxy && tempAIChatMarker === "bearer-api";
  if (proxyMarker !== null && !trustedPagesProxy) return json({ error: "unauthorized" }, 401);
  if (tempAIChatMarker !== null && !trustedTempAIChat) return json({ error: "unauthorized" }, 401);

  return aiChatPost({
    request,
    // The AI provider pool and credentials belong to the Vercel runtime. A
    // trusted Pages relay authenticates this request but never supplies keys.
    env,
    trustedTempAIChat,
    browserImpl: browsePublicPage,
    publicJsonImpl: fetchPublicJson,
  });
}
