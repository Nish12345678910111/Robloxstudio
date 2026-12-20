import { usePageMeta } from "./usePageMeta.js";
import { FREE_AI_DOCUMENTS, FREE_AI_PAGE_PATH } from "./free-ai-models.js";
import { FREE_AI_DOCUMENTS_META } from "./free-ai-seo.js";
import "./free-ai.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

export default function FreeAIDocumentsPage() {
  usePageMeta(FREE_AI_DOCUMENTS_META);

  return <main id="top" className="free-ai-page free-ai-models-page">
    <header className="free-ai-nav">
      <a className="free-ai-brand" href={FREE_AI_PAGE_PATH} aria-label="Free AI home"><span className="free-ai-mark">N</span><span>Nish AI <small>Documents</small></span></a>
      <a className="free-ai-nav-link" href={FREE_AI_PAGE_PATH}>Free AI home <span aria-hidden="true">↗</span></a>
    </header>
    <section className="free-ai-models-content" aria-labelledby="free-ai-documents-heading">
      <span className="free-ai-kicker">FREE AI DOCUMENTATION</span>
      <h1 id="free-ai-documents-heading">All documents</h1>
      <p>Browse the complete public documentation for the stateless Free AI chat and API.</p>
      <div className="free-ai-document-list">
        {FREE_AI_DOCUMENTS.map((document, index) => <a className="free-ai-document-card" href={document.href} key={document.href}>
          <span className="free-ai-kicker">DOCUMENT {String(index + 1).padStart(2, "0")}</span>
          <h2>{document.title}<span aria-hidden="true">↗</span></h2>
          <p>{document.description}</p>
        </a>)}
      </div>
      <a className="free-ai-button" href={FREE_AI_PAGE_PATH}>Back to Free AI <span aria-hidden="true">↗</span></a>
    </section>
    <footer className="free-ai-footer"><a href="/home">Nish Productions</a><span>Free AI · Documentation</span><LegalPolicyLinks /><a href="#top">Back to top ↑</a></footer>
  </main>;
}
