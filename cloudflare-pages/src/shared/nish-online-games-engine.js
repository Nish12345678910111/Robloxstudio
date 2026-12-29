import { NISH_ONLINE_GAMES } from "./nish-online-games-catalog.js";

export const GAME_WIDTH = 960;
export const GAME_HEIGHT = 540;
export const WALKER_CELL_SIZE = 4;
const GAME_IDS = new Set(NISH_ONLINE_GAMES.map(game => game.id));
const DIRECTIONS = [
  { dx: 0, dy: -1, wall: "north", opposite: "south" },
  { dx: 1, dy: 0, wall: "east", opposite: "west" },
  { dx: 0, dy: 1, wall: "south", opposite: "north" },
  { dx: -1, dy: 0, wall: "west", opposite: "east" },
];

function seededNumber(seed, gameId) {
  let hash = Number.isSafeInteger(seed) ? seed >>> 0 : 2_166_136_261;
  if (!Number.isSafeInteger(seed)) {
    for (const character of String(seed ?? gameId)) hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619) >>> 0;
  }
  return hash || 0x6d2b79f5;
}

function random(state) {
  let value = state.rngState >>> 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  state.rngState = value >>> 0 || 0x6d2b79f5;
  return state.rngState / 4_294_967_296;
}

const randomInt = (state, min, max) => min + Math.floor(random(state) * (max - min + 1));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const moveAxis = input => Number(Boolean(input.right)) - Number(Boolean(input.left));
const verticalAxis = input => Number(Boolean(input.down)) - Number(Boolean(input.up));

function makeBase(gameId, level, seed) {
  const chosenLevel = clamp(Number.isSafeInteger(level) ? level : 1, 1, NISH_ONLINE_GAMES.find(game => game.id === gameId).maxLevels);
  return {
    gameId,
    level: chosenLevel,
    status: "playing",
    score: 0,
    elapsed: 0,
    lives: 3,
    invulnerable: 0,
    rngState: seededNumber(seed, gameId),
  };
}

function createRunner(base) {
  const targetDistance = 2_100 + base.level * 145;
  const obstacles = [];
  let distance = 360;
  while (distance < targetDistance - 60) {
    obstacles.push({ distance, lane: randomInt(base, 0, 2), height: random(base) < 0.3 ? 66 : 40, passed: false });
    distance += randomInt(base, 255, 355);
  }
  return { ...base, distance: 0, targetDistance, speed: 205 + Math.min(115, base.level * 2), lane: 1, laneCooldown: 0, jumpY: 0, jumpVelocity: 0, obstacles };
}

function createBreaker(base) {
  const columns = 12;
  const rows = Math.min(8, 4 + Math.floor((base.level - 1) / 8));
  const gap = 7;
  const margin = 54;
  const brickWidth = (GAME_WIDTH - margin * 2 - gap * (columns - 1)) / columns;
  const bricks = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (base.level > 3 && (row + column + base.level) % 17 === 0) continue;
      bricks.push({ x: margin + column * (brickWidth + gap), y: 76 + row * 31, w: brickWidth, h: 21, hp: 1 + Number(base.level > 5 && row < 2) });
    }
  }
  const direction = random(base) < 0.5 ? -1 : 1;
  return {
    ...base,
    paddleX: GAME_WIDTH / 2,
    paddleY: GAME_HEIGHT - 38,
    paddleWidth: Math.max(88, 124 - Math.floor(base.level / 3)),
    ball: { x: GAME_WIDTH / 2, y: GAME_HEIGHT - 83, vx: direction * 190, vy: -295 - base.level * 3, r: 9 },
    ballsRemaining: 3,
    ballAttached: false,
    bricks,
    bricksRemaining: bricks.length,
  };
}

