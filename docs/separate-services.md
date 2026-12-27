# Auto Pinger deployment: one Render service, four processes

The signed-in Auto Pinger dashboard runs on Cloudflare Pages with its API on Vercel.
One Render Web Service runs the Suga supervisor, which starts exactly four labeled child
processes inside the same container:

| Child | Process identity | Queue/role |
| --- | --- | --- |
| Auto Pinger worker | `us-auto-pinger` | `us` queue lane |
| Auto Pinger worker | `us-2-auto-pinger` | `us-2` queue lane |
| Auto Pinger worker | `us-3-auto-pinger` | `us-3` queue lane |
| Telegram bot | `telegram-bot` | Telegram polling/webhook and the shared HTTP listener |

| Region slot | Dashboard card |
| --- | --- |
| `us` | NISH SERVER 1 |
| `us-2` | NISH SERVER 2 |
| `us-3` | NISH SERVER 3 |

The workers keep independent region identities, queues, process CPU/RAM snapshots, and
log labels. They are **not separate machines or geographic Render instances**: all four
children share one Render service, host, filesystem, CPU/RAM allocation, and public
hostname. The three US IDs are routing/queue slots, not a claim of geographic separation.

## Render: one combined service

Create or use one Render **Web Service** for the repository
`Nish12345678910111/Robloxstudio`:

- Root/build context and working directory: `workers/suga`
- Dockerfile: `workers/suga/Dockerfile`
- Runtime: Node.js 22, installed with the Dockerfile's `npm ci --omit=dev`
- The image only contains this build context; keep worker imports inside `workers/suga`.
  Its PostgreSQL pool registry is packaged locally and follows the shared registry key
  contract used by the Pages/Vercel code.
- Start command: the Dockerfile's default `node combined.mjs`
- `HOST=0.0.0.0`; leave Render's assigned `PORT` intact
- `AUTO_PINGER_WORKER_ONLY=false` (the default combined mode)
- A persistent writable disk is optional for Telegram's local SQLite state; it is not
  needed for the Auto Pinger, which uses Aiven PostgreSQL

Configure the service with the same writable SSL-enabled `AIVEN_DATABASE_URL` used by
Vercel, and set a high-entropy `AUTO_PINGER_AUTH_KEY` of at least 32 characters. Mark
both values, Telegram tokens, and bot passwords **Sensitive** in Render. The supervisor
passes the database URL only to the three pinger children, and the health key only to
the Telegram listener; secrets are not written to logs or browser responses.

The supervisor launches exactly one `index.mjs` child for each of `us`, `us-2`, and
`us-3`, followed by one `src/index.js` Telegram child—exactly three Auto Pinger workers
and one Telegram process in the same service. The worker child environments
contain only their own `AUTO_PINGER_REGION`, share the Aiven database, and never bind
Render's port. Telegram owns the one public listener. Logs are forwarded with the
prefixes `[us-auto-pinger]`, `[us-2-auto-pinger]`, `[us-3-auto-pinger]`, and
`[telegram-bot]`.

Use these soft scheduler admission settings on the Render service:

```text
AUTO_PINGER_PROCESS_CPU_THRESHOLD_PERCENT=10
AUTO_PINGER_CONTAINER_MEMORY_THRESHOLD_PERCENT=90
AUTO_PINGER_PROCESS_MEMORY_THRESHOLD_MB=128
```

These thresholds pause **new queue claims**; they do not terminate in-flight pings or
impose an OS/provider limit. CPU is sampled per Node worker. Memory admission uses the
shared service cgroup's actual memory usage, so all three Auto Pinger processes and the
Telegram process contribute to the same 90% pressure threshold. Pause logs report the
sampled container pressure and the configured threshold. If cgroup memory usage or its
limit is unavailable, workers fall back to process RSS growth above each worker's initial
sample; that fallback is clamped to at least 128 MB to avoid the prior false pauses from
small Node RSS increases. The monitor cannot impose a hard per-process limit in this
single-service setup; Render's plan controls the hard allocation and can throttle or
restart the whole service if exhausted.

Do not create three Render services or require three hostnames for these worker slots.
Keep the existing shared Aiven database configuration and preserve the monitor rows,
queue assignments, and routing identities.

## Vercel Production configuration

Cloudflare Pages proxies `/api/*` requests to
`https://nishcloudphone.vercel.app`; Pages does not forward its environment variables to
Vercel. Keep the existing Vercel `AIVEN_DATABASE_URL` and shared `AUTO_PINGER_AUTH_KEY`,
and set:

