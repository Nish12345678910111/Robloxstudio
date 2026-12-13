import { csvParse, rowsToCsv, textResult, escapeHtml } from "./nish-devtools-expanded-utils.js";

const jsonResult = (value, filename) => textResult(JSON.stringify(value, null, 2), filename, "application/json", { result: value });
const plainResult = (value, filename = "result.txt", type = "text/plain;charset=utf-8", extras = {}) => textResult(value, filename, type, extras);
const num = (options, key, fallback = 0) => { const value = Number(options?.[key]); return Number.isFinite(value) ? value : fallback; };
const nonEmpty = (value, label = "input") => { const text = String(value || ""); if (!text.trim()) throw new Error(`Enter ${label} first.`); return text; };
const parseJson = (source, label = "JSON") => { try { return JSON.parse(source); } catch (error) { throw new Error(`${label} is not valid JSON: ${error.message}`); } };
const safeFileBytes = async (file, input) => file ? new Uint8Array(await file.arrayBuffer()) : new TextEncoder().encode(String(input || ""));
const bytesToHex = bytes => [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
const base64Url = bytes => { let binary = ""; for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000)); return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); };
function secureBytes(length) { if (!globalThis.crypto?.getRandomValues) throw new Error("Secure browser randomness is unavailable."); const bytes = new Uint8Array(length); crypto.getRandomValues(bytes); return bytes; }
function secureInt(max) { if (!Number.isSafeInteger(max) || max < 1) throw new Error("Random range is invalid."); const buffer = new Uint32Array(1), limit = Math.floor(0x1_0000_0000 / max) * max; do { crypto.getRandomValues(buffer); } while (buffer[0] >= limit); return buffer[0] % max; }
const PASSPHRASE_WORDS = "acorn amber anchor apple apron arch arrow artist ash atlas autumn avocado badge bamboo beacon beach beaver berry birch bird biscuit blanket blossom blue board book bottle bounce branch breeze brick bright brook brush bubble bucket cactus candle canyon canvas captain carpet carrot castle cedar celery chalk charm cherry chestnut circle citrus clam clean cloud clover coast cocoa comet compass coral cotton cove crane cream creek cricket crown crystal cup current daisy dance dawn deer denim desert diamond dinner dolphin drift dune eagle earth echo elm ember engine evening falcon family fern field fig finch firefish flag flame flower fog forest fossil fox frame fresh frog frost garden garlic gentle ginger glass glow goal gold grain grape gravel green grove guitar harbor hazel heart hedge hello honey horizon horn house ice idea island ivory jacket jazz jelly jewel journey judge jungle kernel kettle key kite kiwi lake lamp lantern lemon lemonbird light lily linen lion lizard locket lotus lunar magnet mango maple marble meadow melody memory mentor metal meteor midnight mint mirror mist model moon morning moss mountain mouse movie muffin museum music mustard nectar nest nickel night noodle north nut oak oasis ocean olive onion opal orange orchid oregano origin otter owl oxygen oyster paddle page paint panda paper parcel parsley peach pebble pencil pepper petal photo piano picnic pine planet plum pocket poem polar pond poppy porch potato prairie prince prism promise pumpkin puzzle quartz queen quilt rabbit radar radio rainbow rain ramen ranch raven recipe red reef remote river robin rocket rose round ruby ruler saffron sail salad salmon salt sandal sand sapphire scarf science scout sea season seed shadow shape shark shelter shell ship silver simple singer skate sketch sky slate sleep smile smoke snow soap solar solid south space spice spider spring squirrel stable star station stone storm story stove sugar summer sun sunset sunrise swift table taco talent tamarind tango tea temple tiger timber tiny toast tomato topaz travel tree tulip tunnel turtle twilight uncle uniform unicorn valley velvet verb violet violin vision voice volcano walnut warm water wave weather whale wheat wheel whisper willow window winter wolf wonder wood world writer xray yellow yoga yonder zebra zen zero zipper".split(" ");
function utf8Decode(bytes) { try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { throw new Error("Decoded bytes are not valid UTF-8 text."); } }
function codepointPath(value) {
  const source = String(value || "").trim().replace(/^\$\.?/, ""); if (!source) return [];
  const parts = []; const pattern = /(?:^|\.)([A-Za-z_$][\w$-]*)|\[(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|(\d+))\]/g; let match, end = 0;
  while ((match = pattern.exec(source))) { if (match.index !== end) throw new Error(`Unsupported or unsafe JSON path near “${source.slice(end)}”.`); parts.push(match[1] ?? match[2] ?? match[3] ?? Number(match[4])); end = pattern.lastIndex; }
  if (end !== source.length) throw new Error(`Unsupported JSON path near “${source.slice(end)}”.`);
  if (parts.length > 64 || parts.some(part => ["__proto__", "prototype", "constructor"].includes(String(part)))) throw new Error("JSON path is unsafe or too deep.");
  return parts;
}
function flattenType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return value.length ? `${[...new Set(value.map(flattenType))].join(" | ")}[]` : "unknown[]";
  if (typeof value === "object") return "object";
  return typeof value === "number" && Number.isInteger(value) ? "number" : typeof value;
}
function typeScriptFromValue(value, rootName = "Root") {
  const interfaces = [];
  function typeFor(item, name) {
    if (item === null) return "null";
    if (Array.isArray(item)) { if (!item.length) return "unknown[]"; const itemTypes = [...new Set(item.map(child => typeFor(child, `${name}Item`)))]; return `${itemTypes.length === 1 ? itemTypes[0] : `(${itemTypes.join(" | ")})`}[]`; }
    if (typeof item === "object") {
      const interfaceName = name.replace(/[^\w$]/g, "") || "Nested";
      const properties = Object.entries(item).map(([key, child]) => `  ${/^[$A-Z_][\w$]*$/i.test(key) ? key : JSON.stringify(key)}: ${typeFor(child, `${interfaceName}${key[0]?.toUpperCase() || ""}${key.slice(1)}`)};`);
      interfaces.push(`export interface ${interfaceName} {\n${properties.join("\n")}\n}`);
      return interfaceName;
    }
    return typeof item === "number" ? "number" : typeof item;
  }
  const root = typeFor(value, rootName);
  return `${interfaces.join("\n\n")}\n\nexport type ${rootName.replace(/[^\w$]/g, "") || "Root"}Value = ${root};\n`;
}
function schemaFor(value) {
  if (value === null) return { type: "null" };
  if (Array.isArray(value)) return { type: "array", items: value.length ? schemaFor(value[0]) : {} };
  if (typeof value === "object") return { type: "object", properties: Object.fromEntries(Object.entries(value).map(([key, child]) => [key, schemaFor(child)])), required: Object.keys(value) };
  if (typeof value === "number") return { type: Number.isInteger(value) ? "integer" : "number" };
  return { type: typeof value };
}
function validateSchema(value, schema, path = "$", errors = []) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) throw new Error("Schema must be a JSON object.");
  if (schema.enum && !schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) errors.push(`${path} is not one of the allowed enum values.`);
  const type = schema.type;
  const matches = type === undefined || (type === "object" && value !== null && typeof value === "object" && !Array.isArray(value)) || (type === "array" && Array.isArray(value)) || (type === "null" && value === null) || (type === "integer" && Number.isInteger(value)) || (type === "number" && typeof value === "number") || (type === "string" && typeof value === "string") || (type === "boolean" && typeof value === "boolean");
  if (!matches) { errors.push(`${path} must be ${type}.`); return errors; }
  if (typeof value === "string") { if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path} is shorter than minLength ${schema.minLength}.`); if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path} is longer than maxLength ${schema.maxLength}.`); }
  if (typeof value === "number") { if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} is below minimum ${schema.minimum}.`); if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} is above maximum ${schema.maximum}.`); }
  if (Array.isArray(value) && schema.items) value.forEach((item, index) => validateSchema(item, schema.items, `${path}[${index}]`, errors));
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const required of schema.required || []) if (!Object.hasOwn(value, required)) errors.push(`${path}.${required} is required.`);
    for (const [key, childSchema] of Object.entries(schema.properties || {})) if (Object.hasOwn(value, key)) validateSchema(value[key], childSchema, `${path}.${key}`, errors);
  }
  return errors;
}
function tokenizeXml(source) {
  const tokenPattern = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^>"']|"[^"]*"|'[^']*')*>|<[^>]*>|[^<]+/gi;
  const tokens = String(source || "").match(tokenPattern) || [];
  if (tokens.join("") !== String(source || "")) throw new Error("XML contains an incomplete or invalid tag.");
  const stack = [], output = []; let indent = 0, roots = 0;
  for (const token of tokens) {
    if (/^<\?/.test(token) || /^<!DOCTYPE/i.test(token) || /^<!--/.test(token) || /^<!\[CDATA\[/.test(token)) { output.push(`${"  ".repeat(indent)}${token.trim()}`); continue; }
    const close = token.match(/^<\/\s*([\w:.-]+)\s*>$/), open = token.match(/^<\s*([\w:.-]+)(?:\s[^<>]*?)?\s*(\/?)>$/);
    if (close) { const name = close[1]; if (stack.pop() !== name) throw new Error(`XML closing tag </${name}> does not match the current open element.`); indent = Math.max(0, indent - 1); output.push(`${"  ".repeat(indent)}${token.trim()}`); }
    else if (open) { if (!stack.length) roots++; output.push(`${"  ".repeat(indent)}${token.trim()}`); if (!open[2]) { stack.push(open[1]); indent++; } }
    else if (token.trim()) { if (!stack.length) throw new Error("XML text must appear inside a root element."); output.push(`${"  ".repeat(indent)}${token.trim()}`); }
  }
  if (stack.length) throw new Error(`XML element <${stack.at(-1)}> is not closed.`);
  if (roots !== 1) throw new Error("XML must contain exactly one root element.");
  return output.join("\n");
}
function formatSql(source, keywordCase = "Uppercase") {
  let text = String(source || "").trim().replace(/\s+/g, " "); if (!text) throw new Error("Paste SQL to format."); if (text.length > 100_000) throw new Error("SQL input is limited to 100,000 characters.");
  const keywords = new Set("select from where group by order having limit offset insert into values update set delete create alter drop table join inner left right outer on as and or not null is in like distinct count sum avg min max case when then else end union all with returning primary key foreign references unique constraint desc asc between exists".split(" "));
  let output = "", quote = "", word = "";
  const flush = () => { if (!word) return; output += keywords.has(word.toLowerCase()) ? (keywordCase === "Lowercase" ? word.toLowerCase() : word.toUpperCase()) : word; word = ""; };
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    if (quote) { output += ch; if (ch === quote) { if (text[index + 1] === quote) output += text[++index]; else quote = ""; } continue; }
    if (ch === "'" || ch === '"' || ch === "`") { flush(); quote = ch; output += ch; }
    else if (/[A-Za-z_]/.test(ch)) word += ch;
    else { flush(); output += ch; }
  }
  flush();
  output = output.replace(/\s*,\s*/g, ",\n  ").replace(/\s+(FROM|WHERE|GROUP BY|ORDER BY|HAVING|LIMIT|OFFSET|VALUES|SET|RETURNING|UNION)\b/gi, "\n$1").replace(/\b(AND|OR)\b/gi, "\n  $1").replace(/\s+(JOIN|LEFT JOIN|RIGHT JOIN|INNER JOIN|FULL JOIN)\b/gi, "\n$1").replace(/\s*;\s*/g, ";\n").trim();
  return output;
}
function formatCode(source, language, indentSize = 2) {
  const text = String(source || ""); if (!text.trim()) throw new Error(`Paste ${language} to format.`); if (text.length > 100_000) throw new Error("Source is limited to 100,000 characters.");
  const indent = " ".repeat(Math.max(0, Math.min(8, indentSize))), lines = []; let current = "", level = 0, quote = "", escape = false;
  const push = () => { const value = current.trim(); if (value) lines.push(`${indent.repeat(Math.max(0, level))}${value}`); current = ""; };
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    if (quote) { current += ch; if (escape) escape = false; else if (ch === "\\") escape = true; else if (ch === quote) quote = ""; continue; }
    if (ch === "'" || ch === '"' || ch === "`") { quote = ch; current += ch; continue; }
    if (language === "HTML" && ch === "<") { if (current.trim()) push(); let tag = "<"; while (index + 1 < text.length && text[index + 1] !== ">") tag += text[++index]; tag += text[++index] || ""; if (/^<\//.test(tag)) level = Math.max(0, level - 1); lines.push(`${indent.repeat(level)}${tag.trim()}`); if (/^<\s*[A-Za-z][^>]*>$/.test(tag) && !/\/>$/.test(tag) && !/^<(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)\b/i.test(tag)) level++; continue; }
    if (language !== "HTML" && ch === "}") { if (current.trim()) push(); level = Math.max(0, level - 1); current = "}"; push(); }
    else if (language !== "HTML" && (ch === "{" || ch === ";")) { current += ch; push(); if (ch === "{") level++; }
    else if (ch === "\n" && language === "CSS") push();
    else current += ch;
  }
  push(); return lines.join("\n");
}
function safeRegex(pattern, flags, input) {
  if (pattern.length > 500 || input.length > 100_000 || !/^[dgimsuvy]*$/.test(flags) || new Set(flags).size !== flags.length) throw new Error("Use a pattern under 500 characters, text under 100,000 characters, and unique supported flags.");
  if (/\([^)]*[+*][^)]*\)[+*{]|(?:\.[+*]|\([^)]*\))[+*]\s*[+*{]/.test(pattern)) throw new Error("Nested repetition is blocked to avoid excessively slow regular expressions.");
  try { return new RegExp(pattern, flags.includes("g") ? flags : `${flags}g`); } catch (error) { throw new Error(`Invalid JavaScript regular expression: ${error.message}`); }
}
function decodeJwtPart(part) { const normalized = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="); const binary = atob(normalized), bytes = Uint8Array.from(binary, char => char.charCodeAt(0)); return JSON.parse(utf8Decode(bytes)); }
function shellQuote(value) { return `'${String(value).replaceAll("'", "'\\''")}'`; }
function shellWords(source) {
  const words = []; let word = "", quote = "", escape = false, active = false;
  for (const char of source) { if (escape) { word += char; escape = false; active = true; } else if (char === "\\" && quote !== "'") { escape = true; active = true; } else if (quote) { if (char === quote) quote = ""; else word += char; active = true; } else if (char === "'" || char === '"') { quote = char; active = true; } else if (/\s/.test(char)) { if (active) { words.push(word); word = ""; active = false; } } else { word += char; active = true; } }
  if (escape || quote) throw new Error("Command contains an unfinished quote or escape."); if (active) words.push(word); return words;
}
function parseSemver(source) {
  const normalized = String(source || "").trim().replace(/^v/, "");
  if (normalized.length > 200) throw new Error("Semantic versions are limited to 200 characters.");
  const match = normalized.match(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) throw new Error(`Invalid semantic version: ${source}`);
  const prerelease = match[4] ? match[4].split(".") : [];
  if (prerelease.some(item => !item || (/^\d+$/.test(item) && item.length > 1 && item.startsWith("0")))) throw new Error(`Invalid semantic-version prerelease identifiers: ${source}`);
  return { major: BigInt(match[1]), minor: BigInt(match[2]), patch: BigInt(match[3]), prerelease };
}
function parseIntegerInBase(source, radix) {
  const raw = String(source || "").trim().replaceAll("_", "");
  const sign = raw.startsWith("-") ? -1n : 1n, digits = raw.replace(/^[+-]/, "").toLowerCase();
  if (!digits || ![2, 8, 10, 16].includes(radix)) throw new Error("Enter a whole number using binary, decimal, octal, or hexadecimal digits.");
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"; let value = 0n;
  for (const digit of digits) { const numberValue = alphabet.indexOf(digit); if (numberValue < 0 || numberValue >= radix) throw new Error(`Digit “${digit}” is invalid in base ${radix}.`); value = value * BigInt(radix) + BigInt(numberValue); }
  return value * sign;
}
function compareSemver(a, b) {
  for (const key of ["major", "minor", "patch"]) if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  if (!a.prerelease.length || !b.prerelease.length) return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length ? -1 : 1;
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index++) {
    const x = a.prerelease[index], y = b.prerelease[index]; if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y); if (xn && yn) { const diff = BigInt(x) - BigInt(y); if (diff) return diff > 0 ? 1 : -1; } else if (xn !== yn) return xn ? -1 : 1; else if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}
function ipToBigInt(ip) { const parts = String(ip || "").split("."); if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) throw new Error("Enter a valid dotted IPv4 address."); return parts.reduce((total, part) => (total << 8n) | BigInt(Number(part)), 0n); }
function bigintIp(value) { return [24n, 16n, 8n, 0n].map(shift => Number((value >> shift) & 255n)).join("."); }
function shortDiff(a, b) {
  const left = String(a || "").split("\n"), right = String(b || "").split("\n"); if (left.length * right.length > 250_000) throw new Error("Diff is limited to about 250,000 line comparisons.");
  const table = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i--) for (let j = right.length - 1; j >= 0; j--) table[i][j] = left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  let i = 0, j = 0; const out = []; while (i < left.length || j < right.length) { if (i < left.length && j < right.length && left[i] === right[j]) out.push(`  ${left[i++]}`), j++; else if (j < right.length && (i === left.length || table[i][j + 1] >= table[i + 1][j])) out.push(`+ ${right[j++]}`); else out.push(`- ${left[i++]}`); }
  return { additions: out.filter(line => line.startsWith("+ ")).length, deletions: out.filter(line => line.startsWith("- ")).length, diff: out.join("\n") };
}
function evaluateSafeExpression(source) {
  const text = String(source || ""); if (!text.trim() || text.length > 500) throw new Error("Enter a small expression under 500 characters.");
  const boundedNumber = value => { if (!Number.isFinite(value) || Math.abs(value) > 1e100) throw new Error("The expression result is outside the supported numeric range."); return value; };
  const tokens = []; let index = 0;
  while (index < text.length) {
    if (/\s/.test(text[index])) { index++; continue; }
    const rest = text.slice(index), numberMatch = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i), wordMatch = rest.match(/^(?:true|false|null)\b/i);
    if (text[index] === '"') { let end = index + 1, escaped = false; for (; end < text.length; end++) { if (escaped) escaped = false; else if (text[end] === "\\") escaped = true; else if (text[end] === '"') break; } if (end >= text.length) throw new Error("String literals must be closed double-quoted JSON strings."); const raw = text.slice(index, end + 1); let value; try { value = JSON.parse(raw); } catch { throw new Error("String literal is not valid JSON string syntax."); } tokens.push({ type: "value", value }); index = end + 1; continue; }
    if (numberMatch) { tokens.push({ type: "value", value: boundedNumber(Number(numberMatch[0])) }); index += numberMatch[0].length; continue; }
    if (wordMatch) { const word = wordMatch[0].toLowerCase(); tokens.push({ type: "value", value: word === "true" ? true : word === "false" ? false : null }); index += word.length; continue; }
    if ("()+-*/%".includes(text[index])) { tokens.push({ type: text[index] }); index++; continue; }
    throw new Error(`Unsupported expression token near “${rest.slice(0, 18)}”. Use numbers, JSON strings, true, false, null, parentheses, and arithmetic operators.`);
  }
  let cursor = 0; const peek = () => tokens[cursor]?.type, take = () => tokens[cursor++];
  function primary() {
    const token = take(); if (!token) throw new Error("Expression ended unexpectedly.");
    if (token.type === "value") return token.value;
    if (token.type === "+" || token.type === "-") { const value = primary(); if (typeof value !== "number") throw new Error("Unary signs can only be applied to numbers."); return token.type === "-" ? -value : value; }
    if (token.type === "(") { const value = sum(); if (take()?.type !== ")") throw new Error("Expected a closing parenthesis."); return value; }
    throw new Error("Expected a value or parenthesized expression.");
  }
  function product() { let value = primary(); while (["*", "/", "%"].includes(peek())) { const op = take().type, right = primary(); if (typeof value !== "number" || typeof right !== "number") throw new Error("Multiplication, division, and remainder require numeric values."); if ((op === "/" || op === "%") && right === 0) throw new Error("Division by zero is not allowed."); value = boundedNumber(op === "*" ? value * right : op === "/" ? value / right : value % right); } return value; }
  function sum() { let value = product(); while (["+", "-"].includes(peek())) { const op = take().type, right = product(); if (op === "+" && (typeof value === "string" || typeof right === "string")) value = String(value ?? "null") + String(right ?? "null"); else { if (typeof value !== "number" || typeof right !== "number") throw new Error("Subtraction requires numbers; use + to concatenate a JSON string."); value = boundedNumber(op === "+" ? value + right : value - right); } if (typeof value === "string" && value.length > 10_000) throw new Error("String results are limited to 10,000 characters."); } return value; }
  const result = sum(); if (cursor !== tokens.length) throw new Error(`Unexpected token “${tokens[cursor].type}”.`); return result;
}
function getPath(value, path) { let current = value; for (const part of path) { if (current == null || !Object.hasOwn(Object(current), part)) return { found: false, value: undefined, at: part }; current = current[part]; } return { found: true, value: current }; }
function explainStatus(status) {
  const map = { 100:"Continue",101:"Switching Protocols",200:"OK",201:"Created",202:"Accepted",204:"No Content",206:"Partial Content",301:"Moved Permanently",302:"Found",304:"Not Modified",307:"Temporary Redirect",308:"Permanent Redirect",400:"Bad Request",401:"Unauthorized",403:"Forbidden",404:"Not Found",405:"Method Not Allowed",408:"Request Timeout",409:"Conflict",410:"Gone",413:"Content Too Large",415:"Unsupported Media Type",422:"Unprocessable Content",429:"Too Many Requests",500:"Internal Server Error",501:"Not Implemented",502:"Bad Gateway",503:"Service Unavailable",504:"Gateway Timeout" };
  const number = Number(status); return { status: number, title: map[number] || "Unlisted status code", class: number >= 100 && number < 200 ? "informational" : number < 300 ? "success" : number < 400 ? "redirection" : number < 500 ? "client error" : number < 600 ? "server error" : "unknown", commonUse: map[number] ? `HTTP ${number} ${map[number]}` : "Consult the HTTP specification or API documentation." };
}
function jsonPathResult(value, pathText) { const path = codepointPath(pathText); const found = getPath(value, path); return { path: pathText, found: found.found, value: found.value, missingAt: found.found ? undefined : found.at }; }
function curlParse(input) {
  const words = shellWords(String(input || "").trim().replace(/^curl\s+/, "")); let method = "GET", url = "", headers = [], body = "";
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (["-X", "--request"].includes(word)) method = String(words[++i] || "").toUpperCase();
    else if (["-H", "--header"].includes(word)) headers.push(words[++i] || "");
    else if (["-d", "--data", "--data-raw", "--data-binary"].includes(word)) { body = words[++i] || ""; if (method === "GET") method = "POST"; }
    else if (word === "--url") url = words[++i] || "";
    else if (/^https?:\/\//i.test(word)) url = word;
    else if (["-s", "--silent", "-S", "--show-error", "-L", "--location", "-i", "--include"].includes(word)) { /* safely ignored request-display flags */ }
    else if (word.startsWith("-")) throw new Error(`Unsupported cURL option “${word}”; this parser does not execute commands.`);
    else throw new Error(`Unrecognized cURL argument “${word}”.`);
  }
  if (!url) throw new Error("The cURL command needs a URL.");
  return { method, url, headers, body };
}
function crc32(bytes) { let crc = 0xffffffff; for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); } return (crc ^ 0xffffffff) >>> 0; }
function uuidV4() { if (!globalThis.crypto?.getRandomValues) throw new Error("Secure UUID generation is not supported in this browser."); if (globalThis.crypto.randomUUID) return crypto.randomUUID(); const bytes = secureBytes(16); bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80; const hex = bytesToHex(bytes); return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`; }
function ulid() { const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; let timestamp = BigInt(Date.now()); const time = Array(10); for (let i = 9; i >= 0; i--) { time[i] = alphabet[Number(timestamp & 31n)]; timestamp >>= 5n; } const random = secureBytes(10); let bits = 0, acc = 0, output = ""; for (const byte of random) { acc = (acc << 8) | byte; bits += 8; while (bits >= 5) { bits -= 5; output += alphabet[(acc >> bits) & 31]; } } if (bits) output += alphabet[(acc << (5 - bits)) & 31]; return time.join("") + output.slice(0, 16); }
function jsonToCsv(value, delimiter) { if (!Array.isArray(value) || value.some(item => !item || typeof item !== "object" || Array.isArray(item))) throw new Error("JSON-to-CSV expects an array of flat objects."); const keys = [...new Set(value.flatMap(item => Object.keys(item)))]; return rowsToCsv([keys, ...value.map(item => keys.map(key => item[key] == null ? "" : typeof item[key] === "object" ? JSON.stringify(item[key]) : item[key]))], delimiter); }
function csvToJson(source, delimiter) { const rows = csvParse(source, delimiter); if (!rows.length) return []; const headers = rows[0].map((value, index) => String(value || `column_${index + 1}`)); if (new Set(headers).size !== headers.length) throw new Error("CSV header names must be unique."); return rows.slice(1).filter(row => row.some(Boolean)).map(row => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""]))); }
function shellSafePath(value) { const path = String(value || "").replaceAll("\\", "/"); if (!path || path.startsWith("/") || path.split("/").some(part => !part || part === "." || part === "..") || /[\u0000-\u001f]/.test(path)) throw new Error("Use a safe relative workspace path without .. segments."); return path; }
function runSandbox(input, options) {
  const command = String(input || "help").trim(); if (command.length > 2000) throw new Error("Sandbox commands are limited to 2,000 characters.");
  let workspace = parseJson(String(options.workspace || "{}"), "In-memory workspace"); if (!workspace || Array.isArray(workspace) || typeof workspace !== "object") throw new Error("Workspace must be a JSON object mapping safe relative paths to text.");
  workspace = Object.fromEntries(Object.entries(workspace).slice(0, 50).map(([path, text]) => [shellSafePath(path), String(text).slice(0, 20000)])); const output = [];
  for (const fragment of command.split(/\s*(?:&&|;)\s*/).filter(Boolean).slice(0, 20)) {
    const words = shellWords(fragment), name = words.shift();
    if (name === "help") output.push("Allowed: help, pwd, ls, cat PATH, head PATH, wc PATH, grep TEXT PATH, echo TEXT, date, whoami. No device shell or filesystem access.");
    else if (name === "pwd") output.push("/workspace"); else if (name === "whoami") output.push("browser-user (simulated)"); else if (name === "date") output.push(new Date().toISOString());
    else if (name === "ls") output.push(Object.keys(workspace).sort().join("  ") || "(workspace is empty)");
    else if (["cat", "head", "wc"].includes(name)) { const path = shellSafePath(words[0]); if (!Object.hasOwn(workspace, path)) throw new Error(`File not found in sandbox workspace: ${path}`); const contents = workspace[path]; output.push(name === "cat" ? contents : name === "head" ? contents.split(/\r?\n/).slice(0, 10).join("\n") : `${contents.split(/\r?\n/).length} lines · ${contents.split(/\s+/).filter(Boolean).length} words · ${new TextEncoder().encode(contents).length} bytes`); }
    else if (name === "echo") output.push(words.join(" "));
    else if (name === "grep") { const needle = String(words[0] || ""); const path = words[1] ? shellSafePath(words[1]) : null; const files = path ? [[path, workspace[path]]] : Object.entries(workspace); output.push(files.flatMap(([filename, contents]) => String(contents || "").split(/\r?\n/).map((line, index) => line.includes(needle) ? `${filename}:${index + 1}:${line}` : "")).filter(Boolean).join("\n") || "No matches."); }
    else throw new Error(`“${name}” is not in this safe simulator's allowlist; no operating-system command was run.`);
  }
  return output.join("\n") || "Command completed.";
}
function mockValue(type, index, field) { const lower = type.toLowerCase(); if (lower === "number" || lower === "integer") return lower === "integer" ? index + 1 : Number((index * 13.7 + 2.4).toFixed(2)); if (lower === "boolean" || lower === "bool") return index % 2 === 0; if (lower === "email") return `user${index + 1}@example.test`; if (lower === "uuid") return uuidV4(); if (lower === "date") return new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10); if (lower === "url") return `https://example.test/${encodeURIComponent(field)}/${index + 1}`; return `${field}_${index + 1}`; }
function yamlSafe() { return import("js-yaml").then(module => module.default || module); }