function createMaze(base) {
  const size = Math.min(17, 8 + Math.floor((base.level - 1) / 3));
  const grid = Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => ({ x, y, walls: { north: true, east: true, south: true, west: true } })));
  const visited = new Set(["0,0"]);
  const stack = [[0, 0]];
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const current = grid[y][x];
    const options = DIRECTIONS.filter(direction => {
      const nx = x + direction.dx;
      const ny = y + direction.dy;
      return nx >= 0 && ny >= 0 && nx < size && ny < size && !visited.has(`${nx},${ny}`);
    });
    if (!options.length) {
      stack.pop();
      continue;
    }
    const direction = options[Math.floor(random(base) * options.length)];
    const nx = x + direction.dx;
    const ny = y + direction.dy;
    current.walls[direction.wall] = false;
    grid[ny][nx].walls[direction.opposite] = false;
    visited.add(`${nx},${ny}`);
    stack.push([nx, ny]);
  }
  const candidates = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if ((x || y) && (x !== size - 1 || y !== size - 1)) candidates.push({ x, y });
  }
  for (let index = candidates.length - 1; index > 0; index--) {
    const swap = Math.floor(random(base) * (index + 1));
    [candidates[index], candidates[swap]] = [candidates[swap], candidates[index]];
  }
  const gemCount = Math.min(9, 2 + Math.floor((base.level - 1) / 7));
  return {
    ...base,
    grid,
    mazeSize: size,
    player: { x: 0, y: 0 },
    exit: { x: size - 1, y: size - 1 },
    gems: candidates.slice(0, gemCount),
    gemsCollected: 0,
    moveCooldown: 0,
    timeLeft: Math.max(32, 66 - Math.floor(base.level / 2)),
  };
}

function createBlaster(base) {
  const targetKills = 5 + Math.ceil(base.level * 0.65);
  return {
    ...base,
    player: { x: GAME_WIDTH / 2, y: GAME_HEIGHT - 72, speed: 320 + Math.min(100, base.level * 2) },
    bullets: [],
    enemies: [],
    shotCooldown: 0,
    spawnTimer: 0.25,
    spawned: 0,
    spawnLimit: targetKills + 7,
    targetKills,
    kills: 0,
  };
}

function placeSnakeFood(state) {
  const occupied = new Set(state.snake.map(segment => `${segment.x},${segment.y}`));
  const openCells = [];
  for (let y = 0; y < state.gridHeight; y++) {
    for (let x = 0; x < state.gridWidth; x++) {
      if (!occupied.has(`${x},${y}`)) openCells.push({ x, y });
    }
  }
  return openCells.length ? openCells[randomInt(state, 0, openCells.length - 1)] : null;
}

function createSnake(base) {
  const gridWidth = 24;
  const gridHeight = 14;
  const headX = Math.floor(gridWidth / 2);
  const middleY = Math.floor(gridHeight / 2);
  const state = {
    ...base,
    gridWidth,
    gridHeight,
    snake: [{ x: headX, y: middleY }, { x: headX - 1, y: middleY }, { x: headX - 2, y: middleY }],
    direction: { x: 1, y: 0 },
    nextDirection: null,
    moveElapsed: 0,
    moveInterval: Math.max(0.075, 0.16 - base.level * 0.0015),
    targetFood: 3 + Math.floor((base.level - 1) / 8),
    foodEaten: 0,
    food: null,
    lives: 1,
  };
  state.food = placeSnakeFood(state);
  return state;
}

export const FLIGHT_TOP = 98;
export const FLIGHT_BOTTOM = 496;
export const FLIGHT_PLAYER_X = 250;
export const FLIGHT_PLAYER_RADIUS = 15;
export const FLIGHT_GATE_WIDTH = 70;

function createFlapFlight(base) {
  const gapHeight = Math.max(116, 188 - base.level * 1.2);
  const targetGates = 5 + Math.floor((base.level - 1) / 5);
  const gates = [];
  const minCenter = Math.ceil(FLIGHT_TOP + gapHeight / 2 + FLIGHT_PLAYER_RADIUS + 7);
  const maxCenter = Math.floor(FLIGHT_BOTTOM - gapHeight / 2 - FLIGHT_PLAYER_RADIUS - 7);
  for (let index = 0; index < targetGates; index++) {
    const centerY = randomInt(base, minCenter, maxCenter);
    gates.push({
      distance: 520 + index * 340,
      centerY,
      gapHeight,
      width: FLIGHT_GATE_WIDTH,
      passed: false,
    });
  }
  return {
    ...base,
    player: { x: FLIGHT_PLAYER_X, y: 286, velocityY: 0, radius: FLIGHT_PLAYER_RADIUS },
    gravity: 1_150 + Math.min(450, base.level * 8),
    flapVelocity: -(440 + Math.min(80, base.level)),
    speed: 204 + Math.min(105, base.level * 2.1),
    flapWasDown: false,
    distance: 0,
    targetGates,
    passedGates: 0,
    gates,
    lives: 1,
  };
}

