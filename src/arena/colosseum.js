// The Colosseum map art: everything that doesn't move, painted once into an
// offscreen canvas (render.js draws that every frame, plus the torches).
//
// Layout (world px, 1280x720), matching sim.js:
//   - two travertine pillars at the sides (0–76 and 1204–1280): the walls
//   - a stone arch over the top: attic band, voussoir band, the opening
//   - inside the opening: the stands across the arena, crowd, podium wall
//   - sand floor at y 675, three marble platforms (MAPS.colosseum in maps.js)

import { MAPS } from './maps.js';

const M = MAPS.colosseum;
const WORLD = { width: M.width, height: M.height, left: M.left, right: M.right, floorY: M.ground[0][0][1] };
const PLATFORMS = M.platforms.map((l) => ({ x: l[0][0], y: l[0][1], w: l[l.length - 1][0] - l[0][0], h: 10 }));

const INK = '#2a1f17'; // outline colour (the sketch's black lines, warmed up)
const STONE = '#cdb592';
const STONE_HI = '#e6d4b2';
const STONE_SH = '#9c8461';
const STONE_DK = '#7d6748';

// The three arch curves are half-ellipses: centre x, half-width, y at the ends, y at the top.
const OUTER = { cx: 640, half: 760, yEnd: 227, peak: 10 };
const MIDDLE = { cx: 640, half: 680, yEnd: 247, peak: 48 };
const INNER = { cx: 640, half: 600, yEnd: 236, peak: 78 };
const archY = (a, x) => {
  const u = Math.min(1, Math.abs(x - a.cx) / a.half);
  return a.yEnd - (a.yEnd - a.peak) * Math.sqrt(1 - u * u);
};
const PILLAR_TOP = 182;

// Small seeded random so the crowd and the stone look the same on every screen.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function curve(g, a, x0, x1, step = 8) {
  for (let x = x0; x <= x1; x += step) g.lineTo(x, archY(a, x));
  g.lineTo(x1, archY(a, x1));
}

