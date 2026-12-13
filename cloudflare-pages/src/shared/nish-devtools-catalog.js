import { EXTRA_NISH_DEVTOOLS } from "./nish-devtools-extra-catalog.js";
import { NISH_DEVTOOLS_EXPANDED } from "./nish-devtools-expanded-catalog.js";

export const NISH_DEVTOOLS_CATEGORIES = Object.freeze([
  "Text & Fonts",
  "Code & Data",
  "Images & Design",
  "PDF & Documents",
  "Video & Audio",
  "Calculators",
  "Privacy & Security",
  "Games & Fun",
  "Planning & Productivity",
  "Device Tools",
  "Video Editing & Motion",
  "Media, Design & Visual Assets",
  "Everyday Calculators & Text Tools",
  "Developer & Coding Tools",
]);

const tool = (slug, title, category, description, notes, options = {}) => ({
  slug, title, category, description, notes,
  extension: options.extension || "txt",
  accept: options.accept || ".txt,.json,.csv,.md,.js,.css,.html,.svg,.xml,.yaml,.yml,.toml,.sql,.sh,.lua,.luau,.py",
  multiple: options.multiple === true,
  capture: options.capture || "",
  controls: options.controls || [],
  placeholder: options.placeholder || "Type or paste input here, or drop a local file above.",
});

const select = (key, label, values, initial = values[0]) => ({ key, label, type: "select", values, initial });
const number = (key, label, initial, min = 1, max = 1000, step = 1) => ({ key, label, type: "number", initial, min, max, step });
const text = (key, label, initial = "") => ({ key, label, type: "text", initial });
const textarea = (key, label, initial = "") => ({ key, label, type: "textarea", initial });
const checkbox = (key, label, initial = false) => ({ key, label, type: "checkbox", initial });

