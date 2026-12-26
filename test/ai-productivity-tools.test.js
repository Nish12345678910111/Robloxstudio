import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_PRODUCTIVITY_TOOLS,
  AI_PRODUCTIVITY_TOOL_IDS,
  AI_PRODUCTIVITY_TOOL_INTENT_PATTERNS,
} from "../functions/_lib/ai-productivity-tools.js";
import { AI_UTILITY_TOOL_IDS, executeAIUtilityTool } from "../functions/_lib/ai-utility-tools.js";
import {
  AI_PROVIDER_TOOLS,
  AI_TOOLS,
  DIRECT_API_PROVIDER_TOOLS,
  FREE_API_PROVIDER_TOOLS,
  createAIStreamResponse,
} from "../functions/api/ai-chat.js";

const exercises = [
  { name: "text_slugify", args: { text: "Hello, café!" }, invalid: { text: "ok", separator: "/" }, verify: result => assert.equal(result.slug, "hello-cafe") },
  { name: "text_normalize_whitespace", args: { text: "  one   two\r\n three  ", mode: "collapse" }, invalid: { text: "x", mode: "words" }, verify: result => assert.equal(result.text, "one two three") },
  { name: "text_sort_lines", args: { text: "c\na\nb" }, invalid: { text: "a", direction: "sideways" }, verify: result => assert.equal(result.text, "a\nb\nc") },
  { name: "text_dedupe_lines", args: { text: "A\nb\na" }, invalid: { text: "a", caseSensitive: "false" }, verify: result => { assert.equal(result.text, "A\nb"); assert.equal(result.removedLines, 1); } },
  { name: "text_extract_unique_terms", args: { text: "Apple apple pear", maxTerms: 2 }, invalid: { text: "apple", minimumLength: 0 }, verify: result => assert.deepEqual(result.terms[0], { term: "apple", count: 2 }) },
  { name: "text_character_frequency", args: { text: "aba", unit: "code_point", topN: 1 }, invalid: { text: "a", unit: "byte" }, verify: result => assert.deepEqual(result.entries, [{ character: "a", count: 2 }]) },
  { name: "text_word_count", args: { text: "Hi, there!" }, invalid: { text: "x".repeat(24_001) }, verify: result => { assert.equal(result.words, 2); assert.equal(result.utf8Bytes, 10); } },
  { name: "text_sentence_count", args: { text: "One. Two!" }, invalid: { text: "x".repeat(24_001) }, verify: result => assert.equal(result.count, 2) },
  { name: "text_truncate", args: { text: "hello world", maxUnits: 5 }, invalid: { text: "x", maxUnits: 0 }, verify: result => assert.equal(result.text, "hello…") },
  { name: "text_replace_literal", args: { text: "a+b a+b", search: "a+b", replacement: "x" }, invalid: { text: "abc", search: "", replacement: "x" }, verify: result => { assert.equal(result.text, "x x"); assert.equal(result.replacements, 2); } },
  { name: "text_line_diff", args: { before: "a\nb", after: "a\nc" }, invalid: { before: Array.from({ length: 201 }, () => "x").join("\n"), after: "x" }, verify: result => { assert.equal(result.equal, false); assert.equal(result.changes.length, 2); } },
  { name: "text_regex_escape", args: { text: "a+b?" }, invalid: { text: "x".repeat(4_001) }, verify: result => assert.equal(result.escaped, "a\\+b\\?") },
  { name: "markdown_toc_generate", args: { markdown: "# A\n## B\n```md\n### ignored\n```\n# A" }, invalid: { markdown: "# X", minLevel: 5, maxLevel: 2 }, verify: result => assert.deepEqual(result.headings.map(item => item.slug), ["a", "b", "a-1"]) },
  { name: "markdown_table_format", args: { headers: ["Name", "Note"], rows: [["Ada", "x|y"]] }, invalid: { headers: ["A", "B"], rows: [["only one"]] }, verify: result => assert.match(result.markdown, /x\\\|y/) },
  { name: "markdown_task_list_generate", args: { items: ["Plan", "Ship"], completedIndexes: [1] }, invalid: { items: ["A", "B"], completedIndexes: [0, 0] }, verify: result => assert.equal(result.markdown, "- [ ] Plan\n- [x] Ship") },
  { name: "csv_to_json", args: { csv: "name,score\nAda,10" }, invalid: { csv: "name,score\nAda" }, verify: result => assert.deepEqual(result.records, [{ name: "Ada", score: "10" }]) },
  { name: "json_to_csv", args: { json: '[{"name":"Ada","score":10}]' }, invalid: { json: "[1,2]" }, verify: result => assert.equal(result.csv, "name,score\r\nAda,10") },
  { name: "csv_select_columns", args: { csv: "a,b\n1,2", columns: ["b"] }, invalid: { csv: "a,b\n1,2", columns: ["missing"] }, verify: result => assert.equal(result.csv, "b\r\n2") },
  { name: "csv_filter_rows", args: { csv: "n\n2\n20", column: "n", operator: "gt", value: "10" }, invalid: { csv: "n\nx", column: "n", operator: "gt", value: "1" }, verify: result => assert.equal(result.csv, "n\r\n20") },
  { name: "csv_transpose", args: { csv: "name,score\nAda,10" }, invalid: { csv: "a,b\n1" }, verify: result => assert.equal(result.csv, "name,Ada\r\nscore,10") },
  { name: "json_pretty_print", args: { json: '{"a":1}' }, invalid: { json: "{bad" }, verify: result => assert.equal(result.json, '{\n  "a": 1\n}') },
  { name: "json_minify", args: { json: '{ "a" : 1 }' }, invalid: { json: "not json" }, verify: result => assert.equal(result.json, '{"a":1}') },
  { name: "json_schema_infer", args: { json: '[{"id":1,"name":"Ada"},{"id":2,"active":true}]' }, invalid: { json: "not json" }, verify: result => { assert.deepEqual(result.schema.items.required, ["id"]); assert.equal(result.schema.items.properties.active.type, "boolean"); } },
  { name: "json_pointer_get", args: { json: '{"items":[{"name":"Ada"}]}', pointer: "/items/0/name" }, invalid: { json: "{}", pointer: "items/0" }, verify: result => { assert.equal(result.found, true); assert.equal(result.value, "Ada"); } },
  { name: "json_merge_patch", args: { target: '{"a":1,"nested":{"x":1,"y":2}}', patch: '{"a":null,"nested":{"y":3}}' }, invalid: { target: "{}", patch: "{bad" }, verify: result => assert.deepEqual(result.value, { nested: { x: 1, y: 3 } }) },
  { name: "json_array_sort", args: { json: '[{"n":2},{"n":1}]', pointer: "/n", type: "number" }, invalid: { json: '[{"n":2}]', pointer: "/missing" }, verify: result => assert.deepEqual(result.values.map(item => item.n), [1, 2]) },
  { name: "json_rename_key", args: { json: '{"old":1}', parentPointer: "", oldKey: "old", newKey: "new" }, invalid: { json: '{"old":1,"new":2}', parentPointer: "", oldKey: "old", newKey: "new" }, verify: result => assert.deepEqual(result.value, { new: 1 }) },
  { name: "json_key_case_convert", args: { json: '{"userName":"Ada","items":[{"item_id":1}]}', style: "snake" }, invalid: { json: '{"fooBar":1,"foo_bar":2}', style: "snake" }, verify: result => assert.deepEqual(result.value, { user_name: "Ada", items: [{ item_id: 1 }] }) },
  { name: "json_array_group_by", args: { json: '[{"k":"a"},{"k":"b"},{"k":"a"}]', pointer: "/k" }, invalid: { json: "[]", pointer: "/k", maxGroups: 0 }, verify: result => assert.equal(result.groupCount, 2) },
  { name: "json_array_filter", args: { json: '[{"n":1},{"n":3}]', pointer: "/n", operator: "gt", expectedJson: "2" }, invalid: { json: "[]", pointer: "/n", operator: "equals", expectedJson: "bad" }, verify: result => assert.deepEqual(result.values, [{ n: 3 }]) },
  { name: "url_component_convert", args: { operation: "encode", value: "a b" }, invalid: { operation: "decode", value: "%ZZ" }, verify: result => assert.equal(result.value, "a%20b") },
  { name: "html_entity_convert", args: { operation: "escape", value: "<b>&" }, invalid: { operation: "render", value: "x" }, verify: result => assert.equal(result.value, "&lt;b&gt;&amp;") },
  { name: "base64_text_convert", args: { operation: "encode", value: "hi" }, invalid: { operation: "decode", value: "not-base64" }, verify: result => assert.equal(result.base64, "aGk=") },
  { name: "uuid_validate", args: { value: "123e4567-e89b-42d3-a456-426614174000" }, invalid: { value: "not-a-uuid" }, verify: result => assert.equal(result.valid, true), verifyInvalid: result => assert.equal(result.valid, false) },
  { name: "email_address_validate", args: { value: "ada@example.com" }, invalid: { value: "not-an-email" }, verify: result => assert.equal(result.valid, true), verifyInvalid: result => assert.equal(result.valid, false) },
  { name: "url_parse_safe", args: { url: "https://user:pass@example.com/path?token=secret#fragment" }, invalid: { url: "ftp://example.com/file" }, verify: result => { assert.equal(result.sanitizedUrl, "https://example.com/path"); assert.equal(JSON.stringify(result).includes("secret"), false); } },
  { name: "query_string_parse", args: { query: "?a=1&a=2" }, invalid: { query: "x".repeat(8_001) }, verify: result => { assert.equal(result.count, 2); assert.equal(result.pairs[1].value, "2"); } },
  { name: "query_string_build", args: { pairs: [{ key: "q", value: "a b" }, { key: "q", value: "x" }] }, invalid: { pairs: [3] }, verify: result => assert.equal(result.query, "q=a+b&q=x") },
  { name: "mime_type_guess", args: { filename: "image.png" }, invalid: { filename: "unknown.extension" }, verify: result => assert.equal(result.mimeType, "image/png"), verifyInvalid: result => assert.equal(result.known, false) },
  { name: "byte_size_format", args: { bytes: 1_024 }, invalid: { bytes: -1 }, verify: result => { assert.deepEqual(result.iec, { value: 1, unit: "KiB" }); assert.equal(result.si.unit, "kB"); } },
  { name: "percentage_calculate", args: { operation: "percent_change", first: 80, second: 100 }, invalid: { operation: "percent_change", first: 0, second: 10 }, verify: result => assert.equal(result.result, 25) },
  { name: "number_round", args: { value: 1.236, digits: 2, mode: "nearest" }, invalid: { value: 1, digits: 13 }, verify: result => assert.equal(result.value, 1.24) },
  { name: "ratio_simplify", args: { first: 12, second: 18 }, invalid: { first: 0, second: 0 }, verify: result => assert.equal(result.simplified, "2:3") },
  { name: "date_difference", args: { start: "2024-01-01", end: "2024-01-02" }, invalid: { start: "2024-02-30", end: "2024-03-01" }, verify: result => assert.equal(result.milliseconds, 86_400_000) },
  { name: "unix_timestamp_convert", args: { operation: "to_iso", value: "0", unit: "seconds" }, invalid: { operation: "to_iso", value: "not-a-timestamp" }, verify: result => assert.equal(result.iso, "1970-01-01T00:00:00.000Z") },
  { name: "business_days_count", args: { startDate: "2024-01-01", endDate: "2024-01-05" }, invalid: { startDate: "2024-02-30", endDate: "2024-03-01" }, verify: result => assert.equal(result.businessDays, 5) },
  { name: "rgb_hex_convert", args: { operation: "rgb_to_hex", red: 15, green: 160, blue: 255 }, invalid: { operation: "rgb_to_hex", red: 256, green: 0, blue: 0 }, verify: result => assert.equal(result.hex, "#0fa0ff") },
  { name: "color_contrast_ratio", args: { foreground: "#000", background: "#fff" }, invalid: { foreground: "red", background: "#fff" }, verify: result => { assert.equal(result.contrastRatio, 21); assert.equal(result.passesAAA.normalText, true); } },
  { name: "number_base_convert", args: { value: "101", fromBase: 2, toBase: 10 }, invalid: { value: "102", fromBase: 2, toBase: 10 }, verify: result => assert.equal(result.converted, "5") },
  { name: "list_to_markdown", args: { items: ["Alpha", "Beta"], style: "ordered", startNumber: 2 }, invalid: { items: [], style: "ordered" }, verify: result => assert.equal(result.markdown, "2. Alpha\n3. Beta") },
];

