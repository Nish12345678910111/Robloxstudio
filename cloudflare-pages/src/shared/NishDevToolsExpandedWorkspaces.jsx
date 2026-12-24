import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileDropzone, useObjectUrl } from "./NishDevToolsWorkspaces.jsx";
import { formatBytes } from "./nish-devtools-core.js";
import ToolSelectPopup from "./ToolSelectPopup.jsx";
import { getNishDevToolsExternalRequestDisclosure } from "./nish-devtools-network-disclosures.js";

function ControlField({ tool, control, options, setOption, disabled = false }) {
  const id = `ndx-${tool.slug}-${control.key}`;
  const value = options[control.key] ?? control.initial ?? "";
  if (control.type === "checkbox") return <label className="ndx-control ndx-checkbox" htmlFor={id}><span>{control.label}</span><input id={id} type="checkbox" checked={Boolean(value)} onChange={event => setOption(control.key, event.target.checked)} /><i aria-hidden="true" /></label>;
  if (control.type === "select") return <div className="ndx-control"><span>{control.label}</span><ToolSelectPopup id={id} ariaLabel={control.label} value={String(value)} options={control.values} disabled={disabled} onChange={nextValue => setOption(control.key, nextValue)} /></div>;
  if (control.type === "textarea") return <label className="ndx-control ndx-control-wide" htmlFor={id}><span>{control.label}</span><textarea id={id} rows={4} value={String(value)} onChange={event => setOption(control.key, event.target.value)} spellCheck="false" /></label>;
  const type = ["color", "date", "datetime-local", "time", "password", "range"].includes(control.type) ? control.type : control.type === "number" ? "number" : "text";
  return <label className={`ndx-control${type === "range" ? " ndx-range-control" : ""}`} htmlFor={id}><span>{control.label}{type === "range" && <output>{value}</output>}</span><input id={id} type={type} value={String(value)} min={control.min} max={control.max} step={control.step} autoComplete={type === "password" ? "new-password" : undefined} onChange={event => setOption(control.key, ["number", "range"].includes(type) ? Number(event.target.value) : event.target.value)} /></label>;
}

function Controls({ tool, options, setOption, disabledKeys = [] }) {
  if (!tool.controls?.length) return null;
  return <div className="ndx-controls">{tool.controls.map(control => <ControlField key={control.key} tool={tool} control={control} options={options} setOption={setOption} disabled={disabledKeys.includes(control.key)} />)}</div>;
}

function WorkspaceHeading({ step = "Step 1", title, badge = "Runs locally" }) {
  return <div className="ndx-heading"><span><i>{step}</i><b>{title}</b></span>{badge && <small><i />{badge}</small>}</div>;
}

function ActionButtons({ onRun, onClear, working, label = "Create locally", disabled = false }) {
  return <div className="ndx-actions"><button type="button" className="nd-run-button" onClick={onRun} disabled={working || disabled}>{working ? "Working…" : label}<span aria-hidden="true">→</span></button><button type="button" className="nd-quiet-button" onClick={onClear} disabled={working}>Clear</button></div>;
}

function Panel({ children, className = "" }) {
  return <section className={`nd-panel ndx-panel ${className}`}>{children}</section>;
}

function OutputRegion({ outputPanel, error }) {
  return <>{error && <p className="nd-inline-message is-error" role="alert">{error}</p>}{outputPanel}</>;
}

function drawImagePreview(canvas, image, tool, options) {
  const maxSide = 1200;
  const sourceW = image.naturalWidth || image.width;
  const sourceH = image.naturalHeight || image.height;
  let width = sourceW;
  let height = sourceH;
  if (tool.slug === "image-crop-studio" || tool.slug === "aspect-ratio-crop-planner") {
    const ratioByName = { "Square 1:1": 1, "Landscape 4:3": 4 / 3, "Widescreen 16:9": 16 / 9, "Portrait 4:5": 4 / 5, "Story 9:16": 9 / 16, "1:1 Square": 1, "4:3 Landscape": 4 / 3, "16:9 Widescreen": 16 / 9, "4:5 Portrait": 4 / 5, "9:16 Story": 9 / 16 };
    const ratio = ratioByName[options.aspect] || sourceW / sourceH;
    if (sourceW / sourceH > ratio) width = sourceH * ratio; else height = sourceW / ratio;
  }
  const scale = Math.min(1, maxSide / Math.max(width, height));
  width = Math.max(1, Math.round(width * scale)); height = Math.max(1, Math.round(height * scale));
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const sx = (sourceW - width / scale) * Number(options.cropX || 0) / 100;
  const sy = (sourceH - height / scale) * Number(options.cropY || 0) / 100;
  const sw = Math.min(sourceW - sx, width / scale * Number(options.cropWidth || 100) / 100);
  const sh = Math.min(sourceH - sy, height / scale * Number(options.cropHeight || 100) / 100);
  context.clearRect(0, 0, width, height);
  context.imageSmoothingEnabled = tool.slug !== "pixel-art-studio" && tool.slug !== "image-pixelation-studio";
  const angleText = String(options.angle || "90° clockwise");
  const angle = tool.slug === "photo-rotation-studio" ? (angleText.includes("90") ? 90 : angleText.includes("180") ? 180 : angleText.includes("270") ? 270 : Number(options.customAngle || 0)) : 0;
  const mirror = options.axis === "Vertical" ? "scaleY(-1)" : options.axis === "Both" ? "scale(-1,-1)" : options.axis === "Horizontal" ? "scaleX(-1)" : "";
  if (tool.slug === "image-background-matte") { context.fillStyle = options.background || "#ffffff"; context.fillRect(0, 0, width, height); }
  if (tool.slug === "image-rounded-corner-maker") {
    const radius = Math.min(width, height) * Number(options.radius || 12) / 100;
    context.save(); context.beginPath(); context.roundRect(0, 0, width, height, radius); context.clip();
  }
  if (tool.slug === "image-drop-shadow-maker") {
    context.save(); context.shadowColor = options.shadowColor || "#222222"; context.shadowBlur = Number(options.blur || 24); context.shadowOffsetX = Number(options.offsetX || 10); context.shadowOffsetY = Number(options.offsetY || 12);
  }
  const filterBySlug = {
    "image-grayscale-filter": `grayscale(${Number(options.strength ?? 100)}%)`,
    "image-sepia-filter": `sepia(${Number(options.strength ?? 75)}%)`,
    "image-negative-filter": `invert(${Number(options.strength ?? 100)}%)`,
    "image-hue-shift-studio": `hue-rotate(${Number(options.hue || 0)}deg) saturate(${Number(options.saturation || 100)}%)`,
    "image-tone-adjuster": `brightness(${Number(options.brightness || 100)}%) contrast(${Number(options.contrast || 100)}%)`,
    "image-saturation-adjuster": `saturate(${Number(options.saturation || 100)}%)`,
    "image-gaussian-blur-studio": `blur(${Number(options.blur || 0)}px)`,
    "photo-vintage-studio": `sepia(${Number(options.warmth || 30)}%) contrast(${100 - Number(options.fade || 16)}%)`,
    "photo-sketch-effect": "grayscale(1) contrast(2.8)",
    "photo-film-grain-effect": "contrast(1.04) saturate(.92)",
    "photo-glow-effect": `brightness(${100 + Number(options.strength || 30) / 3}%)`,
    "image-color-overlay": "",
    "image-duotone-studio": "grayscale(1)",
    "colorize-photo-studio": "grayscale(1)",
    "image-halftone-maker": "grayscale(1) contrast(1.2)",
    "pixel-art-studio": "",
    "image-pixelation-studio": "",
  };
  context.filter = filterBySlug[tool.slug] || "none";
  context.save();
  if (angle || mirror) {
    context.translate(width / 2, height / 2); if (angle) context.rotate(angle * Math.PI / 180); if (mirror) context.transform(mirror === "scaleY(-1)" ? 1 : -1, 0, 0, mirror === "scaleX(-1)" ? 1 : -1, 0, 0);
    context.drawImage(image, sx, sy, sw, sh, -width / 2, -height / 2, width, height);
  } else if (tool.slug === "image-background-matte") {
    const fit = options.fit === "Cover" ? Math.max(width / sw, height / sh) : Math.min(width / sw, height / sh);
    const drawW = sw * fit; const drawH = sh * fit;
    context.drawImage(image, sx, sy, sw, sh, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
  } else if (["image-pixelation-studio", "pixel-art-studio"].includes(tool.slug)) {
    const block = Math.max(2, Number(options.blockSize || 12));
    const small = document.createElement("canvas"); small.width = Math.max(1, Math.ceil(width / block)); small.height = Math.max(1, Math.ceil(height / block));
    const smallContext = small.getContext("2d"); smallContext.imageSmoothingEnabled = false; smallContext.drawImage(image, sx, sy, sw, sh, 0, 0, small.width, small.height);
    context.imageSmoothingEnabled = false; context.drawImage(small, 0, 0, width, height);
  } else context.drawImage(image, sx, sy, sw, sh, 0, 0, width, height);
  context.restore();
  if (tool.slug === "image-border-designer") { context.strokeStyle = options.borderColor || "#ffffff"; context.lineWidth = Math.min(width, height) * Number(options.borderSize || 32) / 1000; context.strokeRect(1, 1, width - 2, height - 2); }
  if (tool.slug === "image-color-overlay") { context.globalAlpha = Number(options.opacity || 25) / 100; context.fillStyle = options.overlayColor || "#536dfe"; context.globalCompositeOperation = "source-atop"; context.fillRect(0, 0, width, height); context.globalAlpha = 1; context.globalCompositeOperation = "source-over"; }
  if (tool.slug === "image-watermark-pattern") {
    context.save(); context.globalAlpha = Number(options.opacity || 28) / 100; context.fillStyle = "#ffffff"; context.font = `700 ${Math.max(14, Math.min(40, width / 24))}px system-ui`; context.textAlign = "center";
    const gap = Number(options.spacing || 180); for (let y = 50; y < height + gap; y += gap) for (let x = 50; x < width + gap; x += gap) { context.save(); context.translate(x, y); context.rotate(-Math.PI / 7); context.fillText(String(options.watermark || "SAMPLE").slice(0, 60), 0, 0); context.restore(); } context.restore();
  }
  if (["image-grid-overlay", "safe-area-overlay-preview"].includes(tool.slug)) {
    const columns = Number(options.columns || 8); const rows = Number(options.rows || 8); context.save(); context.globalAlpha = Number(options.opacity || 55) / 100; context.strokeStyle = options.gridColor || "#ffffff"; context.lineWidth = 1;
    for (let x = 1; x < columns; x++) { context.beginPath(); context.moveTo(width * x / columns, 0); context.lineTo(width * x / columns, height); context.stroke(); }
    for (let y = 1; y < rows; y++) { context.beginPath(); context.moveTo(0, height * y / rows); context.lineTo(width, height * y / rows); context.stroke(); }
    if (tool.slug === "safe-area-overlay-preview") { const margin = Number(options.safePercent || 8) / 100; context.setLineDash([7, 5]); context.strokeRect(width * margin, height * margin, width * (1 - 2 * margin), height * (1 - 2 * margin)); }
    context.restore();
  }
  if (["polaroid-frame-studio", "photo-strip-builder"].includes(tool.slug)) {
    const margin = Math.max(12, Number(options.border || 24)); context.save(); context.globalCompositeOperation = "destination-over"; context.fillStyle = options.frameColor || "#fffdf7"; context.fillRect(0, 0, width, height + margin * 2); context.restore();
    if (options.caption) { context.fillStyle = "#242424"; context.font = "16px system-ui"; context.textAlign = "center"; context.fillText(String(options.caption).slice(0, 100), width / 2, height + margin * 1.35); }
  }
  if (["image-crop-studio", "aspect-ratio-crop-planner"].includes(tool.slug)) { context.save(); context.strokeStyle = "#ffffff"; context.setLineDash([8, 5]); context.lineWidth = 2; context.strokeRect(2, 2, width - 4, height - 4); context.restore(); }
  if (tool.slug === "image-transparency-checker") {
    const pixels = context.getImageData(0, 0, width, height).data; let transparent = 0; for (let index = 3; index < pixels.length; index += 4) if (pixels[index] < 255) transparent++;
    return { width, height, transparency: transparent / (width * height) };
  }
  return { width, height };
}

function ImageCanvas({ tool, file, options, onCapture }) {
  const canvasRef = useRef(null); const [meta, setMeta] = useState(null); const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const canvas = canvasRef.current;
    if (!file || !canvas) { setMeta(null); setError(""); return undefined; }
    const url = URL.createObjectURL(file); const image = new Image();
    image.onload = () => { if (!active) return; try { const dimensions = drawImagePreview(canvas, image, tool, options); setMeta({ ...dimensions, bytes: file.size, type: file.type }); setError(""); } catch (reason) { setError(reason?.message || "Could not preview the image."); } };
    image.onerror = () => { if (active) setError("This image could not be opened in this browser."); };
    image.src = url;
    return () => { active = false; URL.revokeObjectURL(url); image.onload = null; image.onerror = null; };
  }, [file, tool, options]);
  const savePng = () => canvasRef.current?.toBlob(blob => blob && onCapture?.(blob), "image/png");
  if (!file) return <div className="ndx-empty-preview"><span>◈</span><b>Local canvas preview</b><small>Choose an image to see this tool's effect update as you adjust the controls.</small></div>;
  return <div className="ndx-image-preview"><div className="ndx-canvas-frame"><canvas ref={canvasRef} aria-label={`${tool.title} preview`} /></div><div className="ndx-preview-meta"><span>{meta ? `${meta.width.toLocaleString()} × ${meta.height.toLocaleString()} px` : "Loading image…"}</span><span>{formatBytes(file.size)} · {file.type || "image"}</span></div>{meta?.transparency !== undefined && <p className="ndx-meta-pill">Transparent pixels: {(meta.transparency * 100).toFixed(1)}%</p>}{error && <p role="alert" className="nd-inline-message is-error">{error}</p>}<button type="button" className="nd-quiet-button" onClick={savePng}>Save preview as PNG</button></div>;
}

function ImageWorkspace(props) {
  const { tool, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const file = files[0];
  return <div className="ndx-workspace-grid">
    <Panel><WorkspaceHeading title={tool.title} /><FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} /><ImageCanvas tool={tool} file={file} options={options} onCapture={() => void onRun()} /><Controls tool={tool} options={options} setOption={setOption} /><ActionButtons onRun={onRun} onClear={onClear} working={working} label="Apply and export" disabled={!file && tool.slug !== "image-transparency-checker"} /><OutputRegion error={error} outputPanel={outputPanel} /></Panel>
    <Panel className="ndx-secondary"><WorkspaceHeading step="Step 2" title="What happens locally" /><h2 className="ndx-large-title">A new copy,<br /><em>right on this device.</em></h2><p className="ndx-description">{tool.description} Nothing is sent to a server. Your original file remains unchanged.</p><div className="ndx-info-card"><span>01</span><div><b>Pick a local file</b><small>Drag it here or use the file chooser above.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Adjust the preview</b><small>Changes are rendered to a canvas in this browser tab.</small></div></div><div className="ndx-info-card"><span>03</span><div><b>Export the result</b><small>Download a separate PNG copy when ready.</small></div></div></Panel>
  </div>;
}

