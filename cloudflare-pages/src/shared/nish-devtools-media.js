function option(options, key, fallback) {
  const value = options?.[key];
  return value === undefined || value === null || value === "" ? fallback : value;
}

function baseName(value) {
  return String(value || "media").split(/[\\/]/).filter(Boolean).at(-1)?.replace(/\.[^.]*$/, "") || "media";
}

function bytesLabel(value) {
  const bytes = Math.max(0, Number(value) || 0);
  return bytes < 1_000 ? `${bytes} B` : bytes < 1_000_000 ? `${(bytes / 1_000).toFixed(1)} kB` : `${(bytes / 1_000_000).toFixed(2)} MB`;
}

function mediaResult(blob, filename, note, previewType) {
  return { blob, filename, mediaType: blob.type || "application/octet-stream", text: note || "", summary: note || "Created locally", previewType };
}

export function supportedRecorderMime(candidates) {
  if (typeof MediaRecorder === "undefined") return "";
  return candidates.find(type => MediaRecorder.isTypeSupported(type)) || "";
}

function recorderOptions(candidates, bitrate) {
  const mimeType = supportedRecorderMime(candidates);
  const options = {};
  if (mimeType) options.mimeType = mimeType;
  if (bitrate) options.videoBitsPerSecond = bitrate;
  return options;
}

function waitFor(eventTarget, successEvent, failureEvent, timeout = 20_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error("Media could not be loaded in time.")); }, timeout);
    const cleanup = () => {
      clearTimeout(timer);
      eventTarget.removeEventListener(successEvent, onSuccess);
      if (failureEvent) eventTarget.removeEventListener(failureEvent, onFailure);
    };
    const onSuccess = () => { cleanup(); resolve(); };
    const onFailure = () => { cleanup(); reject(new Error("The browser could not decode this local media file.")); };
    eventTarget.addEventListener(successEvent, onSuccess, { once: true });
    if (failureEvent) eventTarget.addEventListener(failureEvent, onFailure, { once: true });
  });
}

async function loadVideo(file) {
  if (!file) throw new Error("Choose a local video file first.");
  if (typeof document === "undefined") throw new Error("Video processing is available in a browser tab.");
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.playsInline = true;
  video.src = url;
  video.load();
  try {
    if (video.readyState < 1) await waitFor(video, "loadedmetadata", "error");
    if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error("The video has no readable duration.");
    return { video, url };
  } catch (error) { URL.revokeObjectURL(url); throw error; }
}

function seekVideo(video, time) {
  if (Math.abs(video.currentTime - time) < 0.04) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error("The video could not seek to the requested clip position.")); }, 10_000);
    const cleanup = () => { clearTimeout(timer); video.removeEventListener("seeked", done); video.removeEventListener("error", failed); };
    const done = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error("The video could not seek to the requested clip position.")); };
    video.addEventListener("seeked", done, { once: true }); video.addEventListener("error", failed, { once: true }); video.currentTime = time;
  });
}

