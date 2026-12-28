CREATE TABLE IF NOT EXISTS shared_text_recipient_reads (
  share_id TEXT NOT NULL CHECK (length(share_id) = 12),
  recipient_hash TEXT NOT NULL CHECK (length(recipient_hash) = 64),
  consumed_at TEXT NOT NULL,
  PRIMARY KEY (share_id, recipient_hash)
);

CREATE TRIGGER IF NOT EXISTS shared_text_recipient_reads_cleanup
AFTER DELETE ON shared_texts
BEGIN
  DELETE FROM shared_text_recipient_reads WHERE share_id = OLD.id;
END;
