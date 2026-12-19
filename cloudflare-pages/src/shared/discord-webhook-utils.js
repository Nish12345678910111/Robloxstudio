export const DISCORD_EMBED_LIMIT = 10;
export const DISCORD_FIELDS_PER_EMBED_LIMIT = 25;
export const DISCORD_EMBED_TEXT_LIMIT = 6000;
export const DISCORD_ATTACHMENT_LIMIT = 10;
const DISCORD_HOSTS = new Set(["discord.com", "discordapp.com"]);
const OPERATIONS = new Set(["inspect", "send-message", "edit-webhook", "edit-message", "delete-message", "delete-webhook"]);

export function normalizeDiscordWebhookUrl(value) {
  let url;
  try { url = new URL(String(value || "").trim()); }
  catch { throw new Error("Paste a complete Discord webhook URL, including its token."); }
  if (url.protocol !== "https:" || !DISCORD_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password || url.port || url.search || url.hash) {
    throw new Error("Use the HTTPS discord.com or discordapp.com webhook URL copied from Discord, without extra query data.");
  }
  const match = url.pathname.match(/^\/api\/webhooks\/(\d{17,20})\/([A-Za-z0-9._-]{16,256})\/?$/);
  if (!match) throw new Error("That URL does not match a Discord webhook endpoint. Check the webhook ID and token.");
  return `${url.origin}/api/webhooks/${match[1]}/${match[2]}`;
}

const MESSAGE_OPERATIONS = new Set(["send-message", "edit-message", "delete-message"]);

export function buildDiscordWebhookEndpoint(webhookUrl, { operation, messageId = "", threadId = "", threadName = "", wait = true } = {}) {
  if (!OPERATIONS.has(operation)) throw new Error("Choose a valid webhook operation.");
  const base = new URL(normalizeDiscordWebhookUrl(webhookUrl));
  if (["edit-message", "delete-message"].includes(operation)) {
    const id = String(messageId || "").trim();
    if (!/^\d{17,20}$/.test(id)) throw new Error("Enter the Discord message ID to edit or delete.");
    base.pathname += `/messages/${id}`;
  }
  if (MESSAGE_OPERATIONS.has(operation) && threadId) {
    if (!/^\d{17,20}$/.test(String(threadId).trim())) throw new Error("Thread IDs must be a 17–20 digit Discord ID.");
    base.searchParams.set("thread_id", String(threadId).trim());
  }
  if (operation === "send-message" && String(threadName || "").trim()) {
    base.searchParams.set("thread_name", String(threadName).trim().slice(0, 100));
  }
  if (operation === "send-message" && wait) base.searchParams.set("wait", "true");
  return base.href;
}

function parseMentionIds(value, label) {
  const values = Array.isArray(value) ? value : String(value || "").split(/[\s,]+/).filter(Boolean);
  const unique = [...new Set(values.map(item => String(item).trim()).filter(Boolean))];
  if (unique.some(id => !/^\d{17,20}$/.test(id))) throw new Error(`${label} must be comma-separated 17–20 digit Discord IDs.`);
  if (unique.length > 100) throw new Error(`${label} can contain at most 100 IDs.`);
  return unique;
}

