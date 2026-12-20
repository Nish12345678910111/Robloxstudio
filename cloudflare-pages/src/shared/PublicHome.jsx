"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { usePageMeta } from "./usePageMeta.js";
import { CLOUDFLARE_HOME_SEO } from "./public-home-seo.js";
import { NISH_DEVTOOLS_TOOL_COUNT } from "./nish-devtools-seo.js";
import { NISH_DISCORD_TOOLS } from "./nish-discord-tools-seo.js";

const CLOUDFLARE_SITE = "https://nishproductions.pages.dev";
const BrowserToolsCatalog = lazy(() => import("./BrowserToolsCatalog.jsx"));

function cloudflareHref(path, deployment) {
  return deployment === "vercel" ? `${CLOUDFLARE_SITE}${path}` : path;
}

function getFeaturedProjects(deployment) {
  return [
    {
      name: "Nish Cloud Phone",
      category: "Cloud Android · Browser",
      description: "Launch and manage a private cloud Android session right from your browser.",
      href: cloudflareHref("/cloudphone/", deployment), action: "Open Cloud Phone", mark: "☁", tone: "blue", status: "PUBLISHED", featured: true, service: "cloudphone",
    },
    {
      name: "Nish AI Chat",
      category: "AI · Web search · Files",
      description: "Chat with AI, search the public web, create files, and use browser-saved history and a virtual workspace.",
      href: cloudflareHref("/nishaichat/", deployment), action: "Open Nish AI Chat", mark: "✧", tone: "blue", status: "PUBLISHED", featured: false, service: "aichat", footLabel: "AI WORKSPACE · BROWSER-FIRST",
    },
    {
      name: "Nish PDF Studio",
      category: "Documents · PDF Studio",
      description: "Open a focused workspace for reading and working with PDF documents.",
      href: cloudflareHref("/nishaichat/pdf-studio", deployment), action: "Open PDF Studio", mark: "▤", tone: "blue", status: "PUBLISHED", featured: false, footLabel: "DOCUMENT WORKSPACE",
    },
    ...(deployment !== "vercel" ? [
      {
        name: "Nish Discord Tools",
        category: `Discord · Webhooks · ${NISH_DISCORD_TOOLS.length} Tools`,
        description: `Build webhook messages, plan servers, inspect IDs, and create assets with ${NISH_DISCORD_TOOLS.length} browser-first Discord tools.`,
        href: cloudflareHref("/nishdiscordtools/", deployment), action: "Explore Discord Tools", mark: "◈", tone: "blue", status: "PUBLISHED", featured: false, footLabel: "100% BROWSER-ONLY · NO NISH API",
      },
      {
        name: "Nish DevTools",
        category: `Browser utilities · ${NISH_DEVTOOLS_TOOL_COUNT}+ Tools`,
        description: `Format code, transform files, create media, and use ${NISH_DEVTOOLS_TOOL_COUNT}+ browser-based utilities.`,
        href: cloudflareHref("/nishdevtools/", deployment), action: "Open Nish DevTools", mark: "⌘", tone: "blue", status: "PUBLISHED", featured: false, service: "devtools", footLabel: "LOCAL PROCESSING · NO SERVER",
      },
    ] : []),
    {
      name: "Nish BloxForge",
      category: "Roblox Studio · Gaming",
      description: "Use Roblox creator helpers for Luau, Color3, payouts, UI sizing, asset IDs, and avatar references.",
      href: cloudflareHref("/bloxforge", deployment), action: "Open BloxForge", mark: "◈", tone: "blue", status: "PUBLISHED", featured: false, footLabel: "12 ROBLOX TOOLS · BROWSER-ONLY",
    },
  ];
}

function ArrowIcon({ diagonal = false }) {
  return diagonal ? (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><path d="M6 14 14 6M6.5 6H14v7.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
  ) : (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><path d="M4.25 10h11.5M10 4.25 15.75 10 10 15.75" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
  );
}

