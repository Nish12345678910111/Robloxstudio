import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, unzipSync, zipSync } from "fflate";
import { EXPANDED_NISH_DEVTOOL_BY_SLUG } from "../cloudflare-pages/src/shared/nish-devtools-expanded-catalog.js";
import { csvParse, resolveCsvDelimiter } from "../cloudflare-pages/src/shared/nish-devtools-expanded-utils.js";
import { calculateReplacementPreview, REPLACEMENT_TOOL_SLUGS, runReplacementTool } from "../cloudflare-pages/src/shared/nish-devtools-replacement-processor.js";

const optionsFor = slug => Object.fromEntries((EXPANDED_NISH_DEVTOOL_BY_SLUG.get(slug)?.controls || []).map(control => [control.key, control.initial]));
const zipEntries = async result => unzipSync(new Uint8Array(await result.blob.arrayBuffer()));

test("replacement workspace registers the complete row-D tool set", () => {
  assert.equal(REPLACEMENT_TOOL_SLUGS.size, 100);
  for (const slug of REPLACEMENT_TOOL_SLUGS) {
    const tool = EXPANDED_NISH_DEVTOOL_BY_SLUG.get(slug);
    assert.ok(tool, `${slug} must remain discoverable in the expanded directory`);
    assert.ok(tool.controls.length > 0, `${slug} must have visible controls`);
  }
});

test("calculator previews handle time zones, Indian grade bands, and unique statistics", () => {
  const meeting = calculateReplacementPreview("time-zone-meeting-planner", {
    meetingDate: "2026-03-08", meetingTime: "09:00", fromZone: "America/New_York",
    durationMinutes: 60, zoneA: "UTC", zoneB: "Asia/Kolkata",
  });
  assert.equal(meeting.utc, "2026-03-08T13:00:00.000Z");
  assert.match(meeting.enteredTime, /America\/New_York/);
  assert.match(meeting.comparisonA, /UTC/);
  assert.match(meeting.comparisonAEnd, /UTC/);

  const grade = calculateReplacementPreview("grade-marks-percentage-calc", {
    marks: "Math,92,100\nScience,90,100", gradeScale: "Indian marks band",
  });
  assert.equal(grade.grade, "A1");
  const statistics = calculateReplacementPreview("statistics-mean-median-mode", { values: "1, 2, 3, 4" });
  assert.deepEqual(statistics.modes, []);
  assert.equal(statistics.median, 2.5);
});

test("read-only CSV/JSON SQL supports multiline WHERE, LIKE, sorting, delimiters, and zero limit", async () => {
  const data = "name,score\nAda,95\nAlan,91\nLin,88\nSam,72";
  const result = await runReplacementTool("sql-in-browser-csv-query", "", [], {
    data, query: "SELECT name, score\nFROM data WHERE score >= 88\nORDER BY score DESC LIMIT 2", delimiter: "Comma",
  });
  assert.deepEqual(result.rows, [{ name: "Ada", score: "95" }, { name: "Alan", score: "91" }]);

  const like = await runReplacementTool("sql-in-browser-csv-query", "", [], { data, query: "SELECT name FROM data WHERE name LIKE 'A%'" });
  assert.deepEqual(like.rows, [{ name: "Ada" }, { name: "Alan" }]);
  const noRows = await runReplacementTool("sql-in-browser-csv-query", "", [], { data, query: "SELECT * FROM data LIMIT 0" });
  assert.deepEqual(noRows.rows, []);
  await assert.rejects(runReplacementTool("sql-in-browser-csv-query", "", [], { data, query: "DELETE FROM data" }), /read-only query/i);

  const jsonFile = new File(['[{"name":"Mira","score":99}]'], "records.json", { type: "application/json" });
  const fileResult = await runReplacementTool("sql-in-browser-csv-query", "", [jsonFile], {
    data: "stale,content", query: "SELECT name FROM data WHERE score > 90",
  });
  assert.deepEqual(fileResult.rows, [{ name: "Mira" }]);

  const pipe = await runReplacementTool("sql-in-browser-csv-query", "", [], {
    data: "name|score\nNoah|95\nZoya|85", delimiter: "Pipe", query: "SELECT name FROM data WHERE score >= 90",
  });
  assert.deepEqual(pipe.rows, [{ name: "Noah" }]);
});

