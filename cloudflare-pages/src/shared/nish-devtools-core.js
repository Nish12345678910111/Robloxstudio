import { EXTRA_NISH_DEVTOOLS } from "./nish-devtools-extra-catalog.js";
import { EXPANDED_NISH_DEVTOOL_SLUGS } from "./nish-devtools-expanded-catalog.js";
import { matchesFileAccept } from "./nish-devtools-expanded-utils.js";

const EXTRA_NISH_DEVTOOL_SLUGS = new Set([...EXTRA_NISH_DEVTOOLS.map(tool => tool.slug), ...EXPANDED_NISH_DEVTOOL_SLUGS]);
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function byteLength(value) {
  return value instanceof Blob ? value.size : encoder.encode(String(value ?? "")).byteLength;
}

export function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1_000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1_000).toFixed(2)} kB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}

export function sizeDelta(inputBytes, outputBytes) {
  const input = Math.max(0, Number(inputBytes) || 0);
  const output = Math.max(0, Number(outputBytes) || 0);
  if (!input) return "";
  const percent = ((output - input) / input) * 100;
  if (Math.abs(percent) < 0.05) return "Same size";
  return `${Math.abs(percent).toFixed(1)}% ${percent < 0 ? "smaller" : "overhead"}`;
}

function option(options, key, fallback) {
  const value = options?.[key];
  return value === undefined || value === null || value === "" ? fallback : value;
}

function cleanFilename(value, fallback = "download.txt") {
  const name = String(value || fallback).trim().split(/[\\/]/).filter(Boolean).at(-1) || fallback;
  return name.replace(/[\u0000-\u001f<>:"|?*]/g, "-").slice(0, 120) || fallback;
}

function textResult(text, filename = "output.txt", mediaType = "text/plain;charset=utf-8", extras = {}) {
  const value = String(text ?? "");
  return { text: value, filename: cleanFilename(filename), mediaType, blob: new Blob([value], { type: mediaType }), ...extras };
}

function blobResult(blob, filename, mediaType = blob?.type || "application/octet-stream", text = "", extras = {}) {
  return { text: String(text || ""), filename: cleanFilename(filename), mediaType, blob, ...extras };
}

function byteView(buffer) {
  if (buffer instanceof Uint8Array) return buffer;
  if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer);
  if (ArrayBuffer.isView(buffer)) return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  return encoder.encode(String(buffer ?? ""));
}

export function bytesToBase64(buffer) {
  const bytes = byteView(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

export function base64ToBytes(value) {
  const source = String(value || "").trim();
  const dataUri = source.match(/^data:([^;,]+)?(?:;[^,]*)?;base64,([\s\S]*)$/i);
  const encoded = (dataUri ? dataUri[2] : source).replace(/\s+/g, "").replaceAll("-", "+").replaceAll("_", "/");
  if (!encoded || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 === 1) throw new Error("Enter valid Base64 text or a Base64 data URI.");
  const binary = atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "="));
  return { bytes: Uint8Array.from(binary, character => character.charCodeAt(0)), mediaType: dataUri?.[1] || "application/octet-stream" };
}

async function inputBytes(input, file) {
  if (file && typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
  return encoder.encode(String(input ?? ""));
}

async function inputText(input, file) {
  if (file && typeof file.text === "function") return file.text();
  return String(input ?? "");
}

const TEXT_FILE_EXTENSIONS = new Set(["txt", "md", "markdown", "json", "csv", "tsv", "js", "mjs", "cjs", "css", "html", "svg", "xml", "yaml", "yml", "toml", "sql", "sh", "lua", "luau", "py", "diff", "b64", "jwt", "srt", "vtt", "pem", "crt", "cer"]);
function isTextFile(file) {
  if (!file) return false;
  const extension = String(file.name || "").split(".").at(-1)?.toLowerCase() || "";
  return file.type?.startsWith("text/") || file.type === "application/json" || file.type === "application/xml" || TEXT_FILE_EXTENSIONS.has(extension);
}

function parseCsv(source) {
  const text = String(source || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (character === '"') quoted = false;
      else cell += character;
    } else if (character === '"' && cell === "") quoted = true;
    else if (character === ",") { row.push(cell); cell = ""; }
    else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += character;
    if (rows.length > 100_000) throw new Error("CSV contains too many rows.");
  }
  if (quoted) throw new Error("CSV ends inside a quoted field.");
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function csvCell(value) {
  const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function jsonToCsv(value) {
  if (!Array.isArray(value)) throw new Error("JSON to CSV needs an array of objects or arrays.");
  if (!value.length) return "";
  const headers = Array.isArray(value[0]) ? value[0].map(String) : [...new Set(value.flatMap(row => row && typeof row === "object" ? Object.keys(row) : []))];
  if (!headers.length) throw new Error("JSON rows do not contain any object properties.");
  const rows = Array.isArray(value[0])
    ? value.slice(1).map(row => headers.map((_, index) => row?.[index] ?? ""))
    : value.map(row => headers.map(header => row?.[header] ?? ""));
  return [headers.map(csvCell).join(","), ...rows.map(row => row.map(csvCell).join(","))].join("\r\n");
}

export function csvToJson(source) {
  const rows = parseCsv(source);
  if (!rows.length) return [];
  const headers = rows[0];
  if (headers.length > 500) throw new Error("CSV is limited to 500 columns.");
  return rows.slice(1).filter(row => row.some(cell => cell !== "")).map(row => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""])));
}

function hex(bytes) {
  return [...byteView(bytes)].map(value => value.toString(16).padStart(2, "0")).join("");
}

function md5Hex(bytesValue) {
  const bytes = byteView(bytesValue);
  const bitLength = BigInt(bytes.length) * 8n;
  const totalLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalLength);
  padded.set(bytes); padded[bytes.length] = 0x80;
  for (let index = 0; index < 8; index++) padded[totalLength - 8 + index] = Number((bitLength >> BigInt(index * 8)) & 0xffn);
  const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const constants = Array.from({ length: 64 }, (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) >>> 0);
  let a0 = 0x67452301; let b0 = 0xefcdab89; let c0 = 0x98badcfe; let d0 = 0x10325476;
  const rotate = (value, count) => (value << count) | (value >>> (32 - count));
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words = new Uint32Array(16);
    for (let index = 0; index < 16; index++) {
      const position = offset + index * 4;
      words[index] = (padded[position] | (padded[position + 1] << 8) | (padded[position + 2] << 16) | (padded[position + 3] << 24)) >>> 0;
    }
    let a = a0; let b = b0; let c = c0; let d = d0;
    for (let index = 0; index < 64; index++) {
      let f; let g; let shift;
      if (index < 16) { f = (b & c) | (~b & d); g = index; shift = shifts[index % 4]; }
      else if (index < 32) { f = (d & b) | (~d & c); g = (5 * index + 1) % 16; shift = shifts[4 + index % 4]; }
      else if (index < 48) { f = b ^ c ^ d; g = (3 * index + 5) % 16; shift = shifts[8 + index % 4]; }
      else { f = c ^ (b | ~d); g = (7 * index) % 16; shift = shifts[12 + index % 4]; }
      const sum = (a + f + constants[index] + words[g]) >>> 0;
      const nextB = (b + rotate(sum, shift)) >>> 0;
      a = d; d = c; c = b; b = nextB;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  return [a0, b0, c0, d0].map(word => [0, 8, 16, 24].map(shift => ((word >>> shift) & 0xff).toString(16).padStart(2, "0")).join("")).join("");
}

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function decodeHtmlEntities(value) {
  if (typeof document !== "undefined") {
    const element = document.createElement("textarea");
    element.innerHTML = String(value || "");
    return element.value;
  }
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", euro: "€", ndash: "–", mdash: "—" };
  return String(value || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, token) => {
    if (token[0] === "#") {
      const code = token[1]?.toLowerCase() === "x" ? parseInt(token.slice(2), 16) : Number(token.slice(1));
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return entities[token.toLowerCase()] ?? whole;
  });
}

