"use client";

import { useEffect, useRef, useState } from "react";
import { usePageMeta } from "./usePageMeta.js";
import { CLOUDFLARE_HOME_SEO } from "./public-home-seo.js";
import { LIVE_TELEMETRY_DASHBOARD_PATH } from "./liveTelemetryRoutes.js";

const CLOUDFLARE_SITE = "https://nishproductions.pages.dev";

function cloudflareHref(path, deployment) {
  return deployment === "vercel" ? `${CLOUDFLARE_SITE}${path}` : path;
}

function getFeaturedProjects(deployment) {
  return [
    {
      name: "Nish Cloud Phone",
      category: "Cloud Android · Administrator-only",
      description: "Cloud Phone is locked to administrator accounts. Sign in with an administrator account to open a private cloud Android session.",
      href: cloudflareHref("/cloudphone/", deployment), action: "Locked · administrator access", mark: "☁", tone: "blue", status: "LOCKED", featured: true, footLabel: "LOCKED · ADMINISTRATORS ONLY", presenceService: "cloudphone",
    },
    {
      name: "Nish Chat",
      category: "Community · Administrator-only",
      description: "Nish Chat is locked to administrator accounts. Sign in with an administrator account to manage member conversations.",
      href: cloudflareHref("/chat/", deployment), action: "Locked · administrator access", mark: "✦", tone: "blue", status: "LOCKED", featured: false, footLabel: "LOCKED · ADMINISTRATORS ONLY", presenceService: "chat",
    },
    {
      name: "Nish AI Chat",
      category: "AI · Web search · Files",
      description: "Chat with AI, search the public web, create files, and use browser-saved history and a virtual workspace.",
      href: cloudflareHref("/nishaichat/", deployment), action: "Open Nish AI Chat", mark: "✧", tone: "blue", status: "PUBLISHED", featured: false, footLabel: "AI WORKSPACE · BROWSER-FIRST", presenceService: "aichat",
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

function CloudPhonePreview({ productionCount = 3 }) {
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
            <div><p>YOUR DEPLOYMENT CONTROL ROOM</p><h2>Three productions.<br /><em>One public workspace.</em></h2></div>
            <span className="np-deploy-total"><b>{String(productionCount).padStart(2, "0")}</b><small>featured<br />productions</small></span>
          </div>
          <div className="np-deploy-list">
            <div className="np-deploy-row">
              <span className="np-deploy-badge np-deploy-badge-cloudphone">CP</span>
              <span className="np-deploy-row-copy"><b>Nish Cloud Phone</b><small>Browser app <i>·</i> administrator only</small></span>
              <span className="np-deploy-state is-locked"><i /> LOCKED</span>
              <ArrowIcon diagonal />
            </div>
          </div>
          <div className="np-deploy-footer"><span><i />02 LOCKED</span><span>1 AI WORKSPACE AVAILABLE</span></div>
        </div>
      </div>
      <div className="np-deploy-float np-deploy-float-one"><span>LOCKED</span> Cloud Phone</div>
      <div className="np-deploy-caption"><span>PROJECT DIRECTORY</span><i /> Cloud Phone · administrator access</div>
      <span className="np-deploy-spark np-deploy-spark-one">✦</span>
      <span className="np-deploy-spark np-deploy-spark-two">✳</span>
    </div>
  );
}

function ProjectCard({ project, index }) {
  return (
    <article className={`np-project-card tone-${project.tone}${project.featured ? " is-featured" : ""}`} style={{ "--card-index": index }}>
      <div className="np-project-topline">
        <span className={`np-project-mark tone-${project.tone}`} aria-hidden="true">{project.mark}</span>
        <span className={`np-project-status${project.status === "LOCKED" ? " is-locked" : ""}`}><i />{project.status}</span>
      </div>
      <p className="np-project-type">{project.category}</p>
      <h3>{project.name}</h3>
      <p className="np-project-description">{project.description}</p>
      <div className="np-project-bottom">
        <div className="np-project-card-meta">
          <span className="np-project-featured-label">{project.footLabel || "BROWSER APP · ANDROID"}</span>
        </div>
        <a className="np-project-link" href={project.href}>{project.action}<ArrowIcon /></a>
      </div>
    </article>
  );
}

function safeTelemetryCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function displayTelemetryCount(value, available) {
  const count = safeTelemetryCount(value);
  return available && count !== null ? count.toLocaleString() : "—";
}

function sumTelemetryCounts(values, available) {
  if (!available) return null;
  const counts = values.map(safeTelemetryCount);
  if (counts.some(count => count === null)) return null;
  const total = counts.reduce((sum, count) => sum + count, 0);
  return Number.isSafeInteger(total) ? total : null;
}

function formatTelemetryObservedAt(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Waiting for a shared snapshot";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }).format(new Date(value));
}

function HomeProductionMetric({ project, presence, index }) {
  const available = presence?.available === true;
  const liveNow = presence?.services?.[project.presenceService];
  const visits = presence?.serviceVisits?.[project.presenceService];
  return (
    <article className={`np-home-telemetry-card is-${project.presenceService}`} style={{ "--card-index": index }} aria-label={`${project.name} telemetry`}>
      <div className="np-home-telemetry-card-heading">
        <span className="np-home-telemetry-icon" aria-hidden="true">{project.mark}</span>
        <div className="np-home-telemetry-card-copy">
          <small>{project.category}</small>
          <h3>{project.name}</h3>
        </div>
        <a href={project.href} aria-label={`Open ${project.name}`}><ArrowIcon diagonal /></a>
      </div>
      <div className="np-home-telemetry-card-stats">
        <div className="np-home-telemetry-card-stat is-live">
          <span><i /> LIVE NOW</span>
          <b>{displayTelemetryCount(liveNow, available)}</b>
        </div>
        <div className="np-home-telemetry-card-stat">
          <span>TOTAL VISITS</span>
          <b>{displayTelemetryCount(visits, available)}</b>
        </div>
      </div>
    </article>
  );
}

function HomeTelemetryPanel({ projects, presence, deployment }) {
  const available = presence?.available === true;
  const activeTotal = sumTelemetryCounts(projects.map(project => presence?.services?.[project.presenceService]), available);
  const visitTotal = sumTelemetryCounts(projects.map(project => presence?.serviceVisits?.[project.presenceService]), available);
  const statusText = available ? "LIVE SNAPSHOT" : presence?.status === "unavailable" ? "SNAPSHOT UNAVAILABLE" : "CONNECTING";
  const dashboardHref = cloudflareHref(LIVE_TELEMETRY_DASHBOARD_PATH, deployment);

  return (
    <section className="np-home-telemetry" aria-labelledby="np-home-telemetry-title">
      <div className="np-home-telemetry-shell">
        <div className="np-home-telemetry-glow" aria-hidden="true" />
        <header className="np-home-telemetry-header">
          <div>
            <p className="np-home-telemetry-kicker"><i /> LIVE TELEMETRY <span>/</span> HOME PRODUCTIONS</p>
            <h2 id="np-home-telemetry-title">The production <em>pulse.</em></h2>
            <p className="np-home-telemetry-lede">Live browser activity and visit totals for the three productions featured below.</p>
          </div>
          <div className={`np-home-telemetry-status${available ? " is-live" : ""}`} role="status">
            <i />
            <span><b>{statusText}</b><small>{available ? `Observed ${formatTelemetryObservedAt(presence.observedAt)}` : "Waiting for the shared aggregate"}</small></span>
          </div>
        </header>
        <div className="np-home-telemetry-overview" aria-label="Home production overview">
          <article className="np-home-telemetry-overview-stat is-highlight">
            <span><i /> LIVE NOW · ALL THREE</span>
            <b>{displayTelemetryCount(activeTotal, available)}</b>
            <small>active browser sessions across home productions</small>
          </article>
          <article className="np-home-telemetry-overview-stat">
            <span>TOTAL PRODUCTION VISITS</span>
            <b>{displayTelemetryCount(visitTotal, available)}</b>
            <small>sum of the three per-production visit counters</small>
          </article>
          <a className="np-home-telemetry-dashboard-link" href={dashboardHref}>Full telemetry dashboard <ArrowIcon diagonal /></a>
        </div>
        <div className="np-home-telemetry-cards">
          {projects.map((project, index) => <HomeProductionMetric key={project.presenceService} project={project} presence={presence} index={index} />)}
        </div>
        <p className="np-home-telemetry-note">Counts are aggregated; active sessions expire after 45 seconds. Per-production visit totals start with this rollout, deduplicate each browser tab for 24 hours, and are not a unique-person count.</p>
      </div>
    </section>
  );
}

export default function PublicHome({ deployment = "cloudflare", presence = null }) {
  const featuredProjects = getFeaturedProjects(deployment);
  const publishedProjectCount = featuredProjects.filter(project => project.status === "PUBLISHED").length;
  const lockedProjectCount = featuredProjects.filter(project => project.status === "LOCKED").length;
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
        <h2 id="np-drawer-title">Three productions.<br />One open workspace.</h2>
        <nav className="np-drawer-nav" aria-label="Site navigation">
          <a href="/home" onClick={closeMenu}><span>01</span> Home <b>↗</b></a>
          <a href="#deployments" onClick={closeMenu}><span>02</span> Projects <b>↗</b></a>
          <a href={cloudflareHref("/chat/", deployment)} onClick={closeMenu}><span>03</span> Nish Chat <b>↗</b></a>
          <a href={cloudflareHref("/nishaichat/", deployment)} onClick={closeMenu}><span>04</span> Nish AI Chat <b>↗</b></a>
          <a className="np-drawer-start" href={cloudflareHref("/nishaichat/", deployment)} onClick={closeMenu}>Open Nish AI Chat <ArrowIcon /></a>
        </nav>
        <div className="np-drawer-divider" />
        <p className="np-drawer-kicker">GOOD TO KNOW</p>
        <nav className="np-drawer-legal" aria-label="Policies">
          <a href="/terms" onClick={closeMenu}>Terms of Service <ArrowIcon diagonal /></a>
          <a href="/privacy" onClick={closeMenu}>Privacy Policy <ArrowIcon diagonal /></a>
        </nav>
        <p className="np-drawer-note">Cloud Phone and Nish Chat are administrator-only; Nish AI Chat remains available.</p>
      </aside>

      <header className="np-site-header">
        <a className="np-brand" href="/home" aria-label="Nish Productions home">
          <span className="np-brand-mark" aria-hidden="true">n</span>
          <span className="np-brand-copy">Nish <b>Productions</b><small>CLOUD PHONE · NISH CHAT · AI CHAT</small></span>
        </a>
        <nav className="np-header-nav" aria-label="Page sections">
          <a href="#deployments">Projects</a>
          <a href={cloudflareHref("/chat/", deployment)}>Nish Chat</a>
          <a href={cloudflareHref("/nishaichat/", deployment)}>Nish AI Chat</a>
          <a href={cloudflareHref("/home/productions", deployment)}>All Productions</a>
          <a href={cloudflareHref("/cloudphone/", deployment)}>Cloud Phone</a>
        </nav>
        <a className="np-header-cta" href={cloudflareHref("/cloudphone/", deployment)} aria-label="Cloud Phone is locked to administrators"><span>Cloud Phone · Admin only</span><ArrowIcon /></a>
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
            <p className="np-hero-lede">Explore three productions: Cloud Phone and Nish Chat are locked to administrators; Nish AI Chat remains available.</p>
            <div className="np-hero-actions">
              <a className="np-button-primary" href="#deployments">Explore projects <ArrowIcon /></a>
              <a className="np-button-secondary" href={cloudflareHref("/chat/", deployment)}>Nish Chat · Admin only <b>↗</b></a>
            </div>
            <div className="np-hero-points" aria-label="Production access summary">
              <span><i>✓</i> {featuredProjects.length} featured productions</span>
              <span><i>✓</i> {lockedProjectCount} administrator-locked</span>
              <span><i>✓</i> {publishedProjectCount} available workspace</span>
            </div>
            <a className="np-scroll-cue" href="#deployments"><span>↓</span> Explore projects</a>
          </div>
          <CloudPhonePreview productionCount={featuredProjects.length} />
          <span className="np-hero-index" aria-hidden="true">01 <i /> 01</span>
        </section>

        <section className="np-proof-strip" aria-label="Production access summary">
          <div><span className="np-proof-number">{String(featuredProjects.length).padStart(2, "0")}</span><span><b>Featured productions</b><small>Nish Cloud Phone · Nish Chat · Nish AI Chat</small></span></div>
          <div><span className="np-proof-number">{String(lockedProjectCount).padStart(2, "0")}</span><span><b>Administrator-only apps</b><small>Cloud Phone · Nish Chat</small></span></div>
          <div><span className="np-proof-number">AI</span><span><b>Nish AI Chat</b><small>Available browser-first workspace</small></span></div>
        </section>

        <HomeTelemetryPanel projects={featuredProjects} presence={presence} deployment={deployment} />

        <section className="np-projects" id="deployments" aria-labelledby="np-projects-title">
          <div className="np-projects-heading">
            <div><p className="np-section-kicker"><span /> DEPLOYMENT DIRECTORY</p><h2 id="np-projects-title">Three productions.<br /><em>Access clearly shown.</em></h2><p>Cloud Phone and Nish Chat require administrator access; Nish AI Chat remains available.</p></div>
            <a className="np-projects-jump" href={cloudflareHref("/chat/", deployment)}>Nish Chat · Admin only <span aria-hidden="true">↗</span></a>
          </div>
          <div className="np-project-grid" id="featured-project-cards">{featuredProjects.map((project, index) => <ProjectCard key={project.name} project={project} index={index} />)}</div>
          <a className="np-view-all-productions" href={cloudflareHref("/home/productions", deployment)}><span>View All Productions</span><b aria-hidden="true">→</b></a>
        </section>

      </main>

      <footer className="np-site-footer">
        <a className="np-brand np-footer-brand" href="/home"><span className="np-brand-mark" aria-hidden="true">n</span><span className="np-brand-copy">Nish <b>Productions</b><small>CLOUD PHONE · NISH CHAT · AI CHAT</small></span></a>
        <p>Projects and tools for the community.</p>
        <nav aria-label="Footer links"><a href="/nishshed/live_telementary">Live dashboard</a><a href="/terms">Terms of Service</a><a href="/privacy">Privacy Policy</a></nav>
        <span className="np-copyright">© {new Date().getFullYear()} Nish Productions</span>
      </footer>
    </div>
  );
}
