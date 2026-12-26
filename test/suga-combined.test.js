import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { PassThrough } from "node:stream";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPostgresPoolRegistry as getSharedPostgresPoolRegistry } from "../functions/_lib/postgres-pools.js";
import { getPostgresPoolRegistry as getSugaPostgresPoolRegistry } from "../workers/suga/postgres-pools.js";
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
  AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT: "10",
    AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB: "50",
    AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT: "87",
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
  const workerRoot = join(REPOSITORY_DIRECTORY, "workers/suga");
  const bundle = join(workerRoot, "telegram-bot");
  const sourceFiles = packageFiles(source);
  const bundleFiles = packageFiles(bundle);
  assert.deepEqual(bundleFiles, sourceFiles);
  for (const file of sourceFiles) {
    assert.deepEqual(readFileSync(join(bundle, file)), readFileSync(join(source, file)), `${file} bundle drifted`);
  }

  const workerPackage = JSON.parse(readFileSync(join(workerRoot, "package.json"), "utf8"));
  const botPackage = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
  const workspaceLock = JSON.parse(readFileSync(join(workerRoot, "package-lock.json"), "utf8"));
  const dockerfile = readFileSync(join(workerRoot, "Dockerfile"), "utf8");
  const workerStorage = readFileSync(join(workerRoot, "storage.js"), "utf8");
  assert.deepEqual(workerPackage.workspaces, ["telegram-bot"]);
  assert.equal(workerPackage.scripts.start, "node combined.mjs");
  assert.equal(workspaceLock.packages["node_modules/nish-ai-telegramme"].link, true);
  assert.deepEqual(workspaceLock.packages["telegram-bot"].dependencies, botPackage.dependencies);
  assert.match(dockerfile, /COPY \. \./, "the Suga Docker build context must copy its local pool registry module");
  assert.match(workerStorage, /from ".\/postgres-pools\.js";/, "Suga must not import outside its workers/suga Docker build context");
  assert.doesNotMatch(workerStorage, /functions\/_lib\/postgres-pools/, "container imports must not escape into the absent repository root tree");
  assert.doesNotMatch(workerStorage, /\.\.\/\.\.\//, "container source imports must stay within workers/suga");
  assert.match(readFileSync(join(workerRoot, "postgres-pools.js"), "utf8"), /export function getPostgresPoolRegistry/);
});

test("Suga's container-local pool registry keeps the server and named registry contracts", () => {
  assert.strictEqual(getSugaPostgresPoolRegistry(), getSharedPostgresPoolRegistry());
  assert.strictEqual(getSugaPostgresPoolRegistry("suga-test"), getSharedPostgresPoolRegistry("suga-test"));
  assert.throws(() => getSugaPostgresPoolRegistry("Invalid"), /invalid PostgreSQL pool registry name/i);
});

