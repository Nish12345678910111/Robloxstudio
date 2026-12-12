import test from "node:test";
import assert from "node:assert/strict";
import { fetchYouTubeCaptions, parseYouTubeCaptionText } from "../functions/api/youtube-captions.js";

test("YouTube caption parser reads JSON3 segments and decodes timed-text XML", () => {
  assert.equal(parseYouTubeCaptionText(JSON.stringify({ events: [{ segs: [{ utf8: "Hello " }, { utf8: "world!" }] }] })), "Hello world!");
  assert.equal(parseYouTubeCaptionText('<transcript><text start="0">Tom &amp; Ada&#39;s test</text><text start="1">Next line</text></transcript>'), "Tom & Ada's test Next line");
  assert.equal(parseYouTubeCaptionText(""), "");
});

test("caption fetch is fixed to YouTube timed-text, validates IDs, and returns bounded transcript data", async () => {
  const requests = [];
  const result = await fetchYouTubeCaptions("dQw4w9WgXcQ", "en", async (url, options) => {
    requests.push({ url: new URL(url), options });
    return new Response(JSON.stringify({ events: [{ segs: [{ utf8: "Transcript text" }] }] }), { headers: { "content-type": "application/json" } });
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url.hostname, "www.youtube.com");
  assert.equal(requests[0].url.pathname, "/api/timedtext");
  assert.equal(requests[0].url.searchParams.get("v"), "dQw4w9WgXcQ");
  assert.equal(requests[0].url.searchParams.get("lang"), "en");
  assert.equal(requests[0].url.searchParams.get("fmt"), "json3");
  assert.equal(requests[0].options.redirect, "manual");
  assert.deepEqual(result, { transcript: "Transcript text", language: "en", provider: "YouTube public captions" });
  await assert.rejects(fetchYouTubeCaptions("not-a-video-id", "en", async () => { throw new Error("must not fetch"); }), /Invalid video ID/);
  await assert.rejects(fetchYouTubeCaptions("dQw4w9WgXcQ", "bad language!", async () => { throw new Error("must not fetch"); }), /Invalid language/);
});

test("caption fetch follows only redirects back to YouTube's fixed timed-text endpoint", async () => {
  const requests = [];
  const result = await fetchYouTubeCaptions("dQw4w9WgXcQ", "en", async (url, options) => {
    requests.push({ url: new URL(url), options });
    if (requests.length === 1) return new Response(null, { status: 302, headers: { location: "https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en&fmt=json3" } });
    return new Response(JSON.stringify({ events: [{ segs: [{ utf8: "Redirected caption" }] }] }));
  });
  assert.equal(result.transcript, "Redirected caption");
  assert.equal(requests.length, 2);
  assert.ok(requests.every(item => item.url.hostname === "www.youtube.com" && item.url.pathname === "/api/timedtext" && item.options.redirect === "manual"));

  let attempted = 0;
  const blocked = await fetchYouTubeCaptions("dQw4w9WgXcQ", "en", async (_url, options) => {
    attempted++;
    assert.equal(options.redirect, "manual");
    return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/private" } });
  });
  assert.equal(blocked, null);
  assert.equal(attempted, 2);
});

test("caption fetch attempts configured-language and English auto captions only", async () => {
  const urls = [];
  const result = await fetchYouTubeCaptions("dQw4w9WgXcQ", "hi", async url => {
    const parsed = new URL(url);
    urls.push(`${parsed.searchParams.get("lang")}:${parsed.searchParams.get("kind") || "manual"}`);
    if (urls.length < 4) return new Response("", { status: 404 });
    return new Response("<transcript><text start=\"0\">Available English caption</text></transcript>", { headers: { "content-type": "text/xml" } });
  });
  assert.deepEqual(urls, ["hi:manual", "hi:asr", "en:manual", "en:asr"]);
  assert.equal(result.transcript, "Available English caption");
  assert.equal(result.language, "en");
});
