import { EXPANDED_ROWS_A } from "./nish-devtools-expanded-rows-a.js";
import { EXPANDED_ROWS_B } from "./nish-devtools-expanded-rows-b.js";
import { EXPANDED_ROWS_C } from "./nish-devtools-expanded-rows-c.js";
import { EXPANDED_ROWS_D } from "./nish-devtools-expanded-rows-d.js";
import { EXPANDED_ROWS_E } from "./nish-devtools-expanded-rows-e.js";
import { EXPANDED_CONTROLS_D } from "./nish-devtools-expanded-controls-d.js";
import { EXPANDED_CONTROLS_E } from "./nish-devtools-expanded-controls-e.js";
import { REQUESTED_USER_DEVTOOLS } from "./nish-devtools-user-catalog.js";

const select = (key, label, values, initial = values[0]) => ({ key, label, type: "select", values, initial });
const number = (key, label, initial, min = 0, max = 1_000_000, step = 1) => ({ key, label, type: "number", initial, min, max, step });
const text = (key, label, initial = "") => ({ key, label, type: "text", initial });
const password = (key, label, initial = "") => ({ key, label, type: "password", initial });
const textarea = (key, label, initial = "") => ({ key, label, type: "textarea", initial });
const checkbox = (key, label, initial = false) => ({ key, label, type: "checkbox", initial });
const color = (key, label, initial = "#536dfe") => ({ key, label, type: "color", initial });
const date = (key, label, initial = "") => ({ key, label, type: "date", initial });
const time = (key, label, initial = "09:00") => ({ key, label, type: "time", initial });

const CALCULATOR_CONTROLS = {
  "percent-change-calculator": [number("oldValue", "Starting value", 100), number("newValue", "New value", 125)],
  "percentage-split-calculator": [number("total", "Total amount", 100), number("percentA", "First share (%)", 60, 0, 100, .1)],
  "ratio-simplifier": [number("first", "First integer", 12), number("second", "Second integer", 18)],
  "proportion-solver": [number("a", "A", 2), number("b", "B", 8), number("c", "C", 5), select("unknown", "Solve for", ["D in A:B = C:D", "C in A:B = C:D"], "D in A:B = C:D")],
  "fraction-simplifier": [number("numerator", "Numerator", 42, -100000, 100000), number("denominator", "Denominator", 56, 1, 100000)],
  "fraction-arithmetic-calculator": [number("numeratorA", "First numerator", 1, -10000, 10000), number("denominatorA", "First denominator", 3, 1, 10000), select("operation", "Operation", ["Add", "Subtract", "Multiply", "Divide"]), number("numeratorB", "Second numerator", 1, -10000, 10000), number("denominatorB", "Second denominator", 6, 1, 10000)],
  "average-median-mode-calculator": [textarea("values", "Numbers (comma or space separated)", "8, 12, 12, 19, 24")],
  "weighted-average-calculator": [number("value1", "Value 1", 82), number("weight1", "Weight 1", 40), number("value2", "Value 2", 91), number("weight2", "Weight 2", 60)],
  "standard-deviation-calculator": [textarea("values", "Numbers (comma or space separated)", "4, 7, 7, 9, 10, 12") , select("sample", "Data set", ["Population", "Sample"], "Population")],
  "random-range-generator": [number("minimum", "Minimum (inclusive)", 1, -1_000_000, 1_000_000), number("maximum", "Maximum (inclusive)", 100, -1_000_000, 1_000_000), number("count", "How many numbers", 5, 1, 1000)],
  "tip-and-tax-calculator": [number("bill", "Bill amount", 850, 0, 1_000_000, .01), number("tipPercent", "Tip (%)", 10, 0, 100, .1), number("taxPercent", "Tax (%)", 5, 0, 100, .1)],
  "bill-split-calculator": [number("bill", "Bill amount", 1200, 0, 1_000_000, .01), number("people", "People", 3, 1, 1000), number("tipPercent", "Tip (%)", 10, 0, 100, .1)],
  "discount-price-calculator": [number("price", "Original price", 1500, 0, 100_000_000, .01), number("discountPercent", "Discount (%)", 20, 0, 100, .1)],
  "sales-tax-calculator": [number("price", "Pre-tax price", 1000, 0, 100_000_000, .01), number("taxPercent", "Tax rate (%)", 8, 0, 100, .1)],
  "simple-interest-calculator": [number("principal", "Principal", 10000, 0, 100_000_000, .01), number("annualRate", "Annual rate (%)", 5, 0, 100, .01), number("years", "Years", 3, 0, 100, .1)],
  "compound-interest-calculator": [number("principal", "Starting balance", 10000, 0, 100_000_000, .01), number("annualRate", "Annual rate (%)", 5, 0, 100, .01), number("years", "Years", 10, 0, 100, .1), select("frequency", "Compounding", ["Annually", "Quarterly", "Monthly", "Daily"], "Monthly"), number("monthlyDeposit", "Monthly deposit", 0, 0, 1_000_000, .01)],
  "loan-payment-estimator": [number("principal", "Loan amount", 250000, 0, 100_000_000, .01), number("annualRate", "Annual interest (%)", 6.5, 0, 100, .01), number("years", "Loan term (years)", 5, 1, 50)],
  "mortgage-payment-estimator": [number("principal", "Mortgage amount", 350000, 0, 100_000_000, .01), number("annualRate", "Annual interest (%)", 6.25, 0, 100, .01), number("years", "Term (years)", 30, 1, 50)],
  "savings-goal-planner": [number("goal", "Savings goal", 100000, 0, 100_000_000, .01), number("current", "Already saved", 10000, 0, 100_000_000, .01), number("months", "Months to goal", 12, 1, 600), number("annualRate", "Annual growth (%)", 0, 0, 100, .01)],
  "inflation-adjustment-calculator": [number("amount", "Starting amount", 100, 0, 100_000_000, .01), number("inflationRate", "Annual inflation (%)", 3, -50, 100, .01), number("years", "Years", 10, 0, 200, .1)],
  "markup-margin-calculator": [number("cost", "Cost", 80, 0, 100_000_000, .01), number("markupPercent", "Markup (%)", 25, 0, 1000, .1)],
  "unit-price-comparator": [number("priceA", "Option A price", 5.99, 0, 1_000_000, .01), number("quantityA", "Option A quantity", 500, .001, 1_000_000, .01), number("priceB", "Option B price", 8.49, 0, 1_000_000, .01), number("quantityB", "Option B quantity", 750, .001, 1_000_000, .01)],
  "break-even-calculator": [number("fixedCost", "Fixed costs", 10000, 0, 100_000_000, .01), number("unitPrice", "Price per unit", 25, 0, 1_000_000, .01), number("unitCost", "Variable cost per unit", 12, 0, 1_000_000, .01)],
  "roi-calculator": [number("investment", "Initial investment", 10000, 0, 100_000_000, .01), number("finalValue", "Final value", 12500, 0, 100_000_000, .01), number("otherCosts", "Other costs", 0, 0, 100_000_000, .01)],
  "hourly-salary-converter": [number("hourlyRate", "Hourly rate", 25, 0, 1_000_000, .01), number("hoursPerWeek", "Hours per week", 40, 0, 168, .25), number("weeksPerYear", "Paid weeks per year", 52, 0, 52, .25)],
  "overtime-pay-calculator": [number("hourlyRate", "Hourly rate", 24, 0, 1_000_000, .01), number("regularHours", "Regular hours", 40, 0, 168, .25), number("overtimeHours", "Overtime hours", 5, 0, 168, .25), number("multiplier", "Overtime multiplier", 1.5, 1, 5, .1)],
  "work-hours-calculator": [time("startTime", "Shift starts", "09:00"), time("endTime", "Shift ends", "17:30"), number("breakMinutes", "Unpaid break (minutes)", 30, 0, 720)],
  "time-duration-calculator": [number("hoursA", "First hours", 1, 0, 10000), number("minutesA", "First minutes", 45, 0, 59), number("secondsA", "First seconds", 30, 0, 59), select("operation", "Operation", ["Add", "Subtract"]), number("hoursB", "Second hours", 0, 0, 10000), number("minutesB", "Second minutes", 30, 0, 59), number("secondsB", "Second seconds", 45, 0, 59)],
  "pace-and-split-calculator": [number("distanceKm", "Distance (km)", 5, .01, 10000, .01), number("hours", "Hours", 0, 0, 999), number("minutes", "Minutes", 28, 0, 59), number("seconds", "Seconds", 30, 0, 59)],
  "speed-distance-time-calculator": [number("distance", "Distance", 120, 0, 1_000_000, .01), number("hours", "Travel time (hours)", 2, .001, 10000, .01)],
  "fuel-cost-trip-calculator": [number("distanceKm", "Trip distance (km)", 240, 0, 1_000_000, .1), number("kmPerLiter", "Efficiency (km/L)", 15, .1, 1000, .1), number("fuelPrice", "Fuel price per liter", 100, 0, 1_000_000, .01)],
  "car-trip-cost-estimator": [number("distanceKm", "Trip distance (km)", 450, 0, 1_000_000, .1), number("kmPerLiter", "Efficiency (km/L)", 14, .1, 1000, .1), number("fuelPrice", "Fuel price per liter", 100, 0, 1_000_000, .01), number("tolls", "Tolls and fees", 0, 0, 1_000_000, .01), number("passengers", "People sharing cost", 1, 1, 100)],
  "bmi-calculator": [number("heightCm", "Height (cm)", 170, 50, 250, .1), number("weightKg", "Weight (kg)", 68, 10, 500, .1)],
  "bmr-calculator": [number("age", "Age (years)", 30, 1, 120), number("heightCm", "Height (cm)", 170, 50, 250, .1), number("weightKg", "Weight (kg)", 68, 10, 500, .1), select("formula", "Formula profile", ["Mifflin-St Jeor female", "Mifflin-St Jeor male"], "Mifflin-St Jeor female")],
  "hydration-reminder-estimator": [number("weightKg", "Body weight (kg)", 68, 10, 500, .1), number("activityMinutes", "Active minutes per day", 30, 0, 1440), select("climate", "Climate", ["Mild", "Warm", "Hot"], "Mild")],
  "macro-ratio-calculator": [number("calories", "Daily calories", 2000, 0, 10000), number("proteinPercent", "Protein (%)", 25, 0, 100, .1), number("carbPercent", "Carbohydrates (%)", 45, 0, 100, .1), number("fatPercent", "Fat (%)", 30, 0, 100, .1)],
  "area-volume-calculator": [select("shape", "Shape", ["Rectangle", "Box", "Circle", "Cylinder"], "Rectangle"), number("length", "Length", 8, 0, 1_000_000, .01), number("width", "Width", 5, 0, 1_000_000, .01), number("height", "Height", 3, 0, 1_000_000, .01), number("radius", "Radius", 4, 0, 1_000_000, .01)],
  "triangle-solver": [number("sideA", "First leg", 3, .001, 1_000_000, .01), number("sideB", "Second leg", 4, .001, 1_000_000, .01)],
  "circle-calculator": [number("radius", "Radius", 5, 0, 1_000_000, .01)],
  "room-paint-estimator": [number("roomLength", "Room length (m)", 5, .1, 1000, .1), number("roomWidth", "Room width (m)", 4, .1, 1000, .1), number("roomHeight", "Wall height (m)", 2.8, .1, 1000, .1), number("coats", "Coats of paint", 2, 1, 10), number("coverage", "Coverage (m² per liter)", 10, .1, 1000, .1)],
};

