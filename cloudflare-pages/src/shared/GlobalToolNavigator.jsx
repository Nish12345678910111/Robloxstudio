import { useEffect, useMemo, useRef, useState } from "react";
import { NISH_DEVTOOLS } from "./nish-devtools-catalog.js";
import { NISH_DEVTOOL_DOCUMENTS } from "./nish-devtools-documents.js";
import { getNishDiscordToolPath, NISH_DISCORD_TOOLS, NISH_DISCORD_TOOLS_ROOT } from "./nish-discord-tools-seo.js";
import { getProductionPath, HOME_PRODUCTIONS_PATH, PRODUCTION_SUITES } from "./productionsRegistry.ts";
import "./global-tool-navigator.css";

const FAVORITES_KEY = "nish.global-tool-favorites.v1";
const QUICK_LINKS = [
  { title: "Home", href: "/home", category: "Nish Productions", description: "Return to the Nish Productions homepage." },
  { title: "All Productions", href: HOME_PRODUCTIONS_PATH, category: "Nish Productions", description: "Search and filter every production, app, and suite." },
  { title: "Nish AI Chat", href: "/nishaichat", category: "Nish Productions", description: "Open Nish AI Chat." },
  { title: "Nish PDF Studio", href: "/nishaichat/pdf-studio", category: "Nish Productions", description: "Open the PDF workspace." },
  { title: "Nish Text Share", href: "/nish1/text-share/", category: "Nish Productions", description: "Create, manage, and share text links with optional passwords and automatic expiry." },
  { title: "Nish Chat", href: "/chat", category: "Nish Productions", description: "Open community chat." },
  { title: "Nish DevTools", href: "/nishdevtools", category: "DevTools", description: "Browse the complete browser utilities library." },
  { title: "Nish DevTools guides", href: "/nishdevtools/tool-documents", category: "DevTools", description: "Search tool guides and usage notes." },
  { title: "Nish Discord Tools", href: NISH_DISCORD_TOOLS_ROOT, category: "Discord", description: "Open the Discord tools hub." },
];

function makeGlobalToolItems() {
  const items = [
    ...QUICK_LINKS,
    ...PRODUCTION_SUITES.flatMap(suite => [
      { title: suite.title, href: getProductionPath(suite.slug), category: suite.shortTitle, description: suite.description, keywords: suite.tools.map(tool => tool.title).join(" ") },
      ...suite.tools.map(tool => ({ title: tool.title, href: getProductionPath(suite.slug, tool.slug), category: suite.shortTitle, description: tool.description, keywords: tool.keywords.join(" ") })),
    ]),
    ...NISH_DISCORD_TOOLS.map(tool => ({ title: tool.title, href: getNishDiscordToolPath(tool.slug), category: `Discord · ${tool.category}`, description: tool.description, keywords: `${tool.shortTitle} ${tool.slug}` })),
    ...NISH_DEVTOOLS.map(tool => ({ title: tool.title, href: `/nishdevtools/${encodeURIComponent(tool.slug)}`, category: `DevTools · ${tool.category}`, description: tool.description, keywords: tool.slug })),
    ...NISH_DEVTOOL_DOCUMENTS.map(document => ({ title: `${document.title} guide`, href: `/nishdevtools/tool-documents/${encodeURIComponent(document.slug)}`, category: "DevTools · Guides", description: document.description, keywords: document.slug })),
  ];
  const seen = new Set();
  return Object.freeze(items.filter(item => item.href && !seen.has(item.href) && seen.add(item.href)).map(item => Object.freeze(item)));
}

const GLOBAL_TOOL_ITEMS = makeGlobalToolItems();
const TOOL_BY_PATH = new Map(GLOBAL_TOOL_ITEMS.map(item => [item.href.replace(/\/+$/, "") || "/", item]));

