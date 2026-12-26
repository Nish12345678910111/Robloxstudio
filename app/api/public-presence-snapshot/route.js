import { after } from "next/server.js";
import { readPresenceSnapshot, PRESENCE_TTL_SECONDS } from "../../../functions/_lib/presence.js";
import { json } from "../../../functions/_lib/http.js";
import { reportServerIssue, resolveServerIssue } from "../../../functions/_lib/server-issue-feed.js";
import { PRODUCTION_PRESENCE_SLUGS } from "../../../cloudflare-pages/src/shared/production-presence-registry.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SERVICE_COUNT_KEYS = Object.freeze(["devtools", "aichat", "chat", "cloudphone", "productions", "nish1"]);
const SERVICE_VISIT_KEYS = Object.freeze(["home", ...SERVICE_COUNT_KEYS]);
const MAX_SNAPSHOT_AGE_MS = 90_000;

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function countMap(keys, value, { allowMissing = false } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = {};
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) {
      if (allowMissing) { result[key] = 0; continue; }
      return null;
    }
    const count = safeCount(value[key]);
    if (count === null) return null;
    result[key] = count;
  }
  return result;
}

function publicSnapshot(value, now = Date.now()) {
  const totalVisits = safeCount(value?.totalVisits);
  const liveNow = safeCount(value?.liveNow);
  const observedAtMs = Date.parse(String(value?.observedAt || ""));
  const ageMs = Number(now) - observedAtMs;
  if (totalVisits === null || liveNow === null || !Number.isFinite(observedAtMs)
      || ageMs < -30_000 || ageMs > MAX_SNAPSHOT_AGE_MS) return null;

  const services = countMap(SERVICE_COUNT_KEYS, value.services);
  const serviceVisits = countMap(SERVICE_VISIT_KEYS, value.serviceVisits);
  const productionCounts = countMap(PRODUCTION_PRESENCE_SLUGS, value.productionCounts, { allowMissing: true });
  const productionVisits = countMap(PRODUCTION_PRESENCE_SLUGS, value.productionVisits, { allowMissing: true });
  if (!services || !serviceVisits || !productionCounts || !productionVisits) return null;

  return {
    totalVisits,
    liveNow,
    services,
    serviceVisits,
    productionCounts,
    productionVisits,
    observedAt: new Date(observedAtMs).toISOString(),
    sessionWindowSeconds: PRESENCE_TTL_SECONDS,
  };
}

function schedule(task, scheduleImpl) {
  try {
    if (typeof scheduleImpl === "function") scheduleImpl(task);
    else after(task);
  } catch { void Promise.resolve().then(task).catch(() => {}); }
}

function safeWarn(logger, event, errorOrCode = "unknown") {
  const error = errorOrCode && typeof errorOrCode === "object" ? errorOrCode : null;
  const fields = {
    event: String(event || "telemetry-snapshot-unavailable").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48),
    ...(error ? { name: String(error.name || "Error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48) } : {}),
    code: String(error ? (error.code || "unknown") : (errorOrCode || "unknown")).replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 36) || "unknown",
  };
  try { logger?.warn?.(`[nish telemetry] ${JSON.stringify(fields)}`); } catch { /* Logging never affects availability. */ }
}

/** Public Vercel homepage polling endpoint: count-only data, never visitor or session details. */
export function createPublicPresenceSnapshotHandler({
  env = process.env,
  readSnapshotImpl = readPresenceSnapshot,
  scheduleImpl,
  reportImpl = reportServerIssue,
  resolveImpl = resolveServerIssue,
  logger = console,
  now = Date.now,
} = {}) {
  return async function GET() {
    try {
      const snapshot = publicSnapshot(await readSnapshotImpl({ env, trustedVercelProxy: true }, { logger: null }), now());
      if (!snapshot) {
        safeWarn(logger, "snapshot-unavailable", "PRESENCE_SNAPSHOT_NOT_READY");
        schedule(() => reportImpl("telemetry", "service_unavailable", env), scheduleImpl);
        return json({ error: "Live telemetry is temporarily unavailable." }, 503, { "cache-control": "no-store, max-age=0" });
      }
      schedule(() => resolveImpl("telemetry", "service_unavailable", env), scheduleImpl);
      return json(snapshot, 200, {
        // Aggregate counts are public and shared; short CDN caching prevents
        // every viewer from creating a fresh database read while keeping updates timely.
        "cache-control": "public, max-age=0, s-maxage=10, stale-while-revalidate=20",
      });
    } catch (error) {
      safeWarn(logger, "snapshot-read-failed", error);
      schedule(() => reportImpl("telemetry", "service_unavailable", env), scheduleImpl);
      return json({ error: "Live telemetry is temporarily unavailable." }, 503, { "cache-control": "no-store, max-age=0" });
    }
  };
}

export const GET = createPublicPresenceSnapshotHandler();
