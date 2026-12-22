# Suga Auto Pinger worker

The Auto Pinger scheduler runs inside the **one existing Suga service**, supervised
beside the Telegram bot by [`combined.mjs`](./combined.mjs). The worker claims due
monitor rows for `us`, `eu`, and `asia`; US requests go directly from Suga, while EU
and Asia HTTP(S) checks use region-specific proxy pools (Germany and Singapore,
respectively). Each pool accepts up to 10 configured TLS gateways or the legacy single
Oxylabs route. By default, HTTPS monitors may also use no-key public-list candidates
that pass a country trace check; those open proxies remain untrusted and are never used
for plaintext target URLs. Failover stays inside the saved region. Proxy errors,
denied setup, timeouts, or TLS/CONNECT setup taking longer than
`AUTO_PINGER_PROXY_SLOW_CONNECT_MS` (5 seconds by default) can move to the next same-
region candidate; slow target responses after the tunnel is ready remain target
latency. App-level gateway failover requires at least two distinct, provider-approved
configured URLs; the legacy single Oxylabs URL alone has no configured alternate.
No regional Suga deployments are required. A newly saved monitor's first check is
staggered by 10–30 seconds so adding targets does not immediately dump a batch of
checks onto the worker.

The combined launcher gives the region-specific proxy pools only to the scheduler
process. The Telegram health listener receives allowlisted configured-region IDs and a
non-secret public-feed-enabled flag; it never receives proxy URLs or passwords. Vercel
probes the authenticated US health endpoint and reports operator-configured gateways
separately from live regional egress. “Proxy configured” means an explicit gateway
setting has a recognized shape. “Feed fallback enabled” means discovery and a country
trace will run only when a due EU/Asia HTTPS monitor is checked; it does not mean a
candidate is currently available or trustworthy. A candidate is used only after a
fresh HTTPS country-trace check, which still cannot establish who operates it or
whether it is safe.

When updating the canonical bot in `services/nish-ai-telegramme`, run
`node scripts/sync-suga-telegram-bundle.mjs` from the repository root; this refreshes
the in-worker workspace and its lockfile, and the combined tests check for bundle drift.
The worker uses neutral scheduler logs such as `[us-auto-pinger]`; the combined Suga
log stream also keeps `[telegram-bot]` for bot output. Routine supervisor startup
lines are suppressed. The worker polls the shared database, claims at most
`AUTO_PINGER_MAX_BUFFERED_MONITORS` due targets (default 25, hard-config ceiling 50)
and runs no more than `AUTO_PINGER_MAX_CONCURRENT_PINGS` requests at once (default 2,
ceiling 4). Public-feed fallback verifies at most seven candidates serially per cache
refresh. These workload bounds reduce bursts but are not a RAM cap. Monitor
definitions and the latest ping result, status, latency, and timestamp are stored in
the single `public."AUTO_PINGER_DATA"` table.

## Configure and run

1. In the **Vercel Production API** behind Cloudflare Pages, set
   `AIVEN_DATABASE_URL` to the existing writable SSL-enabled Aiven PostgreSQL URL
   used by account creation. Production Pages middleware proxies `/api/*` to Vercel;
   Pages variables are not forwarded to the API.
2. In the **existing combined Suga service**, set `AIVEN_DATABASE_URL` to that exact
   same database URL. The combined launcher passes it only to the Auto Pinger worker.
   The API and worker create/upgrade `public."AUTO_PINGER_DATA"`, save monitors,
   claim due checks, and update results. Use a writable account and allow connections
   from both runtimes.
3. Keep one Suga service with `AUTO_PINGER_REGION=us` for the direct US health route.
   The scheduler in that service claims the saved `us`, `eu`, and `asia` monitor rows.
   Vercel's existing `AUTO_PINGER_REGIONS` setting controls which choices and cards
   the dashboard shows. The authenticated US health response reports only explicit,
   syntactically valid gateway settings; it does not report whether a public feed has
   a live candidate. The worker may still try same-country public feeds for HTTPS
   monitors by default, but an EU/Asia check fails closed when no configured or
   verified endpoint is usable.
