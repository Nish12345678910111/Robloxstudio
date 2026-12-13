import { EXTRA_NISH_DEVTOOLS } from "./nish-devtools-extra-catalog.js";
import { EXPANDED_NISH_DEVTOOL_SLUGS } from "./nish-devtools-expanded-catalog.js";
import { runExpandedNishDevTool } from "./nish-devtools-expanded-processor.js";

export const EXTRA_NISH_DEVTOOL_SLUGS = new Set([...EXTRA_NISH_DEVTOOLS.map(tool => tool.slug), ...EXPANDED_NISH_DEVTOOL_SLUGS]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const TEXT_FILE_EXTENSIONS = new Set(["txt", "md", "markdown", "json", "csv", "tsv", "js", "mjs", "cjs", "css", "html", "svg", "xml", "yaml", "yml", "toml", "sql", "sh", "lua", "luau", "py", "diff", "b64", "jwt", "srt", "vtt", "pem", "crt", "cer"]);
function isTextFile(file) {
  if (!file) return false;
  const extension = String(file.name || "").split(".").at(-1)?.toLowerCase() || "";
  return file.type?.startsWith("text/") || file.type === "application/json" || file.type === "application/xml" || TEXT_FILE_EXTENSIONS.has(extension);
}
const DATA_MAGIC = encoder.encode("NISHENC1\n");

function option(options, key, fallback) {
  const value = options?.[key];
  return value === undefined || value === null || value === "" ? fallback : value;
}

function cleanFilename(value, fallback = "download.txt") {
  const name = String(value || fallback).trim().split(/[\\/]/).filter(Boolean).at(-1) || fallback;
  return name.replace(/[\u0000-\u001f<>:"|?*]/g, "-").slice(0, 120) || fallback;
}

function baseName(value) { return String(value || "file").split(/[\\/]/).filter(Boolean).at(-1)?.replace(/\.[^.]*$/, "") || "file"; }
function hex(bytes) { return [...bytes].map(value => value.toString(16).padStart(2, "0")).join(""); }
function textResult(text, filename = "output.txt", mediaType = "text/plain;charset=utf-8", extra = {}) {
  const value = String(text ?? "");
  return { text: value, filename: cleanFilename(filename), mediaType, blob: new Blob([value], { type: mediaType }), ...extra };
}
function blobResult(blob, filename, mediaType = blob?.type || "application/octet-stream", text = "", extra = {}) {
  return { text: String(text || ""), filename: cleanFilename(filename), mediaType, blob, ...extra };
}
async function bytesOf(file, input = "") { return file?.arrayBuffer ? new Uint8Array(await file.arrayBuffer()) : encoder.encode(String(input)); }
async function textOf(file, input = "") { return file?.text ? file.text() : String(input ?? ""); }
function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  return btoa(binary);
}
function base64ToBytes(value) {
  const uri = String(value || "").trim().match(/^data:([^;,]+)?(?:;[^,]*)?;base64,([\s\S]*)$/i);
  const clean = (uri ? uri[2] : String(value || "")).replace(/\s+/g, "").replaceAll("-", "+").replaceAll("_", "/");
  if (!clean || !/^[\da-z+/]*={0,2}$/i.test(clean) || clean.length % 4 === 1) throw new Error("Enter a valid Base64 value or data URI.");
  const raw = atob(clean.padEnd(Math.ceil(clean.length / 4) * 4, "="));
  return { bytes: Uint8Array.from(raw, char => char.charCodeAt(0)), mediaType: uri?.[1] || "application/octet-stream" };
}
function dataUriToBytes(value) {
  const match = String(value || "").trim().match(/^data:([^,]*),(.*)$/is);
  if (!match) throw new Error("Enter a valid data URI that starts with data:.");
  const metadata = match[1].split(";"); const mediaType = (metadata[0] || "text/plain").toLowerCase();
  const content = match[2];
  if (metadata.slice(1).some(item => item.toLowerCase() === "base64")) return { ...base64ToBytes(content), mediaType };
  let decoded; try { decoded = decodeURIComponent(content); } catch { throw new Error("The data URI contains invalid percent-encoding."); }
  return { bytes: encoder.encode(decoded), mediaType };
}
function randomInt(max) {
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure browser randomness is not available.");
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const sample = new Uint32Array(1);
  do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
  return sample[0] % max;
}
function escapeHtml(value) { return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"); }
function randomBytes(length) { const result = new Uint8Array(length); crypto.getRandomValues(result); return result; }

const latinUpper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const latinLower = "abcdefghijklmnopqrstuvwxyz";
const latinDigits = "0123456789";
function rangeLetters(upperStart, lowerStart, digitStart = 0) {
  const map = new Map();
  if (upperStart) [...latinUpper].forEach((char, index) => map.set(char, String.fromCodePoint(upperStart + index)));
  if (lowerStart) [...latinLower].forEach((char, index) => map.set(char, String.fromCodePoint(lowerStart + index)));
  if (digitStart) [...latinDigits].forEach((char, index) => map.set(char, String.fromCodePoint(digitStart + index)));
  return map;
}
function alphabetMap(upper, lower, digitMap = {}) {
  const map = new Map(); const upperCharacters = [...upper]; const lowerCharacters = [...lower];
  [...latinUpper].forEach((char, index) => { if (upperCharacters[index]) map.set(char, upperCharacters[index]); });
  [...latinLower].forEach((char, index) => { if (lowerCharacters[index]) map.set(char, lowerCharacters[index]); });
  for (const [key, value] of Object.entries(digitMap)) map.set(key, value);
  return map;
}
function textMap(source, map) { return [...String(source || "")].map(char => map.get(char) ?? map.get(char.toUpperCase()) ?? char).join(""); }
function combiningMark(source, mark) { return [...String(source || "")].map(char => /\s/.test(char) ? char : `${char}${mark}`).join(""); }
const smallCapsMap = alphabetMap("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ");
const scriptMap = alphabetMap("𝒜ℬ𝒞𝒟ℰℱ𝒢ℋℐ𝒥𝒦ℒℳ𝒩𝒪𝒫𝒬ℛ𝒮𝒯𝒰𝒱𝒲𝒳𝒴𝒵", "𝒶𝒷𝒸𝒹ℯ𝒻ℊ𝒽𝒾𝒿𝓀𝓁𝓂𝓃ℴ𝓅𝓆𝓇𝓈𝓉𝓊𝓋𝓍𝓎𝓏");
const frakturMap = alphabetMap("𝔄𝔅ℭ𝔇𝔈𝔉𝔊ℌℑ𝔍𝔎𝔏𝔐𝔑𝔒𝔓𝔔ℜ𝔖𝔗𝔘𝔙𝔚𝔛𝔜ℨ", "𝔞𝔟𝔠𝔡𝔢𝔣𝔤𝔥𝔦𝔧𝔨𝔩𝔪𝔫𝔬𝔭𝔮𝔯𝔰𝔱𝔲𝔳𝔴𝔵𝔶𝔷");
const boldFrakturMap = alphabetMap("𝕬𝕭𝕮𝕯𝕰𝕱𝕲𝕳𝕴𝕵𝕶𝕷𝕸𝕹𝕺𝕻𝕼𝕽𝕾𝕿𝖀𝖁𝖂𝖃𝖄𝖅", "𝖆𝖇𝖈𝖉𝖊𝖋𝖌𝖍𝖎𝖏𝖐𝖑𝖒𝖓𝖔𝖕𝖖𝖗𝖘𝖙𝖚𝖛𝖜𝖝𝖞𝖟");
const doubleUpper = [...latinUpper].map((_, index) => String.fromCodePoint(({ 2: 0x2102, 7: 0x210d, 13: 0x2115, 15: 0x2119, 16: 0x211a, 17: 0x211d, 25: 0x2124 })[index] || 0x1d538 + index)).join("");
const doubleMap = alphabetMap(doubleUpper, [...latinLower].map((_, index) => String.fromCodePoint(0x1d552 + index)).join(""));
const circledDigits = { 0: "⓪", 1: "①", 2: "②", 3: "③", 4: "④", 5: "⑤", 6: "⑥", 7: "⑦", 8: "⑧", 9: "⑨" };
const circledMap = alphabetMap([...latinUpper].map((_, i) => String.fromCodePoint(0x24b6 + i)).join(""), [...latinLower].map((_, i) => String.fromCodePoint(0x24d0 + i)).join(""), circledDigits);
const negativeCircledMap = alphabetMap([...latinUpper].map((_, i) => String.fromCodePoint(0x1f150 + i)).join(""), [...latinLower].map((_, i) => String.fromCodePoint(0x24d0 + i)).join(""), { ...circledDigits, 0: "⓿", 1: "➊", 2: "➋", 3: "➌", 4: "➍", 5: "➎", 6: "➏", 7: "➐", 8: "➑", 9: "➒" });
const squaredMap = alphabetMap([...latinUpper].map((_, i) => String.fromCodePoint(0x1f130 + i)).join(""), [...latinLower].map((_, i) => String.fromCodePoint(0x1f130 + i)).join(""));
const negativeSquaredMap = alphabetMap([...latinUpper].map((_, i) => String.fromCodePoint(0x1f170 + i)).join(""), [...latinLower].map((_, i) => String.fromCodePoint(0x1f170 + i)).join(""));
const parenthesizedMap = alphabetMap([...latinUpper].map((_, i) => String.fromCodePoint(0x1f110 + i)).join(""), [...latinLower].map((_, i) => String.fromCodePoint(0x249c + i)).join(""));
const fullwidthMap = alphabetMap([...latinUpper].map((_, i) => String.fromCodePoint(0xff21 + i)).join(""), [...latinLower].map((_, i) => String.fromCodePoint(0xff41 + i)).join(""), Object.fromEntries([...latinDigits].map((char, i) => [char, String.fromCodePoint(0xff10 + i)])));
const monospaceMap = rangeLetters(0x1d670, 0x1d68a, 0x1d7f6);
const boldMap = rangeLetters(0x1d400, 0x1d41a, 0x1d7ce);
const italicMap = rangeLetters(0x1d434, 0x1d44e);
italicMap.set("h", "ℎ");
const boldItalicMap = rangeLetters(0x1d468, 0x1d482);
const sansMap = rangeLetters(0x1d5a0, 0x1d5ba);
const sansBoldMap = rangeLetters(0x1d5d4, 0x1d5ee, 0x1d7ec);
const sansItalicMap = rangeLetters(0x1d608, 0x1d622);
const sansBoldItalicMap = rangeLetters(0x1d63c, 0x1d656);
const supMap = new Map(Object.entries({ a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ", h: "ʰ", i: "ⁱ", j: "ʲ", k: "ᵏ", l: "ˡ", m: "ᵐ", n: "ⁿ", o: "ᵒ", p: "ᵖ", r: "ʳ", s: "ˢ", t: "ᵗ", u: "ᵘ", v: "ᵛ", w: "ʷ", x: "ˣ", y: "ʸ", z: "ᶻ", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾" }));
const subMap = new Map(Object.entries({ a: "ₐ", e: "ₑ", h: "ₕ", i: "ᵢ", j: "ⱼ", k: "ₖ", l: "ₗ", m: "ₘ", n: "ₙ", o: "ₒ", p: "ₚ", r: "ᵣ", s: "ₛ", t: "ₜ", u: "ᵤ", v: "ᵥ", x: "ₓ", 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎" }));
const styles = [
  ["Bold", boldMap, "Classic"], ["Italic", italicMap, "Classic"], ["Bold italic", boldItalicMap, "Classic"],
  ["Script", scriptMap, "Classic"], ["Bold script", alphabetMap("𝓐𝓑𝓒𝓓𝓔𝓕𝓖𝓗𝓘𝓙𝓚𝓛𝓜𝓝𝓞𝓟𝓠𝓡𝓢𝓣𝓤𝓥𝓦𝓧𝓨𝓩", "𝓪𝓫𝓬𝓭𝓮𝓯𝓰𝓱𝓲𝓳𝓴𝓵𝓶𝓷𝓸𝓹𝓺𝓻𝓼𝓽𝓾𝓿𝔀𝔁𝔂𝔃"), "Classic"],
  ["Gothic / Fraktur", frakturMap, "Classic"], ["Bold Fraktur", boldFrakturMap, "Classic"], ["Double-struck outline", doubleMap, "Outline & bubbles"],
  ["Sans serif", sansMap, "Classic"], ["Sans bold", sansBoldMap, "Classic"], ["Sans italic", sansItalicMap, "Classic"], ["Sans bold italic", sansBoldItalicMap, "Classic"],
  ["Monospace", monospaceMap, "Classic"], ["Circled", circledMap, "Outline & bubbles"], ["Negative circled", negativeCircledMap, "Outline & bubbles"],
  ["Squared", squaredMap, "Outline & bubbles"], ["Negative squared", negativeSquaredMap, "Outline & bubbles"], ["Parenthesized", parenthesizedMap, "Outline & bubbles"],
  ["Small caps", smallCapsMap, "Decorative"], ["Full-width", fullwidthMap, "Decorative"], ["Superscript", supMap, "Decorative"], ["Subscript", subMap, "Decorative"],
  ["Underline", null, "Decorative"], ["Double underline", null, "Decorative"], ["Strike-through", null, "Decorative"], ["Slash-through", null, "Decorative"],
  ["Dot above", null, "Decorative"], ["Tilde above", null, "Decorative"], ["Wave underline", null, "Decorative"], ["Zalgo light", null, "Decorative"],
  ["Star frame", null, "Decorative"], ["Bracket frame", null, "Decorative"], ["Regional letter flags", null, "Decorative"],
];
function convertFancy(source, styleName) {
  if (styleName === "Underline") return combiningMark(source, "\u0332");
  if (styleName === "Double underline") return combiningMark(source, "\u0333");
  if (/^strike(?:-through| through)$/i.test(styleName)) return combiningMark(source, "\u0336");
  if (/^slash(?:-through| through)$/i.test(styleName)) return combiningMark(source, "\u0338");
  if (styleName === "Dot above") return combiningMark(source, "\u0307");
  if (styleName === "Tilde above") return combiningMark(source, "\u0303");
  if (styleName === "Wave underline") return combiningMark(source, "\u0342");
  if (styleName === "Zalgo light") return [...source].map(char => /\s/.test(char) ? char : `${char}\u0301`).join("");
  if (styleName === "Star frame") return `✦ ${source} ✦`;
  if (styleName === "Bracket frame") return `【 ${source} 】`;
  if (styleName === "Regional letter flags") return [...source.toUpperCase()].map(char => char >= "A" && char <= "Z" ? String.fromCodePoint(0x1f1e6 + char.charCodeAt(0) - 65) : char).join("");
  return textMap(source, styles.find(item => item[0] === styleName)?.[1] || new Map());
}
function fancyResult(source, options, only = "") {
  if (!String(source || "").trim()) throw new Error("Type a word or phrase first.");
  if (String(source).length > 4_000) throw new Error("For a quick preview, keep the text under 4,000 characters.");
  const group = only || String(option(options, "styleGroup", "All styles"));
  const available = styles.filter(([name, , bucket]) => group === "All styles" || bucket === group || name.toLowerCase().includes(group.toLowerCase()));
  const styleResults = available.map(([name]) => ({ name, value: convertFancy(source, name) }));
  const text = styleResults.map(item => `${item.name}\n${item.value}`).join("\n\n");
  return textResult(text, "fancy-text-styles.txt", "text/plain;charset=utf-8", { styleResults });
}

function percent(value, fallback = 0) { const number = Number(value); return Math.max(0, Math.min(100, Number.isFinite(number) ? number : fallback)); }
function safeColor(value) { return /^#[\da-f]{3,8}$/i.test(String(value || "")) ? value : "#111111"; }
async function loadImage(file) {
  if (!file) throw new Error("Choose a local image file first.");
  if (typeof createImageBitmap === "function") return createImageBitmap(file);
  const url = URL.createObjectURL(file);
  try { return await new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("This image could not be opened.")); image.src = url; }); }
  finally { URL.revokeObjectURL(url); }
}
function drawCanvas(image, width = image.width || image.naturalWidth, height = image.height || image.naturalHeight) {
  const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d", { willReadFrequently: true }); if (!context) throw new Error("Canvas is unavailable in this browser.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height); return { canvas, context };
}
function canvasBlob(canvas, type = "image/png", quality) { return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("The image could not be saved.")), type, quality)); }
async function imageOutput(file, filename, draw, type = "image/png") {
  const image = await loadImage(file);
  const { canvas, context } = drawCanvas(image);
  try { await draw({ image, canvas, context }); }
  finally { image.close?.(); }
  const blob = await canvasBlob(canvas, type, type === "image/jpeg" ? 0.92 : undefined);
  return blobResult(blob, filename, type, `${canvas.width} × ${canvas.height}px · ${file.size.toLocaleString()} bytes → ${blob.size.toLocaleString()} bytes`, { previewType: "image" });
}
function zipTextFiles(entries, filename) {
  return import("fflate").then(({ zipSync, strToU8 }) => {
    const archive = Object.fromEntries(entries.map(([name, value]) => [name, value instanceof Uint8Array ? value : strToU8(value)]));
    const zipped = zipSync(archive, { level: 6 });
    return blobResult(new Blob([zipped], { type: "application/zip" }), filename, "application/zip", `Created ${entries.length} local file${entries.length === 1 ? "" : "s"}.`, { previewType: "text" });
  });
}

