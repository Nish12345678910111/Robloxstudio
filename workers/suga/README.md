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
