// Monsters have their OWN moves, by tier — they do not copy the gladiators' sword skills.
//
//   small  (sprites, gnawers)   Pounce   a leap at one target
//   medium (boars)              Charge   a straight rush
//   fast   (stalkers, husks)    Flurry   three quick claws
//   heavy  (brutes)             Slam     a shockwave on the ground around it
//   boss                        Slam, Nova (a huge shockwave ring) and Charge
//
// Every move is TELEGRAPHED: the monster stops, crouches, flashes red and shows where the hit
// will land for a full second (WINDUP) before anything can hurt. Jumping clears the ground
// waves, walking out of the way clears the rest. After the strike there is a short RECOVERY in
// which the monster is open.
//
// This file is pure data + the decision function. The referee side (timers, hit boxes,
// damage) is in authority.js; the HOST's browser runs `monsterThink` for every monster and
// ally bot (the server only does that itself when the host is gone), see netmatch.js.

import { botInput } from './bot.js';
import { NO_INPUT } from './sim.js';

export const WINDUP = 1; // seconds of visible anticipation before any monster hits
export const RECOVER = 0.5; // seconds standing open after a move

/** Downing, like a gladiator's attacks: `knockdowns` always · `knockdownsInAir` only a victim off the ground · `knockdownsLast` only the last claw of a multi-hit move; none = a stagger.
 * shape: 'ring' (radius r, ground waves: jump over them) · 'front' (box ahead: w × h) · 'lane' (rush length w) · 'leap' (hop of reach w) */
export const MOVES = Object.freeze({
  pounce: { id: 'pounce', n: 1, name: 'Pounce', tier: 'small', range: [50, 210], cool: 2.2, strike: 0.4, ratio: 0.9, knockdownsInAir: true, shape: 'leap', w: 210, h: 70 },
  charge: { id: 'charge', n: 2, name: 'Charge', tier: 'medium', range: [110, 430], cool: 3, strike: 0.6, ratio: 1.1, knockdowns: true, shape: 'lane', w: 430, h: 70 },
  flurry: { id: 'flurry', n: 3, name: 'Flurry', tier: 'fast', range: [0, 120], cool: 2, strike: 0.6, ratio: 0.55, knockdownsLast: true, shape: 'front', w: 105, h: 80, hits: [0.1, 0.3, 0.5] },
  slam: { id: 'slam', n: 4, name: 'Slam', tier: 'heavy', range: [0, 190], cool: 3, strike: 0.3, ratio: 1.5, knockdowns: true, shape: 'ring', r: 190, jump: 50 },
  nova: { id: 'nova', n: 5, name: 'Nova', tier: 'boss', range: [0, 360], cool: 5, strike: 0.3, ratio: 1.4, knockdowns: true, shape: 'ring', r: 360, jump: 95 },
});
export const MOVE_BY_N = Object.freeze([null, ...Object.values(MOVES)]);

const TIER_MOVES = { small: ['pounce'], medium: ['charge'], fast: ['flurry'], heavy: ['slam'], boss: ['slam', 'nova', 'charge'] };
const BASE_TIER = { sprite: 'small', gnawer: 'small', boar: 'medium', rotboar: 'medium', stalker: 'fast', husk: 'fast', brute: 'heavy', charred: 'heavy', warden: 'boss', colossus: 'boss' };
const ROLE_TIER = { s: 'small', m: 'medium', f: 'fast', h: 'heavy', b: 'boss' };

/** small · medium · fast · heavy · boss */
export function tierOf(kind) {
  if (BASE_TIER[kind]) return BASE_TIER[kind];
  return ROLE_TIER[String(kind).split('_')[1]] ?? 'medium';
}
/** How much a monster body-blocks the players: [width, height] by tier (the sprites are bigger than the hurtbox the hits use). */
const BLOCK_SIZE = { small: [48, 70], medium: [72, 84], fast: [56, 92], heavy: [104, 130], boss: [125, 210] };
export function blockBox(f, kind) {
  const [w, h] = BLOCK_SIZE[tierOf(kind)] ?? BLOCK_SIZE.medium;
  return { x: f.x - w / 2, y: f.y - h, w, h };
}
export const movesOf = (kind) => TIER_MOVES[tierOf(kind)].map((id) => MOVES[id]);

/**
 * One decision step for a monster (`kind` set) or an ally bot (no kind).
 * Returns { input, go } — `go` is the id of a move to start (monsters only), or null.
 * `mem` is the thinker's own memory; `me`/`others` are fighters as the sim has them.
 */
export function monsterThink(me, others, mem, kind, difficulty, dt, rand = Math.random) {
  const inp = botInput(me, others, mem, difficulty, dt, rand);
  if (!kind) return { input: inp, go: null };
  const input = { ...inp, attack: false, attackHeld: false, taunt: false }; // monsters never swing a sword
  mem.cd ??= {};
  for (const k in mem.cd) mem.cd[k] = Math.max(0, mem.cd[k] - dt);
  mem.busy = Math.max(0, (mem.busy ?? 0) - dt);
  mem.think = (mem.think ?? 0) - dt;
  let target = null;
  let best = Infinity;
  for (const o of others) {
    if (o.state === 'fallen') continue;
    const d = Math.hypot(o.x - me.x, (o.y - me.y) * 1.5);
    if (d < best) [target, best] = [o, d];
  }
  if (!target) return { input, go: null };
  const dx = target.x - me.x;
  const dist = Math.abs(dx);
  const level = Math.abs(target.y - me.y) < 120;
  const ready = movesOf(kind).filter((m) => !mem.cd[m.id] && dist >= m.range[0] && dist <= m.range[1]);
  if (ready.length && level) input.x = 0; // in range of a move: stand and use it
  if (mem.busy > 0 || mem.think > 0 || me.state === 'hit-recovery' || me.state === 'downed' || me.state === 'knocked-down' || !ready.length || !level) return { input, go: null };
  mem.think = typeof difficulty === 'number' ? difficulty : 1;
  if (rand() > 0.85) return { input, go: null }; // not every time it can
  const m = ready[Math.floor(rand() * ready.length)];
  mem.cd[m.id] = m.cool + WINDUP + m.strike + RECOVER;
  mem.busy = WINDUP + m.strike + RECOVER;
  return { input: { ...NO_INPUT }, go: m.id };
}
