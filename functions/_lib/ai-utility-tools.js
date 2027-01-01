import {
  AI_PRODUCTIVITY_TOOLS,
  AI_PRODUCTIVITY_TOOL_IDS,
  AI_PRODUCTIVITY_TOOL_NAMES,
  executeAIProductivityTool,
} from "./ai-productivity-tools.js";

const MAX_TEXT_CHARS = 24_000;
const MAX_JSON_CHARS = 50_000;
const MAX_RESULT_CHARS = 80_000;

const string = (description, maxLength = MAX_TEXT_CHARS) => ({ type: "string", description, maxLength });
const integer = (description, minimum, maximum) => ({ type: "integer", description, minimum, maximum });
const choice = (description, values) => ({ type: "string", description, enum: values });
const arrayOf = (description, item, minItems = 0, maxItems = 100) => ({ type: "array", description, items: item, minItems, maxItems });
const functionTool = (name, description, properties, required = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});
const OBJECT = { type: "object", additionalProperties: false };
const NUMBER = { type: "number" };
const SHORT_TEXT = string("Short user-supplied text.", 240);
const WORD = string("One user-supplied word or label.", 120);

export const AI_UTILITY_TOOL_CANDIDATES = [
  functionTool("word_frequency_count", "Count Unicode letter/number words in supplied text and return the most frequent entries. Punctuation is excluded; no external lookup is performed.", {
    text: string("Text to count, maximum 20,000 characters.", 20_000),
    caseSensitive: { type: "boolean", description: "Keep different capitalization as separate words; defaults to false." },
    topN: integer("Maximum number of frequency entries to return (1-50); defaults to 20.", 1, 50),
  }, ["text"]),
  functionTool("text_case_convert", "Convert supplied text to upper, lower, title, sentence, camel, Pascal, snake, or kebab case. This is a deterministic text transform, not a language-aware editor.", {
    text: string("Text to convert, maximum 24,000 characters."),
    style: choice("Output case style.", ["upper", "lower", "title", "sentence", "camel", "pascal", "snake", "kebab"]),
  }, ["text", "style"]),
  functionTool("reverse_text", "Reverse supplied text by Unicode grapheme, word, or line. Grapheme mode keeps composed characters and emoji together where the runtime supports Intl.Segmenter.", {
    text: string("Text to reverse, maximum 24,000 characters."),
    mode: choice("Unit to reverse.", ["characters", "words", "lines"]),
  }, ["text", "mode"]),
  functionTool("palindrome_check", "Check whether supplied text reads the same forward and backward after the selected normalization. This is a literal text check, not a semantic or linguistic judgment.", {
    text: string("Text to check, maximum 24,000 characters."),
    ignoreCase: { type: "boolean", description: "Ignore letter case; defaults to true." },
    ignorePunctuation: { type: "boolean", description: "Ignore spaces and non-letter/non-number characters; defaults to true." },
  }, ["text"]),
  functionTool("string_similarity", "Compare two bounded strings with Levenshtein edit distance. Similarity is 1 minus distance divided by the longer string length; it is not a semantic similarity score.", {
    textA: string("First string, maximum 2,000 characters.", 2_000),
    textB: string("Second string, maximum 2,000 characters.", 2_000),
  }, ["textA", "textB"]),
  functionTool("text_wrap", "Wrap plain text to a requested character width while preserving paragraph breaks. Long words are split only when requested; this does not render Markdown or measure visual font width.", {
    text: string("Text to wrap, maximum 24,000 characters."),
    width: integer("Target line width in characters (10-240).", 10, 240),
    breakLongWords: { type: "boolean", description: "Split words longer than the target width; defaults to true." },
  }, ["text", "width"]),
  functionTool("strip_html_tags", "Remove tags, comments, and script/style/template contents from bounded HTML-like text, decode common entities, and return readable text. This is a simple text extractor, not a full HTML parser or security sanitizer.", {
    html: string("HTML-like source text, maximum 24,000 characters."),
  }, ["html"]),
  functionTool("json_flatten", "Flatten JSON into the nish-flat-json-v1 envelope with typed path segments and container metadata. The format preserves object keys, arrays, empty containers, and scalar roots so it can be round-tripped with json_unflatten.", {
    json: string("Valid JSON source, maximum 24,000 characters.", 24_000),
  }, ["json"]),
  functionTool("json_unflatten", "Rebuild JSON only from a valid nish-flat-json-v1 envelope returned by json_flatten. Invalid paths, missing containers, and conflicting entries are rejected rather than guessed.", {
    flattened: string("The complete nish-flat-json-v1 JSON envelope, maximum 50,000 characters.", 50_000),
  }, ["flattened"]),
  functionTool("yaml_to_json", "Parse one YAML document with the JSON-only schema and return formatted JSON. Custom tags and executable constructors are disabled; malformed or multi-document YAML is rejected.", {
    yaml: string("One YAML document, maximum 24,000 characters.", 24_000),
  }, ["yaml"]),
  functionTool("json_to_yaml", "Convert valid JSON values to YAML using the JSON-only schema. This does not preserve comments or YAML-specific types and does not execute data.", {
    json: string("Valid JSON source, maximum 24,000 characters.", 24_000),
  }, ["json"]),
  functionTool("csv_summarize", "Summarize a bounded CSV table using only its supplied header and cell values. Reports missing counts, numeric min/max/mean/median, or observed category counts; it does not infer business meaning or fetch data.", {
    csv: string("CSV text with one header row, maximum 24,000 characters.", 24_000),
    delimiter: choice("Single field separator; defaults to comma.", [",", ";", "|", "\\t"]),
  }, ["csv"]),
  functionTool("number_to_words", "Spell an integer from -999,999,999,999 through 999,999,999,999 as English cardinal words. Decimals, currencies, and ordinal numbers are not accepted.", {
    number: { type: "integer", description: "An integer from -999,999,999,999 to 999,999,999,999.", minimum: -999_999_999_999, maximum: 999_999_999_999 },
  }, ["number"]),
  functionTool("words_to_number", "Parse English cardinal integer words, including optional minus/negative and common 'and' placement. Ambiguous, unsupported, decimal, and out-of-range phrases are rejected.", {
    words: string("English integer words, maximum 240 characters.", 240),
  }, ["words"]),
  functionTool("roman_numeral_convert", "Convert between canonical Roman numerals and integers from 1 through 3,999. Non-canonical Roman forms are rejected.", {
    operation: choice("Conversion direction.", ["to_roman", "to_number"]),
    value: string("Decimal integer text or Roman numeral, maximum 32 characters.", 32),
  }, ["operation", "value"]),
  functionTool("ascii_art_text", "Render uppercase A-Z, digits, spaces, and a small punctuation set as a bounded five-row ASCII banner. Unsupported characters are rejected rather than silently omitted.", {
    text: string("Text for the banner, maximum 24 supported characters.", 24),
    fill: choice("ASCII fill character.", ["#", "*", "@", "+"]),
  }, ["text"]),
  functionTool("regex_generate_from_examples", "Create a literal-prefix/suffix regular-expression heuristic from positive examples and optional counterexamples. It is not guaranteed to generalize; validate the returned pattern against real data before relying on it.", {
    positiveExamples: arrayOf("One to 20 strings that should match; each is limited to 200 characters.", string("Positive example, maximum 200 characters.", 200), 1, 20),
    negativeExamples: arrayOf("Optional strings that should not match; each is limited to 200 characters.", string("Negative example, maximum 200 characters.", 200), 0, 20),
    caseInsensitive: { type: "boolean", description: "Use case-insensitive matching; defaults to false." },
  }, ["positiveExamples"]),
  functionTool("text_redact", "Redact selected email, phone-like, IPv4, Luhn-valid payment-card patterns and/or literal user-supplied terms. Pattern matches are heuristic, so review the output; the tool does not certify complete anonymization.", {
    text: string("Text to redact, maximum 24,000 characters."),
    patterns: arrayOf("Optional patterns to redact.", choice("Built-in redaction pattern.", ["email", "phone", "ipv4", "credit_card"]), 0, 4),
    customTerms: arrayOf("Optional literal terms to redact, maximum 20 terms.", string("Literal term, maximum 200 characters.", 200), 0, 20),
    mask: string("Replacement marker, 1-40 characters; defaults to [REDACTED].", 40),
    caseSensitive: { type: "boolean", description: "Match custom terms with case sensitivity; defaults to false." },
  }, ["text"]),

  functionTool("statistics_summary", "Calculate descriptive statistics for supplied finite numbers: count, mean, median, modes, min/max, quartiles, population variance/standard deviation, and sample variance/standard deviation when defined. No statistical significance is inferred.", {
    values: arrayOf("One to 10,000 finite numeric values.", NUMBER, 1, 10_000),
  }, ["values"]),
  functionTool("matrix_operations", "Perform add, subtract, multiply, transpose, or determinant on bounded finite-number matrices. Dimension and square-matrix requirements are checked; calculations are exact only to JavaScript number precision.", {
    operation: choice("Matrix operation.", ["add", "subtract", "multiply", "transpose", "determinant"]),
    matrixA: { ...arrayOf("First rectangular matrix (at most 50 rows and 50 columns).", { ...arrayOf("A matrix row of finite numbers.", NUMBER, 1, 50) }, 1, 50), description: "First rectangular matrix (at most 50 rows and 50 columns)." },
    matrixB: { ...arrayOf("Second rectangular matrix for add, subtract, or multiply.", { ...arrayOf("A matrix row of finite numbers.", NUMBER, 1, 50) }, 1, 50), description: "Second rectangular matrix for add, subtract, or multiply." },
  }, ["operation", "matrixA"]),
  functionTool("prime_check", "Check whether a safe integer from -9,007,199,254,740,991 through 9,007,199,254,740,991 is prime using deterministic 64-bit Miller-Rabin bases. Values below 2 are not prime.", {
    number: { type: "integer", description: "A JavaScript safe integer.", minimum: -9_007_199_254_740_991, maximum: 9_007_199_254_740_991 },
  }, ["number"]),
  functionTool("prime_factorize", "Return the prime factorization with exponents for an integer from 2 through 1,000,000,000,000. Larger inputs are rejected to keep the deterministic calculation bounded.", {
    number: { type: "integer", description: "An integer from 2 to 1,000,000,000,000.", minimum: 2, maximum: 1_000_000_000_000 },
  }, ["number"]),
  functionTool("gcd_lcm", "Calculate the greatest common divisor and least common multiple of 2-20 safe integers, each with absolute value at most 1,000,000,000,000. Results are decimal strings to avoid integer precision loss.", {
    values: arrayOf("Two to 20 safe integers.", { type: "integer", minimum: -1_000_000_000_000, maximum: 1_000_000_000_000 }, 2, 20),
  }, ["values"]),
  functionTool("bmi_calculate", "Calculate BMI from user-supplied weight and height. This is a general adult screening estimate, not medical advice; standard categories are not appropriate for everyone, including children and pregnancy.", {
    weightKg: { type: "number", description: "Weight in kilograms, from 2 to 500.", minimum: 2, maximum: 500 },
    heightCm: { type: "number", description: "Height in centimeters, from 40 to 250.", minimum: 40, maximum: 250 },
  }, ["weightKg", "heightCm"]),

  functionTool("json_diff", "Compare two valid JSON documents recursively and report bounded add/remove/change entries by JSON Pointer path. This is structural data comparison, not a line-oriented source-code diff.", {
    before: string("Original JSON source, maximum 24,000 characters.", 24_000),
    after: string("Revised JSON source, maximum 24,000 characters.", 24_000),
  }, ["before", "after"]),
  functionTool("http_status_explain", "Explain a numeric HTTP status using a small built-in reference. Unknown codes receive only a generic range description; no live registry or server lookup is performed.", {
    status: integer("HTTP status code from 100 through 599.", 100, 599),
  }, ["status"]),
  functionTool("semver_compare", "Compare two strict semantic versions by SemVer precedence. An optional leading v is accepted; build metadata is ignored for precedence.", {
    versionA: string("First semantic version, maximum 160 characters.", 160),
    versionB: string("Second semantic version, maximum 160 characters.", 160),
  }, ["versionA", "versionB"]),
  functionTool("semver_bump", "Bump the major, minor, or patch part of a strict semantic version, clearing any prerelease/build metadata. An optional leading v is preserved.", {
    version: string("Semantic version, maximum 160 characters.", 160),
    part: choice("Version component to increment.", ["major", "minor", "patch"]),
  }, ["version", "part"]),
  functionTool("env_var_name_validate", "Check whether a string follows the portable shell environment-variable identifier form: an ASCII letter or underscore followed by ASCII letters, digits, or underscores. This does not check whether a variable exists or is safe to expose.", {
    name: string("Environment variable name to validate, maximum 128 characters.", 128),
  }, ["name"]),
  functionTool("sql_query_format", "Apply bounded clause-oriented whitespace and keyword formatting to SQL-like text without executing it. This is a best-effort formatter, not a SQL parser; preserve and verify dialect-specific syntax.", {
    sql: string("SQL source text, maximum 24,000 characters.", 24_000),
  }, ["sql"]),
  functionTool("lorem_ipsum_code", "Generate only clearly labeled placeholder comments for JavaScript, Python, Lua, SQL, HTML, CSS, or shell. It is not executable implementation code and does not claim to solve a task.", {
    language: choice("Comment syntax to generate.", ["javascript", "python", "lua", "sql", "html", "css", "shell"]),
    lines: integer("Number of placeholder comment lines (1-20).", 1, 20),
  }, ["language", "lines"]),
  functionTool("markdown_lint", "Run a small deterministic Markdown style check for trailing spaces, heading-level jumps, missing blank lines before headings, duplicate headings, and unclosed fenced blocks. This is not a complete CommonMark linter.", {
    markdown: string("Markdown text to lint, maximum 24,000 characters."),
  }, ["markdown"]),

  functionTool("meeting_agenda_generate", "Format a meeting agenda using only the supplied title, goal, topics, and duration. Topics receive equal time slices; no extra agenda items or meeting facts are invented.", {
    title: string("Meeting title, maximum 160 characters.", 160),
    goal: string("User-supplied meeting goal, maximum 500 characters.", 500),
    durationMinutes: integer("Total duration in minutes (1-480).", 1, 480),
    topics: arrayOf("One to 20 user-supplied discussion topics.", string("Topic text, maximum 240 characters.", 240), 1, 20),
  }, ["title", "goal", "durationMinutes", "topics"]),
  functionTool("swot_analysis_draft", "Organize only the supplied facts into strengths, weaknesses, opportunities, and threats. Empty categories remain empty; this tool performs no independent research or verification.", {
    context: string("User-supplied organization, project, or decision context.", 2_000),
    strengths: arrayOf("User-supplied strengths.", string("One strength, maximum 240 characters.", 240), 0, 20),
    weaknesses: arrayOf("User-supplied weaknesses.", string("One weakness, maximum 240 characters.", 240), 0, 20),
    opportunities: arrayOf("User-supplied opportunities.", string("One opportunity, maximum 240 characters.", 240), 0, 20),
    threats: arrayOf("User-supplied threats.", string("One threat, maximum 240 characters.", 240), 0, 20),
  }, ["context"]),
  functionTool("pricing_tier_compare", "Place user-supplied pricing and feature lists into a side-by-side comparison. A lowest listed price is identified only when currency and billing period match; this is not an independent value or fee assessment.", {
    tiers: arrayOf("Two to 10 user-supplied tiers.", {
      ...OBJECT,
      properties: {
        name: string("Tier name, maximum 100 characters.", 100),
        price: { type: "number", minimum: 0, maximum: 1_000_000_000 },
        currency: string("Currency code or label supplied by the user, maximum 12 characters.", 12),
        billingPeriod: choice("Billing period.", ["month", "year", "one_time", "other"]),
        features: arrayOf("Features listed by the user.", string("Feature, maximum 240 characters.", 240), 0, 30),
      },
      required: ["name", "price", "currency", "billingPeriod", "features"],
    }, 2, 10),
  }, ["tiers"]),
  functionTool("project_timeline_draft", "Lay user-supplied tasks in the order provided and calculate sequential day offsets from their stated durations. It does not estimate durations, dependencies, holidays, or resource availability.", {
    tasks: arrayOf("One to 50 tasks in the order to schedule.", {
      ...OBJECT,
      properties: { name: string("Task name, maximum 160 characters.", 160), durationDays: integer("User-supplied duration in calendar days (1-3,650).", 1, 3_650) },
      required: ["name", "durationDays"],
    }, 1, 50),
    startDate: string("Optional UTC calendar date in YYYY-MM-DD form.", 10),
  }, ["tasks"]),
  functionTool("email_subject_line_suggest", "Create deterministic subject-line variants from the supplied key message, optional audience, and tone. Suggestions do not add facts, promises, or urgency beyond the user's input.", {
    keyMessage: string("The user-supplied message to convey, maximum 240 characters.", 240),
    audience: string("Optional audience label, maximum 120 characters.", 120),
    tone: choice("Requested tone for labels only; defaults to neutral.", ["neutral", "friendly", "formal", "urgent"]),
  }, ["keyMessage"]),
  functionTool("risk_register_draft", "Structure only the risks, likelihood, impact, mitigations, and owners supplied by the user. Scores are likelihood multiplied by impact on the supplied 1-5 scales; the tool does not discover or verify risks.", {
    risks: arrayOf("One to 50 user-supplied risks.", {
      ...OBJECT,
      properties: {
        name: string("Risk statement, maximum 240 characters.", 240),
        likelihood: integer("User-assessed likelihood from 1 (low) to 5 (high).", 1, 5),
        impact: integer("User-assessed impact from 1 (low) to 5 (high).", 1, 5),
        mitigation: string("User-supplied mitigation or empty text if none was supplied.", 500),
        owner: string("Optional user-supplied owner, maximum 120 characters.", 120),
      },
      required: ["name", "likelihood", "impact", "mitigation"],
    }, 1, 50),
  }, ["risks"]),
  functionTool("okr_draft_assist", "Format a user-supplied objective and its user-supplied key results. It does not invent targets, baselines, owners, or dates; missing information stays marked as not supplied.", {
    objective: string("User-supplied objective, maximum 500 characters.", 500),
    keyResults: arrayOf("One to 10 user-supplied key results, including any target wording.", string("Key result text, maximum 300 characters.", 300), 1, 10),
    owner: string("Optional user-supplied owner, maximum 120 characters.", 120),
    timeframe: string("Optional user-supplied timeframe, maximum 120 characters.", 120),
  }, ["objective", "keyResults"]),
  functionTool("customer_persona_draft", "Organize only user-supplied customer evidence, goals, pain points, behaviors, and constraints into a persona draft. No demographics, market claims, or independent research are inferred.", {
    evidence: string("User-supplied customer notes or evidence, maximum 4,000 characters.", 4_000),
    personaName: string("Optional user-supplied label, maximum 120 characters.", 120),
    goals: arrayOf("User-supplied goals.", string("Goal, maximum 240 characters.", 240), 0, 20),
    painPoints: arrayOf("User-supplied pain points.", string("Pain point, maximum 240 characters.", 240), 0, 20),
    behaviors: arrayOf("User-supplied behaviors.", string("Behavior, maximum 240 characters.", 240), 0, 20),
    constraints: arrayOf("User-supplied constraints.", string("Constraint, maximum 240 characters.", 240), 0, 20),
  }, ["evidence"]),
  functionTool("elevator_pitch_draft", "Assemble a concise pitch only from the supplied product, audience, problem, solution, and differentiator. Optional proof points are included only when the user supplies them; no traction or performance claims are invented.", {
    product: string("Product or project name, maximum 120 characters.", 120),
    audience: string("User-supplied intended audience, maximum 240 characters.", 240),
    problem: string("User-supplied problem, maximum 400 characters.", 400),
    solution: string("User-supplied solution, maximum 400 characters.", 400),
    differentiator: string("User-supplied differentiator, maximum 400 characters.", 400),
    proofPoint: string("Optional user-supplied evidence or proof point, maximum 400 characters.", 400),
  }, ["product", "audience", "problem", "solution", "differentiator"]),
  functionTool("competitive_feature_matrix", "Format a feature matrix only from the competitor/product names and yes/no/partial/unknown statuses supplied by the user. No competitors are discovered and no feature status is researched or verified.", {
    products: arrayOf("Two to 10 products with user-supplied feature statuses.", {
      ...OBJECT,
      properties: {
        name: string("Product or competitor label supplied by the user, maximum 120 characters.", 120),
        features: arrayOf("Feature names and statuses supplied by the user.", {
          ...OBJECT,
          properties: {
            feature: string("Feature label, maximum 160 characters.", 160),
            status: choice("User-supplied status.", ["yes", "no", "partial", "unknown"]),
          },
          required: ["feature", "status"],
        }, 0, 50),
      },
      required: ["name", "features"],
    }, 2, 10),
  }, ["products"]),
  functionTool("date_add_calendar_days", "Add or subtract a whole number of UTC calendar days from a strict YYYY-MM-DD date. No local timezone, business-day calendar, or holiday rules are applied.", {
    date: string("Start date in YYYY-MM-DD form, years 0001-9999.", 10),
    days: integer("Calendar days to add (negative values subtract days; range -365,000 through 365,000).", -365_000, 365_000),
  }, ["date", "days"]),
  functionTool("date_calendar_info", "Return deterministic UTC calendar facts for one strict YYYY-MM-DD date: weekday, ordinal day, month length, and leap-year status. No timezone conversion is performed.", {
    date: string("Date in YYYY-MM-DD form, years 0001-9999.", 10),
  }, ["date"]),
  functionTool("duration_format", "Split a non-negative integer millisecond duration into days, hours, minutes, seconds, and milliseconds, with a readable label. This is elapsed time, not a calendar duration.", {
    milliseconds: integer("Whole milliseconds from zero through Number.MAX_SAFE_INTEGER.", 0, Number.MAX_SAFE_INTEGER),
  }, ["milliseconds"]),
  functionTool("text_extract_emails", "Extract email-like strings from supplied text using a bounded heuristic. The result is not validation and does not check deliverability or ownership.", {
    text: string("Text to scan, maximum 20,000 characters.", 20_000),
    unique: { type: "boolean", description: "Return only the first occurrence of each case-insensitive address; defaults to true." },
    maxResults: integer("Maximum addresses to return (1-100); defaults to 50.", 1, 100),
  }, ["text"]),
  functionTool("url_query_redact", "Redact common secret-bearing query parameters in an HTTP(S) URL and remove its fragment. This is a heuristic; inspect the result before sharing because unknown parameter names may still contain private data.", {
    url: string("HTTP or HTTPS URL to sanitize; credentials in the URL are rejected.", 4_000),
    additionalNames: arrayOf("Optional extra query-parameter names to redact, compared without case sensitivity.", string("Parameter name, maximum 64 characters.", 64), 0, 20),
  }, ["url"]),
  functionTool("json_sort_keys", "Recursively sort object keys in valid JSON while preserving array order and values. This is a formatting transform, not a semantic comparison.", {
    json: string("Valid JSON source, maximum 50,000 characters.", 50_000),
    indent: integer("Spaces per indentation level from 0-8; defaults to 2.", 0, 8),
  }, ["json"]),
  ...AI_PRODUCTIVITY_TOOLS,
];

