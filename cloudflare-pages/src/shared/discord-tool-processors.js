const DISCORD_EPOCH = 1_420_070_400_000n;
const PUBLIC_FLAG_BITS = Object.freeze([
  [1n, "Discord Employee"], [2n, "Partnered Server Owner"], [4n, "HypeSquad Events"],
  [8n, "Bug Hunter Level 1"], [64n, "House Bravery"], [128n, "House Brilliance"],
  [256n, "House Balance"], [512n, "Early Supporter"], [1024n, "Team User"],
  [4096n, "System"], [16384n, "Bug Hunter Level 2"], [65536n, "Verified Bot"],
  [131072n, "Early Verified Bot Developer"], [262144n, "Discord Certified Moderator"],
  [524288n, "Bot HTTP Interactions"], [4194304n, "Active Developer"],
]);
const SYSTEM_CHANNEL_FLAG_BITS = Object.freeze([
  [1n, "Suppress join notifications"], [2n, "Suppress boost notifications"],
  [4n, "Suppress server reminder notifications"], [8n, "Suppress join notification replies"],
  [16n, "Suppress role subscription purchase notifications"], [32n, "Suppress role subscription purchase replies"],
]);
export const DISCORD_ERROR_CATALOG = Object.freeze([
  { code: "10003", title: "Unknown Channel", detail: "The channel may be deleted, inaccessible, or incorrectly identified.", fix: "Check the channel ID and verify that the bot or webhook context can access it." },
  { code: "10004", title: "Unknown Guild", detail: "Discord could not find the guild referenced by the request.", fix: "Verify the server ID and that the application is installed in that server." },
  { code: "10008", title: "Unknown Message", detail: "The message may have been deleted or is not available to this webhook.", fix: "Check the message ID, webhook ownership, and channel context." },
  { code: "10011", title: "Unknown Role", detail: "The role ID does not exist in the selected guild.", fix: "Refresh the role list and check the guild ID." },
  { code: "10015", title: "Unknown Webhook", detail: "The webhook ID or token is invalid, expired, or deleted.", fix: "Create or copy a current webhook URL. Treat its token like a password." },
  { code: "10062", title: "Unknown Interaction", detail: "The interaction may have expired or already been acknowledged.", fix: "Respond within the interaction window and avoid duplicate acknowledgements." },
  { code: "20012", title: "OAuth2 Application Does Not Have a Bot", detail: "A requested bot installation scope is not available for this application.", fix: "Check the application's bot configuration and OAuth2 scopes." },
  { code: "20016", title: "Slowmode Rate Limited", detail: "The channel slowmode or route limit prevented the action.", fix: "Wait for the retry period and respect the channel's slowmode." },
  { code: "20028", title: "Channel Rate Limited", detail: "The channel is temporarily rate limiting writes.", fix: "Use the retry_after value and send requests less frequently." },
  { code: "20029", title: "Guild Rate Limited", detail: "The guild is temporarily rate limiting writes.", fix: "Wait for retry_after and reduce request concurrency." },
  { code: "30007", title: "Maximum Webhooks", detail: "The guild or channel has reached a webhook limit.", fix: "Remove unused webhooks or choose an existing webhook." },
  { code: "30010", title: "Maximum Reactions", detail: "The message has reached its reaction limit.", fix: "Remove an existing reaction before adding another." },
  { code: "40001", title: "Unauthorized", detail: "Authentication credentials are missing or invalid.", fix: "Refresh credentials securely and never expose bot tokens in browser code." },
  { code: "40002", title: "Account Verification Required", detail: "Discord requires an account verification step.", fix: "Complete the required verification in Discord before retrying." },
  { code: "40005", title: "Request Entity Too Large", detail: "The request or attachment exceeds a current size limit.", fix: "Reduce file size and confirm the applicable account or server upload limit." },
  { code: "40060", title: "Interaction Already Acknowledged", detail: "An interaction response was already sent or deferred.", fix: "Track acknowledgement state and respond or defer only once." },
  { code: "50001", title: "Missing Access", detail: "The application cannot access the requested resource.", fix: "Check guild membership, channel visibility, and installation context." },
  { code: "50003", title: "Cannot Execute Action on a DM Channel", detail: "The operation is unsupported in a direct message channel.", fix: "Use a supported guild or interaction context." },
  { code: "50007", title: "Cannot Send Messages to This User", detail: "The recipient cannot receive a direct message from this application.", fix: "Use an allowed server channel or let the recipient change their DM settings." },
  { code: "50013", title: "Missing Permissions", detail: "The application lacks a required permission.", fix: "Grant only the minimum required permission and verify role hierarchy." },
  { code: "50014", title: "Invalid Authentication Token", detail: "The supplied token is malformed or no longer valid.", fix: "Rotate the token through Discord's secure developer settings." },
  { code: "50035", title: "Invalid Form Body", detail: "One or more fields fail Discord's schema or validation rules.", fix: "Read the errors object for the exact field path; check types, lengths, and required fields." },
  { code: "50024", title: "Cannot Execute Action on a System Message", detail: "The requested action is not supported for this system message.", fix: "Skip system messages or use an operation supported by that message type." },
  { code: "50027", title: "Invalid Webhook Token", detail: "The webhook token is invalid or no longer accepted.", fix: "Copy a valid webhook URL and rotate it if it may have been exposed." },
  { code: "429", title: "Rate Limited", detail: "Discord is throttling a route or the application globally.", fix: "Honor retry_after and the rate-limit headers; do not retry in a tight loop." },
  { code: "400", title: "Bad Request", detail: "The request could not be parsed or validated.", fix: "Check JSON syntax, content type, endpoint, and required fields." },
  { code: "401", title: "Unauthorized", detail: "The request is missing valid authentication.", fix: "Use a valid credential in a secure server-side application; never put bot tokens in a public page." },
  { code: "403", title: "Forbidden", detail: "The identity is authenticated but lacks access or permission.", fix: "Check scopes, channel access, server installation, and role hierarchy." },
  { code: "404", title: "Not Found", detail: "The endpoint or resource could not be found.", fix: "Check the API route and resource ID; avoid relying on stale cached IDs." },
  { code: "500", title: "Discord Server Error", detail: "Discord returned a server-side error.", fix: "Retry with backoff after checking Discord's service status." },
]);

