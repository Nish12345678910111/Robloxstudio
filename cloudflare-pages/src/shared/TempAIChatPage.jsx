"use client";

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import AccountMenu from "./AccountMenu.jsx";
import { runBrowserTool } from "./tempaichat-tools.js";
import { AI_CLIENT_TOOLS as ALL_BASE_AI_CLIENT_TOOL_DEFINITIONS, AI_CLIENT_TOOL_IDS as ALL_AI_CLIENT_TOOL_IDS } from "../../../functions/_lib/ai-client-tools.js";
import { EXTRA_BROWSER_TOOL_IDS, EXTRA_BROWSER_TOOLS, sanitizeClientToolArguments } from "./nish-ai-browser-tools.js";
import { mergeArtifactsIntoWorkspace, runNishAIClientTool } from "./nish-ai-virtual-tools.js";
import { filterPinnedChatArtifacts, normalizeChatFileLink, normalizePinnedArtifactFiles, resolveSavedChatFile } from "./nish-ai-chat-files.js";
import { fetchVerifiedServerPdf, isServerStoredPdfArtifact, isServerPdfArtifactExpired } from "./nish-ai-chat-artifacts.js";
import { parseFencedBlocks, splitInlineHighlights } from "./tempaichat-markdown.js";
import { createToolMarkupStreamParser, stripToolMarkupForDisplay } from "./nish-ai-tool-markup.js";
import { buildContinuationHistory, buildContinuationPrompt, buildConversationContext, buildConversationHistory, explicitResumeTaskRequest, findExplicitContinuationTask, findLatestInterruptedTask } from "./tempaichat-history.js";
import { cleanChatTitle, createBrowserChatStore, createChatRecord, suggestedChatTitle } from "./nish-ai-chat-store.js";
import { sanitizeAIWorkflowState } from "./nish-ai-workflow-state.js";
import { createAIStreamHeadersTimeoutError, readAIEventStream } from "./ai-chat-stream.js";
import { CHAT_MESSAGE_PAGE_SIZE, buildCurrentHistoryIndex, buildSavedChatsIndex, getNextVisibleMessageCount, getVisibleMessageWindow, restoreScrollTopAfterPrepend, shouldLoadOlderMessages } from "./nish-ai-chat-memory.js";
import { createEditedTurnVersion, switchTurnVersion } from "./nish-ai-chat-versions.js";
import { aiDatabaseFileDownloadUrl, formatAIDatabaseBytes, getSelectedAIDatabase, normalizeAIDatabaseDownloadCards } from "./nish-ai-database-client.js";
import { MAX_VISION_IMAGE_BYTES, MAX_VISION_SOURCE_BYTES, formatByteLimit } from "../../../functions/_lib/file-limits.js";
import { sanitizeUserFacingToolDiagnostic } from "../../../functions/_lib/ai-context-redaction.js";
import { FREE_AI_PAGE_PATH } from "./free-ai-models.js";
import { NISH_AI_CHAT_META } from "./nish-ai-seo.js";
import { usePageMeta } from "./usePageMeta.js";
import { NISH_AI_PROMPT_HANDOFF_HASH_PREFIX, buildNishPromptHandoffLoginNext, readNishPromptHandoff } from "./nish-ai-prompt-handoff.js";
import WorkspaceFileViewerModal from "./WorkspaceFileViewerModal.jsx";
import GitHubConnectorsPanel from "./GitHubConnectorsPanel.jsx";
import GitHubApprovalPreview from "./GitHubApprovalPreview.jsx";
import VercelApprovalPreview from "./VercelApprovalPreview.jsx";
import GoogleApprovalPreview, { safeGoogleFileUrl } from "./GoogleApprovalPreview.jsx";
import ProductionAvailabilityState from "./ProductionAvailabilityState.jsx";
import { clearClientIssue, getClientIssuesServerSnapshot, getClientIssuesSnapshot, reportClientIssue, resolveClientIssue, subscribeToClientIssues } from "./client-issue-feed.js";
import "./tempaichat.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const CLOUDFLARE_CHAT = "https://nishproductions.pages.dev/chat/";
// Chat requests use the same-origin API; authenticated server routing keeps service tokens out of client code.
const TEMP_AI_CHAT_API_URL = "/api/ai-chat";
const FREE_AI_SIDEBAR_PATH = FREE_AI_PAGE_PATH;
const MAX_VISION_IMAGE_PIXELS = 16_000_000;
const MAX_DECODED_IMAGE_PIXELS = 80_000_000;
const MAX_PARALLEL_BROWSER_TOOLS = 3;
const VISION_MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const makeId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
function getNishAIChatLoginUrl(handoff = null) {
  let storage = null;
  try { storage = window.localStorage; } catch {}
  const next = buildNishPromptHandoffLoginNext(handoff, {
    storage,
    pathname: window.location.pathname || "/nishaichat",
    search: window.location.search || "",
    hash: window.location.hash || "",
  });
  return `/nishaichat/login?next=${encodeURIComponent(next)}`;
}

function resumableTaskRequest(task) {
  const userRequest = String(task?.userMessage?.content || "").trim();
  if (!userRequest || userRequest.length > 8_000) return "";
  const hasDeliveredPdf = (Array.isArray(task?.assistantMessage?.artifacts) ? task.assistantMessage.artifacts : [])
    .some(artifact => artifact?.mediaType === "application/pdf");
  return hasDeliveredPdf ? "" : userRequest;
}

function fileAsBase64(file, signal) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const cleanup = () => signal?.removeEventListener("abort", abortRead);
    const abortRead = () => { try { reader.abort(); } catch {} };
    if (signal?.aborted) return reject(new DOMException("Image reading was cancelled.", "AbortError"));
    signal?.addEventListener("abort", abortRead, { once: true });
    reader.onload = () => {
      cleanup();
      const dataUrl = String(reader.result || "");
      const marker = ";base64,";
      const separator = dataUrl.indexOf(marker);
      if (separator < 0) return reject(new Error("The selected image could not be encoded."));
      resolve(dataUrl.slice(separator + marker.length));
    };
    reader.onerror = () => { cleanup(); reject(new Error("The selected image could not be read.")); };
    reader.onabort = () => { cleanup(); reject(new DOMException("Image reading was cancelled.", "AbortError")); };
    reader.readAsDataURL(file);
  });
}

function detectVisionImageType(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value)) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return "";
}

async function decodeVisionImage(file) {
  if (typeof globalThis.createImageBitmap === "function") {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch { return await createImageBitmap(file); }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    if (typeof image.decode === "function") await image.decode();
    else await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error("Image decode failed.")); });
    return { width: image.naturalWidth, height: image.naturalHeight, draw: (context, width, height) => context.drawImage(image, 0, 0, width, height), close: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob !== "function") return reject(new Error("This browser cannot safely convert the selected image."));
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("The selected image could not be converted.")), type, quality);
  });
}

async function normalizeVisionImage(file, signal) {
  if (!file || file.size < 1 || file.size > MAX_VISION_SOURCE_BYTES) throw new Error(`Choose a non-empty image up to ${formatByteLimit(MAX_VISION_SOURCE_BYTES)}. Images are resized or recompressed to ${formatByteLimit(MAX_VISION_IMAGE_BYTES)} before secure analysis.`);
  if (String(file.type || "").toLowerCase() === "image/svg+xml" || /\.svgz?$/i.test(String(file.name || ""))) {
    throw new Error("SVG is not accepted as a vision attachment. Export it as PNG, JPEG, or WebP first.");
  }
  if (signal?.aborted) throw new DOMException("Image preparation was cancelled.", "AbortError");
  const sourceHeader = new Uint8Array(await file.slice(0, 2_048).arrayBuffer());
  const headerText = new TextDecoder().decode(sourceHeader).replace(/^\uFEFF/, "").trimStart();
  if (/^(?:<\?xml\b[\s\S]{0,300}?\?>\s*)?(?:<!doctype\s+svg\b[\s\S]{0,300}?>\s*)?<svg\b/i.test(headerText)) {
    throw new Error("SVG is not accepted as a vision attachment. Export it as PNG, JPEG, or WebP first.");
  }
  let bitmap;
  try { bitmap = await decodeVisionImage(file); }
  catch { throw new Error("Your browser could not decode this image format. Try JPG, PNG, or WebP, or convert the file locally first."); }
  try {
    const width = Number(bitmap.width) || 0;
    const height = Number(bitmap.height) || 0;
    const pixels = width * height;
    if (!width || !height || !Number.isFinite(pixels) || pixels > MAX_DECODED_IMAGE_PIXELS) throw new Error(`This image exceeds the ${MAX_DECODED_IMAGE_PIXELS.toLocaleString()}-pixel safe decoding limit. Resize it locally and try again.`);
    const detectedType = detectVisionImageType(sourceHeader);
    const needsResize = Math.max(width, height) > 4096 || pixels > MAX_VISION_IMAGE_PIXELS;
    if (detectedType && VISION_MEDIA_TYPES.has(detectedType) && file.size <= MAX_VISION_IMAGE_BYTES && !needsResize) {
      return { file: new File([file], file.name, { type: detectedType, lastModified: file.lastModified }), name: file.name, originalSize: file.size, converted: detectedType !== file.type };
    }

    let scale = Math.min(1, 4096 / Math.max(width, height), Math.sqrt(MAX_VISION_IMAGE_PIXELS / pixels));
    const mayContainTransparency = !["image/jpeg", "image/jpg"].includes(String(file.type || "").toLowerCase());
    const mimeTypes = mayContainTransparency ? ["image/webp", "image/png", "image/jpeg"] : ["image/jpeg", "image/webp"];
    const baseName = String(file.name || "image").split(/[\\/]/).at(-1).replace(/\.[^.]*$/, "") || "image";
    for (let resizeAttempt = 0; resizeAttempt < 8; resizeAttempt++) {
      if (signal?.aborted) throw new DOMException("Image preparation was cancelled.", "AbortError");
      const outputWidth = Math.max(1, Math.floor(width * scale));
      const outputHeight = Math.max(1, Math.floor(height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = outputWidth;
      canvas.height = outputHeight;
      const context = canvas.getContext("2d", { alpha: mayContainTransparency });
      if (!context) throw new Error("This browser could not prepare the selected image.");
      for (const mediaType of mimeTypes) {
        const qualities = mediaType === "image/png" ? [undefined] : [0.9, 0.8, 0.68];
        for (const quality of qualities) {
          if (signal?.aborted) throw new DOMException("Image preparation was cancelled.", "AbortError");
          if (mediaType === "image/jpeg") {
            context.fillStyle = "#ffffff";
            context.fillRect(0, 0, outputWidth, outputHeight);
          } else context.clearRect(0, 0, outputWidth, outputHeight);
          if (typeof bitmap.draw === "function") bitmap.draw(context, outputWidth, outputHeight);
          else context.drawImage(bitmap, 0, 0, outputWidth, outputHeight);
          let blob;
          try { blob = await canvasToBlob(canvas, mediaType, quality); } catch { continue; }
          if (!VISION_MEDIA_TYPES.has(blob.type) || blob.size < 1 || blob.size > MAX_VISION_IMAGE_BYTES) continue;
          const extension = blob.type === "image/png" ? ".png" : blob.type === "image/webp" ? ".webp" : ".jpg";
          return { file: new File([blob], `${baseName}${extension}`, { type: blob.type, lastModified: Date.now() }), name: file.name, originalSize: file.size, converted: true };
        }
      }
      scale *= 0.78;
    }
    throw new Error(`The image could not be reduced below ${formatByteLimit(MAX_VISION_IMAGE_BYTES)}. Crop it or export a smaller-quality JPEG/WebP, then try again.`);
  } finally {
    bitmap?.close?.();
  }
}

async function requestVisionDescription(file, signal) {
  const prepared = await normalizeVisionImage(file, signal);
  const imageBase64 = await fileAsBase64(prepared.file, signal);
  if (signal?.aborted) throw new DOMException("Image analysis was cancelled.", "AbortError");
  const image = { imageBase64, mediaType: prepared.file.type };
  const response = await fetch("/api/vision", {
    method: "POST",
    cache: "no-store",
    signal,
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(image),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.ok !== true || typeof payload.description !== "string") {
    throw new Error(typeof payload?.error === "string" && payload.error.trim()
      ? payload.error
      : `The image could not be analyzed. Try a JPEG, PNG, or WebP image no larger than ${formatByteLimit(MAX_VISION_IMAGE_BYTES)} after compression.`);
  }
  return { description: payload.description.slice(0, 12_000), image, prepared };
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const values = Array.isArray(items) ? items : [];
  const results = new Array(values.length);
  let nextIndex = 0;
  const workerCount = Math.min(values.length, Math.max(1, Math.floor(Number(concurrency) || 1)));
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= values.length) return;
      results[index] = await mapper(values[index], index);
    }
  }));
  return results;
}

const AI_CLIENT_TOOL_IDS = ALL_AI_CLIENT_TOOL_IDS.filter(id => id !== "image_generate");
const BASE_AI_CLIENT_TOOL_DEFINITIONS = ALL_BASE_AI_CLIENT_TOOL_DEFINITIONS.filter(tool => tool?.function?.name !== "image_generate");
const CLIENT_TOOL_IDS = new Set([...AI_CLIENT_TOOL_IDS, ...EXTRA_BROWSER_TOOL_IDS]);
const CLIENT_TOOL_DEFINITIONS = [...BASE_AI_CLIENT_TOOL_DEFINITIONS, ...EXTRA_BROWSER_TOOLS];
const SERVER_TOOL_LABELS = Object.freeze({
  github_read_file: "GitHub · Read file", github_list_directory: "GitHub · List directory", github_search_code: "GitHub · Search code", github_compare_refs: "GitHub · Compare refs",
  github_list_pull_requests: "GitHub · Pull requests", github_get_pull_request: "GitHub · Read pull request", github_list_commits: "GitHub · Commits", github_list_issues: "GitHub · Issues", github_get_issue: "GitHub · Read issue", github_list_issue_comments: "GitHub · Read comments",
  github_propose_file_edit: "GitHub · Propose file edit", github_propose_file_delete: "GitHub · Propose file delete", github_propose_create_branch: "GitHub · Propose branch", github_propose_create_pull_request: "GitHub · Propose pull request", github_propose_issue_comment: "GitHub · Propose issue comment", github_propose_create_folder: "GitHub · Propose folder",
  search_web: "Search the web", search_database_files: "Search file vault", search_ai_database_files: "Search file vault", load_database_file: "Read a file", read_ai_database_file: "Read a file", pin_file: "Update file pin", calculate: "Calculate", convert_units: "Convert units",
  project_save: "Save project files", project_export: "Export project ZIP", project_import: "Import project ZIP", project_clone: "Copy project", project_preview: "Preview project", project_build: "Build project", project_structure: "Inspect project", project_dependencies: "Inspect dependencies",
  terminal_execute: "Run virtual command", javascript_run: "Run JavaScript", python_run: "Run Python", html_preview: "Preview HTML", npm_install: "Install npm packages", test_run: "Run project tests", build_run: "Run project build",
  get_current_time: "Check the time", recall_chat_memory: "Recall chat memory", set_chat_title: "Name this chat", create_text_file: "Create a text file",
  create_pdf_file: "Create a PDF", create_docx_file: "Create a Word document", create_odt_file: "Create an ODT document", create_pptx_file: "Create a presentation", create_epub_file: "Create an EPUB book",
  create_json_file: "Create a JSON file", create_csv_file: "Create a CSV file", create_xlsx_file: "Create a spreadsheet", create_svg_image: "Create an SVG image",
  string_similarity: "Compare text", words_to_number: "Convert words to a number", matrix_operations: "Calculate a matrix",
  prime_check: "Check a prime number", prime_factorize: "Factor an integer", gcd_lcm: "Calculate GCD and LCM",
  env_var_name_validate: "Check a variable name", markdown_lint: "Check Markdown style",
  regex_generate_from_examples: "Draft a regex pattern", lorem_ipsum_code: "Create placeholder comments",
  swot_analysis_draft: "Organize SWOT notes", pricing_tier_compare: "Compare pricing tiers",
  email_subject_line_suggest: "Suggest email subjects", risk_register_draft: "Structure a risk register",
  okr_draft_assist: "Format OKRs", customer_persona_draft: "Organize persona evidence",
  elevator_pitch_draft: "Draft an elevator pitch", competitive_feature_matrix: "Build a feature matrix",
});
const humanizeToolName = name => String(name || "tool").replace(/_/g, " ");
const toolLabels = Object.freeze({
  ...Object.fromEntries(CLIENT_TOOL_DEFINITIONS.map(tool => [tool.function.name, humanizeToolName(tool.function.name)])),
  ...SERVER_TOOL_LABELS,
});
const toolLabel = name => toolLabels?.[name] || String(name || "tool").replace(/_/g, " ");
const formatRequestElapsed = value => {
  const elapsed = Number(value);
  if (!Number.isFinite(elapsed) || elapsed < 0) return "";
  if (elapsed >= 60_000) return `${Math.floor(elapsed / 60_000)}m ${((elapsed % 60_000) / 1_000).toFixed(1)}s`;
  return `${(elapsed / 1_000).toFixed(1)}s`;
};
const WORKSPACE_CLIENT_TOOL_IDS = new Set([
  "run_virtual_cli", "verify_output", "queue_agent_steps", "pin_files_to_context",
  "patch_virtual_file", "inspect_workspace", "export_virtual_file",
  "create_workspace_file", "patch_workspace_file", "read_workspace_file", "delete_workspace_file", "clear_workspace_files",
  "inspect_workspace_tree", "search_workspace_grep", "generate_downloadable_file",
  "format_and_lint_code", "regex_tester_and_extractor", "json_csv_transformer", "save_chat_memory_note",
  "project_save", "project_export", "project_import", "project_clone", "project_preview", "project_build", "project_structure", "project_dependencies",
  "terminal_execute", "javascript_run", "python_run", "html_preview", "npm_install", "test_run", "build_run",
]);
const COMMAND_CLIENT_TOOL_IDS = new Set(["run_virtual_cli", "terminal_execute", "npm_install", "project_build", "test_run", "build_run"]);
const WORKSPACE_MUTATING_TOOL_IDS = new Set([
  "run_virtual_cli", "queue_agent_steps", "pin_files_to_context", "patch_virtual_file", "patch_workspace_file",
  "create_workspace_file", "delete_workspace_file", "clear_workspace_files", "generate_downloadable_file", "format_and_lint_code",
  "json_csv_transformer", "save_chat_memory_note",
  "project_save", "project_export", "project_import", "project_clone", "project_preview", "project_build",
  "terminal_execute", "python_run", "html_preview", "npm_install", "test_run", "build_run",
]);
const commandForActivity = (name, args = {}) => {
  if (typeof args.command === "string" && args.command.trim()) return args.command.slice(0, 500);
  const directory = typeof args.directory === "string" ? args.directory.slice(0, 180) : "";
  const prefix = directory ? `--prefix ${directory} ` : "";
  if (name === "npm_install") {
    const packages = Array.isArray(args.packages) ? args.packages.slice(0, 10).map(value => String(value).slice(0, 140)) : [];
    return `npm ${prefix}install ${packages.join(" ")}`.slice(0, 500);
  }
  if (name === "project_build") return `npm ${prefix}run build`;
  if (name === "test_run") return `npm ${prefix}run ${String(args.script || "test").slice(0, 80)}`;
  if (name === "build_run") return `npm ${prefix}run ${String(args.script || "build").slice(0, 80)}`;
  return name;
};
const chatUpdatedLabel = timestamp => {
  const date = new Date(Number(timestamp) || Date.now());
  const today = new Date();
  const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  return sameDay ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : date.toLocaleDateString([], { month: "short", day: "numeric" });
};
const cleanAIChatTitle = value => {
  const words = String(value || "").replace(/[<>\r\n\t]/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean).slice(0, 6);
  if (words.length === 1) words.push("Chat");
  return (words.join(" ").slice(0, 48).trim() || "New chat");
};
const FRIENDLY_TOOL_STATUS = Object.freeze({
  github_read_file: "Reading a GitHub file…", github_list_directory: "Listing a GitHub directory…", github_search_code: "Searching selected GitHub repository…", github_compare_refs: "Comparing GitHub refs…",
  github_list_pull_requests: "Checking GitHub pull requests…", github_get_pull_request: "Reading a GitHub pull request…", github_list_commits: "Checking GitHub commits…", github_list_issues: "Checking GitHub issues…", github_get_issue: "Reading a GitHub issue…", github_list_issue_comments: "Reading GitHub issue comments…",
  github_list_workflows: "Listing GitHub Actions workflows…", github_get_workflow_dispatch_options: "Checking workflow inputs…", github_list_workflow_runs: "Checking GitHub Actions run status…",
  github_propose_file_edit: "Preparing a GitHub file preview…", github_propose_file_delete: "Preparing a GitHub deletion preview…", github_propose_create_branch: "Preparing a GitHub branch preview…", github_propose_create_pull_request: "Preparing a GitHub pull request preview…", github_propose_issue_comment: "Preparing a GitHub comment preview…", github_propose_create_folder: "Preparing a GitHub folder preview…", github_propose_workflow_dispatch: "Preparing a workflow run preview…",
  search_web: "Searching web…", web_search: "Searching web…", fetch_url_markdown: "Reading webpage…",
  http_api_tester: "Checking an API…", api_test: "Checking an API…", run_js_sandbox: "Running script…", javascript_sandbox: "Running script…",
  run_virtual_cli: "Running command…", terminal_execute: "Running command…", npm_install: "Waiting to install approved packages…", project_build: "Building project…", test_run: "Running project tests…", build_run: "Building project…",
  project_save: "Saving project files…", project_export: "Preparing project ZIP…", project_import: "Importing project ZIP…", project_clone: "Copying project…", project_preview: "Preparing project preview…", project_structure: "Inspecting project files…", project_dependencies: "Inspecting dependencies…",
  javascript_run: "Running JavaScript…", python_run: "Running Python…", html_preview: "Preparing HTML preview…",
  create_workspace_file: "Creating file…", create_text_file: "Creating file…",
  create_pdf_file: "Creating PDF…", create_docx_file: "Creating Word document…", create_odt_file: "Creating ODT document…", create_pptx_file: "Creating presentation…", create_epub_file: "Creating EPUB book…",
  create_json_file: "Creating file…", create_csv_file: "Creating file…", create_xlsx_file: "Creating spreadsheet…", create_svg_image: "Creating image…",
  patch_workspace_file: "Updating file…", patch_virtual_file: "Updating file…", read_workspace_file: "Opening file…",
  inspect_workspace_tree: "Checking project files…", inspect_workspace: "Checking project files…", search_workspace_grep: "Searching project files…",
  delete_workspace_file: "Removing file…", clear_workspace_files: "Clearing virtual workspace…", generate_downloadable_file: "Preparing download…", export_virtual_file: "Preparing download…",
  verify_output: "Checking the result…", queue_agent_steps: "Updating project…", pin_files_to_context: "Saving chat notes…",
  format_and_lint_code: "Checking code…", regex_tester_and_extractor: "Checking text…", json_csv_transformer: "Updating data…",
  save_chat_memory_note: "Saving chat notes…", recall_chat_memory: "Recalling chat memory…", get_current_datetime_tz: "Checking the time…",
  string_similarity: "Comparing text…", words_to_number: "Converting number words…", matrix_operations: "Calculating a matrix…",
  prime_check: "Checking a number…", prime_factorize: "Factoring an integer…", gcd_lcm: "Calculating GCD and LCM…",
  env_var_name_validate: "Checking a variable name…", markdown_lint: "Checking Markdown style…",
  regex_generate_from_examples: "Drafting a regex pattern…", lorem_ipsum_code: "Creating placeholder comments…",
  swot_analysis_draft: "Organizing SWOT notes…", pricing_tier_compare: "Comparing pricing tiers…",
  email_subject_line_suggest: "Suggesting email subjects…", risk_register_draft: "Structuring a risk register…",
  okr_draft_assist: "Formatting OKRs…", customer_persona_draft: "Organizing persona evidence…",
  elevator_pitch_draft: "Drafting an elevator pitch…", competitive_feature_matrix: "Building a feature matrix…",
});

