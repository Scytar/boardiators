import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { world, closeWorlds } from './net-helpers.js';
import { createGame, reduce, capacityFor, spawnSlot, won, Phase } from '../src/game.js';
import { MAPS } from '../src/arena/maps.js';
import { setMap, spawnFighter } from '../src/arena/sim.js';

afterEach(closeWorlds);

function lobby(n, patch = {}) {
  let s = createGame('p1');
  const act = (a, who = 'p1', now = 0) => {
    const r = reduce(s, a, who, now);
    if (r.error) return r.error;
    s = r.state;
    return null;
  };
  assert.equal(act({ type: 'join', name: 'P1' }, 'p1'), null);
  assert.equal(act({ type: 'settings', patch: { mode: 'clash', ...patch } }), null);
  for (let i = 2; i <= n; i++) assert.equal(act({ type: 'join', name: `P${i}` }, `p${i}`), null);
  return { get s() { return s; }, act };
}

test('Team Clash: the room holds 2 × the team size; teams are balanced when the mode is chosen', () => {
  const L = lobby(4);
  assert.equal(capacityFor(L.s), 6);
  assert.deepEqual(L.s.players.map((p) => p.team), ['a', 'b', 'a', 'b']);
  assert.equal(L.act({ type: 'settings', patch: { teamSize: 2 } }), null);
  assert.equal(capacityFor(L.s), 4);
  assert.equal(L.act({ type: 'join', name: 'X' }, 'p9'), 'Room is full');
  assert.match(L.act({ type: 'settings', patch: { teamSize: 4 } }), /2v2 or 3v3/);
  assert.equal(L.act({ type: 'settings', patch: { mode: 'arena' } }), null);
  assert.equal(capacityFor(L.s), 4);
  assert.ok(L.s.players.every((p) => !('team' in p)), 'teams only exist in Team Clash');
});

test('Team Clash: 6 can join a 3v3; shrinking the teams or leaving the mode with too many players is refused', () => {
  const L = lobby(5);
  assert.equal(L.act({ type: 'join', name: 'P6' }, 'p6'), null);
  assert.equal(L.s.players.length, 6);
  assert.match(L.act({ type: 'settings', patch: { teamSize: 2 } }), /Too many players/);
  assert.match(L.act({ type: 'settings', patch: { mode: 'arena' } }), /Too many players/);
});

test('Team Clash: players switch teams by themselves while the other team has room', () => {
  const L = lobby(4, { teamSize: 2 }); // red: p1 p3, blue: p2 p4 (both full)
  assert.equal(L.act({ type: 'setTeam', team: 'b' }), 'Team Yellow is full');
  assert.equal(L.act({ type: 'setTeam', team: 'a' }), null, 'already there: nothing to do');
  L.act({ type: 'leave' }, 'p4');
  assert.equal(L.act({ type: 'setTeam', team: 'b' }), null);
  assert.equal(L.s.players.find((p) => p.id === 'p1').team, 'b');
  assert.equal(L.act({ type: 'setTeam', team: 'a', id: 'p2' }, 'p1'), 'You can only move yourself', 'not other humans');
  assert.equal(L.act({ type: 'setTeam', team: 'x' }), 'Unknown team');
});

test('Team Clash: the host can move a bot; a match needs players on both teams', () => {
  const L = lobby(1, { teamSize: 2 });
  L.act({ type: 'addBot' });
  const bot = L.s.players.find((p) => p.bot);
  assert.equal(bot.team, 'b', 'bots fill the smaller team');
  assert.equal(L.act({ type: 'setTeam', team: 'a', id: bot.id }, 'p1'), null);
  assert.equal(L.s.players.every((p) => p.team === 'a'), true);
  assert.equal(L.act({ type: 'start' }), 'Each team needs at least one player');
  assert.equal(L.act({ type: 'setTeam', team: 'b', id: bot.id }, 'p1'), null);
  assert.equal(L.act({ type: 'start' }), null);
});

