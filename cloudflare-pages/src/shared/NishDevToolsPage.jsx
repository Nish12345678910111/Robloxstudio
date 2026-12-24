import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NISH_DEVTOOLS, NISH_DEVTOOLS_CATEGORIES, NISH_DEVTOOL_BY_SLUG } from "./nish-devtools-catalog.js";
import { getBrowserToolRouteByPath, getBrowserToolRouteBySource } from "./browser-tools-catalog.js";
import BrowserToolGuidance from "./BrowserToolGuidance.jsx";
import { pushSpaRoute } from "./spa-navigation.js";
import { NISH_DEVTOOL_DOCUMENT_BY_SLUG } from "./nish-devtools-documents.js";
import { byteLength, formatBytes, runNishDevTool, sizeDelta } from "./nish-devtools-core.js";
import { getNishDevToolSeo, NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import GuidedTour from "./GuidedTour.jsx";
import { getNishDevToolSample } from "./nish-devtools-samples.js";
import IsolatedSandboxFrame from "./IsolatedSandboxFrame.jsx";
import { usePageMeta } from "./usePageMeta.js";
import NishDevToolsToolGuide from "./NishDevToolsToolGuide.jsx";
import ToolSelectPopup from "./ToolSelectPopup.jsx";
import ToolOutputRouter from "./ToolOutputRouter.jsx";
import { createNishDevToolRoutePayload } from "./nish-devtools-output-routing.js";
import { matchesFileAccept } from "./nish-devtools-expanded-utils.js";
import { REPLACEMENT_TOOL_SLUGS } from "./nish-devtools-replacement-slugs.js";
import "./nishdevtools.css";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

const ROOT_PATH = "/nishdevtools";
const loadDevToolsWorkspaces = () => import("./NishDevToolsWorkspaces.jsx");
const CodeOutput = lazy(() => loadDevToolsWorkspaces().then(module => ({ default: module.CodeOutput })));
const CodeWorkspace = lazy(() => loadDevToolsWorkspaces().then(module => ({ default: module.CodeWorkspace })));
const DocumentWorkspace = lazy(() => loadDevToolsWorkspaces().then(module => ({ default: module.DocumentWorkspace })));
const MediaWorkspace = lazy(() => loadDevToolsWorkspaces().then(module => ({ default: module.MediaWorkspace })));
const QrWorkspace = lazy(() => loadDevToolsWorkspaces().then(module => ({ default: module.QrWorkspace })));
const StyleGallery = lazy(() => loadDevToolsWorkspaces().then(module => ({ default: module.StyleGallery })));
const VisualWorkspace = lazy(() => loadDevToolsWorkspaces().then(module => ({ default: module.VisualWorkspace })));
const NishDevToolsExpandedWorkspace = lazy(() => import("./NishDevToolsExpandedWorkspaces.jsx"));
const NishDevToolsReplacementWorkspace = lazy(() => import("./NishDevToolsReplacementWorkspace.jsx"));
const CATALOG_BATCH_SIZE = 36;
const textFileExtensions = new Set(["txt", "md", "markdown", "json", "csv", "js", "mjs", "cjs", "css", "html", "svg", "xml", "yaml", "yml", "toml", "sql", "sh", "lua", "luau", "py", "diff", "b64", "jwt"]);
const TOOL_FILTERS = ["All", ...NISH_DEVTOOLS_CATEGORIES];
const TOOL_SEARCH_PLACEHOLDER = `Search ${NISH_DEVTOOLS.length} tools (e.g. Base64, Gothic Fonts, Video FPS, JSON, PDF)...`;
const STYLE_TOOL_SLUGS = new Set(["fancy-font-generator", "gothic-fraktur-text", "cursive-script-text", "outline-bubble-text", "small-caps-generator", "zalgo-glitch-text", "upside-down-text", "aesthetic-vaporwave-text", "strikethrough-underline-text"]);
const VISUAL_TOOL_SLUGS = new Set(["svg-optimizer", "favicon-generator", "exif-remover", "color-palette", "image-compressor", "image-resizer", "image-converter", "thumbnail-previewer", "image-blur-censor", "image-watermark", "meme-generator", "sprite-sheet-cutter", "color-blindness-sim", "ascii-image-art", "image-collage"]);
const DOCUMENT_TOOL_SLUGS = new Set(["pdf-merger", "pdf-splitter", "images-to-pdf", "pdf-rotator-reorder", "pdf-text-extractor", "pdf-watermark", "csv-table-editor", "invoice-pdf-maker", "zip-manager"]);
const MEDIA_TOOL_SLUGS = new Set(["video-fps", "video-compressor", "video-to-audio", "video-trimmer", "video-to-gif", "audio-converter", "audio-trimmer", "video-speed", "video-reverser", "video-rotate-flip", "video-mute", "video-frame-grabber", "video-shorts-padder", "video-merger", "audio-speed-pitch", "audio-volume-booster", "audio-effects", "audio-merger", "audio-channel-splitter"]);
const WIDGET_TOOL_SLUGS = new Set(["color-converter", "css-gradient-glass", "chmod-calculator", "wheel-spinner", "totp-authenticator", "date-diff-calc", "video-bitrate-calc", "dpi-print-calc", "unit-converter", "cidr-subnet", "timezone-planner", "tone-generator"]);
const LIVE_TEXT_TOOL_SLUGS = new Set(["base64", "url-encoder", "json-formatter", "jwt-decoder", "hash-generator", "regex-tester", "timestamp-converter", "html-entities", "hex-ascii", "json-csv", "yaml-json", "text-diff", "image-base64", "markdown-preview", "css-minifier", "sql-formatter", "cron-parser", "case-converter", "word-counter", "number-base", "user-agent-parser", "rot13-cipher", "subtitle-converter", "text-cleaner-normalizer", "find-replace-batch", "line-sorter-deduper", "text-prefix-suffix", "morse-braille-translator", "lua-json-converter", "password-strength", "ssl-cert-decoder", "data-uri-inspector", "utm-link-builder"]);

function matchesToolFilter(item, filter) {
  return !filter || filter === "All" || item.category === filter;
}

function currentSlug(routeBase = ROOT_PATH) {
  const base = String(routeBase || ROOT_PATH).replace(/\/+$/, "") || ROOT_PATH;
  const pathname = String(window.location.pathname || "").replace(/\/+$/, "");
  if (base === "/devtools" || base === "/tools") {
    const requestedRoute = getBrowserToolRouteByPath(pathname);
    if (requestedRoute?.source.type === "devtool") return requestedRoute.source.slug;
  }
  if (!pathname.startsWith(`${base}/`)) return "";
  try { return decodeURIComponent(pathname.slice(base.length + 1)); }
  catch { return ""; }
}

function makeOptions(tool) {
  const options = Object.fromEntries((tool?.controls || []).map(control => [control.key, control.initial]));
  if (tool?.slug === "invoice-pdf-maker") options.items = [{ description: options.item || "Service", quantity: options.quantity || 1, unitPrice: options.unitPrice ?? 50 }];
  return options;
}

function toolHref(slug, routeBase = ROOT_PATH) {
  const base = String(routeBase || ROOT_PATH).replace(/\/+$/, "") || ROOT_PATH;
  const requestedRoute = slug && (base === "/devtools" || base === "/tools")
    ? getBrowserToolRouteBySource("devtool", { slug })
    : null;
  return slug ? requestedRoute?.path || `${base}/${encodeURIComponent(slug)}` : `${base}/`;
}

function documentHref(slug) {
  return `${ROOT_PATH}/tool-documents/${encodeURIComponent(slug)}`;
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
  if (control.type === "select") return <div className="nd-control"><span>{control.label}</span><ToolSelectPopup id={id} ariaLabel={control.label} value={String(value ?? control.initial ?? "")} options={control.values} onChange={onChange} /></div>;
  if (control.type === "textarea") return <label className="nd-control nd-control-wide" htmlFor={id}><span>{control.label}</span><textarea id={id} value={String(value ?? "")} onChange={event => onChange(event.target.value)} rows={5} spellCheck="false" /></label>;
  return <label className="nd-control" htmlFor={id}><span>{control.label}</span><input id={id} type={control.type === "number" ? "number" : "text"} value={String(value ?? "")} min={control.min} max={control.max} step={control.step} onChange={event => onChange(control.type === "number" ? Number(event.target.value) : event.target.value)} /></label>;
}

function parseWheelEntries(source, useWeights = false) {
  return String(source || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const split = line.lastIndexOf("|");
    const label = (split < 0 ? line : line.slice(0, split)).trim();
    const rawWeight = split < 0 ? "" : line.slice(split + 1).trim();
    const weight = useWeights && rawWeight ? Number(rawWeight) : 1;
    return { label, weight, valid: Boolean(label) && Number.isFinite(weight) && weight > 0 };
  });
}

