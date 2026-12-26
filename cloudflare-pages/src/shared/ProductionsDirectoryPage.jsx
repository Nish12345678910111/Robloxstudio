import { useEffect, useMemo, useRef, useState } from "react";
import { usePageMeta } from "./usePageMeta.js";
import { getProductionsDirectorySeo, DIRECTORY_ITEMS } from "./productionsDirectoryData.js";
import { HOME_PRODUCTIONS_PATH, PRODUCTION_CATEGORIES } from "./productionsRegistry.ts";
import "./production-workspaces.css";
import "./productions-directory.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";
import ClientIssuePanel from "./ClientIssuePanel.jsx";

export default function ProductionsDirectoryPage() {
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [selectionOpen, setSelectionOpen] = useState(false);
  const [activeSelection, setActiveSelection] = useState(-1);
  const selectionBarRef = useRef(null);
  const metadata = useMemo(getProductionsDirectorySeo, []);
  usePageMeta(metadata);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return DIRECTORY_ITEMS.filter(item => (category === "All" || item.category === category) && (!term || `${item.name} ${item.shortName} ${item.description} ${item.category} ${item.count} ${item.badge} ${item.searchTerms || ""}`.toLowerCase().includes(term)));
  }, [category, search]);
  useEffect(() => {
    const closeOnOutsidePointer = event => {
      if (!selectionBarRef.current?.contains(event.target)) {
        setSelectionOpen(false);
        setActiveSelection(-1);
      }
    };
    window.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => window.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, []);

  function handleSelectionKeyDown(event) {
    if (event.key === "Escape") {
      setSelectionOpen(false);
      setActiveSelection(-1);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setSelectionOpen(true);
      if (!visible.length) return;
      setActiveSelection(current => event.key === "ArrowDown"
        ? (current + 1) % visible.length
        : (current <= 0 ? visible.length - 1 : current - 1));
      return;
    }
    if (event.key === "Enter" && selectionOpen && visible[activeSelection]) {
      event.preventDefault();
      window.location.assign(visible[activeSelection].href);
    }
  }

  return <div className="production-page production-directory-page">
    <header className="production-topbar"><a className="production-brand" href="/home"><span>n</span><b>Nish Productions</b></a><nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i><span>All Productions</span></nav><a className="production-home-link production-more-link" href="/home/productions/more/all" aria-label="Explore More Productions">More Productions <b aria-hidden="true">↗</b></a></header>
    <main className="production-main">
      <section className="production-directory-hero"><p className="production-eyebrow">NISH PRODUCTIONS · SUITE DIRECTORY</p><h1>Everything you can make.<br /><em>One launchpad.</em></h1><p>Pick a category, search for what you need, and open a focused workspace. This directory includes browser utilities and account-backed Nish apps. Some tools process inputs locally; others can send direct requests to a destination you choose or load remote media. Check each product's data-flow notes before entering sensitive information.</p><div className="production-proof-pills"><span>{DIRECTORY_ITEMS.length} suites &amp; apps</span><span>Browser &amp; connected workflows</span><span>Tool-specific data notes</span></div></section>
      <ClientIssuePanel />
      <section className="production-directory-controls" aria-label="Filter productions">
        <div className="production-selection-bar" ref={selectionBarRef}>
          <label className="production-search" htmlFor="production-picker"><span aria-hidden="true">⌕</span><input
            id="production-picker"
            type="search"
            role="combobox"
            aria-label="Search and select a production"
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-controls="production-picker-results"
            aria-expanded={selectionOpen}
            aria-activedescendant={activeSelection >= 0 ? `production-choice-${activeSelection}` : undefined}
            placeholder="Search or select any production: PDF, Roblox, AI…"
            value={search}
            onFocus={() => setSelectionOpen(true)}
            onChange={event => { setSearch(event.target.value); setActiveSelection(-1); setSelectionOpen(true); }}
            onKeyDown={handleSelectionKeyDown}
          /></label>
          {selectionOpen && <div className="production-selection-results" id="production-picker-results" role="listbox" aria-label="Production search results">
            {visible.length ? visible.map((item, index) => <a
              className={`production-selection-option${activeSelection === index ? " is-active" : ""}`}
              id={`production-choice-${index}`}
              key={item.href}
              role="option"
              aria-selected={activeSelection === index}
              aria-posinset={index + 1}
              aria-setsize={visible.length}
              href={item.href}
              onMouseEnter={() => setActiveSelection(index)}
            ><span className="production-selection-option-icon" aria-hidden="true">{item.icon}</span><span className="production-selection-option-copy"><b>{item.name}</b><small>{item.category} · {item.count}</small></span><span className="production-selection-option-arrow" aria-hidden="true">↗</span></a>)
              : <p className="production-selection-empty" role="status">No productions match. Try a tool name, category, or keyword.</p>}
            {visible.length > 0 && <p className="production-selection-hint">{visible.length} match{visible.length === 1 ? "" : "es"} · Use ↑ ↓ and Enter to select</p>}
          </div>}
        </div>
        <div className="production-filter-pills" role="group" aria-label="Filter by category">{PRODUCTION_CATEGORIES.map(item => <button type="button" key={item} className={category === item ? "is-active" : ""} aria-pressed={category === item} onClick={() => { setCategory(item); setActiveSelection(-1); }}>{item}</button>)}</div>
        <p className="production-count">Showing <b>{visible.length}</b> of {DIRECTORY_ITEMS.length} productions and suites</p>
      </section>
      <div className="production-directory-grid">{visible.map(item => <article className="production-card" key={item.name}><div className="production-card-top"><span className="production-card-icon">{item.icon}</span><span className={`production-card-badge${item.locked ? " is-locked" : ""}`}>{item.badge}</span></div><p className="production-card-category">{item.category}</p><h2>{item.name}</h2><p className="production-card-description">{item.description}</p><div className="production-card-bottom"><span className="production-tool-count">{item.count}</span><a className={`production-launch${item.locked ? " is-locked" : ""}`} href={item.href} aria-label={item.locked ? `Open ${item.shortName}; administrator access required` : `Launch ${item.shortName}`}>{item.locked ? "Locked" : "Launch"} <b aria-hidden="true">↗</b></a></div></article>)}</div>
      {!visible.length && <p className="production-empty">No productions match that search. Try a shorter phrase.</p>}
      <section className="production-directory-note"><b>Start with a suite</b><p>Open a suite to find a focused workspace, clear instructions, helpful examples, and answers to common questions. Use <kbd>Ctrl</kbd> or <kbd>⌘</kbd> + <kbd>K</kbd> anywhere to search the whole site.</p></section>
    </main>
    <footer className="production-footer"><a href="/home">← Nish Productions</a><span>Browser tools, account-backed apps, and direct connections are labeled by product</span><LegalPolicyLinks /></footer>
  </div>;
}
