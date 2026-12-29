import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildPageContentSecurityPolicy,
  createPageCspNonce,
  shouldApplyPageContentSecurityPolicy,
} from "../functions/_lib/page-csp.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("Vercel HTML CSP uses a fresh nonce, strict-dynamic scripts and restrictive resource directives", () => {
  const firstNonce = createPageCspNonce();
  const secondNonce = createPageCspNonce();
  assert.match(firstNonce, /^[A-Za-z0-9+/]{32}$/);
  assert.notEqual(firstNonce, secondNonce, "nonces must be unique per response");

  const policy = buildPageContentSecurityPolicy(firstNonce);
  const directives = new Map(policy.split(";").map(part => {
    const [name, ...sources] = part.trim().split(/\s+/);
    return [name, sources];
  }));
  assert.deepEqual(directives.get("default-src"), ["'self'"]);
  assert.ok(directives.get("script-src").includes(`'nonce-${firstNonce}'`));
  assert.ok(directives.get("script-src").includes("'strict-dynamic'"));
  assert.doesNotMatch(directives.get("script-src").join(" "), /unsafe-inline|unsafe-eval/);
  assert.deepEqual(directives.get("script-src-attr"), ["'none'"]);
  assert.ok(directives.get("style-src").includes(`'nonce-${firstNonce}'`));
  assert.deepEqual(directives.get("style-src-attr"), ["'unsafe-inline'"]);
  assert.deepEqual(directives.get("object-src"), ["'none'"]);
  assert.deepEqual(directives.get("base-uri"), ["'self'"]);
  assert.deepEqual(directives.get("form-action"), ["'self'"]);
  assert.deepEqual(directives.get("frame-ancestors"), ["'self'"]);
  assert.ok(directives.has("upgrade-insecure-requests"));
  assert.throws(() => buildPageContentSecurityPolicy("not a valid nonce"), /valid base64 CSP nonce/);
});

test("Turnstile origins are allowed on every shared sign-in and sign-up page only", () => {
  for (const pathname of [
    "/home/account", "/home/account/login", "/home/account/signup", "/home/account/register",
    "/cloudphone/login", "/cloudphone/signup", "/chat/login", "/chat/signup",
    "/nishaichat/login", "/nishaichat/signup",
  ]) {
    const policy = buildPageContentSecurityPolicy(createPageCspNonce(), { pathname });
    const directives = new Map(policy.split(";").map(part => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name, sources];
    }));
    for (const directive of ["script-src", "connect-src", "frame-src"]) {
      assert.ok(directives.get(directive).includes("https://challenges.cloudflare.com"), `${directive} allows Turnstile on ${pathname}`);
    }
  }
  for (const pathname of ["/home", "/cloudphone", "/chat", "/nishaichat"]) {
    const publicPolicy = buildPageContentSecurityPolicy(createPageCspNonce(), { pathname });
    assert.doesNotMatch(publicPolicy, /challenges\.cloudflare\.com/, `${pathname} does not receive Turnstile CSP sources`);
  }
});

test("development CSP relaxes eval only for Next's development runtime", () => {
  const policy = buildPageContentSecurityPolicy(createPageCspNonce(), { development: true });
  const script = policy.split(";").find(part => part.trim().startsWith("script-src"));
  assert.match(script, /'unsafe-eval'/);
  assert.doesNotMatch(script, /'unsafe-inline'/);
  assert.doesNotMatch(policy, /upgrade-insecure-requests/);
});

test("nonce CSP is limited to HTML page paths, not APIs or immutable framework assets", () => {
  for (const path of ["/", "/home", "/cloudphone/login", "/privacy"]) {
    assert.equal(shouldApplyPageContentSecurityPolicy(path), true, path);
  }
  for (const path of ["/api", "/api/me", "/_next/static/app.js", "/_next/image", "/favicon.ico", "/robots.txt", "/sitemap.xml"]) {
    assert.equal(shouldApplyPageContentSecurityPolicy(path), false, path);
  }
  const proxy = read("../proxy.js");
  assert.match(proxy, /NextResponse\.next\(\{ request: \{ headers: requestHeaders \} \}\)/);
  assert.match(proxy, /response\.headers\.set\("Content-Security-Policy", policy\)/);
  assert.match(proxy, /response\.headers\.set\("Cache-Control", "private, no-store"\)/);
  assert.match(read("../app/layout.js"), /export const dynamic = "force-dynamic"/);
});

test("Vercel and Cloudflare send the download restriction header alongside their main security headers", async () => {
  const nextConfig = (await import("../next.config.mjs")).default;
  const rules = await nextConfig.headers();
  const allHeaders = rules.flatMap(rule => rule.headers);
  assert.ok(allHeaders.some(({ key, value }) => key === "X-Permitted-Cross-Domain-Policies" && value === "none"));
  assert.match(read("../functions/_middleware.js"), /\"X-Permitted-Cross-Domain-Policies\": \"none\"/);
  assert.match(read("../cloudflare-pages/public/_headers"), /X-Permitted-Cross-Domain-Policies: none/);
});

test("the same skip-to-content and visible focus system wraps Vercel and Cloudflare pages", () => {
  const frame = read("../cloudflare-pages/src/shared/SiteAccessibilityFrame.jsx");
  assert.match(frame, /className="site-skip-link" href="#site-content"/);
  assert.match(frame, /id="site-content" tabIndex=\{-1\}/);
  assert.match(read("../app/layout.js"), /<SiteAccessibilityFrame>\{children\}<\/SiteAccessibilityFrame>/);
  assert.match(read("../cloudflare-pages/src/main.jsx"), /<SiteAccessibilityFrame><RouteContent \/><\/SiteAccessibilityFrame>/);
  const css = read("../cloudflare-pages/src/shared/globals.css");
  assert.match(css, /:is\(a,button,input,select,textarea,summary,iframe,\[tabindex\]:not\(\[tabindex="-1"\]\)\):focus-visible/);
  assert.match(css, /\.site-skip-link:focus-visible/);
  assert.match(css, /scrollbar-color:#40578b #0a1020/);
  assert.match(css, /button:not\(:disabled\):active/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
});
