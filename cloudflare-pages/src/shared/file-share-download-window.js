const OWNER_FILE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PUBLIC_SHARE_ID_RE = /^[A-Za-z0-9_-]{24}$/;
const DOWNLOAD_WINDOW_PATH = "/nish1/file-share/download";
const DOWNLOAD_FRAME_TIMEOUT_MS = 15 * 60_000;
const DOWNLOAD_FRAME_CLEANUP_DELAY_MS = 35_000;

export const FILE_SHARE_DOWNLOAD_FRAME_MESSAGE_TYPE = "nish:file-share-download";

export function fileShareDownloadWindowPath(type, id) {
  const normalizedId = String(id || "");
  if (type === "owner" && OWNER_FILE_ID_RE.test(normalizedId)) {
    return `${DOWNLOAD_WINDOW_PATH}/owner/${encodeURIComponent(normalizedId)}`;
  }
  if (type === "share" && PUBLIC_SHARE_ID_RE.test(normalizedId)) {
    return `${DOWNLOAD_WINDOW_PATH}/share/${encodeURIComponent(normalizedId)}`;
  }
  return "";
}

/**
 * Load the same-origin download page in an off-screen iframe instead of opening
 * a visible tab. The child page does the normal access check and byte
 * verification, then posts a small status message back to this page.
 */
export function startFileShareDownloadFrame(type, id, onMessage, {
  documentImpl = globalThis.document,
  windowImpl = globalThis.window,
  timeoutMs = DOWNLOAD_FRAME_TIMEOUT_MS,
  cleanupDelayMs = DOWNLOAD_FRAME_CLEANUP_DELAY_MS,
  onCleanup,
} = {}) {
  const path = fileShareDownloadWindowPath(type, id);
  const origin = String(windowImpl?.location?.origin || "");
  if (!path || !origin || !documentImpl?.body?.append
    || typeof documentImpl.createElement !== "function"
    || typeof windowImpl?.addEventListener !== "function"
    || typeof windowImpl?.removeEventListener !== "function"
    || typeof windowImpl?.setTimeout !== "function"
    || typeof windowImpl?.clearTimeout !== "function") return null;

  let frame;
  try { frame = documentImpl.createElement("iframe"); }
  catch { return null; }
  if (!frame) return null;

  let cleaned = false;
  let timeoutId = null;
  let cleanupId = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (timeoutId !== null) windowImpl.clearTimeout(timeoutId);
    if (cleanupId !== null) windowImpl.clearTimeout(cleanupId);
    windowImpl.removeEventListener("message", handleMessage);
    try { frame.remove?.(); } catch {}
    try { onCleanup?.(cleanup); } catch {}
  };
  const notify = message => {
    try { onMessage?.(message); } catch {}
  };
  const handleMessage = event => {
    if (event?.origin !== origin || event?.source !== frame.contentWindow
      || event?.data?.type !== FILE_SHARE_DOWNLOAD_FRAME_MESSAGE_TYPE) return;
    const status = String(event.data.status || "");
    if (!["preparing", "started", "error"].includes(status)) return;
    const message = { status };
    if (status === "error" && typeof event.data.error === "string") {
      message.error = event.data.error.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
    }
    notify(message);
    if (status === "started") {
      if (timeoutId !== null) windowImpl.clearTimeout(timeoutId);
      timeoutId = null;
      cleanupId = windowImpl.setTimeout(cleanup, cleanupDelayMs);
    } else if (status === "error") {
      cleanup();
    }
  };

  try {
    frame.title = "Secure File Share download";
    frame.tabIndex = -1;
    frame.referrerPolicy = "no-referrer";
    frame.setAttribute?.("aria-hidden", "true");
    Object.assign(frame.style || {}, {
      position: "fixed",
      left: "-10000px",
      top: "0",
      width: "1px",
      height: "1px",
      opacity: "0",
      pointerEvents: "none",
      border: "0",
    });
    windowImpl.addEventListener("message", handleMessage);
    documentImpl.body.append(frame);
    frame.src = path;
    timeoutId = windowImpl.setTimeout(() => {
      notify({ status: "timeout" });
      cleanup();
    }, timeoutMs);
    return cleanup;
  } catch {
    cleanup();
    return null;
  }
}
