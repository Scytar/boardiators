// The campaign's creatures, drawn in code (no image files): Forest Sprite, Moss Boar, Thorn Stalker,
// Bark Brute and the Grove Warden. Each is built from a few shapes and animated from the fighter's
// state (idle, walking, attacking…), so any state the combat sim puts an enemy in has a pose.
//
//   drawCreature(g, kind, f, time, { frozen, ring, tint })
//
// The art faces right, with the feet at (f.x, f.y); it is mirrored for f.facing < 0. The hitbox is
// the same for every creature (PHYS.width × PHYS.height); the bigger creatures are only drawn bigger.

import { TIME_SCALE } from './sim.js';

import { THEMES, THEME_ORDER } from './themes.js';
export const CREATURE_SCALE = { sprite: 0.58, boar: 1, stalker: 1, brute: 1.1, warden: 1.57 };

/** How tall each is drawn (px), for the name and health bar above it. */
export const CREATURE_HEIGHT = { sprite: 56, boar: 80, stalker: 98, brute: 140, warden: 280 };

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (p) => p * p * (3 - 2 * p);

const OUT = '#16120d'; // the outline of everything

function blob(g, x, y, rx, ry, fill, rot = 0) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, rot, 0, TAU);
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = OUT;
  g.stroke();
}
function poly(g, pts, fill, close = true) {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  if (close) g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = OUT;
  g.stroke();
}
function limb(g, x0, y0, x1, y1, w, color) {
  g.lineCap = 'round';
  g.lineWidth = w + 4;
  g.strokeStyle = OUT;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
  g.lineWidth = w;
  g.strokeStyle = color;
  g.stroke();
}
const eye = (g, x, y, r, color, angry = false) => {
  g.fillStyle = color;
  g.shadowColor = color;
  g.shadowBlur = 8;
  g.beginPath();
  g.ellipse(x, y, r * 1.3, r, 0, 0, TAU);
  g.fill();
  g.shadowBlur = 0;
  if (angry) { // a frown over it
    g.strokeStyle = OUT;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x - r * 2, y - r * 1.8);
    g.lineTo(x + r * 1.4, y - r * 0.6);
    g.stroke();
  }
};

/** How the fighter is moving, from its state: { walk (phase), atk (0..1 through a strike, or -1), hurt, down, air, charge }. */
function pose(f, time) {
  const s = f.state;
  const t = (f.t ?? 0) / TIME_SCALE; // seconds in the state (the sim counts game time)
  const walking = s === 'walking' || s === 'dashing' || s === 'jump-dashing';
  const mv = f.mph === 2; // a monster move's strike (monster.js)
  const striking = mv || s === 'attacking' || s === 'jump-attacking' || s === 'dash-attacking' || s === 'sweeping' || s === 'plunging' || s === 'special' || s === 'summoning' || s === 'attacking-2' || s === 'attacking-3';
  return {
    walk: walking ? (time / 1000) * (s === 'walking' ? 9 : 16) : 0,
    moving: walking,
    dashing: s === 'dashing' || s === 'dash-attacking' || s === 'jump-dashing',
    atk: mv ? clamp(f.mtl ?? 0) : striking ? clamp(t / (s === 'attacking-3' || s === 'plunging' ? 0.55 : 0.4)) : -1,
    big: (mv && (f.mvi === 4 || f.mvi === 5)) || s === 'attacking-3' || s === 'plunging' || s === 'special' || s === 'summoning',
    hurt: s === 'hit-recovery' || s === 'downed',
    down: s === 'knocked-down' || s === 'stuck',
    air: s === 'jumping' || s === 'jump-attacking' || s === 'jump-dashing',
    idleT: time / 1000,
  };
}

// ----------------------------------------------------------------------------------- creatures

