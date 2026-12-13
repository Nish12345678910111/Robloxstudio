import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  TEMP_AI_CLIENT_TOOLS,
  buildCsv,
  buildSandboxDocument,
  extractMarkdownImages,
  extractMarkdownLinks,
  extractSitemapUrls,
  normalizePublicUrl,
  parsePdfPageSelection,
  parseYouTubeVideoId,
  runBrowserTool,
  runPythonInSandbox,
} from "../cloudflare-pages/src/shared/tempaichat-tools.js";

const TOOL_IDS = [
  "web_search", "fetch_url_markdown", "api_test", "javascript_sandbox",
  "deep_scrape", "bulk_links", "html_sandbox", "python_runner", "js_worker", "image_ocr",
  "image_convert", "qr", "chart", "mermaid", "zip", "pdf", "youtube", "wiki", "weather", "currency", "game_lookup", "tts",
];

function mockFetch(t, implementation) {
  const original = globalThis.fetch;
  globalThis.fetch = implementation;
  t.after(() => { globalThis.fetch = original; });
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

async function withGlobalMocks(values, callback) {
  const descriptors = new Map();
  for (const [name, value] of Object.entries(values)) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, enumerable: true, writable: true, value });
  }
  try { return await callback(); }
  finally {
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
}

function mockIsolatedBrowser(globals, inspect = () => {}) {
  return async (operation, input, options) => {
    inspect(input, options);
    const values = typeof globals === "function" ? globals(input, options) : globals;
    return withGlobalMocks(values, () => operation(input));
  };
}

function mockPdfRuntime() {
  const documents = [];
  let nextSourcePageCount = 0;
  class FakePdfDocument {
    constructor(source = false, pageCount = 0) {
      this.source = source;
      this.pageCount = pageCount;
      this.pages = [];
      documents.push(this);
    }
    getPageCount() { return this.pageCount; }
    getPageIndices() { return Array.from({ length: this.pageCount }, (_, index) => index); }
    async copyPages(source, indices) { return indices.map(index => ({ pageNumber: index + 1, source })); }
    addPage(page) { this.pages.push(page); this.pageCount = this.pages.length; }
    async save() { return new Uint8Array([this.pageCount, 80, 68, 70]); }
  }
  return {
    documents,
    PDFLib: { PDFDocument: {
      create: async () => new FakePdfDocument(),
      load: async bytes => new FakePdfDocument(true, Math.min(8, Math.max(1, bytes.byteLength || ++nextSourcePageCount))),
    } },
  };
}

test("Browser utility registry exposes the non-Pollinations tools with descriptions and categories", () => {
  assert.deepEqual(TEMP_AI_CLIENT_TOOLS.map(tool => tool.id), TOOL_IDS);
  assert.ok(TEMP_AI_CLIENT_TOOLS.every(tool => tool.label && tool.description && tool.category));
});

test("public webpage URLs require HTTP(S), standard ports, and non-local hostnames", () => {
  assert.equal(normalizePublicUrl("https://example.com/path?q=1#section").href, "https://example.com/path?q=1");
  for (const value of ["file:///etc/passwd", "javascript:alert(1)", "http://127.0.0.1/", "http://127.0.0.1./", "http://localhost/", "http://localhost./", "http://intranet/", "https://private.local/", "https://example.com:8443/", "https://user:pass@example.com/", `https://example.com/${"a".repeat(2_049)}`]) {
    assert.throws(() => normalizePublicUrl(value));
  }
});

