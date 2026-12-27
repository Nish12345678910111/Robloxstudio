import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import { getBrowserToolRouteBySource, getBrowserToolSeo } from "./browser-tools-catalog.js";
import { NISH1_PRODUCTION_SUITES } from "./nish1-production-catalog.js";
import { PRODUCTION_PRESENCE_DISCLOSURE } from "./production-presence-disclosure.js";
import { getProductionNetworkDisclosure } from "./production-network-disclosures.js";

export type ProductionToolDefinition = {
  slug: string;
  title: string;
  shortTitle: string;
  description: string;
  kind: string;
  keywords: readonly string[];
  guide: readonly string[];
  faqs: readonly (readonly [string, string])[];
  clientOnly: true;
  experience?: string;
};

export type ProductionSuiteDefinition = {
  slug: string;
  title: string;
  shortTitle: string;
  description: string;
  category: "Gaming" | "AI & Creators" | "Developer & Security" | "Web & Design";
  icon: string;
  tools: readonly ProductionToolDefinition[];
  faqs?: readonly (readonly [string, string])[];
};

const PROMPT_HANDOFF_KINDS = new Set(["prompt-library", "system-prompt", "schema-builder", "image-prompt", "few-shot", "prompt-compare", "prompt-chain", "bug-prompt", "persona", "constraint-library"]);

function buildProductionToolFlowFaq(kind: string): string {
  if (["api-tester", "api-response-viewer", "youtube-thumbnail"].includes(kind)) {
    return getProductionNetworkDisclosure(kind);
  }
  if (PROMPT_HANDOFF_KINDS.has(kind)) {
    return "Choosing Open in Nish AI Chat explicitly hands the selected prompt to that separate account-backed app in this browser; it is not submitted automatically. If you send it from chat, that service processes the request with its configured AI providers.";
  }
  return "This tool's calculations and file operations do not make a direct external request. Any optional remote preview or handoff is described before you use it.";
}

