import { GAME_HEIGHT, GAME_WIDTH, WALKER_CELL_SIZE } from "./nish-online-games-engine.js";

const VERTEX_SHADER = `
attribute vec3 aPosition;
attribute vec3 aColor;
uniform mat4 uMvp;
varying vec3 vColor;
void main() {
  gl_Position = uMvp * vec4(aPosition, 1.0);
  vColor = aColor;
}
`;
const FRAGMENT_SHADER = `
precision mediump float;
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 1.0);
}
`;
const VERTEX_SHADER_2 = `#version 300 es
in vec3 aPosition;
in vec3 aColor;
uniform mat4 uMvp;
out vec3 vColor;
void main() {
  gl_Position = uMvp * vec4(aPosition, 1.0);
  vColor = aColor;
}
`;
const FRAGMENT_SHADER_2 = `#version 300 es
precision mediump float;
in vec3 vColor;
out vec4 outColor;
void main() {
  outColor = vec4(vColor, 1.0);
}
`;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function makeProgram(gl, webgl2 = false) {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, webgl2 ? VERTEX_SHADER_2 : VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, webgl2 ? FRAGMENT_SHADER_2 : FRAGMENT_SHADER);
  if (!vertex || !fragment) {
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    return null;
  }
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function perspectiveMatrix(fieldOfView, aspect, near, far) {
  const f = 1 / Math.tan(fieldOfView / 2);
  const range = 1 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * range;
  out[11] = -1;
  out[14] = 2 * far * near * range;
  return out;
}

function lookAtMatrix(eye, target, up) {
  let zx = eye[0] - target[0]; let zy = eye[1] - target[1]; let zz = eye[2] - target[2];
  let length = Math.hypot(zx, zy, zz) || 1; zx /= length; zy /= length; zz /= length;
  let xx = up[1] * zz - up[2] * zy; let xy = up[2] * zx - up[0] * zz; let xz = up[0] * zy - up[1] * zx;
  length = Math.hypot(xx, xy, xz) || 1; xx /= length; xy /= length; xz /= length;
  const yx = zy * xz - zz * xy; const yy = zz * xx - zx * xz; const yz = zx * xy - zy * xx;
  const out = new Float32Array(16);
  out[0] = xx; out[1] = yx; out[2] = zx;
  out[4] = xy; out[5] = yy; out[6] = zy;
  out[8] = xz; out[9] = yz; out[10] = zz;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

function multiplyMatrices(a, b) {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      out[column * 4 + row] = a[row] * b[column * 4]
        + a[4 + row] * b[column * 4 + 1]
        + a[8 + row] * b[column * 4 + 2]
        + a[12 + row] * b[column * 4 + 3];
    }
  }
  return out;
}

