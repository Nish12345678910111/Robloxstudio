import { useEffect, useMemo, useRef, useState } from "react";
import { byteLength, formatBytes, runNishDevTool } from "./nish-devtools-core.js";
import IsolatedSandboxFrame from "./IsolatedSandboxFrame.jsx";
import ToolOutputRouter from "./ToolOutputRouter.jsx";

export function useObjectUrl(file) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file) { setUrl(""); return undefined; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

export function FileDropzone({ files = [], accept, multiple = false, inputRef, onAccept, onRemove, onMove }) {
  const [dropping, setDropping] = useState(false);
  const move = (index, step) => onMove?.(index, step);
  return <div className={`nd-dropzone${dropping ? " is-dragging" : ""}`} onDragEnter={event => { event.preventDefault(); setDropping(true); }} onDragOver={event => { event.preventDefault(); setDropping(true); }} onDragLeave={event => { if (event.currentTarget === event.target) setDropping(false); }} onDrop={event => { event.preventDefault(); setDropping(false); onAccept?.(event.dataTransfer.files, multiple); }}>
    <input ref={inputRef} className="nd-file-input" type="file" accept={accept} multiple={multiple} onChange={event => { onAccept?.(event.target.files, multiple); event.target.value = ""; }} aria-label="Choose local file" />
    <button type="button" className="nd-upload-button" onClick={() => inputRef?.current?.click()}><span aria-hidden="true">↑</span><b>{files.length ? "Add file" : "Upload File"}</b></button>
    <small>or drop {multiple ? "files" : "a file"} here · files stay on this device</small>
    {files.length > 0 && <div className="nd-file-list">{files.map((file, index) => <span className="nd-file-row" key={`${file.name}-${file.lastModified}-${index}`}>
      <span className="nd-file-name" title={file.name}>▤ {file.name}</span><small>{formatBytes(file.size)}</small>
      {multiple && <span className="nd-file-order"><button type="button" aria-label={`Move ${file.name} up`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button><button type="button" aria-label={`Move ${file.name} down`} disabled={index === files.length - 1} onClick={() => move(index, 1)}>↓</button></span>}
      <button type="button" aria-label={`Remove ${file.name}`} onClick={() => onRemove?.(index)}>×</button>
    </span>)}</div>}
  </div>;
}

function ToolControls({ children }) {
  return children || null;
}

function ActionRow({ working, onRun, onClear, label = "Run tool" }) {
  return <div className="nd-action-row"><button type="button" className="nd-run-button" onClick={onRun} disabled={working}><span>{working ? "◌" : "▶"}</span>{working ? "Working…" : label}<span aria-hidden="true">→</span></button><button type="button" className="nd-quiet-button" onClick={onClear} disabled={working}>Clear</button></div>;
}

export function CodeWorkspace({ tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, controls, result, error, working, onRun, onClear, outputPanel }) {
  return <div className="nd-workspace-grid nd-code-workspace">
    <section className="nd-panel nd-input-panel">
      <div className="nd-panel-head"><div><span className="nd-step-label">Step 1</span><h2>Input &amp; options</h2></div><span className="nd-size">{formatBytes(files.length ? files.reduce((sum, file) => sum + file.size, 0) : byteLength(input))}</span></div>
      <FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />
      <label className="nd-editor-label" htmlFor="nd-input"><span>{tool.slug === "jwt-decoder" ? "JWT token" : tool.slug === "password-strength" ? "Sample password" : "Type or paste input"}</span><span>{formatBytes(byteLength(input))}</span></label>
      <textarea id="nd-input" className="nd-editor" value={input} onChange={event => onInputChange(event.target.value)} placeholder={files.length && !input ? `Ready: ${files.length === 1 ? files[0].name : `${files.length} files`}. You can also paste text here.` : tool.placeholder || "Type or paste text to get a live result."} spellCheck="false" />
      <ToolControls>{controls}</ToolControls>
      <ActionRow working={working} onRun={onRun} onClear={onClear} label="Run tool" />
      {error && <p className="nd-inline-message is-error" role="alert">{error}</p>}
      {result && <div className="nd-code-stats" aria-live="polite"><span>{result.filename}</span><span>{result.mediaType || "text/plain"}</span><span>{formatBytes(result.blob?.size ?? byteLength(result.text || ""))}</span></div>}
    </section>
    {outputPanel}
  </div>;
}

function Waveform({ file }) {
  const canvasRef = useRef(null);
  const [message, setMessage] = useState("Choose an audio file to draw its waveform.");
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!file || !canvas) { setMessage("Choose an audio file to draw its waveform."); return undefined; }
    const draw = values => {
      if (cancelled || !canvasRef.current) return;
      const ctx = canvasRef.current.getContext("2d");
      if (!ctx) return;
      const width = canvasRef.current.width; const height = canvasRef.current.height;
      ctx.clearRect(0, 0, width, height); ctx.strokeStyle = "#79a4ff"; ctx.lineWidth = 2; ctx.beginPath();
      const middle = height / 2; const stride = Math.max(1, Math.floor(values.length / width));
      for (let x = 0; x < width; x++) {
        let peak = 0; const end = Math.min(values.length, (x + 1) * stride);
        for (let i = x * stride; i < end; i++) peak = Math.max(peak, Math.abs(values[i] || 0));
        const amp = Math.max(2, peak * middle * .9); ctx.moveTo(x, middle - amp); ctx.lineTo(x, middle + amp);
      }
      ctx.stroke();
    };
    (async () => {
      const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContextClass) { setMessage("Waveform decoding is not available in this browser."); return; }
      let context;
      try {
        context = new AudioContextClass();
        const buffer = await context.decodeAudioData(await file.arrayBuffer());
        if (cancelled) return;
        draw(buffer.getChannelData(0));
        setMessage(`${buffer.duration.toFixed(2)} seconds · ${buffer.sampleRate.toLocaleString()} Hz · ${buffer.numberOfChannels} channel${buffer.numberOfChannels === 1 ? "" : "s"}`);
      } catch { if (!cancelled) setMessage("The browser can play this file, but could not decode a waveform preview."); }
      finally { await context?.close().catch(() => {}); }
    })();
    return () => { cancelled = true; };
  }, [file]);
  return <div className="nd-waveform-card"><canvas ref={canvasRef} width="720" height="108" aria-label="Audio waveform preview" /><div><span>Waveform</span><span>{message}</span></div></div>;
}

