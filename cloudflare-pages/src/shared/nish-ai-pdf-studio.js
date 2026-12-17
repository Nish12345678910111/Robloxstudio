export const MAX_PDF_BYTES = 40 * 1024 * 1024;
export const MAX_PDF_PAGES = 250;
export const MAX_PAGE_TEXT_CHARS = 6_000;
export const MAX_STORED_TEXT_CHARS = 400_000;
export const MAX_AI_CONTEXT_CHARS = 24_000;
export const PDF_TEXT_PART_CHARS = 12_000;

export function safePdfFilename(value, fallback = "document.pdf") {
  const base = String(value || "").split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, "_").trim();
  const clean = base.replace(/[^\p{L}\p{N}_. ()-]/gu, "_").slice(0, 116);
  return /\.pdf$/i.test(clean) ? clean : `${clean || fallback.replace(/\.pdf$/i, "")}.pdf`;
}

export function parsePdfPageExpression(value, pageCount, { emptyMeansAll = true } = {}) {
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > MAX_PDF_PAGES) {
    throw new Error(`PDF Studio supports documents with 1–${MAX_PDF_PAGES} pages.`);
  }
  const raw = String(value || "").trim();
  if (!raw || raw.toLowerCase() === "all") return emptyMeansAll ? Array.from({ length: pageCount }, (_, index) => index + 1) : [];
  if (raw.length > 1_000) throw new Error("Page selections are limited to 1,000 characters.");
  const pages = [];
  const seen = new Set();
  for (const part of raw.split(/[;,]/).map(item => item.trim()).filter(Boolean)) {
    const match = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw new Error(`Invalid page selection “${part.slice(0, 40)}”. Use values such as 1, 3-5, or all.`);
    const start = Number(match[1]);
    const end = Number(match[2] || match[1]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > pageCount) {
      throw new Error(`Page selection “${part}” is outside the valid range 1–${pageCount}.`);
    }
    for (let page = start; page <= end; page++) {
      if (seen.has(page)) continue;
      if (pages.length >= pageCount) throw new Error(`Page selections cannot exceed the ${pageCount}-page document.`);
      seen.add(page);
      pages.push(page);
    }
  }
  if (!pages.length) throw new Error("Choose at least one valid PDF page.");
  return pages;
}

export function cleanPdfText(value) {
  return String(value || "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractPdfPages(pdfDocument, onProgress) {
  const totalPages = Number(pdfDocument?.numPages);
  if (!Number.isInteger(totalPages) || totalPages < 1 || totalPages > MAX_PDF_PAGES) {
    throw new Error(`PDF Studio supports documents with 1–${MAX_PDF_PAGES} pages.`);
  }
  const pages = [];
  let totalChars = 0;
  let clipped = false;
  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
    if (totalChars >= MAX_STORED_TEXT_CHARS) {
      clipped = true;
      break;
    }
    const page = await pdfDocument.getPage(pageNumber);
    const textContent = await page.getTextContent({ includeMarkedContent: false });
    const rawText = (Array.isArray(textContent.items) ? textContent.items : [])
      .map(item => `${typeof item?.str === "string" ? item.str : ""}${item?.hasEOL ? "\n" : " "}`)
      .join("");
    const cleanedText = cleanPdfText(rawText);
    const remaining = MAX_STORED_TEXT_CHARS - totalChars;
    const pageText = cleanedText.slice(0, Math.min(MAX_PAGE_TEXT_CHARS, remaining));
    if (pageText.length < cleanedText.length) clipped = true;
    pages.push(pageText);
    totalChars += pageText.length;
    page.cleanup?.();
    if (pageNumber === 1 || pageNumber % 5 === 0 || pageNumber === totalPages) onProgress?.(pageNumber, totalPages);
    if (pageNumber % 5 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (pages.length < totalPages) clipped = true;
  return { pages, totalChars, clipped };
}

export function buildPdfTextAttachments(filename, pageTexts, selectedPages, isClipped = false) {
  const sections = [];
  for (const pageNumber of Array.isArray(selectedPages) ? selectedPages : []) {
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) continue;
    const text = Array.isArray(pageTexts) ? pageTexts[pageNumber - 1] || "" : "";
    if (typeof text === "string" && text.trim()) sections.push(`[Page ${pageNumber}]\n${text}`);
  }
  let extracted = sections.join("\n\n");
  const clippedForRequest = extracted.length > MAX_AI_CONTEXT_CHARS;
  if (clippedForRequest) {
    const clippingNote = "\n[Text clipped at the 24,000-character AI context limit.]";
    extracted = `${extracted.slice(0, MAX_AI_CONTEXT_CHARS - clippingNote.length)}${clippingNote}`;
  }
  if (!extracted.trim()) return { attachments: [], clipped: clippedForRequest || isClipped, selectedCount: Array.isArray(selectedPages) ? selectedPages.length : 0 };

  const base = safePdfFilename(filename || "document.pdf").replace(/\.pdf$/i, "").replace(/[^\p{L}\p{N}_.()-]/gu, "_").slice(0, 72) || "document";
  const count = Math.ceil(extracted.length / PDF_TEXT_PART_CHARS);
  const attachments = Array.from({ length: count }, (_, index) => ({
    filename: `${base}-pdf-text-part-${index + 1}.txt`,
    mediaType: "text/plain",
    content: extracted.slice(index * PDF_TEXT_PART_CHARS, (index + 1) * PDF_TEXT_PART_CHARS),
    truncated: clippedForRequest || isClipped,
  }));
  return { attachments, clipped: clippedForRequest || isClipped, selectedCount: Array.isArray(selectedPages) ? selectedPages.length : 0 };
}
