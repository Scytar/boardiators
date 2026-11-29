// Run with: npm test   (or: node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  healCooldownTurns,
  createGame, reduce, moveTargets, spearTargets, horseTargets, skillBlocker, farthestTile, cooldownLeft, tickDue,
  Phase, RULES, Mode, COLORS,
} from '../src/game.js';

const N = RULES.boardDefault - 1;

function ok(state, action, sender, now = 0) {
  const r = reduce(state, action, sender, now);
  assert.equal(r.error, undefined, `unexpected error: ${r.error}`);
  return r.state;
}
function err(state, action, sender, now = 0) {
  const r = reduce(state, action, sender, now);
  assert.ok(r.error, `expected an error for ${JSON.stringify(action)}`);
  return r.error;
}
function lobby(n) {
  let s = createGame('host');
  for (const id of ['host', 'b', 'c', 'd'].slice(0, n)) s = ok(s, { type: 'join', name: id }, id);
  return s;
}
function allReady(s) {
  for (const p of s.players) if (p.id !== 'host') s = ok(s, { type: 'ready', ready: true }, p.id);
  return s;
}
const started = (n, settings) => {
  let s = lobby(n);
  if (settings) s = ok(s, { type: 'settings', patch: settings }, 'host');
  // Start 3s in the past so the countdown is already over at now=0.
  return ok(allReady(s), { type: 'start' }, 'host', -RULES.countdownMs);
};
/** Test setup helper: teleport players. */
function place(s, positions) {
  for (const [id, pos] of Object.entries(positions)) s.players.find((p) => p.id === id).pos = pos;
  return s;
}
const P = (s, id) => s.players.find((p) => p.id === id);

test('lobby: seats, cap at 4, host-only start', () => {
  const s = lobby(4);
  assert.deepEqual(s.players.map((p) => p.seat), [0, 1, 2, 3]);
  assert.match(err(s, { type: 'join', name: 'e' }, 'e'), /full/);
  assert.match(err(lobby(1), { type: 'start' }, 'host'), /at least/);
  assert.match(err(allReady(lobby(2)), { type: 'start' }, 'b'), /host/);
  assert.match(err(lobby(2), { type: 'start' }, 'host'), /ready/);
  const g = started(4);
  assert.equal(g.phase, Phase.PLAYING);
  assert.deepEqual(g.players.map((p) => p.pos), [[0, 0], [N, N], [N, 0], [0, N]]);
  assert.ok(g.players.every((p) => p.hp === 3));
});

test('move up to 2 tiles, turn order wraps', () => {
  let s = started(3);
  assert.equal(moveTargets(s, 'host').length, 8); // 3x3 quadrant minus self, corner
  assert.match(err(s, { type: 'move', to: [3, 0] }, 'host'), /Illegal/);
  assert.match(err(s, { type: 'move', to: [1, 1] }, 'b'), /turn/);
  s = ok(s, { type: 'move', to: [2, 2] }, 'host');
  s = ok(s, { type: 'move', to: [N - 2, N] }, 'b');
  s = ok(s, { type: 'move', to: [N, 1] }, 'c');
  assert.equal(s.turnSeat, 0);
});

test('state is never mutated in place', () => {
  const s = started(2);
  const before = JSON.stringify(s);
  reduce(s, { type: 'move', to: [1, 1] }, 'host');
  assert.equal(JSON.stringify(s), before);
});

test('tackling deals 1 damage and respawns the victim far away', () => {
  let s = place(started(2), { host: [5, 5], b: [6, 6] });
  s = ok(s, { type: 'move', to: [6, 6] }, 'host');
  assert.equal(P(s, 'b').hp, 2);
  assert.deepEqual(P(s, 'host').pos, [6, 6]);
  const [x, y] = P(s, 'b').pos;
  assert.equal(Math.max(Math.abs(x - 6), Math.abs(y - 6)), N - 6); // as far from (6,6) as the board allows
});

test('farthestTile maximizes distance to the nearest other player', () => {
  const s = place(started(3), { host: [0, 0], c: [N, 0] });
  const tile = farthestTile(s, P(s, 'b'));
  assert.equal(tile[1], N); // bottom row, between the two
});