function luminance(hex) {
  const value = String(hex || "#000000").replace("#", ""); const full = value.length === 3 ? [...value].map(char => char + char).join("") : value.slice(0, 6);
  const channels = [0, 2, 4].map(index => parseInt(full.slice(index, index + 2), 16) / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
  return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
}
function contrastRatio(foreground, background) { const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a); return (values[0] + .05) / (values[1] + .05); }
function mixColor(color, other, amount) {
  const a = String(color || "#536dfe").replace("#", ""); const b = String(other || "#ffffff").replace("#", "");
  const aa = a.length === 3 ? [...a].map(ch => ch + ch).join("") : a.slice(0, 6); const bb = b.length === 3 ? [...b].map(ch => ch + ch).join("") : b.slice(0, 6);
  return `#${[0, 2, 4].map(i => Math.round(parseInt(aa.slice(i, i + 2), 16) * (1 - amount) + parseInt(bb.slice(i, i + 2), 16) * amount).toString(16).padStart(2, "0")).join("")}`;
}
function DesignPreview({ tool, options }) {
  const slug = tool.slug; const a = options.startColor || options.baseColor || options.primary || "#536dfe"; const b = options.endColor || options.secondary || "#ff7a59"; const accent = options.accent || options.highlightColor || "#ffb84d";
  const swatches = useMemo(() => Array.from({ length: Math.max(3, Math.min(15, Number(options.steps || 7))) }, (_, index, all) => mixColor(options.baseColor || a, index < all.length / 2 ? "#ffffff" : "#000000", index < all.length / 2 ? .42 * (1 - index / (all.length / 2)) : .52 * ((index - all.length / 2 + 1) / (all.length / 2)))), [a, options.baseColor, options.steps]);
  if (slug === "css-glassmorphism-neumorphism") {
    const radius = Math.max(0, Math.min(80, Number(options.radius) || 24)), depth = Math.max(1, Math.min(40, Number(options.depth) || 12));
    const neumorphic = options.style === "Neumorphism";
    return <div className="ndx-style-card-stage" style={{ background: `linear-gradient(135deg, ${options.background || "#dce6f8"}, ${options.accent || "#536dfe"})` }}><div style={neumorphic ? { background: options.surface || "#ffffff", borderRadius: radius, boxShadow: `${depth}px ${depth}px ${depth*2}px #aab5c8, -${depth}px -${depth}px ${depth*2}px #ffffff` } : { background: `color-mix(in srgb, ${options.surface || "#ffffff"} 38%, transparent)`, border: "1px solid rgba(255,255,255,.7)", borderRadius: radius, backdropFilter: `blur(${Math.max(0,Math.min(40,Number(options.blur)||0))}px)`, boxShadow: `0 ${depth}px ${depth*3}px rgba(20,35,70,.2)` }}><b>{options.style || "Glassmorphism"} card</b><span>Adjust the controls to preview the surface.</span></div></div>;
  }
  if (slug === "svg-wave-divider-maker") {
    const width = Math.max(200, Math.min(3000, Number(options.width) || 1200)), height = Math.max(40, Math.min(600, Number(options.height) || 180));
    const amplitude = Math.max(0, Math.min(height * .45, Number(options.amplitude) || 48)), cycles = Math.max(1, Math.min(8, Number(options.frequency) || 2));
    const points = Array.from({ length: 61 }, (_, index) => `${(index / 60 * width).toFixed(1)},${(height * .55 + Math.sin(index / 60 * Math.PI * 2 * cycles) * amplitude).toFixed(1)}`);
    const path = `M0 ${height} L${points.join(" L")} L${width} ${height} Z`;
    return <div className="ndx-svg-preview"><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Generated SVG wave divider"><rect width={width} height={height} fill={options.background || "#ffffff"} /><path d={path} fill={options.fill || "#536dfe"} /></svg></div>;
  }
  if (["color-shades-generator", "color-tint-shade-mixer", "design-system-color-scale", "gradient-palette-maker", "brand-color-planner", "contrast-pair-finder", "palette-contrast-matrix", "web-safe-color-browser"].includes(slug)) return <div className="ndx-color-board">{slug === "contrast-pair-finder" ? <div className="ndx-contrast-preview" style={{ color: options.foreground, background: options.background }}><b>Sample text</b><span>{contrastRatio(options.foreground || "#111827", options.background || "#ffffff").toFixed(2)}:1 contrast ratio</span></div> : slug === "gradient-palette-maker" ? <div className="ndx-gradient-bar" style={{ background: `linear-gradient(90deg, ${a}, ${b})` }} /> : null}<div className="ndx-swatch-grid">{(slug === "brand-color-planner" ? [options.primary, options.secondary, options.accent, options.neutral] : slug === "gradient-palette-maker" ? Array.from({ length: Number(options.steps || 7) }, (_, i, list) => mixColor(a, b, i / (list.length - 1))) : slug === "color-tint-shade-mixer" ? [mixColor(a, "#ffffff", Number(options.mix || 25) / 100), a, mixColor(a, "#000000", Number(options.mix || 25) / 100)] : swatches).filter(Boolean).map((swatch, index) => <button key={`${swatch}-${index}`} type="button" title={`Copy ${swatch}`} onClick={() => void navigator.clipboard?.writeText(swatch)}><i style={{ background: swatch }} /><span>{swatch}</span></button>)}</div></div>;
  if (slug === "css-grid-playground") return <div className="ndx-layout-preview ndx-grid-demo" style={{ gridTemplateColumns: `repeat(${Number(options.columns || 3)},1fr)`, gap: `${Number(options.gap || 12)}px`, alignItems: options.align || "stretch" }}>{Array.from({ length: Number(options.columns || 3) * 2 }, (_, i) => <i key={i}>{i + 1}</i>)}</div>;
  if (slug === "flexbox-playground") return <div className="ndx-layout-preview ndx-flex-demo" style={{ flexDirection: options.direction, justifyContent: options.justify, alignItems: options.align, flexWrap: options.wrap ? "wrap" : "nowrap" }}>{Array.from({ length: 5 }, (_, i) => <i key={i}>{i + 1}</i>)}</div>;
  if (slug === "css-shadow-builder") return <div className="ndx-shape-stage"><div style={{ boxShadow: `${options.offsetX || 0}px ${options.offsetY || 8}px ${options.blur || 18}px ${options.spread || 0}px ${options.shadowColor || "#536dfe"}` }}>Shadow preview</div></div>;
  if (slug === "border-radius-builder") return <div className="ndx-shape-stage"><div style={{ borderRadius: `${options.topLeft || 0}% ${options.topRight || 0}% ${options.bottomRight || 0}% ${options.bottomLeft || 0}%`, background: options.fill || a }}>Shape preview</div></div>;
  if (slug === "gradient-background-studio" || slug === "pattern-background-designer") return <div className="ndx-design-canvas" style={{ background: slug === "gradient-background-studio" ? options.gradientType === "Radial" ? `radial-gradient(circle, ${a}, ${b})` : `linear-gradient(${options.angle || 135}deg, ${a}, ${b})` : options.pattern === "Dots" ? `radial-gradient(${options.patternColor || a} 1px, ${options.baseColor || "#f4f6fb"} 1px)` : `repeating-linear-gradient(45deg,${options.patternColor || a} 0 1px,${options.baseColor || "#f4f6fb"} 1px ${options.size || 24}px)`, backgroundSize: slug === "pattern-background-designer" ? `${options.size || 24}px ${options.size || 24}px` : undefined }} />;
  if (slug === "typography-scale-planner") return <div className="ndx-type-scale">{Array.from({ length: Number(options.steps || 6) }, (_, i) => <div key={i}><span>H{i + 1}</span><b style={{ fontSize: `${Number(options.baseSize || 16) * Number(options.ratio || 1.25) ** (Number(options.steps || 6) - i - 1)}px` }}>Type scale preview</b></div>)}</div>;
  if (slug === "font-pairing-preview") return <div className="ndx-font-pairing"><b style={{ fontFamily: options.headingFont }}>A clear headline</b><p style={{ fontFamily: options.bodyFont }}>A readable paragraph preview helps compare browser-installed font pairings.</p></div>;
  if (["social-post-resizer", "story-canvas-studio", "poster-layout-preview", "presentation-slide-grid"].includes(slug)) return <div className="ndx-artboard" style={{ aspectRatio: slug === "story-canvas-studio" || options.preset === "Story 9:16" ? "9/16" : options.preset === "Landscape 1.91:1" ? "1.91/1" : slug === "poster-layout-preview" ? "2/3" : slug === "presentation-slide-grid" && options.ratio === "4:3 standard" ? "4/3" : "16/9", background: options.background || "#eef1f9" }}><span style={{ color: options.accent || "#536dfe" }}>✦</span><b>{options.headline || "Preview title"}</b><small>{options.subheading || "Safe content area"}</small><i aria-hidden="true" /></div>;
  if (["favicon-svg-maker", "svg-shape-maker", "svg-icon-composer"].includes(slug)) return <div className="ndx-svg-preview"><svg viewBox="0 0 128 128" role="img" aria-label="Generated vector preview"><rect width="128" height="128" rx={options.shape === "Circle" ? 64 : options.shape === "Square" ? 0 : 24} fill={options.background || "transparent"} />{slug === "favicon-svg-maker" ? <text x="64" y="82" textAnchor="middle" fontSize="64" fontWeight="800" fill={options.foreground}>{String(options.initials || "N").slice(0, 3)}</text> : slug === "svg-icon-composer" ? <path d="M64 12 77 48 116 50 86 74 96 112 64 90 32 112 42 74 12 50 51 48Z" fill="none" stroke={options.stroke || "#202a44"} strokeWidth={options.strokeWidth || 3} strokeLinejoin="round" /> : <path d="M64 8 118 112H10Z" fill={options.fill || "#536dfe"} stroke={options.stroke || "#1c2541"} strokeWidth="5" />}</svg></div>;
  if (slug === "css-animation-generator") return <div className="ndx-shape-stage"><div className={`ndx-animated-shape motion-${String(options.motion || "Fade in").toLowerCase().replaceAll(" ", "-")}`} style={{ animationDuration: `${options.duration || 1.2}s`, animationTimingFunction: options.easing || "ease", background: a }}>Animation preview</div></div>;
  if (slug === "css-clamp-calculator") {
    const minSize = Number(options.minSize || 16); const maxSize = Number(options.maxSize || 48); const minViewport = Number(options.minViewport || 360); const maxViewport = Number(options.maxViewport || 1440);
    const slope = (maxSize - minSize) / Math.max(1, maxViewport - minViewport) * 100; const intercept = minSize - slope * minViewport / 100;
    return <div className="ndx-clamp-preview"><b style={{ fontSize: `clamp(${minSize}px, ${intercept.toFixed(2)}px + ${slope.toFixed(3)}vw, ${maxSize}px)` }}>Fluid type preview</b><code>clamp({minSize}px, {intercept.toFixed(2)}px + {slope.toFixed(3)}vw, {maxSize}px)</code></div>;
  }
  if (slug === "media-query-builder") return <div className="ndx-code-preview"><code>@media (min-width: {Number(options.minWidth || 768)}px) and (max-width: {Number(options.maxWidth || 1200)}px) {'{'}<br />&nbsp;&nbsp;.content {'{'}<br />&nbsp;&nbsp;&nbsp;&nbsp;max-width: 72rem;<br />&nbsp;&nbsp;{'}'}<br />{'}'}</code></div>;
  return <div className="ndx-design-canvas" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} />;
}

function DesignWorkspace(props) {
  const { tool, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title={tool.title} /><p className="ndx-description">{tool.description}</p><Controls tool={tool} options={options} setOption={setOption} /><DesignPreview tool={tool} options={options} /><ActionButtons onRun={onRun} onClear={onClear} working={working} label="Export design" /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Step 2" title="Preview & copy" /><p className="ndx-description">Adjust the controls to update this preview. Export the generated CSS, SVG, image, or data file when it looks right.</p><div className="ndx-info-card"><span>✦</span><div><b>Live preview</b><small>Updates as you adjust colors, sizing, and layout.</small></div></div></Panel></div>;
}

const PDF_FILE_TOOLS = new Set(["pdf-page-counter", "pdf-page-numberer", "pdf-header-footer-stamper", "pdf-text-watermarker", "pdf-selected-page-rotator", "pdf-page-deleter", "pdf-page-reorder-planner", "pdf-page-duplicator", "pdf-blank-page-inserter", "pdf-metadata-editor", "pdf-page-size-report", "pdf-odd-even-rotator", "pdf-booklet-imposer", "pdf-size-estimator"]);
const PDF_TEXT_TOOLS = new Set(["text-to-pdf-maker", "markdown-to-printable-pdf", "document-paginator", "text-page-break-preview"]);
function DocumentPreview({ tool, options, input }) {
  const rows = String(options.items || options.expenses || options.topics || input || "Add document text or fields above.").split(/\r?\n/).filter(Boolean).slice(0, 8);
  const title = options.title || options.meeting || options.business || options.project || tool.title;
  return <div className="ndx-paper-preview"><div className="ndx-paper"><span className="ndx-paper-label">LOCAL DOCUMENT PREVIEW</span><h3>{title}</h3><div className="ndx-paper-meta">{options.date || options.week || options.client || options.customer || "Preview copy"}</div><div className="ndx-paper-rule" />{rows.map((row, index) => <p key={`${index}-${row}`}>{row}</p>)}{!rows.length && <p>Form fields will be arranged into a printable page.</p>}<div className="ndx-paper-footer">Created locally in Nish DevTools</div></div></div>;
}
function DocumentWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const needsFile = PDF_FILE_TOOLS.has(tool.slug) || ["pdf-page-range-planner", "pdf-merge-order-planner"].includes(tool.slug);
  const textDocument = PDF_TEXT_TOOLS.has(tool.slug) || ["receipt-pdf-maker", "quotation-pdf-maker", "resume-pdf-builder", "cover-letter-builder", "meeting-minutes-pdf", "checklist-pdf-maker", "packing-slip-pdf-maker", "purchase-order-pdf", "expense-report-pdf", "label-sheet-maker", "certificate-pdf-maker", "reading-log-pdf", "weekly-report-pdf"].includes(tool.slug);
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title={needsFile ? "Choose a PDF" : tool.title} /><p className="ndx-description">{tool.description}</p>{needsFile && <FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />}{textDocument && <label className="ndx-document-input"><span>{tool.slug === "text-to-pdf-maker" || tool.slug === "markdown-to-printable-pdf" ? "Document content" : "Optional notes or line items"}</span><textarea rows={5} value={input} onChange={event => onInputChange(event.target.value)} placeholder="Add the content to include in this document." /></label>}<Controls tool={tool} options={options} setOption={setOption} /><ActionButtons onRun={onRun} onClear={onClear} working={working} label={tool.slug.startsWith("pdf-") ? "Process PDF" : "Create document"} disabled={needsFile && !files.length} /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Step 2" title="Print preview" /><DocumentPreview tool={tool} options={options} input={input} /><p className="ndx-description">The source stays on this device. The finished file is a separate local download.</p></Panel></div>;
}

