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
//     ├── any state ──(hit)──▶ hit-recovery ──(ends)──▶ idle / jumping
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
  buffer: 0.05, // a section counts as charged from 95%
};

import { MAPS, DEFAULT_MAP, lineY, lineSlope } from './maps.js';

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
  flinchRecovery: 0.3, // hits 1 and 2 only flinch the victim (no launch, no mercy), so the combo can follow up
  flinchPush: 120, // px/s
  attackLunge: 140, // small forward step when swinging on the ground
  jumpAttackTime: 0.38, // jump attack: an overhead swing from top to bottom
  jumpAttackActive: [0.08, 0.21],
  dashAttackTime: 0.8, // dash attack: a huge swing from bottom to top...
  dashAttackActive: [0.07, 0.25], // ...then a long, punishable recovery
  dashAttackSpeed: 900, // keeps the dash's momentum, sliding to a stop
  tauntTime: 1.0,
  hitRecovery: 0.38, // stunned, no control
  heavyHitRecovery: 0.8, // hit while charging at least one full MP section: longer stun...
  heavyInvulnerable: 1.0, // ...and this much extra mercy once you can move again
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
  invulnerable: 0.9, // seconds of mercy after being hit (blinks)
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
    dropT: 0, invuln: 0, atkId: 0, atkBuf: 0, fallId: 0,
    mp: MP.start, mpTick: 0, charge: 0, charging: false, holdT: 0, needRelease: false, specialLv: 0, heavy: false,
    freeze: 0, spId: 0,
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

function comboStep(next, lungeK, time, chainAt) {
  return {
    enter(f, inp) {
      if (f.state !== 'attacking' && inp?.x) f.facing = Math.sign(inp.x); // turn between swings
      f.atkId++;
      f.atkBuf = 0;
      if (f.grounded) f.vx = f.facing * PHYS.attackLunge * (f.state === 'attacking-3' ? PHYS.comboLunge : 1);
    },
    update(f, inp, dt) {
      if (f.grounded) f.vx = approach(f.vx, 0, PHYS.groundAccel * 0.25 * dt);
      else f.vx = approach(f.vx, Math.sign(inp.x) * PHYS.walkSpeed * 0.6, PHYS.airAccel * dt);
      // facing is locked for the whole swing
      if (next && f.atkBuf > 0 && f.t >= chainAt() && f.grounded) return next;
      if (f.t >= time()) return settle(f, inp);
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
      if (f.t >= PHYS.jumpAttackTime) return settle(f, inp);
      return null;
    },
  },

  'dash-attacking': {
    // Out of a dash: a huge rising swing, then a long recovery you can't cancel.
    enter(f) {
      f.atkId++;
      f.atkBuf = 0;
      f.facing = f.dashDir;
      f.vx = f.dashDir * PHYS.dashAttackSpeed;
    },
    update(f, inp, dt) {
      const decel = f.grounded ? PHYS.groundAccel * 0.3 : PHYS.airAccel * 0.15;
      f.vx = approach(f.vx, 0, decel * dt);
      if (f.t >= PHYS.dashAttackTime) return settle(f, inp);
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
      if (f.t >= PHYS.specialTime) return settle(f, inp);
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
      if (f.t >= PHYS.sweepTime) return 'leaping';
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

  'knocked-down': {
    // Swept off your feet: lying on the ground, no control. Entered through knockDown().
    update(f, inp, dt) {
      f.vx = approach(f.vx, 0, PHYS.groundAccel * 0.5 * dt);
      if (f.t >= PHYS.knockedDownTime) return settle(f, inp);
      return null;
    },
  },

  // The basic attack: three chained swings (see PHYS.attack2Time...). A press during one
  // (buffered) starts the next as soon as its hit window is over; you can turn between swings.
  attacking: comboStep('attacking-2', 1, () => PHYS.attackTime, () => PHYS.attackActive[1]),
  'attacking-2': comboStep('attacking-3', 1, () => PHYS.attack2Time, () => PHYS.attack2Active[1]),
  'attacking-3': comboStep(null, PHYS.comboLunge, () => PHYS.attack3Time, () => 0),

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
      if (f.t >= (f.heavy ? PHYS.heavyHitRecovery : f.flinch ? PHYS.flinchRecovery : PHYS.hitRecovery)) return settle(f, inp);
      return null;
    },
  },
};

export const STATE_NAMES = Object.freeze(Object.keys(STATES));

