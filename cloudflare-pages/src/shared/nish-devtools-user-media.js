import { blobResult, textResult, csvParse, escapeHtml, escapeXml, formatBytes, option } from "./nish-devtools-expanded-utils.js";

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
const safeBase = file => String(file?.name || "media").replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "-").slice(0, 80) || "media";
const needFile = (file, label = "media") => { if (!file) throw new Error(`Choose a local ${label} file first.`); };
const toBlob = (canvas, type = "image/png", quality) => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("The browser could not export this image.")), type, quality));
const hexRgb = value => { const raw = String(value || "#000000").replace(/^#/, ""); const normalized = raw.length === 3 ? [...raw].map(char => char + char).join("") : raw; if (!/^[\da-f]{6}$/i.test(normalized)) return [0, 0, 0]; return [0, 2, 4].map(index => parseInt(normalized.slice(index, index + 2), 16)); };
const rgbHex = (r, g, b) => `#${[r, g, b].map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("")}`;

async function loadImage(file) {
  needFile(file, "image");
  if (typeof createImageBitmap === "function") return createImageBitmap(file);
  const url = URL.createObjectURL(file);
  try { return await new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("The selected image could not be opened.")); image.src = url; }); }
  finally { URL.revokeObjectURL(url); }
}
async function loadImageUrl(url) {
  return new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("The image preview could not be decoded.")); image.src = url; });
}
function canvasResult(canvas, filename, note = "Image rendered locally.") {
  return toBlob(canvas).then(blob => blobResult(blob, filename, "image/png", note, { previewType: "image" }));
}