test("combined Suga creates three isolated worker environments and one Telegram listener environment", () => {
  const { telegram, workers } = combinedServiceEnvironments(ENV);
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

  assert.equal(workers.length, 3);
  assert.deepEqual(workers.map(worker => worker.AUTO_PINGER_REGION), ["us", "us-2", "us-3"]);
  for (const [index, worker] of workers.entries()) {
    const region = ["us", "us-2", "us-3"][index];
    assert.equal(worker.AIVEN_DATABASE_URL, ENV.AIVEN_DATABASE_URL);
    assert.equal(worker.NEON_DATABASE_1, undefined, "Telegram Neon URLs never reach Auto Pinger workers");
    assert.equal(worker.NEON_DATABASE_2, undefined, "Telegram Neon URLs never reach Auto Pinger workers");
    assert.equal(worker.NEON_DATABASE_3, undefined, "Telegram Neon URLs never reach Auto Pinger workers");
    assert.equal(worker.AUTO_PINGER_REGION, region);
    assert.equal(worker.AUTO_PINGER_CLAIM_REGIONS, undefined, "each child claims only its own region");
    assert.equal(worker.AUTO_PINGER_MAX_CONCURRENT_PINGS, "2");
    assert.equal(worker.AUTO_PINGER_MAX_BUFFERED_MONITORS, "25");
    assert.equal(worker.AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT, "10");
    assert.equal(worker.AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB, "50");
    assert.equal(worker.AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT, "87");
    assert.equal(worker.AUTO_PINGER_METRICS_SCOPE, "process");
    assert.equal(worker.AUTO_PINGER_AUTH_KEY, undefined, "worker children do not need the public-listener auth key");
    assert.equal(worker.AUTO_PINGER_WORKER_ONLY, undefined);
    assert.equal(worker.HOST, undefined);
    assert.equal(worker.PORT, undefined, "worker children never bind the one public service port");
    assert.equal(worker.PATH, "/usr/bin");
    assert.equal(worker.HOME, "/home/suga");
    assert.equal(worker.TELEGRAM_BOT_TOKEN, undefined);
    assert.equal(worker.BOT_CHAT_PASSWORD, undefined);
    assert.equal(worker.DATABASE_URL, undefined);
  }

  const defaultWorkers = combinedServiceEnvironments({ ...ENV,
    AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT: undefined,
    AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB: undefined,
    AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT: undefined,
  }).workers;
  assert.deepEqual(defaultWorkers.map(worker => [
    worker.AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT,
    worker.AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB,
    worker.AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT,
  ]), [["10", "128", "90"], ["10", "128", "90"], ["10", "128", "90"]]);

  assert.equal(shouldRunSugaWorkerOnly({ AUTO_PINGER_WORKER_ONLY: "true" }), true);
  assert.equal(shouldRunSugaWorkerOnly({ AUTO_PINGER_WORKER_ONLY: "1" }), true);
  assert.equal(shouldRunSugaWorkerOnly({ AUTO_PINGER_WORKER_ONLY: "false" }), false);
  assert.equal(shouldRunSugaWorkerOnly({}), false);
});

test("combined Suga starts every supported region and ignores a legacy single-region override", () => {
  const { workers } = combinedServiceEnvironments({
    ...ENV,
    AUTO_PINGER_REGION: "us-2",
    AUTO_PINGER_CLAIM_REGIONS: "us,us-2,us-3",
  });
  assert.deepEqual(workers.map(worker => worker.AUTO_PINGER_REGION), ["us", "us-2", "us-3"]);
  assert.ok(workers.every(worker => worker.AUTO_PINGER_CLAIM_REGIONS === undefined));
});

