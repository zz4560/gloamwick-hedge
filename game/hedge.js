'use strict';
/* Gloamwick Hedge — a lantern maze at dusk.
   Grow a hedge from a seed, walk it with keyboard or mouse, gather fireflies,
   and ink the parchment map only where your lantern has shone. Fully offline:
   no network, no external assets; every leaf is drawn here. */

const SIZES = {
  sprout:    { cols: 15, rows: 11, flies: 5 },
  hedge:     { cols: 21, rows: 15, flies: 7 },
  labyrinth: { cols: 27, rows: 19, flies: 9 },
};
const DIRS = [
  { name: 'n', dx: 0, dy: -1, opp: 's' },
  { name: 'e', dx: 1, dy: 0, opp: 'w' },
  { name: 's', dx: 0, dy: 1, opp: 'n' },
  { name: 'w', dx: -1, dy: 0, opp: 'e' },
];
const KEY_DIRS = {
  ArrowUp: 'n', KeyW: 'n',
  ArrowRight: 'e', KeyD: 'e',
  ArrowDown: 's', KeyS: 's',
  ArrowLeft: 'w', KeyA: 'w',
};
const SPEED = 6.4;          // cells per second
const LANTERN_R = 2.25;     // reveal radius, in cells

const canvas = document.getElementById('maze');
const ctx = canvas.getContext('2d');
const mapCanvas = document.getElementById('minimap');
const mapCtx = mapCanvas.getContext('2d');
const el = (id) => document.getElementById(id);
const hud = {
  time: el('hudTime'), steps: el('hudSteps'), flies: el('hudFlies'), map: el('hudMap'),
  seed: el('seedValue'), needle: el('compassNeedle'), gate: el('gateDistance'),
  best: el('bestLine'),
};
const overlay = el('overlay');
const panelStart = el('panelStart');
const panelWin = el('panelWin');

/* ---------------- deterministic random ---------------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/* Stable 0..1 hash for leaf speckles etc. — same hedge, same leaves. */
function hash2(x, y, salt) {
  let h = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ Math.imul(salt + 1, 3266489917);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/* ---------------- state ---------------- */
const state = {
  sizeKey: 'hedge',
  seed: 1,
  cols: 0, rows: 0,
  cells: [],            // {n,e,s,w} walls
  start: { x: 0, y: 0 },
  exit: { x: 0, y: 0 },
  solution: [],         // shortest start -> exit path
  flies: [],            // {x,y,taken}
  visited: new Set(),   // "x,y" cells the lantern has lit
  player: { x: 0, y: 0 },       // grid cell
  render: { x: 0.5, y: 0.5 },   // smooth position, cell units
  target: null,                  // cell being walked into
  queue: [],                     // queued cells (mouse path)
  facing: { dx: 1, dy: 0 },
  steps: 0,
  started: false,
  won: false,
  elapsedMs: 0,
  lastTick: null,
  hoverPath: [],
  hoverCell: null,
  frozen: false,        // screenshot states: clock and keeper hold still
  soundOn: true,
};
const key = (x, y) => x + ',' + y;
const inBounds = (x, y) => x >= 0 && y >= 0 && x < state.cols && y < state.rows;
const cellAt = (x, y) => state.cells[y * state.cols + x];

/* ---------------- maze growing ---------------- */
function growMaze(seed, sizeKey) {
  const { cols, rows, flies: flyCount } = SIZES[sizeKey];
  const rand = mulberry32(seed);
  const cells = [];
  for (let i = 0; i < cols * rows; i++) cells.push({ n: true, e: true, s: true, w: true });
  const at = (x, y) => cells[y * cols + x];

  // Recursive-backtracker carve (iterative, so big hedges cannot blow the stack).
  const seen = new Set([key(0, rows - 1)]);
  const stack = [{ x: 0, y: rows - 1 }];
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const options = DIRS.filter((d) => {
      const nx = cur.x + d.dx, ny = cur.y + d.dy;
      return nx >= 0 && ny >= 0 && nx < cols && ny < rows && !seen.has(key(nx, ny));
    });
    if (!options.length) { stack.pop(); continue; }
    const d = options[Math.floor(rand() * options.length)];
    const nx = cur.x + d.dx, ny = cur.y + d.dy;
    at(cur.x, cur.y)[d.name] = false;
    at(nx, ny)[d.opp] = false;
    seen.add(key(nx, ny));
    stack.push({ x: nx, y: ny });
  }

  // Braid a few loops so the hedge rewards exploration instead of pure backtracking.
  const braidTries = Math.floor(cols * rows * 0.09);
  for (let i = 0; i < braidTries; i++) {
    const x = Math.floor(rand() * cols), y = Math.floor(rand() * rows);
    const d = DIRS[Math.floor(rand() * DIRS.length)];
    const nx = x + d.dx, ny = y + d.dy;
    if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
    at(x, y)[d.name] = false;
    at(nx, ny)[d.opp] = false;
  }

  state.cols = cols; state.rows = rows; state.cells = cells;
  state.start = { x: 0, y: rows - 1 };

  // The gate stands at the cell farthest (by walking) from the entrance.
  const dist = bfsDistances(state.start);
  let far = state.start, farDist = -1;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const d = dist.get(key(x, y));
    if (d !== undefined && d > farDist) { farDist = d; far = { x, y }; }
  }
  state.exit = far;
  state.solution = bfsPath(state.start, state.exit) || [state.start, state.exit];

  // Fireflies favour side paths away from the entrance and the gate.
  const flies = [];
  let guard = 0;
  while (flies.length < flyCount && guard++ < 4000) {
    const x = Math.floor(rand() * cols), y = Math.floor(rand() * rows);
    if ((x === state.start.x && y === state.start.y) || (x === far.x && y === far.y)) continue;
    if ((dist.get(key(x, y)) || 0) < 6) continue;
    if (flies.some((f) => Math.abs(f.x - x) + Math.abs(f.y - y) < 4)) continue;
    flies.push({ x, y, taken: false, phase: rand() * Math.PI * 2 });
  }
  state.flies = flies;
}