function parseDelimited(source, delimiter) {
  const text = String(source || "").replace(/^\uFEFF/, ""); const rows = []; let row = []; let cell = ""; let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === delimiter) { row.push(cell); cell = ""; }
    else if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      row.push(cell); rows.push(row); row = []; cell = "";
      if (rows.length > 50_000) throw new Error("Table contains too many rows to edit in this browser.");
    } else cell += char;
  }
  if (quoted) throw new Error("Table ends inside a quoted cell.");
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function csvCell(value) { const text = String(value ?? ""); return /[\",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; }

function parseSubtitles(source) {
  return String(source || "").replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n");
}
function shiftSubtitleTime(line, offset) {
  const pattern = /(\d{2}:\d{2}:\d{2})[,.](\d{3})/g;
  return line.replace(pattern, (raw, clock, millis) => {
    const [hours, minutes, seconds] = clock.split(":").map(Number);
    const next = Math.max(0, ((hours * 3600 + minutes * 60 + seconds) * 1000 + Number(millis)) + offset);
    const h = Math.floor(next / 3_600_000); const m = Math.floor((next % 3_600_000) / 60_000); const s = Math.floor((next % 60_000) / 1000); const ms = next % 1000;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${raw.includes(",") ? "," : "."}${String(ms).padStart(3, "0")}`;
  });
}
function formatSubtitle(source, format, offset) {
  const lines = parseSubtitles(source).map(line => shiftSubtitleTime(line, offset));
  let body = lines.join("\n").replace(/^WEBVTT\n?/, "").replace(/^\d+\n(?=\d{2}:\d{2}:\d{2})/gm, "").trim();
  body = body.replace(/(\d{2}:\d{2}:\d{2}),(?=\d{3})/g, "$1.");
  if (format === "SRT") { const cues = body.split(/\n\s*\n/).filter(Boolean); body = cues.map((cue, index) => `${index + 1}\n${cue.replace(/(\d{2}:\d{2}:\d{2})\.(\d{3})/g, "$1,$2")}`).join("\n\n"); return body + "\n"; }
  return `WEBVTT\n\n${body}\n`;
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function decodeBase32(value) {
  const cleaned = String(value || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  if (cleaned.length < 8) throw new Error("Enter a Base32 secret with at least 8 characters.");
  let buffer = 0; let bits = 0; const bytes = [];
  for (const char of cleaned) { const digit = BASE32_ALPHABET.indexOf(char); if (digit < 0) continue; buffer = (buffer << 5) | digit; bits += 5; if (bits >= 8) { bytes.push((buffer >>> (bits - 8)) & 255); bits -= 8; } }
  return Uint8Array.from(bytes);
}
async function totpCode(secret, digits = 6, period = 30, timestamp = Date.now()) {
  const keyBytes = decodeBase32(secret); const counter = BigInt(Math.floor(timestamp / 1000 / period));
  const message = new Uint8Array(8); new DataView(message.buffer).setBigUint64(0, counter, false);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  const offset = signature.at(-1) & 15;
  const binary = ((signature[offset] & 0x7f) << 24) | (signature[offset + 1] << 16) | (signature[offset + 2] << 8) | signature[offset + 3];
  const code = String(binary % (10 ** digits)).padStart(digits, "0");
  return { code, secondsRemaining: period - Math.floor((timestamp / 1000) % period) };
}

function utcFromZone(dateText, timeText, timeZone) {
  if (!/^\d{4}-\d\d-\d\d$/.test(dateText) || !/^\d\d:\d\d$/.test(timeText)) throw new Error("Enter a date as YYYY-MM-DD and a time as HH:MM.");
  const [year, month, day] = dateText.split("-").map(Number); const [hour, minute] = timeText.split(":").map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) throw new Error("Choose a valid date and time.");
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let estimate = target;
  for (let step = 0; step < 4; step++) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(estimate));
    const part = name => Number(parts.find(item => item.type === name)?.value);
    const represented = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
    estimate += target - represented;
  }
  return new Date(estimate);
}
function formatInZone(date, timeZone) { return new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" }).format(date); }

function parseLuaTable(source) {
  const input = String(source || "").replace(/^\s*(?:return\s+)?/, "");
  const start = input.indexOf("{"); if (start < 0) throw new Error("Paste a Lua table literal such as { name = 'Nish', active = true }.");
  const tokens = []; const re = /\s*(--[^\n]*|\[\[([\s\S]*?)\]\]|\[(?:=*)\[[\s\S]*?\](?:=*)\]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[A-Za-z_][\w]*|==|~=|<=|>=|[{}\[\]=,;])/gy;
  let cursor = start;
  while (cursor < input.length) {
    re.lastIndex = cursor; const match = re.exec(input);
    if (!match) { if (!input.slice(cursor).trim()) break; throw new Error(`Unsupported Lua table syntax near: ${input.slice(cursor, cursor + 18)}`); }
    cursor = re.lastIndex; if (match[1].startsWith("--")) continue; tokens.push(match[1]);
    if (tokens.length > 20_000) throw new Error("Lua table contains too many values.");
  }
  let index = 0;
  const peek = () => tokens[index]; const take = () => tokens[index++];
  const parseValue = depth => {
    if (depth > 40) throw new Error("Lua table is nested too deeply.");
    const token = take();
    if (token === "{") {
      const array = []; const object = Object.create(null); let keyed = false; let autoKey = 1;
      while (peek() !== "}") {
        if (index >= tokens.length) throw new Error("Lua table ended before its closing brace.");
        let key; let value;
        if (peek() === "[") { take(); key = parseValue(depth + 1); if (take() !== "]" || take() !== "=") throw new Error("Use [key] = value for a bracketed Lua table key."); value = parseValue(depth + 1); keyed = true; }
        else if (/^[A-Za-z_]\w*$/.test(peek() || "") && tokens[index + 1] === "=") { key = take(); take(); value = parseValue(depth + 1); keyed = true; }
        else { value = parseValue(depth + 1); key = autoKey++; }
        if (keyed || typeof key !== "number") object[String(key)] = value; else array.push(value);
        if (peek() === "," || peek() === ";") take(); else if (peek() !== "}") throw new Error("Separate Lua table values with commas.");
      }
      take();
      if (!keyed) return array;
      for (let position = 0; position < array.length; position++) object[String(position + 1)] = array[position];
      return object;
    }
    if (token === "nil") return null;
    if (token === "true") return true;
    if (token === "false") return false;
    if (token?.startsWith("\"")) { try { return JSON.parse(token); } catch { throw new Error("Lua string contains an unsupported escape."); } }
    if (token?.startsWith("'")) return token.slice(1, -1).replace(/\\([\\'"nrt])/g, (_, char) => ({ n: "\n", r: "\r", t: "\t" }[char] || char));
    if (/^-?\d/.test(token || "")) { const number = Number(token); if (!Number.isFinite(number)) throw new Error("Lua number is outside the supported range."); return number; }
    throw new Error(`Unsupported Lua value: ${token || "end of input"}`);
  };
  return parseValue(0);
}
function toLua(value, indent = 0) {
  if (value === null) return "nil";
  if (typeof value === "string") return `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\n", "\\n")}'`;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const pad = "  ".repeat(indent); const childPad = "  ".repeat(indent + 1);
  if (Array.isArray(value)) return `{\n${value.map(item => `${childPad}${toLua(item, indent + 1)},`).join("\n")}\n${pad}}`;
  if (value && typeof value === "object") return `{\n${Object.entries(value).map(([key, item]) => `${childPad}${/^[A-Za-z_]\w*$/.test(key) ? key : `[${toLua(key)}]`} = ${toLua(item, indent + 1)},`).join("\n")}\n${pad}}`;
  throw new Error("This JSON value cannot be represented in Lua.");
}

function derNode(bytes, offset) {
  if (offset >= bytes.length) throw new Error("Certificate ended unexpectedly.");
  const tag = bytes[offset++]; let length = bytes[offset++];
  if (length & 0x80) { const count = length & 0x7f; if (!count || count > 4 || offset + count > bytes.length) throw new Error("Certificate contains an invalid length."); length = 0; for (let i = 0; i < count; i++) length = length * 256 + bytes[offset++]; }
  const start = offset; const end = start + length; if (end > bytes.length) throw new Error("Certificate data is truncated.");
  return { tag, start, end, next: end, bytes };
}
function derChildren(node) { const children = []; let offset = node.start; while (offset < node.end) { const child = derNode(node.bytes, offset); children.push(child); offset = child.next; } return children; }
function derOid(node) {
  const bytes = node.bytes.subarray(node.start, node.end); if (!bytes.length) return "";
  const values = [Math.min(2, Math.floor(bytes[0] / 40)), bytes[0] - Math.min(2, Math.floor(bytes[0] / 40)) * 40];
  let current = 0; for (let i = 1; i < bytes.length; i++) { current = (current << 7) | (bytes[i] & 0x7f); if (!(bytes[i] & 0x80)) { values.push(current); current = 0; } }
  return values.join(".");
}
function derText(node) {
  const bytes = node.bytes.subarray(node.start, node.end);
  if (node.tag === 0x1e) { const text = []; for (let i = 0; i + 1 < bytes.length; i += 2) text.push(String.fromCharCode((bytes[i] << 8) | bytes[i + 1])); return text.join(""); }
  return new TextDecoder(node.tag === 0x0c ? "utf-8" : "latin1").decode(bytes);
}
function nameFields(node) {
  const labels = { "2.5.4.3": "commonName", "2.5.4.6": "countryName", "2.5.4.7": "localityName", "2.5.4.8": "stateOrProvinceName", "2.5.4.10": "organizationName", "2.5.4.11": "organizationalUnitName" };
  const output = {};
  for (const set of derChildren(node)) for (const sequence of derChildren(set)) {
    const [oid, value] = derChildren(sequence); const name = labels[derOid(oid)] || derOid(oid);
    output[name] = derText(value);
  }
  return output;
}
function parseCertificate(bytes) {
  const root = derNode(bytes, 0); const cert = derChildren(root); const tbs = derChildren(cert[0]);
  let i = tbs[0]?.tag === 0xa0 ? 1 : 0;
  const serial = tbs[i++]; i++; const issuer = tbs[i++]; const validity = derChildren(tbs[i++]); const subject = tbs[i++];
  const times = validity.map(node => derText(node));
  const extensionsNode = tbs.find(node => node.tag === 0xa3); const sans = [];
  if (extensionsNode) {
    const extensionList = derChildren(derChildren(extensionsNode)[0]);
    for (const extension of extensionList) {
      const parts = derChildren(extension); if (derOid(parts[0]) !== "2.5.29.17") continue;
      const sequence = derNode(bytes.subarray(parts.at(-1).start, parts.at(-1).end), 0);
      for (const generalName of derChildren(sequence)) if (generalName.tag === 0x82) sans.push(new TextDecoder().decode(bytes.subarray(generalName.start, generalName.end)));
    }
  }
  return { serialNumber: hex(bytes.subarray(serial.start, serial.end)), issuer: nameFields(issuer), subject: nameFields(subject), notBefore: times[0] || "", notAfter: times[1] || "", subjectAltNames: sans };
}
function pemBytes(source) {
  const text = String(source || ""); const match = text.match(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/);
  if (!match) return Uint8Array.from(text.match(/[\da-f]{2}/gi) || [], pair => parseInt(pair, 16));
  return base64ToBytes(match[1]).bytes;
}
function derBase64(bytes) { return bytesToBase64(bytes); }
function pemBlock(label, bytes) { const value = derBase64(bytes); return `-----BEGIN ${label}-----\n${value.match(/.{1,64}/g).join("\n")}\n-----END ${label}-----`; }
function sshString(bytes) { const result = new Uint8Array(4 + bytes.length); new DataView(result.buffer).setUint32(0, bytes.length, false); result.set(bytes, 4); return result; }
function concatBytes(...parts) { const total = parts.reduce((sum, item) => sum + item.length, 0); const result = new Uint8Array(total); let offset = 0; for (const item of parts) { result.set(item, offset); offset += item.length; } return result; }
function mpint(bytes) { let value = bytes; while (value.length > 1 && value[0] === 0) value = value.subarray(1); if (value[0] & 0x80) value = concatBytes(Uint8Array.of(0), value); return sshString(value); }

async function encryptFile(file, options) {
  const password = String(option(options, "password", "")); if (password.length < 8) throw new Error("Choose a password with at least 8 characters.");
  const input = await bytesOf(file); const salt = randomBytes(16); const iv = randomBytes(12); const iterations = Math.max(100_000, Math.min(600_000, Number(option(options, "iterations", 210_000)) || 210_000));
  const material = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, input));
  const metadata = encoder.encode(JSON.stringify({ v: 1, filename: cleanFilename(file?.name || "encrypted.bin"), mediaType: file?.type || "application/octet-stream", iterations, salt: bytesToBase64(salt), iv: bytesToBase64(iv) }) + "\n");
  const payload = concatBytes(DATA_MAGIC, metadata, encrypted);
  const name = `${baseName(file?.name || "file")}.nishenc`;
  return blobResult(new Blob([payload], { type: "application/octet-stream" }), name, "application/octet-stream", `Encrypted locally with AES-256-GCM · ${input.length.toLocaleString()} bytes.`);
}
async function decryptFile(file, options) {
  if (!file) throw new Error("Choose the .nishenc file you want to decrypt.");
  const password = String(option(options, "password", "")); if (!password) throw new Error("Enter the password used to encrypt this file.");
  const bytes = await bytesOf(file); if (decoder.decode(bytes.subarray(0, DATA_MAGIC.length)) !== decoder.decode(DATA_MAGIC)) throw new Error("This file is not a Nish encrypted file.");
  const metaEnd = bytes.indexOf(10, DATA_MAGIC.length); if (metaEnd < 0 || metaEnd - DATA_MAGIC.length > 4_096) throw new Error("Encrypted file information is missing.");
  let metadata; try { metadata = JSON.parse(decoder.decode(bytes.subarray(DATA_MAGIC.length, metaEnd))); } catch { throw new Error("Encrypted file information is damaged."); }
  const salt = base64ToBytes(metadata.salt).bytes; const iv = base64ToBytes(metadata.iv).bytes;
  const material = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: metadata.iterations, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  try {
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, bytes.subarray(metaEnd + 1)));
    return blobResult(new Blob([plain], { type: metadata.mediaType || "application/octet-stream" }), cleanFilename(metadata.filename || "decrypted-file.bin"), metadata.mediaType || "application/octet-stream", `Decrypted locally · ${plain.length.toLocaleString()} bytes.`, { previewType: metadata.mediaType?.startsWith("image/") ? "image" : undefined });
  } catch { throw new Error("That password did not unlock the file, or the encrypted data is damaged."); }
}

