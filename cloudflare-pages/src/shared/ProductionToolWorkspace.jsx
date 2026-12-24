import { useEffect, useMemo, useRef, useState } from "react";
import GuidedTour from "./GuidedTour.jsx";
import { runProductionProcessor } from "./production-tool-processors.js";
import { getProductionPath } from "./productionsRegistry.ts";
import { buildNishPromptHandoffHash, NISH_AI_PROMPT_HANDOFF_KEY, normalizeNishPromptHandoff } from "./nish-ai-prompt-handoff.js";
import { PRODUCTION_PRESENCE_DISCLOSURE } from "./production-presence-disclosure.js";
import { getProductionNetworkDisclosure } from "./production-network-disclosures.js";
import { makeProductionToolSampleFile, PRODUCTION_TOOL_SAMPLES } from "./production-tool-samples.js";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const COLOR_NAMES = Object.freeze(["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"]);
const Field = ({ label, hint, children, wide = false }) => <label className={`production-field${wide ? " is-wide" : ""}`}><span>{label}</span>{hint && <small>{hint}</small>}{children}</label>;
function TextInput({ label, value, onChange, type = "text", min, max, step, hint, placeholder, wide = false }) { return <Field label={label} hint={hint} wide={wide}><input type={type} value={value ?? ""} onChange={event => onChange(type === "number" ? event.target.value : event.target.value)} min={min} max={max} step={step} placeholder={placeholder} /></Field>; }
function TextArea({ label, value, onChange, rows = 6, hint, mono = false, wide = false }) { return <Field label={label} hint={hint} wide={wide}><textarea className={mono ? "is-mono" : ""} value={value ?? ""} onChange={event => onChange(event.target.value)} rows={rows} spellCheck={!mono} /></Field>; }
function Select({ label, value, onChange, options, hint }) { return <Field label={label} hint={hint}><select value={value ?? options[0][0]} onChange={event => onChange(event.target.value)}>{options.map(([key, title]) => <option value={key} key={key}>{title}</option>)}</select></Field>; }
function Check({ label, checked, onChange, hint }) { return <label className="production-check"><input type="checkbox" checked={Boolean(checked)} onChange={event => onChange(event.target.checked)} /><span>{label}</span>{hint && <small>{hint}</small>}</label>; }