function parseColor(hex) {
  const raw = String(hex || "#ffffff").replace(/^#/, "");
  const expanded = raw.length === 3 ? raw.split("").map(value => value + value).join("") : raw;
  const number = Number.parseInt(expanded.slice(0, 6), 16);
  return [((number >> 16) & 255) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255];
}

function createMesh() {
  return { vertices: [], colors: [] };
}

function addTriangle(mesh, first, second, third, color, shade = 1) {
  const rgb = color.map(channel => channel * shade);
  for (const point of [first, second, third]) {
    mesh.vertices.push(point[0], point[1], point[2]);
    mesh.colors.push(rgb[0], rgb[1], rgb[2]);
  }
}

function addQuad(mesh, a, b, c, d, color, shade = 1) {
  addTriangle(mesh, a, b, c, color, shade);
  addTriangle(mesh, a, c, d, color, shade);
}

function addBox(mesh, x, y, z, width, height, depth, hex, glowShade = 1) {
  const hw = width / 2; const hh = height / 2; const hd = depth / 2;
  const points = [
    [x - hw, y - hh, z - hd], [x + hw, y - hh, z - hd], [x + hw, y + hh, z - hd], [x - hw, y + hh, z - hd],
    [x - hw, y - hh, z + hd], [x + hw, y - hh, z + hd], [x + hw, y + hh, z + hd], [x - hw, y + hh, z + hd],
  ];
  const color = parseColor(hex);
  const faces = [
    [[0, 1, 2, 3], 0.55], [[4, 7, 6, 5], 1.08], [[0, 4, 5, 1], 0.72],
    [[1, 5, 6, 2], 0.86], [[2, 6, 7, 3], 1.14], [[3, 7, 4, 0], 0.62],
  ];
  for (const [indices, shade] of faces) {
    const [a, b, c, d] = indices;
    addQuad(mesh, points[a], points[b], points[c], points[d], color, shade * glowShade);
  }
}

function addOctahedron(mesh, x, y, z, size, hex, rotation = 0) {
  const rotate = ([pointX, pointY, pointZ]) => [
    x + pointX * Math.cos(rotation) - pointZ * Math.sin(rotation),
    y + pointY,
    z + pointX * Math.sin(rotation) + pointZ * Math.cos(rotation),
  ];
  const top = rotate([0, size, 0]);
  const bottom = rotate([0, -size, 0]);
  const ring = [
    rotate([size * 0.72, 0, 0]), rotate([0, 0, size * 0.72]),
    rotate([-size * 0.72, 0, 0]), rotate([0, 0, -size * 0.72]),
  ];
  const color = parseColor(hex);
  for (let index = 0; index < ring.length; index++) {
    const next = ring[(index + 1) % ring.length];
    addTriangle(mesh, top, ring[index], next, color, index % 2 ? 0.78 : 1.12);
    addTriangle(mesh, bottom, next, ring[index], color, index % 2 ? 0.58 : 0.9);
  }
}

function roadHalfWidth(z) {
  const amount = clamp(1 - (z - 40) / 1_430, 0.04, 1);
  return 14 + amount * 88;
}

function drawSkywayMesh(mesh, state) {
  const roadNear = 38; const roadFar = 1_360;
  const nearHalf = roadHalfWidth(roadNear); const farHalf = roadHalfWidth(roadFar);
  addQuad(mesh, [-nearHalf, -5, roadNear], [nearHalf, -5, roadNear], [farHalf, -5, roadFar], [-farHalf, -5, roadFar], parseColor("#101a2d"));
  addBox(mesh, -nearHalf - 2, -2, (roadNear + roadFar) / 2, 4, 4, roadFar - roadNear, "#287fb8", 0.72);
  addBox(mesh, nearHalf + 2, -2, (roadNear + roadFar) / 2, 4, 4, roadFar - roadNear, "#287fb8", 0.72);
  const laneColor = parseColor("#5d92b1");
  for (const divider of [-1, 1]) {
    for (let z = 110; z < roadFar; z += 145) {
      const half = roadHalfWidth(z);
      const x = divider * half / 3;
      addQuad(mesh, [x - 0.7, -3, z], [x + 0.7, -3, z], [x + 0.6, -3, z + 58], [x - 0.6, -3, z + 58], laneColor, 0.8);
    }
  }
  for (let index = 0; index < 29; index++) {
    const x = ((index * 131) % 240) - 120;
    const y = 34 + ((index * 79) % 100);
    const z = 1_100 + ((index * 97) % 450);
    addBox(mesh, x, y, z, 2, 2, 2, index % 5 === 0 ? "#90d8ff" : "#8b92c4", 0.8);
  }
  for (const obstacle of state.obstacles) {
    const z = 52 + obstacle.distance - state.distance;
    if (z < 42 || z > 1_380) continue;
    const x = (obstacle.lane - 1) * roadHalfWidth(z) * 0.65;
    const color = obstacle.kind === "gate" ? "#b682ff" : "#ff748d";
    addBox(mesh, x, obstacle.kind === "gate" ? 7 : 5, z, obstacle.kind === "gate" ? 18 : 16, obstacle.kind === "gate" ? 14 : 11, 16, color, 1.12);
    addBox(mesh, x, obstacle.kind === "gate" ? 14 : 10, z + 8, 8, 2, 1.8, "#ffe5f1", 0.65);
  }
  const playerZ = 54;
  const playerX = (state.lane - 1) * roadHalfWidth(playerZ) * 0.65;
  addBox(mesh, playerX, 1, playerZ, 17, 6, 24, "#56b9ff", 1.14);
  addBox(mesh, playerX, 5, playerZ + 1, 9, 4, 9, "#d2f4ff", 0.9);
  addBox(mesh, playerX, -2.5, playerZ - 8, 5, 1.4, 3, "#fff4c2", 1.2);
}

function drawWorldWalkerMesh(mesh, state) {
  const unit = state.cellSize || WALKER_CELL_SIZE;
  const half = unit / 2;
  const size = state.mazeSize;
  const origin = state.worldOrigin;
  const wallHeight = 3.25;
  const wallThickness = 0.18;
  const min = origin - half;
  const max = origin + (size - 1) * unit + half;

  addQuad(mesh, [min, 0, min], [max, 0, min], [max, 0, max], [min, 0, max], parseColor("#18263a"), 0.92);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const cell = state.grid[row][column];
      const x = origin + column * unit;
      const z = origin + row * unit;
      const floorColor = (row + column) % 2 ? "#1c3042" : "#20374a";
      addQuad(mesh, [x - half, 0.025, z - half], [x + half, 0.025, z - half], [x + half, 0.025, z + half], [x - half, 0.025, z + half], parseColor(floorColor), 0.82);
      const wallColor = (row * 3 + column) % 4 === 0 ? "#365773" : "#2b435b";
      if (cell.walls.north) addBox(mesh, x, wallHeight / 2, z - half, unit + wallThickness, wallHeight, wallThickness, wallColor, 1.02);
      if (cell.walls.west) addBox(mesh, x - half, wallHeight / 2, z, wallThickness, wallHeight, unit + wallThickness, wallColor, 0.94);
      if (row === size - 1 && cell.walls.south) addBox(mesh, x, wallHeight / 2, z + half, unit + wallThickness, wallHeight, wallThickness, wallColor, 1.02);
      if (column === size - 1 && cell.walls.east) addBox(mesh, x + half, wallHeight / 2, z, wallThickness, wallHeight, unit + wallThickness, wallColor, 0.94);

      if (row === 0 && column === 0) {
        addBox(mesh, x, 0.07, z, 1.3, 0.06, 1.3, "#398e90", 0.75);
        addOctahedron(mesh, x, 0.33, z, 0.17, "#8effdf", state.elapsed * 0.5);
      }
    }
  }

  state.gems.forEach((gem, index) => {
    const x = origin + gem.x * unit;
    const z = origin + gem.y * unit;
    const bob = Math.sin(state.elapsed * 2.1 + index * 1.7) * 0.12;
    addBox(mesh, x, 0.13, z, 0.94, 0.13, 0.94, "#28717c", 0.8);
    addOctahedron(mesh, x, 0.78 + bob, z, 0.48, index % 2 ? "#86ffe8" : "#65d9ff", state.elapsed * 0.9 + index);
    addOctahedron(mesh, x, 0.78 + bob, z, 0.22, "#ecfffb", -state.elapsed * 0.7 - index);
  });

  const exitX = origin + state.exit.x * unit;
  const exitZ = origin + state.exit.y * unit;
  addBox(mesh, exitX - 0.87, 1.47, exitZ, 0.2, 2.94, 0.26, "#61ead0", 1.18);
  addBox(mesh, exitX + 0.87, 1.47, exitZ, 0.2, 2.94, 0.26, "#61ead0", 1.08);
  addBox(mesh, exitX, 2.91, exitZ, 1.94, 0.22, 0.28, "#a3fff0", 1.12);
  addOctahedron(mesh, exitX, 1.38 + Math.sin(state.elapsed * 1.6) * 0.14, exitZ, 0.5, "#9cffeb", state.elapsed * 0.55);
}

