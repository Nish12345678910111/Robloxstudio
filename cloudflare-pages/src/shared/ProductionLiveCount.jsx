export default function ProductionLiveCount({ suite, presence }) {
  const label = suite?.shortTitle || "Production";
  const value = presence?.productionCounts?.[suite?.slug];
  const count = presence?.available === true && Number.isSafeInteger(value) ? value : null;
  return (
    <span
      className={`production-live-count${count === null ? " is-pending" : ""}`}
      title={`${label} live viewers · aggregate only`}
      aria-label={count === null ? `${label} live count unavailable` : `${count} live viewers for ${label}`}
      aria-live="off"
    >
      <i aria-hidden="true" />
      <b>{count === null ? "—" : count.toLocaleString()}</b>
      <span>LIVE</span>
    </span>
  );
}
