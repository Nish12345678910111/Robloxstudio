import "./auto-pinger-server-list.css";
import { recommendedAutoPingerServerId, validAutoPingerUsagePercent } from "./auto-pinger-server-selection.js";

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
      ? <strong aria-label={`${serverLabel} ${label} usage unavailable`}>—</strong>
      : <>
        <strong>{percent.toFixed(1)}%</strong>
        <div className="auto-pinger-server-usage-track" role="meter" aria-label={`${serverLabel} ${label.toLowerCase()} usage`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent.toFixed(1)} percent used`}>
          <i style={{ width: `${percent}%` }} />
        </div>
      </>}
  </div>;
}

export default function ServerSelectionList({
  id,
  label = "Nish Server",
  servers = [],
  value = "",
  onChange,
  disabled = false,
  emptyText = "No Nish Server configured",
  latencies = {},
}) {
  const listId = `${id}-options`;
  const recommendation = recommendedAutoPingerServerId(servers, latencies);

  return <fieldset className="auto-pinger-server-list-field" id={id} disabled={disabled}>
    <legend>{label}</legend>
    {servers.length > 0
      ? <>
        <p className="auto-pinger-server-list-caption">Select a US server slot. CPU and RAM appear only from its own healthy, unique health URL; readings are never copied from another entry. Slots without a separate health URL show as not configured. Status refreshes every 30 seconds.</p>
        <ul className="auto-pinger-server-list" id={listId} aria-label={`${label} options`}>
          {servers.map(server => {
            const selected = server.id === value;
            const check = latencies[server.id];
            const cpuPercent = validAutoPingerUsagePercent(check?.cpuPercent);
            const memoryPercent = validAutoPingerUsagePercent(check?.memoryPercent);
            const metricsApplicable = check?.metricsApplicable !== false;
            const hasUsage = cpuPercent != null || memoryPercent != null;
            const recommended = server.id === recommendation;
            const configured = Boolean(check && !["not_configured", "misconfigured"].includes(check.status));
            return <li className={`auto-pinger-server-row${selected ? " is-selected" : ""}${recommended ? " is-recommended" : ""}`} key={server.id}>
              <div className="auto-pinger-server-copy">
                <div className="auto-pinger-server-name-row">
                  <strong>{server.label}</strong>
                  {recommended && <span className="auto-pinger-server-recommended" aria-label="Recommended server with the most reported capacity">Recommended · most headroom</span>}
                  {selected && <span className="auto-pinger-server-selected" aria-label="Selected server">Selected</span>}
                </div>
              </div>
              <div className="auto-pinger-server-usage" aria-label={`${server.label} resource usage`}>
                {!metricsApplicable
                  ? <div className="auto-pinger-server-usage-unavailable"><span>CPU / RAM</span><strong>Not applicable</strong></div>
                  : hasUsage
                    ? <>
                      <UsageMeter serverLabel={server.label} label="CPU" value={cpuPercent} />
                      <UsageMeter serverLabel={server.label} label="RAM" value={memoryPercent} />
                    </>
                    : <div className="auto-pinger-server-usage-unavailable"><span>CPU / RAM</span><strong>{check?.status === "not_configured" ? "Not configured" : "Unavailable"}</strong></div>}
              </div>
              <div className={`auto-pinger-server-latency is-${check?.status || "checking"}`} aria-label={`${server.label} latency: ${latencyLabel(check)}`}>
                <span>Latency</span>
                <strong>{latencyLabel(check)}</strong>
                {check?.checkedAt && <small>{checkedTime(check.checkedAt)}</small>}
              </div>
              <button
                className="auto-pinger-server-select"
                type="button"
                aria-pressed={selected}
                aria-label={`Select ${server.label}${selected ? ", currently selected" : ""}${recommended ? ", recommended for lowest reported load" : ""}`}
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
