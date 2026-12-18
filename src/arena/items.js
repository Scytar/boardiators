// Items: what exists (definitions, in code), and what a player owns (instances, in
// the database: just which definition, which rarity and which enchantments).
//
// Stats are NEVER stored on an item. They are worked out from the definition, so
// rebalancing a rarity or an enchantment here updates every item already out there:
//
//     stat = round(base[stat] × rarity.mult) + Σ enchantment.per × level
//
// Plain data and maths: used by the server (drops, equip checks, gear bonuses) and
// by the character sheet (names, colours, tooltips).

import { EQUIPMENT_SLOTS } from './progression.js';

/** The stats an item can add (same keys as arena/stats.js; health is in HP). */
export const ITEM_STATS = Object.freeze(['attack', 'defense', 'health', 'healthRegen', 'mpRegen', 'critChance']);

export const STAT_LABEL = Object.freeze({ attack: 'Attack', defense: 'Defense', health: 'Health', healthRegen: 'Health regen', mpRegen: 'MP regen', critChance: 'Crit chance' });
/** The six stats, same order everywhere: attack, defense, health, health regen, MP regen, crit. */
export const STAT_ICON = Object.freeze({ attack: '⚔️', defense: '🛡️', health: '❤️', healthRegen: '💞', mpRegen: '💧', critChance: '💥' });
/** Units on item cards, where only the icon names the stat (health is the bare number; the rest read /s or %). */
export const STAT_SHORT = Object.freeze({ healthRegen: '/s', mpRegen: '/s', critChance: '%' });
export const STAT_UNIT = Object.freeze({ health: ' HP', healthRegen: ' HP/s', mpRegen: ' MP/s', critChance: '%' });

/** id → { name, mult (× the base stats), enchants (how many enchantments it can carry), weight (drop chance), color } */
export const RARITIES = Object.freeze({
  common: { name: 'Common', mult: 1, enchants: 0, weight: 60, color: '#b8b8b8' },
  uncommon: { name: 'Uncommon', mult: 1.15, enchants: 1, weight: 25, color: '#5fd35f' },
  rare: { name: 'Rare', mult: 1.35, enchants: 1, weight: 10, color: '#4aa3ff' },
  epic: { name: 'Epic', mult: 1.6, enchants: 2, weight: 4, color: '#b86bff' },
  legendary: { name: 'Legendary', mult: 2, enchants: 3, weight: 1, color: '#ffae2e' },
});
export const RARITY_IDS = Object.keys(RARITIES);
/** How much more a rarity costs (and sells for) than the plain item. */
export const PRICE_MULT = Object.freeze({ common: 1, uncommon: 2, rare: 4, epic: 8, legendary: 16 });
export const MAX_UPGRADE = 5;
export const UPGRADE_BONUS = 0.1; // each upgrade level adds 10% of the item's own (rarity-scaled) base stats
export const MAX_ENCHANT_LEVEL = 3;
// Refinement (a page of its own, outside the rooms): sacrifice other items to raise an item's REFINE level.
export const MAX_REFINE = 10;
export const REFINE_BONUS = 0.06; // each refine level adds 6% of the item's base stats (on top of upgrades)
const FODDER_RARITY = { common: 1, uncommon: 2, rare: 4, epic: 8, legendary: 16 };

/** id → { name, stat, per (the stat per enchantment level, for a level-1 item: it grows with the item's required level like its base stats) } */
export const ENCHANTS = Object.freeze({
  sharpness: { name: 'Sharpness', stat: 'attack', per: 1.5 },
  warding: { name: 'Warding', stat: 'defense', per: 1.5 },
  fortitude: { name: 'Fortitude', stat: 'health', per: 2 },
  vigor: { name: 'Vigor', stat: 'healthRegen', per: 0.08 },
  focus: { name: 'Focus', stat: 'mpRegen', per: 0.1 },
  precision: { name: 'Precision', stat: 'critChance', per: 0.6 },
});
export const ENCHANT_IDS = Object.keys(ENCHANTS);

