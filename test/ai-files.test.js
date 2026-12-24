import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { gzipSync } from "node:zlib";
import { zipSync } from "fflate";
import { AI_FILE_MAX_EXTRACTED_BYTES, aiFileCapability, aiFileContextText, extractAIFileText, normalizeAIFileExtension } from "../functions/_lib/ai-file-extract.js";
import { createAIFileExtractionHandler } from "../functions/api/file-extract.js";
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

function makeRequest(path, { method = "GET", owner = OWNER_A, body, headers = {} } = {}) {
  const requestHeaders = new Headers(headers);
  if (owner) requestHeaders.set("x-test-user", owner);
  if (method !== "GET" && !requestHeaders.has("origin")) requestHeaders.set("origin", ORIGIN);
  return new Request(`${ORIGIN}${path}`, { method, headers: requestHeaders, ...(body ? { body } : {}) });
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

test("shared extraction recognizes documented extensions and reports bounded capability", () => {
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

test("numbered-database extraction can opt into 16 MiB while the default attachment cap stays bounded", async () => {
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

test("account file extraction consumes a durable hourly quota before reading or parsing upload bytes", async () => {
  let ensureCalls = 0;
  let limitCalls = 0;
  let extractCalls = 0;
  let limitEntries;
  let limitNow;
  const handler = createAIFileExtractionHandler({
    getUserImpl: async () => ({ id: OWNER_A }),
    dbConfiguredImpl: () => true,
    ensureSchemaImpl: async () => { ensureCalls++; },
    consumeRateLimitImpl: async (entries, _env, now) => {
      limitCalls++;
      limitEntries = entries;
      limitNow = now;
      return { limited: true, retryAfterSeconds: 120 };
    },
    extractImpl: async () => { extractCalls++; return { status: "ready", text: "should not run" }; },
    now: () => 1_234_567,
  });
  const form = new FormData();
  form.set("file", new File(["secret bytes"], "notes.txt", { type: "text/plain" }));
  const response = await handler(makeRequest("/api/file-extract", { method: "POST", body: form }), {
    DATABASE_URL: "postgres://file-extract-rate-test.invalid/db",
  });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "120");
  assert.equal(ensureCalls, 1);
  assert.equal(limitCalls, 1);
  assert.equal(limitNow, 1_234_567);
  assert.deepEqual(limitEntries, [{ key: JSON.stringify(["nish-file-extract", "account", OWNER_A]), limit: 30, windowMs: 60 * 60_000 }]);
  assert.equal(extractCalls, 0, "throttled uploads never reach the CPU-heavy extractor");
});

test("persistent account memory rejects mixed-scheme origins before authentication or schema setup", async () => {
  const calls = { memoryAuth: 0, memorySchema: 0 };
  const memoryHandlers = createAIMemoryHandlers({
    getUserImpl: async request => { calls.memoryAuth++; return request.headers.get("x-test-user") ? { id: request.headers.get("x-test-user") } : null; },
    ensureSchemaImpl: async () => { calls.memorySchema++; },
    repository: { list: async () => [] },
  });
  const mismatchedOrigin = url => new Request(url, { headers: { origin: "https://nish.test" } });

  assert.equal((await memoryHandlers.list(mismatchedOrigin("http://nish.test/api/ai-memory"), {})).status, 403);
  assert.deepEqual(calls, { memoryAuth: 0, memorySchema: 0 });

  assert.equal((await memoryHandlers.list(makeRequest("/api/ai-memory", { owner: "" }), {})).status, 401);
  assert.deepEqual(calls, { memoryAuth: 1, memorySchema: 0 });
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