test("deep scrape and sitemap browser tools produce bounded, downloadable text artifacts", async t => {
  const requested = [];
  mockFetch(t, async (input, options) => {
    const url = new URL(input);
    requested.push({ url, options });
    if (url.hostname === "r.jina.ai") return new Response("Title: Sample Article\\nURL Source: https://example.com/article\\nDescription: A public example\\n\\n# Sample Article\\nReadable page text. [Guide](/guide)", { headers: { "content-type": "text/markdown" } });
    if (url.hostname === "example.com" && url.pathname === "/sitemap.xml") return new Response("<urlset><url><loc>https://example.com/a</loc></url><url><loc>https://example.com/b</loc></url><url><loc>http://127.0.0.1/private.xml</loc></url><url><loc>javascript:alert(1)</loc></url></urlset>", { headers: { "content-type": "application/xml" } });
    throw new Error(`Unexpected public URL: ${url.href}`);
  });

  const scraped = await runBrowserTool("deep_scrape", { url: "https://example.com/article" });
  assert.match(scraped.content, /Deep scrape: Sample Article/);
  assert.equal(scraped.artifacts[0].mediaType, "text/markdown");
  assert.match(scraped.artifacts[0].content, /Readable page text/);
  assert.ok(requested[0].url.href.startsWith("https://r.jina.ai/https://example.com/article"));
  assert.equal(requested[0].options.credentials, "omit");
  assert.equal(requested[0].options.referrerPolicy, "no-referrer");

  const extracted = await runBrowserTool("bulk_links", { url: "https://example.com", mode: "sitemap" });
  assert.match(extracted.content, /2 unique URLs extracted/);
  assert.equal(extracted.artifacts[0].mediaType, "text/csv;charset=utf-8");
  assert.match(extracted.artifacts[0].content, /https:\/\/example.com\/a/);
  assert.doesNotMatch(extracted.artifacts[0].content, /127\.0\.0\.1|javascript:/);
  assert.equal(requested[1].url.href, "https://example.com/sitemap.xml");
});

test("page links and images are parsed without executing fetched HTML", async t => {
  const requests = [];
  const html = '<a href="/docs">Documentation</a><a href="mailto:help@example.com">Email</a><img src="/logo.png" alt="Brand mark">';
  mockFetch(t, async (input, options) => {
    requests.push({ url: new URL(input), options });
    return new Response(html);
  });
  class FakeDOMParser {
    parseFromString(markup) {
      assert.equal(markup, html);
      const anchors = [
        { getAttribute: name => name === "href" ? "/docs" : null, textContent: "Documentation" },
        { getAttribute: name => name === "href" ? "mailto:help@example.com" : null, textContent: "Email" },
      ];
      const images = [{ getAttribute: name => ({ src: "/logo.png", alt: "Brand mark" })[name] || null, textContent: "" }];
      return { querySelectorAll: selector => selector === "a[href]" ? anchors : images };
    }
  }
  await withGlobalMocks({ DOMParser: FakeDOMParser }, async () => {
    const links = await runBrowserTool("bulk_links", { url: "https://example.com/page", mode: "links" });
    assert.match(links.content, /1 unique URL extracted/);
    assert.match(links.artifacts[0].content, /https:\/\/example.com\/docs/);
    assert.doesNotMatch(links.artifacts[0].content, /mailto:/);
    const images = await runBrowserTool("bulk_links", { url: "https://example.com/page", mode: "images" });
    assert.match(images.content, /1 unique URL extracted/);
    assert.match(images.artifacts[0].content, /https:\/\/example.com\/logo.png/);
  });
  assert.equal(requests.length, 2);
  assert.ok(requests.every(item => item.options.credentials === "omit"));
  await assert.rejects(runBrowserTool("bulk_links", { url: "https://example.com", mode: "unknown" }), /Choose links, images, or sitemap/);
});

test("isolated/file toolbox tools enforce their local size and input boundaries", async () => {
  const sandbox = await runBrowserTool("html_sandbox", { html: "<button>Go</button>", css: "", javascript: "" });
  assert.equal(sandbox.artifacts[0].interactive, true);
  assert.match(sandbox.artifacts[0].content, /sandbox|Content-Security-Policy/);
  assert.match(sandbox.artifacts[0].content, /connect-src 'none'/);
  await assert.rejects(runBrowserTool("html_sandbox", { html: "x".repeat(12_001) }), /at most 12,000 characters/);

  await assert.rejects(runBrowserTool("python_runner", { code: "x".repeat(10_001) }), /10,000 characters/);
  await assert.rejects(runBrowserTool("js_worker", { code: "x".repeat(10_001) }), /10,000 characters/);
  await assert.rejects(runBrowserTool("image_ocr", { file: { type: "text/plain", size: 100 } }), /Choose a PNG, JPEG/);
  await assert.rejects(runBrowserTool("image_convert", { file: null }), /Choose a PNG, JPEG, or WebP image/);
  await assert.rejects(runBrowserTool("qr", { text: "" }), /Enter text or a URL/);
  await assert.rejects(runBrowserTool("chart", { data: "{}" }), /Each chart dataset/);
  await assert.rejects(runBrowserTool("mermaid", { definition: "" }), /Enter a Mermaid/);
  await assert.rejects(runBrowserTool("zip", { files: JSON.stringify({ "../escape.txt": "no" }) }), /Unsafe project path/);
  await assert.rejects(runBrowserTool("pdf", { files: [] }), /Choose 1–12 PDFs/);
});

