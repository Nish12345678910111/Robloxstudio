import { NISH_ONLINE_GAMES } from "./nish-online-games-catalog.js";

export const NISH_ONLINE_GAMES_STORAGE_KEY = "nish-online-games-progress:v1";
const DEFAULT_PROGRESS = Object.freeze({ unlockedLevel: 1, lastPlayedLevel: 1, bestScore: 0, starts: 0, wins: 0 });
const MAX_LEVEL = Math.max(...NISH_ONLINE_GAMES.map(game => game.maxLevels));
const GAME_IDS = new Set(NISH_ONLINE_GAMES.map(game => game.id));

const safeInteger = (value, fallback, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value >= 0 ? Math.min(value, max) : fallback;

function normalizeSingleGameProgress(value, maxLevels) {
  const unlockedLevel = Math.min(maxLevels, Math.max(1, safeInteger(value?.unlockedLevel, 1, maxLevels)));
  return {
    unlockedLevel,
    lastPlayedLevel: Math.min(unlockedLevel, Math.max(1, safeInteger(value?.lastPlayedLevel, 1, maxLevels))),
    bestScore: safeInteger(value?.bestScore, 0, 1_000_000_000),
    starts: safeInteger(value?.starts, 0, 1_000_000_000),
    wins: safeInteger(value?.wins, 0, 1_000_000_000),
  };
}

export function createEmptyGameProgress() {
  return Object.fromEntries(NISH_ONLINE_GAMES.map(game => [game.id, { ...DEFAULT_PROGRESS }]));
}

export function normalizeGameProgress(value) {
  const normalized = createEmptyGameProgress();
  if (!value || typeof value !== "object" || Array.isArray(value)) return normalized;
  const source = value.games && typeof value.games === "object" && !Array.isArray(value.games) ? value.games : value;
  for (const game of NISH_ONLINE_GAMES) {
    if (GAME_IDS.has(game.id)) normalized[game.id] = normalizeSingleGameProgress(source[game.id], game.maxLevels);
  }
  return normalized;
}

export function loadGameProgress(storage) {
  try {
    const target = storage === undefined ? globalThis.localStorage : storage;
    if (!target || typeof target.getItem !== "function") return createEmptyGameProgress();
    const raw = target.getItem(NISH_ONLINE_GAMES_STORAGE_KEY);
    if (!raw) return createEmptyGameProgress();
    return normalizeGameProgress(JSON.parse(raw));
  } catch {
    return createEmptyGameProgress();
  }
}

export function saveGameProgress(progress, storage) {
  try {
    const target = storage === undefined ? globalThis.localStorage : storage;
    if (!target || typeof target.setItem !== "function") return false;
    target.setItem(NISH_ONLINE_GAMES_STORAGE_KEY, JSON.stringify({ version: 1, games: normalizeGameProgress(progress) }));
    return true;
  } catch {
    return false;
  }
}

export function recordGameStart(progress, gameId, level) {
  if (!GAME_IDS.has(gameId)) return normalizeGameProgress(progress);
  const next = normalizeGameProgress(progress);
  const game = NISH_ONLINE_GAMES.find(item => item.id === gameId);
  const current = next[gameId];
  const selectedLevel = Math.min(current.unlockedLevel, game.maxLevels, Math.max(1, safeInteger(level, 1, game.maxLevels)));
  next[gameId] = { ...current, lastPlayedLevel: selectedLevel, starts: Math.min(1_000_000_000, current.starts + 1) };
  return next;
}

export function recordGameOutcome(progress, gameId, outcome = {}) {
  if (!GAME_IDS.has(gameId)) return normalizeGameProgress(progress);
  const next = normalizeGameProgress(progress);
  const game = NISH_ONLINE_GAMES.find(item => item.id === gameId);
  const current = next[gameId];
  const level = Math.min(game.maxLevels, current.unlockedLevel, Math.max(1, safeInteger(outcome.level, 1, game.maxLevels)));
  const score = safeInteger(outcome.score, 0, 1_000_000_000);
  const won = outcome.won === true;
  next[gameId] = {
    ...current,
    bestScore: Math.max(current.bestScore, score),
    wins: Math.min(1_000_000_000, current.wins + Number(won)),
    unlockedLevel: won ? Math.min(game.maxLevels, Math.max(current.unlockedLevel, level + 1)) : current.unlockedLevel,
    lastPlayedLevel: won ? Math.min(game.maxLevels, level + 1) : level,
  };
  return next;
}

export function getGameProgressSummary(progress, gameId) {
  const game = NISH_ONLINE_GAMES.find(item => item.id === gameId);
  if (!game) return { ...DEFAULT_PROGRESS };
  return normalizeGameProgress(progress)?.[gameId] || { ...DEFAULT_PROGRESS };
}

export function clearGameProgress(storage) {
  try {
    const target = storage === undefined ? globalThis.localStorage : storage;
    if (!target || typeof target.removeItem !== "function") return false;
    target.removeItem(NISH_ONLINE_GAMES_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export { MAX_LEVEL as NISH_ONLINE_GAMES_MAX_LEVEL };