4. For provider-neutral, operator-approved routing, set `AUTO_PINGER_EU_PROXY_URLS`
   and `AUTO_PINGER_ASIA_PROXY_URLS` as Sensitive settings in Suga only. Each is a
   JSON array containing up to 10 HTTPS proxy gateway URLs, for example
   `["https://user:password@proxy.example:443"]`. The endpoints in the EU list must
   exit in Germany; endpoints in the Asia list must exit in Singapore. The worker
   retries the next endpoint in the same regional pool after a proxy error or timeout,
   and temporarily cools down a failed endpoint. It never falls back across regions.
   The endpoint arrays are provider-neutral and can mix vendors, provided each gateway
   uses TLS and its provider confirms the required country. Configure at least two
   distinct, provider-approved URLs in each pool for actual gateway switching; a single
   URL has no configured alternate endpoint. By default, TLS/CONNECT setup taking
   over 5 seconds triggers a same-region retry. This threshold is tunable from 250 to
   30,000 ms with `AUTO_PINGER_PROXY_SLOW_CONNECT_MS` in Suga. Timing stops once the
   proxy tunnel is ready, so slow target responses still count as monitor latency. The
   legacy `AUTO_PINGER_OXYLABS_PROXY_URL` remains supported if both regional lists
   are unset; its `-cc-DE` and `-cc-SG` routes are generated by the worker. Manual
   gateway settings require TLS to the proxy and reject plain HTTP and SOCKS URLs.
   Only configure endpoints whose provider has confirmed the country. A parsed proxy
   URL does not prove live egress, and no credentials or production endpoints are
   present in this repository.

   **Public-feed fallback:** `AUTO_PINGER_PUBLIC_PROXY_FEEDS` defaults to `true`;
   set it to `false` to disable discovery. `AUTO_PINGER_PUBLIC_PROXY_CACHE_MS` defaults
   to 60,000 ms (allowed range 15,000–900,000 ms). For EU/Asia HTTPS monitors, the
   worker fetches no-key public lists, keeps only public IP-literal HTTP proxies with
   HTTPS CONNECT support, then tests the expected `loc=DE` or `loc=SG` through the
   candidate before use. Feed requests are lazy: at least one due EU/Asia HTTPS monitor
   must run; US-only monitors do not query the public lists. A refresh logs only the
   region and aggregate source/listed/verified counts as `public-proxy-pool-refreshed`;
   it never logs candidate addresses. It never applies a public candidate to a plaintext
   HTTP target. This country probe checks location and basic CONNECT reachability at
   that moment; it does not prove that the proxy operator is trustworthy, that it will
   stay online, or that its exit-country metadata is accurate for other destinations.
   Treat this as a best-effort fallback for non-sensitive checks, not an approved
   production proxy.

5. In Vercel Production, keep the existing public HTTPS health URL for the US Suga
   listener in `AUTO_PINGER_HEALTH_URLS`. The API uses that authenticated US response
   to report whether the EU/Asia proxy routes are configured; it does not probe
   separate Suga hosts for those regions. Store the same high-entropy
   `AUTO_PINGER_AUTH_KEY` as a Sensitive secret in Vercel Production and Suga. The
   Telegram child receives the key only for its private health/metrics listener; the
   scheduler child does not. Cloudflare Pages does not need this key for its proxy.
   Its existing `DATABASE_CONNECTION_KEY` remains separate and is used only for the
   Pages-to-Vercel proxy contract.
6. Latency on a saved EU/Asia monitor includes the proxy hop. The regional server
   cards do not show a synthetic round-trip time or Suga CPU/RAM for the proxy route;
   proxy CPU/RAM is “not applicable.” US CPU/RAM is shown only when real cgroup
   readings are available. The dashboard's “proxy configured” status does not prove
   live egress. ICMP is supported only on the direct US route; EU/Asia ICMP is rejected
   rather than simulated.
