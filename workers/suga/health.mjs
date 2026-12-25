import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { isAutoPingerUsServer, normalizeAutoPingerRegion } from "./regions.js";
import { AUTO_PINGER_HEALTH_PATHS, parseAutoPingerHealthPath } from "./health-paths.js";
import { createAutoPingerResourceSampler } from "./telegram-bot/src/resourceMetrics.js";

export { AUTO_PINGER_HEALTH_PATHS } from "./health-paths.js";

function sendJson(response, status, payload, { head = false } = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    "cache-control": "no-store, max-age=0",
    pragma: "no-cache",
    "x-content-type-options": "nosniff",
  });
  response.end(head ? undefined : body);
}

function hasValidAutoPingerAuthKey(expectedKey) {
  return typeof expectedKey === "string" && expectedKey.length >= 32 && expectedKey.length <= 512
    && /^[A-Za-z0-9._~+/-]+={0,2}$/.test(expectedKey);
}

function hasAutoPingerAuthAccess(request, expectedKey) {
  if (!hasValidAutoPingerAuthKey(expectedKey)) return false;
  const match = /^Bearer ([A-Za-z0-9._~+/-]+={0,2})$/.exec(String(request.headers?.authorization || ""));
  if (!match) return false;
  const provided = Buffer.from(match[1], "utf8");
  const expected = Buffer.from(expectedKey, "utf8");
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/**
 * Expose server-to-server health identity and resource snapshots when the
 * hosting runtime supplies PORT. Both routes require AUTO_PINGER_AUTH_KEY;
 * only the Vercel API should call them. Raw metrics and keys never appear in
 * browser-facing responses or logs.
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
  const configuredRegion = normalizeAutoPingerRegion(env?.AUTO_PINGER_REGION);
  const region = isAutoPingerUsServer(configuredRegion) ? configuredRegion : "";
  // Establish the first CPU counter snapshot before the first authenticated
  // metrics request. Do not sample when this listener is not configured for use.
  if (region && hasValidAutoPingerAuthKey(env?.AUTO_PINGER_AUTH_KEY)) {
    try { void Promise.resolve(sampleResources()).catch(() => {}); }
    catch { /* Keep the health listener available if resource sampling fails. */ }
  }
  const server = createServerImpl((request, response) => {
    const head = request.method === "HEAD";
    let pathname = "";
    try { pathname = new URL(request.url || "/", "http://localhost").pathname; }
    catch { sendJson(response, 400, { ok: false, error: "Bad request" }, { head }); return; }
    const route = parseAutoPingerHealthPath(pathname);
    if (!(request.method === "GET" || head) || !route || !region || (route.region && route.region !== region)) {
      sendJson(response, 404, { ok: false, error: "Not found" }, { head });
      return;
    }
    if (!hasAutoPingerAuthAccess(request, env?.AUTO_PINGER_AUTH_KEY)) {
      sendJson(response, 404, { ok: false, error: "Not found" }, { head });
      return;
    }
    if (!route.metrics) {
      sendJson(response, 200, { ok: true, service: "nish-auto-pinger", region }, { head });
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
        sendJson(response, 503, { ok: false, error: "Usage data unavailable" }, { head });
        return;
      }
      sendJson(response, 200, { ok: true, service: "nish-auto-pinger", region, cpuPercent, memoryPercent }, { head });
    }).catch(() => sendJson(response, 503, { ok: false, error: "Usage data unavailable" }, { head }));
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
