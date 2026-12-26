export const AUTO_PINGER_DEFAULT_REGION = "us";
export const AUTO_PINGER_US_SERVER_IDS = Object.freeze(["us", "us-2", "us-3"]);

const REGION_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const US_SERVER_LABELS = Object.freeze({
  us: "NISH SERVER 1",
  "us-2": "NISH SERVER 2",
  "us-3": "NISH SERVER 3",
});
const US_SERVER_ID_SET = new Set(AUTO_PINGER_US_SERVER_IDS);

export function normalizeAutoPingerRegion(value) {
  const region = String(value ?? "").trim().toLowerCase();
  return REGION_ID_RE.test(region) ? region : "";
}

export function isAutoPingerUsServer(value) {
  return US_SERVER_ID_SET.has(normalizeAutoPingerRegion(value));
}

export function getAutoPingerRegionLabel(value) {
  const region = normalizeAutoPingerRegion(value);
  return US_SERVER_LABELS[region] || "Nish Server · Not configured";
}

/**
 * AUTO_PINGER_REGIONS is a server-slot allowlist. Enabling `us` exposes the three
 * named US instance slots; unsupported values are ignored during cutover.
 */
export function getAutoPingerRegions(env = {}) {
  if (env.AUTO_PINGER_REGIONS == null) return [];
  const locations = String(env.AUTO_PINGER_REGIONS)
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(Boolean);
  if (!locations.includes("us")) return [];
  return AUTO_PINGER_US_SERVER_IDS.map(id => Object.freeze({ id, label: US_SERVER_LABELS[id] }));
}

export function getAutoPingerWorkerRegion(env = {}) {
  const requested = normalizeAutoPingerRegion(env.AUTO_PINGER_REGION);
  return isAutoPingerUsServer(requested) ? requested : AUTO_PINGER_DEFAULT_REGION;
}

/**
 * One Suga process owns exactly one US queue lane. Each server slot must run in
 * its own container so queue work, health identity, and resource measurements
 * cannot be attributed to another slot. Legacy multi-region settings are ignored.
 */
export function getAutoPingerWorkerRegions(env = {}) {
  return Object.freeze([getAutoPingerWorkerRegion(env)]);
}
