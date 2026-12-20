import { NISH_DEVTOOLS } from "./nish-devtools-catalog.js";
import { NISH_DEVTOOL_DOCUMENTS } from "./nish-devtools-documents.js";
import { getBrowserToolRouteBySource, getBrowserToolSeo } from "./browser-tools-catalog.js";

export const NISH_DEVTOOLS_SITE_ORIGIN = "https://nishproductions.pages.dev";
export const NISH_DEVTOOLS_TOOL_COUNT = NISH_DEVTOOLS.length;
const DEVTOOLS_ROOT = `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdevtools`;

function breadcrumbSchema(items) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

const HUB_METADATA = Object.freeze({
  title: `Nish DevTools | ${NISH_DEVTOOLS_TOOL_COUNT} Free Online Browser Tools`,
  description: "Find free online browser tools for text, code, video, audio, images, PDF, security, and data. Convert files privately on your device.",
  keywords: ["free online tools", "browser tools", "developer tools", "text tools", "video tools", "audio tools", "image tools", "PDF tools"],
  canonical: `${DEVTOOLS_ROOT}`,
  jsonLd: Object.freeze({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "CollectionPage", name: "Nish DevTools", description: "Free browser-based tools that run locally on your device.", url: `${DEVTOOLS_ROOT}` },
      breadcrumbSchema([{ name: "Nish Productions", url: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` }, { name: "Nish DevTools", url: `${DEVTOOLS_ROOT}` }]),
    ],
  }),
});

const DOCUMENTS_HUB_METADATA = Object.freeze({
  title: `Nish DevTools Tool Documents | Guides for ${NISH_DEVTOOL_DOCUMENTS.length} Browser Tools`,
  description: "Search the Nish DevTools guide library for tool purposes, features, steps, use cases, categories, and related browser-local tools.",
  keywords: ["Nish DevTools documentation", "browser tool guides", "tool instructions", "online tool help", "developer tool documentation"],
  canonical: `${DEVTOOLS_ROOT}/tool-documents`,
  jsonLd: Object.freeze({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "CollectionPage", name: "Nish DevTools Tool Documents", description: "A searchable, category-grouped guide library for Nish DevTools.", url: `${DEVTOOLS_ROOT}/tool-documents` },
      { "@type": "ItemList", name: "Nish DevTools tool document library", numberOfItems: NISH_DEVTOOL_DOCUMENTS.length, itemListElement: NISH_DEVTOOL_DOCUMENTS.map((document, index) => ({ "@type": "ListItem", position: index + 1, name: document.title, url: `${DEVTOOLS_ROOT}/tool-documents/${encodeURIComponent(document.slug)}` })) },
      breadcrumbSchema([{ name: "Nish Productions", url: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` }, { name: "Nish DevTools", url: DEVTOOLS_ROOT }, { name: "Tool Documents", url: `${DEVTOOLS_ROOT}/tool-documents` }]),
    ],
  }),
});

