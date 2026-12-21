# Suga Auto Pinger worker

The Auto Pinger scheduler runs inside the **one existing Suga service**, supervised
beside the Telegram bot by [`combined.mjs`](./combined.mjs). The worker claims due
monitor rows for `us`, `eu`, and `asia`; US requests go directly from Suga, while EU
and Asia HTTP(S) requests use the configured Oxylabs Residential Proxy route (Germany
and Singapore, respectively). No regional Suga deployments are required.

The combined launcher gives the proxy credential only to the scheduler process. The
Telegram health listener receives only the validated region IDs used to report
configuration; it never receives the proxy URL or password. Vercel probes the
authenticated US health endpoint and reports proxy configuration separately from
live regional egress. A “proxy configured” response means the Suga setting has a
recognized shape, not that an exit location has been verified.

When updating the canonical bot in `services/nish-ai-telegramme`, run
`node scripts/sync-suga-telegram-bundle.mjs` from the repository root; this refreshes
the in-worker workspace and its lockfile, and the combined tests check for bundle drift.
The worker uses neutral scheduler logs such as `[us-auto-pinger]`; the combined Suga
log stream also keeps `[telegram-bot]` for bot output. Routine supervisor startup
lines are suppressed. The worker polls the shared database, claims at most
`AUTO_PINGER_MAX_BUFFERED_MONITORS` due targets, and runs no more than
`AUTO_PINGER_MAX_CONCURRENT_PINGS` requests at once. Monitor definitions and the
latest ping result, status, latency, and timestamp are stored in the single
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
3. Keep one Suga service with `AUTO_PINGER_REGION=us` for the direct US health route.
   The scheduler in that service claims the saved `us`, `eu`, and `asia` monitor rows.
   Vercel's existing `AUTO_PINGER_REGIONS` setting controls which choices and cards
   the dashboard shows. The authenticated US health response separately reports
   whether each proxy route has a recognized configuration; an EU/Asia check still
   fails closed if the proxy setting is missing or invalid.
4. For real EU/Asia egress, set the single Suga-only
   `AUTO_PINGER_OXYLABS_PROXY_URL` value to the account's HTTPS Residential Proxy
   gateway URL. The expected form is
   `https://customer-<proxy-username>:<proxy-password>@pr.oxylabs.io:7777`. Keep this
   credential Sensitive and **only in Suga**; do not add it to Vercel, Cloudflare
   Pages, the Telegram child, source, logs, or browser code. The worker appends the
   verified `-cc-DE` tag for Germany and `-cc-SG` for Singapore. Do not put a country
   or region tag in the base username. No live proxy credential is present in the repo,
   and no live egress check has been performed.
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

   The bounded worker defaults are a 10-second poll, two concurrent pings, 25 buffered
   monitors, and a 30-second request timeout. If logs show `database-not-configured`,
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

The repository has mocked routing and health-probe tests, but local tests cannot prove
that the provider account accepts the credentials or returns a German/Singapore exit.
Verify actual egress only after the operator-provided Suga setting is deployed, using
an approved target and an external location check. Until then, regional execution is
implemented but not live-verified.

The scheduler's concurrency settings bound work but are not hard RAM/CPU limits.
Configure any hard limits in Suga's service controls. See the
[one-service deployment guide](../../docs/separate-services.md) for the rollout
sequence and provider caveats.
