import {
  MAX_VISION_DESCRIPTION_CHARS,
  MAX_VISION_IMAGE_BYTES,
  MAX_VISION_REQUEST_BYTES,
  MAX_VIDEO_FRAME_BYTES,
  MAX_VIDEO_FRAME_COUNT,
  MAX_VIDEO_TOTAL_BYTES,
  formatByteLimit,
} from "./file-limits.js";

export { MAX_VISION_DESCRIPTION_CHARS, MAX_VISION_IMAGE_BYTES, MAX_VISION_REQUEST_BYTES, MAX_VIDEO_FRAME_BYTES, MAX_VIDEO_FRAME_COUNT, MAX_VIDEO_TOTAL_BYTES } from "./file-limits.js";

const ALLOWED_MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
export class VisionInputError extends Error {
  constructor(message, status = 400, code = "VISION_IMAGE_INVALID") {
    super(message);
    this.name = "VisionInputError";
    this.status = status;
    this.code = code;
  }
}

function bytesStartWith(bytes, signature) {
  return bytes.byteLength >= signature.length && signature.every((value, index) => bytes[index] === value);
}

function hasMediaTypeSignature(bytes, mediaType) {
  if (mediaType === "image/jpeg") return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mediaType === "image/png") return bytesStartWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (mediaType === "image/webp") return bytes.byteLength >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
  return false;
}

function decodeVerifiedImage(imageBase64, mediaType, maxBytes, label) {
  if (typeof imageBase64 !== "string" || !imageBase64) {
    throw new VisionInputError(`${label} must be standard, padded Base64 for a JPEG, PNG, or WebP image.`, 400, "VISION_IMAGE_INVALID");
  }
  if (imageBase64.length > Math.ceil(maxBytes / 3) * 4) {
    throw new VisionInputError(`${label} must contain 1 byte to ${formatByteLimit(maxBytes)} of valid Base64-decoded image data.`, 413, "VISION_IMAGE_TOO_LARGE");
  }
  if (imageBase64.length % 4 !== 0) {
    throw new VisionInputError(`${label} must be standard, padded Base64 for a JPEG, PNG, or WebP image.`, 400, "VISION_IMAGE_INVALID");
  }
  const padding = imageBase64.endsWith("==") ? 2 : imageBase64.endsWith("=") ? 1 : 0;
  const decodedByteLength = (imageBase64.length / 4) * 3 - padding;
  if (!decodedByteLength || decodedByteLength > maxBytes) {
    throw new VisionInputError(`${label} must contain 1 byte to ${formatByteLimit(maxBytes)} of valid Base64-decoded image data.`, 413, "VISION_IMAGE_TOO_LARGE");
  }
  const encodedLength = imageBase64.length - padding;
  if ((padding === 1 && encodedLength % 4 !== 3) || (padding === 2 && encodedLength % 4 !== 2)) {
    throw new VisionInputError(`${label} must be standard, padded Base64 for a JPEG, PNG, or WebP image.`, 400, "VISION_IMAGE_INVALID");
  }
  for (let index = 0; index < encodedLength; index++) {
    const code = imageBase64.charCodeAt(index);
    const valid = (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 43 || code === 47;
    if (!valid) throw new VisionInputError(`${label} must be standard, padded Base64 for a JPEG, PNG, or WebP image.`, 400, "VISION_IMAGE_INVALID");
  }
  const finalSextet = padding === 2 ? imageBase64.charCodeAt(imageBase64.length - 3) : padding === 1 ? imageBase64.charCodeAt(imageBase64.length - 2) : 0;
  if (padding && ("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(String.fromCharCode(finalSextet)) & (padding === 2 ? 15 : 3)) !== 0) {
    throw new VisionInputError(`${label} must use canonical Base64 padding.`, 400, "VISION_IMAGE_INVALID");
  }
  if (typeof mediaType !== "string" || !ALLOWED_MEDIA_TYPES.has(mediaType)) {
    throw new VisionInputError("Supported image media types are image/jpeg, image/png, and image/webp.", 415, "VISION_MEDIA_TYPE_UNSUPPORTED");
  }
  let binary;
  try { binary = atob(imageBase64); }
  catch { throw new VisionInputError(`${label} must be valid Base64.`); }
  if (binary.length !== decodedByteLength) throw new VisionInputError(`${label} must be valid Base64.`);
  const imageBytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  if (!hasMediaTypeSignature(imageBytes, mediaType)) {
    throw new VisionInputError("The image bytes do not match the declared media type.", 415, "VISION_MEDIA_TYPE_MISMATCH");
  }
  return { imageBase64, imageBytes, mediaType };
}

export function validateVisionInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !["imageBase64", "mediaType"].includes(key))) {
    throw new VisionInputError("Send only imageBase64 and mediaType.");
  }
  return decodeVerifiedImage(body.imageBase64, body.mediaType, MAX_VISION_IMAGE_BYTES, "imageBase64");
}

