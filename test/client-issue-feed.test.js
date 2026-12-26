import test from "node:test";
import assert from "node:assert/strict";
import { FREE_AI_API_PATH } from "../cloudflare-pages/src/shared/free-ai-models.js";

let importSequence = 0;
async function freshFeed() {
  importSequence += 1;
  return import(`../cloudflare-pages/src/shared/client-issue-feed.js?client-issue-test=${importSequence}`);
}

function makeStorage(initial = null) {
  const values = new Map();
  if (initial !== null) values.set("nish-client-issues-v1", initial);
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
    values,
  };
}

function withWindow(value, run) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value });
  return Promise.resolve().then(run).finally(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  });
}

test("client issue feed only accepts reviewed codes and fixed copy", async () => {
  const feed = await freshFeed();
  let notifications = 0;
  const unsubscribe = feed.subscribeToClientIssues(() => { notifications += 1; });

  assert.equal(feed.getClientIssuesServerSnapshot().length, 0, "server rendering never receives tab-persisted issue state");
  assert.equal(feed.reportClientIssue("account", "login_rejected", 1_000), true);
  assert.equal(feed.reportClientIssue("account", "login_rejected", 2_000), true);
  assert.equal(feed.reportClientIssue("account", "unreviewed-code", 3_000), false);

  const [issue] = feed.getClientIssuesSnapshot();
  assert.equal(feed.getClientIssuesSnapshot().length, 1);
  assert.equal(issue.id, "account:login_rejected");
  assert.equal(issue.message, "The sign-in attempt was not accepted. Check the form and try again.");
  assert.equal(issue.status, "active");
  assert.equal(issue.firstSeenAt, 1_000);
  assert.equal(issue.updatedAt, 2_000);
  assert.equal(Object.isFrozen(issue), true);
  assert.equal(Object.isFrozen(feed.getClientIssuesSnapshot()), true);
  assert.equal(notifications, 2);

  unsubscribe();
});

test("issues resolve and clear without retaining stale activity", async () => {
  const feed = await freshFeed();
  let notifications = 0;
  const unsubscribe = feed.subscribeToClientIssues(() => { notifications += 1; });

  feed.reportClientIssue("autopinger", "service_unavailable", 100);
  assert.equal(feed.resolveClientIssue("autopinger", "service_unavailable", 200), true);
  assert.equal(feed.getClientIssuesSnapshot()[0].status, "resolved");
  assert.match(feed.getClientIssuesSnapshot()[0].message, /Recovery was observed\./);
  assert.equal(feed.resolveClientIssue("autopinger", "service_unavailable", 300), false);
  assert.equal(feed.clearClientIssue("autopinger", "service_unavailable"), true);
  assert.equal(feed.getClientIssuesSnapshot().length, 0);
  assert.equal(notifications, 3);

  unsubscribe();
});

test("same-origin API monitor reports only safe service categories and observes recovery", async () => {
  const feed = await freshFeed();
  const calls = [];
  const target = {
    location: { origin: "https://nish.example" },
    fetch: async input => {
      calls.push(String(typeof input === "string" ? input : input.url));
      const url = String(typeof input === "string" ? input : input.url);
      if (url.includes("network-failure")) throw new TypeError("private URL or token must not be retained");
      if (url.includes("aborted")) throw Object.assign(new Error("request cancelled"), { name: "AbortError" });
      const status = url.includes("broken") ? 503 : url.includes("unauthorized") ? 401 : 200;
      return { status, ok: status >= 200 && status < 300 };
    },
  };
  const originalFetch = target.fetch;
  const cleanup = feed.installClientApiIssueMonitor(target);

  await target.fetch("/api/phones/broken?secret=never-store");
  assert.equal(feed.getClientIssuesSnapshot()[0].id, "cloud_phone:service_unavailable");
  assert.equal(feed.getClientIssuesSnapshot()[0].message.includes("secret"), false);

  await target.fetch("https://external.example/api/phones/broken");
  await target.fetch("/api/phones/unauthorized");
  assert.equal(feed.getClientIssuesSnapshot().length, 1);

  await target.fetch("/api/phones/healthy");
  assert.equal(feed.getClientIssuesSnapshot()[0].status, "resolved");

  await assert.rejects(target.fetch("/api/me?network-failure=1"), /private URL or token/);
  assert.equal(feed.getClientIssuesSnapshot().at(-1).id, "account:session_unavailable");
  assert.equal(feed.getClientIssuesSnapshot().at(-1).message.includes("private URL"), false);

  await target.fetch(`${FREE_AI_API_PATH}?status=broken`);
  assert.equal(feed.getClientIssuesSnapshot().at(-1).id, "free_ai:service_unavailable");
  assert.equal(feed.getClientIssuesSnapshot().some(issue => issue.id === "ai_chat:service_unavailable"), false);
  await target.fetch(`${FREE_AI_API_PATH}?status=healthy`);
  assert.equal(feed.getClientIssuesSnapshot().at(-1).status, "resolved");

  await target.fetch("/api/ai-chat?status=broken");
  assert.equal(feed.getClientIssuesSnapshot().at(-1).id, "ai_chat:service_unavailable");
  await target.fetch("/api/ai-chat?status=healthy");
  assert.equal(feed.getClientIssuesSnapshot().at(-1).status, "resolved", "a successful account-backed AI response clears its availability issue");

  await target.fetch("/api/ai-artifacts/example-id?status=broken");
  assert.equal(feed.getClientIssuesSnapshot().at(-1).id, "ai_artifacts:service_unavailable");
  await target.fetch("/api/ai-artifacts/example-id?status=healthy");
  assert.equal(feed.getClientIssuesSnapshot().at(-1).status, "resolved", "secure artifact download success clears its safe availability issue");

  await assert.rejects(target.fetch("/api/users/aborted"), error => error?.name === "AbortError");
  assert.equal(feed.getClientIssuesSnapshot().some(issue => issue.id === "nish_chat:service_unavailable"), false);

  cleanup();
  assert.equal(target.fetch, originalFetch);
  assert.equal(calls.length, 12);
});