async function renderImage(file, slug, options = {}) {
  const image = await loadImage(file);
  const sourceWidth = image.width || image.naturalWidth;
  const sourceHeight = image.height || image.naturalHeight;
  let width = clamp(options.width || sourceWidth, 1, 4096);
  let height = clamp(options.height || sourceHeight, 1, 4096);
  let sx = 0, sy = 0, sw = sourceWidth, sh = sourceHeight;
  if (slug === "image-resizer-scaler") {
    if (options.keepAspect !== false && options.keepAspect !== "false") { const scale = Math.min(width / sourceWidth, height / sourceHeight); width = Math.max(1, Math.round(sourceWidth * scale)); height = Math.max(1, Math.round(sourceHeight * scale)); }
  } else {
    width = Math.min(1600, sourceWidth); height = Math.min(1600, sourceHeight); const scale = Math.min(1, 1600 / Math.max(width, height)); width = Math.max(1, Math.round(width * scale)); height = Math.max(1, Math.round(height * scale));
  }
  if (slug === "image-cropper") {
    const xPct = clamp(options.cropX, 0, 45) / 100, yPct = clamp(options.cropY, 0, 45) / 100;
    sx = sourceWidth * xPct; sy = sourceHeight * yPct; sw = sourceWidth * (1 - xPct * 2); sh = sourceHeight * (1 - yPct * 2);
    const ratioMap = { "1:1": 1, "4:3": 4 / 3, "16:9": 16 / 9, "4:5": 4 / 5, "9:16": 9 / 16 };
    const ratio = ratioMap[options.aspect];
    if (ratio) { if (sw / sh > ratio) { const crop = sh * ratio; sx += (sw - crop) / 2; sw = crop; } else { const crop = sw / ratio; sy += (sh - crop) / 2; sh = crop; } }
    width = Math.max(1, Math.round(sw)); height = Math.max(1, Math.round(sh));
  }
  const rotation = slug === "image-rotator-flipper" ? Number.parseInt(String(options.rotation || "0"), 10) || 0 : 0;
  const swap = Math.abs(rotation) % 180 === 90;
  const outWidth = swap ? height : width, outHeight = swap ? width : height;
  const canvas = document.createElement("canvas"); canvas.width = outWidth; canvas.height = outHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas is unavailable in this browser.");
  if (["JPEG", "JPG"].includes(String(options.format).toUpperCase()) || slug === "image-border-shadow-maker") { ctx.fillStyle = options.background || "#ffffff"; ctx.fillRect(0, 0, outWidth, outHeight); }
  if (slug === "image-rotator-flipper") {
    ctx.translate(outWidth / 2, outHeight / 2); ctx.rotate(rotation * Math.PI / 180);
    if (["Horizontal", "Both"].includes(options.flip)) ctx.scale(-1, 1);
    if (["Vertical", "Both"].includes(options.flip)) ctx.scale(1, -1);
    ctx.drawImage(image, sx, sy, sw, sh, -width / 2, -height / 2, width, height);
  } else {
    ctx.imageSmoothingEnabled = slug !== "image-pixelate-tool";
    if (slug === "image-pixelate-tool") {
      const block = clamp(options.blockSize || 12, 2, 80); const mini = document.createElement("canvas"); mini.width = Math.max(1, Math.ceil(outWidth / block)); mini.height = Math.max(1, Math.ceil(outHeight / block));
      const small = mini.getContext("2d"); small.imageSmoothingEnabled = false; small.drawImage(image, sx, sy, sw, sh, 0, 0, mini.width, mini.height); ctx.drawImage(mini, 0, 0, outWidth, outHeight);
    } else {
      const filter = slug === "color-blindness-simulator" ? "grayscale(1)" : "none"; ctx.filter = filter;
      if (slug === "image-border-shadow-maker") { ctx.shadowColor = options.shadowColor || "rgba(0,0,0,.25)"; ctx.shadowBlur = clamp(options.shadow || 16, 0, 80); ctx.shadowOffsetY = Math.round(Number(options.shadow || 16) / 3); }
      ctx.drawImage(image, sx, sy, sw, sh, 0, 0, outWidth, outHeight); ctx.filter = "none"; ctx.shadowColor = "transparent";
    }
  }
  image.close?.();
  if (slug === "image-duotone-filter") {
    const pixels = ctx.getImageData(0, 0, outWidth, outHeight), data = pixels.data, shadows = hexRgb(options.shadowColor || "#14213d"), highlights = hexRgb(options.highlightColor || "#fca311");
    for (let i = 0; i < data.length; i += 4) { const luminance = (data[i] * .2126 + data[i + 1] * .7152 + data[i + 2] * .0722) / 255; for (let channel = 0; channel < 3; channel++) data[i + channel] = shadows[channel] * (1 - luminance) + highlights[channel] * luminance; }
    ctx.putImageData(pixels, 0, 0);
  }
  if (slug === "image-border-shadow-maker") { ctx.strokeStyle = options.borderColor || "#ffffff"; ctx.lineWidth = clamp(options.borderWidth || 20, 0, 160); ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, outWidth - ctx.lineWidth, outHeight - ctx.lineWidth); }
  if (slug === "image-watermark-adder") { ctx.save(); ctx.globalAlpha = clamp(options.opacity ?? 30, 5, 100) / 100; ctx.fillStyle = "#ffffff"; ctx.font = `700 ${Math.max(16, Math.round(outWidth / 18))}px system-ui`; ctx.textAlign = "right"; ctx.shadowColor = "#000000"; ctx.shadowBlur = 4; ctx.fillText(String(options.watermark || "SAMPLE").slice(0, 60), outWidth - 18, outHeight - 20); ctx.restore(); }
  if (slug === "meme-caption-builder") {
    const top = String(options.topText || "").toUpperCase().slice(0, 80), bottom = String(options.bottomText || "").toUpperCase().slice(0, 80); ctx.font = `900 ${Math.max(18, Math.round(outWidth / 14))}px Impact, system-ui`; ctx.textAlign = "center"; ctx.lineWidth = Math.max(2, outWidth / 160); ctx.strokeStyle = "#000"; ctx.fillStyle = "#fff";
    for (const [caption, y] of [[top, Math.max(28, outWidth / 14)], [bottom, outHeight - 20]]) { if (!caption) continue; ctx.strokeText(caption, outWidth / 2, y, outWidth - 24); ctx.fillText(caption, outWidth / 2, y, outWidth - 24); }
  }
  if (slug === "device-frame-styler" || slug === "polaroid-frame-maker") {
    const padding = Math.max(24, Math.round(outWidth * .06)), footer = slug === "polaroid-frame-maker" ? Math.max(100, Math.round(outWidth * .18)) : padding;
    const frame = document.createElement("canvas"); frame.width = outWidth + padding * 2; frame.height = outHeight + padding * 2 + footer; const fctx = frame.getContext("2d");
    fctx.fillStyle = slug === "polaroid-frame-maker" ? (options.frameColor || "#fffdf8") : (options.frameColor || "#172033"); fctx.beginPath(); fctx.roundRect(0, 0, frame.width, frame.height, slug === "device-frame-styler" ? 36 : 0); fctx.fill();
    fctx.drawImage(canvas, padding, padding, outWidth, outHeight);
    if (slug === "polaroid-frame-maker") { fctx.fillStyle = "#272a31"; fctx.font = `24px cursive`; fctx.textAlign = "center"; fctx.fillText(String(options.caption || "A little memory").slice(0, 80), frame.width / 2, frame.height - footer / 2, frame.width - 32); }
    return canvasResult(frame, `${safeBase(file)}-${slug}.png`, "Framed local image.");
  }
  const format = slug === "image-format-converter" ? String(options.format || "PNG").toUpperCase() : slug === "image-compressor" ? String(options.format || "WebP").toUpperCase() : "PNG";
  const mime = format === "JPEG" || format === "JPG" ? "image/jpeg" : format === "WEBP" ? "image/webp" : "image/png";
  const blob = await toBlob(canvas, mime, clamp(options.quality ?? 85, 10, 100) / 100);
  const extension = mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png";
  return blobResult(blob, `${safeBase(file)}-${slug}.${extension}`, mime, `${outWidth} × ${outHeight}px · ${formatBytes(file.size)} → ${formatBytes(blob.size)}`, { previewType: "image" });
}

async function imageMetadata(file) {
  const image = await loadImage(file); const width = image.width || image.naturalWidth, height = image.height || image.naturalHeight; image.close?.();
  return { filename: file.name || "image", mimeType: file.type || "unknown", bytes: file.size || 0, width, height, aspectRatio: Number((width / height).toFixed(5)), transparent: file.type === "image/png" || file.type === "image/webp" ? "may include alpha" : "not detected" };
}

async function imagePalette(file) {
  const image = await loadImage(file), width = Math.min(160, image.width || image.naturalWidth), height = Math.min(160, image.height || image.naturalHeight); const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height; canvas.getContext("2d", { willReadFrequently: true }).drawImage(image, 0, 0, width, height); image.close?.();
  const counts = new Map(), data = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  for (let i = 0; i < data.length; i += 16) { const key = rgbHex(Math.round(data[i] / 32) * 32, Math.round(data[i + 1] / 32) * 32, Math.round(data[i + 2] / 32) * 32); counts.set(key, (counts.get(key) || 0) + 1); }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([hex, pixels]) => ({ hex, pixels }));
}

