import { lazy, Suspense, useMemo, useState } from "react";
import GuidedTour from "./GuidedTour.jsx";
import { usePageMeta } from "./usePageMeta.js";
import { getProductionPath, getProductionSeo, PRODUCTIONS_BY_SLUG } from "./productionsRegistry.ts";
import ProductionToolWorkspace from "./ProductionToolWorkspace.jsx";
import ProductionLiveCount from "./ProductionLiveCount.jsx";
import "./production-workspaces.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const Nish1ProductionToolWorkspace = lazy(() => import("./Nish1ProductionToolWorkspace.jsx"));

function ProductionSuiteHub({ suite, presence }) {
  const [search, setSearch] = useState("");
  const tools = useMemo(() => suite.tools.filter(tool => `${tool.title} ${tool.description} ${tool.keywords.join(" ")}`.toLowerCase().includes(search.trim().toLowerCase())), [suite, search]);
  const headingPrefix = suite.title.replace(`Nish ${suite.shortTitle}`, "").trim() || "Nish";
  const tour = [
    { title: `Welcome to ${suite.shortTitle}`, body: suite.description, selector: ".production-suite-hero" },
    { title: "Find a tool", body: "Search the suite by name or task. Results are filtered in this browser.", selector: ".production-suite-search" },
    { title: "Open a focused workspace", body: "Every tool has a dedicated route, a sample input, browser-local output, a step-by-step guide, and FAQs.", selector: ".production-suite-grid" },
  ];
  return <>
    <header className="production-topbar"><a className="production-brand" href="/home"><span>n</span><b>Nish Productions</b></a><nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i><a href="/home/productions">Productions</a><i>/</i><span>{suite.shortTitle}</span></nav><a className="production-home-link" href="/home/productions">All Productions ↗</a><GuidedTour tourId={`production-suite-${suite.slug}`} steps={tour} subject="this production suite" label="Suite tour" /></header>
    <main className="production-main">
      <section className="production-suite-hero"><p className="production-eyebrow">{suite.category.toUpperCase()} · {suite.tools.length} BROWSER TOOLS</p><h1>{headingPrefix}<br /><em>{suite.shortTitle}</em></h1><p>{suite.description}</p><div className="production-proof-pills"><span>No Nish API</span><span>No database</span><span>Works in your browser</span><ProductionLiveCount suite={suite} presence={presence} /></div><span className="production-suite-mark" aria-hidden="true">{suite.icon}</span></section>
      <section className="production-suite-search"><label className="production-search"><span aria-hidden="true">⌕</span><input type="search" placeholder={`Search ${suite.shortTitle} tools…`} aria-label={`Search ${suite.shortTitle} tools`} value={search} onChange={event => setSearch(event.target.value)} /></label><p className="production-count">{tools.length} of {suite.tools.length} tools</p></section>
      <div className="production-suite-grid">{tools.map((tool, index) => <article className="production-card" key={tool.slug}><div className="production-card-top"><span className="production-card-icon">{String(index + 1).padStart(2, "0")}</span><span className="production-card-badge">LOCAL</span></div><p className="production-card-category">{suite.shortTitle} · TOOL {String(index + 1).padStart(2, "0")}</p><h2>{tool.title}</h2><p className="production-card-description">{tool.description}</p><div className="production-card-bottom"><span className="production-tool-count">Client-side</span><a className="production-launch" href={getProductionPath(suite.slug, tool.slug)}>Open tool <b aria-hidden="true">↗</b></a></div></article>)}</div>
      {!tools.length && <p className="production-empty">No tools match that search.</p>}
      <section className="production-privacy-note"><b>Privacy by design</b><p>Inputs and selected files stay in this browser tab. Any direct external media preview is a browser request to its public source; this suite does not use a Nish backend proxy.</p></section>
    </main>
    <footer className="production-footer"><a href="/home/productions">← All Productions</a><span>{suite.tools.length} client-side tools</span><LegalPolicyLinks /></footer>
  </>;
}

export default function ProductionSuitePage({ suiteSlug, toolSlug = "", presence = null }) {
  const suite = PRODUCTIONS_BY_SLUG.get(suiteSlug) || null;
  const tool = suite?.tools.find(item => item.slug === toolSlug) || null;
  const metadata = useMemo(() => getProductionSeo(suiteSlug, toolSlug), [suiteSlug, toolSlug]);
  usePageMeta(metadata);
  if (!suite) return <main className="production-not-found"><h1>Production not found</h1><p>That suite is not in the browser-only production registry.</p><a href="/home/productions">Browse all productions</a></main>;
  return <div className={`production-page${tool?.experience ? " nish1-production-page" : ""}`}>
    {tool?.experience
      ? <Suspense fallback={<div className="production-loading" role="status">Loading {tool.shortTitle}…</div>}><Nish1ProductionToolWorkspace suite={suite} tool={tool} presence={presence} /></Suspense>
      : tool ? <ProductionToolWorkspace suite={suite} tool={tool} metadata={metadata} presence={presence} /> : <ProductionSuiteHub suite={suite} presence={presence} />}
  </div>;
}
