const MAX_TEXT_CHARS = 24_000;
const MAX_JSON_CHARS = 50_000;
const MAX_RESULT_CHARS = 80_000;
const MAX_CSV_ROWS = 1_000;

const string = (description, maxLength = MAX_TEXT_CHARS) => ({ type: "string", description, maxLength });
const integer = (description, minimum, maximum) => ({ type: "integer", description, minimum, maximum });
const choice = (description, values) => ({ type: "string", description, enum: values });
const arrayOf = (description, item, minItems = 0, maxItems = 100) => ({ type: "array", description, items: item, minItems, maxItems });
const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const functionTool = (name, description, properties, required = []) => ({
  type: "function",
  function: { name, description, parameters: object(properties, required) },
});
const TEXT = string("User-supplied text, maximum 24,000 characters.");
const JSON_TEXT = string("Valid JSON source, maximum 50,000 characters.", MAX_JSON_CHARS);
const CSV_TEXT = string("CSV with one header row and at most 1,000 data rows, maximum 24,000 characters.");
const JSON_POINTER = string("RFC 6901 JSON Pointer, for example /users/0/name; the empty string selects the root.", 2_000);
const TERM_ARRAY = arrayOf("User-supplied strings, each at most 240 characters.", string("One item, maximum 240 characters.", 240), 1, 100);
const CSV_DELIMITER = choice("CSV delimiter; defaults to comma.", [",", ";", "|", "\\t"]);

