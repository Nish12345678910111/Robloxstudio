# US-only Auto Pinger deployment

The signed-in Auto Pinger dashboard is served by the Vercel API behind Cloudflare
Pages. Suga runs the ping scheduler and serves authenticated health/resource endpoints.
There are three possible US instance identities:

| Instance identity | Dashboard name | Suga role |
| --- | --- | --- |
| `us` | NISH SERVER 1 | Dedicated worker-only Render Web Service |
| `us-2` | NISH SERVER 2 | Dedicated worker-only Render Web Service |
| `us-3` | NISH SERVER 3 | Dedicated worker-only Render Web Service |

Each card must use a unique HTTPS hostname for its own Suga instance. One health URL
returns one container's metrics and cannot provide independent readings for multiple
cards. The API rejects a hostname reused across server IDs, even when the paths differ.
Do not reuse one Render service with three region paths; a Suga process owns exactly one
region and ignores legacy multi-region claim settings. When a URL is missing, that card
is shown as not configured and cannot be selected for new monitors; CPU/RAM values are
never synthesized or shared.

## Suga deployment

Create three separate Render **Web Services**, one per `AUTO_PINGER_REGION`. Use
repository `Nish12345678910111/Robloxstudio`, build context and working directory
`workers/suga`, the provided `Dockerfile`, Node.js 22, and `npm ci --omit=dev`. The
image installs `iputils-ping`, grants `CAP_NET_RAW` only to the ping executable, and
runs the service as the unprivileged `node` user. Do not replace this with a plain
Node buildpack unless it provides the same ICMP executable/capability.

Configure each worker-only service with exactly one of the region values below. Use the
same writable SSL-enabled Aiven URL and high-entropy auth key in each service; mark
both as Sensitive in Render. Keep Render's assigned `PORT` and use `HOST=0.0.0.0`.
Do not set `AUTO_PINGER_CLAIM_REGIONS`.

| Service | `AUTO_PINGER_REGION` |
| --- | --- |
| Server 1 | `us` |
| Server 2 | `us-2` |
| Server 3 | `us-3` |

```text
AUTO_PINGER_WORKER_ONLY=true
AUTO_PINGER_REGION=<one of us, us-2, or us-3>
AIVEN_DATABASE_URL=<same writable SSL-enabled Aiven URL as Vercel>
AUTO_PINGER_AUTH_KEY=<same high-entropy secret as Vercel>
HOST=0.0.0.0
PORT=<assigned by Render; leave it intact>
```

Worker-only mode starts just that region's scheduler and protected metrics listener,
without starting Telegram. Keep the Telegram bot in its own Render service for strict
per-instance resource isolation. Each Suga instance claims only its own queue lane in
the shared PostgreSQL table.

## Vercel environment

Cloudflare Pages middleware proxies `/api/*` requests to
`https://nishcloudphone.vercel.app`; the API reads configuration from Vercel Production.
Pages does not forward its environment variables to Vercel. Set:

```text
AIVEN_DATABASE_URL=<same writable SSL-enabled Aiven URL as Suga>
AUTO_PINGER_REGIONS=us
AUTO_PINGER_HEALTH_URLS=<JSON map of distinct per-instance health URLs>
AUTO_PINGER_AUTH_KEY=<same high-entropy secret as every Suga instance>
```

`AUTO_PINGER_REGIONS=us` enables the three cards; it does not create Render services.
`AUTO_PINGER_HEALTH_URLS` must use each service's own Render hostname, for example:

```json
{
  "us": "https://<render-server-1-host>/health/autopinger",
  "us-2": "https://<render-server-2-host>/health/autopinger",
  "us-3": "https://<render-server-3-host>/health/autopinger"
}
```

