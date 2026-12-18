import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileDropzone, useObjectUrl } from "./NishDevToolsWorkspaces.jsx";
import IsolatedSandboxFrame from "./IsolatedSandboxFrame.jsx";
import { formatBytes } from "./nish-devtools-core.js";
import { csvParse } from "./nish-devtools-expanded-utils.js";
import ToolSelectPopup from "./ToolSelectPopup.jsx";
import CsvTableEditor from "./nish-devtools-replacement-table.jsx";
import { calculateReplacementPreview, runReplacementTool } from "./nish-devtools-replacement-processor.js";
import "./nish-devtools-replacement.css";

const SOURCE_LABELS = {
  "json-formatter-validator-tree": "JSON source",
  "json-to-csv-excel-converter": "JSON or CSV source",
  "csv-viewer-editor-online": "CSV or TSV data",
  "jwt-decoder-debugger": "JWT token (header.payload.signature)",
  "regex-tester-debugger-live": "Sample text to test",
  "text-code-diff-checker": "Version A (the comparison uses both panes)",
  "base64-encode-decode-file": "Text or Base64 content",
  "url-encode-decode-parser": "URL or text to transform",
  "html-css-js-minifier-beautifier": "Source code",
  "markdown-live-preview-editor": "Markdown source",
  "sql-formatter-beautifier": "SQL source (formatted, never executed)",
  "xml-yaml-json-converter": "XML, YAML, or JSON source",
  "unix-timestamp-epoch-converter": "Unix timestamp",
  "sha256-md5-hash-generator": "Text to hash (or choose a local file)",
  "color-converter-hex-rgb-hsl": "HEX, RGB, or HSL color",
  "svg-optimizer-png-converter": "SVG markup (or choose a local SVG file)",
  "ascii-unicode-html-entities": "Text to inspect or convert",
  "slug-url-generator": "Page title or phrase",
  "json-to-typescript-python": "Sample JSON object",
  "curl-to-code-converter": "cURL command",
  "aes-text-encrypt-decrypt": "Plain text to encrypt, or the encrypted JSON envelope to decrypt",
  "har-http-log-viewer": "HAR JSON (or choose a local .har file)",
  "text-to-speech-voice-reader": "Text to read aloud",
  "voice-dictation-notepad": "Dictated text appears here; you can edit it",
};

const INPUT_EXAMPLES = {
  "json-formatter-validator-tree": "{\n  \"name\": \"Ada\",\n  \"scores\": [95, 88],\n  \"active\": true\n}",
  "json-to-csv-excel-converter": "[{\"name\":\"Ada\",\"score\":95},{\"name\":\"Lin\",\"score\":88}]",
  "csv-viewer-editor-online": "name,score\nAda,95\nLin,88",
  "regex-tester-debugger-live": "Match words, dates like 2026-12-12, and email@example.com.",
  "text-code-diff-checker": "Heading\nOld line\nKeep this line",
  "base64-encode-decode-file": "Hello, browser tools!",
  "url-encode-decode-parser": "https://example.com/search?q=browser+tools&lang=en#results",
  "html-css-js-minifier-beautifier": "const greeting = (name) => {\n  return `Hello, ${name}!`;\n};",
  "markdown-live-preview-editor": "# Notes\n\nA **safe preview** with `inline code`.\n\n- Local editor\n- No upload",
  "sql-formatter-beautifier": "select name, score from students where score >= 80 order by score desc;",
  "xml-yaml-json-converter": "{\n  \"name\": \"Ada\",\n  \"active\": true\n}",
  "unix-timestamp-epoch-converter": "1765500000",
  "color-converter-hex-rgb-hsl": "#5b7cfa",
  "svg-optimizer-png-converter": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"160\" height=\"100\"><rect width=\"160\" height=\"100\" rx=\"16\" fill=\"#536dfe\"/><circle cx=\"80\" cy=\"50\" r=\"24\" fill=\"white\"/></svg>",
  "ascii-unicode-html-entities": "Hello, café! 🌍",
  "slug-url-generator": "A Useful Browser Tool for Busy People",
  "json-to-typescript-python": "{\n  \"id\": 7,\n  \"name\": \"Ada\",\n  \"active\": true\n}",
  "curl-to-code-converter": "curl -X GET 'https://api.example.com/items' -H 'Accept: application/json'",
  "har-http-log-viewer": "{\"log\":{\"entries\":[]}}",
  "text-to-speech-voice-reader": "Hello! Type a short passage and press Speak.",
};

const NEEDS_FILE = new Set([
  "pdf-merge-combine", "pdf-split-extract-pages", "pdf-rotate-delete-pages", "pdf-to-jpg-png-images", "images-to-pdf-maker",
  "image-compressor-kb-target", "passport-photo-maker-sheet", "image-resizer-pixels-cm", "image-crop-rotate-flip",
  "heic-png-jpg-webp-converter", "photo-background-remover-wand", "screenshot-beautifier-mockup", "photo-collage-grid-builder",
  "exif-metadata-viewer-remover", "color-picker-from-image", "zip-file-extractor-creator", "video-to-mp3-audio-extractor",
]);

const CALCULATOR_SLUGS = new Set([
  "unit-converter-all-in-one", "currency-exchange-calculator", "date-difference-days-counter", "time-zone-meeting-planner",
  "salary-hourly-paycheck-calc", "mortgage-home-loan-calc", "roi-profit-margin-calc", "discount-black-friday-calc",
  "grade-marks-percentage-calc", "gpa-target-final-exam-calc", "calorie-macro-tdee-calc", "water-intake-hydration-calc",
  "sleep-cycle-bedtime-calc", "fuel-mileage-trip-cost-calc", "concrete-paint-area-calc", "fraction-decimal-percent-calc",
  "quadratic-equation-solver", "statistics-mean-median-mode", "probability-combinations-calc", "scientific-graphing-plotter",
]);

const UNIT_CHOICES = {
  Length: ["Meter", "Kilometer", "Centimeter", "Millimeter", "Mile", "Foot", "Inch"],
  Mass: ["Kilogram", "Gram", "Pound"],
  Temperature: ["Celsius", "Fahrenheit"],
  Area: ["Square meter", "Square foot", "Square kilometer", "Acre"],
  Volume: ["Liter", "Milliliter", "Gallon"],
  Speed: ["m/s", "km/h", "mph"],
  "Digital storage": ["Byte", "KiB", "MiB", "GiB", "kB", "MB"],
};

function ControlField({ tool, control, options, setOption }) {
  const id = `nr-${tool.slug}-${control.key}`;
  const value = options[control.key] ?? control.initial ?? "";
  const type = tool.slug === "aes-text-encrypt-decrypt" && control.key === "password" ? "password" : control.type;
  if (type === "checkbox") return <label className="nr-control nr-checkbox" htmlFor={id}><span>{control.label}</span><input id={id} type="checkbox" checked={Boolean(value)} onChange={event => setOption(control.key, event.target.checked)} /><i aria-hidden="true" /></label>;
  if (type === "select") return <div className="nr-control"><span>{control.label}</span><ToolSelectPopup id={id} ariaLabel={control.label} value={String(value)} options={control.values} onChange={nextValue => setOption(control.key, nextValue)} /></div>;
  if (type === "textarea") return <label className="nr-control nr-control-wide" htmlFor={id}><span>{control.label}</span><textarea id={id} rows={control.key === "javascript" ? 7 : 4} value={String(value)} onChange={event => setOption(control.key, event.target.value)} spellCheck="false" /></label>;
  const inputType = ["color", "date", "time", "password", "range"].includes(type) ? type : type === "number" ? "number" : "text";
  return <label className={`nr-control${inputType === "range" ? " nr-range" : ""}`} htmlFor={id}><span>{control.label}{inputType === "range" && <output>{value}</output>}</span><input id={id} type={inputType} value={String(value)} min={control.min} max={control.max} step={control.step} autoComplete={inputType === "password" ? "new-password" : "off"} onChange={event => setOption(control.key, ["number", "range"].includes(inputType) ? Number(event.target.value) : event.target.value)} /></label>;
}

function Controls({ tool, options, setOption, omit = [] }) {
  const fields = (tool.controls || []).filter(control => !omit.includes(control.key));
  if (!fields.length) return null;
  return <div className="nr-controls">{fields.map(control => <ControlField key={control.key} tool={tool} control={control} options={options} setOption={setOption} />)}</div>;
}

function SourceEditor({ slug, input, onInputChange, label, placeholder, rows = 8, disabled = false }) {
  const text = input ?? "";
  return <label className="nr-source-field"><span><b>{label || SOURCE_LABELS[slug] || "Source text"}</b><small>{text.length.toLocaleString()} characters · processed in this tab</small></span><textarea value={text} onChange={event => onInputChange(event.target.value)} placeholder={placeholder ?? INPUT_EXAMPLES[slug] ?? `Enter ${label || SOURCE_LABELS[slug] || "text"}…`} rows={rows} spellCheck="false" disabled={disabled} autoComplete="off" /></label>;
}

function ToolFrame({ tool, children, aside, outputPanel, error, working, onRun, onClear, actionLabel = "Process locally", runDisabled = false, clearDisabled = false, showActions = true }) {
  return <div className="nd-workspace-grid nr-workspace">
    <section className="nd-panel nr-panel">
      <div className="nd-panel-head"><div><span className="nd-step-label">Browser-only workspace</span><h2>{tool.title}</h2></div><span className="nr-local-badge"><i /> On this device</span></div>
      <p className="nr-description">{tool.description}</p>
      {children}
      {showActions && <div className="nd-action-row nr-actions"><button type="button" className="nd-run-button" onClick={onRun} disabled={working || runDisabled}>{working ? "Working…" : actionLabel}<span aria-hidden="true">→</span></button><button type="button" className="nd-quiet-button" onClick={onClear} disabled={working || clearDisabled}>Clear</button></div>}
      {error && <p className="nd-inline-message is-error" role="alert">{error}</p>}
    </section>
    <section className="nd-panel nr-panel nr-preview-panel">
      <div className="nd-panel-head"><div><span className="nd-step-label">Step 2</span><h2>{aside?.title || "Preview & results"}</h2></div>{aside?.badge && <span className="nr-small-badge">{aside.badge}</span>}</div>
      {aside?.content || <p className="nr-muted">Your local preview and downloadable result will appear here.</p>}
      {outputPanel}
    </section>
  </div>;
}

function MetricGrid({ data }) {
  if (!data) return <p className="nr-muted">Adjust the fields to calculate a result.</p>;
  const entries = Object.entries(data).filter(([key, value]) => !["plots", "histogram", "subjects", "note"].includes(key) && (typeof value !== "object" || value === null));
  const label = key => key.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, char => char.toUpperCase());
  return <div className="nr-metric-grid" aria-live="polite">{entries.map(([key, value]) => <div className="nr-metric" key={key}><small>{label(key)}</small><b>{typeof value === "number" ? value.toLocaleString(undefined, { maximumFractionDigits: 4 }) : String(value)}</b></div>)}</div>;
}

