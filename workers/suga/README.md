# Suga Auto Pinger worker

The code supports up to three separately addressable US Suga instance slots:

| Instance | `AUTO_PINGER_REGION` | Dashboard label |
| --- | --- | --- |
| Primary | `us` | NISH SERVER 1 |
| Secondary | `us-2` | NISH SERVER 2 |
| Tertiary | `us-3` | NISH SERVER 3 |

Each instance claims only its own queue lane from the shared database. The health and
metrics URL for each card must point to that same instance. A URL reports one
container's readings; never reuse one URL for multiple cards or present copied values
as separate CPU/RAM measurements. If an instance has no URL, the dashboard marks it
not configured and does not allow new monitors to be assigned to it.

## Deploy the primary and additional instances

1. In Vercel Production, set `AIVEN_DATABASE_URL` to the existing writable,
   SSL-enabled Aiven PostgreSQL URL used by account creation.
2. In the primary Suga service, use this directory as the build context and set the
   same `AIVEN_DATABASE_URL`, `AUTO_PINGER_REGION=us`, and
   `AUTO_PINGER_WORKER_ONLY=false`. This is the combined Telegram + Auto Pinger
   service that already exists.
3. To run another instance, create a separate Suga service from this same image,
   set `AUTO_PINGER_REGION=us-2` (or `us-3`) and `AUTO_PINGER_WORKER_ONLY=true`,
   and set the same database URL and `AUTO_PINGER_AUTH_KEY`. Worker-only mode runs
   the scheduler and protected health listener without starting a duplicate Telegram
   bot. Assign each service its own public HTTPS URL.
4. In Vercel Production, keep `AUTO_PINGER_REGIONS=us` and set
   `AUTO_PINGER_HEALTH_URLS` to a JSON object with one distinct URL per deployed
   instance, for example:

   ```json
   {
     "us": "https://server-1.example/health/autopinger",
     "us-2": "https://server-2.example/health/autopinger",
     "us-3": "https://server-3.example/health/autopinger"
   }
   ```

   The example hostnames are placeholders, not assigned deployment URLs. Only enter
   URLs that actually reach the corresponding Suga service. Keep the existing URL for
   `us`; add the other entries only after those services exist. Do not copy the same
   URL into multiple keys. Set the same high-entropy `AUTO_PINGER_AUTH_KEY` as a
   Sensitive secret in Vercel and every Suga instance. The health and metrics routes
   return 404 without that key.
5. Use the supplied `Dockerfile`, Node.js 22, and `npm ci --omit=dev`. Keep the
   service's working directory/build context at `workers/suga`; the image bundles the
   canonical Telegram package from `services/nish-ai-telegramme`.

`AUTO_PINGER_REGIONS=us` enables all three US instance slots in the dashboard. It does
not create Suga services or make missing health URLs available. The instance URLs are
operator-owned settings and are never returned to the browser.

## Render: deploy an Auto Pinger-only worker

The Dockerfile's default command is `node combined.mjs`. Without
`AUTO_PINGER_WORKER_ONLY=true`, that command starts all three Auto Pinger queue lanes
plus the Telegram bot. That is why a worker-only Render deployment must explicitly set
its mode; otherwise it will require the Telegram secrets and can run lanes already
owned by another service.

For one Render web service dedicated to Auto Pinger, configure these service variables
(choose exactly one region that is not already running elsewhere). Mark the database
URL and auth key as **Sensitive** in Render:

```text
AUTO_PINGER_WORKER_ONLY=true
AUTO_PINGER_REGION=us-2
AIVEN_DATABASE_URL=<same writable SSL-enabled Aiven URL used by Vercel>
AUTO_PINGER_AUTH_KEY=<same random key of at least 32 characters used by Vercel>
HOST=0.0.0.0
```