// Concise, search-friendly phrases for titles that have long catalog names.
const PRIMARY_SEARCH_PHRASES = Object.freeze({
  base64: "Base64 Encoder & Decoder",
  "salary-hourly-paycheck-calc": "Salary & Hourly Paycheck Calculator",
  "online-metronome-tuner": "Metronome & Tuner",
  "keyboard-tester-online": "Keyboard Tester",
  "discount-black-friday-calc": "Discount Price Calculator",
  "gpa-target-final-exam-calc": "GPA Target Calculator",
  "concrete-paint-area-calc": "Concrete & Paint Calculator",
  "statistics-mean-median-mode": "Statistics Analyzer",
  "word-character-reading-counter": "Word & Character Counter",
  "json-formatter-validator-tree": "JSON Formatter & Validator",
  "html-css-js-live-playground": "HTML/CSS/JS Playground",
  "html-css-js-minifier-beautifier": "HTML/CSS/JS Formatter & Minifier",
  "number-base-binary-hex-calc": "Binary & Hex Converter",
  "ascii-unicode-html-entities": "ASCII & HTML Entity Converter",
  "hmac-generator": "HMAC Generator",
  "chmod-octal-symbolic-calc": "Linux Chmod Calculator",
  "coffee-tea-brew-timer": "Coffee & Tea Brew Timer",
  "podcast-audiogram-wave-maker": "Podcast Audiogram Maker",
  "wedding-event-budget-planner": "Event Budget Tracker",
  "gift-wishlist-organizer": "Gift Wishlist Tracker",
  "math-equation-grapher": "Math Function Grapher",
  "word-cloud-visual-generator": "Word Cloud Generator",
  "comparison-vs-table-card": "Product Comparison Card",
  "svg-path-visualizer-optimizer": "SVG Path Optimizer",
  "mockup-browser-window-framer": "Browser Mockup Generator",
  "ascii-braille-image-art": "ASCII & Braille Art",
  "resume-cv-clean-builder": "Resume & CV Builder",
  "nginx-caddy-config-generator": "Nginx & Caddy Config",
  "tsconfig-packagejson-builder": "TypeScript Config Builder",
  "binary-hex-float-ieee754": "IEEE-754 Converter",
  "endianness-bitwise-playground": "Bitwise & Endianness Tool",
  "json-schema-validator-gen": "JSON Schema Validator",
  "localstorage-indexeddb-inspector": "Browser Storage Inspector",
  "ascii-table-control-chars": "ASCII Character Lookup",
  "webrtc-mic-camera-diagnostics": "Webcam & Mic Test",
  "url-encoder": "URL Encoder & Decoder",
  "json-formatter": "JSON Formatter & Validator",
  "hash-generator": "SHA Hash Generator",
  "timestamp-converter": "Unix Timestamp Converter",
  "password-generator": "Secure Password Generator",
  "color-converter": "HEX, RGB & HSL Color Converter",
  "image-base64": "Image to Base64 Converter",
  "cron-parser": "Cron Expression Parser",
  "chmod-calculator": "Linux Chmod Calculator",
  "word-counter": "Word & Character Counter",
  "lorem-ipsum": "Lorem Ipsum Generator",
  "number-base": "Number Base Converter",
  "video-compressor": "Video Compressor & Resizer",
  "video-to-audio": "Video to Audio Converter",
  "video-to-gif": "Video to GIF Converter",
  "audio-converter": "Audio Format Converter",
  "image-compressor": "Image Compressor",
  "image-resizer": "Image Resizer",
  "image-converter": "Image Format Converter",
  "favicon-generator": "Favicon & App Icon Generator",
  "exif-remover": "EXIF Metadata Remover",
  "unit-converter": "Unit Converter",
  "fancy-font-generator": "Fancy Unicode Font Generator",
  "gothic-fraktur-text": "Gothic & Fraktur Text Generator",
  "cursive-script-text": "Cursive Script Text Generator",
  "outline-bubble-text": "Circled & Outline Text Generator",
  "small-caps-generator": "Small Caps Text Generator",
  "zalgo-glitch-text": "Zalgo Glitch Text Generator",
  "upside-down-text": "Upside-Down Text Generator",
  "aesthetic-vaporwave-text": "Vaporwave Text Generator",
  "strikethrough-underline-text": "Strikethrough Text Generator",
  "ascii-banner-generator": "ASCII Text Banner Generator",
  "text-cleaner-normalizer": "Text Cleaner & Normalizer",
  "find-replace-batch": "Bulk Find & Replace Tool",
  "line-sorter-deduper": "Line Sorter & Duplicate Remover",
  "text-prefix-suffix": "Bulk Text Prefix & Suffix Tool",
  "morse-braille-translator": "Morse Code & Braille Translator",
  "video-speed": "Video Speed Changer",
  "video-reverser": "Video Reverser & Boomerang Maker",
  "video-rotate-flip": "Video Rotate & Flip Tool",
  "video-frame-grabber": "Video Frame Grabber",
  "video-shorts-padder": "Vertical Video & Shorts Padder",
  "subtitle-converter": "SRT & VTT Subtitle Converter",
  "video-bitrate-calc": "Video Bitrate Calculator",
  "thumbnail-previewer": "YouTube Thumbnail Previewer",
  "audio-volume-booster": "Audio Volume Booster",
  "audio-effects": "Audio Reverse & Echo Effects",
  "tone-generator": "Tone & Frequency Generator",
  "mic-tester": "Microphone Tester",
  "text-to-speech": "Browser Text-to-Speech Reader",
  "focus-sound-mixer": "White Noise & Focus Sound Mixer",
  "audio-channel-splitter": "Stereo Audio Channel Splitter",
  "image-blur-censor": "Image Blur & Privacy Censor",
  "image-watermark": "Image Watermark Tool",
  "sprite-sheet-cutter": "Sprite Sheet Cutter",
  "css-gradient-glass": "CSS Gradient & Glass Generator",
  "image-collage": "Image Collage Maker",
  "color-blindness-sim": "Color Blindness Simulator",
  "ascii-image-art": "Image to ASCII Art Converter",
  "dpi-print-calc": "DPI & Print Size Calculator",
  "mouse-cps-tester": "Mouse CPS Click Speed Tester",
  "csv-table-editor": "CSV & TSV Table Editor",
  "invoice-pdf-maker": "Invoice & Receipt PDF Maker",
  "pomodoro-stopwatch": "Pomodoro Timer & Stopwatch",
  "dead-pixel-tester": "Screen Dead Pixel Tester",
  "keyboard-tester": "Keyboard Key Tester",
  "date-diff-calc": "Date Difference Calculator",
  "wheel-spinner": "Random Name Picker Wheel",
  "file-encryptor": "AES File Encryptor & Decryptor",
  "ssl-cert-decoder": "SSL Certificate Decoder",
  "ssh-key-generator": "SSH Key Pair Generator",
  "network-webrtc-check": "WebRTC Privacy & Connection Checker",
  "data-uri-inspector": "Data URI Decoder & Inspector",
  "utm-link-builder": "UTM Link Builder",
  "timezone-planner": "World Time Zone Planner",
  "password-strength": "Password Strength Checker",
  "lua-json-converter": "Lua & Luau to JSON Converter",
});