const LIBRARY_PROMPTS = [
  { title: "Roblox Luau code review", category: "Gaming", system: "You are a careful Roblox Luau reviewer. Explain correctness, security, and performance issues with concrete examples.", user: "Review this script for bugs, exploit risks, and performance problems:\n\n[PASTE SCRIPT]" },
  { title: "Discord bot debugging", category: "Developer", system: "You are an experienced Discord bot engineer. Ask for missing context and distinguish API behavior from library-specific behavior.", user: "Help debug this Discord bot issue. Include the error, library version, relevant handler, and expected behavior:\n\n[PASTE DETAILS]" },
  { title: "YouTube Shorts outline", category: "Creator", system: "You are a concise short-form video producer. Build accurate, audience-first scripts with a clear hook and no unsupported claims.", user: "Create a 45-second Shorts script about [TOPIC] for [AUDIENCE]." },
  { title: "Technical SEO review", category: "Web", system: "You are a technical SEO editor. Prioritize crawlability, accurate structured data, accessibility, and useful content over keyword stuffing.", user: "Review this page outline and suggest clear, non-spammy improvements:\n\n[PASTE OUTLINE]" },
  { title: "Stack trace triage", category: "Developer", system: "You are a debugging partner. Identify likely causes, state assumptions, and propose minimal reproducible checks before suggesting a fix.", user: "Analyze this error and stack trace:\n\n[PASTE ERROR]" },
];
function renderFields(tool, form, setField, setFile, file, fileInputRef, onTap) {
  const text = (key, label, options = {}) => <TextInput key={key} label={label} value={form[key]} onChange={value => setField(key, value)} {...options} />;
  const area = (key, label, options = {}) => <TextArea key={key} label={label} value={form[key]} onChange={value => setField(key, value)} {...options} />;
  const select = (key, label, options, hint) => <Select key={key} label={label} value={form[key]} onChange={value => setField(key, value)} options={options} hint={hint} />;
  const check = (key, label, hint) => <Check key={key} label={label} checked={form[key]} onChange={value => setField(key, value)} hint={hint} />;
  const fileField = (label, accept = "image/*", hint = "Selected files stay in this browser tab.") => <Field key="local-file" label={label} hint={file?.name || hint} wide><input ref={fileInputRef} type="file" accept={accept} onChange={event => setFile(event.target.files?.[0] || null)} /></Field>;
  switch (tool.kind) {
    case "luau": return <>{select("mode", "Output", [["format", "Readable indentation"], ["minify", "Compact whitespace"]])}{area("source", "Luau code", { mono: true, rows: 12, wide: true })}</>;
    case "color3": return text("color", "HEX or RGB color", { hint: "Examples: #5865F2 or 88, 101, 242" });
    case "robux": return <>{text("price", "Buyer price (Robux)", { type: "number", min: 0 })}{text("target", "Desired creator proceeds (Robux)", { type: "number", min: 0 })}{text("devexRate", "Example DevEx USD per Robux", { type: "number", min: 0, step: "0.0001", hint: "Adjust this to the current official rate; it is not a guaranteed quote." })}</>;
    case "clothing-template": return <>{fileField("Choose a shirt or pants template", "image/*", "585 × 559 reference guide · local image only")}{select("rig", "Preview guide", [["R6", "R6 UV guide"], ["R15", "R15 UV guide"]])}</>;
    case "safe-zone": return <>{fileField("Choose a vertical video frame or thumbnail")}{select("platform", "Platform guide", [["shorts", "YouTube Shorts"], ["tiktok", "TikTok"], ["reels", "Instagram Reels"]])}</>;
    case "icon-crop": return <>{fileField("Choose a badge or gamepass image")}{check("circle", "Add a circular safe-zone crop", "The image is cropped in the center and exported at 512 × 512 PNG.")}</>;
    case "rig-reference": return select("rig", "Choose a character rig", [["R6", "R6 six-part rig"], ["R15", "R15 segmented rig"]]);
    case "tween": return <>{text("duration", "Animation length (seconds)", { type: "number", min: 0, max: 120, step: 0.1 })}{select("style", "Easing style", [["Linear", "Linear"], ["Sine", "Sine"], ["Back", "Back"], ["Quad", "Quad"], ["Quart", "Quart"], ["Quint", "Quint"], ["Bounce", "Bounce"], ["Elastic", "Elastic"], ["Circular", "Circular"], ["Cubic", "Cubic"], ["Exponential", "Exponential"]])}{select("direction", "Direction", [["In", "In"], ["Out", "Out"], ["InOut", "In and out"]])}</>;
    case "udim2": return <>{text("parentWidth", "Parent width in pixels", { type: "number", min: 1 })}{text("parentHeight", "Parent height in pixels", { type: "number", min: 1 })}{text("width", "Target width (px)", { type: "number" })}{text("height", "Target height (px)", { type: "number" })}{text("x", "Horizontal offset (px)", { type: "number" })}{text("y", "Vertical offset (px)", { type: "number" })}</>;
    case "datastore": return <>{area("json", "Player save data (JSON)", { mono: true, rows: 8, wide: true })}{text("reads", "Expected reads per minute", { type: "number", min: 0 })}{text("writes", "Expected writes per minute", { type: "number", min: 0 })}{text("budget", "Planning request budget per minute", { type: "number", min: 1 })}</>;
    case "asset-ids": return area("ids", "Roblox asset numbers or links", { hint: "Paste one or more asset IDs, catalog links, or library URLs.", rows: 7, mono: true, wide: true });
    case "payout": return <>{text("amount", "Robux pool to split", { type: "number", min: 0 })}{area("members", "Collaborators · one Name|Percent per line", { rows: 7, mono: true, hint: "Percentages should total 100%.", wide: true })}</>;
    case "richtext": return <>{text("text", "Tag or message text")}{text("startColor", "Start color", { hint: "HEX color" })}{text("endColor", "End color", { hint: "HEX color" })}{check("bold", "Make text bold")}{check("italic", "Make text italic")}</>;
    case "minecraft-motd": return <>{text("text", "Server list message", { max: 120 })}{text("startColor", "Start color · HEX")}{text("endColor", "End color · HEX")}</>;
    case "minecraft-command": return <>{text("item", "Minecraft item ID", { hint: "Example: minecraft:diamond_sword" })}{text("count", "Count", { type: "number", min: 1, max: 99 })}{text("name", "Custom name")}{area("lore", "Lore · one line per item", { rows: 3 })}{text("enchants", "Enchantments", { hint: "Example: sharpness:5,unbreaking:3" })}</>;
    case "nether": return <>{select("direction", "Convert direction", [["overworld-to-nether", "Overworld → Nether"], ["nether-to-overworld", "Nether → Overworld"]])}{text("x", "X coordinate", { type: "number" })}{text("y", "Y coordinate", { type: "number" })}{text("z", "Z coordinate", { type: "number" })}</>;
    case "banner": return <>{select("baseColor", "Banner base dye", COLOR_NAMES.map(color => [color, color.replaceAll("_", " ")]))}{area("layers", "Pattern layers · one pattern|color per line", { rows: 6, mono: true, hint: "Use names such as stripe_center|red or creeper|black.", wide: true })}</>;
    case "server-properties": return <>{text("motd", "Server list description")}{text("players", "Maximum players", { type: "number", min: 1 })}{text("viewDistance", "View distance", { type: "number", min: 2, max: 32 })}{text("simulationDistance", "Simulation distance", { type: "number", min: 2, max: 32 })}{select("difficulty", "Difficulty", [["peaceful", "Peaceful"], ["easy", "Easy"], ["normal", "Normal"], ["hard", "Hard"]])}{text("spawnProtection", "Spawn protection radius", { type: "number", min: 0 })}{check("onlineMode", "Require online authentication")}{check("pvp", "Enable player-vs-player combat")}{check("whitelist", "Use a whitelist")}</>;
    case "tellraw": return <>{text("selector", "Who should see the text?", { hint: "Example: @a or @p" })}{text("text", "Message text")}{select("color", "Text color", [["gold", "Gold"], ["white", "White"], ["yellow", "Yellow"], ["aqua", "Aqua"], ["green", "Green"], ["red", "Red"], ["light_purple", "Light purple"]])}{text("hover", "Optional hover message")}{check("bold", "Bold")}{check("italic", "Italic")}</>;
    case "ticks": return text("ticks", "Game ticks", { type: "number", min: 0, hint: "Minecraft runs at an ideal 20 game ticks per second." });
    case "armor-trim": return <>{select("pattern", "Trim pattern", ["sentry", "dune", "coast", "wild", "ward", "eye", "vex", "tide", "snout", "rib", "spire", "wayfinder", "shaper", "silence", "raiser", "host", "flow", "bolt"].map(value => [value, value]))}{select("material", "Trim material", ["quartz", "iron", "netherite", "redstone", "copper", "gold", "emerald", "diamond", "lapis", "amethyst"].map(value => [value, value]))}</>;
    case "minecraft-json": return area("json", "Whitelist or ops JSON", { mono: true, rows: 9, wide: true });
    case "minecraft-ram": return <>{text("players", "Expected concurrent players", { type: "number", min: 1 })}{select("serverType", "Server software", [["paper", "Paper"], ["purpur", "Purpur"], ["fabric", "Fabric"]])}{select("gc", "Java garbage collector flags", [["g1", "G1GC planning flags"], ["zgc", "Generational ZGC planning flags"]])}</>;
    case "world-border": return <>{text("radius", "World-border radius (blocks)", { type: "number", min: 1 })}{text("chunksPerSecond", "Estimated chunks generated per second", { type: "number", min: 0.01, step: 1 })}</>;
    case "minecraft-special-command": return <>{text("potion", "Potion effect ID", { hint: "Example: minecraft:healing" })}{text("seconds", "Effect duration (seconds)", { type: "number", min: 1 })}{text("amplifier", "Effect strength (starts at 0)", { type: "number", min: 0, max: 255 })}</>;
    case "prompt-library": return <TextInput label="Filter prompts" value={form.search} onChange={value => setField("search", value)} placeholder="Luau, YouTube, debugging…" />;
    case "system-prompt": return <>{text("role", "Role")}{area("goal", "Goal", { rows: 3 })}{area("rules", "Rules · one per line", { rows: 5 })}{text("tone", "Tone")}{text("format", "Preferred output format")}</>;
    case "schema-builder": return area("fields", "Fields · name:type[:optional] per line", { mono: true, rows: 8, hint: "Types: string, number, integer, boolean, object, array, null.", wide: true });
    case "image-prompt": return <>{text("subject", "Image subject")}{text("style", "Art direction")}{text("lighting", "Lighting")}{text("camera", "Camera angle / lens")}{select("ratio", "Aspect ratio", [["16:9", "16:9 landscape"], ["9:16", "9:16 portrait"], ["1:1", "1:1 square"], ["4:5", "4:5 portrait"]])}{text("negative", "Things to avoid", { hint: "Optional negative prompt." })}</>;
    case "few-shot": return area("examples", "Example pairs · separate each pair with a blank line", { mono: true, rows: 10, wide: true });
    case "prompt-compare": return <>{area("promptA", "Prompt A", { rows: 7, wide: true })}{area("promptB", "Prompt B", { rows: 7, wide: true })}</>;
    case "prompt-chain": return <>{area("step1", "Step 1 · collect context", { rows: 3 })}{area("step2", "Step 2 · create a draft", { rows: 3 })}{area("step3", "Step 3 · review and improve", { rows: 3 })}</>;
    case "bug-prompt": return <>{text("language", "Programming language")}{text("expected", "What should happen?")}{area("error", "Error message or stack trace", { rows: 5, mono: true, wide: true })}{area("code", "Relevant code", { rows: 8, mono: true, wide: true })}</>;
    case "persona": return <>{text("audience", "Who will read this?")}{text("tone", "Tone")}{select("formality", "Formality", [["casual", "Casual"], ["balanced", "Balanced"], ["formal", "Formal"]])}{select("level", "Reading level", [["plain-language", "Plain language"], ["middle-school", "Middle-school friendly"], ["technical", "Technical"], ["expert", "Expert"]])}</>;
    case "constraint-library": return <div className="production-checkbox-list">{["Be explicit about uncertainty and distinguish facts from assumptions.", "Do not invent citations, URLs, quotes, statistics, or attributions.", "If information is missing, ask a concise clarifying question instead of guessing.", "Answer the user's request directly; avoid repetitive introductions and generic filler.", "Use only the provided context for private or source-specific facts."].map((label, index) => <Check key={index} label={label} checked={form.selected.includes(String(index))} onChange={checked => setField("selected", checked ? [...form.selected, String(index)] : form.selected.filter(value => value !== String(index)))} />)}</div>;
    case "youtube-thumbnail": return <>{text("url", "YouTube video link or ID", { hint: "Uses a direct public YouTube image URL in your browser." })}{text("title", "Preview title")}</>;
    case "subtitle": return <>{select("format", "Subtitle format", [["srt", "SRT"], ["vtt", "WebVTT"]])}{text("offsetMs", "Shift by milliseconds", { type: "number", hint: "Positive delays; negative advances captions." })}{area("source", "Subtitle text", { mono: true, rows: 11, wide: true })}</>;
    case "teleprompter": return <>{area("script", "Script", { rows: 10, wide: true })}{text("speed", "Scroll speed (px/sec)", { type: "number", min: 1, max: 300 })}{text("fontSize", "Text size (px)", { type: "number", min: 16, max: 96 })}{check("mirror", "Mirror text for a teleprompter setup")}{text("countdown", "Countdown before scroll (seconds)", { type: "number", min: 0, max: 30 })}</>;
    case "script-timer": return <>{area("script", "Short-form video script", { rows: 9, wide: true })}{text("wpm", "Speaking speed (words per minute)", { type: "number", min: 40, max: 400 })}</>;
    case "video-bitrate": return <>{text("duration", "Video length (seconds)", { type: "number", min: 0 })}{text("videoMbps", "Video bitrate (Mbps)", { type: "number", min: 0, step: 0.1 })}{text("audioKbps", "Audio bitrate (Kbps)", { type: "number", min: 0 })}{text("fps", "Frames per second", { type: "number", min: 1 })}</>;
    case "chapters": return area("chapters", "One chapter per line · timestamp then title", { mono: true, rows: 8, wide: true });
    case "aspect-ratio": return <>{text("width", "Source width (pixels)", { type: "number", min: 1 })}{text("height", "Source height (pixels)", { type: "number", min: 1 })}{select("target", "Target format", [["16:9", "16:9 landscape"], ["9:16", "9:16 vertical"], ["1:1", "1:1 square"], ["4:5", "4:5 portrait"]])}</>;
    case "youtube-metadata": return <>{text("title", "Video title")}{area("tags", "Tags · separate with commas or new lines", { rows: 5, wide: true })}</>;
    case "bpm": return <>{select("fps", "Editing frame rate", [["24", "24 FPS"], ["30", "30 FPS"], ["60", "60 FPS"]])}<div className="production-tap-row"><button type="button" className="production-button" onClick={onTap}>Tap beat {form.taps?.length ? `(${form.taps.length})` : ""}</button><button type="button" className="production-button production-button-secondary" onClick={() => setField("taps", [])}>Reset taps</button></div><p className="production-note">Tap at least twice at a steady pace. Tap timestamps stay in this tab.</p></>;
    case "password": return <>{text("password", "Example password", { type: "password", hint: "Local estimate only. Do not enter a reused or production password." })}{text("guessesPerSecond", "Assumed guesses per second", { type: "number", min: 1, step: 1000, hint: "Changes dramatically with hardware and hashing." })}</>;
    case "totp": return <>{text("secret", "Base32 test secret", { type: "password", hint: "Use a dummy test secret only. Never paste a real account seed into an untrusted page." })}{select("digits", "Code digits", [["6", "6 digits"], ["8", "8 digits"]])}{select("period", "Refresh interval", [["30", "30 seconds"], ["60", "60 seconds"]])}</>;
    case "ssh-key": return select("algorithm", "Key type", [["ed25519", "Ed25519"], ["rsa-3072", "RSA 3072-bit"]], "Requires browser support for the selected Web Crypto algorithm.");
    case "encrypt": return <>{select("mode", "Action", [["encrypt", "Encrypt a note"], ["decrypt", "Decrypt a note"]])}{text("passphrase", "OpenPGP passphrase", { type: "password", hint: "At least 8 characters. Keep it separate from the encrypted message. It is not saved." })}{form.mode === "encrypt" ? area("message", "Private note", { rows: 7, wide: true }) : area("ciphertext", "ASCII-armored OpenPGP message", { rows: 8, mono: true, wide: true })}</>;
    case "url-cleaner": return <>{area("urls", "Links to clean · one per line", { rows: 7, mono: true, wide: true })}{check("moreTracking", "Remove additional ref/source tracking parameters")}</>;
    case "email-header": return area("headers", "Raw email headers", { mono: true, rows: 12, wide: true });
    case "security-headers": return <>{check("allowImages", "Allow external HTTPS images")}{check("allowInlineStyles", "Allow inline styles", "May weaken the policy; enable only if your site needs it.")}{check("allowScripts", "Include a self-only script policy")}</>;
    case "checksum": return <>{fileField("Choose a file to hash", "*/*", "The file is hashed locally; it is not uploaded.")}{select("algorithm", "Hash algorithm", [["SHA-256", "SHA-256 and SHA-512"], ["SHA-512", "SHA-512 only"]])}</>;
    case "phishing-url": return text("url", "Suspicious URL to inspect", { hint: "The page will not open or be fetched." });
    case "security-checklist": return <div className="production-checkbox-list">{["Use a unique password and a password manager", "Enable multi-factor authentication", "Store API keys in a private secret manager", "Rotate credentials that may have been exposed", "Grant only the permissions a token needs", "Review active sessions and connected apps", "Back up recovery codes securely", "Avoid pasting secrets into public websites"].map((label, index) => <Check key={index} label={label} checked={form.completed.includes(String(index))} onChange={checked => setField("completed", checked ? [...form.completed, String(index)] : form.completed.filter(value => value !== String(index)))} />)}</div>;
    case "meta-tags": return <>{text("title", "Page title")}{area("description", "Page summary", { rows: 3 })}{text("url", "Canonical page URL")}{text("image", "Share preview image URL")}</>;
    case "jsonld": return <>{select("type", "Structured data type", [["SoftwareApplication", "Software application"], ["FAQPage", "FAQ page"], ["Article", "Article"], ["VideoObject", "Video"]])}{text("name", "Name or title")}{area("description", "Description", { rows: 3 })}{text("url", "Public page URL")}{form.type === "FAQPage" && <>{text("question", "Question")}{area("answer", "Answer", { rows: 3 })}</>}</>;
    case "robots-sitemap": return <>{text("origin", "Website origin", { hint: "Example: https://example.com" })}{area("paths", "Public page paths · one per line", { mono: true, rows: 7, wide: true })}</>;
    case "serp": return <>{text("title", "Search result title")}{area("description", "Search result description", { rows: 3 })}</>;
    case "utm": return <>{text("url", "Destination link")}{text("source", "Campaign source")}{text("medium", "Campaign medium")}{text("campaign", "Campaign name")}{text("content", "Content label")}{text("term", "Search term")}</>;
    case "redirects": return <>{text("from", "Old path")}{text("to", "New path or URL")}{select("status", "Redirect type", [["301", "301 · permanent"], ["302", "302 · temporary"], ["307", "307 · temporary, method preserved"], ["308", "308 · permanent, method preserved"]])}</>;
    case "vitals": return <>{text("lcp", "Largest Contentful Paint (seconds)", { type: "number", min: 0, step: 0.1 })}{text("inp", "Interaction to Next Paint (milliseconds)", { type: "number", min: 0 })}{text("cls", "Cumulative Layout Shift", { type: "number", min: 0, step: 0.01 })}</>;
    case "alt-check": return area("html", "Paste HTML to inspect", { mono: true, rows: 10, wide: true });
    case "manifest": return <>{text("name", "Site name")}{text("shortName", "Short name")}{text("icon", "Icon path or URL")}{text("background", "Background HEX color")}{text("theme", "Theme HEX color")}</>;
    case "keyword-analyzer": return <>{text("keyword", "Keyword to count")}{area("text", "Paste plain text or HTML", { mono: true, rows: 10, wide: true })}</>;
    case "calculator": return text("expression", "Math expression", { placeholder: "sqrt(144) + 2^3 * 2", hint: "Supported: + − × ÷, parentheses, powers, pi, e, sin, cos, sqrt, log, ln, abs, min, max." });
    case "unit-converter": return <>{text("amount", "Amount", { type: "number" })}{select("from", "Convert from", [["B", "Bytes"], ["KB", "Kilobytes"], ["MB", "Megabytes"], ["GB", "Gigabytes"], ["TB", "Terabytes"]])}{select("base", "Unit convention", [["decimal", "Decimal (1 KB = 1,000 B)"], ["binary", "Binary (1 KiB = 1,024 B)"]])}</>;
    case "percentage": return <>{text("amount", "Original amount", { type: "number" })}{text("percent", "Percent or discount", { type: "number" })}{text("newAmount", "New amount for percent-change", { type: "number" })}</>;
    case "date-calc": return <>{text("start", "Start date", { type: "date" })}{text("end", "End date or target date", { type: "date" })}</>;
    case "gpa": return <>{area("courses", "Course|Credits|Grade points · one course per line", { mono: true, rows: 8, wide: true })}{text("target", "Target GPA", { type: "number", min: 0, max: 4, step: 0.01 })}</>;
    case "pomodoro": return <>{text("focusMinutes", "Focus block (minutes)", { type: "number", min: 1, max: 180 })}{text("breakMinutes", "Break block (minutes)", { type: "number", min: 1, max: 60 })}{select("noise", "Optional ambient noise", [["off", "Off"], ["white", "White noise"], ["brown", "Brown noise"]])}</>;
    case "flashcards": return area("cards", "Question|Answer · one flashcard per line", { mono: true, rows: 9, wide: true });
    case "matrix": return area("matrix", "Augmented matrix · one row per line", { mono: true, rows: 7, hint: "Example: 2,1,5 means 2x + y = 5.", wide: true });
    case "random-picker": return area("entries", "Names or teams · one per line", { rows: 8, wide: true });
    case "timezone": return <>{area("zones", "IANA time zones · one per line", { mono: true, rows: 6, wide: true })}{text("dateTime", "Compare at a date and time", { type: "datetime-local", hint: "Leave empty to use the current time." })}</>;
    default: return <p className="production-note">This tool is not configured yet.</p>;
  }
}