export const AI_PRODUCTIVITY_TOOLS = Object.freeze([
  functionTool("text_slugify", "Create a bounded URL-style slug from supplied text. Unicode accents are simplified and unsupported symbols are removed; this does not check whether the slug is unique.", {
    text: string("Text to slugify, maximum 2,000 characters.", 2_000),
    separator: choice("Separator between words; defaults to hyphen.", ["-", "_"]),
    preserveCase: { type: "boolean", description: "Keep the input's letter case; defaults to false." },
  }, ["text"]),
  functionTool("text_normalize_whitespace", "Normalize line endings and whitespace in supplied text using collapse, lines, or paragraphs mode. This is a text transform and does not interpret Markdown or code syntax.", {
    text: TEXT,
    mode: choice("Whitespace normalization mode; defaults to collapse.", ["collapse", "lines", "paragraphs"]),
    trim: { type: "boolean", description: "Trim the start and end; defaults to true." },
  }, ["text"]),
  functionTool("text_sort_lines", "Sort bounded text lines with deterministic locale-neutral comparison. Blank lines are included unless removed separately.", {
    text: TEXT,
    direction: choice("Sort direction; defaults to ascending.", ["ascending", "descending"]),
    caseSensitive: { type: "boolean", description: "Compare case-sensitively; defaults to false." },
    unique: { type: "boolean", description: "Remove duplicate lines after sorting; defaults to false." },
  }, ["text"]),
  functionTool("text_dedupe_lines", "Remove duplicate lines while preserving the first occurrence and original order. Optional trimming and case folding apply only to duplicate comparison; returned lines remain unchanged.", {
    text: TEXT,
    trimForComparison: { type: "boolean", description: "Ignore surrounding whitespace while comparing; defaults to true." },
    caseSensitive: { type: "boolean", description: "Compare letter case; defaults to false." },
  }, ["text"]),
  functionTool("text_extract_unique_terms", "Tokenize supplied text into Unicode letter/number terms and rank them by occurrence. This deterministic lexical count does not infer meaning, remove stop words, or identify named entities.", {
    text: TEXT,
    minimumLength: integer("Minimum token length in Unicode code points; defaults to 1.", 1, 40),
    maxTerms: integer("Maximum ranked terms to return; defaults to 30.", 1, 100),
    caseSensitive: { type: "boolean", description: "Keep capitalization variants separate; defaults to false." },
  }, ["text"]),
  functionTool("text_character_frequency", "Count Unicode code points or grapheme clusters in supplied text. Whitespace is excluded by default; counts are literal and are not language statistics.", {
    text: TEXT,
    unit: choice("Counting unit; defaults to grapheme clusters.", ["grapheme", "code_point"]),
    includeWhitespace: { type: "boolean", description: "Include spaces, tabs, and line breaks; defaults to false." },
    topN: integer("Maximum frequency entries to return; defaults to 50.", 1, 100),
  }, ["text"]),
  functionTool("text_word_count", "Count Unicode letter/number words, code points, grapheme clusters, UTF-8 bytes, and non-empty lines in supplied text. Reading time is a rough estimate at 200 words per minute.", {
    text: TEXT,
  }, ["text"]),
  functionTool("text_sentence_count", "Count sentence-like segments in supplied prose using terminal punctuation; return the count and up to 100 example segments. Abbreviations, initials, decimals, and language-specific sentence rules may be counted imperfectly.", {
    text: TEXT,
  }, ["text"]),
  functionTool("text_truncate", "Truncate supplied text at a code-point or word boundary and append a bounded marker only when truncation occurs. The output is not a summary.", {
    text: TEXT,
    maxUnits: integer("Maximum code points or words to keep; defaults to 500.", 1, 8_000),
    unit: choice("Truncation boundary; defaults to characters.", ["characters", "words"]),
    marker: string("Optional truncation marker, maximum 40 characters; defaults to an ellipsis.", 40),
  }, ["text"]),
  functionTool("text_replace_literal", "Replace a literal text fragment without interpreting it as a regular expression. Search text and replacement are bounded; the result is checked against the output limit.", {
    text: TEXT,
    search: string("Literal text to find, maximum 1,000 characters.", 1_000),
    replacement: string("Replacement text, maximum 2,000 characters.", 2_000),
    caseSensitive: { type: "boolean", description: "Match letter case; defaults to true." },
    replaceAll: { type: "boolean", description: "Replace every match; defaults to true." },
  }, ["text", "search", "replacement"]),
  functionTool("text_line_diff", "Compare two bounded texts line-by-line with a deterministic longest-common-subsequence diff. At most 200 lines per side are accepted; output is a change list, not a semantic code review.", {
    before: string("Original text, maximum 24,000 characters.", 24_000),
    after: string("Revised text, maximum 24,000 characters.", 24_000),
    maxChanges: integer("Maximum changed lines to return; defaults to 100.", 1, 200),
  }, ["before", "after"]),
  functionTool("text_regex_escape", "Escape literal user-supplied text for insertion into a JavaScript regular-expression pattern. The returned fragment is not compiled or executed.", {
    text: string("Literal text to escape, maximum 4,000 characters.", 4_000),
  }, ["text"]),
  functionTool("markdown_toc_generate", "Generate a table of contents from ATX Markdown headings in supplied text. Fenced code blocks are ignored; heading slugs are deterministic and duplicate slugs receive numeric suffixes.", {
    markdown: TEXT,
    minLevel: integer("Shallowest heading level to include; defaults to 1.", 1, 6),
    maxLevel: integer("Deepest heading level to include; defaults to 4.", 1, 6),
  }, ["markdown"]),
  functionTool("markdown_table_format", "Format user-supplied headers and rows as a Markdown table. Pipes and line breaks inside cells are escaped; row widths must match the header.", {
    headers: arrayOf("One to 20 column headings.", string("Header, maximum 120 characters.", 120), 1, 20),
    rows: arrayOf("Up to 100 table rows.", arrayOf("Cell values in this row.", string("Cell text, maximum 500 characters.", 500), 0, 20), 0, 100),
  }, ["headers"]),
  functionTool("markdown_task_list_generate", "Create a Markdown checklist from supplied items. Markdown punctuation in item text is escaped literally; completed item indexes are zero-based and refer to input order, and no tasks are inferred.", {
    items: TERM_ARRAY,
    completedIndexes: arrayOf("Optional zero-based indexes of completed items.", integer("Item index.", 0, 99), 0, 100),
  }, ["items"]),
  functionTool("csv_to_json", "Parse bounded CSV with a unique header row and return an array of string-valued records. Quotes, doubled quotes, and embedded line breaks are supported; no formulas are evaluated.", {
    csv: CSV_TEXT,
    delimiter: CSV_DELIMITER,
  }, ["csv"]),
  functionTool("json_to_csv", "Convert a JSON array of plain objects to bounded CSV. The union of object keys forms the header; nested arrays/objects are JSON-encoded in their cells, and spreadsheet formulas are not executed.", {
    json: JSON_TEXT,
    columns: arrayOf("Optional output column order; omitted keys are ignored.", string("JSON property name.", 200), 0, 50),
  }, ["json"]),
  functionTool("csv_select_columns", "Select named columns from a bounded CSV table while preserving row order. Missing or repeated requested columns are rejected rather than guessed.", {
    csv: CSV_TEXT,
    columns: arrayOf("One to 50 exact header names.", string("Column name.", 200), 1, 50),
    delimiter: CSV_DELIMITER,
  }, ["csv", "columns"]),
  functionTool("csv_filter_rows", "Filter bounded CSV rows by one exact column using literal text or finite-number comparisons. Rows stay in source order; this performs no spreadsheet formula evaluation.", {
    csv: CSV_TEXT,
    column: string("Exact header name to inspect.", 200),
    operator: choice("Filter operation.", ["equals", "not_equals", "contains", "starts_with", "gt", "gte", "lt", "lte", "is_empty", "not_empty"]),
    value: string("Comparison value; required except for is_empty and not_empty.", 500),
    delimiter: CSV_DELIMITER,
  }, ["csv", "column", "operator"]),
  functionTool("csv_transpose", "Transpose a rectangular bounded CSV table, including its header row. The operation is literal and does not infer headers, types, or formulas.", {
    csv: CSV_TEXT,
    delimiter: CSV_DELIMITER,
  }, ["csv"]),
  functionTool("json_pretty_print", "Validate and pretty-print bounded JSON without changing its data values. Depth and node limits prevent oversized or pathologically nested input.", {
    json: JSON_TEXT,
    indentation: integer("Indentation spaces; defaults to 2.", 0, 8),
  }, ["json"]),
  functionTool("json_minify", "Validate and compact bounded JSON without changing its data values. Depth and node limits prevent oversized or pathologically nested input.", {
    json: JSON_TEXT,
  }, ["json"]),
  functionTool("json_schema_infer", "Infer a conservative draft JSON Schema from one JSON value or a sample array. Required fields reflect keys shared by every sampled object; this is a heuristic and not a validated contract.", {
    json: JSON_TEXT,
  }, ["json"]),
  functionTool("json_pointer_get", "Read one value from supplied JSON using an RFC 6901 JSON Pointer. This is a read-only lookup; it does not evaluate expressions or execute code.", {
    json: JSON_TEXT,
    pointer: JSON_POINTER,
  }, ["json", "pointer"]),
  functionTool("json_merge_patch", "Apply RFC 7396 JSON Merge Patch semantics to two supplied JSON values. Arrays replace rather than merge; null patch values remove object properties.", {
    target: JSON_TEXT,
    patch: string("Valid JSON Merge Patch source, maximum 50,000 characters.", MAX_JSON_CHARS),
  }, ["target", "patch"]),
  functionTool("json_array_sort", "Stable-sort a JSON array by one JSON Pointer value. Unsupported or mixed value types are rejected rather than coerced.", {
    json: JSON_TEXT,
    pointer: JSON_POINTER,
    direction: choice("Sort direction; defaults to ascending.", ["ascending", "descending"]),
    type: choice("Comparison type; defaults to automatic type detection.", ["auto", "string", "number", "boolean"]),
  }, ["json", "pointer"]),
  functionTool("json_rename_key", "Rename one own property in a JSON object at the supplied parent pointer. Prototype-sensitive names and overwriting another key are rejected unless explicitly allowed.", {
    json: JSON_TEXT,
    parentPointer: JSON_POINTER,
    oldKey: string("Existing property name, maximum 200 characters.", 200),
    newKey: string("Replacement property name, maximum 200 characters.", 200),
    overwrite: { type: "boolean", description: "Replace an existing destination property; defaults to false." },
  }, ["json", "parentPointer", "oldKey", "newKey"]),
  functionTool("json_key_case_convert", "Convert JSON object property names recursively to camel, snake, or kebab case. If two source keys would collide, the transform is rejected; array order and values are preserved.", {
    json: JSON_TEXT,
    style: choice("Property-name style.", ["camel", "snake", "kebab"]),
  }, ["json", "style"]),
  functionTool("json_array_group_by", "Group objects in a bounded JSON array by one JSON Pointer value. Missing values are placed in a separate missing group; source order is retained within each group.", {
    json: JSON_TEXT,
    pointer: JSON_POINTER,
    maxGroups: integer("Maximum groups to return; defaults to 50.", 1, 100),
  }, ["json", "pointer"]),
  functionTool("json_array_filter", "Filter a bounded JSON array by a value at one JSON Pointer using exact or finite-number comparisons. The expected value is supplied as JSON; no query expression is evaluated.", {
    json: JSON_TEXT,
    pointer: JSON_POINTER,
    operator: choice("Filter operation.", ["equals", "not_equals", "contains", "gt", "gte", "lt", "lte", "is_missing"]),
    expectedJson: string("Expected value as valid JSON; not needed for is_missing.", 4_000),
  }, ["json", "pointer", "operator"]),
  functionTool("url_component_convert", "Encode or decode one URL component using the platform's UTF-8 percent-encoding rules. This transforms text only and does not fetch the URL.", {
    operation: choice("Conversion direction.", ["encode", "decode"]),
    value: string("URL component, maximum 8,000 characters.", 8_000),
  }, ["operation", "value"]),
  functionTool("html_entity_convert", "Escape text for HTML text-node display or decode a small bounded set of common and numeric HTML entities. This is not a full HTML parser or sanitizer.", {
    operation: choice("Conversion direction.", ["escape", "unescape"]),
    value: string("Text to convert, maximum 12,000 characters.", 12_000),
  }, ["operation", "value"]),
  functionTool("base64_text_convert", "Encode UTF-8 text to standard Base64 or decode strict Base64 as UTF-8. Invalid encoding and non-UTF-8 decoded bytes are rejected; this does not encrypt data.", {
    operation: choice("Conversion direction.", ["encode", "decode"]),
    value: string("Text or Base64 source, maximum 24,000 characters.", 24_000),
  }, ["operation", "value"]),
  functionTool("uuid_validate", "Validate canonical hyphenated UUID syntax and report version/variant fields when present. This checks formatting only; it does not query a registry or prove ownership.", {
    value: string("UUID text to validate, maximum 80 characters.", 80),
  }, ["value"]),
  functionTool("email_address_validate", "Check a single email-like address against bounded syntax and DNS-label rules. No DNS, mailbox, or deliverability lookup is performed.", {
    value: string("One email-like address, maximum 320 characters.", 320),
  }, ["value"]),
  functionTool("url_parse_safe", "Parse an absolute HTTP(S) URL without making a network request. The returned summary omits credentials, query values, and fragments to avoid echoing likely secrets.", {
    url: string("Absolute HTTP or HTTPS URL, maximum 2,048 characters.", 2_048),
  }, ["url"]),
  functionTool("query_string_parse", "Parse a bounded URL query string into ordered decoded key/value pairs. Duplicate names are preserved; values are returned because they are part of the supplied input.", {
    query: string("Query string with or without a leading question mark, maximum 8,000 characters.", 8_000),
  }, ["query"]),
  functionTool("query_string_build", "Build a percent-encoded query string from ordered key/value pairs. Duplicate keys are preserved and no URL is fetched.", {
    pairs: arrayOf("Up to 100 ordered key/value pairs.", object({ key: string("Query key, maximum 500 characters.", 500), value: string("Query value, maximum 1,000 characters.", 1_000) }, ["key", "value"]), 0, 100),
  }, ["pairs"]),
  functionTool("mime_type_guess", "Guess a common MIME type from a filename extension using a small static map. The result is a hint only and does not inspect file bytes.", {
    filename: string("Filename or path, maximum 500 characters.", 500),
  }, ["filename"]),
  functionTool("byte_size_format", "Format a non-negative byte count as decimal SI and binary IEC units. No file is read and no storage capacity is queried.", {
    bytes: { type: "integer", minimum: 0, maximum: 9_007_199_254_740_991 },
    decimals: integer("Digits after the decimal point; defaults to 2.", 0, 6),
  }, ["bytes"]),
  functionTool("percentage_calculate", "Calculate a bounded percentage, a percentage change, or a percentage-point difference from user-supplied finite numbers. A zero baseline for percentage change is rejected.", {
    operation: choice("Calculation.", ["percent_of", "value_as_percent", "percent_change", "percentage_point_difference"]),
    first: { type: "number", description: "For percent_of: base amount. For value_as_percent: part. For percent_change: starting value. For percentage_point_difference: starting percentage." },
    second: { type: "number", description: "For percent_of: rate. For value_as_percent: total. For percent_change: ending value. For percentage_point_difference: ending percentage." },
  }, ["operation", "first", "second"]),
  functionTool("number_round", "Round one finite number to a bounded number of decimal places using nearest (JavaScript Math.round tie behavior), floor, ceil, or truncation. Floating-point precision remains JavaScript number precision.", {
    value: { type: "number", description: "Finite number to round." },
    digits: integer("Decimal places from 0 to 12; defaults to 0.", 0, 12),
    mode: choice("Rounding mode; defaults to nearest.", ["nearest", "floor", "ceil", "trunc"]),
  }, ["value"]),
  functionTool("ratio_simplify", "Reduce an integer ratio by its greatest common divisor. Inputs are exact safe-range integers; a zero denominator or the indeterminate 0:0 ratio is rejected.", {
    first: { type: "integer", minimum: -1_000_000_000_000, maximum: 1_000_000_000_000 },
    second: { type: "integer", minimum: -1_000_000_000_000, maximum: 1_000_000_000_000 },
  }, ["first", "second"]),
  functionTool("date_difference", "Calculate elapsed milliseconds, hours, and days between two ISO-8601 dates/timestamps. Date-only inputs are interpreted as UTC; timestamps need an explicit offset and sub-millisecond fractions are truncated to JavaScript Date precision.", {
    start: string("ISO-8601 date or timestamp with an explicit time-zone offset when time is present.", 80),
    end: string("ISO-8601 date or timestamp with an explicit time-zone offset when time is present.", 80),
  }, ["start", "end"]),
  functionTool("unix_timestamp_convert", "Convert between Unix seconds/milliseconds and ISO-8601 UTC timestamps. The tool performs no external time lookup and rejects values outside the supported Date range.", {
    operation: choice("Conversion direction.", ["to_iso", "from_iso"]),
    value: string("Unix timestamp or ISO-8601 timestamp, maximum 80 characters.", 80),
    unit: choice("Unix timestamp unit; defaults to seconds.", ["seconds", "milliseconds"]),
  }, ["operation", "value"]),
  functionTool("business_days_count", "Count weekdays between two UTC calendar dates, with optional inclusion of endpoints. Saturdays and Sundays are excluded; holidays and locale-specific workweeks are not modeled.", {
    startDate: string("Start date in YYYY-MM-DD form.", 10),
    endDate: string("End date in YYYY-MM-DD form.", 10),
    includeEndpoints: { type: "boolean", description: "Include a weekday start/end date in the count; defaults to true." },
  }, ["startDate", "endDate"]),
  functionTool("rgb_hex_convert", "Convert between 8-bit RGB channel values and six-digit hexadecimal colors. This is a channel conversion only; it does not interpret transparency or color profiles.", {
    operation: choice("Conversion direction.", ["rgb_to_hex", "hex_to_rgb"]),
    red: integer("Red channel, 0-255; required for rgb_to_hex.", 0, 255),
    green: integer("Green channel, 0-255; required for rgb_to_hex.", 0, 255),
    blue: integer("Blue channel, 0-255; required for rgb_to_hex.", 0, 255),
    hex: string("Six-digit hex color such as #12a0ff; required for hex_to_rgb.", 7),
  }, ["operation"]),
  functionTool("color_contrast_ratio", "Calculate WCAG relative luminance and contrast ratio for two opaque sRGB hex colors. Pass/fail labels are limited to the standard AA/AAA normal- and large-text thresholds; this is not a full accessibility audit.", {
    foreground: string("Foreground color in #RGB or #RRGGBB form.", 7),
    background: string("Background color in #RGB or #RRGGBB form.", 7),
  }, ["foreground", "background"]),
  functionTool("number_base_convert", "Convert a bounded signed integer string between bases 2 and 36 using exact BigInt arithmetic. No fractions, separators, or exponent notation are accepted.", {
    value: string("Integer digits in the selected source base, maximum 500 characters.", 500),
    fromBase: integer("Source base from 2 through 36.", 2, 36),
    toBase: integer("Destination base from 2 through 36.", 2, 36),
  }, ["value", "fromBase", "toBase"]),
  functionTool("list_to_markdown", "Render supplied strings as an ordered or unordered Markdown list. Items are escaped as literal text; no additional facts or list items are generated.", {
    items: TERM_ARRAY,
    style: choice("List style; defaults to unordered.", ["unordered", "ordered"]),
    startNumber: integer("Starting number for an ordered list; defaults to 1.", 1, 1_000_000),
  }, ["items"]),
]);