async function imageCollage(files, options) {
  if (!files.length) throw new Error("Choose two or more images for a collage.");
  const images = await Promise.all(files.slice(0, 30).map(loadImage)); const columns = clamp(options.columns || 2, 1, 6), gap = clamp(options.gap || 16, 0, 100); const cellW = clamp(options.cellWidth || 320, 64, 1200), cellH = clamp(options.cellHeight || 220, 64, 1200); const rows = Math.ceil(images.length / columns);
  const canvas = document.createElement("canvas"); canvas.width = columns * cellW + (columns + 1) * gap; canvas.height = rows * cellH + (rows + 1) * gap; const ctx = canvas.getContext("2d"); ctx.fillStyle = options.background || "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  images.forEach((image, index) => { const x = gap + (index % columns) * (cellW + gap), y = gap + Math.floor(index / columns) * (cellH + gap), scale = Math.min(cellW / image.width, cellH / image.height), w = image.width * scale, h = image.height * scale; ctx.drawImage(image, x + (cellW - w) / 2, y + (cellH - h) / 2, w, h); image.close?.(); });
  return canvasResult(canvas, "image-collage.png", `Combined ${images.length} images locally.`);
}

async function spriteSheet(files, options) {
  if (!files.length) throw new Error("Choose at least one sprite image."); const images = await Promise.all(files.slice(0, 100).map(loadImage)); const columns = clamp(options.columns || 4, 1, 16), cellW = clamp(options.cellWidth || 128, 16, 1024), cellH = clamp(options.cellHeight || 128, 16, 1024), gap = clamp(options.gap || 0, 0, 64), rows = Math.ceil(images.length / columns);
  const canvas = document.createElement("canvas"); canvas.width = columns * cellW + (columns + 1) * gap; canvas.height = rows * cellH + (rows + 1) * gap; const ctx = canvas.getContext("2d"); const frames = [];
  images.forEach((image, index) => { const x = gap + (index % columns) * (cellW + gap), y = gap + Math.floor(index / columns) * (cellH + gap); ctx.drawImage(image, x, y, cellW, cellH); frames.push({ filename: files[index].name, x, y, width: cellW, height: cellH }); image.close?.(); });
  const png = await toBlob(canvas); const report = textResult(JSON.stringify({ image: "sprites.png", columns, rows, frames }, null, 2), "sprite-frames.json", "application/json", { previewType: "text" }); report.artifacts = [{ filename: "sprites.png", mediaType: "image/png", blob: png }]; return report;
}