// ---------------------------------------------------------------- items ---
//
// Every item has a REQUIRED LEVEL, one of TIER_LEVELS (1, then every 5 levels up to 40). The
// higher the required level, the bigger its attributes: all numbers are the level-1 value ×
// levelScale(level) = 1 + (level − 1) / 3.8 (so ×1 at level 1, ×2.05 at 5 … ×11.26 at 40; a level-40 character in Common gear has ~10× the Power of a level-1 one).
//
// What an item gives depends on the slot it is made for:
//
//   Head     health regen, MP regen        Legs ("Pants")  defense, health
//   Body     defense, health regen         Feet ("Boots")  defense
//   Arms     attack, crit chance ("Hands") Hands ("Weapon") attack, crit chance
//   Accessory: ONE stat of any kind (a ring of might gives attack, a pendant of vitality health …)

export const TIER_LEVELS = Object.freeze([1, 5, 10, 15, 20, 25, 30, 35, 40]);
const TIER_NAMES = { 1: 'Rough', 5: 'Leather', 10: 'Bronze', 15: 'Iron', 20: 'Steel', 25: 'Silver', 30: 'Mithril', 35: 'Obsidian', 40: 'Dragonbone' };
export const levelScale = (level) => 1 + (Math.max(1, level) - 1) / 3.8;

/** Per slot: the noun, icon, the stats it gives (level-1 values) and the plain price at level 1 (gold). */
const KINDS = {
  head: { noun: 'Helm', icon: '⛑', base: { healthRegen: 0.1, mpRegen: 0.15 }, price: 40 },
  body: { noun: 'Cuirass', icon: '🦺', base: { defense: 4, healthRegen: 0.1 }, price: 50 },
  arms: { noun: 'Gauntlets', icon: '🧤', base: { attack: 3, critChance: 0.5 }, price: 45 },
  hands: { noun: 'Gladius', icon: '⚔', base: { attack: 6, critChance: 0.8 }, price: 60 },
  legs: { noun: 'Greaves', icon: '👖', base: { defense: 3, health: 4 }, price: 45 },
  feet: { noun: 'Boots', icon: '🥾', base: { defense: 3 }, price: 35 },
};
/**
 * Other weapons: Weapon-slot ('hands') items too, but wielding one changes the fighter's moves (arena/weapons.js).
 * Ids `<weapon>_<level>` (spear_10, axe_25, bow_40). The sword is the Gladius above (and what you fight with unarmed).
 */
const WEAPON_KINDS = {
  spear: { noun: 'Spear', icon: '🔱', base: { attack: 5.5, critChance: 1 }, price: 65 },
  axe: { noun: 'Battle Axe', icon: '🪓', base: { attack: 7, critChance: 0.5 }, price: 70 },
  bow: { noun: 'Longbow', icon: '🏹', base: { attack: 5, critChance: 1.4 }, price: 65 },
  scepter: { noun: 'Scepter', icon: '🔮', base: { attack: 5, critChance: 1.2 }, price: 70 },
};
/** Accessories: one def per stat. */
const ACCESSORIES = {
  attack: { noun: 'Ring of Might', icon: '💍', value: 4 },
  defense: { noun: 'Amulet of Bulwark', icon: '📿', value: 4 },
  health: { noun: 'Pendant of Vitality', icon: '📿', value: 5 },
  healthRegen: { noun: 'Charm of Renewal', icon: '📿', value: 0.12 },
  mpRegen: { noun: 'Talisman of Focus', icon: '💍', value: 0.2 },
  critChance: { noun: 'Ring of Precision', icon: '💍', value: 0.8 },
};

/**
 * id → { name, icon, slot, level (required), price (gold, plain Common), base }. `slot` is an equipment slot id
 * (progression.js: 'hands' is the Weapon, 'arms' the Hands), or 'accessory' for items that fit either accessory slot.
 * Ids: `<slot>_<level>` (e.g. hands_10) and `acc_<stat>_<level>`.
 */
