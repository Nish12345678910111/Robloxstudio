import test from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { createServer as createViteServer } from "vite";
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { onRequest as pagesMiddleware } from "../functions/_middleware.js";

const PAGE_HTML = `<!doctype html><html><head><meta charset="utf-8"></head><body><pre id="result">pending</pre><script type="module" src="/test/fixtures/isolated-worker-harness.js"></script></body></html>`;
const VITE_PATH_PREFIXES = ["/@", "/node_modules/", "/cloudflare-pages/src/", "/test/fixtures/"];

function writeResponse(response, outgoing) {
  outgoing.statusCode = response.status;
  response.headers.forEach((value, key) => outgoing.setHeader(key, value));
  return response.arrayBuffer().then(body => outgoing.end(Buffer.from(body)));
}

test("JavaScript sandbox executes and reports worker failures through the real isolated iframe path", { timeout: 60_000 }, async () => {
  const vite = await createViteServer({
    configFile: false,
    root: process.cwd(),
    base: "/",
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const server = createHttpServer((incoming, outgoing) => {
    const url = new URL(incoming.url || "/", `http://${incoming.headers.host || "127.0.0.1"}`);
    if (VITE_PATH_PREFIXES.some(prefix => url.pathname.startsWith(prefix))) {
      vite.middlewares(incoming, outgoing, () => {
        outgoing.statusCode = 404;
        outgoing.end("Not found");
      });
      return;
    }
    void (async () => {
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const request = new Request(url, {
        method: incoming.method,
        headers: incoming.headers,
        ...(body && !["GET", "HEAD"].includes(incoming.method) ? { body } : {}),
      });
      const response = await pagesMiddleware({
        request,
        env: {},
        next: async () => new Response(PAGE_HTML, { headers: { "content-type": "text/html; charset=utf-8" } }),
      });
      await writeResponse(response, outgoing);
    })().catch(() => {
      if (!outgoing.headersSent) outgoing.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      outgoing.end("Local isolated-worker test server failed.");
    });
  });

  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const executablePath = await chromium.executablePath();
    const libraryPath = "/tmp/al2023/lib";
    browser = await puppeteer.launch({
      executablePath,
      args: chromium.args,
      headless: true,
      env: {
        ...process.env,
        LD_LIBRARY_PATH: [process.env.LD_LIBRARY_PATH, libraryPath].filter(Boolean).join(":"),
      },
    });
    const page = await browser.newPage();
    const consoleMessages = [];
    const sandboxPolicies = [];
    page.on("console", message => consoleMessages.push(message.text()));
    page.on("response", response => {
      if (new URL(response.url()).pathname === "/__nish/sandbox") {
        sandboxPolicies.push(response.headers()["content-security-policy"] || "");
      }
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelector("#result")?.textContent !== "pending", { timeout: 15_000 });

    const outcome = JSON.parse(await page.$eval("#result", element => element.textContent));
    assert.equal(outcome.kind, "success");
    assert.match(outcome.content, /isolated worker output/);
    assert.match(outcome.content, /\"answer\":42/);
    assert.ok(sandboxPolicies.some(policy => /script-src 'unsafe-inline'/.test(policy) && /sandbox allow-scripts/.test(policy)));
    assert.doesNotMatch(consoleMessages.join("\n"), /script-src.*keyword 'none'.*alongside/i);

    const failurePage = await browser.newPage();
    await failurePage.goto(`http://127.0.0.1:${server.address().port}/?code=${encodeURIComponent('throw new Error("intentional isolated-worker failure");')}`, { waitUntil: "domcontentloaded" });
    await failurePage.waitForFunction(() => document.querySelector("#result")?.textContent !== "pending", { timeout: 15_000 });
    const failureOutcome = JSON.parse(await failurePage.$eval("#result", element => element.textContent));
    assert.equal(failureOutcome.kind, "error");
    assert.match(failureOutcome.message, /intentional isolated-worker failure/);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
    await vite.close();
  }
});
