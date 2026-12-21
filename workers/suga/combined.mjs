import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeAutoPingerRegion } from "./regions.js";
import { getAutoPingerProxyRegions, isAutoPingerPublicProxyFeedsEnabled } from "./regional-proxy.js";

const WORKER_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const TELEGRAM_DIRECTORY = resolve(WORKER_DIRECTORY, "telegram-bot");
const WORKER_BASE_ENV = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LC_ALL",
  "TZ",
  "NODE_ENV",
  "NODE_OPTIONS",
  "NODE_EXTRA_CA_CERTS",
]);
const WORKER_AUTO_PINGER_ENV = new Set([
  "AUTO_PINGER_REGION",
  "AUTO_PINGER_POLL_INTERVAL_MS",
  "AUTO_PINGER_MAX_CONCURRENT_PINGS",
  "AUTO_PINGER_MAX_BUFFERED_MONITORS",
  "AUTO_PINGER_REQUEST_TIMEOUT_MS",
  "AUTO_PINGER_PROXY_SLOW_CONNECT_MS",
  "AUTO_PINGER_PUBLIC_PROXY_FEEDS",
  "AUTO_PINGER_PUBLIC_PROXY_CACHE_MS",
  "AUTO_PINGER_JITTER_PERCENT",
  "AUTO_PINGER_OXYLABS_PROXY_URL",
  "AUTO_PINGER_EU_PROXY_URLS",
  "AUTO_PINGER_ASIA_PROXY_URLS",
]);

function safeToken(value, fallback = "unknown", maximum = 48) {
  return String(value || fallback).replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, maximum) || fallback;
}

function safeLog(logger, level, service, fields) {
  try { logger?.[level]?.(`[${service}] ${JSON.stringify(fields)}`); } catch { /* Logging must not stop child shutdown. */ }
}

function forwardChildOutput(child, service, stdout, stderr) {
  for (const [source, destination] of [[child.stdout, stdout], [child.stderr, stderr]]) {
    if (!source || typeof destination?.write !== "function") continue;
    const lines = createInterface({ input: source, crlfDelay: Infinity });
    lines.on("line", line => {
      if (!line.trim()) return;
      // Collapse the worker's internal labels into the one source label exposed by Suga.
      const message = service.endsWith("-auto-pinger")
        ? line.replace(/^\[(?:suga(?: storage)?|(?:[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?-)?auto-pinger)\]\s*/i, "")
        : line;
      try { destination.write(`[${service}] ${message}\n`); } catch { /* Child logging must not affect supervision. */ }
    });
  }
}

export function combinedServiceEnvironments(source = process.env) {
  const entries = Object.entries(source || {}).filter(([, value]) => value != null).map(([key, value]) => [key, String(value)]);
  const telegram = Object.fromEntries(entries.filter(([key]) => key !== "AIVEN_DATABASE_URL" && !key.startsWith("AUTO_PINGER_")));
  const region = normalizeAutoPingerRegion(source?.AUTO_PINGER_REGION);
  if (region) telegram.AUTO_PINGER_REGION = region;
  const authKey = String(source?.AUTO_PINGER_AUTH_KEY || "").trim();
  if (authKey.length >= 32 && authKey.length <= 512 && /^[A-Za-z0-9._~+/-]+={0,2}$/.test(authKey)) {
    telegram.AUTO_PINGER_AUTH_KEY = authKey;
  }
  const proxyRegions = getAutoPingerProxyRegions(source);
  if (proxyRegions.length) telegram.AUTO_PINGER_PROXY_REGIONS = proxyRegions.join(",");
  // Share only the non-secret fallback state needed for accurate health UI copy.
  telegram.AUTO_PINGER_PUBLIC_PROXY_FEEDS_ENABLED = String(isAutoPingerPublicProxyFeedsEnabled(source));
  const worker = Object.fromEntries(entries.filter(([key]) =>
    WORKER_BASE_ENV.has(key) || key === "AIVEN_DATABASE_URL" || WORKER_AUTO_PINGER_ENV.has(key)));
  return Object.freeze({ telegram: Object.freeze(telegram), worker: Object.freeze(worker) });
}

function childIsRunning(child) {
  return Boolean(child?.pid) && child.exitCode == null && child.signalCode == null;
}

function waitForChild(child) {
  if (!childIsRunning(child)) return Promise.resolve();
  return new Promise(resolveExit => {
    const finish = () => {
      child.removeListener("exit", finish);
      child.removeListener("close", finish);
      resolveExit();
    };
    child.once("exit", finish);
    child.once("close", finish);
  });
}

export function startCombinedSugaService({
  env = process.env,
  spawnProcess = spawn,
  logger = console,
  stdout = process.stdout,
  stderr = process.stderr,
  workerDirectory = WORKER_DIRECTORY,
  telegramDirectory = TELEGRAM_DIRECTORY,
} = {}) {
  const childEnvs = combinedServiceEnvironments(env);
  const children = [];
  let shuttingDown = false;
  let shutdownPromise = null;

  async function shutdown(signal = "SIGTERM", failed = false) {
    if (failed) process.exitCode = 1;
    if (shutdownPromise) return shutdownPromise;
    shuttingDown = true;
    shutdownPromise = (async () => {
      const active = children.map(item => item.child).filter(childIsRunning);
      const waits = active.map(waitForChild);
      const forceKill = setTimeout(() => {
        for (const child of active) {
          if (childIsRunning(child)) child.kill("SIGKILL");
        }
      }, 10_000);
      for (const child of active) child.kill(signal);
      try { await Promise.all(waits); }
      finally { clearTimeout(forceKill); }
    })();
    return shutdownPromise;
  }

  function failService(service, details = {}) {
    if (shuttingDown) return;
    const fields = { event: "child-exited-unexpectedly" };
    if (Number.isInteger(details.code)) fields.code = details.code;
    if (details.signal) fields.signal = safeToken(details.signal);
    if (details.error) {
      fields.error = {
        name: safeToken(details.error.name, "Error"),
        code: safeToken(details.error.code),
      };
    }
    safeLog(logger, "error", service, fields);
    void shutdown("SIGTERM", true);
  }

  const workerRegion = normalizeAutoPingerRegion(childEnvs.worker.AUTO_PINGER_REGION) || "us";
  const specifications = [
    { service: `${workerRegion}-auto-pinger`, args: ["index.mjs"], cwd: workerDirectory, env: childEnvs.worker },
    { service: "telegram-bot", args: ["src/index.js"], cwd: telegramDirectory, env: childEnvs.telegram },
  ];

  for (const specification of specifications) {
    try {
      const child = spawnProcess(process.execPath, specification.args, {
        cwd: specification.cwd,
        env: specification.env,
        stdio: ["inherit", "pipe", "pipe"],
      });
      children.push({ service: specification.service, child });
      forwardChildOutput(child, specification.service, stdout, stderr);
      child.once("error", error => failService(specification.service, { error }));
      child.once("exit", (code, signal) => {
        if (!shuttingDown) failService(specification.service, { code, signal });
      });
    } catch (error) {
      failService(specification.service, { error });
      break;
    }
  }

  return Object.freeze({
    children: Object.freeze(children.slice()),
    shutdown,
  });
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  const service = startCombinedSugaService();
  process.once("SIGINT", () => { void service.shutdown("SIGINT"); });
  process.once("SIGTERM", () => { void service.shutdown("SIGTERM"); });
}
