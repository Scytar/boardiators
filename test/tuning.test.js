// Debug mode: run-time gameplay tuning. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TUNABLES, sanitizeTuning, applyTuning, tuningCount } from '../src/arena/tuning.js';
import { PHYS, MP, FREEZE, ATTACKS, TIME_SCALE } from '../src/arena/sim.js';
import * as sim from '../src/arena/sim.js';
import { BOT_REACT } from '../src/arena/bot.js';
import { ANIMS, rebuildAnims } from '../src/arena/sprites.js';
import { createGame, reduce, RULES } from '../src/game.js';

const snapshot = () => JSON.stringify({ PHYS, MP, FREEZE, ATTACKS, ts: sim.TIME_SCALE, BOT_REACT, anims: ANIMS });

test('every tunable has its current value as default; pit damage matches the rules', () => {
  assert.ok(TUNABLES.length > 50);
  assert.equal(new Set(TUNABLES.map((t) => t.path)).size, TUNABLES.length, 'unique paths');
  for (const t of TUNABLES) {
    assert.ok(Number.isFinite(t.def), t.path);
    assert.ok(t.def >= t.min && t.def <= t.max, `${t.path} default within range`);
  }
  assert.equal(TUNABLES.find((t) => t.path === 'RULES.fallDamage').def, RULES.fallDamage);
  assert.equal(TUNABLES.find((t) => t.path === 'PACE.timeScale').def, TIME_SCALE);
});

test('sanitize: unknown paths and non-numbers dropped, clamped, defaults dropped', () => {
  const v = sanitizeTuning({ 'PHYS.gravity': '4000', 'PHYS.walkSpeed': 99999, 'PHYS.jumpSpeed': PHYS.jumpSpeed, nope: 1, 'PHYS.dashSpeed': 'abc', 'RULES.fallDamage': 3.4, __proto__: 5 });
  assert.deepEqual(v, { 'PHYS.gravity': 4000, 'PHYS.walkSpeed': 2000, 'RULES.fallDamage': 3 });
  assert.deepEqual(sanitizeTuning(null), {});
  // every default, as the editor shows it (6 digits), counts as unchanged
  assert.deepEqual(sanitizeTuning(Object.fromEntries(TUNABLES.map((t) => [t.path, Number(t.def.toPrecision(6))]))), {});
  assert.equal(tuningCount(v), 3);
});

test('applyTuning changes the physics (and derived hitboxes/animations); {} restores the normal game exactly', () => {
  const before = snapshot();
  const reach = ATTACKS.attacking.fwd[1] - ATTACKS.attacking.fwd[0];
  applyTuning({ 'PHYS.gravity': 1000, 'PHYS.attackReach': 120, 'PHYS.knockback.1': 900, 'PACE.timeScale': 1, 'MP.secondsPerSection': 1.5, 'FREEZE.nearTime': 3, 'BOT.hard': 0.5, 'PHYS.attackTime': PHYS.attackTime * 2 });
  rebuildAnims();
  assert.equal(PHYS.gravity, 1000);
  assert.equal(ATTACKS.attacking.fwd[1] - ATTACKS.attacking.fwd[0], 120, 'hitbox rebuilt');
  assert.notEqual(reach, 120);
  assert.deepEqual(PHYS.knockback, [560, 900]);
  assert.equal(sim.TIME_SCALE, 1);
  assert.ok(Math.abs(MP.chargePerSec - MP.section / 1.5) < 1e-9);
  assert.equal(FREEZE.nearTime, 3);
  assert.equal(BOT_REACT.hard, 0.5);
  const total = ANIMS.attacking.durs.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - PHYS.attackTime) < 1e-6, 'the thrust animation stretched to the longer swing');
  applyTuning({});
  rebuildAnims();
  assert.equal(snapshot(), before);
});

test('reducer: only the host tunes; the match starts with a copy; pit damage uses it', () => {
  let s = createGame('h');
  const ok = (a, by = 'h', now = 0) => {
    const r = reduce(s, a, by, now);
    assert.ok(!r.error, r.error);
    s = r.state;
  };
  ok({ type: 'join', name: 'Hal' }, 'h');
  ok({ type: 'join', name: 'Bea' }, 'b');
  assert.ok(reduce(s, { type: 'tuning', values: { 'PHYS.gravity': 100 } }, 'b', 0).error, 'not the host');
  ok({ type: 'tuning', values: { 'PHYS.gravity': 2000, 'RULES.fallDamage': 4, bogus: 1 } });
  assert.deepEqual(s.tuning, { 'PHYS.gravity': 2000, 'RULES.fallDamage': 4 });
  assert.deepEqual(s.matchTuning, {}, 'not until the match starts');
  ok({ type: 'ready', ready: true }, 'b');
  ok({ type: 'ready', ready: true }, 'h');
  ok({ type: 'start' });
  assert.deepEqual(s.matchTuning, { 'PHYS.gravity': 2000, 'RULES.fallDamage': 4 });
  // changing it mid-match leaves the running match alone
  ok({ type: 'tuning', values: { 'RULES.fallDamage': 1 } });
  assert.equal(s.matchTuning['RULES.fallDamage'], 4);
  ok({ type: 'fall', victim: 'b' }, 'h', s.startsAt + 1);
  assert.equal(s.players.find((p) => p.id === 'b').hp, RULES.hpDefault - 4);
});