function parseJson(text, label = "JSON") {
  try { return JSON.parse(String(text || "")); }
  catch (error) { throw new Error(`${label} is invalid: ${error.message}`); }
}

function decodeBase64Utf8(value) {
  const normalized = String(value || "").replaceAll("-", "+").replaceAll("_", "/").replace(/\s+/g, "");
  const binary = globalThis.atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function extractDiscohookData(input) {
  const text = String(input || "").trim();
  if (!text) throw new Error("Paste JSON, a supported share URL, or base64-encoded JSON.");
  if (text.startsWith("{") || text.startsWith("[")) return text;
  if (/^https?:\/\//i.test(text)) {
    let url;
    try { url = new URL(text); } catch { throw new Error("That share URL is invalid."); }
    if (!/^(?:www\.)?discohook\.org$/i.test(url.hostname)) throw new Error("Only discohook.org share URLs are decoded. Paste raw JSON for other sources.");
    const encoded = url.searchParams.get("data") || url.searchParams.get("payload");
    if (!encoded) throw new Error("The Discohook URL does not include a supported data or payload parameter.");
    return decodeBase64Utf8(encoded);
  }
  return decodeBase64Utf8(text);
}

export function normalizeDiscohookPayload(input) {
  const parsed = parseJson(extractDiscohookData(input), "Discohook export");
  const payloads = [];
  if (Array.isArray(parsed)) payloads.push(...parsed);
  else if (Array.isArray(parsed.messages)) payloads.push(...parsed.messages);
  else payloads.push(parsed);
  const messages = payloads.map(item => {
    const payload = item?.data && typeof item.data === "object" ? item.data : item?.message && typeof item.message === "object" ? item.message : item;
    return {
      ...(typeof payload?.content === "string" ? { content: payload.content } : {}),
      ...(Array.isArray(payload?.embeds) ? { embeds: payload.embeds } : {}),
      ...(Array.isArray(payload?.components) ? { components: payload.components } : {}),
      ...(payload?.allowed_mentions && typeof payload.allowed_mentions === "object" ? { allowed_mentions: payload.allowed_mentions } : {}),
    };
  }).filter(message => message.content || message.embeds?.length || message.components?.length);
  if (!messages.length) throw new Error("No supported message content, embeds, or components were found.");
  return { messages };
}

export function normalizeEmbedInput(input) {
  const parsed = typeof input === "string" ? parseJson(input, "Embed JSON") : input;
  const source = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.embeds) ? parsed.embeds : [parsed];
  if (!source.length || source.length > 10) throw new Error("Provide between one and ten embed objects.");
  const embeds = source.map((embed, index) => {
    if (!embed || typeof embed !== "object" || Array.isArray(embed)) throw new Error(`Embed ${index + 1} must be a JSON object.`);
    const safe = Object.fromEntries(["title", "description", "url", "color", "timestamp", "author", "footer", "image", "thumbnail", "fields"].filter(key => embed[key] !== undefined).map(key => [key, embed[key]]));
    if (!Object.keys(safe).length) throw new Error(`Embed ${index + 1} has no supported fields.`);
    return safe;
  });
  return embeds;
}

