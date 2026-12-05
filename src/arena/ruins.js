// The Ruined Colosseum art (MAPS['ruined-colosseum'], 2560×720): the Colosseum
// after the crowds are gone. Everything that doesn't move is painted once into
// an offscreen canvas (render.js draws that every frame), plus a few animated
// extras: torch light, sun shafts through the holes and drifting dust.
//
// Layers, back to front: sky and far hills → the empty stands (with chunks
// missing) → sand floor, rubble mounds, broken ledges → the arcade (three
// arches on four piers, cracked, with arches collapsed) → dust (animated).
//
// The scenery is deterministic (seeded) so every screen paints the same ruin.

import { MAPS } from './maps.js';
import { backdrop, drawCover } from './backdrops.js';

const M = MAPS['ruined-colosseum'];
const W = M.width;
const H = M.height;
const L = M.left;
const R = M.right;
const F = M.ground[0][0][1]; // floor y
const SPRING = 250; // where the arches start to curve
// The three openings of the arcade (x0, x1, y of the top) and the piers between them.
const OPENINGS = [
  { x0: L, x1: 800, top: 112 },
  { x0: 880, x1: 1680, top: 92 },
  { x0: 1760, x1: R, top: 112 },
];

const INK = '#2a1f17';
const STONE = '#cdb592';
const STONE_HI = '#e6d4b2';
const STONE_SH = '#9c8461';
const STONE_DK = '#7d6748';
const MOSS = 'rgba(78,92,48,0.45)';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function layer(scale) {
  const c = document.createElement('canvas');
  c.width = W * scale;
  c.height = H * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  return [c, g];
}

/** Subdivides a closed polygon's edges and shakes the new points: a fractured outline. */
function rough(pts, rand, amp = 6, seg = 14) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / seg));
    out.push([x0, y0]);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      out.push([x0 + (x1 - x0) * t + (rand() - 0.5) * 2 * amp, y0 + (y1 - y0) * t + (rand() - 0.5) * 2 * amp]);
    }
  }
  return out;
}

function polyPath(g, pts) {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
}

/** Erases a fractured polygon from the current layer. */
function cut(g, pts, rand, amp = 8) {
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  polyPath(g, rough(pts, rand, amp));
  g.fill();
  g.restore();
}

/** A crack: a random walk that forks now and then. */
function crack(g, rand, x, y, len, ang, depth = 0) {
  g.beginPath();
  g.moveTo(x, y);
  const pts = [[x, y]];
  for (let d = 0; d < len; d += 6 + rand() * 8) {
    ang += (rand() - 0.5) * 0.9;
    x += Math.cos(ang) * (6 + rand() * 8);
    y += Math.sin(ang) * (6 + rand() * 8);
    pts.push([x, y]);
    g.lineTo(x, y);
  }
  g.lineWidth = depth ? 1 : 1.8;
  g.strokeStyle = 'rgba(32,22,14,0.75)';
  g.stroke();
  g.beginPath();
  pts.forEach(([px, py], i) => (i ? g.lineTo(px + 1.2, py + 1) : g.moveTo(px + 1.2, py + 1)));
  g.lineWidth = 0.8;
  g.strokeStyle = 'rgba(255,240,210,0.3)';
  g.stroke();
  if (depth < 2) {
    for (let i = 2; i < pts.length - 1; i++) {
      if (rand() < 0.22) crack(g, rand, pts[i][0], pts[i][1], len * 0.45, ang + (rand() < 0.5 ? -1 : 1) * (0.6 + rand() * 0.6), depth + 1);
    }
  }
}

