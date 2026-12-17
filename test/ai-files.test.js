import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { gzipSync } from "node:zlib";
import { zipSync } from "fflate";
import { Pool } from "pg";
import { AI_FILE_MAX_EXTRACTED_BYTES, aiFileCapability, aiFileContextText, extractAIFileText, normalizeAIFileExtension } from "../functions/_lib/ai-file-extract.js";
import { addAIMemoryNote, deleteAIFile, getAIFile, listAIFiles, saveAIFile } from "../functions/_lib/db.js";
import { createAIFileHandlers, onRequestDelete as fileDeleteRoute, onRequestGet as fileGetRoute } from "../functions/api/files.js";
import { createAIFileExtractionHandler } from "../functions/api/file-extract.js";
import { onRequestDelete as fileIdDeleteRoute, onRequestGet as fileIdGetRoute } from "../functions/api/files/[id].js";
import { createAIMemoryHandlers } from "../functions/api/ai-memory.js";

const ORIGIN = "https://nish.test";
const OWNER_A = "user-a";
const OWNER_B = "user-b";
const safeBytes = text => new TextEncoder().encode(text);

function makeTar(entries) {
  const encoder = new TextEncoder();
  const blocks = [];
  for (const entry of entries) {
    const content = entry.bytes || new Uint8Array();
    const header = new Uint8Array(512);
    const write = (value, offset, length) => header.set(encoder.encode(String(value)).subarray(0, length), offset);
    write(entry.name, 0, 100);
    write("0000644\0", 100, 8);
    write("0000000\0", 108, 8);
    write("0000000\0", 116, 8);
    write(`${content.byteLength.toString(8).padStart(11, "0")}\0`, 124, 12);
    write("00000000000\0", 136, 12);
    header.fill(32, 148, 156);
    write("0", 156, 1);
    write("ustar\0", 257, 6);
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8);
    blocks.push(header, content);
    const padding = (512 - content.byteLength % 512) % 512;
    if (padding) blocks.push(new Uint8Array(padding));
  }
  blocks.push(new Uint8Array(1024));
  const total = blocks.reduce((sum, block) => sum + block.byteLength, 0);
  const archive = new Uint8Array(total);
  let offset = 0;
  for (const block of blocks) { archive.set(block, offset); offset += block.byteLength; }
  return archive;
}

function createMemoryFileRepository({ maxFiles = 50, maxStorageBytes = 25 * 1024 * 1024 } = {}) {
  const rows = new Map();
  const getOwnedRows = owner => [...rows.values()].filter(row => row.user_id === owner);
  return {
    rows,
    async list(owner) {
      const files = getOwnedRows(owner).sort((a, b) => b.created_at - a.created_at);
      return { files, fileCount: files.length, storageBytes: files.reduce((sum, file) => sum + file.storage_bytes, 0) };
    },
    async create(owner, file, _env, limits = {}) {
      const existing = getOwnedRows(owner);
      const used = existing.reduce((sum, row) => sum + row.storage_bytes, 0);
      if (existing.length >= Math.min(maxFiles, limits.maxFiles || maxFiles)) throw Object.assign(new Error("Full"), { code: "AI_FILE_COUNT_QUOTA_EXCEEDED" });
      if (used + file.storageBytes > Math.min(maxStorageBytes, limits.maxStorageBytes || maxStorageBytes)) throw Object.assign(new Error("Full"), { code: "AI_FILE_QUOTA_EXCEEDED" });
      const row = {
        id: file.id,
        user_id: owner,
        filename: file.filename,
        extension: file.extension,
        media_type: file.mediaType,
        file_bytes: file.bytes.slice(),
        sha256: file.sha256,
        extraction_mode: file.extractionMode,
        extraction_status: file.extractionStatus,
        extracted_text: file.extractedText,
        file_size: file.bytes.byteLength,
        extracted_chars: file.extractedText.length,
        storage_bytes: file.storageBytes,
        created_at: new Date().toISOString(),
      };
      rows.set(`${owner}:${file.id}`, row);
      return row;
    },
    async get(owner, id) { return rows.get(`${owner}:${id}`) || null; },
    async delete(owner, id) { return rows.delete(`${owner}:${id}`); },
  };
}

