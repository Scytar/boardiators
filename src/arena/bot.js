// Arena bot. Runs only in the host's browser and plays exactly like a human:
// it produces the same input a keyboard would, and the same physics apply.
//
//   botInput(me, others, mem, difficulty, dt, rand) → input for this frame
//
// It "thinks" every `react` seconds (normal: slower, hard: faster) and holds
// its decision in between, so it reacts like a person rather than instantly:
//   • go after the nearest opponent: climb platform to platform, drop down,
//     jump walls and leap over pits (never walk or dash into one),
//   • swing when they're within sword reach (in the air that's the overhead
//     jump attack), and sometimes dash in with a dash attack,
//   • dash in when far away, (hard) dodge an incoming swing,
//   • with a full MP section or more, sometimes stand and charge (hold attack)
//     and release a skill: the spin (1 section) or the sweep strike (2) when
//     someone is close, the golden chariot (3) at anyone on the same level,
//   • and now and then, taunt from a safe distance.
//
// The weapon (me.weapon) changes how it fights:
//   • sword: the default above,
//   • axe: as the sword, but it dashes in half as often (the chop is slow),
//   • spear: it closes to the point's reach and steps back when too close to stab,
//   • bow: it keeps its distance: steps back when someone is close, looses arrows in range,
//     closes in when far, and never charges a skill (the bow has no charge to hold).

import { NO_INPUT, PHYS, MP, MAP, ATTACKS, groundAt, platformY, chargedSections } from './sim.js';
import { lineY } from './maps.js';

const HW = PHYS.width / 2;

export const BOT_REACT = { normal: 0.32, hard: 0.14 }; // seconds between decisions
// `difficulty` can also be a number: the seconds between decisions (the campaign's enemies, see arena/campaign.js).
/** Hit-stunned, launched or lying down: no control. */
const stunned = (f) => f.state === 'hit-recovery' || f.state === 'blocking' || f.state === 'downed' || f.state === 'knocked-down';
const isHard = (d) => d === 'hard' || (typeof d === 'number' && d <= 0.5);
const SPEAR_REACH = 165; // the reach a spear bot closes to (the thrust itself reaches ~177 px)
const SPEAR_TOO_CLOSE = 55; // nearer than this the spear is useless: back off
const BOW_RANGE = { min: 230, max: 640 }; // arrows: nearer than min step back, farther than max close in

