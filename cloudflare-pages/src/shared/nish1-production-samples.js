export const NISH1_TOOL_SAMPLES = Object.freeze({
  "pdf-convert": { direction: "pdf-to-images", scale: 1.2 }, "pdf-sign": { signature: "Your Name", page: 1 },
  "image-resize": { width: 1280, height: 720, mode: "center-crop", format: "image/png", quality: 0.9 }, "image-convert": { format: "image/webp", quality: 0.9 }, "background-remover": { keyColor: "#FFFFFF", tolerance: 36 }, "screenshot-annotator": { caption: "Review this area", color: "#FFB020" },
  "gif-maker": { width: 360, fps: 6 }, "audio-trimmer": { start: 0, end: 1.4 }, "video-trimmer": { start: 0.2, end: 1.4 }, "word-counter": { text: "A useful sample shows the input and the result clearly.\n\nThis text stays in the browser." }, "todo-list": { tasks: "Review the project\nShare the next step" }, "project-checklist": { tasks: "Planning|Confirm the goal\nBuild|Complete the first draft\nReview|Check the result" },
  "pomodoro-timer": { focus: 25, break: 5 }, "focus-plan": { totalMinutes: 120, focusMinutes: 25, breakMinutes: 5 }, "habit-report": { entries: "2026-12-10|Walk\n2026-12-11|Walk\n2026-12-12|Read" }, "qr-generator": { text: "https://nishproductions.pages.dev/home/productions", size: 320, level: "M" }, "qr-batch": { entries: "Nish Productions|https://nishproductions.pages.dev/home/productions" },
  "json-formatter": { json: '{"name":"Example","tools":["PDF","JSON"],"active":true}', indent: 2 }, "json-to-csv": { json: '[{"name":"Nish","type":"suite"},{"name":"DocForge","type":"tool"}]' }, "csv-to-json": { csv: "name,type\nNish,suite\nDocForge,tool" }, "csv-cleaner": { csv: 'name,description\n"Nish, Inc.",Browser tools' }, "text-diff": { left: "Search all productions\nOpen a suite", right: "Search suites and tools\nOpen a tool" }, "text-cleaner": { text: "A sample   line.\n\nAnother line.", mode: "clean" },
  "regex-tester": { pattern: "\\btool\\b", flags: "gi", text: "Search tools and production suites." }, "regex-library": { pattern: "email" }, "password-generator": { length: 20, lower: true, upper: true, digits: true, symbols: true }, "uuid-generator": { count: 5 }, "color-picker": { color: "#5865F2" }, "contrast-checker": { foreground: "#111827", background: "#FFFFFF" }, "gradient-generator": { start: "#5865F2", end: "#34D399", angle: 135 }, "box-shadow-generator": { x: 0, y: 12, blur: 30, spread: 0, color: "#000000", alpha: 0.2 },
  "api-tester": { url: "https://api.github.com/zen", method: "GET", headers: "{}", body: "" }, "api-response-viewer": { url: "https://api.github.com" }, "html-formatter": { html: "<section><h1>Hello</h1><p>Format this fragment.</p></section>" }, "css-formatter": { css: "main{color:#111827;background:#fff}" }, "content-planner": { ideas: "Introduce a new tool\nShare a quick tutorial\nPublish a behind-the-scenes post", startDate: "2026-12-12" }, "hashtag-organizer": { tags: "#NishTools #BrowserTools #nishTools #creator" },
  "ohms-law": { voltage: "9", currentMilliAmps: "20", resistanceOhms: "" },
  "led-resistor": { supplyVoltage: 5, ledForwardVoltage: 2, seriesLedCount: 2, targetCurrentMilliAmps: 20 },
  "voltage-divider": { inputVoltage: 12, r1Ohms: 10000, r2Ohms: 10000, loadOhms: 100000 },
  "battery-runtime": { capacityMilliAmpHours: 5000, nominalVoltage: 3.7, loadWatts: 1.5, efficiencyPercent: 85 },
  "resistor-network": { resistances: "220, 330, 470", mode: "series", appliedVoltage: 5 },
  "resistor-color-code": { firstBandColor: "red", secondBandColor: "violet", multiplierColor: "brown", toleranceColor: "gold" },
  "soil-volume": { lengthM: 2.4, widthM: 1.2, depthCm: 25, bagLitres: 40, wastePercent: 10 },
  "plant-spacing": { bedLengthM: 3, bedWidthM: 1.2, edgeMarginCm: 10, plantSpacingCm: 30, rowSpacingCm: 40 },
  "succession-sow": { firstSowingDate: "2026-12-12", intervalDays: 14, sowingCount: 6 },
  "irrigation-runtime": { areaSquareMetres: 8, targetDepthMm: 12, emitterFlowLitresPerHour: 2, emitterCount: 16 },
  "harvest-window": { sowingDate: "2026-12-12", earliestMaturityDays: 45, latestMaturityDays: 60 },
  "seed-start-calendar": { lastFrostDate: "2027-04-15", indoorStartDaysBefore: 42, hardenOffDays: 7, transplantDaysAfter: 0, directSowDaysAfter: 0 },
  "decision-matrix": { matrix: "Criterion|Weight|Option A|Option B\nCost|3|4|3\nEase of use|2|5|4\nDurability|3|3|5" },
  "risk-register": { risks: "Supplier delay|3|4|Operations\nScope change|2|3|Product" },
  "raci-matrix": { matrix: "Task|Product|Engineering|Operations\nApprove scope|A|R|C\nRelease build|C|A|R" },
  "moscow-scope": { features: "Must|Export the report\nShould|Add keyboard shortcuts\nCould|Offer a dark theme\nWon’t|Sync to an account" },
  "team-capacity": { members: "Asha|32|20|Design\nDev|36|28|Engineering", bufferPercent: 15 },
  "wallpaper-roll": { wallRunLengthM: 18, wallHeightM: 2.6, openingsAreaM2: 4, rollWidthM: 0.53, rollLengthM: 10, patternRepeatCm: 32, wastePercent: 12 },
  "tile-pack": { floorLengthM: 4.2, floorWidthM: 3.1, tileLengthCm: 30, tileWidthCm: 60, tilesPerBox: 6, wastePercent: 10 },
  "curtain-fabric": { trackWidthCm: 240, fullnessRatio: 2, panelCount: 2, finishedDropCm: 220, fabricWidthCm: 140, hemAllowanceCm: 25, patternRepeatCm: 30, wastePercent: 8 },
  "doorway-fit": { itemLengthCm: 190, itemWidthCm: 80, itemHeightCm: 60, doorwayWidthCm: 82, doorwayHeightCm: 200, clearancePerSideCm: 2 },
  "trim-length": { roomLengthM: 4.5, roomWidthM: 3.8, openingWidthsM: 1.8, stockLengthM: 2.4, wastePercent: 10 },
  "dimensional-weight": { lengthCm: 40, widthCm: 30, heightCm: 25, actualWeightKg: 3.2, divisorCm3PerKg: 5000 },
  "carton-fit": { itemLengthCm: 28, itemWidthCm: 18, itemHeightCm: 12, boxLengthCm: 32, boxWidthCm: 22, boxHeightCm: 16, paddingPerSideCm: 1 },
  "shipment-weight": { items: "Books|4|0.65|Hardback\nNotebook|8|0.22|A5", packagingTareKg: 0.6, safetyMarginPercent: 5, maximumWeightKg: 6 },
  "void-fill": { boxLengthCm: 40, boxWidthCm: 30, boxHeightCm: 24, items: "Book|1|20|15|5\nMug|2|10|10|12" },
  "pallet-load": { palletLengthCm: 120, palletWidthCm: 100, maxStackHeightCm: 150, cartonLengthCm: 40, cartonWidthCm: 30, cartonHeightCm: 25, cartonGrossWeightKg: 8, palletWeightLimitKg: 600 },
});

