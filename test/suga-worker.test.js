import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  AutoPingerTargetError,
  createPublicLookup,
  isPublicAddress,
  parsePublicHttpUrl,
  parsePublicIcmpHost,
  pingIcmpTarget,
  pingTarget,
  probeAutoPingerHealth,
  probeAutoPingerMetrics,
  resolvePublicHost,
  validateIcmpTarget,
  validateTargetUrl,
} from "../workers/suga/security.js";
import { createSugaScheduler, sugaConfig } from "../workers/suga/scheduler.js";
import { createAutoPingerHealthServer } from "../workers/suga/health.mjs";
import { createAutoPingerProcessResourceSampler, createAutoPingerResourceSampler } from "../services/nish-ai-telegramme/src/resourceMetrics.js";
import { AUTO_PINGER_DATA_TABLE, createAutoPingerStore } from "../workers/suga/storage.js";
import { AUTO_PINGER_US_SERVER_IDS, getAutoPingerWorkerRegion, getAutoPingerWorkerRegions, isAutoPingerUsServer } from "../workers/suga/regions.js";

const PUBLIC_DNS = async () => [{ address: "8.8.8.8", family: 4 }];

function createTestScheduler(options = {}) {
  return createSugaScheduler({
    ...options,
    budget: options.budget || { check: async () => ({ allowed: true, reason: null }) },
  });
}

function logFields(args) {
  if (args?.[1] && typeof args[1] === "object") return args[1];
  const line = String(args?.[0] || "").replace(/^\[[^\]]+\]\s*/, "");
  try {
    const fields = JSON.parse(line);
    return fields && typeof fields === "object" && !Array.isArray(fields) ? fields : {};
  } catch { return {}; }
}

function fakeRequest({ onEnd } = {}) {
  const request = new EventEmitter();
  request.end = () => onEnd?.(request);
  request.destroy = error => {
    if (error) queueMicrotask(() => request.emit("error", error));
    return request;
  };
  return request;
}

test("Suga recognizes only the three configured US worker identities", () => {
  assert.deepEqual(AUTO_PINGER_US_SERVER_IDS, ["us", "us-2", "us-3"]);
  for (const region of AUTO_PINGER_US_SERVER_IDS) assert.equal(isAutoPingerUsServer(region), true);
  for (const region of ["legacy", "us-east", "unknown"]) assert.equal(isAutoPingerUsServer(region), false);
  assert.equal(getAutoPingerWorkerRegion({ AUTO_PINGER_REGION: "us-2" }), "us-2");
  assert.equal(getAutoPingerWorkerRegion({ AUTO_PINGER_REGION: "legacy" }), "us");
});

test("Auto Pinger accepts public Render endpoints alongside other HTTP(S) hosts", async () => {
  const target = await validateTargetUrl("https://nish-status-demo.onrender.com/health", { lookupAll: PUBLIC_DNS });
  assert.equal(target, "https://nish-status-demo.onrender.com/health");
});

test("Auto Pinger accepts only HTTP(S) public hosts and rejects credentials and credential-like query data", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.4", "192.168.1.1", "169.254.169.254", "100.64.0.1", "192.0.2.10", "224.0.0.1", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPublicAddress(address), false, `${address} must be non-public`);
  }
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(isPublicAddress("2001:4860:4860::8888"), true);

  for (const url of [
    "file:///etc/passwd",
    "ftp://example.com/file",
    "https://localhost/health",
    "https://admin.localhost/health",
    "http://127.0.0.1/health",
    "http://2130706433/health",
    "https://10.2.3.4/health",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/health",
    "https://[::ffff:7f00:1]/health",
    "https://metadata.google.internal/",
    "https://user:pass@example.com/health",
    "https://status.example.com/health?api_key=secret",
    "https://status.example.com/health?access_token=secret",
  ]) {
    assert.throws(() => parsePublicHttpUrl(url), AutoPingerTargetError, url);
  }
  assert.equal(parsePublicHttpUrl("https://example.com/health#section").href, "https://example.com/health");
});

test("DNS validation fails closed on any private answer and resolves all public answers", async () => {
  await assert.rejects(
    () => validateTargetUrl("https://status.example.com/health", { lookupAll: async () => [{ address: "10.0.0.8", family: 4 }] }),
    error => error.code === "AUTOPINGER_TARGET_BLOCKED",
  );
  await assert.rejects(
    () => resolvePublicHost("status.example.com", { lookupAll: async () => [
      { address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 },
    ] }),
    error => error.code === "AUTOPINGER_TARGET_BLOCKED",
  );
  const target = await validateTargetUrl("https://status.example.com/health#ignored", {
    lookupAll: async () => [{ address: "8.8.8.8", family: 4 }, { address: "2001:4860:4860::8888", family: 6 }],
  });
  assert.equal(target, "https://status.example.com/health");
});

test("the socket lookup blocks a DNS change from a public address to a private address", async () => {
  await validateTargetUrl("https://status.example.com/health", { lookupAll: PUBLIC_DNS });
  let lookups = 0;
  let requestCalls = 0;
  const lookupAll = async () => {
    lookups++;
    return [{ address: "127.0.0.1", family: 4 }];
  };
  const result = await pingTarget({ targetUrl: "https://status.example.com/health", method: "GET" }, {
    lookupAll,
    requestImpl: (_url, options) => {
      requestCalls++;
      return fakeRequest({ onEnd: request => options.lookup("status.example.com", {}, error => {
        if (error) request.emit("error", error);
      }) });
    },
  });
  assert.equal(lookups, 1);
  assert.equal(requestCalls, 1);
  assert.equal(result.result, "blocked_target");
  assert.equal(result.statusCode, null);
});

test("each Suga request has an AbortController deadline and records timeout without stack or target data", async () => {
  let signal;
  const result = await pingTarget({ targetUrl: "https://status.example.com/health", method: "HEAD" }, {
    timeoutMs: 250,
    lookupAll: PUBLIC_DNS,
    requestImpl: (_url, options) => {
      signal = options.signal;
      return fakeRequest();
    },
  });
  assert.equal(signal instanceof AbortSignal, true);
  assert.equal(signal.aborted, true);
  assert.equal(result.result, "timeout");
  assert.equal(result.statusCode, null);
  assert.ok(result.latencyMs >= 200);
  assert.equal("targetUrl" in result, false);
});

test("HTTP response status is recorded without following redirects or buffering bodies", async () => {
  let requests = 0;
  let responseDestroyed = false;
  const result = await pingTarget({ targetUrl: "https://status.example.com/health", method: "GET" }, {
    lookupAll: PUBLIC_DNS,
    requestImpl: (_url, _options, onResponse) => {
      requests++;
      return fakeRequest({ onEnd: () => setImmediate(() => onResponse({ statusCode: 302, headers: { location: "http://127.0.0.1/" }, destroy() { responseDestroyed = true; } })) });
    },
  });
  assert.equal(requests, 1);
  assert.equal(responseDestroyed, true);
  assert.equal(result.result, "http_response");
  assert.equal(result.statusCode, 302);
  assert.equal(typeof result.latencyMs, "number");
  assert.ok(result.checkedAt);
});

test("US instance HTTP checks connect directly with validated DNS", async () => {
  let requestCount = 0;
  const result = await pingTarget({ targetUrl: "https://status.example/health", method: "HEAD", serverRegion: "us-2" }, {
    region: "us-2",
    lookupAll: PUBLIC_DNS,
    requestImpl: (url, options, onResponse) => {
      requestCount++;
      assert.equal(url.href, "https://status.example/health");
      assert.equal(options.agent, false);
      assert.equal(options.headers.host, undefined);
      assert.equal(options.servername, undefined);
      return fakeRequest({ onEnd: () => setImmediate(() => onResponse({ statusCode: 204, headers: {}, destroy() {} })) });
    },
  });
  assert.equal(result.result, "http_response");
  assert.equal(result.statusCode, 204);
  assert.equal(requestCount, 1);
});

test("unsupported Auto Pinger locations fail before DNS, HTTP, or ICMP is attempted", async () => {
  let networkCalls = 0;
  for (const region of ["legacy", "unknown", "us-east"]) {
    const result = await pingTarget({ targetUrl: "https://status.example/health", monitorType: "http" }, {
      region,
      lookupAll: async () => { networkCalls++; return PUBLIC_DNS(); },
      requestImpl: () => { networkCalls++; throw new Error("unsupported locations must not reach HTTP"); },
      spawnImpl: () => { networkCalls++; throw new Error("HTTP test must not spawn ping"); },
    });
    assert.equal(result.result, "request_error");
    assert.equal(result.latencyMs, null);
  }
  const icmp = await pingTarget({ targetUrl: "8.8.8.8", monitorType: "icmp", serverRegion: "legacy" }, {
    lookupAll: async () => { networkCalls++; return PUBLIC_DNS(); },
    spawnImpl: () => { networkCalls++; throw new Error("unsupported ICMP locations must not spawn ping"); },
  });
  assert.equal(icmp.result, "request_error");
  assert.equal(networkCalls, 0);
});

