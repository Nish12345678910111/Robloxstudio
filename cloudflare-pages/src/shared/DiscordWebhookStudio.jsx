"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePageMeta } from "./usePageMeta.js";
import GuidedTour from "./GuidedTour.jsx";
import { DISCORD_WEBHOOK_STUDIO_SEO } from "./discord-webhook-seo.js";
import { safePageUrl } from "./nish-discord-tools-utils.js";
import {
  buildDiscordWebhookEndpoint,
  countDiscordEmbedCharacters,
  formatDiscordWebhookCurl,
  makeDiscordMessagePayload,
  normalizeDiscordWebhookUrl,
  validateDiscordMessagePayload,
} from "./discord-webhook-utils.js";
import "./discord-webhook-studio.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const PRESETS_KEY = "nish.discord-webhook-presets.v1";
const ACTIONS = Object.freeze({
  inspect: { label: "Inspect webhook", method: "GET" },
  "send-message": { label: "Send message", method: "POST" },
  "edit-webhook": { label: "Update webhook", method: "PATCH" },
  "edit-message": { label: "Edit message", method: "PATCH" },
  "delete-message": { label: "Delete message", method: "DELETE" },
  "delete-webhook": { label: "Delete webhook", method: "DELETE" },
});

const emptyEmbed = () => ({
  title: "", url: "", description: "", color: "#5865f2",
  author: { name: "", url: "", icon_url: "" },
  footer: { text: "", icon_url: "" },
  timestamp: "", image: { url: "" }, thumbnail: { url: "" }, fields: [],
});

const emptyDraft = () => ({
  content: "", username: "", avatar_url: "", tts: false,
  allowed_mentions: { parse: [], users: [], roles: [], replied_user: false },
  flags: 0, embeds: [],
});

const DISCORD_COLOR_PRESETS = ["#5865f2", "#57f287", "#fee75c", "#eb459e", "#ed4245", "#1abc9c", "#3498db", "#9b59b6", "#e67e22", "#2c2f33"];

const MESSAGE_TEMPLATES = Object.freeze({
  announcement: {
    label: "Launch announcement",
    draft: {
      ...emptyDraft(),
      content: "✨ **Something new is here!**",
      embeds: [{ ...emptyEmbed(), title: "A new update just landed", description: "Share the headline, key details, and a useful link with your community.", color: "#8793ff", footer: { text: "Nish Productions · Announcement", icon_url: "" } }],
    },
  },
  release: {
    label: "Release notes",
    draft: {
      ...emptyDraft(),
      embeds: [{ ...emptyEmbed(), title: "Release notes · v1.0.0", description: "A short summary of what changed in this release.", color: "#57d6b3", fields: [
        { name: "New", value: "Describe a new feature", inline: true },
        { name: "Improved", value: "Describe an improvement", inline: true },
        { name: "Fixed", value: "Describe a fix", inline: false },
      ], footer: { text: "Release update", icon_url: "" } }],
    },
  },
  status: {
    label: "Service status",
    draft: {
      ...emptyDraft(),
      embeds: [{ ...emptyEmbed(), title: "All systems operational", description: "No active incidents are currently reported. Update this message with the latest service status.", color: "#39c98a", fields: [
        { name: "API", value: "Operational", inline: true },
        { name: "Website", value: "Operational", inline: true },
      ], footer: { text: "Status update", icon_url: "" } }],
    },
  },
  event: {
    label: "Event reminder",
    draft: {
      ...emptyDraft(),
      content: "📅 **Save the date!**",
      embeds: [{ ...emptyEmbed(), title: "Community event", description: "Add the time, location, and what people can expect.", color: "#bf8cff", fields: [
        { name: "When", value: "Date · time · timezone", inline: true },
        { name: "Where", value: "Channel or event link", inline: true },
      ] }],
    },
  },
  rules: {
    label: "Server rules",
    draft: {
      ...emptyDraft(),
      embeds: [{ ...emptyEmbed(), title: "Server rules", description: "1. Be respectful.\n2. Keep posts in the right channel.\n3. No spam or unsolicited advertising.\n4. Follow Discord's Terms of Service.", color: "#7788ff", footer: { text: "Thanks for helping keep this community welcoming.", icon_url: "" } }],
    },
  },
  giveaway: {
    label: "Giveaway",
    draft: {
      ...emptyDraft(),
      content: "🎉 **Giveaway time!** React or follow the instructions below to enter.",
      embeds: [{ ...emptyEmbed(), title: "Community giveaway", description: "**Prize:** Add the prize\n**Ends:** Add the date and time\n**How to enter:** Add clear entry steps", color: "#ff78ae", footer: { text: "The winner will be contacted by a moderator.", icon_url: "" } }],
    },
  },
  stream: {
    label: "Stream is live",
    draft: {
      ...emptyDraft(),
      content: "🔴 **We’re live!** Join the stream now.",
      embeds: [{ ...emptyEmbed(), title: "Live now", description: "We’re streaming. Add a short description of what’s happening.", url: "https://example.com", color: "#ec566b", footer: { text: "Stream announcement", icon_url: "" } }],
    },
  },
  changelog: {
    label: "Changelog",
    draft: {
      ...emptyDraft(),
      embeds: [{ ...emptyEmbed(), title: "What’s new", description: "List the latest changes, improvements, and fixes.", color: "#7bd8b6", fields: [
        { name: "Added", value: "New feature", inline: false },
        { name: "Changed", value: "Improvement", inline: false },
        { name: "Fixed", value: "Bug fix", inline: false },
      ] }],
    },
  },
});

function safeReadPresets() {
  if (typeof localStorage === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(PRESETS_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter(item => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.webhookUrl === "string").slice(0, 30) : [];
  } catch { return []; }
}

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function localDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function colourString(value) {
  if (Number.isInteger(value) && value >= 0 && value <= 0xffffff) return `#${value.toString(16).padStart(6, "0")}`;
  return /^#?[0-9a-f]{6}$/i.test(String(value || "")) ? `#${String(value).replace("#", "")}` : "#5865f2";
}

function normalizeImportedPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Import a Discord message JSON object.");
  const mentions = payload.allowed_mentions || {};
  const embeds = Array.isArray(payload.embeds) ? payload.embeds : [];
  if (embeds.length > 10) throw new Error("Discord allows up to 10 embeds per message.");
  return {
    content: String(payload.content || ""),
    username: String(payload.username || ""),
    avatar_url: String(payload.avatar_url || ""),
    tts: Boolean(payload.tts),
    allowed_mentions: {
      parse: Array.isArray(mentions.parse) ? mentions.parse.filter(value => ["everyone", "users", "roles"].includes(value)) : [],
      users: Array.isArray(mentions.users) ? mentions.users.map(String) : [],
      roles: Array.isArray(mentions.roles) ? mentions.roles.map(String) : [],
      replied_user: Boolean(mentions.replied_user),
    },
    flags: Number(payload.flags || 0),
    embeds: embeds.map(embed => ({
      ...emptyEmbed(), ...embed,
      color: colourString(embed.color),
      author: { ...emptyEmbed().author, ...(embed.author || {}) },
      footer: { ...emptyEmbed().footer, ...(embed.footer || {}) },
      image: { url: String(embed.image?.url || "") },
      thumbnail: { url: String(embed.thumbnail?.url || "") },
      timestamp: localDateTime(embed.timestamp),
      fields: Array.isArray(embed.fields) ? embed.fields.map(field => ({ name: String(field.name || ""), value: String(field.value || ""), inline: Boolean(field.inline) })) : [],
    })),
  };
}

function safePreviewUrl(value) {
  try { return safePageUrl(value).href; }
  catch { return ""; }
}

