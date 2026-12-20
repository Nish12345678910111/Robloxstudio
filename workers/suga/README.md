# Suga Auto Pinger worker

Suga is a single-process Node.js scheduler. It has no inbound HTTP server. Run one
worker instance for the deployment; its bounded polling loop scans every
configured monitor shard, claims at most `SUGA_MAX_BUFFERED_MONITORS` due targets,
and runs no more than `SUGA_MAX_CONCURRENT_PINGS` requests at once.

## Configure and run

1. Copy `.env.example` to `.env` and set the monitor shard connection strings.
2. Use `NEON_DATABASE_PINGER_1`, `NEON_DATABASE_PINGER_2`, … for explicit shards.
   The worker also recognizes the documented Vercel Postgres/Neon bindings when
   they point to a distinct database. Connection URLs should require SSL.
3. Set matching shard variables on the web API deployment. Set `AIVEN_DATABASE_URL`
   there for the account-to-write-shard pointer table; the account database stores
   only an account UUID, shard key, and pointer timestamp for Auto Pinger.
4. Set `NEON_DATABASE_PINGER_USAGE_THRESHOLD_PERCENT` and, if necessary, the
   per-shard `NEON_DATABASE_PINGER_MAX_STORAGE_BYTES_N` value to the actual quota.
   New writes rotate to the next usable shard when the threshold is reached or a
   shard reports a capacity error. Existing monitors are read across all shards.
5. Install and run from this folder with `npm install` and `npm start`.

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
