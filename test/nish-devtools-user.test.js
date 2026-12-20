import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REQUESTED_USER_DEVTOOLS, REQUESTED_USER_DEVTOOL_GROUPS } from "../cloudflare-pages/src/shared/nish-devtools-user-catalog.js";
import { NISH_DEVTOOLS } from "../cloudflare-pages/src/shared/nish-devtools-catalog.js";
import { EXPANDED_NISH_DEVTOOL_BY_SLUG } from "../cloudflare-pages/src/shared/nish-devtools-expanded-catalog.js";
import { runExpandedNishDevTool } from "../cloudflare-pages/src/shared/nish-devtools-expanded-processor.js";
import { NISH_DEVTOOL_DOCUMENT_BY_SLUG } from "../cloudflare-pages/src/shared/nish-devtools-documents.js";
import { getNishDevToolSample } from "../cloudflare-pages/src/shared/nish-devtools-samples.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const nodeBrowserOnly = new Set(["countdown-slate-generator", "qr-code-generator", "svg-to-raster-converter"]);
const inputSamples = {
  "scientific-calculator": "sin(30) + sqrt(16) / 2",
  "word-reading-time-counter": "A short example sentence for a local reading estimate.",
  "text-case-converter": "hello world",
  "duplicate-line-cleaner": "alpha\nalpha\nbeta",
  "text-sorter": "beta\nalpha",
  "text-diff-comparator": "left side",
  "markdown-live-preview": "# Hello\n\nLocal text",
  "markdown-html-converter": "# Hello",
  "flashcard-deck-builder": "Question | Answer",
  "recipe-serving-scaler": "2 cups flour\n1/2 tsp salt",
  "roman-numeral-converter": "2026",
  "number-to-words-converter": "12345",
  "morse-code-translator": "SOS",
  "nato-phonetic-helper": "ABC",
  "quick-notes-exporter": "A local note for this smoke test.",
  "srt-vtt-caption-editor": "1\n00:00:01,000 --> 00:00:02,000\nHello\n",
  "srt-to-vtt-converter": "1\n00:00:01,000 --> 00:00:02,000\nHello\n",
  "video-chapter-marker-builder": "00:00 Intro\n00:20 Main section",
  "json-formatter-validator": "{\"ok\":true}",
  "json-path-explorer": "{\"items\":[{\"name\":\"hello\"}]}",
  "json-csv-converter": "[{\"a\":1,\"b\":\"two\"}]",
  "json-yaml-converter": "{\"ok\":true}",
  "json-to-ts-generator": "{\"name\":\"Ada\",\"age\":37}",
  "json-schema-tool": "{\"ok\":true}",
  "xml-formatter-validator": "<root><item>ok</item></root>",
  "sql-formatter": "select id,name from users where id=1",
  "html-css-formatter": "<div><p>Hello</p></div>",
  "js-ts-formatter": "const answer={ok:true};",
  "regex-tester-replacer": "hello world",
  "jwt-decoder-inspector": "eyJhbGciOiJub25lIn0.eyJzdWIiOiIxMjMifQ.c2ln",
  "base64-encoder-decoder": "Hello",
  "url-encoder-query-parser": "https://example.com/path?q=hello",
  "html-entity-converter": "<hello>",
  "number-base-ascii-converter": "0xff",
  "hash-generator": "hello",
  "hmac-signature-tool": "hello",
  "unix-timestamp-converter": "1767225600",
  "curl-code-converter": "curl https://example.com/api",
  "http-header-inspector": "content-type: application/json",
  "url-dns-inspector": "https://example.com/path",
  "code-expression-sandbox": "2 + 2",
  "code-diff-viewer": "left side",
  "api-schema-formatter": "{\"openapi\":\"3.1.0\",\"info\":{\"title\":\"Example\",\"version\":\"1\"},\"paths\":{}}",
  "webhook-payload-tester": "{\"type\":\"test\"}",
  "secret-entropy-analyzer": "Correct Horse Battery Staple 2026!",
  "changelog-formatter": "Added:\n- A local feature",
  "svg-formatter-cleaner": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"></svg>",
  "svg-optimizer": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"></svg>",
  "svg-to-raster-converter": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"></svg>",
  "qr-code-generator": "https://example.com",
  "ascii-art-generator": "HELLO",
};

