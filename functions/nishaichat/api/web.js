import { onRequest as verifySharedAPIPassword, onRequestOptions } from "../../tempaichat/api.js";

export { onRequestOptions };

export async function onRequest(context) {
  if (context.request.method.toUpperCase() === "GET") {
    return typeof context.next === "function" ? context.next() : new Response("Not found", { status: 404 });
  }
  return verifySharedAPIPassword(context);
}
