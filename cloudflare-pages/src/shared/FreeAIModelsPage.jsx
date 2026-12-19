import { usePageMeta } from "./usePageMeta.js";
import { FREE_AI_MODEL_IDS, FREE_AI_PAGE_PATH } from "./free-ai-models.js";
import { FREE_AI_MODELS_META } from "./free-ai-seo.js";
import "./free-ai.css";

export default function FreeAIModelsPage() {
  usePageMeta(FREE_AI_MODELS_META);

  return <main id="top" className="free-ai-page free-ai-models-page">
    <header className="free-ai-nav">
      <a className="free-ai-brand" href={FREE_AI_PAGE_PATH} aria-label="Free AI home"><span className="free-ai-mark">N</span><span>Nish AI <small>Model IDs</small></span></a>
      <a className="free-ai-nav-link" href={`${FREE_AI_PAGE_PATH}#api`}>Free AI API <span aria-hidden="true">↗</span></a>
    </header>
    <section className="free-ai-models-content" aria-labelledby="free-ai-models-heading">
      <span className="free-ai-kicker">MODEL DOCUMENTATION</span>
      <h1 id="free-ai-models-heading">Available model IDs</h1>
      <p>Use one of these IDs with the Free AI API. Only the IDs listed here are accepted; unlisted model names receive an invalid-model error. Availability can change.</p>
      <ul className="free-ai-model-list">
        {FREE_AI_MODEL_IDS.map(model => <li key={model}><code>{model}</code></li>)}
      </ul>
      <a className="free-ai-button" href={`${FREE_AI_PAGE_PATH}#api`}>Back to the API guide <span aria-hidden="true">↗</span></a>
    </section>
    <footer className="free-ai-footer"><a href="/home">Nish Productions</a><span>Model IDs only</span><a href="#top">Back to top ↑</a></footer>
  </main>;
}
