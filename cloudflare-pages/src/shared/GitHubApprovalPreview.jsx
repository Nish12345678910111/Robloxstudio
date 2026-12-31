const ACTION_LABELS = Object.freeze({
  file_edit: "Create or edit file",
  file_delete: "Delete file",
  create_branch: "Create branch",
  create_pull_request: "Create pull request",
  issue_comment: "Post issue comment",
  create_folder: "Create folder (.gitkeep)",
  workflow_dispatch: "Run GitHub Actions workflow",
});

function readableDate(value) {
  const date = new Date(value || 0);
  return Number.isFinite(date.getTime()) && date.getTime() > 0
    ? date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
    : "soon";
}

function PreviewText({ label, value }) {
  if (typeof value !== "string" || !value) return null;
  return <div className="temp-ai-github-preview-text"><b>{label}</b><pre>{value}</pre></div>;
}

export default function GitHubApprovalPreview({ proposal, busy = false, onDecide }) {
  if (!proposal || typeof proposal !== "object") return null;
  const preview = proposal.preview && typeof proposal.preview === "object" ? proposal.preview : {};
  const status = String(proposal.status || "pending");
  const waiting = status === "pending";
  const action = ACTION_LABELS[proposal.action] || "GitHub write";
  const decision = String(proposal.decision || "");
  const stateLabel = waiting ? "Waiting for you" : decision === "automatic" ? "Saved rule" : status;
  const isFile = proposal.action === "file_edit" || proposal.action === "file_delete" || proposal.action === "create_folder";
  const isWorkflowDispatch = proposal.action === "workflow_dispatch";
  const workflowInputs = preview.inputs && typeof preview.inputs === "object" && !Array.isArray(preview.inputs) ? preview.inputs : {};

  return <article className={`temp-ai-github-approval${waiting ? " is-pending" : " is-settled"}`} aria-label={`GitHub approval preview: ${action}`}>
    <header>
      <span className="temp-ai-github-approval-mark" aria-hidden="true">⑂</span>
      <div><small>GITHUB CONNECTOR · APPROVAL REQUIRED</small><h3>{action}</h3><p>{proposal.repository} · {proposal.target}</p></div>
      <span className={`temp-ai-github-approval-state is-${status}`}>{stateLabel}</span>
    </header>
    <div className="temp-ai-github-approval-body">
      {preview.message && <p><b>Commit message</b><span>{preview.message}</span></p>}
      {preview.branch && <p><b>Branch</b><span>{preview.branch}</span></p>}
      {preview.fromBranch && <p><b>Source branch</b><span>{preview.fromBranch}</span></p>}
      {preview.head && <p><b>Pull request</b><span>{preview.head} → {preview.base || "default branch"}</span></p>}
      {preview.title && <p><b>Title</b><span>{preview.title}</span></p>}
      {Number.isSafeInteger(Number(preview.issueNumber)) && <p><b>Issue</b><span>#{Number(preview.issueNumber)}</span></p>}
      {preview.folder && <p><b>Folder</b><span>{preview.folder} (adds .gitkeep)</span></p>}
      {isWorkflowDispatch && <>
        <p><b>Workflow</b><span>{preview.workflowName || "Selected workflow"} · {preview.workflowPath || proposal.target}</span></p>
        <p><b>Workflow ID</b><span>{String(preview.workflowId || "unknown")}</span></p>
        <p><b>Branch</b><span>{preview.ref || "default branch"}</span></p>
        {Object.keys(workflowInputs).length
          ? <PreviewText label="Inputs to send" value={JSON.stringify(workflowInputs, null, 2)} />
          : <p><b>Inputs</b><span>No dispatch input values</span></p>}
        <p><b>Effect</b><span>Approval sends a workflow_dispatch request only. Check Actions run status; this preview does not mean the run completed.</span></p>
      </>}
      {isFile && <>
        {preview.beforeTruncated === true && <small className="temp-ai-github-truncated">Existing content is shortened in this preview.</small>}
        <PreviewText label={proposal.action === "file_edit" && preview.isNewFile ? "New file" : "Current content"} value={preview.before || (preview.isNewFile ? "(new file)" : "")} />
        {preview.afterTruncated === true && <small className="temp-ai-github-truncated">Proposed content is shortened in this preview.</small>}
        <PreviewText label={proposal.action === "file_delete" ? "After approval" : "Proposed content"} value={preview.after || preview.content || ""} />
      </>}
      {!isFile && typeof preview.body === "string" && preview.body && <PreviewText label={proposal.action === "issue_comment" ? "Comment to post" : "Description"} value={preview.body} />}
      <p className="temp-ai-github-approval-expiry">{waiting ? `Preview expires ${readableDate(proposal.expiresAt)}. ${isWorkflowDispatch ? "No workflow run starts unless you approve." : "No repository change occurs unless you approve."}` : "Approval status"}</p>
      {!waiting && decision === "automatic" && <p className="temp-ai-github-approval-result">This action matched a saved rule for this exact action and target in this repository.</p>}
      {!waiting && proposal.resultSummary && <p className="temp-ai-github-approval-result">{String(proposal.resultSummary).slice(0, 400)}</p>}
    </div>
    {waiting && <footer>
      <button type="button" className="temp-ai-github-deny" disabled={busy} onClick={() => onDecide?.(proposal.id, "deny")}>{busy ? "Saving…" : "Deny"}</button>
      <button type="button" className="temp-ai-github-approve" disabled={busy} onClick={() => onDecide?.(proposal.id, "allow_once")}>{busy ? "Working…" : isWorkflowDispatch ? "Allow once & dispatch" : "Allow once"}</button>
      <button type="button" className="temp-ai-github-always" title={`Save a rule for this action and exact target in ${proposal.repository}; future matching actions will run without another prompt.`} disabled={busy} onClick={() => onDecide?.(proposal.id, "always_approve")}>{busy ? "Saving rule…" : "Always approve"}</button>
    </footer>}
  </article>;
}
