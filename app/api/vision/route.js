import { onRequestPost as visionPost } from "../../../functions/api/vision.js";
import { hasValidDatabaseConnectionKey } from "../../../functions/_lib/connection-key.js";
import { json } from "../../../functions/_lib/http.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

const env = process.env;

export async function POST(request) {
  const proxyMarker = request.headers.get("x-ncp-api-proxy");
  const trustedPagesProxy = proxyMarker === "cloudflare-pages" &&
    hasValidDatabaseConnectionKey(request.headers.get("x-database-connection-key"), env.DATABASE_CONNECTION_KEY);
  const tempAIChatMarker = request.headers.get("x-ncp-tempaichat-proxy");
  const trustedTempAIChat = trustedPagesProxy && tempAIChatMarker === "bearer-api";
  if (proxyMarker !== null && !trustedPagesProxy) return json({ ok: false, error: "unauthorized", code: "UNAUTHORIZED" }, 401);
  if (tempAIChatMarker !== null && !trustedTempAIChat) return json({ ok: false, error: "unauthorized", code: "UNAUTHORIZED" }, 401);

  return visionPost({ request, env, trustedTempAIChat });
}
