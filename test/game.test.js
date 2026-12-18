// Run with: npm test   (or: node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, reduce, countdownLeft, Phase, RULES, COLORS } from '../src/game.js';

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
const P = (s, id) => s.players.find((p) => p.id === id);
const hit = (s, by, victim, dir = 1, now = 0) => ok(s, { type: 'hit', by, victim, dir }, 'host', now);

test('lobby: seats, cap at 4, host-only start, everyone at full health', () => {
  const s = lobby(4);
  assert.deepEqual(s.players.map((p) => p.seat), [0, 1, 2, 3]);
  assert.match(err(s, { type: 'join', name: 'e' }, 'e'), /full/);
  assert.match(err(lobby(1), { type: 'start' }, 'host'), /at least/);
  assert.match(err(allReady(lobby(2)), { type: 'start' }, 'b'), /host/);
  assert.match(err(lobby(2), { type: 'start' }, 'host'), /ready/);
  const g = started(4);
  assert.equal(g.phase, Phase.PLAYING);
  assert.equal(g.matchId, 1);
  assert.ok(g.players.every((p) => p.alive && p.hp === RULES.hpDefault * 10 && p.maxHp === p.hp && p.stats.health === p.hp), 'HP: 10 per heart');
});

test('state is never mutated in place', () => {
  const s = started(2);
  const before = JSON.stringify(s);
  hit(s, 'host', 'b');
  assert.equal(JSON.stringify(s), before);
});

test('hits: host-only referee, 1 damage, knockback direction recorded', () => {
  let s = started(2);
  assert.match(err(s, { type: 'hit', by: 'b', victim: 'host', dir: 1 }, 'b'), /host/);
  assert.match(err(s, { type: 'hit', by: 'host', victim: 'host', dir: 1 }, 'host'), /Invalid/);
  s = hit(s, 'b', 'host', -1);
  assert.equal(P(s, 'host').hp, RULES.hpDefault * 10 - 10);
  assert.deepEqual(s.lastHit, { seq: 1, by: 'b', victim: 'host', dir: -1, hp: RULES.hpDefault * 10 - 10, dmg: 10 });
  s = hit(s, 'b', 'host', 7);
  assert.equal(s.lastHit.seq, 2);
  assert.equal(s.lastHit.dir, 1, 'direction is normalised to ±1');
});

test('no hits during the countdown', () => {
  const s = ok(allReady(lobby(2)), { type: 'start' }, 'host', 0);
  assert.equal(countdownLeft(s, 1000), RULES.countdownMs - 1000);
  assert.match(err(s, { type: 'hit', by: 'b', victim: 'host', dir: 1 }, 'host', 1000), /Not started/);
  assert.ok(reduce(s, { type: 'hit', by: 'b', victim: 'host', dir: 1 }, 'host', RULES.countdownMs).state);
});

test('health hits 0 → eliminated; last one standing wins; restart resets', () => {
  let s = started(3, { maxHp: 2 });
  s = hit(s, 'host', 'b');
  s = ok(s, { type: 'hit', by: 'host', victim: 'b', dir: 1, knockdown: true }, 'host'); // (0 HP alone is only Fatal, see below)
  assert.equal(P(s, 'b').alive, false);
  assert.equal(s.phase, Phase.PLAYING);
  assert.match(err(s, { type: 'hit', by: 'b', victim: 'c', dir: 1 }, 'host'), /Invalid/, 'the dead cannot hit');
  s = hit(s, 'c', 'host');
  s = ok(s, { type: 'hit', by: 'c', victim: 'host', dir: 1, knockdown: true }, 'host');
  assert.equal(s.phase, Phase.OVER);
  assert.equal(s.winnerId, 'c');
  s = ok(s, { type: 'restart' }, 'host');
  assert.equal(s.phase, Phase.LOBBY);
  assert.ok(s.players.every((p) => p.alive && p.hp === 20 && (p.id === 'host' || !p.ready)));
});

test('leaving mid-match eliminates; the last one left wins', () => {
  let s = started(2);
  s = ok(s, { type: 'leave' }, 'b');
  assert.equal(P(s, 'b').connected, false);
  assert.equal(s.phase, Phase.OVER);
  assert.equal(s.winnerId, 'host');
});

test('settings: host-only, health clamped 1–10, changing it un-readies players', () => {
  let s = allReady(lobby(2));
  assert.match(err(s, { type: 'settings', patch: { maxHp: 3 } }, 'b'), /host/);
  s = ok(s, { type: 'settings', patch: { maxHp: 99 } }, 'host');
  assert.equal(s.settings.maxHp, RULES.hpMax);
  assert.equal(P(s, 'b').ready, false);
  assert.equal(P(s, 'b').hp, RULES.hpMax * 10);
  assert.equal(P(s, 'b').maxHp, RULES.hpMax * 10);
  s = ok(s, { type: 'settings', patch: { maxHp: 0 } }, 'host');
  assert.equal(s.settings.maxHp, RULES.hpMin);
  s = ok(allReady(s), { type: 'start' }, 'host');
  assert.match(err(s, { type: 'settings', patch: { maxHp: 4 } }, 'host'), /locked/);
});

