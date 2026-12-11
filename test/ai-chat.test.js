import test from "node:test";
import assert from "node:assert/strict";
import { AI_MODEL, AI_SYSTEM_PROMPT, AI_TOOLS, calculate, createAIStreamResponse, sanitizeSvg, searchPublicWeb, validateHistory } from "../functions/api/ai-chat.js";
import { onRequestPatch as updateAccount } from "../functions/api/me.js";
import { onRequestPost as logout } from "../functions/api/logout.js";
import { onRequestPost as aiChat } from "../functions/api/ai-chat.js";
import { POST as vercelPost } from "../app/api/[[...path]]/route.js";
import { readLimitedBody } from "../functions/_lib/http.js";
import { buildConversationHistory } from "../cloudflare-pages/src/shared/tempaichat-history.js";

function upstreamSse(events) {
  const content = [...events.map(event => `data: ${JSON.stringify(event)}\n\n`), "data: [DONE]\n\n"].join("");
  return new Response(content, { headers: { "content-type": "text/event-stream" } });
}

test("Temporary AI Chat fixes the server-side model and exposes only bounded, safe tools", () => {
  assert.equal(AI_MODEL, "auto:free");
  const tools = AI_TOOLS.map(item => item.function.name);
  assert.deepEqual(tools, ["search_web", "calculate", "convert_units", "get_current_time", "create_text_file", "create_pdf_file", "create_json_file", "create_csv_file", "create_svg_image"]);
  const textTypes = AI_TOOLS.find(item => item.function.name === "create_text_file").function.parameters.properties.mediaType.enum;
  assert.deepEqual(textTypes, ["text/plain", "text/markdown", "application/json", "text/html", "text/css", "text/javascript", "text/x-typescript", "text/jsx", "text/tsx", "application/xml", "text/yaml", "application/toml", "text/x-python", "text/x-java", "application/sql", "text/x-shellscript", "text/x-go", "text/x-rust", "text/x-c", "text/x-c++src"]);
  assert.match(AI_SYSTEM_PROMPT, /Do not wrap answers in square-bracket notes/);
  assert.match(AI_SYSTEM_PROMPT, /slash-prefixed status\/action markers/);
  assert.match(AI_SYSTEM_PROMPT, /private chain-of-thought/);
  assert.match(AI_SYSTEM_PROMPT, /user-facing 'Approach:'/);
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

test("regenerated assistant answers stay visible but are omitted from the next valid API history", () => {
  const history = buildConversationHistory([
    { role: "user", content: "Why is the sky blue?" },
    { role: "assistant", content: "Previous answer", superseded: true },
    { role: "assistant", content: "New answer" },
    { role: "user", content: "Tell me more." },
  ]);
  assert.deepEqual(history, [
    { role: "user", content: "Why is the sky blue?" },
    { role: "assistant", content: "New answer" },
    { role: "user", content: "Tell me more." },
  ]);
  assert.deepEqual(validateHistory(history), history);
  const afterInterruptedReply = buildConversationHistory([
    { role: "user", content: "First question" },
    { role: "assistant", content: "" },
    { role: "user", content: "Follow-up" },
  ]);
  assert.deepEqual(afterInterruptedReply, [{ role: "user", content: "First question\n\nFollow-up" }]);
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
  assert.equal(requested.options.redirect, "manual");
  assert.deepEqual(results, [{ title: "Example title", url: "https://example.test/docs", snippet: "A useful excerpt." }]);
  await assert.rejects(searchPublicWeb("large page", async () => new Response("x".repeat(420_001))), /temporarily unavailable/);
});

test("web search retries the allowlisted DuckDuckGo lite endpoint and accepts alternate anchor attributes", async () => {
  const hosts = [];
  const html = '<a href="https://example.test/latest" class="result__a">Latest safety update</a><a class="result__snippet">A short public summary.</a>';
  const results = await searchPublicWeb("AI safety news", async url => {
    hosts.push(new URL(url).hostname);
    if (hosts.length === 1) throw new Error("primary endpoint timed out");
    return new Response(html, { status: 200 });
  });
  assert.deepEqual(hosts, ["html.duckduckgo.com", "lite.duckduckgo.com"]);
  assert.deepEqual(results, [{ title: "Latest safety update", url: "https://example.test/latest", snippet: "A short public summary." }]);

  const liteResults = await searchPublicWeb("AI safety news", async url => {
    assert.equal(new URL(url).hostname, "html.duckduckgo.com");
    return new Response('<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.test%2Fwrapped">Wrapped lite result</a><div class="result-snippet">Lite summary</div>', { status: 200 });
  });
  assert.deepEqual(liteResults, [{ title: "Wrapped lite result", url: "https://example.test/wrapped", snippet: "Lite summary" }]);
});

test("web search falls back to DuckDuckGo instant answers when both HTML endpoints fail", async () => {
  const hosts = [];
  const results = await searchPublicWeb("search fallback topic", async url => {
    const requestUrl = new URL(url);
    hosts.push(requestUrl.hostname);
    if (requestUrl.hostname !== "api.duckduckgo.com") throw new Error("HTML search endpoints unavailable");
    assert.equal(requestUrl.searchParams.get("q"), "search fallback topic");
    return new Response(JSON.stringify({
      Heading: "Fallback topic",
      AbstractText: "An available public summary.",
      AbstractURL: "https://example.test/fallback",
      RelatedTopics: [{ Text: "Another result - A second public summary.", FirstURL: "https://example.test/related" }],
    }), { headers: { "content-type": "application/json" } });
  });
  assert.deepEqual(hosts, ["html.duckduckgo.com", "lite.duckduckgo.com", "www.bing.com", "api.duckduckgo.com"]);
  assert.deepEqual(results, [
    { title: "Fallback topic", url: "https://example.test/fallback", snippet: "An available public summary." },
    { title: "Another result", url: "https://example.test/related", snippet: "Another result - A second public summary." },
  ]);
});

test("web search switches to Bing results when both DuckDuckGo HTML endpoints fail", async () => {
  const hosts = [];
  const html = '<li class="b_algo"><h2><a href="https://example.test/news">Fresh result</a></h2><div class="b_caption"><p>A recent, public summary.</p></div></li>';
  const results = await searchPublicWeb("latest public update", async url => {
    const host = new URL(url).hostname;
    hosts.push(host);
    if (host !== "www.bing.com") throw new Error("DuckDuckGo endpoint unavailable");
    return new Response(html, { status: 200 });
  });
  assert.deepEqual(hosts, ["html.duckduckgo.com", "lite.duckduckgo.com", "www.bing.com"]);
  assert.deepEqual(results, [{ title: "Fresh result", url: "https://example.test/news", snippet: "A recent, public summary." }]);
});

test("web search follows only safe redirects on the fixed DuckDuckGo allowlist", async () => {
  const followedHosts = [];
  const html = '<a class="result__a" href="https://example.test/safe">Safe redirect result</a>';
  const results = await searchPublicWeb("redirect test", async url => {
    const host = new URL(url).hostname;
    followedHosts.push(host);
    if (host === "html.duckduckgo.com") return new Response(null, {
      status: 302,
      headers: { location: "https://duckduckgo.com/html/?q=redirect%20test" },
    });
    return new Response(html, { status: 200 });
  });
  assert.deepEqual(followedHosts, ["html.duckduckgo.com", "duckduckgo.com"]);
  assert.equal(results[0].title, "Safe redirect result");

  const fallbackHosts = [];
  const safeResults = await searchPublicWeb("blocked redirect test", async url => {
    const host = new URL(url).hostname;
    fallbackHosts.push(host);
    if (host === "html.duckduckgo.com") return new Response(null, {
      status: 302,
      headers: { location: "https://evil.example/search" },
    });
    return new Response(html, { status: 200 });
  });
  assert.deepEqual(fallbackHosts, ["html.duckduckgo.com", "lite.duckduckgo.com"]);
  assert.equal(safeResults[0].title, "Safe redirect result");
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

test("JSON provider replies are parsed without exposing private reasoning_content", async () => {
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Say hello" }],
    env: { BAZAARLINK_API_KEY: "test-key" },
    userId: "user-1",
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: {
        role: "assistant",
        content: "Hello! I thought about it, and I say hello back.",
        reasoning_content: "private internal reasoning must not be shown",
      } }],
    }), { headers: { "content-type": "application/json" } }),
  });
  const output = await response.text();
  assert.match(output, /Hello! I thought about it, and I say hello back\./);
  assert.match(output, /"type":"status"/);
  assert.doesNotMatch(output, /private internal reasoning/);
});

