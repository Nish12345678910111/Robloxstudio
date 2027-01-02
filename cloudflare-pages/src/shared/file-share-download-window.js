const OWNER_FILE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PUBLIC_SHARE_ID_RE = /^[A-Za-z0-9_-]{24}$/;
const DOWNLOAD_WINDOW_PATH = "/nish1/file-share/download";
const DOWNLOAD_WINDOW_FEATURES = "popup,width=460,height=300,resizable=yes,scrollbars=no";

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

export function openFileShareDownloadWindow(type, id, windowImpl = globalThis.window) {
  const path = fileShareDownloadWindowPath(type, id);
  if (!path || typeof windowImpl?.open !== "function") return null;
  try {
    const popup = windowImpl.open(path, "_blank", DOWNLOAD_WINDOW_FEATURES);
    try { popup?.focus?.(); } catch {}
    return popup || null;
  } catch {
    return null;
  }
}

export function watchFileShareDownloadWindow(popup, onSettled, {
  windowImpl = globalThis.window,
  intervalMs = 200,
  timeoutMs = 60_000,
} = {}) {
  if (!popup || typeof windowImpl?.setInterval !== "function" || typeof windowImpl?.setTimeout !== "function") return () => {};

  let intervalId = null;
  let timeoutId = null;
  let settled = false;
  const stop = (notify = false) => {
    if (settled) return;
    settled = true;
    if (intervalId !== null) windowImpl.clearInterval(intervalId);
    if (timeoutId !== null) windowImpl.clearTimeout(timeoutId);
    if (notify) onSettled?.();
  };
  const check = () => {
    let closed = false;
    try { closed = Boolean(popup.closed); } catch { closed = true; }
    if (closed) stop(true);
  };

  intervalId = windowImpl.setInterval(check, intervalMs);
  timeoutId = windowImpl.setTimeout(() => stop(true), timeoutMs);
  check();
  return () => stop(false);
}
