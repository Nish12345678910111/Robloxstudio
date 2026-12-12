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

function canvasRecorderOptions(bitrate) {
  return recorderOptions(["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"], bitrate);
}

function containVideo(context, video, width, height) {
  const sourceWidth = video.videoWidth || width; const sourceHeight = video.videoHeight || height;
  const scale = Math.min(width / sourceWidth, height / sourceHeight); const drawWidth = sourceWidth * scale; const drawHeight = sourceHeight * scale;
  context.fillStyle = "#10141d"; context.fillRect(0, 0, width, height);
  context.drawImage(video, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
}

async function optionalAudioTrack(video, enabled) {
  if (!enabled) return null;
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioContextClass) return null;
  let context;
  try {
    context = new AudioContextClass();
    const destination = context.createMediaStreamDestination();
    const source = context.createMediaElementSource(video);
    source.connect(destination);
    await context.resume().catch(() => {});
    return { context, source, stream: destination.stream };
  } catch {
    await context?.close().catch(() => {});
    return null;
  }
}

async function recordRenderedVideo(file, options = {}) {
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is not available in this browser.");
  const { video, url } = await loadVideo(file);
  const rotation = Number.parseInt(String(option(options, "rotation", 0)), 10) || 0;
  const speed = Math.max(0.25, Math.min(4, Number(option(options, "speed", 1)) || 1));
  const fps = Math.max(5, Math.min(60, Number(option(options, "fps", 24)) || 24));
  const originalWidth = video.videoWidth || 640; const originalHeight = video.videoHeight || 360;
  const maxDimension = Math.max(320, Math.min(1920, Number(option(options, "maxWidth", 1280)) || 1280));
  const scale = Math.min(1, maxDimension / Math.max(originalWidth, originalHeight));
  const rotated = Math.abs(rotation % 180) === 90;
  const contentWidth = Math.max(2, Math.round((rotated ? originalHeight : originalWidth) * scale / 2) * 2);
  const contentHeight = Math.max(2, Math.round((rotated ? originalWidth : originalHeight) * scale / 2) * 2);
  const ratio = String(option(options, "ratio", ""));
  const width = ratio ? Math.max(240, Math.min(1920, Number(option(options, "outputWidth", 720)) || 720)) : contentWidth;
  const height = ratio === "9:16 vertical" ? Math.round(width * 16 / 9) : ratio === "1:1 square" ? width : ratio === "16:9 wide" ? Math.round(width * 9 / 16) : contentHeight;
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context || !canvas.captureStream) { URL.revokeObjectURL(url); throw new Error("Canvas video recording is not supported in this browser."); }
  const fpsStream = canvas.captureStream(fps);
  const sound = await optionalAudioTrack(video, option(options, "includeAudio", true) !== false);
  for (const track of sound?.stream.getAudioTracks() || []) fpsStream.addTrack(track);
  const settings = canvasRecorderOptions(Math.max(150_000, Math.min(20_000_000, Number(option(options, "bitrate", 2_000_000)) || 2_000_000)));
  let recorder;
  try { recorder = new MediaRecorder(fpsStream, settings); }
  catch (error) { for (const track of fpsStream.getTracks()) track.stop(); await sound?.context.close().catch(() => {}); URL.revokeObjectURL(url); throw new Error(`This browser cannot record this video format: ${error.message || "unsupported codec"}`); }
  const pieces = []; const mime = recorder.mimeType || settings.mimeType || "video/webm";
  const completion = new Promise((resolve, reject) => {
    recorder.ondataavailable = event => { if (event.data?.size) pieces.push(event.data); };
    recorder.onerror = () => reject(new Error("Browser video processing failed."));
    recorder.onstop = () => resolve(new Blob(pieces, { type: mime }));
  });
  const start = Math.max(0, Math.min(video.duration, Number(option(options, "start", 0)) || 0));
  const end = Number(option(options, "end", 0)) > start ? Math.min(video.duration, Number(option(options, "end", 0))) : video.duration;
  if (end <= start) { for (const track of fpsStream.getTracks()) track.stop(); await sound?.context.close().catch(() => {}); URL.revokeObjectURL(url); throw new Error("Clip end must be after clip start."); }
  const flip = String(option(options, "flip", "No mirror"));
  const draw = () => {
    context.clearRect(0, 0, width, height);
    if (ratio) {
      const blurSourceWidth = video.videoWidth || width; const blurSourceHeight = video.videoHeight || height;
      const coverScale = Math.max(width / blurSourceWidth, height / blurSourceHeight);
      const coverWidth = blurSourceWidth * coverScale; const coverHeight = blurSourceHeight * coverScale;
      context.save(); context.filter = "blur(22px) brightness(.55)";
      context.drawImage(video, (width - coverWidth) / 2, (height - coverHeight) / 2, coverWidth, coverHeight); context.restore();
      context.fillStyle = "#10141d40"; context.fillRect(0, 0, width, height);
      const fitScale = Math.min(width / blurSourceWidth, height / blurSourceHeight); const fittedWidth = blurSourceWidth * fitScale; const fittedHeight = blurSourceHeight * fitScale;
      context.drawImage(video, (width - fittedWidth) / 2, (height - fittedHeight) / 2, fittedWidth, fittedHeight); return;
    }
    context.save(); context.translate(width / 2, height / 2); context.rotate(rotation * Math.PI / 180);
    context.scale(flip === "Flip horizontally" ? -1 : 1, flip === "Flip vertically" ? -1 : 1);
    context.drawImage(video, -originalWidth * scale / 2, -originalHeight * scale / 2, originalWidth * scale, originalHeight * scale); context.restore();
  };
  let frame = 0; let stopTimer = 0;
  const stop = () => { if (recorder.state !== "inactive") recorder.stop(); video.pause(); };
  try {
    await seekVideo(video, start); video.playbackRate = speed; recorder.start(300); await video.play();
    const render = () => {
      if (video.readyState >= 2) draw();
      if (video.currentTime >= end || video.ended) { stop(); return; }
      frame = requestAnimationFrame(render);
    };
    render();
    stopTimer = setTimeout(stop, Math.min(180_000, Math.max(20_000, ((end - start) / speed) * 4_000)));
    const blob = await Promise.race([completion, new Promise((_, reject) => setTimeout(() => reject(new Error("Video processing timed out. Choose a shorter clip.")), Math.min(190_000, Math.max(30_000, ((end - start) / speed) * 5_000))))]);
    return { blob, mime, width, height, duration: (end - start) / speed };
  } finally {
    clearTimeout(stopTimer); cancelAnimationFrame(frame); stop();
    for (const track of fpsStream.getTracks()) track.stop(); await sound?.context.close().catch(() => {});
    video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url);
  }
}

