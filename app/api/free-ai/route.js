import { after } from "next/server.js";
import {
  onRequestFreeGet,
  onRequestFreeOptions,
  onRequestFreePost,
} from "../../../functions/api/ai-chat.js";
import { hasValidDatabaseConnectionKey } from "../../../functions/_lib/connection-key.js";
import { json } from "../../../functions/_lib/http.js";
import { observeAIServiceResponse } from "../service-issue-monitor.js";

async function browsePublicPage(...args) {
  const { browsePublicPage: renderPublicPage } = await import("../ai-chat/headless-browser.js");
  return renderPublicPage(...args);
}

async function fetchPublicJson(...args) {
  const { fetchPublicJson: readPublicJson } = await import("../ai-chat/headless-browser.js");
  return readPublicJson(...args);
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const env = process.env;
const MAX_ACTIVE_FREE_AI_REQUESTS = 4;
const FREE_AI_CAPACITY_RETRY_SECONDS = 3;
let activeFreeAIRequests = 0;

function trustedPagesProxy(request) {
  return request.headers.get("x-ncp-api-proxy") === "cloudflare-pages" &&
    hasValidDatabaseConnectionKey(
      request.headers.get("x-database-connection-key"),
      String(env.DATABASE_CONNECTION_KEY || "").trim(),
    );
}

function unauthorizedResponse() {
  return json({ error: "unauthorized" }, 401);
}

function capacityLimitedResponse() {
  return new Response(JSON.stringify({
    ok: false,
    error: "The free AI service is busy. Please retry shortly.",
    code: "FREE_AI_CAPACITY_LIMIT",
  }), {
    status: 503,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
      "access-control-allow-headers": "Content-Type",
      "access-control-expose-headers": "Retry-After, X-Request-Id",
      "cache-control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      "retry-after": String(FREE_AI_CAPACITY_RETRY_SECONDS),
      "x-request-id": crypto.randomUUID(),
      "x-content-type-options": "nosniff",
      vary: "Origin",
    },
  });
}

function holdCapacityUntilResponseEnds(response, release) {
  if (!response.body) {
    release();
    return response;
  }

  let reader;
  try { reader = response.body.getReader(); }
  catch {
    release();
    return response;
  }

  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          release();
          controller.close();
        } else controller.enqueue(value);
      } catch (error) {
        release();
        controller.error(error);
      }
    },
    cancel(reason) {
      release();
      return reader.cancel(reason);
    },
  });

  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export async function GET(request) {
  if (!trustedPagesProxy(request)) return unauthorizedResponse();
  return onRequestFreeGet({ request, env });
}

export async function HEAD(request) {
  if (!trustedPagesProxy(request)) return new Response(null, { status: 401, headers: { "cache-control": "no-store" } });
  const response = await onRequestFreeGet({ request, env });
  return new Response(null, { status: response.status, headers: response.headers });
}

export async function OPTIONS(request) {
  if (!trustedPagesProxy(request)) return unauthorizedResponse();
  return onRequestFreeOptions({ request });
}

export async function POST(request) {
  if (!trustedPagesProxy(request)) return unauthorizedResponse();
  if (activeFreeAIRequests >= MAX_ACTIVE_FREE_AI_REQUESTS) return capacityLimitedResponse();

  activeFreeAIRequests++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeFreeAIRequests = Math.max(0, activeFreeAIRequests - 1);
  };

  try {
    const response = await onRequestFreePost({ request, env, browserImpl: browsePublicPage, publicJsonImpl: fetchPublicJson });
    return holdCapacityUntilResponseEnds(observeAIServiceResponse(response, "free_ai", env, { scheduleImpl: task => after(task) }), release);
  } catch (error) {
    release();
    throw error;
  }
}
