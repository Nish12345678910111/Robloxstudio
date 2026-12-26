import test from "node:test";
import assert from "node:assert/strict";

let importSequence = 0;
async function freshFeed() {
  importSequence += 1;
  return import(`../cloudflare-pages/src/shared/client-issue-feed.js?client-issue-test=${importSequence}`);
}

function makeStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
    values,
  };
}

test("local issue state accepts reviewed codes and fixed copy without entering the shared server feed", async () => {
  const feed = await freshFeed();
  let notifications = 0;
  const unsubscribe = feed.subscribeToClientIssues(() => { notifications += 1; });

  assert.equal(feed.getClientIssuesServerSnapshot().length, 0, "server rendering never receives tab-local state");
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

test("local issues resolve and clear for component safety gates without persistence", async () => {
  const feed = await freshFeed();
  const storage = makeStorage();
  let notifications = 0;
  const unsubscribe = feed.subscribeToClientIssues(() => { notifications += 1; });

  feed.reportClientIssue("autopinger", "service_unavailable", 100);
  assert.equal(feed.resolveClientIssue("autopinger", "service_unavailable", 200), true);
  assert.equal(feed.getClientIssuesSnapshot()[0].status, "resolved");
  assert.match(feed.getClientIssuesSnapshot()[0].message, /Recovery was observed\./);
  assert.equal(feed.resolveClientIssue("autopinger", "service_unavailable", 300), false);
  assert.equal(feed.clearResolvedClientIssues(), true);
  assert.equal(feed.getClientIssuesSnapshot().length, 0);
  assert.equal(notifications, 3);
  assert.equal(storage.values.size, 0, "tab-local component state does not persist or become cross-tab status");

  unsubscribe();
});

test("browser fetch and runtime monitors do not infer or publish shared service status", async () => {
  const feed = await freshFeed();
  const calls = [];
  const target = {
    fetch: async (...args) => { calls.push(args); return new Response("{}", { status: 503 }); },
    addEventListener: () => assert.fail("browser runtime errors must not be collected for the shared status feed"),
    removeEventListener: () => assert.fail("no global runtime listener should be installed"),
  };
  const originalFetch = target.fetch;
  const cleanupFetch = feed.installClientApiIssueMonitor(target);
  const cleanupRuntime = feed.installGlobalClientErrorMonitor(target);

  await target.fetch("/api/phones/broken?secret=never-store");
  assert.deepEqual(calls[0], ["/api/phones/broken?secret=never-store"]);
  assert.equal(feed.getClientIssuesSnapshot().length, 0);
  assert.equal(target.fetch, originalFetch, "fetch is not monkey-patched");
  assert.equal(typeof cleanupFetch, "function");
  assert.equal(typeof cleanupRuntime, "function");
  cleanupFetch();
  cleanupRuntime();
});

test("tab-local state remains bounded and expires without retaining raw request diagnostics", async () => {
  const feed = await freshFeed();
  const now = 10_000_000;
  feed.reportClientIssue("autopinger", "service_unavailable", now - 86_500_000);
  feed.reportClientIssue("account", "signup_rejected", now - 1_000);

  assert.equal(feed.pruneExpiredClientIssues(now), true);
  assert.deepEqual(feed.getClientIssuesSnapshot().map(issue => issue.id), ["account:signup_rejected"]);
  assert.equal(feed.pruneExpiredClientIssues(now + 1), false);
  assert.equal(JSON.stringify(feed.getClientIssuesSnapshot()).includes("secret"), false);
});

test("component issues are capped at the reviewed maximum", async () => {
  const feed = await freshFeed();
  assert.equal(feed.CLIENT_ISSUE_LIMIT, 12);
  const services = ["account", "autopinger", "servers", "ai_chat", "file_vault", "ai_artifacts", "pdf_studio", "cloud_phone", "nish_chat", "production", "free_ai", "telemetry", "runtime"];
  let time = 1;
  for (const service of services) {
    const codes = {
      account: "login_pending", autopinger: "account_required", servers: "health_unavailable",
      ai_chat: "account_required", file_vault: "account_required", ai_artifacts: "service_unavailable",
      pdf_studio: "local_operation_failed", cloud_phone: "account_required", nish_chat: "account_required",
      production: "operation_failed", free_ai: "service_unavailable", telemetry: "snapshot_unavailable",
      runtime: "uncaught_error",
    };
    feed.reportClientIssue(service, codes[service], time++);
  }
  assert.equal(feed.getClientIssuesSnapshot().length, 12);
  assert.equal(feed.getClientIssuesSnapshot().at(-1).id, "runtime:uncaught_error");
  assert.equal(feed.getClientIssuesSnapshot().some(issue => issue.id === "account:login_pending"), false);
});
