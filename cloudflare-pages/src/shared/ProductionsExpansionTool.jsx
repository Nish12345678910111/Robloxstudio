import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HOME_PRODUCTIONS_PATH } from "./productionsRegistry.ts";
import { PRODUCTIONS_MORE_HUB_PATH, getProductionsMoreSeo, getProductionsMoreToolByPath } from "./productionsExpansionCatalog.js";
import { usePageMeta } from "./usePageMeta.js";
import "./production-workspaces.css";
import "./productions-expansion.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const MAX_LOCAL_FILE_BYTES = 50 * 1024 * 1024;
const MAX_PDF_WORKSPACE_BYTES = 100 * 1024 * 1024;
const encoder = new TextEncoder();

function useLocalDownload() {
  const urls = useRef(new Set());
  const timers = useRef(new Set());
  const download = useCallback((blob, filename) => {
    const safeName = String(filename || "download.bin").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 120) || "download.bin";
    const url = URL.createObjectURL(blob);
    urls.current.add(url);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = safeName;
    anchor.rel = "noopener noreferrer";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    const timer = window.setTimeout(() => {
      URL.revokeObjectURL(url);
      urls.current.delete(url);
      timers.current.delete(timer);
    }, 1200);
    timers.current.add(timer);
  }, []);
  useEffect(() => () => {
    for (const timer of timers.current) window.clearTimeout(timer);
    for (const url of urls.current) URL.revokeObjectURL(url);
    timers.current.clear();
    urls.current.clear();
  }, []);
  return download;
}

function Card({ title, eyebrow, children, className = "" }) {
  return <section className={`expansion-card${className ? ` ${className}` : ""}`}>
    <div className="expansion-card-heading"><div>{eyebrow && <span>{eyebrow}</span>}<h2>{title}</h2></div></div>
    {children}
  </section>;
}

function Field({ label, note, wide = false, children }) {
  return <label className={`expansion-field${wide ? " is-wide" : ""}`}><span>{label}</span>{children}{note && <small>{note}</small>}</label>;
}