function optionsFor(tool) {
  return Object.fromEntries((tool.controls || []).map(control => [control.key, control.initial]));
}
function inputFor(tool) {
  if (Object.hasOwn(inputSamples, tool.userToolProcessor)) return inputSamples[tool.userToolProcessor];
  if (tool.userToolGroup === "developer") return "help";
  if (tool.userToolGroup === "everyday") return "Sample local text 42";
  return "";
}

test("the four new DevTools groups contain 200 unique routed tools with processor metadata", () => {
  assert.equal(REQUESTED_USER_DEVTOOLS.length, 200);
  assert.equal(new Set(REQUESTED_USER_DEVTOOLS.map(tool => tool.slug)).size, 200);
  assert.deepEqual(REQUESTED_USER_DEVTOOL_GROUPS.map(group => [group.category, group.kind, group.slugs.length]), [
    ["Video Editing & Motion", "video", 50],
    ["Media, Design & Visual Assets", "design", 50],
    ["Everyday Calculators & Text Tools", "everyday", 50],
    ["Developer & Coding Tools", "developer", 50],
  ]);
  for (const tool of REQUESTED_USER_DEVTOOLS) {
    assert.ok(EXPANDED_NISH_DEVTOOL_BY_SLUG.has(tool.slug), `${tool.slug} has a public expanded route`);
    assert.equal(EXPANDED_NISH_DEVTOOL_BY_SLUG.get(tool.slug).userToolProcessor, tool.userToolProcessor);
    assert.ok(["video", "design", "everyday", "developer"].includes(tool.userToolGroup));
    assert.ok(tool.workspace && tool.accept && tool.extension);
    assert.ok(Array.isArray(tool.controls));
  }
});

test("GIF cropper controls and output metadata match its animated GIF result", () => {
  const tool = REQUESTED_USER_DEVTOOLS.find(item => item.slug === "gif-cropper-resizer");
  assert.equal(tool.extension, "gif");
  assert.match(tool.description, /export a new animated GIF/i);
  assert.ok(tool.controls.some(control => control.key === "width"));
  assert.ok(tool.controls.some(control => control.key === "height"));
  assert.ok(tool.controls.some(control => control.key === "fps"));
});

test("GIF cropper encodes bounded local frames as an animated GIF artifact", async () => {
  const previousDocument = globalThis.document;
  const previousImage = globalThis.Image;
  const context = {
    clearRect() {},
    drawImage() {},
    getImageData(_x, _y, width, height) {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let index = 0; index < data.length; index += 4) {
        data[index] = 230;
        data[index + 1] = 80;
        data[index + 2] = 40;
        data[index + 3] = 255;
      }
      return { data };
    },
  };
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => context }) };
  globalThis.Image = class {
    complete = true;
    naturalWidth = 1;
    naturalHeight = 1;
    set src(_value) {}
  };
  try {
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
    const file = new File([gif], "tiny.gif", { type: "image/gif" });
    const result = await runExpandedNishDevTool("gif-cropper-resizer", "", [file], { width: 64, height: 64, duration: 1, fps: 2 });
    assert.equal(result.filename, "tiny-resized.gif");
    assert.equal(result.mediaType, "image/gif");
    assert.equal(result.blob.type, "image/gif");
    assert.equal(new TextDecoder().decode(new Uint8Array(await result.blob.arrayBuffer()).slice(0, 6)), "GIF89a");
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousImage === undefined) delete globalThis.Image;
    else globalThis.Image = previousImage;
  }
});

