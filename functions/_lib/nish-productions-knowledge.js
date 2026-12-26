import { NISH_PRODUCTION_CATALOG } from "./nish-production-catalog.js";

export const NISH_PRODUCTIONS_HOME = "https://nishproductions.pages.dev/home";
export const NISH_PRODUCTIONS_DIRECTORY = "https://nishproductions.pages.dev/home/productions";
export const NISH_PRODUCTIONS_MORE = "https://nishproductions.pages.dev/home/productions/more/all";
export const NISH_AI_CHAT_URL = "https://nishproductions.pages.dev/nishaichat/";
export const NISH_TELEGRAM_USERNAME = "nishaichatbot";
export const NISH_LIVE_PRESENCE_URL = "https://nishproductions.pages.dev/api/presence/snapshot";

const FREE_PUBLIC_APIS = Object.freeze([
  { name: "Open-Meteo", purpose: "Geocoding, weather forecasts, air quality, and sunrise/sunset data.", keyRequired: false },
  { name: "Frankfurter", purpose: "Published daily reference currency exchange rates.", keyRequired: false },
  { name: "CoinPaprika", purpose: "Cryptocurrency asset search and ticker prices.", keyRequired: false },
  { name: "USGS Earthquake Hazards Program", purpose: "Recent public earthquake-event data.", keyRequired: false },
  { name: "Where the ISS at?", purpose: "Public International Space Station location data.", keyRequired: false },
]);

const PUBLIC_API_GUIDES = Object.freeze({
  website: {
    name: "Nish AI Chat website",
    url: NISH_AI_CHAT_URL,
    summary: "Browser-based Nish AI workspace. Features and sign-in depend on the current website and deployment configuration.",
    authentication: "Use the website's supported sign-in flow; never share account passwords or API keys in chat.",
    persistence: "Website/browser chat history is separate from Telegram memory and the stateless API.",
  },
  telegram: {
    name: "Nish AI Telegram bot",
    url: `https://t.me/${NISH_TELEGRAM_USERNAME}`,
    summary: "The Telegram bot can use the server AI tools, bounded file handling, and scoped chat memory when configured and authorized.",
    authentication: `Unlock in a private chat, or in a group send /login@${NISH_TELEGRAM_USERNAME} <password>. Group login is checked only after Telegram confirms the credential message was deleted; a group password can be visible to members before deletion, so private login is safer. Every group request must address @${NISH_TELEGRAM_USERNAME}.`,
    persistence: "Telegram memory is scoped to one user and one chat and remains subject to the deployed storage tier and quotas.",
  },
  "stateless-api": {
    name: "Nish AI stateless backend API",
    url: "/v1/chat",
    summary: "A trusted backend can send messages, bounded extracted-text attachments, and workspace files to the stateless API. It returns a server-sent event stream.",
    authentication: "POST /v1/chat and GET /v1/providers require Authorization: Bearer <NISH_CLIENT_API_TOKEN>. Keep the client token and any upstream token on trusted servers; never include secret values in prompts or source code.",
    persistence: "The API does not store chat history, memory, or workspace state. The caller must resend authorized context on each request.",
  },
});

export const NISH_PUBLIC_API_CATALOG = Object.freeze([
  { method: "POST", path: "/v1/chat", auth: "Bearer NISH_CLIENT_API_TOKEN", purpose: "Stateless server-to-server chat and bounded tool/file handoffs; the caller owns and resends context." },
  { method: "GET", path: "/v1/providers", auth: "Bearer NISH_CLIENT_API_TOKEN", purpose: "Generic process-local service status; not a live upstream probe or billing/credit report." },
  { method: "GET", path: "/api/presence/snapshot", auth: "Public aggregate through the trusted Nish Productions Pages proxy; the Vercel origin rejects untrusted direct access.", purpose: "Read-only live browser-session and visit snapshot; no visitor identities or unique-person count." },
  { method: "GET", path: "/api/public-presence-snapshot", auth: "Public count-only aggregate for the Vercel homepage; no visitor identities or session details.", purpose: "Read-only service and visit counts with an observation time; shared for up to ten seconds to reduce database reads." },
]);

const catalogSnapshotSource = "Build-time repository catalog snapshot; not a live read of the deployed website.";

