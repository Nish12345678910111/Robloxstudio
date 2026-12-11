"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AccountMenu from "./AccountMenu.jsx";
import { buildConversationHistory } from "./tempaichat-history.js";
import { isPuterFallbackEligible, requestPuterFallback } from "./puter-fallback.js";
import "./tempaichat.css";

const CLOUDFLARE_CHAT = "https://nishproductions.pages.dev/chat/";
const makeId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const activityLabels = {
  thinking: "Thinking…",
  searching: "Searching the web…",
  puter: "Generating with Puter…",
};
const toolLabels = {
  search_web: "Web search",
  calculate: "Calculator",
  convert_units: "Unit conversion",
  get_current_time: "Current time",
  create_text_file: "File creation",
  create_pdf_file: "PDF document",
  create_json_file: "JSON file",
  create_csv_file: "CSV file",
  create_svg_image: "SVG image",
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

async function readEvents(response, onEvent) {
  if (!response.body) throw new Error("The AI stream was empty.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      let boundary;
      while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const eventText = buffer.slice(0, boundary);
        const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)[0];
        buffer = buffer.slice(boundary + separator.length);
        const data = eventText.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
        if (!data) continue;
        let event;
        try { event = JSON.parse(data); } catch { continue; }
        onEvent(event);
        if (event.type === "done" || event.type === "error") return;
      }
      if (done) break;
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

export default function TempAIChatPage() {
  const [account, setAccount] = useState(null);
  const [checkingAccount, setCheckingAccount] = useState(true);
  const [accountError, setAccountError] = useState("");
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState("");
  const [toolUsage, setToolUsage] = useState([]);
  const [retryRequest, setRetryRequest] = useState(null);
  const [fallbackRequest, setFallbackRequest] = useState(null);
  const [retryNotBefore, setRetryNotBefore] = useState(0);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [previewArtifact, setPreviewArtifact] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [speakingMessageId, setSpeakingMessageId] = useState(null);
  const [error, setError] = useState("");
  const abortRef = useRef(null);
  const speechRef = useRef(null);
  const bottomRef = useRef(null);
  const textareaRef = useRef(null);
  const fallbackDenyRef = useRef(null);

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
    const clearTemporarySession = () => {
      abortRef.current?.abort();
      window.speechSynthesis?.cancel();
      speechRef.current = null;
      setSpeakingMessageId(null);
      setRetryRequest(null); setFallbackRequest(null);
      setMessages([]); setDraft("");
    };
    window.addEventListener("pagehide", clearTemporarySession);
    return () => { window.removeEventListener("pagehide", clearTemporarySession); abortRef.current?.abort(); };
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

  const stop = useCallback(() => {
    const stoppedPuterFallback = activity === "puter";
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setActivity("");
    setToolUsage([]);
    if (stoppedPuterFallback) setError("Stopped waiting for Puter. If the request had started, Puter may still finish processing the message already sent.");
  }, [activity]);
  useEffect(() => {
    if (!fallbackRequest) return;
    fallbackDenyRef.current?.focus();
    const closeOnEscape = event => { if (event.key === "Escape") setFallbackRequest(null); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [fallbackRequest]);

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
    setMessages(current => current.map(message => message.id === id ? updater(message) : message));
  }

  async function requestAssistant(history, assistantMessage, failureText = "The AI request failed. Please try again.") {
    if (blockDuringCooldown()) return false;
    setError(""); setActivity("thinking"); setToolUsage([]); setRetryRequest(null); setFallbackRequest(null); setBusy(true);
    const abort = new AbortController();
    abortRef.current = abort;
    let streamError = "";
    let streamRetryAfterSeconds = 0;
    let fallbackEligible = false;
    let responseReceived = false;
    let streamingResponse = false;
    let completed = false;
    try {
      const response = await fetch("/api/ai-chat", {
        method: "POST", cache: "no-store", signal: abort.signal,
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ messages: history }),
      });
      responseReceived = true;
      if (response.status === 401) {
        location.replace("/tempaichat/login?next=%2Ftempaichat");
        return false;
      }
      if (!response.ok) {
        if (response.status === 429) deferRequests(retryAfterSeconds(response.headers.get("retry-after")) || 60);
        const data = await response.json().catch(() => null);
        fallbackEligible = isPuterFallbackEligible({ status: response.status, code: data?.code });
        const error = typeof data?.error === "string" && data.error.trim()
          ? data.error
          : `${failureText} (HTTP ${response.status}).`;
        const requestIds = responseRequestIds(response);
        throw new Error(requestIds ? `${error} [${requestIds}]` : error);
      }
      streamingResponse = true;
      await readEvents(response, event => {
        if (event.type === "delta" && typeof event.text === "string") {
          setActivity("");
          updateMessage(assistantMessage.id, message => ({ ...message, content: message.content + event.text }));
        } else if (event.type === "status") {
          setActivity(String(event.status || "thinking").slice(0, 60));
        } else if (event.type === "tool") {
          const label = toolLabels[event.name];
          const id = Number(event.id);
          if (!label || !Number.isSafeInteger(id)) return;
          const state = ["running", "complete", "failed"].includes(event.state) ? event.state : "running";
          const summary = typeof event.summary === "string" ? event.summary.slice(0, 80) : "";
          setToolUsage(current => {
            const existing = current.findIndex(tool => tool.id === id);
            const tool = { id, label, state, summary };
            if (existing < 0) return [...current, tool];
            return current.map((entry, index) => index === existing ? tool : entry);
          });
        } else if (event.type === "artifact" && event.artifact && typeof event.artifact.content === "string") {
          const artifact = event.artifact;
          updateMessage(assistantMessage.id, message => {
            const artifacts = Array.isArray(message.artifacts) ? message.artifacts : [];
            const remaining = artifacts.filter(item => item.filename !== artifact.filename || item.mediaType !== artifact.mediaType);
            return { ...message, artifacts: [...remaining, artifact] };
          });
        } else if (event.type === "error") {
          if (isPuterFallbackEligible({ source: event.source })) fallbackEligible = true;
          const message = String(event.error || "The response was interrupted. Please retry.");
          const requestIds = responseRequestIds(response);
          streamError = requestIds ? `${message} [${requestIds}]` : message;
          if (Number.isSafeInteger(event.retryAfterSeconds) && event.retryAfterSeconds > 0 && event.retryAfterSeconds <= 604_800) {
            streamRetryAfterSeconds = event.retryAfterSeconds;
          }
        } else if (event.type === "done") {
          completed = true;
          setActivity("");
        }
      });
      if (streamError) throw new Error(streamError);
      if (!completed) throw new Error("The response ended before it was complete. Please retry.");
      return true;
    } catch (reason) {
      if (reason?.name !== "AbortError") {
        if (!responseReceived || (streamingResponse && !completed && !streamError)) fallbackEligible = true;
        if (streamRetryAfterSeconds > 0) deferRequests(streamRetryAfterSeconds);
        const message = typeof reason?.message === "string" && reason.message.trim()
          ? reason.message
          : `${failureText} Please retry.`;
        const failedRequest = { history, assistantMessage, failureText, fallbackEligible };
        setError(message);
        setRetryRequest(failedRequest);
        setFallbackRequest(fallbackEligible ? failedRequest : null);
      }
      return false;
    } finally {
      if (abortRef.current === abort) {
        abortRef.current = null;
        setBusy(false);
        setActivity("");
        textareaRef.current?.focus();
      }
    }
  }

  async function sendMessage(event) {
    event?.preventDefault?.();
    const content = draft.trim();
    if (!content || busy || !account) return;
    if (blockDuringCooldown()) return;
    if (content.length > 8_000) { setError("Messages can contain up to 8,000 characters."); return; }
    setDraft("");
    const userMessage = { id: makeId(), role: "user", content };
    const assistantMessage = { id: makeId(), role: "assistant", content: "", artifacts: [] };
    const history = buildConversationHistory([...messages, userMessage]);
    setMessages(current => [...current, userMessage, assistantMessage]);
    await requestAssistant(history, assistantMessage, "Could not send your message.");
  }

  async function regenerateMessage(messageId) {
    if (busy || !account || blockDuringCooldown()) return;
    const index = messages.findIndex(message => message.id === messageId);
    const oldAnswer = messages[index];
    if (index < 0 || oldAnswer?.role !== "assistant" || oldAnswer.superseded || !String(oldAnswer.content || "").trim()) return;
    const history = buildConversationHistory(messages.slice(0, index));
    if (!history.length || history.at(-1)?.role !== "user") {
      setError("Could not regenerate this answer because its original question is missing.");
      return;
    }
    const newAnswer = { id: makeId(), role: "assistant", content: "", artifacts: [], regeneratedFrom: messageId };
    setMessages(current => [...current.map(message => message.id === messageId ? { ...message, superseded: true } : message), newAnswer]);
    await requestAssistant(history, newAnswer, "Could not regenerate this answer.");
  }

  async function retryLastRequest() {
    const failed = retryRequest;
    if (!failed || busy || blockDuringCooldown()) return;
    updateMessage(failed.assistantMessage.id, message => ({ ...message, content: "" }));
    await requestAssistant(failed.history, failed.assistantMessage, failed.failureText);
  }

  async function runPuterFallback(failed = fallbackRequest) {
    if (!failed || busy) return;
    setFallbackRequest(null);
    setError(""); setActivity("puter"); setToolUsage([]); setBusy(true);
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const content = await requestPuterFallback(failed.history, { signal: abort.signal });
      updateMessage(failed.assistantMessage.id, message => ({ ...message, content, fallbackProvider: "Puter" }));
      setError(""); setRetryRequest(null);
    } catch (reason) {
      if (reason?.name !== "AbortError") {
        setError("Puter could not complete this fallback. No reply was received; you can try again or retry the primary model.");
      }
    } finally {
      if (abortRef.current === abort) {
        abortRef.current = null;
        setBusy(false); setActivity(""); setToolUsage([]);
        textareaRef.current?.focus();
      }
    }
  }

  function newTemporaryChat() {
    if (busy) stop();
    window.speechSynthesis?.cancel();
    speechRef.current = null; setSpeakingMessageId(null); setPreviewArtifact(null);
    setMessages([]); setError(""); setDraft(""); setActivity(""); setToolUsage([]); setRetryRequest(null); setFallbackRequest(null);
    textareaRef.current?.focus();
  }

  function closeChat() {
    if (busy) stop();
    window.speechSynthesis?.cancel();
    speechRef.current = null; setSpeakingMessageId(null); setPreviewArtifact(null);
    setMessages([]); setActivity(""); setToolUsage([]); setRetryRequest(null); setFallbackRequest(null);
    location.assign("/home");
  }

  function readAloud(text, messageId) {
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      setError("Text-to-speech is not supported in this browser.");
      return;
    }
    if (speechRef.current?.id === messageId) {
      window.speechSynthesis.cancel();
      speechRef.current = null;
      setSpeakingMessageId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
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
  }

  if (checkingAccount) return <main className="temp-ai-check"><span className="temp-ai-spinner" />Opening your temporary AI chat…</main>;
  if (!account) return <main className="temp-ai-check temp-ai-check-error"><section><b>Sign in to use Temporary AI Chat</b><p>{accountError || "Use your Nish Productions account to continue."}</p>
    <a href="/tempaichat/login?next=%2Ftempaichat">Continue to sign in</a></section></main>;

  const activityText = activityLabels[activity] || (activity ? activity.slice(0, 80) : "Thinking…");
  const retrySeconds = retryWaitSeconds();
  return <main className="temp-ai-page">
    <header className="temp-ai-header">
      <a className="temp-ai-brand" href="/home"><span>✧</span><div><b>Temporary AI Chat</b><small>NISH PRODUCTIONS</small></div></a>
      <div className="temp-ai-header-center"><span className="temp-ai-model">MODEL <b>auto:free</b></span><span className="temp-ai-ephemeral">Temporary · not saved</span></div>
      <div className="temp-ai-header-actions">
        <a className="temp-ai-app-link" href={CLOUDFLARE_CHAT}>Nish Chat</a>
        <button className="temp-ai-close" type="button" aria-label="Close and clear temporary chat" title="Close and clear temporary chat" onClick={closeChat}>×</button>
        <AccountMenu user={account} currentProduct="Temporary AI Chat" />
      </div>
    </header>
    <div className="temp-ai-layout">
      <aside className="temp-ai-sidebar">
        <button type="button" className="temp-ai-new" onClick={newTemporaryChat}>＋ New temporary chat</button>
        <section className="temp-ai-sidebar-card"><small>SESSION MEMORY</small><b>Only while this page is open</b><p>Messages live in this tab's memory and are sent as context when you chat. Refreshing or closing this page clears them.</p></section>
        <section className="temp-ai-sidebar-card"><small>BUILT-IN TOOLS</small><ul>
          <li><span>⌕</span> Public web search</li><li><span>∑</span> Calculator &amp; unit conversion</li><li><span>◷</span> Current date &amp; time by timezone</li><li><span>▤</span> Text, Markdown, JSON, CSV, HTML, XML &amp; code</li><li><span>▧</span> Downloadable PDFs with browser preview</li><li><span>◈</span> Safe downloadable SVG images</li><li><span>◖</span> Read aloud &amp; regenerate controls</li>
        </ul></section>
        <section className="temp-ai-privacy"><b>Privacy note</b><p>Your messages are not saved in our database. Conversation context is sent to the configured AI service. If it fails, you may choose a Puter.js fallback; the AI prompt then contains only your latest message, not earlier turns. Puter selects its default model and may request sign-in or process account and connection data under its own policies, limits or charges. The fallback is text-only and cannot use this chat's built-in tools. Do not include passwords or confidential data.</p></section>
      </aside>
      <section className="temp-ai-chat" aria-label="Temporary AI conversation">
        {messages.length === 0 ? <div className="temp-ai-welcome">
          <div className="temp-ai-orbit" aria-hidden="true">✧</div><p className="temp-ai-eyebrow">A CLEAN SLATE, EVERY TIME</p>
          <h1>What can I help<br /><em>you make today?</em></h1>
          <p className="temp-ai-welcome-copy">Ask a question, search the web, calculate, or create downloadable files with in-chat previews.</p>
          <div className="temp-ai-suggestions"><button onClick={() => setDraft("Search the web for the latest news about AI safety.")}>⌕ Search the web</button><button onClick={() => setDraft("Create a short Markdown checklist for planning a project.")}>▤ Make a file</button><button onClick={() => setDraft("Create a one-page PDF checklist for planning a project.")}>▧ Make a PDF</button><button onClick={() => setDraft("Convert 25 kilometers to miles and explain the result.")}>∑ Calculate</button></div>
        </div> : <div className="temp-ai-messages">
          {messages.map(message => <article key={message.id} className={`temp-ai-message ${message.role}${message.superseded ? " is-previous-answer" : ""}`}>
            <div className="temp-ai-message-avatar">{message.role === "user" ? String(account.name || account.username).slice(0, 1).toUpperCase() : "✧"}</div>
            <div className="temp-ai-message-content">
              <div className="temp-ai-message-label">{message.role === "user" ? "You" : message.fallbackProvider ? `Nish AI · ${message.fallbackProvider} fallback` : message.superseded ? "Nish AI · Previous response" : "Nish AI"}</div>
              {message.content ? <p>{linkedText(message.content)}</p> : message.role === "assistant" && busy && activity ? <div className="temp-ai-inline-thinking"><span className="temp-ai-dots"><i /><i /><i /></span>{activityText}</div> : null}
              {message.artifacts?.length > 0 && <div className="temp-ai-artifacts">{message.artifacts.map(artifact => <div className="temp-ai-artifact" key={artifact.id}>
                <span aria-hidden="true">{artifact.mediaType === "image/svg+xml" ? "◈" : artifact.mediaType === "application/pdf" ? "▧" : "▤"}</span><div><b>{artifact.filename}</b><small>Temporary · {artifact.mediaType}</small></div>
                <button type="button" onClick={() => setPreviewArtifact(artifact)}>View</button>
                <button type="button" onClick={() => downloadArtifact(artifact)}>Download</button>
              </div>)}</div>}
              {message.role === "assistant" && message.content && <div className="temp-ai-message-actions">
                <button type="button" className="temp-ai-icon-button" aria-label={speakingMessageId === message.id ? "Stop read aloud" : "Read aloud"} title={speakingMessageId === message.id ? "Stop read aloud" : "Read aloud"} aria-pressed={speakingMessageId === message.id} onClick={() => readAloud(message.content, message.id)}>
                  {speakingMessageId === message.id ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7h8v10H8z" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" /><path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a8.5 8.5 0 0 1 0 11" /></svg>}
                </button>
                {messages.at(-1)?.id === message.id && !message.superseded && <button type="button" className="temp-ai-icon-button" aria-label="Regenerate response" title="Regenerate response" disabled={busy} onClick={() => regenerateMessage(message.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.8 9A7 7 0 0 1 18 7l2 5M4 12l2 5a7 7 0 0 0 12.2-2" /></svg></button>}
              </div>}
            </div>
          </article>)}
          {busy && activity && <div className="temp-ai-thinking-box" role="status" aria-live="polite">
            <span className="temp-ai-dots"><i /><i /><i /></span>
            <div className="temp-ai-activity-copy">
              <b>{activityText}</b>
              {toolUsage.length > 0 && <ul className="temp-ai-tool-usage" aria-label="Tools used for this response">{toolUsage.map(tool => <li key={tool.id} className={`is-${tool.state}`}><span>{tool.label}</span><small>{tool.summary || (tool.state === "running" ? "Running…" : "Complete")}</small></li>)}</ul>}
              <small>Showing tool usage and brief status only; private reasoning stays private.</small>
            </div>
                <button type="button" onClick={stop}>{activity === "puter" ? "Stop waiting" : "Stop"}</button>
          </div>}
          <div ref={bottomRef} />
        </div>}
        {error && <div className="temp-ai-error" role="alert">
          <span>{error}</span>
          {retryRequest?.fallbackEligible && !fallbackRequest && <button type="button" onClick={() => setFallbackRequest(retryRequest)} disabled={busy}>Switch to Puter</button>}
          {retryRequest && <button type="button" onClick={retryLastRequest} disabled={busy || retrySeconds > 0}>{retrySeconds > 0 ? `Retry in ${retrySeconds}s` : "Retry"}</button>}
          <button type="button" onClick={() => { setError(""); setRetryRequest(null); setFallbackRequest(null); }}>Dismiss</button>
        </div>}
        <form className="temp-ai-composer" onSubmit={sendMessage}>
          <textarea ref={textareaRef} value={draft} maxLength={8_000} rows={1} disabled={busy || retrySeconds > 0} placeholder={retrySeconds > 0 ? `Available in ${retrySeconds}s…` : "Message Temporary AI Chat…"}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(event); } }} />
          <div className="temp-ai-composer-footer"><span>Enter to send · Shift+Enter for a new line</span><span>{draft.length.toLocaleString()} / 8,000</span>
            <button type="submit" disabled={!draft.trim() || busy || retrySeconds > 0}>Send <b>↑</b></button>
          </div>
        </form>
        <p className="temp-ai-disclaimer">Temporary session · powered by the auto:free model · verify important information.</p>
      </section>
    </div>
    {fallbackRequest && <div className="temp-ai-preview-backdrop">
      <section className="temp-ai-preview-dialog temp-ai-fallback-dialog" role="dialog" aria-modal="true" aria-labelledby="temp-ai-fallback-title" aria-describedby="temp-ai-fallback-details">
        <header><div><b id="temp-ai-fallback-title">Primary AI is unavailable</b></div></header>
        <div className="temp-ai-fallback-content" id="temp-ai-fallback-details">
          <p>Would you like to switch this reply to Puter?</p>
              <p>The AI prompt contains only your latest message; earlier chat turns are not included. Puter selects its default model and may request sign-in or process account and connection data under its own policies, usage limits or charges.</p>
          <p>This fallback is text-only and cannot use Temporary AI Chat's built-in search or file tools.</p>
        </div>
        <footer>
          <button ref={fallbackDenyRef} type="button" onClick={() => setFallbackRequest(null)}>No thanks</button>
          <button type="button" onClick={() => runPuterFallback()} disabled={busy}>Send latest message to Puter</button>
        </footer>
      </section>
    </div>}
    {previewArtifact && <div className="temp-ai-preview-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setPreviewArtifact(null); }}>
      <section className="temp-ai-preview-dialog" role="dialog" aria-modal="true" aria-label={`Preview ${previewArtifact.filename}`}>
        <header><div><b>{previewArtifact.filename}</b><small>{previewArtifact.mediaType}</small></div><button type="button" aria-label="Close preview" onClick={() => setPreviewArtifact(null)}>×</button></header>
        <div className="temp-ai-preview-content">
          {!previewUrl ? <p>Preparing preview…</p> : previewArtifact.mediaType === "application/pdf" ? <iframe title={`PDF preview of ${previewArtifact.filename}`} src={previewUrl} />
            : previewArtifact.mediaType === "image/svg+xml" ? <img src={previewUrl} alt={`Preview of ${previewArtifact.filename}`} />
              : previewArtifact.mediaType === "text/html" ? <iframe title={`HTML preview of ${previewArtifact.filename}`} sandbox="" srcDoc={isolatedHtmlPreview(previewArtifact.content)} />
                : previewArtifact.encoding !== "base64" ? <pre>{previewArtifact.content}</pre>
                  : <p>This file type can be downloaded but does not have an inline preview.</p>}
        </div>
        <footer><button type="button" onClick={() => downloadArtifact(previewArtifact)}>Download file</button><button type="button" onClick={() => setPreviewArtifact(null)}>Close</button></footer>
      </section>
    </div>}
  </main>;
}