function wordsOf(value) {
  return String(value || "").trim().match(/[\p{L}\p{N}]+(?:[’'_-][\p{L}\p{N}]+)*/gu) || [];
}

function tokenizeWords(value) {
  const spaced = String(value || "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2");
  return spaced.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

function unifiedDiff(beforeText, afterText) {
  const before = String(beforeText || "").split(/\r?\n/);
  const after = String(afterText || "").split(/\r?\n/);
  if (before.length * after.length > 250_000) throw new Error("Each version must be shorter than about 500 lines for a bounded diff.");
  const rows = before.length + 1;
  const columns = after.length + 1;
  const table = Array.from({ length: rows }, () => new Uint16Array(columns));
  for (let i = before.length - 1; i >= 0; i--) for (let j = after.length - 1; j >= 0; j--) {
    table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const output = ["--- original", "+++ revised"];
  let i = 0; let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) { output.push(` ${before[i]}`); i++; j++; }
    else if (j < after.length && (i >= before.length || table[i][j + 1] >= table[i + 1][j])) { output.push(`+${after[j++]}`); }
    else output.push(`-${before[i++]}`);
    if (output.length > 10_000) throw new Error("Diff output is too large to display.");
  }
  return output.join("\n");
}

function colorChannels(value) {
  const source = String(value || "").trim();
  const hexMatch = source.match(/^#?([\da-f]{3,8})$/i);
  if (hexMatch) {
    let hexValue = hexMatch[1];
    if (hexValue.length === 3 || hexValue.length === 4) hexValue = [...hexValue].map(item => item + item).join("");
    if (hexValue.length === 6 || hexValue.length === 8) return [0, 2, 4].map(index => parseInt(hexValue.slice(index, index + 2), 16));
  }
  const rgbMatch = source.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i);
  if (rgbMatch) return rgbMatch.slice(1, 4).map(item => Math.max(0, Math.min(255, Math.round(Number(item)))));
  const hslMatch = source.match(/^hsla?\(\s*(-?\d+(?:\.\d+)?)\s*(?:deg)?\s*,\s*(\d+(?:\.\d+)?)%\s*,\s*(\d+(?:\.\d+)?)%/i);
  if (hslMatch) {
    const h = ((Number(hslMatch[1]) % 360) + 360) % 360 / 360;
    const s = Math.max(0, Math.min(1, Number(hslMatch[2]) / 100));
    const l = Math.max(0, Math.min(1, Number(hslMatch[3]) / 100));
    const hue = (p, q, t) => { if (t < 0) t++; if (t > 1) t--; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
    if (!s) return [l, l, l].map(item => Math.round(item * 255));
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)].map(item => Math.round(item * 255));
  }
  throw new Error("Enter a HEX, rgb(), or hsl() color such as #4f7cff.");
}

function rgbToHsl([r8, g8, b8]) {
  const [r, g, b] = [r8, g8, b8].map(item => item / 255);
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const delta = max - min;
  let h = 0; let s = 0; const l = (max + min) / 2;
  if (delta) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, s * 100, l * 100];
}

function luminance(rgb) {
  const channels = rgb.map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a, b) {
  const first = luminance(a); const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function parseCronField(source, min, max) {
  const values = new Set();
  for (const part of String(source).split(",")) {
    if (!part) throw new Error("Cron fields cannot contain empty list items.");
    const [rangePart, stepPart, extra] = part.split("/");
    if (extra !== undefined) throw new Error("Cron step syntax may contain only one slash per item.");
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step < 1 || step > max - min + 1) throw new Error("Cron step values must be positive and in range.");
    let start; let end;
    if (rangePart === "*") { start = min; end = max; }
    else if (rangePart.includes("-")) {
      const range = rangePart.split("-");
      if (range.length !== 2) throw new Error("Cron ranges use start-end syntax.");
      start = Number(range[0]); end = Number(range[1]);
    } else { start = Number(rangePart); end = stepPart === undefined ? start : max; }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || end < start) throw new Error(`Cron values must be between ${min} and ${max}.`);
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return [...values].sort((a, b) => a - b);
}

function cronDescription(expression) {
  const fields = String(expression || "").trim().split(/\s+/);
  if (fields.length !== 5) throw new Error("Enter a standard five-field cron expression: minute hour day month weekday.");
  const parsed = [parseCronField(fields[0], 0, 59), parseCronField(fields[1], 0, 23), parseCronField(fields[2], 1, 31), parseCronField(fields[3], 1, 12), parseCronField(fields[4], 0, 6)];
  const describe = (label, values, min, max) => values.length === max - min + 1 ? `every ${label}` : values.length === 1 ? `${label} ${values[0]}` : `${label}s ${values.join(", ")}`;
  const [minutes, hours, days, months, weekdays] = parsed;
  const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const weekdayText = weekdays.length === 7 ? "every weekday" : weekdays.map(value => weekdayNames[value]).join(", ");
  const nextRuns = [];
  const cursor = new Date(); cursor.setSeconds(0, 0); cursor.setMinutes(cursor.getMinutes() + 1);
  const cutoff = Date.now() + 366 * 24 * 60 * 60 * 1000;
  while (cursor.getTime() < cutoff && nextRuns.length < 5) {
    if (minutes.includes(cursor.getMinutes()) && hours.includes(cursor.getHours()) && days.includes(cursor.getDate()) && months.includes(cursor.getMonth() + 1) && weekdays.includes(cursor.getDay())) nextRuns.push(cursor.toLocaleString());
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  const lines = [
    `Expression: ${fields.join(" ")}`,
    `Runs at ${hours.map(value => String(value).padStart(2, "0")).join(", ")}:${minutes.map(value => String(value).padStart(2, "0")).join(", ")} on ${weekdayText}.`,
    `${describe("day of month", days, 1, 31)} · ${describe("month", months, 1, 12)}.`,
    `Upcoming local run times:\n${nextRuns.length ? nextRuns.map((value, index) => `${index + 1}. ${value}`).join("\n") : "None found in the next year."}`,
  ];
  return lines.join("\n");
}

function ipv4Number(value) {
  const pieces = String(value).split(".");
  if (pieces.length !== 4 || pieces.some(piece => !/^\d{1,3}$/.test(piece) || Number(piece) > 255)) throw new Error("Enter a valid dotted-decimal IPv4 address.");
  return pieces.reduce((sum, piece) => (sum * 256 + Number(piece)) >>> 0, 0) >>> 0;
}

function ipv4Text(numberValue) {
  const value = Number(numberValue) >>> 0;
  return [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".");
}

function cidrSummary(value) {
  const [address, prefixText, extra] = String(value || "").trim().split("/");
  if (!address || prefixText === undefined || extra !== undefined || !/^\d+$/.test(prefixText)) throw new Error("Enter IPv4 CIDR notation such as 192.168.1.42/24.");
  const prefix = Number(prefixText);
  if (prefix < 0 || prefix > 32) throw new Error("IPv4 prefix length must be from 0 through 32.");
  const ip = ipv4Number(address);
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = ip & mask;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  const total = 2 ** (32 - prefix);
  const first = prefix >= 31 ? network : network + 1;
  const last = prefix >= 31 ? broadcast : broadcast - 1;
  return [
    `Address: ${ipv4Text(ip)}/${prefix}`,
    `Network: ${ipv4Text(network)}/${prefix}`,
    `Subnet mask: ${ipv4Text(mask)}`,
    `Broadcast: ${ipv4Text(broadcast)}`,
    `Total addresses: ${total.toLocaleString()}`,
    `Usable host range: ${prefix >= 31 ? "point-to-point / no traditional usable range" : `${ipv4Text(first)} – ${ipv4Text(last)}`}`,
  ].join("\n");
}

function formatSql(source, uppercase = true) {
  const keywords = ["SELECT", "FROM", "WHERE", "GROUP BY", "ORDER BY", "HAVING", "LIMIT", "OFFSET", "INSERT INTO", "VALUES", "UPDATE", "SET", "DELETE FROM", "JOIN", "LEFT JOIN", "RIGHT JOIN", "INNER JOIN", "OUTER JOIN", "ON", "AS", "AND", "OR", "UNION", "UNION ALL", "WITH", "CREATE TABLE", "ALTER TABLE", "DROP TABLE", "CASE", "WHEN", "THEN", "ELSE", "END", "RETURNING"];
  let text = String(source || "").replace(/\s+/g, " ").trim();
  for (const keyword of keywords.sort((a, b) => b.length - a.length)) {
    const expression = new RegExp(`\\b${keyword.replaceAll(" ", "\\s+")}\\b`, "gi");
    text = text.replace(expression, value => `\n${uppercase ? value.toUpperCase() : value.toLowerCase()}`);
  }
  text = text.replace(/^\n/, "").replace(/\n(WHERE|GROUP BY|ORDER BY|HAVING|LIMIT|OFFSET|VALUES|SET|RETURNING)\b/gi, "\n  $1");
  text = text.replace(/\n(JOIN|LEFT JOIN|RIGHT JOIN|INNER JOIN|OUTER JOIN|UNION|UNION ALL)\b/gi, "\n  $1").replace(/\nON\b/gi, "\n    ON");
  return text;
}

function renderMarkdown(source) {
  const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
  const output = [];
  let paragraph = [];
  let list = "";
  let code = false;
  let codeLines = [];
  const flushParagraph = () => {
    if (!paragraph.length) return;
    const inline = paragraph.join(" ").replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\*([^*]+)\*/g, "<em>$1</em>").replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => `<a href="${escapeHtml(url)}" rel="noopener noreferrer">${label}</a>`);
    output.push(`<p>${inline}</p>`); paragraph = [];
  };
  const closeList = () => { if (list) { output.push(`</${list}>`); list = ""; } };
  for (const line of lines) {
    if (/^```/.test(line)) {
      flushParagraph(); closeList();
      if (code) { output.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`); code = false; codeLines = []; }
      else code = true;
      continue;
    }
    if (code) { codeLines.push(line); continue; }
    if (!line.trim()) { flushParagraph(); closeList(); continue; }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) { flushParagraph(); closeList(); const level = heading[1].length; output.push(`<h${level}>${escapeHtml(heading[2])}</h${level}>`); continue; }
    const item = line.match(/^\s*([-*]|\d+\.)\s+(.*)$/);
    if (item) {
      flushParagraph(); const target = /\d/.test(item[1]) ? "ol" : "ul";
      if (list !== target) { closeList(); list = target; output.push(`<${list}>`); }
      output.push(`<li>${escapeHtml(item[2])}</li>`); continue;
    }
    closeList(); paragraph.push(escapeHtml(line));
  }
  flushParagraph(); closeList();
  if (code) output.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  const body = output.join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:16px/1.7 system-ui,sans-serif;max-width:850px;margin:32px auto;padding:0 22px;color:#172033}pre{padding:16px;background:#101827;color:#e8efff;border-radius:12px;overflow:auto}code{font-family:ui-monospace,monospace}a{color:#315fe8}blockquote{border-left:3px solid #8aa8ff;padding-left:15px}</style></head><body>${body}</body></html>`;
}