export function MediaWorkspace({ tool, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, controls, working, onRun, onClear, onFrameCapture, outputPanel }) {
  const file = files[0];
  const previewUrl = useObjectUrl(file);
  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const isVideo = tool.slug.startsWith("video-") || tool.slug === "video-to-audio";
  const rotation = tool.slug === "video-rotate-flip" ? Number.parseInt(String(options.rotation || "0"), 10) || 0 : 0;
  const flip = options.flip === "Flip horizontally" ? "scaleX(-1)" : options.flip === "Flip vertically" ? "scaleY(-1)" : "";
  useEffect(() => { if (videoRef.current && options.speed) videoRef.current.playbackRate = Number(options.speed) || 1; }, [options.speed, previewUrl]);
  useEffect(() => {
    if (!audioRef.current) return;
    audioRef.current.playbackRate = Number(options.speed) || 1;
    if (tool.slug === "audio-volume-booster") {
      const gain = Math.pow(10, Number(options.gainDb || 0) / 20);
      audioRef.current.volume = Math.max(0, Math.min(1, gain));
    }
  }, [options.speed, options.gainDb, previewUrl, tool.slug]);
  const captureCurrentFrame = () => {
    const video = videoRef.current;
    if (!video?.videoWidth || !video?.videoHeight) return;
    const canvas = document.createElement("canvas"); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    canvas.toBlob(blob => { if (blob) onFrameCapture?.({ blob, time: video.currentTime }); }, "image/png");
  };
  return <div className="nd-workspace-grid nd-media-workspace">
    <section className="nd-panel nd-input-panel">
      <div className="nd-panel-head"><div><span className="nd-step-label">Step 1</span><h2>{isVideo ? "Video source & preview" : "Audio source & waveform"}</h2></div>{file && <span className="nd-size">{formatBytes(file.size)}</span>}</div>
      <FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />
      {file ? isVideo ? <div className="nd-media-preview-card"><video ref={videoRef} className="nd-media-element" src={previewUrl} controls playsInline preload="metadata" style={{ transform: [rotation ? `rotate(${rotation}deg)` : "", flip].filter(Boolean).join(" ") || undefined }} /><div className="nd-media-meta"><b>{file.name}</b><span>Local preview · no upload</span>{tool.slug === "video-frame-grabber" && <button type="button" className="nd-quiet-button" onClick={captureCurrentFrame}>Capture current frame</button>}</div></div>
        : <div className="nd-media-preview-card"><Waveform file={file} /><audio ref={audioRef} className="nd-preview-audio" src={previewUrl} controls preload="metadata" /><div className="nd-media-meta"><b>{file.name}</b><span>Local audio preview</span></div></div>
        : <div className="nd-media-empty"><span>♫</span><b>Preview appears here</b><small>Upload a local {isVideo ? "video" : "audio"} to see its player, duration and waveform.</small></div>}
      {controls}
      <ActionRow working={working} onRun={onRun} onClear={onClear} label={isVideo ? "Process video" : "Process audio"} />
    </section>
    {outputPanel}
  </div>;
}

