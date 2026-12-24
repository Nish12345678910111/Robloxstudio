import { useMemo } from "react";
import { PRODUCTION_SUITES, getProductionPath } from "./productionsRegistry.ts";
import { usePageMeta } from "./usePageMeta.js";
import { LIVE_TELEMETRY_PAGE_META } from "./live-telemetry-seo.js";
import "./live-telemetry-dashboard.css";

const SERVICE_CARDS = Object.freeze([
  { key: "nish1", label: "Nish1 productions", short: "NISH1", tone: "violet" },
  { key: "productions", label: "Other browser productions", short: "PRODUCTIONS", tone: "blue" },
  { key: "devtools", label: "Nish DevTools", short: "DEVTOOLS", tone: "amber" },
  { key: "aichat", label: "Nish AI Chat", short: "AI CHAT", tone: "pink" },
  { key: "chat", label: "Nish Chat", short: "CHAT", tone: "cyan" },
  { key: "cloudphone", label: "Cloud Phone", short: "CLOUD PHONE", tone: "green" },
]);

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function displayCount(value, available) {
  const count = safeCount(value);
  return available && count !== null ? count.toLocaleString() : "—";
}

function formatObservedAt(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Waiting for shared snapshot";
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" }).format(new Date(value));
}

function SuiteRow({ suite, count, available }) {
  const liveCount = available ? safeCount(count) : null;
  return (
    <a className={`telemetry-suite-row${suite.slug.startsWith("nish1/") ? " is-nish1" : ""}`} href={getProductionPath(suite.slug)}>
      <span className="telemetry-suite-icon" aria-hidden="true">{suite.icon}</span>
      <span className="telemetry-suite-copy">
        <b>{suite.shortTitle}</b>
        <small>{suite.category} <i>·</i> {suite.tools.length} browser tools</small>
      </span>
      <span className={`telemetry-suite-count${liveCount === null ? " is-pending" : ""}`}>
        <i aria-hidden="true" />
        <b>{liveCount === null ? "—" : liveCount.toLocaleString()}</b>
        <small>LIVE</small>
      </span>
      <span className="telemetry-suite-arrow" aria-hidden="true">↗</span>
    </a>
  );
}

export default function LiveTelemetryDashboard({ presence = null }) {
  usePageMeta(LIVE_TELEMETRY_PAGE_META);
  const available = presence?.available === true;
  const suites = useMemo(() => [...PRODUCTION_SUITES].sort((first, second) => first.shortTitle.localeCompare(second.shortTitle)), []);
  const nish1Count = safeCount(presence?.services?.nish1);
  const legacyCount = safeCount(presence?.services?.productions);
  const productionViewerCount = nish1Count === null || legacyCount === null ? null : nish1Count + legacyCount;
  const refreshedAt = formatObservedAt(presence?.observedAt);

  return (
    <div className="telemetry-dashboard">
      <div className="telemetry-grid-backdrop" aria-hidden="true" />
      <header className="telemetry-header">
        <a className="telemetry-brand" href="/home" aria-label="Nish Productions home">
          <span aria-hidden="true">n</span>
          <b>NISH <em>PRODUCTIONS</em></b>
        </a>
        <nav aria-label="Telemetry navigation">
          <span className="telemetry-nav-current"><i /> LIVE TELEMETRY</span>
          <a href="/home/productions">PRODUCTIONS</a>
          <a className="telemetry-home-button" href="/home"><span aria-hidden="true">←</span> Home</a>
        </nav>
      </header>

      <main className="telemetry-main">
        <section className="telemetry-hero" aria-labelledby="telemetry-title">
          <div className="telemetry-hero-copy">
            <p className="telemetry-kicker"><i /> NISHShed <b>/</b> OPERATIONS</p>
            <h1 id="telemetry-title">Live <em>telemetry.</em></h1>
            <p className="telemetry-lede">A privacy-first pulse across Nish Productions. Counts are aggregated before they reach this page—no visitor identities, IP addresses, or session details are exposed.</p>
          </div>
          <div className={`telemetry-live-status${available ? " is-active" : ""}`} role="status">
            <span className="telemetry-live-orb"><i /></span>
            <span><b>{available ? "SNAPSHOT ONLINE" : presence?.status === "unavailable" ? "SNAPSHOT UNAVAILABLE" : "CONNECTING"}</b><small>Shared Aiven cache · refreshes every 10 seconds</small></span>
          </div>
        </section>

        <section className="telemetry-overview" aria-label="Site overview">
          <article className="telemetry-stat-card is-highlight">
            <span className="telemetry-stat-label"><i /> CURRENTLY LIVE</span>
            <b className="telemetry-stat-value">{displayCount(presence?.liveNow, available)}</b>
            <small>active browser sessions across all products</small>
          </article>
          <article className="telemetry-stat-card">
            <span className="telemetry-stat-label">ALL-TIME VISITS</span>
            <b className="telemetry-stat-value">{displayCount(presence?.totalVisits, available)}</b>
            <small>unique browser sessions recorded</small>
          </article>
          <article className="telemetry-stat-card">
            <span className="telemetry-stat-label">PRODUCTION VIEWERS</span>
            <b className="telemetry-stat-value">{displayCount(productionViewerCount, available)}</b>
            <small>across all browser production suites</small>
          </article>
          <article className="telemetry-stat-card telemetry-updated-card">
            <span className="telemetry-stat-label">SNAPSHOT OBSERVED</span>
            <b className="telemetry-updated-time">{refreshedAt}</b>
            <small>Shared cached aggregate · 10s cache window</small>
          </article>
        </section>

        <section className="telemetry-service-section" aria-labelledby="telemetry-services-title">
          <div className="telemetry-section-heading">
            <div><p>01 <i /> PROJECT PULSE</p><h2 id="telemetry-services-title">By service</h2></div>
            <span>LIVE VIEWERS <i /></span>
          </div>
          <div className="telemetry-service-grid">
            {SERVICE_CARDS.map(({ key, label, short, tone }) => (
              <article className={`telemetry-service-card tone-${tone}`} key={key}>
                <span className="telemetry-service-kicker">{short}</span>
                <b>{displayCount(presence?.services?.[key], available)}</b>
                <span>{label}</span>
                <i className="telemetry-service-spark" aria-hidden="true" />
              </article>
            ))}
          </div>
        </section>

        <section className="telemetry-production-section" aria-labelledby="telemetry-productions-title">
          <div className="telemetry-section-heading">
            <div><p>02 <i /> BROWSER-ONLY SUITES</p><h2 id="telemetry-productions-title">Production pulse</h2></div>
            <span>{suites.length} SUITES <i /></span>
          </div>
          <p className="telemetry-section-note">One aggregate live count per suite. Open any suite to explore its local-first tools.</p>
          <div className="telemetry-suite-list">
            {suites.map(suite => <SuiteRow key={suite.slug} suite={suite} count={presence?.productionCounts?.[suite.slug]} available={available} />)}
          </div>
        </section>

        <section className="telemetry-privacy-note" aria-label="Privacy and refresh details">
          <span aria-hidden="true">◈</span>
          <p><b>Aggregate by design.</b> Session fingerprints and keyed network hashes remain server-side for short-lived counting and abuse protection. The dashboard receives only counts, production slugs, and a snapshot timestamp; active sessions expire after 45 seconds.</p>
          <a href="/home">← Back to Nish Productions</a>
        </section>
      </main>

      <footer className="telemetry-footer"><a href="/home">Nish Productions</a><span>PRIVACY-FIRST OPERATIONS <i /> SNAPSHOT {refreshedAt.toUpperCase()}</span></footer>
    </div>
  );
}
