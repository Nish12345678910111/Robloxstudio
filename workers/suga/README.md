# Suga Auto Pinger worker

The Auto Pinger scheduler runs as a background process inside the **one existing Suga
service**, supervised beside the Telegram bot by [`combined.mjs`](./combined.mjs). The
bot's HTTP listener exposes authenticated region-health and resource-metrics routes;
both require the shared `AUTO_PINGER_AUTH_KEY`. Keep the existing Suga working
directory at `workers/suga`; the `telegram-bot/` workspace bundle is included inside
it. Run `npm ci --omit=dev` there and start with `node combined.mjs`.

When updating the canonical bot in `services/nish-ai-telegramme`, run
`node scripts/sync-suga-telegram-bundle.mjs` from the repository root; this refreshes
the in-worker workspace and its lockfile, and the combined tests check for bundle drift.
The worker uses the single configured `AUTO_PINGER_REGION` and claims only monitors
assigned to that region. Regional scheduler logs use neutral labels such as
`[us-auto-pinger]`; the combined Suga log stream also keeps `[telegram-bot]` for bot
output. Routine supervisor startup lines are suppressed. The worker polls the shared
database, claims at most `AUTO_PINGER_MAX_BUFFERED_MONITORS` due targets, and runs no
more than `AUTO_PINGER_MAX_CONCURRENT_PINGS` requests at once. Monitor definitions and
the latest ping result, status, latency, and timestamp are stored in the single
`public."AUTO_PINGER_DATA"` table.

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
3. Keep this as **one Suga service** with one operator-verified
   `AUTO_PINGER_REGION`. Set the Vercel `AUTO_PINGER_REGIONS` list only to regions
   backed by verified execution. Do not create separate regional Suga service objects
   or treat multiple path prefixes to the same process as separate ping origins.
4. In Vercel Production, set `AUTO_PINGER_HEALTH_URLS` to a JSON map containing only
   real, verified public HTTPS health URLs for the configured region(s). Root paths
   (`/health/autopinger` or `/health/autopingerupstream`) and matching region-prefixed
   paths are parsed by the app, but this repository contains no Suga router
   configuration, hostname, or path-to-worker mapping. The selected single-host path
   dispatch has not been verified to reach distinct regional workers. Do not configure
   placeholder hosts or claim unverified regions.
5. Set the exact same high-entropy `AUTO_PINGER_AUTH_KEY` as a Sensitive secret in
   Vercel Production and the existing Suga service. Generate it locally (for example,
   `openssl rand -hex 32`). Both the health-identity and metrics endpoints require
   this key; the Vercel API sends it only server-to-server, and the existing signed-in
   API session check remains required. Missing/invalid keys fail closed. Never put the
   key in a browser bundle, source, `.env` example, URL, log, or response.
6. Latency is measured by the authenticated server-side health probe. CPU and RAM
   percentages are returned only when cgroup limits are available, clamped to 0–100%,
   and unavailable readings remain unavailable. Recommendations require actual usage
   measurements; host-wide guesses are not used. Health identity does not prove
   database connectivity or unrelated service health.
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
   service are required. Use Node.js 22.19+, install with `npm ci --omit=dev`, and
   start directly with `node combined.mjs` rather than `npm start` to avoid npm's
   SIGTERM wrapper error during normal Suga restarts. Suga dashboard variables are
   available through `process.env`; `.env` is not needed in production. The bounded
   worker defaults are a 10-second poll, two concurrent pings, 25 buffered monitors,
   and a 30-second request timeout. If logs show `database-not-configured`, add the
   Suga `AIVEN_DATABASE_URL` secret; if they show `database-scan-skipped`, check its
   safe error code for connectivity or database permissions. The worker keeps one pool
   connection across scans and ping batches, then retires it after at most five hours.
   An active database operation finishes before the pool closes an expired connection;
   the next scan reconnects without restarting Suga. A monitor's `next_ping_at` is its
   queue time; only due enabled rows for the worker's region are claimed, and the
   latest check updates that same row's `last_result`, `last_status_code`,
   `last_latency_ms`, and `last_checked_at`. The full URL and credentials are never
   logged.

The scheduler and concurrency settings bound workload but are not hard RAM/CPU
limits. Configure hard limits in Suga's service controls. See the
[one-service deployment guide](../../docs/separate-services.md) for the rollout
sequence and provider caveats.

Each row stores an account UUID, a credential-free HTTP(S) target, method,
interval, region, pause/schedule fields, and the most recent result/status/
latency/timestamps. No username, password, custom header, request body, or response
body is stored. Results are updated on the monitor row; this table does not keep a
separate historical ping log. There is no TTL cleanup or automatic target deletion.
A monitor is removed only by its signed-in owner using the explicit delete action.

Suga rejects non-public, loopback, private, link-local, reserved, and cloud metadata
addresses. It resolves every address and repeats the check in the socket lookup to
reduce DNS-rebinding risk. Redirects are not followed, response bodies are not
buffered, and each request has an `AbortController` timeout. Logs contain only
bounded event names and sanitized error codes, never target URLs or connection
strings.
