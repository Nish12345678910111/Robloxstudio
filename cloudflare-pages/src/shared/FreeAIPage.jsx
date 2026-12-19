import React, { useEffect, useRef, useState } from "react";
import { usePageMeta } from "./usePageMeta.js";
import { normalizePinnedArtifactFiles } from "./nish-ai-chat-files.js";
import "./free-ai.css";

const API_PATH = "/free_ai/web/api";
const FREE_AI_PAGE_META = Object.freeze({
  title: "Free AI Chat & API | Nish Productions",
  description: "Try a stateless, password-free AI chat and streaming JSON API. No account or phone number required.",
  canonical: "https://nishproductions.pages.dev/free_ai/web",
  siteName: "Nish Productions",
  keywords: ["free AI chat", "stateless AI API", "streaming AI API", "Nish Productions"],
});
const MAX_MESSAGES = 64;
const MAX_MESSAGE_CHARS = 8_000;
const MAX_CONTEXT_CHARS = 80_000;

const EXAMPLE_REQUEST = JSON.stringify({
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

function functionCallingLabel(mode) {
  if (mode === "supported") return "Function calling documented";
  if (mode === "worker_dependent") return "Depends on online workers";
  if (mode === "best_effort") return "Best-effort tool calls";
  return "Depends on routed model";
}

function modelAvailabilityLabel(mode) {
  if (mode === "dynamic_workers") return "Models and workers change live";
  if (mode === "dynamic_free_router") return "Routes to changing free models";
  if (mode === "dynamic_router") return "Provider-managed model routing";
  return "Configured candidates; not probed";
}

export default function FreeAIPage() {
  usePageMeta(FREE_AI_PAGE_META);
  const [turns, setTurns] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [providerStatus, setProviderStatus] = useState(null);
  const [providerStatusLoading, setProviderStatusLoading] = useState(true);
  const abortRef = useRef(null);
  const endpoint = `${window.location.origin}${API_PATH}`;
  const curlExample = `curl --no-buffer --silent --show-error \\\n  -H "Content-Type: application/json" \\\n  --data '${EXAMPLE_REQUEST.replaceAll("'", "'\\''")}' \\\n  "${endpoint}"`;
  const history = turns.map(({ role, content }) => ({ role, content }));
  const historyCharacters = history.reduce((total, message) => total + message.content.length, 0);
  const remainingMessages = MAX_MESSAGES - history.length;
  useEffect(() => () => {
    const current = abortRef.current;
    abortRef.current = null;
    current?.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const loadProviderStatus = async () => {
      try {
        const response = await fetch(API_PATH, {
          method: "GET",
          credentials: "omit",
          signal: controller.signal,
          headers: { accept: "application/json" },
        });
        const payload = await response.json();
        if (!response.ok || !payload?.ok || !payload.providerStatus) throw new Error("Provider status is unavailable.");
        setProviderStatus(payload.providerStatus);
      } catch {
        if (!controller.signal.aborted) setProviderStatus(null);
      } finally {
        if (!controller.signal.aborted) setProviderStatusLoading(false);
      }
    };
    void loadProviderStatus();
    return () => controller.abort();
  }, []);

  const send = async event => {
    event?.preventDefault();
    const prompt = draft.trim();
    if (!prompt || busy) return;
    if (prompt.length > MAX_MESSAGE_CHARS) {
      setError(`A single message is limited to ${MAX_MESSAGE_CHARS.toLocaleString()} characters.`);
      return;
    }
    if (remainingMessages < 2 || historyCharacters + prompt.length > MAX_CONTEXT_CHARS) {
      setError("This temporary conversation has reached its context limit. Start a new chat to continue.");
      return;
    }

    const nextHistory = [...history, { role: "user", content: prompt }];
    const assistantIndex = turns.length + 1;
    setTurns([...turns, { role: "user", content: prompt }, { role: "assistant", content: "", artifacts: [], tools: [] }]);
    setDraft("");
    setError("");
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

    try {
      const response = await fetch(API_PATH, {
        method: "POST",
        credentials: "omit",
        signal: controller.signal,
        headers: { "content-type": "application/json", accept: "text/event-stream, application/json" },
        body: JSON.stringify({ messages: nextHistory, currentUserRequest: prompt }),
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
          updateAssistant(current => ({ ...current, content: current.content + payload.delta }));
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
        updateAssistant(current => current.content ? current : { ...current, content: "I couldn't complete that request. See the message above and try again." });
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
      <a className="free-ai-nav-link" href="#api">API guide <span aria-hidden="true">↘</span></a>
    </header>

    <section className="free-ai-hero">
      <div className="free-ai-eyebrow"><i /> NO ACCOUNT REQUIRED</div>
      <h1>Ideas in.<br /><em>Answers out.</em></h1>
      <p>A public, stateless AI chat and JSON API for quick questions, research, calculations, and generated files. No password or phone number required.</p>
      <div className="free-ai-hero-actions"><a className="free-ai-button" href="#try">Try a prompt <span aria-hidden="true">↓</span></a><a className="free-ai-text-link" href="#api">Read the API guide</a></div>
      <div className="free-ai-hero-orb" aria-hidden="true"><span>✳</span></div>
    </section>

    <section className="free-ai-feature-grid" aria-label="Capabilities">
      <article><span>01 / THINK</span><h2>Work through questions</h2><p>Get explanations, writing help, summaries, calculations, and step-by-step problem solving.</p></article>
      <article><span>02 / EXPLORE</span><h2>Look up public information</h2><p>Ask for current facts, public-page research, and supported live data. Verify important details from the returned sources.</p></article>
      <article><span>03 / CREATE</span><h2>Build downloadable files</h2><p>Request supported text and document formats, spreadsheets, PDFs, or original SVG illustrations. Artifacts arrive in the stream for you to download.</p></article>
      <article><span>04 / UNDERSTAND</span><h2>Use supplied context</h2><p>Include bounded text or workspace context in a request; image and sampled-video understanding may be available when the service supports it.</p></article>
    </section>

    <section className="free-ai-status" aria-labelledby="free-ai-status-heading">
      <div className="free-ai-status-intro">
        <div><span className="free-ai-kicker">CONFIGURATION SNAPSHOT</span><h2 id="free-ai-status-heading">Providers &amp; capabilities</h2><p>Only upstreams selected and configured for this deployment appear here. This is not a live health, quota, or billing check.</p></div>
        <span className="free-ai-status-count" aria-live="polite">{providerStatusLoading ? "Loading…" : providerStatus ? `${providerStatus.providers?.length || 0} configured` : "Unavailable"}</span>
      </div>
      <div className="free-ai-status-provider-grid">
        {providerStatus?.providers?.length ? providerStatus.providers.map(provider => <article key={provider.id}>
          <div className="free-ai-status-provider-head"><h3>{provider.name}</h3><span>{functionCallingLabel(provider.functionCalling)}<br />{modelAvailabilityLabel(provider.modelAvailability)}</span></div>
          <div className="free-ai-status-models">{provider.models.map(model => <code key={model}>{model}</code>)}</div>
        </article>) : <p className="free-ai-status-empty">{providerStatusLoading ? "Loading configured upstreams…" : providerStatus ? "No upstream provider is configured for this deployment." : "Configuration status is temporarily unavailable; you can still try the chat."}</p>}
      </div>
      {providerStatus && <div className="free-ai-status-capabilities">
        <p><b>Server tools</b><span>{providerStatus.capabilities?.serverTools?.available ? `${providerStatus.capabilities.serverTools.count} available; invocation depends on model support.` : "Unavailable"}</span></p>
        <p><b>Reliable function calling</b><span>{providerStatus.capabilities?.functionCalling?.reliableProviders?.length ? providerStatus.capabilities.functionCalling.reliableProviders.join(", ") : "Not confirmed for the currently configured models."}</span></p>
        <p><b>Images &amp; sampled video</b><span>{providerStatus.capabilities?.vision?.available ? providerStatus.capabilities.vision.providers.map(provider => `${provider.name} (${provider.models.join(", ")})`).join("; ") : "No vision model is configured."}</span></p>
      </div>}
      <p className="free-ai-status-note">Groq, OpenRouter, Cloudflare, and BazaarLink candidates may be used when configured; free-plan eligibility, quotas, model availability, and function-calling behavior can change. BazaarLink describes its auto:free limits as 10 requests/minute and 150/day, with best-effort tool calls. AI Horde depends on currently online workers and declared model capabilities, which this configuration snapshot does not query live.</p>
    </section>

    <section className="free-ai-playground" id="try">
      <div className="free-ai-section-heading"><div><span className="free-ai-kicker">A SMALL, PRIVATE-TO-THIS-TAB PLAYGROUND</span><h2>Try it now</h2></div><button type="button" className="free-ai-reset" onClick={reset} disabled={!turns.length && !busy}>New chat <span aria-hidden="true">↺</span></button></div>
      <div className="free-ai-chat-card">
        {!turns.length && <div className="free-ai-empty"><div className="free-ai-spark">✳</div><h3>What would you like to figure out?</h3><p>Send a prompt to start. This tab keeps the conversation only while it remains open.</p><div className="free-ai-suggestions"><button type="button" onClick={() => setDraft("Explain one useful way to reduce household food waste.")}>Explain a topic</button><button type="button" onClick={() => setDraft("Give me a simple checklist for planning a one-day city trip.")}>Make a checklist</button></div></div>}
        <div className="free-ai-messages" aria-live="polite">
          {turns.map((turn, index) => <article key={`${index}-${turn.role}`} className={`free-ai-message ${turn.role}`}>
            <div className="free-ai-message-label">{turn.role === "user" ? "YOU" : "NISH AI"}</div>
            <div className="free-ai-message-content">{turn.content || (busy && index === turns.length - 1 ? <span className="free-ai-thinking"><i /><i /><i /> Thinking</span> : null)}</div>
            {turn.tools?.length > 0 && <details className="free-ai-tool-details"><summary>{turn.tools.length} tool {turn.tools.length === 1 ? "step" : "steps"}</summary><ul>{turn.tools.map((tool, toolIndex) => <li key={`${tool.name}-${toolIndex}`}><b>{tool.name.replaceAll("_", " ")}</b>{tool.summary ? ` · ${tool.summary}` : ""}</li>)}</ul></details>}
            {turn.artifacts?.length > 0 && <div className="free-ai-artifacts"><strong>Created files</strong>{turn.artifacts.map((artifact, artifactIndex) => <button type="button" key={`${artifact.filename}-${artifactIndex}`} onClick={() => downloadArtifact(artifact)}><span aria-hidden="true">⇩</span>{artifact.filename || "Download file"}<small>{artifact.mediaType || "file"}</small></button>)}</div>}
          </article>)}
        </div>
        {error && <div className="free-ai-error" role="alert">{error}</div>}
        <form className="free-ai-composer" onSubmit={send}>
          <label className="free-ai-sr-only" htmlFor="free-ai-prompt">Your message</label>
          <textarea id="free-ai-prompt" value={draft} onChange={event => setDraft(event.target.value)} maxLength={MAX_MESSAGE_CHARS} placeholder="Ask a question, request a draft, or describe a file…" rows={3} disabled={busy} />
          <div className="free-ai-composer-footer"><span>{draft.length.toLocaleString()} / {MAX_MESSAGE_CHARS.toLocaleString()} · {Math.max(0, remainingMessages)} messages left in this context</span><div>{busy && <button type="button" className="free-ai-cancel" onClick={() => abortRef.current?.abort()}>Stop</button>}<button type="submit" className="free-ai-send" disabled={busy || !draft.trim()}>Send <span aria-hidden="true">↗</span></button></div></div>
        </form>
      </div>
      <p className="free-ai-playground-note">Conversation text stays in this page's memory only; it is not saved by this app. Reset the chat or close the tab to clear it.</p>
    </section>

    <section className="free-ai-api-section" id="api">
      <div className="free-ai-section-heading"><div><span className="free-ai-kicker">FOR DEVELOPERS</span><h2>A simple streaming API</h2></div><span className="free-ai-method">POST · SSE</span></div>
      <div className="free-ai-api-grid">
        <article className="free-ai-api-card free-ai-endpoint-card"><span className="free-ai-kicker">ENDPOINT</span><div className="free-ai-endpoint"><code>{endpoint}</code><button type="button" onClick={() => copy("endpoint", endpoint)}>{copied === "endpoint" ? "Copied" : "Copy"}</button></div><p>Send JSON with a conversation history; no Authorization header or API key is required. The response is a Server-Sent Events stream; read each <code>data:</code> line as JSON.</p><div className="free-ai-api-limit"><b>Request bounds</b><span>4 MiB total · 64 messages · 8,000 characters per message</span><span>80,000 characters of conversation context</span></div></article>
        <article className="free-ai-api-card free-ai-code-card"><div className="free-ai-code-head"><span>REQUEST BODY</span><button type="button" onClick={() => copy("request", EXAMPLE_REQUEST)}>{copied === "request" ? "Copied" : "Copy JSON"}</button></div><pre><code>{EXAMPLE_REQUEST}</code></pre></article>
      </div>
      <article className="free-ai-api-card free-ai-curl-card"><div className="free-ai-code-head"><span>STREAM WITH CURL</span><button type="button" onClick={() => copy("curl", curlExample)}>{copied === "curl" ? "Copied" : "Copy command"}</button></div><pre><code>{curlExample}</code></pre></article>
      <div className="free-ai-api-footnotes"><p><b>Stream events:</b> <code>content</code> for text, <code>artifact</code> for generated-file bytes, and <code>pinned_files</code> to confirm the request-scoped files that are delivered; consume only file IDs listed in <code>pinned_files</code> with their matching <code>artifact</code> events. <code>tool</code>/<code>tools_used</code> report server actions, and <code>done</code> or <code>error</code> finishes the stream. No client-side tool handoffs are offered.</p><p><b>Optional request context:</b> send <code>workspaceFiles</code> or client-provided <code>pinnedFiles</code> as arrays of <code>{"{ filename, content }"}</code>; <code>attachments</code> accepts extracted UTF-8 text only. When supported, include <code>visionDescription</code>, an image as <code>visionImage: {"{ imageBase64, mediaType }"}</code>, or up to eight timestamped <code>videoFrames</code>. Context is bounded, request-only, and must be sent again when needed.</p><p><b>Stateless by design:</b> resend the messages you want the model to see on every call. Database, account memory, sign-in, chat-title persistence, and resumable/client handoff state are not available on this endpoint.</p></div>
    </section>

    <section className="free-ai-privacy">
      <div className="free-ai-privacy-symbol">◎</div><div><span className="free-ai-kicker">A NOTE ABOUT PRIVACY & AVAILABILITY</span><h2>Use it thoughtfully.</h2><p>This app does not save your prompts, conversation transcript, or generated files in its database. A short-lived, per-instance in-memory counter uses your network IP for abuse limits (8 requests per minute and 60 per hour); those limits are best-effort and may vary across service instances. Requests are processed by external AI services, which may apply their own logging, retention, and availability rules. Avoid sending passwords, API keys, financial details, or other sensitive information. Free capacity and response times can change.</p></div>
    </section>

    <footer className="free-ai-footer"><a href="/home">Nish Productions</a><span>Free access · No account · No persistent chat</span><a href="#top" onClick={event => { event.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Back to top ↑</a></footer>
  </main>;
}
