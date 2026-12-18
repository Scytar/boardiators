// Paper-doll gladiator (feature flag FEATURE_PAPER_DOLL, see .env.example): a fighter drawn from
// separate parts (body, head, helmet, arms, legs, held weapon) and posed per state and weapon,
// instead of one sprite sheet frame. A draft, medium fidelity: the parts are plain shapes.
// Weapons: sword, spear, axe and bow (each has its own held part and its own attack poses).
//
// Drawn in sprite pixels with the feet at (0, 0) and up negative, so render.js's transform
// (scale, facing, outline and tint filters) applies unchanged. Angles are radians: 0 = straight
// down, π/2 = forward (the way the fighter faces), π = straight up. Arm and leg angles are
// absolute for each segment. `wpn` is the held weapon's direction (its shaft or blade).
//
// poseFor(state, { p, clock, vy, weapon }) → the pose; drawPaperDoll(g, state, opts) draws it.
//   p       progress through the state's move, 0..1 (attacks, knock-downs)
//   clock   game-time seconds, for the looping poses (walk, run, idle breathing)
//   vy      vertical speed, to tell rising from falling in the air
//   weapon  'sword' | 'spear' | 'axe' | 'bow'

export const WEAPON_KINDS = Object.freeze(['sword', 'spear', 'axe', 'bow', 'scepter']);
export const PAPER_DOLL = { hip: 26, torso: 18, head: 9, upperArm: 11, foreArm: 10, thigh: 13, shin: 12, grip: 6, sword: 28, spear: 40, axe: 24, bow: 13 };

export const COLORS = {
  skin: '#c98e5b', steel: '#9aa3a8', steelDark: '#6b747a', bronze: '#9a7444', bronzeLight: '#c49a5c', bronzeDark: '#6e4f2c',
  leather: '#5a3b22', legs: '#7a6248', legsBack: '#5a4632', blade: '#dfe5ea', bladeEdge: '#7f8a92', wood: '#8b6a3a', string: '#e8e0c8', arrow: '#c9a060', eye: '#2b2118',
};

const TAU = Math.PI * 2;
const WALK_CYCLE = 0.7; // game seconds per stride (the walk sheet's 8 frames)
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// The resting guard. The held weapon's idle angle depends on the weapon (WPN_IDLE).
const IDLE = { lean: 0.02, bob: 0, head: 0, rot: 0, draw: 0, fu: 0.15, fl: 0.5, bu: -0.12, bl: 0.25, ft: 0.05, fs: 0.02, bt: -0.05, bs: 0.02, wpn: 1.2 };
const WPN_IDLE = { sword: 1.2, spear: 2.4, axe: 2.0, bow: 0, scepter: 2.2 };
const FIELDS = Object.keys(IDLE);

/** Interpolates keyed poses. keys: [[t, partialPose], ...] with the last at t = 1; a missing field comes from `base`. */
function track(p, keys, base = IDLE) {
  const pick = (o) => (o === IDLE ? base : o);
  const q = clamp01(p);
  let i = 0;
  while (i < keys.length - 2 && q > keys[i + 1][0]) i++;
  const [t0, a0] = keys[i];
  const [t1, b0] = keys[i + 1];
  const a = pick(a0);
  const b = pick(b0);
  const k = t1 > t0 ? ease(clamp01((q - t0) / (t1 - t0))) : 1;
  const out = {};
  for (const f of FIELDS) out[f] = lerp(a[f] ?? base[f], b[f] ?? base[f], k);
  return out;
}

