import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NISH_DEVTOOLS, NISH_DEVTOOLS_CATEGORIES, NISH_DEVTOOL_BY_SLUG } from "../cloudflare-pages/src/shared/nish-devtools-catalog.js";
import { byteLength, bytesToBase64, formatBytes, runNishDevTool, sizeDelta } from "../cloudflare-pages/src/shared/nish-devtools-core.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

const requiredSlugs = [
  "base64", "url-encoder", "json-formatter", "jwt-decoder", "hash-generator", "uuid-generator", "regex-tester", "timestamp-converter", "html-entities", "hex-ascii",
  "json-csv", "yaml-json", "text-diff", "password-generator", "color-converter", "image-base64", "svg-optimizer", "qr-generator", "markdown-preview", "css-minifier",
  "sql-formatter", "cron-parser", "chmod-calculator", "cidr-subnet", "case-converter", "word-counter", "lorem-ipsum", "number-base", "user-agent-parser", "rot13-cipher",
  "video-fps", "video-compressor", "video-to-audio", "video-trimmer", "video-to-gif", "audio-converter", "audio-trimmer", "image-compressor", "image-resizer", "image-converter",
  "favicon-generator", "exif-remover", "color-palette", "pdf-merger", "pdf-splitter", "images-to-pdf", "zip-manager", "screen-recorder", "voice-recorder", "unit-converter",
];

test("Nish DevTools publishes all fifty unique tools in the six requested categories", () => {
  assert.equal(NISH_DEVTOOLS.length, 50);
  assert.equal(new Set(NISH_DEVTOOLS.map(item => item.slug)).size, 50);
  assert.deepEqual(NISH_DEVTOOLS.map(item => item.slug), requiredSlugs);
  assert.deepEqual(NISH_DEVTOOLS_CATEGORIES, [
    "Encoding & Crypto", "Video, Audio & Image", "JSON & Data", "PDF & Docs", "Web & Security", "Generators & Converters",
  ]);
  assert.equal(NISH_DEVTOOL_BY_SLUG.size, 50);
  for (const item of NISH_DEVTOOLS) {
    assert.equal(NISH_DEVTOOL_BY_SLUG.get(item.slug), item, `${item.slug} should resolve by its slug`);
    assert.ok(item.title && item.description && item.notes, `${item.slug} needs a title, description, and notes`);
    assert.ok(NISH_DEVTOOLS_CATEGORIES.includes(item.category), `${item.slug} must use a requested category`);
    assert.ok(item.accept, `${item.slug} needs a file-input accept rule`);
    assert.ok(Array.isArray(item.controls), `${item.slug} needs a control list`);
  }

  const catalog = read("../cloudflare-pages/src/shared/nish-devtools-catalog.js");
  assert.match(catalog, /increases file size by about 33%/);
  assert.match(catalog, /Download the result as a \.txt file/);
  assert.match(catalog, /upload that Base64 \.txt later to restore the original file on your device/);
});

test("Cloudflare DevTools routes, titles, local controls, and cross-origin isolation headers are wired", () => {
  const routes = read("../cloudflare-pages/src/main.jsx");
  const page = read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx");
  const styles = read("../cloudflare-pages/src/shared/nishdevtools.css");
  const headers = read("../cloudflare-pages/public/_headers");
  const home = read("../cloudflare-pages/src/shared/PublicHome.jsx");
  const core = read("../cloudflare-pages/src/shared/nish-devtools-core.js");

  assert.match(routes, /path === "\/nishdevtools" \|\| path\.startsWith\("\/nishdevtools\/"\)/);
  assert.match(routes, /lazy\(\(\) => import\("\.\/shared\/NishDevToolsPage\.jsx"\)\)/);
  assert.match(page, /window\.history\.pushState/);
  assert.match(page, /document\.title = title/);
  assert.match(page, /meta\.content = description/);
  assert.match(page, /type="file"/);
  assert.match(page, /onDrop=/);
  assert.match(page, /Search 50 tools \(e\.g\. Base64, Video FPS, JSON, PDF\)/);
  assert.match(page, /TOOL_FILTERS = \["All", "Popular", "Video & Audio", "Images & PDF", "Text & Code", "Converters"\]/);
  assert.match(page, /Copy Result/);
  assert.match(page, /Upload File/);
  assert.match(page, />Download</);
  assert.match(page, />Swap</);
  assert.match(page, />Clear</);
  assert.match(page, /Step 1/);
  assert.match(page, /Step 2/);
  assert.match(page, /Original: \$\{formatBytes\(currentInputBytes\)\} → Result:/);
  assert.match(page, /tool\.notes/);
  assert.match(page, /setCategory/);
  assert.match(page, /aria-controls="nd-tool-drawer"/);
  assert.match(page, /document\.title = title/);
  assert.match(styles, /@media \(max-width: 820px\)/);
  assert.match(styles, /\.nd-sidebar\.is-open/);
  assert.match(styles, /min-height: 48px/);
  assert.match(headers, /\/nishdevtools\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: credentialless/);
  assert.match(headers, /\/nishdevtools\/\*\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: credentialless/);

  assert.match(home, /name: "Nish DevTools"/);
  assert.match(home, /href: cloudflareHref\("\/nishdevtools", deployment\)/);
  assert.match(home, /action: "Open Nish DevTools"/);
  assert.match(home, /deployment !== "vercel"/);
  assert.match(home, /publishedProjectCount/);
  assert.match(home, /String\(projectCount\)\.padStart\(2, "0"\)/);
  assert.equal((home.match(/name: "Nish DevTools"/g) || []).length, 1);
  assert.match(home, /np-project-grid.*featuredProjects\.map/);
  assert.doesNotMatch(home, /np-drawer-nav[^\n]*Nish DevTools/);

  const uiOnlyCaptureSlugs = new Set(["screen-recorder", "voice-recorder"]);
  assert.match(page, /if \(tool\.capture\) \{ await startCapture\(\); return; \}/);
  for (const slug of requiredSlugs.filter(item => !uiOnlyCaptureSlugs.has(item))) {
    assert.ok(core.includes(`"${slug}"`), `${slug} must dispatch to a local browser processor`);
  }
});

