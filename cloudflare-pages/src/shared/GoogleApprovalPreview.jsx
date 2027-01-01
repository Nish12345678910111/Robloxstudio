const ACTION_LABELS = Object.freeze({
  docs_create: "Create Google Doc",
  sheets_create: "Create Google Sheet",
  slides_create: "Create Google Slides presentation",
  gmail_draft: "Create Gmail draft",
  gmail_send: "Send Gmail message",
});

const RULE_DECISIONS = new Set(["always_tool", "always_google", "automatic"]);

function readableDate(value) {
  const date = new Date(value || 0);
  return Number.isFinite(date.getTime()) && date.getTime() > 0
    ? date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
    : "soon";
}

export function safeGoogleFileUrl(value, kind) {
  if (typeof value !== "string" || value.length > 2_048) return "";
  const pathPatterns = {
    "Google Doc": /^\/document\/d\/[A-Za-z0-9_-]{5,256}\/edit$/,
    "Google Sheet": /^\/spreadsheets\/d\/[A-Za-z0-9_-]{5,256}\/edit$/,
    "Google Slides presentation": /^\/presentation\/d\/[A-Za-z0-9_-]{5,256}\/edit$/,
  };
  const supportedDocumentPath = pathPatterns[kind];
  if (!supportedDocumentPath) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "docs.google.com" && !url.port && supportedDocumentPath.test(url.pathname)
      && !url.username && !url.password && !url.search && !url.hash ? url.toString() : "";
  } catch { return ""; }
}

function safeText(value, maximum = 12_000) {
  return typeof value === "string" ? value.slice(0, maximum) : "";
}

function recipients(value) {
  return Array.isArray(value) ? value.slice(0, 10).map(address => safeText(address, 254)).filter(Boolean).join(", ") : "";
}

export default function GoogleApprovalPreview({ proposal, busy = false, onDecide }) {
  if (!proposal || typeof proposal !== "object") return null;
  const preview = proposal.preview && typeof proposal.preview === "object" ? proposal.preview : {};
  const actionName = String(proposal.action || "");
  const gmailAction = actionName === "gmail_draft" || actionName === "gmail_send";
  const gmailSend = actionName === "gmail_send";
  const status = String(proposal.status || "pending");
  const waiting = status === "pending";
  const action = ACTION_LABELS[actionName] || "Google Workspace action";
  const fileUrl = safeGoogleFileUrl(proposal.file?.url, proposal.file?.kind);
  const approvalAvailable = proposal.approvalAvailable !== false;
  const savedRule = RULE_DECISIONS.has(String(proposal.decision || ""));
  const processing = status === "executing";
  const stateLabel = waiting ? "Needs your choice" : processing ? (gmailSend ? "Being sent" : "Being created") : savedRule ? "Saved rule" : status;
  const headerTitle = safeText(preview.title || proposal.target || (gmailSend ? "Gmail message" : "New Google file"), 200);
  const summary = safeText(preview.summary || (gmailAction ? "Review this exact Gmail action." : "Create a new Google Workspace file."), 400);

  return <article className={`temp-ai-google-approval${waiting ? " is-pending" : " is-settled"}${gmailAction ? " is-gmail" : ""}`} aria-label={`Google Workspace action confirmation: ${action}`}>
    <header>
      <span className="temp-ai-google-approval-mark" aria-hidden="true">G</span>
      <div><small>GOOGLE WORKSPACE · ACTION CONFIRMATION</small><h3>{action}</h3><p>{headerTitle}</p></div>
      <span className={`temp-ai-google-approval-state is-${waiting ? "pending" : savedRule ? "saved" : status}`}>{stateLabel}</span>
    </header>
    <div className="temp-ai-google-approval-body">
      <p className="temp-ai-google-approval-summary">{summary}</p>
      {gmailAction ? <>
        <p><b>From account</b><span>{safeText(preview.from || "Connected Google account", 254)}</span></p>
        {recipients(preview.to) && <p><b>To</b><span>{recipients(preview.to)}</span></p>}
        {recipients(preview.cc) && <p><b>Cc</b><span>{recipients(preview.cc)}</span></p>}
        {recipients(preview.bcc) && <p><b>Bcc</b><span>{recipients(preview.bcc)}</span></p>}
        <p><b>Subject</b><span>{safeText(preview.subject, 200)}</span></p>
        <div className="temp-ai-google-approval-message-body"><b>Message body</b><pre>{safeText(preview.body)}</pre></div>
        <p className="temp-ai-google-approval-private-note">This exact email is encrypted while pending. Gmail content is not sent to the AI model as a tool result. Attachments are not supported.</p>
      </> : <>
        {Number.isSafeInteger(preview.characterCount) && <p><b>Text size</b><span>{preview.characterCount.toLocaleString()} characters</span></p>}
        {Number.isSafeInteger(preview.rowCount) && <p><b>Sheet size</b><span>{preview.rowCount} rows × {preview.columnCount || 0} columns</span></p>}
        <p className="temp-ai-google-approval-private-note">Document text, cell values, and slide content are hidden here.</p>
      </>}
      {waiting && <p className="temp-ai-google-approval-expiry">{approvalAvailable ? `This request expires ${readableDate(proposal.expiresAt)}.` : "This request could not be decrypted. Deny it and ask Nish AI Chat to prepare another."}</p>}
      {!waiting && proposal.resultSummary && <p className="temp-ai-google-approval-result">{safeText(proposal.resultSummary, 600)}</p>}
      {!waiting && fileUrl && <p className="temp-ai-google-approval-result"><a href={fileUrl} target="_blank" rel="noopener noreferrer">Open created file ↗</a></p>}
    </div>
    {waiting && <footer>
      <button type="button" className="temp-ai-google-deny" disabled={busy} onClick={() => onDecide?.(proposal.id, "deny")}>{busy ? "Saving…" : "Deny"}</button>
      <button type="button" className="temp-ai-google-approve" disabled={busy || !approvalAvailable} onClick={() => onDecide?.(proposal.id, "approve")}>{busy ? "Working…" : gmailAction ? (gmailSend ? "Send this email" : "Create this draft") : "Allow once"}</button>
      {!gmailAction && <>
        <button type="button" className="temp-ai-google-always-tool" title="Save an automatic rule for this Google file-creation tool only." disabled={busy || !approvalAvailable} onClick={() => onDecide?.(proposal.id, "always_tool")}>{busy ? "Saving…" : "Always allow this tool"}</button>
        <button type="button" className="temp-ai-google-always-all" title="Save an automatic rule for Docs, Sheets, and Slides creation tools." disabled={busy || !approvalAvailable} onClick={() => onDecide?.(proposal.id, "always_google")}>{busy ? "Saving…" : "Always allow all creation tools"}</button>
        <p className="temp-ai-google-approval-policy-note">Saved rules apply only to new Google Docs, Sheets, and Slides—not edits to existing files, sharing, or deletion.</p>
      </>}
      {gmailAction && <p className="temp-ai-google-approval-policy-note">This email has no automatic-approval rule. Review the full account, recipients, subject, and body above before this one-time action.</p>}
    </footer>}
    {processing && <footer>
      <button type="button" className="temp-ai-google-approve" disabled={busy} onClick={() => onDecide?.(proposal.id, "approve")}>{busy ? "Checking…" : "Check result"}</button>
      <p className="temp-ai-google-approval-policy-note">This checks the same approval safely; it will not create a duplicate file or resubmit a Gmail action.</p>
    </footer>}
  </article>;
}