test('shield: free action, limits move to 1, no horse, can be lowered', () => {
  let s = place(started(2), { host: [5, 5], b: [7, 5] });
  s = ok(s, { type: 'shield', dir: [1, 0] }, 'host'); // facing right
  assert.equal(s.turnSeat, 0, 'shield does not end the turn');
  assert.ok(moveTargets(s, 'host').every((t) => Math.abs(t.x - 5) <= 1 && Math.abs(t.y - 5) <= 1));
  assert.equal(horseTargets(s, 'host').length, 0);
  assert.match(skillBlocker(s, 'host', 'horse'), /shield/);
  s = ok(s, { type: 'shield', dir: null }, 'host');
  assert.equal(P(s, 'host').shieldDir, null);
  assert.equal(P(s, 'host').shieldTurns, 0, 'lowering by choice has no cooldown');
});

test('shield blocks one arrow from its direction, then breaks for 2 turns', () => {
  let s = place(started(2), { host: [5, 5], b: [9, 4] });
  P(s, 'b').turnsTaken = 1;
  s = ok(s, { type: 'shield', dir: [1, 0] }, 'host');
  s = ok(s, { type: 'move', to: [5, 4] }, 'host'); // keeps shield, moves 1 → now at (5,4)
  s = ok(s, { type: 'bow', dir: [-1, 0] }, 'b'); // b shoots from the right (shield side)
  assert.equal(P(s, 'host').hp, 3, 'no damage');
  assert.equal(s.lastAction.blocked, true);
  assert.equal(P(s, 'host').shieldDir, null, 'shield broke');
  assert.equal(P(s, 'host').shieldTurns, 2);
  // Host turn 1 after the break: can't raise
  assert.match(skillBlocker(s, 'host', 'shield'), /broken \(2 turns\)/);
  assert.match(err(s, { type: 'shield', dir: [1, 0] }, 'host'), /broken/);
  s = ok(s, { type: 'move', to: [3, 2] }, 'host');
  s = ok(s, { type: 'move', to: [9, 6] }, 'b');
  // Host turn 2: still broken
  assert.match(skillBlocker(s, 'host', 'shield'), /broken \(1 turn\)/);
  s = ok(s, { type: 'move', to: [2, 2] }, 'host');
  s = ok(s, { type: 'move', to: [9, 8] }, 'b');
  // Host turn 3: available again
  assert.equal(skillBlocker(s, 'host', 'shield'), null);
  s = ok(s, { type: 'shield', dir: [0, 1] }, 'host');
});

test('a blocked hit from another side still does damage', () => {
  let s = place(started(2), { host: [5, 5], b: [5, 3] });
  s = ok(s, { type: 'shield', dir: [1, 0] }, 'host');
  s = ok(s, { type: 'move', to: [5, 4] }, 'host');
  s = ok(s, { type: 'move', to: [5, 4] }, 'b'); // from above, shield faces right
  assert.equal(P(s, 'host').hp, 2);
});

test('the shield only stops arrows: tackles, spears and horse charges go through', () => {
  let s = place(started(2), { host: [5, 5], b: [8, 5] });
  P(s, 'host').shieldDir = [1, 0];
  s.turnSeat = 1;
  assert.equal(spearTargets(s, 'b').find((t) => t.x === 5 && t.y === 5).blocked, false);
  s = ok(s, { type: 'spear', to: [5, 5] }, 'b');
  assert.equal(P(s, 'host').hp, 2, 'spear damages');
  assert.equal(P(s, 'host').shieldTurns, 0, 'shield not broken');
  assert.equal(s.lastAction.blocked, false);
  s = place(s, { host: [5, 5], b: [11, 5] });
  P(s, 'host').shieldDir = [1, 0];
  s.turnSeat = 1;
  s = ok(s, { type: 'horse', to: [5, 5] }, 'b');
  assert.equal(P(s, 'host').hp, 1, 'charge damages');
  s = place(s, { host: [5, 5], b: [6, 5] });
  P(s, 'host').shieldDir = [1, 0];
  s.turnSeat = 1;
  P(s, 'b').readyAt = 0;
  s = ok(s, { type: 'move', to: [5, 5] }, 'b');
  assert.equal(P(s, 'host').alive, false, 'tackle kills');
});