function neighbours(x, y) {
  const c = cellAt(x, y);
  const out = [];
  for (const d of DIRS) {
    if (!c[d.name] && inBounds(x + d.dx, y + d.dy)) out.push({ x: x + d.dx, y: y + d.dy, dir: d });
  }
  return out;
}
function bfsDistances(from) {
  const dist = new Map([[key(from.x, from.y), 0]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    for (const n of neighbours(cur.x, cur.y)) {
      if (!dist.has(key(n.x, n.y))) {
        dist.set(key(n.x, n.y), dist.get(key(cur.x, cur.y)) + 1);
        queue.push(n);
      }
    }
  }
  return dist;
}
function bfsPath(from, to) {
  if (from.x === to.x && from.y === to.y) return [{ x: from.x, y: from.y }];
  const prev = new Map([[key(from.x, from.y), null]]);
  const queue = [{ x: from.x, y: from.y }];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    if (cur.x === to.x && cur.y === to.y) break;
    for (const n of neighbours(cur.x, cur.y)) {
      if (!prev.has(key(n.x, n.y))) {
        prev.set(key(n.x, n.y), cur);
        queue.push({ x: n.x, y: n.y });
      }
    }
  }
  if (!prev.has(key(to.x, to.y))) return null;
  const path = [];
  let cur = { x: to.x, y: to.y };
  while (cur) { path.push(cur); cur = prev.get(key(cur.x, cur.y)); }
  return path.reverse();
}

/* ---------------- run lifecycle ---------------- */
function resetRun() {
  state.player = { ...state.start };
  state.render = { x: state.start.x + 0.5, y: state.start.y + 0.5 };
  state.target = null;
  state.queue = [];
  state.hoverPath = [];
  state.hoverCell = null;
  state.facing = { dx: 1, dy: 0 };
  state.steps = 0;
  state.started = false;
  state.won = false;
  state.elapsedMs = 0;
  state.lastTick = null;
  state.visited = new Set();
  for (const f of state.flies) f.taken = false;
  reveal(state.player.x, state.player.y);
  updateHud();
  updateBestLine();
}
function newHedge(seed, sizeKey) {
  state.seed = seed;
  state.sizeKey = sizeKey;
  growMaze(seed, sizeKey);
  hud.seed.textContent = String(seed);
  document.querySelectorAll('.difficulty button').forEach((b) => {
    b.classList.toggle('active', b.dataset.size === sizeKey);
  });
  resetRun();
}
function reveal(cx, cy) {
  const r = Math.ceil(LANTERN_R);
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (!inBounds(x, y)) continue;
      if (Math.hypot(x - cx, y - cy) <= LANTERN_R) state.visited.add(key(x, y));
    }
  }
}
function fliesTaken() { return state.flies.filter((f) => f.taken).length; }
function mapPercent() {
  return Math.round((state.visited.size / (state.cols * state.rows)) * 100);
}
function formatTime(ms) {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
}
function updateHud() {
  hud.time.textContent = formatTime(state.elapsedMs);
  hud.steps.textContent = String(state.steps);
  hud.flies.textContent = fliesTaken() + ' / ' + state.flies.length;
  hud.map.textContent = mapPercent() + '%';
  const angle = Math.atan2(
    (state.exit.y + 0.5) - state.render.y,
    (state.exit.x + 0.5) - state.render.x,
  ) * 180 / Math.PI;
  hud.needle.style.transform = 'rotate(' + angle.toFixed(1) + 'deg)';
  const dist = bfsDistances(state.player).get(key(state.exit.x, state.exit.y));
  hud.gate.textContent = state.won ? 'through the gate!' : 'gate · ' + dist + ' paces';
}
function bestKey() { return 'gloamwick-best-' + state.sizeKey; }
function readBest() {
  try {
    const v = window.localStorage.getItem(bestKey());
    return v ? JSON.parse(v) : null;
  } catch (err) { return null; }
}
function updateBestLine() {
  const best = readBest();
  hud.best.textContent = best
    ? 'Best ' + state.sizeKey + ' escape: ' + formatTime(best.ms) + ' in ' + best.steps + ' steps.'
    : 'No escape yet at this size — the gate is waiting.';
}

