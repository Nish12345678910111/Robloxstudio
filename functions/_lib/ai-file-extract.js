import { gunzipSync, inflateSync } from "fflate";
import {
  AI_DATABASE_MAX_FILE_BYTES,
  AI_FILE_MAX_ARCHIVE_BYTES,
  AI_FILE_MAX_ARCHIVE_ENTRIES,
  AI_FILE_MAX_BYTES,
  AI_FILE_MAX_ENTRIES,
  AI_FILE_MAX_EXTRACTED_BYTES,
} from "./file-limits.js";

export { AI_FILE_MAX_ARCHIVE_BYTES, AI_FILE_MAX_ARCHIVE_ENTRIES, AI_FILE_MAX_BYTES, AI_FILE_MAX_ENTRIES, AI_FILE_MAX_EXTRACTED_BYTES } from "./file-limits.js";
export const AI_FILE_CONTEXT_CHARS = 12_000;
export const AI_FILE_CONTEXT_TOTAL_CHARS = 24_000;

const EXTENSIONS = Object.freeze([
  ".txt", ".md", ".markdown", ".log", ".rtf", ".html", ".htm", ".xml", ".xhtml", ".svg",
  ".pdf", ".doc", ".docx", ".odt", ".pages", ".wps", ".ppt", ".pptx", ".odp", ".key", ".epub", ".mobi",
  ".csv", ".tsv", ".xls", ".xlsx", ".xlsm", ".xlsb", ".ods", ".numbers", ".json", ".jsonl", ".yaml", ".yml", ".toml", ".ini", ".env", ".sql", ".db", ".sqlite", ".sqlite3", ".mdb", ".accdb", ".parquet", ".avro",
  ".eml", ".msg", ".mbox", ".pst", ".ost", ".ics", ".vcf",
  ".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".heif",
  ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".wma", ".opus", ".mp4", ".mov", ".avi", ".mkv", ".webm", ".wmv",
  ".js", ".ts", ".jsx", ".tsx", ".py", ".java", ".c", ".cpp", ".cs", ".go", ".rs", ".php", ".rb", ".sh", ".bat", ".ps1",
  ".zip", ".rar", ".7z", ".tar", ".gz", ".tgz",
]);

const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".markdown", ".log", ".html", ".htm", ".xml", ".xhtml", ".svg", ".csv", ".tsv", ".json", ".jsonl", ".yaml", ".yml", ".toml", ".ini", ".env", ".sql", ".ics", ".vcf",
  ".js", ".ts", ".jsx", ".tsx", ".py", ".java", ".c", ".cpp", ".cs", ".go", ".rs", ".php", ".rb", ".sh", ".bat", ".ps1",
]);
const ZIP_DOCUMENT_EXTENSIONS = new Set([".docx", ".odt", ".pages", ".pptx", ".odp", ".key", ".epub", ".xlsx", ".xlsm", ".ods"]);
const ARCHIVE_EXTENSIONS = new Set([".zip", ".tar", ".tgz", ".gz"]);
const MIME_TYPES = Object.freeze({
  ".txt": "text/plain", ".md": "text/markdown", ".markdown": "text/markdown", ".log": "text/plain", ".rtf": "application/rtf",
  ".html": "text/html", ".htm": "text/html", ".xml": "application/xml", ".xhtml": "application/xhtml+xml", ".svg": "image/svg+xml",
  ".pdf": "application/pdf", ".doc": "application/msword", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".odt": "application/vnd.oasis.opendocument.text", ".pages": "application/vnd.apple.pages", ".wps": "application/vnd.ms-works", ".ppt": "application/vnd.ms-powerpoint", ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".odp": "application/vnd.oasis.opendocument.presentation", ".key": "application/vnd.apple.keynote", ".epub": "application/epub+zip", ".mobi": "application/x-mobipocket-ebook",
  ".csv": "text/csv", ".tsv": "text/tab-separated-values", ".xls": "application/vnd.ms-excel", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsm": "application/vnd.ms-excel.sheet.macroEnabled.12", ".xlsb": "application/vnd.ms-excel.sheet.binary.macroEnabled.12", ".ods": "application/vnd.oasis.opendocument.spreadsheet", ".numbers": "application/vnd.apple.numbers", ".json": "application/json", ".jsonl": "application/x-ndjson", ".yaml": "application/yaml", ".yml": "application/yaml", ".toml": "application/toml", ".ini": "text/plain", ".env": "text/plain", ".sql": "application/sql", ".db": "application/octet-stream", ".sqlite": "application/vnd.sqlite3", ".sqlite3": "application/vnd.sqlite3", ".mdb": "application/x-msaccess", ".accdb": "application/x-msaccess", ".parquet": "application/vnd.apache.parquet", ".avro": "application/avro",
  ".eml": "message/rfc822", ".msg": "application/vnd.ms-outlook", ".mbox": "application/mbox", ".pst": "application/vnd.ms-outlook-pst", ".ost": "application/vnd.ms-outlook-pst", ".ics": "text/calendar", ".vcf": "text/vcard",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp", ".tif": "image/tiff", ".tiff": "image/tiff", ".heic": "image/heic", ".heif": "image/heif",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg", ".flac": "audio/flac", ".wma": "audio/x-ms-wma", ".opus": "audio/opus", ".mp4": "video/mp4", ".mov": "video/quicktime", ".avi": "video/x-msvideo", ".mkv": "video/x-matroska", ".webm": "video/webm", ".wmv": "video/x-ms-wmv",
  ".js": "text/javascript", ".ts": "text/typescript", ".jsx": "text/jsx", ".tsx": "text/tsx", ".py": "text/x-python", ".java": "text/x-java-source", ".c": "text/x-c", ".cpp": "text/x-c++src", ".cs": "text/x-csharp", ".go": "text/x-go", ".rs": "text/x-rust", ".php": "application/x-httpd-php", ".rb": "text/x-ruby", ".sh": "text/x-shellscript", ".bat": "text/plain", ".ps1": "text/plain",
  ".zip": "application/zip", ".rar": "application/vnd.rar", ".7z": "application/x-7z-compressed", ".tar": "application/x-tar", ".gz": "application/gzip", ".tgz": "application/gzip",
});

