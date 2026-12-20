"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./guided-tour.css";

const STORAGE_PREFIX = "nish.guided-tour.v1:";

function hasSeenTour(key) {
  try { return localStorage.getItem(key) === "done" || localStorage.getItem(key) === "dismissed"; }
  catch { return false; }
}

function rememberTour(key, value = "done") {
  try { localStorage.setItem(key, value); } catch {}
}

function prefersReducedMotion() {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
  catch { return false; }
}

export default function GuidedTour({ tourId, steps = [], autoPrompt = true, className = "", subject = "this page", label = "Page tour" }) {
  const reactId = useId();
  const maskId = `nish-tour-mask-${reactId.replace(/[^A-Za-z0-9_-]/g, "")}`;
  const storageKey = `${STORAGE_PREFIX}${String(tourId || "page").replace(/[^A-Za-z0-9._-]/g, "-")}`;
  const safeSubject = String(subject || "this page").trim() || "this page";
  const safeLabel = String(label || "Page tour").trim() || "Page tour";
  const [mode, setMode] = useState("closed");
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [cardSize, setCardSize] = useState({ width: 340, height: 180 });
  const [cardNode, setCardNode] = useState(null);
  const previousFocus = useRef(null);
  const wasActive = useRef(false);
  const activeStep = steps[stepIndex];

  useEffect(() => {
    if (!steps.length || !autoPrompt) return;
    if (!hasSeenTour(storageKey)) setMode("prompt");
  }, [autoPrompt, storageKey, steps.length]);

  useEffect(() => {
    const onReplay = event => {
      if (event.detail?.id && event.detail.id !== tourId) return;
      start();
    };
    window.addEventListener("nish:replay-guided-tour", onReplay);
    return () => window.removeEventListener("nish:replay-guided-tour", onReplay);
  }, [tourId, steps.length]);

  useEffect(() => {
    if (mode !== "active") return undefined;
    const update = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      let target = null;
      try { target = activeStep?.selector ? document.querySelector(activeStep.selector) : null; } catch { target = null; }
      if (!target) { setTargetRect(null); return; }
      const rect = target.getBoundingClientRect();
      if ((rect.top < 20 || rect.bottom > window.innerHeight - 20) && !prefersReducedMotion()) {
        target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
        window.setTimeout(() => {
          const visible = target.getBoundingClientRect();
          setTargetRect({ x: visible.left, y: visible.top, width: visible.width, height: visible.height });
        }, 380);
      } else setTargetRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
    };
    const frame = window.requestAnimationFrame(update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [activeStep, mode]);

  useLayoutEffect(() => {
    if (mode !== "active" || !cardNode) return undefined;
    const measure = () => {
      const rect = cardNode.getBoundingClientRect();
      setCardSize(current => Math.abs(current.height - rect.height) < 1 && Math.abs(current.width - rect.width) < 1
        ? current : { width: rect.width, height: rect.height });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(cardNode);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [activeStep, cardNode, mode]);

  useEffect(() => {
    if (mode !== "active") {
      if (wasActive.current && previousFocus.current?.isConnected) previousFocus.current.focus({ preventScroll: true });
      wasActive.current = false;
      return undefined;
    }
    wasActive.current = true;
    const focusFrame = window.requestAnimationFrame(() => cardNode?.querySelector(".guided-tour-next")?.focus({ preventScroll: true }));
    const onKeyDown = event => {
      if (event.key === "ArrowRight") { event.preventDefault(); next(); }
      else if (event.key === "ArrowLeft") { event.preventDefault(); previous(); }
      else if (event.key === "Escape") { event.preventDefault(); skip(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, stepIndex, steps.length]);

  const cardPosition = useMemo(() => {
    if (!viewport.width || !viewport.height) return { left: 12, top: 12 };
    const width = Math.min(370, viewport.width - 24);
    const height = cardSize.height;
    if (!targetRect) return { left: Math.max(12, (viewport.width - width) / 2), top: Math.max(12, (viewport.height - height) / 2) };
    const left = Math.max(12, Math.min(viewport.width - width - 12, targetRect.x + targetRect.width / 2 - width / 2));
    const below = targetRect.y + targetRect.height + 17;
    const top = below + height <= viewport.height - 12 ? below : Math.max(12, targetRect.y - height - 17);
    return { left, top };
  }, [cardSize.height, targetRect, viewport]);

  function start() {
    if (!steps.length) return;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setStepIndex(0);
    setMode("active");
  }
  function finish(state = "done") {
    rememberTour(storageKey, state);
    setMode("closed");
  }
  function next() {
    if (stepIndex >= steps.length - 1) finish("done");
    else setStepIndex(value => Math.min(steps.length - 1, value + 1));
  }
  function previous() { setStepIndex(value => Math.max(0, value - 1)); }
  function skip() { finish("done"); }
  function dismissPrompt() { rememberTour(storageKey, "dismissed"); setMode("closed"); }

  return <>
    <button type="button" className={`guided-tour-trigger ${className}`} aria-label={`Show ${safeLabel.toLowerCase()}`} title={safeLabel} onClick={start}>
      <span aria-hidden="true">✦</span> {safeLabel}
    </button>
    {mode === "prompt" && <aside className="guided-tour-invite" role="status">
      <span className="guided-tour-invite-mark" aria-hidden="true">✦</span>
      <div><b>Need a quick start?</b><p>Take a short, interactive tour of {safeSubject}.</p></div>
      <button type="button" className="guided-tour-start" onClick={start}>Start tour</button>
      <button type="button" className="guided-tour-dismiss" aria-label="Dismiss tour suggestion" onClick={dismissPrompt}>×</button>
    </aside>}
    {mode === "active" && activeStep && <div className="guided-tour-active" role="presentation">
      <svg className="guided-tour-scrim" width="100%" height="100%" aria-hidden="true">
        <defs><mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={viewport.width} height={viewport.height}>
          <rect x="0" y="0" width={viewport.width} height={viewport.height} fill="white" />
          {targetRect && <rect x={Math.max(0, targetRect.x - 7)} y={Math.max(0, targetRect.y - 7)} width={Math.min(viewport.width, targetRect.width + 14)} height={Math.min(viewport.height, targetRect.height + 14)} rx="13" fill="black" />}
        </mask></defs>
        <rect x="0" y="0" width={viewport.width} height={viewport.height} fill="rgba(3,6,14,.77)" mask={`url(#${maskId})`} />
        {targetRect && <rect className="guided-tour-ring" x={Math.max(0, targetRect.x - 7)} y={Math.max(0, targetRect.y - 7)} width={Math.min(viewport.width, targetRect.width + 14)} height={Math.min(viewport.height, targetRect.height + 14)} rx="13" />}
      </svg>
      {targetRect && <div className="guided-tour-pointer" style={{ left: Math.max(8, Math.min(viewport.width - 34, targetRect.x + targetRect.width / 2 - 15)), top: Math.max(8, Math.min(viewport.height - 42, targetRect.y - 39)) }} aria-hidden="true"><svg viewBox="0 0 32 40"><path d="M3 2v28l8-7 5 12 5-2-5-12h11L3 2Z" /></svg></div>}
      <section className="guided-tour-card" style={{ left: cardPosition.left, top: cardPosition.top }} ref={setCardNode} role="dialog" aria-modal="true" aria-labelledby={`guided-tour-title-${maskId}`} aria-describedby={`guided-tour-body-${maskId}`}>
        <div className="guided-tour-card-top"><span>{safeLabel.toUpperCase()}</span><button type="button" aria-label="Close tour" onClick={skip}>×</button></div>
        <p className="guided-tour-counter">Step {stepIndex + 1} of {steps.length}</p>
        <h2 id={`guided-tour-title-${maskId}`}>{activeStep.title}</h2>
        <p className="guided-tour-body" id={`guided-tour-body-${maskId}`}>{activeStep.body}</p>
        <div className="guided-tour-actions"><button type="button" className="guided-tour-skip" onClick={skip}>Skip</button><div><button type="button" className="guided-tour-previous" disabled={stepIndex === 0} onClick={previous}>Previous</button><button type="button" className="guided-tour-next" onClick={next}>{stepIndex === steps.length - 1 ? "Finish" : "Next"}</button></div></div>
        <p className="guided-tour-key-help">Use ← / → to navigate · Esc to close</p>
      </section>
    </div>}
  </>;
}
