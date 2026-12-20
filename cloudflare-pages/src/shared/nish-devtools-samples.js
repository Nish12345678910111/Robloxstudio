const EXAMPLE_TEXT = Object.freeze({
  "video-chapter-marker-builder": "00:00:00 Intro\n00:00:18 Main idea\n00:01:05 Summary",
  "srt-vtt-caption-editor": "1\n00:00:01,000 --> 00:00:03,000\nWelcome to the demo.\n\n2\n00:00:03,500 --> 00:00:05,000\nCaptions stay in this browser.",
  "srt-to-vtt-converter": "1\n00:00:01,000 --> 00:00:03,000\nA sample subtitle cue.",
  "json-path-explorer": "{\n  \"user\": { \"name\": \"Ada\", \"scores\": [92, 87] },\n  \"active\": true\n}",
  "json-csv": "[{\"name\":\"Ada\",\"score\":92},{\"name\":\"Lin\",\"score\":87}]",
  "json-csv-converter": "[{\"name\":\"Ada\",\"score\":92},{\"name\":\"Lin\",\"score\":87}]",
  "jwt-decoder": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJzYW1wbGUtdXNlciIsIm5hbWUiOiJBZGEiLCJpYXQiOjE3MDAwMDAwMDAsImV4cCI6MTg5MzQ1NjAwMH0.c2FtcGxlLXNpZ25hdHVyZQ",
  "json-schema-tool": "{\n  \"name\": \"Ada\",\n  \"score\": 92,\n  \"active\": true\n}",
  "json-to-ts-generator": "{\n  \"id\": 7,\n  \"name\": \"Ada\",\n  \"active\": true\n}",
  "json-formatter-validator": "{\"name\":\"Ada\",\"scores\":[92,87],\"active\":true}",
  "json-yaml-converter": "{\n  \"name\": \"Ada\",\n  \"active\": true\n}",
  "xml-formatter-validator": "<catalog><item id=\"7\"><name>Notebook</name><price>12.5</price></item></catalog>",
  "html-css-formatter": "<main><h1>Hello, browser tools</h1><p>A local sample preview.</p></main>",
  "js-ts-formatter": "const greet = (name) => {\n  return `Hello, ${name}!`;\n};",
  "sql-formatter": "select name, score from students where score >= 80 order by score desc;",
  "regex-tester-debugger-live": "Ada Lovelace · ada@example.test · 2026-12-12",
  "text-diff-comparator": "Before: keep the source\nAfter: keep the source and add a result",
  "markdown-live-preview": "# Sample notes\n\nA **safe preview** with `inline code`.\n\n- Local editor\n- No upload",
  "markdown-html-converter": "# Browser sample\n\n- One item\n- **Another item**",
  "curl-command-builder": "https://api.example.test/items",
  "curl-code-converter": "curl -X GET 'https://api.example.test/items' -H 'Accept: application/json'",
  "url-encoder-query-parser": "https://example.test/search?q=browser+tools&lang=en#results",
  "number-base-ascii-converter": "42",
  "string-escaper-tool": "Hello, \"browser tools\"!",
  "unicode-codepoint-inspector": "Nish 🌍",
  "hex-dump-viewer": "Browser-local sample text",
  "mock-data-generator": "name,city,active\nAda,Delhi,true\nLin,Oslo,false",
  "api-schema-formatter": "{\n  \"openapi\": \"3.0.0\",\n  \"info\": { \"title\": \"Sample API\", \"version\": \"1.0.0\" }\n}",
  "robots-meta-tag-generator": "Allow: /public/\nDisallow: /private/",
  "csp-headers-builder": "default-src 'self'; img-src 'self' data:; object-src 'none'",
  "webhook-payload-tester": "{\n  \"event\": \"sample.created\",\n  \"id\": 7\n}",
  "semver-comparator": "1.4.0",
  "gitignore-env-generator": "node_modules\ndist\n.env.local",
  "devops-snippet-builder": "app:\n  name: sample-service\n  replicas: 2",
  "browser-cli-sandbox": "help",
  "code-diff-viewer": "- old line\n+ new line",
  "ascii-art-generator": "NISH",
  "emoji-symbol-picker": "sparkle",
  "svg-formatter-cleaner": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 120 80\"><rect width=\"120\" height=\"80\" rx=\"12\" fill=\"#536dfe\"/><text x=\"60\" y=\"48\" text-anchor=\"middle\" fill=\"white\">Hi</text></svg>",
  "svg-optimizer": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 120 80\"><circle cx=\"40\" cy=\"40\" r=\"24\" fill=\"#536dfe\"/></svg>",
  "svg-to-raster-converter": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 160 100\"><rect width=\"160\" height=\"100\" rx=\"16\" fill=\"#536dfe\"/><text x=\"80\" y=\"58\" text-anchor=\"middle\" fill=\"white\" font-size=\"20\">Sample</text></svg>",
  "flowchart-node-sketcher": "Start\nReview input\nCreate result\nDone",
  "svg-bar-chart-maker": "North,12\nSouth,18\nWest,9",
  "svg-donut-chart-maker": "Design,35\nBuild,45\nReview,20",
  "css-gradient-generator": "#536dfe",
  "wcag-contrast-checker": "#1d2b53",
  "color-format-converter": "#536dfe",
  "color-harmony-generator": "#536dfe",
  "color-shade-scale-generator": "#536dfe",
  "barcode-generator": "1234567890",
  "avatar-monogram-maker": "AP",
  "meme-caption-builder": "TOP: A sample caption\nBOTTOM: Keep it local",
  "css-text-styler": "Browser tools",
  "type-scale-calculator": "16",
  "scientific-calculator": "12 * (3 + 4)",
  "percentage-discount-calculator": "",
  "unit-converter": "1024",
  "temperature-converter": "20",
  "timezone-world-clock": "Asia/Kolkata\nUTC\nAmerica/New_York",
  "date-difference-calculator": "",
  "word-reading-time-counter": "A short sample paragraph gives this local text tool something to count.",
  "text-case-converter": "A sample line for the browser.",
  "slug-filename-sanitizer": "A Useful Browser Tool for Busy People",
  "duplicate-line-cleaner": "apple\npear\napple\norange",
  "text-sorter": "pear\napple\norange",
  "find-replace-tool": "Replace this sample word in this sample sentence.",
  "lorem-ipsum-generator": "",
  "punctuation-normalizer": "Hello!!!   This   is a sample...",
  "citation-formatter": "",
  "flashcard-deck-builder": "What is a browser? | An app for viewing websites.\nWhat stays local? | Input processed in this tab.",
  "packing-checklist-maker": "ID and travel documents\nPhone charger\nWater bottle",
  "recipe-serving-scaler": "Flour,200,g\nMilk,250,ml\nEggs,2,pieces",
  "roman-numeral-converter": "2026",
  "number-to-words-converter": "42",
  "morse-code-translator": "HELLO WORLD",
  "nato-phonetic-helper": "NISH AI",
  "quick-notes-exporter": "A short note\nA next step\nA follow-up question",
});

