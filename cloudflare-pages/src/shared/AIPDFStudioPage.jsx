"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import AccountMenu from "./AccountMenu.jsx";
import { fetchVerifiedServerPdf, isServerStoredPdfArtifact } from "./nish-ai-chat-artifacts.js";
import { MAX_PDF_BYTES, MAX_PDF_PAGES, buildPdfTextAttachments, extractPdfPages, parsePdfPageExpression, safePdfFilename } from "./nish-ai-pdf-studio.js";
import "./ai-pdf-studio.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";
import ProductionAvailabilityState from "./ProductionAvailabilityState.jsx";
import { FREE_AI_PAGE_PATH } from "./free-ai-models.js";
import { clearClientIssue, getClientIssuesServerSnapshot, getClientIssuesSnapshot, reportClientIssue, resolveClientIssue, subscribeToClientIssues } from "./client-issue-feed.js";

const PDF_STUDIO_CHAT_URL = "/api/ai-chat";
let pdfjsPromise;

function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("./vendor/pdfjs/pdf.min.mjs").then(pdfjs => {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
      return pdfjs;
    }).catch(error => {
      pdfjsPromise = null;
      throw error;
    });
  }
  return pdfjsPromise;
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `pdf-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function readSseEvents(response, onEvent) {
  if (!response.body?.getReader) throw new Error("This browser cannot stream the AI response. Please try another browser.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const deliver = block => {
    const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    if (!data || data === "[DONE]") return;
    try { onEvent(JSON.parse(data)); } catch {}
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || "";
      for (const block of blocks) deliver(block);
    }
    buffer += decoder.decode();
    if (buffer.trim()) deliver(buffer);
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}

function artifactBlob(artifact) {
  if (typeof artifact?.content !== "string" || artifact.content.length > 12 * 1024 * 1024) throw new Error("This PDF artifact is not available as a local download.");
  if (artifact.encoding === "base64") {
    let binary;
    try { binary = atob(artifact.content); } catch { throw new Error("The PDF artifact data was incomplete."); }
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    if (bytes.length < 8 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new Error("The artifact bytes are not a valid PDF.");
    return new Blob([bytes], { type: "application/pdf" });
  }
  if (artifact.mediaType !== "application/pdf") throw new Error("This artifact is not a PDF.");
  return new Blob([artifact.content], { type: "application/pdf" });
}

function fileSizeLabel(size) {
  const bytes = Number(size) || 0;
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${(bytes / 1024).toFixed(1)} KiB`;
}