function makeRoadObstacles(base, targetDistance) {
  const obstacles = [];
  let distance = 340;
  while (distance < targetDistance - 90) {
    obstacles.push({ distance, lane: randomInt(base, 0, 2), resolved: false, kind: random(base) > 0.7 ? "gate" : "block" });
    distance += randomInt(base, 290, 440);
  }
  return obstacles;
}

function createSkyway(base) {
  const targetDistance = 3_400 + base.level * 145;
  return {
    ...base,
    distance: 0,
    targetDistance,
    speed: 228 + Math.min(92, base.level * 2),
    lane: 1,
    laneCooldown: 0,
    obstacles: makeRoadObstacles(base, targetDistance),
  };
}

function createOrbit(base) {
  const targetDistance = 3_600 + base.level * 150;
  const obstacles = [];
  let distance = 330;
  while (distance < targetDistance - 100) {
    obstacles.push({ distance, x: randomInt(base, -2, 2), y: randomInt(base, -2, 2), resolved: false, size: random(base) > 0.82 ? 1 : 0 });
    distance += randomInt(base, 270, 420);
  }
  return {
    ...base,
    distance: 0,
    targetDistance,
    speed: 230 + Math.min(95, base.level * 2),
    player: { x: 0, y: 0 },
    moveCooldown: 0,
    obstacles,
  };
}

function createWalker3D(base) {
  const { player: _mazeStart, moveCooldown: _moveCooldown, timeLeft: _timeLeft, ...maze } = createMaze(base);
  const worldOrigin = -((maze.mazeSize - 1) * WALKER_CELL_SIZE) / 2;
  return {
    ...maze,
    worldOrigin,
    cellSize: WALKER_CELL_SIZE,
    player: { x: worldOrigin, z: worldOrigin, yaw: Math.PI / 4, pitch: -0.04 },
    distance: 0,
    walkDistance: 0,
  };
}

export function createGameState(gameId, level = 1, seed = Date.now()) {
  if (!GAME_IDS.has(gameId)) throw new RangeError("Choose one of the registered Nish Online Games.");
  const base = makeBase(gameId, level, seed);
  switch (gameId) {
    case "neon-dash": return createRunner(base);
    case "crystal-breaker": return createBreaker(base);
    case "maze-escape": return createMaze(base);
    case "star-blaster": return createBlaster(base);
    case "neon-snake": return createSnake(base);
    case "flap-flight": return createFlapFlight(base);
    case "skyway-racer": return createSkyway(base);
    case "orbit-runner-3d": return createOrbit(base);
    case "world-walker-3d": return createWalker3D(base);
    default: throw new RangeError("This game is not registered.");
  }
}

function takeHit(state) {
  if (state.invulnerable > 0) return;
  state.lives = Math.max(0, state.lives - 1);
  state.invulnerable = 1.1;
  if (state.lives === 0) state.status = "lost";
}

function stepRunner(state, input, dt) {
  state.elapsed += dt;
  state.invulnerable = Math.max(0, state.invulnerable - dt);
  state.laneCooldown = Math.max(0, state.laneCooldown - dt);
  if (state.laneCooldown === 0) {
    const axis = moveAxis(input);
    if (axis) {
      state.lane = clamp(state.lane + axis, 0, 2);
      state.laneCooldown = 0.2;
    }
  }
  if (input.jump && state.jumpY <= 0) state.jumpVelocity = 590;
  state.jumpY += state.jumpVelocity * dt;
  state.jumpVelocity -= 1_520 * dt;
  if (state.jumpY < 0) { state.jumpY = 0; state.jumpVelocity = 0; }
  state.distance += state.speed * dt;
  state.score = Math.floor(state.distance);
  for (const obstacle of state.obstacles) {
    if (obstacle.passed || state.distance < obstacle.distance) continue;
    obstacle.passed = true;
    if (obstacle.lane === state.lane && state.jumpY < obstacle.height - 6) takeHit(state);
  }
  if (state.distance >= state.targetDistance && state.status === "playing") state.status = "won";
}

