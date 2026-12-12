"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AccountMenu from "./AccountMenu.jsx";
import TempAIChatTools from "./TempAIChatTools.jsx";
import { runBrowserTool, TEMP_AI_CLIENT_TOOLS } from "./tempaichat-tools.js";
import { parseFencedBlocks } from "./tempaichat-markdown.js";
import { buildConversationHistory, getTemporarySessionKey, restoreTemporaryConversation, serializeTemporaryConversation } from "./tempaichat-history.js";
import "./tempaichat.css";

const CLOUDFLARE_CHAT = "https://nishproductions.pages.dev/chat/";
const makeId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const REQUEST_IDLE_TIMEOUT_MS = 45_000;
const REQUEST_TOTAL_TIMEOUT_MS = 270_000;
const activityLabels = {
  sending: "Sending your message…",
  thinking: "Thinking…",
  writing: "Writing your answer…",
  searching: "Searching the web…",
};
const toolLabels = {
  search_web: "Let me search the web",
  calculate: "Calculating",
  convert_units: "Converting units",
  get_current_time: "Checking the current time",
  create_text_file: "Creating a file",
  create_pdf_file: "Creating a PDF",
  create_json_file: "Creating a JSON file",
  create_csv_file: "Creating a CSV file",
  create_svg_image: "Creating an SVG image",
  deep_scrape: "Scraping a webpage",
  bulk_links: "Extracting links and images",
  html_sandbox: "Rendering an HTML sandbox",
  python_runner: "Running Python in WebAssembly",
  js_worker: "Running a JavaScript Web Worker",
  image_generate: "Generating an image",
  image_ocr: "Reading screenshot text",
  image_convert: "Converting an image",
  qr: "Generating a QR code",
  chart: "Rendering a chart",
  mermaid: "Rendering a Mermaid diagram",
  zip: "Bundling project files",
  pdf: "Processing PDFs",
  youtube: "Looking up a YouTube video",
  wiki: "Looking up a public reference",
  weather: "Checking the forecast",
  currency: "Converting currencies",
  game_lookup: "Checking a public game profile",
  tts: "Reading text aloud",
};

function linkedText(text) {
  const parts = String(text || "").split(/(https?:\/\/[^\s<>"']+)/g);
  return parts.map((part, index) => {
    if (!/^https?:\/\//i.test(part)) return part;
    const clean = part.replace(/[.,!?;:]+$/, "");
    const trailing = part.slice(clean.length);
    try {
      const url = new URL(clean);
      if (!["http:", "https:"].includes(url.protocol)) return part;
      return <span key={index}><a href={url.href} target="_blank" rel="noopener noreferrer">{clean}</a>{trailing}</span>;
    } catch { return part; }
  });
}

function CodeBlock({ language, code }) {
  const [copyState, setCopyState] = useState("Copy");
  async function copyCode() {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(code);
      else throw new Error("Clipboard API unavailable");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = code;
      textarea.setAttribute("readonly", "");
      Object.assign(textarea.style, { position: "fixed", left: "-10000px", top: "0" });
      document.body.appendChild(textarea);
      textarea.select();
      try {
        if (!document.execCommand("copy")) throw new Error("Copy failed");
      } catch {
        setCopyState("Select code");
        textarea.remove();
        window.setTimeout(() => setCopyState("Copy"), 1800);
        return;
      }
      textarea.remove();
    }
    setCopyState("Copied");
    window.setTimeout(() => setCopyState("Copy"), 1600);
  }
  return <section className="temp-ai-code-block" aria-label={`${language || "Code"} block`}>
    <header><span>{language || "Code"}</span><button type="button" onClick={copyCode}>{copyState}</button></header>
    <pre><code>{code}</code></pre>
  </section>;
}

function MessageContent({ content }) {
  return <div className="temp-ai-message-text">{parseFencedBlocks(content).map((block, index) => block.type === "code"
    ? <CodeBlock key={`code-${index}`} language={block.language} code={block.text} />
    : <p key={`text-${index}`}>{linkedText(block.text)}</p>)}</div>;
}

function retryAfterSeconds(value, now = Date.now()) {
  const retryAfter = String(value || "").trim();
  if (!retryAfter) return 0;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.ceil(seconds), 604_800);
  const retryAt = Date.parse(retryAfter);
  if (!Number.isFinite(retryAt)) return 0;
  return Math.min(Math.max(0, Math.ceil((retryAt - now) / 1000)), 604_800);
}

function responseRequestIds(response) {
  return [
    response.headers.get("x-vercel-id") && `Vercel ${response.headers.get("x-vercel-id")}`,
    response.headers.get("cf-ray") && `Cloudflare ${response.headers.get("cf-ray")}`,
  ].filter(Boolean).join("; ");
}

function safeSearchResults(results) {
  if (!Array.isArray(results)) return [];
  return results.slice(0, 6).flatMap(result => {
    if (!result || typeof result !== "object") return [];
    let url;
    try { url = new URL(String(result.url || "")); } catch { return []; }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 2_000) return [];
    const title = String(result.title || "").trim().slice(0, 240);
    if (!title) return [];
    const publishedAt = typeof result.publishedAt === "string" && Number.isFinite(Date.parse(result.publishedAt))
      ? result.publishedAt.slice(0, 32)
      : "";
    return [{
      title,
      url: url.href,
      snippet: typeof result.snippet === "string" ? result.snippet.slice(0, 420) : "",
      ...(typeof result.source === "string" ? { source: result.source.slice(0, 100) } : {}),
      ...(typeof result.provider === "string" ? { provider: result.provider.slice(0, 40) } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    }];
  });
}

async function readEvents(response, onEvent, onActivity = () => {}) {
  if (!response.body) throw new Error("The AI stream was empty.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminalEvent = false;
  const dispatch = eventText => {
    const data = eventText.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    if (!data) return false;
    let event;
    try { event = JSON.parse(data); } catch { return false; }
    onEvent(event);
    terminalEvent = event.type === "done" || event.type === "error" || event.type === "handoff";
    return terminalEvent;
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value?.byteLength) onActivity();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      let boundary;
      let shouldStop = false;
      while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const eventText = buffer.slice(0, boundary);
        const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)[0];
        buffer = buffer.slice(boundary + separator.length);
        if (dispatch(eventText)) { shouldStop = true; break; }
      }
      if (shouldStop || terminalEvent) {
        try { await reader.cancel(); } catch {}
        return;
      }
      if (done) {
        if (buffer.trim()) dispatch(buffer);
        break;
      }
    }
  } finally { try { reader.releaseLock(); } catch {} }
}

