import { NextResponse } from "next/server";
import {
  buildPageContentSecurityPolicy,
  createPageCspNonce,
  shouldApplyPageContentSecurityPolicy,
} from "./functions/_lib/page-csp.js";

export function proxy(request) {
  const pathname = new URL(request.url).pathname;
  if (!shouldApplyPageContentSecurityPolicy(pathname)) return NextResponse.next();

  const nonce = createPageCspNonce();
  const policy = buildPageContentSecurityPolicy(nonce, {
    development: process.env.NODE_ENV === "development",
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
    "/((?!api|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)",
  ],
};
