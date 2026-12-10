// Sprite sheets for the campaign's creatures (drawn by an artist, see assets/sprites/creatures/).
// Each creature has <name>.png, <name>-tint.png and <name>.json (frame size, anchor, rows with their
// frame counts and durations). A creature whose files are missing keeps its code-drawn version
// (creatures.js), so the game works with any subset of them.

import { VERSION } from '../version.js';
import { TIME_SCALE } from './sim.js';

const BASE = './assets/sprites/creatures';
export const SHEET_NAME = { sprite: 'forest_sprite', boar: 'moss_boar', stalker: 'thorn_stalker', brute: 'bark_brute', warden: 'grove_warden' };
export const SHEET_SCALE = 1.4; // world px per sprite px: the same as the gladiator
/** Drawn height (world px) for the name and health bar above it, once its sheet is in. */
export const SHEET_HEIGHT = { sprite: 62, boar: 70, stalker: 98, brute: 148, warden: 288 };

const image = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(src)); i.src = src; });

async function loadOne(name, color) {
  const man = await (await fetch(`${BASE}/${name}.json?v=${VERSION}`)).json();
  const [sheet, tint] = await Promise.all([image(`${BASE}/${name}.png?v=${VERSION}`), man.tint ? image(`${BASE}/${man.tint}?v=${VERSION}`).catch(() => null) : null]);
  let drawable = sheet;
  if (tint) { // the white parts of the tint sheet take the creature's colour, on top of the sheet
    const w = sheet.width, h = sheet.height;
    const t = document.createElement('canvas');
    t.width = w; t.height = h;
    const tg = t.getContext('2d');
    tg.drawImage(tint, 0, 0);
    tg.globalCompositeOperation = 'multiply';
    tg.fillStyle = color;
    tg.fillRect(0, 0, w, h);
    tg.globalCompositeOperation = 'destination-in';
    tg.drawImage(tint, 0, 0);
    drawable = document.createElement('canvas');
    drawable.width = w; drawable.height = h;
    const g = drawable.getContext('2d');
    g.drawImage(sheet, 0, 0);
    g.drawImage(t, 0, 0);
  }
  return { man, sheet: drawable };
}

/** Loads every creature sheet that exists: resolves to { sprite: sheet, ... } (only the ones that loaded). */
export async function loadCreatureSheets(colors) {
  const out = {};
  await Promise.all(Object.entries(SHEET_NAME).map(async ([kind, name]) => {
    try { out[kind] = await loadOne(name, colors[kind] ?? '#ffffff'); } catch { /* no art yet: the drawn one is used */ }
  }));
  return out;
}

/** The manifest row a fighter's state plays (falls back to idle/attack when a creature has no such row). */
export function animFor(man, f) {
  const R = man.rows;
  const pick = (...names) => names.find((n) => R[n]);
  const s = f.state;
  let name;
  if (s === 'walking') name = pick('walk', 'idle');
  else if (s === 'dashing' || s === 'jump-dashing' || s === 'dash-attacking') name = pick('charge', 'retreat_hop', 'attack', 'walk');
  else if (s === 'summoning' || s === 'special') name = pick('summon', 'roar', 'attack');
  else if (s === 'attacking' || s === 'attacking-2' || s === 'attacking-3' || s === 'jump-attacking' || s === 'sweeping' || s === 'plunging') name = pick('attack');
  else if (s === 'hit-recovery' || s === 'downed') name = pick('hurt', 'idle');
  else if (s === 'knocked-down' || s === 'stuck') name = pick('knocked_down', 'hurt', 'idle');
  else if (s === 'jumping') name = pick('walk', 'idle');
  else name = pick('idle');
  return R[name ?? 'idle'];
}

/** Which frame of animation `a` to show: loops run on the wall clock, the rest on time in the state (game time → seconds). */
export function frameOf(a, f, time) {
  const total = a.durs.reduce((x, d) => x + d, 0);
  let t = a.loop ? (time / 1000) % total : Math.min((f.t ?? 0) / TIME_SCALE, total - 1e-6);
  for (let i = 0; i < a.frames; i++) {
    if (t < a.durs[i]) return i;
    t -= a.durs[i];
  }
  return a.frames - 1;
}

export function drawSheetCreature(g, entry, f, time, { frozen = false } = {}) {
  const { man, sheet } = entry;
  const a = animFor(man, f);
  const col = frameOf(a, f, time);
  g.save();
  g.imageSmoothingEnabled = false;
  g.translate(Math.round(f.x), Math.round(f.y));
  g.scale(f.facing < 0 ? -SHEET_SCALE : SHEET_SCALE, SHEET_SCALE);
  const ring = g.filter && g.filter !== 'none' ? `${g.filter} ` : '';
  if (frozen) g.filter = `${ring}saturate(0.25) brightness(1.15)`;
  else if (f.state === 'hit-recovery' && (f.t ?? 1) < 0.1) g.filter = `${ring}brightness(2)`;
  g.drawImage(sheet, col * man.frame.w, a.row * man.frame.h, man.frame.w, man.frame.h, -man.anchor.x, -man.anchor.y, man.frame.w, man.frame.h);
  g.restore();
}
