import test from "node:test";
import assert from "node:assert/strict";
import { classifyBackendApiPath, getServerIssueCopy, isValidServerIssue, readServerIssues, reportServerIssue, resolveServerIssue } from "../functions/_lib/server-issue-feed.js";
import { clearServiceStatusCacheForTests, onRequestGet } from "../functions/api/service-status.js";
import { observeAIServiceResponse } from "../app/api/service-issue-monitor.js";

const CONNECTION_KEY = "private-connection-key-for-status-tests".padEnd(64, "k");
const SECRET_MARKER = "raw-user-query-and-private-provider-body";

function trustedStatusRequest(key = CONNECTION_KEY) {
  return new Request("https://nish.test/api/service-status", {
    headers: {
      "x-ncp-api-proxy": "cloudflare-pages",
      "x-database-connection-key": key,
    },
  });
}

function sseResponse(event) {
  return new Response(`data: ${JSON.stringify(event)}\n\n`, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "content-length": "not-valid-for-a-stream" },
  });
}

test("service status requires the trusted Pages proxy and valid connection key", async () => {
  clearServiceStatusCacheForTests();
  const direct = await onRequestGet({ request: new Request("https://nish.test/api/service-status"), env: { DATABASE_CONNECTION_KEY: CONNECTION_KEY } });
  assert.equal(direct.status, 404);
  const invalidKey = await onRequestGet({
    request: trustedStatusRequest("wrong-key"),
    env: { DATABASE_CONNECTION_KEY: CONNECTION_KEY },
  });
  assert.equal(invalidKey.status, 404);
});