// --- sword and shared moves (the first pass) ---
const STAB = [
  [0, IDLE],
  [0.35, { lean: -0.1, fu: -0.7, fl: -0.9, wpn: -1.2 }], // wind-up, weapon drawn back
  [0.55, { lean: 0.25, fu: 1.45, fl: 1.5, wpn: 1.5, ft: 0.35, bt: -0.4 }], // the thrust
  [1, { lean: 0.15, fu: 1.2, fl: 1.25, wpn: 1.35, ft: 0.25, bt: -0.3 }],
];
const SLASH = [ // a flat sweep from behind to the front
  [0, IDLE],
  [0.3, { lean: -0.15, fu: -0.9, fl: -1.2, wpn: -2.2 }],
  [0.6, { lean: 0.3, fu: 1.5, fl: 1.55, wpn: 1.6, ft: 0.3, bt: -0.3 }],
  [1, { lean: 0.15, fu: 1.2, fl: 1.3, wpn: 1.2 }],
];
const OVERHEAD = [ // raised over the head, chopped down in front
  [0, IDLE],
  [0.45, { lean: -0.15, fu: 2.9, fl: 3.0, wpn: 3.1 }],
  [0.65, { lean: 0.35, fu: 1.5, fl: 1.55, wpn: 0.2, ft: 0.3, bt: -0.3 }],
  [1, { lean: 0.2, fu: 1.2, fl: 1.3, wpn: 0.4 }],
];
const JUMP_ATTACK = [
  [0, { lean: -0.1, fu: 2.4, fl: 2.6, wpn: 2.8, ft: 0.9, fs: 0.1, bt: 0.3, bs: -0.6 }],
  [0.5, { lean: 0.3, fu: 0.5, fl: 0.9, wpn: 0.2, ft: 0.9, fs: 0.1, bt: 0.3, bs: -0.6 }],
  [1, { lean: 0.25, fu: 0.4, fl: 0.8, wpn: 0.4, ft: 0.5, fs: 0.3, bt: 0.1, bs: -0.4 }],
];
const DASH_ATTACK = [ // a lean-in sweep while stepping through
  [0, { lean: -0.1, fu: -0.7, fl: -0.9, wpn: -1.0, ft: -0.2, fs: 0.2, bt: 0.6, bs: 0.3 }],
  [0.3, { lean: 0.3, fu: 0.4, fl: 0.4, wpn: 0.6, ft: 0.9, fs: 0.3, bt: -0.7, bs: -0.2 }],
  [0.6, { lean: 0.35, fu: 1.5, fl: 1.5, wpn: 1.6, ft: 0.9, fs: 0.3, bt: -0.7, bs: -0.2 }],
  [1, { lean: 0.2, fu: 1.0, fl: 1.1, wpn: 1.2, ft: 0.5, fs: 0.2, bt: -0.4, bs: -0.1 }],
];
const SPIN_ARMS = [[0, IDLE], [0.15, { fu: 1.5, fl: 1.55, bu: -1.5, bl: -1.55 }], [1, { fu: 1.5, fl: 1.55, bu: -1.5, bl: -1.55 }]];
const HURT = [
  [0, { lean: -0.35, head: -0.4, fu: -0.9, fl: -1.5, bu: -0.4, bl: -0.9, wpn: -0.6 }],
  [0.5, { lean: -0.2, head: -0.2, fu: -0.6, fl: -1.0, bu: -0.2, bl: -0.5, wpn: -0.9 }],
  [1, { lean: -0.1, fu: -0.3, fl: -0.4, wpn: 0.2 }],
];
const DOWN = [ // falls backwards onto the back (the whole figure turns about the feet)
  [0, { lean: -0.35, head: -0.4, fu: -0.9, fl: -1.5, wpn: -0.6 }],
  [0.2, { rot: -1.57, lean: 0, head: 0, fu: -2.0, fl: -2.6, bu: -1.0, bl: -1.4, wpn: -1.5 }],
  [1, { rot: -1.57, lean: 0, head: 0, fu: -1.8, fl: -2.3, bu: -1.2, bl: -1.7, ft: 0.1, bt: 0, wpn: -1.4 }],
];
const GUARD = [[0, IDLE], [1, { lean: -0.05, fu: 2.0, fl: 2.2, wpn: 2.2, bu: -0.5, bl: -0.7 }]];
const RAISE = [[0, IDLE], [0.3, { lean: -0.05, fu: 2.9, fl: 3.0, wpn: 3.1 }], [1, { lean: -0.05, fu: 2.85, fl: 2.95, wpn: 3.05 }]];
const PLUNGE = [
  [0, { fu: 2.8, fl: 3.0, wpn: 3.1, ft: 0.6, fs: 0.1, bt: 0.1, bs: -0.4 }],
  [1, { lean: 0.3, fu: 2.5, fl: 2.7, wpn: 0.05, ft: 0.6, fs: 0.1, bt: 0.1, bs: -0.4 }],
];
const JUMP_UP = { lean: 0.05, fu: 2.7, fl: 2.9, bu: 2.4, bl: 2.7, ft: 0.9, fs: 0.1, bt: 0.3, bs: -0.6 };
const JUMP_FALL = { lean: 0, fu: 1.2, fl: 1.5, bu: -0.9, bl: -1.2, ft: 0.3, fs: 0.5, bt: -0.4, bs: 0.2 };
const DASH_RUN = { lean: 0.28, bob: -1, fu: -0.6, fl: -0.8, bu: 0.6, bl: 0.7, ft: 0.9, fs: 0.3, bt: -0.7, bs: -0.2 };

