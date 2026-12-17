import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { createAIStreamResponse } from "../functions/api/ai-chat.js";

function parseEvents(output) {
  return output.split(/\r?\n\r?\n/).flatMap(block => {
    const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    try { return [JSON.parse(data)]; } catch { return []; }
  });
}

async function runToolCall(name, args, {
  messages = [{ role: "user", content: name === "svg_to_pdf" ? "Convert this SVG file to a PDF." : name === "create_pdf_file" ? "Create a PDF document." : `Run the ${name} tool.` }],
  workspaceFiles = [],
  finalAnswer = "The requested task is complete.",
  providerToolCalls = null,
  searchImpl = async () => [],
} = {}) {
  let providerCalls = 0;
  const providerRequests = [];
  let continuedMessages = [];
  const response = await createAIStreamResponse({
    messages,
    workspaceFiles,
    env: { BAZAARLINK_API_KEY: "pdf-svg-test-key" },
    userId: "pdf-svg-test",
    searchImpl,
    fetchImpl: async (_url, options) => {
      providerCalls += 1;
      const request = JSON.parse(options.body);
      providerRequests.push(request);
      continuedMessages = request.messages;
      const calls = Array.isArray(providerToolCalls) ? providerToolCalls : [{ name, args }];
      if (providerCalls <= calls.length) {
        const currentCall = calls[providerCalls - 1];
        return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
          role: "assistant",
          tool_calls: [{ id: `call-${currentCall.name}`, type: "function", function: { name: currentCall.name, arguments: JSON.stringify(currentCall.args) } }],
        } }] }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: {
        role: "assistant", content: finalAnswer,
      } }] }), { headers: { "content-type": "application/json" } });
    },
  });
  const output = await response.text();
  const events = parseEvents(output);
  const resultMessages = continuedMessages.filter(message => message.role === "tool");
  return {
    providerCalls,
    providerRequests,
    output,
    events,
    artifact: events.find(event => event.type === "artifact")?.artifact,
    toolResult: resultMessages[0] ? JSON.parse(resultMessages[0].content) : null,
    toolResults: resultMessages.map(message => ({ toolCallId: message.tool_call_id, ...JSON.parse(message.content) })),
  };
}

const simpleSvg = (label = "Designed page") => `<svg xmlns="http://www.w3.org/2000/svg" width="612" height="792" viewBox="0 0 612 792"><rect width="612" height="792" fill="#101418"/><text x="48" y="80" font-size="24" fill="#ffffff">${label}</text></svg>`;

test("SVG-to-PDF output is a valid vector PDF with full-page artwork, transformed paths, text, and page previews", async () => {
  const sourceSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="200" height="100" fill="#101418"/><g transform="translate(5 3) scale(2)"><path d="M 20 50 A 20 20 0 0 1 60 50" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/><text x="10" y="20" font-size="12" font-weight="bold" fill="#ffffff">Vector GUI</text></g></svg>';
  const converted = await runToolCall("svg_to_pdf", { filename: "composed-ui", svg: sourceSvg });
  assert.equal(converted.toolResult.ok, true);
  assert.equal(converted.artifact.mediaType, "application/pdf");
  assert.match(converted.artifact.previewSpec.svg, /\bviewBox="0 0 200 100"/, "the browser preview preserves SVG's case-sensitive viewBox attribute");
  assert.doesNotMatch(converted.artifact.previewSpec.svg, /\bviewbox=/, "sanitization never emits a lower-case, browser-ignored viewbox attribute");
  const bytes = Buffer.from(converted.artifact.content, "base64");
  const pdf = bytes.toString("ascii");
  const parsed = await PDFDocument.load(bytes);
  assert.equal(parsed.getPageCount(), 1, "the generated PDF is parseable and contains the expected page");
  assert.match(pdf, /0\.063 0\.078 0\.094 rg/);
  assert.match(pdf, /0\.22 0\.741 0\.973 RG/);
  assert.match(pdf, /BT \/F2 1 Tf 73\.44 0 0 73\.44 [\d.]+ [\d.]+ Tm/, "nested SVG transforms scale the bold text with its artwork");
  assert.match(pdf, /q 6\.12 0 0 -6\.12 [\d.]+ [\d.]+ cm/, "nested transforms are applied to the vector path group");
  assert.match(pdf, / c /, "SVG arc commands are converted to cubic Bezier curves");
  assert.ok(pdf.includes(`<${Buffer.from("Vector GUI", "ascii").toString("hex")}> Tj`));
  assert.doesNotMatch(pdf, /\/Subtype \/Image\b/, "the SVG is drawn as native PDF vectors, not a raster screenshot");

  const explicitlyClosedShapes = await runToolCall("svg_to_pdf", {
    filename: "closed-svg-shapes",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><g transform="translate(10 0)"><rect width="20" height="20" fill="#ff0000"></rect><circle cx="30" cy="30" r="5" fill="#00ff00"></circle></g></svg>',
  });
  const closedPdf = Buffer.from(explicitlyClosedShapes.artifact.content, "base64").toString("ascii");
  assert.equal((closedPdf.match(/q 6\.12 0 0 -6\.12 61\.2 /g) || []).length, 2, "explicit end tags for empty SVG shapes do not pop the surrounding transformed group");

  const fullPage = await runToolCall("create_pdf_file", {
    filename: "full-page-cover",
    title: "Full-page cover",
    svg: simpleSvg(),
  }, { messages: [{ role: "user", content: "Create a full-page PDF cover." }] });
  const fullBytes = Buffer.from(fullPage.artifact.content, "base64");
  const fullPdf = fullBytes.toString("ascii");
  const fullDocument = await PDFDocument.load(fullBytes);
  assert.deepEqual(fullDocument.getPage(0).getSize(), { width: 612, height: 792 });
  assert.match(fullPdf, /1 0 0 -1 0 792 cm 0\.063 0\.078 0\.094 rg\s+0 0 612 792 re f Q/, "the custom SVG reaches the PDF page edges without the old fixed-shell margins");

  const secondPage = simpleSvg("Second page");
  const multipage = await runToolCall("create_pdf_file", {
    filename: "two-page-artwork",
    title: "Two page artwork",
    pages: [simpleSvg("First page"), secondPage],
  }, { messages: [{ role: "user", content: "Create a two-page PDF with custom page artwork." }] });
  const multiBytes = Buffer.from(multipage.artifact.content, "base64");
  assert.equal((await PDFDocument.load(multiBytes)).getPageCount(), 2);
  assert.equal(multipage.artifact.previewSpec.pageCount, 2);
  assert.deepEqual(multipage.artifact.previewSpec.pages, [simpleSvg("First page"), secondPage]);
});