function Notice({ children, kind = "error" }) {
  if (!children) return null;
  return <p className={`expansion-notice is-${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</p>;
}

function Button({ children, variant = "primary", ...props }) {
  return <button className={`production-button${variant === "secondary" ? " production-button-secondary" : ""}`} type="button" {...props}>{children}</button>;
}

function ActionRow({ children }) {
  return <div className="expansion-actions">{children}</div>;
}

function FileInput({ label, accept, multiple = false, onChange, note }) {
  return <Field label={label} note={note}><input type="file" accept={accept} multiple={multiple} onChange={onChange} /></Field>;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

function fileLooksLike(file, extension) {
  return Boolean(file && (file.type === "application/pdf" || file.name.toLowerCase().endsWith(extension)));
}

function makeLocalId() {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}

function PdfToolsApp() {
  const download = useLocalDownload();
  const [files, setFiles] = useState([]);
  const [selectedId, setSelectedId] = useState("");
  const [selectedPagePosition, setSelectedPagePosition] = useState(0);
  const [pageRange, setPageRange] = useState("1-3");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selected = files.find(item => item.id === selectedId) || files[0] || null;

  async function addFiles(event) {
    const input = event.currentTarget;
    const chosen = [...(input.files || [])];
    input.value = "";
    setError(""); setNotice("");
    if (!chosen.length) return;
    if (files.length + chosen.length > 12) { setError("Choose no more than 12 PDF files at a time."); return; }
    if (chosen.some(file => !fileLooksLike(file, ".pdf"))) { setError("Choose PDF files only."); return; }
    if (chosen.some(file => file.size > MAX_LOCAL_FILE_BYTES)) { setError("Each PDF must be 50 MB or smaller for local processing."); return; }
    if ([...files.map(item => item.file.size), ...chosen.map(file => file.size)].reduce((total, size) => total + size, 0) > MAX_PDF_WORKSPACE_BYTES) { setError("The total PDF workspace limit is 100 MB. Remove a file or choose smaller PDFs."); return; }
    setBusy(true);
    try {
      const { PDFDocument } = await import("pdf-lib");
      const inspected = [];
      for (const file of chosen) {
        const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
        const pages = pdf.getPageCount();
        if (pages > 5000) throw new Error("This PDF contains more than the 5,000-page local workspace limit.");
        inspected.push({ id: makeLocalId(), file, pages, pageOrder: Array.from({ length: pages }, (_, index) => index) });
      }
      if ([...files, ...inspected].reduce((total, item) => total + item.pages, 0) > 10_000) throw new Error("The combined PDF workspace is limited to 10,000 pages.");
      setFiles(current => [...current, ...inspected]);
      setSelectedId(current => current || inspected[0]?.id || "");
      if (!selectedId) setSelectedPagePosition(0);
      setNotice(`${inspected.length} PDF${inspected.length === 1 ? "" : "s"} ready. Files remain in this tab.`);
    } catch (caught) {
      setError(caught instanceof Error && /5,000-page|10,000 pages/.test(caught.message) ? caught.message : "A PDF could not be opened. Check that it is a valid, unencrypted PDF and try again.");
    } finally { setBusy(false); }
  }

  function moveFile(index, direction) {
    setFiles(current => {
      const next = [...current];
      const target = index + direction;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function moveSelectedPage(direction) {
    if (!selected || selectedPagePosition < 0 || selectedPagePosition >= selected.pageOrder.length) return;
    const target = selectedPagePosition + direction;
    if (target < 0 || target >= selected.pageOrder.length) return;
    setFiles(current => current.map(item => {
      if (item.id !== selected.id) return item;
      const pageOrder = [...item.pageOrder];
      [pageOrder[selectedPagePosition], pageOrder[target]] = [pageOrder[target], pageOrder[selectedPagePosition]];
      return { ...item, pageOrder };
    }));
    setSelectedPagePosition(target);
  }

  function removeSelectedPage() {
    if (!selected || selectedPagePosition < 0 || selectedPagePosition >= selected.pageOrder.length) return;
    setFiles(current => current.map(item => item.id === selected.id ? { ...item, pageOrder: item.pageOrder.filter((_, index) => index !== selectedPagePosition) } : item));
    setSelectedPagePosition(position => Math.max(0, Math.min(position, (selected?.pageOrder.length || 1) - 2)));
    setError(""); setNotice("Removed one page from the selected PDF's merge and export order.");
  }

  function removeFile(id) {
    setFiles(current => current.filter(item => item.id !== id));
    setSelectedId(current => current === id ? (files.find(item => item.id !== id)?.id || "") : current);
    setError(""); setNotice("Removed the selected PDF from this local workspace.");
  }

  async function mergePdfs() {
    if (files.length < 2) { setError("Add at least two PDFs to merge."); return; }
    if (!files.some(item => item.pageOrder.length)) { setError("Keep at least one page in the workspace before merging."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const { PDFDocument } = await import("pdf-lib");
      const merged = await PDFDocument.create();
      for (const item of files) {
        if (!item.pageOrder.length) continue;
        const source = await PDFDocument.load(await item.file.arrayBuffer(), { updateMetadata: false });
        const copied = await merged.copyPages(source, item.pageOrder);
        for (const page of copied) merged.addPage(page);
      }
      const bytes = await merged.save();
      download(new Blob([bytes], { type: "application/pdf" }), "merged-local.pdf");
      setNotice("Merged PDF downloaded. The original files were not changed.");
    } catch { setError("The PDF merge failed. The files may be encrypted, damaged, or unsupported."); }
    finally { setBusy(false); }
  }

  function parsePageSelection(value, total) {
    const pages = [];
    const parts = value.split(",").map(part => part.trim()).filter(Boolean);
    if (!parts.length) throw new Error("Enter page numbers or ranges, for example 1-3,5.");
    for (const part of parts) {
      const match = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!match) throw new Error("Use page numbers and ranges such as 1-3,5.");
      const start = Number(match[1]); const end = Number(match[2] || match[1]);
      if (start < 1 || end < start || end > total) throw new Error(`Pages must be between 1 and ${total}.`);
      for (let page = start; page <= end; page += 1) pages.push(page - 1);
    }
    if (pages.length > 5000) throw new Error("Select no more than 5,000 pages at once.");
    return [...new Set(pages)];
  }

  async function splitPdf() {
    if (!selected) { setError("Add a PDF to split first."); return; }
    if (!selected.pageOrder.length) { setError("No pages remain in the selected PDF. Add another PDF or choose a different file."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const { PDFDocument } = await import("pdf-lib");
      const source = await PDFDocument.load(await selected.file.arrayBuffer(), { updateMetadata: false });
      const positions = parsePageSelection(pageRange, selected.pageOrder.length);
      const pageIndices = positions.map(position => selected.pageOrder[position]);
      const output = await PDFDocument.create();
      const pages = await output.copyPages(source, pageIndices);
      for (const page of pages) output.addPage(page);
      const bytes = await output.save();
      download(new Blob([bytes], { type: "application/pdf" }), `${selected.file.name.replace(/\.pdf$/i, "")}-pages.pdf`);
      setNotice(`Extracted ${pages.length} page${pages.length === 1 ? "" : "s"} to a new PDF.`);
    } catch (caught) { setError(caught instanceof Error && /Enter page|Use page|Pages must|Select no more/.test(caught.message) ? caught.message : "The split failed. Check the page range and confirm the PDF is not encrypted."); }
    finally { setBusy(false); }
  }

  return <div className="expansion-tool-grid">
    <Card title="Choose and arrange PDFs" eyebrow="LOCAL FILES">
      <FileInput label="Add PDF files" accept="application/pdf,.pdf" multiple onChange={addFiles} note="Up to 12 files · 50 MB each · 100 MB total · processed only in this tab" />
      {files.length > 0 ? <ol className="pdf-file-list">{files.map((item, index) => <li key={item.id} className={item.id === selected?.id ? "is-selected" : ""}>
        <button className="pdf-file-name" type="button" onClick={() => { setSelectedId(item.id); setSelectedPagePosition(0); }} aria-pressed={item.id === selected?.id}><b>{index + 1}. {item.file.name}</b><small>{item.pageOrder.length}/{item.pages} pages included · {formatBytes(item.file.size)}</small></button>
        <span className="pdf-file-actions"><button type="button" aria-label={`Move ${item.file.name} up`} disabled={index === 0} onClick={() => moveFile(index, -1)}>↑</button><button type="button" aria-label={`Move ${item.file.name} down`} disabled={index === files.length - 1} onClick={() => moveFile(index, 1)}>↓</button><button type="button" aria-label={`Remove ${item.file.name}`} onClick={() => removeFile(item.id)}>×</button></span>
      </li>)}</ol> : <div className="expansion-empty">Add a PDF to see its page count and merge or extract pages.</div>}
      {selected && <div className="pdf-page-editor"><b>Included pages for {selected.file.name}</b><p>Reorder or remove individual pages before merging. Page numbers refer to the current included order.</p><div className="pdf-page-controls"><label className="expansion-field"><span>Page to edit</span><select value={Math.min(selectedPagePosition, Math.max(0, selected.pageOrder.length - 1))} onChange={event => setSelectedPagePosition(Number(event.target.value))} disabled={!selected.pageOrder.length}>{selected.pageOrder.map((pageIndex, position) => <option key={`${position}-${pageIndex}`} value={position}>Page {position + 1} · original page {pageIndex + 1}</option>)}</select></label><Button variant="secondary" disabled={selectedPagePosition <= 0 || !selected.pageOrder.length} onClick={() => moveSelectedPage(-1)}>Move page up</Button><Button variant="secondary" disabled={selectedPagePosition >= selected.pageOrder.length - 1 || !selected.pageOrder.length} onClick={() => moveSelectedPage(1)}>Move page down</Button><Button variant="secondary" disabled={!selected.pageOrder.length} onClick={removeSelectedPage}>Delete page</Button></div><small>{selected.pageOrder.length} of {selected.pages} original pages included.</small></div>}
      <ActionRow><Button onClick={mergePdfs} disabled={busy || files.length < 2}>{busy ? "Processing…" : "Merge in this order"}</Button></ActionRow>
    </Card>
    <Card title="Extract a page range" eyebrow="SPLIT PDF">
      <Field label="PDF to split"><select value={selected?.id || ""} onChange={event => { setSelectedId(event.target.value); setSelectedPagePosition(0); }} disabled={!files.length}>{files.map(item => <option key={item.id} value={item.id}>{item.file.name} · {item.pageOrder.length} included pages</option>)}</select></Field>
      <Field label="Pages to include" note="Ranges use the current page order, e.g. 1-3,5. Reordered and deleted pages are respected."><input type="text" value={pageRange} onChange={event => setPageRange(event.target.value)} placeholder="1-3,5" inputMode="text" /></Field>
      <ActionRow><Button onClick={splitPdf} disabled={busy || !selected}>{busy ? "Processing…" : "Export selected pages"}</Button></ActionRow>
      <p className="expansion-small-note">Reorder whole files with the arrows and reorder or delete pages in the selected PDF. Extraction follows the selected current page order.</p>
    </Card>
    <Notice>{error}</Notice><Notice kind="success">{notice}</Notice>
  </div>;
}

function loadImageBitmap(file) {
  if (!file) return Promise.reject(new Error("Choose an image first."));
  if (file.size > MAX_LOCAL_FILE_BYTES) return Promise.reject(new Error("Choose an image under 50 MB."));
  if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) return Promise.reject(new Error("Choose a raster image such as PNG, JPEG, or WebP. SVG files are not loaded to avoid external SVG resources."));
  if (file.type && !file.type.startsWith("image/")) return Promise.reject(new Error("Choose a valid image file."));
  if (typeof createImageBitmap !== "function") return Promise.reject(new Error("This browser does not support local image decoding for canvas export."));
  return createImageBitmap(file);
}

function canvasToPng(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("The browser could not export this canvas.")), "image/png"));
}

function WatermarkStudioApp() {
  const download = useLocalDownload();
  const [sourceFile, setSourceFile] = useState(null);
  const [logoFile, setLogoFile] = useState(null);
  const [text, setText] = useState("Your watermark");
  const [color, setColor] = useState("#ffffff");
  const [opacity, setOpacity] = useState(35);
  const [rotation, setRotation] = useState(-25);
  const [tiled, setTiled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function exportImage() {
    if (!sourceFile) { setError("Choose a source image before exporting."); return; }
    if (!text.trim() && !logoFile) { setError("Enter watermark text or choose a logo image."); return; }
    setBusy(true); setError(""); setNotice("");
    let source; let logo;
    try {
      source = await loadImageBitmap(sourceFile);
      if (source.width > 8192 || source.height > 8192 || source.width * source.height > 40_000_000) throw new Error("Source images must be no larger than 8,192 pixels per side or 40 megapixels.");
      if (logoFile) logo = await loadImageBitmap(logoFile);
      const canvas = document.createElement("canvas");
      canvas.width = source.width; canvas.height = source.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas rendering is unavailable in this browser.");
      context.drawImage(source, 0, 0);
      const logoWidth = logo ? Math.min(logo.width, Math.max(40, canvas.width * 0.22)) : 0;
      const logoHeight = logo ? logo.height * logoWidth / logo.width : 0;
      const fontSize = Math.max(20, Math.min(80, canvas.width * 0.055));
      context.save();
      context.globalAlpha = opacity / 100;
      context.fillStyle = color;
      context.strokeStyle = color;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.font = `700 ${fontSize}px system-ui, sans-serif`;
      const textWidth = text.trim() ? Math.min(canvas.width * 0.86, context.measureText(text.trim()).width) : 0;
      const markWidth = Math.max(logoWidth, textWidth, 100);
      const markHeight = logoHeight + (logo && text.trim() ? fontSize * 1.5 : 0) + (text.trim() ? fontSize : 0);
      const points = [];
      if (tiled) {
        const stepX = Math.max(markWidth * 1.55, canvas.width * 0.28);
        const stepY = Math.max(markHeight * 2.3, canvas.height * 0.22);
        for (let y = -stepY; y < canvas.height + stepY; y += stepY) for (let x = -stepX; x < canvas.width + stepX; x += stepX) points.push([x, y]);
        if (points.length > 500) throw new Error("This image would require too many repeated watermarks. Use a smaller source or turn off tiling.");
      } else points.push([canvas.width / 2, canvas.height / 2]);
      for (const [x, y] of points) {
        context.save(); context.translate(x, y); context.rotate(rotation * Math.PI / 180);
        let yOffset = -markHeight / 2;
        if (logo) { context.drawImage(logo, -logoWidth / 2, yOffset, logoWidth, logoHeight); yOffset += logoHeight + (text.trim() ? fontSize * 1.4 : 0); }
        if (text.trim()) {
          context.shadowColor = "rgba(0,0,0,.35)"; context.shadowBlur = Math.max(2, fontSize * 0.08);
          context.fillText(text.trim().slice(0, 160), 0, yOffset + fontSize / 2, canvas.width * 0.86);
        }
        context.restore();
      }
      context.restore();
      const blob = await canvasToPng(canvas);
      download(blob, `${sourceFile.name.replace(/\.[^.]+$/, "") || "watermarked-image"}.png`);
      setNotice("Watermarked PNG downloaded. Both source images stayed on this device.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The image could not be processed. Try another local file."); }
    finally { source?.close?.(); logo?.close?.(); setBusy(false); }
  }

  return <div className="expansion-tool-grid">
    <Card title="Image and watermark" eyebrow="CANVAS EXPORT">
      <FileInput label="Source image" accept="image/*" onChange={event => { setSourceFile(event.currentTarget.files?.[0] || null); setError(""); }} note="PNG export keeps the original dimensions." />
      <FileInput label="Logo or watermark image (optional)" accept="image/*" onChange={event => { setLogoFile(event.currentTarget.files?.[0] || null); setError(""); }} />
      <Field label="Watermark text"><input type="text" maxLength={160} value={text} onChange={event => setText(event.target.value)} placeholder="Text to overlay" /></Field>
      <div className="expansion-fields-two">
        <Field label={`Opacity · ${opacity}%`}><input type="range" min="5" max="100" value={opacity} onChange={event => setOpacity(Number(event.target.value))} /></Field>
        <Field label={`Rotation · ${rotation}°`}><input type="range" min="-180" max="180" value={rotation} onChange={event => setRotation(Number(event.target.value))} /></Field>
        <Field label="Text color"><input type="color" value={color} onChange={event => setColor(event.target.value)} /></Field>
        <label className="expansion-toggle"><input type="checkbox" checked={tiled} onChange={event => setTiled(event.target.checked)} /><span>Tile across the image</span></label>
      </div>
      <ActionRow><Button onClick={exportImage} disabled={busy}>{busy ? "Rendering locally…" : "Export watermarked PNG"}</Button></ActionRow>
    </Card>
    <Card title="Local processing" eyebrow="PRIVACY"><div className="expansion-info-box"><b>Nothing leaves this tab.</b><p>The selected image and optional logo are decoded into browser memory and drawn to a canvas. Export creates a PNG download on your device.</p></div></Card>
    <Notice>{error}</Notice><Notice kind="success">{notice}</Notice>
  </div>;
}

function centeredImageBytes(bitmap, size) {
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas rendering is unavailable in this browser.");
  const scale = Math.max(size / bitmap.width, size / bitmap.height);
  const width = bitmap.width * scale; const height = bitmap.height * scale;
  context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
  return canvasToPng(canvas).then(async blob => new Uint8Array(await blob.arrayBuffer()));
}

function createIco(images) {
  const count = images.length;
  const headerBytes = 6 + count * 16;
  const totalBytes = headerBytes + images.reduce((sum, item) => sum + item.bytes.length, 0);
  const ico = new Uint8Array(totalBytes);
  const view = new DataView(ico.buffer);
  view.setUint16(0, 0, true); view.setUint16(2, 1, true); view.setUint16(4, count, true);
  let offset = headerBytes;
  images.forEach((item, index) => {
    const entry = 6 + index * 16;
    ico[entry] = item.size === 256 ? 0 : item.size;
    ico[entry + 1] = item.size === 256 ? 0 : item.size;
    ico[entry + 2] = 0; ico[entry + 3] = 0;
    view.setUint16(entry + 4, 1, true); view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, item.bytes.length, true); view.setUint32(entry + 12, offset, true);
    ico.set(item.bytes, offset); offset += item.bytes.length;
  });
  return ico;
}

function FaviconPackApp() {
  const download = useLocalDownload();
  const [imageFile, setImageFile] = useState(null);
  const [siteName, setSiteName] = useState("My Website");
  const [shortName, setShortName] = useState("My Site");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function buildPack() {
    if (!imageFile) { setError("Choose an image first."); return; }
    if (!siteName.trim() || !shortName.trim()) { setError("Enter both a site name and a short name."); return; }
    setBusy(true); setError(""); setNotice("");
    let bitmap;
    try {
      bitmap = await loadImageBitmap(imageFile);
      const sizes = [16, 32, 180, 192, 512];
      const images = await Promise.all(sizes.map(async size => ({ size, bytes: await centeredImageBytes(bitmap, size) })));
      const ico = createIco(images.filter(item => item.size === 16 || item.size === 32));
      const { zipSync } = await import("fflate");
      const manifest = {
        name: siteName.trim().slice(0, 80),
        short_name: shortName.trim().slice(0, 32),
        start_url: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#111827",
        icons: [192, 512].map(size => ({ src: `android-chrome-${size}x${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose: "any maskable" })),
      };
      const files = {
        "favicon.ico": ico,
        "favicon-16x16.png": images.find(item => item.size === 16).bytes,
        "favicon-32x32.png": images.find(item => item.size === 32).bytes,
        "apple-touch-icon.png": images.find(item => item.size === 180).bytes,
        "android-chrome-192x192.png": images.find(item => item.size === 192).bytes,
        "android-chrome-512x512.png": images.find(item => item.size === 512).bytes,
        "site.webmanifest": encoder.encode(JSON.stringify(manifest, null, 2)),
      };
      const zip = zipSync(files, { level: 6 });
      download(new Blob([zip], { type: "application/zip" }), `${siteName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "favicon"}-icon-pack.zip`);
      setNotice("Icon pack ZIP downloaded with PNG sizes, ICO, and site.webmanifest.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The icon pack could not be created."); }
    finally { bitmap?.close?.(); setBusy(false); }
  }

  return <div className="expansion-tool-grid">
    <Card title="Build a complete icon pack" eyebrow="LOCAL IMAGE + ZIP">
      <FileInput label="Logo or source image" accept="image/*" onChange={event => { setImageFile(event.currentTarget.files?.[0] || null); setError(""); }} note="The image is center-cropped to square icons in browser memory." />
      <div className="expansion-fields-two"><Field label="Site name"><input type="text" maxLength={80} value={siteName} onChange={event => setSiteName(event.target.value)} /></Field><Field label="Short name"><input type="text" maxLength={32} value={shortName} onChange={event => setShortName(event.target.value)} /></Field></div>
      <div className="expansion-file-list"><b>Included in the ZIP</b><span>favicon.ico · 16×16 · 32×32 · 180×180 · 192×192 · 512×512 · site.webmanifest</span></div>
      <ActionRow><Button onClick={buildPack} disabled={busy}>{busy ? "Creating icons…" : "Build and download ZIP"}</Button></ActionRow>
    </Card>
    <Card title="Icon export stays local" eyebrow="PRIVACY"><div className="expansion-info-box"><b>Resize, ICO, and ZIP are generated in-browser.</b><p>No selected image or site name is uploaded. The generated manifest is a starter file you can edit before publishing.</p></div></Card>
    <Notice>{error}</Notice><Notice kind="success">{notice}</Notice>
  </div>;
}