function wordsForSlug(source) {
  return tokenizeWords(source).join(" ").trim().split(/\s+/).filter(Boolean);
}

function convertCase(source, target) {
  const words = wordsForSlug(source);
  if (!words.length) return "";
  if (target === "UPPERCASE") return words.join(" ").toLocaleUpperCase();
  if (target === "lowercase") return words.join(" ");
  if (target === "Title Case") return words.map(word => word[0].toLocaleUpperCase() + word.slice(1)).join(" ");
  if (target === "snake_case") return words.join("_");
  if (target === "kebab-case") return words.join("-");
  if (target === "slug") return words.join("-").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  if (target === "PascalCase") return words.map(word => word[0].toLocaleUpperCase() + word.slice(1)).join("");
  return words.map((word, index) => index ? word[0].toLocaleUpperCase() + word.slice(1) : word).join("");
}

function unitConversion(value, options) {
  const family = String(option(options, "unitFamily", "Storage (decimal)"));
  const from = String(option(options, "fromUnit", "MB")).trim();
  const to = String(option(options, "toUnit", "MiB")).trim();
  const amount = Number(value);
  if (!Number.isFinite(amount)) throw new Error("Enter a finite number to convert.");
  const families = {
    "Storage (decimal)": { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 },
    "Storage (binary)": { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4 },
    "CSS length": { px: 1, rem: 16, em: 16, pt: 96 / 72, in: 96 },
    Time: { ms: 0.001, sec: 1, min: 60, hr: 3600, day: 86400 },
    "Network speed": { "bps": 1, "Kbps": 1e3, "Mbps": 1e6, "Gbps": 1e9, "B/s": 8, "kB/s": 8e3, "MB/s": 8e6 },
  };
  const table = families[family];
  if (!table || !(from in table) || !(to in table)) throw new Error(`Choose valid ${family.toLowerCase()} units in the From unit and To unit fields.`);
  const converted = amount * table[from] / table[to];
  return `${amount} ${from} = ${Number(converted.toPrecision(12))} ${to}`;
}

function crc32(bytes) {
  let value = -1;
  for (const byte of byteView(bytes)) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (-(value & 1) & 0xedb88320);
  }
  return (value ^ -1) >>> 0;
}

function makeIco(pngBytes) {
  const bytes = byteView(pngBytes);
  const result = new Uint8Array(22 + bytes.length);
  const view = new DataView(result.buffer);
  view.setUint16(0, 0, true); view.setUint16(2, 1, true); view.setUint16(4, 1, true);
  result[6] = 32; result[7] = 32; result[8] = 0; result[9] = 0;
  view.setUint16(10, 1, true); view.setUint16(12, 32, true);
  view.setUint32(14, bytes.length, true); view.setUint32(18, 22, true);
  result.set(bytes, 22);
  return result;
}

function filenameWithoutExtension(filename) {
  return String(filename || "file").replace(/\.[^.]*$/, "") || "file";
}

function parsePageRanges(value, pageCount) {
  const pages = new Set();
  for (const part of String(value || "").split(",").map(item => item.trim()).filter(Boolean)) {
    if (/^\d+$/.test(part)) pages.add(Number(part) - 1);
    else {
      const match = part.match(/^(\d+)-(\d+)$/);
      if (!match) throw new Error("Use page numbers or ranges such as 1-3,5.");
      const start = Number(match[1]); const end = Number(match[2]);
      if (end < start) throw new Error("Page ranges must count upward.");
      for (let page = start; page <= end; page++) pages.add(page - 1);
    }
  }
  const result = [...pages].sort((a, b) => a - b);
  if (!result.length || result.some(page => page < 0 || page >= pageCount)) throw new Error(`Choose page numbers between 1 and ${pageCount}.`);
  return result;
}

async function loadImage(file) {
  if (!file) throw new Error("Choose a local image file first.");
  if (typeof createImageBitmap === "function") return createImageBitmap(file);
  if (typeof Image === "undefined") throw new Error("This browser cannot decode image files.");
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("The browser could not decode that image.")); image.src = url;
    });
  } finally { URL.revokeObjectURL(url); }
}

function imageCanvas(image, width = image.width || image.naturalWidth, height = image.height || image.naturalHeight) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas is unavailable in this browser.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(`Could not encode the image as ${type}.`)), type, quality));
}

async function imageFileBlob(file, type, quality, dimensions) {
  const image = await loadImage(file);
  const width = dimensions?.width || image.width || image.naturalWidth;
  const height = dimensions?.height || image.height || image.naturalHeight;
  const { canvas } = imageCanvas(image, width, height);
  image.close?.();
  return { blob: await canvasBlob(canvas, type, quality), width, height };
}