function friendlyWorkingStatus(message) {
  const running = [...(message?.toolUsage || [])].reverse().find(item => item.state === "running");
  if (running) return FRIENDLY_TOOL_STATUS[running.name] || `${toolLabel(running.name)}…`;
  return String(message?.content || "").trim() ? "Writing your answer…" : "Thinking…";
}

function toolFailureSummary(result) {
  const detail = sanitizeUserFacingToolDiagnostic(result?.error || result?.summary || result?.content, {
    fallback: "The tool could not complete safely.", maxLength: 96,
  });
  return `Failed · ${detail}`.slice(0, 120);
}

function confirmNpmPackageInstall({ operations = [] } = {}) {
  if (typeof window === "undefined" || typeof window.confirm !== "function" || !Array.isArray(operations) || !operations.length) return false;
  const commands = operations.slice(0, 12).map(operation => String(operation?.command || "npm package operation")
    .replaceAll(String.fromCharCode(13), " ").replaceAll(String.fromCharCode(10), " ").replaceAll(String.fromCharCode(9), " ").slice(0, 200));
  const prompt = [
    "Nish AI wants to download npm packages into this chat's temporary browser workspace.",
    "",
    `Requested operation${commands.length === 1 ? "" : "s"}:`,
    ...commands.map(command => `• ${command}`),
    "",
    "This approval applies only to this CLI request. npm lifecycle scripts are disabled; package code remains untrusted. If you decline, no command in the request will run.",
    "",
    "Approve this one-time package download?",
  ].join(String.fromCharCode(10));
  try { return window.confirm(prompt); } catch { return false; }
}

const FILE_LINK_EXTENSIONS = "(?:js|jsx|ts|tsx|mjs|cjs|lua|luau|json|csv|xlsx|txt|md|pdf|zip|svg|png|jpe?g|webp|gif|avif|html|css|xml|yaml|yml|toml|py|sh|sql)";
function modelWorkspaceContext(value, maximumChars = 24_000) {
  const maxChars = Math.max(0, Math.min(24_000, Number(maximumChars) || 0));
  const files = Array.isArray(value) ? value : value && typeof value === "object" ? Object.entries(value).map(([filename, content]) => ({ filename, content })) : [];
  const selected = [];
  let total = 0;
  for (const file of files) {
    const filename = String(file?.filename || file?.path || "");
    const content = file?.content;
    if (!filename || typeof content !== "string" || content.startsWith("base64:") || total >= maxChars) continue;
    const remaining = maxChars - total;
    const text = content.slice(0, remaining);
    selected.push({ filename, content: text });
    total += text.length;
  }
  return selected;
}

function pinnedFileReferences(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.slice(0, 40).flatMap(file => {
    const raw = typeof file === "string" ? file : file?.filename || file?.path;
    const filename = normalizeChatFileLink(raw);
    if (!filename || seen.has(filename) || typeof file === "object" && file?.isPinned === false) return [];
    seen.add(filename);
    return [{ filename, isPinned: true }];
  });
}

function normalizeAssistantTimeline(value) {
  if (!Array.isArray(value)) return [];
  let remaining = 300_000;
  return value.slice(-100).flatMap((block, index) => {
    if (!block || typeof block !== "object") return [];
    const common = { id: String(block.id || `timeline-${index}`), ...(block.attemptId ? { attemptId: String(block.attemptId) } : {}), ...(block.status === "interrupted" ? { status: "interrupted" } : {}) };
    if (block.type === "tool") {
      const toolKey = String(block.toolKey || "");
      return toolKey ? [{ ...common, type: "tool", toolKey }] : [];
    }
    if (block.type !== "answer" || typeof block.text !== "string" || remaining <= 0) return [];
    const text = block.text.slice(0, Math.min(100_000, remaining));
    if (!text) return [];
    remaining -= text.length;
    return [{ ...common, type: "answer", text }];
  });
}

function markTimelineInterrupted(value, attemptId = "") {
  const timeline = normalizeAssistantTimeline(value);
  if (!timeline.length) return timeline;
  const belongsToAttempt = block => !attemptId || block.attemptId === attemptId;
  const findLastIndex = predicate => {
    for (let index = timeline.length - 1; index >= 0; index--) if (predicate(timeline[index])) return index;
    return -1;
  };
  const interruptedIndex = findLastIndex(block => block.type === "answer" && belongsToAttempt(block));
  return interruptedIndex < 0 ? timeline : timeline.map((block, index) => index === interruptedIndex ? { ...block, status: "interrupted" } : block);
}

function stripSearchHtml(value) {
  return String(value || "").replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ").replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ").replace(/&nbsp;|&ensp;|&emsp;|&thinsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/[\s\u00a0\u2000-\u200b\u202f\u205f\u3000]+/g, " ").trim().slice(0, 420);
}

