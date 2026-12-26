import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { PassThrough } from "node:stream";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { combinedServiceEnvironments, shouldRunSugaWorkerOnly, startCombinedSugaService } from "../workers/suga/combined.mjs";

const REPOSITORY_DIRECTORY = fileURLToPath(new URL("..", import.meta.url));

function packageFiles(directory, current = directory) {
  const excluded = name => name === "node_modules" || name === ".git" || name === "package-lock.json" ||
    (name.startsWith(".env") && name !== ".env.example");
  return readdirSync(current).filter(name => !excluded(name)).flatMap(name => {
    const absolute = join(current, name);
    const relative = absolute.slice(directory.length + 1);
    return statSync(absolute).isDirectory() ? packageFiles(directory, absolute) : [relative];
  }).sort();
}

const ENV = {
  PATH: "/usr/bin",
  HOME: "/home/suga",
  NODE_ENV: "production",
  PORT: "3000",
  AIVEN_DATABASE_URL: "postgres://account:secret@aiven.example/db?sslmode=require",
  AUTO_PINGER_REGION: "us",
  AUTO_PINGER_WORKER_ONLY: "false",
  AUTO_PINGER_MAX_CONCURRENT_PINGS: "2",
  AUTO_PINGER_MAX_BUFFERED_MONITORS: "25",
  AUTO_PINGER_AUTH_KEY: "e".repeat(64),
  TELEGRAM_BOT_TOKEN: "telegram-secret",
  TEMPAICHAT_API_TOKEN: "upstream-secret",
  BOT_CHAT_PASSWORD: "private-password",
  DATABASE_URL: "postgres://bot:secret@bot-db.example/bot",
  NEON_DATABASE_1: "postgres://telegram:secret@neon-one.example/bot",
  NEON_DATABASE_2: "postgres://telegram:secret@neon-two.example/bot",
  NEON_DATABASE_3: "postgres://telegram:secret@neon-three.example/bot",
};

class FakeChild extends EventEmitter {
  constructor(pid) {
    super();
    this.pid = pid;
    this.exitCode = null;
    this.signalCode = null;
    this.connected = true;
    this.disconnectOnNextSend = false;
    this.sendAttempts = 0;
    this.signals = [];
    this.messages = [];
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
  }

  send(message, callback) {
    this.sendAttempts++;
    if (this.disconnectOnNextSend || !this.connected) {
      this.disconnectOnNextSend = false;
      this.connected = false;
      const error = Object.assign(new Error("channel closed"), { code: "ERR_IPC_CHANNEL_CLOSED" });
      if (typeof callback === "function") queueMicrotask(() => callback(error));
      else this.emit("error", error);
      return false;
    }
    this.messages.push(message);
    if (typeof callback === "function") queueMicrotask(() => callback(null));
    return true;
  }

  kill(signal) {
    this.signals.push(signal);
    this.connected = false;
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => {
      this.signalCode = signal;
      this.emit("exit", null, signal);
      this.emit("close", null, signal);
    });
    return true;
  }
}

test("Suga workspace bundles the complete Telegram package and locks its production dependencies", () => {
  const source = join(REPOSITORY_DIRECTORY, "services/nish-ai-telegramme");
  const bundle = join(REPOSITORY_DIRECTORY, "workers/suga/telegram-bot");
  const sourceFiles = packageFiles(source);
  const bundleFiles = packageFiles(bundle);
  assert.deepEqual(bundleFiles, sourceFiles);
  for (const file of sourceFiles) {
    assert.deepEqual(readFileSync(join(bundle, file)), readFileSync(join(source, file)), `${file} bundle drifted`);
  }

  const workerPackage = JSON.parse(readFileSync(join(REPOSITORY_DIRECTORY, "workers/suga/package.json"), "utf8"));
  const botPackage = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
  const workspaceLock = JSON.parse(readFileSync(join(REPOSITORY_DIRECTORY, "workers/suga/package-lock.json"), "utf8"));
  assert.deepEqual(workerPackage.workspaces, ["telegram-bot"]);
  assert.equal(workerPackage.scripts.start, "node combined.mjs");
  assert.equal(workspaceLock.packages["node_modules/nish-ai-telegramme"].link, true);
  assert.deepEqual(workspaceLock.packages["telegram-bot"].dependencies, botPackage.dependencies);
});