const intentCases = [
  ["text_slugify", "Create a slug from this title."],
  ["text_normalize_whitespace", "Normalize whitespace and line breaks in this note."],
  ["text_sort_lines", "Sort these lines alphabetically."],
  ["text_dedupe_lines", "Remove duplicate lines and keep the first occurrence."],
  ["text_extract_unique_terms", "Extract unique terms from this paragraph."],
  ["text_character_frequency", "Show character frequency for this text."],
  ["text_word_count", "Give me the word count and UTF-8 byte count for this text."],
  ["text_sentence_count", "How many sentences are in this paragraph?"],
  ["text_truncate", "Truncate this text to 100 characters."],
  ["text_replace_literal", "Replace all occurrences of this literal string."],
  ["text_line_diff", "Show a line-by-line diff between these two texts."],
  ["text_regex_escape", "Escape this literal string for a regular expression."],
  ["markdown_toc_generate", "Generate a Markdown table of contents from these headings."],
  ["markdown_table_format", "Format this data as a Markdown table."],
  ["markdown_task_list_generate", "Make a checkbox task list for these items."],
  ["csv_to_json", "Convert this CSV data to JSON records."],
  ["json_to_csv", "Convert this JSON array to CSV."],
  ["csv_select_columns", "Select columns Name and Score from this CSV."],
  ["csv_filter_rows", "Filter CSV rows where status equals done."],
  ["csv_transpose", "Transpose this CSV table."],
  ["json_pretty_print", "Pretty-print this JSON document."],
  ["json_minify", "Minify this JSON document."],
  ["json_schema_infer", "Infer a JSON schema from this sample."],
  ["json_pointer_get", "Read a value using this JSON Pointer."],
  ["json_merge_patch", "Apply an RFC 7396 JSON Merge Patch."],
  ["json_array_sort", "Sort this JSON array by its age field."],
  ["json_rename_key", "Rename a JSON property from old to new."],
  ["json_key_case_convert", "Convert JSON keys to snake_case."],
  ["json_array_group_by", "Group JSON objects by their department field."],
  ["json_array_filter", "Filter this JSON array by a field value."],
  ["url_component_convert", "URL-encode this component."],
  ["html_entity_convert", "Escape HTML entities for safe text display."],
  ["base64_text_convert", "Encode this phrase as Base64."],
  ["uuid_validate", "Validate this UUID format."],
  ["email_address_validate", "Check the syntax of this email address."],
  ["url_parse_safe", "Parse this HTTP URL safely."],
  ["query_string_parse", "Parse this query string and preserve duplicate keys."],
  ["query_string_build", "Build a query string from key-value pairs."],
  ["mime_type_guess", "Guess the MIME type from a filename."],
  ["byte_size_format", "Format this byte size as human-readable units."],
  ["percentage_calculate", "Calculate the percentage change from 80 to 100."],
  ["number_round", "Round this number to 2 decimal places."],
  ["ratio_simplify", "Simplify the ratio 12:18."],
  ["date_difference", "Find the date difference between these two dates."],
  ["unix_timestamp_convert", "Convert this Unix timestamp to an ISO date."],
  ["business_days_count", "Count business days between these dates."],
  ["rgb_hex_convert", "Convert this RGB color to hex."],
  ["color_contrast_ratio", "Check the WCAG color contrast ratio."],
  ["number_base_convert", "Convert the integer 101 from base 2 to base 10."],
  ["list_to_markdown", "Render these items as a numbered Markdown list."],
];

