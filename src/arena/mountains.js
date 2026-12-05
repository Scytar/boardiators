// Holy Mountains map art. Static parts are painted once into an offscreen
// canvas (paintMountains); the drifting clouds over the pits are drawn every
// frame in front of the fighters (drawMountainMist).
//
// What's solid and what isn't comes from MAPS['holy-mountains'] (maps.js):
//   ground     the dark cliffs ("black" lines in the sketch)
//   platforms  the ledges on top of the pale rocks ("black over blue")
// The pale rocks themselves ("blue" lines) are only scenery, defined here.

import { MAPS } from './maps.js';
import { backdrop, drawCover } from './backdrops.js';

const M = MAPS['holy-mountains'];
const W = M.width;
const H = M.height;
const INK = '#1d1820';

// Scenery rocks behind the play area (no collision). Points clockwise.
const ROCKS = [
  [[210, 346], [295, 192], [549, 180], [593, 391], [593, 760], [210, 760]],
  [[684, 384], [730, 247], [950, 213], [918, 760], [684, 760]],
  [[981, 370], [1280, 395], [1280, 600], [1054, 607], [1104, 437]],
];

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const poly = (g, pts) => {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
};

/** A solid column: its top polyline, closed along the bottom. */
const columnPts = (line) => [...line, [line[line.length - 1][0], H + 50], [line[0][0], H + 50]];

export function paintMountains(scale = 2) {
  const c = document.createElement('canvas');
  c.width = W * scale;
  c.height = H * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  const rand = rng(777);

  // ---- Sky: holy dawn ----
  const bg = backdrop('holy-mountains');
  if (bg) { // the painted peaks: its cliffs sit where the ground is, so only the ledges are drawn on top
    drawCover(g, bg, W, H);
    for (const line of M.platforms) snowLedge(g, line);
    return c;
  }
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#2c3a6b');
  sky.addColorStop(0.35, '#7d6aa0');
  sky.addColorStop(0.62, '#f2b680');
  sky.addColorStop(1, '#ffe3b0');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // Sun and its rays, behind the middle peak
  const sx = 640;
  const sy = 300;
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 14; i++) {
    const a = -Math.PI + (i / 13) * Math.PI;
    g.fillStyle = 'rgba(255,230,170,0.05)';
    g.beginPath();
    g.moveTo(sx, sy);
    g.lineTo(sx + Math.cos(a - 0.05) * 900, sy + Math.sin(a - 0.05) * 900);
    g.lineTo(sx + Math.cos(a + 0.05) * 900, sy + Math.sin(a + 0.05) * 900);
    g.fill();
  }
  const sun = g.createRadialGradient(sx, sy, 10, sx, sy, 240);
  sun.addColorStop(0, 'rgba(255,250,220,0.95)');
  sun.addColorStop(0.15, 'rgba(255,230,160,0.6)');
  sun.addColorStop(1, 'rgba(255,200,120,0)');
  g.fillStyle = sun;
  g.fillRect(sx - 240, sy - 240, 480, 480);
  g.restore();

  // ---- Far peaks (two hazy layers, snow caps on the far one) ----
  farRange(g, rand, 300, 120, '#8b84ad', 0.9, true);
  // a small temple on a far summit
  temple(g, 1010, 268, 0.8, 'rgba(250,240,225,0.75)');
  temple(g, 205, 300, 0.55, 'rgba(250,240,225,0.6)');
  farRange(g, rand, 400, 90, '#a2879b', 1, false);

  // ---- Cloud bank behind everything near the bottom ----
  for (let i = 0; i < 40; i++) {
    const x = rand() * W;
    const y = 520 + rand() * 150;
    const r = 30 + rand() * 50;
    g.fillStyle = `rgba(255,240,230,${0.15 + rand() * 0.2})`;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  // ---- Scenery rocks (pale, no collision) ----
  for (const pts of ROCKS) paleRock(g, rand, pts);
  // Ledges on top of them (the platforms)
  for (const line of M.platforms) ledge(g, rand, line);

  // ---- Mist rising from the pits (behind the cliffs) ----
  const mist = g.createLinearGradient(0, 560, 0, H);
  mist.addColorStop(0, 'rgba(255,245,235,0)');
  mist.addColorStop(1, 'rgba(255,245,235,0.85)');
  g.fillStyle = mist;
  g.fillRect(0, 560, W, H - 560);

  // ---- Solid cliffs ----
  for (const line of M.ground) cliff(g, rand, line);
  return c;
}