function sprite(g, p) {
  // a glowing leaf wisp that hovers
  const bob = Math.sin(p.idleT * 5) * 4;
  const lunge = p.atk >= 0 ? Math.sin(ease(p.atk) * Math.PI) * 22 : 0;
  const hover = p.air ? 0 : 26;
  g.translate(lunge, -hover + bob);
  const flap = Math.sin(p.idleT * 38) * 0.5;
  for (const side of [-1, 1]) { // leaf wings
    g.save();
    g.translate(-4, -40);
    g.rotate(side * (0.9 + flap));
    poly(g, [[0, 0], [14, -22], [34, -14], [26, 4]], side < 0 ? '#5fc98b' : '#89e0a8');
    g.restore();
  }
  const glow = g.createRadialGradient(0, -28, 2, 0, -28, 36);
  glow.addColorStop(0, 'rgba(150,255,210,0.55)');
  glow.addColorStop(1, 'rgba(150,255,210,0)');
  g.fillStyle = glow;
  g.fillRect(-40, -68, 80, 80);
  limb(g, -4, -16, -12, -4, 5, '#4a8f5f'); // twig legs
  limb(g, 5, -16, 12, -3, 5, '#4a8f5f');
  const attack = p.atk >= 0;
  limb(g, 6, -26, attack ? 22 : 16, attack ? -34 : -18, 5, '#4a8f5f'); // a twig arm with a thorn
  blob(g, 0, -30, 15, 17, '#7fe3c1');
  blob(g, -3, -36, 7, 6, 'rgba(255,255,255,0.35)');
  eye(g, 5, -32, 3, attack || p.hurt ? '#ff5a4a' : '#12351f', true);
  eye(g, -4, -32, 3, attack || p.hurt ? '#ff5a4a' : '#12351f');
  poly(g, [[-6, -46], [-2, -58], [3, -46]], '#4ab57a'); // a sprout
}

function boar(g, p) {
  const charge = p.dashing || (p.atk >= 0 && p.atk > 0.15);
  const bob = p.moving ? Math.abs(Math.sin(p.walk)) * 3 : Math.sin(p.idleT * 2) * 1.2;
  const lowHead = charge ? 14 : 0;
  g.translate(p.down ? 0 : 0, p.down ? 0 : -bob);
  if (p.down) g.rotate(-0.25);
  // legs
  const legs = [[-28, 0], [-16, 1], [14, 1], [26, 0]];
  legs.forEach(([x, ph], i) => {
    const swing = p.moving ? Math.sin(p.walk + ph * 2 + i) * 9 : 0;
    limb(g, x, -24, x + swing, 0, 8, i % 2 ? '#7a5a38' : '#8a6a44');
  });
  // body with a mossy back
  blob(g, -2, -38, 40, 24, '#9a7648', -0.03);
  g.save();
  g.beginPath();
  g.ellipse(-2, -38, 40, 24, -0.03, Math.PI, TAU);
  g.clip();
  g.fillStyle = '#5f9a45';
  for (let i = -3; i <= 3; i++) {
    g.beginPath();
    g.ellipse(i * 11, -58 + Math.abs(i) * 2.5, 9, 8, 0, 0, TAU);
    g.fill();
  }
  g.restore();
  poly(g, [[-40, -44], [-52, -52], [-42, -34]], '#5f9a45'); // a tuft for a tail
  // head
  g.save();
  g.translate(34, -36 + lowHead);
  g.rotate(charge ? 0.25 : p.hurt ? -0.2 : 0);
  blob(g, 0, 0, 20, 16, '#a88252');
  blob(g, 14, 4, 10, 8, '#c49a78'); // snout
  g.fillStyle = OUT;
  g.fillRect(17, 2, 2.5, 3);
  poly(g, [[8, 6], [20, 18], [12, 22]], '#f4ecd2'); // a tusk
  poly(g, [[-8, -12], [-4, -26], [2, -12]], '#7a5a38'); // an ear
  eye(g, 5, -5, 2.5, p.atk >= 0 || charge ? '#ff5a4a' : '#2a1a0c', true);
  g.restore();
  if (charge) { // speed lines behind
    g.strokeStyle = 'rgba(255,255,255,0.45)';
    g.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      g.beginPath();
      g.moveTo(-50 - i * 6, -52 + i * 12);
      g.lineTo(-84 - i * 8, -52 + i * 12);
      g.stroke();
    }
  }
}