test("global runtime monitor ignores resource errors and stores no raw browser details", async () => {
  const feed = await freshFeed();
  const listeners = new Map();
  const target = {
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const cleanup = feed.installGlobalClientErrorMonitor(target);

  listeners.get("error")({ target: {} });
  assert.equal(feed.getClientIssuesSnapshot().length, 0);
  listeners.get("error")({ target, message: "token=private-value" });
  listeners.get("unhandledrejection")({ reason: "private response body" });

  assert.deepEqual(feed.getClientIssuesSnapshot().map(issue => issue.id), ["runtime:uncaught_error", "runtime:unhandled_rejection"]);
  assert.equal(JSON.stringify(feed.getClientIssuesSnapshot()).includes("private-value"), false);
  assert.equal(JSON.stringify(feed.getClientIssuesSnapshot()).includes("private response body"), false);

  cleanup();
  assert.equal(listeners.size, 0);
});

test("session persistence restores only fresh allowlisted status codes and never raw text", async () => {
  const now = Date.now();
  const storage = makeStorage(JSON.stringify([
    { service: "account", code: "login_unavailable", status: "active", firstSeenAt: now - 20, updatedAt: now - 10, message: "private body", username: "private-user" },
    { service: "not-allowlisted", code: "secret", status: "active", firstSeenAt: now, updatedAt: now },
    { service: "account", code: "login_rejected", status: "active", firstSeenAt: now - 86_500_000, updatedAt: now - 86_500_000 },
  ]));

  await withWindow({ sessionStorage: storage }, async () => {
    const feed = await freshFeed();
    assert.deepEqual(feed.getClientIssuesSnapshot().map(issue => issue.id), ["account:login_unavailable"]);
    assert.equal(feed.getClientIssuesSnapshot()[0].message, "The sign-in service could not complete the request.");
    assert.equal(JSON.stringify(feed.getClientIssuesSnapshot()).includes("private body"), false);
    assert.equal(JSON.stringify(feed.getClientIssuesSnapshot()).includes("private-user"), false);

    feed.reportClientIssue("cloud_phone", "service_unavailable", now);
    const stored = storage.getItem("nish-client-issues-v1");
    assert.ok(stored);
    assert.equal(stored.includes("private body"), false);
    assert.equal(stored.includes("private-user"), false);
    assert.equal(stored.includes("Cloud Phone could not verify its service"), false);
    const persistedEntries = JSON.parse(stored);
    assert.deepEqual(Object.keys(persistedEntries[0]).sort(), ["code", "firstSeenAt", "service", "status", "updatedAt"]);

    assert.equal(feed.clearResolvedClientIssues(), false, "clearing recovered entries cannot remove an active availability gate");
    assert.ok(storage.getItem("nish-client-issues-v1"));
    feed.resolveClientIssue("account", "login_unavailable", now + 1);
    feed.resolveClientIssue("cloud_phone", "service_unavailable", now + 1);
    assert.equal(feed.clearResolvedClientIssues(), true);
    assert.equal(storage.getItem("nish-client-issues-v1"), null);
  });
});

test("issue feed prunes stale entries during a long-lived browser session", async () => {
  const feed = await freshFeed();
  const now = 10_000_000;
  feed.reportClientIssue("autopinger", "service_unavailable", now - 86_500_000);
  feed.reportClientIssue("account", "signup_rejected", now - 1_000);

  assert.equal(feed.pruneExpiredClientIssues(now), true);
  assert.deepEqual(feed.getClientIssuesSnapshot().map(issue => issue.id), ["account:signup_rejected"]);
  assert.equal(feed.pruneExpiredClientIssues(now + 1), false);
});

test("issue list stays bounded and preserves the newest safe events", async () => {
  const feed = await freshFeed();
  const codes = [
    ["account", "session_unavailable"], ["account", "login_pending"], ["account", "login_rejected"],
    ["account", "login_unavailable"], ["account", "signup_pending"], ["account", "signup_rejected"],
    ["account", "signup_unavailable"], ["autopinger", "account_required"], ["autopinger", "service_unavailable"],
    ["servers", "health_unavailable"], ["ai_chat", "account_required"], ["ai_chat", "service_unavailable"],
    ["file_vault", "account_required"], ["file_vault", "service_unavailable"], ["free_ai", "service_unavailable"], ["cloud_phone", "account_required"],
  ];
  codes.forEach(([service, code], index) => feed.reportClientIssue(service, code, 1_000 + index));

  assert.equal(feed.getClientIssuesSnapshot().length, feed.CLIENT_ISSUE_LIMIT);
  assert.equal(feed.getClientIssuesSnapshot().at(-1).id, "cloud_phone:account_required");
});