test("CSV editor exports the selected delimiter and formula-safe cells without rewriting preview data", async () => {
  const source = "name\tscore\nAda\t95\n=1+1\t2";
  const output = await runReplacementTool("csv-viewer-editor-online", source, [], {
    ...optionsFor("csv-viewer-editor-online"), delimiter: "Tab", headerRow: true, protectFormula: true,
  });
  assert.equal(output.text, "name\tscore\r\nAda\t95\r\n'=1+1\t2");
  assert.equal(output.rows[1].name, "=1+1");

  const noHeader = await runReplacementTool("csv-viewer-editor-online", "Ada|95\nLin|88", [], {
    ...optionsFor("csv-viewer-editor-online"), delimiter: "Pipe", headerRow: false, protectFormula: false,
  });
  assert.equal(noHeader.text, "Ada|95\r\nLin|88");
  assert.deepEqual(noHeader.headers, ["Column 1", "Column 2"]);

  const autoDetected = await runReplacementTool("csv-viewer-editor-online", "name|score\nLin|88", [], {
    ...optionsFor("csv-viewer-editor-online"), delimiter: "Auto detect", headerRow: true, protectFormula: true,
  });
  assert.equal(resolveCsvDelimiter("name|score\nLin|88", "Auto detect"), "|");
  assert.equal(resolveCsvDelimiter('"Name, Last"|score\n"Doe, Jane"|88', "Auto detect"), "|");
  assert.deepEqual(csvParse("name|score\nLin|88", resolveCsvDelimiter("name|score\nLin|88", "Auto detect")), [["name", "score"], ["Lin", "88"]]);
  assert.equal(autoDetected.text, "name|score\r\nLin|88");

  const quotedDelimiter = await runReplacementTool("csv-viewer-editor-online", 'name|note\n"Ada|Senior"|friend', [], {
    ...optionsFor("csv-viewer-editor-online"), delimiter: "Pipe", headerRow: true, protectFormula: false,
  });
  assert.equal(quotedDelimiter.text, 'name|note\r\n"Ada|Senior"|friend');
});

test("SVG optimizer removes active and remote content while preserving internal references", async () => {
  const hostile = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><style>@import url(https://evil.test/a.css);</style><script>alert(1)</script><foreignObject><img src="https://evil.test/x"/></foreignObject><image href="https://evil.test/x"/><image href="#safe"/><rect style="fill:url(https://evil.test/x)"/></svg>`;
  const result = await runReplacementTool("svg-optimizer-png-converter", hostile, [], { mode: "Optimize SVG" });
  const safe = await result.blob.text();
  assert.match(safe, /^<svg/);
  assert.doesNotMatch(safe, /<script|foreignObject|onload|https:\/\/evil\.test|@import/);
  assert.match(safe, /href="#safe"/);
});

test("ZIP processing normalizes traversal, caps decompression, and creates local archives", async () => {
  const source = new File(["private text"], "report.txt", { type: "text/plain" });
  Object.defineProperty(source, "webkitRelativePath", { configurable: true, value: "../../outside/report.txt" });
  const created = await runReplacementTool("zip-file-extractor-creator", "", [source], {
    action: "Create ZIP from selected files", includeFolders: true,
  });
  const createdEntries = await zipEntries(created);
  assert.deepEqual(Object.keys(createdEntries), ["outside/report.txt"]);
  assert.equal(new TextDecoder().decode(createdEntries["outside/report.txt"]), "private text");

  const maliciousArchive = new File([zipSync({ "../../etc/passwd": strToU8("not a real password file") })], "input.zip", { type: "application/zip" });
  const inspected = await runReplacementTool("zip-file-extractor-creator", "", [maliciousArchive], { action: "Inspect or extract ZIP" });
  assert.equal(inspected.entries[0].name, "etc/passwd");
  assert.deepEqual(Object.keys(await zipEntries(inspected)), ["etc/passwd"]);

  const oversized = zipSync({ "large.txt": [new Uint8Array(20_000_001), { level: 0 }] });
  const oversizedArchive = new File([oversized], "oversized.zip", { type: "application/zip" });
  await assert.rejects(runReplacementTool("zip-file-extractor-creator", "", [oversizedArchive], { action: "Inspect or extract ZIP" }), /20 MB per-entry limit/);
});

test("crawler file generator keeps sitemap URLs on the configured origin", async () => {
  const result = await runReplacementTool("robots-txt-sitemap-generator", "", [], {
    origin: "https://example.test/base", paths: "/\n/about\n/about#section", allowAi: false, includeSitemap: true,
  });
  const entries = await zipEntries(result);
  const sitemap = new TextDecoder().decode(entries["sitemap.xml"]);
  const robots = new TextDecoder().decode(entries["robots.txt"]);
  assert.equal((sitemap.match(/<loc>/g) || []).length, 2);
  assert.match(sitemap, /https:\/\/example\.test\//);
  assert.match(sitemap, /https:\/\/example\.test\/about/);
  assert.doesNotMatch(sitemap, /#section/);
  assert.match(robots, /Sitemap: https:\/\/example\.test\/sitemap\.xml/);
  assert.doesNotMatch(robots, /GPTBot|ClaudeBot/);
  await assert.rejects(runReplacementTool("robots-txt-sitemap-generator", "", [], {
    origin: "https://example.test", paths: "//evil.test/steal",
  }), /configured website origin/i);
  await assert.rejects(runReplacementTool("robots-txt-sitemap-generator", "", [], {
    origin: "javascript:alert(1)", paths: "/",
  }), /HTTP or HTTPS/i);
});

test("QR generator can create an SVG artifact without relying on a network service", async () => {
  const output = await runReplacementTool("qr-code-generator-logo", "", [], {
    ...optionsFor("qr-code-generator-logo"), qrText: "https://example.test/path?q=browser", format: "SVG", size: 256,
  });
  assert.equal(output.filename, "qr-code.svg");
  assert.equal(output.mediaType, "image/svg+xml");
  assert.match(await output.blob.text(), /<svg/);
});
