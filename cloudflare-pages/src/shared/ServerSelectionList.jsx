import "./auto-pinger-server-list.css";
import { validAutoPingerUsagePercent } from "./auto-pinger-server-selection.js";

function checkedTime(value) {
  if (!value) return "Not checked yet";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? `Updated ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date)}`
    : "Not checked yet";
}

function latencyLabel(check) {
  if (!check || check.status === "checking") return "Checking…";
  if (check.status === "healthy" && Number.isFinite(check.latencyMs) && check.latencyMs >= 0) {
    return `${Math.round(check.latencyMs)} ms`;
  }
  if (check.status === "not_configured") return "Not configured";
  if (check.status === "misconfigured") return "Setup needed";
  return "Unavailable";
}

function UsageMeter({ serverLabel, label, value }) {
  const percent = validAutoPingerUsagePercent(value);
  return <div className="auto-pinger-server-usage-item">
    <span>{label}</span>
    {percent == null
      ? <strong aria-label={`${serverLabel} ${label} process usage unavailable`}>—</strong>
      : <>
        <strong>{percent.toFixed(1)}%</strong>
        <div
          className="auto-pinger-server-usage-track"
          role="meter"
          aria-label={`${serverLabel} process ${label.toLowerCase()} usage`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${percent.toFixed(1)} percent of the shared Render allocation`}
        >
          <i style={{ width: `${percent}%` }} />
        </div>
      </>}
  </div>;
}

function setupStatus(check) {
  if (!check || check.status === "checking") return "Checking…";
  if (check.status === "healthy") return "Ready";
  if (check.status === "not_configured") return "Not configured";
  if (check.status === "misconfigured") return "Setup needed";
  return "Unavailable";
}

export default function ServerSelectionList({
  id,
  label = "Nish Server",
  servers = [],
  value = "",
  onChange,
  disabled = false,
  emptyText = "No Nish Server configured",
  healthChecks = {},
}) {
  const listId = `${id}-options`;
  const listLabel = `${label}${servers.length === 1 ? "" : "s"} (${servers.length})`;

  return <fieldset className="auto-pinger-server-list-field" id={id} disabled={disabled}>
    <legend>{listLabel}</legend>
    {servers.length > 0
      ? <>
        <p className="auto-pinger-server-list-caption">
          One shared health URL checks all three worker processes. Each row shows CPU, RAM, and latency only from its matching worker in the combined response. All three processes share one Render service and host; these readings do not represent separate machines. Values refresh every 30 seconds.
        </p>
        <ul className="auto-pinger-server-list" id={listId} aria-label={`${listLabel} options`}>
          {servers.map(server => {
            const selected = server.id === value;
            const check = healthChecks[server.id];
            const status = setupStatus(check);
            const configured = Boolean(check && !["not_configured", "misconfigured"].includes(check.status));
            return <li className={`auto-pinger-server-row${selected ? " is-selected" : ""}`} key={server.id}>
              <div className="auto-pinger-server-copy">
                <div className="auto-pinger-server-name-row">
                  <strong>{server.label}</strong>
                  {selected && <span className="auto-pinger-server-selected" aria-label="Selected server">Selected</span>}
                </div>
                <small>Worker process · {server.id}</small>
              </div>
              <div className="auto-pinger-server-usage" aria-label={`${server.label} process-level CPU and RAM usage within the shared Render host`}>
                <UsageMeter serverLabel={server.label} label="CPU" value={check?.metricsAvailable ? check.cpuPercent : null} />
                <UsageMeter serverLabel={server.label} label="RAM" value={check?.metricsAvailable ? check.memoryPercent : null} />
              </div>
              <div className={`auto-pinger-server-latency is-${check?.status || "checking"}`}>
                <span>Health latency</span>
                <strong aria-label={`${server.label} health latency: ${latencyLabel(check)}`}>{latencyLabel(check)}</strong>
                <small>{check?.checkedAt ? checkedTime(check.checkedAt) : status}</small>
              </div>
              <button
                className="auto-pinger-server-select"
                type="button"
                aria-pressed={selected}
                aria-label={`Select ${server.label}${selected ? ", currently selected" : ""}`}
                disabled={disabled || !configured}
                onClick={() => onChange?.(server.id)}
              >Select</button>
            </li>;
          })}
        </ul>
      </>
      : <p className="auto-pinger-server-list-empty" role="status">{emptyText}</p>}
  </fieldset>;
}