export const ITEMS = (() => {
  const out = {};
  const scaled = (base, level) => Object.fromEntries(Object.entries(base).map(([k, v]) => [k, Math.round(v * levelScale(level) * 100) / 100]));
  for (const level of TIER_LEVELS) {
    const tier = TIER_NAMES[level];
    const price = (p) => Math.round(p * levelScale(level)); // a 40 gold item at level 1 costs 430 at level 40
    for (const [slot, k] of Object.entries(KINDS)) out[`${slot}_${level}`] = { name: `${tier} ${k.noun}`, icon: k.icon, slot, level, price: price(k.price), base: scaled(k.base, level) };
    for (const [weapon, k] of Object.entries(WEAPON_KINDS)) out[`${weapon}_${level}`] = { name: `${tier} ${k.noun}`, icon: k.icon, slot: 'hands', weapon, level, price: price(k.price), base: scaled(k.base, level) };
    for (const [stat, k] of Object.entries(ACCESSORIES)) out[`acc_${stat}_${level}`] = { name: `${tier} ${k.noun}`, icon: k.icon, slot: 'accessory', level, price: price(90), base: scaled({ [stat]: k.value }, level) };
  }
  return Object.freeze(out);
})();
export const ITEM_IDS = Object.keys(ITEMS);

const round = (v) => Math.round(v * 100) / 100;

/** Can `item` (an instance) sit in equipment slot `slotId`? */
export function fitsSlot(item, slotId) {
  const def = ITEMS[item?.def];
  if (!def) return false;
  return def.slot === 'accessory' ? slotId === 'accessory1' || slotId === 'accessory2' : def.slot === slotId;
}

/** Cleans an instance's enchantment list: known enchants, levels 1–3, no repeats, at most what its rarity allows. */
export function sanitizeEnchants(list, rarity) {
  const out = [];
  const max = RARITIES[rarity]?.enchants ?? 0;
  for (const e of Array.isArray(list) ? list : []) {
    const [id, lv] = Array.isArray(e) ? e : [];
    if (!ENCHANTS[id] || out.some((x) => x[0] === id) || out.length >= max) continue;
    const level = Math.min(MAX_ENCHANT_LEVEL, Math.max(1, Math.floor(Number(lv)) || 1));
    out.push([id, level]);
  }
  return out;
}

/** The stats of one item instance { def, rarity, enchants: [[id, level], ...], up } → { attack: 9.2, ... }. */
export function itemStats(item) {
  const def = ITEMS[item?.def];
  const rar = RARITIES[item?.rarity];
  if (!def || !rar) return {};
  const out = {};
  const up = 1 + UPGRADE_BONUS * Math.min(MAX_UPGRADE, Math.max(0, Math.floor(Number(item.up)) || 0)) + REFINE_BONUS * Math.min(MAX_REFINE, Math.max(0, Math.floor(Number(item.ref)) || 0));
  for (const [stat, v] of Object.entries(def.base)) out[stat] = round(v * rar.mult * up);
  for (const [id, lv] of sanitizeEnchants(item.enchants, item.rarity)) {
    const e = ENCHANTS[id];
    out[e.stat] = round((out[e.stat] ?? 0) + e.per * lv * levelScale(def.level)); // enchantments grow with the item's level too
  }
  return out;
}

/** Everything a set of equipped items adds, summed: the bonus the room gives the fighter. */
export function gearBonus(items) {
  const out = {};
  for (const it of items) for (const [k, v] of Object.entries(itemStats(it))) out[k] = round((out[k] ?? 0) + v);
  return out;
}

/** Which weapon a Weapon-slot item is (`sword` for the Gladius). */
export const weaponOfItem = (item) => (ITEMS[item?.def]?.slot === 'hands' ? ITEMS[item.def].weapon ?? 'sword' : null);

/** The level a player must have to wear this item. */
export const requiredLevel = (item) => ITEMS[item?.def]?.level ?? 1;

/** Gold to buy the plain Common item from the shop. */
export const buyPrice = (defId) => ITEMS[defId]?.price ?? 0;
/** Gold for the next upgrade level of `item` (0 when it is already at the maximum). */
export const upgradeCost = (item) => ((item?.up ?? 0) >= MAX_UPGRADE || !ITEMS[item?.def] ? 0 : Math.round(ITEMS[item.def].price * (PRICE_MULT[item.rarity] ?? 1) * 0.5 * ((item.up ?? 0) + 1)));
/** Gold you get for selling an item: half of what it is worth, upgrades included. */
export const sellValue = (item) => (ITEMS[item?.def] ? Math.max(1, Math.round(ITEMS[item.def].price * (PRICE_MULT[item.rarity] ?? 1) * (1 + 0.5 * (item.up ?? 0)) * 0.5)) : 0);

