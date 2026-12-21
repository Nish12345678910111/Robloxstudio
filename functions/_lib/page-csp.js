const NONCE_PATTERN = /^[A-Za-z0-9+/]{32}$/;

export function createPageCspNonce(cryptoProvider = globalThis.crypto) {
  if (typeof cryptoProvider?.getRandomValues !== "function" || typeof globalThis.btoa !== "function") {
    throw new Error("A secure random source is required to create a CSP nonce.");
  }
  const bytes = cryptoProvider.getRandomValues(new Uint8Array(24));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}

export function buildPageContentSecurityPolicy(nonce, { development = false } = {}) {
  if (typeof nonce !== "string" || !NONCE_PATTERN.test(nonce)) {
    throw new TypeError("A valid base64 CSP nonce is required.");
  }
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""} https://cdn.jsdelivr.net https://juvenilechoice.com`,
    "script-src-attr 'none'",
    `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https:",
    "font-src 'self' data: https:",
    "media-src 'self' data: blob: https:",
    "frame-src 'self' blob: https:",
    "worker-src 'self' blob: https://cdn.jsdelivr.net https://tessdata.projectnaptha.com",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  if (!development) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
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