function MediaPreview({ tool, file, options, onFrameCapture }) {
  const url = useObjectUrl(file); const videoRef = useRef(null);
  const isVideo = tool.slug.startsWith("video-");
  useEffect(() => { if (videoRef.current && options.speed) videoRef.current.playbackRate = Number(options.speed) || 1; }, [url, options.speed]);
  const capture = () => { const video = videoRef.current; if (!video?.videoWidth) return; const canvas = document.createElement("canvas"); canvas.width = video.videoWidth; canvas.height = video.videoHeight; canvas.getContext("2d")?.drawImage(video, 0, 0); canvas.toBlob(blob => blob && onFrameCapture?.({ blob, time: video.currentTime }), "image/png"); };
  if (!file) return <div className="ndx-empty-preview"><span>{isVideo ? "▶" : "♫"}</span><b>Local media preview</b><small>Choose a clip to preview playback and adjust the local processing controls.</small></div>;
  return <div className="ndx-media-preview">{isVideo ? <video ref={videoRef} src={url} controls playsInline preload="metadata" style={{ filter: tool.slug.includes("grayscale") ? "grayscale(1)" : tool.slug.includes("sepia") ? "sepia(1)" : `brightness(${options.brightness || 100}%) contrast(${options.contrast || 100}%) saturate(${options.saturation || 100}%)`, transform: options.axis === "Vertical" ? "scaleY(-1)" : options.axis === "Both" ? "scale(-1,-1)" : options.axis === "Horizontal" ? "scaleX(-1)" : undefined }} /> : <audio src={url} controls preload="metadata" />}{isVideo && <div className="ndx-media-actions"><button type="button" className="nd-quiet-button" onClick={capture}>Capture current frame</button></div>}<p>{file.name} · {formatBytes(file.size)} · plays locally</p></div>;
}
function InteractiveMediaWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const [remaining, setRemaining] = useState(0); const [running, setRunning] = useState(false); const [stageIndex, setStageIndex] = useState(0); const [timerPhase, setTimerPhase] = useState("focus"); const [cycle, setCycle] = useState(0); const [taps, setTaps] = useState([]); const [recording, setRecording] = useState(false); const [recorded, setRecorded] = useState(null); const recordedUrl = useObjectUrl(recorded); const recorderRef = useRef(null); const streamRef = useRef(null); const audioRef = useRef(null); const audioContextRef = useRef(null); const soundRef = useRef(null);
  const preset = options.preset || "V60 pour-over";
  const brewStages = useMemo(() => ({"V60 pour-over":[["Bloom",35],["Pour to 150 ml",30],["Pour to 250 ml",30],["Drawdown",60]],"French press":[["Add water",30],["Steep",240],["Press slowly",15]],"Espresso prep":[["Distribute grounds",15],["Tamp",10],["Brew",28]],"Black tea":[["Heat water",15],["Steep",210],["Remove leaves",5]],"Green tea":[["Heat water",15],["Steep gently",150],["Remove leaves",5]],"Matcha":[["Sift powder",20],["Add warm water",20],["Whisk until frothy",30]]}[preset] || [["Brew",60]]), [preset]);
  const stopSound = useCallback(() => { try { soundRef.current?.stop?.(); } catch {} soundRef.current = null; }, []);
  const stopTimer = useCallback(() => { setRunning(false); stopSound(); }, [stopSound]);
  useEffect(() => { if (!running) return undefined; const id = window.setInterval(() => setRemaining(current => Math.max(0, current - 1)), 1000); return () => window.clearInterval(id); }, [running]);
  useEffect(() => { if (!running || remaining > 0) return; if (tool.slug === "coffee-tea-brew-timer" && stageIndex + 1 < brewStages.length) { const next = stageIndex + 1; setStageIndex(next); setRemaining(brewStages[next][1]); return; } setRunning(false); if (tool.slug === "pomodoro-ambient-soundscape") { stopSound(); if (timerPhase === "focus") { setCycle(value => value + 1); setTimerPhase("break"); } else setTimerPhase("focus"); } }, [running, remaining, tool.slug, stageIndex, brewStages, stopSound, timerPhase]);
  useEffect(() => () => { stopSound(); try { recorderRef.current?.state !== "inactive" && recorderRef.current?.stop(); } catch {} streamRef.current?.getTracks?.().forEach(track => track.stop()); }, [stopSound]);
  useEffect(() => { const engine = globalThis.speechSynthesis; if (tool.slug === "text-to-speech-reader-local" && engine) { const update = () => setOption("availableVoices", engine.getVoices().map(voice => voice.name)); engine.addEventListener?.("voiceschanged", update); update(); return () => engine.removeEventListener?.("voiceschanged", update); } }, [tool.slug]);
  const playTone = (hz, duration = .25, pan = 0) => { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; const context = new C(); const oscillator = context.createOscillator(); const gain = context.createGain(); const panner = context.createStereoPanner?.(); oscillator.frequency.value = hz; oscillator.type = "sine"; gain.gain.setValueAtTime(.0001, context.currentTime); gain.gain.exponentialRampToValueAtTime(.12, context.currentTime + .02); gain.gain.exponentialRampToValueAtTime(.0001, context.currentTime + duration); oscillator.connect(gain); if (panner) { panner.pan.value = pan; gain.connect(panner); panner.connect(context.destination); } else gain.connect(context.destination); oscillator.start(); oscillator.stop(context.currentTime + duration + .03); oscillator.onended = () => void context.close(); };
  const startSweep = () => { const C = window.AudioContext || window.webkitAudioContext; if (!C) { setOption("localStatus", "Web Audio is unavailable in this browser."); return; } const context = new C(); audioContextRef.current = context; const oscillator = context.createOscillator(); const gain = context.createGain(); const pan = context.createStereoPanner?.(); const low = Math.max(20, Number(options.startHz || 250)), high = Math.max(20, Number(options.endHz || 8000)), duration = Math.max(2, Number(options.durationSeconds || 8)); oscillator.type = "sine"; oscillator.frequency.setValueAtTime(low, context.currentTime); oscillator.frequency.exponentialRampToValueAtTime(high, context.currentTime + duration); gain.gain.value = Math.min(.15, Number(options.volume || 8) / 100); if (options.channel === "Left only") { pan && (pan.pan.value = -1); } else if (options.channel === "Right only") { pan && (pan.pan.value = 1); } oscillator.connect(gain); if (pan) { gain.connect(pan); pan.connect(context.destination); } else gain.connect(context.destination); oscillator.start(); oscillator.stop(context.currentTime + duration); oscillator.onended = () => { setRunning(false); void context.close(); audioContextRef.current = null; }; setRunning(true); };
  const startAmbient = () => { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; stopSound(); const context = new C(); const master = context.createGain(); master.gain.value = Math.max(0, Math.min(.18, Number(options.volume || 20) / 100)); master.connect(context.destination); if (options.sound === "Soft rain" || options.sound === "Brown noise") { const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate); const data = buffer.getChannelData(0); let last = 0; for (let i = 0; i < data.length; i++) { const white = Math.random() * 2 - 1; last = options.sound === "Brown noise" ? (last + .02 * white) / 1.02 : white; data[i] = last * (options.sound === "Brown noise" ? 3.5 : .18); } const src = context.createBufferSource(); src.buffer = buffer; src.loop = true; const filter = context.createBiquadFilter(); filter.type = options.sound === "Brown noise" ? "lowpass" : "highpass"; filter.frequency.value = options.sound === "Brown noise" ? 500 : 1700; src.connect(filter); filter.connect(master); src.start(); soundRef.current = { stop: () => { try { src.stop(); } catch {} void context.close(); } }; } else if (options.sound === "Cafe synth") { const oscillators = [174, 220, 261].map((hz, i) => { const osc = context.createOscillator(); osc.frequency.value = hz * (1 + i * .002); osc.type = "sine"; osc.connect(master); osc.start(); return osc; }); soundRef.current = { stop: () => { oscillators.forEach(osc => { try { osc.stop(); } catch {} }); void context.close(); } }; } else { soundRef.current = { stop: () => void context.close() }; } };
  const startBrew = () => { setStageIndex(0); setRemaining(brewStages[0]?.[1] || 60); setRunning(true); if (options.chimes) playTone(720, .12); };
  const startFocus = () => { const minutes = timerPhase === "break" ? Number(cycle % 4 === 0 ? options.longBreak || 15 : options.shortBreak || 5) : Number(options.focusMinutes || 25); setRemaining(minutes * 60); setRunning(true); startAmbient(); };
  const tap = () => { const now = performance.now(); setTaps(old => [...old.slice(-11), now]); setOption("taps", [...taps.slice(-11), now]); };
  const startRecording = async () => { try { if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone capture is unavailable in this browser."); const stream = await navigator.mediaDevices.getUserMedia({ audio: true }); streamRef.current = stream; const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find(type => MediaRecorder.isTypeSupported?.(type)) || ""; const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); const chunks = []; recorder.ondataavailable = event => event.data?.size && chunks.push(event.data); recorder.onstop = () => { const blob = new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" }); setRecorded(blob); setOption("recordingBlob", blob); setRecording(false); stream.getTracks().forEach(track => track.stop()); streamRef.current = null; }; recorderRef.current = recorder; recorder.start(200); setRecording(true); } catch (e) { setOption("localStatus", e.message || "Microphone permission was not granted."); } };
  const stopRecording = () => { if (recorderRef.current?.state !== "inactive") recorderRef.current.stop(); };
  const speak = () => { if (!input.trim()) return; if (typeof speechSynthesis === "undefined") { setOption("localStatus", "Speech synthesis is not available in this browser."); return; } speechSynthesis.cancel(); const utterance = new SpeechSynthesisUtterance(input); utterance.rate = Math.max(.5, Math.min(2.5, Number(options.rate || 100) / 100)); utterance.pitch = Math.max(.5, Math.min(2, Number(options.pitch || 100) / 100)); const voices = speechSynthesis.getVoices(), voice = voices.find(item => item.name === options.voice); if (voice) utterance.voice = voice; speechSynthesis.speak(utterance); };
  const formatTime = seconds => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  let activity;
  if (tool.slug === "coffee-tea-brew-timer") activity = <div className="ndx-media-interactive"><p className="ndx-current-stage">{brewStages[stageIndex]?.[0] || "Ready to brew"}</p><strong className="ndx-big-timer">{formatTime(remaining)}</strong><div className="ndx-timer-track"><i style={{ width: `${Math.max(0, Math.min(100, remaining / Math.max(1, brewStages[stageIndex]?.[1] || 60) * 100))}%` }} /></div><div className="ndx-stage-list">{brewStages.map(([label, seconds], index) => <button key={label} type="button" className={index === stageIndex ? "is-active" : ""} onClick={() => { stopTimer(); setStageIndex(index); setRemaining(seconds); }}>{index + 1}. {label}<small>{formatTime(seconds)}</small></button>)}</div><div className="ndx-choice-row"><button type="button" className="nd-run-button" onClick={running ? stopTimer : startBrew}>{running ? "Pause timer" : "Start brew"}</button><button type="button" className="nd-quiet-button" onClick={() => { stopTimer(); setStageIndex(0); setRemaining(0); }}>Reset</button></div><p>Ratio: 1:{(Number(options.water || 300) / Math.max(1, Number(options.dose || 18))).toFixed(1)} · {options.dose || 18} g / {options.water || 300} ml</p></div>;
  else if (tool.slug === "pomodoro-ambient-soundscape") activity = <div className="ndx-media-interactive"><span className="ndx-round-label">{timerPhase === "break" ? (cycle % 4 === 0 ? "Long break" : "Short break") : "Focus session"} · session {cycle + 1}</span><strong className="ndx-big-timer">{formatTime(remaining)}</strong><div className="ndx-choice-row"><button type="button" className="nd-run-button" onClick={running ? stopTimer : startFocus}>{running ? "Pause" : timerPhase === "break" ? "Start break" : "Start focus"}</button><button type="button" className="nd-quiet-button" onClick={() => { stopTimer(); setCycle(0); setRemaining(Number(options.focusMinutes || 25) * 60); }}>Reset</button></div><div className="ndx-focus-sound"><span>Ambient: {options.sound || "Off"}</span><button type="button" className="nd-quiet-button" onClick={soundRef.current ? stopSound : startAmbient}>{soundRef.current ? "Stop sound" : "Play sound"}</button></div></div>;
  else if (tool.slug === "hearing-frequency-sweep") activity = <div className="ndx-media-interactive"><div className="ndx-frequency-display"><span>{Number(options.startHz || 250).toLocaleString()} Hz</span><i /><span>{Number(options.endHz || 8000).toLocaleString()} Hz</span></div><button type="button" className="nd-run-button" onClick={() => running ? audioContextRef.current?.close() : startSweep()}>{running ? "Stop sweep" : "Play safe-level sweep"}</button><p className="ndx-safety-note">Keep volume low. Stop immediately if uncomfortable. This browser tool cannot diagnose hearing.</p></div>;
  else if (tool.slug === "bpm-tap-tempo-analyzer") { const intervalValues = taps.slice(1).map((time, index) => time - taps[index]); const avg = intervalValues.length ? intervalValues.reduce((a, b) => a + b, 0) / intervalValues.length : 60000 / Number(options.bpm || 120); const bpm = Math.round(60000 / Math.max(1, avg) * (options.noteValue === "Eighth note" ? 2 : options.noteValue === "Dotted eighth" ? 4 / 3 : options.noteValue === "Sixteenth note" ? 4 : options.noteValue === "Triplet eighth" ? 3 : 1)); activity = <div className="ndx-media-interactive"><button type="button" className="ndx-tap-pad" onClick={tap}>TAP<br /><small>Tap the beat</small></button><strong className="ndx-big-bpm">{bpm} <small>BPM</small></strong><p>{taps.length ? `${taps.length} taps · ${intervalValues.length} intervals` : "Tap four or more times for a stable estimate."}</p><div className="ndx-tap-history">{taps.slice(-8).map((time, index) => <i key={`${time}-${index}`} style={{ height: `${20 + (index % 4) * 12}px` }} />)}</div><button type="button" className="nd-quiet-button" onClick={() => { setTaps([]); setOption("taps", []); }}>Clear taps</button></div>; }
  else if (tool.slug === "guitar-piano-chord-finder") { const rootIndex = ["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"].indexOf(options.root || "C"), intervals = ({"Major":[0,4,7],"Minor":[0,3,7],"7th":[0,4,7,10],"Major 7th":[0,4,7,11],"Minor 7th":[0,3,7,10],"Pentatonic major":[0,2,4,7,9],"Pentatonic minor":[0,3,5,7,10],"Major scale":[0,2,4,5,7,9,11]})[options.chord] || [0,4,7], active = intervals.map(semitone => (rootIndex + semitone) % 12); activity = <div className="ndx-instrument-stage"><p>{options.root || "C"} {options.chord || "Major"} · notes {active.map(i => ["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"][i]).join(" · ")}</p><div className="ndx-piano-keys">{Array.from({ length: 24 }, (_, i) => { const note = (i + 48) % 12, black = [1,3,6,8,10].includes(note); return <button type="button" key={i} className={`${black ? "is-black" : ""}${active.includes(note) ? " is-active" : ""}`} aria-label={`Play ${["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"][note]}`} onClick={() => playTone(261.63 * 2 ** ((i) / 12), .38)} />; })}</div><div className="ndx-fretboard">{Array.from({ length: 6 }, (_, stringIndex) => <div key={stringIndex}>{Array.from({ length: 13 }, (_, fret) => { const midi = [40,45,50,55,59,64][stringIndex] + fret; const note = midi % 12, highlighted = active.includes(note); return <button type="button" key={fret} className={highlighted ? "is-active" : ""} title={`String ${6-stringIndex}, fret ${fret}`} onClick={() => playTone(440 * 2 ** ((midi - 69) / 12), .35)}>{highlighted ? ["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"][note] : ""}</button>; })}</div>)}</div></div>; }
  else if (tool.slug === "youtube-chapter-timestamp-editor") { const chapters = String(options.chapters || input).split(/\r?\n/).map(line => { const match = line.trim().match(/^(?:(\d{1,2}:)?(\d{1,2}):([0-5]\d)(?:[.,](\d{1,3}))?\s*(?:[,|–—-]\s*)?)(.+)$/); return match ? { time: `${match[1] || ""}${match[2]}:${match[3]}`, title: match[5], seconds: Number(match[1]?.slice(0, -1) || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) } : null; }).filter(Boolean).sort((a,b) => a.seconds-b.seconds); activity = <div className="ndx-media-interactive"><p>Chapters preview · {chapters.length} marker{chapters.length === 1 ? "" : "s"}</p><div className="ndx-chapter-timeline">{chapters.map((item,index) => <button type="button" key={`${item.time}-${index}`} title={`${item.time} ${item.title}`} style={{ left: `${Math.max(0, Math.min(100, item.seconds / Math.max(1, chapters.at(-1)?.seconds || 1) * 100))}%` }} onClick={() => setOption("selectedChapter", index)}><i />{item.time}<small>{item.title}</small></button>)}</div><label className="ndx-document-input"><span>Chapter lines (timestamp, title)</span><textarea rows={6} value={String(options.chapters || input)} onChange={event => { setOption("chapters", event.target.value); onInputChange(event.target.value); }} /></label></div>; }
  else if (tool.slug === "text-to-speech-reader-local") activity = <div className="ndx-media-interactive"><label className="ndx-document-input"><span>Text to read with an installed browser voice</span><textarea rows={7} value={input} onChange={event => onInputChange(event.target.value)} placeholder="Paste a short passage…" /></label><div className="ndx-choice-row"><button type="button" className="nd-run-button" onClick={speak}>Speak</button><button type="button" className="nd-quiet-button" onClick={() => window.speechSynthesis?.cancel()}>Stop speech</button></div><p>{input.length} characters · speech is synthesized locally by your browser.</p></div>;
  else if (tool.slug === "voice-recorder-trimmer-local") activity = <div className="ndx-media-interactive"><FileDropzone files={files} accept="audio/*" multiple={false} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} /><div className="ndx-choice-row"><button type="button" className="nd-run-button" onClick={recording ? stopRecording : startRecording}>{recording ? "Stop & save recording" : recorded ? "Record again" : "Start microphone recording"}</button>{recorded && <span className="ndx-recorder-status">Recorded locally · {formatBytes(recorded.size)}</span>}</div>{recorded && <audio ref={audioRef} controls src={recordedUrl} />}<p className="ndx-safety-note">Microphone access is requested only after you press Start. The recording stays in this browser tab.</p></div>;
  else activity = <div className="ndx-media-interactive"><p>Use the controls to make a local media preview.</p></div>;
  const usesFile = tool.slug === "podcast-audiogram-wave-maker";
  if (usesFile) activity = <><FileDropzone files={files} accept="audio/*,image/*" multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} /><MediaPreview tool={tool} file={files.find(file => file.type.startsWith("audio/")) || files[0]} options={options} /></>;
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title={tool.title} badge="Browser audio · no upload" /><p className="ndx-description">{tool.description}</p>{activity}<Controls tool={tool} options={options} setOption={setOption} /><ActionButtons onRun={onRun} onClear={() => { stopTimer(); setRemaining(0); setStageIndex(0); setTimerPhase("focus"); setCycle(0); setTaps([]); setOption("taps", []); setOption("recordingBlob", null); setRecorded(null); globalThis.speechSynthesis?.cancel?.(); onClear(); }} working={working} label={tool.slug === "hearing-frequency-sweep" ? "Export safe-level sweep" : tool.slug === "guitar-piano-chord-finder" ? "Export note chart" : tool.slug === "bpm-tap-tempo-analyzer" ? "Save tempo analysis" : tool.slug === "youtube-chapter-timestamp-editor" ? "Export chapter timestamps" : tool.slug === "text-to-speech-reader-local" ? "Save reading session" : tool.slug === "voice-recorder-trimmer-local" ? "Trim & export WAV" : tool.slug === "podcast-audiogram-wave-maker" ? "Render audiogram locally" : tool.slug === "coffee-tea-brew-timer" ? "Save brew plan" : "Save focus session"} disabled={tool.slug === "podcast-audiogram-wave-maker" && !files.some(file => file.type.startsWith("audio/")) || tool.slug === "voice-recorder-trimmer-local" && !recorded && !files.length} /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Step 2" title="Local playback, local results" /><div className="ndx-info-card"><span>01</span><div><b>Controls are explicit</b><small>Audio starts only after a button press; permissions stay under your control.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Nothing is uploaded</b><small>Generated sounds and recorded clips are created in this browser tab.</small></div></div><p className="ndx-description">For hearing-related tools, keep the volume low and stop if you feel discomfort.</p></Panel></div>;
}

function MediaWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel, onFrameCapture } = props;
  const file = files[0]; const isVideo = tool.slug.startsWith("video-");
  if (["coffee-tea-brew-timer","pomodoro-ambient-soundscape","hearing-frequency-sweep","bpm-tap-tempo-analyzer","guitar-piano-chord-finder","youtube-chapter-timestamp-editor","podcast-audiogram-wave-maker","voice-recorder-trimmer-local","text-to-speech-reader-local"].includes(tool.slug)) return <InteractiveMediaWorkspace {...props} />;
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title={isVideo ? "Video source & preview" : "Audio source & waveform"} /><FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} /><MediaPreview tool={tool} file={file} options={options} onFrameCapture={onFrameCapture} /><Controls tool={tool} options={options} setOption={setOption} /><ActionButtons onRun={onRun} onClear={onClear} working={working} label={tool.processor.includes("analyzer") || tool.processor.includes("inspector") || tool.processor.includes("meter") ? "Analyze locally" : isVideo ? "Render local video" : "Process local audio"} disabled={!file} /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Step 2" title="Browser media tools" /><div className="ndx-info-card"><span>01</span><div><b>Preview first</b><small>Use the player to check source duration and adjust playback.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Process on-device</b><small>Audio and video are decoded or recorded with local browser APIs.</small></div></div><p className="ndx-description">Long clips may use substantial memory. Keep this tab open while processing.</p></Panel></div>;
}

const num = (options, key, fallback = 0) => { const value = Number(options?.[key]); return Number.isFinite(value) ? value : fallback; };
function calculatorText(slug, o = {}) {
  const money = value => Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 });
  const oldValue = num(o, "oldValue", 100); const newValue = num(o, "newValue", 125); const rate = num(o, "annualRate", 5) / 100;
  switch (slug) {
    case "percent-change-calculator": { const delta = newValue - oldValue; return `Change: ${money(delta)}\nPercentage change: ${oldValue ? (delta / Math.abs(oldValue) * 100).toFixed(2) : "undefined"}%`; }
    case "percentage-split-calculator": { const total = num(o, "total", 100); const first = num(o, "percentA", 60); return `First share: ${money(total * first / 100)} (${first}%)\nRemaining share: ${money(total * (100 - first) / 100)} (${100 - first}%)`; }
    case "ratio-simplifier": { let a = Math.round(num(o, "first", 12)); let b = Math.round(num(o, "second", 18)); const gcd = (x,y) => y ? gcd(y, x % y) : Math.abs(x); const d = gcd(a,b) || 1; return `Simplified ratio: ${a/d}:${b/d}\nEquivalent: ${a}:${b}`; }
    case "proportion-solver": { const a = num(o,"a",2), b = num(o,"b",8), c = num(o,"c",5); return `A : B = C : D\nSolved value: ${o.unknown === "C in A:B = C:D" ? money(a*b/(c||1)) : money(b*c/(a||1))}`; }
    case "fraction-simplifier": { let a = Math.round(num(o,"numerator",42)), b = Math.round(num(o,"denominator",56)); if (!b) return "Denominator must not be zero."; const gcd=(x,y)=>y?gcd(y,x%y):Math.abs(x); const g=gcd(a,b)||1; return `Simplified fraction: ${a/g}/${b/g}\nDecimal: ${(a/b).toFixed(6)}`; }
    case "fraction-arithmetic-calculator": { const a=num(o,"numeratorA",1), b=num(o,"denominatorA",3), c=num(o,"numeratorB",1), d=num(o,"denominatorB",6); if (!b||!d) return "Denominators must not be zero."; const v=({Add:a/b+c/d,Subtract:a/b-c/d,Multiply:a/b*c/d,Divide:a/b/(c/d)})[o.operation]||a/b+c/d; return `Exact decimal result: ${v}\nReduced result: ${reduceFraction(v)}`; }
    case "average-median-mode-calculator": case "standard-deviation-calculator": { const values=String(o.values||"").split(/[\s,;]+/).map(Number).filter(Number.isFinite); if(!values.length)return "Enter at least one number."; const sorted=[...values].sort((a,b)=>a-b); const mean=values.reduce((a,b)=>a+b,0)/values.length; const median=sorted.length%2?sorted[(sorted.length-1)/2]:(sorted[sorted.length/2-1]+sorted[sorted.length/2])/2; const variance=values.reduce((s,x)=>s+(x-mean)**2,0)/Math.max(1,values.length-(slug==="standard-deviation-calculator"&&o.sample==="Sample"?1:0)); const counts=new Map(); for(const value of values) counts.set(value,(counts.get(value)||0)+1); const maxCount=Math.max(...counts.values()); const modes=[...counts].filter(([,n])=>n===maxCount).map(([v])=>v).join(", "); return `Count: ${values.length}\nMean: ${mean.toFixed(4)}\nMedian: ${median}\nMode: ${modes}\nRange: ${sorted.at(-1)-sorted[0]}\nStandard deviation (${o.sample||"Population"}): ${Math.sqrt(variance).toFixed(4)}`; }
    case "weighted-average-calculator": { const pairs=[[num(o,"value1",82),num(o,"weight1",40)],[num(o,"value2",91),num(o,"weight2",60)]]; const total=pairs.reduce((s,p)=>s+p[1],0); return total?`Weighted average: ${pairs.reduce((s,p)=>s+p[0]*p[1],0)/total}\nTotal weight: ${total}`:"Total weight must be greater than zero."; }
    case "random-range-generator": { const low=Math.ceil(num(o,"minimum",1)), high=Math.floor(num(o,"maximum",100)); if(high<low)return "Maximum must be at least the minimum."; const values=Array.from({length:Math.max(1,Math.min(1000,num(o,"count",5)))},()=>Math.floor(Math.random()*(high-low+1))+low); return `Random values (${low} to ${high}):\n${values.join(", ")}`; }
    case "tip-and-tax-calculator": { const bill=num(o,"bill",850), tip=bill*num(o,"tipPercent",10)/100,tax=bill*num(o,"taxPercent",5)/100; return `Bill: ${money(bill)}\nTip: ${money(tip)}\nTax: ${money(tax)}\nTotal: ${money(bill+tip+tax)}`; }
    case "bill-split-calculator": { const bill=num(o,"bill",1200), total=bill*(1+num(o,"tipPercent",10)/100), people=Math.max(1,num(o,"people",3)); return `Total with tip: ${money(total)}\nEach person: ${money(total/people)}\nPeople: ${people}`; }
    case "discount-price-calculator": { const price=num(o,"price",1500), saved=price*num(o,"discountPercent",20)/100; return `Discount: ${money(saved)}\nSale price: ${money(price-saved)}`; }
    case "sales-tax-calculator": { const price=num(o,"price",1000), tax=price*num(o,"taxPercent",8)/100; return `Sales tax: ${money(tax)}\nTax-inclusive total: ${money(price+tax)}`; }
    case "simple-interest-calculator": { const p=num(o,"principal",10000), years=num(o,"years",3), interest=p*rate*years; return `Simple interest: ${money(interest)}\nEnding balance: ${money(p+interest)}`; }
    case "compound-interest-calculator": { const p=num(o,"principal",10000), years=num(o,"years",10), frequency=({Annually:1,Quarterly:4,Monthly:12,Daily:365})[o.frequency]||12, deposit=num(o,"monthlyDeposit",0), periods=years*frequency; const base=p*(1+rate/frequency)**periods; const depositValue=rate?deposit*((((1+rate/12)**(years*12))-1)/(rate/12)):deposit*years*12; return `Projected balance: ${money(base+depositValue)}\nStarting amount: ${money(p)}\nEstimated growth: ${money(base+depositValue-p-deposit*years*12)}\nDeposits included: ${money(deposit*years*12)}`; }
    case "loan-payment-estimator": case "mortgage-payment-estimator": { const p=num(o,"principal",250000), monthly=rate/12, months=num(o,"years",5)*12, payment=monthly? p*monthly/(1-(1+monthly)**(-months)):p/months; return `Estimated monthly payment: ${money(payment)}\nTotal paid: ${money(payment*months)}\nEstimated interest: ${money(payment*months-p)}\nPrincipal and interest only; fees and taxes are not included.`; }
    case "savings-goal-planner": { const goal=num(o,"goal",100000), current=num(o,"current",10000), months=Math.max(1,num(o,"months",12)), mr=rate/12; const need=mr?Math.max(0,(goal-current*(1+mr)**months)*mr/((1+mr)**months-1)):Math.max(0,(goal-current)/months); return `Monthly contribution estimate: ${money(need)}\nTarget: ${money(goal)}\nTime: ${months} months`; }
    case "inflation-adjustment-calculator": { const amount=num(o,"amount",100), years=num(o,"years",10), r=num(o,"inflationRate",3)/100; return `Estimated future amount: ${money(amount*(1+r)**years)}\nMultiplier: ${(1+r)**years.toFixed?.(3) || ""}\nThis is an estimate using a constant rate.`; }
    case "markup-margin-calculator": { const cost=num(o,"cost",80), price=cost*(1+num(o,"markupPercent",25)/100); return `Selling price: ${money(price)}\nMarkup: ${money(price-cost)}\nGross margin: ${price?(100*(price-cost)/price).toFixed(2):0}%`; }
    case "unit-price-comparator": { const a=num(o,"priceA",5.99)/Math.max(.001,num(o,"quantityA",500)), b=num(o,"priceB",8.49)/Math.max(.001,num(o,"quantityB",750)); return `Option A unit price: ${money(a)}\nOption B unit price: ${money(b)}\nLower unit price: ${a<b?"Option A":a>b?"Option B":"Tie"}`; }
    case "break-even-calculator": { const fixed=num(o,"fixedCost",10000), contribution=num(o,"unitPrice",25)-num(o,"unitCost",12); return contribution>0?`Break-even units: ${Math.ceil(fixed/contribution)}\nContribution per unit: ${money(contribution)}\nBreak-even revenue: ${money(Math.ceil(fixed/contribution)*num(o,"unitPrice",25))}`:"Price must be higher than variable cost."; }
    case "roi-calculator": { const invest=num(o,"investment",10000), net=num(o,"finalValue",12500)-invest-num(o,"otherCosts",0); return `Net return: ${money(net)}\nROI: ${invest?(net/invest*100).toFixed(2):"undefined"}%`; }
    case "hourly-salary-converter": { const annual=num(o,"hourlyRate",25)*num(o,"hoursPerWeek",40)*num(o,"weeksPerYear",52); return `Estimated annual gross pay: ${money(annual)}\nMonthly average: ${money(annual/12)}\nBefore taxes and deductions.`; }
    case "overtime-pay-calculator": { const rate=num(o,"hourlyRate",24), regular=num(o,"regularHours",40), overtime=num(o,"overtimeHours",5), multi=num(o,"multiplier",1.5); return `Regular pay: ${money(regular*rate)}\nOvertime pay: ${money(overtime*rate*multi)}\nTotal gross pay: ${money(regular*rate+overtime*rate*multi)}`; }
    case "work-hours-calculator": { const toM=t=>{const [h,m]=String(t||"09:00").split(":").map(Number);return h*60+m;}; let minutes=toM(o.endTime)-toM(o.startTime); if(minutes<0)minutes+=1440; minutes-=num(o,"breakMinutes",30); return `Paid time: ${Math.max(0,minutes/60).toFixed(2)} hours\nTotal: ${Math.max(0,minutes)} minutes`; }
    case "time-duration-calculator": { const a=num(o,"hoursA")*3600+num(o,"minutesA")*60+num(o,"secondsA"), b=num(o,"hoursB")*3600+num(o,"minutesB")*60+num(o,"secondsB"), s=o.operation==="Subtract"?Math.abs(a-b):a+b; return `Duration: ${Math.floor(s/3600)}h ${Math.floor(s%3600/60)}m ${Math.round(s%60)}s\nTotal seconds: ${s}`; }
    case "pace-and-split-calculator": { const sec=num(o,"hours")*3600+num(o,"minutes")*60+num(o,"seconds"), dist=Math.max(.01,num(o,"distanceKm",5)); const pace=sec/dist; return `Pace: ${Math.floor(pace/60)}:${String(Math.round(pace%60)).padStart(2,"0")} min/km\nEstimated 5 km time: ${money(pace*5/60)} minutes`; }
    case "speed-distance-time-calculator": { const d=num(o,"distance",120), h=num(o,"hours",2); return `Average speed: ${money(d/Math.max(.001,h))} distance units per hour\nDistance: ${money(d)}\nTime: ${money(h)} hours`; }
    case "fuel-cost-trip-calculator": case "car-trip-cost-estimator": { const km=num(o,"distanceKm",240), l=Math.max(.1,num(o,"kmPerLiter",15)), fuel=km/l*num(o,"fuelPrice",100), tolls=num(o,"tolls",0), people=Math.max(1,num(o,"passengers",1)); return `Fuel required: ${money(km/l)} L\nFuel cost: ${money(fuel)}\nTrip total: ${money(fuel+tolls)}\nPer person: ${money((fuel+tolls)/people)}`; }
    case "bmi-calculator": { const h=num(o,"heightCm",170)/100, w=num(o,"weightKg",68), bmi=w/(h*h); return `BMI: ${bmi.toFixed(1)}\nThis is a screening estimate only, not a diagnosis.`; }
    case "bmr-calculator": { const age=num(o,"age",30), h=num(o,"heightCm",170), w=num(o,"weightKg",68), female=String(o.formula||"").includes("female"); const bmr=10*w+6.25*h-5*age+(female?-161:5); return `Estimated resting energy: ${Math.round(bmr)} kcal/day\nFormula: Mifflin–St Jeor (${female?"female":"male"} profile).`; }
    case "hydration-reminder-estimator": { const extra=num(o,"activityMinutes",30)*.012+({Mild:0,Warm:.25,Hot:.5})[o.climate||"Mild"]; const liters=num(o,"weightKg",68)*.033+extra; return `Daily water estimate: ${liters.toFixed(2)} L\nSpread drinks through the day and adjust for personal needs.`; }
    case "macro-ratio-calculator": { const total=num(o,"proteinPercent",25)+num(o,"carbPercent",45)+num(o,"fatPercent",30), c=num(o,"calories",2000); return `Protein: ${(c*num(o,"proteinPercent",25)/100/4).toFixed(1)} g\nCarbohydrates: ${(c*num(o,"carbPercent",45)/100/4).toFixed(1)} g\nFat: ${(c*num(o,"fatPercent",30)/100/9).toFixed(1)} g\nEntered percentages total: ${total}%`; }
    case "area-volume-calculator": { const l=num(o,"length",8), w=num(o,"width",5), h=num(o,"height",3), r=num(o,"radius",4); const result=o.shape==="Circle"?`Circle area: ${Math.PI*r*r}`:o.shape==="Cylinder"?`Cylinder volume: ${Math.PI*r*r*h}`:o.shape==="Box"?`Box volume: ${l*w*h}`:`Rectangle area: ${l*w}`; return `${result}\nAll results use the entered unit consistently.`; }
    case "triangle-solver": { const a=num(o,"sideA",3), b=num(o,"sideB",4), c=Math.hypot(a,b); return `Hypotenuse: ${c}\nArea: ${a*b/2}\nAcute angle: ${(Math.atan2(a,b)*180/Math.PI).toFixed(2)}°`; }
    case "circle-calculator": { const r=num(o,"radius",5); return `Diameter: ${2*r}\nCircumference: ${(2*Math.PI*r).toFixed(4)}\nArea: ${(Math.PI*r*r).toFixed(4)}`; }
    case "room-paint-estimator": { const area=2*(num(o,"roomLength",5)+num(o,"roomWidth",4))*num(o,"roomHeight",2.8), liters=area*num(o,"coats",2)/Math.max(.1,num(o,"coverage",10)); return `Approx. wall area: ${area.toFixed(1)} m²\nEstimated paint: ${liters.toFixed(1)} L\nDoor and window area is not subtracted.`; }
    case "scientific-calculator-pro": return "Enter an expression and press Evaluate to run the bounded math parser.";
    case "age-exact-countdown-calc": { const birth=new Date(`${o.birthDate||"2000-01-01"}T00:00:00Z`), now=new Date(`${o.targetDate||new Date().toISOString().slice(0,10)}T00:00:00Z`); if(!Number.isFinite(birth.getTime())||!Number.isFinite(now.getTime())||birth>now)return "Choose valid dates; birth date must not be later than calculation date."; let years=now.getUTCFullYear()-birth.getUTCFullYear(), months=now.getUTCMonth()-birth.getUTCMonth(), days=now.getUTCDate()-birth.getUTCDate(); if(days<0){months--;days+=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),0)).getUTCDate();}if(months<0){years--;months+=12;}const next=new Date(Date.UTC(now.getUTCFullYear(),birth.getUTCMonth(),birth.getUTCDate()));if(next<=now)next.setUTCFullYear(next.getUTCFullYear()+1);return `Age: ${years} years, ${months} months, ${days} days\nDays until next birthday: ${Math.ceil((next-now)/86400000)}`; }
    case "bmi-ideal-weight-calc": { const h=num(o,"heightCm",170)/100,w=num(o,"weightKg",68),bmi=w/(h*h);return `BMI estimate: ${bmi.toFixed(1)}\nCommon adult reference weight: ${(18.5*h*h).toFixed(1)}–${(24.9*h*h).toFixed(1)} kg\nNot medical advice.`; }
    case "loan-emi-amortization-calc": { const p=num(o,"principal",250000), n=Math.max(1,num(o,"months",60)), r=num(o,"annualRate",8.5)/1200, pay=r?p*r*(1+r)**n/((1+r)**n-1):p/n;return `Monthly EMI: ${money(pay)}\nTotal paid: ${money(pay*n)}\nTotal interest: ${money(pay*n-p)}`; }
    case "sip-mutual-fund-calc": { const monthly=num(o,"monthlyInvestment",5000),n=Math.max(1,num(o,"months",120)),annual=num(o,"annualReturn",12),step=num(o,"annualStepUp",0),r=(1+annual/100)**(1/12)-1;let future=0,invested=0,contribution=monthly;for(let month=1;month<=n;month++){if(month>1&&(month-1)%12===0)contribution*=1+step/100;future=(future+contribution)*(1+r);invested+=contribution;}return `Estimated future value: ${money(future)}\nTotal contributions: ${money(invested)}\nEstimated growth: ${money(future-invested)}\nIllustration only; not guaranteed.`; }
    case "gst-vat-sales-tax-calc": { const amount=num(o,"amount",1000),rate=num(o,"taxRate",18)/100,inclusive=o.mode==="Tax included",net=inclusive?amount/(1+rate):amount,tax=inclusive?amount-net:amount*rate;return `Net amount: ${money(net)} ${o.currency||"INR"}\nTax: ${money(tax)} ${o.currency||"INR"}\nGross total: ${money(net+tax)} ${o.currency||"INR"}`; }
    case "cgpa-gpa-percentage-calc": { const vals=String(o.marks||"85, 90, 78, 92").split(/[\s,;]+/).filter(Boolean).map(Number),max=num(o,"maximumMarks",100),scale=num(o,"gpaScale",10);if(!vals.length||vals.some(x=>!Number.isFinite(x)||x<0||x>max))return "Enter valid marks within the selected maximum.";const avg=vals.reduce((a,b)=>a+b,0)/vals.length,pct=avg/max*100,gpa=o.conversion==="CBSE-style (× 9.5)"?pct/9.5:pct/100*scale;return `Average: ${avg.toFixed(2)} / ${max}\nPercentage: ${pct.toFixed(2)}%\nEstimated GPA: ${Math.min(scale,gpa).toFixed(2)} / ${scale}\nInstitution rules differ.`; }
    case "download-upload-time-calc": { const unit={MB:1e6,MiB:1024**2,GB:1e9,GiB:1024**3}[o.sizeUnit]||1e6,speedUnit={Mbps:1e6/8,"MB/s":1e6,"MiB/s":1024**2,Kbps:1000/8}[o.speedUnit]||125000,seconds=num(o,"fileSize",100)*unit/(num(o,"speed",50)*speedUnit);return `Ideal transfer time: ${Math.floor(seconds/86400)}d ${Math.floor(seconds%86400/3600)}h ${Math.floor(seconds%3600/60)}m ${Math.round(seconds%60)}s\nReal transfers may take longer.`; }
    case "aspect-ratio-resolution-calc": { const [rw,rh]=String(o.ratio||"16:9").split(":").map(Number),width=num(o,"width",1920),height=num(o,"height",1080);if(!rw||!rh)return "Enter a ratio such as 16:9.";const calcH=o.solve!=="Width from height",w=calcH?width:height*rw/rh,h=calcH?width*rh/rw:height;return `Resolution: ${Math.round(w)} × ${Math.round(h)} px\nPixels: ${Math.round(w*h).toLocaleString()}`; }
    default: return "Adjust the fields to view the estimated result.";
  }
}
function reduceFraction(value) { const precision=10000; let n=Math.round(value*precision), d=precision; const gcd=(a,b)=>b?gcd(b,a%b):Math.abs(a); const g=gcd(n,d)||1; return `${n/g}/${d/g}`; }
function CalculatorWorkspace(props) {
  const { tool, input = "", onInputChange, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const output = calculatorText(tool.slug, options);
  const metrics = output.split(/\n/).map(line => line.trim()).filter(Boolean);
  const scientific = tool.slug === "scientific-calculator-pro";
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title="Adjust the values" badge={scientific ? "Safe expression parser" : "Live result"} /><p className="ndx-description">{tool.description}</p>{scientific && <label className="ndx-document-input"><span>Arithmetic expression</span><input type="text" value={input} onChange={event => onInputChange(event.target.value)} placeholder="sin(30) + sqrt(16) / 2" autoComplete="off" spellCheck="false" /></label>}<Controls tool={tool} options={options} setOption={setOption} /><div className="ndx-calculator-result" aria-live="polite"><span>RESULT</span>{metrics.map((line, index) => { const split=line.indexOf(":"); return <div key={`${index}-${line}`}><small>{split>0?line.slice(0,split):`Detail ${index+1}`}</small><b>{split>0?line.slice(split+1).trim():line}</b></div>; })}</div><ActionButtons onRun={onRun} onClear={onClear} working={working} label={scientific ? "Evaluate expression" : "Save calculation"} /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Step 2" title="How the estimate works" /><div className="ndx-formula-card"><b>{tool.title}</b><p>{tool.notes}</p><small>{scientific ? "The expression parser allows a small set of arithmetic operators and math functions; it does not execute JavaScript." : "Values are calculated locally and update as you change the fields."}</small></div><div className="ndx-info-card"><span>✓</span><div><b>Private by design</b><small>No values are sent to a server.</small></div></div></Panel></div>;
}

function SecurityWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const fileNeeded = ["file-integrity-report", "file-hash-comparator", "local-image-metadata-report", "file-signature-inspector"].includes(tool.slug);
  const privateInput = ["credit-card-number-checker", "password-policy-checker", "hmac-generator", "otp-auth-uri-builder", "token-format-inspector"].includes(tool.slug);
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title={tool.title} badge="On this device" /><p className="ndx-description">{tool.description}</p>{fileNeeded && <FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />}{!fileNeeded && <label className="ndx-document-input"><span>{tool.slug === "hmac-generator" ? "Message to authenticate" : tool.slug === "credit-card-number-checker" ? "Sample number (do not use a real card on a shared device)" : tool.slug === "password-policy-checker" ? "Sample password" : tool.slug === "local-secret-scanner" ? "Source text to scan" : "Value to inspect or encode"}</span><textarea rows={5} value={input} onChange={event => onInputChange(event.target.value)} placeholder={privateInput ? "The value stays in this tab and is not saved." : tool.placeholder} spellCheck="false" autoComplete="off" /></label>}{tool.slug === "hmac-generator" && <label className="ndx-control"><span>Secret key</span><input type="password" value={String(options.key || "")} onChange={event => setOption("key", event.target.value)} autoComplete="new-password" /></label>}<Controls tool={tool} options={options} setOption={setOption} /><div className="ndx-security-note"><span aria-hidden="true">⌑</span><p>Local-only processing. The page does not send or persist the value you enter.</p></div><ActionButtons onRun={onRun} onClear={onClear} working={working} label={fileNeeded ? "Inspect local file" : "Check locally"} disabled={fileNeeded && !files.length} /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Local" title="Privacy notes" /><div className="ndx-info-card"><span>01</span><div><b>No upload</b><small>Input is processed by JavaScript in this browser tab.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>No verification claims</b><small>Format checks are informational unless the tool explicitly says otherwise.</small></div></div><p className="ndx-description">Do not paste real payment secrets or account credentials on a shared device.</p></Panel></div>;
}

