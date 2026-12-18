import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequest } from "../functions/_middleware.js";

const ORIGIN = "https://nishproductions.pages.dev";
const sitemap = readFileSync(new URL("../cloudflare-pages/public/sitemap.xml", import.meta.url), "utf8");
const publishedPaths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => new URL(url).pathname);
const applicationPaths = [
  "/", "/home", "/login", "/cloudphone", "/cloudphone/login", "/cloudphone/signup",
  "/chat", "/chat/login", "/chat/signup", "/nishaichat", "/nishaichat/login", "/nishaichat/signup",
  "/nishaichat/pdf-studio", "/nishaichat/api/web", "/terms", "/privacy", "/user/1000000/chat",
  "/nishdevtools", "/nishdevtools/tool-documents",
];
const pagePaths = [...new Set([...applicationPaths, ...publishedPaths])];

function cspDirectives(value) {
  return new Map(value.split(";").map(part => {
    const [name, ...sources] = part.trim().split(/\s+/);
    return [name, sources];
  }));
}

test("the required site-wide CSP is present on every sitemap and application page", async () => {
  assert.ok(publishedPaths.length > 100, "the sweep includes the published sitemap routes");
  for (const pathname of pagePaths) {
    const response = await onRequest({
      request: new Request(new URL(pathname, ORIGIN)),
      env: { CF_PAGES_BRANCH: "preview" },
      next: async () => new Response("page route test", { headers: { "content-type": "text/html; charset=utf-8" } }),
    });
    assert.equal(response.status, 200, pathname);
    const header = response.headers.get("content-security-policy");
    assert.ok(header, `missing CSP for ${pathname}`);
    const directives = cspDirectives(header);
    assert.deepEqual(directives.get("default-src"), ["'self'"], pathname);
    assert.deepEqual(directives.get("script-src"), ["'self'", "https://cdn.jsdelivr.net", "https://juvenilechoice.com"], pathname);
    assert.deepEqual(directives.get("style-src"), ["'self'", "'unsafe-inline'"], pathname);
    assert.deepEqual(directives.get("img-src"), ["'self'", "data:", "https:", "blob:"], pathname);
    assert.deepEqual(directives.get("font-src"), ["'self'", "data:"], pathname);
    assert.deepEqual(directives.get("media-src"), ["'self'", "data:", "blob:", "https:"], pathname);
    assert.deepEqual(directives.get("worker-src"), ["'self'", "blob:", "https://cdn.jsdelivr.net", "https://tessdata.projectnaptha.com"], pathname);
    assert.deepEqual(directives.get("frame-ancestors"), ["'self'"], pathname);
    assert.deepEqual(directives.get("object-src"), ["'none'"], pathname);
    assert.deepEqual(directives.get("frame-src"), ["'self'", "blob:", "https:"], pathname);
    assert.deepEqual(directives.get("connect-src"), ["'self'", "https:"], pathname);
    assert.deepEqual(directives.get("base-uri"), ["'self'"], pathname);
    assert.deepEqual(directives.get("form-action"), ["'self'"], pathname);
    assert.doesNotMatch(directives.get("script-src").join(" "), /unsafe-inline|unsafe-eval/);
  }
});

test("isolated run and inert preview documents have separate sandbox-only response CSPs", async () => {
  const source = "<!doctype html><script>parent.postMessage('isolated','*')</script>";
  const request = new Request(`${ORIGIN}/__nish/sandbox?mode=run`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ document: source }),
  });
  let forwarded = false;
  const response = await onRequest({
    request,
    env: { CF_PAGES_BRANCH: "preview" },
    next: async () => { forwarded = true; return new Response("unexpected"); },
  });
  assert.equal(forwarded, false);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), source);
  const runPolicy = cspDirectives(response.headers.get("content-security-policy"));
  assert.deepEqual(runPolicy.get("default-src"), ["'none'"]);
  assert.ok(runPolicy.get("script-src").includes("'unsafe-inline'"));
  assert.ok(runPolicy.get("script-src").includes("'unsafe-eval'"));
  assert.ok(runPolicy.get("script-src").includes("https://cdn.jsdelivr.net"));
  assert.deepEqual(runPolicy.get("style-src"), ["'unsafe-inline'"]);
  assert.deepEqual(runPolicy.get("img-src"), ["data:", "blob:"]);
  assert.deepEqual(runPolicy.get("media-src"), ["data:", "blob:"]);
  assert.deepEqual(runPolicy.get("font-src"), ["data:"]);
  assert.deepEqual(runPolicy.get("frame-ancestors"), ["'self'"]);
  assert.deepEqual(runPolicy.get("sandbox"), ["allow-scripts", "allow-forms"]);
  assert.deepEqual(runPolicy.get("frame-src"), ["'none'"]);
  assert.deepEqual(runPolicy.get("connect-src"), ["https://cdn.jsdelivr.net", "https://tessdata.projectnaptha.com"]);
  assert.deepEqual(runPolicy.get("worker-src"), ["blob:", "https://cdn.jsdelivr.net", "https://tessdata.projectnaptha.com"]);
  assert.deepEqual(runPolicy.get("form-action"), ["'none'"]);
  assert.deepEqual(runPolicy.get("base-uri"), ["'none'"]);
  assert.deepEqual(runPolicy.get("object-src"), ["'none'"]);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("cross-origin-embedder-policy"), "credentialless");
  assert.equal(response.headers.get("x-frame-options"), null, "the sandboxed opaque-origin response uses its self-only frame-ancestors policy instead");

  const preview = await onRequest({
    request: new Request(`${ORIGIN}/__nish/sandbox?mode=preview`),
    env: { CF_PAGES_BRANCH: "preview" },
    next: async () => new Response("unexpected"),
  });
  const previewPolicy = cspDirectives(preview.headers.get("content-security-policy"));
  assert.deepEqual(previewPolicy.get("script-src"), ["'none'"]);
  assert.deepEqual(previewPolicy.get("sandbox"), ["allow-forms"]);
  assert.deepEqual(previewPolicy.get("connect-src"), ["'none'"]);
  assert.deepEqual(previewPolicy.get("worker-src"), ["'none'"]);
  assert.deepEqual(previewPolicy.get("form-action"), ["'none'"]);
  assert.deepEqual(previewPolicy.get("base-uri"), ["'none'"]);
  assert.deepEqual(previewPolicy.get("object-src"), ["'none'"]);
});
