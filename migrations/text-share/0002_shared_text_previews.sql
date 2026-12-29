CREATE TABLE IF NOT EXISTS shared_text_metadata (
  id TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL,
  preview TEXT NOT NULL DEFAULT '',
  preview_truncated INTEGER NOT NULL DEFAULT 0 CHECK (preview_truncated IN (0, 1)),
  burn_after_read INTEGER NOT NULL DEFAULT 0 CHECK (burn_after_read IN (0, 1)),
  burned_at TEXT
);

CREATE TRIGGER IF NOT EXISTS shared_text_metadata_cleanup
AFTER DELETE ON shared_texts
BEGIN
  DELETE FROM shared_text_metadata WHERE id = OLD.id AND burned_at IS NULL;
END;

-- Backfill previews for legacy shares. Owner-list SQL has a safe content-based
-- fallback if this optional migration has not run before the app upgrade.
WITH RECURSIVE preview_rows(id, expires_at, preview, remainder, line_count) AS (
  SELECT
    id,
    expires_at,
    '',
    replace(replace(content, char(13) || char(10), char(10)), char(13), char(10)),
    0
  FROM shared_texts
  UNION ALL
  SELECT
    id,
    expires_at,
    preview || CASE WHEN line_count = 0 THEN '' ELSE char(10) END ||
      CASE
        WHEN instr(remainder, char(10)) > 0 THEN substr(remainder, 1, instr(remainder, char(10)) - 1)
        ELSE remainder
      END,
    CASE
      WHEN instr(remainder, char(10)) > 0 THEN substr(remainder, instr(remainder, char(10)) + 1)
      ELSE ''
    END,
    line_count + 1
  FROM preview_rows
  WHERE line_count < 60 AND length(remainder) > 0
), final_preview AS (
  SELECT
    id,
    expires_at,
    preview,
    CASE WHEN length(remainder) > 0 OR length(preview) > 4096 THEN 1 ELSE 0 END AS has_more
  FROM preview_rows
  WHERE length(remainder) = 0 OR line_count = 60
)
INSERT OR IGNORE INTO shared_text_metadata
  (id, expires_at, preview, preview_truncated, burn_after_read)
SELECT
  id,
  expires_at,
  substr(preview, 1, 4096),
  has_more,
  0
FROM final_preview;