const IMAGE_CONTROLS = {
  "image-crop-studio": [select("aspect", "Crop ratio", ["Free", "Square 1:1", "Landscape 4:3", "Widescreen 16:9", "Portrait 4:5", "Story 9:16"], "Square 1:1"), number("cropX", "Crop left (%)", 10, 0, 90, 1), number("cropY", "Crop top (%)", 10, 0, 90, 1), number("cropWidth", "Crop width (%)", 80, 10, 100, 1), number("cropHeight", "Crop height (%)", 80, 10, 100, 1)],
  "photo-rotation-studio": [select("angle", "Rotation", ["90° clockwise", "180°", "270° clockwise", "Custom angle"], "90° clockwise"), number("customAngle", "Custom angle (degrees)", 0, -360, 360, 1)],
  "image-mirror-studio": [select("axis", "Flip axis", ["Horizontal", "Vertical", "Both"], "Horizontal")],
  "image-grayscale-filter": [number("strength", "Grayscale mix (%)", 100, 0, 100, 1)],
  "image-sepia-filter": [number("strength", "Sepia mix (%)", 75, 0, 100, 1)],
  "image-negative-filter": [number("strength", "Invert mix (%)", 100, 0, 100, 1)],
  "image-pixelation-studio": [number("blockSize", "Pixel block size", 12, 2, 80, 1)],
  "image-posterize-filter": [number("levels", "Tonal levels", 5, 2, 16, 1)],
  "image-hue-shift-studio": [number("hue", "Hue shift (degrees)", 45, -180, 180, 1), number("saturation", "Saturation (%)", 120, 0, 250, 1)],
  "image-tone-adjuster": [number("brightness", "Brightness (%)", 100, 0, 200, 1), number("contrast", "Contrast (%)", 100, 0, 300, 1)],
  "image-saturation-adjuster": [number("saturation", "Saturation (%)", 140, 0, 300, 1)],
  "image-gaussian-blur-studio": [number("blur", "Blur radius (px)", 5, 0, 32, 1)],
  "image-border-designer": [color("borderColor", "Border color", "#ffffff"), number("borderSize", "Border size (px)", 32, 0, 300, 1)],
  "image-rounded-corner-maker": [number("radius", "Corner radius (%)", 12, 0, 50, 1), color("background", "Canvas background", "#ffffff")],
  "image-background-matte": [color("background", "Background color", "#ffffff"), select("fit", "Image fit", ["Contain", "Cover"], "Contain")],
  "image-drop-shadow-maker": [number("blur", "Shadow blur (px)", 24, 0, 100, 1), number("offsetX", "Horizontal offset", 10, -100, 100, 1), number("offsetY", "Vertical offset", 12, -100, 100, 1), color("shadowColor", "Shadow color", "#222222")],
  "image-duotone-studio": [color("shadowColor", "Shadow tone", "#18245b"), color("highlightColor", "Highlight tone", "#f7bd72")],
  "image-halftone-maker": [number("cellSize", "Dot spacing (px)", 8, 2, 32, 1), number("strength", "Dot contrast (%)", 75, 10, 100, 1)],
  "photo-vintage-studio": [number("warmth", "Warmth (%)", 30, 0, 100, 1), number("fade", "Fade (%)", 16, 0, 60, 1), number("grain", "Grain (%)", 8, 0, 40, 1)],
  "photo-sketch-effect": [number("threshold", "Edge threshold", 42, 1, 100, 1), number("strength", "Sketch detail (%)", 70, 10, 100, 1)],
  "photo-film-grain-effect": [number("grain", "Grain amount (%)", 12, 0, 50, 1)],
  "photo-glow-effect": [number("blur", "Glow blur (px)", 12, 1, 48, 1), number("strength", "Glow blend (%)", 30, 0, 100, 1)],
  "image-color-overlay": [color("overlayColor", "Overlay tint", "#5b7cfa"), number("opacity", "Tint opacity (%)", 25, 0, 100, 1)],
  "image-grid-overlay": [number("columns", "Columns", 8, 2, 80, 1), number("rows", "Rows", 8, 2, 80, 1), color("gridColor", "Grid color", "#ffffff"), number("opacity", "Grid opacity (%)", 55, 5, 100, 1)],
  "image-watermark-pattern": [text("watermark", "Watermark text", "SAMPLE"), number("opacity", "Opacity (%)", 28, 5, 80, 1), number("spacing", "Tile spacing (px)", 180, 50, 600, 10)],
  "photo-strip-builder": [number("columns", "Photos per row", 1, 1, 4), number("gap", "Gap (px)", 16, 0, 100), text("caption", "Shared caption", "Summer memories")],
  "polaroid-frame-studio": [text("caption", "Caption", "A good day"), color("frameColor", "Frame color", "#fffdf7"), number("border", "Frame margin (px)", 24, 8, 100)],
  "photo-contact-sheet-maker": [number("columns", "Columns", 3, 1, 8), number("thumbWidth", "Thumbnail width (px)", 240, 80, 1000), checkbox("showNames", "Add file names", true)],
  "image-before-after-reviewer": [select("layout", "Export layout", ["Side by side", "Top and bottom"], "Side by side")],
  "image-transparency-checker": [select("background", "Preview background", ["Light checkerboard", "Dark checkerboard", "White", "Black"], "Light checkerboard")],
  "image-dimensions-inspector": [number("printDpi", "Print resolution (DPI)", 300, 30, 2400)],
  "pixel-art-studio": [number("blockSize", "Pixel size", 12, 2, 64), select("palette", "Palette", ["Original colors", "Retro 16", "Game Boy"], "Retro 16")],
  "aspect-ratio-crop-planner": [select("aspect", "Aspect ratio", ["1:1 Square", "4:3 Landscape", "16:9 Widescreen", "4:5 Portrait", "9:16 Story"], "16:9 Widescreen")],
  "safe-area-overlay-preview": [select("platform", "Canvas preset", ["Video thumbnail", "Square post", "Vertical story"], "Video thumbnail"), number("safePercent", "Safe margin (%)", 8, 2, 20)],
};

