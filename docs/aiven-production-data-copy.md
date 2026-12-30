# Aiven production-data copy

This is an **opt-in, one-time copy** from a fixed set of Robloxstudio production tables into `public.nish_productions_data`. It does not consolidate or cut over the live applications. Source tables remain authoritative and are never altered, renamed, truncated, or dropped.

## Exact scope

Each source table gets the destination key `legacy.aiven.public.<source-table-name>`. A single-column primary key becomes `record_id` as text; composite primary keys use a canonical JSON-array string. `data` is the complete source row encoded as JSONB. PDF `BYTEA` values from `nish_ai_chat_artifacts_cloudphone` are encoded as base64 in `data.file_bytes`, with `data.file_bytes_encoding = "base64"`; the original `sha256` field is retained. After copying that table, the migration reads source and target artifact bytes one row at a time, recalculates SHA-256 in Node.js, and requires the source bytes, target bytes, source checksum, and copied checksum all to agree before committing.

The fixed 21-table allowlist is:

- Product state: `users_cloudphone`, `phones_cloudphone`, `chat_messages_cloudphone`, `friendships_cloudphone`, `message_requests_cloudphone`, `push_subscriptions_cloudphone`, `nish_ai_chat_artifacts_cloudphone`, `nish_ai_memory_cloudphone`, and `AUTO_PINGER_DATA`.
- Production telemetry: `site_metrics`, `presence_visit_keys`, `presence_service_visit_keys`, `presence_service_metrics`, `presence_production_visit_keys`, and `presence_production_metrics`.
- Operational state: `live_sessions`, `presence_aggregate_cache`, `nish_cloudphone_auth_attempts`, `nish_ai_chat_rate_limit_attempts`, `nish_server_issue_feed`, and `AUTO_PINGER_SCHEMA_MIGRATIONS`.

The workflow does **not** inspect or copy tables outside this allowlist. In particular, `user_ips` (singular in the supplied schema export), `users`, `messages`, `dashboard_*`, `realtime_chat_*`, `allowed_users`, `data`, `html`, `keys`, and legacy `nish_ai_files_cloudphone` are excluded and left untouched. It also does not read from Cloudflare D1, numbered AI databases, or Telegram/Neon databases.

Rows are copied in full, so the destination may contain sensitive account, device, message, push-subscription, PDF, note, and hashed telemetry fields. The destination table must have access controls appropriate for those contents. Existing production handlers are not changed to read from this JSONB table; this is a second copy for the shared-data path, not a live cutover.

## Controlled run

The workflow `.github/workflows/aiven-production-data-copy.yml` is manual-only and restricted to `main`. It reads the `AIVEN_DATABASE_URL` GitHub Actions secret only inside the database step; the URL and row values are never printed or uploaded as artifacts.

1. Dispatch **Aiven production data copy** with operation `inspect`. The read-only preflight verifies that all 21 allowlisted source tables and their primary keys match the migration map, reports approximate row/storage sizes, and checks whether the destination table already has the expected schema. It does not create a table or read row contents.
2. Review those estimates and ensure Aiven has sufficient free storage. `BYTEA` PDFs are expanded to base64 in JSONB, so their destination representation is larger.
3. Only after that review, dispatch the workflow with operation `copy` and confirmation `COPY_21_AIVEN_PRODUCTION_TABLES`.

Copy mode creates **only** `public.nish_productions_data` if absent. It then copies each allowlisted table in its own transaction and verifies source/destination row counts and JSONB equality before committing that table. The operation is idempotent for matching namespaced rows and refreshes changed source rows; it never deletes destination rows. If a later table fails, earlier committed table copies remain and can be safely retried while the source rows remain present. A pre-existing incompatible destination table, a primary-key/schema mismatch, a conflicting orphaned destination row, or a failed verification stops the run without modifying any source table.

The uploaded `pg_dump --schema-only` export contains schema definitions, not row contents. No Aiven data has been copied merely by adding this script/workflow or by reviewing that export.