async function generateSshKey(options) {
  if (!crypto?.subtle) throw new Error("Secure key generation is not available in this browser.");
  const algorithm = String(option(options, "algorithm", "Ed25519")); const comment = String(option(options, "comment", "nish-devtools")).replace(/[\r\n\s]+/g, " ").slice(0, 120);
  let keyPair; let privateDer; let keyType; let publicBlob;
  if (algorithm === "Ed25519") {
    try { keyPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); }
    catch { throw new Error("Ed25519 keys are not supported by this browser. Try RSA instead."); }
    privateDer = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
    const rawPublic = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
    keyType = "ssh-ed25519"; publicBlob = concatBytes(sshString(encoder.encode(keyType)), sshString(rawPublic));
  } else {
    const bits = Number(option(options, "rsaBits", 2048));
    keyPair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: bits, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" }, true, ["sign", "verify"]);
    privateDer = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
    const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
    const n = base64ToBytes(`data:application/octet-stream;base64,${jwk.n.replaceAll("-", "+").replaceAll("_", "/")}`).bytes;
    const e = base64ToBytes(`data:application/octet-stream;base64,${jwk.e.replaceAll("-", "+").replaceAll("_", "/")}`).bytes;
    keyType = "ssh-rsa"; publicBlob = concatBytes(sshString(encoder.encode(keyType)), mpint(e), mpint(n));
  }
  const publicLine = `${keyType} ${bytesToBase64(publicBlob)}${comment ? ` ${comment}` : ""}`;
  const privatePem = pemBlock("PRIVATE KEY", privateDer);
  const output = `Public key (OpenSSH):\n${publicLine}\n\nPrivate key (PKCS#8 PEM; keep secret):\n${privatePem}\n`;
  return textResult(output, "id_nish_devtools_keypair.txt", "text/plain;charset=utf-8", { previewType: "text" });
}

