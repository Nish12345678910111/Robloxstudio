import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import { getBrowserToolRouteByPath, getBrowserToolRouteBySource } from "./browser-tools-catalog.js";
import { DISCORD_WEBHOOK_STUDIO_SEO } from "./discord-webhook-seo.js";
import { DISCORD_ADDITIONAL_TOOLS } from "./discordToolsRegistry.ts";

export const NISH_DISCORD_TOOLS_ORIGIN = NISH_DEVTOOLS_SITE_ORIGIN;
export const NISH_DISCORD_TOOLS_ROOT = "/nishdiscordtools";

const FAQ = {
  hub: [
    ["Do these tools send data to a Nish server?", "No. Builders, presets, image work, previews, and generated outputs run in your browser. The webhook sender and OG inspector can make direct browser requests to Discord or a public page when you choose; CORS may block those requests."],
    ["Where are saved presets stored?", "Presets stay in this browser's localStorage. They are not uploaded or synced, and browser storage can be cleared at any time."],
    ["Can I use these tools on a phone?", "Yes. The pages are responsive and work best in a current browser. Large local images may use more memory on mobile devices."],
  ],
  "webhook-sender": [
    ["Does the webhook URL leave my browser?", "The URL is used only by this page and is sent directly to Discord when you run a request. It is not stored on a Nish server. Local presets use this browser's localStorage."],
    ["Why can a webhook request fail in my browser?", "Discord or the browser may block direct cross-origin requests. This client-only tool has no proxy fallback. A CORS failure does not confirm whether a request reached Discord."],
    ["Are selected files stored in presets?", "No. Local files are sent only when you submit a request; they are not written to presets or JSON exports."],
  ],
  "poll-builder": [
    ["What does a Discord native poll payload include?", "It includes a poll question, two to ten answer choices, duration in hours, multiselect preference, and the poll layout type."],
    ["Can I post a poll from this page?", "Yes. After you press Send and confirm, your browser sends the webhook URL and generated poll payload directly to Discord. Discord receives the request and posted poll; no Nish proxy is used. The URL is not kept in saved poll presets. Browser CORS or Discord permissions may still block the request."],
    ["Can a native poll be edited later?", "Discord poll behavior depends on the channel and API permissions. Save or export the payload before posting if you need a reusable draft."],
  ],
  "og-preview-debugger": [
    ["Why does URL inspection report CORS?", "A page must allow browser cross-origin access before this client-only inspector can read its HTML. There is no server-side fetch or proxy. Paste HTML manually when direct access is blocked."],
    ["Does the preview exactly match every social app?", "No. It is a local approximation based on common Open Graph and Twitter card tags. Each platform can cache or interpret metadata differently."],
    ["Does this page crawl or store the URL?", "No. URL inspection starts only after you click Inspect and sends a direct browser GET to the selected public HTTPS URL. That site receives the URL path and query (the fragment is removed), your network address, and ordinary request metadata; browser cookies and the referrer are omitted. The request does not pass through a Nish proxy, and the tool does not store the page response on a server."],
  ],
  "timestamp-generator": [
    ["Which timestamp formats are available?", "The generator produces Discord's short time, long time, short date, long date, full date and time, and relative time tokens."],
    ["Will the timestamp display in each viewer's timezone?", "Discord renders timestamp markup using the viewer's local timezone and locale."],
    ["Can I enter a specific timezone?", "Choose a local date and time in your browser. The timestamp is converted to a Unix epoch that Discord can render for viewers."],
  ],
  "markdown-ansi-formatter": [
    ["What Discord Markdown is supported?", "The quick controls insert common bold, italic, underline, strike-through, spoiler, quote, code, and link syntax. The editor remains plain text."],
    ["How does ANSI formatting work?", "ANSI mode wraps text in a Discord ansi code block with a selected foreground color and optional style. Rendering depends on Discord client support."],
    ["Is Markdown rendered as HTML here?", "No. The preview is a safe text approximation and does not execute HTML or embedded scripts."],
  ],
  "bot-invite-calculator": [
    ["Does this tool create or install a bot?", "No. It builds a Discord OAuth2 authorization URL. Discord controls the consent screen and the selected server permissions."],
    ["Should I grant Administrator permission?", "Only if the bot genuinely needs it and you trust its code. Prefer the smallest permission set that supports the bot's features."],
    ["Are client IDs or scopes sent anywhere?", "They remain in this page until you choose to open or copy the generated Discord authorization URL."],
  ],
  "snowflake-decoder": [
    ["What information is in a Discord snowflake?", "The ID encodes a millisecond timestamp plus internal worker, process, and increment fields. The decoder does not look up the associated account or message."],
    ["Can I decode another Discord ID type?", "Yes. User, message, channel, role, and other Discord snowflakes share the same timestamp layout."],
    ["Does decoding contact Discord?", "No. The calculation uses only the ID you enter and runs locally in your browser."],
  ],
  "asset-resizer": [
    ["Are images uploaded?", "No. The selected image is decoded, resized, and exported entirely in your browser."],
    ["Which formats can I export?", "PNG, JPEG, and WebP are offered. Actual support depends on the browser's canvas encoder."],
    ["Why are output dimensions capped?", "Large canvas allocations can exhaust device memory. The tool validates dimensions and pixel count before drawing."],
  ],
  "server-structure-planner": [
    ["Does the planner create Discord channels?", "No. It creates a local plan you can review and export; it does not call Discord or change a server."],
    ["How do I enter categories and channels?", "Use a line beginning with ## for a category, then list channels using - #channel-name: optional topic. Channels before a category go under General."],
    ["Can I import the plan into Discord automatically?", "No. Review the exported structure and create channels through Discord's own interface or an authorized bot you manage."],
  ],
};