function makeRequest(path, { method = "GET", owner = OWNER_A, body, headers = {} } = {}) {
  const requestHeaders = new Headers(headers);
  if (owner) requestHeaders.set("x-test-user", owner);
  if (method !== "GET" && !requestHeaders.has("origin")) requestHeaders.set("origin", ORIGIN);
  return new Request(`${ORIGIN}${path}`, { method, headers: requestHeaders, ...(body ? { body } : {}) });
}

function createFileHandlers(options = {}) {
  const repository = options.repository || createMemoryFileRepository();
  const handlers = createAIFileHandlers({
    repository,
    ensureSchemaImpl: async () => {},
    getUserImpl: async request => request.headers.get("x-test-user") ? { id: request.headers.get("x-test-user") } : null,
    ...(options.extractImpl ? { extractImpl: options.extractImpl } : {}),
  });
  return { repository, handlers };
}

async function uploadFile(handlers, name, contents, owner = OWNER_A, headers = {}) {
  const form = new FormData();
  form.set("file", new File([contents], name, { type: "application/octet-stream" }));
  const request = makeRequest("/api/files", { method: "POST", owner, body: form, headers });
  return handlers.upload(request, {});
}

function createMemoryNoteRepository({ maximum = 20 } = {}) {
  const notes = new Map();
  return {
    notes,
    async list(owner) { return [...(notes.get(owner) || [])].map(note => ({ note, created_at: null })); },
    async add(owner, note) {
      const current = notes.get(owner) || [];
      if (current.includes(note)) return { added: false, notes: current };
      if (current.length >= maximum || current.reduce((sum, value) => sum + value.length, 0) + note.length > 10_000) {
        throw Object.assign(new Error("Persistent account memory is full."), { code: "AI_MEMORY_QUOTA_EXCEEDED" });
      }
      const next = [...current, note];
      notes.set(owner, next);
      return { added: true, notes: next };
    },
    async clear(owner) { notes.delete(owner); },
  };
}

function createMemoryHandlers(options = {}) {
  const repository = options.repository || createMemoryNoteRepository();
  const handlers = createAIMemoryHandlers({
    repository,
    ensureSchemaImpl: async () => {},
    getUserImpl: async request => request.headers.get("x-test-user") ? { id: request.headers.get("x-test-user") } : null,
  });
  return { repository, handlers };
}

test("Cloudflare Pages routes file IDs through the authenticated file handlers", () => {
  assert.equal(fileIdGetRoute, fileGetRoute);
  assert.equal(fileIdDeleteRoute, fileDeleteRoute);
});

test("the upload allowlist covers the requested extensions and reports actual extraction capability", () => {
  const requested = ".txt .md .markdown .log .rtf .html .htm .xml .xhtml .svg .pdf .doc .docx .odt .pages .wps .ppt .pptx .odp .key .epub .mobi .csv .tsv .xls .xlsx .xlsm .xlsb .ods .numbers .json .jsonl .yaml .yml .toml .ini .env .sql .db .sqlite .sqlite3 .mdb .accdb .parquet .avro .eml .msg .mbox .pst .ost .ics .vcf .jpg .jpeg .png .webp .gif .bmp .tif .tiff .heic .heif .mp3 .wav .m4a .aac .ogg .flac .wma .opus .mp4 .mov .avi .mkv .webm .wmv .js .ts .jsx .tsx .py .java .c .cpp .cs .go .rs .php .rb .sh .bat .ps1 .zip .rar .7z .tar .gz .tgz".split(" ");
  assert.deepEqual(requested.filter(extension => !normalizeAIFileExtension(extension)), []);
  assert.equal(aiFileCapability(".txt").mode, "direct-text");
  assert.equal(aiFileCapability(".pdf").mode, "document-text");
  assert.equal(aiFileCapability(".zip").mode, "archive-text");
  assert.equal(aiFileCapability(".png").mode, "storage-only");
  assert.equal(aiFileCapability(".mp3").mode, "storage-only");
  assert.equal(aiFileCapability(".exe").mode, "unsupported");
  assert.equal(normalizeAIFileExtension(".exe"), "");
});

