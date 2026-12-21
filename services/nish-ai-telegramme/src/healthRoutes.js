export const AUTO_PINGER_HEALTH_PATHS = Object.freeze([
  "/health/autopinger",
  "/health/autopingerupstream",
]);

const HEALTH_ROUTE_PATTERN = /^\/(?:(?<region>[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?)\/)?health\/(?<service>autopinger|autopingerupstream)(?<metrics>\/metrics)?$/i;

/** Accept the legacy root route or an explicit /<region>/health/... route. */
export function parseAutoPingerHealthPath(pathname) {
  if (typeof pathname !== "string") return null;
  const match = HEALTH_ROUTE_PATTERN.exec(pathname);
  if (!match) return null;
  const region = match.groups?.region ? match.groups.region.toLowerCase() : "";
  const service = match.groups?.service?.toLowerCase() || "";
  const metrics = Boolean(match.groups?.metrics);
  if (metrics && service !== "autopinger") return null;
  return Object.freeze({ region, service, metrics });
}

export function isAutoPingerHealthPath(pathname, expectedRegion = "") {
  const route = parseAutoPingerHealthPath(pathname);
  if (!route || route.metrics) return false;
  return !route.region || !expectedRegion || route.region === String(expectedRegion).toLowerCase();
}

export function getAutoPingerMetricsPath(pathname) {
  const route = parseAutoPingerHealthPath(pathname);
  if (!route) return "";
  const prefix = route.region ? `/${route.region}` : "";
  return `${prefix}/health/autopinger/metrics`;
}
