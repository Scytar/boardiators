// Gladiator sprite sheet: one row per animation (19 rows), 128x96 frames, feet at the
// bottom centre (64, 95). Frames are big so the thrust and the overhead swings fit. Art faces right; the renderer mirrors it for left.
//
//   assets/sprites/gladiator.png       the sprites
//   assets/sprites/gladiator-tint.png  same layout; white-ish where the art takes
//                                      the player's colour (the helmet plume)
//
// Each player's colour gets its own pre-tinted copy of the sheet (made once,
// cached), so drawing a frame is a single drawImage.

import { PHYS, TIME_SCALE, attacksOf } from './sim.js';
import { VERSION } from '../version.js';

export const FRAME_W = 128;
export const FRAME_H = 96;
export const ANCHOR = { x: 64, y: 95 };
export const SCALE = 1.4; // world px per sprite px (≈ the 84 px hitbox, helmet to feet)

const A = PHYS.attackTime;
// row, per-frame durations (s), loop?
export const ANIMS = {
  idle: { row: 0, durs: [0.22, 0.22, 0.22, 0.22], loop: true },
  walking: { row: 1, durs: Array(8).fill(0.085), loop: true },
  dashing: { row: 2, durs: [0.05, 0.05, 0.06], loop: false },
  'jump-up': { row: 3, durs: [0.1, 0.1], loop: false },
  'jump-fall': { row: 4, durs: [0.1, 0.1], loop: true },
  'jump-dashing': { row: 5, durs: [0.05, 0.05, 0.06], loop: false },
  // frames 2–3 cover PHYS.attackActive (0.07–0.17 s): the thrust lands while the hit counts
  attacking: { row: 6, durs: [0.035, 0.035, 0.05, 0.05, 0.07, A - 0.24], loop: false },
  // combo hit 2 (frames 2–3 = PHYS.attack2Active) and the finisher (0–1 = the anticipation, 2–3 = its hit window)
  'attacking-2': { row: 17, durs: [0.03, 0.03, 0.05, 0.05, 0.07, PHYS.attack2Time - 0.23], loop: false },
  'attacking-3': { row: 18, durs: [0.06, 0.08, 0.06, 0.06, 0.1, PHYS.attack3Time - 0.36], loop: false },
  taunting: { row: 7, durs: [0.12, 0.16, 0.18, 0.18, 0.18, 0.18], loop: false },
  // frames 2–3 cover PHYS.jumpAttackActive (0.08–0.21 s)
  'jump-attacking': { row: 8, durs: [0.05, 0.03, 0.06, 0.07, PHYS.jumpAttackTime - 0.21], loop: false },
  // frames 1–3 cover PHYS.dashAttackActive (0.07–0.25 s), then a long recovery
  'dash-attacking': { row: 9, durs: [0.07, 0.06, 0.06, 0.06, 0.3, PHYS.dashAttackTime - 0.55], loop: false },
  'hit-recovery': { row: 10, durs: [0.12, 0.14, 0.12], loop: false },
  // the special: one spin is 8 frames, played twice
  special: { row: 11, durs: Array(16).fill(PHYS.specialTime / 16), cols: [0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 4, 5, 6, 7], loop: false },
  // the sweep strike. Sweep: frames 1–3 cover PHYS.sweepActive (0.08–0.2 s)
  sweeping: { row: 12, durs: [0.08, 0.04, 0.04, 0.04, PHYS.sweepTime - 0.2], loop: false },
  leaping: { row: 13, durs: [0.1, 0.1, 1], loop: false },
  // frame 0 is held at the top through the time freeze, then the dive
  plunging: { row: 14, durs: [0.02, 1], loop: false },
  stuck: { row: 15, durs: [0.08, 0.1, 0.08, PHYS.stuckTime - 0.26], loop: false },
  // swept: falls, lies there (pinned victims restart at PHYS.pinnedAt, still lying), gets up
  // calling the chariot: the sword thrust up (the taunt's raised-sword frames)
  summoning: { row: 7, durs: [0.08, PHYS.summonTime - 0.08], cols: [1, 2], loop: false },
  'knocked-down': { row: 16, durs: [0.07, 0.08, PHYS.knockedDownTime - 0.4, 0.12, 0.13], loop: false },
};

// States without a clip of their own wear another's (stretched to the move's time below)
const ALIAS = { running: 'walking', 'attacking-4': 'attacking-3', 'branch-up': 'attacking', 'branch-down': 'attacking-3', 'branch-early': 'attacking', 'branch-late': 'dash-attacking', impaled: 'hit-recovery', aiming: 'idle', blocking: 'idle', axe1: 'attacking', axe1b: 'attacking-3', axe2: 'attacking', axe3: 'leaping', axe3b: 'plunging', axe3c: 'stuck', spear1: 'attacking-3', spear2: 'special', aimcast: 'idle', aimshot: 'attacking' };