function stepBreaker(state, input, dt) {
  state.elapsed += dt;
  const axis = moveAxis(input);
  if (Number.isFinite(input.pointerX)) state.paddleX = clamp(input.pointerX, state.paddleWidth / 2 + 14, GAME_WIDTH - state.paddleWidth / 2 - 14);
  else state.paddleX = clamp(state.paddleX + axis * 490 * dt, state.paddleWidth / 2 + 14, GAME_WIDTH - state.paddleWidth / 2 - 14);
  if (state.ballAttached) {
    state.ball.x = state.paddleX;
    state.ball.y = state.paddleY - 22;
    if (input.launch) { state.ballAttached = false; state.ball.vy = -Math.abs(state.ball.vy); }
    return;
  }
  const ball = state.ball;
  const previousX = ball.x;
  const previousY = ball.y;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  if (ball.x < ball.r || ball.x > GAME_WIDTH - ball.r) { ball.x = clamp(ball.x, ball.r, GAME_WIDTH - ball.r); ball.vx *= -1; }
  if (ball.y < ball.r + 30) { ball.y = ball.r + 30; ball.vy = Math.abs(ball.vy); }
  if (ball.vy > 0 && previousY + ball.r <= state.paddleY && ball.y + ball.r >= state.paddleY && Math.abs(ball.x - state.paddleX) <= state.paddleWidth / 2 + ball.r) {
    const offset = clamp((ball.x - state.paddleX) / (state.paddleWidth / 2), -1, 1);
    ball.y = state.paddleY - ball.r;
    ball.vx = offset * 420 + (state.rngState % 37 - 18);
    ball.vy = -Math.max(230, Math.abs(ball.vy));
  }
  for (const brick of state.bricks) {
    if (brick.hp <= 0) continue;
    const closestX = clamp(ball.x, brick.x, brick.x + brick.w);
    const closestY = clamp(ball.y, brick.y, brick.y + brick.h);
    const dx = ball.x - closestX;
    const dy = ball.y - closestY;
    if (dx * dx + dy * dy > ball.r * ball.r) continue;
    if (previousX < brick.x || previousX > brick.x + brick.w) ball.vx *= -1;
    else ball.vy *= -1;
    brick.hp--;
    state.score += 25;
    if (brick.hp <= 0) state.bricksRemaining--;
    break;
  }
  if (ball.y - ball.r > GAME_HEIGHT) {
    state.ballsRemaining--;
    if (state.ballsRemaining <= 0) state.status = "lost";
    else {
      state.ballAttached = true;
      ball.x = state.paddleX;
      ball.y = state.paddleY - 22;
      ball.vx = (state.rngState & 1 ? 1 : -1) * 220;
      ball.vy = -300 - state.level * 3;
    }
  }
  if (state.bricksRemaining <= 0) state.status = "won";
}

function stepMaze(state, input, dt) {
  state.elapsed += dt;
  state.timeLeft -= dt;
  state.moveCooldown = Math.max(0, state.moveCooldown - dt);
  if (state.moveCooldown === 0) {
    let direction = null;
    if (input.up) direction = DIRECTIONS[0];
    else if (input.right) direction = DIRECTIONS[1];
    else if (input.down) direction = DIRECTIONS[2];
    else if (input.left) direction = DIRECTIONS[3];
    if (direction) {
      const cell = state.grid[state.player.y][state.player.x];
      if (!cell.walls[direction.wall]) {
        state.player.x += direction.dx;
        state.player.y += direction.dy;
        const gemIndex = state.gems.findIndex(gem => gem.x === state.player.x && gem.y === state.player.y);
        if (gemIndex >= 0) { state.gems.splice(gemIndex, 1); state.gemsCollected++; state.score += 100; }
        state.moveCooldown = 0.13;
      } else state.moveCooldown = 0.09;
    }
  }
  if (state.player.x === state.exit.x && state.player.y === state.exit.y && state.gems.length === 0) {
    state.score += Math.max(0, Math.floor(state.timeLeft)) * 5 + state.level * 25;
    state.status = "won";
  } else if (state.timeLeft <= 0) state.status = "lost";
}

