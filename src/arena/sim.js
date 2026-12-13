// Arena simulation — pure and deterministic: no DOM, no clock, no network.
//
//   stepFighter(f, input, dt, frozen)  advance one fighter by dt seconds
//   applyHit(f, dir)                   knock a fighter back (dir: -1 left, 1 right)
//   findHits(fighters, seen)           which active swings overlap which bodies
//
// Every fighter is driven by its own state machine (STATES below):
//
//   idle ⇄ walking ──jump──▶ jumping ──dash──▶ jump-dashing ──▶ jumping
//     │        │                │  ▲                              │
//     │        └──double tap──▶ dashing ──(ends)──▶ idle / walking / jumping
//     ├──attack──▶ attacking ──(ends)──▶ idle / walking / jumping
//     │   jumping ──attack──▶ jump-attacking (overhead, top → bottom, wide)
//     │   dashing / jump-dashing ──attack──▶ dash-attacking (huge rising swing, long recovery)
//     ├──release a charged attack (≥ 1 MP section, on the ground)──▶ special (spin, untargetable)
//     ├──taunt───▶ taunting  ──(ends)──▶ idle
//     ├── any state ──(hit, no down)──▶ hit-recovery (a stagger) ──(ends)──▶ idle / jumping
//     ├── any state ──(hit that knocks down)──▶ downed (airborne, no control) ──(lands)──▶ knocked-down (untargetable,
//     │                                  gets up) ──▶ a second of grace ──▶ idle   (an MP-charge break skips the fall)
//     └── any state ──(fell into a pit)──▶ fallen ──respawnFighter()──▶ idle
//
// Coordinates: x grows right, y grows DOWN; a fighter's (x, y) is the middle
// of its feet. Units are "world pixels"; the renderer scales them to the screen.

export const SIM_HZ = 60;
export const SIM_DT = 1 / SIM_HZ;
// Game pace: the whole simulation runs at this fraction of real time, so
// every movement, swing and animation is slowed down evenly (jump heights and
// dash distances stay the same). All durations in PHYS are in game seconds;
// MP (below) runs on real seconds.
export let TIME_SCALE = 2 / 3;
/** Debug tuning (tuning.js) can change the pace between matches. */
export function setTimeScale(v) {
  TIME_SCALE = v;
}

// MP: 0–100, in 3 sections. Hold attack to charge it, release on the ground:
// the sections charged pick the skill, and cost exactly that many sections —
// 1 → the spin (special), 2 → the sweep strike, 3 → the golden chariot.
// A section counts from 95% charged (`buffer`). Real-time rates.
// (MP, PHYS and FREEZE stay mutable only so debug tuning — tuning.js — can change
// them between matches; nothing else writes to them.)
export const MP = {
  max: 100,
  start: 10,
  section: 100 / 3,
  regenTick: 0.5, // regen comes in ticks every half second...
  regenPerSec: 2, // ...adding up to 2% per second
  chargePerSec: 100 / 3 / 0.6, // holding attack charges a section every 0.6 s
  chargeDelay: 0, // hold attack this long before charging begins (0: from the press)
  showAfter: 0.3, // the charge animation only shows after holding attack this long
  buffer: 0.05, // a section counts as charged from 95%
};

import { MAPS, DEFAULT_MAP, lineY, lineSlope } from './maps.js';
import { WEAPONS, WEAPON_IDS, weaponIndex } from './weapons.js';

// The current map (see maps.js). Every browser sets the same one when a match
// starts (setMap), so the physics agree.
export let MAP = MAPS[DEFAULT_MAP];
export function setMap(id) {
  MAP = MAPS[id] ?? MAPS[DEFAULT_MAP];
  return MAP;
}

// All tunable movement / combat numbers.
export const PHYS = {
  width: 48,
  height: 84,
  gravity: 2800, // px/s²
  maxFall: 1500,
  walkSpeed: 400,
  groundAccel: 6000, // how fast you reach walking speed / stop (snappy)
  airAccel: 4000,
  jumpSpeed: 1250, // apex ≈ 280 px: enough to reach the platform (240 px up) from the floor
  jumpCut: 0.45, // releasing jump early keeps this much upward speed (short hops)
  coyoteTime: 0.08, // you can still jump this long after walking off an edge
  jumpBuffer: 0.12, // a jump pressed this long before landing still happens
  attackBuffer: 0.15, // an attack pressed during a dash/swing happens right after it
  dashSpeed: 1100,
  dashTime: 0.16, // ≈ 176 px
  dashCooldown: 0.4,
  dropTime: 0.22, // after pressing down on the platform, ignore it this long
  attackTime: 0.34, // whole swing
  attackActive: [0.07, 0.17], // the window when it can hit
  attackReach: 60,
  // The basic attack is a 3-hit combo. Hit 1: a horizontal sweep (above). Pressing attack
  // during a swing (the attack buffer) chains the next one once the sweep's hit window is over.
  // Hit 2: a horizontal sweep back. Hit 3: a short anticipation, then a sweep from top to bottom.
  attack2Time: 0.34,
  attack2Active: [0.06, 0.16],
  attack3Time: 0.5,
  attack3Active: [0.14, 0.26], // (the first 0.14 s are the anticipation)
  comboLunge: 1.3, // the finisher steps this much further than hits 1 and 2
  flinchRecovery: 0.3, // a hit that doesn't down only staggers the victim for this long (no launch, no mercy): it can be followed up
  flinchPush: 120, // px/s
  attackLunge: 140, // small forward step when swinging on the ground
  jumpAttackTime: 0.38, // jump attack: an overhead swing from top to bottom
  jumpAttackActive: [0.08, 0.21],
  dashAttackTime: 0.8, // dash attack: a huge swing from bottom to top...
  dashAttackActive: [0.07, 0.25], // ...then a long, punishable recovery
  dashAttackSpeed: 900, // keeps the dash's momentum, sliding to a stop
  tauntTime: 1.0,
  // Downing: a hit that downs launches the victim (no control until it lands), then it lies there
  // untargetable while it gets up, then it still can't be hit for a moment.
  downTime: 1.0, // landing → getting up again, untargetable
  chargeDownTime: 2.0, // hit while charging at least one full MP section: down at once (no waiting to land), this long
  getUpGrace: 1.0, // untargetable this long after getting up (stops with a time freeze, so a freeze can't waste it)
  hitGuard: 0.12, // the referee ignores a second hit on the same victim within this (lag compensation can replay one)
  specialTime: 0.62, // the special: two full spins of the sword
  specialActive: [0.04, 0.58],
  // The sweep strike (2 MP sections): leg sweep → small leap → (time freeze at
  // the top) → plunge the sword down → pull it out of the ground.
  sweepTime: 0.3,
  sweepActive: [0.08, 0.2], // knocks down, no damage
  leapSpeed: [300, 900], // [forward, up] px/s: apex ≈ 145 px up, ≈ 95 px ahead
  plungeSpeed: 1700, // straight down
  plungeMax: 1, // safety: give up plunging after this long
  stuckTime: 0.5 * TIME_SCALE, // pulling the sword out of the ground: 0.5 real seconds, vulnerable
  knockedDownTime: 1.0, // swept: lying on the ground, no control (the last 0.25 s is getting up)
  pinnedAt: 0.45, // pinned by the plunge: lie there from this point of knockedDownTime
  // The golden chariot (3 MP sections): an ethereal projectile — no physics,
  // passes through walls — that rushes across the arena in front of the caster.
  summonTime: 0.25, // the caster's brief "sword up" pose
  chariotSpeed: 500, // REAL px/s (not slowed by the game pace)
  chariotSize: [220, 110], // hitbox [width, height], centred on it, resting on the caster's feet line
  chariotBehind: 140, // it appears this far behind the caster
  knockback: [560, 460], // [sideways, upwards] px/s
  respawnTime: 3, // after falling into a pit
  respawnInvulnerable: 1,
  slipSpeed: 260, // minimum sideways speed when sliding down a slope steeper than 45°
  doubleTapMs: 250, // two taps of left/right this close together = dash
};

