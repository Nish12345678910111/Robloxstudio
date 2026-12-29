import { useCallback, useEffect, useRef, useState } from "react";

const SITE_KEY_ENDPOINT = "/api/turnstile/site-key";
const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SCRIPT_READY_TIMEOUT_MS = 15_000;
const CHALLENGE_TIMEOUT_MS = 45_000;
let turnstileScriptPromise = null;

function turnstileApi() {
  return typeof window !== "undefined" && window.turnstile?.render ? window.turnstile : null;
}

function loadTurnstileApi() {
  const loaded = turnstileApi();
  if (loaded) return Promise.resolve(loaded);
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector("script[data-nish-turnstile]");
    const script = existing || document.createElement("script");
    let settled = false;
    const finish = (error = null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      script.removeEventListener("load", onLoad);
      script.removeEventListener("error", onError);
      const api = turnstileApi();
      if (error || !api) {
        script.remove();
        reject(error || new Error("Turnstile did not initialize."));
      } else resolve(api);
    };
    const onLoad = () => finish();
    const onError = () => finish(new Error("Turnstile could not load."));
    const timeout = window.setTimeout(() => finish(new Error("Turnstile load timed out.")), SCRIPT_READY_TIMEOUT_MS);
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    if (!existing) {
      const nonce = document.querySelector("script[nonce]")?.nonce;
      if (nonce) script.nonce = nonce;
      script.src = TURNSTILE_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.dataset.nishTurnstile = "true";
      document.head.append(script);
    }
  }).catch(error => {
    turnstileScriptPromise = null;
    throw error;
  });
  return turnstileScriptPromise;
}

function resolvePending(pendingRef, value) {
  const pending = pendingRef.current;
  if (!pending) return false;
  pendingRef.current = null;
  window.clearTimeout(pending.timeoutId);
  if (value instanceof Error) pending.reject(value);
  else pending.resolve(value);
  return true;
}

export function useTurnstile(action, enabled = true) {
  const containerRef = useRef(null);
  const widgetIdRef = useRef(null);
  const pendingTokenRef = useRef(null);
  const [state, setState] = useState({ status: "loading", message: "Loading invisible security verification…" });

  useEffect(() => {
    let active = true;
    let widgetId = null;
    if (!enabled) {
      widgetIdRef.current = null;
      setState({ status: "ready", message: "" });
      return () => { active = false; resolvePending(pendingTokenRef, new Error("Security verification was interrupted.")); };
    }
    setState({ status: "loading", message: "Loading invisible security verification…" });

    async function initialize() {
      const response = await fetch(SITE_KEY_ENDPOINT, { cache: "no-store", credentials: "same-origin" });
      const config = await response.json().catch(() => ({}));
      if (!response.ok || typeof config.siteKey !== "string" || !config.siteKey) {
        throw new Error("Security verification is not configured yet.");
      }

      const api = await loadTurnstileApi();
      await new Promise((resolve, reject) => {
        const timeoutId = window.setTimeout(() => reject(new Error("Turnstile did not become ready.")), SCRIPT_READY_TIMEOUT_MS);
        try {
          api.ready(() => {
            window.clearTimeout(timeoutId);
            resolve();
          });
        } catch (error) {
          window.clearTimeout(timeoutId);
          reject(error);
        }
      });
      if (!active || !containerRef.current) return;

      widgetId = api.render(containerRef.current, {
        sitekey: config.siteKey,
        action,
        size: "invisible",
        execution: "execute",
        appearance: "interaction-only",
        callback: token => {
          if (typeof token !== "string" || !token || token.length > 2_048) {
            resolvePending(pendingTokenRef, new Error("Security verification did not return a valid token."));
            return;
          }
          resolvePending(pendingTokenRef, token);
        },
        "error-callback": () => resolvePending(pendingTokenRef, new Error("Invisible security verification failed. Please try again.")),
        "expired-callback": () => resolvePending(pendingTokenRef, new Error("Security verification expired. Please try again.")),
        "timeout-callback": () => resolvePending(pendingTokenRef, new Error("Security verification timed out. Please try again.")),
      });
      if (widgetId == null) throw new Error("Turnstile did not create a widget.");
      widgetIdRef.current = widgetId;
      if (active) setState({ status: "ready", message: "" });
    }

    initialize().catch(() => {
      if (active) setState({ status: "error", message: "Security verification could not load. Refresh the page or try again later." });
    });

    return () => {
      active = false;
      resolvePending(pendingTokenRef, new Error("Security verification was interrupted."));
      widgetIdRef.current = null;
      if (widgetId != null) {
        try { turnstileApi()?.remove(widgetId); } catch {}
      }
    };
  }, [action, enabled]);

  const requestToken = useCallback(() => new Promise((resolve, reject) => {
    const api = turnstileApi();
    const widgetId = widgetIdRef.current;
    if (!api || widgetId == null) {
      reject(new Error("Security verification is not ready. Please refresh and try again."));
      return;
    }
    if (pendingTokenRef.current) {
      reject(new Error("A security check is already in progress."));
      return;
    }
    const timeoutId = window.setTimeout(() => {
      resolvePending(pendingTokenRef, new Error("Security verification timed out. Please try again."));
    }, CHALLENGE_TIMEOUT_MS);
    pendingTokenRef.current = { resolve, reject, timeoutId };
    try { api.execute(widgetId); }
    catch { resolvePending(pendingTokenRef, new Error("Invisible security verification failed. Please try again.")); }
  }), []);

  const reset = useCallback(() => {
    const api = turnstileApi();
    const widgetId = widgetIdRef.current;
    if (!api || widgetId == null) return;
    try { api.reset(widgetId); } catch {}
  }, []);

  return { containerRef, status: state.status, message: state.message, requestToken, reset };
}
