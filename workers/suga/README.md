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

## Render: instance topology and dashboard mapping

Run one Render **Web Service per Auto Pinger server slot** (`us`, `us-2`, and `us-3`).
Build each from this directory and the supplied Dockerfile, with
`AUTO_PINGER_WORKER_ONLY=true` and exactly one matching `AUTO_PINGER_REGION`. Each
service uses the same writable SSL-enabled `AIVEN_DATABASE_URL` and the same high-entropy
`AUTO_PINGER_AUTH_KEY`, both marked Sensitive. Keep Render's assigned `PORT` and set
`HOST=0.0.0.0`. Do not set `AUTO_PINGER_CLAIM_REGIONS`: a Suga process claims only its
own lane, and legacy multi-region settings are ignored.

Give each service its own Render HTTPS host. In Vercel Production, keep
`AUTO_PINGER_REGIONS=us` and set `AUTO_PINGER_HEALTH_URLS` to a JSON map with the
matching service host for each region, for example:

```json
{
  "us": "https://<render-server-1-host>/health/autopinger",
  "us-2": "https://<render-server-2-host>/health/autopinger",
  "us-3": "https://<render-server-3-host>/health/autopinger"
}
```

These hostnames are placeholders, not live URLs. Never reuse one service URL for
multiple slots or substitute region-prefixed paths on a shared service: that would
share one container's resource boundary rather than isolate instances. The API rejects
identical health URLs, verifies each response's region identity, and never returns the
URLs or auth key to the browser. `AUTO_PINGER_REGIONS=us` only enables the three cards;
it does not create the Render services or configure their URLs.

Use Node.js 22 and `npm ci --omit=dev`. Keep the build context at `workers/suga`; the
image includes the canonical Telegram package from `services/nish-ai-telegramme`.

## Render: variables for one dedicated server

Repeat this configuration once per server, changing only `AUTO_PINGER_REGION` to
`us`, `us-2`, or `us-3`. Use exactly one ID per service. Mark the database URL and auth
key **Sensitive** in Render:

```text
AUTO_PINGER_WORKER_ONLY=true
AUTO_PINGER_REGION=us-2
AIVEN_DATABASE_URL=<same writable SSL-enabled Aiven URL used by the API>
AUTO_PINGER_AUTH_KEY=<same random key of at least 32 characters used by the API>
HOST=0.0.0.0
```

The Dockerfile defaults to `node combined.mjs`; worker-only mode starts just the
assigned scheduler lane and its protected health listener, without Telegram. Keep
Render's assigned `PORT`; it serves `/health/autopinger` and
`/health/autopinger/metrics`, both requiring the bearer key. Do not run two services
for the same region. Telegram variables are not needed here. For strict service-level
resource isolation, run the Telegram bot in a different Render service.

The combined mode (`AUTO_PINGER_WORKER_ONLY=false`) may run Telegram beside one
configured Auto Pinger region, but it does not create three isolated instances. A
Render Free web service can spin down after inactivity; use an always-on plan for a
continuous scheduler.

## Render: Telegram bot alongside Server 1 (optional)

If Telegram must share a Render service with Auto Pinger, use combined mode for Server 1
only. It starts one `us` worker plus the Telegram bot; deploy `us-2` and `us-3` as the
dedicated worker-only services above. This combined service shares its Render resource
boundary with Telegram, so keep Telegram separate when measuring or enforcing the
pinger's service-level resource budget. Mark passwords, tokens, and database URLs Sensitive:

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
`node combined.mjs`; `AUTO_PINGER_WORKER_ONLY=false` runs the Telegram process and
only the one worker selected by `AUTO_PINGER_REGION=us`. Its health route reports that
worker's own process usage; it does not publish measurements for `us-2` or `us-3`.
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
`AUTO_PINGER_HEALTH_URLS` to each dedicated Render service's distinct host, for example
(with placeholder hosts only):

```json
{
  "us": "https://<render-server-1-host>/health/autopinger",
  "us-2": "https://<render-server-2-host>/health/autopinger",
  "us-3": "https://<render-server-3-host>/health/autopinger"
}
```

The three IDs are `us`, `us-2`, and `us-3` (`us-1` is not supported). Do not use one
combined service with region-prefixed paths as a substitute for separate Render
instances. Keep Vercel's existing `AIVEN_DATABASE_URL` and `AUTO_PINGER_AUTH_KEY`, and
copy those exact values to each Suga service; never put secret values in chat, logs, or
source. Vercel calls each health URL server-to-server. After deployment, verify each
URL returns its matching `region` and its own metrics, and that each worker logs
`database-connected` without missing configuration.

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

Each instance polls every 10 seconds, buffers at most 25 monitors, and runs at most
two concurrent checks by default. `RESOURCE_CPU_PERCENT` and
`RESOURCE_MEMORY_PERCENT` are soft admission thresholds (50–99): they can pause new
scheduler work, but they are not hard CPU or RAM caps and cannot stop in-flight work
or other processes. The Render service plan sets the hard per-instance vCPU and RAM
allocation. The application cannot guarantee a hard 10% CPU ceiling or an arbitrary
RAM limit; at the provider limit, workloads may be throttled or restarted. Confirm the
Render plan and available controls before treating a requested percentage as a cap.

Worker-only services sample their own cgroup: CPU is a measured usage delta and RAM
is measured against a finite cgroup memory limit. If the runtime exposes no trustworthy
quota or limit, a metric remains unavailable rather than fabricated. The API cache is
20 seconds and the browser polls every 30 seconds, so fresh samples normally appear on
each UI poll. `/health/autopinger` and `/health/autopinger/metrics` require the bearer
key. The API verifies matching region identity and fetches metrics server-to-server;
browser responses contain only the instance label, status, latency, CPU, RAM, and check
time—never the health URL or auth key.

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
