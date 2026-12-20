import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { combinedServiceEnvironments, startCombinedSugaService } from "../workers/suga/combined.mjs";

const ENV = {
  PATH: "/usr/bin",
  HOME: "/home/suga",
  NODE_ENV: "production",
  PORT: "3000",
  AIVEN_DATABASE_URL: "postgres://account:secret@aiven.example/db?sslmode=require",
  AUTO_PINGER_REGION: "us",
  AUTO_PINGER_MAX_CONCURRENT_PINGS: "2",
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
  }

  kill(signal) {
    this.signals.push(signal);
    setImmediate(() => {
      this.signalCode = signal;
      this.emit("exit", null, signal);
      this.emit("close", null, signal);
    });
    return true;
  }
}

test("combined Suga deployment passes each process only its own service variables", () => {
  const { telegram, worker } = combinedServiceEnvironments(ENV);
  assert.equal(telegram.TELEGRAM_BOT_TOKEN, "telegram-secret");
  assert.equal(telegram.TEMPAICHAT_API_TOKEN, "upstream-secret");
  assert.equal(telegram.BOT_CHAT_PASSWORD, "private-password");
  assert.equal(telegram.DATABASE_URL, ENV.DATABASE_URL);
  assert.equal(telegram.PORT, "3000");
  assert.equal(telegram.AIVEN_DATABASE_URL, undefined);
  assert.equal(telegram.AUTO_PINGER_REGION, undefined);
  assert.equal(telegram.AUTO_PINGER_MAX_CONCURRENT_PINGS, undefined);

  assert.equal(worker.AIVEN_DATABASE_URL, ENV.AIVEN_DATABASE_URL);
  assert.equal(worker.AUTO_PINGER_REGION, "us");
  assert.equal(worker.AUTO_PINGER_MAX_CONCURRENT_PINGS, "2");
  assert.equal(worker.PATH, "/usr/bin");
  assert.equal(worker.HOME, "/home/suga");
  assert.equal(worker.TELEGRAM_BOT_TOKEN, undefined);
  assert.equal(worker.BOT_CHAT_PASSWORD, undefined);
  assert.equal(worker.DATABASE_URL, undefined);
  assert.equal(worker.PORT, undefined);
});

test("combined Suga launcher starts both apps directly and forwards graceful shutdown", async () => {
  const calls = [];
  const logs = [];
  const children = [];
  const supervisor = startCombinedSugaService({
    env: ENV,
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
  assert.ok(calls[1].options.cwd.endsWith("/services/nish-ai-telegramme"));
  assert.equal(calls[0].options.stdio, "inherit");
  assert.equal(calls[1].options.stdio, "inherit");
  assert.equal(calls[0].options.env.TELEGRAM_BOT_TOKEN, undefined);
  assert.equal(calls[1].options.env.AIVEN_DATABASE_URL, undefined);
  assert.equal(supervisor.children.length, 2);

  await supervisor.shutdown("SIGTERM");
  assert.deepEqual(children.map(child => child.signals), [["SIGTERM"], ["SIGTERM"]]);
  assert.equal(logs.filter(args => args[1]?.event === "child-started").length, 2);
});
