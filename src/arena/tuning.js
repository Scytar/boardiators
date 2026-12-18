// Debug tuning: every gameplay number the host can change at run time (unlocked
// with the code ↑ ↑ ↓ ↓ ← → ← → attack taunt, see app.js).
//
// The host edits values in the debug panel; they travel in the room state as a
// flat { path: number } object holding only what differs from the defaults
// (`s.tuning`). When a match starts, the reducer copies them to `s.matchTuning`
// and every browser calls applyTuning(s.matchTuning) before simulating, so all
// peers run the same physics. An empty object = the normal game.

import { PHYS, MP, ARROW, SKILL_INVULN, MOVE_SCALE, moveRatio, FREEZE, CAMERA, RATIO, TIME_SCALE, setTimeScale, rebuildAttacks } from './sim.js';
import { BOT_REACT } from './bot.js';
import { STAT_DEFS } from './stats.js';
import { WEAPON_IDS, WEAPONS } from './weapons.js';

// [group, path, label, unit, min, max, step]
// Units: "game s" are scaled by the pace (real seconds = game s ÷ pace); "real s" are not.
// Base stats of every fighter (arena/stats.js): the debug editor builds these rows from STAT_DEFS.
const STAT_ROWS = STAT_DEFS.map(([key, label, unit, min, max, step]) => ['Stats (every fighter)', `STATS.${key}`, label, unit, min, max, step]);

// The damage ratio of every move of every weapon (the combo, its four branches, the jump and dash attacks, the skills): changing one scales
// all of that move's hits (a flurry keeps its shape), and its arrows.
const MOVE_NAMES = { attacking: 'Hit 1', 'attacking-2': 'Hit 2', 'attacking-3': 'Hit 3', 'attacking-4': 'Hit 4', 'branch-up': 'Up branch', 'branch-down': 'Down branch', 'branch-early': 'Early dash branch', 'branch-late': 'Late dash branch', 'jump-attacking': 'Jump attack', 'dash-attacking': 'Dash attack', special: 'Skill 1: spin / arrows (each hit)', volley: 'Skill 2: volley (each arrow)', axe1: 'Skill 1: up swing', axe1b: 'Skill 1: down swing', axe2: 'Skill 2: throw and pull (each way)', axe3b: 'Skill 3: dive', axe3c: 'Skill 3: shockwave', spear1: 'Skill 1: leap and swing', spear2: 'Skill 2: spins (each hit)', aimshot: 'Skill 3: ethereal shot', flame: 'Scepter skill 1: flame (each hit)', lightning: 'Scepter skill 2: lightning (each bolt)', meteor: 'Scepter skill 3: meteor (each)' };
const BASE_RATIO = new Map();
const RATIO_ROWS = WEAPON_IDS.flatMap((id) => {
  const w = WEAPONS[id];
  const states = [...w.combo, 'branch-up', 'branch-down', 'branch-early', 'branch-late', 'jump-attacking', 'dash-attacking', ...({ sword: ['special'], bow: ['special', 'volley', 'aimshot'], axe: ['axe1', 'axe1b', 'axe2', 'axe3b', 'axe3c'], spear: ['spear1', 'spear2', 'aimshot'], scepter: ['flame', 'lightning', 'meteor'] }[id] ?? [])];
  return states.map((st) => [`Attack ratios › ${w.name}`, `WRATIO.${id}.${st}`, `${MOVE_NAMES[st]}${st === w.combo.at(-1) ? ' (last hit of the combo)' : ''}`, '%', 0, 3000, 5]);
});