7. The runtime applies the idempotent table/index schema automatically. Use the same
   Aiven role in Vercel and Suga, with permission to create/alter the schema and
   read, insert, update, and delete rows in `public."AUTO_PINGER_DATA"`.
   [`schema.sql`](./schema.sql) is available for administrators who want to
   pre-create the table, but the runtime role still needs the schema permissions
   for its bootstrap/upgrade checks. Do not use a read-only or DML-only role.
8. For existing monitor data still in legacy Neon shards, pause the old Suga worker
   and stop old-API writes at cutover. Run the one-time
   [`npm run migrate:autopinger-to-aiven`](../../package.json) importer from the
   repository root with `AIVEN_DATABASE_URL` and old
   `NEON_DATABASE_PINGER_N` source URLs available only in that local shell. It
   copies monitor fields and saved latest ping results without deleting source
   rows, and safely updates older copies when the source `updated_at` is newer.
   Verify its counts before retiring the Neon databases. These source variables
   are **not** needed in Vercel, Cloudflare Pages, or Suga after import.
9. No storage-quota environment variables are required. Preserve the existing Suga
   working directory `workers/suga`; the Telegram package is bundled at
   `telegram-bot/` as an npm workspace, so no sibling repository paths or additional
   service are required. Build with the supplied `Dockerfile` from that directory. The
   image uses Node.js 22, installs the locked worker and Telegram dependencies with
   `npm ci --omit=dev`, installs `iputils-ping`, and grants `CAP_NET_RAW` only to that
   executable; the combined Node service runs as the unprivileged `node` user. The
   provider must preserve file capabilities and permit raw ICMP sockets. If Docker is
   unavailable, configure the runtime image with the equivalent ping package and
   executable-only capability; a plain `npm ci` image cannot provide ICMP. Verify the
   deployed runtime as its normal user with `ping -n -c 1 -W 1 127.0.0.1`. The image
   starts directly with `node combined.mjs` rather than `npm start` to avoid npm's
   SIGTERM wrapper error during normal Suga restarts. Suga dashboard variables are
   available through `process.env`; `.env` is not needed in production.

   The worker defaults are a 10-second poll, two concurrent pings (maximum four), 25
   buffered monitors (maximum 50), a 30-second request timeout, and a 5-second proxy
   TLS/CONNECT setup threshold. New monitors receive a randomized first-check delay of
   10–30 seconds. Idempotent reads and schema bootstrap are retried after a dropped API
   connection; monitor inserts are never replayed. If logs show `database-not-configured`,
   add the Suga `AIVEN_DATABASE_URL` secret; if they show `database-scan-skipped`, use
   its safe error code to distinguish connectivity/capacity errors from permissions.
   PostgreSQL `53300` means too many connections, not full storage. The worker uses one
   persistent pool connection, discards an acquired failed client, skips that scan, and
   retries on the next poll. Keep Suga at one replica unless the Aiven connection budget accounts
   for every replica and the other API/service pools; use a compatible database pooler
   or adjust plan capacity when limits persist. Only disk-full SQLSTATE `53100` is
   reported as monitor storage exhaustion. A monitor's `next_ping_at` is its queue
   time; the single scheduler claims due enabled rows for all three supported routes
   and writes each result back to that same row. Target URLs and credentials are never
   logged.

## Safety and validation

Regional checks require a valid public HTTP(S) target, and the worker validates all
DNS answers as public before pinning the target address for the proxy request. Redirects
are not followed, response bodies are not buffered except the bounded keyword-check
snippet, and every request has a deadline. Missing/invalid proxy configuration,
proxy failures, and unsupported ICMP routes have explicit result codes; they are not
reported as successful target checks. The database constraint migration accepts those
results without discarding existing monitor data.