function svgDocument(width, height, content, background = "") { return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${background ? `<rect width="100%" height="100%" fill="${escapeXml(background)}"/>` : ""}${content}</svg>`; }
function normalizeSvg(source) {
  let svg = String(source || "").replace(/<\?xml[^>]*\?>/gi, "").replace(/<!DOCTYPE[\s\S]*?>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  if (!/<svg\b/i.test(svg)) throw new Error("Paste a complete SVG document or upload an .svg file.");
  svg = svg.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "").replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject\s*>/gi, "");
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/(?:href|xlink:href)\s*=\s*(["'])\s*(?:https?:|data:|javascript:)[\s\S]*?\1/gi, "").replace(/url\(\s*["']?(?:https?:|data:|javascript:)[^)]+\)/gi, "none");
  if (svg.length > 200_000) throw new Error("SVG input is limited to 200,000 characters.");
  return svg.replace(/>\s+</g, "><").trim();
}
async function svgToPng(source, width, background = "") {
  const svg = normalizeSvg(source); const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" }); const url = URL.createObjectURL(blob);
  try { const image = await loadImageUrl(url); const canvas = document.createElement("canvas"); const aspect = (image.width || 1) / (image.height || 1); canvas.width = clamp(width, 16, 4096); canvas.height = Math.max(16, Math.round(canvas.width / aspect)); const ctx = canvas.getContext("2d"); if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height); } ctx.drawImage(image, 0, 0, canvas.width, canvas.height); return canvas; }
  finally { URL.revokeObjectURL(url); }
}

function makeSvgForDesign(slug, input, options) {
  const w = clamp(options.width || 800, 100, 4096), h = clamp(options.height || 500, 80, 4096); const primary = options.primary || "#536dfe", background = options.background || "#ffffff"; const label = escapeXml(input.trim() || options.label || "Nish DevTools");
  if (slug === "svg-blob-wave-generator") { const points = Array.from({ length: 12 }, (_, i) => `${Math.round(i * w / 11)},${Math.round(h / 2 + Math.sin(i * 1.1) * h * .24)}`).join(" "); return svgDocument(w, h, `<path d="M0 ${h * .52} Q${w * .24} ${h * .08} ${w * .5} ${h * .5} T${w} ${h * .48} V${h} H0Z" fill="${escapeXml(primary)}"/><path d="M0 ${h * .65} Q${w * .24} ${h * .15} ${w * .54} ${h * .64} T${w} ${h * .6} V${h} H0Z" fill="${escapeXml(options.endColor || "#20bfa9")}" opacity=".75"/><polyline points="${points}" fill="none" stroke="${escapeXml(background)}" stroke-width="3" opacity=".65"/></svg>`, background); }
  if (slug === "svg-pattern-maker") { const size = clamp(options.cellSize || 36, 4, 240); return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="100%" height="100%" fill="${escapeXml(background)}"/><circle cx="${size / 2}" cy="${size / 2}" r="${size / 5}" fill="${escapeXml(primary)}"/></svg>`; }
  if (slug === "avatar-monogram-maker") return svgDocument(512, 512, `<circle cx="256" cy="256" r="248" fill="${escapeXml(primary)}"/><text x="256" y="330" text-anchor="middle" font-family="system-ui,sans-serif" font-size="190" font-weight="800" fill="${escapeXml(options.background || "#ffffff")}">${escapeXml(options.initials || label.slice(0, 2))}</text>`);
  if (slug === "svg-badge-builder") return svgDocument(520, 100, `<rect width="520" height="100" rx="22" fill="${escapeXml(primary)}"/><text x="24" y="63" font-family="system-ui,sans-serif" font-size="30" fill="#fff">${escapeXml(options.label || "STATUS")}</text><rect x="300" width="220" height="100" rx="22" fill="${escapeXml(options.background || "#22c55e")}"/><text x="410" y="63" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="30" fill="#fff">${escapeXml(options.value || "READY")}</text>`);
  if (slug === "svg-bar-chart-maker" || slug === "svg-donut-chart-maker") {
    const labels = String(options.labels || input || "Alpha\nBeta\nGamma").split(/\r?\n/).filter(Boolean).slice(0, 12), values = String(options.values || "12\n19\n8").split(/\r?\n/).map(Number), max = Math.max(1, ...values.map(value => Number.isFinite(value) ? value : 0));
    if (slug === "svg-bar-chart-maker") return svgDocument(w, h, labels.map((name, index) => { const value = Math.max(0, Number(values[index]) || 0), barW = (w - 180) / Math.max(1, labels.length); const y = 42 + index * Math.min(36, (h - 60) / labels.length); return `<text x="8" y="${y + 20}" font-family="system-ui" font-size="14" fill="#1f2937">${escapeXml(name)}</text><rect x="130" y="${y}" width="${(w - 170) * value / max}" height="24" rx="5" fill="${escapeXml(primary)}"/><text x="${135 + (w - 170) * value / max}" y="${y + 18}" font-family="system-ui" font-size="13" fill="#1f2937">${value}</text>`; }).join(""), background);
    const colors = [primary, "#20bfa9", "#f59e0b", "#ef476f", "#8b5cf6", "#0ea5e9"]; const total = values.reduce((sum, value) => sum + Math.max(0, Number(value) || 0), 0) || 1; let offset = 0;
    const slices = labels.map((name, index) => { const value = Math.max(0, Number(values[index]) || 0), portion = value / total, dash = portion * 565; const segment = `<circle cx="220" cy="220" r="90" fill="none" stroke="${colors[index % colors.length]}" stroke-width="44" stroke-dasharray="${dash} ${565 - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 220 220)"/>`; offset += dash; return segment + `<text x="380" y="${55 + index * 32}" font-family="system-ui" font-size="16" fill="#1f2937">${escapeXml(name)}: ${value}</text>`; }).join("");
    return svgDocument(520, 460, `<rect width="100%" height="100%" fill="${escapeXml(background)}"/>${slices}`);
  }
  if (slug === "flowchart-node-sketcher") { const nodes = String(options.nodes || input || "Start\nReview\nFinish").split(/\r?\n/).map(value => value.trim()).filter(Boolean).slice(0, 12); return svgDocument(w, Math.max(h, nodes.length * 100), nodes.map((name, index) => { const x = w / 2 - 120, y = 24 + index * 86; return `${index ? `<path d="M${w / 2} ${y - 12}v12" stroke="#64748b" stroke-width="3"/><path d="M${w / 2 - 5} ${y + 2}l5 8 5-8" fill="none" stroke="#64748b"/>` : ""}<rect x="${x}" y="${y}" width="240" height="58" rx="12" fill="${escapeXml(background)}" stroke="${escapeXml(primary)}" stroke-width="3"/><text x="${w / 2}" y="${y + 36}" text-anchor="middle" font-family="system-ui" font-size="18" fill="#172033">${escapeXml(name)}</text>`; }).join("")); }
  if (slug === "css-gradient-generator") { const css = `background: linear-gradient(${clamp(options.angle ?? 135, 0, 360)}deg, ${primary}, ${options.endColor || "#20bfa9"});`; return css; }
  if (slug === "mesh-noise-bg-generator") return svgDocument(w, h, `<defs><radialGradient id="a" cx="18%" cy="22%" r="72%"><stop offset="0%" stop-color="${escapeXml(primary)}"/><stop offset="100%" stop-color="${escapeXml(primary)}" stop-opacity="0"/></radialGradient><radialGradient id="b" cx="82%" cy="74%" r="70%"><stop offset="0%" stop-color="${escapeXml(options.endColor || "#20bfa9")}"/><stop offset="100%" stop-color="${escapeXml(options.endColor || "#20bfa9")}" stop-opacity="0"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#a)"/><rect width="100%" height="100%" fill="url(#b)"/>`, background);
  return "";
}

async function makeQrCode(input, options) {
  const value = String(input || options.value || options.label || "").trim(); if (!value) throw new Error("Enter text or a URL for the QR code.");
  const module = await import("qrcode"), QR = module.default || module; const size = clamp(options.size || 512, 128, 2048);
  if (String(options.format || "PNG").toUpperCase() === "SVG") return blobResult(new Blob([await QR.toString(value, { type: "svg", width: size, margin: 3, color: { dark: options.foreground || "#111827", light: options.background || "#ffffff" } })], { type: "image/svg+xml" }), "qr-code.svg", "image/svg+xml", "Local QR code. Scan-test before printing.", { previewType: "image" });
  const canvas = document.createElement("canvas"); await QR.toCanvas(canvas, value, { width: size, margin: 3, color: { dark: options.foreground || "#111827", light: options.background || "#ffffff" } }); return canvasResult(canvas, "qr-code.png", "Generated locally.");
}

async function makeIcons(file) {
  const image = await loadImage(file); const { zipSync } = await import("fflate"); const entries = {};
  for (const size of [16, 32, 48, 180, 192, 512]) { const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size; const ctx = canvas.getContext("2d"); const scale = Math.min(size / image.width, size / image.height); const w = image.width * scale, h = image.height * scale; ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h); const blob = await toBlob(canvas); entries[`icon-${size}.png`] = new Uint8Array(await blob.arrayBuffer()); }
  image.close?.(); const zipped = zipSync(entries, { level: 5 }); return blobResult(new Blob([zipped], { type: "application/zip" }), "app-icons.zip", "application/zip", "Created 16, 32, 48, 180, 192, and 512px local app icons.", { previewType: "text" });
}

