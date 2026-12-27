# Suga Auto Pinger + Telegram: one Render service

The Suga container supports three separate Auto Pinger worker processes in a single
Render service. Together with the Telegram bot, the supervisor launches exactly four
children:

| Child process | `AUTO_PINGER_REGION` | Dashboard/log identity |
| --- | --- | --- |
| Auto Pinger worker | `us` | NISH SERVER 1 · `[us-auto-pinger]` |
| Auto Pinger worker | `us-2` | NISH SERVER 2 · `[us-2-auto-pinger]` |
| Auto Pinger worker | `us-3` | NISH SERVER 3 · `[us-3-auto-pinger]` |
| Telegram bot | primary listener | `[telegram-bot]` |

Each Auto Pinger child claims only its own queue lane, samples its own Node process, and
publishes only its own region health snapshot over IPC. The three pinger workers and
Telegram share one Render host, container, filesystem, service CPU/RAM allocation, and
public listener. These are separate processes and queue slots—not separate machines or
geographic locations.

## Render setup

Deploy **one Render Web Service**, not three, using repository
`Nish12345678910111/Robloxstudio`, build context `workers/suga`, and the supplied
`Dockerfile`. It installs Node.js 22 dependencies with `npm ci --omit=dev`, installs and
verifies `/usr/bin/ping` with `cap_net_raw+ep`, and runs the service as the unprivileged
`node` user. The Dockerfile starts `node combined.mjs`.

Set `AUTO_PINGER_WORKER_ONLY=false` (or leave it unset), `HOST=0.0.0.0`, and keep
Render's assigned `PORT`. The three worker children have separate region environments,
share the same writable SSL-enabled Aiven database, and do not bind a port. The Telegram
child owns Render's one public HTTP listener and receives the shared health auth key.
Mark `AIVEN_DATABASE_URL`, `AUTO_PINGER_AUTH_KEY`, Telegram tokens, and bot passwords
Sensitive in Render.

Required/shared service settings include:

```text
AUTO_PINGER_WORKER_ONLY=false
AUTO_PINGER_REGION=us
AIVEN_DATABASE_URL=<same writable SSL-enabled Aiven URL used by Vercel>
AUTO_PINGER_AUTH_KEY=<same high-entropy secret used by Vercel>
HOST=0.0.0.0
PORT=<assigned by Render; leave intact>
TELEGRAM_BOT_TOKEN=<token from BotFather>
TEMPAICHAT_API_TOKEN=<same token configured on Cloudflare Pages>
TEMPAICHAT_API_URL=https://nishproductions.pages.dev/nishaichat/api/
BOT_CHAT_PASSWORD=<private bot password>
TELEGRAM_MODE=polling
```

`AUTO_PINGER_REGION=us` is the Telegram listener's primary/default identity. The
supervisor ignores it for worker enumeration and always starts the three queue workers
`us`, `us-2`, and `us-3`. Do not set `AUTO_PINGER_CLAIM_REGIONS`; it cannot merge lanes
into one worker. Worker-only mode remains available for local testing, but is not the
requested Render deployment.

Each pinger worker logs with its own label; Telegram logs keep their own label. The
supervisor stops the complete child group if one child exits unexpectedly. The public
health listener is the Telegram child; no extra Render service or hostname is needed.

## Vercel: shared health URL

Keep Vercel Production's existing `AIVEN_DATABASE_URL` and
`AUTO_PINGER_AUTH_KEY`. Set `AUTO_PINGER_REGIONS=us` and one shared root URL:

```text
AUTO_PINGER_HEALTH_URL=https://auto-ping-and-telegrame.onrender.com/health/autopinger
```

That single URL configures all three slots. A legacy `AUTO_PINGER_HEALTH_URLS` map with
only `us` set to the root URL is also expanded automatically. The authenticated
`/health/autopinger` route returns a combined `workers` object keyed by `us`, `us-2`,
and `us-3`. Vercel validates the selected entry's `ok`, service, and region identity,
then associates only that entry's CPU/RAM values with its matching slot. If one child is
missing or stale, only that slot is unavailable; no other process's metrics are reused.
The API cache is region/key-specific and the browser refreshes every 30 seconds. Health
URLs and the bearer key stay server-side.

Do not configure three distinct service hostnames, or use three region-prefixed paths on
one hostname. Keep monitor assignments and queue identities attached to their region.

## Process metrics, soft thresholds, and shared host limits

Set these values on Render:

```text
AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT=10
AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT=90
AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB=128
```

They are **soft scheduler admission thresholds**, not hard OS/container limits. Each
child measures CPU with its own `process.cpuUsage()` delta. For admission, the workers
read the shared Render cgroup's actual memory usage: all three Auto Pinger processes and
the Telegram process count toward the same 90% threshold. A pressured worker pauses new
queue claims, while existing pings continue. This replaces treating one process's RSS
growth as if it represented whole-service memory pressure.

