# One Suga service: Telegram bot and Auto Pinger

The combined Suga service runs the Telegram bot and Auto Pinger as **two supervised
Node processes in one deployment**. It is not one shared application process: the
launcher in [`workers/suga/combined.mjs`](../workers/suga/combined.mjs) starts both,
prefixes each output line with `[telegram-bot]` or `[us-auto-pinger]` in the shared
Suga log stream, and shuts them down together. The one scheduler claims due monitors
for `us`, `eu`, and `asia`; US requests leave directly, while EU and Asia use isolated,
region-specific proxy pools. Each pool can contain up to 10 operator-configured TLS
gateways or use the backward-compatible single Oxylabs route. The default-enabled
public-feed fallback can add same-region public HTTP CONNECT candidates for HTTPS
targets after a Cloudflare country-trace check; those anonymous candidates are not
trustworthy production proxies. Failover stays inside the saved region and never sends
an EU check through Asia or US. When TLS/CONNECT setup exceeds
`AUTO_PINGER_PROXY_SLOW_CONNECT_MS` (5 seconds by default), the worker tries the next
same-region endpoint; once the tunnel is ready, slow target response time remains part
of the monitor result rather than triggering a proxy switch.
The Telegram child receives the US health identity, shared auth key, allowlisted
operator-configured proxy-region IDs, and a non-secret public-feed-enabled flag for
status reporting. It does not receive proxy URLs or passwords, the database URL, or
scheduler settings. “Feed fallback enabled” means candidates will be fetched and
country-checked when a due EU/Asia HTTPS monitor runs; the health response does not
claim candidate availability or prove live egress.

## Suga deployment settings

Configure the existing Suga service as follows:

- **Repository/branch:** `Nish12345678910111/Robloxstudio`, `main` (or the intended release branch).
- **Working directory:** keep the existing `workers/suga` setting. This package now
  contains a `telegram-bot/` workspace bundle, so the deployed worker directory has
  both applications without reaching outside the selected working directory.
- **Runtime/build:** use the `Dockerfile` in the existing `workers/suga` working
  directory (build context `workers/suga`). It uses Node.js 22, runs
  `npm ci --omit=dev` for the worker and bundled Telegram bot dependencies together,
  installs `iputils-ping`, and grants
  `CAP_NET_RAW` to the `ping` executable only. The service process runs as the
  unprivileged `node` user. A plain Node buildpack is insufficient unless it installs
  the same ICMP package and applies the same executable-only capability.
- **Start command:** the image starts `node combined.mjs` directly. The launcher
  resolves both applications within `workers/suga`; direct Node startup avoids npm's
  SIGTERM wrapper errors during normal Suga restarts. The container host must preserve
  the `ping` file capability and allow raw ICMP sockets; after deployment, verify from
  the runtime as its normal user with `ping -n -c 1 -W 1 127.0.0.1`. Do not run the
  Node service as root or report a successful ping unless an actual echo reply arrived.
- **Storage:** attach the persistent volume at `/data` for the bot if it uses
  `BUSINESS_DB_PATH=/data/nish-business.sqlite`. The Auto Pinger worker does not use
  that volume.
- **Networking:** preserve the existing Suga port mapping (shown as port 80 in the
  shared dashboard screenshot). The Telegram app listens on `0.0.0.0` and defaults
  to `PORT=3000`; set `PORT` to the port Suga routes to, or adjust the internal
  target port to match. The combined deployment's listener exposes authenticated
  region-health and resource-metrics routes on that port; both require
  `AUTO_PINGER_AUTH_KEY`.

The launcher passes all child stdout/stderr through to Suga. A healthy worker logs
`worker-started` and, after a successful schema/claim query, one
`database-connected` event. The Telegram child logs its safe startup diagnostics and
`Authenticated with Telegram Bot API` when its token and outbound connection work.
If either child exits unexpectedly, the launcher logs a sanitized service/code and
stops the other child so Suga can restart the combined deployment.

## Environment variables

### Suga service

Set the bot and worker values in the same Suga service environment. Use Suga's
Sensitive setting for secrets:

```text
TELEGRAM_BOT_TOKEN=<BotFather token>
TEMPAICHAT_API_TOKEN=<the exact Nish/Pages upstream token>
BOT_CHAT_PASSWORD=<strong private-chat password>
AIVEN_DATABASE_URL=<writable SSL-enabled Aiven PostgreSQL URL>
AUTO_PINGER_REGION=us
AUTO_PINGER_EU_PROXY_URLS=<Sensitive JSON array of HTTPS Germany proxy gateways>
AUTO_PINGER_ASIA_PROXY_URLS=<Sensitive JSON array of HTTPS Singapore proxy gateways>
AUTO_PINGER_PUBLIC_PROXY_FEEDS=true
AUTO_PINGER_PUBLIC_PROXY_CACHE_MS=60000
# Or leave both pools unset and use the legacy Oxylabs gateway:
AUTO_PINGER_OXYLABS_PROXY_URL=<Sensitive HTTPS Oxylabs Residential Proxy URL>
AUTO_PINGER_AUTH_KEY=<same high-entropy secret used by the Vercel API>
BUSINESS_DB_PATH=/data/nish-business.sqlite
HOST=0.0.0.0
PORT=<the internal port routed by Suga, commonly 3000>
```

`TEMPAICHAT_API_URL` is optional if the bot's built-in default is correct. Other bot
options are documented in [`services/nish-ai-telegramme/.env.example`](../services/nish-ai-telegramme/.env.example).
The launcher passes `AUTO_PINGER_REGION`, the validated `AUTO_PINGER_AUTH_KEY`,
and derived allowlisted proxy-region IDs to the Telegram health listener. It does not
pass proxy URLs/passwords, `AIVEN_DATABASE_URL`, or scheduler settings to that child.
The worker receives the configured region pools or legacy Oxylabs URL, but not the auth
key. Telegram secrets and bot `DATABASE_URL` values are not passed to the Auto Pinger
worker. The two public-feed settings are passed only to the scheduler child; the health
listener gets only a derived, non-secret enabled/disabled flag. Feed fallback defaults
on; set `AUTO_PINGER_PUBLIC_PROXY_FEEDS=false` to turn it off. The feed cache defaults
to 60,000 ms and accepts 15,000–900,000 ms. Discovery runs only for due saved EU/Asia
HTTPS monitors, never for US or plaintext checks. The dashboard reports “Feed fallback
enabled” when enabled, not that any candidate is currently usable. Do not set custom
variables with the reserved `SUGA_` prefix. No extra public-region setting is needed.

### Vercel API Production (behind Cloudflare Pages)

On the production branch, Cloudflare Pages middleware proxies `/api/*` requests to
`https://nishcloudphone.vercel.app`; the Vercel API route reads its settings from
Vercel's `process.env`. Cloudflare Pages does **not** forward its environment
variables to that API. Configure the values in the **Vercel Production** environment
for the API project:

```text
AIVEN_DATABASE_URL=<the exact same writable SSL-enabled database URL>
AUTO_PINGER_REGIONS=us,eu,asia
AUTO_PINGER_HEALTH_URLS=<JSON map containing the existing public US Suga health URL>
AUTO_PINGER_AUTH_KEY=<same high-entropy secret configured in the Suga service>
```

`AUTO_PINGER_REGIONS` controls the provider-neutral Nish Server choices shown in the
signed-in dashboard. Set it to `us,eu,asia` to expose the three supported routes. The
health response reports “Proxy configured” only when explicit HTTPS gateway arrays or
the legacy Oxylabs setting parse successfully. If public feeds are enabled, the cards
instead show “Feed fallback enabled”; that confirms only the setting, not the presence
of a usable candidate. Candidates are discovered and checked only when a due EU/Asia
HTTPS monitor runs. Do not create separate regional Suga services.

`AUTO_PINGER_HEALTH_URLS` remains an operator-owned JSON object containing the
existing public HTTPS health URL for the US Suga listener, for example a map with only
the `us` entry. The Vercel API uses this authenticated US health response to read the
allowlisted configured proxy-region IDs and whether public-feed fallback is enabled.
It does not need per-region Suga health URLs and does not treat labels, URL path
prefixes, or a parsed proxy URL as proof of live egress or candidate availability. The
scheduler checks saved EU/Asia HTTPS monitors through the same Suga service and its
same-region configured plus country-verified candidate pool.

Both the health identity and `/health/autopinger/metrics` endpoint require the same
`AUTO_PINGER_AUTH_KEY` bearer value. The Vercel API validates the key before probing
and sends `Authorization: Bearer ...` only from server-side code; the signed-in API
session check remains in force. Missing or invalid key configuration fails closed and
returns no protected health or resource readings. The key is never sent to the browser,
returned in API payloads, or written to logs. Generate a high-entropy value locally
(for example, `openssl rand -hex 32`) and store that exact value as a Sensitive secret
in both Vercel Production and the existing Suga service. Do not put the value in a
`.env` example, source file, commit, URL, or log.