test('real-time: broken shield waits 2 cooldowns', () => {
  let s = place(started(2, { mode: Mode.REALTIME, cooldown: 2 }), { host: [5, 5], b: [8, 5] });
  P(s, 'b').turnsTaken = 1;
  s = ok(s, { type: 'shield', dir: [1, 0] }, 'host', 0);
  s = ok(s, { type: 'bow', dir: [-1, 0] }, 'b', 0);
  assert.equal(P(s, 'host').shieldDir, null);
  assert.match(err(s, { type: 'shield', dir: [1, 0] }, 'host', 3999), /broken/);
  s = ok(s, { type: 'shield', dir: [1, 0] }, 'host', 4000);
});

test('bow: not on first turn, flies until it hits, shield blocks', () => {
  let s = started(2);
  assert.match(err(s, { type: 'bow', dir: [1, 1] }, 'host'), /first/);
  s = ok(s, { type: 'move', to: [1, 1] }, 'host');
  s = ok(s, { type: 'move', to: [N - 1, N - 1] }, 'b');
  s = ok(s, { type: 'bow', dir: [1, 1] }, 'host'); // diagonal across the whole board
  assert.equal(P(s, 'b').hp, 2);
  assert.equal(s.lastAction.kind, 'bow');
});

test('bow is blocked by a shield facing the shooter', () => {
  let s = place(started(2), { host: [1, 1], b: [10, 1] });
  P(s, 'host').turnsTaken = 1;
  P(s, 'b').shieldDir = [-1, 0];
  s = ok(s, { type: 'bow', dir: [1, 0] }, 'host');
  assert.equal(P(s, 'b').hp, 3);
  assert.equal(s.lastAction.blocked, true);
});

test('spear: up to 3 tiles in 8 directions, first piece blocks the line', () => {
  let s = place(started(3), { host: [5, 5], b: [5, 8], c: [5, 9] });
  const t = spearTargets(s, 'host');
  assert.deepEqual(t, [{ x: 5, y: 8, hit: true, blocked: false }]);
  s = ok(s, { type: 'spear', to: [5, 8] }, 'host');
  assert.equal(P(s, 'b').hp, 2);
  assert.deepEqual(P(s, 'host').pos, [5, 5], 'spear does not move you');
  place(s, { host: [0, 0], b: [10, 10], c: [N, N] });
  s.turnSeat = 0;
  assert.match(err(s, { type: 'spear', to: [10, 10] }, 'host'), /reach/);
});

test('horse: straight line, jumps over pieces, only the landing tile is hit', () => {
  let s = place(started(3), { host: [2, 2], b: [4, 2], c: [6, 2] });
  const targets = horseTargets(s, 'host');
  assert.ok(targets.some((t) => t.x === 8 && t.y === 2 && !t.hit), 'can jump past both');
  assert.ok(!targets.some((t) => t.x === 3 && t.y === 4), 'only straight lines');
  s = ok(s, { type: 'horse', to: [6, 2] }, 'host');
  assert.equal(P(s, 'b').hp, 3);
  assert.equal(P(s, 'c').hp, 2);
});