function randomInt(max) { const values = new Uint32Array(1); crypto.getRandomValues(values); return values[0] % max; }
function ReflexTestWorkspace(props) {
  const { tool, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const targetRounds = Math.max(1, Math.min(10, Number(options.rounds) || 5));
  const [phase, setPhase] = useState("ready");
  const [times, setTimes] = useState([]);
  const [falseStarts, setFalseStarts] = useState(0);
  const [startedAt, setStartedAt] = useState(0);
  const [message, setMessage] = useState("Press start, then tap only when the target turns green.");
  const timeout = useRef(0);
  useEffect(() => () => window.clearTimeout(timeout.current), []);
  const startRound = () => {
    window.clearTimeout(timeout.current);
    setPhase("waiting");
    setMessage(`Round ${times.length + 1} of ${targetRounds} · wait for green.`);
    timeout.current = window.setTimeout(() => { setPhase("go"); setStartedAt(performance.now()); setMessage("GO — tap the green target!"); }, 900 + randomInt(2600));
  };
  const tapTarget = () => {
    if (phase === "waiting") {
      window.clearTimeout(timeout.current); setPhase("ready"); setFalseStarts(count => count + 1); setOption("falseStarts", falseStarts + 1); setMessage("False start — wait until the target turns green, then try again.");
    } else if (phase === "go") {
      const elapsed = Math.round(performance.now() - startedAt);
      const next = [...times, elapsed]; setTimes(next); setOption("reactionTimes", next); setOption("bestMs", Math.min(...next)); setOption("averageMs", Math.round(next.reduce((sum, item) => sum + item, 0) / next.length));
      setPhase("ready");
      setMessage(next.length >= targetRounds ? `Finished · best ${Math.min(...next)} ms · average ${Math.round(next.reduce((sum, item) => sum + item, 0) / next.length)} ms · ${falseStarts} false starts.` : `Reaction time: ${elapsed} ms. Start the next round when ready.`);
    }
  };
  const reset = () => { window.clearTimeout(timeout.current); setPhase("ready"); setTimes([]); setFalseStarts(0); setStartedAt(0); setMessage("Test reset. Ready for a fresh run."); onClear(); };
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title={tool.title} badge="Local reflex test" /><p className="ndx-description">{tool.description}</p><Controls tool={tool} options={options} setOption={setOption} /><div className="ndx-game-score"><span>ROUND {Math.min(times.length + 1, targetRounds)} / {targetRounds}</span><b>{times.length ? `${times.at(-1)} ms` : "—"}</b></div><button type="button" className={`ndx-reaction-target is-${phase}`} disabled={phase === "ready" && times.length >= targetRounds} onClick={tapTarget} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); tapTarget(); } }} aria-label={phase === "go" ? "Tap now" : "Reaction test target"}>{phase === "go" ? "TAP NOW" : phase === "waiting" ? "WAIT…" : times.length >= targetRounds ? "COMPLETE" : "READY"}</button><div className="ndx-choice-row"><button type="button" className="nd-run-button" disabled={phase !== "ready" || times.length >= targetRounds} onClick={startRound}>{times.length ? "Start next round" : "Start test"}</button><button type="button" className="nd-quiet-button" onClick={reset}>Reset</button></div>{times.length > 0 && <p>Results: {times.map((value,index)=>`Round ${index+1}: ${value} ms`).join(" · ")}</p>}<p className="ndx-game-status" role="status">{message}</p><ActionButtons onRun={onRun} onClear={reset} working={working} label="Save test results" /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Local" title="How the test works" /><div className="ndx-info-card"><span>01</span><div><b>Random delay</b><small>The green signal appears after a short randomized wait.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>False starts count</b><small>Early taps are recorded as false starts, not reaction times.</small></div></div></Panel></div>;
}
function TypingSpeedWorkspace(props) {
  const { tool, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const duration = Math.max(15, Math.min(120, Number(options.duration) || 30));
  const [prompt, setPrompt] = useState("");
  const [typed, setTyped] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(duration);
  const [active, setActive] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [message, setMessage] = useState("Start the test when ready.");
  const typedRef = useRef("");
  const setOptionRef = useRef(setOption);
  setOptionRef.current = setOption;
  const passage = options.difficulty === "Hard"
    ? "Precise software engineering relies on careful measurement, clear assumptions, repeatable experiments, and thoughtful review of every edge case."
    : options.difficulty === "Easy"
      ? "Bright morning light filled the quiet room. A small bird rested near the open window."
      : "A reliable tool should make complex tasks feel clear, keep useful controls within reach, and explain exactly what happens to the information you enter.";
  const finish = (text, elapsedSeconds) => {
    const correct = [...text].filter((character,index) => character === prompt[index]).length;
    const accuracy = text.length ? Math.round(correct / text.length * 100) : 0;
    const wpm = Math.round(correct / 5 / Math.max(1, elapsedSeconds) * 60);
    setOptionRef.current("typingStats", { wpm, accuracy, correctCharacters: correct, totalCharacters: text.length });
    setMessage(`Time's up · ${wpm} WPM · ${accuracy}% accuracy · ${correct} correct characters.`);
  };
  useEffect(() => {
    if (!active) return undefined;
    const id = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      if (!left) { setActive(false); finish(typedRef.current, duration); }
    }, 100);
    return () => window.clearInterval(id);
  }, [active, deadline, duration]);
  const start = () => {
    setPrompt(passage); setTyped(""); typedRef.current = ""; setSecondsLeft(duration); setDeadline(Date.now() + duration * 1000); setActive(true); setMessage("Type the passage as accurately as you can.");
  };
  const changeTyped = value => { typedRef.current = value; setTyped(value); };
  const reset = () => { setActive(false); setPrompt(""); changeTyped(""); setSecondsLeft(duration); setMessage("Test reset."); onClear(); };
  const correctNow = [...typed].filter((character,index) => character === prompt[index]).length;
  const accuracyNow = typed.length ? Math.round(correctNow / typed.length * 100) : 100;
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title={tool.title} badge="Timed typing test" /><p className="ndx-description">{tool.description}</p><Controls tool={tool} options={options} setOption={setOption} /><div className="ndx-game-score"><span>TIME LEFT</span><b>{secondsLeft}s</b><span>ACCURACY</span><b>{accuracyNow}%</b></div><div className="ndx-game-card"><p className="ndx-game-prompt">{prompt || passage}</p><textarea rows={5} value={typed} onChange={event => changeTyped(event.target.value)} disabled={!active} placeholder="Start the timer, then type here…" spellCheck="false" /></div><div className="ndx-choice-row"><button type="button" className="nd-run-button" onClick={start}>{active ? "Restart test" : "Start timed test"}</button><button type="button" className="nd-quiet-button" onClick={reset}>Reset</button></div><p className="ndx-game-status" role="status">{message}</p><ActionButtons onRun={onRun} onClear={reset} working={working} label="Save typing results" /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Local" title="Your typing stays here" /><div className="ndx-info-card"><span>01</span><div><b>WPM estimate</b><small>Correct characters are divided by five and normalized to one minute.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Accuracy</b><small>Compares each typed character with the prompt; no text is transmitted.</small></div></div></Panel></div>;
}
function WheelPickerWorkspace(props) {
  const { tool, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const [spinning, setSpinning] = useState(false);
  const [selected, setSelected] = useState("");
  const spinTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(spinTimer.current), []);
  const choices = String(options.choices || "").split(/\r?\n/).map(value => value.trim()).filter(Boolean).slice(0, 100);
  const spin = () => {
    if (!choices.length || spinning) return;
    setSpinning(true); setSelected(""); setOption("result", "");
    const picked = choices[randomInt(choices.length)];
    spinTimer.current = window.setTimeout(() => { setSelected(picked); setOption("result", picked); setSpinning(false); }, Math.max(500, Math.min(12, Number(options.spinSeconds) || 4) * 350));
  };
  const reset = () => { window.clearTimeout(spinTimer.current); setSpinning(false); setSelected(""); setOption("result", ""); onClear(); };
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title={tool.title} badge="Random pick in this browser" /><p className="ndx-description">{tool.description}</p><Controls tool={tool} options={options} setOption={setOption} /><div className={`ndx-wheel-result${spinning ? " is-spinning" : ""}`} aria-live="polite">{spinning ? "Spinning…" : selected || "Ready to choose"}</div><button type="button" className="nd-run-button" disabled={spinning || !choices.length} onClick={spin}>Spin the wheel</button><p>{choices.length} choices · {choices.join(" · ")}</p><ActionButtons onRun={onRun} onClear={reset} working={working} label="Save selected result" /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Local" title="A fresh random selection" /><div className="ndx-info-card"><span>01</span><div><b>No network call</b><small>The wheel uses the browser's secure random number generator.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Review choices</b><small>Empty lines are ignored and at most 100 choices are used.</small></div></div></Panel></div>;
}
function GameWorkspace(props) {
  const { tool, options, setOption, onClear, working, error } = props;
  const [phase, setPhase] = useState("ready"); const [score, setScore] = useState(0); const [message, setMessage] = useState("Choose a challenge to begin."); const [answer, setAnswer] = useState(""); const [prompt, setPrompt] = useState(""); const [cards, setCards] = useState([]); const [board, setBoard] = useState([]); const [round, setRound] = useState(0); const [reactionStarted, setReactionStarted] = useState(0); const timerRef = useRef(0);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  if (tool.slug === "reaction-time-reflex-test") return <ReflexTestWorkspace {...props} />;
  if (tool.slug === "typing-speed-wpm-test") return <TypingSpeedWorkspace {...props} />;
  if (tool.slug === "wheel-spinner-random-picker") return <WheelPickerWorkspace {...props} />;
  const choosePrompt = () => { const list=["browser","garden","planet","window","puzzle","rhythm","canvas","journey","library","rainbow"]; const value=list[randomInt(list.length)]; setPrompt(value); setAnswer(""); setPhase("play"); setMessage("Type the prompt exactly as shown."); };
  const startReaction = () => { clearTimeout(timerRef.current); setPhase("waiting"); setMessage("Wait for the green signal…"); const delay=700+randomInt(2600); timerRef.current=setTimeout(()=>{setPhase("go");setReactionStarted(performance.now());setMessage("GO — tap the target!");},delay); };
  const clickReaction = () => { if(phase==="waiting"){clearTimeout(timerRef.current);setPhase("ready");setMessage("Too soon! Try again.");return;} if(phase==="go"){const ms=Math.round(performance.now()-reactionStarted);setScore(ms);setPhase("ready");setMessage(`Reaction time: ${ms} ms`);} };
  const rollDice = () => {const sides=Number(options.sides||6),dice=Number(options.dice||2);const values=Array.from({length:dice},()=>1+randomInt(sides));setBoard(values);setScore(values.reduce((a,b)=>a+b,0));setMessage(`Rolled ${values.length} dice · total ${values.reduce((a,b)=>a+b,0)}`);};
  const flipCoin = () => {const heads=randomInt(2)===0;setScore(value=>value+1);setMessage(heads?"Heads!":"Tails!");setBoard(value=>[heads?"H":"T",...value].slice(0,10));};
  const playRps = choice => {const choices=["Rock","Paper","Scissors"];const other=choices[randomInt(3)];const win=choice===other?"Tie":(choice==="Rock"&&other==="Scissors")||(choice==="Paper"&&other==="Rock")||(choice==="Scissors"&&other==="Paper")?"You win":"Try again";setMessage(`${choice} vs ${other} · ${win}`);if(win==="You win")setScore(value=>value+1);};
  const newMath = () => {const d=String(options.difficulty||"Medium");const max=d==="Easy"?10:d==="Hard"?30:20;const a=1+randomInt(max),b=1+randomInt(max),operator=randomInt(2)?"+":"×";setPrompt(`${a} ${operator} ${b}`);setAnswer("");setBoard([operator==="+"?a+b:a*b]);setPhase("play");};
  const startMemory = () => {const length=Number(options.gridSize?.[0]||3)**2;const seq=Array.from({length:Math.min(12,2+round)},()=>randomInt(length));setBoard(seq);setCards([]);setPhase("memory-show");setMessage("Remember the highlighted sequence.");setTimeout(()=>{setPhase("memory-input");setMessage("Tap the tiles in order.");},Math.min(2500,500+seq.length*180));};
  const memoryTap = index => {if(phase!=="memory-input")return;const next=[...cards,index];setCards(next);const expected=board[next.length-1];if(index!==expected){setPhase("ready");setMessage(`Not quite — completed ${next.length-1} tiles.`);return;}if(next.length===board.length){setScore(value=>value+1);setRound(value=>value+1);setPhase("ready");setMessage("Great memory! Start another round.");}};
  const checkNumber = () => {const guess=Number(answer),secret=Number(board[0]); if(guess===secret){setMessage("Correct! New number ready.");setScore(value=>value+1);setBoard([Number(options.minimum||1)+randomInt(Math.max(1,Number(options.maximum||100)-Number(options.minimum||1)+1))]);setAnswer("");} else setMessage(guess<secret?"Try a higher number.":"Try a lower number.");};
  const runTyping = () => {const accuracy=[...prompt].filter((char,i)=>char===answer[i]).length/Math.max(1,prompt.length);setScore(Math.round(accuracy*100));setMessage(`Accuracy: ${Math.round(accuracy*100)}% · typed ${answer.length} characters.`);setPhase("ready");};
  const renderControls = () => <Controls tool={tool} options={options} setOption={setOption} />;
  let game;
  if(tool.slug==="reaction-time-challenge") game=<div className="ndx-game-card"><div className={`ndx-reaction-target is-${phase}`} role="button" tabIndex={0} onClick={clickReaction} onKeyDown={event=>event.key==="Enter"&&clickReaction()}>{phase==="go"?"TAP NOW":phase==="waiting"?"WAIT…":"READY"}</div><button className="nd-run-button" type="button" onClick={startReaction}>Start reaction test</button></div>;
  else if(tool.slug==="dice-tabletop-roller") game=<div className="ndx-game-card"><div className="ndx-dice-row">{board.map((value,i)=><b key={i}>{value}</b>)}</div><button className="nd-run-button" type="button" onClick={rollDice}>Roll dice</button></div>;
  else if(tool.slug==="coin-flip-streak-game") game=<div className="ndx-game-card"><div className="ndx-coin">{board[0]||"?"}</div><button className="nd-run-button" type="button" onClick={flipCoin}>Flip coin</button></div>;
  else if(tool.slug==="rock-paper-scissors-game") game=<div className="ndx-game-card ndx-choice-row">{["Rock","Paper","Scissors"].map(item=><button type="button" className="nd-quiet-button" key={item} onClick={()=>playRps(item)}>{item}</button>)}</div>;
  else if(tool.slug==="typing-speed-challenge") game=<div className="ndx-game-card"><b className="ndx-game-prompt">{prompt||"Ready for a short typing test?"}</b><button className="nd-quiet-button" type="button" onClick={choosePrompt}>New prompt</button><input value={answer} onChange={event=>setAnswer(event.target.value)} placeholder="Type the words above" /><button className="nd-run-button" type="button" onClick={runTyping} disabled={!prompt}>Check typing</button></div>;
  else if(tool.slug==="quick-math-drill") game=<div className="ndx-game-card"><b className="ndx-game-prompt">{prompt||"Press Start for a math question"}</b><button className="nd-quiet-button" type="button" onClick={newMath}>New question</button><input type="number" value={answer} onChange={event=>setAnswer(event.target.value)} placeholder="Your answer" /><button className="nd-run-button" type="button" onClick={()=>{if(Number(answer)===board[0]){setScore(v=>v+1);setMessage("Correct!");newMath();}else setMessage("Not quite — try again.");}}>Submit</button></div>;
  else if(tool.slug==="memory-grid-game"||tool.slug==="pattern-memory-game") {const length=tool.slug==="pattern-memory-game"?4:Number(options.gridSize?.[0]||3);game=<div className="ndx-game-card"><div className="ndx-memory-grid" style={{gridTemplateColumns:`repeat(${length},1fr)`}}>{Array.from({length:length*length},(_,i)=><button key={i} type="button" className={phase==="memory-show"&&board.includes(i)?"is-lit":cards.includes(i)?"is-selected":""} onClick={()=>memoryTap(i)} aria-label={`Tile ${i+1}`} />)}</div><button className="nd-run-button" type="button" onClick={startMemory}>Start sequence</button></div>;}
  else if(tool.slug==="number-guessing-game") game=<div className="ndx-game-card"><div className="ndx-game-prompt">Guess from {options.minimum||1} to {options.maximum||100}</div><button type="button" className="nd-quiet-button" onClick={()=>{setBoard([Number(options.minimum||1)+randomInt(Math.max(1,Number(options.maximum||100)-Number(options.minimum||1)+1))]);setMessage("Secret number selected.");}}>New number</button><input type="number" value={answer} onChange={event=>setAnswer(event.target.value)} placeholder="Enter a guess" /><button type="button" className="nd-run-button" onClick={checkNumber}>Check guess</button></div>;
  else if(tool.slug==="color-match-challenge") game=<div className="ndx-game-card"><div className="ndx-color-target" style={{background:prompt||"#536dfe"}} /><button type="button" className="nd-quiet-button" onClick={()=>{const hex=`#${Math.floor(Math.random()*0xffffff).toString(16).padStart(6,"0")}`;setPrompt(hex);setMessage("Adjust your swatch to match the target.");}}>New target</button><input type="color" value={options.answerColor||"#536dfe"} onChange={event=>setOption("answerColor",event.target.value)} /><button type="button" className="nd-run-button" onClick={()=>{const distance=(a,b)=>{const x=a.match(/[\da-f]{2}/gi)||[],y=b.match(/[\da-f]{2}/gi)||[];return x.reduce((s,v,i)=>s+Math.abs(parseInt(v,16)-parseInt(y[i]||"0",16)),0);};const score=Math.max(0,100-Math.round(distance(prompt||"#536dfe",options.answerColor||"#536dfe")/7.65));setScore(score);setMessage(`Color match score: ${score}/100`);}}>Check match</button></div>;
  else if(tool.slug==="random-team-splitter"||tool.slug==="secret-santa-draw"||tool.slug==="bingo-card-generator") game=<div className="ndx-game-card"><Controls tool={tool} options={options} setOption={setOption} /><button type="button" className="nd-run-button" onClick={()=>{const lines=String(tool.slug==="bingo-card-generator"?options.words||"":options.participants||"").split(/\r?\n/).map(v=>v.trim()).filter(Boolean);const shuffled=[...lines].sort(()=>Math.random()-.5);if(tool.slug==="random-team-splitter"){const teams=Array.from({length:Math.max(2,Number(options.teamCount||2))},()=>[]);shuffled.forEach((v,i)=>teams[i%teams.length].push(v));setBoard(teams);setMessage(`${lines.length} names split into ${teams.length} teams.`);}else if(tool.slug==="secret-santa-draw"){if(lines.length<2){setMessage("Add at least two participants.");return;}const receivers=[...shuffled];for(let i=0;i<20&&receivers.some((v,j)=>v===lines[j]);i++)receivers.push(receivers.shift());if(receivers.some((v,j)=>v===lines[j])){setMessage("Could not create a no-self-match draw. Try again.");return;}setBoard(lines.map((from,i)=>`${from} → ${receivers[i]}`));setMessage("Pairings created in this tab.");}else{const pool=shuffled.length?shuffled:Array.from({length:60},(_,i)=>String(i+1));setBoard(pool.slice(0,Number(options.size||5)**2));setMessage("Bingo card shuffled.");}}}>Generate</button><div className="ndx-generated-grid">{board.flatMap((item,i)=>Array.isArray(item)?[<section key={i}><b>Team {i+1}</b>{item.map(name=><span key={name}>{name}</span>)}</section>]:[<span key={i}>{item}</span>])}</div></div>;
  else game=<div className="ndx-game-card"><b className="ndx-game-prompt">{prompt||"Start a new round to play"}</b><input value={answer} onChange={event=>setAnswer(event.target.value)} placeholder="Your answer" /><div className="ndx-choice-row"><button type="button" className="nd-run-button" onClick={()=>{if(!prompt)choosePrompt();else if(answer.trim().toLowerCase()===String(board[0]||"").toLowerCase()){setScore(value=>value+1);setMessage("Correct!");choosePrompt();}else setMessage("Try another answer.");}}>New round / Check</button><button type="button" className="nd-quiet-button" onClick={()=>{const a=1+randomInt(10),b=1+randomInt(10);setBoard([a+b]);setPrompt(`${a} + ${b} = ?`);setAnswer("");}}>Math puzzle</button></div></div>;
  return <div className="ndx-workspace-grid ndx-game-workspace"><Panel><WorkspaceHeading title={tool.title} badge="Play in this tab" />{renderControls()}<div className="ndx-game-score"><span>SCORE</span><b>{score}</b></div>{game}<p className="ndx-game-status" aria-live="polite">{message}</p><div className="ndx-actions"><button type="button" className="nd-quiet-button" onClick={()=>{setPhase("ready");setScore(0);setMessage("Game reset.");setBoard([]);setCards([]);onClear();}} disabled={working}>Reset game<span aria-hidden="true">↻</span></button></div>{error && <p className="nd-inline-message is-error" role="alert">{error}</p>}</Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Local" title="A quick browser game" /><p className="ndx-description">{tool.description} Your score and random results stay in this tab.</p><div className="ndx-info-card"><span>✦</span><div><b>Ready when you are</b><small>Use the large controls to start, play, or reset.</small></div></div></Panel></div>;
}