const DESIGN_CONTROLS = {
  "color-shades-generator": [color("baseColor", "Base color", "#536dfe"), number("steps", "Shade steps", 7, 3, 15)],
  "color-tint-shade-mixer": [color("baseColor", "Base color", "#536dfe"), number("mix", "White / black mix (%)", 25, 0, 100)],
  "color-harmony-wheel": [color("baseColor", "Base color", "#e65100"), select("harmony", "Harmony", ["Complementary", "Analogous", "Triadic", "Split complementary"], "Complementary")],
  "gradient-palette-maker": [color("startColor", "Start color", "#4169e1"), color("endColor", "End color", "#ff7a59"), number("steps", "Swatch count", 7, 2, 20)],
  "css-color-token-builder": [color("primary", "Primary", "#536dfe"), color("secondary", "Secondary", "#26a69a"), color("accent", "Accent", "#ffab40"), text("prefix", "Token prefix", "brand")],
  "contrast-pair-finder": [color("foreground", "Text color", "#111827"), color("background", "Background color", "#ffffff")],
  "brand-color-planner": [color("primary", "Primary", "#536dfe"), color("secondary", "Secondary", "#26a69a"), color("accent", "Accent", "#ffab40"), color("neutral", "Neutral", "#293241")],
  "design-system-color-scale": [color("baseColor", "Seed color", "#536dfe"), number("steps", "Scale steps", 9, 5, 15)],
  "web-safe-color-browser": [select("family", "Color family", ["Red", "Orange", "Yellow", "Green", "Cyan", "Blue", "Purple", "Gray"], "Blue")],
  "gradient-background-studio": [color("startColor", "Start color", "#536dfe"), color("endColor", "End color", "#9b51e0"), number("angle", "Angle (degrees)", 135, 0, 360), select("gradientType", "Gradient type", ["Linear", "Radial"], "Linear")],
  "pattern-background-designer": [color("patternColor", "Pattern color", "#536dfe"), color("baseColor", "Base color", "#f4f6fb"), number("size", "Pattern size (px)", 24, 6, 120), select("pattern", "Pattern", ["Dots", "Diagonal stripes", "Crosshatch"], "Dots")],
  "typography-scale-planner": [number("baseSize", "Base font size (px)", 16, 8, 32, .5), number("ratio", "Scale ratio", 1.25, 1.05, 2, .01), number("steps", "Heading levels", 6, 3, 10)],
  "font-pairing-preview": [select("headingFont", "Heading font", ["Georgia", "Arial", "Times New Roman", "Trebuchet MS", "system-ui", "monospace"], "Georgia"), select("bodyFont", "Body font", ["Arial", "Georgia", "Verdana", "Trebuchet MS", "system-ui", "monospace"], "Arial")],
  "social-post-resizer": [select("preset", "Post canvas", ["Square 1:1", "Landscape 1.91:1", "Portrait 4:5"], "Square 1:1"), color("background", "Canvas color", "#eff2fa"), text("headline", "Preview headline", "Your post title")],
  "story-canvas-studio": [color("background", "Canvas color", "#34256b"), color("accent", "Accent color", "#ffb84d"), text("headline", "Preview headline", "Your story")],
  "poster-layout-preview": [color("background", "Poster color", "#1c2541"), color("accent", "Accent color", "#f4d35e"), text("headline", "Poster title", "Event title"), text("subheading", "Subtitle", "Date · Place")],
  "presentation-slide-grid": [number("columns", "Columns", 3, 1, 8), number("rows", "Rows", 2, 1, 8), select("ratio", "Slide format", ["16:9 widescreen", "4:3 standard"], "16:9 widescreen")],
  "favicon-svg-maker": [text("initials", "Initials", "N"), color("background", "Background", "#536dfe"), color("foreground", "Text color", "#ffffff"), select("shape", "Shape", ["Rounded square", "Circle", "Square"], "Rounded square")],
  "svg-shape-maker": [select("shape", "Shape", ["Circle", "Rectangle", "Triangle", "Star"], "Circle"), color("fill", "Fill color", "#536dfe"), color("stroke", "Stroke color", "#1c2541"), number("size", "Canvas size (px)", 256, 64, 1024)],
  "svg-icon-composer": [select("icon", "Starter icon", ["Spark", "Check", "Arrow", "Heart", "Play"], "Spark"), color("stroke", "Stroke color", "#202a44"), number("strokeWidth", "Stroke width", 3, 1, 12)],
  "css-grid-playground": [number("columns", "Grid columns", 3, 1, 8), number("gap", "Gap (px)", 12, 0, 48), select("align", "Item alignment", ["stretch", "center", "start", "end"], "stretch")],
  "flexbox-playground": [select("direction", "Direction", ["row", "column", "row-reverse", "column-reverse"], "row"), select("justify", "Justify content", ["flex-start", "center", "space-between", "space-around"], "space-between"), select("align", "Align items", ["stretch", "center", "flex-start", "flex-end"], "center"), checkbox("wrap", "Allow wrapping", true)],
  "css-shadow-builder": [number("blur", "Blur radius (px)", 18, 0, 100), number("spread", "Spread (px)", 0, -30, 60), number("offsetX", "Horizontal offset", 0, -80, 80), number("offsetY", "Vertical offset", 8, -80, 80), color("shadowColor", "Shadow color", "#536dfe")],
  "border-radius-builder": [number("topLeft", "Top left (%)", 24, 0, 100), number("topRight", "Top right (%)", 24, 0, 100), number("bottomRight", "Bottom right (%)", 24, 0, 100), number("bottomLeft", "Bottom left (%)", 24, 0, 100), color("fill", "Shape color", "#536dfe")],
  "css-animation-generator": [number("duration", "Duration (seconds)", 1.2, .1, 12, .1), select("easing", "Timing", ["ease", "linear", "ease-in", "ease-out", "ease-in-out"], "ease"), select("motion", "Motion", ["Fade in", "Slide up", "Scale in", "Spin"], "Fade in")],
  "css-clamp-calculator": [number("minSize", "Minimum size (px)", 16, 1, 200, .1), number("maxSize", "Maximum size (px)", 48, 1, 300, .1), number("minViewport", "Minimum viewport (px)", 360, 200, 3000), number("maxViewport", "Maximum viewport (px)", 1440, 400, 6000)],
};

