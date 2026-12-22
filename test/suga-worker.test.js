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
import { createAutoPingerResourceSampler } from "../services/nish-ai-telegramme/src/resourceMetrics.js";
import { AUTO_PINGER_DATA_TABLE, createAutoPingerStore } from "../workers/suga/storage.js";
import {
  createHttpProxyAgent,
  createOxylabsProxyAgent,
  createRegionalProxyFailover,
  getAutoPingerProxyRegions,
  getAutoPingerProxyUrls,
  getOxylabsProxyRegions,
  getOxylabsProxyUrl,
  isAutoPingerPublicProxyFeedsEnabled,
  parseAutoPingerProxyUrl,
  parseAutoPingerPublicProxyUrl,
} from "../workers/suga/regional-proxy.js";
import {
  AUTO_PINGER_PUBLIC_PROXY_FEED_PROVIDERS,
  createAutoPingerPublicProxyPool,
  parseFreeProxyWorldFeed,
  parseGeonodeFeed,
  parseIPLocateFeed,
  parseIproyalFeed,
  parseProxyScrapeFeed,
  parseProxyWingFeed,
  parseSpysOneFeed,
} from "../workers/suga/free-proxy-sources.js";

const PUBLIC_DNS = async () => [{ address: "8.8.8.8", family: 4 }];
const TEST_OXYLABS_PROXY_URL = "https://customer-unit-test:proxy-password@pr.oxylabs.io:7777";

test("Oxylabs proxy config accepts only the documented secure gateway and builds the EU and Singapore routes", () => {
  assert.deepEqual(getOxylabsProxyRegions(TEST_OXYLABS_PROXY_URL), ["eu", "asia"]);
  for (const invalid of [
    "http://customer-user:password@pr.oxylabs.io:7777",
    "https://customer-user:password@proxy.example:7777",
    "https://customer-user:password@pr.oxylabs.io:7778",
    "https://customer-user-cc-DE:password@pr.oxylabs.io:7777",
    "https://customer-user:password@pr.oxylabs.io:7777/?region=DE",
    "https://pr.oxylabs.io:7777",
  ]) {
    assert.deepEqual(getOxylabsProxyRegions(invalid), [], invalid);
  }

  for (const [region, countryCode] of [["eu", "DE"], ["asia", "SG"]]) {
    const route = new URL(getOxylabsProxyUrl(TEST_OXYLABS_PROXY_URL, region));
    assert.equal(route.protocol, "https:");
    assert.equal(route.hostname, "pr.oxylabs.io");
    assert.equal(route.port, "7777");
    assert.equal(decodeURIComponent(route.username), `customer-unit-test-cc-${countryCode}`);
    assert.equal(decodeURIComponent(route.password), "proxy-password");
  }
  assert.equal(getOxylabsProxyUrl(TEST_OXYLABS_PROXY_URL, "us"), "");
  const httpAgent = createOxylabsProxyAgent(getOxylabsProxyUrl(TEST_OXYLABS_PROXY_URL, "eu"), "http:");
  const httpsAgent = createOxylabsProxyAgent(getOxylabsProxyUrl(TEST_OXYLABS_PROXY_URL, "asia"), "https:");
  assert.equal(httpAgent.constructor.name, "HttpProxyAgent");
  assert.equal(httpsAgent.constructor.name, "HttpsProxyAgent");
  assert.throws(() => createOxylabsProxyAgent(TEST_OXYLABS_PROXY_URL, "ftp:"), TypeError);
  httpAgent.destroy();
  httpsAgent.destroy();
});

test("regional proxy pools accept only HTTPS gateways and remain isolated by EU/Asia", () => {
  const europe = ["https://eu-a.example/", "https://user:pass@eu-b.example:8443/"];
  const asia = ["https://sg-a.example/"];
  const env = {
    AUTO_PINGER_EU_PROXY_URLS: JSON.stringify(europe),
    AUTO_PINGER_ASIA_PROXY_URLS: JSON.stringify(asia),
  };
  assert.deepEqual(getAutoPingerProxyRegions(env), ["eu", "asia"]);
  assert.deepEqual(getAutoPingerProxyUrls(env, "eu"), europe);
  assert.deepEqual(getAutoPingerProxyUrls(env, "asia"), asia);
  assert.deepEqual(getAutoPingerProxyUrls(env, "us"), []);
  assert.equal(parseAutoPingerProxyUrl("http://proxy.example:8080"), "", "cleartext gateways are rejected");
  assert.equal(parseAutoPingerProxyUrl("https://user@proxy.example:443"), "", "partial credentials are rejected");
  assert.equal(parseAutoPingerProxyUrl("https://proxy.example:443/path"), "", "pathful gateway URLs are rejected");
  assert.deepEqual(getAutoPingerProxyRegions({}), [], "feed discovery is not proof that a proxy route exists");
  assert.equal(isAutoPingerPublicProxyFeedsEnabled({}), true);
  for (const value of ["0", "false", "no", "off", "disabled"]) {
    assert.equal(isAutoPingerPublicProxyFeedsEnabled({ AUTO_PINGER_PUBLIC_PROXY_FEEDS: value }), false);
  }
  assert.deepEqual(getAutoPingerProxyRegions({ AUTO_PINGER_PUBLIC_PROXY_FEEDS: "false", AUTO_PINGER_EU_PROXY_URLS: JSON.stringify(["http://proxy.example:8080"]) }), []);
  assert.deepEqual(getAutoPingerProxyUrls({ AUTO_PINGER_EU_PROXY_URLS: JSON.stringify(Array(11).fill("https://proxy.example:443")) }, "eu"), []);
});

test("public HTTP proxy endpoints are public IP literals only and cannot carry plaintext target requests", () => {
  assert.equal(parseAutoPingerPublicProxyUrl("http://8.8.8.8:8080"), "http://8.8.8.8:8080/");
  assert.equal(parseAutoPingerPublicProxyUrl("http://[2001:4860:4860::8888]:8080"), "http://[2001:4860:4860::8888]:8080/");
  for (const invalid of [
    "http://proxy.example:8080",
    "http://127.0.0.1:8080",
    "http://10.0.0.1:8080",
    "http://169.254.169.254:8080",
    "http://203.0.113.10:8080",
    "http://user:pass@8.8.8.8:8080",
    "https://8.8.8.8:8080",
  ]) assert.equal(parseAutoPingerPublicProxyUrl(invalid), "", invalid);
  const httpsAgent = createHttpProxyAgent("http://8.8.8.8:8080", "https:");
  assert.equal(httpsAgent.constructor.name, "HttpsProxyAgent");
  assert.throws(() => createHttpProxyAgent("http://8.8.8.8:8080", "http:"), /end-to-end HTTPS/);
  httpsAgent.destroy();
});