function bannerText(source) {
  const rows = ["", "", "", "", ""];
  const patterns = {
    A: [" █ ", "█ █", "███", "█ █", "█ █"], B: ["██ ", "█ █", "██ ", "█ █", "██ "], C: [" ██", "█  ", "█  ", "█  ", " ██"], D: ["██ ", "█ █", "█ █", "█ █", "██ "], E: ["███", "█  ", "██ ", "█  ", "███"], F: ["███", "█  ", "██ ", "█  ", "█  "], G: [" ██", "█  ", "█ █", "█ █", " ██"], H: ["█ █", "█ █", "███", "█ █", "█ █"], I: ["███", " █ ", " █ ", " █ ", "███"], J: ["  █", "  █", "  █", "█ █", "██ "], K: ["█ █", "█ █", "██ ", "█ █", "█ █"], L: ["█  ", "█  ", "█  ", "█  ", "███"], M: ["█   █", "██ ██", "█ █ █", "█   █", "█   █"], N: ["█  █", "██ █", "█ ██", "█  █", "█  █"], O: [" █ ", "█ █", "█ █", "█ █", " █ "], P: ["██ ", "█ █", "██ ", "█  ", "█  "], Q: [" █ ", "█ █", "█ █", " ██", "  ▜"], R: ["██ ", "█ █", "██ ", "█ █", "█ █"], S: [" ██", "█  ", " █ ", "  █", "██ "], T: ["███", " █ ", " █ ", " █ ", " █ "], U: ["█ █", "█ █", "█ █", "█ █", "███"], V: ["█ █", "█ █", "█ █", "█ █", " █ "], W: ["█   █", "█   █", "█ █ █", "██ ██", "█   █"], X: ["█ █", "█ █", " █ ", "█ █", "█ █"], Y: ["█ █", "█ █", " █ ", " █ ", " █ "], Z: ["███", "  █", " █ ", "█  ", "███"], " ": ["   ", "   ", "   ", "   ", "   "], "!": [" █ ", " █ ", " █ ", "   ", " █ "], "?": ["██ ", "  █", " █ ", "   ", " █ "]
  };
  const characters = [...String(source || "").toUpperCase()]; if (characters.length > 24) throw new Error("Use 24 characters or fewer for a readable banner.");
  const built = Array.from({ length: 5 }, (_, row) => characters.map(char => patterns[char] || patterns[" "]).map(pattern => pattern[row]).join(" ").replace(/\s+$/, ""));
  return built.join("\n");
}

async function imageExtras(slug, input, files, options) {
  const file = files[0];
  if (!file) throw new Error("Choose a local image file first.");
  const name = baseName(file.name || "image");
  if (slug === "image-blur-censor") return imageOutput(file, `${name}-censored.png`, async ({ context, canvas }) => {
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height); const data = pixels.data;
    const x = Math.floor(canvas.width * percent(option(options, "x", 25)) / 100); const y = Math.floor(canvas.height * percent(option(options, "y", 25)) / 100);
    const w = Math.max(1, Math.floor(canvas.width * percent(option(options, "width", 40)) / 100)); const h = Math.max(1, Math.floor(canvas.height * percent(option(options, "height", 20)) / 100));
    const right = Math.min(canvas.width, x + w); const bottom = Math.min(canvas.height, y + h); const effect = option(options, "effect", "Blur");
    if (effect === "Solid color") { context.fillStyle = safeColor(option(options, "color", "#111111")); context.fillRect(x, y, right - x, bottom - y); return; }
    const block = effect === "Pixelate" ? 12 : 5; const original = new Uint8ClampedArray(data);
    for (let py = y; py < bottom; py += block) for (let px = x; px < right; px += block) {
      const endX = Math.min(right, px + block); const endY = Math.min(bottom, py + block); let r = 0, g = 0, b = 0, a = 0, count = 0;
      for (let sy = py; sy < endY; sy += 2) for (let sx = px; sx < endX; sx += 2) { const offset = (sy * canvas.width + sx) * 4; r += original[offset]; g += original[offset + 1]; b += original[offset + 2]; a += original[offset + 3]; count++; }
      const color = count ? [r / count, g / count, b / count, a / count] : [0, 0, 0, 255];
      for (let sy = py; sy < endY; sy++) for (let sx = px; sx < endX; sx++) { const offset = (sy * canvas.width + sx) * 4; data.set(color, offset); }
    }
    context.putImageData(pixels, 0, 0);
  });
  if (slug === "image-watermark" || slug === "meme-generator") return imageOutput(file, `${name}-${slug === "meme-generator" ? "meme" : "watermarked"}.png`, async ({ context, canvas }) => {
    const size = Number(option(options, "fontSize", Math.max(18, canvas.width * 0.05)));
    const text = slug === "meme-generator" ? [[option(options, "topText", ""), "top"], [option(options, "bottomText", ""), "bottom"]] : [[option(options, "watermark", "Nish DevTools"), String(option(options, "position", "Bottom right")).toLowerCase()]];
    context.save(); context.font = `900 ${Math.max(12, Math.min(120, size))}px Impact, Arial, sans-serif`; context.textAlign = "center"; context.lineJoin = "round";
    for (const [raw, position] of text) {
      const value = String(raw || "").slice(0, 120); if (!value) continue;
      const y = position === "top" ? size * 1.3 : position === "bottom" ? canvas.height - size * 0.5 : position.includes("top") ? size * 1.4 : position === "center" ? canvas.height / 2 : canvas.height - size * 0.7;
      const x = position.includes("left") ? canvas.width * 0.3 : position.includes("right") ? canvas.width * 0.7 : canvas.width / 2;
      context.globalAlpha = slug === "image-watermark" ? percent(option(options, "opacity", 65)) / 100 : 1;
      context.lineWidth = Math.max(2, size / 12); context.strokeStyle = "#111"; context.fillStyle = "#fff";
      context.strokeText(value, x, y, canvas.width * 0.92); context.fillText(value, x, y, canvas.width * 0.92);
    }
    context.restore();
  });
  if (slug === "sprite-sheet-cutter") {
    const image = await loadImage(file); const { canvas, context } = drawCanvas(image); image.close?.();
    const columns = Math.max(1, Math.min(64, Number(option(options, "columns", 4)))); const rows = Math.max(1, Math.min(64, Number(option(options, "rows", 4))));
    if (columns * rows > 256) throw new Error("Choose 256 cells or fewer so the ZIP stays small.");
    const { zipSync, strToU8 } = await import("fflate"); const entries = {};
    for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
      const width = Math.floor(canvas.width / columns); const height = Math.floor(canvas.height / rows);
      const cell = document.createElement("canvas"); cell.width = width; cell.height = height; cell.getContext("2d").drawImage(canvas, column * width, row * height, width, height, 0, 0, width, height);
      const blob = await canvasBlob(cell); entries[`sprite-${String(row * columns + column + 1).padStart(3, "0")}.png`] = new Uint8Array(await blob.arrayBuffer());
    }
    const zip = zipSync(entries, { level: 4 }); return blobResult(new Blob([zip], { type: "application/zip" }), `${name}-sprites.zip`, "application/zip", `Cut ${rows * columns} cells from a ${columns} × ${rows} grid.`);
  }
  if (slug === "image-collage") {
    if (files.length < 2) throw new Error("Choose at least two images to make a collage.");
    const images = await Promise.all(files.slice(0, 9).map(loadImage)); const layout = option(options, "layout", "Side by side"); const gap = Math.max(0, Math.min(100, Number(option(options, "spacing", 12))));
    const count = images.length; const columns = layout === "Side by side" ? count : layout === "Stacked" ? 1 : Math.ceil(Math.sqrt(count)); const rows = Math.ceil(count / columns); const cellW = 600; const cellH = 400;
    const canvas = document.createElement("canvas"); canvas.width = columns * cellW + (columns + 1) * gap; canvas.height = rows * cellH + (rows + 1) * gap;
    const context = canvas.getContext("2d"); context.fillStyle = "#f4f5f7"; context.fillRect(0, 0, canvas.width, canvas.height);
    images.forEach((image, index) => { const col = index % columns; const row = Math.floor(index / columns); const scale = Math.min(cellW / (image.width || image.naturalWidth), cellH / (image.height || image.naturalHeight)); const width = (image.width || image.naturalWidth) * scale; const height = (image.height || image.naturalHeight) * scale; context.drawImage(image, gap + col * (cellW + gap) + (cellW - width) / 2, gap + row * (cellH + gap) + (cellH - height) / 2, width, height); image.close?.(); });
    const blob = await canvasBlob(canvas); return blobResult(blob, "nish-image-collage.png", "image/png", `Combined ${count} images in a ${layout.toLowerCase()} layout.`, { previewType: "image" });
  }
  if (slug === "color-blindness-sim") {
    const matrix = ({ Protanopia: [[.567, .433, 0], [.558, .442, 0], [0, .242, .758]], Deuteranopia: [[.625, .375, 0], [.7, .3, 0], [0, .3, .7]], Tritanopia: [[.95, .05, 0], [0, .433, .567], [0, .475, .525]], Grayscale: [[.2126, .7152, .0722], [.2126, .7152, .0722], [.2126, .7152, .0722]] })[option(options, "vision", "Deuteranopia")];
    return imageOutput(file, `${name}-${String(option(options, "vision", "Deuteranopia")).toLowerCase()}.png`, async ({ context, canvas }) => {
      const image = context.getImageData(0, 0, canvas.width, canvas.height); const data = image.data;
      for (let index = 0; index < data.length; index += 4) { const [r, g, b] = [data[index], data[index + 1], data[index + 2]]; data[index] = Math.min(255, r * matrix[0][0] + g * matrix[0][1] + b * matrix[0][2]); data[index + 1] = Math.min(255, r * matrix[1][0] + g * matrix[1][1] + b * matrix[1][2]); data[index + 2] = Math.min(255, r * matrix[2][0] + g * matrix[2][1] + b * matrix[2][2]); }
      context.putImageData(image, 0, 0);
    });
  }
  if (slug === "ascii-image-art") {
    const image = await loadImage(file); const width = Math.max(20, Math.min(180, Number(option(options, "width", 80)))); const ratio = (image.height || image.naturalHeight) / (image.width || image.naturalWidth); const height = Math.max(1, Math.round(width * ratio * 0.5));
    const { canvas, context } = drawCanvas(image, width, height); image.close?.(); const pixels = context.getImageData(0, 0, width, height).data;
    const ascii = "@%#*+=-:. "; const lines = [];
    for (let y = 0; y < height; y++) { let line = ""; for (let x = 0; x < width; x++) { const i = (y * width + x) * 4; const lum = (pixels[i] * .2126 + pixels[i + 1] * .7152 + pixels[i + 2] * .0722) * (pixels[i + 3] / 255); line += ascii[Math.min(ascii.length - 1, Math.floor(lum / 256 * ascii.length))]; } lines.push(line); }
    return textResult(lines.join("\n"), `${name}-ascii.txt`);
  }
  if (slug === "thumbnail-previewer") {
    const bytes = await bytesOf(file); const uri = `data:${file.type || "image/png"};base64,${bytesToBase64(bytes)}`;
    const preset = option(options, "preset", "YouTube 16:9"); const ratio = preset === "Square 1:1" ? "1 / 1" : preset === "Story 9:16" ? "9 / 16" : "16 / 9";
    const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:18px;background:#111827;color:white;font:14px system-ui}.frame{position:relative;aspect-ratio:${ratio};max-height:400px;margin:auto;overflow:hidden;background:#333}.frame img{width:100%;height:100%;object-fit:cover}.safe{position:absolute;inset:10%;border:2px dashed #fff9;display:grid;place-items:center;text-align:center;background:#0001}</style><div class="frame"><img src="${uri}" alt="Local thumbnail"><div class="safe">Keep important text inside this safe area</div></div>`;
    return textResult(`Thumbnail safe-zone preview (${preset}).`, `${name}-safe-zone-preview.html`, "text/html", { previewHtml: html });
  }
  throw new Error("This image tool is not supported.");
}