async function imageTools(slug, input, file, options) {
  const format = String(option(options, "format", "PNG")).toLowerCase();
  const quality = Math.max(0.1, Math.min(1, Number(option(options, "quality", 90)) / 100));
  if (slug === "image-base64" && option(options, "mode", "Image to Base64") === "Base64 to image") {
    const decoded = base64ToBytes(input);
    const mime = decoded.mediaType === "application/octet-stream" ? "image/png" : decoded.mediaType;
    const filename = cleanFilename(option(options, "filename", "decoded-image.png"));
    return blobResult(new Blob([decoded.bytes], { type: mime }), filename, mime, "", { previewType: "image" });
  }
  if (slug === "svg-optimizer") {
    const original = await inputText(input, file);
    const safe = original.replace(/<\?xml[^>]*\?>/gi, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|foreignObject)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "").replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/\s+(?:href|xlink:href)\s*=\s*(["'])\s*(?:javascript:|https?:|data:)[\s\S]*?\1/gi, "").replace(/>\s+</g, "><").replace(/[\t\r\n]+/g, " ").trim();
    if (!/<svg\b/i.test(safe)) throw new Error("Input does not contain an SVG root element.");
    const outputName = filenameWithoutExtension(file?.name || "optimized.svg");
    if (option(options, "mode", "Optimized SVG") === "PNG image") {
      const svgBlob = new Blob([safe], { type: "image/svg+xml" });
      const image = await loadImage(svgBlob);
      const width = Math.max(16, Math.min(4096, Number(option(options, "width", 1024))));
      const ratio = (image.width || image.naturalWidth || width) / (image.height || image.naturalHeight || width);
      const height = Math.max(16, Math.round(width / ratio));
      const { canvas } = imageCanvas(image, width, height);
      image.close?.();
      return blobResult(await canvasBlob(canvas, "image/png"), `${outputName}.png`, "image/png", "", { previewType: "image" });
    }
    return textResult(safe, `${outputName}.svg`, "image/svg+xml", { previewType: "image" });
  }
  if (!file) throw new Error("Choose a local image file to use this tool.");
  if (slug === "image-base64") {
    const mode = option(options, "mode", "Image to Base64");
    const bytes = await inputBytes(input, file);
    const encoded = bytesToBase64(bytes);
    const mime = file.type || "application/octet-stream";
    const output = mode === "Image to Data URI" ? `data:${mime};base64,${encoded}` : encoded;
    return textResult(output, `${filenameWithoutExtension(file.name)}.base64.txt`, "text/plain;charset=utf-8");
  }
  if (slug === "favicon-generator") {
    const image = await loadImage(file);
    const { zipSync, strToU8 } = await import("fflate");
    const assets = {};
    let icon32;
    for (const size of [16, 32, 180, 512]) {
      const { canvas } = imageCanvas(image, size, size);
      const blob = await canvasBlob(canvas, "image/png");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      assets[`icon-${size}.png`] = bytes;
      if (size === 32) icon32 = bytes;
    }
    image.close?.();
    assets["favicon.ico"] = makeIco(icon32);
    assets["site.webmanifest"] = encoder.encode(JSON.stringify({ name: "Nish DevTools", short_name: "Nish", icons: [192, 512].map(size => ({ src: `icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png" })) }, null, 2));
    const zip = zipSync(assets, { level: 6 });
    return blobResult(new Blob([zip], { type: "application/zip" }), `${filenameWithoutExtension(file.name)}-favicon-pack.zip`, "application/zip", `Created icon-16.png, icon-32.png, icon-180.png, icon-512.png, favicon.ico, and site.webmanifest.\nTotal archive size: ${formatBytes(zip.length)}.`, { previewType: "text" });
  }
  if (slug === "color-palette") {
    const image = await loadImage(file);
    const scale = Math.min(1, 256 / Math.max(image.width || image.naturalWidth, image.height || image.naturalHeight));
    const { canvas, context } = imageCanvas(image, (image.width || image.naturalWidth) * scale, (image.height || image.naturalHeight) * scale);
    image.close?.();
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const counts = new Map();
    for (let index = 0; index < data.length; index += 16) {
      if (data[index + 3] < 64) continue;
      const rgb = [data[index], data[index + 1], data[index + 2]].map(value => Math.round(value / 16) * 16);
      const key = rgb.map(value => Math.min(value, 255).toString(16).padStart(2, "0")).join("");
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const colors = [...counts].sort((a, b) => b[1] - a[1]).slice(0, Math.max(2, Math.min(24, Number(option(options, "colors", 8))))).map(([color, pixels]) => ({ color: `#${color}`, pixels }));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${colors.length * 120}" height="100">${colors.map((item, index) => `<g><rect x="${index * 120}" width="120" height="64" fill="${item.color}"/><text x="${index * 120 + 8}" y="86" font-family="sans-serif" font-size="13">${item.color}</text></g>`).join("")}</svg>`;
    return textResult(JSON.stringify(colors, null, 2), `${filenameWithoutExtension(file.name)}-palette.json`, "application/json", { previewHtml: `<div style="display:flex;gap:8px;flex-wrap:wrap">${colors.map(item => `<div style="background:${item.color};padding:28px 12px;color:#fff;border-radius:8px">${item.color}</div>`).join("")}</div>`, svg });
  }
  if (slug === "exif-remover") {
    const bytes = await inputBytes(input, file);
    const details = readJpegExif(bytes);
    const cleaned = await imageFileBlob(file, "image/jpeg", 0.94);
    const content = `EXIF/JPEG inspection\n${details}\n\nThe downloaded image has been re-encoded from decoded pixels, stripping metadata.\nOriginal: ${formatBytes(file.size)}\nClean image: ${formatBytes(cleaned.blob.size)}`;
    return blobResult(cleaned.blob, `${filenameWithoutExtension(file.name)}-no-exif.jpg`, "image/jpeg", content, { previewType: "image" });
  }
  if (slug === "image-compressor" || slug === "image-resizer" || slug === "image-converter") {
    const mode = slug === "image-compressor" ? format : slug === "image-converter" ? format : String(option(options, "format", "PNG")).toLowerCase();
    const type = mode.includes("webp") ? "image/webp" : mode.includes("jpeg") || mode === "jpg" ? "image/jpeg" : "image/png";
    const image = await loadImage(file);
    let width = image.width || image.naturalWidth;
    let height = image.height || image.naturalHeight;
    if (slug === "image-resizer") {
      const requestedWidth = Math.max(1, Math.min(8192, Number(option(options, "width", 512))));
      const requestedHeight = Math.max(1, Math.min(8192, Number(option(options, "height", 512))));
      if (option(options, "keepAspect", true) === true || option(options, "keepAspect", "true") === "true") {
        const scale = Math.min(requestedWidth / width, requestedHeight / height);
        width = Math.max(1, Math.round(width * scale)); height = Math.max(1, Math.round(height * scale));
      } else { width = requestedWidth; height = requestedHeight; }
    }
    if (slug === "image-converter" && mode === "ico") {
      const { canvas } = imageCanvas(image, 32, 32);
      image.close?.();
      const png = await canvasBlob(canvas, "image/png");
      const ico = makeIco(new Uint8Array(await png.arrayBuffer()));
      return blobResult(new Blob([ico], { type: "image/x-icon" }), `${filenameWithoutExtension(file.name)}.ico`, "image/x-icon", "", { previewType: "image" });
    }
    const { canvas } = imageCanvas(image, width, height);
    image.close?.();
    const converted = await canvasBlob(canvas, type, quality);
    const extension = type === "image/jpeg" ? "jpg" : type === "image/webp" ? "webp" : "png";
    const details = `${width} × ${height}px · ${formatBytes(file.size)} → ${formatBytes(converted.size)} (${sizeDelta(file.size, converted.size)})`;
    return blobResult(converted, `${filenameWithoutExtension(file.name)}.${extension}`, type, details, { previewType: "image" });
  }
  throw new Error("This image operation is not supported.");
}

function readJpegExif(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return "No JPEG EXIF block was found. The image can still be re-encoded to strip metadata.";
  const names = new Map([[0x010f, "Camera make"], [0x0110, "Camera model"], [0x0112, "Orientation"], [0x0132, "Date/time"], [0x9003, "Original date/time"], [0x829a, "Exposure time"], [0x829d, "F-number"], [0x8827, "ISO speed"], [0x011a, "X resolution"], [0x011b, "Y resolution"]]);
  const output = [];
  let offset = 2;
  while (offset + 4 < bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if (marker === 0xe1 && String.fromCharCode(...bytes.subarray(offset + 4, offset + 10)) === "Exif\0\0") {
      output.push(`EXIF APP1 segment: ${length.toLocaleString()} bytes`);
      const tiff = offset + 10;
      const little = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const read16 = position => view.getUint16(position, little);
      const read32 = position => view.getUint32(position, little);
      try {
        const directory = tiff + read32(tiff + 4);
        const count = Math.min(read16(directory), 256);
        for (let index = 0; index < count; index++) {
          const entry = directory + 2 + index * 12;
          const tag = read16(entry); const type = read16(entry + 2); const amount = read32(entry + 4);
          const typeSize = type === 2 ? 1 : type === 3 ? 2 : type === 4 ? 4 : 0;
          if (!names.has(tag) || !typeSize || amount > 1024) continue;
          const dataOffset = amount * typeSize <= 4 ? entry + 8 : tiff + read32(entry + 8);
          let value;
          if (type === 2) value = String.fromCharCode(...bytes.subarray(dataOffset, dataOffset + amount)).replace(/\0+$/, "");
          else if (type === 3) value = Array.from({ length: amount }, (_, item) => read16(dataOffset + item * 2)).join(", ");
          else value = Array.from({ length: amount }, (_, item) => read32(dataOffset + item * 4)).join(", ");
          if (value) output.push(`${names.get(tag)}: ${value}`);
        }
      } catch {}
    } else if ([0xe0, 0xe1, 0xed, 0xfe].includes(marker)) output.push(`JPEG APP/metadata marker 0x${marker.toString(16)}: ${Math.max(0, length - 2)} bytes`);
    offset += 2 + length;
  }
  return output.length ? output.join("\n") : "No EXIF block was found. The image can still be re-encoded to strip metadata.";
}

function makeWav(samples, sampleRate, channels = 1) {
  const frames = samples.length / channels;
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (offset, text) => { for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index)); };
  write(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); write(8, "WAVE"); write(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channels * 2, true); view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true);
  write(36, "data"); view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (const sample of samples) { const value = Math.max(-1, Math.min(1, sample)); view.setInt16(offset, value < 0 ? value * 32768 : value * 32767, true); offset += 2; }
  return new Blob([buffer], { type: "audio/wav" });
}

async function decodeAudio(file) {
  if (!file) throw new Error("Choose a local audio or video file first.");
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioContextClass) throw new Error("Web Audio is not available in this browser.");
  const context = new AudioContextClass();
  try { return await context.decodeAudioData(await file.arrayBuffer()); }
  finally { await context.close().catch(() => {}); }
}

function trimAudioBuffer(buffer, start, end) {
  const first = Math.max(0, Math.min(buffer.length, Math.floor(start * buffer.sampleRate)));
  const last = Math.max(first + 1, Math.min(buffer.length, Math.floor((end || buffer.duration) * buffer.sampleRate)));
  if (last <= first) throw new Error("End time must be after start time and inside the audio duration.");
  const channels = Math.min(2, buffer.numberOfChannels);
  const length = last - first;
  const values = new Float32Array(length * channels);
  for (let channel = 0; channel < channels; channel++) values.set(buffer.getChannelData(channel).subarray(first, last), channel);
  return { values, channels, length, sampleRate: buffer.sampleRate };
}

async function encodeMp3(buffer, bitrate) {
  const module = await import("lamejs");
  const Encoder = module.Mp3Encoder || module.default?.Mp3Encoder;
  if (!Encoder) throw new Error("The local MP3 encoder could not load.");
  const channels = Math.min(2, buffer.numberOfChannels);
  const encoderInstance = new Encoder(channels, buffer.sampleRate, Number(bitrate) || 128);
  const left = buffer.getChannelData(0);
  const right = channels > 1 ? buffer.getChannelData(1) : null;
  const toPcm = source => {
    const pcm = new Int16Array(source.length);
    for (let index = 0; index < source.length; index++) pcm[index] = Math.max(-32768, Math.min(32767, Math.round(source[index] * (source[index] < 0 ? 32768 : 32767))));
    return pcm;
  };
  const leftPcm = toPcm(left); const rightPcm = right ? toPcm(right) : null;
  const chunks = [];
  const block = 1152;
  for (let offset = 0; offset < leftPcm.length; offset += block) {
    const l = leftPcm.subarray(offset, Math.min(offset + block, leftPcm.length));
    const r = rightPcm?.subarray(offset, Math.min(offset + block, rightPcm.length));
    const chunk = channels > 1 ? encoderInstance.encodeBuffer(l, r) : encoderInstance.encodeBuffer(l);
    if (chunk.length) chunks.push(new Uint8Array(chunk));
  }
  const final = encoderInstance.flush();
  if (final.length) chunks.push(new Uint8Array(final));
  return new Blob(chunks, { type: "audio/mpeg" });
}

async function recordAudioBuffer(buffer, mimeType) {
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is not available; choose WAV or MP3 instead.");
  if (!MediaRecorder.isTypeSupported(mimeType)) throw new Error(`${mimeType} is not supported by this browser. Try WAV or MP3.`);
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
  const context = new AudioContextClass();
  const source = context.createBufferSource();
  const destination = context.createMediaStreamDestination();
  source.buffer = buffer; source.connect(destination);
  const recorder = new MediaRecorder(destination.stream, { mimeType });
  const chunks = [];
  const stopped = new Promise((resolve, reject) => {
    recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
    recorder.onerror = () => reject(new Error("Browser audio recording failed."));
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
  });
  recorder.start(); source.start();
  await new Promise(resolve => { source.onended = resolve; });
  recorder.stop();
  const blob = await stopped;
  await context.close().catch(() => {});
  return blob;
}

async function audioTools(slug, file, options) {
  const buffer = await decodeAudio(file);
  const start = Math.max(0, Number(option(options, "start", 0)) || 0);
  const end = Math.max(0, Number(option(options, "end", buffer.duration)) || buffer.duration);
  const trimmed = slug === "audio-trimmer" || slug === "video-to-audio" ? trimAudioBuffer(buffer, start, end) : trimAudioBuffer(buffer, 0, 0);
  const sampleData = trimmed.values;
  const pcmChannels = trimmed.channels;
  const outputFormat = String(option(options, "format", slug === "audio-converter" ? "WAV" : slug === "video-to-audio" ? "WAV" : "WAV")).toUpperCase();
  if (outputFormat === "MP3") {
    const outputBuffer = createAudioBufferFromSamples(sampleData, trimmed.sampleRate, pcmChannels, trimmed.length);
    const blob = await encodeMp3(outputBuffer, option(options, "bitrate", 128));
    return blobResult(blob, `${filenameWithoutExtension(file.name)}.mp3`, "audio/mpeg", `MP3 · ${option(options, "bitrate", 128)} kbps · ${formatBytes(blob.size)}`, { previewType: "audio" });
  }
  if (outputFormat === "OGG") {
    const outputBuffer = createAudioBufferFromSamples(sampleData, trimmed.sampleRate, pcmChannels, trimmed.length);
    const blob = await recordAudioBuffer(outputBuffer, "audio/ogg;codecs=opus");
    return blobResult(blob, `${filenameWithoutExtension(file.name)}.ogg`, "audio/ogg", `OGG/Opus · ${formatBytes(blob.size)}`, { previewType: "audio" });
  }
  const blob = makeWav(sampleData, trimmed.sampleRate, pcmChannels);
  return blobResult(blob, `${filenameWithoutExtension(file.name)}.wav`, "audio/wav", `WAV PCM · ${trimmed.length.toLocaleString()} frames · ${trimmed.sampleRate} Hz · ${formatBytes(blob.size)}`, { previewType: "audio" });
}

function createAudioBufferFromSamples(values, sampleRate, channels, length) {
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
  const context = new AudioContextClass();
  const buffer = context.createBuffer(channels, length, sampleRate);
  for (let channel = 0; channel < channels; channel++) buffer.copyToChannel(values.subarray(channel * length, (channel + 1) * length), channel);
  context.close().catch(() => {});
  return buffer;
}

async function pdfTool(slug, files, input, options) {
  const pdfModule = await import("pdf-lib");
  const { PDFDocument, StandardFonts, rgb } = pdfModule;
  const pdfFiles = (Array.isArray(files) ? files : files ? [files] : []).filter(file => file.type === "application/pdf" || file.name?.toLowerCase().endsWith(".pdf"));
  if (slug === "images-to-pdf") {
    const inputFiles = (Array.isArray(files) ? files : files ? [files] : []).filter(Boolean);
    const imageFiles = inputFiles.filter(file => matchesFileAccept(file, "image/*"));
    const unsupportedFiles = inputFiles.filter(file => !matchesFileAccept(file, "image/*"));
    const labelFiles = list => list.slice(0, 3).map(file => `“${String(file.name || "unnamed file").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 100)}”`).join(", ");
    const moreFiles = list => list.length > 3 ? ` and ${list.length - 3} more` : "";
    if (!inputFiles.length) throw new Error("Choose one or more local image files first.");
    if (unsupportedFiles.length) throw new Error(`Unsupported file${unsupportedFiles.length === 1 ? "" : "s"}: ${labelFiles(unsupportedFiles)}${moreFiles(unsupportedFiles)}. Choose image files only.`);
    if (!imageFiles.length) throw new Error(`No supported image files were found among ${labelFiles(inputFiles)}. Choose a valid local image file.`);
    const document = await PDFDocument.create();
    for (const file of imageFiles.slice(0, 50)) {
      try {
        const imageBytes = await file.arrayBuffer();
        const declaredType = String(file.type || "").trim().toLowerCase();
        const extension = String(file.name || "").split(".").at(-1)?.toLowerCase() || "";
        const type = !declaredType || declaredType === "application/octet-stream"
          ? extension === "png" ? "image/png" : ["jpg", "jpeg"].includes(extension) ? "image/jpeg" : declaredType
          : declaredType;
        let embedded;
        try { embedded = type === "image/png" ? await document.embedPng(imageBytes) : ["image/jpeg", "image/jpg"].includes(type) ? await document.embedJpg(imageBytes) : null; } catch {}
        if (!embedded) {
          const converted = await imageFileBlob(file, "image/png");
          embedded = await document.embedPng(await converted.blob.arrayBuffer());
        }
        const scale = Math.min(595 / embedded.width, 842 / embedded.height);
        const page = document.addPage([Math.ceil(embedded.width * scale), Math.ceil(embedded.height * scale)]);
        page.drawImage(embedded, { x: 0, y: 0, width: embedded.width * scale, height: embedded.height * scale });
      } catch {
        throw new Error(`Could not process “${String(file.name || "unnamed image").slice(0, 100)}”. The file may be damaged or use a format this browser cannot decode. Try exporting it as PNG or JPEG and upload it again.`);
      }
    }
    const bytes = await document.save();
    return blobResult(new Blob([bytes], { type: "application/pdf" }), "images.pdf", "application/pdf", `Created a ${imageFiles.length}-page PDF.`, { previewType: "pdf" });
  }
  if (slug === "pdf-merger") {
    if (pdfFiles.length < 2) throw new Error("Choose at least two local PDF files, in the order they should be merged.");
    const merged = await PDFDocument.create();
    for (const file of pdfFiles.slice(0, 30)) {
      const source = await PDFDocument.load(await file.arrayBuffer());
      const pages = await merged.copyPages(source, source.getPageIndices());
      for (const page of pages) merged.addPage(page);
    }
    const bytes = await merged.save();
    return blobResult(new Blob([bytes], { type: "application/pdf" }), "merged.pdf", "application/pdf", `Merged ${pdfFiles.length} PDF files into ${merged.getPageCount()} pages.`, { previewType: "pdf" });
  }
  if (slug === "pdf-splitter") {
    const file = pdfFiles[0];
    if (!file) throw new Error("Choose a local PDF file first.");
    const source = await PDFDocument.load(await file.arrayBuffer());
    const pageNumbers = parsePageRanges(option(options, "pages", "1"), source.getPageCount());
    const output = await PDFDocument.create();
    const pages = await output.copyPages(source, pageNumbers);
    for (const page of pages) output.addPage(page);
    const bytes = await output.save();
    return blobResult(new Blob([bytes], { type: "application/pdf" }), `${filenameWithoutExtension(file.name)}-pages.pdf`, "application/pdf", `Extracted pages ${pageNumbers.map(index => index + 1).join(", ")}.`, { previewType: "pdf" });
  }
  throw new Error("This PDF operation is not supported.");
}

async function zipTool(file, input, options) {
  const { zipSync, unzipSync, strToU8, strFromU8 } = await import("fflate");
  const mode = option(options, "mode", "Create ZIP from JSON");
  if (mode === "Inspect/extract text ZIP") {
    if (!file) throw new Error("Choose a local ZIP archive first.");
    const archive = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const output = [];
    let total = 0;
    for (const [filename, bytes] of Object.entries(archive)) {
      const parts = filename.replaceAll("\\", "/").split("/");
      if (!filename || filename.startsWith("/") || parts.some(part => part === ".." || part === ".") || bytes.byteLength > 1_000_000) continue;
      let value;
      try { value = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { continue; }
      total += bytes.byteLength;
      if (total > 5_000_000) break;
      output.push({ filename: parts.join("/"), content: value });
    }
    return textResult(JSON.stringify(output, null, 2), `${filenameWithoutExtension(file.name)}-contents.json`, "application/json", { previewType: "text" });
  }
  let entries;
  try { entries = JSON.parse(String(input || "")); } catch { throw new Error("Enter a JSON object mapping relative filenames to text contents."); }
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) throw new Error("ZIP input must be a JSON object of file paths and text values.");
  const files = {};
  let total = 0;
  for (const [name, value] of Object.entries(entries).slice(0, 100)) {
    const path = String(name).replaceAll("\\", "/");
    if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) || path.split("/").some(part => !part || part === "." || part === "..")) throw new Error(`Unsafe archive path: ${name}`);
    if (typeof value !== "string") throw new Error(`File ${name} must have text contents.`);
    total += value.length;
    if (total > 5_000_000) throw new Error("ZIP text contents are limited to 5 MB.");
    files[path] = strToU8(value);
  }
  const archive = zipSync(files, { level: 6 });
  return blobResult(new Blob([archive], { type: "application/zip" }), "nish-devtools-archive.zip", "application/zip", `Packaged ${Object.keys(files).length} text files (${formatBytes(archive.byteLength)}).`);
}

function toDataUri(bytes, mediaType) {
  return `data:${mediaType};base64,${bytesToBase64(bytes)}`;
}

function base64DecodeText(bytes) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return ""; }
}

