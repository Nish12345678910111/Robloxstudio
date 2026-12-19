import {
  onRequestFreeGet,
  onRequestFreeOptions,
  onRequestFreePost,
} from "../../../functions/api/ai-chat.js";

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

export async function GET(request) {
  return onRequestFreeGet({ request, env });
}

export async function HEAD(request) {
  const response = onRequestFreeGet({ request, env });
  return new Response(null, { status: response.status, headers: response.headers });
}

export async function OPTIONS(request) {
  return onRequestFreeOptions({ request });
}

export async function POST(request) {
  return onRequestFreePost({ request, env, browserImpl: browsePublicPage, publicJsonImpl: fetchPublicJson });
}
