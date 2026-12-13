const CHART_TYPES = new Set(["bar", "line", "pie", "doughnut", "radar"]);

function safeChartColor(value) {
  const valid = color => typeof color === "string" && color.length <= 64 && /^(?:#[\da-f]{3,8}|[a-z]{1,20}|rgba?\([\d.%\s,]+\)|hsla?\([\d.%\s,deg]+\))$/i.test(color.trim());
  if (Array.isArray(value)) return value.slice(0, 100).map(color => valid(color) ? color.trim() : "#64748b");
  return valid(value) ? value.trim() : "#3b82f6";
}

export function sanitizeInteractiveChart(chart) {
  const type = CHART_TYPES.has(chart?.type) ? chart.type : "bar";
  const labels = Array.isArray(chart?.data?.labels) ? chart.data.labels.slice(0, 100).map(label => String(label ?? "").slice(0, 100)) : [];
  const datasets = Array.isArray(chart?.data?.datasets) ? chart.data.datasets.slice(0, 8).map(dataset => ({
    label: String(dataset?.label || "Series").slice(0, 100),
    data: (Array.isArray(dataset?.data) ? dataset.data : []).slice(0, 100).map(value => Number.isFinite(Number(value)) ? Number(value) : 0),
    backgroundColor: safeChartColor(dataset?.backgroundColor),
    borderColor: safeChartColor(dataset?.borderColor),
    borderWidth: Math.max(0, Math.min(8, Number(dataset?.borderWidth) || 1)),
    ...(typeof dataset?.fill === "boolean" ? { fill: dataset.fill } : {}),
  })) : [];
  return { type, title: String(chart?.title || "").slice(0, 120), data: { labels, datasets } };
}

export function interactiveChartPreview(chart) {
  const spec = sanitizeInteractiveChart(chart);
  const data = JSON.stringify(spec)
    .replace(/[<>&\u2028\u2029]/g, character => ({ "<": "\\u003c", ">": "\\u003e", "&": "\\u0026", "\u2028": "\\u2028", "\u2029": "\\u2029" })[character]);
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'unsafe-inline'; connect-src 'none'; img-src data: blob:; font-src data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{height:100%;margin:0}body{box-sizing:border-box;padding:14px;background:#fff;font-family:system-ui,sans-serif}.chart{height:100%;min-height:340px;position:relative}</style></head><body><div class="chart"><canvas id="chart" role="img" aria-label="Interactive ${spec.type} chart"></canvas></div><script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js" crossorigin="anonymous"></script><script>const spec=${data};if(window.Chart){new Chart(document.getElementById("chart"),{type:spec.type,data:spec.data,options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"nearest",intersect:true},plugins:{legend:{display:true},title:{display:Boolean(spec.title),text:spec.title},tooltip:{enabled:true}},scales:["pie","doughnut","radar"].includes(spec.type)?undefined:{x:{ticks:{color:"#334155"}},y:{beginAtZero:true,ticks:{color:"#334155"}}}}})}else{document.body.textContent="The interactive chart could not load. Use the original artifact download instead."}</script></body></html>`;
}
