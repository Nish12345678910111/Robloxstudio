import { getUser } from "../_lib/auth.js";
import { json, readLimitedBody, sameOrigin } from "../_lib/http.js";
import {
  AUTO_PINGER_MAX_INTERVAL_SECONDS,
  AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT,
  AUTO_PINGER_MIN_INTERVAL_SECONDS,
  createAutoPingerStore,
} from "../../workers/suga/storage.js";
import { validateTargetUrl } from "../../workers/suga/security.js";
import { getAutoPingerRegions, normalizeAutoPingerRegion } from "../../workers/suga/regions.js";

const MAX_REQUEST_BYTES = 8_192;
const METHODS = new Set(["GET", "HEAD"]);
const DEFAULT_INTERVAL_SECONDS = 60;
const defaultStore = createAutoPingerStore();

function badRequest(message = "Invalid Auto Pinger request.") {
  return json({ error: message }, 400);
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function parseBody(request) {
  let raw;
  try { raw = await readLimitedBody(request, MAX_REQUEST_BYTES); }
  catch (error) {
    if (error instanceof RangeError) return { response: json({ error: "Auto Pinger request is too large." }, 413) };
    return { response: badRequest() };
  }
  let body;
  try { body = JSON.parse(raw); }
  catch { return { response: badRequest() }; }
  if (!plainObject(body)) return { response: badRequest() };
  return { body };
}

function allowedProperties(body, allowed) {
  return Object.keys(body).every(key => allowed.has(key));
}

function normalizeMethod(value, fallback = "GET") {
  const method = String(value ?? fallback).trim().toUpperCase();
  return METHODS.has(method) ? method : "";
}

function normalizeInterval(value, fallback = DEFAULT_INTERVAL_SECONDS) {
  const interval = Number(value ?? fallback);
  return Number.isInteger(interval) && interval >= AUTO_PINGER_MIN_INTERVAL_SECONDS && interval <= AUTO_PINGER_MAX_INTERVAL_SECONDS
    ? interval
    : null;
}

function allowedServerRegion(value, env = {}) {
  const regions = getAutoPingerRegions(env);
  const region = normalizeAutoPingerRegion(value ?? regions[0]?.id ?? "");
  return regions.some(item => item.id === region) ? region : "";
}

function safeServerLog(logger, error) {
  logger?.warn?.("[autopinger api] request failed", {
    name: String(error?.name || "Error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48),
    code: String(error?.code || "unknown").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 36) || "unknown",
  });
}

function serverError(error, logger) {
  safeServerLog(logger, error);
  if (error?.code === "AUTOPINGER_MONITOR_LIMIT") {
    return json({ error: `You can save up to ${AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT} monitors. Delete a target explicitly to make room.` }, 429);
  }
  if (error?.code === "AUTOPINGER_STORAGE_FULL") {
    return json({ error: "Monitor storage is temporarily full. Your target was not saved; please try again later." }, 503);
  }
  return json({ error: "Auto Pinger is temporarily unavailable. Please try again shortly." }, 503);
}

function userSafeTargetError(error) {
  const code = String(error?.code || "");
  if (!code.startsWith("AUTOPINGER_TARGET_") && code !== "AUTOPINGER_INVALID_TARGET" && code !== "AUTOPINGER_DNS_LOOKUP") return null;
  const safeMessages = {
    AUTOPINGER_INVALID_TARGET: "Enter a valid HTTP or HTTPS URL.",
    AUTOPINGER_TARGET_BLOCKED: "Only public network targets can be monitored.",
    AUTOPINGER_TARGET_CREDENTIALS: "URLs containing credentials are not supported.",
    AUTOPINGER_TARGET_SECRET_QUERY: "Remove credential-like query parameters before saving this URL.",
    AUTOPINGER_DNS_LOOKUP: "The target could not be verified as a public host.",
  };
  return safeMessages[code] || safeMessages.AUTOPINGER_INVALID_TARGET;
}

export function createAutoPingerHandlers({
  getUserImpl = getUser,
  store = defaultStore,
  validateTargetImpl = validateTargetUrl,
  logger = console,
} = {}) {
  async function dispatch(request, env = {}, path = [], method = request.method) {
    const verb = String(method || "GET").toUpperCase();
    const parts = Array.isArray(path) ? path.map(value => String(value || "")) : [];
    if (verb !== "GET" && !sameOrigin(request)) return json({ error: "Request blocked." }, 403);

    let user;
    try { user = await getUserImpl(request, env); }
    catch (error) { return serverError(error, logger); }
    if (!user?.id) return json({ error: "Sign in to use Auto Pinger." }, 401);

    if (parts.length === 1 && parts[0] === "monitors" && verb === "GET") {
      try {
        const monitors = await store.listMonitors(user.id, env);
        const servers = getAutoPingerRegions(env);
        return json({ monitors, limit: AUTO_PINGER_MAX_MONITORS_PER_ACCOUNT, servers, defaultServerRegion: servers[0]?.id || "" });
      } catch (error) { return serverError(error, logger); }
    }

    if (parts.length === 1 && parts[0] === "monitors" && verb === "POST") {
      const parsed = await parseBody(request);
      if (parsed.response) return parsed.response;
      const { body } = parsed;
      if (!allowedProperties(body, new Set(["targetUrl", "method", "intervalSeconds", "serverRegion"]))) {
        return badRequest("Use a public target URL, HTTP method, interval, and available ping server. Custom credentials are not supported.");
      }
      const target = String(body.targetUrl || "").trim();
      const methodValue = normalizeMethod(body.method);
      const intervalSeconds = normalizeInterval(body.intervalSeconds);
      const serverRegion = allowedServerRegion(body.serverRegion, env);
      if (!target || target.length > 2_048) return badRequest("Enter a target URL up to 2,048 characters.");
      if (!methodValue) return badRequest("Choose GET or HEAD as the request method.");
      if (intervalSeconds == null) return badRequest(`Choose an interval from ${AUTO_PINGER_MIN_INTERVAL_SECONDS} seconds to ${AUTO_PINGER_MAX_INTERVAL_SECONDS} seconds.`);
      if (!serverRegion) return badRequest("Choose one of the available ping servers.");
      let targetUrl;
      try { targetUrl = await validateTargetImpl(target); }
      catch (error) {
        const message = userSafeTargetError(error);
        if (message) return badRequest(message);
        return serverError(error, logger);
      }
      try {
        const monitor = await store.createMonitor(user.id, { targetUrl, method: methodValue, intervalSeconds, serverRegion }, env);
        return json({ monitor }, 201);
      } catch (error) { return serverError(error, logger); }
    }

    if (parts.length === 2 && parts[0] === "monitors" && parts[1] && verb === "PATCH") {
      const parsed = await parseBody(request);
      if (parsed.response) return parsed.response;
      const { body } = parsed;
      if (!allowedProperties(body, new Set(["targetUrl", "method", "intervalSeconds", "enabled", "serverRegion"]))) {
        return badRequest("Use only a target URL, HTTP method, interval, pause setting, or available ping server. Custom credentials are not supported.");
      }
      if (!Object.keys(body).length) return badRequest();
      const update = {};
      if (Object.hasOwn(body, "targetUrl")) {
        const target = String(body.targetUrl || "").trim();
        if (!target || target.length > 2_048) return badRequest("Enter a target URL up to 2,048 characters.");
        try { update.targetUrl = await validateTargetImpl(target); }
        catch (error) {
          const message = userSafeTargetError(error);
          if (message) return badRequest(message);
          return serverError(error, logger);
        }
      }
      if (Object.hasOwn(body, "method")) {
        update.method = normalizeMethod(body.method, "");
        if (!update.method) return badRequest("Choose GET or HEAD as the request method.");
      }
      if (Object.hasOwn(body, "intervalSeconds")) {
        update.intervalSeconds = normalizeInterval(body.intervalSeconds, null);
        if (update.intervalSeconds == null) return badRequest(`Choose an interval from ${AUTO_PINGER_MIN_INTERVAL_SECONDS} seconds to ${AUTO_PINGER_MAX_INTERVAL_SECONDS} seconds.`);
      }
      if (Object.hasOwn(body, "serverRegion")) {
        update.serverRegion = allowedServerRegion(body.serverRegion, env);
        if (!update.serverRegion) return badRequest("Choose one of the available ping servers.");
      }
      if (Object.hasOwn(body, "enabled")) {
        if (typeof body.enabled !== "boolean") return badRequest("The pause setting must be true or false.");
        update.enabled = body.enabled;
      }
      try {
        const monitor = await store.updateMonitor(user.id, parts[1], update, env);
        return monitor ? json({ monitor }) : json({ error: "Monitor not found." }, 404);
      } catch (error) { return serverError(error, logger); }
    }

    if (parts.length === 2 && parts[0] === "monitors" && parts[1] && verb === "DELETE") {
      try {
        const deleted = await store.deleteMonitor(user.id, parts[1], env);
        return deleted ? json({ ok: true }) : json({ error: "Monitor not found." }, 404);
      } catch (error) { return serverError(error, logger); }
    }

    if (parts.length === 3 && parts[0] === "monitors" && parts[1] && parts[2] === "ping" && verb === "POST") {
      try {
        const queued = await store.requestImmediatePing(user.id, parts[1], env);
        return queued ? json({ ok: true, queued: true }, 202) : json({ error: "Monitor not found." }, 404);
      } catch (error) { return serverError(error, logger); }
    }

    return json({ error: "Not found." }, 404);
  }

  return Object.freeze({ dispatch });
}

const defaultHandlers = createAutoPingerHandlers();
export function dispatchAutoPingerRequest(request, env, path, method) {
  return defaultHandlers.dispatch(request, env, path, method);
}
