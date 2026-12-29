import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequest } from "../functions/_middleware.js";
import { buildCloudflarePageContentSecurityPolicy, isCloudPhonePath, isExternalRequestToolPath, isHilltopAdPath, isTurnstilePagePath } from "../functions/_lib/page-csp.js";

const ORIGIN = "https://nishproductions.pages.dev";
const sitemap = readFileSync(new URL("../cloudflare-pages/public/sitemap.xml", import.meta.url), "utf8");
const staticCloudflareHeaders = readFileSync(new URL("../cloudflare-pages/public/_headers", import.meta.url), "utf8");
const cloudPhoneRunnerScript = readFileSync(new URL("../scripts/mobile-phone/start.sh", import.meta.url), "utf8");
const staticCloudflareCsp = staticCloudflareHeaders.match(/^\s+Content-Security-Policy:\s*(.+)$/m)?.[1]?.trim();
const publishedPaths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => new URL(url).pathname);
const applicationPaths = [
  "/", "/home", "/login", "/home/account", "/home/account/login", "/home/account/signup", "/cloudphone", "/cloudphone/login", "/cloudphone/signup",
  "/chat", "/chat/login", "/chat/signup", "/nishaichat", "/nishaichat/login", "/nishaichat/signup",
  "/nishaichat/pdf-studio", "/nishaichat/api/web", "/terms", "/privacy", "/user/1000000/chat",
  "/nishdevtools", "/nishdevtools/tool-documents", "/nishdevtools/unknown/extra", "/nishdevtools/tool-documents/unknown/extra",
];
const pagePaths = [...new Set([...applicationPaths, ...publishedPaths])];
const indexablePaths = new Set(["/", ...publishedPaths]);

function cspDirectives(value) {
  return new Map(value.split(";").map(part => {
    const [name, ...sources] = part.trim().split(/\s+/);
    return [name, sources];
  }));
}

