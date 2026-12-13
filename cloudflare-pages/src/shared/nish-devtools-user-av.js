import { blobResult, escapeXml, formatBytes, textResult } from "./nish-devtools-expanded-utils.js";

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
const safeBase = file => String(file?.name || "media").replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "-").slice(0, 80) || "media";
const requireFile = (file, label = "media") => { if (!file) throw new Error(`Choose a local ${label} file first.`); };
const safeExtension = type => type?.includes("mp4") ? "mp4" : type?.includes("ogg") ? "ogg" : "webm";
const runMediaTool = async (...args) => (await import("./nish-devtools-media.js")).runMediaTool(...args);
const runExpandedMediaTool = async (...args) => (await import("./nish-devtools-expanded-media.js")).runExpandedMediaTool(...args);
const videoMimes = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

function waitEvent(target, success, failure = "error", timeout = 15_000) {
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => { clearTimeout(timer); target.removeEventListener(success, onSuccess); if (failure) target.removeEventListener(failure, onFailure); };
    const onSuccess = () => { cleanup(); resolve(); };
    const onFailure = () => { cleanup(); reject(new Error("The browser could not decode the selected local media.")); };
    timer = setTimeout(() => { cleanup(); reject(new Error("Media did not become ready in time. Try a shorter or different file.")); }, timeout);
    target.addEventListener(success, onSuccess, { once: true }); if (failure) target.addEventListener(failure, onFailure, { once: true });
  });
}
async function loadVideo(file) {
  requireFile(file, "video");
  if (typeof document === "undefined") throw new Error("Video processing needs a browser tab.");
  const url = URL.createObjectURL(file), video = document.createElement("video");
  video.preload = "auto"; video.muted = false; video.playsInline = true; video.src = url; video.load();
  try {
    if (video.readyState < 1) await waitEvent(video, "loadedmetadata");
    if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration)) throw new Error("The selected file has no readable video track.");
    return { video, url };
  } catch (error) { URL.revokeObjectURL(url); throw error; }
}
function seekVideo(video, time) {
  const target = Math.max(0, Math.min(Number(time) || 0, Math.max(0, (video.duration || 0) - .03)));
  if (Math.abs(video.currentTime - target) < .035 && video.readyState >= 2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error("Could not seek to the requested video time.")); }, 10_000);
    const cleanup = () => { clearTimeout(timer); video.removeEventListener("seeked", done); video.removeEventListener("error", failed); };
    const done = () => { cleanup(); resolve(); }, failed = () => { cleanup(); reject(new Error("Could not seek to the requested video time.")); };
    video.addEventListener("seeked", done, { once: true }); video.addEventListener("error", failed, { once: true }); video.currentTime = target;
  });
}
function createRecorder(stream, bitrate) {
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is not available in this browser.");
  const mimeType = videoMimes.find(type => MediaRecorder.isTypeSupported?.(type)) || "";
  const options = { ...(mimeType ? { mimeType } : {}), ...(bitrate ? { videoBitsPerSecond: clamp(bitrate, 100_000, 20_000_000) } : {}) };
  try { return new MediaRecorder(stream, options); }
  catch { throw new Error("This browser does not support a video recording format for this output."); }
}
async function recordCanvas(canvas, { fps = 24, duration = 5, bitrate = 1_500_000, draw, audioTracks = [] } = {}) {
  if (!canvas.captureStream) throw new Error("Canvas video capture is not supported in this browser.");
  const frameRate = clamp(fps, 1, 60), seconds = clamp(duration, .2, 90), stream = canvas.captureStream(frameRate);
  for (const track of audioTracks) { try { stream.addTrack(track.clone ? track.clone() : track); } catch {} }
  let recorder;
  try { recorder = createRecorder(stream, bitrate); }
  catch (error) { stream.getTracks().forEach(track => track.stop()); throw error; }
  const chunks = [];
  const result = new Promise((resolve, reject) => {
    recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
    recorder.onerror = () => reject(new Error("The browser could not finish recording this local video."));
    recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || "video/webm" }));
  });
  let frameHandle = 0, stopTimer = 0;
  try {
    draw?.(0);
    recorder.start(200);
    const started = performance.now();
    const paint = now => {
      const elapsed = (now - started) / 1000;
      if (elapsed >= seconds) { if (recorder.state !== "inactive") recorder.stop(); return; }
      draw?.(elapsed);
      frameHandle = requestAnimationFrame(paint);
    };
    frameHandle = requestAnimationFrame(paint);
    stopTimer = setTimeout(() => { if (recorder.state !== "inactive") recorder.stop(); }, (seconds + 2) * 1000);
    return await Promise.race([result, new Promise((_, reject) => setTimeout(() => reject(new Error("Video recording timed out. Use a shorter clip.")), (seconds + 12) * 1000))]);
  } finally {
    cancelAnimationFrame(frameHandle); clearTimeout(stopTimer);
    if (recorder.state !== "inactive") { try { recorder.stop(); } catch {} }
    stream.getTracks().forEach(track => track.stop());
  }
}
function resultVideo(blob, filename, note) { return blobResult(blob, filename, blob.type || "video/webm", note, { previewType: "video" }); }
function videoDimensions(video, maxWidth = 1280) {
  const scale = Math.min(1, clamp(maxWidth, 160, 1920) / video.videoWidth);
  return { width: Math.max(2, Math.round(video.videoWidth * scale / 2) * 2), height: Math.max(2, Math.round(video.videoHeight * scale / 2) * 2) };
}
function ratioValue(value, fallback = 16 / 9) {
  const match = String(value || "").match(/(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) / Number(match[2]) : fallback;
}
function videoFilter(slug, options) {
  if (slug === "video-color-filter-styler") return ({ Grayscale: "grayscale(1)", Sepia: "sepia(1)", Cool: "hue-rotate(175deg) saturate(1.1)", Warm: "sepia(.28) saturate(1.2)" })[options.filter] || "none";
  if (slug === "video-brightness-contrast-tuner") return `brightness(${clamp(options.brightness || 100, 25, 200)}%) contrast(${clamp(options.contrast || 100, 25, 250)}%) saturate(${clamp(options.saturation || 100, 0, 250)}%)`;
  return "none";
}
async function recordEditedVideo(file, slug, options = {}) {
  const { video, url } = await loadVideo(file), start = clamp(options.start || 0, 0, Math.max(0, video.duration - .05));
  const end = Number(options.end) > start ? Math.min(video.duration, Number(options.end)) : video.duration;
  if (end <= start) { URL.revokeObjectURL(url); throw new Error("Clip end must be after clip start."); }
  const source = videoDimensions(video, options.width || 1280);
  const cropLeft = clamp(options.cropX || 0, 0, 45) / 100, cropTop = clamp(options.cropY || 0, 0, 45) / 100;
  const cropWidth = clamp(options.cropWidth ?? 90, 10, 100) / 100, cropHeight = clamp(options.cropHeight ?? 90, 10, 100) / 100;
  let sw = source.width, sh = source.height, sx = 0, sy = 0;
  if (slug === "video-cropper-framing") { sw = source.width * cropWidth; sh = source.height * cropHeight; sx = source.width * cropLeft; sy = source.height * cropTop; }
  let width = Math.max(2, Math.round(sw / 2) * 2), height = Math.max(2, Math.round(sh / 2) * 2);
  if (slug === "letterbox-blur-padding-maker") { width = Math.max(2, Math.round(clamp(options.width || 720, 160, 1920) / 2) * 2); height = Math.max(2, Math.round(width / ratioValue(options.ratio, 16 / 9) / 2) * 2); }
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d"); if (!ctx) { URL.revokeObjectURL(url); throw new Error("Canvas is unavailable in this browser."); }
  try {
    await seekVideo(video, start);
    const audioStream = video.captureStream?.() || video.mozCaptureStream?.();
    await video.play();
    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      if (slug === "letterbox-blur-padding-maker") {
        ctx.fillStyle = options.background || "#111827"; ctx.fillRect(0, 0, width, height);
        if (options.paddingStyle === "Blurred edge") { ctx.save(); ctx.filter = "blur(20px) brightness(.62)"; ctx.drawImage(video, 0, 0, width, height); ctx.restore(); }
        const scale = Math.min(width / source.width, height / source.height), drawWidth = source.width * scale, drawHeight = source.height * scale;
        ctx.drawImage(video, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
      } else {
        ctx.filter = videoFilter(slug, options);
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);
        ctx.filter = "none";
      }
      if (slug === "video-text-overlay-editor" || slug === "video-watermark-stamp") {
        const text = String(slug === "video-text-overlay-editor" ? (options.caption || "Add a caption") : (options.watermark || "SAMPLE")).slice(0, 100);
        ctx.save(); ctx.globalAlpha = clamp(options.opacity ?? (slug === "video-watermark-stamp" ? 70 : 100), 10, 100) / 100;
        ctx.font = `700 ${clamp(options.fontSize || 32, 12, 96)}px system-ui`; ctx.textAlign = slug === "video-watermark-stamp" ? "right" : "center";
        ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.75)"; ctx.fillStyle = options.captionColor || options.watermarkColor || "#ffffff";
        const x = slug === "video-watermark-stamp" ? width - 18 : width / 2, y = height - 22;
        ctx.strokeText(text, x, y, width - 32); ctx.fillText(text, x, y, width - 32); ctx.restore();
      }
      if (slug === "video-blur-region-masker") {
        const x = width * clamp(options.maskX || 62, 0, 95) / 100, y = height * clamp(options.maskY || 8, 0, 95) / 100;
        const w = Math.min(width - x, width * clamp(options.maskWidth || 28, 1, 100) / 100), h = Math.min(height - y, height * clamp(options.maskHeight || 18, 1, 100) / 100);
        const patch = document.createElement("canvas"); patch.width = Math.max(1, Math.ceil(w)); patch.height = Math.max(1, Math.ceil(h));
        const patchContext = patch.getContext("2d"); patchContext.filter = "blur(12px)"; patchContext.drawImage(canvas, x, y, w, h, 0, 0, patch.width, patch.height); ctx.drawImage(patch, x, y, w, h);
      }
      if (slug === "video-vignette-grain-tool") {
        const strength = clamp(options.vignette ?? 28, 0, 100) / 100;
        if (strength) { const gradient = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * .2, width / 2, height / 2, Math.max(width, height) * .72); gradient.addColorStop(0, "rgba(0,0,0,0)"); gradient.addColorStop(1, `rgba(0,0,0,${strength * .65})`); ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, height); }
      }
    };
    draw();
    const blob = await recordCanvas(canvas, { fps: clamp(options.fps || 24, 1, 60), duration: end - start, bitrate: Number(options.bitrate || 1_500_000), draw: async elapsed => { if (video.readyState >= 2) draw(); if (video.currentTime >= end) video.pause(); }, audioTracks: audioStream?.getAudioTracks?.() || [] });
    return resultVideo(blob, `${safeBase(file)}-${slug}.${safeExtension(blob.type)}`, `Rendered ${slug.replaceAll("-", " ")} locally · ${width} × ${height}px · ${Math.min(end - start, video.duration).toFixed(1)} seconds · ${formatBytes(file.size)} → ${formatBytes(blob.size)}`);
  } finally { video.pause(); video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
}

