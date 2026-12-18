import { useEffect, useMemo, useState } from "react";
import IsolatedSandboxFrame from "./IsolatedSandboxFrame.jsx";
import { interactiveChartPreview } from "./nish-ai-chart-preview.js";
import { fetchVerifiedServerPdf, isServerStoredPdfArtifact } from "./nish-ai-chat-artifacts.js";

function makeArtifactBlob(artifact) {
  const mediaType = artifact?.mediaType || "application/octet-stream";
  const content = String(artifact?.content || "").replace(/^base64:/, "");
  if (artifact?.encoding === "base64") {
    const binary = atob(content);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: mediaType });
  }
  return new Blob([String(artifact?.content || "")], { type: mediaType });
}

function fileExtension(filename) {
  return String(filename || "").split(".").at(-1)?.toLowerCase() || "";
}

function parseCsv(source) {
  const rows = [];
  let row = [], field = "", quoted = false;
  const text = String(source || "").slice(0, 1_000_000);
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted && character === '"' && text[index + 1] === '"') { field += '"'; index++; }
    else if (character === '"') quoted = !quoted;
    else if (!quoted && character === ",") { row.push(field); field = ""; }
    else if (!quoted && (character === "\n" || character === "\r")) {
      if (character === "\r" && text[index + 1] === "\n") index++;
      row.push(field); field = "";
      if (rows.length < 1_001) rows.push(row);
      row = [];
    } else field += character;
  }
  if (field || row.length) { row.push(field); if (rows.length < 1_001) rows.push(row); }
  return rows;
}

function MarkdownPreview({ source }) {
  const lines = String(source || "").split(/\r\n?|\n/);
  const blocks = [];
  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }
    if (/^\s*```/.test(line)) {
      const code = [];
      index++;
      while (index < lines.length && !/^\s*```/.test(lines[index])) code.push(lines[index++]);
      if (index < lines.length) index++;
      blocks.push(<pre key={`code-${index}`}><code>{code.join("\n")}</code></pre>);
      continue;
    }
    const heading = line.match(/^\s*(#{1,6})\s+(.+)$/);
    if (heading) {
      const Tag = `h${Math.min(4, heading[1].length)}`;
      blocks.push(<Tag key={`heading-${index++}`}>{heading[2]}</Tag>);
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) items.push(lines[index++].replace(/^\s*[-*+]\s+/, ""));
      blocks.push(<ul key={`list-${index}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}</ul>);
      continue;
    }
    const paragraph = [line.trim()];
    index++;
    while (index < lines.length && lines[index].trim() && !/^\s*(?:#{1,6}\s|[-*+]\s+|```)/.test(lines[index])) paragraph.push(lines[index++].trim());
    blocks.push(<p key={`paragraph-${index}`}>{paragraph.join(" ")}</p>);
  }
  return <div className="workspace-markdown-preview">{blocks}</div>;
}

