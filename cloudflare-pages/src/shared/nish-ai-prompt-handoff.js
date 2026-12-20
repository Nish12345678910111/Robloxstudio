export const NISH_AI_PROMPT_HANDOFF_KEY = "nish_ai_prompt_handoff";
export const NISH_AI_PROMPT_HANDOFF_HASH_PREFIX = "#nish_ai_prompt_handoff=";
export const MAX_PROMPT_HANDOFF_SYSTEM_CHARS = 4_000;
export const MAX_PROMPT_HANDOFF_USER_CHARS = 8_000;

export function normalizeNishPromptHandoff(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const userPrompt = typeof value.userPrompt === "string" ? value.userPrompt.trim().slice(0, MAX_PROMPT_HANDOFF_USER_CHARS) : "";
  const systemPrompt = typeof value.systemPrompt === "string" ? value.systemPrompt.trim().slice(0, MAX_PROMPT_HANDOFF_SYSTEM_CHARS) : "";
  if (!userPrompt && !systemPrompt) return null;
  return Object.freeze({
    title: typeof value.title === "string" ? value.title.trim().slice(0, 160) : "PromptVault handoff",
    systemPrompt,
    userPrompt,
    sourceTool: typeof value.sourceTool === "string" ? value.sourceTool.slice(0, 200) : "/ai-prompts/library",
    autoRun: false,
    timestamp: Number.isFinite(Number(value.timestamp)) ? Number(value.timestamp) : Date.now(),
  });
}

export function buildNishPromptHandoffHash(value) {
  const handoff = normalizeNishPromptHandoff(value);
  if (!handoff) throw new Error("A prompt handoff needs a user prompt or system instruction.");
  return `${NISH_AI_PROMPT_HANDOFF_HASH_PREFIX}${encodeURIComponent(JSON.stringify(handoff))}`;
}

export function parseNishPromptHandoffHash(hash) {
  const source = String(hash || "");
  if (!source.startsWith(NISH_AI_PROMPT_HANDOFF_HASH_PREFIX)) return null;
  try { return normalizeNishPromptHandoff(JSON.parse(decodeURIComponent(source.slice(NISH_AI_PROMPT_HANDOFF_HASH_PREFIX.length)))); }
  catch { return null; }
}

export function buildNishPromptHandoffLoginNext(value, { storage = null, pathname = "/nishaichat", search = "", hash = "" } = {}) {
  let safePath = String(pathname || "/nishaichat");
  if (!safePath.startsWith("/") || safePath.startsWith("//") || safePath.includes("\\") || /[?#]/.test(safePath)) safePath = "/nishaichat";
  const safeSearch = String(search || "").startsWith("?") && !String(search).includes("#") ? String(search) : "";
  const base = `${safePath}${safeSearch}`;
  const handoff = normalizeNishPromptHandoff(value);
  if (!handoff) return `${base}${String(hash || "")}`;
  try {
    if (typeof storage?.setItem !== "function") throw new Error("Handoff storage is unavailable.");
    storage.setItem(NISH_AI_PROMPT_HANDOFF_KEY, JSON.stringify(handoff));
    return base;
  } catch {
    return `${base}${buildNishPromptHandoffHash(handoff)}`;
  }
}

export function readNishPromptHandoff({ storage = null, hash = "" } = {}) {
  try {
    const raw = storage?.getItem?.(NISH_AI_PROMPT_HANDOFF_KEY);
    if (raw) {
      const parsed = normalizeNishPromptHandoff(JSON.parse(raw));
      if (parsed) {
        try { storage.removeItem(NISH_AI_PROMPT_HANDOFF_KEY); } catch {}
        return { handoff: parsed, source: "storage" };
      }
    }
  } catch {}
  const fromHash = parseNishPromptHandoffHash(hash);
  return fromHash ? { handoff: fromHash, source: "url" } : null;
}