const STORE_ONLY_EXTENSIONS = new Set(EXTENSIONS.filter(extension => !TEXT_EXTENSIONS.has(extension) && !ZIP_DOCUMENT_EXTENSIONS.has(extension) && !ARCHIVE_EXTENSIONS.has(extension) && ![".pdf", ".rtf", ".eml", ".mbox"].includes(extension)));

export function normalizeAIFileExtension(value) {
  const extension = String(value || "").trim().toLowerCase();
  return EXTENSIONS.includes(extension) ? extension : "";
}

export function aiFileMediaType(extension) {
  return MIME_TYPES[normalizeAIFileExtension(extension)] || "application/octet-stream";
}

export function aiFileCapability(extension) {
  const ext = normalizeAIFileExtension(extension);
  if (!ext) return { supported: false, mode: "unsupported", description: "This filename extension is not in the upload allowlist." };
  if (TEXT_EXTENSIONS.has(ext)) return { supported: true, mode: "direct-text", description: "Bounded UTF-8 text extraction; active content is treated as inert text." };
  if (ext === ".pdf") return { supported: true, mode: "document-text", description: "Bounded PDF page text extraction; scanned-image OCR is not included." };
  if (ext === ".rtf") return { supported: true, mode: "document-text", description: "Bounded RTF text extraction; embedded objects and images are not executed or extracted." };
  if ([".eml", ".mbox"].includes(ext)) return { supported: true, mode: "document-text", description: "Bounded plain-text email body extraction; attachments are not unpacked." };
  if (ZIP_DOCUMENT_EXTENSIONS.has(ext)) return { supported: true, mode: "document-text", description: "Bounded extraction of text from known XML parts; no external links, macros, or embedded content are opened." };
  if (ARCHIVE_EXTENSIONS.has(ext)) return { supported: true, mode: "archive-text", description: "Bounded archive listing and text-member extraction in memory; no files are written to disk." };
  if (STORE_ONLY_EXTENSIONS.has(ext)) return { supported: true, mode: "storage-only", description: "Private storage and download only; no OCR, vision, transcription, or content extraction is provided for this format." };
  return { supported: false, mode: "unsupported", description: "No safe extractor is configured for this format." };
}

export function supportedAIFileExtensions() { return [...EXTENSIONS]; }