function createFile(parts, name, type) {
  if (typeof File !== "function") throw new Error("Local sample files are not available in this browser.");
  return new File(parts, name, { type });
}

async function makeSampleImage(index = 0, { width = 640, height = 400 } = {}) {
  if (typeof document === "undefined") throw new Error("Canvas sample generation is not available in this browser.");
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas sample generation is unavailable.");
  const palette = [["#182746", "#5C66D6", "#52D7B7"], ["#3D1D39", "#D85877", "#F3B44E"], ["#153A3D", "#2F9B88", "#C1E575"]][index % 3];
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, palette[0]); gradient.addColorStop(0.58, palette[1]); gradient.addColorStop(1, palette[2]);
  context.fillStyle = gradient; context.fillRect(0, 0, width, height);
  context.globalAlpha = 0.22;
  for (let row = 0; row < 5; row += 1) for (let column = 0; column < 8; column += 1) {
    context.fillStyle = (row + column + index) % 2 ? "#FFFFFF" : "#08131F";
    context.beginPath(); context.arc((column + 0.5) * width / 8, (row + 0.5) * height / 5, Math.min(width / 15, height / 9), 0, Math.PI * 2); context.fill();
  }
  context.globalAlpha = 1;
  context.fillStyle = "rgba(5,10,20,.6)"; context.fillRect(22, height - 72, Math.min(width - 44, 440), 48);
  context.fillStyle = "#FFFFFF"; context.font = "700 24px system-ui, sans-serif"; context.fillText(`LOCAL SAMPLE FRAME ${index + 1}`, 38, height - 40);
  const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Could not create the sample image.")), "image/png"));
  return createFile([blob], `nish-sample-frame-${index + 1}.png`, "image/png");
}

