import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFencedBlocks, splitInlineHighlights } from "../cloudflare-pages/src/shared/tempaichat-markdown.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("fenced code is split into copyable language-labelled blocks without losing surrounding prose", () => {
  assert.deepEqual(parseFencedBlocks("Here is the script:\n```lua\nprint('hello')\n```\nThat is all."), [
    { type: "text", text: "Here is the script:" },
    { type: "code", language: "lua", text: "print('hello')" },
    { type: "text", text: "That is all." },
  ]);
});

test("rich fenced message formats parse large text, bounded tables, selectable answers, highlights, and callouts", () => {
  assert.deepEqual(parseFencedBlocks([
    "## A clearer answer",
    "",
    "Use ==the primary path== first.",
    "",
    "```highlight",
    "A focused highlight",
    "```",
    "",
    "```large-text",
    "One prominent line",
    "```",
    "",
    "```data-table",
    '{"title":"Release checks","headers":["Check","Owner"],"rows":[["Smoke test","Asha"],["Rollback",null]]}',
    "```",
    "",
    "```question",
    '{"prompt":"Which next step?","options":["Run a pilot","Review the plan"],"allowCustomAnswer":true}',
    "```",
    "",
    "```callout",
    '{"tone":"warning","title":"Before launch","text":"Review the rollback plan."}',
    "```",
    "",
    "> [!NOTE]",
    "> This remains a short note.",
  ].join("\n")), [
    { type: "heading", level: 2, text: "A clearer answer" },
    { type: "text", text: "Use ==the primary path== first." },
    { type: "highlight", text: "A focused highlight" },
    { type: "large-text", text: "One prominent line" },
    { type: "data-table", title: "Release checks", headers: ["Check", "Owner"], rows: [["Smoke test", "Asha"], ["Rollback", ""]] },
    { type: "question", prompt: "Which next step?", options: ["Run a pilot", "Review the plan"], allowMultiple: true, allowCustomAnswer: true },
    { type: "callout", tone: "warning", title: "Before launch", text: "Review the rollback plan." },
    { type: "callout", tone: "info", title: "Note", text: "This remains a short note." },
  ]);
  assert.deepEqual(splitInlineHighlights("Keep ==this part== visible."), [
    { type: "text", text: "Keep " }, { type: "highlight", text: "this part" }, { type: "text", text: " visible." },
  ]);
  assert.deepEqual(parseFencedBlocks("| Check | Result |\n| --- | --- |\n| Search | verified |"), [
    { type: "data-table", headers: ["Check", "Result"], rows: [["Search", "verified"]] },
  ]);
});

test("structured questions support multi-select by default, single-select opt-out, and custom labels", () => {
  const multiple = parseFencedBlocks(["```question", JSON.stringify({ prompt: "Choose any that apply", options: ["One", "Two", "Three"], customAnswerLabel: "Other details" }), "```"].join("\n"))[0];
  assert.equal(multiple.type, "question");
  assert.equal(multiple.allowMultiple, true);
  assert.equal(multiple.allowCustomAnswer, true);
  assert.equal(multiple.customAnswerLabel, "Other details");
  const single = parseFencedBlocks(["```question", JSON.stringify({ question: "Choose one", options: ["A", "B"], allowMultiple: false }), "```"].join("\n"))[0];
  assert.equal(single.allowMultiple, false);
  const legacySingleAlias = parseFencedBlocks(["```question", JSON.stringify({ prompt: "Choose one", options: ["A", "B"], multipleSelection: false }), "```"].join("\n"))[0];
  assert.equal(legacySingleAlias.allowMultiple, false);
});

test("malformed or oversized rich blocks stay visible as inert code instead of rendering partial widgets", () => {
  const malformedQuestion = parseFencedBlocks("```question\n{bad json}\n```")[0];
  assert.deepEqual(malformedQuestion, { type: "code", language: "question", text: "{bad json}" });
  const tooWide = JSON.stringify({ headers: Array.from({ length: 9 }, (_, index) => `H${index}`), rows: [] });
  const oversizedTable = ["```data-table", tooWide, "```"].join("\n");
  assert.equal(parseFencedBlocks(oversizedTable)[0].type, "code");
});