async function recordGif(file, slug, options = {}) {
  requireFile(file, "GIF");
  if (typeof document === "undefined" || typeof MediaRecorder === "undefined") throw new Error("GIF-to-video recording is unavailable in this browser.");
  const url = URL.createObjectURL(file), image = new Image(); image.src = url;
  try {
    if (!image.complete) await waitEvent(image, "load");
    const sourceWidth = image.naturalWidth || 320, sourceHeight = image.naturalHeight || 240;
    const width = clamp(options.width || sourceWidth, 64, 1600), height = clamp(options.height || Math.round(width * sourceHeight / sourceWidth), 64, 1600);
    const canvas = document.createElement("canvas"); canvas.width = Math.round(width / 2) * 2; canvas.height = Math.round(height / 2) * 2;
    const ctx = canvas.getContext("2d");
    const duration = slug === "gif-speed-loop-editor" ? clamp((options.loops || 2) * 2.5 / (Number(options.speed) || 1), 1, 30) : clamp(options.duration || 5, 1, 30);
    const fps = clamp(options.fps || 24, 4, 60);
    const draw = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); if (slug === "gif-cropper-resizer") { const scale = Math.max(canvas.width / sourceWidth, canvas.height / sourceHeight); const w = sourceWidth * scale, h = sourceHeight * scale; ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h); } else { const scale = Math.min(canvas.width / sourceWidth, canvas.height / sourceHeight), w = sourceWidth * scale, h = sourceHeight * scale; ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h); } };
    draw(); const blob = await recordCanvas(canvas, { fps, duration, draw });
    return resultVideo(blob, `${safeBase(file)}-${slug}.${safeExtension(blob.type)}`, `Recorded the animated GIF in this browser · ${duration.toFixed(1)} seconds · the GIF's own playback timing is controlled by the browser.`);
  } finally { URL.revokeObjectURL(url); }
}

