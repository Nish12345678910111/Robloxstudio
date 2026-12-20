import { useMemo, useState } from "react";
import GuidedTour from "./GuidedTour.jsx";
import { usePageMeta } from "./usePageMeta.js";
import { getProductionsDirectorySeo, DIRECTORY_ITEMS } from "./productionsDirectoryData.js";
import { HOME_PRODUCTIONS_PATH, PRODUCTION_CATEGORIES } from "./productionsRegistry.ts";
import "./production-workspaces.css";

export default function ProductionsDirectoryPage() {
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const metadata = useMemo(getProductionsDirectorySeo, []);
  usePageMeta(metadata);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return DIRECTORY_ITEMS.filter(item => (category === "All" || item.category === category) && (!term || `${item.name} ${item.description} ${item.category} ${item.count}`.toLowerCase().includes(term)));
  }, [category, search]);
  const tour = [
    { title: "Browse every production", body: "This directory brings existing apps and the seven new client-side suites into one place.", selector: ".production-directory-hero" },
    { title: "Search or filter", body: "Type a task or pick one of the category pills. Results update locally as you type.", selector: ".production-directory-controls" },
    { title: "Launch a suite", body: "Choose a card to open its suite hub, then pick a specific tool from that suite.", selector: ".production-directory-grid" },
  ];
  return <div className="production-page production-directory-page">
    <header className="production-topbar"><a className="production-brand" href="/home"><span>n</span><b>Nish Productions</b></a><nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i><span>All Productions</span></nav><a className="production-home-link" href="/nishdiscordtools">Explore Discord Tools ↗</a><GuidedTour tourId="productions-directory" steps={tour} /></header>
    <main className="production-main">
      <section className="production-directory-hero"><p className="production-eyebrow">NISH PRODUCTIONS · SUITE DIRECTORY</p><h1>Everything you can make.<br /><em>One launchpad.</em></h1><p>Pick a category, search for what you need, and open a focused workspace. Browser tools work on your device without a Nish API, proxy, or database.</p><div className="production-proof-pills"><span>{DIRECTORY_ITEMS.length} suites &amp; apps</span><span>100% browser tools available</span><span>One-click launch</span></div></section>
      <section className="production-directory-controls" aria-label="Filter productions"><label className="production-search"><span aria-hidden="true">⌕</span><input type="search" aria-label="Search all productions" placeholder="Search Roblox, captions, JSON, security… (Ctrl+K)" value={search} onChange={event => setSearch(event.target.value)} /></label><div className="production-filter-pills" role="group" aria-label="Filter by category">{PRODUCTION_CATEGORIES.map(item => <button type="button" key={item} className={category === item ? "is-active" : ""} aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>)}</div><p className="production-count">Showing <b>{visible.length}</b> of {DIRECTORY_ITEMS.length} productions and suites</p></section>
      <div className="production-directory-grid">{visible.map(item => <article className="production-card" key={item.name}><div className="production-card-top"><span className="production-card-icon">{item.icon}</span><span className="production-card-badge">{item.badge}</span></div><p className="production-card-category">{item.category}</p><h2>{item.name}</h2><p className="production-card-description">{item.description}</p><div className="production-card-bottom"><span className="production-tool-count">{item.count}</span><a className="production-launch" href={item.href}>Launch <b aria-hidden="true">↗</b></a></div></article>)}</div>
      {!visible.length && <p className="production-empty">No productions match that search. Try a shorter phrase.</p>}
      <section className="production-directory-note"><b>Made for quick starts</b><p>Each suite has its own focused hub, plain-English guides, and replayable walkthrough. Use <kbd>Ctrl</kbd> or <kbd>⌘</kbd> + <kbd>K</kbd> anywhere to search the whole site.</p></section>
    </main>
    <footer className="production-footer"><a href="/home">← Nish Productions</a><span>Client-side tools stay in the browser</span><a href="/privacy">Privacy</a></footer>
  </div>;
}