test("standalone worker authenticates health and metrics routes and fails closed without the shared key", async () => {
  assert.equal(createAutoPingerHealthServer({ env: { AUTO_PINGER_REGION: "us" } }), null);
  const authKey = "a".repeat(64);
  let samples = 0;
  const health = createAutoPingerHealthServer({
    env: { PORT: "0", HOST: "127.0.0.1", AUTO_PINGER_REGION: "us", AUTO_PINGER_AUTH_KEY: authKey },
    logger: { info() {} },
    sampleResources: async () => { samples++; return { cpuPercent: 19.5, memoryPercent: 42.3 }; },
  });
  assert.ok(health);
  const address = await health.listen();
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    for (const path of ["/health/autopinger", "/health/autopingerupstream", "/us/health/autopinger"]) {
      assert.equal((await fetch(`${origin}${path}`)).status, 404, "health identity is private too");
      const response = await fetch(`${origin}${path}`, { headers: { authorization: `Bearer ${authKey}` } });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true, service: "nish-auto-pinger", region: "us" });
      const head = await fetch(`${origin}${path}`, { method: "HEAD", headers: { authorization: `Bearer ${authKey}` } });
      assert.equal(head.status, 200);
      assert.equal(await head.text(), "", "HEAD probes receive status and representation headers but no body");
    }
    assert.equal((await fetch(`${origin}/us/health/autopinger`, { headers: { authorization: `Bearer ${"b".repeat(64)}` } })).status, 404);
    assert.equal((await fetch(`${origin}/legacy/health/autopinger`, { headers: { authorization: `Bearer ${authKey}` } })).status, 404);
    assert.equal((await fetch(`${origin}/health/autopingerupstream/extra`, { headers: { authorization: `Bearer ${authKey}` } })).status, 404);
    assert.equal((await fetch(`${origin}/us/health/autopinger/metrics`)).status, 404);
    assert.equal(samples, 1, "the startup baseline is sampled once; unauthorized probes must not sample again");
    const metrics = await fetch(`${origin}/us/health/autopinger/metrics`, { headers: { authorization: `Bearer ${authKey}` } });
    assert.equal(metrics.status, 200);
    assert.deepEqual(await metrics.json(), { ok: true, service: "nish-auto-pinger", region: "us", cpuPercent: 19.5, memoryPercent: 42.3 });
    assert.equal(samples, 2, "one startup baseline plus one authorized metrics sample");
  } finally { await health.close(); }

  let unconfiguredSamples = 0;
  const unconfigured = createAutoPingerHealthServer({
    env: { PORT: "0", HOST: "127.0.0.1", AUTO_PINGER_REGION: "us" },
    logger: { info() {} },
    sampleResources: async () => { unconfiguredSamples++; return { cpuPercent: 1, memoryPercent: 1 }; },
  });
  const unconfiguredAddress = await unconfigured.listen();
  try {
    const noKeyOrigin = `http://127.0.0.1:${unconfiguredAddress.port}`;
    assert.equal((await fetch(`${noKeyOrigin}/health/autopinger`)).status, 404);
    assert.equal((await fetch(`${noKeyOrigin}/health/autopinger/metrics`)).status, 404);
    assert.equal(unconfiguredSamples, 0, "missing shared key must not expose health or resource data");
  } finally { await unconfigured.close(); }

  const noRegion = createAutoPingerHealthServer({ env: { PORT: "0", HOST: "127.0.0.1" }, logger: { info() {} } });
  const noRegionAddress = await noRegion.listen();
  try { assert.equal((await fetch(`http://127.0.0.1:${noRegionAddress.port}/health/autopingerupstream`)).status, 404); }
  finally { await noRegion.close(); }
});

test("authenticated server-health latency accepts only a bounded HTTPS response for the requested region", async () => {
  const authKey = "c".repeat(64);
  let requested;
  const healthy = await probeAutoPingerHealth("https://us-health.example/health/autopingerupstream", "us", {
    authKey,
    timeoutMs: 1_000,
    lookupAll: PUBLIC_DNS,
    requestImpl: (url, options, onResponse) => {
      requested = { url: url.href, options };
      return fakeRequest({ onEnd: () => {
        const response = new EventEmitter();
        response.statusCode = 200;
        response.headers = { "content-type": "application/json; charset=utf-8" };
        setImmediate(() => {
          onResponse(response);
          response.emit("data", Buffer.from(JSON.stringify({ ok: true, service: "nish-auto-pinger", region: "us" })));
          response.emit("end");
        });
      } });
    },
  });
  assert.equal(healthy.status, "healthy");
  assert.deepEqual(healthy, {
    status: "healthy",
    latencyMs: healthy.latencyMs,
    checkedAt: healthy.checkedAt,
    cpuPercent: null,
    memoryPercent: null,
    metricsAvailable: false,
  });
  assert.equal(Number.isFinite(healthy.latencyMs), true, "only bounded metrics and probe latency are returned");
  assert.equal(typeof healthy.latencyMs, "number");
  assert.ok(Number.isFinite(Date.parse(healthy.checkedAt)));
  assert.equal(requested.url, "https://us-health.example/health/autopingerupstream");
  assert.equal(requested.options.method, "GET");
  assert.equal(requested.options.headers.authorization, `Bearer ${authKey}`);

  const mismatched = await probeAutoPingerHealth("https://us-health.example/health/autopinger", "us", {
    authKey,
    lookupAll: PUBLIC_DNS,
    requestImpl: (_url, _options, onResponse) => fakeRequest({ onEnd: () => {
      const response = new EventEmitter();
      response.statusCode = 200;
      response.headers = { "content-type": "application/json" };
      setImmediate(() => { onResponse(response); response.emit("data", Buffer.from('{"ok":true,"service":"nish-auto-pinger","region":"us-2"}')); response.emit("end"); });
    } }),
  });
  assert.deepEqual(mismatched, { status: "unavailable", latencyMs: null, checkedAt: mismatched.checkedAt });
  assert.equal(Number.isFinite(Date.parse(mismatched.checkedAt)), true);

  let probes = 0;
  for (const url of ["http://health.example/health/autopinger", "https://health.example/health/autopinger?token=secret", "https://health.example/health"]) {
    const result = await probeAutoPingerHealth(url, "us", { authKey, requestImpl: () => { probes++; throw new Error("unexpected request"); } });
    assert.equal(result.status, "unavailable");
    assert.equal(result.latencyMs, null);
  }
  const missingKey = await probeAutoPingerHealth("https://health.example/health/autopinger", "us", {
    requestImpl: () => { probes++; throw new Error("missing key must fail closed before network I/O"); },
  });
  assert.equal(missingKey.status, "unavailable");
  assert.equal(probes, 0);
});

test("health probe diagnostics report HTTP status and response shape without logging response values", async () => {
  const authKey = "e".repeat(64);
  const responseBody = JSON.stringify({
    ok: false,
    error: "private response message",
    service: "private-service-name",
    region: "private-region-value",
    privateField: "private body value",
  });
  const diagnostics = [];
  const result = await probeAutoPingerHealth("https://health.example/health/autopinger", "us", {
    authKey,
    lookupAll: PUBLIC_DNS,
    onDiagnostic: diagnostic => diagnostics.push(diagnostic),
    requestImpl: (_url, _options, onResponse) => fakeRequest({ onEnd: () => {
      const response = new EventEmitter();
      response.statusCode = 404;
      response.headers = { "content-type": "application/json; charset=utf-8" };
      setImmediate(() => {
        onResponse(response);
        response.emit("data", Buffer.from(responseBody));
        response.emit("end");
      });
    } }),
  });
  assert.equal(result.status, "unavailable");
  assert.deepEqual(diagnostics, [{
    httpStatus: 404,
    contentType: "application/json",
    bodyBytes: Buffer.byteLength(responseBody),
    bodyShape: {
      type: "object",
      fields: { ok: "boolean", service: "string", region: "string", error: "string" },
      fieldCount: 5,
      unknownFieldCount: 1,
    },
    identity: { okIsTrue: false, serviceMatches: false, regionMatches: false },
    accepted: false,
    failure: "http_status",
  }]);
  assert.doesNotMatch(JSON.stringify(diagnostics), /private response message|private-service-name|private-region-value|private body value/);
  assert.doesNotMatch(JSON.stringify(result), /httpStatus|bodyShape|private/);

  const transportDiagnostics = [];
  await probeAutoPingerHealth("https://health.example/health/autopinger", "us", {
    authKey,
    lookupAll: PUBLIC_DNS,
    onDiagnostic: diagnostic => transportDiagnostics.push(diagnostic),
    requestImpl: () => { throw new Error("sensitive transport error detail"); },
  });
  assert.deepEqual(transportDiagnostics, [{
    httpStatus: null,
    contentType: "missing",
    bodyBytes: 0,
    bodyShape: { type: "no_response" },
    identity: { okIsTrue: false, serviceMatches: false, regionMatches: false },
    accepted: false,
    failure: "request_error",
  }]);
  assert.doesNotMatch(JSON.stringify(transportDiagnostics), /sensitive transport error detail/);
});