function drawColorMatrix(context, width, height, vision) {
  const matrices = {
    Protanopia: [[.567, .433, 0], [.558, .442, 0], [0, .242, .758]],
    Deuteranopia: [[.625, .375, 0], [.7, .3, 0], [0, .3, .7]],
    Tritanopia: [[.95, .05, 0], [0, .433, .567], [0, .475, .525]],
    Grayscale: [[.2126, .7152, .0722], [.2126, .7152, .0722], [.2126, .7152, .0722]],
  };
  const matrix = matrices[vision];
  if (!matrix) return;
  const image = context.getImageData(0, 0, width, height); const data = image.data;
  for (let i = 0; i < data.length; i += 4) { const [r, g, b] = [data[i], data[i + 1], data[i + 2]]; data[i] = Math.min(255, r * matrix[0][0] + g * matrix[0][1] + b * matrix[0][2]); data[i + 1] = Math.min(255, r * matrix[1][0] + g * matrix[1][1] + b * matrix[1][2]); data[i + 2] = Math.min(255, r * matrix[2][0] + g * matrix[2][1] + b * matrix[2][2]); }
  context.putImageData(image, 0, 0);
}

function PreviewCanvas({ tool, files, options, setOption }) {
  const file = files[0]; const url = useObjectUrl(file); const canvasRef = useRef(null);
  const [image, setImage] = useState(null); const [dimensions, setDimensions] = useState(null); const [palette, setPalette] = useState([]); const [dragStart, setDragStart] = useState(null);
  useEffect(() => {
    setImage(null); setDimensions(null);
    if (!url) return undefined;
    const next = new Image(); next.onload = () => { setImage(next); setDimensions({ width: next.naturalWidth, height: next.naturalHeight }); }; next.onerror = () => setDimensions(null); next.src = url;
    return () => { next.onload = null; next.onerror = null; };
  }, [url]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) { setPalette([]); return; }
    const sourceWidth = image.naturalWidth || image.width; const sourceHeight = image.naturalHeight || image.height;
    let targetWidth = sourceWidth; let targetHeight = sourceHeight;
    if (tool.slug === "image-resizer") {
      const requestedWidth = Math.max(1, Number(options.width || sourceWidth)); const requestedHeight = Math.max(1, Number(options.height || sourceHeight));
      if (options.keepAspect !== false) { const ratio = Math.min(requestedWidth / sourceWidth, requestedHeight / sourceHeight); targetWidth = Math.round(sourceWidth * ratio); targetHeight = Math.round(sourceHeight * ratio); }
      else { targetWidth = requestedWidth; targetHeight = requestedHeight; }
    }
    const scale = Math.min(1, 1200 / Math.max(targetWidth, targetHeight));
    canvas.width = Math.max(1, Math.round(targetWidth * scale)); canvas.height = Math.max(1, Math.round(targetHeight * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true }); if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (tool.slug === "color-blindness-sim") drawColorMatrix(context, canvas.width, canvas.height, options.vision || "Protanopia");
    if (tool.slug === "image-watermark" || tool.slug === "meme-generator") {
      const size = Math.max(12, Math.min(72, Number(options.fontSize || canvas.width * .06) * scale));
      const lines = tool.slug === "meme-generator" ? [[String(options.topText || "WHEN IT WORKS"), "top"], [String(options.bottomText || "ON THE FIRST TRY"), "bottom"]] : [[String(options.watermark || "Nish DevTools"), String(options.position || "Bottom right").toLowerCase()]];
      context.save(); context.font = `900 ${size}px Impact, Arial, sans-serif`; context.textAlign = "center"; context.lineJoin = "round"; context.globalAlpha = tool.slug === "image-watermark" ? Math.max(.05, Math.min(1, Number(options.opacity || 65) / 100)) : 1;
      for (const [text, position] of lines) { const y = position === "top" ? size * 1.35 : position === "bottom" ? canvas.height - size * .55 : position.includes("top") ? size * 1.4 : position === "center" ? canvas.height / 2 : canvas.height - size * .65; const x = position.includes("left") ? canvas.width * .3 : position.includes("right") ? canvas.width * .7 : canvas.width / 2; context.lineWidth = Math.max(2, size / 10); context.strokeStyle = "#111"; context.fillStyle = "#fff"; context.strokeText(text.slice(0, 100), x, y, canvas.width * .92); context.fillText(text.slice(0, 100), x, y, canvas.width * .92); }
      context.restore();
    }
    if (tool.slug === "image-blur-censor") {
      const x = canvas.width * Math.max(0, Math.min(100, Number(options.x ?? 25))) / 100; const y = canvas.height * Math.max(0, Math.min(100, Number(options.y ?? 25))) / 100;
      const width = canvas.width * Math.max(1, Math.min(100, Number(options.width ?? 40))) / 100; const height = canvas.height * Math.max(1, Math.min(100, Number(options.height ?? 20))) / 100;
      context.save(); context.strokeStyle = "#f4f7ff"; context.lineWidth = Math.max(2, canvas.width / 300); context.setLineDash([8, 5]); context.fillStyle = options.effect === "Solid color" ? (options.color || "#111111") : "rgba(126, 91, 238, .52)"; context.fillRect(x, y, width, height); context.strokeRect(x, y, width, height); context.restore();
    }
    if (tool.slug === "sprite-sheet-cutter") {
      const columns = Math.max(1, Math.min(64, Number(options.columns || 4))); const rows = Math.max(1, Math.min(64, Number(options.rows || 4)));
      context.save(); context.strokeStyle = "#f5f7ffcc"; context.lineWidth = 1; context.setLineDash([5, 4]);
      for (let column = 1; column < columns; column++) { context.beginPath(); context.moveTo(canvas.width * column / columns, 0); context.lineTo(canvas.width * column / columns, canvas.height); context.stroke(); }
      for (let row = 1; row < rows; row++) { context.beginPath(); context.moveTo(0, canvas.height * row / rows); context.lineTo(canvas.width, canvas.height * row / rows); context.stroke(); }
      context.restore();
    }
    const stats = new Map(); const sample = context.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 0; i < sample.length; i += 20) { if (sample[i + 3] < 80) continue; const key = [sample[i], sample[i + 1], sample[i + 2]].map(value => Math.round(value / 32) * 32).map(value => Math.min(255, value).toString(16).padStart(2, "0")).join(""); stats.set(key, (stats.get(key) || 0) + 1); }
    setPalette([...stats].sort((a, b) => b[1] - a[1]).slice(0, Math.max(2, Math.min(24, Number(options.colors || 8)))).map(([hex]) => `#${hex}`));
    setDimensions({ width: targetWidth, height: targetHeight });
  }, [image, tool.slug, options]);
  const beginSelection = event => { if (tool.slug !== "image-blur-censor") return; event.currentTarget.setPointerCapture?.(event.pointerId); const bounds = event.currentTarget.getBoundingClientRect(); setDragStart({ x: (event.clientX - bounds.left) / bounds.width * 100, y: (event.clientY - bounds.top) / bounds.height * 100 }); };
  const endSelection = event => { if (!dragStart || tool.slug !== "image-blur-censor") return; const bounds = event.currentTarget.getBoundingClientRect(); const endX = (event.clientX - bounds.left) / bounds.width * 100; const endY = (event.clientY - bounds.top) / bounds.height * 100; const left = Math.min(dragStart.x, endX); const top = Math.min(dragStart.y, endY); setOption("x", Math.round(left)); setOption("y", Math.round(top)); setOption("width", Math.max(1, Math.round(Math.abs(endX - dragStart.x)))); setOption("height", Math.max(1, Math.round(Math.abs(endY - dragStart.y)))); setDragStart(null); };
  if (!file) return <div className="nd-live-empty"><span>◈</span><b>Canvas preview</b><small>Upload a local image to preview edits and dimensions as you adjust controls.</small></div>;
  return <div className={`nd-visual-preview nd-visual-${tool.slug}`}>
    <div className="nd-canvas-stage" style={tool.slug === "thumbnail-previewer" ? { aspectRatio: options.preset === "Square 1:1" ? "1 / 1" : options.preset === "Story 9:16" ? "9 / 16" : "16 / 9" } : undefined}>
      <canvas ref={canvasRef} className="nd-live-canvas" onPointerDown={beginSelection} onPointerUp={endSelection} aria-label={`${tool.title} live canvas preview`} />
      {tool.slug === "image-blur-censor" && <span className="nd-censor-instruction">Drag across the image to choose a censor area</span>}
      {tool.slug === "thumbnail-previewer" && <span className="nd-safe-zone">Safe text area</span>}
    </div>
    <div className="nd-visual-meta"><span>{dimensions ? `${dimensions.width.toLocaleString()} × ${dimensions.height.toLocaleString()} px` : "Loading preview…"}</span><span>{formatBytes(file.size)} source</span></div>
    {tool.slug === "color-palette" && palette.length > 0 && <div className="nd-palette-swatches" aria-label="Live color palette">{palette.map(color => <button type="button" key={color} title={`Copy ${color}`} onClick={() => void navigator.clipboard?.writeText(color)}><i style={{ backgroundColor: color }} />{color}</button>)}</div>}
    {tool.slug === "favicon-generator" && <div className="nd-icon-sizes" aria-label="Favicon sizes">{[16, 32, 180, 512].map(size => <span key={size}><i style={{ width: Math.min(42, Math.max(16, size / 10)), height: Math.min(42, Math.max(16, size / 10)), backgroundImage: `url(${url})`, backgroundSize: "cover" }} />{size}px</span>)}</div>}
    {tool.slug === "image-collage" && files.length > 1 && <div className="nd-collage-count">{files.length} images queued · use the arrows to change their order</div>}
  </div>;
}