export async function runUserDeveloperTool(slug, input = "", files = [], options = {}) {
  const text = String(input || ""), file = (Array.isArray(files) ? files : files ? [files] : []).filter(Boolean)[0] || null;
  switch (slug) {
    case "json-formatter-validator": { const value = parseJson(text); const mode = options.format || "Pretty print"; return textResult(mode === "Validate only" ? "Valid JSON." : JSON.stringify(value, null, mode === "Minify" ? 0 : 2), "formatted.json", "application/json"); }
    case "json-path-explorer": { const value = parseJson(text), result = jsonPathResult(value, String(options.path || "")); return jsonResult(result, "json-path-result.json"); }
    case "json-csv-converter": { const delimiter = ({ Comma: ",", Tab: "\t", Semicolon: ";", Pipe: "|" })[options.delimiter] || ","; if (options.direction === "CSV to JSON") return jsonResult(csvToJson(text, delimiter), "table.json"); return textResult(jsonToCsv(parseJson(text), delimiter), "table.csv", "text/csv;charset=utf-8"); }
    case "json-yaml-converter": { const yaml = await yamlSafe(); if (options.direction === "YAML to JSON") { const result = yaml.load(text, { schema: yaml.JSON_SCHEMA, json: false }); return textResult(JSON.stringify(result, null, 2), "converted.json", "application/json"); } return textResult(yaml.dump(parseJson(text), { schema: yaml.JSON_SCHEMA, noRefs: true, lineWidth: 100 }), "converted.yaml", "text/yaml;charset=utf-8"); }
    case "json-to-ts-generator": { const value = parseJson(text), rootName = String(options.typeName || "Root").replace(/[^\w$]/g, "") || "Root"; return plainResult(typeScriptFromValue(value, rootName), "inferred-types.ts", "text/plain;charset=utf-8"); }
    case "json-schema-tool": { const value = parseJson(text); if (options.mode === "Validate with schema") { const schema = parseJson(options.schema || "{}", "JSON Schema"); const errors = validateSchema(value, schema); return jsonResult({ valid: errors.length === 0, errors }, "schema-validation.json"); } return jsonResult({ $schema: "https://json-schema.org/draft/2020-12/schema", ...schemaFor(value) }, "generated-schema.json"); }
    case "xml-formatter-validator": return plainResult(tokenizeXml(text), "formatted.xml", "application/xml;charset=utf-8");
    case "sql-formatter": return plainResult(formatSql(text, options.keywordCase), "formatted.sql");
    case "html-css-formatter": return plainResult(formatCode(text, options.language || "HTML", num(options, "indent", 2)), (options.language || "HTML").toLowerCase() === "css" ? "formatted.css" : "formatted.html");
    case "js-ts-formatter": return plainResult(formatCode(text, "JS", num(options, "indent", 2)), "formatted.js");
    case "regex-tester-replacer": { const source = nonEmpty(text, "test text"), pattern = String(options.pattern || ""), flags = String(options.flags || "g"), expression = safeRegex(pattern, flags, source); const matches = [...source.matchAll(new RegExp(expression.source, expression.flags.includes("g") ? expression.flags : `${expression.flags}g`))].slice(0, 1000).map(match => ({ match: match[0], index: match.index, groups: match.slice(1) })); const replaced = source.replace(expression, String(options.replace || "")); return jsonResult({ pattern, flags: expression.flags, matches, matchCount: matches.length, replacementPreview: replaced, note: "JavaScript RegExp semantics; patterns with obvious nested repetition are blocked." }, "regex-report.json"); }
    case "jwt-decoder-inspector": { const token = nonEmpty(text, "a three-part JWT").trim().replace(/^Bearer\s+/i, "").split("."); if (token.length !== 3) throw new Error("A JWT has three dot-separated sections."); const header = decodeJwtPart(token[0]), payload = decodeJwtPart(token[1]), signatureBytes = atob(token[2].replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(token[2].length / 4) * 4, "=")).length; return jsonResult({ ...(options.includeHeader === false ? {} : { header }), payload, signatureBytes, signatureVerified: false, warning: "Decoding does not verify the signature or trust any claims." }, "jwt-decoded.json"); }
    case "base64-encoder-decoder": { if (options.direction === "Decode") { const normalized = text.trim().replace(/-/g, "+").replace(/_/g, "/"); if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) throw new Error("Input is not valid Base64 text."); const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")), bytes = Uint8Array.from(binary, char => char.charCodeAt(0)); return plainResult(utf8Decode(bytes), "decoded.txt"); } return plainResult(base64Url(new TextEncoder().encode(text)).replace(/-/g, "+").replace(/_/g, "/"), "encoded-base64.txt"); }
    case "url-encoder-query-parser": { const mode = options.mode || "Parse URL"; if (mode === "Encode component") return plainResult(encodeURIComponent(text), "url-component.txt"); if (mode === "Decode component") { try { return plainResult(decodeURIComponent(text), "decoded-url.txt"); } catch { throw new Error("Input contains an invalid percent escape."); } } let url; try { url = new URL(text); } catch { throw new Error("Enter a complete URL such as https://example.com/path?x=1."); } return jsonResult({ href: url.href, protocol: url.protocol, hostname: url.hostname, port: url.port, pathname: url.pathname, query: [...url.searchParams].map(([key, value]) => ({ key, value })), fragment: url.hash }, "url-parts.json"); }
    case "html-entity-converter": { if (options.direction === "Decode") { const decoded = text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|#39);/gi, (_, entity) => { if (entity.startsWith("#x")) { const cp = parseInt(entity.slice(2), 16); return cp <= 0x10ffff ? String.fromCodePoint(cp) : _; } if (entity.startsWith("#")) { const cp = Number(entity.slice(1)); return cp <= 0x10ffff ? String.fromCodePoint(cp) : _; } return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[entity.toLowerCase()] || _; }); return plainResult(decoded, "decoded-entities.txt"); } return plainResult(text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"), "html-entities.txt"); }
    case "number-base-ascii-converter": {
      const mode = options.mode || "Detect", raw = text.trim();
      if (mode === "ASCII") return jsonResult([...raw].map((character, index) => ({ index, character, codePoint: character.codePointAt(0), hex: `U+${character.codePointAt(0).toString(16).toUpperCase()}` })), "ascii-codepoints.json");
      let radix = mode === "Binary" ? 2 : mode === "Hex" ? 16 : mode === "Decimal" ? 10 : 0, valueText = raw;
      if (mode === "Detect") { if (/^0x/i.test(raw)) { radix = 16; valueText = raw.slice(2); } else if (/^0b/i.test(raw)) { radix = 2; valueText = raw.slice(2); } else if (/^0o/i.test(raw)) { radix = 8; valueText = raw.slice(2); } else radix = 10; }
      try { const value = parseIntegerInBase(valueText, radix), numeric = Number(value); return jsonResult({ input: raw, decimal: value.toString(10), binary: value.toString(2), octal: value.toString(8), hexadecimal: value.toString(16).toUpperCase(), ascii: Number.isSafeInteger(numeric) && numeric >= 0 && numeric <= 0x10ffff ? String.fromCodePoint(numeric) : null }, "number-base-result.json"); }
      catch (error) { throw new Error(`Could not parse this base value: ${error.message}`); }
    }
    case "hash-generator": { const data = new TextEncoder().encode(text), algorithm = options.algorithm || "SHA-256"; if (!globalThis.crypto?.subtle || !["SHA-1", "SHA-256", "SHA-384", "SHA-512"].includes(algorithm)) throw new Error("This browser does not support the requested Web Crypto hash."); const digest = new Uint8Array(await crypto.subtle.digest(algorithm, data)); return plainResult(`${algorithm}: ${bytesToHex(digest)}\nInput bytes: ${data.length}`, "hash-result.txt"); }
    case "hmac-signature-tool": {
      const secret = String(options.secret || ""), algorithm = options.algorithm || "SHA-256", bytes = new TextEncoder().encode(text);
      if (!secret) throw new Error("Enter a local secret key. The key is used only for this calculation.");
      if (secret.length > 10_000 || text.length > 100_000 || !["SHA-256", "SHA-512"].includes(algorithm)) throw new Error("Keep the key under 10,000 characters, input under 100,000 characters, and choose SHA-256 or SHA-512.");
      if (!globalThis.crypto?.subtle) throw new Error("Web Crypto HMAC is not available in this browser.");
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: algorithm }, false, ["sign", "verify"]);
      if (options.mode === "Verify signature") {
        const rawSignature = String(options.signature || "").trim(); if (!rawSignature) throw new Error("Enter the signature to verify.");
        let signature;
        if (/^(?:0x)?(?:[0-9a-f]{2})+$/i.test(rawSignature)) signature = Uint8Array.from(rawSignature.replace(/^0x/i, "").match(/../g), pair => parseInt(pair, 16));
        else { const normalized = rawSignature.replace(/-/g, "+").replace(/_/g, "/"); if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) throw new Error("Signature must be even-length hexadecimal or Base64 text."); signature = Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")), char => char.charCodeAt(0)); }
        const verified = await crypto.subtle.verify("HMAC", key, signature, bytes);
        return plainResult(`HMAC ${algorithm} signature: ${verified ? "VALID" : "NOT VALID"}\nInput bytes: ${bytes.length}\nKey is kept in this browser tab.`, "hmac-verification.txt");
      }
      const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes));
      return plainResult(`HMAC ${algorithm}: ${bytesToHex(signature)}\nInput bytes: ${bytes.length}\nKey is kept in this browser tab.`, "hmac-signature.txt");
    }
    case "uuid-ulid-nanoid-generator": { const format = options.format || "UUID v4", count = Math.floor(Math.max(1, Math.min(500, num(options, "count", 5)))), length = Math.floor(Math.max(4, Math.min(128, num(options, "length", 21)))), alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-"; const values = Array.from({ length: count }, () => format === "ULID" ? ulid() : format === "NanoID" ? Array.from(secureBytes(length), byte => alphabet[byte & 63]).join("") : uuidV4()); return plainResult(values.join("\n"), `${format.toLowerCase().replaceAll(" ", "-")}-list.txt`); }
    case "password-passphrase-generator": {
      if (options.format === "Passphrase") {
        const wordCount = Math.floor(Math.max(3, Math.min(12, num(options, "wordCount", 5)))), separator = ["-", " ", "."].includes(options.separator) ? options.separator : "-";
        const value = Array.from({ length: wordCount }, () => PASSPHRASE_WORDS[secureInt(PASSPHRASE_WORDS.length)]).join(separator);
        return plainResult(value, "generated-passphrase.txt", "text/plain;charset=utf-8", { wordCount, wordListSize: PASSPHRASE_WORDS.length, estimatedEntropyBits: Number((wordCount * Math.log2(PASSPHRASE_WORDS.length)).toFixed(1)), note: "Generated locally with Web Crypto; use six or more randomly chosen words for a higher passphrase entropy estimate." });
      }
      const length = Math.floor(Math.max(8, Math.min(128, num(options, "length", 20)))), pools = ["abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ", ...(options.digits === false ? [] : ["23456789"]), ...(options.symbols === false ? [] : ["!@#$%^&*()-_=+[]{}?"])], pool = pools.join("");
      if (!pool) throw new Error("Enable at least one character group.");
      const chars = Array.from({ length }, () => pool[secureInt(pool.length)]);
      for (let i = 0; i < pools.length; i++) chars[i] = pools[i][secureInt(pools[i].length)];
      for (let i = chars.length - 1; i > 0; i--) { const j = secureInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
      return plainResult(chars.join(""), "generated-password.txt");
    }
    case "oauth-pkce-generator": { const verifier = base64Url(secureBytes(Math.max(32, Math.min(96, num(options, "verifierLength", 32))))); const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))); return jsonResult({ codeVerifier: verifier, codeChallenge: base64Url(digest), codeChallengeMethod: "S256", state: base64Url(secureBytes(24)), warning: "Store the verifier securely for your own OAuth flow; this page does not send it." }, "oauth-pkce.json"); }
    case "cron-expression-builder": { const values = [options.minute || "*/15", options.hour || "9-17", options.day || "*", options.month || "*", options.weekday || "1-5"].map(String); const ranges = [[0,59],[0,23],[1,31],[1,12],[0,7]]; values.forEach((value, index) => { if (!/^[0-9*/?,\-]+$/.test(value) || value.length > 80) throw new Error(`Cron field ${index + 1} contains unsupported syntax.`); for (const token of value.split(/[*/,?\-]+/).filter(Boolean)) if (Number(token) < ranges[index][0] || Number(token) > ranges[index][1]) throw new Error(`Cron field ${index + 1} has a value outside ${ranges[index][0]}–${ranges[index][1]}.`); }); if (values[2].includes("?") && values[4].includes("?")) throw new Error("Cron day-of-month and day-of-week cannot both use ?."); const expression = values.join(" "); return jsonResult({ expression, fields: { minute: values[0], hour: values[1], dayOfMonth: values[2], month: values[3], dayOfWeek: values[4] }, note: "Five-field cron syntax; no job is scheduled or run." }, "cron-expression.json"); }
    case "unix-timestamp-converter": { const value = text.trim(); if (!value) throw new Error("Enter a Unix timestamp or date string."); const numeric = /^-?\d+(?:\.\d+)?$/.test(value), unit = options.unit || "Seconds", date = numeric ? new Date(Number(value) * (unit === "Milliseconds" ? 1 : 1000)) : new Date(value); if (!Number.isFinite(date.getTime())) throw new Error("Timestamp or date could not be parsed."); return jsonResult({ input: value, interpretedAs: numeric ? unit : "Date string", iso: date.toISOString(), utc: date.toUTCString(), local: date.toLocaleString(), unixSeconds: Math.floor(date.getTime() / 1000), unixMilliseconds: date.getTime() }, "timestamp-conversion.json"); }
    case "curl-command-builder": { const method = String(options.method || "GET").toUpperCase(), urlText = String(options.url || text).trim(); if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(method)) throw new Error("Choose a supported HTTP method."); let url; try { url = new URL(urlText); } catch { throw new Error("Enter a complete HTTP or HTTPS URL."); } if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("Use an HTTP(S) URL without embedded credentials."); const headerLines = String(options.headers || "").split(/\r?\n/).filter(Boolean); if (headerLines.length > 30) throw new Error("Use at most 30 request headers."); const parts = ["curl", "--request", shellQuote(method)]; for (const line of headerLines) { if (!/^[A-Za-z0-9-]{1,80}:\s*[^\r\n]{0,1000}$/.test(line)) throw new Error(`Invalid header line: ${line}`); parts.push("--header", shellQuote(line)); } if (text.trim() && method !== "GET" && method !== "HEAD") parts.push("--data-raw", shellQuote(text)); parts.push(shellQuote(url.href)); return plainResult(parts.join(" "), "curl-command.sh"); }
    case "curl-code-converter": { const request = curlParse(text); const code = options.language === "Python requests" ? `import requests\n\nresponse = requests.request(\n    ${JSON.stringify(request.method)},\n    ${JSON.stringify(request.url)},\n    headers=${JSON.stringify(Object.fromEntries(request.headers.map(header => { const at = header.indexOf(":"); return [header.slice(0, at).trim(), header.slice(at + 1).trim()]; })))},\n    data=${JSON.stringify(request.body || null)},\n)\nprint(response.status_code)\nprint(response.text)` : `const response = await fetch(${JSON.stringify(request.url)}, {\n  method: ${JSON.stringify(request.method)},\n  headers: ${JSON.stringify(Object.fromEntries(request.headers.map(header => { const at = header.indexOf(":"); return [header.slice(0, at).trim(), header.slice(at + 1).trim()]; })), null, 2)},\n  ${request.body ? `body: ${JSON.stringify(request.body)},\n  ` : ""}credentials: "omit",\n});\nconsole.log(response.status, await response.text());`; return plainResult(code, options.language === "Python requests" ? "request-example.py" : "request-example.js"); }
    case "http-header-inspector": { const headers = new Map(), duplicates = []; for (const line of text.split(/\r?\n/)) { if (!line.trim() || /^HTTP\//i.test(line)) continue; const at = line.indexOf(":"); if (at < 1) throw new Error(`Invalid header line: ${line}`); const key = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).trim(); if (headers.has(key)) duplicates.push(key); headers.set(key, [...(headers.get(key) || []), value]); } const security = ["content-security-policy", "strict-transport-security", "x-content-type-options", "referrer-policy", "permissions-policy", "x-frame-options"]; return jsonResult({ headers: Object.fromEntries(headers), duplicates: [...new Set(duplicates)], expectedHeader: options.expected ? { name: options.expected.toLowerCase(), present: headers.has(options.expected.toLowerCase()) } : null, securityHeaders: Object.fromEntries(security.map(key => [key, headers.get(key) || null])), headerCount: headers.size }, "http-header-report.json"); }
    case "http-status-reference": { const status = options.status || text.trim(); if (!/^\d{3}$/.test(String(status))) throw new Error("Enter a three-digit HTTP status code."); const report = explainStatus(status); return jsonResult(report, "http-status.json"); }
    case "git-command-builder": { const task = options.task || "Status", branch = String(options.branch || "feature/name"); if (!/^[A-Za-z0-9._/-]{1,120}$/.test(branch) || branch.startsWith("-") || branch.split("/").includes("..")) throw new Error("Branch name contains unsupported characters."); const commands = { Status: "git status --short --branch", Commit: `git add -A && git commit -m ${shellQuote(text.trim() || "Describe this change")}`, "New branch": `git switch -c ${shellQuote(branch)}`, "Undo last commit": "git reset --soft HEAD~1  # keeps changes staged", "Sync remote": "git fetch origin && git status -sb" }; return plainResult(`${commands[task] || commands.Status}\n\n# ${task}: command template only; nothing is executed.`, "git-command.txt"); }
    case "gitignore-env-generator": {
      if (options.output === ".env.example") return plainResult("# Copy to .env and fill values locally. Never commit real secrets.\nAPP_NAME=\nPUBLIC_BASE_URL=\nAPI_KEY=replace-me-locally\n", ".env.example");
      const template = options.template || "Node", gitignore = {
        Node: "node_modules/\ndist/\n.env\n.env.*\n!.env.example\n",
        Python: "__pycache__/\n*.py[cod]\n.venv/\n.env\n.env.*\n!.env.example\n",
        React: "node_modules/\ndist/\nbuild/\n.env\n.env.*\n!.env.example\n",
        Cloudflare: ".wrangler/\n.dev.vars\n.env\n.env.*\n!.env.example\n",
        Custom: "# Add project-specific patterns below\n",
      }[template] || "# Add project-specific patterns below\n";
      return plainResult(gitignore, ".gitignore");
    }
    case "semver-comparator": { const aRaw = String(options.versionA || "1.2.3"), bRaw = String(options.versionB || text || "1.10.0"), result = compareSemver(parseSemver(aRaw), parseSemver(bRaw)); return jsonResult({ versionA: aRaw, versionB: bRaw, comparison: result < 0 ? "versionA is older" : result > 0 ? "versionA is newer" : "versions are equal", order: result, note: "Build metadata is ignored; prerelease versions sort before the corresponding stable release." }, "semver-comparison.json"); }
    case "ipv4-cidr-calculator": { const raw = String(options.cidr || text || "192.168.1.42/24"), match = raw.match(/^(.+)\/(\d{1,2})$/); if (!match) throw new Error("Enter an IPv4 CIDR such as 192.168.1.42/24."); const ip = ipToBigInt(match[1]), prefix = Number(match[2]); if (prefix > 32) throw new Error("IPv4 prefix must be between 0 and 32."); const mask = prefix === 0 ? 0n : (0xffff_ffffn << BigInt(32 - prefix)) & 0xffff_ffffn, network = ip & mask, broadcast = network | (0xffff_ffffn ^ mask), total = 2n ** BigInt(32 - prefix), hosts = prefix >= 31 ? total : total - 2n; return jsonResult({ address: match[1], prefix, subnetMask: bigintIp(mask), network: bigintIp(network), broadcast: bigintIp(broadcast), firstHost: prefix >= 31 ? bigintIp(network) : bigintIp(network + 1n), lastHost: prefix >= 31 ? bigintIp(broadcast) : bigintIp(broadcast - 1n), totalAddresses: total.toString(), usableHosts: hosts.toString() }, "ipv4-cidr.json"); }
    case "url-dns-inspector": { let url; try { url = new URL(text.trim()); } catch { throw new Error("Enter a complete URL to inspect."); } if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("Use an HTTP(S) URL without embedded credentials."); const report = { protocol: url.protocol, hostname: url.hostname, port: url.port || (url.protocol === "https:" ? "443" : "80"), pathname: url.pathname, queryParameters: [...url.searchParams].map(([name, value]) => ({ name, value })), fragmentPresent: Boolean(url.hash), dnsLookup: "Not requested" }; if (["Query public DNS", "Query Cloudflare DNS-over-HTTPS"].includes(options.lookup)) { const type = options.recordType || "A"; if (!/^(A|AAAA|CNAME|MX|TXT)$/.test(type)) throw new Error("Choose an A, AAAA, CNAME, MX, or TXT DNS record."); const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, ""), labels = hostname.split("."), reservedSuffixes = ["local", "localhost", "internal", "test", "example", "invalid", "onion"], reserved = hostname === "home.arpa" || labels.length < 2 || reservedSuffixes.some(suffix => hostname === suffix || hostname.endsWith(`.${suffix}`)); if (reserved || /^\d+(?:\.\d+){3}$/.test(hostname) || hostname.includes(":")) throw new Error("Only public DNS hostnames are queried."); const response = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=${type}`, { headers: { accept: "application/dns-json" }, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" }); if (!response.ok) throw new Error(`Public DNS lookup returned HTTP ${response.status}.`); const dns = await response.json(); report.dnsLookup = { provider: "Cloudflare public DNS-over-HTTPS", type, status: dns.Status, answers: (dns.Answer || []).slice(0, 50).map(({ name, type: answerType, data, TTL }) => ({ name, type: answerType, data, ttlSeconds: TTL })), note: "Only the hostname and selected record type were sent; DNS answers are untrusted external data." }; } return jsonResult(report, "url-inspection.json"); }
    case "chmod-calculator": { const raw = String(options.modeValue || text || "755").trim(); let mode; if (/^[0-7]{3,4}$/.test(raw)) mode = parseInt(raw, 8); else if (/^[-rwx]{9}$/.test(raw)) { mode = 0; for (let i = 0; i < 9; i++) if (raw[i] !== "-") mode |= 1 << (8 - i); } else throw new Error("Enter a three- or four-digit octal mode (for example 755) or nine-character rwx notation."); const symbolic = [6, 3, 0].map(shift => `${mode >> shift & 4 ? "r" : "-"}${mode >> shift & 2 ? "w" : "-"}${mode >> shift & 1 ? "x" : "-"}`).join(""); return jsonResult({ octal: mode.toString(8).padStart(3, "0"), decimal: mode, symbolic, command: `chmod ${mode.toString(8).padStart(3, "0")} PATH` }, "chmod-mode.json"); }
    case "devops-snippet-builder": { const service = String(options.service || "app").replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 40) || "app", template = options.template || "Docker Compose"; const snippets = { "Docker Compose": `services:\n  ${service}:\n    image: nginx:alpine\n    ports:\n      - "8080:80"\n    restart: unless-stopped\n`, Nginx: `server {\n    listen 80;\n    server_name example.test;\n    location / {\n        proxy_pass http://127.0.0.1:3000;\n        proxy_set_header Host $host;\n    }\n}\n`, "GitHub Actions": `name: ${service} CI\non:\n  push:\n    branches: [main]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci\n      - run: npm test\n`, Shell: `#!/usr/bin/env sh\nset -eu\nprintf '%s\\n' ${shellQuote(`Starting ${service}`)}\n` }; return plainResult(snippets[template] || snippets["Docker Compose"], template === "Shell" ? "starter.sh" : template === "GitHub Actions" ? "workflow.yml" : template === "Nginx" ? "nginx.conf" : "compose.yml"); }
    case "browser-cli-sandbox": return plainResult(runSandbox(text, options), "sandbox-output.txt");
    case "code-expression-sandbox": { const result = evaluateSafeExpression(text); return jsonResult({ expression: text, value: result, type: result === null ? "null" : typeof result, note: "Evaluated by a small parser with no eval, file, device, or network access." }, "expression-result.json"); }
    case "code-diff-viewer": { const result = shortDiff(text, options.compareText || ""); return jsonResult(result, "code-diff.json"); }
    case "string-escaper-tool": { const target = options.target || "JSON", output = target === "JSON" || target === "JavaScript" ? JSON.stringify(text).slice(1, -1) : target === "HTML" ? text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;") : target === "URL component" ? encodeURIComponent(text) : text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); return plainResult(output, "escaped-string.txt"); }
    case "unicode-codepoint-inspector": { const output = [...text].map((character, index) => { const codePoint = character.codePointAt(0), bytes = [...new TextEncoder().encode(character)].map(byte => byte.toString(16).padStart(2, "0")).join(" "); return { index, character, codePoint: `U+${codePoint.toString(16).toUpperCase().padStart(codePoint <= 0xffff ? 4 : 5, "0")}`, decimal: codePoint, utf8Hex: options.includeUtf8 === false ? undefined : bytes, category: /\p{L}/u.test(character) ? "letter" : /\p{N}/u.test(character) ? "number" : /\s/u.test(character) ? "whitespace" : "symbol or mark" }; }); return jsonResult(output, "unicode-codepoints.json"); }
    case "hex-dump-viewer": { const bytes = await safeFileBytes(file, text); if (bytes.length > 256_000) throw new Error("Hex dump is limited to the first 256,000 bytes."); const width = Math.floor(Math.max(4, Math.min(32, num(options, "bytesPerRow", 16)))); const rows = []; for (let offset = 0; offset < bytes.length; offset += width) { const row = bytes.subarray(offset, offset + width), hex = [...row].map(value => value.toString(16).padStart(2, "0")).join(" ").padEnd(width * 3 - 1, " "), ascii = [...row].map(value => value >= 32 && value < 127 ? String.fromCharCode(value) : ".").join(""); rows.push(`${offset.toString(16).padStart(8, "0")}  ${hex}  |${ascii}|`); } return plainResult(rows.join("\n") || "(empty input)", "hex-dump.txt"); }
    case "mock-data-generator": { const spec = String(options.fields || "name:string\nage:number\nactive:boolean").split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => { const [name, type = "string"] = line.split(":").map(part => part.trim()); if (!/^[A-Za-z_$][\w$]{0,63}$/.test(name)) throw new Error(`Invalid mock field name: ${name}`); if (!/^(string|number|integer|boolean|bool|email|uuid|date|url)$/i.test(type)) throw new Error(`Unsupported mock type: ${type}`); return [name, type]; }); if (!spec.length || spec.length > 50) throw new Error("Provide between one and 50 fields."); const count = Math.floor(Math.max(1, Math.min(100, num(options, "rows", 10)))), data = Array.from({ length: count }, (_, index) => Object.fromEntries(spec.map(([name, type]) => [name, mockValue(type, index, name)]))); return jsonResult(data, "mock-data.json"); }
    case "api-schema-formatter": { const value = parseJson(text, "API schema"), mode = options.mode || "Format"; if (mode === "Format") return textResult(JSON.stringify(value, null, 2), "api-schema.json", "application/json"); const paths = value.paths && typeof value.paths === "object" ? Object.entries(value.paths) : [], endpoints = paths.flatMap(([path, methods]) => Object.entries(methods || {}).filter(([method]) => ["get", "post", "put", "patch", "delete", "head", "options"].includes(method.toLowerCase())).map(([method, detail]) => ({ method: method.toUpperCase(), path, summary: detail?.summary || detail?.operationId || "" }))); return jsonResult({ title: value.info?.title || value.name || "API", version: value.info?.version || "", openApiVersion: value.openapi || value.swagger || "", pathCount: paths.length, endpointCount: endpoints.length, endpoints: endpoints.slice(0, 500), schemaCount: Object.keys(value.components?.schemas || value.definitions || {}).length }, "api-schema-summary.json"); }
    case "robots-meta-tag-generator": { const allowIndex = options.allowIndex !== false, allowFollow = options.allowFollow !== false, directives = `${allowIndex ? "Allow" : "Disallow"}: /\n${allowFollow ? "# Crawling links is permitted" : "# Crawling links is restricted"}\n`, meta = `<meta name="robots" content="${allowIndex ? "index" : "noindex"},${allowFollow ? "follow" : "nofollow"}">\n`; return plainResult(`${directives}\n${meta}`, "robots-and-meta.txt"); }
    case "csp-headers-builder": { const directives = new Map([ ["default-src", ["'self'"]], ["object-src", ["'none'"]], ["base-uri", ["'self'"]], ["frame-ancestors", ["'self'"]] ]); for (const line of String(options.directives || "").split(/\r?\n/).filter(Boolean)) { const [name, ...values] = line.trim().split(/\s+/); if (!/^[a-z][a-z0-9-]{0,40}$/.test(name) || !values.length || values.some(value => /[;\r\n]/.test(value))) throw new Error(`Invalid CSP directive line: ${line}`); directives.set(name, values); } const header = [...directives].map(([name, values]) => `${name} ${values.join(" ")}`).join("; "); return plainResult(`Content-Security-Policy: ${header}`, "content-security-policy.txt"); }
    case "webhook-payload-tester": { const payload = parseJson(text, "Webhook payload"), headers = parseJson(options.headers || "{}", "Headers"); if (!headers || Array.isArray(headers) || typeof headers !== "object") throw new Error("Headers must be a JSON object."); const path = codepointPath(options.eventPath || "type"), event = getPath(payload, path); return jsonResult({ validJson: true, eventPath: options.eventPath || "type", eventType: event.found ? event.value : null, eventFound: event.found, headerNames: Object.keys(headers), payloadKeys: payload && typeof payload === "object" && !Array.isArray(payload) ? Object.keys(payload) : [], payload, note: "Payload is inspected locally and was not sent to a webhook." }, "webhook-payload-report.json"); }
    case "keycode-event-inspector": return jsonResult({ lastEvent: options.lastKeyEvent || null, capturedEvents: options.keyEvents || [], note: "Key events are observed only while the local test area has focus." }, "key-events.json");
    case "user-agent-inspector": { const nav = globalThis.navigator || {}, data = nav.userAgentData; return jsonResult({ userAgent: nav.userAgent || "unavailable", language: nav.language || "unknown", languages: nav.languages || [], platform: nav.platform || "unknown", online: nav.onLine ?? null, cookiesEnabled: nav.cookieEnabled ?? null, userAgentData: options.includeClientHints && data ? { brands: data.brands || [], mobile: data.mobile, platform: data.platform } : undefined, note: "This summary is read locally and is not transmitted as a fingerprint." }, "browser-agent.json"); }
    case "benchmark-time-estimator": { const size = num(options, "inputSize", 1_000_000), throughput = num(options, "throughput", 1_000_000), growth = num(options, "growthFactor", 1); if (size < 0 || throughput <= 0 || growth <= 0) throw new Error("Input size must be nonnegative; throughput and growth must be positive."); const seconds = size / throughput * growth; return jsonResult({ inputSize: size, unitsPerSecond: throughput, growthFactor: growth, estimatedSeconds: seconds, estimatedMinutes: seconds / 60, note: "Simple linear estimate; real workloads can scale nonlinearly." }, "runtime-estimate.json"); }
    case "secret-entropy-analyzer": { const secret = nonEmpty(text, "a sample secret"); if (secret.length > 10000) throw new Error("Secret sample is limited to 10,000 characters."); let pool = 0; if (/[a-z]/.test(secret)) pool += 26; if (/[A-Z]/.test(secret)) pool += 26; if (/\d/.test(secret)) pool += 10; if (/[^A-Za-z0-9]/.test(secret)) pool += 33; const entropyBits = secret.length * Math.log2(Math.max(1, pool)); const frequencies = new Map(); for (const char of secret) frequencies.set(char, (frequencies.get(char) || 0) + 1); const shannonBitsPerChar = -[...frequencies.values()].reduce((sum, count) => { const p = count / [...secret].length; return sum + p * Math.log2(p); }, 0); return jsonResult({ lengthCharacters: [...secret].length, estimatedCharacterPool: pool, theoreticalEntropyBits: Number(entropyBits.toFixed(2)), observedShannonBitsPerCharacter: Number(shannonBitsPerChar.toFixed(2)), repeatedCharacters: [...frequencies.values()].some(count => count > 1), note: "This rough local estimate does not test breach databases or password reuse. The secret is not stored or transmitted." }, "secret-entropy.json"); }
    case "changelog-formatter": { const source = nonEmpty(text, "release notes"), groups = { Added: [], Changed: [], Deprecated: [], Removed: [], Fixed: [], Security: [] }; let current = "Added"; for (const line of source.split(/\r?\n/)) { const heading = line.match(/^\s*(?:#{1,3}\s*)?(Added|Changed|Deprecated|Removed|Fixed|Security)\s*:??\s*$/i); if (heading) current = Object.keys(groups).find(key => key.toLowerCase() === heading[1].toLowerCase()); else if (line.trim()) groups[current].push(line.replace(/^\s*[-*]\s*/, "").trim()); } const sections = Object.entries(groups).filter(([, entries]) => entries.length).map(([name, entries]) => `### ${name}\n${entries.map(item => `- ${item}`).join("\n")}`).join("\n\n"); const output = options.style === "Release notes" ? `# Release notes\n\n${sections}\n` : `# Changelog\n\nAll notable changes are documented here.\n\n## [Unreleased]\n\n${sections}\n`; return plainResult(output, "changelog.md"); }
    default: throw new Error(`The developer tool processor for “${slug}” is not registered.`);
  }
}