function CloudPhonePreview({ projectCount = 3 }) {
  return (
    <div className="np-deploy-preview" aria-hidden="true">
      <div className="np-deploy-halo" />
      <div className="np-deploy-window">
        <div className="np-deploy-browser-bar">
          <span className="np-deploy-browser-dots"><i /><i /><i /></span>
          <span className="np-deploy-address"><i /> nish / deployments</span>
          <span className="np-deploy-menu">···</span>
        </div>
        <div className="np-deploy-content">
          <div className="np-deploy-overview">
            <div><p>YOUR DEPLOYMENT CONTROL ROOM</p><h2>Live projects.<br /><em>One click away.</em></h2></div>
            <span className="np-deploy-total"><b>{String(projectCount).padStart(2, "0")}</b><small>published<br />projects</small></span>
          </div>
          <div className="np-deploy-list">
            <div className="np-deploy-row">
              <span className="np-deploy-badge np-deploy-badge-cloudphone">CP</span>
              <span className="np-deploy-row-copy"><b>Nish Cloud Phone</b><small>Browser app <i>·</i> Android session</small></span>
              <span className="np-deploy-state"><i /> PUBLISHED</span>
              <ArrowIcon diagonal />
            </div>
          </div>
          <div className="np-deploy-footer"><span><i />01 PROJECT</span><span>CLOUD PHONE</span></div>
        </div>
      </div>
      <div className="np-deploy-float np-deploy-float-one"><span>LIVE</span> Cloud Phone</div>
      <div className="np-deploy-caption"><span>PROJECT DIRECTORY</span><i /> Open Cloud Phone directly</div>
      <span className="np-deploy-spark np-deploy-spark-one">✦</span>
      <span className="np-deploy-spark np-deploy-spark-two">✳</span>
    </div>
  );
}

function ProjectCard({ project, index, presence }) {
  const tracksPresence = typeof project.service === "string" && project.service.length > 0;
  const liveCount = tracksPresence && presence?.available === true && Number.isSafeInteger(presence.services?.[project.service])
    ? presence.services[project.service]
    : null;
  return (
    <article className={`np-project-card tone-${project.tone}${project.featured ? " is-featured" : ""}`} style={{ "--card-index": index }}>
      <div className="np-project-topline">
        <span className={`np-project-mark tone-${project.tone}`} aria-hidden="true">{project.mark}</span>
        <span className="np-project-status"><i />{project.status}</span>
      </div>
      <p className="np-project-type">{project.category}</p>
      <h3>{project.name}</h3>
      <p className="np-project-description">{project.description}</p>
      <div className="np-project-bottom">
        <div className="np-project-card-meta">
          <span className="np-project-featured-label">{project.footLabel || "BROWSER APP · ANDROID"}</span>
          {presence && tracksPresence && <span className={`np-project-live-count${liveCount === null ? " is-pending" : ""}`} aria-label={liveCount === null ? `${project.name} live count unavailable` : `${liveCount} live on ${project.name}`}><i />{liveCount === null ? "LIVE —" : `${liveCount} LIVE`}</span>}
        </div>
        <a className="np-project-link" href={project.href}>{project.action}<ArrowIcon /></a>
      </div>
    </article>
  );
}

const TELEMETRY_SERVICES = [
  { key: "cloudphone", label: "Cloud Phone" },
  { key: "chat", label: "Nish Chat" },
  { key: "aichat", label: "AI Chat" },
  { key: "devtools", label: "DevTools" },
];