Use `AUTO_PINGER_REGION=us` only if this Render service is the sole owner/replacement
for the primary `us` lane; otherwise use an unused identity such as `us-2` or `us-3`.
Do not run two services for the same region. Keep Render's assigned `PORT` intact; the
worker-only process uses it to expose the authenticated `/health/autopinger` and
`/health/autopinger/metrics` routes. Add this service's distinct HTTPS health URL to
Vercel's `AUTO_PINGER_HEALTH_URLS` map for the matching region. Telegram variables are
not needed in worker-only mode.

If this service is meant to run the Telegram bot too, leave worker-only mode disabled
and provide `TELEGRAM_BOT_TOKEN`, `TEMPAICHAT_API_TOKEN`, and `BOT_CHAT_PASSWORD` in
addition to the database and health-key settings. Never paste any of those values into
logs, source, or support chat.

The Render build output may include Debian `debconf` notices about no `TERM` or
`apt-utils`; those are harmless in this non-interactive image build. In the reported
failed deployment, the Docker build completed. The runtime errors were missing
`AIVEN_DATABASE_URL` (so the pinger did no database work) and missing Telegram
configuration (so combined mode exited). The supervisor now also drops health
snapshots safely if its Telegram IPC channel closes during shutdown.

## Render: Telegram bot plus all three Auto Pinger slots

For the requested single-service setup, use the combined mode: one Render **Web
Service** runs the Telegram bot, the `us`/`us-2`/`us-3` queue workers, and the shared
health listener. Set these variables in Render (mark passwords, tokens, and database
URLs Sensitive):

```text
TELEGRAM_BOT_TOKEN=<token from BotFather>
TEMPAICHAT_API_TOKEN=<same token configured on the Cloudflare Pages AI endpoint>
TEMPAICHAT_API_URL=https://nishproductions.pages.dev/nishaichat/api/
BOT_CHAT_PASSWORD=<new private password for the bot>
AIVEN_DATABASE_URL=<same writable SSL-enabled Aiven URL used by Vercel>
AUTO_PINGER_AUTH_KEY=<same random key of at least 32 characters used by Vercel>
AUTO_PINGER_REGION=us
AUTO_PINGER_WORKER_ONLY=false
TELEGRAM_MODE=polling
HOST=0.0.0.0
```

Leave Render's assigned `PORT` unchanged. The Dockerfile's default command is
`node combined.mjs`; `AUTO_PINGER_WORKER_ONLY=false` makes that command run the
Telegram process and all three workers. `AUTO_PINGER_REGION=us` is the primary
listener identity; the per-region health routes expose each worker's own snapshot.
Without Neon slots, persistent Telegram business data can use a Render disk mounted
at `/data` with `BUSINESS_DB_PATH=/data/nish-business.sqlite`; without the disk, local
data may be lost when the instance is replaced.

To put **Telegram bot memory, saved files and other bot state only** in Neon instead,
set one or more distinct Sensitive `NEON_DATABASE_1`, `NEON_DATABASE_2`, and
`NEON_DATABASE_3` PostgreSQL URLs on this combined Telegram + Auto Pinger service.
Telegram then uses only those Neon targets and ignores its local business path and
legacy database URL aliases. `NEON_DATABASE_MAX_BYTES` optionally adjusts the bot-side
per-database soft budget (500 MiB default; rollover at 90%). This setting does not change
the Auto Pinger: keep `AIVEN_DATABASE_URL` and its existing Vercel/Render configuration
unchanged, because the pinger continues using that database. The Neon variables are
consumed by Telegram persistence only, not the website/API or worker-only pinger.
Older Telegram local/legacy data is not automatically migrated; back it up before
switching. Startup restores the newest complete verified memory checkpoint (stale copies
are not merged); explicit all-database file searches aggregate configured sources while
current ownership/deletion state prevents removed files from resurfacing. See
`services/nish-ai-telegramme/docs/TELEGRAM_DATABASE_FILES.md` for rollover and failure
details.