async function pdfExtras(slug, files, input, options) {
  const pdf = (files || []).filter(file => file.type === "application/pdf" || file.name?.toLowerCase().endsWith(".pdf"));
  const file = pdf[0]; if (!file) throw new Error("Choose a local PDF file first.");
  if (slug === "pdf-text-extractor") {
    const bytes = await bytesOf(file); const source = new TextDecoder("latin1").decode(bytes); const output = [];
    const streams = [...source.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)];
    for (const match of streams) {
      let content = match[1]; const prefix = source.slice(Math.max(0, match.index - 300), match.index);
      if (/\/FlateDecode/.test(prefix)) {
        try { const compressed = Uint8Array.from(content, char => char.charCodeAt(0)); const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate")); content = new TextDecoder("latin1").decode(await new Response(stream).arrayBuffer()); } catch { continue; }
      }
      const textBlocks = content.match(/BT[\s\S]*?ET/g) || [];
      for (const block of textBlocks) {
        for (const text of block.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:[\s\S]*?)?)\]\s*TJ/g)) {
          const group = text[1] ?? text[2] ?? "";
          const values = [...group.matchAll(/\(((?:\\.|[^\\)])*)\)|<([\da-fA-F]+)>/g)].map(item => {
            if (item[2]) { const hexValue = item[2].replace(/\s/g, ""); if (hexValue.length % 4 === 0) return hexValue.match(/.{4}/g).map(code => String.fromCharCode(parseInt(code, 16))).join(""); return hexValue.match(/.{2}/g).map(code => String.fromCharCode(parseInt(code, 16))).join(""); }
            return item[1].replace(/\\([nrtbf()\\])/g, (_, char) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" }[char] || char)).replace(/\\([0-7]{1,3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
          });
          if (values.length) output.push(values.join("").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ""));
        }
      }
      if (output.length > 20_000) break;
    }
    const extracted = output.join("\n").replace(/[ \t]+\n/g, "\n").trim();
    if (!extracted) throw new Error("No readable text was found. Scanned-image PDFs need OCR, which is not included in this tool.");
    return textResult(extracted, `${baseName(file.name)}.txt`);
  }
  const { PDFDocument, StandardFonts, rgb, degrees } = await import("pdf-lib");
  const document = await PDFDocument.load(await file.arrayBuffer()); const pages = document.getPages();
  if (slug === "pdf-rotator-reorder") {
    const orderText = String(option(options, "order", "")).trim(); let order = pages.map((_, index) => index);
    if (orderText) {
      const requested = orderText.split(",").map(item => Number(item.trim()) - 1);
      if (requested.length !== pages.length || requested.some(index => !Number.isInteger(index) || index < 0 || index >= pages.length) || new Set(requested).size !== pages.length) throw new Error(`Enter every page number once, such as ${pages.map((_, index) => index + 1).join(",")}.`);
      const reordered = await document.copyPages(document, requested); document.removePage(0); while (document.getPageCount()) document.removePage(0); for (const page of reordered) document.addPage(page);
    }
    const selected = String(option(options, "pages", "")).trim() ? String(option(options, "pages", "")).split(",").map(value => Number(value.trim()) - 1) : order;
    const rotation = Number.parseInt(String(option(options, "rotation", "90° clockwise")), 10) || 90;
    for (const index of selected) { if (!Number.isInteger(index) || index < 0 || index >= document.getPageCount()) throw new Error("Choose valid page numbers to rotate."); const page = document.getPage(index); page.setRotation(degrees((page.getRotation().angle + rotation) % 360)); }
    const bytes = await document.save(); return blobResult(new Blob([bytes], { type: "application/pdf" }), `${baseName(file.name)}-edited.pdf`, "application/pdf", `Updated ${document.getPageCount()} pages.`, { previewType: "pdf" });
  }
  if (slug === "pdf-watermark") {
    const font = await document.embedFont(StandardFonts.HelveticaBold); const text = String(option(options, "watermark", "DRAFT")).slice(0, 100); const opacity = Math.max(.05, Math.min(.8, Number(option(options, "opacity", 28)) / 100));
    if (!text) throw new Error("Enter watermark text first.");
    for (const page of pages) { const { width, height } = page.getSize(); const fontSize = Math.min(56, width / Math.max(8, text.length * .55)); page.drawText(text, { x: width * .12, y: height * .48, size: fontSize, font, color: rgb(.35, .35, .35), opacity, rotate: degrees(-35) }); }
    const bytes = await document.save(); return blobResult(new Blob([bytes], { type: "application/pdf" }), `${baseName(file.name)}-watermarked.pdf`, "application/pdf", `Added a watermark to ${pages.length} pages.`, { previewType: "pdf" });
  }
  throw new Error("This PDF tool is not supported.");
}

function makeWav(samples, sampleRate, channels = 1) {
  if (samples.length % channels) throw new Error("Audio samples do not match the selected channel count.");
  const bytes = new ArrayBuffer(44 + samples.length * 2); const view = new DataView(bytes);
  const write = (offset, value) => { for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index)); };
  write(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); write(8, "WAVE"); write(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true); view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channels * 2, true); view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true); write(36, "data"); view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (const sample of samples) { const value = Math.max(-1, Math.min(1, sample)); view.setInt16(offset, Math.round(value < 0 ? value * 32768 : value * 32767), true); offset += 2; }
  return new Blob([bytes], { type: "audio/wav" });
}

function numberOption(options, key, fallback, min, max) {
  const value = Number(option(options, key, fallback));
  if (!Number.isFinite(value)) throw new Error(`Enter a valid number for ${key}.`);
  return Math.max(min, Math.min(max, value));
}

function cssGradientGlass(options) {
  const first = safeColor(option(options, "startColor", "#5b7cfa"));
  const second = safeColor(option(options, "endColor", "#8a52d4"));
  const angle = numberOption(options, "angle", 135, 0, 360);
  const blur = numberOption(options, "blur", 16, 0, 48);
  const css = `.gradient-card {\n  background: linear-gradient(${angle}deg, ${first}, ${second});\n  border: 1px solid rgba(255, 255, 255, 0.28);\n  border-radius: 16px;\n  box-shadow: 0 14px 36px rgba(18, 26, 48, 0.2);\n  backdrop-filter: blur(${blur}px);\n  -webkit-backdrop-filter: blur(${blur}px);\n}\n`;
  const previewHtml = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#101827;font:16px system-ui}.card{width:min(80%,460px);padding:52px 24px;color:white;text-align:center;background:linear-gradient(${angle}deg,${first},${second});border:1px solid #ffffff47;border-radius:16px;box-shadow:0 14px 36px #0004;backdrop-filter:blur(${blur}px)}h1{margin:0 0 8px}.card p{margin:0;color:#fffde}</style><main class="card"><h1>Gradient glass card</h1><p>${angle}° gradient · ${blur}px blur</p></main>`;
  return textResult(css, "gradient-glass.css", "text/css;charset=utf-8", { previewHtml });
}

function printSize(options) {
  const width = numberOption(options, "width", 1920, 1, 100_000);
  const height = numberOption(options, "height", 1080, 1, 100_000);
  const dpi = numberOption(options, "dpi", 300, 30, 2400);
  const inchesWidth = width / dpi; const inchesHeight = height / dpi;
  return textResult(`Image pixels: ${Math.round(width)} × ${Math.round(height)} px\nPrint resolution: ${Math.round(dpi)} DPI\nPrint size: ${inchesWidth.toFixed(2)} × ${inchesHeight.toFixed(2)} in\nPrint size: ${(inchesWidth * 2.54).toFixed(2)} × ${(inchesHeight * 2.54).toFixed(2)} cm\nAspect ratio: ${(width / height).toFixed(3)}:1\nPixels at 300 DPI: ${Math.round(width / 300 * 2.54)} × ${Math.round(height / 300 * 2.54)} cm`, "print-size-estimate.txt");
}