const HW = PHYS.width / 2;

export const NO_INPUT = Object.freeze({ x: 0, down: false, jumpHeld: false, jump: false, dash: 0, attack: false, attackHeld: false, taunt: false });

// ------------------------------------------------------------- Terrain ---

/** Solid ground below/at x: { y, slope } (the highest surface there), or null over a pit. */
export function groundAt(x) {
  let best = null;
  for (const line of MAP.ground) {
    const y = lineY(line, x);
    if (y !== null && (!best || y < best.y)) best = { y, slope: lineSlope(line, x) };
  }
  return best;
}

const PLATFORM_EXT = HW * 0.6; // you can stand with part of your body past a platform's end
export const platformY = (i, x) => lineY(MAP.platforms[i], x, PLATFORM_EXT);
const steep = (slope) => Math.abs(slope) > 1; // more than 45°

/** x positions where a fighter can safely stand on solid ground (for spawns). */
export function safeSpots(step = 8) {
  const out = [];
  for (let x = MAP.left + HW + 4; x <= MAP.right - HW - 4; x += step) {
    const ok = [-HW, 0, HW].every((d) => {
      const g = groundAt(x + d);
      return g && !steep(g.slope);
    });
    if (ok) out.push(x);
  }
  return out;
}

/** Start positions by seat, facing the middle. */
export function spawnFighter(id, seat = 0, slot = null) {
  let x = MAP.spawns[seat % MAP.spawns.length];
  if (slot) { // Team Clash: team a on the left, team b on the right, in a row
    const want = slot.team === 'a' ? MAP.left + 150 + slot.index * 70 : MAP.right - 150 - slot.index * 70;
    x = safeSpots().reduce((best, c) => (Math.abs(c - want) < Math.abs(best - want) ? c : best), want);
  }
  return {
    id, x, y: groundAt(x)?.y ?? MAP.height, vx: 0, vy: 0,
    facing: x < MAP.width / 2 ? 1 : -1,
    state: 'idle', t: 0,
    grounded: true, platform: -1, airDash: true,
    dashCd: 0, dashDir: 1, coyote: 0, jumpBuf: 0, jumpHeld: false, cut: false,
    dropT: 0, invuln: 0, atkId: 0, atkBuf: 0, fallId: 0, dnd: false, dur: 0,
    mp: MP.start, mpTick: 0, charge: 0, charging: false, holdT: 0, needRelease: false, specialLv: 0, heavy: false,
    freeze: 0, spId: 0, weapon: 'sword', arrows: [], arrowId: 0, nShot: 0,
  };
}

/** Back in the arena after a fall: at x (on the ground there), briefly invulnerable. */
export function respawnFighter(f, x) {
  Object.assign(f, {
    x, y: groundAt(x)?.y ?? MAP.height, vx: 0, vy: 0, grounded: true, platform: -1, airDash: true,
    coyote: 0, jumpBuf: 0, atkBuf: 0, dropT: 0, cut: false, invuln: PHYS.respawnInvulnerable * TIME_SCALE, // that many real seconds
    charge: 0, charging: false, holdT: 0, freeze: 0,
    facing: x < MAP.width / 2 ? 1 : -1,
  });
  enter(f, 'idle', NO_INPUT);
  return f;
}

/** The safe spot farthest (horizontally) from all the given x positions. */
export function farthestSpot(xs) {
  const spots = safeSpots();
  if (!xs.length) return spots[Math.floor(spots.length / 2)];
  let best = spots[0];
  let bestD = -1;
  for (const x of spots) {
    const d = Math.min(...xs.map((o) => Math.abs(o - x)));
    if (d > bestD) [best, bestD] = [x, d];
  }
  return best;
}

// ------------------------------------------------------- State machine ---

function comboStep(next) {
  return {
    enter(f, inp) {
      if (f.state !== 'attacking' && inp?.x) f.facing = Math.sign(inp.x); // turn between swings
      f.atkId++;
      f.atkBuf = 0;
      if (f.grounded) f.vx = f.facing * (attacksOf(f)[f.state].lunge ?? PHYS.attackLunge * (f.state === 'attacking-3' ? PHYS.comboLunge : 1));
    },
    update(f, inp, dt) {
      const m = attacksOf(f)[f.state];
      if (f.grounded) f.vx = approach(f.vx, 0, PHYS.groundAccel * 0.25 * dt);
      else f.vx = approach(f.vx, Math.sign(inp.x) * PHYS.walkSpeed * 0.6, PHYS.airAccel * dt);
      // facing is locked for the whole swing
      if (next && f.atkBuf > 0 && f.t >= (m.shoot ? m.time * 0.8 : m.active[1]) && f.grounded) return next;
      if (f.t >= m.time) return settle(f, inp);
      return null;
    },
  };
}