// These original ten server helpers share implementations with browser DevTools
// but are explicitly registered for the stateless API and Telegram runtimes.
export const AI_ADDITIONAL_UTILITY_TOOL_IDS = Object.freeze([
  "text_case_convert",
  "reverse_text",
  "palindrome_check",
  "text_wrap",
  "json_flatten",
  "json_unflatten",
  "yaml_to_json",
  "json_to_yaml",
  "csv_summarize",
  "json_diff",
]);

export const AI_NEW_UTILITY_TOOL_IDS = Object.freeze([
  "word_frequency_count",
  "strip_html_tags",
  "number_to_words",
  "roman_numeral_convert",
  "ascii_art_text",
  "text_redact",
  "statistics_summary",
  "bmi_calculate",
  "http_status_explain",
  "semver_compare",
  "semver_bump",
  "sql_query_format",
  "meeting_agenda_generate",
  "project_timeline_draft",
  "date_add_calendar_days",
  "date_calendar_info",
  "duration_format",
  "text_extract_emails",
  "url_query_redact",
  "json_sort_keys",
]);

export const AI_UTILITY_TOOL_IDS = Object.freeze([
  "string_similarity",
  "words_to_number",
  "regex_generate_from_examples",
  "matrix_operations",
  "prime_check",
  "prime_factorize",
  "gcd_lcm",
  "env_var_name_validate",
  "lorem_ipsum_code",
  "markdown_lint",
  "swot_analysis_draft",
  "pricing_tier_compare",
  "email_subject_line_suggest",
  "risk_register_draft",
  "okr_draft_assist",
  "customer_persona_draft",
  "elevator_pitch_draft",
  "competitive_feature_matrix",
  ...AI_ADDITIONAL_UTILITY_TOOL_IDS,
  // Fifty bounded productivity tools and twenty additional utilities use the shared stateless executor.
  ...AI_PRODUCTIVITY_TOOL_IDS,
  ...AI_NEW_UTILITY_TOOL_IDS,
]);
const utilityCandidatesByName = new Map(AI_UTILITY_TOOL_CANDIDATES.map(tool => [tool.function.name, tool]));
export const AI_UTILITY_TOOLS = Object.freeze(AI_UTILITY_TOOL_IDS.map(name => utilityCandidatesByName.get(name)).filter(Boolean));
export const AI_UTILITY_TOOL_NAMES = new Set(AI_UTILITY_TOOL_IDS);
export const AI_UTILITY_TOOL_CANDIDATE_IDS = Object.freeze(AI_UTILITY_TOOL_CANDIDATES.map(tool => tool.function.name));

