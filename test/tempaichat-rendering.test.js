import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFencedBlocks } from "../cloudflare-pages/src/shared/tempaichat-markdown.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("fenced code is split into copyable language-labelled blocks without losing surrounding prose", () => {
  assert.deepEqual(parseFencedBlocks("Here is the script:\n```lua\nprint('hello')\n```\nThat is all."), [
    { type: "text", text: "Here is the script:" },
    { type: "code", language: "lua", text: "print('hello')" },
    { type: "text", text: "That is all." },
  ]);
});

test("open streaming code fences and tildes remain visible as code until the response completes", () => {
  assert.deepEqual(parseFencedBlocks("```js\nconst x = 1;"), [
    { type: "code", language: "js", text: "const x = 1;" },
  ]);
  assert.deepEqual(parseFencedBlocks("~~~python\nprint(2)\n~~~"), [
    { type: "code", language: "python", text: "print(2)" },
  ]);
});

test("assistant timelines append chronologically and group plain answers with collapsible tool and CLI activity", () => {
  const page = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const styles = read("../cloudflare-pages/src/shared/tempaichat.css");
  assert.doesNotMatch(page, /Answer \$\{phase\}|<span>Answer<\/span>/);
  assert.match(page, /const appendBlock = block => \{/);
  assert.match(page, /appendBlock\(\{ id: makeId\(\), attemptId, type, text: "" \}\)/);
  assert.match(page, /className=\{`temp-ai-tool-group\$\{running \? " is-running" : " is-settled"\}`\}/);
  assert.match(page, /Steps complete/);
  assert.match(page, /\{tools\.length\} tool \{tools\.length === 1 \? "step" : "steps"\}/);
  assert.doesNotMatch(page, /AI activity log|visible tool|Private internal reasoning is not displayed|<h4>Commands<\/h4>/);
  assert.doesNotMatch(page, /Thinking Process|reasoningText/);
  assert.match(page, /<summary className="temp-ai-tool-group-summary">/);
  assert.match(page, /<CommandSlide tool=\{\{ \.\.\.tool, command, state \}\}/);
  assert.match(page, /stdout<\/h4>/);
  assert.match(page, /stderr \/ error<\/h4>/);
  assert.match(page, /if \(event\.type === "reasoning"\) return/);
  assert.doesNotMatch(page, /TOOL_PROGRESS_BANNERS|Thinking Process|reasoningText/);
  assert.match(styles, /\.temp-ai-answer-block\{[^}]*border:0/);
  assert.match(styles, /\.temp-ai-tool-group-summary::after\{content:"↓"/);
  assert.match(styles, /\.temp-ai-tool-group\[open\]>.temp-ai-tool-group-summary::after\{content:"↑"/);
  assert.match(styles, /\.temp-ai-command-output\{[^}]*max-height:min\(320px,55vh\);overflow:auto/);
  assert.doesNotMatch(styles, /\.temp-ai-command-output\{[^}]*min-height:min\(360px/);
  assert.match(styles, /\.temp-ai-command-output pre\.temp-ai-command-line\{max-height:150px;white-space:pre/);
  assert.match(page, /const \[expanded, setExpanded\] = useState\(true\);/);
  assert.doesNotMatch(page, /<details className="temp-ai-progress-slider"/);
  assert.match(page, /<p className="temp-ai-progress-slider" role="status" aria-live="polite">/);
  assert.match(styles, /\.temp-ai-chat\{[^}]*border:0[^}]*background:transparent/);
  assert.match(styles, /\.temp-ai-composer\{[^}]*border:1px solid var\(--ai-border\)[^}]*border-radius:26px/, "composer is an outlined agent-style pill surface with comfortable padding");
  assert.match(styles, /\.temp-ai-message\.user \.temp-ai-message-text\{[^}]*border-radius:20px/, "user messages render as agent-style bubbles");
  assert.match(styles, /\.temp-ai-composer-actions \.temp-ai-send-button\{[^}]*border-radius:50%/, "send is a circular agent-style arrow button");
  assert.match(styles, /\.temp-ai-composer:focus-within\{[^}]*border-color:rgba\(150,168,220,\.45\)/);
  assert.match(styles, /\.temp-ai-page\{[^}]*height:100dvh/, "page height is viewport-locked so the history rail cannot stretch with chat content");
  assert.match(styles, /\.temp-ai-header-actions\{[^}]*margin-left:auto/, "header actions stay flush right on mobile when the center title is hidden");
  assert.doesNotMatch(styles, /\.temp-ai-chat\{[^}]*border-radius:20px/);
  const accountStyles = read("../cloudflare-pages/src/shared/account-menu.css");
  assert.match(accountStyles, /@media\(max-width:640px\)\{\.account-menu-panel\{position:fixed[^}]*left:12px;right:12px/, "account panel is a viewport-pinned sheet on phones instead of clipping off-screen");
  assert.match(accountStyles, /\.account-menu-panel\{[^}]*max-height:calc\(100dvh - 90px\)/);
});

test("PDF artifacts open in the universal file viewer and retain styled preview metadata", () => {
  const page = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const viewer = read("../cloudflare-pages/src/shared/WorkspaceFileViewerModal.jsx");
  assert.match(page, /if \(confirmedPdf\) setPreviewArtifact\(confirmedPdf\)/);
  assert.doesNotMatch(page, /if \(event\.artifact\.mediaType === "application\/pdf"\) setPreviewArtifact\(event\.artifact\)/);
  assert.match(page, /<WorkspaceFileViewerModal artifact=\{previewArtifact\}/);
  assert.match(viewer, /\["designed-pdf", "vector-pdf", "nish-pdf-design", "nish-pdf-svg"\]\.includes\(previewSpec\?\.kind\)/);
  assert.match(viewer, /Page \{page\} of \{pageCount\}/);
  assert.match(viewer, /Array\.isArray\(previewSpec\?\.pages\) \? previewSpec\.pages\[page - 1\] : previewSpec\?\.svg/);
  assert.match(viewer, /\[page, previewSpec\]/);
});

test("the historical database-manager browser URL renders the restored manager", () => {
  const main = read("../cloudflare-pages/src/main.jsx");
  assert.match(main, /import AIDatabaseManagerPage from "\.\/shared\/AIDatabaseManagerPage\.jsx"/);
  assert.match(main, /path === "\/nishaichat\/api\/web"\) return <AIDatabaseManagerPage \/>/);
});

test("the private file library UI is gone while memory saving, attachments, and workspace context remain", () => {
  const page = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const styles = read("../cloudflare-pages/src/shared/tempaichat.css");
  assert.doesNotMatch(page, /Private File Library|temp-ai-file-library|temp-ai-private-file|loadedPrivateFiles|loadPrivateFileIntoContext|\/api\/files/);
  assert.doesNotMatch(styles, /temp-ai-file-library|temp-ai-private-file|temp-ai-loaded-private-files|temp-ai-file-usage|temp-ai-file-safety-note/);
  assert.match(page, /async function saveAccountMemoryNotes\(notes\)/);
  assert.match(page, /saveMemoryNotes: \(\.\.\.args\) => \{ throwIfRequestStale\(\); return saveAccountMemoryNotes\(\.\.\.args\); \}/);
  assert.match(page, /fetch\("\/api\/ai-memory"/);
  assert.match(page, /pinnedFiles/);
  assert.match(page, /workspaceFiles/);
  assert.match(page, /className="temp-ai-attach-image"/);
  assert.match(styles, /\.temp-ai-hidden-file-input\{/);
});

test("the chat exposes a confirmed active-workspace clear action without deleting chats or pins", () => {
  const page = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const virtualTools = read("../cloudflare-pages/src/shared/nish-ai-virtual-tools.js");
  assert.match(page, /Clear Active Workspace/);
  assert.match(page, /Clear this chat's workspace\?/);
  assert.match(page, /Other chats, pinned files, and files on your device are not affected/);
  assert.match(virtualTools, /if \(name === "clear_workspace_files"\) return clearWorkspaceFiles\(context\)/);
});
