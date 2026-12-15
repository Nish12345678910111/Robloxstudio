import { MAX_VIDEO_FRAME_BYTES, MAX_VIDEO_FRAME_COUNT } from "../../../functions/_lib/vision-image.js";

const MAX_FILENAME_CHARS = 180;
const TEXT_FILE_EXTENSIONS = /\.(?:txt|md|markdown|log|csv|tsv|json|jsonl|yaml|yml|toml|ini|xml|html?|xhtml|css|js|mjs|cjs|jsx|ts|tsx|py|java|c|h|cc|cpp|cs|go|rs|php|rb|sh|bat|ps1|sql|lua|luau|svg|rtf|eml|ics|vcf)$/i;
const TEXT_MEDIA_TYPES = new Set([
  "application/json", "application/xml", "application/javascript", "application/yaml", "application/x-yaml", "application/toml", "application/sql", "image/svg+xml",
]);
const VIDEO_EXTENSIONS = /\.(?:mp4|mov|m4v|webm|ogv|avi|mkv|mpeg|mpg|wmv|3gp)$/i;
const MAX_VIDEO_FRAME_EDGE = 768;
const FRAME_SEEK_TIMEOUT_MS = 15_000;

function bytesToBase64(bytes) {
  const chunks = [];
  const chunkSize = 49_152; // divisible by three, so independent Base64 chunks concatenate safely
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const part = bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize));
    chunks.push(btoa(String.fromCharCode(...part)));
  }
  return chunks.join("");
}

export function isVideoFile(file) {
  return String(file?.type || "").toLowerCase().startsWith("video/") || VIDEO_EXTENSIONS.test(String(file?.name || ""));
}

/** Create a stable, safe workspace path without imposing a file-count or storage-size limit. */
export function workspaceUploadPath(rawName, workspaceFiles = []) {
  const rawBase = String(rawName || "attachment").replaceAll("\\", "/").split("/").at(-1) || "attachment";
  let base = rawBase.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_").trim().replace(/\s+/g, " ");
  if (!base || base === "." || base === "..") base = "attachment";
  if (base.length > MAX_FILENAME_CHARS - 8) {
    const extension = base.match(/\.[^.]{1,24}$/)?.[0] || "";
    base = `${base.slice(0, MAX_FILENAME_CHARS - 8 - extension.length)}${extension}`;
  }
  const existing = new Set((Array.isArray(workspaceFiles) ? workspaceFiles : []).map(file => String(file?.filename || file?.path || "")));
  let candidate = `uploads/${base}`;
  if (!existing.has(candidate)) return candidate;
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const extension = dot > 0 ? base.slice(dot) : "";
  let suffix = 2;
  do { candidate = `uploads/${stem} (${suffix++})${extension}`; } while (existing.has(candidate));
  return candidate;
}

export async function encodeWorkspaceFile(file) {
  if (!file || typeof file.arrayBuffer !== "function") throw new Error("The selected file could not be read by this browser.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = String(file.type || "").toLowerCase().split(";", 1)[0];
  const name = String(file.name || "");
  if (TEXT_FILE_EXTENSIONS.test(name) || type.startsWith("text/") || TEXT_MEDIA_TYPES.has(type)) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      // The prefix is reserved by the workspace for binary artifacts.
      if (!text.startsWith("base64:")) return text;
    } catch {}
  }
  return `base64:${bytesToBase64(bytes)}`;
}

export function sampleVideoTimestamps(durationSeconds, maxFrames = MAX_VIDEO_FRAME_COUNT) {
  const duration = Number(durationSeconds);
  const countLimit = Math.max(1, Math.min(MAX_VIDEO_FRAME_COUNT, Math.floor(Number(maxFrames) || MAX_VIDEO_FRAME_COUNT)));
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("The selected video has no readable duration.");
  const count = Math.min(countLimit, Math.max(1, Math.ceil(duration)));
  return Array.from({ length: count }, (_, index) => Number((((index + 0.5) * duration) / count).toFixed(2)));
}