function drawOrbitMesh(mesh, state) {
  const far = 1_400; const near = 45;
  const halfWidth = z => 12 + clamp(1 - z / far, 0, 1) * 90;
  const halfHeight = z => 8 + clamp(1 - z / far, 0, 1) * 66;
  const tunnel = parseColor("#151a35");
  for (const [side, color] of [["left", "#7d60b3"], ["right", "#725fa4"], ["ceiling", "#4a4a89"], ["floor", "#51418c"]]) {
    const nearW = halfWidth(near); const farW = halfWidth(far);
    const nearH = halfHeight(near); const farH = halfHeight(far);
    if (side === "left") addQuad(mesh, [-nearW, -nearH, near], [-nearW, nearH, near], [-farW, farH, far], [-farW, -farH, far], parseColor(color), 0.5);
    if (side === "right") addQuad(mesh, [nearW, nearH, near], [nearW, -nearH, near], [farW, -farH, far], [farW, farH, far], parseColor(color), 0.55);
    if (side === "ceiling") addQuad(mesh, [-nearW, nearH, near], [nearW, nearH, near], [farW, farH, far], [-farW, farH, far], parseColor(color), 0.72);
    if (side === "floor") addQuad(mesh, [nearW, -nearH, near], [-nearW, -nearH, near], [-farW, -farH, far], [farW, -farH, far], parseColor(color), 0.7);
  }
  for (let z = 90; z < far; z += 145) {
    const hw = halfWidth(z); const hh = halfHeight(z);
    const railColor = z % 2 ? "#e293ff" : "#8b83ff";
    addBox(mesh, 0, hh, z, hw * 2, 2.2, 3, railColor, 0.8);
    addBox(mesh, 0, -hh, z, hw * 2, 2.2, 3, railColor, 0.72);
    addBox(mesh, -hw, 0, z, 2.2, hh * 2, 3, railColor, 0.65);
    addBox(mesh, hw, 0, z, 2.2, hh * 2, 3, railColor, 0.72);
  }
  for (let index = 0; index < 27; index++) {
    const x = ((index * 71) % 180) - 90;
    const y = ((index * 53) % 120) - 60;
    const z = 1_080 + ((index * 101) % 410);
    addBox(mesh, x, y, z, 1.7, 1.7, 1.7, index % 4 === 0 ? "#ffb1e4" : "#af9cff", 0.78);
  }
  for (const obstacle of state.obstacles) {
    const z = 60 + obstacle.distance - state.distance;
    if (z < 46 || z > far) continue;
    const depth = clamp(1 - z / far, 0.08, 1);
    const x = obstacle.x * (5 + depth * 19);
    const y = obstacle.y * (4 + depth * 14);
    const size = (obstacle.size ? 10 : 7) + depth * (obstacle.size ? 12 : 9);
    addBox(mesh, x, y, z, size, size, size, obstacle.size ? "#ff718c" : "#f39cff", 1.1);
    addBox(mesh, x, y + size * 0.56, z, size * 0.46, 1.2, size * 0.46, "#ffe0fb", 0.68);
  }
  const playerX = state.player.x * 20;
  const playerY = state.player.y * 15;
  const playerZ = 57;
  addBox(mesh, playerX, playerY, playerZ, 10, 4, 13, "#f2a5ff", 1.12);
  addBox(mesh, playerX, playerY + 2.5, playerZ + 4, 5, 1.4, 7, "#fff0ff", 0.84);
  // A slightly wider glow-bar makes the starship's current grid position visible.
  addBox(mesh, playerX, playerY - 3.2, playerZ + 1, 16, 1.2, 3, "#8cf7ed", 0.85);
}