export function makeEmbedCode(embeds, target = "discord-js-v14") {
  const json = JSON.stringify(embeds, null, 2);
  const literal = JSON.stringify(json);
  if (target === "discord-py") return `import json\nimport discord\n\nembed_data = json.loads(${literal})\nembeds = [discord.Embed.from_dict(item) for item in embed_data]\n`;
  if (target === "eris") return `const embeds = ${json}.map((data) => ({ ...data }));\nawait channel.createMessage({ embeds });\n`;
  if (target === "jda") {
    const builders = embeds.map(embed => {
      const lines = ["EmbedBuilder embed = new EmbedBuilder();"];
      if (embed.title) lines.push(`embed.setTitle(${JSON.stringify(embed.title)});`);
      if (embed.description) lines.push(`embed.setDescription(${JSON.stringify(embed.description)});`);
      if (embed.url) lines.push(`embed.setUrl(${JSON.stringify(embed.url)});`);
      if (Number.isInteger(embed.color)) lines.push(`embed.setColor(new java.awt.Color(${embed.color}));`);
      if (embed.author?.name) lines.push(`embed.setAuthor(${JSON.stringify(embed.author.name)}${embed.author.url ? `, ${JSON.stringify(embed.author.url)}` : ", null"}${embed.author.icon_url ? `, ${JSON.stringify(embed.author.icon_url)}` : ", null"});`);
      if (embed.footer?.text) lines.push(`embed.setFooter(${JSON.stringify(embed.footer.text)}${embed.footer.icon_url ? `, ${JSON.stringify(embed.footer.icon_url)}` : ", null"});`);
      for (const field of embed.fields || []) lines.push(`embed.addField(${JSON.stringify(field.name)}, ${JSON.stringify(field.value)}, ${Boolean(field.inline)});`);
      if (embed.image?.url) lines.push(`embed.setImage(${JSON.stringify(embed.image.url)});`);
      if (embed.thumbnail?.url) lines.push(`embed.setThumbnail(${JSON.stringify(embed.thumbnail.url)});`);
      return lines.join("\n");
    });
    return `import net.dv8tion.jda.api.EmbedBuilder;\n\n${builders.join("\n\n")}\n`;
  }
  if (target === "discordgo") return `package main\n\nimport (\n  "encoding/json"\n  "github.com/bwmarrin/discordgo"\n)\n\nfunc buildEmbeds() ([]*discordgo.MessageEmbed, error) {\n  var embeds []*discordgo.MessageEmbed\n  err := json.Unmarshal([]byte(${literal}), &embeds)\n  return embeds, err\n}\n`;
  return `import { EmbedBuilder } from "discord.js";\n\nconst embedData = ${json};\nconst embeds = embedData.map((data) => new EmbedBuilder(data));\n// Add embeds to a message or webhook payload you control.\n`;
}

export function parseDiscordColor(value) {
  const text = String(value || "").trim();
  let rgb;
  let match = text.match(/^#?([\da-f]{3}|[\da-f]{6})$/i);
  if (match) {
    const hex = match[1].length === 3 ? [...match[1]].map(char => char + char).join("") : match[1];
    rgb = [0, 2, 4].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16));
  } else if ((match = text.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:1|0?\.\d+))?\s*\)$/i))) {
    rgb = match.slice(1, 4).map(Number);
  } else if ((match = text.match(/^hsla?\(\s*(-?\d+(?:\.\d+)?)\s*(?:deg)?\s*,\s*(\d+(?:\.\d+)?)%\s*,\s*(\d+(?:\.\d+)?)%(?:\s*,\s*(?:1|0?\.\d+))?\s*\)$/i))) {
    const hue = ((Number(match[1]) % 360) + 360) % 360 / 360;
    const saturation = Math.min(100, Number(match[2])) / 100;
    const lightness = Math.min(100, Number(match[3])) / 100;
    const hueToRgb = (p, q, t) => {
      let value = t;
      if (value < 0) value += 1;
      if (value > 1) value -= 1;
      if (value < 1 / 6) return p + (q - p) * 6 * value;
      if (value < 1 / 2) return q;
      if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
      return p;
    };
    if (saturation === 0) rgb = [lightness, lightness, lightness].map(part => Math.round(part * 255));
    else {
      const q = lightness < 0.5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation;
      const p = 2 * lightness - q;
      rgb = [hue + 1 / 3, hue, hue - 1 / 3].map(part => Math.round(hueToRgb(p, q, part) * 255));
    }
  } else throw new Error("Use #RGB, #RRGGBB, rgb(r, g, b), or hsl(h, s%, l%).");
  if (rgb.some(channel => !Number.isInteger(channel) || channel < 0 || channel > 255)) throw new Error("RGB channels must be integers from 0 to 255.");
  const [red, green, blue] = rgb;
  return { red, green, blue, hex: `#${rgb.map(channel => channel.toString(16).padStart(2, "0")).join("").toUpperCase()}`, decimal: (red << 16) + (green << 8) + blue };
}

