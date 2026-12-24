export const BROWSER_TOOLS_ORIGIN = "https://nishproductions.pages.dev";

const questions = (title, description) => Object.freeze([
  Object.freeze([`How do I use ${title}?`, `Enter or choose the input, run the tool, and review its result. ${description} If the tool offers an external request, check its destination and data before submitting.`]),
  Object.freeze([`Where does ${title} send my data?`, "The workbench runs in this browser and does not relay your input through a Nish data-processing proxy. Some tools can send a direct request to a third-party service or load a remote preview when you choose that action; the destination may receive the URL and request data. Read the tool-specific description before continuing."]),
]);

const CREATOR_TOOL_SLUGS = new Set(["luau-auditor", "easing-studio", "mc-gradient", "roblox-colors", "audio-studio", "sprite-packer", "srt-formatter", "yt-preview", "font-generator", "ascii-art"]);

const route = (family, slug, title, description, source, keywords = [], overrides = {}) => {
  const path = `/${family}/${slug}`;
  const shortTitle = title;
  const typeLabel = family === "nishdiscordtools" ? "Discord" : family === "devtools" ? "DevTools" : "Browser Tools";
  const category = overrides.category || (family === "nishdiscordtools" ? "Discord" : family === "devtools" ? "Developer Tools" : family === "tools" ? (CREATOR_TOOL_SLUGS.has(slug) ? "Roblox & Creator" : "Everyday & Operations") : "Browser Tools");
  return Object.freeze({
    path, slug, family, title, shortTitle, description, source: Object.freeze(source), category,
    icon: family === "nishdiscordtools" ? "◈" : family === "devtools" ? "⌘" : "✦",
    keywords: Object.freeze([...new Set([title, slug.replaceAll("-", " "), typeLabel, "browser-based utility", "client-side tool", ...keywords])]),
    guide: Object.freeze(overrides.guide || [
      `Choose a sample or enter the values for ${title.toLowerCase()}.`,
      "Run the tool and check its validation notes and browser-generated preview.",
      "Copy or download the result when it looks right. If the tool offers a direct external request or remote preview, review its destination and data first.",
    ]),
    faqs: Object.freeze(overrides.faqs || questions(title, description)),
    clientOnly: true,
  });
};