test('heal: one turn, +1 hp when your next turn starts, 5-turn recharge, interrupted by damage', () => {
  let s = started(2);
  assert.match(err(s, { type: 'heal' }, 'host'), /full/);
  P(s, 'host').hp = 1;
  s = ok(s, { type: 'heal' }, 'host');
  assert.equal(s.turnSeat, 1, 'uses only this turn');
  assert.equal(P(s, 'host').hp, 1, 'not healed yet');
  assert.equal(P(s, 'host').healPending, true);
  s = ok(s, { type: 'move', to: [N - 1, N - 2] }, 'b');
  assert.equal(s.turnSeat, 0, 'host plays normally next turn');
  assert.equal(P(s, 'host').hp, 2, 'healed as the turn starts');
  assert.equal(P(s, 'host').healPending, false);
  // Recharging for 5 of host's turns
  assert.match(skillBlocker(s, 'host', 'heal'), /5 turns/);
  for (let i = 5; i > 0; i--) {
    assert.match(err(s, { type: 'heal' }, 'host'), new RegExp(`${i} turn`));
    s = ok(s, { type: 'move', to: P(s, 'host').pos[0] === 0 ? [1, 0] : [0, 0] }, 'host');
    s = ok(s, { type: 'move', to: P(s, 'b').pos[1] === N - 2 ? [N - 1, N - 1] : [N - 1, N - 2] }, 'b');
  }
  assert.equal(skillBlocker(s, 'host', 'heal'), null, 'ready again on the 6th turn');
  // Interruption: hit before the next turn → no heal
  s = place(s, { host: [5, 5], b: [6, 6] });
  s = ok(s, { type: 'heal' }, 'host');
  s = ok(s, { type: 'move', to: [5, 5] }, 'b');
  assert.equal(P(s, 'host').hp, 1);
  assert.equal(P(s, 'host').healPending, false);
  assert.equal(s.turnSeat, 0);
});

test('last gladiator standing wins; leaving passes the turn', () => {
  let s = place(started(3), { host: [5, 5], b: [6, 6] });
  P(s, 'b').hp = 1;
  s = ok(s, { type: 'move', to: [6, 6] }, 'host');
  assert.equal(P(s, 'b').alive, false);
  assert.equal(s.turnSeat, 2, 'eliminated seat skipped');
  s = ok(s, { type: 'leave' }, 'c');
  assert.equal(s.phase, Phase.OVER);
  assert.equal(s.winnerId, 'host');
  s = ok(s, { type: 'restart' }, 'host');
  assert.equal(s.phase, Phase.LOBBY);
  assert.equal(s.players.length, 2);
});

test('settings: host-only, clamped, changing them un-readies everyone', () => {
  let s = allReady(lobby(3));
  assert.match(err(s, { type: 'settings', patch: { boardSize: 10 } }, 'b'), /host/);
  s = ok(s, { type: 'settings', patch: { boardSize: 99, cooldown: 0.2, mode: Mode.REALTIME } }, 'host');
  assert.deepEqual(s.settings, { mode: 'realtime', boardSize: RULES.boardMax, cooldown: RULES.cooldownMin });
  assert.ok(s.players.every((p) => !p.ready));
  s = ok(s, { type: 'settings', patch: { boardSize: 3 } }, 'host');
  assert.equal(s.settings.boardSize, RULES.boardMin);
  assert.match(err(s, { type: 'settings', patch: { mode: 'chaos' } }, 'host'), /mode/);
});

test('board size sets corners and bounds', () => {
  const s = started(4, { boardSize: 8 });
  assert.deepEqual(s.players.map((p) => p.pos), [[0, 0], [7, 7], [7, 0], [0, 7]]);
  assert.ok(moveTargets(s, 'host').every((t) => t.x < 8 && t.y < 8));
});

test('real-time: everyone can act, cooldown per player, shield is free', () => {
  const T = 10_000;
  let s = started(3, { mode: Mode.REALTIME, cooldown: 2 });
  assert.equal(s.turnSeat, null);
  s = ok(s, { type: 'move', to: [N - 1, N - 1] }, 'b', T); // not host's 'turn', still allowed
  s = ok(s, { type: 'move', to: [1, 1] }, 'host', T + 10);
  assert.equal(cooldownLeft(s, 'host', T + 10), 2000);
  assert.match(err(s, { type: 'move', to: [2, 2] }, 'host', T + 1000), /recovering/i);
  assert.match(skillBlocker(s, 'host', 'move', T + 1000), /Recovering/);
  s = ok(s, { type: 'shield', dir: [1, 0] }, 'host', T + 1000); // free during cooldown
  s = ok(s, { type: 'move', to: [2, 2] }, 'host', T + 2010 - RULES.cooldownGraceMs); // grace window
  s = ok(s, { type: 'move', to: [N - 1, 1] }, 'c', T + 2100);
});