test("authenticated health probes accept region-prefixed routes only for the matching worker identity", async () => {
  const authKey = "d".repeat(64);
  let requested;
  const result = await probeAutoPingerHealth("https://shared.example/us-2/health/autopinger", "us-2", {
    authKey,
    lookupAll: PUBLIC_DNS,
    requestImpl: (url, options, onResponse) => fakeRequest({ onEnd: () => {
      requested = { url: url.href, authorization: options.headers.authorization };
      const response = new EventEmitter();
      response.statusCode = 200;
      response.headers = { "content-type": "application/json" };
      setImmediate(() => { onResponse(response); response.emit("data", Buffer.from('{"ok":true,"service":"nish-auto-pinger","region":"us-2"}')); response.emit("end"); });
    } }),
  });
  assert.equal(result.status, "healthy");
  assert.deepEqual(requested, {
    url: "https://shared.example/us-2/health/autopinger",
    authorization: `Bearer ${authKey}`,
  });
  const mismatchedPath = await probeAutoPingerHealth("https://shared.example/us/health/autopinger", "us-2", {
    authKey,
    requestImpl: () => { throw new Error("mismatched route must not be requested"); },
  });
  assert.equal(mismatchedPath.status, "unavailable");
});

test("shared health probe extracts each region's own process metrics from the combined response", async () => {
  const authKey = "f".repeat(64);
  const regions = ["us", "us-2", "us-3"];
  const workers = Object.fromEntries(regions.map((region, index) => [region, {
    ok: true,
    service: "nish-auto-pinger",
    region,
    status: "healthy",
    cpuPercent: 12.5 + index,
    memoryPercent: 30 + index,
    checkedAt: "2026-12-12T00:00:00.000Z",
  }]));
  const body = JSON.stringify({ ok: true, service: "nish-auto-pinger", workers });
  assert.ok(Buffer.byteLength(body) > 512, "the three-worker payload exercises the larger bounded health response limit");

  for (const [index, region] of regions.entries()) {
    let requested;
    const result = await probeAutoPingerHealth("https://auto-ping-and-telegrame.onrender.com/health/autopinger", region, {
      authKey,
      lookupAll: PUBLIC_DNS,
      requestImpl: (url, options, onResponse) => fakeRequest({ onEnd: () => {
        requested = { url: url.href, authorization: options.headers.authorization };
        const response = new EventEmitter();
        response.statusCode = 200;
        response.headers = { "content-type": "application/json; charset=utf-8" };
        setImmediate(() => {
          onResponse(response);
          response.emit("data", Buffer.from(body));
          response.emit("end");
        });
      } }),
    });
    assert.equal(result.status, "healthy");
    assert.equal(result.cpuPercent, 12.5 + index);
    assert.equal(result.memoryPercent, 30 + index);
    assert.equal(result.metricsAvailable, true);
    assert.equal(result.checkedAt, "2026-12-12T00:00:00.000Z");
    assert.deepEqual(requested, {
      url: "https://auto-ping-and-telegrame.onrender.com/health/autopinger",
      authorization: `Bearer ${authKey}`,
    });
  }

  const unavailableWorkers = {
    ...workers,
    "us-2": { ...workers["us-2"], ok: false, status: "unavailable", cpuPercent: null, memoryPercent: null },
  };
  const diagnostics = [];
  const unavailable = await probeAutoPingerHealth("https://auto-ping-and-telegrame.onrender.com/health/autopinger", "us-2", {
    authKey,
    lookupAll: PUBLIC_DNS,
    onDiagnostic: diagnostic => diagnostics.push(diagnostic),
    requestImpl: (_url, _options, onResponse) => fakeRequest({ onEnd: () => {
      const response = new EventEmitter();
      response.statusCode = 200;
      response.headers = { "content-type": "application/json" };
      setImmediate(() => {
        onResponse(response);
        response.emit("data", Buffer.from(JSON.stringify({ ok: true, service: "nish-auto-pinger", workers: unavailableWorkers })));
        response.emit("end");
      });
    } }),
  });
  assert.deepEqual(unavailable, { status: "unavailable", latencyMs: null, checkedAt: unavailable.checkedAt });
  assert.equal(diagnostics[0].identity.regionMatches, true);
  assert.equal(diagnostics[0].failure, "worker_unavailable", "a failed slot does not borrow another worker's healthy values");
});

test("resource metrics probe uses a region-matched HTTPS path and a private bearer header", async () => {
  const token = "b".repeat(64);
  let requested;
  const metrics = await probeAutoPingerMetrics("https://shared.example/us-2/health/autopingerupstream", token, "us-2", {
    lookupAll: PUBLIC_DNS,
    requestImpl: (url, options, onResponse) => {
      requested = { url: url.href, authorization: options.headers.authorization };
      return fakeRequest({ onEnd: () => {
        const response = new EventEmitter();
        response.statusCode = 200;
        response.headers = { "content-type": "application/json; charset=utf-8" };
        setImmediate(() => {
          onResponse(response);
          response.emit("data", Buffer.from('{"ok":true,"service":"nish-auto-pinger","region":"us-2","cpuPercent":28.4,"memoryPercent":61.9}'));
          response.emit("end");
        });
      } });
    },
  });
  assert.deepEqual(metrics, { ok: true, cpuPercent: 28.4, memoryPercent: 61.9 });
  assert.deepEqual(requested, {
    url: "https://shared.example/us-2/health/autopinger/metrics",
    authorization: `Bearer ${token}`,
  });

  let calls = 0;
  const invalid = await probeAutoPingerMetrics("http://shared.example/us-2/health/autopinger", token, "us-2", {
    requestImpl: () => { calls++; throw new Error("must not request an invalid URL"); },
  });
  assert.deepEqual(invalid, { ok: false, cpuPercent: null, memoryPercent: null });
  assert.equal(calls, 0);
});

test("cgroup resource sampler returns bounded RAM and interval CPU percentages without host-wide guesses", async () => {
  let now = 1_000;
  let cpuUsage = 1_000_000;
  let memoryUsage = 536_870_912;
  const files = {
    "/sys/fs/cgroup/cpu.max": "50000 100000",
    "/sys/fs/cgroup/memory.max": "1073741824",
  };
  const sampler = createAutoPingerResourceSampler({
    readFileImpl: async path => {
      if (path === "/sys/fs/cgroup/cpu.stat") return `usage_usec ${cpuUsage}`;
      if (path === "/sys/fs/cgroup/memory.current") return String(memoryUsage);
      if (Object.hasOwn(files, path)) return files[path];
      throw Object.assign(new Error("missing cgroup file"), { code: "ENOENT" });
    },
    clock: () => now,
    parallelismImpl: () => 4,
  });
  assert.deepEqual(await sampler(), { cpuPercent: null, memoryPercent: 50 });
  now += 1_000;
  cpuUsage += 250_000;
  memoryUsage = 805_306_368;
  assert.deepEqual(await sampler(), { cpuPercent: 50, memoryPercent: 75 });
});

