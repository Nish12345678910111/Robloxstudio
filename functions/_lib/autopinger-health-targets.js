import { parsePublicHttpUrl } from "../../workers/suga/security.js";
import { isAutoPingerHealthPath } from "../../workers/suga/health-paths.js";
import { getAutoPingerRegions } from "../../workers/suga/regions.js";

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const MAX_HEALTH_URLS_CONFIG_CHARS = 8_192;

function markSharedHealthUrl(targets, servers, value) {
  if (typeof value !== "string" || value.length > 2_048) throw new Error("Invalid shared health URL.");
  const rawUrl = new URL(value);
  if (rawUrl.protocol !== "https:"
      || !["/health/autopinger", "/health/autopingerupstream"].includes(rawUrl.pathname)
      || rawUrl.search || rawUrl.hash || rawUrl.port) throw new Error("Invalid shared health URL.");
  const url = parsePublicHttpUrl(value);
  for (const server of servers) targets.set(server.id, { status: "configured", url: url.href });
}

function markAllHealthTargets(targets, servers, status) {
  for (const server of servers) targets.set(server.id, { status });
}

/** Parse only operator-owned authenticated health targets; raw URLs never enter status output. */
export function parseAutoPingerHealthTargets(env = {}, servers = getAutoPingerRegions(env)) {
  const targets = new Map(servers.map(server => [server.id, { status: "not_configured" }]));
  const oneSharedUrl = String(env.AUTO_PINGER_HEALTH_URL || "").trim();
  if (oneSharedUrl) {
    try { markSharedHealthUrl(targets, servers, oneSharedUrl); }
    catch { markAllHealthTargets(targets, servers, "misconfigured"); }
    return targets;
  }

  const raw = String(env.AUTO_PINGER_HEALTH_URLS || "").trim();
  if (!raw) return targets;
  if (raw.length > MAX_HEALTH_URLS_CONFIG_CHARS) {
    markAllHealthTargets(targets, servers, "misconfigured");
    return targets;
  }

  // Accept a single URL in the legacy plural setting during migration to the
  // simpler AUTO_PINGER_HEALTH_URL variable.
  if (!raw.startsWith("{")) {
    try { markSharedHealthUrl(targets, servers, raw); }
    catch { markAllHealthTargets(targets, servers, "misconfigured"); }
    return targets;
  }

  let configured;
  try { configured = JSON.parse(raw); }
  catch {
    markAllHealthTargets(targets, servers, "misconfigured");
    return targets;
  }
  if (!plainObject(configured)) {
    markAllHealthTargets(targets, servers, "misconfigured");
    return targets;
  }

  const configuredSlots = servers.filter(server => Object.hasOwn(configured, server.id));
  if (configuredSlots.length === 1) {
    try {
      // Backward-compatible single-entry maps such as {"us":"https://.../health/autopinger"}
      // describe the combined root endpoint, so apply it to all worker slots.
      markSharedHealthUrl(targets, servers, configured[configuredSlots[0].id]);
      return targets;
    } catch { /* A region-prefixed URL remains scoped to its named worker below. */ }
  }

  const serversByHostname = new Map();
  for (const server of servers) {
    if (!Object.hasOwn(configured, server.id)) continue;
    const value = configured[server.id];
    try {
      if (typeof value !== "string" || value.length > 2_048) throw new Error();
      const rawUrl = new URL(value);
      if (rawUrl.protocol !== "https:" || !isAutoPingerHealthPath(rawUrl.pathname, server.id) || rawUrl.search || rawUrl.hash || rawUrl.port) throw new Error();
      const url = parsePublicHttpUrl(value);
      const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
      const sharedHost = serversByHostname.get(hostname);
      if (sharedHost) {
        // One shared service is valid only when every slot uses the exact same
        // root URL. Distinct paths on one host do not prove distinct region data.
        if (sharedHost.url !== url.href || sharedHost.conflicted) {
          for (const id of sharedHost.ids) targets.set(id, { status: "misconfigured" });
          targets.set(server.id, { status: "misconfigured" });
          sharedHost.ids.add(server.id);
          sharedHost.conflicted = true;
          continue;
        }
        sharedHost.ids.add(server.id);
      } else {
        serversByHostname.set(hostname, { url: url.href, ids: new Set([server.id]), conflicted: false });
      }
      targets.set(server.id, { status: "configured", url: url.href });
    } catch {
      targets.set(server.id, { status: "misconfigured" });
    }
  }
  return targets;
}