function Chart({ plots, histogram }) {
  if (Array.isArray(plots) && plots.length) {
    const all = plots.flatMap(plot => plot.points || []);
    if (!all.length) return <p className="nr-muted">No points fall in the selected graph range.</p>;
    const minX = Math.min(...all.map(point => point.x)), maxX = Math.max(...all.map(point => point.x));
    const minY = Math.min(...all.map(point => point.y)), maxY = Math.max(...all.map(point => point.y));
    const x = value => 18 + (value - minX) / (maxX - minX || 1) * 564;
    const y = value => 164 - (value - minY) / (maxY - minY || 1) * 144;
    return <div className="nr-chart-wrap"><svg viewBox="0 0 600 180" role="img" aria-label="Calculated graph preview"><path d="M18 164H582M18 20V164" stroke="currentColor" opacity=".25" />{plots.map((plot, index) => <polyline key={`${plot.expression}-${index}`} fill="none" stroke={plot.color || ["#71a7ff", "#5de0be", "#f6a86d"][index % 3]} strokeWidth="3" strokeLinejoin="round" points={(plot.points || []).map(point => `${x(point.x)},${y(point.y)}`).join(" ")} />)}</svg><small>{plots.map(plot => plot.expression).join(" · ")}</small></div>;
  }
  if (Array.isArray(histogram) && histogram.length) {
    const max = Math.max(1, ...histogram.map(bin => bin.count));
    return <div className="nr-histogram" aria-label="Histogram">{histogram.map((bin, index) => <div key={index} title={`${bin.start}–${bin.end}: ${bin.count}`}><i style={{ height: `${Math.max(5, bin.count / max * 100)}%` }} /><small>{bin.count}</small></div>)}</div>;
  }
  return null;
}

function CalculatorWorkspace({ tool, options, setOption, onRun, onClear, working, error, outputPanel }) {
  const set = (key, value) => {
    if (tool.slug === "unit-converter-all-in-one" && key === "family") {
      const units = UNIT_CHOICES[value] || UNIT_CHOICES.Length;
      setOption("family", value); setOption("fromUnit", units[0]); setOption("toUnit", units[1] || units[0]); return;
    }
    setOption(key, value);
  };
  const data = useMemo(() => {
    try { return calculateReplacementPreview(tool.slug, options); } catch { return null; }
  }, [tool.slug, options]);
  const controls = tool.slug === "unit-converter-all-in-one" ? (tool.controls || []).map(control => control.key === "fromUnit" || control.key === "toUnit" ? { ...control, values: UNIT_CHOICES[options.family] || UNIT_CHOICES.Length } : control) : null;
  const subjects = data?.subjects;
  return <ToolFrame tool={tool} onRun={onRun} onClear={onClear} working={working} error={error} actionLabel="Save calculation" outputPanel={outputPanel} aside={{ title: tool.slug === "scientific-graphing-plotter" || tool.slug === "quadratic-equation-solver" ? "Live graph" : tool.slug === "statistics-mean-median-mode" ? "Distribution preview" : "Live result", badge: "Updates as you type", content: <><MetricGrid data={data} /><Chart plots={data?.plots} histogram={data?.histogram} />{subjects?.length > 0 && <div className="nr-table-wrap"><table><thead><tr><th>Subject</th><th>Marks</th><th>Percent</th></tr></thead><tbody>{subjects.map(row => <tr key={row.subject}><td>{row.subject}</td><td>{row.earned}/{row.possible}</td><td>{row.percent}%</td></tr>)}</tbody></table></div>}{data?.note && <p className="nr-note">{data.note}</p>}</> }}>
    <div className="nr-live-indicator"><span /> Calculation is local and updates immediately</div>
    <div className="nr-controls">{(controls || tool.controls || []).map(control => <ControlField key={control.key} tool={tool} control={control} options={options} setOption={set} />)}</div>
    {tool.slug === "currency-exchange-calculator" && <p className="nr-note">Exchange rates are entered manually. This calculator does not fetch live rates.</p>}
    {["calorie-macro-tdee-calc", "water-intake-hydration-calc"].includes(tool.slug) && <p className="nr-note">Planning estimates only—not medical, nutrition, tax, lending, or engineering advice.</p>}
  </ToolFrame>;
}

function ResultText({ result, empty = "Run the tool to generate a local result." }) {
  if (!result) return <p className="nr-muted">{empty}</p>;
  return <pre className="nr-output-text">{result.text || result.filename || "Created a local binary file."}</pre>;
}

function SignaturePad({ options, setOption, onLocalResult }) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const point = event => { const rect = event.currentTarget.getBoundingClientRect(); return { x: (event.clientX - rect.left) * event.currentTarget.width / rect.width, y: (event.clientY - rect.top) * event.currentTarget.height / rect.height }; };
  const begin = event => { const canvas = canvasRef.current, ctx = canvas?.getContext("2d"); if (!ctx) return; event.currentTarget.setPointerCapture(event.pointerId); const p = point(event); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.strokeStyle = options.ink || "#172033"; ctx.lineWidth = Number(options.strokeWidth || 4); ctx.lineCap = "round"; ctx.lineJoin = "round"; drawing.current = true; };
  const move = event => { if (!drawing.current) return; const ctx = canvasRef.current?.getContext("2d"); if (!ctx) return; const p = point(event); ctx.lineTo(p.x, p.y); ctx.stroke(); setHasInk(true); };
  const clear = () => { const canvas = canvasRef.current; canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height); setHasInk(false); };
  const save = () => { const source = canvasRef.current; if (!source) return; const canvas = document.createElement("canvas"); canvas.width = source.width; canvas.height = source.height; const ctx = canvas.getContext("2d"); if (!options.transparent) { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height); } ctx.drawImage(source, 0, 0); canvas.toBlob(blob => { if (blob) onLocalResult({ blob, filename: "signature.png", mediaType: "image/png", text: options.transparent ? "Transparent signature image created locally." : "White-background signature image created locally." }); }, "image/png"); };
  return <div className="nr-signature"><Controls tool={{ slug: "digital-signature-pad", controls: [{ key: "ink", label: "Ink color", type: "color", initial: "#172033" }, { key: "strokeWidth", label: "Pen width", type: "range", initial: 4, min: 1, max: 14, step: 1 }, { key: "transparent", label: "Transparent background", type: "checkbox", initial: true }] }} options={options} setOption={setOption} /><canvas ref={canvasRef} width="1000" height="360" aria-label="Draw your signature here" onPointerDown={begin} onPointerMove={move} onPointerUp={() => { drawing.current = false; }} onPointerCancel={() => { drawing.current = false; }} /><div className="nr-inline-actions"><button className="nd-quiet-button" type="button" onClick={clear}>Clear signature</button><button className="nd-run-button" type="button" onClick={save} disabled={!hasInk}>Export transparent PNG</button></div><small>Draw with a mouse, stylus, or finger. The signature stays in this tab.</small></div>;
}

function CitationWorkspace({ tool, options, setOption, onRun, onClear, working, error, outputPanel }) {
  const data = useMemo(() => { try { return calculateReplacementPreview(tool.slug, options); } catch { return null; } }, [tool.slug, options]);
  return <ToolFrame tool={tool} onRun={onRun} onClear={onClear} working={working} error={error} actionLabel="Export citation" outputPanel={outputPanel} aside={{ title: "Citation preview", content: <div className="nr-citation-preview">{data?.citation || "Fill in the source fields to preview a citation."}</div> }}><Controls tool={tool} options={options} setOption={setOption} /><p className="nr-note">Check the source type and your institution’s citation rules before submitting.</p></ToolFrame>;
}

