import test from "node:test";
import assert from "node:assert/strict";
import { metadataTags, readOgMetadata, safePageUrl } from "../cloudflare-pages/src/shared/nish-discord-tools-utils.js";

test("Open Graph inspection accepts public HTTPS hostnames and strips fragments", () => {
  const url = safePageUrl("  https://EXAMPLE.com:443/launch?campaign=summer#private-fragment  ");
  assert.equal(url.href, "https://example.com/launch?campaign=summer");
  assert.equal(safePageUrl("https://news.example.org").href, "https://news.example.org/");
});

test("Open Graph inspection rejects non-HTTPS, local, credentialed, custom-port, and IP-literal URLs", () => {
  for (const value of [
    "",
    "not a URL",
    "http://example.com",
    "ftp://example.com",
    "https://user:password@example.com/",
    "https://example.com:8443/",
    "https://localhost/",
    "https://printer.local/",
    "https://service.internal/",
    "https://127.0.0.1/",
    "https://127.1/",
    "https://2130706433/",
    "https://10.1.2.3/",
    "https://8.8.8.8/",
    "https://[::1]/",
  ]) assert.throws(() => safePageUrl(value));
});

test("Open Graph parsing reads metadata as inert text, decodes entities, and resolves safe preview images", () => {
  const html = `<!-- <meta property="og:title" content="comment text"> -->
    <meta content="Community &amp; Chat" property="og:title">
    <meta property="og:description" content="Use &lt;meta&gt; safely">
    <meta content="/cards/share.png?source=html&amp;v=2" property="og:image">
    <meta name="twitter:card" content="summary_large_image">
    <link href="https://site.example/canonical#fragment" rel="canonical">
    <title>Fallback title</title>
    <script><meta property="og:title" content="script text"></script>
    <img src="https://tracker.example/pixel.png">`;
  const meta = readOgMetadata(html);
  assert.equal(meta.title, "Community & Chat");
  assert.equal(meta.description, "Use <meta> safely");
  assert.equal(meta.siteName, "site.example");
  assert.equal(meta.image, "https://site.example/cards/share.png?source=html&v=2");
  assert.equal(meta.url, "https://site.example/canonical");
  assert.equal(meta.card, "summary_large_image");

  const unsafeImage = readOgMetadata('<meta property="og:image" content="https://127.1/pixel.png">', "https://example.com/");
  assert.equal(unsafeImage.image, "");
  assert.throws(() => readOgMetadata("x".repeat(1_000_001)), /1,000,000 characters/);
});

test("generated Open Graph tags escape attribute values and use Twitter's name attribute", () => {
  const output = metadataTags({
    title: '"><script>alert(1)</script>',
    description: "Public & local",
    type: "website",
    url: "https://example.com/?x=1&y=2",
    image: "https://example.com/share.png",
    siteName: "Example",
    card: "summary_large_image",
  });
  assert.ok(output.includes('content="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"'));
  assert.ok(output.includes('content="Public &amp; local"'));
  assert.ok(output.includes('<meta name="twitter:card" content="summary_large_image">'));
  assert.ok(!output.includes('<meta property="twitter:card"'));
});