test("numbered-database extraction can opt into 16 MiB inputs without raising the private-library cap", async () => {
  const bytes = new Uint8Array(4 * 1024 * 1024 + 1).fill(0x61);
  await assert.rejects(() => extractAIFileText(bytes, "large.txt", ".txt"), /4 MiB/);
  const result = await extractAIFileText(bytes, "large.txt", ".txt", 16 * 1024 * 1024);
  assert.equal(result.status, "ready");
  assert.equal(result.truncated, true);
  assert.ok(new TextEncoder().encode(result.text).byteLength <= AI_FILE_MAX_EXTRACTED_BYTES);
});

test("direct text and Office/XML extraction are bounded and never execute active content", async () => {
  const html = await extractAIFileText(safeBytes('<html><title>Safe</title><script>fetch("https://attacker.invalid")</script><p>Visible &amp; safe</p></html>'), "page.html", ".html");
  assert.equal(html.status, "ready");
  assert.match(html.text, /Visible & safe/);
  assert.doesNotMatch(html.text, /fetch\(|attacker/);

  const oversizedText = await extractAIFileText(safeBytes("🧪".repeat(100_000)), "large.txt", ".txt");
  assert.equal(oversizedText.truncated, true);
  assert.ok(new TextEncoder().encode(oversizedText.text).byteLength <= AI_FILE_MAX_EXTRACTED_BYTES);
  const boundedContext = aiFileContextText("x".repeat(12_001), 12_000);
  assert.equal(boundedContext.truncated, true);
  assert.ok(boundedContext.text.length <= 12_000);
  assert.match(boundedContext.text, /Context clipped/);

  const docx = zipSync({ "word/document.xml": safeBytes("<w:document><w:p><w:t>Quarterly</w:t><w:t> report</w:t></w:p></w:document>") });
  const document = await extractAIFileText(docx, "report.docx", ".docx");
  assert.equal(document.status, "ready");
  assert.match(document.text, /Quarterly report/);

  const xlsx = zipSync({
    "xl/sharedStrings.xml": safeBytes("<sst><si><t>Department</t></si><si><t>Design</t></si></sst>"),
    "xl/worksheets/sheet1.xml": safeBytes('<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row></sheetData></worksheet>'),
    "xl/vbaProject.bin": new Uint8Array([1, 2, 3]),
  });
  const sheet = await extractAIFileText(xlsx, "book.xlsx", ".xlsx");
  assert.equal(sheet.status, "ready");
  assert.match(sheet.text, /Department/);
  assert.match(sheet.text, /Design/);
  assert.doesNotMatch(sheet.text, /vbaProject/);
});

test("PDF text extraction reads bounded text-layer content; scanned images have no promised OCR", async () => {
  const document = await PDFDocument.create();
  const page = document.addPage();
  page.drawText("Private PDF text");
  const bytes = await document.save();
  const result = await extractAIFileText(bytes, "notes.pdf", ".pdf");
  assert.equal(result.status, "ready");
  assert.match(result.text, /Private PDF text/);
  assert.equal(aiFileCapability(".pdf").description.includes("OCR is not included"), true);
});

test("archive extraction lists safe entries, omits traversal names, and rejects expansion bombs", async () => {
  const archive = zipSync({
    "docs/readme.txt": safeBytes("Archive note"),
    "../escape.txt": safeBytes("outside"),
  });
  const result = await extractAIFileText(archive, "bundle.zip", ".zip");
  assert.equal(result.status, "ready");
  assert.match(result.text, /docs\/readme.txt/);
  assert.match(result.text, /Archive note/);
  assert.doesNotMatch(result.text, /escape\.txt|outside/);

  const bomb = zipSync({ "large.txt": safeBytes("a".repeat(10 * 1024 * 1024 + 1)) });
  assert.ok(bomb.byteLength < 100_000, "the compressed fixture stays small");
  const rejected = await extractAIFileText(bomb, "bomb.zip", ".zip");
  assert.equal(rejected.status, "storage_only");
  assert.equal(rejected.text, "");
});

test("TAR listings cap total archive members, report clipping, and preserve large member sizes", async () => {
  const fifty = await extractAIFileText(makeTar(Array.from({ length: 50 }, (_value, index) => ({ name: `file-${index}.txt` }))), "exact.tar", ".tar");
  assert.equal(fifty.status, "ready");
  assert.match(fifty.text, /file-49\.txt/);
  assert.doesNotMatch(fifty.text, /stopped at the 50-entry cap/);

  const fiftyOne = await extractAIFileText(makeTar(Array.from({ length: 51 }, (_value, index) => ({ name: `file-${index}.txt` }))), "many.tar", ".tar");
  assert.equal(fiftyOne.status, "ready");
  assert.match(fiftyOne.text, /stopped at the 50-entry cap/);
  assert.doesNotMatch(fiftyOne.text, /file-50\.txt/);

  const large = await extractAIFileText(makeTar([{ name: "large.txt", bytes: new Uint8Array(1_000_001) }]), "large.tar", ".tar");
  assert.equal(large.status, "ready");
  assert.match(large.text, /large\.txt \(1000001 bytes\)/);
});

test("GZIP and TGZ extraction uses bounded in-memory decompression", async () => {
  const gz = await extractAIFileText(gzipSync(safeBytes("compressed notes")), "notes.gz", ".gz");
  assert.equal(gz.status, "ready");
  assert.match(gz.text, /compressed notes/);

  const tgz = await extractAIFileText(gzipSync(makeTar([{ name: "inside.txt", bytes: safeBytes("tarred note") }])), "bundle.tgz", ".tgz");
  assert.equal(tgz.status, "ready");
  assert.match(tgz.text, /inside\.txt/);
  assert.match(tgz.text, /tarred note/);

  const bomb = await extractAIFileText(gzipSync(safeBytes("x".repeat(10 * 1024 * 1024 + 1))), "bomb.gz", ".gz");
  assert.equal(bomb.status, "storage_only");
  assert.equal(bomb.text, "");
});

test("private file APIs enforce authenticated tenancy, attachment-only retrieval, context limits, and restart recovery", async () => {
  const repository = createMemoryFileRepository();
  const { handlers } = createFileHandlers({ repository });
  const unauthenticated = await handlers.list(makeRequest("/api/files", { owner: "" }), {});
  assert.equal(unauthenticated.status, 401);

  const uploaded = await uploadFile(handlers, "../../private.txt", "Persisted after restart");
  assert.equal(uploaded.status, 201);
  const result = await uploaded.json();
  assert.equal(result.file.filename, "private.txt");
  assert.equal(result.extraction.status, "ready");
  assert.equal(result.file.mediaType, "text/plain");

  const isolated = await handlers.getOne(makeRequest(`/api/files/${result.file.id}`, { owner: OWNER_B }), {}, { id: result.file.id });
  assert.equal(isolated.status, 404);
  const context = await handlers.getOne(makeRequest(`/api/files/${result.file.id}?context=1`), {}, { id: result.file.id });
  assert.equal(context.status, 200);
  assert.equal((await context.json()).text, "Persisted after restart");

  const download = await handlers.getOne(makeRequest(`/api/files/${result.file.id}`), {}, { id: result.file.id });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-type"), "application/octet-stream");
  assert.match(download.headers.get("content-disposition"), /attachment/);
  assert.equal(download.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await download.text(), "Persisted after restart");

  const nextRuntime = createAIFileHandlers({
    repository,
    ensureSchemaImpl: async () => {},
    getUserImpl: async request => request.headers.get("x-test-user") ? { id: request.headers.get("x-test-user") } : null,
  });
  const recovered = await nextRuntime.getOne(makeRequest(`/api/files/${result.file.id}?context=1`), {}, { id: result.file.id });
  assert.equal(recovered.status, 200, "a recreated handler can retrieve the same repository-backed record");

  const deleted = await handlers.remove(makeRequest(`/api/files/${result.file.id}`, { method: "DELETE" }), {}, { id: result.file.id });
  assert.equal(deleted.status, 200);
  const missing = await handlers.getOne(makeRequest(`/api/files/${result.file.id}`), {}, { id: result.file.id });
  assert.equal(missing.status, 404);
});

test("the separate file-extraction handler returns bounded text without persisting uploaded bytes", async () => {
  let extractedBytes;
  const handler = createAIFileExtractionHandler({
    getUserImpl: async request => request.headers.get("x-test-user") ? { id: request.headers.get("x-test-user") } : null,
    extractImpl: async bytes => {
      extractedBytes = new Uint8Array(bytes);
      return { status: "ready", mode: "direct-text", text: "Temporary extracted note.", truncated: false };
    },
  });
  const form = new FormData();
  form.set("file", new File(["private source bytes"], "notes.txt", { type: "text/plain" }));
  const response = await handler(makeRequest("/api/file-extract", { method: "POST", body: form }), {});
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.storedInDatabase, false);
  assert.equal(result.text, "Temporary extracted note.");
  assert.equal(result.file.filename, "notes.txt");
  assert.deepEqual([...extractedBytes], [...safeBytes("private source bytes")]);
  assert.equal(Object.hasOwn(result, "bytes"), false, "only bounded extracted text and metadata are returned");

  const unauthenticatedForm = new FormData();
  unauthenticatedForm.set("file", new File(["private source bytes"], "notes.txt", { type: "text/plain" }));
  const unauthenticated = await handler(makeRequest("/api/file-extract", { method: "POST", owner: "", body: unauthenticatedForm }), {});
  assert.equal(unauthenticated.status, 401);
});

