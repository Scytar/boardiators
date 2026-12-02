// Character progression: XP, levels, attribute points. Pure functions plus the
// load/save of the profile (the profile lives in this browser's localStorage).
//
// You earn XP from matches (damage dealt, kills, finishing, winning), levels
// give attribute points, and the character sheet spends them on stats (stats.js).
// The profile is *yours*: it travels to the room as a `loadout` action (the level
// and how the points are spent); the reducer re-checks it (caps, total ≤ the
// points your level gives) and turns it into stat bonuses (`bonusFromPoints`).

export const POINTS_PER_LEVEL = 3;
export const MAX_LEVEL = 30;
export const MAX_POINTS_PER_STAT = 25;

/** XP rewards. */
export const XP = { perDamage: 1, kill: 30, match: 20, win: 60 }; // perDamage: per HP of damage you deal

/** [stat, label, bonus per point, unit shown, decimals] — what one point buys. */
export const STAT_POINTS = Object.freeze([
  ['attack', 'Attack', 5, '', 0],
  ['defense', 'Defense', 5, '', 0],
  ['health', 'Health', 5, ' HP', 0],
  ['healthRegen', 'Health regeneration', 0.1, ' HP/s', 1],
  ['mpRegen', 'MP regeneration', 0.2, ' MP/s', 1],
  ['critChance', 'Critical chance', 1, '%', 0],
]);
const KEYS = STAT_POINTS.map((s) => s[0]);

/** The equipment slots: [id, label, icon, what goes there]. Items (later) name the slot they fit. */
export const EQUIPMENT_SLOTS = Object.freeze([
  ['head', 'Head', '⛑', 'helmets'],
  ['body', 'Body', '🦺', 'armor, tunics'],
  ['arms', 'Arms', '🧤', 'bracers, sleeves (wearables)'],
  ['hands', 'Hands', '⚔', 'weapons and shields'],
  ['legs', 'Legs', '👖', 'greaves, leggings'],
  ['feet', 'Feet', '🥾', 'boots, sandals'],
  ['accessory1', 'Accessory 1', '📿', 'rings, amulets, charms'],
  ['accessory2', 'Accessory 2', '💍', 'rings, amulets, charms'],
]);
const SLOT_IDS = EQUIPMENT_SLOTS.map((s) => s[0]);

/** XP needed to go from `level` to the next. */
export const xpToNext = (level) => 100 + 50 * (level - 1);

/** { level, into, need } for a total XP: `into` of the `need` XP of the current level (need 0 at the cap). */
export function levelOf(xp) {
  let level = 1;
  let left = Math.max(0, Math.floor(Number(xp) || 0));
  while (level < MAX_LEVEL && left >= xpToNext(level)) left -= xpToNext(level++);
  return { level, into: level >= MAX_LEVEL ? 0 : left, need: level >= MAX_LEVEL ? 0 : xpToNext(level) };
}

export const pointsForLevel = (level) => (Math.max(1, Math.min(MAX_LEVEL, level | 0)) - 1) * POINTS_PER_LEVEL;

/** Whole points per known stat, each within its cap, in total at most what `level` gives. */
export function sanitizePoints(points, level) {
  const out = {};
  let left = pointsForLevel(level);
  for (const k of KEYS) {
    const n = Math.floor(Number(points?.[k]));
    if (!Number.isFinite(n) || n <= 0 || left <= 0) continue;
    out[k] = Math.min(n, MAX_POINTS_PER_STAT, left);
    left -= out[k];
  }
  return out;
}

export const pointsSpent = (points) => KEYS.reduce((a, k) => a + (points?.[k] ?? 0), 0);

/** The stat bonuses of a points allocation: { attack: 15, critChance: 3, ... }. */
export function bonusFromPoints(points) {
  const out = {};
  for (const [k, , per] of STAT_POINTS) if (points?.[k] > 0) out[k] = Math.round(points[k] * per * 1000) / 1000;
  return out;
}

export const defaultProfile = () => ({ xp: 0, points: {}, equipment: {} });

/** Cleans anything read from storage into a valid profile. */
export function sanitizeProfile(raw) {
  const xp = Math.max(0, Math.floor(Number(raw?.xp) || 0));
  // equipment: slot id → item id (no items exist yet, so this stays empty; unknown slots are dropped)
  const equipment = {};
  for (const id of SLOT_IDS) if (typeof raw?.equipment?.[id] === 'string') equipment[id] = raw.equipment[id].slice(0, 40);
  return { xp, points: sanitizePoints(raw?.points, levelOf(xp).level), equipment };
}

/** Adds XP. Returns { profile, levelsGained }. */
export function addXp(profile, amount) {
  const before = levelOf(profile.xp).level;
  const xp = profile.xp + Math.max(0, Math.round(amount));
  const level = levelOf(xp).level;
  return { profile: { ...profile, xp }, levelsGained: level - before };
}

/** Spend (+1) or take back (−1) a point on a stat; returns the new profile, or the same one if it isn't possible. */
export function movePoint(profile, stat, delta) {
  if (!KEYS.includes(stat)) return profile;
  const { level } = levelOf(profile.xp);
  const have = profile.points[stat] ?? 0;
  const next = have + delta;
  if (next < 0 || next > MAX_POINTS_PER_STAT) return profile;
  if (delta > 0 && pointsSpent(profile.points) >= pointsForLevel(level)) return profile;
  return { ...profile, points: sanitizePoints({ ...profile.points, [stat]: next }, level) };
}

const KEY = 'bd-profile';
export function loadProfile(read) {
  try {
    return sanitizeProfile(JSON.parse(read(KEY)));
  } catch {
    return defaultProfile();
  }
}
export const saveProfile = (write, profile) => write(KEY, JSON.stringify(profile));
