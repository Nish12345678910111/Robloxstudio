import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { createAIStreamResponse, onRequestPost } from "../functions/api/ai-chat.js";
import { createAIChatArtifactHandlers } from "../functions/api/ai-artifacts.js";
import { fetchVerifiedServerPdf } from "../cloudflare-pages/src/shared/nish-ai-chat-artifacts.js";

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
  registerPdfArtifactImpl = null,
  deletePdfArtifactImpl = null,
  artifactRequestKey = "",
  requestSignal,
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
    ...(registerPdfArtifactImpl ? { registerPdfArtifactImpl } : {}),
    ...(deletePdfArtifactImpl ? { deletePdfArtifactImpl } : {}),
    ...(artifactRequestKey ? { artifactRequestKey } : {}),
    ...(requestSignal ? { requestSignal } : {}),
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
          tool_calls: [{ id: `call-${currentCall.name}${calls.filter(call => call.name === currentCall.name).length > 1 ? `-${providerCalls}` : ""}`, type: "function", function: { name: currentCall.name, arguments: JSON.stringify(currentCall.args) } }],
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

const treeArticlePages = [
  {
    title: "A tree, from root to crown",
    text: "Trees are long-lived vascular plants built from roots, a woody stem, and a branching crown. Their leaves capture sunlight and use photosynthesis to turn water and carbon dioxide into sugars, releasing oxygen as a by-product. New wood is produced by the cambium beneath the bark; annual layers can record seasons of growth, drought, injury, and recovery. Roots anchor the tree while absorbing water and mineral nutrients, often in partnership with soil fungi. A tree is not simply a large plant: it is a changing structure that connects air, soil, water, and the living communities around it. Species differ in leaf shape, bark, seed, growth rate, and tolerance, so careful identification helps explain how a tree fits its habitat.",
  },
  {
    title: "Forests are living networks",
    text: "A forest is more than a collection of trunks. Trees share space with shrubs, fungi, insects, birds, mammals, and countless soil organisms. Fallen leaves become litter, decomposers return nutrients, and roots hold soil in place. Canopies intercept rain and create a layered habitat: sunlight reaches some plants while shade and moisture shelter others. Different species respond differently to fire, storms, pests, and dry years; diversity can make an ecosystem less vulnerable to a single disturbance. Forest edges, wetlands, and old trees each support distinct communities. Protecting a forest therefore means caring for its connections, not only counting standing timber. When people observe a woodland, signs such as seedlings, deadwood, fungi, and birds reveal how these relationships are changing.",
  },
  {
    title: "Why trees matter in cities",
    text: "Urban trees can make streets more comfortable by shading pavement and people, softening wind, and cooling nearby air through evapotranspiration. Their crowns intercept some rain, while healthy soils help water soak in rather than rush across sealed surfaces. Trees provide habitat and make everyday routes more pleasant, but benefits depend on species, location, maintenance, and long-term survival. Roots need room, young trunks need protection, and overhead wires or underground pipes can limit planting choices. A single planting cannot solve air pollution or extreme heat on its own; connected shade, good building design, clean transport, and reliable care also matter. Communities gain the most when tree plans prioritize hotter, less shaded neighborhoods and include residents in decisions about species, access, and upkeep.",
  },
  {
    title: "Planting for a place",
    text: "Successful planting begins before a shovel reaches the ground. Check local climate, soil drainage, available rooting space, mature crown width, nearby structures, and the needs of the people who will use the site. Choose a species suited to the region rather than one selected only for fast growth or a fashionable appearance. Plant at the correct depth, keep the root flare visible, and spread mulch over the root zone without piling it against the trunk. Water deeply during establishment, then adjust as roots expand and rainfall changes. Young trees may need support or protection from damage, but ties should not constrict growth. Regular observation catches wilting, broken branches, pests, and soil problems early. A well-matched tree can thrive for decades with less intervention.",
  },
  {
    title: "Care across a changing climate",
    text: "Tree stewardship is a long-term practice of observation, maintenance, and adaptation. Heat waves, drought, intense rain, invasive pests, and shifting seasons can all affect survival, yet risks vary by species and location. Water young trees during dry spells, preserve permeable soil, and inspect for hazards after severe weather. Pruning should support sound structure and remove unsafe or damaged branches; excessive cutting can weaken a tree and invite decay. Mature trees deserve assessment by qualified arborists when safety is uncertain. Communities can improve resilience by planting a diverse mix of locally appropriate species and protecting existing canopy, especially where shade is scarce. Measure survival as well as planting totals, share care responsibilities, and replace losses thoughtfully. Small, consistent actions help living infrastructure remain useful for future generations.",
  },
];