function readFavorites() {
  try {
    const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) || "[]");
    if (!Array.isArray(saved)) return [];
    const known = new Set(GLOBAL_TOOL_ITEMS.map(item => item.href));
    return [...new Set(saved.filter(path => typeof path === "string" && known.has(path)))].slice(0, 200);
  } catch { return []; }
}

function itemMatches(item, query) {
  const haystack = `${item.title} ${item.category} ${item.description} ${item.keywords || ""} ${item.href}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every(token => haystack.includes(token));
}

export default function GlobalToolNavigator() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [favorites, setFavorites] = useState(readFavorites);
  const [path, setPath] = useState(() => `${window.location.pathname || "/"}`.replace(/\/+$/, "") || "/");
  const inputRef = useRef(null);
  const openButtonRef = useRef(null);
  const currentItem = TOOL_BY_PATH.get(path);
  const isFavorite = currentItem ? favorites.includes(currentItem.href) : false;
  const favoriteItems = favorites.map(href => TOOL_BY_PATH.get(href)).filter(Boolean);
  const results = useMemo(() => {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return GLOBAL_TOOL_ITEMS.slice(0, 24);
    return GLOBAL_TOOL_ITEMS.filter(item => itemMatches(item, normalizedQuery)).slice(0, 60);
  }, [query]);

  useEffect(() => {
    try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites)); } catch {}
  }, [favorites]);

  useEffect(() => {
    const syncPath = () => setPath(`${window.location.pathname || "/"}`.replace(/\/+$/, "") || "/");
    window.addEventListener("popstate", syncPath);
    window.addEventListener("hashchange", syncPath);
    const onKeyDown = event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setFavoritesOpen(false);
        setPaletteOpen(true);
        setQuery("");
        setSelectedIndex(0);
      } else if (event.key === "Escape") {
        if (paletteOpen || favoritesOpen) {
          setPaletteOpen(false);
          setFavoritesOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("popstate", syncPath);
      window.removeEventListener("hashchange", syncPath);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [paletteOpen, favoritesOpen]);

  useEffect(() => {
    if (paletteOpen) inputRef.current?.focus();
    else if (!favoritesOpen) openButtonRef.current?.focus({ preventScroll: true });
  }, [paletteOpen, favoritesOpen]);

  useEffect(() => setSelectedIndex(0), [query]);

  function openPalette() {
    setFavoritesOpen(false);
    setPaletteOpen(true);
    setQuery("");
    setSelectedIndex(0);
  }

  function openFavorites() {
    setPaletteOpen(false);
    setFavoritesOpen(true);
  }

  function toggleCurrentFavorite() {
    if (!currentItem) return;
    setFavorites(current => current.includes(currentItem.href)
      ? current.filter(href => href !== currentItem.href)
      : [...current, currentItem.href].slice(-200));
  }

  function removeFavorite(href) {
    setFavorites(current => current.filter(value => value !== href));
  }

  function handlePaletteKeyDown(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex(index => Math.min(results.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex(index => Math.max(0, index - 1));
    } else if (event.key === "Enter" && results[selectedIndex]) {
      event.preventDefault();
      window.location.assign(results[selectedIndex].href);
    }
  }

  if (/^\/nish1\/nishonlinegames(?:\/|$)/.test(path)) return null;

  return <>
    <div className="nish-global-tools" aria-label="Global tool navigation">
      <button ref={openButtonRef} type="button" className="nish-global-command-trigger" onClick={openPalette} aria-label="Search all tools and pages"><span aria-hidden="true">⌕</span><b>Search tools</b><kbd>Ctrl / ⌘ K</kbd></button>
      <button type="button" className="nish-global-favorites-trigger" onClick={openFavorites} aria-label={`Open favorites${favorites.length ? `, ${favorites.length} saved` : ""}`}><span aria-hidden="true">★</span><b>Favorites</b><i>{favorites.length}</i></button>
      {currentItem && <button type="button" className={`nish-global-star-trigger${isFavorite ? " is-saved" : ""}`} onClick={toggleCurrentFavorite} aria-label={isFavorite ? `Remove ${currentItem.title} from favorites` : `Add ${currentItem.title} to favorites`} title={isFavorite ? "Remove from favorites" : "Add to favorites"}>{isFavorite ? "★" : "☆"}</button>}
    </div>

    {paletteOpen && <div className="nish-global-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setPaletteOpen(false); }}>
      <section className="nish-global-palette" role="dialog" aria-modal="true" aria-labelledby="nish-global-palette-title">
        <h2 id="nish-global-palette-title" className="nish-global-sr-only">Search Nish tools and pages</h2>
        <label className="nish-global-search"><span aria-hidden="true">⌕</span><input ref={inputRef} type="search" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={handlePaletteKeyDown} placeholder="Search tools, suites, and guides…" autoComplete="off" /><kbd>ESC</kbd></label>
        <div className="nish-global-results-label">{query ? `${results.length} matching results` : "Popular destinations · start typing to search"}</div>
        <div className="nish-global-results" role="listbox" aria-label="Search results">
          {results.map((item, index) => <a key={item.href} href={item.href} role="option" aria-selected={selectedIndex === index} className={`nish-global-result${selectedIndex === index ? " is-selected" : ""}`} onMouseEnter={() => setSelectedIndex(index)}>
            <span className="nish-global-result-icon" aria-hidden="true">{item.category.startsWith("DevTools") ? "⌘" : item.category.startsWith("Discord") ? "◈" : item.category === "Nish Productions" ? "✦" : "◉"}</span><span className="nish-global-result-copy"><b>{item.title}</b><small>{item.category} · {item.description}</small></span><span className="nish-global-result-enter" aria-hidden="true">↵</span>
          </a>)}
          {!results.length && <p className="nish-global-empty">No matches. Try a tool name, suite, or task.</p>}
        </div>
        <div className="nish-global-palette-footer"><span>Navigate with ↑ ↓ · Enter to open</span><span>{GLOBAL_TOOL_ITEMS.length.toLocaleString()} links indexed locally</span></div>
      </section>
    </div>}

    {favoritesOpen && <div className="nish-global-drawer-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setFavoritesOpen(false); }}>
      <aside className="nish-global-drawer" role="dialog" aria-modal="true" aria-labelledby="nish-global-drawer-title">
        <header><div><span>YOUR BROWSER</span><h2 id="nish-global-drawer-title">Favorite tools</h2><p>Saved only in this browser.</p></div><button type="button" onClick={() => setFavoritesOpen(false)} aria-label="Close favorites">×</button></header>
        {currentItem && <button type="button" className={`nish-global-save-current${isFavorite ? " is-saved" : ""}`} onClick={toggleCurrentFavorite}><span aria-hidden="true">{isFavorite ? "★" : "☆"}</span>{isFavorite ? "Remove this page from favorites" : "Save this page to favorites"}</button>}
        {favoriteItems.length ? <nav className="nish-global-favorite-list" aria-label="Favorite pages">{favoriteItems.map(item => <div className="nish-global-favorite-row" key={item.href}><a href={item.href}><b>{item.title}</b><small>{item.category}</small></a><button type="button" onClick={() => removeFavorite(item.href)} aria-label={`Remove ${item.title} from favorites`}>×</button></div>)}</nav> : <div className="nish-global-favorites-empty"><span aria-hidden="true">☆</span><b>No favorites yet</b><p>Open a tool or suite, then use the star button to save it here for next time.</p><button type="button" onClick={() => { setFavoritesOpen(false); openPalette(); }}>Find a tool</button></div>}
        <footer><button type="button" onClick={() => { setFavoritesOpen(false); openPalette(); }}>Search all tools <kbd>Ctrl / ⌘ K</kbd></button></footer>
      </aside>
    </div>}
  </>;
}
