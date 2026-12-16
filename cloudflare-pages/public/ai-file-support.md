# Nish AI Chat private file library: support and limits

This is the implemented capability matrix. A file being accepted for private storage does **not** mean its content can be extracted or sent to AI.

## Capability matrix

| Capability | Formats | Behavior |
|---|---|---|
| Direct UTF-8 text extraction | `.txt`, `.md`, `.markdown`, `.log`, `.html`, `.htm`, `.xml`, `.xhtml`, `.svg`, `.csv`, `.tsv`, `.json`, `.jsonl`, `.yaml`, `.yml`, `.toml`, `.ini`, `.env`, `.sql`, `.ics`, `.vcf`, `.js`, `.ts`, `.jsx`, `.tsx`, `.py`, `.java`, `.c`, `.cpp`, `.cs`, `.go`, `.rs`, `.php`, `.rb`, `.sh`, `.bat`, `.ps1` | UTF-8 text only. HTML/XML/SVG are reduced to text without opening URLs or running scripts. Invalid UTF-8 is stored but not offered as extracted context. Code and SQL are never executed. |
| Document text extraction | `.pdf`, `.rtf`, `.docx`, `.odt`, `.pptx`, `.odp`, `.xlsx`, `.xlsm`, `.ods`, `.epub`, `.pages`, `.key`, `.eml`, `.mbox` | PDF text layer (up to 50 pages; scanned pages have no OCR). Office/open formats use selected XML text parts; spreadsheets expose bounded cell text, not calculation results. `.pages`/`.key` extraction is best-effort for readable XML parts and may report no text. RTF embedded objects are ignored. Email extraction is plain-text body only; attachments are not unpacked. |
| Archive listing and bounded text-member extraction | `.zip`, `.tar`, `.tgz`, `.gz` | ZIP supports stored/deflate entries; TAR/TGZ lists safe regular files; GZ extracts one bounded stream. Archive members are never written to disk. ZIP64, multi-disk/encrypted ZIPs, unsupported compression, and malformed/bomb-like archives do not extract. Unsafe paths and links are not materialized. |
| Private storage and download only | `.doc`, `.wps`, `.ppt`, `.xls`, `.xlsb`, `.numbers`, `.mobi`, `.db`, `.sqlite`, `.sqlite3`, `.mdb`, `.accdb`, `.parquet`, `.avro`, `.msg`, `.pst`, `.ost`; images `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`, `.bmp`, `.tif`, `.tiff`, `.heic`, `.heif`; audio `.mp3`, `.wav`, `.m4a`, `.aac`, `.ogg`, `.flac`, `.wma`, `.opus`; video `.mp4`, `.mov`, `.avi`, `.mkv`, `.webm`, `.wmv`; archives `.rar`, `.7z` | Upload, list, retrieve as an attachment, and delete. No content extraction or AI context for these formats. Images do not get vision/OCR, and audio/video do not get transcription. `.rar`/`.7z` are not unpacked. |

Extensions not listed above are rejected at upload. Every format in the requested list is either extracted within the limits shown, or explicitly marked storage-only; storage-only files remain private and downloadable but cannot be loaded into AI context.

## Quotas and context bounds

- 4 MiB maximum per file; one file per upload request. The per-file limit leaves room for multipart framing under the deployment request-body cap.
- 25 MiB per signed-in account and at most 50 files. The quota counts original bytes **and** stored extracted text. At quota, the upload fails with a clear response; existing data is not evicted and there is no unlimited-storage promise.
- Extracted text is capped at 128 KiB per file. PDF extraction examines at most 50 pages. Archive extraction is capped at 50 entries and 10 MiB expanded data.
- A user must explicitly choose **Load into AI context**. The website sends at most 8 extracted text files, 12,000 characters per file, and 24,000 characters total (including other workspace text). Selection is in-memory for the current chat page; the source files remain in the private database and can be loaded again after a refresh.
- When text is clipped, the context includes a truncation marker. Storage-only or textless files cannot be loaded as AI context.

## Privacy and safety

- File rows and memory notes are scoped to the authenticated Nish account resolved from its signed session cookie. A model-supplied ID, filename, or shared Bearer identity is never an owner identifier. Reads, deletes, and quota checks include the authenticated owner.
- Original bytes and extracted text use the existing PostgreSQL/Aiven database. Tables and indexes are created with idempotent `CREATE TABLE/INDEX IF NOT EXISTS` statements; foreign keys cascade on account deletion.
- Downloads use `application/octet-stream`, `Content-Disposition: attachment`, `no-store`, and `nosniff`; active content is not served inline. Extraction never runs scripts, SQL, macros, HTML, or embedded files, and never resolves external XML/HTML references.
- File bytes, extracted text, account memory, cookies, and credentials are not written to application logs. A file is sent to the AI provider only after the signed-in user explicitly loads its extracted text into the chat context; do not load files containing credentials or other data you do not intend to share with the AI provider.
- Persistent memory stores up to 20 non-secret notes, 500 characters each and 10,000 characters total, in the same database under the authenticated account. The website loads those notes for the account on each AI request; chats and full chat history remain browser-local. Notes are untrusted context. Direct Bearer API/Telegram requests remain stateless and do not load or save this account memory or private file library.

This matrix describes the private file-library code paths and limits; saved library images still do not get OCR/vision, audio/video do not get transcription, and legacy/binary formats remain storage-only where listed. One-off JPEG/PNG/WebP image understanding is available through the separate authenticated `/api/vision` or `/nishaichat/vision` path; it is not part of private-file extraction or storage.

## Separate numbered AI database vault

The numbered AI database manager (`/api/ai-database/files`) is a separate store from the account-wide private file library above. Its per-file maximum is **16 MiB**. Files up to **4 MiB** use the existing single multipart request; larger files use sequential **3 MiB** binary chunks. Upload sessions are owner-scoped, reserve quota before accepting bytes, and expire 30 minutes after the most recent chunk. The browser manager keeps the session ID and a non-secret file-identity key in tab session storage so the same selected file can resume after a network interruption; file bytes are never stored in browser storage and remain in the selected PostgreSQL database.

The numbered vault keeps its existing default of **25 MiB of application file storage and 50 files per configured database**. Its `AI_DATABASE_MAX_STORAGE_BYTES` or per-database `AI_DATABASE_MAX_STORAGE_BYTES_N` setting may increase the application allowance up to 1 GiB; this is not the hosting provider's physical database quota. Staged chunks temporarily occupy PostgreSQL storage while an upload is in progress, and the physical capacity of a configured database must be considered separately.

The numbered vault uses the same bounded extraction capabilities above for recognized formats; extracted text remains capped at 128 KiB per file. Other extensions may be stored and downloaded, and valid UTF-8 text may receive the same bounded generic-text extraction; unsupported binary content remains storage-only. Raising this limit does not change the private file library's 4 MiB cap or its separate account quota.