function DocumentWorkspace(props) {
  const { tool, input, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onInputChange, onRun, onClear, working, error, outputPanel, onLocalResult } = props;
  const signature = tool.slug === "digital-signature-pad";
  const isCitation = tool.slug === "citation-apa-mla-generator";
  const needsFiles = NEEDS_FILE.has(tool.slug);
  const imagePdf = tool.slug === "images-to-pdf-maker";
  const multiple = Boolean(tool.multiple || imagePdf);
  const docFileAccept = imagePdf ? "image/*" : ".pdf,application/pdf";
  if (signature) return <ToolFrame tool={tool} onRun={onRun} onClear={onClear} working={working} error={error} showActions={false} aside={{ title: "Your signature", content: <p className="nr-muted">Draw in the pad, then export a transparent PNG. It is not sent to a server.</p> }}><SignaturePad options={options} setOption={setOption} onLocalResult={onLocalResult} /></ToolFrame>;
  if (isCitation) return <CitationWorkspace {...props} />;
  const invoice = tool.slug === "invoice-generator-pdf";
  const resume = tool.slug === "resume-builder-ats-pdf";
  const lines = String(options.items || "Service, 1, 500").split(/\r?\n/).map(line => line.split(",").map(part => part.trim())).filter(row => row[0]);
  return <ToolFrame tool={tool} onRun={onRun} onClear={onClear} working={working} error={error} actionLabel={invoice || resume ? "Create ATS-friendly PDF" : "Process documents locally"} runDisabled={needsFiles && files.length === 0} outputPanel={outputPanel} aside={{ title: invoice ? "Invoice preview" : resume ? "Resume preview" : imagePdf ? "Page order" : "Selected documents", content: <>
    {needsFiles && <div className="nr-file-summary">{files.length ? files.map((file, index) => <div key={`${file.name}-${index}`}><b>{String(index + 1).padStart(2, "0")}</b><span>{file.name}</span><small>{formatBytes(file.size)}</small></div>) : <p className="nr-muted">Choose local {imagePdf ? "images" : "PDFs"} to preview the page order.</p>}</div>}
    {invoice && <article className="nr-paper"><small>{options.business || "Business name"} · INVOICE {options.invoiceNumber || "INV-1001"}</small><h3>{options.customer || "Customer"}</h3><p>{options.invoiceDate || "Invoice date"} · {options.email || "Email"}</p><table><tbody>{lines.map(([name, quantity, unit], index) => <tr key={index}><td>{name}</td><td>{quantity || 1} × {unit || 0}</td><td>{(Number(quantity || 1) * Number(unit || 0)).toFixed(2)}</td></tr>)}</tbody></table><b>{options.currency || "INR"} {Math.max(0, lines.reduce((sum, [, quantity, unit]) => sum + (Number(quantity || 1) * Number(unit || 0)), 0) * (1 + Number(options.taxPercent || 0) / 100) - Number(options.discount || 0)).toFixed(2)}</b></article>}
    {resume && <article className="nr-paper nr-resume-preview"><h3>{options.name || "Your name"}</h3><b>{options.role || "Target role"}</b><p>{[options.email, options.phone, options.location].filter(Boolean).join(" · ")}</p>{["summary", "experience", "education", "skills"].map(key => <section key={key}><small>{key.toUpperCase()}</small><p>{options[key] || "Add details in the form to preview this section."}</p></section>)}</article>}
    {!needsFiles && !invoice && !resume && <p className="nr-muted">Text and layout are embedded in a local PDF. Review the download before sharing.</p>}
  </> }}>
    {needsFiles && <FileDropzone files={files} accept={docFileAccept} multiple={multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />}
    <Controls tool={tool} options={options} setOption={setOption} />
    {invoice && <p className="nr-note">Line items: one per line as description, quantity, unit price. Tax and discount are simple estimates.</p>}
    {resume && <p className="nr-note">Use concise headings and plain text for ATS readability; review the PDF before sending.</p>}
    {imagePdf && <p className="nr-note">Files are rendered into image pages locally. Large image sets can require substantial memory.</p>}
  </ToolFrame>;
}

function useFileUrls(files) {
  const [urls, setUrls] = useState([]);
  useEffect(() => { const next = (files || []).map(file => URL.createObjectURL(file)); setUrls(next); return () => next.forEach(url => URL.revokeObjectURL(url)); }, [files]);
  return urls;
}

function QRPreview({ value, options, logo }) {
  const canvasRef = useRef(null);
  const [message, setMessage] = useState("Enter text or a URL for the QR preview.");
  useEffect(() => {
    let active = true;
    if (!value?.trim() || !canvasRef.current) { setMessage("Enter text or a URL for the QR preview."); return undefined; }
    (async () => { try { const mod = await import("qrcode"), QR = mod.default || mod; await QR.toCanvas(canvasRef.current, value, { width: 320, margin: Number(options.margin || 4), color: { dark: options.darkColor || "#111827", light: options.lightColor || "#ffffff" } }); if (active) setMessage(logo ? "Scan-test the code after adding a logo." : "Local QR preview · scan-test before printing."); } catch (error) { if (active) setMessage(error.message || "Could not draw the preview."); } })();
    return () => { active = false; };
  }, [value, options.margin, options.darkColor, options.lightColor, logo]);
  return <div className="nr-qr-preview"><canvas ref={canvasRef} width="320" height="320" aria-label="QR code preview" /><p>{message}</p></div>;
}

function ImageWorkspace(props) {
  const { tool, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onInputChange, input, onRun, onClear, working, error, outputPanel } = props;
  const urls = useFileUrls(files);
  const first = files[0];
  const imgRef = useRef(null);
  const [sample, setSample] = useState(null);
  const isQr = tool.slug === "qr-code-generator-logo";
  const isColorPicker = tool.slug === "color-picker-from-image";
  const isExif = tool.slug === "exif-metadata-viewer-remover";
  const isCollage = tool.slug === "photo-collage-grid-builder";
  const accept = tool.slug === "qr-code-generator-logo" || tool.slug === "favicon-generator-all-sizes" ? "image/*" : "image/*";
  const pickColor = event => {
    const image = imgRef.current; if (!image?.naturalWidth) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(image.naturalWidth - 1, Math.floor((event.clientX - rect.left) / rect.width * image.naturalWidth)));
    const y = Math.max(0, Math.min(image.naturalHeight - 1, Math.floor((event.clientY - rect.top) / rect.height * image.naturalHeight)));
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true }); ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixel = ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data;
    const hex = `#${[...pixel].slice(0, 3).map(v => v.toString(16).padStart(2, "0")).join("")}`;
    setSample({ x, y, hex }); setOption("sampleX", x); setOption("sampleY", y);
  };
  const imageObjects = files.map((file, index) => ({ file, url: urls[index] }));
  return <ToolFrame tool={tool} onRun={onRun} onClear={onClear} working={working} error={error} actionLabel={isExif ? (options.action?.startsWith("Inspect") ? "Inspect metadata" : "Export clean copy") : isColorPicker ? "Sample selected pixel" : isQr ? "Create QR code" : "Process image locally"} runDisabled={NEEDS_FILE.has(tool.slug) && !files.length || isQr && !String(options.qrText || "").trim()} outputPanel={outputPanel} aside={{ title: isQr ? "QR preview" : isColorPicker ? "Pixel sampler" : isCollage ? "Collage layout" : "Image preview", content: <>
    {isQr && <QRPreview value={options.qrText || ""} options={options} logo={first} />}
    {isColorPicker && (first ? <><div className="nr-image-stage nr-sample-stage" onClick={pickColor}><img ref={imgRef} src={urls[0]} alt="Click anywhere on this local image to sample its color" /><span>Click image to sample a pixel</span></div>{sample && <div className="nr-color-sample"><i style={{ background: sample.hex }} /><b>{sample.hex.toUpperCase()}</b><small>Pixel {sample.x}, {sample.y} · sample with the Run button to save details</small></div>}</> : <p className="nr-muted">Choose an image, then click a pixel to sample its color.</p>)}
    {isCollage && imageObjects.length > 0 && <div className="nr-collage-preview" style={{ gridTemplateColumns: `repeat(${String(options.layout || "Auto grid").startsWith("3") ? 3 : 2}, minmax(0, 1fr))`, gap: `${Number(options.gap || 12)}px`, background: options.background || "#fff" }}>{imageObjects.map(item => <img key={item.file.name + item.file.lastModified} src={item.url} alt={`Collage tile: ${item.file.name}`} style={{ borderRadius: `${Number(options.cornerRadius || 8)}px` }} />)}</div>}
    {!isQr && !isColorPicker && !isCollage && first && <div className={`nr-image-stage${tool.slug === "screenshot-beautifier-mockup" ? " nr-mockup-stage" : ""}`} style={tool.slug === "screenshot-beautifier-mockup" ? { background: options.background, padding: `${Math.max(8, Number(options.padding || 48) / 3)}px` } : undefined}><img src={urls[0]} alt={`Preview of ${first.name}`} /><small>{first.name} · {first.type || "unknown image type"} · {formatBytes(first.size)}</small></div>}
    {!first && !isQr && <p className="nr-muted">Choose a local image to preview pixels, dimensions, or the output layout.</p>}
    {isExif && <p className="nr-note">Common JPEG EXIF tags only. A clean-copy export removes metadata by re-encoding the image.</p>}
    {tool.slug === "photo-background-remover-wand" && <p className="nr-note">The tool samples the four image corners as background. Review fine edges in the exported PNG.</p>}
  </> }}>
    {isQr && <Controls tool={tool} options={options} setOption={setOption} omit={["qrText"]} />}
    {isQr && <label className="nr-control nr-control-wide"><span>Text or URL encoded in this QR</span><input type="text" value={String(options.qrText || "")} onChange={event => setOption("qrText", event.target.value)} placeholder="https://example.com" /></label>}
    <FileDropzone files={files} accept={accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />
    {!isQr && <Controls tool={tool} options={options} setOption={setOption} />}
    {tool.slug === "passport-photo-maker-sheet" && <p className="nr-note">Passport dimensions and background rules differ by country. Verify the required specification before printing.</p>}
    {tool.slug === "image-compressor-kb-target" && <p className="nr-note">The target size is a best effort; the browser may not support every selected output format.</p>}
    {tool.slug === "heic-png-jpg-webp-converter" && <p className="nr-note">HEIC decoding depends on native browser support. No external conversion service is used.</p>}
  </ToolFrame>;
}

function useLivePreview({ slug, input, files, options, enabled = true }) {
  const [state, setState] = useState({ output: null, error: "" });
  useEffect(() => {
    if (!enabled || !input && !["cron-expression-generator", "uuid-guid-generator-bulk", "mock-json-api-data-generator", "http-status-codes-cheatsheet", "git-command-cheatsheet-builder", "docker-compose-yaml-generator", "nginx-htaccess-redirect-gen", "github-readme-badge-maker", "chmod-calculator-linux", "curl-to-code-converter", "number-base-binary-hex-calc", "ip-subnet-cidr-calculator", "meta-tags-og-card-generator", "robots-txt-sitemap-generator", "color-converter-hex-rgb-hsl", "css-box-shadow-gradient-gen", "css-flexbox-grid-generator", "favicon-generator-all-sizes", "sql-in-browser-csv-query"].includes(slug)) { setState({ output: null, error: "" }); return undefined; }
    let active = true;
    const timer = window.setTimeout(async () => {
      try { const output = await runReplacementTool(slug, input, files, options); if (active) setState({ output, error: "" }); }
      catch (error) { if (active) setState({ output: null, error: String(error.message || "Enter valid input to preview the result.") }); }
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [slug, input, files, options, enabled]);
  return state;
}

function JsonTree({ value, name = "root", depth = 0 }) {
  if (depth > 12) return <li><span>{name}</span><b>Nested data truncated</b></li>;
  if (value === null || typeof value !== "object") return <li><span>{name}</span><b>{JSON.stringify(value)}</b></li>;
  const entries = Array.isArray(value) ? value.map((item, index) => [String(index), item]) : Object.entries(value);
  return <li><details open={depth < 1}><summary>{name} <small>{Array.isArray(value) ? `Array(${entries.length})` : `Object(${entries.length})`}</small></summary><ul>{entries.slice(0, 200).map(([key, item]) => <JsonTree key={`${depth}-${key}`} name={key} value={item} depth={depth + 1} />)}</ul></details></li>;
}

function decodeJwt(token) {
  const parts = String(token || "").trim().replace(/^Bearer\s+/i, "").split(".");
  if (parts.length !== 3) throw new Error("A JWT has three dot-separated sections.");
  const decode = part => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(part.length / 4) * 4, "=")), char => char.charCodeAt(0))));
  return { header: decode(parts[0]), payload: decode(parts[1]), signatureBytes: atob(parts[2].replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(parts[2].length / 4) * 4, "=")).length };
}

