import { useMemo, useState } from "react";
import { NISH_DEVTOOLS, NISH_DEVTOOLS_CATEGORIES, NISH_DEVTOOL_BY_SLUG } from "./nish-devtools-catalog.js";
import { NISH_DEVTOOL_DOCUMENTS, getNishDevToolDocument, groupNishDevToolDocuments } from "./nish-devtools-documents.js";
import { getNishDevToolDocumentSeo } from "./nish-devtools-seo.js";
import { usePageMeta } from "./usePageMeta.js";
import "./nishdevtools.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const ROOT_PATH = "/nishdevtools";
const DOCUMENTS_PATH = `${ROOT_PATH}/tool-documents`;
const FILTERS = ["All", ...NISH_DEVTOOLS_CATEGORIES];

function documentHref(slug) {
  return slug ? `${DOCUMENTS_PATH}/${encodeURIComponent(slug)}` : DOCUMENTS_PATH;
}

function toolHref(slug) {
  return `${ROOT_PATH}/${encodeURIComponent(slug)}`;
}

function DocumentCard({ document }) {
  return <article className="nd-doc-card">
    <div className="nd-doc-card-meta"><span>Tool #{document.number}</span><span>{document.category}</span></div>
    <h3><a href={documentHref(document.slug)}>{document.title}</a></h3>
    <p>{document.description}</p>
    <div className="nd-doc-card-actions">
      <a className="nd-doc-link-primary" href={documentHref(document.slug)}>Open Tool Document <span aria-hidden="true">→</span></a>
      <a href={toolHref(document.slug)}>Open Tool</a>
    </div>
  </article>;
}

function DocumentLinkList({ heading, documents, emptyText }) {
  return <section className="nd-doc-related-section">
    <h2>{heading}</h2>
    {documents.length ? <div className="nd-doc-related-list">{documents.map(document => <a className="nd-doc-related-link" key={document.slug} href={documentHref(document.slug)}>
      <span>Tool #{document.number} · {document.category}</span><b>{document.title}</b><span aria-hidden="true">→</span>
    </a>)}</div> : <p className="nd-doc-muted">{emptyText}</p>}
  </section>;
}

