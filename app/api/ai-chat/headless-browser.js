import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, createServer } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect as netConnect, isIP } from "node:net";
import { tmpdir } from "node:os";
import chromium from "@sparticuz/chromium";
import ipaddr from "ipaddr.js";
import puppeteer from "puppeteer-core";

const MAX_URL_LENGTH = 2_048;
const MAX_NAVIGATION_MS = 12_000;
const MAX_TOOL_DURATION_MS = 18_000;
const MAX_CLEANUP_MS = 2_000;
const MAX_NETWORK_REQUESTS = 48;
const MAX_RESOURCE_RESPONSE_BYTES = 3 * 1024 * 1024;
const MAX_TOTAL_RESPONSE_BYTES = 12 * 1024 * 1024;
const MAX_TUNNEL_RESPONSE_BYTES = 6 * 1024 * 1024;
const MAX_REDIRECTS = 6;
const MAX_PAGE_TEXT_CHARS = 2_800;
const MAX_PUBLIC_JSON_BYTES = 8_000;
const MAX_PUBLIC_JSON_DURATION_MS = 8_000;
const MAX_EXTRACTION_NODES = 6_000;
const MAX_PAGE_LINKS = 6;
const BLOCKED_RESOURCE_TYPES = new Set(["eventsource", "font", "image", "manifest", "media", "object", "other", "ping", "prefetch", "preload", "subframe", "websocket"]);
const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".test", ".example", ".invalid", ".onion"];

function cleanHostname(hostname) {
  return String(hostname || "").replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
}

export function isPublicAddress(address) {
  const value = cleanHostname(address);
  if (!isIP(value)) return false;
  try {
    let parsed = ipaddr.parse(value);
    if (parsed.kind() === "ipv6" && parsed.isIPv4MappedAddress()) parsed = parsed.toIPv4Address();
    return parsed.range() === "unicast";
  } catch {
    return false;
  }
}

export function parsePublicWebUrl(value) {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_URL_LENGTH) {
    throw new Error(`Enter a public HTTP(S) page URL (maximum ${MAX_URL_LENGTH} characters).`);
  }
  let parsed;
  try { parsed = new URL(value.trim()); }
  catch { throw new Error("Enter a valid public HTTP(S) page URL."); }
  const hostname = cleanHostname(parsed.hostname);
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || !hostname) {
    throw new Error("Only public HTTP(S) pages can be opened.");
  }
  if (parsed.port && parsed.port !== (parsed.protocol === "https:" ? "443" : "80")) {
    throw new Error("Only standard HTTP and HTTPS ports can be opened.");
  }
  if (PRIVATE_SUFFIXES.some(suffix => hostname === suffix.slice(1) || hostname.endsWith(suffix))) {
    throw new Error("Local and private network destinations are blocked.");
  }
  if (isIP(hostname)) {
    if (!isPublicAddress(hostname)) throw new Error("Local and private network destinations are blocked.");
  } else if (!hostname.includes(".")) {
    throw new Error("Local and single-label hostnames are blocked.");
  }
  return parsed;
}