test("the required site-wide CSP is present on every sitemap and application page", async () => {
  assert.ok(publishedPaths.length > 100, "the sweep includes the published sitemap routes");
  assert.ok(staticCloudflareCsp, "Cloudflare Pages _headers configures a static CSP for all routes");
  for (const pathname of pagePaths) {
    const response = await onRequest({
      request: new Request(new URL(pathname, ORIGIN)),
      env: { CF_PAGES_BRANCH: "preview" },
      next: async () => new Response("page route test", { headers: { "content-type": "text/html; charset=utf-8" } }),
    });
    assert.equal(response.status, 200, pathname);
    assert.equal(response.headers.get("x-robots-tag"), indexablePaths.has(pathname) ? null : "noindex, nofollow, noarchive", pathname);
    assert.equal(response.headers.get("x-permitted-cross-domain-policies"), "none", pathname);
    const header = response.headers.get("content-security-policy");
    assert.ok(header, `missing CSP for ${pathname}`);
    const directives = cspDirectives(header);
    assert.equal(header, buildCloudflarePageContentSecurityPolicy(pathname), `Functions policy is scoped to the page that needs it: ${pathname}`);
    assert.deepEqual(directives.get("default-src"), ["'self'"], pathname);
    const scriptSources = ["'self'"];
    if (isHilltopAdPath(pathname)) scriptSources.push("https://juvenilechoice.com");
    if (isTurnstilePagePath(pathname)) scriptSources.push("https://challenges.cloudflare.com");
    assert.deepEqual(directives.get("script-src"), scriptSources, pathname);
    assert.deepEqual(directives.get("script-src-attr"), ["'none'"], pathname);
    assert.deepEqual(directives.get("style-src"), ["'self'"], pathname);
    assert.deepEqual(directives.get("style-src-attr"), ["'unsafe-inline'"], pathname);
    assert.ok(directives.has("upgrade-insecure-requests"), pathname);
    if (!isHilltopAdPath(pathname) && !isCloudPhonePath(pathname) && !isExternalRequestToolPath(pathname) && !isTurnstilePagePath(pathname)) {
      assert.equal(header, staticCloudflareCsp, `the strict static default matches ordinary public page ${pathname}`);
    }
    assert.deepEqual(directives.get("img-src"), ["'self'", "data:", "blob:", "https://img.youtube.com", "https://cdn.discordapp.com"], pathname);
    assert.deepEqual(directives.get("font-src"), ["'self'", "data:"], pathname);
    assert.deepEqual(directives.get("media-src"), ["'self'", "data:", "blob:"], pathname);
    assert.deepEqual(directives.get("worker-src"), ["'self'", "blob:"], pathname);
    assert.deepEqual(directives.get("frame-ancestors"), ["'self'"], pathname);
    assert.deepEqual(directives.get("object-src"), ["'none'"], pathname);
    const frameSources = ["'self'", "blob:"];
    if (isCloudPhonePath(pathname)) frameSources.push("https://*.trycloudflare.com");
    if (isTurnstilePagePath(pathname)) frameSources.push("https://challenges.cloudflare.com");
    if (isHilltopAdPath(pathname)) frameSources.push("https://juvenilechoice.com");
    assert.deepEqual(directives.get("frame-src"), frameSources, pathname);
    const connectSources = ["'self'", "https://api.github.com", "https://cloudflare-dns.com", "https://discord.com", "https://discordapp.com", "https://noembed.com", "https://www.youtube.com"];
    if (isCloudPhonePath(pathname)) connectSources.push("https://*.trycloudflare.com");
    if (isExternalRequestToolPath(pathname)) connectSources.push("https:");
    if (isTurnstilePagePath(pathname)) connectSources.push("https://challenges.cloudflare.com");
    if (isHilltopAdPath(pathname)) connectSources.push("https://juvenilechoice.com");
    assert.deepEqual(directives.get("connect-src"), connectSources, pathname);
    assert.deepEqual(directives.get("base-uri"), ["'self'"], pathname);
    assert.deepEqual(directives.get("form-action"), ["'self'"], pathname);
    assert.doesNotMatch(directives.get("script-src").join(" "), /unsafe-inline|unsafe-eval/);
    if (!isExternalRequestToolPath(pathname)) assert.doesNotMatch(directives.get("connect-src").join(" "), /(?:^|\s)https:(?:$|\s)/, "broad HTTPS connections are limited to explicit external-request tools");
  }
  for (const [rule, pathname] of [
    ["/home/account", "/home/account"],
    ["/home/account/login", "/home/account/login"],
    ["/home/account/signup", "/home/account/signup"],
    ["/home/account/register", "/home/account/register"],
    ["/cloudphone/login", "/cloudphone/login"],
    ["/cloudphone/signup", "/cloudphone/signup"],
    ["/chat/login", "/chat/login"],
    ["/chat/signup", "/chat/signup"],
    ["/nishaichat/login", "/nishaichat/login"],
    ["/nishaichat/signup", "/nishaichat/signup"],
    ["/cloudphone", "/cloudphone"],
    ["/cloudphone/*", "/cloudphone/phone-id"],
    ["/user/*/chat", "/user/1000000/chat"],
    ["/nish1/api-studio/api-tester", "/nish1/api-studio/api-tester"],
    ["/nish1/api-studio/api-response-viewer", "/nish1/api-studio/api-response-viewer"],
    ["/nishdevtools/curl-runner-api-tester", "/nishdevtools/curl-runner-api-tester"],
    ["/nishdevtools/graphql-playground-client", "/nishdevtools/graphql-playground-client"],
    ["/nishdiscordtools/og-debugger", "/nishdiscordtools/og-debugger"],
  ]) {
    const expected = `${rule}\n  Content-Security-Policy: ${buildCloudflarePageContentSecurityPolicy(pathname)}`;
    assert.ok(staticCloudflareHeaders.includes(expected), `static CSP matches the scoped policy for ${rule}`);
  }
  assert.doesNotMatch(staticCloudflareCsp, /juvenilechoice\.com|(?:^|;\s*)connect-src[^;]*\shttps:(?:\s|;|$)/i, "static default CSP excludes the third-party ad and broad HTTPS access");
});