function WorldClockWorkspace(props) {
  const { tool, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const [now, setNow] = useState(Date.now());
  const [stopwatchStart, setStopwatchStart] = useState(0);
  const [stopwatchElapsed, setStopwatchElapsed] = useState(0);
  const [timerRemaining, setTimerRemaining] = useState(Math.max(1, Number(options.timerSeconds) || 60));
  const [timerRunning, setTimerRunning] = useState(false);
  const timerDeadline = useRef(0);
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 250); return () => window.clearInterval(id); }, []);
  useEffect(() => {
    if (!timerRunning) return undefined;
    const id = window.setInterval(() => {
      const second = Math.max(0, Math.ceil((timerDeadline.current - Date.now()) / 1000));
      setTimerRemaining(second);
      if (!second) setTimerRunning(false);
    }, 250);
    return () => window.clearInterval(id);
  }, [timerRunning]);
  const zones = String(options.timezones || "UTC").split(/\r?\n|,/).map(value => value.trim()).filter(Boolean).slice(0, 12);
  const stopwatch = stopwatchStart ? stopwatchElapsed + (now - stopwatchStart) : stopwatchElapsed;
  const displayDuration = value => `${String(Math.floor(value / 60000)).padStart(2,"0")}:${String(Math.floor(value % 60000 / 1000)).padStart(2,"0")}.${String(Math.floor(value % 1000 / 10)).padStart(2,"0")}`;
  const resetTimer = () => { setTimerRunning(false); setTimerRemaining(Math.max(1, Number(options.timerSeconds) || 60)); timerDeadline.current = 0; };
  const toggleTimer = () => {
    if (timerRunning) {
      setTimerRemaining(Math.max(0, Math.ceil((timerDeadline.current - Date.now()) / 1000)));
      setTimerRunning(false);
    } else {
      const duration = timerRemaining > 0 ? timerRemaining : Math.max(1, Number(options.timerSeconds) || 60);
      setTimerRemaining(duration);
      timerDeadline.current = Date.now() + duration * 1000;
      setTimerRunning(true);
    }
  };
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title={tool.title} badge="Live in this browser" /><p className="ndx-description">{tool.description}</p><Controls tool={tool} options={options} setOption={setOption} /><div className="ndx-world-clock-list">{zones.map(zone => { let label; try { label = new Intl.DateTimeFormat(undefined,{timeZone:zone,dateStyle:"medium",timeStyle:"medium",timeZoneName:"short"}).format(now); } catch { label = "Invalid IANA timezone"; } return <div key={zone}><b>{zone}</b><span>{label}</span></div>; })}</div><div className="ndx-clock-tools"><section><small>STOPWATCH</small><b>{displayDuration(stopwatch)}</b><div className="ndx-choice-row"><button type="button" className="nd-run-button" onClick={() => { if (stopwatchStart) { setStopwatchElapsed(value => value + (Date.now() - stopwatchStart)); setStopwatchStart(0); } else setStopwatchStart(Date.now()); }}>{stopwatchStart ? "Pause" : stopwatchElapsed ? "Resume" : "Start"}</button><button type="button" className="nd-quiet-button" onClick={() => { setStopwatchStart(0); setStopwatchElapsed(0); }}>Reset</button></div></section><section><small>COUNTDOWN</small><b>{displayDuration(timerRemaining * 1000)}</b><div className="ndx-choice-row"><button type="button" className="nd-run-button" onClick={toggleTimer}>{timerRunning ? "Pause" : timerRemaining <= 0 ? "Done" : "Start"}</button><button type="button" className="nd-quiet-button" onClick={resetTimer}>Reset</button></div></section></div><ActionButtons onRun={onRun} onClear={() => { setStopwatchStart(0); setStopwatchElapsed(0); resetTimer(); onClear(); }} working={working} label="Save clock report" /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Live" title="Time stays local" /><div className="ndx-info-card"><span>01</span><div><b>Timezone-aware</b><small>Each clock uses the browser's Intl timezone database.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Independent timers</b><small>Stopwatch and countdown controls run only while this page is open.</small></div></div></Panel></div>;
}

