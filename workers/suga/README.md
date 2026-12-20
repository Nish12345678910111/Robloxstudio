# Suga Auto Pinger worker

Suga is a single-process Node.js scheduler with no inbound HTTP server. Run one
worker service per enabled ping region; each process uses one `SUGA_PINGER_REGION`
and claims only monitors assigned to that region. Its bounded polling loop scans
the configured monitor shards, claims at most `SUGA_MAX_BUFFERED_MONITORS` due
targets, and runs no more than `SUGA_MAX_CONCURRENT_PINGS` requests at once.

## Configure and run

1. Set the monitor shard connection strings as sensitive service variables in Suga. For local development, copy `.env.example` to `.env`; the start command also works when no local `.env` file exists.
2. Use `NEON_DATABASE_PINGER_1`, `NEON_DATABASE_PINGER_2`, … for explicit shards.
   The worker also recognizes the documented Vercel Postgres/Neon bindings when
   they point to a distinct database. Connection URLs should require SSL.
3. Set matching shard variables on the web API deployment. Set `AIVEN_DATABASE_URL`
   there for the account-to-write-shard pointer table; the account database stores
   only an account UUID, shard key, and pointer timestamp for Auto Pinger.
4. Set `SUGA_PINGER_REGIONS=us` on the web API to show a US server choice, and
   `SUGA_PINGER_REGION=us` on a worker physically deployed in the United States.
   For every additional option, deploy another worker in that location with its
   matching region ID and add that ID to `SUGA_PINGER_REGIONS`. Do not advertise a
   region without a healthy worker; otherwise its monitors will remain queued.
5. Set `NEON_DATABASE_PINGER_USAGE_THRESHOLD_PERCENT` and, if necessary, the
   per-shard `NEON_DATABASE_PINGER_MAX_STORAGE_BYTES_N` value to the actual quota.
   New writes rotate to the next usable shard when the threshold is reached or a
   shard reports a capacity error. Existing monitors are read across all shards.
6. Install and run from this folder with `npm ci` and `npm start` (Node.js 22.19+). The worker makes bounded public HTTP(S) GET/HEAD requests; its default request timeout is 30 seconds.

Set hard RAM/CPU quotas in Suga's service controls. The worker's polling and concurrency settings bound its workload but are not infrastructure limits. See the [separate-service deployment guide](../../docs/separate-services.md) for the Telegram/Auto Pinger sequence, separate storage, and provider caveats.

Monitor rows contain an account UUID, a credential-free HTTP(S) target, method,
interval, pause/schedule fields, and the latest result/status/latency/timestamps.
No username, password, custom header, request body, or response body is stored.
There is no TTL cleanup, account cascade, or automated target deletion. A monitor
is removed only by its signed-in owner using the explicit delete action.

Suga rejects non-public, loopback, private, link-local, reserved, and cloud metadata
addresses. It resolves every address and repeats the check in the socket lookup to
reduce DNS-rebinding risk. Redirects are not followed, response bodies are not
buffered, and each request has an `AbortController` timeout. Logs contain only
bounded event names and sanitized error codes, never target URLs or connection
strings.