const SEARCH_ALIASES = Object.freeze({
  base64: ["base64 encoder", "base64 decoder", "encode file to base64", "base64 to file"],
  "url-encoder": ["URL encode online", "URL decode online", "percent encoder"],
  "json-formatter": ["JSON beautifier", "JSON minifier", "JSON validator"],
  "hash-generator": ["SHA-256 hash online", "file checksum generator", "MD5 hash generator"],
  "uuid-generator": ["UUID v4 generator", "random UUID online", "NanoID generator"],
  "password-generator": ["random password generator", "secure password online", "API key generator"],
  "qr-generator": ["QR code generator", "URL to QR code", "download QR PNG"],
  "gothic-fraktur-text": ["Old English font generator", "blackletter text generator", "Fraktur copy and paste"],
  "cursive-script-text": ["cursive font generator", "script text copy paste", "calligraphy text online"],
  "outline-bubble-text": ["bubble text generator", "circled letters", "double-struck text"],
  "small-caps-generator": ["small caps font generator", "superscript text", "subscript text generator"],
  "zalgo-glitch-text": ["glitch text generator", "cursed text maker", "Zalgo text copy paste"],
  "upside-down-text": ["upside down text converter", "backwards text generator", "mirror text online"],
  "video-to-gif": ["video to GIF converter", "make GIF from video", "animated GIF maker"],
  "video-to-audio": ["extract audio from video", "video to MP3 or WAV", "video audio extractor"],
  "subtitle-converter": ["SRT to VTT converter", "VTT to SRT converter", "subtitle time shifter"],
  "image-compressor": ["compress JPG online", "compress PNG or WebP", "reduce image file size"],
  "image-resizer": ["resize image pixels", "photo resizer online", "image dimensions tool"],
  "pdf-merger": ["merge PDF files", "combine PDFs online", "join PDF pages"],
  "pdf-splitter": ["split PDF pages", "extract PDF pages", "PDF page range tool"],
  "csv-table-editor": ["CSV viewer online", "edit CSV in browser", "TSV table viewer"],
  "file-encryptor": ["encrypt file with password", "AES-256 file encryption", "decrypt local file"],
  "totp-authenticator": ["TOTP generator", "authenticator code generator", "six digit OTP online"],
  "password-strength": ["password strength checker", "password entropy calculator", "crack time estimator"],
  "lua-json-converter": ["Roblox Lua table to JSON", "Luau table converter", "JSON to Lua table"],
});

function shortenDescription(value, limit = 160) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text;
  const allowed = text.slice(0, limit - 1);
  const wordEnd = allowed.lastIndexOf(" ");
  return `${allowed.slice(0, wordEnd > limit - 48 ? wordEnd : limit - 1).replace(/[\s,;:.—-]+$/g, "")}…`;
}

