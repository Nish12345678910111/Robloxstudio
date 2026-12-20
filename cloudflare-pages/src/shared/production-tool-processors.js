const ROBLOX_BRICK_COLORS = Object.freeze([
  ["Bright red", 196, 40, 28], ["Bright blue", 13, 105, 172], ["Bright green", 75, 151, 75], ["Bright yellow", 245, 205, 48],
  ["Bright orange", 218, 133, 65], ["Bright violet", 107, 50, 124], ["Really black", 17, 17, 17], ["White", 242, 243, 243],
  ["Medium stone grey", 163, 162, 165], ["Dark stone grey", 99, 95, 98], ["Hot pink", 255, 0, 191], ["Toothpaste", 0, 255, 255],
  ["New Yeller", 255, 255, 0], ["Lime green", 0, 255, 0], ["Deep orange", 255, 176, 0], ["Royal purple", 98, 37, 209],
]);
const ENCHANTMENTS = new Set(["sharpness", "smite", "unbreaking", "efficiency", "fortune", "silk_touch", "mending", "protection", "fire_protection", "feather_falling", "power", "punch", "infinity", "looting"]);
const ARMOR_PATTERNS = ["sentry", "dune", "coast", "wild", "ward", "eye", "vex", "tide", "snout", "rib", "spire", "wayfinder", "shaper", "silence", "raiser", "host", "flow", "bolt"];
const ARMOR_MATERIALS = ["quartz", "iron", "netherite", "redstone", "copper", "gold", "emerald", "diamond", "lapis", "amethyst"];
const COLOR_NAMES = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];