test("combined Suga deployment passes each process only its own service variables", () => {
  const { telegram, worker } = combinedServiceEnvironments(ENV);
  assert.equal(telegram.TELEGRAM_BOT_TOKEN, "telegram-secret");
  assert.equal(telegram.TEMPAICHAT_API_TOKEN, "upstream-secret");
  assert.equal(telegram.BOT_CHAT_PASSWORD, "private-password");
  assert.equal(telegram.DATABASE_URL, ENV.DATABASE_URL);
  assert.equal(telegram.NEON_DATABASE_1, ENV.NEON_DATABASE_1);
  assert.equal(telegram.NEON_DATABASE_2, ENV.NEON_DATABASE_2);
  assert.equal(telegram.NEON_DATABASE_3, ENV.NEON_DATABASE_3);
  assert.equal(telegram.PORT, "3000");
  assert.equal(telegram.AIVEN_DATABASE_URL, undefined);
  assert.equal(telegram.AUTO_PINGER_REGION, "us");
  assert.equal(telegram.AUTO_PINGER_AUTH_KEY, ENV.AUTO_PINGER_AUTH_KEY);
  assert.equal(telegram.AUTO_PINGER_SUPERVISED_WORKERS, "true");
  assert.equal(telegram.AUTO_PINGER_WORKER_ONLY, undefined);
  assert.equal(telegram.AUTO_PINGER_MAX_CONCURRENT_PINGS, undefined);
  assert.doesNotMatch(JSON.stringify(telegram), /proxy/i);

  assert.equal(worker.AIVEN_DATABASE_URL, ENV.AIVEN_DATABASE_URL);
  assert.equal(worker.NEON_DATABASE_1, undefined, "Telegram Neon URLs never reach Auto Pinger workers");
  assert.equal(worker.NEON_DATABASE_2, undefined, "Telegram Neon URLs never reach Auto Pinger workers");
  assert.equal(worker.NEON_DATABASE_3, undefined, "Telegram Neon URLs never reach Auto Pinger workers");
  assert.equal(worker.AUTO_PINGER_REGION, "us");
  assert.equal(worker.AUTO_PINGER_CLAIM_REGIONS, undefined, "legacy multi-lane settings are never forwarded to a combined instance");
  assert.equal(worker.AUTO_PINGER_MAX_CONCURRENT_PINGS, "2", "the per-instance concurrency setting is not scaled across server slots");
  assert.equal(worker.AUTO_PINGER_MAX_BUFFERED_MONITORS, "25", "the per-instance buffer setting is not scaled across server slots");
  assert.equal(worker.AUTO_PINGER_AUTH_KEY, undefined, "worker-only processes do not need the dashboard auth key");
  assert.equal(worker.AUTO_PINGER_WORKER_ONLY, undefined);
  assert.equal(worker.HOST, undefined);
  assert.equal(worker.PORT, undefined, "workers do not bind ports; the combined Telegram listener serves only the selected region");
  assert.equal(worker.AUTO_PINGER_METRICS_SCOPE, "process");
  assert.equal(worker.PATH, "/usr/bin");
  assert.equal(worker.HOME, "/home/suga");
  assert.equal(worker.TELEGRAM_BOT_TOKEN, undefined);
  assert.equal(worker.BOT_CHAT_PASSWORD, undefined);
  assert.equal(worker.DATABASE_URL, undefined);

  assert.equal(shouldRunSugaWorkerOnly({ AUTO_PINGER_WORKER_ONLY: "true" }), true);
  assert.equal(shouldRunSugaWorkerOnly({ AUTO_PINGER_WORKER_ONLY: "1" }), true);
  assert.equal(shouldRunSugaWorkerOnly({ AUTO_PINGER_WORKER_ONLY: "false" }), false);
  assert.equal(shouldRunSugaWorkerOnly({}), false);
});

test("combined Suga preserves one selected region and ignores legacy multi-region overrides", () => {
  const { worker } = combinedServiceEnvironments({
    ...ENV,
    AUTO_PINGER_REGION: "us-2",
    AUTO_PINGER_CLAIM_REGIONS: "us,us-2,us-3",
  });
  assert.equal(worker.AUTO_PINGER_REGION, "us-2");
  assert.equal(worker.AUTO_PINGER_CLAIM_REGIONS, undefined);
});

