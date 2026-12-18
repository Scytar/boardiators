import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnFighter, stepFighter, SIM_DT } from '../src/arena/sim.js';
import { colosseum } from './helpers.js';

const { WORLD, PLATFORMS } = colosseum();
import { botInput } from '../src/arena/bot.js';

const rand = () => 0.99; // no random dashes / taunts
const think = (me, others, mem = {}, diff = 'normal') => botInput(me, others, mem, diff, 1, rand); // dt=1: always decides

test('walks toward the nearest opponent', () => {
  const me = Object.assign(spawnFighter('bot', 0), { x: 300 });
  const near = Object.assign(spawnFighter('a', 1), { x: 700 });
  const far = Object.assign(spawnFighter('b', 1), { x: 50 });
  assert.equal(think(me, [far, near]).x, -1, 'b is closer');
  near.x = 450;
  assert.equal(think(me, [far, near]).x, 1);
});

test('swings when in reach and facing; turns around first', () => {
  const me = Object.assign(spawnFighter('bot', 0), { x: 300, facing: 1 });
  const foe = Object.assign(spawnFighter('a', 1), { x: 360 });
  assert.equal(think(me, [foe]).attack, true);
  me.facing = -1;
  const inp = think(me, [foe]);
  assert.equal(inp.attack, false);
  assert.equal(inp.x, 1);
});

test('jumps up to a platform and drops down from it', () => {
  const plat = PLATFORMS[0];
  const me = Object.assign(spawnFighter('bot', 0), { x: plat.x + 150 });
  const up = Object.assign(spawnFighter('a', 1), { x: plat.x + 250, y: plat.y, platform: 0 });
  assert.equal(think(me, [up]).jump, true);
  const onPlat = Object.assign(spawnFighter('bot', 0), { x: plat.x + 150, y: plat.y, platform: 0 });
  const down = Object.assign(spawnFighter('a', 1), { x: plat.x + 250 });
  assert.equal(think(onPlat, [down]).down, true);
});

test('climbs to the high platform through a low one', () => {
  const [low, , high] = PLATFORMS;
  const target = Object.assign(spawnFighter('a', 1), { x: high.x + high.w / 2, y: high.y, platform: 2 });
  // On the floor under the low platform: the high one is out of reach, so jump onto the low one
  const floor = Object.assign(spawnFighter('bot', 0), { x: low.x + 100 });
  assert.equal(think(floor, [target]).jump, true);
  // On the low platform but not under the high one: walk towards it first
  const onLow = Object.assign(spawnFighter('bot', 0), { x: low.x + 60, y: low.y, platform: 0 });
  const inp = think(onLow, [target]);
  assert.equal(inp.jump, false);
  assert.equal(inp.x, 1);
});

test('waits between decisions (hard thinks faster)', () => {
  const me = Object.assign(spawnFighter('bot', 0), { x: 300 });
  const foe = Object.assign(spawnFighter('a', 1), { x: 900 });
  const count = (diff) => {
    const mem = {};
    let decisions = 0;
    for (let i = 0; i < 120; i++) {
      const before = mem.wait;
      botInput(me, [foe], mem, diff, SIM_DT, () => 0.5);
      if (mem.wait > (before ?? 0)) decisions++;
    }
    return decisions;
  };
  assert.ok(count('hard') > count('normal'));
  assert.ok(count('normal') <= 8, 'about 3 decisions per second');
});

test('a bot fight in pure simulation ends with someone getting hit', async () => {
  const { findHits, applyHit } = await import('../src/arena/sim.js');
  const a = spawnFighter('a', 0);
  const b = spawnFighter('b', 1);
  const mem = { a: {}, b: {} };
  const seen = new Set();
  let hits = 0;
  for (let i = 0; i < 60 * 20 && !hits; i++) {
    stepFighter(a, botInput(a, [b], mem.a, 'hard', SIM_DT));
    stepFighter(b, botInput(b, [a], mem.b, 'normal', SIM_DT));
    for (const h of findHits([{ id: 'a', f: a }, { id: 'b', f: b }], seen)) {
      applyHit(h.victim === 'a' ? a : b, h.dir);
      hits++;
    }
  }
  assert.ok(hits > 0, 'bots found each other within 20 s');
  assert.ok(a.x >= WORLD.left && a.x <= WORLD.right);
});

test('a spear bot closes in to the point, and backs off when too close to stab', () => {
  const me = Object.assign(spawnFighter('bot', 0), { x: 400, facing: 1, weapon: 'spear' });
  const foe = Object.assign(spawnFighter('a', 1), { x: 900 });
  assert.equal(think(me, [foe]).x, 1, 'far away: close in');
  foe.x = 520;
  assert.equal(think(me, [foe]).attack, true, 'in the point\'s reach: stab');
  foe.x = 430;
  const near = think(me, [foe]);
  assert.equal(near.x, -1, 'too close: back off');
  assert.equal(near.attack, false);
});

test('a bow bot keeps its distance: it backs off when close, looses in range, closes in when far', () => {
  const me = Object.assign(spawnFighter('bot', 0), { x: 500, facing: 1, weapon: 'bow' });
  const foe = Object.assign(spawnFighter('a', 1), { x: 600 }); // 100 px away
  let inp = think(me, [foe]);
  assert.equal(inp.x, -1, 'too close for arrows');
  assert.equal(inp.attack, false);
  foe.x = 900; // 400 px away: in range
  assert.equal(think(me, [foe]).attack, true, 'looses an arrow');
  me.x = 300;
  foe.x = 1100; // 800 px away: too far
  assert.equal(think(me, [foe]).x, 1, 'closes in');
});

test('an axe bot dashes in less often than a sword bot (same roll: the sword dashes, the axe does not)', () => {
  const dashes = (weapon) => {
    const me = Object.assign(spawnFighter('bot', 0), { x: 300, facing: 1, weapon });
    const foe = Object.assign(spawnFighter('a', 1), { x: 500 }); // 200 px: a dash-attack distance
    return botInput(me, [foe], {}, 'normal', 1, () => 0.1).dash === 1;
  };
  assert.equal(dashes('sword'), true);
  assert.equal(dashes('axe'), false);
});