async function recordVideo(file, { fps = 24, width = 0, start = 0, end = 0, bitrate = 1_200_000 } = {}) {
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is not available in this browser.");
  const { video, url } = await loadVideo(file);
  const duration = video.duration;
  const first = Math.max(0, Math.min(duration, Number(start) || 0));
  const last = Number(end) > first ? Math.min(duration, Number(end)) : duration;
  if (last <= first) { URL.revokeObjectURL(url); throw new Error("Clip end must be after clip start."); }
  const originalWidth = video.videoWidth || 640;
  const originalHeight = video.videoHeight || 360;
  const targetWidth = Math.max(2, Math.min(3840, Number(width) > 0 ? Number(width) : originalWidth));
  const scale = Math.min(1, targetWidth / originalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.round(originalWidth * scale / 2) * 2);
  canvas.height = Math.max(2, Math.round(originalHeight * scale / 2) * 2);
  const context = canvas.getContext("2d");
  if (!context) { URL.revokeObjectURL(url); throw new Error("Canvas is unavailable in this browser."); }
  const videoStream = canvas.captureStream(Math.max(1, Math.min(60, Number(fps) || 24)));
  let audioContext = null;
  let audioStream = null;
  try {
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (AudioContextClass) {
      audioContext = new AudioContextClass();
      const mediaSource = audioContext.createMediaElementSource(video);
      const destination = audioContext.createMediaStreamDestination();
      mediaSource.connect(destination);
      audioStream = destination.stream;
      for (const track of audioStream.getAudioTracks()) videoStream.addTrack(track);
      await audioContext.resume().catch(() => {});
    }
  } catch { audioContext?.close().catch(() => {}); audioContext = null; }
  const candidates = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  const options = recorderOptions(candidates, Math.max(100_000, Math.min(20_000_000, Number(bitrate) || 1_200_000)));
  let recorder;
  try { recorder = new MediaRecorder(videoStream, options); }
  catch (error) {
    for (const track of videoStream.getTracks()) track.stop();
    await audioContext?.close().catch(() => {}); URL.revokeObjectURL(url);
    throw new Error(`This browser cannot record the selected video format: ${error.message || "unsupported codec"}`);
  }
  const chunks = [];
  let frameHandle = 0;
  const mimeType = recorder.mimeType || options.mimeType || "video/webm";
  const completion = new Promise((resolve, reject) => {
    recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
    recorder.onerror = () => reject(new Error("Browser video recording failed."));
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
  });
  await seekVideo(video, first);
  recorder.start(500);
  let stopRequested = false;
  const stop = () => {
    if (stopRequested) return;
    stopRequested = true;
    if (recorder.state !== "inactive") recorder.stop();
    video.pause();
  };
  const draw = () => {
    if (video.readyState >= 2) context.drawImage(video, 0, 0, canvas.width, canvas.height);
    if (video.currentTime >= last || video.ended) { stop(); return; }
    frameHandle = requestAnimationFrame(draw);
  };
  try {
    await video.play();
    draw();
    const blob = await Promise.race([
      completion,
      new Promise((_, reject) => setTimeout(() => { stop(); reject(new Error("Video conversion timed out. Use a shorter clip.")); }, Math.min(120_000, Math.max(20_000, (last - first) * 3_000)))),
    ]);
    return { blob, duration: last - first, width: canvas.width, height: canvas.height, mimeType };
  } finally {
    cancelAnimationFrame(frameHandle);
    stop();
    for (const track of videoStream.getTracks()) track.stop();
    for (const track of audioStream?.getTracks() || []) track.stop();
    await audioContext?.close().catch(() => {});
    video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url);
  }
}

async function videoToGif(file, options) {
  const durationLimit = Math.max(1, Math.min(10, Number(option(options, "duration", 3)) || 3));
  const fps = Math.max(2, Math.min(15, Number(option(options, "fps", 8)) || 8));
  const width = Math.max(80, Math.min(640, Number(option(options, "width", 320)) || 320));
  const { video, url } = await loadVideo(file);
  const outputWidth = Math.min(width, video.videoWidth || width);
  const outputHeight = Math.max(1, Math.round(outputWidth * (video.videoHeight || 1) / Math.max(1, video.videoWidth || 1)));
  const maxFrames = Math.min(100, Math.floor(durationLimit * fps));
  if (outputWidth * outputHeight * maxFrames > 32_000_000) { URL.revokeObjectURL(url); throw new Error("Choose a smaller width, duration, or frame rate to keep GIF memory use below 32 megapixels."); }
  const canvas = document.createElement("canvas"); canvas.width = outputWidth; canvas.height = outputHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) { URL.revokeObjectURL(url); throw new Error("Canvas is unavailable in this browser."); }
  const frameData = [];
  const start = video.currentTime;
  try {
    await video.play();
    for (let index = 0; index < maxFrames && video.currentTime - start < durationLimit && !video.ended; index++) {
      context.drawImage(video, 0, 0, outputWidth, outputHeight);
      frameData.push(context.getImageData(0, 0, outputWidth, outputHeight).data.slice());
      await new Promise(resolve => setTimeout(resolve, 1_000 / fps));
    }
  } finally { video.pause(); video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
  if (!frameData.length) throw new Error("The video did not provide any frames.");
  const gifModule = await import("gifenc");
  const gifenc = gifModule.default || gifModule;
  const palette = gifenc.quantize(frameData[0], 128, { format: "rgb565" });
  const gif = gifenc.GIFEncoder();
  for (let index = 0; index < frameData.length; index++) {
    const indexed = gifenc.applyPalette(frameData[index], palette, "rgb565");
    gif.writeFrame(indexed, outputWidth, outputHeight, { palette: index === 0 ? palette : undefined, delay: Math.round(1_000 / fps), repeat: 0 });
  }
  gif.finish();
  const bytes = gif.bytes();
  return mediaResult(new Blob([bytes], { type: "image/gif" }), `${baseName(file.name)}.gif`, `Encoded ${frameData.length} frames at ${outputWidth} × ${outputHeight}px.`, "image");
}

