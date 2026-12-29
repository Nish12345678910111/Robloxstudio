const NONCE_PATTERN = /^[A-Za-z0-9+/]{32}$/;
const TRUSTED_CONNECT_SOURCES = [
  "'self'",
  "https://api.github.com",
  "https://cloudflare-dns.com",
  "https://discord.com",
  "https://discordapp.com",
  "https://noembed.com",
  "https://www.youtube.com",
];
const TRUSTED_IMAGE_SOURCES = [
  "'self'",
  "data:",
  "blob:",
  "https://img.youtube.com",
  "https://cdn.discordapp.com",
];

export function createPageCspNonce(cryptoProvider = globalThis.crypto) {
  if (typeof cryptoProvider?.getRandomValues !== "function" || typeof globalThis.btoa !== "function") {
    throw new Error("A secure random source is required to create a CSP nonce.");
  }
  const bytes = cryptoProvider.getRandomValues(new Uint8Array(24));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}

export function isExternalRequestToolPath(pathname) {
  return pathname === "/nish1/api-studio/api-tester"
    || pathname === "/nish1/api-studio/api-response-viewer"
    || pathname === "/nishdevtools/curl-runner-api-tester"
    || pathname === "/nishdevtools/graphql-playground-client"
    || pathname === "/nishdiscordtools/og-debugger";
}

export function isCloudPhonePath(pathname) {
  return pathname === "/cloudphone" || pathname.startsWith("/cloudphone/");
}

export function isHilltopAdPath(pathname) {
  const path = String(pathname || "").replace(/\/+$/, "") || "/";
  return path === "/home/account"
    || ["/home/account/login", "/home/account/signup", "/home/account/register"].includes(path)
    || path === "/cloudphone"
    || /^\/user\/\d+\/chat$/.test(path);
}

export function isTurnstilePagePath(pathname) {
  const path = String(pathname || "").replace(/\/+$/, "") || "/";
  return [
    "/home/account", "/home/account/login", "/home/account/signup", "/home/account/register",
    "/cloudphone/login", "/cloudphone/signup",
    "/chat/login", "/chat/signup",
    "/nishaichat/login", "/nishaichat/signup",
  ].includes(path);
}

function directivesForPath(pathname, { nonce = "", development = false, includeHilltopAds = false } = {}) {
  const scripts = ["'self'", ...(nonce ? [`'nonce-${nonce}'`, "'strict-dynamic'"] : [])];
  if (development) scripts.push("'unsafe-eval'");
  if (includeHilltopAds && isHilltopAdPath(pathname)) scripts.push("https://juvenilechoice.com");
  if (isTurnstilePagePath(pathname)) scripts.push("https://challenges.cloudflare.com");
  const connects = [...TRUSTED_CONNECT_SOURCES];
  const frames = ["'self'", "blob:"];
  if (isExternalRequestToolPath(pathname)) connects.push("https:");
  if (isCloudPhonePath(pathname)) {
    connects.push("https://*.trycloudflare.com");
    frames.push("https://*.trycloudflare.com");
  }
  if (isTurnstilePagePath(pathname)) {
    connects.push("https://challenges.cloudflare.com");
    frames.push("https://challenges.cloudflare.com");
  }
  if (includeHilltopAds && isHilltopAdPath(pathname)) {
    connects.push("https://juvenilechoice.com");
    frames.push("https://juvenilechoice.com");
  }

  return [
    "default-src 'self'",
    `script-src ${scripts.join(" ")}`,
    "script-src-attr 'none'",
    `style-src 'self'${nonce ? ` 'nonce-${nonce}'` : ""}`,
    "style-src-attr 'unsafe-inline'",
    `img-src ${TRUSTED_IMAGE_SOURCES.join(" ")}`,
    `connect-src ${connects.join(" ")}`,
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    `frame-src ${frames.join(" ")}`,
    "worker-src 'self' blob:",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(development ? [] : ["upgrade-insecure-requests"]),
  ];
}

export function buildPageContentSecurityPolicy(nonce, { development = false, pathname = "/" } = {}) {
  if (typeof nonce !== "string" || !NONCE_PATTERN.test(nonce)) {
    throw new TypeError("A valid base64 CSP nonce is required.");
  }
  return directivesForPath(pathname, { nonce, development }).join("; ");
}

/** Cloudflare Pages does not currently inject a nonce into the static SPA entry. */
export function buildCloudflarePageContentSecurityPolicy(pathname = "/") {
  return directivesForPath(pathname, { includeHilltopAds: true }).join("; ");
}

export function shouldApplyPageContentSecurityPolicy(pathname) {
  if (typeof pathname !== "string") return false;
  return !(
    pathname === "/api" || pathname.startsWith("/api/") ||
    pathname === "/_next/static" || pathname.startsWith("/_next/static/") ||
    pathname === "/_next/image" || pathname.startsWith("/_next/image/") ||
    pathname === "/favicon.ico" || pathname === "/robots.txt" || pathname === "/sitemap.xml"
  );
}