async function reverseVideo(file, options) {
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is not available in this browser.");
  const { video, url } = await loadVideo(file); const maxSeconds = Math.max(1, Math.min(12, Number(option(options, "maxSeconds", 5)) || 5));
  const duration = Math.min(video.duration, maxSeconds); const sourceWidth = video.videoWidth || 640; const sourceHeight = video.videoHeight || 360; const scale = Math.min(1, 400 / sourceWidth, 300 / sourceHeight); const width = Math.max(2, Math.round(sourceWidth * scale)); const height = Math.max(2, Math.round(sourceHeight * scale));
  const fps = 10; const frameCount = Math.max(1, Math.min(120, Math.ceil(duration * fps))); const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || !canvas.captureStream) { URL.revokeObjectURL(url); throw new Error("Canvas video processing is not supported in this browser."); }
  const frames = [];
  try {
    for (let index = 0; index < frameCount; index++) { const time = Math.min(duration - 0.001, index / fps); await seekVideo(video, time); context.drawImage(video, 0, 0, width, height); frames.push(context.getImageData(0, 0, width, height)); }
  } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
  const mode = String(option(options, "mode", "Reverse")); const sequence = mode === "Boomerang" ? [...frames, ...frames.slice(1, -1).reverse()] : [...frames].reverse();
  const stream = canvas.captureStream(fps); const settings = canvasRecorderOptions(1_000_000); const recorder = new MediaRecorder(stream, settings); const chunks = [];
  const complete = new Promise((resolve, reject) => { recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); }; recorder.onerror = () => reject(new Error("The reversed video could not be recorded.")); recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || settings.mimeType || "video/webm" })); });
  recorder.start(250);
  try {
    for (const frame of sequence) { context.putImageData(frame, 0, 0); await new Promise(resolve => setTimeout(resolve, 1_000 / fps)); }
    recorder.stop(); const blob = await complete;
    return mediaResult(blob, `${baseName(file.name)}-${mode === "Boomerang" ? "boomerang" : "reversed"}.webm`, `${mode === "Boomerang" ? "Boomerang loop" : "Reversed video"} · ${duration.toFixed(2)} seconds · ${width} × ${height}px. Audio is not included in this frame-based export.`, "video");
  } finally { if (recorder.state !== "inactive") recorder.stop(); for (const track of stream.getTracks()) track.stop(); }
}

