// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, reduce, notReady, RULES, Mode } from '../src/game.js';
import { rankBotPlans, canHit, botDelay } from '../src/bot.js';

const ok = (s, a, by, now = 0) => {
  const r = reduce(s, a, by, now);
  assert.ok(r.state, `expected ok, got: ${r.error}`);
  return r.state;
};
const P = (s, id) => s.players.find((p) => p.id === id);
const cheb = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

/** Host + one bot (+ optional extra bot), started, countdown over, bot's turn. */
function game({ bots = 1, mode = Mode.TURN } = {}) {
  let s = createGame('host');
  s = ok(s, { type: 'join', name: 'Ana' }, 'host');
  if (mode !== Mode.TURN) s = ok(s, { type: 'settings', patch: { mode } }, 'host');
  for (let i = 0; i < bots; i++) s = ok(s, { type: 'addBot' }, 'host');
  s = ok(s, { type: 'start' }, 'host', -RULES.countdownMs);
  s.turnSeat = P(s, 'bot-1').seat;
  P(s, 'bot-1').turnsTaken = 1; // bow allowed
  return s;
}
const place = (s, pos) => {
  for (const [id, xy] of Object.entries(pos)) P(s, id).pos = xy;
  return s;
};
const best = (s, id = 'bot-1') => rankBotPlans(s, id, 0, () => 0)[0];
const play = (s, plan, id = 'bot-1') => plan.actions.reduce((st, a) => ok(st, a, id), s);

test('bots: host adds/removes them in the lobby; always ready', () => {
  let s = createGame('host');
  s = ok(s, { type: 'join', name: 'Ana' }, 'host');
  s = ok(s, { type: 'join', name: 'Bo' }, 'b');
  assert.match(reduce(s, { type: 'addBot' }, 'b').error, /host/);
  s = ok(s, { type: 'addBot' }, 'host');
  s = ok(s, { type: 'addBot' }, 'host');
  assert.deepEqual(s.players.filter((p) => p.bot).map((p) => p.name), ['🤖 Maximus', '🤖 Spartacus']);
  assert.match(reduce(s, { type: 'addBot' }, 'host').error, /full/);
  assert.deepEqual(notReady(s).map((p) => p.id), ['b'], 'bots never hold up the start');
  assert.match(reduce(s, { type: 'removeBot', id: 'b' }, 'host').error, /Not a bot/);
  s = ok(s, { type: 'removeBot', id: 'bot-1' }, 'host');
  assert.equal(s.players.length, 3);
  s = ok(s, { type: 'addBot' }, 'host');
  assert.equal(P(s, 'bot-1').name, '🤖 Maximus', 'id and name reused');
});

test('bot attacks when it can do damage', () => {
  const s = place(game(), { host: [5, 5], 'bot-1': [6, 7] }); // reachable by a move
  const after = play(s, best(s));
  assert.equal(P(after, 'host').hp, 2);
});

test('bot out of reach moves to get in range (closer)', () => {
  const s = place(game(), { host: [2, 2], 'bot-1': [17, 15] });
  const after = play(s, best(s));
  assert.ok(cheb(P(after, 'bot-1').pos, P(after, 'host').pos) < cheb([17, 15], [2, 2]), 'closed the distance');
});

test('bot at 1 health flees out of every enemy\'s reach', () => {
  const s = place(game(), { host: [9, 9], 'bot-1': [10, 11] });
  P(s, 'bot-1').hp = 1;
  P(s, 'host').turnsTaken = 1; // host's bow is live too
  assert.ok(canHit(s, 'host', 'bot-1'), 'starts in danger');
  const after = play(s, best(s));
  assert.equal(canHit(after, 'host', 'bot-1'), false, 'safe after its move');
});

test('bot at 1 health heals when nobody can reach it', () => {
  const s = place(game(), { host: [0, 0], 'bot-1': [16, 9] });
  P(s, 'bot-1').hp = 1;
  assert.equal(canHit(s, 'host', 'bot-1'), false);
  const plan = best(s);
  assert.equal(plan.actions.at(-1).type, 'heal');
});

test('bot always finds a legal plan (several random positions, both modes)', () => {
  for (const mode of [Mode.TURN, Mode.REALTIME]) {
    for (let i = 0; i < 20; i++) {
      const s = game({ bots: 2, mode });
      for (const p of s.players) p.pos = [(i * 7 + p.seat * 5) % 20, (i * 3 + p.seat * 11) % 20];
      if (new Set(s.players.map((p) => p.pos.join())).size < 3) continue;
      const plans = rankBotPlans(s, 'bot-1', 0);
      assert.ok(plans.length > 0);
      play(s, plans[0]);
    }
  }
});

test('bot difficulty: real-time reaction = cooldown x (1 normal | 0.5 hard), capped at 3 s', () => {
  let s = createGame('host');
  s = ok(s, { type: 'join', name: 'Ana' }, 'host');
  s = ok(s, { type: 'addBot' }, 'host');
  assert.equal(P(s, 'bot-1').difficulty, 'normal');
  assert.match(reduce(s, { type: 'botDifficulty', id: 'bot-1', difficulty: 'insane' }, 'host').error, /Unknown/);
  s = ok(s, { type: 'settings', patch: { mode: Mode.REALTIME, cooldown: 2 } }, 'host');
  assert.equal(botDelay(s, P(s, 'bot-1')), 2000);
  s = ok(s, { type: 'botDifficulty', id: 'bot-1', difficulty: 'hard' }, 'host');
  assert.equal(botDelay(s, P(s, 'bot-1')), 1000);
  s = ok(s, { type: 'settings', patch: { cooldown: 10 } }, 'host');
  assert.equal(botDelay(s, P(s, 'bot-1')), 3000, 'hard: 5 s capped to 3 s');
  s = ok(s, { type: 'botDifficulty', id: 'bot-1', difficulty: 'normal' }, 'host');
  assert.equal(botDelay(s, P(s, 'bot-1')), 3000, 'normal: 10 s capped to 3 s');
});