function safeMarkdown(text) {
  return String(text || "").split(/\r?\n/).map((line, index) => {
    const heading = line.match(/^(#{1,4})\s+(.*)$/); if (heading) { const Tag = `h${heading[1].length + 1}`; return <Tag key={index}>{heading[2]}</Tag>; }
    if (/^\s*[-*+]\s+/.test(line)) return <p key={index} className="nr-list-line">• {line.replace(/^\s*[-*+]\s+/, "")}</p>;
    if (/^>\s?/.test(line)) return <blockquote key={index}>{line.replace(/^>\s?/, "")}</blockquote>;
    return line ? <p key={index}>{line}</p> : <br key={index} />;
  });
}

function UrlParts({ input }) {
  try { const url = new URL(input); return <div className="nr-url-parts">{[["Protocol", url.protocol], ["Host", url.host], ["Path", url.pathname], ["Query", [...url.searchParams].map(([k, v]) => `${k} = ${v}`).join(" · ") || "—"], ["Fragment", url.hash || "—"]].map(([key, value]) => <div key={key}><small>{key}</small><b>{value}</b></div>)}</div>; }
  catch { return <p className="nr-muted">Enter a complete URL to inspect its parts.</p>; }
}

function CodeWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel, result } = props;
  const slug = tool.slug;
  const fileUrls = useFileUrls(files);
  const live = useLivePreview({ slug, input: slug === "text-code-diff-checker" ? String(options.leftText || input) : input, files, options, enabled: !["har-http-log-viewer", "sha256-md5-hash-generator", "aes-text-encrypt-decrypt"].includes(slug) });
  const sourceLabel = SOURCE_LABELS[slug];
  const source = sourceLabel ? <SourceEditor slug={slug} input={input} onInputChange={onInputChange} rows={slug === "markdown-live-preview-editor" || slug === "sql-formatter-beautifier" || slug === "html-css-js-minifier-beautifier" ? 12 : 8} /> : null;
  const fileInput = ["csv-viewer-editor-online", "base64-encode-decode-file", "sha256-md5-hash-generator", "svg-optimizer-png-converter", "zip-file-extractor-creator", "har-http-log-viewer", "sql-in-browser-csv-query"].includes(slug);
  const localFileAccept = slug === "zip-file-extractor-creator" ? ".zip,application/zip" : slug === "har-http-log-viewer" ? ".har,.json,application/json" : slug === "sql-in-browser-csv-query" ? ".csv,.tsv,.json,text/csv,application/json" : slug === "sha256-md5-hash-generator" ? "*/*" : slug === "svg-optimizer-png-converter" ? ".svg,image/svg+xml" : ".txt,.csv,.tsv,.json,*/*";
  let asideTitle = "Interactive preview";
  let asideContent = <ResultText result={live.output} empty="Use the focused controls and editor, then run the local tool." />;
  if (slug === "json-formatter-validator-tree") {
    asideTitle = "Validated JSON tree";
    try { asideContent = <><ul className="nr-json-tree"><JsonTree value={JSON.parse(input || "{}")} /></ul><pre className="nr-output-text">{live.output?.text || "Valid JSON is ready to format."}</pre></>; } catch (e) { asideContent = <p className="nr-inline-error">{e.message}</p>; }
  } else if (slug === "json-to-csv-excel-converter") {
    asideTitle = options.direction === "CSV to JSON" ? "JSON records" : "Spreadsheet preview";
    if (live.output?.text) {
      if (options.direction === "CSV to JSON") asideContent = <pre className="nr-output-text">{live.output.text}</pre>;
      else { try { const rows = csvParse(live.output.text); asideContent = <div className="nr-table-wrap"><table><tbody>{rows.slice(0, 80).map((row, ri) => <tr key={ri}>{row.slice(0, 16).map((cell, ci) => ri === 0 ? <th key={ci}>{cell}</th> : <td key={ci}>{cell}</td>)}</tr>)}</tbody></table><small>{rows.length} rows · {rows[0]?.length || 0} columns</small></div>; } catch { asideContent = <ResultText result={live.output} />; } }
    } else asideContent = <p className="nr-muted">Add an object array or CSV source to preview the conversion.</p>;
  } else if (slug === "csv-viewer-editor-online") {
    asideTitle = "Editable table";
    asideContent = <CsvTableEditor input={input} onInputChange={onInputChange} options={options} />;
  } else if (slug === "jwt-decoder-debugger") {
    asideTitle = "Decoded token claims";
    try { const value = decodeJwt(input); const exp = Number(value.payload?.exp); asideContent = <><div className="nr-json-panels"><div><small>HEADER</small><pre>{JSON.stringify(value.header, null, 2)}</pre></div><div><small>PAYLOAD</small><pre>{JSON.stringify(value.payload, null, 2)}</pre></div></div><p className="nr-note">{Number.isFinite(exp) ? `Expiry: ${new Date(exp * 1000).toLocaleString()} · ${exp * 1000 < Date.now() ? "expired" : "not expired"}` : "No exp claim found."} Signature is not verified.</p></>; } catch (e) { asideContent = <p className="nr-inline-error">{e.message}</p>; }
  } else if (slug === "regex-tester-debugger-live") {
    asideTitle = "Matches & replacement";
    try { const flags = String(options.flags || "g").replace(/[^dgimsuvy]/g, ""); const regex = new RegExp(String(options.pattern || ""), flags.includes("g") || flags.includes("y") ? flags : `${flags}g`); const matches = [...String(input).matchAll(regex)].slice(0, 200); asideContent = <><div className="nr-match-summary">{matches.length} match{matches.length === 1 ? "" : "es"}</div><pre className="nr-output-text">{input.replace(regex, (match, ...args) => `[${match}]`)}</pre><p className="nr-note">Preview limited to the first 200 matches. Use short, trusted patterns and sample text.</p>{matches.slice(0, 20).map((match, i) => <div className="nr-match-row" key={i}><b>{i + 1}</b><code>{match[0]}</code><small>index {match.index} · {match.length} capture(s)</small></div>)}</>; } catch (e) { asideContent = <p className="nr-inline-error">{e.message}</p>; }
  } else if (slug === "text-code-diff-checker") {
    asideTitle = "Change summary";
    const left = String(options.leftText ?? input), right = String(options.rightText || "");
    asideContent = <div className="nr-diff"><label className="nr-source-field"><span><b>Version B</b></span><textarea rows={8} value={right} onChange={event => setOption("rightText", event.target.value)} placeholder="Paste the revised version here…" /></label><div className="nr-diff-grid"><pre>{left.split(/\r?\n/).map((line, i) => <span key={i} className={right.split(/\r?\n/).includes(line) ? "" : "nr-diff-removed"}>− {line}\n</span>)}</pre><pre>{right.split(/\r?\n/).map((line, i) => <span key={i} className={left.split(/\r?\n/).includes(line) ? "" : "nr-diff-added"}>+ {line}\n</span>)}</pre></div></div>;
  } else if (slug === "url-encode-decode-parser") { asideTitle = "Parsed URL components"; asideContent = <UrlParts input={input} />; }
  else if (slug === "html-css-js-live-playground") {
    asideTitle = "Sandboxed live preview";
    const html = String(options.html || ""), css = String(options.css || ""), js = String(options.javascript || "");
    const srcDoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; font-src data:; media-src data: blob:; form-action 'none'; frame-src 'none'"><style>body{font:16px system-ui;padding:18px;color:#111827}img{max-width:100%}${css}</style>${html}<script>${js.replaceAll("</script", "<\\/script")}</script>`;
    asideContent = <><IsolatedSandboxFrame className="nr-playground-frame" title="HTML CSS JavaScript sandbox preview" mode="run" referrerPolicy="no-referrer" html={srcDoc} reloadKey={srcDoc} /><p className="nr-note">Preview scripts run in an opaque-origin sandbox; outbound network, forms, popups, and top-level navigation are blocked.</p></>;
  } else if (slug === "markdown-live-preview-editor") { asideTitle = "Safe Markdown preview"; asideContent = <article className="nr-markdown-preview">{safeMarkdown(input)}</article>; }
  else if (slug === "ascii-unicode-html-entities") { asideTitle = "Code-point inspector"; const chars = [...input].slice(0, 300); asideContent = <div className="nr-codepoint-grid">{chars.map((char, i) => <div key={i}><b>{char === " " ? "␠" : char}</b><small>U+{char.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}</small><small>{char === " " ? "space" : char}</small></div>)}</div>; }
  else if (slug === "color-converter-hex-rgb-hsl") { asideTitle = "Color swatch"; const color = /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(input) ? input : options.swatch || "#5b7cfa"; asideContent = <><div className="nr-color-swatch-large" style={{ background: color }} /><ResultText result={live.output} empty="Enter a color to preview HEX, RGB, HSL, and contrast." /></>; }
  else if (slug === "css-box-shadow-gradient-gen") { asideTitle = "Shadow & gradient"; asideContent = <><div className="nr-shadow-stage" style={{ background: `linear-gradient(${Number(options.angle || 135)}deg, ${options.gradientA || "#536dfe"}, ${options.gradientB || "#8a52d4"})` }}><div style={{ boxShadow: `${Number(options.offsetX || 0)}px ${Number(options.offsetY || 12)}px ${Number(options.blur || 28)}px ${Number(options.spread || 0)}px ${options.shadowColor || "#111827"}${Math.round(Number(options.opacity || 30) * 2.55).toString(16).padStart(2, "0")}` }}>Sample card</div></div><ResultText result={live.output} /></>; }
  else if (slug === "css-flexbox-grid-generator") { const isFlex = options.layout === "Flexbox"; asideTitle = "Responsive layout preview"; asideContent = <><div className="nr-layout-preview" style={{ display: isFlex ? "flex" : "grid", gridTemplateColumns: isFlex ? undefined : `repeat(${Math.max(1, Number(options.columns || 3))}, 1fr)`, gridTemplateRows: isFlex ? undefined : `repeat(${Math.max(1, Number(options.rows || 2))}, 1fr)`, justifyContent: options.justify || "center", justifyItems: options.justify === "start" ? "start" : "center", alignItems: options.align || "center", gap: `${Number(options.gap || 16)}px` }}>{Array.from({ length: 6 }, (_, i) => <b key={i}>{i + 1}</b>)}</div><ResultText result={live.output} /></>; }
  else if (slug === "favicon-generator-all-sizes") { asideTitle = "Icon preview"; asideContent = <div className="nr-favicon-preview" style={{ background: options.background || "#536dfe", borderRadius: options.shape === "Circle" ? "50%" : options.shape === "Square" ? "0" : "24%", color: options.foreground || "white" }}>{String(options.label || "N").slice(0, 3)}</div>; }
  else if (slug === "meta-tags-og-card-generator") { asideTitle = "Social share card"; asideContent = <><article className="nr-og-card"><div className="nr-og-image">{options.image ? `Image URL · ${options.image}` : "Social image placeholder"}</div><small>{options.siteName || "Site name"}</small><b>{options.title || "Page title"}</b><p>{options.description || "Description preview"}</p></article><ResultText result={live.output} /></>; }
  else if (slug === "chmod-calculator-linux") { const octal = [Number(options.owner || 0), Number(options.group || 0), Number(options.others || 0)]; asideTitle = "Permissions map"; asideContent = <><div className="nr-permissions">{octal.map((value, i) => <div key={i}><b>{["Owner", "Group", "Others"][i]} · {value}</b><span>{[4, 2, 1].map((bit, n) => <i key={bit} className={value & bit ? "is-on" : ""}>{["Read", "Write", "Execute"][n]}</i>)}</span></div>)}</div><ResultText result={live.output} /></>; }
  else if (slug === "robots-txt-sitemap-generator") { asideTitle = "Crawler files preview"; asideContent = <><pre className="nr-output-text">{live.output?.text || "Enter an origin and public paths to build robots.txt and sitemap.xml."}</pre><p className="nr-note">AI crawler allowance does not override site owners’ legal or privacy obligations.</p></>; }
  else if (slug === "http-status-codes-cheatsheet") { asideTitle = "HTTP status reference"; const rows = live.output?.rows || []; asideContent = <div className="nr-status-list">{rows.map(([code, title, group]) => <div key={code}><b>{code}</b><span>{title}</span><small>{group}</small></div>)}</div>; }
  else if (slug === "uuid-guid-generator-bulk") { asideTitle = "Generated identifiers"; asideContent = <><p className="nr-muted">Generate a fresh cryptographically random batch when ready.</p><ResultText result={live.output} /></>; }
  else if (slug === "csv-viewer-editor-online" && fileUrls[0]) { asideTitle = "Local table file"; asideContent = <p>{files[0]?.name} · {formatBytes(files[0]?.size)}</p>; }
  else if (slug === "sql-in-browser-csv-query") { asideTitle = "Read-only query result"; const rows = live.output?.rows || []; asideContent = rows.length ? <div className="nr-table-wrap"><table><thead><tr>{Object.keys(rows[0]).map(key => <th key={key}>{key}</th>)}</tr></thead><tbody>{rows.slice(0, 200).map((row, i) => <tr key={i}>{Object.values(row).map((value, j) => <td key={j}>{String(value ?? "")}</td>)}</tr>)}</tbody></table></div> : <p className="nr-muted">Choose a SELECT-only query and local CSV or JSON table data.</p>; }
  else if (slug === "har-http-log-viewer") { asideTitle = "Request timeline"; const rows = live.output?.rows || result?.rows || []; asideContent = rows.length ? <div className="nr-har-list">{rows.slice(0, 100).map((row, i) => <div key={i}><b>{row.status || "—"}</b><span>{row.method} {row.url}</span><small>{row.durationMs} ms · {row.responseBytes ?? "?"} bytes</small></div>)}</div> : <p className="nr-muted">Choose a local HAR file and run the inspector to list requests.</p>; }
  else if (slug === "zip-file-extractor-creator") { asideTitle = options.action?.startsWith("Create") ? "ZIP contents" : "Archive entries"; const entries = result?.entries || []; asideContent = entries.length ? <div className="nr-har-list">{entries.map((entry, index) => <div key={`${entry.name}-${index}`}><b>{String(index + 1).padStart(2, "0")}</b><span>{entry.name}</span><small>{formatBytes(entry.bytes)}</small>{entry.text && <pre className="nr-output-text">{entry.text}</pre>}</div>)}</div> : <p className="nr-muted">Inspect a local archive to list entries, or choose files to create a ZIP package.</p>; }
  else if (slug === "html-css-js-minifier-beautifier" || slug === "sql-formatter-beautifier" || slug === "xml-yaml-json-converter" || slug === "json-to-typescript-python" || slug === "curl-to-code-converter" || slug === "nginx-htaccess-redirect-gen" || slug === "docker-compose-yaml-generator" || slug === "git-command-cheatsheet-builder" || slug === "github-readme-badge-maker" || slug === "mock-json-api-data-generator" || slug === "cron-expression-generator" || slug === "unix-timestamp-epoch-converter" || slug === "number-base-binary-hex-calc" || slug === "ip-subnet-cidr-calculator" || slug === "slug-url-generator" || slug === "base64-encode-decode-file" || slug === "json-to-csv-excel-converter") {
    asideTitle = slug === "cron-expression-generator" ? "Schedule preview" : slug === "unix-timestamp-epoch-converter" ? "Date & epoch preview" : "Generated output";
    asideContent = <ResultText result={live.output} empty="Enter a valid source value to see a local preview." />;
  }
  const needsEditor = Boolean(sourceLabel) && !["text-code-diff-checker", "curl-to-code-converter", "har-http-log-viewer", "sql-in-browser-csv-query", "text-to-speech-voice-reader"].includes(slug);
  return <ToolFrame tool={tool} onRun={onRun} onClear={onClear} working={working} error={error} actionLabel={slug === "json-formatter-validator-tree" ? "Validate & format JSON" : slug === "jwt-decoder-debugger" ? "Decode JWT (not verify)" : slug === "strong-password-generator" ? "Generate password" : slug === "sha256-md5-hash-generator" ? "Calculate hash" : slug === "zip-file-extractor-creator" ? "Create or inspect ZIP" : slug === "base64-encode-decode-file" ? "Encode or decode" : slug === "sql-in-browser-csv-query" ? "Run read-only SELECT" : slug === "har-http-log-viewer" ? "Inspect local HAR" : "Run local tool"} runDisabled={NEEDS_FILE.has(slug) && !files.length} outputPanel={outputPanel} aside={{ title: asideTitle, content: asideContent }}>
    {fileInput && <FileDropzone files={files} accept={localFileAccept} multiple={slug === "zip-file-extractor-creator" && options.action?.startsWith("Create")} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />}
    {slug === "text-code-diff-checker" && <label className="nr-source-field"><span><b>Version A</b></span><textarea value={String(options.leftText ?? input)} onChange={event => { setOption("leftText", event.target.value); onInputChange(event.target.value); }} rows={8} /></label>}
    {needsEditor && source}
    {slug === "word-character-reading-counter" && <SourceEditor slug={slug} input={input} onInputChange={onInputChange} label="Text to count" rows={10} />}
    {slug === "case-converter-text-cleaner" && <SourceEditor slug={slug} input={input} onInputChange={onInputChange} label="Text to convert" rows={9} />}
    {slug === "har-http-log-viewer" && !files.length && <SourceEditor slug={slug} input={input} onInputChange={onInputChange} label="Local HAR JSON" rows={8} />}
    {tool.controls?.length > 0 && <Controls tool={tool} options={options} setOption={setOption} />}
    {slug === "html-css-js-live-playground" && <p className="nr-note">The separate HTML, CSS, and JavaScript panes update a sandboxed preview. Scripts cannot control this page, navigate its top-level window, open popups, or make network requests.</p>}
    {slug === "word-character-reading-counter" && <p className="nr-note">Reading time is an estimate based on the words-per-minute field.</p>}
    {slug === "zip-file-extractor-creator" && <p className="nr-note">Choose a ZIP to inspect and produce a traversal-sanitized copy, or select “Create ZIP” and choose local files. Archives are never extracted to disk by this page.</p>}
    {slug === "har-http-log-viewer" && <p className="nr-note">Request URLs and header values can contain secrets. Inspect and share the local report carefully.</p>}
    {slug === "aes-text-encrypt-decrypt" && <p className="nr-note">The password control is masked. If decrypting, paste the complete NISH-AES-GCM-1 JSON envelope into the source editor.</p>}
  </ToolFrame>;
}

