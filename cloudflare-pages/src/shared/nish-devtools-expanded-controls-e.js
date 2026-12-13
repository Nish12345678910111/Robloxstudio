const select = (key, label, values, initial = values[0]) => ({ key, label, type: "select", values, initial });
const number = (key, label, initial, min = 0, max = 1_000_000, step = 1) => ({ key, label, type: "number", initial, min, max, step });
const text = (key, label, initial = "") => ({ key, label, type: "text", initial });
const password = (key, label, initial = "") => ({ key, label, type: "password", initial });
const textarea = (key, label, initial = "") => ({ key, label, type: "textarea", initial });
const checkbox = (key, label, initial = false) => ({ key, label, type: "checkbox", initial });
const date = (key, label, initial = "") => ({ key, label, type: "date", initial });
const datetime = (key, label, initial = "") => ({ key, label, type: "datetime-local", initial });
const color = (key, label, initial = "#536dfe") => ({ key, label, type: "color", initial });

export const EXPANDED_CONTROLS_E = Object.freeze({
  "curl-runner-api-tester": [text("url", "Public HTTPS URL", "https://httpbin.org/get"), select("method", "Method", ["GET", "HEAD", "POST"]), textarea("headers", "Optional headers (one per line)", "Accept: application/json"), textarea("body", "JSON body (safe demo POST only)", "")],
  "browser-terminal-cmd-runner": [textarea("command", "Safe browser command", "help"), textarea("workspace", "In-memory text files (JSON path map)", "{\"hello.txt\":\"Hello from the browser workspace\"}")],
  "graphql-playground-client": [text("url", "Public GraphQL endpoint", "https://countries.trevorblades.com/"), textarea("variables", "Variables JSON", "{}"), text("operationName", "Operation name (optional)", "")],
  "webhook-payload-inspector": [text("eventField", "Event-name path", "type"), text("timestampField", "Timestamp path", "created_at"), text("searchPath", "Nested path to inspect", "")],
  "dns-whois-ssl-lookup": [text("domain", "Public domain", "example.com"), select("recordType", "DNS record", ["A", "AAAA", "CNAME", "MX", "NS", "TXT", "CAA"]), checkbox("includeRegistration", "Look up RDAP registration", true), checkbox("includeHeaders", "Inspect HTTPS headers", true)],
  "my-public-ip-network-info": [select("ipVersion", "Address family", ["IPv4", "IPv6"]), checkbox("includeNetwork", "Include browser network hints", true)],
  "jwt-generator-hs256-rs256": [select("algorithm", "Signing algorithm", ["HS256", "RS256"]), textarea("payload", "JWT payload JSON", "{\n  \"sub\": \"user-123\",\n  \"iat\": 0\n}"), password("secret", "HS256 signing secret"), textarea("privateKey", "RS256 private key (PKCS#8 PEM)", "")],
  "oauth-pkce-code-generator": [text("clientId", "OAuth client ID (optional)", ""), text("redirectUri", "Redirect URI", "https://example.com/callback"), textarea("scopes", "Scopes (space separated)", "openid profile"), number("stateLength", "State bytes", 24, 16, 64)],
  "ssh-ed25519-keygen-browser": [text("comment", "Key comment", "nish-browser-key"), checkbox("confirmPrivateKey", "I understand the private key is displayed in this browser", false)],
  "cron-expression-explainer": [text("expression", "Five-field cron expression", "*/15 9-17 * * 1-5"), text("timezone", "IANA timezone", "Asia/Kolkata")],
  "json-diff-patch-merge": [textarea("base", "Base JSON", "{\n  \"name\": \"Ada\",\n  \"role\": \"editor\"\n}"), textarea("ours", "Our JSON", "{\n  \"name\": \"Ada\",\n  \"role\": \"admin\"\n}"), textarea("theirs", "Their JSON", "{\n  \"name\": \"Ada Lovelace\",\n  \"role\": \"editor\"\n}"), textarea("patch", "JSON Patch operations (optional)", "[]"), select("operation", "Action", ["Compare", "Apply JSON Patch", "Three-way merge"])],
  "sql-table-er-diagrammer": [text("diagramTitle", "Diagram title", "Database schema"), checkbox("showTypes", "Show column types", true)],
  "html-table-generator-editor": [text("caption", "Table caption", "Data table"), checkbox("firstRowHeader", "Use first row as header", true), checkbox("stripEmpty", "Skip empty rows", true)],
  "css-glassmorphism-neumorphism": [select("style", "Style", ["Glassmorphism", "Neumorphism"]), color("background", "Page background", "#dce6f8"), color("surface", "Card surface", "#ffffff"), color("accent", "Accent", "#536dfe"), number("blur", "Backdrop blur (px)", 16, 0, 40), number("radius", "Corner radius (px)", 24, 0, 80), number("depth", "Shadow depth (px)", 12, 1, 40)],
  "svg-wave-divider-maker": [number("width", "ViewBox width", 1200, 200, 3000), number("height", "Height (px)", 180, 40, 600), number("amplitude", "Wave amplitude", 48, 0, 240), number("frequency", "Wave cycles", 2, 1, 8), color("fill", "Wave color", "#536dfe"), color("background", "Background color", "#ffffff"), checkbox("flip", "Flip vertically", false)],
  "ascii-banner-figlet-maker": [select("font", "Built-in font", ["Block", "Compact", "Outline"]), number("maxWidth", "Maximum characters", 16, 1, 24)],
  "markdown-table-of-contents": [number("minDepth", "Minimum heading level", 1, 1, 6), number("maxDepth", "Maximum heading level", 4, 1, 6), checkbox("insertToc", "Insert TOC after title", true)],
  "scientific-calculator-pro": [select("angleMode", "Angle mode", ["Degrees", "Radians"]), number("precision", "Decimal places", 8, 2, 14)],
  "age-exact-countdown-calc": [date("birthDate", "Date of birth", "2000-01-01"), date("targetDate", "Calculate as of", new Date().toISOString().slice(0, 10))],
  "bmi-ideal-weight-calc": [number("heightCm", "Height (cm)", 170, 50, 250, .1), number("weightKg", "Weight (kg)", 68, 10, 500, .1)],
  "loan-emi-amortization-calc": [number("principal", "Loan principal", 250000, 1, 100_000_000, .01), number("annualRate", "Annual interest rate (%)", 8.5, 0, 100, .01), number("months", "Term (months)", 60, 1, 600)],
  "sip-mutual-fund-calc": [number("monthlyInvestment", "Monthly contribution", 5000, 0, 10_000_000, .01), number("annualReturn", "Assumed annual return (%)", 12, -50, 100, .1), number("months", "Investment period (months)", 120, 1, 1200), number("annualStepUp", "Annual contribution step-up (%)", 0, 0, 100, .1)],
  "gst-vat-sales-tax-calc": [number("amount", "Price / amount", 1000, 0, 100_000_000, .01), number("taxRate", "Tax rate (%)", 18, 0, 100, .01), select("mode", "Entered amount", ["Before tax", "Tax included"]), text("currency", "Currency label", "INR")],
  "cgpa-gpa-percentage-calc": [textarea("marks", "Marks or grade points (comma separated)", "85, 90, 78, 92"), number("maximumMarks", "Maximum marks per subject", 100, 1, 10000), number("gpaScale", "GPA scale maximum", 10, 1, 20), select("conversion", "Percentage conversion", ["Simple percentage", "CBSE-style (× 9.5)"])],
  "download-upload-time-calc": [number("fileSize", "File size", 100, .001, 1_000_000_000, .001), select("sizeUnit", "Size unit", ["MB", "MiB", "GB", "GiB"]), number("speed", "Connection speed", 50, .001, 100_000), select("speedUnit", "Speed unit", ["Mbps", "MB/s", "MiB/s", "Kbps"])],
  "aspect-ratio-resolution-calc": [text("ratio", "Aspect ratio", "16:9"), number("width", "Width (px)", 1920, 1, 100_000), number("height", "Height (px; optional)", 1080, 0, 100_000), select("solve", "Calculate", ["Height from width", "Width from height"]), checkbox("even", "Round to even pixels", true)],
  "youtube-thumbnail-downloader": [text("videoUrl", "YouTube video URL or ID", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"), select("quality", "Requested quality", ["maxresdefault", "sddefault", "hqdefault", "mqdefault"]), checkbox("fallback", "Try lower resolutions if unavailable", true)],
  "discord-timestamp-maker": [datetime("dateTime", "Date and time", new Date(Date.now() + 3600000).toISOString().slice(0, 16)), select("style", "Discord display style", ["Default", "Short time", "Long time", "Short date", "Long date", "Short date/time", "Long date/time", "Relative"])],
  "fancy-unicode-fonts-generator": [select("styles", "Unicode styles", ["All styles", "Bold", "Italic", "Script", "Fraktur", "Double-struck", "Monospace", "Circled", "Small caps"])],
  "emoji-kaomoji-copy-board": [select("category", "Category", ["All", "Smile", "Love", "Surprise", "Table flip", "Shrug", "Cute", "Animals", "Celebration"]), text("search", "Filter (optional)", "")],
  "wifi-qr-code-printable": [text("ssid", "Network name (SSID)", "MyWiFi"), password("wifiPassword", "Wi-Fi password"), select("encryption", "Security", ["WPA", "WEP", "nopass"]), checkbox("hidden", "Hidden network", false), text("label", "Printable label", "Scan to join Wi-Fi")],
  "reaction-time-reflex-test": [number("rounds", "Rounds", 5, 1, 10), checkbox("showAverage", "Show average and best result", true)],
  "typing-speed-wpm-test": [number("duration", "Test duration (seconds)", 30, 15, 120), select("difficulty", "Prompt", ["Easy", "Medium", "Hard"])],
  "wheel-spinner-random-picker": [textarea("choices", "Choices (one per line)", "Option A\nOption B\nOption C\nOption D"), number("spinSeconds", "Spin duration (seconds)", 4, 1, 12)],
  "world-clock-stopwatch-timer": [textarea("timezones", "IANA timezones (one per line)", "Asia/Kolkata\nEurope/London\nAmerica/New_York\nUTC"), number("timerSeconds", "Countdown timer (seconds)", 60, 1, 86400)],
});
