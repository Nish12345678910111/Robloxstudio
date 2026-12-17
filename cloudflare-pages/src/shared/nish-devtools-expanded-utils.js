const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function safeFilename(value, fallback = "nish-tool-output.txt") {
  const name = String(value || fallback).trim().split(/[\\/]/).filter(Boolean).at(-1) || fallback;
  return name.replace(/[\u0000-\u001f<>:"|?*]/g, "-").slice(0, 120) || fallback;
}

const ACCEPT_EXTENSION_MEDIA_TYPES = new Map([
  ["avif", "image/avif"], ["bmp", "image/bmp"], ["gif", "image/gif"], ["heic", "image/heic"], ["heif", "image/heif"],
  ["ico", "image/x-icon"], ["jfif", "image/jpeg"], ["jpe", "image/jpeg"], ["jpeg", "image/jpeg"], ["jpg", "image/jpeg"],
  ["png", "image/png"], ["svg", "image/svg+xml"], ["tif", "image/tiff"], ["tiff", "image/tiff"], ["webp", "image/webp"],
  ["aac", "audio/aac"], ["aiff", "audio/aiff"], ["flac", "audio/flac"], ["m4a", "audio/mp4"], ["mp3", "audio/mpeg"],
  ["oga", "audio/ogg"], ["ogg", "audio/ogg"], ["opus", "audio/opus"], ["wav", "audio/wav"], ["weba", "audio/webm"],
  ["avi", "video/x-msvideo"], ["m4v", "video/x-m4v"], ["mkv", "video/x-matroska"], ["mov", "video/quicktime"],
  ["mp4", "video/mp4"], ["mpeg", "video/mpeg"], ["mpg", "video/mpeg"], ["webm", "video/webm"],
]);

export function matchesFileAccept(file, accept) {
  const patterns = (Array.isArray(accept) ? accept.join(",") : String(accept || ""))
    .split(",").map(pattern => pattern.trim().toLowerCase()).filter(Boolean);
  if (!patterns.length || patterns.includes("*/*")) return true;

  const filename = String(file?.name || "").trim().toLowerCase();
  const extension = filename.includes(".") ? filename.slice(filename.lastIndexOf(".") + 1) : "";
  const declaredType = String(file?.type || "").split(";", 1)[0].trim().toLowerCase();
  const extensionType = ACCEPT_EXTENSION_MEDIA_TYPES.get(extension) || "";
  const mediaType = !declaredType || declaredType === "application/octet-stream" ? extensionType : declaredType;

  return patterns.some(pattern => {
    if (pattern.startsWith(".")) return filename.endsWith(pattern);
    if (pattern.endsWith("/*")) {
      const prefix = pattern.slice(0, -1);
      return mediaType.startsWith(prefix) || extensionType.startsWith(prefix);
    }
    return mediaType === pattern || extensionType === pattern;
  });
}
export function textResult(text, filename = "nish-tool-output.txt", mediaType = "text/plain;charset=utf-8", extras = {}) {
  const value = String(text ?? ""); return { text: value, filename: safeFilename(filename), mediaType, blob: new Blob([value], { type: mediaType }), ...extras };
}
export function blobResult(blob, filename, mediaType = blob?.type || "application/octet-stream", text = "", extras = {}) {
  return { text: String(text || ""), filename: safeFilename(filename), mediaType, blob, ...extras };
}
export function bytesOf(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return encoder.encode(String(value ?? ""));
}
export async function readText(file, fallback = "") {
  if (file && typeof file.text === "function") return file.text();
  return String(fallback ?? "");
}
export async function readBytes(file, fallback = "") {
  if (file && typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
  return encoder.encode(String(fallback ?? ""));
}
export function decodeUtf8(bytes) { return decoder.decode(bytesOf(bytes)); }
export function encodeUtf8(value) { return encoder.encode(String(value ?? "")); }
export function option(options, key, fallback) {
  const value = options?.[key]; return value === undefined || value === null || value === "" ? fallback : value;
}
export function asNumber(options, key, fallback = 0) {
  const value = Number(options?.[key]); return Number.isFinite(value) ? value : fallback;
}
export function asBoolean(options, key, fallback = false) {
  const value = options?.[key];
  if (value === undefined || value === null || value === "") return fallback;
  return value === true || value === "true" || value === 1;
}
export function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
export function csvParse(source, delimiter = ",") {
  const text = String(source || "").replace(/^\uFEFF/, ""); const rows = []; let row = []; let cell = ""; let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) { if (character === '"' && text[index + 1] === '"') { cell += '"'; index++; } else if (character === '"') quoted = false; else cell += character; }
    else if (character === '"' && cell === "") quoted = true;
    else if (character === delimiter) { row.push(cell); cell = ""; }
    else if (character === "\n" || character === "\r") { if (character === "\r" && text[index + 1] === "\n") index++; row.push(cell); rows.push(row); row = []; cell = ""; if (rows.length > 100_000) throw new Error("Table is too large to process in this browser."); }
    else cell += character;
  }
  if (quoted) throw new Error("Input ends inside a quoted cell.");
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
export function csvCell(value, delimiter = ",") {
  const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return (/["\r\n]/.test(text) || Boolean(delimiter && text.includes(delimiter))) ? `"${text.replaceAll('"', '""')}"` : text;
}
export function rowsToCsv(rows, delimiter = ",") { return rows.map(row => row.map(value => csvCell(value, delimiter)).join(delimiter)).join("\r\n"); }
export function escapeXml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}
export function boolOption(options, key, fallback = false) { return asBoolean(options, key, fallback); }
export function randomInt(max) {
  const limit = Math.floor(0x1_0000_0000 / max) * max; const sample = new Uint32Array(1);
  do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
  return sample[0] % max;
}
export function randomBytes(length) { const bytes = new Uint8Array(length); crypto.getRandomValues(bytes); return bytes; }
export function toHex(value) { return [...bytesOf(value)].map(byte => byte.toString(16).padStart(2, "0")).join(""); }
export function base64Encode(value) {
  const bytes = bytesOf(value); let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  return btoa(binary);
}
export function base64Decode(value) {
  const normalized = String(value || "").replace(/\s+/g, "").replaceAll("-", "+").replaceAll("_", "/");
  if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1) throw new Error("Enter a valid Base64 value.");
  const raw = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(raw, char => char.charCodeAt(0));
}
export function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0); if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(2)} kB`; return `${(bytes / 1_000_000).toFixed(2)} MB`;
}
export function parseDelimitedDelimiter(value, fallback = ",") {
  return value === "Tab" ? "\t" : value === "Semicolon" ? ";" : value === "Pipe" ? "|" : value === "Comma" ? "," : String(fallback || ",");
}
export function resolveCsvDelimiter(source, selection = "Auto detect") {
  if (selection !== "Auto detect") return parseDelimitedDelimiter(selection);
  const firstLine = String(source || "").replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] || "";
  const candidates = [",", "\t", ";", "|"];
  const matches = candidates.map(delimiter => {
    let quoted = false, count = 0;
    for (let index = 0; index < firstLine.length; index++) {
      if (firstLine[index] === '"') {
        if (quoted && firstLine[index + 1] === '"') index++;
        else quoted = !quoted;
      } else if (!quoted && firstLine[index] === delimiter) count++;
    }
    return { delimiter, count };
  });
  matches.sort((a, b) => b.count - a.count);
  return matches[0]?.count ? matches[0].delimiter : ",";
}
export function isoTimestamp() { return new Date().toISOString(); }
