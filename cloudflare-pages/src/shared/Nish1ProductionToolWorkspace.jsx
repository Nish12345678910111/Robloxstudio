import { useEffect, useMemo, useRef, useState } from "react";
import GuidedTour from "./GuidedTour.jsx";
import { ProductionsExpansionToolContent } from "./ProductionsExpansionTool.jsx";
import { getProductionPath } from "./productionsRegistry.ts";
import { PRODUCTION_PRESENCE_DISCLOSURE } from "./production-presence-disclosure.js";
import { getProductionNetworkDisclosure } from "./production-network-disclosures.js";
import { isExpectedNish1InputError, runNish1ProductionTool } from "./nish1-production-processors.js";
import { reportClientIssue, resolveClientIssue } from "./client-issue-feed.js";
import { makeNish1SampleFiles, NISH1_TOOL_SAMPLES } from "./nish1-production-samples.js";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";
import "./nish1-production.css";

const FILE_INPUTS = Object.freeze({
  "pdf-compress": { accept: "application/pdf,.pdf", label: "Choose a PDF to optimize" },
  "pdf-convert": { accept: "application/pdf,.pdf,image/png,image/jpeg,image/webp", multiple: true, label: "Choose a PDF or image files" },
  "pdf-sign": { accept: "application/pdf,.pdf", label: "Choose a PDF to sign" },
  "pdf-ocr": { accept: "application/pdf,.pdf,image/png,image/jpeg,image/webp", label: "Choose a PDF or image" },
  "image-resize": { accept: "image/png,image/jpeg,image/webp", label: "Choose an image" },
  "image-convert": { accept: "image/png,image/jpeg,image/webp", label: "Choose an image" },
  "background-remover": { accept: "image/png,image/jpeg,image/webp", label: "Choose an image with a simple background" },
  "screenshot-annotator": { accept: "image/png,image/jpeg,image/webp", label: "Choose a screenshot" },
  "gif-maker": { accept: "image/png,image/jpeg,image/webp", multiple: true, label: "Choose image frames in order" },
  "audio-trimmer": { accept: "audio/*", label: "Choose an audio file" },
  "audio-convert": { accept: "audio/*", label: "Choose an audio file" },
  "video-trimmer": { accept: "video/*", label: "Choose a video file" },
  "video-details": { accept: "video/*", label: "Choose a video file" },
});