test("streamed provider reasoning emits only a brief thinking status, never reasoning text", async () => {
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Explain the answer briefly." }],
    env: { BAZAARLINK_API_KEY: "test-key" },
    userId: "user-1",
    fetchImpl: async () => upstreamSse([
      { choices: [{ delta: { reasoning_content: "private streamed reasoning must stay hidden" }, finish_reason: null }] },
      { choices: [{ delta: { content: "The answer is forty-two." }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
    ]),
  });
  const output = await response.text();
  assert.match(output, /"type":"status","status":"thinking"/);
  assert.match(output, /The answer is forty-two\./);
  assert.doesNotMatch(output, /private streamed reasoning must stay hidden/);
});

test("JSON function calls execute web search and emit allowlisted tool activity", async () => {
  let providerRequests = 0;
  let searchQuery = "";
  let continuedContext;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Search the web for current AI safety news." }],
    env: { BAZAARLINK_API_KEY: "test-key" },
    userId: "user-1",
    fetchImpl: async (_url, options) => {
      providerRequests += 1;
      if (providerRequests === 1) return new Response(JSON.stringify({
        choices: [{ finish_reason: "tool_calls", message: {
          role: "assistant",
          reasoning_content: "private thought about searching",
          tool_calls: [{ id: "search-1", type: "function", function: {
            name: "search_web", arguments: JSON.stringify({ query: "AI safety news latest" }),
          } }],
        } }],
      }), { headers: { "content-type": "application/json" } });
      continuedContext = JSON.parse(options.body).messages;
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: {
        role: "assistant", content: "I found two recent public reports.",
      } }] }), { headers: { "content-type": "application/json" } });
    },
    searchImpl: async (query, options) => {
      searchQuery = query;
      assert.ok(options.signal instanceof AbortSignal);
      return [
        { title: "Safety update one", url: "https://example.test/one", snippet: "Summary one" },
        { title: "Safety update two", url: "https://example.test/two", snippet: "Summary two" },
      ];
    },
  });
  const output = await response.text();
  assert.equal(providerRequests, 2);
  assert.equal(searchQuery, "AI safety news latest");
  assert.ok(continuedContext.some(message => message.role === "tool" && message.tool_call_id === "search-1"));
  assert.match(output, /"name":"search_web","state":"running"/);
  assert.match(output, /"name":"search_web","state":"complete","summary":"2 results"/);
  assert.match(output, /I found two recent public reports\./);
  assert.doesNotMatch(output, /private thought about searching/);
});