function SpeechRecognitionEditor({ input, onInputChange, options, tool, setOption }) {
  const recognitionRef = useRef(null);
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState("Dictation is available only if this browser provides SpeechRecognition.");
  const stop = useCallback(() => { recognitionRef.current?.stop?.(); setListening(false); }, []);
  const start = () => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) { setMessage("Speech recognition is not supported in this browser."); return; }
    const recognition = new Recognition(); recognitionRef.current = recognition; recognition.lang = options.language || "en-US"; recognition.continuous = Boolean(options.continuous); recognition.interimResults = Boolean(options.interim);
    recognition.onresult = event => { let committed = "", interim = ""; for (let i = event.resultIndex; i < event.results.length; i++) { const text = event.results[i][0]?.transcript || ""; if (event.results[i].isFinal) committed += text; else interim += text; } if (committed) onInputChange(`${input}${input && !input.endsWith(" ") ? " " : ""}${committed}`); setMessage(interim ? `Hearing: ${interim}` : "Listening…"); };
    recognition.onerror = event => setMessage(`Recognition stopped: ${event.error}.`); recognition.onend = () => { setListening(false); setMessage("Recognition ended. Your transcript remains editable here."); };
    try { recognition.start(); setListening(true); setMessage("Listening…"); } catch (error) { setMessage(error.message || "Could not start recognition."); }
  };
  useEffect(() => () => recognitionRef.current?.stop?.(), []);
  return <><SourceEditor slug="voice-dictation-notepad" input={input} onInputChange={onInputChange} rows={10} /><Controls tool={tool} options={options} setOption={setOption} /><div className="nr-inline-actions"><button type="button" className="nd-run-button" onClick={listening ? stop : start}>{listening ? "Stop dictation" : "Start dictation"}</button><span className="nr-muted">{message}</span></div><p className="nr-note">This uses the browser’s speech-recognition engine. Its processing and privacy behavior depend on your browser and settings; no transcript is sent by this page.</p></>;
}

function TimerWorkspace({ tool, options, setOption, onRun, onClear, working, error, outputPanel }) {
  const isPomodoro = tool.slug === "pomodoro-focus-timer-pro";
  const [phase, setPhase] = useState("focus"); const [remaining, setRemaining] = useState(0); const [running, setRunning] = useState(false); const [sessions, setSessions] = useState(0);
  const total = isPomodoro ? Number(options.focusMinutes || 25) * 60 : Number(options.hours || 0) * 3600 + Number(options.minutes || 5) * 60 + Number(options.seconds || 0);
  useEffect(() => { if (!running) return undefined; const timer = window.setInterval(() => setRemaining(value => { if (value <= 1) { setRunning(false); let nextPhase = phase; let nextDuration = 0; if (isPomodoro) { if (phase === "focus") { const completed = sessions + 1; setSessions(completed); const every = Math.max(2, Number(options.longBreakEvery || 4)); nextPhase = completed % every === 0 ? "long break" : "short break"; nextDuration = (nextPhase === "long break" ? Number(options.longBreakMinutes || 15) : Number(options.shortBreakMinutes || 5)) * 60; } else { nextPhase = "focus"; nextDuration = Number(options.focusMinutes || 25) * 60; } setPhase(nextPhase); } if (isPomodoro ? options.chime : options.sound) { try { const ctx = new AudioContext(); const oscillator = ctx.createOscillator(); oscillator.connect(ctx.destination); oscillator.frequency.value = 880; oscillator.start(); oscillator.stop(ctx.currentTime + .35); oscillator.onended = () => ctx.close(); } catch {} } if (isPomodoro && options.autoStart) { setRunning(true); return nextDuration; } return 0; } return value - 1; }), 1000); return () => window.clearInterval(timer); }, [running, phase, isPomodoro, options, sessions]);
  const start = () => { if (!remaining) setRemaining(total); setRunning(true); };
  const reset = () => { setRunning(false); setRemaining(total); setPhase("focus"); };
  const clock = `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`;
  return <ToolFrame tool={tool} onRun={onRun} onClear={() => { reset(); setSessions(0); onClear(); }} working={working} error={error} actionLabel="Export timer settings" outputPanel={outputPanel} aside={{ title: isPomodoro ? "Focus session" : "Countdown", content: <div className="nr-timer-display"><small>{isPomodoro ? `${phase} · ${sessions} focus sessions` : options.label || "Timer"}</small><b aria-live="polite">{clock}</b><span>{running ? "Timer running in this tab" : remaining ? "Paused" : "Ready"}</span></div> }}>
    <Controls tool={tool} options={options} setOption={setOption} />
    <div className="nr-inline-actions"><button className="nd-run-button" type="button" onClick={start} disabled={running || total <= 0}>{running ? "Running…" : remaining ? "Resume" : "Start timer"}</button><button className="nd-quiet-button" type="button" onClick={() => { setRunning(false); setRemaining(0); }}>Pause</button><button className="nd-quiet-button" type="button" onClick={reset}>Reset</button></div>
    <p className="nr-note">The timer works while this page stays open. Browser alarms may be muted by device settings.</p>
  </ToolFrame>;
}

