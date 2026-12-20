import { createServer } from "node:http";
import { normalizeAutoPingerRegion } from "./regions.js";
import { AUTO_PINGER_HEALTH_PATHS } from "./health-paths.js";

export { AUTO_PINGER_HEALTH_PATHS } from "./health-paths.js";

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store, max-age=0",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(payload));
}

/**
 * Expose only a tiny region identity endpoint when Suga supplies PORT. The
 * combined launcher omits PORT from the scheduler child's environment because
 * its Telegram sibling owns that public listener; a standalone worker can use
 * this server directly without adding a dependency on the Telegram process.
 */
export function createAutoPingerHealthServer({
  env = process.env,
  createServerImpl = createServer,
  logger = console,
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
    if (request.method === "GET" && AUTO_PINGER_HEALTH_PATHS.includes(pathname) && region) {
      sendJson(response, 200, { ok: true, service: "suga-auto-pinger", region });
      return;
    }
    sendJson(response, 404, { ok: false, error: "Not found" });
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
          logger?.info?.("Auto Pinger health listener ready", {
            host,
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