export function botInput(me, others, mem, difficulty = 'normal', dt = 1 / 60, rand = Math.random) {
  if (difficulty === 'idle') return { ...NO_INPUT }; // the debug dummy: no action at all
  mem.wait = (mem.wait ?? 0) - dt;
  mem.hold = (mem.hold ?? 0) - dt;
  // Charging a skill: hold attack, standing, until the sections for it are charged
  // (then release at once, before it rolls over into the next skill) or interrupted.
  if (mem.charge) {
    const target = nearest(me, others);
    const enough = chargedSections(me.charge) >= mem.charge;
    if (stunned(me) || (!me.charging && mem.chargeT > 0.6) || enough) {
      mem.charge = 0; // release
      mem.wait = 0.3;
      // holding towards the target on release: the sweep strike and the chariot go their way
      const x = target ? Math.sign(target.x - me.x) || me.facing : 0;
      return { ...NO_INPUT, x };
    }
    mem.chargeT = (mem.chargeT ?? 0) + dt;
    return { ...NO_INPUT, attackHeld: true };
  }
  // Keep the combo going: press attack again during hits 1 and 2 (once per swing, whatever the
  // decision timer says), if the target is still in reach.
  if ((me.state === 'attacking' || me.state === 'attacking-2' || me.state === 'attacking-3') && mem.chained !== me.atkId) {
    const t = nearest(me, others);
    mem.chained = me.atkId;
    if (t && Math.abs(t.x - me.x) < PHYS.attackReach + PHYS.width && Math.abs(t.y - me.y) < PHYS.height && (t.fatal || rand() < (isHard(difficulty) ? 0.9 : 0.6))) { // (a Fatal target: always go for the knockdown)
      return { ...NO_INPUT, attack: true };
    }
  }
  if (mem.wait > 0) {
    // Between decisions: keep doing the same, but react to the terrain every frame.
    const out = { ...NO_INPUT };
    if (mem.attackNext && (me.state === 'dashing' || me.state === 'jump-dashing')) {
      out.attack = true; // the second half of a dash attack
      mem.attackNext = false;
    }
    terrain(me, mem, out);
    return { ...out, x: mem.x ?? 0, down: Boolean(mem.down), jumpHeld: mem.hold > 0 };
  }
  mem.wait = (typeof difficulty === 'number' ? difficulty : BOT_REACT[difficulty] ?? BOT_REACT.normal) * (0.75 + rand() * 0.5);

  const target = nearest(me, others);
  if (!target || stunned(me) || me.state === 'fallen') {
    Object.assign(mem, { x: 0, down: false });
    return { ...NO_INPUT };
  }
  const dx = target.x - me.x;
  const dy = target.y - me.y; // < 0: target is higher up
  const adx = Math.abs(dx);
  const dir = Math.sign(dx) || me.facing;
  const weapon = me.weapon ?? 'sword';
  const reach = weapon === 'spear' ? SPEAR_REACH : PHYS.attackReach + PHYS.width * 0.6;
  const out = { ...NO_INPUT };

  // Horizontal: close in, but stop at sword distance.
  mem.x = adx > reach * 0.75 ? dir : 0;
  mem.down = false;

  const step = dy < -120 && me.grounded ? stepUp(me, target) : null;
  mem.step = dy < -120 ? (step ?? (me.grounded ? null : mem.step)) : null;
  if (step) {
    // Target is higher up: get under the right platform, then jump onto it.
    const under = me.x > step.x + 14 && me.x < step.x + step.w - 14;
    if (under) {
      out.jump = true;
      mem.hold = 0.35;
      mem.x = 0;
    } else mem.x = Math.sign(step.x + step.w / 2 - me.x);
  } else if (mem.step && !me.grounded) {
    // In the air on the way up: stay over the platform being climbed onto.
    const p = mem.step;
    mem.x = me.x < p.x + 30 ? 1 : me.x > p.x + p.w - 30 ? -1 : 0;
  } else if (dy > 120 && me.platform >= 0 && landsSafely(me.x, me.y + 1)) {
    mem.down = true; // target is below: drop through
  } else if (dy < -40 && adx < reach && me.grounded && rand() < 0.5) {
    out.jump = true; // hop up to swing at someone slightly above
    mem.hold = 0.2;
  }

  terrain(me, mem, out);

  // a spear too close to stab backs off to the point's reach
  const tooClose = weapon === 'spear' && adx < SPEAR_TOO_CLOSE && clearPath(me, -dir);
  if (tooClose) mem.x = -dir;
  const closeEnough = !tooClose && adx < reach && Math.abs(dy) < PHYS.height * 0.8;
  const busy = me.state in ATTACKS || me.state === 'dashing' || me.state === 'jump-dashing' || me.state === 'taunting' || me.state === 'leaping' || me.state === 'stuck' || me.state === 'knocked-down' || me.state === 'summoning';

  // A bow keeps its distance: back off when close (dash away when very close), loose when in range on the same level.
  if (weapon === 'bow' && !busy && Math.abs(dy) < PHYS.height * 0.8) {
    if (adx < BOW_RANGE.min && clearPath(me, -dir)) {
      mem.x = -dir;
      if (adx < 150 && me.dashCd <= 0 && rand() < (isHard(difficulty) ? 0.5 : 0.3)) out.dash = -dir;
      return { ...out, x: mem.x, down: mem.down, jumpHeld: mem.hold > 0 };
    }
    if (adx > BOW_RANGE.max) {
      mem.x = dir;
      return { ...out, x: mem.x, down: mem.down, jumpHeld: mem.hold > 0 };
    }
    if (adx >= BOW_RANGE.min) { // in range: turn to them, then loose
      mem.x = 0;
      if (me.facing !== dir) mem.x = dir;
      else out.attack = true;
      return { ...out, x: mem.x, down: mem.down, jumpHeld: mem.hold > 0 };
    }
  }
  const finish = Boolean(target.fatal) && me.dashCd <= 0 && adx > 40 && adx < 230 && clearPath(me, dir); // a Fatal target: a dash attack knocks down
  if (closeEnough && !busy && !finish) {
    if (me.facing !== dir) mem.x = dir; // turn first, swing on the next decision
    else out.attack = true;
  }

  // Hard bots dodge a swing that's coming at them.
  mem.attackNext = false;
  if (isHard(difficulty) && target.state in ATTACKS && adx < reach * 1.4 && !out.attack && rand() < 0.6) {
    if (me.grounded && rand() < 0.5) {
      out.jump = true;
      mem.hold = 0.3;
    } else if (clearPath(me, -dir)) out.dash = -dir;
  } else if (!busy && !out.attack && me.dashCd <= 0 && (adx > reach || finish) && adx < 230 && Math.abs(dy) < PHYS.height && clearPath(me, dir) && rand() < (finish ? 0.9 : (isHard(difficulty) ? 0.35 : 0.15) * (weapon === 'axe' ? 0.5 : 1))) {
    out.dash = dir; // dash attack: dash in now, swing on the next frame
    mem.x = dir;
    mem.attackNext = true;
    mem.wait = Math.min(mem.wait, 0.1);
  } else if (adx > 480 && me.dashCd <= 0 && !busy && clearPath(me, dir) && rand() < (isHard(difficulty) ? 0.45 : 0.25)) {
    out.dash = dir; // close the distance quickly
  }

  // Skills, by the MP sections available: the chariot (3) down the same level from
  // afar; the sweep strike (2) or the spin (1) when an opponent is close.
  const sections = chargedSections(me.mp ?? 0);
  const level = Math.abs(dy) < PHYS.height;
  if (sections >= 1 && me.grounded && !busy && !out.attack && level && weapon !== 'bow') {
    const hard = isHard(difficulty);
    let k = 0;
    if (sections >= 3 && adx < 900 && rand() < (hard ? 0.25 : 0.12)) k = 3;
    else if (sections >= 2 && adx < 120 && rand() < (hard ? 0.3 : 0.15)) k = 2;
    else if (adx < 130 && rand() < (hard ? 0.3 : 0.15)) k = 1;
    if (k) {
      mem.charge = k; // sections to charge
      mem.chargeT = 0;
      mem.x = 0;
      return { ...NO_INPUT, attackHeld: true };
    }
  }

  // Showing off.
  if (adx > 700 && me.grounded && !busy && rand() < 0.04) {
    out.taunt = true;
    mem.x = 0;
  }

  return { ...out, x: mem.x, down: mem.down, jumpHeld: mem.hold > 0 };
}

