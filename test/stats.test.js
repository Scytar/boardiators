// Character stats: the damage formula, per-player stats, regeneration, tuning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStats, computeDamage, heartsOf, STAT_DEFS, HP_PER_HEART } from '../src/arena/stats.js';
import { createGame, reduce, RULES } from '../src/game.js';
import { TUNABLES, sanitizeTuning, statOverridesFor } from '../src/arena/tuning.js';
import { MP } from '../src/arena/sim.js';

test('base stats: the old game exactly, except the new 5% crit chance', () => {
  const s = buildStats(5);
  assert.deepEqual(s, { attack: 100, defense: 0, healthRegen: 0, mpRegen: MP.regenPerSec, critChance: 5, critMult: 150, health: 50 });
  assert.equal(buildStats(3).health, 30);
  assert.equal(buildStats(5, { attack: 99999 }).attack, 1000, 'clamped');
  assert.equal(buildStats(5, {}, { health: 25 }).health, 75, "progression adds HP");
  assert.equal(buildStats(5, { attack: 120 }, { attack: 15 }).attack, 135, "bonus stacks on the (tuned) base");
});

test('damage: attack_ratio is a % of the damage; each move has its own', async () => {
  const { RATIO } = await import('../src/arena/sim.js');
  const base = buildStats(5);
  const d = (ratio) => computeDamage(ratio, base, base, 0.99).dmg;
  assert.deepEqual([RATIO.attacking, RATIO.pin, RATIO.chariot].map(d), [10, 20, 30]);
  assert.equal(d(50), 5);
  assert.equal(d(250), 25);
});

test('damage: attack scales, defense absorbs d/(d+100), crit multiplies, never below 1', () => {
  const base = buildStats(5);
  const hit = (a = {}, v = {}, roll = 0.99) => computeDamage(100, { ...base, ...a }, { ...base, ...v }, roll);
  assert.deepEqual(hit(), { dmg: 10, crit: false });
  assert.equal(hit({ attack: 150 }).dmg, 15);
  assert.equal(hit({}, { defense: 100 }).dmg, 5, 'defense 100 = half');
  assert.equal(hit({}, { defense: 300 }).dmg, 3, 'defense 300 = three quarters (rounded)');
  assert.equal(hit({}, { defense: 2000 }).dmg, 1, 'always at least 1');
  assert.deepEqual(hit({}, {}, 0.04), { dmg: 15, crit: true }, 'crit at roll < 5%');
  assert.equal(hit({}, {}, 0.05).crit, false);
  assert.equal(hit({ critChance: 0 }, {}, 0).crit, false, '0% never crits');
  assert.equal(hit({ critChance: 100 }, {}, 0.999).crit, true, '100% always');
  assert.equal(hit({ attack: 200, critMult: 200 }, { defense: 100 }, 0).dmg, 20, '10 × 2 × 2 × 0.5');
  assert.deepEqual(computeDamage(0, base, base, 0), { dmg: 0, crit: false }, 'a sweep');
});

test('heartsOf: a part of a heart still shows as a heart', () => {
  assert.deepEqual([0, 1, 10, 11, 50].map(heartsOf), [0, 1, 1, 2, 5]);
  assert.equal(HP_PER_HEART, 10);
});

test('debug tuning: every stat is a tunable; overrides reach the players when the match starts', () => {
  for (const [key, , , , , , def] of STAT_DEFS) assert.equal(TUNABLES.find((t) => t.path === `STATS.${key}`).def, def);
  assert.deepEqual(statOverridesFor({ 'STATS.defense': 50, 'STATS.attack': 100, 'PHYS.gravity': 9 }), { defense: 50 }, 'defaults and other paths are dropped');
  let s = createGame('h');
  const ok = (a, by = 'h') => { const r = reduce(s, a, by, 0); assert.ok(!r.error, r.error); s = r.state; };
  ok({ type: 'join', name: 'Hal' });
  ok({ type: 'join', name: 'Bea' }, 'b');
  ok({ type: 'tuning', values: { 'STATS.defense': 100, 'STATS.healthRegen': 2 } });
  ok({ type: 'ready', ready: true }, 'b');
  ok({ type: 'ready', ready: true });
  ok({ type: 'start' });
  for (const p of s.players) assert.deepEqual([p.stats.defense, p.stats.healthRegen, p.stats.health], [100, 2, RULES.hpDefault * 10]);
  assert.deepEqual(sanitizeTuning({ 'STATS.critChance': 500 }), { 'STATS.critChance': 100 });
});

test('regen: host-only, once a second, fractions add up, never above max, not for the dead', () => {
  let s = createGame('h');
  const ok = (a, by = 'h', now = 0) => { const r = reduce(s, a, by, now); assert.ok(!r.error, r.error); s = r.state; };
  ok({ type: 'join', name: 'Hal' });
  ok({ type: 'join', name: 'Bea' }, 'b');
  ok({ type: 'tuning', values: { 'STATS.healthRegen': 1.5 } });
  ok({ type: 'ready', ready: true }, 'b');
  ok({ type: 'ready', ready: true });
  ok({ type: 'start' });
  const t = s.startsAt + 1;
  assert.ok(reduce(s, { type: 'regen' }, 'b', t).error, 'clients cannot tick regen');
  const hp = (id) => s.players.find((p) => p.id === id).hp;
  ok({ type: 'hit', by: 'h', victim: 'b', dir: 1, dmg: 20 }, 'h', t);
  assert.equal(hp('b'), 30);
  ok({ type: 'regen' }, 'h', t);
  assert.equal(hp('b'), 31, '1.5 → 1 now, 0.5 kept');
  ok({ type: 'regen' }, 'h', t);
  assert.equal(hp('b'), 33, '0.5 + 1.5 = 2');
  assert.equal(hp('h'), 50, 'full health stays full');
  for (let i = 0; i < 30; i++) ok({ type: 'regen' }, 'h', t);
  assert.equal(hp('b'), 50, 'capped');
});