async function grabVideoFrames(file, options) {
  const { video, url } = await loadVideo(file); const times = String(option(options, "times", "0, 1, 2")).split(",").map(item => Number(item.trim())).filter(Number.isFinite);
  if (!times.length || times.length > 60 || times.some(time => time < 0 || time > video.duration)) { URL.revokeObjectURL(url); throw new Error(`Enter 1–60 frame times between 0 and ${video.duration.toFixed(2)} seconds.`); }
  const width = Math.min(1920, video.videoWidth || 640); const scale = width / Math.max(1, video.videoWidth || width); const height = Math.max(1, Math.round((video.videoHeight || 360) * scale)); const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height; const context = canvas.getContext("2d");
  if (!context) { URL.revokeObjectURL(url); throw new Error("Canvas is unavailable in this browser."); }
  try {
    const { zipSync } = await import("fflate"); const entries = {};
    for (const [index, time] of times.entries()) { await seekVideo(video, Math.min(time, Math.max(0, video.duration - .001))); context.drawImage(video, 0, 0, width, height); const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Could not create a PNG frame.")), "image/png")); entries[`frame-${String(index + 1).padStart(3, "0")}-${time.toFixed(2).replace(".", "_")}s.png`] = new Uint8Array(await blob.arrayBuffer()); }
    const zip = zipSync(entries, { level: 4 }); return mediaResult(new Blob([zip], { type: "application/zip" }), `${baseName(file.name)}-frames.zip`, `Saved ${times.length} PNG frames locally (${bytesLabel(zip.length)}).`, "text");
  } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
}

async function mergeVideoFiles(files) {
  if (files.length < 2) throw new Error("Choose at least two local video clips to merge.");
  if (files.length > 12) throw new Error("Merge up to 12 clips at a time to keep browser memory use manageable.");
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is not available in this browser.");
  const sources = [];
  try { for (const file of files) sources.push({ file, ...(await loadVideo(file)) }); }
  catch (error) { for (const item of sources) { item.video.removeAttribute("src"); item.video.load(); URL.revokeObjectURL(item.url); } throw error; }
  const maxWidth = Math.min(1280, Math.max(...sources.map(item => item.video.videoWidth || 640))); const maxHeight = Math.min(720, Math.max(...sources.map(item => item.video.videoHeight || 360))); const scale = Math.min(1, maxWidth / maxHeight > 16 / 9 ? 1280 / maxWidth : 720 / maxHeight);
  const width = Math.max(2, Math.round(maxWidth * scale / 2) * 2); const height = Math.max(2, Math.round(maxHeight * scale / 2) * 2); const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height; const context = canvas.getContext("2d");
  if (!context || !canvas.captureStream) throw new Error("Canvas video recording is not supported.");
  const stream = canvas.captureStream(24); const settings = canvasRecorderOptions(2_000_000); const recorder = new MediaRecorder(stream, settings); const chunks = [];
  const completion = new Promise((resolve, reject) => { recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); }; recorder.onerror = () => reject(new Error("Browser video merge failed.")); recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || settings.mimeType || "video/webm" })); });
  try {
    recorder.start(500);
    for (const item of sources) {
      const video = item.video; await seekVideo(video, 0);
      await new Promise(async (resolve, reject) => {
        let frame = 0; const draw = () => { if (video.readyState >= 2) containVideo(context, video, width, height); if (video.ended) { cancelAnimationFrame(frame); resolve(); } else frame = requestAnimationFrame(draw); };
        video.onended = () => { cancelAnimationFrame(frame); resolve(); }; video.onerror = () => reject(new Error(`Could not play ${item.file.name}.`));
        try { await video.play(); draw(); } catch (error) { reject(new Error(`Could not play ${item.file.name}: ${error.message}`)); }
      });
    }
    recorder.stop(); const blob = await completion;
    return mediaResult(blob, "merged-video.webm", `Joined ${files.length} clips at ${width} × ${height}px. Audio is not included in this browser-only join.`, "video");
  } finally {
    if (recorder.state !== "inactive") recorder.stop(); for (const track of stream.getTracks()) track.stop();
    for (const item of sources) { item.video.pause(); item.video.removeAttribute("src"); item.video.load(); URL.revokeObjectURL(item.url); }
  }
}

