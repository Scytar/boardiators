// Weapons: what changes when a fighter wields something other than the sword.
//
// Every fighter has a `weapon` (the equipped Weapon-slot item decides it; no item = the sword). A weapon gives its
// own version of the moves, keyed by the fighter's state (attacking … branch-up … see sim.js), overriding the
// sword's entry of ATTACKS field by field. Plain data: the server, the browsers and the tests read the same numbers.
//
// THE COMBO. Each weapon has a standard combo (`combo`: the chain of states a press of attack walks through) and four
// branches, taken by an input during any hit of it (also in the recovery after the last):
//   up      press up (the jump key)            → `branch-up`
//   down    press down                          → `branch-down`
//   dash    double-tap left/right, in the combo → `branch-early`; once the LAST hit has started → `branch-late`
// A branch is a move like any other (below) and can't be chained into anything but a settle / a run.
//
// A MOVE (all times are game seconds, like PHYS; boxes in px relative to the fighter, facing right):
//   time        how long the whole move lasts (the recovery is whatever is left after the last hit)
//   hits        [{ at:[from,to], fwd:[back,far], up, down, ratio, knockdowns, knockdownsInAir, kind, needs, fx }]: every
//               hit window (a multi-hit move has several; each hits each victim once). Fields not given are the move's.
//               `up`/`down`: box top/bottom in body heights above/below the feet. `needs:[i]`: only if window i connected.
//               `fx`: what the hit does besides damage { up: launch speed (air knockup), push: horizontal speed,
//               rec: stagger seconds, snap: put the victim this many px in front of the attacker, hold: impale }.
//   (a single-window move can give `active` + the box fields on the move itself, as ATTACKS does.)
//   lunge       px/s the fighter is moving forward at the start        slide    how fast it brakes (× the ground accel)
//   dashes      the move is a dash: lunge goes in the dash's direction; `backwards`: facing the other way (shoots behind)
//   pass        passes through enemies (they otherwise body-block)       endRun   after it, holding the direction runs on
//   hop         [forward px/s, up px/s]: the fighter jumps as the move starts
//   swing       [from, to] the impale's 180° swing (victims are carried round)
//   shoot       [{ at, angle, speed, ratio, knockdowns, knockdownsInAir, pierce, up, fx }]: arrows loosed `at` seconds in
//               (`at: 'peak'` = at the top of a hop; `angle`: degrees, 0 = ahead, + down; 'aim' = the bow's aimed angle)

export const WEAPON_IDS = Object.freeze(['sword', 'spear', 'axe', 'bow']);

// The sword's moves are the PHYS-driven ATTACKS (sim.js); this holds only what is new for the branches.
const SWORD = {
  'branch-up': { time: 0.46, hits: [{ at: [0.1, 0.22], fwd: [-12, 118], up: 1.35, down: 0.1, ratio: 110, knockdowns: false, knockdownsInAir: false, fx: { up: 900, rec: 0.85 } }], lunge: 80 },
  // a heavy overhead chop: huge damage, knocks down and back, and a long, vulnerable recovery
  'branch-down': { time: 0.85, hits: [{ at: [0.15, 0.27], fwd: [-14, 126], up: 1.4, down: 0.05, ratio: 280, knockdowns: true, knockdownsInAir: false, fx: { push: 1050 } }], lunge: 0 },
  // a thrust, and if it connects the victim is put in front of the blade and kicked off it, down
  'branch-early': {
    time: 0.72, dashes: true, lunge: 650, slide: 0.35,
    hits: [
      { at: [0.06, 0.2], fwd: [0, 150], up: 0.75, down: -0.15, ratio: 90, knockdowns: false, knockdownsInAir: false, fx: { snap: 88, rec: 0.6 } },
      { at: [0.34, 0.46], fwd: [-10, 140], up: 0.9, down: 0, ratio: 80, knockdowns: true, knockdownsInAir: false, needs: [0], fx: { push: 950 } },
    ],
  },
  // a slash while dashing straight through them: no knockdown, and you run on after it
  'branch-late': { time: 0.32, dashes: true, pass: true, endRun: true, lunge: 1050, slide: 0.5, hits: [{ at: [0.04, 0.26], fwd: [-30, 112], up: 0.9, down: 0, ratio: 100, knockdowns: false, knockdownsInAir: false, fx: { push: 160 } }] },
};