export function VisualWorkspace({ tool, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, controls, working, onRun, onClear, outputPanel }) {
  return <div className="nd-workspace-grid nd-visual-workspace">
    <section className="nd-panel nd-input-panel">
      <div className="nd-panel-head"><div><span className="nd-step-label">Step 1</span><h2>{tool.slug === "image-blur-censor" ? "Choose image & censor area" : tool.slug === "color-palette" ? "Extract colors" : "Image source & live preview"}</h2></div>{files[0] && <span className="nd-size">{formatBytes(files.reduce((sum, file) => sum + file.size, 0))}</span>}</div>
      <FileDropzone files={files} accept={tool.accept} multiple={tool.multiple || tool.slug === "image-collage"} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />
      <PreviewCanvas tool={tool} files={files} options={options} setOption={setOption} />
      {controls}
      <ActionRow working={working} onRun={onRun} onClear={onClear} label={tool.slug === "color-palette" ? "Extract palette" : tool.slug === "favicon-generator" ? "Create icon pack" : "Apply & export"} />
    </section>
    {outputPanel}
  </div>;
}

export function QrWorkspace({ tool, input, onInputChange, options, controls, error, result, onRun, onDownload, onRouteOutput, disabled = false, working, onClear }) {
  const canvasRef = useRef(null); const [previewError, setPreviewError] = useState("");
  useEffect(() => {
    let active = true;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    if (!input.trim()) { const ctx = canvas.getContext("2d"); ctx?.clearRect(0, 0, canvas.width, canvas.height); setPreviewError(""); return undefined; }
    const timer = window.setTimeout(async () => {
      try {
        const module = await import("qrcode"); const qr = module.default || module;
        if (!active) return;
        await qr.toCanvas(canvas, input, { width: Math.max(128, Math.min(1024, Number(options.size || 512))), margin: 2, errorCorrectionLevel: "M" });
        if (active) setPreviewError("");
      } catch (reason) { if (active) setPreviewError(reason?.message || "This content could not be encoded as a QR code."); }
    }, 120);
    return () => { active = false; window.clearTimeout(timer); };
  }, [input, options.size]);
  return <div className="nd-workspace-grid nd-qr-workspace">
    <section className="nd-panel nd-input-panel"><div className="nd-panel-head"><div><span className="nd-step-label">Step 1</span><h2>QR content &amp; design</h2></div></div>
      <label className="nd-editor-label" htmlFor="nd-input"><span>Text or URL to encode</span><span>{input.length} characters</span></label><textarea id="nd-input" className="nd-editor nd-qr-input" value={input} onChange={event => onInputChange(event.target.value)} placeholder="https://example.com or any short text" />
      {controls}<div className="nd-action-row"><button type="button" className="nd-run-button" onClick={onRun} disabled={working || !input.trim()}><span>▦</span>{working ? "Creating…" : "Export QR code"}<span aria-hidden="true">→</span></button><button type="button" className="nd-quiet-button" onClick={onClear}>Clear</button></div>
      {(error || previewError) && <p className="nd-inline-message is-error" role="alert">{error || previewError}</p>}
    </section>
    <section className="nd-panel nd-output-panel"><div className="nd-panel-head"><div><span className="nd-step-label">Live preview</span><h2>QR code</h2></div><span className="nd-size">{options.format || "PNG"} · {options.size || 512}px</span></div><div className="nd-qr-preview"><canvas ref={canvasRef} width="512" height="512" aria-label="Live QR code preview" />{!input.trim() && <span>Enter text or a URL to generate your preview.</span>}</div><p className="nd-qr-hint">Scannable preview updates as you type. Export as {options.format || "PNG"} when ready.</p>{result && <div className="nd-qr-export"><span><b>{result.filename}</b><small>{formatBytes(result.blob?.size || 0)} · generated locally</small></span><button type="button" className="nd-run-button" onClick={onDownload}>Download QR</button></div>}<ToolOutputRouter currentTool={tool} result={result} onRoute={onRouteOutput} disabled={disabled || working} /></section>
  </div>;
}