const WORDS_UNDER_TWENTY = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS_WORDS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const NUMBER_WORD_VALUES = new Map([
  ...WORDS_UNDER_TWENTY.map((word, index) => [word, index]),
  ...TENS_WORDS.map((word, index) => word ? [word, index * 10] : null).filter(Boolean),
]);

function requireArgs(name, args) {
  if (!AI_UTILITY_TOOL_NAMES.has(name)) throw new Error("Unknown stateless utility.");
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be an object.");
}

function requireString(value, label, maxLength, { empty = false } = {}) {
  if (typeof value !== "string" || value.length > maxLength || value.includes("\u0000") || (!empty && !value.trim())) {
    throw new Error(`${label} must be ${empty ? "text" : "non-empty text"} of at most ${maxLength} characters.`);
  }
  return value;
}

function optionalString(args, key, label, maxLength, fallback = "") {
  if (args[key] === undefined || args[key] === null) return fallback;
  return requireString(args[key], label, maxLength, { empty: true });
}

function requireEnum(value, label, options) {
  if (!options.includes(value)) throw new Error(`${label} must be one of: ${options.join(", ")}.`);
  return value;
}

function requireInteger(value, label, minimum, maximum) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(`${label} must be a safe integer from ${minimum} through ${maximum}.`);
  return value;
}

function requireFiniteNumber(value, label, minimum = -Number.MAX_VALUE, maximum = Number.MAX_VALUE) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) throw new Error(`${label} must be a finite number in the supported range.`);
  return value;
}

function requireStringArray(value, label, { min = 0, max = 50, itemLength = 240 } = {}) {
  if (value === undefined) value = [];
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new Error(`${label} must contain ${min}-${max} entries.`);
  return value.map(item => requireString(item, label, itemLength));
}

function parseJson(source, label = "JSON") {
  const text = requireString(source, label, MAX_JSON_CHARS);
  let value;
  try { value = JSON.parse(text); } catch { throw new Error(`${label} must be valid JSON.`); }
  validateJsonTree(value);
  return value;
}

function validateJsonTree(value) {
  let nodes = 0;
  const visit = (item, depth) => {
    if (depth > 32 || ++nodes > 10_000) throw new Error("JSON nesting or item count exceeds the supported limit.");
    if (item === null || typeof item === "string" || typeof item === "boolean") return;
    if (typeof item === "number") {
      if (!Number.isFinite(item)) throw new Error("JSON numbers must be finite.");
      return;
    }
    if (Array.isArray(item)) {
      for (const child of item) visit(child, depth + 1);
      return;
    }
    if (item && typeof item === "object" && (Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null)) {
      for (const [key, child] of Object.entries(item)) {
        if (key.length > 2_000) throw new Error("A JSON object key is too long.");
        visit(child, depth + 1);
      }
      return;
    }
    throw new Error("Only JSON-compatible values are supported.");
  };
  visit(value, 0);
}

function jsonValueText(value, maximum = 240) {
  let source;
  try { source = JSON.stringify(value); } catch { source = "[unserializable value]"; }
  return String(source).slice(0, maximum);
}

function compareNumeric(a, b) { return a - b; }
function median(sorted) {
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function quantile(sorted, probability) {
  if (!sorted.length) return null;
  const index = (sorted.length - 1) * probability;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function makeCsvRows(source, delimiter) {
  const actualDelimiter = delimiter === "\\t" ? "\t" : delimiter || ",";
  if (![",", ";", "|", "\t"].includes(actualDelimiter)) throw new Error("CSV delimiter must be comma, semicolon, pipe, or tab.");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let quoteClosed = false;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') { field += '"'; index++; }
      else if (character === '"') { quoted = false; quoteClosed = true; }
      else field += character;
    } else if (character === '"' && field === "" && !quoteClosed) {
      quoted = true;
    } else if (character === actualDelimiter) {
      row.push(field); field = ""; quoteClosed = false;
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && source[index + 1] === "\n") index++;
      row.push(field); rows.push(row); row = []; field = ""; quoteClosed = false;
      if (rows.length > 1_001) throw new Error("CSV supports at most 1,000 data rows.");
    } else {
      if (quoteClosed && !/[ \t]/.test(character)) throw new Error("CSV has unexpected text after a closing quote.");
      if (!quoteClosed) field += character;
    }
  }
  if (quoted) throw new Error("CSV ended inside a quoted field.");
  if (field.length || row.length || quoteClosed) { row.push(field); rows.push(row); }
  if (rows.at(-1)?.length === 1 && rows.at(-1)[0] === "") rows.pop();
  if (!rows.length || rows.length > 1_001) throw new Error("CSV must contain a header and no more than 1,000 data rows.");
  const headers = rows[0].map(header => header.trim());
  if (!headers.length || headers.length > 100 || headers.some(header => !header) || new Set(headers).size !== headers.length) throw new Error("CSV needs 1-100 unique, non-empty header columns.");
  if (rows.some(row => row.length !== headers.length)) throw new Error("Each CSV row must contain the same number of columns as the header.");
  return { headers, rows: rows.slice(1) };
}

function formatIntegerWords(number) {
  if (number === 0) return "zero";
  const small = value => {
    const parts = [];
    if (value >= 100) { parts.push(WORDS_UNDER_TWENTY[Math.floor(value / 100)], "hundred"); value %= 100; }
    if (value >= 20) { const ten = TENS_WORDS[Math.floor(value / 10)]; value %= 10; parts.push(value ? `${ten}-${WORDS_UNDER_TWENTY[value]}` : ten); }
    else if (value > 0) parts.push(WORDS_UNDER_TWENTY[value]);
    return parts.join(" ");
  };
  const scales = [[1_000_000_000, "billion"], [1_000_000, "million"], [1_000, "thousand"]];
  let remainder = number;
  const parts = [];
  for (const [scale, label] of scales) {
    const group = Math.floor(remainder / scale);
    if (group) { parts.push(`${small(group)} ${label}`); remainder %= scale; }
  }
  if (remainder) parts.push(small(remainder));
  return parts.join(" ");
}

function parseUnderThousand(tokens) {
  if (!tokens.length) return 0;
  let index = 0;
  let result = 0;
  if (tokens.length >= 2 && NUMBER_WORD_VALUES.get(tokens[1]) === undefined && tokens[1] === "hundred") {
    const hundreds = NUMBER_WORD_VALUES.get(tokens[0]);
    if (!Number.isInteger(hundreds) || hundreds < 1 || hundreds > 9) throw new Error("English number words must use a one-to-nine 'hundred' prefix.");
    result = hundreds * 100;
    index = 2;
  }
  const rest = tokens.slice(index);
  if (!rest.length) return result;
  if (rest.length === 1) {
    const value = NUMBER_WORD_VALUES.get(rest[0]);
    if (value === undefined) throw new Error("The English number phrase contains an unsupported word.");
    return result + value;
  }
  if (rest.length === 2) {
    const tens = NUMBER_WORD_VALUES.get(rest[0]);
    const units = NUMBER_WORD_VALUES.get(rest[1]);
    if (!Number.isInteger(tens) || tens < 20 || tens % 10 !== 0 || !Number.isInteger(units) || units < 1 || units > 9) throw new Error("Use a tens word followed by an optional one-to-nine word.");
    return result + tens + units;
  }
  throw new Error("The English number phrase has too many words in one group.");
}

function wordsToInteger(source) {
  const normalized = source.toLowerCase().replaceAll("-", " ").replace(/\s+/g, " ").trim();
  if (!normalized) throw new Error("Enter English cardinal number words.");
  const rawTokens = normalized.split(" ");
  let negative = false;
  if (["minus", "negative"].includes(rawTokens[0])) { negative = true; rawTokens.shift(); }
  if (!rawTokens.length) throw new Error("A sign must be followed by a number.");
  for (let index = 0; index < rawTokens.length; index++) {
    if (rawTokens[index] === "and") {
      const preceding = rawTokens[index - 1];
      const following = rawTokens[index + 1];
      if (!["hundred", "thousand", "million", "billion"].includes(preceding) || !NUMBER_WORD_VALUES.has(following)) throw new Error("Use 'and' only after a scale word such as hundred or thousand.");
    }
  }
  const tokens = rawTokens.filter(token => token !== "and");
  const scales = new Map([["billion", 1_000_000_000], ["million", 1_000_000], ["thousand", 1_000]]);
  let total = 0;
  let groupTokens = [];
  let previousScale = Infinity;
  for (const token of tokens) {
    const scale = scales.get(token);
    if (scale) {
      if (scale >= previousScale || !groupTokens.length) throw new Error("Number scales must be present once, in descending order.");
      const group = parseUnderThousand(groupTokens);
      if (group < 1 || group > 999) throw new Error("Each scale group must be between one and 999.");
      total += group * scale;
      groupTokens = [];
      previousScale = scale;
    } else {
      if (!NUMBER_WORD_VALUES.has(token) && token !== "hundred") throw new Error("The English number phrase contains an unsupported word.");
      groupTokens.push(token);
    }
  }
  if (groupTokens.length) total += parseUnderThousand(groupTokens);
  if (total > 999_999_999_999) throw new Error("The number is outside the supported range.");
  return negative ? -total : total;
}

function toRoman(value) {
  let remaining = value;
  const pairs = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let output = "";
  for (const [amount, numeral] of pairs) while (remaining >= amount) { output += numeral; remaining -= amount; }
  return output;
}

function parseRoman(source) {
  const numeral = source.toUpperCase();
  if (!/^[IVXLCDM]+$/.test(numeral)) throw new Error("Use Roman numeral letters I, V, X, L, C, D, or M.");
  const values = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1_000 };
  let total = 0;
  for (let index = 0; index < numeral.length; index++) total += values[numeral[index]] < (values[numeral[index + 1]] || 0) ? -values[numeral[index]] : values[numeral[index]];
  if (total < 1 || total > 3_999 || toRoman(total) !== numeral) throw new Error("Roman numeral must be canonical and represent 1-3,999.");
  return total;
}

const ASCII_FONT = Object.freeze({
  A: ["010", "101", "111", "101", "101"], B: ["110", "101", "110", "101", "110"], C: ["011", "100", "100", "100", "011"], D: ["110", "101", "101", "101", "110"], E: ["111", "100", "110", "100", "111"], F: ["111", "100", "110", "100", "100"],
  G: ["011", "100", "101", "101", "011"], H: ["101", "101", "111", "101", "101"], I: ["111", "010", "010", "010", "111"], J: ["001", "001", "001", "101", "010"], K: ["101", "101", "110", "101", "101"], L: ["100", "100", "100", "100", "111"],
  M: ["101", "111", "111", "101", "101"], N: ["101", "111", "111", "111", "101"], O: ["010", "101", "101", "101", "010"], P: ["110", "101", "110", "100", "100"], Q: ["010", "101", "101", "011", "001"], R: ["110", "101", "110", "101", "101"],
  S: ["011", "100", "010", "001", "110"], T: ["111", "010", "010", "010", "010"], U: ["101", "101", "101", "101", "111"], V: ["101", "101", "101", "101", "010"], W: ["101", "101", "111", "111", "101"], X: ["101", "101", "010", "101", "101"],
  Y: ["101", "101", "010", "010", "010"], Z: ["111", "001", "010", "100", "111"],
  0: ["111", "101", "101", "101", "111"], 1: ["010", "110", "010", "010", "111"], 2: ["110", "001", "010", "100", "111"], 3: ["110", "001", "010", "001", "110"], 4: ["101", "101", "111", "001", "001"], 5: ["111", "100", "110", "001", "110"], 6: ["011", "100", "110", "101", "010"], 7: ["111", "001", "010", "010", "010"], 8: ["010", "101", "010", "101", "010"], 9: ["010", "101", "011", "001", "110"],
  "!": ["010", "010", "010", "000", "010"], "?": ["110", "001", "010", "000", "010"], ".": ["000", "000", "000", "000", "010"], "-": ["000", "000", "111", "000", "000"],
});