test("public feed parsers keep only public same-country HTTP proxies with HTTPS CONNECT support", () => {
  assert.deepEqual(parseProxyScrapeFeed({ proxies: [
    { ip: "127.0.0.1", port: 8080, protocol: "http", alive: true, ssl: true, anonymity: "elite", ip_data: { countryCode: "DE" } },
    { ip: "8.8.8.8", port: 3128, protocol: "http", alive: true, ssl: true, anonymity: "elite", ip_data: { countryCode: "DE" } },
    { ip: "8.8.4.4", port: 3128, protocol: "http", alive: true, ssl: true, anonymity: "elite", ip_data: { countryCode: "SG" } },
  ] }, "DE"), ["http://8.8.8.8:3128/"]);

  assert.deepEqual(parseGeonodeFeed({ data: [
    { ip: "1.1.1.1", port: 8080, protocols: ["http", "https"], country: "DE", anonymityLevel: "elite" },
    { ip: "1.0.0.1", port: 8080, protocols: ["https"], country: "SG", anonymityLevel: "elite" },
  ] }, "DE"), ["http://1.1.1.1:8080/"], "HTTPS support metadata does not imply TLS to the proxy");

  assert.deepEqual(parseProxyWingFeed({ proxies: [
    { ip: "9.9.9.9", port: 8080, protocol: "http", https: true, country: "Germany", anonymity: "elite" },
    { ip: "149.112.112.112", port: 8080, protocol: "http", https: true, country: "Singapore", anonymity: "elite" },
    { ip: "8.8.4.4", port: 8080, protocol: "http", https: true, country: "Germany", anonymity: "transparent" },
  ] }, "DE"), ["http://9.9.9.9:8080/"]);

  const ipLocateList = [
    "http://208.67.222.222:8080",
    "socks5://8.8.8.8:1080",
    "https://208.67.220.220:8443",
    "http://10.0.0.1:3128",
  ].join("\n");
  assert.deepEqual(parseIPLocateFeed(ipLocateList, "DE"), [
    "http://208.67.222.222:8080/",
    "http://208.67.220.220:8443/",
  ]);
  assert.deepEqual(parseIPLocateFeed({ encoding: "base64", content: Buffer.from("http://208.67.222.222:8080").toString("base64") }, "DE"), ["http://208.67.222.222:8080/"]);

  const freeProxyWorld = `<table><tr><th>IP</th><th>Port</th><th>Country</th><th>City</th><th>Speed</th><th>Type</th><th>Anonymity</th></tr>
    <tr><td>64.6.64.6</td><td><a>8080</a></td><td><a>Germany</a></td><td>Berlin</td><td>200 ms</td><td><a>https</a></td><td>High</td></tr>
    <tr><td>8.8.8.8</td><td>3128</td><td>Singapore</td><td>Singapore</td><td>200 ms</td><td>https</td><td>High</td></tr></table>`;
  assert.deepEqual(parseFreeProxyWorldFeed(freeProxyWorld, "DE"), ["http://64.6.64.6:8080/"]);

  const spysOne = `<table><tr><td>208.67.220.220:8080</td><td><a>HTTPS</a>(Squid)</td><td>HIA</td><td>DE Frankfurt am Main</td></tr>
    <tr><td>208.67.222.222:8080</td><td><a>HTTPS</a></td><td>NOA</td><td>DE Berlin</td></tr>
    <tr><td>9.9.9.9:8080</td><td><a>HTTPS</a></td><td>HIA</td><td>SG Singapore</td></tr></table>`;
  assert.deepEqual(parseSpysOneFeed(spysOne, "DE"), ["http://208.67.220.220:8080/"]);

  const iproyalTable = `<table><tr><th>IP</th><th>PORT</th><th>Protocol</th><th>Country</th></tr>
    <tr><td>8.8.4.4</td><td>8080</td><td>https</td><td>Germany</td></tr>
    <tr><td>1.1.1.1</td><td>3128</td><td>http</td><td>Germany</td></tr></table>`;
  assert.deepEqual(parseIproyalFeed(iproyalTable, "DE"), ["http://8.8.4.4:8080/"]);
  assert.deepEqual(parseIproyalFeed("IP8.8.4.4 PORT8080 Protocolhttps CountryGermany CityBerlin", "DE"), ["http://8.8.4.4:8080/"]);
  assert.deepEqual(AUTO_PINGER_PUBLIC_PROXY_FEED_PROVIDERS, ["proxyscrape", "geonode", "proxywing", "iplocate", "freeproxyworld", "spysone", "iproyal"]);
});