const MEDIA_CONTROLS = {
  "audio-normalizer": [number("targetDb", "Target peak (dBFS)", -1, -24, 0, .1)],
  "audio-fade-in-editor": [number("fadeSeconds", "Fade-in (seconds)", 2, .1, 30, .1)],
  "audio-fade-out-editor": [number("fadeSeconds", "Fade-out (seconds)", 2, .1, 30, .1)],
  "audio-fade-shape-editor": [number("fadeInSeconds", "Fade-in (seconds)", 1.5, 0, 30, .1), number("fadeOutSeconds", "Fade-out (seconds)", 2, 0, 30, .1)],
  "audio-silence-trimmer": [number("thresholdDb", "Silence threshold (dBFS)", -48, -90, -10, 1), number("paddingMs", "Keep edge padding (ms)", 80, 0, 1000, 10)],
  "audio-noise-gate": [number("thresholdDb", "Gate threshold (dBFS)", -38, -80, -5, 1), number("releaseMs", "Release (ms)", 100, 10, 1000, 10)],
  "audio-declicker": [number("sensitivity", "Repair sensitivity (%)", 55, 5, 95, 1)],
  "audio-stereo-widener": [number("width", "Stereo width (%)", 120, 0, 200, 1)],
  "audio-channel-balance": [number("balance", "Balance (L to R)", 0, -100, 100, 1)],
  "audio-channel-mixer": [select("mixMode", "Output mix", ["Stereo", "Mono"], "Stereo"), number("leftGain", "Left channel gain (%)", 100, 0, 200), number("rightGain", "Right channel gain (%)", 100, 0, 200)],
  "audio-lowpass-filter": [number("cutoffHz", "Cutoff frequency (Hz)", 6000, 80, 20000, 10)],
  "audio-highpass-filter": [number("cutoffHz", "Cutoff frequency (Hz)", 120, 20, 5000, 10)],
  "audio-equalizer": [number("bassDb", "Bass (dB)", 0, -18, 18, .5), number("midDb", "Mid (dB)", 0, -18, 18, .5), number("trebleDb", "Treble (dB)", 0, -18, 18, .5)],
  "audio-echo-delay": [number("delayMs", "Delay (ms)", 240, 30, 1200, 10), number("feedback", "Feedback (%)", 25, 0, 70), number("wetMix", "Effect mix (%)", 25, 0, 100)],
  "audio-room-reverb": [number("roomSize", "Room size (%)", 30, 5, 90), number("wetMix", "Reverb mix (%)", 25, 0, 80)],
  "audio-dynamic-compressor": [number("thresholdDb", "Threshold (dBFS)", -18, -60, 0, 1), number("ratio", "Compression ratio", 3, 1, 20, .5)],
  "audio-peak-limiter": [number("ceilingDb", "Peak ceiling (dBFS)", -1, -18, 0, .1)],
  "audio-tempo-adjuster": [number("speed", "Playback speed", .85, .5, 1.5, .05)],
  "audio-loop-maker": [number("startSeconds", "Start (seconds)", 0, 0, 3600, .1), number("endSeconds", "End (seconds; 0 = end)", 0, 0, 3600, .1), number("repeats", "Repeats", 2, 1, 10)],
  "audio-crossfade-joiner": [number("fadeSeconds", "Crossfade (seconds)", 1.5, 0, 15, .1)],
  "audio-sample-rate-converter": [select("sampleRate", "Output sample rate", ["22050", "32000", "44100", "48000"], "44100")],
  "video-snapshot-sequence": [number("frames", "Frames to capture", 8, 2, 30)],
  "video-aspect-crop-studio": [select("aspect", "Output ratio", ["16:9", "9:16", "1:1", "4:3"], "16:9"), select("position", "Crop position", ["Center", "Top", "Bottom"], "Center")],
  "video-letterbox-preview": [select("aspect", "Canvas ratio", ["16:9", "9:16", "1:1", "4:3"], "16:9"), color("background", "Padding color", "#111111")],
  "video-color-grade-studio": [number("brightness", "Brightness (%)", 100, 50, 160), number("contrast", "Contrast (%)", 110, 50, 200), number("saturation", "Saturation (%)", 115, 0, 250)],
  "video-brightness-studio": [number("brightness", "Brightness (%)", 115, 50, 180)],
  "video-contrast-studio": [number("contrast", "Contrast (%)", 125, 50, 220)],
  "video-mirror-studio": [select("axis", "Flip", ["Horizontal", "Vertical", "Both"], "Horizontal")],
  "video-mosaic-maker": [number("blockSize", "Mosaic block size", 12, 2, 60)],
  "video-fade-transition": [number("fadeInSeconds", "Fade in (seconds)", 1, 0, 10, .1), number("fadeOutSeconds", "Fade out (seconds)", 1, 0, 10, .1)],
  "video-slow-motion-editor": [number("speed", "Playback speed", .5, .1, 1, .05)],
  "video-timelapse-editor": [number("speed", "Playback speed", 2, 1.1, 8, .1)],
  "video-loop-maker": [number("repeats", "Repeat count", 2, 2, 8)],
  "video-picture-in-picture": [number("insetPercent", "Inset size (%)", 32, 15, 55), select("corner", "Inset corner", ["Top right", "Top left", "Bottom right", "Bottom left"], "Bottom right")],
  "video-watermark-overlay": [text("watermark", "Watermark label", "SAMPLE"), color("watermarkColor", "Label color", "#ffffff"), number("opacity", "Opacity (%)", 70, 10, 100)],
  "video-caption-overlay": [text("caption", "Caption text", "Your caption"), color("captionColor", "Text color", "#ffffff"), number("fontSize", "Font size (px)", 32, 12, 80)],
  "video-storyboard-exporter": [number("frames", "Storyboard frames", 8, 2, 20), number("columns", "Contact sheet columns", 4, 1, 8)],
};