async function decodeAudio(file) {
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioContextClass) throw new Error("Web Audio is not available in this browser.");
  const context = new AudioContextClass();
  try { return await context.decodeAudioData(await file.arrayBuffer()); }
  finally { await context.close().catch(() => {}); }
}

function trimAudio(buffer, startSeconds, endSeconds) {
  const start = Math.max(0, Math.min(buffer.duration, Number(startSeconds) || 0));
  const end = Number(endSeconds) > start ? Math.min(buffer.duration, Number(endSeconds)) : buffer.duration;
  if (end <= start) throw new Error("End time must be after start time and within the audio duration.");
  const first = Math.floor(start * buffer.sampleRate);
  const last = Math.min(buffer.length, Math.floor(end * buffer.sampleRate));
  const channels = Math.min(2, buffer.numberOfChannels);
  const output = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel).slice(first, last));
  return { channels: output, sampleRate: buffer.sampleRate, length: last - first, duration: end - start };
}

function encodeWav(channels, sampleRate) {
  const channelCount = channels.length;
  const frames = channels[0].length;
  const bytes = new ArrayBuffer(44 + frames * channelCount * 2);
  const view = new DataView(bytes);
  const put = (position, text) => { for (let index = 0; index < text.length; index++) view.setUint8(position + index, text.charCodeAt(index)); };
  put(0, "RIFF"); view.setUint32(4, 36 + frames * channelCount * 2, true); put(8, "WAVE"); put(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channelCount, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channelCount * 2, true); view.setUint16(32, channelCount * 2, true); view.setUint16(34, 16, true); put(36, "data"); view.setUint32(40, frames * channelCount * 2, true);
  let position = 44;
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < channelCount; channel++) {
    const sample = Math.max(-1, Math.min(1, channels[channel][frame]));
    view.setInt16(position, Math.round(sample < 0 ? sample * 32768 : sample * 32767), true); position += 2;
  }
  return new Blob([bytes], { type: "audio/wav" });
}

async function encodeMp3(channels, sampleRate, bitrate) {
  const module = await import("lamejs");
  const Encoder = module.Mp3Encoder || module.default?.Mp3Encoder;
  if (!Encoder) throw new Error("The in-browser MP3 encoder did not load.");
  const encoder = new Encoder(channels.length, sampleRate, Number(bitrate) || 128);
  const toPcm = source => {
    const result = new Int16Array(source.length);
    for (let index = 0; index < source.length; index++) result[index] = Math.max(-32768, Math.min(32767, Math.round(source[index] * (source[index] < 0 ? 32768 : 32767))));
    return result;
  };
  const pcm = channels.map(toPcm);
  const chunks = [];
  for (let offset = 0; offset < pcm[0].length; offset += 1152) {
    const first = pcm[0].subarray(offset, Math.min(offset + 1152, pcm[0].length));
    const second = pcm[1]?.subarray(offset, Math.min(offset + 1152, pcm[1].length));
    const value = pcm.length > 1 ? encoder.encodeBuffer(first, second) : encoder.encodeBuffer(first);
    if (value.length) chunks.push(new Uint8Array(value));
  }
  const tail = encoder.flush(); if (tail.length) chunks.push(new Uint8Array(tail));
  return new Blob(chunks, { type: "audio/mpeg" });
}

async function encodeAudioStream(channels, sampleRate, format) {
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is unavailable; choose WAV or MP3 instead.");
  const mime = format === "OGG" ? "audio/ogg;codecs=opus" : "audio/webm;codecs=opus";
  if (!MediaRecorder.isTypeSupported(mime)) throw new Error(`${mime} is not supported in this browser; choose WAV or MP3 instead.`);
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
  const context = new AudioContextClass();
  const duration = channels[0].length / sampleRate;
  const buffer = context.createBuffer(channels.length, channels[0].length, sampleRate);
  channels.forEach((channel, index) => buffer.copyToChannel(channel, index));
  const source = context.createBufferSource(); source.buffer = buffer;
  const destination = context.createMediaStreamDestination(); source.connect(destination);
  const recorder = new MediaRecorder(destination.stream, { mimeType: mime });
  const pieces = [];
  const complete = new Promise((resolve, reject) => {
    recorder.ondataavailable = event => { if (event.data?.size) pieces.push(event.data); };
    recorder.onerror = () => reject(new Error("Audio recording failed."));
    recorder.onstop = () => resolve(new Blob(pieces, { type: mime }));
  });
  await context.resume().catch(() => {}); recorder.start(); source.start();
  await new Promise(resolve => { source.onended = resolve; });
  recorder.stop();
  const blob = await complete;
  await context.close().catch(() => {});
  return blob;
}

