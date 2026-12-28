CREATE TABLE IF NOT EXISTS shared_texts (
  id TEXT PRIMARY KEY CHECK (length(id) = 12),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  password_hash TEXT,
  edit_token_hash TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS shared_texts_expiry_idx ON shared_texts(expires_at, id);

CREATE TABLE IF NOT EXISTS shared_text_rate_limits (
  bucket_hash TEXT PRIMARY KEY CHECK (length(bucket_hash) = 64),
  window_started_at INTEGER NOT NULL,
  attempt_count INTEGER NOT NULL CHECK (attempt_count >= 1),
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS shared_text_rate_limits_updated_idx ON shared_text_rate_limits(updated_at);