function wrapSvgText(value, maximum = 76) {
  const lines = [];
  let line = "";
  for (const word of value.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && next.length > maximum) { lines.push(line); line = word; }
    else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function treeArticleSvg({ title, text }, index) {
  const lines = wrapSvgText(text);
  const body = lines.map((line, lineIndex) => `<text x="54" y="${218 + lineIndex * 20}" font-size="11" fill="#26382f">${line}</text>`).join("");
  const pageNumber = String(index + 1).padStart(2, "0");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="612" height="792" viewBox="0 0 612 792">
    <rect width="612" height="792" fill="#f5f6f1"/><rect width="612" height="8" fill="#315d43"/>
    <text x="54" y="48" font-size="10" font-weight="bold" fill="#537861">TREE FIELD NOTES  /  ECOLOGY &amp; STEWARDSHIP</text>
    <circle cx="548" cy="76" r="25" fill="#dce8d9"/><path d="M548 59 L536 77 L543 77 L534 91 L562 91 L553 77 L560 77 Z" fill="#315d43"/><rect x="545" y="87" width="6" height="11" fill="#805f42"/>
    <text x="54" y="113" font-size="24" font-weight="bold" fill="#1e3828">${title}</text>
    <line x1="54" y1="139" x2="558" y2="139" stroke="#c7d4c7" stroke-width="1"/>
    <rect x="54" y="162" width="5" height="28" fill="#78a078"/><text x="70" y="181" font-size="11" font-weight="bold" fill="#537861">${["BIOLOGY", "FOREST ECOLOGY", "URBAN CANOPY", "PRACTICAL CARE", "RESILIENCE"][index]}</text>
    ${body}
    <rect x="54" y="631" width="504" height="62" fill="#e7eee4"/><text x="70" y="654" font-size="10" font-weight="bold" fill="#315d43">FIELD NOTE</text><text x="70" y="674" font-size="10" fill="#26382f">Notice the living conditions around a tree, not only its visible crown.</text>
    <line x1="54" y1="737" x2="558" y2="737" stroke="#c7d4c7" stroke-width="1"/><text x="54" y="761" font-size="9" fill="#537861">TREES  /  A FIVE-PAGE FIELD GUIDE</text><text x="558" y="761" font-size="10" text-anchor="end" fill="#537861">${pageNumber}</text>
  </svg>`;
}

test("a requested five-page tree article rejects a one-page mockup, retries, and attaches five substantive designed pages", async () => {
  const request = "Create a polished five-page PDF about trees with substantive written content on every page.";
  const pages = treeArticlePages.map(treeArticleSvg);
  const weakMockup = simpleSvg("Trees Good GUI");
  const result = await runToolCall("create_pdf_file", {}, {
    messages: [{ role: "user", content: request }],
    providerToolCalls: [
      { name: "create_pdf_file", args: { filename: "trees-good-gui", title: "Trees Good GUI", svg: weakMockup } },
      { name: "create_pdf_file", args: { filename: "trees-field-guide", title: "Trees: A Field Guide", pages } },
    ],
    finalAnswer: "The five-page tree guide is ready to download.",
  });

  assert.equal(result.providerCalls, 3, "the failed short draft is retried before final synthesis");
  assert.ok(result.providerRequests.every(item => item.tool_choice.type === "function" && item.tool_choice.function.name === "create_pdf_file" || item.tool_choice === "auto"));
  assert.deepEqual(result.providerRequests.slice(0, 2).map(item => item.tool_choice), [
    { type: "function", function: { name: "create_pdf_file" } },
    { type: "function", function: { name: "create_pdf_file" } },
  ]);
  assert.match(result.toolResults[0].error, /exactly 5 PDF pages.*design contains 1/i);
  assert.equal(result.toolResults[0].ok, false);
  assert.equal(result.toolResults[1].ok, true);
  assert.deepEqual(result.events.filter(event => event.type === "tool" && event.name === "create_pdf_file").map(event => event.state), ["running", "failed", "running", "complete"]);

  const artifact = result.events.find(event => event.type === "artifact" && event.artifact.mediaType === "application/pdf")?.artifact;
  assert.equal(artifact.filename, "trees-field-guide.pdf");
  assert.equal(artifact.previewSpec.pageCount, 5);
  assert.equal(artifact.previewSpec.pages.length, 5);
  const bytes = Buffer.from(artifact.content, "base64");
  const parsed = await PDFDocument.load(bytes);
  assert.equal(parsed.getPageCount(), 5, "the downloadable PDF itself contains exactly the five requested pages");
  const pdf = bytes.toString("ascii");
  assert.match(pdf, /\/Count 5\b/);
  assert.doesNotMatch(pdf, /\/Subtype \/Image\b/, "the designed page art remains vector content");
  const renderedText = [...pdf.matchAll(/<([0-9a-f]+)> Tj/g)].map(match => Buffer.from(match[1], "hex").toString("latin1")).join(" ");
  for (const phrase of [
    "A tree, from root to crown", "Forests are living networks", "Why trees matter in cities",
    "Planting for a place", "Care across a changing climate", "photosynthesis", "decomposers",
    "Urban trees", "root flare", "Tree stewardship",
  ]) assert.ok(renderedText.includes(phrase), `the PDF text layer contains ${phrase}`);
  assert.equal(result.events.filter(event => event.type === "artifact").length, 2, "the real PDF and its matching visual-preview sidecar are attached");
  assert.match(result.events.filter(event => event.type === "artifact").find(event => event.artifact.filename.endsWith(".design.json")).artifact.content, /"pageCount":5/);
  assert.ok(result.events.some(event => event.type === "content" && event.delta.includes("ready to download")));
});

test("a five-page tree PDF recovers from an SVG conversion diagnostic without dropping pages or content", async () => {
  const request = "Create a polished five-page PDF about trees with substantive writing on every page and a green editorial design.";
  const invalidPages = treeArticlePages.map(treeArticleSvg);
  invalidPages[2] = invalidPages[2].replace("</svg>", '<g filter="url(#unsupported-shadow)"><rect x="40" y="40" width="20" height="20"/></g></svg>');
  const correctedPages = treeArticlePages.map(treeArticleSvg);
  const result = await runToolCall("create_pdf_file", {}, {
    messages: [{ role: "user", content: request }],
    providerToolCalls: [
      { name: "create_pdf_file", args: { filename: "trees-first-try", title: "Trees: A Field Guide", pages: invalidPages } },
      { name: "create_pdf_file", args: { filename: "trees-field-guide", title: "Trees: A Field Guide", pages: correctedPages } },
    ],
    finalAnswer: "The corrected five-page tree guide is ready to download.",
  });

  assert.equal(result.providerCalls, 3);
  assert.deepEqual(result.providerRequests.slice(0, 2).map(request => request.tool_choice), [
    { type: "function", function: { name: "create_pdf_file" } },
    { type: "function", function: { name: "create_pdf_file" } },
  ]);
  assert.match(result.toolResults[0].error, /SVG page 3: SVG filters are not supported/);
  assert.equal(result.toolResults[0].maxAttempts, 3);
  assert.equal(result.toolResults[0].retryable, true);
  assert.match(result.toolResults[0].hint, /exact requested page count and order.*substantive writing.*visual design intent/i);
  assert.equal(result.toolResults[1].ok, true);
  const artifact = result.events.find(event => event.type === "artifact" && event.artifact.mediaType === "application/pdf")?.artifact;
  assert.ok(artifact);
  assert.equal(artifact.previewSpec.pageCount, 5);
  assert.equal(artifact.previewSpec.pages.length, 5);
  assert.equal((await PDFDocument.load(Buffer.from(artifact.content, "base64"))).getPageCount(), 5);
  assert.deepEqual(result.events.filter(event => event.type === "tool" && event.name === "create_pdf_file").map(event => event.state), ["running", "failed", "running", "complete"]);
});

test("PDF generation stops after three failed attempts and never reports an undelivered document as ready", async () => {
  const request = "Create a polished five-page PDF about trees with substantive writing on every page.";
  const attempts = [1, 2, 3].map(attempt => {
    const pages = treeArticlePages.map(treeArticleSvg);
    pages[attempt - 1] = pages[attempt - 1].replace("</svg>", `<g filter="url(#unsupported-shadow-${attempt})"><rect x="40" y="40" width="20" height="20"/></g></svg>`);
    return { name: "create_pdf_file", args: { filename: `trees-failed-${attempt}`, title: "Trees: A Field Guide", pages } };
  });
  const result = await runToolCall("create_pdf_file", {}, {
    messages: [{ role: "user", content: request }],
    providerToolCalls: attempts,
    finalAnswer: "The five-page tree guide is ready to download.",
  });

  assert.equal(result.providerCalls, 4, "three converter attempts are followed by text-only final synthesis");
  assert.deepEqual(result.providerRequests.slice(0, 3).map(request => request.tool_choice), Array(3).fill({ type: "function", function: { name: "create_pdf_file" } }));
  assert.equal(result.providerRequests[3].tools, undefined, "the exhausted PDF tool is removed from final synthesis");
  assert.equal(result.providerRequests[3].tool_choice, undefined, "final synthesis is sent without any tool choice after PDF recovery is exhausted");
  assert.deepEqual(result.toolResults.map(result => result.attempt), [1, 2, 3]);
  assert.ok(result.toolResults.every(result => result.maxAttempts === 3));
  assert.equal(result.toolResults[2].retryable, false);
  assert.match(result.toolResults[2].recovery, /reached the 3-attempt recovery limit/);
  assert.equal(result.events.filter(event => event.type === "artifact").length, 0);
  assert.equal(result.events.filter(event => event.type === "tool" && event.state === "failed").length, 3);
  const resetIndex = result.events.findLastIndex(event => event.type === "reset" && event.scope === "request");
  const visible = result.events.slice(resetIndex + 1).filter(event => event.type === "content").map(event => event.delta).join("");
  assert.match(visible, /I couldn't deliver the requested PDF\. No downloadable PDF artifact is available/i);
  assert.doesNotMatch(visible, /ready to download/i);
});

test("the three-message trees handoff preserves the original five-page brief and delivers one verified PDF", async () => {
  const messages = [
    { role: "user", content: "Can you create a PDF about trees, 5 pages?" },
    { role: "assistant", content: "I can cover tree biology, forest ecosystems, urban trees, planting, and long-term care. Would you like all of those topics?" },
    { role: "user", content: "Yes, all those topics. Give me a good-looking PDF." },
    { role: "assistant", content: "I have the content organized into those five topics and will prepare the document." },
    { role: "user", content: "Give me the PDF file, not just text." },
  ];
  const pages = treeArticlePages.map(treeArticleSvg);
  const result = await runToolCall("create_pdf_file", {}, {
    messages,
    providerToolCalls: [
      { name: "create_pdf_file", args: { filename: "trees-draft", title: "Trees", svg: simpleSvg("Trees") } },
      { name: "create_pdf_file", args: { filename: "trees-field-guide", title: "Trees: A Field Guide", pages } },
    ],
    finalAnswer: "The five-page tree guide is ready to download.",
  });
  assert.deepEqual(result.providerRequests.slice(0, 2).map(request => request.tool_choice), [
    { type: "function", function: { name: "create_pdf_file" } },
    { type: "function", function: { name: "create_pdf_file" } },
  ]);
  assert.match(result.toolResults[0].error, /exactly 5 PDF pages/);
  assert.equal(result.toolResults[1].ok, true);
  const artifact = result.events.find(event => event.type === "artifact" && event.artifact.mediaType === "application/pdf")?.artifact;
  assert.ok(artifact, "the successful tool result emits an actual PDF artifact event");
  assert.equal(artifact.filename, "trees-field-guide.pdf");
  assert.equal(artifact.mediaType, "application/pdf");
  const bytes = Buffer.from(artifact.content, "base64");
  assert.ok(bytes.byteLength > 0);
  const pdf = await PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(), 5);
  assert.equal(artifact.previewSpec.pageCount, pdf.getPageCount());
  assert.equal(result.events.at(-1).type, "done");
});

test("five-page PDF survives the site API, owner-scoped download, browser verification, and an idempotent retry", async () => {
  const owner = crypto.randomUUID();
  const requestKey = crypto.randomUUID();
  const origin = "https://nish.test";
  const requestText = "Create a polished five-page PDF about trees with substantive written content on every page.";
  const pdfArgs = {
    filename: "trees-field-guide",
    title: "Trees: A Field Guide",
    pages: treeArticlePages.map(treeArticleSvg),
  };
  const recordsByRequest = new Map();
  const recordsById = new Map();
  let insertCount = 0;
  let providerCallCount = 0;

  const registerPdfArtifactImpl = async (userId, key, input) => {
    assert.equal(userId, owner, "registration uses the authenticated account, not model-supplied data");
    const existing = recordsByRequest.get(`${userId}:${key}`);
    if (existing) return { ...existing, created: false };
    insertCount++;
    const record = {
      id: crypto.randomUUID(), filename: input.filename, mediaType: input.mediaType,
      size: input.bytes.byteLength, sha256: input.sha256, pageCount: input.pageCount,
      previewSpec: structuredClone(input.previewSpec),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      bytes: new Uint8Array(input.bytes),
    };
    recordsByRequest.set(`${userId}:${key}`, record);
    recordsById.set(record.id, { ...record, userId });
    return { ...record, created: true };
  };
  const deletePdfArtifactImpl = async (userId, id) => {
    const record = recordsById.get(id);
    if (record?.userId !== userId) return false;
    recordsById.delete(id);
    recordsByRequest.delete(`${userId}:${requestKey}`);
    return true;
  };
  const artifactHandlers = createAIChatArtifactHandlers({
    getUserImpl: async request => ({ id: request.headers.get("x-test-user") || "" }),
    ensureSchemaImpl: async () => {},
    repository: {
      async get(userId, id) {
        const record = recordsById.get(id);
        return record?.userId === userId ? { ...record, bytes: new Uint8Array(record.bytes) } : null;
      },
    },
  });

  async function submitRequest() {
    let providerCallsThisRequest = 0;
    const response = await onRequestPost({
      request: new Request(`${origin}/api/ai-chat`, {
        method: "POST",
        headers: { origin, "content-type": "application/json", "x-test-user": owner },
        body: JSON.stringify({ messages: [{ role: "user", content: requestText }], artifactRequestId: requestKey }),
      }),
      env: { BAZAARLINK_API_KEY: "pdf-e2e-test-key" },
      getUserImpl: async request => ({ id: request.headers.get("x-test-user") || "" }),
      ensureSchemaImpl: async () => {},
      listAIMemoryNotesImpl: async () => [],
      registerPdfArtifactImpl,
      deletePdfArtifactImpl,
      createAIStreamResponseImpl: options => createAIStreamResponse({
        ...options,
        fetchImpl: async () => {
          providerCallCount++;
          providerCallsThisRequest++;
          if (providerCallsThisRequest === 1) {
            return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
              role: "assistant",
              tool_calls: [{ id: `tree-pdf-${providerCallCount}`, type: "function", function: {
                name: "create_pdf_file", arguments: JSON.stringify(pdfArgs),
              } }],
            } }] }), { headers: { "content-type": "application/json" } });
          }
          return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: {
            role: "assistant", content: "The five-page tree guide is ready to download.",
          } }] }), { headers: { "content-type": "application/json" } });
        },
      }),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") || "", /text\/event-stream/i);
    const events = parseEvents(await response.text());
    assert.equal(providerCallsThisRequest, 2);
    return events;
  }

  const firstEvents = await submitRequest();
  const firstArtifact = firstEvents.find(event => event.type === "artifact" && event.artifact?.mediaType === "application/pdf")?.artifact;
  assert.ok(firstArtifact);
  assert.equal(firstArtifact.serverStored, true);
  assert.equal(firstArtifact.content, undefined, "the website SSE stream contains a protected reference, not base64 PDF bytes");
  assert.equal(firstArtifact.pageCount, 5);
  assert.equal(firstArtifact.previewSpec.pageCount, 5);
  assert.equal(firstArtifact.previewSpec.pages.length, 5);
  assert.equal(firstEvents.at(-1).type, "done");
  assert.equal(insertCount, 1);

  const savedRecord = recordsById.get(firstArtifact.id);
  const parsedPdf = await PDFDocument.load(savedRecord.bytes);
  assert.equal(parsedPdf.getPageCount(), 5);
  const browserBlob = await fetchVerifiedServerPdf(firstArtifact, {
    fetchImpl: async (url, options) => {
      const headers = new Headers(options.headers);
      headers.set("origin", origin);
      headers.set("x-test-user", owner);
      return artifactHandlers.download(new Request(new URL(url, origin), { method: options.method, headers }), {}, { id: firstArtifact.id });
    },
  });
  assert.equal(browserBlob.type, "application/pdf");
  const downloadedBytes = new Uint8Array(await browserBlob.arrayBuffer());
  assert.deepEqual(downloadedBytes, savedRecord.bytes);
  assert.equal((await PDFDocument.load(downloadedBytes)).getPageCount(), 5);

  const retryEvents = await submitRequest();
  const retryArtifact = retryEvents.find(event => event.type === "artifact" && event.artifact?.mediaType === "application/pdf")?.artifact;
  assert.equal(retryArtifact.id, firstArtifact.id, "a retried request returns the existing owner-scoped artifact");
  assert.equal(retryArtifact.sha256, firstArtifact.sha256);
  assert.equal(insertCount, 1, "idempotent retry does not write a duplicate PDF");
  assert.equal(recordsById.size, 1);
  assert.equal(retryEvents.at(-1).type, "done");
});

test("authenticated website PDF handoff stores verified bytes and reuses one owner-scoped artifact on retry", async () => {
  const owner = "pdf-svg-test";
  const requestKey = "7819cb66-a956-4f4c-8c04-cc8f8f3e87ea";
  const records = new Map();
  let insertCount = 0;
  const registerPdfArtifactImpl = async (userId, key, input) => {
    assert.equal(userId, owner, "the store receives only the authenticated server-side account identity");
    assert.equal(key, requestKey, "the idempotency key is supplied by the website request, not the model");
    const compound = `${userId}:${key}`;
    if (records.has(compound)) return { ...records.get(compound), created: false };
    insertCount++;
    const record = {
      id: crypto.randomUUID(), filename: input.filename, mediaType: input.mediaType,
      size: input.bytes.byteLength, sha256: input.sha256, pageCount: input.pageCount,
      previewSpec: input.previewSpec, expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      bytes: new Uint8Array(input.bytes), created: true,
    };
    records.set(compound, record);
    return { ...record };
  };
  const deletePdfArtifactImpl = async (userId, id) => {
    for (const [key, record] of records) if (key.startsWith(`${userId}:`) && record.id === id) records.delete(key);
    return true;
  };
  const options = {
    messages: [{ role: "user", content: "Create a five-page PDF about trees." }],
    providerToolCalls: [{ name: "create_pdf_file", args: {
      filename: "trees-field-guide", title: "Trees: A Field Guide", pages: treeArticlePages.map(treeArticleSvg),
    } }],
    finalAnswer: "The verified guide is ready to download.",
    registerPdfArtifactImpl,
    deletePdfArtifactImpl,
    artifactRequestKey: requestKey,
  };
  const first = await runToolCall("create_pdf_file", {}, options);
  const firstArtifact = first.events.find(event => event.type === "artifact" && event.artifact.mediaType === "application/pdf")?.artifact;
  assert.ok(firstArtifact);
  assert.equal(firstArtifact.serverStored, true);
  assert.equal(firstArtifact.content, undefined, "the website receives a protected file reference, not a second base64 copy of the PDF");
  assert.match(firstArtifact.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(firstArtifact.downloadUrl, `/api/ai-artifacts/${firstArtifact.id}`);
  assert.equal(firstArtifact.filename, "trees-field-guide.pdf");
  assert.equal(firstArtifact.mediaType, "application/pdf");
  assert.equal(firstArtifact.pageCount, 5);
  assert.equal(firstArtifact.previewSpec.pageCount, 5);
  const saved = records.get(`${owner}:${requestKey}`);
  assert.equal(saved.size, firstArtifact.size);
  assert.equal(saved.sha256, firstArtifact.sha256);
  assert.equal(await crypto.subtle.digest("SHA-256", saved.bytes).then(digest => [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("")), firstArtifact.sha256);
  assert.equal((await PDFDocument.load(saved.bytes)).getPageCount(), 5);
  assert.equal(first.toolResults[0].artifactId, firstArtifact.id);
  assert.equal(first.toolResults[0].downloadUrl, firstArtifact.downloadUrl);
  assert.match(first.toolResults[0].note, /signed-in account.*owner-scoped/i);

  const retry = await runToolCall("create_pdf_file", {}, options);
  const retryArtifact = retry.events.find(event => event.type === "artifact" && event.artifact.mediaType === "application/pdf")?.artifact;
  assert.equal(insertCount, 1, "an interrupted/retried turn does not create a duplicate persisted PDF");
  assert.equal(retryArtifact.id, firstArtifact.id);
  assert.equal(retryArtifact.sha256, firstArtifact.sha256);
  assert.equal(records.size, 1);
});

test("a cancelled website PDF registration is rolled back and never emits a download card", async () => {
  const requestController = new AbortController();
  const deleted = [];
  let registeredId = "";
  const result = await runToolCall("create_pdf_file", {}, {
    requestSignal: requestController.signal,
    messages: [{ role: "user", content: "Create a one-page PDF about trees." }],
    providerToolCalls: [{ name: "create_pdf_file", args: { filename: "tree-note", title: "Tree note", svg: simpleSvg("Tree note") } }],
    artifactRequestKey: "e9d710fb-e88b-47aa-aab1-e2e9b2ea99e8",
    registerPdfArtifactImpl: async (_owner, _key, input) => {
      registeredId = crypto.randomUUID();
      requestController.abort(new DOMException("Cancelled", "AbortError"));
      return {
        id: registeredId, filename: input.filename, mediaType: "application/pdf", size: input.bytes.byteLength,
        sha256: input.sha256, pageCount: input.pageCount, previewSpec: input.previewSpec,
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(), created: true,
      };
    },
    deletePdfArtifactImpl: async (_owner, id) => { deleted.push(id); return true; },
  });
  assert.deepEqual(deleted, [registeredId], "a new orphaned record is deleted when cancellation wins before SSE delivery");
  assert.equal(result.events.some(event => event.type === "artifact" && event.artifact.mediaType === "application/pdf"), false);
  assert.equal(result.events.some(event => event.type === "done"), false);
});

test("multi-page informational PDFs reject pages that contain only a title instead of written content", async () => {
  const sparsePages = treeArticlePages.map(treeArticleSvg);
  sparsePages[2] = simpleSvg("Trees Good GUI");
  const result = await runToolCall("create_pdf_file", {
    filename: "sparse-tree-report",
    title: "Tree report",
    pages: sparsePages,
  }, { messages: [{ role: "user", content: "Create a five-page PDF about trees with written content on every page." }] });
  assert.equal(result.artifact, undefined);
  assert.equal(result.events.some(event => event.type === "artifact"), false);
  assert.equal(result.toolResult.ok, false);
  assert.match(result.toolResult.error, /Page 3 needs substantive written content.*at least 80 words and 420 readable characters/i);
  assert.match(result.events.findLast(event => event.type === "content")?.delta || "", /No downloadable PDF artifact is available/);
});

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
  assert.match(visible, /No downloadable PDF artifact is available/);
  assert.doesNotMatch(visible, /PDF is ready/i);
});

test("failed required PDF generation rolls back false success claims and reports a safe delivery failure", async () => {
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
  assert.equal(providerCalls, 3, "a failed forced tool retry gets one bounded, text-only synthesis request");
  assert.equal(events.filter(event => event.type === "artifact").length, 0);
  assert.ok(events.some(event => event.type === "tool" && event.name === "svg_to_pdf" && event.state === "failed"));
  const resetIndex = events.findLastIndex(event => event.type === "reset" && event.scope === "request");
  const visible = events.slice(resetIndex + 1).filter(event => event.type === "content").map(event => event.delta).join("");
  assert.match(visible, /I couldn't deliver the requested PDF\. No downloadable PDF artifact is available/i);
  assert.doesNotMatch(visible, /no supported visible vector shapes or text/i, "tool diagnostics stay out of the final assistant response");
  assert.doesNotMatch(visible, /PDF is ready to download/i, "false success claims are cleared");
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

test("a colloquial request to give a PDF produces a real downloadable artifact", async () => {
  const result = await runToolCall("create_pdf_file", {
    filename: "requested-pdf",
    title: "Requested PDF",
    svg: simpleSvg("Requested PDF"),
  }, { messages: [{ role: "user", content: "Broo can u give pdf file" }] });

  assert.deepEqual(result.providerRequests[0].tool_choice, { type: "function", function: { name: "create_pdf_file" } });
  assert.equal(result.toolResult.ok, true);
  assert.equal(result.artifact.mediaType, "application/pdf");
  assert.equal(result.artifact.filename, "requested-pdf.pdf");
  const bytes = Buffer.from(result.artifact.content, "base64");
  assert.equal(bytes.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});

test("PDF tool selection distinguishes custom SVG page design from SVG-to-PDF conversion", async () => {
  const cases = [
    ["Create a bespoke PDF using custom SVG artwork of a tree.", "create_pdf_file"],
    ["Can you create a PDF about trees?", "create_pdf_file"],
    ["PDF please.", "create_pdf_file"],
    ["Can u give pdf file?", "create_pdf_file"],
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