function readDeviceInfo() {
  if (typeof window === "undefined") return { width: 0, height: 0, screenWidth: 0, screenHeight: 0, dpr: 1, colorDepth: 0, online: false, breakpoint: "unknown" };
  const width = window.innerWidth;
  const breakpoint = width < 600 ? "Mobile" : width < 1024 ? "Tablet" : "Desktop";
  return {
    width,
    height: window.innerHeight,
    visualWidth: Math.round(window.visualViewport?.width || width),
    visualHeight: Math.round(window.visualViewport?.height || window.innerHeight),
    screenWidth: window.screen?.width || 0,
    screenHeight: window.screen?.height || 0,
    availableWidth: window.screen?.availWidth || 0,
    availableHeight: window.screen?.availHeight || 0,
    dpr: window.devicePixelRatio || 1,
    colorDepth: window.screen?.colorDepth || 0,
    pixelDepth: window.screen?.pixelDepth || 0,
    online: typeof navigator !== "undefined" ? navigator.onLine : false,
    breakpoint,
    touchPoints: typeof navigator !== "undefined" ? navigator.maxTouchPoints || 0 : 0,
    concurrency: typeof navigator !== "undefined" ? navigator.hardwareConcurrency || null : null,
    memory: typeof navigator !== "undefined" ? navigator.deviceMemory || null : null,
    colorScheme: window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "Dark" : "Light",
  };
}

function DeviceInfoApp() {
  const [info, setInfo] = useState(readDeviceInfo);
  useEffect(() => {
    const update = () => setInfo(readDeviceInfo());
    window.addEventListener("resize", update);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.visualViewport?.addEventListener("resize", update);
    const colorScheme = window.matchMedia?.("(prefers-color-scheme: dark)");
    colorScheme?.addEventListener?.("change", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.visualViewport?.removeEventListener("resize", update);
      colorScheme?.removeEventListener?.("change", update);
    };
  }, []);
  const capabilities = [
    ["Web Crypto", Boolean(globalThis.crypto?.subtle)],
    ["Canvas export", typeof HTMLCanvasElement !== "undefined" && Boolean(HTMLCanvasElement.prototype.toBlob)],
    ["ImageBitmap", typeof createImageBitmap === "function"],
    ["Screen capture", Boolean(navigator.mediaDevices?.getDisplayMedia)],
    ["MediaRecorder", typeof MediaRecorder !== "undefined"],
    ["Web Audio", typeof AudioContext !== "undefined" || typeof webkitAudioContext !== "undefined"],
    ["Clipboard API", Boolean(navigator.clipboard?.writeText)],
    ["Service Worker", "serviceWorker" in navigator],
  ];
  const metrics = [
    ["Viewport", `${info.width} × ${info.height} CSS px`],
    ["Visual viewport", `${info.visualWidth || info.width} × ${info.visualHeight || info.height} CSS px`],
    ["Screen", `${info.screenWidth} × ${info.screenHeight} px`],
    ["Available screen", `${info.availableWidth} × ${info.availableHeight} px`],
    ["Device pixel ratio", `${info.dpr}×`],
    ["Color depth", `${info.colorDepth} bits`],
    ["Pixel depth", `${info.pixelDepth} bits`],
    ["Responsive breakpoint", info.breakpoint],
    ["Connection state", info.online ? "Online" : "Offline"],
    ["Color scheme", info.colorScheme],
    ["Touch points", String(info.touchPoints)],
    ["Logical CPU cores", info.concurrency ? String(info.concurrency) : "Not reported"],
    ["Device memory", info.memory ? `${info.memory} GB (approx.)` : "Not reported"],
  ];
  return <div className="expansion-tool-grid">
    <Card title="Live display and connection" eyebrow="BROWSER VALUES"><dl className="device-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><p className="expansion-small-note">Resize the window or rotate the device to refresh the viewport and breakpoint values.</p></Card>
    <Card title="Browser API capabilities" eyebrow="AVAILABLE IN THIS TAB"><ul className="capability-list">{capabilities.map(([label, available]) => <li key={label}><span className={available ? "is-supported" : "is-unavailable"} aria-hidden="true">{available ? "✓" : "—"}</span><b>{label}</b><small>{available ? "Available" : "Unavailable"}</small></li>)}</ul></Card>
    <div className="expansion-info-box is-wide"><b>Privacy note</b><p>Values are read from browser APIs in this page and are not transmitted, stored, or used to uniquely identify your device.</p></div>
  </div>;
}

const TYPING_SNIPPETS = Object.freeze({
  JavaScript: "const values = [4, 8, 15, 16, 23, 42];\nconst total = values.reduce((sum, value) => sum + value, 0);\nconsole.log(`The total is ${total}.`);",
  Luau: "local Players = game:GetService(\"Players\")\nlocal function greetPlayer(player)\n    print(`Welcome, {player.Name}!`)\nend\nPlayers.PlayerAdded:Connect(greetPlayer)",
  Python: "def summarize(values):\n    total = sum(values)\n    average = total / len(values) if values else 0\n    return {\"total\": total, \"average\": average}\n\nprint(summarize([4, 8, 15, 16, 23, 42]))",
});