test('bots: host adds/removes them in the lobby, always ready, two difficulties', () => {
  let s = lobby(1);
  assert.match(err(s, { type: 'addBot' }, 'b'), /host/);
  s = ok(s, { type: 'addBot' }, 'host');
  const bot = s.players.find((p) => p.bot);
  assert.equal(bot.id, 'bot-1');
  assert.ok(bot.ready && bot.name.startsWith('🤖'));
  s = ok(s, { type: 'botDifficulty', id: 'bot-1', difficulty: 'hard' }, 'host');
  assert.equal(P(s, 'bot-1').difficulty, 'hard');
  assert.match(err(s, { type: 'botDifficulty', id: 'bot-1', difficulty: 'evil' }, 'host'), /Unknown/);
  s = ok(s, { type: 'botWeapon', id: 'bot-1', weapon: 'bow' }, 'host'); // the host picks a bot's weapon in the lobby
  assert.equal(P(s, 'bot-1').weapon, 'bow');
  assert.match(err(s, { type: 'botWeapon', id: 'bot-1', weapon: 'hammer' }, 'host'), /Unknown weapon/);
  assert.match(err(s, { type: 'botWeapon', id: 'bot-1', weapon: 'axe' }, 'b'), /host/);
  s = ok(s, { type: 'start' }, 'host'); // host + a bot is enough
  assert.equal(s.phase, Phase.PLAYING);
  assert.match(err(s, { type: 'removeBot', id: 'bot-1' }, 'host'), /progress/);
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


test("'hit' with dmg: the special deals 1–3 (clamped)", async () => {
  const { createGame, reduce, RULES } = await import('../src/game.js');
  let s = createGame('h');
  const ok = (a, by = 'h', now = 0) => {
    const r = reduce(s, a, by, now);
    assert.ok(!r.error, r.error);
    s = r.state;
  };
  ok({ type: 'join', name: 'Hal' }, 'h');
  ok({ type: 'join', name: 'Bea' }, 'b');
  ok({ type: 'settings', patch: { maxHp: 10 } });
  ok({ type: 'ready', ready: true }, 'b');
  ok({ type: 'ready', ready: true }, 'h');
  ok({ type: 'start' });
  const t = s.startsAt + 1;
  const hpB = () => s.players.find((p) => p.id === 'b').hp;
  ok({ type: 'hit', by: 'h', victim: 'b', dir: 1, dmg: 20 }, 'h', t);
  assert.equal(hpB(), 80);
  ok({ type: 'hit', by: 'h', victim: 'b', dir: 1, dmg: 15, crit: true }, 'h', t);
  assert.equal(hpB(), 65);
  assert.deepEqual([s.lastHit.dmg, s.lastHit.crit], [15, true]);
  ok({ type: 'hit', by: 'h', victim: 'b', dir: 1 }, 'h', t);
  assert.equal(hpB(), 55, 'default: one heart');
  assert.equal(s.lastHit.crit, undefined);
  ok({ type: 'hit', by: 'h', victim: 'b', dir: 1, dmg: 30, kind: 'sweep' }, 'h', t);
  assert.equal(hpB(), 55, 'a sweep never damages');
  assert.equal(s.lastHit.kind, 'sweep');
  ok({ type: 'hit', by: 'h', victim: 'b', dir: 1, dmg: 20, kind: 'pin' }, 'h', t);
  assert.equal(hpB(), 35, 'the plunge: 2 hearts');
  assert.equal(s.lastHit.kind, 'pin');
  ok({ type: 'hit', by: 'h', victim: 'b', dir: 1, dmg: 1e9 }, 'h', t);
  assert.equal(hpB(), 0, 'absurd damage is capped, and kills');
  assert.ok(RULES);
});

test('Fatal: 0 HP is not death; no regen; regular hits do not kill; a knockdown or a fall does', () => {
  let s = started(3, { maxHp: 2 });
  s = hit(s, 'host', 'b');
  s = hit(s, 'host', 'b');
  assert.equal(P(s, 'b').alive, true, 'still standing');
  assert.equal(P(s, 'b').fatal, true);
  assert.equal(P(s, 'b').hp, 0);
  assert.equal(s.lastHit.fatal, true);
  P(s, 'b').stats.healthRegen = 5;
  const r = ok(s, { type: 'regen' }, 'host', RULES.countdownMs);
  assert.equal(P(r, 'b').hp, 0, 'no regeneration while Fatal');
  s = hit(s, 'host', 'b');
  assert.equal(P(s, 'b').alive, true, 'a regular hit does not kill a Fatal player');
  const kd = ok(s, { type: 'hit', by: 'host', victim: 'b', dir: 1, knockdown: true }, 'host');
  assert.equal(P(kd, 'b').alive, false, 'a knockdown does');
  assert.equal(kd.lastHit.kill, true);
  const fell = ok(s, { type: 'fall', victim: 'b' }, 'host');
  assert.equal(P(fell, 'b').alive, false, 'so does the abyss');
  const blocked = ok(s, { type: 'hit', by: 'host', victim: 'b', dir: 1, kind: 'arrow', blocked: true, knockdown: true }, 'host');
  assert.equal(P(blocked, 'b').alive, true, 'a blocked arrow never knocks down');
  const sweep = ok(s, { type: 'hit', by: 'host', victim: 'b', dir: 1, kind: 'sweep' }, 'host');
  assert.equal(P(sweep, 'b').alive, false, 'a sweep is a knockdown');
});