function stalker(g, p) {
  const lunge = p.atk >= 0 ? Math.sin(ease(p.atk) * Math.PI) * 18 : 0;
  const bob = p.moving ? Math.abs(Math.sin(p.walk)) * 3 : Math.sin(p.idleT * 3) * 1.5;
  g.translate(lunge, p.down ? 0 : -bob);
  if (p.down) g.rotate(-0.9);
  const step = p.moving ? Math.sin(p.walk) * 12 : 0;
  limb(g, -4, -34, -8 - step, 0, 8, '#8a4a28'); // legs
  limb(g, 6, -34, 8 + step, 0, 8, '#a35a30');
  poly(g, [[-22, -34], [-30, -70], [-12, -62], [-4, -78], [4, -62], [16, -72], [14, -34]], '#c46a34'); // hunched, thorny back
  for (const [x, y] of [[-24, -62], [-12, -74], [2, -76], [14, -68]]) poly(g, [[x - 4, y + 8], [x + 1, y - 10], [x + 6, y + 8]], '#f0d28a'); // thorns
  const slash = p.atk >= 0 ? ease(p.atk) : 0;
  limb(g, 8, -54, 24 + slash * 22, -50 + slash * 18 - (p.atk >= 0 ? 12 : 0), 6, '#a35a30'); // arms with claws
  limb(g, -2, -50, 14 + slash * 16, -40 + slash * 10, 6, '#8a4a28');
  for (const k of [-5, 0, 5]) poly(g, [[28 + slash * 22, -54 + slash * 18 + k], [40 + slash * 22, -50 + slash * 18 + k], [28 + slash * 22, -48 + slash * 18 + k]], '#f6efe0');
  blob(g, 6, -68, 12, 11, '#d98044'); // head
  poly(g, [[-2, -76], [-10, -92], [4, -80]], '#c46a34'); // pointed ears
  poly(g, [[8, -78], [18, -92], [16, -76]], '#c46a34');
  eye(g, 11, -69, 2.8, '#ffe14a', true);
  eye(g, 2, -69, 2.8, '#ffe14a');
}

function brute(g, p) {
  const sway = p.moving ? Math.sin(p.walk * 0.7) * 2 : Math.sin(p.idleT * 1.6) * 1;
  const raise = p.atk >= 0 ? (p.atk < 0.45 ? ease(p.atk / 0.45) : 1 - ease((p.atk - 0.45) / 0.55) * 1.2) : 0; // arms up, then slam
  g.translate(0, p.down ? 0 : -Math.abs(sway));
  if (p.down) g.rotate(-0.5);
  const step = p.moving ? Math.sin(p.walk * 0.7) * 8 : 0;
  poly(g, [[-26, 0], [-12, 0], [-8, -36], [-26, -36]], '#5a4128'); // trunk legs
  poly(g, [[8, 0], [26, 0], [26, -36], [10, -36]], '#6b4c2e');
  g.translate(step * 0.2, 0);
  poly(g, [[-30, -34], [-34, -78], [-20, -96], [20, -96], [34, -76], [30, -34]], '#7a5a34'); // the trunk
  g.strokeStyle = 'rgba(40,26,12,0.7)'; // bark
  g.lineWidth = 3;
  for (const x of [-18, -6, 8, 20]) {
    g.beginPath();
    g.moveTo(x, -90);
    g.quadraticCurveTo(x + 5, -66, x - 3, -40);
    g.stroke();
  }
  g.fillStyle = '#5f9a45';
  g.beginPath();
  g.ellipse(-22, -88, 14, 8, 0.4, 0, TAU);
  g.ellipse(20, -60, 12, 7, -0.4, 0, TAU);
  g.fill();
  // arms: branches
  const a = -0.5 - raise * 2.1;
  for (const side of [0, 1]) {
    const sx = side ? 26 : -26;
    const ang = side ? a : a + 0.2;
    const ex = sx + Math.cos(ang) * 38 * (side ? 1 : -1) * (side ? 1 : -0.4) + (side ? 8 : -12);
    const ey = -70 + Math.sin(ang) * 38 + 30 * (1 - raise);
    limb(g, sx, -74, ex, ey, 14, side ? '#6b4c2e' : '#5a4128');
    blob(g, ex, ey, 10, 9, '#7a5a34'); // a knobbly fist
  }
  // head: a knot with leaves
  blob(g, 4, -100, 18, 15, '#86663c');
  for (const [x, y, r] of [[-14, -118, 0.3], [-2, -124, 0], [10, -120, -0.3], [22, -112, -0.6]]) {
    g.save();
    g.translate(x, y);
    g.rotate(r);
    poly(g, [[0, 6], [-6, -8], [0, -18], [6, -8]], '#5ab04a');
    g.restore();
  }
  eye(g, 10, -102, 3.2, '#9dff6a', true);
  eye(g, -1, -102, 3.2, '#9dff6a');
  if (p.atk > 0.55) { // the slam kicks up a ring of dust
    g.strokeStyle = 'rgba(210,190,150,0.6)';
    g.lineWidth = 4;
    g.beginPath();
    g.ellipse(40, 2, 20 + p.atk * 50, 6, 0, 0, TAU);
    g.stroke();
  }
}