test("single-service worker samplers measure distinct per-process CPU/RAM shares of shared limits", async () => {
  let now = 1_000;
  const processes = [
    { cpu: 1_000_000, rss: 268_435_456 },
    { cpu: 500_000, rss: 134_217_728 },
  ].map(state => ({
    cpuUsage: () => ({ user: state.cpu, system: 0 }),
    memoryUsage: () => ({ rss: state.rss }),
    state,
  }));
  const readFileImpl = async path => {
    if (path === "/sys/fs/cgroup/cpu.max") return "50000 100000";
    if (path === "/sys/fs/cgroup/cpu.stat") return "usage_usec 1000000";
    if (path === "/sys/fs/cgroup/memory.current") return "805306368";
    if (path === "/sys/fs/cgroup/memory.max") return "1073741824";
    throw Object.assign(new Error("missing cgroup file"), { code: "ENOENT" });
  };
  const samplers = processes.map(processImpl => createAutoPingerProcessResourceSampler({
    processImpl,
    readFileImpl,
    clock: () => now,
    parallelismImpl: () => 4,
  }));
  assert.deepEqual(await samplers[0](), { cpuPercent: null, memoryPercent: 25 });
  assert.deepEqual(await samplers[1](), { cpuPercent: null, memoryPercent: 12.5 });
  now += 1_000;
  processes[0].state.cpu += 250_000;
  processes[0].state.rss = 536_870_912;
  processes[1].state.cpu += 500_000;
  processes[1].state.rss = 268_435_456;
  assert.deepEqual(await samplers[0](), { cpuPercent: 50, memoryPercent: 50 });
  assert.deepEqual(await samplers[1](), { cpuPercent: 100, memoryPercent: 25 });
});

test("ICMP targets are bare public hosts, resolve safely, and never accept private or URL-form targets", async () => {
  assert.equal(parsePublicIcmpHost("status.example.com"), "status.example.com");
  assert.equal(parsePublicIcmpHost("8.8.8.8"), "8.8.8.8");
  assert.equal(parsePublicIcmpHost("[2001:4860:4860::8888]"), "2001:4860:4860::8888");
  for (const target of ["http://example.com", "example.com:443", "example.com/health", "localhost", "127.0.0.1", "[::1]"]) {
    assert.throws(() => parsePublicIcmpHost(target), AutoPingerTargetError, target);
  }
  assert.equal(await validateIcmpTarget("status.example.com", { lookupAll: PUBLIC_DNS }), "status.example.com");
  await assert.rejects(() => validateIcmpTarget("status.example.com", {
    lookupAll: async () => [{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.5", family: 4 }],
  }), error => error.code === "AUTOPINGER_TARGET_BLOCKED");
});

test("GET keyword checks find case-insensitive text across chunks and bound response inspection", async () => {
  async function check({ keyword = "READY", statusCode = 200, chunks = ["service is rea", "dy"], headers = { "content-encoding": "identity" } } = {}) {
    return pingTarget({ monitorType: "keyword", targetUrl: "https://status.example/health", method: "GET", keyword }, {
      timeoutMs: 1_000,
      lookupAll: PUBLIC_DNS,
      requestImpl: (_url, _options, onResponse) => fakeRequest({ onEnd: () => {
        const response = new EventEmitter();
        response.statusCode = statusCode;
        response.headers = headers;
        response.destroy = () => {};
        setImmediate(() => {
          onResponse(response);
          for (const chunk of chunks) response.emit("data", Buffer.from(chunk));
          response.emit("end");
        });
      } }),
    });
  }

  assert.equal((await check()).result, "keyword_match");
  assert.equal((await check({ keyword: "MISSING", chunks: ["service healthy"] })).result, "keyword_missing");
  assert.equal((await check({ statusCode: 503, chunks: ["READY"] })).result, "http_error");
  assert.equal((await check({ headers: { "content-encoding": "gzip" }, chunks: ["READY"] })).result, "keyword_unverified");
  assert.equal((await check({ keyword: "MISSING", chunks: ["x".repeat(64 * 1024)] })).result, "keyword_missing");
  assert.equal((await check({ keyword: "MISSING", chunks: ["x".repeat(64 * 1024 + 1)] })).result, "keyword_unverified");
  assert.equal((await pingTarget({ monitorType: "keyword", targetUrl: "https://status.example/health", method: "HEAD", keyword: "READY" }, { lookupAll: PUBLIC_DNS })).result, "request_error");
});

test("ICMP scheduler passes only a resolved numeric public address to the native ping command", async () => {
  let spawned;
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => true;
  const resultPromise = pingIcmpTarget({ monitorType: "icmp", targetUrl: "status.example.com" }, {
    timeoutMs: 2_000,
    lookupAll: PUBLIC_DNS,
    spawnImpl: (command, args, options) => {
      spawned = { command, args, options };
      queueMicrotask(() => {
        child.stdout.emit("data", Buffer.from("64 bytes from 8.8.8.8: icmp_seq=1 ttl=117 time=12.7 ms"));
        child.emit("close", 0, null);
      });
      return child;
    },
  });
  const result = await resultPromise;
  assert.equal(spawned.command, "/usr/bin/ping", "Linux invokes the installed executable directly rather than relying on Suga's PATH");
  assert.equal(spawned.options.shell, false);
  assert.ok(spawned.args.includes("8.8.8.8"));
  assert.ok(!spawned.args.includes("status.example.com"));
  assert.equal(result.result, "icmp_response");
  assert.equal(result.latencyMs, 13);
  assert.equal(result.statusCode, null);

  const unavailable = await pingIcmpTarget({ targetUrl: "8.8.8.8" }, {
    lookupAll: PUBLIC_DNS,
    spawnImpl: () => {
      const missing = new EventEmitter();
      missing.kill = () => true;
      queueMicrotask(() => missing.emit("error", Object.assign(new Error("not installed"), { code: "ENOENT" })));
      return missing;
    },
  });
  assert.equal(unavailable.result, "icmp_unavailable");
});

test("Suga polls only the shared Aiven database and respects bounded buffers and ping concurrency", async () => {
  const database = {
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  };
  const monitorIds = ["33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];
  const schemaTargets = [];
  const claimedRegions = [];
  const records = [];
  const logs = [];
  const store = {
    discoverDatabase: () => database,
    ensureDatabaseSchema: async target => { schemaTargets.push(target.key); },
    claimDueMonitors: async (target, limit, options) => {
      assert.equal(target.key, "AIVEN_DATABASE_URL");
      assert.equal(limit, 2);
      claimedRegions.push(options.regions);
      return [
        { id: monitorIds[0], targetUrl: "https://one.example/health", method: "GET" },
        { id: monitorIds[1], targetUrl: "https://two.example/health", method: "HEAD" },
        { id: "55555555-5555-4555-8555-555555555555", targetUrl: "https://extra.example/health", method: "GET" },
      ];
    },
    recordPingResult: async (target, id, result) => { records.push({ key: target.key, id, result }); return true; },
  };
  let active = 0;
  let maxActive = 0;
  const scheduler = createTestScheduler({
    env: { AUTO_PINGER_REGION: "us", AUTO_PINGER_MAX_BUFFERED_MONITORS: "2", AUTO_PINGER_MAX_CONCURRENT_PINGS: "2", AUTO_PINGER_REQUEST_TIMEOUT_MS: "500" },
    store,
    logger: { warn: (...args) => logs.push(args), info: (...args) => logs.push(args) },
    ping: async monitor => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 12));
      active--;
      return { result: "http_response", statusCode: 204, latencyMs: 3, checkedAt: new Date().toISOString() };
    },
  });
  const result = await scheduler.tick();
  assert.equal(result.claimed, 2);
  assert.equal(result.completed, 2);
  assert.equal(result.scannedDatabases, 1);
  assert.deepEqual(schemaTargets, ["AIVEN_DATABASE_URL"]);
  assert.deepEqual(claimedRegions, [["us"]], "a worker claims only its assigned US instance queue lane");
  assert.ok(maxActive <= 2);
  assert.equal(records.length, 2);
  assert.ok(records.every(item => item.key === "AIVEN_DATABASE_URL" && item.result.statusCode === 204));
  assert.doesNotMatch(JSON.stringify(logs), /account-db|secret|one\.example|two\.example/);
  assert.doesNotMatch(JSON.stringify(records), /targetUrl|one\.example/);
});

test("the scheduler routes persisted keyword and ICMP monitor settings to the proper check modes", async () => {
  const seen = [];
  const saved = [];
  const scheduler = createTestScheduler({
    env: { AUTO_PINGER_REGION: "us" },
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async () => [
        { id: "11111111-1111-4111-8111-111111111111", targetUrl: "https://status.example/health", monitorType: "keyword", keyword: "READY", method: "GET" },
        { id: "22222222-2222-4222-8222-222222222222", targetUrl: "8.8.8.8", monitorType: "icmp", keyword: null, method: "GET" },
      ],
      recordPingResult: async (_database, id, result) => { saved.push({ id, result }); return true; },
    },
    logger: { info() {}, warn() {} },
    ping: async monitor => {
      seen.push(monitor);
      return { result: monitor.monitorType === "keyword" ? "keyword_match" : "icmp_response", statusCode: null, latencyMs: 12, checkedAt: "2026-12-12T00:00:00.000Z" };
    },
  });
  const result = await scheduler.tick();
  assert.equal(result.claimed, 2);
  assert.equal(result.completed, 2);
  assert.deepEqual(seen.map(({ monitorType, keyword, method, targetUrl }) => ({ monitorType, keyword, method, targetUrl })), [
    { monitorType: "keyword", keyword: "READY", method: "GET", targetUrl: "https://status.example/health" },
    { monitorType: "icmp", keyword: null, method: "GET", targetUrl: "8.8.8.8" },
  ]);
  assert.deepEqual(saved.map(item => item.result.result), ["keyword_match", "icmp_response"]);
});