function useSpeechVoices() {
  const [voices, setVoices] = useState([]);
  useEffect(() => { if (!window.speechSynthesis) return undefined; const update = () => setVoices(window.speechSynthesis.getVoices()); update(); window.speechSynthesis.addEventListener?.("voiceschanged", update); return () => window.speechSynthesis.removeEventListener?.("voiceschanged", update); }, []);
  return voices;
}

function SpeechWorkspace({ tool, input, onInputChange, options, setOption, onRun, onClear, working, error, outputPanel }) {
  const voices = useSpeechVoices(); const [speaking, setSpeaking] = useState(false); const [status, setStatus] = useState("Browser voices are listed when available.");
  useEffect(() => () => window.speechSynthesis?.cancel?.(), []);
  const speak = () => { if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) { setStatus("Speech synthesis is not available in this browser."); return; } window.speechSynthesis.cancel(); const utterance = new SpeechSynthesisUtterance(input.slice(0, 12000)); utterance.rate = Number(options.rate || 1); utterance.pitch = Number(options.pitch || 1); const voice = voices.find(item => item.name === options.voiceName); if (voice) utterance.voice = voice; utterance.onend = () => { setSpeaking(false); setStatus("Finished reading."); }; utterance.onerror = () => { setSpeaking(false); setStatus("The browser could not finish speaking."); }; window.speechSynthesis.speak(utterance); setSpeaking(true); setStatus("Speaking with the browser’s selected voice."); };
  const controls = (tool.controls || []).map(control => control.key === "voiceName" ? { ...control, values: ["Default browser voice", ...voices.map(voice => voice.name)] } : control);
  return <ToolFrame tool={tool} onRun={onRun} onClear={() => { window.speechSynthesis?.cancel?.(); setSpeaking(false); onClear(); }} working={working} error={error} actionLabel="Save reading session" outputPanel={outputPanel} aside={{ title: "Speech controls", content: <div className="nr-speech-status"><span>{speaking ? "Speaking" : "Ready"}</span><p>{status}</p><small>{voices.length} browser voice{voices.length === 1 ? "" : "s"} available</small></div> }}>
    <SourceEditor slug={tool.slug} input={input} onInputChange={onInputChange} rows={10} />
    <div className="nr-controls">{controls.map(control => <ControlField key={control.key} tool={tool} control={control} options={options} setOption={setOption} />)}</div>
    <div className="nr-inline-actions"><button className="nd-run-button" type="button" onClick={speak} disabled={!input.trim() || speaking}>Speak</button><button className="nd-quiet-button" type="button" onClick={() => { window.speechSynthesis?.cancel?.(); setSpeaking(false); setStatus("Speech stopped."); }}>Stop</button></div>
    <p className="nr-note">Voice availability and speech processing depend on your browser and operating system. This page does not upload the text.</p>
  </ToolFrame>;
}

function MetronomeWorkspace({ tool, options, setOption, onRun, onClear, working, error, outputPanel }) {
  const [playing, setPlaying] = useState(false); const [beat, setBeat] = useState(0); const contextRef = useRef(null); const beatRef = useRef(0);
  useEffect(() => { if (!playing) return undefined; const bpm = Math.max(30, Number(options.bpm || 100)), subdivisions = ({ "Quarter notes": 1, "Eighth notes": 2, Triplets: 3, "Sixteenth notes": 4 })[options.subdivision] || 1, beatsPerBar = Number.parseInt(options.meter || "4/4", 10) || 4, interval = 60000 / bpm / subdivisions; const tick = () => { const tickIndex = beatRef.current, beatInBar = Math.floor(tickIndex / subdivisions) % beatsPerBar, accented = beatInBar === 0 && tickIndex % subdivisions === 0; beatRef.current += 1; setBeat(beatRef.current); try { const Context = window.AudioContext || window.webkitAudioContext; const ctx = contextRef.current || new Context(); contextRef.current = ctx; if (ctx.state === "suspended") void ctx.resume(); const osc = ctx.createOscillator(), gain = ctx.createGain(); osc.frequency.value = accented ? 1100 : options.tone === "Soft" ? 650 : 850; gain.gain.setValueAtTime(.001, ctx.currentTime); gain.gain.exponentialRampToValueAtTime(.18, ctx.currentTime + .005); gain.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + .055); osc.connect(gain).connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + .06); } catch {} }; tick(); const timer = window.setInterval(tick, interval); return () => window.clearInterval(timer); }, [playing, options.bpm, options.tone, options.meter, options.subdivision]);
  useEffect(() => () => { void contextRef.current?.close?.(); }, []);
  return <ToolFrame tool={tool} onRun={onRun} onClear={() => { setPlaying(false); beatRef.current = 0; setBeat(0); onClear(); }} working={working} error={error} actionLabel="Save tempo settings" outputPanel={outputPanel} aside={{ title: "Beat indicator", content: <div className="nr-metronome"><b>{options.bpm || 100}<small> BPM</small></b><div>{Array.from({ length: 4 }, (_, index) => <i key={index} className={playing && (beat - 1 + 4) % 4 === index ? "is-active" : ""} />)}</div><span>Beat {playing ? (beat - 1) % 4 + 1 : "—"} · {options.meter || "4/4"}</span></div> }}>
    <Controls tool={tool} options={options} setOption={setOption} />
    <div className="nr-inline-actions"><button className="nd-run-button" type="button" onClick={() => { if (!playing) { const Context = window.AudioContext || window.webkitAudioContext; contextRef.current ||= new Context(); void contextRef.current.resume(); } setPlaying(value => !value); }}>{playing ? "Stop metronome" : "Start metronome"}</button><button className="nd-quiet-button" type="button" onClick={() => { try { const ctx = new AudioContext(); const osc = ctx.createOscillator(); osc.frequency.value = Number(options.concertA || 440); osc.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + .3); osc.onended = () => ctx.close(); } catch {} }}>Play tuning A</button></div>
    <p className="nr-note">Audio is generated by a local oscillator after you press Start. Keep volume comfortable.</p>
  </ToolFrame>;
}

function CaptureWorkspace({ tool, inputRef, files, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel, onLocalResult }) {
  const videoRef = useRef(null); const mediaRef = useRef(null); const rafRef = useRef(0); const sourceVideoRef = useRef(null); const cameraVideoRef = useRef(null);
  const [recording, setRecording] = useState(false); const [message, setMessage] = useState("Permission is requested only after you press Start."); const [elapsed, setElapsed] = useState(0); const [previewUrl, setPreviewUrl] = useState(""); const [savedSize, setSavedSize] = useState(0);
  const isScreen = tool.slug === "screen-recorder-webcam", file = files[0]; const fileUrl = useObjectUrl(file);
  useEffect(() => { if (!recording) return undefined; const timer = window.setInterval(() => setElapsed(value => value + 1), 1000); return () => window.clearInterval(timer); }, [recording]);
  const stop = () => { const recorder = mediaRef.current; if (recorder && recorder.state !== "inactive") recorder.stop(); };
  const start = async () => {
    const allStreams = [];
    try {
      let screenStream = null, cameraStream = null, micStream = null, stream = null, canvas = null, context = null;
      if (isScreen) {
        if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Screen recording is not supported in this browser.");
        screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: Number(options.fps || 30) }, audio: Boolean(options.includeMic) }); allStreams.push(screenStream);
        if (options.webcamOverlay) { cameraStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); allStreams.push(cameraStream); }
        const screenVideo = document.createElement("video"); screenVideo.muted = true; screenVideo.playsInline = true; screenVideo.srcObject = screenStream; sourceVideoRef.current = screenVideo; await screenVideo.play();
        let cameraVideo = null; if (cameraStream) { cameraVideo = document.createElement("video"); cameraVideo.muted = true; cameraVideo.playsInline = true; cameraVideo.srcObject = cameraStream; cameraVideoRef.current = cameraVideo; await cameraVideo.play(); }
        const track = screenStream.getVideoTracks()[0], dims = track.getSettings(); canvas = document.createElement("canvas"); canvas.width = Math.max(320, dims.width || 1280); canvas.height = Math.max(180, dims.height || 720); context = canvas.getContext("2d");
        const draw = () => { if (!sourceVideoRef.current || !canvas) return; try { context.drawImage(screenVideo, 0, 0, canvas.width, canvas.height); if (cameraVideo) { const w = canvas.width * .22, h = w * (cameraVideo.videoHeight / Math.max(1, cameraVideo.videoWidth)), x = canvas.width - w - 20, y = canvas.height - h - 20; context.save(); context.beginPath(); context.roundRect(x, y, w, h, 14); context.clip(); context.drawImage(cameraVideo, x, y, w, h); context.restore(); } } catch {} rafRef.current = requestAnimationFrame(draw); };
        draw(); const canvasStream = canvas.captureStream(Number(options.fps || 30)); stream = new MediaStream([...canvasStream.getVideoTracks(), ...screenStream.getAudioTracks()]);
        if (options.includeMic) { micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); allStreams.push(micStream); micStream.getAudioTracks().forEach(track => stream.addTrack(track)); }
        if (videoRef.current) { videoRef.current.srcObject = screenStream; void videoRef.current.play().catch(() => {}); }
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: Boolean(options.noiseSuppression), echoCancellation: Boolean(options.echoCancellation) } }); allStreams.push(stream);
        if (videoRef.current) { videoRef.current.srcObject = stream; }
      }
      if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is not supported in this browser.");
      const mime = isScreen ? (MediaRecorder.isTypeSupported?.("video/webm;codecs=vp9,opus") ? "video/webm;codecs=vp9,opus" : "video/webm") : (MediaRecorder.isTypeSupported?.("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm");
      const recorder = new MediaRecorder(stream, MediaRecorder.isTypeSupported?.(mime) ? { mimeType: mime } : undefined), chunks = []; mediaRef.current = recorder; recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
      recorder.onstop = () => { cancelAnimationFrame(rafRef.current); allStreams.forEach(item => item.getTracks().forEach(track => track.stop())); stream?.getTracks().forEach(track => track.stop()); if (videoRef.current) videoRef.current.srcObject = null; const blob = new Blob(chunks, { type: recorder.mimeType || (isScreen ? "video/webm" : "audio/webm") }); const filename = isScreen ? "screen-recording.webm" : "voice-recording.webm"; setSavedSize(blob.size); onLocalResult({ blob, filename, mediaType: blob.type, text: `Recorded locally · ${formatBytes(blob.size)} · ${recorder.mimeType || "browser default"}.` }); setPreviewUrl(URL.createObjectURL(blob)); setRecording(false); setMessage("Recording saved in this tab. Download it from the result panel."); };
      recorder.start(250); setElapsed(0); setRecording(true); setMessage(isScreen ? "Recording selected screen/window/tab. Stop sharing to finish." : "Microphone recording in progress.");
      screenStream?.getVideoTracks()[0]?.addEventListener("ended", stop, { once: true });
    } catch (reason) { allStreams.forEach(item => item.getTracks().forEach(track => track.stop())); setRecording(false); setMessage(String(reason?.message || "Could not start capture. Check browser permissions.")); }
  };
  useEffect(() => () => { stop(); cancelAnimationFrame(rafRef.current); for (const track of videoRef.current?.srcObject?.getTracks?.() || []) track.stop(); }, []);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  const fileAction = tool.slug === "video-to-mp3-audio-extractor";
  return <ToolFrame tool={tool} onRun={onRun} onClear={() => { stop(); setPreviewUrl(""); setSavedSize(0); setRecording(false); setElapsed(0); onClear(); }} working={working} error={error} actionLabel="Process local media" runDisabled={fileAction && !files.length} showActions={fileAction} outputPanel={outputPanel} aside={{ title: fileAction ? "Video source" : "Recording preview", content: <>
    {fileAction && file ? <div className="nr-image-stage"><video src={fileUrl} controls playsInline preload="metadata" /><small>{file.name} · {formatBytes(file.size)}</small></div> : null}
    {previewUrl && <div className="nr-recorded-preview">{isScreen ? <video controls src={previewUrl} /> : <audio controls src={previewUrl} />}<small>Local recording · {formatBytes(savedSize)}</small></div>}
    {isScreen && <video ref={videoRef} className="nr-hidden-video" muted playsInline />}
    {!fileAction && !previewUrl && <p className="nr-muted">A local preview and recording appear here after capture.</p>}
    <p className="nr-note">Capture requires explicit browser permission; files are recorded and handled in this tab.</p>
  </> }}>
    {fileAction ? <><FileDropzone files={files} accept="video/*" multiple={false} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} /><Controls tool={tool} options={options} setOption={setOption} /><p className="nr-note">MP3 extraction is browser-decoded. Long or unsupported videos can fail or use substantial memory.</p></> : <><Controls tool={tool} options={options} setOption={setOption} /><div className="nr-inline-actions"><button type="button" className={`nd-run-button${recording ? " is-recording" : ""}`} onClick={recording ? stop : start} disabled={working}>{recording ? `Stop & save · ${elapsed}s` : isScreen ? "Choose screen & record" : "Start microphone recording"}</button><span className="nr-muted">{message}</span></div></>}
  </ToolFrame>;
}

