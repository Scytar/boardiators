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
//     ├──taunt───▶ taunting  ──(ends)──▶ idle
//     └── any state ──(hit)──▶ hit-recovery ──(ends)──▶ idle / jumping
//
// Coordinates: x grows right, y grows DOWN; a fighter's (x, y) is the middle
// of its feet. Units are "world pixels"; the renderer scales them to the screen.

export const SIM_HZ = 60;
export const SIM_DT = 1 / SIM_HZ;

// The map: the Colosseum arch. Two pillars wall the sides (left/right are the
// inner faces), sand floor, and three one-way platforms: two low ones and one
// high one in the middle, which can only be reached from a low one. View
// scrolling comes later (see render.js).
export const WORLD = Object.freeze({ width: 1280, height: 720, floorY: 675, left: 76, right: 1204 });
// One-way platforms: jump up through them, stand on them, press down to drop.
export const PLATFORMS = Object.freeze([
  Object.freeze({ x: 185, y: 495, w: 349, h: 10 }), // low left
  Object.freeze({ x: 746, y: 495, w: 369, h: 10 }), // low right
  Object.freeze({ x: 424, y: 308, w: 438, h: 10 }), // high middle
]);

// All tunable movement / combat numbers.
export const PHYS = Object.freeze({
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
  attackLunge: 140, // small forward step when swinging on the ground
  tauntTime: 1.0,
  hitRecovery: 0.38, // stunned, no control
  knockback: [560, 460], // [sideways, upwards] px/s
  invulnerable: 0.9, // seconds of mercy after being hit (blinks)
  doubleTapMs: 250, // two taps of left/right this close together = dash
});

const HW = PHYS.width / 2;

export const NO_INPUT = Object.freeze({ x: 0, down: false, jumpHeld: false, jump: false, dash: 0, attack: false, taunt: false });

/** Start positions by seat, facing the middle. */
export function spawnFighter(id, seat = 0) {
  const xs = [0.12, 0.88, 0.35, 0.65];
  const x = Math.round(WORLD.width * xs[seat % 4]);
  return {
    id, x, y: WORLD.floorY, vx: 0, vy: 0,
    facing: x < WORLD.width / 2 ? 1 : -1,
    state: 'idle', t: 0,
    grounded: true, platform: -1, airDash: true,
    dashCd: 0, dashDir: 1, coyote: 0, jumpBuf: 0, jumpHeld: false, cut: false,
    dropT: 0, invuln: 0, atkId: 0, atkBuf: 0,
  };
}

