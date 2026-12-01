import test from "node:test";
import assert from "node:assert/strict";
import { GET } from "../app/api/[[...path]]/route.js";

test("Vercel catch-all adapter forwards Realtime Chat to its authenticated Pages handler", async () => {
  const request = new Request("https://nishcloudphone.test/api/realtime-chat", { method: "GET" });
  const response = await GET(request, { params: Promise.resolve({ path: ["realtime-chat"] }) });
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /sign in/i);
});