test('real-time heal: normal cooldown, +1 hp when ready again (host tick), 5x recharge, interrupted by damage', () => {
  let s = started(2, { mode: Mode.REALTIME, cooldown: 1 });
  P(s, 'host').hp = 1;
  s = ok(s, { type: 'heal' }, 'host', 0);
  assert.equal(cooldownLeft(s, 'host', 0), 1000);
  assert.equal(tickDue(s, 999), false);
  assert.equal(tickDue(s, 1000), true);
  assert.match(err(s, { type: 'tick' }, 'b', 1000), /host/);
  s = ok(s, { type: 'tick' }, 'host', 1000);
  assert.equal(P(s, 'host').hp, 2);
  assert.match(skillBlocker(s, 'host', 'heal', 5999), /recharging/);
  assert.equal(skillBlocker(s, 'host', 'heal', 6000), null, '(5 + 1) cooldowns later');
  // interrupted
  s = place(s, { host: [5, 5], b: [6, 6] });
  s = ok(s, { type: 'heal' }, 'host', 7000);
  s = ok(s, { type: 'move', to: [5, 5] }, 'b', 7000);
  assert.equal(P(s, 'host').hp, 1);
  assert.equal(tickDue(s, 99999), false);
});

test('countdown: no actions (not even shield) until it ends; facing points inwards', () => {
  let s = allReady(lobby(2));
  s = ok(s, { type: 'start' }, 'host', 1000);
  assert.equal(s.startsAt, 1000 + RULES.countdownMs);
  assert.match(err(s, { type: 'move', to: [1, 1] }, 'host', 2000), /ready/);
  assert.match(err(s, { type: 'shield', dir: [1, 1] }, 'host', 2000), /ready/);
  assert.match(skillBlocker(s, 'host', 'bow', 2000), /ready/);
  assert.deepEqual(P(s, 'host').facing, [1, 1]);
  assert.deepEqual(P(s, 'b').facing, [-1, -1]);
  s = ok(s, { type: 'move', to: [2, 1] }, 'host', 4000);
  assert.deepEqual(P(s, 'host').facing, [1, 1]);
  s = ok(s, { type: 'move', to: [N - 2, N] }, 'b', 4100);
  assert.deepEqual(P(s, 'b').facing, [-1, 0], 'facing follows the last move');
});

test('colours: unique, 10 to choose from, freed when the owner switches', () => {
  let s = lobby(3);
  assert.equal(COLORS.length, 10);
  assert.deepEqual(s.players.map((p) => p.colorId), ['red', 'blue', 'yellow']);
  assert.match(err(s, { type: 'color', colorId: 'blue' }, 'host'), /taken/);
  assert.match(err(s, { type: 'color', colorId: 'gold' }, 'host'), /Unknown/);
  s = ok(s, { type: 'color', colorId: 'purple' }, 'b'); // b frees blue
  assert.equal(P(s, 'b').color, '#9b5de5');
  s = ok(s, { type: 'color', colorId: 'blue' }, 'host');
  assert.equal(P(s, 'host').colorId, 'blue');
  // a newcomer gets their seat colour if free, else the first free one
  s = ok(s, { type: 'join', name: 'd' }, 'd');
  assert.equal(P(s, 'd').colorId, 'green');
  s = ok(allReady(s), { type: 'start' }, 'host');
  assert.match(err(s, { type: 'color', colorId: 'red' }, 'host'), /lobby/);
});

test('duplicate names get an impostor suffix', async () => {
  const { createGame, reduce } = await import('../src/game.js');
  let s = createGame('h');
  const join = (id, name) => (s = reduce(s, { type: 'join', name }, id).state);
  join('h', 'Ana');
  join('b', 'Ana');
  join('c', 'ana');
  join('d', 'Bruno');
  assert.deepEqual(s.players.map((p) => p.name), ['Ana', 'Ana (1st impostor)', 'ana (2nd impostor)', 'Bruno']);
  // The 1st impostor leaves; a new "Ana" gets the free 1st slot back
  s = reduce(s, { type: 'leave' }, 'b').state;
  join('e', 'Ana');
  assert.ok(s.players.some((p) => p.name === 'Ana (1st impostor)'));
});

