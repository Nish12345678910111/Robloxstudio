import { useEffect, useMemo, useState } from "react";
import { BROWSER_TOOL_ROUTES } from "./browser-tools-catalog.js";
import "./browser-tools.css";

const BATCH_SIZE = 12;

function cloudflareHref(path, deployment) {
  return deployment === "vercel" ? `https://nishproductions.pages.dev${path}` : path;
}

export default function BrowserToolsCatalog({ deployment = "cloudflare", standalone = false }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All tools");
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);
  const categories = useMemo(() => ["All tools", ...new Set(BROWSER_TOOL_ROUTES.map(item => item.category))], []);
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return BROWSER_TOOL_ROUTES.filter(item => {
      if (category !== "All tools" && item.category !== category) return false;
      if (!query) return true;
      return [item.title, item.description, item.path, ...item.keywords].join(" ").toLocaleLowerCase().includes(query);
    });
  }, [category, search]);
  const visible = filtered.slice(0, visibleCount);
  const progress = filtered.length ? Math.round(visible.length / filtered.length * 100) : 0;

  useEffect(() => setVisibleCount(BATCH_SIZE), [search, category]);

  return <section className={`browser-tools-catalog${standalone ? " is-standalone" : ""}`} id={standalone ? "browser-tools-directory" : "browser-tools"} aria-labelledby="browser-tools-heading">
    <div className="browser-tools-catalog-heading">
      <div>
        <p className="browser-tools-eyebrow">NISH · BROWSER TOOLS</p>
        <h2 id="browser-tools-heading">Small tools.<br /><em>Right in your browser.</em></h2>
        <p>Find focused utilities for Discord, developer workflows, Roblox creators, media, and everyday tasks. Most processing runs in your browser. Some tools send direct requests to a service you choose or load public remote media; review each tool's data-flow notes before use.</p>
      </div>
      <div className="browser-tools-trust" aria-label="Privacy badges"><span>Browser-based utilities</span><span>No Nish processing proxy</span><span>External actions are tool-specific</span></div>
    </div>
    <label className="browser-tools-search"><span aria-hidden="true">⌕</span><input type="search" aria-label="Search browser tools" placeholder="Search by tool or task…" value={search} onChange={event => setSearch(event.target.value)} /></label>
    <div className="browser-tools-filters" role="group" aria-label="Filter browser tools by category">
      {categories.map(item => <button type="button" key={item} aria-pressed={category === item} className={category === item ? "is-active" : ""} onClick={() => setCategory(item)}>{item}</button>)}
    </div>
    <div className="browser-tools-progress-row"><span>{filtered.length ? `Showing ${visible.length} of ${filtered.length} tools` : "No tools found"}</span><span>{progress}%</span></div>
    <div className="browser-tools-progress" role="progressbar" aria-label="Catalog reveal progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><i style={{ width: `${progress}%` }} /></div>
    <div className="browser-tools-grid">
      {visible.map(item => <article className="browser-tools-card" key={item.path}>
        <div className="browser-tools-card-top"><span className="browser-tools-icon" aria-hidden="true">{item.icon}</span><span className="browser-tools-category">{item.category}</span></div>
        <h3><a href={cloudflareHref(item.path, deployment)}>{item.title}</a></h3>
        <p>{item.description}</p>
        <div className="browser-tools-card-footer"><span>Browser processing · see data notes</span><a href={cloudflareHref(item.path, deployment)} aria-label={`Open ${item.title}`}>Open tool <b aria-hidden="true">↗</b></a></div>
      </article>)}
    </div>
    {filtered.length === 0 && <p className="browser-tools-empty">Nothing matches that search. Try a shorter phrase or choose All tools.</p>}
    {visible.length < filtered.length && <button type="button" className="browser-tools-more" onClick={() => setVisibleCount(count => Math.min(filtered.length, count + BATCH_SIZE))}>Show {Math.min(BATCH_SIZE, filtered.length - visible.length)} more tools <span>({visible.length}/{filtered.length})</span></button>}
    {standalone && <p className="browser-tools-directory-note">Each route has a dedicated, searchable tool page with a short usage guide. Optional third-party requests are made directly from your browser only when you start them.</p>}
  </section>;
}