/** Angular broken stones heaped inside a region (used for rubble piles). */
function rocks(g, rand, n, xa, xb, ya, yb, size = 16) {
  const tones = [STONE, STONE_SH, STONE_DK, '#b59d78', '#8f7a5a', '#6f5c42'];
  for (let i = 0; i < n; i++) {
    const x = xa + rand() * (xb - xa);
    const y = ya + rand() * (yb - ya);
    const r = size * (0.35 + rand() * 0.75);
    const k = 5 + Math.floor(rand() * 3);
    g.beginPath();
    for (let j = 0; j < k; j++) {
      const a = (j / k) * Math.PI * 2 + rand() * 0.5;
      const rr = r * (0.6 + rand() * 0.5);
      g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.7);
    }
    g.closePath();
    g.fillStyle = tones[Math.floor(rand() * tones.length)];
    g.fill();
    g.lineWidth = 1.6;
    g.strokeStyle = INK;
    g.stroke();
    g.fillStyle = 'rgba(255,245,220,0.22)'; // lit top edge
    g.fillRect(x - r * 0.4, y - r * 0.6, r * 0.7, 1.5);
  }
}

/** Paints the map at `scale`× resolution; returns the canvas. */
export function paintRuins(scale = 2) {
  const c = document.createElement('canvas');
  c.width = W * scale;
  c.height = H * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  const rand = rng(476);

  const bg = backdrop('ruined-colosseum');
  if (bg) { // the painted ruin; only the rubble mounds you walk over and the ledges go on top
    drawCover(g, bg, W, H);
    drawMounds(g, rand);
    for (const line of M.platforms) drawLedge(g, rand, line);
    return c;
  }

  paintSky(g, rand);

  // ---- The empty stands, with pieces of the outer wall gone ----
  {
    const [bc, bg] = layer(scale);
    drawStands(bg, rand);
    // the skyline is broken: a jagged edge instead of a straight top
    const sky = [[0, 0]];
    for (let x = 0; x <= W; x += 40) sky.push([x, 196 + Math.sin(x * 0.011) * 10 + rand() * 34 + (x > 1200 && x < 1700 ? 40 : 0)]);
    sky.push([W, 0]);
    cut(bg, sky, rand, 3);
    for (const [x, y, rx, ry] of [[430, 270, 120, 60], [1290, 300, 190, 90], [1930, 235, 90, 50], [2280, 330, 80, 55], [790, 400, 60, 45]]) {
      cut(bg, blobPts(x, y, rx, ry, 12, rand), rand, 5);
    }
    g.drawImage(bc, 0, 0, W, H);
    g.fillStyle = 'rgba(214,150,110,0.18)'; // evening haze over the far wall
    g.fillRect(L, 190, R - L, F - 190);
  }

  // ---- Sand floor ----
  {
    const sand = g.createLinearGradient(0, F, 0, H);
    sand.addColorStop(0, '#d2b378');
    sand.addColorStop(1, '#a98650');
    g.fillStyle = sand;
    g.fillRect(L, F, R - L, H - F);
    g.fillStyle = 'rgba(120,84,40,0.35)';
    for (let i = 0; i < 520; i++) g.fillRect(L + rand() * (R - L), F + 4 + rand() * (H - F - 4), 2, 1);
    g.fillStyle = 'rgba(255,240,200,0.4)';
    g.fillRect(L, F, R - L, 2);
    // cracks in the floor's edge stone, a few pits, scattered pebbles and weeds
    for (let i = 0; i < 26; i++) crack(g, rand, L + rand() * (R - L), F + 1, 14 + rand() * 20, Math.PI / 2 + (rand() - 0.5));
    for (let i = 0; i < 18; i++) {
      const x = L + 40 + rand() * (R - L - 80);
      g.fillStyle = 'rgba(70,48,28,0.35)';
      g.beginPath();
      g.ellipse(x, F + 14 + rand() * 20, 10 + rand() * 18, 3 + rand() * 3, 0, 0, Math.PI * 2);
      g.fill();
    }
  }

  // ---- Rubble mounds (the ground polyline, filled down to the floor) ----
  drawMounds(g, rand);
  // chunks of wall and a fallen column lying behind the action
  drawFallenColumn(g, rand, 1215, F - 4, 250, -0.02);
  drawFallenColumn(g, rand, 395, F - 4, 140, 0.03);
  for (const [x0, x1] of [[90, 250], [820, 900], [1660, 1780], [2330, 2470]]) {
    rocks(g, rand, Math.round((x1 - x0) / 9), x0, x1, F - 26, F - 2, 20);
  }

  // ---- Ledges ----
  for (const line of M.platforms) drawLedge(g, rand, line);

  // ---- The arcade: three arches on four piers, cracked, partly collapsed ----
  {
    const [ac, ag] = layer(scale);
    drawArcade(ag, rand);
    // a dark outline all round, including the broken edges (a silhouette drawn shifted in 8 directions)
    const [sc, sg] = layer(scale);
    sg.setTransform(1, 0, 0, 1, 0, 0);
    sg.drawImage(ac, 0, 0);
    sg.globalCompositeOperation = 'source-in';
    sg.fillStyle = INK;
    sg.fillRect(0, 0, sc.width, sc.height);
    for (const [dx, dy] of [[-2.6, 0], [2.6, 0], [0, -2.6], [0, 2.6], [-1.9, -1.9], [1.9, 1.9], [-1.9, 1.9], [1.9, -1.9]]) g.drawImage(sc, dx, dy, W, H);
    g.drawImage(ac, 0, 0, W, H);
  }

  // ---- Weeds, sprouting on ledges and the floor ----
  for (let i = 0; i < 90; i++) {
    const x = L + 10 + rand() * (R - L - 20);
    tuft(g, rand, x, groundY(x));
  }
  for (const line of M.platforms) {
    const [xa, ya] = line[0];
    const [xb, yb] = line[line.length - 1];
    for (let i = 0; i < 9; i++) {
      const t = rand();
      tuft(g, rand, xa + (xb - xa) * t, ya + (yb - ya) * t);
    }
  }

  // ---- A last tint: the whole place is dusty and cold ----
  g.fillStyle = 'rgba(40,30,60,0.12)';
  g.fillRect(0, 0, W, H);
  return c;
}

