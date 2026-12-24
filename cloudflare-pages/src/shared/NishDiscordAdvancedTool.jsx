"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { zipSync } from "fflate";
import { createWelcomeCard, normalizeDiscohookPayload, normalizeEmbedInput, makeEmbedCode, parseDiscordColor, contrastRatio, decodeDiscordFlags, DISCORD_PERMISSION_KEYS, calculateChannelPermissions, calculateSlowmode, inspectDiscordImageFile, formatDiscordMention, searchDiscordErrors, DISCORD_ERROR_CATALOG, buildAutoModPattern, testAutoModPattern, auditWebhookPayload, dedupeParticipants, drawGiveawayWinners, buildTournamentBracket, estimateBotHosting, parseDiscordLinks } from "./discord-tool-processors.js";
import { buildDiscordWebhookEndpoint, normalizeDiscordWebhookUrl, validateDiscordMessagePayload } from "./discord-webhook-utils.js";

const EMPTY_STATE = Object.freeze({});
const DEFAULT_PAYLOAD = JSON.stringify({ content: "Hello from a browser-only Discord tool.", allowed_mentions: { parse: [] } }, null, 2);
const DIRECT_DISCORD_REQUEST_DISCLOSURES = Object.freeze({
  "webhook-batch-sender": "After you confirm Send queue, your browser sends the webhook URL and each selected message JSON directly to Discord, where the messages may be posted and stored. The URL stays in component memory; no Nish relay is used.",
  "webhook-cleaner": "After you confirm, your browser sends the webhook URL, selected message IDs, and (for Edit) replacement JSON directly to Discord. This can edit or delete messages. The URL stays in component memory; no Nish relay is used.",
  "rules-generator": "Building the rules embed is local. Only after you press Send and confirm does your browser send the webhook URL and generated rules JSON directly to Discord, where it may be posted and stored. The URL stays in component memory; no Nish relay is used.",
});
const COLOR_SURFACES = Object.freeze([
  ["Dark", "#313338"], ["Ash", "#2B2D31"], ["Onyx", "#232428"], ["Light", "#FFFFFF"],
]);
const BOOST_LEVELS = Object.freeze([
  { level: 0, boosts: 0, label: "No level", perks: "Default server features" },
  { level: 1, boosts: 2, label: "Level 1", perks: "Custom invite background, animated server icon, and other Level 1 perks" },
  { level: 2, boosts: 7, label: "Level 2", perks: "Higher-quality audio and additional upload, emoji, and banner features" },
  { level: 3, boosts: 14, label: "Level 3", perks: "The highest boost-tier perk group currently shown by this calculator" },
]);
const RULE_TEMPLATES = Object.freeze({
  community: ["Be respectful to every member.", "Keep conversations in the right channels.", "No spam, scams, or unsolicited advertising.", "Protect personal information and use common sense.", "Follow Discord's Terms of Service and Community Guidelines."],
  gaming: ["Play fairly; cheating and exploit sharing are not allowed.", "Keep voice chat respectful and free of harassment.", "Use LFG and spoiler channels as labeled.", "Do not share cheats, malware, or account-trading offers.", "Follow Discord's Terms of Service and Community Guidelines."],
  trading: ["Use the designated trade channels and provide clear terms.", "Do not impersonate staff, middlemen, or other traders.", "Never share passwords, recovery codes, or private payment data.", "Report suspicious offers and use platform-approved protections.", "Staff cannot guarantee or reverse off-platform trades."],
  allAges: ["Keep all posts appropriate for a general audience.", "Do not share sexual, violent, hateful, or otherwise unsafe content.", "Treat members kindly; harassment and targeted insults are not allowed.", "Never request private information, passwords, or personal images.", "Follow Discord's Terms of Service and Community Guidelines."],
});
const SYMBOL_TRANSFORMS = Object.freeze({
  smallCaps: Object.freeze(Object.fromEntries([...[..."abcdefghijklmnopqrstuvwxyz"].map((char, index) => [char, [..."ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ"][index] || char]), ...[..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((char, index) => [char.toLowerCase(), [..."ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ"][index] || char])])),
  superscript: Object.freeze({ "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ", h: "ʰ", i: "ⁱ", j: "ʲ", k: "ᵏ", l: "ˡ", m: "ᵐ", n: "ⁿ", o: "ᵒ", p: "ᵖ", r: "ʳ", s: "ˢ", t: "ᵗ", u: "ᵘ", v: "ᵛ", w: "ʷ", x: "ˣ", y: "ʸ", z: "ᶻ" }),
});
const ADVANCED_DEFAULTS = Object.freeze({
  "webhook-batch-sender": { webhookUrl: "", queueJson: `${DEFAULT_PAYLOAD}\n${JSON.stringify({ content: "Second queued message", allowed_mentions: { parse: [] } })}`, delayMs: 3000 },
  "webhook-cleaner": { webhookUrl: "", messageIds: "", operation: "delete", delayMs: 3000, editJson: DEFAULT_PAYLOAD },
  "discohook-converter": { source: "", target: "json" },
  "embed-to-code": { source: JSON.stringify({ title: "A clean embed", description: "Convert this embed to a library starter.", color: 5793266 }, null, 2), target: "discord-js-v14" },
  "slash-command-builder": { name: "hello", description: "Say hello to the community", applicationId: "", optionsJson: "[]", permissions: "" },
  "button-select-builder": { mode: "buttons", labels: "Open docs\nJoin community", customIds: "open_docs\njoin_community", style: "2", url: "https://example.com", optionsJson: "[{\"label\":\"Option one\",\"value\":\"one\"},{\"label\":\"Option two\",\"value\":\"two\"}]", placeholder: "Choose an option" },
  "modal-builder": { title: "Contact the team", customId: "contact_form", fieldsJson: "[{\"label\":\"Your name\",\"custom_id\":\"name\",\"style\":\"short\",\"required\":true},{\"label\":\"How can we help?\",\"custom_id\":\"details\",\"style\":\"paragraph\",\"required\":true}]" },
  "color-decimal-converter": { color: "#5865F2" },
  "role-color-previewer": { color: "#5865F2", label: "Community Builder" },
  "invisible-name-avatar": { sample: "\u3164", note: "Discord display rules can change; test characters only where allowed." },
  "symbol-fancy-text": { text: "general chat", style: "divider" },
  "rules-generator": { template: "community", serverName: "Community Hub", rulesText: RULE_TEMPLATES.community.join("\n"), webhookUrl: "" },
  "welcome-card-maker": { title: "WELCOME TO THE SERVER", member: "New Member", subtitle: "Make yourself at home.", accent: "#5865F2" },
  "nitro-boost-calculator": { boosts: 0 },
  "guild-feature-flags": { type: "user", flags: "0", features: "COMMUNITY\nNEWS" },
  "bot-status-previewer": { botName: "Community Bot", activity: "Playing", activityText: "with the community", status: "online" },
  "channel-permission-matrix": { base: Object.fromEntries(DISCORD_PERMISSION_KEYS.map(key => [key, ["view_channel", "send_messages", "embed_links"].includes(key)])), everyone: {}, roleNames: ["Moderator", "Member"], roles: [{}, {}] },
  "slowmode-calculator": { hours: 0, minutes: 0, seconds: 10 },
  "emoji-splitter": { columns: 4, rows: 1 },
  "sticker-apng-checker": { fileName: "" },
  "avatar-decoration-previewer": { ring: "#57F287", thickness: 7, status: "online", theme: "dark" },
  "mention-syntax-helper": { type: "user", id: "123456789012345678", name: "community_emoji", animated: false },
  "audit-log-guide": { query: "50035" },
  "automod-regex-builder": { preset: "invites", words: "spoiler\nscam", customPattern: "", samples: "Join at discord.gg/example\nHello everyone!" },
  "webhook-security-auditor": { payload: DEFAULT_PAYLOAD },
  "changelog-formatter": { version: "1.2.0", added: "New welcome flow", changed: "Improved server tools", fixed: "Resolved a display issue", removed: "" },
  "giveaway-winner-picker": { participants: "Nova\nRiver\nSage\nMika", winners: 1 },
  "tournament-bracket-embed": { teams: "North Stars\nPixel Forge\nNight Owls\nRed Comets\nBlue Echo\nSilver Tide\nNova Crew\nByte Knights" },
  "bot-hosting-estimator": { guilds: 2500, cache: "balanced" },
  "discord-link-cleaner": { links: "https://discord.gg/example\nhttps://discord.com/channels/123456789012345678/234567890123456789/345678901234567890" },
});

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}

function canvasBlob(canvas, type = "image/png") {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("This browser could not export the image.")), type));
}