test("one combined Suga service spawns three labeled worker processes and Telegram with region-isolated health", async () => {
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

  assert.equal(calls.length, 4, "exactly three Auto Pinger workers and one Telegram/API listener share the Render service");
  assert.deepEqual(calls.map(call => call.args), [
    ["index.mjs"], ["index.mjs"], ["index.mjs"], ["src/index.js"],
  ]);
  assert.ok(calls.slice(0, 3).every(call => call.options.cwd.endsWith("/workers/suga")));
  assert.ok(calls[3].options.cwd.endsWith("/workers/suga/telegram-bot"));
  assert.ok(calls.every(call => call.options.stdio.join(",") === "inherit,pipe,pipe,ipc"));
  for (const [index, region] of ["us", "us-2", "us-3"].entries()) {
    const worker = calls[index].options.env;
    assert.equal(worker.AUTO_PINGER_REGION, region);
    assert.equal(worker.AUTO_PINGER_CLAIM_REGIONS, undefined, "each worker process claims only its own region");
    assert.equal(worker.AUTO_PINGER_MAX_CONCURRENT_PINGS, "2");
    assert.equal(worker.AUTO_PINGER_MAX_BUFFERED_MONITORS, "25");
    assert.equal(worker.AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT, "10");
    assert.equal(worker.AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB, "50");
    assert.equal(worker.AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT, "87");
    assert.equal(worker.AIVEN_DATABASE_URL, ENV.AIVEN_DATABASE_URL);
    assert.equal(worker.AUTO_PINGER_AUTH_KEY, undefined);
    assert.equal(worker.HOST, undefined);
    assert.equal(worker.PORT, undefined);
    assert.equal(worker.AUTO_PINGER_METRICS_SCOPE, "process");
    assert.equal(worker.TELEGRAM_BOT_TOKEN, undefined);
  }
  const telegram = calls[3].options.env;
  assert.equal(telegram.PORT, "3000", "only Telegram owns the shared public listener port");
  assert.equal(telegram.AIVEN_DATABASE_URL, undefined);
  assert.equal(telegram.AUTO_PINGER_AUTH_KEY, ENV.AUTO_PINGER_AUTH_KEY);
  assert.equal(telegram.AUTO_PINGER_REGION, "us");
  assert.equal(telegram.AUTO_PINGER_SUPERVISED_WORKERS, "true");
  assert.equal(supervisor.children.length, 4);

  const sampledAt = Date.now();
  children[0].emit("message", { type: "auto-pinger-worker-health", region: "us", cpuPercent: 10.1, memoryPercent: 25, sampledAt });
  children[1].emit("message", { type: "auto-pinger-worker-health", region: "us-2", cpuPercent: 22.2, memoryPercent: 50, sampledAt });
  children[2].emit("message", { type: "auto-pinger-worker-health", region: "us-3", cpuPercent: 33.3, memoryPercent: 75, sampledAt });
  children[0].emit("message", { type: "auto-pinger-worker-health", region: "us-2", cpuPercent: 99, memoryPercent: 99, sampledAt });
  children[2].emit("message", { type: "auto-pinger-worker-health", region: "eu", cpuPercent: 99, memoryPercent: 99, sampledAt });
  const latestSnapshots = {
    us: { cpuPercent: 10.1, memoryPercent: 25, sampledAt },
    "us-2": { cpuPercent: 22.2, memoryPercent: 50, sampledAt },
    "us-3": { cpuPercent: 33.3, memoryPercent: 75, sampledAt },
  };
  assert.deepEqual(children[3].messages.at(-1), {
    type: "auto-pinger-worker-health-snapshots",
    snapshots: latestSnapshots,
  }, "only each region's own child can publish its process-specific metrics");
  children[3].emit("message", { type: "auto-pinger-worker-health-subscribe" });
  assert.deepEqual(children[3].messages.at(-1), children[3].messages.at(-2), "the listener can request a fresh snapshot after installing its IPC handler");

  children[0].stdout.write('[suga] {"event":"worker-started"}\n');
  children[1].stdout.write('[suga] {"event":"worker-started"}\n');
  children[2].stderr.write('[us-3-auto-pinger] {"event":"idle-pool-error"}\n');
  children[3].stderr.write('{"level":"warn","msg":"telegram warning"}\n');
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(stdoutText.includes('[us-auto-pinger] {"event":"worker-started"}\n'));
  assert.ok(stdoutText.includes('[us-2-auto-pinger] {"event":"worker-started"}\n'));
  assert.ok(stderrText.includes('[us-3-auto-pinger] {"event":"idle-pool-error"}\n'));
  assert.ok(stderrText.includes('[telegram-bot] {"level":"warn","msg":"telegram warning"}\n'));
  assert.equal(`${JSON.stringify(logs)}${stdoutText}${stderrText}`.includes(ENV.AUTO_PINGER_AUTH_KEY), false, "the shared key is never logged");

  await supervisor.shutdown("SIGTERM");
  assert.deepEqual(children.map(child => child.signals), Array.from({ length: 4 }, () => ["SIGTERM"]));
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
  const telegramChild = children[3];
  telegramChild.disconnectOnNextSend = true;
  const sampledAt = Date.now();

  assert.doesNotThrow(() => children[0].emit("message", {
    type: "auto-pinger-worker-health", region: "us", cpuPercent: 10, memoryPercent: 20, sampledAt,
  }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(telegramChild.connected, false, "the fake models IPC closing during send() after the liveness check");

  const sendAttemptsAfterDisconnect = telegramChild.sendAttempts;
  assert.doesNotThrow(() => children[1].emit("message", {
    type: "auto-pinger-worker-health", region: "us-2", cpuPercent: 15, memoryPercent: 25, sampledAt,
  }));
  assert.equal(telegramChild.sendAttempts, sendAttemptsAfterDisconnect, "later snapshots are dropped once the Telegram IPC channel closes");
  assert.deepEqual(errors, [], "an optional health snapshot cannot fail the combined service");

  await supervisor.shutdown("SIGTERM");
});