test('chat: lobby and match, trimmed, flood-guarded, capped history', async () => {
  const { createGame, reduce, RULES } = await import('../src/game.js');
  let s = createGame('h');
  s = reduce(s, { type: 'join', name: 'Ana' }, 'h').state;
  s = reduce(s, { type: 'join', name: 'Bo' }, 'b').state;
  let r = reduce(s, { type: 'chat', text: '   hello    there  ' }, 'h', 1000);
  assert.equal(r.state.chat[0].text, 'hello there');
  assert.equal(r.state.chat[0].name, 'Ana');
  s = r.state;
  assert.equal(reduce(s, { type: 'chat', text: 'again' }, 'h', 1100).error, 'Slow down');
  assert.ok(reduce(s, { type: 'chat', text: 'hi' }, 'b', 1100).state); // others aren't blocked
  assert.equal(reduce(s, { type: 'chat', text: '   ' }, 'h', 5000).error, 'Empty message');
  assert.equal(reduce(s, { type: 'chat', text: 'x' }, 'stranger', 5000).error, 'Not in room');
  assert.equal(reduce(s, { type: 'chat', text: 'y'.repeat(500) }, 'h', 5000).state.chat[1].text.length, RULES.chatMaxLength);
  for (let i = 0; i < RULES.chatHistory + 5; i++) s = reduce(s, { type: 'chat', text: `m${i}` }, 'h', 10000 + i * 1000).state;
  assert.equal(s.chat.length, RULES.chatHistory);
  assert.equal(s.chat[s.chat.length - 1].text, `m${RULES.chatHistory + 4}`);
});

test('horse: usable every other turn (real-time: every other cooldown)', () => {
  let s = place(started(2), { host: [2, 2], b: [N - 1, N - 1] });
  s = ok(s, { type: 'horse', to: [2, 6] }, 'host');
  s = ok(s, { type: 'move', to: [N - 2, N - 1] }, 'b');
  assert.match(skillBlocker(s, 'host', 'horse'), /1 turn/);
  assert.match(err(s, { type: 'horse', to: [2, 2] }, 'host'), /Horse ready in 1 turn/);
  s = ok(s, { type: 'move', to: [2, 7] }, 'host');
  s = ok(s, { type: 'move', to: [N - 1, N - 1] }, 'b');
  assert.equal(skillBlocker(s, 'host', 'horse'), null);
  s = ok(s, { type: 'horse', to: [2, 2] }, 'host');

  let r = place(started(2, { mode: Mode.REALTIME, cooldown: 1 }), { host: [2, 2], b: [N - 1, N - 1] });
  r = ok(r, { type: 'horse', to: [2, 6] }, 'host', 0);
  assert.match(err(r, { type: 'horse', to: [2, 2] }, 'host', 1000), /recharging/);
  r = ok(r, { type: 'move', to: [2, 7] }, 'host', 1000);
  r = ok(r, { type: 'horse', to: [2, 2] }, 'host', 2000);
});

test('heal cooldown grows with each use: 5, 7, 10, 14, 19, … (base 4 + n(n+1)/2)', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(healCooldownTurns), [5, 7, 10, 14, 19, 25]);
  // In play: 2nd heal recharges for 7 turns
  let s = started(2);
  const P2 = (id) => s.players.find((p) => p.id === id);
  P2('host').hp = 1;
  P2('host').healsUsed = 1; // one heal already used this game
  s = ok(s, { type: 'heal' }, 'host');
  assert.equal(s.players.find((p) => p.id === 'host').skillTurns.heal, 7);
  // Real-time: (turns + 1) cooldowns, like the other skills
  let r = started(2, { mode: Mode.REALTIME, cooldown: 1 });
  r.players.find((p) => p.id === 'host').hp = 1;
  r = ok(r, { type: 'heal' }, 'host', 0);
  assert.equal(r.players.find((p) => p.id === 'host').skillReadyAt.heal, 6000);
});