function luminance(hex) {
  const color = parseDiscordColor(hex);
  const channels = [color.red, color.green, color.blue].map(channel => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

export function contrastRatio(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function decodeDiscordFlags(value, type = "user") {
  const raw = String(value ?? "").trim();
  if (!/^\d{1,24}$/.test(raw)) throw new Error("Enter a non-negative decimal bitfield.");
  const bitfield = BigInt(raw);
  const map = type === "system-channel" ? SYSTEM_CHANNEL_FLAG_BITS : PUBLIC_FLAG_BITS;
  const knownMask = map.reduce((mask, [bit]) => mask | bit, 0n);
  return {
    bitfield: bitfield.toString(),
    recognized: map.filter(([bit]) => (bitfield & bit) !== 0n).map(([, label]) => label),
    unknownBits: (bitfield & ~knownMask).toString(),
    note: type === "guild" ? "Guild features are strings, not a numeric flag bitfield. Use the system-channel flags decoder only for system_channel_flags." : "Flags identify bit values only; this tool does not query Discord.",
  };
}

export const DISCORD_PERMISSION_KEYS = Object.freeze([
  "view_channel", "send_messages", "embed_links", "attach_files", "read_message_history", "manage_messages", "mention_everyone", "add_reactions",
]);

export function calculateChannelPermissions({ base = {}, everyone = {}, roles = [] } = {}) {
  const everyoneApplied = {};
  const aggregateRole = {};
  const output = {};
  for (const key of DISCORD_PERMISSION_KEYS) {
    let allowed = Boolean(base[key]);
    const everyoneState = everyone[key] || "inherit";
    if (everyoneState === "deny") allowed = false;
    if (everyoneState === "allow") allowed = true;
    everyoneApplied[key] = allowed;
    let deny = false;
    let allow = false;
    for (const role of roles) {
      if (role?.[key] === "deny") deny = true;
      if (role?.[key] === "allow") allow = true;
    }
    if (deny) allowed = false;
    if (allow) allowed = true;
    aggregateRole[key] = allow ? "allow" : deny ? "deny" : "inherit";
    output[key] = { allowed, base: Boolean(base[key]), everyone: everyoneState, roles: aggregateRole[key] };
  }
  return { permissions: output, effective: Object.fromEntries(Object.entries(output).map(([key, result]) => [key, result.allowed])) };
}

export function calculateSlowmode({ hours = 0, minutes = 0, seconds = 0 } = {}) {
  const values = [hours, minutes, seconds].map(value => Number(value));
  if (values.some(value => !Number.isInteger(value) || value < 0)) throw new Error("Hours, minutes, and seconds must be non-negative whole numbers.");
  const totalSeconds = values[0] * 3600 + values[1] * 60 + values[2];
  if (totalSeconds > 21_600) throw new Error("Discord channel slowmode cannot exceed 21,600 seconds (6 hours).");
  return { totalSeconds, rateLimitPerUser: totalSeconds, label: `${Math.floor(totalSeconds / 3600)}h ${Math.floor(totalSeconds % 3600 / 60)}m ${totalSeconds % 60}s` };
}

function readU16LE(bytes, offset) { return bytes[offset] | (bytes[offset + 1] << 8); }
function skipGifSubBlocks(bytes, offset) {
  let cursor = offset;
  while (cursor < bytes.length) {
    const size = bytes[cursor++];
    if (size === 0) return cursor;
    cursor += size;
  }
  return bytes.length;
}

export function inspectDiscordImageFile(fileName, mediaType, size, bytesLike) {
  const bytes = bytesLike instanceof Uint8Array ? bytesLike : new Uint8Array(bytesLike || []);
  const name = String(fileName || "");
  const type = String(mediaType || "").toLowerCase();
  let width = 0;
  let height = 0;
  let frames = null;
  let format = type || name.split(".").at(-1)?.toLowerCase() || "unknown";
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length >= 24 && pngSignature.every((value, index) => bytes[index] === value)) {
    format = "png";
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    width = view.getUint32(16);
    height = view.getUint32(20);
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset);
      if (offset + length + 12 > bytes.length) break;
      const chunk = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
      if (chunk === "acTL" && length >= 8) frames = view.getUint32(offset + 8);
      offset += length + 12;
      if (chunk === "IEND") break;
    }
    if (frames === null) frames = 1;
  } else if (bytes.length >= 10 && ["GIF87a", "GIF89a"].includes(String.fromCharCode(...bytes.subarray(0, 6)))) {
    format = "gif";
    width = readU16LE(bytes, 6);
    height = readU16LE(bytes, 8);
    const packed = bytes[10] || 0;
    let offset = 13 + ((packed & 0x80) ? 3 * (2 ** ((packed & 0x07) + 1)) : 0);
    let count = 0;
    while (offset < bytes.length) {
      const marker = bytes[offset++];
      if (marker === 0x3b) break;
      if (marker === 0x21) {
        if (offset >= bytes.length) break;
        offset++;
        offset = skipGifSubBlocks(bytes, offset);
      } else if (marker === 0x2c) {
        if (offset + 9 > bytes.length) break;
        const imagePacked = bytes[offset + 8];
        offset += 9;
        if (imagePacked & 0x80) offset += 3 * (2 ** ((imagePacked & 0x07) + 1));
        offset += 1;
        offset = skipGifSubBlocks(bytes, offset);
        count++;
      } else break;
    }
    frames = count || 1;
  } else if (bytes.length >= 30 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") {
    format = "webp";
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 12;
    let animatedWebp = false;
    while (offset + 8 <= bytes.length) {
      const tag = String.fromCharCode(...bytes.subarray(offset, offset + 4));
      const length = view.getUint32(offset + 4, true);
      if (tag === "VP8X" && length >= 10) {
        const flags = bytes[offset + 8];
        animatedWebp = Boolean(flags & 0x02);
        width = 1 + bytes[offset + 12] + (bytes[offset + 13] << 8) + (bytes[offset + 14] << 16);
        height = 1 + bytes[offset + 15] + (bytes[offset + 16] << 8) + (bytes[offset + 17] << 16);
      } else if (tag === "VP8 " && length >= 10 && !width) {
        width = (bytes[offset + 14] | (bytes[offset + 15] << 8)) & 0x3fff;
        height = (bytes[offset + 16] | (bytes[offset + 17] << 8)) & 0x3fff;
      } else if (tag === "VP8L" && length >= 5 && !width) {
        const bits = bytes[offset + 9] | (bytes[offset + 10] << 8) | (bytes[offset + 11] << 16) | (bytes[offset + 12] << 24);
        width = (bits & 0x3fff) + 1;
        height = ((bits >>> 14) & 0x3fff) + 1;
      }
      offset += 8 + length + (length % 2);
    }
    if (width && height && !animatedWebp) frames = 1;
  } else {
    format = type.replace(/^image\//, "") || format;
  }
  const fileSize = Number(size) || bytes.byteLength;
  const limitBytes = format === "gif" || frames > 1 ? 512 * 1024 : 256 * 1024;
  const warnings = [];
  if (width && height && (width > 320 || height > 320)) warnings.push("Dimensions exceed 320 × 320 pixels.");
  if (fileSize > limitBytes) warnings.push(`File is larger than the selected ${Math.round(limitBytes / 1024)} KiB reference limit.`);
  if (!(width && height)) warnings.push("Dimensions could not be parsed from this file format.");
  if (frames === null) warnings.push("Animation frame count is unknown for this format.");
  return { format, width, height, frames, fileSize, limitBytes, warnings, valid: width > 0 && height > 0 && fileSize <= limitBytes && width <= 320 && height <= 320 };
}

export function formatDiscordMention({ type, id, name = "", animated = false } = {}) {
  const identifier = String(id || "").trim();
  if (!/^\d{17,20}$/.test(identifier)) throw new Error("Discord IDs must be 17–20 digits.");
  if (type === "user") return `<@${identifier}>`;
  if (type === "role") return `<@&${identifier}>`;
  if (type === "channel") return `<#${identifier}>`;
  if (type === "emoji") {
    const emojiName = String(name || "").trim();
    if (!/^[A-Za-z0-9_]{2,32}$/.test(emojiName)) throw new Error("Emoji names must contain 2–32 letters, numbers, or underscores.");
    return `<${animated ? "a" : ""}:${emojiName}:${identifier}>`;
  }
  if (type === "command") {
    const commandName = String(name || "").trim().replace(/^\/+/, "");
    if (!/^[a-z0-9_-]{1,32}(?:\s+[a-z0-9_-]{1,32}){0,2}$/i.test(commandName)) throw new Error("Enter a valid slash command name or subcommand path.");
    return `</${commandName}:${identifier}>`;
  }
  throw new Error("Choose a supported Discord mention type.");
}

export function searchDiscordErrors(query, catalog = DISCORD_ERROR_CATALOG) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return catalog;
  return catalog.filter(item => `${item.code} ${item.title} ${item.detail} ${item.fix}`.toLowerCase().includes(needle));
}