async function generateImageResult(slug, files, input, options) {
  const file = files[0];
  if (["image-resizer-scaler", "image-cropper", "image-format-converter", "image-compressor", "image-rotator-flipper", "image-border-shadow-maker", "image-pixelate-tool", "image-duotone-filter", "image-watermark-adder", "meme-caption-builder", "device-frame-styler", "polaroid-frame-maker"].includes(slug)) return renderImage(file, slug, options);
  if (slug === "image-collage-maker") return imageCollage(files, options);
  if (slug === "image-color-picker") { const meta = await imageMetadata(file), image = await loadImage(file); const canvas = document.createElement("canvas"); canvas.width = image.width || image.naturalWidth; canvas.height = image.height || image.naturalHeight; canvas.getContext("2d", { willReadFrequently: true }).drawImage(image, 0, 0); image.close?.(); const x = clamp(options.x ?? Math.floor(canvas.width / 2), 0, canvas.width - 1), y = clamp(options.y ?? Math.floor(canvas.height / 2), 0, canvas.height - 1), data = canvas.getContext("2d", { willReadFrequently: true }).getImageData(x, y, 1, 1).data; return textResult(JSON.stringify({ ...meta, sample: { x, y, rgba: [...data], hex: rgbHex(data[0], data[1], data[2]) } }, null, 2), "image-color.json", "application/json"); }
  if (slug === "image-palette-extractor") return textResult(JSON.stringify({ file: file?.name, palette: await imagePalette(file) }, null, 2), "image-palette.json", "application/json");
  if (["image-info-inspector", "color-blindness-simulator"].includes(slug)) { if (slug === "image-info-inspector") return textResult(JSON.stringify(await imageMetadata(file), null, 2), "image-info.json", "application/json"); return renderImage(file, "color-blindness-simulator", options); }
  if (slug === "base64-image-converter") { if (file) { const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ""; for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768)); const encoded = btoa(binary); const data = `data:${file.type || "application/octet-stream"};base64,${encoded}`; return textResult(data, "image-data-uri.txt"); } const match = String(input).match(/^data:(image\/[\w.+-]+);base64,([\s\S]+)$/i); if (!match) throw new Error("Upload an image to encode or paste an image data URI to inspect."); return textResult(JSON.stringify({ mediaType: match[1], base64Characters: match[2].length, estimatedBytes: Math.floor(match[2].length * .75) }, null, 2), "image-data-uri-info.json", "application/json"); }
  if (slug === "data-uri-generator") { if (file) { const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ""; for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768)); return textResult(`data:${file.type || "application/octet-stream"};base64,${btoa(binary)}`, "data-uri.txt"); } const mime = String(options.mimeType || "text/plain;charset=utf-8"); return textResult(`data:${mime},${encodeURIComponent(input || "")}`, "data-uri.txt"); }
  if (slug === "favicon-app-icon-generator") return makeIcons(file);
  if (["svg-formatter-cleaner", "svg-optimizer", "svg-to-raster-converter"].includes(slug)) { const source = file ? await file.text() : input; const svg = normalizeSvg(source); if (slug === "svg-to-raster-converter") return canvasResult(await svgToPng(svg, options.width || 1200, options.background || ""), "converted-svg.png", "Rasterized from sanitized SVG."); return textResult(slug === "svg-optimizer" ? svg.replace(/\s{2,}/g, " ").replace(/\s*(=|>|<)\s*/g, "$1") : svg.replace(/></g, ">\n<"), `${slug}.svg`, "image/svg+xml;charset=utf-8", { previewType: "image" }); }
  if (slug === "qr-code-generator") return makeQrCode(input, options);
  if (slug === "barcode-generator") { const value = String(input || options.value || "1234567890").trim().toUpperCase(); if (!/^[0-9A-Z .\-$\/+%]+$/.test(value)) throw new Error("Code 39 barcodes support uppercase letters, digits, spaces, and . - $ / + % only."); const patterns = { 0:"nnnwwnwnn",1:"wnnwnnnnw",2:"nnwwnnnnw",3:"wnwwnnnnn",4:"nnnwwnnnw",5:"wnnwwnnnn",6:"nnwwwnnnn",7:"nnnwnnwnw",8:"wnnwnnwnn",9:"nnwwnnwnn",A:"wnnnnwnnw",B:"nnwnnwnnw",C:"wnwnnwnnn",D:"nnnnwwnnw",E:"wnnnwwnnn",F:"nnwnwwnnn",G:"nnnnnwwnw",H:"wnnnnwwnn",I:"nnwnnwwnn",J:"nnnnwwwnn",K:"wnnnnnnww",L:"nnwnnnnww",M:"wnwnnnnwn",N:"nnnnwnnww",O:"wnnnwnnwn",P:"nnwnwnnwn",Q:"nnnnnnwww",R:"wnnnnnwwn",S:"nnwnnnwwn",T:"nnnnwnwwn",U:"wwnnnnnnw",V:"nwwnnnnnw",W:"wwwnnnnnn",X:"nwnnwnnnw",Y:"wwnnwnnnn",Z:"nwwnwnnnn","-":"nwnnnnwnw",".":"wwnnnnwnn"," ":"nwwnnnwnn","$":"nwnwnwnnn","/":"nwnwnnnwn","+":"nwnnnwnwn","%":"nnnwnwnwn","*":"nwnnwnwnn" }; const chars = `*${value}*`, unit = 3, height = 130; let x = 20, bars = ""; for (const char of chars) { const pattern = patterns[char]; if (!pattern) continue; for (let i = 0; i < pattern.length; i++) { const width = (pattern[i] === "w" ? 3 : 1) * unit; if (i % 2 === 0) bars += `<rect x="${x}" y="10" width="${width}" height="${height}"/>`; x += width; } x += unit; } const svg = svgDocument(x + 20, 180, `<g fill="#111">${bars}</g><text x="${(x + 20) / 2}" y="165" text-anchor="middle" font-family="monospace" font-size="18">${escapeXml(value)}</text>`); return blobResult(new Blob([svg], { type: "image/svg+xml" }), "barcode.svg", "image/svg+xml", "Code 39 barcode generated locally.", { previewType: "image" }); }
  if (["svg-blob-wave-generator", "svg-pattern-maker", "avatar-monogram-maker", "svg-badge-builder", "svg-bar-chart-maker", "svg-donut-chart-maker", "flowchart-node-sketcher", "css-gradient-generator", "mesh-noise-bg-generator"].includes(slug)) { const content = makeSvgForDesign(slug, input, options); if (slug === "css-gradient-generator") return textResult(content, `${slug}.css`, "text/css;charset=utf-8"); return blobResult(new Blob([content], { type: "image/svg+xml;charset=utf-8" }), `${slug}.svg`, "image/svg+xml;charset=utf-8", "Editable vector asset generated locally.", { previewType: "image" }); }
  if (slug === "css-text-styler") { const css = `.text-style {\n  color: ${options.textColor || "#1d2b53"};\n  font-size: ${clamp(options.fontSize || 32, 8, 160)}px;\n  font-weight: ${clamp(options.fontWeight || 700, 100, 900)};\n  letter-spacing: ${Number(options.letterSpacing || 0)}px;\n  text-shadow: ${Number(options.shadowX || 0)}px ${Number(options.shadowY || 2)}px ${Number(options.shadowBlur || 4)}px ${options.shadowColor || "#00000066"};\n}`; return textResult(css, "text-style.css", "text/css;charset=utf-8"); }
  if (slug === "css-box-shadow-generator") return textResult(`box-shadow: ${Number(options.offsetX || 0)}px ${Number(options.offsetY || 12)}px ${clamp(options.blur || 28, 0, 120)}px ${Number(options.spread || 0)}px ${options.shadowColor || "#00000044"};`, "box-shadow.css", "text/css;charset=utf-8");
  if (slug === "glass-neumorphism-styler") { const style = options.style === "Neumorphism" ? `box-shadow: 9px 9px 18px #b8c0d0, -9px -9px 18px #ffffff; background: ${options.surface || "#e9eef9"};` : `background: ${options.surface || "rgba(255,255,255,.24)"}; backdrop-filter: blur(${clamp(options.blur || 18, 0, 48)}px); border: 1px solid rgba(255,255,255,.4);`; return textResult(`.card {\n  ${style}\n  border-radius: ${clamp(options.radius || 20, 0, 80)}px;\n}`, "glass-card.css", "text/css;charset=utf-8"); }
  if (slug === "type-scale-calculator") { const base = Number(options.baseSize || 16), ratio = Number(options.ratio || 1.25), steps = clamp(options.steps || 5, 1, 10); return textResult(JSON.stringify({ basePx: base, ratio, scale: Array.from({ length: steps * 2 + 1 }, (_, index) => { const step = index - steps, px = base * ratio ** step; return { step, rem: `${(px / 16).toFixed(3)}rem`, px: Number(px.toFixed(2)) }; }) }, null, 2), "type-scale.json", "application/json"); }
  if (slug === "print-dpi-calculator") { const dpi = Math.max(1, Number(options.dpi || 300)); return textResult(JSON.stringify({ pixels: { width: Number(options.width || 2400), height: Number(options.height || 3000) }, dpi, printInches: { width: Number((Number(options.width || 2400) / dpi).toFixed(2)), height: Number((Number(options.height || 3000) / dpi).toFixed(2)) } }, null, 2), "print-dimensions.json", "application/json"); }
  if (slug === "social-banner-size-guide") { const sizes = { YouTube: [2560, 1440], X: [1500, 500], Facebook: [820, 312], LinkedIn: [1584, 396], Discord: [960, 540] }, [width, height] = sizes[options.platform] || sizes.YouTube; return textResult(JSON.stringify({ platform: options.platform || "YouTube", width, height, safeArea: "Keep important text and marks centered; platform crops can vary by device." }, null, 2), "banner-size-guide.json", "application/json"); }
  if (slug === "image-collage-maker") return imageCollage(files, options);
  if (slug === "sprite-sheet-packer") return spriteSheet(files, options);
  if (slug === "panorama-image-slicer") { needFile(file, "panorama image"); const source = await loadImage(file); const count = clamp(options.slices || 3, 2, 12), overlap = clamp(options.overlap || 0, 0, 100), width = source.width || source.naturalWidth, height = source.height || source.naturalHeight, sliceWidth = Math.ceil(width / count); const { zipSync } = await import("fflate"), items = {}; for (let index = 0; index < count; index++) { const left = Math.max(0, index * sliceWidth - (index ? overlap : 0)), right = Math.min(width, (index + 1) * sliceWidth + (index < count - 1 ? overlap : 0)); const canvas = document.createElement("canvas"); canvas.width = right - left; canvas.height = height; canvas.getContext("2d").drawImage(source, left, 0, right - left, height, 0, 0, canvas.width, height); const blob = await toBlob(canvas); items[`slice-${String(index + 1).padStart(2, "0")}.png`] = new Uint8Array(await blob.arrayBuffer()); } source.close?.(); const zip = zipSync(items, { level: 5 }); return blobResult(new Blob([zip], { type: "application/zip" }), "panorama-slices.zip", "application/zip", `Created ${count} panorama slices.`, { previewType: "text" }); }
  if (slug === "invoice-layout-designer") { const svg = svgDocument(840, 1188, `<text x="64" y="85" font-family="system-ui" font-size="26" fill="#172033">${escapeXml(options.business || "YOUR BUSINESS")}</text><text x="64" y="150" font-family="system-ui" font-size="42" font-weight="800" fill="${escapeXml(options.primary || "#536dfe")}">INVOICE</text><text x="64" y="210" font-family="system-ui" font-size="17" fill="#475569">${escapeXml(options.customer || "Customer")}</text><line x1="64" y1="260" x2="776" y2="260" stroke="#94a3b8"/><text x="64" y="315" font-family="system-ui" font-size="16" fill="#172033">Description</text><text x="650" y="315" font-family="system-ui" font-size="16" fill="#172033">Amount</text><line x1="64" y1="340" x2="776" y2="340" stroke="#cbd5e1"/><text x="64" y="390" font-family="system-ui" font-size="15" fill="#334155">${escapeXml(options.item || input || "Service")}</text><text x="650" y="390" font-family="system-ui" font-size="15" fill="#334155">${escapeXml(options.amount || "$0.00")}</text><text x="570" y="510" font-family="system-ui" font-size="22" font-weight="700" fill="#172033">TOTAL</text><text x="650" y="555" font-family="system-ui" font-size="28" font-weight="800" fill="${escapeXml(options.primary || "#536dfe")}">${escapeXml(options.amount || "$0.00")}</text>`); return blobResult(new Blob([svg], { type: "image/svg+xml" }), "invoice-layout.svg", "image/svg+xml", "Invoice layout preview.", { previewType: "image" }); }
  if (slug === "printable-grid-builder") { const cell = clamp(options.cellSize || 32, 8, 160), w = clamp(options.width || 800, 200, 2400), h = clamp(options.height || 1100, 200, 3200), lines = []; for (let x = 0; x <= w; x += cell) lines.push(`<path d="M${x} 0V${h}"/>`); for (let y = 0; y <= h; y += cell) lines.push(`<path d="M0 ${y}H${w}"/>`); const svg = svgDocument(w, h, `<g fill="none" stroke="${escapeXml(options.gridColor || "#8b95a7")}" stroke-width="${Number(options.strokeWidth || 1)}">${lines.join("")}</g>`); return blobResult(new Blob([svg], { type: "image/svg+xml" }), "printable-grid.svg", "image/svg+xml", "Printable grid generated locally.", { previewType: "image" }); }
  if (slug === "ascii-art-generator") { const phrase = String(input || "").toUpperCase().slice(0, 32); const font = { A:[" █ ","█ █","███","█ █","█ █"], B:["██ ","█ █","██ ","█ █","██ "], C:[" ██","█  ","█  ","█  "," ██"], E:["███","█  ","██ ","█  ","███"], H:["█ █","█ █","███","█ █","█ █"], I:["███"," █ "," █ "," █ ","███"], L:["█  ","█  ","█  ","█  ","███"], N:["█ █","███","███","█ █","█ █"], O:[" █ ","█ █","█ █","█ █"," █ "], R:["██ ","█ █","██ ","█ █","█ █"], S:[" ██","█  "," █ ","  █","██ "], T:["███"," █ "," █ "," █ "," █ "] }; const output = Array.from({ length: 5 }, (_, row) => [...phrase].map(char => font[char]?.[row] || "   ").join(" ")).join("\n"); return textResult(output, "ascii-art.txt"); }
  if (slug === "emoji-symbol-picker") { const symbols = ["❤️ heart", "✨ sparkle", "✅ check", "⚠️ warning", "🚀 rocket", "🎉 party", "🌈 rainbow", "♻️ recycle", "☀️ sun", "☕ coffee", "→ arrow", "★ star", "© copyright", "™ trademark", "∞ infinity", "✓ tick"]; const query = String(options.search || input || "").toLowerCase(); const matches = symbols.filter(item => item.toLowerCase().includes(query)); const chosen = String(options.selected || "").trim(); return textResult(chosen || matches.map(item => item.split(" ")[0]).join(" ") || "No symbols match this search.", "symbols.txt"); }
  if (slug === "codepoint-stub") return textResult("", "empty.txt");
  throw new Error(`The media/design processor for “${slug}” is not registered.`);
}

