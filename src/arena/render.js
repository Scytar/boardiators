// Canvas renderer for the arena. Fighters are drawn with the gladiator sprite
// sheet (sprites.js), plume in the player's colour. Until the sheet loads, or
// if it can't, they fall back to boxes with their state written on them.
//
//   const r = createRenderer(canvas);
//   r.draw({ fighters: [{ f, player, me }], time })
//
// Each browser has its own Camera — its own point of view. A map says which
// kind it needs (maps.js `camera`): 'fit' frames the whole world on screen;
// 'follow' (the big maps) glides after your fighter, eased and clamped to the
// world's edges, with zoom / smoothing / look-ahead tunable in debug mode
// (CAMERA in sim.js).

import { TEAMS } from '../game.js';

/** Outline colour by relation to the viewer: white = you, blue = allies, red = enemies. */
const OUTLINE = { me: '#ffffff', ally: '#3b9bff', enemy: '#ff3b3b' };
import { MAP, PHYS, MP, CAMERA, TIME_SCALE, ATTACKS, attacksOf, attackBox, chariotX, arrowX, arrowY, arrowVy, arrowSize, ARROW, groundAt, platformY } from './sim.js';
import { paintColosseum } from './colosseum.js';
import { paintRuins, drawRuinsLight, drawRuinsFront } from './ruins.js';
import { onBackdrop } from './backdrops.js';
import { paintTimber } from './timber.js';
import { paintThemed } from './themed.js';
import { THEMES } from './themes.js';
import { paintMountains, drawMountainMist } from './mountains.js';
import { paintGrove, drawSign, onBackground } from './grove.js';
import { drawCreature, CREATURE_HEIGHT } from './creatures.js';
import { throwPopup, popupAt } from './popup-arc.js';
import { MOVE_BY_N } from './monster.js';
import { loadCreatureSheets, drawSheetCreature, SHEET_HEIGHT } from './creature-sheets.js';
import { ENEMY_KINDS } from './campaign.js';
import { loadSprites, loadChariot, CHARIOT, pickFrame, FRAME_W, FRAME_H, ANCHOR, SCALE } from './sprites.js';
import { drawPaperDoll } from './paperdoll.js';

const REF_W = 1280; // the classic view: what a 1280×720 map shows at zoom 1
const REF_H = 720;

export class Camera {
  constructor() {
    this.mapId = null;
    this.cx = 0; // world point at the centre of the view
    this.cy = 0;
    this.zoom = 1; // screen px per world px
    this.last = null; // time of the previous frame (ms)
    this.focus = null; // last fighter point we followed (kept while there's nobody to follow)
  }
  /** Call every frame with the canvas size (CSS px), the fighter to follow and the clock (ms). */
  update(viewW, viewH, target, time = 0) {
    const dt = this.last === null ? 0 : Math.min(0.1, Math.max(0, (time - this.last) / 1000));
    this.last = time;
    const fresh = this.mapId !== MAP.id; // a new map: snap, don't glide across the world
    if (fresh) this.mapId = MAP.id;
    if (MAP.camera !== 'follow') {
      this.zoom = Math.min(viewW / MAP.width, viewH / MAP.height);
      this.cx = MAP.width / 2;
      this.cy = MAP.height / 2;
      this.focus = null;
      return;
    }
    if (target) {
      // look a little ahead of where you're going (smoothed with everything else)
      this.focus = { x: target.x + (target.vx ?? 0) * CAMERA.lookAhead, y: target.y - PHYS.height };
    }
    const base = Math.min(viewW / REF_W, viewH / REF_H); // the classic view, fitted to the screen
    const wantZoom = Math.max(CAMERA.zoom * base, viewW / MAP.width); // never show beyond the world's sides
    const snap = fresh || dt === 0;
    const k = (rate) => (snap ? 1 : 1 - Math.exp(-rate * dt)); // frame-rate independent easing
    this.zoom += (wantZoom - this.zoom) * k(CAMERA.smoothing);
    const halfW = viewW / this.zoom / 2;
    const halfH = viewH / this.zoom / 2;
    const f = this.focus ?? { x: MAP.width / 2, y: MAP.height / 2 };
    const tx = halfW * 2 >= MAP.width ? MAP.width / 2 : Math.min(MAP.width - halfW, Math.max(halfW, f.x));
    const ty = halfH * 2 >= MAP.height ? MAP.height / 2 : Math.min(MAP.height - halfH, Math.max(halfH, f.y));
    this.cx += (tx - this.cx) * k(CAMERA.smoothing);
    this.cy += (ty - this.cy) * k(CAMERA.smoothing * 0.7); // the height is a little lazier, so jumps don't bob the view
  }
  /** Apply world → screen transform to a 2D context. */
  apply(g, viewW, viewH) {
    g.translate(viewW / 2, viewH / 2);
    g.scale(this.zoom, this.zoom);
    g.translate(-this.cx, -this.cy);
  }
}

// The state names, as shown on the boxes (sprites will replace these later).
export const STATE_LABEL = {
  idle: 'IDLE',
  walking: 'WALKING',
  dashing: 'DASHING',
  jumping: 'JUMPING',
  'jump-dashing': 'JUMP-DASHING',
  'hit-recovery': 'STAGGER',
  downed: 'DOWNED',
  attacking: 'ATTACK 1',
  'attacking-2': 'ATTACK 2',
  'attacking-3': 'ATTACK 3',
  'attacking-4': 'FINISHER',
  running: 'RUNNING',
  aiming: 'AIMING',
  impaled: 'IMPALED',
  blocking: 'BLOCKING',
  'branch-up': 'UP BRANCH',
  'branch-down': 'DOWN BRANCH',
  'branch-early': 'EARLY DASH',
  'branch-late': 'LATE DASH',
  'jump-attacking': 'JUMP-ATTACK',
  'dash-attacking': 'DASH-ATTACK',
  special: 'SPECIAL',
  volley: 'VOLLEY',
  sweeping: 'SWEEP',
  leaping: 'LEAP',
  plunging: 'PLUNGE',
  stuck: 'STUCK',
  'knocked-down': 'KNOCKED DOWN',
  summoning: 'SUMMONING',
  fallen: 'FALLEN',
  taunting: 'TAUNTING',
};