function makeTool(slug: string, title: string, description: string, kind: string, keywords: string[] = []): ProductionToolDefinition {
  const shortTitle = title.split(/[—–(]/)[0].trim();
  return Object.freeze({
    slug, title, shortTitle, description, kind,
    keywords: Object.freeze([...new Set([title, shortTitle, slug.replaceAll("-", " "), ...keywords])]),
    guide: Object.freeze([
      `Start with ${shortTitle.toLowerCase()}: ${description}`,
      "Enter or choose your values in the first panel. Use the sample button if you want a safe example.",
      "Review the result on this device, then copy it or download a local file. Read the data-flow note for any optional preview or handoff.",
    ]),
    faqs: Object.freeze([
      Object.freeze([`How do I use ${shortTitle}?`, `Enter the values shown in the form, review the result, then copy or download it. ${description}`] as const),
      Object.freeze([`Where is ${shortTitle} data processed?`, `The tool's calculations and selected-file operations run in this browser. ${PRODUCTION_PRESENCE_DISCLOSURE}`] as const),
      Object.freeze(["Can an optional action send data elsewhere?", buildProductionToolFlowFaq(kind)] as const),
      Object.freeze([`Can I rely on ${shortTitle}'s result without checking it?`, "Treat the output as a practical starting point. Review the result and verify details that depend on current platform rules, professional guidance, or your own configuration before using it." ] as const),
    ]),
    clientOnly: true as const,
  });
}

const BLOXFORGE: ProductionSuiteDefinition = Object.freeze({
  slug: "bloxforge", title: "Nish BloxForge", shortTitle: "BloxForge",
  description: "Practical Roblox Studio helpers for Luau, Color3, creator payouts, templates, rigs, UI sizing, assets, and rich text.",
  category: "Gaming", icon: "◈",
  tools: Object.freeze([
    makeTool("luau-formatter", "Luau Code Beautifier & Minifier", "Indent and compact Luau source locally, with bracket-balance checks and a readable output preview.", "luau", ["Roblox Luau formatter", "Luau minifier"]),
    makeTool("color3-converter", "Roblox Color3, BrickColor & Hex Converter", "Convert HEX and RGB colors into Color3.fromRGB, Color3.new, Color3.fromHex, and a nearest familiar BrickColor label.", "color3", ["Roblox Color3 converter", "BrickColor hex"]),
    makeTool("robux-tax-devex", "Robux 30% Marketplace Tax & DevEx Calculator", "Estimate a buyer price, the creator's approximate 70% marketplace proceeds, and a configurable DevEx USD estimate.", "robux", ["Robux tax calculator", "DevEx calculator"]),
    makeTool("clothing-template-previewer", "Shirt, Pants & Decal Template Previewer", "Load a local 585×559 clothing template and inspect a simple R6/R15 UV guide overlay without uploading the image.", "clothing-template", ["Roblox clothing template preview"]),
    makeTool("rig-reference-guide", "R6 & R15 Rig Joint, Attachment & Motor6D Reference", "Explore common R6 and R15 body-part names, joint connections, attachment labels, and reference dimensions.", "rig-reference", ["Roblox R6 R15 reference"]),
    makeTool("tween-easing-previewer", "TweenService EasingStyle & Direction Visualizer", "Animate a local shape with Roblox easing styles and directions, then copy a matching TweenInfo.new example.", "tween", ["Roblox TweenService easing preview"]),
    makeTool("udim2-calculator", "UDim2 Scale vs. Offset Responsive GUI Calculator", "Convert a pixel target and parent size into UDim2 scale and offset values for responsive Roblox UI layouts.", "udim2", ["Roblox UDim2 calculator"]),
    makeTool("datastore-budget-estimator", "DataStore Request & 4 MB Key Size Estimator", "Measure UTF-8 JSON bytes, compare against a 4 MiB reference ceiling, and estimate request-budget usage from your inputs.", "datastore", ["Roblox DataStore size calculator"]),
    makeTool("id-uri-formatter", "Roblox Asset ID & rbxassetid:// Batch Formatter", "Extract numeric asset IDs from pasted numbers and Roblox links, and format them as reusable rbxassetid:// references.", "asset-ids", ["Roblox asset ID formatter"]),
    makeTool("gamepass-badge-resizer", "Circular Gamepass & Badge Icon Cropper", "Crop a local image to a circular safe-zone preview and export a crisp 512×512 PNG on your device.", "icon-crop", ["Roblox gamepass icon resizer"]),
    makeTool("group-payout-splitter", "Studio Team Revenue & Percentage Split Calculator", "Split an entered Robux pool across collaborators using percentages, with rounding and remainder checks.", "payout", ["Roblox group payout calculator"]),
    makeTool("chat-tag-richtext", "Roblox RichText & Gradient Chat Tag Generator", "Create safe RichText font, bold, and italic snippets with a two-color text gradient preview.", "richtext", ["Roblox RichText generator"]),
  ]),
});

const CRAFTCORE: ProductionSuiteDefinition = Object.freeze({
  slug: "minecraft-tools", title: "Nish CraftCore — Minecraft Server & Command Suite", shortTitle: "CraftCore",
  description: "A local Minecraft toolkit for server MOTDs, commands, coordinates, banner patterns, server properties, JSON text, ticks, armor trims, and planning.",
  category: "Gaming", icon: "▦",
  tools: Object.freeze([
    makeTool("motd-gradient-studio", "Minecraft MOTD Gradient Studio", "Build RGB, MiniMessage, and legacy section-code MOTDs with a multiplayer server-list preview.", "minecraft-motd", ["Minecraft MOTD generator", "MiniMessage gradient"]),
    makeTool("give-summon-builder", "Minecraft /give & /summon Command Builder", "Compose common give and summon commands with item, count, custom name, lore, and enchantment inputs.", "minecraft-command", ["Minecraft give command generator"]),
    makeTool("nether-portal-calculator", "Overworld ↔ Nether Portal Coordinate Linker", "Convert Overworld and Nether X/Z positions at the 8:1 scale while preserving the selected Y level.", "nether", ["Minecraft Nether coordinate calculator"]),
    makeTool("banner-pattern-designer", "Minecraft Banner Pattern Designer", "Stack dye and pattern layers in a local banner preview and export a Java give-command starter.", "banner", ["Minecraft banner pattern generator"]),
    makeTool("server-properties-builder", "Minecraft server.properties Builder", "Set friendly server options and export a plain-text server.properties file for manual review.", "server-properties", ["Minecraft server properties generator"]),
    makeTool("json-tellraw-builder", "Minecraft /tellraw & /title JSON Text Builder", "Create styled Minecraft text components with color, bold, italic, hover text, and copy-ready JSON commands.", "tellraw", ["Minecraft tellraw JSON generator"]),
    makeTool("tick-real-time-converter", "Minecraft Tick & Real-Time Converter", "Convert game ticks, redstone ticks, and seconds at 20 game ticks per second.", "ticks", ["Minecraft ticks to seconds converter"]),
    makeTool("armor-trim-previewer", "Minecraft Armor Trim Material & Pattern Explorer", "Compare common trim pattern and material names in a local preview, then export a reference list.", "armor-trim", ["Minecraft armor trim previewer"]),
    makeTool("whitelist-ops-json", "Minecraft whitelist.json & ops.json Validator", "Format and validate whitelist or operator JSON lists locally, with clear row-level errors.", "minecraft-json", ["Minecraft whitelist.json validator"]),
    makeTool("ram-player-calculator", "Minecraft Server RAM & Startup Flags Estimator", "Estimate a planning RAM range from player count and workload, with sample Java flags for review.", "minecraft-ram", ["Minecraft server RAM calculator"]),
    makeTool("world-border-chunk-calc", "Minecraft World Border & Chunk Pre-Generation Estimator", "Estimate square area, chunk count, and storage planning from a world-border radius.", "world-border", ["Minecraft chunk calculator"]),
    makeTool("potion-firework-builder", "Minecraft Potion & Firework Command Builder", "Create a version-labeled example potion or firework command from safe preset fields.", "minecraft-special-command", ["Minecraft potion command generator"]),
  ]),
});

const PROMPTVAULT: ProductionSuiteDefinition = Object.freeze({
  slug: "ai-prompts", title: "Nish PromptVault — AI Prompt & Workflow Library", shortTitle: "PromptVault",
  description: "A searchable collection of reusable prompts and browser-only prompt-building tools for code, creators, writing, and structured AI workflows.",
  category: "AI & Creators", icon: "✧",
  tools: Object.freeze([
    makeTool("library", "Searchable AI Prompt Vault", "Search curated system and user prompt starters for code, Roblox Luau, Discord bots, videos, SEO, and debugging.", "prompt-library", ["AI prompt library", "coding prompts"]),
    makeTool("system-prompt-builder", "Structured System Instruction Builder", "Combine role, goal, rules, tone, and output format into a clear reusable system prompt.", "system-prompt", ["system prompt builder"]),
    makeTool("json-schema-designer", "Structured Output JSON Schema Generator", "Describe JSON fields and types and generate a starter JSON Schema for structured AI output.", "schema-builder", ["JSON schema prompt builder"]),
    makeTool("image-prompt-crafter", "AI Image & Thumbnail Prompt Crafter", "Compose image prompts using subject, lighting, lens, art style, aspect ratio, and negative terms.", "image-prompt", ["AI image prompt generator"]),
    makeTool("few-shot-formatter", "Few-Shot Input & Output Example Formatter", "Format example user/assistant pairs into a consistent few-shot prompt block.", "few-shot", ["few shot prompt formatter"]),
    makeTool("prompt-ab-comparator", "Prompt A/B Diff & Token Cost Estimator", "Compare two prompt drafts, show changed lines, and estimate token counts using a transparent character heuristic.", "prompt-compare", ["AI prompt comparison tool"]),
    makeTool("chain-workflow-planner", "Multi-Step AI Prompt Chain Planner", "Plan a three-stage AI workflow with inputs, actions, and handoff outputs for each step.", "prompt-chain", ["AI prompt workflow builder"]),
    makeTool("bug-report-prompt-maker", "Code Error & Stack-Trace Prompt Packager", "Combine language, error details, reproduction steps, and a code sample into a focused debugging request.", "bug-prompt", ["debugging prompt generator"]),
    makeTool("persona-tone-mixer", "AI Writing Style & Reading-Level Tuner", "Create a style instruction using tone, audience, formality, and reading-level choices.", "persona", ["AI persona prompt builder"]),
    makeTool("negative-constraint-library", "Hallucination & Fluff Guardrail Library", "Browse and combine reusable constraints for concise, evidence-aware, non-speculative AI responses.", "constraint-library", ["AI prompt guardrails"]),
  ]),
});

const CREATORKIT: ProductionSuiteDefinition = Object.freeze({
  slug: "creator-tools", title: "Nish CreatorKit — Video & Shorts Creator Suite", shortTitle: "CreatorKit",
  description: "Browser-side planning tools for video thumbnails, captions, Shorts pacing, safe zones, chapters, aspect ratios, exports, and beat timing.",
  category: "AI & Creators", icon: "▶",
  tools: Object.freeze([
    makeTool("thumbnail-grabber-tester", "YouTube & Shorts Thumbnail Grabber", "Extract a YouTube video ID and preview public thumbnail image variants with feed and Shorts title mockups.", "youtube-thumbnail", ["YouTube maxres thumbnail downloader"]),
    makeTool("subtitle-srt-shifter", "SRT & VTT Subtitle Timing Shifter", "Shift local subtitle timestamps forward or backward and export cleaned SRT or WebVTT text.", "subtitle", ["SRT timestamp shifter"]),
    makeTool("safe-zone-overlay", "Shorts, TikTok & Reels Safe-Zone Checker", "Preview a local 9:16 image with creator-interface safe-zone guides for captions and action buttons.", "safe-zone", ["Shorts safe zone checker"]),
    makeTool("teleprompter", "Full-Screen Browser Script Teleprompter", "Read a local script with adjustable font size, scroll pace, mirror mode, and countdown controls.", "teleprompter", ["browser teleprompter"]),
    makeTool("shorts-hook-script-timer", "Shorts Hook & Spoken Script Timer", "Estimate narration duration and split a short script into three-second pacing blocks at a chosen words-per-minute rate.", "script-timer", ["YouTube Shorts script timer"]),
    makeTool("video-bitrate-size-calc", "Video Bitrate, FPS & File Size Calculator", "Estimate video file size from resolution, frame rate, bitrate, audio, and duration inputs.", "video-bitrate", ["video file size calculator"]),
    makeTool("chapter-timestamp-formatter", "YouTube Chapter Timestamp Formatter", "Format and validate YouTube chapters with a 00:00 opening and increasing timestamps.", "chapters", ["YouTube chapters formatter"]),
    makeTool("aspect-ratio-crop-guide", "Social Video Aspect-Ratio & Crop Guide", "Convert common 16:9, 9:16, and 1:1 dimensions and estimate the visible crop.", "aspect-ratio", ["social video aspect ratio calculator"]),
    makeTool("youtube-tag-title-counter", "YouTube Title & Tag Counter", "Check title length and format a comma-separated set of YouTube tags within a character budget.", "youtube-metadata", ["YouTube title character counter"]),
    makeTool("audio-bpm-key-tapper", "Tap Tempo BPM & Beat-Sync Frame Calculator", "Tap a steady beat to estimate BPM and convert beat intervals to frames at common editing frame rates.", "bpm", ["tap tempo BPM calculator"]),
  ]),
});

const SHIELD: ProductionSuiteDefinition = Object.freeze({
  slug: "security-tools", title: "Nish Shield — Security & Privacy Toolkit", shortTitle: "Shield",
  description: "Privacy-first security utilities for password estimates, local TOTP, cryptographic keys, encrypted notes, URL cleanup, headers, and file checksums.",
  category: "Developer & Security", icon: "⬡",
  tools: Object.freeze([
    makeTool("password-entropy-analyzer", "Offline Password Entropy Analyzer", "Estimate character-set entropy and relative crack-time scenarios locally; the password is never sent or saved.", "password", ["password entropy checker offline"]),
    makeTool("totp-2fa-tester", "Local TOTP 2FA Code Generator & Verifier", "Generate time-based one-time codes from a Base32 secret with Web Crypto HMAC; secrets stay in this tab.", "totp", ["offline TOTP authenticator"]),
    makeTool("ssh-key-generator", "Browser SSH Keypair Generator", "Generate an RSA or Ed25519 SSH keypair locally in your browser and export an OpenSSH private key plus public key line.", "ssh-key", ["browser SSH key generator"]),
    makeTool("pgp-message-encryptor", "Private Note Encryptor (AES-256-GCM)", "Encrypt or decrypt a local note with a passphrase using Web Crypto AES-GCM. This is not OpenPGP-compatible.", "encrypt", ["client-side AES-GCM encryptor"]),
    makeTool("url-tracker-stripper", "Tracking Parameter URL Cleaner", "Remove common utm, click-ID, and social tracking query parameters from pasted links without fetching them.", "url-cleaner", ["remove tracking parameters from URL"]),
    makeTool("email-header-analyzer", "Email Header SPF, DKIM & Hop Analyzer", "Inspect pasted raw email headers for authentication results, received hops, and timestamp gaps.", "email-header", ["email header analyzer SPF DKIM"]),
    makeTool("csp-security-header-builder", "CSP & HTTP Security Header Builder", "Choose a Content-Security-Policy baseline and generate reviewable HTTP response-header text.", "security-headers", ["CSP header generator"]),
    makeTool("file-checksum-verifier", "Local File SHA-256 & SHA-512 Checksum Verifier", "Hash a selected local file with Web Crypto and compare the digest without uploading the file.", "checksum", ["file checksum verifier local"]),
    makeTool("phishing-url-inspector", "Phishing & Punycode URL Inspector", "Decode internationalized hostnames and flag suspicious URL patterns in pasted text without opening the link.", "phishing-url", ["punycode URL checker"]),
    makeTool("permissions-privacy-checklist", "Account & API-Key Security Checklist", "Track a practical local privacy and credential-safety checklist in this browser.", "security-checklist", ["API key security checklist"]),
  ]),
});

const WEBCRAFT: ProductionSuiteDefinition = Object.freeze({
  slug: "webcraft-tools", title: "Nish WebCraft — SEO, Schema & Webmaster Studio", shortTitle: "WebCraft",
  description: "Build and inspect common website metadata, structured data, indexing files, redirects, accessibility hints, and performance budgets locally.",
  category: "Web & Design", icon: "⌘",
  tools: Object.freeze([
    makeTool("open-graph-meta-generator", "Open Graph & Twitter Card Meta Generator", "Create escaped title, description, image, and social-card tags for your website head.", "meta-tags", ["Open Graph meta tag generator"]),
    makeTool("json-ld-schema-builder", "JSON-LD Rich Schema Builder", "Create a valid starter schema object for FAQ, SoftwareApplication, Article, or VideoObject content.", "jsonld", ["JSON-LD schema generator"]),
    makeTool("robots-sitemap-builder", "robots.txt & Sitemap Builder", "Generate a robots policy and a small XML sitemap from public URLs you enter.", "robots-sitemap", ["robots.txt sitemap generator"]),
    makeTool("serp-preview", "SERP Title & Meta Pixel-Width Previewer", "Preview search-result title and description lengths with a rough pixel-width estimate.", "serp", ["SERP title preview"]),
    makeTool("utm-campaign-builder", "UTM Campaign Link Builder", "Add source, medium, campaign, and optional content terms to a validated URL.", "utm", ["UTM campaign builder"]),
    makeTool("redirect-rules-builder", "HTTP Redirect & Cloudflare _redirects Generator", "Create reviewable redirect rules for Cloudflare Pages and common HTTP status codes.", "redirects", ["Cloudflare redirects generator"]),
    makeTool("core-web-vitals-budget", "Core Web Vitals Budget Calculator", "Compare load-time, interaction, and layout-shift values with common planning thresholds.", "vitals", ["Core Web Vitals calculator"]),
    makeTool("alt-text-checker", "HTML Accessibility & Alt-Text Checker", "Inspect pasted HTML image tags and report empty or missing alternative text.", "alt-check", ["image alt text checker"]),
    makeTool("favicon-manifest-builder", "Favicon & Web Manifest Builder", "Create a web manifest and favicon link-tag starter from a site name and asset paths.", "manifest", ["web manifest generator"]),
    makeTool("keyword-heading-analyzer", "Keyword Density & Heading Hierarchy Analyzer", "Analyze pasted text or HTML for keyword frequency and heading order without fetching a page.", "keyword-analyzer", ["keyword density analyzer"]),
  ]),
});

const STUDYLAB: ProductionSuiteDefinition = Object.freeze({
  slug: "studylab-tools", title: "Nish Math & StudyLab — Quick Calculators & Converters", shortTitle: "StudyLab",
  description: "A focused local study desk for calculations, unit conversions, grades, timers, flashcards, matrices, random picks, and world clocks.",
  category: "Web & Design", icon: "∑",
  tools: Object.freeze([
    makeTool("scientific-calculator", "Scientific & Programmer Calculator", "Evaluate common arithmetic and scientific expressions using a restricted local expression parser.", "calculator", ["scientific calculator online"]),
    makeTool("unit-data-converter", "Unit & Data Storage Converter", "Convert common data-storage units using selectable decimal or binary unit bases.", "unit-converter", ["data unit converter"]),
    makeTool("percentage-discount-calculator", "Percentage & Discount Calculator", "Calculate percent-of, percent-change, discount amount, and final price from a few values.", "percentage", ["percentage discount calculator"]),
    makeTool("date-age-countdown", "Date, Age & Countdown Calculator", "Compare dates in the browser and estimate elapsed days or a future countdown.", "date-calc", ["date age calculator"]),
    makeTool("gpa-grade-target", "GPA & Grade Target Calculator", "Estimate weighted GPA from course credits and grade points or calculate a target average.", "gpa", ["GPA target calculator"]),
    makeTool("pomodoro-focus-timer", "Pomodoro Focus Timer & Ambient Noise", "Run a focus/break timer and optionally generate white or brown noise with Web Audio in this tab.", "pomodoro", ["Pomodoro timer with white noise"]),
    makeTool("markdown-flashcard-quiz", "Markdown Flashcards & Quiz Maker", "Create, shuffle, and locally save question/answer cards in browser storage.", "flashcards", ["flashcard quiz maker"]),
    makeTool("matrix-equation-solver", "Matrix & Linear Equation Solver", "Solve a small square linear system using Gaussian elimination and show the result locally.", "matrix", ["matrix equation solver"]),
    makeTool("random-wheel-team-picker", "Random Wheel & Team Picker", "Shuffle a list and make a random selection with browser cryptographic randomness where available.", "random-picker", ["random team picker"]),
    makeTool("time-zone-world-clock", "Time Zone World Clock", "Compare local wall-clock times in selected IANA time zones using the browser Intl API.", "timezone", ["world time zone converter"]),
  ]),
});

/** Create useful route-specific search-intent phrases, not search-volume claims. */
function normalizeSearchIntentTerm(value: string): string {
  return String(value).replace(/&/g, " and ").replace(/[’'“”\"]+/g, "").replace(/[.,/;:()[\]{}!?]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

function buildProductionSearchIntentKeywords(tool: ProductionToolDefinition): readonly string[] {
  const name = normalizeSearchIntentTerm(tool.shortTitle || tool.title);
  const slug = normalizeSearchIntentTerm(tool.slug.replaceAll("-", " "));
  const alias = tool.keywords.find(keyword => {
    const normalized = normalizeSearchIntentTerm(keyword);
    return normalized && normalized !== normalizeSearchIntentTerm(tool.title) && normalized !== name && normalized !== slug;
  });
  const searchAlias = normalizeSearchIntentTerm(alias || tool.slug.replaceAll("-", " "));
  return Object.freeze([
    `free ${name} online`,
    `${name} browser tool`,
    `${name} online without download`,
    `${searchAlias} tool online`,
  ]);
}

const BASE_PRODUCTION_SUITES: readonly ProductionSuiteDefinition[] = Object.freeze([BLOXFORGE, CRAFTCORE, PROMPTVAULT, CREATORKIT, SHIELD, WEBCRAFT, STUDYLAB, ...NISH1_PRODUCTION_SUITES]);

function buildProductionSuiteFaqs(suite: ProductionSuiteDefinition): readonly (readonly [string, string])[] {
  const toolNames = suite.tools.map(tool => tool.shortTitle).join(", ");
  const hasDirectApiTools = suite.tools.some(tool => tool.experience === "api-tester" || tool.experience === "api-response-viewer");
  const hasRemoteMedia = suite.tools.some(tool => tool.kind === "youtube-thumbnail");
  const hasPromptHandoff = suite.slug === "ai-prompts";
  const dataFlows = [
    "Most calculations and local-file processing happen in your browser.",
        ...(hasDirectApiTools ? suite.tools.filter(tool => ["api-tester", "api-response-viewer"].includes(tool.experience || "")).map(tool => `${tool.shortTitle}: ${getProductionNetworkDisclosure(tool.experience || "")}`) : []),
        ...(hasRemoteMedia ? [getProductionNetworkDisclosure("youtube-thumbnail")] : []),
    ...(hasPromptHandoff ? ["PromptVault's Open in Nish AI Chat control transfers selected prompt text to that account-backed app only when you choose it; the handoff is not automatically submitted to an AI provider."] : []),
    PRODUCTION_PRESENCE_DISCLOSURE,
  ].join(" ");
  return Object.freeze([
    Object.freeze([`What can I do with ${suite.shortTitle}?`, `${suite.description} The suite includes ${toolNames}.`] as const),
    Object.freeze([`Do I need an account or installation for ${suite.shortTitle}?`, "No account or software installation is required for these browser tool workspaces. Open a tool in a modern browser with JavaScript enabled; its page explains any browser-specific requirements and optional service connections."] as const),
    Object.freeze(["Where is my input processed, and what can leave the browser?", dataFlows] as const),
  ]);
}

export const PRODUCTION_SEARCH_INTENT_KEYWORDS: readonly string[] = Object.freeze(BASE_PRODUCTION_SUITES.flatMap(suite => suite.tools.flatMap(tool => buildProductionSearchIntentKeywords(tool))));
export const PRODUCTION_SUITES: readonly ProductionSuiteDefinition[] = Object.freeze(BASE_PRODUCTION_SUITES.map(suite => {
  const tools = Object.freeze(suite.tools.map(tool => Object.freeze({
    ...tool,
    keywords: Object.freeze([...new Set([...tool.keywords, ...buildProductionSearchIntentKeywords(tool)])]),
  })));
  return Object.freeze({ ...suite, tools, faqs: suite.faqs || buildProductionSuiteFaqs({ ...suite, tools }) });
}));
export const PRODUCTIONS_BY_SLUG = new Map(PRODUCTION_SUITES.map(suite => [suite.slug, suite]));
export const PRODUCTION_TOOL_BY_PATH = new Map(PRODUCTION_SUITES.flatMap(suite => suite.tools.map(tool => [`/${suite.slug}/${tool.slug}`, { suite, tool }] as const)));
export const PRODUCTION_CATEGORIES = Object.freeze(["All", "Gaming", "AI & Creators", "Developer & Security", "Web & Design"] as const);
export const HOME_PRODUCTIONS_PATH = "/home/productions";

export function getProductionPath(suiteSlug: string, toolSlug = ""): string {
  const suite = PRODUCTIONS_BY_SLUG.get(String(suiteSlug || "").replace(/^\/+|\/+$/g, ""));
  if (!suite) return HOME_PRODUCTIONS_PATH;
  if (!toolSlug) return `/${suite.slug}`;
  const tool = suite.tools.find(item => item.slug === toolSlug);
  return tool ? `/${suite.slug}/${tool.slug}` : `/${suite.slug}`;
}

export function resolveProductionRoute(pathname: string): { suite: ProductionSuiteDefinition; tool: ProductionToolDefinition | null } | null {
  const normalized = `/${String(pathname || "").replace(/^\/+|\/+$/g, "")}`;
  const toolRoute = PRODUCTION_TOOL_BY_PATH.get(normalized);
  if (toolRoute) return toolRoute;
  const suiteSlug = normalized.slice(1);
  const suite = PRODUCTIONS_BY_SLUG.get(suiteSlug);
  return suite ? { suite, tool: null } : null;
}

export function getProductionSeo(suiteSlug: string, toolSlug = "") {
  const suite = PRODUCTIONS_BY_SLUG.get(suiteSlug);
  if (!suite) return null;
  const tool = suite.tools.find(item => item.slug === toolSlug) || null;
  const expansionRoute = tool ? getBrowserToolRouteBySource("production", { suiteSlug: suite.slug, toolSlug: tool.slug }) : null;
  if (expansionRoute) {
    const browserMetadata = getBrowserToolSeo(expansionRoute);
    return Object.freeze({ ...browserMetadata, keywords: Object.freeze([...new Set([...browserMetadata.keywords, ...(tool?.keywords || [])])]) });
  }
  const canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${tool ? getProductionPath(suite.slug, tool.slug) : getProductionPath(suite.slug)}`;
  const title = tool ? `${tool.title} | ${suite.shortTitle} | Nish Productions` : `${suite.title} | ${suite.slug === "nish1/nishonlinegames" ? "Nish Productions" : "Browser Tools"}`;
  const description = tool ? tool.description : suite.slug === "nish1/nishonlinegames" ? suite.description : `${suite.description} Explore ${suite.tools.length} browser-based workspaces in Nish ${suite.shortTitle}.`;
  const faqItems = tool ? tool.faqs : (suite.faqs || buildProductionSuiteFaqs(suite));
  const appNode = tool
    ? { "@type": "SoftwareApplication", name: tool.title, description, url: canonical, applicationCategory: "UtilitiesApplication", operatingSystem: "Any modern web browser", browserRequirements: "JavaScript enabled", isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } }
    : { "@type": "CollectionPage", name: suite.title, description, url: canonical, mainEntity: { "@type": "ItemList", numberOfItems: suite.tools.length, itemListElement: suite.tools.map((item, index) => ({ "@type": "ListItem", position: index + 1, name: item.title, url: `${NISH_DEVTOOLS_SITE_ORIGIN}${getProductionPath(suite.slug, item.slug)}` })) } };
  const faq = { "@type": "FAQPage", mainEntity: faqItems.map(([question, answer]) => ({ "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: answer } })) };
  const breadcrumb = { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Nish Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` }, { "@type": "ListItem", position: 2, name: suite.shortTitle, item: `${NISH_DEVTOOLS_SITE_ORIGIN}/${suite.slug}` }, ...(tool ? [{ "@type": "ListItem", position: 3, name: tool.shortTitle, item: canonical }] : [])] };
  return Object.freeze({ title, description, canonical, siteName: "Nish Productions", keywords: [...(tool?.keywords || []), suite.shortTitle, "browser tools", "free online utility"], jsonLd: { "@context": "https://schema.org", "@graph": [appNode, breadcrumb, faq] }, tool, suite, faqs: faqItems });
}

export const PRODUCTION_ROUTE_PATHS: readonly string[] = Object.freeze([
  ...PRODUCTION_SUITES.flatMap(suite => [`/${suite.slug}`, ...suite.tools.map(tool => `/${suite.slug}/${tool.slug}`)]),
]);
