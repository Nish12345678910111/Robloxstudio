# Suga Auto Pinger worker

The Auto Pinger scheduler has no inbound HTTP server. For the single-service Suga
deployment, [`combined.mjs`](./combined.mjs) runs it beside the Telegram bot as a
separate supervised child process. Keep the existing Suga working directory at
`workers/suga`; the `telegram-bot/` workspace bundle is included inside it. Run
`npm ci --omit=dev` there to install both apps' production dependencies, then start
with `node combined.mjs`. When updating the canonical bot in
`services/nish-ai-telegramme`, run `node scripts/sync-suga-telegram-bundle.mjs` from
the repository root; this refreshes the in-worker workspace and its lockfile, and the
combined tests check for bundle drift.
Each worker process uses one `AUTO_PINGER_REGION` and claims only monitors assigned
to that region. In the combined Suga log stream, each line is tagged `[auto-pinger]`
or `[telegram-bot]` so either child's output is searchable; routine supervisor startup
lines are suppressed. The worker polls the shared Aiven database, claims at most
`AUTO_PINGER_MAX_BUFFERED_MONITORS` due targets, and runs no more than
`AUTO_PINGER_MAX_CONCURRENT_PINGS` requests at once. Monitor definitions and the latest
ping result, status, latency, and timestamp are stored in the single
`public."AUTO_PINGER_DATA"` table.

## Configure and run

1. On the **Vercel Production API** behind Cloudflare Pages, set `AIVEN_DATABASE_URL`
   to the existing writable Aiven PostgreSQL connection string used for account
   creation. The production Pages middleware proxies `/api/*` to Vercel, and the API
   reads Vercel's environment; Pages variables are not forwarded. Keep the value
   encrypted and use an SSL URL, typically ending in `?sslmode=require`.
2. In **Suga → the existing combined Telegram/Auto Pinger service → Environment/Secrets**,
   set `AIVEN_DATABASE_URL` to the exact same Aiven connection string. The combined
   launcher exposes it only to the worker child. The API and worker create/upgrade
   `public."AUTO_PINGER_DATA"`, save monitors, claim due checks, and update ping
   results. Do not use a read-only account. Allow database network access from both
   Vercel and Suga.
3. Set `AUTO_PINGER_REGIONS=us` in the **Vercel Production API** and
   `AUTO_PINGER_REGION=us` in the combined Suga service. Place the worker process in
   the matching physical Suga region. Redeploy the Vercel API after changing the
   region list. For any additional dropdown option, deploy another worker in that
   location with its matching `AUTO_PINGER_REGION`, then add its ID to
   `AUTO_PINGER_REGIONS`. Do not advertise a region without a live worker; otherwise
   those monitors stay queued. A worker `database-connected` log confirms a database
   check, not that the Vercel API discovered a region. For real server round-trip
   readings, set `AUTO_PINGER_HEALTH_URLS` in Vercel Production to a JSON region map,
   for example `{"us":"https://<public-suga-host>/health/autopinger"}`.
   Suga accepts `/health/autopinger` and `/health/autopingerupstream`; use a public
   HTTPS host and the matching region. This endpoint confirms listener reachability
   and region identity only; it does not establish database connectivity or guarantee
   Telegram/provider health.
4. The runtime applies the idempotent table/index schema automatically. Use the
   same Aiven role in Vercel and Suga, with permission to create/alter the schema and
   read, insert, update, and delete rows in `public."AUTO_PINGER_DATA"`.
   [`schema.sql`](./schema.sql) is available for administrators who want to
   pre-create the table, but the runtime role still needs the schema permissions
   for its bootstrap/upgrade checks. Do not use a read-only or DML-only role.
5. For existing monitor data still in legacy Neon shards, pause the old Suga
   worker and stop old-API writes at cutover. Run the one-time
   [`npm run migrate:autopinger-to-aiven`](../../package.json) importer from the
   repository root with `AIVEN_DATABASE_URL` and old
   `NEON_DATABASE_PINGER_N` source URLs available only in that local shell. It
   copies monitor fields and saved latest ping results without deleting source
   rows, and safely updates older copies when the source `updated_at` is newer.
   Verify its counts before retiring the Neon databases. These source variables
   are **not** needed in Vercel, Cloudflare Pages, or Suga after import.
6. No storage-quota environment variables are required. Preserve the existing Suga
   working directory `workers/suga`; the Telegram package is bundled at
   `telegram-bot/` as an npm workspace, so no sibling repository paths or additional
   service are required. Use Node.js 22.19+, install with `npm ci --omit=dev`, and
   start directly with `node combined.mjs` rather than `npm start` to avoid npm's
   SIGTERM wrapper error during normal Suga restarts. Suga dashboard variables are
   available through `process.env`; `.env` is not needed in production. The bounded
   worker defaults are a 10-second poll, two concurrent pings, 25 buffered monitors,
   and a 30-second request timeout. If logs show `database-not-configured`, add the
   Suga `AIVEN_DATABASE_URL` secret; if they show `database-scan-skipped`, check its
   safe error code for connectivity or database permissions. The worker keeps one pool connection across scans and ping
   batches, then retires it after at most five hours. An active database operation
   finishes before the pool closes an expired connection; the next scan reconnects
   without restarting Suga. A monitor's `next_ping_at` is its queue time; only due
   enabled rows for the worker's region are claimed, and the latest check updates that
   same row's `last_result`, `last_status_code`, `last_latency_ms`, and
   `last_checked_at`. The full URL and credentials are never logged.

The scheduler and concurrency settings bound workload but are not hard RAM/CPU
limits. Configure hard limits in Suga's service controls. See the
[separate-service deployment guide](../../docs/separate-services.md) for the
combined rollout sequence and provider caveats.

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