async function cropResizeGif(file, options = {}) {
  requireFile(file, "GIF");
  if (typeof document === "undefined") throw new Error("GIF processing needs a browser tab.");
  if (file.size > 50_000_000) throw new Error("GIF input is limited to 50 MB to keep local frame decoding manageable.");
  const metadata = parseGif(new Uint8Array(await file.arrayBuffer()));
  const url = URL.createObjectURL(file), image = new Image(); image.src = url;
  try {
    if (!image.complete) await waitEvent(image, "load");
    const sourceWidth = image.naturalWidth || metadata.width, sourceHeight = image.naturalHeight || metadata.height;
    if (!sourceWidth || !sourceHeight) throw new Error("The selected GIF has no readable image frame.");
    const width = Math.round(clamp(options.width || 480, 64, 1600)), height = Math.round(clamp(options.height || 480, 64, 1600));
    const fps = clamp(options.fps || 8, 2, 15), duration = clamp(options.duration || metadata.durationSeconds || 3, .5, 10);
    const frameCount = Math.min(80, Math.max(2, Math.floor(duration * fps)));
    if (width * height * frameCount > 32_000_000) throw new Error("Choose a smaller output size, duration, or frame rate to keep GIF memory use below 32 megapixels.");
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas is unavailable in this browser.");
    const scale = Math.max(width / sourceWidth, height / sourceHeight), drawWidth = sourceWidth * scale, drawHeight = sourceHeight * scale;
    const frames = [];
    for (let index = 0; index < frameCount; index++) {
      if (index) await new Promise(resolve => setTimeout(resolve, 1000 / fps));
      context.clearRect(0, 0, width, height);
      context.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
      frames.push(context.getImageData(0, 0, width, height).data.slice());
    }
    const gifModule = await import("gifenc"), gifenc = gifModule.default || gifModule;
    const palette = gifenc.quantize(frames[0], 128, { format: "rgb565" }), gif = gifenc.GIFEncoder();
    for (let index = 0; index < frames.length; index++) {
      gif.writeFrame(gifenc.applyPalette(frames[index], palette, "rgb565"), width, height, { palette: index === 0 ? palette : undefined, delay: Math.round(1000 / fps), repeat: 0 });
    }
    gif.finish();
    const blob = new Blob([gif.bytes()], { type: "image/gif" });
    return blobResult(blob, `${safeBase(file)}-resized.gif`, "image/gif", `Captured ${frames.length} animated frames at ${width} × ${height}px in this browser · ${formatBytes(file.size)} → ${formatBytes(blob.size)}`, { previewType: "image" });
  } finally { URL.revokeObjectURL(url); }
}

