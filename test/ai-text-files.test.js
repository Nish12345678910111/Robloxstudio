import test from "node:test";
import assert from "node:assert/strict";
import {
  SAFE_TEXT_FILE_MEDIA_TYPES,
  TEXT_FILE_EXTENSION_MEDIA_TYPES,
  isSafeTextFileName,
  safeTextFileExtension,
  safeTextFileMediaType,
} from "../functions/_lib/ai-text-files.js";

test("safe text-file handling infers code and configuration types while preserving unknown safe extensions", () => {
  for (const [filename, extension, mediaType] of [
    ["game.luau", "luau", "text/plain"],
    ["settings.ini", "ini", "text/plain"],
    ["secrets.env.example", "example", "text/plain"],
    ["data.jsonc", "jsonc", "text/plain"],
    ["component.tsx", "tsx", "text/tsx"],
    ["script.py", "py", "text/x-python"],
    ["query.sql", "sql", "application/sql"],
    ["Makefile", "", "text/plain"],
    ["project.custom-format", "custom-format", "text/plain"],
  ]) {
    assert.equal(safeTextFileExtension(filename), extension, filename);
    assert.equal(safeTextFileMediaType(filename), mediaType, filename);
    assert.equal(isSafeTextFileName(filename), true, filename);
  }
  assert.equal(safeTextFileMediaType("app.custom", "text/x-typescript"), "text/x-typescript");
  assert.ok(SAFE_TEXT_FILE_MEDIA_TYPES.includes("text/x-typescript"));
  assert.equal(TEXT_FILE_EXTENSION_MEDIA_TYPES.tsx, "text/tsx");
});

test("unsafe executable, archive, image, and document extensions cannot be disguised as text", () => {
  for (const filename of ["run.exe", "archive.zip", "source.svg", "scan.pdf", "report.docx", "macro.docm", "sheet.xlsm", "slides.pptm", "book.epub", "image.avif", ".exe", ".zip", ".pdf"]) {
    assert.throws(() => safeTextFileExtension(filename), /binary, executable, or format-specific file/, filename);
    assert.equal(isSafeTextFileName(filename), false, filename);
  }
  assert.throws(() => safeTextFileMediaType("script.js", "application/pdf"), /safe UTF-8 text/);
  assert.throws(() => safeTextFileMediaType("settings.ini", "text/x-python"), /does not match/);
  assert.throws(() => safeTextFileExtension("bad name."), /safe text filename/);
  assert.throws(() => safeTextFileExtension("bad\u0000name.cfg"), /safe text filename/);
});