test("Cloud Phone CSP allowlists only the Quick Tunnel host pattern emitted by its runner", () => {
  assert.ok(cloudPhoneRunnerScript.includes("https://[a-z0-9-]+\\.trycloudflare\\.com"),
    "the runner currently recognizes one-label *.trycloudflare.com Quick Tunnel hosts");
  const csp = cspDirectives(buildCloudflarePageContentSecurityPolicy("/cloudphone"));
  assert.ok(csp.get("frame-src").includes("https://*.trycloudflare.com"));
  assert.ok(csp.get("connect-src").includes("https://*.trycloudflare.com"));
  assert.ok(staticCloudflareHeaders.includes("https://*.trycloudflare.com"));
  assert.equal(staticCloudflareCsp.includes("trycloudflare.com"), false,
    "ordinary pages do not receive the Cloud Phone tunnel exception");
});

test("Free AI case variants and legacy page aliases redirect to canonical lowercase URLs", async () => {
  const routes = [
    { pathname: "/nishaichat/free_ai/Web", target: "/nishaichat/free_ai/web", search: "?source=case" },
    { pathname: "/nishaichat/free_ai/web/Documents/", target: "/nishaichat/free_ai/web/documents", search: "?source=docs-index" },
    { pathname: "/nishaichat/free_ai/web/Documents/Models/", target: "/nishaichat/free_ai/web/documents/models", search: "?source=docs" },
    { pathname: "/Nishaichat/Free_AI/Web/API", target: "/nishaichat/free_ai/web/api", method: "POST", search: "?model=auto%3Afree", body: "{\"model\":\"auto:free\"}" },
    { pathname: "/FREE_AI/", target: "/nishaichat/free_ai/web" },
  ];

  for (const route of routes) {
    const method = route.method || "GET";
    const originalUrl = new URL(`${route.pathname}${route.search || ""}`, ORIGIN);
    let nextCalled = false;
    const request = new Request(originalUrl, {
      method,
      ...(route.body ? { headers: { "content-type": "application/json" }, body: route.body } : {}),
    });
    const response = await onRequest({
      request,
      env: { CF_PAGES_BRANCH: "preview" },
      next: async () => { nextCalled = true; return new Response("should not reach the SPA"); },
    });
    const expectedUrl = new URL(`${route.target}${originalUrl.search}`, ORIGIN).toString();
    assert.equal(response.status, 308, route.pathname);
    assert.equal(response.headers.get("location"), expectedUrl, route.pathname);
    assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow, noarchive", route.pathname);
    assert.equal(request.method, method, route.pathname);
    assert.equal(request.bodyUsed, false, route.pathname);
    assert.equal(nextCalled, false, route.pathname);
  }

  let legacyAPIRouteReached = false;
  const legacyPreflight = await onRequest({
    request: new Request(`${ORIGIN}/free_ai/web/api`, { method: "OPTIONS", headers: { origin: "https://client.example" } }),
    env: { CF_PAGES_BRANCH: "preview" },
    next: async () => {
      legacyAPIRouteReached = true;
      return new Response(null, { status: 204, headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
        "access-control-allow-headers": "Content-Type",
      } });
    },
  });
  assert.equal(legacyAPIRouteReached, true, "the old API alias remains available for existing clients");
  assert.equal(legacyPreflight.status, 204, "preserving the API alias avoids redirecting browser CORS preflights");
  assert.equal(legacyPreflight.headers.get("location"), null);
  assert.equal(legacyPreflight.headers.get("access-control-allow-origin"), "*");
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