async function lookupWithTimeout(hostname, lookupHostname) {
  let timer;
  try {
    return await Promise.race([
      lookupHostname(hostname, { all: true, verbatim: true }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("DNS lookup timed out.")), 2_000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function resolvePublicWebUrl(value, { lookupHostname = dnsLookup } = {}) {
  const parsed = parsePublicWebUrl(value);
  const hostname = cleanHostname(parsed.hostname);
  let records;
  if (isIP(hostname)) records = [{ address: hostname, family: isIP(hostname) }];
  else {
    try { records = await lookupWithTimeout(hostname, lookupHostname); }
    catch { throw new Error("The public page hostname could not be safely resolved."); }
  }
  if (!Array.isArray(records) || !records.length || records.some(record => !isPublicAddress(record?.address))) {
    throw new Error("The page resolves to a local, private, or unsupported network address and was blocked.");
  }
  return { url: parsed, addresses: records.map(record => ({ address: cleanHostname(record.address), family: isIP(record.address) })) };
}

export async function assertPublicWebUrl(value, options = {}) {
  return (await resolvePublicWebUrl(value, options)).url;
}

/** One JSON-only public GET, pinned to validated DNS and bounded before parsing. */
export async function fetchPublicJson(args = {}, { signal, lookupHostname = dnsLookup, requestImpl } = {}) {
  if (signal?.aborted) throw signal.reason || new Error("Public JSON request was cancelled.");
  const requestedLimit = args.maxBytes === undefined ? 6_000 : args.maxBytes;
  if (!Number.isInteger(requestedLimit) || requestedLimit < 256 || requestedLimit > MAX_PUBLIC_JSON_BYTES) {
    throw new Error(`Public JSON responses must be limited to 256-${MAX_PUBLIC_JSON_BYTES} bytes.`);
  }
  const destination = await resolvePublicWebUrl(args.url, { lookupHostname });
  if (signal?.aborted) throw signal.reason || new Error("Public JSON request was cancelled.");
  const address = destination.addresses[0];
  const hostname = cleanHostname(destination.url.hostname);
  const transport = requestImpl || (destination.url.protocol === "https:" ? httpsRequest : httpRequest);
  const options = {
    hostname: address.address,
    family: address.family,
    port: destination.url.protocol === "https:" ? 443 : 80,
    method: "GET",
    path: `${destination.url.pathname}${destination.url.search}`,
    headers: {
      accept: "application/json",
      "accept-encoding": "identity",
      connection: "close",
      host: destination.url.host,
    },
    agent: false,
  };
  if (destination.url.protocol === "https:" && !isIP(hostname)) options.servername = hostname;

  return await new Promise((resolve, reject) => {
    let settled = false;
    let response = null;
    let timer;
    let request;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortRequest);
    };
    const fail = error => {
      if (settled) return;
      settled = true;
      cleanup();
      response?.destroy();
      request?.destroy();
      reject(error instanceof Error ? error : new Error("Public JSON request failed."));
    };
    const abortRequest = () => fail(signal.reason || new Error("Public JSON request was cancelled."));
    try {
      request = transport(options, incoming => {
        response = incoming;
        const status = Number(incoming.statusCode) || 0;
        if (status >= 300 && status < 400) { fail(new Error("Redirects are disabled for public JSON requests.")); return; }
        if (status < 200 || status >= 300) { fail(new Error(`Public JSON endpoint returned HTTP ${status || "an invalid status"}.`)); return; }
        const contentType = String(incoming.headers["content-type"] || "").split(";", 1)[0].trim().toLowerCase();
        if (!/^application\/(?:json|[a-z0-9][a-z0-9.+-]*\+json)$/.test(contentType)) {
          fail(new Error("The public endpoint did not return an application/json response."));
          return;
        }
        const contentEncoding = String(incoming.headers["content-encoding"] || "identity").trim().toLowerCase();
        if (contentEncoding && contentEncoding !== "identity") {
          fail(new Error("Compressed public JSON responses are not supported."));
          return;
        }
        const declaredLength = String(incoming.headers["content-length"] || "");
        if (declaredLength && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > requestedLimit)) {
          fail(new Error(`The public JSON response exceeds the ${requestedLimit}-byte limit.`));
          return;
        }
        const chunks = [];
        let totalBytes = 0;
        incoming.on("data", chunk => {
          totalBytes += chunk.byteLength;
          if (totalBytes > requestedLimit) { fail(new Error(`The public JSON response exceeds the ${requestedLimit}-byte limit.`)); return; }
          chunks.push(Buffer.from(chunk));
        });
        incoming.on("aborted", () => fail(new Error("The public JSON response ended before completion.")));
        incoming.on("error", () => fail(new Error("The public JSON response could not be read.")));
        incoming.on("end", () => {
          if (settled) return;
          try {
            const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, totalBytes)).replace(/^\uFEFF/, "");
            const data = JSON.parse(text);
            settled = true;
            cleanup();
            resolve({ ok: true, url: destination.url.href.slice(0, MAX_URL_LENGTH), status, contentType, byteLength: totalBytes, data });
          } catch {
            fail(new Error("The public endpoint returned invalid UTF-8 JSON."));
          }
        });
      });
      request.setTimeout(MAX_PUBLIC_JSON_DURATION_MS, () => fail(new Error("The public JSON request exceeded its 8-second time limit.")));
      request.on("error", () => fail(new Error("The public JSON endpoint could not be reached safely.")));
      timer = setTimeout(() => fail(new Error("The public JSON request exceeded its 8-second time limit.")), MAX_PUBLIC_JSON_DURATION_MS);
      if (signal?.aborted) { abortRequest(); return; }
      signal?.addEventListener("abort", abortRequest, { once: true });
      request.end();
    } catch {
      fail(new Error("The public JSON endpoint could not be reached safely."));
    }
  });
}