const FIELD_CONFIG = Object.freeze({
  "pdf-convert": [
    { key: "direction", label: "Conversion", type: "select", options: [["pdf-to-images", "PDF pages to PNG ZIP"], ["images-to-pdf", "Images to PDF"]] },
    { key: "scale", label: "PDF render scale", type: "number", min: 0.5, max: 2.5, step: 0.1, hint: "Used only for PDF-to-image export." },
  ],
  "pdf-sign": [{ key: "signature", label: "Typed signature mark", type: "text" }, { key: "page", label: "Page number", type: "number", min: 1 }],
  "image-resize": [
    { key: "width", label: "Output width (pixels)", type: "number", min: 1, max: 5000 },
    { key: "height", label: "Output height (pixels)", type: "number", min: 1, max: 5000 },
    { key: "mode", label: "Fit", type: "select", options: [["stretch", "Resize to exact dimensions"], ["center-crop", "Center crop to fill"]] },
    { key: "format", label: "Output format", type: "select", options: [["image/png", "PNG"], ["image/jpeg", "JPEG"], ["image/webp", "WebP"]] },
    { key: "quality", label: "JPEG/WebP quality", type: "number", min: 0.1, max: 1, step: 0.05 },
  ],
  "image-convert": [
    { key: "format", label: "Convert to", type: "select", options: [["image/png", "PNG"], ["image/jpeg", "JPEG"], ["image/webp", "WebP"]] },
    { key: "quality", label: "JPEG/WebP quality", type: "number", min: 0.1, max: 1, step: 0.05 },
  ],
  "background-remover": [{ key: "keyColor", label: "Background color to remove", type: "color" }, { key: "tolerance", label: "Color tolerance", type: "number", min: 0, max: 180, hint: "Higher values remove a wider range of similar colors." }],
  "screenshot-annotator": [{ key: "caption", label: "Caption callout", type: "text" }, { key: "color", label: "Callout color", type: "color" }],
  "gif-maker": [{ key: "width", label: "GIF width (pixels)", type: "number", min: 64, max: 640 }, { key: "fps", label: "Frames per second", type: "number", min: 1, max: 20 }],
  "audio-trimmer": [{ key: "start", label: "Start time (seconds)", type: "number", min: 0, step: 0.1 }, { key: "end", label: "End time (seconds)", type: "number", min: 0.1, step: 0.1, hint: "The end must be after the start and within the clip." }],
  "video-trimmer": [{ key: "start", label: "Start time (seconds)", type: "number", min: 0, step: 0.1 }, { key: "end", label: "End time (seconds)", type: "number", min: 0.1, step: 0.1 }],
  "word-counter": [{ key: "text", label: "Text to count", type: "textarea", rows: 9 }],
  "todo-list": [{ key: "tasks", label: "Tasks · one task per line", type: "textarea", rows: 9 }],
  "project-checklist": [{ key: "tasks", label: "Phase|task · one per line", type: "textarea", rows: 9, hint: "Example: Planning|Confirm the goal" }],
  "pomodoro-timer": [{ key: "focus", label: "Focus block (minutes)", type: "number", min: 1, max: 180 }, { key: "break", label: "Break (minutes)", type: "number", min: 1, max: 60 }],
  "focus-plan": [{ key: "totalMinutes", label: "Total time (minutes)", type: "number", min: 10, max: 720 }, { key: "focusMinutes", label: "Focus block (minutes)", type: "number", min: 5, max: 180 }, { key: "breakMinutes", label: "Break block (minutes)", type: "number", min: 1, max: 60 }],
  "habit-report": [{ key: "entries", label: "Date|habit name · one per line", type: "textarea", rows: 8, hint: "Use ISO dates, for example 2026-12-12|Walk." }],
  "qr-generator": [{ key: "text", label: "Text or URL to encode", type: "textarea", rows: 4 }, { key: "size", label: "PNG size", type: "number", min: 128, max: 1024 }, { key: "level", label: "Error correction", type: "select", options: [["L", "Low"], ["M", "Medium"], ["Q", "Quartile"], ["H", "High"]] }],
  "qr-batch": [{ key: "entries", label: "Label|content · one per line", type: "textarea", rows: 9, hint: "Up to 30 codes per ZIP." }],
  "json-formatter": [{ key: "json", label: "JSON", type: "textarea", rows: 11, mono: true }, { key: "indent", label: "Indent spaces", type: "number", min: 0, max: 8 }],
  "json-to-csv": [{ key: "json", label: "Array of JSON objects", type: "textarea", rows: 11, mono: true }],
  "csv-to-json": [{ key: "csv", label: "CSV data", type: "textarea", rows: 11, mono: true }],
  "csv-cleaner": [{ key: "csv", label: "CSV data", type: "textarea", rows: 11, mono: true }],
  "text-diff": [{ key: "left", label: "Original text", type: "textarea", rows: 8 }, { key: "right", label: "New text", type: "textarea", rows: 8 }],
  "text-cleaner": [{ key: "text", label: "Text", type: "textarea", rows: 9 }, { key: "mode", label: "Text style", type: "select", options: [["clean", "Normalize whitespace"], ["lower", "lowercase"], ["upper", "UPPERCASE"], ["title", "Title Case"], ["sentence", "Sentence case"]] }],
  "regex-tester": [{ key: "pattern", label: "Regular expression", type: "text", mono: true }, { key: "flags", label: "Flags", type: "text", hint: "Common flags: g, i, m. The matching runs in a short-lived worker." }, { key: "text", label: "Test text", type: "textarea", rows: 8, mono: true }],
  "regex-library": [{ key: "pattern", label: "Pattern", type: "select", options: [["email", "Email-shaped text"], ["digits", "Digits"], ["url", "HTTP(S) URL"], ["whitespace", "Whitespace"], ["hex", "HEX color"]] }],
  "password-generator": [{ key: "length", label: "Password length", type: "number", min: 8, max: 128 }, { key: "lower", label: "Include lowercase letters", type: "checkbox" }, { key: "upper", label: "Include uppercase letters", type: "checkbox" }, { key: "digits", label: "Include digits", type: "checkbox" }, { key: "symbols", label: "Include symbols", type: "checkbox" }],
  "uuid-generator": [{ key: "count", label: "Number of UUIDs", type: "number", min: 1, max: 100 }],
  "color-picker": [{ key: "color", label: "Choose a color", type: "color" }],
  "contrast-checker": [{ key: "foreground", label: "Text color", type: "color" }, { key: "background", label: "Background color", type: "color" }],
  "gradient-generator": [{ key: "start", label: "Start color", type: "color" }, { key: "end", label: "End color", type: "color" }, { key: "angle", label: "Angle (degrees)", type: "number", min: 0, max: 360 }],
  "box-shadow-generator": [{ key: "x", label: "Horizontal offset", type: "number", min: -100, max: 100 }, { key: "y", label: "Vertical offset", type: "number", min: -100, max: 100 }, { key: "blur", label: "Blur radius", type: "number", min: 0, max: 200 }, { key: "spread", label: "Spread radius", type: "number", min: -100, max: 100 }, { key: "color", label: "Shadow color", type: "color" }, { key: "alpha", label: "Opacity (0 to 1)", type: "number", min: 0, max: 1, step: 0.05 }],
  "api-tester": [{ key: "url", label: "HTTPS API URL", type: "url" }, { key: "method", label: "Method", type: "select", options: [["GET", "GET"], ["POST", "POST"], ["PUT", "PUT"], ["PATCH", "PATCH"], ["DELETE", "DELETE"]] }, { key: "headers", label: "Optional request headers · JSON", type: "textarea", rows: 4, mono: true }, { key: "body", label: "Optional request body", type: "textarea", rows: 6, mono: true }],
  "api-response-viewer": [{ key: "url", label: "HTTPS JSON URL", type: "url" }],
  "html-formatter": [{ key: "html", label: "HTML snippet", type: "textarea", rows: 11, mono: true }],
  "css-formatter": [{ key: "css", label: "CSS snippet", type: "textarea", rows: 11, mono: true }],
  "content-planner": [{ key: "ideas", label: "Content ideas · one per line", type: "textarea", rows: 8 }, { key: "startDate", label: "First planned date", type: "date" }],
  "hashtag-organizer": [{ key: "tags", label: "Caption or hashtags", type: "textarea", rows: 8 }],
  "ohms-law": [{ key: "voltage", label: "Voltage (V) · leave one field blank", type: "number", min: 0.001, step: "any" }, { key: "currentMilliAmps", label: "Current (mA) · leave one field blank", type: "number", min: 0.001, step: "any" }, { key: "resistanceOhms", label: "Resistance (Ω) · leave one field blank", type: "number", min: 0.001, step: "any", hint: "Enter exactly two of the three values." }],
  "led-resistor": [{ key: "supplyVoltage", label: "Supply voltage (V)", type: "number", min: 0.01, step: "any" }, { key: "ledForwardVoltage", label: "LED forward voltage (V)", type: "number", min: 0.01, step: "any" }, { key: "seriesLedCount", label: "LEDs in series", type: "number", min: 1, step: 1 }, { key: "targetCurrentMilliAmps", label: "Target current (mA)", type: "number", min: 0.1, step: "any" }],
  "voltage-divider": [{ key: "inputVoltage", label: "Input voltage (V)", type: "number", min: 0.001, step: "any" }, { key: "r1Ohms", label: "R1 (Ω)", type: "number", min: 0.001, step: "any" }, { key: "r2Ohms", label: "R2 (Ω)", type: "number", min: 0.001, step: "any" }, { key: "loadOhms", label: "Load resistance (Ω) · optional", type: "number", min: 0.001, step: "any" }],
  "battery-runtime": [{ key: "capacityMilliAmpHours", label: "Battery capacity (mAh)", type: "number", min: 1, step: "any" }, { key: "nominalVoltage", label: "Nominal voltage (V)", type: "number", min: 0.001, step: "any" }, { key: "loadWatts", label: "Average load (W)", type: "number", min: 0.001, step: "any" }, { key: "efficiencyPercent", label: "Usable-energy efficiency (%)", type: "number", min: 1, max: 100, step: "any" }],
  "resistor-network": [{ key: "resistances", label: "Resistor values in Ω · comma or line separated", type: "textarea", rows: 5, mono: true }, { key: "mode", label: "Connection", type: "select", options: [["series", "Series"], ["parallel", "Parallel"]] }, { key: "appliedVoltage", label: "Applied voltage (V) · optional", type: "number", min: 0.001, step: "any" }],
  "resistor-color-code": [{ key: "firstBandColor", label: "First band · first significant digit", type: "select", options: [["brown", "Brown · 1"], ["red", "Red · 2"], ["orange", "Orange · 3"], ["yellow", "Yellow · 4"], ["green", "Green · 5"], ["blue", "Blue · 6"], ["violet", "Violet · 7"], ["gray", "Gray · 8"], ["white", "White · 9"]] }, { key: "secondBandColor", label: "Second band · second significant digit", type: "select", options: [["black", "Black · 0"], ["brown", "Brown · 1"], ["red", "Red · 2"], ["orange", "Orange · 3"], ["yellow", "Yellow · 4"], ["green", "Green · 5"], ["blue", "Blue · 6"], ["violet", "Violet · 7"], ["gray", "Gray · 8"], ["white", "White · 9"]] }, { key: "multiplierColor", label: "Third band · multiplier", type: "select", options: [["black", "Black · ×1"], ["brown", "Brown · ×10"], ["red", "Red · ×100"], ["orange", "Orange · ×1k"], ["yellow", "Yellow · ×10k"], ["green", "Green · ×100k"], ["blue", "Blue · ×1M"], ["violet", "Violet · ×10M"], ["gray", "Gray · ×100M"], ["white", "White · ×1G"], ["gold", "Gold · ×0.1"], ["silver", "Silver · ×0.01"]] }, { key: "toleranceColor", label: "Fourth band · tolerance", type: "select", options: [["brown", "Brown · ±1%"], ["red", "Red · ±2%"], ["green", "Green · ±0.5%"], ["blue", "Blue · ±0.25%"], ["violet", "Violet · ±0.1%"], ["gray", "Gray · ±0.05%"], ["gold", "Gold · ±5%"], ["silver", "Silver · ±10%"], ["none", "No band · ±20%"]] }],
  "soil-volume": [{ key: "lengthM", label: "Bed length (m)", type: "number", min: 0.001, step: "any" }, { key: "widthM", label: "Bed width (m)", type: "number", min: 0.001, step: "any" }, { key: "depthCm", label: "Fill depth (cm)", type: "number", min: 0.1, step: "any" }, { key: "bagLitres", label: "Bag size (L)", type: "number", min: 0.1, step: "any" }, { key: "wastePercent", label: "Settlement allowance (%)", type: "number", min: 0, max: 100, step: "any" }],
  "plant-spacing": [{ key: "bedLengthM", label: "Bed length (m)", type: "number", min: 0.01, step: "any" }, { key: "bedWidthM", label: "Bed width (m)", type: "number", min: 0.01, step: "any" }, { key: "edgeMarginCm", label: "Edge margin (cm)", type: "number", min: 0, step: "any" }, { key: "plantSpacingCm", label: "Plant spacing (cm)", type: "number", min: 0.1, step: "any" }, { key: "rowSpacingCm", label: "Row spacing (cm)", type: "number", min: 0.1, step: "any" }],
  "succession-sow": [{ key: "firstSowingDate", label: "First sowing date", type: "date" }, { key: "intervalDays", label: "Days between sowings", type: "number", min: 1, step: 1 }, { key: "sowingCount", label: "Number of sowings", type: "number", min: 1, step: 1 }],
  "irrigation-runtime": [{ key: "areaSquareMetres", label: "Irrigated area (m²)", type: "number", min: 0.01, step: "any" }, { key: "targetDepthMm", label: "Target watering depth (mm)", type: "number", min: 0.01, step: "any" }, { key: "emitterFlowLitresPerHour", label: "Flow per emitter (L/hour)", type: "number", min: 0.001, step: "any" }, { key: "emitterCount", label: "Number of emitters", type: "number", min: 1, step: 1 }],
  "harvest-window": [{ key: "sowingDate", label: "Sowing date", type: "date" }, { key: "earliestMaturityDays", label: "Earliest maturity (days)", type: "number", min: 1, step: 1 }, { key: "latestMaturityDays", label: "Latest maturity (days)", type: "number", min: 1, step: 1 }],
  "seed-start-calendar": [{ key: "lastFrostDate", label: "Average last-frost date", type: "date" }, { key: "indoorStartDaysBefore", label: "Start indoors (days before frost)", type: "number", min: 0, max: 365, step: 1 }, { key: "hardenOffDays", label: "Hardening-off period (days)", type: "number", min: 0, max: 60, step: 1 }, { key: "transplantDaysAfter", label: "Transplant offset from frost (days)", type: "number", min: -60, max: 180, step: 1, hint: "Use a negative number for a frost-tolerant crop." }, { key: "directSowDaysAfter", label: "Direct-sow offset from frost (days)", type: "number", min: -60, max: 180, step: 1 }],
  "decision-matrix": [{ key: "matrix", label: "Criterion|Weight|Option A|Option B · one row per line", type: "textarea", rows: 8, mono: true, hint: "Weights and scores are 1–5. Add 2–12 option columns." }],
  "risk-register": [{ key: "risks", label: "Risk|Probability 1–5|Impact 1–5|Owner · one per line", type: "textarea", rows: 8, mono: true }],
  "raci-matrix": [{ key: "matrix", label: "Task|Role A|Role B · use R, A, C, I", type: "textarea", rows: 8, mono: true, hint: "Each task needs exactly one A and at least one R." }],
  "moscow-scope": [{ key: "features", label: "Priority|Feature · one per line", type: "textarea", rows: 8, hint: "Use Must, Should, Could, or Won’t." }],
  "team-capacity": [{ key: "members", label: "Name|Available hours|Committed hours|Notes · one per line", type: "textarea", rows: 8, mono: true }, { key: "bufferPercent", label: "Planning buffer (%)", type: "number", min: 0, max: 80, step: "any" }],
  "wallpaper-roll": [{ key: "wallRunLengthM", label: "Total wall run (m)", type: "number", min: 0.01, step: "any" }, { key: "wallHeightM", label: "Wall height (m)", type: "number", min: 0.01, step: "any" }, { key: "openingsAreaM2", label: "Door/window area to subtract (m²)", type: "number", min: 0, step: "any" }, { key: "rollWidthM", label: "Roll width (m)", type: "number", min: 0.01, step: "any" }, { key: "rollLengthM", label: "Roll length (m)", type: "number", min: 0.01, step: "any" }, { key: "patternRepeatCm", label: "Pattern repeat (cm; 0 = none)", type: "number", min: 0, step: "any" }, { key: "wastePercent", label: "Waste allowance (%)", type: "number", min: 0, max: 100, step: "any" }],
  "tile-pack": [{ key: "floorLengthM", label: "Floor length (m)", type: "number", min: 0.01, step: "any" }, { key: "floorWidthM", label: "Floor width (m)", type: "number", min: 0.01, step: "any" }, { key: "tileLengthCm", label: "Tile length (cm)", type: "number", min: 0.1, step: "any" }, { key: "tileWidthCm", label: "Tile width (cm)", type: "number", min: 0.1, step: "any" }, { key: "tilesPerBox", label: "Tiles per box", type: "number", min: 1, step: 1 }, { key: "wastePercent", label: "Cutting allowance (%)", type: "number", min: 0, max: 100, step: "any" }],
  "curtain-fabric": [{ key: "trackWidthCm", label: "Track width (cm)", type: "number", min: 1, step: "any" }, { key: "fullnessRatio", label: "Fullness ratio", type: "number", min: 1, max: 5, step: "any" }, { key: "panelCount", label: "Number of panels", type: "number", min: 1, step: 1 }, { key: "finishedDropCm", label: "Finished drop (cm)", type: "number", min: 1, step: "any" }, { key: "fabricWidthCm", label: "Usable fabric width (cm)", type: "number", min: 1, step: "any" }, { key: "hemAllowanceCm", label: "Hem allowance per drop (cm)", type: "number", min: 0, step: "any" }, { key: "patternRepeatCm", label: "Pattern repeat (cm; 0 = none)", type: "number", min: 0, step: "any" }, { key: "wastePercent", label: "Waste allowance (%)", type: "number", min: 0, max: 100, step: "any" }],
  "doorway-fit": [{ key: "itemLengthCm", label: "Item length (cm)", type: "number", min: 0.1, step: "any" }, { key: "itemWidthCm", label: "Item width (cm)", type: "number", min: 0.1, step: "any" }, { key: "itemHeightCm", label: "Item height (cm)", type: "number", min: 0.1, step: "any" }, { key: "doorwayWidthCm", label: "Clear doorway width (cm)", type: "number", min: 0.1, step: "any" }, { key: "doorwayHeightCm", label: "Clear doorway height (cm)", type: "number", min: 0.1, step: "any" }, { key: "clearancePerSideCm", label: "Clearance per side (cm)", type: "number", min: 0, step: "any" }],
  "trim-length": [{ key: "roomLengthM", label: "Room length (m)", type: "number", min: 0.01, step: "any" }, { key: "roomWidthM", label: "Room width (m)", type: "number", min: 0.01, step: "any" }, { key: "openingWidthsM", label: "Opening widths to subtract (m)", type: "number", min: 0, step: "any" }, { key: "stockLengthM", label: "Stock length (m)", type: "number", min: 0.01, step: "any" }, { key: "wastePercent", label: "Cut/waste allowance (%)", type: "number", min: 0, max: 100, step: "any" }],
  "dimensional-weight": [{ key: "lengthCm", label: "Parcel length (cm)", type: "number", min: 0.1, step: "any" }, { key: "widthCm", label: "Parcel width (cm)", type: "number", min: 0.1, step: "any" }, { key: "heightCm", label: "Parcel height (cm)", type: "number", min: 0.1, step: "any" }, { key: "actualWeightKg", label: "Scale weight (kg)", type: "number", min: 0, step: "any" }, { key: "divisorCm3PerKg", label: "Dimensional divisor (cm³/kg)", type: "number", min: 1, step: "any" }],
  "carton-fit": [{ key: "itemLengthCm", label: "Item length (cm)", type: "number", min: 0.1, step: "any" }, { key: "itemWidthCm", label: "Item width (cm)", type: "number", min: 0.1, step: "any" }, { key: "itemHeightCm", label: "Item height (cm)", type: "number", min: 0.1, step: "any" }, { key: "boxLengthCm", label: "Carton inside length (cm)", type: "number", min: 0.1, step: "any" }, { key: "boxWidthCm", label: "Carton inside width (cm)", type: "number", min: 0.1, step: "any" }, { key: "boxHeightCm", label: "Carton inside height (cm)", type: "number", min: 0.1, step: "any" }, { key: "paddingPerSideCm", label: "Padding per side (cm)", type: "number", min: 0, step: "any" }],
  "shipment-weight": [{ key: "items", label: "Name|Quantity|Unit weight kg|Notes · one per line", type: "textarea", rows: 8, mono: true }, { key: "packagingTareKg", label: "Packaging tare (kg)", type: "number", min: 0, step: "any" }, { key: "safetyMarginPercent", label: "Safety margin (%)", type: "number", min: 0, max: 100, step: "any" }, { key: "maximumWeightKg", label: "Maximum shipment weight (kg) · optional", type: "number", min: 0.001, step: "any" }],
  "void-fill": [{ key: "boxLengthCm", label: "Box inside length (cm)", type: "number", min: 0.1, step: "any" }, { key: "boxWidthCm", label: "Box inside width (cm)", type: "number", min: 0.1, step: "any" }, { key: "boxHeightCm", label: "Box inside height (cm)", type: "number", min: 0.1, step: "any" }, { key: "items", label: "Name|Quantity|Length cm|Width cm|Height cm · one per line", type: "textarea", rows: 7, mono: true }],
  "pallet-load": [{ key: "palletLengthCm", label: "Pallet length (cm)", type: "number", min: 1, step: "any" }, { key: "palletWidthCm", label: "Pallet width (cm)", type: "number", min: 1, step: "any" }, { key: "maxStackHeightCm", label: "Maximum load height (cm)", type: "number", min: 1, step: "any" }, { key: "cartonLengthCm", label: "Carton length (cm)", type: "number", min: 0.1, step: "any" }, { key: "cartonWidthCm", label: "Carton width (cm)", type: "number", min: 0.1, step: "any" }, { key: "cartonHeightCm", label: "Carton height (cm)", type: "number", min: 0.1, step: "any" }, { key: "cartonGrossWeightKg", label: "Carton gross weight (kg)", type: "number", min: 0.001, step: "any" }, { key: "palletWeightLimitKg", label: "Pallet weight limit (kg)", type: "number", min: 0.001, step: "any" }],
});

