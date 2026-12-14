import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMS, pickFrame } from '../src/arena/sprites.js';
import { PHYS, STATE_NAMES } from '../src/arena/sim.js';

test('every state has an animation', () => {
  for (const s of STATE_NAMES) {
    const f = pickFrame({ state: s, t: 0, vy: 0 }, 0);
    assert.ok(Number.isInteger(f.row) && f.col === (ANIMS[s]?.cols?.[0] ?? 0), s);
  }
});

test('attack animation lasts the attack and shows the thrust while it can hit', () => {
  const total = ANIMS.attacking.durs.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - PHYS.attackTime) < 1e-9);
  const [a0, a1] = PHYS.attackActive;
  for (let t = a0 + 0.001; t < a1; t += 0.01) {
    const { col } = pickFrame({ state: 'attacking', t }, 0);
    assert.ok(col === 2 || col === 3, `t=${t} col=${col}`);
  }
});

test('jumping picks up/fall by vertical speed', () => {
  assert.equal(pickFrame({ state: 'jumping', t: 0, vy: -100 }, 0).row, ANIMS['jump-up'].row);
  assert.equal(pickFrame({ state: 'jumping', t: 0, vy: 100 }, 0).row, ANIMS['jump-fall'].row);
});

test('jump and dash attack animations line up with their active windows', () => {
  for (const [state, time, [a0, a1], cols] of [
    ['jump-attacking', PHYS.jumpAttackTime, PHYS.jumpAttackActive, [2, 3]],
    ['dash-attacking', PHYS.dashAttackTime, PHYS.dashAttackActive, [1, 2, 3]],
    ['attacking-2', PHYS.attack2Time, PHYS.attack2Active, [2, 3]],
    ['attacking-4', PHYS.attack3Time, PHYS.attack3Active, [2, 3]], // (the finisher wears the old third clip)
  ]) {
    const total = ANIMS[state === 'attacking-4' ? 'attacking-3' : state].durs.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(total - time) < 1e-9, state);
    for (let t = a0 + 0.001; t < a1; t += 0.01) {
      const { col } = pickFrame({ state, t }, 0);
      assert.ok(cols.includes(col), `${state} t=${t} col=${col}`);
    }
  }
});