const AUTOMOD_REGEX_PRESETS = Object.freeze({
  links: String.raw`(?:https?:\/\/|www\.)\S+`,
  invites: String.raw`(?:discord\.gg|discord(?:app)?\.com\/invite)\/[A-Za-z0-9-]+`,
  massMentions: String.raw`@(everyone|here)`,
  repeatedChars: String.raw`(.)\1{7,}`,
  zalgo: String.raw`[\u0300-\u036f\u1ab0-\u1aff\u20d0-\u20ff]{3,}`,
});

export function buildAutoModPattern({ preset = "links", words = "", customPattern = "" } = {}) {
  if (preset === "custom") {
    if (!String(customPattern).trim()) throw new Error("Enter a regular expression pattern to test.");
    return String(customPattern).trim();
  }
  if (preset === "blockedWords") {
    const entries = String(words || "").split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    if (!entries.length) throw new Error("Enter at least one blocked word.");
    if (entries.some(value => value.length > 80)) throw new Error("Keep each blocked word under 80 characters.");
    return `(?:${entries.map(value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`;
  }
  if (!AUTOMOD_REGEX_PRESETS[preset]) throw new Error("Choose a known pattern preset.");
  return AUTOMOD_REGEX_PRESETS[preset];
}

export function testAutoModPattern(pattern, source) {
  let regex;
  try { regex = new RegExp(pattern, "gi"); }
  catch (error) { throw new Error(`JavaScript regex syntax error: ${error.message}`); }
  const text = String(source || "").slice(0, 20_000);
  const matches = [];
  for (const match of text.matchAll(regex)) {
    matches.push({ text: match[0], index: match.index });
    if (matches.length >= 100) break;
  }
  return { matches, truncated: String(source || "").length > 20_000 };
}