function spawnEnemy(state) {
  state.enemies.push({
    x: 55 + random(state) * (GAME_WIDTH - 110),
    y: -28,
    vx: (random(state) - 0.5) * (46 + state.level * 2),
    vy: 85 + Math.min(170, state.level * 4) + random(state) * 35,
    r: 14 + randomInt(state, 0, 7),
  });
  state.spawned++;
}

function stepBlaster(state, input, dt) {
  state.elapsed += dt;
  const axis = moveAxis(input);
  const vertical = verticalAxis(input);
  state.player.x = clamp(state.player.x + axis * state.player.speed * dt, 32, GAME_WIDTH - 32);
  state.player.y = clamp(state.player.y + vertical * state.player.speed * dt, 110, GAME_HEIGHT - 34);
  state.shotCooldown = Math.max(0, state.shotCooldown - dt);
  if (input.fire && state.shotCooldown === 0) {
    state.bullets.push({ x: state.player.x, y: state.player.y - 20, vy: -610 });
    state.shotCooldown = Math.max(0.12, 0.24 - state.level * 0.0015);
  }
  state.bullets = state.bullets.filter(bullet => {
    bullet.y += bullet.vy * dt;
    return bullet.y > -18;
  });
  state.spawnTimer -= dt;
  if (state.spawnTimer <= 0 && state.spawned < state.spawnLimit && state.kills + state.enemies.length < state.targetKills) {
    spawnEnemy(state);
    state.spawnTimer = Math.max(0.25, 0.78 - state.level * 0.006);
  }
  for (const enemy of state.enemies) {
    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;
    if (enemy.x < enemy.r || enemy.x > GAME_WIDTH - enemy.r) enemy.vx *= -1;
    const hitIndex = state.bullets.findIndex(bullet => Math.hypot(bullet.x - enemy.x, bullet.y - enemy.y) < enemy.r + 5);
    if (hitIndex >= 0) {
      state.bullets.splice(hitIndex, 1);
      enemy.destroyed = true;
      state.kills++;
      state.score += 100 + state.level * 5;
    } else if (!enemy.destroyed && Math.hypot(state.player.x - enemy.x, state.player.y - enemy.y) < enemy.r + 18) {
      enemy.destroyed = true;
      takeHit(state);
    } else if (enemy.y > GAME_HEIGHT + enemy.r) {
      enemy.destroyed = true;
      takeHit(state);
    }
  }
  state.enemies = state.enemies.filter(enemy => !enemy.destroyed);
  if (state.kills >= state.targetKills && state.enemies.length === 0) state.status = "won";
  else if (state.spawned >= state.spawnLimit && state.enemies.length === 0 && state.kills < state.targetKills) state.status = "lost";
}

function stepSnake(state, input, dt) {
  state.elapsed += dt;
  const horizontal = moveAxis(input);
  const vertical = verticalAxis(input);
  const requestedDirection = vertical
    ? { x: 0, y: vertical }
    : horizontal ? { x: horizontal, y: 0 } : null;
  if (requestedDirection && (requestedDirection.x !== -state.direction.x || requestedDirection.y !== -state.direction.y)) {
    state.nextDirection = requestedDirection;
  }

  state.moveElapsed += dt;
  while (state.moveElapsed >= state.moveInterval && state.status === "playing") {
    state.moveElapsed -= state.moveInterval;
    const direction = state.nextDirection || state.direction;
    if (direction.x !== -state.direction.x || direction.y !== -state.direction.y) state.direction = direction;
    state.nextDirection = null;
    const head = state.snake[0];
    const nextHead = { x: head.x + state.direction.x, y: head.y + state.direction.y };
    const eating = Boolean(state.food && nextHead.x === state.food.x && nextHead.y === state.food.y);
    const bodyToCheck = eating ? state.snake : state.snake.slice(0, -1);
    const hitWall = nextHead.x < 0 || nextHead.y < 0 || nextHead.x >= state.gridWidth || nextHead.y >= state.gridHeight;
    const hitTail = bodyToCheck.some(segment => segment.x === nextHead.x && segment.y === nextHead.y);
    if (hitWall || hitTail) {
      state.lives = 0;
      state.status = "lost";
      break;
    }
    state.snake.unshift(nextHead);
    if (eating) {
      state.foodEaten++;
      state.score = state.foodEaten * (100 + state.level * 5);
      if (state.foodEaten >= state.targetFood) {
        state.food = null;
        state.status = "won";
        break;
      }
      state.food = placeSnakeFood(state);
    } else state.snake.pop();
  }
}

