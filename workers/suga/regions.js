export const AUTO_PINGER_DEFAULT_REGION = "us";
const REGION_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const REGION_LABELS = Object.freeze({
  us: "Nish Server · United States",
  "us-east": "Nish Server · US East",
  "us-west": "Nish Server · US West",
  eu: "Nish Server · Europe",
  "eu-west": "Nish Server · Europe West",
  "eu-central": "Nish Server · Europe Central",
  asia: "Nish Server · Asia-Pacific",
  "asia-south": "Nish Server · Asia South",
  "asia-east": "Nish Server · Asia East",
});

export function normalizeAutoPingerRegion(value) {
  const region = String(value ?? "").trim().toLowerCase();
  return REGION_ID_RE.test(region) ? region : "";
}

export function getAutoPingerRegionLabel(value) {
  const region = normalizeAutoPingerRegion(value);
  if (!region) return "Nish Server · Unknown region";
  if (Object.hasOwn(REGION_LABELS, region)) return REGION_LABELS[region];
  const location = region.split("-").map(part => part.toUpperCase()).join(" ");
  return `Nish Server · ${location}`;
}

/**
 * The API only offers regions that the operator says have a worker deployed.
 * Set AUTO_PINGER_REGIONS only after each separate instance and public health
 * route are ready; the matching AUTO_PINGER_REGION identifies each worker.
 */
export function getAutoPingerRegions(env = {}) {
  if (env.AUTO_PINGER_REGIONS == null) return [];
  const configured = String(env.AUTO_PINGER_REGIONS)
    .split(",")
    .map(normalizeAutoPingerRegion)
    .filter(Boolean);
  const ids = [...new Set(configured)];
  return ids.map(id => Object.freeze({ id, label: getAutoPingerRegionLabel(id) }));
}

export function getAutoPingerWorkerRegion(env = {}) {
  return normalizeAutoPingerRegion(env.AUTO_PINGER_REGION) || AUTO_PINGER_DEFAULT_REGION;
}