const approach = (v, target, step) => (v < target ? Math.min(target, v + step) : Math.max(target, v - step));
const face = (f, x) => {
  if (x) f.facing = x > 0 ? 1 : -1;
};
const canDash = (f, inp) => Boolean(inp.dash) && f.dashCd <= 0;
const dashDirFor = (f, inp) => (inp.dash === -1 || inp.dash === 1 ? inp.dash : inp.x ? Math.sign(inp.x) : f.facing);
const settle = (f, inp) => (f.grounded ? (inp.x ? 'walking' : 'idle') : 'jumping');

function doJump(f) {
  f.vy = -PHYS.jumpSpeed;
  f.grounded = false;
  f.platform = -1;
  f.jumpBuf = 0;
  f.coyote = 0;
  f.cut = false;
}

function dropThrough(f) {
  f.dropT = PHYS.dropTime;
  f.grounded = false;
  f.platform = -1;
  f.y += 1;
}

/** What idle/walking do with this frame's input. */
function groundChoices(f, inp) {
  if (!f.grounded) return 'jumping'; // walked off an edge (coyote time still allows a jump)
  if (f.atkBuf > 0) return 'attacking';
  if (inp.taunt) return 'taunting';
  if (canDash(f, inp)) return 'dashing';
  if (f.jumpBuf > 0) {
    doJump(f);
    return 'jumping';
  }
  if (inp.down && f.platform >= 0) {
    dropThrough(f);
    return 'jumping';
  }
  return inp.x ? 'walking' : 'idle';
}

/**
 * Each state: enter(f, inp) when it starts, update(f, inp, dt) every frame
 * (returns the next state's name to switch), gravity:false to float.
 */
export const STATES = {
  idle: {
    update(f, inp, dt) {
      f.vx = approach(f.vx, 0, PHYS.groundAccel * dt);
      face(f, inp.x);
      return groundChoices(f, inp);
    },
  },

  walking: {
    update(f, inp, dt) {
      f.vx = approach(f.vx, Math.sign(inp.x) * PHYS.walkSpeed, PHYS.groundAccel * dt);
      face(f, inp.x);
      return groundChoices(f, inp);
    },
  },

  jumping: {
    // Airborne, going up or falling.
    update(f, inp, dt) {
      f.vx = approach(f.vx, Math.sign(inp.x) * PHYS.walkSpeed, PHYS.airAccel * dt);
      face(f, inp.x);
      if (!f.jumpHeld && f.vy < 0 && !f.cut) {
        f.vy *= PHYS.jumpCut; // let go early → shorter hop
        f.cut = true;
      }
      if (f.jumpBuf > 0 && f.coyote > 0) {
        doJump(f); // late jump right after leaving an edge
        return null;
      }
      if (f.atkBuf > 0) return 'jump-attacking';
      if (canDash(f, inp) && f.airDash) return 'jump-dashing';
      if (f.grounded && f.vy >= 0) return groundChoices(f, inp);
      return null;
    },
  },

  dashing: {
    gravity: false,
    enter(f, inp) {
      f.dashDir = dashDirFor(f, inp);
      f.facing = f.dashDir;
      f.vx = f.dashDir * PHYS.dashSpeed;
      f.vy = 0;
      f.dashCd = PHYS.dashCooldown + PHYS.dashTime;
    },
    update(f, inp) {
      f.vx = f.dashDir * PHYS.dashSpeed;
      if (f.atkBuf > 0) return 'dash-attacking';
      if (f.jumpBuf > 0 && (f.grounded || f.coyote > 0)) {
        doJump(f); // dash-jump keeps the momentum
        return 'jumping';
      }
      if (f.t >= PHYS.dashTime) {
        f.vx = f.dashDir * PHYS.walkSpeed;
        return settle(f, inp);
      }
      return null;
    },
  },

  'jump-dashing': {
    gravity: false,
    enter(f, inp) {
      STATES.dashing.enter(f, inp);
      f.airDash = false; // once per jump; landing gives it back
    },
    update(f, inp) {
      f.vx = f.dashDir * PHYS.dashSpeed;
      if (f.atkBuf > 0) return 'dash-attacking';
      if (f.t >= PHYS.dashTime) {
        f.vx = f.dashDir * PHYS.walkSpeed;
        return settle(f, inp);
      }
      return null;
    },
  },

  'jump-attacking': {
    // In the air: the sword comes down over your head in front of you.
    enter(f) {
      f.atkId++;
      f.atkBuf = 0;
    },
    update(f, inp, dt) {
      if (f.grounded) f.vx = approach(f.vx, 0, PHYS.groundAccel * 0.5 * dt);
      else f.vx = approach(f.vx, Math.sign(inp.x) * PHYS.walkSpeed * 0.7, PHYS.airAccel * dt);
      if (!f.jumpHeld && f.vy < 0 && !f.cut) {
        f.vy *= PHYS.jumpCut;
        f.cut = true;
      }
      if (f.t >= attacksOf(f)['jump-attacking'].time) return settle(f, inp);
      return null;
    },
  },

  'dash-attacking': {
    // Out of a dash: a huge rising swing, then a long recovery you can't cancel.
    enter(f) {
      f.atkId++;
      f.atkBuf = 0;
      f.facing = f.dashDir;
      f.vx = f.dashDir * (attacksOf(f)['dash-attacking'].lunge ?? PHYS.dashAttackSpeed);
    },
    update(f, inp, dt) {
      const decel = f.grounded ? PHYS.groundAccel * 0.3 : PHYS.airAccel * 0.15;
      f.vx = approach(f.vx, 0, decel * dt);
      if (f.t >= attacksOf(f)['dash-attacking'].time) return settle(f, inp);
      return null;
    },
  },

  special: {
    // Two full spins of the sword, standing still. Untargetable meanwhile.
    enter(f) {
      f.atkId++;
      f.atkBuf = 0;
      f.vx = 0;
    },
    update(f, inp, dt) {
      f.vx = approach(f.vx, 0, PHYS.groundAccel * dt);
      if (f.t >= attacksOf(f).special.time) return settle(f, inp);
      return null;
    },
  },

  volley: {
    // The bow's 2-section skill: a volley of arrows loosed in turn (see fireShots), standing still.
    enter(f) {
      f.atkId++;
      f.atkBuf = 0;
      f.vx = 0;
    },
    update(f, inp, dt) {
      f.vx = approach(f.vx, 0, PHYS.groundAccel * dt);
      if (f.t >= attacksOf(f).volley.time) return settle(f, inp);
      return null;
    },
  },

  sweeping: {
    // Sweep strike, part 1: a low leg sweep. Untargetable from here until 'stuck'.
    enter(f) {
      f.atkId++;
      f.atkBuf = 0;
      f.vx = 0;
    },
    update(f, inp, dt) {
      f.vx = approach(f.vx, 0, PHYS.groundAccel * dt);
      if (f.t >= attacksOf(f).sweeping.time) return 'leaping';
      return null;
    },
  },

  leaping: {
    // Part 2: a small jump forward. At the top, the plunge (and the time freeze) begins.
    enter(f) {
      f.vx = f.facing * PHYS.leapSpeed[0];
      f.vy = -PHYS.leapSpeed[1];
      f.grounded = false;
      f.platform = -1;
    },
    update(f) {
      if (f.t > 0.02 && f.vy >= 0) return 'plunging';
      if (f.t > 0.02 && f.grounded) return 'plunging'; // bumped a ceiling and came back down
      return null;
    },
  },

  plunging: {
    // Part 3: hangs at the top through the time freeze, then drives the sword straight down.
    gravity: false,
    enter(f) {
      f.atkId++;
      f.vx = 0;
      f.vy = 0;
      f.spId = (f.spId ?? 0) + 1; // the time freeze starts here, mid-air
    },
    update(f) {
      if (f.t > 0) f.vy = PHYS.plungeSpeed; // (not on the frame it starts: that one is the top)
      if ((f.grounded && f.t > 0) || f.t >= PHYS.plungeMax) return 'stuck';
      return null;
    },
  },

  stuck: {
    // Part 4: the sword is in the ground. Vulnerable again.
    enter(f) {
      f.vx = 0;
    },
    update(f, inp, dt) {
      f.vx = approach(f.vx, 0, PHYS.groundAccel * dt);
      if (f.t >= PHYS.stuckTime) return settle(f, inp);
      return null;
    },
  },

  summoning: {
    // The golden chariot: a brief pose, sword raised, as it appears (see stepChariot).
    enter(f) {
      f.vx = 0;
      f.atkBuf = 0;
    },
    update(f, inp, dt) {
      f.vx = approach(f.vx, 0, PHYS.groundAccel * dt);
      if (f.t >= PHYS.summonTime) return settle(f, inp);
      return null;
    },
  },

  downed: {
    // Launched by a hit that knocks down: no control until it lands, then it lies down (knocked-down) and gets up.
    update(f, inp, dt) {
      if (f.grounded) {
        f.dnd = true; // untargetable while it gets up
        f.dur = PHYS.downTime;
        return 'knocked-down';
      }
      return null;
    },
  },

  'knocked-down': {
    // On the ground, no control. Either swept (knockDown(): lying there, still hittable, so the plunge can land)
    // or downed (`dnd`: untargetable while it gets up, then a second of grace). `dur`: how long it lasts.
    update(f, inp, dt) {
      f.vx = approach(f.vx, 0, PHYS.groundAccel * 0.5 * dt);
      if (f.t >= (f.dur || PHYS.knockedDownTime)) {
        if (f.dnd) f.invuln = PHYS.getUpGrace; // counted in game time, after the freeze check: a time freeze pauses it
        return settle(f, inp);
      }
      return null;
    },
  },

  // The basic attack: three chained swings (see PHYS.attack2Time...). A press during one
  // (buffered) starts the next as soon as its hit window is over; you can turn between swings.
  attacking: comboStep('attacking-2'),
  'attacking-2': comboStep('attacking-3'),
  'attacking-3': comboStep(null),

  taunting: {
    enter(f) {
      f.vx = 0;
    },
    update(f, inp, dt) {
      f.vx = approach(f.vx, 0, PHYS.groundAccel * dt);
      if (!f.grounded) return 'jumping';
      if (f.t >= PHYS.tauntTime) return settle(f, inp);
      return null; // committed: you can't cancel a taunt, so it's a real risk
    },
  },

  fallen: {
    // Fell into a pit: out of the arena until respawnFighter() (match.js calls
    // it after PHYS.respawnTime). Not drawn, can't hit or be hit.
    gravity: false,
    enter(f) {
      f.vx = 0;
      f.vy = 0;
      f.fallId++;
    },
    update() {
      return null;
    },
  },

  'hit-recovery': {
    // Entered only through applyHit(). No control until it ends.
    update(f, inp, dt) {
      if (f.grounded) f.vx = approach(f.vx, 0, PHYS.groundAccel * 0.3 * dt);
      if (f.t >= PHYS.flinchRecovery) return settle(f, inp);
      return null;
    },
  },
};