// ------------------------------------------------------------ materials ---
// Expeditions (arena/expeditions.js) bring back minerals; crafting, enchanting and upgrading spend them.
// The mineral an item needs depends on its required level: 1–9 hardwood, 10–19 bronze, 20–29 iron, 30–39 silver, 40 gold.

export const MATERIALS = Object.freeze({
  hardwood: { name: 'Hardwood', icon: '🪵' },
  bronze_ingot: { name: 'Bronze ingot', icon: '🟫' },
  iron_ingot: { name: 'Iron ingot', icon: '⬛' },
  silver_ingot: { name: 'Silver ingot', icon: '⬜' },
  gold_ingot: { name: 'Gold ingot', icon: '🟨' },
});
export const MATERIAL_IDS = Object.keys(MATERIALS);
/** The material of a level band. */
export const materialFor = (level) => (level >= 40 ? 'gold_ingot' : level >= 30 ? 'silver_ingot' : level >= 20 ? 'iron_ingot' : level >= 10 ? 'bronze_ingot' : 'hardwood');
const tierIndex = (level) => Math.max(0, TIER_LEVELS.indexOf(level));

/** Upgrading to the next level: gold (upgradeCost) + this many of the item's material. */
export const upgradeMaterials = (item) => ((item?.up ?? 0) >= MAX_UPGRADE || !ITEMS[item?.def] ? 0 : 2 * ((item.up ?? 0) + 1));
/**
 * Enchanting `item` with `id`: adds it at level I, or raises it by one (up to III). Common items cannot be enchanted;
 * others only up to what their rarity carries. Returns { level (the new one), materials, gold } or { error }.
 */
export function enchantCost(item, id) {
  const def = ITEMS[item?.def];
  if (!def || !ENCHANTS[id]) return { error: 'Unknown enchantment' };
  const list = sanitizeEnchants(item.enchants, item.rarity);
  const have = list.find((e) => e[0] === id)?.[1] ?? 0;
  if (!(RARITIES[item.rarity]?.enchants > 0)) return { error: 'Common items cannot be enchanted' };
  if (!have && list.length >= RARITIES[item.rarity].enchants) return { error: `${RARITIES[item.rarity].name} items carry at most ${RARITIES[item.rarity].enchants} enchantment${RARITIES[item.rarity].enchants > 1 ? 's' : ''}` };
  if (have >= MAX_ENCHANT_LEVEL) return { error: `${ENCHANTS[id].name} is already at level III` };
  const level = have + 1;
  return { level, materials: 3 * level, gold: Math.round(def.price * 0.3 * level * (PRICE_MULT[item.rarity] ?? 1)) };
}
/** Crafting a plain Common item: materials and gold (about half the shop price). */
export const craftCost = (defId) => (ITEMS[defId] ? { materials: 8 + 2 * tierIndex(ITEMS[defId].level), gold: Math.round(ITEMS[defId].price / 2) } : null);

const roman = ['', 'I', 'II', 'III'];
/** "Epic Gladius of Sharpness II and Focus I". */
export function itemName(item) {
  const def = ITEMS[item?.def];
  if (!def) return 'Unknown item';
  const ench = sanitizeEnchants(item.enchants, item.rarity).map(([id, lv]) => `${ENCHANTS[id].name} ${roman[lv]}`);
  return `${RARITIES[item.rarity]?.name ?? ''} ${def.name}${item.up > 0 ? ` +${item.up}` : ''}${ench.length ? ` of ${ench.join(' and ')}` : ''}`.trim();
}

/**
 * Rolls a new item: weighted rarity, a random kind of item from a tier close to the player's `level`
 * (one of the 3 highest tiers up to level + 4, so you find gear you can use soon), random enchantments.
 * Give `def` / `rarity` to fix those. `rand()` ∈ [0, 1).
 */