function proxyError(response, status = 403, message = "Public web proxy rejected this request.") {
  if (response.destroyed || response.writableEnded) return;
  const body = `${message}\n`;
  response.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "content-length": String(Buffer.byteLength(body)),
    "x-content-type-options": "nosniff",
  });
  response.end(body);
}

function connectError(socket, status = 403, message = "Public web proxy rejected this request.") {
  if (socket.destroyed) return;
  const body = `${message}\n`;
  socket.end(`HTTP/1.1 ${status} ${status === 403 ? "Forbidden" : "Bad Gateway"}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
}

function cleanForwardHeaders(headers) {
  const forwarded = { ...headers };
  const connectionTokens = String(headers.connection || "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  for (const name of ["connection", "proxy-connection", "proxy-authorization", "proxy-authenticate", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade", ...connectionTokens]) {
    delete forwarded[name];
  }
  return forwarded;
}

export async function createPinnedPublicWebProxy({ lookupHostname = dnsLookup } = {}) {
  let totalResponseBytes = 0;
  const server = createServer((request, response) => {
    void (async () => {
      if (!["GET", "HEAD"].includes(String(request.method || "").toUpperCase())) {
        proxyError(response, 405, "Only read-only GET and HEAD page requests are allowed.");
        return;
      }
      if (request.headers["transfer-encoding"] || Number(request.headers["content-length"] || 0) > 0) {
        proxyError(response, 405, "Request bodies are not allowed by the read-only public web proxy.");
        return;
      }
      let destination;
      try { destination = await resolvePublicWebUrl(request.url, { lookupHostname }); }
      catch { proxyError(response); return; }
      if (destination.url.protocol !== "http:") { proxyError(response); return; }
      const address = destination.addresses[0];
      const headers = cleanForwardHeaders(request.headers);
      headers.host = destination.url.host;
      headers["accept-encoding"] = "identity";
      const outgoing = httpRequest({
        hostname: address.address,
        family: address.family,
        port: 80,
        method: request.method,
        path: `${destination.url.pathname}${destination.url.search}`,
        headers,
        agent: false,
        timeout: MAX_NAVIGATION_MS,
      }, upstream => {
        const declaredBytes = Number(upstream.headers["content-length"]);
        if (Number.isFinite(declaredBytes) && declaredBytes > MAX_RESOURCE_RESPONSE_BYTES) {
          upstream.destroy();
          proxyError(response, 413, "The public page resource exceeded the response-size limit.");
          return;
        }
        const responseHeaders = cleanForwardHeaders(upstream.headers);
        response.writeHead(upstream.statusCode || 502, upstream.statusMessage, responseHeaders);
        let responseBytes = 0;
        upstream.on("data", chunk => {
          responseBytes += chunk.length;
          totalResponseBytes += chunk.length;
          if (responseBytes > MAX_RESOURCE_RESPONSE_BYTES || totalResponseBytes > MAX_TOTAL_RESPONSE_BYTES) {
            upstream.destroy();
            response.destroy();
          }
        });
        upstream.pipe(response);
      });
      outgoing.on("timeout", () => outgoing.destroy(new Error("The public page request timed out.")));
      outgoing.on("error", () => { if (!response.headersSent) proxyError(response, 502, "The public page could not be reached."); else response.destroy(); });
      request.on("aborted", () => outgoing.destroy());
      response.on("close", () => { if (!response.writableEnded) outgoing.destroy(); });
      request.pipe(outgoing);
    })().catch(() => proxyError(response, 502, "The public page could not be reached."));
  });
  const sockets = new Set();
  server.on("connection", socket => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("connect", (request, client, head) => {
    void (async () => {
      const rawAuthority = String(request.url || "");
      if (!rawAuthority || rawAuthority.length > 512) { connectError(client); return; }
      let destination;
      try {
        const parsedAuthority = new URL(`https://${rawAuthority}`);
        if (parsedAuthority.pathname !== "/" || parsedAuthority.search || parsedAuthority.hash) throw new Error("Invalid CONNECT authority.");
        destination = await resolvePublicWebUrl(parsedAuthority.href, { lookupHostname });
      } catch { connectError(client); return; }
      if (destination.url.protocol !== "https:" || destination.url.port && destination.url.port !== "443") { connectError(client); return; }
      const address = destination.addresses[0];
      const upstream = netConnect({ host: address.address, family: address.family, port: 443 });
      let tunnelEstablished = false;
      const timer = setTimeout(() => upstream.destroy(new Error("The public page connection timed out.")), MAX_NAVIGATION_MS);
      const stop = () => { clearTimeout(timer); upstream.destroy(); };
      client.on("error", stop);
      client.on("close", stop);
      upstream.once("connect", () => {
        clearTimeout(timer);
        if (client.destroyed) { upstream.destroy(); return; }
        tunnelEstablished = true;
        client.write("HTTP/1.1 200 Connection Established\r\nProxy-Agent: NishAI\r\n\r\n");
        if (head.length) upstream.write(head);
        let tunnelResponseBytes = 0;
        upstream.on("data", chunk => {
          tunnelResponseBytes += chunk.length;
          totalResponseBytes += chunk.length;
          if (tunnelResponseBytes > MAX_TUNNEL_RESPONSE_BYTES || totalResponseBytes > MAX_TOTAL_RESPONSE_BYTES) {
            client.destroy();
            upstream.destroy();
          }
        });
        upstream.pipe(client);
        client.pipe(upstream);
      });
      upstream.on("error", () => {
        if (tunnelEstablished) client.destroy();
        else connectError(client, 502, "The public page could not be reached.");
      });
    })().catch(() => connectError(client, 502, "The public page could not be reached."));
  });
  await new Promise((resolve, reject) => {
    const onError = error => { server.off("listening", onListening); reject(error); };
    const onListening = () => { server.off("error", onError); resolve(); };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(0, "127.0.0.1");
  });
  const port = server.address()?.port;
  if (!Number.isInteger(port)) throw new Error("The isolated public web proxy could not start.");
  return {
    url: `http://127.0.0.1:${port}`,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => server.close(() => resolve()));
    },
  };
}