const DOCUMENT_CONTROLS = {
  "pdf-page-numberer": [select("position", "Page number position", ["Bottom center", "Bottom right", "Top center"], "Bottom center"), text("prefix", "Prefix", ""), text("suffix", "Suffix", "")],
  "pdf-header-footer-stamper": [text("header", "Header text", ""), text("footer", "Footer text", "Internal copy"), number("fontSize", "Text size (pt)", 10, 6, 32)],
  "pdf-text-watermarker": [text("watermark", "Watermark text", "DRAFT"), number("opacity", "Opacity (%)", 25, 5, 80), number("fontSize", "Text size (pt)", 44, 12, 96)],
  "pdf-selected-page-rotator": [text("pages", "Pages (for example 1,3-5; blank = all)", ""), select("rotation", "Rotate", ["90° clockwise", "180°", "270° clockwise"], "90° clockwise")],
  "pdf-page-deleter": [text("pages", "Pages to remove", "1")],
  "pdf-page-reorder-planner": [text("order", "New page order", "3,1,2")],
  "pdf-page-duplicator": [text("pages", "Pages to duplicate", "1"), number("copies", "Copies per selected page", 1, 1, 20)],
  "pdf-blank-page-inserter": [text("beforePages", "Insert before page numbers", "2,4"), select("pageSize", "Blank page size", ["Match neighboring page", "A4", "Letter"], "Match neighboring page")],
  "pdf-metadata-editor": [text("title", "Document title", ""), text("author", "Author", ""), text("subject", "Subject", ""), text("keywords", "Keywords", "")],
  "pdf-odd-even-rotator": [select("oddRotation", "Odd pages", ["0°", "90°", "180°", "270°"], "0°"), select("evenRotation", "Even pages", ["0°", "90°", "180°", "270°"], "180°")],
  "pdf-booklet-imposer": [select("pageSize", "Paper", ["A4", "Letter"], "A4"), checkbox("addBlank", "Pad to a multiple of four", true)],
  "text-to-pdf-maker": [select("pageSize", "Paper size", ["A4", "Letter", "A5"], "A4"), number("fontSize", "Text size (pt)", 12, 8, 24), number("margin", "Margin (pt)", 48, 12, 120)],
  "markdown-to-printable-pdf": [select("pageSize", "Paper size", ["A4", "Letter"], "A4"), number("fontSize", "Text size (pt)", 11, 8, 22)],
  "receipt-pdf-maker": [text("seller", "Seller name", "Nish Store"), text("customer", "Customer", "Guest"), text("item", "Item", "Purchase"), number("quantity", "Quantity", 1, 1, 10000), number("unitPrice", "Unit price", 500, 0, 10000000, .01), text("currency", "Currency", "INR")],
  "quotation-pdf-maker": [text("business", "Business", "Your business"), text("client", "Client", "Client name"), text("item", "Quoted item", "Service"), number("quantity", "Quantity", 1, 1, 10000), number("unitPrice", "Unit price", 1000, 0, 10000000, .01), number("validDays", "Quote valid (days)", 30, 1, 365)],
  "resume-pdf-builder": [text("name", "Full name", "Alex Morgan"), text("role", "Professional title", "Designer"), textarea("experience", "Experience and achievements", "Recent role\nKey achievement"), textarea("skills", "Skills (comma-separated)", "Research, writing, design")],
  "cover-letter-builder": [text("name", "Your name", "Alex Morgan"), text("company", "Company", "Company name"), text("role", "Role", "Role title"), textarea("body", "Letter body", "I am writing to express my interest in this role.")],
  "meeting-minutes-pdf": [text("meeting", "Meeting title", "Project meeting"), date("date", "Date"), text("attendees", "Attendees", ""), textarea("decisions", "Decisions and action items", "")],
  "checklist-pdf-maker": [text("title", "Checklist title", "My checklist"), textarea("items", "One item per line", "Prepare materials\nReview details\nShare final copy")],
  "packing-slip-pdf-maker": [text("orderId", "Order reference", "ORD-1001"), text("recipient", "Recipient", "Customer"), textarea("items", "Items (one per line)", "Item A — Qty 1")],
  "purchase-order-pdf": [text("orderId", "PO number", "PO-1001"), text("vendor", "Vendor", "Vendor name"), textarea("items", "Items and quantities", "Item A — Qty 1"), text("currency", "Currency", "INR")],
  "expense-report-pdf": [text("employee", "Employee", "Team member"), date("periodStart", "Period starts"), date("periodEnd", "Period ends"), textarea("expenses", "Expenses: date, description, amount per line", "2026-01-01, Travel, 500")],
  "label-sheet-maker": [select("pageSize", "Paper size", ["A4", "Letter"], "A4"), number("columns", "Columns", 3, 1, 6), number("rows", "Rows", 8, 1, 20), textarea("labels", "One label per line", "Sample label")],
  "certificate-pdf-maker": [text("recipient", "Recipient name", "Jordan Lee"), text("award", "Award title", "Certificate of Achievement"), text("issuer", "Issued by", "Nish Productions"), date("date", "Issue date")],
  "printable-calendar-pdf": [select("month", "Month", ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], "January"), number("year", "Year", new Date().getFullYear(), 1900, 2200), checkbox("weekends", "Shade weekends", true)],
  "document-paginator": [select("pageSize", "Page size", ["A4", "Letter", "A5"], "A4"), number("fontSize", "Font size (pt)", 11, 8, 24), number("lineSpacing", "Line spacing", 1.4, 1, 3, .1)],
  "page-margin-planner": [select("pageSize", "Page size", ["A4", "Letter", "A5"], "A4"), number("margin", "Margin (mm)", 20, 0, 60), select("orientation", "Orientation", ["Portrait", "Landscape"], "Portrait")],
  "text-page-break-preview": [number("charactersPerPage", "Approx. characters per page", 2800, 200, 10000, 100), number("fontSize", "Font size (pt)", 11, 8, 24)],
  "reading-log-pdf": [text("reader", "Reader name", ""), number("rows", "Log rows", 18, 5, 40), select("pageSize", "Paper size", ["A4", "Letter"], "A4")],
  "weekly-report-pdf": [text("team", "Team or project", "Project team"), text("week", "Week of", ""), textarea("highlights", "Highlights", ""), textarea("blockers", "Blockers and next steps", "")],
};

