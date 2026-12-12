import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NISH_DEVTOOLS, NISH_DEVTOOLS_CATEGORIES, NISH_DEVTOOL_BY_SLUG } from "./nish-devtools-catalog.js";
import { byteLength, formatBytes, runNishDevTool, sizeDelta } from "./nish-devtools-core.js";
import { getNishDevToolSeo } from "./nish-devtools-seo.js";
import "./nishdevtools.css";

const ROOT_PATH = "/nishdevtools";
const textFileExtensions = new Set(["txt", "md", "markdown", "json", "csv", "js", "mjs", "cjs", "css", "html", "svg", "xml", "yaml", "yml", "toml", "sql", "sh", "lua", "luau", "py", "diff", "b64", "jwt"]);
const TOOL_FILTERS = ["All", ...NISH_DEVTOOLS_CATEGORIES];
const TOOL_SEARCH_PLACEHOLDER = "Search 115 tools (e.g. Base64, Gothic Fonts, Video FPS, JSON, PDF)...";

function matchesToolFilter(item, filter) {
  return !filter || filter === "All" || item.category === filter;
}

function currentSlug() {
  const pathname = String(window.location.pathname || "").replace(/\/+$/, "");
  if (!pathname.startsWith(`${ROOT_PATH}/`)) return "";
  try { return decodeURIComponent(pathname.slice(ROOT_PATH.length + 1)); }
  catch { return ""; }
}

function makeOptions(tool) {
  return Object.fromEntries((tool?.controls || []).map(control => [control.key, control.initial]));
}

function toolHref(slug) {
  return slug ? `${ROOT_PATH}/${encodeURIComponent(slug)}` : `${ROOT_PATH}/`;
}

function ArrowIcon() {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h11M10 4.5 15.5 10 10 15.5" /></svg>;
}