function htmlDecode(source) {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return source.replace(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (match, entity) => {
    if (!entity.startsWith("#")) return named[entity.toLowerCase()] ?? match;
    const hex = entity[1]?.toLowerCase() === "x";
    const raw = entity.slice(hex ? 2 : 1);
    const codePoint = Number.parseInt(raw, hex ? 16 : 10);
    if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return "\uFFFD";
    try { return String.fromCodePoint(codePoint); } catch { return "\uFFFD"; }
  });
}

function flattenJson(value) {
  const entries = [];
  const containers = [];
  let nodes = 0;
  const visit = (item, path) => {
    if (++nodes > 10_000 || path.length > 32) throw new Error("JSON nesting or item count exceeds the flattening limit.");
    if (Array.isArray(item)) {
      containers.push({ path, kind: "array", length: item.length });
      item.forEach((child, index) => visit(child, [...path, index]));
    } else if (item && typeof item === "object") {
      containers.push({ path, kind: "object" });
      for (const [key, child] of Object.entries(item)) visit(child, [...path, key]);
    } else entries.push({ path, value: item });
  };
  visit(value, []);
  return { format: "nish-flat-json-v1", rootType: Array.isArray(value) ? "array" : value && typeof value === "object" ? "object" : "value", containers, entries };
}

function pathKey(path) { return JSON.stringify(path); }
function isPlainJsonObject(value) { return value && typeof value === "object" && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null); }

function parseUtilityCalendarDate(value, label) {
  const text = requireString(value, label, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`${label} must use YYYY-MM-DD form.`);
  const [year, month, day] = text.split("-").map(Number);
  if (year < 1 || year > 9_999 || month < 1 || month > 12 || day < 1 || day > 31) throw new Error(`${label} must be a valid calendar date in years 0001-9999.`);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) throw new Error(`${label} must be a valid calendar date.`);
  return date;
}

function sortJsonObjectKeys(value) {
  if (Array.isArray(value)) return value.map(sortJsonObjectKeys);
  if (!isPlainJsonObject(value)) return value;
  const sorted = Object.create(null);
  for (const key of Object.keys(value).sort()) sorted[key] = sortJsonObjectKeys(value[key]);
  return sorted;
}

function unflattenJson(envelope) {
  if (!isPlainJsonObject(envelope) || envelope.format !== "nish-flat-json-v1" || !["object", "array", "value"].includes(envelope.rootType) || !Array.isArray(envelope.containers) || !Array.isArray(envelope.entries) || envelope.containers.length + envelope.entries.length > 20_000) {
    throw new Error("Expected a nish-flat-json-v1 envelope returned by json_flatten.");
  }
  const containers = new Map();
  for (const item of envelope.containers) {
    if (!isPlainJsonObject(item) || !Array.isArray(item.path) || item.path.length > 32 || !["object", "array"].includes(item.kind)) throw new Error("Flattened JSON contains an invalid container record.");
    if (item.path.some(segment => typeof segment !== "string" && (!Number.isSafeInteger(segment) || segment < 0))) throw new Error("Flattened JSON paths must use string keys and non-negative array indexes.");
    if (item.kind === "array" && (!Number.isSafeInteger(item.length) || item.length < 0 || item.length > 10_000)) throw new Error("Flattened JSON array metadata is invalid.");
    const key = pathKey(item.path);
    if (containers.has(key)) throw new Error("Flattened JSON contains a duplicate container path.");
    containers.set(key, item);
  }
  const leaves = new Map();
  for (const item of envelope.entries) {
    if (!isPlainJsonObject(item) || !Array.isArray(item.path) || item.path.length > 32) throw new Error("Flattened JSON contains an invalid value record.");
    if (item.path.some(segment => typeof segment !== "string" && (!Number.isSafeInteger(segment) || segment < 0))) throw new Error("Flattened JSON paths must use string keys and non-negative array indexes.");
    validateJsonTree(item.value);
    const key = pathKey(item.path);
    if (leaves.has(key) || containers.has(key)) throw new Error("Flattened JSON contains conflicting paths.");
    leaves.set(key, item.value);
  }
  if (envelope.rootType === "value") {
    if (containers.size || leaves.size !== 1 || !leaves.has("[]")) throw new Error("A scalar root needs exactly one root value and no containers.");
    return leaves.get("[]");
  }
  const root = containers.get("[]");
  if (!root || root.kind !== envelope.rootType || leaves.has("[]")) throw new Error("Flattened JSON root metadata is inconsistent.");
  const allPaths = [...containers.values(), ...envelope.entries];
  for (const item of allPaths) {
    if (!item.path.length) continue;
    const parentPath = item.path.slice(0, -1);
    const parent = containers.get(pathKey(parentPath));
    if (!parent) throw new Error("Flattened JSON is missing a parent container.");
    const segment = item.path.at(-1);
    if (parent.kind === "array") {
      if (!Number.isSafeInteger(segment) || segment < 0 || segment >= parent.length) throw new Error("Flattened JSON array paths are out of range.");
    } else if (typeof segment !== "string") throw new Error("Flattened JSON object paths must use string keys.");
  }
  const children = new Map();
  for (const item of allPaths) {
    if (!item.path.length) continue;
    const parentKey = pathKey(item.path.slice(0, -1));
    const childList = children.get(parentKey) || [];
    childList.push({ path: item.path, key: item.path.at(-1) });
    children.set(parentKey, childList);
  }
  const build = path => {
    const key = pathKey(path);
    if (leaves.has(key)) return leaves.get(key);
    const node = containers.get(key);
    if (!node) throw new Error("Flattened JSON contains an unresolved path.");
    const childList = children.get(key) || [];
    if (node.kind === "array") {
      const result = new Array(node.length);
      const present = new Set();
      for (const child of childList) {
        if (present.has(child.key)) throw new Error("Flattened JSON contains a duplicate array index.");
        present.add(child.key);
        result[child.key] = build(child.path);
      }
      if (present.size !== node.length) throw new Error("Flattened JSON arrays cannot contain missing indexes.");
      return result;
    }
    const result = Object.create(null);
    const present = new Set();
    for (const child of childList) {
      if (present.has(child.key)) throw new Error("Flattened JSON contains a duplicate object key.");
      present.add(child.key);
      Object.defineProperty(result, child.key, { value: build(child.path), enumerable: true, configurable: true, writable: true });
    }
    return result;
  };
  return build([]);
}

function jsonDiff(before, after) {
  const differences = [];
  let visited = 0;
  const visit = (left, right, path, depth) => {
    if (++visited > 10_000 || depth > 32) throw new Error("JSON diff exceeds the nesting or comparison limit.");
    if (Object.is(left, right)) return;
    const leftObject = left !== null && typeof left === "object";
    const rightObject = right !== null && typeof right === "object";
    if (!leftObject || !rightObject || Array.isArray(left) !== Array.isArray(right)) {
      differences.push({ path, kind: "changed", before: jsonValueText(left), after: jsonValueText(right) });
      return;
    }
    if (Array.isArray(left)) {
      const length = Math.max(left.length, right.length);
      for (let index = 0; index < length; index++) {
        const nextPath = `${path}/${index}`;
        if (index >= left.length) differences.push({ path: nextPath, kind: "added", after: jsonValueText(right[index]) });
        else if (index >= right.length) differences.push({ path: nextPath, kind: "removed", before: jsonValueText(left[index]) });
        else visit(left[index], right[index], nextPath, depth + 1);
        if (differences.length >= 200) return;
      }
      return;
    }
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
      const nextPath = `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
      if (!Object.hasOwn(left, key)) differences.push({ path: nextPath, kind: "added", after: jsonValueText(right[key]) });
      else if (!Object.hasOwn(right, key)) differences.push({ path: nextPath, kind: "removed", before: jsonValueText(left[key]) });
      else visit(left[key], right[key], nextPath, depth + 1);
      if (differences.length >= 200) return;
    }
  };
  visit(before, after, "", 0);
  return { ok: true, differences, truncated: differences.length >= 200 };
}

function parseSemver(source) {
  const value = requireString(source, "Semantic version", 160).trim();
  const match = value.match(/^(v)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/);
  if (!match) throw new Error("Use a strict semantic version such as 1.2.3 or 1.2.3-rc.1.");
  const core = match.slice(2, 5).map(BigInt);
  const prerelease = match[5] ? match[5].split(".") : [];
  if (prerelease.some(identifier => /^\d+$/.test(identifier) && identifier.length > 1 && identifier.startsWith("0"))) throw new Error("Numeric prerelease identifiers cannot contain leading zeroes.");
  return { prefix: match[1] || "", core, prerelease, build: match[6] || "" };
}

function compareSemver(left, right) {
  for (let index = 0; index < 3; index++) {
    if (left.core[index] < right.core[index]) return -1;
    if (left.core[index] > right.core[index]) return 1;
  }
  if (!left.prerelease.length && !right.prerelease.length) return 0;
  if (!left.prerelease.length) return 1;
  if (!right.prerelease.length) return -1;
  const length = Math.max(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < length; index++) {
    if (left.prerelease[index] === undefined) return -1;
    if (right.prerelease[index] === undefined) return 1;
    const a = left.prerelease[index], b = right.prerelease[index];
    if (a === b) continue;
    const aNumeric = /^\d+$/.test(a), bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) return BigInt(a) < BigInt(b) ? -1 : 1;
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    return a < b ? -1 : 1;
  }
  return 0;
}

function tokenizeSql(source) {
  const tokens = [];
  for (let index = 0; index < source.length;) {
    const start = index;
    const character = source[index];
    if (/\s/.test(character)) { while (index < source.length && /\s/.test(source[index])) index++; continue; }
    if (character === "-" && source[index + 1] === "-") {
      index += 2; while (index < source.length && source[index] !== "\n" && source[index] !== "\r") index++;
      tokens.push({ type: "comment-line", value: source.slice(start, index) });
    } else if (character === "/" && source[index + 1] === "*") {
      index += 2;
      const close = source.indexOf("*/", index);
      if (close < 0) throw new Error("SQL contains an unclosed block comment.");
      index = close + 2;
      tokens.push({ type: "comment-block", value: source.slice(start, index) });
    } else if (["'", '"', "`"].includes(character)) {
      const quote = character;
      index++;
      let closed = false;
      while (index < source.length) {
        if (source[index] === "\\" && index + 1 < source.length) { index += 2; continue; }
        if (source[index] === quote && source[index + 1] === quote) { index += 2; continue; }
        if (source[index] === quote) { index++; closed = true; break; }
        index++;
      }
      if (!closed) throw new Error("SQL contains an unclosed quoted value or identifier.");
      tokens.push({ type: "quoted", value: source.slice(start, index) });
    } else if (/[A-Za-z_]/.test(character)) {
      index++; while (index < source.length && /[A-Za-z0-9_$]/.test(source[index])) index++;
      tokens.push({ type: "word", value: source.slice(start, index) });
    } else if (/\d/.test(character)) {
      index++; while (index < source.length && /[\d.eE+-]/.test(source[index])) index++;
      tokens.push({ type: "number", value: source.slice(start, index) });
    } else {
      index++;
      if (["<", ">", "!", ":", "|"].includes(character) && ["=", ">", "<", "|"].includes(source[index] || "")) index++;
      tokens.push({ type: "symbol", value: source.slice(start, index) });
    }
    if (tokens.length > 5_000) throw new Error("SQL source contains too many tokens to format.");
  }
  return tokens;
}