test("search failures are visible in tool activity without leaking provider errors", async () => {
  let providerRequests = 0;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Search for current AI safety news." }],
    env: { BAZAARLINK_API_KEY: "test-key" },
    userId: "user-1",
    fetchImpl: async () => {
      providerRequests += 1;
      if (providerRequests === 1) return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
        role: "assistant", tool_calls: [{ id: "search-fail", type: "function", function: {
          name: "search_web", arguments: JSON.stringify({ query: "latest AI safety news" }),
        } }],
      } }] }), { headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: {
        role: "assistant", content: "I couldn't verify current headlines because web search is unavailable.",
      } }] }), { headers: { "content-type": "application/json" } });
    },
    searchImpl: async () => { throw new Error("internal search host and credential details"); },
  });
  const output = await response.text();
  assert.match(output, /"name":"search_web","state":"failed","summary":"Search unavailable"/);
  assert.match(output, /I couldn't verify current headlines/);
  assert.doesNotMatch(output, /internal search host and credential details/);
});

test("PDF tool creates a downloadable, previewable PDF artifact", async () => {
  let callCount = 0;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Create a short PDF checklist." }],
    env: { BAZAARLINK_API_KEY: "test-key" },
    userId: "user-1",
    fetchImpl: async () => {
      callCount += 1;
      if (callCount === 1) return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
        role: "assistant", tool_calls: [{ id: "call-pdf", type: "function", function: {
          name: "create_pdf_file", arguments: JSON.stringify({ filename: "checklist", title: "Project checklist", text: "Plan\nBuild\nReview" }),
        } }],
      } }] }), { headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: {
        role: "assistant", content: "Your PDF is ready to view and download.",
      } }] }), { headers: { "content-type": "application/json" } });
    },
  });
  const output = await response.text();
  const events = output.split("\n\n").map(block => block.replace(/^data:\s*/, "")).filter(block => block.startsWith("{")).map(block => JSON.parse(block));
  const artifact = events.find(event => event.type === "artifact")?.artifact;
  assert.equal(artifact.filename, "checklist.pdf");
  assert.equal(artifact.mediaType, "application/pdf");
  assert.equal(artifact.encoding, "base64");
  const pdf = Buffer.from(artifact.content, "base64").toString("ascii");
  assert.ok(pdf.startsWith("%PDF-1.4"));
  assert.match(pdf, /xref\n/);
  assert.match(output, /"name":"create_pdf_file","state":"complete"/);
  assert.match(output, /Your PDF is ready to view and download\./);
});

test("generic file tool honors the selected safe web-preview MIME type and extension", async () => {
  let calls = 0;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Create a small HTML file." }],
    env: { BAZAARLINK_API_KEY: "test-key" },
    userId: "user-1",
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
        role: "assistant", tool_calls: [{ id: "call-html", type: "function", function: {
          name: "create_text_file", arguments: JSON.stringify({ filename: "welcome", content: "<h1>Hello</h1>", mediaType: "text/html" }),
        } }],
      } }] }), { headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "The HTML file is ready to preview." } }] }), { headers: { "content-type": "application/json" } });
    },
  });
  const output = await response.text();
  const artifactEvent = output.split("\n\n").map(block => block.slice(6)).map(data => { try { return JSON.parse(data); } catch { return null; } }).find(event => event?.type === "artifact");
  assert.equal(artifactEvent.artifact.filename, "welcome.html");
  assert.equal(artifactEvent.artifact.mediaType, "text/html");
  assert.equal(artifactEvent.artifact.content, "<h1>Hello</h1>");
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
  assert.match(output, /"name":"create_text_file","state":"running"/);
  assert.match(output, /"name":"create_text_file","state":"complete"/);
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