function textBlob(text, type = "text/plain;charset=utf-8") { return new Blob([String(text)], { type }); }
function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Queue stopped", "AbortError")); return; }
    const cleanup = () => signal?.removeEventListener("abort", onAbort);
    const timer = window.setTimeout(() => { cleanup(); resolve(); }, ms);
    const onAbort = () => { window.clearTimeout(timer); cleanup(); reject(new DOMException("Queue stopped", "AbortError")); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function safeMessagePayload(payload) {
  const next = { ...payload, allowed_mentions: payload.allowed_mentions || { parse: [] } };
  const validation = validateDiscordMessagePayload(next);
  if (validation) throw new Error(validation);
  return next;
}

function parseQueuePayloads(source) {
  const text = String(source || "").trim();
  if (!text) throw new Error("Enter one JSON message per line or a JSON array of message objects.");
  let values;
  if (text.startsWith("[")) {
    try { values = JSON.parse(text); } catch (error) { throw new Error(`Queue JSON is invalid: ${error.message}`); }
    if (!Array.isArray(values)) throw new Error("Queue JSON must be an array.");
  } else {
    values = text.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
      try { return JSON.parse(line); } catch (error) { throw new Error(`Message ${index + 1} is invalid JSON: ${error.message}`); }
    });
  }
  if (!values.length || values.length > 100) throw new Error("Queue between 1 and 100 message payloads.");
  return values.map((value, index) => {
    try { return safeMessagePayload(value); }
    catch (error) { throw new Error(`Message ${index + 1}: ${error.message}`); }
  });
}

function parseMessageIds(source) {
  const ids = [...new Set(String(source || "").split(/[\s,]+/).map(value => value.trim()).filter(Boolean))];
  if (!ids.length || ids.length > 100) throw new Error("Enter between 1 and 100 message IDs.");
  if (ids.some(value => !/^\d{17,20}$/.test(value))) throw new Error("Each message ID must be a 17–20 digit Discord ID.");
  return ids;
}

function extractImageFromFile(file, maxBytes = 25 * 1024 * 1024) {
  if (!file) throw new Error("Choose a local image first.");
  if (file.size > maxBytes) throw new Error("The selected image is larger than 25 MB.");
  if (!file.type.startsWith("image/")) throw new Error("Choose a supported image file.");
  return createImageBitmap(file);
}

function sampleOptions(slug, values) {
  if (slug === "boost") return null;
  return values;
}

function ResultActions({ result, onCopy, onDownload }) {
  if (!result) return null;
  return <div className="ndx-discord-actions"><button type="button" className="ndx-discord-button" onClick={onCopy} disabled={!result.text}>Copy output</button><button type="button" className="ndx-discord-button ndx-discord-muted" onClick={onDownload}>Download</button></div>;
}

function Field({ label, hint = "", children, wide = false }) {
  return <label className={`ndx-a-field${wide ? " is-wide" : ""}`}><span>{label}</span>{hint && <small>{hint}</small>}{children}</label>;
}

function SelectField({ label, value, options, onChange, hint = "" }) {
  return <Field label={label} hint={hint}><select value={value} onChange={event => onChange(event.target.value)}>{options.map(([optionValue, title]) => <option value={optionValue} key={optionValue}>{title}</option>)}</select></Field>;
}

function TextField({ label, value, onChange, placeholder = "", type = "text", hint = "", min, max, step }) {
  return <Field label={label} hint={hint}><input type={type} value={value} onChange={event => onChange(type === "number" ? event.target.value : event.target.value)} placeholder={placeholder} min={min} max={max} step={step} /></Field>;
}

function TextAreaField({ label, value, onChange, placeholder = "", rows = 7, hint = "", wide = false, mono = false }) {
  return <Field label={label} hint={hint} wide={wide}><textarea className={mono ? "is-mono" : ""} value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} rows={rows} spellCheck={!mono} /></Field>;
}

function PermissionMatrix({ values, onChange }) {
  const updateState = (setName, roleIndex, key, state) => {
    const next = { ...values };
    if (setName === "base") next.base = { ...values.base, [key]: state === "allow" };
    else if (setName === "everyone") next.everyone = { ...values.everyone, [key]: state };
    else next.roles = values.roles.map((role, index) => index === roleIndex ? { ...role, [key]: state } : role);
    onChange(next);
  };
  return <div className="ndx-a-table-wrap"><table className="ndx-a-permission-table"><thead><tr><th>Permission</th><th>Guild base</th><th>@everyone</th>{values.roleNames.map((name, index) => <th key={index}><input aria-label={`Role ${index + 1} name`} value={name} onChange={event => onChange({ ...values, roleNames: values.roleNames.map((item, roleIndex) => roleIndex === index ? event.target.value : item) })} /></th>)}</tr></thead><tbody>{DISCORD_PERMISSION_KEYS.map(key => <tr key={key}><th>{key.replaceAll("_", " ")}</th><td><select value={values.base[key] ? "allow" : "deny"} onChange={event => updateState("base", 0, key, event.target.value)}><option value="allow">Allow</option><option value="deny">Deny</option></select></td><td><select value={values.everyone[key] || "inherit"} onChange={event => updateState("everyone", 0, key, event.target.value)}><option value="inherit">Inherit</option><option value="allow">Allow</option><option value="deny">Deny</option></select></td>{values.roles.map((role, index) => <td key={index}><select aria-label={`${values.roleNames[index]} ${key}`} value={role[key] || "inherit"} onChange={event => updateState("role", index, key, event.target.value)}><option value="inherit">Inherit</option><option value="allow">Allow</option><option value="deny">Deny</option></select></td>)}</tr>)}</tbody></table></div>;
}