function TypingTestApp() {
  const [duration, setDuration] = useState(30);
  const [language, setLanguage] = useState("JavaScript");
  const [typed, setTyped] = useState("");
  const [phase, setPhase] = useState("idle");
  const [timeLeft, setTimeLeft] = useState(30);
  const [startedAt, setStartedAt] = useState(0);
  const snippet = TYPING_SNIPPETS[language];
  const snippetCharacters = [...snippet];
  const typedCharacters = [...typed];
  const correct = typedCharacters.reduce((count, char, index) => count + (char === snippetCharacters[index] ? 1 : 0), 0);
  const elapsedSeconds = phase === "done" ? duration : phase === "running" ? Math.max(0.1, (Date.now() - startedAt) / 1000) : 0;
  const minutes = Math.max(elapsedSeconds / 60, 1 / 60);
  const wpm = phase === "idle" ? 0 : Math.round(correct / 5 / minutes);
  const cpm = phase === "idle" ? 0 : Math.round(correct / minutes);
  const accuracy = typed.length ? Math.round(correct / typed.length * 100) : 100;

  useEffect(() => {
    if (phase !== "running") return undefined;
    const update = () => {
      const remaining = Math.max(0, duration - (Date.now() - startedAt) / 1000);
      setTimeLeft(Math.ceil(remaining));
      if (remaining <= 0) setPhase("done");
    };
    update();
    const timer = window.setInterval(update, 100);
    return () => window.clearInterval(timer);
  }, [duration, phase, startedAt]);

  function reset(nextDuration = duration, nextLanguage = language) {
    setTyped(""); setPhase("idle"); setStartedAt(0); setDuration(nextDuration); setTimeLeft(nextDuration); setLanguage(nextLanguage);
  }
  function updateTyped(value) {
    if (phase === "done") return;
    if (phase === "idle" && value.length) { setStartedAt(Date.now()); setTimeLeft(duration); setPhase("running"); }
    setTyped(value);
  }

  return <div className="expansion-tool-grid">
    <Card title="Choose your test" eyebrow="15 · 30 · 60 SECONDS">
      <div className="expansion-fields-two"><Field label="Duration"><select value={duration} onChange={event => reset(Number(event.target.value), language)}><option value={15}>15 seconds</option><option value={30}>30 seconds</option><option value={60}>60 seconds</option></select></Field><Field label="Practice language"><select value={language} onChange={event => reset(duration, event.target.value)}>{Object.keys(TYPING_SNIPPETS).map(name => <option key={name}>{name}</option>)}</select></Field></div>
      <div className="typing-snippet"><div><span>{language} snippet</span><span>{snippet.length} characters</span></div><pre>{snippet}</pre></div>
      <Field label="Type the snippet here" note="The timer starts on your first keystroke. Correct characters count toward speed."><textarea className="expansion-mono" rows={5} value={typed} onChange={event => updateTyped(event.target.value)} disabled={phase === "done"} placeholder="Start typing the snippet above…" /></Field>
      <div className="typing-stats"><div><span>TIME LEFT</span><b>{timeLeft}s</b></div><div><span>WPM</span><b>{wpm}</b></div><div><span>CPM</span><b>{cpm}</b></div><div><span>ACCURACY</span><b>{typed.length ? `${accuracy}%` : "—"}</b></div></div>
      <ActionRow><Button variant="secondary" onClick={() => reset()}>{phase === "done" ? "Try again" : "Reset test"}</Button><span className="expansion-small-note">{phase === "done" ? "Test complete." : phase === "running" ? "Clock is running." : "Ready when you are."}</span></ActionRow>
    </Card>
    <div className="expansion-info-box"><b>How scoring works</b><p>WPM is correctly typed characters divided by five per minute. CPM is the number of correctly matched characters per minute. Accuracy compares matching positions with all typed characters.</p></div>
  </div>;
}

function SketchpadApp() {
  const canvasRef = useRef(null);
  const beforeStroke = useRef(null);
  const drawing = useRef(false);
  const past = useRef([]);
  const future = useRef([]);
  const download = useLocalDownload();
  const [tool, setTool] = useState("pen");
  const [color, setColor] = useState("#20243a");
  const [grid, setGrid] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  function pointFromEvent(event) {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height };
  }
  function startDrawing(event) {
    const canvas = canvasRef.current; const context = canvas.getContext("2d");
    if (!context) return;
    event.preventDefault(); canvas.setPointerCapture(event.pointerId); drawing.current = true;
    beforeStroke.current = context.getImageData(0, 0, canvas.width, canvas.height);
    const point = pointFromEvent(event);
    context.beginPath(); context.moveTo(point.x, point.y);
    context.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
    context.globalAlpha = tool === "highlighter" ? 0.28 : 1;
    context.strokeStyle = color;
    context.lineWidth = tool === "eraser" ? 30 : tool === "highlighter" ? 24 : 4;
    context.lineCap = "round"; context.lineJoin = "round";
  }
  function continueDrawing(event) {
    if (!drawing.current) return;
    event.preventDefault();
    const context = canvasRef.current?.getContext("2d");
    if (!context) return;
    const point = pointFromEvent(event);
    context.lineTo(point.x, point.y); context.stroke();
  }
  function finishDrawing() {
    if (!drawing.current) return;
    drawing.current = false;
    const context = canvasRef.current?.getContext("2d");
    if (context) { context.globalCompositeOperation = "source-over"; context.globalAlpha = 1; }
    if (beforeStroke.current) {
      past.current.push(beforeStroke.current);
      if (past.current.length > 40) past.current.shift();
      future.current = [];
      setCanUndo(true); setCanRedo(false);
    }
    beforeStroke.current = null;
  }
  function undo() {
    const context = canvasRef.current?.getContext("2d");
    const previous = past.current.pop();
    if (!context || !previous) return;
    future.current.push(context.getImageData(0, 0, canvasRef.current.width, canvasRef.current.height));
    context.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height); context.putImageData(previous, 0, 0);
    setCanUndo(past.current.length > 0); setCanRedo(true);
  }
  function redo() {
    const context = canvasRef.current?.getContext("2d");
    const next = future.current.pop();
    if (!context || !next) return;
    past.current.push(context.getImageData(0, 0, canvasRef.current.width, canvasRef.current.height));
    context.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height); context.putImageData(next, 0, 0);
    setCanUndo(true); setCanRedo(future.current.length > 0);
  }
  async function exportPng() {
    const source = canvasRef.current;
    const output = document.createElement("canvas"); output.width = source.width; output.height = source.height;
    const context = output.getContext("2d");
    if (!context) { setError("Canvas export is not available in this browser."); return; }
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, output.width, output.height);
    if (grid) {
      context.strokeStyle = "rgba(108,125,154,.15)"; context.lineWidth = 1;
      for (let x = 0; x <= output.width; x += 32) { context.beginPath(); context.moveTo(x, 0); context.lineTo(x, output.height); context.stroke(); }
      for (let y = 0; y <= output.height; y += 32) { context.beginPath(); context.moveTo(0, y); context.lineTo(output.width, y); context.stroke(); }
    }
    context.drawImage(source, 0, 0);
    try { download(await canvasToPng(output), "sketchpad.png"); setNotice("PNG downloaded locally."); setError(""); }
    catch { setError("The drawing could not be exported."); }
  }

  return <div className="expansion-tool-grid">
    <Card title="Draw on the canvas" eyebrow="PEN · HIGHLIGHTER · ERASER" className="is-wide">
      <div className="sketch-toolbar">
        <Field label="Tool"><select value={tool} onChange={event => setTool(event.target.value)}><option value="pen">Pen</option><option value="highlighter">Highlighter</option><option value="eraser">Eraser</option></select></Field>
        <Field label="Ink color"><input type="color" value={color} onChange={event => setColor(event.target.value)} disabled={tool === "eraser"} /></Field>
        <label className="expansion-toggle"><input type="checkbox" checked={grid} onChange={event => setGrid(event.target.checked)} /><span>Show export grid</span></label>
        <Button variant="secondary" onClick={undo} disabled={!canUndo}>Undo</Button><Button variant="secondary" onClick={redo} disabled={!canRedo}>Redo</Button><Button onClick={exportPng}>Export PNG</Button>
      </div>
      <div className={`sketch-canvas-wrap${grid ? " has-grid" : ""}`}><canvas ref={canvasRef} width="1200" height="760" aria-label="Sketching canvas" onPointerDown={startDrawing} onPointerMove={continueDrawing} onPointerUp={finishDrawing} onPointerCancel={finishDrawing} onPointerLeave={finishDrawing} /></div>
      <Notice>{error}</Notice><Notice kind="success">{notice}</Notice>
      <p className="expansion-small-note">Draw with a mouse, touch screen, or stylus. The canvas is not saved automatically.</p>
    </Card>
  </div>;
}

function stopTracks(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) { try { track.stop(); } catch {} }
}