test("Python and JavaScript runners pass bounded code to a cancelable isolated worker", async () => {
  const sessions = [];
  const runner = mockIsolatedBrowser((input, options) => {
    class FakeWorker {
      constructor(url, workerOptions) { this.url = url; this.name = workerOptions.name; sessions.push(this); }
      postMessage(message) {
        assert.equal(message.code, input.code);
        queueMicrotask(() => this.onmessage?.({ data: {
          __toolToken: input.resultToken, ok: true,
          output: input.python ? "Python output" : "JavaScript output", returned: "42",
        } }));
      }
      terminate() { this.terminated = true; }
    }
    return { Worker: FakeWorker };
  }, (input, options) => {
    assert.equal(options.workerSources[0], "blob:");
    if (input.python) {
      assert.equal(options.timeoutMs, 90_000);
      assert.deepEqual(options.scriptSources, ["https://cdn.jsdelivr.net"]);
      assert.deepEqual(options.connectSources, ["https://cdn.jsdelivr.net"]);
      assert.match(input.sourceText, /loadPyodide/);
    } else {
      assert.equal(options.timeoutMs, 8_000);
      assert.deepEqual(options.scriptSources, []);
      assert.deepEqual(options.connectSources, []);
      assert.match(input.sourceText, /AsyncFunctionCtor/);
    }
  });

  const python = await runBrowserTool("python_runner", { code: "print('hello')" }, { isolatedRunner: runner });
  assert.match(python.content, /Python output/);
  assert.match(python.content, /Return value: 42/);
  assert.equal(python.summary, "Python run complete");
  const javascript = await runBrowserTool("js_worker", { code: "return 6 * 7;" }, { isolatedRunner: runner });
  assert.match(javascript.content, /JavaScript output/);
  assert.equal(javascript.summary, "JavaScript run complete");
  assert.equal(sessions.length, 2);
  assert.ok(sessions.every(worker => worker.terminated));
});

test("Python runner remains functional when its callback is serialized into the isolated frame", async () => {
  // The iframe re-evaluates operation.toString() without its lexical closure; a minified free variable caused the reported "u is not defined" error.
  let postedMessage;
  let terminated = false;
  const isolatedRunner = async (operation, input) => {
    class FakeWorker {
      postMessage(message) {
        postedMessage = message;
        queueMicrotask(() => this.onmessage?.({ data: {
          __toolToken: input.resultToken,
          ok: true,
          output: "Python output",
          returned: "",
        } }));
      }
      terminate() { terminated = true; }
    }
    const detachedOperation = vm.runInNewContext(`(${operation.toString()})`, {
      URL: { createObjectURL: () => "blob:python-test", revokeObjectURL() {} },
      Blob: class FakeBlob {},
      Worker: FakeWorker,
    });
    return detachedOperation(input);
  };

  const result = await runPythonInSandbox("print('hello')", { packages: ["pandas==2.2.3"], isolatedRunner });
  assert.equal(result, "Python output");
  assert.deepEqual(postedMessage.packages, ["pandas==2.2.3"]);
  assert.equal(terminated, true);
});