/** Validate client-extracted video frames before a server video-understanding tool can forward them. */
export function validateVideoFrames(value) {
  // The API normalizes a missing videoFrames field to an empty array before
  // forwarding the validated request into the stream handler. Treat both forms
  // as an ordinary non-video request.
  if (value === undefined || (Array.isArray(value) && value.length === 0)) return [];
  if (!Array.isArray(value) || value.length > MAX_VIDEO_FRAME_COUNT) {
    throw new VisionInputError(`Supply 1 to ${MAX_VIDEO_FRAME_COUNT} sampled video frames.`, 413, "VISION_VIDEO_FRAME_COUNT");
  }
  const frames = [];
  let totalBytes = 0;
  let previousTimestamp = -1;
  for (const [index, frame] of value.entries()) {
    if (!frame || typeof frame !== "object" || Array.isArray(frame) || Object.keys(frame).some(key => !["timestamp", "imageBase64", "mediaType"].includes(key))) {
      throw new VisionInputError(`Video frame ${index + 1} must contain only timestamp, imageBase64, and mediaType.`, 400, "VISION_VIDEO_FRAME_INVALID");
    }
    const timestamp = Number(frame.timestamp);
    if (!Number.isFinite(timestamp) || timestamp < 0 || timestamp > 86_400 || timestamp <= previousTimestamp) {
      throw new VisionInputError("Video frame timestamps must be ascending values between 0 and 86,400 seconds.", 400, "VISION_VIDEO_TIMESTAMP_INVALID");
    }
    const image = decodeVerifiedImage(frame.imageBase64, frame.mediaType, MAX_VIDEO_FRAME_BYTES, `Video frame ${index + 1}`);
    totalBytes += image.imageBytes.byteLength;
    if (totalBytes > MAX_VIDEO_TOTAL_BYTES) {
      throw new VisionInputError(`Sampled video frames exceed the ${formatByteLimit(MAX_VIDEO_TOTAL_BYTES)} total image-data limit.`, 413, "VISION_VIDEO_TOO_LARGE");
    }
    frames.push({ timestamp, mediaType: image.mediaType, imageBase64: image.imageBase64 });
    previousTimestamp = timestamp;
  }
  return frames;
}

export function validateVideoName(value) {
  if (value === undefined || value === null || value === "") return "attached video";
  if (typeof value !== "string" || value.length > 180 || /[\\/\u0000-\u001f\u007f]/.test(value)) {
    throw new VisionInputError("videoName must be a simple filename up to 180 characters.", 400, "VISION_VIDEO_NAME_INVALID");
  }
  return value.trim() || "attached video";
}

export function clipVisionDescription(value) {
  const text = String(value || "").replace(/\u0000/g, "").trim();
  if (text.length <= MAX_VISION_DESCRIPTION_CHARS) return text;
  const suffix = "\n[Description clipped to the 12,000-character limit.]";
  return `${text.slice(0, MAX_VISION_DESCRIPTION_CHARS - suffix.length)}${suffix}`;
}