test('Team Clash: no friendly fire; the match ends when a whole team is down; the winners win', () => {
  const L = lobby(4, { teamSize: 2 }); // red p1 p3, blue p2 p4
  for (const p of L.s.players) p.ready = true;
  for (const id of ['p2', 'p3', 'p4']) L.act({ type: 'ready', ready: true }, id);
  assert.equal(L.act({ type: 'start' }), null);
  const now = 10_000;
  assert.equal(L.act({ type: 'hit', by: 'p1', victim: 'p3', dir: 1, dmg: 10 }, 'p1', now), 'No friendly fire');
  assert.equal(L.act({ type: 'hit', by: 'p1', victim: 'p2', dir: 1, dmg: 9999, knockdown: true }, 'p1', now), null);
  assert.equal(L.s.phase, Phase.PLAYING, 'one blue is still up');
  assert.equal(L.act({ type: 'hit', by: 'p3', victim: 'p4', dir: 1, dmg: 9999, knockdown: true }, 'p1', now), null);
  assert.equal(L.s.phase, Phase.OVER);
  assert.equal(L.s.winnerTeam, 'a');
  assert.deepEqual(['p1', 'p2', 'p3', 'p4'].map((id) => won(L.s, id)), [true, false, true, false]);
  assert.equal(L.act({ type: 'restart' }), null);
  assert.equal(L.s.winnerTeam, null);
});

test('Team Clash: a player who leaves mid-match counts as down', () => {
  const L = lobby(2, { teamSize: 2 }); // red p1, blue p2
  L.act({ type: 'ready', ready: true }, 'p2');
  L.act({ type: 'start' });
  L.act({ type: 'leave' }, 'p2');
  assert.equal(L.s.phase, Phase.OVER);
  assert.equal(L.s.winnerTeam, 'a');
});

test('Team Clash: teams start on opposite sides, in a row, on solid ground', () => {
  for (const id of ['colosseum', 'ruined-colosseum', 'holy-mountains']) {
    setMap(id);
    const L = lobby(6, { teamSize: 3, map: id });
    const xs = { a: [], b: [] };
    for (const p of L.s.players) {
      const slot = spawnSlot(L.s, p.id);
      assert.ok(slot, p.id);
      const f = spawnFighter(p.id, p.seat, slot);
      xs[slot.team].push(f.x);
      assert.equal(f.facing, slot.team === 'a' ? 1 : -1, 'facing the middle');
    }
    assert.equal(new Set(xs.a).size, 3, `${id}: three distinct spots for red`);
    assert.equal(new Set(xs.b).size, 3, `${id}: three distinct spots for blue`);
    assert.ok(Math.max(...xs.a) < Math.min(...xs.b), `${id}: red left of blue`);
  }
  setMap('colosseum');
});

test('a full 2v2 with bots plays out on the server; allies never hurt each other', async () => {
  const w = world({ seed: 11 });
  const a = await w.client('Ana');
  a.session.dispatch({ type: 'settings', patch: { mode: 'clash', teamSize: 2 } });
  for (let i = 0; i < 3; i++) a.session.dispatch({ type: 'addBot' });
  await w.run(50);
  const room = () => w.room();
  assert.deepEqual(room().state.players.map((p) => p.team).sort(), ['a', 'a', 'b', 'b']);
  a.session.dispatch({ type: 'start' });
  await w.run(100);
  assert.equal(room().state.phase, 'playing');
  const log = [];
  for (let t = 0; t < 400_000 && room().state.phase !== 'over'; t += 50) {
    await w.run(50);
    for (const line of room().state.log) if (!log.includes(line)) log.push(line);
  }
  assert.equal(room().state.phase, 'over', 'somebody wins');
  assert.ok(['a', 'b'].includes(room().state.winnerTeam) || room().state.winnerTeam === null);
  const team = (name) => room().state.players.find((p) => p.name === name)?.team;
  for (const line of log) {
    const m = line.match(/^(.+?) (?:hit|slew|skewered|swept) (.+?)(?: for| off|!|$)/);
    if (m && team(m[1]) && team(m[2])) assert.notEqual(team(m[1]), team(m[2]), `friendly fire: ${line}`);
  }
});