function ipToBinary(value) {
  const bytes = byteView(value);
  return [...bytes].map(byte => byte.toString(2).padStart(8, "0")).join(" ");
}

function parseIntegerBase(value, base) {
  let text = String(value || "").trim().replaceAll("_", "");
  let radix = base;
  if (!radix || radix === "Auto detect") {
    if (/^0x/i.test(text)) { radix = 16; text = text.slice(2); }
    else if (/^0b/i.test(text)) { radix = 2; text = text.slice(2); }
    else if (/^0o/i.test(text)) { radix = 8; text = text.slice(2); }
    else radix = 10;
  } else radix = ({ Decimal: 10, Hexadecimal: 16, Octal: 8, Binary: 2 })[radix] || Number(radix);
  if (!Number.isInteger(radix) || radix < 2 || radix > 36 || !/^[+-]?[0-9a-z]+$/i.test(text)) throw new Error("Enter a whole number using digits valid for the selected input base.");
  const sign = text.startsWith("-") ? -1n : 1n;
  const digits = text.replace(/^[+-]/, "").toLowerCase();
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  let valueBig = 0n;
  for (const digit of digits) {
    const numberValue = alphabet.indexOf(digit);
    if (numberValue < 0 || numberValue >= radix) throw new Error(`Digit ${digit} is invalid in base ${radix}.`);
    valueBig = valueBig * BigInt(radix) + BigInt(numberValue);
  }
  return valueBig * sign;
}

