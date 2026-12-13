const defineRows = (category, workspace, source) => source.trim().split(/\r?\n/).filter(Boolean).map(line => {
  const [slug, title, description] = line.split("|");
  return { slug, title, description, category, workspace };
});

export const EXPANDED_ROWS_D = Object.freeze([
  ...defineRows("Calculators", "calculator", `
fuel-ev-trip-cost-calc|Fuel & EV Road-Trip Cost & Mileage Calculator|Compare petrol, diesel, or EV energy costs, tolls, and passenger splits for a road trip.
home-loan-prepayment-calc|Home Loan Prepayment & Tenure-Saved Simulator|Compare an amortization schedule with optional monthly or annual prepayments and visualize interest and time saved.
fd-rd-maturity-calculator|FD / RD Fixed Deposit & Recurring Deposit Maturity Calculator|Estimate fixed or recurring deposit maturity with optional quarterly compounding and an interest-earned breakdown.
salary-in-hand-tax-estimator|CTC to Monthly In-Hand Salary & Deduction Breakdown Estimator|Estimate monthly take-home pay from salary components, provident fund, and tax assumptions with a visual deduction breakdown.
recipe-serving-scaler|Cooking Recipe Ingredient & Baking Pan Scaler|Scale ingredient quantities and pan area between servings using practical kitchen fractions.
sleep-cycle-wake-planner|90-Minute Sleep Cycle Bedtime & Wake-Up Calculator|Plan suggested bedtimes or wake-up times in 90-minute sleep-cycle intervals with a visual timeline.
gpa-target-grade-planner|Required Final Exam Score & Target GPA Calculator|Calculate the final-exam score needed to reach a selected course grade or GPA target.
matrix-determinant-solver|Visual 2×2 to 5×5 Matrix Calculator|Enter values in an interactive matrix grid to calculate sums, products, transpose, determinant, or inverse.
statistics-mean-median-sd|Visual Statistics & Bell-Curve Histogram Analyzer|Summarize a numeric sample with quartiles and standard deviation and view a local histogram.
chmod-octal-symbolic-calc|Interactive Linux chmod Permission Matrix|Toggle read, write, and execute bits for owner, group, and others and convert between symbolic and octal modes.
`),
  ...defineRows("Video & Audio", "media", `
coffee-tea-brew-timer|Guided Pour-Over Coffee & Tea Steep Timer|Follow configurable brew stages for V60, French press, espresso, or tea with local audio chimes.
pomodoro-ambient-soundscape|Focus Timer with Built-In Rain, Brown Noise & Cafe Soundscape|Run a focus timer with rain, brown-noise, or cafe-like sound synthesized using Web Audio in this tab.
hearing-frequency-sweep|Safe Ear & Headphone Left/Right Stereo & Hz Frequency Tester|Play a volume-limited browser-generated tone sweep and check left/right channel playback.
bpm-tap-tempo-analyzer|Tap-Tempo BPM Counter & Delay/Reverb Millisecond Table|Tap a beat to estimate tempo and calculate note, dotted, and triplet delay times.
guitar-piano-chord-finder|Interactive Fretboard & Piano Keyboard Chord/Scale Visualizer|Choose a chord or scale, inspect notes on a fretboard and keyboard, and audition synthesized tones.
youtube-chapter-timestamp-editor|Interactive Video Chapter Timeline & Timestamp Formatter|Add and reorder chapter markers on a local timeline and export YouTube-ready timestamps.
podcast-audiogram-wave-maker|Audio Clip to Animated Waveform Video Maker|Pair local audio with cover artwork, preview a reactive waveform, and record an audiogram video in-browser.
voice-recorder-trimmer-local|Browser Microphone Voice Recorder, Waveform Trimmer & WAV Exporter|Record from the microphone with permission, choose a waveform range, and save a trimmed WAV copy locally.
text-to-speech-reader-local|Offline Browser Text-to-Speech Reader with Voice, Pitch & Speed Controls|Read typed text with locally available browser voices and adjust pitch, rate, and voice selection.
`),
  ...defineRows("Planning & Productivity", "planner", `
breathing-box-calm-guide|Animated Box-Breathing & 4-7-8 Stress Relief Guide|Follow animated 4-4-4-4 box breathing or 4-7-8 breathing with optional browser chimes.
flashcard-spaced-deck|Interactive Flip-Card Study Deck & Quiz Builder|Create and review flip cards, track recall, and import or export a deck as local JSON.
habit-streak-heatmap|365-Day GitHub-Style Habit & Mood Streak Heatmap|Click days on a year view to record a habit or mood and export a heatmap image.
packing-travel-checklist|Smart Trip & Flight Carry-On Packing List Builder|Choose a trip preset, customize a packing list, and check off items as they are packed.
wedding-event-budget-planner|Event & Party Budget vs. Actual Expense Tracker|Plan event categories, enter actual costs, compare totals visually, and export a CSV budget.
gift-wishlist-organizer|Shareable Gift Wishlist & Budget Tracker|Organize gift ideas, priorities, links, and budgets into a shareable local list.
`),
  ...defineRows("Text & Fonts", "device", `
roman-tajweed-phonetic-reader|Syllable Highlighter & Speed-Reading RSVP Reader|Display a passage one word at a time with a highlighted recognition point and adjustable reading speed.
`),
  ...defineRows("Device Tools", "device", `
screen-ruler-protractor|On-Screen Calibrated Pixel / Centimeter Ruler & Angle Protractor|Measure on-screen pixels or calibrated centimeters with a draggable translucent ruler and angle guide.
`),
  ...defineRows("Images & Design", "design", `
mind-map-visual-node|Click-to-Branch Visual Mind Map & Brainstorming Canvas|Create, color, move, and connect brainstorm nodes on a visual canvas and export PNG or SVG.
math-equation-grapher|Interactive 2D Function & Equation Plotter|Plot one or more y=f(x) expressions on a pan-and-zoom canvas and export a PNG graph.
certificate-award-maker|Printable Diploma, Course & Appreciation Certificate Designer|Design a personalized certificate with border, seal, theme, and printable PDF or PNG export.
qr-art-styled-customizer|Custom Branded QR Code Designer|Create a scannable QR code with custom colors, rounded styling, and an optional center logo.
signature-pad-transparent-png|Smooth Handwriting Signature Pad|Draw a signature with smoothed strokes and export it as a transparent PNG or SVG.
wcag-contrast-palette-fixer|WCAG AA / AAA Contrast Checker & Accessible Shade Suggester|Check foreground and background contrast and find nearby accessible color alternatives.
pixel-art-sprite-editor|Pixel Art & Favicon Drawing Grid|Paint, erase, fill, and mirror pixels on an 8×8 to 64×64 canvas and export PNG or SVG.
meme-comic-strip-maker|Multi-Panel Meme & Four-Panel Comic Strip Creator|Arrange local images and captions into a multi-panel meme or comic strip for PNG export.
social-link-in-bio-preview|Visual Link-in-Bio Page Previewer & Static HTML Exporter|Arrange a mini profile and link cards, preview the page, and export a standalone HTML file.
word-cloud-visual-generator|Interactive Word Cloud Poster Generator|Turn pasted text into a configurable word-cloud poster with local PNG export.
timeline-infographic-maker|Horizontal & Vertical History / Project Timeline Graphic Maker|Arrange dated milestones on a horizontal or vertical visual timeline and export PNG or SVG.
comparison-vs-table-card|Visual Product A vs. Product B Comparison Card Generator|Compare two products in a styled visual card and export a crisp PNG for sharing.
flowchart-mermaid-live|Live Diagram & Flowchart Builder|Create diagram nodes visually, synchronize a Mermaid-style source view, and export SVG or PNG.
css-grid-template-area-draw|Click-and-Drag CSS Grid Template-Area Builder|Paint named cells on an interactive grid and copy the generated grid-template-areas CSS and HTML.
css-animation-keyframes-studio|Visual CSS Keyframes & Cubic-Bezier Easing Curve Editor|Adjust keyframes and easing handles while previewing a looping animation and copying CSS.
svg-path-visualizer-optimizer|Interactive SVG Path Anchor Visualizer & Minifier|Inspect SVG path coordinates and control points on a canvas, then minify the path data.
color-space-oklch-lab-p3|Modern CSS Color-Space Converter|Convert between OKLCH, OKLab, Lab, HSL, RGB, and hexadecimal color representations.
easing-spring-physics-sim|Interactive Spring Physics Animation Simulator|Tune spring stiffness, damping, and mass to preview motion and export CSS or configuration.
canvas-particle-shader-sandbox|Canvas Particle & Procedural Noise Background Generator|Tune a local particle or procedural-noise canvas and export an image or standalone JavaScript snippet.
favicon-app-icon-manifest-pack|PWA Manifest & Multi-Size Favicon App Icon Pack Generator|Create a web app manifest and a ZIP of common favicon and Apple touch icon sizes.
`),
  ...defineRows("Images & Design", "image", `
mockup-browser-window-framer|Browser Window Screenshot Mockup Framer|Place a local screenshot inside a macOS- or Windows-style browser frame with a gradient backdrop and shadow.
image-collage-grid-maker|Two-to-Nine Photo Collage & Scrapbook Layout Builder|Arrange two to nine local photos in an adjustable collage grid with gap, corner, and aspect controls.
image-exif-metadata-wiper|Photo EXIF / GPS Metadata Viewer & Privacy Stripper|Inspect available local photo metadata and re-encode a clean copy without embedded EXIF or GPS data.
color-blindness-simulator|Image & UI Color-Blindness Simulator|Preview an uploaded image under protanopia, deuteranopia, tritanopia, and grayscale simulations.
ascii-braille-image-art|Photo to ASCII & Unicode Braille Art Studio|Convert a local image into adjustable ASCII or Braille art with density and inversion controls.
base64-image-data-uri-studio|Image to Base64 Data URI & CSS Background Previewer|Encode a local image as a data URI, preview it, or decode a pasted data URI into an image file.
`),
  ...defineRows("PDF & Documents", "document", `
resume-cv-clean-builder|ATS-Friendly Minimalist Resume / CV Builder|Enter work history, education, and skills in structured sections and preview an ATS-friendly resume PDF.
invoice-receipt-generator|Professional GST / Tax Invoice & Receipt Generator|Build an itemized local invoice with tax and discount calculations, then print or download a PDF.
pdf-merge-split-reorder|Visual PDF Page Reorder, Rotate, Split & Merge Studio|Preview local PDF pages, reorder or rotate them, remove selections, and export a new PDF.
pdf-watermark-page-numbers|PDF Page Number & Diagonal Watermark Stamper|Stamp page numbers and a configurable diagonal watermark on a local PDF copy.
citation-apa-mla-builder|APA, MLA, Chicago & IEEE Bibliography Generator|Create formatted book, website, journal, and video references with a copy-ready bibliography preview.
table-csv-markdown-excel-studio|Interactive Spreadsheet Grid & CSV / Markdown / JSON / HTML Converter|Edit cells in a visual table and export the grid as CSV, Markdown, JSON, or an HTML table.
`),
  ...defineRows("Code & Data", "code", `
cron-expression-visual-builder|Visual Cron Schedule Builder & Next-Runs Simulator|Set cron fields with point-and-click controls and inspect a human-readable schedule plus upcoming local run times.
regex-visual-railroad-tester|Regex Matcher, Capture-Group Highlighter & Replace Tester|Test a regular expression against sample text, inspect matches and capture groups, and preview replacements.
diff-side-by-side-merge|Side-by-Side & Unified Text Diff & Merge Viewer|Compare two text or code versions, review line-level differences, and merge selected sides locally.
sql-formatter-schema-builder|SQL Query Formatter & Visual ER Table Designer|Format SQL and visually sketch related table fields and relationships without running a server query.
graphql-query-schema-formatter|GraphQL Query & SDL Formatter with Mock Response Builder|Format a GraphQL query or schema and assemble a local JSON response template.
openapi-swagger-previewer|OpenAPI / Swagger Endpoint Explorer|Load a local OpenAPI JSON or YAML document and browse endpoint cards with generated cURL snippets.
docker-compose-visual-builder|Visual Dockerfile & Docker Compose Stack Builder|Configure services, images, ports, volumes, and environment names in a local container-stack form.
nginx-caddy-config-generator|Nginx, Caddy & Cloudflare Config Generator|Choose reverse-proxy, TLS, CORS, and SPA fallback settings to produce server configuration files.
github-actions-workflow-maker|Visual GitHub Actions CI / CD Workflow Builder|Choose a workflow template, runtime, and steps to generate a GitHub Actions YAML file.
tsconfig-packagejson-builder|Interactive TypeScript and Package JSON Configurator|Choose compiler, module, script, and package settings in a form and generate JSON files.
tailwind-class-sorter-converter|CSS to Tailwind Utility Converter & Class Inspector|Sort utility classes and convert a practical subset of CSS declarations into Tailwind-style class suggestions.
unicode-utf8-hex-inspector|Unicode Codepoint, UTF-8 / UTF-16 Byte & Entity Inspector|Inspect each character's Unicode point, encoded bytes, and HTML entity using a per-character table.
binary-hex-float-ieee754|IEEE-754 Floating-Point Bit Visualizer & Base Converter|Convert numeric values among bases and inspect sign, exponent, and mantissa bits for Float32 or Float64.
endianness-bitwise-playground|Bitwise Operation & Endianness Playground|Apply AND, OR, XOR, shifts, and byte-order swaps to 8-, 16-, 32-, or 64-bit values.
mock-json-fake-data-factory|Schema-Driven Mock JSON, CSV & SQL Seed Data Generator|Define field types and generate a local batch of realistic sample records in JSON, CSV, or SQL form.
json-schema-validator-gen|JSON Schema Generator & Payload Validator|Infer a schema from sample JSON or validate a local payload and report path-specific errors.
yaml-toml-ini-json-studio|Local Configuration Format Converter|Convert JSON, YAML, TOML, INI, and environment-style values in the browser when the format is supported.
url-query-parser-builder|Interactive URL, Query Parameter & UTM Builder|Edit URL query pairs in a table, inspect decoded values, and compose campaign-tagged links locally.
websocket-sse-stream-tester|Browser WebSocket & Server-Sent Event Tester|Connect directly from the browser to a user-specified WebSocket or SSE endpoint and inspect messages locally.
cors-csp-header-builder|CSP & CORS Header Visual Builder|Choose content-security and cross-origin rules and generate HTTP header and meta-tag snippets.
html-entity-xss-sanitizer|HTML Entity Encoder / Decoder & Tag Stripper|Encode or decode HTML entities and remove markup from pasted content without inserting it into the DOM.
javascript-ast-minifier-beautifier|JavaScript / TypeScript / CSS / HTML Formatter & Minifier|Format or compact pasted source and estimate UTF-8 and gzip-compatible output size locally.
markdown-github-readme-builder|Visual GitHub Profile & Repository README Builder|Compose README sections, badges, and tech-stack pills with a rendered Markdown preview.
conventional-commit-changelog|Conventional Commit Builder & Release Notes Generator|Compose conventional commits or group pasted commit lines into a concise local release-note draft.
semver-range-tester|Semantic Version Range Matcher & Bump Calculator|Check versions against common caret, tilde, comparison, wildcard, and exact-match ranges.
localstorage-indexeddb-inspector|Browser Storage Manager & Quota Viewer|Inspect local and session storage, list same-origin IndexedDB databases where supported, check storage estimates, and change selected keys locally.
keyboard-keycode-event-debugger|Keyboard Event & Gamepad Input Tester|Press keys or gamepad buttons to inspect browser event properties and locally detected input state.
ascii-table-control-chars|ASCII and Control Character Lookup Matrix|Browse printable and control characters in an interactive 0–127 code-point table.
http-curl-har-inspector|Local HAR Waterfall & Request / Response Viewer|Load a local HAR file and inspect request timing, status, headers, and response metadata.
sqlite-wasm-csv-query|In-Browser SQL Query Runner for CSV / JSON Tables|Load local CSV or JSON rows and run a constrained, local query interface without a backend.
robots-llms-txt-generator|Robots, Sitemap & llms.txt Crawler Config Builder|Compose robots rules, sitemap entries, and llms.txt guidance as downloadable text files.
`),
  ...defineRows("Privacy & Security", "security", `
jwt-debugger-signer|JWT Decoder, Expiry Viewer & Local HS256 / HS512 Signer|Decode JWT header and payload locally, inspect expiry, and sign or verify test tokens with Web Crypto.
web-crypto-hash-hmac|SHA & HMAC File / Text Digest Tool|Calculate SHA-1, SHA-256, SHA-384, SHA-512, or HMAC digests for local text and files.
rsa-ecdsa-keypair-generator|Browser RSA-OAEP & ECDSA PEM Keypair Generator|Generate a local RSA or elliptic-curve key pair with Web Crypto and export PEM-formatted keys.
ssl-cert-pem-decoder|Local X.509 PEM Certificate Inspector|Parse basic ASN.1 certificate fields locally and display issuer, subject, validity, and common names where available.
cidr-subnet-ipv4-ipv6-calc|IPv4 / IPv6 CIDR Subnet Calculator & Bitmask Visualizer|Calculate network ranges and masks from IPv4 or IPv6 CIDR notation without contacting a server.
uuid-ulid-nanoid-generator|Bulk UUID, ULID & NanoID Generator|Generate local UUID v4, UUID v7, ULID, or NanoID identifiers and inspect time-ordered IDs.
`),
  ...defineRows("Device Tools", "device", `
user-agent-browser-fingerprint|Browser Capability & Screen Diagnostics Inspector|Review browser, screen, WebGL, Web Audio, and API capability details locally without transmitting a fingerprint.
webrtc-mic-camera-diagnostics|Local Webcam & Microphone Diagnostics Lab|Request optional local camera or microphone access and inspect preview resolution, frame rate, and audio levels.
`),
  ...defineRows("Games & Fun", "game", `
big-o-algorithm-visualizer|Sorting & Pathfinding Algorithm Step Visualizer|Watch sorting or grid-pathfinding steps update on a visual board with adjustable speed.
regex-crossword-daily-puzzle|Interactive Developer Regex Crossword Puzzle|Solve a small regex crossword by entering words and checking row and column patterns locally.
`),
]);
