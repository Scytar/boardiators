// The campaign: PvE missions for a team of up to 4 gladiators. Pure data and rules (no DOM, no sim).
//
//   A MISSION is a row of stages that must all be cleared in one go (a wipe restarts the mission
//   from stage 1), then a boss stage of its own. Each stage is a map with waves of enemies. When the
//   last enemy is dead the wooden arrow sign lights up; once every living player stands at it for
//   3 seconds, the party moves on.
//
//   DIFFICULTY: how long an enemy waits before acting (`react`), how strong it is (`stats`) and how
//   much the rewards are worth (`rewards`). Easy and Normal are open as soon as the mission is;
//   Hard needs Normal cleared, and Gladiator needs Hard.
//
//   The party's size scales the enemies' health: ×1, ×1.2, ×1.6, ×2.

import { THEMES, THEME_ORDER } from './themes.js';
import { TIER_LEVELS, materialFor, levelScale } from './items.js';
import { referencePower } from './power.js';

export const DIFFICULTIES = Object.freeze({
  easy: { id: 'easy', name: 'Easy', react: 2.5, stats: 1, rewards: 0.5, requires: null },
  normal: { id: 'normal', name: 'Normal', react: 1, stats: 1, rewards: 1, requires: null },
  hard: { id: 'hard', name: 'Hard', react: 0.5, stats: 1.2, rewards: 1.2, requires: 'normal' },
  gladiator: { id: 'gladiator', name: 'Gladiator', react: 0.1, stats: 1.6, rewards: 1.8, requires: 'hard' },
});
export const DIFFICULTY_IDS = Object.freeze(Object.keys(DIFFICULTIES));

export const HP_SCALE = Object.freeze([1, 1, 1.2, 1.6, 2]); // by number of human + bot players (index 0 unused)
export const hpScale = (players) => HP_SCALE[Math.max(1, Math.min(4, players))];

/** HP, MP and status now carry over from stage to stage (no more healing at the sign), so the monsters hit and last harder to compensate. */
export const CARRYOVER_SCALE = Object.freeze({ health: 1.4, attack: 1.2 });

export const GATHER_MS = 3000; // everyone at the sign for this long and the party moves on
export const REVIVE_MS = 5000; // a fallen gladiator gets back up this long after, while a teammate still stands

/** The enemies. attack/defense as in arena/stats.js, health in HP (before the difficulty and party scaling), mp: MP regeneration. */
const BASE_KINDS = {
  sprite: { name: 'Forest Sprite', color: '#7fe3c1', health: 25, attack: 60, defense: 0, mpRegen: 0 },
  boar: { name: 'Moss Boar', color: '#b08a5a', health: 70, attack: 90, defense: 20, mpRegen: 0 },
  stalker: { name: 'Thorn Stalker', color: '#d9783c', health: 55, attack: 110, defense: 10, mpRegen: 1 },
  brute: { name: 'Bark Brute', color: '#5f8a3d', health: 160, attack: 150, defense: 40, mpRegen: 4 },
  warden: { name: 'Grove Warden', color: '#2f7d46', health: 700, attack: 160, defense: 60, mpRegen: 8, boss: true },
  // Hollow Timberlands (drawn with another creature's art, recoloured: see creatures.js LOOKS)
  gnawer: { name: 'Wood Gnawer', color: '#c8a46a', health: 40, attack: 80, defense: 0, mpRegen: 0 },
  rotboar: { name: 'Rot Boar', color: '#7a6a8a', health: 100, attack: 115, defense: 25, mpRegen: 0 },
  husk: { name: 'Hollow Husk', color: '#8fa0a8', health: 80, attack: 135, defense: 15, mpRegen: 2 },
  charred: { name: 'Charred Brute', color: '#c25a30', health: 220, attack: 175, defense: 45, mpRegen: 4 },
  colossus: {
    name: 'Hollow Colossus', color: '#8a5a3a', health: 1000, attack: 185, defense: 65, mpRegen: 8, boss: true,
    summons: [{ at: 0.66, kinds: ['gnawer', 'gnawer', 'gnawer'] }, { at: 0.33, kinds: ['husk', 'husk', 'rotboar'] }],
  },
};

