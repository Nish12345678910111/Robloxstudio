import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { normalizeAutoPingerRegion } from "./regions.js";
import { AUTO_PINGER_HEALTH_PATHS, parseAutoPingerHealthPath } from "./health-paths.js";
import { createAutoPingerResourceSampler } from "./telegram-bot/src/resourceMetrics.js";

export { AUTO_PINGER_HEALTH_PATHS } from "./health-paths.js";

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store, max-age=0",
    pragma: "no-cache",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(payload));
}

function hasMetricsAccess(request, expectedToken) {
  if (typeof expectedToken !== "string" || expectedToken.length < 32 || expectedToken.length > 512) return false;
  const match = /^Bearer ([A-Za-z0-9._~+/-]+={0,2})$/.exec(String(request.headers?.authorization || ""));
  if (!match) return false;
  const provided = Buffer.from(match[1], "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/**
 * Expose a minimal public reachability check and a token-protected resource
 * snapshot when the hosting runtime supplies PORT. The Vercel API is the only
 * component that should call the metrics route; raw metrics and tokens never
 * appear in browser-facing response payloads or logs.
 */
export function createAutoPingerHealthServer({
  env = process.env,
  createServerImpl = createServer,
  logger = console,
  sampleResources = createAutoPingerResourceSampler(),
} = {}) {
  const rawPort = env?.PORT;
  if (rawPort == null || String(rawPort).trim() === "") return null;
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error("PORT must be an integer between 0 and 65535.");
  }
  const host = String(env?.HOST || "0.0.0.0").trim() || "0.0.0.0";
  const region = normalizeAutoPingerRegion(env?.AUTO_PINGER_REGION);
  const server = createServerImpl((request, response) => {
    let pathname = "";
    try { pathname = new URL(request.url || "/", "http://localhost").pathname; }
    catch { sendJson(response, 400, { ok: false, error: "Bad request" }); return; }
    const route = parseAutoPingerHealthPath(pathname);
    if (request.method !== "GET" || !route || !region || (route.region && route.region !== region)) {
      sendJson(response, 404, { ok: false, error: "Not found" });
      return;
    }
    if (!route.metrics) {
      sendJson(response, 200, { ok: true, service: "nish-auto-pinger", region });
      return;
    }
    if (!hasMetricsAccess(request, env?.AUTO_PINGER_METRICS_TOKEN)) {
      sendJson(response, 404, { ok: false, error: "Not found" });
      return;
    }
    Promise.resolve().then(() => sampleResources()).then(usage => {
      const cpuPercent = Number.isFinite(usage?.cpuPercent) && usage.cpuPercent >= 0 && usage.cpuPercent <= 100
        ? Math.round(usage.cpuPercent * 10) / 10
        : null;
      const memoryPercent = Number.isFinite(usage?.memoryPercent) && usage.memoryPercent >= 0 && usage.memoryPercent <= 100
        ? Math.round(usage.memoryPercent * 10) / 10
        : null;
      if (cpuPercent == null && memoryPercent == null) {
        sendJson(response, 503, { ok: false, error: "Usage data unavailable" });
        return;
      }
      sendJson(response, 200, { ok: true, service: "nish-auto-pinger", region, cpuPercent, memoryPercent });
    }).catch(() => sendJson(response, 503, { ok: false, error: "Usage data unavailable" }));
  });
  server.requestTimeout = 5_000;
  server.headersTimeout = 5_000;
  server.maxConnections = 32;

  return Object.freeze({
    server,
    listen() {
      return new Promise((resolve, reject) => {
        const onError = error => reject(error);
        server.once("error", onError);
        server.listen(port, host, () => {
          server.removeListener("error", onError);
          const address = server.address();
          logger?.info?.(`[${region || "unknown"}-auto-pinger] health listener ready`, {
            port: typeof address === "object" && address ? address.port : port,
            configuredRegion: Boolean(region),
          });
          resolve(address);
        });
      });
    },
    close() {
      return new Promise(resolve => {
        if (!server.listening) { resolve(); return; }
        server.close(() => resolve());
      });
    },
  });
}