/** Paints the map at `scale`× resolution; returns the canvas. */
export function paintColosseum(scale = 2) {
  const c = document.createElement('canvas');
  c.width = WORLD.width * scale;
  c.height = WORLD.height * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  const W = WORLD.width;
  const H = WORLD.height;
  const L = WORLD.left;
  const R = WORLD.right;
  const F = WORLD.floorY;
  const rand = rng(1795);

  // ---- Sky (shows above the arch and through the opening) ----
  const sky = g.createLinearGradient(0, 0, 0, 330);
  sky.addColorStop(0, '#3a2c4e');
  sky.addColorStop(0.55, '#8a4f5c');
  sky.addColorStop(1, '#e09a63');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);

  // ---- Through the opening: the far side of the arena ----
  g.save();
  g.beginPath();
  g.moveTo(L, H);
  g.lineTo(L, PILLAR_TOP);
  curve(g, INNER, L, R);
  g.lineTo(R, H);
  g.closePath();
  g.clip();
  drawStands(g, rand, L, R, F);
  g.restore();

  // ---- Sand floor ----
  const sand = g.createLinearGradient(0, F, 0, H);
  sand.addColorStop(0, '#dcbd80');
  sand.addColorStop(1, '#b8935a');
  g.fillStyle = sand;
  g.fillRect(L, F, R - L, H - F);
  g.fillStyle = 'rgba(120,84,40,0.35)';
  for (let i = 0; i < 260; i++) g.fillRect(L + rand() * (R - L), F + 4 + rand() * (H - F - 4), 2, 1);
  g.fillStyle = 'rgba(255,240,200,0.5)';
  g.fillRect(L, F, R - L, 2);

  // ---- Platforms (behind the frame, in front of the stands) ----
  for (const p of PLATFORMS) drawPlatform(g, p);

  // ---- Attic band (between the outer and middle curves) ----
  g.beginPath();
  g.moveTo(0, archY(OUTER, 0));
  curve(g, OUTER, 0, W);
  g.lineTo(W, archY(MIDDLE, W));
  for (let x = W; x >= 0; x -= 8) g.lineTo(x, archY(MIDDLE, x));
  g.closePath();
  const attic = g.createLinearGradient(0, 0, 0, 230);
  attic.addColorStop(0, '#bfa47c');
  attic.addColorStop(1, STONE_SH);
  g.fillStyle = attic;
  g.fill();
  // dentils under the cornice
  g.fillStyle = STONE_DK;
  for (let x = 6; x < W; x += 18) {
    const y = archY(MIDDLE, x);
    g.fillRect(x, y - 12, 9, 7);
  }
  // inscription-like panel marks
  g.fillStyle = 'rgba(70,52,34,0.35)';
  for (let x = 140; x < W - 140; x += 26) {
    const y = archY(OUTER, x) + 14;
    g.fillRect(x, y, 14, 3);
  }

  // ---- Voussoir band (between the middle and inner curves, over the pillar tops) ----
  g.beginPath();
  g.moveTo(0, archY(MIDDLE, 0));
  curve(g, MIDDLE, 0, W);
  g.lineTo(W, PILLAR_TOP);
  g.lineTo(R, PILLAR_TOP);
  for (let x = R; x >= L; x -= 8) g.lineTo(x, archY(INNER, x));
  g.lineTo(L, PILLAR_TOP);
  g.lineTo(0, PILLAR_TOP);
  g.closePath();
  g.fillStyle = STONE;
  g.fill();
  // wedge-shaped blocks
  const N = 27;
  g.strokeStyle = 'rgba(80,60,40,0.55)';
  g.lineWidth = 1.5;
  for (let k = 0; k <= N; k++) {
    const xi = L + ((R - L) * k) / N;
    const xm = (W * k) / N;
    g.beginPath();
    g.moveTo(xi, k === 0 || k === N ? PILLAR_TOP : archY(INNER, xi));
    g.lineTo(xm, archY(MIDDLE, xm));
    g.stroke();
    // a lit top edge on every other block for some texture
    if (k < N && k % 2 === 0) {
      const xi2 = L + ((R - L) * (k + 1)) / N;
      const xm2 = (W * (k + 1)) / N;
      g.fillStyle = 'rgba(255,245,220,0.12)';
      g.beginPath();
      g.moveTo(xi, archY(INNER, xi));
      g.lineTo(xm, archY(MIDDLE, xm));
      g.lineTo(xm2, archY(MIDDLE, xm2));
      g.lineTo(xi2, archY(INNER, xi2));
      g.fill();
    }
  }
  // keystone
  {
    const k0 = Math.floor(N / 2);
    const xi = L + ((R - L) * k0) / N;
    const xi2 = L + ((R - L) * (k0 + 1)) / N;
    const xm = (W * k0) / N;
    const xm2 = (W * (k0 + 1)) / N;
    g.fillStyle = STONE_HI;
    g.beginPath();
    g.moveTo(xi, archY(INNER, xi) + 8);
    g.lineTo(xm - 4, archY(MIDDLE, xm) - 2);
    g.lineTo(xm2 + 4, archY(MIDDLE, xm2) - 2);
    g.lineTo(xi2, archY(INNER, xi2) + 8);
    g.closePath();
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 2;
    g.stroke();
  }
  // shade on the soffit (under the arch)
  g.strokeStyle = 'rgba(40,28,18,0.35)';
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(L + 3, PILLAR_TOP + 3);
  curve(g, { ...INNER, peak: INNER.peak + 3, yEnd: INNER.yEnd + 3 }, L + 3, R - 3);
  g.stroke();

  // ---- Pillars ----
  drawPillar(g, rand, 0, L, PILLAR_TOP, H, 1);
  drawPillar(g, rand, R, W, PILLAR_TOP, H, -1);

  // ---- Outlines (the sketch's black lines) ----
  g.strokeStyle = INK;
  g.lineWidth = 3;
  g.lineJoin = 'round';
  for (const a of [OUTER, MIDDLE]) {
    g.beginPath();
    g.moveTo(0, archY(a, 0));
    curve(g, a, 0, W);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(L, H);
  g.lineTo(L, PILLAR_TOP);
  curve(g, INNER, L, R);
  g.lineTo(R, H);
  g.stroke();
  g.beginPath();
  g.moveTo(0, PILLAR_TOP);
  g.lineTo(L, PILLAR_TOP);
  g.moveTo(R, PILLAR_TOP);
  g.lineTo(W, PILLAR_TOP);
  g.moveTo(L, F);
  g.lineTo(R, F);
  g.stroke();
  return c;
}

