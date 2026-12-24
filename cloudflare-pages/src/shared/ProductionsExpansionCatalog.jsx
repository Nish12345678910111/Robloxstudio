import { useEffect, useMemo, useState } from "react";
import { PRODUCTIONS_MORE_CATALOG_ITEMS, PRODUCTIONS_MORE_CATEGORIES, getProductionsMoreSeo } from "./productionsExpansionCatalog.js";
import { usePageMeta } from "./usePageMeta.js";
import "./production-workspaces.css";
import "./productions-expansion.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const BATCH_SIZE = 18;
const SORT_OPTIONS = Object.freeze([
  ["az", "A–Z"],
  ["newest", "Newest"],
  ["category", "Category"],
]);
const HUB_METADATA = getProductionsMoreSeo(PRODUCTIONS_MORE_HUB_PATH);

function compareTitles(left, right) {
  return left.title.localeCompare(right.title, undefined, { sensitivity: "base", numeric: true });
}

export default function ProductionsExpansionCatalog() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [sort, setSort] = useState("az");
  const [visibleCount, setVisibleCount] = useState(0);
  const [progress, setProgress] = useState(0);
  usePageMeta(HUB_METADATA);

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const results = PRODUCTIONS_MORE_CATALOG_ITEMS.filter(item => {
      if (category !== "All" && item.category !== category) return false;
      if (!query) return true;
      return [item.title, item.description, item.path, item.category, item.kind, ...item.keywords]
        .join(" ").toLocaleLowerCase().includes(query);
    });
    if (sort === "newest") return results.sort((left, right) => right.newestRank - left.newestRank || compareTitles(left, right));
    if (sort === "category") return results.sort((left, right) => left.category.localeCompare(right.category) || compareTitles(left, right));
    return results.sort(compareTitles);
  }, [category, search, sort]);

  useEffect(() => {
    let loaded = 0;
    let frame = 0;
    setVisibleCount(0);
    setProgress(filtered.length ? 0 : 100);
    if (!filtered.length) return undefined;

    const loadBatch = () => {
      frame = window.requestAnimationFrame(() => {
        loaded = Math.min(filtered.length, loaded + BATCH_SIZE);
        setVisibleCount(loaded);
        setProgress(Math.min(100, Math.round(loaded / filtered.length * 100)));
        if (loaded < filtered.length) loadBatch();
      });
    };
    loadBatch();
    return () => window.cancelAnimationFrame(frame);
  }, [filtered]);

  const visible = filtered.slice(0, visibleCount);
  const isLoading = visibleCount < filtered.length;

  return <div className="production-page productions-expansion-page">
    <header className="production-topbar">
      <a className="production-brand" href="/home"><span aria-hidden="true">n</span><b>Nish Productions</b></a>
      <nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i><a href="/home/productions">Productions</a><i>/</i><span>More Productions</span></nav>
      <a className="production-home-link" href="/home/productions">All Productions ↗</a>
    </header>

    <main className="production-main productions-expansion-main">
      <section className="production-directory-hero" aria-labelledby="more-productions-heading">
        <p className="production-eyebrow">NISH · TOOL CATALOG</p>
        <h1 id="more-productions-heading">More Productions.<br /><em>Built for focused work.</em></h1>
        <p>Explore existing suites and new browser utilities. Most tools process text and files locally; some optional features send direct requests to a service you choose, load remote media, or hand a prompt to Nish AI Chat when you select that action. Each workspace explains its data flow before use.</p>
        <div className="production-proof-pills"><span>Local and connected workflows</span><span>Direct requests where selected</span><span>Tool-specific data notes</span></div>
      </section>

      <section className="production-directory-controls" aria-label="Search and filter productions">
        <label className="production-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search tools, suites, or tasks…" aria-label="Search More Productions" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <div className="productions-expansion-control-row">
          <div className="production-filter-pills" role="group" aria-label="Filter by category">
            {PRODUCTIONS_MORE_CATEGORIES.map(item => <button type="button" key={item} aria-pressed={category === item} className={category === item ? "is-active" : ""} onClick={() => setCategory(item)}>{item}</button>)}
          </div>
          <label className="productions-expansion-sort">Sort
            <select value={sort} onChange={event => setSort(event.target.value)} aria-label="Sort productions">
              {SORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        <div className="productions-expansion-progress-row" aria-live="polite"><span>{filtered.length ? `${isLoading ? "Loading" : "Showing"} ${visible.length} of ${filtered.length} results` : "No matching productions"}</span><span>{progress}%</span></div>
        <div className="productions-expansion-progress" role="progressbar" aria-label="Catalog loading progress" aria-busy={isLoading} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><i style={{ width: `${progress}%` }} /></div>
      </section>

      <section className="production-directory-grid" aria-label="Production catalog">
        {visible.map(item => <article className="production-card" key={item.key}>
          <div className="production-card-top"><span className="production-card-icon" aria-hidden="true">{item.icon}</span><span className={`production-card-badge${item.isNew ? " is-new" : ""}`}>{item.isNew ? "NEW" : "BROWSER UI"}</span></div>
          <p className="production-card-category">{item.category} · {item.kind}</p>
          <h2>{item.title}</h2>
          <p className="production-card-description">{item.description}</p>
          <div className="production-card-bottom"><span className="production-tool-count">{item.isNew ? "New · browser-only" : "Existing production"}</span><a className="production-launch" href={item.path}>Open {item.kind === "Production suite" ? "suite" : "tool"} <b aria-hidden="true">↗</b></a></div>
        </article>)}
      </section>
      {!filtered.length && <p className="production-empty">Nothing matches that search. Try a shorter phrase or choose All.</p>}

      <section className="production-howto productions-expansion-howto" aria-labelledby="more-productions-howto">
        <p className="production-eyebrow">QUICK START</p><h2 id="more-productions-howto">How to use this directory</h2>
        <ol>{HUB_METADATA.guide.map(step => <li key={step}>{step}</li>)}</ol>
        <h3>Frequently asked questions</h3>
        <div className="production-faq-grid">{HUB_METADATA.faqs.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
      </section>
    </main>
    <footer className="production-footer">
      <nav className="productions-expansion-hub-links" aria-label="Production hubs">
        <a href="/home">Nish Productions</a>
        <a href="/home/productions">All Productions</a>
        <a href="/nishdevtools">Nish DevTools</a>
        <a href="/nishdiscordtools">Nish Discord Tools</a>
      </nav>
      <span>{PRODUCTIONS_MORE_CATALOG_ITEMS.length} searchable suites and tools</span>
      <LegalPolicyLinks />
    </footer>
  </div>;
}
