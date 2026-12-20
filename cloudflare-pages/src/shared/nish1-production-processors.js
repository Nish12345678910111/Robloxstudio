const MAX_LOCAL_FILE_BYTES = 40 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 32_000_000;
const MAX_TOTAL_IMAGE_PIXELS = 48_000_000;
const MAX_GIF_PIXELS = 1_000_000;
const MAX_WAV_EXPORT_BYTES = 128 * 1024 * 1024;
const MAX_API_RESPONSE_BYTES = 1_000_000;
const textEncoder = new TextEncoder();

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
      try {
        let options = { method: "GET", mode: "cors", credentials: "omit", redirect: "error", cache: "no-store", signal: controller.signal };
        if (experience === "api-tester") {
          const method = ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(v.method) ? v.method : "GET";
          const headers = v.headers ? JSON.parse(String(v.headers)) : {};
          if (!headers || Array.isArray(headers) || typeof headers !== "object" || Object.keys(headers).length > 30) throw new Error("Headers must be a JSON object with no more than 30 entries.");
          options = { ...options, method, headers };
          if (["POST", "PUT", "PATCH"].includes(method) && String(v.body || "")) options.body = String(v.body).slice(0, 200_000);
        }
        const response = await fetch(url, options); const { text: body, truncated } = await readResponsePreview(response);
        let formatted = body;
        if (/json/i.test(response.headers.get("content-type") || "")) { try { formatted = JSON.stringify(JSON.parse(body), null, 2); } catch {} }
        if (experience === "api-response-viewer") {
          if (truncated) throw new Error("The JSON response exceeds the 1 MB display limit.");
          try { formatted = JSON.stringify(JSON.parse(body), null, 2); }
          catch { throw new Error("The endpoint did not return valid JSON."); }
        }
        return textResult(JSON.stringify({ url: url.href, status: response.status, statusText: response.statusText, ok: response.ok, contentType: response.headers.get("content-type"), responseHeaders: Object.fromEntries([...response.headers.entries()].slice(0, 25)), body: formatted, truncated, note: "This request was sent directly from the browser to the target HTTPS server. CORS and that server's policy apply." }, null, 2), "api-response.json", "application/json;charset=utf-8");
      } catch (error) {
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
    default: throw new Error("This production tool is not registered.");
  }
}