test("non-interactive added tools return local output and file-required tools ask for local inputs", async () => {
  let successful = 0;
  const expectedLocalInput = /^(?:Choose|Upload)/i;
  for (const tool of REQUESTED_USER_DEVTOOLS) {
    if (tool.capture || tool.interactive || nodeBrowserOnly.has(tool.userToolProcessor)) continue;
    const options = optionsFor(tool);
    if (tool.userToolProcessor === "hmac-signature-tool") options.secret = "smoke-test-local-key";
    if (tool.filesRequired) {
      await assert.rejects(
        () => runExpandedNishDevTool(tool.slug, inputFor(tool), [], options),
        error => expectedLocalInput.test(error.message),
        `${tool.slug} should request its required local file`,
      );
      continue;
    }
    const result = await runExpandedNishDevTool(tool.slug, inputFor(tool), [], options);
    assert.ok(result?.filename, `${tool.slug} should provide a named output`);
    assert.ok(result.blob instanceof Blob, `${tool.slug} should provide a downloadable local Blob`);
    successful++;
  }
  assert.ok(successful >= 120, `Expected at least 120 Node-testable tools to run, got ${successful}`);
});

test("developer expression evaluation is bounded and never evaluates JavaScript", async () => {
  const result = await runExpandedNishDevTool("code-expression-sandbox", "2 * (3 + 4)", [], {});
  assert.equal(JSON.parse(result.text).value, 14);
  await assert.rejects(() => runExpandedNishDevTool("code-expression-sandbox", "1e999", [], {}), /outside the supported numeric range/);
  await assert.rejects(() => runExpandedNishDevTool("code-expression-sandbox", "globalThis.process.exit()", [], {}), /Unsupported expression token/);
  assert.doesNotMatch(read("../cloudflare-pages/src/shared/nish-devtools-user-developer.js"), /\beval\s*\(/);
});

test("HMAC signing and verification operate locally and passphrases include strength metadata", async () => {
  const secret = "a unit-test-only-secret";
  const signed = await runExpandedNishDevTool("hmac-signature-tool", "message to authenticate", [], { mode: "Sign message", algorithm: "SHA-256", secret });
  const signature = signed.text.match(/HMAC SHA-256: ([0-9a-f]+)/i)?.[1];
  assert.ok(signature, "signing should produce a hexadecimal HMAC");
  const verified = await runExpandedNishDevTool("hmac-signature-tool", "message to authenticate", [], { mode: "Verify signature", algorithm: "SHA-256", secret, signature });
  assert.match(verified.text, /signature: VALID/);
  const rejected = await runExpandedNishDevTool("hmac-signature-tool", "modified message", [], { mode: "Verify signature", algorithm: "SHA-256", secret, signature });
  assert.match(rejected.text, /signature: NOT VALID/);
  const passphrase = await runExpandedNishDevTool("password-passphrase-generator", "", [], { format: "Passphrase", wordCount: 6, separator: "-" });
  assert.equal(passphrase.wordCount, 6);
  assert.ok(passphrase.estimatedEntropyBits > 50);
  assert.equal(passphrase.text.split("-").length, 6);
});

test("public DNS mode discloses a fixed, minimal request and blocks local hostnames", async () => {
  const originalFetch = globalThis.fetch;
  const observed = [];
  globalThis.fetch = async (url, init) => {
    observed.push({ url: String(url), init });
    return new Response(JSON.stringify({ Status: 0, Answer: [{ name: "public.example.com", type: 1, data: "203.0.113.10", TTL: 60 }] }), { headers: { "content-type": "application/dns-json" } });
  };
  try {
    const output = await runExpandedNishDevTool("url-dns-inspector", "https://public.example.com/private/path?token=not-sent#fragment", [], { lookup: "Query public DNS", recordType: "A" });
    const request = observed[0];
    assert.equal(new URL(request.url).hostname, "cloudflare-dns.com");
    assert.equal(new URL(request.url).searchParams.get("name"), "public.example.com");
    assert.equal(new URL(request.url).searchParams.get("type"), "A");
    assert.equal(request.init.credentials, "omit");
    assert.equal(request.init.referrerPolicy, "no-referrer");
    const dnsResult = JSON.parse(output.text);
    assert.equal(dnsResult.dnsLookup.answers[0].data, "203.0.113.10");
    assert.equal(Object.hasOwn(dnsResult.dnsLookup, "provider"), false, "DNS lookup output keeps the result but hides infrastructure identity");
    assert.doesNotMatch(request.url, /private|token|fragment|not-sent/i);
    for (const value of ["http://127.0.0.1/", "http://[::1]/", "http://printer.local/", "https://router.internal/"]) {
      await assert.rejects(() => runExpandedNishDevTool("url-dns-inspector", value, [], { lookup: "Query public DNS", recordType: "A" }), /Only public DNS hostnames/);
    }
    assert.equal(observed.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const workspace = read("../cloudflare-pages/src/shared/NishDevToolsExpandedWorkspaces.jsx");
  assert.match(workspace, /Only the hostname and record type are sent to a public DNS-over-HTTPS service/i);
  assert.doesNotMatch(workspace, /Cloudflare.*DNS/i, "the UI explains the external DNS request without naming an infrastructure provider");
  assert.match(workspace, /Public DNS request/);
});

test("added interactive timers, recorders, and required-file actions are wired into the UI", () => {
  const page = read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx");
  const workspaces = read("../cloudflare-pages/src/shared/NishDevToolsExpandedWorkspaces.jsx");
  const catalog = read("../cloudflare-pages/src/shared/nish-devtools-user-catalog.js");
  assert.match(page, /tool\.userToolGroup && tool\.interactive/);
  assert.match(page, /Stop &amp; save laps/);
  assert.match(page, /stopwatch-laps\.txt/);
  assert.match(page, /tool\.capture === "camera"/);
  assert.match(workspaces, /tool\.filesRequired && !files\.length/);
  assert.match(catalog, /Selection weighting/);
  assert.match(workspaces, /Run public DNS lookup/);
});

test("every user-added tool has a per-tool quick guide and safe, loadable sample defaults", () => {
  for (const tool of REQUESTED_USER_DEVTOOLS) {
    const guide = NISH_DEVTOOL_DOCUMENT_BY_SLUG.get(tool.slug);
    const sample = getNishDevToolSample(tool);
    assert.ok(guide?.steps?.length, `${tool.slug} has usage steps`);
    assert.equal(typeof sample.input, "string", `${tool.slug} sample input is text`);
    assert.deepEqual(Object.keys(sample.options).sort(), tool.controls.map(control => control.key).sort(), `${tool.slug} sample sets every control`);
    assert.ok(sample.note.length > 0, `${tool.slug} explains its loaded sample`);
    if (tool.filesRequired && tool.userToolGroup === "design") {
      assert.equal(sample.sampleFiles.length, tool.multiple ? 2 : 1, `${tool.slug} receives the right sample file count`);
      for (const file of sample.sampleFiles) {
        assert.equal(file.type, "image/svg+xml");
        assert.match(file.text, /^<svg /);
        assert.doesNotMatch(file.text, /<script\b|<foreignObject\b|javascript:/i);
      }
    }
  }
});

test("every DevTools route has its own documented sample and a shared How to use / Load sample guide", () => {
  const page = read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx");
  assert.match(page, /<NishDevToolsToolGuide tool=\{tool\} onLoadSample=\{loadSample\}/);
  assert.match(page, /if \(!tool \|\| working\) return/);
  assert.match(page, /const preserveLocalFiles = !sampleFiles\.length && Boolean\(tool\.accept && files\.length\)/);
  assert.match(page, /else if \(!preserveLocalFiles\) setFiles\(\[\]\)/);
  assert.doesNotMatch(page, /!tool\?\.userToolGroup/);
  for (const tool of NISH_DEVTOOLS) {
    assert.ok(NISH_DEVTOOL_DOCUMENT_BY_SLUG.has(tool.slug), `${tool.slug} has a routed usage guide`);
    const sample = getNishDevToolSample(tool);
    assert.equal(typeof sample.input, "string", `${tool.slug} sample input is text`);
    assert.deepEqual(Object.keys(sample.options).sort(), (tool.controls || []).map(control => control.key).sort(), `${tool.slug} sample sets every control`);
    assert.ok(sample.note.length > 0, `${tool.slug} sample explains what was loaded`);
  }
});

test("the 200 added tools use distinct category workspaces, modern media previews, and game-only result surfaces", () => {
  const workspaces = read("../cloudflare-pages/src/shared/NishDevToolsExpandedWorkspaces.jsx");
  const page = read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx");
  const styles = read("../cloudflare-pages/src/shared/nishdevtools.css");
  for (const category of ["video", "design", "everyday", "developer"]) assert.match(workspaces, new RegExp(`case "${category}": return <[A-Za-z]+UserToolWorkspace`));
  assert.match(workspaces, /className="ndx-workspace-grid[^"]*ndx-user-video-workspace"/);
  assert.match(workspaces, /className="ndx-workspace-grid[^"]*ndx-user-design-workspace"/);
  assert.match(workspaces, /className="ndx-workspace-grid[^"]*ndx-user-everyday-workspace"/);
  assert.match(workspaces, /className="ndx-workspace-grid[^"]*ndx-user-developer-workspace"/);
  assert.match(workspaces, /<video src=\{url\} controls playsInline preload="metadata"/);
  assert.match(workspaces, /<audio src=\{url\} controls preload="metadata"/);
  assert.match(workspaces, /<FileDropzone files=\{files\} accept=\{tool\.accept\}/);
  assert.match(page, /const outputPanel = tool\?\.category === "Games & Fun" \? null : <ResultPanel/);
  const gameStart = workspaces.indexOf("function GameWorkspace(");
  const gameEnd = workspaces.indexOf("function WorldClockWorkspace(", gameStart);
  assert.ok(gameStart >= 0 && gameEnd > gameStart);
  assert.doesNotMatch(workspaces.slice(gameStart, gameEnd), /outputPanel|OutputRegion|ResultPanel/);
  assert.match(styles, /\.ndx-user-video-layout/);
  assert.match(styles, /\.ndx-user-design-layout/);
  assert.match(styles, /\.ndx-user-everyday-layout/);
  assert.match(styles, /\.ndx-user-developer-layout/);
});

test("tool result routing is wired into both standard result panels and carries local text or files across routes", () => {
  const page = read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx");
  const workspaces = read("../cloudflare-pages/src/shared/NishDevToolsWorkspaces.jsx");
  const router = read("../cloudflare-pages/src/shared/ToolOutputRouter.jsx");
  const styles = read("../cloudflare-pages/src/shared/nishdevtools.css");
  assert.match(page, /createNishDevToolRoutePayload\(output\)/);
  assert.match(page, /pendingOutputRouteRef\.current = \{ slug: destination\.slug, payload \}/);
  assert.match(page, /pendingRoute\.payload\.files/);
  assert.match(page, /onRouteOutput=\{routeOutputToTool\}/);
  assert.match(workspaces, /<ToolOutputRouter currentTool=\{tool\} result=\{result\} onRoute=\{onRouteOutput\}/);
  assert.match(router, /Search \$\{options\.length\} tools/);
  assert.match(router, /The result stays on this device/);
  assert.doesNotMatch(router, /fetch\(|XMLHttpRequest|navigator\.sendBeacon/);
  assert.match(styles, /\.nd-output-router-controls/);
});

test("DevTools workspace selectors use the searchable custom popup rather than native select elements", () => {
  const sources = [
    read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx"),
    read("../cloudflare-pages/src/shared/NishDevToolsExpandedWorkspaces.jsx"),
    read("../cloudflare-pages/src/shared/NishDevToolsReplacementWorkspace.jsx"),
  ];
  for (const source of sources) {
    assert.doesNotMatch(source, /<select\b/i);
    assert.match(source, /ToolSelectPopup/);
  }
  const popup = read("../cloudflare-pages/src/shared/ToolSelectPopup.jsx");
  const styles = read("../cloudflare-pages/src/shared/nishdevtools.css");
  assert.match(popup, /role="listbox"/);
  assert.match(popup, /type="search"/);
  assert.match(popup, /event\.key === "ArrowDown"/);
  assert.match(popup, /event\.key === "ArrowUp"/);
  assert.match(popup, /event\.key === "Escape"/);
  assert.match(popup, /openingDirectionRef\.current < 0/);
  assert.match(popup, /aria-activedescendant/);
  assert.match(styles, /:has\(\.nd-select-popup-trigger\[aria-expanded="true"\]\)/);
});