test("rich message rendering keeps generated markup inert and structured questions submit multi-select/custom answers", () => {
  const page = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const styles = read("../cloudflare-pages/src/shared/tempaichat.css");
  assert.match(page, /function SelectableQuestionBlock/);
  assert.match(page, /onSelectAnswer\(answer\)/);
  assert.match(page, /allowMultiple \? \[\.\.\.current, option\] : \[option\]/);
  assert.match(page, /Selected: \$\{selectedOptions\.join\("; "\)\}/);
  assert.match(page, /Additional details: \$\{custom\}/);
  assert.match(page, /Follow-up submitted\./);
  assert.doesNotMatch(page, /Review your answer, then choose Send/);
  assert.match(page, /<table className="temp-ai-data-table">/);
  assert.match(page, /<aside key=\{`callout-/);
  assert.doesNotMatch(page, /dangerouslySetInnerHTML/);
  assert.match(page, /function confirmNpmPackageInstall/);
  assert.match(page, /requestNpmInstallApproval: confirmNpmPackageInstall/);
  assert.match(page, /window\.confirm\(prompt\)/);
  assert.match(page, /no command in the request will run/i);
  for (const selector of [".temp-ai-large-text", ".temp-ai-data-table", ".temp-ai-question-card", ".temp-ai-callout", ".temp-ai-highlight-block"]) {
    assert.ok(styles.includes(selector), `visible styles include ${selector}`);
  }
});

test("Google Workspace is the first visible connector and named in the Connectors sidebar entry", () => {
  const panel = read("../cloudflare-pages/src/shared/GitHubConnectorsPanel.jsx");
  const chat = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const searchIndex = panel.indexOf('placeholder="Search connectors"');
  const googleIndex = panel.indexOf("{showGoogle && <GoogleWorkspaceConnectorCard account={account} />}");
  const githubIndex = panel.indexOf("{connectors.length ? connectors.map");

  assert.ok(searchIndex >= 0 && googleIndex > searchIndex && googleIndex < githubIndex,
    "Google Workspace should appear immediately after the search field, before the longer GitHub card");
  assert.ok(chat.includes("<small>Google Workspace · GitHub · Vercel</small>"),
    "the sidebar should identify Google Workspace as an available connector");
});

test("Google approval cards reveal action metadata only, support saved choices, and fit narrow mobile widths", () => {
  const preview = read("../cloudflare-pages/src/shared/GoogleApprovalPreview.jsx");
  const connector = read("../cloudflare-pages/src/shared/GoogleWorkspaceConnectorCard.jsx");
  const chat = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const styles = read("../cloudflare-pages/src/shared/tempaichat.css");

  assert.match(preview, /ACTION_LABELS/);
  assert.match(preview, /export function safeGoogleFileUrl/);
  assert.match(preview, /hostname === "docs\.google\.com"/);
  assert.match(preview, /supportedDocumentPath/);
  assert.match(preview, /gmailSend \? "Being sent" : "Being created"/);
  assert.match(preview, /gmail_draft: "Create Gmail draft"/);
  assert.match(preview, /gmail_send: "Send Gmail message"/);
  assert.match(preview, /Message body/);
  assert.match(preview, /!gmailAction &&/);
  assert.match(preview, /Check result/);
  assert.match(preview, /Document text, cell values, and slide content are hidden/);
  assert.match(preview, /approvalAvailable = proposal\.approvalAvailable !== false/);
  assert.match(preview, /onDecide\?\.\(proposal\.id, "deny"\)/);
  assert.match(preview, /onDecide\?\.\(proposal\.id, "approve"\)/);
  assert.match(preview, /onDecide\?\.\(proposal\.id, "always_tool"\)/);
  assert.match(preview, /onDecide\?\.\(proposal\.id, "always_google"\)/);
  assert.match(preview, /disabled=\{busy \|\| !approvalAvailable\}/);
  assert.doesNotMatch(preview, /preview\.excerpt|preview\.values|preview\.slides|Complete document content|Complete sheet values|Complete Google Slides text preview/);
  assert.match(chat, /const fileUrl = safeGoogleFileUrl\(data\.file\?\.url, data\.file\?\.kind\)/);
  assert.match(chat, /setConversation\(current => current\.some\(message => message\.role === "assistant" && String\(message\.content \|\| ""\)\.includes\(fileUrl\)\)/);
  assert.match(chat, /Retry this same card to check it; do not submit a new creation request/);

  assert.match(connector, /Saved file-creation rules/);
  assert.match(connector, /\/api\/google\/policies\/revoke/);
  assert.match(connector, /Revoke a rule to require confirmation again/);
  assert.match(styles, /\.temp-ai-google-approval-queue\{box-sizing:border-box;width:100%/);
  assert.match(styles, /\.temp-ai-google-approval footer\{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(styles, /@media\(max-width:600px\)[\s\S]*\.temp-ai-google-approval footer\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(styles, /@media\(max-width:360px\)[\s\S]*\.temp-ai-google-approval footer\{grid-template-columns:minmax\(0,1fr\)\}/);
});

test("GitHub and Vercel connector cards expose review, repository access, secret-handling, and revocation controls", () => {
  const githubApproval = read("../cloudflare-pages/src/shared/GitHubApprovalPreview.jsx");
  const githubPanel = read("../cloudflare-pages/src/shared/GitHubConnectorsPanel.jsx");
  const vercelApproval = read("../cloudflare-pages/src/shared/VercelApprovalPreview.jsx");
  const vercelCard = read("../cloudflare-pages/src/shared/VercelConnectorsCard.jsx");
  const styles = read("../cloudflare-pages/src/shared/tempaichat.css");

  for (const decision of ["deny", "allow_once", "always_approve"]) assert.ok(githubApproval.includes(`onDecide?.(proposal.id, "${decision}")`));
  assert.match(githubApproval, /file_delete: "Delete file"/);
  assert.match(githubApproval, /preview\.after \|\| preview\.content/);
  assert.match(githubPanel, /Additional repository access/);
  assert.match(githubPanel, /explicitlyAllowed === true/);
  assert.match(githubPanel, /\/api\/github\/repository-access/);
  assert.match(githubPanel, /\/api\/github\/policies\/revoke/);
  assert.match(githubPanel, /Other installed repositories stay unavailable unless you grant them below/);

  for (const decision of ["deny", "allow_once", "always_approve"]) assert.ok(vercelApproval.includes(`decide("${decision}")`));
  assert.match(vercelApproval, /className=\{showEnvironmentValue \? "is-revealed" : "is-masked"\}/);
  assert.match(vercelApproval, /className="temp-ai-vercel-secret-field"/);
  assert.match(styles, /\.temp-ai-vercel-secret-field textarea\.is-masked\{-webkit-text-security:disc;filter:blur\(8px\)\}/);
  assert.match(styles, /\.temp-ai-vercel-secret-field textarea\.is-revealed\{filter:none;-webkit-text-security:none\}/);
  assert.match(vercelApproval, /Submitted only to the approval API, encrypted while pending/);
  assert.match(vercelApproval, /const requiresIndividualApproval = needsSecretValue \|\| proposal\.action === "project_delete"/);
  assert.match(vercelApproval, /\{!requiresIndividualApproval && <button/);
  assert.match(vercelCard, /VERCEL_ENV_ENCRYPTION_KEY/);
  assert.match(vercelCard, /\/api\/vercel\/policies\/revoke/);
  assert.match(vercelCard, /Connect Vercel account/);
  assert.match(vercelCard, /Personal authorization/);
  assert.doesNotMatch(vercelCard, /account\?\.role === "admin"/);
  const vercelSetup = read("../docs/vercel-connector-setup.md");
  assert.match(vercelSetup, /VERCEL_OAUTH_CLIENT_ID/);
  assert.match(vercelSetup, /VERCEL_CREDENTIAL_ENCRYPTION_KEY/);
  assert.match(vercelSetup, /Redirect Login URL/);
  assert.match(vercelSetup, /grant_type=authorization_code/);
  assert.match(vercelSetup, /grant_type=client_credentials/);
  assert.match(vercelSetup, /github.com\/vercel\/example-marketplace-integration/);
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
  assert.match(page, /className=\{`temp-ai-tool-group\$\{active \? " is-running" : " is-settled"\}`\}/);
  assert.match(page, /Steps complete/);
  assert.match(page, /\{tools\.length\} tool \{tools\.length === 1 \? "step" : "steps"\}/);
  assert.doesNotMatch(page, /AI activity log|visible tool|Private internal reasoning is not displayed|<h4>Commands<\/h4>/);
  assert.doesNotMatch(page, /Thinking Process|reasoningText/);
  assert.match(page, /<summary className="temp-ai-tool-group-summary">/);
  assert.match(page, /result\.sourceUrl && <a href=\{result\.sourceUrl\}[^>]*>Publisher site/);
  assert.match(page, /const candidate = new URL\(String\(result\.sourceUrl \|\| ""\)\)/);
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
  assert.match(page, /const \[expanded, setExpanded\] = useState\(running\);/);
  assert.match(page, /automatic recovery limit; the completed portion is shown above/);
  assert.doesNotMatch(page, /Ask [“\"]?continue/i);
  assert.doesNotMatch(page, /<details className="temp-ai-progress-slider"/);
  assert.match(page, /<p className="temp-ai-progress-slider" role="status" aria-label=\{friendlyWorkingStatus\(message\)\}><span className="temp-ai-progress-indicator" aria-hidden="true" \/><\/p>/);
  assert.match(styles, /@keyframes temp-ai-morph-working/);
  assert.doesNotMatch(page, /<span>\{friendlyWorkingStatus\(message\)\}<\/span>/, "the working indicator has no generic visible text");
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