test("Base64 file encoding reports the expected overhead and restores the original bytes from a .txt file", async () => {
  const original = Uint8Array.of(0, 127, 255);
  const file = new File([original], "pixel.png", { type: "image/png" });
  const encoded = await runNishDevTool("base64", "", [file], { mode: "Encode" });
  assert.equal(encoded.filename, "pixel.base64.txt");
  assert.equal(encoded.text, bytesToBase64(original));
  assert.equal(byteLength(file), 3);
  assert.equal(byteLength(encoded.text), 4);
  assert.equal(sizeDelta(byteLength(file), byteLength(encoded.text)), "33.3% overhead");
  assert.match(formatBytes(byteLength(encoded.text)), /4 B/);

  const encodedFile = new File([encoded.text], "pixel.base64.txt", { type: "text/plain" });
  const decoded = await runNishDevTool("base64", "", [encodedFile], {
    mode: "Decode", filename: "restored.png", mimeType: "image/png",
  });
  assert.equal(decoded.filename, "restored.png");
  assert.equal(decoded.mediaType, "image/png");
  assert.deepEqual([...new Uint8Array(await decoded.blob.arrayBuffer())], [...original]);

  const dataUri = await runNishDevTool("base64", `data:image/png;base64,${encoded.text}`, [], { mode: "Decode" });
  assert.equal(dataUri.mediaType, "image/png");
  assert.deepEqual([...new Uint8Array(await dataUri.blob.arrayBuffer())], [...original]);
});

test("core browser converters format JSON, round-trip URLs and CSV, convert YAML, and encode text locally", async () => {
  const formatted = await runNishDevTool("json-formatter", '{"name":"Ada","active":true}', [], { mode: "Pretty print" });
  assert.deepEqual(JSON.parse(formatted.text), { name: "Ada", active: true });
  assert.match(formatted.text, /\n  "name": "Ada"/);

  const minified = await runNishDevTool("json-formatter", '{ "name": "Ada" }', [], { mode: "Minify" });
  assert.equal(minified.text, '{"name":"Ada"}');

  const encodedUrl = await runNishDevTool("url-encoder", "Delhi, India & weather", [], { mode: "Encode component" });
  assert.equal(encodedUrl.text, "Delhi%2C%20India%20%26%20weather");
  const decodedUrl = await runNishDevTool("url-encoder", encodedUrl.text, [], { mode: "Decode component" });
  assert.equal(decodedUrl.text, "Delhi, India & weather");

  const csv = await runNishDevTool("json-csv", JSON.stringify([{ name: "Ada", city: "New, York" }]), [], { mode: "JSON to CSV" });
  assert.equal(csv.text.split(/\r?\n/)[0], "name,city");
  assert.match(csv.text, /Ada,"New, York"/);
  const json = await runNishDevTool("json-csv", csv.text, [], { mode: "CSV to JSON" });
  assert.deepEqual(JSON.parse(json.text), [{ name: "Ada", city: "New, York" }]);

  const yaml = await runNishDevTool("yaml-json", "name: Ada\nactive: true\n", [], { mode: "YAML to JSON" });
  assert.deepEqual(JSON.parse(yaml.text), { name: "Ada", active: true });
  const hex = await runNishDevTool("hex-ascii", "Nish", [], { mode: "Text to hex" });
  assert.equal(hex.text, "4e697368");
  const restored = await runNishDevTool("hex-ascii", hex.text, [], { mode: "Hex to text" });
  assert.equal(restored.text, "Nish");
  const entities = await runNishDevTool("html-entities", "<Nish & AI>", [], { mode: "Encode" });
  assert.equal(entities.text, "&lt;Nish &amp; AI&gt;");
  const convertedUnit = await runNishDevTool("unit-converter", "1024", [], {
    unitFamily: "Storage (binary)", fromUnit: "B", toUnit: "KiB",
  });
  assert.equal(convertedUnit.text, "1024 B = 1 KiB");
});