test("Python worker errors preserve partial stdout and stderr diagnostics", async () => {
  let terminated = false;
  const traceback = ["Traceback (most recent call last):", "NameError: name 'u' is not defined"].join("\n");
  const isolatedRunner = async (operation, input) => {
    class FakeWorker {
      postMessage() {
        queueMicrotask(() => this.onmessage?.({ data: {
          __toolToken: input.resultToken,
          ok: false,
          error: traceback,
          output: "partial output",
          stderr: "Python traceback",
        } }));
      }
      terminate() { terminated = true; }
    }
    const detachedOperation = vm.runInNewContext(`(${operation.toString()})`, {
      URL: { createObjectURL: () => "blob:python-error-test", revokeObjectURL() {} },
      Blob: class FakeBlob {},
      Worker: FakeWorker,
    });
    return detachedOperation(input);
  };

  await assert.rejects(runPythonInSandbox("print(u)", { isolatedRunner }), error => {
    assert.equal(error.message, traceback);
    assert.equal(error.stdout, "partial output");
    assert.equal(error.stderr, "Python traceback");
    return true;
  });
  assert.equal(terminated, true);
});

test("Pyodide workspace mode receives confined text inputs and returns collected UTF-8 workspace files", async () => {
  let postedMessage;
  let workerSource;
  const runner = async (operation, input, options) => {
    assert.equal(options.timeoutMs, 90_000);
    assert.deepEqual(options.scriptSources, ["https://cdn.jsdelivr.net"]);
    assert.deepEqual(options.connectSources, ["https://cdn.jsdelivr.net"]);
    assert.ok(input.sourceText.includes('const workspaceRoot = collectWorkspaceFiles ? "/nish-workspace" : ""'));
    assert.match(input.sourceText, /TextDecoder\("utf-8", \{ fatal: true \}\)/);
    workerSource = input.sourceText;
    class FakeWorker {
      constructor(url, workerOptions) { this.url = url; this.name = workerOptions.name; }
      postMessage(message) {
        postedMessage = message;
        queueMicrotask(() => this.onmessage?.({ data: {
          __toolToken: input.resultToken,
          ok: true,
          output: "created summary.json",
          returned: "42",
          workspaceFiles: Object.assign(Object.create(null), {
            "scripts/run.py": "print('hello')",
            "summary.json": '{"answer":42}',
            "symbols.txt": "☐ ✓ — ×",
          }),
        } }));
      }
      terminate() {}
    }
    return withGlobalMocks({ Worker: FakeWorker }, () => operation(input));
  };
  const execution = await runPythonInSandbox("print(42)", {
    input: { files: { "scripts/run.py": "print('hello')", "ignored.bin": "base64:AA==" } },
    workspaceMode: true,
    isolatedRunner: runner,
  });
  assert.equal(postedMessage.code, "print(42)");
  assert.equal(postedMessage.workspaceMode, true);
  assert.equal(postedMessage.input.files["scripts/run.py"], "print('hello')");
  assert.equal(postedMessage.input.files["ignored.bin"], "base64:AA==");
  assert.deepEqual(Object.keys(execution.files), ["scripts/run.py", "summary.json", "symbols.txt"]);
  assert.equal(execution.output, "created summary.json");
  assert.equal(workerSource.includes("sendResult({ __toolToken: resultToken, ok: true"), true);
});