async function decodeAudio(file) {
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioContextClass) throw new Error("Web Audio decoding is not supported in this browser.");
  const context = new AudioContextClass();
  try { return await context.decodeAudioData(await file.arrayBuffer()); }
  catch { throw new Error(`Could not decode ${file.name || "the audio file"} in this browser.`); }
  finally { await context.close().catch(() => {}); }
}
function floatChannelsToWav(channels, sampleRate) {
  const channelCount = Math.max(1, channels.length), frames = channels[0]?.length || 0, dataBytes = frames * channelCount * 2, buffer = new ArrayBuffer(44 + dataBytes), view = new DataView(buffer);
  const writeText = (offset, value) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  writeText(0, "RIFF"); view.setUint32(4, 36 + dataBytes, true); writeText(8, "WAVE"); writeText(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channelCount, true); view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channelCount * 2, true); view.setUint16(32, channelCount * 2, true); view.setUint16(34, 16, true); writeText(36, "data"); view.setUint32(40, dataBytes, true);
  let offset = 44; for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < channelCount; channel++) { const sample = clamp(channels[channel]?.[frame] || 0, -1, 1); view.setInt16(offset, sample < 0 ? sample * 32768 : sample * 32767, true); offset += 2; }
  return new Blob([buffer], { type: "audio/wav" });
}
async function joinAudioFiles(files, options = {}) {
  if (files.length < 2) throw new Error("Choose two or more audio files to join.");
  if (files.length > 12) throw new Error("Join up to 12 audio files at a time.");
  const buffers = []; for (const file of files) buffers.push(await decodeAudio(file));
  const sampleRate = Math.max(8_000, Math.min(96_000, buffers[0].sampleRate)), channelCount = Math.min(2, Math.max(...buffers.map(item => item.numberOfChannels))), fadeSeconds = clamp(options.fadeSeconds ?? 1, 0, 8);
  const resampled = buffers.map(buffer => Array.from({ length: channelCount }, (_, channel) => {
    const input = buffer.getChannelData(Math.min(channel, buffer.numberOfChannels - 1));
    if (buffer.sampleRate === sampleRate) return new Float32Array(input);
    const length = Math.max(1, Math.round(input.length * sampleRate / buffer.sampleRate)), output = new Float32Array(length);
    for (let index = 0; index < length; index++) { const pos = index * buffer.sampleRate / sampleRate, left = Math.floor(pos), right = Math.min(input.length - 1, left + 1); output[index] = input[left] + (input[right] - input[left]) * (pos - left); }
    return output;
  }));
  let combined = resampled.shift();
  for (const next of resampled) {
      const currentLength = combined[0].length, nextLength = next[0].length, fade = Math.min(Math.floor(fadeSeconds * sampleRate), currentLength, nextLength), length = currentLength + nextLength - fade;
      const output = Array.from({ length: channelCount }, (_, channel) => { const out = new Float32Array(length), a = combined[channel], b = next[channel]; out.set(a.subarray(0, currentLength - fade)); for (let index = 0; index < fade; index++) { const t = (index + 1) / Math.max(1, fade); out[currentLength - fade + index] = a[currentLength - fade + index] * (1 - t) + b[index] * t; } out.set(b.subarray(fade), currentLength); return out; });
      combined = output;
    }
  const blob = floatChannelsToWav(combined, sampleRate);
  return blobResult(blob, "joined-audio.wav", "audio/wav", `Joined ${files.length} local tracks${fadeSeconds ? ` with up to ${fadeSeconds}s crossfades` : ""} · ${formatBytes(blob.size)}`, { previewType: "audio" });
}
async function waveformSvg(file) {
  requireFile(file, "audio"); const buffer = await decodeAudio(file), samples = buffer.getChannelData(0), width = 1200, height = 280, center = height / 2, columns = 600, step = Math.max(1, Math.floor(samples.length / columns));
  const bars = [];
  for (let index = 0; index < columns; index++) { let peak = 0; for (let j = index * step; j < Math.min(samples.length, (index + 1) * step); j++) peak = Math.max(peak, Math.abs(samples[j])); const barHeight = Math.max(1, peak * center * .92), x = index * 2; bars.push(`<path d="M${x} ${center - barHeight}V${center + barHeight}"/>`); }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" rx="18" fill="#0f172a"/><g stroke="#58a6ff" stroke-width="1.5" opacity=".9">${bars.join("")}</g><text x="24" y="34" fill="#e2e8f0" font-family="system-ui" font-size="16">${escapeXml(file.name || "Local audio")} · ${buffer.duration.toFixed(2)} seconds · waveform preview</text></svg>`;
  return blobResult(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), `${safeBase(file)}-waveform.svg`, "image/svg+xml;charset=utf-8", `Waveform of ${file.name} · ${buffer.duration.toFixed(2)} seconds · ${buffer.sampleRate} Hz`, { previewType: "image" });
}
async function videoMetadata(file) {
  const { video, url } = await loadVideo(file);
  const report = { filename: file.name, type: file.type || "unknown", bytes: file.size, durationSeconds: Number(video.duration.toFixed(3)), width: video.videoWidth, height: video.videoHeight, aspectRatio: Number((video.videoWidth / video.videoHeight).toFixed(5)), frameRate: "Not exposed consistently by browser metadata APIs", estimatedBitrateKbps: video.duration ? Number((file.size * 8 / video.duration / 1000).toFixed(1)) : null, note: "Container and codec details vary by browser; frame rate is not reliably exposed." };
  video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url);
  return textResult(JSON.stringify(report, null, 2), "video-metadata.json", "application/json");
}
function canvasForSlate(options = {}) {
  const canvas = document.createElement("canvas"); canvas.width = clamp(options.width || 1280, 320, 1920); canvas.height = clamp(options.height || 720, 180, 1080);
  const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("Canvas is unavailable.");
  return { canvas, ctx };
}
async function countdownSlate(options = {}) {
  const { canvas, ctx } = canvasForSlate(options), duration = clamp(options.duration || 5, 1, 30), title = String(options.title || "Starting soon").slice(0, 80), background = options.background || "#101827";
  const draw = seconds => { ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.textAlign = "center"; ctx.fillStyle = "#ffffff"; ctx.font = `700 ${Math.round(canvas.width / 18)}px system-ui`; ctx.fillText(title, canvas.width / 2, canvas.height * .42, canvas.width * .86); ctx.font = `800 ${Math.round(canvas.height / 2.4)}px system-ui`; ctx.fillText(String(Math.max(0, Math.ceil(duration - seconds))), canvas.width / 2, canvas.height * .78); };
  const blob = await recordCanvas(canvas, { fps: 24, duration, draw });
  return resultVideo(blob, `countdown-slate.${safeExtension(blob.type)}`, `Created a ${duration}-second countdown slate locally · ${canvas.width} × ${canvas.height}px.`);
}
async function slideshowVideo(files, slug, options = {}) {
  if (!files.length) throw new Error("Choose one or more local images for the slideshow.");
  if (files.length > 30) throw new Error("Use up to 30 images for a local slideshow.");
  const images = [];
  try {
    for (const file of files) { const url = URL.createObjectURL(file), image = new Image(); image.src = url; await waitEvent(image, "load"); images.push({ image, url }); }
    const { canvas, ctx } = canvasForSlate(options), secondsPerImage = clamp(options.secondsPerImage || options.durationPerImage || 2, .2, 10), fps = clamp(options.fps || 24, 6, 60), duration = Math.min(90, images.length * secondsPerImage);
    const draw = seconds => { const index = Math.min(images.length - 1, Math.floor(seconds / secondsPerImage)), progress = (seconds % secondsPerImage) / secondsPerImage, image = images[index].image; ctx.fillStyle = options.background || "#101827"; ctx.fillRect(0, 0, canvas.width, canvas.height); const baseScale = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight), zoom = slug === "ken-burns-slideshow-maker" ? 1 + progress * .1 : 1, w = image.naturalWidth * baseScale * zoom, h = image.naturalHeight * baseScale * zoom, drift = slug === "ken-burns-slideshow-maker" ? progress * 12 : 0; ctx.drawImage(image, (canvas.width - w) / 2 - drift, (canvas.height - h) / 2, w, h); const caption = String(options.caption || "").slice(0, 100); if (caption) { ctx.font = `700 ${Math.round(canvas.width / 28)}px system-ui`; ctx.textAlign = "center"; ctx.lineWidth = 4; ctx.strokeStyle = "#000"; ctx.fillStyle = "#fff"; ctx.strokeText(caption, canvas.width / 2, canvas.height - 36, canvas.width * .9); ctx.fillText(caption, canvas.width / 2, canvas.height - 36, canvas.width * .9); } };
    const blob = await recordCanvas(canvas, { fps, duration, draw });
    return resultVideo(blob, `photo-slideshow.${safeExtension(blob.type)}`, `Rendered ${images.length} local photos to ${blob.type || "browser video"} · ${duration.toFixed(1)} seconds · ${canvas.width} × ${canvas.height}px.`);
  } finally { for (const item of images) URL.revokeObjectURL(item.url); }
}
async function boomerangVideo(file, options = {}) {
  const { video, url } = await loadVideo(file), start = clamp(options.start || 0, 0, Math.max(0, video.duration - .1)), end = Number(options.end) > start ? Math.min(video.duration, Number(options.end)) : Math.min(video.duration, start + 3), fps = clamp(options.fps || 12, 4, 24), source = videoDimensions(video, 480), frames = [];
  if (end - start > 5) { video.removeAttribute("src"); URL.revokeObjectURL(url); throw new Error("Boomerang clips are limited to five seconds to keep browser memory use reasonable."); }
  const canvas = document.createElement("canvas"); canvas.width = source.width; canvas.height = source.height; const ctx = canvas.getContext("2d", { willReadFrequently: true });
  try {
    const count = clamp(Math.ceil((end - start) * fps), 2, 60);
    for (let index = 0; index < count; index++) { await seekVideo(video, start + (end - start) * index / Math.max(1, count - 1)); ctx.drawImage(video, 0, 0, canvas.width, canvas.height); frames.push(ctx.getImageData(0, 0, canvas.width, canvas.height)); }
    const playbackFrames = Math.max(2, frames.length * 2 - 2), duration = playbackFrames / fps;
    const blob = await recordCanvas(canvas, { fps, duration, draw: elapsed => { const frameIndex = Math.floor(elapsed * fps) % playbackFrames, sourceIndex = frameIndex < frames.length ? frameIndex : playbackFrames - frameIndex; ctx.putImageData(frames[sourceIndex], 0, 0); } });
    return resultVideo(blob, `${safeBase(file)}-boomerang.${safeExtension(blob.type)}`, `Forward-and-reverse clip · ${frames.length} sampled source frames · ${duration.toFixed(1)} seconds · video source audio is not included.`);
  } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
}
async function pictureInPicture(files, options = {}) {
  if (files.length < 2) throw new Error("Choose a main video and a second video for picture-in-picture.");
  const mainLoaded = await loadVideo(files[0]), insetLoaded = await loadVideo(files[1]), main = mainLoaded.video, inset = insetLoaded.video;
  try {
    const size = videoDimensions(main, options.width || 1280), canvas = document.createElement("canvas"); canvas.width = size.width; canvas.height = size.height; const ctx = canvas.getContext("2d"), duration = Math.min(main.duration, clamp(options.duration || main.duration, .2, 90));
    const mainAudio = main.captureStream?.()?.getAudioTracks?.() || [];
    await seekVideo(main, 0); await seekVideo(inset, 0); await Promise.all([main.play().catch(() => {}), inset.play().catch(() => {})]);
    const draw = () => { ctx.drawImage(main, 0, 0, canvas.width, canvas.height); const insetW = canvas.width * clamp(options.insetPercent || 30, 15, 55) / 100, insetH = insetW * (inset.videoHeight / inset.videoWidth), pad = 18; const corner = options.corner || "Bottom right", x = corner.includes("left") ? pad : canvas.width - insetW - pad, y = corner.includes("Top") ? pad : canvas.height - insetH - pad; ctx.save(); ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = 14; ctx.drawImage(inset, x, y, insetW, insetH); ctx.restore(); ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 4; ctx.strokeRect(x, y, insetW, insetH); };
    const blob = await recordCanvas(canvas, { fps: 24, duration, draw: () => { if (main.readyState >= 2 && inset.readyState >= 2) draw(); }, audioTracks: mainAudio });
    return resultVideo(blob, "picture-in-picture.webm", `Combined two local videos · ${canvas.width} × ${canvas.height}px · ${duration.toFixed(1)} seconds · main video audio kept when supported.`);
  } finally { main.pause(); inset.pause(); main.removeAttribute("src"); inset.removeAttribute("src"); main.load(); inset.load(); URL.revokeObjectURL(mainLoaded.url); URL.revokeObjectURL(insetLoaded.url); }
}
function parseTimestamp(source) {
  const match = String(source || "").trim().replace(",", ".").match(/^(?:(\d{1,2}):)?(\d{2}):(\d{2})\.(\d{3})$/);
  if (!match) return null;
  const hours = Number(match[1] || 0), minutes = Number(match[2]), seconds = Number(match[3]), millis = Number(match[4]);
  if (minutes > 59 || seconds > 59) return null;
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
}
function normalizedTimestamp(ms, separator = ",") {
  const hours = Math.floor(ms / 3_600_000), minutes = Math.floor(ms % 3_600_000 / 60_000), seconds = Math.floor(ms % 60_000 / 1000), millis = ms % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}${separator}${String(millis).padStart(3, "0")}`;
}
function subtitleResult(slug, input, options) {
  let source = String(options.subtitleText || input || "").replace(/^\uFEFF/, "").trim();
  if (!source) throw new Error("Paste subtitle cues in SRT or WebVTT format first.");
  source = source.replace(/^WEBVTT[^\r\n]*(?:\r?\n)?/i, "").trim();
  const cues = source.split(/\r?\n\s*\r?\n/).map(block => block.trim()).filter(Boolean), parsed = [];
  for (const block of cues) {
    const lines = block.split(/\r?\n/), timeIndex = lines.findIndex(line => line.includes("-->"));
    if (timeIndex < 0) continue;
    const timing = lines[timeIndex].match(/^\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{3})(?:\s+.*)?$/);
    if (!timing) throw new Error(`Invalid subtitle timestamp line: ${lines[timeIndex]}`);
    const start = parseTimestamp(timing[1]), end = parseTimestamp(timing[2]);
    if (start === null || end === null || end < start) throw new Error("Every subtitle cue needs a valid start time and an end time after it.");
    const text = lines.slice(timeIndex + 1).join("\n").trim();
    if (!text) throw new Error("Subtitle cues cannot be empty.");
    parsed.push({ start, end, text: text.slice(0, 2000) });
  }
  if (!parsed.length) throw new Error("No valid subtitle cues were found. Each cue needs a timestamp line and text.");
  if (parsed.length > 5000) throw new Error("Subtitle input is limited to 5,000 cues.");
  const webvtt = slug === "srt-to-vtt-converter" || options.format === "WebVTT";
  const output = parsed.map((cue, index) => `${webvtt ? "" : `${index + 1}\n`}${normalizedTimestamp(cue.start, webvtt ? "." : ",")} --> ${normalizedTimestamp(cue.end, webvtt ? "." : ",")}\n${cue.text}`).join("\n\n");
  const text = `${webvtt ? "WEBVTT\n\n" : ""}${output}\n`;
  return textResult(text, webvtt ? "captions.vtt" : "captions.srt", "text/plain;charset=utf-8", { cueCount: parsed.length });
}
function chapterMarkers(input, options = {}) {
  const source = String(options.chapters || input || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean), chapters = [];
  for (const line of source) {
    const match = line.match(/^(\d{1,2}:\d{2}(?::\d{2})?)\s*(?:[,|–—-]\s*)?(.+)$/);
    if (!match) throw new Error(`Use one timestamp and title per line. Could not read: ${line}`);
    const parts = match[1].split(":").map(Number), seconds = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
    if (parts.some(part => !Number.isFinite(part) || part < 0) || (parts.length === 2 && parts[1] > 59) || (parts.length === 3 && (parts[1] > 59 || parts[2] > 59))) throw new Error(`Invalid chapter timestamp: ${match[1]}`);
    chapters.push({ seconds, timestamp: match[1], title: match[2].trim() });
  }
  if (!chapters.length) throw new Error("Enter at least one timestamp and chapter title.");
  if (chapters.length > 200) throw new Error("Chapter lists are limited to 200 entries.");
  chapters.sort((a, b) => a.seconds - b.seconds);
  if (chapters.some((item, index) => index && item.seconds === chapters[index - 1].seconds)) throw new Error("Chapter timestamps must be unique.");
  const title = String(options.videoTitle || "Video").trim();
  const result = chapters.map(chapter => `${chapter.timestamp} ${chapter.title}`).join("\n");
  return textResult(`${title}\n\n${result}\n`, "video-chapters.txt", "text/plain;charset=utf-8", { chapters });
}
function socialSafeZone(options = {}) {
  const ratio = String(options.ratio || "Vertical 9:16"), [width, height] = ratio.includes("Square") ? [1080, 1080] : ratio.includes("Landscape") ? [1920, 1080] : [1080, 1920];
  const color = /^#[\da-f]{3,8}$/i.test(String(options.guideColor || "")) ? options.guideColor : "#ff4d6d", marginX = width * .1, marginY = height * .12;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#111827"/><rect x="${marginX}" y="${marginY}" width="${width - 2 * marginX}" height="${height - 2 * marginY}" fill="none" stroke="${color}" stroke-width="8" stroke-dasharray="20 14"/><line x1="${width / 2}" y1="0" x2="${width / 2}" y2="${height}" stroke="#ffffff55" stroke-width="3"/><line x1="0" y1="${height / 2}" x2="${width}" y2="${height / 2}" stroke="#ffffff55" stroke-width="3"/><text x="${width / 2}" y="${height / 2}" fill="#ffffff" font-family="system-ui" font-size="42" text-anchor="middle">KEEP KEY CONTENT INSIDE</text><text x="${width / 2}" y="${height * .88}" fill="#cbd5e1" font-family="system-ui" font-size="24" text-anchor="middle">${escapeXml(ratio)} · 10% horizontal / 12% vertical guide</text></svg>`;
  return blobResult(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), "social-safe-zone.svg", "image/svg+xml;charset=utf-8", `Safe-area guide · ${width} × ${height}px`, { previewType: "image" });
}
function parseGif(bytes) {
  const text = new TextDecoder("ascii").decode(bytes.subarray(0, 6));
  if (!/^GIF8[79]a$/.test(text) || bytes.length < 13) throw new Error("Choose a valid GIF file.");
  const width = bytes[6] | bytes[7] << 8, height = bytes[8] | bytes[9] << 8, packed = bytes[10], globalTableSize = packed & 0x80 ? 3 * (1 << ((packed & 7) + 1)) : 0;
  let offset = 13 + globalTableSize, frameCount = 0, durationCs = 0, pendingDelay = 0;
  const skipBlocks = () => { while (offset < bytes.length) { const size = bytes[offset++]; if (!size) break; offset = Math.min(bytes.length, offset + size); } };
  while (offset < bytes.length) {
    const marker = bytes[offset++];
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      const label = bytes[offset++];
      if (label === 0xf9 && offset + 5 < bytes.length) { const blockSize = bytes[offset++]; if (blockSize >= 4) { offset++; pendingDelay = bytes[offset] | bytes[offset + 1] << 8; offset += 2; offset++; } if (bytes[offset] === 0) offset++; else skipBlocks(); }
      else skipBlocks();
    } else if (marker === 0x2c) {
      if (offset + 9 > bytes.length) break;
      const imagePacked = bytes[offset + 8]; offset += 9;
      if (imagePacked & 0x80) offset += 3 * (1 << ((imagePacked & 7) + 1));
      if (offset < bytes.length) offset++;
      skipBlocks(); frameCount++; durationCs += pendingDelay; pendingDelay = 0;
    } else break;
  }
  return { version: text.slice(3), width, height, frameCount, durationSeconds: durationCs ? Number((durationCs / 100).toFixed(2)) : null, animated: frameCount > 1 };
}

