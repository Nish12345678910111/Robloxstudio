import { handlePresenceRequest, presenceOptionsResponse } from "../_lib/presence.js";

export function onRequestOptions({ request }) {
  return presenceOptionsResponse(request);
}

export function onRequest(context) {
  if (context.request.method.toUpperCase() === "OPTIONS") return presenceOptionsResponse(context.request);
  return handlePresenceRequest(context);
}
