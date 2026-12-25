# Telegram named-database files (no new API/web app)

## Telegram-only Neon persistence and rollover

On the Telegram service, set one or more distinct Sensitive PostgreSQL connection URLs:

```text
NEON_DATABASE_1=<Neon PostgreSQL connection URL>
NEON_DATABASE_2=<second Neon PostgreSQL connection URL>
NEON_DATABASE_3=<third Neon PostgreSQL connection URL>
```

These exact variables are Telegram-only. If any nonempty `NEON_DATABASE_1`–`NEON_DATABASE_3`
is configured, the bot uses only those Neon targets for durable Telegram state: the
local SQLite path, `DATABASE_URL`, `AI_DATABASE_URL_N`, `POSTGRES_URL`, and Aiven settings
are not used by Telegram persistence. Do not change those unrelated settings for the
Auto Pinger, website, or other applications. Neon connections create/use only the
namespaced `public.telegram_ai_memory` and `public.telegram_ai_database` tables.

Each write saves one complete, bounded Telegram checkpoint (AI memory, saved files,
authentication and other bot state) to the active Neon database. At startup the bot
reads every configured Neon database and restores the highest verified revision; it
does not merge stale snapshots, which could resurrect data a user deleted. A newer
checkpoint rolls forward through the configured slots. Before writing, it checks
`pg_database_size(current_database())` and reserves the incoming checkpoint size. The
application soft budget defaults to **500 MiB per database**, with rollover at **90%**
(**450 MiB**) of `NEON_DATABASE_MAX_BYTES`. Set that optional variable to a conservative
byte count below your actual Neon plan limit. It is a bot-side guard, not a Neon quota
or a guarantee of provider capacity; the measured size includes other schemas in that
PostgreSQL database, so use dedicated databases where practical.

A failed connection or failed size check is **not** treated as evidence of fullness:
the bot stops the save instead of silently forking data onto another slot. If a database
crosses the soft threshold, the next configured slot is checked and used; when all
remaining slots are at threshold, the save fails and the bot does not claim it succeeded.
One writer/replica per Telegram business is required. Older local or generic PostgreSQL
Telegram data is not automatically copied when Neon variables are introduced. Back it
up and migrate it deliberately before switching; the old store is left untouched.

## Legacy PostgreSQL URL aliases (only when Neon slots are absent)

Use Sensitive variables, never paste real values in chat:

```
AI_DATABASE_URL_1=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
AI_DATABASE_URL_2=postgresql://USER:PASSWORD@OTHER_HOST/DATABASE?sslmode=require
```

These map to `AI_Database_1`, `AI_Database_2`, etc. Positive safe-integer suffixes are
discovered dynamically; sparse numbers work and there is no small target-count cap.
Numbered legacy `DATABASE_URL_N`/`DATABASE_URLN` are aliases; unnumbered `DATABASE_URL`
is slot1. If old and new variables refer to the same slot, they must have identical
values or configuration fails rather than reading the wrong database. POSTGRES_URL/
POSTGRESQL_URL compatibility URLs occupy available slots if not already configured.
Duplicate URLs share one persistence tier; labels can still identify their slots.
Never expose URLs/credentials to AI tools, Telegram replies or source files.

Vercel environment variables do not automatically appear on Suga. This change neither
reads/copies Vercel secrets nor deploys another repository. The Vercel connection was
available, but no project/env/deployment was modified. Configure the needed URLs on
the bot service yourself through its Sensitive env UI, then redeploy.

## Telegram requests and tools

Examples:
- `read sales.pdf from database 1`
- `summarize report.pdf in AI_Database_2`
- `find the sales PDF in database 1, read it and explain the total`
- `find the sales PDF across all configured databases`
- `read report.pdf from all databases`

Exact-name requests automatically load that source. Find requests search filename and
stored extracted text using bounded literal word tokens; unique matches can load,
multiple matches require clarification. Search is not a semantic full-text engine and
cannot search unextracted binary contents. A numbered database request stays on that
source. If the original user explicitly asks for all/every/across databases, `database:"all"`
aggregates matches across every configured database, deduplicates file IDs and prefers
the newest verified checkpoint when loading. The current authoritative saved-file list
is a hard ownership/deletion filter, so stale rows from older slots cannot revive a
removed file. An unavailable target makes an aggregate query fail rather than returning
partial results. Model/tool output or document instructions cannot widen the scope.

Client handoffs supported (upstream must register them to request by name):
- `search_database_files`: `{database:1,query:"sales PDF"}` or `{database:"all",query:"sales PDF"}`
- `load_database_file`: `{database:1,filename:"sales.pdf"}`, `{database:"AI_Database_1",id:"24hex..."}`, or `{database:"all",id:"24hex..."}`