async function audioConversion(slug, file, options) {
  const decoded = await decodeAudio(file);
  const start = slug === "audio-trimmer" ? option(options, "start", 0) : 0;
  const end = slug === "audio-trimmer" ? option(options, "end", 0) : 0;
  const clip = trimAudio(decoded, start, end);
  const format = String(option(options, "format", "WAV")).toUpperCase();
  let blob; let extension;
  if (format === "MP3") { blob = await encodeMp3(clip.channels, clip.sampleRate, option(options, "bitrate", 128)); extension = "mp3"; }
  else if (format === "OGG") { blob = await encodeAudioStream(clip.channels, clip.sampleRate, "OGG"); extension = "ogg"; }
  else if (slug === "audio-converter" && format === "WEBM") { blob = await encodeAudioStream(clip.channels, clip.sampleRate, "WEBM"); extension = "webm"; }
  else { blob = encodeWav(clip.channels, clip.sampleRate); extension = "wav"; }
  const note = `${format} · ${clip.duration.toFixed(2)}s · ${clip.sampleRate.toLocaleString()} Hz · ${bytesLabel(file.size)} → ${bytesLabel(blob.size)}`;
  return mediaResult(blob, `${baseName(file.name)}${slug === "audio-trimmer" ? "-trimmed" : ""}.${extension}`, note, "audio");
}

export async function runMediaTool(slug, file, options = {}) {
  if (!file) throw new Error("Choose a local media file first.");
  if (["audio-converter", "audio-trimmer", "video-to-audio"].includes(slug)) return audioConversion(slug, file, options);
  if (slug === "video-to-gif") return videoToGif(file, options);
  if (slug === "video-fps") {
    const fps = Number(option(options, "fps", 15));
    const maxWidth = Number(option(options, "width", 0));
    const converted = await recordVideo(file, { fps, width: maxWidth });
    const extension = converted.mimeType.includes("mp4") ? "mp4" : "webm";
    return mediaResult(converted.blob, `${baseName(file.name)}-${fps}fps.${extension}`, `Recorded at ${fps} FPS · ${converted.width} × ${converted.height}px · ${converted.duration.toFixed(2)}s · ${bytesLabel(file.size)} → ${bytesLabel(converted.blob.size)}`, "video");
  }
  if (slug === "video-compressor") {
    const choice = String(option(options, "resolution", "854 (480p)"));
    const width = choice === "Original" ? 0 : Number.parseInt(choice, 10);
    const bitrate = Math.max(100, Math.min(20_000, Number(option(options, "bitrate", 1200)))) * 1_000;
    const converted = await recordVideo(file, { fps: 24, width, bitrate });
    const extension = converted.mimeType.includes("mp4") ? "mp4" : "webm";
    return mediaResult(converted.blob, `${baseName(file.name)}-compressed.${extension}`, `Scaled to ${converted.width} × ${converted.height}px · ${Math.round(bitrate / 1_000)} kbps target · ${bytesLabel(file.size)} → ${bytesLabel(converted.blob.size)}`, "video");
  }
  if (slug === "video-trimmer") {
    const start = Math.max(0, Number(option(options, "start", 0)) || 0);
    const end = Math.max(0, Number(option(options, "end", 0)) || 0);
    const converted = await recordVideo(file, { fps: 24, width: 0, start, end });
    const extension = converted.mimeType.includes("mp4") ? "mp4" : "webm";
    return mediaResult(converted.blob, `${baseName(file.name)}-clip.${extension}`, `Trimmed clip · ${converted.duration.toFixed(2)}s · ${bytesLabel(file.size)} → ${bytesLabel(converted.blob.size)}`, "video");
  }
  throw new Error("This media operation is not supported.");
}