function formatElapsed(startedAt) {
  if (!startedAt) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1_000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function supportedRecorderMime(candidates) {
  if (typeof MediaRecorder === "undefined") return "";
  return candidates.find(type => MediaRecorder.isTypeSupported(type)) || "";
}

function InputControl({ control, value, onChange }) {
  const id = `nish-devtools-${control.key}`;
  if (control.type === "checkbox") return <label className="nd-control nd-checkbox" htmlFor={id}>
    <span>{control.label}</span><input id={id} type="checkbox" checked={Boolean(value)} onChange={event => onChange(event.target.checked)} /><i aria-hidden="true" />
  </label>;
  if (control.type === "select") return <label className="nd-control" htmlFor={id}><span>{control.label}</span><select id={id} value={String(value ?? control.initial ?? "")} onChange={event => onChange(event.target.value)}>{control.values.map(item => <option value={item} key={item}>{item}</option>)}</select></label>;
  if (control.type === "textarea") return <label className="nd-control nd-control-wide" htmlFor={id}><span>{control.label}</span><textarea id={id} value={String(value ?? "")} onChange={event => onChange(event.target.value)} rows={5} spellCheck="false" /></label>;
  return <label className="nd-control" htmlFor={id}><span>{control.label}</span><input id={id} type={control.type === "number" ? "number" : "text"} value={String(value ?? "")} min={control.min} max={control.max} step={control.step} onChange={event => onChange(control.type === "number" ? Number(event.target.value) : event.target.value)} /></label>;
}

function InteractiveToolPanel({ tool, input, onInputChange, options, onResult, resetKey }) {
  const [status, setStatus] = useState("Ready when you are.");
  const [running, setRunning] = useState(false);
  const [level, setLevel] = useState(0);
  const [tapCount, setTapCount] = useState(0);
  const [clickCount, setClickCount] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [detectedKey, setDetectedKey] = useState("");
  const [pressedKeys, setPressedKeys] = useState([]);
  const [screenTestOpen, setScreenTestOpen] = useState(false);
  const [screenColorIndex, setScreenColorIndex] = useState(0);
  const [voices, setVoices] = useState([]);
  const [selectedVoice, setSelectedVoice] = useState("");
  const audioContextRef = useRef(null);
  const streamRef = useRef(null);
  const sourceRef = useRef(null);
  const meterFrameRef = useRef(0);
  const intervalRef = useRef(0);
  const timeoutRef = useRef(0);
  const startTimeRef = useRef(0);
  const tapsRef = useRef([]);
  const countRef = useRef(0);
  const keyboardRegionRef = useRef(null);
  const screenOverlayRef = useRef(null);
  const finishedRef = useRef(false);
  const colors = ["#05070c", "#ffffff", "#ff2222", "#12d45b", "#174bff", "#00e5ff", "#fa31c8", "#ffe51c"];

  const saveReport = (text, filename = "interactive-tool-result.txt") => {
    const value = String(text);
    onResult({ text: value, filename, mediaType: "text/plain;charset=utf-8", blob: new Blob([value], { type: "text/plain;charset=utf-8" }) });
  };
  const stopAudio = async () => {
    cancelAnimationFrame(meterFrameRef.current);
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = 0; }
    if (timeoutRef.current) { clearTimeout(timeoutRef.current); timeoutRef.current = 0; }
    try { sourceRef.current?.stop?.(); } catch {}
    sourceRef.current?.disconnect?.(); sourceRef.current = null;
    for (const track of streamRef.current?.getTracks?.() || []) track.stop();
    streamRef.current = null;
    const context = audioContextRef.current; audioContextRef.current = null;
    if (context && context.state !== "closed") await context.close().catch(() => {});
    setLevel(0);
    setRunning(false);
  };
  useEffect(() => () => {
    cancelAnimationFrame(meterFrameRef.current);
    if (intervalRef.current) clearInterval(intervalRef.current);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    try { sourceRef.current?.stop?.(); } catch {}
    for (const track of streamRef.current?.getTracks?.() || []) track.stop();
    const context = audioContextRef.current;
    if (context && context.state !== "closed") void context.close().catch(() => {});
    globalThis.speechSynthesis?.cancel?.();
  }, []);

  useEffect(() => {
    if (tool.interactive !== "speech" || !globalThis.speechSynthesis) return undefined;
    const update = () => setVoices(globalThis.speechSynthesis.getVoices());
    update(); globalThis.speechSynthesis.addEventListener?.("voiceschanged", update);
    return () => globalThis.speechSynthesis.removeEventListener?.("voiceschanged", update);
  }, [tool.interactive]);

  useEffect(() => {
    if (screenTestOpen) screenOverlayRef.current?.focus();
  }, [screenTestOpen]);
  useEffect(() => {
    if (!resetKey) return;
    cancelAnimationFrame(meterFrameRef.current);
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = 0; }
    if (timeoutRef.current) { clearTimeout(timeoutRef.current); timeoutRef.current = 0; }
    try { sourceRef.current?.stop?.(); } catch {}
    sourceRef.current?.disconnect?.(); sourceRef.current = null;
    for (const track of streamRef.current?.getTracks?.() || []) track.stop(); streamRef.current = null;
    const context = audioContextRef.current; audioContextRef.current = null;
    if (context && context.state !== "closed") void context.close().catch(() => {});
    globalThis.speechSynthesis?.cancel?.();
    setRunning(false); setLevel(0); setSecondsLeft(0); setClickCount(0); setTapCount(0); setPressedKeys([]); setDetectedKey(""); setScreenTestOpen(false); setStatus("Ready when you are.");
  }, [resetKey]);

  const startMicrophone = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser does not offer microphone access on this page.");
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error("Live audio meters are not supported in this browser.");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const context = new AudioContextClass(); await context.resume();
      const source = context.createMediaStreamSource(stream); const analyser = context.createAnalyser(); analyser.fftSize = 512; source.connect(analyser);
      const values = new Uint8Array(analyser.fftSize);
      streamRef.current = stream; audioContextRef.current = context; sourceRef.current = source; setRunning(true); setStatus("Listening in this browser only. No audio is recorded.");
      const measure = () => {
        analyser.getByteTimeDomainData(values); let squares = 0;
        for (const value of values) { const sample = (value - 128) / 128; squares += sample * sample; }
        setLevel(Math.min(100, Math.round(Math.sqrt(squares / values.length) * 280)));
        meterFrameRef.current = requestAnimationFrame(measure);
      };
      measure();
    } catch (error) { setStatus(error?.message || "Microphone permission was not granted."); setRunning(false); }
  };

  const startNoise = async () => {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error("Web Audio is not available in this browser.");
      const context = new AudioContextClass(); await context.resume();
      const sampleRate = context.sampleRate; const buffer = context.createBuffer(1, sampleRate * 3, sampleRate); const channel = buffer.getChannelData(0); let brown = 0;
      const sound = String(options.sound || "White noise");
      for (let index = 0; index < channel.length; index++) {
        const white = Math.random() * 2 - 1;
        channel[index] = sound === "Brown noise" ? ((brown = (brown + 0.02 * white) / 1.02) * 3.5) : sound === "Soft rain" ? white * (Math.random() < 0.08 ? 0.55 : 0.08) : white;
      }
      const source = context.createBufferSource(); source.buffer = buffer; source.loop = true;
      const filter = context.createBiquadFilter(); filter.type = sound === "Soft rain" ? "lowpass" : "lowpass"; filter.frequency.value = sound === "Soft rain" ? 2800 : sound === "Brown noise" ? 500 : 12_000;
      const gain = context.createGain(); gain.gain.value = Math.max(0.01, Math.min(0.8, Number(options.volume || 20) / 100 * 0.2));
      source.connect(filter); filter.connect(gain); gain.connect(context.destination); source.start();
      audioContextRef.current = context; sourceRef.current = source; setRunning(true); setStatus(`${sound} is playing locally. Use Stop when you are done.`);
    } catch (error) { setStatus(error?.message || "Sound could not start in this browser."); }
  };

  const clickSound = context => {
    const oscillator = context.createOscillator(); const gain = context.createGain();
    oscillator.frequency.value = 1050; oscillator.type = "sine"; gain.gain.setValueAtTime(0.16, context.currentTime); gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.035);
    oscillator.connect(gain); gain.connect(context.destination); oscillator.start(); oscillator.stop(context.currentTime + 0.04);
  };

  const startMetronome = async () => {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext; if (!AudioContextClass) throw new Error("Web Audio is not available in this browser.");
      const context = new AudioContextClass(); await context.resume(); audioContextRef.current = context;
      const bpm = Math.max(30, Math.min(240, Number(options.bpm || 100))); const beats = Math.max(1, Math.min(1000, Number(options.beats || 16)));
      let currentBeat = 0; setRunning(true); setStatus(`Playing ${beats} clicks at ${bpm} BPM.`);
      const tick = () => {
        clickSound(context); currentBeat++;
        if (currentBeat >= beats) { clearInterval(intervalRef.current); intervalRef.current = 0; void stopAudio(); setStatus(`Finished ${beats} clicks at ${bpm} BPM.`); saveReport(`Metronome: ${bpm} BPM\nBeats: ${beats}\nLength: ${((beats - 1) * 60 / bpm).toFixed(2)} seconds.`); }
      };
      intervalRef.current = window.setInterval(tick, 60_000 / bpm); tick();
    } catch (error) { setStatus(error?.message || "The metronome could not start."); setRunning(false); }
  };

  const tapTempo = () => {
    const now = performance.now(); const recent = [...tapsRef.current.filter(time => now - time < 8_000), now].slice(-9); tapsRef.current = recent; setTapCount(recent.length);
    if (recent.length >= 2) {
      const intervals = recent.slice(1).map((time, index) => time - recent[index]).filter(value => value > 100 && value < 3_000);
      if (intervals.length) { const bpm = Math.round(60_000 / (intervals.reduce((sum, value) => sum + value, 0) / intervals.length)); setStatus(`Tap tempo: about ${bpm} BPM.`); saveReport(`Tapped tempo: about ${bpm} BPM\nTaps counted: ${recent.length}.`); }
    } else setStatus("Keep tapping steadily to estimate the tempo.");
  };

  const startMouseTest = () => {
    if (running) return;
    countRef.current = 0; setClickCount(0); setRunning(true); setSecondsLeft(5); startTimeRef.current = performance.now(); finishedRef.current = false;
    setStatus("Click the target as many times as you can for five seconds.");
    intervalRef.current = window.setInterval(() => {
      const remaining = Math.max(0, 5 - Math.floor((performance.now() - startTimeRef.current) / 1000)); setSecondsLeft(remaining);
      if (performance.now() - startTimeRef.current >= 5_000 && !finishedRef.current) {
        finishedRef.current = true; clearInterval(intervalRef.current); intervalRef.current = 0; setRunning(false); setSecondsLeft(0);
        const cps = countRef.current / 5; setStatus(`Done: ${cps.toFixed(1)} clicks per second.`); saveReport(`Mouse click test\nClicks: ${countRef.current}\nDuration: 5 seconds\nAverage: ${cps.toFixed(1)} clicks per second.`, "mouse-click-test.txt");
      }
    }, 100);
  };
  const registerClick = () => { if (!running) return; countRef.current++; setClickCount(countRef.current); };

  const startTimer = () => {
    if (running) return;
    const mode = String(options.timerMode || "Focus"); const duration = mode === "Stopwatch" ? 0 : Math.max(1, Math.min(180, Number(options.minutes || 25))) * 60;
    setSecondsLeft(duration); setRunning(true); startTimeRef.current = Date.now(); setStatus(mode === "Stopwatch" ? "Stopwatch is running." : "Focus timer is running.");
    let elapsed = 0;
    intervalRef.current = window.setInterval(() => {
      elapsed++; setSecondsLeft(mode === "Stopwatch" ? elapsed : Math.max(0, duration - elapsed));
      if (mode !== "Stopwatch" && elapsed >= duration) {
        clearInterval(intervalRef.current); intervalRef.current = 0; setRunning(false); setStatus("Focus session complete. Take a short break."); saveReport(`Focus timer finished\nSession length: ${duration / 60} minutes.`, "focus-session.txt");
      }
    }, 1_000);
  };
  const stopTimer = () => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = 0; }
    setRunning(false); setStatus("Timer stopped.");
  };

  const speak = () => {
    if (!input.trim()) { setStatus("Type a sentence above first."); return; }
    if (!globalThis.speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") { setStatus("Text-to-speech is not supported in this browser."); return; }
    globalThis.speechSynthesis.cancel(); const utterance = new SpeechSynthesisUtterance(input.slice(0, 8_000));
    utterance.rate = Math.max(0.5, Math.min(2, Number(options.rate || 1))); utterance.pitch = Math.max(0, Math.min(2, Number(options.pitch || 1)));
    const voice = voices.find(item => item.name === selectedVoice); if (voice) utterance.voice = voice;
    utterance.onend = () => setStatus("Finished reading aloud."); utterance.onerror = () => setStatus("The browser could not finish speaking this text.");
    globalThis.speechSynthesis.speak(utterance); setStatus("Speaking with a voice installed in this browser.");
  };

  const reportKeyboard = event => {
    if (["Tab", "Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
    event.preventDefault(); setDetectedKey(`${event.key} · ${event.code}`);
    setPressedKeys(current => [...new Set([event.code, ...current])].slice(0, 8));
    setStatus("Keys are detected only while this test area is focused.");
  };
  const finishScreenTest = event => { if (event.key === "Escape") { event.preventDefault(); setScreenTestOpen(false); setStatus("Screen color check closed."); } else if (event.key === "ArrowRight" || event.key === " ") setScreenColorIndex(index => (index + 1) % colors.length); else if (event.key === "ArrowLeft") setScreenColorIndex(index => (index + colors.length - 1) % colors.length); };

  const formatClock = value => `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
  const kind = tool.interactive;
  return <div className="nd-interactive-panel">
    {kind === "speech" && <>
      <label className="nd-editor-label" htmlFor="nd-input"><span>Text to read aloud</span><span>{formatBytes(byteLength(input))}</span></label>
      <textarea id="nd-input" className="nd-editor" value={input} onChange={event => onInputChange(event.target.value)} placeholder="Type or paste a short sentence to hear it spoken." spellCheck="false" />
      {voices.length > 0 && <label className="nd-control nd-voice-control"><span>Browser voice</span><select aria-label="Browser voice" value={selectedVoice} onChange={event => setSelectedVoice(event.target.value)}><option value="">Default voice</option>{voices.map(voice => <option key={`${voice.name}-${voice.lang}`} value={voice.name}>{voice.name} · {voice.lang}</option>)}</select></label>}
      <div className="nd-interactive-actions"><button type="button" className="nd-run-button" onClick={speak}>Speak text</button><button type="button" className="nd-quiet-button" onClick={() => { globalThis.speechSynthesis?.pause?.(); setStatus("Speech paused."); }}>Pause</button><button type="button" className="nd-quiet-button" onClick={() => { globalThis.speechSynthesis?.resume?.(); setStatus("Speech resumed."); }}>Resume</button><button type="button" className="nd-quiet-button" onClick={() => { globalThis.speechSynthesis?.cancel?.(); setStatus("Speech stopped."); }}>Stop</button></div>
    </>}
    {kind === "metronome" && <>
      <div className="nd-interactive-readout"><b>{tapCount} taps</b><span>Tap a steady beat for a tempo estimate.</span></div>
      <div className="nd-interactive-actions"><button className="nd-run-button" type="button" onClick={tapTempo}>Tap to measure BPM</button>{running ? <button className="nd-quiet-button" type="button" onClick={() => { void stopAudio(); setStatus("Metronome stopped."); }}>Stop metronome</button> : <button className="nd-quiet-button" type="button" onClick={() => void startMetronome()}>Start metronome</button>}</div>
    </>}
    {kind === "microphone" && <>
      <div className="nd-meter-track" aria-label={`Microphone level ${level} percent`}><i style={{ width: `${level}%` }} /></div>
      <p className="nd-meter-copy">{running ? `Sound level: ${level}%` : "Your microphone will only be read while the test is running."}</p>
      <div className="nd-interactive-actions">{running ? <button className="nd-run-button is-recording" type="button" onClick={() => { void stopAudio(); setStatus("Microphone test stopped."); }}>Stop microphone test</button> : <button className="nd-run-button" type="button" onClick={() => void startMicrophone()}>Start microphone test</button>}</div>
    </>}
    {kind === "sound" && <>
      <p className="nd-meter-copy">Start a low-volume sound loop. This tab does not record or upload audio.</p>
      <div className="nd-interactive-actions">{running ? <button className="nd-run-button is-recording" type="button" onClick={() => { void stopAudio(); setStatus("Sound stopped."); }}>Stop sound</button> : <button className="nd-run-button" type="button" onClick={() => void startNoise()}>Play sound</button>}</div>
    </>}
    {kind === "mouse" && <>
      <div className="nd-interactive-readout"><b>{running ? `${secondsLeft}s left` : `${clickCount} clicks`}</b><span>{running ? `${clickCount} clicks so far` : "The five-second test measures average clicks per second."}</span></div>
      {running ? <button type="button" className="nd-mouse-target" onClick={registerClick}>Click here!</button> : <button type="button" className="nd-run-button" onClick={startMouseTest}>Start 5-second click test</button>}
    </>}
    {kind === "pomodoro" && <>
      <div className="nd-timer-readout" aria-live="polite">{formatClock(secondsLeft)}</div>
      <div className="nd-interactive-actions">{running ? <button type="button" className="nd-run-button is-recording" onClick={stopTimer}>Pause timer</button> : <button type="button" className="nd-run-button" onClick={startTimer}>{options.timerMode === "Stopwatch" ? "Start stopwatch" : "Start focus timer"}</button>}<button type="button" className="nd-quiet-button" onClick={() => { stopTimer(); const mode = String(options.timerMode || "Focus"); setSecondsLeft(mode === "Stopwatch" ? 0 : Math.max(1, Number(options.minutes || 25)) * 60); setStatus("Timer reset."); }}>Reset</button></div>
    </>}
    {kind === "dead-pixel" && <>
      <p className="nd-meter-copy">Look for bright or dark pixels while checking each full-screen color.</p>
      <div className="nd-interactive-actions"><button type="button" className="nd-run-button" onClick={() => { setScreenColorIndex(0); setScreenTestOpen(true); }}>Start screen test</button><button type="button" className="nd-quiet-button" onClick={() => setScreenColorIndex(index => (index + 1) % colors.length)}>Next color</button></div>
      {screenTestOpen && <div ref={screenOverlayRef} className="nd-screen-test-overlay" style={{ backgroundColor: colors[screenColorIndex] }} tabIndex={0} role="dialog" aria-modal="true" aria-label={`Screen color test ${screenColorIndex + 1} of ${colors.length}`} onKeyDown={finishScreenTest} onClick={() => setScreenColorIndex(index => (index + 1) % colors.length)}><span style={{ color: colors[screenColorIndex] === "#ffffff" || colors[screenColorIndex] === "#ffe51c" ? "#111" : "#fff" }}>Color {screenColorIndex + 1} of {colors.length} · Click or press → to continue · Esc to close</span><button type="button" onClick={event => { event.stopPropagation(); setScreenTestOpen(false); }}>Close test</button></div>}
    </>}
    {kind === "keyboard" && <>
      <p className="nd-meter-copy">Click the test area, then press keys. No key text is saved or sent.</p>
      <div ref={keyboardRegionRef} className="nd-keyboard-target" role="group" tabIndex={0} aria-label="Keyboard test area" onKeyDown={reportKeyboard} onBlur={() => setStatus("Click the keyboard test area before pressing another key.")}><b>Click here, then press any key</b><span>{detectedKey || "No key detected yet"}</span></div>
      <div className="nd-keyboard-keys" aria-label="Recent keyboard keys">{pressedKeys.map(key => <kbd key={key}>{key}</kbd>)}</div>
      <button type="button" className="nd-quiet-button" onClick={() => { setPressedKeys([]); setDetectedKey(""); }}>Clear detected keys</button>
    </>}
    <p className="nd-interactive-status" role="status">{status}</p>
    {screenTestOpen && <span className="nd-screen-test-focus" aria-hidden="true">Press Escape to close the full-screen test.</span>}
  </div>;
}

function ToolIcon({ slug }) {
  const icons = { base64: "01", "json-formatter": "{}", "video-fps": "▶", "image-compressor": "◈", "pdf-merger": "▧", "qr-generator": "▦", "password-generator": "✳", "hash-generator": "#", "zip-manager": "▣" };
  return <span className="nd-tool-icon" aria-hidden="true">{icons[slug] || "✦"}</span>;
}

function OutputPreview({ result, previewUrl, onCopy }) {
  if (!result) return <div className="nd-preview-empty"><span>◈</span><b>Output preview</b><small>Run the tool to see a local result.</small></div>;
  if (result.styleResults?.length) return <div className="nd-style-results">{result.styleResults.map((item, index) => {
    const style = Array.isArray(item) ? { name: item[0], value: item[1] } : item;
    return <div className="nd-style-card" key={`${style.name}-${index}`}><div><b>{style.name}</b><button type="button" onClick={() => void onCopy?.(style.value)}>Copy style</button></div><p>{style.value}</p></div>;
  })}</div>;
  if (result.previewHtml) return <iframe className="nd-preview-frame" title="Sanitized local preview" sandbox="" srcDoc={result.previewHtml} />;
  if (!previewUrl) return <div className="nd-preview-empty"><span>✓</span><b>Output is ready</b><small>Use Download or Copy Result to save it locally.</small></div>;
  if (result.previewType === "image" || result.mediaType?.startsWith("image/")) return <img className="nd-preview-image" src={previewUrl} alt={`Preview of ${result.filename}`} />;
  if (result.previewType === "video" || result.mediaType?.startsWith("video/")) return <video className="nd-preview-media" src={previewUrl} controls playsInline />;
  if (result.previewType === "audio" || result.mediaType?.startsWith("audio/")) return <audio className="nd-preview-audio" src={previewUrl} controls />;
  if (result.previewType === "pdf" || result.mediaType === "application/pdf") return <object className="nd-preview-pdf" data={previewUrl} type="application/pdf"><p>PDF is ready. Use Download to save it.</p></object>;
  if (result.mediaType === "application/zip" || result.previewType === "text") return <div className="nd-preview-empty"><span>{result.mediaType === "application/zip" ? "▣" : "✓"}</span><b>{result.filename}</b><small>{result.text || "Local file created."}</small></div>;
  return <div className="nd-preview-empty"><span>✓</span><b>{result.filename}</b><small>{result.text || "Output is ready to download."}</small></div>;
}

export default function NishDevToolsPage() {
  const [slug, setSlug] = useState(currentSlug);
  const [input, setInput] = useState("");
  const [files, setFiles] = useState([]);
  const [options, setOptions] = useState({});
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingStartedAt, setRecordingStartedAt] = useState(0);
  const [clock, setClock] = useState(0);
  const [interactionReset, setInteractionReset] = useState(0);
  const [previewUrl, setPreviewUrl] = useState("");
  const fileInputRef = useRef(null);
  const recorderRef = useRef(null);
  const captureRef = useRef(null);
  const visualizerRef = useRef(null);
  const animationFrameRef = useRef(0);
  const tool = NISH_DEVTOOL_BY_SLUG.get(slug) || null;

  const visibleTools = useMemo(() => NISH_DEVTOOLS.filter(item => {
    const terms = `${item.title} ${item.slug} ${item.category} ${item.description}`.toLowerCase();
    return matchesToolFilter(item, category) && terms.includes(search.trim().toLowerCase());
  }), [category, search]);

  useEffect(() => {
    const onPopState = () => { setSlug(currentSlug()); setDrawerOpen(false); };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const metadata = getNishDevToolSeo(tool);
    const previousTitle = document.title;
    const previousCanonical = document.head.querySelector('link[rel="canonical"]');
    const oldCanonicalHref = previousCanonical?.href || "";
    let canonical = previousCanonical;
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.rel = "canonical";
      document.head.append(canonical);
    }
    canonical.href = metadata.canonical;

    const changedMeta = [];
    const tags = [
      ["name", "description", metadata.description],
      ["name", "keywords", metadata.keywords.join(", ")],
      ["property", "og:title", metadata.title],
      ["property", "og:description", metadata.description],
      ["property", "og:type", "website"],
      ["property", "og:url", metadata.canonical],
      ["property", "og:site_name", "Nish DevTools"],
      ["name", "twitter:card", "summary"],
      ["name", "twitter:title", metadata.title],
      ["name", "twitter:description", metadata.description],
    ];
    for (const [attribute, name, content] of tags) {
      const selector = `meta[${attribute}="${name}"]`;
      let element = document.head.querySelector(selector);
      const created = !element;
      if (!element) {
        element = document.createElement("meta");
        element.setAttribute(attribute, name);
        document.head.append(element);
      }
      changedMeta.push({ element, created, content: element.content });
      element.content = content;
    }
    document.title = metadata.title;
    return () => {
      document.title = previousTitle;
      if (previousCanonical) previousCanonical.href = oldCanonicalHref;
      else canonical?.remove();
      for (const item of changedMeta.reverse()) {
        if (item.created) item.element.remove();
        else item.element.content = item.content;
      }
    };
  }, [tool]);

  useEffect(() => {
    setInput(""); setFiles([]); setOptions(makeOptions(tool)); setResult(null); setError(""); setNotice(""); setWorking(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [slug]);

  useEffect(() => {
    if (!result?.blob) { setPreviewUrl(""); return undefined; }
    const url = URL.createObjectURL(result.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);

  useEffect(() => {
    if (!recording) { setClock(0); return undefined; }
    const timer = window.setInterval(() => setClock(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    const active = captureRef.current;
    if (!recording || tool?.capture !== "microphone" || !active?.stream || !visualizerRef.current) return undefined;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return undefined;
    const audioContext = new AudioContextClass();
    const source = audioContext.createMediaStreamSource(active.stream);
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const canvas = visualizerRef.current;
    const context = canvas.getContext("2d");
    const values = new Uint8Array(analyser.frequencyBinCount);
    const draw = () => {
      analyser.getByteTimeDomainData(values);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.lineWidth = 2;
      context.strokeStyle = "#76a5ff";
      context.beginPath();
      values.forEach((value, index) => {
        const x = index / (values.length - 1) * canvas.width;
        const y = value / 255 * canvas.height;
        if (!index) context.moveTo(x, y); else context.lineTo(x, y);
      });
      context.stroke();
      animationFrameRef.current = requestAnimationFrame(draw);
    };
    draw();
    return () => { cancelAnimationFrame(animationFrameRef.current); source.disconnect(); void audioContext.close(); };
  }, [recording, tool]);

  const navigate = useCallback(nextSlug => {
    const destination = toolHref(nextSlug);
    if (window.location.pathname !== destination) window.history.pushState({}, "", destination);
    setSlug(nextSlug || "");
    setDrawerOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const setOption = (key, value) => setOptions(current => {
    const next = { ...current, [key]: value };
    if (key === "unitFamily") {
      const defaults = value === "Storage (binary)" ? ["MiB", "GiB"] : value === "Storage (decimal)" ? ["MB", "GB"] : value === "CSS length" ? ["px", "rem"] : value === "Time" ? ["sec", "min"] : ["Mbps", "MB/s"];
      next.fromUnit = defaults[0]; next.toUnit = defaults[1];
    }
    return next;
  });

  const acceptFiles = async fileList => {
    const selected = [...(fileList || [])].filter(Boolean).slice(0, tool?.multiple ? 30 : 1);
    if (!selected.length) return;
    setFiles(selected); setResult(null); setError(""); setNotice("");
    const file = selected[0];
    const extension = file.name.split(".").at(-1)?.toLowerCase() || "";
    const isText = file.type.startsWith("text/") || file.type === "application/json" || textFileExtensions.has(extension);
    if (isText && file.size <= 2_000_000) {
      try { setInput(await file.text()); }
      catch { setInput(""); }
    } else setInput("");
  };

  const run = async () => {
    if (!tool) return;
    if (tool.capture) { await startCapture(); return; }
    setWorking(true); setError(""); setNotice(""); setResult(null);
    try {
      const output = await runNishDevTool(tool.slug, input, files, options);
      setResult(output);
      setNotice(`${output.filename || "Output"} created locally · ${formatBytes(output.blob?.size ?? byteLength(output.text || ""))}`);
    } catch (reason) {
      setError(String(reason?.message || "This tool could not complete in the current browser."));
    } finally { setWorking(false); }
  };

  const startCapture = async () => {
    if (!tool?.capture || recording) return;
    setError(""); setNotice(""); setResult(null);
    try {
      let stream;
      if (!navigator.mediaDevices) throw new Error("Browser media capture is unavailable on this page.");
      if (tool.capture === "screen") {
        if (!navigator.mediaDevices.getDisplayMedia) throw new Error("Screen capture is not supported in this browser.");
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: Boolean(options.includeAudio) });
      } else {
        if (!navigator.mediaDevices.getUserMedia) throw new Error("Microphone capture is not supported in this browser.");
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      if (typeof MediaRecorder === "undefined") { for (const track of stream.getTracks()) track.stop(); throw new Error("MediaRecorder is not available in this browser."); }
      const candidates = tool.capture === "screen"
        ? ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
        : ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
      const mimeType = supportedRecorderMime(candidates);
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks = [];
      const startedAt = Date.now();
      captureRef.current = { stream, recorder, startedAt };
      recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
      recorder.onerror = () => { setError("The browser stopped recording because a media error occurred."); setRecording(false); };
      recorder.onstop = () => {
        const type = recorder.mimeType || mimeType || (tool.capture === "screen" ? "video/webm" : "audio/webm");
        const blob = new Blob(chunks, { type });
        const extension = type.includes("mp4") ? "mp4" : type.includes("ogg") ? "ogg" : "webm";
        const filename = `${tool.capture === "screen" ? "screen-recording" : "voice-recording"}.${extension}`;
        setResult({ blob, filename, mediaType: type, text: `Recorded locally · ${formatBytes(blob.size)} · ${formatElapsed(startedAt)} elapsed`, previewType: tool.capture === "screen" ? "video" : "audio" });
        setNotice(`${filename} created locally · ${formatBytes(blob.size)}`);
        for (const track of stream.getTracks()) track.stop();
        captureRef.current = null;
        setRecording(false);
      };
      recorder.start(250);
      setRecordingStartedAt(startedAt); setRecording(true);
      if (tool.capture === "screen") stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (recorder.state !== "inactive") recorder.stop();
      }, { once: true });
    } catch (reason) {
      setRecording(false);
      setError(String(reason?.message || "Media capture permission was not granted."));
    }
  };

  const stopCapture = () => {
    const recorder = captureRef.current?.recorder;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };

  const copyText = async (value, label = "Output") => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`${label} copied to clipboard.`);
    } catch {
      setError("Clipboard access was blocked. Select the output text and copy it manually.");
    }
  };

  const copyOutput = async () => copyText(result?.text, "Output");

  const downloadOutput = () => {
    if (!result?.blob) return;
    const url = previewUrl || URL.createObjectURL(result.blob);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = result.filename || "nish-devtools-output.txt";
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    if (!previewUrl) URL.revokeObjectURL(url);
  };

  const swap = () => {
    if (!result) return;
    if (result.text) {
      setInput(result.text); setFiles([]);
    } else if (result.blob) {
      const file = new File([result.blob], result.filename || "output.bin", { type: result.mediaType || result.blob.type });
      setFiles([file]); setInput("");
    }
    setResult(null); setNotice("Output moved into the input panel."); setError("");
  };

  const clear = () => {
    setInput(""); setFiles([]); setResult(null); setError(""); setNotice(""); setInteractionReset(value => value + 1);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  useEffect(() => () => {
    const capture = captureRef.current;
    if (capture?.recorder?.state !== "inactive") capture.recorder.stop();
    for (const track of capture?.stream?.getTracks?.() || []) track.stop();
  }, []);

  const currentInputBytes = files.length ? files.reduce((total, file) => total + file.size, 0) : byteLength(input);
  const currentOutputBytes = result?.blob?.size ?? (result ? byteLength(result.text || "") : 0);
  const delta = result ? sizeDelta(currentInputBytes, currentOutputBytes) : "";

  const sizeComparison = result
    ? currentInputBytes
      ? `Original: ${formatBytes(currentInputBytes)} → Result: ${formatBytes(currentOutputBytes)}${delta === "Same size" ? " (same size)" : delta.includes("smaller") ? ` (${delta})` : delta ? ` (+${delta.replace(" overhead", "")})` : ""}`
      : `Result size: ${formatBytes(currentOutputBytes)}`
    : "Your result will appear here after you run the tool.";

  return <div className="nish-devtools">
    <button className={`nd-scrim${drawerOpen ? " is-open" : ""}`} type="button" aria-label="Close tool list" onClick={() => setDrawerOpen(false)} />
    <aside id="nd-tool-drawer" className={`nd-sidebar${drawerOpen ? " is-open" : ""}`} aria-label="All Nish DevTools">
      <div className="nd-drawer-head"><div><b>All 115 tools</b><small>Choose one to get started</small></div><button type="button" aria-label="Close tool list" onClick={() => setDrawerOpen(false)}>×</button></div>
      <label className="nd-search"><span aria-hidden="true">⌕</span><input aria-label="Search all tools" placeholder="Search tools…" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <nav className="nd-tool-nav" aria-label="All browser tools">
        {visibleTools.map(item => <a className={`nd-tool-nav-item${item.slug === slug ? " is-active" : ""}`} key={item.slug} href={toolHref(item.slug)} onClick={event => { event.preventDefault(); navigate(item.slug); }}>
          <ToolIcon slug={item.slug} /><span><b>{item.title}</b><small>{item.description}</small></span>
        </a>)}
        {!visibleTools.length && <p className="nd-no-results">No tools match that search. Try a shorter word.</p>}
      </nav>
      <p className="nd-drawer-note">Your files stay in this browser.</p>
    </aside>

    <main className="nd-main">
      <header className="nd-topbar">
        <a className="nd-brand" href="/home"><span className="nd-brand-mark">N</span><b>Nish DevTools</b></a>
        <div className="nd-breadcrumb">{tool ? <><button type="button" onClick={() => navigate("")}>← Back to All Tools</button><span>/</span><b>{tool.title}</b></> : <b>All tools</b>}</div>
        <button className="nd-menu-button" type="button" aria-controls="nd-tool-drawer" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(open => !open)}>{drawerOpen ? "Close list" : "Browse tools"}</button>
      </header>

      {!tool ? <section className="nd-directory">
        <div className="nd-directory-heading"><p className="nd-eyebrow">NISH DEVTOOLS</p><h1>115 simple tools.<br /><em>Right in your browser.</em></h1><p>Choose a tool to convert, format, or create files. Your files stay on this device.</p></div>
        <label className="nd-directory-search"><span aria-hidden="true">⌕</span><input aria-label="Search 115 tools" placeholder={TOOL_SEARCH_PLACEHOLDER} value={search} onChange={event => setSearch(event.target.value)} /></label>
        <div className="nd-category-pills" role="group" aria-label="Filter tools by category">{TOOL_FILTERS.map(filter => <button type="button" key={filter} className={category === filter ? "is-active" : ""} aria-pressed={category === filter} onClick={() => setCategory(filter)}>{filter}</button>)}</div>
        <div className="nd-directory-summary"><span>{visibleTools.length} {visibleTools.length === 1 ? "tool" : "tools"}</span><span className="nd-browser-note"><i /> Runs in your browser</span></div>
        <div className="nd-tool-cards">{visibleTools.map(item => <a className="nd-tool-card" key={item.slug} href={toolHref(item.slug)} onClick={event => { event.preventDefault(); navigate(item.slug); }}>
          <div className="nd-tool-card-top"><ToolIcon slug={item.slug} /><span className="nd-tool-category">{item.category}</span></div><h2>{item.title}</h2><p>{item.description}</p><span className="nd-card-open">Open tool <ArrowIcon /></span>
        </a>)}</div>
        {!visibleTools.length && <p className="nd-empty-search">No tools match your search. Try “Base64”, “video”, or “PDF”.</p>}
      </section> : <section className="nd-workspace">
        <div className="nd-workspace-heading"><div className="nd-title-group"><ToolIcon slug={tool.slug} /><div><p className="nd-eyebrow">{tool.category}</p><h1>{tool.title}</h1></div></div><button className="nd-drawer-trigger" type="button" onClick={() => setDrawerOpen(true)}>Browse all tools</button></div>
        <p className="nd-tool-description">{tool.description}</p>
        <div className="nd-workspace-browser" aria-label="Search and filter all Nish DevTools">
          <label className="nd-directory-search"><span aria-hidden="true">⌕</span><input aria-label="Search 115 tools" placeholder={TOOL_SEARCH_PLACEHOLDER} value={search} onChange={event => setSearch(event.target.value)} /></label>
          <div className="nd-category-pills" role="group" aria-label="Filter tools by category">{TOOL_FILTERS.map(filter => <button type="button" key={filter} className={category === filter ? "is-active" : ""} aria-pressed={category === filter} onClick={() => setCategory(filter)}>{filter}</button>)}</div>
          {(search.trim() || category !== "All") && <div className="nd-inline-tool-matches"><p>{visibleTools.length} matching {visibleTools.length === 1 ? "tool" : "tools"}</p><div className="nd-tool-cards nd-inline-tool-results">{visibleTools.map(item => <a className="nd-tool-card" key={item.slug} href={toolHref(item.slug)} onClick={event => { event.preventDefault(); navigate(item.slug); }}><div className="nd-tool-card-top"><ToolIcon slug={item.slug} /><span className="nd-tool-category">{item.category}</span></div><h2>{item.title}</h2><p>{item.description}</p><span className="nd-card-open">Open tool <ArrowIcon /></span></a>)}</div>{!visibleTools.length && <p className="nd-empty-search">No tools match that search. Try a shorter word.</p>}</div>}
        </div>
        <div className="nd-workspace-grid">
          <section className="nd-panel nd-input-panel">
            <div className="nd-panel-head"><div><span className="nd-step-label">Step 1</span><h2>{tool.capture ? "Choose what to record" : tool.interactive ? "Use this tool" : "Add your input"}</h2></div>{!tool.capture && <span className="nd-size">{formatBytes(currentInputBytes)}</span>}</div>
            {tool.capture ? <div className="nd-capture-guide"><p>{tool.capture === "screen" ? "Press Start recording, then choose a screen, window, or browser tab." : "Press Start recording to allow microphone access and record your voice."}</p>{tool.capture === "microphone" && <canvas ref={visualizerRef} className={`nd-visualizer${recording ? " is-live" : ""}`} width="700" height="110" aria-label="Microphone level visualizer" />}</div> : tool.interactive ? <InteractiveToolPanel tool={tool} input={input} onInputChange={value => { setInput(value); setResult(null); }} options={options} onResult={output => { setResult(output); setNotice(`${output.filename} created locally · ${formatBytes(output.blob.size)}`); }} resetKey={interactionReset} /> : <>
              <div className={`nd-dropzone${dropping ? " is-dragging" : ""}`} onDragEnter={event => { event.preventDefault(); setDropping(true); }} onDragOver={event => { event.preventDefault(); setDropping(true); }} onDragLeave={event => { if (event.currentTarget === event.target) setDropping(false); }} onDrop={event => { event.preventDefault(); setDropping(false); void acceptFiles(event.dataTransfer.files); }}>
                <input ref={fileInputRef} className="nd-file-input" type="file" accept={tool.accept} multiple={tool.multiple} onChange={event => { void acceptFiles(event.target.files); }} aria-label={`Choose a file for ${tool.title}`} />
                <button type="button" className="nd-upload-button" onClick={() => fileInputRef.current?.click()}><span aria-hidden="true">↑</span><b>Upload File</b></button>
                <small>or drop it here · files stay on this device</small>
                {files.length > 0 && <div className="nd-file-list">{files.map((file, index) => <span key={`${file.name}-${index}`}>▤ {file.name} <small>{formatBytes(file.size)}</small><button type="button" aria-label={`Remove ${file.name}`} onClick={() => { setFiles(current => current.filter((_, fileIndex) => fileIndex !== index)); if (fileInputRef.current) fileInputRef.current.value = ""; }}>×</button></span>)}</div>}
              </div>
              <label className="nd-editor-label" htmlFor="nd-input"><span>Type or paste text</span><span>{formatBytes(byteLength(input))}</span></label>
              <textarea id="nd-input" className="nd-editor" value={input} onChange={event => { setInput(event.target.value); setResult(null); setError(""); }} placeholder={files.length && !input ? `Ready: ${files.length === 1 ? files[0].name : `${files.length} files`}. You can also paste text here.` : tool.placeholder} spellCheck="false" />
            </>}
            {tool.controls.length > 0 && <div className="nd-controls-grid">{tool.controls.map(control => <InputControl key={control.key} control={control} value={options[control.key] ?? control.initial} onChange={value => setOption(control.key, value)} />)}</div>}
            {!tool.interactive && <div className="nd-action-row">
              {recording ? <button type="button" className="nd-run-button is-recording" onClick={stopCapture}><span>■</span> Stop &amp; save <small>{formatElapsed(recordingStartedAt || clock)}</small></button>
                : <button type="button" className="nd-run-button" onClick={() => void run()} disabled={working}><span>{working ? "◌" : tool.capture ? "●" : "▶"}</span>{working ? "Working…" : tool.capture ? "Start recording" : "Run tool"}<ArrowIcon /></button>}
              <button type="button" className="nd-quiet-button" onClick={clear} disabled={working || recording}>Clear</button>
            </div>}
            {tool.interactive && <div className="nd-action-row"><button type="button" className="nd-quiet-button" onClick={clear} disabled={working || recording}>Clear</button></div>}
            {working && <p className="nd-progress-note"><span className="nd-spinner" /> Working in your browser…</p>}
            {error && <p className="nd-inline-message is-error" role="alert">{error}</p>}
            {notice && !error && <p className="nd-inline-message is-success" role="status">{notice}</p>}
            <div className="nd-tip" role="note"><b>Tip</b><p>{tool.notes}</p></div>
          </section>

          <section className="nd-panel nd-output-panel">
            <div className="nd-panel-head"><div><span className="nd-step-label">Step 2</span><h2>Result &amp; Download</h2></div>{result && <span className="nd-size">{formatBytes(currentOutputBytes)}</span>}</div>
            <p className="nd-size-comparison">{sizeComparison}</p>
            <div className="nd-preview-wrap"><OutputPreview result={result} previewUrl={previewUrl} onCopy={value => copyText(value, "Style")} /></div>
            <label className="nd-editor-label" htmlFor="nd-output"><span>Result text</span><span>{result?.text ? formatBytes(byteLength(result.text)) : ""}</span></label>
            <textarea id="nd-output" className="nd-editor nd-output-editor" readOnly value={result?.text || ""} placeholder="Your result will appear here." spellCheck="false" />
            <div className="nd-output-actions">
              <button type="button" onClick={() => void copyOutput()} disabled={!result?.text}>Copy Result</button>
              <button type="button" onClick={downloadOutput} disabled={!result?.blob}>Download</button>
              <button type="button" onClick={swap} disabled={!result}>Swap</button>
            </div>
          </section>
        </div>
      </section>}

      <footer className="nd-footer"><span>Your files stay in this browser. Nothing is uploaded.</span><a href="/home">← Back to projects</a></footer>
    </main>
  </div>;
}
