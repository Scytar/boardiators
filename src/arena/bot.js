// Arena bot. Runs only in the host's browser and plays exactly like a human:
// it produces the same input a keyboard would, and the same physics apply.
//
//   botInput(me, others, mem, difficulty, dt, rand) → input for this frame
//
// It "thinks" every `react` seconds (normal: slower, hard: faster) and holds
// its decision in between, so it reacts like a person rather than instantly:
//   • go after the nearest opponent (jump up to them on the platform, drop down),
//   • swing when they're within sword reach,
//   • dash in when far away, (hard) dodge an incoming swing,
//   • and now and then, taunt from a safe distance.

import { NO_INPUT, PHYS, PLATFORMS } from './sim.js';

export const BOT_REACT = Object.freeze({ normal: 0.32, hard: 0.14 }); // seconds between decisions

export function botInput(me, others, mem, difficulty = 'normal', dt = 1 / 60, rand = Math.random) {
  mem.wait = (mem.wait ?? 0) - dt;
  mem.hold = (mem.hold ?? 0) - dt;
  const held = { x: mem.x ?? 0, down: Boolean(mem.down), jumpHeld: mem.hold > 0 };
  if (mem.wait > 0) return { ...NO_INPUT, ...held };
  mem.wait = (BOT_REACT[difficulty] ?? BOT_REACT.normal) * (0.75 + rand() * 0.5);

  const target = nearest(me, others);
  if (!target || me.state === 'hit-recovery') {
    Object.assign(mem, { x: 0, down: false });
    return { ...NO_INPUT };
  }
  const dx = target.x - me.x;
  const dy = target.y - me.y; // < 0: target is higher up
  const adx = Math.abs(dx);
  const dir = Math.sign(dx) || me.facing;
  const reach = PHYS.attackReach + PHYS.width * 0.6;
  const out = { ...NO_INPUT };

  // Horizontal: close in, but stop at sword distance.
  mem.x = adx > reach * 0.75 ? dir : 0;
  mem.down = false;

  const step = dy < -120 && me.grounded ? stepUp(me, target) : null;
  mem.step = dy < -120 ? (step ?? (me.grounded ? null : mem.step)) : null;
  if (step) {
    // Target is higher up: get under the right platform, then jump onto it.
    const under = me.x > step.x + 10 && me.x < step.x + step.w - 10;
    if (under) {
      out.jump = true;
      mem.hold = 0.35;
      mem.x = 0;
    } else mem.x = Math.sign(step.x + step.w / 2 - me.x);
  } else if (mem.step && !me.grounded) {
    // In the air on the way up: stay over the platform being climbed onto.
    const p = mem.step;
    mem.x = me.x < p.x + 30 ? 1 : me.x > p.x + p.w - 30 ? -1 : 0;
  } else if (dy > 120 && me.platform >= 0) {
    mem.down = true; // target is below: drop through
  } else if (dy < -40 && adx < reach && me.grounded && rand() < 0.5) {
    out.jump = true; // hop up to swing at someone slightly above
    mem.hold = 0.2;
  }

  const closeEnough = adx < reach && Math.abs(dy) < PHYS.height * 0.8;
  const busy = me.state === 'attacking' || me.state === 'dashing' || me.state === 'jump-dashing' || me.state === 'taunting';
  if (closeEnough && !busy) {
    if (me.facing !== dir) mem.x = dir; // turn first, swing on the next decision
    else out.attack = true;
  }

  // Hard bots dodge a swing that's coming at them.
  if (difficulty === 'hard' && target.state === 'attacking' && adx < reach * 1.4 && !out.attack && rand() < 0.6) {
    if (me.grounded && rand() < 0.5) {
      out.jump = true;
      mem.hold = 0.3;
    } else out.dash = -dir;
  } else if (adx > 480 && me.dashCd <= 0 && !busy && rand() < (difficulty === 'hard' ? 0.45 : 0.25)) {
    out.dash = dir; // close the distance quickly
  }

  // Showing off.
  if (adx > 700 && me.grounded && !busy && rand() < 0.04) {
    out.taunt = true;
    mem.x = 0;
  }

  return { ...out, x: mem.x, down: mem.down, jumpHeld: mem.hold > 0 };
}

const JUMP_REACH = (PHYS.jumpSpeed ** 2) / (2 * PHYS.gravity) - 20; // how high a full jump gets you

/** The platform to jump onto next to climb towards the target (one within a jump's height above me). */
function stepUp(me, target) {
  let best = null;
  let bestD = Infinity;
  for (const p of PLATFORMS) {
    const rise = me.y - p.y;
    if (rise < 40 || rise > JUMP_REACH) continue;
    // prefer the one nearest the target, horizontally
    const d = Math.max(0, p.x - target.x, target.x - (p.x + p.w)) + Math.abs(p.x + p.w / 2 - me.x) * 0.25;
    if (d < bestD) [best, bestD] = [p, d];
  }
  return best;
}

function nearest(me, others) {
  let best = null;
  let bestD = Infinity;
  for (const o of others) {
    const d = Math.hypot(o.x - me.x, (o.y - me.y) * 1.5);
    if (d < bestD) [best, bestD] = [o, d];
  }
  return best;
}