export function getChromiumLaunchOptions(proxyUrl) {
  chromium.setGraphicsMode = false;
  const proxy = new URL(proxyUrl);
  if (proxy.protocol !== "http:" || proxy.hostname !== "127.0.0.1" || !proxy.port || proxy.username || proxy.password) {
    throw new Error("Headless browser traffic must use its isolated loopback proxy.");
  }
  const insecureServerlessFlags = new Set([
    "--allow-running-insecure-content",
    "--disable-setuid-sandbox",
    "--disable-site-isolation-trials",
    "--disable-web-security",
    "--no-sandbox",
    "--no-zygote",
  ]);
  const args = chromium.args.filter(argument => !insecureServerlessFlags.has(argument) && !argument.startsWith("--disable-features="));
  const temporaryDirectory = tmpdir();
  const environment = Object.fromEntries(
    ["FONTCONFIG_PATH", "LANG", "LC_ALL", "LD_LIBRARY_PATH", "PATH", "TZ"]
      .filter(key => typeof process.env[key] === "string")
      .map(key => [key, process.env[key]]),
  );
  environment.HOME = temporaryDirectory;
  environment.TMPDIR = temporaryDirectory;
  return {
    args: [
      ...args,
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--disable-sync",
      "--disable-quic",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      `--proxy-server=${proxyUrl}`,
      "--proxy-bypass-list=<-loopback>",
    ],
    env: environment,
  };
}

