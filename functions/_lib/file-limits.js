export const KIB = 1024;
export const MIB = 1024 * KIB;

// Request-scoped file extraction: the original bytes are never persisted.
export const AI_FILE_MAX_BYTES = 4 * MIB;
export const AI_FILE_MAX_MULTIPART_OVERHEAD_BYTES = 64 * KIB;
export const AI_FILE_MAX_REQUEST_BYTES = AI_FILE_MAX_BYTES + AI_FILE_MAX_MULTIPART_OVERHEAD_BYTES;
export const AI_FILE_MAX_EXTRACTED_BYTES = 128 * KIB;
export const AI_FILE_MAX_ARCHIVE_BYTES = 10 * MIB;
export const AI_FILE_MAX_ARCHIVE_ENTRIES = 50;
export const AI_FILE_MAX_ENTRIES = 50;

// Persistent numbered PostgreSQL vaults. The 4 MiB limit is only for a single
// multipart request; resumable 3 MiB chunks allow files up to 16 MiB.
export const AI_DATABASE_MAX_FILE_BYTES = 16 * MIB;
export const AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES = 4 * MIB;
export const AI_DATABASE_DIRECT_UPLOAD_MAX_REQUEST_BYTES = AI_DATABASE_DIRECT_UPLOAD_MAX_BYTES + AI_FILE_MAX_MULTIPART_OVERHEAD_BYTES;
export const AI_DATABASE_UPLOAD_CHUNK_BYTES = 3 * MIB;
export const AI_DATABASE_UPLOAD_CONTROL_MAX_REQUEST_BYTES = 8 * KIB;

// File Share uploads are relayed through Vercel. Raw 3 MiB chunks stay below
// Vercel's 4.5 MB function ingress ceiling; completed files are capped at 45 MiB.
export const FILE_SHARE_MAX_FILE_BYTES = 45 * MIB;
export const FILE_SHARE_UPLOAD_CHUNK_BYTES = 3 * MIB;
export const FILE_SHARE_UPLOAD_CHUNK_MAX_REQUEST_BYTES = FILE_SHARE_UPLOAD_CHUNK_BYTES;
export const FILE_SHARE_SHARE_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
export const FILE_SHARE_UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1_000;

// Vercel's 4.5 MB function ingress is the tightest hop for JSON/Base64 vision
// requests. A 3 MiB image encodes to 4 MiB of Base64, leaving room for JSON.
export const MAX_VISION_SOURCE_BYTES = 25 * MIB;
export const MAX_VISION_IMAGE_BYTES = 3 * MIB;
export const MAX_VISION_REQUEST_BYTES = 4_500_000;
export const MAX_VISION_DESCRIPTION_CHARS = 12_000;
export const MAX_VIDEO_FRAME_COUNT = 8;
export const MAX_VIDEO_FRAME_BYTES = 512 * KIB;
export const MAX_VIDEO_TOTAL_BYTES = MAX_VIDEO_FRAME_COUNT * MAX_VIDEO_FRAME_BYTES;

export const MAX_AI_CHAT_REQUEST_BYTES = 8 * MIB;
export const MAX_AI_MEMORY_UPDATE_REQUEST_BYTES = 16 * KIB;
export const MAX_AI_API_FILE_ATTACHMENTS = 8;
export const MAX_AI_API_FILE_ATTACHMENT_CHARS = 12_000;
export const MAX_AI_API_FILE_ATTACHMENTS_TOTAL_CHARS = 24_000;

export const AI_CHAT_ARTIFACT_MAX_BYTES = 8 * MIB;
export const AI_CHAT_ARTIFACT_MAX_COUNT = 10;
export const AI_CHAT_ARTIFACT_MAX_USER_BYTES = 32 * MIB;
export const AI_XLSX_ARTIFACT_MAX_BYTES = 10 * MIB;

export function formatByteLimit(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return "0 bytes";
  if (value >= MIB) {
    const mib = value / MIB;
    return `${Number.isInteger(mib) ? mib : Number(mib.toFixed(2))} MiB`;
  }
  if (value >= KIB) {
    const kib = value / KIB;
    return `${Number.isInteger(kib) ? kib : Number(kib.toFixed(2))} KiB`;
  }
  return `${Math.floor(value)} bytes`;
}
