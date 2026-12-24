"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import GuidedTour from "./GuidedTour.jsx";
import NishDiscordAdvancedTool from "./NishDiscordAdvancedTool.jsx";
import { usePageMeta } from "./usePageMeta.js";
import "./browser-tools.css";
import {
  NISH_DISCORD_TOOLS,
  NISH_DISCORD_TOOL_BY_SLUG,
  NISH_DISCORD_TOOL_CATEGORIES,
  getNishDiscordToolSeo,
  getNishDiscordToolPath,
  resolveNishDiscordToolSlug,
} from "./nish-discord-tools-seo.js";
import {
  sanitizeNishDiscordPresetForm,
  sanitizeNishDiscordPresets,
} from "./nish-discord-tools-storage.js";
import { metadataTags, readOgMetadata, safePageUrl } from "./nish-discord-tools-utils.js";
import {
  buildDiscordWebhookEndpoint,
  normalizeDiscordWebhookUrl,
} from "./discord-webhook-utils.js";
import "./nish-discord-tools.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const PRESETS_KEY = "nish.discord-tools.presets.v1";
const SHORTCUTS_KEY = "nish.discord-tools.shortcuts.v1";
const DISCORD_EPOCH = 1_420_070_400_000n;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 24_000_000;
const DISCORD_CATALOG_BATCH_SIZE = 12;

const PERMISSIONS = Object.freeze([
  ["viewChannels", "View channels", 1024n],
  ["sendMessages", "Send messages", 2048n],
  ["manageChannels", "Manage channels", 16n],
  ["manageMessages", "Manage messages", 8192n],
  ["embedLinks", "Embed links", 16384n],
  ["attachFiles", "Attach files", 32768n],
  ["readHistory", "Read message history", 65536n],
  ["useCommands", "Use application commands", 2147483648n],
  ["connectVoice", "Connect to voice", 1048576n],
  ["speakVoice", "Speak in voice", 2097152n],
  ["manageRoles", "Manage roles", 268435456n],
  ["manageGuild", "Manage server", 32n],
  ["administrator", "Administrator (all permissions)", 8n],
]);
const ANSI_COLORS = Object.freeze({
  gray: { code: 30, hex: "#9298a5" }, red: { code: 31, hex: "#ed6b75" }, green: { code: 32, hex: "#57c785" },
  yellow: { code: 33, hex: "#e9ca67" }, blue: { code: 34, hex: "#6aa9ee" }, magenta: { code: 35, hex: "#d285e9" },
  cyan: { code: 36, hex: "#5ac9d0" }, white: { code: 37, hex: "#f1f2f4" },
});
const DEFAULT_FORM = Object.freeze({
  question: "", answers: "", duration: 24, allowMultiselect: false, pollContent: "",
  pageUrl: "", html: "", timestamp: "", timestampFormat: "F",
  text: "", mode: "markdown", ansiColor: "blue", ansiBold: false, ansiUnderline: false,
  clientId: "", scopeBot: true, scopeCommands: true, scopeIdentify: false, scopeGuilds: false,
  permissions: { viewChannels: true, sendMessages: true, embedLinks: true, attachFiles: false, readHistory: true },
  snowflake: "", width: 1024, height: 1024, maintainAspect: true, imageFormat: "image/png", quality: 0.9,
  serverOutline: "## Welcome\n- #rules: Read the community rules\n- #announcements: News and updates\n\n## Community\n- #general: Introduce yourself and chat\n- #help: Ask a question",
});