function QRScanner({ tool, options, setOption, onRun, onClear, working, error, outputPanel, onLocalResult }) {
  const videoRef = useRef(null); const streamRef = useRef(null); const rafRef = useRef(0); const detectorRef = useRef(null); const [active, setActive] = useState(false); const [decoded, setDecoded] = useState(""); const [message, setMessage] = useState("Press Start scanner to request your camera.");
  const stop = useCallback(() => { cancelAnimationFrame(rafRef.current); for (const track of streamRef.current?.getTracks?.() || []) track.stop(); streamRef.current = null; setActive(false); }, []);
  const start = async () => { try { if (!("BarcodeDetector" in window)) throw new Error("BarcodeDetector is not supported by this browser. Try an up-to-date compatible browser."); const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: options.camera === "Front camera" ? "user" : "environment" }, audio: false }); streamRef.current = stream; if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); } detectorRef.current = new BarcodeDetector(); setActive(true); setMessage("Scanning camera frames locally…"); const scan = async () => { try { const codes = await detectorRef.current.detect(videoRef.current); if (codes.length) { const value = codes.map(code => `${code.format}: ${code.rawValue}`).join("\n"); setDecoded(value); setMessage("Code detected locally. Review before opening any URL."); if (options.beep) { const ctx = new AudioContext(), osc = ctx.createOscillator(); osc.frequency.value = 880; osc.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + .12); osc.onended = () => ctx.close(); } onLocalResult({ text: value, filename: "scanned-codes.txt", mediaType: "text/plain;charset=utf-8", blob: new Blob([value], { type: "text/plain;charset=utf-8" }) }); } } catch {} if (streamRef.current) rafRef.current = requestAnimationFrame(scan); }; scan(); } catch (e) { setMessage(String(e.message || "Camera access failed.")); stop(); } };
  useEffect(() => () => stop(), [stop]);
  return <ToolFrame tool={tool} onRun={onRun} onClear={() => { stop(); setDecoded(""); onClear(); }} working={working} error={error} actionLabel="Check scanner support" outputPanel={outputPanel} aside={{ title: "Camera scan", content: <><video ref={videoRef} className="nr-camera-preview" muted playsInline /><p className="nr-status">{message}</p><pre className="nr-output-text">{decoded || "Detected text will appear here."}</pre></> }}>
    <Controls tool={tool} options={options} setOption={setOption} /><div className="nr-inline-actions"><button className="nd-run-button" type="button" onClick={active ? stop : start}>{active ? "Stop camera" : "Start scanner"}</button><span className="nr-muted">Camera permission starts only on button press.</span></div><p className="nr-note">BarcodeDetector support varies by browser. Scanned content is data only; it is not opened automatically.</p>
  </ToolFrame>;
}

