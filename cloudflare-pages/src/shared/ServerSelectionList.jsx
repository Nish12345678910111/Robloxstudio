import "./auto-pinger-server-list.css";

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

export default function ServerSelectionList({
  id,
  label = "Ping server",
  servers = [],
  value = "",
  onChange,
  disabled = false,
  emptyText = "No ping server configured",
  latencies = {},
}) {
  const listId = `${id}-options`;

  return <fieldset className="auto-pinger-server-list-field" id={id} disabled={disabled}>
    <legend>{label}</legend>
    {servers.length > 0
      ? <>
        <p className="auto-pinger-server-list-caption">Server response time · refreshed every 2 seconds</p>
        <ul className="auto-pinger-server-list" id={listId} aria-label={`${label} options`}>
          {servers.map(server => {
            const selected = server.id === value;
            const check = latencies[server.id];
            return <li className={`auto-pinger-server-row${selected ? " is-selected" : ""}`} key={server.id}>
              <div className="auto-pinger-server-copy">
                <div className="auto-pinger-server-name-row">
                  <strong>{server.label}</strong>
                  {selected && <span className="auto-pinger-server-selected" aria-label="Selected server">Selected</span>}
                </div>
                <small>{server.id}</small>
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
                aria-label={`Select ${server.label}${selected ? ", currently selected" : ""}`}
                onClick={() => onChange?.(server.id)}
              >Select</button>
            </li>;
          })}
        </ul>
      </>
      : <p className="auto-pinger-server-list-empty" role="status">{emptyText}</p>}
  </fieldset>;
}