function colorToNumber(value) {
  if (Number.isInteger(value) && value >= 0 && value <= 0xffffff) return value;
  const text = String(value || "").trim();
  const match = text.match(/^#?([0-9a-f]{6})$/i);
  return match ? Number.parseInt(match[1], 16) : undefined;
}

function nonEmptyObject(entries) {
  return Object.fromEntries(entries.filter(([, value]) => value !== "" && value !== null && value !== undefined));
}

export function makeDiscordMessagePayload(draft = {}, files = []) {
  const payload = {};
  const content = String(draft.content || "");
  if (content) payload.content = content;
  const username = String(draft.username || "").trim();
  if (username) payload.username = username;
  const avatarUrl = String(draft.avatar_url || "").trim();
  if (avatarUrl) payload.avatar_url = avatarUrl;
  if (draft.tts) payload.tts = true;

  const mentions = draft.allowed_mentions || {};
  payload.allowed_mentions = {
    parse: [...new Set((Array.isArray(mentions.parse) ? mentions.parse : []).filter(item => ["everyone", "users", "roles"].includes(item)))],
    users: parseMentionIds(mentions.users, "Allowed user IDs"),
    roles: parseMentionIds(mentions.roles, "Allowed role IDs"),
    replied_user: Boolean(mentions.replied_user),
  };
  const flags = Number(draft.flags || 0);
  if (Number.isInteger(flags) && flags > 0) payload.flags = flags;

  if (Array.isArray(draft.embeds)) {
    payload.embeds = draft.embeds.slice(0, DISCORD_EMBED_LIMIT).map(embed => {
      const author = embed?.author || {};
      const footer = embed?.footer || {};
      const output = nonEmptyObject([
        ["title", String(embed?.title || "")],
        ["description", String(embed?.description || "")],
        ["url", String(embed?.url || "").trim()],
        ["color", colorToNumber(embed?.color)],
        ["timestamp", embed?.timestamp ? (new Date(embed.timestamp).toISOString()) : undefined],
        ["author", String(author.name || "").trim() ? nonEmptyObject([["name", String(author.name).trim()], ["url", String(author.url || "").trim()], ["icon_url", String(author.icon_url || "").trim()]]) : undefined],
        ["footer", String(footer.text || "").trim() ? nonEmptyObject([["text", String(footer.text).trim()], ["icon_url", String(footer.icon_url || "").trim()]]) : undefined],
        ["image", String(embed?.image?.url || "").trim() ? { url: String(embed.image.url).trim() } : undefined],
        ["thumbnail", String(embed?.thumbnail?.url || "").trim() ? { url: String(embed.thumbnail.url).trim() } : undefined],
        ["fields", Array.isArray(embed?.fields) && embed.fields.length ? embed.fields.map(field => ({
          name: String(field?.name || ""), value: String(field?.value || ""), inline: Boolean(field?.inline),
        })) : undefined],
      ]);
      return output;
    });
  }
  if (files.length) payload.attachments = files.map((file, index) => ({ id: index, filename: String(file.name || `attachment-${index + 1}`) }));
  return payload;
}

export function countDiscordEmbedCharacters(embeds) {
  if (!Array.isArray(embeds)) return 0;
  return embeds.reduce((total, embed) => total
    + String(embed?.title || "").length
    + String(embed?.description || "").length
    + String(embed?.author?.name || "").length
    + String(embed?.footer?.text || "").length
    + (Array.isArray(embed?.fields) ? embed.fields.reduce((fieldTotal, field) => fieldTotal + String(field?.name || "").length + String(field?.value || "").length, 0) : 0), 0);
}

export function validateDiscordMessagePayload(payload, files = []) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "Message JSON must be an object.";
  if (String(payload.content || "").length > 2000) return "Message content is limited to 2,000 characters.";
  if (files.length > DISCORD_ATTACHMENT_LIMIT) return `Choose no more than ${DISCORD_ATTACHMENT_LIMIT} local files.`;
  if (payload.embeds !== undefined && !Array.isArray(payload.embeds)) return "The embeds value must be an array.";
  const embeds = Array.isArray(payload.embeds) ? payload.embeds : [];
  if (embeds.length > DISCORD_EMBED_LIMIT) return `Discord allows up to ${DISCORD_EMBED_LIMIT} embeds per message.`;
  for (const [index, embed] of embeds.entries()) {
    if (!embed || typeof embed !== "object" || Array.isArray(embed)) return `Embed ${index + 1} must be an object.`;
    if (!Object.keys(embed).length) return `Embed ${index + 1} is empty. Add content or remove it.`;
    if (String(embed.title || "").length > 256) return `Embed ${index + 1} title is limited to 256 characters.`;
    if (String(embed.description || "").length > 4096) return `Embed ${index + 1} description is limited to 4,096 characters.`;
    if (embed.fields !== undefined && !Array.isArray(embed.fields)) return `Embed ${index + 1} fields must be an array.`;
    const fields = Array.isArray(embed.fields) ? embed.fields : [];
    if (fields.length > DISCORD_FIELDS_PER_EMBED_LIMIT) return `Embed ${index + 1} can contain at most ${DISCORD_FIELDS_PER_EMBED_LIMIT} fields.`;
    for (const [fieldIndex, field] of fields.entries()) {
      if (String(field?.name || "").length > 256) return `Embed ${index + 1}, field ${fieldIndex + 1} name is limited to 256 characters.`;
      if (String(field?.value || "").length > 1024) return `Embed ${index + 1}, field ${fieldIndex + 1} value is limited to 1,024 characters.`;
      if (!String(field?.name || "").trim() || !String(field?.value || "").trim()) return `Embed ${index + 1}, field ${fieldIndex + 1} needs both a name and a value.`;
    }
    if (String(embed.author?.name || "").length > 256) return `Embed ${index + 1} author is limited to 256 characters.`;
    if (String(embed.footer?.text || "").length > 2048) return `Embed ${index + 1} footer is limited to 2,048 characters.`;
  }
  if (countDiscordEmbedCharacters(embeds) > DISCORD_EMBED_TEXT_LIMIT) return `Embed text totals ${countDiscordEmbedCharacters(embeds)} characters; Discord's shared limit is ${DISCORD_EMBED_TEXT_LIMIT}.`;
  const allowedFlags = 4 | 4096;
  if (payload.flags !== undefined && (!Number.isInteger(payload.flags) || payload.flags < 0 || (payload.flags & ~allowedFlags) !== 0)) return "Only Suppress Embeds and Suppress Notifications message flags are supported by this builder.";
  if (!String(payload.content || "").trim() && !embeds.length && !files.length) return "Add message text, at least one embed, or a local attachment before sending.";
  if (payload.allowed_mentions !== undefined) {
    const allowed = payload.allowed_mentions;
    if (!allowed || typeof allowed !== "object" || Array.isArray(allowed)) return "Allowed mentions must be a JSON object.";
    if (allowed.users !== undefined) parseMentionIds(allowed.users, "Allowed user IDs");
    if (allowed.roles !== undefined) parseMentionIds(allowed.roles, "Allowed role IDs");
    if (allowed.parse !== undefined && (!Array.isArray(allowed.parse) || allowed.parse.some(item => !["everyone", "users", "roles"].includes(item)))) return "Allowed mention parse values must be everyone, users, or roles.";
  }
  return "";
}

const shellQuote = value => `'${String(value).replaceAll("'", "'\\''")}'`;

export function formatDiscordWebhookCurl({ method, endpoint, payload = null, files = [] }) {
  const lines = [`curl --request ${String(method || "POST").toUpperCase()} ${shellQuote(endpoint)}`, "  --header 'Accept: application/json'"];
  if (payload !== null && payload !== undefined) {
    if (files.length) {
      lines.push(`  --form ${shellQuote(`payload_json=${JSON.stringify(payload)}`)}`);
      files.forEach((file, index) => lines.push(`  --form ${shellQuote(`files[${index}]=@/PATH/TO/${file.name || `attachment-${index + 1}`}`)}`));
    } else {
      lines.push("  --header 'Content-Type: application/json'");
      lines.push(`  --data ${shellQuote(JSON.stringify(payload))}`);
    }
  }
  return lines.join(" \\\n");
}