function linkedText(text, onOpenFileLink) {
  const source = String(text || "");
  const pattern = /\[([^\]\n]{1,300})\]\(([^)\s]+)\)|(https?:\/\/[^\s<>"']+)|(sandbox:\/{1,2}[^\s<>"']+)|((?:\.{0,2}\/|\/)?[\w.-]+(?:\/[\w.-]+)*\.[\w.-]+)/gi;
  const parts = [];
  let cursor = 0;
  let match;
  while ((match = pattern.exec(source))) {
    if (match.index > cursor) parts.push(source.slice(cursor, match.index));
    const markdownLabel = match[1];
    const destination = match[2] || match[3] || match[4] || match[5] || "";
    const isHttp = /^https?:\/\//i.test(destination);
    const clean = destination.replace(/[.,!?;:]+$/, "");
    const trailing = destination.slice(clean.length);
    if (isHttp) {
      try {
        const url = new URL(clean);
        if (["http:", "https:"].includes(url.protocol)) parts.push(<span key={`link-${match.index}`}><a href={url.href} target="_blank" rel="noopener noreferrer">{markdownLabel || clean}</a>{markdownLabel ? "" : trailing}</span>);
        else parts.push(match[0]);
      } catch { parts.push(match[0]); }
    } else {
      const filePath = normalizeChatFileLink(clean);
      const looksLikeFile = /^sandbox:\//i.test(clean) || new RegExp(`\\.${FILE_LINK_EXTENSIONS}(?:[?#].*)?$`, "i").test(filePath);
      if (!looksLikeFile) parts.push(match[0]);
      else parts.push(<span key={`file-${match.index}`}><a href={`#virtual-file-${encodeURIComponent(filePath)}`} onClick={event => { event.preventDefault(); onOpenFileLink?.(filePath, markdownLabel || filePath); }}>{markdownLabel || filePath}</a>{markdownLabel ? "" : trailing}</span>);
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length) parts.push(source.slice(cursor));
  return parts;
}

function CodeBlock({ language, code }) {
  const [copyState, setCopyState] = useState("Copy");
  async function copyCode() {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(code);
      else throw new Error("Clipboard API unavailable");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = code;
      textarea.setAttribute("readonly", "");
      Object.assign(textarea.style, { position: "fixed", left: "-10000px", top: "0" });
      document.body.appendChild(textarea);
      textarea.select();
      try {
        if (!document.execCommand("copy")) throw new Error("Copy failed");
      } catch {
        setCopyState("Select code");
        textarea.remove();
        window.setTimeout(() => setCopyState("Copy"), 1800);
        return;
      }
      textarea.remove();
    }
    setCopyState("Copied");
    window.setTimeout(() => setCopyState("Copy"), 1600);
  }
  return <section className="temp-ai-code-block" aria-label={`${language || "Code"} block`}>
    <header><span>{language || "Code"}</span><button type="button" onClick={copyCode}>{copyState}</button></header>
    <pre><code>{code}</code></pre>
  </section>;
}

function richInlineText(text, onOpenFileLink) {
  return splitInlineHighlights(text).map((part, index) => part.type === "highlight"
    ? <mark key={`highlight-${index}`}>{linkedText(part.text, onOpenFileLink)}</mark>
    : <span key={`inline-${index}`}>{linkedText(part.text, onOpenFileLink)}</span>);
}

function DataTableBlock({ block, onOpenFileLink }) {
  return <div className="temp-ai-data-table-scroll">
    <table className="temp-ai-data-table">
      <caption>{block.title || "Data table"}</caption>
      <thead><tr>{block.headers.map((header, index) => <th key={`header-${index}`} scope="col">{richInlineText(header, onOpenFileLink)}</th>)}</tr></thead>
      <tbody>{block.rows.map((row, rowIndex) => <tr key={`row-${rowIndex}`}>
        {row.map((cell, cellIndex) => <td key={`cell-${cellIndex}`}>{richInlineText(cell, onOpenFileLink)}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function SelectableQuestionBlock({ block, onSelectAnswer }) {
  const [selected, setSelected] = useState([]);
  const [customAnswer, setCustomAnswer] = useState("");
  const [status, setStatus] = useState("");
  const customAnswerId = useId();
  const isDisabled = typeof onSelectAnswer !== "function";
  const toggleOption = option => {
    setStatus("");
    setSelected(current => current.includes(option)
      ? current.filter(value => value !== option)
      : block.allowMultiple ? [...current, option] : [option]);
  };
  const submit = event => {
    event?.preventDefault?.();
    const selectedOptions = block.options.filter(option => selected.includes(option));
    const custom = customAnswer.trim();
    const parts = [];
    if (selectedOptions.length) parts.push(`Selected: ${selectedOptions.join("; ")}`);
    if (custom) parts.push(parts.length ? `Additional details: ${custom}` : custom);
    const answer = parts.join("\n").trim().slice(0, 8_000);
    if (!answer || isDisabled) return;
    if (onSelectAnswer(answer) === false) return;
    setStatus("Follow-up submitted.");
  };
  return <section className="temp-ai-question-card" aria-label="AI follow-up question">
    <h3>{block.prompt}</h3>
    <p className="temp-ai-question-hint">{block.allowMultiple ? "Choose any that fit, add context, then send." : "Choose one, add context, then send."}</p>
    <div className="temp-ai-question-options" role="group" aria-label="Answer options">
      {block.options.map((option, index) => {
        const pressed = selected.includes(option);
        return <button key={`option-${index}`} type="button" className={pressed ? "is-selected" : ""} aria-pressed={pressed} disabled={isDisabled} onClick={() => toggleOption(option)}><span aria-hidden="true">{pressed ? "✓" : ""}</span>{option}</button>;
      })}
    </div>
    <form className="temp-ai-question-custom" onSubmit={submit}>
      <label htmlFor={customAnswerId}>{block.customAnswerLabel || "Your answer or extra details"} <small>(optional if you chose an option)</small></label>
      <textarea
        id={customAnswerId}
        rows={3}
        maxLength={1_000}
        value={customAnswer}
        onChange={event => { setCustomAnswer(event.target.value); setStatus(""); }}
        placeholder="Add a detail, constraint, or your own answer"
        disabled={isDisabled}
      />
      <button type="submit" disabled={isDisabled || (!selected.length && !customAnswer.trim())}>Send answer <span aria-hidden="true">↑</span></button>
    </form>
    {status && <p className="temp-ai-question-status" role="status" aria-live="polite">{status}</p>}
  </section>;
}

function MessageContent({ content, onOpenFileLink, onSelectAnswer }) {
  const safeContent = stripToolMarkupForDisplay(content);
  return <div className="temp-ai-message-text">{parseFencedBlocks(safeContent).map((block, index) => {
    if (block.type === "code") return <CodeBlock key={`code-${index}`} language={block.language} code={block.text} />;
    if (block.type === "heading") {
      const Heading = block.level === 1 ? "h2" : block.level === 2 ? "h3" : "h4";
      return <Heading key={`heading-${index}`} className={`temp-ai-message-heading level-${block.level}`}>{richInlineText(block.text, onOpenFileLink)}</Heading>;
    }
    if (block.type === "large-text") return <p key={`large-text-${index}`} className="temp-ai-large-text">{richInlineText(block.text, onOpenFileLink)}</p>;
    if (block.type === "highlight") return <p key={`highlight-block-${index}`} className="temp-ai-highlight-block"><mark>{richInlineText(block.text, onOpenFileLink)}</mark></p>;
    if (block.type === "data-table") return <DataTableBlock key={`table-${index}`} block={block} onOpenFileLink={onOpenFileLink} />;
    if (block.type === "question") return <SelectableQuestionBlock key={`question-${index}`} block={block} onSelectAnswer={onSelectAnswer} />;
    if (block.type === "callout") return <aside key={`callout-${index}`} className={`temp-ai-callout tone-${block.tone}`} role="note">
      {block.title && <h4>{block.title}</h4>}{block.text && <p>{richInlineText(block.text, onOpenFileLink)}</p>}
    </aside>;
    return <p key={`text-${index}`}>{richInlineText(block.text, onOpenFileLink)}</p>;
  })}</div>;
}

function AssistantTimeline({ message, onOpenFileLink, onSelectAnswer }) {
  const timeline = normalizeAssistantTimeline(message.timeline);
  const tools = Array.isArray(message.toolUsage) ? message.toolUsage : [];
  const timelineToolKeys = new Set(timeline.filter(block => block.type === "tool").map(block => block.toolKey));
  const legacyTools = tools.filter((tool, index) => !timelineToolKeys.has(String(tool.key || `${tool.name}-${index}`)));
  const toolsByKey = new Map(tools.map((tool, index) => [String(tool.key || `${tool.name}-${index}`), tool]));
  if (!timeline.length && !legacyTools.length) return message.content
    ? <MessageContent content={message.content} onOpenFileLink={path => onOpenFileLink?.(path, message.id)} onSelectAnswer={onSelectAnswer} />
    : null;

  const timelineItems = [];
  for (let index = 0; index < timeline.length;) {
    const block = timeline[index];
    if (block.type !== "tool") {
      timelineItems.push(block);
      index++;
      continue;
    }
    const group = [];
    const groupId = block.id || `tool-group-${index}`;
    while (index < timeline.length && timeline[index].type === "tool") {
      const toolBlock = timeline[index++];
      const tool = toolsByKey.get(toolBlock.toolKey);
      if (tool) group.push(tool);
    }
    if (group.length) timelineItems.push({ id: groupId, type: "tool-group", tools: group });
  }

  const lastInterruptedAnswer = new Map();
  for (const block of timeline) {
    const attemptKey = block.attemptId || "legacy";
    if (block.type === "answer" && block.status === "interrupted") lastInterruptedAnswer.set(attemptKey, block.id);
  }
  const latestAttemptKey = timeline.at(-1)?.attemptId || "legacy";
  const hasAnswer = timeline.some(block => block.type === "answer");
  return <div className="temp-ai-timeline" aria-label="Assistant response timeline">
    {legacyTools.length > 0 && <ToolActivityGroup tools={legacyTools} />}
    {timelineItems.map((item, index) => {
      if (item.type === "tool-group") return <ToolActivityGroup key={item.id} tools={item.tools} />;
      const attemptKey = item.attemptId || "legacy";
      const showInterrupted = item.status === "interrupted" && lastInterruptedAnswer.get(attemptKey) === item.id
        && !(message.interrupted && attemptKey === latestAttemptKey);
      return <section key={item.id || `answer-${index}`} className="temp-ai-answer-block">
        {showInterrupted && <small className="temp-ai-attempt-status">Interrupted attempt</small>}
        <MessageContent content={item.text} onOpenFileLink={path => onOpenFileLink?.(path, message.id)} onSelectAnswer={onSelectAnswer} />
      </section>;
    })}
    {!hasAnswer && message.content && <section className="temp-ai-answer-block"><MessageContent content={message.content} onOpenFileLink={path => onOpenFileLink?.(path, message.id)} onSelectAnswer={onSelectAnswer} /></section>}
  </div>;
}

function CommandSlide({ tool }) {
  const running = tool.state === "running";
  const [expanded, setExpanded] = useState(running);
  const wasRunningRef = useRef(running);
  const outputRef = useRef(null);
  useEffect(() => {
    if (running) setExpanded(true);
    else if (wasRunningRef.current) setExpanded(false);
    wasRunningRef.current = running;
  }, [running]);
  useLayoutEffect(() => {
    if (expanded && outputRef.current) outputRef.current.scrollTop = outputRef.current.scrollHeight;
  }, [running, expanded, tool.stdout, tool.stderr]);
  const exitCode = Number.isSafeInteger(Number(tool.exitCode)) ? Number(tool.exitCode) : null;
  const errorText = String(tool.stderr || tool.error || "");
  return <details className={`temp-ai-command-slide${running ? " is-running" : ""}`} open={expanded} aria-busy={running}
    onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><code>{tool.command || tool.query || "Command"}</code><small>{running ? "Running" : exitCode === null ? (tool.state === "failed" ? "Failed" : "Done") : `Exit ${exitCode}`}</small></summary>
    <div className="temp-ai-command-output" ref={outputRef}>
      <section><h4>Exact command</h4><pre className="temp-ai-command-line">{tool.command || tool.query || ""}</pre></section>
      <section><h4>stdout</h4><pre>{String(tool.stdout || "") || "(no output)"}</pre></section>
      <section><h4>stderr / error</h4><pre>{errorText || "(none)"}</pre></section>
      <section><h4>Exit status</h4><pre>{running ? "Running" : exitCode === null ? (tool.state === "failed" ? "Failed (status unavailable)" : "Unknown") : String(exitCode)}</pre></section>
    </div>
  </details>;
}

function ToolActivityGroup({ tools = [] }) {
  const running = tools.some(tool => tool.state === "running");
  const runningTool = [...tools].reverse().find(tool => tool.state === "running");
  const failed = tools.some(tool => tool.state === "failed");
  const active = running;
  const [expanded, setExpanded] = useState(active);
  const wasActiveRef = useRef(active);
  useEffect(() => {
    if (active) setExpanded(true);
    else if (wasActiveRef.current) setExpanded(false);
    wasActiveRef.current = active;
  }, [active]);
  const label = running
    ? FRIENDLY_TOOL_STATUS[runningTool?.name] || `${toolLabel(runningTool?.name)}…`
    : failed ? "Some steps failed" : "Steps complete";
  return <details className={`temp-ai-tool-group${active ? " is-running" : " is-settled"}`} open={expanded} aria-busy={active}
    onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="temp-ai-tool-group-summary">
      <span className={`temp-ai-activity-mark${active ? " is-running" : failed ? " is-failed" : ""}`} aria-hidden="true">{active ? "◌" : failed ? "!" : "✓"}</span>
      <span><b>{label}</b><small>{tools.length} tool {tools.length === 1 ? "step" : "steps"}</small></span>
    </summary>
    <div className="temp-ai-tool-group-body">
      <ol className="temp-ai-tool-rows" aria-label="Tools used in this step">
        {tools.map((tool, index) => {
          const state = ["running", "complete", "failed"].includes(tool.state) ? tool.state : "complete";
          const summary = String(tool.summary || tool.query || (state === "running" ? "Working…" : state === "failed" ? "No error summary was returned." : ""));
          const command = String(tool.command || tool.query || "").trim() || "(no command provided)";
          const searchResults = tool.name === "search_web" && Array.isArray(tool.results) ? tool.results.slice(0, 6) : [];
          return <li key={tool.key || `${tool.name}-${index}`} className={`temp-ai-tool-row is-${state}`}>
            <span className={`temp-ai-activity-mark is-${state}`} aria-hidden="true">{state === "running" ? "◌" : state === "failed" ? "!" : "✓"}</span>
            <span className="temp-ai-activity-copy"><b>{toolLabel(tool.name)}</b><small>{summary}</small></span>
            {state !== "complete" && <span className={`temp-ai-activity-state is-${state}`} role={state === "running" ? "status" : undefined}>{state === "running" ? "Running" : "Failed"}</span>}
            {COMMAND_CLIENT_TOOL_IDS.has(tool.name) && <CommandSlide tool={{ ...tool, command, state }} />}
            {searchResults.length > 0 && <ul className="temp-ai-tool-results">{searchResults.map((result, resultIndex) => <li key={`${result.url}-${resultIndex}`}>
              <div className="temp-ai-tool-result-card">
                <a className="temp-ai-tool-result-title" href={result.url} target="_blank" rel="noopener noreferrer"><b>{result.title}</b></a>
                <div className="temp-ai-tool-result-meta">
                  {result.source && <span>{result.source}</span>}
                  {result.publishedAt && <time dateTime={result.publishedAt}>{new Date(result.publishedAt).toLocaleDateString()}</time>}
                  {result.sourceUrl && <a href={result.sourceUrl} target="_blank" rel="noopener noreferrer">Publisher site ↗</a>}
                </div>
                {result.snippet && <p>{result.snippet}</p>}
              </div>
            </li>)}</ul>}
          </li>;
        })}
      </ol>
    </div>
  </details>;
}

const MessageBubble = memo(function MessageBubble({
  message, isWorking = false, isSpeaking = false, isLatestMessage = false,
  hasRetryRequest = false, showInlineRetry = false, retryDisabled = false, retryLabel = "Retry", regenerateDisabled = false,
  editingDisabled = false, databaseActionsAvailable = true, artifactDownloadsAvailable = true, onOpenFileLink, onSelectAnswer, onPreviewArtifact, onDownloadArtifact, onDownloadSvgPng,
  onReadAloud, onRetry, onRegenerate, onSaveEdit, onSwitchVersion,
}) {
  const [copyState, setCopyState] = useState("Copy");
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(String(message.content || ""));
  const copyTimerRef = useRef(null);
  const versions = Array.isArray(message.versions) ? message.versions : [];
  const activeVersionIndex = Number.isSafeInteger(Number(message.activeVersionIndex))
    ? Math.max(0, Math.min(versions.length - 1, Number(message.activeVersionIndex)))
    : 0;
  const fileCards = filterPinnedChatArtifacts(message.artifacts, message.pinnedArtifacts);
  const databaseFileCards = message.role === "assistant" ? normalizeAIDatabaseDownloadCards(message.databaseFileCards) : [];
  const hasRunningTool = (message.toolUsage || []).some(tool => tool.state === "running");
  const requestElapsed = message.role === "assistant" && message.requestInfo?.requestId ? formatRequestElapsed(message.requestInfo.elapsedMs) : "";

  useEffect(() => {
    if (!editing) setEditDraft(String(message.content || ""));
    setCopyState("Copy");
  }, [message.id, message.content, editing]);
  useEffect(() => () => window.clearTimeout(copyTimerRef.current), []);

  async function copyMessage() {
    const text = String(message.content ?? "");
    try {
      if (globalThis.navigator?.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else throw new Error("Clipboard API unavailable");
    } catch {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.setAttribute("readonly", "");
        Object.assign(textarea.style, { position: "fixed", left: "-10000px", top: "0" });
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand("copy");
        textarea.remove();
        if (!copied) throw new Error("Copy failed");
      } catch {
        setCopyState("Copy failed");
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopyState("Copy"), 1800);
        return;
      }
    }
    setCopyState("Copied ✓");
    window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopyState("Copy"), 1600);
  }

  function submitEdit(event) {
    event.preventDefault();
    if (editingDisabled || !editDraft.trim()) return;
    const accepted = onSaveEdit?.(message.id, editDraft);
    if (accepted !== false) setEditing(false);
  }

  return <article className={`temp-ai-message ${message.role}${message.superseded ? " is-previous-answer" : ""}`}>
    <div className="temp-ai-message-content">
      <div className="temp-ai-message-label">{message.role === "user" ? "You" : message.superseded ? "Nish AI · Previous response" : "Nish AI"}{requestElapsed && <span className="temp-ai-request-info" title={`Request ${message.requestInfo.requestId}`} aria-label={`Elapsed ${requestElapsed}`}>{requestElapsed}</span>}</div>
      {message.role === "assistant" && <AssistantTimeline message={message} onOpenFileLink={onOpenFileLink} onSelectAnswer={onSelectAnswer} />}
      {message.role === "assistant" && isWorking && !hasRunningTool && <p className="temp-ai-progress-slider" role="status" aria-label={friendlyWorkingStatus(message)}><span className="temp-ai-progress-indicator" aria-hidden="true" /></p>}
      {editing ? <form className="temp-ai-message-edit" onSubmit={submitEdit}>
        <textarea aria-label="Edit your message" autoFocus maxLength={8_000} rows={3} value={editDraft} onChange={event => setEditDraft(event.target.value)} />
        <div className="temp-ai-message-edit-actions">
          <button type="submit" disabled={editingDisabled || !editDraft.trim()}>Save &amp; Submit</button>
          <button type="button" onClick={() => { setEditDraft(String(message.content || "")); setEditing(false); }}>Cancel</button>
        </div>
      </form> : message.role === "user" && message.content && <MessageContent content={message.content} onOpenFileLink={path => onOpenFileLink?.(path, message.id)} />}
      {message.incomplete && <div className="temp-ai-incomplete" role="status">{message.incompleteReason === "text_file" ? "The text file was not finalized, so no download is available. The response budget ended before the final file chunk." : "The reply reached the automatic recovery limit; the completed portion is shown above."}</div>}
      {message.role === "assistant" && message.interrupted && !isWorking && <div className="temp-ai-interrupted" role="status">
        <span>{hasRetryRequest ? "This reply was interrupted. Retry to continue it." : "This reply did not finish."}</span>
        {showInlineRetry && <button type="button" onClick={onRetry} disabled={retryDisabled}>{retryLabel}</button>}
      </div>}
      {fileCards.length > 0 && <div className="temp-ai-artifacts">{fileCards.map(artifact => {
        const expired = artifact.expired === true || isServerPdfArtifactExpired(artifact);
        const serverPdf = isServerStoredPdfArtifact(artifact);
        return <div className={`temp-ai-artifact${expired ? " is-expired" : ""}`} key={artifact.id}>
          <span aria-hidden="true">{artifact.mediaType?.startsWith("image/") ? "◈" : artifact.mediaType === "application/pdf" ? "▧" : artifact.mediaType === "application/zip" ? "▣" : "▤"}</span>
          <div><b>{artifact.filename}</b><small>{expired ? serverPdf ? "Secure PDF download expired" : "File content is unavailable in this chat" : serverPdf ? `Private server download · expires ${new Date(artifact.expiresAt).toLocaleString()}` : `Saved in this browser · ${artifact.mediaType}`}</small></div>
          {!expired && <><button type="button" onClick={() => onPreviewArtifact(artifact)}>View</button><button type="button" disabled={serverPdf && !artifactDownloadsAvailable} onClick={() => onDownloadArtifact(artifact)}>{artifact.mediaType === "image/svg+xml" ? "Download SVG" : "Download"}</button>{artifact.mediaType === "image/svg+xml" && <button type="button" onClick={() => void onDownloadSvgPng(artifact)}>Download PNG</button>}</>}
        </div>;
      })}</div>}
      {databaseFileCards.length > 0 && <div className="temp-ai-database-file-cards" aria-label="Private files">{databaseFileCards.map(file => <div className="temp-ai-database-file-card" key={`${file.vaultId}:${file.id}`}>
        <span aria-hidden="true">{file.mediaType === "application/pdf" ? "▧" : file.mediaType.startsWith("image/") ? "◈" : "▤"}</span>
        <div><b title={file.filename}>{file.filename}</b><small>Private file · {formatAIDatabaseBytes(file.size)} · {file.isPinned === true ? "Pinned for AI context" : file.isPinned === false ? "Not pinned" : "Private original"}</small></div>
        {databaseActionsAvailable ? <a href={aiDatabaseFileDownloadUrl(file.vaultId, file.id)} download={file.filename} aria-label={`Download original ${file.filename}`}>Download original</a> : <span className="temp-ai-database-file-unavailable" aria-disabled="true">Vault unavailable</span>}
      </div>)}</div>}
      <div className="temp-ai-message-actions">
        <button type="button" className={`temp-ai-message-action${copyState === "Copied ✓" ? " is-copied" : ""}`} aria-label={copyState === "Copied ✓" ? "Copied message" : "Copy message"} onClick={copyMessage}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></svg>
          <span>{copyState}</span>
        </button>
        {message.role === "user" && !editing && <button type="button" className="temp-ai-message-action" aria-label="Edit message" disabled={editingDisabled} onClick={() => { setEditDraft(String(message.content || "")); setEditing(true); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16.5-.8 4.3 4.3-.8L20 7.5 16.5 4 4 16.5Z" /><path d="m14.8 5.7 3.5 3.5" /></svg><span>Edit</span>
        </button>}
        {message.role === "assistant" && message.content && <button type="button" className="temp-ai-icon-button" aria-label={isSpeaking ? "Stop read aloud" : "Read aloud"} title={isSpeaking ? "Stop read aloud" : "Read aloud"} aria-pressed={isSpeaking} onClick={() => onReadAloud(message.content, message.id)}>
          {isSpeaking ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7h8v10H8z" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" /><path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a8.5 8.5 0 0 1 0 11" /></svg>}
        </button>}
        {message.role === "assistant" && isLatestMessage && !message.superseded && !message.clientToolResult && message.content && <button type="button" className="temp-ai-message-action" aria-label="Regenerate response" title="Regenerate response" disabled={regenerateDisabled} onClick={() => onRegenerate(message.id)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.8 9A7 7 0 0 1 18 7l2 5M4 12l2 5a7 7 0 0 0 12.2-2" /></svg><span>Regenerate</span>
        </button>}
      </div>
      {message.role === "user" && versions.length > 1 && <div className="temp-ai-version-switcher" aria-label={`Message version ${activeVersionIndex + 1} of ${versions.length}`}>
        <button type="button" aria-label="Previous version" disabled={editingDisabled || editing || activeVersionIndex <= 0} onClick={() => onSwitchVersion?.(message.id, activeVersionIndex - 1)}>‹</button>
        <span>{activeVersionIndex + 1} / {versions.length}</span>
        <button type="button" aria-label="Next version" disabled={editingDisabled || editing || activeVersionIndex >= versions.length - 1} onClick={() => onSwitchVersion?.(message.id, activeVersionIndex + 1)}>›</button>
      </div>}
    </div>
  </article>;
});

function retryAfterSeconds(value, now = Date.now()) {
  const retryAfter = String(value || "").trim();
  if (!retryAfter) return 0;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.ceil(seconds), 604_800);
  const retryAt = Date.parse(retryAfter);
  if (!Number.isFinite(retryAt)) return 0;
  return Math.min(Math.max(0, Math.ceil((retryAt - now) / 1000)), 604_800);
}

const PRIVATE_AI_ERROR_DETAIL_RE = /\b(?:groq|openrouter|gemini|openai|anthropic|claude|deepseek|bazaarlink|jina|vercel|cloudflare|provider|upstream|postgres(?:ql)?|mysql|mariadb|mongodb|redis|sqlite|oracle|bytea|sqlstate|database|schema|relation|column|table|migration|ai_database(?:_[a-z0-9_]+)?)\b|(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\//i;

function aiStreamErrorMessage(event) {
  if (event?.code === "AI_PROVIDER_FAILURE") return "The AI service is temporarily unavailable. Please try again.";
  const message = typeof event?.message === "string" ? event.message.trim().slice(0, 420) : "";
  if (message && message !== "The AI service is temporarily unavailable. Please try again." && !PRIVATE_AI_ERROR_DETAIL_RE.test(message)) return message;
  const statusValue = Number(event?.status ?? event?.details?.status);
  const status = Number.isSafeInteger(statusValue) && statusValue >= 100 && statusValue <= 599 ? statusValue : 0;
  const reason = String(event?.reason ?? event?.details?.reason ?? "");
  const descriptions = {
    rate_limited: "The AI service is busy right now",
    authentication_failed: "This request could not be authorized",
    request_rejected: "This request could not be completed",
    upstream_server_error: "The AI service encountered a temporary issue",
    upstream_http_error: "The AI service could not complete the request",
    timeout: "The AI service did not respond in time",
    network_error: "The AI service is temporarily unavailable",
  };
  const description = descriptions[reason];
  if (description) return `${description}${status ? ` (HTTP ${status})` : ""}. Please try again.`;
  if (message && !PRIVATE_AI_ERROR_DETAIL_RE.test(message)) return message;
  const errorText = typeof event?.error === "string" ? event.error.trim().slice(0, 420) : "";
  const error = errorText && !PRIVATE_AI_ERROR_DETAIL_RE.test(errorText) ? errorText : "The AI service is temporarily unavailable. Please try again.";
  return status ? `${error} (HTTP ${status}).` : error;
}

function safeSearchResults(results) {
  if (!Array.isArray(results)) return [];
  return results.slice(0, 6).flatMap(result => {
    if (!result || typeof result !== "object") return [];
    let url;
    try { url = new URL(String(result.url || "")); } catch { return []; }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 2_000) return [];
    const title = String(result.title || "").trim().slice(0, 240);
    if (!title) return [];
    const publishedAt = typeof result.publishedAt === "string" && Number.isFinite(Date.parse(result.publishedAt))
      ? new Date(Date.parse(result.publishedAt)).toISOString()
      : "";
    let sourceUrl = "";
    try {
      const candidate = new URL(String(result.sourceUrl || ""));
      if (["http:", "https:"].includes(candidate.protocol) && !candidate.username && !candidate.password && candidate.href.length <= 2_000) sourceUrl = candidate.href;
    } catch {}
    return [{
      title,
      url: url.href,
      snippet: typeof result.snippet === "string" ? stripSearchHtml(result.snippet) : "",
      ...(typeof result.source === "string" ? { source: result.source.slice(0, 100) } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    }];
  });
}

function artifactBlob(artifact) {
  const mediaType = artifact.mediaType || "application/octet-stream";
  if (artifact.encoding === "base64") {
    const binary = atob(artifact.content);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: mediaType });
  }
  return new Blob([artifact.content], { type: mediaType });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename || "nish-chat-artifact.txt";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function svgArtifactToPng(artifact) {
  if (artifact?.mediaType !== "image/svg+xml" || typeof artifact.content !== "string" || artifact.content.length > 1_500_000) throw new Error("Choose an SVG artifact smaller than 1.5 MB.");
  const source = artifact.content;
  if (!/^\s*(?:<\?xml[^>]*>\s*)?<svg\b/i.test(source) || /<(?:script|foreignObject|iframe|object|embed|image|use)\b|\bon[a-z]+\s*=|(?:href|src)\s*=|url\(\s*https?:/i.test(source)) throw new Error("This SVG contains active or external content and cannot be converted to PNG.");
  const root = source.match(/<svg\b([^>]*)>/i)?.[1] || "";
  const attr = name => root.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, "i"))?.[1];
  const viewBox = (attr("viewBox") || attr("viewbox") || "").trim().split(/[ ,]+/).map(Number);
  const parsedWidth = Number.parseFloat(attr("width")) || (viewBox.length === 4 ? viewBox[2] : 1200);
  const parsedHeight = Number.parseFloat(attr("height")) || (viewBox.length === 4 ? viewBox[3] : 800);
  if (!Number.isFinite(parsedWidth) || !Number.isFinite(parsedHeight) || parsedWidth <= 0 || parsedHeight <= 0) throw new Error("This SVG has invalid dimensions.");
  const scale = Math.min(1, 4096 / parsedWidth, 4096 / parsedHeight);
  const width = Math.max(1, Math.round(parsedWidth * scale));
  const height = Math.max(1, Math.round(parsedHeight * scale));
  const objectUrl = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = objectUrl;
    if (typeof image.decode === "function") await image.decode();
    else await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error("The SVG could not be rendered.")); });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("This browser cannot create a PNG canvas.");
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("PNG export failed in this browser.")), "image/png"));
    if (blob.size > 20_000_000) throw new Error("The PNG export exceeds 20 MB.");
    return blob;
  } finally { URL.revokeObjectURL(objectUrl); }
}