export function auditWebhookPayload(input) {
  const payload = typeof input === "string" ? parseJson(input, "Webhook payload") : input;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Webhook payload must be a JSON object.");
  const warnings = [];
  const content = String(payload.content || "");
  if (/@everyone|@here/i.test(content) && !payload.allowed_mentions) warnings.push("Content contains @everyone or @here but allowed_mentions is not explicit.");
  const allowed = payload.allowed_mentions;
  if (allowed?.parse?.includes("everyone")) warnings.push("allowed_mentions.parse permits everyone and here mentions.");
  if (Array.isArray(payload.embeds) && payload.embeds.length > 10) warnings.push("Discord allows at most 10 embeds per message.");
  let totalEmbedText = 0;
  for (const [index, embed] of (Array.isArray(payload.embeds) ? payload.embeds : []).entries()) {
    if (!embed || typeof embed !== "object" || Array.isArray(embed)) { warnings.push(`Embed ${index + 1} is not an object.`); continue; }
    for (const key of ["title", "description"]) totalEmbedText += String(embed[key] || "").length;
    if (String(embed.title || "").length > 256) warnings.push(`Embed ${index + 1} title exceeds 256 characters.`);
    if (String(embed.description || "").length > 4096) warnings.push(`Embed ${index + 1} description exceeds 4,096 characters.`);
    if (embed.timestamp && !Number.isFinite(Date.parse(embed.timestamp))) warnings.push(`Embed ${index + 1} has an invalid timestamp.`);
    if (Array.isArray(embed.fields)) {
      if (embed.fields.length > 25) warnings.push(`Embed ${index + 1} has more than 25 fields.`);
      for (const [fieldIndex, field] of embed.fields.entries()) {
        const label = `Embed ${index + 1}, field ${fieldIndex + 1}`;
        if (!String(field?.name || "").trim() || !String(field?.value || "").trim()) warnings.push(`${label} needs a name and a value.`);
        if (String(field?.name || "").length > 256) warnings.push(`${label} name exceeds 256 characters.`);
        if (String(field?.value || "").length > 1024) warnings.push(`${label} value exceeds 1,024 characters.`);
        totalEmbedText += String(field?.name || "").length + String(field?.value || "").length;
      }
    }
    for (const value of [embed.url, embed.author?.url, embed.author?.icon_url, embed.footer?.icon_url, embed.image?.url, embed.thumbnail?.url]) {
      if (!value) continue;
      try { if (!/^https?:$/.test(new URL(value).protocol)) warnings.push(`Embed ${index + 1} contains a non-HTTP URL.`); }
      catch { warnings.push(`Embed ${index + 1} contains an invalid URL.`); }
    }
  }
  if (totalEmbedText > 6000) warnings.push("Combined embed text exceeds Discord's 6,000-character limit.");
  if (content.length > 2000) warnings.push("Message content exceeds 2,000 characters.");
  if (!content.trim() && !payload.embeds?.length && !payload.attachments?.length) warnings.push("Payload does not contain message text, embeds, or attachments.");
  return { payload, warnings, passed: warnings.length === 0 };
}