const SSE_RESPONSE = `data: ${JSON.stringify({ choices: [{ delta: { content: "Done." }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

test("the 50 selected productivity utilities are registered once across every server API registry", () => {
  assert.equal(AI_PRODUCTIVITY_TOOL_IDS.length, 50);
  assert.equal(new Set(AI_PRODUCTIVITY_TOOL_IDS).size, 50);
  assert.equal(AI_PRODUCTIVITY_TOOLS.length, 50);
  assert.deepEqual(AI_PRODUCTIVITY_TOOLS.map(tool => tool.function.name), AI_PRODUCTIVITY_TOOL_IDS);
  for (const name of AI_PRODUCTIVITY_TOOL_IDS) assert.ok(AI_UTILITY_TOOL_IDS.includes(name), `${name} is in the shared executor registry`);
  for (const [label, definitions] of [
    ["Nish AI Chat", AI_TOOLS],
    ["combined provider", AI_PROVIDER_TOOLS],
    ["direct API", DIRECT_API_PROVIDER_TOOLS],
    ["Free AI API", FREE_API_PROVIDER_TOOLS],
  ]) {
    const names = definitions.map(tool => tool.function.name);
    for (const name of AI_PRODUCTIVITY_TOOL_IDS) assert.equal(names.filter(item => item === name).length, 1, `${name} appears once in ${label}`);
  }
  assert.equal(AI_PRODUCTIVITY_TOOL_INTENT_PATTERNS.length, 50);
  assert.deepEqual(AI_PRODUCTIVITY_TOOL_INTENT_PATTERNS.map(([name]) => name).sort(), [...AI_PRODUCTIVITY_TOOL_IDS].sort());
});

test("all 50 productivity executors return bounded JSON and reject invalid inputs", async () => {
  assert.equal(exercises.length, 50);
  assert.deepEqual(exercises.map(item => item.name).sort(), [...AI_PRODUCTIVITY_TOOL_IDS].sort());
  for (const exercise of exercises) {
    const result = await executeAIUtilityTool(exercise.name, exercise.args);
    assert.equal(result?.ok, true, `${exercise.name} returns a success envelope`);
    const serialized = JSON.stringify(result);
    assert.ok(serialized.length <= 80_000, `${exercise.name} stays within the output cap`);
    exercise.verify(result);
    if (exercise.verifyInvalid) {
      const invalidResult = await executeAIUtilityTool(exercise.name, exercise.invalid);
      assert.equal(invalidResult.ok, true, `${exercise.name} reports invalid-but-well-formed user data without pretending it is valid`);
      exercise.verifyInvalid(invalidResult);
    } else {
      await assert.rejects(executeAIUtilityTool(exercise.name, exercise.invalid), Error, `${exercise.name} rejects malformed or out-of-range input`);
    }
    await assert.rejects(executeAIUtilityTool(exercise.name, {}), Error, `${exercise.name} rejects missing required input`);
  }
});

test("each new utility is intent-selected in the Nish AI Chat/API request", async () => {
  assert.equal(intentCases.length, 50);
  for (const [expectedName, prompt] of intentCases) {
    let body;
    const response = await createAIStreamResponse({
      messages: [{ role: "user", content: prompt }],
      currentUserRequest: prompt,
      env: { BAZAARLINK_API_KEY: "productivity-intent-test-key" },
      providerHealthStore: new Map(),
      fetchImpl: async (_url, options) => {
        body = JSON.parse(options.body);
        return new Response(SSE_RESPONSE, { headers: { "content-type": "text/event-stream" } });
      },
    });
    assert.equal(response.status, 200, `${expectedName} request is accepted`);
    await response.text();
    const selected = body.tools.map(tool => tool.function.name).filter(name => AI_PRODUCTIVITY_TOOL_IDS.includes(name));
    assert.deepEqual(selected, [expectedName], `${expectedName} is selected for its matching prompt`);
    assert.ok(body.tools.length <= 100, "the provider tool cap is respected");
  }
});

test("the shared AI stream executor runs a selected productivity tool", async () => {
  let providerCalls = 0;
  const prompt = "Create a slug from this title: Hello, café!";
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: prompt }],
    currentUserRequest: prompt,
    env: { BAZAARLINK_API_KEY: "productivity-execution-test-key" },
    providerHealthStore: new Map(),
    fetchImpl: async (_url, options) => {
      providerCalls++;
      const body = JSON.parse(options.body);
      if (providerCalls === 1) {
        return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
          role: "assistant",
          tool_calls: [{ id: "slug-tool-call", type: "function", function: { name: "text_slugify", arguments: JSON.stringify({ text: "Hello, café!" }) } }],
        } }] }), { headers: { "content-type": "application/json" } });
      }
      const toolResult = body.messages.find(message => message.role === "tool" && message.tool_call_id === "slug-tool-call");
      assert.ok(toolResult, "the shared API executor returned a tool message");
      assert.equal(JSON.parse(toolResult.content).slug, "hello-cafe");
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "The slug is hello-cafe." } }] }), { headers: { "content-type": "application/json" } });
    },
  });
  const output = await response.text();
  assert.ok(providerCalls >= 2, "the stream asked the provider to synthesize after the tool result");
  assert.match(output, /hello-cafe/);
});

test("Direct API and Free AI API provider overrides expose intent-matched new tools", async () => {
  const routes = [
    ["Direct API", DIRECT_API_PROVIDER_TOOLS, "Convert the integer 101 from base 2 to base 10."],
    ["Free AI API", FREE_API_PROVIDER_TOOLS, "Build a query string from key-value pairs."],
  ];
  for (const [label, providerToolsOverride, prompt] of routes) {
    let body;
    const response = await createAIStreamResponse({
      messages: [{ role: "user", content: prompt }],
      currentUserRequest: prompt,
      directApiClient: true,
      providerToolsOverride,
      env: { BAZAARLINK_API_KEY: `productivity-${label.toLowerCase().replaceAll(" ", "-")}-test-key` },
      providerHealthStore: new Map(),
      fetchImpl: async (_url, options) => {
        body = JSON.parse(options.body);
        return new Response(SSE_RESPONSE, { headers: { "content-type": "text/event-stream" } });
      },
    });
    await response.text();
    const matching = body.tools.map(tool => tool.function.name).filter(name => AI_PRODUCTIVITY_TOOL_IDS.includes(name));
    assert.deepEqual(matching, [label === "Direct API" ? "number_base_convert" : "query_string_build"], `${label} filters to the matched productivity tool`);
  }
});
