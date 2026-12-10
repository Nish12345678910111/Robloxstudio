"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AccountMenu from "./AccountMenu.jsx";
import "./tempaichat.css";

const CLOUDFLARE_CHAT = "https://nishproductions.pages.dev/chat/";
const makeId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const activityLabels = {
  thinking: "Thinking…",
  searching: "Searching the web…",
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

function downloadArtifact(artifact) {
  const blob = new Blob([artifact.content], { type: artifact.mediaType || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = artifact.filename || "nish-chat-artifact.txt";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function TempAIChatPage() {
  const [account, setAccount] = useState(null);
  const [checkingAccount, setCheckingAccount] = useState(true);
  const [accountError, setAccountError] = useState("");
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState("");
  const [error, setError] = useState("");
  const abortRef = useRef(null);
  const bottomRef = useRef(null);
  const textareaRef = useRef(null);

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
    const clearTemporarySession = () => { abortRef.current?.abort(); setMessages([]); setDraft(""); };
    window.addEventListener("pagehide", clearTemporarySession);
    return () => { window.removeEventListener("pagehide", clearTemporarySession); abortRef.current?.abort(); };
  }, []);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setActivity("");
  }, []);

  function updateMessage(id, updater) {
    setMessages(current => current.map(message => message.id === id ? updater(message) : message));
  }

  async function sendMessage(event) {
    event?.preventDefault?.();
    const content = draft.trim();
    if (!content || busy || !account) return;
    if (content.length > 8_000) { setError("Messages can contain up to 8,000 characters."); return; }
    setDraft(""); setError(""); setActivity("thinking"); setBusy(true);
    const userMessage = { id: makeId(), role: "user", content };
    const assistantMessage = { id: makeId(), role: "assistant", content: "", artifacts: [] };
    const history = [...messages, userMessage].map(({ role, content: text }) => ({ role, content: text })).slice(-48);
    setMessages(current => [...current, userMessage, assistantMessage]);
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const response = await fetch("/api/ai-chat", {
        method: "POST", cache: "no-store", signal: abort.signal,
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ messages: history }),
      });
      if (response.status === 401) {
        location.replace("/tempaichat/login?next=%2Ftempaichat");
        return;
      }
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Could not send your message.");
      }
      await readEvents(response, event => {
        if (event.type === "delta" && typeof event.text === "string") {
          updateMessage(assistantMessage.id, message => ({ ...message, content: message.content + event.text }));
        } else if (event.type === "status") {
          setActivity(String(event.status || "thinking").slice(0, 60));
        } else if (event.type === "artifact" && event.artifact && typeof event.artifact.content === "string") {
          const artifact = event.artifact;
          updateMessage(assistantMessage.id, message => ({ ...message, artifacts: [...message.artifacts, artifact] }));
        } else if (event.type === "error") {
          setError(String(event.error || "The response was interrupted."));
        } else if (event.type === "done") {
          setActivity("");
        }
      });
    } catch (reason) {
      if (reason.name !== "AbortError") setError(reason.message || "The AI request failed. Please try again.");
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
      setBusy(false);
      setActivity("");
      textareaRef.current?.focus();
    }
  }

  function newTemporaryChat() {
    if (busy) stop();
    setMessages([]); setError(""); setDraft("");
    textareaRef.current?.focus();
  }

  function closeChat() {
    if (busy) stop();
    setMessages([]);
    location.assign("/home");
  }

  function readAloud(text) {
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      setError("Text-to-speech is not supported in this browser.");
      return;
    }
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }

  if (checkingAccount) return <main className="temp-ai-check"><span className="temp-ai-spinner" />Opening your temporary AI chat…</main>;
  if (!account) return <main className="temp-ai-check temp-ai-check-error"><section><b>Sign in to use Temporary AI Chat</b><p>{accountError || "Use your Nish Productions account to continue."}</p>
    <a href="/tempaichat/login?next=%2Ftempaichat">Continue to sign in</a></section></main>;

  const activityText = activityLabels[activity] || (activity ? activity.slice(0, 80) : "Thinking…");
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
          <li><span>⌕</span> Public web search</li><li><span>∑</span> Calculator &amp; unit conversion</li><li><span>▤</span> Text, Markdown, JSON &amp; CSV files</li><li><span>◈</span> Safe downloadable SVG images</li><li><span>◖</span> Browser text-to-speech</li>
        </ul></section>
        <section className="temp-ai-privacy"><b>Privacy note</b><p>Your messages are not saved in our database. When you send them, conversation context is sent to the configured AI provider to generate a reply. Do not include passwords or confidential data.</p></section>
      </aside>
      <section className="temp-ai-chat" aria-label="Temporary AI conversation">
        {messages.length === 0 ? <div className="temp-ai-welcome">
          <div className="temp-ai-orbit" aria-hidden="true">✧</div><p className="temp-ai-eyebrow">A CLEAN SLATE, EVERY TIME</p>
          <h1>What can I help<br /><em>you make today?</em></h1>
          <p className="temp-ai-welcome-copy">Ask a question, search the web, work through a calculation, or create a file or SVG image.</p>
          <div className="temp-ai-suggestions"><button onClick={() => setDraft("Search the web for the latest news about AI safety.")}>⌕ Search the web</button><button onClick={() => setDraft("Create a short Markdown checklist for planning a project.")}>▤ Make a file</button><button onClick={() => setDraft("Convert 25 kilometers to miles and explain the result.")}>∑ Calculate</button></div>
        </div> : <div className="temp-ai-messages">
          {messages.map(message => <article key={message.id} className={`temp-ai-message ${message.role}`}>
            <div className="temp-ai-message-avatar">{message.role === "user" ? String(account.name || account.username).slice(0, 1).toUpperCase() : "✧"}</div>
            <div className="temp-ai-message-content">
              <div className="temp-ai-message-label">{message.role === "user" ? "You" : "Nish AI"}</div>
              {message.content ? <p>{linkedText(message.content)}</p> : message.role === "assistant" && busy ? <div className="temp-ai-inline-thinking"><span className="temp-ai-dots"><i /><i /><i /></span>{activityText}</div> : null}
              {message.artifacts?.length > 0 && <div className="temp-ai-artifacts">{message.artifacts.map(artifact => <div className="temp-ai-artifact" key={artifact.id}>
                <span aria-hidden="true">{artifact.mediaType === "image/svg+xml" ? "◈" : "▤"}</span><div><b>{artifact.filename}</b><small>Temporary download · {artifact.mediaType}</small></div>
                <button type="button" onClick={() => downloadArtifact(artifact)}>Download</button>
              </div>)}</div>}
              {message.role === "assistant" && message.content && <button type="button" className="temp-ai-speak" onClick={() => readAloud(message.content)}>◖ Read aloud</button>}
            </div>
          </article>)}
          {busy && <div className="temp-ai-thinking-box" role="status" aria-live="polite"><span className="temp-ai-dots"><i /><i /><i /></span><div><b>{activityText}</b><small>Showing tool activity only, not private reasoning.</small></div><button type="button" onClick={stop}>Stop</button></div>}
          <div ref={bottomRef} />
        </div>}
        {error && <div className="temp-ai-error" role="alert"><span>{error}</span><button type="button" onClick={() => setError("")}>Dismiss</button></div>}
        <form className="temp-ai-composer" onSubmit={sendMessage}>
          <textarea ref={textareaRef} value={draft} maxLength={8_000} rows={1} disabled={busy} placeholder="Message Temporary AI Chat…"
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(event); } }} />
          <div className="temp-ai-composer-footer"><span>Enter to send · Shift+Enter for a new line</span><span>{draft.length.toLocaleString()} / 8,000</span>
            <button type="submit" disabled={!draft.trim() || busy}>Send <b>↑</b></button>
          </div>
        </form>
        <p className="temp-ai-disclaimer">Temporary session · powered by the auto:free model · verify important information.</p>
      </section>
    </div>
  </main>;
}
