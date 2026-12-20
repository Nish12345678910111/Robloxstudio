import React, { useEffect, useRef, useState } from "react";
import { usePageMeta } from "./usePageMeta.js";
import { normalizePinnedArtifactFiles } from "./nish-ai-chat-files.js";
import { FREE_AI_API_PATH, FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_CATALOG, FREE_AI_MODEL_DOCUMENT_PATH, FREE_AI_MODEL_IDS, FREE_AI_RANDOM_MODEL, getFreeAIPlaygroundModelSelection } from "./free-ai-models.js";
import { FREE_AI_PAGE_META } from "./free-ai-seo.js";
import { createToolMarkupStreamParser } from "./nish-ai-tool-markup.js";
import "./free-ai.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const API_PATH = FREE_AI_API_PATH;
const MAX_MESSAGES = 64;
const MAX_MESSAGE_CHARS = 8_000;
const MAX_CONTEXT_CHARS = 80_000;
const FREE_AI_MODEL_OPTIONS = Object.freeze([
  Object.freeze({
    id: FREE_AI_RANDOM_MODEL,
    label: "Random · model pool",
    description: "Rotates through available choices and tries another if one cannot respond.",
  }),
  ...FREE_AI_MODEL_CATALOG,
]);
const FREE_AI_TOOL_LABELS = Object.freeze({
  search_web: "Search the web", browse_public_page: "Read a public page", fetch_public_json: "Fetch public JSON",
  calculate: "Calculate", calculate_loan_estimate: "Estimate a loan payment", compare_unit_prices: "Compare unit prices",
  convert_units: "Convert units", get_current_time: "Check the time", get_current_weather: "Check current weather",
  get_location_info: "Look up location details", get_exchange_rate: "Check an exchange rate", get_air_quality: "Check air quality",
  get_sun_times: "Check sunrise and sunset", get_crypto_price: "Check a crypto price", get_recent_earthquakes: "Check recent earthquakes",
  get_iss_location: "Check the space station location", create_text_file: "Create a text file", create_docx_file: "Create a Word document",
  create_invoice_file: "Create an invoice", create_odt_file: "Create an ODT document", create_pptx_file: "Create a presentation",
  create_epub_file: "Create an EPUB book", create_pdf_file: "Create a PDF", svg_to_pdf: "Convert SVG to PDF",
  create_json_file: "Create a JSON file", create_csv_file: "Create a CSV file", create_xlsx_file: "Create a spreadsheet",
  create_svg_image: "Create an SVG illustration", pin_file_for_delivery: "Prepare files for download",
  analyze_attached_image: "Analyze the attached image", understand_video: "Analyze video frames",
  string_similarity: "Compare text", words_to_number: "Convert words to a number", regex_generate_from_examples: "Draft a regex pattern",
  matrix_operations: "Calculate a matrix", prime_check: "Check a prime number", prime_factorize: "Factor an integer",
  gcd_lcm: "Calculate GCD and LCM", env_var_name_validate: "Check a variable name", lorem_ipsum_code: "Create placeholder comments",
  markdown_lint: "Check Markdown style", swot_analysis_draft: "Organize SWOT notes", pricing_tier_compare: "Compare pricing tiers",
  email_subject_line_suggest: "Suggest email subjects", risk_register_draft: "Structure a risk register",
  okr_draft_assist: "Format OKRs", customer_persona_draft: "Organize persona evidence",
  elevator_pitch_draft: "Draft an elevator pitch", competitive_feature_matrix: "Build a feature matrix",
});
function freeAIToolLabel(name) {
  return FREE_AI_TOOL_LABELS[String(name || "")] || "Tool step";
}