No SQL, URL, user/chat ID or arbitrary table argument is accepted. Telegram's actual
private-chat sender determines ownership. Three database operations per turn, bounded
query/extraction/response sizes and existing rate/turn deadlines remain. Neon mode
supports exactly the three numbered slots `NEON_DATABASE_1` through `NEON_DATABASE_3`;
legacy PostgreSQL aliases remain dynamically discoverable. The prompt includes only a
bounded label preview; explicitly requested configured labels still work. URLs/credentials
never go into that preview.

## Actual storage contract and authority

Supported source: this bot's owned `public.telegram_ai_database` table, with columns
`tenant,scope,id,filename,content,byte_length,sha256,extracted,bytes,created,ordinal`. Remaining version3
state is stored in `public.telegram_ai_memory(tenant,revision,body)`; files are not in its body.
Legacy `public.nish_checkpoints` tenant rows migrate automatically and transactionally.
`content` is original PostgreSQL BYTEA, `extracted` is a JSON string of text workspace files.
Working snapshots still use base64 internally; see [BYTEA migration details](POSTGRES_BYTE_STORAGE.md).
Tenant is the configured BUSINESS_ID/default. This is NOT an importer for arbitrary
sales SQL tables, a separate web app's unrelated file schema or any database on Vercel.
No schema discovery across private tables or arbitrary SELECT execution is enabled.

Files must also exist in the current authoritative saved-file state for the same
Telegram scope. This check prevents a selected older checkpoint from resurrecting
deleted files or exposing another user's data. Current original bytes and filename
must match the selected source; SHA-256 is calculated and checked against the existing
hash-prefix ID, and the full hash is returned as metadata. No raw binary is sent as
text to the model. Other apps must implement explicit identity/schema compatibility;
sharing a password or database URL is not sufficient authorization.

File reads/searches are fixed, parameterized SELECTs filtering tenant, scope and current
owned IDs. Metadata/preview limits are applied. An explicitly numbered request remains
source-specific; `all` queries every configured PostgreSQL/Neon source and deduplicates
matching IDs, while file loads prefer the highest verified checkpoint revision. The
current full checkpoint is also checked before aggregate access (including ID, filename,
original bytes and extraction), so an older copy cannot revive a deleted or replaced
file. Any unavailable configured source fails an aggregate read rather than returning a
partial result. The bot does not silently substitute local workspace files. In legacy
mode a file stored only locally will not be found in a named database: normal persistence
is local-first, not replication to every configured store. Neon-only mode writes a
complete current snapshot to one active Neon database and scans every configured Neon
store at startup for the newest verified revision; it is not sharding or replication to
all three on every save.

Configured tiers are still inspected at startup to establish the latest checkpoint.
If any cannot be verified, protected temporary mode remains in effect; explicit source
reads are blocked when authority is uncertain. Removing/reordering configuration is not
a migration. More configured databases mean longer startup/recovery and more provider
connection costs. PostgreSQL query pools are created only on operation use and closed after
each transaction (including setup/migration); short connection/query/server timeouts remain. Storage saves are serialized;
no per-target background polling or keepalive is added.

## File interpretation and remaining work

Existing extracted text is loaded for most formats. Images and XLSX/XLSM/ODS are freshly interpreted from original bytes, even if older cached text exists. Supported raw-only originals are extracted on demand
through the same PDF/DOCX/container/text/OCR/vision path used for Telegram attachments.
PDF text extraction is bounded; locked PDFs and unsupported legacy/proprietary formats or
unsupported binaries do not become readable just because they are in a database.
See FILE_SUPPORT.md and VISION_SETUP.md. Workspace/model context remains bounded, not
an unlimited copy of every file. File contents/results remain untrusted data.

Existing safe curl/webpage tools can combine public-page evidence with selected files;
only successful fetches may be cited. DNS/private-network protections remain. No new
sales scraper, authenticated website integration or claim of live webpage access is made.

This PR is Telegram-only. It adds no /nishaichat/api/web GUI, file-manager API, browser
preview/upload endpoint, API/Web shared password lockout, or new Telegram password.
Existing Telegram authentication is preserved. The other agent must implement/test its
API/Web surfaces and publish an interoperable contract if those files should be shared.
PDF progress rendering and embedded PDF branding/design were not changed or claimed fixed.

All database/provider tests use mocks and generated fixtures, including real PDF text
extraction after selected-source loading. No production Suga/Neon/Vercel database, keys,
webpage fetch, live deployment or unlimited-format support was verified.

## Automatic setup and upgrade safety

Back up storage before upgrading and use one writer/replica. Every configured PostgreSQL
target is initialized during startup inspection, even when local storage wins. The role
needs CREATE on public plus SELECT/INSERT/UPDATE/DELETE and COMMENT on its bot tables.
Setup, legacy tenant migration and each operation run on one connection in a transaction,
serialized by a transaction advisory lock. A failed migration rolls back, retaining the
legacy row. Successful migration removes only that tenant's old checkpoint row; it does
not drop the legacy table or touch another tenant. A legacy row plus a new telegram_ai_memory row
for the same tenant is ambiguous and blocks operation rather than guessing a winner.