function formatSql(source) {
  const tokens = tokenizeSql(source);
  const keywordSet = new Set("select from where and or not null is in as distinct all case when then else end having limit offset join on union insert into values update set delete returning create alter drop table view index exists like between by asc desc with recursive group order inner left right full outer cross true false case cast over partition using conflict do replace".split(" ").map(word => word.toUpperCase()));
  const clauseSet = new Set(["SELECT", "FROM", "WHERE", "GROUP BY", "HAVING", "ORDER BY", "LIMIT", "OFFSET", "JOIN", "INNER JOIN", "LEFT JOIN", "LEFT OUTER JOIN", "RIGHT JOIN", "RIGHT OUTER JOIN", "FULL JOIN", "FULL OUTER JOIN", "CROSS JOIN", "ON", "UNION", "UNION ALL", "INSERT INTO", "VALUES", "UPDATE", "SET", "DELETE FROM", "RETURNING", "WITH", "CREATE", "ALTER", "DROP"]);
  const rendered = [];
  let lineStart = true;
  const append = (text, needsSpace = false) => {
    if (!text) return;
    if (needsSpace && rendered.length && !lineStart && !/[\s(.]$/.test(rendered.at(-1))) rendered.push(" ");
    rendered.push(text);
    lineStart = text.endsWith("\n");
  };
  const trimTrailingSpace = () => { while (rendered.length && rendered.at(-1) === " ") rendered.pop(); };
  const newline = indent => {
    trimTrailingSpace();
    if (rendered.length && !rendered.at(-1).endsWith("\n")) rendered.push("\n");
    if (indent && rendered.at(-1) === "\n") rendered.push(indent);
    lineStart = false;
  };
  let previousType = "";
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.type === "comment-line") {
      append(token.value, rendered.length > 0);
      rendered.push("\n"); lineStart = true; previousType = "comment"; continue;
    }
    if (token.type === "comment-block") { append(token.value, rendered.length > 0); previousType = "comment"; continue; }
    if (token.type === "word") {
      let value = token.value;
      const next = tokens[index + 1];
      const nextWord = next?.type === "word" ? next.value.toUpperCase() : "";
      const nextNextWord = tokens[index + 2]?.type === "word" ? tokens[index + 2].value.toUpperCase() : "";
      if (["GROUP", "ORDER"].includes(value.toUpperCase()) && nextWord === "BY") { value = `${value.toUpperCase()} BY`; index++; }
      else if (["INSERT", "DELETE", "UNION"].includes(value.toUpperCase()) && ["INTO", "FROM", "ALL"].includes(nextWord)) { value = `${value.toUpperCase()} ${nextWord}`; index++; }
      else if (["INNER", "CROSS"].includes(value.toUpperCase()) && nextWord === "JOIN") { value = `${value.toUpperCase()} JOIN`; index++; }
      else if (["LEFT", "RIGHT", "FULL"].includes(value.toUpperCase())) {
        if (nextWord === "OUTER" && nextNextWord === "JOIN") { value = `${value.toUpperCase()} OUTER JOIN`; index += 2; }
        else if (nextWord === "JOIN") { value = `${value.toUpperCase()} JOIN`; index++; }
      }
      const upper = value.toUpperCase();
      if (clauseSet.has(upper) && rendered.length) newline(upper === "SELECT" ? "" : "");
      const words = upper.split(" ");
      const formatted = words.map(word => keywordSet.has(word) ? word : word).join(" ");
      append(formatted, rendered.length > 0 && !lineStart && previousType !== "dot");
      previousType = "word";
      continue;
    }
    if (token.type === "number" || token.type === "quoted") {
      append(token.value, rendered.length > 0 && !lineStart && previousType !== "dot");
      previousType = token.type;
      continue;
    }
    const value = token.value;
    if (value === "(") { append("(", rendered.length > 0 && !lineStart && previousType === "word"); previousType = "open"; }
    else if (value === ")") { trimTrailingSpace(); append(")"); previousType = "close"; }
    else if (value === ",") { trimTrailingSpace(); rendered.push(",\n  "); lineStart = false; previousType = "comma"; }
    else if (value === ".") { trimTrailingSpace(); append("."); previousType = "dot"; }
    else if (value === ";") { trimTrailingSpace(); rendered.push(";\n\n"); lineStart = true; previousType = "semicolon"; }
    else { append(value, rendered.length > 0 && !lineStart); previousType = "operator"; }
  }
  return rendered.join("").trim().replace(/\n{3,}/g, "\n\n");
}

function markdownLint(source) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const issues = [];
  let previousHeadingLevel = 0;
  let fence = null;
  const seenHeadings = new Set();
  const add = (line, rule, message) => { if (issues.length < 100) issues.push({ line, rule, message }); };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const lineNumber = index + 1;
    if (/[ \t]+$/.test(line)) add(lineNumber, "MD009", "Remove trailing spaces or tabs.");
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      const length = fenceMatch[1].length;
      if (!fence) fence = { marker, length, line: lineNumber };
      else if (marker === fence.marker && length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    const heading = line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      if (previousHeadingLevel && level > previousHeadingLevel + 1) add(lineNumber, "MD001", "Heading levels should not skip a level.");
      if (index > 0 && lines[index - 1].trim()) add(lineNumber, "MD022", "Add a blank line before this heading.");
      const key = heading[2].trim().toLowerCase();
      if (seenHeadings.has(key)) add(lineNumber, "MD024", "This heading text is duplicated.");
      seenHeadings.add(key);
      previousHeadingLevel = level;
    }
  }
  if (fence) add(fence.line, "MD040", "A fenced code block is not closed.");
  return { ok: true, clean: issues.length === 0, issues, truncated: issues.length >= 100, checkedLines: lines.length, note: "This is a bounded subset of Markdown style checks, not a complete CommonMark lint result." };
}

const STATUS_DESCRIPTIONS = Object.freeze({
  100: ["Informational", "Continue; the initial request was received."],
  101: ["Informational", "The server is switching protocols."],
  200: ["Success", "The request succeeded."], 201: ["Success", "A resource was created."], 202: ["Success", "The request was accepted for processing; completion may be pending."], 204: ["Success", "The request succeeded with no response content."],
  301: ["Redirection", "The resource has a permanent redirect."], 302: ["Redirection", "The resource has a temporary redirect."], 303: ["Redirection", "The client should retrieve the redirect target with GET."], 304: ["Redirection", "The cached representation remains valid."], 307: ["Redirection", "The client should repeat the request without changing its method."], 308: ["Redirection", "The resource has a permanent redirect that preserves the method."],
  400: ["Client error", "The request could not be understood or validated."], 401: ["Client error", "Authentication is required or was not accepted."], 403: ["Client error", "The server refused the request."], 404: ["Client error", "No matching resource was found."], 405: ["Client error", "The method is not allowed for this resource."], 406: ["Client error", "The requested response representation is unavailable."], 408: ["Client error", "The server timed out waiting for the request."], 409: ["Client error", "The request conflicts with current resource state."], 410: ["Client error", "The resource is no longer available and is likely permanently gone."], 413: ["Client error", "The request content is too large for the server's limit."], 415: ["Client error", "The request media type is unsupported."], 418: ["Client error", "An April Fools' status code; real-world use is implementation-specific."], 422: ["Client error", "The content was understood but could not be processed."], 429: ["Client error", "Too many requests were received; a retry delay may apply."],
  500: ["Server error", "The server encountered an unexpected condition."], 501: ["Server error", "The server does not support the requested capability."], 502: ["Server error", "A gateway received an invalid upstream response."], 503: ["Server error", "The service is temporarily unavailable."], 504: ["Server error", "A gateway did not receive a timely upstream response."], 511: ["Server error", "Network authentication is required."],
});

function gcdBigInt(left, right) {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b) [a, b] = [b, a % b];
  return a;
}
function lcmBigInt(left, right) {
  if (left === 0n || right === 0n) return 0n;
  const value = (left / gcdBigInt(left, right)) * right;
  return value < 0n ? -value : value;
}
function modularPower(base, exponent, modulus) {
  let result = 1n;
  let value = base % modulus;
  let power = exponent;
  while (power > 0n) {
    if (power & 1n) result = result * value % modulus;
    value = value * value % modulus;
    power >>= 1n;
  }
  return result;
}
function isPrimeBigInt(number) {
  if (number < 2n) return false;
  for (const prime of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n]) {
    if (number === prime) return true;
    if (number % prime === 0n) return false;
  }
  let d = number - 1n;
  let s = 0;
  while ((d & 1n) === 0n) { d >>= 1n; s++; }
  for (const base of [2n, 325n, 9_375n, 28_178n, 450_775n, 9_780_504n, 1_795_265_022n]) {
    if (base % number === 0n) continue;
    let x = modularPower(base, d, number);
    if (x === 1n || x === number - 1n) continue;
    let witness = true;
    for (let round = 1; round < s; round++) {
      x = x * x % number;
      if (x === number - 1n) { witness = false; break; }
    }
    if (witness) return false;
  }
  return true;
}

function matrix(value, label, maxSize = 50) {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxSize || !Array.isArray(value[0]) || value[0].length < 1 || value[0].length > maxSize) throw new Error(`${label} must be a non-empty matrix of at most ${maxSize} rows and columns.`);
  const width = value[0].length;
  if (value.some(row => !Array.isArray(row) || row.length !== width || row.some(item => typeof item !== "number" || !Number.isFinite(item) || Math.abs(item) > 1e12))) throw new Error(`${label} must be rectangular and contain finite numbers within ±1 trillion.`);
  return value;
}

function determinant(matrixValue) {
  const working = matrixValue.map(row => [...row]);
  let result = 1;
  let sign = 1;
  for (let column = 0; column < working.length; column++) {
    let pivot = column;
    for (let row = column + 1; row < working.length; row++) if (Math.abs(working[row][column]) > Math.abs(working[pivot][column])) pivot = row;
    if (Math.abs(working[pivot][column]) < Number.EPSILON) return 0;
    if (pivot !== column) { [working[pivot], working[column]] = [working[column], working[pivot]]; sign *= -1; }
    const pivotValue = working[column][column];
    result *= pivotValue;
    for (let row = column + 1; row < working.length; row++) {
      const factor = working[row][column] / pivotValue;
      for (let current = column + 1; current < working.length; current++) working[row][current] -= factor * working[column][current];
    }
  }
  return result * sign;
}

