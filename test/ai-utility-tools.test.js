import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_ADDITIONAL_UTILITY_TOOL_IDS,
  AI_NEW_UTILITY_TOOL_IDS,
  AI_UTILITY_TOOL_CANDIDATE_IDS,
  AI_UTILITY_TOOL_IDS,
  AI_UTILITY_TOOLS,
  executeAIUtilityTool,
} from "../functions/_lib/ai-utility-tools.js";
import { AI_PRODUCTIVITY_TOOL_IDS } from "../functions/_lib/ai-productivity-tools.js";
import {
  AI_CLIENT_TOOL_DEFINITIONS,
  AI_PROVIDER_TOOLS,
  AI_TOOLS,
  DIRECT_API_PROVIDER_TOOLS,
  FREE_API_PROVIDER_TOOLS,
  createAIStreamResponse,
} from "../functions/api/ai-chat.js";
import { EXTRA_BROWSER_TOOL_IDS } from "../cloudflare-pages/src/shared/nish-ai-browser-tools.js";
import { NISH_DEVTOOLS, NISH_DEVTOOL_BY_SLUG } from "../cloudflare-pages/src/shared/nish-devtools-catalog.js";

const EXPECTED_REGISTERED_IDS = Object.freeze([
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
  "text_slugify",
  "text_normalize_whitespace",
  "text_sort_lines",
  "text_dedupe_lines",
  "text_extract_unique_terms",
  "text_character_frequency",
  "text_word_count",
  "text_sentence_count",
  "text_truncate",
  "text_replace_literal",
  "text_line_diff",
  "text_regex_escape",
  "markdown_toc_generate",
  "markdown_table_format",
  "markdown_task_list_generate",
  "csv_to_json",
  "json_to_csv",
  "csv_select_columns",
  "csv_filter_rows",
  "csv_transpose",
  "json_pretty_print",
  "json_minify",
  "json_schema_infer",
  "json_pointer_get",
  "json_merge_patch",
  "json_array_sort",
  "json_rename_key",
  "json_key_case_convert",
  "json_array_group_by",
  "json_array_filter",
  "url_component_convert",
  "html_entity_convert",
  "base64_text_convert",
  "uuid_validate",
  "email_address_validate",
  "url_parse_safe",
  "query_string_parse",
  "query_string_build",
  "mime_type_guess",
  "byte_size_format",
  "percentage_calculate",
  "number_round",
  "ratio_simplify",
  "date_difference",
  "unix_timestamp_convert",
  "business_days_count",
  "rgb_hex_convert",
  "color_contrast_ratio",
  "number_base_convert",
  "list_to_markdown",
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

// These candidates also have browser DevTool counterparts. Ten are explicitly
// registered here as server-side tools so the stateless API and Telegram can use
// them without asking a browser session to run DevTool code.
const EXISTING_DEVTOOL_COVERAGE = Object.freeze({
  word_frequency_count: "word-frequency-analyzer",
  text_case_convert: "case-converter",
  reverse_text: ["word-order-reverser", "line-reverser", "upside-down-text"],
  palindrome_check: "palindrome-checker",
  text_wrap: "line-wrap-formatter",
  strip_html_tags: "html-to-plain-text-cleaner",
  json_flatten: "json-flattener",
  json_unflatten: "json-unflattener",
  yaml_to_json: "yaml-json",
  json_to_yaml: "yaml-json",
  csv_summarize: "csv-summary-stats",
  number_to_words: "number-words-speller",
  roman_numeral_convert: "roman-numeral-converter",
  ascii_art_text: "ascii-art-text-renderer",
  text_redact: "pii-redactor",
  statistics_summary: "statistics-mean-median-mode",
  bmi_calculate: "bmi-metric-calculator",
  json_diff: "json-diff-viewer",
  http_status_explain: "http-status-reference",
  semver_compare: "semver-comparator",
  semver_bump: "semver-bumper",
  sql_query_format: "sql-formatter",
  meeting_agenda_generate: "meeting-agenda-planner",
  project_timeline_draft: "project-milestone-map",
});

const EXERCISES = [
  {
    name: "string_similarity",
    args: { textA: "kitten", textB: "sitting" },
    invalid: { textA: "x".repeat(2_001), textB: "x" },
    verify: result => { assert.equal(result.distance, 3); assert.equal(result.similarity, 0.571429); assert.equal(result.similarityPercent, 57.14); },
  },
  {
    name: "words_to_number",
    args: { words: "one hundred and six" },
    invalid: { words: "about a dozen" },
    verify: result => assert.equal(result.number, 106),
  },
  {
    name: "matrix_operations",
    args: { operation: "add", matrixA: [[1, 2], [3, 4]], matrixB: [[5, 6], [7, 8]] },
    invalid: { operation: "add", matrixA: [[1, 2]], matrixB: [[3], [4]] },
    verify: result => assert.deepEqual(result.matrix, [[6, 8], [10, 12]]),
  },
  {
    name: "prime_check",
    args: { number: 97 },
    invalid: { number: 1.5 },
    verify: result => assert.equal(result.prime, true),
  },
  {
    name: "prime_factorize",
    args: { number: 360 },
    invalid: { number: 1 },
    verify: result => assert.deepEqual(result.factors, [{ prime: 2, exponent: 3 }, { prime: 3, exponent: 2 }, { prime: 5, exponent: 1 }]),
  },
  {
    name: "gcd_lcm",
    args: { values: [12, 18] },
    invalid: { values: [12] },
    verify: result => { assert.equal(result.gcd, "6"); assert.equal(result.lcm, "36"); },
  },
  {
    name: "env_var_name_validate",
    args: { name: "VALID_NAME_2" },
    invalid: { name: "2INVALID" },
    verify: result => assert.equal(result.valid, true),
    verifyInvalid: result => { assert.equal(result.ok, true); assert.equal(result.valid, false); },
  },
  {
    name: "markdown_lint",
    args: { markdown: "# Title\n\nText\n" },
    invalid: { markdown: "x".repeat(24_001) },
    verify: result => { assert.equal(result.ok, true); assert.equal(result.checkedLines, 4); },
  },
  {
    name: "regex_generate_from_examples",
    args: { positiveExamples: ["item-101-end", "item-202-end"], negativeExamples: ["other-101-end"] },
    invalid: { positiveExamples: [] },
    verify: result => { assert.equal(typeof result.pattern, "string"); assert.ok(result.pattern.length > 0); },
  },
  {
    name: "lorem_ipsum_code",
    args: { language: "javascript", lines: 2 },
    invalid: { language: "javascript; run code", lines: 2 },
    verify: result => { assert.equal(result.lines, 2); assert.equal(result.codeComments.split("\n").length, 2); assert.ok(result.codeComments.toLowerCase().includes("placeholder")); },
  },
  {
    name: "swot_analysis_draft",
    args: { context: "A small local tutoring service", strengths: ["Flexible hours"], weaknesses: [], opportunities: [], threats: [] },
    invalid: { context: "A local service", strengths: [7], weaknesses: [], opportunities: [], threats: [] },
    verify: result => { assert.deepEqual(result.strengths, ["Flexible hours"]); assert.deepEqual(result.threats, []); },
  },
  {
    name: "pricing_tier_compare",
    args: { tiers: [
      { name: "Basic", price: 5, currency: "USD", billingPeriod: "month", features: ["Email support"] },
      { name: "Plus", price: 10, currency: "USD", billingPeriod: "month", features: ["Priority support"] },
    ] },
    invalid: { tiers: [
      { name: "Basic", price: -5, currency: "USD", billingPeriod: "month", features: [] },
      { name: "Plus", price: 10, currency: "USD", billingPeriod: "month", features: [] },
    ] },
    verify: result => { assert.equal(result.comparableOnListedPrice, true); assert.equal(result.lowestListedPrice, 5); },
  },
  {
    name: "email_subject_line_suggest",
    args: { keyMessage: "Schedule update", audience: "Team", tone: "friendly" },
    invalid: { keyMessage: "  " },
    verify: result => { assert.ok(result.subjects.includes("Schedule update")); assert.ok(result.subjects.length <= 5); },
  },
  {
    name: "risk_register_draft",
    args: { risks: [{ name: "Supplier delay", likelihood: 3, impact: 4, mitigation: "Keep a backup supplier", owner: "Operations" }] },
    invalid: { risks: [{ name: "Supplier delay", likelihood: 6, impact: 4, mitigation: "" }] },
    verify: result => assert.equal(result.risks[0].score, 12),
  },
  {
    name: "okr_draft_assist",
    args: { objective: "Improve onboarding", keyResults: ["Reduce median completion time to the supplied target"] },
    invalid: { objective: "Improve onboarding", keyResults: [] },
    verify: result => { assert.equal(result.objective, "Improve onboarding"); assert.equal(result.owner, "Not supplied"); },
  },
  {
    name: "customer_persona_draft",
    args: { evidence: "Interview notes say new customers need simpler setup.", goals: ["Finish setup quickly"], painPoints: ["Unclear first steps"], behaviors: [], constraints: [] },
    invalid: { evidence: "  ", goals: [], painPoints: [], behaviors: [], constraints: [] },
    verify: result => { assert.deepEqual(result.goals, ["Finish setup quickly"]); assert.equal(result.personaName, "Not supplied"); },
  },
  {
    name: "elevator_pitch_draft",
    args: { product: "Setup Guide", audience: "small teams", problem: "new tools take time to configure", solution: "a step-by-step checklist", differentiator: "it uses the team's own requirements" },
    invalid: { product: "", audience: "small teams", problem: "a problem", solution: "a solution", differentiator: "a difference" },
    verify: result => { assert.match(result.pitch, /small teams/); assert.match(result.pitch, /user-supplied differentiator/); },
  },
  {
    name: "competitive_feature_matrix",
    args: { products: [
      { name: "A", features: [{ feature: "Offline mode", status: "yes" }] },
      { name: "B", features: [{ feature: "Offline mode", status: "unknown" }] },
    ] },
    invalid: { products: [
      { name: "A", features: [{ feature: "Offline mode", status: "mostly" }] },
      { name: "B", features: [] },
    ] },
    verify: result => assert.deepEqual(result.featureMatrix[0], { feature: "Offline mode", products: [{ name: "A", status: "yes" }, { name: "B", status: "unknown" }] }),
  },
  {
    name: "text_case_convert",
    args: { text: "Hello world", style: "snake" },
    invalid: { text: "Hello world", style: "unknown" },
    verify: result => assert.equal(result.text, "hello_world"),
  },
  {
    name: "reverse_text",
    args: { text: "one two three", mode: "words" },
    invalid: { text: "one two", mode: "paragraphs" },
    verify: result => assert.equal(result.text, "three two one"),
  },
  {
    name: "palindrome_check",
    args: { text: "A man, a plan, a canal: Panama" },
    invalid: { text: "   " },
    verify: result => assert.equal(result.isPalindrome, true),
  },
  {
    name: "text_wrap",
    args: { text: "One two three four five", width: 10 },
    invalid: { text: "Some words", width: 5 },
    verify: result => assert.ok(result.text.split("\n").every(line => Array.from(line).length <= 10)),
  },
  {
    name: "json_flatten",
    args: { json: '{"name":"Ada","scores":[1,2]}' },
    invalid: { json: "not-json" },
    verify: result => { assert.equal(result.envelope.format, "nish-flat-json-v1"); assert.equal(JSON.parse(result.flattened).entries.length, 3); },
  },
  {
    name: "json_unflatten",
    args: { flattened: '{"format":"nish-flat-json-v1","rootType":"object","containers":[{"path":[],"kind":"object"}],"entries":[{"path":["name"],"value":"Ada"}]}' },
    invalid: { flattened: "{}" },
    verify: result => assert.equal(JSON.stringify(result.value), '{"name":"Ada"}'),
  },
  {
    name: "yaml_to_json",
    args: { yaml: "name: Ada\nactive: true" },
    invalid: { yaml: "name: [unterminated" },
    verify: result => assert.deepEqual(JSON.parse(result.json), { name: "Ada", active: true }),
  },
  {
    name: "json_to_yaml",
    args: { json: '{"name":"Ada","active":true}' },
    invalid: { json: "{invalid" },
    verify: result => { assert.match(result.yaml, /name: Ada/); assert.match(result.yaml, /active: true/); },
  },
  {
    name: "csv_summarize",
    args: { csv: "Name,Score\nAda,10\nLin,20" },
    invalid: { csv: "" },
    verify: result => { assert.equal(result.dataRows, 2); assert.equal(result.columns[1].mean, 15); },
  },
  {
    name: "json_diff",
    args: { before: '{"name":"Ada","count":1}', after: '{"name":"Ada","count":2}' },
    invalid: { before: "{}", after: "not-json" },
    verify: result => assert.deepEqual(result.differences, [{ path: "/count", kind: "changed", before: "1", after: "2" }]),
  },
  {
    name: "word_frequency_count",
    args: { text: "Hello world hello, world! Hello." },
    invalid: { text: "x".repeat(20_001) },
    verify: result => { assert.equal(result.totalWords, 5); assert.deepEqual(result.frequencies[0], { word: "hello", count: 3, percentage: 60 }); },
  },
  {
    name: "strip_html_tags",
    args: { html: "<h1>Hello</h1><script>secret()</script><p>World</p>" },
    invalid: { html: "x".repeat(24_001) },
    verify: result => { assert.match(result.text, /Hello/); assert.match(result.text, /World/); assert.doesNotMatch(result.text, /secret/); },
  },
  {
    name: "number_to_words",
    args: { number: 1205 },
    invalid: { number: 1.5 },
    verify: result => assert.match(result.words, /one thousand two hundred five/i),
  },
  {
    name: "roman_numeral_convert",
    args: { operation: "to_number", value: "XLIX" },
    invalid: { operation: "to_number", value: "IIII" },
    verify: result => assert.equal(result.number, 49),
  },
  {
    name: "ascii_art_text",
    args: { text: "HI", fill: "#" },
    invalid: { text: "♥", fill: "#" },
    verify: result => { assert.ok(Array.isArray(result.rows)); assert.equal(result.rows.length, 5); },
  },
  {
    name: "text_redact",
    args: { text: "Email ada@example.test", patterns: ["email"] },
    invalid: { text: "sample", patterns: ["unknown"] },
    verify: result => { assert.doesNotMatch(result.text, /ada@example\.test/); assert.ok(result.redactionCounts.email >= 1); },
  },
  {
    name: "statistics_summary",
    args: { values: [1, 2, 2, 5] },
    invalid: { values: [] },
    verify: result => { assert.equal(result.count, 4); assert.equal(result.mean, 2.5); },
  },
  {
    name: "bmi_calculate",
    args: { weightKg: 70, heightCm: 175 },
    invalid: { weightKg: 1, heightCm: 175 },
    verify: result => assert.equal(result.bmi, 22.9),
  },
  {
    name: "http_status_explain",
    args: { status: 404 },
    invalid: { status: 99 },
    verify: result => assert.match(result.description, /matching resource/i),
  },
  {
    name: "semver_compare",
    args: { versionA: "1.2.0", versionB: "1.2.0-rc.1" },
    invalid: { versionA: "1.2", versionB: "1.2.0" },
    verify: result => assert.equal(result.comparison, 1),
  },
  {
    name: "semver_bump",
    args: { version: "v1.2.3-rc.1", part: "patch" },
    invalid: { version: "1.2", part: "patch" },
    verify: result => assert.equal(result.version, "v1.2.4"),
  },
  {
    name: "sql_query_format",
    args: { sql: "select id,name from users where active=1 order by name" },
    invalid: { sql: "" },
    verify: result => { assert.match(result.sql, /SELECT/i); assert.match(result.sql, /ORDER BY/i); },
  },
  {
    name: "meeting_agenda_generate",
    args: { title: "Launch", goal: "Plan release", durationMinutes: 45, topics: ["Status", "Risks"] },
    invalid: { title: "Launch", goal: "Plan release", durationMinutes: 45, topics: [] },
    verify: result => { assert.equal(result.agenda.length, 2); assert.equal(result.agenda[0].minutes + result.agenda[1].minutes, 45); },
  },
  {
    name: "project_timeline_draft",
    args: { tasks: [{ name: "Design", durationDays: 2 }, { name: "Build", durationDays: 3 }], startDate: "2024-02-28" },
    invalid: { tasks: [] },
    verify: result => { assert.equal(result.totalDurationDays, 5); assert.equal(result.timeline[1].startDate, "2024-03-01"); },
  },
  {
    name: "date_add_calendar_days",
    args: { date: "2024-02-28", days: 2 },
    invalid: { date: "2025-02-29", days: 1 },
    verify: result => assert.equal(result.resultDate, "2024-03-01"),
  },
  {
    name: "date_calendar_info",
    args: { date: "2024-02-29" },
    invalid: { date: "0000-01-01" },
    verify: result => { assert.equal(result.weekday, "Thursday"); assert.equal(result.dayOfYear, 60); assert.equal(result.daysInMonth, 29); assert.equal(result.leapYear, true); },
  },
  {
    name: "duration_format",
    args: { milliseconds: 90_061_007 },
    invalid: { milliseconds: -1 },
    verify: result => { assert.deepEqual(result.components, { days: 1, hours: 1, minutes: 1, seconds: 1, milliseconds: 7 }); assert.equal(result.formatted, "1 day, 1 hour, 1 minute, 1 second, 7 milliseconds"); },
  },
  {
    name: "text_extract_emails",
    args: { text: "ADA@example.test and ada@example.test plus bob@example.test" },
    invalid: { text: "contact ada@example.test", maxResults: 0 },
    verify: result => assert.deepEqual(result.addresses, ["ADA@example.test", "bob@example.test"]),
  },
  {
    name: "url_query_redact",
    args: { url: "https://example.test/path?token=secret&view=compact#fragment", additionalNames: ["view"] },
    invalid: { url: "https://user:pass@example.test/path?token=secret" },
    verify: result => { assert.match(result.sanitizedUrl, /token=REDACTED/); assert.match(result.sanitizedUrl, /view=REDACTED/); assert.equal(result.removedFragment, true); assert.doesNotMatch(result.sanitizedUrl, /fragment|secret/); },
  },
  {
    name: "json_sort_keys",
    args: { json: '{"z":1,"nested":{"b":2,"a":1},"a":3}' },
    invalid: { json: "not-json" },
    verify: result => assert.equal(result.json, '{\n  "a": 3,\n  "nested": {\n    "a": 1,\n    "b": 2\n  },\n  "z": 1\n}'),
  },
];

test("utility candidates are completely audited and only distinct tools are registered across routes", () => {
  assert.equal(AI_UTILITY_TOOL_CANDIDATE_IDS.length, 98);
  assert.equal(new Set(AI_UTILITY_TOOL_CANDIDATE_IDS).size, AI_UTILITY_TOOL_CANDIDATE_IDS.length, "candidate IDs are unique");
  assert.deepEqual(AI_UTILITY_TOOL_IDS, EXPECTED_REGISTERED_IDS);
  assert.deepEqual(AI_UTILITY_TOOLS.map(tool => tool.function.name), AI_UTILITY_TOOL_IDS);
  assert.equal(new Set(AI_UTILITY_TOOL_IDS).size, AI_UTILITY_TOOL_IDS.length);

  assert.deepEqual(AI_ADDITIONAL_UTILITY_TOOL_IDS, EXPECTED_REGISTERED_IDS.slice(18, 28));
  assert.equal(AI_ADDITIONAL_UTILITY_TOOL_IDS.length, 10, "the original ten server utilities remain registered");
  assert.deepEqual(AI_PRODUCTIVITY_TOOL_IDS, EXPECTED_REGISTERED_IDS.slice(28, 78));
  assert.equal(AI_PRODUCTIVITY_TOOL_IDS.length, 50, "the requested 50 productivity utilities are registered");
  assert.deepEqual(AI_NEW_UTILITY_TOOL_IDS, EXPECTED_REGISTERED_IDS.slice(78));
  assert.equal(AI_NEW_UTILITY_TOOL_IDS.length, 20, "twenty distinct additional utilities are registered");
  const selectedAdditionalIds = new Set([...AI_ADDITIONAL_UTILITY_TOOL_IDS, ...AI_NEW_UTILITY_TOOL_IDS]);
  const coveredButNotRegistered = Object.keys(EXISTING_DEVTOOL_COVERAGE).filter(candidate => !selectedAdditionalIds.has(candidate));
  assert.deepEqual(
    [...AI_UTILITY_TOOL_CANDIDATE_IDS].sort(),
    [...AI_UTILITY_TOOL_IDS, ...coveredButNotRegistered].sort(),
    "every candidate is either a registered server tool or covered by an existing DevTool",
  );
  for (const [candidate, configuredSlugs] of Object.entries(EXISTING_DEVTOOL_COVERAGE)) {
    const devtoolSlugs = Array.isArray(configuredSlugs) ? configuredSlugs : [configuredSlugs];
    for (const devtoolSlug of devtoolSlugs) {
      assert.ok(NISH_DEVTOOL_BY_SLUG.has(devtoolSlug), `${candidate} is covered by ${devtoolSlug}`);
    }
    assert.equal(AI_UTILITY_TOOL_IDS.includes(candidate), selectedAdditionalIds.has(candidate), `${candidate} is registered when selected for server/API/Telegram use`);
  }

  const serverNames = AI_TOOLS.map(tool => tool.function.name);
  const providerNames = AI_PROVIDER_TOOLS.map(tool => tool.function.name);
  const directNames = DIRECT_API_PROVIDER_TOOLS.map(tool => tool.function.name);
  const freeNames = FREE_API_PROVIDER_TOOLS.map(tool => tool.function.name);
  for (const [label, names] of [
    ["server", serverNames], ["combined provider", providerNames], ["direct API", directNames], ["Free AI", freeNames],
  ]) {
    assert.equal(new Set(names).size, names.length, `${label} registry has no duplicate function names`);
    for (const name of AI_UTILITY_TOOL_IDS) assert.equal(names.filter(item => item === name).length, 1, `${name} is listed once in ${label}`);
  }
  for (const name of AI_UTILITY_TOOL_IDS) {
    assert.equal(AI_CLIENT_TOOL_DEFINITIONS.some(tool => tool.function.name === name), false, `${name} is not a browser/client tool`);
    assert.equal(EXTRA_BROWSER_TOOL_IDS.includes(name), false, `${name} is not duplicated in the browser registry`);
    assert.equal(NISH_DEVTOOL_BY_SLUG.has(name.replaceAll("_", "-")), false, `${name} is not duplicated in the DevTools slug catalog`);
  }

  // Existing server/browser registries already cover neighboring requested work.
  for (const name of ["compare_unit_prices", "convert_units", "fetch_public_json"]) {
    assert.ok(serverNames.includes(name), `${name} remains served by the server tool catalog`);
  }
  for (const name of ["cron_schedule_explain", "csv_analyze_convert", "regex_test_extract", "json_transform_query"]) {
    assert.ok(EXTRA_BROWSER_TOOL_IDS.includes(name), `${name} remains served by the browser tool catalog`);
  }
});

test("website requests expose only intent-matched utilities and stay within the provider tool cap", async () => {
  const requests = [
    ["string_similarity", "Compare the string similarity of kitten and sitting."],
    ["words_to_number", "Convert the English number words one hundred and six to an integer."],
    ["matrix_operations", "Add these matrices: [[1, 2]] and [[3, 4]]."],
    ["prime_check", "Check whether 97 is prime."],
    ["prime_factorize", "Prime factorize 360."],
    ["gcd_lcm", "Calculate the GCD and LCM of 12 and 18."],
    ["env_var_name_validate", "Validate this environment variable name: VALID_NAME."],
    ["markdown_lint", "Lint this Markdown style: # Title"],
    ["regex_generate_from_examples", "Generate a regex from these examples: item-1-end and item-2-end."],
    ["lorem_ipsum_code", "Make placeholder code comments in JavaScript."],
    ["swot_analysis_draft", "Draft a SWOT analysis from these facts."],
    ["pricing_tier_compare", "Compare these pricing tiers."],
    ["email_subject_line_suggest", "Suggest email subject lines for this message."],
    ["risk_register_draft", "Format this risk register."],
    ["okr_draft_assist", "Draft an OKR objective and key results."],
    ["customer_persona_draft", "Create a customer persona draft from this evidence."],
    ["elevator_pitch_draft", "Write an elevator pitch for this product."],
    ["competitive_feature_matrix", "Build a competitive feature matrix from these products."],
    ["word_frequency_count", "Count the most frequent words in this paragraph."],
    ["strip_html_tags", "Remove HTML tags from this snippet."],
    ["number_to_words", "Spell out this integer in English words."],
    ["roman_numeral_convert", "Convert 49 to a Roman numeral."],
    ["ascii_art_text", "Create an ASCII banner for this title."],
    ["text_redact", "Redact phone numbers and email addresses from this text."],
    ["statistics_summary", "Calculate descriptive statistics for these numbers."],
    ["bmi_calculate", "Calculate BMI from weight and height."],
    ["http_status_explain", "What does HTTP 404 mean?"],
    ["semver_compare", "Compare these semantic versions."],
    ["semver_bump", "Bump the patch version."],
    ["sql_query_format", "Format this SQL query."],
    ["meeting_agenda_generate", "Generate a meeting agenda from these topics."],
    ["project_timeline_draft", "Draft a project timeline from these tasks and durations."],
    ["date_add_calendar_days", "Add 3 calendar days to this date."],
    ["date_calendar_info", "Find the weekday for this date."],
    ["duration_format", "Format this elapsed duration in milliseconds."],
    ["text_extract_emails", "Extract email addresses from this text."],
    ["url_query_redact", "Redact the token query parameter in this URL."],
    ["json_sort_keys", "Sort JSON object keys alphabetically."],
    ["text_case_convert", "Convert this phrase to snake_case."],
    ["reverse_text", "Reverse the words in this text: one two three."],
    ["palindrome_check", "Is racecar a palindrome?"],
    ["text_wrap", "Wrap this text to a fixed line width."],
    ["json_flatten", "Flatten this JSON object."],
    ["json_unflatten", "Unflatten this JSON envelope."],
    ["yaml_to_json", "Convert this YAML to JSON."],
    ["json_to_yaml", "Convert this JSON to YAML."],
    ["csv_summarize", "Summarize this CSV data."],
    ["json_diff", "Diff these JSON documents."],
  ];
  for (const [expectedName, intent] of requests) {
    let body;
    const response = await createAIStreamResponse({
      messages: [{ role: "user", content: intent }],
      currentUserRequest: intent,
      env: { BAZAARLINK_API_KEY: "utility-intent-test-key" },
      providerHealthStore: new Map(),
      fetchImpl: async (_url, options) => {
        body = JSON.parse(options.body);
        return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "Acknowledged." }, finish_reason: "stop" }] })}\\n\\ndata: [DONE]\\n\\n`, {
          headers: { "content-type": "text/event-stream" },
        });
      },
    });
    assert.equal(response.status, 200);
    await response.text();
    const selected = body.tools.map(tool => tool.function.name).filter(name => AI_UTILITY_TOOL_IDS.includes(name));
    assert.deepEqual(selected, [expectedName], `${expectedName} is offered only for its matching user intent`);
    assert.ok(body.tools.length <= 100, "the website tool request remains within the provider's 100-tool cap");
  }

  const combinedIntent = requests.map(([, intent]) => intent).join(" ");
  let combinedBody;
  const combined = await createAIStreamResponse({
    messages: [{ role: "user", content: combinedIntent }],
    currentUserRequest: combinedIntent,
    env: { BAZAARLINK_API_KEY: "utility-cap-test-key" },
    providerHealthStore: new Map(),
    fetchImpl: async (_url, options) => {
      combinedBody = JSON.parse(options.body);
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "Acknowledged." }, finish_reason: "stop" }] })}\\n\\ndata: [DONE]\\n\\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  await combined.text();
  const selectedUtilities = combinedBody.tools.map(tool => tool.function.name).filter(name => AI_UTILITY_TOOL_IDS.includes(name));
  assert.ok(selectedUtilities.length <= 6, "unrequested-by-cap utilities are withheld rather than exceeding the provider limit");
  assert.ok(combinedBody.tools.length <= 100);
});

test("original stateless utilities return bounded results and reject malformed inputs", async () => {
  const originalUtilityIds = AI_UTILITY_TOOL_IDS.filter(name => !AI_PRODUCTIVITY_TOOL_IDS.includes(name));
  assert.deepEqual(EXERCISES.map(exercise => exercise.name).sort(), [...originalUtilityIds].sort());
  for (const exercise of EXERCISES) {
    const result = await executeAIUtilityTool(exercise.name, exercise.args);
    assert.equal(result?.ok, true, `${exercise.name} returns a success envelope`);
    assert.doesNotThrow(() => JSON.stringify(result), `${exercise.name} returns serializable JSON`);
    exercise.verify(result);
    if (exercise.verifyInvalid) {
      const invalidResult = await executeAIUtilityTool(exercise.name, exercise.invalid);
      exercise.verifyInvalid(invalidResult);
    } else {
      await assert.rejects(
        executeAIUtilityTool(exercise.name, exercise.invalid),
        error => error instanceof Error && Boolean(error.message),
        `${exercise.name} rejects malformed or out-of-range input instead of fabricating a result`,
      );
    }
    await assert.rejects(executeAIUtilityTool(exercise.name, {}), Error, `${exercise.name} rejects missing required input`);
  }
  await assert.rejects(executeAIUtilityTool("not_registered", {}), /Unknown stateless utility/);
  await assert.rejects(executeAIUtilityTool("string_similarity", null), /Tool arguments must be an object/);
});