function PdfPreviewBlock({ block, accent, pageIndex, blockIndex }) {
  const type = String(block?.type || "paragraph");
  const title = String(block?.title || "");
  const text = String(block?.text || "");
  if (["heading", "section"].includes(type)) return <h2 className="workspace-pdf-section" style={{ "--pdf-accent": accent }} key={`${pageIndex}-${blockIndex}`}>{text || title}</h2>;
  if (type === "divider") return <hr className="workspace-pdf-divider" key={`${pageIndex}-${blockIndex}`} />;
  if (type === "paragraph" || type === "text") return <p className="workspace-pdf-paragraph" key={`${pageIndex}-${blockIndex}`}>{text || title}</p>;
  if (type === "callout") return <aside className={`workspace-pdf-callout tone-${block.tone || "info"}`} style={{ "--pdf-accent": accent }} key={`${pageIndex}-${blockIndex}`}><b>{title || "Note"}</b><p>{text}</p></aside>;
  if (["list", "checklist", "steps"].includes(type)) return <ul className={`workspace-pdf-list ${type}`} key={`${pageIndex}-${blockIndex}`}>{(block.items || []).map((item, index) => {
    const marker = String(item).match(/^\s*(?:\[([ xX])\]|([☐☑☒✓✔]))\s*/);
    const checked = marker ? marker[1] ? marker[1].toLowerCase() === "x" : /[☑☒✓✔]/.test(marker[2]) : false;
    const label = marker ? String(item).slice(marker[0].length) : item;
    return <li key={index}>{type === "checklist" || marker ? <input type="checkbox" checked={checked} readOnly aria-label={`Checklist item ${index + 1}`} /> : <span className="workspace-pdf-bullet" style={{ "--pdf-accent": accent }}>{type === "steps" || block.ordered ? index + 1 : ""}</span>}<span>{label}</span></li>;
  })}</ul>;
  if (type === "table") return <div className="workspace-pdf-table-wrap" key={`${pageIndex}-${blockIndex}`}><table className="workspace-pdf-table" style={{ "--pdf-accent": accent }}><thead><tr>{(block.headers || []).map((header, index) => <th key={index}>{header}</th>)}</tr></thead><tbody>{(block.rows || []).map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div>;
  if (type === "code") return <section className="workspace-pdf-code" key={`${pageIndex}-${blockIndex}`}><header>{block.language || "Code"}</header><pre>{block.code || text}</pre></section>;
  if (type === "kpi") return <div className="workspace-pdf-kpis" key={`${pageIndex}-${blockIndex}`}>{(block.metrics || []).map((metric, index) => <article key={index}><small>{metric.label}</small><b>{metric.value}</b>{metric.detail && <span>{metric.detail}</span>}</article>)}</div>;
  if (type === "chart") {
    const values = Array.isArray(block.values) ? block.values : [];
    const max = Math.max(1, ...values.map(value => Math.abs(Number(value) || 0)));
    return <section className="workspace-pdf-chart" key={`${pageIndex}-${blockIndex}`}>{title && <h3>{title}</h3>}{(block.labels || []).map((label, index) => <div className="workspace-pdf-chart-row" key={index}><span>{label}</span><div><i style={{ width: `${Math.max(2, 100 * Math.abs(Number(values[index]) || 0) / max)}%`, background: accent }} /></div><b>{values[index]}</b></div>)}</section>;
  }
  if (type === "diagram") return <section className="workspace-pdf-diagram" key={`${pageIndex}-${blockIndex}`}>{title && <h3>{title}</h3>}<div>{(block.nodes || []).map((node, index) => <span key={index}>{node}{index < block.nodes.length - 1 && <i aria-hidden="true">→</i>}</span>)}</div></section>;
  return null;
}

function StyledPdfPreview({ spec, pageIndex, zoom }) {
  const pageBlocks = Array.isArray(spec?.pageBlocks?.[pageIndex]) ? spec.pageBlocks[pageIndex] : (spec?.blocks || []).map((_, index) => index);
  const theme = ["light", "dark", "minimal-dark"].includes(spec?.theme) ? spec.theme : "light";
  const layout = ["editorial", "report", "minimal", "poster"].includes(spec?.layout) ? spec.layout : "report";
  const dark = theme !== "light";
  const color = (value, fallback) => /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(String(value || "")) ? value : fallback;
  const accent = color(spec?.accentColor, dark ? "#38bdf8" : "#1e3a8a");
  const pageStyle = {
    "--pdf-accent": accent,
    "--pdf-background": color(spec?.backgroundColor, dark ? "#0f172a" : "#ffffff"),
    "--pdf-surface": color(spec?.surfaceColor, dark ? "#172033" : "#eff6ff"),
    "--pdf-text": color(spec?.textColor, dark ? "#e2e8f0" : "#334155"),
    "--pdf-muted": color(spec?.mutedColor, dark ? "#94a3b8" : "#64748b"),
    "--pdf-border": color(spec?.borderColor, dark ? "#334155" : "#d6deeb"),
    "--pdf-alternate": color(spec?.alternateColor, dark ? "#111827" : "#f8fafc"),
    transform: `scale(${zoom})`,
  };
  return <article className={`workspace-pdf-page is-theme-${theme} is-layout-${layout}`} style={pageStyle}>
    {pageIndex === 0
      ? <header className="workspace-pdf-hero">{spec?.brand && <small>{spec.brand}</small>}<h1>{spec?.title || "PDF preview"}</h1>{spec?.subtitle && <p>{spec.subtitle}</p>}{spec?.badge && <span>{spec.badge}</span>}</header>
      : <header className="workspace-pdf-running-header">{spec?.brand && <b>{spec.brand}</b>}<span>{spec?.title || "PDF preview"}</span></header>}
    {pageIndex === 0 && Object.keys(spec?.metadata || {}).length > 0 && <div className="workspace-pdf-metadata">{Object.entries(spec.metadata).map(([label, value]) => <div key={label}><small>{label}</small><b>{value}</b></div>)}</div>}
    <div className="workspace-pdf-blocks">{pageBlocks.map((index, blockIndex) => <PdfPreviewBlock key={`${index}-${blockIndex}`} block={spec?.blocks?.[index]} accent={accent} pageIndex={pageIndex} blockIndex={blockIndex} />)}</div>
    <footer>Page {pageIndex + 1} of {spec?.pageCount || 1}{spec?.footer ? ` · ${spec.footer}` : ""}</footer>
  </article>;
}

function isolatedHtmlPreview(content) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:16px/1.6 system-ui,sans-serif;margin:0;padding:24px;color:#172033}img{max-width:100%}</style></head><body>${String(content || "")}</body></html>`;
}