const definitions = [
  // Discord: these nine routes become the canonical short paths for existing Discord utilities.
  route("nishdiscordtools", "webhook", "Discord Webhook Studio", "Compose and preview webhook messages, embeds, and attachments, then send requests directly from your browser to Discord.", { type: "discord", slug: "webhook-sender" }, ["embed builder", "direct browser fetch"]),
  route("nishdiscordtools", "poll-builder", "Discord Poll Builder", "Build a native Discord poll, preview its JSON, and optionally send it directly to Discord from this browser.", { type: "discord", slug: "poll-builder" }, ["native poll", "webhook"]),
  route("nishdiscordtools", "timestamps", "Discord Timestamp Converter", "Convert local dates and times into Discord timestamp markup for localized dates, times, and relative displays.", { type: "discord", slug: "timestamp-generator" }, ["unix timestamp", "discord markup"]),
  route("nishdiscordtools", "markdown", "Discord Markdown Formatter", "Format Discord Markdown and ANSI message text with a safe preview and copy-ready output.", { type: "discord", slug: "markdown-ansi-formatter" }, ["ansi", "message formatting"]),
  route("nishdiscordtools", "bot-invite", "Discord Bot Invite Calculator", "Select OAuth2 scopes and least-privilege bot permissions, calculate the permission bitfield, and build an invite URL.", { type: "discord", slug: "bot-invite-calculator" }, ["oauth2", "permissions"]),
  route("nishdiscordtools", "snowflake", "Discord Snowflake Decoder", "Decode a Discord snowflake into its timestamp and internal ID fields locally, without looking up the associated account.", { type: "discord", slug: "snowflake-decoder" }, ["discord id", "timestamp"]),
  route("nishdiscordtools", "og-debugger", "Discord Open Graph Debugger", "Inspect Open Graph and Twitter card tags with a direct browser request or pasted HTML, then preview the share card locally.", { type: "discord", slug: "og-preview-debugger" }, ["open graph", "social card", "cors"]),
  route("nishdiscordtools", "server-templates", "Discord Server Template Planner", "Plan Discord categories and channels from an outline, review the structure, and export a local Markdown or JSON draft.", { type: "discord", slug: "server-structure-planner" }, ["server layout", "channel planner"]),
  route("nishdiscordtools", "bio-formatter", "Discord Bio & Channel Name Formatter", "Decorate Discord bios and channel names with Unicode dividers, small caps, superscripts, and copy-ready text styles.", { type: "discord", slug: "symbol-fancy-text" }, ["unicode", "bio symbols"]),

  // DevTools: canonical browser routes map to existing processors rather than duplicating tools.
  route("devtools", "curl-converter", "cURL Converter", "Parse a cURL command and convert its request details into JavaScript fetch or Python requests starter code.", { type: "devtool", slug: "curl-code-converter" }, ["curl to fetch", "curl to python"]),
  route("devtools", "image-converter", "Image Format Converter", "Convert a local image between PNG, JPEG, WebP, and ICO formats without uploading the original.", { type: "devtool", slug: "image-converter" }, ["png", "jpg", "webp"]),
  route("devtools", "json-tools", "JSON Formatter & Validator", "Validate JSON and pretty-print or minify it locally, with a clear parser error for invalid input.", { type: "devtool", slug: "json-formatter-validator" }, ["json beautifier", "json minifier"]),
  route("devtools", "jwt-decoder", "JWT Decoder", "Decode a JSON Web Token header and payload in your browser; decoding does not verify its signature.", { type: "devtool", slug: "jwt-decoder" }, ["jwt inspector", "token decoder"]),
  route("devtools", "regex-tester", "Regular Expression Tester", "Test JavaScript regular expressions against local text and inspect matches, captures, and indices.", { type: "devtool", slug: "regex-tester" }, ["pattern tester", "match extractor"]),
  route("devtools", "base64", "Base64 Encoder & Decoder", "Encode text or local files to Base64, or decode Base64 into a local preview and downloadable file.", { type: "devtool", slug: "base64" }, ["file encoder", "base64 decoder"]),
  route("devtools", "url-encoder", "URL Encoder & Decoder", "Percent-encode and decode URL components or full URLs locally, with no network request.", { type: "devtool", slug: "url-encoder" }, ["percent encoding", "query string"]),
  route("devtools", "uuid-generator", "UUID Generator", "Generate secure random UUID v4 values in bulk with browser cryptography.", { type: "devtool", slug: "uuid-generator" }, ["uuid v4", "random id"]),
  route("devtools", "hash-generator", "Hash Generator", "Create SHA and MD5 digests for text or a local file using browser-side cryptography.", { type: "devtool", slug: "hash-generator" }, ["sha-256", "file checksum"]),
  route("devtools", "csv-json-converter", "CSV & JSON Converter", "Convert arrays of JSON objects to quoted CSV or parse CSV rows into JSON in your browser.", { type: "devtool", slug: "json-csv" }, ["csv to json", "json to csv"]),
  route("devtools", "code-minifier", "HTML, CSS & JavaScript Minifier", "Format or minify HTML, CSS, and JavaScript source locally without executing it or contacting a server.", { type: "devtool", slug: "html-css-js-minifier-beautifier" }, ["code formatter", "source minifier"]),
  route("devtools", "sql-formatter", "SQL Formatter", "Format SQL queries into readable clauses and indentation without executing a query or connecting to a database.", { type: "devtool", slug: "sql-formatter" }, ["sql beautifier", "query formatter"]),

  // Roblox, creator, and media routes.
  route("tools", "luau-auditor", "Roblox Luau Auditor", "Review Luau source locally for common security, reliability, and performance footguns with line-numbered suggestions.", { type: "custom", key: "luau-auditor" }, ["roblox studio", "static analysis"], {
    guide: ["Paste a Script or LocalScript, or load the sample to see common review findings.", "Run the local static checks and follow each line-numbered suggestion in Roblox Studio.", "Copy the report for your code review. The auditor never executes Luau and is not a compiler or a security guarantee."],
    faqs: [
      ["Does the auditor run or upload my code?", "No. It scans the text in this browser tab using simple static patterns. It does not execute code, call a server, or upload the source."],
      ["Does a clean report prove my Roblox script is safe?", "No. These heuristics cover common patterns only and can miss issues or flag intentional code. Review permissions, test in Roblox Studio, and validate every server request."],
    ],
  }),
  route("tools", "easing-studio", "Roblox Easing Studio", "Preview Roblox TweenService easing styles and directions, then copy a matching TweenInfo.new example.", { type: "production", suiteSlug: "bloxforge", toolSlug: "tween-easing-previewer" }, ["TweenService", "animation"]),
  route("tools", "mc-gradient", "Minecraft MOTD Gradient Studio", "Build a Minecraft server-list gradient and export MiniMessage and legacy RGB section-code examples locally.", { type: "production", suiteSlug: "minecraft-tools", toolSlug: "motd-gradient-studio" }, ["minecraft motd", "MiniMessage"]),
  route("tools", "roblox-colors", "Roblox Color3 Converter", "Convert HEX and RGB colors into Roblox Color3 code and a familiar BrickColor reference.", { type: "production", suiteSlug: "bloxforge", toolSlug: "color3-converter" }, ["Color3.fromRGB", "BrickColor"]),
  route("tools", "audio-studio", "Browser Audio Studio", "Convert a local audio file to browser-supported WAV, MP3, or OGG output without uploading the source.", { type: "devtool", slug: "audio-converter" }, ["audio converter", "local audio"]),
  route("tools", "sprite-packer", "Sprite Sheet Packer", "Pack local image files into a uniformly spaced sprite sheet and export a JSON frame map in this browser.", { type: "devtool", slug: "sprite-sheet-packer" }, ["sprite atlas", "game assets"]),
  route("tools", "srt-formatter", "SRT Subtitle Formatter", "Convert SRT and WebVTT subtitle text and shift cue timestamps forward or backward locally.", { type: "devtool", slug: "subtitle-converter" }, ["subtitle converter", "VTT"]),
  route("tools", "yt-preview", "YouTube & Social Thumbnail Previewer", "Preview a downloaded YouTube or social image in common crops and safe zones. The image is opened locally and is never uploaded.", { type: "devtool", slug: "thumbnail-previewer" }, ["video preview", "thumbnail tester", "safe-zone"]),
  route("tools", "font-generator", "Fancy Font Generator", "Turn plain text into copy-ready Unicode font styles and decorative lettering in your browser.", { type: "devtool", slug: "fancy-font-generator" }, ["unicode fonts", "text styles"]),
  route("tools", "ascii-art", "ASCII Art Generator", "Create a fixed-width text banner from a short phrase and copy or download the plain-text result.", { type: "devtool", slug: "ascii-art-generator" }, ["text banner", "monospace art"]),

  // Everyday and operations tools.
  route("tools", "cron-studio", "Cron Expression Studio", "Build and explain a five-field cron expression locally; this tool does not schedule or execute jobs.", { type: "devtool", slug: "cron-expression-builder" }, ["cron builder", "schedule expression"]),
  route("tools", "prompt-builder", "System Prompt Builder", "Combine a role, goal, rules, tone, and output format into a structured reusable system prompt.", { type: "production", suiteSlug: "ai-prompts", toolSlug: "system-prompt-builder" }, ["AI prompt", "system instructions"]),
  route("tools", "password-generator", "Secure Password Generator", "Generate a random password with configurable length and character groups using browser cryptography.", { type: "devtool", slug: "password-generator" }, ["random password", "password strength"]),
  route("tools", "qr-code-generator", "QR Code Generator", "Create a downloadable PNG or SVG QR code from local text or a URL using a browser-side encoder.", { type: "devtool", slug: "qr-generator" }, ["qr png", "qr svg"]),
  route("tools", "word-counter", "Word & Character Counter", "Count words, characters, lines, grapheme clusters, and UTF-8 bytes without sending text anywhere.", { type: "devtool", slug: "word-counter" }, ["line counter", "byte count"]),
  route("tools", "case-converter", "Text Case Converter", "Convert text to camel, Pascal, snake, kebab, title, upper, lower, or slug case locally.", { type: "devtool", slug: "case-converter" }, ["slug converter", "string case"]),
  route("tools", "diff-checker", "Text Diff Checker", "Compare two text versions and review a line-by-line diff generated in your browser.", { type: "devtool", slug: "text-diff" }, ["text compare", "code diff"]),
  route("tools", "markdown-editor", "Markdown Editor & Preview", "Write Markdown, inspect a safe local preview, and export a standalone HTML or plain-text result.", { type: "devtool", slug: "markdown-preview" }, ["markdown to html", "live preview"]),
  route("tools", "color-picker", "Browser Color Picker", "Choose a color with a native browser picker and inspect HEX, RGB, HSL, and contrast values locally.", { type: "devtool", slug: "color-converter" }, ["hex color", "rgb hsl"]),
  route("tools", "css-generator", "CSS Gradient Generator", "Design a linear or radial CSS gradient with a live preview and copy-ready CSS output.", { type: "devtool", slug: "css-gradient-generator" }, ["css background", "gradient builder"]),
  route("tools", "pomodoro-timer", "Pomodoro Focus Timer", "Run a focus-and-break timer with adjustable sessions and optional local sound in this browser tab.", { type: "devtool", slug: "pomodoro-timer" }, ["focus timer", "productivity"]),
  route("tools", "unit-converter", "Unit Converter", "Convert common storage, time, CSS length, and network-speed units using explicit unit bases.", { type: "devtool", slug: "unit-converter" }, ["measurement converter", "data units"]),
  route("tools", "calculators", "Everyday Calculator", "Evaluate safe arithmetic and scientific expressions locally, with common functions and degree or radian input.", { type: "devtool", slug: "scientific-calculator" }, ["scientific calculator", "math calculator"]),
  route("tools", "seo-generator", "SEO Metadata Generator", "Generate Open Graph and Twitter Card tags from page details and copy the markup for your site head.", { type: "production", suiteSlug: "webcraft-tools", toolSlug: "open-graph-meta-generator" }, ["meta tags", "social preview"]),
  route("tools", "lorem-generator", "Lorem Ipsum Generator", "Generate placeholder words, sentences, or paragraphs with adjustable length for drafts and layouts.", { type: "devtool", slug: "lorem-ipsum-generator" }, ["dummy text", "placeholder copy"]),
  route("tools", "timestamp-converter", "Timestamp Converter", "Convert Unix seconds or milliseconds to readable dates, or convert a date into Unix timestamps.", { type: "devtool", slug: "timestamp-converter" }, ["unix time", "epoch converter"]),
  route("tools", "cidr-calculator", "IPv4 CIDR Calculator", "Calculate an IPv4 network, mask, broadcast address, and usable host range from CIDR notation.", { type: "devtool", slug: "ipv4-cidr-calculator" }, ["subnet calculator", "network range"]),
  route("tools", "http-codes", "HTTP Status Code Reference", "Search common HTTP response codes and read concise explanations and usage notes in your browser.", { type: "devtool", slug: "http-status-reference" }, ["status codes", "http reference"]),
  route("tools", "aspect-ratio", "Aspect Ratio Calculator", "Calculate and compare image dimensions for common video, social, and design aspect ratios.", { type: "devtool", slug: "aspect-ratio-resolution-calc" }, ["resolution calculator", "image dimensions"]),
  route("tools", "randomizer", "Randomizer Wheel", "Pick a random item from a local list with a weighted or equal-chance browser-side draw.", { type: "devtool", slug: "decision-wheel-spinner" }, ["random picker", "choice wheel"]),
];

