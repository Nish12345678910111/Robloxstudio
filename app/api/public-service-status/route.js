import { after } from "next/server.js";
import { onRequestGet as serviceStatusGet } from "../../../functions/api/service-status.js";
import { json } from "../../../functions/_lib/http.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const env = process.env;

/** Public read-only status; the internal guarded handler still validates a server-created proxy credential. */
export async function GET() {
  const connectionKey = String(env.DATABASE_CONNECTION_KEY || "").trim();
  if (Buffer.byteLength(connectionKey, "utf8") < 32) {
    return json({ ok: false, error: "Service status could not be loaded. Please try again shortly." }, 503, {
      "cache-control": "no-store, max-age=0",
    });
  }
  const request = new Request("https://nishcloudphone.vercel.app/api/service-status", {
    method: "GET",
    headers: {
      "x-ncp-api-proxy": "cloudflare-pages",
      "x-database-connection-key": connectionKey,
    },
  });
  return serviceStatusGet({ request, env, scheduleImpl: task => after(task) });
}