Process-specific RSS remains available for health metrics. If cgroup memory usage or its
limit is not exposed, the memory admission fallback measures each worker's RSS growth
above its initial sample; the configured fallback is clamped to at least 128 MB so normal
Node warm-up does not pause the queue. Pause logs state the source/values used and the
threshold. These settings do not stop Telegram, cap a worker, or enforce an OS limit;
Render's plan supplies the hard service-level vCPU/RAM limit. If the runtime does not
expose a trustworthy process counter or finite denominator, that metric is shown
unavailable instead of guessed from host-wide readings. The Auto Pinger UI labels CPU/RAM
as process-level values within one shared Render host. Its latency is a health probe to
the shared host, so individual slot latency values may be similar.

The authenticated `/health/autopinger` response is no-store. Region-prefixed health and
metrics routes remain available for diagnosis, but production Vercel slots use the one
combined root URL.

## Database, saved monitors, and Telegram state

The Vercel API and all three pinger workers use the same writable
`public."AUTO_PINGER_DATA"` PostgreSQL table. Startup applies the idempotent schema and
US-only cutover migration. Unsupported legacy region IDs are moved to `us` without
deleting saved targets or history. Use a role allowed to create/alter the table and
indexes and read, insert, update, and delete rows.

Each of the three worker processes keeps one process-local PostgreSQL pool capped at one
connection. With one Render replica, the Auto Pinger workers therefore contribute at most
three live sockets; each additional replica can add up to three more. Idle worker clients
close locally after 30 seconds, with PostgreSQL's 60-second `idle_session_timeout` as a
safety net if a process is suspended before its local timer runs. The five-hour lifetime
rotates a client only after its active query releases it; these idle cleanup settings do
not terminate checked-out work. The Vercel API shares one pool per warm isolate between
account and Auto Pinger operations and closes idle clients after five seconds.

When PostgreSQL rejects a worker connection for capacity (`53300`), the worker does not
immediately open a second socket. It stops new queue claims for a jittered cooldown that
starts at 15 seconds (or the configured polling interval if longer), grows exponentially,
and is capped at 60 seconds. The cooldown does not cancel in-flight checks or forcibly
close an active database query; transient DNS/connect errors also use bounded retries.
This reduces poll-driven reconnect bursts but cannot reclaim sessions owned by other
processes.

Treat approximately 15 connections as a fleet planning budget, not a repository-enforced
global limit. Worker usage is bounded per replica, while Vercel's pool count depends on
warm isolates and other clients may use the same PostgreSQL service. For that budget,
keep Render at one replica unless provider metrics justify scaling, and verify the
aggregate using the database connection dashboard and deployment scaling before
claiming a global cap.

Telegram's durable business data can use a Render disk mounted at `/data` with
`BUSINESS_DB_PATH=/data/nish-business.sqlite`; without persistent storage, local state
may be lost when Render replaces the instance. Alternatively, configure one or more
distinct Sensitive `NEON_DATABASE_1`, `NEON_DATABASE_2`, and `NEON_DATABASE_3` PostgreSQL
URLs on this service for Telegram persistence only. Telegram then uses those Neon
sources and ignores its local business path and legacy database URL aliases.
`NEON_DATABASE_MAX_BYTES` optionally adjusts the Telegram per-database soft budget
(500 MiB default; rollover begins at 90%). This does not change Auto Pinger storage:
keep `AIVEN_DATABASE_URL` for Vercel and all three worker children. Older Telegram local
or legacy data is not automatically migrated; back it up before switching. See
`services/nish-ai-telegramme/docs/TELEGRAM_DATABASE_FILES.md` for rollover, checkpoints,
and failure details.

If older Auto Pinger rows remain in Neon shards, pause old workers and stop old API writes
at cutover. Run `npm run migrate:autopinger-to-aiven` from the repository root with the
source URLs available only in the local shell. The importer preserves source rows; verify
counts before retiring old databases. Never put legacy source credentials in Render,
Vercel, Pages, source control, logs, or chat.

## ICMP troubleshooting and operations

ICMP checks run from the selected Auto Pinger worker. The image installs `/usr/bin/ping`,
verifies the capability during the build, and invokes the binary directly so a restricted
`PATH` cannot hide it.

- **ICMP unavailable:** check that the deployed image used this Dockerfile/build context.
- **ICMP check failed:** verify `getcap /usr/bin/ping` reports `cap_net_raw=ep` and that
  Render permits raw ICMP sockets.
- **Timeout:** the target did not reply before the deadline; some public hosts block echo.

A Render Free Web Service can spin down after inactivity. Use an always-on plan for a
continuous scheduler and always-available Telegram bot. Confirm the live health payload,
child log labels, environment variables, and service plan after deployment; repository
changes cannot verify the provider's live configuration.