const handlers = {
  word_frequency_count(args) {
    const source = requireString(args.text, "Text", 20_000);
    const caseSensitive = args.caseSensitive === true;
    if (args.caseSensitive !== undefined && typeof args.caseSensitive !== "boolean") throw new Error("caseSensitive must be a boolean.");
    const topN = args.topN === undefined ? 20 : requireInteger(args.topN, "topN", 1, 50);
    const words = source.normalize("NFKC").match(/[\p{L}\p{N}]+(?:[’'\-][\p{L}\p{N}]+)*/gu) || [];
    const counts = new Map();
    for (const word of words) {
      const key = caseSensitive ? word : word.toLocaleLowerCase("und");
      const existing = counts.get(key);
      if (existing) existing.count++;
      else counts.set(key, { word: key, count: 1 });
    }
    const frequencies = [...counts.values()].sort((a, b) => b.count - a.count || a.word.localeCompare(b.word)).slice(0, topN);
    return { ok: true, totalWords: words.length, uniqueWords: counts.size, frequencies: frequencies.map(item => ({ ...item, percentage: words.length ? Number((item.count / words.length * 100).toFixed(2)) : 0 })) };
  },
  text_case_convert(args) {
    const source = requireString(args.text, "Text", MAX_TEXT_CHARS, { empty: true });
    const style = requireEnum(args.style, "style", ["upper", "lower", "title", "sentence", "camel", "pascal", "snake", "kebab"]);
    const words = source.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) || [];
    let output;
    if (style === "upper") output = source.toLocaleUpperCase("und");
    else if (style === "lower") output = source.toLocaleLowerCase("und");
    else if (style === "title") output = source.toLocaleLowerCase("und").replace(/(^|[^\p{L}\p{N}])([\p{L}])/gu, (_match, before, letter) => `${before}${letter.toLocaleUpperCase("und")}`);
    else if (style === "sentence") output = source.toLocaleLowerCase("und").replace(/(^|[.!?]\s+)([\p{L}])/gu, (_match, before, letter) => `${before}${letter.toLocaleUpperCase("und")}`);
    else {
      const lowerWords = words.map(word => word.toLocaleLowerCase("und"));
      const capitalized = lowerWords.map(word => word ? word[0].toLocaleUpperCase("und") + word.slice(1) : "");
      if (style === "snake") output = lowerWords.join("_");
      else if (style === "kebab") output = lowerWords.join("-");
      else if (style === "pascal") output = capitalized.join("");
      else output = lowerWords.length ? lowerWords[0] + capitalized.slice(1).join("") : "";
    }
    return { ok: true, style, text: output };
  },
  reverse_text(args) {
    const source = requireString(args.text, "Text", MAX_TEXT_CHARS, { empty: true });
    const mode = requireEnum(args.mode, "mode", ["characters", "words", "lines"]);
    let text;
    if (mode === "words") text = source.trim().split(/\s+/).filter(Boolean).reverse().join(" ");
    else if (mode === "lines") text = source.split(/\r\n?|\n/).reverse().join("\n");
    else {
      const graphemes = typeof Intl.Segmenter === "function"
        ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(source)].map(item => item.segment)
        : Array.from(source);
      text = graphemes.reverse().join("");
    }
    return { ok: true, mode, text };
  },
  palindrome_check(args) {
    const source = requireString(args.text, "Text", MAX_TEXT_CHARS);
    for (const key of ["ignoreCase", "ignorePunctuation"]) if (args[key] !== undefined && typeof args[key] !== "boolean") throw new Error(`${key} must be a boolean.`);
    const ignoreCase = args.ignoreCase !== false;
    const ignorePunctuation = args.ignorePunctuation !== false;
    let normalized = source.normalize("NFKC");
    if (ignorePunctuation) normalized = normalized.replace(/[^\p{L}\p{N}]/gu, "");
    if (ignoreCase) normalized = normalized.toLocaleLowerCase("und");
    if (!normalized) throw new Error("Text must contain a letter or number after normalization.");
    const units = [...normalized];
    const isPalindrome = units.every((value, index) => value === units[units.length - 1 - index]);
    return { ok: true, isPalindrome, normalized };
  },
  string_similarity(args) {
    const left = requireString(args.textA, "textA", 2_000, { empty: true });
    const right = requireString(args.textB, "textB", 2_000, { empty: true });
    const a = Array.from(left.normalize("NFKC"));
    const b = Array.from(right.normalize("NFKC"));
    if (a.length > 2_000 || b.length > 2_000) throw new Error("Normalized strings must each contain at most 2,000 code points.");
    let previous = Array.from({ length: b.length + 1 }, (_unused, index) => index);
    for (let i = 1; i <= a.length; i++) {
      const current = new Array(b.length + 1);
      current[0] = i;
      for (let j = 1; j <= b.length; j++) current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
    const distance = previous[b.length];
    const longest = Math.max(a.length, b.length);
    const similarity = longest ? 1 - distance / longest : 1;
    return { ok: true, algorithm: "Levenshtein", distance, similarity: Number(similarity.toFixed(6)), similarityPercent: Number((similarity * 100).toFixed(2)) };
  },
  text_wrap(args) {
    const source = requireString(args.text, "Text", MAX_TEXT_CHARS, { empty: true });
    const width = requireInteger(args.width, "width", 10, 240);
    if (args.breakLongWords !== undefined && typeof args.breakLongWords !== "boolean") throw new Error("breakLongWords must be a boolean.");
    const breakLongWords = args.breakLongWords !== false;
    const splitWord = word => {
      const chars = Array.from(word);
      if (!breakLongWords || chars.length <= width) return [word];
      const pieces = [];
      for (let index = 0; index < chars.length; index += width) pieces.push(chars.slice(index, index + width).join(""));
      return pieces;
    };
    const lines = source.replace(/\r\n?/g, "\n").split("\n").flatMap(paragraph => {
      if (!paragraph.trim()) return [""];
      const words = paragraph.trim().split(/\s+/).flatMap(splitWord);
      const wrapped = [];
      let current = "";
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (Array.from(candidate).length > width && current) { wrapped.push(current); current = word; }
        else current = candidate;
      }
      if (current) wrapped.push(current);
      return wrapped;
    });
    return { ok: true, width, text: lines.join("\n") };
  },
  strip_html_tags(args) {
    const source = requireString(args.html, "HTML", MAX_TEXT_CHARS, { empty: true });
    const text = source.replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<[^>]*>/g, " ");
    const decoded = htmlDecode(text).replace(/[\t\f\v ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    return { ok: true, text: decoded };
  },
  json_flatten(args) {
    const value = parseJson(args.json);
    const envelope = flattenJson(value);
    const serialized = JSON.stringify(envelope);
    if (serialized.length > MAX_RESULT_CHARS) throw new Error("Flattened JSON output exceeds the supported size.");
    return { ok: true, envelope, flattened: serialized };
  },
  json_unflatten(args) {
    const source = requireString(args.flattened, "flattened JSON", MAX_RESULT_CHARS);
    const envelope = parseJson(source, "Flattened JSON");
    const value = unflattenJson(envelope);
    const json = JSON.stringify(value, null, 2);
    if (json.length > MAX_RESULT_CHARS) throw new Error("Unflattened JSON output exceeds the supported size.");
    return { ok: true, value, json };
  },
  async yaml_to_json(args) {
    const source = requireString(args.yaml, "YAML", MAX_TEXT_CHARS);
    let module;
    try { module = await import("js-yaml"); } catch { throw new Error("The bounded YAML parser is unavailable."); }
    const yaml = module.default || module;
    let value;
    try { value = yaml.load(source, { schema: yaml.JSON_SCHEMA, maxAliasCount: 50, json: false }); }
    catch { throw new Error("YAML is invalid, unsafe, or contains more than one document."); }
    if (value === undefined) throw new Error("YAML must contain one JSON-compatible value.");
    validateJsonTree(value);
    const json = JSON.stringify(value, null, 2);
    if (json.length > MAX_RESULT_CHARS) throw new Error("Converted JSON exceeds the supported output size.");
    return { ok: true, value, json };
  },
  async json_to_yaml(args) {
    const value = parseJson(args.json, "JSON");
    let module;
    try { module = await import("js-yaml"); } catch { throw new Error("The bounded YAML writer is unavailable."); }
    const yaml = module.default || module;
    let source;
    try { source = yaml.dump(value, { schema: yaml.JSON_SCHEMA, noRefs: true, lineWidth: 100, sortKeys: false }); }
    catch { throw new Error("JSON could not be represented by the safe YAML writer."); }
    if (source.length > MAX_RESULT_CHARS) throw new Error("Converted YAML exceeds the supported output size.");
    return { ok: true, yaml: source };
  },
  csv_summarize(args) {
    const source = requireString(args.csv, "CSV", MAX_TEXT_CHARS);
    const delimiter = args.delimiter === undefined ? "," : requireEnum(args.delimiter, "delimiter", [",", ";", "|", "\\t"]);
    const { headers, rows } = makeCsvRows(source.replace(/^\uFEFF/, ""), delimiter);
    const columns = headers.map((name, index) => {
      const values = rows.map(row => row[index]);
      const nonEmpty = values.filter(value => value.trim() !== "");
      const missing = values.length - nonEmpty.length;
      const numericValues = nonEmpty.map(value => Number(value));
      const numeric = nonEmpty.length > 0 && numericValues.every(Number.isFinite);
      if (numeric) {
        const sorted = [...numericValues].sort(compareNumeric);
        const mean = numericValues.reduce((sum, value) => sum + value, 0) / numericValues.length;
        return { name, nonEmpty: nonEmpty.length, missing, kind: "numeric", min: sorted[0], max: sorted.at(-1), mean, median: median(sorted) };
      }
      const categories = new Map();
      for (const value of nonEmpty) categories.set(value, (categories.get(value) || 0) + 1);
      return { name, nonEmpty: nonEmpty.length, missing, kind: "categorical", distinct: categories.size, topValues: [...categories.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([value, count]) => ({ value: value.slice(0, 240), count })) };
    });
    return { ok: true, dataRows: rows.length, columnCount: headers.length, columns, note: "Summary uses only supplied cell values; numeric values are parsed as finite JavaScript numbers." };
  },
  number_to_words(args) {
    const number = requireInteger(args.number, "number", -999_999_999_999, 999_999_999_999);
    const words = number < 0 ? `minus ${formatIntegerWords(Math.abs(number))}` : formatIntegerWords(number);
    return { ok: true, number, words };
  },
  words_to_number(args) {
    const words = requireString(args.words, "words", 240);
    const number = wordsToInteger(words);
    return { ok: true, words, number };
  },
  roman_numeral_convert(args) {
    const operation = requireEnum(args.operation, "operation", ["to_roman", "to_number"]);
    const value = requireString(args.value, "value", 32).trim();
    if (operation === "to_roman") {
      if (!/^\d+$/.test(value)) throw new Error("to_roman expects decimal integer text from 1 through 3,999.");
      const number = Number(value);
      if (!Number.isSafeInteger(number) || number < 1 || number > 3_999) throw new Error("Roman numeral conversion supports integers from 1 through 3,999.");
      return { ok: true, number, roman: toRoman(number) };
    }
    const number = parseRoman(value);
    return { ok: true, roman: value.toUpperCase(), number };
  },
  ascii_art_text(args) {
    const source = requireString(args.text, "Text", 24).toUpperCase();
    const fill = args.fill === undefined ? "#" : requireEnum(args.fill, "fill", ["#", "*", "@", "+"]);
    if ([...source].some(character => !Object.hasOwn(ASCII_FONT, character) && character !== " ")) throw new Error("ASCII art supports A-Z, digits, spaces, and ! ? . - only.");
    const rows = Array.from({ length: 5 }, (_unused, row) => [...source].map(character => character === " " ? "   " : ASCII_FONT[character][row].replaceAll("1", fill).replaceAll("0", " ")).join(" ").trimEnd());
    return { ok: true, rows, text: rows.join("\n") };
  },
  regex_generate_from_examples(args) {
    if (!Array.isArray(args.positiveExamples) || args.positiveExamples.length < 1 || args.positiveExamples.length > 20) throw new Error("positiveExamples must contain 1-20 strings.");
    const positives = args.positiveExamples.map(value => requireString(value, "Positive example", 200, { empty: true }));
    const negatives = requireStringArray(args.negativeExamples, "negativeExamples", { max: 20, itemLength: 200 });
    if (args.caseInsensitive !== undefined && typeof args.caseInsensitive !== "boolean") throw new Error("caseInsensitive must be a boolean.");
    const caseInsensitive = args.caseInsensitive === true;
    const compare = positives.map(value => caseInsensitive ? value.toLocaleLowerCase("und") : value);
    const arrays = compare.map(value => Array.from(value));
    let prefixLength = 0;
    while (arrays.every(value => value[prefixLength] !== undefined && value[prefixLength] === arrays[0][prefixLength])) prefixLength++;
    let suffixLength = 0;
    while (arrays.every(value => value.length - suffixLength - 1 >= prefixLength && value[value.length - suffixLength - 1] === arrays[0][arrays[0].length - suffixLength - 1])) suffixLength++;
    const prefix = arrays[0].slice(0, prefixLength).join("");
    const suffix = suffixLength ? arrays[0].slice(-suffixLength).join("") : "";
    const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const source = `^${escape(prefix)}[\\s\\S]*${escape(suffix)}$`;
    const flags = caseInsensitive ? "i" : "";
    let pattern;
    try { pattern = new RegExp(source, flags); } catch { throw new Error("Examples could not produce a valid regular expression."); }
    const matchesAllPositive = positives.every(value => pattern.test(value));
    const matchesNoNegative = negatives.every(value => !pattern.test(value));
    const warning = !prefix && !suffix
      ? "Examples share no literal boundary; this broad heuristic may match unrelated strings."
      : !matchesNoNegative
        ? "The heuristic also matches at least one negative example; it is not a safe classifier."
        : "Heuristic only: test and refine this pattern against representative real data; no generalization is guaranteed.";
    return { ok: true, pattern: `/${source}/${flags}`, source, flags, matchesAllPositive, matchesNoNegative, warning, heuristic: true };
  },
  text_redact(args) {
    let output = requireString(args.text, "Text", MAX_TEXT_CHARS, { empty: true });
    const patterns = requireStringArray(args.patterns, "patterns", { max: 4, itemLength: 30 });
    for (const pattern of patterns) requireEnum(pattern, "pattern", ["email", "phone", "ipv4", "credit_card"]);
    const customTerms = requireStringArray(args.customTerms, "customTerms", { max: 20, itemLength: 200 });
    if (!patterns.length && !customTerms.length) throw new Error("Select at least one built-in pattern or provide a literal term to redact.");
    const mask = args.mask === undefined ? "[REDACTED]" : requireString(args.mask, "mask", 40);
    if (args.caseSensitive !== undefined && typeof args.caseSensitive !== "boolean") throw new Error("caseSensitive must be a boolean.");
    const caseSensitive = args.caseSensitive === true;
    const counts = {};
    const replaceCounted = (label, regex, accept = () => true) => {
      let count = 0;
      output = output.replace(regex, match => {
        if (!accept(match)) return match;
        count++;
        return mask;
      });
      if (count) counts[label] = count;
    };
    for (const pattern of patterns) {
      if (pattern === "email") replaceCounted(pattern, /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi);
      else if (pattern === "phone") replaceCounted(pattern, /\b\+?\d(?:[\d .()-]{5,}\d)\b/g, match => (match.match(/\d/g) || []).length >= 7 && (match.match(/\d/g) || []).length <= 15);
      else if (pattern === "ipv4") replaceCounted(pattern, /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, match => match.split(".").every(part => Number(part) <= 255));
      else replaceCounted(pattern, /\b(?:\d[ -]?){13,19}\b/g, match => {
        const digits = match.replace(/\D/g, "");
        if (digits.length < 13 || digits.length > 19) return false;
        let sum = 0, double = false;
        for (let index = digits.length - 1; index >= 0; index--) {
          let digit = Number(digits[index]);
          if (double) { digit *= 2; if (digit > 9) digit -= 9; }
          sum += digit; double = !double;
        }
        return sum % 10 === 0;
      });
    }
    const sortedTerms = [...new Set(customTerms)].sort((a, b) => b.length - a.length);
    for (const term of sortedTerms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      replaceCounted(`custom:${term.slice(0, 60)}`, new RegExp(escaped, caseSensitive ? "g" : "gi"));
    }
    return { ok: true, text: output, redactionCounts: counts, note: "Pattern-based redaction can miss sensitive data and is not a guarantee of anonymization." };
  },
  statistics_summary(args) {
    if (!Array.isArray(args.values) || args.values.length < 1 || args.values.length > 10_000) throw new Error("values must contain 1-10,000 finite numbers.");
    const values = args.values.map(value => requireFiniteNumber(value, "Each value"));
    const sorted = [...values].sort(compareNumeric);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const modes = [];
    const counts = new Map();
    for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
    const maxFrequency = Math.max(...counts.values());
    if (maxFrequency > 1) for (const [value, count] of counts) if (count === maxFrequency) modes.push(value);
    const populationVariance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
    const sampleVariance = values.length > 1 ? populationVariance * values.length / (values.length - 1) : null;
    return {
      ok: true, count: values.length, mean, median: median(sorted), modes, min: sorted[0], max: sorted.at(-1),
      quartiles: { q1: quantile(sorted, 0.25), q3: quantile(sorted, 0.75), method: "linear interpolation on sorted values" },
      populationVariance, populationStandardDeviation: Math.sqrt(populationVariance),
      sampleVariance, sampleStandardDeviation: sampleVariance === null ? null : Math.sqrt(sampleVariance),
    };
  },
  matrix_operations(args) {
    const operation = requireEnum(args.operation, "operation", ["add", "subtract", "multiply", "transpose", "determinant"]);
    const left = matrix(args.matrixA, "matrixA", operation === "determinant" ? 10 : 50);
    if (operation === "transpose") return { ok: true, operation, matrix: left[0].map((_unused, column) => left.map(row => row[column])) };
    if (operation === "determinant") {
      if (left.length !== left[0].length) throw new Error("Determinant requires a square matrix.");
      return { ok: true, operation, value: determinant(left) };
    }
    const right = matrix(args.matrixB, "matrixB");
    if (operation === "add" || operation === "subtract") {
      if (left.length !== right.length || left[0].length !== right[0].length) throw new Error("Addition and subtraction require matrices with identical dimensions.");
      const matrixResult = left.map((row, rowIndex) => row.map((value, columnIndex) => operation === "add" ? value + right[rowIndex][columnIndex] : value - right[rowIndex][columnIndex]));
      return { ok: true, operation, matrix: matrixResult };
    }
    if (left[0].length !== right.length) throw new Error("Matrix multiplication requires matrixA column count to equal matrixB row count.");
    const product = Array.from({ length: left.length }, (_unused, row) => Array.from({ length: right[0].length }, (_empty, column) => {
      let value = 0;
      for (let index = 0; index < right.length; index++) value += left[row][index] * right[index][column];
      return value;
    }));
    return { ok: true, operation, matrix: product };
  },
  prime_check(args) {
    const number = requireInteger(args.number, "number", -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    return { ok: true, number, prime: isPrimeBigInt(BigInt(number)) };
  },
  prime_factorize(args) {
    const number = requireInteger(args.number, "number", 2, 1_000_000_000_000);
    let remaining = BigInt(number);
    const factors = [];
    for (let divisor = 2n; divisor * divisor <= remaining; divisor = divisor === 2n ? 3n : divisor + 2n) {
      if (remaining % divisor !== 0n) continue;
      let exponent = 0;
      do { remaining /= divisor; exponent++; } while (remaining % divisor === 0n);
      factors.push({ prime: Number(divisor), exponent });
    }
    if (remaining > 1n) factors.push({ prime: Number(remaining), exponent: 1 });
    return { ok: true, number, factors };
  },
  gcd_lcm(args) {
    if (!Array.isArray(args.values) || args.values.length < 2 || args.values.length > 20) throw new Error("values must contain 2-20 safe integers.");
    const values = args.values.map(value => requireInteger(value, "Each value", -1_000_000_000_000, 1_000_000_000_000)).map(BigInt);
    let gcd = values[0], lcm = values[0];
    for (const value of values.slice(1)) { gcd = gcdBigInt(gcd, value); lcm = lcmBigInt(lcm, value); }
    return { ok: true, gcd: String(gcd < 0n ? -gcd : gcd), lcm: String(lcm < 0n ? -lcm : lcm) };
  },
  bmi_calculate(args) {
    const weightKg = requireFiniteNumber(args.weightKg, "weightKg", 2, 500);
    const heightCm = requireFiniteNumber(args.heightCm, "heightCm", 40, 250);
    const bmi = weightKg / ((heightCm / 100) ** 2);
    const category = bmi < 18.5 ? "underweight" : bmi < 25 ? "healthy-weight range" : bmi < 30 ? "overweight range" : "obesity range";
    return { ok: true, bmi: Number(bmi.toFixed(1)), category, disclaimer: "General adult screening estimate only; not medical advice and not appropriate for every person." };
  },
  json_diff(args) {
    const before = parseJson(args.before, "Original JSON");
    const after = parseJson(args.after, "Revised JSON");
    return jsonDiff(before, after);
  },
  http_status_explain(args) {
    const status = requireInteger(args.status, "status", 100, 599);
    const [category, description] = STATUS_DESCRIPTIONS[status] || [status < 200 ? "Informational" : status < 300 ? "Success" : status < 400 ? "Redirection" : status < 500 ? "Client error" : "Server error", "No exact built-in description is available for this code; consult the relevant protocol documentation."];
    return { ok: true, status, category, description };
  },
  semver_compare(args) {
    const left = parseSemver(args.versionA);
    const right = parseSemver(args.versionB);
    const comparison = compareSemver(left, right);
    return { ok: true, comparison, relation: comparison < 0 ? "less_than" : comparison > 0 ? "greater_than" : "equal_precedence", buildMetadataAffectsPrecedence: false };
  },
  semver_bump(args) {
    const version = parseSemver(args.version);
    const part = requireEnum(args.part, "part", ["major", "minor", "patch"]);
    if (part === "major") { version.core[0]++; version.core[1] = 0n; version.core[2] = 0n; }
    else if (part === "minor") { version.core[1]++; version.core[2] = 0n; }
    else version.core[2]++;
    const nextVersion = `${version.prefix}${version.core.map(String).join(".")}`;
    return { ok: true, previousVersion: args.version.trim(), part, version: nextVersion, prereleaseAndBuildMetadataCleared: true };
  },
  env_var_name_validate(args) {
    const name = requireString(args.name, "name", 128);
    const valid = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
    return { ok: true, name, valid, rule: "ASCII letter or underscore, followed by ASCII letters, digits, or underscores." };
  },
  sql_query_format(args) {
    const sql = requireString(args.sql, "SQL", MAX_TEXT_CHARS);
    const formatted = formatSql(sql);
    if (formatted.length > MAX_RESULT_CHARS) throw new Error("Formatted SQL exceeds the supported output size.");
    return { ok: true, sql: formatted, note: "Best-effort formatting only; the statement was not parsed for dialect correctness or executed." };
  },
  lorem_ipsum_code(args) {
    const language = requireEnum(args.language, "language", ["javascript", "python", "lua", "sql", "html", "css", "shell"]);
    const lines = requireInteger(args.lines, "lines", 1, 20);
    const text = "Lorem ipsum dolor sit amet, consectetur adipiscing elit.";
    const output = Array.from({ length: lines }, (_unused, index) => {
      const note = `Placeholder ${index + 1}: ${text}`;
      if (language === "html") return `<!-- ${note} -->`;
      if (language === "css") return `/* ${note} */`;
      if (language === "sql" || language === "lua") return `-- ${note}`;
      if (language === "javascript") return `// ${note}`;
      return `# ${note}`;
    }).join("\n");
    return { ok: true, language, lines, codeComments: output, note: "Placeholder comments only; not executable implementation code." };
  },
  markdown_lint(args) {
    const markdown = requireString(args.markdown, "Markdown", MAX_TEXT_CHARS, { empty: true });
    return markdownLint(markdown);
  },
  meeting_agenda_generate(args) {
    const title = requireString(args.title, "title", 160);
    const goal = requireString(args.goal, "goal", 500);
    const durationMinutes = requireInteger(args.durationMinutes, "durationMinutes", 1, 480);
    const topics = requireStringArray(args.topics, "topics", { min: 1, max: 20, itemLength: 240 });
    const base = Math.floor(durationMinutes / topics.length);
    const extra = durationMinutes % topics.length;
    let elapsed = 0;
    const agenda = topics.map((topic, index) => {
      const minutes = base + (index < extra ? 1 : 0);
      const item = { topic, minutes, startMinute: elapsed, endMinute: elapsed + minutes };
      elapsed += minutes;
      return item;
    });
    return { ok: true, title, goal, durationMinutes, agenda, note: "Agenda contains only the supplied topics; time slices are evenly distributed." };
  },
  swot_analysis_draft(args) {
    const context = requireString(args.context, "context", 2_000);
    const sections = {};
    for (const key of ["strengths", "weaknesses", "opportunities", "threats"]) sections[key] = requireStringArray(args[key], key, { max: 20, itemLength: 240 });
    return { ok: true, context, ...sections, note: "Organized only from supplied information; no independent research or verification was performed." };
  },
  pricing_tier_compare(args) {
    if (!Array.isArray(args.tiers) || args.tiers.length < 2 || args.tiers.length > 10) throw new Error("tiers must contain 2-10 user-supplied tier records.");
    const tiers = args.tiers.map((tier, index) => {
      if (!isPlainJsonObject(tier)) throw new Error(`Tier ${index + 1} must be an object.`);
      const name = requireString(tier.name, "Tier name", 100);
      const price = requireFiniteNumber(tier.price, "Tier price", 0, 1_000_000_000);
      const currency = requireString(tier.currency, "Currency", 12).trim();
      const billingPeriod = requireEnum(tier.billingPeriod, "billingPeriod", ["month", "year", "one_time", "other"]);
      const features = requireStringArray(tier.features, "features", { max: 30, itemLength: 240 });
      return { name, price, currency, billingPeriod, features };
    });
    const sameBasis = new Set(tiers.map(tier => `${tier.currency.toUpperCase()}\u0000${tier.billingPeriod}`)).size === 1;
    const lowestListedPrice = sameBasis ? Math.min(...tiers.map(tier => tier.price)) : null;
    return { ok: true, tiers, comparableOnListedPrice: sameBasis, lowestListedPrice, note: "Comparison uses only the values supplied; features, taxes, discounts, and hidden fees were not independently verified." };
  },
  project_timeline_draft(args) {
    if (!Array.isArray(args.tasks) || args.tasks.length < 1 || args.tasks.length > 50) throw new Error("tasks must contain 1-50 user-supplied task records.");
    const tasks = args.tasks.map((task, index) => {
      if (!isPlainJsonObject(task)) throw new Error(`Task ${index + 1} must be an object.`);
      return { name: requireString(task.name, "Task name", 160), durationDays: requireInteger(task.durationDays, "durationDays", 1, 3_650) };
    });
    const startDate = optionalString(args, "startDate", "startDate", 10);
    let startTimestamp = null;
    if (startDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error("startDate must use YYYY-MM-DD.");
      startTimestamp = Date.parse(`${startDate}T00:00:00.000Z`);
      if (!Number.isFinite(startTimestamp) || new Date(startTimestamp).toISOString().slice(0, 10) !== startDate) throw new Error("startDate must be a valid calendar date.");
    }
    let offset = 0;
    const timeline = tasks.map(task => {
      const startDay = offset + 1;
      const endDay = offset + task.durationDays;
      const item = { ...task, startDay, endDay };
      if (startTimestamp !== null) {
        item.startDate = new Date(startTimestamp + offset * 86_400_000).toISOString().slice(0, 10);
        item.endDate = new Date(startTimestamp + (endDay - 1) * 86_400_000).toISOString().slice(0, 10);
      }
      offset += task.durationDays;
      return item;
    });
    return { ok: true, timeline, totalDurationDays: offset, schedule: "Sequential in the supplied order; no dependencies or non-working days were inferred." };
  },
  email_subject_line_suggest(args) {
    const keyMessage = requireString(args.keyMessage, "keyMessage", 240).trim();
    const audience = optionalString(args, "audience", "audience", 120).trim();
    const tone = args.tone === undefined ? "neutral" : requireEnum(args.tone, "tone", ["neutral", "friendly", "formal", "urgent"]);
    const prefixes = tone === "urgent" ? ["Action required", "Important update", "Next steps"]
      : tone === "formal" ? ["Regarding", "Information about", "Follow-up on"]
        : tone === "friendly" ? ["A quick note about", "An update on", "Let's discuss"]
          : ["Update", "Next steps", "A note about"];
    const subjects = [keyMessage, ...prefixes.map(prefix => `${prefix}: ${keyMessage}`)];
    if (audience) subjects.push(`${audience}: ${keyMessage}`);
    return { ok: true, tone, subjects: [...new Set(subjects)].slice(0, 5), note: "Variants use only the supplied key message and audience; verify tone and facts before sending." };
  },
  risk_register_draft(args) {
    if (!Array.isArray(args.risks) || args.risks.length < 1 || args.risks.length > 50) throw new Error("risks must contain 1-50 user-supplied records.");
    const risks = args.risks.map((risk, index) => {
      if (!isPlainJsonObject(risk)) throw new Error(`Risk ${index + 1} must be an object.`);
      return {
        name: requireString(risk.name, "Risk name", 240),
        likelihood: requireInteger(risk.likelihood, "likelihood", 1, 5),
        impact: requireInteger(risk.impact, "impact", 1, 5),
        mitigation: optionalString(risk, "mitigation", "mitigation", 500),
        ...(risk.owner !== undefined ? { owner: optionalString(risk, "owner", "owner", 120) } : {}),
      };
    }).map(risk => ({ ...risk, score: risk.likelihood * risk.impact })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return { ok: true, risks, scale: "Scores are likelihood × impact on the supplied 1-5 scales; not an independently assessed risk rating." };
  },
  okr_draft_assist(args) {
    const objective = requireString(args.objective, "objective", 500);
    const keyResults = requireStringArray(args.keyResults, "keyResults", { min: 1, max: 10, itemLength: 300 });
    const owner = optionalString(args, "owner", "owner", 120);
    const timeframe = optionalString(args, "timeframe", "timeframe", 120);
    return { ok: true, objective, keyResults, owner: owner || "Not supplied", timeframe: timeframe || "Not supplied", note: "No targets, baselines, owners, or dates were invented." };
  },
  customer_persona_draft(args) {
    const evidence = requireString(args.evidence, "evidence", 4_000);
    const personaName = optionalString(args, "personaName", "personaName", 120);
    const goals = requireStringArray(args.goals, "goals", { max: 20, itemLength: 240 });
    const painPoints = requireStringArray(args.painPoints, "painPoints", { max: 20, itemLength: 240 });
    const behaviors = requireStringArray(args.behaviors, "behaviors", { max: 20, itemLength: 240 });
    const constraints = requireStringArray(args.constraints, "constraints", { max: 20, itemLength: 240 });
    return { ok: true, personaName: personaName || "Not supplied", evidence, goals, painPoints, behaviors, constraints, note: "Draft reflects only the supplied evidence; missing demographics and market claims were not inferred." };
  },
  elevator_pitch_draft(args) {
    const product = requireString(args.product, "product", 120).trim();
    const audience = requireString(args.audience, "audience", 240).trim();
    const problem = requireString(args.problem, "problem", 400).trim();
    const solution = requireString(args.solution, "solution", 400).trim();
    const differentiator = requireString(args.differentiator, "differentiator", 400).trim();
    const proofPoint = optionalString(args, "proofPoint", "proofPoint", 400).trim();
    const pitch = `For ${audience}, ${product} addresses ${problem}. It provides ${solution}. Its user-supplied differentiator is ${differentiator}.${proofPoint ? ` Supplied evidence: ${proofPoint}.` : ""}`;
    return { ok: true, pitch, note: "Draft assembled only from user-supplied statements; no claims were independently verified." };
  },
  competitive_feature_matrix(args) {
    if (!Array.isArray(args.products) || args.products.length < 2 || args.products.length > 10) throw new Error("products must contain 2-10 user-supplied products.");
    const products = args.products.map((product, index) => {
      if (!isPlainJsonObject(product)) throw new Error(`Product ${index + 1} must be an object.`);
      const name = requireString(product.name, "Product name", 120);
      if (!Array.isArray(product.features) || product.features.length > 50) throw new Error("Each product must have at most 50 supplied feature entries.");
      const features = product.features.map(item => {
        if (!isPlainJsonObject(item)) throw new Error("Each feature entry must be an object.");
        return { feature: requireString(item.feature, "Feature", 160), status: requireEnum(item.status, "Feature status", ["yes", "no", "partial", "unknown"]) };
      });
      return { name, features };
    });
    const featureNames = [...new Set(products.flatMap(product => product.features.map(item => item.feature)))];
    const matrix = featureNames.map(feature => ({ feature, products: products.map(product => ({ name: product.name, status: product.features.find(item => item.feature === feature)?.status || "not supplied" })) }));
    return { ok: true, products: products.map(({ name }) => name), featureMatrix: matrix, note: "Feature statuses come only from the user-supplied data; no market research or verification was performed." };
  },
  date_add_calendar_days(args) {
    const startDate = parseUtilityCalendarDate(args.date, "date");
    const days = requireInteger(args.days, "days", -365_000, 365_000);
    const resultDate = new Date(startDate.getTime());
    resultDate.setUTCDate(resultDate.getUTCDate() + days);
    if (!Number.isFinite(resultDate.getTime()) || resultDate.getUTCFullYear() < 1 || resultDate.getUTCFullYear() > 9_999) throw new Error("The resulting date is outside years 0001-9999.");
    return { ok: true, startDate: startDate.toISOString().slice(0, 10), daysAdded: days, resultDate: resultDate.toISOString().slice(0, 10), timezone: "UTC" };
  },
  date_calendar_info(args) {
    const date = parseUtilityCalendarDate(args.date, "date");
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    const yearStart = new Date(0);
    yearStart.setUTCHours(0, 0, 0, 0);
    yearStart.setUTCFullYear(year, 0, 1);
    const monthEnd = new Date(0);
    monthEnd.setUTCHours(0, 0, 0, 0);
    monthEnd.setUTCFullYear(year, month + 1, 0);
    const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return { ok: true, date: date.toISOString().slice(0, 10), weekday: weekdays[date.getUTCDay()], dayOfYear: Math.floor((date.getTime() - yearStart.getTime()) / 86_400_000) + 1, daysInMonth: monthEnd.getUTCDate(), leapYear, timezone: "UTC" };
  },
  duration_format(args) {
    const milliseconds = requireInteger(args.milliseconds, "milliseconds", 0, Number.MAX_SAFE_INTEGER);
    let remaining = milliseconds;
    const days = Math.floor(remaining / 86_400_000); remaining %= 86_400_000;
    const hours = Math.floor(remaining / 3_600_000); remaining %= 3_600_000;
    const minutes = Math.floor(remaining / 60_000); remaining %= 60_000;
    const seconds = Math.floor(remaining / 1_000); remaining %= 1_000;
    const components = { days, hours, minutes, seconds, milliseconds: remaining };
    const parts = [[days, "day"], [hours, "hour"], [minutes, "minute"], [seconds, "second"], [remaining, "millisecond"]]
      .filter(([value]) => value !== 0).map(([value, unit]) => `${value} ${unit}${value === 1 ? "" : "s"}`);
    return { ok: true, inputMilliseconds: milliseconds, components, formatted: parts.length ? parts.join(", ") : "0 milliseconds" };
  },
  text_extract_emails(args) {
    const text = requireString(args.text, "text", 20_000, { empty: true });
    const unique = args.unique === undefined ? true : args.unique;
    if (typeof unique !== "boolean") throw new Error("unique must be a boolean.");
    const maxResults = args.maxResults === undefined ? 50 : requireInteger(args.maxResults, "maxResults", 1, 100);
    const matches = text.match(/[A-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/giu) || [];
    const candidates = [];
    const seen = new Set();
    for (const address of matches) {
      const key = address.toLowerCase();
      if (!unique || !seen.has(key)) candidates.push(address);
      seen.add(key);
    }
    const addresses = candidates.slice(0, maxResults);
    return { ok: true, addresses, matchedCount: matches.length, returnedCount: addresses.length, truncated: candidates.length > maxResults, note: "Email-like syntax was matched heuristically; addresses and ownership were not validated." };
  },
  url_query_redact(args) {
    const rawUrl = requireString(args.url, "url", 4_000);
    let parsed;
    try { parsed = new URL(rawUrl); } catch { throw new Error("url must be a valid HTTP or HTTPS URL."); }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || !parsed.hostname) throw new Error("url must be HTTP or HTTPS and must not include credentials.");
    const additionalNames = requireStringArray(args.additionalNames, "additionalNames", { min: 0, max: 20, itemLength: 64 });
    const sensitiveNames = new Set(["token", "access_token", "refresh_token", "api_key", "apikey", "key", "secret", "password", "passwd", "auth", "authorization", "signature", "sig", "session", "sessionid", "jwt", "code"]);
    for (const name of additionalNames) sensitiveNames.add(name.trim().toLowerCase());
    const redactedNames = new Set();
    const safeSearch = new URLSearchParams();
    for (const [name, value] of parsed.searchParams) {
      const redact = sensitiveNames.has(name.toLowerCase());
      safeSearch.append(name, redact ? "REDACTED" : value);
      if (redact) redactedNames.add(name);
    }
    parsed.search = safeSearch.toString();
    const removedFragment = Boolean(parsed.hash);
    parsed.hash = "";
    return { ok: true, sanitizedUrl: parsed.toString(), redactedParameterNames: [...redactedNames].slice(0, 50), removedFragment, note: "Common secret-bearing parameter names are redacted; review unknown query names before sharing this URL." };
  },
  json_sort_keys(args) {
    const value = parseJson(args.json, "JSON");
    const indent = args.indent === undefined ? 2 : requireInteger(args.indent, "indent", 0, 8);
    const json = JSON.stringify(sortJsonObjectKeys(value), null, indent);
    if (json.length > MAX_RESULT_CHARS) throw new Error("Sorted JSON output exceeds the supported size.");
    return { ok: true, json, indent, note: "Object keys were sorted recursively; array order and values were preserved." };
  },
};

export async function executeAIUtilityTool(name, args) {
  requireArgs(name, args);
  if (AI_PRODUCTIVITY_TOOL_NAMES.has(name)) return await executeAIProductivityTool(name, args);
  const handler = handlers[name];
  if (typeof handler !== "function") throw new Error("This stateless utility has no executor.");
  const result = await handler(args);
  let serialized;
  try { serialized = JSON.stringify(result); } catch { throw new Error("Utility output could not be serialized safely."); }
  if (!serialized || serialized.length > MAX_RESULT_CHARS) throw new Error("Utility output exceeded the supported size.");
  return result;
}