export function dedupeParticipants(source) {
  const seen = new Set();
  return String(source || "").split(/\r?\n/).map(name => name.trim()).filter(name => {
    if (!name) return false;
    const normalized = name.toLocaleLowerCase();
    if (seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

function secureRandomIndex(maximum, cryptoImpl = globalThis.crypto) {
  if (!Number.isInteger(maximum) || maximum < 1) throw new Error("No participants are available to draw.");
  if (!cryptoImpl?.getRandomValues) throw new Error("Secure browser randomness is unavailable.");
  const range = 0x1_0000_0000;
  const ceiling = Math.floor(range / maximum) * maximum;
  const value = new Uint32Array(1);
  do { cryptoImpl.getRandomValues(value); } while (value[0] >= ceiling);
  return value[0] % maximum;
}

export function drawGiveawayWinners(participants, count, cryptoImpl = globalThis.crypto) {
  const pool = dedupeParticipants(participants);
  if (pool.length > 100_000) throw new Error("The participant list is limited to 100,000 unique entries per draw.");
  const amount = Number(count);
  if (!Number.isInteger(amount) || amount < 1 || amount > pool.length) throw new Error(`Choose between 1 and ${pool.length} winners.`);
  const winners = [];
  while (winners.length < amount) {
    const index = secureRandomIndex(pool.length, cryptoImpl);
    winners.push(pool[index]);
    pool[index] = pool[pool.length - 1];
    pool.pop();
  }
  return { winners, remaining: pool.length };
}

export function buildTournamentBracket(source) {
  const teams = String(source || "").split(/\r?\n/).map(name => name.trim()).filter(Boolean);
  if (teams.length < 2 || teams.length > 64) throw new Error("Enter between 2 and 64 teams or players.");
  const size = 2 ** Math.ceil(Math.log2(teams.length));
  const slots = [...teams, ...Array(size - teams.length).fill("")];
  const rounds = [];
  let matches = [];
  for (let index = 0; index < size; index += 2) {
    matches.push({ match: index / 2 + 1, teamA: slots[index] || "BYE", teamB: slots[index + 1] || "BYE" });
  }
  rounds.push({ name: "Round 1", matches });
  let roundNumber = 2;
  while (matches.length > 1) {
    matches = Array.from({ length: Math.ceil(matches.length / 2) }, (_, index) => ({ match: index + 1, teamA: `Winner of ${roundNumber - 1}.${index * 2 + 1}`, teamB: `Winner of ${roundNumber - 1}.${index * 2 + 2}` }));
    rounds.push({ name: matches.length === 1 ? "Final" : `Round ${roundNumber}`, matches });
    roundNumber++;
  }
  return { teams, rounds };
}

export function estimateBotHosting({ guilds = 0, cache = "balanced" } = {}) {
  const count = Number(guilds);
  if (!Number.isSafeInteger(count) || count < 0 || count > 10_000_000) throw new Error("Guild count must be a whole number from 0 to 10,000,000.");
  const profile = { minimal: 0.012, balanced: 0.035, extensive: 0.09 }[cache];
  if (!profile) throw new Error("Choose a cache profile.");
  const shards = Math.max(1, Math.ceil(count / 2500));
  const midpoint = 96 + count * profile;
  return { guilds: count, shards, cache, memoryLowMB: Math.round(midpoint * 0.7), memoryHighMB: Math.round(midpoint * 1.6), assumptions: `${profile} MB per guild plus a 96 MB process baseline; planning estimate only.` };
}

export function parseDiscordLinks(source) {
  const text = String(source || "");
  const candidates = text.match(/https?:\/\/(?:www\.)?(?:discord\.com|discordapp\.com|discord\.gg|discordapp\.net)\/[^\s<>()]+/gi) || [];
  const parsed = [];
  for (const candidate of candidates) {
    let url;
    try { url = new URL(candidate.replace(/[.,!?;:)\]]+$/, "")); } catch { continue; }
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (!["discord.com", "discordapp.com", "discord.gg", "discordapp.net"].includes(host)) continue;
    const parts = url.pathname.split("/").filter(Boolean).map(part => decodeURIComponent(part));
    const item = { original: candidate, host, kind: "link", inviteCode: "", guildId: "", channelId: "", messageId: "" };
    if ((["discord.gg", "discordapp.com"].includes(host) && parts.length) || (host === "discord.com" && parts[0] === "invite" && parts[1])) {
      item.kind = "invite";
      item.inviteCode = host === "discord.com" ? parts[1] : parts.at(-1) === "invite" ? parts.at(-2) || "" : parts[0];
    } else if (parts[0] === "channels" && parts.length >= 3) {
      item.kind = parts.length >= 4 ? "message" : "channel";
      item.guildId = parts[1] === "@me" ? "@me" : /^\d{17,20}$/.test(parts[1]) ? parts[1] : "";
      item.channelId = /^\d{17,20}$/.test(parts[2]) ? parts[2] : "";
      item.messageId = /^\d{17,20}$/.test(parts[3] || "") ? parts[3] : "";
    } else if (parts[0] === "api" && parts[1] === "webhooks" && parts.length >= 4) {
      item.kind = "webhook";
      item.channelId = "";
      item.messageId = parts[3] === "messages" ? parts[4] || "" : "";
    } else if (parts[0] === "attachments" && parts.length >= 3) {
      item.kind = "attachment";
      item.channelId = /^\d{17,20}$/.test(parts[1]) ? parts[1] : "";
    }
    parsed.push(item);
  }
  return parsed;
}

export function createWelcomeCard({ title = "Welcome aboard", member = "New member", subtitle = "Make yourself at home.", accent = "#5865F2", width = 1200, height = 480 } = {}) {
  const safeWidth = Math.max(640, Math.min(1920, Number(width) || 1200));
  const safeHeight = Math.max(320, Math.min(900, Number(height) || 480));
  const color = parseDiscordColor(accent).hex;
  const canvas = document.createElement("canvas");
  canvas.width = safeWidth;
  canvas.height = safeHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not available in this browser.");
  const gradient = context.createLinearGradient(0, 0, safeWidth, safeHeight);
  gradient.addColorStop(0, "#11141c");
  gradient.addColorStop(0.55, color);
  gradient.addColorStop(1, "#0b0d12");
  context.fillStyle = gradient;
  context.fillRect(0, 0, safeWidth, safeHeight);
  const glow = context.createRadialGradient(safeWidth * 0.78, safeHeight * 0.18, 12, safeWidth * 0.78, safeHeight * 0.18, safeHeight * 0.9);
  glow.addColorStop(0, `${color}AA`);
  glow.addColorStop(1, `${color}00`);
  context.fillStyle = glow;
  context.fillRect(0, 0, safeWidth, safeHeight);
  context.fillStyle = "rgba(8,12,20,.34)";
  context.fillRect(34, 34, safeWidth - 68, safeHeight - 68);
  context.strokeStyle = "rgba(255,255,255,.26)";
  context.lineWidth = 2;
  context.strokeRect(35, 35, safeWidth - 70, safeHeight - 70);
  context.textAlign = "center";
  context.fillStyle = "#b8f5e6";
  context.font = `700 ${Math.round(safeHeight * 0.07)}px Inter, sans-serif`;
  context.fillText(String(title).slice(0, 90), safeWidth / 2, safeHeight * 0.33, safeWidth - 120);
  context.fillStyle = "#fff";
  context.font = `800 ${Math.round(safeHeight * 0.16)}px Inter, sans-serif`;
  context.fillText(String(member).slice(0, 60), safeWidth / 2, safeHeight * 0.57, safeWidth - 120);
  context.fillStyle = "rgba(255,255,255,.78)";
  context.font = `500 ${Math.round(safeHeight * 0.055)}px Inter, sans-serif`;
  context.fillText(String(subtitle).slice(0, 120), safeWidth / 2, safeHeight * 0.73, safeWidth - 120);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve({ blob, width: safeWidth, height: safeHeight }) : reject(new Error("Could not export a PNG from this browser.")), "image/png"));
}