export const STATE_NAMES = Object.freeze(Object.keys(STATES));

function enter(f, name, inp) {
  f.state = name;
  f.t = 0;
  if (name !== 'knocked-down') f.dnd = false;
  f.nShot = 0;
  STATES[name].enter?.(f, inp);
}

/**
 * Advance one fighter by dt seconds (use SIM_DT). Mutates and returns `f`.
 * `frozen`: physics only, input ignored (countdown, match over).
 */
/** Moves a fighter's projectiles (real seconds). Also run for a dead fighter: what it loosed still flies and hits. */
export function stepProjectiles(f, dt = SIM_DT) {
  stepChariot(f, dt);
  stepArrows(f, dt);
}

export function stepFighter(f, input, dt = SIM_DT, frozen = false) {
  if (!frozen) stepProjectiles(f, dt); // ethereal: not even a time freeze stops them
  // Time freeze (around a special): everything about this fighter stops. Real seconds.
  if (f.freeze > 0) {
    f.freeze = Math.max(0, f.freeze - dt);
    return f;
  }
  const inp = frozen ? NO_INPUT : input ?? NO_INPUT;
  const realDt = dt;
  dt *= TIME_SCALE; // game time
  if (!frozen) stepMp(f, inp, realDt);
  f.t += dt;
  f.dashCd = Math.max(0, f.dashCd - dt);
  f.dropT = Math.max(0, f.dropT - dt);
  f.invuln = Math.max(0, f.invuln - dt);
  f.jumpBuf = Math.max(0, f.jumpBuf - dt);
  if (!f.grounded) f.coyote = Math.max(0, f.coyote - dt);
  f.atkBuf = Math.max(0, f.atkBuf - dt);
  if (inp.jump) f.jumpBuf = PHYS.jumpBuffer;
  if (inp.attack) f.atkBuf = PHYS.attackBuffer; // a press swings as soon as the fighter can (and also starts charging MP)
  f.jumpHeld = Boolean(inp.jumpHeld);

  // Up to a few transitions per frame (e.g. landing straight into a buffered jump).
  for (let i = 0; i < 3; i++) {
    const next = STATES[f.state].update(f, inp, dt);
    if (!next || next === f.state) break;
    enter(f, next, inp);
  }
  if (f.state === 'fallen') return f;
  const mv = attacksOf(f)[f.state];
  if (mv?.shoot && !frozen) fireShots(f, mv);
  integrate(f, dt, STATES[f.state].gravity !== false);
  if (MAP.pitY !== null && f.y > MAP.pitY) enter(f, 'fallen', inp);
  return f;
}

