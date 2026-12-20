# One Suga service: Telegram bot and Auto Pinger

The combined Suga service runs the Telegram bot and Auto Pinger as **two supervised
Node processes in one deployment**. It is not one shared application process: the
launcher in [`workers/suga/combined.mjs`](../workers/suga/combined.mjs) starts both,
prefixes each output line with `[telegram-bot]` or `[auto-pinger]` in the shared Suga
log stream, and shuts them down together. It emits no routine combined-startup lines;
errors are labeled with the affected child. The Telegram child does not receive
`AIVEN_DATABASE_URL` or `AUTO_PINGER_*`; the worker child receives only its
database/region settings and basic runtime variables.

## Suga deployment settings

Configure the existing Suga service as follows:

- **Repository/branch:** `Nish12345678910111/Robloxstudio`, `main` (or the intended release branch).
- **Working directory:** keep the existing `workers/suga` setting. This package now
  contains a `telegram-bot/` workspace bundle, so the deployed worker directory has
  both applications without reaching outside the selected working directory.
- **Runtime:** Node.js 22.19+.
- **Install/build command:** `npm ci --omit=dev`. The workspace lock installs the
  worker and bundled Telegram bot dependencies together.
- **Start command:** `node combined.mjs`. The launcher resolves both applications
  within the existing `workers/suga` directory. Use direct Node startup rather than
  `npm start`; it avoids npm's SIGTERM wrapper errors during normal Suga restarts.
- **Storage:** attach the persistent volume at `/data` for the bot if it uses
  `BUSINESS_DB_PATH=/data/nish-business.sqlite`. The Auto Pinger worker does not use
  that volume.
- **Networking:** preserve the existing Suga port mapping (shown as port 80 in the
  shared dashboard screenshot). The Telegram app listens on `0.0.0.0` and defaults
  to `PORT=3000`; set `PORT` to the port Suga routes to, or adjust the internal
  target port to match. The Auto Pinger worker itself has no inbound HTTP server.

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
BUSINESS_DB_PATH=/data/nish-business.sqlite
HOST=0.0.0.0
PORT=<the internal port routed by Suga, commonly 3000>
```

`TEMPAICHAT_API_URL` is optional if the bot's built-in default is correct. Other bot
options are documented in [`services/nish-ai-telegramme/.env.example`](../services/nish-ai-telegramme/.env.example).
The launcher deliberately removes `AIVEN_DATABASE_URL` and `AUTO_PINGER_*` from the
Telegram child, and does not pass Telegram secrets or bot `DATABASE_URL` values to the
worker child. Do not set custom variables with the reserved `SUGA_` prefix.

### Vercel API Production (behind Cloudflare Pages)

On the production branch, Cloudflare Pages middleware proxies `/api/*` requests to
`https://nishcloudphone.vercel.app`; the Vercel API route reads its settings from
Vercel's `process.env`. Cloudflare Pages does **not** forward its environment
variables to that API. Configure these values in the **Vercel Production** environment
for the API project:

```text
AIVEN_DATABASE_URL=<the exact same writable SSL-enabled Aiven URL>
AUTO_PINGER_REGIONS=us
AUTO_PINGER_HEALTH_URLS={"us":"https://<public-suga-host>/health/autopinger"}
```

`AUTO_PINGER_HEALTH_URLS` is a JSON object mapping each configured region to its
public HTTPS Suga health URL. Both `/health/autopinger` and
`/health/autopingerupstream` are accepted. The response verifies only that the
listener is reachable and identifies the configured region; it does not prove Aiven
connectivity or upstream-provider availability.

Use the plural `AUTO_PINGER_REGIONS` on the Vercel API and singular
`AUTO_PINGER_REGION` on the Suga worker. Set `us` only when the worker is deployed in
the matching physical US region. Redeploy the Vercel API after changing its variables.
If the dashboard says “No ping servers are configured,” the API is returning an empty
region list; check `AUTO_PINGER_REGIONS` in the Vercel **Production** environment and
the latest API deployment. Setting it only in Cloudflare Pages will not change the
production API response. If testing a preview that runs the Pages Functions directly
instead of proxying to Vercel, configure the corresponding API variables in that
preview's Pages environment as well.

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
allocation** and a restart of the service restarts both. The requested Telegram target
of **50% RAM and 2% CPU** is not configured or verified by this repository; set any
provider limits in Suga's actual resource controls. `RESOURCE_MEMORY_PERCENT` and
`RESOURCE_CPU_PERCENT` are admission-control thresholds, not container reservations.
In particular, do not set `RESOURCE_CPU_PERCENT=2`; it is outside the supported range
and does not reserve CPU. Auto Pinger's bounded scheduler defaults (10-second poll,
two concurrent pings, 25 buffered monitors) limit its work but are not hard RAM/CPU
limits. Combined usage may exceed a small plan; verify provider quotas directly.

Free-plan eligibility, persistent-volume quotas, process sleeping, and actual
resource limits have not been verified here. A provider may stop or restart the
combined service; direct Node signal handling avoids npm's misleading command-error
wrapper but cannot prevent provider lifecycle logs.

## Monitoring behavior and checks

Auto Pinger checks public HTTP(S) targets only. Private, loopback, reserved, and
metadata addresses are rejected; DNS is checked again at connection time, redirects
are not followed, and response bodies are not buffered. Each monitor is claimed only
by the worker whose `AUTO_PINGER_REGION` matches its saved `serverRegion`.

`public."AUTO_PINGER_DATA"` is the only monitor/queue table. Each row's
`next_ping_at` is its due time: the worker claims only rows whose time is due and whose
region matches, then records the latest result, status, latency, and `last_checked_at`
on that same row. It does not ping every row on every scan or create a separate
request/history table. The scheduler scans every 10 seconds by default; each monitor
keeps its own interval (30 seconds to 24 hours).

The worker uses a single PostgreSQL pool connection and keeps it across scheduler
scans and ping batches. The pool retires it after a maximum five-hour lifetime; an
expired client is closed when its active query/transaction releases it, so connection
rotation does not interrupt in-flight database work. The next database operation
reconnects automatically; this does not restart the Suga service or alter monitor
schedules.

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
and filtering of Auto Pinger secrets away from the bot process. The worker tests verify
that only enabled, region-matched rows whose `next_ping_at` is due are pinged, that the
latest result is written back to the same table row, and that the pool is configured
for a five-hour maximum connection lifetime. Passing local tests does not verify live
Suga settings, live Aiven credentials/network permissions, the worker's physical
region, or provider quotas. Those require deployment-dashboard configuration.