const PLANNER_CONTROLS = {
  "daily-planner-board": [date("date", "Plan date"), text("topPriority", "Top priority", "Finish the key task"), number("focusMinutes", "Focus session (minutes)", 50, 10, 180)],
  "weekly-study-timetable": [text("subjects", "Subjects (comma-separated)", "Math, Science, Reading"), number("studyMinutes", "Study minutes per block", 45, 15, 180), select("days", "Study days", ["Weekdays", "Every day", "Weekend only"], "Weekdays")],
  "habit-streak-tracker": [textarea("habits", "Habits (one per line)", "Read\nWalk\nPractice"), checkbox("saveLocally", "Remember this tracker on this device", true)],
  "eisenhower-priority-matrix": [textarea("tasks", "Tasks (one per line)", "Plan next week\nReply to email\nReview draft")],
  "checklist-builder": [text("title", "Checklist name", "My checklist"), textarea("items", "Tasks (one per line)", "First task\nSecond task")],
  "meeting-agenda-planner": [text("meeting", "Meeting title", "Weekly sync"), number("minutes", "Meeting length (minutes)", 45, 5, 480), textarea("topics", "Agenda items (one per line)", "Updates\nDecisions\nNext steps")],
  "project-milestone-map": [text("project", "Project name", "New project"), date("startDate", "Project start date"), textarea("milestones", "Milestones: name | due date (YYYY-MM-DD) | owner", "Kickoff\nPrototype\nReview\nLaunch")],
  "mini-gantt-planner": [date("startDate", "Project start"), textarea("tasks", "Tasks as name, duration-days per line", "Research, 3\nBuild, 7\nReview, 2")],
  "time-block-planner": [time("dayStart", "Day starts", "08:00"), number("blockMinutes", "Block length (minutes)", 30, 10, 180), textarea("blocks", "Activities (one per line)", "Plan\nFocus work\nBreak\nWrap up")],
  "meal-plan-builder": [select("diet", "Plan style", ["Flexible", "Vegetarian", "Vegan", "High-protein"], "Flexible"), textarea("notes", "Foods to include or avoid", "")],
  "workout-week-planner": [select("level", "Activity level", ["Gentle", "Moderate", "Active"], "Moderate"), textarea("activities", "Favorite activities", "Walk, mobility, cycling")],
  "travel-itinerary-planner": [text("destination", "Destination", "Delhi"), date("startDate", "First day"), number("days", "Trip days", 3, 1, 30), textarea("stops", "Places or activities", "")],
  "packing-list-planner": [select("tripType", "Trip type", ["Weekend", "Work", "Beach", "Hiking", "Custom"], "Weekend"), number("days", "Days away", 3, 1, 90), textarea("extras", "Extra items (one per line)", "")],
  "monthly-budget-planner": [number("income", "Monthly income", 60000, 0, 100_000_000, .01), textarea("expenses", "Expense categories as name, amount per line", "Rent, 18000\nFood, 9000\nTravel, 4000")],
  "shift-roster-planner": [date("weekStart", "Week begins"), textarea("staff", "Team members (one per line)", "Alex\nJordan\nSam"), select("shiftLength", "Shift length", ["4 hours", "6 hours", "8 hours", "12 hours"], "8 hours")],
};

const GAME_CONTROLS = {
  "reaction-time-challenge": [number("rounds", "Rounds", 5, 1, 12)],
  "memory-grid-game": [select("gridSize", "Grid size", ["3 × 3", "4 × 4", "5 × 5"], "3 × 3")],
  "number-guessing-game": [number("minimum", "Minimum", 1, 0, 100000), number("maximum", "Maximum", 100, 1, 100000)],
  "dice-tabletop-roller": [number("dice", "Dice count", 2, 1, 20), select("sides", "Sides per die", ["4", "6", "8", "10", "12", "20", "100"], "6")],
  "coin-flip-streak-game": [number("flips", "Flip batch size", 10, 1, 100)],
  "typing-speed-challenge": [number("seconds", "Test length (seconds)", 30, 10, 120)],
  "quick-math-drill": [number("seconds", "Challenge length (seconds)", 30, 10, 120), select("difficulty", "Difficulty", ["Easy", "Medium", "Hard"], "Medium")],
  "random-team-splitter": [number("teamCount", "Number of teams", 2, 2, 20), textarea("participants", "Names (one per line)", "Alex\nJordan\nSam\nTaylor")],
  "bingo-card-generator": [textarea("words", "Optional words (one per line)", ""), number("size", "Grid size", 5, 3, 7)],
  "secret-santa-draw": [textarea("participants", "Participants (one per line)", "Alex\nJordan\nSam\nTaylor")],
};

const SECURITY_CONTROLS = {
  "hmac-generator": [select("algorithm", "Digest algorithm", ["SHA-256", "SHA-384", "SHA-512"], "SHA-256"), password("key", "Secret key (kept in this tab)", "")],
  "secure-token-generator": [number("bytes", "Random bytes", 32, 8, 128), select("encoding", "Output encoding", ["URL-safe Base64", "Hex"], "URL-safe Base64")],
  "passphrase-generator": [number("words", "Word count", 5, 3, 12), text("separator", "Word separator", "-")],
  "uuid-v7-generator": [number("count", "UUIDs to create", 5, 1, 500)],
  "base32-encoder": [select("mode", "Action", ["Encode", "Decode"], "Encode")],
  "base58-encoder": [select("mode", "Action", ["Encode", "Decode"], "Encode")],
  "local-secret-scanner": [select("scan", "Checks", ["Common API tokens", "Private key blocks", "All patterns"], "All patterns")],
  "file-integrity-report": [select("algorithm", "Digest", ["SHA-256", "SHA-384", "SHA-512"], "SHA-256")],
  "file-hash-comparator": [select("algorithm", "Digest", ["SHA-256", "SHA-384", "SHA-512"], "SHA-256")],
  "csp-header-generator": [checkbox("selfOnly", "Use self as the default source", true), checkbox("allowImages", "Allow images from HTTPS", true), checkbox("allowInlineStyles", "Allow inline styles", false), checkbox("allowFrames", "Allow embedded frames", false)],
  "permissions-policy-builder": [checkbox("camera", "Allow camera", false), checkbox("microphone", "Allow microphone", false), checkbox("geolocation", "Allow geolocation", false), checkbox("fullscreen", "Allow fullscreen", true)],
  "password-policy-checker": [number("minLength", "Minimum characters", 14, 8, 128), checkbox("requireUpper", "Require uppercase", true), checkbox("requireDigit", "Require a number", true), checkbox("requireSymbol", "Require a symbol", true)],
  "otp-auth-uri-builder": [text("issuer", "Issuer", "Example"), text("account", "Account label", "user@example.test"), number("digits", "Digits", 6, 6, 8), number("period", "Period (seconds)", 30, 15, 120)],
  "secure-random-byte-generator": [number("bytes", "Byte count", 32, 1, 1024), select("encoding", "Output", ["Hex", "Base64", "Binary"], "Hex")],
};

const FILE_TOOLS = new Set([
  "image-crop-studio", "photo-rotation-studio", "image-mirror-studio", "image-grayscale-filter", "image-sepia-filter", "image-negative-filter", "image-pixelation-studio", "image-posterize-filter", "image-hue-shift-studio", "image-tone-adjuster", "image-saturation-adjuster", "image-gaussian-blur-studio", "image-border-designer", "image-rounded-corner-maker", "image-background-matte", "image-drop-shadow-maker", "image-duotone-studio", "image-halftone-maker", "photo-vintage-studio", "photo-sketch-effect", "photo-film-grain-effect", "photo-glow-effect", "image-color-overlay", "image-grid-overlay", "image-watermark-pattern", "photo-strip-builder", "polaroid-frame-studio", "photo-contact-sheet-maker", "image-before-after-reviewer", "image-transparency-checker", "image-dimensions-inspector", "pixel-art-studio", "aspect-ratio-crop-planner", "safe-area-overlay-preview",
  "pdf-page-counter", "pdf-page-numberer", "pdf-header-footer-stamper", "pdf-text-watermarker", "pdf-selected-page-rotator", "pdf-page-deleter", "pdf-page-reorder-planner", "pdf-page-duplicator", "pdf-blank-page-inserter", "pdf-metadata-editor", "pdf-page-size-report", "pdf-odd-even-rotator", "pdf-booklet-imposer", "pdf-size-estimator", "pdf-page-range-planner", "text-to-pdf-maker", "markdown-to-printable-pdf",
  "audio-waveform-analyzer", "audio-normalizer", "audio-fade-in-editor", "audio-fade-out-editor", "audio-fade-shape-editor", "audio-silence-trimmer", "audio-noise-gate", "audio-declicker", "audio-mono-mixdown", "audio-stereo-widener", "audio-channel-balance", "audio-channel-mixer", "audio-lowpass-filter", "audio-highpass-filter", "audio-equalizer", "audio-echo-delay", "audio-room-reverb", "audio-dynamic-compressor", "audio-peak-limiter", "audio-tempo-adjuster", "audio-loop-maker", "audio-crossfade-joiner", "audio-metadata-inspector", "audio-sample-rate-converter", "audio-loudness-meter", "video-thumbnail-capture", "video-snapshot-sequence", "video-aspect-crop-studio", "video-letterbox-preview", "video-color-grade-studio", "video-grayscale-filter", "video-sepia-filter", "video-brightness-studio", "video-contrast-studio", "video-mirror-studio", "video-mosaic-maker", "video-fade-transition", "video-slow-motion-editor", "video-timelapse-editor", "video-loop-maker", "video-picture-in-picture", "video-side-by-side-layout", "video-watermark-overlay", "video-caption-overlay", "video-storyboard-exporter",
  "file-integrity-report", "file-hash-comparator", "local-image-metadata-report", "file-signature-inspector",
]);