function LiveTelemetry({ presence }) {
  const available = presence?.available === true;
  const statusLabel = available ? "UPDATING EVERY 25 SECONDS" : presence?.status === "unavailable" ? "TELEMETRY UNAVAILABLE" : "WAITING FOR TELEMETRY";
  const metric = value => available && Number.isSafeInteger(value) ? value.toLocaleString() : "—";
  return (
    <div className="np-live-telemetry" role="region" aria-label="Live site telemetry">
      <div className="np-live-telemetry-heading">
        <span className="np-live-telemetry-kicker"><i /> CONTROL ROOM <b>/</b> LIVE TELEMETRY</span>
        <span className={`np-live-telemetry-state${available ? " is-active" : ""}`}>{statusLabel}</span>
      </div>
      <div className="np-live-telemetry-body">
        <div className="np-live-telemetry-metrics" aria-live="polite">
          <div className="np-live-telemetry-metric"><span>TOTAL VISITS</span><b>{metric(presence?.totalVisits)}</b></div>
          <div className="np-live-telemetry-divider" aria-hidden="true" />
          <div className="np-live-telemetry-metric is-live"><span>LIVE NOW</span><b>{metric(presence?.liveNow)}</b></div>
        </div>
        <div className="np-live-telemetry-services" aria-label="Live sessions by project">
          {TELEMETRY_SERVICES.map(({ key, label }) => (
            <span className={`np-live-service-pill service-${key}`} key={key}>
              <i aria-hidden="true" /><span>{label}</span><b>{metric(presence?.services?.[key])}</b>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function PublicHome({ deployment = "cloudflare", presence = null }) {
  const featuredProjects = getFeaturedProjects(deployment);
  const publishedProjectCount = featuredProjects.filter(project => project.status === "PUBLISHED").length;
  const publishedProjectNames = featuredProjects.map(project => project.name).join(", ");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef(null);
  const drawerRef = useRef(null);

  usePageMeta(deployment === "cloudflare" ? CLOUDFLARE_HOME_SEO : null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const focusable = () => drawerRef.current?.querySelectorAll("a[href], button:not([disabled])") || [];
    const first = focusable()[0];
    first?.focus();
    const onKeyDown = event => {
      if (event.key === "Escape") { setMenuOpen(false); menuButtonRef.current?.focus(); }
      if (event.key !== "Tab") return;
      const items = [...focusable()];
      if (!items.length) return;
      const index = items.indexOf(document.activeElement);
      if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1).focus(); }
      else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0].focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  function closeMenu() {
    setMenuOpen(false);
    menuButtonRef.current?.focus();
  }

  return (
    <div className="np-home">
      <div className="np-home-grid" aria-hidden="true" />
      <button className={`np-menu-scrim${menuOpen ? " is-open" : ""}`} type="button" aria-label="Close navigation menu" aria-hidden={!menuOpen} inert={!menuOpen} tabIndex={menuOpen ? 0 : -1} onClick={closeMenu} />
      <aside ref={drawerRef} id="np-site-menu" className={`np-nav-drawer${menuOpen ? " is-open" : ""}`} role="dialog" aria-modal="true" aria-labelledby="np-drawer-title" aria-hidden={!menuOpen} inert={!menuOpen}>
        <div className="np-drawer-top">
          <a className="np-drawer-brand" href="/home" onClick={closeMenu}><span className="np-brand-mark">n</span><span>Nish <b>Productions</b></span></a>
          <button className="np-drawer-close" type="button" aria-label="Close navigation menu" onClick={closeMenu}>×</button>
        </div>
        <p className="np-drawer-kicker">EXPLORE</p>
        <h2 id="np-drawer-title">Cloud Phone.<br />One place to start.</h2>
        <nav className="np-drawer-nav" aria-label="Site navigation">
          <a href="/home" onClick={closeMenu}><span>01</span> Home <b>↗</b></a>
          <a href="#deployments" onClick={closeMenu}><span>02</span> Projects <b>↗</b></a>
          <a href={cloudflareHref("/chat/", deployment)} onClick={closeMenu}><span>03</span> Nish Chat <b>↗</b></a>
          <a href={cloudflareHref("/nishaichat/", deployment)} onClick={closeMenu}><span>04</span> Nish AI Chat <b>↗</b></a>
          <a href={cloudflareHref("/nishdiscordtools/", deployment)} onClick={closeMenu}><span>05</span> Discord Tools <b>↗</b></a>
          <a className="np-drawer-start" href={cloudflareHref("/nishaichat/", deployment)} onClick={closeMenu}>Open Nish AI Chat <ArrowIcon /></a>
        </nav>
        <div className="np-drawer-divider" />
        <p className="np-drawer-kicker">GOOD TO KNOW</p>
        <nav className="np-drawer-legal" aria-label="Policies">
          <a href="/terms" onClick={closeMenu}>Terms of Service <ArrowIcon diagonal /></a>
          <a href="/privacy" onClick={closeMenu}>Privacy Policy <ArrowIcon diagonal /></a>
        </nav>
        <p className="np-drawer-note">Cloud Android and community chat, right in your browser.</p>
      </aside>

      <header className="np-site-header">
        <a className="np-brand" href="/home" aria-label="Nish Productions home">
          <span className="np-brand-mark" aria-hidden="true">n</span>
          <span className="np-brand-copy">Nish <b>Productions</b><small>CLOUD PHONE · BROWSER ANDROID</small></span>
        </a>
        <nav className="np-header-nav" aria-label="Page sections">
          <a href="#deployments">Projects</a>
          <a href={cloudflareHref("/chat/", deployment)}>Nish Chat</a>
          <a href={cloudflareHref("/nishaichat/", deployment)}>AI Chat</a>
          <a href={cloudflareHref("/nishdiscordtools/", deployment)}>Discord Tools</a>
          <a href={cloudflareHref("/home/productions", deployment)}>All Productions</a>
          <a href={deployment === "vercel" ? `${CLOUDFLARE_SITE}/home#browser-tools` : "#browser-tools"}>Browser Tools</a>
          <a href={cloudflareHref("/cloudphone/", deployment)}>Cloud Phone</a>
        </nav>
        <a className="np-header-cta" href={cloudflareHref("/cloudphone/", deployment)} aria-label="Open Cloud Phone"><span>Open Cloud Phone</span><ArrowIcon /></a>
        <button ref={menuButtonRef} className={`np-menu-button${menuOpen ? " is-open" : ""}`} type="button" aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} aria-controls="np-site-menu" onClick={() => setMenuOpen(open => !open)}>
          <span className="np-menu-glyph" aria-hidden="true"><i /><i /><i /></span>
          <span>{menuOpen ? "Close" : "Menu"}</span>
        </button>
      </header>

      <main>
        <section className="np-hero" aria-labelledby="np-hero-title">
          <div className="np-hero-copy">
            <p className="np-eyebrow"><span className="np-eyebrow-dot" /> NISH PRODUCTIONS <i /> PROJECTS</p>
            <h1 id="np-hero-title">Your projects.<br /><em>One click away.</em></h1>
            <p className="np-hero-lede">Explore projects, start a cloud Android session, chat with the community, or try browser-first Discord and DevTools utilities.</p>
            <div className="np-hero-actions">
              <a className="np-button-primary" href="#deployments">Explore projects <ArrowIcon /></a>
              <a className="np-button-secondary" href={cloudflareHref("/chat/", deployment)}>Open Nish Chat <b>↗</b></a>
            </div>
            <div className="np-hero-points" aria-label="Deployment overview">
              <span><i>✓</i> {publishedProjectCount} published projects</span>
              <span><i>✓</i> Direct app access</span>
              <span><i>✓</i> Community messaging</span>
            </div>
            <a className="np-scroll-cue" href="#deployments"><span>↓</span> Explore projects</a>
          </div>
          <CloudPhonePreview projectCount={publishedProjectCount} />
          <span className="np-hero-index" aria-hidden="true">01 <i /> 01</span>
        </section>

        <section className="np-proof-strip" aria-label="Deployment summary">
          <div><span className="np-proof-number">{String(publishedProjectCount).padStart(2, "0")}</span><span><b>Published projects</b><small>{publishedProjectNames}</small></span></div>
          <div><span className="np-proof-number">CHAT</span><span><b>Community messaging</b><small>Members, friend requests, and private messages</small></span></div>
          <div><span className="np-proof-number">AI</span><span><b>Nish AI Chat</b><small>Saved chat history and browser-only workspace tools</small></span></div>
        </section>

        <section className="np-projects" id="deployments" aria-labelledby="np-projects-title">
          {deployment === "cloudflare" && <LiveTelemetry presence={presence} />}
          <div className="np-projects-heading">
            <div><p className="np-section-kicker"><span /> DEPLOYMENT DIRECTORY</p><h2 id="np-projects-title">Projects.<br /><em>Ready to open.</em></h2><p>Choose a project to open its workspace.</p></div>
            <a className="np-projects-jump" href={cloudflareHref("/chat/", deployment)}>Open Nish Chat <span aria-hidden="true">↗</span></a>
          </div>
          <div className="np-project-grid" id="featured-project-cards">{featuredProjects.map((project, index) => <ProjectCard key={project.name} project={project} index={index} presence={deployment === "cloudflare" ? presence : null} />)}</div>
          <a className="np-view-all-productions" href={cloudflareHref("/home/productions", deployment)}><span>View All Productions</span><b aria-hidden="true">→</b></a>
          <a className="np-more-productions-link" href={cloudflareHref("/home/productions/more/all", deployment)}>More Productions <b aria-hidden="true">↗</b></a>
        </section>

        <Suspense fallback={<section className="browser-tools-catalog" aria-live="polite"><p className="browser-tools-eyebrow">NISH · BROWSER TOOLS</p><p>Loading the local tool catalog…</p></section>}>
          <BrowserToolsCatalog deployment={deployment} />
        </Suspense>
      </main>

      <footer className="np-site-footer">
        <a className="np-brand np-footer-brand" href="/home"><span className="np-brand-mark" aria-hidden="true">n</span><span className="np-brand-copy">Nish <b>Productions</b><small>CLOUD PHONE · BROWSER ANDROID</small></span></a>
        <p>Projects and tools for the community.</p>
        <nav aria-label="Footer policies"><a href="/terms">Terms of Service</a><a href="/privacy">Privacy Policy</a></nav>
        <span className="np-copyright">© {new Date().getFullYear()} Nish Productions</span>
      </footer>
    </div>
  );
}
