import { NISH_DEVTOOLS, NISH_DEVTOOLS_CATEGORIES } from "./nish-devtools-catalog.js";

const CATEGORY_USE_CASES = Object.freeze({
  "Text & Fonts": ["Polishing copy, preparing text for a post, or creating a consistent text style.", "Cleaning or transforming text before it is pasted into another document or app."],
  "Code & Data": ["Formatting, checking, or converting data before using it in a project.", "Inspecting a local snippet or structured file without sending its contents to a server."],
  "Images & Design": ["Preparing an image or visual asset for a page, presentation, or social post.", "Making a quick visual adjustment or creating an asset directly in the browser."],
  "PDF & Documents": ["Preparing, combining, extracting, or reviewing document files before sharing them.", "Completing a document task locally when a desktop editor would be more than you need."],
  "Video & Audio": ["Trimming, converting, inspecting, or preparing media for a project.", "Making a quick media adjustment before uploading or sharing a finished file."],
  "Calculators": ["Checking a conversion, estimate, or calculation while planning a task.", "Comparing possible values before recording a final decision."],
  "Privacy & Security": ["Inspecting or transforming security-related data on a device you control.", "Running a quick privacy or security check before continuing with a workflow."],
  "Games & Fun": ["Creating a playful result or running a lightweight activity in the browser.", "Making a quick random choice or sharing a fun generated result."],
  "Planning & Productivity": ["Organizing a personal or work task and keeping its details easy to review.", "Making a small planning decision without opening a larger project-management app."],
  "Device Tools": ["Checking a device, browser, or input peripheral when troubleshooting.", "Running a quick browser-based test before changing device settings."],
});

const titleCaseFormat = value => String(value || "").toUpperCase();

function describeControl(control) {
  const label = String(control.label || control.key || "setting").trim();
  if (control.type === "select") return `Choose ${label.toLowerCase()} from ${control.values.join(", ")}.`;
  if (control.type === "checkbox") return `Use the ${label.toLowerCase()} option to include or exclude that setting.`;
  if (control.type === "number") return `Set ${label.toLowerCase()} between ${control.min ?? "the minimum"} and ${control.max ?? "the maximum"}.`;
  return `Set ${label.toLowerCase()} to tune the result for your input.`;
}

function inputGuidance(tool) {
  if (tool.capture === "screen") return "Choose Start recording, then select the screen, window, or browser tab that you want to capture. The browser asks for permission before capture begins.";
  if (tool.capture === "microphone") return "Choose Start recording and allow microphone access when your browser asks. Keep the tab open while you record; use Stop & save to finish.";
  if (tool.interactive) return `Use the on-page controls for ${tool.title.toLowerCase()}. If the browser asks for a device permission, grant it only when you intend to use that feature.`;
  const acceptsFiles = Boolean(tool.accept);
  const acceptsMultiple = tool.multiple ? "one or more local files" : "a local file";
  if (acceptsFiles && tool.accept.includes("*/*")) return `Type or paste a value, or choose ${acceptsMultiple}. Use files you trust and review the accepted formats shown by the input control.`;
  if (acceptsFiles) return `Type or paste a value, or choose ${acceptsMultiple} in a supported format (${tool.accept}). You can also drop a file onto the input area when it is shown.`;
  return "Type or paste the value you want to work with into the input area.";
}

function outputGuidance(tool) {
  if (tool.capture) return "The completed recording appears in the result panel. Preview it there, then download the generated file if you want to keep a copy.";
  if (tool.interactive) return "Read the live result or status shown by the interactive controls. Where an export is available, review the result panel and download the file before leaving the page.";
  return `Review the result before using it elsewhere. When the tool creates a downloadable file, use Download to save the ${titleCaseFormat(tool.extension)} output; use Copy Result for text output when that action is available.`;
}

function controlFeatures(tool) {
  return (tool.controls || []).map(describeControl);
}

