import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NISH_ONLINE_GAMES } from "../cloudflare-pages/src/shared/nish-online-games-catalog.js";
import { createGameState, GAME_HEIGHT, GAME_WIDTH, stepGame } from "../cloudflare-pages/src/shared/nish-online-games-engine.js";
import { drawGameFrame } from "../cloudflare-pages/src/shared/nish-online-games-renderer.js";
import { clearGameProgress, createEmptyGameProgress, getGameProgressSummary, loadGameProgress, NISH_ONLINE_GAMES_STORAGE_KEY, normalizeGameProgress, recordGameOutcome, recordGameStart, saveGameProgress } from "../cloudflare-pages/src/shared/nish-online-games-storage.js";
import { DIRECTORY_ITEMS } from "../cloudflare-pages/src/shared/productionsDirectoryData.js";
import { PRODUCTION_PRESENCE_SLUGS, getProductionPresenceIdentity } from "../cloudflare-pages/src/shared/production-presence-registry.js";
import { getProductionPath, getProductionSeo, PRODUCTION_ROUTE_PATHS, PRODUCTION_SUITES, resolveProductionRoute } from "../cloudflare-pages/src/shared/productionsRegistry.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

function memoryStorage(initial = null) {
  const values = new Map(initial ? [[NISH_ONLINE_GAMES_STORAGE_KEY, initial]] : []);
  return {
    values,
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
}

function findRoute(path) {
  return PRODUCTION_ROUTE_PATHS.includes(path);
}

test("Nish Online Games registers nine distinct 50-level solo games across 2D and 3D", () => {
  assert.equal(NISH_ONLINE_GAMES.length, 9);
  assert.equal(new Set(NISH_ONLINE_GAMES.map(game => game.id)).size, 9);
  assert.deepEqual(NISH_ONLINE_GAMES.map(game => game.mode).sort(), ["2D", "2D", "2D", "2D", "2D", "2D", "3D", "3D", "3D"]);
  assert.ok(NISH_ONLINE_GAMES.every(game => game.maxLevels === 50 && game.controls && game.goal));
  assert.ok(NISH_ONLINE_GAMES.every(game => game.description.length > 40));
});

test("the arcade suite, game routes, directory entry, SEO canonicals, and live presence use the requested URL family", () => {
  const suite = PRODUCTION_SUITES.find(item => item.slug === "nish1/nishonlinegames");
  assert.ok(suite);
  assert.equal(getProductionPath(suite.slug), "/nish1/nishonlinegames");
  assert.ok(findRoute("/nish1/nishonlinegames"));
  assert.equal(resolveProductionRoute("/nish1/nishonlinegames")?.suite.slug, suite.slug);
  assert.equal(suite.tools.length, 9);
  const directoryCard = DIRECTORY_ITEMS.find(item => item.suiteSlug === suite.slug);
  assert.equal(directoryCard?.href, "/nish1/nishonlinegames");
  assert.equal(directoryCard?.category, "Gaming");
  assert.ok(PRODUCTION_PRESENCE_SLUGS.includes(suite.slug));
  assert.deepEqual(getProductionPresenceIdentity("/nish1/nishonlinegames/orbit-runner-3d?from=arcade"), { service: "nish1", productionSlug: suite.slug });
  assert.equal(getProductionSeo(suite.slug).canonical, "https://nishproductions.pages.dev/nish1/nishonlinegames");
  assert.equal(getProductionSeo(suite.slug).title, "Nish Online Games — Browser Arcade | Nish Productions");
  assert.match(getProductionSeo(suite.slug).description, /nine solo browser games/i);

  for (const game of NISH_ONLINE_GAMES) {
    const path = `/nish1/nishonlinegames/${game.id}`;
    assert.ok(findRoute(path), `${path} is in the production route table`);
    assert.equal(resolveProductionRoute(path)?.tool.slug, game.id);
    assert.equal(getProductionSeo(suite.slug, game.id).canonical, `https://nishproductions.pages.dev${path}`);
    assert.equal(getProductionPresenceIdentity(path)?.productionSlug, suite.slug);
  }
});

test("every game initializes repeatable, bounded gameplay state and accepts fixed-step updates", () => {
  assert.equal(GAME_WIDTH, 960);
  assert.equal(GAME_HEIGHT, 540);
  for (const game of NISH_ONLINE_GAMES) {
    const first = createGameState(game.id, 50, 12345);
    const second = createGameState(game.id, 50, 12345);
    assert.equal(first.status, "playing");
    assert.equal(first.level, 50);
    assert.deepEqual(first, second, `${game.id} is deterministic for a given level and seed`);
    stepGame(first, {}, 1 / 60);
    assert.ok(Number.isFinite(first.elapsed));
    assert.ok(first.elapsed > 0);
    assert.ok(first.elapsed <= 0.05);
  }
  assert.throws(() => createGameState("not-a-game"), /registered Nish Online Games/);
});

test("Neon Dash jump input lifts the runner and Crystal Breaker scores crystal collisions", () => {
  const runner = createGameState("neon-dash", 1, 42);
  stepGame(runner, { jump: true }, 0.08);
  assert.ok(runner.jumpY > 0);
  assert.equal(runner.lane, 1);
  stepGame(runner, { left: true }, 0.05);
  assert.equal(runner.lane, 0);

  const breaker = createGameState("crystal-breaker", 1, 42);
  const brick = breaker.bricks[0];
  breaker.ball.x = brick.x + brick.w / 2;
  breaker.ball.y = brick.y + brick.h + breaker.ball.r + 6;
  breaker.ball.vx = 0;
  breaker.ball.vy = -240;
  stepGame(breaker, {}, 0.05);
  assert.equal(brick.hp, 0);
  assert.equal(breaker.bricksRemaining, breaker.bricks.length - 1);
  assert.equal(breaker.score, 25);
});

test("Maze Escape builds a connected maze, collects crystals, and completes at the unlocked exit", () => {
  const maze = createGameState("maze-escape", 12, 77);
  assert.ok(maze.grid.length >= 8);
  assert.ok(maze.grid.flat().every(cell => Object.values(cell.walls).some(isWall => !isWall)));
  const start = maze.player;
  assert.deepEqual(start, { x: 0, y: 0 });
  assert.ok(maze.gems.length > 0);
  maze.gemsCollected = maze.gems.length;
  maze.gems = [];
  maze.player = { ...maze.exit };
  stepGame(maze, {}, 1 / 60);
  assert.equal(maze.status, "won");
  assert.ok(maze.score > 0);
});

test("Star Blaster, Skyway Racer, and Orbit Runner respond to attacks, lanes, hazards, and hull loss", () => {
  const blaster = createGameState("star-blaster", 1, 88);
  blaster.targetKills = 1;
  blaster.spawnLimit = 1;
  blaster.spawned = 1;
  blaster.enemies = [{ x: 410, y: 260, vx: 0, vy: 0, r: 14 }];
  blaster.bullets = [{ x: 410, y: 260, vy: 0 }];
  stepGame(blaster, {}, 1 / 60);
  assert.equal(blaster.kills, 1);
  assert.equal(blaster.status, "won");

  const racer = createGameState("skyway-racer", 1, 99);
  racer.lane = 0;
  racer.obstacles = [{ distance: 1, lane: 0, resolved: false, kind: "block" }];
  stepGame(racer, {}, 0.05);
  assert.equal(racer.lives, 2);
  assert.equal(racer.obstacles[0].resolved, true);

  const orbit = createGameState("orbit-runner-3d", 1, 100);
  orbit.player = { x: 2, y: -1 };
  orbit.obstacles = [{ distance: 1, x: 2, y: -1, resolved: false, size: 0 }];
  stepGame(orbit, {}, 0.05);
  assert.equal(orbit.lives, 2);
  assert.equal(orbit.obstacles[0].resolved, true);
});

test("Neon Snake grows toward its level goal and ends cleanly when the head hits a wall or its body", () => {
  const snake = createGameState("neon-snake", 1, 15);
  assert.equal(snake.gridWidth, 24);
  assert.equal(snake.gridHeight, 14);
  assert.equal(snake.snake.length, 3);
  snake.snake = [{ x: 21, y: 7 }, { x: 20, y: 7 }, { x: 19, y: 7 }];
  snake.direction = { x: 1, y: 0 };
  snake.food = { x: 22, y: 7 };
  snake.targetFood = 1;
  for (let tick = 0; tick < 4; tick++) stepGame(snake, { right: true }, 0.05);
  assert.equal(snake.status, "won");
  assert.equal(snake.foodEaten, 1);
  assert.equal(snake.score, 105);
  assert.equal(snake.snake.length, 4);

  const wallHit = createGameState("neon-snake", 1, 16);
  wallHit.snake = [{ x: wallHit.gridWidth - 1, y: 5 }, { x: wallHit.gridWidth - 2, y: 5 }];
  wallHit.direction = { x: 1, y: 0 };
  wallHit.moveElapsed = wallHit.moveInterval;
  stepGame(wallHit, {}, 0);
  assert.equal(wallHit.status, "lost");
  assert.equal(wallHit.lives, 0);

  const tailHit = createGameState("neon-snake", 1, 17);
  tailHit.snake = [{ x: 3, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 1 }];
  tailHit.direction = { x: 1, y: 0 };
  tailHit.food = { x: 15, y: 10 };
  tailHit.moveElapsed = tailHit.moveInterval;
  stepGame(tailHit, { up: true }, 0);
  assert.equal(tailHit.status, "lost", "the head cannot cross its own occupied body segment");
});

test("Flap Flight responds to a flap edge, validates gate clearance, and awards a clean finish", () => {
  const flight = createGameState("flap-flight", 1, 18);
  const firstGate = flight.gates[0];
  const startingY = flight.player.y;
  stepGame(flight, { flap: true }, 0.05);
  assert.ok(flight.player.y < startingY, "a flap impulse sends the pilot upward");
  const firstVelocity = flight.player.velocityY;
  stepGame(flight, { flap: true }, 0.05);
  assert.ok(flight.player.velocityY > firstVelocity, "holding the flap button does not retrigger its impulse every frame");

  const safePass = createGameState("flap-flight", 1, 19);
  const safeLastGate = safePass.gates.at(-1);
  safePass.gates.forEach(gate => { gate.passed = true; });
  safePass.passedGates = safePass.targetGates - 1;
  safeLastGate.passed = false;
  safePass.distance = safeLastGate.distance + safeLastGate.width / 2 + safePass.player.radius + 2;
  safePass.player.y = safeLastGate.centerY;
  safePass.player.velocityY = 0;
  stepGame(safePass, {}, 0.01);
  assert.equal(safePass.status, "won");
  assert.equal(safePass.passedGates, safePass.targetGates);

  const collision = createGameState("flap-flight", 1, 20);
  const gate = collision.gates[0];
  collision.distance = gate.distance;
  collision.player.y = 470;
  collision.player.velocityY = 0;
  stepGame(collision, {}, 0.01);
  assert.equal(collision.status, "lost");
  assert.equal(collision.lives, 0);
  assert.ok(firstGate.gapHeight > 0);
});

test("Neon Snake and Flap Flight both render a complete 2D frame", () => {
  const noop = () => {};
  const gradient = { addColorStop: noop };
  const context = new Proxy({ createLinearGradient: () => gradient }, {
    get(target, property) { return property in target ? target[property] : noop; },
    set(target, property, value) { target[property] = value; return true; },
  });
  for (const gameId of ["neon-snake", "flap-flight"]) {
    const game = NISH_ONLINE_GAMES.find(item => item.id === gameId);
    assert.ok(game);
    assert.doesNotThrow(() => drawGameFrame(context, createGameState(gameId, 1, 21), game));
  }
});

test("World Walker 3D supports walkable maze links, wall collisions, crystal collection, and portal completion", () => {
  const walker = createGameState("world-walker-3d", 4, 2026);
  assert.equal(walker.mazeSize, walker.grid.length);
  assert.equal(walker.cellSize, 4);
  assert.equal(walker.player.x, walker.worldOrigin);
  assert.equal(walker.player.z, walker.worldOrigin);
  assert.ok(walker.gems.length >= 2);

  walker.player.x = walker.worldOrigin + walker.cellSize / 2 - 0.12;
  walker.player.z = walker.worldOrigin;
  walker.player.yaw = Math.PI / 2;
  walker.grid[0][0].walls.east = true;
  const blockedX = walker.player.x;
  stepGame(walker, { up: true }, 0.05);
  assert.equal(walker.player.x, blockedX, "solid 3D maze walls stop walking through closed passages");

  walker.grid[0][0].walls.east = false;
  walker.grid[0][1].walls.west = false;
  stepGame(walker, { up: true }, 0.05);
  assert.ok(walker.player.x > blockedX, "an open corridor can be walked through");
  assert.ok(walker.walkDistance > 0);

  const gem = walker.gems[0];
  walker.player.x = walker.worldOrigin + gem.x * walker.cellSize;
  walker.player.z = walker.worldOrigin + gem.y * walker.cellSize;
  const gemsBefore = walker.gems.length;
  stepGame(walker, {}, 1 / 60);
  assert.equal(walker.gems.length, gemsBefore - 1);
  assert.equal(walker.gemsCollected, 1);

  walker.gems = [];
  walker.player.x = walker.worldOrigin + walker.exit.x * walker.cellSize;
  walker.player.z = walker.worldOrigin + walker.exit.y * walker.cellSize;
  stepGame(walker, {}, 1 / 60);
  assert.equal(walker.status, "won", "the portal completes the level after every crystal is collected");
  assert.ok(walker.score >= 500 + walker.level * 25);
});

test("per-game campaign progress saves and restores safely through browser-local storage", () => {
  const storage = memoryStorage();
  let progress = createEmptyGameProgress();
  assert.equal(Object.keys(progress).length, 9);
  assert.equal(progress["neon-dash"].unlockedLevel, 1);
  progress = recordGameStart(progress, "neon-dash", 1);
  progress = recordGameOutcome(progress, "neon-dash", { level: 1, score: 745, won: true });
  assert.equal(progress["neon-dash"].unlockedLevel, 2);
  assert.equal(progress["neon-dash"].lastPlayedLevel, 2);
  assert.equal(progress["neon-dash"].wins, 1);
  assert.equal(progress["neon-dash"].bestScore, 745);
  progress = recordGameOutcome(progress, "neon-dash", { level: 2, score: 810, won: false });
  assert.equal(progress["neon-dash"].unlockedLevel, 2, "a loss cannot unlock the next level");
  assert.equal(progress["neon-dash"].bestScore, 810);
  assert.equal(progress["neon-dash"].wins, 1);
  assert.equal(saveGameProgress(progress, storage), true);
  assert.equal(JSON.parse(storage.getItem(NISH_ONLINE_GAMES_STORAGE_KEY)).version, 1);
  assert.deepEqual(loadGameProgress(storage), progress);
  assert.deepEqual(getGameProgressSummary(progress, "crystal-breaker"), { unlockedLevel: 1, lastPlayedLevel: 1, bestScore: 0, starts: 0, wins: 0 });
  assert.equal(clearGameProgress(storage), true);
  assert.deepEqual(loadGameProgress(storage), createEmptyGameProgress());
});

test("corrupt, future, and unavailable local save data is ignored or safely clamped", () => {
  assert.deepEqual(loadGameProgress(memoryStorage("not json")), createEmptyGameProgress());
  const storage = memoryStorage(JSON.stringify({ version: 900, games: {
    "neon-dash": { unlockedLevel: 9000, lastPlayedLevel: 8000, bestScore: -1, starts: "many", wins: 4 },
    "crystal-breaker": { unlockedLevel: 0, lastPlayedLevel: 25, bestScore: Number.MAX_SAFE_INTEGER + 1, starts: 2, wins: 1 },
    "unknown-game": { unlockedLevel: 999 },
  } }));
  const loaded = loadGameProgress(storage);
  assert.equal(loaded["neon-dash"].unlockedLevel, 50);
  assert.equal(loaded["neon-dash"].lastPlayedLevel, 50);
  assert.equal(loaded["neon-dash"].bestScore, 0);
  assert.equal(loaded["neon-dash"].starts, 0);
  assert.equal(loaded["crystal-breaker"].unlockedLevel, 1);
  assert.equal(loaded["crystal-breaker"].lastPlayedLevel, 1, "a saved selection is clamped to the unlocked stage");
  assert.equal(loaded["crystal-breaker"].bestScore, 0);
  assert.equal(loaded["unknown-game"], undefined);
  assert.deepEqual(normalizeGameProgress({ "neon-dash": { unlockedLevel: 7, lastPlayedLevel: 4, bestScore: 99 } })["neon-dash"], { unlockedLevel: 7, lastPlayedLevel: 4, bestScore: 99, starts: 0, wins: 0 });
  assert.deepEqual(loadGameProgress({ getItem() { throw new Error("storage disabled"); } }), createEmptyGameProgress());
  assert.equal(saveGameProgress({}, { setItem() { throw new Error("quota"); } }), false);
  assert.equal(clearGameProgress({ removeItem() { throw new Error("storage disabled"); } }), false);
});

test("the dedicated arcade workspace provides accessible controls, back/close navigation, local saves, and no multiplayer claim", () => {
  const workspace = read("../cloudflare-pages/src/shared/NishOnlineGamesPage.jsx");
  const routePage = read("../cloudflare-pages/src/shared/ProductionSuitePage.jsx");
  const styles = read("../cloudflare-pages/src/shared/nish-online-games.css");
  const webgl = read("../cloudflare-pages/src/shared/nish-online-games-webgl.js");
  const telemetry = read("../cloudflare-pages/src/shared/LiveTelemetryDashboard.jsx");
  const globalNavigator = read("../cloudflare-pages/src/shared/GlobalToolNavigator.jsx");
  assert.match(routePage, /suiteSlug === "nish1\/nishonlinegames"/);
  assert.match(workspace, /selectedGameId/);
  assert.match(workspace, /localStorage/);
  assert.match(workspace, /aria-label="Close Nish Online Games/);
  assert.match(workspace, /aria-label="Close game and return to its menu"/);
  assert.match(workspace, /Back to all nine games/);
  assert.match(workspace, /Touch game controls/);
  assert.match(workspace, /requestFullscreen/);
  assert.match(workspace, /nish-games-fullscreen-toggle/);
  assert.match(workspace, /canvas/);
  assert.match(workspace, /not networked multiplayer/);
  assert.match(styles, /\.nish-games-touch-controls/);
  assert.match(styles, /\.nish-games-play-panel\.is-fullscreen-mode/);
  assert.match(styles, /controls-world-walker-3d/);
  assert.match(styles, /prefers-reduced-motion/);
  assert.match(workspace, /createNish3DRenderer/);
  assert.match(workspace, /pointerLookRef/);
  assert.match(webgl, /getContext\("webgl2"/);
  assert.match(webgl, /drawWorldWalkerMesh/);
  assert.match(webgl, /gl\.drawArrays\(gl\.TRIANGLES/);
  assert.match(webgl, /dispose\(\)/);
  assert.match(workspace, /const exitGame = useCallback/);
  assert.match(telemetry, /PRODUCTION_SUITES/);
  assert.match(globalNavigator, /nishonlinegames/);
  assert.doesNotMatch(`${workspace}${routePage}`, /fetch\(/, "game runs and progress do not make network requests");
});