// --- spear: the thrust is the stab; the spear is held upright at rest ---
const SPEAR_AIM = [[0, IDLE], [1, { lean: -0.12, fu: 2.2, fl: 2.4, wpn: 2.0, bu: -0.5, bl: 0.9 }]];

// --- bow: the front hand holds the bow upright; the back hand draws the string to the chin ---
const BOW_AIM = { lean: -0.05, fu: 1.2, fl: 1.3, wpn: 0, bu: -0.3, bl: 1.2, draw: 1 };
const BOW_RELEASE_END = { fu: 0.9, fl: 1.0, wpn: 0, bu: -0.2, bl: 0.6, draw: 0 };
const BOW_DRAW = [[0, IDLE], [0.45, BOW_AIM], [0.7, BOW_AIM], [1, BOW_RELEASE_END]];
const BOW_RELEASE = [[0, BOW_AIM], [0.3, BOW_RELEASE_END], [1, BOW_RELEASE_END]];
const hold = (o) => [[0, o], [1, o]];

/** The pose of a move for this weapon, or null when the state has no move of its own. */
function movePose(state, p, weapon, base) {
  const T = (keys) => track(p, keys, base);
  switch (weapon) {
    case 'sword':
      switch (state) {
        case 'attacking': return T(STAB);
        case 'attacking-2': case 'attacking-3': case 'sweeping': return T(SLASH);
        case 'attacking-4': case 'branch-up': return T(OVERHEAD);
        case 'branch-down': case 'branch-early': return T(STAB);
        case 'branch-late': case 'dash-attacking': return T(DASH_ATTACK);
        case 'jump-attacking': return T(JUMP_ATTACK);
        default: return null;
      }
    case 'spear':
      switch (state) {
        case 'attacking': case 'attacking-2': case 'branch-down': case 'branch-early': case 'spear2': case 'aimshot': return T(STAB);
        case 'attacking-3': case 'sweeping': return T(SLASH);
        case 'branch-up': case 'spear1': return T(OVERHEAD);
        case 'branch-late': case 'dash-attacking': return T(DASH_ATTACK);
        case 'jump-attacking': return T(JUMP_ATTACK);
        case 'aimcast': return T(SPEAR_AIM);
        default: return null;
      }
    case 'axe':
      switch (state) {
        case 'attacking': case 'attacking-2': return T(SLASH);
        case 'attacking-3': case 'branch-up': case 'branch-down': case 'axe1': case 'axe1b': case 'axe2': return T(OVERHEAD);
        case 'branch-early': case 'branch-late': case 'dash-attacking': return T(DASH_ATTACK);
        case 'jump-attacking': return T(JUMP_ATTACK);
        case 'axe3': case 'axe3b': case 'axe3c': return T(PLUNGE);
        default: return null;
      }
    case 'scepter': // a staff: thrusts, a blink slash, a punch into the ground, the dash and the ice spear's stab
      switch (state) {
        case 'attacking': case 'attacking-2': case 'branch-down': return T(STAB);
        case 'branch-up': return T(OVERHEAD);
        case 'flame': return T(STAB);
        case 'lightning': return T(SPEAR_AIM);
        case 'meteor': return T(OVERHEAD);
        case 'branch-early': case 'branch-late': case 'dash-attacking': return T(DASH_ATTACK);
        case 'jump-attacking': return T(JUMP_ATTACK);
        default: return null;
      }
    case 'bow':
      switch (state) {
        case 'attacking': case 'attacking-2': return T(BOW_DRAW);
        case 'aiming': case 'special': case 'volley': return T(hold(BOW_AIM));
        case 'aimshot': return T(BOW_RELEASE);
        case 'branch-up': return T(OVERHEAD);
        case 'branch-down': return T(STAB);
        case 'branch-early': case 'branch-late': case 'dash-attacking': return T(DASH_ATTACK);
        case 'jump-attacking': return T(JUMP_ATTACK);
        default: return null;
      }
    default: return null;
  }
}

