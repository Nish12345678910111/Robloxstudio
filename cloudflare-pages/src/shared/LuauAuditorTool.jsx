import { useMemo, useState } from "react";
import BrowserToolGuidance from "./BrowserToolGuidance.jsx";
import { getBrowserToolSeo } from "./browser-tools-catalog.js";
import { usePageMeta } from "./usePageMeta.js";
import "./browser-tools.css";
import "./luau-auditor.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const SAMPLE = `-- ServerScriptService/Example.server.lua
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local HttpService = game:GetService("HttpService")
local event = ReplicatedStorage:WaitForChild("PurchaseRequest")

while true do
    task.wait(1)
    print("Checking server state")
end

event.OnServerEvent:Connect(function(player, itemId, price)
    -- Validate itemId, price, ownership, and rate limits on the server.
    local saved, message = pcall(function()
        return game:GetService("DataStoreService"):GetDataStore("Inventory"):SetAsync(player.UserId, itemId)
    end)
    if not saved then warn(message) end
    local response = HttpService:GetAsync("https://example.com/status")
    print(player.Name, itemId, price, response)
end)

local generated = loadstring("print('review dynamic code')")()`;

function LuauAuditorTool({ route }) {
  const metadata = useMemo(() => getBrowserToolSeo(route), [route]);
  usePageMeta(metadata);
  const [source, setSource] = useState("");
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function audit(value = source) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { auditLuauSource } = await import("./luau-auditor.js");
      setReport(auditLuauSource(value));
      setNotice("Audit complete in this browser tab. Review every suggestion in context.");
    } catch (reason) {
      setReport(null);
      setError(reason?.message || "The audit could not run. Check the source and retry.");
    } finally {
      setBusy(false);
    }
  }

  async function copyReport() {
    if (!report) return;
    const text = [
      `${route.title} — Static review`,
      `Lines: ${report.lines}`,
      `Findings: ${report.findings.length} (high ${report.counts.high}, medium ${report.counts.medium}, info ${report.counts.info})`,
      "",
      ...report.findings.map(item => `[${item.severity.toUpperCase()}] Line ${item.line}: ${item.title}\n${item.guidance}\n> ${item.snippet}`),
      "",
      report.note,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Audit report copied to the clipboard.");
      setError("");
    } catch {
      setError("Clipboard access is unavailable. Select the findings and copy them manually.");
    }
  }

  const updateSource = value => {
    setSource(value);
    setReport(null);
    setError("");
    setNotice("");
  };

  return <div className="luau-auditor-page">
    <header className="luau-auditor-topbar"><a href="/home">← Nish Productions</a><span>ROBLOX STUDIO · BROWSER-ONLY</span><a href="/home/productions">All Productions ↗</a></header>
    <main className="luau-auditor-main">
      <section className="luau-auditor-hero">
        <p className="browser-tools-eyebrow">ROBLOX · STATIC REVIEW</p>
        <h1>{route.title}</h1>
        <p>{route.description} The source is scanned locally and is not submitted to an external service.</p>
        <div className="luau-auditor-badges"><span>Browser-processed</span><span>No Nish processing proxy</span><span>Static checks only</span><span>Never executes code</span></div>
      </section>

      <section className="luau-auditor-workspace" aria-label="Luau source audit workspace">
        <div className="luau-auditor-input-panel">
          <div className="luau-auditor-panel-heading"><div><span>STEP 1</span><h2>Paste Luau source</h2></div><small>{source.length.toLocaleString()} / 100,000 characters</small></div>
          <textarea aria-label="Luau source code" value={source} onChange={event => updateSource(event.target.value)} maxLength={100_000} spellCheck="false" placeholder={'-- Paste a Roblox Script or LocalScript\nlocal Players = game:GetService("Players")\n...'} />
          <div className="luau-auditor-actions">
            <button type="button" onClick={() => { updateSource(SAMPLE); void audit(SAMPLE); }} disabled={busy}>Load sample</button>
            <button type="button" className="is-primary" onClick={() => void audit()} disabled={busy || !source.trim()}>{busy ? "Scanning locally…" : "Audit Luau"}</button>
            <button type="button" onClick={() => { updateSource(""); setReport(null); }}>Clear</button>
          </div>
          <p className="luau-auditor-privacy">No code is executed, saved, uploaded, or sent to a service. This is a lightweight static pass, not a Luau parser.</p>
        </div>

        <div className="luau-auditor-results" aria-live="polite">
          <div className="luau-auditor-panel-heading"><div><span>STEP 2</span><h2>Review findings</h2></div>{report && <button type="button" onClick={() => void copyReport()}>Copy report</button>}</div>
          {error && <div className="luau-auditor-message is-error" role="alert"><p>{error}</p><button type="button" onClick={() => void audit()} disabled={busy || !source.trim()}>Retry audit</button></div>}
          {notice && !error && <p className="luau-auditor-message is-success" role="status">{notice}</p>}
          {report ? <>
            <div className="luau-auditor-counts"><span><b>{report.counts.high}</b> High</span><span><b>{report.counts.medium}</b> Review</span><span><b>{report.counts.info}</b> Notes</span><span><b>{report.lines}</b> Lines</span></div>
            {report.findings.length ? <ol className="luau-auditor-findings">{report.findings.map((finding, index) => <li className={`severity-${finding.severity}`} key={`${finding.id}-${finding.line}-${index}`}>
              <div><span>{finding.severity.toUpperCase()}</span><b>Line {finding.line} · {finding.title}</b></div>
              <code>{finding.snippet}</code><p>{finding.guidance}</p>
            </li>)}</ol> : <div className="luau-auditor-clean"><b>No matching patterns found</b><p>A clean scan is not proof of safety. Check your code in Roblox Studio and review every server boundary.</p></div>}
            <p className="luau-auditor-disclaimer">{report.note}</p>
          </> : !error && <div className="luau-auditor-empty"><span>⌘</span><b>Your static review will appear here</b><p>Paste source or load the sample, then run the checks.</p></div>}
        </div>
      </section>
      <BrowserToolGuidance route={route} />
      <footer className="luau-auditor-footer"><a href="/home/productions">← All Productions</a><span>Static analysis in this browser · No Nish processing proxy</span><LegalPolicyLinks /></footer>
    </main>
  </div>;
}

export default LuauAuditorTool;
