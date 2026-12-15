export const MAX_VISION_IMAGE_BYTES = 1024 * 1024;
export const MAX_VISION_REQUEST_BYTES = 1_400_000;
export const MAX_VISION_DESCRIPTION_CHARS = 12_000;

const ALLOWED_MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BASE64_CHARS = Math.ceil(MAX_VISION_IMAGE_BYTES / 3) * 4;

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

export function validateVisionInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !["imageBase64", "mediaType"].includes(key))) {
    throw new VisionInputError("Send only imageBase64 and mediaType.");
  }
  if (typeof body.imageBase64 !== "string" || !body.imageBase64 || body.imageBase64.length > MAX_BASE64_CHARS || body.imageBase64.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.imageBase64)) {
    throw new VisionInputError("imageBase64 must be standard, padded Base64 for a JPEG, PNG, or WebP image.");
  }
  if (typeof body.mediaType !== "string" || !ALLOWED_MEDIA_TYPES.has(body.mediaType)) {
    throw new VisionInputError("Supported image media types are image/jpeg, image/png, and image/webp.", 415, "VISION_MEDIA_TYPE_UNSUPPORTED");
  }

  let binary;
  try {
    binary = atob(body.imageBase64);
  } catch {
    throw new VisionInputError("imageBase64 must be valid Base64.");
  }
  if (!binary.length || binary.length > MAX_VISION_IMAGE_BYTES || btoa(binary) !== body.imageBase64) {
    throw new VisionInputError("Images must contain 1 byte to 1 MiB of valid Base64-decoded data.", 413, "VISION_IMAGE_TOO_LARGE");
  }
  const imageBytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  if (!hasMediaTypeSignature(imageBytes, body.mediaType)) {
    throw new VisionInputError("The image bytes do not match the declared media type.", 415, "VISION_MEDIA_TYPE_MISMATCH");
  }
  return { imageBase64: body.imageBase64, imageBytes, mediaType: body.mediaType };
}

export function clipVisionDescription(value) {
  const text = String(value || "").replace(/\u0000/g, "").trim();
  if (text.length <= MAX_VISION_DESCRIPTION_CHARS) return text;
  const suffix = "\n[Description clipped to the 12,000-character limit.]";
  return `${text.slice(0, MAX_VISION_DESCRIPTION_CHARS - suffix.length)}${suffix}`;
}