function getValues(tool) { return { ...(PRODUCTION_TOOL_SAMPLES[tool.kind] || {}) }; }
function formatBytes(value) { return `${Number(value || 0).toLocaleString()} bytes`; }

function openInNishAIChat(prompt) {
  const handoff = normalizeNishPromptHandoff({ title: prompt.title, systemPrompt: prompt.system || "", userPrompt: prompt.user || "", sourceTool: `/ai-prompts/${prompt.source || "library"}`, autoRun: false, timestamp: Date.now() });
  if (!handoff) return;
  try {
    localStorage.setItem(NISH_AI_PROMPT_HANDOFF_KEY, JSON.stringify(handoff));
    location.href = "/nishaichat";
  } catch {
    location.href = `/nishaichat${buildNishPromptHandoffHash(handoff)}`;
  }
}

export default function ProductionToolWorkspace({ suite, tool, metadata }) {
  const [form, setForm] = useState(() => getValues(tool));
  const [file, setFile] = useState(null);
  const [fileUrl, setFileUrl] = useState("");
  const [result, setResult] = useState(null);
  const [resultUrl, setResultUrl] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [mobilePanel, setMobilePanel] = useState("input");
  const [tapTimes, setTapTimes] = useState([]);
  const [animationKey, setAnimationKey] = useState(0);
  const [promptCopied, setPromptCopied] = useState("");
  const [flashcardIndex, setFlashcardIndex] = useState(0);
  const [flashcardAnswerVisible, setFlashcardAnswerVisible] = useState(false);
  const [pomodoro, setPomodoro] = useState({ running: false, remaining: 0, phase: "focus", endAt: 0 });
  const [teleprompterRunning, setTeleprompterRunning] = useState(false);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const resultBlobUrlRef = useRef("");
  const audioContextRef = useRef(null);
  const teleprompterRef = useRef(null);
  const dateTimeValue = form.dateTime;

  useEffect(() => {
    if (!file) { setFileUrl(""); return undefined; }
    const url = URL.createObjectURL(file); setFileUrl(url); return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    if (!result?.blob) { setResultUrl(""); return undefined; }
    const url = URL.createObjectURL(result.blob); resultBlobUrlRef.current = url; setResultUrl(url); return () => { URL.revokeObjectURL(url); if (resultBlobUrlRef.current === url) resultBlobUrlRef.current = ""; };
  }, [result?.blob]);
  useEffect(() => {
    if (!pomodoro.running) return undefined;
    const interval = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((pomodoro.endAt - Date.now()) / 1000));
      if (remaining <= 0) { setPomodoro(current => ({ ...current, running: false, remaining: 0 })); setNotice(`${pomodoro.phase === "focus" ? "Focus" : "Break"} block complete.`); }
      else setPomodoro(current => ({ ...current, remaining }));
    }, 250);
    return () => window.clearInterval(interval);
  }, [pomodoro.running, pomodoro.endAt, pomodoro.phase]);
  useEffect(() => () => { audioContextRef.current?.close?.(); }, []);
  useEffect(() => {
    if (!teleprompterRunning) return undefined;
    const interval = window.setInterval(() => { if (teleprompterRef.current) teleprompterRef.current.scrollTop += Math.max(1, Number(form.speed) || 25) / 10; }, 100);
    return () => window.clearInterval(interval);
  }, [teleprompterRunning, form.speed]);

  const setField = (key, value) => setForm(current => ({ ...current, [key]: value }));
  const sample = () => { setForm(getValues(tool)); setTapTimes([]); setFile(makeProductionToolSampleFile(tool.kind)); setResult(null); setError(""); setNotice("Safe sample values loaded. Edit them and generate a result. Sample files are created locally in this tab."); setFlashcardIndex(0); setFlashcardAnswerVisible(false); if (fileInputRef.current) fileInputRef.current.value = ""; };
  const clear = () => { setForm({}); setTapTimes([]); setFile(null); setResult(null); setError(""); setNotice("Input cleared. Nothing was uploaded or saved."); if (fileInputRef.current) fileInputRef.current.value = ""; };

  async function run() {
    setWorking(true); setError(""); setNotice(""); setResult(null);
    try {
      const currentValues = tool.kind === "bpm" ? { ...form, taps: tapTimes.length ? tapTimes : form.taps || [] } : form;
      const output = await runProductionProcessor(tool.kind, currentValues, file);
      setResult(output); setNotice("Ready on this device. Review the result before you use it."); setMobilePanel("result");
    } catch (reason) { setError(reason?.message || "Check the input and try again."); }
    finally { setWorking(false); }
  }

  async function copyText(text = result?.text, label = "Output") {
    if (!text) { setError("Generate an output first."); return; }
    try { await navigator.clipboard.writeText(String(text)); setError(""); setNotice(`${label} copied to the clipboard.`); }
    catch { setError("Clipboard access is unavailable. Select the result text and copy it manually."); }
  }
  function downloadOutput(item = result) {
    if (!item) { setError("Generate a result first."); return; }
    const blob = item.blob || new Blob([item.text || ""], { type: item.mimeType || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = item.filename || "output.txt"; anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setError(""); setNotice(`${anchor.download} downloaded locally.`);
  }
  function tap() { const now = performance.now(); const next = [...tapTimes.filter(item => now - item < 12_000), now].slice(-12); setTapTimes(next); setField("taps", next); }

  async function toggleNoise() {
    if (audioContextRef.current) { await audioContextRef.current.close(); audioContextRef.current = null; setNotice("Ambient sound stopped."); return; }
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error("Web Audio is not available in this browser.");
      const context = new AudioContextClass(); const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate); const data = buffer.getChannelData(0);
      for (let index = 0; index < data.length; index++) data[index] = (Math.random() * 2 - 1) * (form.noise === "brown" ? 0.25 : 0.08);
      const source = context.createBufferSource(); source.buffer = buffer; source.loop = true;
      const gain = context.createGain(); gain.gain.value = 0.18;
      if (form.noise === "brown") { const filter = context.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 500; source.connect(filter); filter.connect(gain); }
      else source.connect(gain);
      gain.connect(context.destination); await context.resume(); source.start(); audioContextRef.current = context; setNotice(`${form.noise === "brown" ? "Brown" : "White"} noise is playing locally. Click Stop noise to turn it off.`);
    } catch (reason) { setError(reason.message || "Could not start ambient audio."); }
  }

  function startPomodoro() {
    const seconds = Math.max(1, Number(form.focusMinutes) || 25) * 60;
    setPomodoro({ running: true, remaining: seconds, phase: "focus", endAt: Date.now() + seconds * 1000 }); setNotice("Focus timer started in this tab.");
  }
  function stopPomodoro() { setPomodoro({ running: false, remaining: 0, phase: "focus", endAt: 0 }); setNotice("Timer stopped."); }
  function replayTween() { setAnimationKey(value => value + 1); }
  function openToolResultInNishAIChat() {
    if (!result || suite.slug !== "ai-prompts") return;
    const isSystemPrompt = tool.kind === "system-prompt";
    const user = tool.kind === "prompt-compare"
      ? `Compare these prompt drafts and suggest a clearer version.\n\nPrompt A:\n${form.promptA || ""}\n\nPrompt B:\n${form.promptB || ""}`
      : isSystemPrompt ? "Please use these reusable system instructions for our conversation. Ask me what I would like help with if I have not specified a task yet." : result.text;
    openInNishAIChat({ title: tool.shortTitle, system: isSystemPrompt ? result.text : "", user, source: tool.slug });
  }

  const tourSteps = [
    { title: `Welcome to ${tool.shortTitle}`, body: tool.description, selector: ".production-tool-intro" },
    { title: "1. Enter your input", body: "Use the plain-English fields on the left. The sample button fills realistic starter values without sending anything.", selector: ".production-input-panel" },
    { title: "2. Review the result", body: "Generate a result, then copy it or download a file. Sensitive inputs are processed in this browser tab.", selector: ".production-result-panel" },
    { title: "How to use it", body: "Each page includes a short guide and answers to common questions. Replay this tour anytime from the How to Use button.", selector: ".production-howto" },
  ];

  const fields = renderFields(tool, form, setField, setFile, file, fileInputRef, tap);
  const promptList = tool.kind === "prompt-library" ? LIBRARY_PROMPTS.filter(prompt => !form.search || `${prompt.title} ${prompt.category} ${prompt.user}`.toLowerCase().includes(form.search.toLowerCase())) : [];
  const flashcards = useMemo(() => String(form.cards || "").split(/\r?\n/).filter(Boolean).map(line => { const index = line.indexOf("|"); return index > 0 ? { question: line.slice(0, index).trim(), answer: line.slice(index + 1).trim() } : null; }).filter(Boolean), [form.cards]);
  const selectedPrompt = tool.kind === "prompt-library" ? promptList[0] : null;
  const previewUrl = resultUrl || fileUrl;
  const currentPreviewText = tool.kind === "richtext" ? form.text : tool.kind === "minecraft-motd" ? form.text : tool.kind === "tellraw" ? form.text : tool.kind === "meta-tags" ? form.title : tool.kind === "youtube-metadata" ? form.title : "";
  const previewColor = tool.kind === "color3" ? (() => { try { return form.color.match(/^#/) ? form.color : `rgb(${form.color})`; } catch { return "#5865F2"; } })() : "#5865F2";

  return <>
    <header className="production-topbar"><a className="production-brand" href="/home"><span>n</span><b>Nish Productions</b></a><nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i><a href="/home/productions">Productions</a><i>/</i><a href={getProductionPath(suite.slug)}>{suite.shortTitle}</a><i>/</i><span>{tool.shortTitle}</span></nav><a className="production-home-link" href={getProductionPath(suite.slug)}>← Suite tools</a><GuidedTour tourId={`production-tool-${suite.slug}-${tool.slug}`} steps={tourSteps} subject="this browser tool" label="Tool guide" /></header>
    <main className="production-main production-tool-main">
      <section className="production-tool-intro"><p className="production-eyebrow">{suite.shortTitle.toUpperCase()} · BROWSER TOOL</p><h1>{tool.title}</h1><p>{tool.description}</p></section>
      {tool.kind === "prompt-library" ? <section className="production-prompt-directory"><label className="production-search"><span aria-hidden="true">⌕</span><input type="search" value={form.search || ""} onChange={event => setField("search", event.target.value)} placeholder="Search prompts by task…" /></label><div className="production-prompt-grid">{promptList.map(prompt => <article className="production-prompt-card" key={prompt.title}><p className="production-card-category">{prompt.category}</p><h2>{prompt.title}</h2><p>{prompt.user}</p><details><summary>Preview system instruction</summary><pre>{prompt.system}</pre></details><div className="production-card-bottom"><button className="production-button production-button-secondary" type="button" onClick={() => void copyText(prompt.user, "Prompt")}>Copy Prompt</button><button className="production-button" type="button" onClick={() => openInNishAIChat({ ...prompt, source: tool.slug })}>Open in Nish AI Chat ↗</button></div></article>)}</div></section> : <div className={`production-workbench${mobilePanel === "result" ? " is-mobile-result" : ""}`}>
        <div className="production-mobile-tabs" role="tablist" aria-label="Workspace panels"><button type="button" role="tab" aria-selected={mobilePanel === "input"} className={mobilePanel === "input" ? "is-active" : ""} onClick={() => setMobilePanel("input")}>1. Input</button><button type="button" role="tab" aria-selected={mobilePanel === "result"} className={mobilePanel === "result" ? "is-active" : ""} onClick={() => setMobilePanel("result")}>2. Result</button></div>
        <section className="production-panel production-input-panel" data-tour="production-input"><div className="production-panel-heading"><div><span>STEP 1</span><h2>Enter your input</h2></div><button type="button" className="production-button production-button-secondary" onClick={sample}>Try Sample</button></div>
          <div className="production-fields">{fields}</div>
          {tool.kind === "bpm" && tapTimes.length > 1 && <p className="production-note">{tapTimes.length - 1} beat intervals captured.</p>}
          <div className="production-actions"><button type="button" className="production-button production-button-primary" onClick={() => void run()} disabled={working}>{working ? "Working locally…" : tool.kind === "checksum" ? "Calculate local checksum" : tool.kind === "ssh-key" ? "Generate SSH key pair" : tool.kind === "icon-crop" ? "Create 512 × 512 PNG" : "Generate result"}</button><button type="button" className="production-button production-button-secondary" onClick={clear} disabled={working}>Clear</button></div>
          {tool.kind === "flashcards" && result?.cards && <button type="button" className="production-button production-button-secondary" onClick={() => { try { localStorage.setItem("nish.study.flashcards", JSON.stringify(result.cards)); setNotice("Flashcards saved only in this browser."); } catch { setError("Browser storage is unavailable."); } }}>Save flashcards on this device</button>}
          {error && <p className="production-error" role="alert">{error}</p>}{notice && !error && <p className="production-notice" role="status">{notice}</p>}
          {tool.kind === "pomodoro" && <div className="production-timer-actions"><button type="button" className="production-button" onClick={pomodoro.running ? stopPomodoro : startPomodoro}>{pomodoro.running ? "Stop focus timer" : "Start focus timer"}</button><span>{pomodoro.running ? `${Math.floor(pomodoro.remaining / 60)}:${String(pomodoro.remaining % 60).padStart(2, "0")}` : `${form.focusMinutes || 25}:00`}</span>{form.noise !== "off" && <button type="button" className="production-button production-button-secondary" onClick={() => void toggleNoise()}>{audioContextRef.current ? "Stop noise" : `Play ${form.noise} noise`}</button>}</div>}
          {tool.kind === "teleprompter" && <div className="production-actions"><button type="button" className="production-button" onClick={() => setTeleprompterRunning(value => !value)}>{teleprompterRunning ? "Pause teleprompter" : "Start teleprompter"}</button><button type="button" className="production-button production-button-secondary" onClick={() => { setTeleprompterRunning(false); if (teleprompterRef.current) teleprompterRef.current.scrollTop = 0; }}>Reset scroll</button></div>}
        </section>
        <div className="production-output-column">
          <section className="production-panel production-preview-panel"><div className="production-panel-heading"><div><span>LIVE PREVIEW</span><h2>{tool.shortTitle}</h2></div><span className="production-local-badge">THIS DEVICE</span></div>
            {tool.kind === "tween" ? <div className="production-tween-preview"><div className="production-tween-track"><span key={animationKey} className={`production-tween-ball ease-${form.style?.toLowerCase() || "quad"}`} /></div><button className="production-button production-button-secondary" type="button" onClick={replayTween}>Replay animation</button><code>TweenInfo.new({form.duration || 1}, Enum.EasingStyle.{form.style || "Quad"}, Enum.EasingDirection.{form.direction || "Out"})</code></div>
              : tool.kind === "prompt-library" ? <div className="production-preview-copy"><b>{selectedPrompt?.title || "Prompt Vault"}</b><p>{selectedPrompt?.user || "Search the library and choose a reusable starter."}</p></div>
                : tool.kind === "teleprompter" ? <div ref={teleprompterRef} className={`production-teleprompter${form.mirror ? " is-mirrored" : ""}`} style={{ fontSize: `${Math.max(16, Math.min(96, Number(form.fontSize) || 36))}px` }}>{form.script || "Your script preview appears here."}</div>
                  : tool.kind === "flashcards" ? <div className="production-flashcard-preview">{flashcards.length ? <><span>Card {Math.min(flashcardIndex + 1, flashcards.length)} of {flashcards.length}</span><b>{flashcardAnswerVisible ? flashcards[flashcardIndex % flashcards.length].answer : flashcards[flashcardIndex % flashcards.length].question}</b><div><button className="production-button production-button-secondary" onClick={() => setFlashcardAnswerVisible(value => !value)} type="button">{flashcardAnswerVisible ? "Show question" : "Show answer"}</button><button className="production-button production-button-secondary" onClick={() => { setFlashcardIndex(value => (value + 1) % flashcards.length); setFlashcardAnswerVisible(false); }} type="button">Next card</button></div></> : <p>Add Question|Answer rows to preview cards.</p>}</div>
                    : tool.kind === "clothing-template" ? <div className="production-image-frame is-template">{fileUrl ? <img src={fileUrl} alt="Local Roblox clothing template" /> : <span>Choose a 585 × 559 clothing template</span>}<i aria-hidden="true" /><small>{form.rig || "R15"} UV layout guide · visual reference only</small></div>
                      : tool.kind === "safe-zone" ? <div className="production-image-frame is-safezone">{fileUrl ? <img src={fileUrl} alt="Local creator image" /> : <span>Choose a 9:16 image to preview safe areas</span>}<i aria-hidden="true" /><small>Keep captions and key text inside the central safe area.</small></div>
                        : tool.kind === "icon-crop" && resultUrl ? <img className="production-result-image is-circle" src={resultUrl} alt="Generated circular Roblox icon" />
                          : tool.kind === "youtube-thumbnail" && result?.previewImageUrl ? <div className="production-thumbnail-preview"><img src={result.previewImageUrl} alt="YouTube video thumbnail loaded directly from YouTube" referrerPolicy="no-referrer" onError={event => { event.currentTarget.dataset.failed = "true"; }} /><b>{form.title || "Your video title"}</b></div>
                            : tool.kind === "color3" ? <div className="production-color-preview" style={{ background: previewColor }}><b>{form.color || "#5865F2"}</b><span>Color3 preview swatch</span></div>
                              : tool.kind === "richtext" ? <div className="production-preview-copy"><b style={{ color: form.startColor || "#58C9FF", fontWeight: form.bold ? 800 : 500, fontStyle: form.italic ? "italic" : "normal" }}>{currentPreviewText || "Community Builder"}</b><small>Preview is plain text; generated RichText is shown in the result.</small></div>
                                : tool.kind === "minecraft-motd" ? <div className="production-minecraft-preview"><small>CRAFTCORE SERVER · 1.21.x</small><b style={{ color: form.startColor || "#58C9FF" }}>{currentPreviewText || "CraftCore Server"}</b><span>A friendly place to build</span></div>
                                  : tool.kind === "meta-tags" || tool.kind === "serp" ? <div className="production-serp-preview"><small>example.com › guide</small><b>{form.title || "A helpful page title"}</b><p>{form.description || "A concise description of what visitors can do on this page."}</p></div>
                                    : tool.kind === "bpm" ? <div className="production-preview-copy"><b>Tap tempo</b><p>{tapTimes.length ? `${tapTimes.length} taps captured. Generate a result to calculate BPM.` : "Tap the beat in the input panel."}</p></div>
                                      : tool.kind === "timezone" ? <div className="production-preview-copy"><b>{dateTimeValue ? new Date(dateTimeValue).toLocaleString() : new Date().toLocaleString()}</b><p>Times are formatted using the browser's Internationalization API.</p></div>
                                        : previewUrl && file && <img className="production-result-image" src={previewUrl} alt="Selected local file preview" />}
          </section>
          <section className="production-panel production-result-panel" data-tour="production-result"><div className="production-panel-heading"><div><span>STEP 2</span><h2>Live result &amp; copy / download</h2></div>{result && <span className="production-local-badge">READY</span>}</div>
            {!result && <div className="production-result-empty"><span>✦</span><b>Your result will appear here</b><small>Choose Try Sample, review the input, then generate a local result.</small></div>}
            {result && <><div className="production-result-meta"><b>{result.filename || "output.txt"}</b><span>{result.mimeType || "text/plain"}{result.blob ? ` · ${formatBytes(result.blob.size)}` : ""}</span></div>{resultUrl && result.mimeType?.startsWith("image/") && <img className="production-result-image" src={resultUrl} alt="Generated output file" />}<pre className="production-output-text">{result.text}</pre><div className="production-result-actions"><button type="button" className="production-button production-button-primary" onClick={() => void copyText(result.copyText ?? result.text)}>Copy</button><button type="button" className="production-button production-button-secondary" onClick={() => downloadOutput()}>Download</button>{suite.slug === "ai-prompts" && <button type="button" className="production-button production-button-secondary" onClick={openToolResultInNishAIChat}>Open in Nish AI Chat ↗</button>}</div></>}
          </section>
        </div>
      </div>}
      <section className="production-howto" aria-labelledby="production-howto-heading"><div className="production-panel-heading"><div><span>GET STARTED</span><h2 id="production-howto-heading">How to use {tool.shortTitle}</h2></div><button className="production-button production-button-secondary" type="button" onClick={() => window.dispatchEvent(new CustomEvent("nish:replay-guided-tour", { detail: { id: `production-tool-${suite.slug}-${tool.slug}` } }))}>How to Use ↻</button></div><ol>{tool.guide.map((step, index) => <li key={index}>{step}</li>)}</ol><p className="production-note">The calculations and selected-file processing run in this browser. {PRODUCTION_PRESENCE_DISCLOSURE} {tool.kind === "youtube-thumbnail" && getProductionNetworkDisclosure("youtube-thumbnail")}{suite.slug === "ai-prompts" && "If you choose Open in Nish AI Chat, the selected prompt is handed off to that separate app; it is not submitted automatically."} Review the tool FAQs for these optional data flows and verify platform-specific limits before publishing generated output.</p><div className="production-faq-grid">{tool.faqs.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div></section>
    </main>
    <footer className="production-footer"><a href={getProductionPath(suite.slug)}>← {suite.shortTitle}</a><LegalPolicyLinks /></footer>
  </>;
}