test("a combined Suga service owns one server slot, keeps its health identity isolated, and forwards every log", async () => {
  const calls = [];
  const logs = [];
  const children = [];
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let stdoutText = "";
  let stderrText = "";
  stdout.setEncoding("utf8").on("data", chunk => { stdoutText += chunk; });
  stderr.setEncoding("utf8").on("data", chunk => { stderrText += chunk; });
  const supervisor = startCombinedSugaService({
    env: ENV,
    stdout,
    stderr,
    spawnProcess: (executable, args, options) => {
      const child = new FakeChild(children.length + 1);
      children.push(child);
      calls.push({ executable, args, options });
      return child;
    },
    logger: {
      info: (...args) => logs.push(args),
      error: (...args) => logs.push(args),
    },
  });

  assert.equal(calls.length, 2, "one single-lane Auto Pinger worker and one Telegram/API listener share the service");
  assert.deepEqual(calls.map(call => call.args), [["index.mjs"], ["src/index.js"]]);
  assert.ok(calls[0].options.cwd.endsWith("/workers/suga"));
  assert.ok(calls[1].options.cwd.endsWith("/workers/suga/telegram-bot"));
  assert.ok(calls.every(call => call.options.stdio.join(",") === "inherit,pipe,pipe,ipc"));
  assert.equal(calls[0].options.env.AUTO_PINGER_REGION, "us");
  assert.equal(calls[0].options.env.AUTO_PINGER_CLAIM_REGIONS, undefined, "each worker process claims only its configured region");
  assert.equal(calls[0].options.env.AUTO_PINGER_MAX_CONCURRENT_PINGS, "2");
  assert.equal(calls[0].options.env.AUTO_PINGER_MAX_BUFFERED_MONITORS, "25");
  assert.equal(calls[0].options.env.AIVEN_DATABASE_URL, ENV.AIVEN_DATABASE_URL);
  assert.equal(calls[0].options.env.AUTO_PINGER_AUTH_KEY, undefined);
  assert.equal(calls[0].options.env.HOST, undefined);
  assert.equal(calls[0].options.env.PORT, undefined);
  assert.equal(calls[0].options.env.AUTO_PINGER_METRICS_SCOPE, "process");
  assert.equal(calls[0].options.env.TELEGRAM_BOT_TOKEN, undefined);
  assert.equal(calls[1].options.env.PORT, "3000", "only the public Telegram service owns the Suga-assigned port");
  assert.equal(calls[1].options.env.AIVEN_DATABASE_URL, undefined);
  assert.equal(calls[1].options.env.AUTO_PINGER_AUTH_KEY, ENV.AUTO_PINGER_AUTH_KEY);
  assert.equal(calls[1].options.env.AUTO_PINGER_REGION, "us");
  assert.equal(calls[1].options.env.AUTO_PINGER_SUPERVISED_WORKERS, "true");
  assert.equal(supervisor.children.length, 2);

  const sampledAt = Date.now();
  children[0].emit("message", { type: "auto-pinger-worker-health", region: "us", cpuPercent: 10.1, memoryPercent: 25, sampledAt });
  children[0].emit("message", { type: "auto-pinger-worker-health", region: "us-2", cpuPercent: 22.2, memoryPercent: 50, sampledAt });
  children[0].emit("message", { type: "auto-pinger-worker-health", region: "us-3", cpuPercent: 33.3, memoryPercent: 75, sampledAt });
  children[0].emit("message", { type: "auto-pinger-worker-health", region: "eu", cpuPercent: 99, memoryPercent: 99, sampledAt });
  assert.deepEqual(children[1].messages.at(-1), {
    type: "auto-pinger-worker-health-snapshots",
    snapshots: {
      us: { cpuPercent: 10.1, memoryPercent: 25, sampledAt },
    },
  }, "a combined service never forwards another server slot's resource readings");
  children[1].emit("message", { type: "auto-pinger-worker-health-subscribe" });
  assert.deepEqual(children[1].messages.at(-1), children[1].messages.at(-2), "the shared listener can request a fresh snapshot after it installs its IPC handler");

  children[0].stdout.write('[suga] {"event":"worker-started"}\n');
  children[0].stderr.write('[us-auto-pinger] {"event":"idle-pool-error"}\n');
  children[1].stderr.write('{"level":"warn","msg":"telegram warning"}\n');
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(stdoutText.includes('[us-auto-pinger] {"event":"worker-started"}\n'));
  assert.ok(stderrText.includes('[us-auto-pinger] {"event":"idle-pool-error"}\n'));
  assert.ok(stderrText.includes('[telegram-bot] {"level":"warn","msg":"telegram warning"}\n'));
  assert.ok([...stdoutText, ...stderrText].join("").split("\n").filter(Boolean).every(line => !line.startsWith("[suga")));
  assert.equal(`${JSON.stringify(logs)}${stdoutText}${stderrText}`.includes(ENV.AUTO_PINGER_AUTH_KEY), false, "the shared key is never logged");

  await supervisor.shutdown("SIGTERM");
  assert.deepEqual(children.map(child => child.signals), Array.from({ length: 2 }, () => ["SIGTERM"]));
  assert.equal(logs.length, 0, "normal child startup and shutdown add no supervisor log noise");
});

test("combined Suga tolerates a Telegram IPC channel closing during a health snapshot send", async () => {
  const children = [];
  const errors = [];
  const supervisor = startCombinedSugaService({
    env: ENV,
    spawnProcess: () => {
      const child = new FakeChild(children.length + 1);
      children.push(child);
      return child;
    },
    logger: { error: (...args) => errors.push(args) },
  });
  const telegramChild = children[1];
  telegramChild.disconnectOnNextSend = true;
  const sampledAt = Date.now();

  assert.doesNotThrow(() => children[0].emit("message", {
    type: "auto-pinger-worker-health", region: "us", cpuPercent: 10, memoryPercent: 20, sampledAt,
  }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(telegramChild.connected, false, "the fake models IPC closing during send() after the liveness check");

  const sendAttemptsAfterDisconnect = telegramChild.sendAttempts;
  assert.doesNotThrow(() => children[0].emit("message", {
    type: "auto-pinger-worker-health", region: "us-2", cpuPercent: 15, memoryPercent: 25, sampledAt,
  }));
  assert.equal(telegramChild.sendAttempts, sendAttemptsAfterDisconnect, "later snapshots are dropped once the Telegram IPC channel closes");
  assert.deepEqual(errors, [], "an optional health snapshot cannot fail the combined service");

  await supervisor.shutdown("SIGTERM");
});