/**
 * The special's time freeze: when a special starts, every fighter whose body
 * centre is within `near` px of the caster's body centre (the caster too) is
 * frozen for `nearTime` real seconds; within `far` px, for `farTime`.
 */
/**
 * Each move's attack_ratio: the % of the damage it does (see arena/stats.js:
 * damage = ratio × attack × 1/(100 + defense)). Keyed by the attacker's state;
 * `pin` is the sweep strike's plunge, `chariot` the golden chariot.
 */
export const RATIO = {
  attacking: 100, 'attacking-2': 100, 'attacking-3': 100, 'jump-attacking': 100, 'dash-attacking': 100,
  special: 100, // the spin (it hits once per MP section spent)
  pin: 200,
  chariot: 300,
};

export const FREEZE = { near: 200, far: 400, nearTime: 1.2, farTime: 0.5 };

/**
 * The follow camera of big maps (render.js reads it; it lives here so the debug
 * panel can tune it like everything else). `zoom` 1 = the classic 1280×720 view.
 */
export const CAMERA = { zoom: 1.15, smoothing: 5, lookAhead: 0.25 };

/** Freezes fighter f if it's within reach of a special cast at (x, y) (feet). Returns the seconds applied (0 = out of reach). */
export function timeFreeze(x, y, f) {
  if (f.state === 'fallen') return 0;
  const d = Math.hypot(f.x - x, f.y - y); // both centres are PHYS.height/2 above the feet
  const secs = d <= FREEZE.near ? FREEZE.nearTime : d <= FREEZE.far ? FREEZE.farTime : 0;
  if (secs > (f.freeze ?? 0)) f.freeze = secs;
  return secs;
}

// Where a charge can build (and keeps building): moving, jumping and dashing don't cancel it.
/** Sections a charge is worth (0–3): a section counts from (1 - MP.buffer) of it. */
export const chargedSections = (charge) => Math.min(3, Math.floor(charge / MP.section + MP.buffer + 1e-6));

// ------------------------------------------------------------- Arrows ---
// A bow's arrow is a straight-flying hitbox (no physics): position from where it left, its direction and its age,
// like the chariot, plus gravity (ARROW.gravity): it flies in an arc. It ends when it has flown ARROW.life real seconds,
// leaves the arena, or hits the ground. Projectiles (arrows, the chariot) keep going when their owner dies: see stepProjectiles.
export const ARROW = { life: 1.1, len: 46, h: 14, max: 14, gravity: 500 }; // gravity: px/s² (real seconds), the arrow drops the further it flies
export const arrowX = (a) => a.x0 + a.dir * a.speed * a.age;
export const arrowY = (a) => a.y0 + a.vy * a.age + 0.5 * ARROW.gravity * a.age * a.age;
/** The arrow's vertical speed now (px/s, + = falling): where it points. */
export const arrowVy = (a) => a.vy + ARROW.gravity * a.age;
/** The arrow's hitbox: its head is at the front. */
export function arrowBox(a) {
  const hx = arrowX(a);
  return { x: a.dir > 0 ? hx - ARROW.len : hx, y: arrowY(a) - ARROW.h / 2, w: ARROW.len, h: ARROW.h };
}
/** Moves a fighter's arrows (real seconds, like the chariot: a time freeze doesn't stop them). */
function stepArrows(f, realDt) {
  if (!f.arrows?.length) return;
  for (const a of f.arrows) {
    a.age += realDt;
    const x = arrowX(a);
    const y = arrowY(a);
    const gy = arrowVy(a) > 0 ? groundAt(x)?.y : undefined; // only a falling arrow can hit the ground
    if (a.age > ARROW.life || x < -60 || x > MAP.width + 60 || (gy !== undefined && y >= gy)) a.dead = true;
  }
  f.arrows = f.arrows.filter((a) => !a.dead);
}
/** Looses the arrows of the move's `shoot` list whose time has come. */
function fireShots(f, m) {
  while (f.nShot < m.shoot.length && f.t >= m.shoot[f.nShot].at) {
    const sh = m.shoot[f.nShot++];
    const rad = ((sh.angle ?? 0) * Math.PI) / 180;
    f.arrowId = (f.arrowId ?? 0) + 1;
    if (f.arrows.length >= ARROW.max) f.arrows.shift();
    f.arrows.push({
      id: f.arrowId, x0: f.x + f.facing * 30, y0: f.y - PHYS.height * (sh.up ?? 0.62), dir: f.facing,
      speed: Math.cos(rad) * sh.speed, vy: Math.sin(rad) * sh.speed, age: 0,
      ratio: sh.ratio ?? 100, kd: Boolean(sh.knockdowns), kdAir: Boolean(sh.knockdownsInAir), pierce: Boolean(sh.pierce),
    });
  }
}

/** Where a chariot is now. */
export const chariotX = (c) => c.x0 + c.dir * PHYS.chariotSpeed * c.age;
/** The chariot's hitbox. */
export function chariotBox(c) {
  const [w, h] = PHYS.chariotSize;
  return { x: chariotX(c) - w / 2, y: c.y - h, w, h };
}
/** Moves a fighter's chariot (real seconds; ethereal: straight through everything) until it leaves the arena. */
function stepChariot(f, realDt) {
  const c = f.chariot;
  if (!c) return;
  c.age += realDt;
  const x = chariotX(c);
  if (x < -PHYS.chariotSize[0] || x > MAP.width + PHYS.chariotSize[0]) f.chariot = null;
}

// Every press of attack charges, whatever state the fighter is in (the press also
// swings, if the fighter can, exactly as without MP). Only being hit (until the
// key is let go) stops it. The charge effect is only drawn after MP.showAfter.
// Where a release can't cast (the charge just fizzles, costing nothing).
const NO_CAST = new Set(['hit-recovery', 'downed', 'knocked-down', 'fallen', 'special', 'sweeping', 'volley', 'leaping', 'plunging', 'stuck', 'summoning']);

