import { useEffect, useState } from "react";
import { getProductionPresenceIdentity, PRODUCTION_PRESENCE_SLUGS } from "./production-presence-registry.js";
import { LIVE_TELEMETRY_DASHBOARD_PATH } from "./liveTelemetryRoutes.js";
import { SPA_NAVIGATION_EVENT } from "./spa-navigation.js";

export const PRESENCE_HEARTBEAT_MS = 25_000;
const PRESENCE_ENDPOINT = "/api/presence";
const PRESENCE_SNAPSHOT_ENDPOINT = `${PRESENCE_ENDPOINT}/snapshot`;
const SESSION_NONCE_KEY = "nish-presence-nonce-v1";
const SERVICE_KEYS = Object.freeze(["devtools", "aichat", "chat", "cloudphone", "productions", "nish1"]);
const SERVICE_VISIT_KEYS = Object.freeze(["home", ...SERVICE_KEYS]);
const PRODUCTION_SLUG_SET = new Set(PRODUCTION_PRESENCE_SLUGS);
const EMPTY_SNAPSHOT = Object.freeze({
  totalVisits: null,
  liveNow: 0,
  services: Object.freeze({ devtools: 0, aichat: 0, chat: 0, cloudphone: 0, productions: 0, nish1: 0 }),
  serviceVisits: Object.freeze({ home: 0, devtools: 0, aichat: 0, chat: 0, cloudphone: 0, productions: 0, nish1: 0 }),
  productionCounts: Object.freeze({}),
  productionVisits: Object.freeze({}),
});
let fallbackNonce = "";

export function presenceRouteForPath(pathname) {
  const path = String(pathname || "/").split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  if (path === "/" || path === "/home") return { service: "home" };
  if (path === "/cloudphone" || path.startsWith("/cloudphone/")) return { service: "cloudphone" };
  if (path === "/chat" || path.startsWith("/chat/") || /^\/user\/\d+\/chat$/.test(path)) return { service: "chat" };
  if (path === "/nishaichat" || path.startsWith("/nishaichat/") || path === "/tempaichat" || path.startsWith("/tempaichat/")) return { service: "aichat" };
  if (path === "/nishdevtools" || path.startsWith("/nishdevtools/")) return { service: "devtools" };
  if (path === LIVE_TELEMETRY_DASHBOARD_PATH) return { service: "home" };
  return getProductionPresenceIdentity(path);
}

export function presenceServiceForPath(pathname) {
  return presenceRouteForPath(pathname)?.service || null;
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

function sanitizeProductionCounts(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const counts = {};
  for (const [key, count] of Object.entries(value).slice(0, 128)) {
    if (key.length <= 100 && PRODUCTION_SLUG_SET.has(key)) counts[key] = sanitizeCount(count) ?? 0;
  }
  return counts;
}

function sanitizeServiceVisits(value) {
  const visits = {};
  for (const key of SERVICE_VISIT_KEYS) visits[key] = sanitizeCount(value?.[key]) ?? 0;
  return visits;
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
    serviceVisits: sanitizeServiceVisits(value?.serviceVisits),
    productionCounts: sanitizeProductionCounts(value?.productionCounts),
    productionVisits: sanitizeProductionCounts(value?.productionVisits),
    observedAt: typeof value?.observedAt === "string" && Number.isFinite(Date.parse(value.observedAt)) ? value.observedAt : null,
    available: totalVisits !== null && liveNow !== null,
  };
}

export async function fetchSharedPresenceSnapshot(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");
  const response = await fetchImpl(PRESENCE_SNAPSHOT_ENDPOINT, {
    method: "GET",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  });
  const data = await response.json().catch(() => null);
  const snapshot = sanitizeSnapshot(data);
  if (!response.ok || !snapshot.available || !snapshot.observedAt) {
    throw new Error("Shared presence snapshot is unavailable.");
  }
  return snapshot;
}

export async function snapshotFromPresenceHeartbeat(response, service, fetchImpl = globalThis.fetch) {
  const data = response?.json ? await response.json().catch(() => null) : null;
  const snapshot = sanitizeSnapshot(data);
  if (snapshot.available) return { ...snapshot, status: "available" };
  if (service === "home") {
    try {
      const cached = await fetchSharedPresenceSnapshot(fetchImpl);
      return { ...cached, status: "available" };
    } catch {}
  }
  return { ...sanitizeSnapshot(EMPTY_SNAPSHOT), status: "unavailable" };
}

export function useLivePresence() {
  const [route, setRoute] = useState(() => presenceRouteForPath(
    typeof window === "undefined" ? "/" : window.location.pathname,
  ));
  const [snapshot, setSnapshot] = useState(() => ({ ...sanitizeSnapshot(EMPTY_SNAPSHOT), status: "loading" }));

  useEffect(() => {
    const onPopState = () => setRoute(presenceRouteForPath(window.location.pathname));
    window.addEventListener("popstate", onPopState);
    window.addEventListener(SPA_NAVIGATION_EVENT, onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener(SPA_NAVIGATION_EVENT, onPopState);
    };
  }, []);

  useEffect(() => {
    if (!route?.service) return undefined;
    const nonce = sessionNonce();
    if (!nonce) return undefined;

    let disposed = false;
    let inFlight = false;
    const payload = action => JSON.stringify({
      service: route.service,
      nonce,
      ...(route.productionSlug ? { productionSlug: route.productionSlug } : {}),
      ...(action ? { action } : {}),
    });

    async function heartbeat() {
      if (disposed || inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const response = await fetch(PRESENCE_ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: payload("heartbeat"),
          credentials: "omit",
          referrerPolicy: "no-referrer",
          cache: "no-store",
        });
        const next = await snapshotFromPresenceHeartbeat(response, route.service);
        if (!disposed) setSnapshot(next);
      } catch {
        const next = await snapshotFromPresenceHeartbeat(null, route.service);
        if (!disposed) setSnapshot(next);
      } finally {
        inFlight = false;
      }
    }

    function leaveHeartbeat() {
      const body = payload("leave");
      try {
        void fetch(PRESENCE_ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
          credentials: "omit",
          referrerPolicy: "no-referrer",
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
    window.addEventListener("pagehide", leaveHeartbeat);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", leaveHeartbeat);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [route?.service, route?.productionSlug]);

  return snapshot;
}