// The seven themed missions (themes.js): enemies by role, their stats grown with the mission's level
// (health ∝ P^0.6, attack ∝ P^0.4, defense ∝ P^0.3, P = the reference Power of that level over level 1's).
const ROLE_STATS = { s: [35, 75, 0, 0], m: [90, 105, 20, 0], f: [70, 125, 12, 1.5], h: [200, 165, 45, 4], b: [900, 175, 62, 8] };
const themedLevel = (i) => TIER_LEVELS[i + 2];
const GEN_KINDS = {};
THEME_ORDER.forEach((theme, i) => {
  const P = Math.max(1, referencePower(themedLevel(i)) / 100);
  for (const [role, [name, , , color]] of Object.entries(THEMES[theme].enemies)) {
    const [h, a, d, m] = ROLE_STATS[role];
    GEN_KINDS[`${theme}_${role}`] = {
      name, color, health: Math.round(h * Math.pow(P, 0.6)), attack: Math.round(a * Math.pow(P, 0.4)),
      defense: Math.round(d * Math.pow(P, 0.3)), mpRegen: m, ...(role === 'b' ? {
        boss: true,
        summons: [{ at: 0.66, kinds: [`${theme}_s`, `${theme}_s`, `${theme}_s`] }, { at: 0.33, kinds: [`${theme}_f`, `${theme}_f`, `${theme}_m`] }],
      } : {}),
    };
  }
});
export const ENEMY_KINDS = Object.freeze({ ...BASE_KINDS, ...GEN_KINDS });

/** The boss summons help when its health first drops under these fractions. */
export const BOSS_SUMMONS = Object.freeze([
  { at: 0.66, kinds: ['sprite', 'sprite'] },
  { at: 0.33, kinds: ['sprite', 'sprite', 'boar'] },
]);

/** The help a boss calls (its own list, or the Warden's). */
export const summonsOf = (kind) => ENEMY_KINDS[kind]?.summons ?? BOSS_SUMMONS;

/**
 * id → { id, name, expedition (the expedition it follows), minLevel, requires (mission to clear first), available,
 *        stages: [{ map, waves: [[kind, ...], ...] }], boss: { map, waves }, rewards: { xp, gold, material, qty } }
 */
const BASE_MISSIONS = {
  whispering_grove: {
    id: 'whispering_grove', name: 'Whispering Grove', icon: '🌳', expedition: 1, minLevel: 1, requires: null, available: true,
    blurb: 'Something stirs between the old trees. Cut your way through the grove and face its Warden.',
    stages: [
      { map: 'grove_1', title: 'The Grove’s Edge', waves: [['sprite', 'sprite', 'sprite'], ['sprite', 'sprite', 'boar']] },
      { map: 'grove_2', title: 'Old Trunks', waves: [['boar', 'boar', 'sprite', 'sprite'], ['stalker', 'stalker', 'sprite', 'sprite']] },
      { map: 'grove_3', title: 'Mossy Hollow', waves: [['stalker', 'stalker', 'boar'], ['brute', 'sprite', 'sprite', 'sprite']] },
    ],
    boss: { map: 'grove_boss', title: 'Heart of the Grove', waves: [['warden']] },
    rewards: { xp: 150, gold: 120, material: 'hardwood', qty: 6 },
  },
  hollow_timberlands: {
    id: 'hollow_timberlands', name: 'Hollow Timberlands', icon: '🌲', expedition: 2, minLevel: 3, requires: 'whispering_grove', available: true,
    blurb: 'The woods beyond the grove have been cut hollow, and something is wearing the felled trees.',
    stages: [
      { map: 'timber_1', title: 'The Felled Road', waves: [['gnawer', 'gnawer', 'gnawer', 'rotboar'], ['husk', 'husk', 'gnawer', 'gnawer']] },
      { map: 'timber_2', title: 'The Sawmill Yard', waves: [['rotboar', 'rotboar', 'husk'], ['husk', 'husk', 'husk', 'gnawer', 'gnawer']] },
      { map: 'timber_3', title: 'The Charred Clearing', waves: [['husk', 'husk', 'charred'], ['charred', 'rotboar', 'gnawer', 'gnawer']] },
    ],
    boss: { map: 'timber_boss', title: 'The Hollow Heart', waves: [['colossus']] },
    rewards: { xp: 260, gold: 200, material: 'hardwood', qty: 9 },
  },
};