function waitForVideoEvent(video, signal, eventName, errorMessage) {
  return new Promise((resolve, reject) => {
    let timeout;
    const cleanup = () => {
      clearTimeout(timeout);
      video.removeEventListener(eventName, onReady);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
    };
    const onReady = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error(errorMessage)); };
    const onAbort = () => { cleanup(); reject(new DOMException("Video processing was cancelled.", "AbortError")); };
    if (signal?.aborted) return onAbort();
    video.addEventListener(eventName, onReady, { once: true });
    video.addEventListener("error", onError, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
    timeout = setTimeout(() => { cleanup(); reject(new Error("The browser timed out while decoding this video.")); }, FRAME_SEEK_TIMEOUT_MS);
  });
}

async function seekVideo(video, timestamp, signal) {
  if (signal?.aborted) throw new DOMException("Video processing was cancelled.", "AbortError");
  if (Math.abs(Number(video.currentTime) - timestamp) < 0.015 && !video.seeking) return;
  const seeking = waitForVideoEvent(video, signal, "seeked", "The browser could not seek to a video frame.");
  video.currentTime = timestamp;
  await seeking;
}

function canvasBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("This browser could not encode a video frame.")), "image/jpeg", quality);
  });
}

async function encodeVideoFrame(video, timestamp, signal) {
  const sourceWidth = Number(video.videoWidth) || 0;
  const sourceHeight = Number(video.videoHeight) || 0;
  if (!sourceWidth || !sourceHeight) throw new Error("The selected video has no decodable picture frames.");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser cannot create the video-frame canvas.");
  let edge = Math.min(MAX_VIDEO_FRAME_EDGE, Math.max(sourceWidth, sourceHeight));
  let quality = 0.78;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (signal?.aborted) throw new DOMException("Video processing was cancelled.", "AbortError");
    const scale = Math.min(1, edge / Math.max(sourceWidth, sourceHeight));
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await canvasBlob(canvas, quality);
    if (blob.size <= MAX_VIDEO_FRAME_BYTES) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { timestamp, mediaType: "image/jpeg", imageBase64: bytesToBase64(bytes) };
    }
    edge = Math.max(160, Math.floor(edge * 0.75));
    quality = Math.max(0.42, quality - 0.08);
  }
  throw new Error("A video frame remained too large after browser compression. Try a shorter or lower-resolution video.");
}

/** Extracts a bounded set of evenly spaced JPEG frames; no audio is uploaded or analyzed. */
export async function extractVideoFrames(file, { signal, maxFrames = MAX_VIDEO_FRAME_COUNT, onProgress = () => {} } = {}) {
  if (!file || typeof URL?.createObjectURL !== "function" || typeof document === "undefined") throw new Error("Video frame extraction is not supported in this browser.");
  if (!isVideoFile(file)) throw new Error("Choose a supported video file to analyze.");
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "metadata";
  video.muted = true;
  video.playsInline = true;
  video.src = objectUrl;
  try {
    await waitForVideoEvent(video, signal, "loadedmetadata", "The selected video could not be decoded by this browser.");
    const timestamps = sampleVideoTimestamps(video.duration, maxFrames);
    const frames = [];
    for (let index = 0; index < timestamps.length; index++) {
      if (signal?.aborted) throw new DOMException("Video processing was cancelled.", "AbortError");
      await seekVideo(video, timestamps[index], signal);
      frames.push(await encodeVideoFrame(video, timestamps[index], signal));
      onProgress({ completed: frames.length, total: timestamps.length, timestamp: timestamps[index] });
    }
    return frames;
  } finally {
    try { video.pause(); } catch {}
    video.removeAttribute("src");
    try { video.load(); } catch {}
    URL.revokeObjectURL(objectUrl);
  }
}

export function workspaceBase64ToBlob(content, mediaType = "application/octet-stream") {
  if (typeof content !== "string" || !content.startsWith("base64:")) throw new Error("The workspace item is not a saved binary file.");
  const binary = atob(content.slice("base64:".length));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mediaType });
}
