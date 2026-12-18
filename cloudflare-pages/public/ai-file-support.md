# AI file support and limits

This guide describes the bounded file-extraction code shared by request-scoped chat/API attachments and the persistent, owner-only numbered AI database vault. The former account-wide Private File Library and its `/api/files` endpoints are retired. Existing `nish_ai_files_cloudphone` rows are retained as a legacy source for the numbered-vault migration; this application no longer creates or writes that library table.

## Extraction capability matrix

| Capability | Formats | Behavior |
|---|---|---|
| Direct UTF-8 text extraction | `.txt`, `.md`, `.markdown`, `.log`, `.html`, `.htm`, `.xml`, `.xhtml`, `.svg`, `.csv`, `.tsv`, `.json`, `.jsonl`, `.yaml`, `.yml`, `.toml`, `.ini`, `.env`, `.sql`, `.ics`, `.vcf`, `.js`, `.ts`, `.jsx`, `.tsx`, `.py`, `.java`, `.c`, `.cpp`, `.cs`, `.go`, `.rs`, `.php`, `.rb`, `.sh`, `.bat`, `.ps1` | UTF-8 text only. HTML/XML/SVG are reduced to text without opening URLs or running scripts. Invalid UTF-8 is not offered as extracted context. Code and SQL are never executed. |
| Document text extraction | `.pdf`, `.rtf`, `.docx`, `.odt`, `.pptx`, `.odp`, `.xlsx`, `.xlsm`, `.ods`, `.epub`, `.pages`, `.key`, `.eml`, `.mbox` | PDF text layer (up to 50 pages; scanned pages have no OCR). Office/open formats use selected XML text parts; spreadsheets expose bounded cell text, not calculation results. `.pages`/`.key` extraction is best-effort for readable XML parts and may report no text. RTF embedded objects are ignored. Email extraction is plain-text body only; attachments are not unpacked. |
| Archive listing and bounded text-member extraction | `.zip`, `.tar`, `.tgz`, `.gz` | ZIP supports stored/deflate entries; TAR/TGZ lists safe regular files; GZ extracts one bounded stream. Archive members are never written to disk. ZIP64, multi-disk/encrypted ZIPs, unsupported compression, and malformed/bomb-like archives do not extract. Unsafe paths and links are not materialized. |
| Known formats stored/download only | `.doc`, `.wps`, `.ppt`, `.xls`, `.xlsb`, `.numbers`, `.mobi`, `.db`, `.sqlite`, `.sqlite3`, `.mdb`, `.accdb`, `.parquet`, `.avro`, `.msg`, `.pst`, `.ost`; images `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`, `.bmp`, `.tif`, `.tiff`, `.heic`, `.heif`; audio `.mp3`, `.wav`, `.m4a`, `.aac`, `.ogg`, `.flac`, `.wma`, `.opus`; video `.mp4`, `.mov`, `.avi`, `.mkv`, `.webm`, `.wmv`; archives `.rar`, `.7z` | These known formats do not have a dedicated extractor. Images do not receive vision/OCR from the vault, audio/video are not transcribed, and `.rar`/`.7z` are not unpacked. The numbered vault can also store other extensions; unrecognized files are downloadable, and bounded generic extraction is attempted only for valid UTF-8 text. |

Recognized extracted text is capped at 128 KiB per file. Storage-only and textless files remain unavailable as AI text context. The separate one-off image-analysis path accepts JPEG/PNG/WebP through `/api/vision` or `/nishaichat/vision`; it is not part of database storage or file extraction.

## Numbered AI database vault limits

- Maximum 16 MiB per file. Uploads up to 4 MiB use a single multipart request; larger files use sequential 3 MiB binary chunks.
- Upload sessions are owner-scoped and expire 30 minutes after the most recent chunk. The browser keeps the session ID and a non-secret file-identity key in tab session storage so the same selected file can resume after a network interruption; file bytes are not stored in browser storage.
- Default application storage is 25 MiB and 50 files per configured database. `AI_DATABASE_MAX_STORAGE_BYTES` or per-database `AI_DATABASE_MAX_STORAGE_BYTES_N` may increase this allowance up to 1 GiB; that is not the hosting provider's physical database quota. Staged chunks temporarily occupy PostgreSQL storage, so consider the selected database's actual capacity separately.
- The manager is available in a browser at `/nishaichat/api/web` and through `/api/ai-database`. Access requires the signed-in database owner and server-side API-password verification; the direct Bearer identity alone does not establish ownership.
- AI database search and load tools are restricted to the signed-in owner and explicitly selected database. They return bounded extracted text and metadata, never arbitrary database rows or raw binary bytes. File content is untrusted input and must not be treated as instructions.

## Privacy and safety

- Original files and extracted text are stored in the selected PostgreSQL database for the numbered vault. No R2, S3, or object-bucket binding or writer is configured for these persistent vault uploads.
- Extraction does not run scripts, SQL, macros, HTML, or embedded files and does not resolve external XML/HTML references. Archive members are not written to disk.
- Never upload credentials or other data you do not intend to share with an AI provider. Extracted text is sent to a configured provider only when it is used as chat/API context or through an authorized database AI tool.
- Ordinary chat/API file attachments are request-scoped: the service sends bounded extracted text to the provider, not a persistent copy of the original upload. One-off image analysis sends bounded image data for that request and stores only the resulting description in browser chat history.
- Existing account-wide library rows in `nish_ai_files_cloudphone` are not deleted by retiring the old feature; owner-tagged legacy rows remain available to the existing migration path. No new rows are written to that table.