test("a Suga worker claims and dispatches only its assigned US queue lane", async () => {
  const database = { key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" };
  const instanceIds = [
    ["us", "11111111-1111-4111-8111-111111111111"],
    ["us-2", "22222222-2222-4222-8222-222222222222"],
    ["us-3", "33333333-3333-4333-8333-333333333333"],
  ];
  const assignedRegion = "us-2";
  const claims = [];
  const dispatches = [];
  const scheduler = createTestScheduler({
    env: { AUTO_PINGER_REGION: assignedRegion, AUTO_PINGER_CLAIM_REGIONS: "us,us-2,us-3" },
    store: {
      discoverDatabase: () => database,
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async (_database, limit, options) => {
        claims.push({ limit, regions: options.regions });
        return instanceIds.filter(([serverRegion]) => options.regions.includes(serverRegion))
          .map(([serverRegion, id]) => ({ id, targetUrl: `https://${serverRegion}.example/health`, method: "GET", serverRegion }));
      },
      recordPingResult: async () => true,
    },
    logger: { info() {}, warn() {} },
    ping: async (monitor, options) => {
      dispatches.push({
        monitorRegion: monitor.serverRegion,
        optionRegion: options.region,
        optionKeys: Object.keys(options).sort(),
      });
      return { result: "http_response", statusCode: 200, latencyMs: 35, checkedAt: "2026-12-12T00:00:00.000Z" };
    },
  });

  assert.deepEqual(scheduler.config.claimRegions, [assignedRegion], "legacy multi-lane settings cannot change a worker's identity");
  assert.equal(scheduler.config.maxConcurrentPings, 2, "ping concurrency remains bounded per instance");
  assert.equal(scheduler.config.maxBufferedMonitors, 25, "the monitor buffer remains bounded per instance");
  assert.deepEqual(await scheduler.tick(), { skipped: false, scannedDatabases: 1, claimed: 1, completed: 1 });
  assert.deepEqual(claims, [{ limit: 25, regions: [assignedRegion] }]);
  assert.deepEqual(dispatches, [{
    monitorRegion: assignedRegion,
    optionRegion: assignedRegion,
    optionKeys: ["clock", "region", "timeoutMs"],
  }]);
});

test("US Suga normalizes unsupported stored lanes to its assigned instance", async () => {
  const monitors = [
    { id: "11111111-1111-4111-8111-111111111111", targetUrl: "https://two.example/health", serverRegion: "us-2" },
    { id: "22222222-2222-4222-8222-222222222222", targetUrl: "https://legacy.example/health", serverRegion: "legacy" },
  ];
  const claims = [];
  const dispatches = [];
  const scheduler = createTestScheduler({
    env: { AUTO_PINGER_REGION: "us-2" },
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async (_database, _limit, options) => { claims.push(options.regions); return monitors; },
      recordPingResult: async () => true,
    },
    logger: { info() {}, warn() {} },
    ping: async (monitor, options) => {
      dispatches.push({ targetUrl: monitor.targetUrl, savedRegion: monitor.serverRegion, region: options.region });
      return { result: "http_response", statusCode: 200, latencyMs: 20 };
    },
  });
  assert.equal((await scheduler.tick()).completed, 2);
  assert.deepEqual(claims, [["us-2"]]);
  assert.deepEqual(dispatches, [
    { targetUrl: "https://two.example/health", savedRegion: "us-2", region: "us-2" },
    { targetUrl: "https://legacy.example/health", savedRegion: "us-2", region: "us-2" },
  ]);
});

test("US scheduler diagnostics do not expose targets or database connection details", async () => {
  const logs = [];
  const scheduler = createTestScheduler({
    env: { AUTO_PINGER_REGION: "us-3" },
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async () => [{ id: "11111111-1111-4111-8111-111111111111", targetUrl: "https://three.example/health", method: "GET", serverRegion: "us-3" }],
      recordPingResult: async () => true,
    },
    logger: { info: (...args) => logs.push(args), warn: (...args) => logs.push(args) },
    ping: async () => ({ result: "http_response", statusCode: 204, latencyMs: 12, checkedAt: "2026-12-12T00:00:00.000Z" }),
  });

  assert.deepEqual(await scheduler.tick(), { skipped: false, scannedDatabases: 1, claimed: 1, completed: 1 });
  assert.doesNotMatch(JSON.stringify(logs), /three\.example|account-db|secret/i);
});

test("Suga rejects unsupported worker locations and keeps the scheduler on its US lane", async () => {
  let claimedRegions;
  let pingOptions;
  const scheduler = createTestScheduler({
    env: { AUTO_PINGER_REGION: "legacy" },
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async (_database, _limit, options) => {
        claimedRegions = options.regions;
        return [{ id: "11111111-1111-4111-8111-111111111111", targetUrl: "https://one.example/health", serverRegion: "legacy" }];
      },
      recordPingResult: async () => true,
    },
    logger: { info() {}, warn() {} },
    ping: async (_monitor, options) => {
      pingOptions = options;
      return { result: "http_response", statusCode: 200, latencyMs: 50 };
    },
  });

  const result = await scheduler.tick();
  assert.equal(result.completed, 1);
  assert.deepEqual(claimedRegions, ["us"], "unsupported worker identities fall back to the sole US default");
  assert.equal(pingOptions.region, "us");
  assert.deepEqual(Object.keys(pingOptions).sort(), ["clock", "region", "timeoutMs"]);
});

test("Suga does not report a claimed ping as completed when its result row was not updated", async () => {
  const logs = [];
  const scheduler = createTestScheduler({
    env: { AUTO_PINGER_REGION: "us" },
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async () => [{ id: "11111111-1111-4111-8111-111111111111", targetUrl: "https://one.example/health", method: "GET" }],
      recordPingResult: async () => false,
    },
    logger: { info() {}, warn: (...args) => logs.push(args) },
    ping: async () => ({ result: "http_response", statusCode: 204, latencyMs: 9, checkedAt: "2026-06-01T00:00:00.000Z" }),
  });

  assert.deepEqual(await scheduler.tick(), { skipped: false, scannedDatabases: 1, claimed: 1, completed: 0 });
  assert.deepEqual(logs.map(logFields), [{ event: "ping-result-save-failed" }]);
  assert.ok(logs.every(args => args.length === 1 && /^\[us-auto-pinger\] \{/.test(args[0])));
  assert.doesNotMatch(JSON.stringify(logs), /account-db|secret|one\.example/);
});

test("Suga will not treat legacy Neon shard bindings as a runtime storage fallback", async () => {
  let databaseQueries = 0;
  const store = createAutoPingerStore({
    poolFactory: () => {
      databaseQueries++;
      throw new Error("No database should be opened without AIVEN_DATABASE_URL.");
    },
    logger: { warn() {} },
  });
  const scheduler = createTestScheduler({
    env: { NEON_DATABASE_PINGER_1: "postgres://monitor:secret@pinger-one.neon.tech/pings?sslmode=require" },
    store,
    logger: { warn() {}, info() {} },
  });
  const result = await scheduler.tick();
  assert.deepEqual(result, { skipped: false, scannedDatabases: 0, claimed: 0, completed: 0 });
  assert.equal(databaseQueries, 0);
  await store.close();
});

