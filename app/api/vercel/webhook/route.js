import { handleVercelWebhookRequest } from "../../../../functions/_lib/vercel-webhook.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function POST(request) {
  return handleVercelWebhookRequest(request, process.env);
}