function PlannerWorkspace(props) {
  const { tool, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const [checked, setChecked] = useState({});
  const [activeDay, setActiveDay] = useState(0);
  const days=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
  useEffect(()=>{setChecked({});setActiveDay(0);},[tool.slug]);
  if (tool.slug === "world-clock-stopwatch-timer") return <WorldClockWorkspace {...props} />;
  const lines=String(options.items||options.habits||options.topics||options.activities||options.milestones||options.tasks||options.stops||options.expenses||options.blocks||"").split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  const preview=tool.slug==="eisenhower-priority-matrix"?<div className="ndx-matrix">{[["Do first","urgent"],["Schedule","important"],["Delegate","urgent"],["Consider later","neither"]].map(([title,key])=><section key={title}><b>{title}</b>{lines.filter((_,i)=>i%4===(key==="urgent"?0:key==="important"?1:key==="neither"?3:2)).map((item,i)=><span key={`${i}-${item}`}>{item}</span>)}</section>)}</div>:tool.slug==="habit-streak-tracker"?<div className="ndx-habit-grid"><span>Habit</span>{days.map(day=><span key={day}>{day}</span>)}{lines.map((habit,i)=><><b key={`h-${i}`}>{habit}</b>{days.map((day,d)=><button type="button" key={`${i}-${d}`} aria-label={`${habit}, ${day}`} aria-pressed={Boolean(checked[`${i}-${d}`])} className={checked[`${i}-${d}`]?"is-done":""} onClick={()=>setChecked(current=>({...current,[`${i}-${d}`]:!current[`${i}-${d}`]}))}>✓</button>)}</>)}</div>:tool.slug==="mini-gantt-planner"?<div className="ndx-gantt">{lines.map((line,i)=>{const [name,duration]=line.split(",");return <div key={i}><span>{name}</span><i style={{width:`${Math.min(100,Math.max(8,Number(duration)||3)*8)}%`,marginLeft:`${i*4}%`}} /></div>})}</div>:tool.slug==="monthly-budget-planner"?<div className="ndx-budget-board"><strong>{Number(options.income||0).toLocaleString()}<small>monthly income</small></strong>{lines.map((line,i)=>{const [name,amount]=line.split(",");return <span key={i}>{name}<b>{Number(amount||0).toLocaleString()}</b></span>})}<strong className="ndx-budget-left">Remaining estimate <b>{(Number(options.income||0)-lines.reduce((sum,line)=>sum+(Number(line.split(",")[1])||0),0)).toLocaleString()}</b></strong></div>:<div className="ndx-planner-board">{lines.length?lines.map((item,index)=><label key={`${index}-${item}`} className={checked[index]?"is-complete":""}><input type="checkbox" checked={Boolean(checked[index])} onChange={event=>setChecked(current=>({...current,[index]:event.target.checked}))}/><span>{item}</span><small>{tool.slug.includes("meeting")?`${Math.max(5,Math.floor(Number(options.minutes||45)/Math.max(1,lines.length)))} min`:tool.slug.includes("meal")?days[index%7]:index+1}</small></label>):<p>Fill in the form fields to create a preview.</p>}</div>;
  return <div className="ndx-workspace-grid"><Panel><WorkspaceHeading title={tool.title} badge="Saved locally when exported" /><p className="ndx-description">{tool.description}</p><Controls tool={tool} options={options} setOption={setOption} /><div className="ndx-planner-visual"><div className="ndx-planner-topline"><b>{options.title||options.project||options.meeting||options.destination||tool.title}</b>{tool.slug.includes("weekly")&&<div>{days.map((day,index)=><button type="button" key={day} className={activeDay===index?"is-active":""} onClick={()=>setActiveDay(index)}>{day}</button>)}</div>}</div>{preview}</div><ActionButtons onRun={onRun} onClear={()=>{setChecked({});setActiveDay(0);onClear();}} working={working} label="Export plan" /><OutputRegion error={error} outputPanel={outputPanel} /></Panel><Panel className="ndx-secondary"><WorkspaceHeading step="Step 2" title="Your plan, your browser" /><div className="ndx-info-card"><span>01</span><div><b>Arrange the details</b><small>Use the purpose-built fields above to shape a plan.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Mark progress</b><small>Checklists and habit grids update interactively.</small></div></div><div className="ndx-info-card"><span>03</span><div><b>Export when ready</b><small>Save a local JSON summary to keep a copy.</small></div></div></Panel></div>;
}

function DeviceWorkspace({ tool, options, setOption, onRun, onClear, working, error, outputPanel }) {
  const [size, setSize] = useState({ width: 0, height: 0, screenWidth: 0, screenHeight: 0 });
  const [pointer, setPointer] = useState(null);
  const [touches, setTouches] = useState([]);
  const [gesture, setGesture] = useState("Try a tap or swipe on the pad.");
  const isStorageTool = tool.slug === "localstorage-indexeddb-inspector";

  useEffect(() => {
    const update = () => setSize({ width: window.innerWidth, height: window.innerHeight, screenWidth: window.screen?.width || 0, screenHeight: window.screen?.height || 0 });
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const capabilities = {
    userAgent: navigator.userAgent,
    language: navigator.language,
    online: navigator.onLine,
    devicePixelRatio: window.devicePixelRatio || 1,
    screen: `${size.screenWidth} × ${size.screenHeight}`,
    viewport: `${size.width} × ${size.height}`,
    touch: "ontouchstart" in window,
    pointerEvents: "PointerEvent" in window,
    webAudio: Boolean(window.AudioContext || window.webkitAudioContext),
    mediaRecorder: typeof MediaRecorder !== "undefined",
    offscreenCanvas: typeof OffscreenCanvas !== "undefined",
  };

  const updateStorageOption = (key, value) => {
    if (key === "storageType" && value === "IndexedDB") setOption("action", "Inspect");
    setOption(key, value);
  };
  const runStorageAction = () => {
    if (options.storageType !== "IndexedDB" && options.action === "Clear all") {
      if (typeof window.confirm !== "function" || !window.confirm(`Clear every key in this origin's ${options.storageType || "localStorage"}? This cannot be undone.`)) return;
    }
    onRun();
  };
  const storageLabels = { Inspect: "Inspect storage", "Set value": "Save this key", "Remove key": "Remove this key", "Clear all": "Clear selected storage" };
  const actionLabel = isStorageTool ? options.storageType === "IndexedDB" ? "Inspect IndexedDB" : storageLabels[options.action] || "Inspect storage" : "Save device report";

  return <div className="ndx-workspace-grid">
    <Panel>
      <WorkspaceHeading title={tool.title} badge={isStorageTool ? "Origin-scoped access" : "Device information stays here"} />
      {tool.slug === "touch-gesture-tester" ? <div className="ndx-touch-pad" onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); setTouches([{ x: event.clientX, y: event.clientY }]); setGesture("Pointer started"); }} onPointerMove={event => { if (event.buttons) setTouches(value => [...value.slice(-20), { x: event.clientX, y: event.clientY }]); }} onPointerUp={event => { setGesture(event.pointerType === "touch" ? "Touch or pointer gesture completed." : "Pointer gesture completed."); }}><span>{gesture}</span><svg viewBox="0 0 400 180" aria-hidden="true"><polyline points={touches.map(item => `${item.x % 400},${item.y % 180}`).join(" ")} /></svg></div>
        : tool.slug === "pointer-input-tester" ? <div className="ndx-pointer-pad" onPointerMove={event => setPointer({ x: Math.round(event.nativeEvent.offsetX), y: Math.round(event.nativeEvent.offsetY), type: event.pointerType, pressure: event.pressure, buttons: event.buttons })} onPointerDown={event => setPointer({ x: Math.round(event.nativeEvent.offsetX), y: Math.round(event.nativeEvent.offsetY), type: event.pointerType, pressure: event.pressure, buttons: event.buttons })}><span>Move or press a pointer here</span><b>{pointer ? `${pointer.type} · ${pointer.x}, ${pointer.y} · pressure ${Number(pointer.pressure || 0).toFixed(2)}` : "Waiting for pointer input"}</b></div>
        : isStorageTool ? <div className="ndx-storage-manager"><p className="ndx-description">Inspect or change only this website's selected storage area. IndexedDB database listing is read-only.</p><Controls tool={tool} options={options} setOption={updateStorageOption} disabledKeys={options.storageType === "IndexedDB" ? ["action", "key", "value"] : []} />{options.action === "Clear all" && options.storageType !== "IndexedDB" && <p className="ndx-inline-message is-error" role="note">Clear all removes every key in this origin's selected storage area. You will be asked to confirm before it runs.</p>}<div className="ndx-info-card"><span>⌑</span><div><b>Local-only report</b><small>Storage contents appear here after inspection or an action. No request is sent; avoid sharing reports that contain secrets.</small></div></div></div>
        : <div className="ndx-device-cards">{Object.entries(capabilities).map(([key, value]) => <div key={key}><span>{key.replaceAll(/([A-Z])/g, " $1")}</span><b>{String(value)}</b></div>)}</div>}
      <ActionButtons onRun={isStorageTool ? runStorageAction : onRun} onClear={onClear} working={working} label={actionLabel} />
      <OutputRegion error={error} outputPanel={outputPanel} />
    </Panel>
    <Panel className="ndx-secondary">
      {isStorageTool ? <><WorkspaceHeading step="Local" title="Storage boundaries" /><div className="ndx-info-card"><span>01</span><div><b>Same-origin only</b><small>This page cannot read another website's storage.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Quota estimate</b><small>Where supported, the browser provides an approximate origin-wide usage and quota estimate.</small></div></div><p className="ndx-description">IndexedDB entries are not opened or modified. Use Inspect to list database names and the browser's quota estimate.</p></>
        : <><WorkspaceHeading step="Live" title="This browser right now" /><div className="ndx-device-summary"><b>{size.width} × {size.height}</b><span>CSS pixels in the current viewport</span><b>{(window.devicePixelRatio || 1).toFixed(2)}×</b><span>Device pixel ratio</span></div><p className="ndx-description">These measurements are read locally and are not sent to a server.</p></>}
    </Panel>
  </div>;
}