const DEFAULTS = NISH1_TOOL_SAMPLES;

const ALIAS_TITLES = Object.freeze({
  "expansion:pdf-tools": "The PDF workbench opens here. Use the panels to add files, reorder pages, merge documents, or extract a selected page range.",
  "expansion:scratchpad": "Your private notes editor opens here. Notes stay in this browser profile and can be downloaded from the editor.",
  "expansion:habit-tracker": "Your local habit tracker opens here. Check dates, export a backup, and keep the data in this browser profile.",
});
const ALIAS_SLUGS = Object.freeze({ "expansion:pdf-tools": "pdf-tools", "expansion:scratchpad": "scratchpad", "expansion:habit-tracker": "habit-tracker" });

function ToolField({ field, value, onChange }) {
  const id = `nish1-${field.key}`;
  if (field.type === "select") return <label className="nish1-field" htmlFor={id}><span>{field.label}</span><select id={id} value={value ?? field.options[0][0]} onChange={event => onChange(field.key, event.target.value)}>{field.options.map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>{field.hint && <small>{field.hint}</small>}</label>;
  if (field.type === "textarea") return <label className="nish1-field nish1-field-wide" htmlFor={id}><span>{field.label}</span><textarea id={id} className={field.mono ? "is-mono" : ""} rows={field.rows || 7} value={value ?? ""} onChange={event => onChange(field.key, event.target.value)} spellCheck={!field.mono} />{field.hint && <small>{field.hint}</small>}</label>;
  if (field.type === "checkbox") return <label className="nish1-check" htmlFor={id}><input id={id} type="checkbox" checked={Boolean(value)} onChange={event => onChange(field.key, event.target.checked)} /><span>{field.label}</span></label>;
  return <label className="nish1-field" htmlFor={id}><span>{field.label}</span><input id={id} className={field.mono ? "is-mono" : ""} type={field.type || "text"} value={value ?? ""} min={field.min} max={field.max} step={field.step} onChange={event => onChange(field.key, field.type === "checkbox" ? event.target.checked : event.target.value)} />{field.hint && <small>{field.hint}</small>}</label>;
}

function ToolHeader({ suite, tool }) {
  const alias = tool.experience.startsWith("expansion:");
  const steps = [
    { title: `Welcome to ${tool.shortTitle}`, body: tool.description, selector: ".production-tool-intro" },
    { title: "Enter a sample or your own input", body: `${tool.experience.startsWith("api-") ? "Use the sample or your own URL. Requests go directly from your browser to the endpoint you choose; there is no Nish proxy. Only submit data to a server you trust." : "Use the sample button to start with safe example values and, for file tools, a local sample file. Inputs and local files are processed in this browser."} ${PRODUCTION_PRESENCE_DISCLOSURE}`, selector: alias ? ".nish1-alias-panel" : ".nish1-input-panel" },
    { title: "Review and save", body: "Run the browser operation, review its output, then copy or download the result when it looks right.", selector: alias ? ".production-howto" : ".nish1-output-panel" },
    { title: "How to use it", body: "Each page includes a step-by-step guide and answers to common questions. Replay the tour whenever you need it.", selector: ".production-howto" },
  ];
  return <header className="production-topbar"><a className="production-brand" href="/home"><span aria-hidden="true">n</span><b>Nish Productions</b></a><nav aria-label="Breadcrumb"><a href="/home">Home</a><i>/</i><a href="/home/productions">All Productions</a><i>/</i><a href={getProductionPath(suite.slug)}>{suite.shortTitle}</a><i>/</i><span>{tool.shortTitle}</span></nav><a className="production-home-link" href={getProductionPath(suite.slug)}>← Suite tools</a><GuidedTour tourId={`nish1-tool-${suite.slug}-${tool.slug}`} steps={steps} subject="this browser tool" label="Tool guide" /></header>;
}

export default function Nish1ProductionToolWorkspace({ suite, tool }) {
  const experience = tool.experience;
  const alias = experience.startsWith("expansion:");
  const config = FILE_INPUTS[experience] || null;
  const fields = FIELD_CONFIG[experience] || [];
  const initialValues = useMemo(() => ({ ...(DEFAULTS[experience] || {}) }), [experience]);
  const [form, setForm] = useState(initialValues);
  const [fileList, setFileList] = useState([]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState("");
  const [running, setRunning] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const fileInputRef = useRef(null);
  const inputFile = fileList[0] || null;

  useEffect(() => {
    setForm({ ...(DEFAULTS[experience] || {}) });
    setFileList([]); setResult(null); setError(""); setRemaining(0); setRunning(false);
  }, [experience]);

  useEffect(() => {
    if (!result?.blob) { setDownloadUrl(""); return undefined; }
    const url = URL.createObjectURL(result.blob);
    setDownloadUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);

  useEffect(() => {
    if (!running) return undefined;
    const interval = window.setInterval(() => setRemaining(current => {
      if (current <= 1) { setRunning(false); return 0; }
      return current - 1;
    }), 1000);
    return () => window.clearInterval(interval);
  }, [running]);

  function setField(key, value) { setForm(current => ({ ...current, [key]: value })); }
  async function loadSample() {
    setBusy(true); setError(""); setResult(null); setRunning(false); setRemaining(0);
    try {
      const sampleValues = { ...(NISH1_TOOL_SAMPLES[experience] || {}) };
      const sampleFiles = await makeNish1SampleFiles(experience, sampleValues);
      setForm(sampleValues); setFileList(sampleFiles);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "A local sample could not be created in this browser.");
    } finally { setBusy(false); }
  }
  async function run() {
    setBusy(true); setError(""); setResult(null);
    try {
      const output = await runNish1ProductionTool(experience, form, inputFile, fileList);
      setResult(output);
      resolveClientIssue("production", "operation_failed");
    } catch (caught) {
      if (experience !== "api-tester" && experience !== "api-response-viewer" && !isExpectedNish1InputError(caught)) reportClientIssue("production", "operation_failed");
      setError(caught instanceof Error ? caught.message : "This tool could not complete the operation.");
    } finally { setBusy(false); }
  }
  async function copyResult() {
    if (!result?.text || !navigator.clipboard?.writeText) { setError("Clipboard access is unavailable. Select and copy the result manually."); return; }
    try { await navigator.clipboard.writeText(result.text); }
    catch { setError("The browser did not allow clipboard access. Select and copy the result manually."); }
  }
  function startTimer() {
    const seconds = Math.floor(Number(form.focus || 25) * 60);
    setRemaining(seconds); setRunning(true); setError("");
  }
  const timerLabel = `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`;

  return <>
    <ToolHeader suite={suite} tool={tool} />
    <main className="production-main production-tool-main">
      <section className="production-tool-intro" aria-labelledby="nish1-tool-title"><p className="production-eyebrow">{suite.shortTitle.toUpperCase()} · BROWSER TOOL</p><h1 id="nish1-tool-title">{tool.title}</h1><p>{tool.description}</p></section>
      {alias ? <section className="nish1-alias-panel"><p>{ALIAS_TITLES[experience]}</p><ProductionsExpansionToolContent slug={ALIAS_SLUGS[experience]} /></section> : <section className="nish1-workbench" aria-label={`${tool.shortTitle} workspace`}>
        <div className="nish1-input-panel">
          <div className="nish1-panel-heading"><div><span>{experience.startsWith("api-") ? "BROWSER REQUEST" : "LOCAL WORKSPACE"}</span><h2>Enter your input</h2></div><div className="nish1-panel-tools">{!alias && <button type="button" className="nish1-sample-button" onClick={() => void loadSample()} disabled={busy}>Try sample</button>}{config && <span className="nish1-file-badge">FILE STAYS HERE</span>}</div></div>
          {config && <label className="nish1-file-field"><span>{experience === "pdf-convert" ? form.direction === "images-to-pdf" ? "Choose one or more images" : "Choose a PDF to render" : config.label}</span><input ref={fileInputRef} type="file" accept={experience === "pdf-convert" ? form.direction === "images-to-pdf" ? "image/png,image/jpeg,image/webp" : "application/pdf,.pdf" : config.accept} multiple={Boolean(config.multiple && (experience !== "pdf-convert" || form.direction === "images-to-pdf"))} onChange={event => setFileList([...(event.target.files || [])])} />{fileList.length > 0 && <small>{fileList.map(file => file.name).join(" · ")}</small>}</label>}
          <div className="nish1-fields">{fields.map(field => <ToolField key={field.key} field={field} value={form[field.key]} onChange={setField} />)}</div>
          {experience === "pomodoro-timer" && <div className="nish1-timer" aria-live="polite"><span>FOCUS TIMER</span><strong role="timer">{timerLabel}</strong><div><button type="button" onClick={() => running ? setRunning(false) : remaining ? setRunning(true) : startTimer()}>{running ? "Pause" : remaining ? "Resume" : "Start focus"}</button><button type="button" className="is-secondary" onClick={() => { setRunning(false); setRemaining(0); }}>Reset</button></div></div>}
          {experience.startsWith("api-") && <p className="nish1-warning nish1-data-flow" role="note">{getProductionNetworkDisclosure(experience)}</p>}
          <div className="nish1-actions"><button type="button" onClick={run} disabled={busy}>{busy ? (experience.startsWith("api-") ? "Sending request…" : "Working locally…") : experience.startsWith("api-") ? "Send direct HTTPS request" : "Run tool"}</button><button type="button" className="is-secondary" onClick={() => { setForm({ ...(DEFAULTS[experience] || {}) }); setFileList([]); setResult(null); setError(""); setRunning(false); setRemaining(0); if (fileInputRef.current) fileInputRef.current.value = ""; }}>Reset fields</button></div>
          {experience === "pdf-sign" && <p className="nish1-warning">This adds a visible text mark only. It is not a cryptographic or certificate-backed digital signature.</p>}
          {experience === "background-remover" && <p className="nish1-warning">Color-key removal works best on a flat, evenly colored background. It is not AI subject segmentation.</p>}
          {experience === "pdf-ocr" && <p className="nish1-warning">Selectable PDF text is extracted directly. Scanned-image OCR requires the browser’s experimental TextDetector support.</p>}
          {error && <p className="nish1-message is-error" role="alert">{error}</p>}
        </div>
        <section className="nish1-output-panel" aria-live="polite"><div className="nish1-panel-heading"><div><span>RESULT</span><h2>Review &amp; save</h2></div></div>
          {result ? <>
            {result.previewDataUrl && <img className="nish1-qr-preview" src={result.previewDataUrl} alt="Generated QR code preview" />}
            <textarea className="nish1-result" readOnly value={result.text} aria-label="Tool result" />
            {result.note && <p className="nish1-note">{result.note}</p>}
            <div className="nish1-actions"><button type="button" onClick={copyResult}>Copy result</button>{downloadUrl && <a className="nish1-download" href={downloadUrl} download={result.filename} rel="noopener noreferrer">Download {result.filename}</a>}</div>
          </> : <div className="nish1-empty">Run the tool to see a result. Files and text stay in this browser unless you explicitly send a request from the API Studio.</div>}
        </section>
      </section>}
      <section className="production-howto" aria-labelledby="nish1-guide"><p className="production-eyebrow">QUICK GUIDE</p><h2 id="nish1-guide">How to use {tool.shortTitle}</h2><ol>{tool.guide.map(step => <li key={step}>{step}</li>)}</ol><h3>Frequently asked questions</h3><div className="production-faq-grid">{tool.faqs.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div></section>
    </main>
    <footer className="production-footer"><a href={getProductionPath(suite.slug)}>← {suite.shortTitle}</a><LegalPolicyLinks /><a href="/home/productions">All Productions</a></footer>
  </>;
}
