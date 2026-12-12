import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NISH_DEVTOOLS, NISH_DEVTOOLS_CATEGORIES, NISH_DEVTOOL_BY_SLUG } from "./nish-devtools-catalog.js";
import { byteLength, formatBytes, runNishDevTool, sizeDelta } from "./nish-devtools-core.js";
import "./nishdevtools.css";

const ROOT_PATH = "/nishdevtools";
const textFileExtensions = new Set(["txt", "md", "markdown", "json", "csv", "js", "mjs", "cjs", "css", "html", "svg", "xml", "yaml", "yml", "toml", "sql", "sh", "lua", "luau", "py", "diff", "b64", "jwt"]);

function currentSlug() {
  const pathname = String(window.location.pathname || "").replace(/\/+$/, "");
  if (!pathname.startsWith(`${ROOT_PATH}/`)) return "";
  try { return decodeURIComponent(pathname.slice(ROOT_PATH.length + 1)); }
  catch { return ""; }
}

function makeOptions(tool) {
  return Object.fromEntries((tool?.controls || []).map(control => [control.key, control.initial]));
}

function toolHref(slug) {
  return slug ? `${ROOT_PATH}/${encodeURIComponent(slug)}` : ROOT_PATH;
}

function ArrowIcon() {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h11M10 4.5 15.5 10 10 15.5" /></svg>;
}