function truncateUtf8(value, maximumBytes = AI_FILE_MAX_EXTRACTED_BYTES) {
  const encoder = new TextEncoder();
  const limit = Number.isFinite(Number(maximumBytes)) ? Math.max(0, Math.floor(Number(maximumBytes))) : AI_FILE_MAX_EXTRACTED_BYTES;
  let text = String(value || "").replaceAll("\r\n", "\n").replaceAll("\r", "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  if (encoder.encode(text).byteLength <= limit) return { text, truncated: false };
  const suffix = "\n[Extraction truncated to the per-file storage limit.]";
  const marker = encoder.encode(suffix).byteLength <= limit ? suffix : "";
  const contentLimit = limit - encoder.encode(marker).byteLength;
  let low = 0, high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (encoder.encode(text.slice(0, middle)).byteLength <= contentLimit) low = middle;
    else high = middle - 1;
  }
  if (low > 0 && low < text.length && /[\uD800-\uDBFF]/.test(text[low - 1]) && /[\uDC00-\uDFFF]/.test(text[low])) low--;
  text = `${text.slice(0, low)}${marker}`;
  return { text, truncated: true };
}

function decodeUtf8(bytes) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return ""; }
}

function decodeXmlEntities(value) {
  return String(value || "").replace(/&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g, entity => {
    const named = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
    if (Object.hasOwn(named, entity)) return named[entity];
    const hex = entity[2]?.toLowerCase() === "x";
    const point = Number.parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
    if (!Number.isFinite(point) || point < 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return "";
    try { return String.fromCodePoint(point); } catch { return ""; }
  });
}

function extractMarkupText(source) {
  return decodeXmlEntities(String(source || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<!DOCTYPE\b[^>]*>/gi, " ")
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]{0,2048}>/g, " ")
    .replace(/\s+/g, " ")
    .trim());
}