These are placeholders, not production URLs. The same URL must not be reused across
server slots, and each slot must use a different hostname rather than a different path
on one shared service. Configure the map only with the three verified Render URLs. The
API validates public HTTPS URLs, unique hostnames, identity, and auth; URLs and keys never
reach the browser.
Generate a high-entropy key locally (for example, `openssl rand -hex 32`) and store it
as a Sensitive secret in Vercel and each Suga instance. Never place it in source, a URL,
an example, or a log.

## Health and CPU/RAM readings

Suga exposes authenticated `/health/autopinger` and `/health/autopinger/metrics` paths.
The Vercel API calls each URL server-to-server using a bearer key; the key is never sent
to the browser. Each response must identify the exact expected instance. A failed or
mismatched probe is shown as unavailable rather than borrowing another server's values.
The browser refreshes every 30 seconds; the healthy server-side result cache is 20 seconds.

Worker-only services sample their own cgroup. CPU is calculated from a usage delta and
RAM is measured against a finite cgroup memory limit; if either counter/limit is
unreliable, that metric stays unavailable. The scheduler's concurrency and buffer
limits only bound work—they are not hard resource caps. Render's service plan controls
the allocated vCPU and RAM; the application cannot promise a hard CPU percentage or
prevent restarts/throttling at the provider limit. The app's `RESOURCE_CPU_PERCENT` and
`RESOURCE_MEMORY_PERCENT` settings are soft admission thresholds (50–99) that pause new
work and cannot stop in-flight tasks or other processes.

The repository does not contain production Render health URLs or resource-plan values.
Verify all three deployed endpoints and their matching identities before describing the
live readings as independent. Do not put bearer keys in URLs or chat.

## ICMP checks

ICMP runs directly from the selected US Suga instance. The image installs and verifies
`/usr/bin/ping`, grants `cap_net_raw+ep` to that executable, and invokes it by absolute
path so a restricted `PATH` cannot hide an installed binary.

- **ICMP unavailable:** the running container could not find `/usr/bin/ping`. Confirm
  Suga built from `workers/suga/Dockerfile`, the build context is correct, and the
  deployed image contains the executable.
- **ICMP check failed:** the process started but likely lacks raw-socket permission.
  Confirm `getcap /usr/bin/ping` reports `cap_net_raw=ep` and that the provider
  permits raw ICMP sockets.
- **Timeout:** the command ran, but the target did not reply before the deadline.
  Some public hosts block echo requests.

A repository merge cannot confirm Suga's final image or network policy. Rebuild and
redeploy Suga after the code changes, then inspect its non-secret runtime logs.

## Database and cutover

Vercel and every Suga instance must use the same writable SSL-enabled Aiven PostgreSQL
URL. The runtime creates/upgrades the single `public."AUTO_PINGER_DATA"` table and
applies a one-time migration that reassigns saved monitors with unsupported instance
IDs to `us`, preserving their targets and history. Use a role with schema/table
permissions. Cloudflare Pages still uses its separate `DATABASE_CONNECTION_KEY` to
authenticate its proxy to Vercel; it is not the database URL.

If older monitor data remains in legacy Neon shards, pause the old worker and stop old
API writes at cutover. Run `npm run migrate:autopinger-to-aiven` from the repository
root with the source URLs available only in that local shell. The importer preserves
source rows; verify counts before retiring the old databases. Do not put legacy source
variables in Suga, Vercel, or Pages environments after migration.

The Suga worker defaults to a 10-second poll, at most 25 buffered monitors, and two
concurrent pings per instance. These bounds reduce bursts but do not cap RAM. Multiple
instances share the same queue table and each claims only its own assigned instance
lane. Monitor intervals remain 30 seconds to 24 hours.

## Checks

From the repository root:

```sh
npm test
npm run build
```

The combined-service test checks process isolation and worker-only mode. The Auto
Pinger and Suga tests cover server identity, independent health probes, resource
metrics, ICMP validation, per-instance queue claims, and the US-only cutover migration.
Passing local tests does not verify provider deployment settings, Aiven permissions,
Suga's raw-socket policy, or the existence of the additional health URLs.
