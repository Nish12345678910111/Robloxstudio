import test from "node:test";
import assert from "node:assert/strict";
import { EXPANDED_NISH_DEVTOOL_BY_SLUG } from "../cloudflare-pages/src/shared/nish-devtools-expanded-catalog.js";
import { runExpandedNishDevTool } from "../cloudflare-pages/src/shared/nish-devtools-expanded-processor.js";
import { getEquationPlotPreview } from "../cloudflare-pages/src/shared/nish-devtools-expanded-design.js";

const initialOptions = slug => Object.fromEntries((EXPANDED_NISH_DEVTOOL_BY_SLUG.get(slug)?.controls || []).map(control => [control.key, control.initial]));

test("expanded CSS design workspaces dispatch to callable CSS generators", async () => {
  const cases = [
    ["css-grid-playground", "grid-layout.css", /grid-template-columns: repeat\(3/],
    ["flexbox-playground", "flex-layout.css", /display: flex/],
    ["css-clamp-calculator", "fluid-clamp.css", /clamp\(16px/],
    ["css-shadow-builder", "box-shadow.css", /box-shadow: 0px 8px 18px/],
    ["border-radius-builder", "border-radius.css", /border-radius: 24% 24% 24% 24%/],
    ["css-animation-generator", "animation.css", /@keyframes nish-motion/],
    ["media-query-builder", "media-query.css", /@media \(min-width: 768px\)/],
  ];

  for (const [slug, filename, outputPattern] of cases) {
    const tool = EXPANDED_NISH_DEVTOOL_BY_SLUG.get(slug);
    assert.ok(tool, `${slug} is in the expanded catalog`);
    const output = await runExpandedNishDevTool(slug, "", [], initialOptions(slug));
    assert.equal(output.filename, filename, `${slug} should return its generated stylesheet`);
    assert.match(output.text, outputPattern, `${slug} should return usable CSS instead of a placeholder`);
    assert.equal(output.mediaType, "text/css;charset=utf-8");
  }
});

test("HMAC routes validate empty keys before invoking Web Crypto", async () => {
  await assert.rejects(runExpandedNishDevTool("hmac-generator", "message", [], {}), /Enter a non-empty secret key/);
  await assert.rejects(runExpandedNishDevTool("web-crypto-hash-hmac", "message", [], { algorithm: "HMAC-SHA-256" }), /Enter a non-empty HMAC key/);
  const result = await runExpandedNishDevTool("hmac-generator", "message", [], { algorithm: "SHA-256", key: "test-secret" });
  assert.equal(JSON.parse(result.text).algorithm, "HMAC-SHA-256");
  assert.match(JSON.parse(result.text).hex, /^[0-9a-f]{64}$/);
});

test("design processor exports real grid-area CSS and plots bounded equation samples", async () => {
  const basic = await runExpandedNishDevTool("css-grid-template-area-draw", "", [], { columns: 4, rows: 3, gap: 12 });
  assert.equal(basic.filename, "grid-areas.css");
  assert.match(basic.text, /grid-template-areas:/);
  assert.match(basic.text, /"area1 area1 area1 area1"/);
  assert.match(basic.svg, /<svg/);

  const custom = await runExpandedNishDevTool("css-grid-template-area-draw", "", [], { columns: 2, rows: 2, gap: 8, areas: "header header\nsidebar content" });
  assert.match(custom.text, /"header header"/);
  assert.match(custom.text, /"sidebar content"/);
  assert.match(custom.text, /gap: 8px/);

  const plots = getEquationPlotPreview(["sin(x)", "x / 2"], { xMin: -4, xMax: 4, yMin: -2, yMax: 2 });
  assert.equal(plots.length, 2);
  assert.ok(plots.every(plot => plot.points.length > 0 && plot.points.every(point => point.x >= -4 && point.x <= 4 && point.y >= -2 && point.y <= 2)));
  assert.throws(() => getEquationPlotPreview(["window.alert(1)"], { xMin: -1, xMax: 1 }), /supported functions only/);
});

test("browser storage inspector enumerates and changes only explicitly selected local keys", async () => {
  const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map([["settings", "{\"theme\":\"dark\"}"], ["token", "sample"]]);
  const fakeStorage = {
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    getItem(key) { return values.get(String(key)) ?? null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); },
    clear() { values.clear(); },
  };

  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: fakeStorage });
  try {
    const inspected = await runExpandedNishDevTool("localstorage-indexeddb-inspector", "", [], { storageType: "localStorage", action: "Inspect", prettyJson: true });
    let report = JSON.parse(inspected.text);
    assert.equal(report.keyCount, 2);
    assert.equal(report.entries.find(entry => entry.key === "settings").value, '{\n  "theme": "dark"\n}');
    assert.ok(report.bytesApprox > 0);

    const saved = await runExpandedNishDevTool("localstorage-indexeddb-inspector", "", [], { storageType: "localStorage", action: "Set value", key: "theme", value: "light" });
    report = JSON.parse(saved.text);
    assert.equal(fakeStorage.getItem("theme"), "light");
    assert.equal(report.entries.find(entry => entry.key === "theme").value, "light");

    const removed = await runExpandedNishDevTool("localstorage-indexeddb-inspector", "", [], { storageType: "localStorage", action: "Remove key", key: "token" });
    report = JSON.parse(removed.text);
    assert.equal(fakeStorage.getItem("token"), null);
    assert.equal(report.keyCount, 2);

    const cleared = await runExpandedNishDevTool("localstorage-indexeddb-inspector", "", [], { storageType: "localStorage", action: "Clear all" });
    report = JSON.parse(cleared.text);
    assert.equal(report.keyCount, 0);
    assert.equal(fakeStorage.length, 0);

    const indexedDbReport = await runExpandedNishDevTool("localstorage-indexeddb-inspector", "", [], { storageType: "IndexedDB", action: "Inspect" });
    assert.equal(JSON.parse(indexedDbReport.text).storageType, "IndexedDB");
    await assert.rejects(runExpandedNishDevTool("localstorage-indexeddb-inspector", "", [], { storageType: "IndexedDB", action: "Clear all" }), /read-only/);

    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: undefined });
    await assert.rejects(runExpandedNishDevTool("localstorage-indexeddb-inspector", "", [], { storageType: "localStorage", action: "Inspect" }), /unavailable in this context/);
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("storage access denied"); } });
    await assert.rejects(runExpandedNishDevTool("localstorage-indexeddb-inspector", "", [], { storageType: "localStorage", action: "Inspect" }), /unavailable or access is blocked/);
  } finally {
    if (previousDescriptor) Object.defineProperty(globalThis, "localStorage", previousDescriptor);
    else delete globalThis.localStorage;
  }
});