/** Walk or run: legs and arms swing against each other; the body bobs twice a stride. */
function gait(clock, amp, lean, base) {
  const ph = (clock / WALK_CYCLE) * TAU;
  const s = Math.sin(ph);
  const c = Math.cos(ph);
  const ft = 0.55 * amp * s;
  const bt = -ft;
  const fu = -0.5 * amp * s + 0.15;
  const bu = 0.5 * amp * s - 0.1;
  return {
    ...base, lean,
    bob: -1.2 * amp * (1 + Math.cos(2 * ph)) / 2,
    ft, fs: ft * 0.5 - 0.15 - 0.05 * c, bt, bs: bt * 0.5 - 0.15,
    fu, fl: fu + 0.35, bu, bl: bu + 0.35,
  };
}

function rawPose(state, { p = 0, clock = 0, vy = 0, weapon = 'sword' }, base) {
  const move = movePose(state, p, weapon, base);
  if (move) return move;
  switch (state) {
    case 'walking': return gait(clock, 1, 0.04, base);
    case 'running': return gait(clock, 1.5, 0.2, base);
    case 'dashing': case 'jump-dashing': return { ...base, ...DASH_RUN };
    case 'jumping': return { ...base, ...(vy < 0 ? JUMP_UP : JUMP_FALL) };
    case 'special': return { ...track(p, SPIN_ARMS, base), wpn: p * TAU * 2 }; // the blade turns twice
    case 'volley': case 'aimcast': case 'aiming': return { ...base, bob: Math.sin((clock / 1.1) * TAU) * 0.6 };
    case 'hit-recovery': case 'downed': case 'impaled': case 'stuck': case 'fallen': return track(p, HURT, base);
    case 'knocked-down': return track(p, DOWN, base);
    case 'blocking': return track(p, GUARD, base);
    case 'taunting': case 'summoning': return track(p, RAISE, base);
    case 'leaping': case 'plunging': return track(p, PLUNGE, base);
    default: return { ...base, bob: Math.sin((clock / 1.1) * TAU) * 0.8 }; // idle breathes
  }
}

/** The pose for a state and weapon, every field filled in (unknown states hold the guard). */
export function poseFor(state, opts = {}) {
  const weapon = WEAPON_KINDS.includes(opts.weapon) ? opts.weapon : 'sword';
  const base = { ...IDLE, wpn: WPN_IDLE[weapon] };
  return { ...base, ...rawPose(state, { ...opts, weapon }, base) };
}