/** MP regen (in half-second ticks) and the hold-to-charge / release-to-spin logic. Real time. */
function stepMp(f, inp, dt) {
  f.mpTick += dt;
  while (f.mpTick >= MP.regenTick) {
    f.mpTick -= MP.regenTick;
    f.mp = Math.min(MP.max, f.mp + (f.mpRegen ?? MP.regenPerSec) * MP.regenTick); // the fighter's stat (set by the match), else the default
  }
  const held = Boolean(inp.attackHeld);
  if (!held) f.needRelease = false;
  f.holdT = held && !f.needRelease ? f.holdT + dt : 0;
  if (!f.charging) {
    if (held && !f.needRelease && f.holdT >= MP.chargeDelay && f.mp > 0) f.charging = true;
    return;
  }
  if (held) {
    f.charge = Math.min(f.mp, f.charge + MP.chargePerSec * dt);
    return;
  }
  // Released (or interrupted, e.g. by being stunned): the skill for the sections charged.
  const lv = chargedSections(f.charge);
  if (!held && lv >= 1 && f.grounded && !NO_CAST.has(f.state)) {
    // exactly lv sections — or what's left, if the 95% buffer let a skill through
    f.mp = Math.max(0, f.mp - lv * MP.section);
    if (inp.x) f.facing = Math.sign(inp.x); // holding a direction picks the side
    if (lv === 1) {
      f.specialLv = 1;
      f.spId = (f.spId ?? 0) + 1; // others see the new id and freeze if they're close
      enter(f, 'special', NO_INPUT);
    } else if (lv === 2) {
      enter(f, WEAPONS[f.weapon]?.skill2 ?? 'sweeping', NO_INPUT);
    } else {
      f.chariotId = (f.chariotId ?? 0) + 1;
      f.chariot = { id: f.chariotId, x0: f.x - f.facing * PHYS.chariotBehind, y: f.y, dir: f.facing, age: 0 };
      enter(f, 'summoning', NO_INPUT);
    }
  }
  f.charge = 0;
  f.charging = false;
}

function integrate(f, dt, gravity) {
  if (gravity) f.vy = Math.min(PHYS.maxFall, f.vy + PHYS.gravity * dt);
  const prevX = f.x;
  const prevY = f.y;
  const wasGrounded = f.grounded;
  const wasPlatform = f.platform;

  // ---- Horizontal: side walls, then rock walls ----
  let nx = f.x + f.vx * dt;
  if (nx < MAP.left + HW) [nx, f.vx] = [MAP.left + HW, Math.max(0, f.vx)];
  if (nx > MAP.right - HW) [nx, f.vx] = [MAP.right - HW, Math.min(0, f.vx)];
  if (nx !== f.x) {
    // Rock rising above your feet at your leading edge is a wall — except a
    // walkable slope you're standing on (it rises at most HW over half a body).
    const dir = Math.sign(nx - f.x);
    const g = groundAt(nx + dir * HW);
    const climb = wasGrounded && wasPlatform < 0 ? HW + 2 : 10;
    if (g && g.y < f.y - climb) [nx, f.vx] = [f.x, 0];
  }
  f.x = nx;

  // ---- Vertical ----
  f.y += f.vy * dt;
  f.grounded = false;
  f.platform = -1;
  const g = groundAt(f.x);
  if (g) {
    // Walking down a slope: stay glued to it (a ≤45° slope drops ≤ the step you took).
    const glue = wasGrounded && wasPlatform < 0 && f.vy >= 0 ? Math.abs(f.x - prevX) * 1.05 + 2 : 0;
    if (f.y >= g.y - glue) {
      f.y = g.y;
      if (steep(g.slope)) {
        // Too steep to stand: slide down it (still airborne, so no jumping off it).
        const down = Math.sign(g.slope) > 0 ? 1 : -1; // y grows down: positive slope goes down to the right
        f.vx = down * Math.max(Math.abs(f.vx), PHYS.slipSpeed, Math.max(0, f.vy) / Math.abs(g.slope));
        f.vy = Math.max(0, f.vy);
      } else {
        f.vy = Math.min(0, f.vy);
        f.grounded = true;
      }
    }
  }
  if (!f.grounded && f.vy >= 0 && f.dropT <= 0) {
    // One-way platforms: only land when coming down onto the top edge.
    MAP.platforms.forEach((_, i) => {
      const py = platformY(i, f.x);
      if (py === null) return;
      const prevPy = platformY(i, prevX) ?? py;
      const glue = wasPlatform === i ? Math.abs(f.x - prevX) * 1.05 + 2 : 0;
      if (prevY <= prevPy + glue + 0.01 && f.y >= py - glue) {
        f.y = py;
        f.vy = 0;
        f.grounded = true;
        f.platform = i;
      }
    });
  }
  if (f.grounded) {
    f.airDash = true;
    f.coyote = PHYS.coyoteTime;
    f.cut = false;
  }
}

// -------------------------------------------------------------- Combat ---

/** The body that can be hit. Lying down (knocked-down) it's wide and low. */
export function hurtbox(f) {
  if (f.state === 'knocked-down') {
    const h = PHYS.height * 0.35;
    return { x: f.x - PHYS.width, y: f.y - h, w: PHYS.width * 2, h };
  }
  return { x: f.x - HW, y: f.y - PHYS.height, w: PHYS.width, h: PHYS.height };
}

