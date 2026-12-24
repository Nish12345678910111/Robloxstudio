-- Auto Pinger data is stored in the existing Aiven account database, in one
-- quoted PostgreSQL table named public."AUTO_PINGER_DATA". The API and Suga
-- worker apply the same idempotent schema lazily; this file is available for
-- administrators who prefer to create the table before deploying.
--
-- The role used by Cloudflare Pages and Suga must be able to read and write
-- these rows and create/alter the table and indexes. Do not use a read-only role.

DO $$ BEGIN
  IF to_regclass('public."AUTO_PINGER_DATA"') IS NULL
     AND to_regclass('public.nish_auto_pinger_monitors') IS NOT NULL THEN
    ALTER TABLE public.nish_auto_pinger_monitors RENAME TO "AUTO_PINGER_DATA";
  END IF;
END; $$;

CREATE TABLE IF NOT EXISTS public."AUTO_PINGER_DATA" (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL,
    target_url          TEXT NOT NULL CHECK (char_length(target_url) BETWEEN 1 AND 2048),
    method              TEXT NOT NULL CHECK (method IN ('GET', 'HEAD')),
    monitor_type        TEXT NOT NULL DEFAULT 'http' CHECK (monitor_type IN ('http', 'keyword', 'icmp')),
    keyword             TEXT CHECK (keyword IS NULL OR char_length(keyword) BETWEEN 1 AND 200),
    interval_seconds    INTEGER NOT NULL CHECK (interval_seconds BETWEEN 30 AND 86400),
    ping_region         TEXT NOT NULL DEFAULT 'us' CHECK (ping_region IN ('us', 'us-2', 'us-3')),
    enabled             BOOLEAN NOT NULL DEFAULT TRUE,
    next_ping_at        TIMESTAMPTZ,
    manual_ping_requested_at TIMESTAMPTZ,
    last_result         TEXT CONSTRAINT auto_pinger_last_result_check CHECK (last_result IS NULL OR last_result IN (
                            'http_response', 'http_error', 'keyword_match', 'keyword_missing', 'keyword_unverified',
                            'icmp_response', 'icmp_timeout', 'icmp_error', 'icmp_unavailable',
                            'timeout', 'dns_error', 'blocked_target', 'tls_error', 'connect_error', 'request_error'
                        )),
    last_status_code    SMALLINT CHECK (last_status_code IS NULL OR last_status_code BETWEEN 100 AND 599),
    last_latency_ms     INTEGER CHECK (last_latency_ms IS NULL OR last_latency_ms BETWEEN 0 AND 300000),
    last_checked_at     TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Safe non-destructive upgrade for rows created before US instance routing.
ALTER TABLE public."AUTO_PINGER_DATA"
    ADD COLUMN IF NOT EXISTS ping_region TEXT NOT NULL DEFAULT 'us'
    CHECK (ping_region IN ('us', 'us-2', 'us-3'));
ALTER TABLE public."AUTO_PINGER_DATA"
    ADD COLUMN IF NOT EXISTS monitor_type TEXT NOT NULL DEFAULT 'http'
    CHECK (monitor_type IN ('http', 'keyword', 'icmp'));
ALTER TABLE public."AUTO_PINGER_DATA"
    ADD COLUMN IF NOT EXISTS keyword TEXT
    CHECK (keyword IS NULL OR char_length(keyword) BETWEEN 1 AND 200);
ALTER TABLE public."AUTO_PINGER_DATA"
    ADD COLUMN IF NOT EXISTS manual_ping_requested_at TIMESTAMPTZ;

-- Re-home unsupported old queue assignments, then enforce the three US instance IDs.
DO $$ DECLARE item RECORD; BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public."AUTO_PINGER_DATA"'::regclass
      AND conname='auto_pinger_server_region_check_v1'
  ) THEN
    FOR item IN SELECT c.conname FROM pg_constraint c
      WHERE c.conrelid='public."AUTO_PINGER_DATA"'::regclass AND c.contype='c'
        AND EXISTS (
          SELECT 1 FROM unnest(c.conkey) AS keynum(attnum)
          JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=keynum.attnum
          WHERE a.attname='ping_region'
        )
    LOOP EXECUTE format('ALTER TABLE public."AUTO_PINGER_DATA" DROP CONSTRAINT %I', item.conname); END LOOP;
    UPDATE public."AUTO_PINGER_DATA" SET ping_region='us' WHERE ping_region NOT IN ('us', 'us-2', 'us-3');
    ALTER TABLE public."AUTO_PINGER_DATA" ADD CONSTRAINT auto_pinger_server_region_check_v1
      CHECK (ping_region IN ('us', 'us-2', 'us-3'));
  END IF;
END; $$;

-- Normalize removed proxy outcomes and keep the result constraint US-only.
DO $$ DECLARE item RECORD; BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public."AUTO_PINGER_DATA"'::regclass
      AND conname='auto_pinger_last_result_check_v3'
  ) THEN
    FOR item IN SELECT c.conname FROM pg_constraint c
      WHERE c.conrelid='public."AUTO_PINGER_DATA"'::regclass AND c.contype='c'
        AND EXISTS (
          SELECT 1 FROM unnest(c.conkey) AS keynum(attnum)
          JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=keynum.attnum
          WHERE a.attname='last_result'
        )
    LOOP EXECUTE format('ALTER TABLE public."AUTO_PINGER_DATA" DROP CONSTRAINT %I', item.conname); END LOOP;
    UPDATE public."AUTO_PINGER_DATA"
      SET last_result='request_error'
      WHERE last_result IN ('proxy_unavailable', 'proxy_error', 'proxy_unsupported');
    ALTER TABLE public."AUTO_PINGER_DATA" ADD CONSTRAINT auto_pinger_last_result_check_v3 CHECK (
      last_result IS NULL OR last_result IN (
        'http_response', 'http_error', 'keyword_match', 'keyword_missing', 'keyword_unverified',
        'icmp_response', 'icmp_timeout', 'icmp_error', 'icmp_unavailable', 'timeout', 'dns_error',
        'blocked_target', 'tls_error', 'connect_error', 'request_error'
      )
    );
  END IF;
END; $$;

CREATE INDEX IF NOT EXISTS nish_auto_pinger_owner_created_idx
    ON public."AUTO_PINGER_DATA"(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS nish_auto_pinger_due_idx
    ON public."AUTO_PINGER_DATA"(next_ping_at, id)
    WHERE next_ping_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS nish_auto_pinger_region_due_idx
    ON public."AUTO_PINGER_DATA"(ping_region, next_ping_at, id)
    WHERE next_ping_at IS NOT NULL;
