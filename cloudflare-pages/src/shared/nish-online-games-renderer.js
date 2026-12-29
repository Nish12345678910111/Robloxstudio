import { FLIGHT_BOTTOM, FLIGHT_PLAYER_X, FLIGHT_TOP, GAME_HEIGHT, GAME_WIDTH } from "./nish-online-games-engine.js";

const COLORS = {
  "neon-dash": "#55e6c1",
  "crystal-breaker": "#a78bfa",
  "maze-escape": "#ffca70",
  "star-blaster": "#ff7896",
  "neon-snake": "#91e96d",
  "flap-flight": "#ffc772",
  "skyway-racer": "#56b9ff",
  "orbit-runner-3d": "#f59dff",
  "world-walker-3d": "#64e8d0",
};

const roundedRect = (ctx, x, y, width, height, radius = 10) => {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
};

function drawSky(ctx, color, elapsed = 0) {
  const gradient = ctx.createLinearGradient(0, 0, 0, GAME_HEIGHT);
  gradient.addColorStop(0, "#0d1530");
  gradient.addColorStop(0.62, "#11152b");
  gradient.addColorStop(1, "#080b15");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
  ctx.save();
  ctx.globalAlpha = 0.45;
  for (let index = 0; index < 70; index++) {
    const x = (index * 157 + Math.floor(elapsed * (7 + index % 4))) % GAME_WIDTH;
    const y = (index * 83) % 340;
    const size = index % 11 === 0 ? 2.2 : 1.1;
    ctx.fillStyle = index % 7 === 0 ? color : "#aab9e5";
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();
}

function drawHud(ctx, state, game) {
  const color = COLORS[game.id] || "#fff";
  ctx.save();
  ctx.fillStyle = "rgba(5,9,20,.68)";
  roundedRect(ctx, 20, 18, 920, 54, 15);
  ctx.fill();
  ctx.strokeStyle = "rgba(180,196,255,.11)";
  ctx.stroke();
  ctx.font = "800 13px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.fillStyle = color;
  ctx.fillText(`LEVEL ${String(state.level).padStart(2, "0")}`, 40, 50);
  ctx.fillStyle = "#b9c6e5";
  const score = String(Math.max(0, state.score)).padStart(5, "0");
  ctx.fillText(`SCORE ${score}`, 165, 50);
  ctx.textAlign = "right";
  const lives = game.id === "crystal-breaker" ? state.ballsRemaining : game.id === "world-walker-3d" ? state.gems.length : state.lives;
  const label = game.id === "crystal-breaker" ? "ORB" : game.id === "world-walker-3d" ? "GEMS" : "HULL";
  ctx.fillStyle = lives <= 1 ? "#ff7f93" : "#f0efff";
  ctx.fillText(`${label} ${lives}`, 915, 50);
  ctx.restore();
}

function drawRunner(ctx, state, game) {
  drawSky(ctx, COLORS[game.id], state.elapsed);
  const color = COLORS[game.id];
  ctx.save();
  const skyline = [42, 76, 56, 105, 69, 88, 43, 122, 61, 98, 48, 74, 113, 56, 82, 39, 100, 68];
  skyline.forEach((height, index) => {
    const x = index * 58 - (state.distance * 0.07 % 58);
    ctx.fillStyle = index % 3 === 0 ? "#171d3c" : "#121932";
    ctx.fillRect(x, 262 - height, 44, height + 8);
    ctx.fillStyle = "rgba(85,230,193,.18)";
    for (let row = 0; row < 3; row++) ctx.fillRect(x + 9 + row * 10, 245 - row * 8, 3, 4);
  });
  const laneY = [255, 345, 435];
  laneY.forEach((y, lane) => {
    ctx.fillStyle = lane === state.lane ? "rgba(85,230,193,.11)" : "rgba(255,255,255,.025)";
    ctx.fillRect(34, y - 32, 892, 62);
    ctx.strokeStyle = "rgba(133,158,218,.17)";
    ctx.setLineDash([14, 16]);
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(35 - (state.distance % 30), y + 28); ctx.lineTo(925, y + 28); ctx.stroke();
    ctx.setLineDash([]);
  });
  for (const obstacle of state.obstacles) {
    const x = 248 + ((obstacle.distance - state.distance) / 1_000) * 730;
    if (x < 40 || x > 950) continue;
    const y = laneY[obstacle.lane] - obstacle.height;
    ctx.shadowBlur = 18; ctx.shadowColor = color;
    ctx.fillStyle = obstacle.height > 50 ? "#ff6f91" : "#f58d5c";
    roundedRect(ctx, x, y, 31, obstacle.height, 8); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255,255,255,.26)"; ctx.fillRect(x + 7, y + 7, 5, obstacle.height - 14);
  }
  const playerX = 160;
  const playerY = laneY[state.lane] - state.jumpY * 0.44;
  ctx.shadowBlur = 24; ctx.shadowColor = color;
  ctx.fillStyle = color;
  roundedRect(ctx, playerX - 16, playerY - 38, 32, 43, 11); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#142538"; ctx.beginPath(); ctx.arc(playerX, playerY - 43, 13, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#eafffb"; ctx.fillRect(playerX + 4, playerY - 47, 3, 3);
  ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(playerX - 4, playerY + 3); ctx.lineTo(playerX - 12, playerY + 15); ctx.moveTo(playerX + 5, playerY + 3); ctx.lineTo(playerX + 13, playerY + 15); ctx.stroke();
  ctx.fillStyle = "#18223c"; ctx.fillRect(28, 504, 904, 7);
  ctx.fillStyle = color; ctx.fillRect(28, 504, 904 * Math.min(1, state.distance / state.targetDistance), 7);
  ctx.restore();
  drawHud(ctx, state, game);
}