test("SVG-to-PDF resolves percentage-based page and text-box dimensions instead of dropping their backgrounds", async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 100 100"><rect width="100%" height="100%" fill="#101418"/><rect x="10%" y="20%" width="80%" height="60%" rx="3%" fill="#ffffff"/><text x="50%" y="55%" font-size="12" text-anchor="middle" fill="#111827">Card</text></svg>';
  const converted = await runToolCall("svg_to_pdf", { filename: "percentage-text-card", svg });
  assert.equal(converted.toolResult.ok, true);
  const bytes = Buffer.from(converted.artifact.content, "base64");
  const pdf = bytes.toString("ascii");
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
  assert.match(pdf, /0\.063 0\.078 0\.094 rg\s+0 0 100 100 re f/, "a full-canvas background with 100 percent width and height reaches the PDF content stream");
  assert.match(pdf, /1 1 1 rg\s+13 20 m 87 20 l 88\.66 20/, "percentage-based text-card coordinates, corner radius, and white background are resolved against the SVG viewBox");
  assert.match(pdf, /BT \/F1 1 Tf 73\.44 0 0 73\.44 229\.62 365\.4 Tm/, "percentage-based text anchors are converted to viewBox coordinates");
});

test("SVG-to-PDF outlines Devanagari text with bundled glyphs instead of hollow WinAnsi placeholders", async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="100%" height="100%" fill="#ffffff"/><rect x="8" y="12" width="184" height="76" fill="#eff6ff"/><text x="16" y="62" font-size="24" fill="#111827">नमस्ते दुनिया</text></svg>';
  const converted = await runToolCall("svg_to_pdf", { filename: "hindi-card", svg });
  assert.equal(converted.toolResult.ok, true);
  const bytes = Buffer.from(converted.artifact.content, "base64");
  const pdf = bytes.toString("ascii");
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
  assert.match(pdf, /1 1 1 rg\s+0 0 200 100 re f/, "the Unicode card retains its white background");
  assert.match(pdf, /0\.937 0\.965 1 rg\s+8 12 184 76 re f/, "the inner text-card surface is preserved behind outlined glyphs");
  assert.ok((pdf.match(/ f Q/g) || []).length > 8, "each shaped Devanagari glyph is emitted as a vector outline");
  assert.doesNotMatch(pdf, /U\+0928|\?\?\?/, "supported Devanagari characters do not degrade to hollow-glyph placeholders");
  assert.doesNotMatch(pdf, /\/Subtype \/Image\b/, "Unicode text remains vector artwork rather than a raster screenshot");
});

