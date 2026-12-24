import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import { LIVE_TELEMETRY_DASHBOARD_PATH } from "./liveTelemetryRoutes.js";

export const LIVE_TELEMETRY_PAGE_META = Object.freeze({
  title: "Live Telemetry | Nish Productions",
  description: "Privacy-first aggregate live activity across Nish Productions services and browser-only production suites. No visitor identities, IP addresses, or session details are exposed.",
  keywords: Object.freeze([
    "Nish Productions live telemetry",
    "aggregate live activity",
    "privacy-first analytics",
    "browser production suite live counts",
  ]),
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}${LIVE_TELEMETRY_DASHBOARD_PATH}`,
  siteName: "Nish Productions",
});
