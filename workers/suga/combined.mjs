import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AUTO_PINGER_DEFAULT_REGION, AUTO_PINGER_US_SERVER_IDS, getAutoPingerWorkerRegion } from "./regions.js";
import { runSugaWorker } from "./index.mjs";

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
  "AUTO_PINGER_JITTER_PERCENT",
  "AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT",
  "AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB",
  "AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT",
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
  // The one public listener defaults to the primary slot for the legacy root
  // health route. Region-prefixed routes reach each supervised worker snapshot.
  telegram.AUTO_PINGER_REGION = AUTO_PINGER_DEFAULT_REGION;
  const authKey = String(source?.AUTO_PINGER_AUTH_KEY || "").trim();
  if (authKey.length >= 32 && authKey.length <= 512 && /^[A-Za-z0-9._~+/-]+={0,2}$/.test(authKey)) {
    telegram.AUTO_PINGER_AUTH_KEY = authKey;
  }
  telegram.AUTO_PINGER_SUPERVISED_WORKERS = "true";
  const workerBase = Object.fromEntries(entries.filter(([key]) =>
    WORKER_BASE_ENV.has(key) || key === "AIVEN_DATABASE_URL" || WORKER_AUTO_PINGER_ENV.has(key)));
  const processCpuThreshold = String(source?.AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT || "10").trim();
  const processMemoryThreshold = String(source?.AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB || "128").trim();
  const containerMemoryThreshold = String(source?.AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT || "90").trim();
  const workers = AUTO_PINGER_US_SERVER_IDS.map(region => Object.freeze({
    ...workerBase,
    AUTO_PINGER_REGION: region,
    // Every worker process samples itself; thresholds are soft admission checks only.
    // CPU is process-scoped; memory admission uses shared cgroup pressure when available.
    AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT: processCpuThreshold,
    AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB: processMemoryThreshold,
    AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT: containerMemoryThreshold,
    // All three processes still share the one Render service cgroup and hostname.
    AUTO_PINGER_METRICS_SCOPE: "process",
  }));
  return Object.freeze({ telegram: Object.freeze(telegram), workers: Object.freeze(workers) });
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

  const workerHealthSnapshots = new Map();
  let telegramChild = null;
  const publishWorkerHealthSnapshots = () => {
    const child = telegramChild;
    if (!childIsRunning(child) || child.connected === false || typeof child.send !== "function") return;
    try {
      child.send({
        type: "auto-pinger-worker-health-snapshots",
        snapshots: Object.fromEntries(workerHealthSnapshots),
      }, error => {
        // IPC can close between the liveness check and send(). Health snapshots
        // are best-effort; a closed Telegram child must not crash its supervisor.
        if (error?.code === "ERR_IPC_CHANNEL_CLOSED" && telegramChild === child) telegramChild = null;
      });
    } catch {
      // Health routes remain unavailable rather than breaking supervision.
      if (child.connected === false && telegramChild === child) telegramChild = null;
    }
  };
  const specifications = [
    ...childEnvs.workers.map(workerEnv => {
      const region = workerEnv.AUTO_PINGER_REGION;
      return {
        region,
        healthRegions: [region],
        service: `${region}-auto-pinger`,
        args: ["index.mjs"],
        cwd: workerDirectory,
        env: workerEnv,
      };
    }),
    { service: "telegram-bot", args: ["src/index.js"], cwd: telegramDirectory, env: childEnvs.telegram, role: "telegram" },
  ];

  for (const specification of specifications) {
    try {
      const child = spawnProcess(process.execPath, specification.args, {
        cwd: specification.cwd,
        env: specification.env,
        stdio: ["inherit", "pipe", "pipe", "ipc"],
      });
      children.push({ service: specification.service, child });
      forwardChildOutput(child, specification.service, stdout, stderr);
      if (specification.region) {
        child.on("message", message => {
          if (message?.type !== "auto-pinger-worker-health"
              || !specification.healthRegions?.includes(message.region)
              || !Number.isSafeInteger(message.sampledAt)
              || message.sampledAt <= 0
              || message.sampledAt > Date.now() + 5_000) return;
          const boundedPercent = value => Number.isFinite(value) && value >= 0 && value <= 100
            ? Math.round(value * 10) / 10
            : null;
          workerHealthSnapshots.set(message.region, {
            cpuPercent: boundedPercent(message.cpuPercent),
            memoryPercent: boundedPercent(message.memoryPercent),
            sampledAt: message.sampledAt,
          });
          publishWorkerHealthSnapshots();
        });
      }
      if (specification.role === "telegram") {
        telegramChild = child;
        const clearTelegramChild = () => {
          if (telegramChild === child) telegramChild = null;
        };
        child.once("disconnect", clearTelegramChild);
        child.once("exit", clearTelegramChild);
        child.on("message", message => {
          if (message?.type === "auto-pinger-worker-health-subscribe") publishWorkerHealthSnapshots();
        });
        publishWorkerHealthSnapshots();
      }
      child.once("error", error => failService(specification.service, { error }));
      child.once("exit", (code, signal) => {
        if (specification.region) {
          for (const region of specification.healthRegions || [specification.region]) workerHealthSnapshots.delete(region);
          publishWorkerHealthSnapshots();
        }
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

export function shouldRunSugaWorkerOnly(env = {}) {
  return ["1", "true", "yes", "on"].includes(String(env.AUTO_PINGER_WORKER_ONLY || "").trim().toLowerCase());
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  if (shouldRunSugaWorkerOnly(process.env)) {
    runSugaWorker().catch(error => {
      console.error(`[${getAutoPingerWorkerRegion(process.env)}-auto-pinger] ${JSON.stringify({
        event: "worker-exited",
        name: safeToken(error?.name, "Error"),
        code: safeToken(error?.code),
      })}`);
      process.exitCode = 1;
    });
  } else {
    const service = startCombinedSugaService();
    process.once("SIGINT", () => { void service.shutdown("SIGINT"); });
    process.once("SIGTERM", () => { void service.shutdown("SIGTERM"); });
  }
}
