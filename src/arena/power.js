// Power: one number for "how strong is this build", worked out from the attributes.
//
// Raw attributes don't add up: 40 crit chance is worth nothing with no attack, and
// 300 defense is wasted on 50 HP. So Power multiplies the attributes that work together:
//
//   Offense  = attack × critFactor × mpFactor
//     critFactor = 1 + crit% × (critMult − 1)   (average damage per hit; crit% is capped at 100)
//     mpFactor   = (mpRegen / 2) ^ 0.35         (MP regen = more special moves per second; diminishing)
//   Survival = (health + 45 × healthRegen) × (1 + defense / 100)
//     45 × regen: HP healed over a typical 45 s fight; defense multiplies all of it (damage × 1/(100+def)).
//
//   Power = 100 × √( Offense/Offense₀ × Survival/Survival₀ )
//
// Offense₀ and Survival₀ are the level-1 base stats, so a fresh gladiator has Power 100.
// The square root keeps it linear-ish: doubling both offense and survival doubles Power.
// Pure maths, no DOM: used by the server (expedition checks) and the sheet.

import { buildStats } from './stats.js';
import { growthBonus } from './progression.js';
import { ITEMS, TIER_LEVELS, gearBonus } from './items.js';

const HEARTS = 5; // the lobby's default health: Power is about the build, so it is always measured with the same

function parts(s) {
  const crit = Math.min(100, Math.max(0, s.critChance)) / 100;
  const critFactor = 1 + crit * (Math.max(100, s.critMult) / 100 - 1);
  const mpFactor = Math.pow(Math.max(0.1, s.mpRegen) / 2, 0.35);
  const offense = s.attack * critFactor * mpFactor;
  const survival = (s.health + 45 * s.healthRegen) * (1 + s.defense / 100);
  return { offense, survival, critFactor, mpFactor };
}
const BASE = parts(buildStats(HEARTS));

/** stats (from buildStats) → { power, offense, survival } with offense and survival relative to a fresh level-1 gladiator (1 = same). */
export function powerOf(stats) {
  const p = parts(stats);
  const off = p.offense / BASE.offense;
  const sur = p.survival / BASE.survival;
  return { power: Math.round(100 * Math.sqrt(off * sur)), offense: Math.round(off * 100) / 100, survival: Math.round(sur * 100) / 100, critFactor: Math.round(p.critFactor * 100) / 100, mpFactor: Math.round(p.mpFactor * 100) / 100 };
}

/** The Power of a character: its growth for the level (progression.js; `points` are no longer spent and are ignored) + the worn items it is high enough level for. */
export function characterPower(points, wornItems, level) {
  const bonus = growthBonus(level);
  for (const [k, v] of Object.entries(gearBonus(wornItems.filter((i) => (ITEMS[i.def]?.level ?? 1) <= level)))) bonus[k] = (bonus[k] ?? 0) + v;
  return powerOf(buildStats(HEARTS, {}, bonus));
}

/** The Power of a character of this level with no equipment at all (a level 40 is ~10 × a level 1). */
export const barePower = (level) => characterPower({}, [], level).power;

/** The Power of a "typical" character of this level (its growth + a full set of Common gear of the best tier it can wear). Recommended Power for content is based on this. */
export function referencePower(level) {
  const L = Math.max(1, level);
  const tier = [...TIER_LEVELS].filter((t) => t <= L).pop();
  const worn = ['head', 'body', 'arms', 'hands', 'legs', 'feet'].map((s) => ({ def: `${s}_${tier}`, rarity: 'common', up: 0, enchants: [] }));
  worn.push({ def: `acc_attack_${tier}`, rarity: 'common' }, { def: `acc_health_${tier}`, rarity: 'common' });
  return characterPower({}, worn, L).power;
}