function boundedNumber(value, control) {
  const number = Number(value);
  if (!Number.isFinite(number)) return control.initial;
  const min = Number.isFinite(Number(control.min)) ? Number(control.min) : number;
  const max = Number.isFinite(Number(control.max)) ? Number(control.max) : number;
  return Math.max(min, Math.min(max, number));
}

function sampleSettings(tool) {
  const base = Object.fromEntries((tool.controls || []).map(control => [control.key, control.initial]));
  const preferred = {
    width: 640, height: 360, outputWidth: 1280, outputHeight: 720, fps: 24, frameRate: 24,
    duration: 5, durationSeconds: 5, endSeconds: 5, endTime: 5, startSeconds: 0, startTime: 0,
    speed: 1.25, quality: 82, bitrate: 1600, targetKbps: 1600, count: 3, rows: 3, columns: 3,
    percent: 15, percentA: 60, percentB: 40, rate: 5, annualRate: 5, tipPercent: 10,
    taxPercent: 5, people: 3, servings: 4, amount: 42, value: 42,
    values: "12, 18, 24, 30", choices: "Option A\nOption B\nOption C",
    participants: "Ada\nLin\nSam", items: "First item\nSecond item\nThird item",
    text: "A short browser-local sample.", title: "Sample project", headline: "A clear sample title",
    foreground: "#1d2b53", background: "#f8fafc", primary: "#536dfe", accent: "#ff7a59",
    fill: "#536dfe", color: "#536dfe", startColor: "#536dfe", endColor: "#ff7a59",
    borderColor: "#ffffff", shadowColor: "#1d2b53", highlightColor: "#ffcf70",
  };
  for (const control of tool.controls || []) {
    if (control.type === "number" && Object.hasOwn(preferred, control.key)) base[control.key] = boundedNumber(preferred[control.key], control);
    else if (["text", "textarea"].includes(control.type) && Object.hasOwn(preferred, control.key)) base[control.key] = preferred[control.key];
    else if (control.type === "color" && Object.hasOwn(preferred, control.key)) base[control.key] = preferred[control.key];
  }
  return base;
}