function extractRtfText(source) {
  return String(source || "")
    .replace(/\\(?:object|objdata|pict)\b[\s\S]{0,200000}?\\(?:objend|pict|par)\b/gi, " ")
    .replace(/\\'[0-9a-f]{2}/gi, token => String.fromCharCode(Number.parseInt(token.slice(2), 16)))
    .replace(/\\u(-?\d+)\??/g, (_all, raw) => {
      const number = Number(raw);
      return String.fromCharCode(number < 0 ? number + 65_536 : number);
    })
    .replace(/\\par\b|\\line\b|\\tab\b/gi, "\n")
    .replace(/\\[a-zA-Z]+-?\d* ?/g, "")
    .replace(/\\[{}\\]/g, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeQuotedPrintable(value) {
  const compact = String(value || "").replace(/=\r?\n/g, "");
  const bytes = [];
  for (let index = 0; index < compact.length; index++) {
    if (compact[index] === "=" && /^[0-9a-f]{2}$/i.test(compact.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(compact.slice(index + 1, index + 3), 16));
      index += 2;
    } else bytes.push(compact.charCodeAt(index) & 0xff);
  }
  try { return new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(bytes)); }
  catch { return ""; }
}

function extractEmailBody(source, depth = 0) {
  if (depth > 5 || !source) return "";
  const separator = source.search(/\r?\n\r?\n/);
  const headerText = separator < 0 ? "" : source.slice(0, separator);
  const body = separator < 0 ? source : source.slice(separator).replace(/^\r?\n\r?\n/, "");
  const headers = headerText.replace(/\r?\n[ \t]+/g, " ");
  const type = headers.match(/^content-type\s*:\s*([^\r\n]+)/im)?.[1] || "text/plain";
  const boundary = type.match(/boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i)?.slice(1).find(Boolean);
  if (/multipart\//i.test(type) && boundary) {
    const sections = body.split(`--${boundary}`).slice(1, 52);
    return sections.map(part => part.replace(/^--\s*$/, "").trim()).filter(part => part && !part.startsWith("--"))
      .map(part => extractEmailBody(part, depth + 1)).filter(Boolean).join("\n\n");
  }
  if (!/^text\/(?:plain|html)\b/i.test(type)) return "";
  const transfer = headers.match(/^content-transfer-encoding\s*:\s*([^\r\n]+)/im)?.[1]?.trim().toLowerCase();
  let decoded = body;
  if (transfer === "quoted-printable") decoded = decodeQuotedPrintable(body);
  else if (transfer === "base64") {
    const compact = body.replace(/[^A-Za-z0-9+/=]/g, "").slice(0, 700_000);
    try { decoded = new TextDecoder("utf-8", { fatal: false }).decode(Buffer.from(compact, "base64").subarray(0, AI_FILE_MAX_EXTRACTED_BYTES)); }
    catch { decoded = ""; }
  }
  return /^text\/html\b/i.test(type) ? extractMarkupText(decoded) : decoded;
}

const ZIP_CRC_TABLE = Uint32Array.from({ length: 256 }, (_value, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc >>> 0;
});

function zipCrc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = ZIP_CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function safeArchivePath(rawName) {
  const name = String(rawName || "").replaceAll("\\", "/");
  if (!name || name.length > 256 || name.startsWith("/") || /^[a-z]:/i.test(name) || /[\u0000-\u001f]/.test(name)) return "";
  const parts = name.split("/");
  if (parts.some(part => part === "..")) return "";
  const safe = parts.filter(part => part && part !== ".").join("/");
  return safe && safe.length <= 240 ? safe : "";
}

function zipCentralEntries(bytes, maximumInputBytes = AI_FILE_MAX_BYTES) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = Math.max(0, bytes.byteLength - 65_557);
  let end = -1;
  for (let offset = bytes.byteLength - 22; offset >= start; offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) { end = offset; break; }
  }
  if (end < 0 || end + 22 > bytes.byteLength) throw new Error("The ZIP archive is malformed or unsupported.");
  const disk = view.getUint16(end + 4, true);
  const centralDisk = view.getUint16(end + 6, true);
  const diskCount = view.getUint16(end + 8, true);
  const count = view.getUint16(end + 10, true);
  const centralSize = view.getUint32(end + 12, true);
  const centralOffset = view.getUint32(end + 16, true);
  const commentLength = view.getUint16(end + 20, true);
  if (disk || centralDisk || diskCount !== count || count > AI_FILE_MAX_ARCHIVE_ENTRIES || count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff || end + 22 + commentLength > bytes.byteLength || centralOffset + centralSize > end) {
    throw new Error("This ZIP archive uses unsupported multi-disk/ZIP64 metadata or has too many entries.");
  }
  const entries = [];
  let offset = centralOffset;
  let expandedTotal = 0;
  const decoder = new TextDecoder("utf-8", { fatal: false });
  for (let index = 0; index < count; index++) {
    if (offset + 46 > centralOffset + centralSize || view.getUint32(offset, true) !== 0x02014b50) throw new Error("The ZIP central directory is malformed.");
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const crc = view.getUint32(offset + 16, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const originalSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const entryCommentLength = view.getUint16(offset + 32, true);
    const startDisk = view.getUint16(offset + 34, true);
    const externalAttributes = view.getUint32(offset + 38, true);
    const localOffset = view.getUint32(offset + 42, true);
    const endOffset = offset + 46 + nameLength + extraLength + entryCommentLength;
    if (endOffset > centralOffset + centralSize || startDisk !== 0 || compressedSize === 0xffffffff || originalSize === 0xffffffff || localOffset === 0xffffffff) throw new Error("The ZIP archive contains unsupported entry metadata.");
    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLength);
    const name = decoder.decode(nameBytes);
    const safeName = safeArchivePath(name);
    const unixMode = externalAttributes >>> 16;
    const isSymlink = (unixMode & 0xf000) === 0xa000;
    if (flags & 1) throw new Error("Encrypted ZIP entries are not supported.");
    if (![0, 8].includes(method)) throw new Error("This ZIP compression method is not supported.");
    if (originalSize > AI_FILE_MAX_ARCHIVE_BYTES || compressedSize > maximumInputBytes || expandedTotal + originalSize > AI_FILE_MAX_ARCHIVE_BYTES) throw new Error("The ZIP archive expands beyond the safe extraction limit.");
    expandedTotal += originalSize;
    if (safeName && !name.endsWith("/") && !isSymlink) entries.push({ name: safeName, compressedSize, originalSize, method, crc, localOffset });
    offset = endOffset;
  }
  return entries;
}