function secureWheelSample() {
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure browser randomness is unavailable.");
  const words = new Uint32Array(2);
  globalThis.crypto.getRandomValues(words);
  return (words[0] * 0x20_0000 + (words[1] >>> 11)) / 0x20_0000_0000_0000;
}

function InteractiveToolPanel({ tool, input, onInputChange, options, onResult, resetKey }) {
  const initialTimerSeconds = tool.slug === "pomodoro-timer" ? Math.max(1, Number(options.focusMinutes || 25)) * 60 : tool.slug === "countdown-timer" ? Math.max(1, Number(options.durationSeconds || 60)) : 0;
  const [status, setStatus] = useState("Ready when you are.");
  const [running, setRunning] = useState(false);
  const [level, setLevel] = useState(0);
  const [tapCount, setTapCount] = useState(0);
  const [clickCount, setClickCount] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(initialTimerSeconds);
  const [timerPhase, setTimerPhase] = useState("focus");
  const [detectedKey, setDetectedKey] = useState("");
  const [pressedKeys, setPressedKeys] = useState([]);
  const [screenTestOpen, setScreenTestOpen] = useState(false);
  const [screenColorIndex, setScreenColorIndex] = useState(0);
  const [voices, setVoices] = useState([]);
  const [selectedVoice, setSelectedVoice] = useState("");
  const [laps, setLaps] = useState([]);
  const [liveToolText, setLiveToolText] = useState("");
  const [liveToolError, setLiveToolError] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [totpSeconds, setTotpSeconds] = useState(0);
  const [wheelRotation, setWheelRotation] = useState(0);
  const [wheelWinner, setWheelWinner] = useState("");
  const [wheelSpinning, setWheelSpinning] = useState(false);
  const audioContextRef = useRef(null);
  const streamRef = useRef(null);
  const sourceRef = useRef(null);
  const meterFrameRef = useRef(0);
  const intervalRef = useRef(0);
  const timerStateRef = useRef({ remaining: initialTimerSeconds, phase: "focus", mode: tool.slug });
  const timeoutRef = useRef(0);
  const startTimeRef = useRef(0);
  const tapsRef = useRef([]);
  const countRef = useRef(0);
  const keyboardRegionRef = useRef(null);
  const screenOverlayRef = useRef(null);
  const finishedRef = useRef(false);
  const colors = ["#05070c", "#ffffff", "#ff2222", "#12d45b", "#174bff", "#00e5ff", "#fa31c8", "#ffe51c"];
  const kind = tool.interactive || ({ "wheel-spinner": "wheel", "totp-authenticator": "totp", "color-converter": "color", "css-gradient-glass": "glass", "chmod-calculator": "chmod", "tone-generator": "tone", "date-diff-calc": "calculator", "video-bitrate-calc": "calculator", "dpi-print-calc": "calculator", "unit-converter": "calculator", "cidr-subnet": "calculator", "timezone-planner": "calculator" })[tool.slug] || "";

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
    if (kind !== "totp") { setTotpCode(""); setTotpSeconds(0); return undefined; }
    let active = true;
    let timer = 0;
    const refresh = async () => {
      if (!input.trim()) { setTotpCode(""); setTotpSeconds(0); setLiveToolError(""); return; }
      try {
        const output = await runNishDevTool(tool.slug, input, [], options);
        if (!active) return;
        setTotpCode(output.text.match(/Current code: (\d+)/)?.[1] || "");
        setTotpSeconds(Number(output.text.match(/Changes in: (\d+)/)?.[1] || 0));
        setLiveToolError("");
      } catch (reason) { if (active) { setTotpCode(""); setLiveToolError(String(reason?.message || "Check the authenticator secret.")); } }
      if (active) timer = window.setTimeout(refresh, 1_000);
    };
    void refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [kind, input, options.digits, options.period, tool.slug]);

  useEffect(() => {
    if (kind !== "color" && kind !== "chmod" && kind !== "calculator") { setLiveToolText(""); setLiveToolError(""); return undefined; }
    if ((tool.slug === "cidr-subnet" || tool.slug === "unit-converter" || kind === "color" || kind === "chmod") && !input.trim()) { setLiveToolText(""); setLiveToolError(""); return undefined; }
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const output = await runNishDevTool(tool.slug, input, [], options);
        if (active) { setLiveToolText(output.text || ""); setLiveToolError(""); }
      } catch (reason) { if (active) { setLiveToolText(""); setLiveToolError(String(reason?.message || "Enter valid values to see the result.")); } }
    }, 100);
    return () => { active = false; window.clearTimeout(timer); };
  }, [kind, tool.slug, input, options]);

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
    setRunning(false); setLevel(0); timerStateRef.current = { remaining: initialTimerSeconds, phase: "focus", mode: tool.slug }; setTimerPhase("focus"); setSecondsLeft(initialTimerSeconds); setClickCount(0); setTapCount(0); setPressedKeys([]); setDetectedKey(""); setScreenTestOpen(false); setStatus("Ready when you are."); setLaps([]); setWheelWinner(""); setWheelRotation(0); setWheelSpinning(false); setLiveToolText(""); setLiveToolError(""); setTotpCode(""); setTotpSeconds(0);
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
  const spinWheel = () => {
    const weighted = options.selectionMode === "Use weights from choice | weight lines";
    const entries = parseWheelEntries(input, weighted);
    if (entries.length < 2) { setStatus("Add at least two choices, one on each line."); return; }
    if (entries.some(entry => !entry.valid)) { setStatus("Each choice needs a label and, when weighted mode is selected, a positive number after |."); return; }
    const totalWeight = entries.reduce((total, entry) => total + entry.weight, 0);
    const target = secureWheelSample() * totalWeight;
    let cumulative = 0;
    const winner = entries.find(entry => { cumulative += entry.weight; return target < cumulative; }) || entries.at(-1);
    setWheelWinner(""); setWheelSpinning(true); setWheelRotation(value => value + 1800 + Math.floor(Math.random() * 720)); setStatus("Spinning the wheel…");
    window.setTimeout(() => { setWheelSpinning(false); setWheelWinner(winner.label); setStatus(`The wheel picked ${winner.label}.`); saveReport(`Wheel result: ${winner.label}\nChoices: ${entries.length}\nSelection: ${weighted ? "weighted" : "equal chance"}.`, "wheel-result.txt"); }, 1_800);
  };
  const generateTone = async () => {
    setStatus("Generating a local audio tone…");
    try { const output = await runNishDevTool(tool.slug, "", [], options); onResult(output); setStatus("Tone generated. Play the audio preview or download the WAV."); }
    catch (reason) { setStatus(String(reason?.message || "Could not generate this tone.")); }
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

  const timerMode = () => kind === "countdown" ? "countdown" : kind === "stopwatch" || options.timerMode === "Stopwatch" ? "stopwatch" : "pomodoro";
  const configuredTimerSeconds = mode => mode === "countdown"
    ? Math.max(1, Math.min(86_400, Number(options.durationSeconds || 60)))
    : Math.max(1, Math.min(180, Number(options.focusMinutes || options.minutes || 25))) * 60;
  useEffect(() => {
    if (running || !["pomodoro", "countdown", "stopwatch"].includes(kind)) return;
    const mode = timerMode(), phase = mode === "stopwatch" ? "stopwatch" : "focus", remaining = mode === "stopwatch" ? 0 : configuredTimerSeconds(mode);
    timerStateRef.current = { mode, phase, remaining }; setTimerPhase(phase); setSecondsLeft(remaining);
  }, [kind, options.focusMinutes, options.breakMinutes, options.durationSeconds, options.minutes, options.timerMode]);
  const startTimer = () => {
    if (running) return;
    const mode = timerMode(), previous = timerStateRef.current;
    let phase = previous.mode === mode ? previous.phase : "focus";
    let remaining = previous.mode === mode ? previous.remaining : 0;
    if (mode === "stopwatch") { phase = "stopwatch"; }
    else if (remaining <= 0) { phase = "focus"; remaining = configuredTimerSeconds(mode); }
    timerStateRef.current = { mode, phase, remaining };
    setTimerPhase(phase); setSecondsLeft(remaining); setRunning(true);
    setStatus(mode === "stopwatch" ? "Stopwatch is running." : mode === "countdown" ? "Countdown is running." : phase === "break" ? "Break timer resumed." : "Focus timer is running.");
    intervalRef.current = window.setInterval(() => {
      const timer = timerStateRef.current;
      if (timer.mode === "stopwatch") { timer.remaining += 1; setSecondsLeft(timer.remaining); return; }
      if (timer.remaining > 1) { timer.remaining -= 1; setSecondsLeft(timer.remaining); return; }
      if (timer.mode === "pomodoro" && timer.phase === "focus" && Number(options.breakMinutes) > 0) {
        timer.phase = "break"; timer.remaining = Math.max(1, Math.min(60, Number(options.breakMinutes || 5))) * 60;
        setTimerPhase("break"); setSecondsLeft(timer.remaining); setStatus("Focus session complete. Your break timer has started."); return;
      }
      timer.remaining = 0; setSecondsLeft(0);
      clearInterval(intervalRef.current); intervalRef.current = 0; setRunning(false);
      if (timer.mode === "countdown") { setStatus("Countdown complete."); saveReport("Countdown complete.", "countdown-session.txt"); }
      else if (timer.mode === "pomodoro") { setStatus("Focus and break session complete. Ready for another focus session."); saveReport(`Pomodoro session finished\nFocus: ${Number(options.focusMinutes || options.minutes || 25)} minutes\nBreak: ${Number(options.breakMinutes || 5)} minutes.`, "pomodoro-session.txt"); }
    }, 1_000);
  };
  const stopTimer = () => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = 0; }
    if (timerStateRef.current.mode === "stopwatch") {
      const lapLines = laps.map((lap, index) => `Lap ${index + 1}: ${lap}`).join("\n");
      saveReport([`Stopwatch time: ${formatClock(timerStateRef.current.remaining)}`, `Recorded laps: ${laps.length}`, lapLines].filter(Boolean).join("\n"), "stopwatch-laps.txt");
    }
    setRunning(false); setStatus("Timer paused.");
  };
  const resetTimer = () => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = 0; }
    const mode = timerMode(), phase = mode === "stopwatch" ? "stopwatch" : "focus", remaining = mode === "stopwatch" ? 0 : configuredTimerSeconds(mode);
    timerStateRef.current = { mode, phase, remaining }; setTimerPhase(phase); setSecondsLeft(remaining); setLaps([]); setRunning(false); setStatus("Timer reset.");
  };
  const recordLap = () => { const lap = formatClock(secondsLeft); setLaps(current => [...current, lap]); setStatus(`Lap ${laps.length + 1} recorded at ${lap}.`); };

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

  const formatClock = value => kind === "stopwatch" && options.timeFormat === "Seconds" ? `${value}s` : `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
  const wheelEntries = parseWheelEntries(input, options.selectionMode === "Use weights from choice | weight lines");
  const wheelChoices = wheelEntries.map(entry => entry.label);
  const wheelColors = ["#5979e8", "#985fea", "#e67b6e", "#21a78c", "#d29a39", "#477fc9", "#d05c9f", "#56a463"];
  const wheelWeights = wheelEntries.map(entry => entry.valid ? entry.weight : 1), wheelWeightTotal = wheelWeights.reduce((sum, weight) => sum + weight, 0) || 1;
  let wheelCursor = 0;
  const wheelGradient = wheelEntries.length ? `conic-gradient(${wheelEntries.map((_, index) => { const start = wheelCursor; wheelCursor += wheelWeights[index] / wheelWeightTotal * 100; return `${wheelColors[index % wheelColors.length]} ${start}% ${wheelCursor}%`; }).join(",")})` : "conic-gradient(#5979e8 0 50%, #985fea 50% 100%)";
  const liveColorHex = liveToolText.match(/HEX: (#[0-9a-f]{6})/i)?.[1] || "#5b7cfa";
  const glassColorA = /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(String(options.startColor || "")) ? options.startColor : "#5b7cfa";
  const glassColorB = /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(String(options.endColor || "")) ? options.endColor : "#8a52d4";
  return <div className="nd-interactive-panel">
    {kind === "tone" && <>
      <div className="nd-audio-widget-card"><span className="nd-audio-widget-icon">♫</span><div><b>Local tone generator</b><small>{options.waveform || "Sine"} wave · {options.frequency || 440} Hz · {options.duration || 2}s</small></div><div className="nd-tone-wave" aria-hidden="true">{Array.from({ length: 42 }, (_, index) => <i key={index} style={{ height: `${18 + Math.abs(Math.sin(index * .64)) * (Number(options.volume || 20) + 18)}%` }} />)}</div></div>
      <div className="nd-interactive-actions"><button type="button" className="nd-run-button" onClick={() => void generateTone()}>Generate &amp; preview tone</button></div>
    </>}
    {kind === "color" && <>
      <label className="nd-editor-label" htmlFor="nd-input"><span>Color to convert</span><span>HEX · RGB · HSL</span></label><div className="nd-color-input-row"><input aria-label="Choose a color" type="color" value={liveColorHex} onChange={event => onInputChange(event.target.value)} /><input id="nd-input" type="text" value={input} onChange={event => onInputChange(event.target.value)} placeholder="#5b7cfa or rgb(91, 124, 250)" /></div>
      <div className="nd-contrast-card"><div className="nd-color-swatch" style={{ background: liveColorHex }} /><div><b>Contrast check</b><small>Contrast values update while you type.</small></div></div>
      {liveToolText ? <pre className="nd-live-calculation">{liveToolText}</pre> : <p className="nd-meter-copy">Enter a color to see its HEX, RGB and HSL values with black/white WCAG contrast ratios.</p>}
      {liveToolError && <p className="nd-inline-message is-error" role="alert">{liveToolError}</p>}
    </>}
    {kind === "glass" && <>
      <div className="nd-glass-stage"><div className="nd-glass-demo" style={{ background: `linear-gradient(${Number(options.angle || 135)}deg, ${glassColorA}, ${glassColorB})`, backdropFilter: `blur(${Math.max(0, Math.min(48, Number(options.blur || 0)))}px)`, WebkitBackdropFilter: `blur(${Math.max(0, Math.min(48, Number(options.blur || 0)))}px)` }}><span>Glass preview</span><small>{options.angle || 135}° gradient · {options.blur || 16}px blur</small></div></div>
      <p className="nd-meter-copy">Preview updates with the colors and blur settings. Export a reusable CSS snippet with Run tool.</p>
    </>}
    {kind === "chmod" && <>
      <label className="nd-editor-label" htmlFor="nd-input"><span>Permissions</span><span>Octal or symbolic</span></label><input id="nd-input" className="nd-permission-input" value={input} onChange={event => onInputChange(event.target.value)} placeholder="755 or rwxr-xr-x" />
      {liveToolText ? <><pre className="nd-live-calculation">{liveToolText}</pre><div className="nd-permission-groups">{["Owner", "Group", "Others"].map((group, index) => { const bits = liveToolText.match(/Octal: (\d+)/)?.[1] || "000"; const value = parseInt(bits, 8); const groupBits = [value >> 6, value >> 3, value][index] & 7; return <div key={group}><b>{group}</b><span>{["Read", "Write", "Execute"].map((permission, bit) => <i className={groupBits & (4 >> bit) ? "is-on" : ""} key={permission}>{permission[0]}</i>)}</span></div>; })}</div></> : <p className="nd-meter-copy">Type a mode to see its octal value, symbolic permissions and chmod command.</p>}
      {liveToolError && <p className="nd-inline-message is-error" role="alert">{liveToolError}</p>}
    </>}
    {kind === "calculator" && <>
      {["cidr-subnet", "unit-converter"].includes(tool.slug) && <label className="nd-editor-label" htmlFor="nd-input"><span>{tool.slug === "cidr-subnet" ? "IPv4 address / CIDR" : "Value to convert"}</span><input id="nd-input" type="text" value={input} onChange={event => onInputChange(event.target.value)} placeholder={tool.slug === "cidr-subnet" ? "192.168.1.42/24" : "1024"} /></label>}
      {liveToolText ? <><pre className="nd-live-calculation">{liveToolText}</pre><div className="nd-interactive-actions"><button type="button" className="nd-quiet-button" onClick={() => saveReport(liveToolText, `${tool.slug}-result.txt`)}>Save calculation</button></div></> : <div className="nd-interactive-readout"><b>Live calculator</b><span>Adjust the values below to see the result here.</span></div>}
      {liveToolError && <p className="nd-inline-message is-error" role="alert">{liveToolError}</p>}
    </>}
    {kind === "totp" && <>
      <label className="nd-editor-label" htmlFor="nd-input"><span>Authenticator secret</span><span>Base32</span></label><input id="nd-input" type="password" value={input} onChange={event => onInputChange(event.target.value)} placeholder="Paste your local TOTP secret" autoComplete="off" />
      {totpCode ? <div className="nd-totp-card"><b aria-live="polite">{totpCode}</b><div className="nd-meter-track"><i style={{ width: `${Math.max(0, totpSeconds / Math.max(1, Number(options.period || 30)) * 100)}%` }} /></div><span>Changes in {totpSeconds}s · code stays on this device</span><button type="button" className="nd-quiet-button" onClick={() => void navigator.clipboard?.writeText(totpCode)}>Copy code</button></div> : <div className="nd-interactive-readout"><b>••••••</b><span>{input ? "Creating local one-time code…" : "Enter a secret to start the countdown."}</span></div>}
      {liveToolError && <p className="nd-inline-message is-error" role="alert">{liveToolError}</p>}
    </>}
    {kind === "wheel" && <>
      <label className="nd-editor-label" htmlFor="nd-input"><span>Choices · one per line</span><span>{wheelChoices.length} entries</span></label><textarea id="nd-input" className="nd-editor nd-wheel-input" value={input} onChange={event => { onInputChange(event.target.value); setWheelWinner(""); }} placeholder={"Pizza\nSushi\nTacos"} />
      <p className="nd-meter-copy">For weighted picks, choose “Use weights” below and enter one per line as <code>Choice | weight</code>.</p>
      <div className="nd-wheel-wrap"><span className="nd-wheel-pointer" aria-hidden="true">▼</span><div className={`nd-wheel${wheelSpinning ? " is-spinning" : ""}`} style={{ background: wheelGradient, transform: `rotate(${wheelRotation}deg)` }}><span>{wheelChoices.length ? `${wheelChoices.length} choices` : "Add choices"}</span></div></div>
      <button type="button" className="nd-run-button" onClick={spinWheel} disabled={wheelSpinning || wheelChoices.length < 2}>{wheelSpinning ? "Spinning…" : "Spin the wheel"}</button>
      {wheelWinner && <div className="nd-wheel-winner"><small>THE PICK IS</small><b>{wheelWinner}</b></div>}
    </>}
    {kind === "speech" && <>
      <label className="nd-editor-label" htmlFor="nd-input"><span>Text to read aloud</span><span>{formatBytes(byteLength(input))}</span></label>
      <textarea id="nd-input" className="nd-editor" value={input} onChange={event => onInputChange(event.target.value)} placeholder="Type or paste a short sentence to hear it spoken." spellCheck="false" />
      {voices.length > 0 && <div className="nd-control nd-voice-control"><span>Browser voice</span><ToolSelectPopup id="nish-browser-voice" ariaLabel="Browser voice" value={selectedVoice} options={[{ value: "", label: "Default voice" }, ...voices.map(voice => ({ value: voice.name, label: `${voice.name} · ${voice.lang}`, searchText: `${voice.name} ${voice.lang}` }))]} onChange={setSelectedVoice} /></div>}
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
      <div className="nd-interactive-readout"><b>{timerPhase === "break" ? "Break" : "Focus"}</b><span>{Number(options.focusMinutes || 25)} min focus · {Number(options.breakMinutes || 5)} min break</span></div>
      <div className="nd-timer-readout" aria-live="polite">{formatClock(secondsLeft)}</div>
      <div className="nd-interactive-actions">{running ? <button type="button" className="nd-run-button is-recording" onClick={stopTimer}>Pause timer</button> : <button type="button" className="nd-run-button" onClick={startTimer}>{secondsLeft < configuredTimerSeconds("pomodoro") ? "Resume timer" : "Start focus timer"}</button>}<button type="button" className="nd-quiet-button" onClick={resetTimer}>Reset</button></div>
    </>}
    {kind === "countdown" && <>
      <div className="nd-timer-readout" aria-live="polite">{formatClock(secondsLeft)}</div>
      <div className="nd-interactive-actions">{running ? <button type="button" className="nd-run-button is-recording" onClick={stopTimer}>Pause countdown</button> : <button type="button" className="nd-run-button" onClick={startTimer}>{secondsLeft < configuredTimerSeconds("countdown") ? "Resume countdown" : secondsLeft === 0 ? "Start again" : "Start countdown"}</button>}<button type="button" className="nd-quiet-button" onClick={resetTimer}>Reset</button></div>
    </>}
    {kind === "stopwatch" && <>
      <div className="nd-timer-readout" aria-live="polite">{formatClock(secondsLeft)}</div>
      <div className="nd-interactive-actions">{running ? <button type="button" className="nd-run-button is-recording" onClick={stopTimer}>Stop &amp; save laps</button> : <button type="button" className="nd-run-button" onClick={startTimer}>{secondsLeft > 0 ? "Resume stopwatch" : "Start stopwatch"}</button>}{running && <button type="button" className="nd-quiet-button" onClick={recordLap}>＋ Lap</button>}<button type="button" className="nd-quiet-button" onClick={resetTimer}>Reset</button></div>
      {laps.length > 0 && <ol className="nd-lap-list" aria-label="Stopwatch laps">{laps.map((lap, index) => <li key={`${lap}-${index}`}><span>Lap {index + 1}</span><b>{lap}</b></li>)}</ol>}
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
  if (result.previewHtml) return <IsolatedSandboxFrame className="nd-preview-frame" title="Sanitized local preview" mode="preview" html={result.previewHtml} reloadKey={result.filename} />;
  if (result.previewType === "html") return <IsolatedSandboxFrame className="nd-preview-frame" title="Generated local HTML preview" mode="preview" html={result.text || ""} reloadKey={result.filename} />;
  if (!previewUrl) return <div className="nd-preview-empty"><span>✓</span><b>Output is ready</b><small>Use Download or Copy Result to save it locally.</small></div>;
  if (result.previewType === "image" || result.mediaType?.startsWith("image/")) return <img className="nd-preview-image" src={previewUrl} alt={`Preview of ${result.filename}`} />;
  if (result.previewType === "video" || result.mediaType?.startsWith("video/")) return <video className="nd-preview-media" src={previewUrl} controls playsInline />;
  if (result.previewType === "audio" || result.mediaType?.startsWith("audio/")) return <audio className="nd-preview-audio" src={previewUrl} controls />;
  if (result.previewType === "pdf" || result.mediaType === "application/pdf") return <iframe className="nd-preview-pdf" title={`PDF preview of ${result.filename || "download"}`} src={previewUrl} />;
  if (result.mediaType === "application/zip" || result.previewType === "text") return <div className="nd-preview-empty"><span>{result.mediaType === "application/zip" ? "▣" : "✓"}</span><b>{result.filename}</b><small>{result.text || "Local file created."}</small></div>;
  return <div className="nd-preview-empty"><span>✓</span><b>{result.filename}</b><small>{result.text || "Output is ready to download."}</small></div>;
}

function ResultPanel({ tool, result, previewUrl, sizeComparison, currentOutputBytes, onCopy, onDownload, onSwap, onClear, onRouteOutput, disabled = false, title = "Result & Download", allowSwap = false }) {
  return <section className="nd-panel nd-output-panel"><div className="nd-panel-head"><div><span className="nd-step-label">Step 2</span><h2>{title}</h2></div>{result && <span className="nd-size">{formatBytes(currentOutputBytes)}</span>}</div><p className="nd-size-comparison">{sizeComparison}</p><div className="nd-preview-wrap"><OutputPreview result={result} previewUrl={previewUrl} onCopy={onCopy} /></div><div className="nd-output-actions"><button type="button" onClick={onCopy} disabled={!result?.text}>Copy Result</button><button type="button" onClick={onDownload} disabled={!result?.blob}>Download</button>{allowSwap && <button type="button" onClick={onSwap} disabled={!result}>Swap</button>}<button type="button" onClick={onClear}>Clear</button></div><ToolOutputRouter currentTool={tool} result={result} onRoute={onRouteOutput} disabled={disabled} /></section>;
}

export default function NishDevToolsPage({ routeBase = ROOT_PATH } = {}) {
  const [slug, setSlug] = useState(() => currentSlug(routeBase));
  const [input, setInput] = useState("");
  const [files, setFiles] = useState([]);
  const [options, setOptions] = useState({});
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sampleNote, setSampleNote] = useState("");
  const [working, setWorking] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [visibleCount, setVisibleCount] = useState(CATALOG_BATCH_SIZE);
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
  const cameraPreviewRef = useRef(null);
  const animationFrameRef = useRef(0);
  const pendingOutputRouteRef = useRef(null);
  const tool = NISH_DEVTOOL_BY_SLUG.get(slug) || null;

  const matchingTools = useMemo(() => NISH_DEVTOOLS.filter(item => {
    const terms = `${item.title} ${item.slug} ${item.category} ${item.description}`.toLowerCase();
    return matchesToolFilter(item, category) && terms.includes(search.trim().toLowerCase());
  }), [category, search]);
  const visibleTools = useMemo(() => matchingTools.slice(0, visibleCount), [matchingTools, visibleCount]);

  useEffect(() => { setVisibleCount(CATALOG_BATCH_SIZE); }, [search, category]);

  useEffect(() => {
    const onPopState = () => { setSlug(currentSlug(routeBase)); setDrawerOpen(false); };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [routeBase]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = event => { if (event.key === "Escape") setDrawerOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [drawerOpen]);

  const pageMetadata = useMemo(() => {
    const browserRoute = tool ? getBrowserToolRouteBySource("devtool", { slug: tool.slug }) : null;
    const metadata = { ...getNishDevToolSeo(tool), siteName: browserRoute ? "Nish Productions" : "Nish DevTools" };
    if (routeBase !== ROOT_PATH && !browserRoute) {
      metadata.canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${tool ? `${routeBase}/${encodeURIComponent(tool.slug)}` : routeBase}`;
      const graph = metadata.jsonLd?.["@graph"] || [];
      metadata.jsonLd = { ...metadata.jsonLd, "@graph": graph.map(node => node["@type"] === "WebApplication"
        ? { ...node, url: metadata.canonical }
        : node["@type"] === "CollectionPage" ? { ...node, url: metadata.canonical } : node) };
    }
    return metadata;
  }, [routeBase, tool]);
  usePageMeta(pageMetadata);

  useEffect(() => {
    const pendingRoute = pendingOutputRouteRef.current;
    if (pendingRoute?.slug === slug) {
      pendingOutputRouteRef.current = null;
      setInput(pendingRoute.payload.input);
      setFiles(pendingRoute.payload.files);
      setOptions(makeOptions(tool));
      setResult(null);
      setError("");
      setNotice(`Loaded ${pendingRoute.payload.filename} into ${tool?.title || "the selected tool"}. Review the input, then run the tool.`);
      setSampleNote("");
      setWorking(false);
      setInteractionReset(value => value + 1);
    } else {
      pendingOutputRouteRef.current = null;
      setInput(""); setFiles([]); setOptions(makeOptions(tool)); setResult(null); setError(""); setNotice(""); setSampleNote(""); setWorking(false);
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [slug]);

  useEffect(() => {
    if (!tool || (!STYLE_TOOL_SLUGS.has(tool.slug) && !LIVE_TEXT_TOOL_SLUGS.has(tool.slug))) return undefined;
    const hasFileSource = files.length > 0;
    const hasInputSource = Boolean(input.trim());
    const allowEmptyInput = tool.slug === "user-agent-parser";
    if (!hasFileSource && !hasInputSource && !allowEmptyInput) { setResult(null); setError(""); return undefined; }
    if (tool.slug === "image-base64" && files[0]?.size > 8_000_000) { setResult(null); setError("For large images, use Run tool to start Base64 conversion when ready."); return undefined; }
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const output = await runNishDevTool(tool.slug, input, files, options);
        if (active) { setResult(output); setError(""); }
      } catch (reason) { if (active) { setResult(null); setError(String(reason?.message || "Enter valid input to see a live result.")); } }
    }, 160);
    return () => { active = false; window.clearTimeout(timer); };
  }, [tool?.slug, input, files, options]);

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
    if (!recording || !["microphone", "camera"].includes(tool?.capture) || !active?.stream || !visualizerRef.current) return undefined;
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

  useEffect(() => {
    const preview = cameraPreviewRef.current;
    if (!preview) return undefined;
    const stream = recording && tool?.capture === "camera" ? captureRef.current?.stream || null : null;
    preview.srcObject = stream;
    if (stream) void preview.play?.().catch(() => {});
    return () => { if (preview.srcObject === stream) { preview.pause(); preview.srcObject = null; } };
  }, [recording, tool?.capture]);

  const navigate = useCallback(nextSlug => {
    const destination = toolHref(nextSlug, routeBase);
    if (window.location.pathname !== destination) pushSpaRoute({}, destination);
    setSlug(nextSlug || "");
    setDrawerOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [routeBase]);

  const routeOutputToTool = useCallback((destinationSlug, output) => {
    const destination = NISH_DEVTOOL_BY_SLUG.get(String(destinationSlug || ""));
    if (!destination) { setError("Choose a valid Nish DevTool route for this output."); return; }
    let payload;
    try { payload = createNishDevToolRoutePayload(output); }
    catch (reason) { setError(reason?.message || "This result could not be routed to another tool."); return; }
    if (destination.slug === slug) {
      setInput(payload.input);
      setFiles(payload.files);
      setOptions(makeOptions(destination));
      setResult(null); setError(""); setSampleNote("");
      setNotice(`Loaded ${payload.filename} into ${destination.title}. Review the input, then run the tool.`);
      setInteractionReset(value => value + 1);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    pendingOutputRouteRef.current = { slug: destination.slug, payload };
    navigate(destination.slug);
  }, [navigate, slug]);

  const setOption = (key, value) => {
    setOptions(current => {
      const next = { ...current, [key]: value };
      if (key === "unitFamily") {
        const defaults = value === "Storage (binary)" ? ["MiB", "GiB"] : value === "Storage (decimal)" ? ["MB", "GB"] : value === "CSS length" ? ["px", "rem"] : value === "Time" ? ["sec", "min"] : ["Mbps", "MB/s"];
        next.fromUnit = defaults[0]; next.toUnit = defaults[1];
      }
      return next;
    });
    setResult(null); setError(""); setNotice("");
  };

  const acceptFiles = async (fileList, append = false) => {
    const candidates = [...(fileList || [])].filter(Boolean);
    if (!candidates.length) return;
    const accepted = candidates.filter(file => matchesFileAccept(file, tool?.accept));
    const rejected = candidates.filter(file => !matchesFileAccept(file, tool?.accept));
    if (!accepted.length) {
      const names = rejected.slice(0, 3).map(file => `“${String(file.name || "unnamed file").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 100)}”`).join(", ");
      const extra = rejected.length > 3 ? ` and ${rejected.length - 3} more` : "";
      setError(`Rejected ${rejected.length} unsupported ${rejected.length === 1 ? "file" : "files"}: ${names}${extra}. Accepted formats: ${String(tool?.accept || "any file").slice(0, 180)}.`);
      setNotice("");
      return;
    }
    const selected = accepted.slice(0, append || tool?.multiple ? 30 : 1);
    setFiles(current => {
      if (!append) return selected;
      const unique = [...current, ...selected].filter((file, index, list) => list.findIndex(item => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified) === index);
      return unique.slice(0, 30);
    });
    setResult(null);
    setNotice("");
    if (rejected.length) {
      const names = rejected.slice(0, 3).map(file => `“${String(file.name || "unnamed file").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 100)}”`).join(", ");
      const extra = rejected.length > 3 ? ` and ${rejected.length - 3} more` : "";
      setError(`Skipped ${rejected.length} unsupported ${rejected.length === 1 ? "file" : "files"}: ${names}${extra}. Accepted formats: ${String(tool?.accept || "any file").slice(0, 180)}.`);
    } else setError("");
    const file = selected[0];
    const extension = file.name.split(".").at(-1)?.toLowerCase() || "";
    const isText = file.type.startsWith("text/") || file.type === "application/json" || textFileExtensions.has(extension);
    if (isText && file.size <= 2_000_000) {
      try { setInput(await file.text()); }
      catch { setInput(""); }
    } else setInput("");
  };

  const removeFile = index => {
    setFiles(current => current.filter((_, fileIndex) => fileIndex !== index));
    setResult(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };
  const moveFile = (index, direction) => {
    setFiles(current => {
      const destination = index + direction;
      if (destination < 0 || destination >= current.length) return current;
      const next = [...current]; [next[index], next[destination]] = [next[destination], next[index]]; return next;
    });
    setResult(null);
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
      const isScreen = tool.capture === "screen";
      const isCamera = tool.capture === "camera";
      const isVideoCapture = isScreen || isCamera;
      if (!navigator.mediaDevices) throw new Error("Browser media capture is unavailable on this page.");
      if (isScreen) {
        if (!navigator.mediaDevices.getDisplayMedia) throw new Error("Screen capture is not supported in this browser.");
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: Boolean(options.includeAudio) });
      } else {
        if (!navigator.mediaDevices.getUserMedia) throw new Error(`${isCamera ? "Camera and microphone" : "Microphone"} capture is not supported in this browser.`);
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: isCamera ? { facingMode: "user" } : false });
      }
      if (typeof MediaRecorder === "undefined") { for (const track of stream.getTracks()) track.stop(); throw new Error("MediaRecorder is not available in this browser."); }
      const candidates = isVideoCapture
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
        const isVideoCapture = tool.capture === "screen" || tool.capture === "camera";
        const type = recorder.mimeType || mimeType || (isVideoCapture ? "video/webm" : "audio/webm");
        const blob = new Blob(chunks, { type });
        const extension = type.includes("mp4") ? "mp4" : type.includes("ogg") ? "ogg" : "webm";
        const filename = `${tool.capture === "screen" ? "screen-recording" : tool.capture === "camera" ? "webcam-recording" : "voice-recording"}.${extension}`;
        setResult({ blob, filename, mediaType: type, text: `Recorded locally · ${formatBytes(blob.size)} · ${formatElapsed(startedAt)} elapsed`, previewType: isVideoCapture ? "video" : "audio" });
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
    setInput(""); setFiles([]); setOptions(makeOptions(tool)); setResult(null); setError(""); setNotice(""); setSampleNote(""); setInteractionReset(value => value + 1);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const loadSample = () => {
    if (!tool || working) return;
    const sample = getNishDevToolSample(tool);
    const sampleFiles = (sample.sampleFiles || []).map(file => new File([file.text], file.name, { type: file.type, lastModified: 0 }));
    const preserveLocalFiles = !sampleFiles.length && Boolean(tool.accept && files.length);
    setInput(sample.input);
    if (sampleFiles.length) setFiles(sampleFiles);
    else if (!preserveLocalFiles) setFiles([]);
    setOptions(sample.options);
    setResult(null); setError(""); setNotice(""); setSampleNote(sample.note);
    setInteractionReset(value => value + 1);
    if (fileInputRef.current && !preserveLocalFiles) fileInputRef.current.value = "";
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

  const controls = (tool?.controls || []).length > 0 ? <div className="nd-controls-grid">{tool.controls.map(control => <InputControl key={control.key} control={control} value={options[control.key] ?? control.initial} onChange={value => setOption(control.key, value)} />)}</div> : null;
  const outputPanel = tool?.category === "Games & Fun" ? null : <ResultPanel tool={tool} result={result} previewUrl={previewUrl} sizeComparison={sizeComparison} currentOutputBytes={currentOutputBytes} onCopy={() => void copyOutput()} onDownload={downloadOutput} onSwap={swap} onClear={clear} onRouteOutput={routeOutputToTool} disabled={working || recording} />;
  const updateInput = value => { setInput(value); setError(""); setResult(null); };
  const onFrameCapture = ({ blob, time }) => {
    const filename = `video-frame-${Math.max(0, Number(time) || 0).toFixed(2)}s.png`;
    const output = { blob, filename, mediaType: "image/png", previewType: "image", text: `Captured at ${Number(time || 0).toFixed(2)} seconds.` };
    setResult(output); setNotice(`${filename} created from the local video preview.`);
  };
  const detailRoute = Boolean(tool);
  const toolNumber = tool ? NISH_DEVTOOLS.findIndex(item => item.slug === tool.slug) + 1 : 0;
  const toolDocument = tool ? NISH_DEVTOOL_DOCUMENT_BY_SLUG.get(tool.slug) : null;
  const toolBrowserRoute = tool ? getBrowserToolRouteBySource("devtool", { slug: tool.slug }) : null;
  const isStyleTool = tool && STYLE_TOOL_SLUGS.has(tool.slug);
  const isVisualTool = tool && VISUAL_TOOL_SLUGS.has(tool.slug);
  const isDocumentTool = tool && DOCUMENT_TOOL_SLUGS.has(tool.slug);
  const isMediaTool = tool && MEDIA_TOOL_SLUGS.has(tool.slug);
  const isWidgetTool = tool && (Boolean(tool.interactive) || WIDGET_TOOL_SLUGS.has(tool.slug));
  const tourSteps = useMemo(() => tool ? [
    { title: `Start with ${tool.title}`, body: tool.description, selector: ".nd-tool-description" },
    { title: "Quick guide and sample", body: "Open the step-by-step instructions or load a safe sample. Samples are generated locally and stay in this browser.", selector: ".ndx-tool-guide" },
    { title: tool.filesRequired ? "Choose local input" : "Enter your input", body: tool.filesRequired ? "Select a file from this device. File-processing tools handle it in the browser; review this tool's notes before using any feature that sends a direct request." : "Paste or type the value you want to process, then adjust any available settings. Tools that query external services explain what is sent and where.", selector: ".nd-input-panel" },
    { title: "Run the tool", body: "Use the action button to validate and process your input. Any request to an external endpoint is initiated from your browser and goes directly to that service, not through a Nish processing proxy. Review the tool's data-flow note before sending sensitive data.", selector: ".nd-action-row" },
    { title: "Review and copy the result", body: "Inspect the output, then copy, download, or route it to another browser tool when those actions are available.", selector: ".nd-output-panel" },
  ] : [
    { title: "Welcome to Nish DevTools", body: "Browse browser-based developer, media, text, design, and everyday utilities. Most work is local; some tools make direct requests to public endpoints, as described in their data-flow notes.", selector: ".nd-directory-heading" },
    { title: "Find a tool", body: "Search by tool name, task, or keyword. Your search runs locally and does not require an account.", selector: ".nd-directory-search" },
    { title: "Filter by category", body: "Use category chips to narrow the directory. Filters combine with your search phrase.", selector: ".nd-directory .nd-category-pills" },
    { title: "Open a workspace", body: "Choose a tool card to open its dedicated route, sample, usage guide, validation, and output actions.", selector: ".nd-tool-cards" },
  ], [tool?.slug, tool?.title, tool?.description, tool?.filesRequired]);

  return <div className="nish-devtools">
    <button className={`nd-scrim${drawerOpen ? " is-open" : ""}`} type="button" aria-label="Close tool list" onClick={() => setDrawerOpen(false)} />
    <aside id="nd-tool-drawer" className={`nd-sidebar${drawerOpen ? " is-open" : ""}`} role="dialog" aria-modal={drawerOpen ? "true" : undefined} aria-label="All Nish DevTools">
      <div className="nd-drawer-head"><div><b>All {NISH_DEVTOOLS.length} tools</b><small>Search or filter the complete directory</small></div><button type="button" aria-label="Close tool list" onClick={() => setDrawerOpen(false)}>×</button></div>
      <a className="nd-drawer-documents-link" href={`${ROOT_PATH}/tool-documents`}><span aria-hidden="true">▤</span><span><b>Tool documents</b><small>Guides for all {NISH_DEVTOOLS.length} tools</small></span><span aria-hidden="true">↗</span></a>
      <label className="nd-search"><span aria-hidden="true">⌕</span><input aria-label="Search all tools" placeholder="Search tools…" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <div className="nd-category-pills nd-drawer-categories" role="group" aria-label="Filter tools by category">{TOOL_FILTERS.map(filter => <button type="button" key={filter} className={category === filter ? "is-active" : ""} aria-pressed={category === filter} onClick={() => setCategory(filter)}>{filter}</button>)}</div>
      <nav className="nd-tool-nav" aria-label="All browser tools">
        {visibleTools.map(item => <a className={`nd-tool-nav-item${item.slug === slug ? " is-active" : ""}`} key={item.slug} href={toolHref(item.slug, routeBase)} onClick={event => { event.preventDefault(); navigate(item.slug); }}>
          <ToolIcon slug={item.slug} /><span><b>{item.title}</b><small>{item.description}</small></span>
        </a>)}
        {!matchingTools.length && <p className="nd-no-results">No tools match that search. Try a shorter word.</p>}
        {visibleTools.length < matchingTools.length && <button type="button" className="nd-catalog-more" onClick={() => setVisibleCount(count => Math.min(matchingTools.length, count + CATALOG_BATCH_SIZE))}>Show more ({visibleTools.length}/{matchingTools.length})</button>}
      </nav>
      <p className="nd-drawer-note">Some tools make direct external requests. Review the data-flow note before using them.</p>
    </aside>

    <button type="button" className={`nd-floating-drawer-toggle${drawerOpen ? " is-open" : ""}`} aria-label={drawerOpen ? "Close tool browser" : "Browse Tools"} title="Browse Tools" aria-controls="nd-tool-drawer" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(open => !open)}>
      <span className="nd-hamburger-lines" aria-hidden="true"><i /><i /><i /></span><span>Browse Tools</span>
    </button>

    <main className="nd-main">
      <header className={`nd-topbar${detailRoute ? " is-tool-route" : " is-directory-route"}`}>
        {tool ? <>
          <button type="button" className="nd-all-tools-link" aria-label="← Back to All Tools" onClick={() => navigate("")}>← All Tools</button>
          <span className="nd-topbar-divider" aria-hidden="true">|</span>
          <b className="nd-route-title">{tool.title}</b>
        </> : <>
          <a className="nd-brand" href="/home"><span className="nd-brand-mark">N</span><b>Nish DevTools</b></a>
          <div className="nd-breadcrumb"><b>All {NISH_DEVTOOLS.length} tools</b></div>
        </>}
        <GuidedTour tourId={`devtools-${tool?.slug || "directory"}`} steps={tourSteps} subject={tool ? "this browser utility" : "the DevTools library"} label={tool ? "Utility guide" : "Library guide"} />
      </header>

      {!tool ? <section className="nd-directory">
        <div className="nd-directory-heading"><p className="nd-eyebrow">NISH DEVTOOLS</p><h1>{NISH_DEVTOOLS.length} tools.<br /><em>Right in your browser.</em></h1><p>Choose a browser tool to convert, format, or create. Most file operations are local; tools that contact public services make direct requests from your browser and identify the data flow before use.</p></div>
        <label className="nd-directory-search"><span aria-hidden="true">⌕</span><input aria-label={`Search ${NISH_DEVTOOLS.length} tools`} placeholder={TOOL_SEARCH_PLACEHOLDER} value={search} onChange={event => setSearch(event.target.value)} /></label>
        <div className="nd-category-pills" role="group" aria-label="Filter tools by category">{TOOL_FILTERS.map(filter => <button type="button" key={filter} className={category === filter ? "is-active" : ""} aria-pressed={category === filter} onClick={() => setCategory(filter)}>{filter}</button>)}</div>
        <div className="nd-directory-summary"><span>Showing {visibleTools.length} of {matchingTools.length} tools</span><span className="nd-browser-note"><i /> Browser workspace · some direct requests</span></div>
        <div className="nd-catalog-progress" role="progressbar" aria-label="Tool catalog reveal progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={matchingTools.length ? Math.round(visibleTools.length / matchingTools.length * 100) : 0}><i style={{ width: `${matchingTools.length ? Math.round(visibleTools.length / matchingTools.length * 100) : 0}%` }} /></div>
        <div className="nd-tool-cards">{visibleTools.map(item => <a className="nd-tool-card" key={item.slug} href={toolHref(item.slug, routeBase)} onClick={event => { event.preventDefault(); navigate(item.slug); }}>
          <div className="nd-tool-card-top"><ToolIcon slug={item.slug} /><span className="nd-tool-category">{item.category}</span></div><h2>{item.title}</h2><p>{item.description}</p><span className="nd-card-open">Open tool <ArrowIcon /></span>
        </a>)}</div>
        {!matchingTools.length && <p className="nd-empty-search">No tools match your search. Try “Base64”, “video”, or “PDF”.</p>}
        {visibleTools.length < matchingTools.length && <button type="button" className="nd-catalog-more" onClick={() => setVisibleCount(count => Math.min(matchingTools.length, count + CATALOG_BATCH_SIZE))}>Show {Math.min(CATALOG_BATCH_SIZE, matchingTools.length - visibleTools.length)} more tools <span>({visibleTools.length}/{matchingTools.length})</span></button>}
      </section> : <section className="nd-workspace">
        <p className="nd-tool-description">{tool.description}</p>
        <div className="nd-tool-document-link"><span>Tool #{toolDocument?.number || toolNumber} · {tool.category}</span><a href={documentHref(tool.slug)}>Open Tool Document <ArrowIcon /></a></div>
        <NishDevToolsToolGuide tool={tool} onLoadSample={loadSample} sampleNote={sampleNote} disabled={working || recording} />
        <Suspense fallback={<div className="nd-panel nd-workspace-loading" role="status"><span className="nd-spinner" /> Loading this tool’s workspace…</div>}>
        {tool.capture ? <div className="nd-workspace-grid nd-capture-workspace">
          <section className="nd-panel nd-input-panel"><div className="nd-panel-head"><div><span className="nd-step-label">Step 1</span><h2>{tool.capture === "screen" ? "Screen & tab recorder" : tool.capture === "camera" ? "Webcam recorder" : "Microphone recorder"}</h2></div><span className={`nd-live-indicator${recording ? " is-live" : ""}`}>{recording ? "Recording" : "Ready"}</span></div>
            <div className="nd-capture-guide"><p>{tool.capture === "screen" ? "Start recording, then choose a screen, window, or browser tab. The file is kept in this browser." : tool.capture === "camera" ? "Start to grant camera and microphone access. Preview and recording stay in this browser; stop when you are done." : "Start recording to allow microphone access. A live waveform appears while you speak."}</p>{tool.capture === "camera" && <video ref={cameraPreviewRef} className="nd-camera-preview" autoPlay muted playsInline aria-label="Local webcam preview" />}{["microphone", "camera"].includes(tool.capture) && <canvas ref={visualizerRef} className={`nd-visualizer${recording ? " is-live" : ""}`} width="700" height="110" aria-label="Microphone level visualizer" />}</div>
            {controls}<div className="nd-action-row">{recording ? <button type="button" className="nd-run-button is-recording" onClick={stopCapture}><span>■</span> Stop &amp; save <small>{formatElapsed(recordingStartedAt || clock)}</small></button> : <button type="button" className="nd-run-button" onClick={() => void startCapture()}><span>●</span> Start recording <ArrowIcon /></button>}</div>
          </section>{outputPanel}
        </div> : REPLACEMENT_TOOL_SLUGS.has(tool.slug) ? <NishDevToolsReplacementWorkspace tool={tool} input={input} onInputChange={updateInput} files={files} inputRef={fileInputRef} acceptFiles={acceptFiles} removeFile={removeFile} moveFile={moveFile} options={options} setOption={setOption} onRun={() => void run()} onClear={clear} working={working} error={error} result={result} outputPanel={outputPanel} onLocalResult={output => { setResult(output); setError(""); setNotice(`${output.filename || "Local result"} created · ${formatBytes(output.blob?.size ?? byteLength(output.text || ""))}`); }} />
          : tool.userToolGroup && tool.interactive ? <div className="nd-workspace-grid nd-widget-workspace"><section className="nd-panel nd-input-panel"><div className="nd-panel-head"><div><span className="nd-step-label">Step 1</span><h2>Use this interactive tool</h2></div><span className="nd-browser-note"><i /> Runs locally</span></div><InteractiveToolPanel key={tool.slug} tool={tool} input={input} onInputChange={updateInput} options={options} onResult={output => { setResult(output); setNotice(`${output.filename} created locally · ${formatBytes(output.blob?.size || 0)}`); }} resetKey={interactionReset} />{controls}<div className="nd-action-row"><button type="button" className="nd-quiet-button" onClick={clear} disabled={recording || working}>Clear</button></div></section>{outputPanel}</div>
          : tool.workspace ? <NishDevToolsExpandedWorkspace tool={tool} input={input} onInputChange={updateInput} files={files} inputRef={fileInputRef} acceptFiles={acceptFiles} removeFile={removeFile} moveFile={moveFile} options={options} setOption={setOption} onRun={() => void run()} onClear={clear} working={working} error={error} outputPanel={outputPanel} onFrameCapture={onFrameCapture} />
          : tool.slug === "qr-generator" ? <QrWorkspace tool={tool} input={input} onInputChange={updateInput} options={options} controls={controls} error={error} result={result} onRun={() => void run()} onDownload={downloadOutput} onRouteOutput={routeOutputToTool} disabled={working || recording} working={working} onClear={clear} />
          : isStyleTool ? <div className="nd-workspace-grid nd-style-workspace">
            <section className="nd-panel nd-input-panel"><div className="nd-panel-head"><div><span className="nd-step-label">Step 1</span><h2>Type your text</h2></div><span className="nd-size">{formatBytes(byteLength(input))}</span></div><label className="nd-editor-label" htmlFor="nd-input"><span>Text to style</span><span>{input.length} characters</span></label><textarea id="nd-input" className="nd-editor nd-style-input" value={input} onChange={event => updateInput(event.target.value)} placeholder={tool.placeholder || "Type something to see the styles update instantly…"} spellCheck="false" />{controls}<div className="nd-action-row"><button type="button" className="nd-run-button" onClick={() => void run()} disabled={working}><span>{working ? "◌" : "✧"}</span>{working ? "Updating…" : "Refresh styles"}<ArrowIcon /></button><button type="button" className="nd-quiet-button" onClick={clear}>Clear</button></div>{error && <p className="nd-inline-message is-error" role="alert">{error}</p>}</section>
            <section className="nd-panel nd-output-panel nd-style-panel"><div className="nd-panel-head"><div><span className="nd-step-label">Step 2</span><h2>Copy-ready style gallery</h2></div>{result?.styleResults && <span className="nd-size">{result.styleResults.length} styles</span>}</div><StyleGallery result={result} input={input} onCopy={value => copyText(value, "Style")} /><ToolOutputRouter currentTool={tool} result={result} onRoute={routeOutputToTool} disabled={working || recording} /></section>
          </div>
          : isMediaTool ? <MediaWorkspace tool={tool} files={files} inputRef={fileInputRef} acceptFiles={acceptFiles} removeFile={removeFile} moveFile={moveFile} options={options} setOption={setOption} controls={controls} working={working} onRun={() => void run()} onClear={clear} outputPanel={outputPanel} onFrameCapture={onFrameCapture} />
            : isVisualTool ? <VisualWorkspace tool={tool} files={files} inputRef={fileInputRef} acceptFiles={acceptFiles} removeFile={removeFile} moveFile={moveFile} options={options} setOption={setOption} controls={controls} working={working} onRun={() => void run()} onClear={clear} outputPanel={outputPanel} />
              : isDocumentTool ? <DocumentWorkspace tool={tool} input={input} onInputChange={updateInput} files={files} inputRef={fileInputRef} acceptFiles={acceptFiles} removeFile={removeFile} moveFile={moveFile} options={options} setOption={setOption} controls={controls} result={result} working={working} onRun={() => void run()} onClear={clear} outputPanel={outputPanel} />
                : isWidgetTool ? <div className="nd-workspace-grid nd-widget-workspace">
                  <section className="nd-panel nd-input-panel"><div className="nd-panel-head"><div><span className="nd-step-label">Step 1</span><h2>{tool.interactive ? "Use this interactive tool" : "Live calculator"}</h2></div>{tool.interactive && <span className="nd-browser-note"><i /> Runs locally</span>}</div><InteractiveToolPanel key={tool.slug} tool={tool} input={input} onInputChange={updateInput} options={options} onResult={output => { setResult(output); setNotice(`${output.filename} created locally · ${formatBytes(output.blob?.size || 0)}`); }} resetKey={interactionReset} />{controls}{["color-converter", "css-gradient-glass", "chmod-calculator"].includes(tool.slug) ? <div className="nd-action-row"><button type="button" className="nd-run-button" onClick={() => void run()} disabled={working}><span>{working ? "◌" : "▶"}</span>{working ? "Working…" : "Export result"}<ArrowIcon /></button><button type="button" className="nd-quiet-button" onClick={clear}>Clear</button></div> : <div className="nd-action-row"><button type="button" className="nd-quiet-button" onClick={clear} disabled={recording || working}>Clear</button></div>}</section>
                  {outputPanel}
                </div>
                  : <CodeWorkspace tool={tool} input={input} onInputChange={updateInput} files={files} inputRef={fileInputRef} acceptFiles={acceptFiles} removeFile={removeFile} moveFile={moveFile} controls={controls} result={result} error={error} working={working} onRun={() => void run()} onClear={clear} outputPanel={<CodeOutput tool={tool} result={result} previewUrl={previewUrl} onCopy={() => void copyOutput()} onDownload={downloadOutput} onSwap={swap} onRouteOutput={routeOutputToTool} disabled={working || recording} />} />}
        </Suspense>
        {working && <p className="nd-progress-note"><span className="nd-spinner" /> Working in your browser…</p>}
        {error && !isStyleTool && tool.slug !== "qr-generator" && !isWidgetTool && <p className="nd-inline-message is-error" role="alert">{error}</p>}
        {notice && !error && <p className="nd-inline-message is-success" role="status">{notice}</p>}
        <div className="nd-tip" role="note"><b>Tip</b><p>{tool.notes}</p></div>
        {toolBrowserRoute && <BrowserToolGuidance route={toolBrowserRoute} />}
      </section>}

      <footer className="nd-footer"><span>Browser-based workspace · Review each tool's data-flow note before using external requests.</span><LegalPolicyLinks /><a href="/home">← Back to projects</a></footer>
    </main>
  </div>;
}
