const ACTION_LABELS = Object.freeze({
  docs_create: "Create Google Doc",
  sheets_create: "Create Google Sheet",
  slides_create: "Create Google Slides presentation",
});

function readableDate(value) {
  const date = new Date(value || 0);
  return Number.isFinite(date.getTime()) && date.getTime() > 0
    ? date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
    : "soon";
}

function safeGoogleFileUrl(value) {
  if (typeof value !== "string" || value.length > 2_048) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "docs.google.com" && !url.username && !url.password && !url.search && !url.hash ? url.toString() : "";
  } catch { return ""; }
}

function PreviewText({ label, value }) {
  if (typeof value !== "string" || !value) return null;
  return <div className="temp-ai-google-approval-preview"><b>{label}</b><pre>{value}</pre></div>;
}

export default function GoogleApprovalPreview({ proposal, busy = false, onDecide }) {
  if (!proposal || typeof proposal !== "object") return null;
  const preview = proposal.preview && typeof proposal.preview === "object" ? proposal.preview : {};
  const status = String(proposal.status || "pending");
  const waiting = status === "pending";
  const action = ACTION_LABELS[proposal.action] || "Google Workspace file";
  const fileUrl = safeGoogleFileUrl(proposal.file?.url);
  const approvalAvailable = proposal.approvalAvailable !== false;
  const rows = Array.isArray(preview.rows) ? preview.rows : [];
  const slides = Array.isArray(preview.slides) ? preview.slides : [];

  return <article className={`temp-ai-google-approval${waiting ? " is-pending" : " is-settled"}`} aria-label={`Google Workspace approval preview: ${action}`}>
    <header>
      <span className="temp-ai-google-approval-mark" aria-hidden="true">G</span>
      <div><small>GOOGLE WORKSPACE · APPROVAL REQUIRED</small><h3>{action}</h3><p>{preview.title || proposal.target || "New Google file"}</p></div>
      <span className={`temp-ai-github-approval-state is-${status}`}>{waiting ? "Waiting for you" : status}</span>
    </header>
    <div className="temp-ai-google-approval-body">
      <p>{String(preview.summary || "Review the new file before it is created.").slice(0, 400)}</p>
      {preview.sheetName && <p><b>Tab</b><span>{String(preview.sheetName).slice(0, 80)}</span></p>}
      {Number.isSafeInteger(preview.characterCount) && <p><b>Characters</b><span>{preview.characterCount}</span></p>}
      {Number.isSafeInteger(preview.rowCount) && <p><b>Grid</b><span>{preview.rowCount} rows × {preview.columnCount || 0} columns</span></p>}
      {preview.excerpt && <PreviewText label="Complete document content" value={String(preview.excerpt)} />}
      {rows.length > 0 && <div className="temp-ai-google-approval-preview"><b>Complete sheet values</b><div className="temp-ai-google-approval-table-wrap" role="region" aria-label="Complete Google Sheet values" tabIndex="0"><table><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{(Array.isArray(row) ? row : []).map((cell, cellIndex) => <td key={cellIndex}>{String(cell ?? "")}</td>)}</tr>)}</tbody></table></div></div>}
      {slides.length > 0 && <ol className="temp-ai-google-approval-slides" aria-label="Complete Google Slides text preview">{slides.map((slide, index) => <li key={index}><b>{String(slide?.title || "Slide")}</b>{slide?.body && <span>{String(slide.body)}</span>}</li>)}</ol>}
      <p className="temp-ai-google-approval-expiry">{waiting ? approvalAvailable ? `Proposal expires ${readableDate(proposal.expiresAt)}. Nothing is created unless you approve.` : "This preview could not be decrypted. Deny it and ask Nish AI Chat to prepare a new proposal." : "Approval status"}</p>
      {!waiting && proposal.resultSummary && <p className="temp-ai-google-approval-result">{String(proposal.resultSummary).slice(0, 400)}</p>}
      {!waiting && fileUrl && <p className="temp-ai-google-approval-result"><a href={fileUrl} target="_blank" rel="noopener noreferrer">Open created file ↗</a></p>}
    </div>
    {waiting && <footer>
      <button type="button" className="temp-ai-google-deny" disabled={busy} onClick={() => onDecide?.(proposal.id, "deny")}>{busy ? "Saving…" : "Deny"}</button>
      <button type="button" className="temp-ai-google-approve" disabled={busy || !approvalAvailable} onClick={() => onDecide?.(proposal.id, "approve")}>{busy ? "Creating…" : "Approve & create"}</button>
    </footer>}
  </article>;
}