function ScreenRecorderApp() {
  const download = useLocalDownload();
  const recorder = useRef(null);
  const displayStream = useRef(null);
  const microphoneStream = useRef(null);
  const combinedStream = useRef(null);
  const chunks = useRef([]);
  const mounted = useRef(true);
  const [includeMic, setIncludeMic] = useState(false);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function stopCaptureTracks() {
    stopTracks(combinedStream.current); stopTracks(displayStream.current); stopTracks(microphoneStream.current);
    combinedStream.current = null; displayStream.current = null; microphoneStream.current = null;
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const active = recorder.current;
      if (active && active.state !== "inactive") {
        active.ondataavailable = null; active.onstop = null; active.onerror = null;
        try { active.stop(); } catch {}
      }
      stopCaptureTracks();
    };
  }, []);

  async function startRecording() {
    setError(""); setNotice(""); setRecordedBlob(null); setBusy(true);
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") {
      setError("Screen recording is not supported by this browser. Try a current desktop browser over HTTPS."); setBusy(false); return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      if (!mounted.current) { stopTracks(display); return; }
      displayStream.current = display;
      let mic = null;
      if (includeMic) { mic = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      if (!mounted.current) { stopTracks(display); stopTracks(mic); displayStream.current = null; return; }
      microphoneStream.current = mic;
      const tracks = [...display.getTracks(), ...(mic?.getAudioTracks() || [])];
      const combined = new MediaStream(tracks); combinedStream.current = combined;
      const types = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
      const mimeType = types.find(type => MediaRecorder.isTypeSupported?.(type));
      const active = new MediaRecorder(combined, mimeType ? { mimeType } : undefined);
      recorder.current = active; chunks.current = [];
      active.ondataavailable = event => { if (event.data?.size) chunks.current.push(event.data); };
      active.onerror = () => { if (mounted.current) setError("Recording stopped because the browser reported a media error."); };
      active.onstop = () => {
        const blob = new Blob(chunks.current, { type: active.mimeType || "video/webm" });
        stopCaptureTracks();
        if (mounted.current) {
          setRecordedBlob(blob.size ? blob : null); setRecording(false); setBusy(false);
          setNotice(blob.size ? "Recording is ready. Save it locally when you are ready." : "The browser did not produce any recording data.");
        }
      };
      display.getVideoTracks()[0]?.addEventListener("ended", () => { if (active.state !== "inactive") { try { active.stop(); } catch {} } }, { once: true });
      active.start(1000); setRecording(true); setBusy(false);
    } catch (caught) {
      stopCaptureTracks();
      if (!mounted.current) return;
      const name = caught?.name;
      setError(name === "NotAllowedError" ? "Screen or microphone access was cancelled. Allow access in the browser picker and try again." : name === "NotFoundError" ? "No display source was available to record." : "The recording could not start. Check browser permissions and try again.");
      setBusy(false);
    }
  }

  function stopRecording() {
    const active = recorder.current;
    if (active && active.state !== "inactive") { setBusy(true); try { active.stop(); } catch { stopCaptureTracks(); setRecording(false); setBusy(false); setError("The recording could not be stopped cleanly."); } }
  }

  return <div className="expansion-tool-grid">
    <Card title="Capture a screen or window" eyebrow="WEBM · LOCAL RECORDING">
      <label className="expansion-toggle"><input type="checkbox" checked={includeMic} disabled={recording || busy} onChange={event => setIncludeMic(event.target.checked)} /><span>Include microphone audio (optional)</span></label>
      <div className="screen-recorder-state"><span className={`recording-indicator${recording ? " is-live" : ""}`} aria-hidden="true" /><div><b>{recording ? "Recording in progress" : busy ? "Preparing capture…" : "Ready to record"}</b><small>Your browser shows the screen-sharing picker before capture begins.</small></div></div>
      <ActionRow>{recording ? <Button onClick={stopRecording} disabled={busy}>{busy ? "Finishing…" : "Stop recording"}</Button> : <Button onClick={startRecording} disabled={busy}>{busy ? "Requesting permission…" : "Start screen recording"}</Button>}{recordedBlob && <Button variant="secondary" onClick={() => download(recordedBlob, `screen-recording-${new Date().toISOString().replaceAll(":", "-")}.webm`)}>Save WebM</Button>}</ActionRow>
      <Notice>{error}</Notice><Notice kind="success">{notice}</Notice>
      <p className="expansion-small-note">Capture is requested only after your click. If enabled, microphone access is requested separately. Nothing is uploaded.</p>
    </Card>
    <div className="expansion-info-box"><b>Browser support</b><p>Screen capture requires HTTPS and a browser that supports <code>getDisplayMedia</code> and MediaRecorder. Some browsers do not provide system audio in every share mode.</p></div>
  </div>;
}

const CODE_CARD_THEMES = Object.freeze({
  Midnight: { background: "#111827", panel: "#172033", code: "#dbeafe", accent: "#8b9cff", muted: "#94a3b8" },
  Violet: { background: "#171329", panel: "#211b3b", code: "#eee7ff", accent: "#c4a7ff", muted: "#a99cc7" },
  Forest: { background: "#10231f", panel: "#18342c", code: "#e0f5eb", accent: "#75d7b2", muted: "#91bca9" },
  Light: { background: "#edf1f8", panel: "#ffffff", code: "#182236", accent: "#6156c8", muted: "#627089" },
});

function wrapCanvasText(context, text, maxWidth) {
  if (!text) return [""];
  const rows = []; let row = "";
  for (const char of text) {
    const next = row + char;
    if (row && context.measureText(next).width > maxWidth) { rows.push(row); row = char; }
    else row = next;
  }
  rows.push(row);
  return rows;
}