const entries = [
  { slug: "webhook-sender", title: "Discord Webhook Sender & Embed Builder", shortTitle: "Webhook Sender", category: "Messaging", description: "Compose and preview Discord webhook messages, embeds, attachments, and local presets, then send requests directly from your browser.", icon: "↗" },
  { slug: "poll-builder", title: "Discord Native Poll Builder", shortTitle: "Poll Builder", category: "Messaging", description: "Build a native Discord poll payload with question, answers, duration, multiselect, and a visual preview. Copy JSON or send directly to Discord.", icon: "◉" },
  { slug: "og-preview-debugger", title: "Discord OG & Embed Preview Debugger", shortTitle: "OG Debugger", category: "Preview & Formatting", description: "Inspect common Open Graph and Twitter card tags, test a browser-only URL request, paste HTML when CORS blocks access, and preview share cards locally.", icon: "▧" },
  { slug: "timestamp-generator", title: "Discord Timestamp Generator", shortTitle: "Timestamps", category: "Time & IDs", description: "Convert a local date and time into Discord timestamp markup for short, long, date, full, and relative displays.", icon: "◷" },
  { slug: "markdown-ansi-formatter", title: "Discord Markdown & ANSI Formatter", shortTitle: "Markdown / ANSI", category: "Preview & Formatting", description: "Create common Discord Markdown, format colored ANSI code blocks, and preview message text safely in the browser.", icon: "⌘" },
  { slug: "bot-invite-calculator", title: "Discord Bot Invite & Permissions Calculator", shortTitle: "Bot Invite Calculator", category: "Bots & Servers", description: "Select OAuth2 scopes and the smallest useful bot permissions, calculate the permission bitfield, and build a Discord invite URL.", icon: "⚑" },
  { slug: "snowflake-decoder", title: "Discord Snowflake ID Decoder", shortTitle: "Snowflake Decoder", category: "Time & IDs", description: "Decode a Discord snowflake locally to its creation timestamp, worker ID, process ID, and increment without a network lookup.", icon: "#" },
  { slug: "asset-resizer", title: "Discord Asset Resizer", shortTitle: "Asset Resizer", category: "Images & Assets", description: "Resize a local image for Discord avatars, banners, stickers, and embeds, preview the result, and export PNG, JPEG, or WebP.", icon: "⌗" },
  { slug: "server-structure-planner", title: "Discord Server Structure Planner", shortTitle: "Server Planner", category: "Bots & Servers", description: "Plan Discord categories, channels, and topics from a simple outline, review a visual tree, and export Markdown or JSON locally.", icon: "☷" },
].map((entry, index) => Object.freeze({ ...entry, number: index + 1, faqs: FAQ[entry.slug] }));