// The spear swings through the same slash sphere as the sword and the axe: the box is that sphere's reach.
const SPEAR_SWING = { fwd: [-8, 150], up: 0.95, down: 0.0 };
const SPEAR_STAB = { fwd: [-8, 150], up: 0.95, down: 0 };

export const WEAPONS = Object.freeze({
  sword: {
    name: 'Sword', icon: '⚔', blurb: 'Balanced: a 4-hit combo; up launches, down smashes, dashes thrust-and-kick or slash through.',
    skill2: 'sweeping', combo: ['attacking', 'attacking-2', 'attacking-3', 'attacking-4'], moves: SWORD,
    branchNames: { up: 'Rising slash', down: 'Heavy chop', early: 'Thrust + kick', late: 'Dash-through slash' },
  },

  // Poke, launch, a flurry; impales on a late dash.
  spear: {
    name: 'Spear', icon: '🔱', blurb: 'Long reach: three thrusts into a sweeping slash; up launches, down flurries, dashes lunge or impale.',
    skill2: 'sweeping', untargetable: ['sweeping', 'leaping', 'plunging'], combo: ['attacking', 'attacking-2', 'attacking-3'],
    branchNames: { up: 'Launcher + thrust', down: '8-thrust flurry', early: 'Lunge', late: 'Impale' },
    moves: {
      attacking: { time: 0.38, active: [0.1, 0.18], ...SPEAR_STAB, ratio: 90, lunge: 200, knockdowns: false, knockdownsInAir: false },
      'attacking-2': { time: 0.38, active: [0.1, 0.18], ...SPEAR_STAB, ratio: 90, lunge: 200, knockdowns: false, knockdownsInAir: false },
      // the finisher: a horizontal slash all the way round in front, knocks down and back
      'attacking-3': { time: 0.62, active: [0.2, 0.31], fwd: [-14, 170], up: 1.1, down: 0.05, ratio: 130, lunge: 330, knockdowns: true, knockdownsInAir: false, fx: { push: 850 } },
      'jump-attacking': { time: 0.4, active: [0.08, 0.24], fwd: [-4, 125], up: 0.7, down: 0.35, ratio: 100, knockdowns: false, knockdownsInAir: true },
      'dash-attacking': { time: 0.75, active: [0.08, 0.32], fwd: [0, 215], up: 0.8, down: -0.2, ratio: 130, lunge: 1100, knockdowns: true, knockdownsInAir: false },
      special: { time: 0.55, active: [0.12, 0.34], fwd: [0, 240], up: 0.72, down: -0.28, ratio: 160, knockdowns: true, knockdownsInAir: false },
      sweeping: { fwd: [0, 175] },
      // up: slash upward (air knockup), then a diagonal thrust after it that knocks down
      'branch-up': {
        time: 0.8, lunge: 60,
        hits: [
          { at: [0.1, 0.2], fwd: [-10, 130], up: 1.45, down: 0.1, ratio: 80, knockdowns: false, knockdownsInAir: false, fx: { up: 760, rec: 0.9 } },
          { at: [0.46, 0.56], fwd: [0, 165], up: 1.7, down: 0.3, ratio: 100, knockdowns: true, knockdownsInAir: true, needs: [0] },
        ],
      },
      // down: eight quick thrusts, the last one knocks back
      'branch-down': {
        time: 1.1, lunge: 0,
        hits: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
          at: [0.1 + i * 0.075, 0.1 + i * 0.075 + 0.05], ...SPEAR_STAB, ratio: i === 7 ? 50 : 32, knockdowns: false, knockdownsInAir: false,
          ...(i === 7 ? { fx: { push: 800, rec: 0.5 } } : { fx: { rec: 0.25 } }),
        })),
      },
      // a lunge forward: heavy knockback, and a long recovery
      'branch-early': { time: 0.85, dashes: true, lunge: 950, slide: 0.45, hits: [{ at: [0.06, 0.3], fwd: [-8, 175], up: 0.95, down: 0, ratio: 130, knockdowns: false, knockdownsInAir: false, fx: { push: 1050, rec: 0.55 } }] },
      // late: dash on, impale whoever it meets (they're held on the point), swing round 180° to the other side, throw them down and back
      'branch-late': {
        time: 1.0, dashes: true, lunge: 900, slide: 0.9, swing: [0.34, 0.7],
        hits: [
          { at: [0.05, 0.2], fwd: [0, 150], up: 0.95, down: 0, ratio: 70, knockdowns: false, knockdownsInAir: false, fx: { hold: true } },
          { at: [0.7, 0.78], fwd: [-170, 170], up: 1.1, down: 0.1, ratio: 150, knockdowns: true, knockdownsInAir: true, needs: [0], fx: { push: 900 } },
        ],
      },
    },
  },

  // Slow, heavy, short: tall overhead chops that hit hard; a ground slam.
  axe: {
    name: 'Axe', icon: '🪓', blurb: 'Slow and heavy: a 3-hit combo; up punches and jumps, down smashes, dashes spin.',
    skill2: 'sweeping', untargetable: ['sweeping', 'leaping', 'plunging'], combo: ['attacking', 'attacking-2', 'attacking-3'],
    branchNames: { up: 'Uppercut jump', down: 'Heavy chop', early: 'Forward spin', late: 'Whirlwind' },
    moves: {
      attacking: { time: 0.5, active: [0.2, 0.3], fwd: [-20, 105], up: 1.2, down: -0.05, ratio: 140, lunge: 90, knockdowns: false, knockdownsInAir: false },
      'attacking-2': { time: 0.5, active: [0.2, 0.3], fwd: [-20, 105], up: 1.2, down: -0.05, ratio: 140, lunge: 90, knockdowns: false, knockdownsInAir: false },
      'attacking-3': { time: 0.78, active: [0.3, 0.42], fwd: [-30, 125], up: 1.4, down: 0.05, ratio: 220, lunge: 160, knockdowns: true, knockdownsInAir: false },
      'jump-attacking': { time: 0.5, active: [0.14, 0.3], fwd: [-30, 105], up: 1.2, down: 0.3, ratio: 160, knockdowns: true, knockdownsInAir: false },
      'dash-attacking': { time: 0.9, active: [0.12, 0.34], fwd: [-20, 125], up: 1.6, down: 0.05, ratio: 180, lunge: 800, knockdowns: true, knockdownsInAir: false },
      special: { time: 0.7, active: [0.3, 0.42], fwd: [-115, 135], up: 0.35, down: 0.1, ratio: 180, knockdowns: true, knockdownsInAir: false },
      sweeping: { fwd: [0, 135] },
      plunging: { fwd: [-40, 80], down: 0.6, ratio: 300 },
      // up: a light uppercut that lifts you too, so a jump attack can follow; knocks the victim up
      'branch-up': { time: 0.55, hop: [60, 760], hits: [{ at: [0.06, 0.22], fwd: [-10, 85], up: 1.2, down: 0.15, ratio: 70, knockdowns: false, knockdownsInAir: false, fx: { up: 820, rec: 0.95 } }] },
      // down: a heavy chop that throws the enemy far back, down
      'branch-down': { time: 0.95, lunge: 0, hits: [{ at: [0.34, 0.46], fwd: [-20, 130], up: 1.45, down: 0.05, ratio: 250, knockdowns: true, knockdownsInAir: false, fx: { push: 1300 } }] },
      // early dash: the axe spun forward: four hits, the last knocks down; a long recovery
      'branch-early': {
        time: 1.1, dashes: true, lunge: 420, slide: 0.18,
        hits: [0, 1, 2, 3].map((i) => ({ at: [0.1 + i * 0.12, 0.1 + i * 0.12 + 0.07], fwd: [-30, 112], up: 1.1, down: 0.05, ratio: i === 3 ? 90 : 60, knockdowns: i === 3, knockdownsInAir: false, fx: i === 3 ? { push: 700 } : { rec: 0.3 } })),
      },
      // late dash: a horizontal spin all round, like the 1-section skill, four times over (the last hit knocks down)
      'branch-late': {
        time: 1.2, dashes: true, lunge: 520, slide: 0.3,
        hits: [0, 1, 2, 3].map((i) => ({ at: [0.06 + i * 0.22, 0.24 + i * 0.22], fwd: [-112, 112], up: 0.85, down: 0.05, ratio: i === 3 ? 90 : 60, knockdowns: i === 3, knockdownsInAir: false, fx: i === 3 ? { push: 800 } : { rec: 0.3 } })),
      },
    },
  },

  // Arrows. Attack: stop and AIM (up/down), shoot on release; the angle stays for the next three shots.
  bow: {
    name: 'Bow', icon: '🏹', blurb: 'Hold attack to aim (up/down), release to shoot, then three more shots; punch up, hop-shoot down, dash-and-shoot.',
    skill2: 'volley', starter: 'aiming', untargetable: [], combo: ['attacking', 'attacking-2', 'attacking-3', 'attacking-4'],
    branchNames: { up: 'Uppercut', down: 'Hop shot', early: 'Backstep shot', late: 'Running backstep shot' },
    moves: {
      attacking: { time: 0.36, active: [9, 9], shoot: [{ at: 0.04, angle: 'aim', speed: 1000, ratio: 70 }], lunge: 0, knockdowns: false, knockdownsInAir: false },
      'attacking-2': { time: 0.36, active: [9, 9], shoot: [{ at: 0.1, angle: 'aim', speed: 1000, ratio: 70 }], lunge: 0, knockdowns: false, knockdownsInAir: false },
      'attacking-3': { time: 0.36, active: [9, 9], shoot: [{ at: 0.1, angle: 'aim', speed: 1000, ratio: 70 }], lunge: 0, knockdowns: false, knockdownsInAir: false },
      'attacking-4': { time: 0.5, active: [9, 9], shoot: [{ at: 0.12, angle: 'aim', speed: 1100, ratio: 90, knockdowns: true }], lunge: 0, knockdowns: false, knockdownsInAir: false },
      'jump-attacking': { time: 0.4, active: [9, 9], shoot: [{ at: 0.1, angle: 40, speed: 1000, ratio: 80 }], knockdowns: false, knockdownsInAir: false },
      // the dash attack is the early dash's backstep shot (and, like it, can't be run on from)
      'dash-attacking': { time: 0.4, active: [9, 9], dashes: true, backwards: true, lunge: 700, slide: 0.45, shoot: [{ at: 0.04, angle: 0, speed: 1000, ratio: 70, knockdowns: true, fx: { push: 760, rec: 0.35 } }], knockdowns: false, knockdownsInAir: false },
      special: { time: 0.55, active: [9, 9], shoot: [-12, 0, 12].map((angle) => ({ at: 0.15, angle, speed: 1000, ratio: 100 })), knockdowns: false, knockdownsInAir: false },
      volley: { time: 0.85, active: [9, 9], shoot: [-4, 4, 12, 20, 28, 36, 44].map((angle, i) => ({ at: 0.18 + i * 0.07, angle: -angle, speed: 1000, ratio: 80, knockdownsInAir: true })), knockdowns: false, knockdownsInAir: true },
      // up: a short uppercut, small damage, quick recovery, knocks up
      'branch-up': { time: 0.3, lunge: 40, hits: [{ at: [0.06, 0.14], fwd: [-10, 62], up: 1.1, down: 0.1, ratio: 40, knockdowns: false, knockdownsInAir: false, fx: { up: 650, rec: 0.6 } }] },
      // down: a little hop forward and a downward arrow at the top; the victim is staggered long, and so are you
      'branch-down': { time: 0.95, hop: [230, 650], shoot: [{ at: 'peak', angle: 55, speed: 1000, ratio: 90, knockdownsInAir: false, fx: { rec: 0.95 } }], knockdowns: false, knockdownsInAir: false },
      // early dash: a short backstep (can't run on) that looses an arrow at the aim angle, with knockback
      'branch-early': { time: 0.4, dashes: true, backwards: true, lunge: 700, slide: 0.45, shoot: [{ at: 0.04, angle: 'aim', speed: 1000, ratio: 70, knockdowns: true, fx: { push: 760, rec: 0.35 } }], knockdowns: false, knockdownsInAir: false },
      // late dash: the same angle (the aim), but it ends sooner so you can run on faster
      'branch-late': { time: 0.26, dashes: true, backwards: true, endRun: true, lunge: 700, slide: 0.9, shoot: [{ at: 0.04, angle: 'aim', speed: 1000, ratio: 70, knockdowns: true, fx: { push: 760, rec: 0.35 } }], knockdowns: false, knockdownsInAir: false },
    },
  },
});

export const weaponOf = (id) => WEAPONS[id] ?? WEAPONS.sword;
export const weaponIndex = (id) => Math.max(0, WEAPON_IDS.indexOf(id));