function stepFlapFlight(state, input, dt) {
  state.elapsed += dt;
  const flapDown = Boolean(input.flap || input.jump || input.up);
  if (flapDown && !state.flapWasDown) state.player.velocityY = state.flapVelocity;
  state.flapWasDown = flapDown;
  state.player.velocityY += state.gravity * dt;
  state.player.y += state.player.velocityY * dt;
  state.distance += state.speed * dt;
  state.score = state.passedGates * 150 + Math.floor(state.elapsed * 4);

  if (state.player.y - state.player.radius < FLIGHT_TOP || state.player.y + state.player.radius > FLIGHT_BOTTOM) {
    state.lives = 0;
    state.status = "lost";
    return;
  }

  for (const gate of state.gates) {
    if (gate.passed) continue;
    const offset = gate.distance - state.distance;
    const halfWidth = gate.width / 2;
    if (Math.abs(offset) <= halfWidth + state.player.radius) {
      const gapTop = gate.centerY - gate.gapHeight / 2;
      const gapBottom = gate.centerY + gate.gapHeight / 2;
      if (state.player.y - state.player.radius < gapTop || state.player.y + state.player.radius > gapBottom) {
        state.lives = 0;
        state.status = "lost";
        return;
      }
    }
    if (offset < -(halfWidth + state.player.radius)) {
      gate.passed = true;
      state.passedGates++;
      state.score = state.passedGates * 150 + Math.floor(state.elapsed * 4);
    }
  }
  if (state.passedGates >= state.targetGates) state.status = "won";
}

function handleLaneChange(state, input, dt) {
  state.laneCooldown = Math.max(0, state.laneCooldown - dt);
  if (state.laneCooldown === 0) {
    const axis = moveAxis(input);
    if (axis) {
      state.lane = clamp(state.lane + axis, 0, 2);
      state.laneCooldown = 0.19;
    }
  }
}

function stepSkyway(state, input, dt) {
  state.elapsed += dt;
  state.invulnerable = Math.max(0, state.invulnerable - dt);
  handleLaneChange(state, input, dt);
  state.distance += state.speed * dt;
  state.score = Math.floor(state.distance);
  for (const obstacle of state.obstacles) {
    if (obstacle.resolved || state.distance < obstacle.distance) continue;
    obstacle.resolved = true;
    if (obstacle.lane === state.lane) takeHit(state);
  }
  if (state.distance >= state.targetDistance && state.status === "playing") state.status = "won";
}

function stepOrbit(state, input, dt) {
  state.elapsed += dt;
  state.invulnerable = Math.max(0, state.invulnerable - dt);
  state.moveCooldown = Math.max(0, state.moveCooldown - dt);
  if (state.moveCooldown === 0) {
    const dx = moveAxis(input);
    const dy = verticalAxis(input);
    if (dx || dy) {
      state.player.x = clamp(state.player.x + dx, -2, 2);
      state.player.y = clamp(state.player.y + dy, -2, 2);
      state.moveCooldown = 0.15;
    }
  }
  state.distance += state.speed * dt;
  state.score = Math.floor(state.distance);
  for (const obstacle of state.obstacles) {
    if (obstacle.resolved || state.distance < obstacle.distance) continue;
    obstacle.resolved = true;
    if (obstacle.x === state.player.x && obstacle.y === state.player.y) takeHit(state);
  }
  if (state.distance >= state.targetDistance && state.status === "playing") state.status = "won";
}

