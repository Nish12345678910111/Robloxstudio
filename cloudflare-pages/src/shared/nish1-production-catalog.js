import { PRODUCTION_PRESENCE_DISCLOSURE } from "./production-presence-disclosure.js";
import { getProductionNetworkDisclosure } from "./production-network-disclosures.js";
import { NISH_ONLINE_GAMES } from "./nish-online-games-catalog.js";

const EXPANSION_PREFIX = "expansion:";

function makeTool(slug, title, description, experience, keywords = []) {
  const localProcessing = !experience.startsWith("api-");
  const toolTitle = title.split(/[—–(]/)[0].trim();
  const dataNote = localProcessing
    ? "This workspace processes the input in your browser. Local files are not uploaded to a Nish server."
    : getProductionNetworkDisclosure(experience);
  return Object.freeze({
    slug,
    title,
    shortTitle: toolTitle,
    description,
    kind: "nish1-custom",
    experience,
    keywords: Object.freeze([...new Set([title, toolTitle, slug.replaceAll("-", " "), ...keywords])]),
    guide: Object.freeze([
      `Open ${toolTitle.toLowerCase()} and enter or choose the input described on the page.`,
      "Run the operation to review the result before downloading or copying it.",
      dataNote,
    ]),
    faqs: Object.freeze([
      Object.freeze([`How do I use ${toolTitle}?`, `${description} Review the result in the workspace before saving it.`]),
      Object.freeze(["Where is my data processed?", dataNote]),
      Object.freeze(["Does this production page send telemetry?", PRODUCTION_PRESENCE_DISCLOSURE]),
      Object.freeze([`Can I rely on ${toolTitle}'s result without checking it?`, "Treat the output as a practical starting point. Review it and verify details that depend on current platform rules, professional guidance, or your own configuration before using it."]),
    ]),
    clientOnly: true,
  });
}

function makeSuite(slug, brand, shortTitle, description, category, icon, tools) {
  return Object.freeze({
    slug: `nish1/${slug}`,
    title: `Nish ${brand} — ${shortTitle}`,
    shortTitle,
    description,
    category,
    icon,
    tools: Object.freeze(tools.map(args => makeTool(...args))),
  });
}

export const NISH1_PRODUCTION_SUITES = Object.freeze([
  makeSuite("document-studio", "DocForge", "PDF & Document Studio", "A browser-first document workspace for merging, splitting, optimizing, converting, signing, and extracting text from PDFs.", "Web & Design", "▤", [
    ["pdf-workbench", "PDF Merge & Split Workbench", "Reorder local PDF files, merge documents, and extract selected page ranges.", `${EXPANSION_PREFIX}pdf-tools`, ["merge PDF", "split PDF", "reorder pages"]],
    ["pdf-compress", "PDF Optimizer", "Re-save a local PDF with compact object streams and compare its before-and-after size. Optimization is lossless and may not shrink every file.", "pdf-compress", ["compress PDF", "optimize PDF"]],
    ["pdf-convert", "PDF & Image Converter", "Convert local images to PDF or render selected PDF pages to PNG images in this browser.", "pdf-convert", ["PDF to PNG", "image to PDF"]],
    ["pdf-sign", "Visible PDF Signature Stamp", "Place a typed signature mark on a selected PDF page and download the stamped document. This is not a certificate-backed digital signature.", "pdf-sign", ["sign PDF", "signature stamp"]],
    ["pdf-ocr", "PDF & Image Text Extractor", "Extract visible text from a local PDF or image using browser OCR support where available. No file is uploaded.", "pdf-ocr", ["OCR PDF", "image text recognition", "extract text"]],
  ]),
  makeSuite("image-lab", "PixelWorks", "Image Resize & Design Lab", "Resize, crop, convert, or key a simple flat-color background from local raster images.", "Web & Design", "▧", [
    ["image-resize-crop", "Image Resizer & Cropper", "Resize or center-crop a local raster image to exact pixel dimensions and export PNG, JPEG, or WebP.", "image-resize", ["resize image", "crop photo"]],
    ["image-format-converter", "Image Format Converter", "Convert a local raster image between PNG, JPEG, and WebP, with a quality setting for lossy formats.", "image-convert", ["PNG to JPG", "WebP converter"]],
    ["background-remover", "Flat Background Remover", "Make pixels close to a color you select transparent. This works best on simple, evenly colored backgrounds, not as AI portrait segmentation.", "background-remover", ["remove background", "transparent PNG", "chroma key"]],
    ["image-annotator", "Screenshot Annotator", "Draw, highlight, and add a caption to a local screenshot, then export the annotated image.", "screenshot-annotator", ["annotate screenshot", "image markup"]],
  ]),
  makeSuite("animation-studio", "FrameFoundry", "GIF & Frame Studio", "Create small animations from local image frames and tune the timing before downloading a GIF.", "AI & Creators", "▤", [
    ["gif-maker", "Animated GIF Maker", "Combine local image frames into a looping GIF with a selected frame rate and output size.", "gif-maker", ["make GIF", "image sequence"]],
    ["gif-frame-composer", "GIF Frame Composer", "Build a compact GIF from a second set of local frames with a custom delay and repeat setting.", "gif-maker", ["GIF composer", "animated image"]],
  ]),
  makeSuite("audio-lab", "WaveBench", "Audio Trim & Convert Studio", "Trim local audio clips and convert decoded audio to an uncompressed WAV file in your browser.", "AI & Creators", "♫", [
    ["audio-trimmer", "Audio Clip Trimmer", "Trim a local audio file between start and end seconds and export the selected audio as WAV.", "audio-trimmer", ["trim audio", "cut audio"]],
    ["audio-converter", "Audio to WAV Converter", "Decode a local audio file in the browser and export a PCM WAV copy.", "audio-convert", ["audio converter", "MP3 to WAV"]],
  ]),
  makeSuite("video-lab", "ClipCraft", "Video Trim & Inspect Studio", "Inspect local video properties and export a selected playback range as WebM when the browser supports MediaRecorder.", "AI & Creators", "▶", [
    ["video-trimmer", "Video Clip Trimmer", "Record a chosen time range from a local video as WebM using browser media APIs. Browser codec support varies.", "video-trimmer", ["trim video", "cut video", "WebM"]],
    ["video-details", "Video Properties Inspector", "Inspect dimensions, duration, and playback information for a local video without uploading it.", "video-details", ["video metadata", "video dimensions"]],
  ]),
  makeSuite("notes-writing", "NoteNest", "Notes & Writing Desk", "Capture browser-local notes and inspect word, sentence, and reading-time counts.", "Web & Design", "✎", [
    ["local-notes", "Private Local Notes", "Create, edit, and download notes stored only in this browser profile.", `${EXPANSION_PREFIX}scratchpad`, ["notes", "scratchpad", "markdown notes"]],
    ["word-counter", "Word & Readability Counter", "Count words, characters, sentences, paragraphs, and estimated reading time in pasted text.", "word-counter", ["word count", "character count", "reading time"]],
  ]),
  makeSuite("task-planner", "TaskFlow", "Task & Project Planner", "Turn a quick task list into a reusable checklist or project plan without creating an account.", "Web & Design", "☑", [
    ["todo-list", "To-Do List Builder", "Turn one task per line into a printable Markdown checklist and a downloadable text file.", "todo-list", ["to-do list", "checklist"]],
    ["project-checklist", "Project Checklist Planner", "Group tasks by project phase and export a small milestone checklist.", "project-checklist", ["project plan", "milestone checklist"]],
  ]),
  makeSuite("focus-studio", "FocusFlow", "Pomodoro & Focus Studio", "Plan focused work blocks and run an on-page timer without sending activity data to a server.", "Web & Design", "◷", [
    ["pomodoro-timer", "Pomodoro Focus Timer", "Run configurable focus and break blocks with start, pause, and reset controls.", "pomodoro-timer", ["Pomodoro", "focus timer"]],
    ["focus-session-planner", "Focus Session Planner", "Build a sequence of focus and rest blocks from a total time budget.", "focus-plan", ["study schedule", "focus blocks"]],
  ]),
  makeSuite("habit-lab", "HabitGarden", "Habit & Streak Tracker", "Track habits locally in this browser and make a simple weekly streak plan.", "Web & Design", "✦", [
    ["habit-tracker", "Local Habit Tracker", "Create habits, check off dates, and export or restore a private local backup.", `${EXPANSION_PREFIX}habit-tracker`, ["habit tracker", "streaks"]],
    ["habit-streak-report", "Habit Streak Planner", "Review a pasted list of habit completion dates and generate a weekly progress summary.", "habit-report", ["habit streak report", "weekly habits"]],
  ]),
  makeSuite("qr-link-studio", "QuickLink", "QR Code & Link Studio", "Create downloadable QR codes from text or HTTPS links and prepare multiple codes from a list.", "Developer & Security", "▦", [
    ["qr-code-maker", "QR Code Maker", "Generate a PNG QR code from text or a validated web link, with adjustable error correction.", "qr-generator", ["QR code generator", "create QR"]],
    ["qr-batch-maker", "Batch QR Label Sheet", "Generate a printable SVG sheet of QR codes from one label and URL per line.", "qr-batch", ["bulk QR", "QR labels"]],
  ]),
  makeSuite("json-studio", "DataLens", "JSON & Structured Data Studio", "Format and validate JSON, or transform JSON records into CSV for local use.", "Developer & Security", "{}", [
    ["json-formatter", "JSON Formatter & Validator", "Parse, validate, and pretty-print JSON locally with readable error feedback.", "json-formatter", ["JSON prettifier", "JSON validator"]],
    ["json-to-csv", "JSON Records to CSV", "Convert an array of flat JSON objects into a quoted CSV file.", "json-to-csv", ["JSON to CSV", "export JSON"]],
  ]),
  makeSuite("text-comparison", "DiffDesk", "Text Compare & Cleanup Studio", "Compare two text blocks and normalize whitespace or common copy-pasted text formatting.", "Developer & Security", "⇄", [
    ["text-diff", "Text Difference Viewer", "Compare two text blocks line by line and show added, removed, and unchanged lines.", "text-diff", ["diff checker", "compare text"]],
    ["text-cleaner", "Text Cleanup & Case Converter", "Normalize whitespace and convert text between sentence, lowercase, uppercase, and title case.", "text-cleaner", ["text formatter", "case converter"]],
  ]),
  makeSuite("regex-workbench", "PatternBench", "Regular Expression Workbench", "Test JavaScript regular expressions on sample text and browse safe starter patterns.", "Developer & Security", ".*", [
    ["regex-tester", "Regular Expression Tester", "Test a JavaScript regular expression against bounded sample text and list matching ranges.", "regex-tester", ["regex tester", "regular expression"]],
    ["regex-pattern-library", "Regex Pattern Library", "Select common email, URL, digits, and whitespace patterns and copy the expression with an explanation.", "regex-library", ["regex examples", "pattern library"]],
  ]),
  makeSuite("credential-studio", "Keysmith", "Password & ID Studio", "Generate random passwords and UUIDs locally with the browser cryptography API.", "Developer & Security", "⚿", [
    ["password-generator", "Secure Password Generator", "Generate a random password using crypto.getRandomValues with configurable length and character sets.", "password-generator", ["random password", "secure password"]],
    ["uuid-generator", "UUID Generator", "Generate RFC 4122 version 4 UUIDs locally with crypto.randomUUID or a secure random fallback.", "uuid-generator", ["UUID v4", "GUID generator"]],
  ]),
  makeSuite("color-studio", "PalettePilot", "Color Picker & Contrast Studio", "Choose colors, inspect HEX and RGB values, and check WCAG contrast ratios locally.", "Web & Design", "◉", [
    ["color-picker", "Color Picker & Palette", "Pick a color and export HEX, RGB, HSL, and a small complementary color palette.", "color-picker", ["color picker", "palette maker"]],
    ["contrast-checker", "WCAG Contrast Checker", "Check foreground and background colors against WCAG AA contrast thresholds.", "contrast-checker", ["color contrast", "WCAG contrast"]],
  ]),
  makeSuite("gradient-studio", "GradientWorks", "Gradient & CSS Effects Studio", "Create CSS gradients and shadows from local color and dimension settings.", "Web & Design", "◒", [
    ["gradient-maker", "CSS Gradient Generator", "Build a linear CSS gradient from two colors, an angle, and a repeat setting.", "gradient-generator", ["CSS gradient", "background generator"]],
    ["css-shadow-maker", "CSS Box Shadow Generator", "Create a copy-ready box-shadow declaration with blur, spread, position, and color controls.", "box-shadow-generator", ["box shadow CSS", "CSS shadow"]],
  ]),
  makeSuite("api-studio", "RequestLab", "API Request & Response Studio", "Send an optional direct browser request to a URL you choose and inspect status, headers, and JSON results.", "Developer & Security", "⇢", [
    ["api-tester", "Direct Browser API Tester", "Send a CORS-permitted HTTP request directly from this browser. No proxy is used; only run requests to endpoints you trust.", "api-tester", ["REST API tester", "HTTP request tool"]],
    ["api-response-viewer", "API JSON Response Viewer", "Fetch a CORS-permitted JSON URL directly from the browser and pretty-print the response for inspection.", "api-response-viewer", ["API response viewer", "fetch JSON"]],
  ]),
  makeSuite("web-layout-studio", "MarkupMate", "HTML & CSS Formatter", "Format pasted HTML or CSS snippets locally and make them easier to review.", "Developer & Security", "⌘", [
    ["html-formatter", "HTML Formatter & Escaper", "Indent a pasted HTML fragment for review and show a safely escaped preview string.", "html-formatter", ["HTML beautifier", "format HTML"]],
    ["css-formatter", "CSS Formatter & Checker", "Format basic CSS declarations and report unbalanced braces before you copy the output.", "css-formatter", ["CSS beautifier", "format CSS"]],
  ]),
  makeSuite("data-table-studio", "TableTidy", "CSV & Table Conversion Studio", "Convert CSV and JSON records locally and clean common spreadsheet delimiters.", "Developer & Security", "▤", [
    ["csv-to-json", "CSV to JSON Converter", "Parse quoted CSV rows and convert them to a JSON array of objects.", "csv-to-json", ["CSV to JSON", "spreadsheet converter"]],
    ["csv-cleaner", "CSV Cleaner & Formatter", "Normalize line endings and delimiters in a CSV text block while preserving quoted fields.", "csv-cleaner", ["clean CSV", "CSV formatter"]],
  ]),
  makeSuite("creator-planner", "CreatorBoard", "Creator Content Planner", "Prepare an offline publishing calendar and clean hashtag lists for creator workflows.", "AI & Creators", "✧", [
    ["content-planner", "Creator Content Planner", "Turn a list of ideas into a simple dated publishing plan that can be downloaded as CSV.", "content-planner", ["content calendar", "creator planner"]],
    ["hashtag-organizer", "Hashtag Organizer", "Normalize, deduplicate, and group hashtags from pasted captions without making external requests.", "hashtag-organizer", ["hashtag cleaner", "social media tags"]],
  ]),
  makeSuite("circuit-studio", "CircuitBench", "Electronics & Circuit Calculators", "Explore common low-voltage circuit relationships with transparent assumptions and local calculations. Results are educational estimates, not safety or engineering certification.", "Developer & Security", "∿", [
    ["ohms-law-calculator", "Ohm’s Law & Power Calculator", "Solve voltage, current, or resistance from exactly two known values and report electrical power locally.", "ohms-law", ["voltage current resistance calculator"]],
    ["led-series-resistor", "LED Series Resistor Calculator", "Estimate a series resistor from supply voltage, LED forward voltage, LED count, and target current, including resistor power.", "led-resistor", ["LED current limiting resistor calculator"]],
    ["voltage-divider-planner", "Loaded Voltage Divider Calculator", "Calculate unloaded and load-adjusted output voltage for a two-resistor divider.", "voltage-divider", ["voltage divider with load calculator"]],
    ["battery-runtime-estimator", "Battery Runtime & Energy Estimator", "Estimate nominal watt-hours and runtime from a battery capacity, voltage, load, and efficiency assumption.", "battery-runtime", ["battery life estimate watt hours"]],
    ["resistor-network-calculator", "Series & Parallel Resistor Network Calculator", "Combine a short list of resistors in series or parallel and optionally estimate total current at a chosen voltage.", "resistor-network", ["equivalent resistance calculator"]],
    ["resistor-color-band-decoder", "4-Band Resistor Color Code Decoder", "Decode a four-band resistor's nominal resistance and tolerance range from its color bands.", "resistor-color-code", ["resistor color code calculator", "4 band resistor decoder"]],
  ]),
  makeSuite("garden-studio", "Seedling", "Garden & Growing Planner", "Plan garden bed quantities, plant spacing, seed-starting dates, drip watering duration, and harvest windows with browser-only calculations.", "Web & Design", "❀", [
    ["soil-volume-planner", "Garden Bed Soil Volume Planner", "Estimate bed fill volume in liters and the number of bags needed from length, width, depth, and bag size.", "soil-volume", ["raised bed soil calculator"]],
    ["plant-spacing-calculator", "Garden Row & Plant Spacing Calculator", "Estimate the number of planting rows and plants from bed dimensions, spacing, and edge margins.", "plant-spacing", ["garden plant spacing calculator"]],
    ["succession-sowing-planner", "Succession Sowing Schedule Builder", "Create a dated sowing schedule from a first date, spacing interval, and number of sowings.", "succession-sow", ["succession planting schedule"]],
    ["irrigation-runtime-calculator", "Drip Irrigation Runtime Calculator", "Estimate water volume and run time for a target watering depth, garden area, and known emitter flow.", "irrigation-runtime", ["drip irrigation run time calculator"]],
    ["harvest-window-estimator", "Seed-to-Harvest Date Window Planner", "Estimate an earliest and latest harvest date from a sowing date and a user-supplied days-to-maturity range.", "harvest-window", ["seed harvest date estimator"]],
    ["seed-starting-calendar", "Seed Starting & Hardening-Off Calendar", "Plan an indoor sowing date, hardening-off window, transplant date, and direct-sowing date from your local average last-frost date.", "seed-start-calendar", ["seed starting calendar by frost date", "hardening off schedule"]],
  ]),
  makeSuite("team-ops", "Teamframe", "Team Decision & Project Ops", "Make reviewable, browser-local decision matrices, risk registers, responsibility charts, scope lists, and capacity plans.", "Web & Design", "▦", [
    ["weighted-decision-matrix", "Weighted Decision Matrix Builder", "Rank options against weighted criteria using a compact, auditable score table.", "decision-matrix", ["weighted option comparison matrix"]],
    ["risk-register-prioritizer", "Probability × Impact Risk Register", "Sort a short risk register by probability and impact score and label each item's priority band.", "risk-register", ["project risk scoring table"]],
    ["raci-matrix-builder", "RACI Responsibility Matrix Builder", "Validate a task-by-role RACI grid and flag rows without exactly one accountable role or any responsible role.", "raci-matrix", ["responsibility assignment matrix"]],
    ["moscow-scope-planner", "MoSCoW Feature Scope Planner", "Group feature requests into Must, Should, Could, and Won’t-have scope sections and export a review sheet.", "moscow-scope", ["MoSCoW requirements prioritizer"]],
    ["team-capacity-planner", "Team Capacity & Commitment Planner", "Compare available weekly hours with existing commitments and a planning buffer for each team member.", "team-capacity", ["team workload capacity planner"]],
  ]),
  makeSuite("interior-planner", "MeasureMate", "Home Measurement & Materials Planner", "Estimate common interior project quantities from measurements you enter, with explicit waste and fit assumptions.", "Web & Design", "⌂", [
    ["wallpaper-roll-planner", "Wallpaper Roll & Pattern Repeat Estimator", "Estimate wallpaper rolls using wall dimensions, roll size, pattern repeat, and a chosen waste allowance.", "wallpaper-roll", ["wallpaper roll estimator pattern repeat"]],
    ["tile-pack-estimator", "Tile & Flooring Pack Estimator", "Estimate tile count and purchase packs for a measured floor area with a configurable cutting allowance.", "tile-pack", ["floor tile box calculator"]],
    ["curtain-fabric-planner", "Curtain Fabric & Panel Planner", "Estimate fabric cut lengths from track width, fullness, number of panels, finished drop, and pattern repeat.", "curtain-fabric", ["curtain fabric yardage planner"]],
    ["furniture-doorway-checker", "Furniture Through Doorway Fit Checker", "Check axis-aligned furniture orientations against clear doorway width and height; tilting and handle clearance are not modeled.", "doorway-fit", ["furniture doorway dimension checker"]],
    ["baseboard-trim-estimator", "Baseboard & Trim Length Estimator", "Estimate trim length and stock pieces from room dimensions, opening widths, stock length, and a waste allowance.", "trim-length", ["baseboard length calculator"]],
  ]),
  makeSuite("shipping-studio", "Packwise", "Shipping & Package Planner", "Estimate parcel dimensions, packing fit, shipment weight, void volume, and simple pallet capacity without a carrier API.", "Developer & Security", "▣", [
    ["dimensional-weight-calculator", "Dimensional Weight & Chargeable Mass Estimator", "Compare entered scale weight with a user-selected dimensional divisor to estimate chargeable parcel weight.", "dimensional-weight", ["volumetric shipping weight calculator"]],
    ["carton-fit-checker", "Parcel & Carton Fit Checker", "Test whether a rectangular item can fit inside entered carton dimensions across axis-aligned rotations.", "carton-fit", ["box size item fit checker"]],
    ["shipment-weight-planner", "Shipment Weight & Safety-Margin Planner", "Total item quantities, unit weights, packaging tare, and a buffer against a shipment weight limit.", "shipment-weight", ["parcel shipment gross weight planner"]],
    ["void-fill-estimator", "Package Void-Fill Volume Estimator", "Estimate theoretical unused carton volume from box dimensions and a list of rectangular item volumes.", "void-fill", ["packing void fill volume estimate"]],
    ["pallet-load-estimator", "Pallet Layer & Load Capacity Planner", "Estimate uniform carton layers and a weight-limited pallet count from user-entered sizes and limits.", "pallet-load", ["pallet carton layer calculator"]],
  ]),
  Object.freeze({
    slug: "nish1/nishonlinegames",
    title: "Nish Online Games — Browser Arcade",
    shortTitle: "Online Games",
    description: "Play nine solo browser games spanning quick 2D challenges, perspective-rendered 3D runs, and a first-person walking adventure. Each game features a 50-level campaign, keyboard and touch controls, and progress saved locally in this browser.",
    category: "Gaming",
    icon: "✦",
    tools: Object.freeze(NISH_ONLINE_GAMES.map(game => {
      const shortTitle = game.title.split(" — ")[0];
      const dataNote = "Campaign levels, best scores, and run counts are saved only in this browser's localStorage. No account, game server, or networked multiplayer is used.";
      return Object.freeze({
        slug: game.id,
        title: game.title,
        shortTitle,
        description: game.description,
        kind: "browser-game",
        keywords: Object.freeze([...new Set([game.title, shortTitle, game.id.replaceAll("-", " "), `${shortTitle} ${game.mode} game`, "free browser game", "online arcade", "solo game", "50 levels", `${game.mode} game`, "local game progress"])]),
        guide: Object.freeze([`Open ${shortTitle} and choose any unlocked campaign level.`, game.controls, game.goal, dataNote]),
        faqs: Object.freeze([
          Object.freeze([`How do I play ${shortTitle}?`, `${game.description} ${game.controls}. ${game.goal}`]),
          Object.freeze(["Is this networked multiplayer?", "No. This production offers solo games playable in your browser; it does not connect players to a multiplayer server."]),
          Object.freeze(["Where are my game levels and scores stored?", dataNote]),
          Object.freeze(["Does telemetry receive gameplay details?", "No. Optional production presence is aggregated separately and does not receive game inputs, state, or scores."]),
        ]),
        clientOnly: true,
      });
    })),
    faqs: Object.freeze([
      Object.freeze(["What games are included?", "Nine solo browser games are included: Neon Dash, Crystal Breaker, Maze Escape, Star Blaster, Neon Snake, Flap Flight, Skyway Racer, Orbit Runner, and World Walker. The collection includes quick 2D challenges, perspective-rendered 3D runs, and a first-person walking maze."]),
      Object.freeze(["How many levels can I play?", "Each game has 50 levels. Clearing a level unlocks the next campaign stage for that game."]),
      Object.freeze(["Is Nish Online Games multiplayer?", "No. The games run in this browser as solo experiences; there is no networked multiplayer service."]),
      Object.freeze(["Where is my progress stored?", "Levels, best scores, and run counts are stored in this browser's localStorage. The game data is not uploaded to a game server. Clearing browser site data removes these local saves."]),
      Object.freeze(["Does production telemetry collect gameplay details?", "Optional production presence counts are aggregated separately and do not receive game inputs, state, or scores."]),
    ]),
  }),
]);