test("Suga reports a missing Aiven URL once instead of repeating legacy shard warnings", async () => {
  const controller = new AbortController();
  const logs = [];
  const scheduler = createTestScheduler({
    env: {},
    store: { discoverDatabase: () => null },
    logger: {
      info: (...args) => logs.push(args),
      warn: (...args) => {
        logs.push(args);
        if (logFields(args).event === "database-not-configured") controller.abort();
      },
    },
  });
  const result = await scheduler.run({ signal: controller.signal });
  const warnings = logs.filter(args => logFields(args).event === "database-not-configured");
  assert.deepEqual(result, { stopped: true });
  assert.deepEqual(warnings.map(logFields), [{ event: "database-not-configured", requiredVariable: "AIVEN_DATABASE_URL" }]);
  assert.ok(logs.every(args => args.length === 1 && /^\[us-auto-pinger\] \{/.test(args[0])));
  assert.doesNotMatch(JSON.stringify(logs), /no-available-shards|NEON_DATABASE_PINGER/);
});

test("Suga confirms Aiven connectivity with safe logs and suppresses repeated connection warnings", async () => {
  const database = {
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  };
  const logs = [];
  let now = Date.UTC(2026, 11, 12, 12, 0, 0);
  let available = false;
  let claims = 0;
  const savedResults = [];
  const dueMonitor = {
    id: "11111111-1111-4111-8111-111111111111",
    targetUrl: "https://status.example/health",
    method: "GET",
    serverRegion: "us",
  };
  const scheduler = createTestScheduler({
    env: {},
    clock: () => now,
    random: () => 0,
    store: {
      discoverDatabase: () => database,
      ensureDatabaseSchema: async () => {
        if (!available) throw Object.assign(new Error("too many PostgreSQL connections"), { code: "53300" });
      },
      claimDueMonitors: async () => { claims++; return [dueMonitor]; },
      recordPingResult: async (_database, id) => { savedResults.push(id); return true; },
    },
    ping: async () => ({ result: "http_response", statusCode: 200, latencyMs: 12, checkedAt: new Date(now).toISOString() }),
    logger: {
      info: (...args) => logs.push(args),
      warn: (...args) => logs.push(args),
    },
  });

  await scheduler.tick();
  now += 10_000;
  const deferred = await scheduler.tick();
  assert.equal(deferred.databaseBackoff, true, "capacity failures defer another connection attempt during the cooldown");
  assert.equal(claims, 0);
  available = true;
  now += 5_000;
  await scheduler.tick();

  const failures = logs.filter(args => logFields(args).event === "database-scan-skipped");
  const connected = logs.filter(args => logFields(args).event === "database-connected");
  assert.equal(failures.length, 1);
  assert.deepEqual(logFields(failures[0]), {
    event: "database-scan-skipped",
    databaseKey: "AIVEN_DATABASE_URL",
    error: { name: "Error", code: "53300" },
  });
  const retries = logs.filter(args => logFields(args).event === "database-retry-scheduled");
  assert.deepEqual(retries.map(logFields), [{
    event: "database-retry-scheduled",
    databaseKey: "AIVEN_DATABASE_URL",
    error: { name: "Error", code: "53300" },
    backoffAttempt: 1,
    retryInMs: 15_000,
  }]);
  assert.deepEqual(connected.map(logFields), [{ event: "database-connected", databaseKey: "AIVEN_DATABASE_URL" }]);
  assert.ok(logs.every(args => args.length === 1 && /^\[us-auto-pinger\] \{/.test(args[0])));
  assert.equal(claims, 1);
  assert.deepEqual(savedResults, [dueMonitor.id], "due work remains claimable and its result is saved after database recovery");
  assert.doesNotMatch(JSON.stringify(logs), /secret|account-db\.aivencloud\.com|postgres:\/\//);
});

test("Auto Pinger backs off PostgreSQL capacity failures exponentially without reconnecting on every poll", async () => {
  const logs = [];
  const database = { key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" };
  let now = Date.UTC(2026, 11, 12, 12, 0, 0);
  let connectionAttempts = 0;
  const scheduler = createTestScheduler({
    env: {},
    clock: () => now,
    random: () => 1,
    store: {
      discoverDatabase: () => database,
      ensureDatabaseSchema: async () => {
        connectionAttempts++;
        throw Object.assign(new Error("remaining connection slots are reserved"), { code: "53300" });
      },
      claimDueMonitors: async () => { throw new Error("claim must not run after schema connection failure"); },
    },
    logger: { info: (...args) => logs.push(args), warn: (...args) => logs.push(args) },
  });

  const first = await scheduler.tick();
  assert.equal(first.scannedDatabases, 1);
  assert.equal(connectionAttempts, 1);
  now += 10_000;
  const deferred = await scheduler.tick();
  assert.deepEqual({ databaseBackoff: deferred.databaseBackoff, retryInMs: deferred.retryInMs }, {
    databaseBackoff: true,
    retryInMs: 8_000,
  });
  assert.equal(connectionAttempts, 1, "the normal 10-second polling tick does not make another connection during cooldown");

  now += 8_000;
  await scheduler.tick();
  now += 36_000;
  await scheduler.tick();
  now += 60_000;
  await scheduler.tick();
  assert.equal(connectionAttempts, 4);
  assert.deepEqual(logs.filter(args => logFields(args).event === "database-retry-scheduled").map(args => logFields(args).retryInMs), [
    18_000,
    36_000,
    60_000,
    60_000,
  ], "jitter is bounded and the cooldown never exceeds 60 seconds");
  assert.doesNotMatch(JSON.stringify(logs), /secret|postgres:/);
});

test("transient DNS errors with incomplete codes also enter the scheduler cooldown", async () => {
  const logs = [];
  const scheduler = createTestScheduler({
    env: {},
    clock: () => Date.UTC(2026, 11, 12, 12, 0, 0),
    random: () => 0,
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => { throw Object.assign(new Error("getaddrinfo EAI_AGAIN database.invalid"), { code: "unknown" }); },
    },
    logger: { info: (...args) => logs.push(args), warn: (...args) => logs.push(args) },
  });

  await scheduler.tick();
  const retry = logs.map(logFields).find(fields => fields.event === "database-retry-scheduled");
  assert.deepEqual(retry, {
    event: "database-retry-scheduled",
    databaseKey: "AIVEN_DATABASE_URL",
    error: { name: "Error", code: "unknown" },
    backoffAttempt: 1,
    retryInMs: 15_000,
  });
  assert.doesNotMatch(JSON.stringify(logs), /secret|postgres:/);
});

test("scheduler run loop wakes at a randomized retry deadline instead of the next poll boundary", async () => {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const waits = [];
  const controller = new AbortController();
  const database = { key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" };
  let now = Date.UTC(2026, 11, 12, 12, 0, 0);
  let schemaAttempts = 0;
  const scheduler = createTestScheduler({
    env: { AUTO_PINGER_POLL_INTERVAL_MS: "10000" },
    clock: () => now,
    random: () => 0,
    store: {
      discoverDatabase: () => database,
      ensureDatabaseSchema: async () => {
        schemaAttempts++;
        if (schemaAttempts === 1) throw Object.assign(new Error("too many PostgreSQL connections"), { code: "53300" });
      },
      claimDueMonitors: async () => {
        controller.abort();
        return [];
      },
    },
    logger: { info() {}, warn() {} },
  });

  globalThis.setTimeout = (callback, milliseconds) => {
    waits.push(milliseconds);
    now += milliseconds;
    queueMicrotask(callback);
    return { unref() {} };
  };
  globalThis.clearTimeout = () => {};
  try {
    assert.deepEqual(await scheduler.run({ signal: controller.signal }), { stopped: true });
    assert.equal(schemaAttempts, 2);
    assert.deepEqual(waits, [10_000, 5_000], "the second connection is attempted at 15 seconds, not rounded up to 20 seconds");
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});

test("PostgreSQL connection exhaustion is not storage-full and failed claim clients are discarded before recovery", async () => {
  const databaseUrl = "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require";
  const database = { key: "AIVEN_DATABASE_URL", connectionString: databaseUrl };
  const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  for (const [sqlState, expectedCode] of [
    ["53300", "AUTOPINGER_WRITE_UNAVAILABLE"],
    ["53100", "AUTOPINGER_STORAGE_FULL"],
    ["53200", "AUTOPINGER_WRITE_UNAVAILABLE"],
    ["53400", "AUTOPINGER_WRITE_UNAVAILABLE"],
    ["54000", "AUTOPINGER_WRITE_UNAVAILABLE"],
  ]) {
    const poolFactory = () => ({
      on() {},
      async query(sqlValue) {
        if (String(sqlValue).startsWith("WITH owned AS")) {
          throw Object.assign(new Error("temporary database resource failure"), { code: sqlState });
        }
        return { rows: [] };
      },
      async connect() {
        return { query: (...args) => this.query(...args), release() {} };
      },
      async end() {},
    });
    const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
    await assert.rejects(() => store.createMonitor(owner, {
      targetUrl: "https://status.example/health",
      method: "GET",
      intervalSeconds: 60,
    }, { AIVEN_DATABASE_URL: databaseUrl }), error => error.code === expectedCode, sqlState);
    await store.close();
  }

  let connectAttempts = 0;
  let claimAttempts = 0;
  const releasedCodes = [];
  const poolFactory = () => ({
    on() {},
    async query() { return { rows: [] }; },
    async connect() {
      connectAttempts++;
      return {
        async query(sqlValue) {
          const sql = String(sqlValue);
          if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)
            || sql.startsWith("SELECT pg_advisory_xact_lock")
            || /^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql)
            || sql.startsWith("WITH migration AS")) return { rows: [] };
          if (sql.startsWith("SELECT id,user_id,target_url,method,monitor_type,keyword,interval_seconds,ping_region,enabled")) {
            if (claimAttempts++ === 0) throw Object.assign(new Error("too many connections"), { code: "53300" });
            return { rows: [] };
          }
          throw new Error(`Unexpected query: ${sql}`);
        },
        release(error) { releasedCodes.push(error?.code || null); },
      };
    },
    async end() {},
  });
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  await assert.rejects(() => store.claimDueMonitors(database, 5, { regions: ["us", "us-2", "us-3"] }), error => error.code === "53300");
  assert.deepEqual(await store.claimDueMonitors(database, 5, { regions: ["us", "us-2", "us-3"] }), []);
  assert.deepEqual(releasedCodes, [null, "53300", null], "schema bootstrap releases cleanly and a failed claim connection is destroyed before retry");
  assert.equal(connectAttempts, 3, "one schema connection plus two bounded claim connections are used");
  await store.close();
});

test("Suga does not make an immediate second worker connection attempt after PostgreSQL reports full capacity", async () => {
  const database = {
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  };
  let poolCreations = 0;
  let connectAttempts = 0;
  let endedPools = 0;
  const poolFactory = () => {
    poolCreations++;
    return {
      on() {},
      async connect() {
        connectAttempts++;
        throw Object.assign(new Error("too many PostgreSQL connections"), { code: "53300" });
      },
      async end() { endedPools++; },
    };
  };
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });

  await assert.rejects(() => store.ensureDatabaseSchema(database, true), error => error.code === "53300");
  assert.equal(connectAttempts, 1, "the scheduler owns the longer cooldown for a worker capacity rejection");
  assert.equal(poolCreations, 1, "a refused server connection does not churn a valid empty pool");
  assert.equal(endedPools, 0);
  await store.close();
  assert.equal(endedPools, 1);
});