const ROWS = [
  ...STAT_ROWS,

  ['Pace', 'PACE.timeScale', 'Game speed (1 = original, 0.67 = current)', '×', 0.1, 3, 0.01],

  ['Movement', 'PHYS.walkSpeed', 'Walk speed', 'px/s', 0, 2000, 10],
  ['Movement', 'PHYS.groundAccel', 'Ground acceleration', 'px/s²', 100, 50000, 100],
  ['Movement', 'PHYS.airAccel', 'Air acceleration', 'px/s²', 0, 50000, 100],
  ['Movement', 'PHYS.gravity', 'Gravity', 'px/s²', 100, 20000, 50],
  ['Movement', 'PHYS.maxFall', 'Max fall speed', 'px/s', 100, 6000, 50],
  ['Movement', 'PHYS.jumpSpeed', 'Jump speed', 'px/s', 0, 5000, 10],
  ['Movement', 'PHYS.jumpCut', 'Short hop (speed kept on early release)', '×', 0, 1, 0.05],
  ['Movement', 'PHYS.coyoteTime', 'Coyote time', 'game s', 0, 1, 0.01],
  ['Movement', 'PHYS.jumpBuffer', 'Jump buffer', 'game s', 0, 1, 0.01],
  ['Movement', 'PHYS.dropTime', 'Drop-through time', 'game s', 0, 2, 0.01],
  ['Movement', 'PHYS.slipSpeed', 'Slide speed on steep slopes', 'px/s', 0, 2000, 10],

  ['Dash', 'PHYS.dashSpeed', 'Dash speed', 'px/s', 0, 5000, 10],
  ['Dash', 'PHYS.dashTime', 'Dash duration', 'game s', 0.01, 2, 0.01],
  ['Dash', 'PHYS.dashCooldown', 'Dash cooldown', 'game s', 0, 5, 0.05],

  ['Thrust (ground attack)', 'PHYS.attackTime', 'Whole swing', 'game s', 0.05, 3, 0.01],
  ['Thrust (ground attack)', 'PHYS.attackActive.0', 'Hits from', 'game s', 0, 3, 0.01],
  ['Thrust (ground attack)', 'PHYS.attackActive.1', 'Hits until', 'game s', 0, 3, 0.01],
  ['Thrust (ground attack)', 'PHYS.attackReach', 'Reach', 'px', 0, 400, 1],
  ['Combo', 'PHYS.attack2Time', 'Hit 2: whole swing', 'game s', 0.05, 3, 0.01],
  ['Combo', 'PHYS.attack2Active.0', 'Hit 2 hits from', 'game s', 0, 3, 0.01],
  ['Combo', 'PHYS.attack2Active.1', 'Hit 2 hits until', 'game s', 0, 3, 0.01],
  ['Combo', 'PHYS.attack3Time', 'Hit 3 (finisher): whole swing', 'game s', 0.05, 3, 0.01],
  ['Combo', 'PHYS.attack3Active.0', 'Finisher hits from (after the anticipation)', 'game s', 0, 3, 0.01],
  ['Combo', 'PHYS.attack3Active.1', 'Finisher hits until', 'game s', 0, 3, 0.01],
  ['Combo', 'PHYS.comboLunge', 'Finisher step (× normal)', '×', 0, 5, 0.05],
  ['Combo', 'PHYS.flinchRecovery', 'Stagger after a hit that does not down', 'game s', 0, 3, 0.01],
  ['Combo', 'PHYS.flinchPush', 'Flinch pushback', 'px/s', 0, 2000, 10],
  ['Thrust (ground attack)', 'PHYS.attackLunge', 'Forward step', 'px/s', 0, 2000, 10],
  ['Thrust (ground attack)', 'PHYS.attackBuffer', 'Attack buffer', 'game s', 0, 1, 0.01],

  ['Jump attack', 'PHYS.jumpAttackTime', 'Whole swing', 'game s', 0.05, 3, 0.01],
  ['Jump attack', 'PHYS.jumpAttackActive.0', 'Hits from', 'game s', 0, 3, 0.01],
  ['Jump attack', 'PHYS.jumpAttackActive.1', 'Hits until', 'game s', 0, 3, 0.01],

  ['Dash attack', 'PHYS.dashAttackTime', 'Whole swing + recovery', 'game s', 0.05, 5, 0.01],
  ['Dash attack', 'PHYS.dashAttackActive.0', 'Hits from', 'game s', 0, 5, 0.01],
  ['Dash attack', 'PHYS.dashAttackActive.1', 'Hits until', 'game s', 0, 5, 0.01],
  ['Dash attack', 'PHYS.dashAttackSpeed', 'Slide speed', 'px/s', 0, 5000, 10],

  ['Taunt', 'PHYS.tauntTime', 'Taunt duration', 'game s', 0.05, 10, 0.05],

  ['Getting hit', 'PHYS.knockback.0', 'Knockback sideways', 'px/s', 0, 5000, 10],
  ['Getting hit', 'PHYS.knockback.1', 'Knockback upwards', 'px/s', 0, 5000, 10],
  ['Getting hit', 'PHYS.blockFactor', 'Sword blocking an arrow: damage and stagger share', '×', 0, 1, 0.05],
  ['Getting hit', 'PHYS.downTime', 'Down: landing → up again (untargetable)', 'game s', 0, 10, 0.05],
  ['Getting hit', 'PHYS.getUpGrace', 'Grace after getting up (untargetable, pauses with a time freeze)', 'game s', 0, 10, 0.05],
  ['Getting hit', 'PHYS.chargeDownTime', 'Down by an MP-charge break (starts at once)', 'game s', 0, 10, 0.05],
  ['Getting hit', 'PHYS.hitGuard', 'Referee guard against a replayed hit (lag compensation)', 'game s', 0, 1, 0.01],

  ['Attack ratios › Other', 'RATIO.pin', 'Sweep strike plunge', '%', 0, 2000, 5],
  ['Attack ratios › Other', 'RATIO.chariot', 'Golden chariot', '%', 0, 2000, 5],

  ['Pits', 'RULES.fallDamage', 'Fall damage (hearts = 10 HP; ignores defense)', '♥', 0, 10, 1],
  ['Pits', 'PHYS.respawnTime', 'Respawn wait', 'real s', 0, 30, 0.5],
  ['Pits', 'PHYS.respawnInvulnerable', 'Invulnerable after respawning', 'real s', 0, 30, 0.5],

  ['Weapons', 'ARROW.gravity', 'Arrow gravity (the drop-off)', 'px/s²', 0, 3000, 25],
  ['MP', 'MP.start', 'Starting MP', 'MP', 0, 100, 1],
  ['MP', 'MP.regenTick', 'Regeneration tick', 'real s', 0.05, 10, 0.05],
  ['MP', 'MP.secondsPerSection', 'Charge time per section (bar)', 'real s', 0.05, 10, 0.05],
  ['MP', 'MP.showAfter', 'Hold before the charge effect shows', 'real s', 0, 2, 0.05],
  ['MP', 'MP.chargeDelay', 'Hold before charging starts', 'real s', 0, 3, 0.05],
  ['MP', 'MP.buffer', 'Channel buffer (a section counts from 1 − this)', '×', 0, 0.5, 0.01],

  ['Spin (special)', 'PHYS.specialTime', 'Duration', 'game s', 0.05, 5, 0.01],
  ['Spin (special)', 'PHYS.specialActive.0', 'Hits from', 'game s', 0, 5, 0.01],
  ['Spin (special)', 'PHYS.specialActive.1', 'Hits until', 'game s', 0, 5, 0.01],

  ['Sweep strike', 'PHYS.sweepTime', 'Leg sweep duration', 'game s', 0.05, 3, 0.01],
  ['Sweep strike', 'PHYS.sweepActive.0', 'Sweep knocks down from', 'game s', 0, 3, 0.01],
  ['Sweep strike', 'PHYS.sweepActive.1', 'Sweep knocks down until', 'game s', 0, 3, 0.01],
  ['Sweep strike', 'PHYS.leapSpeed.0', 'Leap forward speed', 'px/s', 0, 3000, 10],
  ['Sweep strike', 'PHYS.leapSpeed.1', 'Leap upward speed', 'px/s', 0, 5000, 10],
  ['Sweep strike', 'PHYS.plungeSpeed', 'Plunge speed', 'px/s', 100, 8000, 50],
  ['Sweep strike', 'PHYS.stuckTime', 'Pulling the sword out (vulnerable)', 'game s', 0, 5, 0.01],
  ['Sweep strike', 'PHYS.knockedDownTime', 'Knocked down for', 'game s', 0.05, 10, 0.05],
  ['Sweep strike', 'PHYS.pinnedAt', 'Pinned: lying resumes from', 'game s', 0, 10, 0.05],

  ['Golden chariot', 'PHYS.chariotSpeed', 'Speed', 'px/real s', 10, 5000, 10],
  ['Golden chariot', 'PHYS.chariotBehind', 'Appears this far behind the caster', 'px', -2000, 2000, 10],
  ['Golden chariot', 'PHYS.summonTime', 'Caster\'s summoning pose', 'game s', 0, 3, 0.01],

  ['Skill invulnerability (from the cast)', 'SKILL_INVULN.special', 'Sword MP1 spin / bow MP1 arrows: 1 section', 'game s', 0, 5, 0.01],
  ['Skill invulnerability (from the cast)', 'SKILL_INVULN.sweeping', 'Sword / spear / axe MP2 sweeping strike: 2 sections', 'game s', 0, 5, 0.01],
  ['Skill invulnerability (from the cast)', 'SKILL_INVULN.volley', 'Bow MP2 volley: 2 sections', 'game s', 0, 5, 0.01],
  ['Skill invulnerability (from the cast)', 'SKILL_INVULN.chariot', 'Sword MP3 golden chariot: 3 sections', 'game s', 0, 5, 0.01],
  ['Skill invulnerability (from the cast)', 'SKILL_INVULN.axe1', 'Axe MP1 throw: 1 section', 'game s', 0, 5, 0.01],
  ['Skill invulnerability (from the cast)', 'SKILL_INVULN.axe2', 'Axe MP2 shockwave: 1 section', 'game s', 0, 5, 0.01],
  ['Skill invulnerability (from the cast)', 'SKILL_INVULN.axe3', 'Axe MP3 dive: 1 section', 'game s', 0, 5, 0.01],
  ['Skill invulnerability (from the cast)', 'SKILL_INVULN.spear1', 'Spear MP1 overhead swing: 1 section', 'game s', 0, 5, 0.01],
  ['Skill invulnerability (from the cast)', 'SKILL_INVULN.spear2', 'Spear MP2 flurry: 1 section', 'game s', 0, 5, 0.01],
  ['Skill invulnerability (from the cast)', 'SKILL_INVULN.aimcast', 'Spear / bow MP3 ethereal shot: 3 sections', 'game s', 0, 5, 0.01],

  ...RATIO_ROWS,

  ['Bow aim', 'PHYS.aimRate', 'Aim speed (up / down)', '°/game s', 5, 500, 5],
  ['Bow aim', 'PHYS.aimDelayMax', 'Extra aim time after releasing (up to; scales with the hold, full at 1 s)', 'game s', 0, 3, 0.05],

  ['Time freeze', 'FREEZE.near', 'Close radius', 'px', 0, 2000, 10],
  ['Time freeze', 'FREEZE.nearTime', 'Close freeze', 'real s', 0, 10, 0.05],
  ['Time freeze', 'FREEZE.far', 'Far radius', 'px', 0, 3000, 10],
  ['Time freeze', 'FREEZE.farTime', 'Far freeze', 'real s', 0, 10, 0.05],

  ['Camera (big maps)', 'CAMERA.zoom', 'Zoom (1 = the classic 1280 px wide view)', '×', 0.3, 4, 0.05],
  ['Camera (big maps)', 'CAMERA.smoothing', 'Follow smoothing (higher = snappier)', '1/s', 0.5, 40, 0.5],
  ['Camera (big maps)', 'CAMERA.lookAhead', 'Look ahead (seconds of your speed)', 's', 0, 2, 0.05],

  ['Bots', 'BOT.normal', 'Normal bot: seconds between decisions', 'real s', 0.02, 3, 0.01],
  ['Bots', 'BOT.hard', 'Hard bot: seconds between decisions', 'real s', 0.02, 3, 0.01],
];