function buildSteps(tool) {
  const steps = [`Open the ${tool.title} tool page from Nish DevTools.`, inputGuidance(tool)];
  if (tool.controls?.length) steps.push(`Adjust the available settings: ${tool.controls.map(control => control.label).join(", ")}.`);
  if (tool.capture) steps.push("Start the capture, complete the recording, then select Stop & save to create the result.");
  else if (tool.interactive) steps.push("Use the interactive controls and follow their on-screen status or permission prompts.");
  else steps.push("Choose Run tool when you are ready. Tools with live previews may update as you type; otherwise the result appears after processing.");
  steps.push(outputGuidance(tool));
  return steps;
}

function buildFeatures(tool) {
  const features = [
    `Focused ${tool.category.toLowerCase()} workflow: ${tool.description}`,
    "Runs in the browser without relaying inputs through a Nish processing proxy. If you choose an external lookup or API action, the destination may receive the URL or request data; check this tool's guide before submitting sensitive information.",
    ...controlFeatures(tool),
  ];
  if (tool.capture) features.push("Uses the browser's built-in media permission prompt for recording.");
  else if (tool.interactive) features.push("Provides an interactive browser control instead of requiring a separate desktop application.");
  else features.push(`A download is available when the operation creates a file; the catalog output format is .${tool.extension}.`);
  return features;
}

function buildUseCases(tool) {
  const examples = CATEGORY_USE_CASES[tool.category] || ["Completing a quick browser-based task.", "Preparing a local result for another workflow."];
  return [
    `When you need a browser-local way to complete the task described here: ${tool.description}`,
    ...examples,
  ];
}

const toolIndexes = new Map(NISH_DEVTOOLS.map((tool, index) => [tool.slug, index]));

function nearestSlugs(tool, index, sameCategoryOnly = false, limit = 4) {
  return NISH_DEVTOOLS
    .map((candidate, candidateIndex) => ({ candidate, candidateIndex, distance: Math.abs(candidateIndex - index) }))
    .filter(({ candidate, candidateIndex }) => candidate.slug !== tool.slug && (!sameCategoryOnly || candidate.category === tool.category))
    .sort((left, right) => left.distance - right.distance || left.candidateIndex - right.candidateIndex)
    .slice(0, limit)
    .map(({ candidate }) => candidate.slug);
}

export const NISH_DEVTOOL_DOCUMENTS = Object.freeze(NISH_DEVTOOLS.map((tool, index) => Object.freeze({
  slug: tool.slug,
  number: index + 1,
  title: tool.title,
  category: tool.category,
  description: tool.description,
  purpose: tool.description,
  features: Object.freeze(buildFeatures(tool)),
  steps: Object.freeze(buildSteps(tool)),
  useCases: Object.freeze(buildUseCases(tool)),
  inputGuidance: inputGuidance(tool),
  outputGuidance: outputGuidance(tool),
  notes: tool.notes,
  extension: tool.extension,
  relatedSlugs: Object.freeze(nearestSlugs(tool, index, true)),
  adjacentSlugs: Object.freeze([index - 1, index + 1].filter(adjacent => adjacent >= 0 && adjacent < NISH_DEVTOOLS.length).map(adjacent => NISH_DEVTOOLS[adjacent].slug)),
})));

export const NISH_DEVTOOL_DOCUMENT_BY_SLUG = new Map(NISH_DEVTOOL_DOCUMENTS.map(document => [document.slug, document]));

export function getNishDevToolDocument(slug) {
  return NISH_DEVTOOL_DOCUMENT_BY_SLUG.get(String(slug || "")) || null;
}

export function groupNishDevToolDocuments(documents = NISH_DEVTOOL_DOCUMENTS) {
  return NISH_DEVTOOLS_CATEGORIES.map(category => ({
    category,
    documents: documents.filter(document => document.category === category),
  })).filter(group => group.documents.length > 0);
}

export function getNishDevToolDocumentToolNumber(slug) {
  return toolIndexes.has(String(slug || "")) ? toolIndexes.get(String(slug)) + 1 : null;
}
