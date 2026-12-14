import { useEffect, useState } from "react";

export const PRESENCE_HEARTBEAT_MS = 25_000;
const PRESENCE_ENDPOINT = "/api/presence";
const SESSION_NONCE_KEY = "nish-presence-nonce-v1";
const SERVICE_KEYS = Object.freeze(["devtools", "aichat", "chat", "cloudphone"]);
const EMPTY_SNAPSHOT = Object.freeze({
  totalVisits: null,
  liveNow: 0,
  services: Object.freeze({ devtools: 0, aichat: 0, chat: 0, cloudphone: 0 }),
});
let fallbackNonce = "";

export function presenceServiceForPath(pathname) {
  const path = String(pathname || "/").split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  if (path === "/" || path === "/home") return "home";
  if (path === "/cloudphone" || path.startsWith("/cloudphone/")) return "cloudphone";
  if (path === "/chat" || path.startsWith("/chat/") || /^\/user\/\d+\/chat$/.test(path)) return "chat";
  if (path === "/nishaichat" || path.startsWith("/nishaichat/") || path === "/tempaichat" || path.startsWith("/tempaichat/")) return "aichat";
  if (path === "/nishdevtools" || path.startsWith("/nishdevtools/")) return "devtools";
  return null;
}

function makeNonce() {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.getRandomValues) return "";
  const bytes = new Uint8Array(18);
  cryptoApi.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function sessionNonce() {
  try {
    const existing = window.sessionStorage.getItem(SESSION_NONCE_KEY);
    if (typeof existing === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing;
    const created = makeNonce();
    if (!created) return "";
    window.sessionStorage.setItem(SESSION_NONCE_KEY, created);
    return created;
  } catch {
    if (!fallbackNonce) fallbackNonce = makeNonce();
    return fallbackNonce;
  }
}

function sanitizeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function sanitizeSnapshot(value) {
  const totalVisits = sanitizeCount(value?.totalVisits);
  const liveNow = sanitizeCount(value?.liveNow);
  const services = {};
  for (const key of SERVICE_KEYS) services[key] = sanitizeCount(value?.services?.[key]) ?? 0;
  return {
    totalVisits,
    liveNow: liveNow ?? 0,
    services,
    available: totalVisits !== null && liveNow !== null,
  };
}

export function useLivePresence() {
  const [service, setService] = useState(() => presenceServiceForPath(
    typeof window === "undefined" ? "/" : window.location.pathname,
  ));
  const [snapshot, setSnapshot] = useState(() => ({ ...sanitizeSnapshot(EMPTY_SNAPSHOT), status: "loading" }));

  useEffect(() => {
    const onPopState = () => setService(presenceServiceForPath(window.location.pathname));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!service) return undefined;
    const nonce = sessionNonce();
    if (!nonce) return undefined;

    let disposed = false;
    let inFlight = false;
    const payload = action => JSON.stringify({ service, nonce, ...(action ? { action } : {}) });

    async function heartbeat() {
      if (disposed || inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const response = await fetch(PRESENCE_ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: payload("heartbeat"),
          credentials: "same-origin",
          cache: "no-store",
        });
        const data = await response.json().catch(() => null);
        if (!disposed) {
          const next = sanitizeSnapshot(data);
          setSnapshot({ ...next, status: next.available ? "available" : "unavailable" });
        }
      } catch {
        if (!disposed) setSnapshot({ ...sanitizeSnapshot(EMPTY_SNAPSHOT), status: "unavailable" });
      } finally {
        inFlight = false;
      }
    }

    function leaveBeacon() {
      const body = payload("leave");
      try {
        if (typeof navigator.sendBeacon === "function") {
          const accepted = navigator.sendBeacon(PRESENCE_ENDPOINT, new Blob([body], { type: "application/json" }));
          if (accepted) return;
        }
      } catch {}
      try {
        void fetch(PRESENCE_ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
          credentials: "same-origin",
          cache: "no-store",
          keepalive: true,
        }).catch(() => {});
      } catch {}
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible") void heartbeat();
    }
    function onPageShow() {
      if (document.visibilityState !== "hidden") void heartbeat();
    }

    void heartbeat();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") void heartbeat();
    }, PRESENCE_HEARTBEAT_MS);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", leaveBeacon);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", leaveBeacon);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [service]);

  return snapshot;
}