function synthTone(options) {
  const frequency = numberOption(options, "frequency", 440, 20, 20_000);
  const duration = numberOption(options, "duration", 2, 0.1, 30);
  const volume = numberOption(options, "volume", 20, 1, 80) / 100;
  const sampleRate = 44_100;
  const count = Math.max(1, Math.round(duration * sampleRate));
  const waveform = option(options, "waveform", "Sine").toLowerCase();
  if (count > sampleRate * 30) throw new Error("Tone length is limited to 30 seconds.");
  const samples = new Float32Array(count);
  const fade = Math.min(Math.round(sampleRate * 0.01), Math.floor(count / 2));
  for (let index = 0; index < count; index++) {
    const phase = (2 * Math.PI * frequency * index) / sampleRate;
    const wave = waveform === "square" ? Math.sign(Math.sin(phase)) : waveform === "triangle" ? (2 / Math.PI) * Math.asin(Math.sin(phase)) : waveform === "sawtooth" ? 2 * ((frequency * index / sampleRate) % 1) - 1 : Math.sin(phase);
    const fadeIn = fade ? Math.min(1, index / fade) : 1; const fadeOut = fade ? Math.min(1, (count - 1 - index) / fade) : 1;
    samples[index] = wave * volume * fadeIn * fadeOut;
  }
  const blob = makeWav(samples, sampleRate);
  return blobResult(blob, `tone-${Math.round(frequency)}hz.wav`, "audio/wav", `${waveform} tone · ${Math.round(frequency)} Hz · ${duration.toFixed(1)} seconds · kept at ${Math.round(volume * 100)}% volume.`, { previewType: "audio" });
}

function soundSample(options) {
  const kind = option(options, "sound", "White noise");
  const volume = numberOption(options, "volume", 20, 1, 80) / 100;
  const sampleRate = 22_050; const length = sampleRate * 3; const sample = new Float32Array(length); let brown = 0;
  for (let index = 0; index < length; index++) {
    const white = Math.random() * 2 - 1;
    if (kind === "Brown noise") { brown = (brown + 0.02 * white) / 1.02; sample[index] = brown * 3.5 * volume; }
    else if (kind === "Soft rain") { sample[index] = (white * (Math.random() < 0.08 ? 0.55 : 0.08)) * volume; }
    else sample[index] = white * volume;
  }
  const blob = makeWav(sample, sampleRate);
  return blobResult(blob, `${kind.toLowerCase().replaceAll(" ", "-")}-loop.wav`, "audio/wav", `A 3-second ${kind.toLowerCase()} loop. Click Play on the preview to listen.`, { previewType: "audio" });
}

function metronomeClickTrack(options) {
  const bpm = numberOption(options, "bpm", 100, 30, 240);
  const beats = numberOption(options, "beats", 16, 1, 1000);
  const sampleRate = 44_100; const interval = Math.round(sampleRate * 60 / bpm); const clickLength = Math.min(2_200, Math.round(sampleRate * 0.04));
  const samples = new Float32Array(Math.max(clickLength, interval * (beats - 1) + clickLength));
  for (let beat = 0; beat < beats; beat++) {
    const offset = beat * interval;
    for (let index = 0; index < clickLength && offset + index < samples.length; index++) samples[offset + index] += Math.sin(2 * Math.PI * (beat === 0 ? 1500 : 1050) * index / sampleRate) * Math.exp(-index / 340) * 0.35;
  }
  return blobResult(makeWav(samples, sampleRate), `metronome-${bpm}bpm.wav`, "audio/wav", `${beats} beats at ${bpm} BPM · ${((beats - 1) * 60 / bpm).toFixed(1)} seconds.`, { previewType: "audio" });
}

async function invoicePdf(options) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const business = String(option(options, "business", "Your business")).slice(0, 100);
  const customer = String(option(options, "customer", "Customer")).slice(0, 100);
  const currencyRaw = String(option(options, "currency", "INR")).slice(0, 6);
  const currency = /^[\x20-\x7e]{1,6}$/.test(currencyRaw) ? currencyRaw : "INR";
  const suppliedItems = Array.isArray(options.items) ? options.items : [];
  const items = (suppliedItems.length ? suppliedItems : [{ description: option(options, "item", "Service"), quantity: option(options, "quantity", 1), unitPrice: option(options, "unitPrice", 50) }]).slice(0, 100).map((item, index) => ({
    description: String(item.description ?? item.item ?? `Item ${index + 1}`).slice(0, 150),
    quantity: Math.max(1, Number(item.quantity) || 1),
    unitPrice: Math.max(0, Number(item.unitPrice ?? item.price) || 0),
  }));
  const total = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const itemsPerPage = 18;
  const pageCount = Math.max(1, Math.ceil(items.length / itemsPerPage));
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
    const page = document.addPage([595, 842]);
    const pageItems = items.slice(pageIndex * itemsPerPage, (pageIndex + 1) * itemsPerPage);
    page.drawText(pageIndex ? "INVOICE / RECEIPT · CONTINUED" : "INVOICE / RECEIPT", { x: 48, y: 770, size: 22, font: bold, color: rgb(.14, .22, .42) });
    page.drawText(business, { x: 48, y: 728, size: 15, font: bold, maxWidth: 490 });
    page.drawText(`Prepared for: ${customer}`, { x: 48, y: 697, size: 11, font: regular, maxWidth: 490 });
    page.drawText("Description", { x: 48, y: 648, size: 10, font: bold });
    page.drawText("Qty", { x: 355, y: 648, size: 10, font: bold });
    page.drawText("Unit price", { x: 402, y: 648, size: 10, font: bold });
    page.drawText("Total", { x: 493, y: 648, size: 10, font: bold });
    page.drawLine({ start: { x: 48, y: 636 }, end: { x: 545, y: 636 }, thickness: 1, color: rgb(.7, .74, .82) });
    pageItems.forEach((item, index) => {
      const y = 608 - index * 27;
      page.drawText(item.description || `Item ${pageIndex * itemsPerPage + index + 1}`, { x: 48, y, size: 10, font: regular, maxWidth: 292 });
      page.drawText(String(item.quantity), { x: 355, y, size: 10, font: regular });
      page.drawText(`${currency} ${item.unitPrice.toFixed(2)}`, { x: 402, y, size: 9, font: regular, maxWidth: 84 });
      page.drawText(`${currency} ${(item.quantity * item.unitPrice).toFixed(2)}`, { x: 493, y, size: 9, font: bold, maxWidth: 72 });
    });
    const isLast = pageIndex === pageCount - 1;
    const bottom = 608 - Math.max(0, pageItems.length - 1) * 27 - 16;
    page.drawLine({ start: { x: 48, y: bottom }, end: { x: 545, y: bottom }, thickness: 1, color: rgb(.7, .74, .82) });
    if (isLast) page.drawText(`Total due: ${currency} ${total.toFixed(2)}`, { x: 340, y: bottom - 34, size: 15, font: bold, color: rgb(.14, .22, .42) });
    page.drawText(`Created locally · ${new Date().toLocaleDateString()} · Page ${pageIndex + 1} of ${pageCount}`, { x: 48, y: 52, size: 8, font: regular, color: rgb(.4, .4, .4) });
  }
  const bytes = await document.save();
  return blobResult(new Blob([bytes], { type: "application/pdf" }), "nish-invoice.pdf", "application/pdf", `Invoice created locally · ${items.length} line item${items.length === 1 ? "" : "s"} · total ${currency} ${total.toFixed(2)}.`, { previewType: "pdf" });
}

async function localWebRtcCheck() {
  const online = globalThis.navigator?.onLine !== false; const Connection = globalThis.RTCPeerConnection || globalThis.webkitRTCPeerConnection;
  if (!Connection) return textResult(JSON.stringify({ online, webrtc: "not supported", addresses: [] }, null, 2), "browser-connection.json", "application/json");
  const peer = new Connection({ iceServers: [] }); const addresses = new Set(); peer.createDataChannel("local-check");
  const complete = new Promise(resolve => { const timeout = setTimeout(resolve, 2_500); peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === "complete") { clearTimeout(timeout); resolve(); } }; });
  peer.onicecandidate = event => { const candidate = event.candidate?.candidate || ""; for (const value of candidate.match(/(?:\d{1,3}\.){3}\d{1,3}|[0-9a-f]{0,4}:[0-9a-f:]{2,}/gi) || []) if (value !== "0.0.0.0" && value !== "::") addresses.add(value); };
  try { await peer.setLocalDescription(await peer.createOffer()); await complete; }
  finally { peer.close(); }
  return textResult(JSON.stringify({ online, webrtc: "available", localAddresses: [...addresses] }, null, 2), "browser-connection.json", "application/json");
}

