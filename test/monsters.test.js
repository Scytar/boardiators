import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { world, closeWorlds } from './net-helpers.js';
import { MOVES, WINDUP, tierOf, movesOf } from '../src/arena/monster.js';
import { ENEMY_KINDS } from '../src/arena/campaign.js';
import { encodeInput } from '../src/arena/inputcodec.js';
import { NO_INPUT } from '../src/arena/sim.js';

afterEach(closeWorlds);

test('tiers: every enemy kind has its own moves (monsters do not copy the gladiator skills)', () => {
  for (const k of Object.keys(ENEMY_KINDS)) {
    assert.ok(['small', 'medium', 'fast', 'heavy', 'boss'].includes(tierOf(k)), k);
    assert.ok(movesOf(k).length >= 1, k);
  }
  assert.equal(tierOf('sprite'), 'small');
  assert.equal(tierOf('boar'), 'medium');
  assert.equal(tierOf('brute'), 'heavy');
  assert.equal(tierOf('warden'), 'boss');
  assert.equal(tierOf('quarry_b'), 'boss');
  assert.equal(WINDUP, 1);
  for (const m of Object.values(MOVES)) assert.ok(m.strike > 0 && m.ratio > 0);
});

async function start(w, a) {
  a.session.dispatch({ type: 'settings', patch: { mode: 'campaign', difficulty: 'easy' } });
  a.session.dispatch({ type: 'start' });
  await w.run(150);
  return w.room();
}

test('the host decides: its moves start a 1 s windup, and the hit only lands after it', async () => {
  const w = world({ seed: 3 });
  const a = await w.client('Ana');
  const room = await start(w, a);
  const A = room.authority;
  const e = room.state.campaign.enemies[0];
  const F = A.fighters.get(e.id);
  const me = A.fighters.get(a.session.myId).f;
  Object.assign(F.f, { x: me.x + 60, y: me.y });
  // somebody who is not the host may not steer the bots
  A.pushAi('someone-else', { m: A.matchId, d: [[e.id, encodeInput(NO_INPUT), 1]] });
  assert.equal(F.ai, null);
  const move = movesOf(e.kind)[0];
  A.pushAi(room.state.hostId, { m: A.matchId, d: [[e.id, encodeInput(NO_INPUT), move.n]] });
  assert.ok(F.ai, 'the host\'s decision is taken');
  const hp0 = room.state.players.find((p) => p.id === a.session.myId).hp;
  let landedAt = null;
  let wound = null;
  for (let i = 0; i < 60 * 3; i++) {
    if (F.ai) F.ai.at = A.now(); // the host keeps talking
    await w.run(1000 / 60);
    if (F.move?.ph === 'wind' && wound === null) wound = i;
    const hp = room.state.players.find((p) => p.id === a.session.myId).hp;
    if (hp < hp0 && landedAt === null) landedAt = i;
  }
  assert.ok(wound !== null, 'the windup started');
  if (landedAt !== null) assert.ok((landedAt - wound) / 60 >= WINDUP - 0.05, `the hit came ${(landedAt - wound) / 60}s after the windup began`);
});