function unzipBounded(bytes, maximumInputBytes = AI_FILE_MAX_BYTES) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = zipCentralEntries(bytes, maximumInputBytes);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const extracted = [];
  for (const entry of entries) {
    const local = entry.localOffset;
    if (local + 30 > bytes.byteLength || view.getUint32(local, true) !== 0x04034b50) throw new Error("The ZIP archive contains an invalid local file header.");
    const nameLength = view.getUint16(local + 26, true);
    const extraLength = view.getUint16(local + 28, true);
    const dataStart = local + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataStart < local || dataEnd > bytes.byteLength) throw new Error("The ZIP archive contains an invalid compressed-data range.");
    const compressed = bytes.subarray(dataStart, dataEnd);
    let data;
    try {
      data = entry.method === 0 ? compressed.slice() : inflateSync(compressed, { out: new Uint8Array(entry.originalSize) });
    } catch { throw new Error("A ZIP entry could not be safely decompressed."); }
    if (data.byteLength !== entry.originalSize || zipCrc32(data) !== entry.crc) throw new Error("A ZIP entry failed its size or checksum validation.");
    extracted.push({ name: entry.name, bytes: data, text: decoder.decode(data) });
  }
  return extracted;
}

function isSafeTextFile(name) {
  const extension = name.match(/\.[^.]+$/)?.[0]?.toLowerCase() || "";
  return TEXT_EXTENSIONS.has(extension) || extension === ".rtf" || extension === ".eml" || extension === ".mbox";
}

function textFromZipDocument(extension, entries) {
  const files = new Map(entries.map(entry => [entry.name, entry.text]));
  let sections = [];
  if ([".docx"].includes(extension)) {
    sections = entries.filter(entry => /^word\/(?:document|footnotes|endnotes|header\d*|footer\d*)\.xml$/i.test(entry.name));
  } else if ([".odt", ".odp", ".ods"].includes(extension)) {
    sections = entries.filter(entry => /^(?:content|meta|styles)\.xml$/i.test(entry.name));
  } else if (extension === ".pptx") {
    sections = entries.filter(entry => /^ppt\/(?:slides|notesSlides)\/[^/]+\.xml$/i.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  } else if ([".xlsx", ".xlsm"].includes(extension)) {
    const sharedXml = files.get("xl/sharedStrings.xml") || "";
    const shared = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)].map(match => extractMarkupText(match[1]));
    const sheets = entries.filter(entry => /^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    sections = sheets.map(sheet => {
      const rows = [];
      for (const cell of sheet.text.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
        const body = cell[2];
        const type = cell[1].match(/\bt=["']([^"']+)["']/i)?.[1] || "";
        const value = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i)?.[1];
        const inline = body.match(/<is\b[^>]*>([\s\S]*?)<\/is>/i)?.[1];
        if (type === "s" && value !== undefined) rows.push(shared[Number(value)] || "");
        else if (inline !== undefined) rows.push(extractMarkupText(inline));
        else if (value !== undefined) rows.push(decodeXmlEntities(value.replace(/<[^>]*>/g, "")));
      }
      return { name: sheet.name, text: rows.join("\t") };
    });
  } else if (extension === ".epub") {
    sections = entries.filter(entry => /\.(?:xhtml|html|htm|xml)$/i.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  } else if ([".pages", ".key"].includes(extension)) {
    sections = entries.filter(entry => /\.(?:xml|apxl|html|txt)$/i.test(entry.name) && entry.bytes.byteLength <= 1_000_000);
  }
  return sections.map(section => `${section.name}\n${extension === ".xlsx" || extension === ".xlsm" ? section.text : extractMarkupText(section.text)}`).filter(Boolean).join("\n\n");
}

function archiveText(entries) {
  const truncationNote = entries.truncated ? "; listing stopped at the 50-entry cap" : "";
  const lines = [`Archive listing (${entries.length} safe regular file${entries.length === 1 ? "" : "s"}${truncationNote}):`];
  let totalText = 0;
  for (const entry of entries) {
    lines.push(`- ${entry.name} (${entry.archiveSize ?? entry.bytes.byteLength} bytes)`);
    if (!isSafeTextFile(entry.name) || (entry.archiveSize ?? entry.bytes.byteLength) > 1_000_000 || totalText >= 80_000) continue;
    let text = entry.text;
    const extension = entry.name.match(/\.[^.]+$/)?.[0]?.toLowerCase() || "";
    if ([".html", ".htm", ".xhtml", ".xml", ".svg"].includes(extension)) text = extractMarkupText(text);
    else if (extension === ".rtf") text = extractRtfText(text);
    const available = Math.max(0, 80_000 - totalText);
    text = text.slice(0, available);
    if (text) {
      lines.push(`\n--- ${entry.name} ---\n${text}`);
      totalText += text.length;
    }
  }
  return lines.join("\n");
}