test("public proxy pool fetches every feed, caches by region, and returns only validated candidates", async () => {
  const requests = [];
  const validations = [];
  const refreshes = [];
  let activeValidations = 0;
  let maxActiveValidations = 0;
  const freeProxyWorld = `<table><tr><td>64.6.64.6</td><td>8080</td><td>Germany</td><td>Berlin</td><td>200 ms</td><td>https</td><td>High</td></tr></table>`;
  const spysOne = `<table><tr><td>208.67.220.220:8080</td><td>HTTPS</td><td>HIA</td><td>DE Berlin</td></tr></table>`;
  const iproyal = "IP8.8.4.4 PORT8080 Protocolhttps CountryGermany CityBerlin";
  const fetchImpl = async (input, options) => {
    const url = new URL(input);
    requests.push({ url, options });
    let body = "";
    if (url.hostname === "api.proxyscrape.com") body = JSON.stringify({ proxies: [
      { ip: "8.8.8.8", port: 3128, protocol: "http", alive: true, ssl: true, anonymity: "elite", ip_data: { countryCode: "DE" } },
    ] });
    else if (url.hostname === "proxylist.geonode.com") body = JSON.stringify({ data: [
      { ip: "1.1.1.1", port: 8080, protocols: ["https"], country: "DE", anonymityLevel: "elite" },
    ] });
    else if (url.hostname === "proxywing.com") body = JSON.stringify({ proxies: [
      { ip: "9.9.9.9", port: 8080, protocol: "http", https: true, country: "DE", anonymity: "elite" },
    ] });
    else if (url.hostname === "raw.githubusercontent.com") body = "http://208.67.222.222:8080";
    else if (url.hostname === "www.freeproxy.world") body = freeProxyWorld;
    else if (url.hostname === "spys.one") body = spysOne;
    else if (url.hostname === "iproyal.com") body = iproyal;
    return new Response(body, { status: 200 });
  };
  const pool = createAutoPingerPublicProxyPool({
    env: { AUTO_PINGER_PUBLIC_PROXY_CACHE_MS: "15000" },
    fetchImpl,
    clock: () => 1_000,
    validateProxy: async (url, region) => {
      validations.push({ url, region });
      activeValidations++;
      maxActiveValidations = Math.max(maxActiveValidations, activeValidations);
      await new Promise(resolve => setTimeout(resolve, 1));
      activeValidations--;
      return region === "eu";
    },
    onRefresh: summary => refreshes.push(summary),
  });
  const expected = [
    "http://8.8.8.8:3128/",
    "http://1.1.1.1:8080/",
    "http://9.9.9.9:8080/",
    "http://208.67.222.222:8080/",
    "http://64.6.64.6:8080/",
    "http://208.67.220.220:8080/",
    "http://8.8.4.4:8080/",
  ];
  assert.deepEqual(await pool.getProxyUrls("eu"), expected);
  assert.deepEqual(await pool.getProxyUrls("eu"), expected, "a warm region cache avoids repeating feed requests and checks");
  assert.equal(requests.length, AUTO_PINGER_PUBLIC_PROXY_FEED_PROVIDERS.length);
  assert.deepEqual(validations.map(item => item.region), Array(expected.length).fill("eu"));
  assert.deepEqual(validations.map(item => item.url), expected);
  assert.equal(maxActiveValidations, 1, "refresh verifies proxy candidates serially to avoid an add-triggered probe burst");
  assert.deepEqual(refreshes, [{ region: "eu", sourceCount: 7, listedCandidateCount: 7, countryVerifiedCandidateCount: 7 }]);
  assert.doesNotMatch(JSON.stringify(refreshes), /8\.8\.8\.8|http:\/\//, "refresh diagnostics expose counts, never proxy endpoints");
  const byHost = new Map(requests.map(item => [item.url.hostname, item.url]));
  assert.equal(byHost.get("api.proxyscrape.com").searchParams.get("country"), "de");
  assert.equal(byHost.get("proxylist.geonode.com").searchParams.get("country"), "DE");
  assert.equal(byHost.get("proxywing.com").searchParams.get("country"), "DE");
  assert.match(byHost.get("raw.githubusercontent.com").pathname, /\/countries\/DE\/proxies\.txt$/);
  assert.equal(byHost.get("www.freeproxy.world").searchParams.get("type"), "https");
  assert.match(byHost.get("spys.one").pathname, /\/DE\/$/);
  assert.equal(byHost.get("iproyal.com").pathname, "/free-proxy-list/");
  assert.ok(requests.every(item => item.options.redirect === "error" && item.options.credentials === "omit"));
});

test("public proxy pool fails closed when the HTTPS country trace does not match", async () => {
  let probeResult = "keyword_match";
  let probes = 0;
  const fetchImpl = async input => {
    const host = new URL(input).hostname;
    const body = host === "api.proxyscrape.com"
      ? JSON.stringify({ proxies: [{ ip: "8.8.8.8", port: 3128, protocol: "http", alive: true, ssl: true, anonymity: "elite", ip_data: { countryCode: "DE" } }] })
      : host === "proxylist.geonode.com" || host === "proxywing.com" ? JSON.stringify({ data: [], proxies: [] })
        : host === "raw.githubusercontent.com" ? ""
          : "<table></table>";
    return new Response(body, { status: 200 });
  };
  const pool = createAutoPingerPublicProxyPool({
    fetchImpl,
    clock: () => 1_000,
    pingImpl: async (monitor, options) => {
      probes++;
      assert.equal(monitor.targetUrl, "https://www.cloudflare.com/cdn-cgi/trace");
      assert.equal(monitor.keyword, "loc=DE");
      assert.equal(options.region, "eu");
      assert.deepEqual(options.proxyUrls, ["http://8.8.8.8:3128/"]);
      return { result: probeResult };
    },
  });
  assert.deepEqual(await pool.getProxyUrls("eu"), ["http://8.8.8.8:3128/"]);
  pool.clear("eu");
  probeResult = "http_response";
  assert.deepEqual(await pool.getProxyUrls("eu"), [], "a reachable proxy that reports the wrong country is not selected");
  assert.equal(probes, 2);
});

test("public HTTP candidates are not discovered or used for plaintext monitor targets", async () => {
  let feedCalls = 0;
  const scheduler = createSugaScheduler({
    env: { AUTO_PINGER_REGION: "us" },
    publicProxyPool: { getProxyUrls: async () => { feedCalls++; return ["http://8.8.8.8:8080/"]; } },
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async () => [{ id: "11111111-1111-4111-8111-111111111111", targetUrl: "http://eu.example/health", serverRegion: "eu" }],
      recordPingResult: async () => true,
    },
    logger: { info() {}, warn() {} },
    ping: async (_monitor, options) => {
      assert.deepEqual(options.proxyUrls, []);
      return { result: "proxy_unavailable", statusCode: null, latencyMs: null };
    },
  });
  await scheduler.tick();
  assert.equal(feedCalls, 0);
  const result = await pingTarget({ targetUrl: "http://status.example/health", monitorType: "http" }, {
    region: "eu",
    proxyUrls: ["http://8.8.8.8:8080/"],
    lookupAll: PUBLIC_DNS,
  });
  assert.equal(result.result, "proxy_unavailable");
});

test("regional proxy failover cools down a failed endpoint without crossing regions", () => {
  let now = 1_000;
  const failover = createRegionalProxyFailover({ cooldownMs: 5_000, clock: () => now });
  const urls = ["https://de-one.example/", "https://de-two.example/"];
  assert.deepEqual(failover.order("eu", urls), urls);
  failover.report("eu", urls[0], false, urls);
  assert.deepEqual(failover.order("eu", urls), [urls[1], urls[0]]);
  assert.deepEqual(failover.order("asia", urls), urls, "EU failures do not affect the Asia pool");
  now += 5_001;
  assert.equal(failover.order("eu", urls).length, 2, "a cooled endpoint becomes eligible for a later probe");
});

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

test("regional HTTP(S) checks pin the validated public address and use Oxylabs Germany/Singapore routing", async () => {
  const routed = [];
  let destroyedAgents = 0;
  const proxyAgentFactory = (proxyUrl, protocol) => {
    const parsed = new URL(proxyUrl);
    const agent = { protocol, destroy() { destroyedAgents++; } };
    routed.push({ proxyUrl: parsed, protocol, agent });
    return agent;
  };
  const requests = [];
  const requestImpl = (url, options, onResponse) => {
    requests.push({ url, options });
    return fakeRequest({ onEnd: () => setImmediate(() => onResponse({ statusCode: 204, headers: {}, destroy() {} })) });
  };

  const httpResult = await pingTarget({ targetUrl: "http://status.example:8080/health?check=1", serverRegion: "eu" }, {
    region: "eu",
    oxylabsProxyUrl: TEST_OXYLABS_PROXY_URL,
    lookupAll: PUBLIC_DNS,
    proxyAgentFactory,
    requestImpl,
  });
  assert.equal(httpResult.result, "http_response");
  assert.equal(httpResult.statusCode, 204);
  assert.equal(requests[0].url.href, "http://8.8.8.8:8080/health?check=1");
  assert.equal(requests[0].options.path, "http://8.8.8.8:8080/health?check=1", "HTTP proxy absolute-form must retain the pinned IP instead of asking the proxy to resolve the target hostname again");
  assert.equal(requests[0].options.headers.host, "status.example:8080");
  assert.equal(requests[0].options.agent, routed[0].agent);
  assert.equal(decodeURIComponent(routed[0].proxyUrl.username), "customer-unit-test-cc-DE");
  assert.equal(routed[0].protocol, "http:");

  const httpsResult = await pingTarget({ targetUrl: "https://status.example/ready", serverRegion: "asia" }, {
    region: "asia",
    oxylabsProxyUrl: TEST_OXYLABS_PROXY_URL,
    lookupAll: PUBLIC_DNS,
    proxyAgentFactory,
    requestImpl,
  });
  assert.equal(httpsResult.result, "http_response");
  assert.equal(httpsResult.statusCode, 204);
  assert.equal(requests[1].url.href, "https://8.8.8.8/ready");
  assert.equal(requests[1].options.headers.host, "status.example");
  assert.equal(requests[1].options.servername, "status.example", "TLS SNI and certificate verification retain the original public hostname");
  assert.equal(requests[1].options.agent, routed[1].agent);
  assert.equal(decodeURIComponent(routed[1].proxyUrl.username), "customer-unit-test-cc-SG");
  assert.equal(routed[1].protocol, "https:");
  assert.equal(destroyedAgents, 2, "one proxy agent is closed after each bounded check");
  assert.doesNotMatch(JSON.stringify([httpResult, httpsResult]), /proxy-password|customer-unit-test/);
});

