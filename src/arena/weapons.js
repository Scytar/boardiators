// Weapons: what changes when a fighter wields something other than the sword.
//
// Every fighter has a `weapon` (the equipped Weapon-slot item decides it; no item = the sword). A weapon gives its
// own version of the moves, keyed by the fighter's state (attacking … special … see sim.js), overriding the sword's
// entry of ATTACKS field by field. Plain data, so the server, the browsers and the tests all read the same numbers.
//
// A move (all times are game seconds, like PHYS; boxes are in px relative to the fighter, facing right):
//   time        how long the whole move lasts           active   [from, to] the hit window (melee)
//   fwd         [back, far] of the hit box              up/down  box top/bottom, in body heights above/below the feet
//   ratio       attack_ratio (% damage; default RATIO)  lunge    px/s the fighter steps forward on the ground (combo hits)
//   knockdowns / knockdownsInAir    as in ATTACKS (sim.js)
//   shoot       [{ at, angle, speed, ratio, knockdowns, knockdownsInAir, pierce, up }]: arrows loosed `at` seconds in
//               (angle in degrees, 0 = straight ahead, + = downwards; speed in real px/s; `up` = body heights above the feet)
//
// Move table: sword = the unchanged PHYS-driven ATTACKS. Two skills differ per weapon: the 1-section special and
// the 2-section skill (`skill2`: the state that runs); the 3-section golden chariot is the same for everyone.

export const WEAPON_IDS = Object.freeze(['sword', 'spear', 'axe', 'bow']);

const thrust = { up: 0.72, down: -0.28 }; // a lance at chest height: a thin band

export const WEAPONS = Object.freeze({
  sword: { name: 'Sword', icon: '⚔', blurb: 'Balanced. A three-hit combo, a spin, the sweep strike.', skill2: 'sweeping', moves: {} },

  // Reach and pokes: long thin hits at chest height, lunging forward; a lance charge out of a dash.
  spear: {
    name: 'Spear', icon: '🔱', blurb: 'Long reach, thin hits: poke from afar, finish with a long thrust.', skill2: 'sweeping', untargetable: ['sweeping', 'leaping', 'plunging'],
    moves: {
      attacking: { time: 0.38, active: [0.1, 0.18], fwd: [0, 150], ...thrust, ratio: 90, lunge: 200, knockdowns: false, knockdownsInAir: false },
      'attacking-2': { time: 0.38, active: [0.1, 0.18], fwd: [0, 150], ...thrust, ratio: 90, lunge: 200, knockdowns: false, knockdownsInAir: false },
      'attacking-3': { time: 0.62, active: [0.2, 0.31], fwd: [0, 195], ...thrust, ratio: 130, lunge: 430, knockdowns: true, knockdownsInAir: false },
      'jump-attacking': { time: 0.4, active: [0.08, 0.24], fwd: [-4, 115], up: 0.5, down: 0.35, ratio: 100, knockdowns: false, knockdownsInAir: true },
      'dash-attacking': { time: 0.75, active: [0.08, 0.32], fwd: [0, 215], up: 0.8, down: -0.2, ratio: 130, lunge: 1100, knockdowns: true, knockdownsInAir: false },
      // 1 section: a skewer, a long line in front only (no spin, no invulnerability)
      special: { time: 0.55, active: [0.12, 0.34], fwd: [0, 240], ...thrust, ratio: 160, knockdowns: true, knockdownsInAir: false },
      sweeping: { fwd: [0, 175] },
    },
  },

  // Slow, heavy, short: tall overhead chops that hit hard; a ground slam low around the axe.
  axe: {
    name: 'Axe', icon: '🪓', blurb: 'Slow and heavy: short, tall chops that hit hard; a ground slam.', skill2: 'sweeping', untargetable: ['sweeping', 'leaping', 'plunging'],
    moves: {
      attacking: { time: 0.5, active: [0.2, 0.3], fwd: [-20, 105], up: 1.2, down: -0.05, ratio: 140, lunge: 90, knockdowns: false, knockdownsInAir: false },
      'attacking-2': { time: 0.5, active: [0.2, 0.3], fwd: [-20, 105], up: 1.2, down: -0.05, ratio: 140, lunge: 90, knockdowns: false, knockdownsInAir: false },
      'attacking-3': { time: 0.78, active: [0.3, 0.42], fwd: [-30, 125], up: 1.4, down: 0.05, ratio: 220, lunge: 160, knockdowns: true, knockdownsInAir: false },
      'jump-attacking': { time: 0.5, active: [0.14, 0.3], fwd: [-30, 105], up: 1.2, down: 0.3, ratio: 160, knockdowns: true, knockdownsInAir: false },
      'dash-attacking': { time: 0.9, active: [0.12, 0.34], fwd: [-20, 125], up: 1.6, down: 0.05, ratio: 180, lunge: 800, knockdowns: true, knockdownsInAir: false },
      // 1 section: slams the ground: a low shockwave round the axe (jump it)
      special: { time: 0.7, active: [0.3, 0.42], fwd: [-115, 135], up: 0.35, down: 0.1, ratio: 180, knockdowns: true, knockdownsInAir: false },
      sweeping: { fwd: [0, 135] },
      plunging: { fwd: [-40, 80], down: 0.6, ratio: 300 },
    },
  },

  // Arrows: the first two hits loose an arrow (no knockdown), the third is a close-range bash that knocks down.
  bow: {
    name: 'Bow', icon: '🏹', blurb: 'Arrows from range; a bash up close. The 2-section skill is a volley.', skill2: 'volley',
    moves: {
      attacking: { time: 0.36, active: [9, 9], shoot: [{ at: 0.12, angle: 0, speed: 1000, ratio: 70 }], lunge: 0, knockdowns: false, knockdownsInAir: false },
      'attacking-2': { time: 0.36, active: [9, 9], shoot: [{ at: 0.12, angle: 0, speed: 1000, ratio: 70 }], lunge: 0, knockdowns: false, knockdownsInAir: false },
      'attacking-3': { time: 0.5, active: [0.14, 0.24], fwd: [-10, 72], up: 0.9, down: -0.1, ratio: 90, lunge: 100, knockdowns: true, knockdownsInAir: false },
      'jump-attacking': { time: 0.4, active: [9, 9], shoot: [{ at: 0.1, angle: 40, speed: 1000, ratio: 80, knockdownsInAir: true }], knockdowns: false, knockdownsInAir: true },
      'dash-attacking': { time: 0.7, active: [9, 9], shoot: [{ at: 0.2, angle: 0, speed: 1500, ratio: 140, knockdowns: true }], lunge: 500, knockdowns: true, knockdownsInAir: false },
      // 1 section: three arrows in a fan
      special: { time: 0.55, active: [9, 9], shoot: [-12, 0, 12].map((angle) => ({ at: 0.15, angle, speed: 1000, ratio: 100 })), knockdowns: false, knockdownsInAir: false },
      // 2 sections: a volley of seven, from low to high, fired in turn
      volley: { time: 0.85, active: [9, 9], shoot: [-4, 4, 12, 20, 28, 36, 44].map((angle, i) => ({ at: 0.18 + i * 0.07, angle: -angle, speed: 1000, ratio: 80, knockdownsInAir: true })), knockdowns: false, knockdownsInAir: true },
    },
    untargetable: [], // none of the bow's moves is a free pass
  },
});

export const weaponOf = (id) => WEAPONS[id] ?? WEAPONS.sword;
export const weaponIndex = (id) => Math.max(0, WEAPON_IDS.indexOf(id));