In Vercel Production, `AUTO_PINGER_REGIONS=us` enables the three supported cards. Set
`AUTO_PINGER_HEALTH_URLS` to this JSON (replace only the host if your Render URL
changes):

```json
{
  "us": "https://auto-ping-and-telegrame.onrender.com/health/autopinger",
  "us-2": "https://auto-ping-and-telegrame.onrender.com/us-2/health/autopinger",
  "us-3": "https://auto-ping-and-telegrame.onrender.com/us-3/health/autopinger"
}
```

The full URLs are distinct region paths on the same combined service, so each card
gets its own authenticated identity and worker metrics. This repository's three IDs
are `us`, `us-2`, and `us-3` (`us-1` is not a supported ID). Keep Vercel's existing
`AIVEN_DATABASE_URL` and `AUTO_PINGER_AUTH_KEY`, and copy those exact values to Render;
never put secret values in chat or source. Vercel uses the shared auth key to call each
health path. After Render variables are saved, redeploy and confirm startup logs show
`database-connected` for each worker and no missing Telegram configuration.

A Render Free web service can spin down after inactivity. That is acceptable for a
smoke test, but not reliable for a continuous monitoring scheduler or always-available
Telegram bot: use an always-on service/plan for production. A Background Worker can
keep a scheduler process running, but it does not provide the public HTTP health
endpoint this dashboard probes; use a web service when that health URL is required.

## Runtime, database, and resource readings

The API and all Suga instances use the same writable `public."AUTO_PINGER_DATA"`
PostgreSQL table. The runtime applies its idempotent schema and the US-only cutover
migration automatically. Existing monitor rows not assigned to one of the three
supported instance IDs are moved to `us` without deleting their targets or history.
Use a role that can create/alter the table and indexes and read, insert, update, and
delete rows.

The scheduler defaults to polling every 10 seconds, with at most 25 buffered monitors
and two concurrent checks per instance. These workload bounds do not set a hard RAM
limit. Configure hard CPU/RAM limits with the Suga provider's resource controls.
Metrics sample the instance's cgroup: CPU is a measured usage delta and RAM is
measured against a finite cgroup memory limit. If the runtime exposes no trustworthy
quota or limit, the metric remains unavailable rather than showing a fabricated
percentage.

`/health/autopinger` and `/health/autopinger/metrics` (or their instance-prefixed
forms) require the bearer key. The Vercel API verifies the health identity and fetches
metrics server-to-server. Browser responses contain only the instance label, status,
latency, CPU, RAM, and check time—never the health URL or auth key.

## ICMP troubleshooting

ICMP checks run directly from the selected US Suga instance. The supplied Debian image
installs `iputils-ping`, sets `cap_net_raw+ep` on `/usr/bin/ping`, verifies the file
capability during the image build, and runs the Node service as the unprivileged
`node` user. The worker invokes `/usr/bin/ping` directly so a restricted `PATH` cannot
make an installed binary appear missing.

- `ICMP unavailable` means the running container could not find `/usr/bin/ping`.
  Confirm the Suga build context is `workers/suga`, the latest Docker image was built,
  and `/usr/bin/ping` exists in that image.
- `ICMP check failed` after the executable starts usually indicates that the provider
  stripped file capabilities or blocks raw ICMP sockets. Confirm
  `getcap /usr/bin/ping` reports `cap_net_raw=ep` and that the runtime permits raw
  ICMP sockets.
- A timeout means the executable ran but the target did not reply before the
  configured timeout. Some public targets block echo requests.

A repository merge alone cannot verify the provider's final container or network
policy. Rebuild/redeploy the Suga service and check its non-secret startup/runtime
logs after updating the image.

## Maintenance

When changing the canonical Telegram bot package, run
`node scripts/sync-suga-telegram-bundle.mjs` from the repository root. The combined
service tests fail if the bundled package drifts. Do not place production URLs,
credentials, or database dumps in the repository.
