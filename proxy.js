import { NextResponse } from "next/server";
import {
  buildPageContentSecurityPolicy,
  createPageCspNonce,
  shouldApplyPageContentSecurityPolicy,
} from "./functions/_lib/page-csp.js";
import { prepareVercelApiRequestHeaders } from "./functions/_lib/http.js";

const API_PATH = /^\/api(?:\/|$)/;
const API_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

function vercelApiProxy(request) {
  const requestHeaders = prepareVercelApiRequestHeaders(request, process.env);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", API_CSP);
  response.headers.set("Cache-Control", "no-store, max-age=0");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.delete("X-Powered-By");
  return response;
}

export function proxy(request) {
  const pathname = new URL(request.url).pathname;
  if (API_PATH.test(pathname)) return vercelApiProxy(request);
  if (!shouldApplyPageContentSecurityPolicy(pathname)) return NextResponse.next();

  const nonce = createPageCspNonce();
  const policy = buildPageContentSecurityPolicy(nonce, {
    development: process.env.NODE_ENV === "development",
    pathname,
  });
  const requestHeaders = new Headers(request.headers);
  // Never trust a nonce or policy supplied by the browser.
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!api|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)",
  ],
};
