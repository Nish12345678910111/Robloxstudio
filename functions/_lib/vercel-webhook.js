import { createHmac, timingSafeEqual } from "node:crypto";
import { vercelConnectorStore } from "./vercel-connector-db.js";

export const VERCEL_WEBHOOK_MAX_BODY_BYTES = 512 * 1024;

export function verifyVercelWebhookSignature(rawBody, signature, clientSecret) {
  if (!(rawBody instanceof Uint8Array) || typeof signature !== "string" || typeof clientSecret !== "string" || !clientSecret.trim()) return false;
  if (!/^[a-f0-9]{40}$/i.test(signature)) return false;
  const supplied = Buffer.from(signature, "hex");
  const expected = createHmac("sha1", clientSecret).update(rawBody).digest();
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

class BodyTooLargeError extends Error {}

async function readBoundedBody(request, maximumBytes) {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel().catch(() => {});
        throw new BodyTooLargeError("Webhook body exceeds the allowed size.");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock?.();
  }
  return Buffer.concat(chunks, totalBytes);
}

function response(status, body = "") {
  return new Response(body, {
    status,
    headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
  });
}

export async function handleVercelWebhookRequest(request, env = {}, store = vercelConnectorStore) {
  if (request?.method !== "POST") return response(405, "Method not allowed.");

  const clientSecret = String(env?.VERCEL_OAUTH_CLIENT_SECRET || "").trim();
  if (!clientSecret) return response(503, "Webhook verification is not configured.");

  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > VERCEL_WEBHOOK_MAX_BODY_BYTES) return response(413, "Webhook body is too large.");

  let rawBody;
  try {
    rawBody = await readBoundedBody(request, VERCEL_WEBHOOK_MAX_BODY_BYTES);
  } catch (error) {
    return response(error instanceof BodyTooLargeError ? 413 : 400, "Invalid webhook body.");
  }

  const signature = request.headers.get("x-vercel-signature") || "";
  if (!verifyVercelWebhookSignature(rawBody, signature, clientSecret)) return response(401, "Invalid webhook signature.");

  let event;
  try { event = JSON.parse(rawBody.toString("utf8")); }
  catch { return response(400, "Invalid webhook JSON."); }
  if (!event || typeof event !== "object" || Array.isArray(event) || typeof event.type !== "string") return response(400, "Invalid webhook event.");

  if (event.type === "integration-configuration.removed") {
    const installationId = event.payload?.configuration?.id;
    if (typeof installationId !== "string" || !/^[A-Za-z0-9_-]{1,120}$/.test(installationId)) return response(400, "Invalid integration configuration event.");
    try { await store.disconnectInstallation(installationId, env); }
    catch { return response(503, "Webhook processing is temporarily unavailable."); }
  }

  // Other signed Marketplace events are intentionally acknowledged without
  // storing their payloads or taking unrelated actions.
  return response(200);
}
