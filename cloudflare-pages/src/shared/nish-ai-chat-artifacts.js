const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PDF_FILENAME_RE = /^[A-Za-z0-9_. ()-]{1,116}\.pdf$/i;
export const AI_CHAT_ARTIFACT_MAX_BYTES = 8 * 1024 * 1024;
const PREVIEW_SPEC_KINDS = new Set(["designed-pdf", "vector-pdf", "nish-pdf-design", "nish-pdf-svg"]);

export function isServerStoredPdfArtifact(artifact) {
  if (!artifact || typeof artifact !== "object" || artifact.serverStored !== true) return false;
  const id = String(artifact.id || "");
  const filename = String(artifact.filename || "");
  const size = Number(artifact.size);
  const pageCount = Number(artifact.pageCount);
  const sha256 = String(artifact.sha256 || "");
  const expiresAt = String(artifact.expiresAt || "");
  return UUID_RE.test(id)
    && artifact.mediaType === "application/pdf"
    && PDF_FILENAME_RE.test(filename) && !filename.includes("..")
    && artifact.downloadUrl === `/api/ai-artifacts/${id}`
    && Number.isSafeInteger(size) && size > 0 && size <= AI_CHAT_ARTIFACT_MAX_BYTES
    && Number.isInteger(pageCount) && pageCount >= 1 && pageCount <= 12
    && /^[0-9a-f]{64}$/i.test(sha256)
    && Number.isFinite(Date.parse(expiresAt));
}

export function isServerPdfArtifactExpired(artifact, now = Date.now()) {
  if (artifact?.expired === true) return true;
  if (!isServerStoredPdfArtifact(artifact)) return false;
  return Date.parse(artifact.expiresAt) <= now;
}

export function normalizeServerStoredPdfArtifact(artifact) {
  if (!isServerStoredPdfArtifact(artifact)) return null;
  const normalized = {
    id: artifact.id,
    filename: artifact.filename,
    mediaType: "application/pdf",
    size: Number(artifact.size),
    sha256: String(artifact.sha256).toLowerCase(),
    pageCount: Number(artifact.pageCount),
    downloadUrl: `/api/ai-artifacts/${artifact.id}`,
    expiresAt: new Date(artifact.expiresAt).toISOString(),
    serverStored: true,
    ...(isServerPdfArtifactExpired(artifact) ? { expired: true } : {}),
  };
  const previewSpec = artifact.previewSpec;
  if (previewSpec && typeof previewSpec === "object" && !Array.isArray(previewSpec)
    && PREVIEW_SPEC_KINDS.has(previewSpec.kind) && Number(previewSpec.pageCount) === normalized.pageCount) {
    try {
      const serialized = JSON.stringify(previewSpec);
      if (serialized.length <= 180_000) normalized.previewSpec = JSON.parse(serialized);
    } catch {}
  }
  return normalized;
}

function filenameFromDisposition(value) {
  const header = String(value || "");
  const encoded = header.match(/(?:^|;)\s*filename\*=UTF-8''([^;]+)/i);
  if (encoded) {
    try { return decodeURIComponent(encoded[1].trim().replace(/^"|"$/g, "")); } catch { return ""; }
  }
  const basic = header.match(/(?:^|;)\s*filename="?([^";]+)"?/i);
  return basic?.[1]?.trim() || "";
}

function bytesToHex(bytes) {
  return [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
}

export async function fetchVerifiedServerPdf(artifact, { signal, fetchImpl = fetch } = {}) {
  if (!isServerStoredPdfArtifact(artifact)) throw new Error("This PDF download reference is invalid.");
  if (isServerPdfArtifactExpired(artifact)) throw new Error("This secure PDF download has expired. Generate the PDF again to create a new link.");
  if (typeof fetchImpl !== "function") throw new Error("Secure PDF downloads are unavailable in this browser.");

  let response;
  try {
    response = await fetchImpl(`/api/ai-artifacts/${artifact.id}`, {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
      headers: { accept: "application/pdf" },
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error("The secure PDF download could not be reached. Check your connection and retry.");
  }
  if (response.status === 401) {
    const error = new Error("Sign in again to download this PDF.");
    error.code = "AUTH_REQUIRED";
    throw error;
  }
  if (response.status === 404 || response.status === 410) throw new Error("This secure PDF download was not found or has expired. Generate the PDF again.");
  if (!response.ok) throw new Error("The secure PDF download is temporarily unavailable. Retry in a moment.");

  const mediaType = String(response.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  const filename = filenameFromDisposition(response.headers.get("content-disposition"));
  const sizeHeader = Number(response.headers.get("content-length"));
  const pageCountHeader = Number(response.headers.get("x-pdf-page-count"));
  const hashHeader = String(response.headers.get("x-artifact-sha256") || "").toLowerCase();
  if (mediaType !== "application/pdf" || filename !== artifact.filename
    || !Number.isSafeInteger(sizeHeader) || sizeHeader !== Number(artifact.size)
    || pageCountHeader !== Number(artifact.pageCount)
    || hashHeader !== String(artifact.sha256).toLowerCase()) {
    throw new Error("The server response did not match this PDF's verified metadata.");
  }

  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (!bytes.byteLength || bytes.byteLength > AI_CHAT_ARTIFACT_MAX_BYTES || bytes.byteLength !== sizeHeader) {
    throw new Error("The PDF download was incomplete or exceeded its verified size.");
  }
  const header = new TextDecoder().decode(bytes.subarray(0, 8));
  const trailer = new TextDecoder().decode(bytes.subarray(Math.max(0, bytes.byteLength - 1_024))).trimEnd();
  if (!/^%PDF-1\.[0-9]$/.test(header.slice(0, 8)) || !trailer.endsWith("%%EOF")) throw new Error("The downloaded bytes are not a complete PDF file.");
  const subtle = globalThis.crypto?.subtle;
  if (!subtle?.digest) throw new Error("This browser cannot verify the secure PDF checksum.");
  const digest = await subtle.digest("SHA-256", bytes);
  if (bytesToHex(new Uint8Array(digest)) !== hashHeader) throw new Error("The PDF checksum did not match its verified server record.");
  return new Blob([bytes], { type: "application/pdf" });
}
