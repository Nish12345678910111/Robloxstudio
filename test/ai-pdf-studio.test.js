import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MAX_AI_CONTEXT_CHARS,
  MAX_PAGE_TEXT_CHARS,
  MAX_PDF_BYTES,
  MAX_PDF_PAGES,
  MAX_STORED_TEXT_CHARS,
  PDF_TEXT_PART_CHARS,
  buildPdfTextAttachments,
  cleanPdfText,
  extractPdfPages,
  parsePdfPageExpression,
  safePdfFilename,
} from "../cloudflare-pages/src/shared/nish-ai-pdf-studio.js";

const readShared = path => readFileSync(new URL(`../cloudflare-pages/src/shared/${path}`, import.meta.url), "utf8");

test("PDF Studio page selection preserves order, expands ranges, de-duplicates, and validates bounds", () => {
  assert.deepEqual(parsePdfPageExpression("", 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(parsePdfPageExpression("all", 3), [1, 2, 3]);
  assert.deepEqual(parsePdfPageExpression("4, 1-3, 2; 5", 5), [4, 1, 2, 3, 5]);
  assert.deepEqual(parsePdfPageExpression("", 5, { emptyMeansAll: false }), []);
  assert.throws(() => parsePdfPageExpression("0", 5), /outside the valid range/);
  assert.throws(() => parsePdfPageExpression("4-2", 5), /outside the valid range/);
  assert.throws(() => parsePdfPageExpression("1, nope", 5), /Invalid page selection/);
  assert.throws(() => parsePdfPageExpression("1-6", 5), /outside the valid range/);
  assert.throws(() => parsePdfPageExpression("1", MAX_PDF_PAGES + 1), /supports documents/);
  assert.throws(() => parsePdfPageExpression("1".repeat(1_001), 5), /1,000 characters/);
});

test("PDF Studio filename and extracted-text normalization are safe and deterministic", () => {
  assert.equal(safePdfFilename("/private/Research <Notes>.PDF"), "Research _Notes_.PDF");
  assert.equal(safePdfFilename("../draft", "fallback.pdf"), "draft.pdf");
  assert.equal(cleanPdfText("  A\u0000  useful\tline\n\n\nnext  "), "A useful line\n\nnext");
  assert.equal(MAX_PDF_BYTES, 40 * 1024 * 1024);
  assert.equal(MAX_PDF_PAGES, 250);
  assert.equal(MAX_PAGE_TEXT_CHARS, 6_000);
  assert.equal(MAX_STORED_TEXT_CHARS, 400_000);
});

test("PDF Studio extracts bounded page text locally and reports extraction progress", async () => {
  const progress = [];
  const cleanedPages = [];
  const pdfDocument = {
    numPages: 3,
    async getPage(pageNumber) {
      return {
        async getTextContent(options) {
          assert.deepEqual(options, { includeMarkedContent: false });
          return { items: [{ str: `Page ${pageNumber} ` }, { str: "content", hasEOL: true }] };
        },
        cleanup() { cleanedPages.push(pageNumber); },
      };
    },
  };
  const result = await extractPdfPages(pdfDocument, (current, total) => progress.push([current, total]));
  assert.deepEqual(result, { pages: ["Page 1 content", "Page 2 content", "Page 3 content"], totalChars: 42, clipped: false });
  assert.deepEqual(cleanedPages, [1, 2, 3]);
  assert.deepEqual(progress, [[1, 3], [3, 3]]);

  const largeDocument = {
    numPages: 250,
    async getPage() { return { async getTextContent() { return { items: [{ str: "x".repeat(2_000) }] }; } }; },
  };
  const bounded = await extractPdfPages(largeDocument);
  assert.equal(bounded.totalChars, MAX_STORED_TEXT_CHARS);
  assert.equal(bounded.pages.length, MAX_STORED_TEXT_CHARS / 2_000);
  assert.equal(bounded.clipped, true);
});

test("PDF Studio sends only selected extracted text and enforces the 24,000-character AI context", () => {
  const selected = buildPdfTextAttachments("/private/Research Notes.pdf", ["First page", "Second page", "Third page"], [3, 1]);
  assert.equal(selected.clipped, false);
  assert.equal(selected.selectedCount, 2);
  assert.equal(selected.attachments.length, 1);
  assert.equal(selected.attachments[0].filename, "Research_Notes-pdf-text-part-1.txt");
  assert.match(selected.attachments[0].content, /^\[Page 3\]\nThird page\n\n\[Page 1\]\nFirst page$/);
  assert.equal(selected.attachments[0].mediaType, "text/plain");
  assert.equal(selected.attachments[0].truncated, false);

  const clipped = buildPdfTextAttachments("large.pdf", ["x".repeat(MAX_AI_CONTEXT_CHARS + 500)], [1], true);
  const combined = clipped.attachments.map(file => file.content).join("");
  assert.equal(clipped.clipped, true);
  assert.equal(clipped.attachments.length, Math.ceil(MAX_AI_CONTEXT_CHARS / PDF_TEXT_PART_CHARS));
  assert.equal(combined.length, MAX_AI_CONTEXT_CHARS);
  assert.match(combined, /Text clipped at the 24,000-character AI context limit/);
  assert.ok(clipped.attachments.every(file => file.content.length <= PDF_TEXT_PART_CHARS && file.truncated));

  const empty = buildPdfTextAttachments("scan.pdf", ["  ", ""], [1, 2], true);
  assert.deepEqual(empty, { attachments: [], clipped: true, selectedCount: 2 });
});

test("PDF Studio remains routed and the database-manager browser route is restored", () => {
  const page = readShared("AIPDFStudioPage.jsx");
  const routes = readFileSync(new URL("../cloudflare-pages/src/main.jsx", import.meta.url), "utf8");
  assert.match(routes, /path === "\/nishaichat\/pdf-studio"\) return <AIPDFStudioPage \/>/);
  assert.match(routes, /path === "\/nishaichat\/api\/web"\) return <AIDatabaseManagerPage \/>/);
  assert.match(page, /original bytes are never uploaded by PDF Studio/);
  assert.match(page, /Open, preview, reorder, remove, and export PDF pages locally without an account/);
  assert.doesNotMatch(page, /note="AI requests are paused while service access is unavailable/);
  assert.match(page, /disabled=\{exportBusy \|\| loadBusy\}/, "local export remains separate from AI availability");
  assert.match(page, /disabled=\{aiBusy \|\| !aiRequestAvailable\}/, "only AI submission requires the verified account and available AI service");
  assert.match(page, /disabled=\{isServerStoredPdfArtifact\(artifact\) && !privateArtifactDownloadsAvailable\}/, "server-stored downloads require the account and artifact service, not AI availability");
  assert.match(page, /href: FREE_AI_PAGE_PATH, label: "Open public Free AI"/);
  assert.match(page, /if \(responseStatus === 401 \|\| responseStatus === 403\)/);
  assert.match(page, /if \(!response\.ok\) throw new Error\("Account verification is unavailable\."\);/);
  assert.ok(page.indexOf("if (!response.ok) throw new Error(\"Account verification is unavailable.\")") < page.indexOf("if (!payload?.user)"), "server failures must render offline rather than as an anonymous account");
  const askStart = page.indexOf("async function askAi(");
  const requestStart = page.indexOf("body: JSON.stringify({", askStart);
  const requestEnd = page.indexOf("\n        }),", requestStart);
  assert.ok(askStart >= 0 && requestStart > askStart && requestEnd > requestStart);
  const requestBody = page.slice(requestStart, requestEnd);
  assert.match(requestBody, /attachments/);
  assert.doesNotMatch(requestBody, /file\.arrayBuffer|imageBase64|dataUrl/);
  assert.doesNotMatch(page, /AIDatabaseManagerPage/);
});