const CORE_NISH_DEVTOOLS = [
  tool("base64", "Base64 Encoder & Decoder", "Encoding & Crypto", "Encode text or local files to Base64, or decode Base64 text back into a downloadable file.", "Tip: Base64 turns text or a file into safe plain text, which increases file size by about 33%. Download the result as a .txt file, or upload that Base64 .txt later to restore the original file on your device.", { extension: "txt", accept: "*/*", controls: [select("mode", "Action", ["Encode", "Decode"]), text("filename", "Decoded filename", "decoded-file.bin"), text("mimeType", "Decoded MIME type", "application/octet-stream")] }),
  tool("url-encoder", "URL Encoder & Decoder", "Encoding & Crypto", "Percent-encode or decode URL components without sending them anywhere.", "Use component mode for query values and full URL mode when preserving URL separators.", { controls: [select("mode", "Action", ["Encode component", "Decode component", "Encode full URL", "Decode full URL"])] }),
  tool("json-formatter", "JSON Formatter, Minifier & Validator", "JSON & Data", "Validate JSON, pretty-print it, or minify it for transport.", "Parsing is local. Invalid JSON reports the browser parser's error without changing your input.", { extension: "json", accept: ".json,.txt", controls: [select("mode", "Action", ["Pretty print", "Minify", "Validate only"])] }),
  tool("jwt-decoder", "JWT Token Decoder & Inspector", "Encoding & Crypto", "Decode a JSON Web Token header and payload locally; no signature verification is performed.", "A decoded JWT is not trusted or verified. Never paste production secrets into a public computer.", { extension: "json", accept: ".txt,.jwt,.json", placeholder: "Paste a three-part JWT token here." }),
  tool("hash-generator", "Hash Generator (SHA-256, SHA-512, SHA-1, MD5)", "Encoding & Crypto", "Generate a digest for text or a local file using Web Crypto or a local MD5 implementation.", "Hashes are one-way fingerprints, not encryption. Large files are read locally in this tab.", { extension: "txt", accept: "*/*", controls: [select("algorithm", "Algorithm", ["SHA-256", "SHA-512", "SHA-1", "MD5"])] }),
  tool("uuid-generator", "Bulk UUID v4 & NanoID Generator", "Generators & Converters", "Create cryptographically random UUID v4 or NanoID values in bulk.", "Random values come from the browser cryptographic random-number generator.", { controls: [select("mode", "ID format", ["UUID v4", "NanoID"]), number("count", "Count", 10, 1, 500), number("length", "NanoID length", 21, 4, 128)] }),
  tool("regex-tester", "Regex Tester & Match Extractor", "Web & Security", "Run a JavaScript regular expression against local text and inspect matches, indices, and capture groups.", "Patterns and input stay in this tab. Global matches are bounded to prevent runaway output.", { controls: [text("pattern", "Regular expression", "\\b\w+\\b"), text("flags", "Flags", "gi")] }),
  tool("timestamp-converter", "Unix Timestamp & ISO Date Converter", "Generators & Converters", "Convert Unix seconds or milliseconds to an ISO date, and convert dates back to Unix time.", "The displayed local time uses your browser timezone; UTC is shown for portability.", { controls: [select("mode", "Conversion", ["Timestamp to date", "Date to timestamp"]), select("unit", "Timestamp unit", ["Seconds", "Milliseconds"])] }),
  tool("html-entities", "HTML Entity Encoder & Decoder", "Web & Security", "Encode reserved HTML characters as entities or decode common named and numeric entities.", "The result is text only; it is never inserted as live HTML.", { controls: [select("mode", "Action", ["Encode", "Decode"])] }),
  tool("hex-ascii", "Hex, Binary & Text Converter", "Encoding & Crypto", "Convert between UTF-8 text, hexadecimal bytes, and binary byte strings.", "UTF-8 decoding is strict so malformed byte sequences are reported instead of silently corrupted.", { controls: [select("mode", "Conversion", ["Text to hex", "Hex to text", "Text to binary", "Binary to text"])] }),
  tool("json-csv", "JSON ↔ CSV Converter", "JSON & Data", "Convert arrays of JSON objects to CSV or parse CSV rows into JSON objects.", "CSV quoting, commas, line breaks, and doubled quotes are handled locally.", { extension: "csv", accept: ".json,.csv,.txt", controls: [select("mode", "Direction", ["JSON to CSV", "CSV to JSON"])] }),
  tool("yaml-json", "YAML ↔ JSON Converter", "JSON & Data", "Convert YAML documents to JSON or JSON values to YAML in the browser.", "Uses a safe YAML schema. Custom tags and executable constructors are not enabled.", { extension: "yaml", accept: ".yaml,.yml,.json,.txt", controls: [select("mode", "Direction", ["YAML to JSON", "JSON to YAML"])] }),
  tool("text-diff", "Text & Code Diff Checker", "JSON & Data", "Compare two text versions and produce a compact line-by-line diff.", "Paste the original on the left and the revised text in the comparison field. Matching is local.", { extension: "diff", controls: [textarea("compareText", "Compare against", "")] }),
  tool("password-generator", "Cryptographic Password & API Key Generator", "Encoding & Crypto", "Generate a random password or API-key-style string with browser cryptography.", "Generated values are not saved or sent to a server. Store them in a trusted password manager.", { controls: [number("length", "Length", 24, 8, 256), checkbox("uppercase", "Include uppercase letters", true), checkbox("lowercase", "Include lowercase letters", true), checkbox("digits", "Include digits", true), checkbox("symbols", "Include symbols", true)] }),
  tool("color-converter", "Color Converter & Contrast Checker", "Generators & Converters", "Convert HEX, RGB, and HSL colors and calculate WCAG contrast against black and white.", "Contrast ratios are calculated from the provided sRGB color; aim for 4.5:1 for normal text.", { controls: [select("mode", "Input format", ["Auto detect", "HEX", "RGB", "HSL"])] }),
  tool("image-base64", "Image ↔ Base64 & Data URI Converter", "Video, Audio & Image", "Encode a local image as Base64/Data URI or decode image Base64 into a downloadable file.", "Image bytes remain on your device. Base64 output is ~33% larger than the original image.", { extension: "txt", accept: "image/*,.txt,.b64", controls: [select("mode", "Action", ["Image to Base64", "Image to Data URI", "Base64 to image"]), text("filename", "Decoded filename", "decoded-image.png")] }),
  tool("svg-optimizer", "SVG Optimizer & PNG Exporter", "Video, Audio & Image", "Remove safe SVG comments and excess whitespace, inspect SVG markup, or export it as a PNG.", "SVG is processed in this browser. Scripts, event handlers, foreign objects, and external references are stripped before preview/export.", { extension: "svg", accept: ".svg,image/svg+xml", controls: [select("mode", "Output", ["Optimized SVG", "PNG image"]), number("width", "PNG width", 1024, 16, 4096)] }),
  tool("qr-generator", "QR Code Generator", "Generators & Converters", "Generate a downloadable QR code as PNG or SVG from text or a URL.", "QR data is encoded locally; avoid placing passwords or private tokens in a public QR code.", { extension: "png", controls: [select("format", "Output format", ["PNG", "SVG"]), number("size", "Pixel size", 512, 128, 2048)] }),
  tool("markdown-preview", "Markdown Editor & HTML Exporter", "PDF & Docs", "Render a safe Markdown preview and export a standalone HTML copy.", "Raw HTML is escaped and links are restricted to HTTP(S); preview content runs in a sandboxed frame.", { extension: "html", accept: ".md,.markdown,.txt", controls: [select("mode", "Output", ["Preview HTML", "Plain text"])] }),
  tool("css-minifier", "CSS & JS Minifier / Beautifier", "JSON & Data", "Minify or format CSS and JavaScript source text locally.", "Formatting is syntax-aware at a lightweight level; review minified production bundles before publishing.", { extension: "css", accept: ".css,.js,.mjs,.cjs,.txt", controls: [select("language", "Language", ["CSS", "JavaScript"]), select("mode", "Action", ["Minify", "Beautify"])] }),
  tool("sql-formatter", "SQL Query Formatter", "JSON & Data", "Format a SQL query with readable clauses, indentation, and line breaks.", "Formatting is dialect-neutral and does not execute the query or connect to a database.", { extension: "sql", accept: ".sql,.txt", controls: [select("mode", "Case", ["Uppercase keywords", "Lowercase keywords"])] }),
  tool("cron-parser", "Cron Expression Parser & Explainer", "Web & Security", "Explain a five-field cron schedule and show upcoming local run times.", "The parser handles standard five-field expressions with lists, ranges, steps, and wildcards; it does not execute jobs.", { extension: "txt", placeholder: "Example: */15 9-17 * * 1-5", controls: [text("timezone", "IANA timezone (optional)", "")] }),
  tool("chmod-calculator", "Linux Chmod Permission Calculator", "Web & Security", "Convert octal chmod values such as 755 into symbolic permissions and explain owner/group/other access.", "This is a permission calculator only; it never changes files on your device.", { extension: "txt", placeholder: "Enter an octal mode such as 755 or symbolic mode such as rwxr-xr-x." }),
  tool("cidr-subnet", "IPv4 CIDR & Subnet Calculator", "Web & Security", "Calculate IPv4 network, mask, broadcast address, and usable host range from CIDR notation.", "IPv4 values are calculated locally; private and public ranges are treated the same.", { extension: "txt", placeholder: "Example: 192.168.1.42/24" }),
  tool("case-converter", "String Case & Slug Converter", "Generators & Converters", "Convert words between camel, Pascal, snake, kebab, title, upper, lower, and slug case.", "Punctuation and whitespace are normalized while Unicode letters are preserved where possible.", { controls: [select("mode", "Target case", ["camelCase", "PascalCase", "snake_case", "kebab-case", "Title Case", "UPPERCASE", "lowercase", "slug"])] }),
  tool("word-counter", "Word, Character, Line & Byte Counter", "JSON & Data", "Count words, grapheme characters, lines, and UTF-8 bytes, including file input.", "Byte counts use UTF-8, not JavaScript UTF-16 code units.", { extension: "txt", accept: "*/*" }),
  tool("lorem-ipsum", "Developer Dummy Data & Lorem Ipsum Generator", "Generators & Converters", "Generate repeatable lorem ipsum text for mockups and sample content.", "Generated sample copy is offline and contains no user data.", { extension: "txt", controls: [select("unit", "Generate", ["Words", "Sentences", "Paragraphs"]), number("count", "Count", 40, 1, 500)] }),
  tool("number-base", "Number Base Converter (Dec, Hex, Oct, Bin)", "Generators & Converters", "Convert integers between decimal, hexadecimal, octal, and binary using arbitrary-precision integers.", "BigInt preserves large integer values exactly; fractional numbers are not accepted.", { controls: [select("fromBase", "Input base", ["Auto detect", "Decimal", "Hexadecimal", "Octal", "Binary"]), select("toBase", "Output base", ["Decimal", "Hexadecimal", "Octal", "Binary"])] }),
  tool("user-agent-parser", "Browser & User-Agent Inspector", "Web & Security", "Inspect the browser user-agent string and identify common browser, operating system, and device hints.", "User-agent values are approximate and can be changed or reduced by browser privacy settings.", { extension: "json", placeholder: "Leave blank to inspect this browser's user-agent string." }),
  tool("rot13-cipher", "Caesar / ROT13 & XOR Text Cipher", "Encoding & Crypto", "Apply ROT13, Caesar shifting, or repeating-key XOR to text.", "These classical ciphers are educational obfuscation only, not secure encryption.", { controls: [select("mode", "Cipher", ["ROT13", "Caesar", "XOR encode (hex)", "XOR decode (hex)"]), number("shift", "Caesar shift", 13, 0, 25), text("key", "XOR key", "nish")] }),
  tool("video-fps", "Video FPS & Frame Rate Converter", "Video, Audio & Image", "Re-record a local video through Canvas/MediaRecorder at a selected frame rate.", "Conversion runs locally in real time and exports a browser-supported WebM/MP4 recording. Keep the tab open until it finishes.", { extension: "webm", accept: "video/*", controls: [select("fps", "Target FPS", ["5", "10", "12", "15", "24", "30"]), number("width", "Output width (0 = original)", 0, 0, 3840)] }),
  tool("video-compressor", "Video Compressor & Resolution Scaler", "Video, Audio & Image", "Scale a local video to a lower resolution and record it with a reduced target bitrate.", "Compression uses local Canvas and MediaRecorder; codec and audio support depend on this browser.", { extension: "webm", accept: "video/*", controls: [select("resolution", "Maximum width", ["Original", "1280 (720p)", "854 (480p)", "640 (360p)"]), number("bitrate", "Video bitrate (kbps)", 1200, 150, 12000)] }),
  tool("video-to-audio", "Video to Audio Extractor (MP3 / WAV)", "Video, Audio & Image", "Extract the audio track from a local video and save WAV or MP3 where browser codecs support it.", "Audio is decoded locally. WAV is lossless PCM; MP3 uses an in-browser encoder.", { extension: "wav", accept: "video/*,audio/*", controls: [select("format", "Output format", ["WAV", "MP3"]), number("bitrate", "MP3 bitrate (kbps)", 128, 64, 320)] }),
  tool("video-trimmer", "Video Trimmer & Clip Cutter", "Video, Audio & Image", "Cut a selected time range from a local video and export a browser-supported recording.", "Trimming happens locally in real time. The exported container is selected from supported MediaRecorder codecs.", { extension: "webm", accept: "video/*", controls: [number("start", "Start time (seconds)", 0, 0, 86400, 0.1), number("end", "End time (seconds; 0 = end)", 0, 0, 86400, 0.1)] }),
  tool("video-to-gif", "Video to Animated GIF / WebP Maker", "Video, Audio & Image", "Sample a local video into a compact animated GIF; the result is encoded in this browser.", "GIFs are limited to a short clip and modest dimensions to protect memory. Animated WebP is available only where supported.", { extension: "gif", accept: "video/*", controls: [number("duration", "Clip duration (seconds)", 3, 1, 10), number("fps", "GIF frame rate", 8, 2, 15), number("width", "GIF width", 320, 80, 640)] }),
  tool("audio-converter", "Audio Format & Bitrate Converter (WAV / MP3 / OGG)", "Video, Audio & Image", "Decode local audio and export WAV or MP3; OGG recording is used where the browser provides an Ogg codec.", "Audio is processed in this tab. Format and bitrate availability depends on browser codec support.", { extension: "wav", accept: "audio/*,video/*", controls: [select("format", "Output format", ["WAV", "MP3", "OGG"]), number("bitrate", "Bitrate (kbps)", 160, 64, 320)] }),
  tool("audio-trimmer", "Audio Cutter & Ringtone Trimmer", "Video, Audio & Image", "Trim a local audio file between start and end times and export a WAV clip.", "PCM WAV export avoids server uploads and keeps the exact selected samples.", { extension: "wav", accept: "audio/*,video/*", controls: [number("start", "Start time (seconds)", 0, 0, 86400, 0.1), number("end", "End time (seconds; 0 = end)", 0, 0, 86400, 0.1)] }),
  tool("image-compressor", "Image Compressor & Quality Optimizer", "Video, Audio & Image", "Re-encode a local image as JPEG or WebP with a selectable quality setting.", "Lossy quality can reduce file size; transparent pixels are flattened to white for JPEG.", { extension: "webp", accept: "image/*", controls: [select("format", "Output format", ["WebP", "JPEG", "PNG"]), number("quality", "Quality percent", 82, 10, 100)] }),
  tool("image-resizer", "Image Resizer & Aspect Ratio Cropper", "Video, Audio & Image", "Resize a local image to custom pixel dimensions or common square presets.", "The image is decoded and exported locally. Keep aspect ratio enabled to avoid stretching.", { extension: "png", accept: "image/*", controls: [number("width", "Width", 512, 1, 8192), number("height", "Height", 512, 1, 8192), checkbox("keepAspect", "Keep aspect ratio", true), select("format", "Output format", ["PNG", "JPEG", "WebP"])] }),
  tool("image-converter", "Image Format Converter (PNG ↔ JPG ↔ WebP ↔ ICO)", "Video, Audio & Image", "Convert a local image into PNG, JPEG, WebP, or a single-image ICO file.", "Canvas conversion is local. JPEG does not preserve transparency; ICO output uses a 32-bit PNG-backed icon.", { extension: "png", accept: "image/*", controls: [select("format", "Output format", ["PNG", "JPEG", "WebP", "ICO"]), number("quality", "Quality percent", 90, 10, 100)] }),
  tool("favicon-generator", "Favicon & App Icon Pack Generator", "Video, Audio & Image", "Create a ZIP of PNG app icons and a browser favicon from a local image.", "The generated 16, 32, 180, and 512 pixel icons are packaged locally as a ZIP.", { extension: "zip", accept: "image/*" }),
  tool("exif-remover", "Image EXIF Metadata Viewer & Stripper", "Video, Audio & Image", "Inspect JPEG EXIF metadata markers and re-encode the image to strip metadata.", "Re-encoding removes embedded metadata while retaining visible pixels. Original files are not modified.", { extension: "jpg", accept: "image/*" }),
  tool("color-palette", "Image Color Palette Extractor", "Video, Audio & Image", "Sample a local image and extract a small palette of its most common colors.", "Pixels are sampled in this browser; the original image is neither uploaded nor changed.", { extension: "json", accept: "image/*", controls: [number("colors", "Palette colors", 8, 2, 24)] }),
  tool("pdf-merger", "PDF Merger & Page Combiner", "PDF & Docs", "Merge multiple local PDF files into one downloadable PDF while preserving page order.", "PDF files are loaded locally using pdf-lib. Select files in the order you want them merged.", { extension: "pdf", accept: ".pdf,application/pdf", multiple: true }),
  tool("pdf-splitter", "PDF Page Splitter & Extractor", "PDF & Docs", "Extract selected page numbers or ranges from a local PDF into a new PDF.", "Page numbers are 1-based. Example: 1-3,5 extracts pages 1, 2, 3, and 5.", { extension: "pdf", accept: ".pdf,application/pdf", controls: [text("pages", "Pages to extract", "1")] }),
  tool("images-to-pdf", "Images to PDF Converter", "PDF & Docs", "Combine local JPG/PNG images into a paginated PDF document.", "Each image is fit proportionally onto a page. Input image order controls page order.", { extension: "pdf", accept: "image/*", multiple: true }),
  tool("zip-manager", "Browser ZIP Archiver & Extractor", "JSON & Data", "Create a ZIP from a JSON filename-to-text map or inspect/extract text files from a local ZIP archive.", "ZIP reading and writing are performed locally. Unsafe paths and oversized extraction entries are skipped.", { extension: "zip", accept: ".zip,application/zip,.json,.txt", controls: [select("mode", "Action", ["Create ZIP from JSON", "Inspect/extract text ZIP"])] }),
  tool("screen-recorder", "Browser Screen & Tab Recorder", "Video, Audio & Image", "Record a screen, window, or browser tab to a local WebM/MP4 download.", "The browser asks permission before capture. Stop recording to finalize the file; no stream is uploaded.", { extension: "webm", capture: "screen", controls: [checkbox("includeAudio", "Include tab/system audio", true)] }),
  tool("voice-recorder", "Browser Mic Voice Recorder", "Video, Audio & Image", "Record microphone audio locally with a live level visualizer and a downloadable audio file.", "Microphone permission is requested only after pressing Start. Stop to save the recording in this browser.", { extension: "webm", capture: "microphone" }),
  tool("unit-converter", "Developer & Data Storage Unit Converter", "Generators & Converters", "Convert storage sizes, CSS lengths, time units, and network throughput units.", "Binary units use powers of 1024; decimal units use powers of 1000. Network rates are converted to bytes per second.", { extension: "txt", controls: [select("unitFamily", "Unit family", ["Storage (decimal)", "Storage (binary)", "CSS length", "Time", "Network speed"]), text("fromUnit", "From unit", "MB"), text("toUnit", "To unit", "MiB")] }),
];

