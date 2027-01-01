import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("File Share UI exposes configured storage destinations, signed-in upload flow, and share controls", async () => {
  const [page, routes, middleware, api] = await Promise.all([
    read("../cloudflare-pages/src/shared/FileSharePage.jsx"),
    read("../cloudflare-pages/src/main.jsx"),
    read("../functions/_middleware.js"),
    read("../app/api/[[...path]]/route.js"),
  ]);
  assert.match(page, /servers\.map\(\(server, index\)/);
  assert.match(page, /Server \{index \+ 1\}/);
  assert.match(page, /\{server\.label\}/);
  assert.match(page, /providerKey: server\.key/);
  assert.match(page, /FILE_SHARE_API_KEYS/);
  assert.match(page, /multiple onChange/);
  assert.match(page, /45 MiB per file/);
  assert.match(page, /Create 30-day link/);
  assert.match(page, /Revoke/);
  assert.match(page, /Delete file/);
  assert.match(page, /Password protected|optional-password/);
  assert.match(page, /Metadata only in Aiven/);
  assert.match(page, /aggregate active-session and visit counts in the Live Telemetry dashboard/);
  assert.doesNotMatch(page, /BUZZHEAVIER_ACCOUNT_ID|GOFILE_TOKEN/);
  assert.ok(routes.includes("fileShareMatch = path.match("));
  assert.ok(routes.includes("[A-Za-z0-9_-]{24}"));
  assert.ok(routes.includes("/nish1"));
  assert.match(api, /dispatchFileShareRequest\(request, env, parts\.slice\(1\), method\)/);
  assert.match(middleware, /File Share provider credentials and provider traffic are Vercel-only/);
});

test("File Share upload uses 3 MiB raw chunks and provider secrets stay server-side", async () => {
  const [page, service, limits, db] = await Promise.all([
    read("../cloudflare-pages/src/shared/FileSharePage.jsx"),
    read("../functions/_lib/file-share.js"),
    read("../functions/_lib/file-limits.js"),
    read("../functions/_lib/file-share-db.js"),
  ]);
  assert.match(page, /method: "PUT"[\s\S]*?application\/octet-stream/);
  assert.match(limits, /FILE_SHARE_UPLOAD_CHUNK_BYTES = 3 \* MIB/);
  assert.match(limits, /FILE_SHARE_MAX_FILE_BYTES = 45 \* MIB/);
  assert.match(service, /FILE_SHARE_API_KEYS/);
  assert.match(service, /https:\/\/upload\.gofile\.io/);
  assert.match(service, /Authorization|authorization/);
  assert.match(service, /encryptFileShareProviderUrl/);
  assert.doesNotMatch(db, /\bBYTEA\b|\bfile_bytes\b|\bcontent_bytes\b/i);
});
