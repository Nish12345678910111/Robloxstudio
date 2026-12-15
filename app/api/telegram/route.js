import { after } from "next/server";
import { createTelegramWebhookHandler } from "../../../functions/_lib/telegram-webhook.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const handleTelegramWebhook = createTelegramWebhookHandler({
  // Acknowledge Telegram quickly, then use Vercel's request-scoped after hook
  // to finish bounded AI streaming and Telegram delivery in the same invocation.
  schedule: callback => after(callback),
});

export async function POST(request) {
  return handleTelegramWebhook(request, process.env);
}