const RULES_DEFAULTS = { fallDamage: 2 }; // (game.js RULES.fallDamage; a test keeps them equal)

function get(path) {
  const [obj, key, i] = path.split('.');
  if (obj === 'PACE') return TIME_SCALE;
  if (obj === 'RULES') return RULES_DEFAULTS[key];
  if (obj === 'STATS') return STAT_DEFS.find((d) => d[0] === key)[6];
  if (obj === 'BOT') return BOT_REACT[key];
  if (obj === 'WRATIO') { const v = Math.round(moveRatio(key, i)); BASE_RATIO.set(path, v); return v; }
  if (path === 'MP.secondsPerSection') return MP.section / MP.chargePerSec;
  const o = { PHYS, MP, ARROW, SKILL_INVULN, FREEZE, CAMERA, RATIO }[obj];
  return i === undefined ? o[key] : o[key][Number(i)];
}

function set(path, v) {
  const [obj, key, i] = path.split('.');
  if (obj === 'PACE') return setTimeScale(v);
  if (obj === 'RULES' || obj === 'STATS') return; // read by the reducer from s.matchTuning
  if (obj === 'BOT') return void (BOT_REACT[key] = v);
  if (obj === 'WRATIO') return void (BASE_RATIO.get(path) > 0 && v !== BASE_RATIO.get(path) ? (MOVE_SCALE[`${key}.${i}`] = v / BASE_RATIO.get(path)) : delete MOVE_SCALE[`${key}.${i}`]);
  if (path === 'MP.secondsPerSection') return void (MP.chargePerSec = MP.section / v);
  const o = { PHYS, MP, ARROW, SKILL_INVULN, FREEZE, CAMERA, RATIO }[obj];
  if (i === undefined) o[key] = v;
  else o[key] = o[key].map((x, j) => (j === Number(i) ? v : x)); // a fresh array each time
}