function artifactBlob(artifact) {
  const mediaType = artifact.mediaType || "application/octet-stream";
  if (artifact.encoding === "base64") {
    const binary = atob(artifact.content);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: mediaType });
  }
  return new Blob([artifact.content], { type: mediaType });
}

function downloadArtifact(artifact) {
  const url = URL.createObjectURL(artifactBlob(artifact));
  const link = document.createElement("a");
  link.href = url;
  link.download = artifact.filename || "nish-chat-artifact.txt";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function isolatedHtmlPreview(content) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline';"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${content}</body></html>`;
}

function interactiveChartPreview(chart) {
  const types = ["bar", "line", "pie", "doughnut", "radar"];
  const type = types.includes(chart?.type) ? chart.type : "bar";
  const labels = Array.isArray(chart?.data?.labels) ? chart.data.labels.slice(0, 100) : [];
  const datasets = Array.isArray(chart?.data?.datasets) ? chart.data.datasets.slice(0, 8) : [];
  const data = JSON.stringify({ type, title: String(chart?.title || "").slice(0, 120), data: { labels, datasets } })
    .replace(/[<>&\u2028\u2029]/g, character => ({ "<": "\\u003c", ">": "\\u003e", "&": "\\u0026", "\u2028": "\\u2028", "\u2029": "\\u2029" })[character]);
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'unsafe-inline'; connect-src 'none'; img-src data: blob:; font-src data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{height:100%;margin:0}body{box-sizing:border-box;padding:14px;background:#fff;font-family:system-ui,sans-serif}.chart{height:100%;min-height:340px;position:relative}</style></head><body><div class="chart"><canvas id="chart" role="img" aria-label="Interactive ${type} chart"></canvas></div><script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js" crossorigin="anonymous"></script><script>const spec=${data};if(window.Chart){new Chart(document.getElementById("chart"),{type:spec.type,data:spec.data,options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"nearest",intersect:true},plugins:{legend:{display:true},title:{display:Boolean(spec.title),text:spec.title},tooltip:{enabled:true}},scales:["pie","doughnut","radar"].includes(spec.type)?undefined:{x:{ticks:{color:"#334155"}},y:{beginAtZero:true,ticks:{color:"#334155"}}}}})}else{document.body.textContent="The interactive chart could not load. Download the PNG file below."}</script></body></html>`;
}

export default function TempAIChatPage() {
  const [account, setAccount] = useState(null);
  const [checkingAccount, setCheckingAccount] = useState(true);
  const [accountError, setAccountError] = useState("");
  const [messages, setMessages] = useState([]);
  const [memoryLoaded, setMemoryLoaded] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState("");
  const [activeAssistantId, setActiveAssistantId] = useState(null);
  const [retryRequest, setRetryRequest] = useState(null);
  const [retryNotBefore, setRetryNotBefore] = useState(0);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [previewArtifact, setPreviewArtifact] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [toolboxOpen, setToolboxOpen] = useState(false);
  const [toolBusy, setToolBusy] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState(null);
  const [error, setError] = useState("");
  const abortRef = useRef(null);
  const activeRequestRef = useRef(null);
  const messagesRef = useRef([]);
  const memoryKeyRef = useRef("");
  const speechRef = useRef(null);
  const bottomRef = useRef(null);
  const textareaRef = useRef(null);

  const setConversation = useCallback(updater => {
    setMessages(current => {
      const next = typeof updater === "function" ? updater(current) : updater;
      messagesRef.current = next;
      return next;
    });
  }, []);

  function saveConversationNow(interruptedAssistantId = "") {
    const key = memoryKeyRef.current;
    if (!key) return;
    try {
      const saved = serializeTemporaryConversation(messagesRef.current, { interruptedAssistantId });
      if (saved === "[]") window.sessionStorage.removeItem(key);
      else window.sessionStorage.setItem(key, saved);
    } catch {}
  }

  useEffect(() => {
    let active = true;
    fetch("/api/me", { cache: "no-store" })
      .then(async response => ({ response, data: await response.json().catch(() => ({})) }))
      .then(({ response, data }) => {
        if (!active) return;
        if (response.status === 401) {
          location.replace("/tempaichat/login?next=%2Ftempaichat");
          return;
        }
        if (!response.ok || !data.user) throw new Error(data.error || "Could not load your account.");
        setAccount(data.user);
      })
      .catch(reason => { if (active) setAccountError(reason.message || "Could not connect to your account."); })
      .finally(() => { if (active) setCheckingAccount(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!account) return;
    const key = getTemporarySessionKey(account);
    memoryKeyRef.current = key;
    setMemoryLoaded(false);
    let restored = [];
    try {
      if (key) restored = restoreTemporaryConversation(window.sessionStorage.getItem(key));
    } catch {}
    messagesRef.current = restored;
    setMessages(restored);
    let interruptedIndex = -1;
    for (let index = restored.length - 1; index >= 0; index--) {
      if (restored[index].role === "assistant" && restored[index].interrupted) { interruptedIndex = index; break; }
    }
    if (interruptedIndex >= 0) {
      const assistantMessage = restored[interruptedIndex];
      const history = buildConversationHistory(restored.slice(0, interruptedIndex));
      if (history.length && history.at(-1)?.role === "user") {
        setRetryRequest({ history, assistantMessage, failureText: "The previous reply was interrupted. Please retry." });
        setError("A previous reply was interrupted. You can retry it or continue the conversation.");
      }
    }
    setMemoryLoaded(true);
  }, [account?.id, account?.username]);

  useEffect(() => {
    if (!memoryLoaded || !memoryKeyRef.current) return;
    const timeout = window.setTimeout(() => saveConversationNow(), 180);
    return () => window.clearTimeout(timeout);
  }, [messages, memoryLoaded]);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, busy]);
  useEffect(() => {
    if (!previewArtifact) { setPreviewUrl(""); return; }
    const url = URL.createObjectURL(artifactBlob(previewArtifact));
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [previewArtifact]);
  useEffect(() => {
    if (!previewArtifact) return;
    const closeOnEscape = event => { if (event.key === "Escape") setPreviewArtifact(null); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [previewArtifact]);
  useEffect(() => () => { window.speechSynthesis?.cancel(); }, []);
  useEffect(() => {
    const endTemporaryPage = () => {
      const active = activeRequestRef.current;
      if (active) {
        const interrupted = messagesRef.current.map(message => message.id === active.assistantMessage.id
          ? { ...message, interrupted: true, toolUsage: (message.toolUsage || []).map(tool => tool.state === "running" ? { ...tool, state: "failed", summary: "Response interrupted" } : tool) }
          : message);
        messagesRef.current = interrupted;
        setMessages(interrupted);
        setRetryRequest({ history: active.history, assistantMessage: active.assistantMessage, failureText: active.failureText });
        setError("A previous reply was interrupted. You can retry it or continue the conversation.");
      }
      saveConversationNow(active?.assistantMessage?.id || "");
      active?.abort.abort();
      abortRef.current = null;
      activeRequestRef.current = null;
      window.speechSynthesis?.cancel();
      speechRef.current = null;
      setSpeakingMessageId(null);
      setBusy(false);
      setActiveAssistantId(null);
      setActivity("");
    };
    window.addEventListener("pagehide", endTemporaryPage);
    return () => { window.removeEventListener("pagehide", endTemporaryPage); abortRef.current?.abort(); };
  }, []);
  useEffect(() => {
    const clearForLogout = () => clearSavedConversation();
    window.addEventListener("nish-account-logout", clearForLogout);
    return () => window.removeEventListener("nish-account-logout", clearForLogout);
  }, []);
  useEffect(() => {
    if (!retryNotBefore) { setRetryCountdown(0); return; }
    const interval = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((retryNotBefore - Date.now()) / 1000));
      setRetryCountdown(remaining);
      if (!remaining) window.clearInterval(interval);
    }, 1000);
    const initialRemaining = Math.max(0, Math.ceil((retryNotBefore - Date.now()) / 1000));
    setRetryCountdown(initialRemaining);
    if (!initialRemaining) window.clearInterval(interval);
    return () => window.clearInterval(interval);
  }, [retryNotBefore]);

  function settleRunningTools(messageId, summary) {
    setConversation(current => current.map(message => message.id === messageId
      ? { ...message, interrupted: true, toolUsage: (message.toolUsage || []).map(tool => tool.state === "running" ? { ...tool, state: "failed", summary } : tool) }
      : message));
  }

  const stop = useCallback(() => {
    const active = activeRequestRef.current;
    if (!active) return;
    active.abort.abort();
    window.speechSynthesis?.cancel();
    speechRef.current = null;
    setSpeakingMessageId(null);
    if (abortRef.current === active.abort) abortRef.current = null;
    activeRequestRef.current = null;
    setBusy(false);
    setActivity("");
    setActiveAssistantId(null);
    settleRunningTools(active.assistantMessage.id, "Stopped");
    setRetryRequest({ history: active.history, assistantMessage: active.assistantMessage, failureText: active.failureText });
    setError("Response stopped. You can retry it.");
    textareaRef.current?.focus();
  }, [setConversation]);

  function retryWaitSeconds() {
    return retryCountdown;
  }

  function deferRequests(seconds) {
    const delay = Number(seconds);
    if (!Number.isSafeInteger(delay) || delay <= 0 || delay > 604_800) return;
    const retryAt = Date.now() + delay * 1000;
    setRetryNotBefore(current => Math.max(current, retryAt));
    setRetryCountdown(current => Math.max(current, delay));
  }

  function blockDuringCooldown() {
    const seconds = retryWaitSeconds();
    if (!seconds) return false;
    setError(`Please wait ${seconds} second${seconds === 1 ? "" : "s"} before sending or retrying.`);
    return true;
  }

  function updateMessage(id, updater) {
    setConversation(current => current.map(message => message.id === id ? updater(message) : message));
  }

  function toolRequestLabel(tool, input = {}) {
    const candidate = input.url || input.prompt || input.city || input.term || input.query || input.text || input.filename || input.definition || "";
    const detail = String(candidate || "").trim().slice(0, 420);
    const fileNames = input.file?.name || (Array.isArray(input.files) ? input.files.map(file => file?.name).filter(Boolean).join(", ") : "");
    return `Run ${tool?.label || toolLabels[tool?.id] || "browser tool"}${detail ? `: ${detail}` : fileNames ? `: ${fileNames.slice(0, 240)}` : ""}.`;
  }

  function startBrowserTool({ tool, input, assistantId }) {
    if (!tool || !assistantId) return;
    const userMessage = { id: makeId(), role: "user", content: toolRequestLabel(tool, input) };
    const assistantMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      clientToolResult: true,
      artifacts: [],
      toolUsage: [{ key: `client-${assistantId}`, name: tool.id, state: "running", summary: "Working in your browser", query: String(input?.url || input?.prompt || input?.term || input?.city || input?.query || "").slice(0, 240) }],
    };
    setConversation(current => [...current, userMessage, assistantMessage]);
    setError("");
  }

  function completeBrowserTool({ tool, result, assistantId }) {
    updateMessage(assistantId, message => ({
      ...message,
      content: result?.content || `${tool?.label || "Browser tool"} finished.`,
      toolUsage: (message.toolUsage || []).map(item => item.key === `client-${assistantId}`
        ? { ...item, state: "complete", summary: String(result?.summary || "Complete").slice(0, 120), ...(result?.query ? { query: String(result.query).slice(0, 240) } : {}) }
        : item),
      artifacts: Array.isArray(result?.artifacts) ? result.artifacts : [],
    }));
    setError("");
    if (result?.openPreview && Array.isArray(result.artifacts) && result.artifacts.length) setPreviewArtifact(result.artifacts[0]);
  }

  function failBrowserTool({ tool, error: toolError, assistantId }) {
    const summary = String(toolError || "Could not complete").trim().slice(0, 120) || "Could not complete";
    updateMessage(assistantId, message => ({
      ...message,
      content: `${tool?.label || "Browser tool"} could not complete: ${summary}`,
      toolUsage: (message.toolUsage || []).map(item => item.key === `client-${assistantId}` ? { ...item, state: "failed", summary } : item),
    }));
  }

  function clearSavedConversation() {
    messagesRef.current = [];
    setConversation([]);
    setToolboxOpen(false);
    setToolBusy(false);
    const key = memoryKeyRef.current;
    if (key) { try { window.sessionStorage.removeItem(key); } catch {} }
  }

  async function requestAssistant(history, assistantMessage, failureText = "The AI request failed. Please try again.") {
    if (blockDuringCooldown()) return false;
    const abort = new AbortController();
    const attemptId = makeId();
    abortRef.current = abort;
    activeRequestRef.current = { abort, history, assistantMessage, failureText };
    setError(""); setActivity("sending"); setRetryRequest(null); setBusy(true); setActiveAssistantId(assistantMessage.id);
    let streamError = "";
    let completed = false;
    let handoffEvent = null;
    let timeoutMessage = "";
    let idleTimer = null;
    let continuation = [];
    let clientToolResults = [];
    let currentContent = "";
    const requestStartContent = currentContent;
    let checkpointContent = "";
    const abortForTimeout = message => {
      if (abort.signal.aborted) return;
      timeoutMessage = message;
      abort.abort();
    };
    const resetIdleTimer = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => abortForTimeout("No update arrived for a while, so the response stopped. Please retry."), REQUEST_IDLE_TIMEOUT_MS);
    };
    const totalTimer = window.setTimeout(() => abortForTimeout("This response timed out. Please try again."), REQUEST_TOTAL_TIMEOUT_MS);
    const updateAIClientTool = (call, state, summary, query = "") => {
      const id = Number(call.id);
      if (!Number.isSafeInteger(id)) return;
      const key = `${attemptId}-${id}`;
      updateMessage(assistantMessage.id, message => {
        const current = Array.isArray(message.toolUsage) ? message.toolUsage : [];
        const index = current.findIndex(tool => tool.key === key);
        const tool = { key, name: call.name, state, summary: String(summary || "").slice(0, 120), ...(query ? { query: String(query).slice(0, 240) } : {}) };
        return { ...message, toolUsage: index < 0 ? [...current, tool] : current.map((entry, itemIndex) => itemIndex === index ? { ...entry, ...tool } : entry) };
      });
    };
    resetIdleTimer();
    try {
      while (!abort.signal.aborted) {
        streamError = "";
        completed = false;
        handoffEvent = null;
        const response = await fetch("/api/ai-chat", {
          method: "POST", cache: "no-store", signal: abort.signal,
          headers: { "content-type": "application/json", accept: "text/event-stream" },
          body: JSON.stringify({
            messages: history,
            ...(continuation.length ? { continuation } : {}),
            ...(clientToolResults.length ? { clientToolResults } : {}),
          }),
        });
        resetIdleTimer();
        if (response.status === 401) {
          location.replace("/tempaichat/login?next=%2Ftempaichat");
          return false;
        }
        if (!response.ok) {
          if (response.status === 429) deferRequests(retryAfterSeconds(response.headers.get("retry-after")) || 60);
          const data = await response.json().catch(() => null);
          const error = typeof data?.error === "string" && data.error.trim()
            ? data.error
            : `${failureText} (HTTP ${response.status}).`;
          const requestIds = responseRequestIds(response);
          throw new Error(requestIds ? `${error} [${requestIds}]` : error);
        }
        setActivity("thinking");
        await readEvents(response, event => {
          if (event.type === "delta" && typeof event.text === "string") {
            setActivity("writing");
            currentContent += event.text;
            updateMessage(assistantMessage.id, message => ({ ...message, content: currentContent }));
          } else if (event.type === "checkpoint") {
            checkpointContent = currentContent;
          } else if (event.type === "reset") {
            setActivity("thinking");
            currentContent = event.scope === "request" ? requestStartContent : checkpointContent;
            updateMessage(assistantMessage.id, message => ({ ...message, content: currentContent }));
          } else if (event.type === "status") {
            setActivity(String(event.status || "thinking").slice(0, 60));
          } else if (event.type === "tool") {
            const name = event.name;
            const id = Number(event.id);
            if (!toolLabels[name] || !Number.isSafeInteger(id)) return;
            const state = ["running", "complete", "failed"].includes(event.state) ? event.state : "running";
            const summary = typeof event.summary === "string" ? event.summary.slice(0, 120) : "";
            const key = `${attemptId}-${id}`;
            updateMessage(assistantMessage.id, message => {
              const current = Array.isArray(message.toolUsage) ? message.toolUsage : [];
              const index = current.findIndex(tool => tool.key === key);
              const tool = { key, name, state, summary };
              const next = index < 0
                ? [...current, { ...tool, ...(name === "search_web" ? { results: [] } : {}) }]
                : current.map((entry, itemIndex) => itemIndex === index ? { ...entry, ...tool } : entry);
              return { ...message, toolUsage: next };
            });
          } else if (event.type === "tool_result" && event.name === "search_web") {
            const id = Number(event.id);
            if (!Number.isSafeInteger(id)) return;
            const key = `${attemptId}-${id}`;
            const query = typeof event.query === "string" ? event.query.slice(0, 240) : "";
            const results = safeSearchResults(event.results);
            updateMessage(assistantMessage.id, message => {
              const current = Array.isArray(message.toolUsage) ? message.toolUsage : [];
              const index = current.findIndex(tool => tool.key === key);
              const tool = { key, name: "search_web", state: "running", summary: "", query, results };
              return { ...message, toolUsage: index < 0 ? [...current, tool] : current.map((entry, itemIndex) => itemIndex === index ? { ...entry, ...tool, state: entry.state } : entry) };
            });
          } else if (event.type === "artifact" && event.artifact && typeof event.artifact.content === "string") {
            const artifact = event.artifact;
            updateMessage(assistantMessage.id, message => {
              const artifacts = Array.isArray(message.artifacts) ? message.artifacts : [];
              const remaining = artifacts.filter(item => item.filename !== artifact.filename || item.mediaType !== artifact.mediaType);
              return { ...message, artifacts: [...remaining, artifact] };
            });
          } else if (event.type === "handoff") {
            handoffEvent = event;
          } else if (event.type === "incomplete") {
            const incompleteReason = event.reason === "text_file" ? "text_file" : "output_limit";
            updateMessage(assistantMessage.id, message => ({ ...message, incomplete: true, incompleteReason }));
          } else if (event.type === "error") {
            streamError = "The AI service is temporarily unavailable. Please try again.";
          } else if (event.type === "done") {
            completed = true;
            setActivity("");
          }
        }, resetIdleTimer);
        if (streamError) throw new Error(streamError);
        if (handoffEvent) {
          const calls = handoffEvent.calls;
          if (!Array.isArray(calls) || calls.length < 1 || calls.length > 4 || !Array.isArray(handoffEvent.continuation)) {
            throw new Error("The browser-tool handoff was invalid. Please retry.");
          }
          const results = [];
          for (const call of calls) {
            if (abort.signal.aborted) throw new DOMException("Request stopped.", "AbortError");
            const tool = TEMP_AI_CLIENT_TOOLS.find(item => item.id === call?.name);
            const callId = String(call?.callId || "");
            if (!tool || !/^[A-Za-z0-9_-]{1,120}$/.test(callId) || !Number.isSafeInteger(Number(call.id)) || !call.args || typeof call.args !== "object" || Array.isArray(call.args)) {
              throw new Error("The requested browser tool is not available. Please retry.");
            }
            const query = String(call.args.url || call.args.prompt || call.args.city || call.args.term || call.args.query || call.args.text || call.args.filename || call.args.definition || "").slice(0, 240);
            setActivity(toolLabels[tool.id] || "Working in your browser…");
            updateAIClientTool(call, "running", "Working in your browser", query);
            const progressTimer = window.setInterval(resetIdleTimer, 10_000);
            try {
              const result = await runBrowserTool(tool.id, call.args, {
                signal: abort.signal,
                onSpeak: (text, voice, rate) => readAloud(text, assistantMessage.id, voice, rate),
              });
              if (abort.signal.aborted) throw new DOMException("Request stopped.", "AbortError");
              const artifacts = Array.isArray(result?.artifacts) ? result.artifacts.slice(0, 12) : [];
              updateAIClientTool(call, "complete", result?.summary || "Complete", result?.query || query);
              updateMessage(assistantMessage.id, message => {
                const current = Array.isArray(message.artifacts) ? message.artifacts : [];
                const next = current.filter(existing => !artifacts.some(item => item.id && item.id === existing.id) && !artifacts.some(item => item.filename === existing.filename && item.mediaType === existing.mediaType));
                return { ...message, artifacts: [...next, ...artifacts].slice(-12) };
              });
              if (result?.openPreview && artifacts.length) setPreviewArtifact(artifacts[0]);
              results.push({
                id: callId,
                name: tool.id,
                ok: true,
                content: String(result?.content || `${tool.label} completed.`).slice(0, 7_500),
                summary: String(result?.summary || "Complete").slice(0, 120),
                artifacts: artifacts.map(artifact => ({ filename: artifact.filename, mediaType: artifact.mediaType, ...(Number.isFinite(Number(artifact.size)) ? { size: Number(artifact.size) } : {}) })),
              });
            } catch (reason) {
              if (abort.signal.aborted || reason?.name === "AbortError") throw new DOMException("Request stopped.", "AbortError");
              const message = String(reason?.message || "The browser tool could not complete.").slice(0, 1_000);
              updateAIClientTool(call, "failed", message, query);
              results.push({ id: callId, name: tool.id, ok: false, error: message });
            } finally {
              window.clearInterval(progressTimer);
            }
          }
          continuation = handoffEvent.continuation;
          clientToolResults = results;
          setActivity("thinking");
          continue;
        }
        if (!completed) throw new Error("The response ended before it was complete. Please retry.");
        return true;
      }
      return false;
    } catch (reason) {
      if (timeoutMessage) {
        setError(timeoutMessage);
        setRetryRequest({ history, assistantMessage, failureText });
        settleRunningTools(assistantMessage.id, "Request stopped");
      } else if (reason?.name !== "AbortError") {
        const message = typeof reason?.message === "string" && reason.message.trim()
          ? reason.message
          : `${failureText} Please retry.`;
        setError(message);
        setRetryRequest({ history, assistantMessage, failureText });
        settleRunningTools(assistantMessage.id, "Could not complete");
      }
      return false;
    } finally {
      window.clearTimeout(idleTimer);
      window.clearTimeout(totalTimer);
      if (abortRef.current === abort) {
        abortRef.current = null;
        if (activeRequestRef.current?.abort === abort) activeRequestRef.current = null;
        setBusy(false);
        setActiveAssistantId(null);
        setActivity("");
        textareaRef.current?.focus();
      }
    }
  }

  async function sendMessage(event) {
    event?.preventDefault?.();
    const content = draft.trim();
    if (!content || busy || toolBusy || !account || !memoryLoaded) return;
    if (blockDuringCooldown()) return;
    if (content.length > 8_000) { setError("Messages can contain up to 8,000 characters."); return; }
    setDraft("");
    const userMessage = { id: makeId(), role: "user", content };
    const assistantMessage = { id: makeId(), role: "assistant", content: "", artifacts: [] };
    const history = buildConversationHistory([...messagesRef.current, userMessage]);
    setConversation(current => [...current, userMessage, assistantMessage]);
    await requestAssistant(history, assistantMessage, "Could not send your message.");
  }

  async function regenerateMessage(messageId) {
    if (busy || toolBusy || !account || !memoryLoaded || blockDuringCooldown()) return;
    const index = messages.findIndex(message => message.id === messageId);
    const oldAnswer = messages[index];
    if (index < 0 || oldAnswer?.role !== "assistant" || oldAnswer.superseded || !String(oldAnswer.content || "").trim()) return;
    const history = buildConversationHistory(messages.slice(0, index));
    if (!history.length || history.at(-1)?.role !== "user") {
      setError("Could not regenerate this answer because its original question is missing.");
      return;
    }
    const newAnswer = { id: makeId(), role: "assistant", content: "", artifacts: [], regeneratedFrom: messageId };
    setConversation(current => [...current.map(message => message.id === messageId ? { ...message, superseded: true } : message), newAnswer]);
    await requestAssistant(history, newAnswer, "Could not regenerate this answer.");
  }

  async function retryLastRequest() {
    const failed = retryRequest;
    if (!failed || busy || toolBusy || !memoryLoaded || blockDuringCooldown()) return;
    updateMessage(failed.assistantMessage.id, message => ({ ...message, content: "", interrupted: false, incomplete: false, incompleteReason: "" }));
    await requestAssistant(failed.history, failed.assistantMessage, failed.failureText);
  }

  function newTemporaryChat() {
    if (toolBusy) return;
    if (busy) stop();
    window.speechSynthesis?.cancel();
    speechRef.current = null; setSpeakingMessageId(null); setPreviewArtifact(null);
    clearSavedConversation();
    setError(""); setDraft(""); setActivity(""); setActiveAssistantId(null); setRetryRequest(null);
    textareaRef.current?.focus();
  }

  function closeChat() {
    if (toolBusy) return;
    if (busy) stop();
    window.speechSynthesis?.cancel();
    speechRef.current = null; setSpeakingMessageId(null); setPreviewArtifact(null);
    clearSavedConversation();
    setActivity(""); setActiveAssistantId(null); setRetryRequest(null);
    location.assign("/home");
  }

  function readAloud(text, messageId, voiceURI = "", rate = 1) {
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      setError("Text-to-speech is not supported in this browser.");
      return false;
    }
    if (speechRef.current?.id === messageId) {
      window.speechSynthesis.cancel();
      speechRef.current = null;
      setSpeakingMessageId(null);
      return true;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices?.() || [];
    const voice = voiceURI ? voices.find(item => item.voiceURI === voiceURI) : null;
    if (voice) utterance.voice = voice;
    utterance.rate = Math.max(0.5, Math.min(2, Number(rate) || 1));
    const finish = () => {
      if (speechRef.current?.utterance !== utterance) return;
      speechRef.current = null;
      setSpeakingMessageId(null);
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    speechRef.current = { id: messageId, utterance };
    setSpeakingMessageId(messageId);
    window.speechSynthesis.speak(utterance);
    return true;
  }

  if (checkingAccount) return <main className="temp-ai-check"><span className="temp-ai-spinner" />Opening your temporary AI chat…</main>;
  if (!account) return <main className="temp-ai-check temp-ai-check-error"><section><b>Sign in to use Temporary AI Chat</b><p>{accountError || "Use your Nish Productions account to continue."}</p>
    <a href="/tempaichat/login?next=%2Ftempaichat">Continue to sign in</a></section></main>;

  const activityText = activityLabels[activity] || (activity ? activity.slice(0, 80) : "Thinking…");
  const retrySeconds = retryWaitSeconds();
  return <main className="temp-ai-page">
    <header className="temp-ai-header">
      <a className="temp-ai-brand" href="/home"><span>✧</span><div><b>Temporary AI Chat</b><small>NISH PRODUCTIONS</small></div></a>
      <div className="temp-ai-header-center"><span className="temp-ai-model">MODEL <b>Auto</b></span><span className="temp-ai-ephemeral">Temporary · this tab only</span></div>
      <div className="temp-ai-header-actions">
        <a className="temp-ai-app-link" href={CLOUDFLARE_CHAT}>Nish Chat</a>
        <button className="temp-ai-close" type="button" aria-label="Close and clear temporary chat" title="Close and clear temporary chat" onClick={closeChat} disabled={toolBusy}>×</button>
        <AccountMenu user={account} currentProduct="Temporary AI Chat" />
      </div>
    </header>
    <div className="temp-ai-layout">
      <aside className="temp-ai-sidebar">
        <button type="button" className="temp-ai-new" disabled={!memoryLoaded || toolBusy} onClick={newTemporaryChat}>＋ New temporary chat</button>
        <button type="button" className="temp-ai-tools-open" disabled={!memoryLoaded || busy || toolBusy} onClick={() => setToolboxOpen(true)}><span aria-hidden="true">⌘</span><b>Open Browser Toolbox</b><small>{TEMP_AI_CLIENT_TOOLS.length} extra tools</small></button>
        <section className="temp-ai-sidebar-card"><small>SESSION MEMORY</small><b>Saved in this tab</b><p>Your conversation stays in this browser tab, including after a refresh, and is sent as context when you chat. Up to 63 recent messages fit in each request; very long chats can exceed the AI's context limit. It is not saved to our database. Use New chat or Close to clear it; closing the tab normally clears its session storage.</p></section>
        <section className="temp-ai-sidebar-card"><small>BUILT-IN TOOLS</small><ul>
          <li><span>⌕</span> Public web search</li><li><span>∑</span> Calculator &amp; unit conversion</li><li><span>◷</span> Current date &amp; time by timezone</li><li><span>▤</span> Text, Markdown, JSON, CSV, HTML, XML &amp; code</li><li><span>▧</span> Downloadable PDFs with browser preview</li><li><span>◈</span> Safe downloadable SVG images</li><li><span>◖</span> Read aloud &amp; regenerate controls</li>
        </ul></section>
        <section className="temp-ai-privacy"><b>Privacy note</b><p>Your transcript, text results, and tool activity stay in this tab's session storage; uploaded files and generated binary files are not retained after refresh. Library-backed Python, JavaScript, OCR, PDF, QR, chart, diagram, and ZIP tools run in opaque-origin frames or workers with no access to the chat page; pinned libraries and OCR language data may download from public CDNs. Image conversion and speech use browser APIs; the selected browser or operating-system speech voice may use an online service. The 19-tool Browser Toolbox can be run manually; when relevant, the assistant may also invoke 16 browser-compatible tools automatically. Public-service tools send the URL, prompt, city, video ID, or query needed for the request to the named provider. Local-file OCR, image conversion, and PDF merge/split remain toolbox-only and require a file you select. AI conversation context may be sent to external AI providers, with silent server-side failover. Use New chat or Close to clear local history; clearing it cannot retract information already sent externally. Do not include passwords or confidential data.</p></section>
      </aside>
      <section className="temp-ai-chat" aria-label="Temporary AI conversation">
        {messages.length === 0 ? <div className="temp-ai-welcome">
          <div className="temp-ai-orbit" aria-hidden="true">✧</div><p className="temp-ai-eyebrow">YOUR PRIVATE SESSION</p>
          <h1>What can I help<br /><em>you make today?</em></h1>
          <p className="temp-ai-welcome-copy">Ask a question, search the web, create files, or open the browser toolbox for 19 more tools—from Python and OCR to charts, diagrams, weather, and currency.</p>
          <div className="temp-ai-suggestions"><button onClick={() => setToolboxOpen(true)}>⌘ Open browser toolbox</button><button onClick={() => setDraft("Search the web for the latest news about AI safety.")}>⌕ Search the web</button><button onClick={() => setDraft("Create a short Markdown checklist for planning a project.")}>▤ Make a file</button><button onClick={() => setDraft("Create a one-page PDF checklist for planning a project.")}>▧ Make a PDF</button><button onClick={() => setDraft("Convert 25 kilometers to miles and explain the result.")}>∑ Calculate</button></div>
        </div> : <div className="temp-ai-messages">
          {messages.map(message => <article key={message.id} className={`temp-ai-message ${message.role}${message.superseded ? " is-previous-answer" : ""}`}>
            <div className="temp-ai-message-avatar">{message.role === "user" ? String(account.name || account.username).slice(0, 1).toUpperCase() : "✧"}</div>
            <div className="temp-ai-message-content">
              <div className="temp-ai-message-label">{message.role === "user" ? "You" : message.superseded ? "Nish AI · Previous response" : "Nish AI"}</div>
              {message.role === "assistant" && message.toolUsage?.length > 0 && <div className="temp-ai-tool-timeline" aria-label="Tools used for this response">
                {message.toolUsage.map(tool => {
                  const results = Array.isArray(tool.results) ? tool.results.slice(0, 6) : [];
                  const toolSummary = tool.name === "search_web" && tool.state === "complete"
                    ? `Search the web (${results.length} result${results.length === 1 ? "" : "s"})`
                    : tool.summary || (tool.state === "running" ? "Working…" : tool.state === "complete" ? "Complete" : "Could not complete");
                  return <section className={`temp-ai-tool-item is-${tool.state}`} key={tool.key || tool.id}>
                    <div className="temp-ai-tool-row">
                      <span className="temp-ai-tool-icon" aria-hidden="true">{tool.name === "search_web" ? "⌕" : tool.name.startsWith("create_") ? "▤" : "∑"}</span>
                      <div className="temp-ai-tool-copy"><b>{toolLabels[tool.name] || "Using a tool"}</b><small>{toolSummary}</small>
                        {tool.query && <small className="temp-ai-tool-query">Query: {tool.query}</small>}
                      </div>
                      <span className={`temp-ai-tool-state is-${tool.state}`}>{tool.state === "running" ? "Working" : tool.state === "complete" ? "Done" : tool.summary || "Stopped"}</span>
                    </div>
                    {tool.name === "search_web" && results.length > 0 && <div className="temp-ai-search-results" aria-label={`Search results (${results.length})`}>
                      {results.map((result, index) => <a className="temp-ai-search-result" href={result.url} target="_blank" rel="noopener noreferrer" key={`${tool.key || tool.id}-${index}`}>
                        <b>{result.title}</b>
                        {(result.source || result.provider || result.publishedAt) && <small>{[result.source, result.provider, result.publishedAt].filter(Boolean).join(" · ")}</small>}
                        {result.snippet && <p>{result.snippet}</p>}
                        <small className="temp-ai-search-url">{result.url}</small>
                      </a>)}
                    </div>}
                  </section>;
                })}
              </div>}
              {message.content && <MessageContent content={message.content} />}
              {message.incomplete && <div className="temp-ai-incomplete" role="status">{message.incompleteReason === "text_file" ? "The text file was not finalized, so no download is available. Ask me to continue writing the file." : "The reply reached its output limit. Ask “continue” and I’ll pick up from here."}</div>}
              {message.role === "assistant" && activeAssistantId === message.id && busy && <div className="temp-ai-inline-thinking" role="status" aria-live="polite">
                <span className="temp-ai-dots"><i /><i /><i /></span><span>{activityText}</span><button type="button" onClick={stop}>Stop</button>
              </div>}
              {message.role === "assistant" && message.interrupted && activeAssistantId !== message.id && <div className="temp-ai-interrupted" role="status">
                <span>{retryRequest?.assistantMessage?.id === message.id ? "This reply was interrupted. Retry to continue it." : "This reply did not finish."}</span>
                {retryRequest?.assistantMessage?.id === message.id && !error && <button type="button" onClick={retryLastRequest} disabled={busy || retrySeconds > 0}>{retrySeconds > 0 ? `Retry in ${retrySeconds}s` : "Retry"}</button>}
              </div>}
              {message.artifacts?.length > 0 && <div className="temp-ai-artifacts">{message.artifacts.map(artifact => <div className={`temp-ai-artifact${artifact.expired ? " is-expired" : ""}`} key={artifact.id}>
                <span aria-hidden="true">{artifact.mediaType?.startsWith("image/") ? "◈" : artifact.mediaType === "application/pdf" ? "▧" : artifact.mediaType === "application/zip" ? "▣" : "▤"}</span><div><b>{artifact.filename}</b><small>{artifact.expired ? "Temporary file expired after refresh" : `Temporary · ${artifact.mediaType}`}</small></div>
                {!artifact.expired && <><button type="button" onClick={() => setPreviewArtifact(artifact)}>View</button><button type="button" onClick={() => downloadArtifact(artifact)}>Download</button></>}
              </div>)}</div>}
              {message.role === "assistant" && message.content && <div className="temp-ai-message-actions">
                <button type="button" className="temp-ai-icon-button" aria-label={speakingMessageId === message.id ? "Stop read aloud" : "Read aloud"} title={speakingMessageId === message.id ? "Stop read aloud" : "Read aloud"} aria-pressed={speakingMessageId === message.id} onClick={() => readAloud(message.content, message.id)}>
                  {speakingMessageId === message.id ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7h8v10H8z" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" /><path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a8.5 8.5 0 0 1 0 11" /></svg>}
                </button>
                {messages.at(-1)?.id === message.id && !message.superseded && !message.clientToolResult && <button type="button" className="temp-ai-icon-button" aria-label="Regenerate response" title="Regenerate response" disabled={busy || toolBusy} onClick={() => regenerateMessage(message.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.8 9A7 7 0 0 1 18 7l2 5M4 12l2 5a7 7 0 0 0 12.2-2" /></svg></button>}
              </div>}
            </div>
          </article>)}
          <div ref={bottomRef} />
        </div>}
        {error && <div className="temp-ai-error" role="alert">
          <span>{error}</span>
          {retryRequest && <button type="button" onClick={retryLastRequest} disabled={busy || retrySeconds > 0}>{retrySeconds > 0 ? `Retry in ${retrySeconds}s` : "Retry"}</button>}
          <button type="button" onClick={() => { setError(""); setRetryRequest(null); }}>Dismiss</button>
        </div>}
        <form className="temp-ai-composer" onSubmit={sendMessage}>
          <textarea ref={textareaRef} value={draft} maxLength={8_000} rows={1} disabled={!memoryLoaded || busy || toolBusy || retrySeconds > 0} placeholder={!memoryLoaded ? "Restoring this tab's conversation…" : toolBusy ? "Browser tool running…" : retrySeconds > 0 ? `Available in ${retrySeconds}s…` : "Message Temporary AI Chat…"}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(event); } }} />
          <div className="temp-ai-composer-footer"><span>Enter to send · Shift+Enter for a new line</span><span>{draft.length.toLocaleString()} / 8,000</span>
            <button type="submit" disabled={!draft.trim() || !memoryLoaded || busy || toolBusy || retrySeconds > 0}>Send <b>↑</b></button>
          </div>
        </form>
        <p className="temp-ai-disclaimer">Temporary session · powered by AI · verify important information.</p>
      </section>
    </div>
    {previewArtifact && <div className="temp-ai-preview-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setPreviewArtifact(null); }}>
      <section className="temp-ai-preview-dialog" role="dialog" aria-modal="true" aria-label={`Preview ${previewArtifact.filename}`}>
        <header><div><b>{previewArtifact.filename}</b><small>{previewArtifact.mediaType}</small></div><button type="button" aria-label="Close preview" onClick={() => setPreviewArtifact(null)}>×</button></header>
        <div className="temp-ai-preview-content">
          {previewArtifact.interactiveChart ? <iframe title={`Interactive ${previewArtifact.interactiveChart.type} chart preview`} sandbox="allow-scripts" srcDoc={interactiveChartPreview(previewArtifact.interactiveChart)} />
            : !previewUrl ? <p>Preparing preview…</p> : previewArtifact.mediaType === "application/pdf" ? <iframe title={`PDF preview of ${previewArtifact.filename}`} src={previewUrl} />
              : previewArtifact.mediaType?.startsWith("image/") ? <img src={previewUrl} alt={`Preview of ${previewArtifact.filename}`} />
              : previewArtifact.mediaType === "text/html" ? <iframe title={`HTML preview of ${previewArtifact.filename}`} sandbox={previewArtifact.interactive ? "allow-scripts" : ""} srcDoc={previewArtifact.interactive ? previewArtifact.content : isolatedHtmlPreview(previewArtifact.content)} />
                : previewArtifact.encoding !== "base64" ? <pre>{previewArtifact.content}</pre>
                  : <p>This file type can be downloaded but does not have an inline preview.</p>}
        </div>
        <footer><button type="button" onClick={() => downloadArtifact(previewArtifact)}>Download file</button><button type="button" onClick={() => setPreviewArtifact(null)}>Close</button></footer>
      </section>
    </div>}
    {toolboxOpen && <TempAIChatTools
      onClose={() => setToolboxOpen(false)}
      onStart={startBrowserTool}
      onComplete={completeBrowserTool}
      onFailure={failBrowserTool}
      onSpeak={(text, voice, rate, id) => readAloud(text, id, voice, rate)}
      onBusyChange={setToolBusy}
    />}
  </main>;
}