test("PostgreSQL repositories bind owner IDs into reads and serialize quota mutations", async () => {
  const originalQuery = Pool.prototype.query;
  const originalConnect = Pool.prototype.connect;
  const queryLog = [];
  const fileId = "20decc75-d879-4c1e-8b4f-e7e38301c7e1";
  const metadataRow = {
    id: fileId, filename: "private.txt", extension: ".txt", media_type: "text/plain", file_size: 6,
    sha256: "a".repeat(64), extraction_mode: "direct-text", extraction_status: "ready", extracted_chars: 6,
    created_at: new Date("2026-01-01T00:00:00Z"), storage_bytes: 12,
  };
  let overQuota = false;
  Pool.prototype.query = async function(sql, params = []) {
    queryLog.push({ sql: String(sql), params });
    const normalized = String(sql).replace(/\s+/g, " ").toLowerCase();
    if (normalized.includes("from nish_ai_files_cloudphone") && normalized.includes("where user_id=$1 and id=$2")) return { rows: [{ ...metadataRow, file_bytes: Buffer.from("secret"), extracted_text: "secret" }] };
    if (normalized.includes("from nish_ai_files_cloudphone") && normalized.includes("where user_id=$1")) return { rows: [metadataRow] };
    if (normalized.includes("count(*)::integer as file_count") && normalized.includes("from nish_ai_files_cloudphone")) return { rows: [{ file_count: 1, storage_bytes: "12" }] };
    if (normalized.startsWith("delete from nish_ai_files_cloudphone")) return { rows: [{ id: fileId }] };
    return { rows: [] };
  };
  const client = {
    async query(sql, params = []) {
      queryLog.push({ sql: String(sql), params });
      const normalized = String(sql).replace(/\s+/g, " ").toLowerCase();
      if (normalized.includes("count(*)::integer as file_count") && normalized.includes("nish_ai_files_cloudphone")) {
        return { rows: [{ file_count: overQuota ? 50 : 0, storage_bytes: overQuota ? String(25 * 1024 * 1024) : "0" }] };
      }
      if (normalized.includes("select note from nish_ai_memory_cloudphone")) return { rows: [] };
      if (normalized.startsWith("insert into nish_ai_files_cloudphone")) return { rows: [metadataRow] };
      return { rows: [] };
    },
    release() {},
  };
  Pool.prototype.connect = async function() { return client; };
  try {
    const env = { DATABASE_URL: "postgres://ai-file-test:ai-file-test@127.0.0.1:5432/ai_file_test?sslmode=disable" };
    const listed = await listAIFiles(OWNER_A, env);
    assert.equal(listed.files.length, 1);
    await getAIFile(OWNER_A, fileId, env);
    await deleteAIFile(OWNER_A, fileId, env);
    for (const entry of queryLog.filter(item => /nish_ai_files_cloudphone/i.test(item.sql))) {
      assert.ok(/where user_id=\$1/i.test(entry.sql), "file reads and deletes bind the authenticated owner in SQL");
      assert.equal(entry.params[0], OWNER_A);
    }

    queryLog.length = 0;
    const saved = await saveAIFile(OWNER_A, {
      id: fileId, filename: "private.txt", extension: ".txt", mediaType: "text/plain", bytes: safeBytes("secret"),
      sha256: "a".repeat(64), extractionMode: "direct-text", extractionStatus: "ready", extractedText: "secret", storageBytes: 12,
    }, env);
    assert.equal(saved.id, fileId);
    assert.ok(queryLog.some(entry => /pg_advisory_xact_lock/.test(entry.sql) && entry.params[0] === `nish-ai-files:${OWNER_A}`));
    const insert = queryLog.find(entry => /insert into nish_ai_files_cloudphone/i.test(entry.sql));
    assert.equal(insert.params[1], OWNER_A, "the file owner comes from the authenticated server-side identity");

    overQuota = true;
    queryLog.length = 0;
    await assert.rejects(() => saveAIFile(OWNER_A, {
      id: fileId, filename: "next.txt", extension: ".txt", mediaType: "text/plain", bytes: safeBytes("next"),
      sha256: "b".repeat(64), extractionMode: "direct-text", extractionStatus: "ready", extractedText: "next", storageBytes: 8,
    }, env), /Private file storage is full/);
    assert.ok(queryLog.some(entry => entry.sql === "ROLLBACK"));
    assert.ok(!queryLog.some(entry => /insert into nish_ai_files_cloudphone/i.test(entry.sql)));
  } finally {
    Pool.prototype.query = originalQuery;
    Pool.prototype.connect = originalConnect;
  }
});

