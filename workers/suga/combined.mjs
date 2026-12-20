import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WORKER_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_DIRECTORY = resolve(WORKER_DIRECTORY, "../..");
const TELEGRAM_DIRECTORY = resolve(REPOSITORY_DIRECTORY, "services/nish-ai-telegramme");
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

function safeToken(value, fallback = "unknown", maximum = 48) {
  return String(value || fallback).replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, maximum) || fallback;
}

function safeLog(logger, level, fields) {
  try { logger?.[level]?.("[suga combined]", fields); } catch { /* Logging must not stop child shutdown. */ }
}

export function combinedServiceEnvironments(source = process.env) {
  const entries = Object.entries(source || {}).filter(([, value]) => value != null).map(([key, value]) => [key, String(value)]);
  const telegram = Object.fromEntries(entries.filter(([key]) => key !== "AIVEN_DATABASE_URL" && !key.startsWith("AUTO_PINGER_")));
  const worker = Object.fromEntries(entries.filter(([key]) => WORKER_BASE_ENV.has(key) || key === "AIVEN_DATABASE_URL" || key.startsWith("AUTO_PINGER_")));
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
    const fields = { event: "child-exited-unexpectedly", service };
    if (Number.isInteger(details.code)) fields.code = details.code;
    if (details.signal) fields.signal = safeToken(details.signal);
    if (details.error) {
      fields.error = {
        name: safeToken(details.error.name, "Error"),
        code: safeToken(details.error.code),
      };
    }
    safeLog(logger, "error", fields);
    void shutdown("SIGTERM", true);
  }

  const specifications = [
    { service: "auto-pinger", args: ["index.mjs"], cwd: workerDirectory, env: childEnvs.worker },
    { service: "telegram-bot", args: ["src/index.js"], cwd: telegramDirectory, env: childEnvs.telegram },
  ];

  for (const specification of specifications) {
    try {
      const child = spawnProcess(process.execPath, specification.args, {
        cwd: specification.cwd,
        env: specification.env,
        stdio: "inherit",
      });
      children.push({ service: specification.service, child });
      child.once("error", error => failService(specification.service, { error }));
      child.once("exit", (code, signal) => {
        if (!shuttingDown) failService(specification.service, { code, signal });
      });
      safeLog(logger, "info", { event: "child-started", service: specification.service });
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