export default function TempAIChatPage() {
  usePageMeta(NISH_AI_CHAT_META);
  const clientIssues = useSyncExternalStore(subscribeToClientIssues, getClientIssuesSnapshot, getClientIssuesServerSnapshot);
  const aiServiceUnavailable = clientIssues.some(issue => issue.id === "ai_chat:service_unavailable" && issue.status === "active");
  const aiMemoryUnavailable = clientIssues.some(issue => issue.id === "ai_chat:memory_unavailable" && issue.status === "active");
  const fileVaultUnavailable = clientIssues.some(issue => issue.id === "file_vault:service_unavailable" && issue.status === "active");
  const aiArtifactsUnavailable = clientIssues.some(issue => issue.id === "ai_artifacts:service_unavailable" && issue.status === "active");
  const [account, setAccount] = useState(null);
  const [checkingAccount, setCheckingAccount] = useState(true);
  const [accountStatus, setAccountStatus] = useState("checking");
  const [messages, setMessages] = useState([]);
  const [chats, setChats] = useState([]);
  const [activeChatId, setActiveChatId] = useState("");
  const [memoryLoaded, setMemoryLoaded] = useState(false);
  const [visibleMessageCount, setVisibleMessageCount] = useState(CHAT_MESSAGE_PAGE_SIZE);
  const [draft, setDraft] = useState("");
  const [promptHandoff, setPromptHandoff] = useState(null);
  const [visionImage, setVisionImage] = useState(null);
  const [imageProcessing, setImageProcessing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activeAssistantId, setActiveAssistantId] = useState(null);
  const [retryRequest, setRetryRequest] = useState(null);
  const [retryNotBefore, setRetryNotBefore] = useState(0);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [previewArtifact, setPreviewArtifact] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [githubConnectorsOpen, setGitHubConnectorsOpen] = useState(false);
  const [githubStatus, setGitHubStatus] = useState(null);
  const [githubApprovals, setGitHubApprovals] = useState([]);
  const [githubApprovalBusyId, setGitHubApprovalBusyId] = useState("");
  const [githubApprovalNotice, setGitHubApprovalNotice] = useState("");
  const [vercelApprovals, setVercelApprovals] = useState([]);
  const [vercelApprovalBusyId, setVercelApprovalBusyId] = useState("");
  const [vercelApprovalNotice, setVercelApprovalNotice] = useState("");
  const [googleApprovals, setGoogleApprovals] = useState([]);
  const [googleApprovalBusyId, setGoogleApprovalBusyId] = useState("");
  const [googleApprovalNotice, setGoogleApprovalNotice] = useState("");
  const [chatMenuId, setChatMenuId] = useState("");
  const [chatDialog, setChatDialog] = useState(null);
  const [chatTitleDraft, setChatTitleDraft] = useState("");
  const [storageError, setStorageError] = useState("");
  const [storageCleaning, setStorageCleaning] = useState(false);
  const [workspaceClearing, setWorkspaceClearing] = useState(false);
  const [workspaceNotice, setWorkspaceNotice] = useState("");
  const [memoryWarning, setMemoryWarning] = useState("");
  const [speakingMessageId, setSpeakingMessageId] = useState(null);
  const [error, setError] = useState("");
  const storeRef = useRef(null);
  const promptHandoffRef = useRef(null);
  const activeChatRef = useRef(null);
  const chatsRef = useRef([]);
  const persistTimerRef = useRef(null);
  const suppressNextChatPersistRef = useRef(false);
  const storageCleanupGenerationRef = useRef(0);
  const storageCleaningRef = useRef(false);
  const summaryInFlightRef = useRef(new Set());
  const summaryTasksRef = useRef(new Map());
  const summaryAbortControllersRef = useRef(new Map());
  const abortRef = useRef(null);
  const activeRequestRef = useRef(null);
  const messagesRef = useRef([]);
  const speechRef = useRef(null);
  const visionImagePickerRef = useRef(null);
  const visionAbortRef = useRef(null);
  const persistentMemoryNotesRef = useRef([]);
  const messageScrollerRef = useRef(null);
  const pendingScrollRestoreRef = useRef(null);
  const pendingScrollToBottomRef = useRef(false);
  const shouldAutoScrollRef = useRef(true);
  const retryLastRequestRef = useRef(null);
  const regenerateMessageRef = useRef(null);
  const textareaRef = useRef(null);
  const chatMenuRef = useRef(null);
  if (!storeRef.current) storeRef.current = createBrowserChatStore();
  const invokeRetryLastRequest = useCallback(() => retryLastRequestRef.current?.(), []);
  const invokeRegenerateMessage = useCallback(messageId => regenerateMessageRef.current?.(messageId), []);

  const handleSessionExpired = useCallback(() => {
    activeRequestRef.current?.abort?.abort();
    abortRef.current?.abort();
    visionAbortRef.current?.abort();
    for (const controller of summaryAbortControllersRef.current.values()) controller.abort();
    storageCleanupGenerationRef.current++;
    window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = null;
    setAccount(null);
    setAccountStatus("guest");
    setGitHubStatus(null);
    setGitHubApprovals([]);
    setVercelApprovals([]);
    setGoogleApprovals([]);
    setGitHubConnectorsOpen(false);
    setGitHubApprovalBusyId("");
    setVercelApprovalBusyId("");
    setGoogleApprovalBusyId("");
    chatsRef.current = [];
    messagesRef.current = [];
    activeChatRef.current = null;
    setChats([]);
    setMessages([]);
    setActiveChatId("");
    setMemoryLoaded(false);
    setDraft("");
    setVisionImage(null);
    setPreviewArtifact(null);
    setError("");
    setRetryRequest(null);
    reportClientIssue("ai_chat", "account_required");
  }, []);

  const refreshGitHubApprovals = useCallback(async () => {
    try {
      const response = await fetch("/api/github/approvals", { cache: "no-store", credentials: "same-origin" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) return;
        throw new Error(typeof data.error === "string" ? data.error : "GitHub approvals could not be loaded.");
      }
      setGitHubApprovals(Array.isArray(data.proposals) ? data.proposals.slice(0, 10) : []);
    } catch { /* Pending approvals are refreshed again when Connectors is opened. */ }
  }, []);

  const refreshVercelApprovals = useCallback(async () => {
    try {
      const response = await fetch("/api/vercel/approvals", { cache: "no-store", credentials: "same-origin" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) return;
        throw new Error(typeof data.error === "string" ? data.error : "Vercel approvals could not be loaded.");
      }
      setVercelApprovals(Array.isArray(data.proposals) ? data.proposals.slice(0, 10) : []);
    } catch { /* Approval cards refresh when the Connectors panel is reopened. */ }
  }, []);

  const refreshGoogleApprovals = useCallback(async () => {
    try {
      const response = await fetch("/api/google/approvals", { cache: "no-store", credentials: "same-origin" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) return;
        throw new Error(typeof data.error === "string" ? data.error : "Google file approvals could not be loaded.");
      }
      setGoogleApprovals(Array.isArray(data.proposals) ? data.proposals.slice(0, 10) : []);
    } catch { /* Google approval cards refresh on new proposals and when Connectors opens. */ }
  }, []);

  useEffect(() => {
    if (account?.id) void refreshGoogleApprovals();
    else setGoogleApprovals([]);
  }, [account?.id, refreshGoogleApprovals]);

  async function decideVercelApproval(proposalId, decision, environmentValue) {
    const id = String(proposalId || "");
    if (!id || vercelApprovalBusyId) return;
    setVercelApprovalBusyId(id);
    setVercelApprovalNotice("");
    try {
      const response = await fetch("/api/vercel/approvals", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proposalId: id, decision, ...(typeof environmentValue === "string" ? { environmentValue } : {}) }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        handleSessionExpired();
        return;
      }
      if (data.status) {
        const settled = ["executed", "failed", "cancelled", "expired", "executing"].includes(data.status);
        setVercelApprovals(current => current.map(proposal => proposal.id === id
          ? { ...proposal, status: data.status, ...(data.decision ? { decision: data.decision } : {}), ...(data.summary ? { resultSummary: data.summary } : {}), ...(data.error ? { resultSummary: data.error } : {}) }
          : proposal));
        if (data.ok === true) setVercelApprovalNotice(data.summary || (decision === "deny" ? "Vercel change denied." : "Approved Vercel action completed."));
        else if (data.error) setVercelApprovalNotice(data.error);
        if (!response.ok && !settled) throw new Error(data.error || "The Vercel approval could not be completed.");
        void refreshVercelApprovals();
        return;
      }
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "The Vercel approval could not be completed.");
      void refreshVercelApprovals();
    } catch (reason) {
      setVercelApprovalNotice(reason?.message || "The Vercel approval could not be completed.");
      void refreshVercelApprovals();
    } finally { setVercelApprovalBusyId(""); }
  }

  async function decideGoogleApproval(proposalId, decision) {
    const id = String(proposalId || "");
    if (!id || googleApprovalBusyId) return;
    setGoogleApprovalBusyId(id);
    setGoogleApprovalNotice("");
    try {
      const response = await fetch("/api/google/approvals", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proposalId: id, decision }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        handleSessionExpired();
        return;
      }
      if (data.status) {
        const settled = ["executed", "failed", "cancelled", "expired", "executing"].includes(data.status);
        setGoogleApprovals(current => current.map(proposal => proposal.id === id
          ? { ...proposal, status: data.status, ...(data.decision ? { decision: data.decision } : {}), ...(data.policyScope ? { policyScope: data.policyScope } : {}), ...(data.summary ? { resultSummary: data.summary } : {}), ...(data.error ? { resultSummary: data.error } : {}), ...(data.file ? { file: data.file } : {}) }
          : proposal));
        if (data.ok === true) setGoogleApprovalNotice(data.summary || (decision === "deny" ? "Google file creation denied." : "Google file created."));
        else if (data.error) setGoogleApprovalNotice(data.error);
        if (data.ok === true && data.status === "executed") {
          const fileUrl = safeGoogleFileUrl(data.file?.url, data.file?.kind);
          if (fileUrl) {
            const kind = String(data.file?.kind || "");
            const openLabel = kind === "Google Doc" ? "Open it in Google Docs"
              : kind === "Google Sheet" ? "Open it in Google Sheets"
                : kind === "Google Slides presentation" ? "Open it in Google Slides" : "Open the Google file";
            const resultText = `${data.idempotent ? "The Google file was already created; this is the same file." : "Google file created."} [${openLabel}](${fileUrl})`;
            setConversation(current => current.some(message => message.role === "assistant" && String(message.content || "").includes(fileUrl))
              ? current
              : [...current, { id: makeId(), role: "assistant", content: resultText }]);
          }
        }
        if (!response.ok && !settled) throw new Error(data.error || "The Google file approval could not be completed.");
        return;
      }
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "The Google file approval could not be completed.");
      void refreshGoogleApprovals();
    } catch (reason) {
      const detail = typeof reason?.message === "string" && reason.message.trim() ? ` ${reason.message.trim()}` : "";
      setGoogleApprovalNotice(`Google did not confirm the result. Retry this same card to check it; do not submit a new creation request.${detail}`);
    } finally { setGoogleApprovalBusyId(""); }
  }

  async function decideGitHubApproval(proposalId, decision) {
    const id = String(proposalId || "");
    if (!id || githubApprovalBusyId) return;
    setGitHubApprovalBusyId(id);
    setGitHubApprovalNotice("");
    try {
      const response = await fetch("/api/github/approvals", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proposalId: id, decision }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        handleSessionExpired();
        return;
      }
      if (data.status) {
        const settled = ["executed", "failed", "cancelled", "expired", "executing"].includes(data.status);
        setGitHubApprovals(current => current.map(proposal => proposal.id === id
          ? { ...proposal, status: data.status, ...(data.decision ? { decision: data.decision } : {}), ...(data.summary ? { resultSummary: data.summary } : {}), ...(data.error ? { resultSummary: data.error } : {}) }
          : proposal));
        if (data.ok === true) setGitHubApprovalNotice(data.summary || (decision === "approve" ? "Approved GitHub action completed." : "GitHub proposal cancelled."));
        else if (data.error) setGitHubApprovalNotice(data.error);
        if (!response.ok && !settled) throw new Error(data.error || "The GitHub approval could not be completed.");
        void refreshGitHubApprovals();
        return;
      }
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "The GitHub approval could not be completed.");
      void refreshGitHubApprovals();
    } catch (reason) {
      setGitHubApprovalNotice(reason?.message || "The GitHub approval could not be completed.");
      void refreshGitHubApprovals();
    } finally { setGitHubApprovalBusyId(""); }
  }

  const setConversation = useCallback(updater => {
    setMessages(current => {
      const next = typeof updater === "function" ? updater(current) : updater;
      messagesRef.current = next;
      return next;
    });
  }, []);

  function resetMessageViewport() {
    setVisibleMessageCount(CHAT_MESSAGE_PAGE_SIZE);
    pendingScrollRestoreRef.current = null;
    pendingScrollToBottomRef.current = true;
    shouldAutoScrollRef.current = true;
  }

  function schedulePersistChat(record = activeChatRef.current) {
    if (!record || !storeRef.current) return;
    window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      storeRef.current?.save(record).then(() => setStorageError("")).catch(reason => setStorageError(reason?.message || "Could not save this chat in browser storage."));
    }, 220);
  }

  function replaceActiveChat(patch) {
    const current = activeChatRef.current;
    if (!current) return null;
    const changes = typeof patch === "function" ? patch(current) : patch;
    const next = { ...current, ...changes, updatedAt: Date.now() };
    activeChatRef.current = next;
    chatsRef.current = chatsRef.current.map(chat => chat.id === next.id ? next : chat).sort((a, b) => b.updatedAt - a.updatedAt);
    setChats(chatsRef.current);
    schedulePersistChat(next);
    return next;
  }

  async function persistActiveChat(patch) {
    const next = replaceActiveChat(patch);
    if (!next) return null;
    window.clearTimeout(persistTimerRef.current);
    try {
      const saved = await storeRef.current.save(next);
      const activeIsNewer = activeChatRef.current?.id === saved.id && activeChatRef.current.updatedAt > saved.updatedAt;
      if (activeChatRef.current?.id === saved.id && !activeIsNewer) activeChatRef.current = saved;
      const canonical = activeIsNewer ? activeChatRef.current : saved;
      chatsRef.current = chatsRef.current.map(chat => chat.id === saved.id ? canonical : chat).sort((a, b) => b.updatedAt - a.updatedAt);
      setChats(chatsRef.current);
      setStorageError("");
      return saved;
    } catch (reason) {
      const message = reason?.message || "Could not save this chat in browser storage.";
      setStorageError(message);
      throw new Error(message);
    }
  }

  async function saveAccountMemoryNotes(notes) {
    const saved = new Set(persistentMemoryNotesRef.current);
    if (aiServiceUnavailable || aiMemoryUnavailable) {
      setMemoryWarning("Account memory is unavailable. These notes were not sent or stored; retry after the account memory service recovers.");
      return;
    }
    let apiError = null;
    for (const note of notes) {
      if (saved.has(note)) continue;
      try {
        const response = await fetch("/api/ai-memory", {
          method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
          body: JSON.stringify({ note }),
        });
        const data = await response.json().catch(() => ({}));
        if (response.status === 401) {
          handleSessionExpired();
          throw new Error("Sign in to save account memory. Local browser chats remain private to this device.");
        }
        if (!response.ok || !Array.isArray(data.notes)) throw new Error(data.error || "Account memory could not be saved.");
        resolveClientIssue("ai_chat", "memory_unavailable");
        for (const savedNote of data.notes) if (typeof savedNote === "string") saved.add(savedNote);
        persistentMemoryNotesRef.current = [...saved].slice(-20);
      } catch (reason) { apiError = reason; break; }
    }
    if (apiError) {
      persistentMemoryNotesRef.current = [...saved].slice(-20);
      throw apiError;
    }
    try { await persistActiveChat({ memoryNotes: notes }); }
    catch { setMemoryWarning("Account memory was saved, but this browser could not save the extra chat-local copy."); }
    persistentMemoryNotesRef.current = [...saved].slice(-20);
  }

  useEffect(() => {
    if (!account?.id) {
      setGitHubApprovals([]);
      setVercelApprovals([]);
      return;
    }
    void refreshGitHubApprovals();
    void refreshVercelApprovals();
  }, [account?.id, refreshGitHubApprovals, refreshVercelApprovals]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Nish AI Chat | Nish Productions";
    return () => { document.title = previousTitle; };
  }, []);

  useEffect(() => {
    let storage = null;
    try { storage = window.localStorage; } catch {}
    const handoffResult = readNishPromptHandoff({ storage, hash: window.location.hash });
    if (!handoffResult?.handoff) return;
    promptHandoffRef.current = handoffResult.handoff;
    setPromptHandoff(handoffResult.handoff);
    setDraft(current => current.trim() ? current : handoffResult.handoff.userPrompt);
    setWorkspaceNotice(`${handoffResult.handoff.title || "PromptVault prompt"} is ready to edit. It will not send until you choose Send.`);
    if (handoffResult.source === "url" && window.location.hash.startsWith(NISH_AI_PROMPT_HANDOFF_HASH_PREFIX)) {
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/me", { cache: "no-store" })
      .then(async response => ({ response, data: await response.json().catch(() => ({})) }))
      .then(({ response, data }) => {
        if (!active) return;
        if (response.status === 401 || response.status === 403) {
          setAccountStatus("guest");
          reportClientIssue("ai_chat", "account_required");
          return;
        }
        if (!response.ok) throw new Error("Account verification is unavailable.");
        if (!data.user) {
          setAccountStatus("guest");
          reportClientIssue("ai_chat", "account_required");
          return;
        }
        setAccount(data.user);
        setAccountStatus("ready");
        clearClientIssue("ai_chat", "account_required");
        resolveClientIssue("account", "session_unavailable");
      })
      .catch(() => {
        if (active) {
          setAccountStatus("offline");
          reportClientIssue("account", "session_unavailable");
        }
      })
      .finally(() => { if (active) setCheckingAccount(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!aiServiceUnavailable) return undefined;
    activeRequestRef.current?.abort?.abort();
    abortRef.current?.abort();
    for (const controller of summaryAbortControllersRef.current.values()) controller.abort();
    return undefined;
  }, [aiServiceUnavailable]);

  useEffect(() => {
    persistentMemoryNotesRef.current = [];
  }, [account?.id]);

  useEffect(() => {
    if (!account) return undefined;
    let live = true;
    const owner = String(account.id ?? account.username ?? "");
    setMemoryLoaded(false);
    setStorageError("");
    (async () => {
      let records = await storeRef.current.list(owner);
      if (!records.length) {
        const migrated = await storeRef.current.migrateLegacySession(owner).catch(() => null);
        if (migrated) records = [migrated];
      }
      if (!records.length) {
        const firstChat = createChatRecord(owner);
        try { await storeRef.current.save(firstChat); } catch (reason) { if (live) setStorageError(reason?.message || "Browser chat storage is unavailable."); }
        records = [firstChat];
      }
      if (!live) return;
      records = records.sort((a, b) => b.updatedAt - a.updatedAt);
      const savedActiveId = storeRef.current.getActiveChatId(owner);
      const active = records.find(chat => chat.id === savedActiveId) || records[0];
      storeRef.current.setActiveChatId(owner, active.id);
      activeChatRef.current = active;
      chatsRef.current = records;
      messagesRef.current = active.messages;
      resetMessageViewport();
      setChats(records);
      setActiveChatId(active.id);
      setMessages(active.messages);
      const interruptedTask = findLatestInterruptedTask(active.messages);
      if (interruptedTask?.assistantMessage) {
        const history = buildContinuationHistory(active.messages, interruptedTask, "Continue");
        if (history.length && history.at(-1)?.role === "user") {
          setRetryRequest({
            history,
            assistantMessage: interruptedTask.assistantMessage,
            workflowState: interruptedTask.assistantMessage.workflowState,
            generateTitle: active.titleSource === "default",
            currentUserRequest: "Continue",
            ...(resumableTaskRequest(interruptedTask) ? { resumeTaskRequest: resumableTaskRequest(interruptedTask) } : {}),
            mode: "continue",
          });
          setError("The latest reply was interrupted. Continue it to resume the saved task and tool progress.");
        }
      }
      setMemoryLoaded(true);
    })().catch(reason => {
      if (!live) return;
      setStorageError(reason?.message || "Could not open chats saved in this browser.");
      const fallback = createChatRecord(owner);
      activeChatRef.current = fallback;
      chatsRef.current = [fallback];
      messagesRef.current = [];
      resetMessageViewport();
      setChats([fallback]);
      setActiveChatId(fallback.id);
      setMessages([]);
      setMemoryLoaded(true);
    });
    return () => { live = false; };
  }, [account?.id, account?.username]);

  useEffect(() => {
    if (!memoryLoaded || !activeChatRef.current || activeChatRef.current.id !== activeChatId) return;
    if (suppressNextChatPersistRef.current) {
      suppressNextChatPersistRef.current = false;
      return;
    }
    const updated = { ...activeChatRef.current, messages, updatedAt: Date.now() };
    activeChatRef.current = updated;
    chatsRef.current = chatsRef.current.map(chat => chat.id === updated.id ? updated : chat).sort((a, b) => b.updatedAt - a.updatedAt);
    setChats(chatsRef.current);
    schedulePersistChat(updated);
  }, [messages, memoryLoaded, activeChatId]);

  const messageWindow = useMemo(() => getVisibleMessageWindow(messages, visibleMessageCount), [messages, visibleMessageCount]);
  const visibleMessages = messageWindow.messages;
  const olderMessageCount = messageWindow.earlierCount;

  function loadOlderMessages(loadAll = false) {
    const element = messageScrollerRef.current;
    if (!element || olderMessageCount <= 0 || pendingScrollRestoreRef.current) return;
    pendingScrollRestoreRef.current = { height: element.scrollHeight, top: element.scrollTop };
    shouldAutoScrollRef.current = false;
    setVisibleMessageCount(current => getNextVisibleMessageCount(current, messages.length, loadAll));
  }

  function handleMessageScroll(event) {
    const element = event.currentTarget;
    const distanceFromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom <= 80;
    if (!pendingScrollRestoreRef.current && shouldLoadOlderMessages(element.scrollTop, olderMessageCount)) loadOlderMessages();
  }

  useLayoutEffect(() => {
    const element = messageScrollerRef.current;
    if (!element) return;
    const previous = pendingScrollRestoreRef.current;
    if (previous) {
      element.scrollTop = restoreScrollTopAfterPrepend(previous.height, previous.top, element.scrollHeight);
      pendingScrollRestoreRef.current = null;
      return;
    }
    if (pendingScrollToBottomRef.current) {
      element.scrollTop = element.scrollHeight;
      pendingScrollToBottomRef.current = false;
      shouldAutoScrollRef.current = true;
      return;
    }
    if (shouldAutoScrollRef.current) element.scrollTop = element.scrollHeight;
  }, [messages, busy, activeChatId, memoryLoaded, visibleMessageCount]);
  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = event => { if (event.key === "Escape") setSidebarOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [sidebarOpen]);
  useEffect(() => () => { window.speechSynthesis?.cancel(); }, []);
  useEffect(() => {
    const endTemporaryPage = () => {
      const active = activeRequestRef.current;
      let record = activeChatRef.current;
      if (active) {
        const interrupted = messagesRef.current.map(message => message.id === active.assistantMessage.id
          ? {
            ...message,
            interrupted: true,
            ...(sanitizeAIWorkflowState(active.workflowState || message.workflowState) ? { workflowState: sanitizeAIWorkflowState(active.workflowState || message.workflowState) } : {}),
            toolUsage: (message.toolUsage || []).map(tool => tool.state === "running" ? { ...tool, state: "failed", summary: "Response interrupted" } : tool),
          }
          : message);
        messagesRef.current = interrupted;
        setMessages(interrupted);
        if (record) {
          record = { ...record, messages: interrupted, updatedAt: Date.now() };
          activeChatRef.current = record;
          chatsRef.current = chatsRef.current.map(chat => chat.id === record.id ? record : chat);
          setChats(chatsRef.current);
        }
        const interruptedTask = findLatestInterruptedTask(interrupted);
        const resumeAssistant = interruptedTask?.assistantMessage || messagesRef.current.find(message => message.id === active.assistantMessage.id) || active.assistantMessage;
        const history = interruptedTask ? buildContinuationHistory(interrupted, interruptedTask, "Continue") : active.history;
        setRetryRequest({
          history,
          assistantMessage: resumeAssistant,
          workflowState: active.workflowState || resumeAssistant.workflowState,
          failureText: active.failureText,
          generateTitle: active.generateTitle,
          visionDescription: active.visionDescription,
          userPromptInstructions: active.userPromptInstructions,
          currentUserRequest: interruptedTask ? "Continue" : active.currentUserRequest,
          ...(interruptedTask ? { resumeTaskRequest: resumableTaskRequest(interruptedTask) } : {}),
          mode: "continue",
        });
        setError("The latest reply was interrupted. Continue it to resume the saved task and tool progress.");
      }
      if (record) storeRef.current?.save(record).catch(() => {});
      visionAbortRef.current?.abort();
      visionAbortRef.current = null;
      active?.abort.abort();
      abortRef.current = null;
      activeRequestRef.current = null;
      window.speechSynthesis?.cancel();
      speechRef.current = null;
      setSpeakingMessageId(null);
      setBusy(false);
      setActiveAssistantId(null);
    };
    window.addEventListener("pagehide", endTemporaryPage);
    return () => { window.removeEventListener("pagehide", endTemporaryPage); window.clearTimeout(persistTimerRef.current); visionAbortRef.current?.abort(); abortRef.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!chatMenuId) return undefined;
    const closeMenu = event => { if (!chatMenuRef.current?.contains(event.target)) setChatMenuId(""); };
    const closeOnEscape = event => { if (event.key === "Escape") setChatMenuId(""); };
    document.addEventListener("pointerdown", closeMenu);
    window.addEventListener("keydown", closeOnEscape);
    return () => { document.removeEventListener("pointerdown", closeMenu); window.removeEventListener("keydown", closeOnEscape); };
  }, [chatMenuId]);
  useEffect(() => {
    if (!chatDialog) return undefined;
    const closeOnEscape = event => { if (event.key === "Escape") setChatDialog(null); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [chatDialog]);
  useEffect(() => {
    if (!retryNotBefore) { setRetryCountdown(0); return; }
    const interval = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((retryNotBefore - Date.now()) / 1000));
      setRetryCountdown(remaining);
      if (!remaining) window.clearInterval(interval);
    }, 1000);
    const initialRemaining = Math.max(0, Math.ceil((retryNotBefore - Date.now()) / 1000));
    setRetryCountdown(initialRemaining);
    if (!initialRemaining) window.clearInterval(interval);
    return () => window.clearInterval(interval);
  }, [retryNotBefore]);

  function settleRunningTools(messageId, summary) {
    const activeAttemptId = activeRequestRef.current?.assistantMessage?.id === messageId ? activeRequestRef.current.attemptId : "";
    updateMessage(messageId, message => ({
      ...message,
      interrupted: true,
      timeline: markTimelineInterrupted(message.timeline, activeAttemptId),
      toolUsage: (message.toolUsage || []).map(tool => tool.state === "running" ? { ...tool, state: "failed", summary } : tool),
    }));
  }

  const stop = useCallback(() => {
    const active = activeRequestRef.current;
    if (!active) {
      if (!visionAbortRef.current) return;
      visionAbortRef.current.abort();
      visionAbortRef.current = null;
      setImageProcessing(false);
      setError("Image analysis stopped. The selected image and message are still available.");
      return;
    }
    active.abort.abort();
    window.speechSynthesis?.cancel();
    speechRef.current = null;
    setSpeakingMessageId(null);
    if (abortRef.current === active.abort) abortRef.current = null;
    settleRunningTools(active.assistantMessage.id, "Stopped");
    const stoppedAssistant = messagesRef.current.find(message => message.id === active.assistantMessage.id) || active.assistantMessage;
    const interruptedTask = findLatestInterruptedTask(messagesRef.current);
    const history = interruptedTask ? buildContinuationHistory(messagesRef.current, interruptedTask, "Continue") : active.history;
    const workflowState = sanitizeAIWorkflowState(active.workflowState || stoppedAssistant.workflowState);
    activeRequestRef.current = null;
    setBusy(false);
    setActiveAssistantId(null);
    setRetryRequest({ history, assistantMessage: stoppedAssistant, workflowState, failureText: active.failureText, generateTitle: active.generateTitle, visionDescription: active.visionDescription, currentUserRequest: interruptedTask ? "Continue" : active.currentUserRequest, ...(interruptedTask ? { resumeTaskRequest: resumableTaskRequest(interruptedTask) } : {}), mode: "continue" });
    setError("Response stopped. Continue to resume the latest unfinished task.");
    textareaRef.current?.focus();
  }, [setConversation]);

  function retryWaitSeconds() {
    return retryCountdown;
  }

  const downloadArtifact = useCallback(async artifact => {
    if (isServerStoredPdfArtifact(artifact) && aiArtifactsUnavailable) {
      setError("Secure artifact downloads are paused while the stored-artifact service is unavailable.");
      return;
    }
    try {
      const blob = isServerStoredPdfArtifact(artifact)
        ? await fetchVerifiedServerPdf(artifact)
        : artifact && typeof artifact.content === "string" ? artifactBlob(artifact) : null;
      if (!blob) throw new Error("This artifact has no available downloadable file bytes.");
      downloadBlob(blob, artifact.filename);
    } catch (reason) {
      if (reason?.code === "AUTH_REQUIRED") { handleSessionExpired(); return; }
      setError(reason?.message || "Could not download this file.");
    }
  }, [aiArtifactsUnavailable, handleSessionExpired]);

  const downloadSvgPng = useCallback(async artifact => {
    try {
      const png = await svgArtifactToPng(artifact);
      const filename = String(artifact.filename || "artwork.svg").replace(/\.svg$/i, "") + ".png";
      downloadBlob(png, filename);
    } catch (reason) {
      setError(reason?.message || "Could not convert this SVG to PNG in the browser.");
    }
  }, []);

  function deferRequests(seconds) {
    const delay = Number(seconds);
    if (!Number.isSafeInteger(delay) || delay <= 0 || delay > 604_800) return;
    const retryAt = Date.now() + delay * 1000;
    setRetryNotBefore(current => Math.max(current, retryAt));
    setRetryCountdown(current => Math.max(current, delay));
  }

  function blockDuringCooldown() {
    const seconds = retryWaitSeconds();
    if (!seconds) return false;
    setError(`Please wait ${seconds} second${seconds === 1 ? "" : "s"} before sending or retrying.`);
    return true;
  }

  function updateMessage(id, updater) {
    const currentMessages = messagesRef.current;
    const nextMessages = currentMessages.map(message => message.id === id ? updater(message) : message);
    if (nextMessages === currentMessages) return;
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    replaceActiveChat({ messages: nextMessages });
  }

  async function requestAssistant(history, assistantMessage, failureText = "The AI request failed. Please try again.", options = {}) {
    if (getClientIssuesSnapshot().some(issue => issue.id === "ai_chat:service_unavailable" && issue.status === "active")) {
      setError("Nish AI Chat is offline. New AI requests are paused; use public Free AI or return later.");
      return false;
    }
    if (blockDuringCooldown()) return false;
    const generateTitle = options.generateTitle === true;
    const previousVisionDescription = [...messagesRef.current].reverse().find(message => message?.role === "assistant" && typeof message.visionDescription === "string")?.visionDescription;
    const visionDescription = String(options.visionDescription ?? assistantMessage.visionDescription ?? previousVisionDescription ?? "").slice(0, 12_000);
    const visionImage = options.visionImage && typeof options.visionImage === "object"
      ? { imageBase64: String(options.visionImage.imageBase64 || ""), mediaType: String(options.visionImage.mediaType || "") }
      : null;
    const currentHistoryForMemory = Array.isArray(options.currentHistoryForMemory) ? options.currentHistoryForMemory : messagesRef.current;
    const currentUserRequest = String(options.currentUserRequest ?? [...currentHistoryForMemory].reverse().find(message => message?.role === "user")?.content ?? "").trim().slice(0, 8_000);
    const resumeTaskRequest = explicitResumeTaskRequest(currentUserRequest, options.resumeTaskRequest);
    const userPromptInstructions = String(options.userPromptInstructions || "").trim().slice(0, 4_000);
    const selectedVaultId = fileVaultUnavailable ? "" : getSelectedAIDatabase();
    const requestChatId = String(activeChatRef.current?.id || "");
    const requestCurrentHistoryIndex = buildCurrentHistoryIndex(currentHistoryForMemory);
    const requestSavedChatsIndex = buildSavedChatsIndex(chatsRef.current, activeChatRef.current?.id);
    let workflowState = sanitizeAIWorkflowState(options.workflowState ?? assistantMessage.workflowState);
    let continuation = workflowState?.continuation || [];
    let clientToolResults = workflowState?.clientToolResults || [];
    let startedClientToolCallIds = workflowState?.startedClientToolCallIds || [];
    let resumePendingHandoff = workflowState?.resumePendingHandoff === true;
    const abort = new AbortController();
    const attemptId = makeId();
    abortRef.current = abort;
    activeRequestRef.current = { abort, history, assistantMessage, failureText, generateTitle, visionDescription, attemptId, workflowState, currentUserRequest, resumeTaskRequest, userPromptInstructions };
    const isRequestCurrent = () => !abort.signal.aborted && activeRequestRef.current?.abort === abort;
    const throwIfRequestStale = () => {
      if (!isRequestCurrent()) throw new DOMException("Request stopped.", "AbortError");
    };
    updateMessage(assistantMessage.id, message => {
      if (!message.requestInfo) return message;
      const next = { ...message };
      delete next.requestInfo;
      return next;
    });
    setError(""); setRetryRequest(null); setBusy(true); setActiveAssistantId(assistantMessage.id);
    let streamError = "";
    let completed = false;
    let handoffEvent = null;
    let artifactPersistence = Promise.resolve();
    let workflowCalls = workflowState?.calls || [];
    let currentContent = "";
    let currentTimeline = normalizeAssistantTimeline(assistantMessage.timeline);
    if (!currentTimeline.length && assistantMessage.content) {
      currentTimeline.push({ id: makeId(), type: "answer", text: String(assistantMessage.content).slice(0, 100_000) });
    }
    const requestStartContent = currentContent;
    const requestStartTimelineIds = new Set(currentTimeline.map(block => block.id));
    let checkpointContent = currentContent;
    let checkpointTimelineIds = new Set(requestStartTimelineIds);
    let activeTimelineType = "";
    let activeTimelineId = "";
    let timelineChars = currentTimeline.reduce((total, block) => total + (typeof block.text === "string" ? block.text.length : 0), 0);
    const requestPinnedFiles = Array.isArray(assistantMessage.pinnedFiles)
      ? pinnedFileReferences(assistantMessage.pinnedFiles)
      : pinnedFileReferences(activeChatRef.current?.pinnedFiles);
    const requestArtifactEvents = new Map();
    let deliveredArtifactFiles = Array.isArray(assistantMessage.pinnedArtifacts)
      ? assistantMessage.pinnedArtifacts.slice(0, 20)
      : [];
    const closeTimelinePhase = () => {
      activeTimelineType = "";
      activeTimelineId = "";
    };
    const appendBlock = block => {
      currentTimeline = [...currentTimeline, block].slice(-100);
      timelineChars = currentTimeline.reduce((total, entry) => total + (typeof entry.text === "string" ? entry.text.length : 0), 0);
    };
    const appendTimelineText = (type, rawText) => {
      const addition = String(rawText || "");
      if (!addition || type !== "answer" || timelineChars >= 300_000) return;
      const text = addition.slice(0, Math.min(100_000, 300_000 - timelineChars));
      if (!text) return;
      let index = activeTimelineId ? currentTimeline.findIndex(block => block.id === activeTimelineId) : -1;
      if (index < 0 || activeTimelineType !== type || currentTimeline[index]?.status === "interrupted") {
        closeTimelinePhase();
        appendBlock({ id: makeId(), attemptId, type, text: "" });
        index = currentTimeline.length - 1;
        activeTimelineId = currentTimeline[index].id;
        activeTimelineType = type;
      }
      const block = currentTimeline[index];
      const remaining = 100_000 - block.text.length;
      const blockText = text.slice(0, Math.max(0, remaining));
      if (!blockText) return;
      currentTimeline = currentTimeline.map((entry, itemIndex) => itemIndex === index ? { ...entry, text: `${entry.text}${blockText}` } : entry);
      timelineChars += blockText.length;
      updateMessage(assistantMessage.id, message => ({ ...message, timeline: currentTimeline, pinnedFiles: requestPinnedFiles }));
    };
    const createDisplayMarkupParser = () => createToolMarkupStreamParser(text => {
      if (!text || !isRequestCurrent()) return;
      currentContent += text;
      appendTimelineText("answer", text);
      updateMessage(assistantMessage.id, message => ({ ...message, content: currentContent }));
    });
    let displayMarkupParser = createDisplayMarkupParser();
    const finishDisplayMarkupParser = () => {
      displayMarkupParser.finish();
      displayMarkupParser = createDisplayMarkupParser();
    };
    const appendTimelineTool = toolKey => {
      const id = `tool-phase-${toolKey}`;
      if (currentTimeline.some(block => block.id === id)) return;
      appendBlock({ id, type: "tool", attemptId, toolKey });
      closeTimelinePhase();
      updateMessage(assistantMessage.id, message => ({ ...message, timeline: currentTimeline, pinnedFiles: requestPinnedFiles }));
    };
    const markTimelineAfter = baselineIds => {
      currentTimeline = currentTimeline.map(block => baselineIds.has(block.id) ? block : { ...block, status: "interrupted" });
      closeTimelinePhase();
    };
    updateMessage(assistantMessage.id, message => ({
      ...message,
      ...(currentTimeline.length ? { timeline: currentTimeline } : {}),
      pinnedFiles: requestPinnedFiles,
    }));
    const updateAIClientTool = (call, state, summary, query = "", details = {}) => {
      if (!isRequestCurrent()) return;
      const id = Number(call.id);
      if (!Number.isSafeInteger(id)) return;
      const key = `${attemptId}-${id}`;
      if (state === "running") appendTimelineTool(key);
      else closeTimelinePhase();
      updateMessage(assistantMessage.id, message => {
        const current = Array.isArray(message.toolUsage) ? message.toolUsage : [];
        const index = current.findIndex(tool => tool.key === key);
        const tool = {
          key, name: call.name, state, summary: String(summary || "").slice(0, 120),
          ...(query ? { query: String(query).slice(0, 240) } : {}),
          ...(COMMAND_CLIENT_TOOL_IDS.has(call.name) ? details : {}),
        };
        return { ...message, toolUsage: index < 0 ? [...current, tool] : current.map((entry, itemIndex) => itemIndex === index ? { ...entry, ...tool } : entry) };
      });
    };
    const queueArtifactPersistence = (messageId, incoming) => {
      if (!isRequestCurrent()) return Promise.resolve();
      const additions = (Array.isArray(incoming) ? incoming : []).filter(artifact => artifact && (typeof artifact.content === "string" || isServerStoredPdfArtifact(artifact))).slice(0, 20);
      if (!additions.length) return Promise.resolve();
      const task = artifactPersistence.catch(() => {}).then(async () => {
        if (!isRequestCurrent() || activeChatRef.current?.id !== requestChatId) return;
        const nextMessages = messagesRef.current.map(message => {
          if (message.id !== messageId) return message;
          const current = Array.isArray(message.artifacts) ? message.artifacts : [];
          const next = current.slice();
          for (const artifact of additions) {
            const index = next.findIndex(item => item.id && artifact.id && item.id === artifact.id || item.filename === artifact.filename && item.mediaType === artifact.mediaType);
            if (index >= 0) next.splice(index, 1);
            next.push(artifact);
          }
          return { ...message, artifacts: next.slice(-20) };
        });
        messagesRef.current = nextMessages;
        setMessages(nextMessages);
        const browserArtifacts = additions.filter(artifact => typeof artifact.content === "string");
        const synced = mergeArtifactsIntoWorkspace(activeChatRef.current?.workspaceFiles || [], browserArtifacts);
        const patch = { messages: nextMessages };
        if (synced.saved.length) patch.workspaceFiles = synced.files;
        await persistActiveChat(patch);
        if (synced.skipped.length) setMemoryWarning(`Saved file contents remain attached to this chat, but ${synced.skipped.join(", ")} exceeded the virtual workspace file or size limit.`);
      });
      artifactPersistence = task;
      return task;
    };
    const queueDatabaseFileCardPersistence = (messageId, incoming) => {
      if (!isRequestCurrent()) return Promise.resolve();
      const cardsWithSelectedVault = selectedVaultId && Array.isArray(incoming)
        ? incoming.map(card => card && typeof card === "object" ? { ...card, vaultId: selectedVaultId } : card)
        : incoming;
      const additions = normalizeAIDatabaseDownloadCards(cardsWithSelectedVault);
      if (!additions.length) return Promise.resolve();
      const task = artifactPersistence.catch(() => {}).then(async () => {
        if (!isRequestCurrent() || activeChatRef.current?.id !== requestChatId) return;
        const nextMessages = messagesRef.current.map(message => {
          if (message.id !== messageId) return message;
          const current = normalizeAIDatabaseDownloadCards(message.databaseFileCards);
          const next = current.slice();
          for (const card of additions) {
            const index = next.findIndex(item => item.vaultId === card.vaultId && item.id === card.id);
            const previous = index >= 0 ? next[index] : null;
            if (index >= 0) next.splice(index, 1);
            next.push({ ...card, ...(card.isPinned === undefined && previous?.isPinned !== undefined ? { isPinned: previous.isPinned } : {}) });
          }
          return { ...message, databaseFileCards: next.slice(-12) };
        });
        messagesRef.current = nextMessages;
        setMessages(nextMessages);
        await persistActiveChat({ messages: nextMessages });
      });
      artifactPersistence = task;
      return task;
    };
    let workflowPersistence = Promise.resolve();
    const persistWorkflowState = () => {
      if (!isRequestCurrent()) return workflowPersistence;
      const hasWorkflow = continuation.length > 0 || workflowCalls.length > 0 || clientToolResults.length > 0 || startedClientToolCallIds.length > 0 || resumePendingHandoff;
      const state = hasWorkflow ? sanitizeAIWorkflowState({ continuation, calls: workflowCalls, clientToolResults, startedClientToolCallIds, resumePendingHandoff }) : null;
      workflowState = state;
      if (state) assistantMessage.workflowState = state;
      else delete assistantMessage.workflowState;
      if (activeRequestRef.current?.abort === abort) activeRequestRef.current.workflowState = state;
      updateMessage(assistantMessage.id, message => {
        const next = { ...message };
        if (state) next.workflowState = state;
        else delete next.workflowState;
        return next;
      });
      workflowPersistence = workflowPersistence.catch(() => {}).then(() => persistActiveChat({ messages: messagesRef.current })).catch(() => {});
      return workflowPersistence;
    };
    try {
      while (!abort.signal.aborted) {
        streamError = "";
        completed = false;
        handoffEvent = null;
        if (resumePendingHandoff && workflowCalls.length) {
          handoffEvent = { continuation, calls: workflowCalls };
        } else {
          const modelWorkspaceFiles = modelWorkspaceContext(activeChatRef.current?.workspaceFiles || []);
          const response = await (async () => {
            const headersTimeoutMs = 30_000;
            let headersTimeoutError = null;
            const headersTimeoutId = setTimeout(() => {
              headersTimeoutError = createAIStreamHeadersTimeoutError(headersTimeoutMs);
              abort.abort(headersTimeoutError);
            }, headersTimeoutMs);
            try {
              return await fetch(TEMP_AI_CHAT_API_URL, {
          method: "POST", cache: "no-store", signal: abort.signal,
          headers: { "content-type": "application/json", accept: "text/event-stream" },
          body: JSON.stringify({
            messages: history.map(message => ({ role: message.role, content: message.content })),
            currentUserRequest,
            ...(selectedVaultId ? { selectedFileVault: selectedVaultId } : {}),
            ...(userPromptInstructions ? { userPromptInstructions } : {}),
            artifactRequestId: assistantMessage.id,
            ...(resumeTaskRequest ? { resumeTaskRequest } : {}),
            currentHistoryIndex: requestCurrentHistoryIndex,
            savedChatsIndex: requestSavedChatsIndex,
            ...(activeChatRef.current?.memorySummary ? { memorySummary: activeChatRef.current.memorySummary } : {}),
            ...(activeChatRef.current?.memoryNotes?.length ? { memoryNotes: activeChatRef.current.memoryNotes } : {}),
            ...(activeChatRef.current?.pinnedFiles?.length ? { pinnedFiles: activeChatRef.current.pinnedFiles } : {}),
            ...(modelWorkspaceFiles.length ? { workspaceFiles: modelWorkspaceFiles } : {}),
            ...(visionDescription ? { visionDescription } : {}),
            ...(visionImage ? { visionImage } : {}),
            ...(generateTitle && activeChatRef.current?.titleSource === "default" ? { generateTitle: true } : {}),
            ...(continuation.length ? { continuation } : {}),
            ...(clientToolResults.length ? { clientToolResults } : {}),
          }),
              });
            } catch (reason) {
              if (headersTimeoutError) throw headersTimeoutError;
              throw reason;
            } finally {
              clearTimeout(headersTimeoutId);
            }
          })();
        if (response.status === 401) {
          handleSessionExpired();
          return false;
        }
        if (!response.ok) {
          if (response.status === 429) deferRequests(retryAfterSeconds(response.headers.get("retry-after")) || 60);
          const data = await response.json().catch(() => null);
          const error = aiStreamErrorMessage({ ...(data && typeof data === "object" ? data : {}), status: data?.status || response.status });
          throw new Error(error);
        }
        try {
          await readAIEventStream(response, event => {
          if (!isRequestCurrent()) return;
          // Ignore legacy reasoning events defensively; private provider reasoning is never rendered or saved.
          if (event.type === "reasoning") return;
          if (["request", "heartbeat", "done", "handoff", "error"].includes(event.type)) {
            const requestId = typeof event.requestId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(event.requestId)
              ? event.requestId : "";
            const elapsedMs = Number(event.elapsedMs);
            if (requestId) updateMessage(assistantMessage.id, message => ({
              ...message,
              requestInfo: {
                requestId,
                elapsedMs: Number.isFinite(elapsedMs) && elapsedMs >= 0 ? Math.min(Math.floor(elapsedMs), 86_400_000) : 0,
              },
            }));
            if (event.type === "request" || event.type === "heartbeat") return;
          }
          const contentDelta = event.type === "content" && typeof event.delta === "string"
            ? event.delta
            : event.type === "delta" && typeof event.text === "string" ? event.text : null;
          if (contentDelta !== null) {
            displayMarkupParser.push(contentDelta);
          } else if (event.type === "checkpoint") {
            finishDisplayMarkupParser();
            closeTimelinePhase();
            checkpointContent = currentContent;
            checkpointTimelineIds = new Set(currentTimeline.map(block => block.id));
          } else if (event.type === "reset") {
            finishDisplayMarkupParser();
            if (event.scope === "provider") {
              currentTimeline = currentTimeline.filter(block => checkpointTimelineIds.has(block.id));
              timelineChars = currentTimeline.reduce((total, block) => total + (typeof block.text === "string" ? block.text.length : 0), 0);
              closeTimelinePhase();
            } else {
              markTimelineAfter(event.scope === "request" ? requestStartTimelineIds : checkpointTimelineIds);
            }
            currentContent = event.scope === "request" ? requestStartContent : checkpointContent;
            updateMessage(assistantMessage.id, message => ({
              ...message,
              content: currentContent,
              timeline: currentTimeline,
            }));
          } else if (event.type === "title") {
            const title = cleanAIChatTitle(event.title);
            if (title && activeChatRef.current) void persistActiveChat({ title, titleSource: "ai" }).catch(() => {});
          } else if (event.type === "github_proposal") {
            const proposal = event.proposal;
            if (!proposal || typeof proposal.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(proposal.id)) return;
            setGitHubApprovals(current => [proposal, ...current.filter(item => item.id !== proposal.id)].slice(0, 10));
            setGitHubApprovalNotice(proposal.decision === "automatic" ? "This GitHub action ran under a saved exact-action/target rule." : "A GitHub write preview is ready. Nothing changes until you approve it.");
          } else if (event.type === "vercel_proposal") {
            const proposal = event.proposal;
            if (!proposal || typeof proposal.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(proposal.id)) return;
            setVercelApprovals(current => [proposal, ...current.filter(item => item.id !== proposal.id)].slice(0, 10));
            setVercelApprovalNotice(proposal.decision === "automatic" ? "This Vercel action ran under a saved exact-action/target rule." : "A Vercel write preview is ready. No Vercel change occurs until you approve it.");
          } else if (event.type === "google_proposal") {
            const proposal = event.proposal;
            if (!proposal || typeof proposal.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(proposal.id)) return;
            setGoogleApprovals(current => [proposal, ...current.filter(item => item.id !== proposal.id)].slice(0, 10));
            setGoogleApprovalNotice("Review the file type, title, and size below. File contents stay hidden; nothing is created until you allow it.");
          } else if (event.type === "tool") {
            closeTimelinePhase();
            const name = event.name;
            const id = Number(event.id);
            if (!Number.isSafeInteger(id)) return;
            const state = ["running", "complete", "failed"].includes(event.state) ? event.state : "running";
            const summary = typeof event.summary === "string" ? event.summary.slice(0, 120) : "";
            const key = `${attemptId}-${id}`;
            if (state === "running") appendTimelineTool(key);
            updateMessage(assistantMessage.id, message => {
              const current = Array.isArray(message.toolUsage) ? message.toolUsage : [];
              const index = current.findIndex(tool => tool.key === key);
              const tool = { key, name, state, summary };
              const next = index < 0
                ? [...current, { ...tool, ...(name === "search_web" ? { results: [] } : {}) }]
                : current.map((entry, itemIndex) => itemIndex === index ? { ...entry, ...tool } : entry);
              return { ...message, toolUsage: next };
            });
          } else if (event.type === "tool_result" && event.name === "search_web") {
            closeTimelinePhase();
            const id = Number(event.id);
            if (!Number.isSafeInteger(id)) return;
            const key = `${attemptId}-${id}`;
            appendTimelineTool(key);
            const query = typeof event.query === "string" ? event.query.slice(0, 240) : "";
            const results = safeSearchResults(event.results);
            updateMessage(assistantMessage.id, message => {
              const current = Array.isArray(message.toolUsage) ? message.toolUsage : [];
              const index = current.findIndex(tool => tool.key === key);
              const tool = { key, name: "search_web", state: "running", summary: "", query, results };
              return { ...message, toolUsage: index < 0 ? [...current, tool] : current.map((entry, itemIndex) => itemIndex === index ? { ...entry, ...tool, state: entry.state } : entry) };
            });
          } else if (event.type === "tool_result" && ["search_database_files", "load_database_file", "pin_file", "search_ai_database_files", "read_ai_database_file"].includes(event.name)) {
            void queueDatabaseFileCardPersistence(assistantMessage.id, event.cards);
          } else if (event.type === "pinned_files" && Array.isArray(event.files)) {
            const confirmed = normalizePinnedArtifactFiles(event.files, [...requestArtifactEvents.values()]);
            if (!confirmed.length) return;
            const merged = new Map(deliveredArtifactFiles.map(file => [file.id, file]));
            for (const file of confirmed) merged.set(file.id, file);
            deliveredArtifactFiles = [...merged.values()].slice(-20);
            const confirmedPdf = confirmed.map(file => requestArtifactEvents.get(file.id)).find(artifact => artifact?.mediaType === "application/pdf");
            if (confirmedPdf) setPreviewArtifact(confirmedPdf);
            updateMessage(assistantMessage.id, message => ({ ...message, pinnedArtifacts: deliveredArtifactFiles }));
          } else if (event.type === "artifact" && event.artifact
            && (typeof event.artifact.content === "string" || isServerStoredPdfArtifact(event.artifact))) {
            const id = String(event.artifact.id || "");
            if (id) {
              requestArtifactEvents.set(id, event.artifact);
              if (requestArtifactEvents.size > 64) requestArtifactEvents.delete(requestArtifactEvents.keys().next().value);
            }
            void queueArtifactPersistence(assistantMessage.id, [event.artifact]);
          } else if (event.type === "handoff") {
            closeTimelinePhase();
            handoffEvent = event;
          } else if (event.type === "incomplete") {
            closeTimelinePhase();
            const incompleteReason = event.reason === "text_file" ? "text_file" : "output_limit";
            updateMessage(assistantMessage.id, message => ({ ...message, incomplete: true, incompleteReason }));
          } else if (event.type === "error") {
            closeTimelinePhase();
            // A stream error belongs to this request, not a client-side circuit
            // breaker that would disable every future chat or memory write.
            streamError = aiStreamErrorMessage(event);
          } else if (event.type === "done") {
            closeTimelinePhase();
            completed = true;
          }
          });
        } catch (reason) {
          if (reason?.code === "AI_STREAM_IDLE_TIMEOUT" && !abort.signal.aborted) abort.abort(reason);
          throw reason;
        } finally {
          finishDisplayMarkupParser();
        }
        }
        await artifactPersistence;
        if (!isRequestCurrent()) break;
        if (streamError) throw new Error(streamError);
        if (handoffEvent) {
          const calls = handoffEvent.calls;
          if (!Array.isArray(calls) || calls.length < 1 || calls.length > 20 || !Array.isArray(handoffEvent.continuation)) {
            throw new Error("The browser-tool handoff was invalid. Please retry.");
          }
          if (!resumePendingHandoff) {
            continuation = handoffEvent.continuation;
            workflowCalls = calls.map(call => ({ id: Number(call.id), callId: String(call.callId || ""), name: String(call.name || ""), args: call.args }));
            clientToolResults = [];
            startedClientToolCallIds = [];
            resumePendingHandoff = true;
            await persistWorkflowState();
          }
          const runClientToolCall = async call => {
            const toolName = String(call?.name || "");
            const callId = String(call?.callId || "");
            let toolArgs = {};
            let query = "";
            let commandDetails = COMMAND_CLIENT_TOOL_IDS.has(toolName) ? { command: commandForActivity(toolName, call?.args), stdout: "", stderr: "" } : {};
            try {
              throwIfRequestStale();
              if (!CLIENT_TOOL_IDS.has(toolName)) throw new Error("This browser tool is not available in the current chat session.");
              if (!/^[A-Za-z0-9_-]{1,120}$/.test(callId) || !Number.isSafeInteger(Number(call.id)) || !call.args || typeof call.args !== "object" || Array.isArray(call.args)) {
                throw new Error("The browser-tool call had invalid arguments or an invalid call identifier.");
              }
              toolArgs = sanitizeClientToolArguments(toolName, call.args, CLIENT_TOOL_DEFINITIONS);
              query = String(toolArgs.command || toolArgs.url || toolArgs.path || toolArgs.directory || toolArgs.destinationDirectory || toolArgs.sourceDirectory || toolArgs.archivePath || toolArgs.prompt || toolArgs.city || toolArgs.term || toolArgs.query || toolArgs.text || toolArgs.filename || toolArgs.htmlPath || toolArgs.script || toolArgs.packages?.join(", ") || Object.keys(toolArgs.files || {}).join(", ") || toolArgs.definition || toolArgs.steps?.map(step => step.filename).join(", ") || "").slice(0, 240);
              commandDetails = COMMAND_CLIENT_TOOL_IDS.has(toolName) ? { command: commandForActivity(toolName, toolArgs), stdout: "", stderr: "" } : {};
              updateAIClientTool(call, "running", "Working in your browser", query, commandDetails);
              const result = WORKSPACE_CLIENT_TOOL_IDS.has(toolName)
                ? await runNishAIClientTool(toolName, toolArgs, {
                  signal: abort.signal,
                  workspaceFiles: activeChatRef.current?.workspaceFiles || [],
                  pinnedFiles: activeChatRef.current?.pinnedFiles || [],
                  memoryNotes: activeChatRef.current?.memoryNotes || [],
                  workspaceId: activeChatRef.current?.id || "default",
                  requestNpmInstallApproval: confirmNpmPackageInstall,
                  saveWorkspace: files => { throwIfRequestStale(); return persistActiveChat({ workspaceFiles: files }); },
                  savePinnedFiles: files => { throwIfRequestStale(); return persistActiveChat({ pinnedFiles: files }); },
                  saveMemoryNotes: (...args) => { throwIfRequestStale(); return saveAccountMemoryNotes(...args); },
                })
                : await runBrowserTool(toolName, toolArgs, {
                  signal: abort.signal,
                  workspaceFiles: activeChatRef.current?.workspaceFiles || [],
                  onSpeak: (text, voice, rate) => { if (isRequestCurrent()) readAloud(text, assistantMessage.id, voice, rate); },
                });
              throwIfRequestStale();
              const artifacts = Array.isArray(result?.artifacts) ? result.artifacts.slice(0, 12) : [];
              const toolSucceeded = result?.ok !== false;
              const summary = toolSucceeded ? String(result?.summary || "Complete").slice(0, 120) : toolFailureSummary(result);
              const finishedCommandDetails = COMMAND_CLIENT_TOOL_IDS.has(toolName) ? {
                command: commandForActivity(toolName, toolArgs),
                stdout: String(result?.stdout ?? result?.rawOutput ?? result?.content ?? "").slice(0, 20_000),
                stderr: String(result?.stderr || result?.error || "").slice(0, 10_000),
                exitCode: Number.isSafeInteger(Number(result?.exitCode)) ? Number(result.exitCode) : toolSucceeded ? 0 : 1,
              } : {};
              updateAIClientTool(call, toolSucceeded ? "complete" : "failed", summary, result?.query || query, finishedCommandDetails);
              if (toolName === "pin_files_to_context") {
                const pinnedFiles = pinnedFileReferences(activeChatRef.current?.pinnedFiles);
                updateMessage(assistantMessage.id, message => ({ ...message, pinnedFiles }));
              }
              await queueArtifactPersistence(assistantMessage.id, artifacts);
              throwIfRequestStale();
              if (result?.openPreview && artifacts.length) setPreviewArtifact(artifacts[0]);
              const content = String(result?.content || `${toolLabel(toolName)} completed.`).slice(0, 7_500);
              const failureError = String(result?.error || result?.summary || content || `${toolLabel(toolName)} failed.`).slice(0, 1_000);
              const failureStderr = String(result?.stderr || "").slice(0, 2_400);
              const failureHint = String(result?.hint || result?.recovery || "").slice(0, 600);
              return {
                id: callId,
                name: toolName,
                ok: toolSucceeded,
                content,
                ...(!toolSucceeded ? { error: failureError, stderr: failureStderr, hint: failureHint } : {}),
                summary,
                artifacts: artifacts.map(artifact => ({ filename: artifact.filename, mediaType: artifact.mediaType, ...(Number.isFinite(Number(artifact.size)) ? { size: Number(artifact.size) } : {}) })),
              };
            } catch (reason) {
              if (!isRequestCurrent() || reason?.name === "AbortError") throw new DOMException("Request stopped.", "AbortError");
              if (!/^[A-Za-z0-9_-]{1,120}$/.test(callId) || !toolName) throw reason;
              const message = String(reason?.message || "The browser tool could not complete.").slice(0, 1_000);
              const failedCommandDetails = COMMAND_CLIENT_TOOL_IDS.has(toolName) ? {
                command: String(commandDetails.command || commandForActivity(toolName, toolArgs)).slice(0, 500), stdout: "", stderr: message, exitCode: 1,
              } : {};
              const hint = CLIENT_TOOL_IDS.has(toolName)
                ? "Correct the command or arguments and retry with changed inputs."
                : "This tool is not available in this chat. Use a supported tool or continue with the information already available.";
              updateAIClientTool(call, "failed", toolFailureSummary({ error: message }), query, failedCommandDetails);
              return { id: callId, name: toolName, ok: false, error: message, stderr: failedCommandDetails.stderr || "", hint };
            }
          };
          let workspaceQueue = Promise.resolve();
          const hasWorkspaceMutation = calls.some(call => WORKSPACE_MUTATING_TOOL_IDS.has(String(call?.name || "")));
          const priorResults = new Map(clientToolResults.map(result => [result.id, result]));
          const results = await mapWithConcurrency(calls, MAX_PARALLEL_BROWSER_TOOLS, async call => {
            const callId = String(call?.callId || "");
            if (priorResults.has(callId)) return priorResults.get(callId);
            const name = String(call?.name || "");
            const run = async () => {
              throwIfRequestStale();
              if (startedClientToolCallIds.includes(callId)) {
                const interruptedResult = {
                  id: callId,
                  name,
                  ok: false,
                  content: "This operation was interrupted before its result was saved. It was not repeated to avoid duplicating side effects.",
                  error: "The previous client operation has an unknown outcome and was not repeated.",
                  summary: "Interrupted; not repeated",
                };
                clientToolResults = [...clientToolResults.filter(item => item.id !== callId), interruptedResult];
                updateAIClientTool(call, "failed", interruptedResult.summary);
                await persistWorkflowState();
                return interruptedResult;
              }
              startedClientToolCallIds = [...startedClientToolCallIds, callId];
              await persistWorkflowState();
              const result = await runClientToolCall(call);
              clientToolResults = [...clientToolResults.filter(item => item.id !== result.id), result];
              await persistWorkflowState();
              return result;
            };
            if (!WORKSPACE_CLIENT_TOOL_IDS.has(name) || !hasWorkspaceMutation) return run();
            const queued = workspaceQueue.then(run);
            workspaceQueue = queued.then(() => undefined, () => undefined);
            return queued;
          });
          continuation = handoffEvent.continuation;
          workflowCalls = calls.map(call => ({ id: Number(call.id), callId: String(call.callId || ""), name: String(call.name || ""), args: call.args }));
          clientToolResults = results;
          resumePendingHandoff = false;
          await persistWorkflowState();
          continue;
        }
        if (!completed) throw new Error("The response ended before it was complete. Please retry.");
        if (workflowState) {
          continuation = [];
          workflowCalls = [];
          clientToolResults = [];
          resumePendingHandoff = false;
          await persistWorkflowState();
        }
        if (!isRequestCurrent() || activeChatRef.current?.id !== requestChatId) return false;
        resolveClientIssue("ai_chat", "service_unavailable");
        if (generateTitle && activeChatRef.current?.titleSource === "default") {
          const firstUserMessage = history.find(message => message.role === "user");
          if (firstUserMessage) replaceActiveChat({ title: suggestedChatTitle(firstUserMessage.content, "New chat"), titleSource: "ai" });
        }
        const savedChatId = activeChatRef.current?.id;
        if (savedChatId) window.setTimeout(() => { void maybeSummarizeChat(savedChatId); }, 600);
        return true;
      }
      return false;
    } catch (reason) {
      if (activeRequestRef.current?.abort !== abort) return false;
      markTimelineAfter(requestStartTimelineIds);
      updateMessage(assistantMessage.id, message => ({
        ...message,
        timeline: currentTimeline,
        interrupted: true,
        ...(workflowState ? { workflowState } : {}),
      }));
      const serviceInterrupted = getClientIssuesSnapshot().some(issue => issue.id === "ai_chat:service_unavailable" && issue.status === "active");
      if (reason?.name !== "AbortError" || serviceInterrupted) {
        const failureMessage = reason?.name === "AbortError"
          ? "The request was interrupted. Continue to resume the task."
          : typeof reason?.message === "string" && reason.message.trim()
            ? aiStreamErrorMessage({ message: reason.message })
            : `${failureText} Please retry.`;
        const savedHandoffResults = Array.isArray(workflowState?.clientToolResults) && workflowState.clientToolResults.length > 0;
        const completedClientCallIds = new Set(clientToolResults.map(result => String(result?.id || "")));
        const unconfirmedClientCalls = startedClientToolCallIds.filter(callId => !completedClientCallIds.has(String(callId)));
        const recoveryNotes = [
          ...(savedHandoffResults ? ["Completed browser-tool results are saved; continue to resume the task without repeating them."] : []),
          ...(unconfirmedClientCalls.length ? [`${unconfirmedClientCalls.length} browser-tool operation${unconfirmedClientCalls.length === 1 ? "" : "s"} started but its outcome was not received. Continuing will not rerun it; check the target before manually retrying.`] : []),
        ];
        setError(`${failureMessage}${recoveryNotes.length ? ` ${recoveryNotes.join(" ")}` : ""}`);
        await persistWorkflowState();
        settleRunningTools(assistantMessage.id, "Could not complete");
        const retryAssistant = messagesRef.current.find(message => message.id === assistantMessage.id) || assistantMessage;
        const interruptedTask = findLatestInterruptedTask(messagesRef.current);
        const retryHistory = interruptedTask ? buildContinuationHistory(messagesRef.current, interruptedTask, "Continue") : history;
        setRetryRequest({
          history: retryHistory,
          assistantMessage: retryAssistant,
          workflowState: workflowState || retryAssistant.workflowState,
          failureText,
          generateTitle,
          visionDescription,
          userPromptInstructions,
          currentUserRequest: interruptedTask ? "Continue" : currentUserRequest,
          ...(interruptedTask ? { resumeTaskRequest: resumableTaskRequest(interruptedTask) } : resumeTaskRequest ? { resumeTaskRequest } : {}),
          mode: "continue",
        });
      }
      return false;
    } finally {
      if (abortRef.current === abort) {
        abortRef.current = null;
        if (activeRequestRef.current?.abort === abort) activeRequestRef.current = null;
        setBusy(false);
        setActiveAssistantId(null);
        textareaRef.current?.focus();
      }
    }
  }

  function selectVisionImage(event) {
    const file = event.target.files?.[0] || null;
    event.target.value = "";
    if (!file) return;
    if (String(file.type || "").toLowerCase() === "image/svg+xml" || /\.svgz?$/i.test(String(file.name || ""))) {
      setVisionImage(null);
      setError("SVG is not accepted as a vision attachment. Export it as PNG, JPEG, or WebP first.");
      return;
    }
    if (file.size < 1 || file.size > MAX_VISION_SOURCE_BYTES) {
      setVisionImage(null);
      setError(`Choose a non-empty image up to ${formatByteLimit(MAX_VISION_SOURCE_BYTES)}. It will be converted or resized to ${formatByteLimit(MAX_VISION_IMAGE_BYTES)} before secure analysis.`);
      return;
    }
    setError("");
    setVisionImage(file);
  }

  async function sendMessage(event, contentOverride) {
    event?.preventDefault?.();
    const hasAnswerOverride = typeof contentOverride === "string";
    const typedContent = hasAnswerOverride ? contentOverride.trim() : draft.trim();
    const selectedImage = hasAnswerOverride ? null : visionImage;
    if (aiServiceUnavailable) { setError("Nish AI Chat is offline. Account-backed requests are paused; use public Free AI or return later."); return; }
    if ((!typedContent && !selectedImage) || busy || imageProcessing || visionAbortRef.current || storageCleaning || workspaceClearing || !account || !memoryLoaded) return;
    if (blockDuringCooldown()) return;
    if (typedContent.length > 8_000) { setError("Messages can contain up to 8,000 characters."); return; }

    let visionDescription = "";
    let visionImagePayload = null;
    if (selectedImage) {
      if (selectedImage.size < 1 || selectedImage.size > MAX_VISION_SOURCE_BYTES) {
        setError(`Choose a non-empty image up to ${formatByteLimit(MAX_VISION_SOURCE_BYTES)}. It will be converted or resized to ${formatByteLimit(MAX_VISION_IMAGE_BYTES)} before secure analysis.`);
        return;
      }
      const controller = new AbortController();
      visionAbortRef.current = controller;
      setImageProcessing(true);
      setError("");
      try {
        const analysis = await requestVisionDescription(selectedImage, controller.signal);
        visionDescription = analysis.description;
        visionImagePayload = analysis.image;
      } catch (reason) {
        if (reason?.name !== "AbortError") setError(reason?.message || "The image could not be analyzed. Please try again.");
        return;
      } finally {
        if (visionAbortRef.current === controller) visionAbortRef.current = null;
        setImageProcessing(false);
      }
      if (controller.signal.aborted) return;
    }

    const content = typedContent || "Please describe the image I attached.";
    const userPromptInstructions = String(promptHandoff?.systemPrompt || "");
    const previousMessages = messagesRef.current;
    const continuationTask = findExplicitContinuationTask(previousMessages, content, Boolean(selectedImage));
    if (!hasAnswerOverride) {
      setDraft("");
      setVisionImage(null);
    }
    promptHandoffRef.current = null;
    setPromptHandoff(null);
    const userMessage = { id: makeId(), role: "user", content };
    const assistantMessage = { id: makeId(), role: "assistant", content: "", artifacts: [], ...(visionDescription ? { visionDescription } : {}) };
    const currentHistoryForMemory = [...previousMessages, userMessage];
    const history = continuationTask
      ? buildContinuationHistory(currentHistoryForMemory, continuationTask, content)
      : buildConversationContext(currentHistoryForMemory).messages;
    const generateTitle = activeChatRef.current?.titleSource === "default";
    setConversation(current => [...current, userMessage, assistantMessage]);
    await requestAssistant(history, assistantMessage, "Could not send your message.", {
      generateTitle,
      currentHistoryForMemory,
      currentUserRequest: content,
      ...(continuationTask ? { resumeTaskRequest: resumableTaskRequest(continuationTask) } : {}),
      ...(continuationTask?.assistantMessage?.workflowState ? { workflowState: continuationTask.assistantMessage.workflowState } : {}),
      ...(continuationTask ? { mode: "continue" } : {}),
      ...(visionDescription ? { visionDescription } : {}),
      ...(visionImagePayload ? { visionImage: visionImagePayload } : {}),
      ...(userPromptInstructions ? { userPromptInstructions } : {}),
    });
  }

  function sendQuestionAnswer(value) {
    const answer = String(value || "").trim().slice(0, 8_000);
    if (!answer || busy || imageProcessing || storageCleaning || workspaceClearing || retrySeconds > 0 || aiServiceUnavailable || !account || !memoryLoaded) return false;
    void sendMessage(null, answer);
    return true;
  }

  function selectSuggestedAnswer(value) {
    const answer = String(value || "").trim().slice(0, 8_000);
    if (!answer || busy || imageProcessing || storageCleaning || workspaceClearing || retrySeconds > 0 || aiServiceUnavailable || !memoryLoaded) return false;
    setDraft(answer);
    textareaRef.current?.focus();
    return true;
  }

  function saveEditedMessage(messageId, content) {
    if (busy || !account || !memoryLoaded || blockDuringCooldown()) return false;
    const editedContent = String(content ?? "").trim();
    if (!editedContent || editedContent.length > 8_000) {
      setError(editedContent.length > 8_000 ? "Messages can contain up to 8,000 characters." : "A message cannot be empty.");
      return false;
    }
    const currentIndex = messagesRef.current.findIndex(message => message.id === messageId && message.role === "user");
    const currentMessage = currentIndex >= 0 ? messagesRef.current[currentIndex] : null;
    if (!currentMessage) return false;
    if (editedContent === currentMessage.content) return true;
    let visionDescription = "";
    for (let index = currentIndex + 1; index < messagesRef.current.length && messagesRef.current[index]?.role !== "user"; index++) {
      const candidate = messagesRef.current[index];
      if (candidate?.role === "assistant" && typeof candidate.visionDescription === "string") {
        visionDescription = candidate.visionDescription.slice(0, 12_000);
        break;
      }
    }
    const branch = createEditedTurnVersion(messagesRef.current, messageId, editedContent, makeId);
    if (!branch) return false;
    if (visionDescription) {
      const assistantWithVision = { ...branch.assistantMessage, visionDescription };
      branch.assistantMessage = assistantWithVision;
      branch.messages = branch.messages.map(message => message.id === assistantWithVision.id ? assistantWithVision : message);
    }
    setRetryRequest(null);
    setError("");
    pendingScrollToBottomRef.current = true;
    setConversation(branch.messages);
    const generateTitle = activeChatRef.current?.titleSource === "default" && branch.history.filter(message => message.role === "user").length === 1;
    void (async () => {
      try {
        await persistActiveChat({ messages: branch.messages, memorySummary: "", memoryThrough: 0 });
      } catch {
        return;
      }
      const history = buildConversationContext(branch.history).messages;
      await requestAssistant(history, branch.assistantMessage, "Could not submit your edited message.", {
        generateTitle,
        currentHistoryForMemory: branch.messages,
        currentUserRequest: editedContent,
        ...(visionDescription ? { visionDescription } : {}),
      });
    })();
    return true;
  }

  function changeTurnVersion(messageId, versionIndex) {
    if (busy || !memoryLoaded) return;
    const nextMessages = switchTurnVersion(messagesRef.current, messageId, versionIndex);
    if (!nextMessages || nextMessages === messagesRef.current) return;
    setRetryRequest(null);
    setError("");
    setConversation(nextMessages);
    void persistActiveChat({ messages: nextMessages, memorySummary: "", memoryThrough: 0 }).catch(reason => setStorageError(reason?.message || "Could not save this chat in browser storage."));
  }

  async function regenerateMessage(messageId) {
    if (busy || !account || !memoryLoaded || blockDuringCooldown()) return;
    const index = messages.findIndex(message => message.id === messageId);
    const oldAnswer = messages[index];
    if (index < 0 || oldAnswer?.role !== "assistant" || oldAnswer.superseded || !String(oldAnswer.content || "").trim()) return;
    const history = buildConversationHistory(messages.slice(0, index));
    if (!history.length || history.at(-1)?.role !== "user") {
      setError("Could not regenerate this answer because its original question is missing.");
      return;
    }
    const visionDescription = String(oldAnswer.visionDescription || "").slice(0, 12_000);
    const newAnswer = { id: makeId(), role: "assistant", content: "", artifacts: [], regeneratedFrom: messageId, ...(visionDescription ? { visionDescription } : {}) };
    setConversation(current => [...current.map(message => message.id === messageId ? { ...message, superseded: true } : message), newAnswer]);
    await requestAssistant(history, newAnswer, "Could not regenerate this answer.", { visionDescription, currentUserRequest: history.at(-1)?.content || "" });
  }

  async function retryLastRequest() {
    const failed = retryRequest;
    if (!failed || busy || !memoryLoaded || blockDuringCooldown()) return;
    const assistantId = failed.assistantMessage.id;
    updateMessage(assistantId, message => ({
      ...message,
      content: "",
      interrupted: false,
      incomplete: false,
      incompleteReason: "",
    }));
    const assistantMessage = messagesRef.current.find(message => message.id === assistantId);
    if (!assistantMessage) {
      setRetryRequest(null);
      setError("The interrupted reply could not be restored. Please send your message again.");
      return;
    }
    // Reuse the existing assistant row and stored request history. The user turn
    // remains in the conversation exactly once; retry does not append another turn.
    await requestAssistant(failed.history, assistantMessage, failed.failureText, {
      generateTitle: failed.generateTitle === true,
      visionDescription: failed.visionDescription,
      ...(failed.userPromptInstructions ? { userPromptInstructions: failed.userPromptInstructions } : {}),
      currentUserRequest: failed.currentUserRequest || (String(failed.history?.at(-1)?.content || "").includes("The user's continuation message was:") ? "Continue" : [...(failed.history || [])].reverse().find(message => message?.role === "user")?.content || ""),
      ...(failed.resumeTaskRequest ? { resumeTaskRequest: failed.resumeTaskRequest } : {}),
      workflowState: failed.workflowState || assistantMessage.workflowState,
      mode: failed.mode,
    });
  }

  function clearChatView(chat) {
    const staleRequest = activeRequestRef.current;
    if (staleRequest) {
      staleRequest.abort.abort();
      activeRequestRef.current = null;
      if (abortRef.current === staleRequest.abort) abortRef.current = null;
      setBusy(false);
      setActiveAssistantId(null);
    }
    const selected = chat || createChatRecord(String(account?.id ?? account?.username ?? ""));
    activeChatRef.current = selected;
    messagesRef.current = selected.messages || [];
    resetMessageViewport();
    setActiveChatId(selected.id);
    storeRef.current.setActiveChatId(selected.accountId, selected.id);
    setMessages(selected.messages || []);
    setRetryRequest(null);
    setError("");
    setWorkspaceNotice("");
    const interruptedTask = findLatestInterruptedTask(selected.messages || []);
    if (interruptedTask?.assistantMessage) {
      const assistantMessage = interruptedTask.assistantMessage;
      const history = buildContinuationHistory(selected.messages || [], interruptedTask, "Continue");
      if (history.length && history.at(-1)?.role === "user") {
        setRetryRequest({
          history,
          assistantMessage,
          workflowState: assistantMessage.workflowState,
          failureText: "The latest reply was interrupted. Continue it to resume the saved task and tool progress.",
          generateTitle: selected.titleSource === "default",
          currentUserRequest: "Continue",
          ...(resumableTaskRequest(interruptedTask) ? { resumeTaskRequest: resumableTaskRequest(interruptedTask) } : {}),
          mode: "continue",
        });
        setError("The latest reply was interrupted. Continue it to resume the saved task and tool progress.");
      }
    }
    setMemoryWarning("");
    setDraft("");
    setActiveAssistantId(null);
    setPreviewArtifact(null);
    setSidebarOpen(false);
    setChatMenuId("");
  }

  async function openChat(chatId) {
    if (busy || !account || chatId === activeChatRef.current?.id) { setSidebarOpen(false); return; }
    const owner = String(account.id ?? account.username ?? "");
    const current = activeChatRef.current;
    if (current) {
      try { await storeRef.current.save({ ...current, messages: messagesRef.current, updatedAt: Date.now() }); }
      catch (reason) { setStorageError(reason?.message || "Could not save the current chat."); }
    }
    const selected = await storeRef.current.get(owner, chatId);
    if (!selected) { setStorageError("That saved chat could not be opened from this browser."); return; }
    clearChatView(selected);
    setStorageError("");
  }

  async function createNewChat() {
    if (busy || storageCleaning || !account || !memoryLoaded) return;
    const owner = String(account.id ?? account.username ?? "");
    const record = createChatRecord(owner);
    try { await storeRef.current.save(record); setStorageError(""); }
    catch (reason) { setStorageError(reason?.message || "Could not create a browser-saved chat."); }
    const next = [record, ...chatsRef.current.filter(chat => chat.id !== record.id)].sort((a, b) => b.updatedAt - a.updatedAt);
    chatsRef.current = next;
    setChats(next);
    clearChatView(record);
    textareaRef.current?.focus();
  }

  function beginRenameChat(chat) {
    setChatTitleDraft(chat.title || "");
    setChatDialog({ type: "rename", id: chat.id });
    setChatMenuId("");
  }

  async function renameChat() {
    const target = chatsRef.current.find(chat => chat.id === chatDialog?.id);
    const title = cleanChatTitle(chatTitleDraft, "");
    if (!target || !title) return;
    const updated = { ...target, title, titleSource: "user", updatedAt: Date.now() };
    try {
      if (activeChatRef.current?.id === target.id) await persistActiveChat({ title: updated.title, titleSource: "user" });
      else {
        const saved = await storeRef.current.save(updated);
        chatsRef.current = chatsRef.current.map(chat => chat.id === saved.id ? saved : chat).sort((a, b) => b.updatedAt - a.updatedAt);
        setChats(chatsRef.current);
      }
      setStorageError("");
      setChatDialog(null);
    } catch (reason) { setStorageError(reason?.message || "Could not rename this saved chat."); }
  }

  function askDeleteChat(chat) {
    setChatDialog({ type: "delete", id: chat.id, title: chat.title });
    setChatMenuId("");
  }

  async function deleteChat() {
    const targetId = chatDialog?.id;
    if (!targetId || !account) return;
    const owner = String(account.id ?? account.username ?? "");
    const wasActive = activeChatRef.current?.id === targetId;
    await storeRef.current.remove(owner, targetId);
    let next = chatsRef.current.filter(chat => chat.id !== targetId);
    if (wasActive && !next.length) {
      const fresh = createChatRecord(owner);
      try { await storeRef.current.save(fresh); } catch (reason) { setStorageError(reason?.message || "Could not create a replacement chat."); }
      next = [fresh];
    }
    chatsRef.current = next.sort((a, b) => b.updatedAt - a.updatedAt);
    setChats(chatsRef.current);
    setChatDialog(null);
    if (wasActive) {
      const replacement = chatsRef.current[0];
      if (replacement) clearChatView(replacement);
    }
  }

  function askDeleteAllChats() {
    setChatDialog({ type: "delete-all" });
    setChatMenuId("");
  }

  function askClearWorkspace() {
    const active = activeChatRef.current;
    if (!active) return;
    const fileCount = Array.isArray(active.workspaceFiles) ? active.workspaceFiles.length : 0;
    setChatDialog({ type: "clear-workspace", id: active.id, title: active.title, fileCount });
    setChatMenuId("");
  }

  async function clearWorkspace() {
    const targetId = chatDialog?.id;
    const active = activeChatRef.current;
    if (!targetId || chatDialog?.type !== "clear-workspace" || !active || active.id !== targetId || busy || storageCleaning || workspaceClearing) return;
    setWorkspaceClearing(true);
    setWorkspaceNotice("");
    try {
      const result = await runNishAIClientTool("clear_workspace_files", {}, {
        workspaceFiles: active.workspaceFiles || [],
        workspaceId: active.id,
        saveWorkspace: files => persistActiveChat({ workspaceFiles: files }),
      });
      setPreviewArtifact(null);
      setWorkspaceNotice(result?.content || "The active chat workspace was cleared.");
      setStorageError("");
      setChatDialog(null);
    } catch (reason) {
      setChatDialog(null);
      setStorageError(reason?.message || "Could not clear the active chat workspace.");
    } finally {
      setWorkspaceClearing(false);
    }
  }

  async function deleteAllChats() {
    if (!account || busy || chatDialog?.type !== "delete-all") return;
    const owner = String(account.id ?? account.username ?? "");
    const fresh = createChatRecord(owner);
    setStorageCleaning(true);
    storageCleaningRef.current = true;
    storageCleanupGenerationRef.current++;
    for (const controller of summaryAbortControllersRef.current.values()) controller.abort();
    const pendingSummaries = [...summaryTasksRef.current.values()];
    window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = null;
    window.speechSynthesis?.cancel();
    speechRef.current = null;
    setSpeakingMessageId(null);
    suppressNextChatPersistRef.current = true;
    activeChatRef.current = fresh;
    messagesRef.current = [];
    chatsRef.current = [fresh];
    resetMessageViewport();
    setActiveChatId(fresh.id);
    setChats([fresh]);
    setMessages([]);
    setDraft("");
    setRetryRequest(null);
    setError("");
    setStorageError("");
    setWorkspaceNotice("");
    setMemoryWarning("");
    setActiveAssistantId(null);
    setPreviewArtifact(null);
    setChatMenuId("");
    setChatDialog(null);
    setSidebarOpen(false);
    setMemoryLoaded(true);
    textareaRef.current?.focus();
    try {
      await Promise.allSettled(pendingSummaries);
      await storeRef.current.clear(owner);
      setStorageError("All saved chats and browser workspace files for this account were removed.");
    } catch (reason) {
      setStorageError(reason?.message || "The chat view was reset, but some browser storage could not be cleared.");
    } finally {
      storageCleaningRef.current = false;
      setStorageCleaning(false);
    }
  }

  function closeChat() {
    window.speechSynthesis?.cancel();
    speechRef.current = null;
    setSpeakingMessageId(null);
    setPreviewArtifact(null);
    location.assign("/home");
  }

  async function maybeSummarizeChat(chatId) {
    if (!chatId || storageCleaningRef.current || summaryInFlightRef.current.has(chatId)) return Promise.resolve();
    summaryInFlightRef.current.add(chatId);
    const generation = storageCleanupGenerationRef.current;
    let task;
    task = Promise.resolve().then(() => summarizeChatRecord(chatId, generation)).finally(() => {
      summaryInFlightRef.current.delete(chatId);
      if (summaryTasksRef.current.get(chatId) === task) summaryTasksRef.current.delete(chatId);
    });
    summaryTasksRef.current.set(chatId, task);
    return task;
  }

  async function summarizeChatRecord(chatId, generation) {
    if (!account || aiServiceUnavailable) return;
    let record = activeChatRef.current?.id === chatId ? activeChatRef.current : await storeRef.current.get(String(account.id ?? account.username ?? ""), chatId);
    if (!record || generation !== storageCleanupGenerationRef.current) return;
    const sourceUpdatedAt = Number(record.updatedAt) || 0;
    const start = Math.max(0, Math.min(record.messages.length, Number(record.memoryThrough) || 0));
    const pending = record.messages.slice(start).filter(message => !message.superseded && ["user", "assistant"].includes(message.role) && String(message.content || "").trim());
    const pendingChars = pending.reduce((total, message) => total + String(message.content || "").length, 0);
    if (pending.length < 24 && pendingChars < 36_000) return;
    const batch = [];
    let end = start;
    let batchChars = 0;
    for (let index = start; index < record.messages.length && batch.length < 40; index++) {
      const message = record.messages[index];
      end = index + 1;
      if (!message || message.superseded || !["user", "assistant"].includes(message.role) || !String(message.content || "").trim()) continue;
      const content = String(message.content).slice(0, 20_000);
      if (batch.length && batchChars + content.length > 150_000) { end = index; break; }
      batch.push({ role: message.role, content });
      batchChars += content.length;
    }
    if (!batch.length || end <= start) return;
    const owner = record.accountId;
    const summaryAbort = new AbortController();
    summaryAbortControllersRef.current.set(chatId, summaryAbort);
    try {
      const response = await fetch(TEMP_AI_CHAT_API_URL, {
        method: "POST", cache: "no-store", signal: summaryAbort.signal, headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ action: "summarize", previousSummary: record.memorySummary || "", messages: batch }),
      });
      const data = await response.json().catch(() => ({}));
      if (generation !== storageCleanupGenerationRef.current) return;
      if (!response.ok || typeof data.summary !== "string") throw new Error(data.error || "Saved chat memory could not be updated.");
      const latest = activeChatRef.current?.id === chatId ? activeChatRef.current : await storeRef.current.get(owner, chatId);
      if (generation !== storageCleanupGenerationRef.current || !latest || (Number(latest.updatedAt) || 0) !== sourceUpdatedAt) return;
      const updated = { ...latest, memorySummary: data.summary.slice(0, 12_000), memoryThrough: Math.max(latest.memoryThrough || 0, end), updatedAt: Date.now() };
      const saved = await storeRef.current.save(updated);
      if (generation !== storageCleanupGenerationRef.current) return;
      if (activeChatRef.current?.id === chatId) activeChatRef.current = saved;
      chatsRef.current = chatsRef.current.map(chat => chat.id === chatId ? saved : chat).sort((a, b) => b.updatedAt - a.updatedAt);
      setChats(chatsRef.current);
      setMemoryWarning("");
    } catch (reason) {
      if (generation === storageCleanupGenerationRef.current) setMemoryWarning(reason?.message || "Older chat context could not be summarized. Recent messages are still available.");
    } finally {
      if (summaryAbortControllersRef.current.get(chatId) === summaryAbort) summaryAbortControllersRef.current.delete(chatId);
    }
  }

  const openSavedFile = useCallback((rawPath, messageId = "") => {
    try {
      const artifact = resolveSavedChatFile(rawPath, {
        messages: messagesRef.current,
        workspaceFiles: activeChatRef.current?.workspaceFiles || [],
        messageId,
      });
      setError("");
      setPreviewArtifact(artifact);
    } catch (reason) {
      setError(reason?.message || "No saved content was found for that file link in this browser chat.");
    }
  }, []);

  const readAloud = useCallback((text, messageId, voiceURI = "", rate = 1) => {
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      setError("Text-to-speech is not supported in this browser.");
      return false;
    }
    if (speechRef.current?.id === messageId) {
      window.speechSynthesis.cancel();
      speechRef.current = null;
      setSpeakingMessageId(null);
      return true;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices?.() || [];
    const voice = voiceURI ? voices.find(item => item.voiceURI === voiceURI) : null;
    if (voice) utterance.voice = voice;
    utterance.rate = Math.max(0.5, Math.min(2, Number(rate) || 1));
    const finish = () => {
      if (speechRef.current?.utterance !== utterance) return;
      speechRef.current = null;
      setSpeakingMessageId(null);
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    speechRef.current = { id: messageId, utterance };
    setSpeakingMessageId(messageId);
    window.speechSynthesis.speak(utterance);
    return true;
  }, []);

  retryLastRequestRef.current = retryLastRequest;
  regenerateMessageRef.current = regenerateMessage;

  if (checkingAccount) return <ProductionAvailabilityState compact mode="loading" product="Nish AI Chat" title="Checking account access" description="Saved chats and account memory stay hidden until the account session is verified." />;
  if (!account) return <ProductionAvailabilityState
    compact
    mode={accountStatus === "offline" ? "offline" : "guest"}
    product="Nish AI Chat"
    title={accountStatus === "offline" ? "Account-backed chat is offline" : "Use AI without signing in"}
    description={accountStatus === "offline" ? "The saved chat workspace could not verify its account service. Its saved chats, account memory, and private file actions are not displayed." : "Nish AI Chat is an account-backed workspace. For an accountless conversation, open the separate public Free AI production."}
    icon="✧"
    links={[{ href: FREE_AI_PAGE_PATH, label: "Open public Free AI" }, { href: getNishAIChatLoginUrl(promptHandoffRef.current), label: "Sign in to Nish AI Chat" }, { href: "/home/productions", label: "Browse public productions" }]}
    onRetry={accountStatus === "offline" ? () => { clearClientIssue("account", "session_unavailable"); location.reload(); } : undefined}
  />;

  const retrySeconds = retryWaitSeconds();
  const retryActionLabel = retryRequest?.workflowState?.clientToolResults?.length ? "Continue" : "Retry";
  const visibleNotice = error || storageError || memoryWarning || workspaceNotice;
  const visibleNoticeType = error ? "error" : storageError ? "warning" : memoryWarning ? "info" : "success";
  const activeChat = chats.find(chat => chat.id === activeChatId) || activeChatRef.current || { title: "New chat", pinnedFiles: [], workspaceFiles: [] };
  return <main className="temp-ai-page">
    <header className="temp-ai-header">
      <button type="button" className={`temp-ai-floating-toggle${sidebarOpen ? " is-open" : ""}`} aria-label={sidebarOpen ? "Close chat history" : "Open chat history"} title="Chat history" aria-expanded={sidebarOpen} aria-controls="temp-ai-sidebar" onClick={() => setSidebarOpen(open => !open)}>
        <span className="temp-ai-hamburger" aria-hidden="true"><i /><i /><i /></span><span>Chats</span>
      </button>
      <a className="temp-ai-brand" href="/home"><span>✧</span><div><b>Nish AI Chat</b><small>NISH PRODUCTIONS</small></div></a>
      <div className="temp-ai-header-center"><span className="temp-ai-current-title" title={activeChat.title}>{activeChat.title}</span><span className="temp-ai-ephemeral">Saved on this browser</span></div>
      <div className="temp-ai-header-actions">
        <a className="temp-ai-app-link" href={CLOUDFLARE_CHAT}>Nish Chat</a>
        <button className="temp-ai-close" type="button" aria-label="Return to home" title="Return to home" onClick={closeChat}>×</button>
        <AccountMenu user={account} currentProduct="Nish AI Chat" />
      </div>
    </header>
    {aiServiceUnavailable && <ProductionAvailabilityState
      compact
      mode="offline"
      product="Nish AI Chat"
      title="AI service is temporarily unavailable"
      description="New AI requests and account-memory writes are paused. Your verified, browser-local chats remain available to read and manage."
      icon="✧"
      links={[{ href: FREE_AI_PAGE_PATH, label: "Open public Free AI" }, { href: "/home/productions", label: "Browse public productions" }]}
      onRetry={() => {
        clearClientIssue("ai_chat", "service_unavailable");
        if (retryRequest) retryLastRequestRef.current?.();
        else setError("");
      }}
    />}
    {aiMemoryUnavailable && <ProductionAvailabilityState
      compact
      mode="offline"
      product="Account memory"
      title="Account memory writes are paused"
      description="Chat can continue, but new account-memory notes stay local to this browser chat until the account memory service recovers."
      note="No memory note is sent while this issue is active. Your existing browser-local chats remain available."
      icon="⌑"
      links={[{ href: "/home/productions", label: "Browse public productions" }]}
      retryLabel="Allow retry on next memory update"
      onRetry={() => clearClientIssue("ai_chat", "memory_unavailable")}
    />}
    {fileVaultUnavailable && <ProductionAvailabilityState
      compact
      mode="offline"
      product="Private File Vault"
      title="Private file service is unavailable"
      description="AI requests continue without the selected private vault, and vault file downloads are disabled until service access is available."
      note="No private file details are added to AI requests while this issue is active. Browser-local chat files remain separate."
      icon="⌑"
      links={[{ href: "/home/productions", label: "Browse public productions" }]}
      retryLabel="Allow retry on next vault action"
      onRetry={() => clearClientIssue("file_vault", "service_unavailable")}
    />}
    {aiArtifactsUnavailable && <ProductionAvailabilityState
      compact
      mode="offline"
      product="Private AI artifacts"
      title="Stored artifact service is unavailable"
      description="Secure downloads of server-stored AI PDFs are paused. Browser-generated files and local chat remain separate."
      icon="▧"
      links={[{ href: "/home/productions", label: "Browse public productions" }]}
      retryLabel="Allow retry on next download"
      onRetry={() => clearClientIssue("ai_artifacts", "service_unavailable")}
    />}
    <div className="temp-ai-layout">
      {sidebarOpen && <button type="button" className="temp-ai-sidebar-scrim" aria-label="Close chat history" onClick={() => setSidebarOpen(false)} />}
      <aside id="temp-ai-sidebar" className={`temp-ai-sidebar${sidebarOpen ? " is-open" : ""}`} role={sidebarOpen ? "dialog" : undefined} aria-modal={sidebarOpen ? "true" : undefined} aria-label="Chat history">
        <div className="temp-ai-sidebar-heading"><div><b>Chat history</b><small>Saved in this browser</small></div><button type="button" className="temp-ai-sidebar-dismiss" aria-label="Close chat history" onClick={() => setSidebarOpen(false)}>×</button></div>
        <button type="button" className="temp-ai-new" disabled={!memoryLoaded || busy || storageCleaning} onClick={createNewChat}><span aria-hidden="true">＋</span> New chat</button>
        <a className="temp-ai-sidebar-free-ai" href={FREE_AI_SIDEBAR_PATH} aria-label="Open Free AI API page">
          <span className="temp-ai-sidebar-free-ai-icon" aria-hidden="true">✦</span><span><b>Free AI API</b><small>Public chat · API guide</small></span><span className="temp-ai-sidebar-free-ai-arrow" aria-hidden="true">↗</span>
        </a>
        <button type="button" className="temp-ai-sidebar-connectors" onClick={() => { setSidebarOpen(false); setGitHubConnectorsOpen(true); void refreshGitHubApprovals(); void refreshVercelApprovals(); void refreshGoogleApprovals(); }} aria-haspopup="dialog">
          <span className="temp-ai-sidebar-connectors-icon" aria-hidden="true">⑂</span><span><b>Connectors</b><small>Google Workspace · GitHub · Vercel</small></span><span className="temp-ai-sidebar-free-ai-arrow" aria-hidden="true">›</span>
        </button>
        <a className="temp-ai-pdf-studio-link" href="/nishaichat/pdf-studio">
          <b>PDF Studio</b><small>Review, edit, and ask AI · files stay local</small>
        </a>
        <div className="temp-ai-chat-list" aria-label="Saved chats">
          <h2>Recent</h2>
          {chats.length === 0 ? <p className="temp-ai-history-empty">No saved chats yet.</p> : chats.map(chat => {
            const userTurns = (chat.messages || []).filter(message => message.role === "user" && !message.superseded).length;
            return <div className={`temp-ai-history-item${chat.id === activeChatId ? " is-active" : ""}`} key={chat.id}>
              <button type="button" className="temp-ai-history-open" aria-current={chat.id === activeChatId ? "page" : undefined} onClick={() => openChat(chat.id)} disabled={busy}>
                <span className="temp-ai-history-glyph" aria-hidden="true">✧</span><span className="temp-ai-history-copy"><b className="temp-ai-history-title">{chat.title || "New chat"}</b><small>{userTurns} {userTurns === 1 ? "message" : "messages"} · {chatUpdatedLabel(chat.updatedAt)}</small></span>
              </button>
              <div className="temp-ai-chat-menu-anchor" ref={chatMenuId === chat.id ? chatMenuRef : null}>
                <button type="button" className="temp-ai-history-menu-button" aria-label={`Options for ${chat.title || "chat"}`} aria-haspopup="menu" aria-expanded={chatMenuId === chat.id} disabled={busy} onClick={() => setChatMenuId(current => current === chat.id ? "" : chat.id)}><span aria-hidden="true">•••</span></button>
                {chatMenuId === chat.id && <div className="temp-ai-history-menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => beginRenameChat(chat)}>Rename</button>
                  <button type="button" role="menuitem" className="is-danger" onClick={() => askDeleteChat(chat)}>Delete chat</button>
                </div>}
              </div>
            </div>;
          })}
        </div>
        <button type="button" className="temp-ai-clear-workspace" onClick={askClearWorkspace} disabled={!memoryLoaded || busy || storageCleaning || workspaceClearing}>
          <b>Clear Active Workspace</b><small>Remove files from this chat only</small>
        </button>
        <button type="button" className="temp-ai-cleanup-storage" onClick={askDeleteAllChats} disabled={!memoryLoaded || busy || storageCleaning}>
          <b>Delete All Chats</b><small>Clean up browser storage</small>
        </button>
        <a className="temp-ai-sidebar-home" href="/home">← Home</a>
      </aside>
      <section className="temp-ai-chat" aria-label="Nish AI Chat conversation">
        {(googleApprovals.length > 0 || githubApprovals.length > 0 || vercelApprovals.length > 0 || googleApprovalNotice || githubApprovalNotice || vercelApprovalNotice) && <div className="temp-ai-approval-queues" role="region" aria-label="Connector approval requests">
          {googleApprovals.length > 0 && <section className="temp-ai-google-approval-queue" aria-label="Pending Google file approvals">
            <div className="temp-ai-github-approval-queue-heading"><span><b>Google file approval needed</b><small>Confirm the action without revealing document text, sheet values, or slide content. Choose once, this tool, or all current file-creation tools.</small></span><button type="button" aria-label="Dismiss Google approval notice" onClick={() => setGoogleApprovalNotice("")}>×</button></div>
            {googleApprovalNotice && <p className="temp-ai-github-approval-notice" role="status">{googleApprovalNotice}</p>}
            {googleApprovals.map(proposal => <GoogleApprovalPreview key={proposal.id} proposal={proposal} busy={googleApprovalBusyId === proposal.id} onDecide={decideGoogleApproval} />)}
          </section>}
          {googleApprovalNotice && googleApprovals.length === 0 && <p className="temp-ai-github-approval-notice" role="status">{googleApprovalNotice}<button type="button" aria-label="Dismiss Google notice" onClick={() => setGoogleApprovalNotice("")}>×</button></p>}
          {githubApprovals.length > 0 && <section className="temp-ai-github-approval-queue" aria-label="Pending GitHub approvals">
            <div className="temp-ai-github-approval-queue-heading"><span><b>GitHub approval needed</b><small>Review the exact action before it runs. Every GitHub write requires your approval.</small></span><button type="button" aria-label="Dismiss GitHub approval notice" onClick={() => setGitHubApprovalNotice("")}>×</button></div>
            {githubApprovalNotice && <p className="temp-ai-github-approval-notice" role="status">{githubApprovalNotice}</p>}
            {githubApprovals.map(proposal => <GitHubApprovalPreview key={proposal.id} proposal={proposal} busy={githubApprovalBusyId === proposal.id} onDecide={decideGitHubApproval} />)}
          </section>}
          {githubApprovalNotice && githubApprovals.length === 0 && <p className="temp-ai-github-approval-notice" role="status">{githubApprovalNotice}<button type="button" aria-label="Dismiss GitHub notice" onClick={() => setGitHubApprovalNotice("")}>×</button></p>}
          {vercelApprovals.length > 0 && <section className="temp-ai-vercel-approval-queue" aria-label="Vercel approvals">
            <div className="temp-ai-github-approval-queue-heading"><span><b>Vercel approval needed</b><small>Review the exact project and effect. Environment-variable values remain hidden; nothing changes until you approve.</small></span><button type="button" aria-label="Dismiss Vercel approval notice" onClick={() => setVercelApprovalNotice("")}>×</button></div>
            {vercelApprovalNotice && <p className="temp-ai-github-approval-notice" role="status">{vercelApprovalNotice}</p>}
            {vercelApprovals.map(proposal => <VercelApprovalPreview key={proposal.id} proposal={proposal} busy={vercelApprovalBusyId === proposal.id} onDecide={decideVercelApproval} />)}
          </section>}
          {vercelApprovalNotice && vercelApprovals.length === 0 && <p className="temp-ai-github-approval-notice" role="status">{vercelApprovalNotice}<button type="button" aria-label="Dismiss Vercel notice" onClick={() => setVercelApprovalNotice("")}>×</button></p>}
        </div>}
        {messages.length === 0 ? <div className="temp-ai-welcome">
          <h1>What can I help<br /><em>you make today?</em></h1>
          <p className="temp-ai-welcome-copy">Ask a question, research the web, create files, or work with a browser-only virtual workspace. Your chat history stays saved on this browser.</p>
          <div className="temp-ai-suggestions"><button type="button" onClick={() => setDraft("Search today's top news headlines and include links to the sources.")}>Search today's news</button><button type="button" onClick={() => setDraft("Create a small JavaScript script in this chat's browser workspace and explain how to run it.")}>Create a script</button><button type="button" onClick={() => setDraft("Read the file I name from this chat's browser workspace and summarize it in plain English.")}>Analyze a file</button><button type="button" onClick={() => setDraft("Create a one-page PDF checklist for planning a project.")}>Make a PDF</button></div>
        </div> : <div className="temp-ai-messages" ref={messageScrollerRef} onScroll={handleMessageScroll}>
          {olderMessageCount > 0 && <div className="temp-ai-pagination" aria-label="Earlier messages">
            <button type="button" className="temp-ai-load-older" onClick={() => loadOlderMessages()}>↑ Load older messages ({olderMessageCount} earlier)</button>
            {olderMessageCount > 100 && <button type="button" className="temp-ai-load-all" onClick={() => loadOlderMessages(true)}>Load all</button>}
          </div>}
          {visibleMessages.map(message => {
            const isLatestMessage = messages.at(-1)?.id === message.id;
            const hasRetryRequest = retryRequest?.assistantMessage?.id === message.id;
            const canRegenerate = isLatestMessage && message.role === "assistant" && !message.superseded && !message.clientToolResult;
            return <MessageBubble key={message.id} message={message}
              isWorking={message.role === "assistant" && activeAssistantId === message.id && busy}
              isSpeaking={speakingMessageId === message.id} isLatestMessage={isLatestMessage}
              hasRetryRequest={hasRetryRequest} showInlineRetry={hasRetryRequest && !error}
              retryDisabled={hasRetryRequest && (busy || retrySeconds > 0)}
              retryLabel={hasRetryRequest && retrySeconds > 0 ? `${retryActionLabel} in ${retrySeconds}s` : retryActionLabel}
              regenerateDisabled={canRegenerate && busy} editingDisabled={busy || !memoryLoaded} databaseActionsAvailable={!fileVaultUnavailable} artifactDownloadsAvailable={!aiArtifactsUnavailable}
              onOpenFileLink={openSavedFile} onSelectAnswer={sendQuestionAnswer} onPreviewArtifact={setPreviewArtifact}
              onDownloadArtifact={downloadArtifact} onDownloadSvgPng={downloadSvgPng}
              onReadAloud={readAloud} onRetry={invokeRetryLastRequest} onRegenerate={invokeRegenerateMessage}
              onSaveEdit={saveEditedMessage} onSwitchVersion={changeTurnVersion} />;
          })}
        </div>}
        {visibleNotice && <div className={`temp-ai-notice is-${visibleNoticeType}`} role={error ? "alert" : "status"}>
          <span>{visibleNotice}</span>
          {error && retryRequest && <button type="button" onClick={retryLastRequest} disabled={busy || retrySeconds > 0}>{retrySeconds > 0 ? `${retryActionLabel} in ${retrySeconds}s` : retryActionLabel}</button>}
          <button type="button" onClick={() => { setError(""); setRetryRequest(null); setStorageError(""); setMemoryWarning(""); setWorkspaceNotice(""); }}>Dismiss</button>
        </div>}
        <form className="temp-ai-composer" onSubmit={sendMessage}>
          {promptHandoff && <aside className="temp-ai-prompt-handoff" aria-label="PromptVault handoff">
            <div><b>PromptVault · {promptHandoff.title || "Reusable prompt"}</b><small>{promptHandoff.systemPrompt ? "The system instruction below will apply to your next message only. Review the prompt and choose Send when ready." : "The transferred prompt is ready to edit. Nothing will run until you choose Send."}</small></div>
            {promptHandoff.systemPrompt && <details><summary>Review system instruction</summary><pre>{promptHandoff.systemPrompt}</pre></details>}
            <button type="button" onClick={() => { promptHandoffRef.current = null; setPromptHandoff(null); setWorkspaceNotice("PromptVault instructions removed."); }} aria-label="Remove PromptVault instructions">Remove</button>
          </aside>}
          <input ref={visionImagePickerRef} className="temp-ai-hidden-file-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={selectVisionImage} />
          {visionImage && <div className="temp-ai-image-attachment" aria-live="polite">
            <span className="temp-ai-image-attachment-icon" aria-hidden="true">▧</span>
            <div><b>{visionImage.name}</b><small>{(visionImage.size / 1024).toFixed(1)} KB · converted to a safe image format · image bytes are not saved to chat history</small></div>
            <button type="button" aria-label="Remove attached image" disabled={imageProcessing} onClick={() => setVisionImage(null)}>×</button>
          </div>}
          <textarea ref={textareaRef} value={draft} maxLength={8_000} rows={1} disabled={!memoryLoaded || busy || imageProcessing || storageCleaning || workspaceClearing || retrySeconds > 0 || aiServiceUnavailable} placeholder={!memoryLoaded ? "Loading saved chat…" : storageCleaning ? "Cleaning saved storage…" : workspaceClearing ? "Clearing active workspace…" : imageProcessing ? "Preparing and analyzing image…" : aiServiceUnavailable ? "AI service unavailable · retry later" : retrySeconds > 0 ? `Available in ${retrySeconds}s…` : "Message Nish AI Chat…"}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.shiftKey) {
                event.preventDefault();
                sendMessage(event);
              }
            }} />
          <div className="temp-ai-composer-footer">
            <div className="temp-ai-composer-meta"><span>Enter for a new line · Click Send (or Ctrl+Enter) to send</span><span>{draft.length.toLocaleString()} / 8,000</span></div>
            <div className="temp-ai-composer-actions">
              <button type="button" className="temp-ai-attach-image" disabled={!memoryLoaded || busy || imageProcessing || storageCleaning || workspaceClearing || retrySeconds > 0 || aiServiceUnavailable} onClick={() => visionImagePickerRef.current?.click()} aria-label={`Attach an image up to ${formatByteLimit(MAX_VISION_SOURCE_BYTES)}; images are resized to ${formatByteLimit(MAX_VISION_IMAGE_BYTES)}`}>＋ Image</button>
              {(busy || imageProcessing) && <button type="button" className="temp-ai-stop-button" onClick={stop}>Stop</button>}
              <button type="button" className="temp-ai-send-button" onClick={sendMessage} disabled={(!draft.trim() && !visionImage) || !memoryLoaded || busy || imageProcessing || storageCleaning || workspaceClearing || retrySeconds > 0 || aiServiceUnavailable}>{imageProcessing ? "Preparing…" : "Send"} {!imageProcessing && <b>↑</b>}</button>
            </div>
          </div>
        </form>
        <p className="temp-ai-disclaimer">Chats are saved in this browser · powered by AI · verify important information.</p>
      </section>
    </div>
    <footer className="temp-ai-legal-footer"><LegalPolicyLinks /></footer>
    {previewArtifact && <WorkspaceFileViewerModal artifact={previewArtifact} onClose={() => setPreviewArtifact(null)} onDownload={downloadArtifact} onDownloadSvgPng={downloadSvgPng} />}
    {chatDialog && <div className="temp-ai-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setChatDialog(null); }}>
      <section className="temp-ai-dialog" role="dialog" aria-modal="true" aria-labelledby="temp-ai-dialog-title">
        <header><div><small>{chatDialog.type === "rename" ? "CHAT SETTINGS" : chatDialog.type === "delete-all" ? "CLEAN UP STORAGE" : chatDialog.type === "clear-workspace" ? "CLEAR WORKSPACE" : "DELETE CHAT"}</small><h2 id="temp-ai-dialog-title">{chatDialog.type === "rename" ? "Rename conversation" : chatDialog.type === "delete-all" ? "Delete all saved chats?" : chatDialog.type === "clear-workspace" ? "Clear this chat's workspace?" : "Delete this chat?"}</h2></div><button type="button" aria-label="Close dialog" onClick={() => setChatDialog(null)}>×</button></header>
        {chatDialog.type === "rename" ? <form onSubmit={event => { event.preventDefault(); void renameChat(); }}>
          <label htmlFor="temp-ai-chat-title">Chat name</label><input id="temp-ai-chat-title" autoFocus maxLength={72} value={chatTitleDraft} onChange={event => setChatTitleDraft(event.target.value)} placeholder="Give this chat a name" />
          <footer><button type="button" className="temp-ai-dialog-secondary" onClick={() => setChatDialog(null)}>Cancel</button><button type="submit" disabled={busy || !chatTitleDraft.trim()}>Save name</button></footer>
        </form> : chatDialog.type === "delete-all" ? <>
          <p>All saved chats, pinned file context, and virtual workspace files for this account will be removed from this browser's localStorage and IndexedDB. This cannot be undone.</p>
          <footer><button type="button" className="temp-ai-dialog-secondary" onClick={() => setChatDialog(null)}>Cancel</button><button type="button" className="is-danger" disabled={busy || storageCleaning} onClick={() => void deleteAllChats()}>Delete All Chats</button></footer>
        </> : chatDialog.type === "clear-workspace" ? <>
          <p>This clears {chatDialog.fileCount || 0} virtual-workspace file{chatDialog.fileCount === 1 ? "" : "s"} and any temporary virtual directories or command state from <b>{chatDialog.title || "this chat"}</b>. Other chats, pinned files, and files on your device are not affected.</p>
          <footer><button type="button" className="temp-ai-dialog-secondary" onClick={() => setChatDialog(null)}>Cancel</button><button type="button" className="is-danger" disabled={busy || storageCleaning || workspaceClearing} onClick={() => void clearWorkspace()}>{workspaceClearing ? "Clearing…" : "Clear Workspace"}</button></footer>
        </> : <>
          <p><b>{chatDialog.title || "This chat"}</b> will be removed from this browser. This cannot be undone.</p>
          <footer><button type="button" className="temp-ai-dialog-secondary" onClick={() => setChatDialog(null)}>Keep chat</button><button type="button" className="is-danger" disabled={busy} onClick={() => void deleteChat()}>Delete chat</button></footer>
        </>}
      </section>
    </div>}
    {githubConnectorsOpen && <GitHubConnectorsPanel account={account} onClose={() => setGitHubConnectorsOpen(false)} onStatusChange={setGitHubStatus} />}

  </main>;
}