test("regional proxy diagnostics report start and failures without mistaking a rejected tunnel for a connection", async () => {
  const events = [];
  const failed = await pingTarget({ targetUrl: "https://status.example/health", serverRegion: "eu" }, {
    region: "eu",
    proxyUrls: ["https://eu-user:private-eu-secret@eu-gateway.private.example:443"],
    lookupAll: PUBLIC_DNS,
    proxyAgentFactory: proxyUrl => ({ proxyUrl, destroy() {} }),
    requestImpl: () => fakeRequest({ onEnd: request => setImmediate(() => {
      request.emit("error", Object.assign(new Error("private gateway details"), { code: "ECONNRESET" }));
    }) }),
    onProxyEvent: event => events.push(event),
  });
  assert.equal(failed.result, "proxy_error");
  assert.ok(events.some(event => event.event === "proxy-connect-started" && event.region === "eu"));
  assert.ok(events.some(event => event.event === "proxy-connect-failed" && event.errorClass === "connect_error"));
  assert.deepEqual(events.find(event => event.event === "proxy-attempt-finished"), {
    event: "proxy-attempt-finished",
    region: "eu",
    proxyType: "configured_gateway",
    attempt: 1,
    attemptLimit: 1,
    connectionStarted: true,
    connectionReady: false,
    result: "proxy_error",
    statusCode: null,
    latencyMs: failed.latencyMs,
  });
  assert.doesNotMatch(JSON.stringify(events), /eu-user|private-eu-secret|eu-gateway|private gateway details/);

  const rejectedEvents = [];
  const rejected = await pingTarget({ targetUrl: "https://status.example/health", serverRegion: "asia" }, {
    region: "asia",
    proxyUrls: ["https://asia-user:private-asia-secret@asia-gateway.private.example:443"],
    lookupAll: PUBLIC_DNS,
    proxyAgentFactory: proxyUrl => ({ proxyUrl, destroy() {} }),
    requestImpl: (_url, _options, onResponse) => fakeRequest({ onEnd: request => {
      request.emit("proxyConnect", { statusCode: 407, socket: {} });
      setImmediate(() => onResponse({ statusCode: 407, headers: {}, destroy() {} }));
    } }),
    onProxyEvent: event => rejectedEvents.push(event),
  });
  assert.equal(rejected.result, "proxy_error");
  assert.ok(rejectedEvents.some(event => event.event === "proxy-connect-rejected" && event.statusCode === 407));
  assert.equal(rejectedEvents.some(event => event.event === "proxy-connect-ready"), false, "a denied CONNECT must never be logged as ready");
  const rejectedAttempt = rejectedEvents.find(event => event.event === "proxy-attempt-finished");
  assert.equal(rejectedAttempt.connectionStarted, true);
  assert.equal(rejectedAttempt.connectionReady, false);
  assert.equal(rejectedAttempt.result, "proxy_error");
  assert.doesNotMatch(JSON.stringify(rejectedEvents), /asia-user|private-asia-secret|asia-gateway/);
});