function parseColor(value) {
  const source = String(value || "").trim();
  const short = source.match(/^#([\da-f])([\da-f])([\da-f])$/i);
  const full = source.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i);
  const rgb = source.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
  if (short) return short.slice(1).map(part => parseInt(part + part, 16));
  if (full) return full.slice(1).map(part => parseInt(part, 16));
  if (rgb) return rgb.slice(1).map(part => clamp(part, 0, 255));
  throw new Error("Enter a valid HEX color (#rgb or #rrggbb), or rgb(r, g, b).");
}
function toHsl([red, green, blue]) {
  const [r, g, b] = [red, green, blue].map(channel => channel / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  let hue = 0; const lightness = (max + min) / 2; let saturation = 0;
  if (delta) {
    saturation = delta / (1 - Math.abs(2 * lightness - 1));
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue = (hue * 60 + 360) % 360;
  }
  return [hue, saturation * 100, lightness * 100];
}
function fromHsl(hue, saturation, lightness) {
  const h = ((hue % 360) + 360) % 360 / 60, s = clamp(saturation, 0, 100) / 100, l = clamp(lightness, 0, 100) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(h % 2 - 1)), m = l - c / 2;
  const parts = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return parts.map(part => Math.round((part + m) * 255));
}
function colorHex(rgb) { return `#${rgb.map(channel => clamp(channel, 0, 255).toString(16).padStart(2, "0")).join("")}`; }
function relativeLuminance(rgb) {
  const [r, g, b] = rgb.map(channel => channel / 255 <= .04045 ? channel / 255 / 12.92 : ((channel / 255 + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}
function colorReport(slug, input, options) {
  const raw = String(options.color || options.primary || input || "#536dfe").trim();
  if (slug === "color-format-converter") {
    const rgb = parseColor(raw), [h, s, l] = toHsl(rgb);
    const result = { hex: colorHex(rgb), rgb: `rgb(${rgb.join(", ")})`, hsl: `hsl(${Math.round(h)} ${Math.round(s)}% ${Math.round(l)}%)`, red: rgb[0], green: rgb[1], blue: rgb[2], hueDegrees: Number(h.toFixed(1)), saturationPercent: Number(s.toFixed(1)), lightnessPercent: Number(l.toFixed(1)) };
    const format = String(options.format || "HEX").toUpperCase();
    return textResult(result[format.toLowerCase()] || result.hex, "converted-color.txt");
  }
  if (slug === "wcag-contrast-checker") {
    const foreground = parseColor(options.foreground || "#172033"), background = parseColor(options.background || "#ffffff");
    const [light, dark] = [relativeLuminance(foreground), relativeLuminance(background)].sort((a, b) => b - a);
    const ratio = (light + .05) / (dark + .05);
    return textResult(JSON.stringify({ foreground: colorHex(foreground), background: colorHex(background), contrastRatio: Number(ratio.toFixed(2)), wcagAA: { normalText: ratio >= 4.5, largeText: ratio >= 3 }, wcagAAA: { normalText: ratio >= 7, largeText: ratio >= 4.5 }, note: "Contrast results are calculated locally using WCAG relative luminance." }, null, 2), "wcag-contrast-report.json", "application/json");
  }
  if (!["color-harmony-generator", "color-shade-scale-generator"].includes(slug)) return null;
  const base = parseColor(options.primary || input || "#536dfe"), [h, s, l] = toHsl(base);
  if (slug === "color-harmony-generator") {
    const sets = { Complementary: [h, h + 180], Analogous: [h - 30, h, h + 30], Triadic: [h, h + 120, h + 240], "Split complementary": [h, h + 150, h + 210] };
    const palettes = Object.fromEntries(Object.entries(sets).map(([name, hues]) => [name, hues.map(angle => colorHex(fromHsl(angle, s, l)))]));
    return textResult(JSON.stringify({ base: colorHex(base), harmonies: palettes }, null, 2), "color-harmonies.json", "application/json", { palettes });
  }
  if (slug === "color-shade-scale-generator") {
    const count = clamp(options.steps || 9, 3, 15), scale = Array.from({ length: count }, (_, index) => {
      const t = count === 1 ? .5 : index / (count - 1), adjustedLightness = 96 - t * 84;
      return { step: (index + 1) * 100, hex: colorHex(fromHsl(h, s, adjustedLightness)) };
    });
    return textResult(JSON.stringify({ base: colorHex(base), scale }, null, 2), "color-shade-scale.json", "application/json", { scale });
  }
  return null;
}

export async function runUserDesignTool(slug, input = "", files = [], options = {}) {
  const list = (Array.isArray(files) ? files : files ? [files] : []).filter(Boolean);
  const colors = colorReport(slug, input, options);
  if (colors) return colors;
  return generateImageResult(slug, list, input, options);
}