function parseDelimited(text) {
  const source = String(text || "").replace(/^\uFEFF/, ""); const delimiter = source.includes("\t") ? "\t" : ","; const rows = []; let row = []; let cell = ""; let quoted = false;
  for (let i = 0; i < source.length; i++) { const char = source[i]; if (quoted) { if (char === '"' && source[i + 1] === '"') { cell += '"'; i++; } else if (char === '"') quoted = false; else cell += char; } else if (char === '"' && !cell) quoted = true; else if (char === delimiter) { row.push(cell); cell = ""; } else if (char === "\n" || char === "\r") { if (char === "\r" && source[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += char; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const width = Math.max(0, ...rows.map(item => item.length)); return rows.map(item => Array.from({ length: width }, (_, index) => item[index] ?? ""));
}

function encodeCsv(rows) {
  return rows.map(row => row.map(value => { const text = String(value ?? ""); return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; }).join(",")).join("\r\n");
}

function CsvGrid({ input, onInputChange }) {
  const rows = useMemo(() => parseDelimited(input), [input]);
  const update = (rowIndex, columnIndex, value) => { const next = rows.map(row => [...row]); next[rowIndex][columnIndex] = value; onInputChange(encodeCsv(next)); };
  const addRow = () => onInputChange(encodeCsv([...(rows.length ? rows : [["Column 1"]]), Array.from({ length: Math.max(1, rows[0]?.length || 1) }, () => "")]));
  const addColumn = () => onInputChange(encodeCsv(rows.map(row => [...row, ""])));
  const removeRow = index => onInputChange(encodeCsv(rows.filter((_, rowIndex) => rowIndex !== index)));
  if (!rows.length) return <label className="nd-editor-label" htmlFor="nd-input"><span>Paste CSV/TSV or upload a table file</span><textarea id="nd-input" className="nd-editor nd-csv-import" value={input} onChange={event => onInputChange(event.target.value)} placeholder={'name,city\nAda,Delhi'} /></label>;
  return <div className="nd-csv-editor"><div className="nd-csv-toolbar"><span>{rows.length} rows · {rows[0]?.length || 0} columns</span><button type="button" onClick={addRow}>＋ Row</button><button type="button" onClick={addColumn}>＋ Column</button></div><div className="nd-csv-scroll"><table><tbody>{rows.map((row, r) => <tr key={`row-${r}`}><th scope="row">{r + 1}<button type="button" aria-label={`Delete row ${r + 1}`} onClick={() => removeRow(r)}>×</button></th>{row.map((value, c) => <td key={`cell-${r}-${c}`}><input aria-label={`Row ${r + 1}, column ${c + 1}`} value={value} onChange={event => update(r, c, event.target.value)} /></td>)}</tr>)}</tbody></table></div><label className="nd-editor-label" htmlFor="nd-csv-source"><span>CSV source</span><span>Paste or edit cells above</span></label><textarea id="nd-csv-source" className="nd-editor nd-csv-source" value={input} onChange={event => onInputChange(event.target.value)} /></div>;
}

function InvoiceItems({ items, onChange }) {
  const update = (index, key, value) => onChange(items.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item));
  const add = () => { if (items.length < 100) onChange([...items, { description: "New item", quantity: 1, unitPrice: 0 }]); };
  const remove = index => onChange(items.filter((_, itemIndex) => itemIndex !== index));
  return <div className="nd-invoice-items"><div className="nd-invoice-head"><b>Line items</b><button type="button" onClick={add} disabled={items.length >= 100}>＋ Add line item</button></div>{items.map((item, index) => <div className="nd-invoice-row" key={`invoice-${index}`}><label><span>Description</span><input value={item.description} onChange={event => update(index, "description", event.target.value)} /></label><label><span>Qty</span><input type="number" min="1" step="1" value={item.quantity} onChange={event => update(index, "quantity", Math.max(1, Number(event.target.value)))} /></label><label><span>Unit price</span><input type="number" min="0" step="0.01" value={item.unitPrice} onChange={event => update(index, "unitPrice", Math.max(0, Number(event.target.value)))} /></label><button type="button" aria-label={`Remove invoice line ${index + 1}`} disabled={items.length < 2} onClick={() => remove(index)}>×</button></div>)}</div>;
}

function SourcePreview({ tool, files }) {
  const file = files[0]; const url = useObjectUrl(file);
  if (!file) return <div className="nd-live-empty"><span>▧</span><b>Document preview</b><small>Upload a local file to review its name, size and page/image preview.</small></div>;
  if (tool.slug === "images-to-pdf" || file.type.startsWith("image/")) return <div className="nd-document-source-preview"><img src={url} alt={`Local preview of ${file.name}`} /><span>{file.name} · {formatBytes(file.size)}</span></div>;
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) return <div className="nd-document-source-preview"><iframe src={url} title={`Preview of ${file.name}`} /><span>{file.name} · {formatBytes(file.size)}</span></div>;
  return <div className="nd-document-source-preview nd-document-file-card"><span>▣</span><b>{file.name}</b><small>{file.type || "Local file"} · {formatBytes(file.size)}</small></div>;
}

export function DocumentWorkspace({ tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, controls, result, working, onRun, onClear, outputPanel }) {
  const [invoiceItems, setInvoiceItems] = useState([{ description: "Service", quantity: 1, unitPrice: 50 }]);
  useEffect(() => { if (Array.isArray(options.items) && options.items.length) setInvoiceItems(options.items); else if (tool.slug === "invoice-pdf-maker") setInvoiceItems([{ description: String(options.item || "Service"), quantity: Number(options.quantity || 1), unitPrice: Number(options.unitPrice ?? 50) }]); }, [tool.slug, options.items]);
  const isCsv = tool.slug === "csv-table-editor"; const isInvoice = tool.slug === "invoice-pdf-maker"; const isZip = tool.slug === "zip-manager";
  const accept = isCsv ? ".csv,.tsv,.txt,text/csv,text/tab-separated-values" : tool.accept;
  const setItems = next => { setInvoiceItems(next); setOption("items", next); };
  const total = invoiceItems.reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0) * Math.max(0, Number(item.unitPrice) || 0), 0);
  const invoiceControls = isInvoice ? <div className="nd-controls-grid">{tool.controls.filter(control => ["business", "customer", "currency"].includes(control.key)).map(control => <label className="nd-control" key={control.key}><span>{control.label}</span><input value={String(options[control.key] ?? control.initial)} onChange={event => setOption(control.key, event.target.value)} /></label>)}</div> : controls;
  return <div className="nd-workspace-grid nd-document-workspace">
    <section className="nd-panel nd-input-panel"><div className="nd-panel-head"><div><span className="nd-step-label">Step 1</span><h2>{isCsv ? "Edit your table" : isInvoice ? "Invoice details" : isZip ? "ZIP files & contents" : "Documents & page order"}</h2></div>{files.length > 0 && <span className="nd-size">{files.length} file{files.length === 1 ? "" : "s"}</span>}</div>
      {isInvoice ? <>{invoiceControls}<InvoiceItems items={invoiceItems} onChange={setItems} /><div className="nd-invoice-total"><span>Invoice total</span><b>{String(options.currency || "INR")} {total.toFixed(2)}</b></div></>
        : isCsv ? <><FileDropzone files={files} accept={accept} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} /><CsvGrid input={input} onInputChange={onInputChange} /><p className="nd-csv-note">Cells are editable. Export a clean CSV file from the table when ready.</p></>
          : <><FileDropzone files={files} accept={accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />
            {isZip && options.mode === "Create ZIP from JSON" && <><label className="nd-editor-label" htmlFor="nd-input"><span>Filename-to-content JSON</span><span>{formatBytes(byteLength(input))}</span></label><textarea id="nd-input" className="nd-editor" value={input} onChange={event => onInputChange(event.target.value)} placeholder={'{"notes/readme.txt":"Hello from a local ZIP"}'} spellCheck="false" /></>}
            {!isZip && <SourcePreview tool={tool} files={files} />}
            {tool.slug === "pdf-merger" && <p className="nd-document-hint">Use the arrows beside each file to set the merged PDF page order.</p>}
            {tool.slug === "pdf-splitter" && <p className="nd-document-hint">Enter page numbers and ranges such as 1-3,5. Page numbers start at 1.</p>}
            {tool.slug === "pdf-watermark" && <p className="nd-document-hint">The watermark is stamped diagonally on every PDF page.</p>}
            {controls}
          </>}
      <div className="nd-action-row"><button type="button" className="nd-run-button" onClick={onRun} disabled={working}><span>{working ? "◌" : isCsv ? "▦" : "▶"}</span>{working ? "Working…" : isCsv ? "Export edited CSV" : isInvoice ? "Create invoice PDF" : isZip ? "Create / inspect ZIP" : "Process document"}<span aria-hidden="true">→</span></button><button type="button" className="nd-quiet-button" onClick={onClear} disabled={working}>Clear</button></div>
      {result?.text && <p className="nd-document-status" role="status">{result.text}</p>}
    </section>
    {outputPanel}
  </div>;
}