const TEXT_TOOL_SLUGS = new Set([
  "fancy-font-generator", "gothic-fraktur-text", "cursive-script-text", "outline-bubble-text", "small-caps-generator", "zalgo-glitch-text",
  "upside-down-text", "aesthetic-vaporwave-text", "strikethrough-underline-text", "ascii-banner-generator", "text-cleaner-normalizer",
  "find-replace-batch", "line-sorter-deduper", "text-prefix-suffix", "morse-braille-translator", "word-counter", "case-converter", "lorem-ipsum",
]);
const MEDIA_TOOL_SLUGS = new Set(["screen-recorder", "voice-recorder", "tone-generator", "bpm-metronome", "mic-tester", "text-to-speech", "focus-sound-mixer"]);
const IMAGE_TOOL_SLUGS = new Set([
  "svg-optimizer", "image-base64", "favicon-generator", "color-palette", "exif-remover", "image-compressor", "image-resizer", "image-converter",
  "thumbnail-previewer", "image-blur-censor", "image-watermark", "meme-generator", "sprite-sheet-cutter", "image-collage", "color-blindness-sim", "ascii-image-art",
]);
const DOCUMENT_TOOL_SLUGS = new Set(["pdf-merger", "pdf-splitter", "images-to-pdf", "pdf-rotator-reorder", "pdf-text-extractor", "pdf-watermark", "invoice-pdf-maker", "markdown-preview"]);
const CALCULATOR_TOOL_SLUGS = new Set([
  "timestamp-converter", "uuid-generator", "cron-parser", "chmod-calculator", "cidr-subnet", "date-diff-calc", "video-bitrate-calc", "dpi-print-calc", "unit-converter",
]);
const SECURITY_TOOL_SLUGS = new Set([
  "jwt-decoder", "hash-generator", "password-generator", "regex-tester", "rot13-cipher", "file-encryptor", "totp-authenticator", "ssl-cert-decoder",
  "ssh-key-generator", "network-webrtc-check", "data-uri-inspector", "password-strength",
]);
const GAME_TOOL_SLUGS = new Set(["wheel-spinner"]);
const PLANNER_TOOL_SLUGS = new Set(["pomodoro-stopwatch", "timezone-planner"]);
const DEVICE_TOOL_SLUGS = new Set(["mouse-cps-tester", "dead-pixel-tester", "keyboard-tester", "mic-tester"]);

