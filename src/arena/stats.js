// Character stats and the damage formula. Pure data and maths: no DOM, no sim.
//
// Every player has a `stats` object in the room state (set when a match starts,
// see game.js). Today everyone gets the same base stats; character progression
// will later add per-player bonuses on top (`buildStats(bonus)`), nothing else
// has to change: damage, regeneration and the HUD all read p.stats.
//
//   attack       damage dealt, in % of a move's base damage (100 = normal)
//   defense      damage reduction, see the formula below (0 = none, 100 = half,
//                300 = three quarters); a hit always does at least 1 HP
//   health       maximum health, in HP (the lobby's health setting × HP_PER_HEART)
//   healthRegen  HP regained per second while alive and hurt
//   mpRegen      MP (% of the bar) regained per second
//   critChance   % chance that a hit is a critical hit
//   critMult     a critical hit's damage multiplier, in % (150 = ×1.5)
//
// THE DAMAGE FORMULA:
//
//     damage = attack_ratio × attacker.attack × 1 / (100 + victim.defense)
//
// (× critMult/100 on a critical hit). attack_ratio is the move's own percentage
// of the damage (RATIO in sim.js): a swing is 100%, the plunge 200%, the chariot
// 300%. The result is in hearts, so × HP_PER_HEART gives HP: at the base stats a
// swing does 100% × 100 / 100 = 1 heart = 10 HP.
//
// Health is in HP points, 10 per heart (the hearts the lobby and the HUD show).

export const HP_PER_HEART = 10;
export const DEFENSE_K = 100; // the 100 in 1 / (100 + defense)

/** [key, label, unit, min, max, step, default] — the debug editor builds itself from this. */
export const STAT_DEFS = Object.freeze([
  ['attack', 'Attack (character_attack; 100 = normal damage)', '', 1, 1000, 1, 100],
  ['defense', 'Defense (100 = half the damage)', '', 0, 2000, 1, 0],
  ['healthRegen', 'Health regeneration', 'HP/s', 0, 100, 0.1, 0],
  ['mpRegen', 'MP regeneration', 'MP/s', 0, 100, 0.5, 2],
  ['critChance', 'Critical chance', '%', 0, 100, 1, 5],
  ['critMult', 'Critical damage', '%', 100, 1000, 5, 150],
]);

/** The range of a bot's health the host can set, in HP. */
export const BOT_HP = Object.freeze([10, 1000]);

/**
 * A fighter's stats. `hearts`: the lobby's health setting. `values`: replacements
 * for the base stats (debug tuning). `bonus`: what progression adds on top
 * (arena/progression.js), e.g. { attack: 15, health: 10 }.
 */
export function buildStats(hearts, values = {}, bonus = {}) {
  const s = {};
  for (const [key, , , min, max, , def] of STAT_DEFS) {
    const v = Number(values[key]);
    const base = Number.isFinite(v) ? v : def;
    s[key] = Math.min(max, Math.max(min, base + (Number(bonus[key]) || 0)));
  }
  s.health = Math.max(1, Math.round(hearts * HP_PER_HEART + (Number(bonus.health) || 0)));
  return s;
}

/**
 * The damage one hit does.
 * `ratio`: the move's attack_ratio in % (100 = a normal swing). `roll`: a random number in [0, 1).
 * Returns { dmg, crit }: whole HP, at least 1.
 */
export function computeDamage(ratio, attacker, victim, roll = Math.random()) {
  if (ratio <= 0) return { dmg: 0, crit: false };
  const crit = roll < (attacker?.critChance ?? 0) / 100;
  let d = (ratio / 100) * (attacker?.attack ?? 100) * (1 / (DEFENSE_K + Math.max(0, victim?.defense ?? 0))) * HP_PER_HEART;
  if (crit) d *= (attacker?.critMult ?? 150) / 100;
  return { dmg: Math.max(1, Math.round(d)), crit };
}

/** Hearts to show for some HP (a part of a heart still shows as a heart). */
export const heartsOf = (hp) => Math.ceil(Math.max(0, hp) / HP_PER_HEART - 1e-9) || 0; // (|| 0: no -0)