/** Draws the fighter's parts in order: back limbs, torso, head, front arm, then the held weapon. `color` is the plume. */
// `ink` + `grow`: the outline pass. The same figure drawn in one colour with every line `grow` px fatter on each side, so
// the normal pass on top leaves an outline. No canvas filters, so it costs path draws, not a filter pass per fighter.
export function drawPaperDoll(g, state, { p = 0, clock = 0, vy = 0, color = '#ffffff', weapon = 'sword', ink = null, grow = 0 } = {}) {
  const kind = WEAPON_KINDS.includes(weapon) ? weapon : 'sword';
  const P = poseFor(state, { p, clock, vy, weapon: kind });
  const L = PAPER_DOLL;
  const inked = ink != null;
  const gr = inked ? grow : 0;
  const ink_ = (c) => (inked ? ink : c); // the colour to draw with (the ink in the outline pass)
  const along = (o, a, len) => [o[0] + len * Math.sin(a), o[1] + len * Math.cos(a)]; // limbs: 0 = down
  const upward = (o, a, len) => [o[0] + len * Math.sin(a), o[1] - len * Math.cos(a)]; // body: 0 = up
  const at = (o, s, v) => [o[0] + s * v[0], o[1] + s * v[1]]; // o + s × a direction
  const stroke = (pts, width, col) => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (const q of pts.slice(1)) g.lineTo(q[0], q[1]);
    g.lineWidth = width + 2 * gr;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = ink_(col);
    g.stroke();
  };
  // a filled shape; in the outline pass it is also stroked fat in the ink, which is what makes the outline
  const paintFill = (col) => {
    if (inked) { g.lineWidth = 2 * gr; g.lineJoin = 'round'; g.strokeStyle = ink; g.stroke(); }
    g.fillStyle = ink_(col);
    g.fill();
  };
  const fillPoly = (pts, col) => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (const q of pts.slice(1)) g.lineTo(q[0], q[1]);
    g.closePath();
    paintFill(col);
  };
  const dot = (c, r, col) => {
    g.beginPath();
    g.arc(c[0], c[1], r + gr, 0, TAU);
    paintFill(col);
  };
  const leg = (hip, th, sh, col) => {
    const knee = along(hip, th, L.thigh);
    const foot = along(knee, sh, L.shin);
    stroke([hip, knee, foot], 5.5, col);
    dot([foot[0] + 1.5, foot[1]], 2.4, COLORS.leather); // sandal
  };
  const arm = (shoulder, up, fore, col, bracer) => {
    const elbow = along(shoulder, up, L.upperArm);
    const hand = along(elbow, fore, L.foreArm);
    stroke([shoulder, elbow], 4.4, col);
    stroke([elbow, hand], 4, col);
    if (bracer) stroke([at(elbow, 0.3, [hand[0] - elbow[0], hand[1] - elbow[1]]), at(elbow, 0.75, [hand[0] - elbow[0], hand[1] - elbow[1]])], 4.6, COLORS.leather);
    dot(hand, 2.1, COLORS.skin);
    return hand;
  };

  g.save();
  if (P.rot) g.rotate(P.rot);
  const hip = [0, -L.hip + P.bob];
  const shoulder = upward(hip, P.lean, L.torso);
  const head = upward(shoulder, P.lean + P.head, L.head);

  // back limbs, behind the torso (the back hand is the one that draws the bow string)
  leg(hip, P.bt, P.bs, COLORS.legsBack);
  const backHand = arm(shoulder, P.bu, P.bl, COLORS.bronzeDark, false);

  // torso: chest capsule with a highlight, a leather belt and pteruges (the hanging strips), the pauldron
  stroke([hip, shoulder], 13, COLORS.bronze);
  stroke([[shoulder[0] + 1.6, shoulder[1] + 2], [hip[0] + 1.6, hip[1] - 2]], 1.2, COLORS.bronzeLight);
  stroke([hip, upward(hip, P.lean, 5)], 12.5, COLORS.leather);
  for (const x of [-4, -1.3, 1.3, 4]) stroke([[hip[0] + x, hip[1] + 3], [hip[0] + x * 1.1, hip[1] + 8]], 1.8, COLORS.leather);
  dot(shoulder, 4.3, COLORS.steel);

  // front leg
  leg(hip, P.ft, P.fs, COLORS.legs);

  // head: a face, a steel helmet over the top with a cheek guard, an eye slit, a red plume in the player's colour
  dot(head, 5.8, COLORS.skin);
  g.beginPath();
  g.arc(head[0], head[1] - 0.8, 6.6 + gr, Math.PI, TAU);
  g.closePath();
  paintFill(COLORS.steel);
  if (!inked) { // the face details sit inside the outline anyway
    g.fillStyle = COLORS.steelDark;
    g.fillRect(head[0] + 1, head[1] + 1.5, 4.5, 3.5);
    g.fillStyle = COLORS.eye;
    g.fillRect(head[0] + 2.2, head[1] - 0.5, 2.2, 1.2);
  }
  stroke([[head[0] - 1, head[1] - 7.5], [head[0] - 6, head[1] - 12], [head[0] - 9, head[1] - 6]], 3.2, color);

  // front arm, with its pauldron, then the held weapon in the hand
  const hand = arm(shoulder, P.fu, P.fl, COLORS.bronze, true);
  const d = [Math.sin(P.wpn), Math.cos(P.wpn)]; // along the weapon
  const perp = [Math.cos(P.wpn), -Math.sin(P.wpn)]; // across it (for the bow: forward, the arrow's way)
  if (kind === 'sword') {
    const tip = at(hand, PAPER_DOLL.sword, d);
    stroke([at(hand, -L.grip, d), hand], 2.4, COLORS.wood);
    stroke([at(hand, 3.5, perp), at(hand, -3.5, perp)], 2.2, COLORS.wood);
    stroke([hand, tip], 2.8, COLORS.blade);
    stroke([at(hand, 0.8, perp), at(tip, 0.8, perp)], 0.9, COLORS.bladeEdge);
  } else if (kind === 'spear') {
    const tipAt = at(hand, L.spear, d);
    const barb = at(hand, L.spear - 5, d); // where the head starts
    stroke([at(hand, -L.grip, d), at(hand, L.spear - 4, d)], 1.8, COLORS.wood);
    fillPoly([at(barb, 3.2, perp), tipAt, at(barb, -3.2, perp)], COLORS.blade);
    stroke([at(hand, 2, perp), at(hand, -2, perp)], 2, COLORS.steelDark);
  } else if (kind === 'axe') {
    stroke([at(hand, -L.grip, d), at(hand, L.axe, d)], 2, COLORS.wood);
    const edge = at(at(hand, 20, d), 8, perp);
    fillPoly([at(hand, 14, d), at(hand, L.axe, d), edge, at(at(hand, 14, d), 6, perp)], COLORS.blade);
    stroke([at(hand, L.axe, d), edge], 1, COLORS.bladeEdge);
  } else if (kind === 'scepter') {
    // a staff with a glowing orb at its head, held up and out
    const orb = at(hand, L.spear - 2, d);
    stroke([at(hand, -L.grip, d), at(hand, L.spear - 10, d)], 2, COLORS.wood);
    g.beginPath(); g.arc(orb[0], orb[1], 3.6 + gr, 0, Math.PI * 2); paintFill('#bfe9ff'); // no blur: it costs a lot per frame
  } else { // bow: the bow is held upright; the string runs to the back hand, and an arrow is nocked when drawn
    const top = at(hand, L.bow, d);
    const bottom = at(hand, -L.bow, d);
    const bulge = at(hand, 5, perp);
    g.beginPath();
    g.moveTo(top[0], top[1]);
    g.quadraticCurveTo(bulge[0], bulge[1], bottom[0], bottom[1]);
    g.lineWidth = 2 + 2 * gr;
    g.lineCap = 'round';
    g.strokeStyle = ink_(COLORS.wood);
    g.stroke();
    stroke([top, backHand, bottom], 0.6, COLORS.string);
    if (P.draw > 0.5) {
      const head = at(backHand, 22, perp); // the arrowhead's base, and its point
      stroke([backHand, head], 1, COLORS.arrow);
      fillPoly([at(head, 2.2, d), at(backHand, 26, perp), at(head, -2.2, d)], COLORS.blade);
    }
  }
  g.restore();
}