function resampleChannel(source, inputRate, outputRate) {
  if (inputRate === outputRate) return source;
  const length = Math.max(1, Math.round(source.length * outputRate / inputRate)); const output = new Float32Array(length); const ratio = inputRate / outputRate;
  for (let index = 0; index < length; index++) { const at = index * ratio; const start = Math.floor(at); const fraction = at - start; const first = source[Math.min(start, source.length - 1)] || 0; const second = source[Math.min(start + 1, source.length - 1)] || 0; output[index] = first + (second - first) * fraction; }
  return output;
}
function wavFromChannels(channels, sampleRate) { return encodeWav(channels, sampleRate); }
async function processedAudioResult(blob, file, note, suffix) { return mediaResult(blob, `${baseName(file?.name || "audio")}${suffix}.wav`, note, "audio"); }

async function audioEffectsTool(slug, file, options, files) {
  const first = await decodeAudio(file); const sampleRate = first.sampleRate; const channelsCount = Math.min(2, first.numberOfChannels);
  if (slug === "audio-merger") {
    const list = files.length ? files : [file]; if (list.length < 2) throw new Error("Choose at least two local audio files to join."); if (list.length > 20) throw new Error("Join up to 20 audio files at a time.");
    const decoded = [first]; for (const other of list.slice(1)) decoded.push(await decodeAudio(other));
    const targetRate = Math.max(...decoded.map(item => item.sampleRate)); const targetChannels = Math.max(1, ...decoded.map(item => Math.min(2, item.numberOfChannels))); const parts = decoded.map(item => Array.from({ length: targetChannels }, (_, channel) => resampleChannel(item.getChannelData(Math.min(channel, item.numberOfChannels - 1)), item.sampleRate, targetRate)));
    const totalLength = parts.reduce((sum, part) => sum + part[0].length, 0); if (totalLength > targetRate * 300) throw new Error("Joined audio is limited to five minutes.");
    const output = Array.from({ length: targetChannels }, () => new Float32Array(totalLength)); let offset = 0;
    for (const part of parts) { for (let channel = 0; channel < targetChannels; channel++) output[channel].set(part[channel], offset); offset += part[0].length; }
    const blob = wavFromChannels(output, targetRate); return mediaResult(blob, "joined-audio.wav", `Joined ${list.length} local tracks · ${(totalLength / targetRate).toFixed(2)} seconds · ${targetRate.toLocaleString()} Hz.`, "audio");
  }
  const raw = Array.from({ length: channelsCount }, (_, channel) => first.getChannelData(channel).slice());
  if (slug === "audio-channel-splitter") {
    const action = String(option(options, "channel", "Left channel"));
    const result = action === "Left channel" ? [raw[0]] : action === "Right channel" ? [raw[Math.min(1, raw.length - 1)]] : [raw[0].map((value, index) => (value + (raw[1]?.[index] ?? value)) / 2)];
    const blob = wavFromChannels(result, sampleRate); return processedAudioResult(blob, file, `${action} · ${sampleRate.toLocaleString()} Hz · ${bytesLabel(blob.size)}`, `-${action.toLowerCase().replaceAll(" ", "-")}`);
  }
  if (slug === "audio-speed-pitch") {
    const speed = Math.max(.5, Math.min(2, Number(option(options, "speed", 1.25)) || 1.25)); const length = Math.max(1, Math.round(first.length / speed)); const output = raw.map(channel => resampleChannel(channel, Math.round(sampleRate * speed), sampleRate).slice(0, length));
    const blob = wavFromChannels(output, sampleRate); return processedAudioResult(blob, file, `Playback speed and pitch changed to ${speed.toFixed(2)}× · ${(length / sampleRate).toFixed(2)} seconds · ${bytesLabel(blob.size)}`, `-${speed}x`);
  }
  if (slug === "audio-volume-booster") {
    const gainDb = Math.max(-24, Math.min(24, Number(option(options, "gainDb", 6)) || 0)); const normalize = option(options, "normalize", false) === true || option(options, "normalize", "false") === "true"; const gain = 10 ** (gainDb / 20);
    let peak = .0001; for (const channel of raw) for (let index = 0; index < channel.length; index += 64) peak = Math.max(peak, Math.abs(channel[index])); const target = normalize ? .89 / peak : gain;
    const output = raw.map(channel => Float32Array.from(channel, value => Math.max(-.999, Math.min(.999, value * target)))); const blob = wavFromChannels(output, sampleRate);
    return processedAudioResult(blob, file, `${normalize ? "Normalized peak" : `${gainDb} dB gain`} · clipped samples are safely limited · ${bytesLabel(blob.size)}`, normalize ? "-normalized" : "-boosted");
  }
  if (slug === "audio-effects") {
    const effect = String(option(options, "effect", "Reverse")); let output;
    if (effect === "Reverse") output = raw.map(channel => Float32Array.from(channel).reverse());
    else {
      const delay = Math.max(50, Math.min(1_000, Number(option(options, "delayMs", 250)) || 250)); const feedback = Math.max(0, Math.min(.8, Number(option(options, "feedback", 25)) / 100)); const delayFrames = Math.round(sampleRate * delay / 1000); const repeats = feedback ? 5 : 1; const length = first.length + delayFrames * repeats;
      if (length > sampleRate * 300) throw new Error("Echo output is limited to five minutes.");
      output = raw.map(channel => { const result = new Float32Array(length); result.set(channel); for (let repeat = 1; repeat <= repeats; repeat++) { const amount = feedback ** repeat; const offset = delayFrames * repeat; for (let index = 0; index < channel.length && offset + index < length; index++) result[offset + index] += channel[index] * amount; } for (let index = 0; index < result.length; index++) result[index] = Math.max(-.999, Math.min(.999, result[index])); return result; });
    }
    const blob = wavFromChannels(output, sampleRate); return processedAudioResult(blob, file, `${effect} effect · ${blob.size.toLocaleString()} bytes.`, `-${effect.toLowerCase()}`);
  }
  throw new Error("This audio effect is not supported.");
}