function farRange(g, rand, base, amp, color, alpha, snow) {
  const pts = [[0, H]];
  let x = 0;
  while (x <= W) {
    pts.push([x, base - rand() * amp]);
    x += 60 + rand() * 90;
  }
  pts.push([W, base - rand() * amp], [W, H]);
  g.globalAlpha = alpha;
  g.fillStyle = color;
  poly(g, pts);
  g.fill();
  if (snow) {
    g.fillStyle = 'rgba(255,250,245,0.75)';
    for (let i = 2; i < pts.length - 2; i++) {
      const [px, py] = pts[i];
      if (py > pts[i - 1][1] || py > pts[i + 1][1]) continue; // only on local summits
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px - 18, py + 16);
      g.lineTo(px - 6, py + 12);
      g.lineTo(px + 4, py + 18);
      g.lineTo(px + 16, py + 14);
      g.closePath();
      g.fill();
    }
  }
  g.globalAlpha = 1;
}

function temple(g, x, y, s, color) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.fillStyle = color;
  g.beginPath(); // pediment
  g.moveTo(-46, -50);
  g.lineTo(0, -72);
  g.lineTo(46, -50);
  g.closePath();
  g.fill();
  g.fillRect(-48, -50, 96, 7); // entablature
  for (let i = 0; i < 6; i++) g.fillRect(-42 + i * 16, -43, 7, 40); // columns
  g.fillRect(-52, -3, 104, 6); // steps
  g.restore();
}

function paleRock(g, rand, pts) {
  const ys = pts.map((p) => p[1]);
  const top = Math.min(...ys);
  const grad = g.createLinearGradient(0, top, 0, H);
  grad.addColorStop(0, '#b9c3d6');
  grad.addColorStop(0.5, '#93a0ba');
  grad.addColorStop(1, '#c7cfdc');
  g.fillStyle = grad;
  poly(g, pts);
  g.fill();
  g.save();
  poly(g, pts);
  g.clip();
  // strata and cracks
  g.strokeStyle = 'rgba(70,82,110,0.25)';
  g.lineWidth = 2;
  for (let y = top + 30; y < H; y += 26 + rand() * 20) {
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= W; x += 80) g.lineTo(x, y + (rand() - 0.5) * 10);
    g.stroke();
  }
  // light from the sun side
  g.fillStyle = 'rgba(255,235,200,0.18)';
  g.fillRect(0, 0, W, H);
  g.restore();
  // outline (the sketch's blue lines, soft)
  g.strokeStyle = '#4f6a95';
  g.lineWidth = 3;
  g.lineJoin = 'round';
  poly(g, pts);
  g.stroke();
}

function ledge(g, rand, line) {
  // stone lip
  g.strokeStyle = '#e9e1d2';
  g.lineWidth = 10;
  g.lineCap = 'round';
  g.beginPath();
  line.forEach(([x, y], i) => (i ? g.lineTo(x, y + 4) : g.moveTo(x, y + 4)));
  g.stroke();
  // grass on top
  g.strokeStyle = '#5f9a46';
  g.lineWidth = 4;
  g.beginPath();
  line.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
  tufts(g, rand, line, '#7dbb5c');
  // dark top line (the sketch's black over blue)
  g.strokeStyle = INK;
  g.lineWidth = 2;
  g.beginPath();
  line.forEach(([x, y], i) => (i ? g.lineTo(x, y + 9) : g.moveTo(x, y + 9)));
  g.stroke();
}

