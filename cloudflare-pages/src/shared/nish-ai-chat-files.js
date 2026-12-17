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

function safeArtifactPath(artifact) {
  try { return safeVirtualPath(artifact?.filename); } catch { return ""; }
}

function pinnedFilePath(file) {
  const filename = typeof file === "string" ? file : file?.filename || file?.path;
  if (typeof file === "object" && file?.isPinned === false) return "";
  try { return safeVirtualPath(filename); } catch { return ""; }
}

/** Only expose message attachments that were explicitly pinned for that turn/context. */
export function filterPinnedChatArtifacts(artifacts, pinnedFiles = []) {
  const pinned = new Set((Array.isArray(pinnedFiles) ? pinnedFiles : []).map(pinnedFilePath).filter(Boolean));
  return (Array.isArray(artifacts) ? artifacts : []).filter(artifact => {
    if (!artifact || typeof artifact !== "object") return false;
    const filename = safeArtifactPath(artifact);
    return Boolean(filename && (isServerStoredPdfArtifact(artifact) || artifact.isPinned === true || pinned.has(filename)));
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
  const candidates = [
    ...(currentMessage?.artifacts || []).slice().reverse(),
    ...messages.slice().reverse().filter(message => message.id !== messageId).flatMap(message => (message.artifacts || []).slice().reverse()),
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