function parseTar(bytes) {
  const entries = [];
  let offset = 0, total = 0, zeroBlocks = 0, archiveEntryCount = 0, truncated = false;
  const decodeField = range => new TextDecoder("utf-8", { fatal: false }).decode(range).replace(/\0.*$/s, "").trim();
  while (offset + 512 <= bytes.byteLength && zeroBlocks < 2) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every(value => value === 0)) { zeroBlocks++; offset += 512; continue; }
    if (archiveEntryCount >= AI_FILE_MAX_ARCHIVE_ENTRIES) { truncated = true; break; }
    archiveEntryCount++;
    const name = decodeField(header.subarray(0, 100));
    const prefix = decodeField(header.subarray(345, 500));
    const path = safeArchivePath(prefix ? `${prefix}/${name}` : name);
    const sizeText = decodeField(header.subarray(124, 136)).replace(/[^0-7]/g, "");
    const size = sizeText ? Number.parseInt(sizeText, 8) : 0;
    const type = header[156];
    if (!Number.isSafeInteger(size) || size < 0 || size > AI_FILE_MAX_ARCHIVE_BYTES || total + size > AI_FILE_MAX_ARCHIVE_BYTES) throw new Error("The TAR archive expands beyond the safe extraction limit.");
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > bytes.byteLength) throw new Error("The TAR archive is truncated or malformed.");
    total += size;
    if (path && (type === 0 || type === 48)) {
      const data = size <= 1_000_000 ? bytes.subarray(dataStart, dataEnd).slice() : new Uint8Array();
      entries.push({ name: path, bytes: data, archiveSize: size, text: size <= 1_000_000 ? new TextDecoder("utf-8", { fatal: false }).decode(data) : "" });
    }
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  if (truncated) entries.truncated = true;
  if (offset > bytes.byteLength || zeroBlocks < 2 && offset >= bytes.byteLength) throw new Error("The TAR archive is truncated or malformed.");
  return entries;
}

function decodeGzip(bytes) {
  try {
    const output = gunzipSync(bytes, { out: new Uint8Array(AI_FILE_MAX_ARCHIVE_BYTES + 1) });
    if (output.byteLength > AI_FILE_MAX_ARCHIVE_BYTES) throw new Error("GZIP output is too large.");
    return output.slice();
  } catch { throw new Error("The GZIP stream is malformed or exceeds the safe extraction limit."); }
}

async function extractPdfText(bytes) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: bytes,
    disableFontFace: true,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    isEvalSupported: false,
    maxImageSize: 0,
    useSystemFonts: false,
    stopAtErrors: false,
    verbosity: 0,
  });
  const document = await task.promise;
  const output = [];
  let truncated = false;
  try {
    const pageCount = Math.min(document.numPages, 50);
    truncated = document.numPages > pageCount;
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const page = await document.getPage(pageNumber);
      try {
        const content = await page.getTextContent({ includeMarkedContent: false });
        output.push(content.items.map(item => typeof item?.str === "string" ? item.str : "").filter(Boolean).join(" "));
      } finally { page.cleanup(); }
      if (new TextEncoder().encode(output.join("\n")).byteLength >= AI_FILE_MAX_EXTRACTED_BYTES) { truncated = true; break; }
    }
  } finally { await document.destroy(); }
  return { text: output.join("\n\n"), truncated };
}

