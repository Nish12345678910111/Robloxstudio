# Suga Auto Pinger worker

The Auto Pinger scheduler runs as a background process. In the combined Suga
deployment, [`combined.mjs`](./combined.mjs) supervises it beside the Telegram bot;
the bot's public HTTP listener exposes a minimal region health route and, when
configured, a token-protected resource-metrics route. For a separate worker-only
regional instance, start `node index.mjs`; it binds its health and metrics listener to
`HOST` and `PORT`. Keep the existing Suga working directory at `workers/suga`; the
`telegram-bot/` workspace bundle is included inside it. Run `npm ci --omit=dev` there
to install production dependencies, then start with `node combined.mjs` for the
existing combined deployment or `node index.mjs` for worker-only regional instances.
When updating the canonical bot in `services/nish-ai-telegramme`, run
`node scripts/sync-suga-telegram-bundle.mjs` from the repository root; this refreshes
the in-worker workspace and its lockfile, and the combined tests check for bundle drift.
Each worker process uses one `AUTO_PINGER_REGION` and claims only monitors assigned
to that region. Regional scheduler logs use neutral labels such as `[us-auto-pinger]`;
the combined Suga log stream also keeps `[telegram-bot]` for bot output. Routine
supervisor startup lines are suppressed. The worker polls the shared database, claims at most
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
3. Keep the Vercel Production API region list limited to workers that are actually
   deployed and reachable. The selected target is `us,eu,asia`, but do not enable `eu`
   or `asia` until each has a separate worker instance and a passing health probe.
   `AUTO_PINGER_REGION` is singular on each worker; `AUTO_PINGER_REGIONS` is plural on
   Vercel and controls the public Nish Server options. A worker
   `database-connected` log confirms a database check, not that the API discovered a
   live region.
4. For the existing combined US service, set `AUTO_PINGER_REGION=us` and
   `AUTO_PINGER_METRICS_TOKEN=<same random 32-byte hex secret as Vercel>` in Suga.
   For separate EU and Asia-Pacific worker-only Suga services, use working directory
   `workers/suga`, install with `npm ci --omit=dev`, start with `node index.mjs`, and
   set `AUTO_PINGER_REGION=eu` or `AUTO_PINGER_REGION=asia`, the same database URL,
   the same metrics token, `HOST=0.0.0.0`, and the service's public `PORT`. Each
   instance claims only its own region's monitors. Never run the Telegram bot twice
   in polling mode just to create another region.
5. In Vercel Production set `AUTO_PINGER_HEALTH_URLS` to JSON. For a path-routed
   shared host, the target map is
   `{"us":"https://<shared-suga-host>/us/health/autopinger","eu":"https://<shared-suga-host>/eu/health/autopinger","asia":"https://<shared-suga-host>/asia/health/autopinger"}`.
   The code accepts these region-prefixed paths, but a router must actually dispatch
   each path to its distinct Suga instance; the hostname and Suga routing support have
   not been provided or verified. If path routing is unavailable, use one public
   HTTPS hostname per instance and the root path `/health/autopinger`. Both that path
   and `/health/autopingerupstream` are accepted. Do not configure placeholder hosts
   as live endpoints.
6. Set `AUTO_PINGER_METRICS_TOKEN` in the Vercel Production API and every regional
   instance to the same high-entropy secret (generate locally, e.g. `openssl rand
   -hex 32`). Vercel sends it only in a server-to-server authorization header; it is
   not returned to browsers or logged. Latency is measured by the health probe.
   CPU/RAM percentages are reported only when the service runtime exposes cgroup
   limits; otherwise the dashboard says usage is unavailable. Health checks confirm
   reachability and region identity, not database or unrelated service health.
7. The runtime applies the idempotent table/index schema automatically. Use the
   same Aiven role in Vercel and Suga, with permission to create/alter the schema and
   read, insert, update, and delete rows in `public."AUTO_PINGER_DATA"`.
   [`schema.sql`](./schema.sql) is available for administrators who want to
   pre-create the table, but the runtime role still needs the schema permissions
   for its bootstrap/upgrade checks. Do not use a read-only or DML-only role.
8. For existing monitor data still in legacy Neon shards, pause the old Suga
   worker and stop old-API writes at cutover. Run the one-time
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