/* ---------------- sound (synthesised, gesture-gated) ---------------- */
let audioCtx = null;
function ensureAudio() {
  if (!state.soundOn || audioCtx) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  } catch (err) { audioCtx = null; }
}
function tone(freq, at, dur, gain) {
  if (!audioCtx || !state.soundOn) return;
  try {
    const t = audioCtx.currentTime + at;
    const osc = audioCtx.createOscillator();
    const amp = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    amp.gain.setValueAtTime(gain, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(amp).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  } catch (err) { /* sound is decoration; never break the walk */ }
}
const sfx = {
  step: () => tone(190 + Math.random() * 40, 0, 0.07, 0.015),
  bump: () => tone(110, 0, 0.1, 0.03),
  fly: () => { tone(1318, 0, 0.16, 0.05); tone(1975, 0.07, 0.22, 0.04); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.13, 0.4, 0.06)),
};

/* ---------------- movement ---------------- */
const heldDirs = [];   // stack of direction names, most recent last
function tryStep(dirName) {
  const d = DIRS.find((v) => v.name === dirName);
  state.facing = { dx: d.dx, dy: d.dy };
  if (cellAt(state.player.x, state.player.y)[dirName]) { sfx.bump(); return false; }
  const nx = state.player.x + d.dx, ny = state.player.y + d.dy;
  if (!inBounds(nx, ny)) { sfx.bump(); return false; }
  state.target = { x: nx, y: ny };
  if (!state.started) { state.started = true; state.lastTick = null; }
  return true;
}
function arrive() {
  state.player = { ...state.target };
  state.target = null;
  state.steps += 1;
  sfx.step();
  reveal(state.player.x, state.player.y);
  for (const f of state.flies) {
    if (!f.taken && f.x === state.player.x && f.y === state.player.y) {
      f.taken = true;
      sfx.fly();
    }
  }
  if (state.player.x === state.exit.x && state.player.y === state.exit.y) {
    winRun();
    return;
  }
  nextMove();
  updateHud();
}
function nextMove() {
  if (state.won || state.target) return;
  while (state.queue.length) {
    const next = state.queue.shift();
    const dx = next.x - state.player.x, dy = next.y - state.player.y;
    const d = DIRS.find((v) => v.dx === dx && v.dy === dy);
    if (d && tryStep(d.name)) return;
    if (!d) { state.queue = []; break; }   // stale queue; stop rather than teleport
  }
  for (let i = heldDirs.length - 1; i >= 0; i--) {
    if (tryStep(heldDirs[i])) return;
  }
}
function update(dtMs) {
  if (state.started && !state.won && !state.frozen) {
    state.elapsedMs += dtMs;
    hud.time.textContent = formatTime(state.elapsedMs);
  }
  if (state.frozen || state.won) return;
  if (!state.target) { nextMove(); if (!state.target) return; }
  const tx = state.target.x + 0.5, ty = state.target.y + 0.5;
  const dx = tx - state.render.x, dy = ty - state.render.y;
  const dist = Math.hypot(dx, dy);
  const step = SPEED * (dtMs / 1000);
  if (dist <= step) {
    state.render = { x: tx, y: ty };
    arrive();
  } else {
    state.render.x += (dx / dist) * step;
    state.render.y += (dy / dist) * step;
  }
}
function winRun() {
  state.won = true;
  state.queue = [];
  sfx.win();
  const solSteps = state.solution.length - 1;
  const efficient = state.steps <= Math.ceil(solSteps * 1.45);
  const allFlies = fliesTaken() === state.flies.length;
  const stars = 1 + (efficient ? 1 : 0) + (allFlies ? 1 : 0);
  el('winStars').textContent = '★★★'.slice(0, stars) + '☆☆☆'.slice(0, 3 - stars);
  el('winTime').textContent = formatTime(state.elapsedMs);
  el('winSteps').textContent = String(state.steps);
  el('winFlies').textContent = fliesTaken() + ' / ' + state.flies.length;
  el('winMap').textContent = mapPercent() + '%';
  el('winNote').textContent = allFlies
    ? 'Every firefly in the hedge rides home in your lantern jar.'
    : efficient
      ? 'A sure-footed walk — the hedge barely had time to notice you.'
      : 'The long way round, but the gate does not mind. It never does.';
  const best = readBest();
  if (!best || state.elapsedMs < best.ms) {
    try {
      window.localStorage.setItem(bestKey(), JSON.stringify({ ms: state.elapsedMs, steps: state.steps }));
    } catch (err) { /* private mode: best times simply do not persist */ }
  }
  updateBestLine();
  updateHud();
  showPanel('win');
}