export async function extractAIFileText(bytesValue, filenameValue, extensionValue, maximumInputBytes = AI_FILE_MAX_BYTES) {
  const bytes = bytesValue instanceof Uint8Array ? bytesValue : new Uint8Array(bytesValue || []);
  const extension = normalizeAIFileExtension(extensionValue || String(filenameValue || "").match(/\.[^.]+$/)?.[0]);
  const capability = aiFileCapability(extension);
  if (!capability.supported) return { status: "unsupported", mode: capability.mode, text: "", truncated: false };
  const requestedLimit = Number(maximumInputBytes);
  const inputLimit = Number.isSafeInteger(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, AI_DATABASE_MAX_FILE_BYTES) : AI_FILE_MAX_BYTES;
  if (bytes.byteLength > inputLimit) throw new Error(`Files are limited to ${inputLimit / (1024 * 1024)} MiB each.`);
  let text = "";
  let truncated = false;
  if (TEXT_EXTENSIONS.has(extension)) {
    const decoded = decodeUtf8(bytes);
    if (!decoded || decoded.includes("\u0000")) return { status: "storage_only", mode: "storage-only", text: "", truncated: false };
    text = [".html", ".htm", ".xhtml", ".xml", ".svg"].includes(extension) ? extractMarkupText(decoded) : decoded;
  } else if (extension === ".rtf") {
    text = extractRtfText(decodeUtf8(bytes));
  } else if ([".eml", ".mbox"].includes(extension)) {
    const decoded = decodeUtf8(bytes);
    if (!decoded) return { status: "storage_only", mode: "storage-only", text: "", truncated: false };
    const messages = extension === ".mbox" ? decoded.split(/^From [^\r\n]*\r?$/m).slice(1, AI_FILE_MAX_ENTRIES + 1) : [decoded];
    text = (messages.length ? messages : [decoded]).map(message => extractEmailBody(message)).filter(Boolean).join("\n\n--- next message ---\n\n");
  } else if (extension === ".pdf") {
    try {
      const result = await extractPdfText(bytes);
      text = result.text;
      truncated = result.truncated;
    } catch {
      return { status: "storage_only", mode: "document-text", text: "", truncated: false };
    }
  } else if ([".zip", ...ZIP_DOCUMENT_EXTENSIONS].includes(extension)) {
    let entries;
    try { entries = unzipBounded(bytes, inputLimit); }
    catch (error) { return { status: "storage_only", mode: capability.mode, text: "", truncated: false, note: error.message }; }
    text = extension === ".zip" ? archiveText(entries) : textFromZipDocument(extension, entries);
  } else if ([".tar", ".tgz"].includes(extension)) {
    let source = bytes;
    if (extension === ".tgz") {
      try { source = decodeGzip(bytes); }
      catch (error) { return { status: "storage_only", mode: capability.mode, text: "", truncated: false, note: error.message }; }
    }
    let entries;
    try { entries = parseTar(source); }
    catch (error) { return { status: "storage_only", mode: capability.mode, text: "", truncated: false, note: error.message }; }
    text = archiveText(entries);
  } else if (extension === ".gz") {
    let uncompressed;
    try { uncompressed = decodeGzip(bytes); }
    catch (error) { return { status: "storage_only", mode: capability.mode, text: "", truncated: false, note: error.message }; }
    text = decodeUtf8(uncompressed);
  }
  const bounded = truncateUtf8(text, AI_FILE_MAX_EXTRACTED_BYTES);
  return {
    status: bounded.text ? "ready" : "no_text",
    mode: capability.mode,
    text: bounded.text,
    truncated: truncated || bounded.truncated,
  };
}

export function aiFileStorageBytes(fileBytes, extractedText) {
  return fileBytes.byteLength + new TextEncoder().encode(String(extractedText || "")).byteLength;
}

export function aiFileSafeFilename(value) {
  const basename = String(value || "file").replaceAll("\\", "/").split("/").at(-1) || "file";
  const cleaned = basename.normalize("NFC").replace(/[\u0000-\u001f\u007f/\\]/g, "_").replace(/[. ]+$/g, "").slice(0, 180);
  if (!cleaned || cleaned === "." || cleaned === "..") throw new Error("Choose a valid filename.");
  return cleaned;
}

export function aiFileContextText(extractedText, maximumChars = AI_FILE_CONTEXT_CHARS) {
  const text = String(extractedText || "");
  const limit = Number.isFinite(Number(maximumChars)) ? Math.max(0, Math.floor(Number(maximumChars))) : AI_FILE_CONTEXT_CHARS;
  if (text.length <= limit) return { text, truncated: false };
  const suffix = "\n[Context clipped to the per-file AI limit.]";
  const marker = suffix.length <= limit ? suffix : "";
  return { text: `${text.slice(0, limit - marker.length)}${marker}`, truncated: true };
}