The US server-card latency is the authenticated health-check round trip. Proxy-region
cards deliberately show no synthetic host latency or CPU/RAM; CPU/RAM is not applicable
for proxy routes. A saved EU/Asia check's recorded latency includes the proxy hop. CPU
and RAM for the direct US runtime are returned only when cgroup limits are available,
remain bounded to 0–100%, and are not inferred from host-wide totals. Recommendations
use measured CPU/RAM only for healthy direct servers. Health identity and a configured
proxy flag do not prove database connectivity, provider credentials, or a German/
Singapore egress address.

Set the existing `AUTO_PINGER_REGIONS` to `us,eu,asia` in the Vercel **Production API**
environment and keep the existing US public health URL in `AUTO_PINGER_HEALTH_URLS`.
In the existing Suga service, configure either two provider-specific JSON arrays
(`AUTO_PINGER_EU_PROXY_URLS` for verified Germany exits and
`AUTO_PINGER_ASIA_PROXY_URLS` for verified Singapore exits) or the legacy
`AUTO_PINGER_OXYLABS_PROXY_URL`. Each pool accepts up to 10 HTTPS proxy gateway URLs;
requests retry another endpoint in the same region after proxy errors/timeouts, with a
short cooldown for failed endpoints. Configure at least two distinct,
provider-approved URLs per region for actual gateway switching; a single URL (including
the legacy single Oxylabs setting) has no alternate endpoint for application-level
failover. Each pool may mix vendors if every URL is a TLS-enabled gateway with a
provider-confirmed exit in that region. The default slow-connect threshold is 5 seconds
and is tunable from 250 to 30,000 ms with `AUTO_PINGER_PROXY_SLOW_CONNECT_MS`; it
measures gateway TLS/CONNECT setup and does not include the target response. Manual
proxy settings reject plain-HTTP and SOCKS URLs. Separately, the default-enabled
no-key public feeds are automatically queried for same-region HTTPS targets; the
worker accepts only public IP literals and checks each candidate's exit through
Cloudflare's location trace. This check does not establish proxy safety, operator
identity, future uptime, or trustworthiness. Public proxies can observe the target
hostname and traffic metadata, so disable them for sensitive monitors with
`AUTO_PINGER_PUBLIC_PROXY_FEEDS=false`. Never paste scraped public endpoints into the
manual credentialed-gateway settings. Keep gateway URLs and credentials as Sensitive
settings in Suga only. Redeploy Vercel after changing its
variables. Setting Vercel values only in Cloudflare Pages does not change production
API behavior. For Pages previews that execute their Functions instead of proxying to
Vercel, configure equivalent API variables in that preview environment, but never
expose the shared auth key to client-side code. The [Suga provider guide](../workers/suga/README.md#provider-options-and-compatibility)
distinguishes no-key feeds, credentialed gateways, browser-only web proxies, and a
user-deployed Cloudflare relay; those categories are not interchangeable.

The same writable, SSL-enabled Aiven URL must be present in Vercel and Suga and allow
connections from both. The runtime creates/upgrades the single
`public."AUTO_PINGER_DATA"` table; the database role needs schema and table permissions.
Cloudflare Pages still needs its existing `DATABASE_CONNECTION_KEY` to authenticate
its proxy to Vercel; it is not the Auto Pinger database URL. No Neon shard or
storage-quota variables are required.

## Existing monitor data

If monitors/results remain in legacy Neon shards, pause the old worker and stop
old-API writes at cutover. Run the one-time
[`npm run migrate:autopinger-to-aiven`](../package.json) importer from the repository
root with `AIVEN_DATABASE_URL` and the old `NEON_DATABASE_PINGER_N` source URLs in
that local shell. The importer preserves source rows and can be rerun to apply newer
source updates. Verify counts before retiring the sources. Do not put legacy Neon
variables into the deployed Suga, Vercel API, or Cloudflare Pages environments.

## Resource and free-plan limits

With the requested same-service setup, both child processes share **one Suga service
allocation** and a restart of the service restarts both. This repository cannot set a
hard per-instance RAM cap through the Dockerfile or an environment variable: configure
the memory limit in Suga's service/instance resource controls, which must cover both
child processes. Verify a finite cgroup `memory.max` on the deployed instance before
calling that cap active. `RESOURCE_MEMORY_PERCENT` and `RESOURCE_CPU_PERCENT` are
admission-control thresholds, not container reservations. The requested Telegram target
of **50% RAM and 2% CPU** is still not configured or verified here; in particular, do
not set `RESOURCE_CPU_PERCENT=2`, which is outside the supported range and does not
reserve CPU.

Auto Pinger's workload bounds (10-second poll, two concurrent pings by default,
maximum four; 25 buffered monitors by default, maximum 50) and staggered initial checks
reduce bursts but are not hard RAM/CPU limits. The dashboard refreshes server metrics
every 30 seconds. Combined usage may exceed a small plan; verify provider quotas
with Suga directly.