async function makeSamplePdf() {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let pageIndex = 0; pageIndex < 2; pageIndex += 1) {
    const page = pdf.addPage([612, 792]);
    page.drawText(`Nish Productions · Local PDF sample`, { x: 54, y: 720, size: 21, font, color: rgb(0.24, 0.27, 0.52) });
    page.drawText(`Page ${pageIndex + 1} of 2`, { x: 54, y: 682, size: 13, font, color: rgb(0.22, 0.28, 0.38) });
    page.drawText("This generated example stays in your browser. Try conversion, extraction, optimization, or a visible signature mark.", { x: 54, y: 640, size: 10, font, maxWidth: 490, lineHeight: 16 });
  }
  return createFile([await pdf.save()], "nish-local-sample.pdf", "application/pdf");
}

function makeSampleWav() {
  const sampleRate = 22_050;
  const duration = 2;
  const frames = sampleRate * duration;
  const buffer = new ArrayBuffer(44 + frames * 2);
  const view = new DataView(buffer);
  const write = (offset, text) => { for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index)); };
  write(0, "RIFF"); view.setUint32(4, 36 + frames * 2, true); write(8, "WAVE"); write(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); write(36, "data"); view.setUint32(40, frames * 2, true);
  for (let index = 0; index < frames; index += 1) {
    const fade = Math.min(1, index / 800, (frames - index) / 800);
    view.setInt16(44 + index * 2, Math.round(Math.sin(2 * Math.PI * 440 * index / sampleRate) * 9_000 * fade), true);
  }
  return createFile([buffer], "nish-sample-tone.wav", "audio/wav");
}

async function makeSampleVideo() {
  if (typeof document === "undefined" || typeof MediaRecorder !== "function") throw new Error("This browser cannot generate a local video sample. Choose a video file instead.");
  const canvas = document.createElement("canvas"); canvas.width = 480; canvas.height = 270;
  if (typeof canvas.captureStream !== "function") throw new Error("Canvas video capture is not available. Choose a local video file instead.");
  const context = canvas.getContext("2d");
  const stream = canvas.captureStream(12);
  const mimeType = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(value => MediaRecorder.isTypeSupported(value)) || "";
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks = [];
  try {
    const blob = await new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => { if (recorder.state !== "inactive") recorder.stop(); }, 1800);
      recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
      recorder.onerror = () => { window.clearTimeout(timeout); reject(new Error("The browser could not record a local sample video.")); };
      recorder.onstop = () => { window.clearTimeout(timeout); resolve(new Blob(chunks, { type: recorder.mimeType || "video/webm" })); };
      recorder.start(250);
      const started = performance.now();
      const paint = now => {
        const progress = ((now - started) / 1800) % 1;
        const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
        gradient.addColorStop(0, "#20264b"); gradient.addColorStop(1, "#50d0ae");
        context.fillStyle = gradient; context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = "#ffffff"; context.font = "700 28px system-ui, sans-serif"; context.fillText("LOCAL VIDEO SAMPLE", 40, 70);
        context.fillStyle = "#ffcf6b"; context.beginPath(); context.arc(70 + progress * 320, 160, 30, 0, Math.PI * 2); context.fill();
        if (recorder.state !== "inactive") requestAnimationFrame(paint);
      };
      requestAnimationFrame(paint);
    });
    if (!blob.size) throw new Error("The browser produced an empty sample video. Choose a local video file instead.");
    return createFile([blob], "nish-sample-video.webm", blob.type || "video/webm");
  } finally { for (const track of stream.getTracks()) track.stop(); }
}

export async function makeNish1SampleFiles(experience, values = {}) {
  if (!["pdf-compress", "pdf-convert", "pdf-sign", "pdf-ocr", "image-resize", "image-convert", "background-remover", "screenshot-annotator", "gif-maker", "audio-trimmer", "audio-convert", "video-trimmer", "video-details"].includes(experience)) return [];
  if (experience === "pdf-compress" || experience === "pdf-sign" || experience === "pdf-ocr" || (experience === "pdf-convert" && values.direction !== "images-to-pdf")) return [await makeSamplePdf()];
  if (experience === "pdf-convert" && values.direction === "images-to-pdf") return [await makeSampleImage(0), await makeSampleImage(1)];
  if (experience === "image-resize" || experience === "image-convert" || experience === "background-remover" || experience === "screenshot-annotator") return [await makeSampleImage(0)];
  if (experience === "gif-maker") return Promise.all([0, 1, 2].map(index => makeSampleImage(index, { width: 360, height: 240 })));
  if (experience === "audio-trimmer" || experience === "audio-convert") return [makeSampleWav()];
  if (experience === "video-trimmer" || experience === "video-details") return [await makeSampleVideo()];
  return [];
}