const JUMP_REACH = (PHYS.jumpSpeed ** 2) / (2 * PHYS.gravity) - 20; // how high a full jump gets you

/** The current map's platforms as { x, w, line }. */
const platforms = () => MAP.platforms.map((line) => ({ x: line[0][0], w: line[line.length - 1][0] - line[0][0], line }));

/** Reflexes: jump walls, leap over pits, keep going once committed to a leap. */
function terrain(me, mem, out) {
  if (me.state === 'fallen' || stunned(me)) return;
  if (me.grounded && mem.x) {
    const ahead = me.x + mem.x * (HW + 26);
    const g = groundAt(ahead);
    if (g && g.y < me.y - (HW + 2)) {
      out.jump = true; // a wall / step up
      mem.hold = 0.35;
    } else if (!landsSafely(ahead, me.y - 1) && !landsSafely(ahead + mem.x * 40, me.y - 1)) {
      out.jump = true; // pit ahead: leap it
      mem.hold = 0.45;
      mem.leap = mem.x;
    }
  } else if (!me.grounded && mem.leap) {
    mem.x = mem.leap; // over a pit: don't turn back mid-leap
  }
  if (me.grounded && !out.jump) mem.leap = 0;
}

/** Would something catch me if I fell at x (from height y)? Walkable ground, or a platform below y. */
function landsSafely(x, y = -Infinity) {
  const g = groundAt(x);
  if (g && Math.abs(g.slope) <= 1) return true;
  return MAP.platforms.some((_, i) => {
    const py = platformY(i, x);
    return py !== null && py > y;
  });
}

/** No pit along a dash's path (≈ 200 px) in direction dir. */
function clearPath(me, dir) {
  for (let d = 30; d <= 230; d += 25) if (!landsSafely(me.x + dir * d, me.y - 1)) return false;
  return true;
}

/** The platform to jump onto next to climb towards the target (one within a jump's height above me). */
function stepUp(me, target) {
  let best = null;
  let bestD = Infinity;
  for (const p of platforms()) {
    const py = lineY(p.line, Math.min(p.x + p.w, Math.max(p.x, me.x)));
    const rise = me.y - py;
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
    if (o.state === 'fallen') continue;
    const d = Math.hypot(o.x - me.x, (o.y - me.y) * 1.5);
    if (d < bestD) [best, bestD] = [o, d];
  }
  return best;
}
