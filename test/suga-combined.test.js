import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { PassThrough } from "node:stream";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { combinedServiceEnvironments, startCombinedSugaService } from "../workers/suga/combined.mjs";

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
  AUTO_PINGER_MAX_CONCURRENT_PINGS: "2",
  AUTO_PINGER_PROXY_SLOW_CONNECT_MS: "5000",
  AUTO_PINGER_PUBLIC_PROXY_FEEDS: "false",
  AUTO_PINGER_PUBLIC_PROXY_CACHE_MS: "300000",
  AUTO_PINGER_AUTH_KEY: "e".repeat(64),
  AUTO_PINGER_OXYLABS_PROXY_URL: "https://customer-test-user:proxy-test-password@pr.oxylabs.io:7777",
  AUTO_PINGER_EU_PROXY_URLS: JSON.stringify(["https://eu-user:eu-password@eu-proxy.example:443"]),
  AUTO_PINGER_ASIA_PROXY_URLS: JSON.stringify(["https://asia-user:asia-password@asia-proxy.example:443"]),
  TELEGRAM_BOT_TOKEN: "telegram-secret",
  TEMPAICHAT_API_TOKEN: "upstream-secret",
  BOT_CHAT_PASSWORD: "private-password",
  DATABASE_URL: "postgres://bot:secret@bot-db.example/bot",
};

class FakeChild extends EventEmitter {
  constructor(pid) {
    super();
    this.pid = pid;
    this.exitCode = null;
    this.signalCode = null;
    this.signals = [];
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
  }

  kill(signal) {
    this.signals.push(signal);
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
  const enabledFeedEnvironments = combinedServiceEnvironments({ ...ENV, AUTO_PINGER_PUBLIC_PROXY_FEEDS: "true" });
  assert.equal(enabledFeedEnvironments.telegram.AUTO_PINGER_PUBLIC_PROXY_FEEDS_ENABLED, "true");
  const { telegram, worker } = combinedServiceEnvironments(ENV);
  assert.equal(telegram.TELEGRAM_BOT_TOKEN, "telegram-secret");
  assert.equal(telegram.TEMPAICHAT_API_TOKEN, "upstream-secret");
  assert.equal(telegram.BOT_CHAT_PASSWORD, "private-password");
  assert.equal(telegram.DATABASE_URL, ENV.DATABASE_URL);
  assert.equal(telegram.PORT, "3000");
  assert.equal(telegram.AIVEN_DATABASE_URL, undefined);
  assert.equal(telegram.AUTO_PINGER_REGION, "us", "the health identity needs the operator-selected worker region");
  assert.equal(telegram.AUTO_PINGER_AUTH_KEY, ENV.AUTO_PINGER_AUTH_KEY);
  assert.equal(telegram.AUTO_PINGER_PROXY_REGIONS, "eu,asia", "the health listener receives only the configured region IDs, not proxy credentials");
  assert.equal(telegram.AUTO_PINGER_PUBLIC_PROXY_FEEDS_ENABLED, "false", "the health listener receives only the non-secret feed enablement flag");
  assert.equal(telegram.AUTO_PINGER_PUBLIC_PROXY_FEEDS, undefined, "raw scheduler settings are not passed to the bot");
  assert.equal(telegram.AUTO_PINGER_OXYLABS_PROXY_URL, undefined);
  assert.equal(telegram.AUTO_PINGER_EU_PROXY_URLS, undefined);
  assert.equal(telegram.AUTO_PINGER_ASIA_PROXY_URLS, undefined);
  assert.equal(telegram.AUTO_PINGER_PROXY_SLOW_CONNECT_MS, undefined);
  assert.equal(telegram.AUTO_PINGER_PUBLIC_PROXY_FEEDS, undefined);
  assert.equal(telegram.AUTO_PINGER_PUBLIC_PROXY_CACHE_MS, undefined);
  assert.equal(telegram.AUTO_PINGER_MAX_CONCURRENT_PINGS, undefined);
  assert.doesNotMatch(JSON.stringify(telegram), /eu-password|asia-password|proxy-test-password/);

  assert.equal(worker.AIVEN_DATABASE_URL, ENV.AIVEN_DATABASE_URL);
  assert.equal(worker.AUTO_PINGER_OXYLABS_PROXY_URL, ENV.AUTO_PINGER_OXYLABS_PROXY_URL);
  assert.equal(worker.AUTO_PINGER_EU_PROXY_URLS, ENV.AUTO_PINGER_EU_PROXY_URLS);
  assert.equal(worker.AUTO_PINGER_ASIA_PROXY_URLS, ENV.AUTO_PINGER_ASIA_PROXY_URLS);
  assert.equal(worker.AUTO_PINGER_REGION, "us");
  assert.equal(worker.AUTO_PINGER_MAX_CONCURRENT_PINGS, "2");
  assert.equal(worker.AUTO_PINGER_PROXY_SLOW_CONNECT_MS, "5000");
  assert.equal(worker.AUTO_PINGER_PUBLIC_PROXY_FEEDS, "false");
  assert.equal(worker.AUTO_PINGER_PUBLIC_PROXY_CACHE_MS, "300000");
  assert.equal(worker.AUTO_PINGER_AUTH_KEY, undefined);
  assert.equal(worker.PORT, undefined);
  assert.equal(worker.PATH, "/usr/bin");
  assert.equal(worker.HOME, "/home/suga");
  assert.equal(worker.TELEGRAM_BOT_TOKEN, undefined);
  assert.equal(worker.BOT_CHAT_PASSWORD, undefined);
  assert.equal(worker.DATABASE_URL, undefined);
});

