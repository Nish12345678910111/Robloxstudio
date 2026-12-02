import test from "node:test";
import assert from "node:assert/strict";
import { GET } from "../app/api/[[...path]]/route.js";

test("Vercel catch-all uses the Cloud Phone session for Nish Chat's private-message API", async () => {
  const request = new Request("https://nishcloudphone.test/api/users/1000001/chat", { method: "GET" });
  const response = await GET(request, { params: Promise.resolve({ path: ["users", "1000001", "chat"] }) });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "unauthorized");
});
