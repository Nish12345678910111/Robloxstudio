import { useEffect, useMemo, useRef, useState } from "react";
import { buildSandboxDocument, runBrowserTool, TEMP_AI_CLIENT_TOOLS } from "./tempaichat-tools.js";

const STARTING_VALUES = {
  web_search: { query: "latest public technology news" },
  fetch_url_markdown: { url: "https://example.com" },
  api_test: { url: "https://api.github.com/repos/octocat/Hello-World", method: "GET", body: "{\n  \"title\": \"Test post\"\n}" },
  javascript_sandbox: { code: `console.log("Hello from the sandbox");\nreturn { ok: true, total: 2 + 3 };` },
  deep_scrape: { url: "https://example.com" },
  bulk_links: { url: "https://example.com", mode: "links" },
  html_sandbox: { html: `<main class="card"><h1>Hello, world!</h1><p>Edit this component, then refresh the preview.</p><button id="demo">Try it</button></main>`, css: `.card{max-width:420px;margin:24px auto;padding:24px;border-radius:18px;background:#172554;color:#e0e7ff;font-family:system-ui;box-shadow:0 12px 32px #0f172a55}button{padding:10px 14px;border:0;border-radius:9px;background:#818cf8;color:white;cursor:pointer}`, javascript: `document.querySelector('#demo')?.addEventListener('click', () => { document.querySelector('h1').textContent = 'It works!'; });` },
  python_runner: { code: `numbers = [12, 18, 24]
print('Total:', sum(numbers))
print('Average:', sum(numbers) / len(numbers))` },
  js_worker: { code: `const values = [12, 18, 24];
console.log('Total:', values.reduce((sum, value) => sum + value, 0));
return values.map(value => value * 2);` },
  image_generate: { prompt: "A calm futuristic city garden at golden hour, editorial digital illustration", width: "1024", height: "1024" },
  image_ocr: { file: null, language: "eng" },
  image_convert: { file: null, type: "image/webp", width: "1600", height: "1600", quality: "82" },
  qr: { text: "https://nishproductions.pages.dev" },
  chart: { title: "Monthly progress", chartType: "bar", data: JSON.stringify({ labels: ["Jan", "Feb", "Mar", "Apr"], datasets: [{ label: "Visitors", data: [12, 19, 15, 28] }] }, null, 2) },
  mermaid: { definition: `flowchart TD
  A[Start] --> B{Ready?}
  B -- Yes --> C[Build]
  B -- No --> D[Plan]
  D --> B
  C --> E[Done]` },
  zip: { filename: "web-project.zip", files: JSON.stringify({
    "index.html": `<!doctype html>
<html><head><link rel="stylesheet" href="style.css"></head><body><h1>Hello</h1><script src="app.js"></script></body></html>`,
    "style.css": "body { font-family: system-ui; margin: 3rem; }",
    "app.js": "console.log('Ready');",
  }, null, 2) },
  pdf: { action: "merge", files: [], pages: "" },
  youtube: { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", language: "en" },
  wiki: { term: "Artificial intelligence", mode: "wikipedia" },
  weather: { city: "Delhi" },
  currency: { amount: "100", from: "USD", to: "INR" },
  game_lookup: { mode: "roblox", query: "Builderman" },
  tts: { text: "Hello. This is browser text to speech, with a voice and speed you can choose.", voice: "", rate: "1" },
};

const TOOL_ICONS = {
  web_search: "⌕", fetch_url_markdown: "Md", api_test: "API", javascript_sandbox: "JS",
  deep_scrape: "⌕", bulk_links: "↗", html_sandbox: "▣", python_runner: "Py", js_worker: "JS",
  image_generate: "✧", image_ocr: "▧", image_convert: "◈", qr: "▦", chart: "▥", mermaid: "⌘",
  zip: "⬡", pdf: "▤", youtube: "▶", wiki: "W", weather: "☼", currency: "¤", game_lookup: "◉", tts: "◖",
};

function Field({ label, hint, children }) {
  return <label className="temp-ai-tool-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function TextInput({ label, hint, value, onChange, ...props }) {
  return <Field label={label} hint={hint}><input value={value ?? ""} onChange={event => onChange(event.target.value)} {...props} /></Field>;
}

function TextArea({ label, hint, value, onChange, rows = 6, ...props }) {
  return <Field label={label} hint={hint}><textarea value={value ?? ""} rows={rows} onChange={event => onChange(event.target.value)} {...props} /></Field>;
}

function SelectField({ label, hint, value, onChange, options }) {
  return <Field label={label} hint={hint}><select value={value ?? ""} onChange={event => onChange(event.target.value)}>{options.map(([optionValue, text]) => <option value={optionValue} key={optionValue}>{text}</option>)}</select></Field>;
}

function UploadField({ label, hint, onChange, accept, multiple = false }) {
  return <Field label={label} hint={hint}><input type="file" accept={accept} multiple={multiple} onChange={event => onChange(multiple ? Array.from(event.target.files || []) : event.target.files?.[0] || null)} /></Field>;
}

const makeId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export default function TempAIChatTools({ onClose, onStart, onComplete, onFailure, onSpeak, onBusyChange }) {
  const [selected, setSelected] = useState("");
  const [form, setForm] = useState({});
  const [filter, setFilter] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [previewDoc, setPreviewDoc] = useState("");
  const [previewVersion, setPreviewVersion] = useState(0);
  const [voices, setVoices] = useState([]);
  const activeControllerRef = useRef(null);

  useEffect(() => {
    const abortTool = () => activeControllerRef.current?.abort();
    window.addEventListener("pagehide", abortTool);
    return () => {
      window.removeEventListener("pagehide", abortTool);
      abortTool();
    };
  }, []);

  useEffect(() => {
    const updateVoices = () => {
      const items = window.speechSynthesis?.getVoices?.() || [];
      setVoices(items);
    };
    updateVoices();
    window.speechSynthesis?.addEventListener?.("voiceschanged", updateVoices);
    return () => window.speechSynthesis?.removeEventListener?.("voiceschanged", updateVoices);
  }, []);

  useEffect(() => {
    const closeOnEscape = event => {
      if (event.key === "Escape" && !running) onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose, running]);

  const activeTool = TEMP_AI_CLIENT_TOOLS.find(tool => tool.id === selected);
  const filteredTools = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return query ? TEMP_AI_CLIENT_TOOLS.filter(tool => `${tool.label} ${tool.description} ${tool.category}`.toLowerCase().includes(query)) : TEMP_AI_CLIENT_TOOLS;
  }, [filter]);

  function pickTool(toolId) {
    setSelected(toolId);
    setForm({ ...(STARTING_VALUES[toolId] || {}) });
    setError("");
    if (toolId === "html_sandbox") setPreviewDoc(buildSandboxDocument(STARTING_VALUES.html_sandbox));
  }

  function update(field, value) {
    setForm(current => ({ ...current, [field]: value }));
  }

  function goBack() {
    if (running) return;
    setSelected(""); setError(""); setPreviewDoc("");
  }

  async function run() {
    if (!activeTool || running) return;
    const assistantId = makeId();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    setError(""); setRunning(true); onBusyChange?.(true);
    try {
      onStart?.({ tool: activeTool, input: form, assistantId });
      const result = await runBrowserTool(activeTool.id, form, {
        signal: controller.signal,
        onSpeak: (text, voice, rate) => onSpeak?.(text, voice, rate, assistantId),
      });
      if (controller.signal.aborted) throw new DOMException("The browser tool was cancelled.", "AbortError");
      onComplete({ tool: activeTool, result, input: form, assistantId });
      onClose();
    } catch (reason) {
      const message = controller.signal.aborted ? "The browser tool was cancelled." : reason?.message || "This tool could not complete. Please try again.";
      onFailure?.({ tool: activeTool, input: form, assistantId, error: message });
      setError(message);
    } finally {
      if (activeControllerRef.current === controller) activeControllerRef.current = null;
      setRunning(false); onBusyChange?.(false);
    }
  }

  function cancelRun() {
    activeControllerRef.current?.abort();
  }

  function renderForm() {
    const text = (key, label, hint, props = {}) => <TextInput key={key} label={label} hint={hint} value={form[key]} onChange={value => update(key, value)} {...props} />;
    const area = (key, label, hint, props = {}) => <TextArea key={key} label={label} hint={hint} value={form[key]} onChange={value => update(key, value)} {...props} />;
    const select = (key, label, options, hint) => <SelectField key={key} label={label} hint={hint} value={form[key]} onChange={value => update(key, value)} options={options} />;
    const upload = (label, key, accept, multiple, hint) => <UploadField key={key} label={label} hint={hint} accept={accept} multiple={multiple} onChange={value => update(key, value)} />;
    switch (selected) {
      case "web_search": return <>{text("query", "Search query", "One Jina Search request; six-second timeout, no fallback provider.", { placeholder: "Recent browser security news" })}</>;
      case "fetch_url_markdown": return <>{text("url", "Public HTTPS webpage URL", "Fetched through Jina Reader; response is untrusted Markdown. Six-second timeout.", { type: "url", placeholder: "https://example.com/article" })}</>;
      case "api_test": return <>{text("url", "Allowlisted HTTPS API URL", "Supported hosts include api.github.com, jsonplaceholder.typicode.com, dummyjson.com, httpbin.org, and postman-echo.com. POST works only on safe demo/echo paths.", { type: "url", placeholder: "https://api.github.com/repos/octocat/Hello-World" })}{select("method", "Method", [["GET", "GET · read only"], ["POST", "POST · safe demo/echo only"]])}{form.method === "POST" && area("body", "JSON body", "JSON object only; 8,000 characters maximum. Secret-like field names are blocked.", { rows: 7, spellCheck: false })}</>;
      case "javascript_sandbox": return <>{area("code", "JavaScript code", "Network-restricted Web Worker; hard three-second timeout. Use console.log(...) or return a value.", { rows: 9, spellCheck: false })}<p className="temp-ai-tool-warning">Logs and return values are untrusted data. The worker has no network access and is terminated on timeout.</p></>;
      case "deep_scrape": return <>{text("url", "Public webpage URL", "The URL is sent to r.jina.ai for Markdown extraction.", { type: "url", placeholder: "https://example.com/article" })}</>;
      case "bulk_links": return <>{text("url", "Public webpage or sitemap URL", "Pages that block public access or CORS may limit extraction.", { type: "url", placeholder: "https://example.com" })}{select("mode", "Extract", [["links", "Page links"], ["images", "Page images"], ["sitemap", "Sitemap URLs"]])}</>;
      case "html_sandbox": return <><TextArea label="HTML markup" value={form.html} rows={5} onChange={value => update("html", value)} hint="Markup only; place JavaScript in the separate field. External resources are blocked." /><TextArea label="CSS" value={form.css} rows={4} onChange={value => update("css", value)} /><TextArea label="JavaScript" value={form.javascript} rows={5} onChange={value => update("javascript", value)} hint="Runs in a sandboxed iframe with no same-origin or network access." /><div className="temp-ai-tool-preview"><div><b>Live preview</b><button type="button" onClick={() => { setPreviewDoc(buildSandboxDocument(form)); setPreviewVersion(value => value + 1); }}>Refresh preview</button></div><iframe title="Live sandbox preview" sandbox="allow-scripts" srcDoc={previewDoc || buildSandboxDocument(form)} key={previewVersion} /></div></>;
      case "python_runner": return <>{area("code", "Python code", "Runs in Pyodide WebAssembly inside an opaque-origin frame and Web Worker; first run downloads the runtime.", { rows: 9, spellCheck: false })}<p className="temp-ai-tool-warning">The worker cannot access the chat page or its session data. The runtime uses jsDelivr; common network APIs are disabled before your code runs. Avoid untrusted code that could consume browser memory.</p></>;
      case "js_worker": return <>{area("code", "JavaScript code", "Runs in a background Web Worker for up to 8 seconds. Use console.log(...) or return a value.", { rows: 9, spellCheck: false })}<p className="temp-ai-tool-warning">An opaque-origin sandbox and Content Security Policy block chat-page access and network requests. Do not run untrusted snippets; they can still consume browser CPU or memory.</p></>;
      case "image_generate": return <>{area("prompt", "Image prompt", "The prompt is sent to the public Pollinations image service (no key required).", { rows: 4, maxLength: 600 })}{select("width", "Width", [["512", "512 px"], ["768", "768 px"], ["1024", "1024 px"], ["1536", "1536 px"]])}{select("height", "Height", [["512", "512 px"], ["768", "768 px"], ["1024", "1024 px"], ["1536", "1536 px"]])}</>;
      case "image_ocr": return <>{upload("Screenshot or image", "file", "image/png,image/jpeg,image/webp,image/gif,image/bmp", false, "The image is processed in an opaque-origin frame; Tesseract and language data are fetched from public CDNs.")}{text("language", "Language code", "Tesseract code, for example eng, hin, or eng+hin.", { placeholder: "eng" })}</>;
      case "image_convert": return <>{upload("Source image", "file", "image/png,image/jpeg,image/webp", false, "PNG, JPEG, and WebP files are processed locally; files up to 20 MB.")}{select("type", "Output format", [["image/webp", "WebP (smallest)"], ["image/jpeg", "JPEG"], ["image/png", "PNG (lossless)"]])}{text("width", "Maximum width", "Keeps the original aspect ratio; dimensions are capped at 4,096 px.", { type: "number", min: 1, max: 4096 })}{text("height", "Maximum height", "Keeps the original aspect ratio; dimensions are capped at 4,096 px.", { type: "number", min: 1, max: 4096 })}{text("quality", "Quality (1–100)", "Used by WebP and JPEG.", { type: "number", min: 1, max: 100 })}</>;
      case "qr": return <>{area("text", "Text or URL", "Create a downloadable QR code (maximum 2,000 characters).", { rows: 4, maxLength: 2000 })}</>;
      case "chart": return <>{text("title", "Chart title", "Optional.", { placeholder: "Monthly progress" })}{select("chartType", "Chart type", [["bar", "Bar"], ["line", "Line"], ["pie", "Pie"], ["doughnut", "Doughnut"], ["radar", "Radar"]])}{area("data", "Chart data (JSON)", 'Format: { "labels": ["A", "B"], "datasets": [{ "label": "Series", "data": [3, 5] }] }', { rows: 10, spellCheck: false })}</>;
      case "mermaid": return <>{area("definition", "Mermaid definition", "For example: flowchart TD; A[Start] --> B[Done]. Mermaid renders to SVG in the browser.", { rows: 9, spellCheck: false })}</>;
      case "zip": return <>{text("filename", "ZIP filename", "Use JSON below to define project files.", { placeholder: "web-project.zip" })}{area("files", "Project files (JSON)", 'A JSON object mapping relative filenames to text, e.g. { "index.html": "...", "style.css": "...", "app.js": "..." }.', { rows: 11, spellCheck: false })}</>;
      case "pdf": return <>{select("action", "Action", [["merge", "Merge PDFs"], ["split", "Split one PDF"]])}{upload("PDF files", "files", "application/pdf,.pdf", form.action !== "split", form.action === "split" ? "Choose one PDF. Leave pages blank to split each page into a ZIP." : "Choose 2–12 PDFs, each smaller than 20 MB.")}{form.action === "split" && text("pages", "Pages to extract (optional)", "Use ranges like 1-3,5. Leave blank to create one PDF per page inside a ZIP.", { placeholder: "1-3,5" })}</>;
      case "youtube": return <>{text("url", "YouTube video URL", "Public title/thumbnail via noembed; captions via the signed-in YouTube caption helper.", { type: "url", placeholder: "https://youtube.com/watch?v=..." })}{text("language", "Caption language", "Try en, hi, es, or another two-letter language code.", { placeholder: "en" })}</>;
      case "wiki": return <>{select("mode", "Lookup", [["wikipedia", "Wikipedia summary"], ["dictionary", "Wiktionary definition"]])}{text("term", "Topic or word", "Fetched from Wikipedia or Wiktionary public APIs.", { placeholder: "Artificial intelligence" })}</>;
      case "weather": return <>{text("city", "City or town", "Only the place name is sent to Open-Meteo geocoding.", { placeholder: "Delhi" })}</>;
      case "currency": return <>{text("amount", "Amount", "Uses a public exchange-rate feed; rates are indicative.", { type: "number", min: 0, step: "any" })}<div className="temp-ai-tool-inline-fields">{text("from", "From code", "USD, EUR, INR, BTC, ETH…", { placeholder: "USD" })}{text("to", "To code", "150+ fiat/crypto codes where available.", { placeholder: "INR" })}</div></>;
      case "game_lookup": return <>{select("mode", "Lookup", [["roblox", "Roblox user profile"], ["minecraft", "Minecraft server status"]])}{text("query", form.mode === "minecraft" ? "Server address" : "Roblox username", form.mode === "minecraft" ? "Example: play.example.net:25565" : "Public Roblox profile only.", { placeholder: form.mode === "minecraft" ? "play.example.net" : "Builderman" })}</>;
      case "tts": return <>{area("text", "Text to read", "Text is passed to your browser or operating system's selected speech engine; some voices may use online services.", { rows: 5, maxLength: 8000 })}{voices.length > 0 && <SelectField label="Voice" value={form.voice || ""} onChange={value => update("voice", value)} options={[["", "Browser default"], ...voices.map(voice => [voice.voiceURI, `${voice.name}${voice.lang ? ` · ${voice.lang}` : ""}`])]} />}<Field label={`Speech speed · ${Number(form.rate || 1).toFixed(1)}×`}><input type="range" min="0.5" max="2" step="0.1" value={form.rate || "1"} onChange={event => update("rate", event.target.value)} /></Field></>;
      default: return null;
    }
  }

  function chooseDefault() {
    if (!selected) return;
    setForm({ ...(STARTING_VALUES[selected] || {}) }); setError("");
    if (selected === "html_sandbox") setPreviewDoc(buildSandboxDocument(STARTING_VALUES.html_sandbox));
  }

  return <div className="temp-ai-tools-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !running) onClose(); }}>
    <section className="temp-ai-tools-dialog" role="dialog" aria-modal="true" aria-label="Nish AI Chat tools">
      <header className="temp-ai-tools-header">
        <div><small>LOCAL &amp; PUBLIC UTILITIES</small><b>{activeTool?.label || "Toolbox"}</b><p>{activeTool?.description || "23 browser tools for research, building, files, and live public data."}</p></div>
        <button type="button" className="temp-ai-tools-close" aria-label="Close toolbox" onClick={onClose} disabled={running}>×</button>
      </header>
      {!activeTool ? <>
        <div className="temp-ai-tools-search"><input type="search" value={filter} onChange={event => setFilter(event.target.value)} placeholder="Find a tool…" aria-label="Find a tool" /><span>{filteredTools.length} tools</span></div>
        <p className="temp-ai-tools-privacy">File tools run in this browser; library-backed tools use an opaque-origin sandbox with no chat-page access. Pinned libraries or OCR language data may download from public CDNs. Network tools send only the URL, prompt, city, ID, or query you enter to the listed provider.</p>
        <div className="temp-ai-tool-grid">{filteredTools.map(tool => <button key={tool.id} type="button" className="temp-ai-tool-card" onClick={() => pickTool(tool.id)}>
          <span className="temp-ai-tool-card-icon" aria-hidden="true">{TOOL_ICONS[tool.id]}</span><span><b>{tool.label}</b><small>{tool.description}</small><em>{tool.category}</em></span><i aria-hidden="true">↗</i>
        </button>)}</div>
        <footer className="temp-ai-tools-footer"><span>Do not send passwords or confidential information to external services.</span><button type="button" onClick={onClose}>Done</button></footer>
      </> : <>
        <div className="temp-ai-tool-form-scroll">
          <div className="temp-ai-tool-form-actions"><button type="button" className="temp-ai-tool-back" onClick={goBack}>← All tools</button><button type="button" className="temp-ai-tool-reset" onClick={chooseDefault}>Reset example</button></div>
          <div className="temp-ai-tool-fields">{renderForm()}</div>
          {error && <div className="temp-ai-tool-error" role="alert">{error}</div>}
        </div>
        <footer className="temp-ai-tools-footer"><span>{running ? <><i className="temp-ai-tool-spinner" /> Working… This may take a moment.</> : "Tool results are added to this temporary conversation."}</span>{running && <button type="button" className="temp-ai-tool-cancel" onClick={cancelRun}>Cancel</button>}<button type="button" className="temp-ai-tool-run" onClick={run} disabled={running}>{running ? "Running…" : "Run tool"}</button></footer>
      </>}
    </section>
  </div>;
}