function modelOptionDomId(modelId) {
  return `free-ai-model-option-${String(modelId).replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

const EXAMPLE_REQUEST = JSON.stringify({
  model: FREE_AI_RANDOM_MODEL,
  messages: [{ role: "user", content: "Explain how a rainbow forms in three short bullet points." }],
  currentUserRequest: "Explain how a rainbow forms in three short bullet points.",
}, null, 2);

function downloadArtifact(artifact) {
  if (!artifact || typeof artifact.content !== "string") return;
  let blob;
  if (artifact.encoding === "base64") {
    const binary = atob(artifact.content);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    blob = new Blob([bytes], { type: artifact.mediaType || "application/octet-stream" });
  } else {
    blob = new Blob([artifact.content], { type: artifact.mediaType || "text/plain;charset=utf-8" });
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = String(artifact.filename || "free-ai-download").replace(/[\\/\u0000-\u001f\u007f]/g, "_").slice(0, 120);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const field = document.createElement("textarea");
  field.value = value;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  if (!copied) throw new Error("Clipboard access is unavailable in this browser.");
}

function eventPayload(block) {
  const data = block.split(/\r?\n/)
    .filter(line => line.startsWith("data:"))
    .map(line => line.slice(5).trimStart())
    .join("\n");
  if (!data) return null;
  try { return JSON.parse(data); } catch { return null; }
}

export default function FreeAIPage() {
  usePageMeta(FREE_AI_PAGE_META);
  const [turns, setTurns] = useState([]);
  const [draft, setDraft] = useState("");
  const [selectedModel, setSelectedModel] = useState(FREE_AI_RANDOM_MODEL);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [activeModelIndex, setActiveModelIndex] = useState(0);
  const [retryPrompt, setRetryPrompt] = useState("");
  const abortRef = useRef(null);
  const modelPickerRef = useRef(null);
  const modelSearchRef = useRef(null);
  const endpoint = `${window.location.origin}${API_PATH}`;
  const curlExample = `curl --no-buffer --silent --show-error \\\n  -H "Content-Type: application/json" \\\n  --data '${EXAMPLE_REQUEST.replaceAll("'", "'\\''")}' \\\n  "${endpoint}"`;
  const selectedModelOption = FREE_AI_MODEL_OPTIONS.find(option => option.id === selectedModel) || FREE_AI_MODEL_OPTIONS[0];
  const searchTerm = modelSearch.trim().toLocaleLowerCase();
  const filteredModelOptions = FREE_AI_MODEL_OPTIONS.filter(option =>
    `${option.label} ${option.id} ${option.description}`.toLocaleLowerCase().includes(searchTerm));
  const remainingMessages = MAX_MESSAGES - turns.length;
  const openModelPicker = () => {
    const selectedIndex = FREE_AI_MODEL_OPTIONS.findIndex(option => option.id === selectedModel);
    setModelSearch("");
    setActiveModelIndex(Math.max(0, selectedIndex));
    setModelPickerOpen(true);
  };
  const selectModel = modelId => {
    setSelectedModel(modelId);
    setModelSearch("");
    setModelPickerOpen(false);
    modelSearchRef.current?.blur();
  };
  const handleModelSearchKeyDown = event => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!modelPickerOpen) {
        openModelPicker();
        return;
      }
      setActiveModelIndex(current => filteredModelOptions.length ? Math.min(filteredModelOptions.length - 1, Math.max(0, current + 1)) : -1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!modelPickerOpen) {
        openModelPicker();
        return;
      }
      setActiveModelIndex(current => filteredModelOptions.length ? Math.max(0, Math.min(filteredModelOptions.length - 1, current - 1)) : -1);
    } else if (event.key === "Home" && modelPickerOpen && filteredModelOptions.length) {
      event.preventDefault();
      setActiveModelIndex(0);
    } else if (event.key === "End" && modelPickerOpen && filteredModelOptions.length) {
      event.preventDefault();
      setActiveModelIndex(filteredModelOptions.length - 1);
    } else if (event.key === "Enter" && modelPickerOpen) {
      event.preventDefault();
      const option = filteredModelOptions[activeModelIndex];
      if (option) selectModel(option.id);
    } else if (event.key === "Escape" && modelPickerOpen) {
      event.preventDefault();
      setModelPickerOpen(false);
      setModelSearch("");
    }
  };
  useEffect(() => () => {
    const current = abortRef.current;
    abortRef.current = null;
    current?.abort();
  }, []);
  useEffect(() => {
    if (!modelPickerOpen) return undefined;
    const closeOnOutsidePointer = event => {
      if (!modelPickerRef.current?.contains(event.target)) {
        setModelPickerOpen(false);
        setModelSearch("");
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [modelPickerOpen]);
  const send = async (event, options = {}) => {
    event?.preventDefault();
    const { promptOverride = "", modelOverride = selectedModel, retryFailed = false } = options;
    const prompt = String(promptOverride || draft).trim();
    if (!prompt || busy) return;
    const baseTurns = retryFailed ? turns.slice(0, Math.max(0, turns.length - 2)) : turns;
    const baseHistory = baseTurns.map(({ role, content }) => ({ role, content }));
    const baseCharacters = baseHistory.reduce((total, message) => total + message.content.length, 0);
    const baseRemainingMessages = MAX_MESSAGES - baseHistory.length;
    if (prompt.length > MAX_MESSAGE_CHARS) {
      setError(`A single message is limited to ${MAX_MESSAGE_CHARS.toLocaleString()} characters.`);
      return;
    }
    if (baseRemainingMessages < 2 || baseCharacters + prompt.length > MAX_CONTEXT_CHARS) {
      setError("This temporary conversation has reached its context limit. Start a new chat to continue.");
      return;
    }

    const modelForRequest = modelOverride;
    let modelSelection;
    try { modelSelection = getFreeAIPlaygroundModelSelection(modelForRequest); }
    catch (reason) { setError(reason?.message || "Choose a listed model ID or random:free."); return; }
    const nextHistory = [...baseHistory, { role: "user", content: prompt }];
    const assistantIndex = baseTurns.length + 1;
    setTurns([...baseTurns, { role: "user", content: prompt }, { role: "assistant", content: "", artifacts: [], tools: [] }]);
    if (retryFailed) setSelectedModel(modelForRequest);
    if (!retryFailed) setDraft("");
    setError("");
    setRetryPrompt("");
    setModelPickerOpen(false);
    setModelSearch("");
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const updateAssistant = updater => {
      if (abortRef.current !== controller) return;
      setTurns(current => current.map((turn, index) => {
        if (index !== assistantIndex) return turn;
        return typeof updater === "function" ? updater(turn) : { ...turn, ...updater };
      }));
    };
    const createDisplayMarkupParser = () => createToolMarkupStreamParser(text => {
      if (text) updateAssistant(current => ({ ...current, content: current.content + text }));
    });
    let displayMarkupParser = createDisplayMarkupParser();
    const restartDisplayMarkupParser = () => {
      displayMarkupParser.finish();
      displayMarkupParser = createDisplayMarkupParser();
    };

    try {
      const response = await fetch(API_PATH, {
        method: "POST",
        credentials: "omit",
        signal: controller.signal,
        headers: { "content-type": "application/json", accept: "text/event-stream, application/json" },
        body: JSON.stringify({ ...modelSelection, messages: nextHistory, currentUserRequest: prompt }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(String(payload.error || `Request failed (${response.status}).`));
      }
      if (!response.body) throw new Error("The response stream was empty. Please retry.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError = "";
      let terminal = false;
      const requestArtifactEvents = new Map();
      const handleEvent = payload => {
        if (!payload || typeof payload.type !== "string") return;
        if (payload.type === "content" && typeof payload.delta === "string") {
          displayMarkupParser.push(payload.delta);
        } else if (payload.type === "model" && typeof payload.modelId === "string" && FREE_AI_MODEL_IDS.includes(payload.modelId)) {
          updateAssistant(current => ({ ...current, modelId: payload.modelId }));
        } else if (payload.type === "checkpoint" || payload.type === "reset") {
          restartDisplayMarkupParser();
        } else if (payload.type === "artifact" && payload.artifact && typeof payload.artifact.content === "string") {
          const id = typeof payload.artifact.id === "string" ? payload.artifact.id : "";
          if (id) {
            requestArtifactEvents.set(id, payload.artifact);
            if (requestArtifactEvents.size > 64) requestArtifactEvents.delete(requestArtifactEvents.keys().next().value);
          }
        } else if (payload.type === "pinned_files" && Array.isArray(payload.files)) {
          const confirmed = normalizePinnedArtifactFiles(payload.files, [...requestArtifactEvents.values()]);
          const delivered = confirmed.flatMap(file => {
            const artifact = requestArtifactEvents.get(file.id);
            return artifact && typeof artifact.content === "string" ? [{ ...artifact, isPinned: true }] : [];
          });
          if (delivered.length) updateAssistant(current => {
            const existing = Array.isArray(current.artifacts) ? current.artifacts : [];
            const merged = new Map(existing.map(artifact => [artifact.id, artifact]));
            for (const artifact of delivered) merged.set(artifact.id, artifact);
            return { ...current, artifacts: [...merged.values()].slice(-20) };
          });
        } else if (payload.type === "tool" && typeof payload.name === "string") {
          updateAssistant(current => ({
            ...current,
            tools: [...(current.tools || []), { name: payload.name, state: String(payload.state || "complete"), summary: String(payload.summary || "").slice(0, 180) }],
          }));
        } else if (payload.type === "tools_used" && Array.isArray(payload.tools)) {
          updateAssistant(current => ({ ...current, tools: payload.tools.slice(0, 24).map(tool => ({
            name: String(tool?.name || "tool").slice(0, 80),
            state: String(tool?.status || "complete").slice(0, 24),
            summary: String(tool?.summary || "").slice(0, 180),
          })) }));
        } else if (payload.type === "error") {
          streamError = String(payload.error || "The AI service could not complete this request.");
          terminal = true;
        } else if (payload.type === "done") {
          terminal = true;
        }
      };
      const dispatchBlock = block => {
        const payload = eventPayload(block);
        if (payload) handleEvent(payload);
      };

      try {
        while (!terminal) {
          const { value, done } = await reader.read();
          buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
          let boundary;
          while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
            const block = buffer.slice(0, boundary);
            const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)[0];
            buffer = buffer.slice(boundary + separator.length);
            dispatchBlock(block);
            if (terminal) break;
          }
          if (done) {
            if (buffer.trim()) dispatchBlock(buffer);
            break;
          }
        }
      } finally {
        displayMarkupParser.finish();
      }
      if (terminal) {
        try { await reader.cancel(); } catch {}
      }
      try { reader.releaseLock(); } catch {}
      if (streamError) throw new Error(streamError);
      updateAssistant(current => current.content.trim() ? current : { ...current, content: "The request finished without a text response." });
    } catch (reason) {
      if (abortRef.current !== controller) return;
      if (reason?.name !== "AbortError") {
        const message = String(reason?.message || "The request failed. Please try again.");
        setError(message);
        setRetryPrompt(prompt);
        updateAssistant(current => current.content ? current : { ...current, content: "I couldn't complete that request. Check the notice below and try again." });
      } else {
        updateAssistant(current => current.content ? current : { ...current, content: "Request cancelled." });
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  };

  const reset = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setTurns([]);
    setDraft("");
    setError("");
    setRetryPrompt("");
    setModelPickerOpen(false);
    setModelSearch("");
    setBusy(false);
  };

  const copy = async (label, value) => {
    try {
      await copyText(value);
      setCopied(label);
      window.setTimeout(() => setCopied(current => current === label ? "" : current), 1_800);
    } catch (reason) { setError(reason?.message || "Could not copy text."); }
  };

  return <main id="top" className="free-ai-page">
    <header className="free-ai-nav">
      <a className="free-ai-brand" href="/home" aria-label="Nish Productions home"><span className="free-ai-mark">N</span><span>Nish AI <small>Free access</small></span></a>
      <nav className="free-ai-nav-actions" aria-label="Free AI navigation"><a className="free-ai-nav-link" href={FREE_AI_DOCUMENTS_PATH}>Documents <span aria-hidden="true">↗</span></a><a className="free-ai-nav-link" href="#api">API guide <span aria-hidden="true">↘</span></a><a className="free-ai-nav-link" href={FREE_AI_MODEL_DOCUMENT_PATH}>Model IDs <span aria-hidden="true">↗</span></a></nav>
    </header>

    <section className="free-ai-hero">
      <div className="free-ai-eyebrow"><i /> NO ACCOUNT REQUIRED</div>
      <h1>Ideas in.<br /><em>Answers out.</em></h1>
      <p>A public, stateless AI chat and JSON API for quick questions, research, calculations, and generated files. No password or phone number required.</p>
      <div className="free-ai-hero-actions"><a className="free-ai-button" href="#try">Try a prompt <span aria-hidden="true">↓</span></a><a className="free-ai-text-link" href="#api">Read the API guide</a><a className="free-ai-text-link" href={FREE_AI_MODEL_DOCUMENT_PATH}>View model IDs</a></div>
      <div className="free-ai-hero-orb" aria-hidden="true"><span>✳</span></div>
    </section>

    <section className="free-ai-feature-grid" aria-label="Capabilities">
      <article><span>01 / THINK</span><h2>Work through questions</h2><p>Get explanations, writing help, summaries, calculations, and step-by-step problem solving.</p></article>
      <article><span>02 / EXPLORE</span><h2>Look up public information</h2><p>Ask for current facts, public-page research, and supported live data. Verify important details from the returned sources.</p></article>
      <article><span>03 / CREATE</span><h2>Build downloadable files</h2><p>Request supported text and document formats, spreadsheets, PDFs, or original SVG illustrations. Artifacts arrive in the stream for you to download.</p></article>
      <article><span>04 / UNDERSTAND</span><h2>Use supplied context</h2><p>Include bounded text or workspace context in a request; image and sampled-video understanding may be available when the service supports it.</p></article>
    </section>

    <section className="free-ai-playground" id="try">
      <div className="free-ai-section-heading"><div><span className="free-ai-kicker">A SMALL, PRIVATE-TO-THIS-TAB PLAYGROUND</span><h2>Try it now</h2></div><button type="button" className="free-ai-reset" onClick={reset} disabled={!turns.length && !busy}>New chat <span aria-hidden="true">↺</span></button></div>
      <div className="free-ai-chat-card">
        {!turns.length && <div className="free-ai-empty"><div className="free-ai-spark">✳</div><h3>What would you like to figure out?</h3><p>Send a prompt to start. This tab keeps the conversation only while it remains open.</p><div className="free-ai-suggestions"><button type="button" onClick={() => setDraft("Explain one useful way to reduce household food waste.")}>Explain a topic</button><button type="button" onClick={() => setDraft("Give me a simple checklist for planning a one-day city trip.")}>Make a checklist</button></div></div>}
        <div className="free-ai-messages" aria-live="polite">
          {turns.map((turn, index) => <article key={`${index}-${turn.role}`} className={`free-ai-message ${turn.role}`}>
            <div className="free-ai-message-label">{turn.role === "user" ? "YOU" : "NISH AI"}</div>
            <div className="free-ai-message-content">{turn.content || (busy && index === turns.length - 1 ? <span className="free-ai-thinking"><i /><i /><i /> Thinking</span> : null)}</div>
            {turn.modelId && <small className="free-ai-model-used">Model ID used: <code>{turn.modelId}</code></small>}
            {turn.tools?.length > 0 && <details className="free-ai-tool-details"><summary>{turn.tools.length} tool {turn.tools.length === 1 ? "step" : "steps"}</summary><ul>{turn.tools.map((tool, toolIndex) => <li key={`${tool.name}-${toolIndex}`}><b>{freeAIToolLabel(tool.name)}</b>{tool.summary ? ` · ${tool.summary}` : ""}</li>)}</ul></details>}
            {turn.artifacts?.length > 0 && <div className="free-ai-artifacts"><strong>Created files</strong>{turn.artifacts.map((artifact, artifactIndex) => <button type="button" key={`${artifact.filename}-${artifactIndex}`} onClick={() => downloadArtifact(artifact)}><span aria-hidden="true">⇩</span>{artifact.filename || "Download file"}<small>{artifact.mediaType || "file"}</small></button>)}</div>}
          </article>)}
        </div>
        {error && <div className="free-ai-error" role="alert"><p>{error}</p>{retryPrompt && !busy && <button type="button" onClick={() => { void send(undefined, { promptOverride: retryPrompt, modelOverride: FREE_AI_RANDOM_MODEL, retryFailed: true }); }}>Retry with automatic free models</button>}</div>}
        <form className="free-ai-composer" onSubmit={send}>
          <div className="free-ai-model-picker">
            <label htmlFor="free-ai-model-search">Model</label>
            <div className="free-ai-model-control" ref={modelPickerRef}>
              <input
                ref={modelSearchRef}
                id="free-ai-model-search"
                type="search"
                role="combobox"
                aria-autocomplete="list"
                aria-haspopup="listbox"
                aria-expanded={modelPickerOpen}
                aria-controls="free-ai-model-options"
                aria-activedescendant={modelPickerOpen && filteredModelOptions[activeModelIndex] ? modelOptionDomId(filteredModelOptions[activeModelIndex].id) : undefined}
                aria-describedby="free-ai-model-note"
                autoComplete="off"
                autoCorrect="off"
                spellCheck="false"
                placeholder="Search models"
                value={modelPickerOpen ? modelSearch : selectedModelOption.label}
                onFocus={() => { if (!modelPickerOpen) openModelPicker(); }}
                onChange={event => {
                  const value = event.target.value;
                  const query = value.trim().toLocaleLowerCase();
                  const matches = FREE_AI_MODEL_OPTIONS.filter(option => `${option.label} ${option.id} ${option.description}`.toLocaleLowerCase().includes(query));
                  setModelSearch(value);
                  setActiveModelIndex(matches.length ? 0 : -1);
                  setModelPickerOpen(true);
                }}
                onKeyDown={handleModelSearchKeyDown}
                onBlur={event => {
                  if (!modelPickerRef.current?.contains(event.relatedTarget)) {
                    setModelPickerOpen(false);
                    setModelSearch("");
                  }
                }}
                disabled={busy}
              />
              {modelPickerOpen && <div className="free-ai-model-menu">
                {filteredModelOptions.length > 0 ? <div className="free-ai-model-options" id="free-ai-model-options" role="listbox" aria-label="Available models">
                  {filteredModelOptions.map((option, index) => <div
                    key={option.id}
                    id={modelOptionDomId(option.id)}
                    role="option"
                    aria-label={`${option.label}. ${option.description}`}
                    aria-selected={selectedModel === option.id}
                    className={`free-ai-model-option${activeModelIndex === index ? " is-active" : ""}`}
                    onMouseEnter={() => setActiveModelIndex(index)}
                    onPointerDown={event => { if (event.pointerType !== "mouse") { event.preventDefault(); selectModel(option.id); } }}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => selectModel(option.id)}
                  >
                    <span>{option.label}{selectedModel === option.id && <b aria-hidden="true">✓</b>}</span>
                    <small>{option.description}</small>
                  </div>)}
                </div> : <p className="free-ai-model-empty" role="status">No matching models. Try a shorter search.</p>}
              </div>}
            </div>
            <a href={FREE_AI_MODEL_DOCUMENT_PATH}>Details</a>
          </div>
          <p className="free-ai-model-picker-note" id="free-ai-model-note">Choose a named model to use that choice alone. If it cannot respond, use Retry with automatic free models or select Random. Random rotates through available choices and tries another if one cannot respond; access and quotas vary.</p>
          <label className="free-ai-sr-only" htmlFor="free-ai-prompt">Your message</label>
          <textarea id="free-ai-prompt" value={draft} onChange={event => setDraft(event.target.value)} maxLength={MAX_MESSAGE_CHARS} placeholder="Ask a question, request a draft, or describe a file…" rows={3} disabled={busy} />
          <div className="free-ai-composer-footer"><span>{draft.length.toLocaleString()} / {MAX_MESSAGE_CHARS.toLocaleString()} · {Math.max(0, remainingMessages)} messages left in this context</span><div>{busy && <button type="button" className="free-ai-cancel" onClick={() => abortRef.current?.abort()}>Stop</button>}<button type="submit" className="free-ai-send" disabled={busy || !draft.trim()}>Send <span aria-hidden="true">↗</span></button></div></div>
        </form>
      </div>
      <p className="free-ai-playground-note">Conversation text stays in this page's memory only; it is not saved by this app. Reset the chat or close the tab to clear it.</p>
    </section>

    <section className="free-ai-api-section" id="api">
      <div className="free-ai-section-heading"><div><span className="free-ai-kicker">FOR DEVELOPERS</span><h2>A simple streaming API</h2></div><div className="free-ai-api-heading-actions"><a className="free-ai-button" href={FREE_AI_MODEL_DOCUMENT_PATH}>Open model documentation <span aria-hidden="true">↗</span></a><span className="free-ai-method">POST · SSE</span></div></div>
      <div className="free-ai-api-grid">
        <article className="free-ai-api-card free-ai-endpoint-card"><span className="free-ai-kicker">ENDPOINT</span><div className="free-ai-endpoint"><code>{endpoint}</code><button type="button" onClick={() => copy("endpoint", endpoint)}>{copied === "endpoint" ? "Copied" : "Copy"}</button></div><p>Send JSON with a conversation history; no Authorization header or API key is required. The response is a Server-Sent Events stream; read each <code>data:</code> line as JSON.</p><div className="free-ai-api-limit"><b>Request bounds</b><span>4 MiB total · 64 messages · 8,000 characters per message</span><span>80,000 characters of conversation context</span><span>2,048 output-token default · 4,096 hard cap</span></div><p className="free-ai-model-guidance"><b>Choose a model:</b> set <code>model</code> to one model ID, or pass up to four ordered choices in <code>models</code>; the API tries those choices in order. If omitted, or set to <code>random:free</code>, the API chooses from available free models and may try another choice if it cannot complete the request. <a href={FREE_AI_MODEL_DOCUMENT_PATH}>Browse model IDs <span aria-hidden="true">↗</span></a></p></article>
        <article className="free-ai-api-card free-ai-code-card"><div className="free-ai-code-head"><span>REQUEST BODY</span><button type="button" onClick={() => copy("request", EXAMPLE_REQUEST)}>{copied === "request" ? "Copied" : "Copy JSON"}</button></div><pre><code>{EXAMPLE_REQUEST}</code></pre></article>
      </div>
      <article className="free-ai-api-card free-ai-curl-card"><div className="free-ai-code-head"><span>STREAM WITH CURL</span><button type="button" onClick={() => copy("curl", curlExample)}>{copied === "curl" ? "Copied" : "Copy command"}</button></div><pre><code>{curlExample}</code></pre></article>
      <div className="free-ai-api-footnotes"><p><b>Stream events:</b> <code>content</code> for text, <code>model</code> for the public alias on named-model requests (random requests keep the choice private), <code>artifact</code> for generated-file bytes, and <code>pinned_files</code> to confirm the request-scoped files that are delivered; consume only file IDs listed in <code>pinned_files</code> with their matching <code>artifact</code> events. <code>tool</code>/<code>tools_used</code> report server actions, and <code>done</code> or <code>error</code> finishes the stream. No client-side tool handoffs are offered.</p><p><b>Optional request context:</b> send <code>workspaceFiles</code> or client-provided <code>pinnedFiles</code> as arrays of <code>{"{ filename, content }"}</code>; <code>attachments</code> accepts extracted UTF-8 text only. When supported, include <code>visionDescription</code>, an image as <code>visionImage: {"{ imageBase64, mediaType }"}</code>, or up to eight timestamped <code>videoFrames</code>. Context is bounded, request-only, and must be sent again when needed.</p><p><b>Stateless by design:</b> resend the messages you want the model to see on every call. Saved conversations, account memory, sign-in, chat-title persistence, and resumable/client handoff state are not available on this endpoint.</p></div>
    </section>

    <section className="free-ai-privacy" id="privacy">
      <div className="free-ai-privacy-symbol">◎</div><div><span className="free-ai-kicker">A NOTE ABOUT PRIVACY & AVAILABILITY</span><h2>Use it thoughtfully.</h2><p>This app does not save your prompts, conversation transcript, or generated files after the request. A temporary request counter uses your network IP for abuse limits (8 requests per minute and 60 per hour); these limits are best-effort and may vary. The service can handle up to four simultaneous requests; when busy, retry after the response's wait hint. Requests are processed by external AI services, which may apply their own logging, retention, availability, quotas, or usage charges under their current terms. Avoid sending passwords, API keys, financial details, or other sensitive information. Free capacity and response times can change.</p></div>
    </section>

    <footer className="free-ai-footer"><a href="/home">Nish Productions</a><span>Free access · No account · No persistent chat</span><LegalPolicyLinks /><a href="#top" onClick={event => { event.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Back to top ↑</a></footer>
  </main>;
}
