import { useEffect, useMemo, useState } from "react";
import { NISH_DEVTOOLS } from "./nish-devtools-catalog.js";
import { createNishDevToolRouteOptions } from "./nish-devtools-output-routing.js";
import ToolSelectPopup from "./ToolSelectPopup.jsx";

export default function ToolOutputRouter({ currentTool, result, onRoute, disabled = false }) {
  const [destinationSlug, setDestinationSlug] = useState("");
  const options = useMemo(() => createNishDevToolRouteOptions(NISH_DEVTOOLS, currentTool?.slug), [currentTool?.slug]);

  useEffect(() => setDestinationSlug(""), [currentTool?.slug, result]);

  if (!result) return null;
  const destination = options.find(option => option.value === destinationSlug);
  const selectorId = `nd-output-route-${String(currentTool?.slug || "tool").replace(/[^a-z0-9_-]/gi, "-")}`;

  return <section className="nd-output-router" aria-label="Send this result to another tool">
    <div className="nd-output-router-copy">
      <b>Continue in another tool</b>
      <small>Search by tool name, category, or task. The result stays on this device.</small>
    </div>
    <div className="nd-output-router-controls">
      <ToolSelectPopup
        id={selectorId}
        ariaLabel="Tool to open this output in"
        value={destinationSlug}
        options={options}
        onChange={setDestinationSlug}
        placeholder="Search another tool…"
        searchPlaceholder={`Search ${options.length} tools…`}
      />
      <button type="button" onClick={() => onRoute?.(destinationSlug, result)} disabled={disabled || !destination || !onRoute}>
        Open in tool <span aria-hidden="true">→</span>
      </button>
    </div>
  </section>;
}
