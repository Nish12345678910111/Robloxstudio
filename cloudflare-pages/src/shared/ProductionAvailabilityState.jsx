import "./service-status.css";

const STATE_LABELS = Object.freeze({
  loading: "SERVICE CHECK IN PROGRESS",
  guest: "PUBLIC PREVIEW · ACCOUNT ACTIONS PAUSED",
  offline: "SERVICE UNAVAILABLE · READ-ONLY VIEW",
});

export default function ProductionAvailabilityState({
  product,
  mode = "offline",
  title,
  description,
  note = "While this preview is shown, it does not load or write saved records. Private account data is not displayed.",
  icon = "◈",
  links = [],
  compact = false,
  onRetry,
  retryLabel = "Try again",
}) {
  const safeMode = Object.hasOwn(STATE_LABELS, mode) ? mode : "offline";
  const Component = compact ? "aside" : "section";
  return <Component
    className={`production-availability-state is-${safeMode}${compact ? " is-compact" : ""}`}
    aria-label={`${product} availability`}
    aria-live="polite"
    aria-busy={safeMode === "loading"}
  >
    <div className="production-availability-orbit" aria-hidden="true"><span>{safeMode === "loading" ? <i className="production-availability-spinner" /> : icon}</span></div>
    <div className="production-availability-copy">
      <p className="production-availability-kicker">{STATE_LABELS[safeMode]} <i /> {product}</p>
      <h2>{title || (safeMode === "loading" ? `Checking ${product}` : safeMode === "guest" ? `${product} public preview` : `${product} is temporarily unavailable`)}</h2>
      <p className="production-availability-description">{description || (safeMode === "loading" ? "Checking service access. No saved production data is shown during this check." : safeMode === "guest" ? "You can view this production and navigate to other public tools. Sign-in is only needed for the account-backed features listed here." : "The production remains available to view, but its account-backed service is paused until it can be verified.")}</p>
      {note && <p className="production-availability-note"><b>Safe preview:</b> {note}</p>}
      {(links.length > 0 || typeof onRetry === "function") && <nav className="production-availability-links" aria-label={`${product} navigation`}>
        {links.map(link => link && typeof link.href === "string" && typeof link.label === "string"
          ? <a href={link.href} key={`${link.href}:${link.label}`}>{link.label}<span aria-hidden="true">↗</span></a>
          : null)}
        {typeof onRetry === "function" && <button type="button" onClick={onRetry}>{retryLabel}</button>}
      </nav>}
    </div>
  </Component>;
}
