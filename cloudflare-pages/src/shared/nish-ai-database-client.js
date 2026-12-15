export const AI_DATABASE_SELECTION_KEY = "nish-ai-selected-database-v1";

export function formatAIDatabaseBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1_000) return `${Math.floor(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let scaled = bytes;
  let index = -1;
  do { scaled /= 1024; index++; } while (scaled >= 1024 && index < units.length - 1);
  return `${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)} ${units[index]}`;
}

export async function aiDatabaseRequest(url, options = {}, { responseType = "json" } = {}) {
  const headers = new Headers(options.headers || {});
  if (!headers.has("accept")) headers.set("accept", responseType === "blob" ? "application/octet-stream" : "application/json");
  const response = await fetch(url, {
    ...options,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
  });
  let data;
  if (responseType === "blob") data = response.ok ? await response.blob() : await response.json().catch(() => ({}));
  else data = await response.json().catch(() => ({}));
  return { response, data };
}

export function getSelectedAIDatabase() {
  try {
    const value = sessionStorage.getItem(AI_DATABASE_SELECTION_KEY) || "";
    return /^AI_Database_[1-9]\d*$/.test(value) ? value : "";
  } catch { return ""; }
}

export function setSelectedAIDatabase(value) {
  const id = String(value || "").trim();
  if (!/^AI_Database_[1-9]\d*$/.test(id)) return false;
  try { sessionStorage.setItem(AI_DATABASE_SELECTION_KEY, id); return true; }
  catch { return false; }
}
