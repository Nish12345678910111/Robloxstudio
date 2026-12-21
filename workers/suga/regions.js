export const AUTO_PINGER_DEFAULT_REGION = "us";
const REGION_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const REGION_LABELS = Object.freeze({
  us: "Nish Server · United States",
  "us-east": "Nish Server · US East",
  "us-west": "Nish Server · US West",
  eu: "Nish Server · Europe · Germany egress",
  "eu-west": "Nish Server · Europe West",
  "eu-central": "Nish Server · Europe Central",
  asia: "Nish Server · Asia-Pacific · Singapore egress",
  "asia-south": "Nish Server · Asia South",
  "asia-east": "Nish Server · Asia East",
});

const PROXY_REGION_DETAILS = Object.freeze({
  eu: Object.freeze({ countryCode: "DE", countryLabel: "Germany" }),
  asia: Object.freeze({ countryCode: "SG", countryLabel: "Singapore" }),
});

export function getAutoPingerProxyRegion(value) {
  const region = normalizeAutoPingerRegion(value);
  return Object.hasOwn(PROXY_REGION_DETAILS, region) ? PROXY_REGION_DETAILS[region] : null;
}

export function isAutoPingerProxyRegion(value) {
  return getAutoPingerProxyRegion(value) !== null;
}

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
 * The API only offers regions that the operator says have verified execution.
 * A region label or parsed path alone does not prove that routing reaches a
 * distinct worker; configure only regions confirmed by real health probes.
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