function walkerCellIndex(state, coordinate) {
  return Math.floor((coordinate - state.worldOrigin) / state.cellSize + 0.5);
}

function walkerMoveIsOpen(state, fromX, fromZ, toX, toZ, axis) {
  const cellX = walkerCellIndex(state, fromX);
  const cellY = walkerCellIndex(state, fromZ);
  const nextCellX = walkerCellIndex(state, toX);
  const nextCellY = walkerCellIndex(state, toZ);
  if (cellX < 0 || cellY < 0 || cellX >= state.mazeSize || cellY >= state.mazeSize
    || nextCellX < 0 || nextCellY < 0 || nextCellX >= state.mazeSize || nextCellY >= state.mazeSize) return false;
  if (nextCellX === cellX && nextCellY === cellY) return true;
  if (axis === "x" && nextCellY === cellY && Math.abs(nextCellX - cellX) === 1) {
    return !state.grid[cellY][cellX].walls[nextCellX > cellX ? "east" : "west"];
  }
  if (axis === "z" && nextCellX === cellX && Math.abs(nextCellY - cellY) === 1) {
    return !state.grid[cellY][cellX].walls[nextCellY > cellY ? "south" : "north"];
  }
  return false;
}

function stepWalker3D(state, input, dt) {
  state.elapsed += dt;
  const forward = Number(Boolean(input.up)) - Number(Boolean(input.down));
  const strafe = Number(Boolean(input.right)) - Number(Boolean(input.left));
  const magnitude = Math.hypot(forward, strafe);
  if (magnitude > 0) {
    const normalizedForward = forward / Math.max(1, magnitude);
    const normalizedStrafe = strafe / Math.max(1, magnitude);
    const speed = (input.sprint ? 7.2 : 4.8) + Math.min(0.8, state.level * 0.015);
    const yaw = state.player.yaw;
    const deltaX = (Math.sin(yaw) * normalizedForward - Math.cos(yaw) * normalizedStrafe) * speed * dt;
    const deltaZ = (Math.cos(yaw) * normalizedForward + Math.sin(yaw) * normalizedStrafe) * speed * dt;
    const nextX = state.player.x + deltaX;
    if (walkerMoveIsOpen(state, state.player.x, state.player.z, nextX, state.player.z, "x")) state.player.x = nextX;
    const nextZ = state.player.z + deltaZ;
    if (walkerMoveIsOpen(state, state.player.x, state.player.z, state.player.x, nextZ, "z")) state.player.z = nextZ;
    state.walkDistance += Math.hypot(state.player.x - (nextX - deltaX), state.player.z - (nextZ - deltaZ));
  }
  const cellX = walkerCellIndex(state, state.player.x);
  const cellY = walkerCellIndex(state, state.player.z);
  const gemIndex = state.gems.findIndex(gem => gem.x === cellX && gem.y === cellY);
  if (gemIndex >= 0) {
    state.gems.splice(gemIndex, 1);
    state.gemsCollected++;
  }
  state.distance = state.walkDistance;
  state.score = state.gemsCollected * 100 + Math.floor(state.walkDistance * 10);
  if (state.gems.length === 0 && cellX === state.exit.x && cellY === state.exit.y) {
    state.score += 500 + state.level * 25;
    state.status = "won";
  }
}

export function stepGame(state, input = {}, deltaSeconds = 1 / 60) {
  if (!state || state.status !== "playing") return state;
  const dt = clamp(Number.isFinite(deltaSeconds) ? deltaSeconds : 1 / 60, 0, 0.05);
  switch (state.gameId) {
    case "neon-dash": stepRunner(state, input, dt); break;
    case "crystal-breaker": stepBreaker(state, input, dt); break;
    case "maze-escape": stepMaze(state, input, dt); break;
    case "star-blaster": stepBlaster(state, input, dt); break;
    case "neon-snake": stepSnake(state, input, dt); break;
    case "flap-flight": stepFlapFlight(state, input, dt); break;
    case "skyway-racer": stepSkyway(state, input, dt); break;
    case "orbit-runner-3d": stepOrbit(state, input, dt); break;
    case "world-walker-3d": stepWalker3D(state, input, dt); break;
    default: state.status = "lost";
  }
  return state;
}