test("SVG PDF conversion rejects unsupported visual features with actionable diagnostics", async () => {
  const cases = [
    ["stylesheet", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><style>rect{fill:#fff}</style><rect width="20" height="20"/></svg>', /stylesheets are not supported/],
    ["external-image", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><image href="https://example.test/a.png" width="20" height="20"/></svg>', /images, <use> references/],
    ["filter", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><defs><filter id="shadow"><feGaussianBlur stdDeviation="2"/></filter></defs><rect width="20" height="20" filter="url(#shadow)"/></svg>', /filters are not supported/],
    ["alpha-color", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#11223380"/></svg>', /color alpha is not supported/],
    ["transparency", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#112233" opacity="0.5"/></svg>', /SVG transparency is not supported/],
    ["gradient", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><defs><linearGradient id="paint"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect width="20" height="20" fill="url(#paint)"/></svg>', /gradient or pattern paints are not supported/],
    ["positioned-tspan", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><text x="1" y="10"><tspan x="1" dy="4">Line</tspan></text></svg>', /Positioned or styled SVG <tspan> elements are not supported/],
    ["mismatched-tags", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><g></svg></g>', /mismatched closing tags/],
  ];
  for (const [name, svg, diagnostic] of cases) {
    const result = await runToolCall("svg_to_pdf", { filename: `unsupported-${name}`, svg });
    assert.equal(result.artifact, undefined, `${name} must not produce a fake PDF artifact`);
    assert.equal(result.toolResult.ok, false);
    assert.match(result.toolResult.error, diagnostic);
    assert.ok(result.events.some(event => event.type === "tool" && event.name === "svg_to_pdf" && event.state === "failed"));
  }
});

test("requested PDFs require bespoke SVG pages and never fall back to text-only page shells", async () => {
  const result = await runToolCall("create_pdf_file", {
    filename: "preset-only",
    title: "Preset-only document",
    text: "This text must not be silently laid out on the old fixed page shell.",
  }, { messages: [{ role: "user", content: "Create a text-first PDF document." }] });
  assert.equal(result.artifact, undefined);
  assert.equal(result.toolResult.ok, false);
  assert.match(result.toolResult.error, /needs a bespoke SVG design/);
  assert.match(result.toolResult.error, /preset text-document layout is disabled/);
  assert.equal(result.events.some(event => event.type === "artifact"), false);
  const resetIndex = result.events.findLastIndex(event => event.type === "reset" && event.scope === "request");
  const visible = result.events.slice(resetIndex + 1).filter(event => event.type === "content").map(event => event.delta).join("");
  assert.match(visible, /No PDF artifact was created/);
  assert.doesNotMatch(visible, /PDF is ready/i);
});

test("failed required PDF generation rolls back false success claims and reports the conversion diagnostic", async () => {
  let providerCalls = 0;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Convert this SVG to a PDF." }],
    env: { BAZAARLINK_API_KEY: "pdf-svg-test-key" },
    userId: "pdf-svg-failure-test",
    fetchImpl: async () => {
      providerCalls += 1;
      if (providerCalls === 1) return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
        role: "assistant",
        tool_calls: [{ id: "empty-svg", type: "function", function: {
          name: "svg_to_pdf", arguments: JSON.stringify({ filename: "empty", svg: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>' }),
        } }],
      } }] }), { headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: {
        role: "assistant", content: "Your PDF is ready to download.",
      } }] }), { headers: { "content-type": "application/json" } });
    },
  });
  const events = parseEvents(await response.text());
  assert.equal(providerCalls, 2);
  assert.equal(events.filter(event => event.type === "artifact").length, 0);
  assert.ok(events.some(event => event.type === "tool" && event.name === "svg_to_pdf" && event.state === "failed"));
  const resetIndex = events.findLastIndex(event => event.type === "reset" && event.scope === "request");
  const visible = events.slice(resetIndex + 1).filter(event => event.type === "content").map(event => event.delta).join("");
  assert.match(visible, /no supported visible vector shapes or text/i);
  assert.match(visible, /No PDF artifact was created/);
  assert.doesNotMatch(visible, /PDF is ready to download/i);
});