function publicUrl(path) {
  return path ? new URL(path, "https://nishproductions.pages.dev").toString() : NISH_PRODUCTIONS_DIRECTORY;
}

function searchableItems() {
  const items = new Map();
  const merge = item => {
    const key = item.path || `${item.kind}:${item.name}`;
    const current = items.get(key) || {};
    items.set(key, { ...current, ...item });
  };
  for (const item of NISH_PRODUCTION_CATALOG.directory) {
    merge({
      ...item,
      kind: item.suiteSlug ? "Production suite" : "Standalone production",
      keywords: [],
      isNew: false,
      clientOnly: false,
    });
  }
  for (const suite of NISH_PRODUCTION_CATALOG.suites) {
    merge({
      name: suite.name,
      shortName: suite.shortName,
      description: suite.description,
      category: suite.category,
      path: suite.path,
      kind: "Production suite",
      keywords: suite.tools.flatMap(tool => tool.keywords),
      isNew: false,
      clientOnly: false,
    });
    for (const tool of suite.tools) {
      merge({ ...tool, category: suite.category, suite: suite.slug, kind: `${suite.shortName} tool`, isNew: false });
    }
  }
  for (const item of NISH_PRODUCTION_CATALOG.catalog) merge(item);
  return [...items.values()];
}

const SEARCH_ITEMS = searchableItems();

export function nishProductionsOverview() {
  return {
    name: "Nish Productions",
    description: "Nish Productions is the product umbrella and public directory for Nish AI Chat, Nish Chat, Nish Cloud Phone, browser-based production suites, and utility tools.",
    links: { home: NISH_PRODUCTIONS_HOME, directory: NISH_PRODUCTIONS_DIRECTORY, moreCatalog: NISH_PRODUCTIONS_MORE, aiChat: NISH_AI_CHAT_URL },
    counts: { ...NISH_PRODUCTION_CATALOG.counts },
    catalogBreakdown: {
      directory: `${NISH_PRODUCTION_CATALOG.counts.standaloneProductions} standalone productions plus ${NISH_PRODUCTION_CATALOG.counts.productionSuites} suites`,
      extendedCatalog: `${NISH_PRODUCTION_CATALOG.counts.productionSuites} suite pages, ${NISH_PRODUCTION_CATALOG.counts.suiteTools} suite tool pages, ${NISH_PRODUCTION_CATALOG.counts.existingBrowserUtilities} existing browser utilities, and ${NISH_PRODUCTION_CATALOG.counts.newBrowserTools} newly listed browser tools`,
    },
    countExplanation: "These are repository catalog counts, not live users, visits, or production usage. The catalog is bundled from source files at build time and may differ from the current deployed website.",
    featuredProjects: ["Nish Cloud Phone (administrator-only)", "Nish Chat (administrator-only)", "Nish AI Chat"],
    privacyNote: "The current public directory describes Cloud Phone and Nish Chat as administrator-only. Do not promise that either restricted product is publicly accessible.",
    catalogSnapshot: catalogSnapshotSource,
  };
}

