import "./auto-pinger-server-list.css";
import { recommendedAutoPingerServerId, validAutoPingerUsagePercent } from "./auto-pinger-server-selection.js";
import { isAutoPingerProxyRegion } from "../../../workers/suga/regions.js";

function checkedTime(value) {
  if (!value) return "Not checked yet";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? `Updated ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date)}`
    : "Not checked yet";
}

function latencyLabel(check, proxyRegion = false) {
  if (!check || check.status === "checking") return "Checking…";
  if (proxyRegion && check.status === "proxy_configured") return "Proxy configured";
  if (proxyRegion && check.status === "public_fallback_enabled") return "Feed fallback enabled";
  if (proxyRegion && check.status === "not_configured") return "Proxy not configured";
  if (proxyRegion && check.status === "misconfigured") return "Setup needed";
  if (proxyRegion) return "Status unavailable";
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
        <p className="auto-pinger-server-list-caption">Status refreshes every 30 seconds. US latency is the server health-check round trip. EU egress targets Germany and Asia-Pacific targets Singapore; saved-check latency includes the proxy hop. “Proxy configured” means an explicit gateway is set. “Feed fallback enabled” means public candidates are fetched and country-checked only when a due EU/Asia HTTPS monitor runs; it does not confirm a usable candidate or proxy trust. Proxy CPU/RAM is not applicable. Headroom recommendations use measured CPU/RAM only for healthy direct servers.</p>
        <ul className="auto-pinger-server-list" id={listId} aria-label={`${label} options`}>
          {servers.map(server => {
            const selected = server.id === value;
            const check = latencies[server.id];
            const cpuPercent = validAutoPingerUsagePercent(check?.cpuPercent);
            const memoryPercent = validAutoPingerUsagePercent(check?.memoryPercent);
            const proxyRegion = isAutoPingerProxyRegion(server.id);
            const metricsApplicable = !proxyRegion && check?.metricsApplicable !== false;
            const hasUsage = cpuPercent != null || memoryPercent != null;
            const recommended = server.id === recommendation;
            return <li className={`auto-pinger-server-row${selected ? " is-selected" : ""}${recommended ? " is-recommended" : ""}`} key={server.id}>
              <div className="auto-pinger-server-copy">
                <div className="auto-pinger-server-name-row">
                  <strong>{server.label}</strong>
                  {recommended && <span className="auto-pinger-server-recommended" aria-label="Recommended server with the most reported capacity">Recommended · most headroom</span>}
                  {selected && <span className="auto-pinger-server-selected" aria-label="Selected server">Selected</span>}
                </div>
                <small>{server.id}</small>
              </div>
              <div className="auto-pinger-server-usage" aria-label={`${server.label} resource usage`}>
                {!metricsApplicable
                  ? <div className="auto-pinger-server-usage-unavailable"><span>CPU / RAM</span><strong>Not applicable</strong></div>
                  : hasUsage
                    ? <>
                      <UsageMeter serverLabel={server.label} label="CPU" value={cpuPercent} />
                      <UsageMeter serverLabel={server.label} label="RAM" value={memoryPercent} />
                    </>
                    : <div className="auto-pinger-server-usage-unavailable"><span>CPU / RAM</span><strong>Unavailable</strong></div>}
              </div>
              <div className={`auto-pinger-server-latency is-${check?.status || "checking"}`} aria-label={`${server.label} ${proxyRegion ? "proxy route status" : "latency"}: ${latencyLabel(check, proxyRegion)}`}>
                <span>{proxyRegion ? "Proxy route" : "Latency"}</span>
                <strong>{latencyLabel(check, proxyRegion)}</strong>
                {check?.checkedAt && check.status !== "public_fallback_enabled" && <small>{checkedTime(check.checkedAt)}</small>}
              </div>
              <button
                className="auto-pinger-server-select"
                type="button"
                aria-pressed={selected}
                aria-label={`Select ${server.label}${selected ? ", currently selected" : ""}${recommended ? ", recommended for lowest reported load" : ""}`}
                onClick={() => onChange?.(server.id)}
              >Select</button>
            </li>;
          })}
        </ul>
      </>
      : <p className="auto-pinger-server-list-empty" role="status">{emptyText}</p>}
  </fieldset>;
}
