# US-only Auto Pinger deployment

The signed-in Auto Pinger dashboard is served by the Vercel API behind Cloudflare
Pages. Suga runs the ping scheduler and serves authenticated health/resource endpoints.
There are three possible US instance identities:

| Instance identity | Dashboard name | Suga role |
| --- | --- | --- |
| `us` | NISH SERVER 1 | Existing combined Telegram + Auto Pinger service |
| `us-2` | NISH SERVER 2 | Additional worker-only service |
| `us-3` | NISH SERVER 3 | Additional worker-only service |

Each card must have a distinct URL that reaches its own Suga instance. One health URL
returns one container's metrics and cannot provide independent readings for multiple
cards. Do not copy the existing URL to other keys. When a URL is missing, that card is
shown as not configured and cannot be selected for new monitors; CPU/RAM values are
never synthesized or shared.

## Suga deployment

Use repository `Nish12345678910111/Robloxstudio`, build context and working directory
`workers/suga`, the provided `Dockerfile`, Node.js 22, and `npm ci --omit=dev`. The
image installs `iputils-ping`, grants `CAP_NET_RAW` only to the ping executable, and
runs the service as the unprivileged `node` user. Do not replace this with a plain
Node buildpack unless it provides the same ICMP executable/capability.

The primary Suga service remains the combined service and runs `node combined.mjs`:

```text
AIVEN_DATABASE_URL=<same writable SSL-enabled Aiven URL as Vercel>
AUTO_PINGER_REGION=us
AUTO_PINGER_WORKER_ONLY=false
AUTO_PINGER_AUTH_KEY=<same high-entropy secret as Vercel>
HOST=0.0.0.0
PORT=<port exposed by Suga>
```

To add a separate US instance, deploy another service from the same image. Give each
one the same database URL and auth key, a unique instance identity, and its own public
HTTPS URL:

```text
AUTO_PINGER_REGION=us-2   # use us-3 for the third instance
AUTO_PINGER_WORKER_ONLY=true
AIVEN_DATABASE_URL=<same writable SSL-enabled Aiven URL>
AUTO_PINGER_AUTH_KEY=<same high-entropy secret as Vercel>
HOST=0.0.0.0
PORT=<port exposed by Suga>
```

Worker-only mode starts the scheduler and protected metrics listener without starting
another Telegram bot. Each instance claims only its own queue lane from the shared
PostgreSQL table. Keep the primary service's Telegram process at one replica.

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

`AUTO_PINGER_REGIONS=us` enables the three US server cards; it does not create the
Suga services. `AUTO_PINGER_HEALTH_URLS` maps the instance IDs to authenticated
health endpoints, for example:

```json
{
  "us": "https://server-1.example/health/autopinger",
  "us-2": "https://server-2.example/health/autopinger",
  "us-3": "https://server-3.example/health/autopinger"
}
```

These hostnames are placeholders only. Keep the currently assigned URL under `us`.
Add `us-2` and `us-3` only after those services have been deployed and their URLs
verified. The API validates the public HTTPS URLs, instance identity, and auth key;
URLs and keys are never returned to the browser. Generate a high-entropy key locally
(for example, `openssl rand -hex 32`) and store it as a Sensitive secret in Vercel and
each Suga instance. Do not put the value in source, a URL, an example, or a log.

## Health and CPU/RAM readings

Suga exposes authenticated health and metrics paths at `/health/autopinger` and
`/health/autopinger/metrics`, with optional `/<instance-id>/` prefixes. The Vercel API
calls them server-to-server with `Authorization: Bearer ...`; the key is not sent to
the browser. The health payload must identify the expected service and instance.

CPU is calculated from a cgroup usage delta. RAM is measured against a finite cgroup
memory limit. If Suga does not expose a reliable counter or limit, the dashboard shows
the metric as unavailable. Set hard CPU/RAM caps through Suga's service resource
controls; the scheduler's concurrency and buffer limits are not resource caps. Verify
that the runtime exposes a finite memory limit before relying on a RAM percentage.

The current Vercel production configuration has one assigned US health URL. Its live
identity and metrics response have not been verified, so do not claim a healthy
instance or real CPU/RAM readings until the server-to-server probes succeed. NISH
SERVER 2 and NISH SERVER 3 remain not configured until their separate Suga instances
and health URLs exist; the same URL must not be reused to imply three independent
readings.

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
