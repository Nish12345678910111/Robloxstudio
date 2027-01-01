import { useMemo } from "react";
import { PRODUCTION_SUITES, getProductionPath } from "./productionsRegistry.ts";
import { TRACKED_ACCOUNT_PRODUCTIONS } from "./trackedAccountProductions.js";
import { usePageMeta } from "./usePageMeta.js";
import { LIVE_TELEMETRY_PAGE_META } from "./live-telemetry-seo.js";
import { PRESENCE_DATA_FLOW_DISCLOSURE } from "./production-presence-disclosure.js";
import "./live-telemetry-dashboard.css";

const SERVICE_CARDS = Object.freeze([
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

function ProductionMetricCard({ production, liveCount, visitCount, available, index }) {
  const subtitle = production.telemetryDescriptor || `${production.tools.length} browser tools`;
  return (
    <article className="telemetry-production-card" style={{ "--card-index": index }}>
      <div className="telemetry-production-card-heading">
        <span className="telemetry-production-icon" aria-hidden="true">{production.icon}</span>
        <div className="telemetry-production-copy">
          <small>{production.telemetryCategory || production.category}</small>
          <h3>{production.shortTitle}</h3>
          <span>{subtitle}</span>
        </div>
        <span className="telemetry-production-accent" aria-hidden="true" />
      </div>
      <div className="telemetry-production-metrics" aria-label={`${production.shortTitle} metrics`}>
        <div className="telemetry-production-metric">
          <span>ALL-TIME VISITS</span>
          <b>{displayCount(visitCount, available)}</b>
        </div>
        <div className="telemetry-production-metric is-live">
          <span>ACTIVE SESSIONS</span>
          <b>{displayCount(liveCount, available)}</b>
        </div>
      </div>
      <a className="telemetry-open-production" href={production.href || getProductionPath(production.slug)}>
        Open production <span aria-hidden="true">↗</span>
      </a>
    </article>
  );
}

export default function LiveTelemetryDashboard({ presence = null }) {
  usePageMeta(LIVE_TELEMETRY_PAGE_META);
  const available = presence?.available === true;
  const productions = useMemo(() => [...PRODUCTION_SUITES, ...TRACKED_ACCOUNT_PRODUCTIONS]
    .sort((first, second) => first.shortTitle.localeCompare(second.shortTitle)), []);
  const nish1Count = safeCount(presence?.services?.nish1);
  const legacyCount = safeCount(presence?.services?.productions);
  const productionSessionCount = nish1Count === null || legacyCount === null ? null : nish1Count + legacyCount;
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
            <span><b>{available ? "SNAPSHOT AVAILABLE" : presence?.status === "unavailable" ? "SNAPSHOT UNAVAILABLE" : "CONNECTING"}</b><small>Shared snapshot cache · refreshes every 10 seconds</small></span>
          </div>
        </section>

        <section className="telemetry-overview" aria-label="Site overview">
          <article className="telemetry-stat-card is-highlight">
            <span className="telemetry-stat-label"><i /> ACTIVE SESSIONS</span>
            <b className="telemetry-stat-value">{displayCount(presence?.liveNow, available)}</b>
            <small>sessions across the production catalog</small>
          </article>
          <article className="telemetry-stat-card">
            <span className="telemetry-stat-label">ALL-TIME VISITS</span>
            <b className="telemetry-stat-value">{displayCount(presence?.totalVisits, available)}</b>
            <small>aggregate visit events recorded</small>
          </article>
          <article className="telemetry-stat-card">
            <span className="telemetry-stat-label">ACTIVE PRODUCTION SESSIONS</span>
            <b className="telemetry-stat-value">{displayCount(productionSessionCount, available)}</b>
            <small>sessions across browser suites and account-backed productions</small>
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
            <span>ACTIVE SESSIONS <i /></span>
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
            <div><p>02 <i /> PRODUCTION PULSE</p><h2 id="telemetry-productions-title">Production pulse</h2></div>
            <span>{productions.length} PRODUCTIONS <i /></span>
          </div>
          <p className="telemetry-section-note">Cards separate all-time visits from active sessions. The same browser tab is deduplicated for 24 hours per production; these are activity counts, not a people count.</p>
          <div className="telemetry-production-grid">
            {productions.map((production, index) => (
              <ProductionMetricCard
                key={production.slug}
                production={production}
                index={index}
                liveCount={presence?.productionCounts?.[production.slug]}
                visitCount={presence?.productionVisits?.[production.slug]}
                available={available}
              />
            ))}
          </div>
        </section>

        <section className="telemetry-privacy-note" aria-label="Privacy and refresh details">
          <span aria-hidden="true">◈</span>
          <p><b>Aggregate by design.</b> {PRESENCE_DATA_FLOW_DISCLOSURE} The dashboard receives counts by service and production, plus a snapshot timestamp; active sessions expire after 45 seconds.</p>
          <a href="/home">← Back to Nish Productions</a>
        </section>
      </main>

      <footer className="telemetry-footer"><a href="/home">Nish Productions</a><span>PRIVACY-FIRST OPERATIONS <i /> SNAPSHOT {refreshedAt.toUpperCase()}</span></footer>
    </div>
  );
}