function normalize(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function catalogText(item) {
  return normalize([item.name, item.shortName, item.description, item.category, item.path, item.kind, item.suite, item.count, item.badge, item.searchTerms, ...(item.keywords || [])].join(" "));
}

function scoredMatches(query) {
  const normalized = normalize(query);
  const terms = normalized.split(/\s+/).filter(Boolean);
  return SEARCH_ITEMS.map(item => {
    const text = catalogText(item);
    const matchedTerms = terms.filter(term => text.includes(term));
    if (!matchedTerms.length) return null;
    const name = normalize(item.name);
    const path = normalize(item.path);
    const exact = name === normalized || path === normalized;
    const score = (exact ? 100 : 0)
      + (name.startsWith(normalized) ? 40 : 0)
      + (name.includes(normalized) ? 20 : 0)
      + (path === normalized ? 10 : 0)
      + matchedTerms.length * 5;
    return { ...item, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

function publicSearchItem(item) {
  const { score: _score, searchTerms: _searchTerms, keywords: _keywords, ...safe } = item;
  return { ...safe, url: publicUrl(item.path) };
}

export function searchNishProductionCatalog(query, limit = 8) {
  if (typeof query !== "string" || !query.trim() || query.length > 160) throw new Error("Enter a production search query of at most 160 characters.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 12) throw new Error("Production search limit must be from 1 through 12.");
  const matches = scoredMatches(query);
  return {
    ok: true,
    query,
    matches: matches.slice(0, limit).map(publicSearchItem),
    totalMatches: matches.length,
    catalogEntries: NISH_PRODUCTION_CATALOG.counts.moreCatalogEntries,
    source: catalogSnapshotSource,
  };
}

export function getNishProductionDetails(nameOrPath) {
  if (typeof nameOrPath !== "string" || !nameOrPath.trim() || nameOrPath.length > 180) throw new Error("Enter a production name or path of at most 180 characters.");
  const wanted = normalize(nameOrPath);
  const suite = NISH_PRODUCTION_CATALOG.suites.find(item => normalize(item.name) === wanted || normalize(item.shortName) === wanted || normalize(item.slug) === wanted || normalize(item.path) === wanted);
  if (suite) {
    return {
      ok: true,
      query: nameOrPath,
      source: catalogSnapshotSource,
      production: { name: suite.name, shortName: suite.shortName, description: suite.description, category: suite.category, path: suite.path, url: publicUrl(suite.path), toolCount: suite.tools.length },
      toolAvailability: "Suite tools are browser-side catalog entries. They are not the same as the server-executed Nish AI Telegram tools.",
    };
  }
  const exact = [...NISH_PRODUCTION_CATALOG.directory, ...NISH_PRODUCTION_CATALOG.catalog]
    .filter(item => normalize(item.name) === wanted || normalize(item.shortName) === wanted || normalize(item.path) === wanted);
  if (exact.length) return { ok: true, query: nameOrPath, matches: exact.slice(0, 5).map(publicSearchItem), source: catalogSnapshotSource };
  const matches = scoredMatches(nameOrPath).slice(0, 5).map(publicSearchItem);
  return { ok: true, query: nameOrPath, matches, source: catalogSnapshotSource, note: "These are bounded keyword matches, not exact-name matches." };
}

export function listNishSuiteTools(suiteName, limit = 30) {
  if (typeof suiteName !== "string" || !suiteName.trim() || suiteName.length > 160) throw new Error("Enter a production-suite name of at most 160 characters.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 30) throw new Error("Suite tool limit must be from 1 through 30.");
  const wanted = normalize(suiteName);
  const suites = NISH_PRODUCTION_CATALOG.suites.filter(suite => normalize(suite.name) === wanted || normalize(suite.shortName) === wanted || normalize(suite.slug) === wanted || normalize(suite.path) === wanted);
  if (suites.length !== 1) {
    return {
      ok: true,
      query: suiteName,
      suites: NISH_PRODUCTION_CATALOG.suites.filter(suite => normalize(suite.name).includes(wanted) || normalize(suite.shortName).includes(wanted) || normalize(suite.slug).includes(wanted)).slice(0, 8).map(suite => ({ name: suite.name, shortName: suite.shortName, path: suite.path, url: publicUrl(suite.path) })),
      tools: [],
      exactMatch: false,
      source: catalogSnapshotSource,
    };
  }
  const suite = suites[0];
  return {
    ok: true,
    exactMatch: true,
    source: catalogSnapshotSource,
    suite: { name: suite.name, shortName: suite.shortName, description: suite.description, category: suite.category, path: suite.path, url: publicUrl(suite.path) },
    totalTools: suite.tools.length,
    tools: suite.tools.slice(0, limit).map(tool => ({
      name: tool.name,
      shortName: tool.shortName,
      description: tool.description,
      path: tool.path,
      url: publicUrl(tool.path),
      clientOnly: tool.clientOnly,
    })),
    note: "These are cataloged browser-side suite tools, not server-executed Telegram AI tools.",
  };
}

export function getNishFreeApiCatalog() {
  return {
    ok: true,
    APIs: FREE_PUBLIC_APIS,
    note: "These public sources are used for specific optional live-data tools. Keyless access does not guarantee uptime, freshness, or unrestricted usage; report failures and the timestamp actually returned by a source.",
  };
}

export function getNishApiQuickstart(mode) {
  if (!Object.hasOwn(PUBLIC_API_GUIDES, mode)) throw new Error("Choose website, telegram, or stateless-api.");
  return {
    ok: true,
    ...PUBLIC_API_GUIDES[mode],
    ...(mode === "stateless-api" ? { documentation: "services/nish-ai-telegramme/docs/STATELESS_API.md" } : {}),
    secretValues: "Never put credential values in a Telegram message, tool call, URL, client-side bundle, or repository. Use only server-side environment variables.",
  };
}

export function getNishPublicApiCatalog() {
  return { ok: true, endpoints: NISH_PUBLIC_API_CATALOG, note: "The /api/presence/snapshot route requires the trusted Nish Productions Pages proxy. The Vercel homepage has a separate read-only count-only snapshot route; neither route exposes visitor identities or session details. Availability depends on configured server-side storage." };
}

export function getNishChatCapabilities() {
  return {
    ok: true,
    products: [
      { name: "Nish AI Chat website", access: "Open the public Nish AI Chat page; website features depend on the current sign-in and deployment configuration.", persistence: "Browser/account history is separate from Telegram and the stateless backend API." },
      { name: "Nish AI Telegram bot", access: `Per-user, per-chat login is required when the bot password gate is enabled. Private login is recommended; group login uses /login@${NISH_TELEGRAM_USERNAME} <password> and succeeds only after Telegram confirms deletion of the credential message. In groups, every request must mention @${NISH_TELEGRAM_USERNAME}.`, persistence: "Chat context and saved memory are scoped by user and chat, with deployment storage quotas and deletion controls." },
      { name: "Nish AI stateless backend API", access: "Trusted backend only: authenticated POST /v1/chat with bounded messages and attachments.", persistence: "Stateless; the caller owns and resends context. It does not save chat memory." },
    ],
    note: "Tool availability depends on the request, authorization, configured services, provider response, and live service health; no tool can be promised to succeed on every request.",
  };
}

export function getNishMemoryPrivacyGuide() {
  return {
    ok: true,
    telegram: "Telegram saved turns, notes, and files are scoped to one user in one chat. A group scope is separate from that user's private chat and from other members in the same group. Use /forget in the same chat to delete that chat's saved bot data and /logout there to lock it.",
    website: "Website/browser chat history and any authorized account memory are separate from Telegram memory.",
    statelessApi: "The direct API stores no chat history or memory; the trusted caller must resend context each request.",
    limits: "Telegram memory is bounded by configured storage, quota, and retention behavior; temporary storage may be lost on restart. 'Remember everything forever' cannot be guaranteed. Do not save passwords, API keys, tokens, or other secrets as memory.",
  };
}

export async function getNishLivePresence({ fetchImpl = fetch, signal, now = Date.now } = {}) {
  signal?.throwIfAborted?.();
  let response;
  try {
    response = await fetchImpl(NISH_LIVE_PRESENCE_URL, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "error",
      cache: "no-store",
      signal,
    });
  } catch {
    throw new Error("Public live telemetry could not be reached; no current count was verified.");
  }
  if (!response?.ok) throw new Error("Public live telemetry is unavailable; no current count was verified.");
  let data;
  try { data = await response.json(); }
  catch { throw new Error("Public live telemetry returned invalid data; no current count was verified."); }
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const observedAtMs = Date.parse(data?.observedAt);
  const nowMs = now();
  const requiredServices = ["devtools", "aichat", "chat", "cloudphone"];
  if (!count(data?.totalVisits) || !count(data?.liveNow) || !data?.services || !requiredServices.every(key => count(data.services[key]))
      || !Number.isFinite(observedAtMs) || observedAtMs > nowMs + 60_000 || nowMs - observedAtMs > 90_000) {
    throw new Error("Public live telemetry is stale or incomplete; no current count was verified.");
  }
  return {
    ok: true,
    observedAt: new Date(observedAtMs).toISOString(),
    sessionWindowSeconds: Number.isInteger(data.sessionWindowSeconds) && data.sessionWindowSeconds === 45 ? data.sessionWindowSeconds : 45,
    liveNow: data.liveNow,
    totalVisits: data.totalVisits,
    services: Object.fromEntries(requiredServices.map(key => [key, data.services[key]])),
    meaning: "Live browser sessions within the site's 45-second activity window and its total-visits counter. These are not unique-person counts and do not count Telegram group members.",
    freshness: "Snapshot timestamp was validated as no more than 90 seconds old when this tool ran.",
    source: NISH_LIVE_PRESENCE_URL,
  };
}