function CodeShotApp() {
  const download = useLocalDownload();
  const [code, setCode] = useState("function greet(name) {\n  return `Hello, ${name}!`;\n}\n\nconsole.log(greet(\"world\"));");
  const [title, setTitle] = useState("A small code sample");
  const [language, setLanguage] = useState("JavaScript");
  const [theme, setTheme] = useState("Midnight");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const palette = CODE_CARD_THEMES[theme];

  async function exportCard() {
    if (!code.trim()) { setError("Enter some code before exporting."); return; }
    if (code.length > 8000) { setError("Keep the code card under 8,000 characters so it fits a readable image."); return; }
    setError(""); setNotice("");
    const canvas = document.createElement("canvas");
    const width = 1200; const padding = 64; const codeSize = 25; const lineHeight = 37; const maxWidth = width - padding * 2 - 48;
    const context = canvas.getContext("2d");
    if (!context) { setError("Canvas export is not available in this browser."); return; }
    context.font = `${codeSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    const rows = code.replace(/\r\n?/g, "\n").split("\n").flatMap(line => wrapCanvasText(context, line, maxWidth));
    if (rows.length > 140) { setError("This code would make an image taller than the safe export limit. Shorten the sample and try again."); return; }
    const codeTop = 178; const height = codeTop + Math.max(rows.length, 1) * lineHeight + 50;
    canvas.width = width; canvas.height = height;
    const draw = canvas.getContext("2d");
    draw.fillStyle = palette.background; draw.fillRect(0, 0, width, height);
    draw.fillStyle = palette.panel; draw.beginPath(); draw.roundRect(34, 32, width - 68, height - 64, 24); draw.fill();
    draw.fillStyle = "#fb7185"; draw.beginPath(); draw.arc(68, 73, 8, 0, Math.PI * 2); draw.fill();
    draw.fillStyle = "#fbbf24"; draw.beginPath(); draw.arc(96, 73, 8, 0, Math.PI * 2); draw.fill();
    draw.fillStyle = "#34d399"; draw.beginPath(); draw.arc(124, 73, 8, 0, Math.PI * 2); draw.fill();
    draw.fillStyle = palette.code; draw.font = "700 20px system-ui, sans-serif"; draw.textBaseline = "middle"; draw.fillText(title.trim().slice(0, 100) || "Code sample", 165, 73, width - 360);
    draw.fillStyle = palette.accent; draw.textAlign = "right"; draw.font = "700 16px system-ui, sans-serif"; draw.fillText(language, width - 64, 73, 220); draw.textAlign = "left";
    draw.strokeStyle = `${palette.muted}55`; draw.beginPath(); draw.moveTo(58, 118); draw.lineTo(width - 58, 118); draw.stroke();
    draw.font = `${codeSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`; draw.textBaseline = "top"; draw.fillStyle = palette.muted;
    rows.forEach((row, index) => { draw.fillText(String(index + 1), 64, codeTop + index * lineHeight, 48); draw.fillStyle = palette.code; draw.fillText(row, 122, codeTop + index * lineHeight, maxWidth); draw.fillStyle = palette.muted; });
    try { download(await canvasToPng(canvas), "code-shot.png"); setNotice("Code card PNG downloaded. Source text was not executed."); }
    catch { setError("The code card could not be exported."); }
  }

  return <div className="expansion-tool-grid">
    <Card title="Design your code card" eyebrow="SAFE TEXT PREVIEW">
      <div className="expansion-fields-two"><Field label="Card title"><input type="text" maxLength={100} value={title} onChange={event => setTitle(event.target.value)} /></Field><Field label="Language label"><input type="text" maxLength={40} value={language} onChange={event => setLanguage(event.target.value)} /></Field><Field label="Theme"><select value={theme} onChange={event => setTheme(event.target.value)}>{Object.keys(CODE_CARD_THEMES).map(item => <option key={item}>{item}</option>)}</select></Field></div>
      <Field label="Code as plain text" note="The text is never executed. Limit: 8,000 characters."><textarea className="expansion-mono" rows={10} maxLength={8000} value={code} onChange={event => setCode(event.target.value)} /></Field>
      <div className="code-shot-preview" style={{ "--code-bg": palette.background, "--code-panel": palette.panel, "--code-text": palette.code, "--code-accent": palette.accent, "--code-muted": palette.muted }}><div className="code-shot-preview-bar"><span /><span /><span /><b>{title || "Code sample"}</b><small>{language}</small></div><pre><code>{code || "Your code preview appears here."}</code></pre></div>
      <ActionRow><Button onClick={exportCard}>Export code card PNG</Button></ActionRow>
      <Notice>{error}</Notice><Notice kind="success">{notice}</Notice>
    </Card>
    <div className="expansion-info-box"><b>Plain text only</b><p>Markup is displayed as text in the preview and drawn into a canvas for export. There is no syntax execution or external code service.</p></div>
  </div>;
}

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function validDateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeHabitData(value) {
  const source = Array.isArray(value) ? value : value?.habits;
  if (!Array.isArray(source)) throw new Error("The backup must contain a habits list.");
  if (source.length > 100) throw new Error("A backup can contain at most 100 habits.");
  const ids = new Set();
  return source.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 100) : "";
    if (!name) return [];
    let id = typeof item.id === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(item.id) ? item.id : makeLocalId();
    if (ids.has(id)) id = makeLocalId();
    ids.add(id);
    const dates = [...new Set((Array.isArray(item.dates) ? item.dates : []).filter(validDateKey))].slice(-2000);
    return [{ id, name, dates }];
  });
}

function loadHabits() {
  try {
    const stored = localStorage.getItem("nish-productions-habits-v1");
    return stored ? normalizeHabitData(JSON.parse(stored)) : [];
  } catch { return []; }
}

function habitStreak(habit, today) {
  const dateSet = new Set(habit.dates);
  const cursor = new Date(`${today}T12:00:00`);
  if (!dateSet.has(today)) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (dateSet.has(localDateKey(cursor))) { streak += 1; cursor.setDate(cursor.getDate() - 1); }
  return streak;
}

function HabitTrackerApp() {
  const download = useLocalDownload();
  const [habits, setHabits] = useState(loadHabits);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [storageWarning, setStorageWarning] = useState("");
  const today = localDateKey();
  useEffect(() => {
    try { localStorage.setItem("nish-productions-habits-v1", JSON.stringify(habits)); setStorageWarning(""); }
    catch { setStorageWarning("Browser storage is unavailable or full. Export a JSON backup before leaving this page."); }
  }, [habits]);

  function addHabit(event) {
    event.preventDefault(); const clean = name.trim().slice(0, 100);
    if (!clean) { setError("Enter a short habit name first."); return; }
    if (habits.length >= 100) { setError("You can track up to 100 habits in this browser."); return; }
    setHabits(current => [...current, { id: makeLocalId(), name: clean, dates: [] }]); setName(""); setError(""); setNotice("Habit added to local browser storage.");
  }
  function toggleToday(id) {
    setHabits(current => current.map(habit => habit.id !== id ? habit : { ...habit, dates: habit.dates.includes(today) ? habit.dates.filter(date => date !== today) : [...habit.dates, today].sort() }));
  }
  async function restoreBackup(event) {
    const input = event.currentTarget; const file = input.files?.[0]; input.value = "";
    if (!file) return;
    if (file.size > 1024 * 1024) { setError("Choose a JSON backup under 1 MB."); return; }
    try {
      const data = JSON.parse(await file.text());
      const restored = normalizeHabitData(data);
      setHabits(restored); setError(""); setNotice(`Restored ${restored.length} habit${restored.length === 1 ? "" : "s"} from this local backup.`);
    } catch (caught) { setError(caught instanceof Error && /backup|100 habits/.test(caught.message) ? caught.message : "That file is not a valid habit JSON backup."); }
  }
  function exportBackup() {
    const json = JSON.stringify({ format: "nish-habits-v1", exportedAt: new Date().toISOString(), habits }, null, 2);
    download(new Blob([json], { type: "application/json" }), "habit-tracker-backup.json");
  }
  const recentDays = Array.from({ length: 7 }, (_, index) => { const date = new Date(); date.setDate(date.getDate() - (6 - index)); return localDateKey(date); });

  return <div className="expansion-tool-grid">
    <Card title="Your offline habits" eyebrow="LOCALSTORAGE ONLY">
      <form className="habit-add-form" onSubmit={addHabit}><label className="expansion-field"><span>New habit</span><input type="text" maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Read for ten minutes" /></label><Button type="submit">Add habit</Button></form>
      {habits.length ? <div className="habit-list">{habits.map(habit => {
        const done = habit.dates.includes(today); const streak = habitStreak(habit, today);
        return <article className="habit-card" key={habit.id}><div className="habit-card-heading"><div><h3>{habit.name}</h3><p>{streak} day{streak === 1 ? "" : "s"} current streak · {habit.dates.length} completions</p></div><label className="habit-done-toggle"><input type="checkbox" checked={done} onChange={() => toggleToday(habit.id)} /><span>{done ? "Done today" : "Mark today"}</span></label></div><div className="habit-week" aria-label="Recent completion history">{recentDays.map(day => <span key={day} className={habit.dates.includes(day) ? "is-complete" : ""} title={`${day}${habit.dates.includes(day) ? " completed" : " not completed"}`}><i />{day.slice(5)}</span>)}</div><button className="habit-remove" type="button" onClick={() => { setHabits(current => current.filter(item => item.id !== habit.id)); setNotice("Habit removed from this browser."); }}>Remove habit</button></article>;
      })}</div> : <div className="expansion-empty">No habits yet. Add one above to start a private daily streak.</div>}
      <Notice>{error}</Notice><Notice kind="success">{notice}</Notice><Notice kind="warning">{storageWarning}</Notice>
    </Card>
    <Card title="JSON backup and restore" eyebrow="MOVE DATA MANUALLY">
      <p className="expansion-small-note">Backups contain habit names and completion dates. Save the JSON file somewhere private; the app does not upload or sync it.</p>
      <ActionRow><Button onClick={exportBackup}>Download JSON backup</Button></ActionRow>
      <FileInput label="Restore from JSON file" accept="application/json,.json" onChange={restoreBackup} note="Restoring replaces the current habit list in this browser." />
    </Card>
  </div>;
}

function validHttpUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function renderInlineMarkdown(source, prefix) {
  const pattern = /(\[[^\]]{1,240}\]\([^)]+\)|\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\*[^*\n]+\*|_[^_\n]+_)/g;
  const pieces = []; let cursor = 0; let match; let key = 0;
  while ((match = pattern.exec(source))) {
    if (match.index > cursor) pieces.push(source.slice(cursor, match.index));
    const token = match[0]; const tokenKey = `${prefix}-${key++}`;
    const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) {
      const href = validHttpUrl(link[2].trim());
      pieces.push(href ? <a key={tokenKey} href={href} target="_blank" rel="noopener noreferrer">{link[1]}</a> : link[1]);
    } else if (token.startsWith("**") || token.startsWith("__")) pieces.push(<strong key={tokenKey}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith("`")) pieces.push(<code key={tokenKey}>{token.slice(1, -1)}</code>);
    else pieces.push(<em key={tokenKey}>{token.slice(1, -1)}</em>);
    cursor = pattern.lastIndex;
  }
  if (cursor < source.length) pieces.push(source.slice(cursor));
  return pieces;
}

function MarkdownPreview({ value }) {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  const blocks = []; let index = 0; let key = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }
    const fence = line.match(/^\s*```/);
    if (fence) {
      const code = []; index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index])) code.push(lines[index++]);
      if (index < lines.length) index += 1;
      blocks.push(<pre key={`md-${key++}`}><code>{code.join("\n")}</code></pre>); continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) { const level = heading[1].length; const content = renderInlineMarkdown(heading[2], `md-${key}`); blocks.push(level === 1 ? <h3 key={`md-${key++}`}>{content}</h3> : level === 2 ? <h4 key={`md-${key++}`}>{content}</h4> : <h5 key={`md-${key++}`}>{content}</h5>); index += 1; continue; }
    if (/^\s*>\s?/.test(line)) { const quote = []; while (index < lines.length && /^\s*>\s?/.test(lines[index])) quote.push(lines[index++].replace(/^\s*>\s?/, "")); blocks.push(<blockquote key={`md-${key++}`}>{quote.map((item, itemIndex) => <span key={itemIndex}>{renderInlineMarkdown(item, `md-${key}-${itemIndex}`)}{itemIndex < quote.length - 1 && <br />}</span>)}</blockquote>); continue; }
    if (/^\s*[-*+]\s+/.test(line)) { const items = []; while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) items.push(lines[index++].replace(/^\s*[-*+]\s+/, "")); blocks.push(<ul key={`md-${key++}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{renderInlineMarkdown(item, `md-${key}-${itemIndex}`)}</li>)}</ul>); continue; }
    if (/^\s*\d+\.\s+/.test(line)) { const items = []; while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) items.push(lines[index++].replace(/^\s*\d+\.\s+/, "")); blocks.push(<ol key={`md-${key++}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{renderInlineMarkdown(item, `md-${key}-${itemIndex}`)}</li>)}</ol>); continue; }
    const paragraph = [line]; index += 1;
    while (index < lines.length && lines[index].trim() && !/^(#{1,3})\s+|^\s*>\s?|^\s*[-*+]\s+|^\s*\d+\.\s+|^\s*```/.test(lines[index])) paragraph.push(lines[index++]);
    blocks.push(<p key={`md-${key++}`}>{paragraph.map((item, itemIndex) => <span key={itemIndex}>{renderInlineMarkdown(item, `md-${key}-${itemIndex}`)}{itemIndex < paragraph.length - 1 && <br />}</span>)}</p>);
  }
  return blocks.length ? blocks : <p className="scratchpad-empty-preview">Markdown preview will appear here.</p>;
}

function normalizeNotes(value) {
  if (!Array.isArray(value)) return null;
  return value.slice(0, 30).flatMap(item => {
    if (!item || typeof item !== "object") return [];
    return [{ id: typeof item.id === "string" && /^[\w-]{1,80}$/.test(item.id) ? item.id : makeLocalId(), title: typeof item.title === "string" ? item.title.slice(0, 100) : "Untitled note", body: typeof item.body === "string" ? item.body.slice(0, 200_000) : "" }];
  });
}

function loadNotes() {
  try { const stored = localStorage.getItem("nish-productions-scratchpad-v1"); const parsed = stored ? normalizeNotes(JSON.parse(stored)) : null; return parsed?.length ? parsed : [{ id: makeLocalId(), title: "Welcome", body: "# Your scratchpad\n\nCreate multiple notes and switch between them. Notes autosave in this browser.\n\n- Markdown preview is rendered safely\n- Use **bold**, `code`, or [an HTTPS link](https://example.com)\n- Download a local TXT or MD copy" }]; }
  catch { return [{ id: makeLocalId(), title: "Untitled note", body: "" }]; }
}

