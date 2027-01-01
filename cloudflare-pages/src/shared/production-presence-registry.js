import { NISH1_PRODUCTION_SUITES } from "./nish1-production-catalog.js";
import { TRACKED_ACCOUNT_PRODUCTION_SLUGS } from "./trackedAccountProductions.js";

const LEGACY_PRODUCTION_SLUGS = Object.freeze([
  "bloxforge",
  "minecraft-tools",
  "ai-prompts",
  "creator-tools",
  "security-tools",
  "webcraft-tools",
  "studylab-tools",
]);

export const PRODUCTION_PRESENCE_SLUGS = Object.freeze([
  ...LEGACY_PRODUCTION_SLUGS,
  ...NISH1_PRODUCTION_SUITES.map(suite => suite.slug),
  ...TRACKED_ACCOUNT_PRODUCTION_SLUGS,
]);

const PRODUCTION_PRESENCE_SLUG_SET = new Set(PRODUCTION_PRESENCE_SLUGS);
const PRODUCTION_PRESENCE_SLUGS_BY_LENGTH = [...PRODUCTION_PRESENCE_SLUGS]
  .sort((first, second) => second.length - first.length);

export function getProductionPresenceIdentity(rawPath) {
  const path = String(rawPath || "/").split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  if (path.length > 300 || !/^\/[a-z0-9/-]+$/.test(path)) return null;
  const productionSlug = PRODUCTION_PRESENCE_SLUGS_BY_LENGTH.find(slug =>
    path === `/${slug}` || path.startsWith(`/${slug}/`),
  );
  if (!productionSlug || !PRODUCTION_PRESENCE_SLUG_SET.has(productionSlug)) return null;
  return Object.freeze({
    service: productionSlug.startsWith("nish1/") ? "nish1" : "productions",
    productionSlug,
  });
}
