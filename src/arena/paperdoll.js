// Paper-doll gladiator (feature flag FEATURE_PAPER_DOLL, see .env.example): a sword fighter drawn
// from separate parts (body, head, arms, legs, sword) and posed per state, instead of one sprite
// sheet frame. A medium-fidelity draft: the parts are plain shapes, not pixel art yet.
//
// Drawn in sprite pixels with the feet at (0, 0) and up negative, so render.js's transform
// (scale, facing, outline and tint filters) applies unchanged. Angles are radians: 0 = straight
// down, π/2 = forward (the way the fighter faces), π = straight up. Arm and leg angles are
// absolute for each segment.
//
// poseFor(state, { p, clock, vy }) → the pose; drawPaperDoll(g, state, opts) draws it.
//   p     progress through the state's move, 0..1 (attacks, knock-downs)
//   clock game-time seconds, for the looping poses (walk, run, idle breathing)
//   vy    vertical speed, to tell rising from falling in the air

export const PAPER_DOLL = { hip: 26, torso: 18, head: 9, upperArm: 11, foreArm: 10, thigh: 13, shin: 12, blade: 28, grip: 4 };

export const COLORS = {
  skin: '#c98e5b', steel: '#9aa3a8', bronze: '#9a7444', bronzeDark: '#6e4f2c',
  leather: '#5a3b22', legs: '#7a6248', legsBack: '#5a4632', blade: '#dfe5ea', bladeEdge: '#7f8a92', hilt: '#8b6a3a', eye: '#2b2118',
};

const TAU = Math.PI * 2;
const WALK_CYCLE = 0.7; // game seconds per stride (the walk sheet's 8 frames)
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// The resting guard: sword forward and down, arms loose.
const IDLE = { lean: 0.02, bob: 0, head: 0, rot: 0, fu: 0.15, fl: 0.5, bu: -0.12, bl: 0.25, ft: 0.05, fs: 0.02, bt: -0.05, bs: 0.02, sword: 1.2 };
const FIELDS = Object.keys(IDLE);

/** Interpolates keyed poses. keys: [[t, partialPose], ...] with the last at t = 1; missing fields come from IDLE. */
function track(p, keys) {
  const q = clamp01(p);
  let i = 0;
  while (i < keys.length - 2 && q > keys[i + 1][0]) i++;
  const [t0, a] = keys[i];
  const [t1, b] = keys[i + 1];
  const k = t1 > t0 ? ease(clamp01((q - t0) / (t1 - t0))) : 1;
  const out = {};
  for (const f of FIELDS) out[f] = lerp(a[f] ?? IDLE[f], b[f] ?? IDLE[f], k);
  return out;
}

