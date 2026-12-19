import { normalizeVirtualFiles, resolveVirtualPath, safeVirtualPath } from "./nish-ai-virtual-tools.js";
import { isServerStoredPdfArtifact } from "./nish-ai-chat-artifacts.js";
import { safeTextFileMediaType } from "../../../functions/_lib/ai-text-files.js";

const FILE_MEDIA_TYPES = new Map([
  [".pdf", "application/pdf"], [".zip", "application/zip"], [".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  [".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], [".pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  [".odt", "application/vnd.oasis.opendocument.text"], [".epub", "application/epub+zip"], [".svg", "image/svg+xml"], [".png", "image/png"],
  [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".webp", "image/webp"], [".gif", "image/gif"], [".avif", "image/avif"],
  [".html", "text/html"], [".htm", "text/html"], [".css", "text/css"], [".js", "text/javascript"], [".mjs", "text/javascript"],
  [".json", "application/json"], [".csv", "text/csv;charset=utf-8"], [".md", "text/markdown"], [".txt", "text/plain"],
  [".lua", "text/plain"], [".luau", "text/plain"], [".xml", "application/xml"], [".yaml", "text/yaml"], [".yml", "text/yaml"],
  [".toml", "application/toml"], [".py", "text/x-python"], [".sh", "text/x-shellscript"], [".sql", "application/sql"],
  [".ts", "text/x-typescript"], [".tsx", "text/plain"], [".jsx", "text/plain"],
]);

export function normalizeChatFileLink(value) {
  const raw = String(value || "").trim().replace(/^sandbox:\/{1,2}/i, "").split(/[?#]/, 1)[0];
  if (!raw) return "";
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch {}
  try { return safeVirtualPath(decoded); } catch { return ""; }
}

const PINNED_ARTIFACT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PINNED_ARTIFACT_FILES = 20;
const MAX_PINNED_ARTIFACT_BYTES = 10 * 1024 * 1024;

function safeArtifactPath(artifact) {
  try { return safeVirtualPath(artifact?.filename); } catch { return ""; }
}

function safePinnedArtifactId(file) {
  const id = typeof file?.id === "string" ? file.id : "";
  return PINNED_ARTIFACT_ID_RE.test(id) ? id : "";
}

function artifactByteLength(artifact) {
  if (isServerStoredPdfArtifact(artifact)) return Number(artifact.size);
  if (typeof artifact?.content !== "string") return null;
  if (artifact.encoding === "base64") {
    const value = artifact.content;
    if (!value || value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
    try { return atob(value).length; } catch { return null; }
  }
  if (artifact.encoding !== undefined) return null;
  try { return new TextEncoder().encode(artifact.content).byteLength; } catch { return null; }
}

/** Keep only server-pinned metadata that matches an artifact event from this stream. */
export function normalizePinnedArtifactFiles(files, artifacts) {
  if (!Array.isArray(files) || !Array.isArray(artifacts)) return [];
  const emitted = new Map(artifacts.flatMap(artifact => {
    const id = safePinnedArtifactId(artifact);
    return id && (typeof artifact.content === "string" || isServerStoredPdfArtifact(artifact)) ? [[id, artifact]] : [];
  }));
  const seen = new Set();
  const output = [];
  let totalBytes = 0;
  for (const file of files.slice(0, MAX_PINNED_ARTIFACT_FILES)) {
    const id = safePinnedArtifactId(file);
    const artifact = emitted.get(id);
    if (!id || seen.has(id) || !artifact) continue;
    const filename = normalizeChatFileLink(file.filename);
    const artifactFilename = safeArtifactPath(artifact);
    const mediaType = typeof file.mediaType === "string" ? file.mediaType.trim() : "";
    const byteLength = Number(file.byteLength);
    const actualByteLength = artifactByteLength(artifact);
    if (!filename || filename !== artifactFilename || mediaType !== artifact.mediaType
      || !Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > MAX_PINNED_ARTIFACT_BYTES
      || actualByteLength !== byteLength || totalBytes + byteLength > MAX_PINNED_ARTIFACT_BYTES) continue;
    const metadata = { id, filename, mediaType, byteLength };
    if (isServerStoredPdfArtifact(artifact) && file.downloadUrl === artifact.downloadUrl) metadata.downloadUrl = artifact.downloadUrl;
    output.push(metadata);
    seen.add(id);
    totalBytes += byteLength;
  }
  return output;
}

/** Only expose artifacts named by the server's pinned_files event (plus older explicit pins). */
export function filterPinnedChatArtifacts(artifacts, pinnedArtifacts = []) {
  const pinnedIds = new Set((Array.isArray(pinnedArtifacts) ? pinnedArtifacts : []).map(safePinnedArtifactId).filter(Boolean));
  const pinnedPaths = new Set((Array.isArray(pinnedArtifacts) ? pinnedArtifacts : []).flatMap(file => {
    if (safePinnedArtifactId(file) || typeof file === "object" && file?.isPinned === false) return [];
    const filename = typeof file === "string" ? file : file?.filename || file?.path;
    try { return [safeVirtualPath(filename)]; } catch { return []; }
  }));
  return (Array.isArray(artifacts) ? artifacts : []).filter(artifact => {
    if (!artifact || typeof artifact !== "object") return false;
    const filename = safeArtifactPath(artifact);
    return Boolean(filename && (pinnedIds.has(String(artifact.id || "")) || artifact.isPinned === true || pinnedPaths.has(filename)));
  });
}

function resolveArtifact(artifacts, requested) {
  const usable = artifacts.filter(artifact => artifact && !artifact.expired
    && (typeof artifact.content === "string" || isServerStoredPdfArtifact(artifact)));
  return usable.find(artifact => safeArtifactPath(artifact) === requested)
    || usable.find(artifact => safeArtifactPath(artifact).split("/").at(-1) === requested.split("/").at(-1));
}

function artifactFromWorkspaceFile(filename, content) {
  const extension = filename.match(/\.[^.]+$/)?.[0]?.toLowerCase() || "";
  const binary = content.startsWith("base64:");
  let mediaType = FILE_MEDIA_TYPES.get(extension) || "";
  if (!mediaType && !binary) {
    try { mediaType = safeTextFileMediaType(filename); } catch {}
  }
  return {
    id: `workspace-${encodeURIComponent(filename)}`,
    filename,
    mediaType: mediaType || "application/octet-stream",
    content: binary ? content.slice("base64:".length) : content,
    ...(binary ? { encoding: "base64" } : {}),
  };
}

/** Resolve a sandbox:/ or relative file link to durable content from this chat. */
export function resolveSavedChatFile(value, { messages = [], workspaceFiles = [], messageId = "" } = {}) {
  const requested = normalizeChatFileLink(value);
  if (!requested) throw new Error("That file link does not point to a safe path in this browser chat.");
  const currentMessage = messages.find(message => message.id === messageId);
  const visibleArtifacts = message => {
    const pinnedIds = new Set((Array.isArray(message?.pinnedArtifacts) ? message.pinnedArtifacts : []).map(safePinnedArtifactId).filter(Boolean));
    return (Array.isArray(message?.artifacts) ? message.artifacts : []).filter(artifact =>
      artifact?.isPinned === true || pinnedIds.has(String(artifact?.id || ""))
    );
  };
  const candidates = [
    ...visibleArtifacts(currentMessage).slice().reverse(),
    ...messages.slice().reverse().filter(message => message.id !== messageId).flatMap(message => visibleArtifacts(message).slice().reverse()),
  ];
  const savedArtifact = resolveArtifact(candidates, requested);
  if (savedArtifact) return savedArtifact;

  const files = normalizeVirtualFiles(workspaceFiles);
  const filename = resolveVirtualPath(requested, files);
  const artifact = artifactFromWorkspaceFile(filename, files.get(filename));
  if (artifact.mediaType === "application/pdf") {
    const sidecar = files.get(`${filename}.design.json`);
    if (sidecar && !sidecar.startsWith("base64:")) {
      try {
        const previewSpec = JSON.parse(sidecar);
        if (previewSpec && typeof previewSpec === "object" && ["designed-pdf", "vector-pdf", "nish-pdf-design", "nish-pdf-svg"].includes(previewSpec.kind)) artifact.previewSpec = previewSpec;
      } catch {}
    }
  }
  return artifact;
}