function warden(g, p) {
  const breathe = Math.sin(p.idleT * 1.4) * 2;
  const step = p.moving ? Math.sin(p.walk * 0.6) * 6 : 0;
  const raise = p.atk >= 0 ? (p.atk < 0.5 ? ease(p.atk / 0.5) : 1 - ease((p.atk - 0.5) / 0.5) * 1.15) : 0;
  if (p.down) g.rotate(-0.35);
  // roots for feet
  for (const [x0, x1, y1] of [[-24, -52, 0], [-8, -26, 2], [10, 30, 2], [26, 56, 0]]) {
    g.beginPath();
    g.moveTo(x0, -26);
    g.quadraticCurveTo((x0 + x1) / 2 + step, -8, x1 + step * 0.5, y1);
    g.lineWidth = 12;
    g.strokeStyle = OUT;
    g.stroke();
    g.lineWidth = 8;
    g.strokeStyle = '#4a3320';
    g.stroke();
  }
  g.translate(step * 0.25, -breathe);
  poly(g, [[-36, -24], [-42, -92], [-26, -120], [28, -120], [44, -90], [36, -24]], '#5a4128'); // the great trunk
  g.strokeStyle = 'rgba(30,20,10,0.75)';
  g.lineWidth = 3;
  for (const x of [-26, -12, 4, 18, 30]) {
    g.beginPath();
    g.moveTo(x, -114);
    g.quadraticCurveTo(x + 6, -80, x - 4, -30);
    g.stroke();
  }
  // the heart: a glowing hollow in the chest
  const pulse = 0.65 + 0.35 * Math.sin(p.idleT * 3.2);
  const heart = g.createRadialGradient(0, -78, 2, 0, -78, 26);
  heart.addColorStop(0, `rgba(190,255,150,${0.95 * pulse})`);
  heart.addColorStop(1, 'rgba(60,200,90,0)');
  g.fillStyle = '#1b2a15';
  g.beginPath();
  g.ellipse(0, -78, 13, 18, 0, 0, TAU);
  g.fill();
  g.fillStyle = heart;
  g.fillRect(-30, -106, 60, 56);
  // arms
  for (const side of [-1, 1]) {
    const ang = (side < 0 ? -2.6 : -0.5) - (side < 0 ? 0 : 0) - raise * 1.6 * (side < 0 ? -1 : 1) * -1;
    const sx = side * 40;
    const ex = sx + side * 44 + side * (raise < 0 ? 0 : 6);
    const ey = -92 + 56 * (1 - raise * 1.25) + (p.moving ? Math.sin(p.walk * 0.6 + side) * 4 : 0);
    void ang;
    limb(g, sx, -104, ex, ey, 18, '#5a4128');
    for (const k of [-1, 0, 1]) limb(g, ex, ey, ex + side * 14 + k * 3, ey + 12 + Math.abs(k) * 2, 5, '#6b4c2e'); // twig fingers
  }
  // the head: a mossy crown of antler-like branches
  blob(g, 4, -132, 22, 18, '#6b4c2e');
  g.strokeStyle = OUT;
  for (const [x, a2, len] of [[-16, -2.3, 40], [-4, -1.9, 46], [10, -1.3, 46], [22, -0.9, 40]]) {
    const ex = x + Math.cos(a2) * len;
    const ey = -142 + Math.sin(a2) * len;
    limb(g, x, -142, ex, ey, 7, '#4a3320');
    limb(g, ex, ey, ex + 10, ey - 8, 4, '#4a3320');
    blob(g, ex + 10, ey - 8, 7, 5, '#5ab04a'); // a leaf
  }
  g.fillStyle = '#5f9a45';
  g.beginPath();
  g.ellipse(-30, -108, 18, 8, 0.2, 0, TAU);
  g.ellipse(30, -56, 14, 7, -0.2, 0, TAU);
  g.fill();
  eye(g, 14, -134, 4, '#c8ff7a', true);
  eye(g, -3, -134, 4, '#c8ff7a');
  if (p.atk > 0.5) { // the slam
    g.strokeStyle = 'rgba(210,190,150,0.6)';
    g.lineWidth = 5;
    g.beginPath();
    g.ellipse(60, 2, 30 + p.atk * 60, 8, 0, 0, TAU);
    g.stroke();
  }
}

