export type DiscordToolFAQ = readonly [question: string, answer: string];

export type DiscordToolDefinition = {
  slug: string;
  title: string;
  shortTitle: string;
  category: string;
  description: string;
  icon: string;
  keywords: readonly string[];
  faqs: readonly DiscordToolFAQ[];
  guide: readonly string[];
  clientOnly: true;
  advanced: true;
};

const rows: Omit<DiscordToolDefinition, "clientOnly" | "advanced">[] = [
  {
    slug: "webhook-batch-sender", title: "Discord Webhook Batch Sender & Queue", shortTitle: "Webhook Queue", category: "Messaging", icon: "⇥",
    description: "Queue multiple Discord webhook JSON messages and send them directly from your browser with a configurable delay and per-message results.",
    keywords: ["bulk Discord webhook sender", "scheduled webhook queue", "rate limit delay"],
    guide: ["Paste a Discord webhook URL and one JSON message per line, or paste a JSON array.", "Choose a delay between sends; longer spacing can help avoid rate limits but does not guarantee delivery.", "Start the queue and review each direct-to-Discord result. A failed request stops the queue."],
    faqs: [["Does the queue run on a Nish server?", "No. The queue, timer, payloads, and webhook request run in this browser tab. The browser sends each request directly to Discord."], ["Does a delay guarantee Discord will not rate-limit a queue?", "No. Discord controls rate limits and permissions. The queue stops on an error or rate-limit response; it does not bypass Discord limits or retry invisibly."]],
  },
  {
    slug: "webhook-cleaner", title: "Discord Webhook Message Bulk Editor & Deleter", shortTitle: "Webhook Cleaner", category: "Messaging", icon: "⌫",
    description: "Edit or delete a list of Discord webhook message IDs one at a time from your browser, with explicit confirmation and clear per-message status.",
    keywords: ["bulk webhook message delete", "edit Discord webhook messages", "message ID cleaner"],
    guide: ["Paste a Discord webhook URL and message IDs, one per line or separated by commas.", "Choose edit and provide a valid message payload, or choose delete; confirm before sending.", "Requests are sent directly to Discord in sequence. Review results and stop if a request fails."],
    faqs: [["Can this remove messages from any channel?", "Only messages addressable through the webhook ID and token you provide can be changed. Discord permissions, message age, and endpoint rules still apply."], ["Are webhook credentials saved?", "No. This tool keeps the URL in component memory only and does not write it to localStorage or send it to a Nish API."]],
  },
  {
    slug: "discohook-converter", title: "Discohook JSON & Bot Payload Converter", shortTitle: "Discohook Converter", category: "Messaging", icon: "⇄",
    description: "Import common Discohook message JSON or a share URL, inspect its embeds, and export portable JSON or Discord.js and discord.py examples locally.",
    keywords: ["Discohook JSON converter", "Discord.js embed migration", "discord.py embed code"],
    guide: ["Paste Discohook JSON, a supported share URL, or a base64-encoded JSON export.", "Choose JSON, Discord.js v14, or discord.py output and inspect the normalized payload.", "Copy or download the conversion. Verify library versions and API details before deploying code."],
    faqs: [["Does the converter upload a Discohook URL?", "No. It only decodes the text or share data you paste. The converter does not fetch a URL or contact Discohook."], ["Will every bot schema convert exactly?", "Discord bot libraries and Discohook exports can use different shapes. The converter handles common message and embed fields; review the output against your library version."]],
  },
  {
    slug: "embed-to-code", title: "Discord Embed to Code Generator", shortTitle: "Embed to Code", category: "Messaging", icon: "⌘",
    description: "Convert a Discord embed JSON object into starter code for Discord.js v14, discord.py, Eris, JDA, or Go discordgo in your browser.",
    keywords: ["Discord embed code generator", "Discord.js embed builder", "JDA embed example"],
    guide: ["Paste one embed object or an array of embed objects as JSON.", "Select the target Discord library and generate a syntax-highlightable code sample.", "Copy the starter code and adjust validation, asynchronous calls, and library-specific APIs in your project."],
    faqs: [["Does generated code include a bot token?", "No. The generated examples contain no token or credentials. Never paste a bot token into a public tool."], ["Is the code guaranteed to compile?", "It is a starting point based on common embed fields. Library APIs change, so test it with the installed version of your selected library."]],
  },
  {
    slug: "slash-command-builder", title: "Discord Slash Command JSON Builder", shortTitle: "Slash Commands", category: "Bots & Servers", icon: "/",
    description: "Build and validate Discord application command registration JSON with descriptions, options, choices, subcommands, permission bitfields, and a cURL template.",
    keywords: ["Discord slash command builder", "application command JSON", "Discord command registration cURL"],
    guide: ["Enter a lowercase command name and a concise description.", "Add options as JSON and optionally enter application and permission values.", "Generate the registration body and cURL template; replace placeholders and keep credentials private."],
    faqs: [["Does the builder register a command?", "No. It creates local JSON and a cURL template only. You must send a request through a bot or application you control."], ["Does the cURL output contain a bot token?", "No. It uses a placeholder environment variable. Do not paste a real token into this page or commit it to source control."]],
  },
  {
    slug: "button-select-builder", title: "Discord Buttons & Select Menu Builder", shortTitle: "Buttons & Selects", category: "Bots & Servers", icon: "▦",
    description: "Compose Discord action rows with styled buttons or string, user, role, and channel select menus, then preview and export component JSON locally.",
    keywords: ["Discord button builder", "select menu JSON", "Discord action row components"],
    guide: ["Choose buttons or a select-menu type and fill in labels, IDs, URLs, or options.", "Generate the component payload and review the component-count and field validation.", "Copy the JSON into an interaction response and confirm compatibility with your Discord API library."],
    faqs: [["Can a link button have a custom ID?", "No. Discord link buttons use a URL and do not use a custom_id. The builder keeps those fields separate."], ["Does this send interactive components to Discord?", "No. It produces a local payload preview and JSON; your bot must send the interaction response."]],
  },
  {
    slug: "modal-builder", title: "Discord Modal Form Builder", shortTitle: "Modal Builder", category: "Bots & Servers", icon: "▤",
    description: "Design Discord interaction modals with short and paragraph text inputs, labels, placeholders, required fields, and length limits, then export JSON.",
    keywords: ["Discord modal builder", "Discord form component JSON", "interaction modal generator"],
    guide: ["Set a modal title and custom ID.", "Add one or more text inputs with short or paragraph style and sensible length limits.", "Export the modal data and send it from an interaction handler that has permission to open a modal."],
    faqs: [["Can a modal be opened with a webhook?", "No. Discord modals are interaction responses and must be opened by an eligible bot interaction, not a webhook message."], ["Are field limits enforced?", "The builder checks common Discord modal constraints, but your bot library and current API schema remain authoritative."]],
  },
  {
    slug: "color-decimal-converter", title: "Discord Embed Color HEX, RGB & HSL Converter", shortTitle: "Color Converter", category: "Preview & Formatting", icon: "◉",
    description: "Convert Discord embed colors between HEX, RGB, HSL, and the exact decimal integer used by embed payloads, with accessible contrast checks.",
    keywords: ["Discord embed color decimal", "HEX RGB HSL converter", "Discord color integer"],
    guide: ["Enter a HEX color, RGB tuple, or HSL value, or choose a color swatch.", "Review the normalized color, decimal integer, and contrast estimates.", "Copy the format your Discord library expects and verify it in a message preview."],
    faqs: [["What is the Discord embed color value?", "Embed colors are represented as a 24-bit RGB integer. This tool converts the selected color into that decimal value."], ["Does contrast guarantee accessibility in every client?", "No. Contrast is a mathematical estimate against the selected surface. Theme rendering, text size, and client appearance can vary."]],
  },
  {
    slug: "role-color-previewer", title: "Discord Role Color Contrast Previewer", shortTitle: "Role Color Preview", category: "Preview & Formatting", icon: "◐",
    description: "Preview a Discord role color against dark, ash, onyx, and light chat surfaces and compare WCAG contrast estimates before choosing a color.",
    keywords: ["Discord role color preview", "role color contrast tester", "Discord dark light color tester"],
    guide: ["Choose or enter a role color in HEX format.", "Compare text and swatches across the four sample surfaces.", "Use the contrast readings as a guide; inspect your server in the Discord clients your members use."],
    faqs: [["Are the sample backgrounds exact Discord theme values?", "They are representative preview surfaces, not a guarantee of exact pixel values in every Discord client or theme version."], ["What does the contrast score mean?", "The score compares relative luminance using a WCAG-style contrast ratio. It does not replace a full accessibility review."]],
  },
  {
    slug: "invisible-name-avatar", title: "Invisible Discord Name & Transparent Avatar Generator", shortTitle: "Invisible Name", category: "Preview & Formatting", icon: "◌",
    description: "Copy Unicode blank-character examples for Discord names and create a transparent 1×1 PNG avatar locally, with compatibility cautions.",
    keywords: ["invisible Discord name", "blank Unicode nickname", "transparent 1x1 PNG avatar"],
    guide: ["Choose a blank Unicode character sample and copy it for testing.", "Generate the transparent PNG if you need an image file.", "Check Discord's current name and profile rules; Unicode display and acceptance can change."],
    faqs: [["Will every blank character work in Discord?", "No. Discord may normalize, reject, or render Unicode characters differently. Test a character in a permitted field and follow platform rules."], ["Does the PNG contain hidden tracking data?", "No. The 1×1 transparent PNG is generated on a canvas in this browser and contains no embedded tracking data."]],
  },
  {
    slug: "symbol-fancy-text", title: "Discord Channel Name & Bio Symbol Formatter", shortTitle: "Symbol Formatter", category: "Preview & Formatting", icon: "✧",
    description: "Format Discord channel names and bios with aesthetic dividers, small caps, superscripts, and decorative Unicode prefixes for local preview.",
    keywords: ["Discord channel name symbols", "aesthetic Discord bio formatter", "small caps superscript text"],
    guide: ["Enter the channel label or bio text you want to style.", "Choose a divider, prefix, small-caps, or superscript treatment.", "Copy the result and check how it renders at your target screen size before applying it."],
    faqs: [["Are these symbols supported by every font?", "Unicode coverage varies by device and font. Some symbols may appear as boxes or have different widths."], ["Can symbols bypass Discord naming rules?", "No. Formatting does not override Discord's current length, content, or server naming rules."]],
  },
  {
    slug: "rules-generator", title: "Discord Server Rules & Verification Embed Generator", shortTitle: "Rules Generator", category: "Bots & Servers", icon: "☷",
    description: "Create a customizable community, gaming, trading, or all-ages Discord server rules embed and optionally send it directly through a webhook.",
    keywords: ["Discord server rules generator", "verification embed template", "Discord community rules"],
    guide: ["Choose a starter rules template and enter your server name.", "Edit the rule lines and preview the generated embed payload.", "Copy or download the JSON, or enter a webhook URL and explicitly choose direct sending."],
    faqs: [["Are these rules legal advice or Discord policy?", "No. They are editable community guidelines, not legal advice or a substitute for Discord's current Terms and Community Guidelines."], ["Where does an optional webhook request go?", "The request goes directly from your browser to Discord when you confirm sending. No Nish server or database receives it."]],
  },
  {
    slug: "welcome-card-maker", title: "Discord Welcome Banner Card Maker", shortTitle: "Welcome Card", category: "Images & Assets", icon: "▧",
    description: "Design a Discord welcome banner with a local canvas, gradients, display text, and accent colors, then download a PNG without uploading images.",
    keywords: ["Discord welcome banner maker", "welcome card image generator", "canvas PNG banner"],
    guide: ["Choose a gradient and enter a title, member name, and subtitle.", "Adjust the accent color and review the live canvas preview.", "Export the banner as a PNG generated entirely in this browser."],
    faqs: [["Are welcome banners sent to Discord automatically?", "No. This tool creates a PNG file locally. Upload it yourself if you choose and your server has the relevant feature."], ["Is the canvas image uploaded or stored?", "No. The image is rendered and downloaded in the browser; the tool does not upload it or save it to a Nish account."]],
  },
  {
    slug: "nitro-boost-calculator", title: "Discord Server Boost Level & Perk Calculator", shortTitle: "Boost Calculator", category: "Bots & Servers", icon: "⚡",
    description: "Estimate Discord server boost level progress using the published 2, 7, and 14 boost thresholds and review common tier perk categories.",
    keywords: ["Discord server boost calculator", "boost level requirements", "Discord boost perks"],
    guide: ["Enter the server's current boost count.", "Compare progress with Level 1, Level 2, and Level 3 thresholds.", "Treat the perk list as a planning guide and verify current entitlements in Discord's server settings."],
    faqs: [["How many boosts are needed for Levels 1, 2, and 3?", "The commonly published thresholds are 2, 7, and 14 server boosts. Discord may change its perk program, so confirm current details in the server settings."], ["Does server boosting change every member's upload limit?", "Upload limits and feature availability depend on Discord's current account and server rules. This calculator does not promise an account upload entitlement."]],
  },
  {
    slug: "guild-feature-flags", title: "Discord User Badges & Guild Feature Decoder", shortTitle: "Flags Decoder", category: "Time & IDs", icon: "⚑",
    description: "Decode known Discord user public_flags bit values and inspect guild feature strings, while clarifying which Discord fields are not numeric bitfields.",
    keywords: ["Discord public flags decoder", "Discord badges bitfield", "guild features decoder"],
    guide: ["Choose user public_flags or guild feature names.", "Paste the decimal flag value or one guild feature per line.", "Review recognized values and unknown remaining bits; Discord can add new flags over time."],
    faqs: [["Is guild.features a bitfield?", "Discord guild.features is an array of feature strings, not one numeric bitfield. This tool accepts those strings separately and decodes user public_flags as a bitfield."], ["Does a flag confirm a live user badge?", "The decoded flag only reflects the input value. It does not query Discord or verify an account's current status."]],
  },
  {
    slug: "bot-status-previewer", title: "Discord Bot Activity & Profile Status Previewer", shortTitle: "Bot Status Preview", category: "Preview & Formatting", icon: "◉",
    description: "Preview Discord Playing, Streaming, Listening, Watching, Competing, and custom status text on a local mock bot profile card.",
    keywords: ["Discord bot status preview", "rich presence preview", "Discord activity types"],
    guide: ["Enter a display name and optional status text.", "Select the activity type and online presence for the mock profile.", "Preview the card locally; this does not connect a bot or change its live presence."],
    faqs: [["Will this update a bot's real status?", "No. It is a local visual preview. A bot you control must use Discord's supported Gateway activity fields to publish presence."], ["Can a bot set every custom status?", "Discord activity types and custom status support depend on account, library, and API behavior. Check current platform rules before implementation."]],
  },
  {
    slug: "channel-permission-matrix", title: "Discord Channel Permission Overwrite Simulator", shortTitle: "Permission Matrix", category: "Bots & Servers", icon: "▦",
    description: "Simulate Discord channel permission overwrites for @everyone and multiple roles using allow, inherit, and deny states with Discord's overwrite precedence.",
    keywords: ["Discord permission calculator", "channel overwrite simulator", "role allow deny matrix"],
    guide: ["Set each permission's base guild state and the @everyone channel overwrite.", "Add role overwrites and choose allow, inherit, or deny for each permission.", "Review the effective result after @everyone and aggregated role overwrite precedence."],
    faqs: [["How are conflicting role overwrites combined?", "Discord aggregates role denies and allows for a member's role set, then applies the combined deny and allow before member-specific overwrites. This simulator covers @everyone and role overwrites only."], ["Does this calculate every member permission?", "No. It models selected permissions and channel overwrites, but omits membership, administrator bypass, threads, and other guild-specific conditions."]],
  },
  {
    slug: "slowmode-calculator", title: "Discord Channel Slowmode Calculator", shortTitle: "Slowmode Calculator", category: "Time & IDs", icon: "◷",
    description: "Convert Discord channel slowmode hours, minutes, and seconds into the rate_limit_per_user value, capped at 21,600 seconds.",
    keywords: ["Discord slowmode calculator", "rate_limit_per_user", "channel cooldown seconds"],
    guide: ["Enter hours, minutes, and seconds.", "Review the total seconds and validation against Discord's 21,600-second maximum.", "Copy the integer for your channel configuration and check the current API schema."],
    faqs: [["What is the maximum slowmode value?", "This tool enforces 21,600 seconds (six hours) as the channel slowmode ceiling used by the Discord API."], ["Does slowmode apply to bots or administrators?", "Discord applies exceptions based on its current permissions and platform behavior. The calculator only converts a duration; it does not predict message permissions."]],
  },
  {
    slug: "emoji-splitter", title: "Discord Banner-to-Emoji Grid Splitter", shortTitle: "Emoji Grid Splitter", category: "Images & Assets", icon: "▧",
    description: "Slice a local wide image into numbered 128×128 PNG tiles and package them as a ZIP, with a per-tile size check for Discord upload planning.",
    keywords: ["Discord emoji grid splitter", "banner image to emoji tiles", "128x128 PNG splitter"],
    guide: ["Choose a local image and enter the number of columns and rows.", "Preview the 128×128 crop grid and create the tile archive.", "Review each PNG's byte size and upload eligibility in Discord; this tool does not upload the tiles."],
    faqs: [["Are the tiles uploaded to Discord?", "No. The image is sliced on a canvas in your browser and packaged locally as a ZIP file."], ["Does every image tile stay under 256 KB?", "The tool measures each PNG and reports files over 256 KiB. Image complexity can affect compression, so inspect the reported sizes before uploading."]],
  },
  {
    slug: "sticker-apng-checker", title: "Discord Sticker & Animated Emoji File Validator", shortTitle: "Sticker Validator", category: "Images & Assets", icon: "✓",
    description: "Inspect local PNG, APNG, GIF, and WebP dimensions, animation frame metadata, and file size against configurable Discord sticker and emoji limits.",
    keywords: ["Discord sticker size checker", "APNG frame counter", "emoji upload validator"],
    guide: ["Choose a local image or animation file.", "Review parsed dimensions, file size, and any APNG or GIF frame count the browser tool can detect.", "Compare it with the displayed limits and confirm current upload requirements in Discord."],
    faqs: [["Can the checker validate every animated format?", "It inspects common PNG/APNG and GIF metadata, but does not fully decode every codec. WebP animation may require a browser image decoder and can be reported as unknown."], ["Are the size limits guaranteed to be current?", "The default limits are editable reference values and may change. Confirm current Discord upload limits before publishing an asset."]],
  },
  {
    slug: "avatar-decoration-previewer", title: "Discord Avatar Frame & Profile Ring Previewer", shortTitle: "Avatar Ring Preview", category: "Images & Assets", icon: "◉",
    description: "Preview a local profile image with customizable avatar borders, presence rings, and dark or light chat surfaces without uploading the image.",
    keywords: ["Discord avatar frame preview", "profile ring previewer", "avatar status border"],
    guide: ["Choose a local avatar image or use the sample initials.", "Adjust ring color, thickness, status, and light or dark surface.", "Download or screenshot the local preview; the image stays in this browser."],
    faqs: [["Does this reproduce Discord's official avatar decorations?", "No. It provides a customizable mock frame. Official decorations and rendering may differ by client and account."], ["Is the selected avatar uploaded?", "No. The image is read and displayed locally in the browser only."]],
  },
  {
    slug: "mention-syntax-helper", title: "Discord User, Role, Channel & Command Mention Formatter", shortTitle: "Mention Helper", category: "Time & IDs", icon: "@",
    description: "Format raw Discord mention syntax for users, roles, channels, custom emoji, and application commands from IDs you enter locally.",
    keywords: ["Discord mention syntax", "user role channel mention formatter", "slash command mention"],
    guide: ["Choose the mention type and provide its Discord ID or name and ID.", "Generate the raw Discord markup and inspect how it is structured.", "Copy the markup into a message or command description; the referenced object must exist and be visible."],
    faqs: [["Will a generated mention notify someone?", "Generating text does not send it. If you later post the raw markup, Discord may notify the referenced user or role depending on context and allowed-mentions settings."], ["What format is used for an application command mention?", "Command mentions use the shape </command-name:command-id>. Discord resolves the command ID and name when rendering a message."]],
  },
  {
    slug: "audit-log-guide", title: "Discord API Error Codes & Rate-Limit Guide", shortTitle: "API Error Guide", category: "Bots & Servers", icon: "?",
    description: "Search a curated quick-reference guide to common Discord API JSON errors and rate limits, with practical checks and recovery suggestions.",
    keywords: ["Discord API error codes", "50035 invalid form body", "Discord rate limit help"],
    guide: ["Search by numeric code, HTTP status, or error phrase.", "Open a result and read the likely cause and suggested checks.", "Use Discord's current developer documentation and response body as the final source of truth."],
    faqs: [["Is the error-code list exhaustive?", "No. It is a curated quick reference for common Discord errors, not a complete or authoritative registry. Discord may add or change codes."], ["Can this diagnose a live API response?", "No. Search or paste a code locally; the tool does not query Discord or send your logs anywhere."]],
  },
  {
    slug: "automod-regex-builder", title: "Discord AutoMod Regex Builder & Tester", shortTitle: "AutoMod Regex", category: "Bots & Servers", icon: ".*",
    description: "Create common Discord AutoMod regular-expression patterns for links, invites, spam, and custom blocked words, then test sample text locally.",
    keywords: ["Discord AutoMod regex builder", "Rust regex pattern tester", "keyword filter generator"],
    guide: ["Choose a starter pattern or enter custom blocked terms.", "Test the generated pattern against sample messages in this browser.", "Review the compatibility note and test in Discord; JavaScript and Rust regex engines are not identical."],
    faqs: [["Is the tester the same regex engine Discord uses?", "No. The in-browser tester uses JavaScript's regex engine. Presets avoid common lookaround features, but final behavior must be tested against Discord's Rust regex implementation."], ["Does this create an AutoMod rule?", "No. It only creates a local pattern and test report. Configure the rule through Discord or a bot you control."]],
  },
  {
    slug: "webhook-security-auditor", title: "Discord Webhook Payload & Mention Safety Auditor", shortTitle: "Webhook Safety", category: "Messaging", icon: "⌕",
    description: "Lint Discord webhook JSON for unwanted mass mentions, unsafe URLs, invalid timestamps, embed length limits, and payload structure before you send it.",
    keywords: ["Discord webhook payload validator", "allowed mentions checker", "embed JSON safety linter"],
    guide: ["Paste the message JSON you plan to send.", "Run the local checks for mention safety, embed limits, URLs, and timestamp values.", "Fix warnings and still review the payload before sending it through a trusted webhook workflow."],
    faqs: [["Does a passing result guarantee Discord accepts the payload?", "No. The auditor checks common structural constraints, but Discord API validation and server permissions remain authoritative."], ["Does the auditor send the payload anywhere?", "No. It parses the pasted JSON in the browser and does not call Discord or a Nish server."]],
  },
  {
    slug: "changelog-formatter", title: "Discord Bot & Game Changelog Formatter", shortTitle: "Changelog Formatter", category: "Messaging", icon: "≡",
    description: "Organize Added, Changed, Fixed, and Removed notes into a clean Discord announcement embed or Markdown changelog locally.",
    keywords: ["Discord changelog formatter", "bot update announcement generator", "game patch notes"],
    guide: ["Add notes to the Added, Changed, Fixed, and Removed sections.", "Choose Markdown or embed JSON and preview the formatted announcement.", "Copy the result into your release channel and review links or mentions before posting."],
    faqs: [["Does the formatter publish an announcement?", "No. It prepares local text and embed JSON for you to review and post yourself."], ["Can I include user mentions?", "You can include text, but review mention syntax and Discord allowed-mentions settings before sending a message."]],
  },
  {
    slug: "giveaway-winner-picker", title: "Fair Discord Giveaway & Raffle Winner Picker", shortTitle: "Giveaway Picker", category: "Games & Fun", icon: "✦",
    description: "Deduplicate a participant list and draw giveaway winners using browser cryptographic randomness with a copy-ready Discord announcement.",
    keywords: ["Discord giveaway winner picker", "random raffle draw", "crypto secure random winner"],
    guide: ["Paste participant names, one per line, and choose the winner count.", "Review the deduplicated entry count before starting the draw.", "Draw winners with Web Crypto and copy the announcement; the participant list is not uploaded."],
    faqs: [["Is the draw cryptographically random?", "When Web Crypto is available, the picker uses crypto.getRandomValues with unbiased index selection. This does not make a public giveaway independently auditable."], ["Are duplicate entries counted more than once?", "No. The tool trims entries and removes duplicate names case-insensitively before the draw."]],
  },
  {
    slug: "tournament-bracket-embed", title: "Discord Tournament Bracket & Matchup Embed Builder", shortTitle: "Tournament Bracket", category: "Games & Fun", icon: "⌗",
    description: "Create a single-elimination matchup schedule for 1v1, 2v2, or eight-team tournaments and export a Discord-ready text or embed summary.",
    keywords: ["Discord tournament bracket generator", "esports matchup schedule", "scrim bracket embed"],
    guide: ["Enter team or player names, one per line.", "Choose the bracket format and generate pairings, including byes when needed.", "Copy the matchup schedule and verify seeding before announcing it to participants."],
    faqs: [["Does the bracket automatically determine winners?", "No. It creates opening matchups and a bracket outline; organizers must enter results and advance teams."], ["Can I generate a public tournament invite?", "No. The tool only formats a local schedule and does not create a Discord event or invite."]],
  },
  {
    slug: "bot-hosting-estimator", title: "Discord Bot RAM, Shard & Gateway Estimator", shortTitle: "Bot Hosting Estimator", category: "Bots & Servers", icon: "▤",
    description: "Estimate a starting shard count at 2,500 guilds per shard and a configurable memory range for Discord bot hosting plans.",
    keywords: ["Discord bot hosting calculator", "gateway shard calculator", "bot RAM estimator"],
    guide: ["Enter an estimated guild count and choose a cache profile.", "Review the minimum shard estimate and broad memory range.", "Load-test your actual bot: language, intents, cache policy, and traffic change real resource use."],
    faqs: [["Is 2,500 guilds per shard a guaranteed limit?", "No. It is a planning ratio requested for this estimator. Discord's current Gateway session limits and sharding guidance are authoritative."], ["Does the memory estimate predict production usage?", "No. It is a rough planning range only. Measure your bot under representative load before selecting a hosting plan."]],
  },
  {
    slug: "discord-link-cleaner", title: "Discord Invite, Message & CDN Link Parser", shortTitle: "Discord Link Cleaner", category: "Time & IDs", icon: "↗",
    description: "Parse pasted Discord invite, message, and CDN URLs to extract invite codes, guild IDs, channel IDs, and message IDs locally.",
    keywords: ["Discord invite parser", "Discord message link ID extractor", "discord.gg link cleaner"],
    guide: ["Paste one or more Discord links into the input.", "Review the recognized host, invite code, and message identifiers.", "Copy the cleaned links or extracted IDs; the parser does not resolve or fetch them."],
    faqs: [["Does the parser join or preview an invite?", "No. It only reads URL text and extracts identifiers; it never opens the invite or contacts Discord."], ["Which links are recognized?", "It recognizes common discord.com, discordapp.com, discord.gg, and Discord CDN host patterns. Unsupported or malformed URLs are reported rather than fetched."]],
  },
];

export const DISCORD_ADDITIONAL_TOOLS: readonly DiscordToolDefinition[] = Object.freeze(rows.map((tool, index) => Object.freeze({
  ...tool,
  number: index + 10,
  clientOnly: true as const,
  advanced: true as const,
})));

export const DISCORD_ADDITIONAL_TOOL_BY_SLUG = new Map(DISCORD_ADDITIONAL_TOOLS.map(tool => [tool.slug, tool]));
