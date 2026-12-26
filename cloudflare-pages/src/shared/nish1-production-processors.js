import { reportClientIssue, resolveClientIssue } from "./client-issue-feed.js";

const MAX_LOCAL_FILE_BYTES = 40 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 32_000_000;
const MAX_TOTAL_IMAGE_PIXELS = 48_000_000;
const MAX_GIF_PIXELS = 1_000_000;
const MAX_WAV_EXPORT_BYTES = 128 * 1024 * 1024;
const MAX_API_RESPONSE_BYTES = 1_000_000;
const textEncoder = new TextEncoder();
const EXPECTED_NISH1_INPUT_ERROR_RE = /^(?:Enter\b|Choose\b|Use\b|Select\b|Add\b|Start with\b|No .+\b(?:found|provided|entered|available)\b|The (?:CSV|end time|WAV export|output image|PDF export|PDF would|roll length|combined item volume|door\/window area|clearance|opening widths)\b|A PDF page\b|That spacing\b|Supply voltage\b|Every .+\b(?:must|needs)\b)|\b(?:must be between|must be (?:a|an|one of)|must contain|must not be|cannot exceed|can't exceed|would exceed|does not fit|cannot be greater|cannot be less)\b/i;

export function isExpectedNish1InputError(error) {
  const message = typeof error?.message === "string" ? error.message.trim() : "";
  return Boolean(message && EXPECTED_NISH1_INPUT_ERROR_RE.test(message));
}

function textResult(text, filename = "result.txt", mimeType = "text/plain;charset=utf-8", extra = {}) {
  return { text: String(text ?? ""), filename, mimeType, ...extra };
}
function cleanFileStem(name, fallback = "nish-result") {
  return String(name || fallback).replace(/\.[^.]*$/, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || fallback;
}
function requireText(value, label = "Text") {
  const text = String(value ?? "");
  if (!text.trim()) throw new Error(`Enter ${label.toLowerCase()} first.`);
  return text;
}
function requireLocalFile(file, label = "file") {
  if (!file) throw new Error(`Choose a local ${label} first.`);
  if (file.size > MAX_LOCAL_FILE_BYTES) throw new Error(`Choose a ${label} smaller than 40 MB.`);
  return file;
}
function numberIn(value, label, min, max, fallback) {
  const number = Number(value === "" || value == null ? fallback : value);
  if (!Number.isFinite(number) || number < min || number > max) throw new Error(`${label} must be between ${min} and ${max}.`);
  return number;
}
function normalizeHex(value, label = "Color") {
  const raw = String(value || "").trim().replace(/^#/, "");
  if (!/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(raw)) throw new Error(`${label} must be a 3- or 6-digit HEX color.`);
  const full = raw.length === 3 ? [...raw].map(char => char + char).join("") : raw;
  return `#${full.toUpperCase()}`;
}
function hexChannels(value) {
  const hex = normalizeHex(value);
  return [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16));
}
function lines(value) { return String(value ?? "").replace(/\r/g, "").split("\n"); }
function escapeHtml(text) {
  return String(text ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function isPrivateIPv4(hostname) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false;
  const parts = hostname.split(".").map(Number);
  if (parts.some(part => part > 255)) return false;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 0 || b === 168))
    || (a === 198 && (b === 18 || b === 19))
    || (a === 203 && b === 0 && parts[2] === 113);
}
function isPrivateIPv6(hostname) {
  const value = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!value.includes(":")) return false;
  if (value === "::" || value === "::1" || value.startsWith("fc") || value.startsWith("fd") || /^fe[89ab]/.test(value) || value.startsWith("ff")) return true;
  const mapped = value.match(/::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  return Boolean(mapped && isPrivateIPv4(mapped[1]));
}
function safeDirectApiUrl(value) {
  let url;
  try { url = new URL(String(value || "").trim()); } catch { throw new Error("Enter a complete HTTPS API URL."); }
  if (url.protocol !== "https:") throw new Error("For safety, this tester sends requests only to HTTPS URLs.");
  if (url.username || url.password) throw new Error("Do not put credentials in the URL. Use an explicit header only when you trust the endpoint.");
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal") || isPrivateIPv4(hostname) || isPrivateIPv6(url.hostname)) throw new Error("Local and private-network targets are not allowed.");
  return url;
}
function secureRandomInt(maximum) {
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure browser randomness is not available in this context.");
  const sample = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / maximum) * maximum;
  do { globalThis.crypto.getRandomValues(sample); } while (sample[0] >= limit);
  return sample[0] % maximum;
}
function parseSafeColor(value) {
  const hex = normalizeHex(value);
  const rgb = hexChannels(hex);
  const linear = channel => { const value = channel / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; };
  return { hex, rgb, luminance: 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]) };
}
function contrastRatio(foreground, background) {
  const first = parseSafeColor(foreground).luminance;
  const second = parseSafeColor(background).luminance;
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
function parseCsv(source, { maxRows = 20_000, maxColumns = 250 } = {}) {
  const input = String(source ?? "").replace(/^\uFEFF/, "");
  if (!input.trim()) throw new Error("Paste CSV data first.");
  const rows = [];
  let row = []; let cell = ""; let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
      continue;
    }
    if (char === '"' && cell === "") quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      row.push(cell); cell = "";
      if (row.some(value => value !== "")) rows.push(row);
      row = [];
      if (rows.length > maxRows) throw new Error(`Use no more than ${maxRows.toLocaleString()} CSV rows.`);
    } else cell += char;
    if (row.length > maxColumns) throw new Error(`Use no more than ${maxColumns} columns.`);
  }
  if (quoted) throw new Error("The CSV ends inside a quoted field. Close the quote and try again.");
  row.push(cell);
  if (row.some(value => value !== "")) rows.push(row);
  if (!rows.length) throw new Error("No CSV rows were found.");
  return rows;
}
function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
function rowsToCsv(rows) { return rows.map(row => row.map(csvCell).join(",")).join("\r\n"); }
function recordsFromCsv(source) {
  const [headers, ...rows] = parseCsv(source);
  const names = headers.map((header, index) => String(header || `column_${index + 1}`).trim() || `column_${index + 1}`);
  return rows.map(values => Object.fromEntries(names.map((header, index) => [header, values[index] ?? ""])));
}
function toBlobFromDataUrl(dataUrl) {
  const [header, data] = String(dataUrl).split(",", 2);
  const mime = header.match(/^data:([^;]+)/)?.[1] || "application/octet-stream";
  const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
  return new Blob([bytes], { type: mime });
}
function canvasToBlob(canvas, type = "image/png", quality = 0.92) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("The browser could not export this canvas.")), type, quality));
}
async function imageToCanvas(file, maxDimension = 4096) {
  requireLocalFile(file, "image");
  if (file.type === "image/svg+xml" || String(file.name || "").toLowerCase().endsWith(".svg")) throw new Error("Choose a raster image such as PNG, JPEG, or WebP. SVG files are not decoded here.");
  if (typeof createImageBitmap !== "function") throw new Error("This browser cannot decode local images for canvas processing.");
  const bitmap = await createImageBitmap(file);
  if (bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) { bitmap.close(); throw new Error("Choose an image under 32 megapixels."); }
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) { bitmap.close(); throw new Error("Canvas is not available in this browser."); }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}
function validIsoDate(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function requiredNumber(value, label, min = 0, max = 1_000_000_000, integer = false) {
  const number = numberIn(value, label, min, max, Number.NaN);
  if (integer && !Number.isInteger(number)) throw new Error(`${label} must be a whole number.`);
  return number;
}
function optionalNumber(value, label, min = 0, max = 1_000_000_000) {
  if (value === "" || value == null) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new Error(`${label} must be between ${min} and ${max}.`);
  return number;
}
function delimitedRows(value, label, { maxRows = 300, minColumns = 2 } = {}) {
  const source = requireText(value, label);
  if (source.length > 50_000) throw new Error(`${label} must be shorter than 50,000 characters.`);
  const rows = lines(source).map(row => row.trim()).filter(Boolean).map(row => row.split("|").map(cell => cell.trim()));
  if (rows.length > maxRows) throw new Error(`Use no more than ${maxRows} ${label.toLowerCase()} rows.`);
  if (rows.some(row => row.length < minColumns || row.some(cell => cell.length > 500))) throw new Error(`Each ${label.toLowerCase()} row needs at least ${minColumns} pipe-separated fields, with no field over 500 characters.`);
  return rows;
}
function roundTo(value, places = 2) {
  return Number(Number(value).toFixed(places));
}
function nextE12Resistance(value) {
  const normalized = Math.max(0.01, Number(value));
  const decade = 10 ** Math.floor(Math.log10(normalized));
  const series = [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
  return series.map(item => item * decade).find(item => item >= normalized) || decade * 10;
}
function addDaysToIsoDate(value, days) {
  const date = new Date(`${value}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function wavBlobFromBuffer(buffer, startSeconds = 0, endSeconds = buffer.duration) {
  const start = Math.max(0, Math.floor(startSeconds * buffer.sampleRate));
  const end = Math.min(buffer.length, Math.floor(endSeconds * buffer.sampleRate));
  if (end <= start) throw new Error("The end time must be after the start time and inside the audio clip.");
  const channelCount = Math.min(2, buffer.numberOfChannels);
  const frameCount = end - start; const bytesPerSample = 2;
  const dataBytes = frameCount * channelCount * bytesPerSample;
  if (44 + dataBytes > MAX_WAV_EXPORT_BYTES) throw new Error("The WAV export would exceed 128 MB. Trim a shorter audio range.");
  const output = new ArrayBuffer(44 + dataBytes); const view = new DataView(output);
  const writeText = (offset, value) => { for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index)); };
  writeText(0, "RIFF"); view.setUint32(4, 36 + dataBytes, true); writeText(8, "WAVE"); writeText(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channelCount, true); view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channelCount * bytesPerSample, true); view.setUint16(32, channelCount * bytesPerSample, true); view.setUint16(34, 16, true); writeText(36, "data"); view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let frame = start; frame < end; frame += 1) for (let channel = 0; channel < channelCount; channel += 1) {
    const sample = Math.max(-1, Math.min(1, buffer.getChannelData(channel)[frame]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true); offset += 2;
  }
  return new Blob([output], { type: "audio/wav" });
}
async function runAudio(file, values, trim) {
  requireLocalFile(file, "audio file");
  if (file.size > 24 * 1024 * 1024) throw new Error("Choose an audio file under 24 MB for browser decoding.");
  const AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioContextCtor) throw new Error("Web Audio decoding is not available in this browser.");
  const context = new AudioContextCtor();
  try {
    const source = await context.decodeAudioData(await file.arrayBuffer());
    if (source.duration > 600) throw new Error("Choose an audio clip shorter than 10 minutes.");
    const start = trim ? numberIn(values.start, "Start time", 0, source.duration, 0) : 0;
    const end = trim ? numberIn(values.end, "End time", 0.01, source.duration, source.duration) : source.duration;
    const blob = await wavBlobFromBuffer(source, start, end);
    return textResult(`Exported ${Math.max(0, end - start).toFixed(2)} seconds as 16-bit PCM WAV. Source: ${file.name}.`, `${cleanFileStem(file.name)}${trim ? "-trimmed" : ""}.wav`, "audio/wav", { blob, note: "Audio decoding and WAV export run in this browser. The source file is not uploaded." });
  } finally { await context.close().catch(() => {}); }
}
async function loadPdfJs() {
  const pdfjs = await import("./vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  return pdfjs;
}
async function renderPdfPages(file, scale = 1) {
  requireLocalFile(file, "PDF");
  const pdfjs = await loadPdfJs();
  const pdfDocument = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useWorkerFetch: false, isEvalSupported: false }).promise;
  if (pdfDocument.numPages > 40) { await pdfDocument.destroy(); throw new Error("For this browser operation, choose a PDF with no more than 40 pages."); }
  return { pdfjs, document: pdfDocument, scale };
}
async function pdfToImages(file, scale) {
  const { document: pdfDocument, scale: outputScale } = await renderPdfPages(file, scale);
  const { zipSync, strToU8 } = await import("fflate");
  const entries = {}; let totalPixels = 0;
  try {
    for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
      const page = await pdfDocument.getPage(pageNumber);
      try {
        const viewport = page.getViewport({ scale: outputScale });
        const pixels = Math.ceil(viewport.width) * Math.ceil(viewport.height);
        if (pixels > MAX_IMAGE_PIXELS) throw new Error("A PDF page is too large to render at this scale. Choose a smaller scale.");
        totalPixels += pixels;
        if (totalPixels > MAX_TOTAL_IMAGE_PIXELS) throw new Error("The PDF export exceeds the 48-megapixel rendering limit. Choose a smaller scale or fewer pages.");
        const canvas = globalThis.document.createElement("canvas"); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Canvas is not available in this browser.");
        await page.render({ canvasContext: context, viewport }).promise;
        const blob = await canvasToBlob(canvas, "image/png");
        entries[`page-${String(pageNumber).padStart(3, "0")}.png`] = new Uint8Array(await blob.arrayBuffer());
      } finally { page.cleanup(); }
    }
    const pageCount = pdfDocument.numPages;
    entries["README.txt"] = strToU8(`Rendered ${pageCount} pages from ${file.name} locally.`);
    const blob = new Blob([zipSync(entries)], { type: "application/zip" });
    return textResult(`Rendered ${pageCount} PDF page${pageCount === 1 ? "" : "s"} to PNG files in a ZIP.`, `${cleanFileStem(file.name)}-pages.zip`, "application/zip", { blob });
  } finally { await pdfDocument.destroy(); }
}
async function pdfToText(file, preferOcr = false) {
  const { document: pdfDocument } = await renderPdfPages(file, 1.25);
  const pageCount = Math.min(pdfDocument.numPages, 8); const output = [];
  try {
    const detector = preferOcr && typeof globalThis.TextDetector === "function" ? new globalThis.TextDetector() : null;
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdfDocument.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const selectable = content.items.map(item => typeof item.str === "string" ? item.str : "").filter(Boolean).join(" ").trim();
        if (selectable) output.push(`Page ${pageNumber}\n${selectable}`);
        else if (detector) {
          const viewport = page.getViewport({ scale: 1.25 });
          const canvas = globalThis.document.createElement("canvas"); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Canvas is not available in this browser.");
          await page.render({ canvasContext: context, viewport }).promise;
          const detected = await detector.detect(canvas);
          output.push(`Page ${pageNumber}\n${detected.map(item => item.rawValue || "").filter(Boolean).join(" ") || "No text detected."}`);
        } else output.push(`Page ${pageNumber}\nNo selectable text found. This browser does not expose built-in on-device OCR.`);
      } finally { page.cleanup(); }
    }
    const more = pdfDocument.numPages > pageCount ? `\nOnly the first ${pageCount} pages were processed.` : "";
    return textResult(`${output.join("\n\n")}${more}`, `${cleanFileStem(file.name)}-text.txt`);
  } finally { await pdfDocument.destroy(); }
}
async function pdfCompress(file) {
  requireLocalFile(file, "PDF");
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  if (pdf.getPageCount() > 5000) throw new Error("This PDF has more than the 5,000-page browser processing limit.");
  const bytes = await pdf.save({ useObjectStreams: true, addDefaultPage: false });
  const blob = new Blob([bytes], { type: "application/pdf" });
  const delta = file.size ? ((1 - blob.size / file.size) * 100).toFixed(1) : "0.0";
  const note = blob.size <= file.size ? `Lossless re-save reduced the file by ${delta}%.` : "This lossless re-save made the file larger; it does not rasterize or discard document content.";
  return textResult(`${file.name}\nBefore: ${file.size.toLocaleString()} bytes\nAfter: ${blob.size.toLocaleString()} bytes\n${note}`, `${cleanFileStem(file.name)}-optimized.pdf`, "application/pdf", { blob, note });
}
async function pdfConvert(file, files, values) {
  const direction = String(values.direction || "pdf-to-images");
  if (direction === "pdf-to-images") return pdfToImages(requireLocalFile(file, "PDF"), numberIn(values.scale, "Render scale", 0.5, 2.5, 1.2));
  const selected = files.length ? files : file ? [file] : [];
  if (!selected.length || selected.length > 30) throw new Error("Choose between 1 and 30 PNG, JPEG, or WebP images.");
  if (selected.reduce((total, item) => total + item.size, 0) > 80 * 1024 * 1024) throw new Error("Choose image files totaling no more than 80 MB.");
  const { PDFDocument } = await import("pdf-lib"); const pdf = await PDFDocument.create(); let totalPixels = 0;
  for (const imageFile of selected) {
    requireLocalFile(imageFile, "image");
    if (!String(imageFile.type || "").startsWith("image/") && !/\.(?:png|jpe?g|webp)$/i.test(imageFile.name || "")) throw new Error("Choose PNG, JPEG, or WebP image files only.");
    const canvas = await imageToCanvas(imageFile, 5000); totalPixels += canvas.width * canvas.height;
    if (totalPixels > MAX_TOTAL_IMAGE_PIXELS) throw new Error("The PDF would exceed the 48-megapixel image limit. Choose smaller images or fewer files.");
    const png = await canvasToBlob(canvas, "image/png"); const embedded = await pdf.embedPng(await png.arrayBuffer());
    const page = pdf.addPage([embedded.width, embedded.height]); page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height });
  }
  const blob = new Blob([await pdf.save({ useObjectStreams: true })], { type: "application/pdf" });
  return textResult(`Converted ${selected.length} local image${selected.length === 1 ? "" : "s"} into a PDF.`, "images-converted.pdf", "application/pdf", { blob });
}
async function pdfSign(file, values) {
  requireLocalFile(file, "PDF");
  const signature = requireText(values.signature, "signature text").slice(0, 120);
  const pageNumber = Math.floor(numberIn(values.page, "Page number", 1, 5000, 1));
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  if (pdf.getPageCount() > 5000) throw new Error("This PDF has more than the 5,000-page browser processing limit.");
  if (pageNumber > pdf.getPageCount()) throw new Error(`This PDF has ${pdf.getPageCount()} pages. Choose a page within that range.`);
  const page = pdf.getPage(pageNumber - 1); const font = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const size = Math.min(28, Math.max(16, page.getWidth() / 28));
  page.drawText(signature, { x: Math.max(28, page.getWidth() * 0.58), y: 62, size, font, color: rgb(0.12, 0.2, 0.46), maxWidth: page.getWidth() * 0.36 });
  page.drawText(`Visible signature mark · ${new Date().toISOString().slice(0, 10)}`, { x: Math.max(28, page.getWidth() * 0.58), y: 42, size: 8, color: rgb(0.3, 0.33, 0.4), maxWidth: page.getWidth() * 0.36 });
  const blob = new Blob([await pdf.save({ useObjectStreams: true })], { type: "application/pdf" });
  return textResult(`Added a visible typed signature mark to page ${pageNumber}. This is not a certificate-backed digital signature.`, `${cleanFileStem(file.name)}-signed-mark.pdf`, "application/pdf", { blob });
}
async function pdfOcr(file) {
  requireLocalFile(file, "PDF or image");
  const imageType = String(file.type || "").startsWith("image/") || /\.(?:png|jpe?g|webp)$/i.test(file.name || "");
  if (imageType) {
    if (typeof globalThis.TextDetector !== "function") throw new Error("On-device image OCR is not exposed by this browser. Try a Chromium browser that supports the experimental TextDetector API.");
    const bitmap = await createImageBitmap(file);
    try {
      const detected = await new globalThis.TextDetector().detect(bitmap);
      return textResult(detected.map(item => item.rawValue || "").filter(Boolean).join("\n") || "No text detected.", `${cleanFileStem(file.name)}-ocr.txt`);
    } finally { bitmap.close(); }
  }
  if (file.type !== "application/pdf" && !String(file.name || "").toLowerCase().endsWith(".pdf")) throw new Error("Choose a PDF or raster image.");
  return pdfToText(file, true);
}
async function imageOperation(experience, file, values) {
  requireLocalFile(file, "image");
  const canvas = await imageToCanvas(file, 5000); const sourceWidth = canvas.width; const sourceHeight = canvas.height;
  if (experience === "image-resize") {
    const width = Math.floor(numberIn(values.width, "Width", 1, 5000, sourceWidth));
    const height = Math.floor(numberIn(values.height, "Height", 1, 5000, sourceHeight));
    if (width * height > MAX_IMAGE_PIXELS) throw new Error("The output image would exceed 32 megapixels.");
    const output = document.createElement("canvas"); output.width = width; output.height = height;
    const context = output.getContext("2d"); if (!context) throw new Error("Canvas is not available in this browser.");
    if ((values.mode || "stretch") === "center-crop") {
      const ratio = Math.max(width / sourceWidth, height / sourceHeight); const cropWidth = width / ratio; const cropHeight = height / ratio;
      context.drawImage(canvas, (sourceWidth - cropWidth) / 2, (sourceHeight - cropHeight) / 2, cropWidth, cropHeight, 0, 0, width, height);
    } else context.drawImage(canvas, 0, 0, width, height);
    const type = ["image/png", "image/jpeg", "image/webp"].includes(values.format) ? values.format : "image/png";
    const quality = numberIn(values.quality, "Image quality", 0.1, 1, 0.9); const blob = await canvasToBlob(output, type, quality);
    return textResult(`Resized ${sourceWidth}×${sourceHeight} to ${width}×${height}.`, `${cleanFileStem(file.name)}-resized.${type === "image/jpeg" ? "jpg" : type === "image/webp" ? "webp" : "png"}`, type, { blob });
  }
  if (experience === "image-convert") {
    const type = ["image/png", "image/jpeg", "image/webp"].includes(values.format) ? values.format : "image/webp";
    const quality = numberIn(values.quality, "Image quality", 0.1, 1, 0.9); const blob = await canvasToBlob(canvas, type, quality);
    return textResult(`Converted ${file.name} to ${type.replace("image/", "").toUpperCase()}.`, `${cleanFileStem(file.name)}.${type === "image/jpeg" ? "jpg" : type.replace("image/", "")}`, type, { blob });
  }
  if (experience === "background-remover") {
    const [red, green, blue] = hexChannels(values.keyColor || "#FFFFFF"); const tolerance = numberIn(values.tolerance, "Tolerance", 0, 180, 36);
    const context = canvas.getContext("2d", { willReadFrequently: true }); const image = context.getImageData(0, 0, sourceWidth, sourceHeight);
    const limit = tolerance * tolerance * 3;
    for (let index = 0; index < image.data.length; index += 4) {
      const distance = (image.data[index] - red) ** 2 + (image.data[index + 1] - green) ** 2 + (image.data[index + 2] - blue) ** 2;
      if (distance <= limit) image.data[index + 3] = 0;
      else if (limit && distance <= limit * 1.35) image.data[index + 3] = Math.round(image.data[index + 3] * Math.min(1, (distance - limit) / (limit * 0.35)));
    }
    context.putImageData(image, 0, 0); const blob = await canvasToBlob(canvas, "image/png");
    return textResult(`Removed pixels within ${tolerance} RGB steps of ${normalizeHex(values.keyColor || "#FFFFFF")}. Edges may need manual touch-up.`, `${cleanFileStem(file.name)}-transparent.png`, "image/png", { blob });
  }
  if (experience === "screenshot-annotator") {
    const context = canvas.getContext("2d"); if (!context) throw new Error("Canvas is not available in this browser.");
    const label = String(values.caption || "").trim().slice(0, 120); const color = normalizeHex(values.color || "#FFB020");
    context.save(); context.fillStyle = `${color}B8`; context.strokeStyle = color; context.lineWidth = Math.max(3, Math.round(sourceWidth / 180));
    const boxWidth = Math.round(sourceWidth * 0.68); const boxHeight = Math.round(sourceHeight * 0.22);
    context.fillRect(Math.round(sourceWidth * 0.06), Math.round(sourceHeight * 0.07), boxWidth, boxHeight);
    context.strokeRect(Math.round(sourceWidth * 0.06), Math.round(sourceHeight * 0.07), boxWidth, boxHeight);
    if (label) { context.fillStyle = "#111827"; context.font = `700 ${Math.max(18, Math.round(sourceWidth / 28))}px system-ui, sans-serif`; context.textBaseline = "middle"; context.fillText(label, Math.round(sourceWidth * 0.09), Math.round(sourceHeight * 0.18), boxWidth * 0.9); }
    context.restore(); const blob = await canvasToBlob(canvas, "image/png");
    return textResult("Added a caption callout to the local screenshot.", `${cleanFileStem(file.name)}-annotated.png`, "image/png", { blob });
  }
  throw new Error("Unknown image operation.");
}
async function gifMaker(files, values) {
  if (!files.length || files.length > 24) throw new Error("Choose between 1 and 24 image frames.");
  if (files.reduce((total, file) => total + file.size, 0) > 80 * 1024 * 1024) throw new Error("Choose frame images totaling no more than 80 MB.");
  const frames = []; let width = Math.floor(numberIn(values.width, "GIF width", 64, 640, 360)); const fps = numberIn(values.fps, "Frame rate", 1, 20, 6);
  for (const file of files) {
    const canvas = await imageToCanvas(file, width);
    if (!frames.length) {
      const ratio = canvas.height / canvas.width; width = Math.min(width, canvas.width); frames.width = width; frames.height = Math.max(1, Math.round(width * ratio));
      if (frames.width * frames.height > MAX_GIF_PIXELS) throw new Error("The GIF frame would exceed one megapixel. Choose a smaller GIF width or wider source image.");
    }
    const frame = document.createElement("canvas"); frame.width = frames.width; frame.height = frames.height;
    const context = frame.getContext("2d", { willReadFrequently: true }); if (!context) throw new Error("Canvas is not available in this browser.");
    context.drawImage(canvas, 0, 0, frame.width, frame.height); frames.push(new Uint8Array(context.getImageData(0, 0, frame.width, frame.height).data));
  }
  const gifModule = await import("gifenc"); const gifenc = gifModule.default || gifModule;
  const palette = gifenc.quantize(frames[0], 128, { format: "rgb565" }); const encoder = gifenc.GIFEncoder();
  for (let index = 0; index < frames.length; index += 1) encoder.writeFrame(gifenc.applyPalette(frames[index], palette, "rgb565"), frames.width, frames.height, { palette: index === 0 ? palette : undefined, delay: Math.round(1000 / fps), repeat: 0 });
  const blob = new Blob([encoder.finish()], { type: "image/gif" });
  if (blob.size > 24 * 1024 * 1024) throw new Error("The GIF is larger than 24 MB. Choose fewer or smaller frames.");
  return textResult(`Created a ${frames.length}-frame GIF at ${fps} frames per second.`, "nish-animation.gif", "image/gif", { blob });
}
async function trimVideo(file, values) {
  requireLocalFile(file, "video");
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is not available in this browser.");
  const url = URL.createObjectURL(file); const video = document.createElement("video"); video.src = url; video.preload = "auto"; video.playsInline = true;
  let stream = null; let recorder = null;
  try {
    await new Promise((resolve, reject) => { video.onloadedmetadata = resolve; video.onerror = () => reject(new Error("The video could not be decoded by this browser.")); });
    if (!Number.isFinite(video.duration) || video.duration > 900) throw new Error("Choose a video shorter than 15 minutes.");
    const start = numberIn(values.start, "Start time", 0, video.duration, 0); const end = numberIn(values.end, "End time", 0.1, video.duration, video.duration);
    if (end <= start || end - start > 180) throw new Error("Choose a clip from 0.1 to 180 seconds, with the end after the start.");
    const streamFactory = video.captureStream || video.mozCaptureStream;
    if (typeof streamFactory !== "function") throw new Error("This browser cannot capture a local video element for trimming.");
    stream = streamFactory.call(video);
    const mimeType = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find(type => MediaRecorder.isTypeSupported(type)) || "";
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks = []; let totalBytes = 0;
    const blob = await new Promise((resolve, reject) => {
      let timer; let sizeError = "";
      recorder.ondataavailable = event => {
        if (!event.data?.size) return;
        totalBytes += event.data.size;
        if (totalBytes > 100 * 1024 * 1024) { sizeError = "The clip exceeds the 100 MB export limit. Choose a shorter or lower-resolution range."; video.pause(); if (recorder.state !== "inactive") recorder.stop(); return; }
        chunks.push(event.data);
      };
      recorder.onerror = () => reject(new Error("The browser failed to encode the video clip."));
      recorder.onstop = () => { clearTimeout(timer); sizeError ? reject(new Error(sizeError)) : resolve(new Blob(chunks, { type: recorder.mimeType || "video/webm" })); };
      const beginRecording = async () => {
        try {
          if (Math.abs(video.currentTime - start) >= 0.01) await new Promise((seekResolve, seekReject) => {
            const onSeeked = () => { video.removeEventListener("error", onError); seekResolve(); };
            const onError = () => { video.removeEventListener("seeked", onSeeked); seekReject(new Error("Could not seek to the requested start time.")); };
            video.addEventListener("seeked", onSeeked, { once: true }); video.addEventListener("error", onError, { once: true }); video.currentTime = start;
          });
          recorder.start(250); timer = setTimeout(() => { if (recorder.state !== "inactive") recorder.stop(); }, (end - start + 1) * 1000);
          video.ontimeupdate = () => { if (video.currentTime >= end && recorder.state !== "inactive") { video.pause(); recorder.stop(); } };
          await video.play();
        } catch (error) {
          if (recorder.state !== "inactive") recorder.stop();
          reject(error instanceof Error && /Could not seek/.test(error.message) ? error : new Error("Press Trim again and allow this tab to play the local video."));
        }
      };
      void beginRecording();
    });
    return textResult(`Recorded approximately ${(end - start).toFixed(2)} seconds to WebM.`, `${cleanFileStem(file.name)}-trimmed.webm`, "video/webm", { blob, note: "WebM output depends on this browser's MediaRecorder codecs; video bytes stay on this device." });
  } finally {
    if (recorder?.state && recorder.state !== "inactive") { try { recorder.stop(); } catch {} }
    for (const track of stream?.getTracks?.() || []) track.stop();
    video.pause(); video.removeAttribute("src"); URL.revokeObjectURL(url);
  }
}
async function videoDetails(file) {
  requireLocalFile(file, "video"); const url = URL.createObjectURL(file); const video = document.createElement("video"); video.preload = "metadata"; video.src = url;
  try {
    await new Promise((resolve, reject) => { video.onloadedmetadata = resolve; video.onerror = () => reject(new Error("This video format is not supported by the browser.")); });
    return textResult(JSON.stringify({ file: file.name, bytes: file.size, durationSeconds: Number(video.duration.toFixed(3)), width: video.videoWidth, height: video.videoHeight, aspectRatio: `${video.videoWidth}:${video.videoHeight}`, note: "Metadata was read from a local object URL; the file was not uploaded." }, null, 2), `${cleanFileStem(file.name)}-video-info.json`, "application/json;charset=utf-8");
  } finally { video.removeAttribute("src"); URL.revokeObjectURL(url); }
}
async function runRegex(pattern, flags, source) {
  if (pattern.length > 256) throw new Error("Use a regular expression shorter than 257 characters.");
  if (source.length > 10_000) throw new Error("Use test text no longer than 10,000 characters.");
  const dangerous = /\((?:[^()\\]|\\.)*(?:\*|\+|\{\d)[^()]*\)\s*(?:\*|\+|\{\d)/.test(pattern);
  if (typeof Worker === "undefined") {
    if (dangerous) throw new Error("This pattern may take too long on the current runtime. Try a simpler expression.");
    const regex = new RegExp(pattern, flags); const matches = []; let match;
    while ((match = regex.exec(source)) && matches.length < 200) { matches.push({ text: match[0], index: match.index, end: match.index + match[0].length }); if (!match[0].length) regex.lastIndex += 1; }
    return matches;
  }
  const workerSource = `self.onmessage = ({data}) => { try { const regex = new RegExp(data.pattern, data.flags); const matches = []; let match; while ((match = regex.exec(data.source)) && matches.length < 200) { matches.push({text:match[0],index:match.index,end:match.index+match[0].length}); if (!match[0].length) regex.lastIndex += 1; } self.postMessage({matches}); } catch (error) { self.postMessage({error:error.message}); } };`;
  const workerUrl = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" })); const worker = new Worker(workerUrl);
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { worker.terminate(); reject(new Error("The pattern took too long. Try a simpler expression.")); }, 700);
      worker.onmessage = event => { clearTimeout(timer); event.data.error ? reject(new Error(event.data.error)) : resolve(event.data.matches); };
      worker.onerror = () => { clearTimeout(timer); reject(new Error("The pattern worker stopped unexpectedly.")); };
      worker.postMessage({ pattern, flags, source });
    });
  } finally { worker.terminate(); URL.revokeObjectURL(workerUrl); }
}
function buildUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure random number generation is not available.");
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16)); bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function hslString([r, g, b]) {
  r /= 255; g /= 255; b /= 255; const max = Math.max(r, g, b); const min = Math.min(r, g, b); const delta = max - min;
  let hue = 0; const light = (max + min) / 2; let saturation = 0;
  if (delta) { saturation = delta / (1 - Math.abs(2 * light - 1)); if (max === r) hue = ((g - b) / delta) % 6; else if (max === g) hue = (b - r) / delta + 2; else hue = (r - g) / delta + 4; hue *= 60; if (hue < 0) hue += 360; }
  return `hsl(${Math.round(hue)} ${Math.round(saturation * 100)}% ${Math.round(light * 100)}%)`;
}
async function readResponsePreview(response, maximum = MAX_API_RESPONSE_BYTES) {
  if (!response.body?.getReader) return { text: (await response.text()).slice(0, maximum), truncated: false };
  const reader = response.body.getReader(); const decoder = new TextDecoder(); let text = ""; let bytes = 0; let truncated = false;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      const remaining = maximum - bytes;
      if (value.byteLength > remaining) { text += decoder.decode(value.subarray(0, Math.max(0, remaining)), { stream: true }); bytes = maximum; truncated = true; await reader.cancel(); break; }
      text += decoder.decode(value, { stream: true }); bytes += value.byteLength;
    }
    text += decoder.decode();
    return { text, truncated };
  } finally { try { reader.releaseLock(); } catch {} }
}

export const NISH1_EXPERIENCES = Object.freeze([
  "pdf-compress", "pdf-convert", "pdf-sign", "pdf-ocr", "image-resize", "image-convert", "background-remover", "screenshot-annotator", "gif-maker", "audio-trimmer", "audio-convert", "video-trimmer", "video-details", "word-counter", "todo-list", "project-checklist", "pomodoro-timer", "focus-plan", "habit-report", "qr-generator", "qr-batch", "json-formatter", "json-to-csv", "text-diff", "text-cleaner", "regex-tester", "regex-library", "password-generator", "uuid-generator", "color-picker", "contrast-checker", "gradient-generator", "box-shadow-generator", "api-tester", "api-response-viewer", "html-formatter", "css-formatter", "csv-to-json", "csv-cleaner", "content-planner", "hashtag-organizer", "expansion:pdf-tools", "expansion:scratchpad", "expansion:habit-tracker",
  "ohms-law", "led-resistor", "voltage-divider", "battery-runtime", "resistor-network", "resistor-color-code",
  "soil-volume", "plant-spacing", "succession-sow", "irrigation-runtime", "harvest-window", "seed-start-calendar",
  "decision-matrix", "risk-register", "raci-matrix", "moscow-scope", "team-capacity",
  "wallpaper-roll", "tile-pack", "curtain-fabric", "doorway-fit", "trim-length",
  "dimensional-weight", "carton-fit", "shipment-weight", "void-fill", "pallet-load",
]);

export async function runNish1ProductionTool(experience, values = {}, file = null, files = []) {
  const v = values;
  switch (experience) {
    case "pdf-compress": return pdfCompress(file);
    case "pdf-convert": return pdfConvert(file, files, v);
    case "pdf-sign": return pdfSign(file, v);
    case "pdf-ocr": return pdfOcr(file);
    case "image-resize": case "image-convert": case "background-remover": case "screenshot-annotator": return imageOperation(experience, file, v);
    case "gif-maker": return gifMaker(files, v);
    case "audio-trimmer": return runAudio(file, v, true);
    case "audio-convert": return runAudio(file, v, false);
    case "video-trimmer": return trimVideo(file, v);
    case "video-details": return videoDetails(file);
    case "word-counter": {
      const source = requireText(v.text, "text"); const words = source.trim().split(/\s+/).filter(Boolean);
      const sentences = source.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.filter(part => part.trim()) || []; const paragraphs = source.split(/\n\s*\n/).filter(part => part.trim());
      return textResult(JSON.stringify({ words: words.length, characters: source.length, charactersWithoutSpaces: source.replace(/\s/g, "").length, sentences: sentences.length, paragraphs: paragraphs.length, estimatedReadingMinutes: words.length ? Math.max(1, Math.ceil(words.length / 225)) : 0 }, null, 2), "word-count.json", "application/json;charset=utf-8");
    }
    case "todo-list": {
      const tasks = lines(requireText(v.tasks, "tasks")).map(line => line.trim()).filter(Boolean);
      if (tasks.length > 500) throw new Error("Use no more than 500 tasks.");
      return textResult(tasks.map(task => `- [ ] ${task}`).join("\n"), "todo-checklist.md", "text/markdown;charset=utf-8");
    }
    case "project-checklist": {
      const items = lines(requireText(v.tasks, "project tasks")).map(line => line.trim()).filter(Boolean); const grouped = new Map();
      if (items.length > 500) throw new Error("Use no more than 500 tasks.");
      for (const item of items) { const [phase, ...rest] = item.split("|"); const group = (rest.length ? phase : "Tasks").trim().slice(0, 60) || "Tasks"; const task = (rest.length ? rest.join("|") : phase).trim(); if (task) grouped.set(group, [...(grouped.get(group) || []), task]); }
      return textResult([...grouped.entries()].map(([phase, tasks]) => `## ${phase}\n${tasks.map(task => `- [ ] ${task}`).join("\n")}`).join("\n\n"), "project-checklist.md", "text/markdown;charset=utf-8");
    }
    case "pomodoro-timer": {
      const focus = Math.floor(numberIn(v.focus, "Focus minutes", 1, 180, 25)); const rest = Math.floor(numberIn(v.break, "Break minutes", 1, 60, 5));
      return textResult(JSON.stringify({ focusMinutes: focus, breakMinutes: rest, suggestedCycles: Math.max(1, Math.floor(120 / (focus + rest))), note: "Use the timer controls on this page to start or pause a focus block." }, null, 2), "focus-settings.json", "application/json;charset=utf-8");
    }
    case "focus-plan": {
      const total = Math.floor(numberIn(v.totalMinutes, "Total minutes", 10, 720, 120)); const focus = Math.floor(numberIn(v.focusMinutes, "Focus minutes", 5, 180, 25)); const rest = Math.floor(numberIn(v.breakMinutes, "Break minutes", 1, 60, 5));
      const plan = []; let remaining = total; let block = 1;
      while (remaining > 0 && plan.length < 40) { const work = Math.min(focus, remaining); plan.push({ block, type: "Focus", minutes: work }); remaining -= work; if (remaining > 0) { const pause = Math.min(rest, remaining); plan.push({ block, type: "Break", minutes: pause }); remaining -= pause; block += 1; } }
      return textResult(plan.map(item => `${String(item.block).padStart(2, "0")} · ${item.type} · ${item.minutes} min`).join("\n"), "focus-session-plan.txt");
    }
    case "habit-report": {
      const entries = lines(requireText(v.entries, "habit completion rows")).map(line => line.split("|").map(part => part.trim())).filter(parts => parts.length >= 2 && validIsoDate(parts[0]) && parts[1]);
      if (!entries.length) throw new Error("Use one valid ISO date|habit name per line, such as 2026-12-12|Walk.");
      const grouped = new Map(); for (const [date, name] of entries) grouped.set(name, [...(grouped.get(name) || []), date]);
      return textResult([...grouped.entries()].map(([name, dates]) => `## ${name}\nCompleted ${new Set(dates).size} distinct day(s).\nMost recent: ${[...new Set(dates)].sort().at(-1)}`).join("\n\n"), "habit-progress.md", "text/markdown;charset=utf-8");
    }
    case "qr-generator": {
      const content = requireText(v.text, "QR content").slice(0, 2000); const qrModule = await import("qrcode"); const qr = qrModule.default || qrModule;
      const dataUrl = await qr.toDataURL(content, { width: Math.floor(numberIn(v.size, "QR size", 128, 1024, 320)), margin: 2, errorCorrectionLevel: ["L", "M", "Q", "H"].includes(v.level) ? v.level : "M" });
      return textResult(`Created a QR code for ${content.length} characters.`, "nish-qr-code.png", "image/png", { blob: toBlobFromDataUrl(dataUrl), previewDataUrl: dataUrl });
    }
    case "qr-batch": {
      const entries = lines(requireText(v.entries, "label|content rows")).map(line => line.split("|")).map(([label, ...rest]) => [String(label || "").trim(), rest.join("|").trim()]).filter(([, content]) => content);
      if (!entries.length) throw new Error("Enter at least one non-empty label|content row.");
      if (entries.length > 30) throw new Error("Generate no more than 30 QR codes at a time.");
      const qrModule = await import("qrcode"); const qr = qrModule.default || qrModule; const { zipSync } = await import("fflate"); const archive = {};
      for (let index = 0; index < entries.length; index += 1) {
        const [label, content] = entries[index]; const dataUrl = await qr.toDataURL(content.slice(0, 2000), { width: 320, margin: 2, errorCorrectionLevel: "M" });
        archive[`${String(index + 1).padStart(2, "0")}-${cleanFileStem(label, "qr")}.png`] = new Uint8Array(await toBlobFromDataUrl(dataUrl).arrayBuffer());
      }
      archive["README.txt"] = textEncoder.encode(`Generated ${entries.length} QR images locally. Each QR encodes the content from its corresponding input row.`);
      const blob = new Blob([zipSync(archive)], { type: "application/zip" });
      return textResult(`Created ${entries.length} QR code PNG files.`, "nish-qr-codes.zip", "application/zip", { blob });
    }
    case "json-formatter": {
      const parsed = JSON.parse(requireText(v.json, "JSON")); const indent = Number(v.indent ?? 2);
      if (!Number.isInteger(indent) || indent < 0 || indent > 8) throw new Error("Indent spaces must be an integer from 0 to 8.");
      return textResult(JSON.stringify(parsed, null, indent), "formatted.json", "application/json;charset=utf-8");
    }
    case "json-to-csv": {
      const parsed = JSON.parse(requireText(v.json, "JSON"));
      if (!Array.isArray(parsed) || !parsed.length || parsed.some(item => !item || Array.isArray(item) || typeof item !== "object")) throw new Error("Enter a non-empty JSON array of flat objects.");
      const headers = [...new Set(parsed.flatMap(item => Object.keys(item)))];
      if (headers.length > 250 || parsed.length > 20_000) throw new Error("Limit the JSON array to 20,000 records and 250 columns.");
      const csv = rowsToCsv([headers, ...parsed.map(item => headers.map(header => item[header] == null ? "" : typeof item[header] === "object" ? JSON.stringify(item[header]) : item[header]))]);
      return textResult(csv, "records.csv", "text/csv;charset=utf-8");
    }
    case "csv-to-json": return textResult(JSON.stringify(recordsFromCsv(requireText(v.csv, "CSV data")), null, 2), "records.json", "application/json;charset=utf-8");
    case "csv-cleaner": return textResult(rowsToCsv(parseCsv(requireText(v.csv, "CSV data"))), "cleaned.csv", "text/csv;charset=utf-8");
    case "text-diff": {
      const left = lines(String(v.left ?? "")); const right = lines(String(v.right ?? ""));
      if (!left.some(line => line.length) && !right.some(line => line.length)) throw new Error("Enter text in either side to compare.");
      if (left.length > 600 || right.length > 600) throw new Error("Compare no more than 600 lines on each side.");
      const table = Array.from({ length: left.length + 1 }, () => new Uint16Array(right.length + 1));
      for (let i = left.length - 1; i >= 0; i -= 1) for (let j = right.length - 1; j >= 0; j -= 1) table[i][j] = left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
      const diff = []; let i = 0; let j = 0;
      while (i < left.length || j < right.length) {
        if (i < left.length && j < right.length && left[i] === right[j]) { diff.push(`  ${left[i++]}`); j += 1; }
        else if (j < right.length && (i === left.length || table[i][j + 1] >= table[i + 1]?.[j])) diff.push(`+ ${right[j++]}`);
        else diff.push(`- ${left[i++]}`);
      }
      return textResult(diff.join("\n"), "text-diff.txt");
    }
    case "text-cleaner": {
      const source = requireText(v.text, "text"); let result = source.replace(/\r/g, "").replace(/[\t ]+/g, " ").replace(/ *\n */g, "\n").trim();
      if (v.mode === "lower") result = result.toLowerCase(); if (v.mode === "upper") result = result.toUpperCase();
      if (v.mode === "title") result = result.toLowerCase().replace(/\b([a-z])/g, char => char.toUpperCase());
      if (v.mode === "sentence") result = result.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (_match, prefix, char) => `${prefix}${char.toUpperCase()}`);
      return textResult(result, "cleaned-text.txt");
    }
    case "regex-tester": {
      const pattern = String(v.pattern || ""); const source = String(v.text || ""); if (!pattern) throw new Error("Enter a regular expression.");
      const flags = String(v.flags || "g").replace(/[^dgimsuvy]/g, ""); const matches = await runRegex(pattern, flags, source);
      return textResult(JSON.stringify({ count: matches.length, matches: matches.map(match => ({ ...match, preview: source.slice(Math.max(0, match.index - 30), Math.min(source.length, match.end + 30)) })) }, null, 2), "regex-matches.json", "application/json;charset=utf-8");
    }
    case "regex-library": {
      const library = {
        email: [String.raw`[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}`, "A basic email-shaped string check; not a complete email validator."],
        digits: [String.raw`\d+`, "One or more digits."],
        url: [String.raw`https?://[^\s]+`, "A basic HTTP(S) link matcher."],
        whitespace: [String.raw`\s+`, "One or more whitespace characters."],
        hex: [String.raw`#?(?:[\da-f]{3}|[\da-f]{6})\b`, "A 3- or 6-digit HEX color."],
      };
      const [pattern, explanation] = library[v.pattern] || library.email;
      return textResult(JSON.stringify({ pattern, flags: "gi", explanation }, null, 2), "regex-pattern.json", "application/json;charset=utf-8");
    }
    case "password-generator": {
      const length = Math.floor(numberIn(v.length, "Password length", 8, 128, 20)); const sets = [];
      if (v.lower) sets.push("abcdefghijklmnopqrstuvwxyz"); if (v.upper) sets.push("ABCDEFGHIJKLMNOPQRSTUVWXYZ"); if (v.digits) sets.push("0123456789"); if (v.symbols) sets.push("!@#$%^&*()-_=+[]{}:,.?");
      if (!sets.length) throw new Error("Select at least one character group.");
      const pool = [...new Set(sets.join(""))]; const chars = sets.map(set => set[secureRandomInt(set.length)]);
      while (chars.length < length) chars.push(pool[secureRandomInt(pool.length)]);
      for (let index = chars.length - 1; index > 0; index -= 1) { const target = secureRandomInt(index + 1); [chars[index], chars[target]] = [chars[target], chars[index]]; }
      return textResult(chars.join(""), "generated-password.txt", "text/plain;charset=utf-8", { sensitive: true });
    }
    case "uuid-generator": {
      const count = Math.floor(numberIn(v.count, "UUID count", 1, 100, 5)); return textResult(Array.from({ length: count }, buildUuid).join("\n"), "uuids.txt");
    }
    case "color-picker": {
      const color = parseSafeColor(v.color || "#5865F2"); const [red, green, blue] = color.rgb;
      const palette = color.rgb.map((channel, index) => color.rgb.map((component, componentIndex) => Math.max(0, Math.min(255, component + (componentIndex === index ? 40 : -20)))).map(component => component.toString(16).padStart(2, "0")).join("").toUpperCase());
      return textResult(JSON.stringify({ hex: color.hex, rgb: `rgb(${red}, ${green}, ${blue})`, hsl: hslString(color.rgb), luminance: Number(color.luminance.toFixed(4)), palette: [color.hex, ...palette] }, null, 2), "color-values.json", "application/json;charset=utf-8");
    }
    case "contrast-checker": {
      const foreground = normalizeHex(v.foreground || "#111827"); const background = normalizeHex(v.background || "#FFFFFF"); const ratio = contrastRatio(foreground, background);
      return textResult(JSON.stringify({ foreground, background, contrastRatio: Number(ratio.toFixed(2)), normalTextAA: ratio >= 4.5, largeTextAA: ratio >= 3, enhancedAAA: ratio >= 7 }, null, 2), "contrast-result.json", "application/json;charset=utf-8");
    }
    case "gradient-generator": {
      const start = normalizeHex(v.start || "#5865F2"); const end = normalizeHex(v.end || "#34D399"); const angle = Math.floor(numberIn(v.angle, "Angle", 0, 360, 135));
      return textResult(`background: linear-gradient(${angle}deg, ${start}, ${end});`, "gradient.css", "text/css;charset=utf-8");
    }
    case "box-shadow-generator": {
      const x = Math.floor(numberIn(v.x, "Horizontal offset", -100, 100, 0)); const y = Math.floor(numberIn(v.y, "Vertical offset", -100, 100, 12));
      const blur = Math.floor(numberIn(v.blur, "Blur radius", 0, 200, 30)); const spread = Math.floor(numberIn(v.spread, "Spread radius", -100, 100, 0));
      const color = normalizeHex(v.color || "#000000"); const alpha = numberIn(v.alpha, "Opacity", 0, 1, 0.2); const [red, green, blue] = hexChannels(color);
      return textResult(`box-shadow: ${x}px ${y}px ${blur}px ${spread}px rgba(${red}, ${green}, ${blue}, ${alpha});`, "box-shadow.css", "text/css;charset=utf-8");
    }
    case "api-tester": case "api-response-viewer": {
      const url = safeDirectApiUrl(v.url); const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 10_000);
      let requestStarted = false;
      try {
        let options = { method: "GET", mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store", signal: controller.signal };
        if (experience === "api-tester") {
          const method = ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(v.method) ? v.method : "GET";
          const headers = v.headers ? JSON.parse(String(v.headers)) : {};
          if (!headers || Array.isArray(headers) || typeof headers !== "object" || Object.keys(headers).length > 30) throw new Error("Headers must be a JSON object with no more than 30 entries.");
          options = { ...options, method, headers };
          if (["POST", "PUT", "PATCH"].includes(method) && String(v.body || "")) options.body = String(v.body).slice(0, 200_000);
        }
        requestStarted = true;
        const response = await fetch(url, options);
        if (response.status >= 500) reportClientIssue("production", "api_request_failed");
        else resolveClientIssue("production", "api_request_failed");
        const { text: body, truncated } = await readResponsePreview(response);
        let formatted = body;
        if (/json/i.test(response.headers.get("content-type") || "")) { try { formatted = JSON.stringify(JSON.parse(body), null, 2); } catch {} }
        if (experience === "api-response-viewer") {
          if (truncated) throw new Error("The JSON response exceeds the 1 MB display limit.");
          try { formatted = JSON.stringify(JSON.parse(body), null, 2); }
          catch { throw new Error("The endpoint did not return valid JSON."); }
        }
        return textResult(JSON.stringify({ url: url.href, status: response.status, statusText: response.statusText, ok: response.ok, contentType: response.headers.get("content-type"), responseHeaders: Object.fromEntries([...response.headers.entries()].slice(0, 25)), body: formatted, truncated, note: "This request was sent directly from the browser to the target HTTPS server. CORS and that server's policy apply." }, null, 2), "api-response.json", "application/json;charset=utf-8");
      } catch (error) {
        if (requestStarted) reportClientIssue("production", "api_request_failed");
        if (error.name === "AbortError") throw new Error("The endpoint did not respond within 10 seconds.");
        if (error instanceof TypeError) throw new Error("The request failed or was blocked by CORS. It was sent directly from this browser; no proxy was used.");
        throw error;
      } finally { clearTimeout(timeout); }
    }
    case "html-formatter": {
      const source = requireText(v.html, "HTML"); if (source.length > 200_000) throw new Error("Use HTML shorter than 200,000 characters.");
      const formatted = source.replace(/>\s*</g, ">\n<").split("\n").map(line => line.trim()).filter(Boolean).join("\n");
      return textResult(`${formatted}\n\n<!-- Safe preview text -->\n${escapeHtml(formatted).slice(0, 20_000)}`, "formatted.html.txt");
    }
    case "css-formatter": {
      const source = requireText(v.css, "CSS"); if (source.length > 200_000) throw new Error("Use CSS shorter than 200,000 characters.");
      const formatted = source.replace(/\s*\{\s*/g, " {\n  ").replace(/\s*;\s*/g, ";\n  ").replace(/\s*\}\s*/g, "\n}\n").replace(/,\s*/g, ", ").replace(/\n\s*\n+/g, "\n").trim();
      let depth = 0; for (const char of formatted) { if (char === "{") depth += 1; if (char === "}") depth -= 1; if (depth < 0) throw new Error("CSS has a closing brace without a matching opening brace."); }
      if (depth) throw new Error("CSS braces are unbalanced.");
      return textResult(formatted, "formatted.css", "text/css;charset=utf-8");
    }
    case "content-planner": {
      const ideas = lines(requireText(v.ideas, "content ideas")).map(line => line.trim()).filter(Boolean);
      if (ideas.length > 200) throw new Error("Plan no more than 200 ideas at once.");
      const date = String(v.startDate || new Date().toISOString().slice(0, 10)); if (!validIsoDate(date)) throw new Error("Choose a valid start date.");
      const start = new Date(`${date}T12:00:00Z`);
      const rows = [["Date", "Idea", "Status"], ...ideas.map((idea, index) => { const current = new Date(start); current.setUTCDate(current.getUTCDate() + index * 2); return [current.toISOString().slice(0, 10), idea, "Planned"]; })];
      return textResult(rowsToCsv(rows), "creator-content-plan.csv", "text/csv;charset=utf-8");
    }
    case "hashtag-organizer": {
      const source = requireText(v.tags, "hashtags"); const tags = source.match(/#[\p{L}\p{N}_]+|[\p{L}\p{N}_]+/gu) || [];
      const unique = [...new Set(tags.map(tag => `#${tag.replace(/^#/, "").toLowerCase()}`))].slice(0, 200);
      if (!unique.length) throw new Error("No hashtag words were found.");
      return textResult(unique.join(" "), "organized-hashtags.txt");
    }
    case "ohms-law": {
      const voltage = optionalNumber(v.voltage, "Voltage (V)", 0.001, 10_000);
      const currentMilliAmps = optionalNumber(v.currentMilliAmps, "Current (mA)", 0.001, 100_000);
      const resistance = optionalNumber(v.resistanceOhms, "Resistance (Ω)", 0.001, 1_000_000_000);
      const provided = [voltage !== null, currentMilliAmps !== null, resistance !== null].filter(Boolean).length;
      if (provided !== 2) throw new Error("Enter exactly two of voltage, current, and resistance; leave the third blank.");
      let volts = voltage; let amps = currentMilliAmps === null ? null : currentMilliAmps / 1000; let ohms = resistance;
      if (volts !== null && amps !== null) ohms = volts / amps;
      else if (volts !== null && ohms !== null) amps = volts / ohms;
      else volts = amps * ohms;
      return textResult(JSON.stringify({ voltageV: roundTo(volts, 4), currentMilliAmps: roundTo(amps * 1000, 4), resistanceOhms: roundTo(ohms, 4), powerWatts: roundTo(volts * amps, 4), note: "Ideal DC Ohm’s law estimate; component ratings, tolerances, heating, and transient behavior are not modeled." }, null, 2), "ohms-law-result.json", "application/json;charset=utf-8");
    }
    case "led-resistor": {
      const supplyV = requiredNumber(v.supplyVoltage, "Supply voltage (V)", 0.01, 1000);
      const ledV = requiredNumber(v.ledForwardVoltage, "LED forward voltage (V)", 0.01, 100);
      const count = requiredNumber(v.seriesLedCount, "LEDs in series", 1, 100, true);
      const currentA = requiredNumber(v.targetCurrentMilliAmps, "Target current (mA)", 0.1, 10_000) / 1000;
      const headroomV = supplyV - ledV * count;
      if (headroomV <= 0) throw new Error("Supply voltage must exceed the combined forward voltage of the series LEDs.");
      const idealOhms = headroomV / currentA;
      const recommendedOhms = nextE12Resistance(idealOhms);
      const powerW = headroomV * currentA;
      const minimumRatingW = [0.125, 0.25, 0.5, 1, 2, 5, 10].find(rating => rating >= powerW * 2) || null;
      return textResult(JSON.stringify({ resistorOhmsIdeal: roundTo(idealOhms, 2), nextE12ResistorOhms: roundTo(recommendedOhms, 2), estimatedCurrentMilliAmps: roundTo(headroomV / recommendedOhms * 1000, 2), resistorDissipationWatts: roundTo(powerW, 4), suggestedMinimumRatingWatts: minimumRatingW, note: "Approximate low-voltage DC estimate. Verify the LED datasheet, supply tolerance, resistor power rating, and thermal conditions before building." }, null, 2), "led-resistor-result.json", "application/json;charset=utf-8");
    }
    case "voltage-divider": {
      const inputV = requiredNumber(v.inputVoltage, "Input voltage (V)", 0.001, 100_000);
      const r1 = requiredNumber(v.r1Ohms, "R1 (Ω)", 0.001, 1_000_000_000);
      const r2 = requiredNumber(v.r2Ohms, "R2 (Ω)", 0.001, 1_000_000_000);
      const load = optionalNumber(v.loadOhms, "Load resistance (Ω)", 0.001, 1_000_000_000);
      const unloadedV = inputV * r2 / (r1 + r2);
      const loadedR2 = load === null ? r2 : (r2 * load) / (r2 + load);
      const loadedV = inputV * loadedR2 / (r1 + loadedR2);
      return textResult(JSON.stringify({ unloadedOutputV: roundTo(unloadedV, 5), loadedOutputV: roundTo(loadedV, 5), dividerCurrentMilliAmps: roundTo((inputV / (r1 + loadedR2)) * 1000, 5), effectiveLowerResistanceOhms: roundTo(loadedR2, 3), loadIncluded: load !== null, note: "Ideal resistive divider estimate; source impedance, component tolerance, and temperature are not included." }, null, 2), "voltage-divider-result.json", "application/json;charset=utf-8");
    }
    case "battery-runtime": {
      const capacityMah = requiredNumber(v.capacityMilliAmpHours, "Battery capacity (mAh)", 1, 10_000_000);
      const voltage = requiredNumber(v.nominalVoltage, "Nominal voltage (V)", 0.001, 1000);
      const loadW = requiredNumber(v.loadWatts, "Average load (W)", 0.001, 1_000_000);
      const efficiency = requiredNumber(v.efficiencyPercent, "Usable-energy efficiency (%)", 1, 100) / 100;
      const nominalWh = capacityMah / 1000 * voltage;
      const usableWh = nominalWh * efficiency;
      const runtimeHours = usableWh / loadW;
      return textResult(JSON.stringify({ nominalEnergyWh: roundTo(nominalWh, 3), estimatedUsableEnergyWh: roundTo(usableWh, 3), estimatedRuntimeHours: roundTo(runtimeHours, 2), estimatedRuntimeDays: roundTo(runtimeHours / 24, 2), efficiencyPercent: efficiency * 100, note: "Planning estimate only. Real capacity depends on discharge rate, converter loss, temperature, battery age, and cutoff voltage." }, null, 2), "battery-runtime-result.json", "application/json;charset=utf-8");
    }
    case "resistor-network": {
      const source = requireText(v.resistances, "resistor values");
      const resistances = source.split(/[\s,;]+/).filter(Boolean).map(value => Number(value));
      if (!resistances.length || resistances.length > 100 || resistances.some(value => !Number.isFinite(value) || value <= 0 || value > 1_000_000_000)) throw new Error("Enter 1–100 positive resistor values (Ω), separated by commas or new lines.");
      const mode = v.mode === "parallel" ? "parallel" : "series";
      const equivalentOhms = mode === "series" ? resistances.reduce((sum, value) => sum + value, 0) : 1 / resistances.reduce((sum, value) => sum + 1 / value, 0);
      const voltage = optionalNumber(v.appliedVoltage, "Applied voltage (V)", 0.001, 100_000);
      return textResult(JSON.stringify({ mode, resistorCount: resistances.length, equivalentResistanceOhms: roundTo(equivalentOhms, 5), appliedVoltageV: voltage, estimatedTotalCurrentMilliAmps: voltage === null ? null : roundTo(voltage / equivalentOhms * 1000, 5), note: "Ideal resistor network; wiring, source limits, component tolerance, and power dissipation are not modeled." }, null, 2), "resistor-network-result.json", "application/json;charset=utf-8");
    }
    case "resistor-color-code": {
      const digitValues = { black: 0, brown: 1, red: 2, orange: 3, yellow: 4, green: 5, blue: 6, violet: 7, gray: 8, white: 9 };
      const multipliers = { black: 1, brown: 10, red: 100, orange: 1000, yellow: 10000, green: 100000, blue: 1000000, violet: 10000000, gray: 100000000, white: 1000000000, gold: 0.1, silver: 0.01 };
      const tolerances = { brown: 1, red: 2, green: 0.5, blue: 0.25, violet: 0.1, gray: 0.05, gold: 5, silver: 10, none: 20 };
      const firstColor = String(v.firstBandColor || "");
      const secondColor = String(v.secondBandColor || "");
      const multiplierColor = String(v.multiplierColor || "");
      const toleranceColor = String(v.toleranceColor || "");
      if (!Object.prototype.hasOwnProperty.call(digitValues, firstColor) || !Object.prototype.hasOwnProperty.call(digitValues, secondColor)) throw new Error("Choose valid first and second significant-digit colors.");
      if (!Object.prototype.hasOwnProperty.call(multipliers, multiplierColor)) throw new Error("Choose a valid multiplier band color.");
      if (!Object.prototype.hasOwnProperty.call(tolerances, toleranceColor)) throw new Error("Choose a valid tolerance band color.");
      const nominalOhms = (digitValues[firstColor] * 10 + digitValues[secondColor]) * multipliers[multiplierColor];
      const tolerancePercent = tolerances[toleranceColor];
      return textResult(JSON.stringify({ nominalResistanceOhms: roundTo(nominalOhms, 4), tolerancePercent, minimumResistanceOhms: roundTo(nominalOhms * (1 - tolerancePercent / 100), 4), maximumResistanceOhms: roundTo(nominalOhms * (1 + tolerancePercent / 100), 4), bandColors: [firstColor, secondColor, multiplierColor, toleranceColor], note: "Four-band nominal value estimate. Real component tolerance, temperature coefficient, measurement conditions, and resistor power rating are not checked." }, null, 2), "four-band-resistor-value.json", "application/json;charset=utf-8");
    }
    case "soil-volume": {
      const length = requiredNumber(v.lengthM, "Bed length (m)", 0.001, 10_000);
      const width = requiredNumber(v.widthM, "Bed width (m)", 0.001, 10_000);
      const depth = requiredNumber(v.depthCm, "Fill depth (cm)", 0.1, 100_000) / 100;
      const bagLitres = requiredNumber(v.bagLitres, "Bag size (L)", 0.1, 100_000);
      const extra = requiredNumber(v.wastePercent, "Settlement allowance (%)", 0, 100) / 100;
      const volumeM3 = length * width * depth;
      const litres = volumeM3 * 1000;
      return textResult(JSON.stringify({ bedAreaSquareMetres: roundTo(length * width, 3), volumeCubicMetres: roundTo(volumeM3 * (1 + extra), 4), volumeLitres: roundTo(litres * (1 + extra), 1), bagsRequired: Math.ceil(litres * (1 + extra) / bagLitres), bagSizeLitres: bagLitres, note: "Assumes a rectangular bed filled to a uniform depth; soil settling and drainage are approximations." }, null, 2), "garden-soil-volume.json", "application/json;charset=utf-8");
    }
    case "plant-spacing": {
      const length = requiredNumber(v.bedLengthM, "Bed length (m)", 0.01, 1000);
      const width = requiredNumber(v.bedWidthM, "Bed width (m)", 0.01, 1000);
      const edge = requiredNumber(v.edgeMarginCm, "Edge margin (cm)", 0, 10_000) / 100;
      const plantGap = requiredNumber(v.plantSpacingCm, "Plant spacing (cm)", 0.1, 10_000) / 100;
      const rowGap = requiredNumber(v.rowSpacingCm, "Row spacing (cm)", 0.1, 10_000) / 100;
      const usableLength = length - 2 * edge; const usableWidth = width - 2 * edge;
      if (usableLength <= 0 || usableWidth <= 0) throw new Error("The edge margin must leave a positive planting area.");
      const plantsPerRow = Math.floor(usableLength / plantGap) + 1;
      const rows = Math.floor(usableWidth / rowGap) + 1;
      const count = plantsPerRow * rows;
      if (count > 100_000) throw new Error("That spacing would produce more than 100,000 plants; increase the spacing or check the units.");
      return textResult(JSON.stringify({ usableLengthM: roundTo(usableLength, 2), usableWidthM: roundTo(usableWidth, 2), estimatedRows: rows, plantsPerRow, estimatedPlantCount: count, note: "Regular grid estimate. Actual planting density depends on crop, variety, soil, access paths, and local guidance." }, null, 2), "garden-plant-spacing.json", "application/json;charset=utf-8");
    }
    case "succession-sow": {
      const firstDate = String(v.firstSowingDate || "");
      if (!validIsoDate(firstDate)) throw new Error("Choose a valid first sowing date.");
      const interval = requiredNumber(v.intervalDays, "Interval (days)", 1, 365, true);
      const sowingCount = requiredNumber(v.sowingCount, "Number of sowings", 1, 100, true);
      const schedule = Array.from({ length: sowingCount }, (_, index) => ({ sowing: index + 1, date: addDaysToIsoDate(firstDate, index * interval) }));
      return textResult(JSON.stringify({ firstSowingDate: firstDate, intervalDays: interval, sowingCount, schedule, note: "Planning dates only; adjust for local climate, crop variety, and seasonal conditions." }, null, 2), "succession-sowing-schedule.json", "application/json;charset=utf-8");
    }
    case "irrigation-runtime": {
      const area = requiredNumber(v.areaSquareMetres, "Irrigated area (m²)", 0.01, 1_000_000);
      const depth = requiredNumber(v.targetDepthMm, "Target water depth (mm)", 0.01, 1000);
      const emitterFlow = requiredNumber(v.emitterFlowLitresPerHour, "Flow per emitter (L/hour)", 0.001, 100_000);
      const emitterCount = requiredNumber(v.emitterCount, "Number of emitters", 1, 100_000, true);
      const waterLitres = area * depth;
      const totalFlowLph = emitterFlow * emitterCount;
      return textResult(JSON.stringify({ areaSquareMetres: area, targetDepthMillimetres: depth, estimatedWaterLitres: roundTo(waterLitres, 2), totalEmitterFlowLitresPerHour: roundTo(totalFlowLph, 2), estimatedRunMinutes: roundTo(waterLitres / totalFlowLph * 60, 2), note: "Assumes measured emitter flow and uniform application; check actual flow, pressure, soil, and plant requirements." }, null, 2), "irrigation-runtime.json", "application/json;charset=utf-8");
    }
    case "harvest-window": {
      const sowDate = String(v.sowingDate || "");
      if (!validIsoDate(sowDate)) throw new Error("Choose a valid sowing date.");
      const earliestDays = requiredNumber(v.earliestMaturityDays, "Earliest maturity (days)", 1, 2000, true);
      const latestDays = requiredNumber(v.latestMaturityDays, "Latest maturity (days)", earliestDays, 3000, true);
      return textResult(JSON.stringify({ sowingDate: sowDate, earliestEstimatedHarvest: addDaysToIsoDate(sowDate, earliestDays), latestEstimatedHarvest: addDaysToIsoDate(sowDate, latestDays), earliestMaturityDays: earliestDays, latestMaturityDays: latestDays, note: "Calendar estimates use the user-provided maturity range; weather and cultivar conditions can shift actual harvest timing." }, null, 2), "harvest-window.json", "application/json;charset=utf-8");
    }
    case "seed-start-calendar": {
      const lastFrostDate = String(v.lastFrostDate || "");
      if (!validIsoDate(lastFrostDate)) throw new Error("Choose a valid average last-frost date for your location.");
      const indoorStartDays = requiredNumber(v.indoorStartDaysBefore, "Indoor start lead time (days)", 0, 365, true);
      const hardenOffDays = requiredNumber(v.hardenOffDays, "Hardening-off period (days)", 0, 60, true);
      const transplantOffsetDays = requiredNumber(v.transplantDaysAfter, "Transplant offset from last frost (days)", -60, 180, true);
      const directSowOffsetDays = requiredNumber(v.directSowDaysAfter, "Direct-sow offset from last frost (days)", -60, 180, true);
      const transplantDate = addDaysToIsoDate(lastFrostDate, transplantOffsetDays);
      return textResult(JSON.stringify({ averageLastFrostDate: lastFrostDate, startSeedsIndoors: addDaysToIsoDate(lastFrostDate, -indoorStartDays), beginHardeningOff: addDaysToIsoDate(transplantDate, -hardenOffDays), plannedTransplantDate: transplantDate, plannedDirectSowDate: addDaysToIsoDate(lastFrostDate, directSowOffsetDays), indoorStartDaysBeforeFrost: indoorStartDays, hardeningOffDays: hardenOffDays, transplantOffsetDays, directSowOffsetDays, note: "Planning calendar only. Use a locally appropriate frost date and adjust for crop variety, soil temperature, weather forecasts, and regional growing advice." }, null, 2), "seed-starting-calendar.json", "application/json;charset=utf-8");
    }
    case "decision-matrix": {
      const rows = delimitedRows(v.matrix, "decision matrix", { maxRows: 101, minColumns: 4 });
      const [header, ...criteria] = rows;
      if (!header[0] || header[0].toLowerCase() !== "criterion" || header[1].toLowerCase() !== "weight") throw new Error("Start with a header: Criterion|Weight|Option A|Option B|…");
      const options = header.slice(2);
      if (options.length < 2 || options.length > 12 || new Set(options.map(option => option.toLowerCase())).size !== options.length) throw new Error("Add 2–12 uniquely named options to the header.");
      if (!criteria.length) throw new Error("Add at least one criterion row.");
      const totals = Object.fromEntries(options.map(option => [option, 0]));
      let totalWeight = 0;
      const details = criteria.map(row => {
        if (row.length !== header.length || !row[0]) throw new Error("Every criterion row must have a name, weight, and one score per option.");
        const weight = requiredNumber(row[1], `Weight for ${row[0]}`, 1, 10, true);
        const scores = row.slice(2).map((score, index) => requiredNumber(score, `Score for ${options[index]} on ${row[0]}`, 1, 5, true));
        totalWeight += weight;
        scores.forEach((score, index) => { totals[options[index]] += score * weight; });
        return { criterion: row[0], weight, scores: Object.fromEntries(options.map((option, index) => [option, scores[index]])) };
      });
      const ranking = options.map(option => ({ option, weightedScore: totals[option], normalizedPercent: roundTo(totals[option] / (totalWeight * 5) * 100, 1) })).sort((a, b) => b.weightedScore - a.weightedScore);
      return textResult(JSON.stringify({ scale: "1–5; higher is better", totalWeight, criteria: details, ranking, note: "Scores and weights are user supplied. Reverse or re-score cost criteria so a higher score always means a better fit." }, null, 2), "weighted-decision-matrix.json", "application/json;charset=utf-8");
    }
    case "risk-register": {
      const rows = delimitedRows(v.risks, "risk register", { maxRows: 200, minColumns: 3 });
      const risks = rows.map(([risk, probabilityText, impactText, owner = ""]) => {
        const probability = requiredNumber(probabilityText, `Probability for ${risk}`, 1, 5, true);
        const impact = requiredNumber(impactText, `Impact for ${risk}`, 1, 5, true);
        const score = probability * impact;
        return { risk, probability, impact, score, priority: score >= 20 ? "Critical" : score >= 12 ? "High" : score >= 6 ? "Moderate" : "Low", owner: owner || "Unassigned" };
      }).sort((a, b) => b.score - a.score);
      return textResult(JSON.stringify({ scoring: "probability × impact, each 1–5", risks, note: "Prioritization is a planning aid based only on the supplied ratings; review risks with the responsible team." }, null, 2), "prioritized-risk-register.json", "application/json;charset=utf-8");
    }
    case "raci-matrix": {
      const rows = delimitedRows(v.matrix, "RACI matrix", { maxRows: 101, minColumns: 4 });
      const [header, ...tasks] = rows;
      if (header[0].toLowerCase() !== "task") throw new Error("Start with a header: Task|Role A|Role B|…");
      const roles = header.slice(1);
      if (roles.length < 2 || roles.length > 20 || new Set(roles.map(role => role.toLowerCase())).size !== roles.length) throw new Error("Add 2–20 uniquely named roles.");
      if (!tasks.length) throw new Error("Add at least one task row.");
      const reviewed = tasks.map(row => {
        if (row.length !== header.length || !row[0]) throw new Error("Every task row needs one RACI cell for each role.");
        const codes = row.slice(1).map(code => code.toUpperCase());
        if (codes.some(code => code && !["R", "A", "C", "I"].includes(code))) throw new Error(`Use only R, A, C, I, or a blank cell for “${row[0]}”.`);
        const accountable = codes.filter(code => code === "A").length;
        const responsible = codes.filter(code => code === "R").length;
        const issues = [];
        if (accountable !== 1) issues.push(`expected 1 A, found ${accountable}`);
        if (!responsible) issues.push("no R assigned");
        return { task: row[0], assignments: Object.fromEntries(roles.map((role, index) => [role, codes[index] || "—"])), valid: issues.length === 0, issues };
      });
      const markdown = [`| Task | ${roles.join(" | ")} | Status |`, `| --- | ${roles.map(() => "---").join(" | ")} | --- |`, ...reviewed.map(row => `| ${row.task} | ${roles.map(role => row.assignments[role]).join(" | ")} | ${row.valid ? "OK" : row.issues.join(", ")} |`)].join("\n");
      return textResult(`${markdown}\n\n${reviewed.filter(row => row.valid).length}/${reviewed.length} task rows meet the one-A, at-least-one-R check.`, "raci-matrix.md", "text/markdown;charset=utf-8");
    }
    case "moscow-scope": {
      const rows = delimitedRows(v.features, "feature list", { maxRows: 500, minColumns: 2 });
      const groups = { Must: [], Should: [], Could: [], "Won’t have": [] };
      for (const [priorityText, ...featureParts] of rows) {
        const priority = priorityText.toLowerCase().replace(/[’']/g, "").replace(/[-_ ]/g, "");
        const feature = featureParts.join("|").trim();
        const key = priority === "must" ? "Must" : priority === "should" ? "Should" : priority === "could" ? "Could" : ["wont", "wonthave", "wontdo"].includes(priority) ? "Won’t have" : "";
        if (!key || !feature) throw new Error(`Use Must, Should, Could, or Won’t for each feature. Invalid row: ${priorityText}`);
        groups[key].push(feature);
      }
      const markdown = Object.entries(groups).map(([priority, features]) => `## ${priority} (${features.length})\n${features.length ? features.map(feature => `- ${feature}`).join("\n") : "- None"}`).join("\n\n");
      return textResult(markdown, "moscow-scope-plan.md", "text/markdown;charset=utf-8");
    }
    case "team-capacity": {
      const rows = delimitedRows(v.members, "team capacity", { maxRows: 200, minColumns: 3 });
      const bufferPercent = requiredNumber(v.bufferPercent, "Planning buffer (%)", 0, 80);
      const members = rows.map(([name, availableText, committedText, ...notes]) => {
        const available = requiredNumber(availableText, `Available hours for ${name}`, 0, 1000);
        const committed = requiredNumber(committedText, `Committed hours for ${name}`, 0, 1000);
        const bufferedCapacity = available * (1 - bufferPercent / 100);
        const remaining = bufferedCapacity - committed;
        return { name, availableHoursPerWeek: available, bufferPercent, usableCapacityHours: roundTo(bufferedCapacity, 2), committedHoursPerWeek: committed, remainingHoursPerWeek: roundTo(remaining, 2), status: remaining < 0 ? "Over capacity" : remaining < 2 ? "Nearly full" : "Capacity available", notes: notes.join("|") };
      });
      return textResult(JSON.stringify({ members, totalAvailableHours: roundTo(members.reduce((sum, member) => sum + member.availableHoursPerWeek, 0), 2), totalRemainingAfterBuffer: roundTo(members.reduce((sum, member) => sum + member.remainingHoursPerWeek, 0), 2), note: "Planning estimates from user-entered hours; does not account for skills, leave, or task uncertainty." }, null, 2), "team-capacity-plan.json", "application/json;charset=utf-8");
    }
    case "wallpaper-roll": {
      const wallRun = requiredNumber(v.wallRunLengthM, "Total wall run (m)", 0.01, 100_000);
      const wallHeight = requiredNumber(v.wallHeightM, "Wall height (m)", 0.01, 1000);
      const openingsArea = requiredNumber(v.openingsAreaM2, "Door/window area (m²)", 0, 1_000_000);
      const rollWidth = requiredNumber(v.rollWidthM, "Roll width (m)", 0.01, 100);
      const rollLength = requiredNumber(v.rollLengthM, "Roll length (m)", 0.01, 1000);
      const repeat = requiredNumber(v.patternRepeatCm, "Pattern repeat (cm; use 0 for none)", 0, 10_000) / 100;
      const waste = requiredNumber(v.wastePercent, "Waste allowance (%)", 0, 100) / 100;
      const grossArea = wallRun * wallHeight;
      if (openingsArea > grossArea) throw new Error("Door/window area cannot exceed the measured wall area.");
      const netArea = grossArea - openingsArea;
      const areaRolls = Math.ceil(netArea * (1 + waste) / (rollWidth * rollLength));
      const dropLength = repeat > 0 ? Math.ceil(wallHeight / repeat) * repeat : wallHeight;
      const dropsPerRoll = Math.floor(rollLength / dropLength);
      if (!dropsPerRoll) throw new Error("The roll length is shorter than one pattern-aligned drop. Check the roll and wall dimensions.");
      const requiredDrops = Math.ceil(wallRun / rollWidth * (1 + waste));
      const patternRolls = Math.ceil(requiredDrops / dropsPerRoll);
      return textResult(JSON.stringify({ grossWallAreaM2: roundTo(grossArea, 2), netWallAreaAfterOpeningsM2: roundTo(netArea, 2), areaBasedRolls: areaRolls, patternAlignedDropLengthM: roundTo(dropLength, 3), dropsPerRoll: dropsPerRoll, estimatedPatternBasedRolls: patternRolls, recommendedRolls: Math.max(areaRolls, patternRolls), note: "Estimates are conservative but do not model doorway placement, batch matching, trimming details, or retailer-specific roll coverage. Confirm with the wallpaper supplier." }, null, 2), "wallpaper-roll-estimate.json", "application/json;charset=utf-8");
    }
    case "tile-pack": {
      const length = requiredNumber(v.floorLengthM, "Floor length (m)", 0.01, 100_000);
      const width = requiredNumber(v.floorWidthM, "Floor width (m)", 0.01, 100_000);
      const tileLength = requiredNumber(v.tileLengthCm, "Tile length (cm)", 0.1, 10_000) / 100;
      const tileWidth = requiredNumber(v.tileWidthCm, "Tile width (cm)", 0.1, 10_000) / 100;
      const tilesPerBox = requiredNumber(v.tilesPerBox, "Tiles per box", 1, 100_000, true);
      const wastePercent = requiredNumber(v.wastePercent, "Cutting allowance (%)", 0, 100) / 100;
      const area = length * width; const tileArea = tileLength * tileWidth;
      const requiredTiles = Math.ceil(area / tileArea * (1 + wastePercent));
      const boxes = Math.ceil(requiredTiles / tilesPerBox);
      return textResult(JSON.stringify({ floorAreaM2: roundTo(area, 3), tileAreaM2: roundTo(tileArea, 4), estimatedTilesIncludingWaste: requiredTiles, tilesPerBox, boxesToPurchase: boxes, purchasedTileCount: boxes * tilesPerBox, note: "Area-based estimate; layout, grout joints, breakage, pattern matching, and room geometry can change actual quantities." }, null, 2), "tile-pack-estimate.json", "application/json;charset=utf-8");
    }
    case "curtain-fabric": {
      const trackWidth = requiredNumber(v.trackWidthCm, "Track width (cm)", 1, 100_000);
      const fullness = requiredNumber(v.fullnessRatio, "Fabric fullness ratio", 1, 5);
      const panels = requiredNumber(v.panelCount, "Panel count", 1, 50, true);
      const drop = requiredNumber(v.finishedDropCm, "Finished curtain drop (cm)", 1, 100_000);
      const fabricWidth = requiredNumber(v.fabricWidthCm, "Fabric width (cm)", 1, 10_000);
      const hem = requiredNumber(v.hemAllowanceCm, "Hem allowance per drop (cm)", 0, 1000);
      const repeat = requiredNumber(v.patternRepeatCm, "Pattern repeat (cm; use 0 for none)", 0, 10_000);
      const waste = requiredNumber(v.wastePercent, "Waste allowance (%)", 0, 100) / 100;
      const cutLength = drop + hem;
      const patternAlignedLength = repeat > 0 ? Math.ceil(cutLength / repeat) * repeat : cutLength;
      const panelWidth = trackWidth * fullness / panels;
      const fabricWidthsPerPanel = Math.ceil(panelWidth / fabricWidth);
      const totalCutLengthCm = fabricWidthsPerPanel * panels * patternAlignedLength * (1 + waste);
      return textResult(JSON.stringify({ totalTrackWidthCm: trackWidth, fullnessRatio: fullness, panels, targetWidthPerPanelCm: roundTo(panelWidth, 1), fabricWidthsPerPanel, patternAlignedCutLengthPerWidthCm: roundTo(patternAlignedLength, 1), estimatedFabricLengthMetres: roundTo(totalCutLengthCm / 100, 2), note: "Fabric layout estimate; confirm usable fabric width, pattern matching, seam allowance, heading style, hems, and supplier tolerances." }, null, 2), "curtain-fabric-estimate.json", "application/json;charset=utf-8");
    }
    case "doorway-fit": {
      const item = [
        requiredNumber(v.itemLengthCm, "Item length (cm)", 0.1, 100_000),
        requiredNumber(v.itemWidthCm, "Item width (cm)", 0.1, 100_000),
        requiredNumber(v.itemHeightCm, "Item height (cm)", 0.1, 100_000),
      ];
      const clearWidth = requiredNumber(v.doorwayWidthCm, "Clear doorway width (cm)", 0.1, 100_000);
      const clearHeight = requiredNumber(v.doorwayHeightCm, "Clear doorway height (cm)", 0.1, 100_000);
      const clearance = requiredNumber(v.clearancePerSideCm, "Clearance per side (cm)", 0, 1000);
      const usableWidth = clearWidth - clearance * 2; const usableHeight = clearHeight - clearance * 2;
      if (usableWidth <= 0 || usableHeight <= 0) throw new Error("Clearance leaves no usable doorway opening.");
      const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
      const fits = permutations.find(([a, b]) => item[a] <= usableWidth && item[b] <= usableHeight);
      return textResult(JSON.stringify({ fitsAxisAligned: Boolean(fits), usableDoorwayCm: { width: usableWidth, height: usableHeight }, itemDimensionsCm: { length: item[0], width: item[1], height: item[2] }, fittingCrossSectionCm: fits ? { width: item[fits[0]], height: item[fits[1]], travelDepth: item[fits[2]] } : null, note: "Rigid rectangular, axis-aligned check only. It does not model tilting, diagonal rotation, handles, stairways, door thickness, or flexible items; measure the real route." }, null, 2), "furniture-doorway-fit.json", "application/json;charset=utf-8");
    }
    case "trim-length": {
      const length = requiredNumber(v.roomLengthM, "Room length (m)", 0.01, 100_000);
      const width = requiredNumber(v.roomWidthM, "Room width (m)", 0.01, 100_000);
      const openings = requiredNumber(v.openingWidthsM, "Opening widths to subtract (m)", 0, 100_000);
      const stockLength = requiredNumber(v.stockLengthM, "Stock piece length (m)", 0.01, 1000);
      const waste = requiredNumber(v.wastePercent, "Cut/waste allowance (%)", 0, 100) / 100;
      const perimeter = 2 * (length + width);
      if (openings > perimeter) throw new Error("Opening widths cannot exceed the room perimeter.");
      const net = perimeter - openings;
      const purchaseLength = net * (1 + waste);
      return textResult(JSON.stringify({ roomPerimeterM: roundTo(perimeter, 2), netTrimLengthM: roundTo(net, 2), estimatedPurchaseLengthM: roundTo(purchaseLength, 2), stockPieceLengthM: stockLength, stockPiecesToBuy: Math.ceil(purchaseLength / stockLength), note: "Simple rectangular-room estimate; corners, miters, internal walls, and cutting layout can change purchase quantity." }, null, 2), "baseboard-trim-estimate.json", "application/json;charset=utf-8");
    }
    case "dimensional-weight": {
      const length = requiredNumber(v.lengthCm, "Parcel length (cm)", 0.1, 100_000);
      const width = requiredNumber(v.widthCm, "Parcel width (cm)", 0.1, 100_000);
      const height = requiredNumber(v.heightCm, "Parcel height (cm)", 0.1, 100_000);
      const actualKg = requiredNumber(v.actualWeightKg, "Scale weight (kg)", 0, 1_000_000);
      const divisor = requiredNumber(v.divisorCm3PerKg, "Dimensional divisor (cm³/kg)", 1, 1_000_000);
      const volumeCm3 = length * width * height;
      const dimensionalKg = volumeCm3 / divisor;
      return textResult(JSON.stringify({ volumeCm3: roundTo(volumeCm3, 1), dimensionalWeightKg: roundTo(dimensionalKg, 3), actualScaleWeightKg: actualKg, estimatedChargeableWeightKg: roundTo(Math.max(actualKg, dimensionalKg), 3), divisorCm3PerKg: divisor, note: "Carrier billing rules, rounding increments, minimum charges, and divisor vary. This is only a comparison using the divisor you entered." }, null, 2), "dimensional-weight-estimate.json", "application/json;charset=utf-8");
    }
    case "carton-fit": {
      const item = [
        requiredNumber(v.itemLengthCm, "Item length (cm)", 0.1, 100_000),
        requiredNumber(v.itemWidthCm, "Item width (cm)", 0.1, 100_000),
        requiredNumber(v.itemHeightCm, "Item height (cm)", 0.1, 100_000),
      ];
      const box = [
        requiredNumber(v.boxLengthCm, "Carton inside length (cm)", 0.1, 100_000),
        requiredNumber(v.boxWidthCm, "Carton inside width (cm)", 0.1, 100_000),
        requiredNumber(v.boxHeightCm, "Carton inside height (cm)", 0.1, 100_000),
      ];
      const padding = requiredNumber(v.paddingPerSideCm, "Padding per side (cm)", 0, 1000);
      const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
      const orientation = permutations.find(order => order.every((itemIndex, axis) => item[itemIndex] + padding * 2 <= box[axis]));
      return textResult(JSON.stringify({ fitsAxisAligned: Boolean(orientation), orientation: orientation ? orientation.map(index => ["length", "width", "height"][index]) : null, itemDimensionsCm: item, cartonInsideDimensionsCm: box, paddingPerSideCm: padding, note: "Rectangular axis-aligned fit only; it does not model deformable products, irregular shapes, packing material compression, or carton strength." }, null, 2), "carton-fit-check.json", "application/json;charset=utf-8");
    }
    case "shipment-weight": {
      const rows = delimitedRows(v.items, "shipment item list", { maxRows: 500, minColumns: 3 });
      const tare = requiredNumber(v.packagingTareKg, "Packaging tare (kg)", 0, 100_000);
      const buffer = requiredNumber(v.safetyMarginPercent, "Safety margin (%)", 0, 100) / 100;
      const maxWeight = optionalNumber(v.maximumWeightKg, "Maximum shipment weight (kg)", 0.001, 1_000_000);
      const items = rows.map(([name, quantityText, unitWeightText, ...notes]) => {
        const quantity = requiredNumber(quantityText, `Quantity for ${name}`, 1, 1_000_000, true);
        const unitWeightKg = requiredNumber(unitWeightText, `Unit weight for ${name} (kg)`, 0.000001, 1_000_000);
        return { name, quantity, unitWeightKg, subtotalKg: quantity * unitWeightKg, notes: notes.join("|") };
      });
      const itemKg = items.reduce((sum, item) => sum + item.subtotalKg, 0);
      const baseGross = itemKg + tare;
      const bufferedGross = baseGross * (1 + buffer);
      return textResult(JSON.stringify({ items, itemWeightKg: roundTo(itemKg, 3), packagingTareKg: tare, estimatedGrossWeightKg: roundTo(baseGross, 3), bufferedPlanningWeightKg: roundTo(bufferedGross, 3), safetyMarginPercent: buffer * 100, maximumWeightKg: maxWeight, withinMaximum: maxWeight === null ? null : bufferedGross <= maxWeight, note: "Weight estimate uses entered unit masses and packaging tare; confirm scale weight and carrier rules before dispatch." }, null, 2), "shipment-weight-plan.json", "application/json;charset=utf-8");
    }
    case "void-fill": {
      const box = [
        requiredNumber(v.boxLengthCm, "Box inside length (cm)", 0.1, 100_000),
        requiredNumber(v.boxWidthCm, "Box inside width (cm)", 0.1, 100_000),
        requiredNumber(v.boxHeightCm, "Box inside height (cm)", 0.1, 100_000),
      ];
      const rows = delimitedRows(v.items, "package item list", { maxRows: 500, minColumns: 5 });
      const items = rows.map(([name, quantityText, lengthText, widthText, heightText]) => {
        const quantity = requiredNumber(quantityText, `Quantity for ${name}`, 1, 1_000_000, true);
        const dims = [lengthText, widthText, heightText].map((value, index) => requiredNumber(value, `${name} dimension ${index + 1} (cm)`, 0.001, 100_000));
        return { name, quantity, dimensionsCm: dims, subtotalVolumeCm3: quantity * dims.reduce((product, dimension) => product * dimension, 1) };
      });
      const boxVolume = box.reduce((product, dimension) => product * dimension, 1);
      const itemVolume = items.reduce((sum, item) => sum + item.subtotalVolumeCm3, 0);
      if (itemVolume > boxVolume) throw new Error("The combined item volume exceeds the box volume; check dimensions or quantities.");
      const voidVolume = boxVolume - itemVolume;
      return textResult(JSON.stringify({ boxVolumeCm3: roundTo(boxVolume, 1), boxVolumeLitres: roundTo(boxVolume / 1000, 3), items, combinedItemVolumeCm3: roundTo(itemVolume, 1), theoreticalVoidVolumeCm3: roundTo(voidVolume, 1), theoreticalVoidLitres: roundTo(voidVolume / 1000, 3), theoreticalFillPercent: roundTo(itemVolume / boxVolume * 100, 1), note: "Volume-only estimate for rectangular items. It is not a packing simulation; real void space depends on orientation, shape, and packing materials." }, null, 2), "package-void-fill.json", "application/json;charset=utf-8");
    }
    case "pallet-load": {
      const palletLength = requiredNumber(v.palletLengthCm, "Pallet length (cm)", 1, 100_000);
      const palletWidth = requiredNumber(v.palletWidthCm, "Pallet width (cm)", 1, 100_000);
      const maxStackHeight = requiredNumber(v.maxStackHeightCm, "Maximum load height (cm)", 1, 100_000);
      const cartonLength = requiredNumber(v.cartonLengthCm, "Carton length (cm)", 0.1, 100_000);
      const cartonWidth = requiredNumber(v.cartonWidthCm, "Carton width (cm)", 0.1, 100_000);
      const cartonHeight = requiredNumber(v.cartonHeightCm, "Carton height (cm)", 0.1, 100_000);
      const cartonWeight = requiredNumber(v.cartonGrossWeightKg, "Carton gross weight (kg)", 0.001, 1_000_000);
      const maxWeight = requiredNumber(v.palletWeightLimitKg, "Pallet weight limit (kg)", 0.001, 10_000_000);
      const layers = Math.floor(maxStackHeight / cartonHeight);
      const orientationA = Math.floor(palletLength / cartonLength) * Math.floor(palletWidth / cartonWidth);
      const orientationB = Math.floor(palletLength / cartonWidth) * Math.floor(palletWidth / cartonLength);
      const perLayer = Math.max(orientationA, orientationB);
      const geometricCapacity = perLayer * layers;
      const weightCapacity = Math.floor(maxWeight / cartonWeight);
      return textResult(JSON.stringify({ cartonsPerLayer: perLayer, layersByHeight: layers, geometricCartonCapacity: geometricCapacity, weightLimitedCartonCapacity: weightCapacity, estimatedMaximumCartons: Math.min(geometricCapacity, weightCapacity), estimatedCartonLoadKg: roundTo(Math.min(geometricCapacity, weightCapacity) * cartonWeight, 2), palletWeightLimitKg: maxWeight, note: "Uniform-grid estimate using one orientation per layer. Does not model mixed patterns, overhang, pallet tare, stacking strength, stability, or handling rules." }, null, 2), "pallet-load-estimate.json", "application/json;charset=utf-8");
    }
    default: throw new Error("This production tool is not registered.");
  }
}