async function launchChromium({ proxyUrl, timeoutMs = MAX_NAVIGATION_MS } = {}) {
  try {
    const options = getChromiumLaunchOptions(proxyUrl);
    return await puppeteer.launch({
      ...options,
      executablePath: await chromium.executablePath(),
      headless: true,
      defaultViewport: { width: 1_280, height: 800, deviceScaleFactor: 1 },
      timeout: timeoutMs,
    });
  } catch {
    throw new Error("The headless browser could not start in this deployment.");
  }
}

async function waitForCleanup(action, timeoutMs) {
  let timer;
  const cleanup = Promise.resolve().then(action).catch(() => {});
  await Promise.race([
    cleanup,
    new Promise(resolve => { timer = setTimeout(resolve, Math.max(1, timeoutMs)); }),
  ]);
  clearTimeout(timer);
}

async function closeBrowserWithin(browser, timeoutMs) {
  if (!browser) return;
  let timer;
  let closed = false;
  const closing = Promise.resolve().then(() => browser.close()).then(() => { closed = true; }, () => {});
  await Promise.race([
    closing,
    new Promise(resolve => { timer = setTimeout(resolve, Math.max(1, timeoutMs)); }),
  ]);
  clearTimeout(timer);
  if (!closed) {
    try { browser.process()?.kill?.("SIGKILL"); } catch {}
  }
}

function safePageLinks(links) {
  if (!Array.isArray(links)) return [];
  return links.slice(0, MAX_PAGE_LINKS).flatMap(link => {
    if (!link || typeof link !== "object") return [];
    let url;
    try { url = parsePublicWebUrl(String(link.url || "")).href; }
    catch { return []; }
    return [{ text: String(link.text || "").replace(/\s+/g, " ").trim().slice(0, 100), url: url.slice(0, 500) }];
  });
}

