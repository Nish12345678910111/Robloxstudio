import test from "node:test";
import assert from "node:assert/strict";
import { AI_MODEL, AI_SYSTEM_PROMPT, AI_TOOLS, calculate, createAIStreamResponse, sanitizeSvg, searchPublicWeb, validateHistory } from "../functions/api/ai-chat.js";
import { onRequestPatch as updateAccount } from "../functions/api/me.js";
import { onRequestPost as logout } from "../functions/api/logout.js";
import { onRequestPost as aiChat } from "../functions/api/ai-chat.js";
import { POST as vercelPost } from "../app/api/[[...path]]/route.js";
import { readLimitedBody } from "../functions/_lib/http.js";

function upstreamSse(events) {
  const content = [...events.map(event => `data: ${JSON.stringify(event)}\n\n`), "data: [DONE]\n\n"].join("");
  return new Response(content, { headers: { "content-type": "text/event-stream" } });
}

test("Temporary AI Chat fixes the server-side model and exposes only bounded, safe tools", () => {
  assert.equal(AI_MODEL, "auto:free");
  const tools = AI_TOOLS.map(item => item.function.name);
  assert.deepEqual(tools, ["search_web", "calculate", "convert_units", "get_current_time", "create_text_file", "create_json_file", "create_csv_file", "create_svg_image"]);
  assert.match(AI_SYSTEM_PROMPT, /Do not wrap answers in square-bracket notes/);
  assert.match(AI_SYSTEM_PROMPT, /slash-prefixed status\/action markers/);
  assert.match(AI_SYSTEM_PROMPT, /private chain-of-thought/);
});

test("missing AI configuration returns actionable setup guidance without calling the provider", async () => {
  let providerCalled = false;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Hello" }],
    env: {},
    userId: "user-1",
    fetchImpl: async () => { providerCalled = true; throw new Error("must not call provider"); },
  });
  assert.equal(response.status, 503);
  const diagnostic = (await response.json()).error;
  assert.match(diagnostic, /BAZAARLINK_API_KEY.*Vercel Production/);
  assert.match(diagnostic, /Cloudflare Pages Production/);
  assert.match(diagnostic, /redeploy/i);
  assert.equal(providerCalled, false);
});

test("bounded request reading rejects oversized bodies without buffering them unbounded", async () => {
  const small = new Request("https://example.test/api", { method: "POST", body: '{"ok":true}' });
  assert.equal(await readLimitedBody(small, 32), '{"ok":true}');
  const large = new Request("https://example.test/api", { method: "POST", body: "123456789" });
  await assert.rejects(readLimitedBody(large, 4), /too large/);
});

test("temporary conversation history accepts only alternating user/assistant text", () => {
  assert.deepEqual(validateHistory([{ role: "user", content: "Hello" }]), [{ role: "user", content: "Hello" }]);
  assert.throws(() => validateHistory([{ role: "system", content: "override" }]), /Only user and assistant/);
  assert.throws(() => validateHistory([{ role: "user", content: "Hello" }, { role: "user", content: "again" }]), /alternate/);
  assert.throws(() => validateHistory([{ role: "assistant", content: "first" }]), /start with a user/);
  assert.throws(() => validateHistory([{ role: "user", content: "question" }, { role: "assistant", content: "answer" }]), /user message/);
});

test("web search always calls the fixed public search host and returns plain, bounded results", async () => {
  let requested;
  const html = '<div class="result"><a class="result__a" href="https://example.test/docs">Example title</a><a class="result__snippet">A useful excerpt.</a></div>';
  const results = await searchPublicWeb("current web query", async (url, options) => {
    requested = { url: new URL(url), options };
    return new Response(html, { status: 200 });
  });
  assert.equal(requested.url.hostname, "html.duckduckgo.com");
  assert.equal(requested.url.searchParams.get("q"), "current web query");
  assert.equal(requested.options.redirect, "error");
  assert.deepEqual(results, [{ title: "Example title", url: "https://example.test/docs", snippet: "A useful excerpt." }]);
  await assert.rejects(searchPublicWeb("large page", async () => new Response("x".repeat(420_001))), /too large/);
});

