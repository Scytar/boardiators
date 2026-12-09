// Character progression: levels, points, the loadout the room accepts, XP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  xpToNext, levelOf, pointsForLevel, sanitizePoints, bonusFromPoints, movePoint, addXp, sanitizeProfile,
  loadProfile, saveProfile, defaultProfile, growthBonus, MAX_LEVEL, MAX_POINTS_PER_STAT, POINTS_PER_LEVEL, pointsSpent,
} from '../src/arena/progression.js';
import { createGame, reduce, RULES } from '../src/game.js';

test('levels: 100 XP for level 2, then 50 more each time; capped', () => {
  assert.deepEqual([1, 2, 3].map(xpToNext), [100, 150, 200]);
  assert.deepEqual(levelOf(0), { level: 1, into: 0, need: 100 });
  assert.deepEqual(levelOf(99), { level: 1, into: 99, need: 100 });
  assert.deepEqual(levelOf(100), { level: 2, into: 0, need: 150 });
  assert.deepEqual(levelOf(260), { level: 3, into: 10, need: 200 });
  assert.equal(levelOf(1e9).level, MAX_LEVEL);
  assert.equal(levelOf(1e9).need, 0);
  assert.equal(pointsForLevel(1), 0);
  assert.equal(pointsForLevel(4), 3 * POINTS_PER_LEVEL);
});

test('points: whole numbers, capped per stat and in total, unknown stats dropped', () => {
  assert.deepEqual(sanitizePoints({ attack: 2, defense: 1.9, bogus: 5, critChance: -3, health: 'x' }, 3), { attack: 2, defense: 1 });
  assert.deepEqual(sanitizePoints({ attack: 99 }, MAX_LEVEL), { attack: MAX_POINTS_PER_STAT });
  assert.deepEqual(sanitizePoints({ attack: 5 }, 2), { attack: 3 }, 'level 2 gives 3 points');
  assert.deepEqual(sanitizePoints({ attack: 5 }, 1), {}, 'level 1 gives none');
  assert.deepEqual(sanitizePoints(null, 9), {});
});

test('bonuses: what one point buys', () => {
  assert.deepEqual(bonusFromPoints({ attack: 3, defense: 2, health: 4, healthRegen: 5, mpRegen: 5, critChance: 7 }), {
    attack: 15, defense: 10, health: 20, healthRegen: 0.5, mpRegen: 1, critChance: 7,
  });
  assert.deepEqual(bonusFromPoints({}), {});
});

test('spending: + needs a free point, − gives it back, caps hold', () => {
  let p = { xp: 100, points: {} }; // level 2: 3 points
  for (let i = 0; i < 5; i++) p = movePoint(p, 'attack', 1);
  assert.equal(p.points.attack, 3, 'only 3 points to spend');
  assert.equal(movePoint(p, 'defense', 1), p, 'none left');
  p = movePoint(p, 'attack', -1);
  p = movePoint(p, 'defense', 1);
  assert.deepEqual(p.points, { attack: 2, defense: 1 });
  assert.equal(movePoint(p, 'health', -1), p, 'nothing to take back');
  assert.equal(movePoint(p, 'bogus', 1), p);
  assert.equal(pointsSpent(p.points), 3);
});

test('XP adds up and reports level-ups; the profile survives bad storage', () => {
  const r = addXp({ xp: 90, points: {} }, 270);
  assert.equal(r.profile.xp, 360);
  assert.equal(r.levelsGained, 2); // 100 → L2, +150 → L3 (250), 360 is inside L3
  assert.deepEqual(sanitizeProfile({ xp: -5, points: { attack: 9 } }), { xp: 0, gold: 0, points: {}, equipment: {} });
  const store = {};
  saveProfile((k, v) => (store[k] = v), { xp: 130, points: { attack: 1 } });
  assert.deepEqual(loadProfile((k) => store[k]), { xp: 130, gold: 0, points: { attack: 1 }, equipment: {} });
  assert.deepEqual(loadProfile(() => 'not json'), defaultProfile());
  assert.deepEqual(loadProfile(() => null), defaultProfile());
});

test('loadout: the room re-checks it, turns it into bonuses and the match uses them', () => {
  let s = createGame('h');
  const run = (a, by = 'h') => reduce(s, a, by, 0);
  const ok = (a, by = 'h') => { const r = run(a, by); assert.ok(!r.error, r.error); s = r.state; };
  ok({ type: 'join', name: 'Hal' });
  ok({ type: 'join', name: 'Bea' }, 'b');
  // Bea claims level 4 and 'spends' 40 points: there are no points to spend, the level alone grows her
  ok({ type: 'loadout', level: 4, points: { attack: 20, health: 20, bogus: 3 } }, 'b');
  const bea = () => s.players.find((p) => p.id === 'b');
  assert.equal(bea().level, 4);
  assert.deepEqual(bea().bonus, growthBonus(4), 'only the automatic growth of her level counts');
  assert.ok(run({ type: 'loadout', level: 1, points: {} }, 'ghost').error);
  ok({ type: 'addBot' });
  assert.ok(run({ type: 'loadout', level: 5, points: {} }, 'bot-1').error, 'bots have no sheet');
  ok({ type: 'loadout', level: 3, points: { health: 4, critChance: 2 } });
  assert.equal(s.players[0].maxHp, Math.round(RULES.hpDefault * 10 + growthBonus(3).health), 'the lobby already shows the new health');
  ok({ type: 'ready', ready: true }, 'b');
  ok({ type: 'ready', ready: true });
  ok({ type: 'start' });
  assert.equal(bea().stats.attack, 100 + growthBonus(4).attack);
  assert.equal(s.players[0].stats.critChance, 5, 'crit chance only grows every 5th level');
  assert.ok(run({ type: 'loadout', level: 9, points: { attack: 9 } }, 'b').error, 'locked once the match starts');
});