// Debug tuning can change how long moves last; the animations stretch to match.
const TIMED_BY = {
  dashing: 'dashTime', 'jump-dashing': 'dashTime', attacking: 'attackTime', 'attacking-2': 'attack2Time', 'attacking-3': 'attack3Time', taunting: 'tauntTime',
  'jump-attacking': 'jumpAttackTime', 'dash-attacking': 'dashAttackTime', 'hit-recovery': 'flinchRecovery',
  special: 'specialTime', sweeping: 'sweepTime', stuck: 'stuckTime',
  'knocked-down': 'knockedDownTime', summoning: 'summonTime',
};
const BASE_DURS = Object.fromEntries(Object.entries(ANIMS).map(([n, a]) => [n, a.durs.slice()]));
const BASE_TIME = Object.fromEntries(Object.entries(TIMED_BY).map(([n, k]) => [n, PHYS[k]]));
/** Rescales the timed animations to the current PHYS (after applyTuning). */
export function rebuildAnims() {
  for (const [n, k] of Object.entries(TIMED_BY)) {
    const r = BASE_TIME[n] > 0 ? PHYS[k] / BASE_TIME[n] : 1;
    ANIMS[n].durs = BASE_DURS[n].map((d) => d * r);
  }
}

/** Which animation and frame to show for a fighter. */
export function pickFrame(f, time) {
  let name = f.state;
  const sword = !f.weapon || f.weapon === 'sword';
  const alias = (sword && name === 'attacking-3' ? 'attacking-2' : ALIAS[name]);
  if (alias) name = alias;
  if (name === 'jumping') name = f.vy < 0 ? 'jump-up' : 'jump-fall';
  if (name === 'downed') name = 'hit-recovery'; // launched: the hurt frames, held until it lands
  const a = ANIMS[name] ?? (name === 'volley' ? ANIMS.attacking : ANIMS.idle);
  const total = a.durs.reduce((s, d) => s + d, 0);
  // Looping animations run on the wall clock (slowed to the game's pace) so
  // they keep moving; the rest on time-in-state (already game time).
  const clock = ((time / 1000) * TIME_SCALE) % total;
  let t = a.loop || name === 'jump-fall' ? clock : Math.min(f.t ?? 0, total - 1e-6);
  const own = f.state.startsWith('branch-') || f.state === 'attacking-4' || (sword && f.state === 'attacking-3');
  const mt = !sword || own ? attacksOf(f)[f.state]?.time : 0; // another weapon's move (or a branch) lasts its own time: stretch the clip to it
  if (mt > 0 && !a.loop && (TIMED_BY[name] || name === 'volley')) t = Math.min((f.t ?? 0) * (total / mt), total - 1e-6);
  if (name === 'knocked-down' && f.dur > 0 && !a.loop) t = Math.min((f.t ?? 0) * (total / f.dur), total - 1e-6); // a down can be longer (MP-charge break) or shorter than a sweep: stretch the animation to fit
  let i = 0;
  while (i < a.durs.length - 1 && t >= a.durs[i]) t -= a.durs[i++];
  return { row: a.row, col: a.cols ? a.cols[i] : i };
}

const load = (src) =>
  new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = fail;
    img.src = src;
  });

// The golden chariot: 8 gallop frames in a row (assets/sprites/chariot.png), already
// gold-toned from the reference art. Facing right, wheels on the bottom edge.
export const CHARIOT = { frames: 8, w: 204, h: 126, fps: 14 };
export async function loadChariot(src = './assets/sprites/chariot.png') {
  try {
    return await load(`${src}?v=${VERSION}`);
  } catch (err) {
    console.warn('[sprites] no chariot sheet, using the drawn one', err);
    return null;
  }
}

/** Loads the sheet; resolves to { frameFor(color) → canvas } or null if it can't load. */
export async function loadSprites(base = './assets/sprites/gladiator') {
  try {
    const [sheet, tint] = await Promise.all([load(`${base}.png?v=${VERSION}`), load(`${base}-tint.png?v=${VERSION}`)]);
    const cache = new Map();
    return {
      /** The sheet with the plume in `color` (any CSS colour). */
      sheetFor(color) {
        let c = cache.get(color);
        if (c) return c;
        const w = sheet.width;
        const h = sheet.height;
        // tint layer = mask brightness × colour, clipped to the mask
        const t = document.createElement('canvas');
        t.width = w;
        t.height = h;
        const tg = t.getContext('2d');
        tg.drawImage(tint, 0, 0);
        tg.globalCompositeOperation = 'multiply';
        tg.fillStyle = color;
        tg.fillRect(0, 0, w, h);
        tg.globalCompositeOperation = 'destination-in';
        tg.drawImage(tint, 0, 0);
        // sheet + tint layer on top
        c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d');
        g.drawImage(sheet, 0, 0);
        g.drawImage(t, 0, 0);
        cache.set(color, c);
        return c;
      },
    };
  } catch (err) {
    console.warn('[sprites] could not load, using boxes', err);
    return null;
  }
}