function enter(f, name, inp) {
  f.state = name;
  f.t = 0;
  STATES[name].enter?.(f, inp);
}

/**
 * Advance one fighter by dt seconds (use SIM_DT). Mutates and returns `f`.
 * `frozen`: physics only, input ignored (countdown, match over).
 */
export function stepFighter(f, input, dt = SIM_DT, frozen = false) {
  if (!frozen) stepChariot(f, dt); // ethereal: not even a time freeze stops it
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

// Every press of attack charges, whatever the fighter is doing (the press also
// swings, if the fighter can, exactly as without MP). Only falling into a pit,
// or being hit (until the key is let go), stops it.
const NO_CHARGE = new Set(['fallen']);
// Where a release can't cast (the charge just fizzles, costing nothing).
const NO_CAST = new Set(['hit-recovery', 'knocked-down', 'fallen', 'special', 'sweeping', 'leaping', 'plunging', 'stuck', 'summoning']);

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
    if (held && !f.needRelease && f.holdT >= MP.chargeDelay && !NO_CHARGE.has(f.state) && f.mp > 0) f.charging = true;
    return;
  }
  if (held && !NO_CHARGE.has(f.state)) {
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
      enter(f, 'sweeping', NO_INPUT);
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
  // the combo: two horizontal sweeps (they only flinch: kind 'chain'), then a top-to-bottom finisher
  attacking: { time: PHYS.attackTime, active: PHYS.attackActive, fwd: [-12, HW - 8 + PHYS.attackReach + 16], up: 0.88, down: -0.1, kind: 'chain' },
  'attacking-2': { time: PHYS.attack2Time, active: PHYS.attack2Active, fwd: [-12, HW - 8 + PHYS.attackReach + 16], up: 0.88, down: -0.1, kind: 'chain' },
  'attacking-3': { time: PHYS.attack3Time, active: PHYS.attack3Active, fwd: [-14, HW - 8 + PHYS.attackReach + 34], up: 1.35, down: 0.05 },
  'jump-attacking': { time: PHYS.jumpAttackTime, active: PHYS.jumpAttackActive, fwd: [-14, 92], up: 1.3, down: 0.2 }, // wide, overhead to below the feet
  'dash-attacking': { time: PHYS.dashAttackTime, active: PHYS.dashAttackActive, fwd: [-20, 128], up: 1.75, down: 0.05 }, // huge
  special: { time: PHYS.specialTime, active: PHYS.specialActive, fwd: [-108, 108], up: 0.8, down: 0.05 }, // all around, across the x axis
  sweeping: { time: PHYS.sweepTime, active: PHYS.sweepActive, fwd: [0, 100], up: 0.3, down: 0.05, kind: 'sweep' }, // low, at the ankles
  plunging: { time: PHYS.plungeMax, active: [0.001, PHYS.plungeMax], fwd: [-30, 62], up: 0.2, down: 0.5, kind: 'pin' }, // the blade, below the feet
  });
}
rebuildAttacks();

// Untargetable while doing these (the spin and the sweep strike until the sword is in the ground).
export const UNTARGETABLE = new Set(['special', 'sweeping', 'leaping', 'plunging']);

/** The sword's hitbox while a swing is active, else null. */
export function attackBox(f) {
  const a = ATTACKS[f.state];
  if (!a || f.t < a.active[0] || f.t > a.active[1]) return null;
  const [n, far] = a.fwd;
  const x = f.facing > 0 ? f.x + n : f.x - far;
  const top = f.y - PHYS.height * a.up;
  return { x, y: top, w: far - n, h: f.y + PHYS.height * a.down - top };
}

export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Knockback + stun. dir: which way the victim flies (-1 left, 1 right).
 * Hit while charging at least one full MP section: the charged MP is lost and
 * it's a heavy hit — longer stun, more mercy afterwards.
 */
export function applyHit(f, dir, flinch = false) {
  const heavy = f.charging && f.charge >= MP.section - 1e-6; // at least one full section charged
  if (heavy) f.mp = Math.max(0, f.mp - f.charge);
  Object.assign(f, { charge: 0, charging: false, holdT: 0, needRelease: true, freeze: 0 }); // a hit breaks a freeze
  enter(f, 'hit-recovery', NO_INPUT);
  f.heavy = heavy;
  f.flinch = flinch && !heavy;
  f.facing = -dir; // look at whoever hit you
  if (f.flinch) {
    // a combo's first hits: a short stagger on the spot, no launch, no mercy
    f.vx = dir * PHYS.flinchPush;
    f.invuln = 0;
    return;
  }
  const k = heavy ? 1.25 : 1;
  f.vx = dir * PHYS.knockback[0] * k;
  f.vy = -PHYS.knockback[1] * k;
  f.grounded = false;
  f.platform = -1;
  f.invuln = heavy ? PHYS.heavyHitRecovery + PHYS.heavyInvulnerable : PHYS.invulnerable;
}

