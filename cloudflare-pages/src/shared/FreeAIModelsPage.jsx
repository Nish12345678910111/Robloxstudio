import { usePageMeta } from "./usePageMeta.js";
import { FREE_AI_MODEL_CATALOG, FREE_AI_DOCUMENTS_PATH, FREE_AI_PAGE_PATH, FREE_AI_RANDOM_MODEL } from "./free-ai-models.js";
import { FREE_AI_MODELS_META } from "./free-ai-seo.js";
import "./free-ai.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

export default function FreeAIModelsPage() {
  usePageMeta(FREE_AI_MODELS_META);

  return <main id="top" className="free-ai-page free-ai-models-page">
    <header className="free-ai-nav">
      <a className="free-ai-brand" href={FREE_AI_PAGE_PATH} aria-label="Free AI home"><span className="free-ai-mark">N</span><span>Nish AI <small>Model IDs</small></span></a>
      <nav className="free-ai-nav-actions" aria-label="Model documentation navigation">
        <a className="free-ai-nav-link" href={FREE_AI_DOCUMENTS_PATH}>All documents <span aria-hidden="true">↗</span></a>
        <a className="free-ai-nav-link" href={`${FREE_AI_PAGE_PATH}#api`}>API guide <span aria-hidden="true">↗</span></a>
      </nav>
    </header>
    <section className="free-ai-models-content" aria-labelledby="free-ai-models-heading">
      <span className="free-ai-kicker">MODEL DOCUMENTATION</span>
      <h1 id="free-ai-models-heading">Available model IDs</h1>
      <p>Use one of these public aliases with the Free AI API. Set <code>model</code> for a single choice, or pass up to four ordered IDs in <code>models</code>; the API tries explicit choices in order. A model may be temporarily unavailable or at capacity.</p>
      <ul className="free-ai-model-list">
        {FREE_AI_MODEL_CATALOG.map(model => <li key={model.id}>
          <code>{model.id}</code>
          <strong>{model.label}</strong>
          <p>{model.description}</p>
          <small>{model.random ? `Included in ${FREE_AI_RANDOM_MODEL}` : "Explicit selection only"}</small>
          <small>{model.vision ? "Image analysis supported" : "Text model"}</small>
        </li>)}
      </ul>
      <p className="free-ai-model-note">Set <code>model</code> to <code>{FREE_AI_RANDOM_MODEL}</code> or omit it to let the API choose an available model. These are public model aliases; availability, quotas, billing, and service terms can change.</p>
      <a className="free-ai-button" href={`${FREE_AI_PAGE_PATH}#api`}>Back to the API guide <span aria-hidden="true">↗</span></a>
    </section>
    <footer className="free-ai-footer"><a href="/home">Nish Productions</a><span>Public model IDs</span><LegalPolicyLinks /><a href="#top">Back to top ↑</a></footer>
  </main>;
}