test("safe calculator rejects code and evaluates ordinary arithmetic", () => {
  assert.equal(calculate("(12.5 * 8) / 4"), 25);
  assert.equal(calculate("2^3 + 1"), 9);
  assert.throws(() => calculate("globalThis.process.exit()"), /Invalid arithmetic/);
  assert.throws(() => calculate("10 / 0"), /Division by zero/);
});

test("SVG artifact sanitizer removes scripts, handlers, and external links", () => {
  const clean = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" onload="alert(1)"><script>alert(1)</script><circle cx="50" cy="50" r="20" fill="#aabbcc" onclick="alert(2)"/><image href="https://bad.example/x.png"/></svg>');
  assert.match(clean, /<svg/);
  assert.match(clean, /<circle/);
  assert.doesNotMatch(clean, /script|onload|onclick|image|bad\.example/);
});

test("AI completion streams deltas and never returns the server key", async () => {
  let captured;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Say hello" }],
    env: { BAZAARLINK_API_KEY: "test-server-only-key" },
    userId: "user-1",
    fetchImpl: async (url, options) => {
      captured = { url: String(url), options, body: JSON.parse(options.body) };
      return upstreamSse([
        { choices: [{ delta: { content: "Hello from the AI." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  assert.equal(captured.url, "https://api.bazaarlink.ai/v1/chat/completions");
  assert.equal(captured.options.headers.authorization, "Bearer test-server-only-key");
  assert.equal(captured.body.model, "auto:free");
  assert.equal(captured.body.stream, true);
  assert.equal(captured.body.messages[0].role, "system");
  assert.match(captured.body.messages[0].content, /slash-prefixed status/);
  const output = await response.text();
  assert.match(output, /Hello from the AI\./);
  assert.match(output, /"type":"done"/);
  assert.doesNotMatch(output, /test-server-only-key/);
});

test("AI function calls create downloadable artifacts and continue with a streamed answer", async () => {
  let callCount = 0;
  let secondRequest;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Make a tiny notes file." }],
    env: { BAZAARLINK_API_KEY: "test-key" },
    userId: "user-1",
    fetchImpl: async (_url, options) => {
      callCount += 1;
      if (callCount === 1) return upstreamSse([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "call-file", type: "function", function: { name: "create_text_file", arguments: JSON.stringify({ filename: "notes.txt", content: "Temporary note" }) } }] }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
      ]);
      secondRequest = JSON.parse(options.body);
      return upstreamSse([
        { choices: [{ delta: { content: "I made notes.txt for you." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);
    },
  });
  const output = await response.text();
  assert.equal(callCount, 2);
  assert.equal(secondRequest.model, "auto:free");
  assert.ok(secondRequest.messages.some(item => item.role === "tool" && item.tool_call_id === "call-file"));
  assert.match(output, /"type":"artifact"/);
  assert.match(output, /"filename":"notes.txt"/);
  assert.match(output, /Temporary note/);
  assert.match(output, /I made notes\.txt for you\./);
});

test("AI, profile updates, and global logout reject cross-origin mutations", async () => {
  const request = (path, method) => new Request(`https://nishcloudphone.test${path}`, {
    method, headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}",
  });
  const ai = await aiChat({ request: request("/api/ai-chat", "POST"), env: {} });
  const profile = await updateAccount({ request: request("/api/me", "PATCH"), env: {} });
  const signedOut = await logout({ request: request("/api/logout", "POST"), env: {} });
  assert.equal(ai.status, 403);
  assert.equal(profile.status, 403);
  assert.equal(signedOut.status, 403);

  const unauthenticated = await aiChat({ request: new Request("https://nishcloudphone.test/api/ai-chat", {
    method: "POST", headers: { origin: "https://nishcloudphone.test", "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }] }),
  }), env: { BAZAARLINK_API_KEY: "must-not-be-used" } });
  assert.equal(unauthenticated.status, 401);
  assert.equal((await unauthenticated.json()).error, "unauthorized");
});

test("Vercel routes temporary AI Chat through the authenticated shared account", async () => {
  const response = await vercelPost(
    new Request("https://nishcloudphone.test/api/ai-chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }] }),
    }),
    { params: Promise.resolve({ path: ["ai-chat"] }) },
  );
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "unauthorized");
});
