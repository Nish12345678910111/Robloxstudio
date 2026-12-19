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

test("HMAC generator validates empty keys before invoking Web Crypto", async () => {
  await assert.rejects(runExpandedNishDevTool("hmac-generator", "message", [], {}), /Enter a non-empty secret key/);
  const result = await runExpandedNishDevTool("hmac-generator", "message", [], { algorithm: "SHA-256", key: "test-secret" });
  assert.equal(JSON.parse(result.text).algorithm, "HMAC-SHA-256");
  assert.match(JSON.parse(result.text).hex, /^[0-9a-f]{64}$/);
});

test("replacement layout tool exports grid/flex CSS and plots remain bounded", async () => {
  const grid = await runExpandedNishDevTool("css-flexbox-grid-generator", "", [], { layout: "CSS Grid", columns: 4, rows: 3, gap: 12, justify: "center", align: "center" });
  assert.equal(grid.filename, "layout.css");
  assert.match(grid.text, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(grid.text, /grid-template-rows: repeat\(3, minmax\(60px, auto\)\)/);

  const flex = await runExpandedNishDevTool("css-flexbox-grid-generator", "", [], { layout: "Flexbox", justify: "space-between", align: "center", gap: 8 });
  assert.match(flex.text, /display: flex/);
  assert.match(flex.text, /justify-content: space-between/);
  assert.match(flex.text, /gap: 8px/);

  const plots = getEquationPlotPreview(["sin(x)", "x / 2"], { xMin: -4, xMax: 4, yMin: -2, yMax: 2 });
  assert.equal(plots.length, 2);
  assert.ok(plots.every(plot => plot.points.length > 0 && plot.points.every(point => point.x >= -4 && point.x <= 4 && point.y >= -2 && point.y <= 2)));
  assert.throws(() => getEquationPlotPreview(["window.alert(1)"], { xMin: -1, xMax: 1 }), /supported functions only/);
});

test("device capability report respects privacy options", async () => {
  const keys = ["navigator", "screen", "innerWidth", "innerHeight", "devicePixelRatio"];
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "Mozilla/5.0 AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", language: "en-IN", onLine: true, maxTouchPoints: 1 } });
  Object.defineProperty(globalThis, "screen", { configurable: true, value: { width: 1920, height: 1080 } });
  Object.defineProperty(globalThis, "innerWidth", { configurable: true, value: 1280 });
  Object.defineProperty(globalThis, "innerHeight", { configurable: true, value: 720 });
  Object.defineProperty(globalThis, "devicePixelRatio", { configurable: true, value: 2 });
  try {
    const options = initialOptions("browser-device-screen-info");
    const report = JSON.parse((await runExpandedNishDevTool("browser-device-screen-info", "", [], options)).text);
    assert.equal(report.viewport, "1280 × 720");
    assert.equal(report.screen, "1920 × 1080");
    assert.equal(report.language, "en-IN");
    assert.match(report.browser, /Chrome/);
    assert.doesNotMatch(report.browser, /131/);

    const privateReport = JSON.parse((await runExpandedNishDevTool("browser-device-screen-info", "", [], { ...options, includeScreen: false, includeLocale: false, maskUserAgent: false })).text);
    assert.equal(privateReport.screen, "omitted");
    assert.equal(privateReport.language, "omitted");
    assert.equal(privateReport.timeZone, "omitted");
    assert.equal(privateReport.browser, "Mozilla/5.0 AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36");
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test("timed agendas, milestone maps, and mini Gantt schedules use only supplied dates and durations", async () => {
  const agenda = JSON.parse((await runExpandedNishDevTool("meeting-agenda-planner", "", [], {
    meeting: "Sprint review", minutes: 50, topics: "Updates\nDecisions\nNext steps",
  })).text);
  assert.deepEqual(agenda.agenda, [
    { topic: "Updates", minutes: 17, startMinute: 0, endMinute: 17 },
    { topic: "Decisions", minutes: 17, startMinute: 17, endMinute: 34 },
    { topic: "Next steps", minutes: 16, startMinute: 34, endMinute: 50 },
  ]);
  await assert.rejects(runExpandedNishDevTool("meeting-agenda-planner", "", [], {
    meeting: "Short meeting", minutes: 5, topics: "One\nTwo\nThree\nFour\nFive\nSix",
  }), /at least one minute per agenda item/);

  const milestones = JSON.parse((await runExpandedNishDevTool("project-milestone-map", "", [], {
    project: "Release", startDate: "2026-03-01", milestones: "Kickoff | 2026-03-01 | Alex\nReview | 2026-03-10 | Sam\nLaunch",
  })).text);
  assert.equal(milestones.milestones[0].daysFromStart, 0);
  assert.equal(milestones.milestones[1].daysFromStart, 9);
  assert.equal(milestones.milestones[2].name, "Launch");
  assert.equal("dueDate" in milestones.milestones[2], false, "missing dates are not inferred");
  await assert.rejects(runExpandedNishDevTool("project-milestone-map", "", [], {
    startDate: "2026-03-02", milestones: "Kickoff | 2026-03-01 | Alex",
  }), /cannot be due before the project start date/);

  const gantt = JSON.parse((await runExpandedNishDevTool("mini-gantt-planner", "", [], {
    startDate: "2026-02-28", tasks: "Design, 2\nBuild, 3",
  })).text);
  assert.equal(gantt.totalDurationDays, 5);
  assert.deepEqual(gantt.tasks, [
    { name: "Design", durationDays: 2, startDay: 1, endDay: 2, startDate: "2026-02-28", endDate: "2026-03-01" },
    { name: "Build", durationDays: 3, startDay: 3, endDay: 5, startDate: "2026-03-02", endDate: "2026-03-04" },
  ]);
});

test("PII redactor reports substitutions it actually performed and honors disabled patterns", async () => {
  const text = "Email ana@example.com; phone 202-555-0199; ID 4111 1111 1111 1111";
  const result = JSON.parse((await runExpandedNishDevTool("pii-redactor", text, [], { emails: true, phones: true, numbers: true })).text);
  assert.match(result.redacted, /\[EMAIL\]/);
  assert.match(result.redacted, /\[PHONE\]/);
  assert.match(result.redacted, /\[NUMBER\]/);
  assert.equal(result.itemsRedacted, 3);

  const disabled = JSON.parse((await runExpandedNishDevTool("pii-redactor", text, [], { emails: false, phones: false, numbers: false })).text);
  assert.equal(disabled.redacted, text);
  assert.equal(disabled.itemsRedacted, 0);
});
