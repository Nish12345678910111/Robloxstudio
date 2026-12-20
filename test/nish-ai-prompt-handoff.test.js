import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  NISH_AI_PROMPT_HANDOFF_KEY,
  buildNishPromptHandoffHash,
  buildNishPromptHandoffLoginNext,
  normalizeNishPromptHandoff,
  parseNishPromptHandoffHash,
  readNishPromptHandoff,
} from "../cloudflare-pages/src/shared/nish-ai-prompt-handoff.js";

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

const prompt = Object.freeze({
  title: "Roblox Luau review",
  systemPrompt: "Review carefully, state assumptions, and do not invent API behavior.",
  userPrompt: "Check this script for bugs and explain the fix.",
  sourceTool: "/ai-prompts/bug-report-prompt-maker",
  autoRun: true,
  timestamp: 1234,
});
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("PromptVault handoff is bounded, normalized, manual-send only, and round-trips through a URL fragment", () => {
  const hash = buildNishPromptHandoffHash(prompt);
  const parsed = parseNishPromptHandoffHash(hash);
  assert.equal(parsed.title, prompt.title);
  assert.equal(parsed.systemPrompt, prompt.systemPrompt);
  assert.equal(parsed.userPrompt, prompt.userPrompt);
  assert.equal(parsed.sourceTool, prompt.sourceTool);
  assert.equal(parsed.autoRun, false);
  assert.equal(parsed.timestamp, prompt.timestamp);
  assert.equal(normalizeNishPromptHandoff({ title: "empty" }), null);
  assert.equal(normalizeNishPromptHandoff({ userPrompt: "x".repeat(9_000) }).userPrompt.length, 8_000);
  assert.equal(normalizeNishPromptHandoff({ systemPrompt: "x".repeat(5_000) }).systemPrompt.length, 4_000);
  assert.equal(parseNishPromptHandoffHash("#other=value"), null);
});

test("sign-in redirect persists a handoff in local storage and falls back to the URL fragment if storage fails", () => {
  const storage = new MemoryStorage();
  const next = buildNishPromptHandoffLoginNext(prompt, { storage, pathname: "/nishaichat", search: "?from=promptvault" });
  assert.equal(next, "/nishaichat?from=promptvault");
  assert.deepEqual(JSON.parse(storage.getItem(NISH_AI_PROMPT_HANDOFF_KEY)), { ...prompt, autoRun: false });

  const fallback = buildNishPromptHandoffLoginNext(prompt, {
    storage: { setItem() { throw new Error("blocked"); } },
    pathname: "/nishaichat",
    search: "?from=promptvault",
  });
  assert.equal(fallback.startsWith("/nishaichat?from=promptvault#nish_ai_prompt_handoff="), true);
  assert.deepEqual(parseNishPromptHandoffHash(fallback.slice(fallback.indexOf("#"))), { ...prompt, autoRun: false });
  assert.equal(buildNishPromptHandoffLoginNext(prompt, { pathname: "//attacker.example" }).startsWith("/nishaichat#"), true);
});

test("the receiving chat consumes stored handoffs once and can recover from its URL fallback", () => {
  const storage = new MemoryStorage();
  storage.setItem(NISH_AI_PROMPT_HANDOFF_KEY, JSON.stringify(prompt));
  const stored = readNishPromptHandoff({ storage });
  assert.equal(stored.source, "storage");
  assert.equal(stored.handoff.userPrompt, prompt.userPrompt);
  assert.equal(storage.getItem(NISH_AI_PROMPT_HANDOFF_KEY), null);
  assert.equal(readNishPromptHandoff({ storage }), null);

  const fromUrl = readNishPromptHandoff({ hash: buildNishPromptHandoffHash(prompt) });
  assert.equal(fromUrl.source, "url");
  assert.equal(fromUrl.handoff.systemPrompt, prompt.systemPrompt);
});

test("unauthenticated Nish AI Chat preserves a consumed handoff across the shared sign-in redirect", () => {
  const chat = read("../cloudflare-pages/src/shared/TempAIChatPage.jsx");
  const routes = read("../cloudflare-pages/src/main.jsx");
  assert.match(chat, /promptHandoffRef\.current = handoffResult\.handoff/);
  assert.match(chat, /getNishAIChatLoginUrl\(promptHandoffRef\.current\)/);
  assert.match(chat, /onClick=\{event => \{ event\.preventDefault\(\); location\.assign\(getNishAIChatLoginUrl\(promptHandoffRef\.current\)\); \}\}/);
  assert.match(routes, /safeAccountNextPath\(params\.get\("next"\) \|\| defaultNext\)/);
  assert.match(routes, /location\.replace\(next\)/);
});
