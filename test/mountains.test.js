// Holy Mountains: slopes, walls, slipping, pits, respawn — and the bots on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  setMap, spawnFighter, stepFighter, respawnFighter, farthestSpot, groundAt, safeSpots,
  NO_INPUT, PHYS, SIM_DT, TIME_SCALE,
} from '../src/arena/sim.js';
import { botInput } from '../src/arena/bot.js';
import { createGame, reduce } from '../src/game.js';

const M = setMap('holy-mountains');
const I = (o = {}) => ({ ...NO_INPUT, ...o });
const run = (f, input, frames = 1) => {
  for (let i = 0; i < frames; i++) stepFighter(f, typeof input === 'function' ? input(i) : input);
  return f;
};
const secs = (s) => Math.round(s / (SIM_DT * TIME_SCALE)); // game seconds → frames
const at = (x) => Object.assign(spawnFighter('a', 0), { x, y: groundAt(x).y });

test('spawns stand on solid ground', () => {
  for (let seat = 0; seat < 4; seat++) {
    const f = spawnFighter('a', seat);
    run(f, I(), 5);
    assert.equal(f.grounded, true, `seat ${seat}`);
    assert.ok(Math.abs(f.y - groundAt(f.x).y) < 0.01);
  }
});

test('walks up and down a gentle slope, glued to it', () => {
  const f = at(60); // left cliff, sloping down to the right
  let maxGap = 0;
  run(f, () => {
    maxGap = Math.max(maxGap, Math.abs(f.y - groundAt(f.x).y));
    return I({ x: 1 });
  }, secs(0.4));
  assert.ok(f.x > 180, 'walked right');
  assert.equal(f.grounded, true);
  assert.ok(maxGap < 1, `stayed on the slope (gap ${maxGap})`);
  run(f, I({ x: -1 }), secs(0.4));
  assert.ok(f.x < 100, 'walked back up');
  assert.equal(f.grounded, true);
});

test('a rock wall blocks you; a jump gets you over it', () => {
  const f = at(800); // lower ledge of the middle massif; the summit step is at x≈724–733
  run(f, I({ x: -1 }), secs(0.6));
  assert.ok(f.x > 733, `blocked by the step (x=${f.x})`);
  assert.equal(f.grounded, true);
  run(f, I({ x: -1, jump: true, jumpHeld: true }));
  run(f, I({ x: -1, jumpHeld: true }), secs(0.6));
  assert.ok(f.x < 724, 'jumped over it');
});

test('slopes steeper than 45° make you slip down', () => {
  // Start on the steep left face of the middle massif (slope ≈ 4.4)
  const x = 400;
  const f = Object.assign(spawnFighter('a', 0), { x, y: groundAt(x).y - 1, grounded: false, state: 'jumping' });
  run(f, I({ x: 1 }), secs(0.3)); // trying to walk up it doesn't help
  assert.ok(f.x < x, 'slid down and away');
  assert.equal(f.grounded, false);
});

test('falling into a pit: fallen state, then respawn on the safe spot farthest from others', () => {
  const f = at(230); // near the left cliff's edge
  run(f, I({ x: 1 }), secs(2));
  assert.equal(f.state, 'fallen');
  assert.equal(f.fallId, 1);
  run(f, I({ x: 1, jump: true }), 10); // no control while fallen
  assert.equal(f.state, 'fallen');
  const x = farthestSpot([150]);
  assert.ok(x > 1100, `farthest from x=150 is on the right (got ${x})`);
  respawnFighter(f, x);
  assert.equal(f.state, 'idle');
  assert.equal(f.invuln, PHYS.respawnInvulnerable * TIME_SCALE); // = 1 real second
  run(f, I(), 3);
  assert.equal(f.grounded, true);
  // safe spots are never over a pit or a steep slope
  for (const s of safeSpots()) assert.ok(!(s > 249 && s < 422) && !(s > 853 && s < 987), `spot ${s}`);
});

test("'fall' action: 2 damage, host only, can eliminate", () => {
  let s = createGame('h');
  const ok = (a, by = 'h', now = 0) => {
    const r = reduce(s, a, by, now);
    assert.ok(!r.error, r.error);
    s = r.state;
  };
  ok({ type: 'join', name: 'Hal' }, 'h');
  ok({ type: 'join', name: 'Bea' }, 'b');
  ok({ type: 'settings', patch: { map: 'holy-mountains', maxHp: 3 } });
  assert.equal(s.settings.map, 'holy-mountains');
  assert.ok(reduce(s, { type: 'settings', patch: { map: 'moon' } }, 'h', 0).error);
  ok({ type: 'ready', ready: true }, 'b');
  ok({ type: 'ready', ready: true }, 'h');
  ok({ type: 'start' });
  const later = s.startsAt + 1;
  assert.ok(reduce(s, { type: 'fall', victim: 'b' }, 'b', later).error, 'clients cannot report falls');
  ok({ type: 'fall', victim: 'b' }, 'h', later);
  assert.equal(s.players.find((p) => p.id === 'b').hp, 10, 'a pit takes 2 hearts = 20 HP');
  assert.equal(s.lastHit.fall, true);
  ok({ type: 'fall', victim: 'b' }, 'h', later);
  assert.equal(s.players.find((p) => p.id === 'b').alive, false);
  assert.equal(s.phase, 'over');
});

test('bots leap the pits and climb to reach you', () => {
  for (const [from, to] of [[130, 1150], [1150, 130], [520, 1150]]) {
    const bot = spawnFighter('bot', 0);
    Object.assign(bot, { x: from, y: groundAt(from).y });
    const foe = Object.assign(spawnFighter('a', 1), { x: to, y: groundAt(to).y });
    const mem = {};
    let falls = 0;
    let reached = false;
    for (let i = 0; i < secs(12) && !reached; i++) {
      stepFighter(bot, botInput(bot, [foe], mem, 'normal', SIM_DT, () => 0.99));
      if (bot.state === 'fallen') {
        falls++;
        respawnFighter(bot, from);
      }
      reached = Math.abs(bot.x - foe.x) < 120 && Math.abs(bot.y - foe.y) < 60;
    }
    assert.ok(reached, `bot from ${from} reached ${to}`);
    assert.equal(falls, 0, `bot from ${from} to ${to} never fell`);
  }
});