const STAB = [
  [0, IDLE],
  [0.35, { lean: -0.1, fu: -0.7, fl: -0.9, sword: -1.2 }], // wind-up, sword drawn back
  [0.55, { lean: 0.25, fu: 1.45, fl: 1.5, sword: 1.5, ft: 0.35, bt: -0.4 }], // the thrust
  [1, { lean: 0.15, fu: 1.2, fl: 1.25, sword: 1.35, ft: 0.25, bt: -0.3 }],
];
const SLASH = [ // a flat sweep from behind to the front
  [0, IDLE],
  [0.3, { lean: -0.15, fu: -0.9, fl: -1.2, sword: -2.2 }],
  [0.6, { lean: 0.3, fu: 1.5, fl: 1.55, sword: 1.6, ft: 0.3, bt: -0.3 }],
  [1, { lean: 0.15, fu: 1.2, fl: 1.3, sword: 1.2 }],
];
const OVERHEAD = [ // raised over the head, chopped down in front
  [0, IDLE],
  [0.45, { lean: -0.15, fu: 2.9, fl: 3.0, sword: 3.1 }],
  [0.65, { lean: 0.35, fu: 1.5, fl: 1.55, sword: 0.2, ft: 0.3, bt: -0.3 }],
  [1, { lean: 0.2, fu: 1.2, fl: 1.3, sword: 0.4 }],
];
const JUMP_ATTACK = [
  [0, { lean: -0.1, fu: 2.4, fl: 2.6, sword: 2.8, ft: 0.9, fs: 0.1, bt: 0.3, bs: -0.6 }],
  [0.5, { lean: 0.3, fu: 0.5, fl: 0.9, sword: 0.2, ft: 0.9, fs: 0.1, bt: 0.3, bs: -0.6 }],
  [1, { lean: 0.25, fu: 0.4, fl: 0.8, sword: 0.4, ft: 0.5, fs: 0.3, bt: 0.1, bs: -0.4 }],
];
const DASH_ATTACK = [ // a lean-in sweep while stepping through
  [0, { lean: -0.1, fu: -0.7, fl: -0.9, sword: -1.0, ft: -0.2, fs: 0.2, bt: 0.6, bs: 0.3 }],
  [0.3, { lean: 0.3, fu: 0.4, fl: 0.4, sword: 0.6, ft: 0.9, fs: 0.3, bt: -0.7, bs: -0.2 }],
  [0.6, { lean: 0.35, fu: 1.5, fl: 1.5, sword: 1.6, ft: 0.9, fs: 0.3, bt: -0.7, bs: -0.2 }],
  [1, { lean: 0.2, fu: 1.0, fl: 1.1, sword: 1.2, ft: 0.5, fs: 0.2, bt: -0.4, bs: -0.1 }],
];
const SPIN_ARMS = [[0, IDLE], [0.15, { fu: 1.5, fl: 1.55, bu: -1.5, bl: -1.55 }], [1, { fu: 1.5, fl: 1.55, bu: -1.5, bl: -1.55 }]];
const HURT = [
  [0, { lean: -0.35, head: -0.4, fu: -0.9, fl: -1.5, bu: -0.4, bl: -0.9, sword: -0.6 }],
  [0.5, { lean: -0.2, head: -0.2, fu: -0.6, fl: -1.0, bu: -0.2, bl: -0.5, sword: -0.9 }],
  [1, { lean: -0.1, fu: -0.3, fl: -0.4, sword: 0.2 }],
];
const DOWN = [ // falls backwards onto the back (the whole figure turns about the feet)
  [0, { lean: -0.35, head: -0.4, fu: -0.9, fl: -1.5, sword: -0.6 }],
  [0.2, { rot: -1.57, lean: 0, head: 0, fu: -2.0, fl: -2.6, bu: -1.0, bl: -1.4, sword: -1.5 }],
  [1, { rot: -1.57, lean: 0, head: 0, fu: -1.8, fl: -2.3, bu: -1.2, bl: -1.7, ft: 0.1, bt: 0, sword: -1.4 }],
];
const GUARD = [[0, IDLE], [1, { lean: -0.05, fu: 2.0, fl: 2.2, sword: 2.2, bu: -0.5, bl: -0.7 }]];
const RAISE = [[0, IDLE], [0.3, { lean: -0.05, fu: 2.9, fl: 3.0, sword: 3.1 }], [1, { lean: -0.05, fu: 2.85, fl: 2.95, sword: 3.05 }]];
const PLUNGE = [
  [0, { fu: 2.8, fl: 3.0, sword: 3.1, ft: 0.6, fs: 0.1, bt: 0.1, bs: -0.4 }],
  [1, { lean: 0.3, fu: 2.5, fl: 2.7, sword: 0.05, ft: 0.6, fs: 0.1, bt: 0.1, bs: -0.4 }],
];
const JUMP_UP = { lean: 0.05, fu: 2.7, fl: 2.9, bu: 2.4, bl: 2.7, ft: 0.9, fs: 0.1, bt: 0.3, bs: -0.6, sword: 2.9 };
const JUMP_FALL = { lean: 0, fu: 1.2, fl: 1.5, bu: -0.9, bl: -1.2, ft: 0.3, fs: 0.5, bt: -0.4, bs: 0.2, sword: 0.9 };
const DASH_RUN = { lean: 0.28, bob: -1, fu: -0.6, fl: -0.8, bu: 0.6, bl: 0.7, ft: 0.9, fs: 0.3, bt: -0.7, bs: -0.2, sword: 1.1 };

/** Walk or run: legs and arms swing against each other; the body bobs twice a stride. */
function gait(clock, amp, lean, sword) {
  const ph = (clock / WALK_CYCLE) * TAU;
  const s = Math.sin(ph);
  const c = Math.cos(ph);
  const ft = 0.55 * amp * s;
  const bt = -ft;
  const fu = -0.5 * amp * s + 0.15;
  const bu = 0.5 * amp * s - 0.1;
  return {
    ...IDLE, lean, sword,
    bob: -1.2 * amp * (1 + Math.cos(2 * ph)) / 2,
    ft, fs: ft * 0.5 - 0.15 - 0.05 * c, bt, bs: bt * 0.5 - 0.15,
    fu, fl: fu + 0.35, bu, bl: bu + 0.35,
  };
}

/** The pose for a state, every field filled in (unknown states hold the guard). */
export function poseFor(state, opts = {}) {
  return { ...IDLE, ...rawPose(state, opts) };
}