test("a stale PDF request and attached SVG-like text cannot hijack a later Delhi temperature question", async () => {
  const oldSvgTextAttachment = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100"/></svg>';
  const result = await runToolCall("svg_to_pdf", { filename: "stale-attachment", svg: oldSvgTextAttachment }, {
    messages: [
      { role: "user", content: "Convert the attached .jpg.txt file to a PDF." },
      { role: "assistant", content: "The earlier conversion failed because the file was not valid SVG." },
      { role: "user", content: "Broo tell current temp in dehli broro" },
    ],
    workspaceFiles: [{ filename: "uploads/2a5c0fc543ef92d023a78f5e_photo.jpg.txt", content: oldSvgTextAttachment }],
    finalAnswer: "I couldn't verify Delhi's current temperature from the search results. No PDF was created.",
    providerToolCalls: [
      { name: "search_web", args: { query: "Delhi current temperature now" } },
      { name: "svg_to_pdf", args: { filename: "stale-attachment", svg: oldSvgTextAttachment } },
    ],
    searchImpl: async () => [],
  });
  const firstRequest = result.providerRequests[0];
  assert.deepEqual(firstRequest.tool_choice, { type: "function", function: { name: "search_web" } }, "the current weather question triggers a focused search, not the old PDF intent");
  assert.equal(firstRequest.tools.some(tool => ["create_pdf_file", "svg_to_pdf"].includes(tool.function.name)), false, "PDF artifact tools are omitted unless the current turn authorizes them");
  assert.equal(result.artifact, undefined);
  assert.equal(result.events.some(event => event.type === "artifact"), false, "the stale attachment must not produce an artifact");
  const deniedStaleTool = result.toolResults.find(tool => tool.toolCallId === "call-svg_to_pdf");
  assert.equal(deniedStaleTool.ok, false, "a provider's stale conversion call is rejected at dispatch");
  assert.match(deniedStaleTool.error, /not authorized by the current user message/);
  assert.equal(result.events.some(event => event.type === "content" && /not a valid SVG file/i.test(event.delta)), false);
  assert.ok(result.events.some(event => event.type === "content" && /Delhi's current temperature/i.test(event.delta)), "the answer stays on the latest weather question");
  assert.equal(result.providerCalls, 3, "after the required weather search and stale-call denial, the assistant finishes the current turn");
});

test("a fresh explicit PDF request still generates a real downloadable PDF artifact", async () => {
  const request = "Create a one-page PDF cover with the supplied custom artwork.";
  const generated = await runToolCall("create_pdf_file", {
    filename: "fresh-request-cover",
    title: "Fresh request cover",
    svg: simpleSvg("Fresh PDF request"),
  }, { messages: [{ role: "user", content: request }] });
  assert.equal(generated.toolResult.ok, true);
  assert.deepEqual(generated.providerRequests[0].tool_choice, { type: "function", function: { name: "create_pdf_file" } });
  assert.ok(generated.providerRequests[0].tools.some(tool => tool.function.name === "create_pdf_file"));
  assert.equal(generated.providerRequests[0].tools.some(tool => tool.function.name === "svg_to_pdf"), false, "only the matching authorized PDF tool is exposed");
  assert.equal(generated.providerRequests[1].tools.some(tool => ["create_pdf_file", "svg_to_pdf"].includes(tool.function.name)), false, "PDF creation tools are removed after the artifact succeeds");
  assert.equal(generated.artifact.mediaType, "application/pdf");
  assert.equal(generated.artifact.encoding, "base64");
  assert.equal(generated.artifact.filename, "fresh-request-cover.pdf");
  const bytes = Buffer.from(generated.artifact.content, "base64");
  assert.equal(bytes.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1, "the emitted downloadable file is a parseable, genuinely generated one-page PDF");
});

test("PDF tool selection distinguishes custom SVG page design from SVG-to-PDF conversion", async () => {
  const cases = [
    ["Create a bespoke PDF using custom SVG artwork of a tree.", "create_pdf_file"],
    ["PDF please.", "create_pdf_file"],
    ["I'd like a PDF of this plan.", "create_pdf_file"],
    ["A PDF would be helpful.", "create_pdf_file"],
    ["What I need is a PDF of this plan.", "create_pdf_file"],
    ["What is a PDF?", "auto"],
    ["Format this plan as a PDF.", "create_pdf_file"],
    ["Convert this SVG file to a PDF.", "svg_to_pdf"],
    ["SVG to PDF, please.", "svg_to_pdf"],
    ["Create a PDF from the existing SVG.", "svg_to_pdf"],
    ["Convert this PDF to SVG.", "auto"],
    ["How do I convert an SVG into a PDF?", "auto"],
  ];
  for (const [request, expectedName] of cases) {
    let providerRequest;
    const response = await createAIStreamResponse({
      messages: [{ role: "user", content: request }],
      env: { BAZAARLINK_API_KEY: "pdf-svg-test-key" },
      userId: "pdf-svg-routing-test",
      fetchImpl: async (_url, options) => {
        providerRequest = JSON.parse(options.body);
        return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: {
          role: "assistant", content: "No file was requested by this routing test provider.",
        } }] }), { headers: { "content-type": "application/json" } });
      },
    });
    await response.text();
    const expectedChoice = expectedName === "auto" ? "auto" : { type: "function", function: { name: expectedName } };
    assert.deepEqual(providerRequest.tool_choice, expectedChoice, `tool choice for: ${request}`);
  }
});