function ScratchpadApp() {
  const download = useLocalDownload();
  const [notes, setNotes] = useState(loadNotes);
  const [activeId, setActiveId] = useState(() => notes[0]?.id || "");
  const [preview, setPreview] = useState(true);
  const [storageError, setStorageError] = useState("");
  const active = notes.find(note => note.id === activeId) || notes[0];
  useEffect(() => {
    try { localStorage.setItem("nish-productions-scratchpad-v1", JSON.stringify(notes)); setStorageError(""); }
    catch { setStorageError("Autosave is unavailable or browser storage is full. Download a copy before leaving."); }
  }, [notes]);
  useEffect(() => { if (active && active.id !== activeId) setActiveId(active.id); }, [active, activeId]);

  function updateActive(patch) {
    if (!active) return;
    setNotes(current => current.map(note => note.id === active.id ? { ...note, ...patch } : note));
  }
  function addNote() {
    if (notes.length >= 30) { setStorageError("You can keep up to 30 notes in this browser."); return; }
    const note = { id: makeLocalId(), title: "Untitled note", body: "" };
    setNotes(current => [...current, note]); setActiveId(note.id); setStorageError("");
  }
  function removeNote() {
    if (!active) return;
    if (notes.length === 1) { updateActive({ title: "Untitled note", body: "" }); return; }
    const next = notes.filter(note => note.id !== active.id);
    setNotes(next); setActiveId(next[0].id);
  }
  function downloadNote(extension) {
    if (!active) return;
    const body = extension === "txt" ? active.body : active.body;
    download(new Blob([body], { type: extension === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8" }), `${active.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "note"}.${extension}`);
  }

  return <div className="expansion-tool-grid">
    <Card title="Multi-tab notes" eyebrow="AUTOSAVED LOCALLY" className="is-wide">
      <div className="scratchpad-tabs" role="tablist" aria-label="Scratchpad notes">{notes.map(note => <button key={note.id} type="button" role="tab" aria-selected={active?.id === note.id} className={active?.id === note.id ? "is-active" : ""} onClick={() => setActiveId(note.id)}>{note.title.trim() || "Untitled"}</button>)}<button className="scratchpad-add" type="button" onClick={addNote} aria-label="Add note">+</button></div>
      {active && <><Field label="Note title"><input type="text" maxLength={100} value={active.title} onChange={event => updateActive({ title: event.target.value })} /></Field><div className="scratchpad-toolbar"><div className="scratchpad-mode" role="group" aria-label="Note preview"><button type="button" className={!preview ? "is-active" : ""} aria-pressed={!preview} onClick={() => setPreview(false)}>Write</button><button type="button" className={preview ? "is-active" : ""} aria-pressed={preview} onClick={() => setPreview(true)}>Preview</button></div><div><Button variant="secondary" onClick={() => downloadNote("txt")}>Download TXT</Button><Button variant="secondary" onClick={() => downloadNote("md")}>Download MD</Button><Button variant="secondary" onClick={removeNote}>Delete note</Button></div></div>
        <div className={`scratchpad-workspace${preview ? " is-preview" : ""}`}><textarea className="expansion-mono" aria-label="Scratchpad Markdown editor" value={active.body} maxLength={200000} onChange={event => updateActive({ body: event.target.value })} placeholder="Write a note…" /><div className="scratchpad-preview" aria-label="Safe Markdown preview"><MarkdownPreview value={active.body} /></div></div>
      </>}
      <Notice kind="warning">{storageError}</Notice>
      <p className="expansion-small-note">Autosave is local to this browser profile. Raw HTML and unsafe link protocols are never rendered.</p>
    </Card>
  </div>;
}

function getSoundPlan(effect, frequency, duration) {
  const scale = duration / 0.6;
  if (effect === "notification") return { duration: 0.38 * scale, segments: [{ start: 0, end: 0.13 * scale, from: frequency, to: frequency }, { start: 0.19 * scale, end: 0.36 * scale, from: frequency * 1.25, to: frequency * 1.25 }] };
  if (effect === "chime") return { duration: 0.66 * scale, segments: [{ start: 0, end: 0.2 * scale, from: frequency, to: frequency }, { start: 0.22 * scale, end: 0.42 * scale, from: frequency * 1.25, to: frequency * 1.25 }, { start: 0.44 * scale, end: 0.64 * scale, from: frequency * 1.5, to: frequency * 1.5 }] };
  if (effect === "laser") return { duration, segments: [{ start: 0, end: duration, from: Math.min(4000, frequency * 2), to: Math.max(40, frequency * 0.25) }] };
  if (effect === "click") return { duration: 0.07, segments: [{ start: 0, end: 0.07, from: Math.min(4000, frequency * 2), to: Math.min(4000, frequency * 2), waveform: "square" }] };
  if (effect === "alert") return { duration: 0.34 * scale, segments: [{ start: 0, end: 0.12 * scale, from: frequency * 1.25, to: frequency * 1.25 }, { start: 0.16 * scale, end: 0.32 * scale, from: frequency * 0.82, to: frequency * 0.82 }] };
  return { duration, segments: [{ start: 0, end: duration, from: frequency, to: frequency }] };
}

function waveSample(frequency, time, waveform) {
  const phase = 2 * Math.PI * frequency * time; const sine = Math.sin(phase);
  if (waveform === "square") return Math.sign(sine);
  if (waveform === "sawtooth") return 2 * (frequency * time - Math.floor(frequency * time + 0.5));
  if (waveform === "triangle") return 2 / Math.PI * Math.asin(sine);
  return sine;
}

function generateWav(frequency, duration, volume, waveform, effect) {
  const plan = getSoundPlan(effect, frequency, duration);
  const sampleRate = 44100; const samples = Math.max(1, Math.floor(sampleRate * plan.duration));
  const bytes = new ArrayBuffer(44 + samples * 2); const view = new DataView(bytes);
  const writeString = (offset, value) => { for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index)); };
  writeString(0, "RIFF"); view.setUint32(4, 36 + samples * 2, true); writeString(8, "WAVE"); writeString(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); writeString(36, "data"); view.setUint32(40, samples * 2, true);
  for (let index = 0; index < samples; index += 1) {
    const time = index / sampleRate;
    const segment = plan.segments.find(item => time >= item.start && time < item.end);
    let sample = 0;
    if (segment) {
      const segmentDuration = segment.end - segment.start;
      const progress = segmentDuration ? (time - segment.start) / segmentDuration : 0;
      const currentFrequency = segment.from + (segment.to - segment.from) * progress;
      const fade = Math.min(1, (time - segment.start) / 0.012, Math.max(0, (segment.end - time) / 0.035));
      sample = waveSample(currentFrequency, time - segment.start, segment.waveform || waveform) * fade;
    }
    view.setInt16(44 + index * 2, Math.round(Math.max(-1, Math.min(1, sample * volume * 0.72)) * 32767), true);
  }
  return new Blob([bytes], { type: "audio/wav" });
}

const SOUND_EFFECTS = Object.freeze([
  ["tone", "Single tone"], ["notification", "Double notification"], ["chime", "Three-note chime"], ["laser", "Laser sweep"], ["click", "Short click"], ["alert", "Two-note alert"],
]);

function SoundTesterApp() {
  const download = useLocalDownload();
  const contextRef = useRef(null);
  const oscillatorRef = useRef(null);
  const mounted = useRef(true);
  const [effect, setEffect] = useState("tone");
  const [waveform, setWaveform] = useState("sine");
  const [frequency, setFrequency] = useState(440);
  const [duration, setDuration] = useState(0.6);
  const [volume, setVolume] = useState(0.35);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => () => {
    mounted.current = false;
    try { oscillatorRef.current?.stop(); } catch {}
    oscillatorRef.current = null;
    if (contextRef.current && contextRef.current.state !== "closed") contextRef.current.close().catch(() => {});
    contextRef.current = null;
  }, []);

  async function playTone() {
    setError(""); setNotice("");
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) { setError("Web Audio is not supported by this browser."); return; }
    if (contextRef.current && contextRef.current.state !== "closed") { try { await contextRef.current.close(); } catch {} }
    let context;
    try {
      context = new AudioContextConstructor(); contextRef.current = context; await context.resume();
      if (!mounted.current) { await context.close(); return; }
      const plan = getSoundPlan(effect, frequency, duration);
      const oscillator = context.createOscillator(); const gain = context.createGain();
      oscillator.type = effect === "click" ? "square" : waveform;
      const now = context.currentTime; const end = now + plan.duration; const audibleVolume = Math.max(0.0001, volume);
      for (const segment of plan.segments) {
        const segmentStart = now + segment.start; const segmentEnd = now + segment.end;
        oscillator.frequency.setValueAtTime(segment.from, segmentStart);
        if (segment.to !== segment.from) oscillator.frequency.linearRampToValueAtTime(segment.to, segmentEnd);
        const fadeInEnd = Math.min(segmentEnd, segmentStart + Math.min(0.015, (segment.end - segment.start) / 3));
        gain.gain.setValueAtTime(0.0001, segmentStart);
        gain.gain.exponentialRampToValueAtTime(audibleVolume, fadeInEnd);
        gain.gain.setValueAtTime(audibleVolume, Math.max(fadeInEnd, segmentEnd - 0.035));
        gain.gain.exponentialRampToValueAtTime(0.0001, segmentEnd);
      }
      oscillator.connect(gain); gain.connect(context.destination); oscillatorRef.current = oscillator; setPlaying(true);
      oscillator.onended = () => {
        if (oscillatorRef.current === oscillator) oscillatorRef.current = null;
        if (contextRef.current === context) contextRef.current = null;
        if (mounted.current) setPlaying(false);
        if (context.state !== "closed") context.close().catch(() => {});
      };
      oscillator.start(); oscillator.stop(end);
    } catch {
      try { oscillatorRef.current?.stop(); } catch {}
      oscillatorRef.current = null;
      if (context && context.state !== "closed") context.close().catch(() => {});
      if (contextRef.current === context) contextRef.current = null;
      if (mounted.current) { setError("Audio playback could not start. Check browser audio permissions and try again."); setPlaying(false); }
    }
  }
  function exportWav() {
    try { download(generateWav(frequency, duration, volume, waveform, effect), `${effect}-${frequency}hz.wav`); setNotice("WAV sound or tone generated locally."); setError(""); }
    catch { setError("The WAV file could not be created."); }
  }

  return <div className="expansion-tool-grid">
    <Card title="Create a tone" eyebrow="WEB AUDIO · WAV">
      <div className="expansion-fields-two"><Field label="Tone or sound effect"><select value={effect} onChange={event => setEffect(event.target.value)}>{SOUND_EFFECTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field><Field label="Waveform"><select value={waveform} onChange={event => setWaveform(event.target.value)}><option value="sine">Sine</option><option value="square">Square</option><option value="triangle">Triangle</option><option value="sawtooth">Sawtooth</option></select></Field><Field label={`Base frequency · ${frequency} Hz`}><input type="range" min="40" max="2000" value={frequency} onChange={event => setFrequency(Number(event.target.value))} /></Field><Field label={`Tone duration · ${duration.toFixed(1)} s`}><input type="range" min="0.1" max="2" step="0.1" value={duration} onChange={event => setDuration(Number(event.target.value))} /></Field><Field label={`Volume · ${Math.round(volume * 100)}%`}><input type="range" min="0.05" max="0.8" step="0.05" value={volume} onChange={event => setVolume(Number(event.target.value))} /></Field></div>
      <div className="tone-preview"><span aria-hidden="true">{effect === "laser" ? "⌁" : effect === "click" ? "•" : waveform === "sine" ? "∿" : waveform === "square" ? "▔▁" : waveform === "triangle" ? "△" : "⌁"}</span><b>{SOUND_EFFECTS.find(([value]) => value === effect)?.[1]} · {frequency} Hz base</b><small>{getSoundPlan(effect, frequency, duration).duration.toFixed(2)} seconds · local audio</small></div>
      <ActionRow><Button onClick={playTone} disabled={playing}>{playing ? "Playing…" : "Play tone"}</Button><Button variant="secondary" onClick={exportWav}>Export WAV</Button></ActionRow>
      <Notice>{error}</Notice><Notice kind="success">{notice}</Notice>
    </Card>
    <div className="expansion-info-box"><b>Tones and sound effects are generated on demand</b><p>Audition a single tone, notification, chime, laser sweep, click, or two-note alert. Web Audio playback and mono PCM WAV export stay in memory in this tab.</p></div>
  </div>;
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function base64ToBytes(value) {
  if (typeof value !== "string" || value.length > 8_000_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error("The encrypted envelope contains invalid base64 data.");
  let binary;
  try { binary = atob(value); } catch { throw new Error("The encrypted envelope contains invalid base64 data."); }
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function deriveTextKey(passphrase, salt, iterations, usage) {
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto is unavailable. Use a secure HTTPS page in a current browser.");
  const material = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, [usage]);
}

function TextEncryptorApp() {
  const [mode, setMode] = useState("encrypt");
  const [passphrase, setPassphrase] = useState("");
  const [input, setInput] = useState("Your private text stays in this browser.");
  const [output, setOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function run() {
    setError(""); setNotice(""); setOutput("");
    if (!passphrase) { setError("Enter a passphrase. A long, unique passphrase is recommended."); return; }
    if (input.length > 2_000_000) { setError("Input is limited to 2 MB for browser memory safety."); return; }
    setBusy(true);
    try {
      if (mode === "encrypt") {
        if (!globalThis.crypto?.getRandomValues || !globalThis.crypto?.subtle) throw new Error("Web Crypto is unavailable. Use a secure HTTPS page in a current browser.");
        const iterations = 210_000; const salt = crypto.getRandomValues(new Uint8Array(16)); const iv = crypto.getRandomValues(new Uint8Array(12));
        const key = await deriveTextKey(passphrase, salt, iterations, "encrypt");
        const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, encoder.encode(input));
        const envelope = { format: "nish-aes-gcm-v1", cipher: "AES-GCM-256", kdf: "PBKDF2-SHA-256", iterations, salt: bytesToBase64(salt), iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(cipher)) };
        setOutput(JSON.stringify(envelope, null, 2)); setNotice("Encrypted locally. Save the envelope and keep your passphrase separately.");
      } else {
        let envelope;
        try { envelope = JSON.parse(input); } catch { throw new Error("Paste a valid JSON encrypted envelope first."); }
        if (!envelope || envelope.format !== "nish-aes-gcm-v1" || envelope.cipher !== "AES-GCM-256" || envelope.kdf !== "PBKDF2-SHA-256") throw new Error("This is not a supported Nish AES-GCM envelope.");
        if (!Number.isInteger(envelope.iterations) || envelope.iterations < 100_000 || envelope.iterations > 500_000) throw new Error("The envelope uses an unsupported key-derivation setting.");
        const salt = base64ToBytes(envelope.salt); const iv = base64ToBytes(envelope.iv); const cipher = base64ToBytes(envelope.ciphertext);
        if (salt.length !== 16 || iv.length !== 12 || cipher.length < 16) throw new Error("The envelope has invalid salt, nonce, or ciphertext lengths.");
        const key = await deriveTextKey(passphrase, salt, envelope.iterations, "decrypt");
        try { const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, cipher); setOutput(new TextDecoder("utf-8", { fatal: true }).decode(plain)); setNotice("Decrypted locally. Plaintext is only displayed in this tab."); }
        catch { throw new Error("Could not decrypt. Check the passphrase and confirm the envelope is complete and unchanged."); }
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Encryption or decryption failed."); }
    finally { setBusy(false); }
  }

  return <div className="expansion-tool-grid">
    <Card title="Encrypt or decrypt private text" eyebrow="WEB CRYPTO · AES-GCM">
      <Field label="Mode"><select value={mode} onChange={event => { setMode(event.target.value); setOutput(""); setError(""); setNotice(""); }}><option value="encrypt">Encrypt text</option><option value="decrypt">Decrypt envelope</option></select></Field>
      <Field label="Passphrase" note="Never share the passphrase with the encrypted envelope."><input type="password" autoComplete="new-password" value={passphrase} onChange={event => setPassphrase(event.target.value)} maxLength={500} /></Field>
      <Field label={mode === "encrypt" ? "Plain text" : "Encrypted JSON envelope"}><textarea className="expansion-mono" rows={8} maxLength={2_000_000} value={input} onChange={event => setInput(event.target.value)} placeholder={mode === "encrypt" ? "Type text to encrypt…" : "Paste an AES-GCM JSON envelope…"} /></Field>
      <ActionRow><Button onClick={run} disabled={busy}>{busy ? "Working locally…" : mode === "encrypt" ? "Encrypt" : "Decrypt"}</Button><Button variant="secondary" onClick={() => { setInput(""); setOutput(""); setPassphrase(""); setError(""); setNotice(""); }}>Clear this tab</Button></ActionRow>
      <Notice>{error}</Notice><Notice kind="success">{notice}</Notice>
      {output && <Field label={mode === "encrypt" ? "Encrypted envelope" : "Decrypted text"}><textarea className="expansion-mono" rows={8} readOnly value={output} /></Field>}
    </Card>
    <div className="expansion-info-box"><b>Local cryptography, no secret logging</b><p>Encryption uses PBKDF2-SHA-256, a random salt, and a random 96-bit nonce with AES-GCM-256. Losing the passphrase means the encrypted text cannot be recovered.</p></div>
  </div>;
}

function ToolContent({ tool }) {
  switch (tool.slug) {
    case "pdf-tools": return <PdfToolsApp />;
    case "watermark-studio": return <WatermarkStudioApp />;
    case "favicon-pack": return <FaviconPackApp />;
    case "device-info": return <DeviceInfoApp />;
    case "typing-test": return <TypingTestApp />;
    case "sketchpad": return <SketchpadApp />;
    case "screen-recorder": return <ScreenRecorderApp />;
    case "code-shot": return <CodeShotApp />;
    case "habit-tracker": return <HabitTrackerApp />;
    case "scratchpad": return <ScratchpadApp />;
    case "sound-tester": return <SoundTesterApp />;
    case "text-encryptor": return <TextEncryptorApp />;
    default: return <div className="expansion-empty">This browser tool is not registered.</div>;
  }
}

export function ProductionsExpansionToolContent({ slug }) {
  const tool = getProductionsMoreToolByPath(`/${String(slug || "").replace(/^\/+/, "")}`);
  return tool ? <ToolContent tool={tool} /> : <div className="expansion-empty">This browser tool is not registered.</div>;
}

export default function ProductionsExpansionTool({ pathname }) {
  const tool = getProductionsMoreToolByPath(pathname);
  const metadata = useMemo(() => getProductionsMoreSeo(tool?.path || pathname), [pathname, tool]);
  usePageMeta(metadata);
  if (!tool) return <main className="production-not-found"><h1>Production tool not found</h1><p>That route is not registered in the browser-only tools catalog.</p><a href={HOME_PRODUCTIONS_PATH}>Browse All Productions</a></main>;
  return <div className="production-page productions-expansion-page">
    <header className="production-topbar">
      <a className="production-brand" href="/home"><span aria-hidden="true">n</span><b>Nish Productions</b></a>
      <nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i><a href={HOME_PRODUCTIONS_PATH}>All Productions</a><i>/</i><a href={PRODUCTIONS_MORE_HUB_PATH}>More Productions</a><i>/</i><span>{tool.shortTitle}</span></nav>
      <a className="production-home-link" href={PRODUCTIONS_MORE_HUB_PATH}>More Productions ↗</a>
    </header>
    <main className="production-main production-tool-main">
      <section className="production-tool-intro" aria-labelledby="expansion-tool-heading"><p className="production-eyebrow">{tool.category.toUpperCase()} · 100% CLIENT-SIDE</p><h1 id="expansion-tool-heading">{tool.title}</h1><p>{tool.description}</p><div className="production-proof-pills"><span>No Nish API</span><span>No backend proxy</span><span>Local processing</span></div></section>
      <ToolContent tool={tool} />
      <section className="production-howto" aria-labelledby="expansion-tool-howto"><p className="production-eyebrow">QUICK GUIDE</p><h2 id="expansion-tool-howto">How to use {tool.shortTitle}</h2><ol>{tool.guide.map(step => <li key={step}>{step}</li>)}</ol><h3>Frequently asked questions</h3><div className="production-faq-grid">{tool.faqs.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div></section>
    </main>
    <footer className="production-footer"><a href={PRODUCTIONS_MORE_HUB_PATH}>← More Productions</a><span>Browser-only · no data upload</span><LegalPolicyLinks /></footer>
  </div>;
}