export default function AIPDFStudioPage() {
  const clientIssues = useSyncExternalStore(subscribeToClientIssues, getClientIssuesSnapshot, getClientIssuesServerSnapshot);
  const aiActionsAvailable = clientIssues.every(issue => !["ai_chat:service_unavailable", "pdf_studio:ai_unavailable"].includes(issue.id) || issue.status !== "active");
  const aiArtifactsUnavailable = clientIssues.some(issue => issue.id === "ai_artifacts:service_unavailable" && issue.status === "active");
  const [account, setAccount] = useState(null);
  const [authState, setAuthState] = useState("checking");
  const [file, setFile] = useState(null);
  const [pdfDocument, setPdfDocument] = useState(null);
  const [pageTexts, setPageTexts] = useState([]);
  const [textClipped, setTextClipped] = useState(false);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageRange, setPageRange] = useState("all");
  const [pageOrder, setPageOrder] = useState("");
  const [pagesToRemove, setPagesToRemove] = useState("");
  const [rotations, setRotations] = useState({});
  const [loadBusy, setLoadBusy] = useState(false);
  const [renderBusy, setRenderBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportArtifact, setExportArtifact] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const fileInputRef = useRef(null);
  const canvasRef = useRef(null);
  const pdfDocumentRef = useRef(null);
  const requestAbortRef = useRef(null);
  const accountGenerationRef = useRef(0);
  const loadSequenceRef = useRef(0);
  const objectUrlsRef = useRef(new Set());
  const aiRequestAvailable = authState === "ready" && aiActionsAvailable;
  const privateArtifactDownloadsAvailable = authState === "ready" && !aiArtifactsUnavailable;

  function handleSessionExpired() {
    accountGenerationRef.current++;
    requestAbortRef.current?.abort();
    setAccount(null);
    setAuthState("guest");
    setMessages([]);
    setDraft("");
    setAiBusy(false);
    setStatus("");
    setError("");
    clearClientIssue("account", "session_unavailable");
    reportClientIssue("pdf_studio", "account_required");
  }

  useEffect(() => {
    let live = true;
    fetch("/api/me", { cache: "no-store", credentials: "same-origin" })
      .then(async response => ({ response, status: response.status, payload: await response.json().catch(() => ({})) }))
      .then(({ response, status: responseStatus, payload }) => {
        if (!live) return;
        if (responseStatus === 401 || responseStatus === 403) {
          setAccount(null);
          setAuthState("guest");
          reportClientIssue("pdf_studio", "account_required");
          return;
        }
        if (!response.ok) throw new Error("Account verification is unavailable.");
        if (!payload?.user) {
          setAccount(null);
          setAuthState("guest");
          reportClientIssue("pdf_studio", "account_required");
          return;
        }
        setAccount(payload.user);
        setAuthState("ready");
        clearClientIssue("pdf_studio", "account_required");
        resolveClientIssue("account", "session_unavailable");
      })
      .catch(() => { if (live) { setAuthState("offline"); reportClientIssue("account", "session_unavailable"); } });
    return () => { live = false; };
  }, []);

  useEffect(() => () => {
    loadSequenceRef.current++;
    requestAbortRef.current?.abort();
    try { pdfDocumentRef.current?.destroy?.(); } catch {}
    for (const url of objectUrlsRef.current) URL.revokeObjectURL(url);
    objectUrlsRef.current.clear();
  }, []);

  function makeObjectUrl(blob) {
    const url = URL.createObjectURL(blob);
    objectUrlsRef.current.add(url);
    return url;
  }

  function revokeObjectUrl(url) {
    if (!url) return;
    URL.revokeObjectURL(url);
    objectUrlsRef.current.delete(url);
  }

  async function openPdf(selectedFile) {
    const sequence = ++loadSequenceRef.current;
    if (!selectedFile) return;
    setError("");
    setStatus("");
    if (selectedFile.size < 8 || selectedFile.size > MAX_PDF_BYTES) {
      setError(`Choose a PDF between 8 bytes and ${fileSizeLabel(MAX_PDF_BYTES)}.`);
      return;
    }
    if (!/\.pdf$/i.test(selectedFile.name || "") && selectedFile.type !== "application/pdf") {
      setError("Choose a PDF document (.pdf).");
      return;
    }
    setLoadBusy(true);
    setStatus("Opening PDF locally…");
    setExportArtifact(current => { if (current?.url) revokeObjectUrl(current.url); return null; });
    try { pdfDocumentRef.current?.destroy?.(); } catch {}
    pdfDocumentRef.current = null;
    setPdfDocument(null);
    setPageTexts([]);
    setFile(null);
    setPageNumber(1);
    setRotations({});
    try {
      const header = new TextDecoder().decode(new Uint8Array(await selectedFile.slice(0, 8).arrayBuffer()));
      if (!/^%PDF-\d\.\d/.test(header)) throw new Error("The selected file does not have a valid PDF signature.");
      const pdfjs = await loadPdfJs();
      const data = new Uint8Array(await selectedFile.arrayBuffer());
      const loadingTask = pdfjs.getDocument({ data, useWorkerFetch: false, isEvalSupported: false, stopAtErrors: false });
      const document = await loadingTask.promise;
      if (sequence !== loadSequenceRef.current) { await document.destroy(); return; }
      if (!Number.isInteger(document.numPages) || document.numPages < 1 || document.numPages > MAX_PDF_PAGES) {
        await document.destroy();
        throw new Error(`PDF Studio supports documents with 1–${MAX_PDF_PAGES} pages.`);
      }
      pdfDocumentRef.current = document;
      setPdfDocument(document);
      setFile(selectedFile);
      setStatus(`Extracting text locally from ${document.numPages} pages…`);
      const extracted = await extractPdfPages(document, (current, total) => {
        if (sequence === loadSequenceRef.current) setStatus(`Extracting text locally · page ${current} of ${total}…`);
      });
      if (sequence !== loadSequenceRef.current) return;
      setPageTexts(extracted.pages);
      setTextClipped(extracted.clipped);
      setPageRange("all");
      setPageOrder("");
      setPagesToRemove("");
      setStatus(`Ready · ${document.numPages} pages · ${extracted.totalChars.toLocaleString()} text characters extracted locally${extracted.clipped ? " (extract clipped for safety)" : ""}.`);
    } catch (reason) {
      if (sequence === loadSequenceRef.current) {
        try { pdfDocumentRef.current?.destroy?.(); } catch {}
        pdfDocumentRef.current = null;
        setPdfDocument(null);
        setFile(null);
        setStatus("");
        setError(String(reason?.message || "The PDF could not be opened in this browser."));
      }
    } finally {
      if (sequence === loadSequenceRef.current) setLoadBusy(false);
    }
  }

  async function handleFileChange(event) {
    const selectedFile = event.target.files?.[0] || null;
    event.target.value = "";
    await openPdf(selectedFile);
  }

  useEffect(() => {
    if (!pdfDocument || !canvasRef.current) return undefined;
    let cancelled = false;
    let renderTask = null;
    let page;
    const render = async () => {
      setRenderBusy(true);
      try {
        page = await pdfDocument.getPage(pageNumber);
        if (cancelled) return;
        const rotation = (((Number(page.rotate) || 0) + (Number(rotations[pageNumber]) || 0)) % 360 + 360) % 360;
        const baseViewport = page.getViewport({ scale: 1, rotation });
        const scale = Math.min(1.45, 1080 / Math.max(1, baseViewport.width), 1400 / Math.max(1, baseViewport.height));
        const viewport = page.getViewport({ scale, rotation });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("This browser cannot render a PDF canvas.");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        renderTask = page.render({ canvasContext: context, viewport, background: "#fff" });
        await renderTask.promise;
        if (!cancelled) setRenderBusy(false);
      } catch (reason) {
        if (!cancelled && reason?.name !== "RenderingCancelledException") {
          setError(String(reason?.message || "The selected page could not be previewed."));
          setRenderBusy(false);
        }
      } finally {
        try { page?.cleanup?.(); } catch {}
      }
    };
    void render();
    return () => {
      cancelled = true;
      try { renderTask?.cancel?.(); } catch {}
    };
  }, [pdfDocument, pageNumber, rotations]);

  async function exportEditedPdf() {
    if (!file || !pdfDocument || exportBusy) return;
    setError("");
    setExportBusy(true);
    setStatus("Preparing your edited PDF in this browser…");
    try {
      const order = pageOrder.trim() ? parsePdfPageExpression(pageOrder, pdfDocument.numPages) : Array.from({ length: pdfDocument.numPages }, (_, index) => index + 1);
      const removed = new Set(pagesToRemove.trim() ? parsePdfPageExpression(pagesToRemove, pdfDocument.numPages, { emptyMeansAll: false }) : []);
      const selectedPages = order.filter(page => !removed.has(page));
      if (!selectedPages.length) throw new Error("Your edits would remove every page. Keep at least one page in the exported PDF.");
      const { PDFDocument, degrees } = await import("pdf-lib");
      const source = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
      const output = await PDFDocument.create();
      const copiedPages = await output.copyPages(source, selectedPages.map(page => page - 1));
      copiedPages.forEach((page, index) => {
        const additionalRotation = Number(rotations[selectedPages[index]]) || 0;
        if (additionalRotation) {
          const currentRotation = Number(page.getRotation()?.angle) || 0;
          page.setRotation(degrees((currentRotation + additionalRotation) % 360));
        }
        output.addPage(page);
      });
      try { if (source.getTitle()) output.setTitle(source.getTitle()); } catch {}
      try { if (source.getSubject()) output.setSubject(source.getSubject()); } catch {}
      const bytes = await output.save();
      if (!bytes?.byteLength || bytes.byteLength > 80 * 1024 * 1024) throw new Error("The edited PDF exceeded the 80 MiB output limit.");
      const blob = new Blob([bytes], { type: "application/pdf" });
      const url = makeObjectUrl(blob);
      const filename = safePdfFilename(`${file.name.replace(/\.pdf$/i, "")}-edited.pdf`);
      setExportArtifact(current => { if (current?.url) revokeObjectUrl(current.url); return { url, filename, size: bytes.byteLength, pageCount: selectedPages.length }; });
      setStatus(`Edited PDF ready · ${selectedPages.length} pages · ${fileSizeLabel(bytes.byteLength)}. The original file was not changed.`);
    } catch (reason) {
      setStatus("");
      setError(String(reason?.message || "The PDF could not be edited in this browser."));
    } finally {
      setExportBusy(false);
    }
  }

  async function downloadAiArtifact(artifact) {
    setError("");
    if (isServerStoredPdfArtifact(artifact) && !privateArtifactDownloadsAvailable) {
      setError("Secure AI artifact downloads need a verified account and available artifact service. Local PDF exports remain available.");
      return;
    }
    try {
      const blob = isServerStoredPdfArtifact(artifact)
        ? await fetchVerifiedServerPdf(artifact)
        : artifactBlob(artifact);
      const url = makeObjectUrl(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = safePdfFilename(artifact.filename);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => revokeObjectUrl(url), 30_000);
    } catch (reason) {
      if (reason?.code === "AUTH_REQUIRED") {
        handleSessionExpired();
        return;
      }
      setError(String(reason?.message || "The AI-generated PDF could not be downloaded."));
    }
  }

  async function askAi(event) {
    event?.preventDefault?.();
    if (!aiRequestAvailable || !account) {
      setError("AI requests need a verified account and available service. Local PDF tools remain available.");
      if (authState === "guest") reportClientIssue("pdf_studio", "account_required");
      return;
    }
    const prompt = draft.trim();
    if (!prompt || prompt.length > 8_000 || aiBusy || loadBusy) return;
    setError("");
    let attachments = [];
    if (pdfDocument && file) {
      let selectedPages;
      try { selectedPages = parsePdfPageExpression(pageRange, pdfDocument.numPages); }
      catch (reason) { setError(String(reason?.message || "Choose valid PDF pages.")); return; }
      const context = buildPdfTextAttachments(file.name, pageTexts, selectedPages, textClipped);
      attachments = context.attachments;
      if (!attachments.length) {
        setError("No selectable text was found in the chosen pages. Scanned-image PDFs are not OCR-processed in this Studio; try selecting a text-based PDF or use Nish AI Chat’s image attachment for a page screenshot.");
        return;
      }
      if (context.clipped) setStatus(`AI context is bounded to 24,000 extracted characters from the selected ${selectedPages.length} pages.`);
    }

    const nextUserMessage = { id: makeId(), role: "user", content: prompt };
    const assistantId = makeId();
    const currentMessages = [...messages, nextUserMessage].slice(-24).map(({ role, content }) => ({ role, content }));
    const history = currentMessages.slice(-20);
    const controller = new AbortController();
    const requestAccountGeneration = accountGenerationRef.current;
    requestAbortRef.current = controller;
    setMessages(current => [...current, nextUserMessage, { id: assistantId, role: "assistant", content: "", artifacts: [] }].slice(-24));
    setDraft("");
    setAiBusy(true);
    setStatus(pdfDocument ? "Asking AI about the selected PDF text…" : "Working on your PDF request…");
    let accumulated = "";
    let completed = false;
    let streamError = "";

    try {
      const response = await fetch(PDF_STUDIO_CHAT_URL, {
        method: "POST",
        cache: "no-store",
        signal: controller.signal,
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({
          messages: history,
          currentUserRequest: prompt,
          artifactRequestId: globalThis.crypto?.randomUUID?.() || "",
          ...(attachments.length ? { attachments } : {}),
        }),
      });
      if (response.status === 401) {
        handleSessionExpired();
        return;
      }
      if (!response.ok) {
        if (response.status >= 500) reportClientIssue("pdf_studio", "ai_unavailable");
        const payload = await response.json().catch(() => null);
        throw new Error(response.status >= 500 ? "AI service is temporarily unavailable. Local PDF tools are still available." : String(payload?.error || payload?.message || `The AI request failed (HTTP ${response.status}).`));
      }
      resolveClientIssue("pdf_studio", "ai_unavailable");
      resolveClientIssue("ai_chat", "service_unavailable");
      await readSseEvents(response, event => {
        if (requestAccountGeneration !== accountGenerationRef.current || controller.signal.aborted) return;
        if (event.type === "content" && typeof event.delta === "string") accumulated += event.delta;
        else if (event.type === "delta" && typeof event.text === "string") accumulated += event.text;
        else if (event.type === "error") { streamError = "The AI response could not complete. Local PDF actions remain available."; reportClientIssue("pdf_studio", "ai_unavailable"); }
        else if (event.type === "done") completed = true;
        else if (event.type === "handoff") streamError = "This request needs a browser-only workspace tool. Open the main Nish AI Chat to continue that task.";
        else if (event.type === "artifact" && event.artifact?.mediaType === "application/pdf") {
          const artifact = event.artifact;
          setMessages(current => current.map(message => message.id === assistantId
            ? { ...message, artifacts: [...(Array.isArray(message.artifacts) ? message.artifacts : []), artifact].slice(0, 4) }
            : message));
        }
        if (event.type === "content" || event.type === "delta") {
          setMessages(current => current.map(message => message.id === assistantId ? { ...message, content: accumulated } : message));
        }
      });
      if (streamError) throw new Error(streamError);
      if (!completed) throw new Error("The AI stream ended before it completed. Retry your request.");
      setStatus("AI response complete.");
    } catch (reason) {
      if (requestAccountGeneration !== accountGenerationRef.current) return;
      if (reason?.name !== "AbortError") {
        setError(String(reason?.message || "The AI request failed. Please try again."));
        setStatus("");
      } else setStatus("AI request stopped.");
      if (accumulated) setMessages(current => current.map(message => message.id === assistantId ? { ...message, content: accumulated } : message));
    } finally {
      if (requestAbortRef.current === controller) requestAbortRef.current = null;
      setAiBusy(false);
    }
  }

  function rotateCurrentPage(amount) {
    if (!pdfDocument) return;
    setRotations(current => ({ ...current, [pageNumber]: ((Number(current[pageNumber]) || 0) + amount + 360) % 360 }));
  }

  const aiFallbackMode = authState === "checking" ? "loading" : authState === "guest" ? "guest" : aiRequestAvailable ? "" : "offline";
  const aiFallbackDescription = authState === "checking"
    ? "Local PDF actions are available while account access is checked for optional AI features."
    : authState === "guest"
      ? "Open, preview, reorder, remove, and export PDF pages locally without an account. AI requests need a verified session."
      : "AI requests are paused. Open, preview, edit, and export local PDFs in this browser; stored artifact downloads remain available only while account and artifact services are verified.";

  return <main className="ai-pdf-page">
    <header className="ai-pdf-header">
      <a className="ai-pdf-brand" href="/nishaichat"><span aria-hidden="true">▧</span><span><b>Nish AI PDF Studio</b><small>PRIVATE · LOCAL PDF WORKSPACE</small></span></a>
      <div className="ai-pdf-header-actions"><a href="/nishaichat">Back to Nish AI Chat</a>{account ? <AccountMenu user={account} currentProduct="Nish AI PDF Studio" /> : <a className="ai-pdf-sign-in-link" href="/nishaichat/login?next=%2Fnishaichat%2Fpdf-studio">Sign in for AI</a>}</div>
    </header>

    <section className="ai-pdf-intro">
      <div><span className="ai-pdf-eyebrow">PDF STUDIO</span><h1>Review, edit, and ask AI.</h1><p>PDF pages stay in this browser. When you ask AI about a document, only bounded text extracted from the page range you choose is sent.</p></div>
      <span className="ai-pdf-shield" aria-hidden="true">✧</span>
    </section>

    {aiFallbackMode && <ProductionAvailabilityState
      compact
      mode={aiFallbackMode}
      product="PDF Studio AI"
      title={authState === "checking" ? "Local tools are ready" : authState === "guest" ? "PDF tools work without signing in" : "AI service is paused"}
      description={aiFallbackDescription}
      note="AI requests are disabled until service access is verified. Local PDF files and edits stay in this browser; no database or Aiven fallback is used."
      icon="▤"
      links={authState === "guest" ? [{ href: "/nishaichat/login?next=%2Fnishaichat%2Fpdf-studio", label: "Sign in for AI" }, { href: "/home/productions", label: "Browse public tools" }] : aiFallbackMode === "offline" ? [{ href: FREE_AI_PAGE_PATH, label: "Open public Free AI" }, { href: "/home/productions", label: "Browse public tools" }] : []}
      onRetry={aiFallbackMode === "offline" ? () => { clearClientIssue("account", "session_unavailable"); clearClientIssue("ai_chat", "service_unavailable"); clearClientIssue("pdf_studio", "ai_unavailable"); location.reload(); } : undefined}
    />}
    {aiArtifactsUnavailable && <ProductionAvailabilityState
      compact
      mode="offline"
      product="Private AI artifacts"
      title="Stored artifact service is unavailable"
      description="Downloads of server-stored PDFs are paused. Local PDF files and exports remain available in this browser."
      note="No stored artifact bytes are fetched or copied into local storage while this issue is active."
      icon="▧"
      retryLabel="Allow retry on next download"
      onRetry={() => clearClientIssue("ai_artifacts", "service_unavailable")}
    />}

    {error && <div className="ai-pdf-alert" role="alert"><span>{error}</span><button type="button" onClick={() => setError("")}>Dismiss</button></div>}
    {status && <div className="ai-pdf-status" role="status">{status}</div>}

    <div className="ai-pdf-layout">
      <section className="ai-pdf-main-column">
        <section className="ai-pdf-panel ai-pdf-source-panel">
          <div className="ai-pdf-panel-heading"><div><span className="ai-pdf-eyebrow">LOCAL SOURCE</span><h2>{file ? file.name : "Open a PDF"}</h2></div><span className="ai-pdf-file-pill">PDF · max {fileSizeLabel(MAX_PDF_BYTES)}</span></div>
          <input ref={fileInputRef} className="ai-pdf-hidden-file" type="file" accept="application/pdf,.pdf" onChange={handleFileChange} />
          {!file ? <button className="ai-pdf-dropzone" type="button" disabled={loadBusy} onClick={() => fileInputRef.current?.click()}>
            <span aria-hidden="true">＋</span><b>{loadBusy ? "Opening PDF locally…" : "Choose a PDF from this device"}</b><small>Up to 40 MiB and 250 pages · original bytes are never uploaded by PDF Studio</small>
          </button> : <div className="ai-pdf-source-meta"><span>{fileSizeLabel(file.size)} · {pdfDocument?.numPages || 0} pages</span><button type="button" disabled={loadBusy || aiBusy} onClick={() => fileInputRef.current?.click()}>Replace PDF</button></div>}
        </section>

        {pdfDocument && <>
          <section className="ai-pdf-panel ai-pdf-preview-panel">
            <div className="ai-pdf-panel-heading"><div><span className="ai-pdf-eyebrow">PAGE PREVIEW</span><h2>Page {pageNumber} of {pdfDocument.numPages}</h2></div><div className="ai-pdf-page-nav"><button type="button" aria-label="Previous PDF page" disabled={pageNumber <= 1 || renderBusy} onClick={() => setPageNumber(page => Math.max(1, page - 1))}>‹</button><button type="button" aria-label="Next PDF page" disabled={pageNumber >= pdfDocument.numPages || renderBusy} onClick={() => setPageNumber(page => Math.min(pdfDocument.numPages, page + 1))}>›</button></div></div>
            <div className="ai-pdf-canvas-stage" aria-busy={renderBusy}>{renderBusy && <span className="ai-pdf-rendering"><span className="ai-pdf-spinner" />Rendering…</span>}<canvas ref={canvasRef} aria-label={`Preview of PDF page ${pageNumber}`} />{!renderBusy && !canvasRef.current?.width && <p>Page preview is loading…</p>}</div>
            <div className="ai-pdf-rotate-actions"><span>Rotate current page locally</span><button type="button" onClick={() => rotateCurrentPage(-90)}>↶ 90°</button><button type="button" onClick={() => rotateCurrentPage(90)}>↷ 90°</button></div>
          </section>

          <section className="ai-pdf-panel ai-pdf-edit-panel">
            <div className="ai-pdf-panel-heading"><div><span className="ai-pdf-eyebrow">PAGE EDITS</span><h2>Reorder or remove pages</h2></div><span className="ai-pdf-file-pill">Original stays unchanged</span></div>
            <label>New page order <small>Comma-separated pages and ranges; leave blank to keep the original order.</small><input value={pageOrder} onChange={event => setPageOrder(event.target.value)} placeholder="e.g. 3, 1, 2, 4-6" maxLength={1_000} /></label>
            <label>Remove pages <small>Optional pages to omit from the exported copy.</small><input value={pagesToRemove} onChange={event => setPagesToRemove(event.target.value)} placeholder="e.g. 2, 5-7" maxLength={1_000} /></label>
            <div className="ai-pdf-edit-footer"><small>Changes are applied locally to a new PDF. Existing annotations or interactive forms may not survive page-copy edits.</small><button type="button" disabled={exportBusy || loadBusy} onClick={() => void exportEditedPdf()}>{exportBusy ? "Preparing…" : "Export edited PDF"}</button></div>
            {exportArtifact && <div className="ai-pdf-download-card"><span aria-hidden="true">▧</span><div><b>{exportArtifact.filename}</b><small>{exportArtifact.pageCount} pages · {fileSizeLabel(exportArtifact.size)} · saved locally</small></div><a href={exportArtifact.url} download={exportArtifact.filename}>Download</a></div>}
          </section>
        </>}

        {!pdfDocument && <section className="ai-pdf-panel ai-pdf-studio-start"><span className="ai-pdf-eyebrow">NO FILE REQUIRED</span><h2>Use AI to create a new PDF</h2><p>Ask for a PDF deliverable in the assistant below and it will build a designed PDF file you can securely download.</p><button type="button" disabled={!aiRequestAvailable} onClick={() => setDraft("Create a one-page PDF about ")}>Start a new PDF request</button></section>}
      </section>

      <aside className="ai-pdf-ai-column">
        <section className="ai-pdf-panel ai-pdf-ai-panel">
          <div className="ai-pdf-panel-heading"><div><span className="ai-pdf-eyebrow">AI ASSISTANT</span><h2>{pdfDocument ? "Ask about this PDF" : "Create or plan a PDF"}</h2></div><button className="ai-pdf-clear-chat" type="button" disabled={aiBusy || !messages.length} onClick={() => { setMessages([]); setError(""); }}>Clear</button></div>
          {pdfDocument && <div className="ai-pdf-context-control"><label>Pages to send for AI context<input value={pageRange} onChange={event => setPageRange(event.target.value)} placeholder="all or 1-4, 8" maxLength={1_000} /></label><small>Only text is sent · up to 24,000 characters · no OCR for scanned pages</small></div>}
          <div className="ai-pdf-chat" aria-live="polite">
            {!messages.length && <div className="ai-pdf-chat-empty"><span aria-hidden="true">✧</span><b>{pdfDocument ? "Your document stays local" : "Your PDF assistant is ready"}</b><p>{pdfDocument ? "Ask for a summary, a key date, a plain-language explanation, or a specific detail from the selected pages." : "Describe the PDF you want created, or open a local PDF to ask questions and edit its pages."}</p></div>}
            {messages.map(message => <article className={`ai-pdf-message ${message.role}`} key={message.id}><b>{message.role === "user" ? "You" : "Nish AI"}</b>{message.content && <div className="ai-pdf-message-text">{message.content}</div>}{(message.artifacts || []).map((artifact, index) => <div className="ai-pdf-download-card" key={`${artifact.id || artifact.filename}-${index}`}><span aria-hidden="true">▧</span><div><b>{artifact.filename || "AI-generated PDF"}</b><small>{Number(artifact.pageCount) > 0 ? `${artifact.pageCount} pages · ` : ""}{Number(artifact.size) > 0 ? fileSizeLabel(artifact.size) : "PDF artifact"}</small></div><button type="button" disabled={isServerStoredPdfArtifact(artifact) && !privateArtifactDownloadsAvailable} onClick={() => void downloadAiArtifact(artifact)}>Download</button></div>)}</article>)}
            {aiBusy && <div className="ai-pdf-ai-working"><span className="ai-pdf-spinner" />Nish AI is working…<button type="button" onClick={() => requestAbortRef.current?.abort()}>Stop</button></div>}
          </div>
          <form className="ai-pdf-composer" onSubmit={askAi}>
            <textarea value={draft} onChange={event => setDraft(event.target.value)} maxLength={8_000} rows={4} disabled={aiBusy || !aiRequestAvailable} placeholder={pdfDocument ? "Ask a question about the selected PDF pages…" : "Describe a PDF you want Nish AI to create…"} />
            <div><small>{draft.length.toLocaleString()} / 8,000</small><button type="submit" disabled={!draft.trim() || aiBusy || loadBusy || !aiRequestAvailable}>{aiBusy ? "Working…" : "Ask Nish AI"}</button></div>
          </form>
          <p className="ai-pdf-privacy-note">Untrusted PDF text is used only for this request. The source PDF is not saved to chat history or uploaded to a server.</p>
        </section>
      </aside>
    </div>

    <footer className="ai-pdf-footer"><a href="/nishaichat">← Back to chat</a><span>PDF text extraction and page edits run in your browser.</span><LegalPolicyLinks /></footer>
  </main>;
}