export const NISH_DISCORD_TOOLS = Object.freeze([
  ...entries,
  ...DISCORD_ADDITIONAL_TOOLS.map((entry, index) => Object.freeze({ ...entry, number: entries.length + index + 1 })),
]);
export const NISH_DISCORD_TOOL_BY_SLUG = new Map(NISH_DISCORD_TOOLS.map(tool => [tool.slug, tool]));
const DISCORD_TOOL_ALIASES = Object.freeze({
  "discord-webhook-sender": "webhook-sender",
  "native-poll-builder": "poll-builder",
  "discord-poll-builder": "poll-builder",
  "og-embed-debugger": "og-preview-debugger",
  "discord-og-debugger": "og-preview-debugger",
  "open-graph-debugger": "og-preview-debugger",
  "discord-timestamp-maker": "timestamp-generator",
  "discord-markdown-ansi-formatter": "markdown-ansi-formatter",
  "discord-bot-invite-calculator": "bot-invite-calculator",
  "discord-snowflake-decoder": "snowflake-decoder",
  "discord-asset-resizer": "asset-resizer",
  "discord-server-structure-planner": "server-structure-planner",
});
export function resolveNishDiscordToolSlug(slug) {
  const value = String(slug || "").trim().replace(/^\/+|\/+$/g, "").toLowerCase();
  const requestedRoute = getBrowserToolRouteByPath(`${NISH_DISCORD_TOOLS_ROOT}/${value}`);
  if (requestedRoute?.source.type === "discord") return requestedRoute.source.slug;
  return DISCORD_TOOL_ALIASES[value] || value;
}

export function getNishDiscordToolPath(slug) {
  const resolved = resolveNishDiscordToolSlug(slug);
  if (!NISH_DISCORD_TOOL_BY_SLUG.has(resolved)) return null;
  const requestedRoute = getBrowserToolRouteBySource("discord", { slug: resolved });
  return requestedRoute?.path || `${NISH_DISCORD_TOOLS_ROOT}/${encodeURIComponent(resolved)}`;
}

export const NISH_DISCORD_TOOL_CATEGORIES = Object.freeze(["All", ...new Set(NISH_DISCORD_TOOLS.map(tool => tool.category))]);

function faqSchema(tool) {
  const entries = tool.faqs.map(([question, answer]) => ({
    "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: answer },
  }));
  return { "@type": "FAQPage", mainEntity: entries };
}

export function getNishDiscordToolSeo(slug = "") {
  const resolvedSlug = resolveNishDiscordToolSlug(slug);
  const tool = NISH_DISCORD_TOOL_BY_SLUG.get(resolvedSlug);
  if (tool?.slug === "webhook-sender") return DISCORD_WEBHOOK_STUDIO_SEO;
  const isHub = !tool;
  const title = isHub ? `Nish Discord Tools | ${NISH_DISCORD_TOOLS.length} Free Browser-Based Discord Tools` : `${tool.shortTitle} | Nish Discord Tools`;
  const description = isHub
    ? `Explore ${NISH_DISCORD_TOOLS.length} browser-first Discord tools for webhooks, embeds, polls, bot development, server planning, images, and formatting. Local tools do not use a Nish API or database.`
    : tool.description;
  const canonical = `${NISH_DISCORD_TOOLS_ORIGIN}${isHub ? NISH_DISCORD_TOOLS_ROOT : getNishDiscordToolPath(tool.slug)}`;
  const page = {
    "@type": isHub ? "CollectionPage" : "SoftwareApplication",
    name: isHub ? "Nish Discord Tools" : tool.title,
    description,
    url: canonical,
    ...(tool ? {
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Any device with a modern web browser",
      browserRequirements: "A current browser with JavaScript enabled.",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    } : {}),
  };
  const breadcrumb = {
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Nish Productions", item: `${NISH_DISCORD_TOOLS_ORIGIN}/home` },
      { "@type": "ListItem", position: 2, name: "Nish Discord Tools", item: `${NISH_DISCORD_TOOLS_ORIGIN}${NISH_DISCORD_TOOLS_ROOT}` },
      ...(tool ? [{ "@type": "ListItem", position: 3, name: tool.shortTitle, item: canonical }] : []),
    ],
  };
  return Object.freeze({
    title,
    description,
    keywords: ["Discord tools", "Discord webhook", "Discord embed builder", "Discord poll builder", "Discord timestamp", "Discord snowflake decoder", "browser-only Discord tools", ...(tool ? [tool.shortTitle, tool.category, tool.slug.replaceAll("-", " "), ...(tool.keywords || [])] : [])],
    canonical,
    siteName: "Nish Productions",
    jsonLd: { "@context": "https://schema.org", "@graph": [page, breadcrumb, faqSchema(tool || { faqs: FAQ.hub })] },
  });
}