export default function NishDevToolsDocumentsPage({ route = { slug: "" } }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const document = getNishDevToolDocument(route.slug);
  const tool = document ? NISH_DEVTOOL_BY_SLUG.get(document.slug) : null;
  const metadata = useMemo(() => ({ ...getNishDevToolDocumentSeo(document), siteName: "Nish DevTools" }), [document]);
  usePageMeta(metadata);

  const matchingDocuments = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return NISH_DEVTOOL_DOCUMENTS.filter(item => {
      if (category !== "All" && item.category !== category) return false;
      if (!needle) return true;
      const searchable = [item.title, item.slug, item.category, item.description, item.purpose, item.notes, ...item.features, ...item.useCases].join(" ").toLowerCase();
      return searchable.includes(needle);
    });
  }, [query, category]);
  const groups = useMemo(() => groupNishDevToolDocuments(matchingDocuments), [matchingDocuments]);

  if (route.slug && !document) return <div className="nish-devtools nd-documents-page">
    <main className="nd-main">
      <header className="nd-topbar nd-docs-topbar"><a className="nd-brand" href={ROOT_PATH}><span className="nd-brand-mark">N</span><b>Nish DevTools</b></a><a className="nd-docs-header-link" href={DOCUMENTS_PATH}>Tool Documents</a></header>
      <section className="nd-docs-not-found"><p className="nd-eyebrow">TOOL DOCUMENT NOT FOUND</p><h1>We couldn’t find that guide.</h1><p>The tool slug may be incorrect or the catalogue may have changed.</p><a className="nd-doc-link-primary" href={DOCUMENTS_PATH}>Browse all tool documents <span aria-hidden="true">→</span></a></section>
    </main>
  </div>;

  if (!document) return <div className="nish-devtools nd-documents-page">
    <main className="nd-main">
      <header className="nd-topbar nd-docs-topbar">
        <a className="nd-brand" href={ROOT_PATH}><span className="nd-brand-mark">N</span><b>Nish DevTools</b></a>
        <nav aria-label="Nish DevTools navigation"><a href={ROOT_PATH}>All {NISH_DEVTOOLS.length} tools</a><a href="/home">Nish Productions</a></nav>
      </header>
      <section className="nd-docs-hub">
        <div className="nd-docs-heading"><p className="nd-eyebrow">NISH DEVTOOLS · DOCUMENTATION</p><h1>Tool documents.<br /><em>Clear steps, right here.</em></h1><p>Search guides for all {NISH_DEVTOOL_DOCUMENTS.length} browser tools. Each document explains the purpose, features, steps, and practical use cases.</p></div>
        <label className="nd-directory-search nd-docs-search"><span aria-hidden="true">⌕</span><input aria-label={`Search ${NISH_DEVTOOL_DOCUMENTS.length} tool documents`} placeholder="Search by tool, category, feature, or task…" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <div className="nd-category-pills nd-docs-filters" role="group" aria-label="Filter tool documents by category">
          {FILTERS.map(filter => <button type="button" key={filter} className={category === filter ? "is-active" : ""} aria-pressed={category === filter} onClick={() => setCategory(filter)}>{filter}</button>)}
        </div>
        <div className="nd-directory-summary"><span>{matchingDocuments.length} of {NISH_DEVTOOL_DOCUMENTS.length} documents</span><span className="nd-browser-note"><i /> Guides for browser-local tools</span></div>
        {!matchingDocuments.length ? <div className="nd-doc-empty"><b>No matching tool documents</b><p>Try a shorter search or select a different category.</p><button type="button" onClick={() => { setQuery(""); setCategory("All"); }}>Clear filters</button></div> : groups.map(group => <section className="nd-doc-category" key={group.category}>
          <header><div><p className="nd-eyebrow">CATEGORY</p><h2>{group.category}</h2></div><span>{group.documents.length} {group.documents.length === 1 ? "document" : "documents"}</span></header>
          <div className="nd-doc-grid">{group.documents.map(item => <DocumentCard key={item.slug} document={item} />)}</div>
        </section>)}
      </section>
      <footer className="nd-footer"><span>Every guide links back to its browser tool.</span><LegalPolicyLinks /><a href={ROOT_PATH}>← Browse all tools</a></footer>
    </main>
  </div>;

  const resolveDocuments = slugs => slugs.map(slug => getNishDevToolDocument(slug)).filter(Boolean);
  const relatedDocuments = resolveDocuments(document.relatedSlugs);
  const adjacentDocuments = resolveDocuments(document.adjacentSlugs);
  return <div className="nish-devtools nd-documents-page">
    <main className="nd-main">
      <header className="nd-topbar nd-docs-topbar">
        <a className="nd-brand" href={ROOT_PATH}><span className="nd-brand-mark">N</span><b>Nish DevTools</b></a>
        <nav aria-label="Nish DevTools navigation"><a href={ROOT_PATH}>All {NISH_DEVTOOLS.length} tools</a><a href={DOCUMENTS_PATH}>Tool Documents</a></nav>
      </header>
      <article className="nd-document-detail">
        <nav className="nd-doc-breadcrumbs" aria-label="Breadcrumb"><a href={ROOT_PATH}>Nish DevTools</a><span aria-hidden="true">/</span><a href={DOCUMENTS_PATH}>Tool Documents</a><span aria-hidden="true">/</span><span>{document.title}</span></nav>
        <header className="nd-doc-detail-heading">
          <div className="nd-doc-card-meta"><span>Tool #{document.number} of {NISH_DEVTOOL_DOCUMENTS.length}</span><span>{document.category}</span></div>
          <h1>{document.title}</h1>
          <p>{document.description}</p>
          <div className="nd-doc-primary-links"><a className="nd-doc-open-tool" href={toolHref(document.slug)}>Open Tool <span aria-hidden="true">↗</span></a><a className="nd-doc-secondary-link" href={DOCUMENTS_PATH}>Browse all tool documents</a></div>
        </header>
        <div className="nd-doc-content-grid">
          <section className="nd-doc-content-card"><p className="nd-eyebrow">PURPOSE</p><h2>What this tool does</h2><p>{document.purpose}</p><p className="nd-doc-privacy-note">This tool runs in your browser and does not relay inputs through a Nish processing proxy. If you choose an external lookup or API action, the request goes directly to its destination, which may receive the URL or request data. Check this tool's guide before submitting sensitive information.</p></section>
          <section className="nd-doc-content-card"><p className="nd-eyebrow">FEATURES</p><h2>What you can do</h2><ul>{document.features.map((feature, index) => <li key={`${document.slug}-feature-${index}`}>{feature}</li>)}</ul></section>
          <section className="nd-doc-content-card nd-doc-steps-card"><p className="nd-eyebrow">HOW TO USE IT</p><h2>Step-by-step guide</h2><ol>{document.steps.map((step, index) => <li key={`${document.slug}-step-${index}`}><span>Step {index + 1}</span><p>{step}</p></li>)}</ol></section>
          <section className="nd-doc-content-card"><p className="nd-eyebrow">USE CASES</p><h2>When it’s useful</h2><ul>{document.useCases.map((useCase, index) => <li key={`${document.slug}-use-${index}`}>{useCase}</li>)}</ul></section>
          <section className="nd-doc-content-card nd-doc-guidance-card"><p className="nd-eyebrow">INPUT & OUTPUT</p><h2>Before you start</h2><h3>Input</h3><p>{document.inputGuidance}</p><h3>Result</h3><p>{document.outputGuidance}</p></section>
          <section className="nd-doc-content-card nd-doc-tip-card"><p className="nd-eyebrow">PRACTICAL TIP</p><h2>Keep in mind</h2><p>{document.notes}</p><p className="nd-doc-muted">Output formats may depend on the selected controls and the browser’s supported features.</p></section>
        </div>
        <div className="nd-doc-related-grid">
          <DocumentLinkList heading="Related tool documents" documents={relatedDocuments} emptyText="No other tools share this category yet." />
          <DocumentLinkList heading="Adjacent documents" documents={adjacentDocuments} emptyText="This guide is at the edge of the catalogue." />
        </div>
        <section className="nd-doc-final-cta"><div><p className="nd-eyebrow">READY TO TRY IT?</p><h2>{tool?.title || document.title}</h2><p>Open the tool to work with your own input in the browser.</p></div><a className="nd-doc-open-tool" href={toolHref(document.slug)}>Open Tool <span aria-hidden="true">↗</span></a></section>
      </article>
      <footer className="nd-footer"><span>Tool #{document.number} · {document.category}</span><LegalPolicyLinks /><a href={DOCUMENTS_PATH}>← All tool documents</a></footer>
    </main>
  </div>;
}