function formatElapsed(startedAt) {
  if (!startedAt) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1_000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function supportedRecorderMime(candidates) {
  if (typeof MediaRecorder === "undefined") return "";
  return candidates.find(type => MediaRecorder.isTypeSupported(type)) || "";
}

function InputControl({ control, value, onChange }) {
  const id = `nish-devtools-${control.key}`;
  if (control.type === "checkbox") return <label className="nd-control nd-checkbox" htmlFor={id}>
    <span>{control.label}</span><input id={id} type="checkbox" checked={Boolean(value)} onChange={event => onChange(event.target.checked)} /><i aria-hidden="true" />
  </label>;
  if (control.type === "select") return <label className="nd-control" htmlFor={id}><span>{control.label}</span><select id={id} value={String(value ?? control.initial ?? "")} onChange={event => onChange(event.target.value)}>{control.values.map(item => <option value={item} key={item}>{item}</option>)}</select></label>;
  if (control.type === "textarea") return <label className="nd-control nd-control-wide" htmlFor={id}><span>{control.label}</span><textarea id={id} value={String(value ?? "")} onChange={event => onChange(event.target.value)} rows={5} spellCheck="false" /></label>;
  return <label className="nd-control" htmlFor={id}><span>{control.label}</span><input id={id} type={control.type === "number" ? "number" : "text"} value={String(value ?? "")} min={control.min} max={control.max} step={control.step} onChange={event => onChange(control.type === "number" ? Number(event.target.value) : event.target.value)} /></label>;
}

function ToolIcon({ slug }) {
  const icons = { base64: "01", "json-formatter": "{}", "video-fps": "▶", "image-compressor": "◈", "pdf-merger": "▧", "qr-generator": "▦", "password-generator": "✳", "hash-generator": "#", "zip-manager": "▣" };
  return <span className="nd-tool-icon" aria-hidden="true">{icons[slug] || "✦"}</span>;
}

function OutputPreview({ result, previewUrl }) {
  if (!result) return <div className="nd-preview-empty"><span>◈</span><b>Output preview</b><small>Run the tool to see a local result.</small></div>;
  if (result.previewHtml) return <iframe className="nd-preview-frame" title="Sanitized local preview" sandbox="" srcDoc={result.previewHtml} />;
  if (!previewUrl) return <div className="nd-preview-empty"><span>✓</span><b>Output is ready</b><small>Use Download or Copy Output to save it locally.</small></div>;
  if (result.previewType === "image" || result.mediaType?.startsWith("image/")) return <img className="nd-preview-image" src={previewUrl} alt={`Preview of ${result.filename}`} />;
  if (result.previewType === "video" || result.mediaType?.startsWith("video/")) return <video className="nd-preview-media" src={previewUrl} controls playsInline />;
  if (result.previewType === "audio" || result.mediaType?.startsWith("audio/")) return <audio className="nd-preview-audio" src={previewUrl} controls />;
  if (result.previewType === "pdf" || result.mediaType === "application/pdf") return <object className="nd-preview-pdf" data={previewUrl} type="application/pdf"><p>PDF is ready. Use Download to save it.</p></object>;
  if (result.mediaType === "application/zip" || result.previewType === "text") return <div className="nd-preview-empty"><span>{result.mediaType === "application/zip" ? "▣" : "✓"}</span><b>{result.filename}</b><small>{result.text || "Local file created."}</small></div>;
  return <div className="nd-preview-empty"><span>✓</span><b>{result.filename}</b><small>{result.text || "Output is ready to download."}</small></div>;
}

export default function NishDevToolsPage() {
  const [slug, setSlug] = useState(currentSlug);
  const [input, setInput] = useState("");
  const [files, setFiles] = useState([]);
  const [options, setOptions] = useState({});
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All categories");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingStartedAt, setRecordingStartedAt] = useState(0);
  const [clock, setClock] = useState(0);
  const [previewUrl, setPreviewUrl] = useState("");
  const fileInputRef = useRef(null);
  const recorderRef = useRef(null);
  const captureRef = useRef(null);
  const visualizerRef = useRef(null);
  const animationFrameRef = useRef(0);
  const tool = NISH_DEVTOOL_BY_SLUG.get(slug) || null;

  const visibleTools = useMemo(() => NISH_DEVTOOLS.filter(item => {
    const matchesCategory = category === "All categories" || item.category === category;
    const terms = `${item.title} ${item.slug} ${item.category} ${item.description}`.toLowerCase();
    return matchesCategory && terms.includes(search.trim().toLowerCase());
  }), [category, search]);

  useEffect(() => {
    const onPopState = () => { setSlug(currentSlug()); setDrawerOpen(false); };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const title = tool ? `${tool.title} | Nish DevTools` : "Nish DevTools | Browser-only Developer Tools";
    const description = tool ? `${tool.description} ${tool.notes}`.slice(0, 300) : "50 fast developer tools that run entirely in your browser. Convert files, format data, inspect media, and create downloads locally.";
    const previousTitle = document.title;
    const meta = document.querySelector('meta[name="description"]');
    const previousDescription = meta?.content || "";
    document.title = title;
    if (meta) meta.content = description;
    return () => {
      document.title = previousTitle;
      if (meta) meta.content = previousDescription;
    };
  }, [tool]);

  useEffect(() => {
    setInput(""); setFiles([]); setOptions(makeOptions(tool)); setResult(null); setError(""); setNotice(""); setWorking(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [slug]);

  useEffect(() => {
    if (!result?.blob) { setPreviewUrl(""); return undefined; }
    const url = URL.createObjectURL(result.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);

  useEffect(() => {
    if (!recording) { setClock(0); return undefined; }
    const timer = window.setInterval(() => setClock(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    const active = captureRef.current;
    if (!recording || tool?.capture !== "microphone" || !active?.stream || !visualizerRef.current) return undefined;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return undefined;
    const audioContext = new AudioContextClass();
    const source = audioContext.createMediaStreamSource(active.stream);
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const canvas = visualizerRef.current;
    const context = canvas.getContext("2d");
    const values = new Uint8Array(analyser.frequencyBinCount);
    const draw = () => {
      analyser.getByteTimeDomainData(values);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.lineWidth = 2;
      context.strokeStyle = "#76a5ff";
      context.beginPath();
      values.forEach((value, index) => {
        const x = index / (values.length - 1) * canvas.width;
        const y = value / 255 * canvas.height;
        if (!index) context.moveTo(x, y); else context.lineTo(x, y);
      });
      context.stroke();
      animationFrameRef.current = requestAnimationFrame(draw);
    };
    draw();
    return () => { cancelAnimationFrame(animationFrameRef.current); source.disconnect(); void audioContext.close(); };
  }, [recording, tool]);

  const navigate = useCallback(nextSlug => {
    const destination = toolHref(nextSlug);
    if (window.location.pathname !== destination) window.history.pushState({}, "", destination);
    setSlug(nextSlug || "");
    setDrawerOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const setOption = (key, value) => setOptions(current => {
    const next = { ...current, [key]: value };
    if (key === "unitFamily") {
      const defaults = value === "Storage (binary)" ? ["MiB", "GiB"] : value === "Storage (decimal)" ? ["MB", "GB"] : value === "CSS length" ? ["px", "rem"] : value === "Time" ? ["sec", "min"] : ["Mbps", "MB/s"];
      next.fromUnit = defaults[0]; next.toUnit = defaults[1];
    }
    return next;
  });

  const acceptFiles = async fileList => {
    const selected = [...(fileList || [])].filter(Boolean).slice(0, tool?.multiple ? 30 : 1);
    if (!selected.length) return;
    setFiles(selected); setResult(null); setError(""); setNotice("");
    const file = selected[0];
    const extension = file.name.split(".").at(-1)?.toLowerCase() || "";
    const isText = file.type.startsWith("text/") || file.type === "application/json" || textFileExtensions.has(extension);
    if (isText && file.size <= 2_000_000) {
      try { setInput(await file.text()); }
      catch { setInput(""); }
    } else setInput("");
  };

  const run = async () => {
    if (!tool) return;
    if (tool.capture) { await startCapture(); return; }
    setWorking(true); setError(""); setNotice(""); setResult(null);
    try {
      const output = await runNishDevTool(tool.slug, input, files, options);
      setResult(output);
      setNotice(`${output.filename || "Output"} created locally · ${formatBytes(output.blob?.size ?? byteLength(output.text || ""))}`);
    } catch (reason) {
      setError(String(reason?.message || "This tool could not complete in the current browser."));
    } finally { setWorking(false); }
  };

  const startCapture = async () => {
    if (!tool?.capture || recording) return;
    setError(""); setNotice(""); setResult(null);
    try {
      let stream;
      if (!navigator.mediaDevices) throw new Error("Browser media capture is unavailable on this page.");
      if (tool.capture === "screen") {
        if (!navigator.mediaDevices.getDisplayMedia) throw new Error("Screen capture is not supported in this browser.");
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: Boolean(options.includeAudio) });
      } else {
        if (!navigator.mediaDevices.getUserMedia) throw new Error("Microphone capture is not supported in this browser.");
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      if (typeof MediaRecorder === "undefined") { for (const track of stream.getTracks()) track.stop(); throw new Error("MediaRecorder is not available in this browser."); }
      const candidates = tool.capture === "screen"
        ? ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
        : ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
      const mimeType = supportedRecorderMime(candidates);
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks = [];
      const startedAt = Date.now();
      captureRef.current = { stream, recorder, startedAt };
      recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
      recorder.onerror = () => { setError("The browser stopped recording because a media error occurred."); setRecording(false); };
      recorder.onstop = () => {
        const type = recorder.mimeType || mimeType || (tool.capture === "screen" ? "video/webm" : "audio/webm");
        const blob = new Blob(chunks, { type });
        const extension = type.includes("mp4") ? "mp4" : type.includes("ogg") ? "ogg" : "webm";
        const filename = `${tool.capture === "screen" ? "screen-recording" : "voice-recording"}.${extension}`;
        setResult({ blob, filename, mediaType: type, text: `Recorded locally · ${formatBytes(blob.size)} · ${formatElapsed(startedAt)} elapsed`, previewType: tool.capture === "screen" ? "video" : "audio" });
        setNotice(`${filename} created locally · ${formatBytes(blob.size)}`);
        for (const track of stream.getTracks()) track.stop();
        captureRef.current = null;
        setRecording(false);
      };
      recorder.start(250);
      setRecordingStartedAt(startedAt); setRecording(true);
      if (tool.capture === "screen") stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (recorder.state !== "inactive") recorder.stop();
      }, { once: true });
    } catch (reason) {
      setRecording(false);
      setError(String(reason?.message || "Media capture permission was not granted."));
    }
  };

  const stopCapture = () => {
    const recorder = captureRef.current?.recorder;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };

  const copyOutput = async () => {
    if (!result?.text) return;
    try {
      await navigator.clipboard.writeText(result.text);
      setNotice("Output copied to clipboard.");
    } catch {
      setError("Clipboard access was blocked. Select the output text and copy it manually.");
    }
  };

  const downloadOutput = () => {
    if (!result?.blob) return;
    const url = previewUrl || URL.createObjectURL(result.blob);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = result.filename || "nish-devtools-output.txt";
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    if (!previewUrl) URL.revokeObjectURL(url);
  };

  const swap = () => {
    if (!result) return;
    if (result.text) {
      setInput(result.text); setFiles([]);
    } else if (result.blob) {
      const file = new File([result.blob], result.filename || "output.bin", { type: result.mediaType || result.blob.type });
      setFiles([file]); setInput("");
    }
    setResult(null); setNotice("Output moved into the input panel."); setError("");
  };

  const clear = () => {
    setInput(""); setFiles([]); setResult(null); setError(""); setNotice("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  useEffect(() => () => {
    const capture = captureRef.current;
    if (capture?.recorder?.state !== "inactive") capture.recorder.stop();
    for (const track of capture?.stream?.getTracks?.() || []) track.stop();
  }, []);

  const currentInputBytes = files.length ? files.reduce((total, file) => total + file.size, 0) : byteLength(input);
  const currentOutputBytes = result?.blob?.size ?? (result ? byteLength(result.text || "") : 0);
  const delta = result ? sizeDelta(currentInputBytes, currentOutputBytes) : "";

  return <div className="nish-devtools">
    <div className={`nd-scrim${drawerOpen ? " is-open" : ""}`} aria-hidden="true" onClick={() => setDrawerOpen(false)} />
    <aside className={`nd-sidebar${drawerOpen ? " is-open" : ""}`} aria-label="Nish DevTools tool navigation">
      <a className="nd-brand" href="/home" onClick={event => { event.preventDefault(); window.location.href = "/home"; }}>
        <span className="nd-brand-mark">n</span><span><b>Nish</b> DevTools<small>LOCAL CONTROL ROOM</small></span>
      </a>
      <button className="nd-back-home" type="button" onClick={() => window.location.href = "/home"}>← <span>Back to Nish Productions</span></button>
      <div className="nd-search"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4"/></svg><input aria-label="Search tools" placeholder="Find a tool..." value={search} onChange={event => setSearch(event.target.value)} /><kbd>/</kbd></div>
      <label className="nd-filter"><span>TOOL CATEGORY</span><select value={category} onChange={event => setCategory(event.target.value)}><option>All categories</option>{NISH_DEVTOOLS_CATEGORIES.map(item => <option key={item}>{item}</option>)}</select></label>
      <div className="nd-sidebar-heading"><span>ALL TOOLS</span><b>{visibleTools.length.toString().padStart(2, "0")}</b></div>
      <nav className="nd-tool-nav" aria-label="All browser tools">
        <a className={`nd-tool-nav-item${!slug ? " is-active" : ""}`} href={ROOT_PATH} onClick={event => { event.preventDefault(); navigate(""); }}>Overview <span>⌂</span></a>
        {visibleTools.map(item => <a className={`nd-tool-nav-item${item.slug === slug ? " is-active" : ""}`} key={item.slug} href={toolHref(item.slug)} onClick={event => { event.preventDefault(); navigate(item.slug); }}>
          <span className="nd-nav-tool-name"><ToolIcon slug={item.slug} />{item.title}</span><span className="nd-nav-arrow">↗</span>
        </a>)}
        {!visibleTools.length && <p className="nd-no-results">No tools match this search.</p>}
      </nav>
      <div className="nd-sidebar-foot"><span className="nd-online-dot" /> 50 tools · runs in this browser</div>
    </aside>

    <main className="nd-main">
      <header className="nd-topbar">
        <button className="nd-menu-button" type="button" aria-label="Open tool navigation" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}>☰</button>
        <div className="nd-breadcrumb"><a href={ROOT_PATH} onClick={event => { event.preventDefault(); navigate(""); }}>Nish DevTools</a><span>/</span><b>{tool?.title || "Directory"}</b></div>
        <div className="nd-topbar-meta"><span className="nd-browser-dot" /> 100% CLIENT-SIDE <i /> ZERO SERVER</div>
      </header>

      {!tool ? <section className="nd-directory">
        <div className="nd-hero">
          <div className="nd-hero-copy"><p className="nd-eyebrow"><span /> NISH PRODUCTIONS <i /> LOCAL TOOLKIT</p><h1>One browser.<br /><em>50 useful tools.</em></h1><p>Format, convert, inspect, and create files without sending them to a server. Everything runs locally in this browser tab.</p>
            <div className="nd-hero-pills"><span>◈ Private by design</span><span>↗ Works offline after load</span><span>▣ Instant local downloads</span></div>
          </div>
          <div className="nd-hero-orbit" aria-hidden="true"><div className="nd-orbit-core">N</div><span>BASE64</span><span>JSON</span><span>MEDIA</span><span>PDF</span></div>
        </div>
        <div className="nd-directory-head"><div><p className="nd-eyebrow">DEPLOYMENT DIRECTORY</p><h2>Pick a tool to get started.</h2><p>{visibleTools.length} of 50 tools · all processing stays on this device.</p></div><label className="nd-directory-select"><span>FILTER CATEGORY</span><select value={category} onChange={event => setCategory(event.target.value)}><option>All categories</option>{NISH_DEVTOOLS_CATEGORIES.map(item => <option key={item}>{item}</option>)}</select></label></div>
        <div className="nd-tool-cards">{visibleTools.map(item => <a className="nd-tool-card" key={item.slug} href={toolHref(item.slug)} onClick={event => { event.preventDefault(); navigate(item.slug); }}>
          <div className="nd-tool-card-top"><ToolIcon slug={item.slug} /><span className="nd-tool-category">{item.category}</span></div><h3>{item.title}</h3><p>{item.description}</p><span className="nd-card-open">Open tool <ArrowIcon /></span>
        </a>)}</div>
      </section> : <section className="nd-workspace">
        <div className="nd-workspace-heading"><div className="nd-title-group"><ToolIcon slug={tool.slug} /><div><p className="nd-eyebrow">{tool.category.toUpperCase()}</p><h1>{tool.title}</h1></div></div><span className="nd-local-badge"><i /> LOCAL ONLY</span></div>
        <p className="nd-tool-description">{tool.description}</p>
        <div className="nd-workspace-grid">
          <div className="nd-input-column">
            <section className="nd-panel nd-input-panel">
              <div className="nd-panel-head"><div><span className="nd-panel-index">01</span><h2>Input</h2></div><span className="nd-size">{formatBytes(currentInputBytes)}</span></div>
              <div className={`nd-dropzone${dropping ? " is-dragging" : ""}`} onDragEnter={event => { event.preventDefault(); setDropping(true); }} onDragOver={event => { event.preventDefault(); setDropping(true); }} onDragLeave={event => { if (event.currentTarget === event.target) setDropping(false); }} onDrop={event => { event.preventDefault(); setDropping(false); void acceptFiles(event.dataTransfer.files); }}>
                <input ref={fileInputRef} className="nd-file-input" type="file" accept={tool.accept} multiple={tool.multiple} onChange={event => { void acceptFiles(event.target.files); }} aria-label={`Choose file for ${tool.title}`} />
                <button type="button" className="nd-upload-button" onClick={() => fileInputRef.current?.click()}><span>↑</span><span>Drop a file here or <b>browse</b></span></button>
                <small>{tool.multiple ? "Select multiple files in the desired order." : "Files are read locally and never uploaded."}</small>
                {files.length > 0 && <div className="nd-file-list">{files.map((file, index) => <span key={`${file.name}-${index}`}>▤ {file.name} <small>{formatBytes(file.size)}</small><button type="button" aria-label={`Remove ${file.name}`} onClick={() => { setFiles(current => current.filter((_, fileIndex) => fileIndex !== index)); if (fileInputRef.current) fileInputRef.current.value = ""; }}>×</button></span>)}</div>}
              </div>
              <label className="nd-editor-label" htmlFor="nd-input"><span>TEXT / DATA</span><span>{formatBytes(byteLength(input))}</span></label>
              <textarea id="nd-input" className="nd-editor" value={input} onChange={event => { setInput(event.target.value); setResult(null); setError(""); }} placeholder={files.length && !input ? `Local file ready: ${files.length === 1 ? files[0].name : `${files.length} files`}. Drop another file or paste text here.` : tool.placeholder} spellCheck="false" />
              {tool.controls.length > 0 && <div className="nd-controls-grid">{tool.controls.map(control => <InputControl key={control.key} control={control} value={options[control.key] ?? control.initial} onChange={value => setOption(control.key, value)} />)}</div>}
              {tool.capture === "microphone" && <canvas ref={visualizerRef} className={`nd-visualizer${recording ? " is-live" : ""}`} width="700" height="110" aria-label="Microphone level visualizer" />}
              <div className="nd-action-row">
                {recording ? <button type="button" className="nd-run-button is-recording" onClick={stopCapture}><span>■</span> Stop & save <small>{formatElapsed(recordingStartedAt || clock)}</small></button>
                  : <button type="button" className="nd-run-button" onClick={() => void run()} disabled={working}><span>{working ? "◌" : tool.capture ? "●" : "▶"}</span>{working ? "Processing locally…" : tool.capture ? "Start recording" : "Run tool"}<ArrowIcon /></button>}
                <button type="button" className="nd-quiet-button" onClick={clear} disabled={working || recording}>Clear</button>
              </div>
              {working && <p className="nd-progress-note"><span className="nd-spinner" /> Processing locally in this browser. Keep this tab open.</p>}
              {error && <div className="nd-alert is-error" role="alert">{error}</div>}
              {notice && !error && <div className="nd-alert is-success" role="status">{notice}</div>}
            </section>
            <section className="nd-notes-card"><div className="nd-notes-icon">i</div><div><p className="nd-eyebrow">TOOL NOTES</p><h3>Before you run it</h3><p>{tool.notes}</p></div></section>
          </div>

          <section className="nd-panel nd-output-panel">
            <div className="nd-panel-head"><div><span className="nd-panel-index">02</span><h2>Output / Preview</h2></div><span className="nd-size">{formatBytes(currentOutputBytes)}</span></div>
            <div className="nd-output-meta"><span>{result?.filename || "No output yet"}</span>{delta && <b className={delta.includes("smaller") ? "is-positive" : ""}>{delta}</b>}</div>
            <div className="nd-preview-wrap"><OutputPreview result={result} previewUrl={previewUrl} /></div>
            <label className="nd-editor-label" htmlFor="nd-output"><span>OUTPUT TEXT</span><span>{result?.text ? formatBytes(byteLength(result.text)) : "—"}</span></label>
            <textarea id="nd-output" className="nd-editor nd-output-editor" readOnly value={result?.text || ""} placeholder="Output appears here after processing." spellCheck="false" />
            <div className="nd-output-actions">
              <button type="button" onClick={() => void copyOutput()} disabled={!result?.text}>Copy Output</button>
              <button type="button" onClick={downloadOutput} disabled={!result?.blob}>Download</button>
              <button type="button" onClick={swap} disabled={!result}>Swap Input / Output</button>
            </div>
          </section>
        </div>
      </section>}

      <footer className="nd-footer"><span>© {new Date().getFullYear()} NISH PRODUCTIONS</span><span>All tools run locally in your browser · No server uploads</span><a href="/home">Back to project directory <ArrowIcon /></a></footer>
    </main>
  </div>;
}