function highlightText(value, json = false) {
  const tokens = String(value || "").split(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b|[{}\[\],:])/g).filter(Boolean);
  return <pre className="nd-code-output"><code>{tokens.map((token, index) => {
    let type = "";
    if (/^"(?:\\.|[^"\\])*"$/.test(token) || /^'(?:\\.|[^'\\])*'$/.test(token)) type = json && tokens[index + 1] === ":" ? "is-key" : "is-string";
    else if (/^(true|false|null|undefined)$/.test(token)) type = "is-literal";
    else if (/^\d/.test(token)) type = "is-number";
    else if (/^[{}\[\],:]$/.test(token)) type = "is-punctuation";
    return type ? <span className={type} key={`${token}-${index}`}>{token}</span> : token;
  })}</code></pre>;
}

export function CodeOutput({ tool, result, previewUrl, onCopy, onDownload, onSwap, onRouteOutput, disabled = false }) {
  return <section className="nd-panel nd-output-panel nd-code-output-panel"><div className="nd-panel-head"><div><span className="nd-step-label">Step 2</span><h2>Live result</h2></div>{result && <span className="nd-size">{formatBytes(result.blob?.size ?? byteLength(result.text || ""))}</span>}</div>
    {result?.text ? <div className="nd-code-output-wrap"><div className="nd-code-output-toolbar"><span>{result.filename || "output.txt"}</span><span>{result.mediaType || "text/plain"}</span></div>{result.previewHtml ? <IsolatedSandboxFrame className="nd-preview-frame" title="Sanitized local preview" mode="preview" html={result.previewHtml} reloadKey={result.filename} /> : highlightText(result.text, /json|jwt|user-agent|regex|certificate/i.test(tool.slug) || /json/i.test(result.mediaType || ""))}</div>
      : result?.blob && previewUrl ? <div className="nd-preview-wrap"><img className="nd-preview-image" src={previewUrl} alt={`Preview of ${result.filename}`} /></div>
        : <div className="nd-preview-empty nd-code-empty"><span>↻</span><b>Results update as you type</b><small>Conversion errors are shown inline. Upload a file or enter text to begin.</small></div>}
    {result?.text && <div className="nd-code-result-details"><span>{result.filename}</span><span>{formatBytes(byteLength(result.text))} output</span>{tool.slug === "json-formatter" && <span>{(result.text.match(/[{}\[\]]/g) || []).length} structural tokens</span>}{tool.slug === "word-counter" && <span>{result.text.split("\n").slice(0, 2).join(" · ")}</span>}</div>}
    <div className="nd-output-actions"><button type="button" onClick={onCopy} disabled={!result?.text}>Copy Result</button><button type="button" onClick={onDownload} disabled={!result?.blob}>Download</button><button type="button" onClick={onSwap} disabled={!result}>Swap</button></div>
    <ToolOutputRouter currentTool={tool} result={result} onRoute={onRouteOutput} disabled={disabled} />
  </section>;
}

export function StyleGallery({ result, input, onCopy }) {
  if (!result?.styleResults?.length) return <div className="nd-style-empty"><span>✧</span><b>Your style gallery</b><small>Type any phrase to generate a grid of independently copyable Unicode styles.</small></div>;
  return <div className="nd-style-results">{result.styleResults.map((item, index) => { const style = Array.isArray(item) ? { name: item[0], value: item[1] } : item; return <article className="nd-style-card" key={`${style.name}-${index}`}><div><b>{style.name}</b><button type="button" onClick={() => void onCopy?.(style.value)}>Copy style</button></div><p>{style.value || input}</p></article>; })}</div>;
}