const MULTIPLE_FILES = new Set(["photo-strip-builder", "photo-contact-sheet-maker", "image-before-after-reviewer", "audio-crossfade-joiner", "video-side-by-side-layout", "pdf-merge-order-planner", "file-hash-comparator", "image-collage-grid-maker", "podcast-audiogram-wave-maker", "pdf-merge-split-reorder", "pdf-merge-combine", "images-to-pdf-maker", "photo-collage-grid-builder", "zip-file-extractor-creator"]);
const IMAGE_TOOLS = new Set(EXPANDED_ROWS_A.filter(row => row.category === "Images & Design").map(row => row.slug));
const DESIGN_ONLY = new Set([
  "color-shades-generator", "color-tint-shade-mixer", "color-harmony-wheel", "gradient-palette-maker", "css-color-token-builder", "contrast-pair-finder", "brand-color-planner", "design-system-color-scale", "web-safe-color-browser", "gradient-background-studio", "pattern-background-designer", "typography-scale-planner", "font-pairing-preview", "social-post-resizer", "story-canvas-studio", "poster-layout-preview", "presentation-slide-grid", "favicon-svg-maker", "svg-shape-maker", "svg-icon-composer",
  "css-grid-playground", "flexbox-playground", "css-shadow-builder", "border-radius-builder", "css-animation-generator", "media-query-builder", "css-clamp-calculator",
]);
const SPECIAL_CONTROLS = {
  ...CALCULATOR_CONTROLS, ...IMAGE_CONTROLS, ...DESIGN_CONTROLS, ...MEDIA_CONTROLS, ...EXPANDED_CONTROLS_D, ...EXPANDED_CONTROLS_E,
  ...DOCUMENT_CONTROLS, ...PLANNER_CONTROLS, ...GAME_CONTROLS, ...SECURITY_CONTROLS,
  "text-repeat-generator": [number("count", "Repeat count", 5, 1, 500), text("separator", "Separator", " ")],
  "random-word-picker": [number("count", "Words to pick", 1, 1, 50)],
  "reading-time-estimator": [number("wordsPerMinute", "Reading speed (words/minute)", 220, 80, 800)],
  "line-wrap-formatter": [number("width", "Line width", 72, 10, 300), checkbox("preserveParagraphs", "Keep paragraph breaks", true)],
  "paragraph-splitter": [select("splitBy", "Split paragraphs by", ["Blank lines", "Sentences"], "Blank lines")],
  "line-break-normalizer": [select("lineEnding", "Line endings", ["Unix LF", "Windows CRLF", "Classic Mac CR"], "Unix LF")],
  "markdown-table-builder": [select("delimiter", "Input separator", ["Auto detect", "Comma", "Tab", "Pipe"], "Auto detect"), checkbox("headerRow", "First row is header", true)],
  "numbered-list-formatter": [number("start", "Start at", 1, 0, 1_000_000), select("style", "Number style", ["1.", "1)", "01."], "1.")],
  "template-variable-filler": [textarea("variables", "Variables (name = value per line)", "name = Alex\ncity = Delhi")],
  "character-remapper": [text("from", "Characters to replace", "ae"), text("to", "Replacement characters", "@3")],
  "number-to-words-converter": [select("style", "Number style", ["Cardinal", "Currency amount"], "Cardinal"), text("currency", "Currency name", "rupees")],
  "phone-number-formatter": [select("format", "Format", ["Readable spacing", "Digits only", "International plus"], "Readable spacing"), text("countryCode", "Country code", "+91")],
  "text-citation-formatter": [select("style", "Citation style", ["APA-like", "MLA-like", "Chicago-like"], "APA-like"), text("author", "Author", "Author"), text("title", "Title", "Title"), text("year", "Year", "2026"), text("source", "Source", "Source")],
  "csv-column-selector": [text("columns", "Headers to keep (comma-separated)", "name,email")],
  "csv-delimiter-converter": [select("fromDelimiter", "Current delimiter", ["Auto detect", "Comma", "Tab", "Semicolon", "Pipe"], "Auto detect"), select("toDelimiter", "Convert to", ["Comma", "Tab", "Semicolon", "Pipe"], "Tab")],
  "csv-duplicate-remover": [text("keyColumns", "Key columns (blank = full row)", ""), checkbox("ignoreCase", "Ignore letter case", true)],
  "csv-formula-escaper": [checkbox("protectFormulas", "Prefix formula-like cells with apostrophe", true)],
  "sql-insert-generator": [text("table", "Table name", "records"), number("batchSize", "Rows per statement", 100, 1, 1000)],
  "sql-in-list-builder": [select("quoteStyle", "Value type", ["Text values", "Numbers"], "Text values")],
  "sql-literal-escaper": [select("dialect", "SQL style", ["Standard doubled quote", "MySQL backslash"], "Standard doubled quote")],
  "html-meta-generator": [text("title", "Page title", "Page title"), textarea("description", "Description", "A concise page description."), text("canonical", "Canonical URL", "https://example.test/page")],
  "open-graph-tag-generator": [text("title", "Share title", "A page to share"), textarea("description", "Share description", "A short preview description."), text("image", "Image URL", "https://example.test/preview.png"), text("url", "Page URL", "https://example.test")],
  "robots-txt-builder": [text("userAgent", "User agent", "*"), textarea("allow", "Allowed paths (one per line)", "/"), textarea("disallow", "Blocked paths (one per line)", "/private/")],
  "sitemap-xml-builder": [textarea("urls", "Public URLs (one per line)", "https://example.test/\nhttps://example.test/about"), number("priority", "Priority (0.0–1.0)", .7, 0, 1, .1)],
  "gitignore-builder": [select("preset", "Starter preset", ["Node", "Python", "Unity", "Roblox", "General"], "Node"), textarea("custom", "Additional patterns", "")],
  "semver-bumper": [text("version", "Current version", "1.4.2"), select("part", "Bump", ["Major", "Minor", "Patch"], "Patch")],
  "query-string-builder": [textarea("pairs", "Key=value pairs (one per line)", "q=browser tools\npage=1")],
  "code-line-numberer": [number("start", "First line number", 1, 0, 1_000_000), number("padding", "Number width", 3, 1, 8)],
  "typescript-interface-generator": [text("name", "Interface name", "GeneratedType"), checkbox("optional", "Make properties optional", false)],
  "json-schema-type-generator": [text("name", "Type name", "GeneratedType"), checkbox("optional", "Make properties optional", true)],
  "js-string-escaper": [select("quote", "Quote style", ["Double quote", "Single quote", "Template literal"], "Double quote")],
  "js-regex-literal-builder": [text("flags", "Flags", "gi")],
  "pii-redactor": [checkbox("emails", "Mask email addresses", true), checkbox("phones", "Mask phone-like strings", true), checkbox("numbers", "Mask long digit sequences", true)],
  "credit-card-number-checker": [checkbox("showMask", "Show only masked ending digits", true)],
  "key-fingerprint-inspector": [select("algorithm", "Fingerprint algorithm", ["SHA-256", "SHA-384", "SHA-512"], "SHA-256")],
  "csp-policy-auditor": [textarea("policy", "CSP header (optional if pasted above)", "default-src 'self'; object-src 'none'; base-uri 'self'")],
  "cookie-consent-policy-builder": [checkbox("essential", "Essential cookies", true), checkbox("analytics", "Analytics cookies", false), checkbox("marketing", "Marketing cookies", false), text("siteName", "Site name", "My website")],
};