test("status snapshot lists only real incidents, distinct database health, and fixed customer copy", async () => {
  clearServiceStatusCacheForTests();
  const now = Date.now();
  const env = {
    DATABASE_CONNECTION_KEY: CONNECTION_KEY,
    DATABASE_URL: `postgres://private-user:private-password@db.invalid/${SECRET_MARKER}`,
    AI_DATABASE_URL_1: `postgres://private-user:private-password@vault.invalid/${SECRET_MARKER}`,
  };
  const scheduled = [];
  const response = await onRequestGet({
    request: trustedStatusRequest(),
    env,
    now: () => now,
    dbHealthImpl: async () => ({ ok: true, detail: SECRET_MARKER }),
    vaultHealthImpl: async () => ({ status: "degraded", target: SECRET_MARKER }),
    readIssuesImpl: async () => [
      { service: "ai_chat", code: "service_unavailable", status: "active", firstSeenAt: now - 2_000, updatedAt: now - 1_000, raw: SECRET_MARKER },
      { service: "free_ai", code: "password=private", status: "active", firstSeenAt: now, updatedAt: now, message: SECRET_MARKER },
      { service: "unreviewed-service", code: "service_unavailable", status: "active", firstSeenAt: now, updatedAt: now, message: SECRET_MARKER },
    ],
    scheduleImpl: task => scheduled.push(task),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const text = await response.text();
  const snapshot = JSON.parse(text);
  assert.equal(snapshot.ok, true);
  assert.equal(snapshot.checkedAt, new Date(now).toISOString());
  assert.equal(snapshot.status, "issues");
  assert.equal(snapshot.activeCount, 2, "only the degraded file-vault check and allowlisted AI issue are listed");
  assert.deepEqual(snapshot.issues.map(issue => issue.service).sort(), ["ai_chat", "file_vault"]);
  assert.equal(snapshot.services.find(service => service.id === "database").status, "available");
  assert.equal(snapshot.services.find(service => service.id === "file_vault").status, "degraded");
  assert.equal(snapshot.services.find(service => service.id === "ai_chat").status, "unavailable");
  assert.equal(snapshot.services.some(service => service.id === "free_ai"), false, "unverified production services are not emitted as rows");
  assert.equal(snapshot.services.some(service => service.id === "account"), false, "the database probe is not mislabeled as account health");
  assert.doesNotMatch(text, /private-user|private-password|postgres:\/\/|db\.invalid|vault\.invalid|provider|model|request body|raw|password=|private-connection-key|raw-user-query/);
  assert.equal(scheduled.length, 1, "only the confirmed degraded file-vault outcome is scheduled");
});

test("database health failures are reported without calling Nish Servers down", async () => {
  clearServiceStatusCacheForTests();
  const now = Date.now();
  const env = {
    DATABASE_CONNECTION_KEY: CONNECTION_KEY,
    DATABASE_URL: "postgres://private-user:private-password@db.invalid/nish",
  };
  const scheduled = [];
  const response = await onRequestGet({
    request: trustedStatusRequest(),
    env,
    now: () => now,
    dbHealthImpl: async () => ({ ok: false }),
    vaultHealthImpl: async () => ({ status: "not_configured" }),
    readIssuesImpl: async () => [],
    scheduleImpl: task => scheduled.push(task),
  });
  const snapshot = await response.json();
  assert.equal(snapshot.services.find(service => service.id === "database").status, "unavailable");
  assert.deepEqual(snapshot.issues.map(issue => [issue.service, issue.code, issue.displayStatus]), [
    ["database", "database_unavailable", "unavailable"],
  ]);
  assert.match(snapshot.issues[0].message, /database health check failed/i);
  assert.doesNotMatch(snapshot.issues[0].message, /Nish Server|Auto Pinger server is down/i);
  assert.equal(scheduled.length, 1);
});

test("only a valid combined Auto Pinger health result confirms and names a failed Nish Server", async () => {
  clearServiceStatusCacheForTests();
  const now = Date.now();
  const env = {
    DATABASE_CONNECTION_KEY: CONNECTION_KEY,
    DATABASE_URL: "postgres://private-user:private-password@db.invalid/nish",
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URL: "https://auto-ping.example/health/autopinger",
    AUTO_PINGER_AUTH_KEY: "server-health-key-".padEnd(64, "a"),
  };
  const scheduled = [];
  const probedRegions = [];
  const response = await onRequestGet({
    request: trustedStatusRequest(),
    env,
    now: () => now,
    dbHealthImpl: async () => ({ ok: true }),
    vaultHealthImpl: async () => ({ status: "not_configured" }),
    readIssuesImpl: async () => [],
    probeHealthImpl: async (_url, region, options) => {
      probedRegions.push(region);
      if (region === "us-2") {
        options.onDiagnostic({
          httpStatus: 200,
          contentType: "application/json",
          failure: "worker_unavailable",
          identity: { serviceMatches: true, regionMatches: true },
        });
        return { status: "unavailable", checkedAt: new Date(now).toISOString() };
      }
      options.onDiagnostic({
        httpStatus: 200,
        contentType: "application/json",
        accepted: true,
        identity: { serviceMatches: true, regionMatches: true },
      });
      return { status: "healthy", checkedAt: new Date(now).toISOString() };
    },
    scheduleImpl: task => scheduled.push(task),
  });
  const snapshot = await response.json();
  assert.deepEqual(probedRegions.sort(), ["us", "us-2", "us-3"]);
  assert.equal(snapshot.services.find(service => service.id === "database").status, "available");
  assert.equal(snapshot.services.find(service => service.id === "nish_server_us").status, "available");
  assert.equal(snapshot.services.find(service => service.id === "nish_server_us_2").status, "unavailable");
  assert.equal(snapshot.services.find(service => service.id === "nish_server_us_3").status, "available");
  assert.deepEqual(snapshot.issues.map(issue => [issue.service, issue.label, issue.code, issue.displayStatus]), [
    ["nish_server_us_2", "Nish Server 2", "server_health_unavailable", "unavailable"],
  ]);
  assert.match(snapshot.issues[0].message, /authenticated Auto Pinger health check confirmed Nish Server 2/i);
  assert.doesNotMatch(JSON.stringify(snapshot), /auto-ping\.example|server-health-key|postgres:\/\/|private-password/);
  assert.equal(scheduled.length, 1);
});

test("unavailable or misconfigured Auto Pinger checks remain unverified, not server outages", async () => {
  clearServiceStatusCacheForTests();
  const now = Date.now();
  const env = {
    DATABASE_CONNECTION_KEY: CONNECTION_KEY,
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URLS: "not-a-valid-health-url",
    AUTO_PINGER_AUTH_KEY: "server-health-key-".padEnd(64, "a"),
  };
  const scheduled = [];
  const response = await onRequestGet({
    request: trustedStatusRequest(),
    env,
    now: () => now,
    dbConfiguredImpl: () => false,
    vaultHealthImpl: async () => ({ status: "not_configured" }),
    readIssuesImpl: async () => [],
    probeHealthImpl: async () => ({ status: "unavailable" }),
    scheduleImpl: task => scheduled.push(task),
  });
  const snapshot = await response.json();
  assert.equal(snapshot.activeCount, 0);
  assert.equal(snapshot.issues.length, 0);
  assert.equal(snapshot.unverifiedCount, 3);
  assert.ok(snapshot.services.filter(service => service.id.startsWith("nish_server_")).every(service => service.status === "unverified"));
  assert.equal(scheduled.length, 0);
});

test("healthy database and server checks resolve persisted incidents explicitly", async () => {
  clearServiceStatusCacheForTests();
  const now = Date.now();
  const env = {
    DATABASE_CONNECTION_KEY: CONNECTION_KEY,
    DATABASE_URL: "postgres://private-user:private-password@db.invalid/nish",
    AUTO_PINGER_REGIONS: "us",
    AUTO_PINGER_HEALTH_URL: "https://auto-ping.example/health/autopinger",
    AUTO_PINGER_AUTH_KEY: "server-health-key-".padEnd(64, "a"),
  };
  const scheduled = [];
  const response = await onRequestGet({
    request: trustedStatusRequest(),
    env,
    now: () => now,
    dbHealthImpl: async () => ({ ok: true }),
    vaultHealthImpl: async () => ({ status: "not_configured" }),
    readIssuesImpl: async () => [
      { service: "database", code: "database_unavailable", status: "active", firstSeenAt: now - 60_000, updatedAt: now - 10_000 },
      { service: "nish_server_us_2", code: "server_health_unavailable", status: "active", firstSeenAt: now - 30_000, updatedAt: now - 5_000 },
    ],
    probeHealthImpl: async (_url, _region, options) => {
      options.onDiagnostic({ accepted: true, httpStatus: 200, contentType: "application/json", identity: { serviceMatches: true, regionMatches: true } });
      return { status: "healthy", checkedAt: new Date(now).toISOString() };
    },
    scheduleImpl: task => scheduled.push(task),
  });
  const snapshot = await response.json();
  assert.equal(snapshot.activeCount, 0);
  assert.deepEqual(snapshot.issues.map(issue => [issue.service, issue.status, issue.displayStatus]).sort(), [
    ["database", "resolved", "recovered"],
    ["nish_server_us_2", "resolved", "recovered"],
  ]);
  assert.ok(snapshot.issues.every(issue => issue.firstSeenAt < issue.updatedAt));
  assert.equal(scheduled.length, 2);
});

test("issue-feed fallback accepts only reviewed database/server categories and emits sanitized diagnostics", async () => {
  const now = Date.now();
  assert.equal(isValidServerIssue("database", "database_unavailable"), true);
  assert.equal(isValidServerIssue("database", "service_unavailable"), false);
  assert.equal(isValidServerIssue("nish_server_us_2", "server_health_unavailable"), true);
  assert.equal(isValidServerIssue("nish_server_us_2", "service_unavailable"), false);
  const warnings = [];
  const oldWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    assert.equal(await reportServerIssue("ai_chat", "service_unavailable", {}, now), true);
    assert.equal(await reportServerIssue("ai_chat", SECRET_MARKER, {}, now + 1), false);
    assert.equal(await resolveServerIssue("autopinger", "service_unavailable", {}, now + 2), true, "a healthy response on another serverless instance still attempts a shared-store recovery update");
    const issues = await readServerIssues({}, now + 3);
    const issue = issues.find(item => item.service === "ai_chat");
    assert.ok(issue);
    assert.equal(issue.code, "service_unavailable");
    assert.equal(issue.label, getServerIssueCopy("ai_chat").label);
    assert.equal(issue.message, getServerIssueCopy("ai_chat").message);
    assert.doesNotMatch(JSON.stringify(issues), /raw-user-query|private-provider-body|private-password/);
    assert.equal(warnings.length, 2);
    assert.deepEqual(warnings.map(([message, details]) => [message, details]), [
      ["[ncp service status] issue could not be persisted", { service: "ai_chat", code: "service_unavailable" }],
      ["[ncp service status] recovery could not be persisted", { service: "autopinger", code: "service_unavailable" }],
    ]);
  } finally { console.warn = oldWarn; }
});

test("backend API routes map only to reviewed service categories", () => {
  assert.equal(classifyBackendApiPath("/api/me"), "account");
  assert.equal(classifyBackendApiPath("/api/ai-database/files"), "file_vault");
  assert.equal(classifyBackendApiPath("/api/autopinger/check"), "autopinger");
  assert.equal(classifyBackendApiPath("/api/phones/private"), "cloud_phone");
  assert.equal(classifyBackendApiPath("/api/presence/snapshot"), "telemetry");
  assert.equal(classifyBackendApiPath("/api/public-presence-snapshot"), "telemetry");
  assert.equal(classifyBackendApiPath("/api/presence"), "telemetry");
  assert.equal(classifyBackendApiPath("/api/service-status"), "telemetry");
  assert.equal(classifyBackendApiPath("/api/ai-memory"), "ai_chat");
  assert.equal(classifyBackendApiPath("/api/keys"), "cloud_phone");
  assert.equal(classifyBackendApiPath("/api/unreviewed"), "");
  assert.equal(classifyBackendApiPath(`/api/nish1/${SECRET_MARKER}`), "api_studio");
});

test("AI stream observer preserves payload bytes and reports only terminal fixed outcomes", async () => {
  const scheduled = [];
  const reports = [];
  const resolves = [];
  const options = {
    scheduleImpl: task => scheduled.push(task),
    reportImpl: async (...args) => reports.push(args),
    resolveImpl: async (...args) => resolves.push(args),
  };
  const privatePayload = `private response detail ${SECRET_MARKER}`;
  const success = sseResponse({ type: "done", content: privatePayload, requestId: "private-request-id" });
  const observedSuccess = observeAIServiceResponse(success, "ai_chat", { safe: true }, options);
  assert.equal(observedSuccess.headers.has("content-length"), false);
  assert.equal(await observedSuccess.text(), `data: ${JSON.stringify({ type: "done", content: privatePayload, requestId: "private-request-id" })}\n\n`);
  assert.equal(scheduled.length, 1);
  await scheduled.shift()();
  assert.deepEqual(resolves, [["ai_chat", "service_unavailable", { safe: true }]]);
  assert.deepEqual(reports, []);

  const failure = sseResponse({ type: "error", code: "AI_PROVIDER_FAILURE", error: privatePayload, provider: "secret-provider" });
  const observedFailure = observeAIServiceResponse(failure, "free_ai", { safe: true }, options);
  assert.equal(await observedFailure.text(), `data: ${JSON.stringify({ type: "error", code: "AI_PROVIDER_FAILURE", error: privatePayload, provider: "secret-provider" })}\n\n`);
  await scheduled.shift()();
  assert.deepEqual(reports, [["free_ai", "service_unavailable", { safe: true }]]);
  assert.doesNotMatch(JSON.stringify({ reports, resolves }), /private response detail|private-request-id|secret-provider|raw-user-query/);
});

test("AI observer ignores unapproved stream errors, cancelled streams, and unrelated services", async () => {
  const scheduled = [];
  const reports = [];
  const resolves = [];
  const options = {
    scheduleImpl: task => scheduled.push(task),
    reportImpl: async (...args) => reports.push(args),
    resolveImpl: async (...args) => resolves.push(args),
  };
  const unknown = observeAIServiceResponse(sseResponse({ type: "error", code: "PRIVATE_CODE", error: SECRET_MARKER }), "ai_chat", {}, options);
  await unknown.text();
  await scheduled.shift()();
  assert.deepEqual(reports, []);
  assert.deepEqual(resolves, []);

  const canceled = observeAIServiceResponse(new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("partial event")); } }), {
    headers: { "content-type": "text/event-stream" },
  }), "ai_chat", {}, options);
  await canceled.body.cancel("client disconnected");
  await scheduled.shift()();
  assert.deepEqual(reports, [], "a disconnected browser stream is not recorded as a service failure");

  const unrelated = new Response("unchanged", { status: 503 });
  assert.equal(observeAIServiceResponse(unrelated, "account", {}, options), unrelated);
  assert.equal(scheduled.length, 0);

  const unavailable = new Response("{}", { status: 503, headers: { "content-type": "application/json" } });
  const observedUnavailable = observeAIServiceResponse(unavailable, "ai_chat", {}, options);
  assert.equal(observedUnavailable, unavailable);
  assert.equal(scheduled.length, 1);
  await scheduled.shift()();
  assert.deepEqual(reports, [["ai_chat", "service_unavailable", {}]]);
});