export const BROWSER_TOOL_ROUTES = Object.freeze(definitions);
export const BROWSER_TOOL_ROUTE_COUNT = BROWSER_TOOL_ROUTES.length;
export const BROWSER_TOOL_PATHS = Object.freeze(BROWSER_TOOL_ROUTES.map(item => item.path));
export const BROWSER_TOOL_BY_PATH = new Map(BROWSER_TOOL_ROUTES.map(item => [item.path, item]));

const routeBySource = new Map();
for (const item of BROWSER_TOOL_ROUTES) {
  const source = item.source;
  const key = source.type === "production" ? `production:${source.suiteSlug}/${source.toolSlug}` : `${source.type}:${source.slug || source.key}`;
  if (routeBySource.has(key)) throw new Error(`More than one browser route uses ${key}.`);
  routeBySource.set(key, item);
}

export function normalizeBrowserToolPath(pathname) {
  const value = String(pathname || "").split(/[?#]/, 1)[0].toLowerCase().replace(/\/+$/, "");
  return value || "/";
}

export function getBrowserToolRouteByPath(pathname) {
  return BROWSER_TOOL_BY_PATH.get(normalizeBrowserToolPath(pathname)) || null;
}

export function getBrowserToolRouteBySource(type, source = {}) {
  const key = type === "production"
    ? `production:${String(source.suiteSlug || "")}/${String(source.toolSlug || "")}`
    : `${type}:${String(source.slug || source.key || "")}`;
  return routeBySource.get(key) || null;
}

function routeFaqSchema(items) {
  return { "@type": "FAQPage", mainEntity: items.map(([name, answer]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text: answer } })) };
}