test("regional checks automatically fail over after a proxy disconnect and prefer the recovered route", async () => {
  const proxyUrls = ["https://down-proxy.example:443", "https://backup-proxy.example:443"];
  const failover = createRegionalProxyFailover();
  const attempts = [];
  const proxyAgentFactory = proxyUrl => ({ proxyUrl, destroy() {} });
  const requestImpl = (_url, options, onResponse) => {
    const host = new URL(options.agent.proxyUrl).hostname;
    attempts.push(host);
    return fakeRequest({ onEnd: request => setImmediate(() => {
      if (host === "down-proxy.example") {
        request.emit("error", Object.assign(new Error("socket reset"), { code: "ECONNRESET" }));
      } else {
        onResponse({ statusCode: 204, headers: {}, destroy() {} });
      }
    }) });
  };
  const monitor = { targetUrl: "https://status.example/health", serverRegion: "eu" };
  const options = {
    region: "eu",
    proxyUrls,
    proxyFailover: failover,
    timeoutMs: 3_000,
    lookupAll: PUBLIC_DNS,
    proxyAgentFactory,
    requestImpl,
  };

  const recovered = await pingTarget(monitor, options);
  assert.equal(recovered.result, "http_response");
  assert.equal(recovered.statusCode, 204);
  assert.equal(recovered.proxyAttempts, 2);
  assert.deepEqual(attempts, ["down-proxy.example", "backup-proxy.example"]);

  attempts.length = 0;
  const nextCheck = await pingTarget(monitor, options);
  assert.equal(nextCheck.result, "http_response");
  assert.deepEqual(attempts, ["backup-proxy.example"], "the disconnected proxy is skipped during its cooldown");
  assert.doesNotMatch(JSON.stringify([recovered, nextCheck]), /down-proxy|backup-proxy|https:\/\//);
});

test("regional proxy-gateway errors retry, but ordinary target 503 responses do not", async () => {
  const proxyUrls = ["https://gateway-one.example/", "https://gateway-two.example/"];
  const attempts = [];
  const ping = ({ urls = proxyUrls, connectStatusFor = () => 200, responseFor }) => pingTarget({ targetUrl: "https://status.example/health", serverRegion: "eu" }, {
    region: "eu",
    proxyUrls: urls,
    proxyFailover: createRegionalProxyFailover(),
    timeoutMs: 2_000,
    lookupAll: PUBLIC_DNS,
    proxyAgentFactory: proxyUrl => ({ proxyUrl, destroy() {} }),
    requestImpl: (_url, options, onResponse) => {
      const host = new URL(options.agent.proxyUrl).hostname;
      attempts.push(host);
      const response = responseFor(host);
      return fakeRequest({ onEnd: request => {
        request.emit("proxyConnect", { statusCode: connectStatusFor(host), socket: {} });
        setImmediate(() => onResponse({ ...response, destroy() {} }));
      } });
    },
  });

  const gatewayFailure = await ping({
    responseFor: host => host === "gateway-one.example"
      ? { statusCode: 503, headers: { "proxy-status": "error=connection_refused" } }
      : { statusCode: 200, headers: {} },
  });
  assert.equal(gatewayFailure.result, "http_response");
  assert.equal(gatewayFailure.statusCode, 200);
  assert.deepEqual(attempts.splice(0), ["gateway-one.example", "gateway-two.example"]);

  const targetFailure = await ping({ urls: [proxyUrls[0]], responseFor: () => ({ statusCode: 503, headers: {} }) });
  assert.equal(targetFailure.result, "http_error");
  assert.equal(targetFailure.statusCode, 503);
  assert.deepEqual(attempts.splice(0), ["gateway-one.example"], "an actual target response is not hidden by switching proxies");

  const deniedConnect = await ping({
    connectStatusFor: host => host === "gateway-one.example" ? 403 : 200,
    responseFor: host => host === "gateway-one.example"
      ? { statusCode: 403, headers: {} }
      : { statusCode: 204, headers: {} },
  });
  assert.equal(deniedConnect.result, "http_response");
  assert.equal(deniedConnect.statusCode, 204);
  assert.deepEqual(attempts, ["gateway-one.example", "gateway-two.example"], "a denied proxy CONNECT retries but a target 403 does not");
});

test("regional failover switches after slow proxy TLS/CONNECT setup but preserves slow target latency", async () => {
  const proxyUrls = ["https://slow-gateway.example:443", "https://backup-gateway.example:443"];
  const attempts = [];
  const options = {
    region: "eu",
    proxyUrls,
    proxyFailover: createRegionalProxyFailover(),
    timeoutMs: 2_000,
    proxySlowConnectMs: 250,
    lookupAll: PUBLIC_DNS,
    proxyAgentFactory: proxyUrl => ({ proxyUrl, destroy() {} }),
  };
  const slowGatewayRequest = (_url, requestOptions, onResponse) => {
    const host = new URL(requestOptions.agent.proxyUrl).hostname;
    attempts.push(host);
    let delayedHandshake;
    const request = fakeRequest({
      onEnd: current => {
        const socket = new EventEmitter();
        socket.encrypted = true;
        socket.secureConnecting = host === "slow-gateway.example";
        current.emit("proxyConnect", { socket });
        if (socket.secureConnecting) {
          delayedHandshake = setTimeout(() => {
            socket.secureConnecting = false;
            socket.emit("secureConnect");
            onResponse({ statusCode: 204, headers: {}, destroy() {} });
          }, 350);
        } else {
          setImmediate(() => onResponse({ statusCode: 204, headers: {}, destroy() {} }));
        }
      },
    });
    const destroy = request.destroy.bind(request);
    request.destroy = error => {
      clearTimeout(delayedHandshake);
      return destroy(error);
    };
    return request;
  };

  const slowGateway = await pingTarget({ targetUrl: "http://status.example/health", serverRegion: "eu" }, {
    ...options,
    requestImpl: slowGatewayRequest,
  });
  assert.equal(slowGateway.result, "http_response");
  assert.equal(slowGateway.statusCode, 204);
  assert.equal(slowGateway.proxyAttempts, 2);
  assert.deepEqual(attempts, ["slow-gateway.example", "backup-gateway.example"]);

  attempts.length = 0;
  const slowTarget = await pingTarget({ targetUrl: "https://status.example/health", serverRegion: "eu" }, {
    ...options,
    proxyFailover: createRegionalProxyFailover(),
    requestImpl: (_url, requestOptions, onResponse) => {
      attempts.push(new URL(requestOptions.agent.proxyUrl).hostname);
      return fakeRequest({ onEnd: request => {
        request.emit("proxyConnect", { socket: {} });
        setTimeout(() => onResponse({ statusCode: 204, headers: {}, destroy() {} }), 350);
      } });
    },
  });
  assert.equal(slowTarget.result, "http_response");
  assert.equal(slowTarget.statusCode, 204);
  assert.deepEqual(attempts, ["slow-gateway.example"], "once proxy CONNECT is ready, target response time is not classified as proxy slowness");
});

test("regional DNS resolution is covered by the ping deadline", async () => {
  const result = await pingTarget({ targetUrl: "https://status.example/health", serverRegion: "eu" }, {
    region: "eu",
    oxylabsProxyUrl: TEST_OXYLABS_PROXY_URL,
    timeoutMs: 250,
    lookupAll: () => new Promise(() => {}),
    proxyAgentFactory: () => { throw new Error("A proxy should not be created after the request deadline"); },
    requestImpl: () => { throw new Error("A request should not start after the request deadline"); },
  });
  assert.equal(result.result, "timeout");
  assert.ok(result.latencyMs >= 200);
  assert.ok(result.latencyMs <= 1_000);
});

test("regional routing fails closed without valid proxy config, blocks private DNS answers, and rejects non-US ICMP", async () => {
  let networkCalls = 0;
  const missingEvents = [];
  const missing = await pingTarget({ targetUrl: "https://status.example/health", serverRegion: "eu" }, {
    region: "eu",
    proxyUrls: [],
    lookupAll: PUBLIC_DNS,
    onProxyEvent: event => missingEvents.push(event),
    requestImpl: () => { networkCalls++; throw new Error("must not request without a proxy URL"); },
  });
  assert.equal(missing.result, "proxy_unavailable");
  assert.ok(missingEvents.some(event => event.event === "proxy-attempt-skipped" && event.reason === "no_valid_endpoint"));
  assert.equal(missing.latencyMs, null);
  assert.equal(networkCalls, 0);

  const blocked = await pingTarget({ targetUrl: "https://status.example/health", serverRegion: "eu" }, {
    region: "eu",
    oxylabsProxyUrl: TEST_OXYLABS_PROXY_URL,
    lookupAll: async () => [{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.9", family: 4 }],
    proxyAgentFactory: () => { networkCalls++; throw new Error("must not create a proxy for a private DNS answer"); },
    requestImpl: () => { networkCalls++; throw new Error("must not send a private DNS answer"); },
  });
  assert.equal(blocked.result, "blocked_target");
  assert.equal(blocked.statusCode, null);
  assert.equal(networkCalls, 0);

  const icmpEvents = [];
  const unsupportedIcmp = await pingTarget({ monitorType: "icmp", targetUrl: "8.8.8.8", serverRegion: "asia" }, {
    region: "asia",
    onProxyEvent: event => icmpEvents.push(event),
    lookupAll: () => { networkCalls++; throw new Error("ICMP proxy routes must not resolve or invoke ping"); },
    spawnImpl: () => { networkCalls++; throw new Error("ICMP proxy routes must not spawn ping"); },
  });
  assert.equal(unsupportedIcmp.result, "proxy_unsupported");
  assert.ok(icmpEvents.some(event => event.event === "proxy-attempt-skipped" && event.reason === "icmp_unsupported"));
  assert.equal(unsupportedIcmp.latencyMs, null);
  assert.equal(networkCalls, 0);
});

test("standalone worker authenticates health and metrics routes and fails closed without the shared key", async () => {
  assert.equal(createAutoPingerHealthServer({ env: { AUTO_PINGER_REGION: "us" } }), null);
  const authKey = "a".repeat(64);
  let samples = 0;
  const health = createAutoPingerHealthServer({
    env: { PORT: "0", HOST: "127.0.0.1", AUTO_PINGER_REGION: "us", AUTO_PINGER_AUTH_KEY: authKey, AUTO_PINGER_OXYLABS_PROXY_URL: TEST_OXYLABS_PROXY_URL },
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
      assert.deepEqual(await response.json(), { ok: true, service: "nish-auto-pinger", region: "us", proxyRegions: ["eu", "asia"], publicProxyFeedsEnabled: true });
    }
    assert.equal((await fetch(`${origin}/us/health/autopinger`, { headers: { authorization: `Bearer ${"b".repeat(64)}` } })).status, 404);
    assert.equal((await fetch(`${origin}/eu/health/autopinger`, { headers: { authorization: `Bearer ${authKey}` } })).status, 404);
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
          response.emit("data", Buffer.from(JSON.stringify({ ok: true, service: "nish-auto-pinger", region: "us", proxyRegions: ["us", "eu", "eu", "asia", "secret-region"], publicProxyFeedsEnabled: true })));
          response.emit("end");
        });
      } });
    },
  });
  assert.equal(healthy.status, "healthy");
  assert.deepEqual(healthy.proxyRegions, ["eu", "asia"], "only allowlisted configured proxy IDs survive the authenticated health probe");
  assert.equal(healthy.publicProxyFeedsEnabled, true, "the probe carries only the bounded feed-enabled health flag");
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
      setImmediate(() => { onResponse(response); response.emit("data", Buffer.from('{"ok":true,"service":"nish-auto-pinger","region":"eu"}')); response.emit("end"); });
    } }),
  });
  assert.deepEqual(mismatched, { status: "unavailable", latencyMs: null, checkedAt: mismatched.checkedAt, proxyRegions: [], publicProxyFeedsEnabled: false });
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
  const result = await probeAutoPingerHealth("https://shared.example/eu/health/autopinger", "eu", {
    authKey,
    lookupAll: PUBLIC_DNS,
    requestImpl: (url, options, onResponse) => fakeRequest({ onEnd: () => {
      requested = { url: url.href, authorization: options.headers.authorization };
      const response = new EventEmitter();
      response.statusCode = 200;
      response.headers = { "content-type": "application/json" };
      setImmediate(() => { onResponse(response); response.emit("data", Buffer.from('{"ok":true,"service":"nish-auto-pinger","region":"eu"}')); response.emit("end"); });
    } }),
  });
  assert.equal(result.status, "healthy");
  assert.deepEqual(requested, {
    url: "https://shared.example/eu/health/autopinger",
    authorization: `Bearer ${authKey}`,
  });
  const mismatchedPath = await probeAutoPingerHealth("https://shared.example/us/health/autopinger", "eu", {
    authKey,
    requestImpl: () => { throw new Error("mismatched route must not be requested"); },
  });
  assert.equal(mismatchedPath.status, "unavailable");
});