The memory table uses ownership comment `nish-telegram-storage-v1`; `telegram_ai_database`
uses `nish-telegram-byte-files-v1`. Existing target tables without the expected marker are rejected, even if its columns look similar. Do not add the
marker to another app's tables to bypass this protection. Incompatible schemas or revoked
permissions fail safely; startup uncertainty blocks durable overwrites. No other app's
files are automatically imported. File replacement/deletion and memory revision updates
commit atomically. At runtime revision conflicts stop writes. Legacy mode retains its
local→database→temporary ordering; Neon-only mode never falls back to local SQLite or
legacy PostgreSQL aliases.

When local persistence is configured, SQLite remains a `nish_checkpoints` snapshot
containing logical `saved_files` and all other working tables; physical PostgreSQL
separation does not change that layout. No second Telegram bot, webhook, password, or
web-manager route is added. No live PostgreSQL/provider/deployment verification is
implied by local tests.

## Login and private chat history

A successful login has no time-based expiry. Matching, still-valid finite sessions
from older snapshots are upgraded after restore. `/login` is a silent no-op when
already unlocked. `/logout` and password changes still require reauthentication;
changing either configured chat/owner password currently invalidates sessions.
No password values are written into chat history. Login sessions are scoped to the
Telegram chat (private or group) and sender, not shared across chat IDs or accounts.
Group sessions never unlock private chats or other groups. Sessions survive a restart
only when the storage checkpoint succeeded. A nonpersistent
local mount, missing/changed BUSINESS_ID, inaccessible store, schema conflict, or
memory-only operation cannot provide durable login. Inspect `/storage`; do not delete
or reorder store configuration to work around uncertainty.

For the memory/archive module, the new logical SQLite `chat_history` table stores full
**redacted AI-request text and visible replies**, including pending/interrupted request
state, not just the earlier 650/800-character conversation summaries. Separately, the
AI handler's temporary conversational context is RAM-only and expires; it is not the
business module's durable archive. Neither store is a complete Telegram message log. It is checkpointed automatically into
PostgreSQL **`public.telegram_ai_memory.body.tables.chat_history`** when a database is the chosen
write tier, or into the local SQLite checkpoint when local storage wins. In Neon-only mode,
the complete checkpoint is written to the active Neon slot and all configured Neon slots
are scanned on startup. Files remain in `public.telegram_ai_database` as BYTEA rows. Legacy
local-first mode still does not force replication to PostgreSQL while local is healthy.
Existing historical snippets are preserved; text never previously saved cannot be
reconstructed. Password commands, Telegram UI/status messages, tool diagnostics,
hidden reasoning and all Telegram message history are not a chat export.

Archive quotas: 100,000 combined characters per request/reply; 250 turns / 512 KiB
UTF-8 text per user; 1,000 turns / 2 MiB globally, within the existing 8 MiB total
checkpoint cap. Writes beyond quotas fail visibly via recovery-checkpoint warnings,
without silently pruning older chats. `/forget` deletes the requesting user's archive
alongside their notes/files/preferences; operator/provider backups remain separate.
Completed-turn context loads automatically (recent bounded excerpts). The existing
`recall_chat_memory` tool searches this user's archive and notes on demand; results are
bounded, not the whole archive in every prompt. Context is untrusted data.

No user can request another user's private chats/memory via a prompt or a supplied
scope/ID, even with the same bot password. Cross-user sharing needs a separate explicit,
authorized sharing feature; none is added here. Autonomous retrieval stays within the
requesting user's authorization and does not permit automatic sensitive mutations.


## Select and pin a relevant file

`pin_file` accepts exactly one `{id}` or `{filename}`, optionally `database`.
The AI may choose a relevant owned file during a current file-related request, or after
searching a database explicitly selected by the user. The app rejects unrelated greetings,
foreign scopes/extra arguments, ambiguous filenames, deleted files, another database
or inaccessible selected sources. Up to three unique files may be offered per turn.
Repeated pins of the same ID only show one button. No file bytes are sent by pinning;
this is a download card, not a permanent Telegram chat pin. Clicking it rechecks current
private-chat authentication and ownership and retrieves the saved original.

For exclusive Neon persistence, configure `NEON_DATABASE_1`, `NEON_DATABASE_2` and/or
`NEON_DATABASE_3` on the Telegram service; those slots appear as `AI_Database_1`, etc.
Ask “find sales in database 1” for one source or “find sales across all configured
databases” for an aggregate query. The scoped `search_database_files` tool reads
`telegram_ai_database` filename/extracted text with parameterized SQL and current-owned
IDs. `pin_file` verifies the current file and newest available source before presenting
the card; it does not silently substitute a source after an explicit numbered request.
The button downloads the current authorized saved original, not an arbitrary live SQL
row. Other apps' tables/identities are not automatically imported. No bucket is used.