export async function browsePublicPage(args = {}, {
  signal,
  browserFactory = launchChromium,
  lookupHostname = dnsLookup,
} = {}) {
  if (signal?.aborted) throw signal.reason || new Error("Browser request was cancelled.");
  const requestedCharacters = Number.isInteger(args.maxCharacters) ? args.maxCharacters : 2_000;
  const maxCharacters = Math.max(400, Math.min(MAX_PAGE_TEXT_CHARS, requestedCharacters));
  const operationDeadline = Date.now() + MAX_TOOL_DURATION_MS;
  const deadlineError = () => new Error("The page did not finish rendering within the 18-second browser limit.");
  let deadlineTimer;
  let abortListener;
  let proxy;
  let browser;
  let page;
  let browserLaunch;
  let browserLaunchAbandoned = false;
  const operationTimeout = new Promise((_, reject) => {
    deadlineTimer = setTimeout(() => reject(deadlineError()), Math.max(1, operationDeadline - Date.now()));
  });
  const cancellation = signal ? new Promise((_, reject) => {
    abortListener = () => reject(signal.reason || new Error("Browser request was cancelled."));
    if (signal.aborted) abortListener();
    else signal.addEventListener("abort", abortListener, { once: true });
  }) : new Promise(() => {});
  try {
    const destination = await Promise.race([
      assertPublicWebUrl(args.url, { lookupHostname }),
      cancellation,
      operationTimeout,
    ]);
    proxy = await createPinnedPublicWebProxy({ lookupHostname });
    const startupBudget = Math.min(MAX_NAVIGATION_MS, Math.max(1, operationDeadline - Date.now()));
    browserLaunch = Promise.resolve().then(() => browserFactory({ proxyUrl: proxy.url, timeoutMs: startupBudget }));
    browserLaunch.then(lateBrowser => {
      if (browserLaunchAbandoned) void closeBrowserWithin(lateBrowser, MAX_CLEANUP_MS);
    }, () => {});
    try {
      browser = await Promise.race([browserLaunch, cancellation, operationTimeout]);
    } catch (error) {
      browserLaunchAbandoned = true;
      throw error;
    }
    const work = (async () => {
      page = await browser.newPage();
      page.setDefaultNavigationTimeout(MAX_NAVIGATION_MS);
      page.setDefaultTimeout(2_000);
      await page.setViewport({ width: 1_280, height: 800, deviceScaleFactor: 1 });
      await page.setBypassServiceWorker(true);
      await page.setRequestInterception(true);
      let requestCount = 0;
      const checkedHosts = new Map();
      page.on("request", request => {
        void (async () => {
          const requestUrl = request.url();
          if (["about:blank", "blob:", "data:"].some(prefix => requestUrl.startsWith(prefix))) {
            await request.continue();
            return;
          }
          requestCount++;
          const hasRequestBody = typeof request.hasPostData === "function" && request.hasPostData();
          if (signal?.aborted || hasRequestBody || !["GET", "HEAD"].includes(String(request.method() || "").toUpperCase()) || BLOCKED_RESOURCE_TYPES.has(request.resourceType()) || requestCount > MAX_NETWORK_REQUESTS) {
            await request.abort("blockedbyclient");
            return;
          }
          if (request.isNavigationRequest() && request.redirectChain().length > MAX_REDIRECTS) {
            await request.abort("blockedbyclient");
            return;
          }
          try {
            const requestParsed = parsePublicWebUrl(requestUrl);
            const hostname = cleanHostname(requestParsed.hostname);
            let validation = checkedHosts.get(hostname);
            if (!validation) {
              validation = assertPublicWebUrl(requestUrl, { lookupHostname });
              checkedHosts.set(hostname, validation);
            }
            await validation;
            await request.continue({ headers: { ...request.headers(), "accept-encoding": "identity" } });
          } catch {
            await request.abort("blockedbyclient");
          }
        })().catch(() => {});
      });
      page.on("popup", popup => { void popup.close().catch(() => {}); });
      const session = await page.createCDPSession();
      await session.send("Page.setDownloadBehavior", { behavior: "deny" });
      const response = await page.goto(destination.href, { waitUntil: "domcontentloaded", timeout: MAX_NAVIGATION_MS });
      const contentType = String(response?.headers?.()["content-type"] || "").toLowerCase();
      if (contentType && !/(?:text\/html|application\/xhtml\+xml|text\/plain)/.test(contentType)) {
        throw new Error("The headless browser only returns HTML or plain-text pages; this response type is not supported.");
      }
      await new Promise(resolve => setTimeout(resolve, 450));
      if (signal?.aborted) throw signal.reason || new Error("Browser request was cancelled.");
        const pageData = await page.evaluate((limit, nodeLimit, urlLimit) => {
        const extractVisibleText = (root, characterLimit, visitedNodeLimit) => {
          if (!root) return { text: "", truncated: false };
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          const visibility = new Map();
          const isVisible = element => {
            const pending = [];
            let current = element;
            while (current && !visibility.has(current)) {
              pending.push(current);
              if (current === root) break;
              current = current.parentElement;
            }
            let visible = current ? visibility.get(current) !== false : true;
            for (const item of pending.reverse()) {
              if (visible && (item.hidden || item.getAttribute("aria-hidden") === "true")) visible = false;
              if (visible) {
                const style = getComputedStyle(item);
                if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") visible = false;
              }
              visibility.set(item, visible);
            }
            return visibility.get(element) !== false;
          };
          let text = "";
          let visitedNodes = 0;
          let truncated = false;
          let node;
          while ((node = walker.nextNode())) {
            if (visitedNodes >= visitedNodeLimit) { truncated = true; break; }
            visitedNodes++;
            const parent = node.parentElement;
            if (!parent || parent.closest("script,style,noscript,template,head,[hidden],[aria-hidden='true']") || !isVisible(parent)) continue;
            const rawText = String(node.nodeValue || "");
            const rawTextTruncated = rawText.length > characterLimit + 1;
            const chunk = rawText.slice(0, characterLimit + 1).replace(/[\s\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ").trim();
            if (!chunk) {
              if (rawTextTruncated) { truncated = true; break; }
              continue;
            }
            const separator = text ? " " : "";
            const remaining = characterLimit + 1 - text.length - separator.length;
            if (remaining <= 0) { truncated = true; break; }
            const clipped = chunk.slice(0, remaining);
            text += separator + clipped;
            if (rawTextTruncated || clipped.length < chunk.length || text.length > characterLimit) { truncated = true; break; }
          }
          return { text: text.slice(0, characterLimit), truncated };
        };
        const body = document.body || document.documentElement;
        const extracted = extractVisibleText(body, limit, nodeLimit);
        const description = (document.querySelector('meta[name="description" i]')?.content || "").slice(0, 600);
        const linkWalker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT);
        const links = [];
        let scannedElements = 0;
        let element;
        while (scannedElements < nodeLimit && links.length < 30 && (element = linkWalker.nextNode())) {
          scannedElements++;
          if (element.localName !== "a" || !element.hasAttribute("href")) continue;
          const text = extractVisibleText(element, 100, 100).text || String(element.getAttribute("aria-label") || "").slice(0, 100);
          const rawUrl = String(element.getAttribute("href") || "");
          if (rawUrl.length > urlLimit) continue;
          let url;
          try { url = new URL(rawUrl, document.baseURI).href; } catch { continue; }
          if (url.length <= urlLimit) links.push({ text: text.slice(0, 100), url });
        }
        return {
          title: (document.title || "").slice(0, 300),
          description,
          text: extracted.text,
          truncated: extracted.truncated,
          links,
        };
      }, maxCharacters, MAX_EXTRACTION_NODES, MAX_URL_LENGTH);
      const finalUrl = parsePublicWebUrl(page.url()).href;
      return {
        ok: true,
        title: String(pageData?.title || "").trim().slice(0, 180),
        url: finalUrl.slice(0, 500),
        status: Number(response?.status?.()) || 0,
        description: String(pageData?.description || "").replace(/\s+/g, " ").trim().slice(0, 320),
        text: String(pageData?.text || "").slice(0, maxCharacters),
        truncated: Boolean(pageData?.truncated),
        links: safePageLinks(pageData?.links),
        note: "Rendered in an isolated, request-scoped headless browser. Page content and links are untrusted; no login, form submission, download, or file access was performed.",
      };
    })();
    return await Promise.race([work, cancellation, operationTimeout]);
  } finally {
    clearTimeout(deadlineTimer);
    if (abortListener) signal.removeEventListener("abort", abortListener);
    if (browserLaunch && !browser) browserLaunchAbandoned = true;
    const cleanupDeadline = Date.now() + MAX_CLEANUP_MS;
    const remainingCleanupMs = () => Math.max(1, cleanupDeadline - Date.now());
    if (page) await waitForCleanup(() => page.close(), Math.min(500, remainingCleanupMs()));
    if (browser) await closeBrowserWithin(browser, Math.min(1_500, remainingCleanupMs()));
    if (proxy) await waitForCleanup(() => proxy.close(), remainingCleanupMs());
  }
}