test("local OCR and image-conversion tools return text and resized image files", async () => {
  const image = new File(["pixels"], "screen.png", { type: "image/png" });
  let recognizedFile;
  let terminated = false;
  const ocrRunner = mockIsolatedBrowser({ Tesseract: {
    createWorker: async (language, version, options) => {
      assert.equal(language, "eng+hin");
      assert.equal(version, 1);
      assert.equal(options.logger instanceof Function, true);
      return {
        recognize: async file => { recognizedFile = file; return { data: { text: "Recognized browser text" } }; },
        terminate: async () => { terminated = true; },
      };
    },
  } }, (_input, options) => {
    assert.equal(options.timeoutMs, 120_000);
    assert.ok(options.scripts[0].includes("tesseract.js@6.0.1"));
    assert.deepEqual(options.connectSources, ["https://cdn.jsdelivr.net", "https://tessdata.projectnaptha.com"]);
    assert.deepEqual(options.workerSources, ["blob:", "https://cdn.jsdelivr.net"]);
  });
  const ocr = await runBrowserTool("image_ocr", { file: image, language: "eng+hin" }, { isolatedRunner: ocrRunner });
  assert.equal(recognizedFile, image);
  assert.equal(terminated, true);
  assert.equal(ocr.artifacts[0].filename, "screen-ocr.txt");
  assert.equal(ocr.artifacts[0].content, "Recognized browser text");

  let canvasSize;
  let drawCalled = false;
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({ fillRect() {}, drawImage() { drawCalled = true; } }),
    toBlob(callback, type, quality) {
      assert.equal(this.width, 1_600);
      assert.equal(this.height, 900);
      assert.equal(type, "image/webp");
      assert.equal(quality, 0.82);
      callback(new Blob(["converted-image"], { type }));
    },
  };
  class FakeImage {
    naturalWidth = 3_200;
    naturalHeight = 1_800;
    set src(value) { this.source = value; queueMicrotask(() => this.onload?.()); }
  }
  const converted = await withGlobalMocks({
    Image: FakeImage,
    document: { createElement: name => { assert.equal(name, "canvas"); return canvas; } },
  }, () => runBrowserTool("image_convert", { file: image, type: "image/webp", width: 1_600, height: 1_600, quality: 82 }));
  canvasSize = { width: canvas.width, height: canvas.height };
  assert.equal(drawCalled, true);
  assert.equal(converted.artifacts[0].filename, "screen-converted.webp");
  assert.equal(converted.artifacts[0].mediaType, "image/webp");
  assert.equal(converted.artifacts[0].size, 15);
  assert.equal(converted.artifacts[0].encoding, "base64");
  assert.deepEqual(canvasSize, { width: 0, height: 0 });

  class StuckImage { naturalWidth = 32; naturalHeight = 32; set src(value) { this.source = value; } }
  const controller = new AbortController();
  const pending = withGlobalMocks({ Image: StuckImage, document: { createElement: () => canvas } }, () => {
    const result = runBrowserTool("image_convert", { file: image, type: "image/png" }, { signal: controller.signal });
    controller.abort();
    return result;
  });
  await assert.rejects(pending, /cancelled/);
});

test("legacy Pollinations raster image generation is removed from browser tools", async () => {
  assert.ok(!TEMP_AI_CLIENT_TOOLS.some(tool => tool.id === "image_generate"));
  await assert.rejects(runBrowserTool("image_generate", { prompt: "A paper-cut city garden" }), /not available/);
});