function blobPts(cx, cy, rx, ry, n, rand) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = 0.7 + rand() * 0.45;
    out.push([cx + Math.cos(a) * rx * r, cy + Math.sin(a) * ry * r]);
  }
  return out;
}

const groundY = (x) => {
  const line = M.ground[0];
  for (let i = 1; i < line.length; i++) {
    if (x <= line[i][0]) {
      const [x0, y0] = line[i - 1];
      const [x1, y1] = line[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
    }
  }
  return F;
};

function tuft(g, rand, x, y) {
  const n = 3 + Math.floor(rand() * 4);
  g.lineWidth = 1.3;
  for (let i = 0; i < n; i++) {
    const lean = (rand() - 0.5) * 9;
    g.strokeStyle = rand() < 0.6 ? '#6b7a3a' : '#9a8450';
    g.beginPath();
    g.moveTo(x + (i - n / 2) * 1.6, y + 1);
    g.quadraticCurveTo(x + lean * 0.4, y - 5 - rand() * 3, x + lean, y - 7 - rand() * 7);
    g.stroke();
  }
}

function paintSky(g, rand) {
  const sky = g.createLinearGradient(0, 0, 0, 460);
  sky.addColorStop(0, '#2a2142');
  sky.addColorStop(0.5, '#7b4660');
  sky.addColorStop(1, '#e0996a');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  const sun = g.createRadialGradient(1850, 330, 10, 1850, 330, 420);
  sun.addColorStop(0, 'rgba(255,214,150,0.85)');
  sun.addColorStop(0.3, 'rgba(255,170,110,0.35)');
  sun.addColorStop(1, 'rgba(255,140,90,0)');
  g.fillStyle = sun;
  g.fillRect(0, 0, W, H);
  // streaks of cloud
  for (let i = 0; i < 26; i++) {
    g.fillStyle = `rgba(${200 + rand() * 40},${120 + rand() * 40},${110 + rand() * 30},${0.12 + rand() * 0.14})`;
    g.beginPath();
    g.ellipse(rand() * W, 40 + rand() * 260, 90 + rand() * 220, 3 + rand() * 9, 0, 0, Math.PI * 2);
    g.fill();
  }
  // far hills
  g.fillStyle = '#3d2c44';
  g.beginPath();
  g.moveTo(0, 520);
  let y = 420;
  for (let x = 0; x <= W; x += 30) {
    y += (rand() - 0.5) * 22;
    y = Math.min(470, Math.max(360, y));
    g.lineTo(x, y);
  }
  g.lineTo(W, 520);
  g.fill();
}

/** The far wall: tiers of arches, rows of empty seats, the podium. Falling apart. */
function drawStands(g, rand) {
  const top = 205;
  const tiers = [
    { y: top, h: 60, arch: 26 },
    { y: top + 60, h: 70, arch: 30 },
    { y: top + 130, h: 80, arch: 34 },
  ];
  tiers.forEach((t, ti) => {
    g.fillStyle = '#b59470';
    g.fillRect(L, t.y, R - L, t.h);
    const span = t.arch + 14;
    for (let x = L + 8; x < R; x += span) {
      const blocked = rand() < 0.22; // an arch filled with fallen stone
      g.fillStyle = blocked ? '#7d6748' : '#4a3329';
      g.beginPath();
      g.moveTo(x, t.y + t.h - 6);
      g.lineTo(x, t.y + 10 + t.arch / 2);
      g.arc(x + t.arch / 2, t.y + 10 + t.arch / 2, t.arch / 2, Math.PI, 0);
      g.lineTo(x + t.arch, t.y + t.h - 6);
      g.closePath();
      g.fill();
      if (blocked) rocks(g, rand, 3, x + 2, x + t.arch - 2, t.y + t.h - 22, t.y + t.h - 6, 9);
    }
    g.fillStyle = '#8a6e50';
    g.fillRect(L, t.y + t.h - 6, R - L, 6);
    // stains and cracks
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(50,38,30,${0.08 + rand() * 0.12})`;
      g.fillRect(L + rand() * (R - L), t.y + rand() * t.h, 6 + rand() * 30, 3 + rand() * 10);
    }
    for (let i = 0; i < 14; i++) crack(g, rand, L + rand() * (R - L), t.y + rand() * 20, 30 + rand() * 30, Math.PI / 2 + (rand() - 0.5));
    g.fillStyle = `rgba(214,150,110,${0.5 - ti * 0.12})`;
    g.fillRect(L, t.y, R - L, t.h);
  });
  // seating: empty benches, blocks missing
  const seatTop = top + 210;
  const seatBottom = F - 70;
  const rows = 9;
  const rowH = (seatBottom - seatTop) / rows;
  for (let r = 0; r < rows; r++) {
    const y = seatTop + r * rowH;
    g.fillStyle = r % 2 ? '#8e735a' : '#826849';
    g.fillRect(L, y, R - L, rowH);
    g.fillStyle = 'rgba(40,28,20,0.4)';
    g.fillRect(L, y + rowH - 2, R - L, 2);
    for (let x = L + (r % 3) * 12; x < R; x += 36 + rand() * 24) {
      g.fillStyle = 'rgba(40,28,20,0.3)'; // joints between the stone benches
      g.fillRect(x, y, 2, rowH);
    }
    for (let i = 0; i < 6; i++) {
      g.fillStyle = '#41302a'; // a missing block
      g.fillRect(L + rand() * (R - L), y + 2, 14 + rand() * 40, rowH - 4);
    }
  }
  // the podium wall with tattered banners
  g.fillStyle = '#9a5540';
  g.fillRect(L, seatBottom, R - L, F - seatBottom);
  g.fillStyle = '#6f3526';
  g.fillRect(L, seatBottom, R - L, 6);
  g.fillRect(L, F - 8, R - L, 8);
  for (let x = L + 70; x < R - 60; x += 160 + rand() * 80) {
    if (rand() < 0.3) continue; // a banner that's gone
    const len = 26 + rand() * 20;
    g.fillStyle = '#6e2024';
    g.beginPath();
    g.moveTo(x, seatBottom + 6);
    g.lineTo(x + 34, seatBottom + 6);
    for (let k = 34; k >= 0; k -= 6) g.lineTo(x + k, seatBottom + 6 + len - (k % 12 ? 9 : 0) - rand() * 6);
    g.closePath();
    g.fill();
  }
  for (let i = 0; i < 40; i++) crack(g, rand, L + rand() * (R - L), seatBottom + rand() * 20, 20 + rand() * 24, Math.PI / 2 + (rand() - 0.5));
  g.fillStyle = 'rgba(30,18,24,0.3)';
  g.fillRect(L, 0, R - L, F);
}

function drawMounds(g, rand) {
  const line = M.ground[0];
  // draw each stretch that rises above the floor
  let start = null;
  for (let i = 0; i < line.length; i++) {
    const [x, y] = line[i];
    if (y < F && start === null) start = i - 1;
    if (y >= F && start !== null && i > start + 1) {
      const seg = line.slice(start, i + 1);
      const xa = seg[0][0];
      const xb = seg[seg.length - 1][0];
      g.beginPath();
      g.moveTo(xa, F);
      for (const [px, py] of seg) g.lineTo(px, py);
      g.lineTo(xb, F);
      g.closePath();
      g.fillStyle = STONE_DK;
      g.fill();
      g.save();
      g.clip();
      rocks(g, rand, 90, xa, xb, Math.min(...seg.map((p) => p[1])) - 6, F, 22);
      g.fillStyle = 'rgba(214,170,110,0.6)'; // sand blown over the lower part
      g.fillRect(xa, F - 12, xb - xa, 12);
      g.restore();
      g.beginPath();
      seg.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py)));
      g.lineWidth = 2.5;
      g.strokeStyle = INK;
      g.stroke();
      start = null;
    }
  }
}

function drawFallenColumn(g, rand, cx, baseY, len, tilt) {
  const d = 44;
  g.save();
  g.translate(cx, baseY - d / 2);
  g.rotate(tilt);
  const grad = g.createLinearGradient(0, -d / 2, 0, d / 2);
  grad.addColorStop(0, STONE_HI);
  grad.addColorStop(0.5, STONE);
  grad.addColorStop(1, STONE_DK);
  g.fillStyle = grad;
  g.globalAlpha = 0.9;
  g.fillRect(-len / 2, -d / 2, len, d);
  g.globalAlpha = 1;
  g.strokeStyle = 'rgba(80,60,40,0.5)'; // flutes and drum joints
  g.lineWidth = 1.2;
  for (let y = -d / 2 + 9; y < d / 2; y += 9) {
    g.beginPath();
    g.moveTo(-len / 2, y);
    g.lineTo(len / 2, y);
    g.stroke();
  }
  for (const x of [-len * 0.18, len * 0.22]) {
    g.beginPath();
    g.moveTo(x, -d / 2);
    g.lineTo(x + 3, d / 2);
    g.stroke();
  }
  g.strokeStyle = INK;
  g.lineWidth = 2.4;
  g.beginPath(); // a broken end: jagged
  g.moveTo(-len / 2, -d / 2);
  g.lineTo(len / 2, -d / 2);
  g.lineTo(len / 2 + 4, -d / 6);
  g.lineTo(len / 2 - 3, d / 6);
  g.lineTo(len / 2 + 3, d / 2);
  g.lineTo(-len / 2, d / 2);
  g.closePath();
  g.stroke();
  g.restore();
  rocks(g, rand, 7, cx + len * 0.3, cx + len * 0.55, baseY - 14, baseY, 12);
}

/** A broken marble ledge along `line` (the physics line is its top). */
function drawLedge(g, rand, line) {
  const [xa, ya] = line[0];
  const [xb, yb] = line[line.length - 1];
  const th = 16;
  const top = [];
  const bot = [];
  const n = Math.max(3, Math.round((xb - xa) / 28));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = xa + (xb - xa) * t;
    const y = ya + (yb - ya) * t;
    // the underside is chipped: some blocks are thinner
    const chip = i > 0 && i < n && rand() < 0.35 ? 3 + rand() * 6 : 0;
    top.push([x, y]);
    bot.push([x, y + th - chip]);
  }
  // ragged ends (a slab that snapped)
  bot[0][1] -= 4 + rand() * 5;
  bot[n][1] -= 4 + rand() * 5;
  top[0][0] += rand() * 6;
  top[n][0] -= rand() * 6;
  // shadow on the wall behind
  g.fillStyle = 'rgba(20,12,10,0.3)';
  g.beginPath();
  g.moveTo(xa + 6, ya + th);
  g.lineTo(xb, yb + th);
  g.lineTo(xb, yb + th + 8);
  g.lineTo(xa + 6, ya + th + 8);
  g.fill();
  // a broken corbel or two
  g.fillStyle = STONE_SH;
  for (const x of [xa + 12, xb - 32]) {
    if (rand() < 0.4) continue;
    const y = ya + (yb - ya) * ((x - xa) / (xb - xa)) + th;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + 20, y);
    g.lineTo(x + 12, y + 8 + rand() * 6);
    g.lineTo(x + 4, y + 4);
    g.closePath();
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 2;
    g.stroke();
  }
  // the slab
  g.beginPath();
  top.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  for (let i = bot.length - 1; i >= 0; i--) g.lineTo(bot[i][0], bot[i][1]);
  g.closePath();
  g.fillStyle = '#d3c0a0';
  g.fill();
  g.save();
  g.clip();
  g.strokeStyle = 'rgba(120,100,80,0.45)';
  g.lineWidth = 1;
  for (let x = xa + 40; x < xb - 10; x += 60 + rand() * 30) {
    g.beginPath();
    g.moveTo(x, Math.min(ya, yb) - 2);
    g.lineTo(x + 2, Math.max(ya, yb) + th);
    g.stroke();
  }
  g.fillStyle = 'rgba(255,245,220,0.6)'; // lit top
  g.beginPath();
  top.forEach(([x, y], i) => (i ? g.lineTo(x, y + 3) : g.moveTo(x, y + 3)));
  for (let i = top.length - 1; i >= 0; i--) g.lineTo(top[i][0], top[i][1]);
  g.fill();
  for (let i = 0; i < 2; i++) crack(g, rand, xa + 20 + rand() * (xb - xa - 40), Math.min(ya, yb), 22, Math.PI / 2 + (rand() - 0.5) * 0.8);
  g.fillStyle = MOSS;
  for (let i = 0; i < 5; i++) {
    g.beginPath();
    g.ellipse(xa + rand() * (xb - xa), Math.min(ya, yb) + 4 + rand() * 10, 10 + rand() * 24, 3 + rand() * 3, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  g.strokeStyle = INK;
  g.lineWidth = 2.5;
  g.lineJoin = 'round';
  g.beginPath();
  top.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  for (let i = bot.length - 1; i >= 0; i--) g.lineTo(bot[i][0], bot[i][1]);
  g.closePath();
  g.stroke();
  // chips of stone that fell off, on the ground below
  rocks(g, rand, 3, xa - 6, xa + 24, yb + th + 20, yb + th + 40, 6);
}

/** The arcade: stone across the top with three openings, piers between, then the damage. */
function drawArcade(g, rand) {
  // solid stone
  const grad = g.createLinearGradient(0, 0, 0, SPRING);
  grad.addColorStop(0, '#c2a881');
  grad.addColorStop(1, STONE);
  g.fillStyle = STONE;
  g.fillRect(0, 0, W, H);
  g.fillStyle = grad;
  g.fillRect(0, 0, W, SPRING);
  // courses of blocks, staggered
  g.strokeStyle = 'rgba(80,60,40,0.45)';
  g.lineWidth = 1.4;
  let row = 0;
  for (let y = 34; y < H; y += y < SPRING ? 34 : 44, row++) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    for (let x = (row % 2) * 55; x < W; x += 110) {
      g.moveTo(x, y);
      g.lineTo(x, y + (y < SPRING ? 34 : 44));
    }
    g.stroke();
  }
  // weathering
  g.fillStyle = 'rgba(90,70,50,0.22)';
  for (let i = 0; i < 700; i++) g.fillRect(rand() * W, rand() * H, 2, 2);
  g.fillStyle = 'rgba(255,245,220,0.12)';
  for (let i = 0; i < 40; i++) g.fillRect(rand() * W, rand() * SPRING, 20 + rand() * 40, 8);
  // cornice and capitals
  g.fillStyle = STONE_HI;
  g.fillRect(0, 0, W, 14);
  g.fillStyle = STONE_DK;
  g.fillRect(0, 14, W, 4);
  for (let x = 6; x < W; x += 18) g.fillRect(x, 20, 9, 7);
  // pier bases
  for (const [x0, x1] of [[0, L], [800, 880], [1680, 1760], [R, W]]) {
    g.fillStyle = STONE_SH;
    g.fillRect(x0, F - 20, x1 - x0, H - F + 20);
    g.fillStyle = STONE_HI;
    g.fillRect(x0, F - 20, x1 - x0, 4);
    g.fillStyle = STONE_DK;
    g.fillRect(x0, SPRING - 24, x1 - x0, 5);
  }
  // voussoir joints around each opening, then the openings themselves
  for (const o of OPENINGS) {
    const cx = (o.x0 + o.x1) / 2;
    const half = (o.x1 - o.x0) / 2;
    const rise = SPRING - o.top;
    g.strokeStyle = 'rgba(70,50,34,0.6)';
    g.lineWidth = 1.6;
    const N = 17;
    for (let k = 0; k <= N; k++) {
      const a = Math.PI * (k / N);
      g.beginPath();
      g.moveTo(cx - Math.cos(a) * half, SPRING - Math.sin(a) * rise);
      g.lineTo(cx - Math.cos(a) * (half + 44), SPRING - Math.sin(a) * (rise + 44));
      g.stroke();
    }
    g.beginPath();
    g.ellipse(cx, SPRING, half + 44, rise + 44, 0, Math.PI, 2 * Math.PI);
    g.stroke();
    // keystone
    g.fillStyle = STONE_HI;
    g.fillRect(cx - 14, o.top - 44, 28, 44);
    g.strokeRect(cx - 14, o.top - 44, 28, 44);
  }
  // cracks all over, before anything is knocked out
  for (let i = 0; i < 42; i++) crack(g, rand, rand() * W, rand() * 230, 40 + rand() * 70, Math.PI / 2 + (rand() - 0.5) * 1.4);
  for (const [x0, x1] of [[0, L], [800, 880], [1680, 1760], [R, W]]) {
    for (let i = 0; i < 5; i++) crack(g, rand, x0 + rand() * (x1 - x0), 250 + rand() * 300, 60 + rand() * 80, Math.PI / 2 + (rand() - 0.5) * 0.9);
  }
  // moss under the cornice and at the pier feet
  g.fillStyle = MOSS;
  for (let i = 0; i < 70; i++) {
    g.beginPath();
    g.ellipse(rand() * W, 30 + rand() * 210, 8 + rand() * 24, 3 + rand() * 6, 0, 0, Math.PI * 2);
    g.fill();
  }
  // openings
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  for (const o of OPENINGS) {
    const cx = (o.x0 + o.x1) / 2;
    g.beginPath();
    g.moveTo(o.x0, H + 4);
    g.lineTo(o.x0, SPRING);
    g.ellipse(cx, SPRING, (o.x1 - o.x0) / 2, SPRING - o.top, 0, Math.PI, 2 * Math.PI);
    g.lineTo(o.x1, H + 4);
    g.closePath();
    g.fill();
  }
  g.restore();

  // ---- The damage ----
  // the middle arch has collapsed on its right side, and the pier it stood on has snapped
  cut(g, [[1330, -10], [1800, -10], [1800, 230], [1760, 330], [1672, 360], [1640, 250], [1560, 200], [1470, 170], [1400, 120], [1340, 60]], rand, 10);
  // a bite out of the cornice and the left arch
  cut(g, [[300, -10], [470, -10], [500, 30], [440, 70], [380, 50], [330, 30]], rand, 6);
  cut(g, [[520, 100], [560, 110], [545, 175], [500, 160]], rand, 5);
  // the right arch lost its top-left block and a chunk of the attic
  cut(g, [[1990, 20], [2090, 40], [2110, 100], [2030, 130], [1980, 90]], rand, 6);
  cut(g, [[2360, -10], [2560, -10], [2560, 150], [2470, 120], [2420, 60]], rand, 8); // the right wall's top is broken off
  // missing blocks here and there
  for (const [x, y, w, h] of [[160, 150, 46, 30], [690, 60, 38, 34], [1010, 40, 40, 30], [1120, 120, 34, 28], [2210, 160, 44, 28], [840, 330, 40, 50], [1722, 470, 40, 50]]) {
    cut(g, [[x, y], [x + w, y + 4], [x + w - 6, y + h], [x + 4, y + h - 4]], rand, 3);
  }
  // hanging vines at the broken edges
  g.lineWidth = 2;
  for (const [x, y] of [[1340, 62], [1400, 122], [1470, 172], [1560, 202], [520, 100], [2030, 130]]) {
    g.strokeStyle = '#5f7134';
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + (rand() - 0.5) * 16, y + 26, x + (rand() - 0.5) * 10, y + 40 + rand() * 40);
    g.stroke();
  }
}

// ----------------------------------------------------------- Animated bits ---

/** Torch light, sun shafts through the holes (drawn behind the fighters). */
export function drawRuinsLight(g, time, drawTorch) {
  const t = time / 1000;
  drawTorch(L + 4, 380, time, 1);
  drawTorch(R - 4, 380, time, -1);
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (const [x, w, a] of [[1560, 170, 0.07], [1430, 120, 0.05], [2060, 100, 0.045], [470, 90, 0.04]]) {
    const k = 0.75 + 0.25 * Math.sin(t * 0.6 + x);
    const grad = g.createLinearGradient(0, 40, 0, F);
    grad.addColorStop(0, `rgba(255,205,140,${a * k})`);
    grad.addColorStop(1, 'rgba(255,205,140,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(x, 40);
    g.lineTo(x + w * 0.6, 40);
    g.lineTo(x + w * 0.6 - 150, F);
    g.lineTo(x - 150 - w * 0.4, F);
    g.closePath();
    g.fill();
  }
  g.restore();
}

let motes = null;
/** Dust drifting through the air (drawn in front of everything). */
export function drawRuinsFront(g, time) {
  if (!motes) {
    const rand = rng(99);
    motes = Array.from({ length: 140 }, () => ({ x: rand() * W, y: 30 + rand() * (F - 30), s: 6 + rand() * 16, r: 0.8 + rand() * 1.6, p: rand() * 6.28, a: 0.12 + rand() * 0.28 }));
  }
  const t = time / 1000;
  for (const m of motes) {
    const x = (((m.x + t * m.s) % W) + W) % W;
    const y = m.y + Math.sin(t * 0.7 + m.p) * 8;
    g.fillStyle = `rgba(255,226,180,${m.a * (0.6 + 0.4 * Math.sin(t + m.p))})`;
    g.fillRect(x, y, m.r, m.r);
  }
}