export async function runUserMediaTool(slug, input = "", files = [], options = {}) {
  const list = (Array.isArray(files) ? files : files ? [files] : []).filter(Boolean), file = list[0] || null;
  const simpleVideo = {
    "video-trimmer-cutter": "video-trimmer", "video-compressor-bitrate": "video-compressor", "video-format-converter": "video-compressor", "video-speed-changer": "video-speed", "reverse-video-generator": "video-reverser", "video-rotator": "video-rotate-flip", "video-flipper": "video-rotate-flip", "video-aspect-ratio-resizer": "video-shorts-padder", "video-fps-converter": "video-fps", "video-merger-concatenator": "video-merger", "mute-video-stripper": "video-mute", "audio-track-extractor": "video-to-audio", "audio-volume-booster": "audio-volume-booster", "audio-trimmer-cutter": "audio-trimmer", "video-to-gif-maker": "video-to-gif",
  };
  if (simpleVideo[slug]) {
    const mapped = { ...options };
    if (slug === "video-format-converter") { mapped.resolution = "Original"; mapped.bitrate = options.bitrate || 1200; }
    if (slug === "video-rotator") mapped.rotation = options.rotation || "90° clockwise";
    if (slug === "video-flipper") mapped.flip = options.flip === "None" ? "No mirror" : options.flip || "Flip horizontally";
    if (slug === "video-aspect-ratio-resizer") mapped.ratio = options.ratio || "9:16 vertical";
    return runMediaTool(simpleVideo[slug], file, mapped, list);
  }
  if (slug === "video-clipper-multi-segment") {
    requireFile(file, "video");
    const segments = String(options.segments || "").split(/\r?\n/).map(line => line.split(/[,-]/).map(Number)).filter(pair => pair.length === 2 && pair.every(Number.isFinite) && pair[1] > pair[0]).slice(0, 10);
    if (!segments.length) throw new Error("Enter one start,end time range per line.");
    const { zipSync } = await import("fflate"), entries = {};
    for (let index = 0; index < segments.length; index++) { const [start, end] = segments[index]; const output = await runMediaTool("video-trimmer", file, { start, end }, [file]); entries[`clip-${String(index + 1).padStart(2, "0")}.${safeExtension(output.blob.type)}`] = new Uint8Array(await output.blob.arrayBuffer()); }
    const zipped = zipSync(entries, { level: 4 }); return blobResult(new Blob([zipped], { type: "application/zip" }), `${safeBase(file)}-clips.zip`, "application/zip", `Created ${segments.length} browser-recorded clips.`, { previewType: "text" });
  }
  if (slug === "video-frame-extractor") return runExpandedMediaTool("video-thumbnail-capture", list, { seconds: options.seconds || 0 });
  if (slug === "video-contact-sheet-generator") return runExpandedMediaTool("video-storyboard-exporter", list, { frames: options.frames || 12, columns: options.columns || 4 });
  if (["video-cropper-framing", "letterbox-blur-padding-maker", "video-text-overlay-editor", "video-watermark-stamp", "video-color-filter-styler", "video-brightness-contrast-tuner", "video-vignette-grain-tool", "video-blur-region-masker"].includes(slug)) return recordEditedVideo(file, slug, options);
  if (slug === "gif-cropper-resizer") return cropResizeGif(file, options);
  if (["gif-to-video-converter", "gif-speed-loop-editor"].includes(slug)) return recordGif(file, slug, options);
  if (slug === "gif-frame-inspector") { requireFile(file, "GIF"); const report = parseGif(new Uint8Array(await file.arrayBuffer())); return textResult(JSON.stringify({ filename: file.name, bytes: file.size, ...report }, null, 2), "gif-inspection.json", "application/json"); }
  if (["audio-fade-editor", "audio-speed-pitch-adjuster", "audio-silence-remover", "audio-merger-joiner", "audio-waveform-visualizer", "audio-loudness-meter"].includes(slug)) {
    if (slug === "audio-waveform-visualizer") return waveformSvg(file);
    if (slug === "audio-loudness-meter") return runExpandedMediaTool("audio-loudness-meter", list, options);
    if (slug === "audio-merger-joiner" && list.length > 2) return joinAudioFiles(list, options);
    const mapped = { "audio-fade-editor": "audio-fade-in-editor", "audio-speed-pitch-adjuster": "audio-speed-pitch", "audio-silence-remover": "audio-silence-trimmer", "audio-merger-joiner": "audio-crossfade-joiner" }[slug];
    if (!mapped) throw new Error("The selected audio operation is not registered.");
    return runExpandedMediaTool(mapped, list, options);
  }
  if (slug === "video-metadata-inspector") return videoMetadata(file);
  if (slug === "countdown-slate-generator") return countdownSlate(options);
  if (slug === "ken-burns-slideshow-maker" || slug === "image-sequence-to-video") return slideshowVideo(list, slug, options);
  if (slug === "boomerang-clip-maker") return boomerangVideo(file, options);
  if (slug === "pip-video-compositor") return pictureInPicture(list, options);
  if (slug === "srt-vtt-caption-editor" || slug === "srt-to-vtt-converter") return subtitleResult(slug, input, options);
  if (slug === "video-chapter-marker-builder") return chapterMarkers(input, options);
  if (slug === "social-safe-zone-guide") return socialSafeZone(options);
  if (slug === "video-bitrate-estimator") {
    const bytes = Number(file?.size || options.fileBytes || 0), duration = Number(options.duration || 60), targetMB = Number(options.targetMB || bytes / 1_000_000);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("Duration must be greater than zero.");
    return textResult(JSON.stringify({ bytes, durationSeconds: duration, averageKbps: bytes ? Number((bytes * 8 / duration / 1000).toFixed(1)) : null, targetMegabytes: targetMB, estimatedTargetKbps: Number((targetMB * 1_000_000 * 8 / duration / 1000).toFixed(1)), note: "This is a size estimate, not a promise of encoder output." }, null, 2), "bitrate-estimate.json", "application/json");
  }
  throw new Error(`The local media processor for “${slug}” is not registered.`);
}