export async function runMediaTool(slug, file, options = {}, files = []) {
  if (["audio-merger", "audio-speed-pitch", "audio-volume-booster", "audio-effects", "audio-channel-splitter"].includes(slug)) {
    const selected = (Array.isArray(files) ? files : files ? [files] : []).filter(Boolean);
    if (!selected.length || !file) throw new Error("Choose a local audio file first.");
    return audioEffectsTool(slug, file, options, selected);
  }
  if (!file) throw new Error("Choose a local media file first.");
  if (["audio-converter", "audio-trimmer", "video-to-audio"].includes(slug)) return audioConversion(slug, file, options);
  if (slug === "video-to-gif") return videoToGif(file, options);
  if (["video-speed", "video-rotate-flip", "video-mute", "video-shorts-padder"].includes(slug)) {
    const recordOptions = slug === "video-speed" ? { speed: option(options, "speed", 1.5), includeAudio: true }
      : slug === "video-rotate-flip" ? { rotation: option(options, "rotation", "90° clockwise"), flip: option(options, "flip", "No mirror"), includeAudio: true }
        : slug === "video-mute" ? { includeAudio: false }
          : { ratio: option(options, "ratio", "9:16 vertical"), outputWidth: option(options, "width", 720), includeAudio: true };
    const converted = await recordRenderedVideo(file, recordOptions);
    const extension = converted.mime.includes("mp4") ? "mp4" : "webm";
    const note = slug === "video-speed" ? `Changed speed to ${Number(recordOptions.speed).toFixed(2)}× · ${converted.duration.toFixed(2)} seconds · audio follows playback speed.`
      : slug === "video-rotate-flip" ? `Rotated and mirrored video locally · ${converted.width} × ${converted.height}px.`
        : slug === "video-mute" ? `Saved a muted copy · ${converted.duration.toFixed(2)} seconds · ${converted.width} × ${converted.height}px.`
          : `Padded to ${recordOptions.ratio} locally · ${converted.width} × ${converted.height}px · original audio kept when supported.`;
    return mediaResult(converted.blob, `${baseName(file.name)}-${slug}.${extension}`, note, "video");
  }
  if (slug === "video-reverser") return reverseVideo(file, options);
  if (slug === "video-frame-grabber") return grabVideoFrames(file, options);
  if (slug === "video-merger") return mergeVideoFiles((Array.isArray(files) ? files : files ? [files] : [file]).filter(Boolean));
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