function toolCategory(slug) {
  if (TEXT_TOOL_SLUGS.has(slug) || /^(?:text-|word-|line-|case-)/.test(slug)) return "Text & Fonts";
  if (MEDIA_TOOL_SLUGS.has(slug) || /^(?:video-|audio-)/.test(slug)) return "Video & Audio";
  if (DOCUMENT_TOOL_SLUGS.has(slug) || /^(?:pdf-|invoice-)/.test(slug)) return "PDF & Documents";
  if (IMAGE_TOOL_SLUGS.has(slug) || /^(?:image-|color-|svg-)/.test(slug)) return "Images & Design";
  if (GAME_TOOL_SLUGS.has(slug)) return "Games & Fun";
  if (PLANNER_TOOL_SLUGS.has(slug)) return "Planning & Productivity";
  if (DEVICE_TOOL_SLUGS.has(slug)) return "Device Tools";
  if (CALCULATOR_TOOL_SLUGS.has(slug) || /(?:-calc(?:ulator)?|^number-base$)/.test(slug)) return "Calculators";
  if (SECURITY_TOOL_SLUGS.has(slug)) return "Privacy & Security";
  return "Code & Data";
}

const EXPANDED_TOOL_SLUGS = new Set(NISH_DEVTOOLS_EXPANDED.map(item => item.slug));
const allToolRows = [...CORE_NISH_DEVTOOLS, ...EXTRA_NISH_DEVTOOLS, ...NISH_DEVTOOLS_EXPANDED];
const lastToolRowIndex = new Map();
allToolRows.forEach((item, index) => lastToolRowIndex.set(item.slug, index));
export const NISH_DEVTOOLS = Object.freeze(allToolRows.filter((item, index) => lastToolRowIndex.get(item.slug) === index).map(item => Object.freeze({
  ...item,
  category: EXPANDED_TOOL_SLUGS.has(item.slug) ? item.category : toolCategory(item.slug),
})));
export const NISH_DEVTOOL_BY_SLUG = new Map(NISH_DEVTOOLS.map(item => [item.slug, item]));