test("resource metrics probe uses a region-matched HTTPS path and a private bearer header", async () => {
  const token = "b".repeat(64);
  let requested;
  const metrics = await probeAutoPingerMetrics("https://shared.example/eu/health/autopingerupstream", token, "eu", {
    lookupAll: PUBLIC_DNS,
    requestImpl: (url, options, onResponse) => {
      requested = { url: url.href, authorization: options.headers.authorization };
      return fakeRequest({ onEnd: () => {
        const response = new EventEmitter();
        response.statusCode = 200;
        response.headers = { "content-type": "application/json; charset=utf-8" };
        setImmediate(() => {
          onResponse(response);
          response.emit("data", Buffer.from('{"ok":true,"service":"nish-auto-pinger","region":"eu","cpuPercent":28.4,"memoryPercent":61.9}'));
          response.emit("end");
        });
      } });
    },
  });
  assert.deepEqual(metrics, { ok: true, cpuPercent: 28.4, memoryPercent: 61.9 });
  assert.deepEqual(requested, {
    url: "https://shared.example/eu/health/autopinger/metrics",
    authorization: `Bearer ${token}`,
  });

  let calls = 0;
  const invalid = await probeAutoPingerMetrics("http://shared.example/eu/health/autopinger", token, "eu", {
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
  assert.equal(spawned.command, "ping");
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
  const scheduler = createSugaScheduler({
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
  assert.deepEqual(claimedRegions, [["us", "eu", "asia"]]);
  assert.ok(maxActive <= 2);
  assert.equal(records.length, 2);
  assert.ok(records.every(item => item.key === "AIVEN_DATABASE_URL" && item.result.statusCode === 204));
  assert.doesNotMatch(JSON.stringify(logs), /account-db|secret|one\.example|two\.example/);
  assert.doesNotMatch(JSON.stringify(records), /targetUrl|one\.example/);
});

test("the scheduler routes persisted keyword and ICMP monitor settings to the proper check modes", async () => {
  const seen = [];
  const saved = [];
  const scheduler = createSugaScheduler({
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

test("one Suga scheduler dispatches each claimed monitor with its saved US, EU, or Asia route", async () => {
  const ids = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333",
  ];
  const monitors = ["us", "eu", "asia"].map((serverRegion, index) => ({
    id: ids[index], targetUrl: `https://${serverRegion}.example/health`, method: "GET", serverRegion,
  }));
  const claims = [];
  const dispatches = [];
  const logs = [];
  const scheduler = createSugaScheduler({
    env: { AUTO_PINGER_REGION: "us", AUTO_PINGER_OXYLABS_PROXY_URL: TEST_OXYLABS_PROXY_URL },
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async (_database, _limit, options) => { claims.push(options); return monitors; },
      recordPingResult: async () => true,
    },
    logger: { info: (...args) => logs.push(args), warn: (...args) => logs.push(args) },
    ping: async (monitor, options) => {
      dispatches.push({
        monitorRegion: monitor.serverRegion,
        optionRegion: options.region,
        proxyUrl: options.oxylabsProxyUrl,
        proxySlowConnectMs: options.proxySlowConnectMs,
        proxyCandidates: options.proxyUrls.map(value => {
          const proxy = new URL(value);
          return { hostname: proxy.hostname, username: decodeURIComponent(proxy.username) };
        }),
      });
      return { result: "http_response", statusCode: 200, latencyMs: 35, checkedAt: "2026-12-12T00:00:00.000Z" };
    },
  });

  const result = await scheduler.tick();
  assert.deepEqual(result, { skipped: false, scannedDatabases: 1, claimed: 3, completed: 3 });
  assert.deepEqual(claims.map(item => item.regions), [["us", "eu", "asia"]]);
  assert.deepEqual(dispatches, [
    { monitorRegion: "us", optionRegion: "us", proxyUrl: TEST_OXYLABS_PROXY_URL, proxySlowConnectMs: 5_000, proxyCandidates: [] },
    { monitorRegion: "eu", optionRegion: "eu", proxyUrl: TEST_OXYLABS_PROXY_URL, proxySlowConnectMs: 5_000, proxyCandidates: [{ hostname: "pr.oxylabs.io", username: "customer-unit-test-cc-DE" }] },
    { monitorRegion: "asia", optionRegion: "asia", proxyUrl: TEST_OXYLABS_PROXY_URL, proxySlowConnectMs: 5_000, proxyCandidates: [{ hostname: "pr.oxylabs.io", username: "customer-unit-test-cc-SG" }] },
  ]);
  assert.doesNotMatch(JSON.stringify(logs), /proxy-password|customer-unit-test/);
});

test("Suga requests public candidates only for saved HTTPS EU/Asia monitors and never crosses regions", async () => {
  const monitors = [
    { targetUrl: "https://eu.example/health", serverRegion: "eu" },
    { targetUrl: "https://asia.example/health", serverRegion: "asia" },
    { targetUrl: "http://eu-plain.example/health", serverRegion: "eu" },
    { targetUrl: "https://us.example/health", serverRegion: "us" },
  ];
  const requestedRegions = [];
  const dispatches = [];
  const scheduler = createSugaScheduler({
    env: { AUTO_PINGER_REGION: "us" },
    publicProxyPool: {
      getProxyUrls: async region => {
        requestedRegions.push(region);
        return region === "eu" ? ["http://8.8.8.8:8080/"] : ["http://1.1.1.1:8080/"];
      },
    },
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async () => monitors,
      recordPingResult: async () => true,
    },
    logger: { info() {}, warn() {} },
    ping: async (monitor, options) => {
      dispatches.push({ targetUrl: monitor.targetUrl, savedRegion: monitor.serverRegion, region: options.region, proxyUrls: options.proxyUrls });
      return { result: "http_response", statusCode: 200, latencyMs: 20 };
    },
  });
  assert.equal((await scheduler.tick()).completed, 4);
  assert.deepEqual(requestedRegions.sort(), ["asia", "eu"]);
  dispatches.sort((left, right) => left.targetUrl.localeCompare(right.targetUrl));
  assert.deepEqual(dispatches, [
    { targetUrl: "http://eu-plain.example/health", savedRegion: "eu", region: "eu", proxyUrls: [] },
    { targetUrl: "https://asia.example/health", savedRegion: "asia", region: "asia", proxyUrls: ["http://1.1.1.1:8080/"] },
    { targetUrl: "https://eu.example/health", savedRegion: "eu", region: "eu", proxyUrls: ["http://8.8.8.8:8080/"] },
    { targetUrl: "https://us.example/health", savedRegion: "us", region: "us", proxyUrls: [] },
  ]);
});

test("Suga logs actual EU and Asia proxy connections and outcomes without endpoint data", async () => {
  const monitors = [
    { id: "11111111-1111-4111-8111-111111111111", targetUrl: "https://eu.example/health", method: "GET", serverRegion: "eu" },
    { id: "22222222-2222-4222-8222-222222222222", targetUrl: "https://asia.example/health", method: "GET", serverRegion: "asia" },
  ];
  const logs = [];
  const scheduler = createSugaScheduler({
    env: {
      AUTO_PINGER_REGION: "us",
      AUTO_PINGER_EU_PROXY_URLS: JSON.stringify(["https://eu-user:private-eu-secret@eu-gateway-do-not-log.example:443"]),
      AUTO_PINGER_ASIA_PROXY_URLS: JSON.stringify(["https://asia-user:private-asia-secret@asia-gateway-do-not-log.example:443"]),
    },
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async () => monitors,
      recordPingResult: async () => true,
    },
    logger: { info: (...args) => logs.push(args), warn: (...args) => logs.push(args) },
    ping: (monitor, options) => pingTarget(monitor, {
      ...options,
      lookupAll: PUBLIC_DNS,
      proxyAgentFactory: proxyUrl => ({ proxyUrl, destroy() {} }),
      requestImpl: (_url, _requestOptions, onResponse) => fakeRequest({ onEnd: request => {
        request.emit("proxyConnect", { statusCode: 200, socket: {} });
        setImmediate(() => onResponse({ statusCode: 204, headers: {}, destroy() {} }));
      } }),
    }),
  });

  assert.deepEqual(await scheduler.tick(), { skipped: false, scannedDatabases: 1, claimed: 2, completed: 2 });
  const proxyLogs = logs.map(logFields).filter(fields => String(fields.event || "").startsWith("proxy-"));
  for (const region of ["eu", "asia"]) {
    const regionLogs = proxyLogs.filter(fields => fields.region === region);
    assert.ok(regionLogs.some(fields => fields.event === "proxy-connect-started" && fields.attempt === 1), `${region} logs the real connect start`);
    assert.ok(regionLogs.some(fields => fields.event === "proxy-connect-ready"), `${region} logs proxy readiness only after CONNECT succeeds`);
    const outcome = regionLogs.find(fields => fields.event === "proxy-attempt-finished");
    assert.equal(outcome.proxyType, "configured_gateway");
    assert.equal(outcome.connectionStarted, true);
    assert.equal(outcome.connectionReady, true);
    assert.equal(outcome.result, "http_response");
    assert.equal(outcome.statusCode, 204);
  }
  assert.doesNotMatch(JSON.stringify(logs), /private-eu-secret|private-asia-secret|eu-user|asia-user|eu-gateway-do-not-log|asia-gateway-do-not-log|account-db/);
});

test("Suga dispatches and fails over only within each configured regional proxy pool", async () => {
  const regional = [];
  const logs = [];
  const scheduler = createSugaScheduler({
    env: {
      AUTO_PINGER_REGION: "us",
      AUTO_PINGER_EU_PROXY_URLS: JSON.stringify([
        "https://eu-one:secret-one@proxy-eu-1.example:443",
        "https://eu-two:secret-two@proxy-eu-2.example:443",
      ]),
      AUTO_PINGER_ASIA_PROXY_URLS: JSON.stringify(["https://asia-one:secret-asia@proxy-asia.example:443"]),
    },
    store: {
      discoverDatabase: () => ({ key: "AIVEN_DATABASE_URL", connectionString: "postgres://account:secret@account-db.aivencloud.com/accounts?sslmode=require" }),
      ensureDatabaseSchema: async () => {},
      claimDueMonitors: async () => [
        { id: "11111111-1111-4111-8111-111111111111", targetUrl: "https://eu.example/health", serverRegion: "eu" },
        { id: "22222222-2222-4222-8222-222222222222", targetUrl: "https://asia.example/health", serverRegion: "asia" },
      ],
      recordPingResult: async () => true,
    },
    logger: { info: (...args) => logs.push(args), warn: (...args) => logs.push(args) },
    ping: async (monitor, options) => {
      regional.push({ region: options.region, urls: options.proxyUrls.map(value => new URL(value).hostname) });
      return { result: "http_response", statusCode: 200, latencyMs: 50, proxyAttempts: options.region === "eu" ? 2 : 1 };
    },
  });

  const result = await scheduler.tick();
  assert.equal(result.completed, 2);
  assert.deepEqual(regional, [
    { region: "eu", urls: ["proxy-eu-1.example", "proxy-eu-2.example"] },
    { region: "asia", urls: ["proxy-asia.example"] },
  ]);
  assert.ok(logs.some(args => JSON.stringify(args).includes("regional-proxy-failover")));
  assert.doesNotMatch(JSON.stringify(logs), /secret-one|secret-two|secret-asia|proxy-eu|proxy-asia/);
});

test("Suga does not report a claimed ping as completed when its result row was not updated", async () => {
  const logs = [];
  const scheduler = createSugaScheduler({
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
  const scheduler = createSugaScheduler({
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
  const scheduler = createSugaScheduler({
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
  let available = false;
  let claims = 0;
  const scheduler = createSugaScheduler({
    env: {},
    store: {
      discoverDatabase: () => database,
      ensureDatabaseSchema: async () => {
        if (!available) throw Object.assign(new Error("too many PostgreSQL connections"), { code: "53300" });
      },
      claimDueMonitors: async () => { claims++; return []; },
    },
    logger: {
      info: (...args) => logs.push(args),
      warn: (...args) => logs.push(args),
    },
  });

  await scheduler.tick();
  await scheduler.tick();
  available = true;
  await scheduler.tick();

  const failures = logs.filter(args => logFields(args).event === "database-scan-skipped");
  const connected = logs.filter(args => logFields(args).event === "database-connected");
  assert.equal(failures.length, 1);
  assert.deepEqual(logFields(failures[0]), {
    event: "database-scan-skipped",
    databaseKey: "AIVEN_DATABASE_URL",
    error: { name: "Error", code: "53300" },
  });
  assert.deepEqual(connected.map(logFields), [{ event: "database-connected", databaseKey: "AIVEN_DATABASE_URL" }]);
  assert.ok(logs.every(args => args.length === 1 && /^\[us-auto-pinger\] \{/.test(args[0])));
  assert.equal(claims, 1);
  assert.doesNotMatch(JSON.stringify(logs), /secret|account-db\.aivencloud\.com|postgres:\/\//);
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
  const releasedCodes = [];
  const poolFactory = () => ({
    on() {},
    async query() { return { rows: [] }; },
    async connect() {
      const attempt = ++connectAttempts;
      return {
        async query(sqlValue) {
          const sql = String(sqlValue);
          if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
          if (sql.startsWith("SELECT id,user_id,target_url,method,monitor_type,keyword,interval_seconds,ping_region,enabled")) {
            if (attempt === 1) throw Object.assign(new Error("too many connections"), { code: "53300" });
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
  await assert.rejects(() => store.claimDueMonitors(database, 5, { regions: ["us", "eu", "asia"] }), error => error.code === "53300");
  assert.deepEqual(await store.claimDueMonitors(database, 5, { regions: ["us", "eu", "asia"] }), []);
  assert.deepEqual(releasedCodes, ["53300", null], "a failed connection is destroyed and the next bounded scan reconnects");
  await store.close();
});

test("one Suga service claims due monitors assigned to the US, EU, and Asia routes", async () => {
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
  await store.claimDueMonitors(database, 7, { regions: ["us", "eu", "asia"], now: Date.UTC(2026, 0, 1) });
  const claim = statements.find(item => typeof item === "object" && item.sql.includes("SELECT id,user_id,target_url,method,monitor_type,keyword,interval_seconds,ping_region,enabled"));
  assert.match(claim.sql.replace(/\s+/g, " "), /WHERE ping_region=ANY\(\$1::text\[\]\) AND enabled IS TRUE AND next_ping_at IS NOT NULL AND next_ping_at <= \$2/);
  assert.deepEqual(claim.params, [["us", "eu", "asia"], new Date(Date.UTC(2026, 0, 1)), 7]);
  assert.equal(poolOptionsSeen[0].max, 1);
  assert.equal(poolOptionsSeen[0].idleTimeoutMillis, 0);
  assert.equal(poolOptionsSeen[0].maxLifetimeSeconds, 5 * 60 * 60);
  assert.equal(poolOptionsSeen[0].options, undefined);
  assert.ok(statements.some(item => typeof item === "string" && item.includes("ADD COLUMN IF NOT EXISTS ping_region")));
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
    [idOtherRegion, row(idOtherRegion, "https://eu.example/health", nowMs - 20_000, { region: "eu" })],
    [idDisabled, row(idDisabled, "https://disabled.example/health", nowMs - 15_000, { enabled: false })],
  ]);
  const poolFactory = () => ({
    on() {},
    async query(sqlValue, params = []) {
      const sql = String(sqlValue).replace(/\s+/g, " ").trim();
      if (/^(DO|CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql)) return { rows: [] };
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
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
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
  const scheduler = createSugaScheduler({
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
      pingCalls.push({ ...monitor, timeoutMs: options.timeoutMs, region: options.region, oxylabsProxyUrl: options.oxylabsProxyUrl });
      return { result: "http_response", statusCode: 204, latencyMs: 27, checkedAt };
    },
  });

  const result = await scheduler.tick();
  assert.deepEqual(result, { skipped: false, scannedDatabases: 1, claimed: 3, completed: 3 });
  assert.deepEqual(pingCalls.map(({ targetUrl, monitorType, keyword, method, serverRegion, timeoutMs, region, oxylabsProxyUrl }) => ({ targetUrl, monitorType, keyword, method, serverRegion, timeoutMs, region, oxylabsProxyUrl }))
    .sort((left, right) => left.targetUrl.localeCompare(right.targetUrl)), [
    { targetUrl: "https://eu.example/health", monitorType: "http", keyword: null, method: "GET", serverRegion: "eu", timeoutMs: 30_000, region: "eu", oxylabsProxyUrl: "" },
    { targetUrl: "https://one.example/health", monitorType: "http", keyword: null, method: "GET", serverRegion: "us", timeoutMs: 30_000, region: "us", oxylabsProxyUrl: "" },
    { targetUrl: "https://two.example/health", monitorType: "http", keyword: null, method: "HEAD", serverRegion: "us", timeoutMs: 30_000, region: "us", oxylabsProxyUrl: "" },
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
  const scheduler = createSugaScheduler({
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

test("worker scheduler configuration is bounded even when environment values are invalid", () => {
  assert.deepEqual(sugaConfig({
    AUTO_PINGER_POLL_INTERVAL_MS: "1",
    AUTO_PINGER_MAX_CONCURRENT_PINGS: "999",
    AUTO_PINGER_MAX_BUFFERED_MONITORS: "0",
    AUTO_PINGER_REQUEST_TIMEOUT_MS: "-4",
    AUTO_PINGER_PROXY_SLOW_CONNECT_MS: "31",
    AUTO_PINGER_JITTER_PERCENT: "90",
  }), {
    pollIntervalMs: 10_000,
    maxConcurrentPings: 2,
    maxBufferedMonitors: 25,
    requestTimeoutMs: 30_000,
    proxySlowConnectMs: 5_000,
    publicProxyFeedsEnabled: true,
    publicProxyCacheMs: 60_000,
    jitterFraction: 0.1,
    region: "us",
    claimRegions: ["us", "eu", "asia"],
  });
  const maximumAllowed = sugaConfig({ AUTO_PINGER_MAX_CONCURRENT_PINGS: "4", AUTO_PINGER_MAX_BUFFERED_MONITORS: "50" });
  assert.equal(maximumAllowed.maxConcurrentPings, 4);
  assert.equal(maximumAllowed.maxBufferedMonitors, 50);
  const aboveMaximum = sugaConfig({ AUTO_PINGER_MAX_CONCURRENT_PINGS: "5", AUTO_PINGER_MAX_BUFFERED_MONITORS: "51" });
  assert.equal(aboveMaximum.maxConcurrentPings, 2);
  assert.equal(aboveMaximum.maxBufferedMonitors, 25);
});