// Missions 3–9 follow the expeditions 3–9: the same names, levels and minerals. Each is three stages and a boss.
const GEN_MISSIONS = {};
THEME_ORDER.forEach((theme, i) => {
  const T = THEMES[theme];
  const level = themedLevel(i);
  const k = (r) => `${theme}_${r}`;
  const waves = [
    [[k('s'), k('s'), k('s'), k('m')], [k('f'), k('f'), k('s'), k('s')]],
    [[k('m'), k('m'), k('f')], [k('f'), k('f'), k('f'), k('s'), k('s')]],
    [[k('f'), k('f'), k('h')], [k('h'), k('m'), k('s'), k('s')]],
  ];
  GEN_MISSIONS[theme] = {
    id: theme, name: T.mission, icon: T.icon, expedition: i + 3, minLevel: Math.max(1, level - 4),
    requires: i === 0 ? 'hollow_timberlands' : THEME_ORDER[i - 1], available: true, blurb: T.blurb,
    stages: waves.map((w, n) => ({ map: `${theme}_${n + 1}`, title: T.stages[n], waves: w })),
    boss: { map: `${theme}_boss`, title: T.stages[3], waves: [[k('b')]] },
    rewards: { xp: Math.round(150 * Math.pow(levelScale(level), 0.9)), gold: Math.round(100 * levelScale(level)), material: materialFor(level), qty: 9 + 2 * (i + 1) },
  };
});
export const MISSIONS = Object.freeze({ ...BASE_MISSIONS, ...GEN_MISSIONS });
export const MISSION_IDS = Object.freeze(Object.keys(MISSIONS));
export const DEFAULT_MISSION = 'whispering_grove';

/** Stage i of a mission (the boss is the one after the last stage). */
export const stageOf = (mission, i) => (i >= mission.stages.length ? mission.boss : mission.stages[i]);
export const stageCount = (mission) => mission.stages.length + 1;
export const isBossStage = (mission, i) => i >= mission.stages.length;

// ------------------------------------------------------------ progress ---
// progress = { [missionId]: { [difficultyId]: true } }: what a player has cleared.

export const clearedAny = (progress, missionId) => Object.values(progress?.[missionId] ?? {}).some(Boolean);

/** Can this player start the mission at all? Returns an error message or null. */
export function missionLocked(mission, level, progress) {
  if (!mission || !mission.available) return 'That mission is not ready yet';
  if (level < mission.minLevel) return `${mission.name} needs level ${mission.minLevel}`;
  if (mission.requires && !clearedAny(progress, mission.requires)) return `Clear ${MISSIONS[mission.requires].name} first`;
  return null;
}
/** Can this player start the mission on this difficulty? Returns an error message or null. */
export function difficultyLocked(missionId, difficulty, progress) {
  const d = DIFFICULTIES[difficulty];
  if (!d) return 'Unknown difficulty';
  if (d.requires && !progress?.[missionId]?.[d.requires]) return `Clear ${MISSIONS[missionId]?.name ?? 'the mission'} on ${DIFFICULTIES[d.requires].name} first`;
  return null;
}
export const lockedReason = (missionId, difficulty, level, progress) => missionLocked(MISSIONS[missionId], level, progress) ?? difficultyLocked(missionId, difficulty, progress);

// -------------------------------------------------------------- enemies ---

/** The stat bonuses (over the base stats, see buildStats) of an enemy of this kind. */
export function enemyBonus(kind, difficulty, players) {
  const k = ENEMY_KINDS[kind];
  const d = DIFFICULTIES[difficulty] ?? DIFFICULTIES.normal;
  return {
    attack: Math.round(k.attack * d.stats * CARRYOVER_SCALE.attack) - 100,
    defense: Math.round(k.defense * d.stats),
    health: Math.max(1, Math.round(k.health * d.stats * hpScale(players) * CARRYOVER_SCALE.health)),
    mpRegen: k.mpRegen - 2,
  };
}

/** The reward of a victory, for one player: { xp, gold, qty, drops: guaranteed item drops, dropChance: extra chance }. */
export function missionReward(mission, difficulty, rand = Math.random) {
  const m = DIFFICULTIES[difficulty]?.rewards ?? 1;
  const drops = Math.floor(m);
  return {
    xp: Math.round(mission.rewards.xp * m),
    gold: Math.round(mission.rewards.gold * m),
    material: mission.rewards.material,
    qty: Math.max(1, Math.round(mission.rewards.qty * m * (0.9 + 0.2 * rand()))),
    drops,
    dropChance: Math.round((m - drops) * 100) / 100, // Easy (×0.5): half the time an item; Normal: always one; Hard: one, and 20% of a second
    rareChance: m,
  };
}
