// Expeditions: send your character away for 8 or 24 hours and collect minerals when it is back.
// There are nine, one per equipment tier, each with a recommended level and Power.
//
//   reward = base quantity of the expedition × duration factor × success factor × a little luck
//   success factor f, from r = your Power / recommended Power:
//       r < 1 : r^1.5 (under-powered parties come back with much less)   r ≥ 1 : 1 + 0.5 × min(r − 1, 1) (up to +50%)
//   You cannot leave with less than half the recommended Power, or below the minimum level.
//
// The mineral depends on the expedition's level: 1–9 hardwood, 10–19 bronze, 20–29 iron, 30–39 silver, 40 gold.
// The server rolls the reward when the expedition STARTS and keeps it; it can be claimed once the time is up.

import { TIER_LEVELS, levelScale, materialFor } from './items.js';
import { referencePower } from './power.js';

export const DURATIONS = Object.freeze({ 8: { hours: 8, factor: 1 }, 24: { hours: 24, factor: 3.6 } });
export const MIN_POWER_RATIO = 0.5;
const NAMES = ['Whispering Grove', 'Hollow Timberlands', 'Bronze Quarry', 'Smugglers\' Caves', 'Ironfang Mines', 'Cinder Forge Ruins', 'Silverveil Peaks', 'Moonlit Catacombs', 'Dragon\'s Hoard'];
const ICONS = ['🌳', '🌲', '⛏', '🕳', '⚒', '🌋', '🏔', '🪦', '🐉'];

/** id (1–9) → { id, name, icon, level (recommended), minLevel, power (recommended), material, base (quantity for 8 h), gold (for 8 h) } */
export const EXPEDITIONS = Object.freeze(TIER_LEVELS.map((level, i) => Object.freeze({
  id: i + 1, name: NAMES[i], icon: ICONS[i], level,
  minLevel: Math.max(1, level - 4),
  power: Math.round(referencePower(level) / 5) * 5,
  material: materialFor(level),
  base: 5 + 2 * i,
  gold: Math.round(20 * levelScale(level)),
})));

export const expeditionById = (id) => EXPEDITIONS[Math.floor(Number(id)) - 1] ?? null;

/** The reward multiplier for a party of this Power. */
export function successFactor(power, recommended) {
  const r = Math.max(0, power) / recommended;
  return r < 1 ? Math.pow(r, 1.5) : 1 + 0.5 * Math.min(r - 1, 1);
}

/** Can you go? Returns an error message, or null. */
export function checkStart(exp, hours, level, power) {
  if (!exp) return 'Unknown expedition';
  if (!DURATIONS[hours]) return 'Expeditions last 8 or 24 hours';
  if (level < exp.minLevel) return `${exp.name} needs level ${exp.minLevel}`;
  if (power < Math.ceil(exp.power * MIN_POWER_RATIO)) return `${exp.name} needs at least ${Math.ceil(exp.power * MIN_POWER_RATIO)} Power`;
  return null;
}

/** What the expedition will bring: { material, qty, gold }. `rand()` ∈ [0, 1) adds ±10%. */
export function rollReward(exp, hours, power, rand = Math.random) {
  const k = DURATIONS[hours].factor * successFactor(power, exp.power) * (0.9 + 0.2 * rand());
  return { material: exp.material, qty: Math.max(1, Math.round(exp.base * k)), gold: Math.round(exp.gold * k) };
}
/** The reward without the luck, for the "about" shown before you go. */
export const estimateReward = (exp, hours, power) => rollReward(exp, hours, power, () => 0.5);
