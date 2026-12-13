import { NISH_DEVTOOL_DOCUMENT_BY_SLUG } from "./nish-devtools-documents.js";

export default function NishDevToolsToolGuide({ tool, onLoadSample, sampleNote = "", disabled = false }) {
  if (!tool) return null;
  const guide = NISH_DEVTOOL_DOCUMENT_BY_SLUG.get(tool.slug);
  const steps = guide?.steps || [
    `Enter or choose the input for ${tool.title}.`,
    "Adjust any available settings, then run the tool.",
    "Review the result before copying or downloading it.",
  ];
  return <section className="ndx-tool-guide" aria-label={`${tool.title} usage guide`}>
    <div className="ndx-tool-guide-head">
      <div><span className="ndx-tool-guide-kicker">QUICK GUIDE</span><h3>How to use {tool.title}</h3></div>
      <button type="button" className="nd-quiet-button ndx-load-sample" onClick={onLoadSample} disabled={disabled}>Load sample</button>
    </div>
    <details className="ndx-tool-guide-details">
      <summary><span>Step-by-step instructions</span><small>{steps.length} steps</small></summary>
      <ol>{steps.map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ol>
      {guide?.useCases?.length > 0 && <div className="ndx-tool-guide-use-cases"><b>Useful for</b><ul>{guide.useCases.slice(0, 2).map(useCase => <li key={useCase}>{useCase}</li>)}</ul></div>}
      {guide?.notes && <p className="ndx-tool-guide-note">{guide.notes}</p>}
    </details>
    {sampleNote && <p className="ndx-tool-guide-status" role="status">{sampleNote}</p>}
  </section>;
}