const SAMPLE_SVG = Object.freeze([
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#536dfe"/><stop offset="1" stop-color="#9b51e0"/></linearGradient></defs><rect width="320" height="200" rx="24" fill="url(#g)"/><circle cx="245" cy="58" r="30" fill="#ffcf70"/><path d="M48 142 112 73l48 50 31-34 81 78H48Z" fill="#f7fbff" fill-opacity=".92"/><text x="26" y="34" fill="white" font-family="sans-serif" font-size="17" font-weight="700">Local sample</text></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" rx="24" fill="#eaf1ff"/><circle cx="160" cy="88" r="48" fill="#ff7a59"/><path d="M38 175c22-42 51-62 85-62 42 0 55 38 84 38 25 0 39-19 75-49v98H38Z" fill="#536dfe"/><text x="22" y="30" fill="#1d2b53" font-family="sans-serif" font-size="16" font-weight="700">Second sample</text></svg>`,
]);
const LOCAL_IMAGE_SAMPLE_SLUGS = new Set([
  "image-base64", "svg-optimizer", "favicon-generator", "color-palette", "exif-remover", "image-compressor", "image-resizer", "image-converter",
  "thumbnail-previewer", "image-blur-censor", "image-watermark", "meme-generator", "sprite-sheet-cutter", "image-collage", "color-blindness-sim", "ascii-image-art",
]);