/** The stands on the far side: three tiers of arches, seating with a crowd, and the podium wall. */
function drawStands(g, rand, L, R, F) {
  const top = 205;
  // Velarium masts on top
  g.fillStyle = 'rgba(70,50,50,0.6)';
  for (let x = L + 20; x < R; x += 64) g.fillRect(x, top - 26, 3, 28);
  // Outer wall: three tiers of arches, hazier the higher they are
  const tiers = [
    { y: top, h: 60, arch: 26, haze: 0.5 },
    { y: top + 60, h: 70, arch: 30, haze: 0.38 },
    { y: top + 130, h: 80, arch: 34, haze: 0.26 },
  ];
  for (const t of tiers) {
    g.fillStyle = '#b89874';
    g.fillRect(L, t.y, R - L, t.h);
    g.fillStyle = '#5a3f33';
    const span = t.arch + 14;
    for (let x = L + 8; x < R; x += span) {
      const ax = x;
      const ay = t.y + 10;
      const ah = t.h - 16;
      g.beginPath();
      g.moveTo(ax, ay + ah);
      g.lineTo(ax, ay + t.arch / 2);
      g.arc(ax + t.arch / 2, ay + t.arch / 2, t.arch / 2, Math.PI, 0);
      g.lineTo(ax + t.arch, ay + ah);
      g.closePath();
      g.fill();
    }
    g.fillStyle = '#8f7253';
    g.fillRect(L, t.y + t.h - 6, R - L, 6); // cornice
    g.fillStyle = `rgba(214,150,110,${t.haze})`; // evening haze
    g.fillRect(L, t.y, R - L, t.h);
  }
  // Seating with the crowd
  const seatTop = top + 210;
  const seatBottom = F - 70;
  const rows = 9;
  const rowH = (seatBottom - seatTop) / rows;
  const shirts = ['#8c3b3b', '#3b5a8c', '#c9b48a', '#6b8c3b', '#8c6b3b', '#e0d6c2', '#5b3b8c', '#a35a2e'];
  for (let r = 0; r < rows; r++) {
    const y = seatTop + r * rowH;
    g.fillStyle = r % 2 ? '#9a7d5c' : '#8d714f';
    g.fillRect(L, y, R - L, rowH);
    g.fillStyle = 'rgba(40,28,20,0.35)';
    g.fillRect(L, y + rowH - 2, R - L, 2);
    for (let x = L + 4 + (r % 2) * 5; x < R - 4; x += 10) {
      if (rand() < 0.12) continue; // empty seat
      const body = shirts[Math.floor(rand() * shirts.length)];
      const hy = y + rowH - 9 - rand() * 2;
      g.fillStyle = body;
      g.fillRect(x - 3, hy + 3, 7, 6);
      g.fillStyle = rand() < 0.5 ? '#e0b48a' : '#a87652';
      g.beginPath();
      g.arc(x + 0.5, hy, 3, 0, Math.PI * 2);
      g.fill();
      if (rand() < 0.08) {
        g.fillRect(x + 3, hy - 8, 2, 6); // a raised arm
      }
    }
  }
  // Podium wall with banners
  const podTop = seatBottom;
  g.fillStyle = '#a5583f';
  g.fillRect(L, podTop, R - L, F - podTop);
  g.fillStyle = '#7c3c2b';
  g.fillRect(L, podTop, R - L, 6);
  g.fillStyle = '#6b3324';
  g.fillRect(L, F - 8, R - L, 8);
  for (let x = L + 60; x < R - 60; x += 150) {
    g.fillStyle = '#7a1e22';
    g.fillRect(x, podTop + 6, 34, 44);
    g.beginPath();
    g.moveTo(x, podTop + 50);
    g.lineTo(x + 17, podTop + 58);
    g.lineTo(x + 34, podTop + 50);
    g.fill();
    g.fillStyle = '#d4a63a';
    g.fillRect(x + 4, podTop + 12, 26, 3);
    g.beginPath();
    g.arc(x + 17, podTop + 30, 7, 0, Math.PI * 2);
    g.fill();
  }
  // Dim the whole background a bit so the fighters stand out
  g.fillStyle = 'rgba(30,18,24,0.28)';
  g.fillRect(L, 0, R - L, F);
}