function tufts(g, rand, line, color) {
  g.fillStyle = color;
  const [x0, x1] = [line[0][0], line[line.length - 1][0]];
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i];
    const [bx, by] = line[i + 1];
    if (Math.abs((by - ay) / (bx - ax || 1e-6)) > 1) continue; // no grass on steep faces
    for (let x = Math.max(ax, x0 + 4); x < Math.min(bx, x1 - 4); x += 9 + rand() * 10) {
      const y = ay + ((by - ay) * (x - ax)) / (bx - ax);
      const h = 3 + rand() * 5;
      g.beginPath();
      g.moveTo(x - 3, y);
      g.lineTo(x, y - h);
      g.lineTo(x + 3, y);
      g.fill();
    }
  }
}

function cliff(g, rand, line) {
  const pts = columnPts(line);
  const top = Math.min(...line.map((p) => p[1]));
  const grad = g.createLinearGradient(0, top, 0, H);
  grad.addColorStop(0, '#5b5162');
  grad.addColorStop(0.6, '#3f3746');
  grad.addColorStop(1, '#6e6676');
  g.fillStyle = grad;
  poly(g, pts);
  g.fill();
  g.save();
  poly(g, pts);
  g.clip();
  // rock blocks: offset strata with vertical cracks
  g.strokeStyle = 'rgba(20,16,24,0.35)';
  g.lineWidth = 2;
  for (let y = top + 24; y < H; y += 30) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y + 4);
    g.stroke();
    for (let x = rand() * 60; x < W; x += 50 + rand() * 60) {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + 4, y + 30);
      g.stroke();
    }
  }
  // warm rim light along the top
  g.strokeStyle = 'rgba(255,210,150,0.35)';
  g.lineWidth = 14;
  g.beginPath();
  line.forEach(([x, y], i) => (i ? g.lineTo(x, y + 6) : g.moveTo(x, y + 6)));
  g.stroke();
  g.restore();
  // grass on the walkable parts
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i];
    const [bx, by] = line[i + 1];
    if (Math.abs((by - ay) / (bx - ax || 1e-6)) > 1) continue;
    g.strokeStyle = '#4f8a3c';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(ax, ay + 2);
    g.lineTo(bx, by + 2);
    g.stroke();
  }
  tufts(g, rand, line, '#6fae50');
  // outline (the sketch's black lines)
  g.strokeStyle = INK;
  g.lineWidth = 3;
  g.lineJoin = 'round';
  g.beginPath();
  line.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
}

// --------------------------------------------------- Animated clouds ---

const PUFFS = (() => {
  const rand = rng(4242);
  return Array.from({ length: 26 }, () => ({ x: rand() * (W + 300) - 150, y: 668 + rand() * 60, r: 28 + rand() * 40, speed: 6 + rand() * 14, a: 0.35 + rand() * 0.35 }));
})();

/** Clouds drifting over the bottom of the map (in front of the fighters, so a fall disappears into them). */
export function drawMountainMist(g, time) {
  const t = time / 1000;
  for (const p of PUFFS) {
    const x = ((p.x + t * p.speed) % (W + 300)) - 150;
    g.fillStyle = `rgba(255,248,240,${p.a})`;
    g.beginPath();
    g.arc(x, p.y, p.r, 0, Math.PI * 2);
    g.arc(x + p.r * 0.8, p.y + 6, p.r * 0.7, 0, Math.PI * 2);
    g.arc(x - p.r * 0.8, p.y + 8, p.r * 0.6, 0, Math.PI * 2);
    g.fill();
  }
}

/** A ledge over the painted peaks: dark rock with a snowy top, to match the painting. */
function snowLedge(g, line) {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [w, dy, col] of [[12, 6, 'rgba(46,38,56,0.9)'], [6, 1, '#eef2fb'], [2, -1, '#ffffff']]) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    line.forEach(([x, y], i) => (i ? g.lineTo(x, y + dy) : g.moveTo(x, y + dy)));
    g.stroke();
  }
}
