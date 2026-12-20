export const AUTO_PINGER_DEFAULT_REGION = "us";
const REGION_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const REGION_LABELS = Object.freeze({
  us: "US server · United States",
  "us-east": "US East server",
  "us-west": "US West server",
  eu: "Europe server",
  "eu-west": "Europe West server",
  "eu-central": "Europe Central server",
  asia: "Asia Pacific server",
  "asia-south": "Asia South server",
  "asia-east": "Asia East server",
});

export function normalizeAutoPingerRegion(value) {
  const region = String(value ?? "").trim().toLowerCase();
  return REGION_ID_RE.test(region) ? region : "";
}

export function getAutoPingerRegionLabel(value) {
  const region = normalizeAutoPingerRegion(value);
  if (!region) return "Unknown server";
  if (Object.hasOwn(REGION_LABELS, region)) return REGION_LABELS[region];
  return `${region.split("-").map(part => part.toUpperCase()).join(" ")} server`;
}

/**
 * The API only offers regions that the operator says have a worker deployed.
 * Each worker must use the matching SUGA_PINGER_REGION value and be placed in
 * the named physical location by the hosting provider.
 */
export function getAutoPingerRegions(env = {}) {
  if (env.SUGA_PINGER_REGIONS == null) return [];
  const configured = String(env.SUGA_PINGER_REGIONS)
    .split(",")
    .map(normalizeAutoPingerRegion)
    .filter(Boolean);
  const ids = [...new Set(configured)];
  return ids.map(id => Object.freeze({ id, label: getAutoPingerRegionLabel(id) }));
}

export function getAutoPingerWorkerRegion(env = {}) {
  return normalizeAutoPingerRegion(env.SUGA_PINGER_REGION) || AUTO_PINGER_DEFAULT_REGION;
}
