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

export const DIFFICULTIES = Object.freeze({
  easy: { id: 'easy', name: 'Easy', react: 2.5, stats: 1, rewards: 0.5, requires: null },
  normal: { id: 'normal', name: 'Normal', react: 1, stats: 1, rewards: 1, requires: null },
  hard: { id: 'hard', name: 'Hard', react: 0.5, stats: 1.2, rewards: 1.2, requires: 'normal' },
  gladiator: { id: 'gladiator', name: 'Gladiator', react: 0.1, stats: 1.6, rewards: 1.8, requires: 'hard' },
});
export const DIFFICULTY_IDS = Object.freeze(Object.keys(DIFFICULTIES));

export const HP_SCALE = Object.freeze([1, 1, 1.2, 1.6, 2]); // by number of human + bot players (index 0 unused)
export const hpScale = (players) => HP_SCALE[Math.max(1, Math.min(4, players))];

export const GATHER_MS = 3000; // everyone at the sign for this long and the party moves on
export const REVIVE_MS = 5000; // a fallen gladiator gets back up this long after, while a teammate still stands

/** The enemies. attack/defense as in arena/stats.js, health in HP (before the difficulty and party scaling), mp: MP regeneration. */
export const ENEMY_KINDS = Object.freeze({
  sprite: { name: 'Forest Sprite', color: '#7fe3c1', health: 25, attack: 60, defense: 0, mpRegen: 0 },
  boar: { name: 'Moss Boar', color: '#b08a5a', health: 70, attack: 90, defense: 20, mpRegen: 0 },
  stalker: { name: 'Thorn Stalker', color: '#d9783c', health: 55, attack: 110, defense: 10, mpRegen: 1 },
  brute: { name: 'Bark Brute', color: '#5f8a3d', health: 160, attack: 150, defense: 40, mpRegen: 4 },
  warden: { name: 'Grove Warden', color: '#2f7d46', health: 700, attack: 160, defense: 60, mpRegen: 8, boss: true },
});

/** The boss summons help when its health first drops under these fractions. */
export const BOSS_SUMMONS = Object.freeze([
  { at: 0.66, kinds: ['sprite', 'sprite'] },
  { at: 0.33, kinds: ['sprite', 'sprite', 'boar'] },
]);

/**
 * id → { id, name, expedition (the expedition it follows), minLevel, requires (mission to clear first), available,
 *        stages: [{ map, waves: [[kind, ...], ...] }], boss: { map, waves }, rewards: { xp, gold, material, qty } }
 */
export const MISSIONS = Object.freeze({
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
    id: 'hollow_timberlands', name: 'Hollow Timberlands', icon: '🌲', expedition: 2, minLevel: 3, requires: 'whispering_grove', available: false,
    blurb: 'Coming soon.', stages: [], boss: null, rewards: { xp: 260, gold: 200, material: 'hardwood', qty: 9 },
  },
});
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
    attack: Math.round(k.attack * d.stats) - 100,
    defense: Math.round(k.defense * d.stats),
    health: Math.max(1, Math.round(k.health * d.stats * hpScale(players))),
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