function getToolSearchPhrase(tool) {
  if (PRIMARY_SEARCH_PHRASES[tool.slug]) return PRIMARY_SEARCH_PHRASES[tool.slug];
  let phrase = String(tool.title || tool.slug)
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s*[|:—–].*$/, "")
    .trim();
  if (phrase.length > 43) {
    const naturalParts = phrase.split(/\s*(?:,|;|\/|\s&\s)\s*/).filter(Boolean);
    phrase = naturalParts.find(part => part.length >= 12 && part.length <= 43) || phrase;
  }
  if (phrase.length > 43) {
    const words = phrase.split(/\s+/);
    while (words.join(" ").length > 43 && words.length > 2) words.pop();
    phrase = words.join(" ");
  }
  return phrase || String(tool.slug).replaceAll("-", " ");
}

function uniqueKeywords(values) {
  return [...new Set(values.map(value => String(value || "").replace(/\s+/g, " ").trim()).filter(Boolean))].slice(0, 12);
}

export function getNishDevToolSeo(tool = null) {
  if (!tool) return HUB_METADATA;
  const expansionRoute = getBrowserToolRouteBySource("devtool", { slug: tool.slug });
  if (expansionRoute) return getBrowserToolSeo(expansionRoute);
  const phrase = getToolSearchPhrase(tool);
  const title = `Free Online ${phrase} - Nish DevTools`;
  const description = shortenDescription(`${tool.description} Runs locally; files stay on your device.`);
  const slugKeywords = String(tool.slug).replaceAll("-", " ");
  const categoryKeyword = `${String(tool.category || "browser").toLowerCase()} tools`;
  const keywords = uniqueKeywords([
    phrase,
    `free online ${phrase.toLowerCase()}`,
    `${phrase.toLowerCase()} online`,
    slugKeywords,
    categoryKeyword,
    ...(SEARCH_ALIASES[tool.slug] || []),
  ]);
  const canonical = `${DEVTOOLS_ROOT}/${encodeURIComponent(tool.slug)}`;
  const guide = NISH_DEVTOOL_DOCUMENTS.find(document => document.slug === tool.slug);
  const jsonLd = Object.freeze({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: tool.title,
        applicationCategory: "UtilitiesApplication",
        operatingSystem: "Any modern web browser",
        description: tool.description,
        url: canonical,
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        ...(guide ? { featureList: guide.features } : {}),
      },
      breadcrumbSchema([{ name: "Nish Productions", url: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` }, { name: "Nish DevTools", url: DEVTOOLS_ROOT }, { name: tool.title, url: canonical }]),
    ],
  });
  return Object.freeze({ title, description, keywords, canonical, jsonLd });
}

export function getNishDevToolDocumentSeo(document = null) {
  if (!document) return DOCUMENTS_HUB_METADATA;
  const phrase = getToolSearchPhrase({ slug: document.slug, title: document.title });
  const title = `${phrase} Guide | Nish DevTools`;
  const description = shortenDescription(`How ${document.title} works: purpose, features, steps, use cases, and related tools. Runs locally in your browser.`);
  const canonical = `${DEVTOOLS_ROOT}/tool-documents/${encodeURIComponent(document.slug)}`;
  const keywords = uniqueKeywords([
    `${phrase} guide`,
    `how to use ${phrase.toLowerCase()}`,
    `${String(document.slug).replaceAll("-", " ")} documentation`,
    `${String(document.category || "browser").toLowerCase()} tool guide`,
    "Nish DevTools documentation",
  ]);
  const jsonLd = Object.freeze({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        headline: title,
        name: document.title,
        description,
        articleSection: document.category,
        keywords: keywords.join(", "),
        url: canonical,
        mainEntityOfPage: canonical,
        author: { "@type": "Organization", name: "Nish Productions" },
        publisher: { "@type": "Organization", name: "Nish Productions" },
      },
      {
        "@type": "HowTo",
        name: `How to use ${document.title}`,
        description: document.purpose,
        step: document.steps.map((text, index) => ({ "@type": "HowToStep", position: index + 1, name: `Step ${index + 1}`, text })),
      },
      breadcrumbSchema([
        { name: "Nish Productions", url: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` },
        { name: "Nish DevTools", url: DEVTOOLS_ROOT },
        { name: "Tool Documents", url: DOCUMENTS_HUB_METADATA.canonical },
        { name: document.title, url: canonical },
      ]),
    ],
  });
  return Object.freeze({ title, description, keywords, canonical, jsonLd });
}