// Every attack: how long it lasts, when it can hit, and its hitbox while it can,
// relative to the fighter (fwd: from the body's centre towards where it faces;
// up/down: from the feet, in multiples of the body height).
export const ATTACKS = {};
/** (Re)builds ATTACKS from PHYS — at load, and after debug tuning changes PHYS. */
export function rebuildAttacks() {
  Object.assign(ATTACKS, {
  // Every attack says whether it downs the victim: `knockdowns` always, `knockdownsInAir` only if the victim is in the air
  // (on the ground it just staggers). Neither: a stagger, so it can be followed up (the combo's first two hits,
  // the golden chariot). Hold back from the finisher and the victim never goes down.
  // the combo: two horizontal sweeps, then a top-to-bottom finisher (it knocks down)
  attacking: { time: PHYS.attackTime, active: PHYS.attackActive, fwd: [-12, HW - 8 + PHYS.attackReach + 16], up: 0.88, down: -0.1, knockdowns: false, knockdownsInAir: false },
  'attacking-2': { time: PHYS.attack2Time, active: PHYS.attack2Active, fwd: [-12, HW - 8 + PHYS.attackReach + 16], up: 0.88, down: -0.1, knockdowns: false, knockdownsInAir: false },
  'attacking-3': { time: PHYS.attack3Time, active: PHYS.attack3Active, fwd: [-14, HW - 8 + PHYS.attackReach + 34], up: 1.35, down: 0.05, knockdowns: true, knockdownsInAir: false },
  'jump-attacking': { time: PHYS.jumpAttackTime, active: PHYS.jumpAttackActive, fwd: [-14, 92], up: 1.3, down: 0.2, knockdowns: false, knockdownsInAir: true }, // wide, overhead to below the feet
  'dash-attacking': { time: PHYS.dashAttackTime, active: PHYS.dashAttackActive, fwd: [-20, 128], up: 1.75, down: 0.05, knockdowns: true, knockdownsInAir: false }, // huge
  special: { time: PHYS.specialTime, active: PHYS.specialActive, fwd: [-108, 108], up: 0.8, down: 0.05, knockdowns: true, knockdownsInAir: false }, // all around, across the x axis
  sweeping: { time: PHYS.sweepTime, active: PHYS.sweepActive, fwd: [0, 100], up: 0.3, down: 0.05, kind: 'sweep', knockdowns: true, knockdownsInAir: false }, // low, at the ankles
  plunging: { time: PHYS.plungeMax, active: [0.001, PHYS.plungeMax], fwd: [-30, 62], up: 0.2, down: 0.5, kind: 'pin', knockdowns: true, knockdownsInAir: false }, // the blade, below the feet
  });
  // each weapon's table: the sword's entry for every state, overridden field by field by the weapon's own move
  for (const id of WEAPON_IDS) {
    const table = id === 'sword' ? ATTACKS : { ...ATTACKS };
    if (id !== 'sword') for (const [state, m] of Object.entries(WEAPONS[id].moves)) table[state] = { ...ATTACKS[state], ...m };
    WEAPON_ATTACKS[id] = table;
  }
}
const WEAPON_ATTACKS = {};
rebuildAttacks();

/** The move table of fighter `f`'s weapon (the sword's, for anything without one). */
export const attacksOf = (f) => WEAPON_ATTACKS[f.weapon] ?? ATTACKS;

// Untargetable while doing these (the spin and the sweep strike until the sword is in the ground).
export const UNTARGETABLE = new Set(['special', 'sweeping', 'leaping', 'plunging']);

/** The sword's hitbox while a swing is active, else null. */
export function attackBox(f) {
  const a = attacksOf(f)[f.state];
  if (!a || f.t < a.active[0] || f.t > a.active[1]) return null;
  const [n, far] = a.fwd;
  const x = f.facing > 0 ? f.x + n : f.x - far;
  const top = f.y - PHYS.height * a.up;
  return { x, y: top, w: far - n, h: f.y + PHYS.height * a.down - top };
}

export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Loses the charge (and the MP it held if it was a full section or more) and any time freeze: every hit does. Returns whether the charge was broken (a full section or more). */
function breakCharge(f) {
  const broke = Boolean(f.charging && f.charge >= MP.section - 1e-6);
  if (broke) f.mp = Math.max(0, f.mp - f.charge);
  Object.assign(f, { charge: 0, charging: false, holdT: 0, needRelease: true, freeze: 0 });
  return broke;
}

/**
 * A hit lands. dir: which way the victim flies (-1 left, 1 right). `knockdown`: this blow knocks down.
 *  - Charging at least one full MP section: the charge is lost and the victim is downed AT ONCE, for
 *    PHYS.chargeDownTime — no waiting to land, so a hit can't stun-lock somebody who has MP ready.
 *  - `knockdown`: launched, no control until it lands, then it gets up untargetable (PHYS.downTime) and has a
 *    second of grace after.
 *  - Otherwise just a stagger (PHYS.flinchRecovery): no launch, no mercy, so it can be followed up.
 * Somebody already down only takes the damage (unless the charge breaks).
 */
export function applyHit(f, dir, knockdown = false) {
  const broke = breakCharge(f);
  if (!broke && (f.state === 'downed' || f.state === 'knocked-down')) return; // already down
  f.facing = -dir; // look at whoever hit you
  f.heavy = broke;
  f.flinch = false;
  if (!broke && !knockdown) {
    enter(f, 'hit-recovery', NO_INPUT);
    f.flinch = true;
    f.vx = dir * PHYS.flinchPush;
    f.invuln = 0;
    return;
  }
  const k = broke ? 1.25 : 1;
  f.vx = dir * PHYS.knockback[0] * k;
  f.vy = -PHYS.knockback[1] * k;
  f.grounded = false;
  f.platform = -1;
  f.invuln = 0;
  if (broke) {
    enter(f, 'knocked-down', NO_INPUT); // the getting-down animation starts right now, even in the air
    f.dnd = true;
    f.dur = PHYS.chargeDownTime;
  } else enter(f, 'downed', NO_INPUT);
}

/** Swept: lying on the ground, no control, for PHYS.knockedDownTime. No damage and still hittable, so the plunge can land. */
export function knockDown(f, dir) {
  breakCharge(f);
  f.heavy = false;
  enter(f, 'knocked-down', NO_INPUT);
  f.dur = PHYS.knockedDownTime;
  f.vx = dir * 120; // a little slide
  if (f.vy < 0) f.vy = 0;
  f.facing = -dir;
}

/** Pinned by the plunge (2 damage): a down, from where they lie. */
export function pin(f, dir) {
  breakCharge(f);
  f.heavy = false;
  enter(f, 'knocked-down', NO_INPUT);
  f.dnd = true;
  f.dur = PHYS.downTime;
  f.t = f.dur * (PHYS.pinnedAt / PHYS.knockedDownTime); // already lying: skip the fall
  f.vx = 0;
  f.facing = -dir;
  f.invuln = 0;
}

/** What a hit event (`{ kind, knockdown, dir }`, as the referee broadcasts it) does to the victim. */
export function applyHitEffect(f, h) {
  if (h.kind === 'sweep') knockDown(f, h.dir);
  else if (h.kind === 'pin') pin(f, h.dir);
  else applyHit(f, h.dir, Boolean(h.knockdown));
}

