import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { applyDocumentSeo } from "../cloudflare-pages/src/shared/document-seo.js";
import { FILE_SHARE_PUBLIC_META } from "../cloudflare-pages/src/shared/file-share-seo.js";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("File Share UI exposes configured storage destinations, signed-in upload flow, and share controls", async () => {
  const [page, routes, middleware, api, nextConfig, service, shareSeo, downloadHelper, uploadHelper, downloadWindow] = await Promise.all([
    read("../cloudflare-pages/src/shared/FileSharePage.jsx"),
    read("../cloudflare-pages/src/main.jsx"),
    read("../functions/_middleware.js"),
    read("../app/api/[[...path]]/route.js"),
    read("../next.config.mjs"),
    read("../functions/_lib/file-share.js"),
    read("../cloudflare-pages/src/shared/file-share-seo.js"),
    read("../cloudflare-pages/src/shared/file-share-download.js"),
    read("../cloudflare-pages/src/shared/file-share-upload.js"),
    read("../cloudflare-pages/src/shared/file-share-download-window.js"),
  ]);
  assert.match(page, /servers\.map\(\(server, index\)/);
  assert.match(page, /server\.label \|\| `Server \$\{index \+ 1\}`/);
  assert.match(page, /\{server\.label\}/);
  assert.match(page, /providerKey: server\.key/);
  assert.match(page, /uploadFileShareChunk/);
  assert.match(page, /FILE_SHARE_API_KEYS/);
  assert.match(page, /multiple onChange/);
  assert.match(page, /45 MiB per file/);
  assert.match(page, /Create 30-day link/);
  assert.match(page, /Revoke/);
  assert.match(page, /Delete file/);
  assert.match(page, /download\?inline=1/);
  assert.match(page, />Open file</);
  assert.match(page, /"Download"/);
  assert.match(page, /"Download file"/);
  assert.match(page, /downloadAndSaveFile/);
  assert.match(page, /expectedSize: file\.size/);
  assert.match(page, /expectedSize: share\.size/);
  assert.match(page, /startFileShareDownloadFrame\("owner", file\.id/);
  assert.match(page, /startFileShareDownloadFrame\("share", shareId/);
  assert.match(page, /FILE_SHARE_DOWNLOAD_FRAME_MESSAGE_TYPE/);
  assert.doesNotMatch(page, /openFileShareDownloadWindow\(/);
  assert.match(page, /window\.close\(\)/);
  assert.match(page, /Cloudflare File Share link/);
  assert.match(downloadWindow, /\/nish1\/file-share\/download/);
  assert.doesNotMatch(downloadWindow, /https?:\/\/|gofile\.io|buzzheavier/i);
  assert.match(middleware, /proxyFileShareSingleDownloadChunk/);
  assert.ok(page.includes('finally {\n      setDownloadBusyId("");'));
  assert.ok(page.includes('finally {\n      setDownloading(false);'));
  assert.match(page, /Preparing your download/);
  assert.match(downloadHelper, /credentials: "same-origin"/);
  assert.match(downloadHelper, /startsWith\("\/api\/file-share\/"\)/);
  assert.match(uploadHelper, /credentials: "same-origin"/);
  assert.match(uploadHelper, /FILE_SHARE_CHUNK_IN_PROGRESS/);
  assert.doesNotMatch(page, /href=\{`\$\{API\}\/shares\/[^`]+\/download`\}/);
  assert.match(service, /getOwnerFile\(fileId, String\(user\.id\), env\)/);
  assert.match(service, /path\[0\] === "files" && path\[2\] === "download" && method === "GET"/);
  assert.match(middleware, /FILE_SHARE_INLINE_DOWNLOAD_CSP/);
  assert.match(nextConfig, /source: "\/api\/file-share\/files\/:fileId\/download"/);
  assert.match(nextConfig, /sandbox; default-src 'none'/);
  assert.match(page, /Password protected|optional-password/);
  assert.match(page, /Secure storage with Nish/);
  assert.match(page, /Your files are stored securely through Nish File Share/);
  assert.match(page, /aggregate active-session and visit counts in the Live Telemetry dashboard/);
  assert.doesNotMatch(page, /\bAiven\b|BuzzHeavier|GoFile\.io|BUZZHEAVIER_ACCOUNT_ID|GOFILE_TOKEN/);
  assert.doesNotMatch(shareSeo, /\bAiven\b/);
  assert.ok(routes.includes("ownerFileShareDownloadMatch = path.match("));
  assert.ok(routes.includes("sharedFileDownloadMatch = path.match("));
  assert.ok(routes.includes('downloadType="owner"'));
  assert.ok(routes.includes('downloadType="share"'));
  assert.ok(routes.includes("fileShareMatch = path.match("));
  assert.ok(routes.includes("[A-Za-z0-9_-]{24}"));
  assert.ok(routes.includes("/nish1"));
  assert.match(api, /dispatchFileShareRequest\(request, env, parts\.slice\(1\), method\)/);
  assert.match(middleware, /File Share provider credentials and provider traffic are Vercel-only/);
});

test("public shared-file metadata satisfies the SEO effect without crashing", () => {
  assert.ok(Array.isArray(FILE_SHARE_PUBLIC_META.keywords));
  const appended = [];
  const documentStub = {
    title: "Original title",
    head: {
      querySelector: () => null,
      append: element => appended.push(element),
    },
    createElement: tagName => ({
      tagName,
      attributes: {},
      setAttribute(name, value) { this.attributes[name] = value; },
      remove() { this.removed = true; },
    }),
  };
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  try {
    Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: documentStub });
    const restore = applyDocumentSeo(FILE_SHARE_PUBLIC_META);
    assert.equal(documentStub.title, FILE_SHARE_PUBLIC_META.title);
    const keywords = appended.find(element => element.attributes?.name === "keywords");
    assert.equal(keywords?.content, FILE_SHARE_PUBLIC_META.keywords.join(", "));
    restore();
    assert.equal(documentStub.title, "Original title");
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else delete globalThis.document;
  }
});

test("File Share upload uses 3 MiB raw chunks and provider secrets stay server-side", async () => {
  const [page, service, limits, db, uploadHelper] = await Promise.all([
    read("../cloudflare-pages/src/shared/FileSharePage.jsx"),
    read("../functions/_lib/file-share.js"),
    read("../functions/_lib/file-limits.js"),
    read("../functions/_lib/file-share-db.js"),
    read("../cloudflare-pages/src/shared/file-share-upload.js"),
  ]);
  assert.match(uploadHelper, /method: "PUT"[\s\S]*?application\/octet-stream/);
  assert.match(limits, /FILE_SHARE_UPLOAD_CHUNK_BYTES = 3 \* MIB/);
  assert.match(limits, /FILE_SHARE_MAX_FILE_BYTES = 45 \* MIB/);
  assert.match(service, /FILE_SHARE_API_KEYS/);
  assert.match(service, /https:\/\/upload\.gofile\.io/);
  assert.match(service, /Authorization|authorization/);
  assert.match(service, /encryptFileShareProviderUrl/);
  assert.doesNotMatch(db, /\bBYTEA\b|\bfile_bytes\b|\bcontent_bytes\b/i);
});
