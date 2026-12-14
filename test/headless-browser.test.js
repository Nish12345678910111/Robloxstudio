import test from "node:test";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { assertPublicWebUrl, browsePublicPage, createPinnedPublicWebProxy, getChromiumLaunchOptions, isPublicAddress, parsePublicWebUrl } from "../app/api/ai-chat/headless-browser.js";

test("headless browser URL validation allows public HTTP(S) hosts and rejects private or unsafe destinations", async () => {
  assert.equal(parsePublicWebUrl("https://example.com/path").href, "https://example.com/path");
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(isPublicAddress("2606:4700:4700::1111"), true);
  for (const address of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.4", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "192.0.2.1"]) {
    assert.equal(isPublicAddress(address), false, `${address} must not be treated as public`);
  }
  for (const url of [
    "file:///etc/passwd",
    "http://localhost/",
    "http://127.0.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "https://user:password@example.com/",
    "https://example.com:8443/",
    "https://service.internal/",
  ]) {
    assert.throws(() => parsePublicWebUrl(url), /Only public|Local and private|standard HTTP|Local and single-label/);
  }
  const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
  assert.equal((await assertPublicWebUrl("https://example.com", { lookupHostname: publicLookup })).hostname, "example.com");
  await assert.rejects(assertPublicWebUrl("https://rebind.example.com", {
    lookupHostname: async () => [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.8", family: 4 }],
  }), /local, private, or unsupported/);
});

test("Chromium launch options preserve its sandbox and origin protections and omit application secrets", () => {
  const options = getChromiumLaunchOptions("http://127.0.0.1:43210");
  for (const unsafeFlag of ["--allow-running-insecure-content", "--disable-setuid-sandbox", "--disable-site-isolation-trials", "--disable-web-security", "--no-sandbox", "--no-zygote"]) {
    assert.equal(options.args.includes(unsafeFlag), false, `${unsafeFlag} must not be passed to Chromium`);
  }
  assert.ok(options.args.includes("--proxy-server=http://127.0.0.1:43210"));
  assert.ok(options.args.includes("--proxy-bypass-list=<-loopback>"));
  assert.ok(options.args.includes("--force-webrtc-ip-handling-policy=disable_non_proxied_udp"));
  assert.deepEqual(Object.keys(options.env).sort(), Object.keys(options.env).filter(key => ["FONTCONFIG_PATH", "HOME", "LANG", "LC_ALL", "LD_LIBRARY_PATH", "PATH", "TMPDIR", "TZ"].includes(key)).sort());
  for (const secretKey of ["OPENAI_API_KEY", "DATABASE_CONNECTION_KEY", "SESSION_SECRET", "TEMPAICHAT_API_TOKEN"]) {
    assert.equal(Object.hasOwn(options.env, secretKey), false, `${secretKey} must not be inherited by Chromium`);
  }
  assert.throws(() => getChromiumLaunchOptions("http://example.com:3128"), /isolated loopback proxy/);
});

test("pinned public web proxy rejects private DNS answers and non-read-only methods", async () => {
  const proxy = await createPinnedPublicWebProxy({ lookupHostname: async () => [{ address: "10.0.0.8", family: 4 }] });
  try {
    const requestProxy = (method, target, body = "") => new Promise((resolve, reject) => {
      const request = httpRequest({ hostname: "127.0.0.1", port: new URL(proxy.url).port, method, path: target, headers: body ? { "content-length": String(Buffer.byteLength(body)) } : {} }, response => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", chunk => { body += chunk; });
        response.on("end", () => resolve({ status: response.statusCode, body }));
      });
      request.on("error", reject);
      request.end(body);
    });
    const blocked = await requestProxy("GET", "http://blocked.example/private");
    assert.equal(blocked.status, 403);
    assert.match(blocked.body, /rejected/);
    const methodBlocked = await requestProxy("POST", "http://public.example/submit");
    assert.equal(methodBlocked.status, 405);
    assert.match(methodBlocked.body, /read-only GET and HEAD/);
    const bodyBlocked = await requestProxy("GET", "http://public.example/read", "not-a-read-only-request");
    assert.equal(bodyBlocked.status, 405);
    assert.match(bodyBlocked.body, /Request bodies are not allowed/);
    const connectBlocked = await new Promise((resolve, reject) => {
      const request = httpRequest({ hostname: "127.0.0.1", port: new URL(proxy.url).port, method: "CONNECT", path: "blocked.example:443" });
      request.once("connect", (response, socket) => { socket.destroy(); resolve(response.statusCode); });
      request.once("response", response => { response.resume(); resolve(response.statusCode); });
      request.on("error", reject);
      request.end();
    });
    assert.equal(connectBlocked, 403, "HTTPS tunnels to private DNS answers must be blocked before connecting");
  } finally {
    await proxy.close();
  }
});

test("headless browser cancels a pending launch and closes any browser that starts late", async () => {
  const controller = new AbortController();
  let browserClosed = false;
  const browserLaunch = new Promise(resolve => {
    setTimeout(() => resolve({ async close() { browserClosed = true; } }), 25);
  });
  await assert.rejects(browsePublicPage({ url: "https://example.com/" }, {
    signal: controller.signal,
    lookupHostname: async () => [{ address: "93.184.216.34", family: 4 }],
    browserFactory: () => {
      setTimeout(() => controller.abort(new Error("cancelled for test")), 0);
      return browserLaunch;
    },
  }), /cancelled for test/);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(browserClosed, true, "a late browser launch must be closed after cancellation");
});

test("headless browser returns bounded rendered text, filters local links, and closes request resources", async () => {
  let pageClosed = false;
  let browserClosed = false;
  let downloadedBehavior = "";
  let proxyUrl = "";
  const page = {
    setDefaultNavigationTimeout() {},
    setDefaultTimeout() {},
    async setViewport() {},
    async setBypassServiceWorker() {},
    async setRequestInterception() {},
    on() {},
    async createCDPSession() {
      return { async send(method, options) { if (method === "Page.setDownloadBehavior") downloadedBehavior = options.behavior; } };
    },
    async goto(url) {
      assert.equal(url, "https://example.com/article");
      return { headers: () => ({ "content-type": "text/html; charset=utf-8" }), status: () => 200 };
    },
    async evaluate(_extract, maxCharacters) {
      assert.equal(maxCharacters, 500);
      return {
        title: "Example article",
        description: "A sample page.",
        text: "A".repeat(900),
        truncated: true,
        links: [
          { text: "Public link", url: "https://example.org/more" },
          { text: "Local target", url: "http://127.0.0.1/private" },
        ],
      };
    },
    url() { return "https://example.com/article"; },
    async close() { pageClosed = true; },
  };
  const result = await browsePublicPage({ url: "https://example.com/article", maxCharacters: 500 }, {
    lookupHostname: async () => [{ address: "93.184.216.34", family: 4 }],
    browserFactory: async options => {
      proxyUrl = options.proxyUrl;
      return { newPage: async () => page, async close() { browserClosed = true; } };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.title, "Example article");
  assert.equal(result.text.length, 500);
  assert.equal(result.truncated, true);
  assert.deepEqual(result.links, [{ text: "Public link", url: "https://example.org/more" }]);
  assert.match(result.note, /request-scoped/);
  assert.match(proxyUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(downloadedBehavior, "deny");
  assert.equal(pageClosed, true);
  assert.equal(browserClosed, true);
});