function safeRead(key, fallback) {
  try {
    if (typeof localStorage === "undefined") return fallback;
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return Array.isArray(value) ? value : fallback;
  } catch { return fallback; }
}
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function updateField(setForm, name, value) { setForm(current => ({ ...current, [name]: value })); }
function localDateTime(date = new Date()) { return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); }
function makeSample(slug) {
  const now = new Date();
  const samples = {
    "poll-builder": { question: "Which feature should we build next?", answers: "Community events\nMore server tools\nCustom themes", duration: 24, allowMultiselect: false, pollContent: "Vote below and share why in the thread." },
    "og-preview-debugger": { pageUrl: "https://example.com/launch", html: "<!doctype html><html><head><title>Community Launch</title><meta property=\"og:title\" content=\"Community Launch\"><meta property=\"og:description\" content=\"Join us for the next community update.\"><meta property=\"og:image\" content=\"https://example.com/social-card.png\"><meta property=\"og:site_name\" content=\"Example Community\"><meta name=\"twitter:card\" content=\"summary_large_image\"></head><body></body></html>" },
    "timestamp-generator": { timestamp: localDateTime(now), timestampFormat: "F" },
    "markdown-ansi-formatter": { text: "Welcome to the server!\nRead the rules before posting.", mode: "markdown", ansiColor: "blue", ansiBold: true, ansiUnderline: false },
    "bot-invite-calculator": { clientId: "123456789012345678", scopeBot: true, scopeCommands: true, scopeIdentify: false, scopeGuilds: false, permissions: { viewChannels: true, sendMessages: true, embedLinks: true, attachFiles: false, readHistory: true } },
    "snowflake-decoder": { snowflake: "175928847299117063" },
    "asset-resizer": { width: 512, height: 512, maintainAspect: true, imageFormat: "image/png", quality: 0.9 },
    "server-structure-planner": { serverOutline: "## Start Here\n- #welcome: Introduce yourself\n- #rules: Community guidelines\n\n## Hangout\n- #general: Everyday conversation\n- #media: Share photos and creations" },
  };
  return { ...DEFAULT_FORM, ...(samples[slug] || {}) };
}
function parsePoll(form) {
  const question = String(form.question || "").trim();
  const answers = String(form.answers || "").split(/\r?\n/).map(answer => answer.trim()).filter(Boolean);
  const duration = Number(form.duration);
  const content = String(form.pollContent || "");
  if (!question || question.length > 300) throw new Error("Enter a poll question between 1 and 300 characters.");
  if (answers.length < 2 || answers.length > 10) throw new Error("A native poll needs between 2 and 10 non-empty answers.");
  if (answers.some(answer => answer.length > 55)) throw new Error("Each poll answer is limited to 55 characters.");
  if (new Set(answers.map(answer => answer.toLowerCase())).size !== answers.length) throw new Error("Remove duplicate poll answers before continuing.");
  if (!Number.isInteger(duration) || duration < 1 || duration > 168) throw new Error("Poll duration must be a whole number from 1 to 168 hours.");
  if (content.length > 2000) throw new Error("Message text is limited to 2,000 characters.");
  return { ...(content.trim() ? { content } : {}), poll: {
    question: { text: question },
    answers: answers.map(text => ({ poll_media: { text } })),
    duration,
    allow_multiselect: Boolean(form.allowMultiselect),
    layout_type: 1,
  } };
}
function buildTimestamp(form) {
  const date = new Date(String(form.timestamp || ""));
  if (!String(form.timestamp || "") || !Number.isFinite(date.getTime())) throw new Error("Choose a valid local date and time.");
  const epoch = Math.floor(date.getTime() / 1000);
  const formats = [["t", "Short time"], ["T", "Long time"], ["d", "Short date"], ["D", "Long date"], ["f", "Date and time"], ["F", "Full date and time"], ["R", "Relative time"]];
  return { epoch, iso: date.toISOString(), formats: formats.map(([code, label]) => ({ code, label, token: `<t:${epoch}:${code}>` })) };
}
function buildAnsi(form) {
  const text = String(form.text || "");
  if (!text.trim()) throw new Error("Enter text to format first.");
  if (text.length > 2_000) throw new Error("ANSI block text is limited to 2,000 characters.");
  const color = ANSI_COLORS[form.ansiColor] || ANSI_COLORS.blue;
  const codes = [form.ansiBold ? "1" : "0", color.code, form.ansiUnderline ? "4" : "24"].join(";");
  return `\`\`\`ansi\n\u001b[${codes}m${text}\u001b[0m\n\`\`\``;
}
function permissionInteger(permissions) {
  return PERMISSIONS.reduce((value, [key, , bit]) => permissions?.[key] ? value | bit : value, 0n);
}
function buildInvite(form) {
  const clientId = String(form.clientId || "").trim();
  if (!/^\d{17,20}$/.test(clientId)) throw new Error("Enter a 17–20 digit Discord application client ID.");
  const scopes = [];
  if (form.scopeBot) scopes.push("bot");
  if (form.scopeCommands) scopes.push("applications.commands");
  if (form.scopeIdentify) scopes.push("identify");
  if (form.scopeGuilds) scopes.push("guilds");
  if (!scopes.length) throw new Error("Select at least one OAuth2 scope.");
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("scope", scopes.join(" "));
  if (form.scopeBot) url.searchParams.set("permissions", permissionInteger(form.permissions).toString());
  return { url: url.href, scopes, permissions: permissionInteger(form.permissions).toString() };
}
function decodeSnowflake(value) {
  const raw = String(value || "").trim();
  if (!/^\d{17,20}$/.test(raw)) throw new Error("Enter a 17–20 digit Discord snowflake ID.");
  const id = BigInt(raw);
  const timestamp = (id >> 22n) + DISCORD_EPOCH;
  const numericTimestamp = Number(timestamp);
  if (!Number.isSafeInteger(numericTimestamp) || numericTimestamp > Date.now() + 10 * 365 * 24 * 60 * 60 * 1000) throw new Error("That snowflake contains an unsupported timestamp.");
  return {
    timestamp: numericTimestamp,
    date: new Date(numericTimestamp).toISOString(),
    workerId: Number((id & 0x3e0000n) >> 17n),
    processId: Number((id & 0x1f000n) >> 12n),
    increment: Number(id & 0xfffn),
  };
}
function parseServerOutline(source) {
  const text = String(source || "").trim();
  if (!text) throw new Error("Enter at least one server category or channel.");
  if (text.length > 20_000) throw new Error("The server outline is limited to 20,000 characters.");
  const categories = [];
  const seenCategories = new Set();
  let current = null;
  const addCategory = (name, lineNumber) => {
    const clean = name.trim();
    if (!clean || clean.length > 100) throw new Error(`Category on line ${lineNumber} must be 1–100 characters.`);
    const key = clean.toLowerCase();
    if (seenCategories.has(key)) throw new Error(`Duplicate category “${clean}”.`);
    current = { name: clean, channels: [] };
    categories.push(current);
    seenCategories.add(key);
  };
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const lineNumber = index + 1;
    const line = raw.trim();
    if (!line || line.startsWith("//")) continue;
    const heading = line.match(/^#{1,3}\s+(.+)$/) || line.match(/^category\s*:\s*(.+)$/i);
    if (heading) { addCategory(heading[1], lineNumber); continue; }
    const channel = line.match(/^(?:[-*]\s*)?#?([A-Za-z0-9][A-Za-z0-9 _-]{0,99})(?:\s*:\s*(.*))?$/);
    if (!channel) throw new Error(`Line ${lineNumber} should be a category heading (## Category) or channel (- #channel: topic).`);
    if (!current) addCategory("General", lineNumber);
    const name = channel[1].trim().toLowerCase().replace(/\s+/g, "-").replace(/-+/g, "-");
    const topic = String(channel[2] || "").trim();
    if (!name || name.length > 100 || !/^[a-z0-9_-]+$/.test(name)) throw new Error(`Channel name on line ${lineNumber} contains unsupported characters.`);
    if (topic.length > 1024) throw new Error(`Channel topic on line ${lineNumber} is limited to 1,024 characters.`);
    if (current.channels.some(item => item.name === name)) throw new Error(`Duplicate channel “#${name}” in ${current.name}.`);
    current.channels.push({ name, topic, type: "text" });
    if (categories.reduce((total, item) => total + item.channels.length, 0) > 500) throw new Error("The plan is limited to 500 channels.");
  }
  const empty = categories.find(item => !item.channels.length);
  if (empty) throw new Error(`Add at least one channel to the “${empty.name}” category.`);
  return categories;
}
function wrapMarkdown(value, before, after) {
  const text = String(value || "");
  return `${before}${text || "text"}${after}`;
}
function renderInlineMarkdown(text, keyPrefix = "inline") {
  const pieces = String(text).split(/(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\|\|[^|]+\|\||\*[^*]+\*|_[^_]+_|`[^`]+`|\[[^\]]+\]\(https:\/\/[^)]+\))/g).filter(Boolean);
  return pieces.map((piece, index) => {
    const key = `${keyPrefix}-${index}`;
    if (piece.startsWith("**") && piece.endsWith("**")) return <strong key={key}>{piece.slice(2, -2)}</strong>;
    if ((piece.startsWith("__") && piece.endsWith("__"))) return <u key={key}>{piece.slice(2, -2)}</u>;
    if (piece.startsWith("~~") && piece.endsWith("~~")) return <s key={key}>{piece.slice(2, -2)}</s>;
    if (piece.startsWith("||") && piece.endsWith("||")) return <span className="ndx-discord-spoiler" key={key}>{piece.slice(2, -2)}</span>;
    if (piece.startsWith("*") && piece.endsWith("*") || piece.startsWith("_") && piece.endsWith("_")) return <em key={key}>{piece.slice(1, -1)}</em>;
    if (piece.startsWith("`") && piece.endsWith("`")) return <code key={key}>{piece.slice(1, -1)}</code>;
    const link = piece.match(/^\[([^\]]+)\]\((https:\/\/[^)]+)\)$/);
    if (link) return <a key={key} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>;
    return piece;
  });
}
function renderMarkdownPreview(source) {
  let code = false;
  return String(source || "").split(/\r?\n/).map((line, index) => {
    const key = `line-${index}`;
    if (line.startsWith("```")) { code = !code; return null; }
    if (code) return <div className="ndx-discord-code-line" key={key}>{line || " "}</div>;
    if (line.startsWith("> ")) return <blockquote key={key}>{renderInlineMarkdown(line.slice(2), key)}</blockquote>;
    if (/^#{1,3}\s/.test(line)) return <b className="ndx-discord-preview-heading" key={key}>{renderInlineMarkdown(line.replace(/^#{1,3}\s+/, ""), key)}</b>;
    return <div key={key}>{line ? renderInlineMarkdown(line, key) : <br />}</div>;
  });
}

function ToolIcon({ icon }) { return <span className="ndx-discord-tool-icon" aria-hidden="true">{icon}</span>; }

function ToolHowTo({ tool }) {
  const steps = tool?.guide || [
    `Choose ${tool?.shortTitle || "a Discord tool"} and enter the values you want to process.`,
    "Review the local preview, validate the output, and check any tool-specific privacy notes.",
    "Copy or download the result. Optional external requests are sent directly only when you choose them.",
  ];
  return <section className="ndx-discord-howto" aria-labelledby="ndx-discord-howto-title">
    <p className="ndx-discord-eyebrow">STEP-BY-STEP GUIDE</p><h2 id="ndx-discord-howto-title">How to use {tool.shortTitle}</h2>
    <div className="browser-tool-guidance-badges"><span>Browser-based workspace</span><span>No Nish processing proxy</span><span>Direct requests only when you choose</span></div>
    <ol>{steps.map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ol>
  </section>;
}

function ToolFaq({ items }) {
  return <section className="ndx-discord-faq" aria-labelledby="ndx-discord-faq-title">
    <div className="ndx-discord-section-title"><p className="ndx-discord-eyebrow">HELP &amp; PRIVACY</p><h2 id="ndx-discord-faq-title">Quick answers</h2></div>
    <div className="ndx-discord-faq-grid">{(items || []).map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
  </section>;
}

export default function NishDiscordToolsPage({ slug = "" } = {}) {
  const requestedSlug = String(slug || "").replace(/^\/+|\/+$/g, "");
  const toolSlug = resolveNishDiscordToolSlug(requestedSlug);
  const tool = NISH_DISCORD_TOOL_BY_SLUG.get(toolSlug) || null;
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [visibleCount, setVisibleCount] = useState(DISCORD_CATALOG_BATCH_SIZE);
  const [shortcuts, setShortcuts] = useState(() => safeRead(SHORTCUTS_KEY, []));
  const [presets, setPresets] = useState(() => sanitizeNishDiscordPresets(safeRead(PRESETS_KEY, [])));
  const [presetName, setPresetName] = useState("");
  const [selectedPreset, setSelectedPreset] = useState("");
  const [form, setForm] = useState(() => ({ ...DEFAULT_FORM }));
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [rateLimitRemaining, setRateLimitRemaining] = useState(0);
  const abortRef = useRef(null);
  const textAreaRef = useRef(null);
  const currentForm = form;

  usePageMeta(useMemo(() => getNishDiscordToolSeo(tool?.slug || ""), [tool?.slug]));

  useEffect(() => {
    try { localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(shortcuts)); }
    catch { setNotice("Shortcut storage is unavailable or full. Your current tool still works in this session."); }
  }, [shortcuts]);
  useEffect(() => {
    try { localStorage.setItem(PRESETS_KEY, JSON.stringify(presets.slice(0, 40))); }
    catch { setNotice("Preset storage is unavailable or full. Your current form remains available in this session."); }
  }, [presets]);
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    if (!result?.retryAfter) { setRateLimitRemaining(0); return undefined; }
    setRateLimitRemaining(result.retryAfter);
    const timer = window.setInterval(() => setRateLimitRemaining(value => Math.max(0, value - 1)), 1_000);
    return () => window.clearInterval(timer);
  }, [result?.retryAfter]);
  useEffect(() => {
    if (!result?.blob) { setPreviewUrl(""); return undefined; }
    const url = URL.createObjectURL(result.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);
  useEffect(() => {
    if (!tool) return;
    setForm({ ...DEFAULT_FORM, ...(tool.slug === "server-structure-planner" ? { serverOutline: DEFAULT_FORM.serverOutline } : {}) });
    setFile(null); setResult(null); setError(""); setNotice(""); setSelectedPreset("");
  }, [tool?.slug]);

  const matchingTools = useMemo(() => NISH_DISCORD_TOOLS.filter(item => {
    const phrase = `${item.title} ${item.shortTitle} ${item.category} ${item.description} ${item.slug}`.toLowerCase();
    return (category === "All" || item.category === category) && phrase.includes(search.trim().toLowerCase());
  }), [category, search]);
  const visibleTools = useMemo(() => matchingTools.slice(0, visibleCount), [matchingTools, visibleCount]);
  useEffect(() => { setVisibleCount(DISCORD_CATALOG_BATCH_SIZE); }, [search, category]);
  const toolPresets = useMemo(() => presets.filter(item => item && item.slug === tool?.slug), [presets, tool?.slug]);
  const tourSteps = useMemo(() => tool ? [
    { title: `Start with ${tool.shortTitle}`, body: tool.description, selector: ".ndx-discord-workspace-intro" },
    { title: "Enter your settings", body: "Use the local controls below. Load the example first if you want a safe starting point.", selector: ".ndx-discord-input-card" },
    { title: "Inspect the preview", body: "The preview updates in this browser. It is a local guide, not a guarantee that Discord will render every client identically.", selector: ".ndx-discord-preview-card" },
    { title: "Copy or download", body: "Validate the result, then copy text or save a local file. Web requests, when available, are sent directly to the selected service.", selector: ".ndx-discord-result-card" },
  ] : [
    { title: "Welcome to Nish Discord Tools", body: "Build Discord messages and community assets with browser-based utilities. Read each tool's guide to see whether it stores anything locally or sends a direct request to Discord or another endpoint.", selector: ".ndx-discord-hero" },
    { title: "Search and filter", body: "Find a tool by name or category. Search and category filters stay in this browser.", selector: ".ndx-discord-search" },
    { title: "Save a shortcut", body: "Pin frequently used tools on this device. Shortcuts are stored in localStorage only.", selector: ".ndx-discord-shortcuts" },
    { title: "Open a dedicated builder", body: "Each card opens a focused page with a visual workspace, examples, copy or export actions, and a short FAQ.", selector: ".ndx-discord-tool-grid" },
  ], [tool?.slug, tool?.description, tool?.shortTitle]);

  async function copyText(text, label = "Output") {
    if (!navigator.clipboard?.writeText) { setError("Clipboard access is unavailable. Select and copy the output manually."); return; }
    try { await navigator.clipboard.writeText(String(text)); setError(""); setNotice(`${label} copied to the clipboard.`); }
    catch { setError("The browser blocked clipboard access. Select and copy the output manually."); }
  }
  function loadSample() {
    if (!tool) return;
    setForm(makeSample(tool.slug));
    setFile(null); setResult(null); setError(""); setNotice("Safe sample loaded. Edit it before using the result.");
  }
  function toggleShortcut(slugValue) {
    setShortcuts(current => current.includes(slugValue) ? current.filter(value => value !== slugValue) : [...current, slugValue].slice(-20));
  }
  function savePreset() {
    if (!tool) return;
    const name = presetName.trim().slice(0, 60) || `${tool.shortTitle} preset ${toolPresets.length + 1}`;
    const safeForm = sanitizeNishDiscordPresetForm(tool.slug, currentForm);
    const item = { id: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`, slug: tool.slug, name, form: safeForm, updatedAt: new Date().toISOString() };
    const size = JSON.stringify(item).length;
    if (size > 48_000) { setError("This preset is too large for local storage. Reduce pasted HTML or text and try again."); return; }
    setPresets(current => [item, ...current.filter(existing => !(existing.slug === item.slug && existing.name.toLowerCase() === name.toLowerCase()))].slice(0, 40));
    setSelectedPreset(item.id); setPresetName(""); setError("");
    setNotice(tool.slug === "poll-builder"
      ? "Preset saved on this device only. The webhook URL is never stored; enter it again before sending."
      : "Preset saved on this device only. Local image files are not included.");
  }
  function loadPreset() {
    const preset = toolPresets.find(item => item.id === selectedPreset);
    if (!preset || !preset.form || typeof preset.form !== "object") return;
    setForm({ ...DEFAULT_FORM, ...sanitizeNishDiscordPresetForm(tool?.slug, preset.form) }); setFile(null); setResult(null); setError("");
    setNotice(`Loaded “${preset.name}”. Any local image file must be selected again.${tool?.slug === "poll-builder" ? " Re-enter the webhook URL before sending." : ""}`);
  }
  function deletePreset() {
    if (!selectedPreset) return;
    setPresets(current => current.filter(item => item.id !== selectedPreset)); setSelectedPreset(""); setNotice("Preset removed from local storage.");
  }
  function insertMarkdown(before, after = "") {
    const textarea = textAreaRef.current;
    const text = String(form.text || "");
    const start = textarea?.selectionStart ?? text.length;
    const end = textarea?.selectionEnd ?? text.length;
    const selected = text.slice(start, end) || "text";
    const next = `${text.slice(0, start)}${before}${selected}${after}${text.slice(end)}`;
    updateField(setForm, "text", next);
    requestAnimationFrame(() => {
      textarea?.focus();
      const selectionStart = start + before.length;
      textarea?.setSelectionRange(selectionStart, selectionStart + selected.length);
    });
  }

  function createResult(text, filename = `${tool?.slug || "discord-tool"}-result.txt`, mediaType = "text/plain;charset=utf-8", extra = {}) {
    const value = String(text ?? "");
    setResult({ text: value, copyText: value, filename, mediaType, ...extra });
    setError("");
    setNotice("Validated in this browser. Review the output before sharing or sending it.");
  }
  function runLocalBuilder() {
    if (!tool) return;
    setBusy(false); setError(""); setNotice(""); setResult(null);
    try {
      switch (tool.slug) {
        case "poll-builder": {
          const payload = parsePoll(form);
          createResult(JSON.stringify(payload, null, 2), "discord-native-poll.json", "application/json;charset=utf-8", { preview: { kind: "poll", payload } });
          break;
        }
        case "og-preview-debugger": {
          const pageUrl = form.pageUrl.trim() ? safePageUrl(form.pageUrl).href : "https://example.com";
          const meta = readOgMetadata(form.html, pageUrl);
          if (!meta.title && !meta.description && !meta.image) throw new Error("No Open Graph or description metadata was found. Paste HTML or inspect a public URL first.");
          const output = metadataTags(meta);
          createResult(output, "open-graph-tags.html", "text/html;charset=utf-8", { preview: { kind: "og", meta }, copyText: output });
          break;
        }
        case "timestamp-generator": {
          const output = buildTimestamp(form);
          createResult([`Local time: ${form.timestamp}`, `ISO: ${output.iso}`, `Unix seconds: ${output.epoch}`, "", ...output.formats.map(item => `${item.label}: ${item.token}`)].join("\n"), "discord-timestamps.txt", "text/plain;charset=utf-8", { preview: { kind: "timestamp", ...output } });
          break;
        }
        case "markdown-ansi-formatter": {
          if (!String(form.text || "").trim()) throw new Error("Enter text to format first.");
          if (String(form.text).length > 12_000) throw new Error("Text is limited to 12,000 characters.");
          const output = form.mode === "ansi" ? buildAnsi(form) : String(form.text);
          const color = ANSI_COLORS[form.ansiColor] || ANSI_COLORS.blue;
          createResult(output, form.mode === "ansi" ? "discord-ansi-message.txt" : "discord-markdown-message.md", "text/plain;charset=utf-8", { preview: { kind: form.mode, color: color.hex, bold: Boolean(form.ansiBold), underline: Boolean(form.ansiUnderline), text: String(form.text) } });
          break;
        }
        case "bot-invite-calculator": {
          const invite = buildInvite(form);
          createResult(JSON.stringify({ inviteUrl: invite.url, scopes: invite.scopes, permissions: invite.permissions }, null, 2), "discord-bot-invite.json", "application/json;charset=utf-8", { preview: { kind: "invite", ...invite }, copyText: invite.url });
          break;
        }
        case "snowflake-decoder": {
          const decoded = decodeSnowflake(form.snowflake);
          createResult(JSON.stringify({ id: String(form.snowflake).trim(), createdAt: decoded.date, unixMilliseconds: decoded.timestamp, workerId: decoded.workerId, processId: decoded.processId, increment: decoded.increment }, null, 2), "discord-snowflake.json", "application/json;charset=utf-8", { preview: { kind: "snowflake", ...decoded } });
          break;
        }
        case "server-structure-planner": {
          const categories = parseServerOutline(form.serverOutline);
          const json = JSON.stringify({ categories }, null, 2);
          const markdown = categories.map(category => `## ${category.name}\n${category.channels.map(channel => `- #${channel.name}${channel.topic ? ` — ${channel.topic}` : ""}`).join("\n")}`).join("\n\n");
          createResult(json, "discord-server-structure.json", "application/json;charset=utf-8", { preview: { kind: "structure", categories }, alternate: { filename: "discord-server-structure.md", text: markdown } });
          break;
        }
        default: throw new Error("Choose a valid Nish Discord Tool.");
      }
    } catch (reason) { setResult(null); setError(reason?.message || "Check the fields and try again."); }
  }

  async function inspectOgUrl() {
    if (!tool || tool.slug !== "og-preview-debugger" || busy) return;
    let url;
    try { url = safePageUrl(form.pageUrl); } catch (reason) { setError(reason.message); return; }
    const controller = new AbortController();
    abortRef.current?.abort(); abortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    setBusy(true); setError(""); setNotice("Requesting public HTML directly from your browser…"); setResult(null);
    try {
      const response = await fetch(url.href, { method: "GET", mode: "cors", credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer", headers: { Accept: "text/html" }, signal: controller.signal });
      if (!response.ok) throw new Error(`The page returned HTTP ${response.status}.`);
      const type = response.headers.get("content-type") || "";
      if (type && !/text\/html|application\/xhtml\+xml/i.test(type)) throw new Error("That URL did not return an HTML page.");
      const html = await response.text();
      if (html.length > 1_000_000) throw new Error("The page response is larger than the 1 MB browser inspection limit.");
      const meta = readOgMetadata(html, url.href);
      setForm(current => ({ ...current, html, pageUrl: url.href }));
      const output = metadataTags(meta);
      setResult({ text: output, copyText: output, filename: "open-graph-tags.html", mediaType: "text/html;charset=utf-8", preview: { kind: "og", meta } });
      setNotice("Public page tags inspected in this browser. The source was not sent through a Nish server.");
    } catch (reason) {
      const message = reason?.name === "AbortError" ? "The direct request timed out after 10 seconds." : reason instanceof TypeError ? "The browser or site blocked this cross-origin read (CORS). Paste the page HTML manually; no proxy is used." : reason?.message || "Could not inspect that page.";
      setError(message); setNotice("");
    } finally { window.clearTimeout(timeout); setBusy(false); if (abortRef.current === controller) abortRef.current = null; }
  }

  async function sendPoll() {
    if (!tool || tool.slug !== "poll-builder" || busy) return;
    let payload, endpoint;
    try {
      payload = parsePoll(form);
      endpoint = buildDiscordWebhookEndpoint(normalizeDiscordWebhookUrl(form.webhookUrl), { operation: "send-message", wait: true });
    } catch (reason) { setError(reason.message || "Check the poll and webhook URL."); return; }
    if (!window.confirm("Send this native poll directly to Discord using the webhook URL?")) return;
    const controller = new AbortController(); abortRef.current?.abort(); abortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 30_000);
    setBusy(true); setError(""); setNotice("Sending directly from this browser to Discord…"); setResult(null);
    try {
      const response = await fetch(endpoint, { method: "POST", mode: "cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: controller.signal });
      const bodyText = await response.text().catch(() => "");
      let body = null; try { body = bodyText ? JSON.parse(bodyText) : null; } catch {}
      const retry = Math.ceil(Math.max(Number(body?.retry_after) || 0, Number(response.headers.get("retry-after")) || 0));
      if (!response.ok) throw Object.assign(new Error(response.status === 429 ? `Discord rate-limited this request${retry ? `; wait about ${retry} seconds` : ""}.` : `Discord returned HTTP ${response.status}. ${String(body?.message || "")}`.trim()), { retryAfter: retry });
      setResult({ text: bodyText ? JSON.stringify(body, null, 2) : "Poll sent successfully. Discord returned no response body.", copyText: bodyText ? JSON.stringify(body, null, 2) : "", filename: "discord-poll-response.json", mediaType: "application/json;charset=utf-8", preview: { kind: "poll", payload } });
      setNotice("Poll sent directly to Discord.");
    } catch (reason) {
      setError(reason?.name === "AbortError" ? "The direct Discord request timed out after 30 seconds." : reason instanceof TypeError ? "The browser or Discord blocked this cross-origin request (CORS). There is no proxy fallback." : reason?.message || "The poll could not be sent.");
      if (reason.retryAfter) setRateLimitRemaining(reason.retryAfter);
    } finally { window.clearTimeout(timeout); setBusy(false); if (abortRef.current === controller) abortRef.current = null; }
  }

  async function resizeAsset() {
    if (!file || busy) { setError("Choose a local image before resizing."); return; }
    if (file.size > MAX_IMAGE_BYTES) { setError("Choose an image under 25 MB to protect browser memory."); return; }
    const supported = /^(image\/(?:png|jpeg|webp|avif|gif|bmp))$/i.test(file.type) || /\.(?:png|jpe?g|webp|avif|gif|bmp)$/i.test(file.name);
    if (!supported) { setError("Choose a supported PNG, JPEG, WebP, AVIF, GIF, or BMP image."); return; }
    const requestedWidth = Number(form.width), requestedHeight = Number(form.height);
    if (!Number.isInteger(requestedWidth) || !Number.isInteger(requestedHeight) || requestedWidth < 1 || requestedHeight < 1 || requestedWidth > 8192 || requestedHeight > 8192) { setError("Width and height must be whole numbers from 1 to 8,192 pixels."); return; }
    setBusy(true); setError(""); setNotice("Resizing the local image in this browser…"); setResult(null);
    let bitmap;
    try {
      if (typeof createImageBitmap === "undefined") throw new Error("This browser cannot decode local images for canvas resizing.");
      bitmap = await createImageBitmap(file);
      let width = requestedWidth, height = requestedHeight;
      if (form.maintainAspect) {
        const scale = Math.min(width / bitmap.width, height / bitmap.height);
        width = Math.max(1, Math.round(bitmap.width * scale));
        height = Math.max(1, Math.round(bitmap.height * scale));
      }
      if (width * height > MAX_IMAGE_PIXELS) throw new Error("That output would exceed 24 megapixels. Choose smaller dimensions.");
      const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d", { alpha: form.imageFormat !== "image/jpeg" });
      if (!context) throw new Error("The browser could not allocate an image canvas.");
      if (form.imageFormat === "image/jpeg") { context.fillStyle = "#ffffff"; context.fillRect(0, 0, width, height); }
      context.drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("The selected output format is not supported by this browser.")), form.imageFormat, clamp(Number(form.quality) || 0.9, 0.1, 1)));
      const extension = blob.type === "image/jpeg" ? "jpg" : blob.type === "image/webp" ? "webp" : "png";
      const summary = `Resized ${file.name || "image"}\nInput: ${bitmap.width} × ${bitmap.height}\nOutput: ${width} × ${height}\nFormat: ${blob.type || form.imageFormat}\nSize: ${blob.size.toLocaleString()} bytes`;
      setResult({ text: summary, copyText: summary, filename: `discord-asset-${width}x${height}.${extension}`, mediaType: blob.type || form.imageFormat, blob, preview: { kind: "image", width, height } });
      setNotice("Image resized locally. Download or copy a small data URI; the source file was not uploaded.");
    } catch (reason) { setResult(null); setError(reason?.message || "Could not resize that image."); setNotice(""); }
    finally { bitmap?.close?.(); setBusy(false); }
  }

  async function copyOutput() {
    if (!result) { setError("Run the builder to create output first."); return; }
    if (result.preview?.kind === "invite") { await copyText(result.preview.url, "Bot invite URL"); return; }
    if (result.blob && result.blob.type.startsWith("image/")) {
      if (result.blob.size > 1_500_000) { setError("The image is too large for a clipboard data URI. Download it instead."); return; }
      try {
        const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error("Could not read the resized image.")); reader.readAsDataURL(result.blob); });
        await copyText(dataUrl, "Image data URI");
      } catch { setError("Could not copy the image data URI. Use Download instead."); }
      return;
    }
    await copyText(result.copyText ?? result.text, "Output");
  }
  function downloadOutput(item = result) {
    if (!item) { setError("Run the builder to create a file first."); return; }
    const blob = item.blob || new Blob([item.text || ""], { type: item.mediaType || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = item.filename || "discord-tool-output.txt"; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const pollPreview = tool?.slug === "poll-builder" ? (() => { try { return parsePoll(form).poll; } catch { return null; } })() : null;
  const metaPreview = result?.preview?.kind === "og" ? result.preview.meta : null;
  const serverPreview = result?.preview?.kind === "structure" ? result.preview.categories : null;
  const outputTags = result?.text || "";

  return <div className="ndx-discord-page">
    <header className="ndx-discord-header">
      <a className="ndx-discord-brand" href="/home" aria-label="Nish Productions home"><span>n</span><b>Nish Productions</b></a>
      <nav aria-label="Discord Tools navigation"><a href="/home">Home</a><i>/</i><a href="/nishdiscordtools">Discord Tools</a>{tool && <><i>/</i><span>{tool.shortTitle}</span></>}</nav>
      <a className="ndx-discord-devtools-link" href="/devtools">Explore DevTools <span aria-hidden="true">↗</span></a>
      <GuidedTour tourId={`discord-${tool?.slug || "hub"}`} steps={tourSteps} subject={tool ? "this Discord utility" : "the Discord directory"} label={tool ? "Utility guide" : "Directory guide"} />
    </header>

    {!tool ? <main className="ndx-discord-main">
      <section className="ndx-discord-hero" aria-labelledby="ndx-discord-hub-title">
        <div><p className="ndx-discord-eyebrow"><i /> NISH DISCORD TOOLS <span>100% CLIENT-SIDE</span></p><h1 id="ndx-discord-hub-title">Discord tools.<br /><em>Made for communities.</em></h1><p>Build webhook messages, plan server layouts, decode IDs, and prepare share-ready content. Your drafts and files stay in this browser.</p></div>
        <aside className="ndx-discord-local-callout"><b>LOCAL-FIRST BY DEFAULT</b><p>Builders and previews run on this device. Discord and OG requests go directly from your browser only when you choose; CORS may limit them.</p><a href="/discord-webhook-sender">Open Webhook Studio ↗</a></aside>
      </section>
      <section className="ndx-discord-shortcuts" aria-label="Saved local shortcuts">
        <div><b>Saved shortcuts</b><small>Stored only in this browser</small></div>
        {shortcuts.length ? <div className="ndx-discord-shortcut-list">{shortcuts.map(shortcut => { const item = NISH_DISCORD_TOOL_BY_SLUG.get(shortcut); return item && <a key={shortcut} href={getNishDiscordToolPath(item.slug)}>{item.shortTitle} ↗</a>; })}</div> : <p>Pin a tool card to keep it handy on this device.</p>}
      </section>
      <label className="ndx-discord-search"><span aria-hidden="true">⌕</span><input type="search" aria-label="Search Discord tools" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search polls, embeds, timestamps, IDs…" /></label>
      <div className="ndx-discord-categories" role="group" aria-label="Filter Discord tools by category">{NISH_DISCORD_TOOL_CATEGORIES.map(item => <button type="button" key={item} className={category === item ? "is-active" : ""} aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>)}</div>
      <p className="ndx-discord-count">Showing {visibleTools.length} of {matchingTools.length} tools · no sign-in required</p>
      <div className="browser-tools-progress" role="progressbar" aria-label="Discord catalog reveal progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={matchingTools.length ? Math.round(visibleTools.length / matchingTools.length * 100) : 0}><i style={{ width: `${matchingTools.length ? Math.round(visibleTools.length / matchingTools.length * 100) : 0}%` }} /></div>
      <div className="ndx-discord-tool-grid">{visibleTools.map(item => <article className="ndx-discord-tool-card" key={item.slug}>
        <a href={getNishDiscordToolPath(item.slug)} className="ndx-discord-card-link"><div className="ndx-discord-card-top"><ToolIcon icon={item.icon} /><span>{item.category}</span></div><h2>{item.title}</h2><p>{item.description}</p><b>Open tool <span aria-hidden="true">↗</span></b></a>
        <button type="button" className={`ndx-discord-pin${shortcuts.includes(item.slug) ? " is-saved" : ""}`} aria-pressed={shortcuts.includes(item.slug)} onClick={() => toggleShortcut(item.slug)}>{shortcuts.includes(item.slug) ? "★ Saved" : "☆ Save shortcut"}</button>
      </article>)}</div>
      {!matchingTools.length && <p className="ndx-discord-empty">No Discord tools match that search. Try another word or category.</p>}
      {visibleTools.length < matchingTools.length && <button type="button" className="browser-tools-more" onClick={() => setVisibleCount(count => Math.min(matchingTools.length, count + DISCORD_CATALOG_BATCH_SIZE))}>Show {Math.min(DISCORD_CATALOG_BATCH_SIZE, matchingTools.length - visibleTools.length)} more tools <span>({visibleTools.length}/{matchingTools.length})</span></button>}
      <ToolFaq items={getNishDiscordToolSeo("").jsonLd["@graph"].at(-1).mainEntity.map(item => [item.name, item.acceptedAnswer.text])} />
    </main> : <main className="ndx-discord-main ndx-discord-detail">
      <section className="ndx-discord-workspace-intro"><p className="ndx-discord-eyebrow">{tool.category} · TOOL {String(tool.number).padStart(2, "0")}</p><h1>{tool.title}</h1><p>{tool.description}</p><div>{["poll-builder", "og-preview-debugger"].includes(tool.slug) ? <><span>Browser-based workspace</span><span>Optional direct request</span><span>No Nish relay</span></> : <><span>Browser-local processing</span><span>Local examples</span><span>Copy-ready output</span></>}</div></section>
      {tool.advanced ? <NishDiscordAdvancedTool key={tool.slug} tool={tool} /> : <>
      <section className="ndx-discord-workbench">
        <div className="ndx-discord-editor-column">
          <section className="ndx-discord-card ndx-discord-input-card"><div className="ndx-discord-card-heading"><div><span>WORKSPACE</span><h2>{tool.shortTitle}</h2></div><button type="button" className="ndx-discord-button ndx-discord-muted" onClick={loadSample}>Load sample</button></div>
            <div className="ndx-discord-presets"><label htmlFor="ndx-discord-preset">Local presets</label><div><select id="ndx-discord-preset" value={selectedPreset} onChange={event => setSelectedPreset(event.target.value)}><option value="">Choose a saved preset…</option>{toolPresets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select><button type="button" className="ndx-discord-button ndx-discord-muted" onClick={loadPreset} disabled={!selectedPreset}>Load</button><button type="button" className="ndx-discord-button ndx-discord-danger" onClick={deletePreset} disabled={!selectedPreset}>Delete</button></div><div><input value={presetName} maxLength={60} onChange={event => setPresetName(event.target.value)} aria-label="Preset name" placeholder="Optional preset name" /><button type="button" className="ndx-discord-button ndx-discord-muted" onClick={savePreset}>Save current</button></div><small>Presets are saved in localStorage on this device. Uploaded image files are not stored.</small></div>

            {tool.slug === "poll-builder" && <>
              <label className="ndx-discord-field">Poll question<input maxLength={300} value={form.question} onChange={event => updateField(setForm, "question", event.target.value)} placeholder="What should we do next?" /></label>
              <label className="ndx-discord-field">Answer choices <small>One per line · 2–10 choices</small><textarea rows={5} value={form.answers} onChange={event => updateField(setForm, "answers", event.target.value)} placeholder="Choice one\nChoice two" /></label>
              <div className="ndx-discord-fields-two"><label className="ndx-discord-field">Duration in hours<input type="number" min="1" max="168" step="1" value={form.duration} onChange={event => updateField(setForm, "duration", event.target.value)} /></label><label className="ndx-discord-field">Message text <small>Optional · 2,000 max</small><input maxLength={2000} value={form.pollContent} onChange={event => updateField(setForm, "pollContent", event.target.value)} placeholder="Add context before the poll" /></label></div>
              <label className="ndx-discord-check"><input type="checkbox" checked={form.allowMultiselect} onChange={event => updateField(setForm, "allowMultiselect", event.target.checked)} /><span>Allow members to choose multiple answers</span></label>
              <label className="ndx-discord-field">Webhook URL for direct send <small>Optional · Discord receives this URL and the poll payload only after you press Send and confirm; the URL is not saved in poll presets</small><input type="password" autoComplete="off" value={form.webhookUrl || ""} onChange={event => updateField(setForm, "webhookUrl", event.target.value)} placeholder="https://discord.com/api/webhooks/…" /></label>
            </>}

            {tool.slug === "og-preview-debugger" && <>
              <label className="ndx-discord-field">Public page URL <small>Sent as a direct browser GET to that site, including its path and query; the fragment is removed. The site can see your IP and standard request metadata. Browser cookies and referrer are omitted; CORS may block access.</small><div className="ndx-discord-inline"><input type="url" value={form.pageUrl} onChange={event => updateField(setForm, "pageUrl", event.target.value)} placeholder="https://example.com/page" /><button type="button" className="ndx-discord-button" disabled={busy} onClick={() => void inspectOgUrl()}>{busy ? "Inspecting…" : "Inspect URL"}</button></div></label>
              <label className="ndx-discord-field">Or paste HTML source <textarea rows={9} maxLength={1_000_000} value={form.html} onChange={event => updateField(setForm, "html", event.target.value)} placeholder="Paste a page's HTML source here. This is parsed as text, not executed." /></label>
              <p className="ndx-discord-note">No server-side fetch is used. Public pages without CORS permission cannot be read from this browser; paste their metadata HTML instead.</p>
            </>}

            {tool.slug === "timestamp-generator" && <>
              <label className="ndx-discord-field">Local date and time<input type="datetime-local" value={form.timestamp} onChange={event => updateField(setForm, "timestamp", event.target.value)} /></label>
              <div className="ndx-discord-inline"><button type="button" className="ndx-discord-button ndx-discord-muted" onClick={() => updateField(setForm, "timestamp", localDateTime())}>Use now</button><label className="ndx-discord-field ndx-discord-inline-label">Preview format<select value={form.timestampFormat} onChange={event => updateField(setForm, "timestampFormat", event.target.value)}>{[["t", "Short time"], ["T", "Long time"], ["d", "Short date"], ["D", "Long date"], ["f", "Date & time"], ["F", "Full date & time"], ["R", "Relative"]].map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label></div>
            </>}

            {tool.slug === "markdown-ansi-formatter" && <>
              <label className="ndx-discord-field">Format mode<select value={form.mode} onChange={event => updateField(setForm, "mode", event.target.value)}><option value="markdown">Discord Markdown</option><option value="ansi">ANSI color block</option></select></label>
              <div className="ndx-discord-format-tools" aria-label="Insert Markdown formatting">{[["Bold", "**", "**"], ["Italic", "*", "*"], ["Underline", "__", "__"], ["Strike", "~~", "~~"], ["Spoiler", "||", "||"], ["Code", "`", "`"], ["Quote", "> ", ""], ["Code block", "```\n", "\n```"]].map(([label, before, after]) => <button type="button" key={label} onClick={() => insertMarkdown(before, after)}>{label}</button>)}</div>
              <label className="ndx-discord-field">Message text<textarea ref={textAreaRef} rows={7} maxLength={12000} value={form.text} onChange={event => updateField(setForm, "text", event.target.value)} placeholder="Type the Discord message you want to format…" /></label>
              {form.mode === "ansi" && <div className="ndx-discord-fields-two"><label className="ndx-discord-field">ANSI color<select value={form.ansiColor} onChange={event => updateField(setForm, "ansiColor", event.target.value)}>{Object.keys(ANSI_COLORS).map(color => <option key={color} value={color}>{color}</option>)}</select></label><label className="ndx-discord-check"><input type="checkbox" checked={form.ansiBold} onChange={event => updateField(setForm, "ansiBold", event.target.checked)} /><span>Bold</span><input type="checkbox" checked={form.ansiUnderline} onChange={event => updateField(setForm, "ansiUnderline", event.target.checked)} /><span>Underline</span></label></div>}
            </>}

            {tool.slug === "bot-invite-calculator" && <>
              <label className="ndx-discord-field">Application client ID<input inputMode="numeric" value={form.clientId} onChange={event => updateField(setForm, "clientId", event.target.value)} placeholder="123456789012345678" /></label>
              <fieldset className="ndx-discord-choice-set"><legend>OAuth2 scopes</legend>{[["scopeBot", "bot"], ["scopeCommands", "applications.commands"], ["scopeIdentify", "identify"], ["scopeGuilds", "guilds"]].map(([key, label]) => <label key={key}><input type="checkbox" checked={Boolean(form[key])} onChange={event => updateField(setForm, key, event.target.checked)} />{label}</label>)}</fieldset>
              {form.scopeBot && <fieldset className="ndx-discord-choice-set"><legend>Bot permissions · smallest set is safer</legend><div className="ndx-discord-permissions">{PERMISSIONS.map(([key, label]) => <label key={key} className={key === "administrator" ? "is-warning" : ""}><input type="checkbox" checked={Boolean(form.permissions?.[key])} onChange={event => setForm(current => ({ ...current, permissions: { ...current.permissions, [key]: event.target.checked } }))} />{label}</label>)}</div></fieldset>}
            </>}

            {tool.slug === "snowflake-decoder" && <label className="ndx-discord-field">Discord snowflake ID<input inputMode="numeric" maxLength={20} value={form.snowflake} onChange={event => updateField(setForm, "snowflake", event.target.value)} placeholder="175928847299117063" /><small>Works for user, message, channel, role, and other numeric Discord IDs.</small></label>}

            {tool.slug === "asset-resizer" && <>
              <label className="ndx-discord-file-drop">Choose a local image<input type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif,image/bmp" onChange={event => { setFile(event.target.files?.[0] || null); setResult(null); setError(""); event.target.value = ""; }} /><span>{file ? file.name : "PNG, JPEG, WebP, AVIF, GIF, or BMP · max 25 MB"}</span>{file && <small>{(file.size / 1024).toFixed(1)} KB</small>}</label>
              <div className="ndx-discord-fields-two"><label className="ndx-discord-field">Width in pixels<input type="number" min="1" max="8192" step="1" value={form.width} onChange={event => updateField(setForm, "width", event.target.value)} /></label><label className="ndx-discord-field">Height in pixels<input type="number" min="1" max="8192" step="1" value={form.height} onChange={event => updateField(setForm, "height", event.target.value)} /></label></div>
              <label className="ndx-discord-check"><input type="checkbox" checked={form.maintainAspect} onChange={event => updateField(setForm, "maintainAspect", event.target.checked)} /><span>Fit inside dimensions and keep aspect ratio</span></label>
              <div className="ndx-discord-fields-two"><label className="ndx-discord-field">Output format<select value={form.imageFormat} onChange={event => updateField(setForm, "imageFormat", event.target.value)}><option value="image/png">PNG</option><option value="image/jpeg">JPEG</option><option value="image/webp">WebP</option></select></label><label className="ndx-discord-field">Quality ({Math.round(Number(form.quality) * 100)}%)<input type="range" min="0.1" max="1" step="0.05" value={form.quality} disabled={form.imageFormat === "image/png"} onChange={event => updateField(setForm, "quality", event.target.value)} /></label></div>
            </>}

            {tool.slug === "server-structure-planner" && <>
              <label className="ndx-discord-field">Server outline <small>Use ## Category, then - #channel: optional topic</small><textarea rows={12} maxLength={20000} value={form.serverOutline} onChange={event => updateField(setForm, "serverOutline", event.target.value)} spellCheck="false" /></label>
              <p className="ndx-discord-note">The planner generates a local draft only. It never creates or modifies a real Discord server.</p>
            </>}

            <div className="ndx-discord-actions">
              {tool.slug === "poll-builder" ? <><button type="button" className="ndx-discord-button" onClick={runLocalBuilder}>Build poll JSON</button><button type="button" className="ndx-discord-button ndx-discord-send" disabled={busy} onClick={() => void sendPoll()}>{busy ? "Sending…" : "Send poll to Discord"}</button></> : tool.slug === "og-preview-debugger" ? <button type="button" className="ndx-discord-button" onClick={runLocalBuilder}>Parse HTML &amp; generate tags</button> : tool.slug === "asset-resizer" ? <button type="button" className="ndx-discord-button" disabled={busy} onClick={() => void resizeAsset()}>{busy ? "Resizing…" : "Resize local image"}</button> : <button type="button" className="ndx-discord-button" onClick={runLocalBuilder}>Generate output</button>}
              <button type="button" className="ndx-discord-button ndx-discord-muted" onClick={() => { setForm({ ...DEFAULT_FORM }); setFile(null); setResult(null); setError(""); setNotice("Form cleared."); }}>Clear</button>
            </div>
            {error && <p className="ndx-discord-error" role="alert">{error}</p>}
            {notice && !error && <p className="ndx-discord-notice" role="status">{notice}</p>}
          </section>

          <section className="ndx-discord-card ndx-discord-result-card"><div className="ndx-discord-card-heading"><div><span>RESULT</span><h2>Copy-ready output</h2></div>{result && <span className="ndx-discord-local-badge">LOCAL</span>}</div>
            {busy && <p className="ndx-discord-working"><i /> Working locally or contacting an external service…</p>}
            {!result && !busy && <div className="ndx-discord-result-empty"><span>⌘</span><b>Your result appears here</b><small>Load a sample, check the fields, then generate or inspect a result.</small></div>}
            {result && <><div className="ndx-discord-result-meta"><b>{result.filename}</b>{result.mediaType && <span>{result.mediaType}</span>}</div>
              {result.blob && previewUrl && <img className="ndx-discord-output-image" src={previewUrl} alt="Locally resized image result" />}
              {result.preview?.kind === "invite" && <a className="ndx-discord-invite-link" href={result.preview.url} target="_blank" rel="noreferrer">Open Discord authorization page ↗</a>}
              <pre className="ndx-discord-output">{result.text}</pre>
              <div className="ndx-discord-actions"><button type="button" className="ndx-discord-button" onClick={() => void copyOutput()}>Copy output</button><button type="button" className="ndx-discord-button ndx-discord-muted" onClick={() => downloadOutput()}>Download</button>{result.alternate && <button type="button" className="ndx-discord-button ndx-discord-muted" onClick={() => downloadOutput({ ...result.alternate, mediaType: "text/markdown;charset=utf-8" })}>Download Markdown</button>}</div>
              {rateLimitRemaining > 0 && <p className="ndx-discord-rate">Rate-limit hint: wait about {rateLimitRemaining}s before retrying.</p>}
            </>}
          </section>
        </div>

        <div className="ndx-discord-preview-column">
          <section className="ndx-discord-card ndx-discord-preview-card"><div className="ndx-discord-card-heading"><div><span>LIVE PREVIEW</span><h2>{tool.shortTitle}</h2></div><span className="ndx-discord-local-badge">THIS DEVICE</span></div>
            {tool.slug === "poll-builder" ? <div className="ndx-discord-poll-preview"><div><span>#</span><b>community-polls</b></div><h3>{form.question || "Your poll question"}</h3><p>Select an answer{form.allowMultiselect ? "s" : ""} below:</p><div className="ndx-discord-poll-answers">{String(form.answers || "").split(/\r?\n/).filter(Boolean).slice(0, 10).map((answer, index) => <label key={`${answer}-${index}`}><i />{answer}</label>)}</div><small>{Number(form.duration) || 0} hour poll · {form.allowMultiselect ? "multiple answers allowed" : "one answer"}</small></div>
              : tool.slug === "og-preview-debugger" ? <div className="ndx-discord-og-preview"><div className="ndx-discord-og-image">{metaPreview?.image ? <img src={metaPreview.image} alt="Open Graph preview" referrerPolicy="no-referrer" /> : <span>SHARE PREVIEW</span>}</div><div className="ndx-discord-og-copy"><small>{metaPreview?.siteName || "example.com"}</small><b>{metaPreview?.title || "Page title from Open Graph"}</b><p>{metaPreview?.description || "Description used by social previews appears here."}</p><code>{metaPreview?.url || form.pageUrl || "https://example.com/page"}</code></div></div>
              : tool.slug === "timestamp-generator" ? <div className="ndx-discord-time-preview">{result?.preview?.kind === "timestamp" ? <><p>{result.preview.iso}</p><b>{result.preview.formats.find(item => item.code === form.timestampFormat)?.token || result.preview.formats[0]?.token}</b><small>Discord renders this date in each viewer’s local timezone.</small></> : <p>Choose a local time to preview its Discord timestamp.</p>}</div>
              : tool.slug === "markdown-ansi-formatter" ? <div className={`ndx-discord-markdown-preview${form.mode === "ansi" ? " is-ansi" : ""}`} style={form.mode === "ansi" ? { color: ANSI_COLORS[form.ansiColor]?.hex || "#6aa9ee", fontWeight: form.ansiBold ? 800 : 500, textDecoration: form.ansiUnderline ? "underline" : "none" } : undefined}>{form.mode === "ansi" ? form.text || "Your colored ANSI message preview" : renderMarkdownPreview(form.text || "Type a message to preview Discord Markdown.")}</div>
              : tool.slug === "bot-invite-calculator" ? <div className="ndx-discord-bot-preview"><div className="ndx-discord-bot-avatar">✦</div><b>Bot authorization setup</b><p>{form.scopeBot ? "Bot install" : "OAuth2 authorization"} · {PERMISSIONS.filter(([key]) => form.permissions?.[key]).length} permissions selected</p><code>{form.clientId || "Application client ID"}</code><div className="ndx-discord-scope-pills">{[["scopeBot", "bot"], ["scopeCommands", "applications.commands"], ["scopeIdentify", "identify"], ["scopeGuilds", "guilds"]].filter(([key]) => form[key]).map(([, value]) => <span key={value}>{value}</span>)}</div></div>
              : tool.slug === "snowflake-decoder" ? <div className="ndx-discord-snowflake-preview">{result?.preview?.kind === "snowflake" ? <><span>DISCORD SNOWFLAKE</span><b>{new Date(result.preview.timestamp).toLocaleString()}</b><small>{form.snowflake}</small><div><i>Worker {result.preview.workerId}</i><i>Process {result.preview.processId}</i><i>Increment {result.preview.increment}</i></div></> : <p>Enter an ID to decode its creation time and internal fields.</p>}</div>
              : tool.slug === "asset-resizer" ? <div className="ndx-discord-asset-preview">{previewUrl && result?.blob ? <img src={previewUrl} alt="Resized local Discord asset" /> : file && previewUrl ? <img src={previewUrl} alt="Selected local image" /> : <span>Choose a local image to preview</span>}<small>{result?.preview?.width ? `${result.preview.width} × ${result.preview.height}px` : `${form.width || 0} × ${form.height || 0}px target`}</small></div>
              : <div className="ndx-discord-structure-preview">{serverPreview ? serverPreview.map(categoryItem => <div className="ndx-discord-category-tree" key={categoryItem.name}><b>▾ {categoryItem.name}</b>{categoryItem.channels.map(channel => <span key={`${categoryItem.name}-${channel.name}`}># {channel.name}{channel.topic && <small>{channel.topic}</small>}</span>)}</div>) : <p>Build a server outline to see its category and channel tree.</p>}</div>}
          </section>
          {tool.slug === "og-preview-debugger" && <section className="ndx-discord-card ndx-discord-tag-card"><div className="ndx-discord-card-heading"><div><span>TAG OUTPUT</span><h2>Generated meta tags</h2></div></div><pre>{outputTags || "Open Graph meta tags will appear after you inspect or parse HTML."}</pre></section>}
        </div>
      </section>
      {tool.slug === "webhook-sender" && <section className="ndx-discord-card"><p>The full webhook studio is available at <a href="/nishdiscordtools/webhook-sender">Open Discord Webhook Studio</a>.</p></section>}
      </>}
      <ToolHowTo tool={tool} />
      <ToolFaq items={tool.faqs} />
    </main>}

        <footer className="ndx-discord-footer"><a href="/home">← Nish Productions</a><span>Browser-based tools · Optional external requests go directly to their destination</span><LegalPolicyLinks /></footer>
  </div>;
}