// ------------------------------------------------------- State machine ---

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
      if (f.atkBuf > 0) return 'attacking';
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
      if (f.t >= PHYS.dashTime) {
        f.vx = f.dashDir * PHYS.walkSpeed;
        return settle(f, inp);
      }
      return null;
    },
  },

  attacking: {
    enter(f) {
      f.atkId++;
      f.atkBuf = 0;
      if (f.grounded) f.vx = f.facing * PHYS.attackLunge;
    },
    update(f, inp, dt) {
      if (f.grounded) f.vx = approach(f.vx, 0, PHYS.groundAccel * 0.25 * dt);
      else f.vx = approach(f.vx, Math.sign(inp.x) * PHYS.walkSpeed * 0.6, PHYS.airAccel * dt);
      // facing is locked for the whole swing
      if (f.t >= PHYS.attackTime) return settle(f, inp);
      return null;
    },
  },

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

  'hit-recovery': {
    // Entered only through applyHit(). No control until it ends.
    update(f, inp, dt) {
      if (f.grounded) f.vx = approach(f.vx, 0, PHYS.groundAccel * 0.3 * dt);
      if (f.t >= PHYS.hitRecovery) return settle(f, inp);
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
  const inp = frozen ? NO_INPUT : input ?? NO_INPUT;
  f.t += dt;
  f.dashCd = Math.max(0, f.dashCd - dt);
  f.dropT = Math.max(0, f.dropT - dt);
  f.invuln = Math.max(0, f.invuln - dt);
  f.jumpBuf = Math.max(0, f.jumpBuf - dt);
  if (!f.grounded) f.coyote = Math.max(0, f.coyote - dt);
  f.atkBuf = Math.max(0, f.atkBuf - dt);
  if (inp.jump) f.jumpBuf = PHYS.jumpBuffer;
  if (inp.attack) f.atkBuf = PHYS.attackBuffer;
  f.jumpHeld = Boolean(inp.jumpHeld);

  // Up to a few transitions per frame (e.g. landing straight into a buffered jump).
  for (let i = 0; i < 3; i++) {
    const next = STATES[f.state].update(f, inp, dt);
    if (!next || next === f.state) break;
    enter(f, next, inp);
  }
  integrate(f, dt, STATES[f.state].gravity !== false);
  return f;
}

function integrate(f, dt, gravity) {
  if (gravity) f.vy = Math.min(PHYS.maxFall, f.vy + PHYS.gravity * dt);
  const prevY = f.y;
  f.x += f.vx * dt;
  f.y += f.vy * dt;

  // Side walls
  if (f.x < WORLD.left + HW) [f.x, f.vx] = [WORLD.left + HW, Math.max(0, f.vx)];
  if (f.x > WORLD.right - HW) [f.x, f.vx] = [WORLD.right - HW, Math.min(0, f.vx)];

  f.grounded = false;
  f.platform = -1;
  if (f.y >= WORLD.floorY) {
    f.y = WORLD.floorY;
    f.vy = Math.min(0, f.vy);
    f.grounded = true;
  } else if (f.vy >= 0 && f.dropT <= 0) {
    // One-way platforms: only land when coming down onto the top edge.
    PLATFORMS.forEach((p, i) => {
      if (prevY <= p.y && f.y >= p.y && f.x + HW > p.x && f.x - HW < p.x + p.w) {
        f.y = p.y;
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

export const hurtbox = (f) => ({ x: f.x - HW, y: f.y - PHYS.height, w: PHYS.width, h: PHYS.height });

/** The sword's hitbox while the swing is active, else null. */
export function attackBox(f) {
  if (f.state !== 'attacking' || f.t < PHYS.attackActive[0] || f.t > PHYS.attackActive[1]) return null;
  const w = PHYS.attackReach;
  const x = f.facing > 0 ? f.x + HW - 8 : f.x - HW + 8 - w;
  return { x, y: f.y - PHYS.height * 0.88, w, h: PHYS.height * 0.62 };
}

export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Knockback + stun. dir: which way the victim flies (-1 left, 1 right). */
export function applyHit(f, dir) {
  enter(f, 'hit-recovery', NO_INPUT);
  f.vx = dir * PHYS.knockback[0];
  f.vy = -PHYS.knockback[1];
  f.grounded = false;
  f.platform = -1;
  f.facing = -dir; // look at whoever hit you
  f.invuln = PHYS.invulnerable;
}

/**
 * Swings that connect. `fighters`: [{ id, f }] (alive ones only).
 * `seen`: Set of "attacker:swing:victim" keys already counted (one swing
 * hits each victim once); new hits are added to it.
 * Returns [{ by, victim, dir }].
 */
export function findHits(fighters, seen) {
  const hits = [];
  for (const a of fighters) {
    const box = attackBox(a.f);
    if (!box) continue;
    for (const v of fighters) {
      if (v.id === a.id || v.f.invuln > 0 || v.f.state === 'hit-recovery') continue;
      const key = `${a.id}:${a.f.atkId}:${v.id}`;
      if (seen.has(key) || !overlaps(box, hurtbox(v.f))) continue;
      seen.add(key);
      hits.push({ by: a.id, victim: v.id, dir: Math.sign(v.f.x - a.f.x) || a.f.facing });
    }
  }
  return hits;
}

// ------------------------------------------------------------- Network ---
// Compact form sent ~30 times a second.

export function pack(f) {
  const r = (v) => Math.round(v * 10) / 10;
  return { id: f.id, x: r(f.x), y: r(f.y), vx: r(f.vx), vy: r(f.vy), fc: f.facing, s: f.state, t: Math.round(f.t * 1000) / 1000, a: f.atkId, g: f.grounded ? 1 : 0, iv: Math.round(f.invuln * 100) / 100 };
}

export function unpack(o) {
  return { id: o.id, x: o.x, y: o.y, vx: o.vx, vy: o.vy, facing: o.fc, state: STATES[o.s] ? o.s : 'idle', t: o.t, atkId: o.a, grounded: Boolean(o.g), invuln: o.iv ?? 0 };
}