The repository has mocked routing, feed-parser, cache, and health-probe tests. They do
not prove live feed availability, provider permissions, gateway credentials, or
production egress. Public-feed candidates are probed at runtime through Cloudflare's
country trace before use, but that one check is not a safety or uptime guarantee.
Verify operator-configured gateway exits with the provider and an approved external
location check after deployment. No production Suga egress has been live-verified by
these repository tests.

### Provider options and compatibility

The worker has best-effort, no-key candidate adapters for these public lists:

- **ProxyScrape, GeoNode, and ProxyWing:** public JSON feeds with country and
  HTTPS-CONNECT capability filters.
- **IPLocate:** country-scoped public GitHub lists; only HTTP(S)-style IP/port entries
  are considered, and actual CONNECT support is tested separately.
- **FreeProxy.World and Spys.one:** country-filtered public pages parsed for HTTPS-
  capable, high-anonymity HTTP proxies. These are HTML scrapers, not documented APIs.
- **IPRoyal:** its public free-list page is parsed best-effort; it has no documented
  regional feed API, and the currently displayed page may contain no Germany or
  Singapore candidate.

Every candidate must be a public IP literal, is restricted to the monitor's saved
region, and is tested through HTTPS to Cloudflare's `loc=DE` or `loc=SG` trace before
being returned to the scheduler. The source country tag is not trusted as proof. The
probe checks current CONNECT reachability and the observed exit country, but cannot
establish who operates a public proxy, whether it is safe or lawful to use, its future
uptime, or its country accuracy for other sites. The proxy sees the target hostname and
traffic metadata; TLS protects target content only while certificate validation
succeeds. Do not route credentials, payments, or sensitive targets through these
anonymous lists. These integrations are not production-vetted; disable them with
`AUTO_PINGER_PUBLIC_PROXY_FEEDS=false` for sensitive workloads and use a provider-
approved, verified TLS gateway instead.

**Credentialed gateways:** Webshare, Decodo, Floppydata, IPRoyal paid products, and a
Shifter paid gateway are not vendor-specific automatic feeds here. They can use the
existing generic `AUTO_PINGER_EU_PROXY_URLS` / `AUTO_PINGER_ASIA_PROXY_URLS` settings
only when the account supplies an HTTPS-to-proxy gateway, credentials where needed,
and provider-confirmed Germany/Singapore exits. Store these URLs as Sensitive Suga
settings. Webshare advertises a free tier of 10 shared datacenter proxies and 1 GB per
month, but its free-tier material does not establish a TLS gateway or EU/Asia targeting;
do not assume it fits the regional arrays. See [Webshare free proxy details](https://help.webshare.io/en/articles/8375287-do-you-offer-proxies-for-free).

Decodo's offer is a **temporary three-day, 100 MB trial**, not permanently free; its
FAQ says a paid plan may activate after the trial unless canceled. Confirm the billing
terms and cancel in time if you do not want a paid conversion. See
[Decodo trial details](https://decodo.com/faq/billing/do-you-offer-a-free-trial).

**Browser-only options:** Proxyium, Hide.me's web proxy, ProxySite.com, Shifter Web
Proxy, and Webshare's browser extension do not provide a generic Auto-Pinger HTTP
CONNECT endpoint. They are for interactive browsing or browser configuration and are
not interchangeable with worker gateways or public proxy feeds.

**Cloudflare Workers relay:** this is a user-deployed architecture, not a ready-made
proxy endpoint. A Worker `fetch` relay is not a generic HTTP CONNECT gateway; its
inbound request location does not guarantee Germany/Singapore egress. A custom relay
would need separate deployment, authentication, strict target allowlisting, abuse
controls, and live egress-country checks, so no relay is silently enabled here.

No listed free/public service has been approved as a safe production provider. Local
mocked tests prove parser, filtering, caching, and fail-closed behavior only; they do
not verify live feed availability, provider permissions, or production egress. The
scheduler's concurrency settings bound work but are not hard RAM/CPU limits.
Configure any hard limits in Suga's service controls. See the
[one-service deployment guide](../../docs/separate-services.md) for the rollout
sequence and provider caveats.