Free-plan eligibility, persistent-volume quotas, process sleeping, and actual
resource limits have not been verified here. A provider may stop or restart the
combined service; direct Node signal handling avoids npm's misleading command-error
wrapper but cannot prevent provider lifecycle logs.

## Monitoring behavior and checks

Auto Pinger accepts public HTTP(S) targets; private, loopback, reserved, and metadata
addresses are rejected. Direct US requests revalidate DNS at connection time. For
proxy routes, the worker validates every DNS answer as public, pins the request to a
validated public IP, preserves the public hostname for HTTP Host/TLS SNI, and routes
through the selected HTTPS proxy gateway. Regional failover retries another configured
endpoint only within the monitor's saved region. Redirects are not followed, and response bodies
are not buffered except for bounded keyword checks. ICMP uses the image-provided
`iputils-ping` executable from US only; the subprocess receives a validated numeric
public address with `shell: false` and a bounded deadline. EU/Asia ICMP is rejected
and is never simulated. If the Suga host removes the ping executable or blocks its
raw-socket capability, ICMP fails closed rather than returning fabricated success.

`public."AUTO_PINGER_DATA"` is the only monitor/queue table. Each row's
`next_ping_at` is its due time: the one scheduler claims only due rows assigned to
`us`, `eu`, or `asia`, then records the latest result, status, latency, and
`last_checked_at` on that same row. It does not ping every row on every scan or create
a separate request/history table. The scheduler scans every 10 seconds by default;
each monitor keeps its own interval (30 seconds to 24 hours).

The worker uses a single PostgreSQL pool connection and keeps it across scheduler
scans and ping batches. The pool retires it after a maximum five-hour lifetime; an
expired client is closed when its active query/transaction releases it, so connection
rotation does not interrupt in-flight database work. The next database operation
reconnects automatically; this does not restart the Suga service or alter monitor
schedules. Keep the worker at one service replica unless the database connection budget
explicitly accounts for one pool per replica.

Unlike the long-running Suga worker, the Vercel/Pages API pool is for serverless
isolates: it still caps each pool at one client and closes idle clients after five
seconds. This avoids holding database connections across warm API requests; the Suga
worker keeps its separate persistent connection and five-hour rotation.

PostgreSQL SQLSTATE `53300` means `too_many_connections`, not storage exhaustion. Suga
now classifies it as transient connection pressure, discards an acquired failed client,
logs only the safe error code, skips the affected scan, and retries on the next bounded
poll. A persistent `53300` means the database's available connection slots are being
used elsewhere or the configured plan/endpoint is too small; review other API/service
pools and replica counts, and use the database provider's compatible connection-pooling
endpoint or increase capacity only after checking the total client budget. Only disk-full
SQLSTATE `53100` is mapped to the monitor-storage-full response. The worker's one-client
pool cannot determine which external client caused a connection-limit event.
From the repository root, run the site/worker tests and build:

```sh
npm test
npm run build
```

Check the Telegram package independently:

```sh
cd services/nish-ai-telegramme
npm ci
npm run lint
npm run build
npm test
```

The combined-service test verifies process startup, one clear log label per child,
and filtering of Auto Pinger secrets away from the bot process. Worker tests verify
mocked US/EU/Asia dispatch, feed parsing/caching and location-probe failure behavior,
due-row claims, proxy error handling, and that the latest result is written back to
the same table row. Passing local tests does not verify Suga settings, Aiven
credentials/network permissions, live feed availability, provider quotas, or the
production proxy exit address. No production proxy endpoints are configured in this
repository, so live regional egress remains unverified; do not claim
Germany/Singapore execution until authenticated deployed checks confirm both location
and monitor results.