export function createNish3DRenderer(canvas) {
  if (!canvas || typeof canvas.getContext !== "function") return null;
  let gl;
  let webgl2 = false;
  try {
    gl = canvas.getContext("webgl2", { alpha: false, antialias: true, depth: true });
    webgl2 = Boolean(gl);
    if (!gl) gl = canvas.getContext("webgl", { alpha: false, antialias: true, depth: true });
  } catch { return null; }
  if (!gl) return null;
  const program = makeProgram(gl, webgl2);
  const buffer = gl.createBuffer();
  const colorBuffer = gl.createBuffer();
  if (!program || !buffer || !colorBuffer) return null;
  const position = gl.getAttribLocation(program, "aPosition");
  const color = gl.getAttribLocation(program, "aColor");
  const matrix = gl.getUniformLocation(program, "uMvp");
  if (position < 0 || color < 0 || !matrix) return null;
  const projection = perspectiveMatrix(1.12, GAME_WIDTH / GAME_HEIGHT, 0.1, 2_100);
  const view = lookAtMatrix([0, 16, 0], [0, 0, 220], [0, 1, 0]);
  const defaultMvp = multiplyMatrices(projection, view);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.disable(gl.CULL_FACE);
  gl.clearColor(0.025, 0.035, 0.08, 1);

  return {
    draw(state, game) {
      if (canvas.width !== GAME_WIDTH) canvas.width = GAME_WIDTH;
      if (canvas.height !== GAME_HEIGHT) canvas.height = GAME_HEIGHT;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const mesh = createMesh();
      let mvp = defaultMvp;
      if (game.id === "skyway-racer") drawSkywayMesh(mesh, state);
      else if (game.id === "orbit-runner-3d") drawOrbitMesh(mesh, state);
      else if (game.id === "world-walker-3d") {
        drawWorldWalkerMesh(mesh, state);
        const eye = [state.player.x, 1.62, state.player.z];
        const pitch = clamp(state.player.pitch || 0, -0.52, 0.44);
        const yaw = Number.isFinite(state.player.yaw) ? state.player.yaw : 0;
        const forward = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
        const target = [eye[0] + forward[0], eye[1] + forward[1], eye[2] + forward[2]];
        const walkerProjection = perspectiveMatrix(1.18, canvas.width / canvas.height, 0.1, Math.max(130, state.mazeSize * WALKER_CELL_SIZE * 3));
        mvp = multiplyMatrices(walkerProjection, lookAtMatrix(eye, target, [0, 1, 0]));
      } else return;
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.vertices), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.colors), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(color);
      gl.vertexAttribPointer(color, 3, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(matrix, false, mvp);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.vertices.length / 3);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteBuffer(colorBuffer);
      gl.deleteProgram(program);
    },
  };
}
