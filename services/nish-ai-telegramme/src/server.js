import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { parseAutoPingerHealthPath } from "./healthRoutes.js";
import { createAutoPingerResourceSampler } from "./resourceMetrics.js";

const MAX_WEBHOOK_BYTES = 262_144;

function safeSecretEqual(supplied, expected) {
  if (!expected) return true;
  const a = createHash("sha256").update(String(supplied || ""), "utf8").digest();
  const b = createHash("sha256").update(String(expected), "utf8").digest();
  return timingSafeEqual(a, b) && String(supplied || "").length === String(expected).length;
}

function readBodyLimited(req, maxBytes = MAX_WEBHOOK_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new RangeError("Payload too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload, { head = false } = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(body)),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(head ? undefined : body);
}

function hasAutoPingerAuthAccess(req, expectedKey) {
  if (typeof expectedKey !== "string" || expectedKey.length < 32 || expectedKey.length > 512
      || !/^[A-Za-z0-9._~+/-]+={0,2}$/.test(expectedKey)) return false;
  const match = /^Bearer ([A-Za-z0-9._~+/-]+={0,2})$/.exec(String(req.headers?.authorization || ""));
  if (!match) return false;
  const provided = Buffer.from(match[1], "utf8");
  const expected = Buffer.from(expectedKey, "utf8");
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function usagePercent(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100
    ? Math.round(value * 10) / 10
    : null;
}

const AUTO_PINGER_HEALTH_REGION_IDS = Object.freeze(["us", "us-2", "us-3"]);
const AUTO_PINGER_HEALTH_REGIONS = new Set(AUTO_PINGER_HEALTH_REGION_IDS);

function normalizedWorkerHealthSnapshots(value, now = Date.now()) {
  const snapshots = new Map();
  if (!value || typeof value !== "object" || Array.isArray(value)) return snapshots;
  for (const [region, snapshot] of Object.entries(value)) {
    const sampledAt = Number(snapshot?.sampledAt);
    if (!AUTO_PINGER_HEALTH_REGIONS.has(region) || !Number.isSafeInteger(sampledAt)
        || sampledAt <= 0 || sampledAt > now + 5_000) continue;
    snapshots.set(region, Object.freeze({
      cpuPercent: usagePercent(snapshot?.cpuPercent),
      memoryPercent: usagePercent(snapshot?.memoryPercent),
      sampledAt,
    }));
  }
  return snapshots;
}

export function createAppServer({
  config,
  botHandler,
  statelessApi,
  logger,
  webhookPath = "/telegram/webhook",
  sampleResources = createAutoPingerResourceSampler(),
}) {
  const normalizedWebhookPath = webhookPath.startsWith("/") ? webhookPath : `/${webhookPath}`;
  let workerHealthSnapshots = new Map();

  // Prime the CPU usage delta before the first authenticated metrics probe.
  // The initial sample is only a baseline, not a reported usage measurement.
  if (!config.autoPingerSupervisedWorkers && config.autoPingerRegion && config.autoPingerAuthKey) {
    try { void Promise.resolve(sampleResources()).catch(() => {}); }
    catch { /* Metrics remain unavailable rather than affecting the health listener. */ }
  }

  const server = createServer(async (req, res) => {
    const method = String(req.method || "GET").toUpperCase();
    const head = method === "HEAD";
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", "http://localhost").pathname;
    } catch {
      sendJson(res, 400, { ok: false, error: "Bad request" }, { head });
      return;
    }

    if(method==="GET"&&pathname==="/v1/providers"&&statelessApi){statelessApi.status(req,res);return;}

    if (method === "POST" && pathname === "/v1/chat" && statelessApi) {
      await statelessApi.handle(req,res); return;
    }

    const autoPingerRoute = parseAutoPingerHealthPath(pathname);
    const autoPingerRegion = autoPingerRoute?.region || config.autoPingerRegion;
    if ((method === "GET" || head) && autoPingerRoute) {
      if (config.autoPingerSupervisedWorkers) {
        if (!hasAutoPingerAuthAccess(req, config.autoPingerAuthKey)) {
          sendJson(res, 404, { ok: false, error: "Not found" }, { head });
          return;
        }
        if (!autoPingerRoute.region && !autoPingerRoute.metrics) {
          const now = Date.now();
          const workers = Object.fromEntries(AUTO_PINGER_HEALTH_REGION_IDS.map(region => {
            const snapshot = workerHealthSnapshots.get(region);
            const snapshotAge = snapshot ? now - snapshot.sampledAt : Infinity;
            const healthy = Boolean(snapshot) && snapshotAge >= -5_000 && snapshotAge <= 30_000;
            return [region, {
              ok: healthy,
              service: "nish-auto-pinger",
              region,
              status: healthy ? "healthy" : "unavailable",
              cpuPercent: healthy ? usagePercent(snapshot.cpuPercent) : null,
              memoryPercent: healthy ? usagePercent(snapshot.memoryPercent) : null,
              checkedAt: healthy ? new Date(snapshot.sampledAt).toISOString() : null,
            }];
          }));
          sendJson(res, 200, { ok: true, service: "nish-auto-pinger", workers }, { head });
          return;
        }
        if (!AUTO_PINGER_HEALTH_REGIONS.has(autoPingerRegion)) {
          sendJson(res, 404, { ok: false, error: "Not found" }, { head });
          return;
        }
        const snapshot = workerHealthSnapshots.get(autoPingerRegion);
        const snapshotAge = snapshot ? Date.now() - snapshot.sampledAt : Infinity;
        if (!snapshot || snapshotAge < -5_000 || snapshotAge > 30_000) {
          sendJson(res, 503, { ok: false, error: "Worker unavailable" }, { head });
          return;
        }
        if (!autoPingerRoute.metrics) {
          sendJson(res, 200, { ok: true, service: "nish-auto-pinger", region: autoPingerRegion }, { head });
          return;
        }
        const cpuPercent = usagePercent(snapshot.cpuPercent);
        const memoryPercent = usagePercent(snapshot.memoryPercent);
        if (cpuPercent == null && memoryPercent == null) {
          sendJson(res, 503, { ok: false, error: "Worker metrics unavailable" }, { head });
          return;
        }
        sendJson(res, 200, { ok: true, service: "nish-auto-pinger", region: autoPingerRegion, cpuPercent, memoryPercent }, { head });
        return;
      }

      if (config.autoPingerRegion && AUTO_PINGER_HEALTH_REGIONS.has(autoPingerRegion)
          && (!autoPingerRoute.region || autoPingerRoute.region === config.autoPingerRegion)) {
        if (!hasAutoPingerAuthAccess(req, config.autoPingerAuthKey)) {
          sendJson(res, 404, { ok: false, error: "Not found" }, { head });
          return;
        }
        if (!autoPingerRoute.metrics) {
          sendJson(res, 200, {
            ok: true,
            service: "nish-auto-pinger",
            region: autoPingerRegion,
          }, { head });
          return;
        }
        try {
          const usage = await sampleResources();
          const cpuPercent = usagePercent(usage?.cpuPercent);
          const memoryPercent = usagePercent(usage?.memoryPercent);
          if (cpuPercent == null && memoryPercent == null) {
            sendJson(res, 503, { ok: false, error: "Usage data unavailable" }, { head });
            return;
          }
          sendJson(res, 200, { ok: true, service: "nish-auto-pinger", region: autoPingerRegion, cpuPercent, memoryPercent }, { head });
        } catch {
          sendJson(res, 503, { ok: false, error: "Usage data unavailable" }, { head });
        }
        return;
      }
    }

    if ((method === "GET" || head) && (pathname === "/" || pathname === "/health" || pathname === "/healthz")) {
      sendJson(res, 200, { ok: true, service: "nish-ai-telegramme", mode: config.telegramMode, storage: config.storageStatus?config.storageStatus():(config.businessStorage ? "bounded-sqlite-and-memory" : "memory-only") }, { head });
      return;
    }

    if (config.telegramMode === "webhook" && method === "POST" && pathname === normalizedWebhookPath) {
      if (config.telegramWebhookSecret) {
        const headerToken = req.headers["x-telegram-bot-api-secret-token"];
        if (!safeSecretEqual(headerToken, config.telegramWebhookSecret)) {
          sendJson(res, 401, { ok: false, error: "Unauthorized" });
          return;
        }
      }

      let rawBody;
      try {
        rawBody = await readBodyLimited(req);
      } catch (err) {
        const status = err instanceof RangeError ? 413 : 400;
        sendJson(res, status, { ok: false, error: "Invalid request body" });
        return;
      }

      let update;
      try {
        update = JSON.parse(rawBody);
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }

      // Acknowledge webhook promptly so Telegram doesn't retry while streaming AI reply
      sendJson(res, 200, { ok: true });
      void botHandler.handleUpdate(update).catch((err) => {
        logger?.error("Webhook update processing error", { status:Number(err?.status) || 0 });
      });
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" }, { head });
  });

  function listen() {
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, () => {
        server.removeListener("error", reject);
        const addr = server.address();
        logger?.info("HTTP server listening", {
          host: config.host,
          port: typeof addr === "object" && addr ? addr.port : config.port,
          mode: config.telegramMode,
        });
        resolve(addr);
      });
    });
  }

  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  server.maxConnections = 32;

  function close() {
    return new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
  }

  return {
    server,
    listen,
    close,
    setAutoPingerWorkerHealthSnapshots(value) {
      workerHealthSnapshots = normalizedWorkerHealthSnapshots(value);
      return workerHealthSnapshots.size;
    },
  };
}