function drawPlatform(g, p) {
  const h = p.h + 4;
  // shadow on the stands
  g.fillStyle = 'rgba(20,12,10,0.3)';
  g.fillRect(p.x + 6, p.y + h, p.w - 6, 8);
  // corbels under the ends
  g.fillStyle = STONE_SH;
  for (const x of [p.x + 10, p.x + p.w - 30]) {
    g.beginPath();
    g.moveTo(x, p.y + h);
    g.lineTo(x + 20, p.y + h);
    g.lineTo(x + 10, p.y + h + 14);
    g.closePath();
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 2;
    g.stroke();
  }
  // marble slab
  g.fillStyle = '#d9c7a6';
  g.fillRect(p.x, p.y, p.w, h);
  g.fillStyle = '#f2e7d0';
  g.fillRect(p.x, p.y, p.w, 3);
  g.fillStyle = '#a48c68';
  g.fillRect(p.x, p.y + h - 3, p.w, 3);
  g.strokeStyle = 'rgba(120,100,80,0.45)';
  g.lineWidth = 1;
  for (let x = p.x + 60; x < p.x + p.w - 20; x += 70) {
    g.beginPath();
    g.moveTo(x, p.y + 3);
    g.lineTo(x, p.y + h - 3);
    g.stroke();
  }
  g.strokeStyle = INK;
  g.lineWidth = 2.5;
  g.strokeRect(p.x, p.y, p.w, h);
}

/** A travertine pillar from x0 to x1. side 1 = its inner face is on the right. */
function drawPillar(g, rand, x0, x1, top, bottom, side) {
  const w = x1 - x0;
  const grad = g.createLinearGradient(x0, 0, x1, 0);
  const [a, b] = side > 0 ? [STONE_SH, STONE_HI] : [STONE_HI, STONE_SH];
  grad.addColorStop(0, a);
  grad.addColorStop(0.5, STONE);
  grad.addColorStop(1, b);
  g.fillStyle = grad;
  g.fillRect(x0, top, w, bottom - top);
  // blocks: horizontal joints, staggered vertical ones
  g.strokeStyle = 'rgba(80,60,40,0.45)';
  g.lineWidth = 1.5;
  let row = 0;
  for (let y = top + 30; y < bottom; y += 44, row++) {
    g.beginPath();
    g.moveTo(x0, y);
    g.lineTo(x1, y);
    const vx = x0 + (row % 2 ? w * 0.35 : w * 0.7);
    g.moveTo(vx, y);
    g.lineTo(vx, Math.min(bottom, y + 44));
    g.stroke();
  }
  // weathering specks
  g.fillStyle = 'rgba(90,70,50,0.25)';
  for (let i = 0; i < 70; i++) g.fillRect(x0 + rand() * w, top + rand() * (bottom - top), 2, 2);
  // capital and base
  g.fillStyle = STONE_HI;
  g.fillRect(x0, top, w, 16);
  g.fillStyle = STONE_DK;
  g.fillRect(x0, top + 16, w, 4);
  const baseY = WORLD.floorY - 20;
  g.fillStyle = STONE_SH;
  g.fillRect(x0, baseY, w, bottom - baseY);
  g.fillStyle = STONE_HI;
  g.fillRect(x0, baseY, w, 4);
  g.strokeStyle = INK;
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(x0, top + 20);
  g.lineTo(x1, top + 20);
  g.moveTo(x0, baseY);
  g.lineTo(x1, baseY);
  g.stroke();
}