function redactSecrets(value) {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key,
    /token|secret|password/i.test(key) ? "[redacted]" : redactSecrets(item),
  ]));
}

function redactResponseText(text, secret) {
  const value = String(text || "");
  try {
    const safe = JSON.stringify(redactSecrets(JSON.parse(value)), null, 2);
    return secret ? safe.replaceAll(secret, "[redacted]") : safe;
  } catch { return secret ? value.replaceAll(secret, "[redacted]") : value; }
}

function safeEndpointLabel(endpoint, webhookUrl) {
  try {
    const url = new URL(endpoint);
    const token = new URL(webhookUrl).pathname.split("/").at(-1);
    return `${url.origin}${url.pathname.replace(token, "[webhook-token]")}${url.search}`;
  } catch { return "Discord webhook endpoint"; }
}

function responseRetryAfter(response, body) {
  const bodySeconds = Number(body?.retry_after);
  const headerSeconds = Number(response.headers.get("x-ratelimit-reset-after"));
  const retrySeconds = Number(response.headers.get("retry-after"));
  const seconds = Number.isFinite(bodySeconds) && bodySeconds > 0 ? bodySeconds
    : Number.isFinite(headerSeconds) && headerSeconds > 0 ? headerSeconds
      : retrySeconds;
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 0;
}

function isImageFile(file) {
  return /^image\//i.test(String(file?.type || "")) || /\.(?:png|jpe?g|gif|webp|avif)$/i.test(String(file?.name || ""));
}