test("QR, chart, Mermaid, and ZIP browser tools create sandboxed download artifacts", async () => {
  const pngData = `data:image/png;base64,${Buffer.from("qr-png").toString("base64")}`;
  const qrRunner = mockIsolatedBrowser({ QRCode: {
    toDataURL: async (text, options) => { assert.equal(text, "https://example.com"); assert.equal(options.width, 1_024); return pngData; },
    toString: async (text, options) => `<svg xmlns="http://www.w3.org/2000/svg"><text>${text}</text></svg>`,
  } }, (_input, options) => {
    assert.ok(options.scripts[0].includes("qrcode@1.5.4"));
  });
  const qr = await runBrowserTool("qr", { text: "https://example.com" }, { isolatedRunner: qrRunner });
  assert.deepEqual(qr.artifacts.map(artifact => artifact.filename), ["qr-code.png", "qr-code.svg"]);
  assert.equal(qr.artifacts[0].mediaType, "image/png");
  assert.equal(qr.artifacts[1].mediaType, "image/svg+xml");

  let chartConfig;
  const canvas = {
    width: 0, height: 0,
    getContext: kind => { assert.equal(kind, "2d"); return {}; },
    toBlob(callback, type) { assert.equal(type, "image/png"); callback(new Blob(["chart-png"], { type })); },
  };
  class FakeChart {
    constructor(context, config) { assert.ok(context); chartConfig = config; this.width = 1_280; this.height = 720; }
    update(mode) { assert.equal(mode, "none"); }
    destroy() { this.destroyed = true; }
  }
  const chartRunner = mockIsolatedBrowser({
    Chart: FakeChart,
    document: { createElement: name => { assert.equal(name, "canvas"); return canvas; } },
    requestAnimationFrame: callback => { queueMicrotask(callback); },
  }, (_input, options) => {
    assert.ok(options.scripts[0].includes("chart.js@4.4.7"));
  });
  const chart = await runBrowserTool("chart", {
    title: "Quarterly totals", chartType: "line",
    data: JSON.stringify({ labels: ["Q1", "Q2"], datasets: [{ label: "Sales", data: [4, 9] }] }),
  }, { isolatedRunner: chartRunner });
  assert.equal(chartConfig.type, "line");
  assert.equal(chartConfig.data.labels.length, 2);
  assert.equal(chart.artifacts[0].filename, "chart.png");
  assert.equal(chart.artifacts[0].interactiveChart.type, "line");
  assert.equal(chart.artifacts[0].mediaType, "image/png");

  let mermaidOptions;
  let diagramSource;
  const mermaidRunner = mockIsolatedBrowser({ mermaid: {
    initialize: options => { mermaidOptions = options; },
    render: async (_id, source) => { diagramSource = source; return { svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>bad()</script><text>Safe diagram</text></svg>' }; },
  } }, (_input, options) => {
    assert.equal(options.timeoutMs, 45_000);
    assert.ok(options.modules[0].url.includes("mermaid@11.12.1"));
  });
  const diagram = await runBrowserTool("mermaid", { definition: "flowchart TD\\n A --> B" }, { isolatedRunner: mermaidRunner });
  assert.equal(diagramSource, "flowchart TD\\n A --> B");
  assert.equal(mermaidOptions.securityLevel, "strict");
  assert.doesNotMatch(diagram.artifacts[0].content, /<script/);
  assert.equal(diagram.artifacts[0].mediaType, "image/svg+xml");

  const zippedEntries = [];
  class FakeZip {
    file(name, content) { zippedEntries.push([name, content]); }
    async generateAsync(options) { assert.equal(options.type, "blob"); return new Blob(["zip-bytes"], { type: "application/zip" }); }
  }
  const zipRunner = mockIsolatedBrowser({ JSZip: FakeZip }, (_input, options) => {
    assert.ok(options.scripts[0].includes("jszip@3.10.1"));
  });
  const zip = await runBrowserTool("zip", { filename: "demo.zip", files: JSON.stringify({ "src/main.luau": "print('ok')" }) }, { isolatedRunner: zipRunner });
  assert.deepEqual(zippedEntries, [["src/main.luau", "print('ok')"]]);
  assert.equal(zip.artifacts[0].filename, "demo.zip");
  assert.equal(zip.artifacts[0].mediaType, "application/zip");
  assert.equal(zip.artifacts[0].encoding, "base64");
  await assert.rejects(runBrowserTool("chart", { data: "x".repeat(10_001) }), /10,000 characters/);
});

test("PDF toolbox can merge files, extract selected pages, or split every page locally", async () => {
  const runtime = mockPdfRuntime();
  const archiveEntries = [];
  class FakeZip {
    file(name, content) { archiveEntries.push([name, content]); }
    async generateAsync(options) { assert.equal(options.type, "blob"); return new Blob(["split-archive"], { type: "application/zip" }); }
  }
  const runner = mockIsolatedBrowser({ PDFLib: runtime.PDFLib, JSZip: FakeZip }, (_input, options) => {
    assert.ok(options.scripts.some(url => url.includes("pdf-lib@1.17.1")));
  });
  const first = new File([new Uint8Array([1, 2])], "first.pdf", { type: "application/pdf" });
  const second = new File([new Uint8Array([3, 4, 5])], "second.pdf", { type: "application/pdf" });
  const merged = await runBrowserTool("pdf", { action: "merge", files: [first, second] }, { isolatedRunner: runner });
  assert.match(merged.content, /Merged 2 PDFs into 5 pages locally/);
  assert.equal(merged.artifacts[0].mediaType, "application/pdf");
  assert.equal(merged.artifacts[0].size, 4);

  const source = new File([new Uint8Array([1, 2, 3, 4])], "source.pdf", { type: "application/pdf" });
  const selected = await runBrowserTool("pdf", { action: "split", files: [source], pages: "1-2,4" }, { isolatedRunner: runner });
  assert.match(selected.content, /Extracted 3 pages \(1, 2, 4\) locally/);
  assert.equal(selected.artifacts[0].filename, "selected-pages.pdf");
  assert.equal(selected.artifacts[0].mediaType, "application/pdf");

  const allPages = await runBrowserTool("pdf", { action: "split", files: [source], pages: "" }, { isolatedRunner: runner });
  assert.match(allPages.content, /Split a 4-page PDF into 4 individual page files/);
  assert.equal(allPages.artifacts[0].filename, "split-pages.zip");
  assert.equal(allPages.artifacts[0].mediaType, "application/zip");
  assert.deepEqual(archiveEntries.map(([name]) => name), ["page-001.pdf", "page-002.pdf", "page-003.pdf", "page-004.pdf"]);
});

test("browser public-data tools use fixed public providers and respect user cancellation signals", async t => {
  const requests = [];
  mockFetch(t, async (input, options = {}) => {
    const url = new URL(input, "https://chat.example.test");
    requests.push({ url, options });
    if (url.hostname === "noembed.com") return jsonResponse({ title: "Example video", author_name: "Example channel", thumbnail_url: "https://img.youtube.com/thumb.jpg" });
    if (url.pathname === "/api/youtube-captions") return jsonResponse({ transcript: "A short public transcript." });
    if (url.hostname === "en.wikipedia.org") return jsonResponse({ title: "Delhi", extract: "Delhi is the capital of India.", content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Delhi" } } });
    if (url.hostname === "en.wiktionary.org") return jsonResponse({ query: { pages: { 1: { title: "garden", extract: "A cultivated area." } } } });
    if (url.hostname === "geocoding-api.open-meteo.com") return jsonResponse({ results: [{ name: "Delhi", admin1: "Delhi", country: "India", latitude: 28.6, longitude: 77.2 }] });
    if (url.hostname === "api.open-meteo.com") return jsonResponse({ current: { time: "2026-11-07T12:00", weather_code: 0, temperature_2m: 27, apparent_temperature: 28, relative_humidity_2m: 40, wind_speed_10m: 8, precipitation: 0 }, hourly: { time: ["2026-11-07T12:00", "2026-11-07T13:00"], temperature_2m: [27, 28], precipitation_probability: [0, 0], wind_speed_10m: [8, 9] } });
    if (url.hostname === "air-quality-api.open-meteo.com") return jsonResponse({ hourly: { time: ["2026-11-07T12:00"], us_aqi: [35], european_aqi: [18] } });
    if (url.hostname === "api.coinbase.com") return jsonResponse({ data: { rates: { INR: "83.25" } } });
    if (url.hostname === "users.roblox.com" && url.pathname.endsWith("/usernames/users")) return jsonResponse({ data: [{ id: 156, name: "Builderman", displayName: "Builderman" }] });
    if (url.hostname === "users.roblox.com" && url.pathname.endsWith("/156")) return jsonResponse({ id: 156, name: "Builderman", displayName: "Builderman", created: "2006-02-27T00:00:00Z" });
    if (url.hostname === "thumbnails.roblox.com") return jsonResponse({ data: [{ imageUrl: "https://tr.rbxcdn.com/avatar.png" }] });
    if (url.hostname === "api.mcsrvstat.us") return jsonResponse({ online: true, hostname: "play.example.net", version: "1.21", players: { online: 2, max: 20 }, motd: { clean: ["Welcome"] } });
    throw new Error(`Unexpected public URL: ${url.href}`);
  });

  const youtube = await runBrowserTool("youtube", { url: "https://youtu.be/dQw4w9WgXcQ", language: "en" });
  assert.match(youtube.content, /A short public transcript/);
  assert.ok(requests.some(item => item.url.hostname === "noembed.com"));
  const captionRequest = requests.find(item => item.url.pathname === "/api/youtube-captions");
  assert.ok(captionRequest);
  assert.equal(captionRequest.options.credentials, "same-origin");

  const wiki = await runBrowserTool("wiki", { term: "Delhi", mode: "wikipedia" });
  assert.match(wiki.content, /capital of India/);
  const dictionary = await runBrowserTool("wiki", { term: "garden", mode: "dictionary" });
  assert.match(dictionary.content, /A cultivated area/);

  const weather = await runBrowserTool("weather", { city: "Delhi" });
  assert.match(weather.content, /US AQI 35/);
  const currency = await runBrowserTool("currency", { amount: 100, from: "USD", to: "INR" });
  assert.match(currency.content, /8,325 INR/);
  const roblox = await runBrowserTool("game_lookup", { mode: "roblox", query: "Builderman" });
  assert.match(roblox.content, /Roblox profile/);
  const minecraft = await runBrowserTool("game_lookup", { mode: "minecraft", query: "play.example.net" });
  assert.match(minecraft.content, /Online/);
  assert.ok(requests.filter(item => item.url.pathname !== "/api/youtube-captions").every(item => item.options.credentials === "omit" && item.options.referrerPolicy === "no-referrer"));

  let spoken;
  const speech = await runBrowserTool("tts", { text: "Hello", voice: "", rate: 1 }, { onSpeak: (...args) => { spoken = args; return true; } });
  assert.equal(spoken[0], "Hello");
  assert.match(speech.content, /Read 5 characters aloud/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runBrowserTool("weather", { city: "Delhi" }, { signal: controller.signal }), /cancelled/);
});

test("sitemap extraction decodes XML entities, deduplicates entries, and ignores malformed numeric entities", () => {
  const sitemap = "<urlset><url><loc>https://example.com/a&amp;b</loc></url><url><loc>https://example.com/a&amp;b</loc></url><url><loc>https://example.com/&#999999999999;</loc></url></urlset>";
  assert.deepEqual(extractSitemapUrls(sitemap), ["https://example.com/a&b", "https://example.com/&#999999999999;"]);
});

test("Markdown extraction separates linked images from navigable links and resolves relative paths", () => {
  const markdown = "[Home](/home) ![Logo](../assets/logo.png) [Docs](<https://docs.example.test/a?q=1>)";
  assert.deepEqual(extractMarkdownLinks(markdown, "https://example.test/page"), ["https://example.test/home", "https://docs.example.test/a?q=1"]);
  assert.deepEqual(extractMarkdownImages(markdown, "https://example.test/page"), ["https://example.test/assets/logo.png"]);
});

test("YouTube URL parsing accepts known public URL formats and rejects unrelated hosts", () => {
  assert.equal(parseYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?t=2"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.throws(() => parseYouTubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ"), /valid YouTube/);
});

test("PDF page selection validates and normalizes page ranges", () => {
  assert.deepEqual(parsePdfPageSelection("1-3,5,2", 6), [0, 1, 2, 4]);
  assert.deepEqual(parsePdfPageSelection("", 3), [0, 1, 2]);
  assert.throws(() => parsePdfPageSelection("0,2", 3), /between 1 and 3/);
  assert.throws(() => parsePdfPageSelection("4-2", 5), /between 1 and 5/);
  assert.throws(() => parsePdfPageSelection("x", 5), /look like/);
});

test("CSV output quotes commas, quotes, and line breaks", () => {
  assert.equal(buildCsv([["name", "note"], ["Ada", 'said "hello", again']]), '"name","note"\r\n"Ada","said ""hello"", again"');
});

test("interactive sandbox CSP allows only inline script/style and denies network or same-origin embedding", () => {
  const html = buildSandboxDocument({ html: "<button>Go</button>", css: "</style><script>bad()</script>", javascript: "document.title = 'preview';</script>" });
  assert.match(html, /default-src 'none'/);
  assert.match(html, /script-src 'unsafe-inline'/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /form-action 'none'/);
  assert.doesNotMatch(html, /connect-src https?:/);
});