const makeResult = (text, filename = "output.txt", mimeType = "text/plain;charset=utf-8", extra = {}) => ({ text: String(text ?? ""), filename, mimeType, ...extra });
const textBytes = value => new TextEncoder().encode(String(value ?? "")).byteLength;
const escapeHtml = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const toNumber = (value, label, { min = -Infinity, max = Infinity, integer = false } = {}) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max || integer && !Number.isInteger(number)) throw new Error(`${label} must be ${integer ? "a whole number" : "a number"} from ${min} to ${max}.`);
  return number;
};
function safeJson(value, label = "JSON") { try { return JSON.parse(String(value || "")); } catch (error) { throw new Error(`${label} is not valid: ${error.message}`); } }
function xmlEscape(value) { return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;"); }
function decodeBase32(text) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const source = String(text || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  if (!source) throw new Error("Enter a Base32 authenticator secret.");
  let bits = "";
  for (const char of source) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error("The secret contains a character outside the Base32 alphabet.");
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) bytes.push(Number.parseInt(bits.slice(index, index + 8), 2));
  return new Uint8Array(bytes);
}
function randomInt(maximum) {
  if (!globalThis.crypto?.getRandomValues) return Math.floor(Math.random() * maximum);
  const value = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / maximum) * maximum;
  do { globalThis.crypto.getRandomValues(value); } while (value[0] >= limit);
  return value[0] % maximum;
}
function concatBytes(parts) {
  const total = parts.reduce((size, part) => size + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.length; }
  return output;
}
function uint32Bytes(value) {
  return new Uint8Array([(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
}
function sshString(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  return concatBytes([uint32Bytes(bytes.length), bytes]);
}
function decodeBase64Url(value) {
  const normalized = String(value || "").replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
function base64Bytes(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
function sshMpint(value) {
  let bytes = decodeBase64Url(value);
  let start = 0;
  while (start < bytes.length && bytes[start] === 0) start += 1;
  bytes = bytes.slice(start);
  if (!bytes.length) return sshString(new Uint8Array(0));
  if (bytes[0] & 0x80) bytes = concatBytes([new Uint8Array([0]), bytes]);
  return sshString(bytes);
}
function opensshKeypair(jwk, algorithm) {
  const ed25519 = algorithm === "ed25519";
  const keyType = ed25519 ? "ssh-ed25519" : "ssh-rsa";
  const publicFields = ed25519
    ? [sshString(keyType), sshString(decodeBase64Url(jwk.x))]
    : [sshString(keyType), sshMpint(jwk.e), sshMpint(jwk.n)];
  const publicBlob = concatBytes(publicFields);
  const comment = "nish-browser-generated";
  const privateFields = ed25519
    ? [sshString(keyType), sshString(decodeBase64Url(jwk.x)), sshString(concatBytes([decodeBase64Url(jwk.d), decodeBase64Url(jwk.x)])), sshString(comment)]
    : [sshString(keyType), sshMpint(jwk.n), sshMpint(jwk.e), sshMpint(jwk.d), sshMpint(jwk.qi), sshMpint(jwk.p), sshMpint(jwk.q), sshString(comment)];
  const check = globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
  let privateBlock = concatBytes([uint32Bytes(check), uint32Bytes(check), ...privateFields]);
  const paddingLength = (8 - (privateBlock.length % 8)) % 8;
  if (paddingLength) privateBlock = concatBytes([privateBlock, Uint8Array.from({ length: paddingLength }, (_, index) => index + 1)]);
  const container = concatBytes([
    new TextEncoder().encode("openssh-key-v1\0"),
    sshString("none"), sshString("none"), sshString(new Uint8Array(0)), uint32Bytes(1), sshString(publicBlob), sshString(privateBlock),
  ]);
  const encoded = base64Bytes(container).match(/.{1,70}/g).join("\n");
  return {
    publicKeyOpenSSH: `${keyType} ${base64Bytes(publicBlob)} ${comment}`,
    privateKeyOpenSSH: `-----BEGIN OPENSSH PRIVATE KEY-----\n${encoded}\n-----END OPENSSH PRIVATE KEY-----\n`,
  };
}
function formatColor3(input) {
  let rgb;
  const source = String(input || "").trim();
  const hex = source.match(/^#?([\da-f]{3}|[\da-f]{6})$/i);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3) digits = [...digits].map(char => char + char).join("");
    rgb = digits.match(/.{2}/g).map(pair => Number.parseInt(pair, 16));
  } else {
    const match = source.match(/^\s*(?:rgb\s*\()?\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*\)?\s*$/i);
    if (!match) throw new Error("Enter a 3- or 6-digit HEX color, or three RGB values.");
    rgb = match.slice(1).map(Number);
  }
  if (rgb.some(value => value < 0 || value > 255)) throw new Error("RGB channel values must be from 0 to 255.");
  const hexOut = `#${rgb.map(value => value.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  const linear = rgb.map(value => { const channel = value / 255; return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4; });
  const lab = (() => {
    const [r, g, b] = linear;
    const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
    const y = (r * 0.2126 + g * 0.7152 + b * 0.0722);
    const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
    const f = value => value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116;
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
  })();
  const brick = ROBLOX_BRICK_COLORS.map(([name, ...color]) => {
    const candidate = color.map(value => { const channel = value / 255; return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4; });
    const x = (candidate[0] * 0.4124 + candidate[1] * 0.3576 + candidate[2] * 0.1805) / 0.95047;
    const y = candidate[0] * 0.2126 + candidate[1] * 0.7152 + candidate[2] * 0.0722;
    const z = (candidate[0] * 0.0193 + candidate[1] * 0.1192 + candidate[2] * 0.9505) / 1.08883;
    const f = value => value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116;
    const other = [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
    return { name, distance: Math.hypot(lab[0] - other[0], lab[1] - other[1], lab[2] - other[2]) };
  }).sort((a, b) => a.distance - b.distance)[0].name;
  const decimal = rgb[0] * 65536 + rgb[1] * 256 + rgb[2];
  return { rgb, hex: hexOut, decimal, brickColor: brick };
}
function parseSubtitleTime(value) {
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!match) throw new Error(`Could not parse subtitle timestamp: ${value}`);
  const milliseconds = Number(match[4].padEnd(3, "0"));
  return (((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000) + milliseconds;
}
function renderSubtitleTime(milliseconds, separator = ",") {
  const safe = Math.max(0, Math.round(milliseconds));
  const ms = safe % 1000;
  const seconds = Math.floor(safe / 1000);
  const s = seconds % 60;
  const minutes = Math.floor(seconds / 60);
  const m = minutes % 60;
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${separator}${String(ms).padStart(3, "0")}`;
}
function shiftSubtitles(source, offsetMs, format) {
  const text = String(source || "").replace(/^\uFEFF/, "").replace(/\r/g, "");
  const offset = toNumber(offsetMs, "Time offset", { min: -86_400_000, max: 86_400_000, integer: true });
  if (!text.trim()) throw new Error("Paste SRT or WebVTT subtitle text first.");
  const lines = text.split("\n");
  let timestampCount = 0;
  const updated = lines.map(line => line.replace(/(\d{1,2}:\d{2}:\d{2})[,.](\d{1,3})\s+-->\s+(\d{1,2}:\d{2}:\d{2})[,.](\d{1,3})/g, (_full, left, leftMs, right, rightMs) => {
    timestampCount += 1;
    const leftValue = parseSubtitleTime(`${left},${leftMs}`) + offset;
    const rightValue = parseSubtitleTime(`${right},${rightMs}`) + offset;
    if (leftValue < 0 || rightValue < 0) throw new Error("The time shift would move a subtitle before 00:00:00.");
    const separator = format === "vtt" ? "." : ",";
    return `${renderSubtitleTime(leftValue, separator)} --> ${renderSubtitleTime(rightValue, separator)}`;
  }));
  if (!timestampCount) throw new Error("No SRT or WebVTT time ranges were found.");
  let output = updated.join("\n");
  if (format === "vtt") output = `${output.replace(/^WEBVTT\s*/i, "").trimStart()}`.startsWith("WEBVTT") ? output : `WEBVTT\n\n${output}`;
  return output;
}
function cleanUrl(source, stripAllTracking = false) {
  try {
    const url = new URL(String(source || "").trim());
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|dclid|msclkid|igshid|si|mc_cid|mc_eid|ref_src|feature)$/i.test(key) || stripAllTracking && /^(ref|source|campaign|tracking)/i.test(key)) url.searchParams.delete(key);
    }
    url.hash = "";
    return url.href;
  } catch { throw new Error("Enter a complete URL that starts with https:// or http://."); }
}
function normalizeHex(value, fallback = "#5865F2") {
  const source = String(value || fallback).trim();
  if (!/^#?(?:[\da-f]{3}|[\da-f]{6})$/i.test(source)) throw new Error("Enter a valid 3- or 6-digit HEX color.");
  let hex = source.replace(/^#/, "");
  if (hex.length === 3) hex = [...hex].map(char => char + char).join("");
  return `#${hex.toUpperCase()}`;
}
function safeExpression(source) {
  const tokens = String(source || "").match(/(?:\d+(?:\.\d*)?|\.\d+)|(?:[A-Za-z]+)|[()+\-*/^,]/g) || [];
  const compact = String(source || "").replace(/\s+/g, "");
  if (!tokens.length || tokens.join("") !== compact) throw new Error("Use numbers, parentheses, + − × ÷, ^, pi, e, and functions such as sin, cos, sqrt, log, ln, and abs.");
  let index = 0;
  const peek = () => tokens[index];
  const take = () => tokens[index++];
  const functionNames = { sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, sqrt: Math.sqrt, abs: Math.abs, log: Math.log10, ln: Math.log, floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max };
  function primary() {
    const token = take();
    if (token === "+") return primary();
    if (token === "-") return -primary();
    if (token === "(") { const value = expression(); if (take() !== ")") throw new Error("Close every parenthesis."); return value; }
    if (/^(?:\d|\.)/.test(token || "")) return Number(token);
    if (token?.toLowerCase() === "pi") return Math.PI;
    if (token?.toLowerCase() === "e") return Math.E;
    const fn = functionNames[token?.toLowerCase()];
    if (fn) {
      if (take() !== "(") throw new Error(`${token} must be followed by parentheses.`);
      const args = [expression()];
      while (peek() === ",") { take(); args.push(expression()); }
      if (take() !== ")") throw new Error("Close every function call with a parenthesis.");
      return fn(...args);
    }
    throw new Error(`Unexpected token: ${token || "end of expression"}.`);
  }
  function power() { let value = primary(); if (peek() === "^") { take(); value **= unary(); } return value; }
  function unary() { return power(); }
  function product() { let value = unary(); while (["*", "/"].includes(peek())) { const op = take(); const right = unary(); value = op === "*" ? value * right : value / right; } return value; }
  function expression() { let value = product(); while (["+", "-"].includes(peek())) { const op = take(); const right = product(); value = op === "+" ? value + right : value - right; } return value; }
  const result = expression();
  if (index !== tokens.length) throw new Error(`Unexpected token: ${tokens[index]}.`);
  if (!Number.isFinite(result)) throw new Error("The result is not a finite number.");
  return result;
}

export async function runProductionProcessor(kind, values = {}, file = null) {
  const v = values;
  switch (kind) {
    case "luau": {
      const source = String(v.source || "");
      if (!source.trim()) throw new Error("Paste Luau code to format.");
      const mode = v.mode || "format";
      if (mode === "minify") {
        const minified = source.replace(/--\[\[[\s\S]*?\]\]/g, "").replace(/--[^\n]*/g, "").replace(/[\t ]+/g, " ").replace(/\s*([=+*%^,{}()[\]:])\s*/g, "$1").replace(/\n+/g, "\n").trim();
        return makeResult(minified, "formatted.luau", "text/plain;charset=utf-8");
      }
      const lines = source.replace(/\r/g, "").split("\n");
      let depth = 0;
      const output = lines.map(raw => {
        const line = raw.trim();
        if (!line) return "";
        const closes = /^(end\b|until\b|\}|\))/i.test(line);
        const begins = /^(elseif\b|else\b)/i.test(line);
        const level = Math.max(0, depth - (closes || begins ? 1 : 0));
        const formatted = `${"  ".repeat(level)}${line}`;
        if (/\b(function|then|do|repeat)\b[^\n]*$/.test(line) && !/\bend\s*$/.test(line)) depth += 1;
        if (/^end\b|^until\b/.test(line)) depth = Math.max(0, depth - 1);
        if (line.endsWith("}")) depth = Math.max(0, depth - 1);
        return formatted;
      }).join("\n");
      return makeResult(output.trim(), "formatted.luau", "text/plain;charset=utf-8", { note: "Indentation is a lightweight formatter, not a complete Luau parser." });
    }
    case "color3": {
      const color = formatColor3(v.color);
      return makeResult(JSON.stringify({ ...color, code: [`Color3.fromRGB(${color.rgb.join(", ")})`, `Color3.new(${color.rgb.map(channel => (channel / 255).toFixed(4)).join(", ")})`, `Color3.fromHex("${color.hex}")`], note: "BrickColor result is the nearest entry in a compact reference palette." }, null, 2), "roblox-color3.json", "application/json;charset=utf-8");
    }
    case "robux": {
      const price = toNumber(v.price || 0, "Buyer price", { min: 0, max: 1_000_000_000, integer: true });
      const target = toNumber(v.target || 0, "Target creator payout", { min: 0, max: 1_000_000_000, integer: true });
      const devexRate = toNumber(v.devexRate || 0.0035, "DevEx USD per Robux", { min: 0, max: 10 });
      const earnings = Math.floor(price * 0.7);
      const buyerPriceForTarget = Math.ceil(target / 0.7);
      return makeResult(JSON.stringify({ buyerPriceRobux: price, estimatedCreatorProceedsRobux: earnings, estimatedMarketplaceFeeRobux: price - earnings, proceedsForDevExUSD: Number((earnings * devexRate).toFixed(2)), desiredCreatorProceedsRobux: target, estimatedBuyerPriceForTarget: buyerPriceForTarget, devexRateUSDPerRobux: devexRate, note: "Illustrative 70/30 marketplace split; eligible items, rounding and Roblox DevEx rates can change. Enter the current DevEx rate shown in Roblox's official documentation." }, null, 2), "roblox-robux-estimate.json", "application/json;charset=utf-8");
    }
    case "clothing-template":
    case "safe-zone": {
      if (!file) throw new Error("Choose an image file from this device.");
      const bitmap = await createImageBitmap(file);
      const result = makeResult(JSON.stringify({ fileName: file.name, fileBytes: file.size, width: bitmap.width, height: bitmap.height, expectedTemplate: kind === "clothing-template" ? "585 × 559 px reference template" : "9:16 vertical source recommended", note: "The image is inspected and previewed locally; the overlay is a visual guide, not a 3D rig or platform validation." }, null, 2), "local-image-inspection.json", "application/json;charset=utf-8", { previewImage: true, width: bitmap.width, height: bitmap.height });
      bitmap.close?.();
      return result;
    }
    case "rig-reference": {
      const rig = v.rig || "R15";
      const parts = rig === "R6" ? [
        ["HumanoidRootPart", "Torso", "RootJoint", "0.0, 0.0, 0.0"], ["Torso", "Head", "Neck", "0.0, 1.0, 0.0"], ["Torso", "Left Arm", "Left Shoulder", "-1.0, 0.5, 0.0"], ["Torso", "Right Arm", "Right Shoulder", "1.0, 0.5, 0.0"], ["Torso", "Left Leg", "Left Hip", "-0.5, -1.0, 0.0"], ["Torso", "Right Leg", "Right Hip", "0.5, -1.0, 0.0"],
      ] : [
        ["HumanoidRootPart", "LowerTorso", "Root", "0.0, 0.0, 0.0"], ["LowerTorso", "UpperTorso", "Waist", "0.0, 0.5, 0.0"], ["UpperTorso", "Head", "Neck", "0.0, 1.0, 0.0"], ["UpperTorso", "LeftUpperArm", "LeftShoulder", "-1.0, 0.5, 0.0"], ["UpperTorso", "RightUpperArm", "RightShoulder", "1.0, 0.5, 0.0"], ["LowerTorso", "LeftUpperLeg", "LeftHip", "-0.5, -1.0, 0.0"], ["LowerTorso", "RightUpperLeg", "RightHip", "0.5, -1.0, 0.0"],
      ];
      return makeResult(JSON.stringify({ rig, joints: parts.map(([part0, part1, motor6D, offset]) => ({ part0, part1, motor6D, referenceOffset: offset })), note: "Illustrative default joint names/offsets only. Exact Motor6D C0/C1 values vary by avatar rig, scale, and animation; inspect the live rig in Studio." }, null, 2), `roblox-${rig.toLowerCase()}-rig-reference.json`, "application/json;charset=utf-8");
    }
    case "tween": {
      const duration = toNumber(v.duration || 1, "Tween duration", { min: 0, max: 120 });
      const style = v.style || "Quad";
      const direction = v.direction || "Out";
      return makeResult(`local TweenService = game:GetService("TweenService")\nlocal tweenInfo = TweenInfo.new(${duration}, Enum.EasingStyle.${style}, Enum.EasingDirection.${direction})\nlocal tween = TweenService:Create(target, tweenInfo, { Position = goalPosition })\ntween:Play()`, "roblox-tween-info.luau");
    }
    case "udim2": {
      const parentWidth = toNumber(v.parentWidth, "Parent width", { min: 1, max: 1_000_000 });
      const parentHeight = toNumber(v.parentHeight, "Parent height", { min: 1, max: 1_000_000 });
      const width = toNumber(v.width, "Target width", { min: -1_000_000, max: 1_000_000 });
      const height = toNumber(v.height, "Target height", { min: -1_000_000, max: 1_000_000 });
      const x = toNumber(v.x || 0, "X offset", { min: -1_000_000, max: 1_000_000 });
      const y = toNumber(v.y || 0, "Y offset", { min: -1_000_000, max: 1_000_000 });
      const code = `UDim2.new(${(width / parentWidth).toFixed(4)}, ${Math.round(width)}, ${(height / parentHeight).toFixed(4)}, ${Math.round(height)})`;
      return makeResult(JSON.stringify({ widthScale: width / parentWidth, widthOffset: width, heightScale: height / parentHeight, heightOffset: height, position: `UDim2.new(0, ${x}, 0, ${y})`, size: code, example: `frame.Size = ${code}`, note: "Scale ratios are based on the parent dimensions entered; offsets remain pixel values." }, null, 2), "roblox-udim2.txt", "application/json;charset=utf-8");
    }
    case "datastore": {
      const source = String(v.json || "");
      const parsed = safeJson(source, "Player save JSON");
      const encoded = JSON.stringify(parsed);
      const bytes = textBytes(encoded);
      const limit = 4 * 1024 * 1024;
      const reads = toNumber(v.reads || 0, "Reads per minute", { min: 0, max: 10_000_000 });
      const writes = toNumber(v.writes || 0, "Writes per minute", { min: 0, max: 10_000_000 });
      const budget = toNumber(v.budget || 60, "Assumed per-minute request budget", { min: 1, max: 10_000_000 });
      return makeResult(JSON.stringify({ jsonBytesUtf8: bytes, referenceKeyLimitBytes: limit, withinReferenceLimit: bytes <= limit, percentageOfLimit: Number((bytes / limit * 100).toFixed(2)), readsPerMinute: reads, writesPerMinute: writes, totalRequestsPerMinute: reads + writes, enteredBudgetPerMinute: budget, withinEnteredBudget: reads + writes <= budget, note: "This is a planning estimate. Actual Roblox DataStore request budgets and value limits depend on API, experience and current platform rules." }, null, 2), "roblox-datastore-budget.json", "application/json;charset=utf-8");
    }
    case "asset-ids": {
      const ids = [...new Set((String(v.ids || "").match(/\d{3,20}/g) || []).map(value => value.replace(/^0+(?=\d)/, "")))];
      if (!ids.length) throw new Error("Paste numeric asset IDs or Roblox asset links.");
      return makeResult(JSON.stringify({ ids, uris: ids.map(id => `rbxassetid://${id}`), lua: `local assetIds = {\n${ids.map(id => `    "rbxassetid://${id}",`).join("\n")}\n}` }, null, 2), "roblox-asset-ids.json", "application/json;charset=utf-8");
    }
    case "icon-crop": {
      if (!file) throw new Error("Choose a local image to crop.");
      const bitmap = await createImageBitmap(file);
      try {
        const size = 512;
        const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas is unavailable in this browser.");
        const edge = Math.min(bitmap.width, bitmap.height);
        const sx = Math.floor((bitmap.width - edge) / 2); const sy = Math.floor((bitmap.height - edge) / 2);
        context.save(); context.beginPath(); context.arc(size / 2, size / 2, size * 0.47, 0, Math.PI * 2); context.clip();
        context.drawImage(bitmap, sx, sy, edge, edge, 0, 0, size, size); context.restore();
        const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Could not export the PNG.")), "image/png"));
        return makeResult(`Created a 512 × 512 circular safe-zone PNG locally.\nInput: ${file.name} · ${bitmap.width} × ${bitmap.height}px\nNo file was uploaded.`, "roblox-icon-512.png", "image/png", { blob, previewImage: true, width: size, height: size });
      } finally { bitmap.close?.(); }
    }
    case "payout": {
      const amount = toNumber(v.amount, "Robux pool", { min: 0, max: 1_000_000_000, integer: true });
      const rows = String(v.members || "Builder|40\nScripter|35\nUI Designer|25").split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
        const [name, rawPercent] = line.split("|");
        const percent = Number(rawPercent);
        if (!name?.trim() || !Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error(`Invalid collaborator row: ${line}. Use Name|Percent.`);
        return { name: name.trim(), percent };
      });
      const totalPercent = rows.reduce((sum, row) => sum + row.percent, 0);
      const payouts = rows.map(row => ({ ...row, robux: Math.floor(amount * row.percent / 100) }));
      const allocated = payouts.reduce((sum, row) => sum + row.robux, 0);
      return makeResult(JSON.stringify({ poolRobux: amount, totalPercent, percentBalanced: Math.abs(totalPercent - 100) < 0.0001, payouts, unallocatedRemainderRobux: amount - allocated, note: "Integer Robux shares are rounded down; assign any remainder manually." }, null, 2), "roblox-group-payouts.json", "application/json;charset=utf-8");
    }
    case "richtext": {
      const text = String(v.text || "");
      if (!text) throw new Error("Enter a chat tag or message first.");
      const first = normalizeHex(v.startColor || "#58C9FF"); const second = normalizeHex(v.endColor || "#9B59FF");
      const a = first.match(/[\da-f]{2}/gi).map(value => Number.parseInt(value, 16)); const b = second.match(/[\da-f]{2}/gi).map(value => Number.parseInt(value, 16));
      const characters = [...text];
      const html = characters.map((character, index) => {
        const ratio = characters.length < 2 ? 0 : index / (characters.length - 1);
        const color = `#${a.map((value, channel) => Math.round(value + (b[channel] - value) * ratio).toString(16).padStart(2, "0")).join("")}`;
        const tag = `<font color="${color}">${escapeHtml(character)}</font>`;
        return v.bold ? `<b>${tag}</b>` : tag;
      }).join("");
      const wrapped = v.italic ? `<i>${html}</i>` : html;
      return makeResult(wrapped, "roblox-richtext.txt");
    }
    case "minecraft-motd": {
      const text = String(v.text || "CraftCore Server");
      const start = normalizeHex(v.startColor || "#58C9FF").slice(1); const end = normalizeHex(v.endColor || "#9B59FF").slice(1);
      const a = start.match(/.{2}/g).map(value => Number.parseInt(value, 16)); const b = end.match(/.{2}/g).map(value => Number.parseInt(value, 16));
      const chars = [...text];
      const miniMessage = `<gradient:#${start}:#${end}>${text.replaceAll("<", "\\<").replaceAll(">", "\\>")}</gradient>`;
      const sectionCodes = chars.map((char, index) => { const r = chars.length < 2 ? 0 : index / (chars.length - 1); const color = a.map((value, channel) => Math.round(value + (b[channel] - value) * r).toString(16).padStart(2, "0")).join(""); return `§x§${color.split("").join("§")}${char}`; }).join("");
      return makeResult(JSON.stringify({ preview: text, miniMessage, legacyRgb: sectionCodes, serverProperties: `motd=${sectionCodes}`, note: "RGB section-code support depends on the Minecraft server/client version. MiniMessage requires a compatible plugin/server." }, null, 2), "minecraft-motd.json", "application/json;charset=utf-8");
    }
    case "minecraft-command": {
      const item = String(v.item || "minecraft:diamond_sword").toLowerCase();
      if (!/^minecraft:[a-z0-9_./-]+$/.test(item)) throw new Error("Use an item ID like minecraft:diamond_sword.");
      const count = toNumber(v.count || 1, "Item count", { min: 1, max: 99, integer: true });
      const name = String(v.name || "").trim();
      const components = {};
      if (name) components.custom_name = JSON.stringify({ text: name });
      if (String(v.lore || "").trim()) components.lore = String(v.lore).split(/\r?\n/).filter(Boolean).map(line => JSON.stringify({ text: line }));
      const enchants = String(v.enchants || "").split(/[\s,]+/).filter(Boolean).map(entry => { const [key, levelText = "1"] = entry.split(":"); const safeKey = key.includes(":") ? key : `minecraft:${key}`; const level = Number(levelText); if (!/^minecraft:[a-z0-9_]+$/.test(safeKey) || !ENCHANTMENTS.has(safeKey.replace("minecraft:", "")) || !Number.isInteger(level) || level < 1 || level > 255) throw new Error(`Check enchantment ${entry}; use sharpness:5 or minecraft:unbreaking:3.`); return [safeKey, level]; });
      if (enchants.length) components.enchantments = Object.fromEntries(enchants);
      const data = Object.keys(components).length ? `[${Object.entries(components).map(([key, value]) => `${key}=${typeof value === "string" ? JSON.stringify(value) : JSON.stringify(value)}`).join(",")}]` : "";
      const command = `/give @p ${item}${data} ${count}`;
      return makeResult(JSON.stringify({ command, item, count, components, note: "Command component syntax targets modern Java Edition. Check your game version and permissions." }, null, 2), "minecraft-command.txt", "application/json;charset=utf-8");
    }
    case "nether": {
      const x = toNumber(v.x, "X coordinate", { min: -30_000_000, max: 30_000_000 });
      const z = toNumber(v.z, "Z coordinate", { min: -30_000_000, max: 30_000_000 });
      const y = toNumber(v.y || 64, "Y coordinate", { min: -2048, max: 2048 });
      const direction = v.direction || "overworld-to-nether";
      const factor = direction === "overworld-to-nether" ? 1 / 8 : 8;
      const target = { x: Math.round(x * factor), y, z: Math.round(z * factor) };
      return makeResult(JSON.stringify({ source: { x, y, z, dimension: direction === "overworld-to-nether" ? "Overworld" : "Nether" }, linked: { ...target, dimension: direction === "overworld-to-nether" ? "Nether" : "Overworld" }, factor, tip: "Portal linking uses X/Z scaling and nearby portal search rules. Terrain, world borders, and existing portals can affect the actual link." }, null, 2), "minecraft-portal-coordinates.json", "application/json;charset=utf-8");
    }
    case "banner": {
      const color = v.baseColor || "white";
      const layers = String(v.layers || "stripe_center|red\ncreeper|black").split(/\r?\n/).filter(Boolean).map(line => { const [pattern, dye] = line.split("|").map(value => value.trim()); if (!/^[a-z0-9_]+$/.test(pattern || "") || !COLOR_NAMES.includes(dye)) throw new Error(`Invalid banner layer: ${line}. Use pattern|color.`); return { pattern, color: dye }; });
      const patternJson = layers.map(layer => `{pattern:"minecraft:${layer.pattern}",color:"minecraft:${layer.color}"}`).join(",");
      return makeResult(JSON.stringify({ preview: { baseColor: color, layers }, command: `/give @p minecraft:${color}_banner[minecraft:banner_patterns=[${patternJson}]] 1`, note: "Pattern IDs and command syntax can vary by Minecraft version; verify the exact IDs in your target release." }, null, 2), "minecraft-banner.json", "application/json;charset=utf-8");
    }
    case "server-properties": {
      const valuesOut = {
        "motd": String(v.motd || "A Minecraft Server").replace(/[\r\n]/g, " "),
        "max-players": String(toNumber(v.players || 20, "Max players", { min: 1, max: 100_000, integer: true })),
        "view-distance": String(toNumber(v.viewDistance || 10, "View distance", { min: 2, max: 32, integer: true })),
        "simulation-distance": String(toNumber(v.simulationDistance || 10, "Simulation distance", { min: 2, max: 32, integer: true })),
        "online-mode": String(Boolean(v.onlineMode)), "pvp": String(Boolean(v.pvp)), "white-list": String(Boolean(v.whitelist)),
        "difficulty": v.difficulty || "easy", "spawn-protection": String(toNumber(v.spawnProtection || 16, "Spawn protection", { min: 0, max: 100_000, integer: true })),
      };
      return makeResult(Object.entries(valuesOut).map(([key, value]) => `${key}=${value}`).join("\n") + "\n", "server.properties");
    }
    case "tellraw": {
      const component = { text: String(v.text || "Hello, Minecraft!"), color: v.color || "gold", bold: Boolean(v.bold), italic: Boolean(v.italic) };
      if (String(v.hover || "").trim()) component.hoverEvent = { action: "show_text", contents: { text: String(v.hover) } };
      const selector = String(v.selector || "@a").trim() || "@a";
      return makeResult(JSON.stringify({ json: component, command: `/tellraw ${selector} ${JSON.stringify(component)}`, titleCommand: `/title ${selector} title ${JSON.stringify(component)}` }, null, 2), "minecraft-tellraw.json", "application/json;charset=utf-8");
    }
    case "ticks": {
      const ticks = toNumber(v.ticks, "Ticks", { min: 0, max: 1_000_000_000 });
      return makeResult(JSON.stringify({ gameTicks: ticks, secondsAt20TPS: ticks / 20, minutes: ticks / 1200, redstoneTicks: ticks / 2, note: "Server lag can make real wall-clock duration longer than ideal 20 TPS time." }, null, 2), "minecraft-ticks.json", "application/json;charset=utf-8");
    }
    case "armor-trim": {
      const pattern = v.pattern || "sentry"; const material = v.material || "iron";
      if (!ARMOR_PATTERNS.includes(pattern) || !ARMOR_MATERIALS.includes(material)) throw new Error("Choose a listed trim pattern and material.");
      return makeResult(JSON.stringify({ pattern, material, commandExample: `/give @p minecraft:diamond_chestplate[minecraft:trim={pattern:"minecraft:${pattern}",material:"minecraft:${material}"}]`, note: "The preview is a name/combination explorer, not a rendered armor texture. Availability depends on game version." }, null, 2), "minecraft-armor-trim.json", "application/json;charset=utf-8");
    }
    case "minecraft-json": {
      const data = safeJson(v.json, "Whitelist / operator JSON");
      if (!Array.isArray(data)) throw new Error("The file must contain a JSON array.");
      const errors = data.flatMap((row, index) => !row || typeof row !== "object" || Array.isArray(row) || typeof row.name !== "string" || !row.name.trim() || typeof row.uuid !== "string" ? [`Entry ${index + 1} needs a name and UUID string.`] : []);
      if (errors.length) throw new Error(errors.join(" "));
      return makeResult(JSON.stringify({ valid: true, entries: data.length, normalized: data }, null, 2), "minecraft-list.json", "application/json;charset=utf-8");
    }
    case "minecraft-ram": {
      const players = toNumber(v.players || 20, "Expected concurrent players", { min: 1, max: 100_000, integer: true });
      const baseline = { paper: 2, purpur: 2, fabric: 1.5 }[v.serverType || "paper"];
      const extra = players * 0.08;
      const recommended = Math.ceil((baseline + extra) * 1.25);
      const flags = v.gc === "zgc" ? "-XX:+UseZGC -XX:+ZGenerational -XX:+AlwaysPreTouch" : "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC";
      return makeResult(JSON.stringify({ players, serverType: v.serverType || "paper", estimatedHeapGB: Number((baseline + extra).toFixed(1)), suggestedXmxGB: recommended, startupFlags: `java -Xms${Math.max(1, recommended - 1)}G -Xmx${recommended}G ${flags} -jar server.jar nogui`, note: "Planning estimate only. Plugins, world size, entity count, JVM, and server version strongly affect memory." }, null, 2), "minecraft-ram-estimate.json", "application/json;charset=utf-8");
    }
    case "world-border": {
      const radius = toNumber(v.radius || 1000, "World border radius", { min: 1, max: 30_000_000 });
      const diameter = radius * 2;
      const chunksWide = Math.ceil(diameter / 16);
      const chunks = chunksWide ** 2;
      const seconds = toNumber(v.chunksPerSecond || 20, "Chunky generation rate", { min: 0.01, max: 1_000_000 });
      return makeResult(JSON.stringify({ radiusBlocks: radius, diameterBlocks: diameter, squareAreaBlocks: diameter ** 2, estimatedChunks: chunks, chunksPerSecond: seconds, estimatedHours: Number((chunks / seconds / 3600).toFixed(2)), chunkyCommand: `/chunky radius ${radius}\n/chunky start`, note: "Square area estimate for planning; actual Chunky progress varies by server, terrain, storage, and generation settings." }, null, 2), "minecraft-world-border.json", "application/json;charset=utf-8");
    }
    case "minecraft-special-command": {
      const potion = String(v.potion || "minecraft:healing").toLowerCase();
      if (!/^minecraft:[a-z0-9_]+$/.test(potion)) throw new Error("Enter a potion effect ID such as minecraft:healing.");
      const seconds = toNumber(v.seconds || 30, "Effect duration", { min: 1, max: 1_000_000, integer: true });
      const amplifier = toNumber(v.amplifier || 0, "Effect amplifier", { min: 0, max: 255, integer: true });
      const command = `/give @p minecraft:potion[minecraft:potion_contents={custom_effects:[{id:"${potion}",duration:${seconds * 20},amplifier:${amplifier}}]}] 1`;
      return makeResult(JSON.stringify({ potionCommand: command, fireworkExample: `/give @p minecraft:firework_rocket[minecraft:fireworks={flight_duration:1,explosions:[{shape:"large_ball",colors:[I;16711680,255],fade_colors:[I;16776960],has_twinkle:true,has_trail:true}]}] 1`, note: "Example component syntax targets recent Java Edition; verify against your exact version." }, null, 2), "minecraft-potion-firework.txt", "application/json;charset=utf-8");
    }
    case "prompt-library":
      return makeResult(JSON.stringify({ prompts: [
        { title: "Roblox Luau code review", system: "You are a careful Roblox Luau reviewer. Explain correctness, security, and performance issues with concrete examples.", user: "Review this script for bugs, exploit risks, and performance problems:\n\n[PASTE SCRIPT]" },
        { title: "Discord bot debugging", system: "You are an experienced Discord bot engineer. Ask for missing context and distinguish API behavior from library-specific behavior.", user: "Help debug this Discord bot issue. Include the error, library version, relevant handler, and expected behavior:\n\n[PASTE DETAILS]" },
        { title: "YouTube Shorts outline", system: "You are a concise short-form video producer. Build accurate, audience-first scripts with a clear hook and no unsupported claims.", user: "Create a 45-second Shorts script about [TOPIC] for [AUDIENCE]." },
        { title: "Technical SEO review", system: "You are a technical SEO editor. Prioritize crawlability, accurate structured data, accessibility, and useful content over keyword stuffing.", user: "Review this page outline and suggest clear, non-spammy improvements:\n\n[PASTE OUTLINE]" },
        { title: "Stack trace triage", system: "You are a debugging partner. Identify likely causes, state assumptions, and propose minimal reproducible checks before suggesting a fix.", user: "Analyze this error and stack trace:\n\n[PASTE ERROR]" },
      ] }, null, 2), "promptvault-library.json", "application/json;charset=utf-8");
    case "system-prompt": {
      const lines = [String(v.role || "Helpful assistant").trim() && `Role: ${String(v.role || "Helpful assistant").trim()}`, String(v.goal || "").trim() && `Goal: ${String(v.goal).trim()}`, String(v.rules || "").trim() && `Rules:\n${String(v.rules).trim()}`, String(v.tone || "").trim() && `Tone: ${String(v.tone).trim()}`, String(v.format || "").trim() && `Output format: ${String(v.format).trim()}`].filter(Boolean);
      return makeResult(lines.join("\n\n"), "system-prompt.txt");
    }
    case "schema-builder": {
      const props = String(v.fields || "name:string\nage:number\nactive:boolean").split(/\r?\n/).map(line => line.trim()).filter(Boolean).map((line, index) => {
        const [name, type = "string", optional = ""] = line.split(":").map(item => item.trim());
        if (!/^[a-zA-Z_$][\w$]*$/.test(name)) throw new Error(`Field ${index + 1} must start with a letter, underscore, or dollar sign.`);
        const valid = ["string", "number", "integer", "boolean", "object", "array", "null"].includes(type) ? type : "string";
        return [name, valid, optional !== "optional"];
      });
      const schema = { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", properties: Object.fromEntries(props.map(([name, type]) => [name, type === "integer" ? { type: "integer" } : { type }])), required: props.filter(([, , required]) => required).map(([name]) => name), additionalProperties: false };
      return makeResult(JSON.stringify(schema, null, 2), "generated-schema.json", "application/schema+json;charset=utf-8");
    }
    case "image-prompt": {
      const prompt = `${String(v.subject || "A cinematic portrait").trim()}, ${String(v.style || "editorial illustration").trim()}, ${String(v.lighting || "soft directional light").trim()}, ${String(v.camera || "eye-level 50mm lens").trim()}, ${String(v.ratio || "16:9").trim()} aspect ratio${String(v.negative || "").trim() ? `\nAvoid: ${String(v.negative).trim()}` : ""}`;
      return makeResult(prompt, "image-prompt.txt");
    }
    case "few-shot": {
      const pairs = String(v.examples || "User: [QUESTION]\nAssistant: [IDEAL ANSWER]").split(/\n\s*\n/).map(block => block.trim()).filter(Boolean);
      if (!pairs.length) throw new Error("Add at least one user/assistant example pair.");
      return makeResult(pairs.map((pair, index) => `Example ${index + 1}:\n${pair}`).join("\n\n"), "few-shot-examples.txt");
    }
    case "prompt-compare": {
      const left = String(v.promptA || "").split(/\s+/).filter(Boolean); const right = String(v.promptB || "").split(/\s+/).filter(Boolean);
      const lset = new Set(left); const rset = new Set(right);
      return makeResult(JSON.stringify({ promptA_estimatedTokens: Math.ceil(String(v.promptA || "").length / 4), promptB_estimatedTokens: Math.ceil(String(v.promptB || "").length / 4), promptA_words: left.length, promptB_words: right.length, onlyInA: [...lset].filter(word => !rset.has(word)), onlyInB: [...rset].filter(word => !lset.has(word)), note: "Token counts are a rough character-based estimate, not model tokenizer output." }, null, 2), "prompt-comparison.json", "application/json;charset=utf-8");
    }
    case "prompt-chain": {
      const steps = [v.step1, v.step2, v.step3].map((prompt, index) => ({ step: index + 1, instruction: String(prompt || "").trim(), input: index ? `Output from step ${index}` : "Original user input", output: `Result ${index + 1}` }));
      if (steps.every(step => !step.instruction)) throw new Error("Add an instruction to at least one workflow step.");
      return makeResult(JSON.stringify({ workflow: steps }, null, 2), "prompt-workflow.json", "application/json;charset=utf-8");
    }
    case "bug-prompt": {
      const text = `Please help debug this issue.\n\nLanguage: ${v.language || "Not specified"}\nExpected behavior: ${v.expected || "Not specified"}\n\nError and stack trace:\n${v.error || "[PASTE ERROR]"}\n\nRelevant code:\n\`\`\`${v.language || ""}\n${v.code || "[PASTE CODE]"}\n\`\`\``;
      return makeResult(text, "debugging-prompt.md");
    }
    case "persona": {
      const output = `Write for ${v.audience || "a general audience"}. Use a ${v.tone || "clear and friendly"} tone, ${v.formality || "balanced"} formality, and a ${v.level || "plain-language"} reading level. Prefer concrete verbs, short paragraphs, and specific examples. Avoid filler, clichés, and unsupported claims.`;
      return makeResult(output, "writing-style-instruction.txt");
    }
    case "constraint-library": {
      const chosen = ["Be explicit about uncertainty and distinguish facts from assumptions.", "Do not invent citations, URLs, quotes, statistics, or attributions.", "If information is missing, ask a concise clarifying question instead of guessing.", "Answer the user's request directly; avoid repetitive introductions and generic filler.", "Use only the provided context for private or source-specific facts."].filter((_, index) => !v.selected || v.selected.includes(String(index)));
      return makeResult(chosen.join("\n"), "ai-prompt-guardrails.txt");
    }
    case "youtube-thumbnail": {
      const source = String(v.url || "").trim();
      const id = source.match(/(?:youtu\.be\/|youtube\.com\/(?:shorts\/|embed\/|live\/|watch\?v=))([\w-]{11})/)?.[1] || (/^[\w-]{11}$/.test(source) ? source : "");
      if (!id) throw new Error("Paste an 11-character YouTube ID or a youtube.com / youtu.be video URL.");
      return makeResult(JSON.stringify({ videoId: id, thumbnails: { maxres: `https://img.youtube.com/vi/${id}/maxresdefault.jpg`, high: `https://img.youtube.com/vi/${id}/hqdefault.jpg`, standard: `https://img.youtube.com/vi/${id}/sddefault.jpg` }, title: String(v.title || "Your video title"), note: "Thumbnail URLs are loaded directly as browser images from YouTube's public image host. Some videos do not have a max-resolution image." }, null, 2), "youtube-thumbnails.json", "application/json;charset=utf-8", { previewImageUrl: `https://img.youtube.com/vi/${id}/maxresdefault.jpg` });
    }
    case "subtitle": {
      const shifted = shiftSubtitles(v.source, v.offsetMs || 0, v.format || "srt");
      return makeResult(shifted, `shifted-subtitles.${v.format === "vtt" ? "vtt" : "srt"}`);
    }
    case "teleprompter": {
      const script = String(v.script || "");
      if (!script.trim()) throw new Error("Write or paste a script first.");
      return makeResult(script, "teleprompter-script.txt", "text/plain;charset=utf-8", { previewScript: true });
    }
    case "script-timer": {
      const script = String(v.script || ""); const words = script.trim().split(/\s+/).filter(Boolean).length;
      const wpm = toNumber(v.wpm || 150, "Speaking rate", { min: 40, max: 400 });
      const seconds = words / wpm * 60;
      const blocks = script.split(/(?<=[.!?])\s+/).filter(Boolean).map((sentence, index) => ({ block: index + 1, sentence, approxSeconds: Math.ceil(sentence.trim().split(/\s+/).filter(Boolean).length / wpm * 60) }));
      return makeResult(JSON.stringify({ words, wordsPerMinute: wpm, estimatedSeconds: Number(seconds.toFixed(1)), estimatedTime: `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`, within60Seconds: seconds <= 60, hookTargetWordsAt3Seconds: Math.round(wpm / 20), sentencePacing: blocks }, null, 2), "shorts-script-timing.json", "application/json;charset=utf-8");
    }
    case "video-bitrate": {
      const duration = toNumber(v.duration || 60, "Duration seconds", { min: 0, max: 10_000_000 });
      const video = toNumber(v.videoMbps || 8, "Video bitrate Mbps", { min: 0, max: 100_000 });
      const audio = toNumber(v.audioKbps || 192, "Audio bitrate kbps", { min: 0, max: 10_000 }) / 1000;
      const megabytes = (video + audio) * duration / 8;
      return makeResult(JSON.stringify({ durationSeconds: duration, videoMbps: video, audioMbps: audio, estimateMB: Number(megabytes.toFixed(2)), estimateMiB: Number((megabytes / 1.048576).toFixed(2)), frameRate: toNumber(v.fps || 30, "Frame rate", { min: 1, max: 1000 }), note: "Container overhead, variable bitrate, and codec settings can change the final size." }, null, 2), "video-export-estimate.json", "application/json;charset=utf-8");
    }
    case "chapters": {
      const rows = String(v.chapters || "00:00 Intro\n00:15 Main topic\n01:05 Wrap-up").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const parsed = rows.map(line => { const match = line.match(/^(\d{1,2}:\d{2}(?::\d{2})?)\s+(.+)$/); if (!match) throw new Error(`Use timestamp then title: ${line}`); const parts = match[1].split(":").map(Number); const seconds = parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0] * 3600 + parts[1] * 60 + parts[2]; return { timestamp: match[1], title: match[2].trim(), seconds }; });
      if (parsed[0]?.seconds !== 0) throw new Error("The first chapter must start at 00:00.");
      for (let index = 1; index < parsed.length; index++) if (parsed[index].seconds - parsed[index - 1].seconds < 10) throw new Error("Chapters must be at least 10 seconds apart.");
      return makeResult(parsed.map(item => `${item.timestamp} ${item.title}`).join("\n"), "youtube-chapters.txt");
    }
    case "aspect-ratio": {
      const width = toNumber(v.width || 1920, "Source width", { min: 1, max: 100_000 });
      const height = toNumber(v.height || 1080, "Source height", { min: 1, max: 100_000 });
      const targets = { "16:9": [16, 9], "9:16": [9, 16], "1:1": [1, 1], "4:5": [4, 5] };
      const [tw, th] = targets[v.target || "9:16"];
      const fit = Math.min(width / tw, height / th);
      return makeResult(JSON.stringify({ source: `${width}×${height}`, sourceRatio: (width / height).toFixed(4), target: v.target || "9:16", crop: { width: Math.round(tw * fit), height: Math.round(th * fit) }, croppedPixels: width * height - Math.round(tw * fit) * Math.round(th * fit), note: "Crop is centered. Reposition important content manually within a safe zone." }, null, 2), "aspect-ratio-crop-guide.json", "application/json;charset=utf-8");
    }
    case "youtube-metadata": {
      const title = String(v.title || ""); const tags = [...new Set(String(v.tags || "").split(/[\n,]+/).map(value => value.trim()).filter(Boolean))];
      const tagCsv = tags.join(", ");
      return makeResult(JSON.stringify({ titleCharacters: [...title].length, titleCharsRemainingTo100: Math.max(0, 100 - [...title].length), roughPixelWidth: [...title].reduce((sum, char) => sum + ("il.,'!|".includes(char) ? 4 : "MW@#%".includes(char) ? 12 : 8), 0), titleLikelyTruncated: [...title].length > 60, tagCount: tags.length, tagCharacters: tagCsv.length, tagsWithin500Chars: tagCsv.length <= 500, tags, csv: tagCsv, note: "Pixel width is a rough font-independent estimate. YouTube UI limits and layouts can change." }, null, 2), "youtube-metadata-report.json", "application/json;charset=utf-8");
    }
    case "bpm": {
      const taps = (Array.isArray(v.taps) ? v.taps : []).map(Number).filter(Number.isFinite);
      if (taps.length < 2) throw new Error("Tap at least twice to estimate tempo.");
      const intervals = taps.slice(1).map((time, index) => time - taps[index]).filter(value => value > 0 && value < 5000);
      if (!intervals.length) throw new Error("Tap a steady beat with intervals under five seconds.");
      const sorted = [...intervals].sort((a, b) => a - b); const median = sorted[Math.floor(sorted.length / 2)]; const bpm = 60_000 / median;
      const fps = toNumber(v.fps || 30, "Frame rate", { min: 1, max: 1000 });
      return makeResult(JSON.stringify({ bpm: Number(bpm.toFixed(2)), averageIntervalMs: Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length), framesPerBeat: Number((fps * 60 / bpm).toFixed(2)), fps, note: "Tap evenly; this estimate uses the median interval to reduce outliers." }, null, 2), "tap-tempo.json", "application/json;charset=utf-8");
    }
    case "password": {
      const password = String(v.password || ""); if (!password) throw new Error("Enter a sample password to analyze. This field is not stored or sent.");
      let charset = 0; if (/[a-z]/.test(password)) charset += 26; if (/[A-Z]/.test(password)) charset += 26; if (/\d/.test(password)) charset += 10; if (/[^a-zA-Z\d]/.test(password)) charset += 33;
      const entropyBits = [...password].length * Math.log2(Math.max(1, charset));
      const guessesPerSecond = toNumber(v.guessesPerSecond || 1e10, "Guess rate", { min: 1, max: 1e30 });
      const seconds = 2 ** Math.min(entropyBits, 1024) / guessesPerSecond;
      const time = seconds < 1 ? "under one second" : seconds > 3.154e15 ? "over 100 million years" : `${(seconds / 31_557_600).toLocaleString(undefined, { maximumFractionDigits: 2 })} years`;
      return makeResult(JSON.stringify({ length: [...password].length, estimatedCharacterSetSize: charset, estimatedEntropyBits: Number(entropyBits.toFixed(1)), assumedGuessesPerSecond: guessesPerSecond, roughExhaustiveSearchTime: time, note: "Real password risk depends on reuse, phishing, hashing, throttling, and attacker knowledge. This estimate is local and not a security guarantee." }, null, 2), "password-strength-estimate.json", "application/json;charset=utf-8");
    }
    case "totp": {
      const secret = decodeBase32(v.secret);
      const digits = toNumber(v.digits || 6, "Code digits", { min: 6, max: 8, integer: true });
      const period = toNumber(v.period || 30, "TOTP period", { min: 15, max: 120, integer: true });
      const counter = BigInt(Math.floor(Date.now() / 1000 / period));
      const data = new Uint8Array(8); let cursor = counter;
      for (let index = 7; index >= 0; index--) { data[index] = Number(cursor & 255n); cursor >>= 8n; }
      const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
      const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
      const offset = hmac[hmac.length - 1] & 15;
      const binary = ((hmac[offset] & 127) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
      const code = String(binary % (10 ** digits)).padStart(digits, "0");
      return makeResult(JSON.stringify({ code, secondsRemaining: period - Math.floor(Date.now() / 1000) % period, periodSeconds: period, note: "For local testing only. Never paste a real account seed into an untrusted device or public page." }, null, 2), "totp-code.json", "application/json;charset=utf-8");
    }
    case "ssh-key": {
      const webCrypto = globalThis.crypto;
      if (!webCrypto?.subtle || !webCrypto?.getRandomValues) throw new Error("Web Crypto is not available; use a secure modern browser.");
      const requestedAlgorithm = v.algorithm === "ed25519" ? "ed25519" : "rsa-3072";
      const algorithm = requestedAlgorithm === "ed25519" ? { name: "Ed25519" } : { name: "RSASSA-PKCS1-v1_5", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
      const pair = await webCrypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
      const privateDer = new Uint8Array(await webCrypto.subtle.exportKey("pkcs8", pair.privateKey));
      const publicDer = new Uint8Array(await webCrypto.subtle.exportKey("spki", pair.publicKey));
      const pem = (label, bytes) => `-----BEGIN ${label}-----\n${base64Bytes(bytes).match(/.{1,64}/g).join("\n")}\n-----END ${label}-----`;
      const jwk = await webCrypto.subtle.exportKey("jwk", pair.privateKey);
      const ssh = opensshKeypair(jwk, requestedAlgorithm);
      const result = { algorithm: requestedAlgorithm, ...ssh, privateKeyPkcs8PEM: pem("PRIVATE KEY", privateDer), publicKeySpkiPEM: pem("PUBLIC KEY", publicDer), note: "Generated locally using browser Web Crypto. The OpenSSH public and private keys are ready to save; keep the private key secret and verify the fingerprint before use." };
      return makeResult(JSON.stringify(result, null, 2), "browser-generated-ssh-keypair.json", "application/json;charset=utf-8");
    }
    case "encrypt": {
      const mode = v.mode || "encrypt";
      const passphrase = String(v.passphrase || "");
      if (passphrase.length < 8) throw new Error("Use a passphrase with at least 8 characters.");
      const openpgp = await import("openpgp");
      if (mode === "decrypt") {
        const armoredMessage = String(v.ciphertext || "").trim();
        if (!armoredMessage.startsWith("-----BEGIN PGP MESSAGE-----")) throw new Error("Paste an ASCII-armored OpenPGP message that starts with -----BEGIN PGP MESSAGE-----.");
        const message = await openpgp.readMessage({ armoredMessage });
        const decrypted = await openpgp.decrypt({ message, passwords: [passphrase], format: "utf8" });
        return makeResult(decrypted.data, "decrypted-message.txt", "text/plain;charset=utf-8", { note: "Decrypted locally in this browser. The passphrase is not saved or sent." });
      }
      const message = await openpgp.createMessage({ text: String(v.message || "") });
      const armored = await openpgp.encrypt({ message, passwords: [passphrase], format: "armored" });
      return makeResult(armored, "encrypted-message.asc", "application/pgp-encrypted;charset=utf-8", { note: "OpenPGP-compatible symmetric encryption generated locally. Keep the passphrase separate from the encrypted message." });
    }
    case "url-cleaner": {
      const urls = String(v.urls || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      if (!urls.length) throw new Error("Paste one or more URLs, one per line.");
      const cleaned = urls.map(url => ({ original: url, cleaned: cleanUrl(url, Boolean(v.moreTracking)) }));
      return makeResult(cleaned.map(item => item.cleaned).join("\n"), "cleaned-urls.txt", "text/plain;charset=utf-8", { details: cleaned });
    }
    case "email-header": {
      const text = String(v.headers || ""); if (!text.trim()) throw new Error("Paste raw email headers first.");
      const lines = text.replace(/\r\n[ \t]/g, " ").split(/\r?\n/);
      const fields = lines.map(line => { const index = line.indexOf(":"); return index > 0 ? [line.slice(0, index).trim().toLowerCase(), line.slice(index + 1).trim()] : null; }).filter(Boolean);
      const received = fields.filter(([name]) => name === "received").map(([, value]) => value);
      const auth = fields.filter(([name]) => name === "authentication-results" || name === "received-spf").map(([name, value]) => ({ name, value }));
      const dates = received.map(value => Date.parse(value.split(";").at(-1))).filter(Number.isFinite);
      return makeResult(JSON.stringify({ receivedHopCount: received.length, authenticationResults: auth, receivedHeaders: received, largestParsedHopGapMs: dates.length > 1 ? Math.max(...dates.slice(1).map((date, index) => Math.abs(date - dates[index]))) : null, note: "Header analysis is heuristic. Headers can be forged; validate authentication with trusted receiving infrastructure." }, null, 2), "email-header-report.json", "application/json;charset=utf-8");
    }
    case "security-headers": {
      const directives = ["default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'", "upgrade-insecure-requests"];
      if (v.allowImages) directives.push("img-src 'self' data: https:"); else directives.push("img-src 'self' data:");
      if (v.allowInlineStyles) directives.push("style-src 'self' 'unsafe-inline'"); else directives.push("style-src 'self'");
      if (v.allowScripts) directives.push("script-src 'self'");
      const headers = [`Content-Security-Policy: ${directives.join("; ")}`, "X-Content-Type-Options: nosniff", "Referrer-Policy: strict-origin-when-cross-origin", "Permissions-Policy: camera=(), microphone=(), geolocation=()", "Strict-Transport-Security: max-age=31536000; includeSubDomains"];
      return makeResult(headers.join("\n"), "security-headers.txt");
    }
    case "checksum": {
      if (!file) throw new Error("Choose a file to hash locally.");
      if (file.size > 512 * 1024 * 1024) throw new Error("Files are limited to 512 MiB for a browser memory-safe calculation.");
      const bytes = await file.arrayBuffer(); const algorithms = v.algorithm === "SHA-512" ? ["SHA-512"] : ["SHA-256", "SHA-512"];
      const hashes = {};
      for (const algorithm of algorithms) hashes[algorithm] = [...new Uint8Array(await crypto.subtle.digest(algorithm, bytes))].map(byte => byte.toString(16).padStart(2, "0")).join("");
      return makeResult(JSON.stringify({ fileName: file.name, bytes: file.size, hashes, localOnly: true }, null, 2), "file-checksum.json", "application/json;charset=utf-8");
    }
    case "phishing-url": {
      const source = String(v.url || "").trim();
      let url; try { url = new URL(source); } catch { throw new Error("Enter a full URL; do not open it here."); }
      const unicodeHost = url.hostname; const flags = [];
      if (/^xn--/i.test(unicodeHost) || /xn--/i.test(source)) flags.push("Internationalized/punycode hostname");
      if (url.username || url.password) flags.push("URL includes user-info before the hostname");
      if (unicodeHost.split(".").some(label => label.length > 50)) flags.push("Unusually long hostname label");
      if (/\d+\.\d+\.\d+\.\d+/.test(unicodeHost)) flags.push("IP address used as hostname");
      if (source.includes("@")) flags.push("Contains @ character; verify the actual hostname carefully");
      return makeResult(JSON.stringify({ input: source, protocol: url.protocol, asciiHost: url.hostname, displayHost: (() => { try { return new URL(url.href).hostname; } catch { return url.hostname; } })(), path: url.pathname, flags, note: "This is a local heuristic, not a reputation scan or malware verdict. Do not visit suspicious links." }, null, 2), "url-inspection.json", "application/json;charset=utf-8");
    }
    case "security-checklist": {
      const items = ["Use a unique password and a password manager", "Enable multi-factor authentication", "Store API keys in a private secret manager", "Rotate credentials that may have been exposed", "Grant only the permissions a token needs", "Review active sessions and connected apps", "Back up recovery codes securely", "Avoid pasting secrets into public websites"];
      const completed = Array.isArray(v.completed) ? v.completed : [];
      return makeResult(JSON.stringify({ checklist: items.map((label, index) => ({ label, complete: completed.includes(String(index)) })), completedCount: completed.length, total: items.length, note: "Checklist state is local to this page; do not enter actual secrets." }, null, 2), "privacy-checklist.json", "application/json;charset=utf-8");
    }
    case "meta-tags": {
      const url = new URL(String(v.url || "https://example.com")); if (!/^https?:$/.test(url.protocol)) throw new Error("Use an HTTP or HTTPS page URL.");
      const content = `<title>${escapeHtml(v.title || "Page title")}</title>\n<meta name="description" content="${escapeHtml(v.description || "A clear page description.")}">\n<meta property="og:title" content="${escapeHtml(v.title || "Page title")}">\n<meta property="og:description" content="${escapeHtml(v.description || "A clear page description.")}">\n<meta property="og:url" content="${escapeHtml(url.href)}">\n<meta property="og:image" content="${escapeHtml(v.image || "https://example.com/social-preview.png")}">\n<meta name="twitter:card" content="summary_large_image">`;
      return makeResult(content, "social-meta-tags.html");
    }
    case "jsonld": {
      const type = v.type || "SoftwareApplication";
      const node = type === "FAQPage" ? { "@context": "https://schema.org", "@type": type, mainEntity: [{ "@type": "Question", name: String(v.question || "How does it work?"), acceptedAnswer: { "@type": "Answer", text: String(v.answer || "Add a concise answer.") } }] } : { "@context": "https://schema.org", "@type": type, name: String(v.name || "Example page"), description: String(v.description || "Add a unique description."), url: String(v.url || "https://example.com") };
      return makeResult(JSON.stringify(node, null, 2), "structured-data.jsonld", "application/ld+json;charset=utf-8");
    }
    case "robots-sitemap": {
      const origin = new URL(String(v.origin || "https://example.com"));
      const paths = [...new Set(String(v.paths || "/\n/about\n/contact").split(/\r?\n/).map(path => path.trim()).filter(Boolean))];
      if (paths.some(path => !path.startsWith("/") || path.startsWith("//"))) throw new Error("Enter site-relative paths starting with one slash.");
      const robots = `User-agent: *\nAllow: /\nSitemap: ${origin.origin}/sitemap.xml\n`;
      const today = new Date().toISOString().slice(0, 10);
      const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map(path => `  <url><loc>${xmlEscape(origin.origin + path)}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`).join("\n")}\n</urlset>`;
      return makeResult(JSON.stringify({ robotsTxt: robots, sitemapXml: sitemap }, null, 2), "robots-and-sitemap.json", "application/json;charset=utf-8");
    }
    case "serp": {
      const title = String(v.title || ""); const description = String(v.description || "");
      const width = text => [...text].reduce((sum, char) => sum + ("il.,'!| ".includes(char) ? 4 : "MW@#%".includes(char) ? 12 : 8), 0);
      return makeResult(JSON.stringify({ titleCharacters: [...title].length, titleEstimatedPixels: width(title), titleLikelyTruncated: width(title) > 580, descriptionCharacters: [...description].length, descriptionEstimatedPixels: width(description), descriptionLikelyTruncated: width(description) > 920, note: "Approximate character-width heuristic only; Google layout and snippet selection vary by device and query." }, null, 2), "serp-preview.json", "application/json;charset=utf-8");
    }
    case "utm": {
      const url = new URL(String(v.url || "https://example.com"));
      for (const [key, value] of [["utm_source", v.source], ["utm_medium", v.medium], ["utm_campaign", v.campaign], ["utm_content", v.content], ["utm_term", v.term]]) if (String(value || "").trim()) url.searchParams.set(key, String(value).trim());
      return makeResult(url.href, "campaign-url.txt");
    }
    case "redirects": {
      const from = String(v.from || "/old-path"); const to = String(v.to || "/new-path");
      if (!from.startsWith("/") || !to.startsWith("/") && !/^https?:\/\//i.test(to)) throw new Error("Redirect source and destination must be site-relative or the destination an absolute HTTP URL.");
      const status = [301, 302, 307, 308].includes(Number(v.status)) ? Number(v.status) : 301;
      return makeResult(`${from} ${to} ${status}\n`, "_redirects");
    }
    case "vitals": {
      const lcp = toNumber(v.lcp || 0, "LCP seconds", { min: 0, max: 3600 }); const inp = toNumber(v.inp || 0, "INP milliseconds", { min: 0, max: 100_000 }); const cls = toNumber(v.cls || 0, "CLS score", { min: 0, max: 100 });
      return makeResult(JSON.stringify({ lcp: { value: lcp, status: lcp <= 2.5 ? "good" : lcp <= 4 ? "needs improvement" : "poor", reference: "≤2.5 s" }, inp: { value: inp, status: inp <= 200 ? "good" : inp <= 500 ? "needs improvement" : "poor", reference: "≤200 ms" }, cls: { value: cls, status: cls <= 0.1 ? "good" : cls <= 0.25 ? "needs improvement" : "poor", reference: "≤0.1" }, note: "Common Core Web Vitals reference thresholds; measurement and ranking methodology may change." }, null, 2), "web-vitals-budget.json", "application/json;charset=utf-8");
    }
    case "alt-check": {
      const html = String(v.html || ""); const tags = html.match(/<img\b[^>]*>/gi) || [];
      const results = tags.map((tag, index) => { const alt = tag.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i); const src = tag.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i); return { image: index + 1, src: src?.[1] || src?.[2] || src?.[3] || "", hasAlt: Boolean(alt), altText: alt?.[1] || alt?.[2] || alt?.[3] || "", status: !alt ? "missing alt" : !(alt[1] || alt[2] || alt[3]) ? "empty alt (may be decorative)" : "alt present" }; });
      return makeResult(JSON.stringify({ imageCount: tags.length, results, note: "Automated checks cannot determine whether alternative text is meaningful or whether an image is decorative." }, null, 2), "alt-text-report.json", "application/json;charset=utf-8");
    }
    case "manifest": {
      const manifest = { name: String(v.name || "My Website"), short_name: String(v.shortName || "Site"), start_url: "/", display: "standalone", background_color: normalizeHex(v.background || "#10131b"), theme_color: normalizeHex(v.theme || "#5865F2"), icons: [{ src: String(v.icon || "/icon-512.png"), sizes: "512x512", type: "image/png" }] };
      return makeResult(JSON.stringify({ manifest, linkTag: '<link rel="manifest" href="/site.webmanifest">', faviconTags: `<link rel="icon" href="${escapeHtml(v.icon || "/icon-512.png")}" sizes="512x512" type="image/png">` }, null, 2), "site-manifest.json", "application/json;charset=utf-8");
    }
    case "keyword-analyzer": {
      const text = String(v.text || "").replace(/<[^>]*>/g, " ").toLowerCase();
      const terms = text.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) || [];
      const query = String(v.keyword || "").trim().toLowerCase(); const count = query ? terms.filter(term => term === query).length : 0;
      const headings = [...String(v.text || "").matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map(match => ({ level: Number(match[1]), text: match[2].replace(/<[^>]*>/g, "").trim() }));
      return makeResult(JSON.stringify({ wordCount: terms.length, keyword: query, keywordCount: count, keywordDensityPercent: terms.length ? Number((count / terms.length * 100).toFixed(2)) : 0, topTerms: Object.entries(terms.reduce((map, term) => (map[term] = (map[term] || 0) + 1, map), {})).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([term, occurrences]) => ({ term, occurrences })), headings, headingWarnings: headings.flatMap((heading, index) => index && heading.level > headings[index - 1].level + 1 ? [`Heading jumps from H${headings[index - 1].level} to H${heading.level}.`] : []) }, null, 2), "keyword-analysis.json", "application/json;charset=utf-8");
    }
    case "calculator": {
      const expression = String(v.expression || ""); const value = safeExpression(expression);
      return makeResult(`${expression} = ${value}`, "calculation.txt");
    }
    case "unit-converter": {
      const amount = toNumber(v.amount || 1, "Value", { min: -1e30, max: 1e30 });
      const base = v.base === "binary" ? 1024 : 1000;
      const units = v.unit === "bits" ? ["bit", "Kbit", "Mbit", "Gbit", "Tbit"] : ["B", "KB", "MB", "GB", "TB"];
      const valuesOut = units.map((unit, index) => ({ unit, value: amount * base ** (units.indexOf(v.from || units[0]) - index) }));
      return makeResult(JSON.stringify({ input: `${amount} ${v.from || units[0]}`, base: v.base || "decimal", conversions: valuesOut }, null, 2), "unit-conversion.json", "application/json;charset=utf-8");
    }
    case "percentage": {
      const amount = toNumber(v.amount || 0, "Amount", { min: -1e12, max: 1e12 }); const percent = toNumber(v.percent || 0, "Percentage", { min: -1e6, max: 1e6 });
      const discount = amount * percent / 100;
      return makeResult(JSON.stringify({ amount, percent, percentOf: discount, afterDiscount: amount - discount, percentChange: amount ? (toNumber(v.newAmount || amount, "New amount") - amount) / amount * 100 : null }, null, 2), "percentage-calculation.json", "application/json;charset=utf-8");
    }
    case "date-calc": {
      const start = new Date(`${v.start || "2000-01-01"}T00:00:00Z`); const end = new Date(`${v.end || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) throw new Error("Choose valid start and end dates.");
      const days = Math.floor(Math.abs(end - start) / 86_400_000); const earlier = start <= end ? start : end; const later = start <= end ? end : start;
      let years = later.getUTCFullYear() - earlier.getUTCFullYear(); let months = later.getUTCMonth() - earlier.getUTCMonth(); let day = later.getUTCDate() - earlier.getUTCDate();
      if (day < 0) { months -= 1; const previousMonth = new Date(Date.UTC(later.getUTCFullYear(), later.getUTCMonth(), 0)); day += previousMonth.getUTCDate(); }
      if (months < 0) { years -= 1; months += 12; }
      return makeResult(JSON.stringify({ start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), differenceDays: days, ageOrDuration: { years, months, days: day }, countdownDays: Math.ceil((end - new Date()) / 86_400_000) }, null, 2), "date-difference.json", "application/json;charset=utf-8");
    }
    case "gpa": {
      const rows = String(v.courses || "Math|4|4\nScience|3|3\nWriting|3|4").split(/\r?\n/).filter(Boolean).map(line => { const [name, creditsText, gradeText] = line.split("|"); const credits = Number(creditsText); const grade = Number(gradeText); if (!name || !Number.isFinite(credits) || credits <= 0 || !Number.isFinite(grade) || grade < 0 || grade > 4) throw new Error(`Use Course|Credits|GradePoints (0–4): ${line}`); return { course: name, credits, gradePoints: grade }; });
      const totalCredits = rows.reduce((sum, row) => sum + row.credits, 0); const gpa = rows.reduce((sum, row) => sum + row.credits * row.gradePoints, 0) / totalCredits;
      const target = Number(v.target || 3.5); return makeResult(JSON.stringify({ courses: rows, totalCredits, currentGPA: Number(gpa.toFixed(3)), targetGPA: target, note: "Institution grading scales and credit policies differ; this is a simple weighted 4.0-scale estimate." }, null, 2), "gpa-estimate.json", "application/json;charset=utf-8");
    }
    case "pomodoro": {
      const focusMinutes = toNumber(v.focusMinutes || 25, "Focus length", { min: 1, max: 180, integer: true });
      const breakMinutes = toNumber(v.breakMinutes || 5, "Break length", { min: 1, max: 60, integer: true });
      return makeResult(JSON.stringify({ focusMinutes, breakMinutes, focusSeconds: focusMinutes * 60, breakSeconds: breakMinutes * 60, ambientNoise: v.noise || "off", note: "Timer and optional Web Audio noise run only in this browser tab." }, null, 2), "pomodoro-settings.json", "application/json;charset=utf-8");
    }
    case "flashcards": {
      const cards = String(v.cards || "What does HTML stand for?|HyperText Markup Language\nWhat does CSS control?|Presentation and layout").split(/\r?\n/).filter(Boolean).map((line, index) => { const divider = line.indexOf("|"); if (divider < 1 || divider === line.length - 1) throw new Error(`Flashcard ${index + 1} needs Question|Answer.`); return { question: line.slice(0, divider).trim(), answer: line.slice(divider + 1).trim() }; });
      return makeResult(JSON.stringify({ cards, total: cards.length }, null, 2), "flashcards.json", "application/json;charset=utf-8", { cards });
    }
    case "matrix": {
      const rows = String(v.matrix || "2,1,5\n1,-1,1").split(/\r?\n/).map(line => line.split(/[ ,\t]+/).map(Number));
      if (rows.length < 2 || rows.length > 8 || rows.some(row => row.length !== rows.length + 1 || row.some(value => !Number.isFinite(value)))) throw new Error("Enter an augmented matrix with 2–8 rows and one more column than rows, e.g. 2,1,5 on each line.");
      const n = rows.length; const matrix = rows.map(row => [...row]);
      for (let col = 0; col < n; col++) {
        let pivot = col; for (let row = col + 1; row < n; row++) if (Math.abs(matrix[row][col]) > Math.abs(matrix[pivot][col])) pivot = row;
        if (Math.abs(matrix[pivot][col]) < 1e-10) throw new Error("The system has no unique solution (singular matrix).");
        [matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]];
        const divisor = matrix[col][col]; for (let j = col; j <= n; j++) matrix[col][j] /= divisor;
        for (let row = 0; row < n; row++) if (row !== col) { const factor = matrix[row][col]; for (let j = col; j <= n; j++) matrix[row][j] -= factor * matrix[col][j]; }
      }
      return makeResult(JSON.stringify({ solution: matrix.map(row => Number(row[n].toFixed(8))), note: "Solved locally using Gaussian elimination." }, null, 2), "matrix-solution.json", "application/json;charset=utf-8");
    }
    case "random-picker": {
      const entries = String(v.entries || "North\nSouth\nEast\nWest").split(/\r?\n/).map(item => item.trim()).filter(Boolean);
      if (!entries.length) throw new Error("Enter at least one name or team.");
      return makeResult(JSON.stringify({ selection: entries[randomInt(entries.length)], entryCount: entries.length, method: globalThis.crypto?.getRandomValues ? "Web Crypto random selection" : "fallback Math.random selection" }, null, 2), "random-pick.json", "application/json;charset=utf-8");
    }
    case "timezone": {
      const zones = [...new Set(String(v.zones || "UTC\nAsia/Kolkata\nAmerica/New_York\nEurope/London").split(/\r?\n/).map(zone => zone.trim()).filter(Boolean))];
      const now = new Date(v.dateTime || Date.now());
      const times = zones.map(zone => { try { return { zone, localTime: new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "long", timeZone: zone }).format(now), valid: true }; } catch { return { zone, error: "Unknown IANA timezone", valid: false }; } });
      return makeResult(JSON.stringify({ instant: now.toISOString(), zones: times }, null, 2), "world-clock.json", "application/json;charset=utf-8");
    }
    default: throw new Error(`This browser processor is not registered yet for ${kind}.`);
  }
}

export const PRODUCTION_PROCESSOR_KINDS = Object.freeze([
  "luau", "color3", "robux", "clothing-template", "rig-reference", "tween", "udim2", "datastore", "asset-ids", "icon-crop", "payout", "richtext",
  "minecraft-motd", "minecraft-command", "nether", "banner", "server-properties", "tellraw", "ticks", "armor-trim", "minecraft-json", "minecraft-ram", "world-border", "minecraft-special-command",
  "prompt-library", "system-prompt", "schema-builder", "image-prompt", "few-shot", "prompt-compare", "prompt-chain", "bug-prompt", "persona", "constraint-library",
  "youtube-thumbnail", "subtitle", "safe-zone", "teleprompter", "script-timer", "video-bitrate", "chapters", "aspect-ratio", "youtube-metadata", "bpm",
  "password", "totp", "ssh-key", "encrypt", "url-cleaner", "email-header", "security-headers", "checksum", "phishing-url", "security-checklist",
  "meta-tags", "jsonld", "robots-sitemap", "serp", "utm", "redirects", "vitals", "alt-check", "manifest", "keyword-analyzer",
  "calculator", "unit-converter", "percentage", "date-calc", "gpa", "pomodoro", "flashcards", "matrix", "random-picker", "timezone",
]);