function inferredSample(slug, group) {
  if (EXAMPLE_TEXT[slug] !== undefined) return EXAMPLE_TEXT[slug];
  if (group === "developer") {
    if (/json|jwt|schema|api-payload/.test(slug)) return "{\n  \"name\": \"Ada\",\n  \"score\": 92,\n  \"active\": true\n}";
    if (/csv|tsv|table/.test(slug)) return "name,score\nAda,92\nLin,87";
    if (/yaml|yml|kubernetes|devops/.test(slug)) return "name: sample-service\nreplicas: 2\nenabled: true";
    if (/xml|html/.test(slug)) return "<main><h1>Sample</h1><p>Browser-local preview.</p></main>";
    if (/sql|query/.test(slug)) return "select name, score from students where score >= 80 order by score desc;";
    if (/regex|pattern/.test(slug)) return "Ada Lovelace · ada@example.test · 2026-12-12";
    if (/url|uri|link|dns/.test(slug)) return "https://example.test/search?q=browser+tools";
    if (/curl|http|request/.test(slug)) return "curl -X GET 'https://api.example.test/items' -H 'Accept: application/json'";
    if (/diff|patch|compare/.test(slug)) return "- old line\n+ new line";
    if (/javascript|typescript|code|script|formatter/.test(slug)) return "const greet = (name) => `Hello, ${name}!`;";
    return "A safe sample value for local inspection.";
  }
  if (group === "design") {
    if (/svg|vector|icon|badge|wave|pattern|chart|flowchart/.test(slug)) return "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 160 100\"><rect width=\"160\" height=\"100\" rx=\"16\" fill=\"#536dfe\"/><text x=\"80\" y=\"58\" text-anchor=\"middle\" fill=\"white\">Sample</text></svg>";
    if (/color|contrast|palette|shade|harmony/.test(slug)) return "#536dfe";
    if (/text|caption|meme|monogram|ascii|emoji/.test(slug)) return "Browser tools";
    if (/css|gradient|shadow|glass|font|type/.test(slug)) return "A clear visual sample";
    return "Sample visual asset";
  }
  if (group === "everyday") {
    if (/markdown|notes|checklist|packing|habit|flashcard|recipe/.test(slug)) return "A sample item\nA second item\nA final note";
    if (/text|word|slug|case|sort|line|replace|punctuation/.test(slug)) return "A sample line for a browser-local text tool.";
    if (/morse|nato|phonetic|roman|words/.test(slug)) return "HELLO 42";
    if (/timezone|zone|clock/.test(slug)) return "Asia/Kolkata\nUTC\nAmerica/New_York";
    return "42";
  }
  if (group === "video") {
    if (/caption|subtitle|srt|vtt/.test(slug)) return "1\n00:00:01,000 --> 00:00:03,000\nA sample subtitle cue.";
    if (/chapter|timestamp/.test(slug)) return "00:00:00 Intro\n00:00:18 Main idea\n00:01:05 Summary";
    return "";
  }
  return "A browser-local sample.";
}

function inferSampleGroup(tool, slug) {
  if (tool.userToolGroup) return String(tool.userToolGroup);
  const category = String(tool.category || "").toLowerCase();
  if (/(^|[- ])(video|audio|caption|subtitle|chapter|motion|recorder)([- ]|$)/.test(`${slug} ${category}`)) return "video";
  if (/(^|[- ])(images?|photos?|visual|thumbnails?|svg|colors?|palettes?|icons?|avatars?|memes?|charts?|design|sprites?|favicons?)([- ]|$)/.test(`${slug} ${category}`)) return "design";
  if (/(developer|coding|code|data|security|web|json|csv|yaml|xml|html|css|javascript|typescript|sql|api)/.test(`${slug} ${category}`)) return "developer";
  return "everyday";
}

export function getNishDevToolSample(tool) {
  if (!tool || typeof tool !== "object") return { input: "", options: {}, sampleFiles: [], note: "Choose a tool to load its sample." };
  const slug = String(tool.userToolProcessor || tool.slug || "");
  const group = inferSampleGroup(tool, slug);
  const acceptsLocalMedia = /(?:audio|video)\//i.test(String(tool.accept || ""));
  const needsLocalFile = Boolean(tool.filesRequired) || LOCAL_IMAGE_SAMPLE_SLUGS.has(slug) || acceptsLocalMedia;
  const sampleFiles = needsLocalFile && group === "design"
    ? SAMPLE_SVG.slice(0, tool.multiple ? 2 : 1).map((text, index) => ({ name: `nish-sample-${index + 1}.svg`, type: "image/svg+xml", text }))
    : [];
  const input = needsLocalFile ? "" : inferredSample(slug, group);
  const note = sampleFiles.length
    ? `${sampleFiles.length} safe sample ${sampleFiles.length === 1 ? "image is" : "images are"} loaded. They are generated locally and never uploaded.`
    : needsLocalFile
      ? "Sample settings loaded. Choose a local media file to preview or run this tool; Nish DevTools does not upload it."
      : "A safe example is loaded. Edit it freely; processing stays in this browser.";
  return { input, options: sampleSettings(tool), sampleFiles, note };
}