const DRAW = { sprite, boar, stalker, brute, warden };
// Hollow Timberlands creatures reuse another one's art, recoloured (a CSS filter) and sized.
const LOOKS = {
  gnawer: { base: 'sprite', filter: 'hue-rotate(-80deg) saturate(0.9) brightness(1.05)', scale: 0.7, height: 66 },
  rotboar: { base: 'boar', filter: 'hue-rotate(230deg) saturate(0.55) brightness(0.8)', scale: 1.1, height: 88 },
  husk: { base: 'stalker', filter: 'hue-rotate(150deg) saturate(0.45) brightness(0.85)', scale: 1.05, height: 103 },
  charred: { base: 'brute', filter: 'hue-rotate(-30deg) saturate(0.7) brightness(0.55) contrast(1.2)', scale: 1.2, height: 152 },
  colossus: { base: 'warden', filter: 'hue-rotate(-70deg) saturate(0.7) brightness(0.8)', scale: 1.75, height: 312 },
};
// The themed missions' enemies (themes.js): each reuses a creature's art, recoloured; bosses are bigger.
const ROLE_SIZE = { s: 1.2, m: 1.1, f: 1.05, h: 1.1, b: 1.1 };
for (const theme of THEME_ORDER) {
  for (const [role, [, base, filter]] of Object.entries(THEMES[theme].enemies)) {
    LOOKS[`${theme}_${role}`] = { base, filter, scale: CREATURE_SCALE[base] * ROLE_SIZE[role], height: Math.round(CREATURE_HEIGHT[base] * ROLE_SIZE[role]) };
  }
}
for (const [k, l] of Object.entries(LOOKS)) { CREATURE_SCALE[k] = l.scale; CREATURE_HEIGHT[k] = l.height; }

/** Draws creature `kind` for the fighter `f` (world coordinates, feet at f.x, f.y). `opts.frozen` drains the colour; `opts.hit` flashes it. */
// A creature is dozens of shapes and a canvas `filter` runs once PER SHAPE, so filtering while drawing
// (the outline's four drop-shadows, the recolour, the wind-up tint) made every monster cost dozens of
// filter passes a frame. Instead the creature is painted once into a small off-screen layer with no
// filter at all; the outline is a coloured silhouette of that layer stamped at four offsets, and the
// recolour / tint / flash is one filter on the finished picture.
const layers = {};
function layer(name, w, h) {
  const c = (layers[name] ??= document.createElement('canvas'));
  if (c.width < w || c.height < h) { // grows in steps and never shrinks: reallocating is the slow part
    c.width = Math.max(c.width, Math.ceil(w / 128) * 128);
    c.height = Math.max(c.height, Math.ceil(h / 128) * 128);
  }
  return c;
}
const OUTLINE_STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** `opts`: { frozen, ring: outline colour or null, tint: extra CSS filter (the wind-up flash) } */
export function drawCreature(g, kind, f, time, opts = {}) {
  const look = LOOKS[kind];
  const draw = DRAW[look?.base ?? kind] ?? DRAW.sprite;
  const p = pose(f, time);
  const s = CREATURE_SCALE[kind] ?? 1;
  const H = CREATURE_HEIGHT[kind] ?? 100;
  const halfW = Math.ceil(H * 1.1 + 30); // the box the creature is drawn in (world units around its feet)
  const up = Math.ceil(H * 1.2 + 30);
  const down = 24;
  const k = Math.min(2.5, Math.hypot(g.getTransform().a, g.getTransform().b)) || 1; // layer pixels per world unit
  const W = Math.ceil(halfW * 2 * k);
  const Hp = Math.ceil((up + down) * k);
  const art = layer('art', W, Hp);
  const a = art.getContext('2d');
  a.setTransform(1, 0, 0, 1, 0, 0);
  a.clearRect(0, 0, W, Hp);
  a.setTransform(k, 0, 0, k, halfW * k, up * k);
  a.scale((f.facing < 0 ? -1 : 1) * s, s);
  a.lineJoin = 'round';
  draw(a, p);
  a.setTransform(1, 0, 0, 1, 0, 0);

  g.save();
  g.translate(Math.round(f.x), Math.round(f.y));
  const rect = [-halfW, -up, halfW * 2, up + down];
  if (opts.ring) {
    const sil = layer('sil', W, Hp);
    const c = sil.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, W, Hp);
    c.drawImage(art, 0, 0, W, Hp, 0, 0, W, Hp);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = opts.ring;
    c.fillRect(0, 0, W, Hp);
    c.globalCompositeOperation = 'source-over';
    for (const [ox, oy] of OUTLINE_STEPS) g.drawImage(sil, 0, 0, W, Hp, rect[0] + ox * 1.5, rect[1] + oy * 1.5, rect[2], rect[3]);
  }
  const effect = opts.frozen ? 'saturate(0.25) brightness(1.15)' : f.state === 'hit-recovery' && (f.t ?? 1) < 0.1 ? 'brightness(2.2)' : look?.filter ?? '';
  g.filter = [opts.tint, effect].filter(Boolean).join(' ') || 'none';
  g.drawImage(art, 0, 0, W, Hp, ...rect);
  g.restore();
}