export function rollItem(rand = Math.random, { def, rarity, bonusLuck = 0, level = 1 } = {}) {
  let r = rarity;
  if (!RARITIES[r]) {
    // winners get a small push towards the better rarities
    const weights = RARITY_IDS.map((id, i) => RARITIES[id].weight * (1 + bonusLuck * i));
    let pick = rand() * weights.reduce((a, b) => a + b, 0);
    r = RARITY_IDS.find((id, i) => (pick -= weights[i]) < 0) ?? 'common';
  }
  let d = def;
  if (!ITEMS[d]) {
    const tiers = TIER_LEVELS.filter((l) => l <= Math.max(1, level) + 4).slice(-3);
    const tier = tiers[Math.floor(rand() * tiers.length)];
    const kinds = [...Object.keys(KINDS), 'acc']; // accessories are one kind of seven, whatever their stat
    const kind = kinds[Math.floor(rand() * kinds.length)];
    const stats = Object.keys(ACCESSORIES);
    d = kind === 'acc' ? `acc_${stats[Math.floor(rand() * stats.length)]}_${tier}` : `${kind}_${tier}`;
  }
  const pool = [...ENCHANT_IDS];
  const enchants = [];
  for (let n = RARITIES[r].enchants; n > 0 && pool.length; n--) {
    const id = pool.splice(Math.floor(rand() * pool.length), 1)[0];
    // better rarities roll higher enchantment levels
    const lv = 1 + Math.floor(rand() * Math.min(MAX_ENCHANT_LEVEL, 1 + RARITY_IDS.indexOf(r) / 2));
    enchants.push([id, Math.min(MAX_ENCHANT_LEVEL, lv)]);
  }
  return { def: d, rarity: r, enchants };
}

/** The painted icon (assets/ui/<name>.png) of an item definition, or of an equipment slot when empty. */
const ICON_OF_KIND = { head: 'helm', body: 'cuirass', arms: 'gauntlets', hands: 'gladius', legs: 'greaves', feet: 'boots', accessory1: 'amulet', accessory2: 'ring' };
export const slotIconName = (slot) => ICON_OF_KIND[slot] ?? null;
export function itemIconName(defId) {
  const d = ITEMS[defId];
  if (!d) return null;
  if (d.weapon) return null; // spear, axe, bow: no painted icon yet, the emoji shows
  return d.slot === 'accessory' ? (d.icon === '💍' ? 'ring' : 'amulet') : ICON_OF_KIND[d.slot] ?? null;
}

export const SLOT_IDS_FOR_ITEMS = EQUIPMENT_SLOTS.map((s) => s[0]);

// ------------------------------------------------------------ refinement ---

/** Which of the nine tiers an item is (1 for level 1 … 9 for level 40). */
const tierNo = (item) => Math.max(1, TIER_LEVELS.indexOf(requiredLevel(item)) + 1);

/** What sacrificing this item is worth in refine points: rarity × tier (what it was refined to is lost). */
export const fodderValue = (item) => (ITEMS[item?.def] && FODDER_RARITY[item.rarity] ? FODDER_RARITY[item.rarity] * tierNo(item) : 0);

/** Points needed for the NEXT refine level of this item (null at the maximum): dearer with every level, and with the item's tier. */
export function refineCost(item) {
  const ref = Math.max(0, Math.floor(Number(item?.ref)) || 0);
  if (!ITEMS[item?.def] || ref >= MAX_REFINE) return null;
  return (4 + 4 * ref) * tierNo(item);
}

// The bag's equipment filter: [id, label]. `weapons` is every weapon; the weapon kinds narrow it.
export const BAG_FILTERS = [['all', 'All'], ['weapons', 'Weapons'], ['sword', 'Swords'], ['axe', 'Axes'], ['spear', 'Spears'], ['bow', 'Bows'], ['scepter', 'Scepters'], ['head', 'Head'], ['body', 'Body'], ['arms', 'Hands'], ['legs', 'Pants'], ['feet', 'Boots'], ['accessory', 'Accessories']];
/** Does a bag item pass the equipment filter? */
export function matchesBagFilter(item, how) {
  if (how === 'all') return true;
  const def = ITEMS[item.def];
  if (!def) return false;
  if (how === 'weapons') return def.slot === 'hands';
  if (['sword', 'axe', 'spear', 'bow', 'scepter'].includes(how)) return def.slot === 'hands' && (def.weapon ?? 'sword') === how;
  return def.slot === how;
}