test("combined Suga launcher starts both apps directly and forwards graceful shutdown", async () => {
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

  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => call.args), [["index.mjs"], ["src/index.js"]]);
  assert.ok(calls[0].options.cwd.endsWith("/workers/suga"));
  assert.ok(calls[1].options.cwd.endsWith("/workers/suga/telegram-bot"));
  assert.deepEqual(calls[0].options.stdio, ["inherit", "pipe", "pipe"]);
  assert.deepEqual(calls[1].options.stdio, ["inherit", "pipe", "pipe"]);
  assert.equal(calls[0].options.env.TELEGRAM_BOT_TOKEN, undefined);
  assert.equal(calls[0].options.env.AUTO_PINGER_AUTH_KEY, undefined, "the scheduler child does not receive the listener's shared key");
  assert.equal(calls[0].options.env.AUTO_PINGER_OXYLABS_PROXY_URL, ENV.AUTO_PINGER_OXYLABS_PROXY_URL);
  assert.equal(calls[1].options.env.AIVEN_DATABASE_URL, undefined);
  assert.equal(calls[1].options.env.AUTO_PINGER_AUTH_KEY, ENV.AUTO_PINGER_AUTH_KEY);
  assert.equal(calls[1].options.env.AUTO_PINGER_PROXY_REGIONS, "eu,asia");
  assert.equal(calls[1].options.env.AUTO_PINGER_OXYLABS_PROXY_URL, undefined);
  assert.equal(supervisor.children.length, 2);

  children[0].stdout.write('[suga] {"event":"worker-started"}\n');
  children[0].stderr.write('[us-auto-pinger] {"event":"idle-pool-error"}\n');
  children[1].stderr.write('{"level":"warn","msg":"telegram warning"}\n');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stdoutText, '[us-auto-pinger] {"event":"worker-started"}\n');
  assert.ok(stderrText.includes('[us-auto-pinger] {"event":"idle-pool-error"}\n'));
  assert.ok(stderrText.includes('[telegram-bot] {"level":"warn","msg":"telegram warning"}\n'));
  assert.ok(stderrText.split("\n").filter(Boolean).every(line => !line.startsWith("[suga")));
  assert.doesNotMatch(stdoutText + stderrText, /suga combined/);
  assert.equal(`${JSON.stringify(logs)}${stdoutText}${stderrText}`.includes(ENV.AUTO_PINGER_AUTH_KEY), false, "the shared key is never logged");
  assert.equal(`${JSON.stringify(logs)}${stdoutText}${stderrText}`.includes(ENV.AUTO_PINGER_OXYLABS_PROXY_URL), false, "the provider credential is never logged");

  await supervisor.shutdown("SIGTERM");
  assert.deepEqual(children.map(child => child.signals), [["SIGTERM"], ["SIGTERM"]]);
  assert.equal(logs.length, 0, "normal child startup and shutdown add no supervisor log noise");
});