/* ---------------- panels ---------------- */
function showPanel(which) {
  panelStart.classList.toggle('hidden', which !== 'start');
  panelWin.classList.toggle('hidden', which !== 'win');
  overlay.classList.toggle('gone', which === null);
}
function dismissStart() {
  if (!panelStart.classList.contains('hidden')) showPanel(null);
}

/* ---------------- drawing: the hedge ---------------- */
function geometry() {
  const pad = 30;
  const cell = Math.min((canvas.width - pad * 2) / state.cols, (canvas.height - pad * 2) / state.rows);
  return {
    cell,
    ox: (canvas.width - cell * state.cols) / 2,
    oy: (canvas.height - cell * state.rows) / 2,
  };
}
function drawHedge(now) {
  const g = geometry();
  const { cell, ox, oy } = g;
  const px = (x) => ox + x * cell;
  const py = (y) => oy + y * cell;

  // Night ground beyond the hedge, with a soft clearing under the maze.
  const bg = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, 80, canvas.width / 2, canvas.height / 2, 620);
  bg.addColorStop(0, '#14324a');
  bg.addColorStop(1, '#0a1c2c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  roundRect(ox - 12, oy - 8, cell * state.cols + 24, cell * state.rows + 24, 18);
  ctx.fill();

  // Floors: warm stone where the lantern has been, cold slate where it has not.
  for (let y = 0; y < state.rows; y++) {
    for (let x = 0; x < state.cols; x++) {
      const lit = state.visited.has(key(x, y));
      const checker = (x + y) % 2 === 0;
      ctx.fillStyle = lit ? (checker ? '#7d6240' : '#735838') : (checker ? '#1a3049' : '#172b42');
      ctx.fillRect(px(x), py(y), cell + 0.5, cell + 0.5);
      if (lit) {
        ctx.fillStyle = 'rgba(255,220,150,0.16)';
        ctx.beginPath();
        ctx.arc(px(x) + cell / 2, py(y) + cell / 2, Math.max(2, cell * 0.07), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Mouse path preview: a dotted thread of lantern-light.
  if (state.hoverPath.length > 1 && !state.won) {
    ctx.fillStyle = 'rgba(255, 214, 120, 0.85)';
    for (const p of state.hoverPath.slice(1)) {
      ctx.beginPath();
      ctx.arc(px(p.x) + cell / 2, py(p.y) + cell / 2, Math.max(2.4, cell * 0.1), 0, Math.PI * 2);
      ctx.fill();
    }
    const end = state.hoverPath[state.hoverPath.length - 1];
    ctx.strokeStyle = 'rgba(255, 214, 120, 0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px(end.x) + cell / 2, py(end.y) + cell / 2, cell * 0.34, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Hedge walls: thick rounded strokes, leafy where lit, shadowy where not.
  // (Gate, entrance and fireflies are drawn after the walls, below, so the
  // WAY OUT label is never clipped by a hedge stroke at the maze edge.)
  ctx.lineCap = 'round';
  const wallW = Math.max(7, cell * 0.34);
  const segments = [];
  for (let y = 0; y < state.rows; y++) {
    for (let x = 0; x < state.cols; x++) {
      const c = cellAt(x, y);
      if (c.n) segments.push({ x1: x, y1: y, x2: x + 1, y2: y, lit: state.visited.has(key(x, y)) || state.visited.has(key(x, y - 1)) });
      if (c.w) segments.push({ x1: x, y1: y, x2: x, y2: y + 1, lit: state.visited.has(key(x, y)) || state.visited.has(key(x - 1, y)) });
      if (x === state.cols - 1 && c.e) segments.push({ x1: x + 1, y1: y, x2: x + 1, y2: y + 1, lit: state.visited.has(key(x, y)) });
      if (y === state.rows - 1 && c.s) segments.push({ x1: x, y1: y + 1, x2: x + 1, y2: y + 1, lit: state.visited.has(key(x, y)) });
    }
  }
  for (const pass of [0, 1]) {
    for (const s of segments) {
      if (pass === 0) {
        ctx.strokeStyle = s.lit ? '#1e4a34' : '#122e33';
        ctx.lineWidth = wallW + 3;
      } else {
        ctx.strokeStyle = s.lit ? '#2f7350' : '#1d4148';
        ctx.lineWidth = wallW;
      }
      ctx.beginPath();
      ctx.moveTo(px(s.x1), py(s.y1));
      ctx.lineTo(px(s.x2), py(s.y2));
      ctx.stroke();
    }
  }
  // Leaves: deterministic speckles so the hedge looks grown, not ruled.
  for (const s of segments) {
    for (let i = 0; i < 3; i++) {
      const t = 0.18 + 0.64 * hash2(s.x1 * 3 + i, s.y1 * 5 + s.y2, i);
      const jitter = (hash2(s.x2, s.y2 * 7 + i, i + 9) - 0.5) * wallW * 0.55;
      const lx = px(s.x1 + (s.x2 - s.x1) * t) + (s.y1 !== s.y2 ? jitter : 0);
      const ly = py(s.y1 + (s.y2 - s.y1) * t) + (s.x1 !== s.x2 ? jitter : 0);
      ctx.fillStyle = s.lit ? 'rgba(126, 199, 145, 0.55)' : 'rgba(84, 128, 128, 0.4)';
      ctx.beginPath();
      ctx.arc(lx, ly, 1.8 + hash2(s.x1, s.y1, i + 20) * 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawEntrance(px, py, cell);
  drawFlies(px, py, cell, now);
  drawGate(px, py, cell, now);
  drawKeeper(px, py, cell, now);

  // Lantern warmth pooling around the keeper, and a gentle vignette.
  const kx = px(state.render.x), ky = py(state.render.y);
  const glow = ctx.createRadialGradient(kx, ky, cell * 0.3, kx, ky, cell * 3.4);
  glow.addColorStop(0, 'rgba(255, 196, 92, 0.30)');
  glow.addColorStop(0.55, 'rgba(255, 176, 72, 0.12)');
  glow.addColorStop(1, 'rgba(255, 176, 72, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const vig = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, 340, canvas.width / 2, canvas.height / 2, 660);
  vig.addColorStop(0, 'rgba(4, 10, 16, 0)');
  vig.addColorStop(1, 'rgba(4, 10, 16, 0.42)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function drawGate(px, py, cell, now) {
  const cx = px(state.exit.x) + cell / 2;
  const cy = py(state.exit.y) + cell / 2;
  const pulse = 0.5 + 0.5 * Math.sin(now / 520);
  const halo = ctx.createRadialGradient(cx, cy, 2, cx, cy, cell * (1.5 + pulse * 0.25));
  halo.addColorStop(0, 'rgba(255, 214, 110, 0.75)');
  halo.addColorStop(1, 'rgba(255, 214, 110, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(cx - cell * 2, cy - cell * 2, cell * 4, cell * 4);

  // Stone arch with a door of light.
  const w = cell * 0.62, h = cell * 0.78;
  ctx.fillStyle = '#8d8578';
  roundRect(cx - w / 2, cy - h / 2, w, h, w / 2);
  ctx.fill();
  const door = ctx.createLinearGradient(cx, cy - h / 2, cx, cy + h / 2);
  door.addColorStop(0, '#fff3cf');
  door.addColorStop(1, '#f5b942');
  ctx.fillStyle = door;
  roundRect(cx - w / 2 + 4, cy - h / 2 + 4, w - 8, h - 4, w / 2 - 4);
  ctx.fill();
  ctx.strokeStyle = 'rgba(120, 74, 10, 0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy - h / 2 + 6);
  ctx.lineTo(cx, cy + h / 2 - 2);
  ctx.stroke();
  // Pennant on top.
  ctx.strokeStyle = '#5d4a22';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy - h / 2);
  ctx.lineTo(cx, cy - h / 2 - cell * 0.34);
  ctx.stroke();
  ctx.fillStyle = '#d98a1f';
  ctx.beginPath();
  ctx.moveTo(cx, cy - h / 2 - cell * 0.34);
  ctx.lineTo(cx + cell * 0.34, cy - h / 2 - cell * 0.24);
  ctx.lineTo(cx, cy - h / 2 - cell * 0.14);
  ctx.closePath();
  ctx.fill();

  // WAY OUT label, placed inside the hedge so it never clips.
  const label = 'WAY OUT';
  ctx.font = 'bold 13px Georgia, serif';
  const tw = ctx.measureText(label).width + 18;
  const above = state.exit.y >= 2;
  const ly = above ? py(state.exit.y) - 24 : py(state.exit.y) + cell + 6;
  const lx = Math.min(Math.max(cx - tw / 2, 8), canvas.width - tw - 8);
  ctx.fillStyle = 'rgba(58, 39, 3, 0.92)';
  roundRect(lx, ly, tw, 21, 10);
  ctx.fill();
  ctx.strokeStyle = '#ffcf5e';
  ctx.lineWidth = 1.4;
  roundRect(lx, ly, tw, 21, 10);
  ctx.stroke();
  ctx.fillStyle = '#ffe9b8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, lx + tw / 2, ly + 11);
}
function drawEntrance(px, py, cell) {
  if (state.player.x === state.start.x && state.player.y === state.start.y && state.steps === 0) return;
  const cx = px(state.start.x) + cell / 2;
  const cy = py(state.start.y) + cell / 2;
  ctx.fillStyle = 'rgba(230, 220, 196, 0.85)';
  ctx.font = 'bold ' + Math.max(10, cell * 0.3) + 'px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('IN', cx, cy);
}
function drawFlies(px, py, cell, now) {
  for (const f of state.flies) {
    if (f.taken) continue;
    const seen = state.visited.has(key(f.x, f.y));
    const cx = px(f.x) + cell / 2 + Math.sin(now / 640 + f.phase) * cell * 0.12;
    const cy = py(f.y) + cell / 2 + Math.cos(now / 520 + f.phase) * cell * 0.12;
    const twinkle = 0.65 + 0.35 * Math.sin(now / 300 + f.phase * 2);
    const r = cell * (seen ? 0.55 : 0.4);
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    glow.addColorStop(0, 'rgba(234, 255, 176,' + (0.85 * twinkle).toFixed(3) + ')');
    glow.addColorStop(1, 'rgba(190, 242, 100, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f4ffd6';
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(2, cell * 0.075), 0, Math.PI * 2);
    ctx.fill();
  }
}
function drawKeeper(px, py, cell, now) {
  const cx = px(state.render.x);
  const cy = py(state.render.y);
  const bob = state.target ? Math.sin(now / 90) * cell * 0.03 : 0;
  // A soft gold ring so the keeper reads instantly, even in a still screenshot.
  ctx.strokeStyle = 'rgba(255, 217, 140, 0.75)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, cell * 0.44, 0, Math.PI * 2);
  ctx.stroke();
  // Shadow
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + cell * 0.3, cell * 0.26, cell * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  // Cloak
  const cloak = ctx.createLinearGradient(cx, cy - cell * 0.4, cx, cy + cell * 0.34);
  cloak.addColorStop(0, '#c8554a');
  cloak.addColorStop(1, '#8c322c');
  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.moveTo(cx, cy - cell * 0.38 + bob);
  ctx.quadraticCurveTo(cx + cell * 0.34, cy - cell * 0.05 + bob, cx + cell * 0.27, cy + cell * 0.32);
  ctx.quadraticCurveTo(cx, cy + cell * 0.42, cx - cell * 0.27, cy + cell * 0.32);
  ctx.quadraticCurveTo(cx - cell * 0.34, cy - cell * 0.05 + bob, cx, cy - cell * 0.38 + bob);
  ctx.fill();
  // Hood and face
  ctx.fillStyle = '#7a2b26';
  ctx.beginPath();
  ctx.arc(cx, cy - cell * 0.22 + bob, cell * 0.21, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2c99a';
  ctx.beginPath();
  ctx.arc(cx + state.facing.dx * cell * 0.05, cy - cell * 0.2 + bob, cell * 0.145, 0, Math.PI * 2);
  ctx.fill();
  // Lantern, held toward the facing direction
  const lx = cx + state.facing.dx * cell * 0.34 + (state.facing.dy !== 0 ? cell * 0.2 : 0);
  const ly = cy + state.facing.dy * cell * 0.2 + cell * 0.08 + bob;
  const lamp = ctx.createRadialGradient(lx, ly, 0, lx, ly, cell * 0.62);
  lamp.addColorStop(0, 'rgba(255, 232, 170, 0.95)');
  lamp.addColorStop(1, 'rgba(255, 196, 92, 0)');
  ctx.fillStyle = lamp;
  ctx.beginPath();
  ctx.arc(lx, ly, cell * 0.62, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3a2703';
  roundRect(lx - 4.5, ly - 6, 9, 12, 2.5);
  ctx.fill();
  ctx.fillStyle = '#ffe9a8';
  roundRect(lx - 2.8, ly - 4, 5.6, 8, 1.8);
  ctx.fill();
}

/* ---------------- drawing: the parchment map ---------------- */
function drawMap() {
  const W = mapCanvas.width, H = mapCanvas.height;
  const pad = 10;
  const cell = Math.min((W - pad * 2) / state.cols, (H - pad * 2) / state.rows);
  const ox = (W - cell * state.cols) / 2;
  const oy = (H - cell * state.rows) / 2;
  const px = (x) => ox + x * cell;
  const py = (y) => oy + y * cell;

  mapCtx.fillStyle = '#e9d6a8';
  mapCtx.fillRect(0, 0, W, H);
  // Blank parchment where the keeper has not walked; bright inked paper where they have.
  for (let y = 0; y < state.rows; y++) {
    for (let x = 0; x < state.cols; x++) {
      mapCtx.fillStyle = state.visited.has(key(x, y)) ? '#fbf3da' : '#e2cd9c';
      mapCtx.fillRect(px(x), py(y), cell + 0.5, cell + 0.5);
    }
  }
  mapCtx.strokeStyle = 'rgba(93, 74, 34, 0.55)';
  mapCtx.lineWidth = 1.4;
  mapCtx.strokeRect(ox, oy, cell * state.cols, cell * state.rows);

  // Ink walls only around explored cells — the map literally fills as you go.
  mapCtx.strokeStyle = '#5d4a22';
  mapCtx.lineCap = 'round';
  mapCtx.lineWidth = Math.max(1.8, cell * 0.2);
  for (let y = 0; y < state.rows; y++) {
    for (let x = 0; x < state.cols; x++) {
      if (!state.visited.has(key(x, y))) continue;
      const c = cellAt(x, y);
      mapCtx.beginPath();
      if (c.n) { mapCtx.moveTo(px(x), py(y)); mapCtx.lineTo(px(x + 1), py(y)); }
      if (c.w) { mapCtx.moveTo(px(x), py(y)); mapCtx.lineTo(px(x), py(y + 1)); }
      if (c.e) { mapCtx.moveTo(px(x + 1), py(y)); mapCtx.lineTo(px(x + 1), py(y + 1)); }
      if (c.s) { mapCtx.moveTo(px(x), py(y + 1)); mapCtx.lineTo(px(x + 1), py(y + 1)); }
      mapCtx.stroke();
    }
  }
  // Fireflies the lantern has spotted but not yet gathered.
  mapCtx.fillStyle = '#7a9a1e';
  for (const f of state.flies) {
    if (f.taken || !state.visited.has(key(f.x, f.y))) continue;
    mapCtx.beginPath();
    mapCtx.arc(px(f.x) + cell / 2, py(f.y) + cell / 2, Math.max(1.8, cell * 0.14), 0, Math.PI * 2);
    mapCtx.fill();
  }
  // Entrance cross, gate star (once seen), keeper dot.
  mapCtx.strokeStyle = '#8a6f3a';
  mapCtx.lineWidth = 1.6;
  const sx = px(state.start.x) + cell / 2, sy = py(state.start.y) + cell / 2;
  mapCtx.beginPath();
  mapCtx.moveTo(sx - 3, sy - 3); mapCtx.lineTo(sx + 3, sy + 3);
  mapCtx.moveTo(sx + 3, sy - 3); mapCtx.lineTo(sx - 3, sy + 3);
  mapCtx.stroke();
  if (state.visited.has(key(state.exit.x, state.exit.y))) {
    const gx = px(state.exit.x) + cell / 2, gy = py(state.exit.y) + cell / 2;
    mapCtx.fillStyle = '#d98a1f';
    mapCtx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? cell * 0.42 : cell * 0.18;
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const vx = gx + Math.cos(a) * r, vy = gy + Math.sin(a) * r;
      if (i === 0) mapCtx.moveTo(vx, vy); else mapCtx.lineTo(vx, vy);
    }
    mapCtx.closePath();
    mapCtx.fill();
  }
  const kx = px(state.render.x), ky = py(state.render.y);
  mapCtx.fillStyle = '#ffffff';
  mapCtx.beginPath();
  mapCtx.arc(kx, ky, Math.max(4, cell * 0.3), 0, Math.PI * 2);
  mapCtx.fill();
  mapCtx.fillStyle = '#b5443c';
  mapCtx.beginPath();
  mapCtx.arc(kx, ky, Math.max(3, cell * 0.22), 0, Math.PI * 2);
  mapCtx.fill();
}

/* ---------------- input ---------------- */
window.addEventListener('keydown', (event) => {
  const dir = KEY_DIRS[event.code];
  if (dir) {
    event.preventDefault();
    ensureAudio();
    dismissStart();
    if (state.won || state.frozen) return;
    state.queue = [];
    state.hoverPath = [];
    if (!heldDirs.includes(dir)) heldDirs.push(dir);
    if (!event.repeat) {
      state.facing = { dx: DIRS.find((d) => d.name === dir).dx, dy: DIRS.find((d) => d.name === dir).dy };
      if (!state.target && !tryStep(dir)) { /* bumped; held key retries on release of others */ }
    }
    return;
  }
  if (event.code === 'KeyR') { ensureAudio(); restart(); }
  if (event.code === 'KeyN') { ensureAudio(); freshHedge(); }
});
window.addEventListener('keyup', (event) => {
  const dir = KEY_DIRS[event.code];
  if (!dir) return;
  const i = heldDirs.indexOf(dir);
  if (i >= 0) heldDirs.splice(i, 1);
});
function pointerCell(event) {
  const rect = canvas.getBoundingClientRect();
  const g = geometry();
  const cx = (event.clientX - rect.left) * (canvas.width / rect.width);
  const cy = (event.clientY - rect.top) * (canvas.height / rect.height);
  const x = Math.floor((cx - g.ox) / g.cell);
  const y = Math.floor((cy - g.oy) / g.cell);
  if (!inBounds(x, y)) return null;
  return { x, y };
}
canvas.addEventListener('pointermove', (event) => {
  if (state.won || state.frozen) return;
  const cell = pointerCell(event);
  state.hoverCell = cell;
  if (!cell || (cell.x === state.player.x && cell.y === state.player.y)) {
    state.hoverPath = [];
    return;
  }
  const from = state.target || state.player;
  state.hoverPath = bfsPath(from, cell) || [];
});
canvas.addEventListener('pointerleave', () => { state.hoverPath = []; state.hoverCell = null; });
canvas.addEventListener('pointerdown', (event) => {
  ensureAudio();
  dismissStart();
  if (state.won || state.frozen) return;
  const cell = pointerCell(event);
  if (!cell) return;
  const from = state.target || state.player;
  if (cell.x === from.x && cell.y === from.y) return;
  const path = bfsPath(from, cell);
  if (!path || path.length < 2) return;
  heldDirs.length = 0;
  state.queue = path.slice(1);
  state.hoverPath = path;
  if (!state.target) nextMove();
});

/* ---------------- buttons ---------------- */
function restart() {
  resetRun();
  showPanel(null);
}
function freshHedge() {
  newHedge(100000 + Math.floor(Math.random() * 900000), state.sizeKey);
  showPanel(null);
}
el('beginBtn').addEventListener('click', () => { ensureAudio(); showPanel(null); });
el('againBtn').addEventListener('click', () => { ensureAudio(); freshHedge(); });
el('retryBtn').addEventListener('click', () => { ensureAudio(); restart(); });
el('newBtn').addEventListener('click', () => { ensureAudio(); freshHedge(); });
el('restartBtn').addEventListener('click', () => { ensureAudio(); restart(); });
el('soundBtn').addEventListener('click', (event) => {
  state.soundOn = !state.soundOn;
  event.currentTarget.textContent = state.soundOn ? 'Sound on' : 'Sound off';
  event.currentTarget.setAttribute('aria-pressed', String(state.soundOn));
  if (state.soundOn) ensureAudio();
});
document.querySelectorAll('.difficulty button').forEach((b) => {
  b.addEventListener('click', () => {
    ensureAudio();
    newHedge(100000 + Math.floor(Math.random() * 900000), b.dataset.size);
    showPanel(null);
  });
});

/* ---------------- deterministic screenshot states (?shot=1..4) ----------------
   Same seed, same hedge; the keeper is placed part-way along the true way out
   with the map inked exactly where that walk would have lit it. The clock is
   frozen so renders are reproducible byte-for-byte in spirit. */
function applyShot(shot) {
  newHedge(20261212, 'hedge');
  state.frozen = true;
  const path = state.solution;
  const fractions = { 1: 0, 2: 0.42, 3: 0.86, 4: 1 };
  const times = { 1: 0, 2: 47000, 3: 99000, 4: 124000 };
  const idx = Math.floor((path.length - 1) * fractions[shot]);
  for (let i = 0; i <= idx; i++) {
    reveal(path[i].x, path[i].y);
    for (const f of state.flies) {
      if (f.x === path[i].x && f.y === path[i].y) f.taken = true;
    }
  }
  const here = path[idx];
  state.player = { x: here.x, y: here.y };
  state.render = { x: here.x + 0.5, y: here.y + 0.5 };
  const ahead = path[Math.min(idx + 1, path.length - 1)];
  state.facing = { dx: Math.sign(ahead.x - here.x) || 1, dy: Math.sign(ahead.y - here.y) };
  state.steps = idx;
  state.elapsedMs = times[shot];
  state.started = shot > 1;
  if (shot === 1) {
    showPanel('start');
  } else if (shot === 4) {
    state.won = true;
    const solSteps = path.length - 1;
    const efficient = state.steps <= Math.ceil(solSteps * 1.45);
    const allFlies = fliesTaken() === state.flies.length;
    const stars = 1 + (efficient ? 1 : 0) + (allFlies ? 1 : 0);
    el('winStars').textContent = '★★★'.slice(0, stars) + '☆☆☆'.slice(0, 3 - stars);
    el('winTime').textContent = formatTime(state.elapsedMs);
    el('winSteps').textContent = String(state.steps);
    el('winFlies').textContent = fliesTaken() + ' / ' + state.flies.length;
    el('winMap').textContent = mapPercent() + '%';
    el('winNote').textContent = allFlies
      ? 'Every firefly in the hedge rides home in your lantern jar.'
      : efficient
        ? 'A sure-footed walk — the hedge barely had time to notice you.'
        : 'The long way round, but the gate does not mind. It never does.';
    showPanel('win');
  } else {
    showPanel(null);
  }
  updateHud();
}

/* ---------------- boot + main loop ---------------- */
const params = new URLSearchParams(window.location.search);
const shotParam = Number(params.get('shot'));
if (shotParam >= 1 && shotParam <= 4) {
  applyShot(shotParam);
} else {
  const seedParam = Number(params.get('seed'));
  const sizeParam = params.get('size');
  newHedge(
    Number.isFinite(seedParam) && seedParam > 0 ? Math.floor(seedParam) : 100000 + Math.floor(Math.random() * 900000),
    SIZES[sizeParam] ? sizeParam : 'hedge',
  );
  showPanel('start');
}

let lastFrame = null;
function frame(now) {
  const dt = lastFrame === null ? 16 : Math.min(100, now - lastFrame);
  lastFrame = now;
  update(dt);
  drawHedge(state.frozen ? 1200 : now);
  drawMap();
  window.requestAnimationFrame(frame);
}
window.requestAnimationFrame(frame);