const WORKSPACE_OVERRIDES = new Map([
  ...[...DESIGN_ONLY].map(slug => [slug, "design"]),
  ["average-median-mode-calculator", "calculator"], ["standard-deviation-calculator", "calculator"],
]);

const ACCEPT_OVERRIDES = new Map([
  ["qr-code-generator-logo", "image/*"], ["favicon-generator-all-sizes", "image/*"],
  ["zip-file-extractor-creator", ".zip,application/zip,*/*"], ["har-http-log-viewer", ".har,application/json,.json"],
]);
const defaultAccept = workspace => ({
  image: "image/*", media: "audio/*,video/*", document: ".pdf,application/pdf,.txt,.md,.csv,.json",
  security: "*/*", device: "*/*", code: ".txt,.md,.json,.csv,.tsv,.html,.xml,.css,.js,.jsx,.ts,.yaml,.yml,.sql,.sh,.lua,.luau,.zip,.har,.pdf",
})[workspace] || ".txt,.md,.json,.csv,.tsv,.html,.xml,.css,.js,.jsx,.ts,.yaml,.yml,.sql,.sh,.lua,.luau";
const defaultExtension = workspace => ({ image: "png", design: "css", media: "wav", document: "pdf", calculator: "txt", planner: "json", game: "txt", device: "json", security: "txt" })[workspace] || "txt";

const OUTPUT_EXTENSIONS = {
  "certificate-award-maker": "pdf", "resume-cv-clean-builder": "pdf", "invoice-receipt-generator": "pdf", "pdf-merge-split-reorder": "pdf", "pdf-watermark-page-numbers": "pdf",
  "citation-apa-mla-builder": "txt", "table-csv-markdown-excel-studio": "csv", "image-exif-metadata-wiper": "png", "image-collage-grid-maker": "png", "mockup-browser-window-framer": "png",
  "color-blindness-simulator": "png", "ascii-braille-image-art": "txt", "base64-image-data-uri-studio": "txt", "qr-art-styled-customizer": "png", "signature-pad-transparent-png": "png", "pixel-art-sprite-editor": "png",
  "mind-map-visual-node": "svg", "math-equation-grapher": "png", "word-cloud-visual-generator": "png", "timeline-infographic-maker": "svg", "comparison-vs-table-card": "png", "flowchart-mermaid-live": "svg", "css-grid-template-area-draw": "css", "css-animation-keyframes-studio": "css", "svg-path-visualizer-optimizer": "svg", "canvas-particle-shader-sandbox": "png", "favicon-app-icon-manifest-pack": "zip",
  "podcast-audiogram-wave-maker": "webm", "voice-recorder-trimmer-local": "wav", "youtube-chapter-timestamp-editor": "txt", "text-to-speech-reader-local": "txt", "websocket-sse-stream-tester": "json", "http-curl-har-inspector": "json", "sqlite-wasm-csv-query": "csv", "docker-compose-visual-builder": "yml", "github-actions-workflow-maker": "yml", "nginx-caddy-config-generator": "conf", "robots-llms-txt-generator": "txt", "jwt-debugger-signer": "txt", "web-crypto-hash-hmac": "txt", "rsa-ecdsa-keypair-generator": "zip", "uuid-ulid-nanoid-generator": "txt",
};

const rawExpandedRows = [...EXPANDED_ROWS_A, ...EXPANDED_ROWS_B, ...EXPANDED_ROWS_C, ...EXPANDED_ROWS_D, ...EXPANDED_ROWS_E, ...REQUESTED_USER_DEVTOOLS];
const lastExpandedRowIndex = new Map();
rawExpandedRows.forEach((row, index) => lastExpandedRowIndex.set(row.slug, index));

export const NISH_DEVTOOLS_EXPANDED = Object.freeze(rawExpandedRows.filter((row, index) => lastExpandedRowIndex.get(row.slug) === index).map(row => {
  const workspace = WORKSPACE_OVERRIDES.get(row.slug) || row.workspace;
  const controls = SPECIAL_CONTROLS[row.slug] || row.controls || [];
  const accept = ACCEPT_OVERRIDES.get(row.slug) || row.accept || defaultAccept(workspace);
  const categoryNotes = {
    "Text & Fonts": "Tip: Review the preview before copying styled text into another app.",
    "Code & Data": "Tip: This tool treats pasted content as data and never executes it.",
    "Images & Design": "Tip: Uploads are read locally; exported copies leave the original file unchanged.",
    "PDF & Documents": "Tip: Keep the source document; this creates a new downloadable copy.",
    "Video & Audio": "Tip: Processing uses browser media APIs and may need a shorter clip on mobile.",
    "Calculators": "Tip: Results are estimates for planning, not financial, medical, or engineering advice.",
    "Privacy & Security": "Tip: Sensitive values stay in this browser tab; avoid using a shared device.",
    "Games & Fun": "Tip: Scores and random picks are generated locally in this tab.",
    "Planning & Productivity": "Tip: Plans are local to this browser and can be exported for safekeeping.",
    "Device Tools": "Tip: Measurements describe this browser and device; they do not change hardware settings.",
    "Video Editing & Motion": "Tip: Media is decoded and processed in this tab. Use short clips on mobile and keep the original file.",
    "Media, Design & Visual Assets": "Tip: Preview the local result before downloading; the original asset is never overwritten.",
    "Everyday Calculators & Text Tools": "Tip: Results are local estimates. Check units and assumptions before relying on a calculation.",
    "Developer & Coding Tools": "Tip: Input is treated as data. Sandboxed expression tools do not access the device or network.",
  }[row.category];
  return Object.freeze({
    ...row,
    notes: row.notes || categoryNotes || "Tip: Review the result before using it elsewhere.",
    workspace,
    processor: row.processor || row.slug,
    extension: OUTPUT_EXTENSIONS[row.slug] || row.extension || defaultExtension(workspace),
    accept,
    multiple: row.multiple === true || MULTIPLE_FILES.has(row.slug),
    capture: row.capture || "",
    interactive: row.interactive || "",
    controls: Object.freeze(controls),
    placeholder: row.placeholder || `${row.title}: add the relevant content or choose a local file to get started.`,
  });
}));

export const EXPANDED_NISH_DEVTOOL_BY_SLUG = new Map(NISH_DEVTOOLS_EXPANDED.map(tool => [tool.slug, tool]));
export const EXPANDED_NISH_DEVTOOL_SLUGS = new Set(NISH_DEVTOOLS_EXPANDED.map(tool => tool.slug));
