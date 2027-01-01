import test from "node:test";
import assert from "node:assert/strict";
import { createAIStreamResponse } from "../functions/api/ai-chat.js";
import { GITHUB_CONNECTOR_TOOL_NAMES } from "../functions/_lib/github-connector.js";
import { GOOGLE_WORKSPACE_TOOL_NAMES } from "../functions/_lib/google-workspace-connector.js";
import { VERCEL_CONNECTOR_TOOL_NAMES } from "../functions/_lib/vercel-connector.js";
import { AI_PRODUCTIVITY_TOOL_IDS } from "../functions/_lib/ai-productivity-tools.js";

const USER_ID = "8e12c83c-51c1-4de1-9e90-d73422c61039";
const ALL_CONNECTOR_NAMES = new Set([
  ...GITHUB_CONNECTOR_TOOL_NAMES,
  ...VERCEL_CONNECTOR_TOOL_NAMES,
  ...GOOGLE_WORKSPACE_TOOL_NAMES,
]);
const SSE_RESPONSE = `data: ${JSON.stringify({ choices: [{ delta: { content: "Acknowledged." }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

async function captureProviderRequest(prompt) {
  let body;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: prompt }],
    currentUserRequest: prompt,
    userId: USER_ID,
    allowGitHubTools: true,
    allowVercelTools: true,
    allowGoogleTools: true,
    env: { BAZAARLINK_API_KEY: "connector-selection-test-key" },
    providerHealthStore: new Map(),
    providerFirstByteTimeoutMs: 100,
    providerIdleTimeoutMs: 100,
    fetchImpl: async (_url, options) => {
      body = JSON.parse(options.body);
      return new Response(SSE_RESPONSE, { headers: { "content-type": "text/event-stream" } });
    },
  });
  await response.text();
  assert.ok(body, "the provider request was captured");
  return body;
}

function connectorNames(body) {
  return body.tools.map(tool => tool.function.name).filter(name => ALL_CONNECTOR_NAMES.has(name));
}

test("Vercel, Gmail, and Google Drive requests expose only tools relevant to the current action", async () => {
  const cases = [
    {
      prompt: "Delete Vercel project 3d-game-project in Workspace.",
      expected: ["vercel_propose_delete_project"],
    },
    {
      prompt: "Delete the unrelated Vercel project other-game-project.",
      expected: [],
    },
    {
      prompt: "Show the status of my Vercel deployments.",
      expected: ["vercel_list_deployments"],
    },
    {
      prompt: "Read src/app.js from the selected GitHub repository and summarize it.",
      expected: ["github_read_file"],
    },
    {
      prompt: "Update the GitHub repository file src/app.js with the requested patch.",
      expected: ["github_propose_file_edit"],
    },
    {
      prompt: "Read Gmail messages and show their subjects.",
      expected: ["google_gmail_search_messages", "google_gmail_get_message"],
    },
    {
      prompt: "Send this email from Gmail to recipient@example.test.",
      expected: ["google_gmail_send_message"],
    },
    {
      prompt: "Create a Google Doc about the release checklist.",
      expected: ["google_docs_create_document"],
    },
    {
      prompt: "Find my Google Drive budget spreadsheet.",
      expected: ["google_drive_search_files"],
    },
    {
      prompt: "Say hello without using any connected account.",
      expected: [],
    },
  ];
  for (const { prompt, expected } of cases) {
    const body = await captureProviderRequest(prompt);
    assert.deepEqual(connectorNames(body).sort(), [...expected].sort(), prompt);
    assert.ok(body.tools.length <= 100, "the provider's function cap remains satisfied");
  }
});

test("a provider request may include independent Gmail and Vercel intents without unrelated write tools", async () => {
  const prompt = "Read my Gmail messages and show Vercel deployment status for the project.";
  const body = await captureProviderRequest(prompt);
  assert.deepEqual(connectorNames(body).sort(), [
    "google_gmail_get_message",
    "google_gmail_search_messages",
    "vercel_get_project",
    "vercel_list_deployments",
  ].sort());
  assert.equal(connectorNames(body).some(name => /(?:send|draft|delete|propose_create|propose_deployment)/.test(name)), false);
});

test("the provider's 100-tool cap still leaves room for requested utilities alongside Gmail reads", async () => {
  const utilityPrompts = [
    "Create a slug from this title.",
    "Normalize whitespace and line breaks in this note.",
    "Sort these lines alphabetically.",
    "Remove duplicate lines and keep the first occurrence.",
    "Extract unique terms from this paragraph.",
    "Show character frequency for this text.",
    "Give me the word count and UTF-8 byte count for this text.",
    "How many sentences are in this paragraph?",
    "Truncate this text to 100 characters.",
    "Replace all occurrences of this literal string.",
    "Show a line-by-line diff between these two texts.",
    "Escape this literal string for a regular expression.",
    "Generate a Markdown table of contents from these headings.",
    "Format this data as a Markdown table.",
    "Make a checkbox task list for these items.",
    "Convert this CSV data to JSON records.",
    "Convert this JSON array to CSV.",
    "Select columns Name and Score from this CSV.",
    "Filter CSV rows where status equals done.",
    "Transpose this CSV table.",
    "Pretty-print this JSON document.",
    "Minify this JSON document.",
    "Infer a JSON schema from this sample.",
    "Read a value using this JSON Pointer.",
    "Apply an RFC 7396 JSON Merge Patch.",
    "Sort this JSON array by its age field.",
    "Rename a JSON property from old to new.",
    "Convert JSON keys to snake_case.",
    "Group JSON objects by their department field.",
    "Filter this JSON array by a field value.",
    "URL-encode this component.",
    "Escape HTML entities for safe text display.",
    "Encode this phrase as Base64.",
    "Validate this UUID format.",
    "Check the syntax of this email address.",
    "Parse this HTTP URL safely.",
    "Parse this query string and preserve duplicate keys.",
    "Build a query string from key-value pairs.",
    "Guess the MIME type from a filename.",
    "Format this byte size as human-readable units.",
    "Calculate the percentage change from 80 to 100.",
    "Round this number to 2 decimal places.",
    "Simplify the ratio 12:18.",
    "Find the date difference between these two dates.",
    "Convert this Unix timestamp to an ISO date.",
    "Count business days between these dates.",
    "Convert this RGB color to hex.",
    "Check the WCAG color contrast ratio.",
    "Convert the integer 101 from base 2 to base 10.",
    "Render these items as a numbered Markdown list.",
  ];
  assert.equal(AI_PRODUCTIVITY_TOOL_IDS.length, 50, "the registry already contains more than the requested twenty distinct utilities");
  const prompt = `Read my Gmail messages, then handle these utility requests: ${utilityPrompts.join(" ")}`;
  const body = await captureProviderRequest(prompt);
  const selectedUtilities = body.tools.map(tool => tool.function.name).filter(name => AI_PRODUCTIVITY_TOOL_IDS.includes(name));
  assert.ok(selectedUtilities.length > 0);
  assert.ok(selectedUtilities.length <= 6, "the per-request utility cap is enforced");
  assert.ok(body.tools.length <= 100, "connector and utility tools share one provider cap");
  assert.deepEqual(connectorNames(body).sort(), ["google_gmail_get_message", "google_gmail_search_messages"].sort());
});

test("unrequested connector calls are rejected even when non-strict chat mode receives a forged tool call", async () => {
  let vercelCalls = 0;
  let requestBody;
  const response = await createAIStreamResponse({
    messages: [{ role: "user", content: "Say hello without using any connected account." }],
    currentUserRequest: "Say hello without using any connected account.",
    userId: USER_ID,
    allowGitHubTools: true,
    allowVercelTools: true,
    allowGoogleTools: true,
    env: { BAZAARLINK_API_KEY: "connector-selection-forgery-test-key" },
    providerHealthStore: new Map(),
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      assert.deepEqual(connectorNames(requestBody), []);
      return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
        role: "assistant",
        content: "Hello. No connected account was accessed.",
        tool_calls: [{ id: "forged-unrequested-vercel-delete", type: "function", function: {
          name: "vercel_propose_delete_project",
          arguments: JSON.stringify({ project: "prj_TMfGas6NiYbChfocQbZHpqyc6EuW" }),
        } }],
      } }] }), { headers: { "content-type": "application/json" } });
    },
    vercelToolImpl: async () => { vercelCalls++; return { ok: true }; },
  });
  const output = await response.text();
  assert.ok(requestBody);
  assert.equal(vercelCalls, 0, "the provider cannot execute a connector function that was not included in its offered tool list");
  assert.equal(output.includes("vercel_proposal"), false);
  assert.match(output, /No connected account was accessed/);
});
