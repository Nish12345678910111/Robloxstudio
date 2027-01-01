import { useId, useState } from "react";

const ACTION_LABELS = Object.freeze({
  project_create: "Create Vercel project",
  project_delete: "Delete Vercel project",
  git_link: "Link GitHub repository",
  git_disconnect: "Disconnect Git provider",
  env_set: "Set environment variable",
  env_delete: "Delete environment variable",
  deployment_create: "Start deployment",
  deployment_delete: "Delete deployment",
  domain_add: "Add project domain",
  domain_delete: "Remove project domain",
});

function readableDate(value) {
  const date = new Date(value || 0);
  return Number.isFinite(date.getTime()) && date.getTime() > 0
    ? date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
    : "soon";
}

function PreviewRow({ label, value }) {
  if (value === undefined || value === null || value === "") return null;
  return <p><b>{label}</b><span>{String(value).slice(0, 500)}</span></p>;
}

export default function VercelApprovalPreview({ proposal, busy = false, onDecide }) {
  const [environmentValue, setEnvironmentValue] = useState("");
  const [showEnvironmentValue, setShowEnvironmentValue] = useState(false);
  const [validationError, setValidationError] = useState("");
  const environmentValueId = useId();
  if (!proposal || typeof proposal !== "object") return null;
  const preview = proposal.preview && typeof proposal.preview === "object" ? proposal.preview : {};
  const status = String(proposal.status || "pending");
  const waiting = status === "pending";
  const decision = String(proposal.decision || "");
  const action = ACTION_LABELS[proposal.action] || "Vercel write";
  const needsSecretValue = proposal.action === "env_set";
  const requiresIndividualApproval = needsSecretValue || proposal.action === "project_delete";
  const deletingProject = proposal.action === "project_delete";
  const stateLabel = waiting ? "Waiting for you" : decision === "automatic" ? "Saved rule" : status;
  const deployment = preview.deployment && typeof preview.deployment === "object" ? preview.deployment : null;

  function decide(nextDecision) {
    if (needsSecretValue && nextDecision !== "deny" && !environmentValue.length) {
      setValidationError("Enter the new environment-variable value before approving this change.");
      return;
    }
    setValidationError("");
    onDecide?.(proposal.id, nextDecision, needsSecretValue && nextDecision !== "deny" ? environmentValue : undefined);
    if (needsSecretValue) setEnvironmentValue("");
  }

  return <article className={`temp-ai-vercel-approval${waiting ? " is-pending" : " is-settled"}`} aria-label={`Vercel approval preview: ${action}`}>
    <header>
      <span className="temp-ai-vercel-approval-mark" aria-hidden="true">▲</span>
      <div><small>VERCEL CONNECTOR · APPROVAL REQUIRED</small><h3>{action}</h3><p>{proposal.projectName || proposal.projectId || preview.project || "Vercel account"} · {proposal.target}</p></div>
      <span className={`temp-ai-github-approval-state is-${status}`}>{stateLabel}</span>
    </header>
    <div className="temp-ai-vercel-approval-body">
      <PreviewRow label="Project" value={preview.project || proposal.projectName || proposal.projectId} />
      {deletingProject && <PreviewRow label="Project ID" value={preview.projectId || proposal.projectId} />}
      <PreviewRow label={deletingProject ? "Workspace / team" : "Team ID"} value={deletingProject ? (preview.teamName || proposal.teamId) : proposal.teamId} />
      <PreviewRow label={deletingProject ? "Git repository (not deleted)" : "Repository"} value={preview.repository || preview.gitRepository} />
      <PreviewRow label="Current link" value={preview.currentRepository} />
      <PreviewRow label="Framework" value={preview.framework} />
      <PreviewRow label="Root directory" value={preview.rootDirectory} />
      <PreviewRow label="Variable" value={preview.name} />
      <PreviewRow label="Targets" value={Array.isArray(preview.target) ? preview.target.join(", ") : ""} />
      <PreviewRow label="Branch / ref" value={preview.gitBranch || preview.ref} />
      <PreviewRow label="Variable type" value={preview.type} />
      <PreviewRow label="Value" value={needsSecretValue ? "Supplied directly in this approval card; never sent to the AI model." : preview.value} />
      <PreviewRow label="Domain" value={preview.domain} />
      {deployment && <>
        <PreviewRow label="Deployment ID" value={deployment.id} />
        <PreviewRow label="Deployment state" value={deployment.state} />
        <PreviewRow label="Deployment URL" value={deployment.url} />
      </>}
      {deletingProject && <p className="temp-ai-vercel-delete-warning" role="note">{String(preview.warning || "Destructive action. Review this exact project and approve once only if you intend to delete it.").slice(0, 500)}</p>}
      <PreviewRow label="Effect" value={preview.effect} />
      <p className="temp-ai-vercel-approval-expiry">{waiting ? `Preview expires ${readableDate(proposal.expiresAt)}. Nothing changes in Vercel unless you approve.` : "Approval status"}</p>
      {!waiting && decision === "automatic" && <p className="temp-ai-vercel-approval-result">This action matched a saved rule for this exact action and target in this Vercel project/team scope.</p>}
      {!waiting && proposal.resultSummary && <p className="temp-ai-vercel-approval-result">{String(proposal.resultSummary).slice(0, 400)}</p>}
    </div>
    {waiting && <footer>
      {needsSecretValue && <div className="temp-ai-vercel-secret-entry">
        <label htmlFor={environmentValueId}>New environment-variable value <span>required to approve</span></label>
        <div className="temp-ai-vercel-secret-field">
          <textarea
            id={environmentValueId}
            rows={3}
            maxLength={20_000}
            value={environmentValue}
            onChange={event => { setEnvironmentValue(event.target.value); setValidationError(""); }}
            autoComplete="new-password"
            spellCheck="false"
            autoCapitalize="off"
            disabled={busy}
            className={showEnvironmentValue ? "is-revealed" : "is-masked"}
            aria-describedby={`${environmentValueId}-note`}
          />
        </div>
        <div className="temp-ai-vercel-secret-entry-controls">
          <small id={`${environmentValueId}-note`}>Submitted only to the approval API, encrypted while pending, and sent to Vercel only after approval. Never pasted into chat or returned to the model.</small>
          <button type="button" onClick={() => setShowEnvironmentValue(value => !value)} disabled={busy}>{showEnvironmentValue ? "Hide value" : "Show value"}</button>
        </div>
        {validationError && <p className="temp-ai-vercel-secret-error" role="alert">{validationError}</p>}
      </div>}
      <button type="button" className="temp-ai-vercel-deny" disabled={busy} onClick={() => decide("deny")}>{busy ? "Saving…" : "Deny"}</button>
      <button type="button" className={`temp-ai-vercel-allow${deletingProject ? " temp-ai-vercel-delete-allow" : ""}`} disabled={busy} onClick={() => decide("allow_once")}>{busy ? "Working…" : deletingProject ? "Permanently delete project" : needsSecretValue ? "Approve and set value" : "Allow once"}</button>
      {!requiresIndividualApproval && <button type="button" className="temp-ai-vercel-always" title="Save an always-approve rule for this exact action and target in this project/team scope." disabled={busy} onClick={() => decide("always_approve")}>{busy ? "Saving rule…" : "Always approve"}</button>}
    </footer>}
  </article>;
}