test('equipment: head, body, arms, hands, legs, feet and two accessories; the profile keeps only known slots', async () => {
  const { EQUIPMENT_SLOTS } = await import('../src/arena/progression.js');
  assert.deepEqual(EQUIPMENT_SLOTS.map((s) => s[0]), ['head', 'body', 'arms', 'hands', 'legs', 'feet', 'accessory1', 'accessory2']);
  assert.deepEqual(defaultProfile().equipment, {});
  assert.deepEqual(sanitizeProfile({ xp: 0, equipment: { head: 'iron-helm', wings: 'x', feet: 5 } }).equipment, { head: 'iron-helm' });
});

test('botStats: host-only, lobby-only, bots only; final stats become bonuses and are clamped', () => {
  let s = createGame('h');
  const run = (a, by = 'h') => reduce(s, a, by, 0);
  const ok = (a, by = 'h') => { const r = run(a, by); assert.ok(!r.error, r.error); s = r.state; };
  ok({ type: 'join', name: 'Hal' });
  ok({ type: 'join', name: 'Bea' }, 'b');
  ok({ type: 'addBot' });
  const bot = () => s.players.find((p) => p.id === 'bot-1');
  const v = { attack: 150, defense: 50, health: 80, healthRegen: 1, mpRegen: 2, critChance: 20, critMult: 200 };
  assert.ok(run({ type: 'botStats', id: 'bot-1', values: v }, 'b').error, 'not the host');
  assert.ok(run({ type: 'botStats', id: 'b', values: v }).error, 'not a bot');
  ok({ type: 'botStats', id: 'bot-1', values: v });
  assert.deepEqual(bot().bonus, { attack: 50, defense: 50, health: 30, healthRegen: 1, critChance: 15, critMult: 50 }, 'mpRegen 2 is the default: no bonus');
  assert.equal(bot().maxHp, 80);
  ok({ type: 'botStats', id: 'bot-1', values: { attack: 99999, health: 1, defense: -5 } });
  assert.deepEqual(bot().bonus, { attack: 900, health: -40 }, 'clamped: attack ≤ 1000, health ≥ 10, defense ≥ 0');
  ok({ type: 'settings', patch: { maxHp: 8 } });
  assert.equal(bot().maxHp, 40, 'the bonus follows the lobby health (80 − 40)');
  ok({ type: 'botStats', id: 'bot-1', values: {} });
  assert.deepEqual(bot().bonus, {}, 'no values: back to the defaults');
  ok({ type: 'botStats', id: 'bot-1', values: v });
  ok({ type: 'ready', ready: true }, 'b');
  ok({ type: 'ready', ready: true });
  ok({ type: 'start' });
  assert.deepEqual([bot().stats.attack, bot().stats.critMult, bot().hp, bot().maxHp], [150, 200, 80, 80], 'values are final stats: 80 HP whatever the lobby setting');
  assert.ok(run({ type: 'botStats', id: 'bot-1', values: v }).error, 'locked during a game');
});

import { referencePower, barePower } from '../src/arena/power.js';
test('growth: a level 40 gladiator WITHOUT equipment has 10 times the Power of a level 1', () => {
  const ratio = barePower(40) / barePower(1);
  assert.ok(ratio > 9.95 && ratio < 10.05, `ratio ${ratio}`);
  assert.ok(referencePower(40) > barePower(40), 'gear comes on top');
});
test('growth: critical chance rises only on every 5th level and the total is the same as a smooth climb', () => {
  for (let l = 1; l <= 40; l++) assert.equal(growthBonus(l).critChance ?? 0, 3.125 * Math.floor(l / 5), `level ${l}`);
  assert.equal(growthBonus(4).critChance, undefined);
  assert.equal(growthBonus(40).critChance, 25);
  for (let l = 2; l <= 40; l++) assert.ok(growthBonus(l).attack > (growthBonus(l - 1).attack ?? 0), 'attack grows every level');
});

import { readFileSync } from 'node:fs';
import { RARITY_IDS } from '../src/arena/items.js';
test('rarity frames: every rarity has a border colour and a glow rule in the stylesheet, growing with the rarity', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const glow = (r) => Number(new RegExp(`\\[data-rarity='${r}'\\] \\{ --glow: (\\d+)px`).exec(css)?.[1]);
  const glows = RARITY_IDS.map(glow);
  assert.ok(glows.every(Number.isFinite), `a glow rule is missing: ${glows}`);
  assert.deepEqual([...glows].sort((a, b) => a - b), glows, 'the glow never shrinks as the rarity goes up');
  assert.ok(glows[0] === 0 && glows.at(-1) > glows[1], 'common has none, legendary the most');
});