async function runExtraNishDevToolInternal(slug, input = "", files = [], options = {}, skipExpanded = false) {
  if (!EXTRA_NISH_DEVTOOL_SLUGS.has(slug)) throw new Error("This tool is not available in the browser.");
  const fileList = (Array.isArray(files) ? files : files ? [files] : []).filter(Boolean); const file = fileList[0] || null; const source = await textOf(isTextFile(file) ? file : null, input);
  if (!skipExpanded && EXPANDED_NISH_DEVTOOL_SLUGS.has(slug)) return runExpandedNishDevTool(slug, input, fileList, options);
  if (["fancy-font-generator", "gothic-fraktur-text", "cursive-script-text", "outline-bubble-text", "small-caps-generator", "zalgo-glitch-text", "upside-down-text", "aesthetic-vaporwave-text", "strikethrough-underline-text"].includes(slug)) {
    if (slug === "fancy-font-generator") return fancyResult(source, options);
    const group = slug === "gothic-fraktur-text" ? "Classic" : slug === "cursive-script-text" ? "Classic" : slug === "outline-bubble-text" ? "Outline & bubbles" : "Decorative";
    if (slug === "gothic-fraktur-text") return textResult([`Gothic / Fraktur\n${convertFancy(source, "Gothic / Fraktur")}`, `Bold Fraktur\n${convertFancy(source, "Bold Fraktur")}`].join("\n\n"), "gothic-text-styles.txt", "text/plain;charset=utf-8", { styleResults: [["Gothic / Fraktur", convertFancy(source, "Gothic / Fraktur")], ["Bold Fraktur", convertFancy(source, "Bold Fraktur")]] });
    if (slug === "cursive-script-text") return textResult(["Script", "Bold script", "Italic", "Bold italic"].map(name => `${name}\n${convertFancy(source, name)}`).join("\n\n"), "script-text-styles.txt", "text/plain;charset=utf-8", { styleResults: ["Script", "Bold script", "Italic", "Bold italic"].map(name => ({ name, value: convertFancy(source, name) })) });
    if (slug === "outline-bubble-text") return textResult(["Double-struck outline", "Circled", "Negative circled", "Squared", "Negative squared", "Parenthesized"].map(name => `${name}\n${convertFancy(source, name)}`).join("\n\n"), "outlined-text-styles.txt", "text/plain;charset=utf-8", { styleResults: ["Double-struck outline", "Circled", "Negative circled", "Squared", "Negative squared", "Parenthesized"].map(name => ({ name, value: convertFancy(source, name) })) });
    if (slug === "small-caps-generator") return textResult(convertFancy(source, option(options, "mode", "Small caps") === "Small caps" ? "Small caps" : option(options, "mode", "Superscript"),), "small-text.txt");
    if (slug === "zalgo-glitch-text") { const count = option(options, "intensity", "Medium") === "Light" ? 1 : option(options, "intensity", "Medium") === "Heavy" ? 5 : 3; const marks = ["\u0301", "\u0315", "\u0334", "\u0307", "\u0323", "\u035C", "\u0346"]; return textResult([...source].map((char, index) => /\s/.test(char) ? char : char + Array.from({ length: count }, (_, mark) => marks[(index + mark + Number(option(options, "seed", 3))) % marks.length]).join("")).join(""), "glitch-text.txt"); }
    if (slug === "upside-down-text") {
      const flip = new Map(Object.entries({ a: "ɐ", b: "q", c: "ɔ", d: "p", e: "ǝ", f: "ɟ", g: "ƃ", h: "ɥ", i: "ᴉ", j: "ɾ", k: "ʞ", l: "ן", m: "ɯ", n: "u", p: "d", q: "b", r: "ɹ", t: "ʇ", u: "n", v: "ʌ", w: "ʍ", y: "ʎ", "!": "¡", "?": "¿", "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<", ".": "˙", "_": "‾", "&": "⅋" }));
      const mode = option(options, "mode", "Upside down");
      if (mode === "Mirror") {
        const mirror = new Map(Object.entries({ a: "ɒ", b: "d", c: "ɔ", e: "ɘ", f: "Ꮈ", h: "ʜ", j: "Ⴑ", k: "ʞ", l: "|", m: "m", n: "И", p: "q", q: "p", r: "Я", s: "ƨ", t: "ƚ", u: "υ", v: "ʌ", w: "w", x: "x", y: "ʏ", 0: "0", 1: "Ɩ", 2: "Ƨ", 3: "Ɛ", 4: "ᔭ", 5: "Ƽ", 6: "9", 7: "ㄥ", 8: "8", 9: "6", "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<" }));
        return textResult([...source].reverse().map(char => mirror.get(char.toLowerCase()) || char).join(""), "mirrored-text.txt");
      }
      const reversed = [...source].reverse(); const output = mode === "Reverse order" ? reversed.join("") : reversed.map(char => flip.get(char.toLowerCase()) || char).join(""); return textResult(output, "flipped-text.txt");
    }
    if (slug === "aesthetic-vaporwave-text") { const wide = convertFancy(source, "Full-width"); const frame = option(options, "frame", "No frame"); const surrounds = { "No frame": ["", ""], Stars: ["✦ ༺ ", " ༻ ✦"], Hearts: ["♡  ", "  ♡"], Brackets: ["【 ", " 】"], Waves: ["〜 ", " 〜"] }[frame]; return textResult(`${surrounds[0]}${wide}${surrounds[1]}`, "vaporwave-text.txt"); }
    if (slug === "strikethrough-underline-text") return textResult(convertFancy(source, option(options, "mode", "Underline")), "styled-text.txt");
    return fancyResult(source, { ...options, styleGroup: group });
  }
  if (slug === "ascii-banner-generator") return textResult(bannerText(source), "ascii-banner.txt");
  if (slug === "text-cleaner-normalizer") {
    let output = source; const normalization = option(options, "normalization", "NFC"); if (normalization !== "Keep as-is") output = output.normalize(normalization);
    output = output.replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
    const lines = output.split(/\r?\n/).map(line => option(options, "trimLines", true) === true || option(options, "trimLines", "true") === "true" ? line.trim() : line);
    output = (option(options, "removeBlankLines", false) === true || option(options, "removeBlankLines", "true") === "true" ? lines.filter(line => line.trim()) : lines).join("\n"); return textResult(output, "cleaned-text.txt");
  }
  if (slug === "find-replace-batch") {
    let output = source; const rules = String(option(options, "rules", "")).split(/\r?\n/).filter(line => line.trim());
    for (const [index, line] of rules.entries()) { const split = line.indexOf("=>"); if (split < 0) throw new Error(`Rule ${index + 1} needs the format find => replace.`); const find = line.slice(0, split).trim(); const replace = line.slice(split + 2).trim(); if (!find) throw new Error(`Rule ${index + 1} needs text to find.`); output = output.split(find).join(replace); }
    return textResult(output, "updated-text.txt");
  }
  if (slug === "line-sorter-deduper") {
    const lines = source.split(/\r?\n/); const removeEmpty = option(options, "removeEmpty", false) === true || option(options, "removeEmpty", "false") === "true"; let output = removeEmpty ? lines.filter(line => line.trim()) : lines;
    const mode = option(options, "mode", "Sort A to Z"); const sensitive = option(options, "caseSensitive", false) === true || option(options, "caseSensitive", "false") === "true";
    if (mode === "Sort A to Z" || mode === "Sort Z to A") output.sort((a, b) => (sensitive ? a : a.toLocaleLowerCase()).localeCompare(sensitive ? b : b.toLocaleLowerCase(), undefined, { numeric: true }) * (mode === "Sort Z to A" ? -1 : 1));
    else if (mode === "Reverse lines") output.reverse(); else if (mode === "Shuffle lines") for (let i = output.length - 1; i > 0; i--) { const j = randomInt(i + 1); [output[i], output[j]] = [output[j], output[i]]; }
    else { const seen = new Set(); output = output.filter(line => { const key = sensitive ? line : line.toLocaleLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; }); }
    return textResult(output.join("\n"), "sorted-lines.txt");
  }
  if (slug === "text-prefix-suffix") {
    const prefix = String(option(options, "prefix", "")); const suffix = String(option(options, "suffix", "")); const start = Number(option(options, "startNumber", 1)); const numberLines = option(options, "numberLines", false) === true || option(options, "numberLines", "false") === "true"; const skipEmpty = option(options, "skipEmpty", true) === true || option(options, "skipEmpty", "true") === "true";
    const output = source.split(/\r?\n/).map((line, index) => { if (skipEmpty && !line) return line; const n = String(start + index); return `${prefix.replaceAll("{n}", n)}${numberLines ? `${n}. ` : ""}${line}${suffix.replaceAll("{n}", n)}`; }); return textResult(output.join("\n"), "wrapped-lines.txt");
  }
  if (slug === "morse-braille-translator") {
    const mode = option(options, "mode", "Text to Morse"); const morse = { a: ".-", b: "-...", c: "-.-.", d: "-..", e: ".", f: "..-.", g: "--.", h: "....", i: "..", j: ".---", k: "-.-", l: ".-..", m: "--", n: "-.", o: "---", p: ".--.", q: "--.-", r: ".-.", s: "...", t: "-", u: "..-", v: "...-", w: ".--", x: "-..-", y: "-.--", z: "--..", 0: "-----", 1: ".----", 2: "..---", 3: "...--", 4: "....-", 5: ".....", 6: "-....", 7: "--...", 8: "---..", 9: "----." }; const inverse = Object.fromEntries(Object.entries(morse).map(([key, value]) => [value, key]));
    const brailleAlphabet = "abcdefghijklmnopqrstuvwxyz"; const brailleValues = ["⠁", "⠃", "⠉", "⠙", "⠑", "⠋", "⠛", "⠓", "⠊", "⠚", "⠅", "⠇", "⠍", "⠝", "⠕", "⠏", "⠟", "⠗", "⠎", "⠞", "⠥", "⠧", "⠺", "⠭", "⠽", "⠵"]; const braille = Object.fromEntries([...brailleAlphabet].map((char, index) => [char, brailleValues[index]])); const backBraille = Object.fromEntries(Object.entries(braille).map(([key, value]) => [value, key]));
    let output;
    if (mode === "Text to Morse") output = source.toLowerCase().split(/\s+/).map(word => [...word].map(char => morse[char] || char).join(" ")).join(" / ");
    else if (mode === "Morse to text") output = source.trim().split(/\s*\/\s*/).map(word => word.trim().split(/\s+/).map(code => inverse[code] || "?").join("")).join(" ");
    else if (mode === "Text to Braille") output = [...source.toLowerCase()].map(char => braille[char] || (char === " " ? " " : char)).join("");
    else output = [...source].map(char => backBraille[char] || (char === " " ? " " : "?")).join("");
    return textResult(output, "morse-braille.txt");
  }
  if (slug === "video-bitrate-calc") {
    const duration = numberOption(options, "duration", 60, 1, 86_400); const sizeMb = numberOption(options, "targetMB", 10, 1, 500); const audio = numberOption(options, "audioKbps", 128, 0, 512); const totalKbps = sizeMb * 8 * 1000 / duration; const videoKbps = Math.max(0, totalKbps - audio) * .95;
    return textResult(`Target size: ${sizeMb} MB\nVideo length: ${duration} seconds\nEstimated total bitrate: ${Math.round(totalKbps)} kbps\nEstimated video bitrate: ${Math.round(videoKbps)} kbps\nAudio bitrate: ${audio} kbps\nThe estimate leaves about 5% for container overhead.`, "video-bitrate-estimate.txt");
  }
  if (slug === "css-gradient-glass") return cssGradientGlass(options);
  if (slug === "dpi-print-calc") return printSize(options);
  if (slug === "tone-generator") return synthTone(options);
  if (slug === "focus-sound-mixer") return soundSample(options);
  if (slug === "bpm-metronome") return metronomeClickTrack(options);
  if (slug === "mic-tester") return textResult("Use Start microphone test to see a live local input meter. Audio is not recorded or uploaded.", "microphone-test-info.txt");
  if (slug === "text-to-speech") return textResult("Use the Speak button to read your text with a voice installed in this browser. Speech stays on this device.", "speech-reader-info.txt");
  if (slug === "mouse-cps-tester") return textResult("Press Start click test, then click the target as quickly as you like. Click speed is measured in this browser.", "mouse-test-info.txt");
  if (slug === "pomodoro-stopwatch") return textResult("Use Start timer to begin a local Pomodoro countdown or stopwatch.", "pomodoro-info.txt");
  if (slug === "dead-pixel-tester") return textResult("Use Start screen test to show solid colors. This test does not change or repair your display.", "screen-test-info.txt");
  if (slug === "keyboard-tester") return textResult("Focus the keyboard test area and press keys to see their browser key names. Keystrokes are not stored.", "keyboard-test-info.txt");
  if (slug === "subtitle-converter") {
    const text = await textOf(file, input); const format = option(options, "format", "SRT"); const output = formatSubtitle(text, format, Number(option(options, "offsetMs", 0)) || 0);
    return textResult(output, `subtitles.${format.toLowerCase()}`, format === "VTT" ? "text/vtt" : "application/x-subrip");
  }
  if (["video-speed", "video-reverser", "video-rotate-flip", "video-mute", "video-frame-grabber", "video-shorts-padder", "video-merger", "audio-speed-pitch", "audio-volume-booster", "audio-effects", "audio-merger", "audio-channel-splitter"].includes(slug)) {
    if (!fileList.length) throw new Error("Choose a local media file first.");
    const media = await import("./nish-devtools-media.js");
    return media.runMediaTool(slug, file, options, fileList);
  }
  if (slug === "thumbnail-previewer") return imageExtras(slug, input, fileList, options);
  if (["image-blur-censor", "image-watermark", "meme-generator", "sprite-sheet-cutter", "image-collage", "color-blindness-sim", "ascii-image-art"].includes(slug)) return imageExtras(slug, input, fileList, options);
  if (["pdf-rotator-reorder", "pdf-text-extractor", "pdf-watermark"].includes(slug)) return pdfExtras(slug, fileList, input, options);
  if (slug === "invoice-pdf-maker") return invoicePdf(options);
  if (slug === "csv-table-editor") {
    const sourceText = await textOf(file, input); const delimiterOption = option(options, "delimiter", "Auto detect"); const delimiter = delimiterOption === "Tab" || (delimiterOption === "Auto detect" && sourceText.includes("\t")) ? "\t" : ",";
    const trimCells = option(options, "trimCells", true) === true || option(options, "trimCells", "true") === "true";
    const rows = parseDelimited(sourceText, delimiter).map(row => row.map(cell => trimCells ? cell.trim() : cell));
    const width = Math.max(0, ...rows.map(row => row.length));
    const normalized = rows.map(row => Array.from({ length: width }, (_, index) => row[index] ?? ""));
    const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:14px system-ui;padding:16px}table{border-collapse:collapse;min-width:100%}td,th{border:1px solid #ccd3df;padding:8px;text-align:left;white-space:pre-wrap}th{background:#e8edf5;position:sticky;top:0}</style><table>${normalized.map((row, index) => `<tr>${row.map(cell => index === 0 ? `<th>${escapeHtml(cell)}</th>` : `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}</table>`;
    const output = normalized.map(row => row.map(csvCell).join(delimiter)).join("\r\n");
    return textResult(output, "cleaned-table.csv", "text/csv;charset=utf-8", { previewHtml: html });
  }
  if (slug === "date-diff-calc") {
    const first = new Date(`${option(options, "startDate", "2000-01-01")}T00:00:00Z`); const secondText = String(option(options, "endDate", "")).trim(); const second = secondText ? new Date(`${secondText}T00:00:00Z`) : new Date();
    if (!Number.isFinite(first.getTime()) || !Number.isFinite(second.getTime())) throw new Error("Enter valid dates using YYYY-MM-DD.");
    const earlier = first <= second ? first : second; const later = first <= second ? second : first; const days = Math.round((later - earlier) / 86_400_000);
    let years = later.getUTCFullYear() - earlier.getUTCFullYear(); let months = later.getUTCMonth() - earlier.getUTCMonth(); let day = later.getUTCDate() - earlier.getUTCDate(); if (day < 0) { months--; day += new Date(Date.UTC(later.getUTCFullYear(), later.getUTCMonth(), 0)).getUTCDate(); } if (months < 0) { years--; months += 12; }
    return textResult(`Calendar difference: ${years} years, ${months} months, ${day} days\nTotal days: ${days.toLocaleString()}\nFirst date: ${earlier.toISOString().slice(0, 10)}\nSecond date: ${later.toISOString().slice(0, 10)}`, "date-difference.txt");
  }
  if (slug === "wheel-spinner") {
    const values = source.split(/\r?\n/).map(item => item.trim()).filter(Boolean); if (!values.length) throw new Error("Add at least one choice, one per line."); const winner = values[randomInt(values.length)];
    return textResult(`Picked: ${winner}\n\nChoices: ${values.length}`, "random-wheel-pick.txt", "text/plain;charset=utf-8", { winner });
  }
  if (slug === "file-encryptor") {
    if (option(options, "mode", "Encrypt") === "Encrypt") { if (!file) throw new Error("Choose a local file to encrypt."); return encryptFile(file, options); }
    return decryptFile(file, options);
  }
  if (slug === "totp-authenticator") {
    const digits = Number(option(options, "digits", 6)); const period = Number(option(options, "period", 30)); const result = await totpCode(source, digits, period);
    return textResult(`Current code: ${result.code}\nChanges in: ${result.secondsRemaining} seconds\nCode length: ${digits} digits\nPeriod: ${period} seconds`, "current-2fa-code.txt");
  }
  if (slug === "ssl-cert-decoder") {
    const extension = String(file?.name || "").split(".").at(-1)?.toLowerCase();
    const certBytes = file && extension === "der" ? await bytesOf(file) : file ? pemBytes(source) : pemBytes(source);
    if (!certBytes.length) throw new Error("Paste a PEM certificate or upload a DER certificate file.");
    try { return textResult(JSON.stringify(parseCertificate(certBytes), null, 2), "certificate-details.json", "application/json"); }
    catch (error) { throw new Error(`This certificate could not be read: ${error.message}`); }
  }
  if (slug === "ssh-key-generator") return generateSshKey(options);
  if (slug === "network-webrtc-check") return localWebRtcCheck();
  if (slug === "data-uri-inspector") {
    const value = source.trim();
    if (value.startsWith("blob:")) {
      try { const response = await fetch(value); if (!response.ok) throw new Error(); const blob = await response.blob(); return blobResult(blob, "downloaded-blob.bin", blob.type || "application/octet-stream", `Local blob URL · ${blob.size.toLocaleString()} bytes.`, { previewType: blob.type.startsWith("image/") ? "image" : undefined }); }
      catch { throw new Error("That blob URL is no longer available in this page. Upload the file or paste a data URI instead."); }
    }
    if (value.startsWith("data:")) {
      const parsed = dataUriToBytes(value); const name = String(option(options, "filename", `decoded-data${parsed.mediaType.includes("json") ? ".json" : ".bin"}`));
      const preview = parsed.mediaType.startsWith("text/") || parsed.mediaType.includes("json") || parsed.mediaType.includes("xml") ? (() => { try { return decoder.decode(parsed.bytes); } catch { return ""; } })() : "";
      return blobResult(new Blob([parsed.bytes], { type: parsed.mediaType }), cleanFilename(name), parsed.mediaType, preview, { previewType: parsed.mediaType.startsWith("image/") ? "image" : preview ? "text" : undefined });
    }
    if (file) return textResult(JSON.stringify({ filename: file.name, mediaType: file.type || "application/octet-stream", bytes: file.size, lastModified: new Date(file.lastModified).toISOString(), dataUri: `data:${file.type || "application/octet-stream"};base64,${bytesToBase64(await bytesOf(file))}` }, null, 2), `${baseName(file.name)}-data-uri.json`, "application/json");
    throw new Error("Paste a data URI or choose a local file to inspect.");
  }
  if (slug === "utm-link-builder") {
    let url; try { url = new URL(source.trim()); } catch { throw new Error("Enter a complete URL starting with https:// or http://."); }
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only web links using HTTP or HTTPS are supported.");
    if (option(options, "mode", "Add campaign tags") === "Remove tracking tags") {
      const tracking = /^(?:utm_.+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|ref|ref_src)$/i;
      for (const key of [...url.searchParams.keys()]) if (tracking.test(key)) url.searchParams.delete(key);
    } else {
      for (const key of ["source", "medium", "campaign", "term", "content"]) { const value = String(option(options, key, "")).trim(); if (value) url.searchParams.set(`utm_${key}`, value.slice(0, 150)); }
    }
    return textResult(url.href, "campaign-link.txt");
  }
  if (slug === "timezone-planner") {
    const date = String(option(options, "date", "")).trim() || new Date().toISOString().slice(0, 10); const time = String(option(options, "time", "09:00")); const from = String(option(options, "fromZone", "Asia/Kolkata")); const to = String(option(options, "toZone", "UTC"));
    try { const instant = utcFromZone(date, time, from); return textResult(`Meeting time\n${from}: ${formatInZone(instant, from)}\n${to}: ${formatInZone(instant, to)}\nUTC: ${instant.toISOString()}`, "timezone-meeting-plan.txt"); }
    catch (error) { throw new Error(`Choose a valid date, time, and timezone: ${error.message}`); }
  }
  if (slug === "password-strength") {
    const password = source; if (!password) throw new Error("Type a sample password to check. It is evaluated in this browser only.");
    const pools = (/[a-z]/.test(password) ? 26 : 0) + (/[A-Z]/.test(password) ? 26 : 0) + (/\d/.test(password) ? 10 : 0) + (/[^A-Za-z\d]/.test(password) ? 33 : 0);
    const entropy = password.length * Math.log2(Math.max(1, pools)); const guessesPerSecond = 1e10; const seconds = 2 ** Math.min(1024, entropy) / guessesPerSecond;
    const time = seconds < 60 ? `${Math.max(1, Math.round(seconds))} seconds` : seconds < 3600 ? `${Math.round(seconds / 60)} minutes` : seconds < 86400 ? `${Math.round(seconds / 3600)} hours` : seconds < 31_536_000 ? `${Math.round(seconds / 86400)} days` : seconds < 3.154e13 ? `${Math.round(seconds / 31_536_000).toLocaleString()} years` : "many millions of years";
    const repeated = /^(.)\1+$/.test(password) || /password|qwerty|123456|letmein/i.test(password); const rating = repeated || entropy < 28 ? "Needs improvement" : entropy < 45 ? "Fair" : entropy < 65 ? "Good" : "Strong";
    return textResult(`Strength: ${rating}\nLength: ${password.length} characters\nEstimated character pool: ${pools}\nApproximate entropy: ${entropy.toFixed(1)} bits\nVery rough offline crack-time estimate: ${repeated ? "instant for common/repeated patterns" : time}\n\nThis estimate is educational and is not a guarantee.`, "password-strength.txt");
  }
  if (slug === "lua-json-converter") {
    const mode = option(options, "mode", "Lua table to JSON");
    if (mode === "Lua table to JSON") return textResult(JSON.stringify(parseLuaTable(source), null, 2), "converted-table.json", "application/json");
    let json; try { json = JSON.parse(source); } catch (error) { throw new Error(`Invalid JSON: ${error.message}`); }
    return textResult(`return ${toLua(json)}`, "converted-table.lua", "text/plain;charset=utf-8");
  }
  throw new Error("This tool is not available in the browser.");
}

export async function runExtraNishDevTool(slug, input = "", files = [], options = {}) {
  return runExtraNishDevToolInternal(slug, input, files, options, false);
}

export async function runExpandedLegacyNishDevTool(slug, input = "", files = [], options = {}) {
  return runExtraNishDevToolInternal(slug, input, files, options, true);
}

export const NISH_FANCY_FONT_STYLES = styles.map(([name]) => name);