/** Swept: on the ground, no control, for PHYS.knockedDownTime. No damage and no mercy, so the plunge can land. */
export function knockDown(f, dir) {
  Object.assign(f, { charge: 0, charging: false, holdT: 0, needRelease: true, freeze: 0, heavy: false });
  enter(f, 'knocked-down', NO_INPUT);
  f.vx = dir * 120; // a little slide
  if (f.vy < 0) f.vy = 0;
  f.facing = -dir;
}

/** Pinned by the plunge (2 damage): stays down a little longer, then the usual mercy. */
export function pin(f, dir) {
  Object.assign(f, { charge: 0, charging: false, holdT: 0, needRelease: true, freeze: 0, heavy: false });
  enter(f, 'knocked-down', NO_INPUT);
  f.t = PHYS.pinnedAt;
  f.vx = 0;
  f.facing = -dir;
  f.invuln = PHYS.invulnerable + (PHYS.knockedDownTime - PHYS.pinnedAt);
}

// (`chained`: the attacker is on hit 2 or 3 of a combo, which can follow a flinch)
const canBeHit = (f, chained = false) => !(f.invuln > 0 || (f.state === 'hit-recovery' && !(chained && f.flinch)) || f.state === 'fallen' || UNTARGETABLE.has(f.state));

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
      if (v.id === a.id || !canBeHit(v.f, a.f.state === 'attacking-2' || a.f.state === 'attacking-3')) continue;
      const key = `${a.id}:${a.f.atkId}:${v.id}`;
      if (seen.has(key) || !overlaps(box, hurtbox(v.f))) continue;
      seen.add(key);
      const kind = ATTACKS[a.f.state].kind;
      const ratio = kind === 'sweep' ? 0 : kind === 'pin' ? RATIO.pin : RATIO[a.f.state] ?? 100;
      hits.push({ by: a.id, victim: v.id, dir: Math.sign(v.f.x - a.f.x) || a.f.facing, ratio, ...(kind ? { kind } : {}) });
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
      hits.push({ by: a.id, victim: v.id, dir: c.dir, ratio: RATIO.chariot, kind: 'chariot' });
    }
  }
  return hits;
}

// ------------------------------------------------------------- Network ---
// Compact form sent ~30 times a second.

export function pack(f) {
  const r = (v) => Math.round(v * 10) / 10;
  return { id: f.id, x: r(f.x), y: r(f.y), vx: r(f.vx), vy: r(f.vy), fc: f.facing, s: f.state, t: Math.round(f.t * 1000) / 1000, a: f.atkId, fl: f.fallId ?? 0, lv: f.specialLv ?? 0, hv: f.heavy ? 1 : 0, fk: f.flinch ? 1 : 0, fz: Math.round((f.freeze ?? 0) * 100) / 100, sp: f.spId ?? 0, g: f.grounded ? 1 : 0, iv: Math.round(f.invuln * 100) / 100, ...(f.mph ? { mv: f.mvi, ph: f.mph, tl: Math.round(f.mtl * 100) / 100 } : {}), cr: f.chariot ? [r(f.chariot.x0), r(f.chariot.y), f.chariot.dir, Math.round(f.chariot.age * 1000) / 1000, f.chariot.id] : 0 };
}

export function unpack(o) {
  return { id: o.id, x: o.x, y: o.y, vx: o.vx, vy: o.vy, facing: o.fc, state: STATES[o.s] ? o.s : 'idle', t: o.t, atkId: o.a, fallId: o.fl ?? 0, specialLv: o.lv ?? 0, heavy: Boolean(o.hv), flinch: Boolean(o.fk), freeze: o.fz ?? 0, spId: o.sp ?? 0, grounded: Boolean(o.g), invuln: o.iv ?? 0, mvi: o.mv ?? 0, mph: o.ph ?? 0, mtl: o.tl ?? 0, chariot: Array.isArray(o.cr) ? { x0: o.cr[0], y: o.cr[1], dir: o.cr[2] < 0 ? -1 : 1, age: o.cr[3], id: o.cr[4] } : null };
}