function decodeTextByEncoding(bytes) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("Decoded bytes are not valid UTF-8. Use the Base64 tool's binary download instead."); }
}

function safeSvgText(value) {
  return String(value).replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "").replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/\s+(?:href|xlink:href)\s*=\s*(["'])\s*(?:javascript:|https?:|data:)[\s\S]*?\1/gi, "");
}

export async function runNishDevTool(slug, input = "", files = [], options = {}) {
  if (EXTRA_NISH_DEVTOOL_SLUGS.has(slug)) {
    const { runExtraNishDevTool } = await import("./nish-devtools-extra.js");
    return runExtraNishDevTool(slug, input, files, options);
  }
  const fileList = (Array.isArray(files) ? files : files ? [files] : []).filter(Boolean);
  const file = fileList[0] || null;
  const source = await inputText(input, isTextFile(file) ? file : null);
  let result;
  switch (slug) {
    case "base64": {
      const mode = option(options, "mode", "Encode");
      if (mode === "Decode") {
        const decoded = base64ToBytes(source);
        const mediaType = decoded.mediaType === "application/octet-stream"
          ? String(option(options, "mimeType", "application/octet-stream"))
          : decoded.mediaType;
        const filename = cleanFilename(option(options, "filename", "decoded-file.bin"));
        const previewText = base64DecodeText(decoded.bytes);
        const blob = new Blob([decoded.bytes], { type: mediaType });
        return blobResult(blob, filename, mediaType, previewText, { previewType: mediaType.startsWith("image/") ? "image" : "text" });
      }
      const bytes = await inputBytes(input, file);
      const encoded = bytesToBase64(bytes);
      return textResult(encoded, `${file ? filenameWithoutExtension(file.name) : "encoded"}.base64.txt`, "text/plain;charset=utf-8");
    }
    case "url-encoder": {
      const mode = option(options, "mode", "Encode component");
      const output = mode === "Decode component" ? decodeURIComponent(source) : mode === "Encode full URL" ? encodeURI(source) : mode === "Decode full URL" ? decodeURI(source) : encodeURIComponent(source);
      return textResult(output, "url-converted.txt");
    }
    case "json-formatter": {
      let value;
      try { value = JSON.parse(source); } catch (error) { throw new Error(`Invalid JSON: ${error.message}`); }
      const mode = option(options, "mode", "Pretty print");
      const formatted = mode === "Validate only" ? "Valid JSON." : JSON.stringify(value, null, mode === "Minify" ? 0 : 2);
      return textResult(formatted, "formatted.json", "application/json");
    }
    case "jwt-decoder": {
      const token = source.trim().replace(/^Bearer\s+/i, "").split(".");
      if (token.length !== 3) throw new Error("A JWT must have three dot-separated sections.");
      const decodePart = value => JSON.parse(decodeTextByEncoding(base64ToBytes(value.replaceAll("-", "+").replaceAll("_", "/")).bytes));
      const decoded = { header: decodePart(token[0]), payload: decodePart(token[1]), signatureBytes: base64ToBytes(token[2]).bytes.length, verified: false };
      return textResult(JSON.stringify(decoded, null, 2), "jwt-decoded.json", "application/json");
    }
    case "hash-generator": {
      const bytes = await inputBytes(input, file);
      const algorithm = option(options, "algorithm", "SHA-256");
      const digest = algorithm === "MD5" ? md5Hex(bytes) : hex(new Uint8Array(await crypto.subtle.digest(algorithm, bytes)));
      return textResult(`${algorithm}: ${digest}\nInput size: ${formatBytes(bytes.length)}`, `${file ? filenameWithoutExtension(file.name) : "hash"}-${algorithm.toLowerCase()}.txt`);
    }
    case "uuid-generator": {
      const count = Math.max(1, Math.min(500, Number(option(options, "count", 10))));
      const mode = option(options, "mode", "UUID v4");
      const values = Array.from({ length: count }, () => mode === "NanoID" ? randomId(Number(option(options, "length", 21))) : crypto.randomUUID());
      return textResult(values.join("\n"), `${mode === "NanoID" ? "nanoid" : "uuid"}-list.txt`);
    }
    case "regex-tester": {
      const pattern = String(option(options, "pattern", "")); const flags = String(option(options, "flags", "g"));
      if (pattern.length > 500 || source.length > 100_000 || !/^[dgimsuvy]*$/.test(flags) || new Set(flags).size !== flags.length) throw new Error("Use a regular expression up to 500 characters, text under 100,000 characters, and unique JavaScript flags.");
      let expression; try { expression = new RegExp(pattern, flags.includes("g") || flags.includes("y") ? flags : `${flags}g`); } catch (error) { throw new Error(`Invalid regular expression: ${error.message}`); }
      const matches = []; let match;
      while ((match = expression.exec(source)) && matches.length < 1_000) { matches.push({ match: match[0], index: match.index, groups: match.slice(1), namedGroups: match.groups || undefined }); if (!match[0]) expression.lastIndex++; }
      return textResult(JSON.stringify({ count: matches.length, matches }, null, 2), "regex-matches.json", "application/json");
    }
    case "timestamp-converter": {
      const mode = option(options, "mode", "Timestamp to date");
      if (mode === "Date to timestamp") {
        const date = new Date(source); if (!Number.isFinite(date.getTime())) throw new Error("Enter a valid ISO date or browser-readable date.");
        return textResult(`Unix seconds: ${Math.floor(date.getTime() / 1000)}\nUnix milliseconds: ${date.getTime()}\nISO UTC: ${date.toISOString()}\nLocal: ${date.toLocaleString()}`, "timestamp.txt");
      }
      const numeric = Number(source.trim()); if (!Number.isFinite(numeric)) throw new Error("Enter a Unix timestamp in seconds or milliseconds.");
      const milliseconds = option(options, "unit", "Seconds") === "Milliseconds" ? numeric : numeric * 1000;
      const date = new Date(milliseconds); if (!Number.isFinite(date.getTime())) throw new Error("Timestamp is outside the supported date range.");
      return textResult(`ISO UTC: ${date.toISOString()}\nLocal: ${date.toLocaleString()}\nUnix seconds: ${Math.floor(milliseconds / 1000)}\nUnix milliseconds: ${milliseconds}`, "timestamp-date.txt");
    }
    case "html-entities": {
      const mode = option(options, "mode", "Encode");
      const output = mode === "Encode" ? source.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&#39;") : decodeHtmlEntities(source);
      return textResult(output, "html-entities.txt");
    }
    case "hex-ascii": {
      const mode = option(options, "mode", "Text to hex");
      if (mode === "Hex to text") return textResult(decodeTextByEncoding(Uint8Array.from((source.match(/[0-9a-f]{2}/gi) || []).map(pair => parseInt(pair, 16)))), "decoded-text.txt");
      if (mode === "Binary to text") {
        const chunks = source.trim().split(/\s+/); if (chunks.some(item => !/^[01]{8}$/.test(item))) throw new Error("Binary input should be groups of eight bits separated by spaces.");
        return textResult(decodeTextByEncoding(Uint8Array.from(chunks.map(item => parseInt(item, 2)))), "decoded-text.txt");
      }
      const bytes = encoder.encode(source);
      return textResult(mode === "Text to binary" ? ipToBinary(bytes) : hex(bytes), mode === "Text to binary" ? "text-binary.txt" : "text-hex.txt");
    }
    case "json-csv": {
      const mode = option(options, "mode", "JSON to CSV");
      const output = mode === "JSON to CSV" ? jsonToCsv(JSON.parse(source)) : JSON.stringify(csvToJson(source), null, 2);
      return textResult(output, mode === "JSON to CSV" ? "converted.csv" : "converted.json", mode === "JSON to CSV" ? "text/csv;charset=utf-8" : "application/json");
    }
    case "yaml-json": {
      const yamlModule = await import("js-yaml"); const yaml = yamlModule.default || yamlModule;
      const output = option(options, "mode", "YAML to JSON") === "YAML to JSON"
        ? JSON.stringify(yaml.load(source, { schema: yaml.JSON_SCHEMA, maxAliasCount: 50 }), null, 2)
        : yaml.dump(JSON.parse(source), { noRefs: true, lineWidth: 100, schema: yaml.JSON_SCHEMA });
      return textResult(output, option(options, "mode", "YAML to JSON") === "YAML to JSON" ? "converted.json" : "converted.yaml", option(options, "mode", "YAML to JSON") === "YAML to JSON" ? "application/json" : "text/yaml");
    }
    case "text-diff": return textResult(unifiedDiff(source, option(options, "compareText", "")), "text-diff.diff", "text/plain;charset=utf-8");
    case "password-generator": {
      const alphabet = `${option(options, "lowercase", true) === true || option(options, "lowercase", "true") === "true" ? "abcdefghijklmnopqrstuvwxyz" : ""}${option(options, "uppercase", true) === true || option(options, "uppercase", "true") === "true" ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ" : ""}${option(options, "digits", true) === true || option(options, "digits", "true") === "true" ? "0123456789" : ""}${option(options, "symbols", true) === true || option(options, "symbols", "true") === "true" ? "!@#$%^&*()-_=+[]{}:,.?" : ""}`;
      if (!alphabet) throw new Error("Choose at least one character set.");
      const length = Math.max(8, Math.min(256, Number(option(options, "length", 24))));
      const value = Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join("");
      return textResult(value, "generated-password.txt");
    }
    case "color-converter": {
      const rgb = colorChannels(source); const [h, s, l] = rgbToHsl(rgb);
      const hexCode = `#${rgb.map(value => value.toString(16).padStart(2, "0")).join("")}`;
      return textResult(`HEX: ${hexCode}\nRGB: rgb(${rgb.join(", ")})\nHSL: hsl(${h.toFixed(1)} ${s.toFixed(1)}% ${l.toFixed(1)}%)\nContrast on white: ${contrastRatio(rgb, [255, 255, 255]).toFixed(2)}:1\nContrast on black: ${contrastRatio(rgb, [0, 0, 0]).toFixed(2)}:1`, "color-conversion.txt");
    }
    case "image-base64": case "svg-optimizer": case "favicon-generator": case "color-palette": case "exif-remover": case "image-compressor": case "image-resizer": case "image-converter":
      result = await imageTools(slug, source, file, options); break;
    case "qr-generator": {
      if (!source.trim()) throw new Error("Enter text or a URL to encode.");
      const QRCode = (await import("qrcode")).default;
      const size = Math.max(128, Math.min(2048, Number(option(options, "size", 512))));
      if (option(options, "format", "PNG") === "SVG") {
        const svg = await QRCode.toString(source, { type: "svg", width: size, margin: 2, errorCorrectionLevel: "M" });
        return textResult(svg, "qr-code.svg", "image/svg+xml", { previewType: "image" });
      }
      const dataUrl = await QRCode.toDataURL(source, { width: size, margin: 2, errorCorrectionLevel: "M" });
      const blob = await (await fetch(dataUrl)).blob();
      return blobResult(blob, "qr-code.png", "image/png", `Encoded ${source.length} characters into a ${size}px QR code.`, { previewType: "image" });
    }
    case "markdown-preview": {
      const html = renderMarkdown(source);
      if (option(options, "mode", "Preview HTML") === "Plain text") return textResult(source, "markdown.txt");
      return textResult(html, "markdown-preview.html", "text/html", { previewHtml: html });
    }
    case "css-minifier": {
      const language = option(options, "language", "CSS"); const mode = option(options, "mode", "Minify");
      let output;
      if (mode === "Minify") output = language === "JavaScript"
        ? source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1").replace(/\s+/g, " ").replace(/\s*([{}();,:=+])\s*/g, "$1").trim()
        : source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").replace(/\s*([{}:;,>])\s*/g, "$1").replace(/;}/g, "}").trim();
      else output = source.replace(/\s*([{};])\s*/g, "$1\n").replace(/\s*:\s*/g, ": ").split("\n").map(line => line.trim()).filter(Boolean).map(line => line === "}" ? line : `  ${line}`).join("\n");
      return textResult(output, language === "CSS" ? "formatted.css" : "formatted.js", language === "CSS" ? "text/css" : "text/javascript");
    }
    case "sql-formatter": return textResult(formatSql(source, option(options, "mode", "Uppercase keywords") === "Uppercase keywords"), "formatted.sql", "application/sql");
    case "cron-parser": return textResult(cronDescription(source), "cron-explanation.txt");
    case "chmod-calculator": {
      const raw = source.trim(); let mode;
      if (/^[0-7]{3,4}$/.test(raw)) mode = parseInt(raw, 8);
      else if (/^[rwxst-]{9,10}$/.test(raw)) {
        const perms = raw.slice(-9); mode = 0;
        for (let index = 0; index < 9; index++) if (perms[index] !== "-") mode |= 1 << (8 - index);
      } else throw new Error("Enter a three/four-digit octal mode or nine-character symbolic permissions.");
      const bits = mode & 0o777; const symbolic = ["r", "w", "x", "r", "w", "x", "r", "w", "x"].map((char, index) => bits & (1 << (8 - index)) ? char : "-").join("");
      return textResult(`Octal: ${bits.toString(8).padStart(3, "0")}\nSymbolic: ${symbolic}\nCommand: chmod ${bits.toString(8).padStart(3, "0")} file\nOwner: read ${Boolean(bits & 0o400)}, write ${Boolean(bits & 0o200)}, execute ${Boolean(bits & 0o100)}\nGroup: read ${Boolean(bits & 0o040)}, write ${Boolean(bits & 0o020)}, execute ${Boolean(bits & 0o010)}\nOthers: read ${Boolean(bits & 0o004)}, write ${Boolean(bits & 0o002)}, execute ${Boolean(bits & 0o001)}`, "chmod-permissions.txt");
    }
    case "cidr-subnet": return textResult(cidrSummary(source), "cidr-subnet.txt");
    case "case-converter": return textResult(convertCase(source, option(options, "mode", "camelCase")), "converted-case.txt");
    case "word-counter": {
      const textValue = await inputText(input, isTextFile(file) ? file : null); const words = wordsOf(textValue); const characters = [...textValue].length; const graphemes = typeof Intl.Segmenter === "function" ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(textValue)].length : characters;
      const lines = textValue ? textValue.split(/\r\n|\n|\r/).length : 0; const bytes = encoder.encode(textValue).byteLength;
      return textResult(`Words: ${words.length}\nCharacters: ${characters}\nGrapheme clusters: ${graphemes}\nLines: ${lines}\nUTF-8 bytes: ${bytes} (${formatBytes(bytes)})`, "word-count.txt");
    }
    case "lorem-ipsum": {
      const count = Math.max(1, Math.min(500, Number(option(options, "count", 40)))); const unit = option(options, "unit", "Words");
      const dictionary = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure dolor reprehenderit voluptate velit esse cillum fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est laborum".split(" ");
      const sentences = []; for (let index = 0; index < count; index++) { const length = unit === "Words" ? 1 : unit === "Sentences" ? 12 : 28; const words = Array.from({ length }, (_, wordIndex) => dictionary[(index * 13 + wordIndex * 7) % dictionary.length]); const sentence = words.join(" "); sentences.push(index === 0 ? `${sentence[0].toUpperCase()}${sentence.slice(1)}.` : `${sentence}.`); }
      const output = unit === "Words" ? Array.from({ length: count }, (_, index) => dictionary[index % dictionary.length]).join(" ") : unit === "Sentences" ? sentences.join(" ") : sentences.join("\n\n");
      return textResult(output, "lorem-ipsum.txt");
    }
    case "number-base": {
      const value = parseIntegerBase(source, option(options, "fromBase", "Auto detect"));
      const baseName = option(options, "toBase", "Hexadecimal"); const base = ({ Decimal: 10, Hexadecimal: 16, Octal: 8, Binary: 2 })[baseName] || 10;
      const output = value.toString(base); const prefix = base === 16 ? "0x" : base === 8 ? "0o" : base === 2 ? "0b" : "";
      return textResult(`${prefix}${output}`, `base-${base}-value.txt`);
    }
    case "user-agent-parser": {
      const ua = source.trim() || globalThis.navigator?.userAgent || "Unknown browser";
      const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Unknown";
      const version = ua.match(browser === "Edge" ? /Edg\/([\d.]+)/ : browser === "Opera" ? /OPR\/([\d.]+)/ : browser === "Firefox" ? /Firefox\/([\d.]+)/ : browser === "Chrome" ? /Chrome\/([\d.]+)/ : /Version\/([\d.]+)/)?.[1] || "Unknown";
      const os = /Windows NT/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Unknown";
      const device = /Mobile|Android|iPhone/.test(ua) ? "Mobile" : /iPad|Tablet/.test(ua) ? "Tablet" : "Desktop or unknown";
      return textResult(JSON.stringify({ browser, version, os, device, userAgent: ua }, null, 2), "user-agent.json", "application/json");
    }
    case "rot13-cipher": {
      const mode = option(options, "mode", "ROT13");
      if (mode.startsWith("XOR")) {
        const key = String(option(options, "key", "nish")); if (!key) throw new Error("Enter a non-empty XOR key.");
        if (mode.includes("decode")) {
          const bytes = Uint8Array.from((source.match(/[0-9a-f]{2}/gi) || []).map(value => parseInt(value, 16)));
          const decoded = Uint8Array.from(bytes, (value, index) => value ^ encoder.encode(key)[index % encoder.encode(key).length]);
          return textResult(decodeTextByEncoding(decoded), "xor-decoded.txt");
        }
        const keys = encoder.encode(key); const coded = Uint8Array.from(encoder.encode(source), (value, index) => value ^ keys[index % keys.length]);
        return textResult(hex(coded), "xor-encoded.hex.txt");
      }
      const shift = mode === "ROT13" ? 13 : Number(option(options, "shift", 13));
      return textResult([...source].map(character => {
        const code = character.charCodeAt(0); const base = code >= 65 && code <= 90 ? 65 : code >= 97 && code <= 122 ? 97 : -1;
        return base < 0 ? character : String.fromCharCode(base + ((code - base + shift) % 26 + 26) % 26);
      }).join(""), "cipher-output.txt");
    }
    case "unit-converter":
      return textResult(unitConversion(source, options), "unit-conversion.txt");
    case "hash-generator": case "uuid-generator": case "regex-tester": case "timestamp-converter": case "html-entities": case "hex-ascii": case "json-csv": case "yaml-json": case "text-diff": case "password-generator": case "color-converter": case "qr-generator": case "markdown-preview": case "css-minifier": case "sql-formatter": case "cron-parser": case "chmod-calculator": case "cidr-subnet": case "case-converter": case "word-counter": case "lorem-ipsum": case "number-base": case "user-agent-parser": case "rot13-cipher":
      throw new Error("This tool did not produce an output.");
    case "video-fps": case "video-compressor": case "video-to-audio": case "video-trimmer": case "video-to-gif": case "audio-converter": case "audio-trimmer": {
      if (!file) throw new Error("Choose a local audio/video file first.");
      const media = await import("./nish-devtools-media.js");
      return media.runMediaTool(slug, file, options);
    }
    case "pdf-merger": case "pdf-splitter": case "images-to-pdf":
      return pdfTool(slug, fileList, source, options);
    case "zip-manager":
      return zipTool(file, source, options);
    default: throw new Error("Choose an available Nish DevTools tool.");
  }
}

function randomInt(maximum) {
  if (!globalThis.crypto?.getRandomValues || maximum < 1) throw new Error("Secure random numbers are not available in this browser.");
  const limit = Math.floor(0x100000000 / maximum) * maximum;
  const value = new Uint32Array(1); let random;
  do { crypto.getRandomValues(value); random = value[0]; } while (random >= limit);
  return random % maximum;
}

function randomId(length) {
  const alphabet = "_-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return Array.from({ length: Math.max(4, Math.min(128, length)) }, () => alphabet[randomInt(alphabet.length)]).join("");
}