function LineNumberedSource({ source }) {
  return <pre className="workspace-code-source" aria-label="Source with line numbers">{String(source || "").split("\n").map((line, index) => <span className="workspace-code-line" key={index}><i>{index + 1}</i><code>{line || " "}</code></span>)}</pre>;
}

export default function WorkspaceFileViewerModal({ artifact, onClose, onDownload, onDownloadSvgPng }) {
  const [blobUrl, setBlobUrl] = useState("");
  const [svgUrl, setSvgUrl] = useState("");
  const [mode, setMode] = useState("preview");
  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState(1);
  const [transparent, setTransparent] = useState(false);
  const [copyState, setCopyState] = useState("Copy source");
  const [loadError, setLoadError] = useState("");
  const serverPdf = isServerStoredPdfArtifact(artifact);
  const previewSpec = artifact?.previewSpec && typeof artifact.previewSpec === "object" ? artifact.previewSpec : null;
  const filename = String(artifact?.filename || "Workspace file");
  const mediaType = String(artifact?.mediaType || "application/octet-stream");
  const extension = fileExtension(filename);
  const source = typeof artifact?.content === "string" ? artifact.content.replace(/^base64:/, "") : "";
  const isPdf = mediaType === "application/pdf" || extension === "pdf";
  const isSvg = mediaType === "image/svg+xml" || extension === "svg";
  const isImage = mediaType.startsWith("image/") && !isSvg;
  const isHtml = mediaType === "text/html" || ["html", "htm"].includes(extension);
  const isMarkdown = mediaType === "text/markdown" || ["md", "markdown"].includes(extension);
  const isCsv = mediaType.startsWith("text/csv") || extension === "csv";
  const isJson = mediaType === "application/json" || extension === "json";
  const isText = artifact?.encoding !== "base64" && typeof artifact?.content === "string";
  const isInteractiveChart = Boolean(artifact?.interactiveChart && typeof artifact.interactiveChart === "object");
  const pageCount = Math.max(1, Math.min(12, Number(previewSpec?.pageCount ?? artifact?.pageCount) || 1));
  const csvRows = useMemo(() => isCsv ? parseCsv(source) : [], [isCsv, source]);
  const jsonPretty = useMemo(() => {
    if (!isJson) return source;
    try { return JSON.stringify(JSON.parse(source), null, 2); } catch { return source; }
  }, [isJson, source]);

  useEffect(() => {
    if (!artifact) return undefined;
    let current = true;
    let url = "";
    const controller = new AbortController();
    setBlobUrl("");
    setLoadError("");
    void (async () => {
      try {
        const blob = serverPdf
          ? await fetchVerifiedServerPdf(artifact, { signal: controller.signal })
          : makeArtifactBlob(artifact);
        if (!current) return;
        url = URL.createObjectURL(blob);
        setBlobUrl(url);
      } catch (error) {
        if (current && error?.name !== "AbortError") setLoadError(error?.message || "The file preview could not be loaded.");
      }
    })();
    return () => {
      current = false;
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [artifact, serverPdf]);
  useEffect(() => {
    const svgPage = Array.isArray(previewSpec?.pages) ? previewSpec.pages[page - 1] : previewSpec?.svg;
    if (!svgPage) { setSvgUrl(""); return undefined; }
    const url = URL.createObjectURL(new Blob([String(svgPage)], { type: "image/svg+xml;charset=utf-8" }));
    setSvgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [page, previewSpec]);
  useEffect(() => {
    setMode(isInteractiveChart ? "chart" : "preview");
    setZoom(1);
    setPage(1);
    setTransparent(false);
  }, [artifact, isInteractiveChart]);
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = event => { if (event.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener("keydown", closeOnEscape); };
  }, [onClose]);

  async function copySource() {
    try {
      await navigator.clipboard.writeText(source);
      setCopyState("Copied ✓");
    } catch { setCopyState("Copy unavailable"); }
    window.setTimeout(() => setCopyState("Copy source"), 1600);
  }
  const updateZoom = amount => setZoom(current => Math.max(0.5, Math.min(2.5, Math.round((current + amount) * 10) / 10)));
  const canStyledPdf = isPdf && ["designed-pdf", "vector-pdf", "nish-pdf-design", "nish-pdf-svg"].includes(previewSpec?.kind);
  const sourceButton = (label = "Source") => <button type="button" className={mode === "source" ? "is-active" : ""} onClick={() => setMode("source")}>{label}</button>;
  const previewButton = (label = "Preview") => <button type="button" className={mode === "preview" ? "is-active" : ""} onClick={() => setMode("preview")}>{label}</button>;

  return <div className="temp-ai-preview-backdrop workspace-viewer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose?.(); }}>
    <section className="temp-ai-preview-dialog workspace-viewer-dialog" role="dialog" aria-modal="true" aria-label={`Open ${filename}`}>
      <header className="workspace-viewer-header"><div><b>{filename}</b><small>{mediaType}{previewSpec?.pageCount ? ` · ${previewSpec.pageCount} page${previewSpec.pageCount === 1 ? "" : "s"}` : ""}</small></div><button type="button" aria-label="Close file viewer" onClick={onClose}>×</button></header>
      <div className="workspace-viewer-toolbar" aria-label="File viewer controls">
        {isPdf && <><button type="button" className={mode === "preview" ? "is-active" : ""} onClick={() => setMode("preview")}>PDF</button>{canStyledPdf && <button type="button" className={mode === "styled" ? "is-active" : ""} onClick={() => setMode("styled")}>Styled preview</button>}</>}
        {!isPdf && (isImage || isSvg || isHtml || isMarkdown || isCsv || isJson || isText) && <>{previewButton()}{(isSvg || isHtml || isMarkdown || isCsv || isJson || isText) && sourceButton()}</>}
        {!isPdf && isInteractiveChart && <button type="button" className={mode === "chart" ? "is-active" : ""} onClick={() => setMode("chart")}>Interactive chart</button>}
        {(isImage || isSvg || isPdf && (mode === "styled" || ["vector-pdf", "nish-pdf-svg"].includes(previewSpec?.kind))) && mode !== "chart" && <div className="workspace-viewer-zoom"><button type="button" aria-label="Zoom out" onClick={() => updateZoom(-0.1)} disabled={zoom <= 0.5}>−</button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label="Zoom in" onClick={() => updateZoom(0.1)} disabled={zoom >= 2.5}>+</button></div>}
        {isImage && <label className="workspace-transparency-toggle"><input type="checkbox" checked={transparent} onChange={event => setTransparent(event.target.checked)} /> Transparency</label>}
        {isPdf && mode === "styled" && <div className="workspace-viewer-pages"><button type="button" aria-label="Previous page" onClick={() => setPage(current => Math.max(1, current - 1))} disabled={page <= 1}>‹</button><span>Page {page} of {pageCount}</span><button type="button" aria-label="Next page" onClick={() => setPage(current => Math.min(pageCount, current + 1))} disabled={page >= pageCount}>›</button></div>}
        {(isSvg || isHtml) && mode === "preview" && <span className="workspace-viewer-sandbox-note">Sandboxed preview</span>}
      </div>
      <div className={`temp-ai-preview-content workspace-viewer-content${transparent ? " is-transparent" : ""}`}>
        {!blobUrl ? <p role={loadError ? "alert" : undefined}>{loadError || "Preparing preview…"}</p> : isPdf ? mode === "styled" && canStyledPdf
          ? ["vector-pdf", "nish-pdf-svg"].includes(previewSpec.kind) ? <div className="workspace-svg-pdf-preview"><img src={svgUrl} alt={`Vector artwork page ${page} from ${filename}`} style={{ width: `${100 * zoom}%` }} /></div>
            : <div className="workspace-styled-pdf-scroll"><StyledPdfPreview spec={previewSpec} pageIndex={page - 1} zoom={zoom} /></div>
          : <iframe title={`PDF preview of ${filename}`} src={`${blobUrl}#toolbar=1&navpanes=0`} />
          : isInteractiveChart && mode === "chart" ? <IsolatedSandboxFrame title={`Interactive chart preview of ${filename}`} mode="run" html={interactiveChartPreview(artifact.interactiveChart)} />
            : isImage ? <div className="workspace-image-stage"><img src={blobUrl} alt={`Preview of ${filename}`} style={{ width: `${100 * zoom}%` }} /></div>
            : isSvg ? mode === "source" ? <LineNumberedSource source={source} /> : <div className="workspace-svg-stage"><img src={blobUrl} alt={`SVG preview of ${filename}`} style={{ width: `${100 * zoom}%` }} /></div>
              : isHtml ? mode === "source" ? <LineNumberedSource source={source} /> : <IsolatedSandboxFrame title={`Sandboxed HTML preview of ${filename}`} mode="preview" html={isolatedHtmlPreview(source)} reloadKey={filename} />
                : isMarkdown ? mode === "source" ? <LineNumberedSource source={source} /> : <MarkdownPreview source={source} />
                  : isCsv ? mode === "source" ? <LineNumberedSource source={source} /> : <div className="workspace-csv-table-wrap"><table className="workspace-csv-table"><tbody>{csvRows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => rowIndex === 0 ? <th key={cellIndex}>{cell}</th> : <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div>
                    : isJson && mode === "preview" ? <LineNumberedSource source={jsonPretty} />
                      : isText ? <LineNumberedSource source={source} />
                        : <p>This binary format can be downloaded but does not have an inline preview.</p>}
      </div>
      <footer className="workspace-viewer-footer">
        {(isText || isJson || isCsv || isMarkdown || isHtml || isSvg) && mode === "source" && <button type="button" onClick={() => void copySource()}>{copyState}</button>}
        {isSvg && onDownloadSvgPng && <button type="button" onClick={() => void onDownloadSvgPng(artifact)}>Download PNG</button>}
        {blobUrl && !isHtml && !isSvg && !isInteractiveChart && <a href={blobUrl} target="_blank" rel="noopener noreferrer">Open in new tab</a>}
        <button type="button" onClick={() => onDownload ? onDownload(artifact) : undefined}>Download</button>
        <button type="button" onClick={onClose}>Close</button>
      </footer>
    </section>
  </div>;
}