export default function NishDiscordAdvancedTool({ tool }) {
  const [values, setValues] = useState(() => ({ ...(ADVANCED_DEFAULTS[tool.slug] || EMPTY_STATE) }));
  const [file, setFile] = useState(null);
  const [fileUrl, setFileUrl] = useState("");
  const [resultUrl, setResultUrl] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [queueLog, setQueueLog] = useState([]);
  const [mobileTab, setMobileTab] = useState("input");
  const abortRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!file) { setFileUrl(""); return undefined; }
    const url = URL.createObjectURL(file);
    setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    if (!result?.blob) { setResultUrl(""); return undefined; }
    const url = URL.createObjectURL(result.blob);
    setResultUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result?.blob]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const setValue = (key, value) => setValues(current => ({ ...current, [key]: value }));
  const runSafely = async callback => {
    setError(""); setNotice(""); setResult(null);
    try { await callback(); }
    catch (reason) { setError(reason?.message || "Check the input and try again."); }
  };
  const setTextResult = (text, filename = `${tool.slug}.txt`, type = "text/plain;charset=utf-8", extra = {}) => {
    const output = { text: String(text ?? ""), filename, mediaType: type, ...extra };
    setResult(output);
    setError("");
    setNotice("Created and checked in this browser. Review the output before using it.");
    setMobileTab("preview");
  };
  const setJsonResult = (payload, filename = `${tool.slug}.json`, extra = {}) => setTextResult(JSON.stringify(payload, null, 2), filename, "application/json;charset=utf-8", extra);

  async function sendWebhookQueue() {
    if (busy) return;
    let endpoint;
    let messages;
    let delayMs;
    try {
      endpoint = buildDiscordWebhookEndpoint(normalizeDiscordWebhookUrl(values.webhookUrl), { operation: "send-message", wait: true });
      messages = parseQueuePayloads(values.queueJson);
      delayMs = Math.max(1000, Math.min(60_000, Number(values.delayMs) || 3000));
    } catch (reason) { setError(reason.message); return; }
    if (!window.confirm(`Send ${messages.length} queued message${messages.length === 1 ? "" : "s"} directly to Discord?`)) return;
    const controller = new AbortController();
    abortRef.current?.abort(); abortRef.current = controller;
    setBusy(true); setError(""); setNotice("Queue is running in this browser. It stops on the first HTTP error or rate limit."); setQueueLog([]); setResult(null);
    const outcomes = [];
    try {
      for (let index = 0; index < messages.length; index++) {
        if (controller.signal.aborted) break;
        try {
          const response = await fetch(endpoint, { method: "POST", mode: "cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(messages[index]), signal: controller.signal });
          const responseBody = await response.text();
          const detail = { index: index + 1, status: response.status, ok: response.ok, response: responseBody.slice(0, 500), message: response.ok ? "Sent" : `HTTP ${response.status}` };
          outcomes.push(detail); setQueueLog([...outcomes]);
          if (!response.ok) throw Object.assign(new Error(response.status === 429 ? "Discord rate-limited the queue. Wait before retrying." : `Discord returned HTTP ${response.status}; the remaining queue was stopped.`), { status: response.status });
        } catch (reason) {
          if (reason?.name === "AbortError") throw reason;
          if (!outcomes.at(-1) || outcomes.at(-1).index !== index + 1) { outcomes.push({ index: index + 1, ok: false, message: reason?.message || "Request failed" }); setQueueLog([...outcomes]); }
          throw reason;
        }
        if (index < messages.length - 1) await wait(delayMs, controller.signal);
      }
      setTextResult(JSON.stringify({ sent: outcomes.filter(item => item.ok).length, total: messages.length, results: outcomes }, null, 2), "discord-webhook-queue-results.json", "application/json;charset=utf-8");
      setNotice(`Queue complete: ${outcomes.filter(item => item.ok).length}/${messages.length} sent. Requests went directly from this browser to Discord.`);
    } catch (reason) {
      setError(reason?.message || "Queue stopped.");
      setResult({ text: JSON.stringify({ completed: outcomes.length, total: messages.length, results: outcomes }, null, 2), filename: "discord-webhook-queue-results.json", mediaType: "application/json;charset=utf-8" });
    } finally { setBusy(false); if (abortRef.current === controller) abortRef.current = null; }
  }

  async function sendWebhookEdits() {
    if (busy) return;
    let normalized;
    let ids;
    let payload;
    let delayMs;
    try {
      normalized = normalizeDiscordWebhookUrl(values.webhookUrl);
      ids = parseMessageIds(values.messageIds);
      if (values.operation === "edit") payload = safeMessagePayload(JSON.parse(values.editJson));
      delayMs = Math.max(1000, Math.min(60_000, Number(values.delayMs) || 3000));
    } catch (reason) { setError(reason.message || "Check the IDs and payload JSON."); return; }
    const operation = values.operation === "edit" ? "edit-message" : "delete-message";
    if (!window.confirm(`${values.operation === "edit" ? "Edit" : "Delete"} ${ids.length} webhook message${ids.length === 1 ? "" : "s"} directly through Discord?`)) return;
    const controller = new AbortController(); abortRef.current?.abort(); abortRef.current = controller;
    setBusy(true); setError(""); setQueueLog([]); setResult(null);
    const outcomes = [];
    try {
      for (let index = 0; index < ids.length; index++) {
        const endpoint = buildDiscordWebhookEndpoint(normalized, { operation, messageId: ids[index] });
        const response = await fetch(endpoint, { method: values.operation === "edit" ? "PATCH" : "DELETE", mode: "cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", headers: payload ? { Accept: "application/json", "Content-Type": "application/json" } : { Accept: "application/json" }, ...(payload ? { body: JSON.stringify(payload) } : {}), signal: controller.signal });
        const body = await response.text();
        outcomes.push({ id: ids[index], status: response.status, ok: response.ok, message: response.ok ? "Complete" : `HTTP ${response.status}`, response: body.slice(0, 350) });
        setQueueLog([...outcomes]);
        if (!response.ok) throw new Error(response.status === 429 ? "Discord rate-limited the operation; remaining messages were not processed." : `Discord returned HTTP ${response.status}; remaining messages were not processed.`);
        if (index < ids.length - 1) await wait(delayMs, controller.signal);
      }
      setTextResult(JSON.stringify({ total: outcomes.length, results: outcomes }, null, 2), "discord-webhook-cleaner-results.json", "application/json;charset=utf-8");
      setNotice(`Completed ${outcomes.length} request${outcomes.length === 1 ? "" : "s"}. Requests went directly to Discord.`);
    } catch (reason) {
      setError(reason?.message || "The batch stopped.");
      setResult({ text: JSON.stringify({ completed: outcomes.length, requested: ids.length, results: outcomes }, null, 2), filename: "discord-webhook-cleaner-results.json", mediaType: "application/json;charset=utf-8" });
    } finally { setBusy(false); if (abortRef.current === controller) abortRef.current = null; }
  }

  async function buildEmojiGrid() {
    const bitmap = await extractImageFromFile(file);
    try {
      const columns = Math.max(1, Math.min(8, Math.round(Number(values.columns) || 1)));
      const rows = Math.max(1, Math.min(8, Math.round(Number(values.rows) || 1)));
      if (columns * rows > 64) throw new Error("The grid is limited to 64 tiles.");
      const archive = {};
      const tileSizes = [];
      for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
        const canvas = document.createElement("canvas"); canvas.width = 128; canvas.height = 128;
        const context = canvas.getContext("2d");
        context.imageSmoothingQuality = "high";
        context.drawImage(bitmap, column * bitmap.width / columns, row * bitmap.height / rows, bitmap.width / columns, bitmap.height / rows, 0, 0, 128, 128);
        const blob = await canvasBlob(canvas);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const fileName = `tile-${String(row + 1).padStart(2, "0")}-${String(column + 1).padStart(2, "0")}.png`;
        archive[fileName] = bytes;
        tileSizes.push({ fileName, bytes: blob.size, under256KB: blob.size <= 256 * 1024 });
      }
      const zipped = zipSync(archive, { level: 6 });
      const blob = new Blob([zipped], { type: "application/zip" });
      const summary = `Created ${tileSizes.length} local 128×128 PNG tiles.\nTiles over 256 KiB: ${tileSizes.filter(item => !item.under256KB).length}\nZIP size: ${blob.size.toLocaleString()} bytes.\n\n${tileSizes.map(item => `${item.fileName}: ${item.bytes.toLocaleString()} bytes${item.under256KB ? "" : " — over limit"}`).join("\n")}`;
      setTextResult(summary, "discord-emoji-grid.zip", "application/zip", { blob, preview: tileSizes });
    } finally { bitmap.close?.(); }
  }

  async function createTransparentAvatar() {
    const canvas = document.createElement("canvas"); canvas.width = 1; canvas.height = 1;
    const blob = await canvasBlob(canvas);
    setTextResult("Created a transparent 1×1 PNG locally.\nNo image was uploaded or stored.", "transparent-1x1-avatar.png", "image/png", { blob });
  }

  async function runTool() {
    await runSafely(async () => {
      switch (tool.slug) {
        case "discohook-converter": {
          const normalized = normalizeDiscohookPayload(values.source);
          if (values.target === "json") setJsonResult(normalized, "discord-message-payload.json");
          else {
            const code = makeEmbedCode(normalized.messages.flatMap(message => message.embeds || []), values.target);
            setTextResult(code, `discohook-converted.${values.target === "discord-py" ? "py" : values.target === "discord-js-v14" ? "js" : "txt"}`);
          }
          return;
        }
        case "embed-to-code": {
          const embeds = normalizeEmbedInput(values.source);
          setTextResult(makeEmbedCode(embeds, values.target), `discord-embed.${values.target === "discord-py" ? "py" : values.target === "discord-js-v14" ? "js" : "txt"}`);
          return;
        }
        case "slash-command-builder": {
          const name = String(values.name || "").trim().toLowerCase();
          const description = String(values.description || "").trim();
          if (!/^[\w-]{1,32}$/.test(name)) throw new Error("Command names must contain 1–32 letters, numbers, underscores, or hyphens.");
          if (!description || description.length > 100) throw new Error("Command descriptions must contain 1–100 characters.");
          const options = JSON.parse(values.optionsJson || "[]");
          if (!Array.isArray(options) || options.length > 25) throw new Error("Options must be a JSON array with at most 25 entries.");
          const command = { name, description, type: 1, options };
          if (String(values.permissions).trim()) {
            if (!/^\d+$/.test(String(values.permissions).trim())) throw new Error("Default member permissions must be an unsigned decimal bitfield.");
            command.default_member_permissions = String(values.permissions).trim();
          }
          const body = JSON.stringify(command, null, 2);
          const id = String(values.applicationId || "APPLICATION_ID").trim();
          if (!/^\d{17,20}$/.test(id) && id !== "APPLICATION_ID") throw new Error("Application ID must be a 17–20 digit Discord ID.");
          const curl = `curl --request POST \\\n  --url ${JSON.stringify(`https://discord.com/api/v10/applications/${id}/commands`)} \\\n  --header 'Authorization: Bot $DISCORD_BOT_TOKEN' \\\n  --header 'Content-Type: application/json' \\\n  --data '${body.replaceAll("'", "'\\''")}'`;
          setTextResult(`${body}\n\n# Registration cURL template (provide the token in your secure shell environment)\n${curl}`, "discord-slash-command-registration.txt");
          return;
        }
        case "button-select-builder": {
          const labels = String(values.labels || "").split(/\r?\n/).map(value => value.trim()).filter(Boolean);
          const ids = String(values.customIds || "").split(/\r?\n/).map(value => value.trim());
          let components;
          if (values.mode === "buttons") {
            if (!labels.length || labels.length > 5) throw new Error("A Discord action row supports 1–5 buttons.");
            components = labels.map((label, index) => {
              const style = Number(values.style);
              if (!Number.isInteger(style) || style < 1 || style > 5) throw new Error("Choose a valid button style.");
              const button = { type: 2, style, label: label.slice(0, 80) };
              if (style === 5) {
                const url = new URL(values.url);
                if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Link buttons require an HTTP or HTTPS URL.");
                button.url = url.href;
              } else {
                button.custom_id = (ids[index] || `button_${index + 1}`).slice(0, 100);
                if (!/^[\w:-]+$/.test(button.custom_id)) throw new Error("Button custom IDs can use letters, numbers, underscores, colons, and hyphens.");
              }
              return button;
            });
          } else {
            const type = ({ string: 3, user: 5, role: 6, channel: 8 })[values.mode];
            if (!type) throw new Error("Choose a supported select menu type.");
            const menu = { type, custom_id: (ids[0] || "select_menu").slice(0, 100), placeholder: String(values.placeholder || "Choose an option").slice(0, 150), min_values: 1, max_values: 1 };
            if (values.mode === "string") {
              const options = JSON.parse(values.optionsJson || "[]");
              if (!Array.isArray(options) || options.length < 1 || options.length > 25) throw new Error("String select menus need 1–25 options.");
              menu.options = options.map((option, index) => ({ label: String(option.label || `Option ${index + 1}`).slice(0, 100), value: String(option.value || `option_${index + 1}`).slice(0, 100), ...(option.description ? { description: String(option.description).slice(0, 100) } : {}) }));
            }
            components = [menu];
          }
          setJsonResult({ components: [{ type: 1, components }] }, "discord-components.json");
          return;
        }
        case "modal-builder": {
          const title = String(values.title || "").trim();
          const customId = String(values.customId || "").trim();
          const fields = JSON.parse(values.fieldsJson || "[]");
          if (!title || title.length > 45 || !/^[\w:-]{1,100}$/.test(customId)) throw new Error("Modal title is 1–45 characters and custom ID is 1–100 safe characters.");
          if (!Array.isArray(fields) || fields.length < 1 || fields.length > 5) throw new Error("A modal must contain 1–5 text inputs.");
          const components = fields.map((field, index) => {
            const label = String(field.label || "").trim();
            const fieldId = String(field.custom_id || `field_${index + 1}`).trim();
            if (!label || label.length > 45 || !/^[\w:-]{1,100}$/.test(fieldId)) throw new Error(`Text input ${index + 1} needs a valid label and custom ID.`);
            const style = field.style === "paragraph" || field.style === 2 ? 2 : 1;
            const min = Math.max(0, Math.min(4000, Number(field.min_length) || 0));
            const max = Math.max(1, Math.min(4000, Number(field.max_length) || 4000));
            if (min > max) throw new Error(`Text input ${index + 1} minimum exceeds its maximum.`);
            return { type: 1, components: [{ type: 4, custom_id: fieldId, style, label, ...(field.placeholder ? { placeholder: String(field.placeholder).slice(0, 100) } : {}), min_length: min, max_length: max, required: field.required !== false }] };
          });
          setJsonResult({ type: 9, data: { custom_id: customId, title, components } }, "discord-modal.json");
          return;
        }
        case "color-decimal-converter": {
          const color = parseDiscordColor(values.color);
          setJsonResult({ ...color, cssRgb: `rgb(${color.red}, ${color.green}, ${color.blue})`, discordEmbedColor: color.decimal }, "discord-color.json");
          return;
        }
        case "role-color-previewer": {
          const color = parseDiscordColor(values.color);
          const contrast = Object.fromEntries(COLOR_SURFACES.map(([name, surface]) => [name, { text: contrastRatio(color.hex, surface).toFixed(2), white: contrastRatio("#FFFFFF", surface).toFixed(2) }]));
          setJsonResult({ ...color, contrast, note: "Theme surfaces are representative preview values; client colors can change." }, "discord-role-color-report.json");
          return;
        }
        case "invisible-name-avatar": {
          if (!values.sample) throw new Error("Choose a Unicode blank-character sample.");
          await createTransparentAvatar();
          setResult(current => ({ ...current, text: `Invisible name sample: ${values.sample}\nCode points: ${[...values.sample].map(char => `U+${char.codePointAt(0).toString(16).toUpperCase()}`).join(" ")}\n\nThe blank character may be rejected or displayed differently by Discord.\nA transparent 1×1 PNG avatar is included in the download.`, copyText: values.sample }));
          return;
        }
        case "symbol-fancy-text": {
          const text = String(values.text || "").trim();
          if (!text) throw new Error("Enter text to format.");
          let output = text;
          if (values.style === "smallCaps") output = [...text].map(char => SYMBOL_TRANSFORMS.smallCaps[char.toLowerCase()] || char).join("");
          else if (values.style === "superscript") output = [...text].map(char => SYMBOL_TRANSFORMS.superscript[char.toLowerCase()] || char).join("");
          else if (values.style === "brackets") output = `『 ${text} 』`;
          else if (values.style === "divider") output = `│・${text}`;
          else if (values.style === "doubleDivider") output = `╭・${text}・╮`;
          else output = `✦ ── ${text} ── ✦`;
          setTextResult(output, "discord-decorative-text.txt");
          return;
        }
        case "rules-generator": {
          const rules = String(values.rulesText || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
          if (!rules.length || rules.length > 25) throw new Error("Enter between 1 and 25 rules.");
          if (rules.some(rule => rule.length > 1024)) throw new Error("Each rule is limited to 1,024 characters.");
          setJsonResult({ embeds: [{ title: `${String(values.serverName || "Community").slice(0, 200)} · Server Rules`, description: rules.map((rule, index) => `**${index + 1}.** ${rule}`).join("\n"), color: 0x5865f2, footer: { text: "Please follow Discord's Terms and Community Guidelines." } }], allowed_mentions: { parse: [] } }, "discord-server-rules-embed.json");
          return;
        }
        case "welcome-card-maker": {
          const card = await createWelcomeCard({ title: values.title, member: values.member, subtitle: values.subtitle, accent: values.accent });
          setTextResult(`Generated a ${card.width} × ${card.height} PNG welcome card locally.`, "discord-welcome-card.png", "image/png", { blob: card.blob, width: card.width, height: card.height });
          return;
        }
        case "nitro-boost-calculator": {
          const boosts = Math.max(0, Math.round(Number(values.boosts) || 0));
          const level = [...BOOST_LEVELS].reverse().find(item => boosts >= item.boosts) || BOOST_LEVELS[0];
          const next = BOOST_LEVELS.find(item => item.boosts > boosts);
          setJsonResult({ boosts, currentLevel: level.level, currentLabel: level.label, perks: level.perks, nextLevel: next ? { level: next.level, boostsNeeded: next.boosts - boosts, threshold: next.boosts } : null, thresholds: BOOST_LEVELS.slice(1), note: "Perks and upload limits can change; verify current server entitlements in Discord." }, "discord-boost-calculator.json");
          return;
        }
        case "guild-feature-flags": {
          if (values.type === "guild") {
            const features = [...new Set(String(values.features || "").split(/[\s,]+/).map(value => value.trim().toUpperCase()).filter(Boolean))];
            setJsonResult({ kind: "guild.features", features, note: "Guild features are strings, not a numeric bitfield." }, "discord-guild-features.json");
          } else setJsonResult(decodeDiscordFlags(values.flags, values.type), "discord-flags.json");
          return;
        }
        case "bot-status-previewer": {
          setJsonResult({ botName: String(values.botName || "Bot").slice(0, 32), activity: values.activity, activityText: String(values.activityText || "").slice(0, 128), status: values.status }, "discord-bot-presence-preview.json");
          return;
        }
        case "channel-permission-matrix": {
          const result = calculateChannelPermissions(values);
          setJsonResult(result, "discord-channel-permission-matrix.json");
          return;
        }
        case "slowmode-calculator": {
          setJsonResult(calculateSlowmode(values), "discord-slowmode.json");
          return;
        }
        case "emoji-splitter": {
          await buildEmojiGrid();
          return;
        }
        case "sticker-apng-checker": {
          if (!file) throw new Error("Choose a local PNG, APNG, GIF, or WebP file.");
          if (file.size > 25 * 1024 * 1024) throw new Error("File is too large for a safe local inspection (25 MB maximum).");
          const bytes = new Uint8Array(await file.arrayBuffer());
          const report = inspectDiscordImageFile(file.name, file.type, file.size, bytes);
          setJsonResult(report, "discord-sticker-file-report.json");
          return;
        }
        case "avatar-decoration-previewer": {
          if (file && !file.type.startsWith("image/")) throw new Error("Choose a local avatar image.");
          setJsonResult({ avatar: file?.name || "Sample avatar", ring: values.ring, thickness: Number(values.thickness), status: values.status, theme: values.theme, localOnly: true }, "discord-avatar-preview-settings.json");
          return;
        }
        case "mention-syntax-helper": {
          setTextResult(formatDiscordMention(values), "discord-mention.txt");
          return;
        }
        case "audit-log-guide": {
          const matches = searchDiscordErrors(values.query);
          setJsonResult({ results: matches, note: "Curated reference only; Discord's current response and documentation are authoritative." }, "discord-api-error-reference.json");
          return;
        }
        case "automod-regex-builder": {
          const pattern = buildAutoModPattern(values);
          const tests = testAutoModPattern(pattern, values.samples);
          setJsonResult({ pattern, engine: "JavaScript RegExp for local examples", rustCompatibility: "Patterns are kept in a common subset; verify in Discord's Rust regex engine.", testMatches: tests.matches, truncated: tests.truncated }, "discord-automod-regex.json");
          return;
        }
        case "webhook-security-auditor": {
          const report = auditWebhookPayload(values.payload);
          setJsonResult(report, "discord-webhook-safety-report.json");
          return;
        }
        case "changelog-formatter": {
          const sections = ["added", "changed", "fixed", "removed"].map(key => ({ key, title: key[0].toUpperCase() + key.slice(1), items: String(values[key] || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean) })).filter(item => item.items.length);
          if (!sections.length) throw new Error("Add at least one changelog item.");
          const markdown = `# ${String(values.version || "Update").trim()}\n\n${sections.map(section => `## ${section.title}\n${section.items.map(item => `- ${item}`).join("\n")}`).join("\n\n")}`;
          const embed = { embeds: [{ title: `Update ${String(values.version || "").trim()}`.slice(0, 256), description: sections.map(section => `**${section.title}**\n${section.items.map(item => `• ${item}`).join("\n")}`).join("\n\n").slice(0, 4096), color: 0x5865f2 }], allowed_mentions: { parse: [] } };
          setTextResult(`${markdown}\n\n--- EMBED JSON ---\n${JSON.stringify(embed, null, 2)}`, "discord-changelog.md");
          return;
        }
        case "giveaway-winner-picker": {
          const participants = dedupeParticipants(values.participants);
          const draw = drawGiveawayWinners(participants, values.winners);
          const embed = { title: "🎉 Giveaway winners", description: draw.winners.map((name, index) => `**${index + 1}.** ${name}`).join("\n"), color: 0x57f287 };
          setJsonResult({ entrants: participants.length, winners: draw.winners, announcement: { content: "Congratulations!", embeds: [embed], allowed_mentions: { parse: [] } }, drawMethod: "Web Crypto getRandomValues; without replacement" }, "discord-giveaway-winners.json");
          return;
        }
        case "tournament-bracket-embed": {
          const bracket = buildTournamentBracket(values.teams);
          const markdown = bracket.rounds.map(round => `**${round.name}**\n${round.matches.map(match => `${match.match}. ${match.teamA} vs ${match.teamB}`).join("\n")}`).join("\n\n");
          const code = `\`\`\`\n${bracket.rounds[0].matches.map(match => `${match.teamA.padEnd(24)} ── ${match.teamB}`).join("\n")}\n\`\`\``;
          setTextResult(`${markdown}\n\n${code}`, "discord-tournament-bracket.txt");
          return;
        }
        case "bot-hosting-estimator": {
          setJsonResult(estimateBotHosting(values), "discord-bot-hosting-estimate.json");
          return;
        }
        case "discord-link-cleaner": {
          const links = parseDiscordLinks(values.links);
          setJsonResult({ parsedCount: links.length, links }, "discord-link-analysis.json");
          return;
        }
        default: throw new Error("This tool is not registered in the browser processor.");
      }
    });
  }

  async function sendRulesWebhook() {
    if (busy) return;
    let endpoint;
    let payload;
    try {
      endpoint = buildDiscordWebhookEndpoint(normalizeDiscordWebhookUrl(values.webhookUrl), { operation: "send-message", wait: true });
      const rules = String(values.rulesText || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      if (!rules.length || rules.length > 25 || rules.some(rule => rule.length > 1024)) throw new Error("Review the rule list; add 1–25 rules, each under 1,024 characters.");
      payload = { embeds: [{ title: `${String(values.serverName || "Community").slice(0, 200)} · Server Rules`, description: rules.map((rule, index) => `**${index + 1}.** ${rule}`).join("\n"), color: 0x5865f2 }], allowed_mentions: { parse: [] } };
      const validation = validateDiscordMessagePayload(payload);
      if (validation) throw new Error(validation);
    } catch (reason) { setError(reason.message || "Check the webhook URL and rules."); return; }
    if (!window.confirm("Send this rules embed directly to Discord using the provided webhook?")) return;
    setBusy(true); setError(""); setNotice("Sending directly from this browser to Discord…");
    try {
      const response = await fetch(endpoint, { method: "POST", mode: "cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const text = await response.text();
      if (!response.ok) throw new Error(`Discord returned HTTP ${response.status}. ${text.slice(0, 180)}`);
      setTextResult(text || "Discord accepted the rules embed.", "discord-rules-send-result.txt");
      setNotice("Rules sent directly to Discord. Nothing passed through a Nish server.");
    } catch (reason) { setError(reason instanceof TypeError ? "The browser may have blocked the direct Discord request through CORS." : reason?.message || "Could not send the rules embed."); }
    finally { setBusy(false); }
  }

  async function copyOutput(value = result?.text) {
    if (!value) { setError("Create an output first."); return; }
    try { await navigator.clipboard.writeText(String(value)); setError(""); setNotice("Copied to the clipboard."); }
    catch { setError("Clipboard access is unavailable. Select the result and copy it manually."); }
  }
  function downloadOutput() {
    if (!result) { setError("Create an output first."); return; }
    const blob = result.blob || textBlob(result.text || "", result.mediaType);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = result.filename || `${tool.slug}.txt`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function loadSample() {
    setValues({ ...(ADVANCED_DEFAULTS[tool.slug] || EMPTY_STATE) }); setFile(null); setResult(null); setError(""); setNotice("Safe sample loaded. Review it before generating or sending anything."); setQueueLog([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }
  function clear() {
    setValues({ ...(ADVANCED_DEFAULTS[tool.slug] || EMPTY_STATE) }); setFile(null); setResult(null); setError(""); setNotice("Form reset to its safe sample; no data was sent or saved."); setQueueLog([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }
  function setLocalFile(event) {
    const nextFile = event.target.files?.[0] || null;
    setFile(nextFile);
    if (tool.slug === "sticker-apng-checker") setValue("fileName", nextFile?.name || "");
    setResult(null); setError(""); setNotice(nextFile ? `Selected ${nextFile.name}. This file stays in this tab.` : "");
  }

  const currentColor = useMemo(() => {
    try { return parseDiscordColor(values.color || values.accent || values.ring || "#5865F2"); }
    catch { return null; }
  }, [values.color, values.accent, values.ring]);
  const filteredErrors = useMemo(() => searchDiscordErrors(values.query), [values.query]);
  const regexPreview = useMemo(() => {
    try { return buildAutoModPattern(values); } catch { return ""; }
  }, [values.preset, values.words, values.customPattern]);
  const dedupedEntries = useMemo(() => dedupeParticipants(values.participants), [values.participants]);
  const bracketPreview = useMemo(() => { try { return buildTournamentBracket(values.teams); } catch { return null; } }, [values.teams]);
  const permissionPreview = useMemo(() => calculateChannelPermissions(values), [values]);
  const hostPreview = useMemo(() => { try { return estimateBotHosting(values); } catch { return null; } }, [values]);
  const slowmodePreview = useMemo(() => { try { return calculateSlowmode(values); } catch { return null; } }, [values]);
  const fileLimitPreview = useMemo(() => values.fileName ? `${values.fileName}` : "No file selected", [values.fileName]);

  const inputFields = (() => {
    switch (tool.slug) {
      case "webhook-batch-sender": return <>
        <TextField label="Discord webhook URL" value={values.webhookUrl} onChange={value => setValue("webhookUrl", value)} type="password" hint="Token stays in component memory; no localStorage or Nish API." placeholder="https://discord.com/api/webhooks/…" />
        <TextAreaField label="Message queue · JSON" value={values.queueJson} onChange={value => setValue("queueJson", value)} hint="Paste a JSON array, or one complete JSON object per line. Up to 100 messages." mono rows={10} wide />
        <TextField label="Delay between messages (ms)" type="number" min={1000} max={60000} step={500} value={values.delayMs} onChange={value => setValue("delayMs", value)} hint="Clamped to 1,000–60,000 ms. Discord rate limits still apply." />
      </>;
      case "webhook-cleaner": return <>
        <TextField label="Discord webhook URL" value={values.webhookUrl} onChange={value => setValue("webhookUrl", value)} type="password" hint="Requests go directly to Discord." placeholder="https://discord.com/api/webhooks/…" />
        <SelectField label="Operation" value={values.operation} onChange={value => setValue("operation", value)} options={[["delete", "Delete selected messages"], ["edit", "Edit selected messages"]]} />
        <TextAreaField label="Message IDs" value={values.messageIds} onChange={value => setValue("messageIds", value)} hint="One ID per line, comma- or space-separated. Duplicate IDs are removed." rows={5} />
        {values.operation === "edit" && <TextAreaField label="Replacement message JSON" value={values.editJson} onChange={value => setValue("editJson", value)} hint="Message content, embeds, attachments, and allowed_mentions." mono rows={7} wide />}
        <TextField label="Delay between requests (ms)" type="number" min={1000} max={60000} step={500} value={values.delayMs} onChange={value => setValue("delayMs", value)} hint="The batch stops on the first failed request." />
      </>;
      case "discohook-converter": return <>
        <TextAreaField label="Discohook JSON or share URL" value={values.source} onChange={value => setValue("source", value)} hint="Supports raw JSON, base64 JSON, or discohook.org URLs with a data/payload parameter. No URL is fetched." mono rows={9} wide />
        <SelectField label="Output format" value={values.target} onChange={value => setValue("target", value)} options={[["json", "Discord message JSON"], ["discord-js-v14", "Discord.js v14 starter"], ["discord-py", "discord.py starter"]]} />
      </>;
      case "embed-to-code": return <>
        <TextAreaField label="Embed JSON" value={values.source} onChange={value => setValue("source", value)} hint="Paste one embed object, an array, or { embeds: [...] }." mono rows={10} wide />
        <SelectField label="Target library" value={values.target} onChange={value => setValue("target", value)} options={[["discord-js-v14", "Discord.js v14"], ["discord-py", "discord.py"], ["eris", "Eris"], ["jda", "JDA 5"], ["discordgo", "Go discordgo"]]} />
      </>;
      case "slash-command-builder": return <>
        <div className="ndx-a-fields-two"><TextField label="Command name" value={values.name} onChange={value => setValue("name", value)} hint="1–32 lowercase letters, numbers, _ or -." /><TextField label="Description" value={values.description} onChange={value => setValue("description", value)} hint="Up to 100 characters." /></div>
        <div className="ndx-a-fields-two"><TextField label="Application ID" value={values.applicationId} onChange={value => setValue("applicationId", value)} hint="Optional; placeholder used if empty." /><TextField label="Default member permissions" value={values.permissions} onChange={value => setValue("permissions", value)} hint="Optional decimal bitfield." /></div>
        <TextAreaField label="Options / subcommands JSON" value={values.optionsJson} onChange={value => setValue("optionsJson", value)} hint="Use Discord application command option objects. This builder validates JSON and item count." mono rows={9} wide />
      </>;
      case "button-select-builder": return <>
        <SelectField label="Component type" value={values.mode} onChange={value => setValue("mode", value)} options={[["buttons", "Buttons"], ["string", "String select"], ["user", "User select"], ["role", "Role select"], ["channel", "Channel select"]]} />
        {values.mode === "buttons" ? <>
          <TextAreaField label="Button labels" value={values.labels} onChange={value => setValue("labels", value)} hint="One per line; one action row supports up to five buttons." rows={4} />
          <TextAreaField label="Custom IDs" value={values.customIds} onChange={value => setValue("customIds", value)} hint="One per line; link buttons ignore custom IDs." rows={4} />
          <div className="ndx-a-fields-two"><SelectField label="Button style" value={values.style} onChange={value => setValue("style", value)} options={[["1", "Primary"], ["2", "Secondary"], ["3", "Success"], ["4", "Danger"], ["5", "Link"]]} /><TextField label="Link-button URL" value={values.url} onChange={value => setValue("url", value)} hint="Only used for Link style." /></div>
        </> : <>
          <TextField label="Custom ID" value={values.customIds.split("\n")[0] || ""} onChange={value => setValue("customIds", value)} />
          <TextField label="Placeholder" value={values.placeholder} onChange={value => setValue("placeholder", value)} />
          {values.mode === "string" && <TextAreaField label="String options JSON" value={values.optionsJson} onChange={value => setValue("optionsJson", value)} mono rows={5} wide />}
        </>}
      </>;
      case "modal-builder": return <>
        <div className="ndx-a-fields-two"><TextField label="Modal title" value={values.title} onChange={value => setValue("title", value)} hint="1–45 characters." /><TextField label="Modal custom ID" value={values.customId} onChange={value => setValue("customId", value)} /></div>
        <TextAreaField label="Text input fields JSON" value={values.fieldsJson} onChange={value => setValue("fieldsJson", value)} hint="Array of { label, custom_id, style: short|paragraph, placeholder?, min_length?, max_length?, required? }. Up to five fields." mono rows={9} wide />
      </>;
      case "color-decimal-converter": return <TextField label="Color value" value={values.color} onChange={value => setValue("color", value)} hint="HEX, RGB, or HSL. Example: #5865F2, rgb(88,101,242), hsl(235,85%,65%)." placeholder="#5865F2" />;
      case "role-color-previewer": return <>
        <TextField label="Role name" value={values.label} onChange={value => setValue("label", value)} />
        <TextField label="Role color" value={values.color} onChange={value => setValue("color", value)} hint="Enter a HEX, RGB, or HSL value." />
      </>;
      case "invisible-name-avatar": return <>
        <SelectField label="Blank Unicode sample" value={values.sample} onChange={value => setValue("sample", value)} options={[["\u3164", "Hangul filler · U+3164"], ["\u2800", "Braille blank · U+2800"], ["\u200B", "Zero-width space · U+200B"]]} hint="Characters may be normalized or rejected by Discord." />
        <TextAreaField label="Compatibility note" value={values.note} onChange={value => setValue("note", value)} rows={3} />
      </>;
      case "symbol-fancy-text": return <>
        <TextField label="Text" value={values.text} onChange={value => setValue("text", value)} />
        <SelectField label="Decoration" value={values.style} onChange={value => setValue("style", value)} options={[["divider", "│・ prefix"], ["doubleDivider", "╭・text・╮"], ["smallCaps", "Unicode small caps"], ["superscript", "Superscript characters"], ["brackets", "Decorative brackets"], ["stars", "Star divider"]]} />
      </>;
      case "rules-generator": return <>
        <div className="ndx-a-fields-two"><SelectField label="Starter template" value={values.template} onChange={value => { const next = { ...values, template: value, rulesText: RULE_TEMPLATES[value].join("\n") }; setValues(next); }} options={[["community", "General community"], ["gaming", "Gaming"], ["trading", "Trading"], ["allAges", "All-ages" ]]} /><TextField label="Server or community name" value={values.serverName} onChange={value => setValue("serverName", value)} /></div>
        <TextAreaField label="Rules · one per line" value={values.rulesText} onChange={value => setValue("rulesText", value)} hint="Up to 25 lines; each becomes an embed field line." rows={8} wide />
        <TextField label="Optional webhook URL for direct send" value={values.webhookUrl} onChange={value => setValue("webhookUrl", value)} type="password" hint="Never stored; sent directly to Discord only after confirmation." />
      </>;
      case "welcome-card-maker": return <>
        <div className="ndx-a-fields-two"><TextField label="Card heading" value={values.title} onChange={value => setValue("title", value)} /><TextField label="Member or server name" value={values.member} onChange={value => setValue("member", value)} /></div>
        <TextField label="Subtitle" value={values.subtitle} onChange={value => setValue("subtitle", value)} />
        <TextField label="Accent color" value={values.accent} onChange={value => setValue("accent", value)} hint="HEX, RGB, or HSL color." />
      </>;
      case "nitro-boost-calculator": return <>
        <TextField label="Current server boosts" type="number" min={0} max={100000} value={values.boosts} onChange={value => setValue("boosts", value)} />
        <p className="ndx-a-note">Common boost-level thresholds: Level 1 at 2 boosts, Level 2 at 7, and Level 3 at 14. Perks can change; verify them in Discord server settings.</p>
      </>;
      case "guild-feature-flags": return <>
        <SelectField label="Input type" value={values.type} onChange={value => setValue("type", value)} options={[["user", "User public_flags bitfield"], ["system-channel", "Guild system_channel_flags bitfield"], ["guild", "Guild feature strings (not a bitfield)"]]} />
        {values.type === "guild" ? <TextAreaField label="Guild feature strings" value={values.features} onChange={value => setValue("features", value)} hint="One feature per line or comma-separated, e.g. COMMUNITY or NEWS." mono /> : <TextField label="Decimal bitfield" value={values.flags} onChange={value => setValue("flags", value)} hint="Numeric public_flags or system_channel_flags value." />}
      </>;
      case "bot-status-previewer": return <>
        <div className="ndx-a-fields-two"><TextField label="Bot display name" value={values.botName} onChange={value => setValue("botName", value)} /><SelectField label="Presence" value={values.status} onChange={value => setValue("status", value)} options={[["online", "Online"], ["idle", "Idle"], ["dnd", "Do Not Disturb"], ["invisible", "Invisible"]]} /></div>
        <SelectField label="Activity type" value={values.activity} onChange={value => setValue("activity", value)} options={[["Playing", "Playing"], ["Streaming", "Streaming"], ["Listening", "Listening"], ["Watching", "Watching"], ["Competing", "Competing"], ["Custom", "Custom Status"]]} />
        <TextField label="Activity or custom status text" value={values.activityText} onChange={value => setValue("activityText", value)} />
      </>;
      case "channel-permission-matrix": return <>
        <p className="ndx-a-note">Simplified simulator: guild base → @everyone overwrite → combined role overwrites. It does not model member overwrites, Administrator bypass, threads, or membership state.</p>
        <PermissionMatrix values={values} onChange={setValues} />
      </>;
      case "slowmode-calculator": return <>
        <div className="ndx-a-fields-three"><TextField label="Hours" type="number" min={0} max={6} value={values.hours} onChange={value => setValue("hours", value)} /><TextField label="Minutes" type="number" min={0} max={360} value={values.minutes} onChange={value => setValue("minutes", value)} /><TextField label="Seconds" type="number" min={0} max={21600} value={values.seconds} onChange={value => setValue("seconds", value)} /></div>
        <p className="ndx-a-live-value">{slowmodePreview ? `${slowmodePreview.totalSeconds} seconds · rate_limit_per_user=${slowmodePreview.rateLimitPerUser}` : "Maximum: 21,600 seconds (6 hours)."}</p>
      </>;
      case "emoji-splitter": return <>
        <Field label="Wide source image" hint="Image stays in this tab. Output tiles are 128×128 PNGs."><input ref={fileInputRef} type="file" accept="image/*" onChange={setLocalFile} /></Field>
        <div className="ndx-a-fields-two"><TextField label="Columns" type="number" min={1} max={8} value={values.columns} onChange={value => setValue("columns", value)} /><TextField label="Rows" type="number" min={1} max={8} value={values.rows} onChange={value => setValue("rows", value)} /></div>
        <p className="ndx-a-note">Each output tile is checked against 256 KiB. Tile count is capped at 64.</p>
      </>;
      case "sticker-apng-checker": return <>
        <Field label="PNG, APNG, GIF, or WebP file" hint={fileLimitPreview}><input ref={fileInputRef} type="file" accept="image/png,image/gif,image/webp,.apng" onChange={setLocalFile} /></Field>
        <p className="ndx-a-note">Reference limits are 320×320 px and 256 KiB for a static image / 512 KiB for animation. Current Discord requirements may differ.</p>
      </>;
      case "avatar-decoration-previewer": return <>
        <Field label="Local avatar image" hint="Optional. If omitted, the preview uses initials."><input ref={fileInputRef} type="file" accept="image/*" onChange={setLocalFile} /></Field>
        <div className="ndx-a-fields-two"><TextField label="Ring color" value={values.ring} onChange={value => setValue("ring", value)} /><TextField label="Ring thickness (px)" type="number" min={1} max={24} value={values.thickness} onChange={value => setValue("thickness", value)} /></div>
        <div className="ndx-a-fields-two"><SelectField label="Status ring" value={values.status} onChange={value => setValue("status", value)} options={[["online", "Online"], ["idle", "Idle"], ["dnd", "Do Not Disturb"], ["offline", "Offline"]]} /><SelectField label="Chat surface" value={values.theme} onChange={value => setValue("theme", value)} options={[["dark", "Dark"], ["light", "Light"]]} /></div>
      </>;
      case "mention-syntax-helper": return <>
        <SelectField label="Mention type" value={values.type} onChange={value => setValue("type", value)} options={[["user", "User"], ["role", "Role"], ["channel", "Channel"], ["emoji", "Custom emoji"], ["command", "Slash command"]]} />
        <TextField label="Discord ID" value={values.id} onChange={value => setValue("id", value)} hint="17–20 digits." />
        {values.type !== "user" && values.type !== "role" && values.type !== "channel" && <TextField label={values.type === "emoji" ? "Emoji name" : "Command / subcommand path"} value={values.name} onChange={value => setValue("name", value)} />}
        {values.type === "emoji" && <label className="ndx-a-check"><input type="checkbox" checked={values.animated} onChange={event => setValue("animated", event.target.checked)} />Animated emoji</label>}
      </>;
      case "audit-log-guide": return <>
        <TextField label="Search error codes and guidance" value={values.query} onChange={value => setValue("query", value)} placeholder="50035, invalid form body, 429…" />
        <div className="ndx-a-error-results">{filteredErrors.slice(0, 6).map(item => <article key={`${item.code}-${item.title}`}><b>{item.code} · {item.title}</b><p>{item.detail}</p><small>{item.fix}</small></article>)}{!filteredErrors.length && <p>No quick-reference matches. Check the official Discord developer documentation.</p>}</div>
      </>;
      case "automod-regex-builder": return <>
        <SelectField label="Pattern preset" value={values.preset} onChange={value => setValue("preset", value)} options={[["links", "Web links"], ["invites", "Discord invites"], ["massMentions", "@everyone / @here"], ["repeatedChars", "Repeated characters"], ["zalgo", "Combining-mark spam"], ["blockedWords", "Custom blocked words"], ["custom", "Custom regex"]]} />
        {values.preset === "blockedWords" && <TextAreaField label="Blocked words · one per line" value={values.words} onChange={value => setValue("words", value)} rows={4} />}
        {values.preset === "custom" && <TextField label="Custom Rust-compatible-subset pattern" value={values.customPattern} onChange={value => setValue("customPattern", value)} hint="The test runs JavaScript RegExp; compare in Discord before deploying." />}
        <TextField label="Test message text" value={values.samples} onChange={value => setValue("samples", value)} />
        <TextAreaField label="Generated pattern" value={regexPreview} onChange={value => setValue("customPattern", value)} mono rows={3} wide />
      </>;
      case "webhook-security-auditor": return <TextAreaField label="Webhook message JSON" value={values.payload} onChange={value => setValue("payload", value)} hint="Local linter only; no webhook URL is requested or called." mono rows={12} wide />;
      case "changelog-formatter": return <>
        <TextField label="Version or update title" value={values.version} onChange={value => setValue("version", value)} />
        {[["added", "Added"], ["changed", "Changed"], ["fixed", "Fixed"], ["removed", "Removed"]].map(([key, title]) => <TextAreaField key={key} label={`${title} · one item per line`} value={values[key]} onChange={value => setValue(key, value)} rows={3} />)}
      </>;
      case "giveaway-winner-picker": return <>
        <TextAreaField label="Participants · one per line" value={values.participants} onChange={value => setValue("participants", value)} hint={`${dedupedEntries.length} unique entries · duplicates removed case-insensitively`} rows={9} wide />
        <TextField label="Number of winners" type="number" min={1} max={dedupedEntries.length || 1} value={values.winners} onChange={value => setValue("winners", value)} />
        <p className="ndx-a-note">Uses Web Crypto randomness without replacement. Keep an independent public audit trail for prize competitions.</p>
      </>;
      case "tournament-bracket-embed": return <TextAreaField label="Teams or players · one per line" value={values.teams} onChange={value => setValue("teams", value)} hint="2–64 entrants; non-power-of-two fields receive byes." rows={10} wide />;
      case "bot-hosting-estimator": return <>
        <TextField label="Estimated guild count" type="number" min={0} max={10000000} value={values.guilds} onChange={value => setValue("guilds", value)} />
        <SelectField label="Cache profile assumption" value={values.cache} onChange={value => setValue("cache", value)} options={[["minimal", "Minimal cache"], ["balanced", "Balanced cache"], ["extensive", "Extensive cache"]]} />
        <p className="ndx-a-note">Shard estimate uses ceil(guilds / 2,500), minimum one shard. Memory figures are broad planning assumptions, not production guarantees.</p>
      </>;
      case "discord-link-cleaner": return <TextAreaField label="Discord links to parse" value={values.links} onChange={value => setValue("links", value)} hint="Reads common discord.com, discord.gg, and CDN URLs as text. Nothing is fetched." mono rows={9} wide />;
      default: return <p className="ndx-a-note">This browser tool is not yet wired to its form.</p>;
    }
  })();

  const activeStatus = values.status || "online";
  const directDiscordDisclosure = DIRECT_DISCORD_REQUEST_DISCLOSURES[tool.slug] || "";
  const primaryActions = (() => {
    if (tool.slug === "webhook-batch-sender") return <><button type="button" className="ndx-discord-button ndx-discord-send" disabled={busy} onClick={() => void sendWebhookQueue()}>{busy ? "Queue running…" : "Send queue to Discord"}</button>{busy && <button type="button" className="ndx-discord-button ndx-discord-danger" onClick={() => abortRef.current?.abort()}>Stop queue</button>}</>;
    if (tool.slug === "webhook-cleaner") return <><button type="button" className="ndx-discord-button ndx-discord-send" disabled={busy} onClick={() => void sendWebhookEdits()}>{busy ? "Processing…" : "Run direct Discord requests"}</button>{busy && <button type="button" className="ndx-discord-button ndx-discord-danger" onClick={() => abortRef.current?.abort()}>Stop batch</button>}</>;
    if (tool.slug === "rules-generator") return <><button type="button" className="ndx-discord-button" onClick={() => void runTool()}>Build rules embed JSON</button><button type="button" className="ndx-discord-button ndx-discord-send" disabled={busy} onClick={() => void sendRulesWebhook()}>{busy ? "Sending…" : "Send directly to Discord"}</button></>;
    const label = tool.slug === "emoji-splitter" ? "Slice image & create ZIP" : tool.slug === "welcome-card-maker" ? "Generate welcome PNG" : tool.slug === "invisible-name-avatar" ? "Create blank sample & PNG" : "Generate / validate output";
    return <button type="button" className="ndx-discord-button" onClick={() => void runTool()}>{label}</button>;
  })();
  const previewPanel = <>
    {tool.slug === "role-color-previewer" && currentColor ? <div className="ndx-a-color-grid">{COLOR_SURFACES.map(([name, surface]) => <article key={name} style={{ background: surface }}><small>{name} · sample surface</small><b style={{ color: currentColor.hex }}>{values.label || "Community Builder"}</b><span style={{ color: currentColor.hex }}>Role name preview</span><em>{contrastRatio(currentColor.hex, surface).toFixed(2)}:1 text contrast</em></article>)}</div>
      : tool.slug === "color-decimal-converter" && currentColor ? <div className="ndx-a-color-swatch" style={{ background: currentColor.hex }}><b>{currentColor.hex}</b><span>Discord embed integer · {currentColor.decimal}</span></div>
        : tool.slug === "bot-status-previewer" ? <div className={`ndx-a-profile-card is-${activeStatus}`}><div className="ndx-a-profile-banner" /><div className="ndx-a-profile-avatar">{String(values.botName || "B").slice(0, 1).toUpperCase()}<i /></div><div className="ndx-a-profile-body"><b>{values.botName || "Community Bot"}<small>APP</small></b><span>✧ {values.activity} {values.activityText || "with the community"}</span><p>BOT · THIS IS A LOCAL MOCK PROFILE</p></div></div>
          : tool.slug === "channel-permission-matrix" ? <div className="ndx-a-effective-list">{DISCORD_PERMISSION_KEYS.map(key => <div key={key}><span>{key.replaceAll("_", " ")}</span><b className={permissionPreview.effective[key] ? "is-allow" : "is-deny"}>{permissionPreview.effective[key] ? "Allowed" : "Denied"}</b></div>)}</div>
            : tool.slug === "welcome-card-maker" && result?.blob && resultUrl ? <img className="ndx-a-welcome-output" src={resultUrl} alt="Generated welcome banner preview" />
              : tool.slug === "avatar-decoration-previewer" ? <div className={`ndx-a-avatar-stage is-${values.theme}`}><div className="ndx-a-avatar-ring" style={{ borderColor: values.ring, padding: `${Math.max(2, Math.min(24, Number(values.thickness) || 6))}px` }}>{fileUrl ? <img src={fileUrl} alt="Local avatar sample" /> : <span>NP</span>}<i className={`is-${values.status}`} /></div><small>Mock avatar frame · local preview</small></div>
                : tool.slug === "nitro-boost-calculator" && hostPreview ? <div className="ndx-a-boost-grid">{BOOST_LEVELS.slice(1).map(level => <article className={Number(values.boosts) >= level.boosts ? "is-reached" : ""} key={level.level}><span>LEVEL {level.level}</span><b>{level.boosts} boosts</b><small>{Math.max(0, level.boosts - Number(values.boosts || 0))} more to reach</small></article>)}</div>
                  : tool.slug === "tournament-bracket-embed" && bracketPreview ? <div className="ndx-a-bracket-preview">{bracketPreview.rounds[0]?.matches.map(match => <p key={match.match}><b>{match.teamA}</b><i>vs</i><b>{match.teamB}</b></p>)}</div>
                    : tool.slug === "bot-hosting-estimator" && hostPreview ? <div className="ndx-a-estimate-card"><span>RECOMMENDED START</span><b>{hostPreview.shards} shard{hostPreview.shards === 1 ? "" : "s"}</b><small>{hostPreview.memoryLowMB}–{hostPreview.memoryHighMB} MB estimate</small><p>{hostPreview.assumptions}</p></div>
                      : tool.slug === "slowmode-calculator" && slowmodePreview ? <div className="ndx-a-estimate-card"><span>CHANNEL COOLDOWN</span><b>{slowmodePreview.totalSeconds}s</b><small>{slowmodePreview.label}</small><code>rate_limit_per_user: {slowmodePreview.rateLimitPerUser}</code></div>
                        : tool.slug === "emoji-splitter" && fileUrl ? <img className="ndx-a-image-preview" src={fileUrl} alt="Selected source image for emoji slicing" />
                          : tool.slug === "sticker-apng-checker" && result ? <pre className="ndx-a-preview-code">{result.text}</pre>
                            : tool.slug === "audit-log-guide" ? <div className="ndx-a-error-results is-preview">{filteredErrors.slice(0, 5).map(item => <article key={`${item.code}-preview`}><b>{item.code} · {item.title}</b><p>{item.fix}</p></article>)}</div>
                              : tool.slug === "giveaway-winner-picker" ? <div className="ndx-a-estimate-card"><span>ENTRY POOL</span><b>{dedupedEntries.length} unique participants</b><small>Duplicates ignored before the draw</small></div>
                                : <div className="ndx-a-preview-summary"><span className="ndx-a-preview-mark">{tool.icon}</span><b>{tool.shortTitle}</b><p>{tool.description}</p>{result?.text && <pre className="ndx-a-preview-code">{result.text.slice(0, 1800)}</pre>}</div>}
  </>;

  return <>
    <section className="ndx-discord-workspace-intro ndx-a-workspace-intro"><p className="ndx-discord-eyebrow">{directDiscordDisclosure ? "BROWSER WORKSPACE · DIRECT DISCORD ACTION" : "BROWSER-LOCAL TOOL · NO NISH PROCESSING PROXY"}</p><h2>{tool.shortTitle}</h2><p>{tool.description}</p><div>{directDiscordDisclosure ? <><span>Local input &amp; preview</span><span>Send only after confirmation</span><span>No Nish relay</span></> : <><span>Browser-local processing</span><span>No account required</span><span>Review before export</span></>}</div></section>
    <div className={`ndx-a-workbench${mobileTab === "preview" ? " is-mobile-preview" : ""}`}>
      <div className="ndx-a-mobile-tabs" role="tablist" aria-label="Tool workspace panels"><button type="button" role="tab" aria-selected={mobileTab === "input"} className={mobileTab === "input" ? "is-active" : ""} onClick={() => setMobileTab("input")}>Input &amp; Result</button><button type="button" role="tab" aria-selected={mobileTab === "preview"} className={mobileTab === "preview" ? "is-active" : ""} onClick={() => setMobileTab("preview")}>Preview</button></div>
      <div className="ndx-a-editor-column">
        <section className="ndx-discord-card ndx-discord-input-card ndx-a-input-card"><div className="ndx-discord-card-heading"><div><span>{directDiscordDisclosure ? "INPUT & SETTINGS" : "LOCAL WORKSPACE"}</span><h2>Input &amp; settings</h2></div><div className="ndx-a-heading-actions"><span className="ndx-discord-local-badge">{directDiscordDisclosure ? "DIRECT TO DISCORD" : "LOCAL ONLY"}</span><button type="button" className="ndx-discord-button ndx-discord-muted" onClick={loadSample}>Try sample</button></div></div>
          <div className="ndx-a-fields">{inputFields}</div>
          {directDiscordDisclosure && <p className="ndx-a-privacy-hint">{directDiscordDisclosure}</p>}
          <div className="ndx-discord-actions">{primaryActions}<button type="button" className="ndx-discord-button ndx-discord-muted" disabled={busy} onClick={clear}>Clear</button></div>
          {error && <p className="ndx-discord-error" role="alert">{error}</p>}
          {notice && !error && <p className="ndx-discord-notice" role="status">{notice}</p>}
          {queueLog.length > 0 && <ol className="ndx-a-queue-log" aria-live="polite">{queueLog.map(item => <li key={item.id || item.index} className={item.ok ? "is-ok" : "is-error"}><b>{item.index || item.id}</b><span>{item.message}</span>{item.status && <small>HTTP {item.status}</small>}</li>)}</ol>}
        </section>
        <section className="ndx-discord-card ndx-discord-result-card ndx-a-result-card"><div className="ndx-discord-card-heading"><div><span>RESULT</span><h2>Copy-ready output</h2></div>{result && <span className="ndx-discord-local-badge">LOCAL</span>}</div>
          {!result && <div className="ndx-discord-result-empty"><span>⌘</span><b>Your result appears here</b><small>Generated output is created on this device.</small></div>}
          {result && <><div className="ndx-discord-result-meta"><b>{result.filename}</b><span>{result.mediaType}</span></div>{result.blob && resultUrl && result.mediaType.startsWith("image/") && <img className="ndx-a-welcome-output" src={resultUrl} alt={`Generated ${tool.shortTitle} output`} />}<pre className="ndx-discord-output">{result.text}</pre><ResultActions result={result} onCopy={() => void copyOutput(result.copyText ?? result.text)} onDownload={downloadOutput} /></>}
        </section>
      </div>
      <div className="ndx-a-preview-column"><section className="ndx-discord-card ndx-discord-preview-card ndx-a-preview-card"><div className="ndx-discord-card-heading"><div><span>LIVE PREVIEW</span><h2>{tool.shortTitle}</h2></div><span className="ndx-discord-local-badge">THIS DEVICE</span></div><div className="ndx-a-preview-stage">{previewPanel}</div></section>
        {result && <section className="ndx-discord-card ndx-discord-preview-card ndx-a-output-preview"><div className="ndx-discord-card-heading"><div><span>GENERATED OUTPUT</span><h2>{result.filename}</h2></div></div>{result.blob && resultUrl && result.mediaType.startsWith("image/") ? <img className="ndx-a-welcome-output" src={resultUrl} alt={`Generated ${tool.shortTitle} output`} /> : <pre className="ndx-a-preview-code">{result.text.slice(0, 2400)}</pre>}</section>}
      </div>
    </div>
  </>;
}