const CODE_INPUTS = new Set([
  "graphql-playground-client", "webhook-payload-inspector", "sql-table-er-diagrammer", "html-table-generator-editor",
  "ascii-banner-figlet-maker", "markdown-table-of-contents", "scientific-calculator-pro",
  "fancy-unicode-fonts-generator",
]);
const EXTERNAL_REQUEST_TOOLS = new Set([
  "curl-runner-api-tester", "graphql-playground-client", "dns-whois-ssl-lookup",
  "my-public-ip-network-info", "youtube-thumbnail-downloader",
]);
const INPUT_LABELS = {
  "graphql-playground-client": "GraphQL query",
  "webhook-payload-inspector": "Webhook JSON payload",
  "sql-table-er-diagrammer": "SQL CREATE TABLE definitions",
  "html-table-generator-editor": "CSV or JSON rows",
  "ascii-banner-figlet-maker": "Text for the banner",
  "markdown-table-of-contents": "Markdown document",
  "scientific-calculator-pro": "Arithmetic expression",
  "fancy-unicode-fonts-generator": "Text to style",
};
const INPUT_PLACEHOLDERS = {
  "graphql-playground-client": "query Countries { countries { code name } }",
  "webhook-payload-inspector": "{\n  \"type\": \"order.created\",\n  \"created_at\": \"2026-01-01T12:00:00Z\",\n  \"data\": {}\n}",
  "sql-table-er-diagrammer": "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);",
  "html-table-generator-editor": "name,email\nAda,ada@example.test",
  "ascii-banner-figlet-maker": "NISH",
  "markdown-table-of-contents": "# Guide\n\n## Getting started\n\n## Safety",
  "scientific-calculator-pro": "sin(30) + sqrt(16) / 2",
  "fancy-unicode-fonts-generator": "Hello world",
};
function CodeDataWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const takesInput = CODE_INPUTS.has(tool.slug);
  const hasFileInput = ["graphql-playground-client", "webhook-payload-inspector", "sql-table-er-diagrammer", "html-table-generator-editor", "markdown-table-of-contents"].includes(tool.slug);
  const isExternal = EXTERNAL_REQUEST_TOOLS.has(tool.slug);
  const isSecretTool = ["jwt-generator-hs256-rs256", "oauth-pkce-code-generator", "ssh-ed25519-keygen-browser", "wifi-qr-code-printable"].includes(tool.slug);
  return <div className="ndx-workspace-grid">
    <Panel>
      <WorkspaceHeading title={tool.title} badge={isExternal ? "Public network request" : isSecretTool ? "Sensitive values stay in this tab" : "Runs in this browser"} />
      <p className="ndx-description">{tool.description}</p>
      {hasFileInput && <FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />}
      {takesInput && <label className="ndx-document-input"><span>{INPUT_LABELS[tool.slug]}</span><textarea rows={tool.slug === "markdown-table-of-contents" || tool.slug === "sql-table-er-diagrammer" ? 8 : 6} value={input} onChange={event => onInputChange(event.target.value)} placeholder={INPUT_PLACEHOLDERS[tool.slug]} spellCheck="false" autoComplete="off" /></label>}
      <Controls tool={tool} options={options} setOption={setOption} />
      {isExternal && <p className="ndx-safety-note">{getNishDevToolsExternalRequestDisclosure(tool.slug)} Browser CORS rules may block the request.</p>}
      {tool.slug === "browser-terminal-cmd-runner" && <p className="ndx-safety-note">This is a small in-memory command simulator, not a shell. It cannot access your device, operating system, network, or files outside the JSON workspace.</p>}
      {tool.slug === "wifi-qr-code-printable" && <p className="ndx-safety-note">The generated QR code contains your Wi-Fi password. Only print or share the result with people you trust.</p>}
      <ActionButtons onRun={onRun} onClear={onClear} working={working} label={isExternal ? "Run public lookup" : "Create locally"} />
      <OutputRegion error={error} outputPanel={outputPanel} />
    </Panel>
    <Panel className="ndx-secondary">
      <WorkspaceHeading step={isExternal ? "Network" : "Local"} title={isExternal ? "Review before running" : "Your data stays in this tab"} />
      {isExternal ? <><div className="ndx-info-card"><span>01</span><div><b>Review the request fields</b><small>Read the tool-specific note above to see the destination and data sent; the destination may log it.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Responses are untrusted</b><small>Review results as external data; some APIs disable browser access.</small></div></div></> : <><div className="ndx-info-card"><span>01</span><div><b>Process locally</b><small>Text and generated files are handled by this browser tab.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Export only when ready</b><small>Download or copy the result after checking it.</small></div></div></>}
    </Panel>
  </div>;
}

function UserToolTextarea({ tool, input, onInputChange, label, rows = 7, code = false }) {
  const id = `ndx-${tool.slug}-input`;
  return <label className={`ndx-document-input ndx-user-input${code ? " is-code" : ""}`} htmlFor={id}>
    <span>{label || tool.inputLabel || "Text or values"}<small>{input.length.toLocaleString()} characters</small></span>
    <textarea id={id} className={code ? "ndx-user-code-editor" : ""} rows={rows} value={input} onChange={event => onInputChange(event.target.value)} placeholder={tool.placeholder} spellCheck="false" autoComplete="off" />
  </label>;
}

function UserToolFeedback({ error, outputPanel }) {
  return <>
    {error && <p className="nd-inline-message is-error" role="alert">{error}</p>}
    {outputPanel}
  </>;
}

function UserToolMediaPreview({ files = [] }) {
  const mediaKind = file => {
    if (!file) return "";
    if (String(file.type || "").startsWith("video/") || /\.(?:mp4|webm|mov|m4v|ogv)$/i.test(file.name)) return "video";
    if (String(file.type || "").startsWith("audio/") || /\.(?:mp3|wav|ogg|oga|m4a|aac|flac|opus)$/i.test(file.name)) return "audio";
    return "";
  };
  const file = files.find(item => mediaKind(item)) || null;
  const url = useObjectUrl(file);
  return <div className="ndx-user-media-preview">
    <div className="ndx-user-preview-heading"><b>Source preview</b><small>{file?.name || "Choose a supported local clip"}</small></div>
    {!file ? <div className="ndx-user-preview-empty"><span>▶</span><b>Timeline preview</b><small>Drop a video or audio file to play it here before editing.</small></div>
      : !url ? <div className="ndx-user-preview-empty"><small>Preparing a local preview…</small></div>
        : mediaKind(file) === "video" ? <video src={url} controls playsInline preload="metadata" aria-label={`Local preview of ${file.name}`} />
          : <audio src={url} controls preload="metadata" aria-label={`Local preview of ${file.name}`} />}
  </div>;
}

function VideoUserToolWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const fileMissing = Boolean(tool.filesRequired && !files.length);
  return <div className="ndx-workspace-grid ndx-user-workspace ndx-user-video-workspace">
    <Panel>
      <WorkspaceHeading step="Timeline" title="Video & audio editing desk" badge="Local media" />
      <p className="ndx-description">{tool.description}</p>
      <div className="ndx-user-video-layout">
        <div className="ndx-user-video-source">
          <FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />
          <UserToolMediaPreview files={files} />
        </div>
        <div className="ndx-user-video-settings">
          <UserToolTextarea tool={tool} input={input} onInputChange={onInputChange} label={tool.inputLabel || "Captions, timestamps, or media notes"} rows={5} />
          <div className="ndx-user-settings-card"><div className="ndx-user-settings-heading"><b>Clip settings</b><small>Adjust before processing</small></div><Controls tool={tool} options={options} setOption={setOption} /></div>
        </div>
      </div>
      <p className="ndx-safety-note">Selected media is previewed and processed in this browser tab. Nothing is uploaded; keep the original file as a backup.</p>
      <ActionButtons onRun={onRun} onClear={onClear} working={working} label={fileMissing ? "Choose a local file" : "Process media"} disabled={fileMissing} />
      <UserToolFeedback error={error} outputPanel={outputPanel} />
    </Panel>
    <Panel className="ndx-secondary">
      <WorkspaceHeading step="Edit" title="Preview, tune, export" />
      <div className="ndx-info-card"><span>01</span><div><b>Preview the source</b><small>Use the native player to inspect a clip before processing it.</small></div></div>
      <div className="ndx-info-card"><span>02</span><div><b>Keep edits local</b><small>Input and generated media stay in this tab until you choose to download.</small></div></div>
      <p className="ndx-description">{tool.notes}</p>
    </Panel>
  </div>;
}

function UserToolImagePreview({ files = [] }) {
  const file = files.find(item => String(item.type || "").startsWith("image/") || /\.(?:png|jpe?g|webp|gif|avif|bmp|svg)$/i.test(item.name)) || null;
  const url = useObjectUrl(file);
  return <div className="ndx-user-design-stage">
    {url ? <><img src={url} alt={`Local visual input ${file.name}`} /><small>{file.name} · local preview</small></>
      : <div className="ndx-user-preview-empty"><span>◈</span><b>Visual canvas</b><small>Drop an image or run the tool to preview a generated design.</small></div>}
  </div>;
}

function DesignUserToolWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const fileMissing = Boolean(tool.filesRequired && !files.length);
  return <div className="ndx-workspace-grid ndx-user-workspace ndx-user-design-workspace">
    <Panel>
      <WorkspaceHeading step="Canvas" title="Media & visual asset studio" badge="Browser canvas" />
      <p className="ndx-description">{tool.description}</p>
      <div className="ndx-user-design-layout">
        <div className="ndx-user-design-inputs">
          <FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />
          <UserToolTextarea tool={tool} input={input} onInputChange={onInputChange} label={tool.inputLabel || "Design source or values"} rows={6} />
        </div>
        <div className="ndx-user-design-controls"><UserToolImagePreview files={files} /><div className="ndx-user-settings-card"><div className="ndx-user-settings-heading"><b>Visual settings</b><small>Controls for this tool</small></div><Controls tool={tool} options={options} setOption={setOption} /></div></div>
      </div>
      <p className="ndx-safety-note">Local preview only. Input assets are never uploaded or overwritten; the output is a separate downloadable copy.</p>
      <ActionButtons onRun={onRun} onClear={onClear} working={working} label={fileMissing ? "Choose a local file" : "Create visual result"} disabled={fileMissing} />
      <UserToolFeedback error={error} outputPanel={outputPanel} />
    </Panel>
    <Panel className="ndx-secondary">
      <WorkspaceHeading step="Design" title="Review the asset" />
      <div className="ndx-info-card"><span>01</span><div><b>Use a local source</b><small>Drop artwork or load the generated sample to populate the canvas.</small></div></div>
      <div className="ndx-info-card"><span>02</span><div><b>Adjust and compare</b><small>Tool-specific controls are grouped beside the visual preview.</small></div></div>
      <p className="ndx-description">{tool.notes}</p>
    </Panel>
  </div>;
}

function EverydayUserToolWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const lines = input ? input.split(/\r\n|\n|\r/).length : 0;
  const words = input.trim() ? input.trim().split(/\s+/).length : 0;
  const fileMissing = Boolean(tool.filesRequired && !files.length);
  return <div className="ndx-workspace-grid ndx-user-workspace ndx-user-everyday-workspace">
    <Panel>
      <WorkspaceHeading step="Quick input" title="Everyday calculator & text workbench" badge="Fast local result" />
      <p className="ndx-description">{tool.description}</p>
      <div className="ndx-user-everyday-layout">
        <div className="ndx-user-everyday-editor">
          <UserToolTextarea tool={tool} input={input} onInputChange={onInputChange} label={tool.inputLabel || "Text, numbers, or values"} rows={8} />
          <div className="ndx-user-input-metrics" aria-label="Input size"><span><b>{input.length}</b><small>characters</small></span><span><b>{words}</b><small>words</small></span><span><b>{lines}</b><small>lines</small></span></div>
          <FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />
        </div>
        <div className="ndx-user-settings-card ndx-user-everyday-settings"><div className="ndx-user-settings-heading"><b>Options</b><small>Choose the calculation or text action</small></div><Controls tool={tool} options={options} setOption={setOption} /></div>
      </div>
      <ActionButtons onRun={onRun} onClear={onClear} working={working} label={fileMissing ? "Choose a local file" : "Calculate / transform"} disabled={fileMissing} />
      <UserToolFeedback error={error} outputPanel={outputPanel} />
    </Panel>
    <Panel className="ndx-secondary">
      <WorkspaceHeading step="Result" title="Check your assumptions" />
      <div className="ndx-info-card"><span>01</span><div><b>Adjust live inputs</b><small>Enter a value or sample, then tune the controls for this tool.</small></div></div>
      <div className="ndx-info-card"><span>02</span><div><b>Review before using</b><small>Calculated results are estimates and text changes should be checked before export.</small></div></div>
      <p className="ndx-description">{tool.notes}</p>
    </Panel>
  </div>;
}

function DeveloperUserToolWorkspace(props) {
  const { tool, input, onInputChange, files, inputRef, acceptFiles, removeFile, moveFile, options, setOption, onRun, onClear, working, error, outputPanel } = props;
  const isDnsTool = tool.userToolProcessor === "url-dns-inspector";
  const sendsDnsRequest = isDnsTool && String(options.lookup || "Inspect URL only").startsWith("Query public DNS");
  const external = sendsDnsRequest ? "Public DNS request" : isDnsTool ? "Local unless public DNS is selected" : "Sandboxed developer tool";
  const fileMissing = Boolean(tool.filesRequired && !files.length);
  return <div className="ndx-workspace-grid ndx-user-workspace ndx-user-developer-workspace">
    <Panel>
      <WorkspaceHeading step="Source" title="Developer & coding lab" badge={external} />
      <p className="ndx-description">{tool.description}</p>
      <div className="ndx-user-developer-layout">
        <div className="ndx-user-developer-editor">
          <div className="ndx-user-editor-bar"><span>{tool.userToolProcessor}</span><small>{input.length.toLocaleString()} chars</small></div>
          <UserToolTextarea tool={tool} input={input} onInputChange={onInputChange} label={tool.inputLabel || "Code, JSON, query, or data"} rows={13} code={!isDnsTool} />
          <FileDropzone files={files} accept={tool.accept} multiple={tool.multiple} inputRef={inputRef} onAccept={acceptFiles} onRemove={removeFile} onMove={moveFile} />
        </div>
        <div className="ndx-user-settings-card"><div className="ndx-user-settings-heading"><b>Run configuration</b><small>Arguments and format options</small></div><Controls tool={tool} options={options} setOption={setOption} /></div>
      </div>
      {isDnsTool && <p className="ndx-safety-note">“Inspect URL only” stays in this tab. If you select a public DNS lookup and run it, only the hostname and record type are sent directly to Cloudflare DNS-over-HTTPS; the URL path, query, fragment, and credentials are not sent. Cloudflare receives your browser's network address, and DNS answers are untrusted external data.</p>}
      {tool.userToolProcessor === "browser-terminal-cmd-runner" && <p className="ndx-safety-note">This is an in-memory command simulator, not a shell. It cannot access your device, operating system, network, or files outside the selected virtual workspace.</p>}
      <ActionButtons onRun={onRun} onClear={onClear} working={working} label={fileMissing ? "Choose a local file" : sendsDnsRequest ? "Run public DNS lookup" : "Run / transform"} disabled={fileMissing} />
      <UserToolFeedback error={error} outputPanel={outputPanel} />
    </Panel>
    <Panel className="ndx-secondary">
      <WorkspaceHeading step="Workspace" title={sendsDnsRequest ? "Review external data" : "Inspect & verify"} />
      {sendsDnsRequest ? <><div className="ndx-info-card"><span>01</span><div><b>Minimal public request</b><small>Only the hostname and record type go directly to Cloudflare DNS-over-HTTPS; response records remain untrusted.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>No credential forwarding</b><small>URL paths, queries, fragments, and credentials are never included.</small></div></div></> : <><div className="ndx-info-card"><span>01</span><div><b>Review the source</b><small>Use the editor or drop local project files to inspect structured input.</small></div></div><div className="ndx-info-card"><span>02</span><div><b>Keep code bounded</b><small>Execution and network access are limited by each tool's documented sandbox.</small></div></div></>}
      <p className="ndx-description">{tool.notes}</p>
    </Panel>
  </div>;
}

function UserToolWorkspace(props) {
  switch (props.tool?.userToolGroup) {
    case "video": return <VideoUserToolWorkspace {...props} />;
    case "design": return <DesignUserToolWorkspace {...props} />;
    case "everyday": return <EverydayUserToolWorkspace {...props} />;
    case "developer": return <DeveloperUserToolWorkspace {...props} />;
    default: return null;
  }
}

export default function NishDevToolsExpandedWorkspace(props) {
  if (props.tool?.userToolGroup) return <UserToolWorkspace {...props} />;
  switch (props.tool?.workspace) {
    case "code": case "text": return <CodeDataWorkspace {...props} />;
    case "image": return <ImageWorkspace {...props} />;
    case "design": return <DesignWorkspace {...props} />;
    case "document": return <DocumentWorkspace {...props} />;
    case "media": return <MediaWorkspace {...props} />;
    case "calculator": return <CalculatorWorkspace {...props} />;
    case "security": return <SecurityWorkspace {...props} />;
    case "game": return <GameWorkspace {...props} />;
    case "planner": return <PlannerWorkspace {...props} />;
    case "device": return <DeviceWorkspace {...props} />;
    default: return null;
  }
}