function BrowserDeviceWorkspace({ tool, options, setOption, onRun, onClear, working, error, outputPanel, onLocalResult }) {
  const [pressed, setPressed] = useState([]); const [cps, setCps] = useState(0); const [clicks, setClicks] = useState(0); const [scrolls, setScrolls] = useState(0); const [testActive, setTestActive] = useState(false); const [remaining, setRemaining] = useState(0); const [screenTest, setScreenTest] = useState(false); const [colorIndex, setColorIndex] = useState(0); const videoRef = useRef(null); const streamRef = useRef(null); const audioRef = useRef(null); const rafRef = useRef(0); const [deviceMessage, setDeviceMessage] = useState("No permission requested yet.");
  const colors = options.includeGray === false ? ["#05070c", "#ffffff", "#ff2020", "#19d263", "#174bff", "#00e5ff", "#f52dc9", "#ffe51c"] : ["#05070c", "#ffffff", "#ff2020", "#19d263", "#174bff", "#00e5ff", "#f52dc9", "#ffe51c", "#808080"];
  useEffect(() => { if (!testActive) return undefined; if (remaining <= 0) { setTestActive(false); setCps(clicks / Math.max(1, Number(options.testSeconds || 10))); return undefined; } const timer = window.setTimeout(() => setRemaining(value => value - 1), 1000); return () => window.clearTimeout(timer); }, [testActive, remaining]);
  useEffect(() => { if (!screenTest) return undefined; const key = event => { if (event.key === "Escape") setScreenTest(false); else if (event.key === "ArrowRight" || event.key === " ") setColorIndex(value => (value + 1) % colors.length); else if (event.key === "ArrowLeft") setColorIndex(value => (value + colors.length - 1) % colors.length); }; window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key); }, [screenTest, colors.length]);
  const startDeviceTest = async () => { try { const needsCamera = options.test !== "Microphone level"; const needsAudio = options.test !== "Camera preview"; const stream = await navigator.mediaDevices.getUserMedia({ video: needsCamera, audio: needsAudio ? { noiseSuppression: Boolean(options.noiseSuppression) } : false }); streamRef.current = stream; if (videoRef.current && needsCamera) { videoRef.current.srcObject = stream; await videoRef.current.play(); } setDeviceMessage(`Permission granted · ${stream.getTracks().map(track => track.kind).join(" + ")}`); if (needsAudio && window.AudioContext) { const context = new AudioContext(), source = context.createMediaStreamSource(stream), analyser = context.createAnalyser(); analyser.fftSize = 512; source.connect(analyser); audioRef.current = context; const buffer = new Uint8Array(analyser.fftSize); const draw = () => { analyser.getByteTimeDomainData(buffer); const level = Math.sqrt(buffer.reduce((sum, value) => sum + (value - 128) ** 2, 0) / buffer.length); setDeviceMessage(`Microphone level ${Math.round(level)} · permission remains active until Stop.`); rafRef.current = requestAnimationFrame(draw); }; draw(); } } catch (e) { setDeviceMessage(String(e.message || "Device test could not start.")); } };
  const stopDeviceTest = () => { cancelAnimationFrame(rafRef.current); for (const track of streamRef.current?.getTracks?.() || []) track.stop(); streamRef.current = null; if (videoRef.current) videoRef.current.srcObject = null; void audioRef.current?.close?.(); audioRef.current = null; setDeviceMessage("Camera and microphone stopped."); };
  useEffect(() => () => stopDeviceTest(), []);
  const keydown = event => { if (["Tab", "Shift", "Control", "Alt", "Meta"].includes(event.key)) return; event.preventDefault(); const modifiers = options.showModifiers ? [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Meta"].filter(Boolean).join("+") : ""; const label = `${modifiers ? `${modifiers}+` : ""}${event.key} · ${event.code}`; setPressed(value => [label, ...value.filter(item => item !== label)].slice(0, 20)); };
  const beginCps = () => { setClicks(0); setScrolls(0); setCps(0); setRemaining(Number(options.testSeconds || 10)); setTestActive(true); };
  const userAgentParts = navigator.userAgent.match(/[A-Za-z][A-Za-z0-9_-]*\/[\d.]+/g)?.map(token => token.split("/")[0]).join(" · ") || "Unknown";
  const shownAgent = options.maskUserAgent ? userAgentParts : navigator.userAgent;
  const output = <div className="nr-device-values">{Object.entries({ "Browser identity": shownAgent, "Viewport": `${window.innerWidth} × ${window.innerHeight}`, "Screen": options.includeScreen ? `${window.screen.width} × ${window.screen.height}` : "Not included", "Pixel ratio": window.devicePixelRatio || 1, "Language": options.includeLocale ? navigator.language : "Not included", "Time zone": options.includeLocale ? Intl.DateTimeFormat().resolvedOptions().timeZone : "Not included", "Online": navigator.onLine, "Touch points": navigator.maxTouchPoints, "MediaRecorder": typeof MediaRecorder !== "undefined", "BarcodeDetector": typeof BarcodeDetector !== "undefined" }).map(([key, value]) => <div key={key}><small>{key}</small><b>{String(value)}</b></div>)}</div>;
  const asideContent = tool.slug === "browser-device-screen-info" ? output : tool.slug === "keyboard-tester-online" ? <><div className="nr-keyboard-zone" tabIndex={0} onKeyDown={keydown} role="application" aria-label="Focus this area and press keys to test them"><b>Focus here, then press keys</b><small>Modifier state is shown only when enabled below.</small><div>{Array.from({ length: 20 }, (_, i) => <i key={i}>{pressed[i]?.split(" · ")[0] || "·"}</i>)}</div></div><p className="nr-muted">{pressed[0] || "No key detected"}</p></> : tool.slug === "mouse-click-scroll-cps-test" ? <><div className="nr-cps-readout"><b>{testActive ? remaining : cps ? cps.toFixed(2) : "—"}</b><small>{testActive ? `seconds left · ${clicks} clicks · ${scrolls} scrolls` : "clicks per second"}</small></div><div className="nr-cps-target" onClick={() => { if (testActive && options.mode !== "Scroll events") setClicks(value => value + 1); }} onWheel={event => { event.preventDefault(); if (testActive && options.mode !== "Click speed") setScrolls(value => value + 1); }} role="button" tabIndex={0}>{testActive ? "Click or scroll inside this test target" : "Press Start test"}</div></> : tool.slug === "webcam-mic-test-online" ? <><video className="nr-camera-preview" ref={videoRef} muted playsInline style={{ transform: options.mirror ? "scaleX(-1)" : undefined }} /><p className="nr-status">{deviceMessage}</p><div className="nr-inline-actions"><button className="nd-run-button" type="button" onClick={streamRef.current ? stopDeviceTest : startDeviceTest}>{streamRef.current ? "Stop test & release devices" : "Request device permission"}</button></div></> : <div className="nr-dead-pixel-demo" style={{ background: colors[colorIndex] }}><b>{colors[colorIndex]}</b></div>;
  return <><ToolFrame tool={tool} onRun={onRun} onClear={() => { setPressed([]); setClicks(0); setScrolls(0); setCps(0); setTestActive(false); setScreenTest(false); stopDeviceTest(); onClear(); }} working={working} error={error} actionLabel={tool.slug === "browser-device-screen-info" ? "Save device report" : "Save local test report"} outputPanel={outputPanel} aside={{ title: tool.slug === "browser-device-screen-info" ? "Browser capability snapshot" : tool.slug === "keyboard-tester-online" ? "Keyboard event tester" : tool.slug === "mouse-click-scroll-cps-test" ? "Click & scroll test" : tool.slug === "webcam-mic-test-online" ? "Camera & microphone" : "Pixel inspection" , content: asideContent }}>
    {tool.slug === "browser-device-screen-info" ? <><Controls tool={tool} options={options} setOption={setOption} /><p className="nr-note">Device and browser measurements can be identifying. Nothing is sent; choose which optional screen or locale values to include.</p></> : tool.slug === "keyboard-tester-online" ? <><Controls tool={tool} options={options} setOption={setOption} /><p className="nr-note">Key events are captured only while the local test area has focus. No global keylogger is used.</p></> : tool.slug === "mouse-click-scroll-cps-test" ? <><Controls tool={tool} options={options} setOption={setOption} /><div className="nr-inline-actions"><button className="nd-run-button" type="button" onClick={beginCps} disabled={testActive}>Start {options.testSeconds || 10}s test</button><button className="nd-quiet-button" type="button" onClick={() => { setClicks(0); setScrolls(0); setCps(0); }}>Reset</button></div><p className="nr-note">The target captures clicks and scroll events only while the timed test is running.</p></> : tool.slug === "webcam-mic-test-online" ? <><Controls tool={tool} options={options} setOption={setOption} /><p className="nr-note">Camera/microphone permissions begin only after pressing the request button. Stop the test to release all media tracks.</p></> : <><Controls tool={tool} options={options} setOption={setOption} /><div className="nr-inline-actions"><button className="nd-run-button" type="button" onClick={async () => { setScreenTest(true); setColorIndex(0); try { await document.documentElement.requestFullscreen?.(); } catch {} }}>Start fullscreen color check</button></div><p className="nr-note">Visual inspection only; this cannot diagnose or repair pixels. Press Escape to exit.</p>{screenTest && <div className="nr-fullscreen-color" style={{ background: colors[colorIndex] }} onClick={() => setColorIndex(value => (value + 1) % colors.length)} role="button" tabIndex={0} aria-label="Click to cycle screen test colors"><span>{colors[colorIndex]} · click or use arrow keys · Escape to close</span></div>}</>}
  </ToolFrame>{screenTest && document.fullscreenElement && <button className="nr-exit-fullscreen" type="button" onClick={() => { setScreenTest(false); void document.exitFullscreen?.(); }}>Exit screen test</button>}</>;
}

function SecurityWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const slug = tool.slug;
  const file = files[0];
  let decoded = null, jwtError = "";
  if (slug === "jwt-decoder-debugger" && input.trim()) { try { decoded = decodeJwt(input); } catch (e) { jwtError = e.message; } }
  return <ToolFrame tool={tool} onRun={onRun} onClear={onClear} working={working} error={error || jwtError} actionLabel={slug === "aes-text-encrypt-decrypt" ? (options.mode === "Decrypt" ? "Decrypt locally" : "Encrypt locally") : slug === "jwt-decoder-debugger" ? "Decode JWT (not verify)" : slug === "sha256-md5-hash-generator" ? "Calculate digest" : slug === "strong-password-generator" ? "Generate strong password" : "Run local security tool"} runDisabled={slug === "strong-password-generator" ? !Object.entries(options).some(([key, value]) => ["upper", "lower", "digits", "symbols"].includes(key) && value) : slug === "sha256-md5-hash-generator" && !input && !file} outputPanel={outputPanel} aside={{ title: slug === "jwt-decoder-debugger" ? "Decoded claims" : slug === "strong-password-generator" ? "Password output" : slug === "sha256-md5-hash-generator" ? "Digest" : "Encryption result", content: <>
    {slug === "jwt-decoder-debugger" && decoded && <div className="nr-json-panels"><div><small>HEADER</small><pre>{JSON.stringify(decoded.header, null, 2)}</pre></div><div><small>PAYLOAD</small><pre>{JSON.stringify(decoded.payload, null, 2)}</pre></div><p className="nr-note">{Number.isFinite(Number(decoded.payload?.exp)) ? `Expiry: ${new Date(Number(decoded.payload.exp) * 1000).toLocaleString()}` : "No exp claim"} · signature bytes: {decoded.signatureBytes} · signature not verified.</p></div>}
    {slug === "jwt-decoder-debugger" && !decoded && <p className="nr-muted">Paste a token to decode its JSON header and payload. No signature verification is performed.</p>}
    {slug === "strong-password-generator" && <><p className="nr-muted">Set length and character groups, then generate. This page does not retain the result after you leave.</p><ResultText result={props.result} /></>}
    {slug === "aes-text-encrypt-decrypt" && <p className="nr-note">AES-GCM uses a random salt and nonce. Store the password separately; this page does not save it.</p>}
    {slug === "sha256-md5-hash-generator" && <ResultText result={props.result} empty="Enter text or choose a file to calculate a digest." />}
  </> }}>
    {slug === "jwt-decoder-debugger" && <SourceEditor slug={slug} input={input} onInputChange={onInputChange} rows={5} />}
    {slug === "strong-password-generator" && <Controls tool={tool} options={options} setOption={setOption} />}
    {slug === "sha256-md5-hash-generator" && <><FileDropzone files={files} accept="*/*" multiple={false} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} /><SourceEditor slug={slug} input={input} onInputChange={onInputChange} rows={6} /><Controls tool={tool} options={options} setOption={setOption} /><p className="nr-note">Hashing is not encryption. Do not use a digest as a password-storage scheme.</p></>}
    {slug === "aes-text-encrypt-decrypt" && <><SourceEditor slug={slug} input={input} onInputChange={onInputChange} rows={8} /><Controls tool={tool} options={options} setOption={setOption} /><p className="nr-note">The password control is masked. If decrypting, paste the complete NISH-AES-GCM-1 JSON envelope into the source editor.</p></>}
    {slug === "strong-password-generator" && <p className="nr-note">Uses the browser cryptographic random generator. Select at least one character group; keep a secure independent copy.</p>}
  </ToolFrame>;
}

export default function NishDevToolsReplacementWorkspace(props) {
  const { tool } = props;
  if (!tool) return null;
  if (CALCULATOR_SLUGS.has(tool.slug)) return <CalculatorWorkspace {...props} />;
  if (["citation-apa-mla-generator", "pdf-merge-combine", "pdf-split-extract-pages", "pdf-rotate-delete-pages", "pdf-to-jpg-png-images", "images-to-pdf-maker", "digital-signature-pad", "invoice-generator-pdf", "resume-builder-ats-pdf"].includes(tool.slug)) return <DocumentWorkspace {...props} />;
  if (["image-compressor-kb-target", "passport-photo-maker-sheet", "image-resizer-pixels-cm", "image-crop-rotate-flip", "heic-png-jpg-webp-converter", "photo-background-remover-wand", "screenshot-beautifier-mockup", "photo-collage-grid-builder", "exif-metadata-viewer-remover", "color-picker-from-image", "qr-code-generator-logo", "favicon-generator-all-sizes"].includes(tool.slug)) return <ImageWorkspace {...props} />;
  if (["pomodoro-focus-timer-pro", "countdown-timer-alarm-fullscreen"].includes(tool.slug)) return <TimerWorkspace {...props} />;
  if (tool.slug === "online-metronome-tuner") return <MetronomeWorkspace {...props} />;
  if (["voice-dictation-notepad", "text-to-speech-voice-reader"].includes(tool.slug)) return tool.slug === "text-to-speech-voice-reader" ? <SpeechWorkspace {...props} /> : <DictationWorkspace {...props} />;
  if (["screen-recorder-webcam", "voice-audio-recorder", "video-to-mp3-audio-extractor"].includes(tool.slug)) return <CaptureWorkspace {...props} />;
  if (["qr-barcode-webcam-scanner"].includes(tool.slug)) return <QRScanner {...props} />;
  if (["browser-device-screen-info", "keyboard-tester-online", "mouse-click-scroll-cps-test", "webcam-mic-test-online", "dead-pixel-screen-test"].includes(tool.slug)) return <BrowserDeviceWorkspace {...props} />;
  if (["strong-password-generator", "jwt-decoder-debugger", "sha256-md5-hash-generator", "aes-text-encrypt-decrypt"].includes(tool.slug)) return <SecurityWorkspace {...props} />;
  return <CodeWorkspace {...props} />;
}

function DictationWorkspace(props) {
  const { tool, input, onInputChange, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  return <ToolFrame tool={tool} onRun={onRun} onClear={onClear} working={working} error={error} actionLabel="Save transcript" outputPanel={outputPanel} aside={{ title: "Editable transcript", content: <ResultText result={props.result} empty="Your transcript appears here as you dictate." /> }}><SpeechRecognitionEditor input={input} onInputChange={onInputChange} options={options} tool={tool} setOption={setOption} /></ToolFrame>;
}