function rawPose(state, { p = 0, clock = 0, vy = 0 } = {}) {
  switch (state) {
    case 'walking': return gait(clock, 1, 0.04, 1.2);
    case 'running': return gait(clock, 1.5, 0.2, 0.9);
    case 'dashing': case 'jump-dashing': return { ...DASH_RUN };
    case 'jumping': return { ...(vy < 0 ? JUMP_UP : JUMP_FALL) };
    case 'attacking': return track(p, STAB);
    case 'attacking-2': case 'sweeping': return track(p, SLASH);
    case 'attacking-3': case 'attacking-4': case 'branch-up': return track(p, OVERHEAD);
    case 'branch-down': case 'branch-early': return track(p, STAB);
    case 'branch-late': case 'dash-attacking': return track(p, DASH_ATTACK);
    case 'jump-attacking': return track(p, JUMP_ATTACK);
    case 'special': return { ...track(p, SPIN_ARMS), sword: p * TAU * 2 }; // two turns of the blade
    case 'hit-recovery': case 'downed': case 'impaled': case 'stuck': return track(p, HURT);
    case 'knocked-down': return track(p, DOWN);
    case 'blocking': return track(p, GUARD);
    case 'taunting': case 'summoning': return track(p, RAISE);
    case 'leaping': case 'plunging': return track(p, PLUNGE);
    default: return { ...IDLE, bob: Math.sin((clock / 1.1) * TAU) * 0.8 }; // idle breathes
  }
}

/** Draws the fighter's parts in order: back limbs, torso, head, front arm, sword. `color` is the plume. */
export function drawPaperDoll(g, state, { p = 0, clock = 0, vy = 0, color = '#ffffff' } = {}) {
  const P = poseFor(state, { p, clock, vy });
  const L = PAPER_DOLL;
  const along = (o, a, len) => [o[0] + len * Math.sin(a), o[1] + len * Math.cos(a)]; // limbs: 0 = down
  const upward = (o, a, len) => [o[0] + len * Math.sin(a), o[1] - len * Math.cos(a)]; // body: 0 = up
  const stroke = (pts, width, col) => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (const q of pts.slice(1)) g.lineTo(q[0], q[1]);
    g.lineWidth = width;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = col;
    g.stroke();
  };
  const dot = (c, r, col) => {
    g.beginPath();
    g.arc(c[0], c[1], r, 0, TAU);
    g.fillStyle = col;
    g.fill();
  };
  const leg = (hip, th, sh, col) => {
    const knee = along(hip, th, L.thigh);
    const foot = along(knee, sh, L.shin);
    stroke([hip, knee, foot], 5.5, col);
    dot([foot[0] + 1.5, foot[1]], 2.2, COLORS.leather); // sandal
  };
  const arm = (shoulder, up, fore, col) => {
    const elbow = along(shoulder, up, L.upperArm);
    const hand = along(elbow, fore, L.foreArm);
    stroke([shoulder, elbow], 4.4, col);
    stroke([elbow, hand], 4, col);
    dot(hand, 2.1, COLORS.skin);
    return hand;
  };

  g.save();
  if (P.rot) g.rotate(P.rot);
  const hip = [0, -L.hip + P.bob];
  const shoulder = upward(hip, P.lean, L.torso);
  const head = upward(shoulder, P.lean + P.head, L.head);

  // back limbs, behind the torso
  leg(hip, P.bt, P.bs, COLORS.legsBack);
  arm(shoulder, P.bu, P.bl, COLORS.bronzeDark);

  // body: a torso capsule, a leather belt, the pauldron
  stroke([hip, shoulder], 13, COLORS.bronze);
  stroke([hip, upward(hip, P.lean, 5)], 12.5, COLORS.leather);
  dot(shoulder, 4.3, COLORS.steel);

  // front leg
  leg(hip, P.ft, P.fs, COLORS.legs);

  // head: a face, a steel helmet over the top, an eye slit and a plume in the player's colour
  dot(head, 5.8, COLORS.skin);
  g.beginPath();
  g.arc(head[0], head[1] - 0.8, 6.6, Math.PI, TAU);
  g.closePath();
  g.fillStyle = COLORS.steel;
  g.fill();
  g.fillStyle = COLORS.eye;
  g.fillRect(head[0] + 2.2, head[1] - 0.5, 2.2, 1.2);
  stroke([[head[0] - 1, head[1] - 7.5], [head[0] - 6, head[1] - 12], [head[0] - 9, head[1] - 6]], 3.2, color);

  // front arm, then the sword in the hand
  const hand = arm(shoulder, P.fu, P.fl, COLORS.bronze);
  const d = [Math.sin(P.sword), Math.cos(P.sword)];
  const perp = [Math.cos(P.sword), -Math.sin(P.sword)];
  const grip = [hand[0] - L.grip * d[0], hand[1] - L.grip * d[1]];
  const tip = [hand[0] + L.blade * d[0], hand[1] + L.blade * d[1]];
  stroke([grip, hand], 2.4, COLORS.hilt);
  stroke([[hand[0] + 3.5 * perp[0], hand[1] + 3.5 * perp[1]], [hand[0] - 3.5 * perp[0], hand[1] - 3.5 * perp[1]]], 2.2, COLORS.hilt);
  stroke([hand, tip], 2.8, COLORS.blade);
  stroke([[hand[0] + 0.8 * perp[0], hand[1] + 0.8 * perp[1]], [tip[0] + 0.8 * perp[0], tip[1] + 0.8 * perp[1]]], 0.9, COLORS.bladeEdge);
  g.restore();
}