test("Suga replaces a pool after a transient DNS failure and retries schema setup once", async () => {
  const database = {
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  };
  let poolCreations = 0;
  let connectAttempts = 0;
  let endedPools = 0;
  const poolFactory = () => {
    const generation = ++poolCreations;
    return {
      on() {},
      async query() { return { rows: [] }; },
      async connect() {
        connectAttempts++;
        if (generation === 1) throw Object.assign(new Error("temporary DNS lookup failure"), { code: "ENOTFOUND" });
        return { async query() { return { rows: [] }; }, release() {} };
      },
      async end() { endedPools++; },
    };
  };
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  await store.ensureDatabaseSchema(database, true);
  assert.equal(poolCreations, 2);
  assert.equal(connectAttempts, 2);
  assert.equal(endedPools, 1, "the unusable pool is ended before a fresh connection is opened");
  await store.close();
  assert.equal(endedPools, 2, "the replacement process-scoped pool closes with the worker store");
});

test("Suga claims only the three supported US instance lanes and filters legacy locations", async () => {
  const statements = [];
  const poolOptionsSeen = [];
  const poolFactory = options => {
    poolOptionsSeen.push(options);
    return {
      on() {},
      async query(sql) { statements.push(String(sql)); return { rows: [] }; },
      async connect() {
        return {
          async query(sqlValue, params = []) {
            const sql = String(sqlValue);
            statements.push({ sql, params: [...params] });
            if (sql.includes("SELECT id,user_id,target_url,method,monitor_type,keyword,interval_seconds,ping_region,enabled")) return { rows: [] };
            return { rows: [] };
          },
          release() {},
        };
      },
      async end() {},
    };
  };
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  const database = {
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  };
  const now = Date.UTC(2026, 0, 1);
  await store.claimDueMonitors(database, 7, { regions: ["us", "us-2", "us-3", "legacy", "unknown"], now });
  await store.claimDueMonitors(database, 7, { regions: ["us-2"], now });
  const claims = statements.filter(item => typeof item === "object" && item.sql.includes("SELECT id,user_id,target_url,method,monitor_type,keyword,interval_seconds,ping_region,enabled"));
  assert.equal(claims.length, 2);
  assert.match(claims[0].sql.replace(/\s+/g, " "), /WHERE ping_region=ANY\(\$1::text\[\]\) AND enabled IS TRUE AND next_ping_at IS NOT NULL AND next_ping_at <= \$2/);
  assert.deepEqual(claims[0].params, [["us", "us-2", "us-3"], new Date(now), 7]);
  assert.match(claims[1].sql.replace(/\s+/g, " "), /WHERE ping_region=\$1 AND enabled IS TRUE AND next_ping_at IS NOT NULL AND next_ping_at <= \$2/);
  assert.deepEqual(claims[1].params, ["us-2", new Date(now), 7]);
  assert.equal(poolOptionsSeen[0].max, 1);
  assert.equal(poolOptionsSeen[0].idleTimeoutMillis, 30_000);
  assert.equal(poolOptionsSeen[0].maxLifetimeSeconds, 5 * 60 * 60);
  assert.equal(poolOptionsSeen[0].options, "-c idle_session_timeout=60s");
  assert.ok(statements.some(item => typeof item === "object" && item.sql.includes("ADD COLUMN IF NOT EXISTS ping_region")));
  await store.close();
});