export function getBrowserToolSeo(itemOrPath) {
  const item = typeof itemOrPath === "string" ? getBrowserToolRouteByPath(itemOrPath) : itemOrPath;
  if (!item) return null;
  const canonical = `${BROWSER_TOOLS_ORIGIN}${item.path}`;
  const title = item.source.type === "devtool"
    ? `Free Online ${item.title} - Nish DevTools`
    : `${item.title} | Nish Productions`;
  const description = item.description.length <= 160 ? item.description : `${item.description.slice(0, 156).replace(/\s+\S*$/, "")}…`;
  const keywords = [...new Set(item.keywords)].slice(0, 14);
  const parentPath = item.family === "nishdiscordtools" ? "/nishdiscordtools" : item.family === "devtools" ? "/nishdevtools" : "/home/productions";
  const parentName = item.family === "nishdiscordtools" ? "Discord Tools" : item.family === "devtools" ? "DevTools" : "All Productions";
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "SoftwareApplication", name: item.title, description, url: canonical, applicationCategory: item.category === "Discord" ? "DeveloperApplication" : "UtilitiesApplication", operatingSystem: "Any modern web browser", browserRequirements: "JavaScript enabled", isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } },
      { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Nish Productions", item: `${BROWSER_TOOLS_ORIGIN}/home` }, { "@type": "ListItem", position: 2, name: parentName, item: `${BROWSER_TOOLS_ORIGIN}${parentPath}` }, { "@type": "ListItem", position: 3, name: item.title, item: canonical }] },
      routeFaqSchema(item.faqs),
      { "@type": "HowTo", name: `How to use ${item.title}`, step: item.guide.map((text, index) => ({ "@type": "HowToStep", position: index + 1, name: `Step ${index + 1}`, text })) },
    ],
  };
  return Object.freeze({ title, description, keywords, canonical, siteName: "Nish Productions", jsonLd, faqs: item.faqs, guide: item.guide, pageTitle: item.title, shortTitle: item.shortTitle, route: item });
}