export function createRenderer(canvas) {
  const g = canvas.getContext('2d');
  const camera = new Camera();
  let viewW = 0;
  let viewH = 0;
  let sprites = null;
  let paperDoll = false; // feature flag: the paper-doll sword fighter (see .env.example)
  loadSprites().then((s) => (sprites = s));
  onBackdrop(() => worldCache.clear());
  onBackground(() => worldCache.clear()); // the painted forest arrived: repaint the grove maps with it
  let creatureSheets = {}; // the artist's sheets for the campaign's creatures, when present
  loadCreatureSheets(Object.fromEntries(Object.entries(ENEMY_KINDS).map(([k, v]) => [k, v.color]))).then((s) => (creatureSheets = s));
  let chariotImg = null;
  loadChariot().then((i) => (chariotImg = i));

  function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    viewW = Math.max(1, r.width);
    viewH = Math.max(1, r.height);
    const w = Math.round(viewW * dpr);
    const h = Math.round(viewH * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // The static part of each map is painted once into an offscreen canvas.
  const worldCache = new Map();
  const PAINTERS = { colosseum: paintColosseum, 'ruined-colosseum': paintRuins, 'holy-mountains': paintMountains };
  function drawWorld(time) {
    let img = worldCache.get(MAP.id);
    if (!img) worldCache.set(MAP.id, (img = MAP.theme === 'grove' ? paintGrove(MAP, 2) : MAP.theme === 'timber' ? paintTimber(MAP, 2) : THEMES[MAP.theme] ? paintThemed(MAP, 2) : (PAINTERS[MAP.id] ?? paintColosseum)(2)));
    g.drawImage(img, 0, 0, MAP.width, MAP.height);
    if (MAP.id === 'colosseum') {
      drawTorch(MAP.left + 4, 380, time, 1);
      drawTorch(MAP.right - 4, 380, time, -1);
    } else if (MAP.id === 'ruined-colosseum') {
      drawRuinsLight(g, time, drawTorch);
    }
  }
  function drawWorldFront(time) {
    if (MAP.id === 'holy-mountains') drawMountainMist(g, time);
    if (MAP.id === 'ruined-colosseum') drawRuinsFront(g, time);
  }

  /** A wall torch on a pillar's inner face, flickering. side: 1 = flame to the right of the wall. */
  function drawTorch(x, y, time, side) {
    const t = time / 1000;
    const flick = 0.85 + 0.15 * Math.sin(t * 13 + side) * Math.sin(t * 7.3 + x);
    // glow
    const glow = g.createRadialGradient(x + side * 14, y - 14, 4, x + side * 14, y - 14, 120 * flick);
    glow.addColorStop(0, 'rgba(255,170,70,0.35)');
    glow.addColorStop(1, 'rgba(255,140,50,0)');
    g.fillStyle = glow;
    g.fillRect(x + side * 14 - 130, y - 144, 260, 260);
    // bracket + cup
    g.fillStyle = '#2b2018';
    g.fillRect(side > 0 ? x : x - 14, y - 2, 14, 5);
    g.fillRect(x + side * 10 - 6, y - 10, 12, 10);
    // flame
    const fx = x + side * 10;
    const h = 22 * flick;
    g.fillStyle = '#ff8a2a';
    g.beginPath();
    g.moveTo(fx - 6, y - 9);
    g.quadraticCurveTo(fx - 7, y - 9 - h * 0.6, fx + Math.sin(t * 9) * 2, y - 9 - h);
    g.quadraticCurveTo(fx + 7, y - 9 - h * 0.6, fx + 6, y - 9);
    g.fill();
    g.fillStyle = '#ffe08a';
    g.beginPath();
    g.ellipse(fx, y - 13, 3, 6 * flick, 0, 0, Math.PI * 2);
    g.fill();
  }

  function text(str, x, y, size, color = '#fff', weight = 700) {
    g.font = `${weight} ${size}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = Math.max(2, size / 4);
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(10,8,12,0.85)';
    g.strokeText(str, x, y);
    g.fillStyle = color;
    g.fillText(str, x, y);
  }

  /** Speech balloon whose bottom tip points at (x, bottom). Balloon 40% opaque, text fully opaque. */
  function drawBalloon(msg, x, bottom) {
    const size = 15;
    const pad = 8;
    const maxW = 220;
    g.font = `600 ${size}px system-ui, sans-serif`;
    // Word wrap (long words get cut into pieces)
    const lines = [];
    let line = '';
    for (const word of msg.split(' ')) {
      let w = word;
      while (g.measureText(w).width > maxW) {
        let n = w.length - 1;
        while (n > 1 && g.measureText(w.slice(0, n)).width > maxW) n--;
        if (line) lines.push(line);
        lines.push(w.slice(0, n));
        line = '';
        w = w.slice(n);
      }
      const test = line ? `${line} ${w}` : w;
      if (g.measureText(test).width > maxW && line) {
        lines.push(line);
        line = w;
      } else line = test;
    }
    if (line) lines.push(line);
    const lh = size * 1.25;
    const w = Math.min(maxW, Math.max(...lines.map((l) => g.measureText(l).width))) + pad * 2;
    const h = lines.length * lh + pad * 2 - (lh - size);
    const tail = 8;
    const bx = Math.min(MAP.width - w - 4, Math.max(4, x - w / 2));
    const by = bottom - tail - h;
    g.save();
    g.globalAlpha = 0.4;
    g.fillStyle = '#f4efe6';
    g.beginPath();
    g.roundRect(bx, by, w, h, 10);
    const tx = Math.min(bx + w - 14, Math.max(bx + 14, x));
    g.moveTo(tx - 7, by + h);
    g.lineTo(tx, by + h + tail);
    g.lineTo(tx + 7, by + h);
    g.fill();
    g.restore();
    lines.forEach((l, i) => text(l, bx + w / 2, by + pad + size / 2 + i * lh, size, '#fff', 600));
  }

  // Time freeze: a flash at the caster of each new special (the freeze's range stays
  // invisible), and the pose each frozen fighter is held in.
  const seenSp = new Map(); // fighter id → last spId seen
  const waves = []; // { x, y, start, color }
  const heldFrames = new Map(); // fighter id → { row, col } while frozen
  function noteSpecial(f, player, time) {
    const sp = f.spId ?? 0;
    const prev = seenSp.get(f.id) ?? 0;
    if (sp > prev) waves.push({ x: f.x, y: f.y - PHYS.height / 2, start: time, color: player.color });
    seenSp.set(f.id, sp); // (also resets when a new match starts at 0)
  }
  const WAVE_MS = 250; // just the flash
  function drawWaves(time) {
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i];
      const age = (time - w.start) / WAVE_MS;
      if (age >= 1) {
        waves.splice(i, 1);
        continue;
      }
      g.save();
      const fl = g.createRadialGradient(w.x, w.y, 0, w.x, w.y, 140);
      fl.addColorStop(0, `rgba(255,255,255,${0.85 * (1 - age)})`);
      fl.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = fl;
      g.fillRect(w.x - 140, w.y - 140, 280, 280);
      g.restore();
    }
  }

  function drawFighter({ f, player, me, rel, say }, time) {
    noteSpecial(f, player, time);
    if (f.state === 'fallen') {
      if (me) {
        const left = Math.max(1, Math.ceil(PHYS.respawnTime - f.t / TIME_SCALE)); // f.t is game time
        text(`Fell into the abyss — back in ${left}…`, camera.cx, camera.cy, 30, '#fff');
      }
      return;
    }
    const w = PHYS.width;
    const h = PHYS.height;
    const x = f.x - w / 2;
    const y = f.y - h;
    const blink = f.invuln > 0 && Math.floor(time / 70) % 2 === 0;

    // Shadow
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.beginPath();
    g.ellipse(f.x, f.y + 2, w * 0.6, 6, 0, 0, Math.PI * 2);
    g.fill();

    if (me) drawCharge(f, time); // only you see your own charge
    if (f.state === 'special' && !(f.weapon && f.weapon !== 'sword')) drawSpin(f, player.color, true);
    if (player.kind && f.mph === 1) drawTelegraph(f, time);
    if (player.kind) { // a campaign creature: drawn in code (creatures.js)
      g.save();
      g.globalAlpha = blink ? 0.4 : 1;
      const ringC = OUTLINE[rel];
      const look = { frozen: f.freeze > 0, ring: ringC, tint: '' };
      if (f.mph === 1) { // anticipation: it crouches, shakes and flashes red for a full second before the move lands
        const k = f.mtl ?? 0;
        const flash = Math.sin(time / (130 - 80 * k)) > 0 ? 0.7 : 0.15;
        g.translate(f.x + Math.sin(time / 22) * 2.5 * k, f.y);
        g.scale(1 + 0.08 * k, 1 - 0.16 * k);
        g.translate(-f.x, -f.y);
        look.tint = `sepia(${0.4 + 0.5 * k}) saturate(${2 + 4 * k}) hue-rotate(-35deg) brightness(${1 + flash * k})`;
      }
      if (creatureSheets[player.kind]) { // one drawImage: a filter on it is a single pass
        g.filter = [ringC && `drop-shadow(1.5px 0 0 ${ringC}) drop-shadow(-1.5px 0 0 ${ringC}) drop-shadow(0 1.5px 0 ${ringC}) drop-shadow(0 -1.5px 0 ${ringC})`, look.tint].filter(Boolean).join(' ') || 'none';
        drawSheetCreature(g, creatureSheets[player.kind], f, time, { frozen: look.frozen });
      } else drawCreature(g, player.kind, f, time, look);
      g.restore();
    } else if (sprites) drawSprite(f, player, me, rel, blink, time);
    else drawBox(f, player, me, rel, blink, x, y, w, h);
    drawSlash(f, player.color);
    drawSkillFx(f, player.color);
    if (f.state === 'special' && !(f.weapon && f.weapon !== 'sword')) drawSpin(f, player.color, false);
    drawWeaponFx(f, player.color, time);
    if (f.state === 'blocking') drawGuard(f);
    drawOverhead({ f, player, me, say }, player.kind ? f.y - ((creatureSheets[player.kind] ? SHEET_HEIGHT : CREATURE_HEIGHT)[player.kind] ?? PHYS.height) : y);
  }

  /** Opacity through a phasing dash: fades down over the first 0.05 s, stays see-through, and fades back in over the last 0.05 s. */
  function dashPhaseAlpha(f) {
    const dur = PHYS.dashTime;
    const edge = Math.min(1, f.t / 0.05, (dur - f.t) / 0.05);
    return 1 - 0.7 * Math.max(0, edge);
  }

  /** The paper-doll fighter, in sprite pixels with the feet at (0, 0): drawSprite's transform applies. `ring`: its outline colour. */
  function paperDollPaint(f, color, time, ring) {
    const span = f.state === 'knocked-down' ? f.dur || 1 : attacksOf(f)[f.state]?.time || 0.6;
    const opts = {
      p: Math.min(1, Math.max(0, (f.t ?? 0) / Math.max(0.01, span))),
      clock: f.freeze > 0 ? 0 : (time / 1000) * TIME_SCALE, // frozen: the pose holds
      vy: f.vy ?? 0,
      color,
      weapon: f.weapon ?? 'sword',
    };
    if (ring) drawPaperDoll(g, f.state, { ...opts, ink: ring, grow: 1.2 }); // the outline pass, then the figure on top
    drawPaperDoll(g, f.state, opts);
  }

  // Sprite sheets with the team outline and the frozen look already baked in, once per sheet and variant: at draw time
  // each fighter is a plain drawImage, with no canvas filter (a filter pass per draw was the cost with many fighters).
  const bakedSheets = new WeakMap();
  function bakedSheet(sheet, ring, frozen) {
    let per = bakedSheets.get(sheet);
    if (!per) { per = new Map(); bakedSheets.set(sheet, per); }
    const key = `${ring ?? ''}|${frozen ? 1 : 0}`;
    let c = per.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = sheet.width;
    c.height = sheet.height;
    const cx = c.getContext('2d');
    const filters = [
      frozen && 'saturate(0.25) brightness(1.15)', // frozen in time: drained of colour
      ring && `drop-shadow(1px 0 0 ${ring}) drop-shadow(-1px 0 0 ${ring}) drop-shadow(0 1px 0 ${ring}) drop-shadow(0 -1px 0 ${ring})`,
    ].filter(Boolean);
    cx.filter = filters.join(' ') || 'none';
    cx.drawImage(sheet, 0, 0);
    per.set(key, c);
    return c;
  }

  /** A dark aura behind a Fatal fighter (0 HP, still standing): a soft ellipse around the body that breathes. */
  function drawFatalAura(f, time) {
    const b = 0.5 + 0.5 * Math.sin(time / 380);
    const r = 48 + 6 * b;
    g.save();
    g.translate(f.x, f.y - PHYS.height / 2);
    g.scale(1, 1.35);
    const grad = g.createRadialGradient(0, 0, 4, 0, 0, r);
    grad.addColorStop(0, `rgba(8,4,10,${(0.55 + 0.2 * b).toFixed(2)})`);
    grad.addColorStop(0.6, `rgba(8,4,10,${(0.3 + 0.1 * b).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(8,4,10,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  function drawSprite(f, player, me, rel, blink, time) {
    if (player.fatal) drawFatalAura(f, time);
    let fr = f.freeze > 0 ? heldFrames.get(f.id) : null;
    if (!fr) fr = pickFrame(f, time);
    if (f.freeze > 0) heldFrames.set(f.id, fr);
    else heldFrames.delete(f.id);
    const { row, col } = fr;
    const sheet = sprites.sheetFor(player.color);
    g.save();
    g.imageSmoothingEnabled = false;
    g.globalAlpha = (blink ? 0.4 : 1) * phase;
    g.translate(Math.round(f.x), Math.round(f.y));
    g.scale(f.facing < 0 ? -SCALE : SCALE, SCALE);
    // an outline says who is who: white = you, blue = allies, red = enemies (baked in: no filters at draw time)
    const ring = OUTLINE[rel];
    const pd = paperDoll; // the paper doll draws every weapon (see paperdoll.js)
    const src = pd || (!ring && !f.freeze) ? sheet : bakedSheet(sheet, ring, f.freeze > 0);
    // a phasing dash (the scepter's) fades the fighter out and back in, so the ghosting reads clearly
    const phase = f.weapon === 'scepter' && (f.state === 'dashing' || f.state === 'jump-dashing') ? dashPhaseAlpha(f) : 1;
    const paint = () => (pd ? paperDollPaint(f, player.color, time, ring) : g.drawImage(src, col * FRAME_W, row * FRAME_H, FRAME_W, FRAME_H, -ANCHOR.x, -ANCHOR.y, FRAME_W, FRAME_H));
    paint();
    if ((f.state === 'hit-recovery' || f.state === 'downed') && f.t < 0.1) {
      g.filter = 'none';
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.6;
      paint();
    }
    g.restore();
  }

  /** Charging MP: a blue glow at your own feet, brighter per section charged. Others never see it. */
  function drawTelegraph(f, time) {
    // where the monster's move is going to land: red, filling in as the second runs out
    const m = MOVE_BY_N[f.mvi];
    if (!m) return;
    const k = f.mtl ?? 0;
    const dir = f.facing < 0 ? -1 : 1;
    const pulse = 0.5 + 0.5 * Math.sin(time / (140 - 90 * k));
    g.save();
    g.fillStyle = `rgba(255,50,40,${0.12 + 0.3 * k})`;
    g.strokeStyle = `rgba(255,${90 - 60 * pulse},60,${0.55 + 0.4 * pulse})`;
    g.lineWidth = 3;
    if (m.shape === 'ring') {
      g.beginPath();
      g.ellipse(f.x, f.y, m.r, m.r * 0.18, 0, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.ellipse(f.x, f.y, m.r * k, m.r * 0.18 * k, 0, 0, Math.PI * 2);
      g.fill();
    } else {
      const len = m.shape === 'front' ? m.w : m.w;
      const hgt = m.shape === 'front' ? m.h : 56;
      const x0 = dir > 0 ? f.x : f.x - len;
      g.strokeRect(x0, f.y - hgt, len, hgt);
      g.fillRect(dir > 0 ? x0 : x0 + len * (1 - k), f.y - hgt, len * k, hgt);
      g.beginPath(); // an arrow head at the far end
      const ex = f.x + dir * len;
      g.moveTo(ex, f.y - hgt / 2);
      g.lineTo(ex - dir * 18, f.y - hgt / 2 - 12);
      g.lineTo(ex - dir * 18, f.y - hgt / 2 + 12);
      g.closePath();
      g.fillStyle = 'rgba(255,70,50,0.8)';
      g.fill();
    }
    g.restore();
  }

  function drawCharge(f, time) {
    const lv = f.charging && f.holdT >= MP.showAfter ? 1 + Math.floor(f.charge / MP.section) : 0;
    if (!lv) return;
    const pulse = 0.75 + 0.25 * Math.sin(time / 90);
    const r = 34 + 10 * Math.min(lv, 4);
    g.save();
    const glow = g.createRadialGradient(f.x, f.y - PHYS.height * 0.45, 6, f.x, f.y - PHYS.height * 0.45, r * 1.6);
    glow.addColorStop(0, `rgba(120,170,255,${0.25 * pulse * Math.min(lv, 3)})`);
    glow.addColorStop(1, 'rgba(80,130,255,0)');
    g.fillStyle = glow;
    g.fillRect(f.x - r * 1.6, f.y - PHYS.height * 0.45 - r * 1.6, r * 3.2, r * 3.2);
    g.strokeStyle = `rgba(150,195,255,${0.8 * pulse})`;
    g.lineWidth = 3;
    g.beginPath();
    g.ellipse(f.x, f.y + 2, r * 0.9, 8, 0, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }

  /** The special's spin: a flat ring around the body, with the blade's bright arc sweeping it twice. */
  function drawSpin(f, color, back) {
    const [a0, a1] = ATTACKS.special.active;
    if (f.t < a0 || f.t > a1 + 0.08) return;
    const cx = f.x;
    const cy = f.y - PHYS.height * 0.42;
    const rx = 104;
    const ry = 20;
    const p = Math.min(1, (f.t - a0) / (a1 - a0));
    const head = p * Math.PI * 4 * f.facing; // two full turns
    const fade = f.t > a1 ? 1 - (f.t - a1) / 0.08 : 1;
    g.save();
    g.lineCap = 'butt';
    // the back half of the ring is drawn behind the fighter, the front half in front
    const n = 28;
    for (let i = 0; i < n; i++) {
      const a = head - f.facing * (i / n) * Math.PI * 1.2; // trail behind the blade
      const b = head - f.facing * ((i + 1) / n) * Math.PI * 1.2;
      const inFront = Math.sin((a + b) / 2) > 0;
      if (inFront === back) continue;
      const k = 1 - i / n;
      g.globalAlpha = fade * (0.15 + 0.75 * k);
      g.strokeStyle = i < 3 ? '#fffaf0' : color;
      g.lineWidth = 3 + 9 * k;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
      g.lineTo(cx + Math.cos(b) * rx, cy + Math.sin(b) * ry);
      g.stroke();
    }
    g.restore();
  }

  // Slash trails ("slash spheres") for the swings, sweeping along with each hit window of the move.
  // Angles are for a fighter facing right: 0 = forward, positive = down. `ry`: the arc's squashed height.
  // Several windows in a move: odd ones sweep back the other way (`spin` keeps going round).
  const THRUST = { from: -6, to: 8, r: 150, ry: 12, fwd: 6, up: 0.52 };
  const SLASHES = {
    'jump-attacking': { from: -110, to: 75, r: 78, fwd: 8, up: 0.55 }, // top → bottom
    'dash-attacking': { from: 40, to: -120, r: 100, fwd: 22, up: 0.75 }, // bottom → top, huge
    // the combo: two flat horizontal sweeps, a rising diagonal and a top → bottom finisher
    attacking: { from: 160, to: -10, r: 92, ry: 16, fwd: 6, up: 0.52 }, // behind → front, along the near side
    'attacking-2': { from: -5, to: -165, r: 92, ry: 16, fwd: 6, up: 0.52 }, // front → behind, along the far side
    'attacking-3': { from: 70, to: -60, r: 100, ry: 60, fwd: 6, up: 0.5 }, // low front → high: rising diagonal
    'attacking-4': { from: -115, to: 80, r: 96, fwd: 10, up: 0.62 }, // top → bottom
    'branch-up': { from: 75, to: -150, r: 104, fwd: 6, up: 0.55 },
    'branch-down': { from: -140, to: 85, r: 112, fwd: 10, up: 0.75 },
    'branch-early': { stab: true, reach: 170, up: 0.5 }, // the blade from the hip out to the lunge's end
    'branch-late': { from: 160, to: -15, r: 100, ry: 22, fwd: 0, up: 0.5 },
  };
  // The axe's chops: tall, heavy arcs.
  const AXE_SLASHES = {
    attacking: { from: -125, to: 55, r: 104, fwd: 6, up: 0.75 },
    'attacking-2': { from: -125, to: 55, r: 104, fwd: 6, up: 0.75 },
    'attacking-3': { from: -140, to: 90, r: 120, fwd: 10, up: 0.85 },
    'jump-attacking': { from: -120, to: 80, r: 100, fwd: 8, up: 0.6 },
    'dash-attacking': { from: 60, to: -130, r: 120, fwd: 20, up: 0.8 },
    axe1: { from: 80, to: -140, r: 120, fwd: 6, up: 0.6 }, // the heavy up swing
    axe1b: { from: -150, to: 95, r: 140, fwd: 10, up: 0.9 }, // and the heavy down swing
    'branch-up': { from: 70, to: -120, r: 82, fwd: 4, up: 0.5 },
    'branch-down': { from: -145, to: 90, r: 130, fwd: 10, up: 0.9 },
    'branch-early': { from: -120, to: 240, r: 100, ry: 46, fwd: 0, up: 0.55, spin: true },
    'branch-late': { from: 180, to: -180, r: 108, ry: 20, fwd: 0, up: 0.5, spin: true },
  };
  // The spear swings through the same sphere: thrusts are thin arcs, the finisher and the impale's swing wide ones.
  const SPEAR_SLASHES = {
    // thrusts: the spear's tip travels from the hand out to the reach (see drawStab)
    attacking: { stab: true, reach: 165, up: 0.52 },
    'attacking-2': { stab: true, reach: 165, up: 0.5 },
    'attacking-3': { from: 150, to: -15, r: 160, ry: 24, fwd: 0, up: 0.55 },
    'jump-attacking': { from: -60, to: 55, r: 125, ry: 60, fwd: 6, up: 0.55 },
    'dash-attacking': { stab: true, reach: 225, up: 0.52 },
    spear1: { from: -115, to: 85, r: 175, fwd: 6, up: 0.75 }, // the heavy overhead swing
    spear2: { from: 0, to: 360, r: 130, ry: 24, fwd: 0, up: 0.5, spin: true }, // four spins, one per hit
    'branch-up': [{ from: 80, to: -135, r: 140, fwd: 4, up: 0.55 }, { stab: true, reach: 180, up: 0.4, ang: -38 }], // a slash up, then a diagonal stab
    'branch-down': { stab: true, reach: 165, up: 0.52, jitter: 10 }, // each of the eight stabs leans up to ±10° at random
    'branch-early': { stab: true, reach: 190, up: 0.52 },
    'branch-late': [{ stab: true, reach: 160, up: 0.52 }, { from: 10, to: 190, r: 130, ry: 30, fwd: 0, up: 0.5 }], // the impaling stab, then the swing back that throws them behind
  };
  // The scepter: thrusts are long thin stabs, the blink slash a fast arc, the ice spear's stab goes down, the shockwave a ring
  const SCEPTER_SLASHES = {
    // the telekinetic double slash: two wide arcs, the second mirrored
    attacking: { from: -70, to: 70, r: 150, ry: 36, fwd: 0, up: 0.5 },
    'attacking-2': { from: 70, to: -70, r: 150, ry: 36, fwd: 0, up: 0.5 },
    'branch-early': { from: -120, to: 240, r: 96, ry: 40, fwd: 0, up: 0.55, spin: true },
    'branch-late': { from: 180, to: -180, r: 100, ry: 22, fwd: 0, up: 0.5, spin: true },
    'jump-attacking': { stab: true, reach: 120, up: 0.7, ang: 50 },
  };
  // the bow's uppercut
  const BOW_SLASHES = { 'branch-up': { from: 80, to: -120, r: 66, fwd: 6, up: 0.5 } };
  /** A stab: the blade/point travels from near the fighter's hand to `reach` (px), a bright streak behind the tip. `ang`: degrees (negative = up). */
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  function drawStab(f, sl, p, alpha, color) {
    const ang = ((sl.ang ?? 0) * Math.PI) / 180;
    const bx = f.x + f.facing * 12;
    const by = f.y - PHYS.height * sl.up;
    const e = easeInOut(p); // slow start, a snap through the middle, settles on the point
    const tip = 18 + (sl.reach - 18) * e;
    const dx = f.facing * Math.cos(ang);
    const dy = Math.sin(ang);
    const back = Math.max(10, tip * 0.7); // how much of the shaft trails behind the tip
    g.save();
    g.lineCap = 'round';
    for (let i = 0; i < 6; i++) { // tapered: thin near the hand, thick at the point
      const k0 = i / 6;
      const k1 = (i + 1) / 6;
      g.globalAlpha = alpha * (0.25 + 0.7 * k1);
      g.lineWidth = 3 + 11 * k1;
      g.strokeStyle = color;
      g.beginPath();
      g.moveTo(bx + dx * (tip - back * (1 - k0)), by + dy * (tip - back * (1 - k0)));
      g.lineTo(bx + dx * (tip - back * (1 - k1)), by + dy * (tip - back * (1 - k1)));
      g.stroke();
      g.strokeStyle = '#fffaf0';
      g.lineWidth = 1.5 + 4 * k1;
      g.stroke();
    }
    g.globalAlpha = alpha; // the point
    g.fillStyle = '#fffaf0';
    g.beginPath();
    g.moveTo(bx + dx * (tip + 16), by + dy * (tip + 16));
    g.lineTo(bx + dx * (tip - 6) - dy * 7, by + dy * (tip - 6) + dx * 7);
    g.lineTo(bx + dx * (tip - 6) + dy * 7, by + dy * (tip - 6) - dx * 7);
    g.closePath();
    g.fill();
    g.restore();
  }
  function drawArc(f, sl, p, alpha, color) {
    const cx = f.x + f.facing * sl.fwd;
    const cy = f.y - PHYS.height * sl.up;
    const end = sl.from + (sl.to - sl.from) * p;
    const start = sl.from + (end - sl.from) * Math.max(0, 1 - 0.75 / Math.max(p, 0.01)); // trail length ≈ 75% of the sweep
    const pts = [];
    const n = 36;
    for (let i = 0; i <= n; i++) {
      const a = ((start + ((end - start) * i) / n) * Math.PI) / 180;
      pts.push([cx + f.facing * Math.cos(a) * sl.r, cy + Math.sin(a) * (sl.ry ?? sl.r)]);
    }
    g.save();
    g.lineCap = 'butt';
    // tapered: thin at the old end, thick at the blade
    for (let i = 1; i < pts.length; i++) {
      const k = i / (pts.length - 1);
      g.globalAlpha = alpha * (0.15 + 0.6 * k);
      g.strokeStyle = color;
      g.lineWidth = 4 + 16 * k;
      g.beginPath();
      g.moveTo(...pts[i - 1]);
      g.lineTo(...pts[i]);
      g.stroke();
      g.globalAlpha = alpha * (0.3 + 0.7 * k);
      g.strokeStyle = '#fffaf0';
      g.lineWidth = 2 + 5 * k;
      g.stroke();
    }
    g.restore();
  }
  /** The scepter's flame thrower: a cone of flames in front, flickering, for the skill's two seconds. */
  function drawFlame(f) {
    if (f.t < 0 || f.t > 2) return;
    g.save();
    g.globalAlpha = 0.85;
    for (let i = 0; i < 9; i++) {
      const x = f.x + f.facing * (30 + i * 16 + 4 * Math.sin(f.t * 20 + i));
      const y = f.y - PHYS.height * 0.55 + Math.sin(f.t * 12 + i) * 4;
      const h = 22 + 8 * Math.sin(f.t * 16 + i * 2);
      g.fillStyle = i % 2 ? '#ff9a2a' : '#ffd05a';
      g.beginPath(); g.moveTo(x - 10, y + 12); g.lineTo(x, y - h); g.lineTo(x + 10, y + 12); g.closePath(); g.fill();
    }
    g.restore();
  }

  /** An ignited fighter: small flames licking around the body, flickering. */
  function drawBurning(f, time) {
    g.save();
    g.globalAlpha = 0.9;
    for (let i = 0; i < 3; i++) {
      const x = f.x + (i - 1) * 9;
      const y = f.y - PHYS.height * 0.3 - Math.abs(Math.sin(time / 90 + i)) * 10;
      g.fillStyle = i === 1 ? '#ffd05a' : '#ff7a2a';
      g.beginPath(); g.arc(x, y, 4 + (i % 2), 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }

  function drawSlash(f, color) {
    if (f.burn) drawBurning(f, performance.now());
    if (f.weapon === 'scepter' && f.state === 'flame') drawFlame(f);
    const w = f.weapon ?? 'sword';
    if (w === 'scepter' && f.state === 'branch-down') return drawSpikes(f, color);
    const sl = (w === 'sword' ? SLASHES : w === 'axe' ? AXE_SLASHES : w === 'spear' ? SPEAR_SLASHES : w === 'bow' ? BOW_SLASHES : w === 'scepter' ? SCEPTER_SLASHES : null)?.[f.state];
    const m = attacksOf(f)[f.state];
    if (!sl || !m) return;
    const fade = 0.14; // the trail lingers a little after the hit window
    const spans = m.wins.map((win) => win.at);
    if (m.swing) spans.push(m.swing); // the impale's swing is a sweep of its own
    spans.forEach(([a0, a1], i) => {
      let s = Array.isArray(sl) ? sl[i] ?? sl.at(-1) : sl; // (a move can draw each window differently)
      if (s.stab) { // the point starts out a little before the hit and arrives by its end
        const from = a0 - 0.06;
        if (f.t < from || f.t > a1 + fade) return;
        if (s.jitter) { // a steady pseudo-random lean per stab (not per frame)
          const h = Math.sin((f.atkId ?? 0) * 131.7 + i * 17.3) * 43758.5453;
          s = { ...s, ang: (s.ang ?? 0) + s.jitter * (2 * (h - Math.floor(h)) - 1) };
        }
        drawStab(f, s, Math.min(1, (f.t - from) / (a1 - from)), f.t > a1 ? 1 - (f.t - a1) / fade : 1, color);
        return;
      }
      if (f.t < a0 || f.t > a1 + fade) return;
      const p = Math.min(1, (f.t - a0) / Math.max(0.01, a1 - a0));
      const alpha = f.t > a1 ? 1 - (f.t - a0 - (a1 - a0)) / fade : 1;
      let arc = s;
      if (m.swing && i === spans.length - 1) arc = { from: 0, to: 180, r: 100, ry: 22, fwd: 0, up: 0.5 };
      else if (i % 2 === 1 && !s.spin && !Array.isArray(sl)) arc = { ...s, from: s.to, to: s.from };
      drawArc(f, arc, easeInOut(p), alpha, color); // ease-in-out: a wind-up, then the blow lands with a snap
    });
  }

  /** A blocked arrow: a bright guard arc in front of the fighter that fades with the short stagger. */
  function drawGuard(f) {
    const dur = f.rec || PHYS.flinchRecovery * PHYS.blockFactor;
    const k = Math.min(1, (f.t ?? 0) / Math.max(0.05, dur));
    g.save();
    g.globalAlpha = 1 - 0.7 * k;
    g.strokeStyle = '#ffe9b0';
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.beginPath();
    g.arc(f.x - f.facing * 6, f.y - PHYS.height * 0.55, 44, f.facing > 0 ? -1.0 : Math.PI - 1.0, f.facing > 0 ? 1.0 : Math.PI + 1.0);
    g.stroke();
    g.restore();
  }

  /** The spear's thrust streak, the axe's ground slam and the bow's draw flash (the arrows themselves: drawArrows). */
  function drawWeaponFx(f, color, time) {
    const w = f.weapon;
    if (!w || w === 'sword') return;
    if (f.state === 'axe2') return drawThrownAxe(f, color);
    if (f.state === 'axe3c') return drawShockwave(f);
    if (f.state === 'aimcast' || f.state === 'aimshot') return drawEtherealAim(f, color, time);
    const m = attacksOf(f)[f.state];
    if (!m && !(w === 'bow' && f.state === 'aiming')) return; // (aiming has no move data: its preview still draws)
    if (w === 'axe' && f.state === 'special') {
      const [a0, a1] = m.active;
      const fade = 0.25;
      if (f.t < a0 || f.t > a1 + fade) return;
      const p = Math.min(1, (f.t - a0) / (a1 - a0 + fade));
      g.save();
      g.globalAlpha = 1 - p;
      g.strokeStyle = '#ffe9b0';
      g.lineWidth = 6 - 3 * p;
      g.beginPath();
      g.ellipse(f.x, f.y - 6, 40 + 90 * p, 8 + 8 * p, 0, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    } else if (w === 'bow' && (f.state === 'aiming' || f.state === 'attacking' || (f.state === 'attacking-2' && f.nShot < 1))) {
      // aim mode, from the first frame until the second arrow is loosed: the bow raised at the aim angle (the string drawn back
      // while aiming, an arrow nocked until the first shot), and where an arrow would fly
      const ang = ((f.aim ?? 0) * Math.PI) / 180;
      const first = (m?.shoot?.[0]?.at ?? 0.04) + (f.state === 'attacking' ? f.shotDelay ?? 0 : 0);
      const aiming = f.state === 'aiming';
      const nocked = aiming || (f.state === 'attacking' && f.t < first);
      const pull = aiming ? Math.min(1, f.t / 0.2) : f.state === 'attacking' && f.t < first ? 1 : 0;
      const x0 = f.x + f.facing * 24;
      const y0 = f.y - PHYS.height * 0.62;
      g.save();
      g.strokeStyle = color;
      g.lineWidth = 4;
      g.globalAlpha = 0.95;
      g.translate(x0, y0);
      g.rotate(f.facing > 0 ? ang : -ang);
      g.scale(f.facing, 1);
      g.beginPath();
      g.arc(-6, 0, 30, -1.1, 1.1); // the bow
      g.stroke();
      const sx = 5 - 22 * pull;
      g.strokeStyle = '#fffaf0';
      g.lineWidth = 1.5;
      g.beginPath(); // the string
      g.moveTo(-6 + 13.5, -26.5);
      g.lineTo(sx, 0);
      g.lineTo(-6 + 13.5, 26.5);
      g.stroke();
      if (nocked) { // the arrow on the string
        g.lineWidth = 2.5;
        g.beginPath();
        g.moveTo(sx, 0);
        g.lineTo(40, 0);
        g.stroke();
        g.fillStyle = '#fffaf0';
        g.beginPath();
        g.moveTo(50, 0);
        g.lineTo(38, -5);
        g.lineTo(38, 5);
        g.fill();
      }
      g.restore();
    } else if (w === 'bow' && m.shoot && typeof m.shoot[0].at === 'number') {
      const first = m.shoot[0].at;
      if (f.t > first + 0.18) return;
      const pull = Math.min(1, f.t / first); // the bow draws, then snaps
      g.save();
      g.strokeStyle = color;
      g.lineWidth = 4;
      g.globalAlpha = 0.9;
      g.translate(f.x + f.facing * 24, f.y - PHYS.height * 0.62);
      if (/^(attacking|branch-early|branch-late)/.test(f.state)) g.rotate(f.facing > 0 ? ((f.aim ?? 0) * Math.PI) / 180 : -((f.aim ?? 0) * Math.PI) / 180); // the fixed aim keeps the bow tilted
      g.scale(f.facing, 1);
      g.beginPath();
      g.arc(-6, 0, 26, -1.1, 1.1); // the bow
      g.stroke();
      g.strokeStyle = '#fffaf0';
      g.lineWidth = 1.5;
      g.beginPath(); // the string, drawn back until the release
      g.moveTo(-6 + 11, -23);
      g.lineTo(f.t > first ? 5 : 5 - 22 * pull, 0);
      g.lineTo(-6 + 11, 23);
      g.stroke();
      g.restore();
    }
  }


  /** MP2 of the axe: the axe flies out along the ground and is pulled back by a golden hand-chain. */
  function drawThrownAxe(f, color) {
    const m = attacksOf(f).axe2;
    const [o, b] = m.wins;
    const n = o.fwd[0];
    const far = o.fwd[1];
    const k = f.t < o.at[0] ? 0 : f.t <= o.at[1] ? (f.t - o.at[0]) / (o.at[1] - o.at[0]) : f.t < b.at[0] ? 1 : f.t <= b.at[1] ? 1 - (f.t - b.at[0]) / (b.at[1] - b.at[0]) : 0;
    if (f.t > b.at[1] + 0.1) return;
    const pos = n + (far - n) * k;
    const hx = f.x + f.facing * 20;
    const hy = f.y - PHYS.height * 0.62;
    const ax = f.x + f.facing * pos;
    const ay = f.y - PHYS.height * 0.55;
    g.save();
    g.lineCap = 'round';
    g.globalAlpha = 0.55; // the magic hands' chain
    g.strokeStyle = '#ffe9b0';
    g.lineWidth = 3;
    g.setLineDash([8, 6]);
    g.beginPath(); g.moveTo(hx, hy); g.lineTo(ax, ay); g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
    g.translate(ax, ay);
    g.rotate(f.t * 26 * f.facing); // the axe spins as it flies
    g.strokeStyle = '#8a6a3a';
    g.lineWidth = 5;
    g.beginPath(); g.moveTo(-26, 0); g.lineTo(26, 0); g.stroke();
    g.fillStyle = '#dfe6ee';
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(14, 0); g.quadraticCurveTo(34, -34, 40, 0); g.quadraticCurveTo(34, 34, 14, 0); g.fill(); g.stroke();
    g.restore();
  }

  /** MP3 of the axe: the shockwave along the ground (the hit window's reach). */
  /** The scepter's down branch: earth spikes rise from the ground in front, near first, then fade back down. */
  function drawSpikes(f, color) {
    const m = attacksOf(f)[f.state];
    const [a0, a1] = m.wins[0].at;
    if (f.t < a0 - 0.04 || f.t > a1 + 0.25) return;
    const rise = Math.min(1, (f.t - a0 + 0.04) / 0.08);
    const fade = f.t > a1 ? Math.max(0, 1 - (f.t - a1) / 0.25) : 1;
    g.save();
    g.globalAlpha = fade;
    g.fillStyle = '#b08a5a';
    g.strokeStyle = color;
    g.lineWidth = 2;
    for (const side of [1, -1]) { // both sides of the caster
      for (let i = 0; i < 4; i++) {
        const d = 40 + i * 28; // distance from the caster
        const h = (64 - i * 9) * rise; // taller than before
        const x = f.x + side * d;
        const y = groundAt(x)?.y ?? f.y;
        g.beginPath();
        g.moveTo(x - 10, y);
        g.lineTo(x, y - h);
        g.lineTo(x + 10, y);
        g.closePath();
        g.fill();
        g.stroke();
      }
    }
    g.restore();
  }

  function drawShockwave(f) {
    const [a0, a1] = attacksOf(f).axe3c.wins[0].at;
    if (f.t < a0 || f.t > a1 + 0.3) return;
    const p = Math.min(1, (f.t - a0) / (a1 - a0 + 0.3));
    g.save();
    g.globalAlpha = 1 - p;
    g.strokeStyle = '#ffe9b0';
    g.lineWidth = 8 * (1 - p) + 2;
    g.beginPath();
    g.ellipse(f.x, f.y - 4, 30 + (MAP.right - MAP.left) * 0.5 * p, 6 + 22 * p, 0, 0, Math.PI * 2); // the whole arena
    g.stroke();
    g.restore();
  }

  /** MP3 of the bow and the spear: the weapon raised at the aim angle, a ghostly glow gathering, then the flash of the shot. */
  function drawEtherealAim(f, color, time) {
    const w = f.weapon;
    const casting = f.state === 'aimcast';
    const m = attacksOf(f)[f.state];
    const ang = ((f.aim ?? 0) * Math.PI) / 180;
    const k = casting ? Math.min(1, f.t / m.time) : Math.max(0, 1 - f.t / m.time);
    g.save();
    g.translate(f.x + f.facing * 24, f.y - PHYS.height * 0.62);
    g.rotate(f.facing > 0 ? ang : -ang);
    g.scale(f.facing, 1);
    if (w === 'bow') {
      g.strokeStyle = color;
      g.lineWidth = 4;
      g.beginPath(); g.arc(-6, 0, 34, -1.1, 1.1); g.stroke();
      const pull = casting ? Math.min(1, f.t / 0.25) : 0;
      g.strokeStyle = '#fffaf0';
      g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(-6 + 15, -31); g.lineTo(5 - 26 * pull, 0); g.lineTo(-6 + 15, 31); g.stroke();
    } else { // the spear held back over the shoulder, point forward
      g.translate(-18, 0);
      g.strokeStyle = '#d9c9a0';
      g.lineWidth = 5;
      g.beginPath(); g.moveTo(-60, 0); g.lineTo(60, 0); g.stroke();
      g.fillStyle = '#fffaf0';
      g.beginPath(); g.moveTo(84, 0); g.lineTo(58, -8); g.lineTo(58, 8); g.fill();
    }
    const r = 12 + 26 * k + 3 * Math.sin(time / 60);
    const gl = g.createRadialGradient(56, 0, 0, 56, 0, r);
    gl.addColorStop(0, `rgba(255,255,255,${0.9 * k})`);
    gl.addColorStop(1, 'rgba(190,220,255,0)');
    g.fillStyle = gl;
    g.fillRect(56 - r, -r, r * 2, r * 2);
    g.restore();
  }

  /** Arrows in flight: a shaft with a head and fletching, a short glow trail behind. */
  function drawArrows(f, color) {
    for (const a of f.arrows ?? []) {
      const hx = arrowX(a);
      const hy = arrowY(a);
      g.save();
      g.translate(hx, hy);
      g.scale(a.dir, 1);
      g.rotate(Math.atan2(arrowVy(a), Math.abs(a.speed))); // it points where it's going: nose down as it falls
      if (a.eth === 5) { // lightning: a jagged bolt along its way, its kink pattern fixed by its id
        const [len] = arrowSize(a);
        g.strokeStyle = '#fff6b0';
        g.lineWidth = 3;
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.beginPath();
        g.moveTo(-len, 0);
        for (let k = 1; k <= 6; k++) g.lineTo(-len + (len / 6) * k, (k % 2 ? 1 : -1) * (5 + ((a.id * 7 + k * 13) % 5)));
        g.stroke();
        g.restore();
        continue;
      }
      if (a.eth === 6) { // a meteor: a burning rock with a fiery trail behind it (up, once it's falling)
        g.fillStyle = 'rgba(255,140,40,0.4)';
        g.beginPath(); g.moveTo(-110, 0); g.lineTo(-8, -18); g.lineTo(-8, 18); g.closePath(); g.fill();
        g.fillStyle = '#5a2a14';
        g.beginPath(); g.arc(0, 0, 16, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#ff7a2a';
        g.beginPath(); g.arc(0, 0, 9, 0, Math.PI * 2); g.fill();
        g.restore();
        continue;
      }
      if (a.eth === 3 || a.eth === 4) { // the scepter's magic: a firebolt (a glowing orb with a flame trail), an ice spear (a cold blue shard)
        const [len, h] = arrowSize(a);
        const fire = a.eth === 3;
        g.globalAlpha = 0.85;
        const trail = g.createLinearGradient(-len * 2, 0, 0, 0);
        trail.addColorStop(0, 'rgba(255,120,40,0)');
        trail.addColorStop(1, fire ? 'rgba(255,170,60,0.85)' : 'rgba(170,230,255,0.85)');
        g.fillStyle = trail;
        g.beginPath(); g.moveTo(-len * 2, 0); g.lineTo(-len * 0.2, -h * 0.4); g.lineTo(0, 0); g.lineTo(-len * 0.2, h * 0.4); g.closePath(); g.fill();
        g.globalAlpha = 1;
        g.fillStyle = fire ? '#ff7a2a' : '#bfefff';
        g.beginPath();
        if (fire) g.arc(0, 0, h * 0.5, 0, Math.PI * 2); // the orb
        else { g.moveTo(14, 0); g.lineTo(-len * 0.4, -h * 0.5); g.lineTo(-len * 0.5, 0); g.lineTo(-len * 0.4, h * 0.5); g.closePath(); } // the shard
        g.fill();
        if (fire) { g.fillStyle = '#ffe7a0'; g.beginPath(); g.arc(0, 0, h * 0.22, 0, Math.PI * 2); g.fill(); }
        g.restore();
        continue;
      }
      if (a.eth) { // ethereal: a big, pale, glowing shape with a long ghostly trail
        const [len, h] = arrowSize(a);
        const grad = g.createLinearGradient(-len * 2.2, 0, 0, 0);
        grad.addColorStop(0, 'rgba(200,225,255,0)');
        grad.addColorStop(1, 'rgba(235,245,255,0.75)');
        g.fillStyle = grad;
        g.beginPath(); g.moveTo(-len * 2.2, 0); g.lineTo(-len * 0.2, -h * 0.45); g.lineTo(0, 0); g.lineTo(-len * 0.2, h * 0.45); g.closePath(); g.fill();
        g.globalAlpha = 0.9;
        g.strokeStyle = '#f4faff';
        g.lineWidth = a.eth === 2 ? 7 : 9;
        g.beginPath(); g.moveTo(-len, 0); g.lineTo(-8, 0); g.stroke();
        g.fillStyle = '#ffffff';
        g.beginPath(); g.moveTo(8, 0); g.lineTo(-24, -h * 0.55); g.lineTo(-24, h * 0.55); g.closePath(); g.fill();
        g.restore();
        continue;
      }
      const grad = g.createLinearGradient(-ARROW.len * 1.6, 0, 0, 0);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(1, color);
      g.strokeStyle = grad;
      g.lineWidth = 5;
      g.globalAlpha = 0.55;
      g.beginPath(); g.moveTo(-ARROW.len * 1.6, 0); g.lineTo(0, 0); g.stroke();
      g.globalAlpha = 1;
      g.strokeStyle = '#e8d9b5';
      g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(-ARROW.len, 0); g.lineTo(-4, 0); g.stroke();
      g.fillStyle = '#fffaf0';
      g.beginPath(); g.moveTo(0, 0); g.lineTo(-10, -5); g.lineTo(-10, 5); g.closePath(); g.fill();
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(-ARROW.len, 0); g.lineTo(-ARROW.len - 6, -5); g.moveTo(-ARROW.len, 0); g.lineTo(-ARROW.len - 6, 5); g.stroke();
      g.restore();
    }
  }

  /** The sweep strike's effects: the sweep along the ground, the plunge's streak, the impact; dust when knocked down. */
  function drawSkillFx(f, color) {
    const st = f.state;
    g.save();
    if (st === 'sweeping') {
      const [a0, a1] = attacksOf(f).sweeping.active;
      const fade = 0.1;
      if (f.t >= a0 && f.t <= a1 + fade) {
        const p = Math.min(1, (f.t - a0) / (a1 - a0));
        const alpha = f.t > a1 ? 1 - (f.t - a1) / fade : 1;
        // a flat arc along the ground, from behind, round the front, to ahead
        const cx = f.x + f.facing * 18;
        const cy = f.y - 8;
        const end = Math.PI * (1 - p);
        const start = Math.min(Math.PI, end + Math.PI * 0.8);
        const n = 28;
        let prev = null;
        for (let i = 0; i <= n; i++) {
          const a = start + ((end - start) * i) / n;
          const pt = [cx + f.facing * Math.cos(a) * 84, cy + Math.sin(a) * 13];
          if (prev) {
            const k = i / n;
            g.globalAlpha = alpha * (0.15 + 0.65 * k);
            g.strokeStyle = '#efe3c4'; // dust kicked up
            g.lineWidth = 3 + 9 * k;
            g.beginPath();
            g.moveTo(...prev);
            g.lineTo(...pt);
            g.stroke();
          }
          prev = pt;
        }
      }
    } else if (st === 'plunging' || st === 'axe3b') {
      if (f.vy > 0) {
        // falling like a stone: speed lines above, the blade's glow below
        g.globalAlpha = 0.7;
        g.strokeStyle = '#fffaf0';
        g.lineCap = 'round';
        for (const dx of [-16, 0, 16]) {
          g.lineWidth = dx ? 2 : 4;
          g.beginPath();
          g.moveTo(f.x + dx, f.y - PHYS.height * (dx ? 1.6 : 2.0));
          g.lineTo(f.x + dx, f.y - PHYS.height * 1.05);
          g.stroke();
        }
        g.globalAlpha = 0.5;
        g.strokeStyle = color;
        g.lineWidth = 10;
        g.beginPath();
        g.moveTo(f.x + f.facing * 8, f.y - 10);
        g.lineTo(f.x + f.facing * 8, f.y + 34);
        g.stroke();
      } else {
        // held at the top of the jump (the time freeze): a glint on the blade's tip
        const tx = f.x - f.facing * 3; // the tip of the raised blade (sprite row 14, frame 0)
        const ty = f.y - 36;
        g.globalAlpha = 0.9;
        g.fillStyle = '#fff';
        g.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4;
          const r = i % 2 ? 4 : 16;
          g.lineTo(tx + Math.cos(a) * r, ty + Math.sin(a) * r);
        }
        g.fill();
      }
    } else if ((st === 'stuck' || st === 'axe3c') && f.t < 0.3) {
      // impact: a dust ring and cracks in the ground
      const p = f.t / 0.3;
      g.globalAlpha = 1 - p;
      g.strokeStyle = '#efe3c4';
      g.lineWidth = 6 * (1 - p) + 1;
      g.beginPath();
      g.ellipse(f.x + f.facing * 8, f.y, 24 + 110 * p, 6 + 12 * p, 0, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = 'rgba(40,25,10,0.8)';
      g.lineWidth = 2;
      for (const [dx, dy] of [[-30, 3], [-14, 5], [22, 4], [36, 2]]) {
        g.beginPath();
        g.moveTo(f.x + f.facing * 8, f.y);
        g.lineTo(f.x + f.facing * 8 + dx * Math.min(1, p * 3), f.y + dy);
        g.stroke();
      }
    } else if (st === 'summoning') {
      // the chariot is called: a golden burst at the raised sword
      const p = Math.min(1, f.t / PHYS.summonTime);
      const cx = f.x - f.facing * 4;
      const cy = f.y - PHYS.height * 1.25;
      const r = 20 + 60 * p;
      const gl = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      gl.addColorStop(0, `rgba(255,240,170,${0.9 * (1 - p)})`);
      gl.addColorStop(1, 'rgba(255,200,60,0)');
      g.fillStyle = gl;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
    } else if (st === 'knocked-down' && f.t < 0.25) {
      const p = f.t / 0.25;
      g.globalAlpha = 0.6 * (1 - p);
      g.fillStyle = '#efe3c4';
      for (const dx of [-38, -12, 14, 40]) {
        g.beginPath();
        g.arc(f.x + dx * (0.6 + p), f.y - 6 - 10 * p, 7 + 8 * p, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore();
  }

  /**
   * The golden chariot: a ghostly horse of light pulling a chariot, translucent
   * and glowing, leaving sparks and afterimages. Drawn facing right, mirrored for left.
   */
  /** The sprite chariot: translucent gold, a shine, and delayed ghost copies trailing behind. */
  function drawChariotSprite(c, time) {
    const W = 250; // drawn width of a frame (the car and horse fill most of it)
    const H = (W * CHARIOT.h) / CHARIOT.w;
    const fade = Math.min(1, c.age / 0.15);
    const frameAt = (age) => Math.floor(age * CHARIOT.fps) % CHARIOT.frames;
    const put = (age, alpha, lift = 0, blend = 'source-over') => {
      if (age < 0) return;
      const x = c.x0 + c.dir * PHYS.chariotSpeed * age;
      g.save();
      g.globalCompositeOperation = blend;
      g.globalAlpha = alpha * fade;
      g.translate(x, c.y + 16 - lift);
      g.scale(c.dir, 1);
      g.imageSmoothingEnabled = true;
      g.drawImage(chariotImg, frameAt(age) * CHARIOT.w, 0, CHARIOT.w, CHARIOT.h, -W / 2, -H, W, H);
      g.restore();
    };
    g.save();
    // ghosts: older copies of itself, each a little later in time (so further back and in an older pose)
    for (const [delay, a] of [[0.2, 0.1], [0.15, 0.16], [0.1, 0.24], [0.05, 0.34]]) {
      put(c.age - delay, a, 0, 'lighter');
    }
    // the body: see-through, with a golden halo
    g.shadowColor = 'rgba(255,205,70,0.95)';
    g.shadowBlur = 26;
    put(c.age, 0.72);
    g.shadowBlur = 0;
    // the shine: the same frame added on top, pulsing, plus a sweeping highlight
    put(c.age, 0.28 + 0.2 * Math.sin(time / 70), 0, 'lighter');
    const x = chariotX(c);
    const sweep = ((time / 450) % 1) * 1.4 - 0.2; // 0..1 across the body, then a pause
    g.globalCompositeOperation = 'lighter';
    const gl = g.createLinearGradient(x - c.dir * (W / 2) + c.dir * W * sweep - 24, 0, x - c.dir * (W / 2) + c.dir * W * sweep + 24, 0);
    gl.addColorStop(0, 'rgba(255,250,210,0)');
    gl.addColorStop(0.5, 'rgba(255,250,210,0.35)');
    gl.addColorStop(1, 'rgba(255,250,210,0)');
    g.globalAlpha = fade * 0.6;
    g.fillStyle = gl;
    g.fillRect(x - W / 2, c.y - H, W, H);
    // sparkles around it
    g.globalAlpha = fade;
    for (let i = 0; i < 9; i++) {
      const ph = (time / 600 + i * 0.37) % 1;
      const sx = x - c.dir * (W * 0.45 - ((i * 53) % W)) - c.dir * ph * 40;
      const sy = c.y - 10 - ((i * 41) % (H - 10));
      const r = 2 + 4 * Math.sin(ph * Math.PI);
      g.fillStyle = `rgba(255,240,170,${0.9 * Math.sin(ph * Math.PI)})`;
      g.beginPath();
      for (let k = 0; k < 8; k++) g.lineTo(sx + Math.cos((k * Math.PI) / 4) * (k % 2 ? r * 0.3 : r), sy + Math.sin((k * Math.PI) / 4) * (k % 2 ? r * 0.3 : r));
      g.fill();
    }
    g.restore();
  }

  function drawChariot(c, time) {
    if (chariotImg) return drawChariotSprite(c, time);
    const x = chariotX(c);
    const fadeIn = Math.min(1, c.age / 0.15);
    const run = c.age * PHYS.chariotSpeed; // px travelled: drives the gallop and the wheel
    g.save();
    // sparks and afterimages behind it
    for (let i = 0; i < 14; i++) {
      const d = i * 16 + (run % 16);
      const a = 0.55 * (1 - i / 14) * fadeIn;
      g.fillStyle = `rgba(255,224,120,${a})`;
      g.beginPath();
      g.arc(x - c.dir * (110 + d), c.y - 12 - ((i * 37) % 86), 2.5 + (i % 3), 0, Math.PI * 2);
      g.fill();
    }
    for (const [off, a] of [[56, 0.14], [28, 0.24], [0, 0.82]]) {
      g.save();
      g.translate(x - c.dir * off, c.y);
      g.scale(c.dir, 1);
      g.globalAlpha = a * fadeIn;
      drawChariotShape(run - off, off === 0);
      g.restore();
    }
    g.restore();
  }

  function drawChariotShape(run, glow) {
    const gold = g.createLinearGradient(0, -130, 0, 0);
    gold.addColorStop(0, '#fff6c8');
    gold.addColorStop(0.5, '#ffd257');
    gold.addColorStop(1, '#c8901c');
    g.fillStyle = gold;
    g.strokeStyle = '#fffbe6';
    g.lineWidth = 2;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    if (glow) {
      g.shadowColor = 'rgba(255,200,60,0.95)';
      g.shadowBlur = 24;
    }
    const ph = run / 34; // gallop phase
    // legs (behind the body), galloping in pairs
    g.strokeStyle = '#ffd257';
    g.lineWidth = 7;
    for (const [hx, o] of [[34, 0], [44, 1.6], [74, 3.1], [84, 4.7]]) {
      const a = Math.sin(ph + o) * 0.75;
      const kx = hx + Math.sin(a) * 18;
      const ky = -50 + Math.cos(a) * 18;
      g.beginPath();
      g.moveTo(hx, -56);
      g.lineTo(kx, ky);
      g.lineTo(kx + Math.sin(a * 1.6 + 0.4) * 16, ky + 16);
      g.stroke();
    }
    g.strokeStyle = '#fffbe6';
    g.lineWidth = 2;
    // pole and harness
    g.beginPath();
    g.moveTo(-14, -42);
    g.lineTo(34, -58);
    g.stroke();
    // tail, streaming back
    g.beginPath();
    g.moveTo(16, -70);
    g.quadraticCurveTo(-4, -86 + Math.sin(ph * 2) * 6, -18, -64 + Math.sin(ph * 2 + 1) * 8);
    g.quadraticCurveTo(0, -74, 16, -62);
    g.fill();
    g.stroke();
    // body, neck, head
    g.beginPath();
    g.ellipse(58, -64, 44, 19, -0.05, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.beginPath();
    g.moveTo(84, -76);
    g.quadraticCurveTo(92, -104, 104, -114);
    g.lineTo(116, -106);
    g.quadraticCurveTo(104, -88, 100, -62);
    g.closePath();
    g.fill();
    g.stroke();
    g.beginPath();
    g.ellipse(118, -108, 17, 8, 0.55, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.beginPath(); // ear
    g.moveTo(106, -118);
    g.lineTo(104, -130);
    g.lineTo(112, -120);
    g.fill();
    // mane of flame
    g.fillStyle = '#fff3b0';
    for (let i = 0; i < 5; i++) {
      const mx = 104 - i * 6;
      const my = -114 + i * 9;
      g.beginPath();
      g.moveTo(mx, my);
      g.quadraticCurveTo(mx - 16, my - 6 + Math.sin(ph * 3 + i) * 4, mx - 22, my + 2);
      g.lineTo(mx - 4, my + 6);
      g.fill();
    }
    g.fillStyle = gold;
    // the chariot: a curved car on a spinning wheel
    g.beginPath();
    g.moveTo(-100, -34);
    g.lineTo(-18, -34);
    g.quadraticCurveTo(-6, -64, -26, -84);
    g.quadraticCurveTo(-64, -70, -100, -76);
    g.closePath();
    g.fill();
    g.stroke();
    const wx = -56;
    const wr = 30;
    g.beginPath();
    g.arc(wx, -wr, wr, 0, Math.PI * 2);
    g.lineWidth = 6;
    g.strokeStyle = '#ffd257';
    g.stroke();
    g.lineWidth = 2;
    g.strokeStyle = '#fffbe6';
    const rot = run / wr;
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * Math.PI) / 3;
      g.beginPath();
      g.moveTo(wx, -wr);
      g.lineTo(wx + Math.cos(a) * wr, -wr + Math.sin(a) * wr);
      g.stroke();
    }
    g.beginPath();
    g.arc(wx, -wr, 5, 0, Math.PI * 2);
    g.fillStyle = '#fff6c8';
    g.fill();
  }

  function drawBox(f, player, me, rel, blink, x, y, w, h) {
    g.save();
    g.globalAlpha = blink ? 0.35 : 1;
    // Squash & stretch hints so states read at a glance
    let sx = 1;
    let sy = 1;
    if (f.state === 'dashing' || f.state === 'jump-dashing') [sx, sy] = [1.3, 0.8];
    else if (f.state === 'jumping') [sx, sy] = f.vy < 0 ? [0.88, 1.1] : [0.95, 1.04];
    g.translate(f.x, f.y);
    g.scale(sx, sy);
    g.translate(-f.x, -f.y);

    g.fillStyle = f.state === 'hit-recovery' ? '#ffffff' : player.color;
    g.fillRect(x, y, w, h);
    const ring = OUTLINE[rel];
    g.lineWidth = ring ? 4 : 2.5;
    g.strokeStyle = ring ?? 'rgba(10,8,12,0.9)';
    g.strokeRect(x, y, w, h);
    // Facing: an "eye" on the side it looks at
    g.fillStyle = 'rgba(10,8,12,0.9)';
    g.fillRect(f.facing > 0 ? x + w - 14 : x + 6, y + 16, 8, 8);
    g.restore();

    // Sword: faint while winding up, bright while it can hit
    if (f.state in ATTACKS) {
      const box = attackBox(f);
      const sw = box ?? { x: f.facing > 0 ? f.x + w / 2 - 8 : f.x - w / 2 + 8 - PHYS.attackReach * 0.5, y: f.y - h * 0.8, w: PHYS.attackReach * 0.5, h: h * 0.45 };
      g.fillStyle = box ? 'rgba(255,255,240,0.85)' : 'rgba(255,255,240,0.25)';
      g.fillRect(sw.x, sw.y, sw.w, sw.h);
    }

    text(STATE_LABEL[f.state] ?? f.state, f.x, y + h / 2 + 8, 13);
  }

  // ---- Death: the body is launched by the killing blow, tumbles (the knocked-down frames), lands in
  // a puff of dust, lies there, then goes grey and dissolves into wisps in the player's colour.
  // Purely visual: the sim has already forgotten this fighter.
  const corpses = [];
  const DEATH = { lie: 1.3, fade: 1.1, launchX: 230, launchY: 330, gravity: 2600 };
  let corpseClock = 0;

  /** The surface a falling point lands on: the highest one at or below `fromY` (floor or a ledge). */
  function surfaceBelow(x, fromY) {
    let best = null;
    const gr = groundAt(x);
    if (gr && gr.y >= fromY - 1) best = gr.y;
    for (let i = 0; i < MAP.platforms.length; i++) {
      const py = platformY(i, x);
      if (py !== null && py >= fromY - 1 && (best === null || py < best)) best = py;
    }
    return best;
  }

  function spawnCorpse({ x, y, facing, color, dir = 0, grounded = true }) {
    const launch = dir || -facing; // flung away from the blow (from behind if we don't know)
    corpses.push({
      x, y, px: y, vx: launch * DEATH.launchX, vy: -DEATH.launchY * (grounded ? 1 : 0.5), facing, color, dir: launch,
      born: performance.now(), landedAt: null, rot: 0, dust: [], wisps: [], flash: 1, wispsMade: false,
    });
  }

  function drawCorpses(time) {
    const dt = corpseClock ? Math.min(0.05, (time - corpseClock) / 1000) : 0;
    corpseClock = time;
    for (let i = corpses.length - 1; i >= 0; i--) {
      const c = corpses[i];
      const age = (time - c.born) / 1000;
      // physics: a short ballistic arc, one small bounce, then a skid
      if (c.landedAt === null) {
        c.vy += DEATH.gravity * dt;
        const prevY = c.y;
        c.x = Math.min(MAP.right, Math.max(MAP.left, c.x + c.vx * dt));
        c.y += c.vy * dt;
        const floor = c.vy > 0 ? surfaceBelow(c.x, prevY) : null;
        if (floor !== null && c.y >= floor) {
          c.y = floor;
          if (!c.bounced && c.vy > 240) {
            c.bounced = true;
            c.vy *= -0.28;
            c.vx *= 0.6;
          } else {
            c.landedAt = time;
          }
          for (let k = 0; k < 9; k++) c.dust.push({ x: c.x + (Math.random() - 0.5) * 50, y: c.y - 2, vx: (Math.random() - 0.5) * 120, vy: -20 - Math.random() * 60, r: 5 + Math.random() * 7, life: 0.5 + Math.random() * 0.3, age: 0 });
        }
        c.rot = -c.dir * Math.min(age * 5, 1.1) * (c.vy < 0 ? 0.6 : 1);
      } else {
        c.vx *= 0.9;
        c.x = Math.min(MAP.right, Math.max(MAP.left, c.x + c.vx * dt));
        c.rot *= 0.55;
      }
      const lied = c.landedAt === null ? -1 : (time - c.landedAt) / 1000;
      const fade = Math.max(0, (lied - DEATH.lie) / DEATH.fade); // 0 → 1 while it dissolves
      if (fade > 0 && !c.wispsMade) {
        c.wispsMade = true;
        for (let k = 0; k < 18; k++) c.wisps.push({ x: c.x + (Math.random() - 0.5) * 70, y: c.y - 8 - Math.random() * 18, vx: (Math.random() - 0.5) * 30, vy: -40 - Math.random() * 80, r: 2 + Math.random() * 3, life: 1 + Math.random() * 0.9, age: 0 });
      }
      if (fade >= 1 && !c.wisps.length && !c.dust.length) {
        corpses.splice(i, 1);
        continue;
      }
      // shadow
      if (fade < 1) {
        g.fillStyle = `rgba(0,0,0,${0.25 * (1 - fade)})`;
        g.beginPath();
        g.ellipse(c.x, c.y + 2, PHYS.width * 0.7, 6, 0, 0, Math.PI * 2);
        g.fill();
        const frame = c.landedAt === null ? (age < 0.18 ? 0 : 1) : lied < 0.12 ? 1 : 2;
        if (sprites) {
          const sheet = sprites.sheetFor(c.color);
          g.save();
          g.imageSmoothingEnabled = false;
          g.globalAlpha = 1 - fade;
          g.translate(Math.round(c.x), Math.round(c.y));
          g.rotate(c.rot);
          g.scale(c.facing < 0 ? -SCALE : SCALE, SCALE);
          g.filter = `grayscale(${Math.min(1, 0.35 + fade)}) brightness(${1 - 0.25 * (1 - fade)})`;
          g.drawImage(sheet, frame * FRAME_W, 16 * FRAME_H, FRAME_W, FRAME_H, -ANCHOR.x, -ANCHOR.y, FRAME_W, FRAME_H);
          g.restore();
        } else {
          g.fillStyle = `rgba(120,120,120,${1 - fade})`;
          g.fillRect(c.x - 36, c.y - 24, 72, 24);
        }
        if (c.flash > 0) { // a flash of the fighter's colour at the moment of death
          const t = Math.min(1, age / 0.3);
          g.save();
          g.globalCompositeOperation = 'lighter';
          g.globalAlpha = (1 - t) * 0.7;
          g.strokeStyle = c.color;
          g.lineWidth = 6 * (1 - t) + 1;
          g.beginPath();
          g.arc(c.x, c.y - PHYS.height * 0.5, 18 + t * 70, 0, Math.PI * 2);
          g.stroke();
          g.restore();
          if (t >= 1) c.flash = 0;
        }
      }
      // dust and wisps
      for (const list of [c.dust, c.wisps]) {
        for (let k = list.length - 1; k >= 0; k--) {
          const p = list[k];
          p.age += dt;
          if (p.age >= p.life) {
            list.splice(k, 1);
            continue;
          }
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          const a = 1 - p.age / p.life;
          if (list === c.dust) {
            p.vy *= 0.97;
            g.fillStyle = `rgba(210,185,140,${0.4 * a})`;
            g.beginPath();
            g.arc(p.x, p.y, p.r * (1 + (1 - a)), 0, Math.PI * 2);
            g.fill();
          } else {
            p.vx += Math.sin(p.age * 6 + p.x) * 20 * dt;
            g.save();
            g.globalCompositeOperation = 'lighter';
            g.fillStyle = c.color;
            g.globalAlpha = 0.85 * a;
            g.beginPath();
            g.arc(p.x, p.y, p.r * (0.5 + a), 0, Math.PI * 2);
            g.fill();
            g.fillStyle = '#fff';
            g.globalAlpha = 0.5 * a;
            g.beginPath();
            g.arc(p.x, p.y, p.r * 0.4, 0, Math.PI * 2);
            g.fill();
            g.restore();
          }
        }
      }
    }
  }

  // Floating damage numbers: { id, text, crit, born, x, y } (the last place the fighter was seen)
  const popups = [];
  const lastSeen = new Map(); // fighter id → [x, y above the head], so a popup can still appear over someone who just died
  function drawPopups(order, time) {
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      const age = (time - p.born) / 1000;
      const life = p.arc.life;
      if (age > life) {
        popups.splice(i, 1);
        continue;
      }
      const { dx, dy } = popupAt(p.arc, age); // thrown away from the attacker, up then down
      g.globalAlpha = Math.min(1, (life - age) * 3);
      const pop = 1 + 0.45 * Math.max(0, 1 - age * 7); // a quick pop when it appears
      text(p.text, p.x + dx, p.y + dy, (p.crit ? 36 : 20) * pop, p.crit ? '#ffd24a' : '#ff6b6b', 800);
      g.globalAlpha = 1;
    }
  }

  // Name under the feet, the enemy health bar, the chat balloon and the "you" marker over the head.
  // (Players' health is in the panels at the top left of the map, so no pips here.)
  function drawOverhead({ f, player, me, say }, y) {
    if (player.fatal) text('Fatal', f.x, f.y - PHYS.height * 0.5, 10, '#ff6b5e', 800); // the centre of the body, smaller than the name
    text(player.name, f.x, f.y + 14, 16, player.color);
    if (player.team) { // Team Clash: a bar in the team colour under the name, so allies and rivals read at a glance
      g.fillStyle = TEAMS[player.team]?.hex ?? '#fff';
      g.fillRect(f.x - 26, f.y + 25, 52, 3);
    }
    if (typeof player.id === 'string' && player.id[0] === 'e') { // a monster: a health bar over its head
      const w = player.boss ? 130 : 56;
      g.fillStyle = 'rgba(0,0,0,0.55)';
      g.fillRect(f.x - w / 2 - 1, y - 18, w + 2, 9);
      g.fillStyle = player.boss ? '#c0392b' : '#e5484d';
      g.fillRect(f.x - w / 2, y - 17, w * Math.max(0, Math.min(1, player.hp / player.maxHp)), 7);
      return;
    }
    if (say) drawBalloon(say, f.x, y - (me ? 40 : 24));
    if (me) { // the arrow over your head
      g.fillStyle = '#fff';
      g.beginPath();
      g.moveTo(f.x - 7, y - 22);
      g.lineTo(f.x + 7, y - 22);
      g.lineTo(f.x, y - 14);
      g.fill();
    }
  }

  return {
    camera,
    /** Feature flags from the server (.env): { paperDoll }. */
    setFeatures(flags) {
      paperDoll = !!flags?.paperDoll;
    },
    /** A fighter was eliminated: play the death over the spot (`dir`: the way the last blow pushed, -1/1). */
    death(c) {
      spawnCorpse(c);
    },
    /** Clears the corpses (a new match). */
    clearCorpses() {
      corpses.length = 0;
    },
    /** A floating number over a fighter (damage taken; `crit` for a critical hit). */
    popup(id, amount, crit = false, dir = 1) {
      const at = lastSeen.get(id);
      if (at) popups.push({ id, text: crit ? `CRIT ${amount}!` : `-${amount}`, crit, born: performance.now(), x: at[0], y: at[1], arc: throwPopup(dir, crit) });
      if (popups.length > 30) popups.shift();
    },
    /** Screen point (CSS px on the canvas) → world point. */
    toWorld(px, py) {
      return { x: camera.cx + (px - viewW / 2) / camera.zoom, y: camera.cy + (py - viewH / 2) / camera.zoom };
    },
    /** Where the world is drawn on the canvas (CSS px), clipped to the canvas. */
    worldRect() {
      const x0 = Math.max(0, viewW / 2 - camera.cx * camera.zoom);
      const y0 = Math.max(0, viewH / 2 - camera.cy * camera.zoom);
      const x1 = Math.min(viewW, viewW / 2 + (MAP.width - camera.cx) * camera.zoom);
      const y1 = Math.min(viewH, viewH / 2 + (MAP.height - camera.cy) * camera.zoom);
      return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
    },
    draw({ fighters, ghosts = [], time = performance.now(), follow = null, sign = null, dragMark = null }) {
      resize();
      camera.update(viewW, viewH, follow, time);
      g.save();
      g.fillStyle = '#121016';
      g.fillRect(0, 0, viewW, viewH);
      camera.apply(g, viewW, viewH);
      drawWorld(time);
      if (sign && MAP.waypoint) drawSign(g, MAP.waypoint, groundAt(MAP.waypoint.x)?.y ?? 675, sign, time);
      drawCorpses(time); // behind the living
      // Me last, so I'm always on top
      const order = [...fighters].sort((a, b) => Number(a.me) - Number(b.me));
      for (const fd of order) {
        lastSeen.set(fd.player.id, [fd.f.x, fd.f.y - PHYS.height - 34]);
        drawFighter(fd, time);
      }
      drawWaves(time);
      const flying = ghosts.length ? [...order, ...ghosts] : order; // ghosts: the dead, whose projectiles are still in the air
      for (const fd of flying) if (fd.f.chariot) drawChariot(fd.f.chariot, time); // ethereal: over everyone
      for (const fd of flying) if (fd.f.arrows?.length) drawArrows(fd.f, fd.player.color);
      drawPopups(order, time);
      drawWorldFront(time);
      if (dragMark) { // debug: the spot an idle bot is being dragged to
        g.save();
        g.setLineDash([8, 6]);
        g.strokeStyle = '#ffd66b';
        g.lineWidth = 3;
        g.strokeRect(dragMark.x - PHYS.width / 2, dragMark.y - PHYS.height, PHYS.width, PHYS.height);
        g.restore();
      }
      g.restore();
    },
  };
}