function drawBreaker(ctx, state, game) {
  drawSky(ctx, COLORS[game.id], state.elapsed);
  const shades = ["#58dec1", "#6db8ff", "#9584ff", "#cb7cff", "#ff819a", "#ffb36b", "#ffe27e", "#63e8d4"];
  state.bricks.forEach((brick, index) => {
    if (brick.hp <= 0) return;
    ctx.save();
    const color = shades[Math.floor(brick.y / 31) % shades.length];
    ctx.globalAlpha = brick.hp === 1 ? 0.88 : 1;
    ctx.shadowBlur = 11; ctx.shadowColor = color;
    ctx.fillStyle = brick.hp > 1 ? "#fae783" : color;
    roundedRect(ctx, brick.x, brick.y, brick.w, brick.h, 6); ctx.fill();
    ctx.shadowBlur = 0; ctx.fillStyle = "rgba(255,255,255,.3)"; ctx.fillRect(brick.x + 8, brick.y + 4, Math.max(6, brick.w - 18), 2);
    ctx.restore();
  });
  ctx.save();
  ctx.shadowBlur = 24; ctx.shadowColor = "#b69bff";
  const paddleGradient = ctx.createLinearGradient(state.paddleX - state.paddleWidth / 2, 0, state.paddleX + state.paddleWidth / 2, 0);
  paddleGradient.addColorStop(0, "#56dec1"); paddleGradient.addColorStop(1, "#b69bff");
  ctx.fillStyle = paddleGradient;
  roundedRect(ctx, state.paddleX - state.paddleWidth / 2, state.paddleY, state.paddleWidth, 15, 8); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(state.ball.x, state.ball.y, state.ball.r, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 20; ctx.shadowColor = "#a78bfa"; ctx.fillStyle = "#a78bfa"; ctx.beginPath(); ctx.arc(state.ball.x, state.ball.y, state.ball.r - 3, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.save(); ctx.fillStyle = "#8191b2"; ctx.font = "700 13px ui-monospace,monospace"; ctx.textAlign = "center";
  ctx.fillText(`${state.bricksRemaining} CRYSTALS LEFT${state.ballAttached ? " · PRESS SPACE TO LAUNCH" : ""}`, GAME_WIDTH / 2, 510); ctx.restore();
  drawHud(ctx, state, game);
}

function drawMaze(ctx, state, game) {
  drawSky(ctx, COLORS[game.id], state.elapsed);
  const size = state.mazeSize;
  const cell = Math.min(46, 420 / size);
  const left = (GAME_WIDTH - cell * size) / 2;
  const top = 94;
  ctx.save();
  ctx.fillStyle = "rgba(14,21,39,.9)";
  roundedRect(ctx, left - 20, top - 12, cell * size + 40, cell * size + 44, 18); ctx.fill();
  ctx.strokeStyle = "rgba(255,202,112,.58)"; ctx.lineWidth = 3; ctx.lineCap = "round";
  for (const row of state.grid) for (const mazeCell of row) {
    const x = left + mazeCell.x * cell; const y = top + mazeCell.y * cell;
    if (mazeCell.walls.north) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + cell, y); ctx.stroke(); }
    if (mazeCell.walls.west) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + cell); ctx.stroke(); }
    if (mazeCell.y === size - 1 && mazeCell.walls.south) { ctx.beginPath(); ctx.moveTo(x, y + cell); ctx.lineTo(x + cell, y + cell); ctx.stroke(); }
    if (mazeCell.x === size - 1 && mazeCell.walls.east) { ctx.beginPath(); ctx.moveTo(x + cell, y); ctx.lineTo(x + cell, y + cell); ctx.stroke(); }
  }
  ctx.fillStyle = "rgba(85,230,193,.08)"; ctx.fillRect(left, top, cell, cell);
  ctx.fillStyle = "rgba(85,230,193,.35)"; ctx.fillRect(left + (size - 1) * cell, top + (size - 1) * cell, cell, cell);
  state.gems.forEach(gem => {
    const cx = left + (gem.x + 0.5) * cell; const cy = top + (gem.y + 0.5) * cell;
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.PI / 4); ctx.shadowBlur = 13; ctx.shadowColor = "#ffe281"; ctx.fillStyle = "#ffe281"; ctx.fillRect(-5, -5, 10, 10); ctx.restore();
  });
  const playerX = left + (state.player.x + 0.5) * cell; const playerY = top + (state.player.y + 0.5) * cell;
  ctx.shadowBlur = 18; ctx.shadowColor = "#fff1c4"; ctx.fillStyle = "#fff1c4"; ctx.beginPath(); ctx.arc(playerX, playerY, Math.max(7, cell * 0.22), 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
  ctx.fillStyle = "#101727"; ctx.beginPath(); ctx.arc(playerX + 2, playerY - 2, Math.max(2, cell * 0.06), 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#d4d9ee"; ctx.font = "700 13px ui-monospace,monospace"; ctx.textAlign = "center";
  ctx.fillText(state.gems.length ? `CRYSTALS ${state.gemsCollected} / ${state.gemsCollected + state.gems.length} · FIND THE EXIT` : "ALL CRYSTALS FOUND · REACH THE EXIT", GAME_WIDTH / 2, 523);
  const ratio = Math.max(0, state.timeLeft / Math.max(1, 66 - Math.floor(state.level / 2)));
  ctx.fillStyle = "rgba(255,255,255,.12)"; roundedRect(ctx, 264, 83, 432, 6, 4); ctx.fill();
  ctx.fillStyle = state.timeLeft < 10 ? "#ff718b" : "#ffca70"; roundedRect(ctx, 264, 83, 432 * Math.min(1, ratio), 6, 4); ctx.fill();
  ctx.restore();
  drawHud(ctx, state, game);
}

function drawBlaster(ctx, state, game) {
  drawSky(ctx, COLORS[game.id], state.elapsed);
  ctx.save();
  const drawShip = (x, y, width, color, isPlayer = false) => {
    ctx.save(); ctx.translate(x, y); ctx.shadowBlur = isPlayer ? 22 : 12; ctx.shadowColor = color; ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(0, -width * 0.8); ctx.lineTo(width * 0.62, width * 0.65); ctx.lineTo(0, width * 0.32); ctx.lineTo(-width * 0.62, width * 0.65); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0; ctx.fillStyle = "#101528"; ctx.beginPath(); ctx.ellipse(0, 0, width * 0.21, width * 0.35, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  };
  state.bullets.forEach(bullet => { ctx.shadowBlur = 15; ctx.shadowColor = "#a2fff1"; ctx.fillStyle = "#b7fff5"; roundedRect(ctx, bullet.x - 3, bullet.y - 12, 6, 18, 3); ctx.fill(); });
  state.enemies.forEach((enemy, index) => {
    const color = index % 2 ? "#ffbd72" : "#ff7190";
    ctx.shadowBlur = 14; ctx.shadowColor = color; ctx.fillStyle = color; ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0; ctx.strokeStyle = "rgba(44,15,36,.8)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.r * 0.6, Math.PI, Math.PI * 1.9); ctx.stroke();
  });
  drawShip(state.player.x, state.player.y, 28, "#ff8aab", true);
  ctx.fillStyle = "#b7c1dd"; ctx.font = "700 13px ui-monospace,monospace"; ctx.textAlign = "center";
  ctx.fillText(`DRONES ${state.kills} / ${state.targetKills}`, GAME_WIDTH / 2, 518);
  ctx.restore();
  drawHud(ctx, state, game);
}

function drawSnake(ctx, state, game) {
  drawSky(ctx, COLORS[game.id], state.elapsed);
  const cell = Math.min(29, (GAME_WIDTH - 112) / state.gridWidth, (GAME_HEIGHT - 150) / state.gridHeight);
  const width = cell * state.gridWidth;
  const height = cell * state.gridHeight;
  const left = (GAME_WIDTH - width) / 2;
  const top = 105;
  ctx.save();
  ctx.fillStyle = "rgba(10,19,27,.92)";
  roundedRect(ctx, left - 18, top - 14, width + 36, height + 28, 17);
  ctx.fill();
  ctx.strokeStyle = "rgba(145,233,109,.34)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "rgba(126,209,100,.035)";
  ctx.fillRect(left, top, width, height);
  ctx.strokeStyle = "rgba(137,192,129,.075)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= state.gridWidth; x++) {
    ctx.beginPath(); ctx.moveTo(left + x * cell, top); ctx.lineTo(left + x * cell, top + height); ctx.stroke();
  }
  for (let y = 0; y <= state.gridHeight; y++) {
    ctx.beginPath(); ctx.moveTo(left, top + y * cell); ctx.lineTo(left + width, top + y * cell); ctx.stroke();
  }
  if (state.food) {
    const foodX = left + (state.food.x + 0.5) * cell;
    const foodY = top + (state.food.y + 0.5) * cell;
    ctx.save(); ctx.translate(foodX, foodY); ctx.rotate(Math.PI / 4 + Math.sin(state.elapsed * 4) * 0.12);
    ctx.shadowBlur = 18; ctx.shadowColor = "#ffe786"; ctx.fillStyle = "#ffe786";
    roundedRect(ctx, -cell * 0.25, -cell * 0.25, cell * 0.5, cell * 0.5, 4); ctx.fill();
    ctx.restore();
  }
  state.snake.forEach((segment, index) => {
    const padding = index === 0 ? 2 : 3;
    const x = left + segment.x * cell + padding;
    const y = top + segment.y * cell + padding;
    const inset = cell - padding * 2;
    const shade = Math.max(0, 1 - index / (state.snake.length * 1.7));
    ctx.save();
    ctx.shadowBlur = index === 0 ? 16 : 7;
    ctx.shadowColor = COLORS[game.id];
    ctx.fillStyle = index === 0 ? "#d4ffad" : `rgba(103,218,103,${0.45 + shade * 0.42})`;
    roundedRect(ctx, x, y, inset, inset, index === 0 ? 7 : 5);
    ctx.fill();
    ctx.restore();
  });
  const head = state.snake[0];
  if (head) {
    const eyeX = left + (head.x + 0.5) * cell;
    const eyeY = top + (head.y + 0.5) * cell;
    const eyeOffsetX = state.direction.x ? state.direction.x * cell * 0.21 : cell * 0.17;
    const eyeOffsetY = state.direction.y ? state.direction.y * cell * 0.21 : -cell * 0.17;
    ctx.fillStyle = "#17321e";
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.arc(eyeX + eyeOffsetX * (state.direction.y ? side : 1), eyeY + eyeOffsetY * (state.direction.x ? side : 1), 1.7, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.fillStyle = "#c6d6bd";
  ctx.font = "700 12px ui-monospace,monospace";
  ctx.textAlign = "center";
  ctx.fillText(`SPARKS ${state.foodEaten} / ${state.targetFood} · KEEP GROWING`, GAME_WIDTH / 2, 523);
  ctx.restore();
  drawHud(ctx, state, game);
}

function drawFlapFlight(ctx, state, game) {
  drawSky(ctx, COLORS[game.id], state.elapsed);
  ctx.save();
  const horizon = 146;
  for (let index = 0; index < 19; index++) {
    const x = index * 56 - (state.distance * 0.16 % 56);
    const height = 18 + (index * 37) % 54;
    ctx.fillStyle = index % 3 === 0 ? "rgba(59,79,119,.32)" : "rgba(32,53,91,.36)";
    ctx.fillRect(x, horizon - height, 42, height);
    ctx.fillStyle = "rgba(255,199,114,.2)";
    for (let row = 0; row < Math.floor(height / 14); row++) ctx.fillRect(x + 8, horizon - height + 8 + row * 13, 3, 3);
  }
  ctx.fillStyle = "rgba(4,10,22,.7)";
  ctx.fillRect(0, FLIGHT_TOP - 5, GAME_WIDTH, 5);
  ctx.fillRect(0, FLIGHT_BOTTOM, GAME_WIDTH, GAME_HEIGHT - FLIGHT_BOTTOM);
  ctx.strokeStyle = "rgba(255,199,114,.38)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, FLIGHT_TOP); ctx.lineTo(GAME_WIDTH, FLIGHT_TOP); ctx.moveTo(0, FLIGHT_BOTTOM); ctx.lineTo(GAME_WIDTH, FLIGHT_BOTTOM); ctx.stroke();

  for (const gate of state.gates) {
    const x = FLIGHT_PLAYER_X + gate.distance - state.distance;
    if (x < -gate.width - 8 || x > GAME_WIDTH + gate.width + 8) continue;
    const gapTop = gate.centerY - gate.gapHeight / 2;
    const gapBottom = gate.centerY + gate.gapHeight / 2;
    const cap = 15;
    ctx.save();
    ctx.shadowBlur = 18; ctx.shadowColor = "#79b9ff"; ctx.fillStyle = "#3a71a5";
    roundedRect(ctx, x - gate.width / 2, FLIGHT_TOP, gate.width, Math.max(0, gapTop - FLIGHT_TOP), 8); ctx.fill();
    roundedRect(ctx, x - gate.width / 2, gapBottom, gate.width, Math.max(0, FLIGHT_BOTTOM - gapBottom), 8); ctx.fill();
    ctx.shadowBlur = 0; ctx.fillStyle = "#71baff";
    roundedRect(ctx, x - gate.width / 2 - 7, gapTop - cap, gate.width + 14, cap, 5); ctx.fill();
    roundedRect(ctx, x - gate.width / 2 - 7, gapBottom, gate.width + 14, cap, 5); ctx.fill();
    ctx.fillStyle = "rgba(229,248,255,.28)";
    ctx.fillRect(x - gate.width / 2 + 9, FLIGHT_TOP + 8, 5, Math.max(0, gapTop - FLIGHT_TOP - 24));
    ctx.fillRect(x - gate.width / 2 + 9, gapBottom + 20, 5, Math.max(0, FLIGHT_BOTTOM - gapBottom - 28));
    ctx.restore();
  }

  const player = state.player;
  ctx.save();
  ctx.translate(player.x, player.y);
  ctx.rotate(Math.max(-0.48, Math.min(0.72, player.velocityY / 700)));
  ctx.shadowBlur = 22; ctx.shadowColor = "#ffc772";
  ctx.fillStyle = "#ffd486";
  ctx.beginPath(); ctx.ellipse(0, 0, 23, 16, 0, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#e6a449";
  ctx.beginPath(); ctx.ellipse(-3, 5 + Math.sin(state.elapsed * 15) * 2, 12, 6, -0.25, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fff4dc";
  ctx.beginPath(); ctx.arc(8, -5, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#293652";
  ctx.beginPath(); ctx.arc(10, -5, 2.1, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#ff8f69";
  ctx.beginPath(); ctx.moveTo(19, -1); ctx.lineTo(31, 3); ctx.lineTo(19, 7); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.fillStyle = "#dce5fa";
  ctx.font = "700 12px ui-monospace,monospace";
  ctx.textAlign = "center";
  ctx.fillText(`GATES ${state.passedGates} / ${state.targetGates} · TAP TO FLAP`, GAME_WIDTH / 2, 518);
  ctx.fillStyle = "rgba(255,255,255,.13)"; roundedRect(ctx, 276, 528, 408, 5, 3); ctx.fill();
  ctx.fillStyle = "#ffc772"; roundedRect(ctx, 276, 528, 408 * (state.passedGates / state.targetGates), 5, 3); ctx.fill();
  ctx.restore();
  drawHud(ctx, state, game);
}

function projectRoad(distance, lane) {
  const depth = Math.max(0, Math.min(1, 1 - distance / 1_350));
  const y = 133 + depth * 373;
  const halfRoad = 38 + depth * 305;
  const x = GAME_WIDTH / 2 + (lane - 1) * halfRoad * 0.64;
  const width = 17 + depth * 63;
  const height = 15 + depth * 68;
  return { x, y, width, height, depth, halfRoad };
}

function drawSkyway(ctx, state, game) {
  drawSky(ctx, COLORS[game.id], state.elapsed);
  ctx.save();
  const horizon = 135;
  const road = ctx.createLinearGradient(0, horizon, 0, GAME_HEIGHT);
  road.addColorStop(0, "#20213b"); road.addColorStop(1, "#090e1c");
  ctx.fillStyle = road; ctx.beginPath(); ctx.moveTo(480 - 40, horizon); ctx.lineTo(480 + 40, horizon); ctx.lineTo(880, 540); ctx.lineTo(80, 540); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(86,185,255,.75)"; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(440, horizon); ctx.lineTo(80, 540); ctx.moveTo(520, horizon); ctx.lineTo(880, 540); ctx.stroke();
  ctx.strokeStyle = "rgba(160,190,255,.45)"; ctx.lineWidth = 2;
  for (const marker of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(480 + marker * 13, horizon); ctx.lineTo(480 + marker * 205, 540); ctx.stroke();
  }
  for (let index = 0; index < 8; index++) {
    const depth = ((index / 8 + state.distance / 390) % 1);
    const y = horizon + depth * depth * 385;
    const half = 42 + depth * 350;
    ctx.strokeStyle = `rgba(126,171,244,${0.08 + depth * 0.16})`; ctx.lineWidth = 1 + depth * 2;
    ctx.beginPath(); ctx.moveTo(480 - half, y); ctx.lineTo(480 + half, y); ctx.stroke();
  }
  for (const obstacle of state.obstacles) {
    const z = obstacle.distance - state.distance;
    if (z < 0 || z > 1_350) continue;
    const projection = projectRoad(z, obstacle.lane);
    const color = obstacle.kind === "gate" ? "#bd83ff" : "#ff738d";
    ctx.save(); ctx.shadowBlur = 19 * projection.depth; ctx.shadowColor = color; ctx.fillStyle = color;
    const topY = projection.y - projection.height;
    ctx.beginPath(); ctx.moveTo(projection.x - projection.width, topY); ctx.lineTo(projection.x + projection.width, topY); ctx.lineTo(projection.x + projection.width * 0.78, projection.y); ctx.lineTo(projection.x - projection.width * 0.78, projection.y); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0; ctx.fillStyle = "rgba(255,255,255,.27)"; ctx.fillRect(projection.x - projection.width * 0.55, topY + 5, projection.width * 0.35, Math.max(3, projection.height - 9)); ctx.restore();
  }
  const carX = 480 + (state.lane - 1) * 190;
  const carY = 468;
  ctx.shadowBlur = 27; ctx.shadowColor = "#56b9ff"; ctx.fillStyle = "#56b9ff";
  ctx.beginPath(); ctx.moveTo(carX, carY - 49); ctx.lineTo(carX + 42, carY + 29); ctx.lineTo(carX + 20, carY + 43); ctx.lineTo(carX - 20, carY + 43); ctx.lineTo(carX - 42, carY + 29); ctx.closePath(); ctx.fill();
  ctx.shadowBlur = 0; ctx.fillStyle = "#111b31"; ctx.beginPath(); ctx.moveTo(carX, carY - 26); ctx.lineTo(carX + 18, carY + 13); ctx.lineTo(carX - 18, carY + 13); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.fillRect(carX - 29, carY + 30, 8, 5); ctx.fillRect(carX + 21, carY + 30, 8, 5);
  ctx.fillStyle = "#b8cbe8"; ctx.font = "700 12px ui-monospace,monospace"; ctx.textAlign = "center";
  ctx.fillText(`CIRCUIT ${(state.distance / 400 + 1).toFixed(1)} KM`, GAME_WIDTH / 2, 516);
  ctx.fillStyle = "rgba(255,255,255,.12)"; roundedRect(ctx, 244, 526, 472, 5, 3); ctx.fill();
  ctx.fillStyle = "#56b9ff"; roundedRect(ctx, 244, 526, 472 * Math.min(1, state.distance / state.targetDistance), 5, 3); ctx.fill();
  ctx.restore();
  drawHud(ctx, state, game);
}

function drawOrbit(ctx, state, game) {
  drawSky(ctx, COLORS[game.id], state.elapsed);
  const centerX = GAME_WIDTH / 2;
  const centerY = 314;
  ctx.save();
  for (let index = 0; index < 9; index++) {
    const depth = ((index / 9 + state.distance / 510) % 1);
    const scale = 0.09 + depth * 0.95;
    const halfW = 34 + scale * 325;
    const halfH = 21 + scale * 205;
    const y = centerY + (depth - 0.5) * 13;
    ctx.strokeStyle = `rgba(245,157,255,${0.1 + depth * 0.45})`;
    ctx.lineWidth = 1 + depth * 3;
    ctx.beginPath(); ctx.moveTo(centerX - halfW, y - halfH); ctx.lineTo(centerX + halfW, y - halfH); ctx.lineTo(centerX + halfW, y + halfH); ctx.lineTo(centerX - halfW, y + halfH); ctx.closePath(); ctx.stroke();
  }
  ctx.strokeStyle = "rgba(106,143,245,.3)"; ctx.lineWidth = 1;
  for (let index = -2; index <= 2; index++) {
    ctx.beginPath(); ctx.moveTo(centerX + index * 20, centerY - 18); ctx.lineTo(centerX + index * 150, 526); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(centerX - 20, centerY + index * 12); ctx.lineTo(90, centerY + index * 74); ctx.moveTo(centerX + 20, centerY + index * 12); ctx.lineTo(870, centerY + index * 74); ctx.stroke();
  }
  for (const obstacle of state.obstacles) {
    const z = obstacle.distance - state.distance;
    if (z < 0 || z > 1_300) continue;
    const depth = 1 - z / 1_300;
    const scale = 0.13 + depth * 0.95;
    const x = centerX + obstacle.x * (24 + depth * 116);
    const y = centerY + obstacle.y * (15 + depth * 72);
    const size = 10 + depth * (obstacle.size ? 48 : 30);
    const color = obstacle.size ? "#ff7896" : "#f59dff";
    ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4 + state.elapsed * 0.1); ctx.shadowBlur = 22 * depth; ctx.shadowColor = color; ctx.fillStyle = color;
    ctx.fillRect(-size / 2, -size / 2, size, size); ctx.shadowBlur = 0; ctx.strokeStyle = "rgba(255,255,255,.7)"; ctx.strokeRect(-size / 2, -size / 2, size, size); ctx.restore();
  }
  const playerX = centerX + state.player.x * 112;
  const playerY = centerY + state.player.y * 69 + 126;
  ctx.shadowBlur = 24; ctx.shadowColor = "#f3a9ff"; ctx.fillStyle = "#f3a9ff";
  ctx.beginPath(); ctx.moveTo(playerX, playerY - 24); ctx.lineTo(playerX + 24, playerY + 20); ctx.lineTo(playerX, playerY + 11); ctx.lineTo(playerX - 24, playerY + 20); ctx.closePath(); ctx.fill();
  ctx.shadowBlur = 0; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = "#d3c9f0"; ctx.font = "700 12px ui-monospace,monospace"; ctx.textAlign = "center";
  ctx.fillText(`SECTOR ${String(Math.floor(state.distance / 500) + 1).padStart(2, "0")} · VECTOR ${state.player.x + 3},${state.player.y + 3}`, GAME_WIDTH / 2, 514);
  ctx.fillStyle = "rgba(255,255,255,.12)"; roundedRect(ctx, 246, 526, 468, 5, 3); ctx.fill();
  ctx.fillStyle = "#f59dff"; roundedRect(ctx, 246, 526, 468 * Math.min(1, state.distance / state.targetDistance), 5, 3); ctx.fill();
  ctx.restore();
  drawHud(ctx, state, game);
}

function drawWalkerFallback(ctx, state, game) {
  drawSky(ctx, COLORS[game.id], state.elapsed);
  const size = state.mazeSize;
  const cell = Math.min(38, 428 / size);
  const left = (GAME_WIDTH - cell * size) / 2;
  const top = 91;
  ctx.save();
  ctx.fillStyle = "rgba(12,21,36,.9)";
  roundedRect(ctx, left - 14, top - 10, cell * size + 28, cell * size + 28, 16);
  ctx.fill();
  ctx.strokeStyle = "rgba(100,232,208,.62)";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  for (const row of state.grid) for (const mazeCell of row) {
    const x = left + mazeCell.x * cell;
    const y = top + mazeCell.y * cell;
    if (mazeCell.walls.north) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + cell, y); ctx.stroke(); }
    if (mazeCell.walls.west) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + cell); ctx.stroke(); }
    if (mazeCell.y === size - 1 && mazeCell.walls.south) { ctx.beginPath(); ctx.moveTo(x, y + cell); ctx.lineTo(x + cell, y + cell); ctx.stroke(); }
    if (mazeCell.x === size - 1 && mazeCell.walls.east) { ctx.beginPath(); ctx.moveTo(x + cell, y); ctx.lineTo(x + cell, y + cell); ctx.stroke(); }
  }
  state.gems.forEach(gem => {
    const x = left + (gem.x + 0.5) * cell;
    const y = top + (gem.y + 0.5) * cell;
    ctx.fillStyle = "#8effe1";
    ctx.shadowBlur = 12;
    ctx.shadowColor = "#8effe1";
    ctx.beginPath(); ctx.arc(x, y, Math.max(3.5, cell * 0.12), 0, Math.PI * 2); ctx.fill();
  });
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#ffd98a";
  ctx.beginPath(); ctx.arc(left + (state.exit.x + 0.5) * cell, top + (state.exit.y + 0.5) * cell, Math.max(5, cell * 0.18), 0, Math.PI * 2); ctx.fill();
  const playerX = Math.floor((state.player.x - state.worldOrigin) / state.cellSize + 0.5);
  const playerY = Math.floor((state.player.z - state.worldOrigin) / state.cellSize + 0.5);
  const x = left + (playerX + 0.5) * cell;
  const y = top + (playerY + 0.5) * cell;
  ctx.fillStyle = "#f1ffff";
  ctx.shadowBlur = 16;
  ctx.shadowColor = "#64e8d0";
  ctx.beginPath(); ctx.arc(x, y, Math.max(5, cell * 0.18), 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "#f1ffff";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(state.player.yaw) * cell * 0.38, y + Math.cos(state.player.yaw) * cell * 0.38); ctx.stroke();
  ctx.fillStyle = "#acb8d2";
  ctx.font = "700 11px ui-monospace,monospace";
  ctx.textAlign = "center";
  ctx.fillText("3D graphics unavailable · top-down map fallback", GAME_WIDTH / 2, 522);
  ctx.restore();
  drawHud(ctx, state, game);
}

export function drawGameFrame(ctx, state, game) {
  if (!ctx || !state || !game) return;
  switch (game.id) {
    case "neon-dash": drawRunner(ctx, state, game); break;
    case "crystal-breaker": drawBreaker(ctx, state, game); break;
    case "maze-escape": drawMaze(ctx, state, game); break;
    case "star-blaster": drawBlaster(ctx, state, game); break;
    case "neon-snake": drawSnake(ctx, state, game); break;
    case "flap-flight": drawFlapFlight(ctx, state, game); break;
    case "skyway-racer": drawSkyway(ctx, state, game); break;
    case "orbit-runner-3d": drawOrbit(ctx, state, game); break;
    case "world-walker-3d": drawWalkerFallback(ctx, state, game); break;
    default: drawSky(ctx, "#fff");
  }
}
