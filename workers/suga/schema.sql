-- Auto Pinger monitor schema. Apply this independently on each configured
-- NEON_DATABASE_PINGER_N / Vercel Postgres shard. The app creates the same
-- objects lazily and idempotently. This database intentionally has no account
-- foreign key or cascade behavior; monitor removal is an explicit owner action.
CREATE TABLE IF NOT EXISTS public.nish_auto_pinger_monitors (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL,
    target_url          TEXT NOT NULL CHECK (char_length(target_url) BETWEEN 1 AND 2048),
    method              TEXT NOT NULL CHECK (method IN ('GET', 'HEAD')),
    interval_seconds    INTEGER NOT NULL CHECK (interval_seconds BETWEEN 30 AND 86400),
    enabled             BOOLEAN NOT NULL DEFAULT TRUE,
    next_ping_at        TIMESTAMPTZ,
    last_result         TEXT CHECK (last_result IS NULL OR last_result IN (
                            'http_response', 'http_error', 'timeout', 'dns_error',
                            'blocked_target', 'tls_error', 'connect_error', 'request_error'
                        )),
    last_status_code    SMALLINT CHECK (last_status_code IS NULL OR last_status_code BETWEEN 100 AND 599),
    last_latency_ms     INTEGER CHECK (last_latency_ms IS NULL OR last_latency_ms BETWEEN 0 AND 300000),
    last_checked_at     TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nish_auto_pinger_owner_created_idx
    ON public.nish_auto_pinger_monitors(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS nish_auto_pinger_due_idx
    ON public.nish_auto_pinger_monitors(next_ping_at, id)
    WHERE next_ping_at IS NOT NULL;