test("private file and memory APIs reject mixed-scheme origins before authentication or schema setup", async () => {
  const calls = { fileAuth: 0, fileSchema: 0, memoryAuth: 0, memorySchema: 0 };
  const fileHandlers = createAIFileHandlers({
    getUserImpl: async request => { calls.fileAuth++; return request.headers.get("x-test-user") ? { id: request.headers.get("x-test-user") } : null; },
    ensureSchemaImpl: async () => { calls.fileSchema++; },
    repository: { list: async () => ({ files: [], fileCount: 0, storageBytes: 0 }) },
  });
  const memoryHandlers = createAIMemoryHandlers({
    getUserImpl: async request => { calls.memoryAuth++; return request.headers.get("x-test-user") ? { id: request.headers.get("x-test-user") } : null; },
    ensureSchemaImpl: async () => { calls.memorySchema++; },
    repository: { list: async () => [] },
  });
  const mismatchedOrigin = url => new Request(url, { headers: { origin: "https://nish.test" } });

  assert.equal((await fileHandlers.list(mismatchedOrigin("http://nish.test/api/files"), {})).status, 403);
  assert.equal((await memoryHandlers.list(mismatchedOrigin("http://nish.test/api/ai-memory"), {})).status, 403);
  assert.deepEqual(calls, { fileAuth: 0, fileSchema: 0, memoryAuth: 0, memorySchema: 0 });

  assert.equal((await fileHandlers.list(makeRequest("/api/files", { owner: "" }), {})).status, 401);
  assert.equal((await memoryHandlers.list(makeRequest("/api/ai-memory", { owner: "" }), {})).status, 401);
  assert.deepEqual(calls, { fileAuth: 1, fileSchema: 0, memoryAuth: 1, memorySchema: 0 });
});

