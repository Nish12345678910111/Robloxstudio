"use client";

import { installClientApiIssueMonitor, installGlobalClientErrorMonitor, pruneExpiredClientIssues } from "./client-issue-feed.js";

// Install before route effects run so the first same-origin API requests are
// observed on both the Cloudflare SPA and the Vercel app router.
if (typeof window !== "undefined") {
  installClientApiIssueMonitor(window);
  installGlobalClientErrorMonitor(window);
  const pruneTimerKey = Symbol.for("nish.clientIssuePruneTimer");
  if (!window[pruneTimerKey]) window[pruneTimerKey] = window.setInterval(pruneExpiredClientIssues, 60_000);
}

export default function ClientIssueMonitor() {
  return null;
}
