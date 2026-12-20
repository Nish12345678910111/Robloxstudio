# Separate Suga services: Auto Pinger and Telegram bot

The Telegram bot and Auto Pinger are independent services. They must not share a
process, Suga resource allocation, or writable data volume. The bot source snapshot
is under [`services/nish-ai-telegramme/`](../services/nish-ai-telegramme/); the
Auto Pinger worker is under [`workers/suga/`](../workers/suga/). The existing bot
code and bot commands are left unchanged by the Auto Pinger integration.

## Recommended setup and start order

1. **Prepare the shared Auto Pinger database.** Auto Pinger and account creation
   use the same existing writable Aiven PostgreSQL database and the single
   `public."AUTO_PINGER_DATA"` table. Set the same encrypted `AIVEN_DATABASE_URL`
   connection string in Cloudflare Pages and the Suga Auto Pinger service; use an
   SSL-enabled URL and allow connections from both providers. The runtime does not
   require Neon shard URLs or storage-quota environment variables. Telegram should
   use its own Suga persistent volume mounted at `/data` (`BUSINESS_DB_PATH=
   /data/nish-business.sqlite`) or its own PostgreSQL database. Do not point the bot
   at the Auto Pinger Aiven database or use the bot volume for Auto Pinger data.
2. **Deploy and verify the Auto Pinger worker first**, as requested. Create a Suga
   service from the repository with working directory `workers/suga`, Node 22.19+
   and start command `node index.mjs`. Running Node directly avoids npm reporting
   Suga's normal SIGTERM restarts as command errors. Set `AIVEN_DATABASE_URL` to
   the same writable account-database URL as Cloudflare, and add the worker settings
   from `workers/suga/.env.example` using Suga's environment/secret UI. The worker
   does not need an inbound HTTP port or a bot token.
3. For the initial US choice, place that worker physically in a US region and set
   `AUTO_PINGER_REGION=us` on it. On the web API deployment, set
   `AUTO_PINGER_REGIONS=us`. Advertise only regions that have a corresponding live
   worker. To offer another location, deploy another independent worker there with
   the same `AIVEN_DATABASE_URL` and that region's matching `AUTO_PINGER_REGION`,
   then add its ID to `AUTO_PINGER_REGIONS`. A dropdown value is not itself a
   geographic probe; the worker's Suga placement determines where checks originate.
   These variables configure routing but cannot provision a worker or prove it is
   healthy.
4. If monitors/results still exist in the former Neon shards, pause the old worker
   and stop old-API writes at cutover, then import with the instructions in
   [`workers/suga/README.md`](../workers/suga/README.md) before retiring the sources.
   The importer preserves source rows and can be rerun to apply newer source updates.
   Then create a public test monitor. Confirm the worker log reports the expected
   `pingRegion`, and verify status, latency, and **LAST PINGED** update on the
   dashboard.
5. **Only after Auto Pinger is verified**, deploy the bot as a separate Suga service
   using working directory `services/nish-ai-telegramme`, Node 22.13+ and start
   command `node src/index.js`. Running Node directly lets the bot handle Suga's
   SIGTERM restarts without npm logging them as command errors. Add that repository's
   required bot/upstream secrets. Mount a different persistent volume at `/data`, or
   configure a dedicated bot database.
   Do not add `AUTO_PINGER_REGION`, `AUTO_PINGER_REGIONS`, or the Auto Pinger
   `AIVEN_DATABASE_URL` to the Telegram bot service. Those settings belong to the
   separate Auto Pinger service and Cloudflare Pages; do not share database URLs
   or Telegram data between the services.

The bot does not depend on the Auto Pinger worker at runtime, and the two services
can be restarted independently. Starting the bot after Auto Pinger is a rollout
sequence, not a code-level service dependency.

## Resource and free-plan limits

The two Suga services need separate resource settings in the provider dashboard.
The requested Telegram allocation was **50% of RAM and 2% CPU**; this repository
cannot set or verify a Suga plan allocation. The bot's `RESOURCE_MEMORY_PERCENT` and
`RESOURCE_CPU_PERCENT` variables are admission-control thresholds, not container
limits or resource reservations. In particular, setting `RESOURCE_CPU_PERCENT=2`
would be invalid and would not reserve 2% CPU. Set limits using the Suga service's
actual resource controls if the plan exposes them; verify the plan's CPU/RAM and
persistent-volume quotas directly with the provider. Auto Pinger also uses its own
separate Suga resource settings. Its conservative process defaults (10-second poll,
2 concurrent pings, 25 buffered monitors) limit work but do not establish a hard
CPU/RAM quota.

A free plan may not provide enough memory for every Telegram feature's native image,
PDF, and OCR dependencies, durable storage, or continuous operation. Provider quotas,
free-plan eligibility, process sleeping, and actual resource limits have not been
verified or configured here. Do not treat internal admission controls as a guarantee
against an out-of-memory kill or as a provider allocation.

## Public websites and regions

Auto Pinger accepts public HTTP(S) targets and makes a bounded `GET` or `HEAD`
request. Public Render hosts (for example `*.onrender.com`) are not specially blocked;
DNS answers are checked and revalidated at connection time, private/reserved targets
are rejected, and redirects are not followed. A `2xx`/`3xx` response is recorded as
an HTTP response; other HTTP statuses are stored and shown as errors. A sleeping or
slow public service may take up to the configured request timeout (default 30 seconds)
or fail its check. This is generic HTTP monitoring, not a Render integration or a
provider uptime guarantee.

Each monitor stores its chosen `serverRegion`; each regional worker claims only
monitors for its own region. Existing monitors migrate safely to `us` by default.
The dashboard shows the last check time, result/status, latency, and selected server.

## Checks

From the repository root, run the website/worker test suite and build:

```sh
npm test
npm run build
```

Check the imported Telegram project independently from its own directory:

```sh
cd services/nish-ai-telegramme
npm ci
npm run lint
npm run build
npm test
```

The Telegram package's test command runs serially to keep its native/media-heavy
suite within a small CI/container memory budget. Both workflows are defined in
[`.github/workflows/repository-ci.yml`](../.github/workflows/repository-ci.yml).

Passing local tests and builds does not deploy Suga services, prove the selected
physical worker location, create database volumes, verify provider quotas, or
confirm live HTTP checks. Suga provider access is not available in this workspace;
these deployment steps require configuration in the Suga dashboard.