function prettyBytes(size) {
  if (!Number.isFinite(size) || size < 0) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function MarkdownTools({ onInsert }) {
  const formats = [
    ["Bold", "**", "**"], ["Italic", "*", "*"], ["Underline", "__", "__"],
    ["Strike", "~~", "~~"], ["Inline code", "`", "`"], ["Spoiler", "||", "||"],
    ["Quote", "> ", ""], ["Code block", "```\n", "\n```"], ["Link", "[", "](https://example.com)"], ["Relative timestamp", "__DISCORD_TIMESTAMP__", ""],
  ];
  return <div className="dws-markdown-tools" aria-label="Markdown formatting tools">
    <span>Markdown</span>{formats.map(([label, before, after]) => <button key={label} type="button" title={`Wrap selection as ${label}`} onClick={() => onInsert(before, after)}>{label}</button>)}
  </div>;
}

function EmbedPreview({ embed, index }) {
  const data = embed && typeof embed === "object" && !Array.isArray(embed) ? embed : {};
  const color = colourString(data.color);
  const authorIcon = safePreviewUrl(data.author?.icon_url);
  const footerIcon = safePreviewUrl(data.footer?.icon_url);
  const thumbnail = safePreviewUrl(data.thumbnail?.url);
  const image = safePreviewUrl(data.image?.url);
  const link = safePreviewUrl(data.url);
  return <article className="dws-preview-embed" style={{ "--embed-color": color }}>
    {data.author?.name && <div className="dws-preview-author">{authorIcon && <img src={authorIcon} alt="" referrerPolicy="no-referrer" />}<span>{String(data.author.name)}</span></div>}
    {thumbnail && <img className="dws-preview-thumbnail" src={thumbnail} alt="Embed thumbnail" loading="lazy" referrerPolicy="no-referrer" />}
    {data.title && (link ? <a className="dws-preview-title" href={link} target="_blank" rel="noopener noreferrer">{String(data.title)}</a> : <h4 className="dws-preview-title">{String(data.title)}</h4>)}
    {data.description && <p className="dws-preview-description">{String(data.description)}</p>}
    {Array.isArray(data.fields) && data.fields.length > 0 && <div className="dws-preview-fields">{data.fields.map((field, fieldIndex) => <div className={field?.inline ? "is-inline" : ""} key={`${index}-${fieldIndex}`}><b>{String(field?.name || "Field name")}</b><p>{String(field?.value || "Field value")}</p></div>)}</div>}
    {image && <img className="dws-preview-image" src={image} alt="Embed image" loading="lazy" referrerPolicy="no-referrer" />}
    {(data.footer?.text || data.timestamp) && <div className="dws-preview-footer">{footerIcon && <img src={footerIcon} alt="" referrerPolicy="no-referrer" />}<span>{String(data.footer?.text || "")}{data.footer?.text && data.timestamp ? " · " : ""}{data.timestamp && !Number.isNaN(new Date(data.timestamp).getTime()) ? new Date(data.timestamp).toLocaleString() : ""}</span></div>}
  </article>;
}

function DiscordMessagePreview({ payload, username, avatarUrl }) {
  const avatar = safePreviewUrl(avatarUrl || payload.avatar_url);
  const name = String(username || payload.username || "Nish Productions").slice(0, 80);
  const embeds = Array.isArray(payload.embeds) ? payload.embeds : [];
  return <div className="dws-discord-preview">
    <div className="dws-channel-bar"><span>#</span><b>webhook-preview</b><small>LIVE LOCAL PREVIEW</small></div>
    <div className="dws-preview-message">
      {avatar ? <img className="dws-preview-avatar" src={avatar} alt="" referrerPolicy="no-referrer" /> : <div className="dws-preview-avatar dws-preview-avatar-fallback">n</div>}
      <div className="dws-preview-main">
        <div className="dws-preview-author-line"><b>{name}</b><span>APP</span><time>Today at 12:00 PM</time></div>
        {payload.content && <p className="dws-preview-content">{payload.content}</p>}
        {embeds.map((embed, index) => <EmbedPreview key={index} embed={embed} index={index} />)}
        {Array.isArray(payload.attachments) && payload.attachments.length > 0 && <div className="dws-preview-attachments">{payload.attachments.map(file => <span key={`${file.id}-${file.filename}`}>▧ {file.filename}</span>)}</div>}
        {!payload.content && !embeds.length && !payload.attachments?.length && <p className="dws-preview-placeholder">Your message preview will appear here.</p>}
      </div>
    </div>
  </div>;
}

export default function DiscordWebhookStudio() {
  usePageMeta(DISCORD_WEBHOOK_STUDIO_SEO);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [revealUrl, setRevealUrl] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [files, setFiles] = useState([]);
  const [presets, setPresets] = useState(safeReadPresets);
  const [presetName, setPresetName] = useState("");
  const [selectedPreset, setSelectedPreset] = useState("");
  const [template, setTemplate] = useState("announcement");
  const [operation, setOperation] = useState("send-message");
  const [messageId, setMessageId] = useState("");
  const [threadId, setThreadId] = useState("");
  const [threadName, setThreadName] = useState("");
  const [responseWait, setResponseWait] = useState(true);
  const [webhookUpdate, setWebhookUpdate] = useState({ name: "", avatarUrl: "", channelId: "" });
  const [rawMode, setRawMode] = useState(false);
  const [rawJson, setRawJson] = useState("");
  const [rawError, setRawError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [notice, setNotice] = useState("");
  const [presetError, setPresetError] = useState("");
  const [secretCopied, setSecretCopied] = useState(false);
  const [curlText, setCurlText] = useState("");
  const [rateLimitRemaining, setRateLimitRemaining] = useState(0);
  const contentRef = useRef(null);
  const markdownTarget = useRef({ kind: "content" });
  const descriptionRefs = useRef({});
  const importRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => {
    try {
      if (typeof localStorage === "undefined") throw new Error("Storage is unavailable");
      localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
      setPresetError("");
    } catch { setPresetError("Browser storage is unavailable or full. Your current session still works, but presets were not saved."); }
  }, [presets]);

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    if (!result?.retryAfter) { setRateLimitRemaining(0); return undefined; }
    setRateLimitRemaining(result.retryAfter);
    const timer = window.setInterval(() => setRateLimitRemaining(value => Math.max(0, value - 1)), 1_000);
    return () => window.clearInterval(timer);
  }, [result?.retryAfter]);

  const formPayloadState = useMemo(() => {
    try { return { payload: makeDiscordMessagePayload(draft, files), error: "" }; }
    catch (error) { return { payload: null, error: error.message || "Message fields are invalid." }; }
  }, [draft, files]);

  const parsedRaw = useMemo(() => {
    if (!rawMode) return { payload: null, error: "" };
    try {
      const payload = JSON.parse(rawJson || "{}");
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { payload: null, error: "Message JSON must be an object." };
      return { payload, error: "" };
    } catch (error) { return { payload: null, error: error.message || "Fix the JSON syntax to preview and send." }; }
  }, [rawJson, rawMode]);

  const previewPayload = rawMode
    ? (parsedRaw.payload || {})
    : (formPayloadState.payload || { content: draft.content, embeds: draft.embeds, attachments: files.map((file, index) => ({ id: index, filename: file.name })) });
  const embedCharacters = countDiscordEmbedCharacters(previewPayload.embeds || []);
  const canEditMessage = operation === "edit-message" || operation === "delete-message";
  const currentAction = ACTIONS[operation];

  function updateDraft(key, value) { setDraft(current => ({ ...current, [key]: value })); }
  function updateEmbed(index, key, value) {
    setDraft(current => ({ ...current, embeds: current.embeds.map((embed, itemIndex) => itemIndex === index ? { ...embed, [key]: value } : embed) }));
  }
  function updateEmbedGroup(index, group, key, value) {
    setDraft(current => ({ ...current, embeds: current.embeds.map((embed, itemIndex) => itemIndex === index ? { ...embed, [group]: { ...(embed[group] || {}), [key]: value } } : embed) }));
  }
  function updateEmbedField(index, fieldIndex, key, value) {
    setDraft(current => ({ ...current, embeds: current.embeds.map((embed, itemIndex) => itemIndex === index ? {
      ...embed, fields: embed.fields.map((field, currentIndex) => currentIndex === fieldIndex ? { ...field, [key]: value } : field),
    } : embed) }));
  }
  function addEmbed() {
    setDraft(current => current.embeds.length >= 10 ? current : { ...current, embeds: [...current.embeds, emptyEmbed()] });
  }
  function moveEmbed(index, direction) {
    setDraft(current => {
      const destination = index + direction;
      if (destination < 0 || destination >= current.embeds.length) return current;
      const embeds = [...current.embeds];
      [embeds[index], embeds[destination]] = [embeds[destination], embeds[index]];
      return { ...current, embeds };
    });
  }
  function duplicateEmbed(index) {
    setDraft(current => current.embeds.length >= 10 ? current : {
      ...current, embeds: [...current.embeds.slice(0, index + 1), clone(current.embeds[index]), ...current.embeds.slice(index + 1)],
    });
  }
  function deleteEmbed(index) {
    setDraft(current => ({ ...current, embeds: current.embeds.filter((_, itemIndex) => itemIndex !== index) }));
  }
  function addEmbedField(index) {
    setDraft(current => ({ ...current, embeds: current.embeds.map((embed, itemIndex) => itemIndex !== index || embed.fields.length >= 25 ? embed : {
      ...embed, fields: [...embed.fields, { name: "", value: "", inline: false }],
    }) }));
  }
  function removeEmbedField(index, fieldIndex) {
    setDraft(current => ({ ...current, embeds: current.embeds.map((embed, itemIndex) => itemIndex === index ? {
      ...embed, fields: embed.fields.filter((_, currentIndex) => currentIndex !== fieldIndex),
    } : embed) }));
  }
  function moveEmbedField(index, fieldIndex, direction) {
    setDraft(current => ({ ...current, embeds: current.embeds.map((embed, itemIndex) => {
      if (itemIndex !== index) return embed;
      const destination = fieldIndex + direction;
      if (destination < 0 || destination >= embed.fields.length) return embed;
      const fields = [...embed.fields];
      [fields[fieldIndex], fields[destination]] = [fields[destination], fields[fieldIndex]];
      return { ...embed, fields };
    }) }));
  }

  function insertMarkdown(before, after) {
    const target = markdownTarget.current;
    const textarea = target.kind === "content" ? contentRef.current : descriptionRefs.current[target.index];
    const value = target.kind === "content" ? draft.content : draft.embeds[target.index]?.description || "";
    const start = textarea?.selectionStart ?? value.length;
    const end = textarea?.selectionEnd ?? value.length;
    const isTimestamp = before === "__DISCORD_TIMESTAMP__";
    const selected = value.slice(start, end) || "text";
    const inserted = isTimestamp ? `<t:${Math.floor(Date.now() / 1000)}:R>` : `${before}${selected}${after}`;
    const next = `${value.slice(0, start)}${inserted}${value.slice(end)}`;
    if (target.kind === "content") updateDraft("content", next);
    else updateEmbed(target.index, "description", next);
    requestAnimationFrame(() => {
      if (!textarea) return;
      textarea.focus();
      const selectionStart = start + (isTimestamp ? 0 : before.length);
      textarea.setSelectionRange(selectionStart, selectionStart + (isTimestamp ? inserted.length : selected.length));
    });
  }

  function selectTemplate() {
    const selected = MESSAGE_TEMPLATES[template];
    if (!selected) return;
    setDraft(clone(selected.draft));
    setFiles([]);
    setRawMode(false);
    setNotice(`Loaded the ${selected.label.toLowerCase()} template. Edit it before sending.`);
    setResult(null);
  }

  function saveCurrentPreset() {
    setPresetError("");
    let normalized;
    try { normalized = normalizeDiscordWebhookUrl(webhookUrl); }
    catch (error) { setPresetError(error.message); return; }
    const name = presetName.trim().slice(0, 50) || `Webhook preset ${presets.length + 1}`;
    const item = { id: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`, name, webhookUrl: normalized, draft: clone(draft), threadName, updatedAt: new Date().toISOString() };
    setPresets(current => [item, ...current.filter(preset => preset.name.toLowerCase() !== name.toLowerCase())].slice(0, 30));
    setSelectedPreset(item.id);
    setPresetName("");
    setNotice("Preset saved in this browser's localStorage. It is not synced to an account or server.");
  }

  function loadSelectedPreset() {
    const preset = presets.find(item => item.id === selectedPreset);
    if (!preset) return;
    try { setWebhookUrl(normalizeDiscordWebhookUrl(preset.webhookUrl)); }
    catch { setPresetError("This saved URL is no longer valid. Edit the preset URL and save it again."); return; }
    setDraft(normalizeImportedPayload(preset.draft || {}));
    setThreadName(String(preset.threadName || ""));
    setFiles([]);
    setRawMode(false);
    setNotice(`Loaded “${preset.name}”. Local files are not stored in presets; choose them again if needed.`);
  }

  function deleteSelectedPreset() {
    if (!selectedPreset) return;
    setPresets(current => current.filter(item => item.id !== selectedPreset));
    setSelectedPreset("");
    setNotice("Local preset removed from this browser.");
  }

  function importPayloadText(text) {
    try {
      const payload = JSON.parse(text);
      const validation = validateDiscordMessagePayload(payload, []);
      if (validation && validation !== "Add message text, at least one embed, or a local attachment before sending.") throw new Error(validation);
      const next = normalizeImportedPayload(payload);
      setDraft(next);
      setRawJson(JSON.stringify(payload, null, 2));
      setRawError("");
      setRawMode(false);
      setNotice("Message JSON imported into the editor. Local files are not included in JSON exports.");
      setResult(null);
    } catch (error) { setRawError(error.message || "Could not import that Discord JSON payload."); setRawMode(true); setRawJson(String(text || "")); }
  }

  function exportPayload() {
    const payload = rawMode && parsedRaw.payload ? parsedRaw.payload : formPayloadState.payload;
    if (!payload) { setNotice(rawError || formPayloadState.error || "Fix the message JSON before exporting."); return; }
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = "discord-webhook-payload.json"; link.click();
    URL.revokeObjectURL(url);
    setNotice("Exported message payload JSON. Webhook URLs and local files are not included.");
  }

  function applyRawJson() {
    if (parsedRaw.error) { setRawError(parsedRaw.error); return; }
    try {
      const nextDraft = normalizeImportedPayload(parsedRaw.payload);
      const validation = validateDiscordMessagePayload(parsedRaw.payload, files);
      if (validation) throw new Error(validation);
      setDraft(nextDraft);
      setRawMode(false);
      setRawError("");
      setNotice("Raw JSON applied to the form editor. Any selected local files remain in the attachment list.");
    } catch (error) { setRawError(error.message || "That JSON payload cannot be applied."); }
  }

  function currentPayload() {
    if (rawMode) {
      if (parsedRaw.error || !parsedRaw.payload) throw new Error(parsedRaw.error || "Fix the JSON before sending.");
      const payload = { ...parsedRaw.payload };
      if (files.length) payload.attachments = files.map((file, index) => ({ id: index, filename: file.name }));
      return payload;
    }
    if (formPayloadState.error || !formPayloadState.payload) throw new Error(formPayloadState.error || "Complete the message fields first.");
    return formPayloadState.payload;
  }

  function requestPlan() {
    if (!webhookUrl.trim()) throw new Error("Paste a Discord webhook URL first.");
    const normalizedUrl = normalizeDiscordWebhookUrl(webhookUrl);
    const meta = ACTIONS[operation];
    const endpoint = buildDiscordWebhookEndpoint(normalizedUrl, { operation, messageId, threadId, threadName, wait: responseWait });
    let payload = null;
    if (operation === "send-message" || operation === "edit-message") {
      payload = currentPayload();
      const validation = validateDiscordMessagePayload(payload, files);
      if (validation) throw new Error(validation);
    } else if (operation === "edit-webhook") {
      payload = {};
      if (webhookUpdate.name.trim()) payload.name = webhookUpdate.name.trim();
      if (webhookUpdate.avatarUrl.trim()) payload.avatar = webhookUpdate.avatarUrl.trim();
      if (webhookUpdate.channelId.trim()) payload.channel_id = webhookUpdate.channelId.trim();
      if (!Object.keys(payload).length) throw new Error("Add a new webhook name, avatar URL, or channel ID to update.");
      if (payload.name && payload.name.length > 80) throw new Error("Webhook names are limited to 80 characters.");
    }
    return { method: meta.method, endpoint, payload, normalizedUrl, label: meta.label };
  }

  async function copyCurl() {
    try {
      const plan = requestPlan();
      const requestFiles = ["send-message", "edit-message"].includes(operation) ? files : [];
      const output = formatDiscordWebhookCurl({ method: plan.method, endpoint: plan.endpoint, payload: plan.payload, files: requestFiles });
      setCurlText(output);
      await navigator.clipboard.writeText(output);
      setSecretCopied(true);
      setNotice("cURL command copied. It contains the webhook token; keep it private and replace file placeholders locally.");
      window.setTimeout(() => setSecretCopied(false), 5000);
    } catch (error) { setNotice(error.message || "Could not build the cURL command."); }
  }

  async function runRequest() {
    if (busy) return;
    let plan;
    try { plan = requestPlan(); }
    catch (error) { setNotice(error.message || "Check the request fields."); return; }
    if (operation === "delete-webhook" && !window.confirm("Permanently delete this webhook? This cannot be undone.")) return;
    if (operation === "delete-message" && !window.confirm("Delete this Discord message? This cannot be undone.")) return;

    let body;
    const headers = { Accept: "application/json" };
    const needsMessageBody = operation === "send-message" || operation === "edit-message" || operation === "edit-webhook";
    if (needsMessageBody && plan.payload) {
      if ((operation === "send-message" || operation === "edit-message") && files.length) {
        body = new FormData();
        body.append("payload_json", JSON.stringify(plan.payload));
        files.forEach((file, index) => body.append(`files[${index}]`, file, file.name));
      } else {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(plan.payload);
      }
    }

    setBusy(true);
    setNotice("");
    setResult(null);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 30_000);
    try {
      // Direct browser-to-Discord request. No Nish API, server, or proxy is called.
      const response = await fetch(plan.endpoint, {
        method: plan.method,
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        headers,
        body,
        signal: controller.signal,
      });
      const text = await response.text().catch(() => "");
      let parsedBody;
      try { parsedBody = text ? JSON.parse(text) : null; } catch { parsedBody = null; }
      const safeBody = redactResponseText(text.slice(0, 24_000), new URL(plan.normalizedUrl).pathname.split("/").at(-1));
      const retryAfter = responseRetryAfter(response, parsedBody);
      const webhookInfo = operation === "inspect" && response.ok && parsedBody && typeof parsedBody === "object" ? {
        name: String(parsedBody.name || "(unnamed webhook)"),
        guildId: String(parsedBody.guild_id || "Unavailable"),
        channelId: String(parsedBody.channel_id || "Unavailable"),
        avatarUrl: parsedBody.avatar && parsedBody.id ? `https://cdn.discordapp.com/avatars/${encodeURIComponent(parsedBody.id)}/${encodeURIComponent(parsedBody.avatar)}.png?size=128` : "",
      } : null;
      setResult({
        status: response.status,
        statusText: response.statusText,
        ok: response.ok,
        retryAfter,
        webhookInfo,
        endpoint: safeEndpointLabel(plan.endpoint, plan.normalizedUrl),
        body: safeBody || (response.ok ? "Request completed with no response body." : "Discord returned an empty error response."),
      });
      if (response.ok) {
        setNotice(`${plan.label} completed directly with Discord.`);
        if (parsedBody?.id && operation === "send-message") setMessageId(String(parsedBody.id));
      } else if (response.status === 429) {
        setNotice(`Discord rate-limited this request.${retryAfter ? ` Try again in about ${retryAfter} second${retryAfter === 1 ? "" : "s"}.` : " Check the response details."}`);
      } else {
        setNotice(`Discord returned HTTP ${response.status}. Check the response details below.`);
      }
    } catch (error) {
      const timedOut = error?.name === "AbortError";
      setResult({
        status: 0,
        statusText: timedOut ? "Request timed out" : "Browser request failed",
        ok: false,
        retryAfter: 0,
        endpoint: safeEndpointLabel(plan.endpoint, plan.normalizedUrl),
        body: timedOut
          ? "The direct request timed out after 30 seconds. Check Discord and retry if appropriate."
          : "The browser could not complete a direct request. Discord or browser CORS policy may block it; this client-only tool has no server proxy fallback.",
      });
      setNotice(timedOut ? "Request timed out. No server-side retry was made." : "Direct browser request failed. Check the webhook URL, network, and Discord CORS response.");
    } finally {
      window.clearTimeout(timeout);
      setBusy(false);
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  const canRequest = Boolean(webhookUrl.trim()) && !busy;
  const messageValidation = rawMode
    ? parsedRaw.error || (parsedRaw.payload ? (() => { try { return validateDiscordMessagePayload(parsedRaw.payload, files); } catch (error) { return error.message; } })() : "")
    : formPayloadState.error || (formPayloadState.payload ? (() => { try { return validateDiscordMessagePayload(formPayloadState.payload, files); } catch (error) { return error.message; } })() : "");

  return <main className="dws-page">
    <header className="dws-topbar">
      <a className="dws-brand" href="/home" aria-label="Nish Productions home"><span>n</span><b>Nish Productions</b></a>
      <nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i><span>Discord Webhook Studio</span></nav>
      <a className="dws-top-link" href="/nishdevtools/">Explore DevTools <span aria-hidden="true">↗</span></a>
      <GuidedTour tourId="discord-webhook-studio" steps={[
        { title: "Webhook safety first", body: "A webhook URL is a secret. Requests go directly from this browser to Discord, with no Nish proxy.", selector: ".dws-secret-callout" },
        { title: "1. Connect and choose an action", body: "Paste a webhook URL you control, then pick a safe action. Inspect before editing or sending.", selector: ".dws-connection-panel" },
        { title: "2. Preview before sending", body: "Review the message and Discord-style preview. The browser only sends after you choose an action.", selector: ".dws-preview-panel" },
      ]} subject="this webhook studio" label="Studio guide" />
    </header>

    <section className="dws-hero">
      <div className="dws-hero-copy">
        <p className="dws-eyebrow"><span /> CLIENT-SIDE DISCORD WEBHOOK TOOL</p>
        <h1>Discord Webhook<br /><em>Sender &amp; Embed Builder</em></h1>
        <p className="dws-hero-lede">Inspect a webhook, compose messages and rich embeds, then send directly from this browser. Your request goes to Discord—never through a Nish Productions server.</p>
        <div className="dws-hero-pills"><span>Browser UI</span><span>Direct to Discord</span><span>No Nish relay</span><span>Live Discord preview</span><span>Local presets</span></div>
      </div>
      <aside className="dws-secret-callout" role="note"><span aria-hidden="true">◈</span><div><b>A webhook URL is a secret</b><p>Anyone with its token may post to the channel and can modify or delete messages. Only paste a URL you control, and do not save secrets on shared devices.</p></div></aside>
    </section>

    <section className="dws-security-banner" aria-label="Privacy information">
      <b>Browser → Discord</b><span>Requests use native <code>fetch()</code> directly to Discord. They do not pass through a Nish backend, database, or proxy. Discord receives the webhook URL and message you send. Your webhook URL stays in this tab unless you explicitly save a local preset or copy a cURL command.</span>
    </section>

    <div className="dws-workbench">
      <div className="dws-editor-column">
        <section className="dws-panel dws-connection-panel" aria-labelledby="dws-connection-title">
          <div className="dws-panel-heading"><div><p className="dws-step">01 · CONNECT</p><h2 id="dws-connection-title">Webhook connection</h2></div><span className="dws-local-badge"><i /> LOCAL</span></div>
          <label className="dws-label" htmlFor="dws-webhook-url">Discord webhook URL <small>HTTPS · discord.com</small></label>
          <div className="dws-secret-input"><input id="dws-webhook-url" type={revealUrl ? "text" : "password"} autoComplete="off" spellCheck="false" value={webhookUrl} onChange={event => setWebhookUrl(event.target.value)} placeholder="https://discord.com/api/webhooks/…/…" aria-describedby="dws-token-warning" />
            <button type="button" onClick={() => setRevealUrl(value => !value)} aria-label={revealUrl ? "Hide webhook URL" : "Reveal webhook URL"}>{revealUrl ? "Hide" : "Reveal"}</button></div>
          <p className="dws-help" id="dws-token-warning">The URL contains your webhook token. It is sent only to Discord when you run a request.</p>

          <div className="dws-preset-row">
            <label className="dws-label" htmlFor="dws-preset-select">Local presets</label>
            <div className="dws-inline-controls"><select id="dws-preset-select" value={selectedPreset} onChange={event => setSelectedPreset(event.target.value)}><option value="">Choose a saved preset…</option>{presets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select>
              <button type="button" className="dws-button dws-button-muted" disabled={!selectedPreset} onClick={loadSelectedPreset}>Load</button>
              <button type="button" className="dws-button dws-button-danger-ghost" disabled={!selectedPreset} onClick={deleteSelectedPreset}>Remove</button></div>
            <div className="dws-inline-controls dws-save-preset"><input aria-label="Name for local preset" value={presetName} onChange={event => setPresetName(event.target.value)} maxLength={50} placeholder="Name this local preset" /><button type="button" className="dws-button" onClick={saveCurrentPreset}>Save URL + draft</button></div>
            <p className="dws-help">Presets, including the webhook URL, are saved only in this browser’s localStorage. Do not use shared or public devices.</p>
            {presetError && <p className="dws-error-text" role="alert">{presetError}</p>}
          </div>
        </section>

        <section className="dws-panel dws-operation-panel" aria-labelledby="dws-operation-title">
          <div className="dws-panel-heading"><div><p className="dws-step">02 · OPERATION</p><h2 id="dws-operation-title">Choose a request</h2></div><span className={`dws-method-chip method-${currentAction.method.toLowerCase()}`}>{currentAction.method}</span></div>
          <label className="dws-label" htmlFor="dws-operation">Discord API action</label>
          <select id="dws-operation" className="dws-select" value={operation} onChange={event => { setOperation(event.target.value); setResult(null); }}>
            {Object.entries(ACTIONS).map(([key, action]) => <option key={key} value={key}>{action.method} · {action.label}</option>)}
          </select>
          {canEditMessage && <label className="dws-label" htmlFor="dws-message-id">Message ID <input id="dws-message-id" inputMode="numeric" value={messageId} onChange={event => setMessageId(event.target.value)} placeholder="17–20 digit Discord message ID" /></label>}
          {operation === "send-message" && <label className="dws-check-row"><input type="checkbox" checked={responseWait} onChange={event => setResponseWait(event.target.checked)} /><span>Wait for Discord’s message response <small>Returns the message ID for editing or deletion.</small></span></label>}
          {(operation === "send-message" || operation === "edit-message") && <label className="dws-label" htmlFor="dws-thread-id">Thread ID <small>optional · send into an existing thread</small><input id="dws-thread-id" inputMode="numeric" value={threadId} onChange={event => setThreadId(event.target.value)} placeholder="17–20 digit thread ID" /></label>}
          {operation === "send-message" && <label className="dws-label" htmlFor="dws-thread-name">Forum post name <small>optional · create a post in a Forum or Media channel</small><input id="dws-thread-name" maxLength={100} value={threadName} onChange={event => setThreadName(event.target.value)} placeholder="Name for the new forum post" /></label>}
          {operation === "edit-webhook" && <div className="dws-webhook-edit-fields">
            <label className="dws-label" htmlFor="dws-webhook-name">New webhook name<input id="dws-webhook-name" maxLength={80} value={webhookUpdate.name} onChange={event => setWebhookUpdate(current => ({ ...current, name: event.target.value }))} placeholder="Leave blank to keep current name" /></label>
            <label className="dws-label" htmlFor="dws-webhook-avatar">Avatar data URI<input id="dws-webhook-avatar" type="text" value={webhookUpdate.avatarUrl} onChange={event => setWebhookUpdate(current => ({ ...current, avatarUrl: event.target.value }))} placeholder="data:image/png;base64,…" /></label>
            <label className="dws-label" htmlFor="dws-webhook-channel">Move to channel ID<input id="dws-webhook-channel" inputMode="numeric" value={webhookUpdate.channelId} onChange={event => setWebhookUpdate(current => ({ ...current, channelId: event.target.value }))} placeholder="Optional channel ID" /></label>
          </div>}
          {operation === "delete-webhook" && <p className="dws-danger-note">Deleting a webhook immediately revokes its token. This action cannot be undone.</p>}
          <button type="button" className={`dws-run-button${operation.startsWith("delete") ? " is-danger" : ""}`} disabled={!canRequest} onClick={() => void runRequest()}>
            {busy ? <><span className="dws-spinner" />Contacting Discord…</> : <>{currentAction.method === "GET" ? "↗" : currentAction.method === "DELETE" ? "⌫" : "↗"} {currentAction.label} with {currentAction.method}</>}
          </button>
          {messageValidation && (operation === "send-message" || operation === "edit-message") && <p className="dws-validation" role="status">{messageValidation}</p>}
          <div className="dws-request-tools"><button type="button" className="dws-button dws-button-muted" disabled={!webhookUrl} onClick={() => void copyCurl()}>{secretCopied ? "cURL copied" : "Copy cURL"}</button>
            <p>Copying a cURL request includes the webhook token.</p></div>
          <details className="dws-curl-details" onToggle={event => {
            if (!event.currentTarget.open || curlText) return;
            try {
              const plan = requestPlan();
              const requestFiles = ["send-message", "edit-message"].includes(operation) ? files : [];
              setCurlText(formatDiscordWebhookCurl({ method: plan.method, endpoint: plan.endpoint, payload: plan.payload, files: requestFiles }));
            } catch (error) { setCurlText(error.message || "Complete the request fields to generate cURL."); }
          }}><summary>View generated cURL <span>contains your token</span></summary><textarea aria-label="Generated cURL command" readOnly rows={6} value={curlText || "Open to generate a command for the current request."} /></details>
        </section>

        <section className="dws-panel dws-message-panel" aria-labelledby="dws-message-title">
          <div className="dws-panel-heading"><div><p className="dws-step">03 · COMPOSE</p><h2 id="dws-message-title">Message builder</h2></div><span className="dws-panel-count">{draft.embeds.length}/10 embeds</span></div>
          <div className="dws-template-row"><label className="dws-label" htmlFor="dws-template">Start from a template</label><div className="dws-inline-controls"><select id="dws-template" value={template} onChange={event => setTemplate(event.target.value)}>{Object.entries(MESSAGE_TEMPLATES).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}</select><button type="button" className="dws-button dws-button-muted" onClick={selectTemplate}>Load template</button></div></div>
          <div className="dws-editor-tabs" role="tablist" aria-label="Message editing mode">
            <button type="button" role="tab" aria-selected={!rawMode} className={!rawMode ? "is-active" : ""} onClick={() => setRawMode(false)}>Visual editor</button>
            <button type="button" role="tab" aria-selected={rawMode} className={rawMode ? "is-active" : ""} onClick={() => { if (!rawMode) { setRawJson(JSON.stringify(formPayloadState.payload || emptyDraft(), null, 2)); setRawError(""); } setRawMode(true); }}>Raw JSON</button>
            <button type="button" className="dws-export-button" onClick={exportPayload}>Export JSON</button>
            <button type="button" className="dws-import-button" onClick={() => importRef.current?.click()}>Import JSON</button>
            <input ref={importRef} type="file" accept="application/json,.json" hidden onChange={event => { const file = event.target.files?.[0]; if (file) void file.text().then(importPayloadText).catch(() => setRawError("Could not read that JSON file.")); event.target.value = ""; }} />
          </div>

          {rawMode ? <div className="dws-raw-editor">
            <label className="dws-label" htmlFor="dws-raw-json">Discord message payload JSON</label>
            <textarea id="dws-raw-json" className="dws-code-editor" spellCheck="false" value={rawJson} onChange={event => { setRawJson(event.target.value); setRawError(""); }} rows={22} />
            {rawError && <p className="dws-error-text" role="alert">{rawError}</p>}
            <div className="dws-inline-controls"><button type="button" className="dws-button" onClick={applyRawJson}>Apply JSON to form</button><button type="button" className="dws-button dws-button-muted" onClick={() => setRawMode(false)}>Discard raw edits</button></div>
            <p className="dws-help">Raw edits update the live preview while the JSON is valid. Applying JSON syncs it back to the visual editor.</p>
          </div> : <>
            <label className="dws-label" htmlFor="dws-content">Message content <small>Markdown supported · 2,000 character maximum</small></label>
            <MarkdownTools onInsert={insertMarkdown} />
            <textarea ref={contentRef} id="dws-content" className="dws-content-input" maxLength={2000} rows={5} value={draft.content} onFocus={() => { markdownTarget.current = { kind: "content" }; }} onChange={event => updateDraft("content", event.target.value)} placeholder="Write a message… Discord Markdown is supported." />
            <div className="dws-counter-row"><span>Message content</span><b className={draft.content.length > 1900 ? "is-near-limit" : ""}>{draft.content.length}/2000</b></div>

            <div className="dws-two-col">
              <label className="dws-label" htmlFor="dws-username">Webhook display name <small>optional override</small><input id="dws-username" maxLength={80} value={draft.username} onChange={event => updateDraft("username", event.target.value)} placeholder="Use the webhook name" /></label>
              <label className="dws-label" htmlFor="dws-avatar-url">Avatar URL <small>optional HTTPS image URL</small><input id="dws-avatar-url" type="url" value={draft.avatar_url} onChange={event => updateDraft("avatar_url", event.target.value)} placeholder="https://example.com/avatar.png" /></label>
            </div>
            <label className="dws-check-row"><input type="checkbox" checked={draft.tts} onChange={event => updateDraft("tts", event.target.checked)} /><span>Text-to-speech (TTS)<small>Discord may read the message aloud to channel members.</small></span></label>

            <details className="dws-disclosure">
              <summary>Allowed mentions &amp; message flags <span>default: no pings</span></summary>
              <div className="dws-options-body">
                <p className="dws-help">Mentions are disabled by default. Enable only the mention types you intend to notify.</p>
                <div className="dws-check-grid">
                  {[["everyone", "Allow @everyone / @here"], ["users", "Allow user mentions"], ["roles", "Allow role mentions"]].map(([value, label]) => <label className="dws-check-row" key={value}><input type="checkbox" checked={draft.allowed_mentions.parse.includes(value)} onChange={event => updateDraft("allowed_mentions", { ...draft.allowed_mentions, parse: event.target.checked ? [...draft.allowed_mentions.parse, value] : draft.allowed_mentions.parse.filter(item => item !== value) })} /><span>{label}</span></label>)}
                </div>
                <div className="dws-two-col">
                  <label className="dws-label" htmlFor="dws-allowed-users">Allowed user IDs<input id="dws-allowed-users" value={draft.allowed_mentions.users.join(", ")} onChange={event => updateDraft("allowed_mentions", { ...draft.allowed_mentions, users: event.target.value.split(/[\s,]+/).filter(Boolean) })} placeholder="Optional comma-separated IDs" /></label>
                  <label className="dws-label" htmlFor="dws-allowed-roles">Allowed role IDs<input id="dws-allowed-roles" value={draft.allowed_mentions.roles.join(", ")} onChange={event => updateDraft("allowed_mentions", { ...draft.allowed_mentions, roles: event.target.value.split(/[\s,]+/).filter(Boolean) })} placeholder="Optional comma-separated IDs" /></label>
                </div>
                <label className="dws-check-row"><input type="checkbox" checked={draft.allowed_mentions.replied_user} onChange={event => updateDraft("allowed_mentions", { ...draft.allowed_mentions, replied_user: event.target.checked })} /><span>Notify the replied-to user</span></label>
                <div className="dws-check-grid">
                  <label className="dws-check-row"><input type="checkbox" checked={Boolean(draft.flags & 4)} onChange={event => updateDraft("flags", event.target.checked ? draft.flags | 4 : draft.flags & ~4)} /><span>Suppress embeds</span></label>
                  <label className="dws-check-row"><input type="checkbox" checked={Boolean(draft.flags & 4096)} onChange={event => updateDraft("flags", event.target.checked ? draft.flags | 4096 : draft.flags & ~4096)} /><span>Suppress notifications</span></label>
                </div>
              </div>
            </details>

            <div className="dws-embed-heading"><div><h3>Rich embeds</h3><p>Build up to 10 embeds. Text limit is shared across all embeds.</p></div><button type="button" className="dws-button" disabled={draft.embeds.length >= 10} onClick={addEmbed}>＋ Add embed</button></div>
            <div className="dws-counter-row dws-embed-counter"><span>Combined embed text</span><b className={embedCharacters > 6000 ? "is-over-limit" : embedCharacters > 5400 ? "is-near-limit" : ""}>{embedCharacters.toLocaleString()} / 6,000</b></div>
            {draft.embeds.map((embed, index) => <article className="dws-embed-card" key={index}>
              <header className="dws-embed-card-header"><div><b>Embed {index + 1}</b><small>{countDiscordEmbedCharacters([embed]).toLocaleString()} characters · {embed.fields.length}/25 fields</small></div>
                <div className="dws-embed-actions"><button type="button" aria-label={`Move embed ${index + 1} up`} title="Move up" disabled={index === 0} onClick={() => moveEmbed(index, -1)}>↑</button><button type="button" aria-label={`Move embed ${index + 1} down`} title="Move down" disabled={index === draft.embeds.length - 1} onClick={() => moveEmbed(index, 1)}>↓</button><button type="button" title="Duplicate embed" disabled={draft.embeds.length >= 10} onClick={() => duplicateEmbed(index)}>⧉</button><button type="button" className="is-delete" title="Remove embed" onClick={() => deleteEmbed(index)}>×</button></div>
              </header>
              <div className="dws-embed-fields">
                <div className="dws-two-col"><label className="dws-label" htmlFor={`dws-embed-${index}-title`}>Title <small>256 max</small><input id={`dws-embed-${index}-title`} maxLength={256} value={embed.title} onChange={event => updateEmbed(index, "title", event.target.value)} placeholder="Embed heading" /></label>
                  <label className="dws-label" htmlFor={`dws-embed-${index}-url`}>Title link<input id={`dws-embed-${index}-url`} type="url" value={embed.url} onChange={event => updateEmbed(index, "url", event.target.value)} placeholder="https://example.com" /></label></div>
                <label className="dws-label" htmlFor={`dws-embed-${index}-description`}>Description <small>4,096 max</small><textarea id={`dws-embed-${index}-description`} ref={element => { descriptionRefs.current[index] = element; }} maxLength={4096} rows={4} value={embed.description} onFocus={() => { markdownTarget.current = { kind: "description", index }; }} onChange={event => updateEmbed(index, "description", event.target.value)} placeholder="Embed description…" /></label>
                <div className="dws-two-col dws-color-row"><label className="dws-label" htmlFor={`dws-embed-${index}-color`}>Accent color<input id={`dws-embed-${index}-color`} className="dws-color-input" type="color" value={colourString(embed.color)} onChange={event => updateEmbed(index, "color", event.target.value)} /><span className="dws-color-presets" aria-label="Discord color presets">{DISCORD_COLOR_PRESETS.map(color => <button key={color} type="button" aria-label={`Use ${color}`} title={color} style={{ backgroundColor: color }} onClick={() => updateEmbed(index, "color", color)} />)}</span></label>
                  <label className="dws-label" htmlFor={`dws-embed-${index}-timestamp`}>Timestamp <small>ISO 8601 · optional</small><span className="dws-time-input"><input id={`dws-embed-${index}-timestamp`} type="datetime-local" value={embed.timestamp || ""} onChange={event => updateEmbed(index, "timestamp", event.target.value)} /><button type="button" className="dws-button dws-button-muted" onClick={() => updateEmbed(index, "timestamp", localDateTime(new Date().toISOString()))}>Now</button></span></label></div>
                <MarkdownTools onInsert={insertMarkdown} />
                <div className="dws-two-col"><label className="dws-label" htmlFor={`dws-embed-${index}-author`}>Author name<input id={`dws-embed-${index}-author`} maxLength={256} value={embed.author.name} onChange={event => updateEmbedGroup(index, "author", "name", event.target.value)} placeholder="Optional author" /></label>
                  <label className="dws-label" htmlFor={`dws-embed-${index}-author-url`}>Author link<input id={`dws-embed-${index}-author-url`} type="url" value={embed.author.url} onChange={event => updateEmbedGroup(index, "author", "url", event.target.value)} placeholder="https://example.com" /></label></div>
                <div className="dws-two-col"><label className="dws-label" htmlFor={`dws-embed-${index}-author-icon`}>Author icon URL<input id={`dws-embed-${index}-author-icon`} type="url" value={embed.author.icon_url} onChange={event => updateEmbedGroup(index, "author", "icon_url", event.target.value)} placeholder="https://example.com/icon.png" /></label>
                  <label className="dws-label" htmlFor={`dws-embed-${index}-footer`}>Footer text<input id={`dws-embed-${index}-footer`} maxLength={2048} value={embed.footer.text} onChange={event => updateEmbedGroup(index, "footer", "text", event.target.value)} placeholder="Optional footer" /></label></div>
                <div className="dws-two-col"><label className="dws-label" htmlFor={`dws-embed-${index}-footer-icon`}>Footer icon URL<input id={`dws-embed-${index}-footer-icon`} type="url" value={embed.footer.icon_url} onChange={event => updateEmbedGroup(index, "footer", "icon_url", event.target.value)} placeholder="https://example.com/icon.png" /></label>
                  <label className="dws-label" htmlFor={`dws-embed-${index}-thumbnail`}>Thumbnail URL<input id={`dws-embed-${index}-thumbnail`} type="url" value={embed.thumbnail.url} onChange={event => updateEmbedGroup(index, "thumbnail", "url", event.target.value)} placeholder="https://example.com/thumbnail.png" /></label></div>
                <div className="dws-two-col"><div><label className="dws-label" htmlFor={`dws-embed-${index}-image`}>Image URL or attachment:// reference<input id={`dws-embed-${index}-image`} type="text" value={embed.image.url} onChange={event => updateEmbedGroup(index, "image", "url", event.target.value)} placeholder="https://… or attachment://file.png" /></label>
                  {files.some(isImageFile) && <label className="dws-label" htmlFor={`dws-embed-${index}-image-file`}>Use uploaded image<select id={`dws-embed-${index}-image-file`} value={embed.image.url.startsWith("attachment://") ? embed.image.url : ""} onChange={event => updateEmbedGroup(index, "image", "url", event.target.value)}><option value="">Choose local attachment…</option>{files.filter(isImageFile).map(file => <option key={file.name} value={`attachment://${file.name}`}>{file.name}</option>)}</select></label>}</div><div /></div>
                <div className="dws-fields-heading"><div><b>Fields</b><small>Up to 25 · each needs a name and value</small></div><button type="button" className="dws-button dws-button-muted" disabled={embed.fields.length >= 25} onClick={() => addEmbedField(index)}>＋ Add field</button></div>
                {embed.fields.map((field, fieldIndex) => <div className="dws-field-row" key={fieldIndex}>
                  <label className="dws-label" htmlFor={`dws-embed-${index}-field-${fieldIndex}-name`}>Name<input id={`dws-embed-${index}-field-${fieldIndex}-name`} maxLength={256} value={field.name} onChange={event => updateEmbedField(index, fieldIndex, "name", event.target.value)} placeholder="Field name" /></label>
                  <label className="dws-label" htmlFor={`dws-embed-${index}-field-${fieldIndex}-value`}>Value<textarea id={`dws-embed-${index}-field-${fieldIndex}-value`} maxLength={1024} rows={2} value={field.value} onChange={event => updateEmbedField(index, fieldIndex, "value", event.target.value)} placeholder="Field value" /></label>
                  <label className="dws-field-inline"><input type="checkbox" checked={field.inline} onChange={event => updateEmbedField(index, fieldIndex, "inline", event.target.checked)} /> Inline</label>
                  <div className="dws-field-tools"><button type="button" aria-label={`Move field ${fieldIndex + 1} up`} disabled={fieldIndex === 0} onClick={() => moveEmbedField(index, fieldIndex, -1)}>↑</button><button type="button" aria-label={`Move field ${fieldIndex + 1} down`} disabled={fieldIndex === embed.fields.length - 1} onClick={() => moveEmbedField(index, fieldIndex, 1)}>↓</button><button type="button" className="is-remove" aria-label={`Remove field ${fieldIndex + 1}`} onClick={() => removeEmbedField(index, fieldIndex)}>×</button></div>
                </div>)}
              </div>
            </article>)}
            {draft.embeds.length === 0 && <div className="dws-empty-embeds"><span>▧</span><b>No embeds yet</b><p>Add one to build a rich card-style Discord message.</p><button type="button" className="dws-button dws-button-muted" onClick={addEmbed}>＋ Create your first embed</button></div>}

            <details className="dws-disclosure dws-attachments">
              <summary>Local attachments <span>{files.length}/10 selected</span></summary>
              <div className="dws-options-body"><p className="dws-help">Files are sent directly to Discord as multipart <code>FormData</code> with <code>payload_json</code> and <code>files[n]</code>. They are never uploaded to Nish Productions.</p>
                <label className="dws-file-picker">Choose files<input type="file" multiple onChange={event => { const selected = [...(event.target.files || [])]; setFiles(current => [...current, ...selected].slice(0, 10)); event.target.value = ""; }} /></label>
                {files.length > 0 && <ul className="dws-file-list">{files.map((file, index) => <li key={`${file.name}-${file.size}-${index}`}><span>▧</span><b>{file.name}</b><small>{prettyBytes(file.size)}</small><button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles(current => current.filter((_, currentIndex) => currentIndex !== index))}>×</button></li>)}</ul>}
              </div>
            </details>
          </>}
        </section>
      </div>

      <aside className="dws-preview-column" aria-label="Message preview and response">
        <section className="dws-panel dws-preview-panel" aria-labelledby="dws-preview-title">
          <div className="dws-panel-heading"><div><p className="dws-step">04 · PREVIEW</p><h2 id="dws-preview-title">Discord-style preview</h2></div><span className="dws-live-dot">LIVE</span></div>
          <p className="dws-preview-note">Preview runs locally. Discord will render some Markdown and embeds differently by client.</p>
          <DiscordMessagePreview payload={previewPayload} username={draft.username} avatarUrl={draft.avatar_url} />
        </section>

        <section className="dws-panel dws-response-panel" aria-labelledby="dws-response-title">
          <div className="dws-panel-heading"><div><p className="dws-step">05 · RESPONSE</p><h2 id="dws-response-title">Request feedback</h2></div>{result && <span className={`dws-response-chip${result.ok ? " is-ok" : " is-error"}`}>{result.status || "ERR"}</span>}</div>
          {notice && <p className={result && !result.ok ? "dws-error-text" : "dws-notice"} role="status">{notice}</p>}
          {result ? <div className="dws-response-details">
            <div className="dws-response-meta"><span><b>{result.status ? `HTTP ${result.status}` : result.statusText}</b> · {result.statusText || ""}</span><code>{result.endpoint}</code></div>
            {result.retryAfter > 0 && <p className="dws-rate-limit">{rateLimitRemaining > 0 ? `Rate-limit countdown: wait ${rateLimitRemaining}s before retrying.` : "Discord’s rate-limit wait has elapsed; retry only if the request is still needed."}</p>}
            {result.webhookInfo && <section className="dws-webhook-info" aria-label="Discord webhook details">
              {result.webhookInfo.avatarUrl ? <img src={result.webhookInfo.avatarUrl} alt="Webhook avatar" referrerPolicy="no-referrer" /> : <span className="dws-default-avatar" aria-label="Default Discord avatar">◈</span>}
              <div><b>{result.webhookInfo.name}</b><small>{result.webhookInfo.avatarUrl ? "Custom webhook avatar" : "Default Discord avatar"}</small></div>
              <dl><div><dt>Guild ID</dt><dd>{result.webhookInfo.guildId}</dd></div><div><dt>Channel ID</dt><dd>{result.webhookInfo.channelId}</dd></div></dl>
            </section>}
            <pre>{result.body}</pre>
          </div> : <div className="dws-response-empty"><span>↗</span><p>Run a GET, POST, PATCH, or DELETE action to see Discord’s status and response here.</p><small>Tokens are redacted from displayed response data.</small></div>}
        </section>
      </aside>
    </div>

    <section className="dws-guide" aria-labelledby="dws-guide-title">
      <div className="dws-guide-heading"><p className="dws-step">QUICK GUIDE</p><h2 id="dws-guide-title">Using the Discord Webhook Sender</h2><p>Build and test Discord webhook messages without routing the request through an application server.</p></div>
      <div className="dws-faq-grid">
        <details><summary>How do I send an embed?</summary><p>Paste a Discord webhook URL, choose <b>POST · Send message</b>, add content or one or more embeds, check the live preview, then send. The builder validates Discord’s 10-embed, 25-field-per-embed, and 6,000 combined embed-text limits.</p></details>
        <details><summary>Does my webhook URL reach Nish Productions?</summary><p>No. The browser makes native <code>fetch()</code> calls directly to Discord. The page has no webhook backend, database, or proxy. The URL is sent to Discord and remains in this tab unless you choose to save a preset in localStorage or copy a cURL command.</p></details>
        <details><summary>Why do mentions not ping by default?</summary><p>Allowed mentions default to an empty parse list to reduce accidental notifications. Explicitly enable the mention types or IDs you intend to allow before sending.</p></details>
        <details><summary>Can I upload local files?</summary><p>Yes. Choose up to 10 files. They are attached to a browser-created <code>FormData</code> request using Discord’s <code>payload_json</code> and <code>files[n]</code> fields. Discord’s server-side size and permission limits still apply.</p></details>
        <details><summary>What if the request fails with a browser or CORS error?</summary><p>Discord or the browser may block a cross-origin request. This tool reports the failure but has no proxy fallback by design. Check the URL, webhook permissions, network, and Discord’s rate-limit response; wait when Discord returns HTTP 429.</p></details>
        <details><summary>Where are presets and exported JSON stored?</summary><p>Presets are stored in this browser’s localStorage only. JSON export contains the message payload, not the webhook URL or selected files. A copied cURL command includes the token, so treat it like a password.</p></details>
      </div>
      <p className="dws-guide-footnote">Use webhooks you own or are authorized to manage. A token is a bearer secret; rotate it in Discord if you accidentally expose it. This tool cannot guarantee security against compromised devices, browser extensions, or other local access.</p>
    </section>

    <footer className="dws-footer"><a href="/home">← Nish Productions</a><span>Browser-based tool · Requests go directly to Discord</span><LegalPolicyLinks /></footer>
  </main>;
}