test("private file uploads reject unsupported, empty, cross-origin, and oversized inputs safely", async () => {
  const { handlers } = createFileHandlers();
  const unsupported = await uploadFile(handlers, "program.exe", "MZ");
  assert.equal(unsupported.status, 415);
  assert.equal((await unsupported.json()).code, "AI_FILE_TYPE_UNSUPPORTED");

  const hiddenEnvironmentFile = await uploadFile(handlers, ".env", "NAME=value");
  assert.equal(hiddenEnvironmentFile.status, 201);
  assert.equal((await hiddenEnvironmentFile.json()).file.filename, ".env");

  const empty = await uploadFile(handlers, "empty.txt", new Uint8Array());
  assert.equal(empty.status, 400);

  const blocked = await uploadFile(handlers, "blocked.txt", "no", OWNER_A, { origin: "https://attacker.test" });
  assert.equal(blocked.status, 403);

  const large = await uploadFile(handlers, "large.txt", new Uint8Array(5 * 1024 * 1024 + 1));
  assert.equal(large.status, 413);
  assert.equal((await large.json()).code, "AI_FILE_TOO_LARGE");
});

test("database quota failures return a bounded error without deleting existing files", async () => {
  const repository = createMemoryFileRepository({ maxFiles: 1 });
  const { handlers } = createFileHandlers({ repository });
  assert.equal((await uploadFile(handlers, "first.txt", "one")).status, 201);
  const rejected = await uploadFile(handlers, "second.txt", "two");
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json()).code, "AI_FILE_COUNT_QUOTA_EXCEEDED");
  const listed = await handlers.list(makeRequest("/api/files"), {});
  assert.equal((await listed.json()).files.length, 1);
});