/** Can this fighter be hit right now? (Getting up after a down, a grace second after it, a spin... say no.) */
export const canBeHit = (f) => !(f.invuln > 0 || f.state === 'fallen' || (WEAPONS[f.weapon]?.untargetable ? WEAPONS[f.weapon].untargetable.includes(f.state) : UNTARGETABLE.has(f.state)) || (f.state === 'knocked-down' && f.dnd));

/**
 * Swings that connect. `fighters`: [{ id, f }] (alive ones only).
 * `seen`: Set of "attacker:swing:victim" keys already counted (one swing
 * hits each victim once); new hits are added to it.
 * Returns [{ by, victim, dir, ratio, kind? }]: `ratio` is the move's attack_ratio in %
 * (RATIO; kind 'sweep' knocks down with ratio 0, 'pin' is the plunge, 'chariot' the chariot).
 */
export function findHits(fighters, seen, onlyBy = null) {
  const hits = [];
  for (const a of fighters) {
    if (onlyBy !== null && a.id !== onlyBy) continue; // lag compensation: judge one attacker at a time
    const box = a.f.freeze > 0 ? null : attackBox(a.f); // a frozen swing doesn't cut
    if (!box) continue;
    for (const v of fighters) {
      if (v.id === a.id || !canBeHit(v.f)) continue;
      const key = `${a.id}:${a.f.atkId}:${v.id}`;
      if (seen.has(key) || !overlaps(box, hurtbox(v.f))) continue;
      seen.add(key);
      const atk = attacksOf(a.f)[a.f.state];
      const kind = atk.kind;
      const ratio = kind === 'sweep' ? 0 : atk.ratio ?? (kind === 'pin' ? RATIO.pin : RATIO[a.f.state] ?? 100);
      const knockdown = Boolean(atk.knockdowns || (atk.knockdownsInAir && !v.f.grounded)); // `knockdownsInAir`: only if the victim is off the ground
      hits.push({ by: a.id, victim: v.id, dir: Math.sign(v.f.x - a.f.x) || a.f.facing, ratio, knockdown, ...(kind ? { kind } : {}) });
    }
  }
  // Arrows: each flies straight on and hits the first fighter it meets (a piercing one, every fighter once).
  for (const a of fighters) {
    if (!a.f.arrows?.length || (onlyBy !== null && a.id !== onlyBy)) continue;
    for (const ar of a.f.arrows) {
      if (ar.dead) continue;
      const box = arrowBox(ar);
      for (const v of fighters) {
        if (v.id === a.id || !canBeHit(v.f)) continue;
        const key = `${a.id}:a${ar.id}:${v.id}`;
        if (seen.has(key) || !overlaps(box, hurtbox(v.f))) continue;
        seen.add(key);
        hits.push({ by: a.id, victim: v.id, dir: ar.dir, ratio: ar.ratio, knockdown: Boolean(ar.kd || (ar.kdAir && !v.f.grounded)), kind: 'arrow' });
        if (!ar.pierce) { ar.dead = true; break; }
      }
    }
  }
  // Chariots: each one tramples each fighter once, knocking them the way it runs.
  for (const a of fighters) {
    const c = a.f.chariot;
    if (!c || (onlyBy !== null && a.id !== onlyBy)) continue;
    const box = chariotBox(c);
    for (const v of fighters) {
      if (v.id === a.id || !canBeHit(v.f)) continue;
      const key = `${a.id}:c${c.id}:${v.id}`;
      if (seen.has(key) || !overlaps(box, hurtbox(v.f))) continue;
      seen.add(key);
      hits.push({ by: a.id, victim: v.id, dir: c.dir, ratio: RATIO.chariot, knockdown: false, kind: 'chariot' }); // the chariot never knocks down: a stagger, so it can be followed up
    }
  }
  return hits;
}

// ------------------------------------------------------------- Network ---
// Compact form sent ~30 times a second.

export function pack(f) {
  const r = (v) => Math.round(v * 10) / 10;
  return { id: f.id, x: r(f.x), y: r(f.y), vx: r(f.vx), vy: r(f.vy), fc: f.facing, s: f.state, t: Math.round(f.t * 1000) / 1000, a: f.atkId, fl: f.fallId ?? 0, lv: f.specialLv ?? 0, hv: f.heavy ? 1 : 0, fk: f.flinch ? 1 : 0, fz: Math.round((f.freeze ?? 0) * 100) / 100, sp: f.spId ?? 0, g: f.grounded ? 1 : 0, iv: Math.round(f.invuln * 100) / 100, ...(f.dnd ? { dn: 1 } : {}), ...(f.dur ? { du: Math.round(f.dur * 100) / 100 } : {}), ...(f.mph ? { mv: f.mvi, ph: f.mph, tl: Math.round(f.mtl * 100) / 100 } : {}), ...(f.weapon && f.weapon !== 'sword' ? { w: weaponIndex(f.weapon) } : {}), ...(f.arrows?.length ? { ar: f.arrows.map((a) => [r(a.x0), r(a.y0), a.dir, Math.round(a.age * 1000) / 1000, a.id, Math.round(a.speed), Math.round(a.vy)]) } : {}), cr: f.chariot ? [r(f.chariot.x0), r(f.chariot.y), f.chariot.dir, Math.round(f.chariot.age * 1000) / 1000, f.chariot.id] : 0 };
}

export function unpack(o) {
  return { id: o.id, x: o.x, y: o.y, vx: o.vx, vy: o.vy, facing: o.fc, state: STATES[o.s] ? o.s : 'idle', t: o.t, atkId: o.a, fallId: o.fl ?? 0, specialLv: o.lv ?? 0, heavy: Boolean(o.hv), flinch: Boolean(o.fk), freeze: o.fz ?? 0, spId: o.sp ?? 0, grounded: Boolean(o.g), invuln: o.iv ?? 0, dnd: Boolean(o.dn), dur: o.du ?? 0, mvi: o.mv ?? 0, mph: o.ph ?? 0, mtl: o.tl ?? 0, weapon: WEAPON_IDS[o.w] ?? 'sword', arrows: Array.isArray(o.ar) ? o.ar.map((a) => ({ x0: a[0], y0: a[1], dir: a[2] < 0 ? -1 : 1, age: a[3], id: a[4], speed: a[5], vy: a[6] })) : [], chariot: Array.isArray(o.cr) ? { x0: o.cr[0], y: o.cr[1], dir: o.cr[2] < 0 ? -1 : 1, age: o.cr[3], id: o.cr[4] } : null };
}