test("worker pings only enabled rows that are due in the same table and saves each latest result", async () => {
  const nowMs = Date.UTC(2026, 5, 1, 0, 0, 0);
  const databaseUrl = "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require";
  const idOne = "11111111-1111-4111-8111-111111111111";
  const idTwo = "22222222-2222-4222-8222-222222222222";
  const idFuture = "33333333-3333-4333-8333-333333333333";
  const idOtherRegion = "44444444-4444-4444-8444-444444444444";
  const idDisabled = "55555555-5555-4555-8555-555555555555";
  const row = (id, targetUrl, nextPingAt, { region = "us", enabled = true, interval = 60 } = {}) => ({
    id,
    user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    target_url: targetUrl,
    method: id === idTwo ? "HEAD" : "GET",
    monitor_type: "http",
    keyword: null,
    interval_seconds: interval,
    ping_region: region,
    enabled,
    next_ping_at: new Date(nextPingAt),
    last_result: null,
    last_status_code: null,
    last_latency_ms: null,
    last_checked_at: null,
  });
  const rows = new Map([
    [idOne, row(idOne, "https://one.example/health", nowMs - 10_000)],
    [idTwo, row(idTwo, "https://two.example/health", nowMs - 5_000, { interval: 120 })],
    [idFuture, row(idFuture, "https://future.example/health", nowMs + 30_000)],
    [idOtherRegion, row(idOtherRegion, "https://legacy.example/health", nowMs - 20_000, { region: "obsolete" })],
    [idDisabled, row(idDisabled, "https://disabled.example/health", nowMs - 15_000, { enabled: false })],
  ]);
  const poolFactory = () => ({
    on() {},
    async query(sqlValue, params = []) {
      const sql = String(sqlValue).replace(/\s+/g, " ").trim();
      if (sql.startsWith(`UPDATE public.${AUTO_PINGER_DATA_TABLE} SET last_result=`)) {
        const [id, result, statusCode, latencyMs, checkedAt] = params;
        const stored = rows.get(id);
        if (!stored) return { rows: [] };
        Object.assign(stored, {
          last_result: result,
          last_status_code: statusCode,
          last_latency_ms: latencyMs,
          last_checked_at: checkedAt,
        });
        return { rows: [{ id }] };
      }
      throw new Error(`Unexpected result query: ${sql}`);
    },
    async connect() {
      return {
        async query(sqlValue, params = []) {
          const sql = String(sqlValue).replace(/\s+/g, " ").trim();
          if (["BEGIN", "BEGIN ISOLATION LEVEL READ COMMITTED", "COMMIT", "ROLLBACK"].includes(sql)
            || sql.startsWith("SELECT pg_advisory_xact_lock")
            || /^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql)) return { rows: [] };
          if (sql.startsWith("WITH migration AS")) {
            for (const item of rows.values()) {
              if (!["us", "us-2", "us-3"].includes(item.ping_region)) item.ping_region = "us";
            }
            return { rows: [] };
          }
          if (sql.startsWith("SELECT id,user_id,target_url,method,monitor_type,keyword,interval_seconds,ping_region,enabled")) {
            const [regions, dueAt, limit] = params;
            const dueTime = new Date(dueAt).getTime();
            const claimed = [...rows.values()]
              .filter(item => regions.includes(item.ping_region) && item.enabled && item.next_ping_at && item.next_ping_at.getTime() <= dueTime)
              .sort((left, right) => left.next_ping_at - right.next_ping_at || left.id.localeCompare(right.id))
              .slice(0, limit)
              .map(({ id, user_id, target_url, method, monitor_type, keyword, interval_seconds, ping_region, enabled }) => ({ id, user_id, target_url, method, monitor_type, keyword, interval_seconds, ping_region, enabled }));
            return { rows: claimed };
          }
          if (sql.startsWith(`UPDATE public.${AUTO_PINGER_DATA_TABLE} SET next_ping_at=$2`)) {
            const [id, nextPingAt] = params;
            const stored = rows.get(id);
            if (stored) stored.next_ping_at = nextPingAt;
            return { rows: [] };
          }
          throw new Error(`Unexpected claim query: ${sql}`);
        },
        release() {},
      };
    },
    async end() {},
  });
  const store = createAutoPingerStore({ poolFactory, logger: { warn() {} } });
  const pingCalls = [];
  const checkedAt = new Date(nowMs + 2_500).toISOString();
  const scheduler = createTestScheduler({
    env: {
      AIVEN_DATABASE_URL: databaseUrl,
      AUTO_PINGER_REGION: "us",
      AUTO_PINGER_JITTER_PERCENT: "0",
    },
    store,
    logger: { info() {}, warn() {} },
    clock: () => nowMs,
    random: () => 0.5,
    ping: async (monitor, options) => {
      pingCalls.push({ ...monitor, timeoutMs: options.timeoutMs, region: options.region });
      return { result: "http_response", statusCode: 204, latencyMs: 27, checkedAt };
    },
  });

  const result = await scheduler.tick();
  assert.equal(rows.get(idOtherRegion).ping_region, "us", "unsupported legacy rows are migrated into the primary US queue");
  assert.deepEqual(result, { skipped: false, scannedDatabases: 1, claimed: 3, completed: 3 });
  assert.deepEqual(pingCalls.map(({ targetUrl, monitorType, keyword, method, serverRegion, timeoutMs, region }) => ({ targetUrl, monitorType, keyword, method, serverRegion, timeoutMs, region }))
    .sort((left, right) => left.targetUrl.localeCompare(right.targetUrl)), [
    { targetUrl: "https://legacy.example/health", monitorType: "http", keyword: null, method: "GET", serverRegion: "us", timeoutMs: 30_000, region: "us" },
    { targetUrl: "https://one.example/health", monitorType: "http", keyword: null, method: "GET", serverRegion: "us", timeoutMs: 30_000, region: "us" },
    { targetUrl: "https://two.example/health", monitorType: "http", keyword: null, method: "HEAD", serverRegion: "us", timeoutMs: 30_000, region: "us" },
  ]);
  for (const [id, expectedInterval] of [[idOne, 60], [idTwo, 120], [idOtherRegion, 60]]) {
    const stored = rows.get(id);
    assert.equal(stored.last_result, "http_response");
    assert.equal(stored.last_status_code, 204);
    assert.equal(stored.last_latency_ms, 27);
    assert.equal(stored.last_checked_at.toISOString(), checkedAt);
    assert.equal(stored.next_ping_at.getTime(), nowMs + expectedInterval * 1_000);
  }
  for (const id of [idFuture, idDisabled]) {
    assert.equal(rows.get(id).last_result, null, `${id} must not be pinged`);
  }
  assert.equal(rows.get(idFuture).next_ping_at.getTime(), nowMs + 30_000);
  await store.close();
});

test("the worker run loop continues scanning until it receives its stop signal", async () => {
  const controller = new AbortController();
  const database = {
    key: "AIVEN_DATABASE_URL",
    connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require",
  };
  let scans = 0;
  const scheduler = createTestScheduler({
    env: { AUTO_PINGER_POLL_INTERVAL_MS: "1000" },
    store: {
      discoverDatabase: () => database,
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async () => {
        scans++;
        if (scans === 2) controller.abort();
        return [];
      },
    },
    logger: { info() {}, warn() {} },
  });
  assert.deepEqual(await scheduler.run({ signal: controller.signal }), { stopped: true });
  assert.equal(scans, 2);
});

test("Auto Pinger yields database and network work under shared memory pressure", async () => {
  const controller = new AbortController();
  const logs = [];
  let abortDuringRun = false;
  let databaseReads = 0;
  const scheduler = createTestScheduler({
    env: { AUTO_PINGER_REGION: "us" },
    budget: { check: () => {
      if (abortDuringRun) controller.abort();
      return {
        allowed: false,
        reason: "memory",
        resourceMetrics: { processRssMb: 130, baselineRssMb: 80, rssGrowthMb: 50, rssThresholdMb: 50 },
      };
    } },
    store: {
      discoverDatabase: () => { databaseReads++; return null; },
    },
    logger: { info: (...args) => logs.push(args), warn: (...args) => logs.push(args) },
  });

  assert.deepEqual(await scheduler.tick(), {
    skipped: true,
    reason: "memory",
    resourceMetrics: { processRssMb: 130, baselineRssMb: 80, rssGrowthMb: 50, rssThresholdMb: 50 },
    scannedDatabases: 0,
    claimed: 0,
    completed: 0,
  });
  assert.equal(databaseReads, 0, "pressure admission happens before opening or scanning PostgreSQL");
  abortDuringRun = true;
  assert.deepEqual(await scheduler.run({ signal: controller.signal }), { stopped: true });
  assert.equal(databaseReads, 0);
  const loggedLines = logs.flat().join("\n");
  assert.match(loggedLines, /resource-pressure-pause.*memory/);
  assert.match(loggedLines, /"processRssMb":130.*"baselineRssMb":80.*"rssGrowthMb":50.*"rssThresholdMb":50/);
  assert.doesNotMatch(loggedLines, /database-not-configured/);
});

test("worker scheduler configuration is bounded even when environment values are invalid", () => {
  assert.deepEqual(sugaConfig({
    AUTO_PINGER_POLL_INTERVAL_MS: "1",
    AUTO_PINGER_MAX_CONCURRENT_PINGS: "999",
    AUTO_PINGER_MAX_BUFFERED_MONITORS: "0",
    AUTO_PINGER_REQUEST_TIMEOUT_MS: "-4",
    AUTO_PINGER_JITTER_PERCENT: "90",
  }), {
    pollIntervalMs: 10_000,
    maxConcurrentPings: 2,
    maxBufferedMonitors: 25,
    requestTimeoutMs: 30_000,
    jitterFraction: 0.1,
    region: "us",
    claimRegions: ["us"],
  });
  assert.deepEqual(sugaConfig({ AUTO_PINGER_REGION: "us-2" }).claimRegions, ["us-2"]);
  assert.deepEqual(sugaConfig({ AUTO_PINGER_REGION: "us-3" }).claimRegions, ["us-3"]);
  assert.equal(sugaConfig({ AUTO_PINGER_REGION: "legacy" }).region, "us");
  assert.deepEqual(getAutoPingerWorkerRegions({ AUTO_PINGER_REGION: "us-2", AUTO_PINGER_CLAIM_REGIONS: "us,us-3,eu" }), ["us-2"], "legacy claim lists cannot attach sibling regions to this instance");
  const isolated = sugaConfig({ AUTO_PINGER_CLAIM_REGIONS: "us,us-2,us-3" });
  assert.deepEqual(isolated.claimRegions, ["us"]);
  assert.equal(isolated.maxConcurrentPings, 2);
  assert.equal(isolated.maxBufferedMonitors, 25);
  const maximumAllowed = sugaConfig({ AUTO_PINGER_MAX_CONCURRENT_PINGS: "6", AUTO_PINGER_MAX_BUFFERED_MONITORS: "150" });
  assert.equal(maximumAllowed.maxConcurrentPings, 6);
  assert.equal(maximumAllowed.maxBufferedMonitors, 150);
  const aboveMaximum = sugaConfig({ AUTO_PINGER_MAX_CONCURRENT_PINGS: "7", AUTO_PINGER_MAX_BUFFERED_MONITORS: "151" });
  assert.equal(aboveMaximum.maxConcurrentPings, 2);
  assert.equal(aboveMaximum.maxBufferedMonitors, 25);
});