test("account memory is session-scoped, secret-filtered, bounded, and clearable", async () => {
  const repository = createMemoryNoteRepository({ maximum: 1 });
  const { handlers } = createMemoryHandlers({ repository });
  assert.equal((await handlers.list(makeRequest("/api/ai-memory", { owner: "" }), {})).status, 401);
  assert.equal((await handlers.add(makeRequest("/api/ai-memory", { method: "POST", owner: OWNER_A, body: JSON.stringify({ note: "My API key is secret" }), headers: { "content-type": "application/json" } }), {})).status, 400);

  const first = await handlers.add(makeRequest("/api/ai-memory", { method: "POST", owner: OWNER_A, body: JSON.stringify({ note: "Call me Nisha" }), headers: { "content-type": "application/json" } }), {});
  assert.equal(first.status, 200);
  assert.equal((await first.json()).added, true);
  const duplicate = await handlers.add(makeRequest("/api/ai-memory", { method: "POST", owner: OWNER_A, body: JSON.stringify({ note: "Call me Nisha" }), headers: { "content-type": "application/json" } }), {});
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).added, false);

  const quota = await handlers.add(makeRequest("/api/ai-memory", { method: "POST", owner: OWNER_A, body: JSON.stringify({ note: "Use concise answers" }), headers: { "content-type": "application/json" } }), {});
  assert.equal(quota.status, 409);
  assert.equal((await quota.json()).code, "AI_MEMORY_QUOTA_EXCEEDED");
  const otherUser = await handlers.list(makeRequest("/api/ai-memory", { owner: OWNER_B }), {});
  assert.deepEqual((await otherUser.json()).notes, []);

  const cleared = await handlers.clear(makeRequest("/api/ai-memory", { method: "DELETE" }), {});
  assert.equal(cleared.status, 200);
  assert.deepEqual(repository.notes.get(OWNER_A), undefined);
});