export const AI_PRODUCTIVITY_TOOL_IDS = Object.freeze(AI_PRODUCTIVITY_TOOLS.map(item => item.function.name));
export const AI_PRODUCTIVITY_TOOL_NAMES = new Set(AI_PRODUCTIVITY_TOOL_IDS);

export const AI_PRODUCTIVITY_TOOL_INTENT_PATTERNS = Object.freeze([
  ["text_slugify", /\b(?:slugify|slug|url[- ]style identifier)\b/i],
  ["text_normalize_whitespace", /\b(?:normalize|normalise|collapse|clean)\b.{0,40}\bwhitespace\b|\bwhitespace normalization\b/i],
  ["text_sort_lines", /\b(?:sort|order)\b.{0,40}\blines?\b|\bsort these lines\b/i],
  ["text_dedupe_lines", /\b(?:dedupe|de-duplicate|remove duplicate|unique)\b.{0,40}\blines?\b/i],
  ["text_extract_unique_terms", /\b(?:extract|rank)\b.{0,40}\b(?:unique )?(?:terms?|words?)\b|\b(?:unique terms?|unique words?|term frequency|word frequency|frequency of terms?)\b/i],
  ["text_character_frequency", /\b(?:character|grapheme) frequency\b|\bcount (?:the )?(?:characters|graphemes)\b/i],
  ["text_word_count", /\b(?:word count|count the words|text statistics|character and byte count)\b/i],
  ["text_sentence_count", /\b(?:sentence count|count the sentences|how many sentences)\b/i],
  ["text_truncate", /\b(?:truncate|shorten|cut off)\b.{0,40}\b(?:text|string|words?|characters?)\b|\btruncate this\b/i],
  ["text_replace_literal", /\breplace\b.{0,50}\b(?:literal|plain[- ]text)\b|\breplace (?:all )?occurrences\b/i],
  ["text_line_diff", /\b(?:line[- ]by[- ]line diff|diff these texts|compare these texts|text diff)\b/i],
  ["text_regex_escape", /\b(?:escape|quote)\b.{0,30}\b(?:regex|regular expression)\b|\bregex escape\b/i],
  ["markdown_toc_generate", /\b(?:generate|create|build)\b.{0,40}\b(?:markdown )?(?:table of contents|toc)\b|\bmarkdown toc\b/i],
  ["markdown_table_format", /\b(?:format|make|create|convert)\b.{0,40}\bmarkdown table\b/i],
  ["markdown_task_list_generate", /\b(?:markdown checklist|task list|checkbox list)\b/i],
  ["csv_to_json", /\b(?:convert|parse)\b.{0,30}\bcsv\b.{0,20}\bjson\b|\bcsv to json\b/i],
  ["json_to_csv", /\b(?:convert|export)\b.{0,30}\bjson\b.{0,20}\bcsv\b|\bjson to csv\b/i],
  ["csv_select_columns", /\b(?:select|keep|extract)\b.{0,40}\bcolumns?\b.{0,30}\bcsv\b|\bcsv column selection\b/i],
  ["csv_filter_rows", /\b(?:filter|keep)\b.{0,40}\bcsv rows?\b|\b(?:filter|keep)\b.{0,40}\bcsv\b|\bcsv\b.{0,40}\b(?:filter|where)\b/i],
  ["csv_transpose", /\b(?:transpose|swap rows and columns)\b.{0,40}\bcsv\b|\bcsv transpose\b/i],
  ["json_pretty_print", /\b(?:pretty[- ]print|format|indent)\b.{0,30}\bjson\b/i],
  ["json_minify", /\b(?:minify|compact)\b.{0,30}\bjson\b|\bjson minifier\b/i],
  ["json_schema_infer", /\b(?:infer|draft|generate)\b.{0,40}\bjson schema\b|\bschema from (?:this )?json\b/i],
  ["json_pointer_get", /\b(?:json pointer|rfc 6901|read a value at)\b|\b(?:get|read|lookup)\b.{0,40}\b(?:json path|json property at)\b/i],
  ["json_merge_patch", /\b(?:json merge patch|rfc 7396|merge patch)\b/i],
  ["json_array_sort", /\b(?:sort|order)\b.{0,40}\bjson array\b|\bsort json items by\b/i],
  ["json_rename_key", /\b(?:rename|change)\b.{0,30}\bjson\b.{0,30}\b(?:key|property)\b|\b(?:rename|change)\b.{0,20}\b(?:json )?(?:key|property)\b/i],
  ["json_key_case_convert", /\b(?:convert|change)\b.{0,40}\bjson (?:object )?(?:key|property) names?\b|\bjson keys? to (?:camel|snake|kebab)[-_ ]case\b/i],
  ["json_array_group_by", /\b(?:group|bucket)\b.{0,40}\bjson array\b|\bgroup json objects by\b/i],
  ["json_array_filter", /\b(?:filter|select)\b.{0,40}\bjson array\b|\bjson array filter\b/i],
  ["url_component_convert", /\b(?:url|percent)[-_ ](?:encode|decode)\b|\bencode this url component\b/i],
  ["html_entity_convert", /\b(?:html entity|html entities|html escape|escape for html)\b/i],
  ["base64_text_convert", /\b(?:base64|base 64)\b.{0,30}\b(?:encode|decode|convert)\b|\b(?:encode|decode)\b.{0,30}\bbase64\b/i],
  ["uuid_validate", /\b(?:validate|check)\b.{0,30}\buuid\b|\buuid format\b/i],
  ["email_address_validate", /\b(?:validate|check|syntax)\b.{0,30}\bemail address\b|\bvalid(?:ate)?\b.{0,30}\bemail\b|\bis this a valid email\b/i],
  ["url_parse_safe", /\b(?:parse|inspect|summarize)\b.{0,30}\b(?:url|web address)\b/i],
  ["query_string_parse", /\b(?:parse|decode|inspect)\b.{0,30}\bquery string\b|\burl parameters? to key.value pairs\b/i],
  ["query_string_build", /\b(?:build|encode|create)\b.{0,30}\bquery[- ](?:string|parameters?)\b/i],
  ["mime_type_guess", /\b(?:guess|detect|what is the)\b.{0,30}\bmime type\b|\bmime type from (?:a )?filename\b/i],
  ["byte_size_format", /\b(?:format|convert|human[- ]readable)\b.{0,40}\b(?:byte|file) size\b|\b(?:format|human[- ]readable)\b.{0,40}\bbytes\b|\bbytes to (?:kb|mb|gb|kib|mib|gib)\b/i],
  ["percentage_calculate", /\b(?:calculate|find|what is|what)\b.{0,40}\b(?:percentage|percent(?:age)? change|percentage points)\b|\bpercent of\b|\b\d+(?:\.\d+)?\s*%\s*of\b/i],
  ["number_round", /\b(?:round|floor|ceil|truncate)\b.{0,30}\bnumber\b|\bround\b.{0,40}\b(?:decimal places?|digits)\b|\bround to \d+ decimal places\b/i],
  ["ratio_simplify", /\b(?:simplify|reduce)\b.{0,30}\b(?:ratio|integer ratio)\b|\bsimplify\b.{0,20}\b\d+\s*:\s*\d+\b/i],
  ["date_difference", /\b(?:date|time) difference\b|\bhow much time elapsed between\b|\bcalendar days? between\b|\bdifference between (?:these |two )?dates\b/i],
  ["unix_timestamp_convert", /\b(?:unix timestamp|epoch timestamp)\b.{0,40}\b(?:iso|convert|date)\b|\b(?:iso date|iso timestamp)\b.{0,40}\bunix\b/i],
  ["business_days_count", /\b(?:count|calculate)\b.{0,30}\bbusiness days?\b|\bweekdays between\b/i],
  ["rgb_hex_convert", /\b(?:rgb\s*(?:to|into|as)\s*hex|hex\s*(?:to|into|as)\s*rgb|convert\b.{0,30}\b(?:rgb|hex)\b.{0,30}\b(?:rgb|hex)\b|convert rgb|convert hex color)\b/i],
  ["color_contrast_ratio", /\b(?:wcag|color contrast|colour contrast|contrast ratio)\b/i],
  ["number_base_convert", /\b(?:base conversion|convert (?:an? )?integer between bases|base\s+\d+\s+to\s+base\s+\d+|convert\b.{0,60}\bfrom\s+(?:base\s*)?\d+\b.{0,20}\bto\s+(?:base\s*)?\d+\b|convert\b.{0,40}\b(?:binary|decimal|octal|hexadecimal)\b.{0,30}\bto\b)\b/i],
  ["list_to_markdown", /\b(?:render|format|convert)\b.{0,30}\b(?:items|list)\b.{0,30}\bmarkdown\b|\bmarkdown list\b/i],
]);

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function requireObject(args) {
  if (!plainObject(args)) throw new Error("Tool arguments must be an object.");
  return args;
}
function requireString(value, label, maxLength, { empty = false } = {}) {
  if (typeof value !== "string" || value.length > maxLength || value.includes("\u0000") || (!empty && !value.trim())) {
    throw new Error(`${label} must be ${empty ? "text" : "non-empty text"} of at most ${maxLength} characters.`);
  }
  return value;
}
function optionalString(args, key, label, maxLength, fallback = "") {
  return args[key] === undefined || args[key] === null ? fallback : requireString(args[key], label, maxLength, { empty: true });
}
function requireBoolean(value, label, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new Error(`${label} must be a boolean.`);
  return value;
}
function requireInteger(value, label, minimum, maximum, fallback = null) {
  if (value === undefined && fallback !== null) return fallback;
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(`${label} must be an integer from ${minimum} through ${maximum}.`);
  return value;
}
function requireNumber(value, label, minimum = -Number.MAX_VALUE, maximum = Number.MAX_VALUE) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) throw new Error(`${label} must be a finite number in the supported range.`);
  return value;
}
function requireEnum(value, label, values, fallback = null) {
  if (value === undefined && fallback !== null) return fallback;
  if (!values.includes(value)) throw new Error(`${label} must be one of: ${values.join(", ")}.`);
  return value;
}
function parseJson(source, label = "JSON") {
  const text = requireString(source, label, MAX_JSON_CHARS);
  let value;
  try { value = JSON.parse(text); } catch { throw new Error(`${label} must be valid JSON.`); }
  let nodes = 0;
  const visit = (item, depth) => {
    if (++nodes > 20_000 || depth > 40) throw new Error("JSON depth or item count exceeds the supported limit.");
    if (item === null || typeof item === "string" || typeof item === "boolean") return;
    if (typeof item === "number") { if (!Number.isFinite(item)) throw new Error("JSON values must contain finite numbers."); return; }
    if (Array.isArray(item)) { for (const child of item) visit(child, depth + 1); return; }
    if (plainObject(item)) { for (const [key, child] of Object.entries(item)) { if (key.length > 2_000) throw new Error("A JSON property name is too long."); visit(child, depth + 1); } return; }
    throw new Error("Only JSON-compatible values are supported.");
  };
  visit(value, 0);
  return value;
}
function jsonPointerSegments(pointer) {
  requireString(pointer, "pointer", 2_000, { empty: true });
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) throw new Error("JSON Pointer must be empty or start with '/'.");
  return pointer.slice(1).split("/").map(segment => {
    if (/~(?![01])/.test(segment)) throw new Error("JSON Pointer contains an invalid '~' escape.");
    return segment.replaceAll("~1", "/").replaceAll("~0", "~");
  });
}
function pointerGet(root, pointer) {
  let value = root;
  for (const segment of jsonPointerSegments(pointer)) {
    if (Array.isArray(value)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) return { found: false };
      const index = Number(segment);
      if (!Number.isSafeInteger(index) || index >= value.length) return { found: false };
      value = value[index];
    } else if (plainObject(value) && Object.hasOwn(value, segment)) value = value[segment];
    else return { found: false };
  }
  return { found: true, value };
}
function delimiterValue(value) {
  const selected = value === undefined ? "," : requireEnum(value, "delimiter", [",", ";", "|", "\\t"]);
  return selected === "\\t" ? "\t" : selected;
}
function parseCsv(source, delimiter) {
  const rows = [];
  let row = [], field = "", quoted = false, quoteClosed = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') { quoted = false; quoteClosed = true; }
      else field += char;
    } else if (char === '"') {
      if (field !== "" || quoteClosed) throw new Error("CSV contains a quote in an unquoted field.");
      quoted = true;
    } else if (char === delimiter) { row.push(field); field = ""; quoteClosed = false; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index++;
      row.push(field); rows.push(row); row = []; field = ""; quoteClosed = false;
      if (rows.length > MAX_CSV_ROWS + 1) throw new Error("CSV supports at most 1,000 data rows.");
    } else {
      if (quoteClosed && !/[ \t]/.test(char)) throw new Error("CSV has unexpected text after a closing quote.");
      if (!quoteClosed) field += char;
    }
  }
  if (quoted) throw new Error("CSV ended inside a quoted field.");
  if (field.length || row.length || quoteClosed) { row.push(field); rows.push(row); }
  if (rows.at(-1)?.length === 1 && rows.at(-1)[0] === "") rows.pop();
  if (!rows.length || rows.length > MAX_CSV_ROWS + 1) throw new Error("CSV must contain a header and at most 1,000 data rows.");
  if (rows.some(item => item.length > 100)) throw new Error("CSV supports at most 100 columns.");
  const headers = rows[0].map(value => value.trim());
  if (!headers.length || headers.some(value => !value) || new Set(headers).size !== headers.length) throw new Error("CSV needs unique, non-empty column headers.");
  if (rows.some(item => item.length !== headers.length)) throw new Error("Each CSV row must match the header column count.");
  return { headers, rows: rows.slice(1) };
}
function csvEscape(value, delimiter = ",") {
  const text = String(value ?? "");
  return text.includes(delimiter) || /["\r\n]/.test(text) || /^\s|\s$/.test(text)
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}
function renderCsv(rows, delimiter = ",") {
  return rows.map(row => row.map(value => csvEscape(value, delimiter)).join(delimiter)).join("\r\n");
}
function serializeCell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}
function markdownEscape(value) {
  return String(value ?? "").replace(/\r\n?/g, " ").replaceAll("\n", " ").replaceAll("|", "\\|").trim();
}
const MARKDOWN_LITERAL_PUNCTUATION = new Set(["\\", "`", "*", "_", "{", "}", "[", "]", "(", ")", "#", "+", "-", ".", "!", "|", ">", "~"]);
function markdownLiteralEscape(value) {
  return Array.from(String(value ?? ""), character => MARKDOWN_LITERAL_PUNCTUATION.has(character) ? `\\${character}` : character).join("");
}
function safeJsonResult(value, label = "JSON output") {
  let text;
  try { text = JSON.stringify(value, null, 2); } catch { throw new Error(`${label} could not be serialized.`); }
  if (text.length > MAX_RESULT_CHARS) throw new Error(`${label} exceeds the supported size.`);
  return text;
}
function normalizeKeyWords(key) {
  return key.normalize("NFKC").replace(/([a-z0-9])([A-Z])/g, "$1 $2").match(/[\p{L}\p{N}]+/gu) || [];
}
function convertObjectKey(key, style) {
  const words = normalizeKeyWords(key).map(word => word.toLocaleLowerCase("und"));
  if (!words.length) return "";
  if (style === "snake") return words.join("_");
  if (style === "kebab") return words.join("-");
  return words[0] + words.slice(1).map(word => word[0].toLocaleUpperCase("und") + word.slice(1)).join("");
}
function convertKeys(value, style, depth = 0, counter = { nodes: 0 }) {
  if (++counter.nodes > 20_000 || depth > 40) throw new Error("JSON depth or item count exceeds the key-conversion limit.");
  if (Array.isArray(value)) return value.map(item => convertKeys(item, style, depth + 1, counter));
  if (!plainObject(value)) return value;
  const output = {};
  for (const [key, child] of Object.entries(value)) {
    const converted = convertObjectKey(key, style);
    if (!converted || ["__proto__", "prototype", "constructor"].includes(converted)) throw new Error("A property name converts to an unsupported or empty key.");
    if (Object.hasOwn(output, converted)) throw new Error(`Property conversion collision at '${converted}'.`);
    Object.defineProperty(output, converted, { value: convertKeys(child, style, depth + 1, counter), enumerable: true, configurable: true, writable: true });
  }
  return output;
}
function deepMergePatch(target, patch) {
  if (!plainObject(patch)) return patch;
  const result = {};
  if (plainObject(target)) {
    for (const [key, value] of Object.entries(target)) Object.defineProperty(result, key, { value, enumerable: true, configurable: true, writable: true });
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else Object.defineProperty(result, key, {
      value: plainObject(value) ? deepMergePatch(result[key], value) : value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return result;
}
function typedCompare(left, right, type) {
  if (type === "number") {
    if (typeof left !== "number" || !Number.isFinite(left) || typeof right !== "number" || !Number.isFinite(right)) throw new Error("Numeric sorting requires finite numbers for every item.");
    return left - right;
  }
  if (type === "boolean") {
    if (typeof left !== "boolean" || typeof right !== "boolean") throw new Error("Boolean sorting requires boolean values for every item.");
    return Number(left) - Number(right);
  }
  if (type === "string") {
    if (typeof left !== "string" || typeof right !== "string") throw new Error("String sorting requires strings for every item.");
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (left === null || right === null) {
    if (left === right) return 0;
    throw new Error("Automatic sorting does not mix null with other value types.");
  }
  if (typeof left !== typeof right) throw new Error("Automatic sorting requires one consistent JSON value type.");
  if (typeof left === "number") return requireNumber(left, "Sort value") - requireNumber(right, "Sort value");
  if (typeof left === "string") return left < right ? -1 : left > right ? 1 : 0;
  if (typeof left === "boolean") return Number(left) - Number(right);
  throw new Error("Automatic sorting supports strings, numbers, booleans, and null only.");
}
function jsonType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (plainObject(value)) return "object";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (plainObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function uniqueSchemas(values, depth) {
  const bySchema = new Map();
  for (const value of values) {
    const schema = inferSchema(value, depth);
    bySchema.set(JSON.stringify(schema), schema);
  }
  return [...bySchema.values()];
}
function schemaForSamples(values, depth) {
  const schemas = uniqueSchemas(values, depth);
  return schemas.length === 1 ? schemas[0] : { oneOf: schemas };
}
function inferSchema(value, depth = 0) {
  if (depth > 8) return {};
  if (Array.isArray(value)) {
    const samples = value.slice(0, 100);
    if (!samples.length) return { type: "array", items: {} };
    if (samples.every(plainObject)) {
      const allKeys = [...new Set(samples.flatMap(item => Object.keys(item)))].slice(0, 100);
      const properties = Object.fromEntries(allKeys.map(key => [key, schemaForSamples(samples.filter(item => Object.hasOwn(item, key)).map(item => item[key]), depth + 1)]));
      const required = allKeys.filter(key => samples.every(item => Object.hasOwn(item, key)));
      return { type: "array", items: { type: "object", properties, required, additionalProperties: false } };
    }
    return { type: "array", items: schemaForSamples(samples, depth + 1) };
  }
  if (plainObject(value)) {
    const entries = Object.entries(value).slice(0, 100);
    return {
      type: "object",
      properties: Object.fromEntries(entries.map(([key, item]) => [key, inferSchema(item, depth + 1)])),
      required: entries.map(([key]) => key),
      additionalProperties: false,
    };
  }
  return { type: jsonType(value) };
}
function safeDate(value, label) {
  const text = requireString(value, label, 80).trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2}))?$/);
  if (!match) throw new Error(`${label} must be an ISO-8601 date or a timestamp with an explicit time-zone offset.`);
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , zone] = match;
  const calendar = new Date(0);
  calendar.setUTCFullYear(Number(yearText), Number(monthText) - 1, Number(dayText));
  calendar.setUTCHours(0, 0, 0, 0);
  if (calendar.getUTCFullYear() !== Number(yearText) || calendar.getUTCMonth() !== Number(monthText) - 1 || calendar.getUTCDate() !== Number(dayText)) throw new Error(`${label} is not a valid calendar date.`);
  if (hourText !== undefined && (Number(hourText) > 23 || Number(minuteText) > 59 || Number(secondText || 0) > 59)) throw new Error(`${label} contains an invalid clock time.`);
  if (zone && zone !== "Z") {
    const offset = zone.match(/[+-](\d{2}):?(\d{2})$/);
    if (!offset || Number(offset[1]) > 23 || Number(offset[2]) > 59) throw new Error(`${label} contains an invalid time-zone offset.`);
  }
  const milliseconds = Date.parse(text);
  if (!Number.isFinite(milliseconds)) throw new Error(`${label} is not a valid date.`);
  return milliseconds;
}
function utcDate(value, label) {
  const text = requireString(value, label, 10).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`${label} must use YYYY-MM-DD.`);
  const milliseconds = Date.parse(`${text}T00:00:00.000Z`);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString().slice(0, 10) !== text) throw new Error(`${label} is not a valid calendar date.`);
  return milliseconds;
}
function colorChannels(value, label) {
  let hex = requireString(value, label, 7).trim();
  if (/^#[\da-f]{3}$/i.test(hex)) hex = `#${[...hex.slice(1)].map(char => char + char).join("")}`;
  if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error(`${label} must use #RGB or #RRGGBB hexadecimal form.`);
  const digits = hex.slice(1);
  return [0, 2, 4].map(index => Number.parseInt(digits.slice(index, index + 2), 16));
}
function relativeLuminance(rgb) {
  const linear = rgb.map(channel => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}
function gcd(left, right) {
  let a = left < 0n ? -left : left, b = right < 0n ? -right : right;
  while (b) [a, b] = [b, a % b];
  return a;
}
const HTML_ENTITIES = Object.freeze({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " });
function htmlUnescape(source) {
  return source.replace(/&(#(?:x[\da-f]{1,6}|\d{1,7})|[a-z]{2,6});/gi, (whole, entity) => {
    if (!entity.startsWith("#")) {
      const name = entity.toLowerCase();
      return Object.hasOwn(HTML_ENTITIES, name) ? HTML_ENTITIES[name] : whole;
    }
    const isHex = entity[1]?.toLowerCase() === "x";
    const point = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
    if (!Number.isSafeInteger(point) || point < 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return "\uFFFD";
    try { return String.fromCodePoint(point); } catch { return "\uFFFD"; }
  });
}
function bytesToBase64(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
function csvText(args) {
  return requireString(args.csv, "CSV", MAX_TEXT_CHARS).replace(/^\uFEFF/, "");
}
function rowsAsCsv(headers, dataRows, delimiter) {
  const output = renderCsv([headers, ...dataRows], delimiter);
  if (output.length > MAX_RESULT_CHARS) throw new Error("CSV output exceeds the supported size.");
  return output;
}
function getPathParent(root, segments) {
  let value = root;
  for (const segment of segments) {
    if (Array.isArray(value)) {
      if (!/^(0|[1-9]\d*)$/.test(segment) || Number(segment) >= value.length) throw new Error("Parent pointer does not identify an existing array entry.");
      value = value[Number(segment)];
    } else if (plainObject(value) && Object.hasOwn(value, segment)) value = value[segment];
    else throw new Error("Parent pointer does not identify an existing value.");
  }
  return value;
}

const handlers = {
  text_slugify(args) {
    const text = requireString(args.text, "text", 2_000, { empty: true });
    const separator = requireEnum(args.separator, "separator", ["-", "_"], "-");
    const preserveCase = requireBoolean(args.preserveCase, "preserveCase", false);
    let slug = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, separator).replace(new RegExp(`${separator === "-" ? "-" : "_"}{2,}`, "g"), separator).replace(new RegExp(`^\\${separator}|\\${separator}$`, "g"), "");
    if (!preserveCase) slug = slug.toLocaleLowerCase("und");
    return { ok: true, slug, note: "Slugs are not checked for uniqueness and scripts without ASCII equivalents may be removed by downstream systems." };
  },
  text_normalize_whitespace(args) {
    const text = requireString(args.text, "text", MAX_TEXT_CHARS, { empty: true }).replace(/\r\n?/g, "\n");
    const mode = requireEnum(args.mode, "mode", ["collapse", "lines", "paragraphs"], "collapse");
    const trim = requireBoolean(args.trim, "trim", true);
    let result = text;
    if (mode === "collapse") result = text.replace(/\s+/gu, " ");
    else if (mode === "lines") result = text.split("\n").map(line => line.replace(/[\t\f\v ]+/g, " ")).join("\n");
    else result = text.split(/\n\s*\n+/).map(paragraph => paragraph.replace(/\s+/gu, " ")).join("\n\n");
    if (trim) result = result.trim();
    return { ok: true, mode, text: result };
  },
  text_sort_lines(args) {
    const lines = requireString(args.text, "text", MAX_TEXT_CHARS, { empty: true }).replace(/\r\n?/g, "\n").split("\n");
    const direction = requireEnum(args.direction, "direction", ["ascending", "descending"], "ascending");
    const caseSensitive = requireBoolean(args.caseSensitive, "caseSensitive", false);
    const unique = requireBoolean(args.unique, "unique", false);
    const compare = (a, b) => {
      const left = caseSensitive ? a : a.toLocaleLowerCase("und");
      const right = caseSensitive ? b : b.toLocaleLowerCase("und");
      return left < right ? -1 : left > right ? 1 : 0;
    };
    let sorted = lines.map((line, index) => ({ line, index })).sort((a, b) => compare(a.line, b.line) * (direction === "ascending" ? 1 : -1) || a.index - b.index).map(item => item.line);
    if (unique) sorted = sorted.filter((line, index) => !index || compare(line, sorted[index - 1]) !== 0);
    return { ok: true, lineCount: lines.length, text: sorted.join("\n") };
  },
  text_dedupe_lines(args) {
    const lines = requireString(args.text, "text", MAX_TEXT_CHARS, { empty: true }).replace(/\r\n?/g, "\n").split("\n");
    const trim = requireBoolean(args.trimForComparison, "trimForComparison", true);
    const caseSensitive = requireBoolean(args.caseSensitive, "caseSensitive", false);
    const seen = new Set(), output = [];
    for (const line of lines) {
      let key = trim ? line.trim() : line;
      if (!caseSensitive) key = key.toLocaleLowerCase("und");
      if (seen.has(key)) continue;
      seen.add(key); output.push(line);
    }
    return { ok: true, inputLines: lines.length, outputLines: output.length, removedLines: lines.length - output.length, text: output.join("\n") };
  },
  text_extract_unique_terms(args) {
    const source = requireString(args.text, "text", MAX_TEXT_CHARS, { empty: true });
    const minimumLength = requireInteger(args.minimumLength, "minimumLength", 1, 40, 1);
    const maxTerms = requireInteger(args.maxTerms, "maxTerms", 1, 100, 30);
    const caseSensitive = requireBoolean(args.caseSensitive, "caseSensitive", false);
    const counts = new Map();
    for (const term of source.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) || []) {
      if ([...term].length < minimumLength) continue;
      const key = caseSensitive ? term : term.toLocaleLowerCase("und");
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const terms = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, maxTerms).map(([term, count]) => ({ term, count }));
    return { ok: true, uniqueTermCount: counts.size, terms };
  },
  text_character_frequency(args) {
    const text = requireString(args.text, "text", MAX_TEXT_CHARS, { empty: true });
    const unit = requireEnum(args.unit, "unit", ["grapheme", "code_point"], "grapheme");
    const includeWhitespace = requireBoolean(args.includeWhitespace, "includeWhitespace", false);
    const topN = requireInteger(args.topN, "topN", 1, 100, 50);
    const units = unit === "grapheme" && typeof Intl.Segmenter === "function"
      ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map(item => item.segment)
      : Array.from(text);
    const counts = new Map();
    for (const character of units) {
      if (!includeWhitespace && /^\s+$/u.test(character)) continue;
      counts.set(character, (counts.get(character) || 0) + 1);
    }
    const entries = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, topN).map(([character, count]) => ({ character, count }));
    return { ok: true, unit, countedUnits: units.filter(item => includeWhitespace || !/^\s+$/u.test(item)).length, entries };
  },
  text_word_count(args) {
    const text = requireString(args.text, "text", MAX_TEXT_CHARS, { empty: true });
    const words = text.normalize("NFKC").match(/[\p{L}\p{N}]+(?:[’'\-][\p{L}\p{N}]+)*/gu) || [];
    const graphemes = typeof Intl.Segmenter === "function" ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length : Array.from(text).length;
    const lines = text.split(/\r\n?|\n/).filter(line => line.trim()).length;
    return { ok: true, words: words.length, codePoints: Array.from(text).length, graphemes, utf8Bytes: new TextEncoder().encode(text).length, nonEmptyLines: lines, estimatedReadingMinutesAt200Wpm: Number((words.length / 200).toFixed(2)) };
  },
  text_sentence_count(args) {
    const text = requireString(args.text, "text", MAX_TEXT_CHARS, { empty: true }).trim();
    if (!text) return { ok: true, count: 0, sample: [], sampleTruncated: false, note: "Punctuation-based estimate; abbreviations may affect the count." };
    const sentences = text.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/gu)?.map(item => item.trim()).filter(Boolean) || [text];
    return { ok: true, count: sentences.length, sample: sentences.slice(0, 100), sampleTruncated: sentences.length > 100, note: "Punctuation-based estimate; abbreviations, initials, and decimals may affect the count." };
  },
  text_truncate(args) {
    const text = requireString(args.text, "text", MAX_TEXT_CHARS, { empty: true });
    const maxUnits = requireInteger(args.maxUnits, "maxUnits", 1, 8_000, 500);
    const unit = requireEnum(args.unit, "unit", ["characters", "words"], "characters");
    const marker = args.marker === undefined ? "…" : requireString(args.marker, "marker", 40, { empty: true });
    const pieces = unit === "words" ? text.trim().split(/\s+/u).filter(Boolean) : Array.from(text);
    const truncated = pieces.length > maxUnits;
    const prefix = truncated ? pieces.slice(0, maxUnits).join(unit === "words" ? " " : "") : text;
    const result = truncated ? `${prefix}${marker}` : prefix;
    if (result.length > MAX_RESULT_CHARS) throw new Error("Truncated output exceeds the supported size.");
    return { ok: true, unit, maxUnits, originalUnits: pieces.length, truncated, text: result };
  },
  text_replace_literal(args) {
    const text = requireString(args.text, "text", MAX_TEXT_CHARS, { empty: true });
    const search = requireString(args.search, "search", 1_000);
    const replacement = requireString(args.replacement, "replacement", 2_000, { empty: true });
    const caseSensitive = requireBoolean(args.caseSensitive, "caseSensitive", true);
    const replaceAll = requireBoolean(args.replaceAll, "replaceAll", true);
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let count = 0;
    const flags = `${caseSensitive ? "" : "i"}${replaceAll ? "g" : ""}u`;
    const output = text.replace(new RegExp(escaped, flags), match => { count++; return replacement; });
    if (output.length > MAX_RESULT_CHARS) throw new Error("Replacement output exceeds the supported size.");
    return { ok: true, replacements: count, text: output };
  },
  text_line_diff(args) {
    const before = requireString(args.before, "before", MAX_TEXT_CHARS, { empty: true }).replace(/\r\n?/g, "\n").split("\n");
    const after = requireString(args.after, "after", MAX_TEXT_CHARS, { empty: true }).replace(/\r\n?/g, "\n").split("\n");
    const maxChanges = requireInteger(args.maxChanges, "maxChanges", 1, 200, 100);
    if (before.length > 200 || after.length > 200) throw new Error("Line diff supports at most 200 lines on each side.");
    const table = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1));
    for (let i = before.length - 1; i >= 0; i--) for (let j = after.length - 1; j >= 0; j--) table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    const changes = [];
    let i = 0, j = 0;
    while (i < before.length || j < after.length) {
      if (i < before.length && j < after.length && before[i] === after[j]) { i++; j++; }
      else if (j < after.length && (i === before.length || table[i][j + 1] >= table[i + 1][j])) changes.push({ kind: "added", line: after[j++] });
      else changes.push({ kind: "removed", line: before[i++] });
      if (changes.length > maxChanges) throw new Error("Line diff has more changes than maxChanges permits.");
    }
    return { ok: true, equal: changes.length === 0, beforeLines: before.length, afterLines: after.length, changes };
  },
  text_regex_escape(args) {
    const text = requireString(args.text, "text", 4_000, { empty: true });
    return { ok: true, escaped: text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), note: "Escape fragment only; it was not compiled or executed." };
  },
  markdown_toc_generate(args) {
    const markdown = requireString(args.markdown, "markdown", MAX_TEXT_CHARS, { empty: true });
    const minLevel = requireInteger(args.minLevel, "minLevel", 1, 6, 1);
    const maxLevel = requireInteger(args.maxLevel, "maxLevel", 1, 6, 4);
    if (minLevel > maxLevel) throw new Error("minLevel cannot exceed maxLevel.");
    let inFence = false;
    const seen = new Map(), headings = [];
    for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
      if (/^\s{0,3}(```|~~~)/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      const match = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (!match) continue;
      const level = match[1].length;
      if (level < minLevel || level > maxLevel) continue;
      const title = match[2].replace(/`([^`]*)`/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_~]/g, "").trim();
      if (!title) continue;
      let slug = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("und").replace(/[^\p{L}\p{N} -]/gu, "").trim().replace(/\s+/g, "-");
      if (!slug) slug = "section";
      const number = seen.get(slug) || 0; seen.set(slug, number + 1);
      if (number) slug = `${slug}-${number}`;
      headings.push({ level, title, slug });
    }
    return { ok: true, headings, markdown: headings.map(item => `${"  ".repeat(item.level - minLevel)}- [${item.title}](#${item.slug})`).join("\n") };
  },
  markdown_table_format(args) {
    if (!Array.isArray(args.headers) || args.headers.length < 1 || args.headers.length > 20) throw new Error("headers must contain 1-20 strings.");
    const headers = args.headers.map(item => markdownEscape(requireString(item, "header", 120, { empty: true })));
    const rows = args.rows === undefined ? [] : args.rows;
    if (!Array.isArray(rows) || rows.length > 100) throw new Error("rows must contain at most 100 entries.");
    const tableRows = rows.map((row, index) => {
      if (!Array.isArray(row) || row.length !== headers.length) throw new Error(`row ${index + 1} must contain exactly ${headers.length} cells.`);
      return row.map(value => markdownEscape(requireString(value, "cell", 500, { empty: true })));
    });
    const all = [headers, headers.map(() => "---"), ...tableRows];
    const markdown = all.map(row => `| ${row.join(" | ")} |`).join("\n");
    return { ok: true, rows: tableRows.length, markdown };
  },
  markdown_task_list_generate(args) {
    if (!Array.isArray(args.items) || args.items.length < 1 || args.items.length > 100) throw new Error("items must contain 1-100 strings.");
    const items = args.items.map(item => requireString(item, "item", 240));
    const indexes = args.completedIndexes === undefined ? [] : args.completedIndexes;
    if (!Array.isArray(indexes) || indexes.length > items.length) throw new Error("completedIndexes must be a list of valid zero-based indexes.");
    const completed = new Set(indexes.map(value => requireInteger(value, "completed index", 0, items.length - 1)));
    if (completed.size !== indexes.length) throw new Error("completedIndexes cannot contain duplicates.");
    const markdown = items.map((item, index) => `- [${completed.has(index) ? "x" : " "}] ${markdownLiteralEscape(item.replace(/\r\n?/g, " ").replaceAll("\n", " "))}`).join("\n");
    return { ok: true, count: items.length, markdown };
  },
  csv_to_json(args) {
    const parsed = parseCsv(csvText(args), delimiterValue(args.delimiter));
    const records = parsed.rows.map(row => Object.fromEntries(parsed.headers.map((header, index) => [header, row[index]])));
    const json = safeJsonResult(records, "CSV JSON output");
    return { ok: true, headers: parsed.headers, rowCount: records.length, records, json };
  },
  json_to_csv(args) {
    const value = parseJson(args.json);
    if (!Array.isArray(value) || value.length > MAX_CSV_ROWS) throw new Error("JSON must be an array with at most 1,000 records.");
    if (value.some(item => !plainObject(item))) throw new Error("Every JSON record must be an object.");
    const requested = args.columns === undefined ? [] : args.columns;
    if (!Array.isArray(requested) || requested.length > 50 || requested.some(item => typeof item !== "string")) throw new Error("columns must contain at most 50 strings.");
    const discovered = [...new Set(value.flatMap(item => Object.keys(item)))];
    const headers = requested.length ? [...requested] : discovered;
    if (headers.length > 50 || new Set(headers).size !== headers.length || headers.some(key => !key)) throw new Error("CSV supports 1-50 unique non-empty columns.");
    if (value.some(item => requested.length && requested.some(key => !Object.hasOwn(item, key)))) throw new Error("Every selected column must exist in every record.");
    const rows = value.map(item => headers.map(key => serializeCell(item[key])));
    const csv = rowsAsCsv(headers, rows, ",");
    return { ok: true, columns: headers, rowCount: rows.length, csv, note: "CSV values are literal data; spreadsheet software may interpret cells beginning with formula characters when opened." };
  },
  csv_select_columns(args) {
    const parsed = parseCsv(csvText(args), delimiterValue(args.delimiter));
    if (!Array.isArray(args.columns) || args.columns.length < 1 || args.columns.length > 50 || args.columns.some(item => typeof item !== "string")) throw new Error("columns must contain 1-50 exact header names.");
    if (new Set(args.columns).size !== args.columns.length) throw new Error("columns cannot contain duplicates.");
    const indexes = args.columns.map(name => {
      const index = parsed.headers.indexOf(name);
      if (index < 0) throw new Error(`CSV column '${name}' was not found.`);
      return index;
    });
    const rows = parsed.rows.map(row => indexes.map(index => row[index]));
    return { ok: true, rowCount: rows.length, csv: rowsAsCsv(args.columns, rows, delimiterValue(args.delimiter)) };
  },
  csv_filter_rows(args) {
    const delimiter = delimiterValue(args.delimiter);
    const parsed = parseCsv(csvText(args), delimiter);
    const column = requireString(args.column, "column", 200);
    const index = parsed.headers.indexOf(column);
    if (index < 0) throw new Error("The selected CSV column does not exist.");
    const operator = requireEnum(args.operator, "operator", ["equals", "not_equals", "contains", "starts_with", "gt", "gte", "lt", "lte", "is_empty", "not_empty"]);
    const value = optionalString(args, "value", "value", 500);
    const rows = parsed.rows.filter(row => {
      const cell = row[index];
      if (operator === "is_empty") return !cell.trim();
      if (operator === "not_empty") return Boolean(cell.trim());
      if (operator === "equals") return cell === value;
      if (operator === "not_equals") return cell !== value;
      if (operator === "contains") return cell.includes(value);
      if (operator === "starts_with") return cell.startsWith(value);
      const left = Number(cell), right = Number(value);
      if (!cell.trim() || !value.trim() || !Number.isFinite(left) || !Number.isFinite(right)) throw new Error("Numeric CSV filters require finite numeric cells and a numeric value.");
      if (operator === "gt") return left > right;
      if (operator === "gte") return left >= right;
      if (operator === "lt") return left < right;
      return left <= right;
    });
    return { ok: true, rowCount: rows.length, csv: rowsAsCsv(parsed.headers, rows, delimiter) };
  },
  csv_transpose(args) {
    const delimiter = delimiterValue(args.delimiter);
    const parsed = parseCsv(csvText(args), delimiter);
    const matrix = [parsed.headers, ...parsed.rows];
    const transposed = parsed.headers.map((_header, column) => matrix.map(row => row[column]));
    const csv = renderCsv(transposed, delimiter);
    if (csv.length > MAX_RESULT_CHARS) throw new Error("Transposed CSV exceeds the supported size.");
    return { ok: true, rowCount: transposed.length, columnCount: transposed[0]?.length || 0, csv };
  },
  json_pretty_print(args) {
    const value = parseJson(args.json);
    const indentation = requireInteger(args.indentation, "indentation", 0, 8, 2);
    const formatted = JSON.stringify(value, null, indentation);
    if (formatted.length > MAX_RESULT_CHARS) throw new Error("Formatted JSON exceeds the supported output size.");
    return { ok: true, json: formatted };
  },
  json_minify(args) {
    const value = parseJson(args.json);
    const minified = JSON.stringify(value);
    if (minified.length > MAX_RESULT_CHARS) throw new Error("Minified JSON exceeds the supported output size.");
    return { ok: true, json: minified };
  },
  json_schema_infer(args) {
    const value = parseJson(args.json);
    const schema = inferSchema(value);
    return { ok: true, schema, jsonSchema: safeJsonResult(schema, "Inferred schema") , note: "Draft inference only; validate the schema against representative positive and negative examples." };
  },
  json_pointer_get(args) {
    const value = parseJson(args.json);
    const result = pointerGet(value, args.pointer);
    return result.found ? { ok: true, found: true, value: result.value } : { ok: true, found: false };
  },
  json_merge_patch(args) {
    const target = parseJson(args.target, "target JSON");
    const patch = parseJson(args.patch, "patch JSON");
    const merged = deepMergePatch(target, patch);
    return { ok: true, value: merged, json: safeJsonResult(merged, "Merged JSON") };
  },
  json_array_sort(args) {
    const value = parseJson(args.json);
    if (!Array.isArray(value) || value.length > 2_000) throw new Error("json must be an array with at most 2,000 values.");
    const direction = requireEnum(args.direction, "direction", ["ascending", "descending"], "ascending");
    const type = requireEnum(args.type, "type", ["auto", "string", "number", "boolean"], "auto");
    const entries = value.map((item, index) => {
      const resolved = pointerGet(item, args.pointer);
      return { item, key: resolved.value, found: resolved.found, index };
    });
    if (entries.some(entry => !entry.found)) throw new Error("The pointer must resolve for every array item.");
    entries.sort((a, b) => typedCompare(a.key, b.key, type) * (direction === "ascending" ? 1 : -1) || a.index - b.index);
    return { ok: true, values: entries.map(entry => entry.item), count: entries.length };
  },
  json_rename_key(args) {
    const value = parseJson(args.json);
    const parentPointer = requireString(args.parentPointer, "parentPointer", 2_000, { empty: true });
    const segments = jsonPointerSegments(parentPointer);
    const parent = getPathParent(value, segments);
    if (!plainObject(parent)) throw new Error("parentPointer must select a JSON object.");
    const oldKey = requireString(args.oldKey, "oldKey", 200);
    const newKey = requireString(args.newKey, "newKey", 200);
    if ([oldKey, newKey].some(key => ["__proto__", "prototype", "constructor"].includes(key))) throw new Error("Prototype-sensitive property names are not supported.");
    if (!Object.hasOwn(parent, oldKey)) throw new Error("oldKey was not found on the selected object.");
    const overwrite = requireBoolean(args.overwrite, "overwrite", false);
    if (Object.hasOwn(parent, newKey) && oldKey !== newKey && !overwrite) throw new Error("newKey already exists; set overwrite only if replacement is intended.");
    const moved = parent[oldKey];
    delete parent[oldKey];
    Object.defineProperty(parent, newKey, { value: moved, enumerable: true, configurable: true, writable: true });
    return { ok: true, value, json: safeJsonResult(value, "Renamed JSON") };
  },
  json_key_case_convert(args) {
    const value = parseJson(args.json);
    const style = requireEnum(args.style, "style", ["camel", "snake", "kebab"]);
    const converted = convertKeys(value, style);
    return { ok: true, value: converted, json: safeJsonResult(converted, "Converted JSON") };
  },
  json_array_group_by(args) {
    const value = parseJson(args.json);
    if (!Array.isArray(value) || value.length > 2_000) throw new Error("json must be an array with at most 2,000 values.");
    const maxGroups = requireInteger(args.maxGroups, "maxGroups", 1, 100, 50);
    const groups = new Map();
    for (const item of value) {
      const result = pointerGet(item, args.pointer);
      const key = result.found ? canonicalJson(result.value) : "[missing]";
      if (!groups.has(key) && groups.size >= maxGroups) throw new Error("The number of distinct groups exceeds maxGroups.");
      const entry = groups.get(key) || { key: result.found ? result.value : null, missing: !result.found, items: [] };
      entry.items.push(item);
      groups.set(key, entry);
    }
    return { ok: true, groups: [...groups.values()], groupCount: groups.size };
  },
  json_array_filter(args) {
    const value = parseJson(args.json);
    if (!Array.isArray(value) || value.length > 2_000) throw new Error("json must be an array with at most 2,000 values.");
    const operator = requireEnum(args.operator, "operator", ["equals", "not_equals", "contains", "gt", "gte", "lt", "lte", "is_missing"]);
    const expected = operator === "is_missing" ? null : parseJson(args.expectedJson, "expectedJson");
    const filtered = value.filter(item => {
      const result = pointerGet(item, args.pointer);
      if (operator === "is_missing") return !result.found;
      if (!result.found) return false;
      const actual = result.value;
      if (operator === "equals") return canonicalJson(actual) === canonicalJson(expected);
      if (operator === "not_equals") return canonicalJson(actual) !== canonicalJson(expected);
      if (operator === "contains") return typeof actual === "string" && typeof expected === "string" ? actual.includes(expected) : Array.isArray(actual) && actual.some(entry => canonicalJson(entry) === canonicalJson(expected));
      if (typeof actual !== "number" || !Number.isFinite(actual) || typeof expected !== "number" || !Number.isFinite(expected)) throw new Error("Numeric array filters require finite numbers at the selected pointer and in expectedJson.");
      if (operator === "gt") return actual > expected;
      if (operator === "gte") return actual >= expected;
      if (operator === "lt") return actual < expected;
      return actual <= expected;
    });
    return { ok: true, count: filtered.length, values: filtered };
  },
  url_component_convert(args) {
    const operation = requireEnum(args.operation, "operation", ["encode", "decode"]);
    const value = requireString(args.value, "value", 8_000, { empty: true });
    try { return { ok: true, value: operation === "encode" ? encodeURIComponent(value) : decodeURIComponent(value) }; }
    catch { throw new Error("The URL component contains invalid percent encoding."); }
  },
  html_entity_convert(args) {
    const operation = requireEnum(args.operation, "operation", ["escape", "unescape"]);
    const value = requireString(args.value, "value", 12_000, { empty: true });
    const converted = operation === "escape"
      ? value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&#39;")
      : htmlUnescape(value);
    return { ok: true, value: converted, note: "Small common-entity transform only; this is not an HTML parser or sanitizer." };
  },
  base64_text_convert(args) {
    const operation = requireEnum(args.operation, "operation", ["encode", "decode"]);
    const value = requireString(args.value, "value", MAX_TEXT_CHARS, { empty: true });
    if (operation === "encode") return { ok: true, base64: bytesToBase64(new TextEncoder().encode(value)) };
    const base64 = value.replace(/\s+/g, "");
    if (base64.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) throw new Error("value must be standard padded Base64.");
    let bytes;
    try { bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0)); } catch { throw new Error("value must be valid Base64."); }
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { throw new Error("Decoded Base64 is not valid UTF-8 text."); }
    return { ok: true, text };
  },
  uuid_validate(args) {
    const value = requireString(args.value, "value", 80).trim();
    const match = value.match(/^([\da-f]{8})-([\da-f]{4})-([\da-f]{4})-([\da-f]{4})-([\da-f]{12})$/i);
    if (!match) return { ok: true, valid: false, normalized: null, version: null, variant: null };
    const version = Number.parseInt(match[3][0], 16);
    const variantBits = Number.parseInt(match[4][0], 16);
    const variant = variantBits <= 7 ? "NCS" : variantBits <= 11 ? "RFC 4122" : variantBits <= 13 ? "Microsoft" : "Future";
    return { ok: true, valid: true, normalized: value.toLowerCase(), version, variant };
  },
  email_address_validate(args) {
    const value = requireString(args.value, "value", 320).trim();
    const pieces = value.split("@");
    let valid = pieces.length === 2 && value.length <= 254;
    if (valid) {
      const [local, domain] = pieces;
      const labels = domain.split(".");
      valid = local.length > 0 && local.length <= 64 && !local.startsWith(".") && !local.endsWith(".") && !local.includes("..")
        && /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)
        && labels.length >= 2 && labels.every(label => label.length > 0 && label.length <= 63 && /^[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?$/i.test(label))
        && labels.at(-1).length >= 2;
    }
    return { ok: true, valid, normalized: valid ? value : null, note: "Syntax check only; no DNS or mailbox verification was performed." };
  },
  url_parse_safe(args) {
    const raw = requireString(args.url, "url", 2_048).trim();
    let parsed;
    try { parsed = new URL(raw); } catch { throw new Error("url must be an absolute HTTP or HTTPS URL."); }
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) throw new Error("Only absolute HTTP and HTTPS URLs are supported.");
    const queryKeys = [...new Set([...parsed.searchParams.keys()])].slice(0, 100);
    const hasCredentials = Boolean(parsed.username || parsed.password);
    const safeUrl = new URL(parsed.href);
    safeUrl.username = ""; safeUrl.password = ""; safeUrl.search = ""; safeUrl.hash = "";
    return { ok: true, protocol: parsed.protocol.slice(0, -1), hostname: parsed.hostname, port: parsed.port || null, pathname: parsed.pathname, queryKeys, hasCredentials, hasQuery: Boolean(parsed.search), hasFragment: Boolean(parsed.hash), sanitizedUrl: safeUrl.href };
  },
  query_string_parse(args) {
    const query = requireString(args.query, "query", 8_000, { empty: true }).replace(/^\?/, "");
    const params = new URLSearchParams(query);
    const pairs = [...params.entries()].slice(0, 200).map(([key, value]) => ({ key, value }));
    if ([...params].length > 200) throw new Error("Query string contains more than 200 pairs.");
    return { ok: true, pairs, count: pairs.length };
  },
  query_string_build(args) {
    if (!Array.isArray(args.pairs) || args.pairs.length > 100) throw new Error("pairs must contain at most 100 entries.");
    const params = new URLSearchParams();
    for (const pair of args.pairs) {
      if (!plainObject(pair)) throw new Error("Each query pair must be an object.");
      params.append(requireString(pair.key, "query key", 500, { empty: true }), requireString(pair.value, "query value", 1_000, { empty: true }));
    }
    return { ok: true, query: params.toString(), count: args.pairs.length };
  },
  mime_type_guess(args) {
    const filename = requireString(args.filename, "filename", 500).trim();
    const extension = filename.split(/[\\/]/).at(-1).split(".").at(-1).toLowerCase();
    const map = { txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json", xml: "application/xml", html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript", ts: "text/typescript", py: "text/x-python", lua: "text/x-lua", pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", zip: "application/zip", gz: "application/gzip", mp3: "audio/mpeg", wav: "audio/wav", mp4: "video/mp4", webm: "video/webm", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
    const known = Object.hasOwn(map, extension);
    return { ok: true, extension: extension === filename.toLowerCase() ? "" : extension, mimeType: known ? map[extension] : "application/octet-stream", known, note: "Extension-based guess only; file contents were not inspected." };
  },
  byte_size_format(args) {
    const bytes = requireInteger(args.bytes, "bytes", 0, Number.MAX_SAFE_INTEGER);
    const decimals = requireInteger(args.decimals, "decimals", 0, 6, 2);
    const units = (base, labels) => {
      let exponent = 0;
      while (exponent + 1 < labels.length && bytes >= base ** (exponent + 1)) exponent++;
      return { value: Number((bytes / (base ** exponent)).toFixed(decimals)), unit: labels[exponent] };
    };
    return { ok: true, bytes, si: units(1_000, ["B", "kB", "MB", "GB", "TB", "PB", "EB"]), iec: units(1_024, ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"]) };
  },
  percentage_calculate(args) {
    const operation = requireEnum(args.operation, "operation", ["percent_of", "value_as_percent", "percent_change", "percentage_point_difference"]);
    const first = requireNumber(args.first, "first"), second = requireNumber(args.second, "second");
    let result;
    if (operation === "percent_of") result = first * (second / 100);
    else if (operation === "value_as_percent") {
      if (second === 0) throw new Error("second cannot be zero when calculating a percentage of a total.");
      result = first / second * 100;
    } else if (operation === "percent_change") {
      if (first === 0) throw new Error("first cannot be zero for percentage change.");
      result = (second - first) / first * 100;
    } else result = second - first;
    if (!Number.isFinite(result)) throw new Error("Calculation exceeded finite numeric range.");
    return { ok: true, operation, result: Number(result.toFixed(8)), unit: operation === "percentage_point_difference" ? "percentage points" : operation === "percent_of" ? "value" : "percent" };
  },
  number_round(args) {
    const value = requireNumber(args.value, "value");
    const digits = requireInteger(args.digits, "digits", 0, 12, 0);
    const mode = requireEnum(args.mode, "mode", ["nearest", "floor", "ceil", "trunc"], "nearest");
    const factor = 10 ** digits;
    const scaled = value * factor;
    if (!Number.isFinite(scaled)) throw new Error("value is too large for the selected decimal precision.");
    const rounded = mode === "nearest" ? Math.round(scaled) : mode === "floor" ? Math.floor(scaled) : mode === "ceil" ? Math.ceil(scaled) : Math.trunc(scaled);
    const result = rounded / factor;
    return { ok: true, value: result, digits, mode };
  },
  ratio_simplify(args) {
    const first = BigInt(requireInteger(args.first, "first", -1_000_000_000_000, 1_000_000_000_000));
    const second = BigInt(requireInteger(args.second, "second", -1_000_000_000_000, 1_000_000_000_000));
    if (first === 0n && second === 0n) throw new Error("The 0:0 ratio is indeterminate.");
    if (second === 0n) throw new Error("The second ratio component cannot be zero.");
    const divisor = gcd(first, second);
    const sign = second < 0n ? -1n : 1n;
    const simplifiedFirst = first / divisor * sign;
    const simplifiedSecond = second / divisor * sign;
    return { ok: true, simplified: `${simplifiedFirst}:${simplifiedSecond}`, first: String(simplifiedFirst), second: String(simplifiedSecond), scale: String(divisor) };
  },
  date_difference(args) {
    const start = safeDate(args.start, "start"), end = safeDate(args.end, "end");
    const milliseconds = end - start;
    return { ok: true, start: new Date(start).toISOString(), end: new Date(end).toISOString(), milliseconds, hours: Number((milliseconds / 3_600_000).toFixed(6)), days: Number((milliseconds / 86_400_000).toFixed(6)), direction: milliseconds < 0 ? "end_before_start" : "end_after_start" };
  },
  unix_timestamp_convert(args) {
    const operation = requireEnum(args.operation, "operation", ["to_iso", "from_iso"]);
    const unit = requireEnum(args.unit, "unit", ["seconds", "milliseconds"], "seconds");
    const value = requireString(args.value, "value", 80).trim();
    if (operation === "to_iso") {
      if (!/^-?\d+(?:\.\d+)?$/.test(value)) throw new Error("to_iso requires a numeric Unix timestamp.");
      const milliseconds = Math.round(Number(value) * (unit === "seconds" ? 1_000 : 1));
      if (!Number.isFinite(milliseconds) || Math.abs(milliseconds) > 8.64e15) throw new Error("Timestamp is outside the supported Date range.");
      return { ok: true, iso: new Date(milliseconds).toISOString(), milliseconds, unit };
    }
    const timestamp = safeDate(value, "value");
    const result = unit === "seconds" ? timestamp / 1_000 : timestamp;
    return { ok: true, timestamp: Number(result.toFixed(unit === "seconds" ? 3 : 0)), unit };
  },
  business_days_count(args) {
    let start = utcDate(args.startDate, "startDate"), end = utcDate(args.endDate, "endDate");
    const includeEndpoints = requireBoolean(args.includeEndpoints, "includeEndpoints", true);
    const sign = end >= start ? 1 : -1;
    if (sign < 0) [start, end] = [end, start];
    const dayCount = (end - start) / 86_400_000;
    if (dayCount > 36_600) throw new Error("Date span cannot exceed 100 years.");
    let count = 0;
    for (let day = 0; day <= dayCount; day++) {
      if (!includeEndpoints && (day === 0 || day === dayCount)) continue;
      const weekday = new Date(start + day * 86_400_000).getUTCDay();
      if (weekday !== 0 && weekday !== 6) count++;
    }
    return { ok: true, businessDays: count * sign, includesEndpoints: includeEndpoints, note: "Weekends only; public holidays are not excluded." };
  },
  rgb_hex_convert(args) {
    const operation = requireEnum(args.operation, "operation", ["rgb_to_hex", "hex_to_rgb"]);
    if (operation === "rgb_to_hex") {
      const channels = ["red", "green", "blue"].map(key => requireInteger(args[key], key, 0, 255));
      const hex = `#${channels.map(value => value.toString(16).padStart(2, "0")).join("")}`;
      return { ok: true, hex, red: channels[0], green: channels[1], blue: channels[2] };
    }
    const rgb = colorChannels(args.hex, "hex");
    return { ok: true, hex: `#${rgb.map(value => value.toString(16).padStart(2, "0")).join("")}`, red: rgb[0], green: rgb[1], blue: rgb[2] };
  },
  color_contrast_ratio(args) {
    const foreground = colorChannels(args.foreground, "foreground"), background = colorChannels(args.background, "background");
    const first = relativeLuminance(foreground), second = relativeLuminance(background);
    const ratio = (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
    const rounded = Number(ratio.toFixed(4));
    return {
      ok: true,
      contrastRatio: rounded,
      passesAA: { normalText: ratio >= 4.5, largeText: ratio >= 3 },
      passesAAA: { normalText: ratio >= 7, largeText: ratio >= 4.5 },
    };
  },
  number_base_convert(args) {
    const value = requireString(args.value, "value", 500).trim();
    const fromBase = requireInteger(args.fromBase, "fromBase", 2, 36), toBase = requireInteger(args.toBase, "toBase", 2, 36);
    if (!/^-?[0-9a-z]+$/i.test(value)) throw new Error("value must contain only base digits and an optional leading minus.");
    const negative = value.startsWith("-");
    const digits = negative ? value.slice(1) : value;
    if (!digits || digits.length > 499) throw new Error("value has an invalid digit count.");
    let integerValue = 0n;
    for (const character of digits.toLowerCase()) {
      const digit = Number.parseInt(character, 36);
      if (!Number.isInteger(digit) || digit >= fromBase) throw new Error(`value contains a digit invalid for base ${fromBase}.`);
      integerValue = integerValue * BigInt(fromBase) + BigInt(digit);
    }
    if (negative) integerValue = -integerValue;
    return { ok: true, decimal: String(integerValue), converted: integerValue.toString(toBase), fromBase, toBase };
  },
  list_to_markdown(args) {
    if (!Array.isArray(args.items) || args.items.length < 1 || args.items.length > 100) throw new Error("items must contain 1-100 strings.");
    const items = args.items.map(item => markdownLiteralEscape(requireString(item, "item", 240).replace(/\r\n?/g, " ").replaceAll("\n", " ")));
    const style = requireEnum(args.style, "style", ["unordered", "ordered"], "unordered");
    const startNumber = requireInteger(args.startNumber, "startNumber", 1, 1_000_000, 1);
    const markdown = items.map((item, index) => style === "ordered" ? `${startNumber + index}. ${item}` : `- ${item}`).join("\n");
    return { ok: true, count: items.length, markdown };
  },
};

export async function executeAIProductivityTool(name, rawArgs) {
  if (!AI_PRODUCTIVITY_TOOL_NAMES.has(name)) throw new Error("Unknown productivity utility.");
  const args = requireObject(rawArgs);
  const handler = handlers[name];
  if (typeof handler !== "function") throw new Error("This productivity utility has no executor.");
  const result = await handler(args);
  let serialized;
  try { serialized = JSON.stringify(result); } catch { throw new Error("Utility output could not be serialized safely."); }
  if (!serialized || serialized.length > MAX_RESULT_CHARS) throw new Error("Utility output exceeded the supported size.");
  return result;
}