/** Every tunable value: { group, path, label, unit, min, max, step, def }. */
export const TUNABLES = Object.freeze(
  ROWS.map(([group, path, label, unit, min, max, step]) => Object.freeze({ group, path, label, unit, min, max, step, def: get(path) })),
);
const BY_PATH = new Map(TUNABLES.map((t) => [t.path, t]));

/** Keeps only known paths with finite numbers (clamped), dropping values equal to the default. */
export function sanitizeTuning(values) {
  const out = {};
  if (!values || typeof values !== 'object') return out;
  for (const [path, raw] of Object.entries(values)) {
    const t = BY_PATH.get(path);
    const n = Number(raw);
    if (!t || raw === null || raw === '' || !Number.isFinite(n)) continue;
    let v = Math.min(t.max, Math.max(t.min, n));
    if (t.step >= 1) v = Math.round(v);
    if (Math.abs(v - t.def) > 1e-6 * Math.max(1, Math.abs(t.def))) out[path] = v; // (the editor shows 6 digits)
  }
  return out;
}

/** Sets every tunable to its default, then applies `values` on top (call before a match). */
export function applyTuning(values = {}) {
  const v = sanitizeTuning(values);
  for (const t of TUNABLES) set(t.path, t.path in v ? v[t.path] : t.def);
  rebuildAttacks();
  return v;
}

/** How many values differ from the normal game. */
export const tuningCount = (values) => Object.keys(sanitizeTuning(values)).length;

/** The base-stat overrides in a tuning object, as { attack: 120, ... } (the reducer builds each player's stats from them). */
export function statOverridesFor(values) {
  const out = {};
  for (const [path, v] of Object.entries(sanitizeTuning(values))) if (path.startsWith('STATS.')) out[path.slice(6)] = v;
  return out;
}

/** Fall damage for a match (the reducer can't import the sim's state, so it asks here). */
export const fallDamageFor = (values, fallback) => sanitizeTuning(values)['RULES.fallDamage'] ?? fallback;