```text
AUTO_PINGER_REGIONS=us
AUTO_PINGER_HEALTH_URL=https://auto-ping-and-telegrame.onrender.com/health/autopinger
AUTO_PINGER_AUTH_KEY=<same high-entropy secret as the Render service>
```

One shared root health URL configures all three slots. For backward compatibility, a
legacy `AUTO_PINGER_HEALTH_URLS` JSON map with only a root `us` entry is also expanded
to `us`, `us-2`, and `us-3`; you do not need to create separate slot URLs. The API makes
an authenticated request for each region slot and reads only that region's entry from
the combined response. Region-prefixed paths on the same hostname are not an alternate
shared-payload configuration. The API verifies each nested worker identity, caches
results per region and credential, and never returns the URL or auth key to the browser.
`AUTO_PINGER_REGIONS=us` exposes the three named US slots; it does not create Render
services.

## Combined health and per-process telemetry

The authenticated `GET /health/autopinger` endpoint returns a region-keyed `workers`
object for `us`, `us-2`, and `us-3`. Every entry reports that worker's own health
identity, process CPU percentage, process RSS as a percentage of the shared service's
finite memory allocation, and worker sample time. A missing or stale worker remains
`unavailable`; its values are never copied from another slot. The route requires
`Authorization: Bearer <AUTO_PINGER_AUTH_KEY>` and uses no-store headers. The combined
response is bounded, and Vercel rejects invalid, missing, or mismatched region entries.

CPU is calculated from that Node process's `process.cpuUsage()` delta, normalized against
the containing Render service's CPU quota. RAM begins with that process's RSS, then is
shown relative to the one shared service memory limit. The readings are distinct per
worker process, but all three use the same service allocation denominator; they do not
represent independent containers or machines. If the runtime does not expose a
trustworthy quota/limit or process counter, the affected metric remains unavailable
rather than being guessed from host-wide usage.

The Auto Pinger selector shows live CPU, RAM, and health-endpoint latency for each slot.
CPU/RAM are process-level readings within the shared Render host; the latency is a
server-side probe to the shared health URL, so the three latency values may be similar.
The Vercel health-result cache is 5 seconds, and the browser refreshes CPU, RAM, and latency every 10 seconds. Saved monitor results also refresh every 10 seconds.

## Database and existing monitor data

The Vercel API and all three workers use the same writable PostgreSQL table
`public."AUTO_PINGER_DATA"`. Startup applies the idempotent schema and the US-only
migration. Unsupported legacy region IDs are reassigned to `us` without deleting saved
monitor targets or history. Use a database role with schema/table permissions and keep
the Aiven URL identical in Vercel and Render.

If older monitor data remains in Neon shards, pause the old worker and stop old API writes
at cutover. Run `npm run migrate:autopinger-to-aiven` from the repository root with the
source URLs available only in the local shell. The importer preserves source rows; verify
counts before retiring legacy databases. Do not put source credentials in Suga, Vercel,
Pages, source control, logs, or chat.

## Telegram state (optional)

Telegram's durable business data can use a Render disk mounted at `/data` with
`BUSINESS_DB_PATH=/data/nish-business.sqlite`. Without persistent storage, local data may
be lost when Render replaces the instance. Alternatively, configure one or more distinct
Sensitive `NEON_DATABASE_1`, `NEON_DATABASE_2`, and `NEON_DATABASE_3` PostgreSQL URLs for
Telegram state only. Telegram then uses those Neon targets and ignores its local business
path and legacy database URL aliases. `NEON_DATABASE_MAX_BYTES` optionally adjusts the
bot-side per-database soft budget (500 MiB by default; rollover starts at 90%). This does
not change Auto Pinger storage: keep `AIVEN_DATABASE_URL` for Vercel and all three pinger
workers. Older Telegram local/legacy state is not automatically migrated; back it up
before switching. See `services/nish-ai-telegramme/docs/TELEGRAM_DATABASE_FILES.md` for
rollover, checkpoint, and failure behavior.

## ICMP checks and operations

ICMP runs directly from the selected Auto Pinger worker process. The supplied Debian
image installs and verifies `/usr/bin/ping`, grants `cap_net_raw+ep` only to that
executable, and runs Node as the unprivileged `node` user. Confirm that the Render
provider permits raw ICMP sockets; some public hosts block echo requests.

A Render Free Web Service can spin down after inactivity and is not suitable for a
continuous scheduler or always-available Telegram bot. Use an always-on plan for
production. A repository change cannot confirm the live Render environment or provider
resource plan; verify health, process logs, and service limits after deployment.
