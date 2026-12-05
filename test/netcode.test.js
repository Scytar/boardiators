import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { world, closeWorlds } from './net-helpers.js';

afterEach(closeWorlds);
import { QUEUE_CAP } from '../src/arena/authority.js';
import { encodeInput, decodeInput } from '../src/arena/inputcodec.js';
import { PHYS } from '../src/arena/sim.js';

async function twoPlayers(opts = {}) {
  const w = world();
  const a = await w.client('Ana', { latency: opts.latencyA ?? 0, jitter: opts.jitter ?? 0 });
  const code = a.session.roomCode;
  const b = await w.client('Bo', { room: code, latency: opts.latencyB ?? 0, jitter: opts.jitter ?? 0 });
  b.session.dispatch({ type: 'ready', ready: true });
  await w.run(300);
  a.session.dispatch({ type: 'start' });
  await w.run(400); // the 'playing' state reaches everyone (the app starts the arena when it does)
  w.startMatch(a);
  w.startMatch(b);
  const room = w.room();
  await w.run(4000); // countdown
  return { w, a, b, room };
}

test('input codec round-trips every field', () => {
  for (const x of [-1, 0, 1]) for (const dash of [0, -1, 1, 'facing']) {
    const i = { x, down: x === 1, jumpHeld: x === 0, jump: true, dash, attack: dash === 1, attackHeld: true, taunt: x === -1 };
    assert.deepEqual(decodeInput(encodeInput(i)), i);
  }
  assert.deepEqual(decodeInput('garbage'), decodeInput(0)); // junk never throws
});

test('the server runs the match: a client only sends inputs', async () => {
  const { w, a, room } = await twoPlayers();
  assert.equal(room.state.phase, 'playing');
  const x0 = room.authority.fighters.get(a.session.myId).f.x;
  a.ctl.x = 1;
  await w.run(1000);
  const x1 = room.authority.fighters.get(a.session.myId).f.x;
  assert.ok(x1 - x0 > PHYS.walkSpeed * 0.5, `moved ${x1 - x0}`);
});

test('prediction matches the server: walking under 120 ms ping never shows a correction', async () => {
  const { w, a, room } = await twoPlayers({ latencyA: 60 });
  a.ctl.x = 1;
  let worst = 0;
  for (let i = 0; i < 40; i++) {
    await w.run(50);
    if (i === 10) a.ctl.x = -1;
    if (i === 25) { a.ctl.x = 1; a.ctl.jump = true; }
    const shown = a.match.view().find((v) => v.local).f;
    const mine = a.match.me();
    worst = Math.max(worst, Math.abs(shown.x - mine.x));
  }
  assert.ok(worst < 1, `visual offset stayed ${worst}`);
  // and the predicted fighter is where the server will be once it has caught up
  a.ctl.x = 0;
  await w.run(600);
  const srv = room.authority.fighters.get(a.session.myId).f;
  assert.ok(Math.abs(a.match.me().x - srv.x) < 2, `client ${a.match.me().x} server ${srv.x}`);
});

test('sending frames faster than real time does not make you faster', async () => {
  const { w, a, b, room } = await twoPlayers();
  const id = b.session.myId;
  const x0 = room.authority.fighters.get(id).f.x;
  let seq = 100000;
  for (let i = 0; i < 60; i++) { // 1 s of wall time, 10 s worth of frames
    const frames = [];
    for (let k = 0; k < 10; k++) frames.push([++seq, encodeInput({ x: 1 })]);
    b.session.sendInputs(frames);
    await w.run(17);
  }
  const moved = room.authority.fighters.get(id).f.x - x0;
  assert.ok(moved < PHYS.walkSpeed * 1.6, `moved ${moved} px in ~1 s`);
  assert.ok(room.authority.fighters.get(id).queue.length <= QUEUE_CAP);
});

test('clients cannot issue referee actions or hit people', async () => {
  const { w, a, b, room } = await twoPlayers();
  const hp = room.state.players.find((p) => p.id === b.session.myId).hp;
  a.session.dispatch({ type: 'hit', by: a.session.myId, victim: b.session.myId, dir: 1, dmg: 99 });
  a.session.dispatch({ type: 'fall', victim: b.session.myId });
  await w.run(100);
  assert.equal(room.state.players.find((p) => p.id === b.session.myId).hp, hp);
});

test('a swing that connects on the attacker\'s screen counts (lag compensation), and the victim loses health', async () => {
  const { w, a, b, room } = await twoPlayers({ latencyA: 80, latencyB: 80 });
  const A = room.authority.fighters.get(a.session.myId);
  const B = room.authority.fighters.get(b.session.myId);
  // stand next to each other
  Object.assign(B.f, { x: A.f.x + 60 });
  await w.run(300);
  a.ctl.x = 1;
  a.ctl.attack = true;
  await w.run(900);
  const victim = room.state.players.find((p) => p.id === b.session.myId);
  assert.ok(victim.hp < victim.maxHp, `hp ${victim.hp}/${victim.maxHp}`);
});

test('the host leaves: the room survives and someone else takes over', async () => {
  const w = world();
  const a = await w.client('Ana');
  const b = await w.client('Bo', { room: a.session.roomCode });
  await w.run(200);
  assert.equal(a.session.isHost, true);
  a.session.leave();
  await w.run(200);
  assert.equal(b.session.state.hostId, b.session.myId);
  assert.equal(b.session.isHost, true);
  b.session.dispatch({ type: 'addBot' });
  await w.run(100);
  assert.equal(b.session.state.players.length, 2);
});

test('wrong version, unknown room and full rooms are turned away', async () => {
  const w = world();
  await assert.rejects(w.client('X', { room: 'ZZZZZ' }), /Room not found/);
  const a = await w.client('Ana');
  for (let i = 0; i < 3; i++) await w.client(`P${i}`, { room: a.session.roomCode });
  await assert.rejects(w.client('Late', { room: a.session.roomCode }), /full/i);
});

test('quick join: a public room with a free place, the fullest first; private, full, running and empty rooms are skipped', async () => {
  const w = world();
  const code = (c) => c.session.roomCode;
  const a = await w.client('Ana'); // room A: public, 1 player
  const b = await w.client('Bo'); // room B: public, 1 player
  const c = await w.client('Cy', { room: code(b) }); // room B now has 2
  const q1 = await w.client('Quick1', { room: 'quick' });
  assert.equal(code(q1), code(b), 'joins the fullest public room');
  void a;

  // private: the host flips the switch; Quick join no longer finds it (the code still works)
  b.session.dispatch({ type: 'settings', patch: { private: true } });
  await w.run(100);
  assert.equal(c.session.state.settings.private, true);
  assert.equal(c.session.state.players.every((p) => p.ready === false || p.bot), true, 'visibility is not a rule: nobody is un-readied by it');
  const q2 = await w.client('Quick2', { room: 'quick' });
  assert.equal(code(q2), code(a), 'the private room is skipped');
  const byCode = await w.client('Friend', { room: code(b) }); // 4th player of B by code
  assert.equal(byCode.session.state.players.length, 4);

  // full room B and a running match are skipped; with nothing open a NEW public room is made
  b.session.dispatch({ type: 'settings', patch: { private: false } });
  await w.run(100);
  const before = w.hub.rooms.size;
  const q3 = await w.client('Quick3', { room: 'quick' }); // A has 2 (Ana, Quick2): the only open room
  assert.equal(code(q3), code(a));
  const q4 = await w.client('Quick4', { room: 'quick' });
  assert.equal(code(q4), code(a));
  const q5 = await w.client('Quick5', { room: 'quick' }); // A is full now (4): nothing open
  assert.ok(![code(a), code(b)].includes(code(q5)));
  assert.equal(w.hub.rooms.size, before + 1);
  assert.equal(q5.session.isHost, true);
  assert.equal(q5.session.state.settings.private, false, 'new quick rooms are public');
});

test('only the host can change the privacy switch', async () => {
  const w = world();
  const a = await w.client('Ana');
  const b = await w.client('Bo', { room: a.session.roomCode });
  b.session.dispatch({ type: 'settings', patch: { private: true } });
  await w.run(50);
  assert.equal(a.session.state.settings.private, false);
});

import { pingQuality, describeConnection, STALL_MS } from '../src/netmonitor.js';

test('ping badge: quality bands, waiting, stall, and the measurements behind it', async () => {
  assert.deepEqual([20, 80, 150, 250, 900].map((ms) => pingQuality(ms).level), ['good', 'ok', 'fair', 'poor', 'bad']);
  assert.equal(describeConnection({ rtt: 0, jitter: 0, lastPongAt: 0 }, 1000).level, 'wait');
  assert.equal(describeConnection({ rtt: 40, jitter: 2, lastPongAt: 1000 }, 1500).text, '40 ms');
  assert.deepEqual(describeConnection({ rtt: 40, jitter: 2, lastPongAt: 1000 }, 1000 + STALL_MS + 1).text, 'no reply');

  // a real session over a 60 ms (each way) link measures ~120 ms, steady, and keeps answering
  const w = world();
  const a = await w.client('Ana', { latency: 60 });
  await w.run(4000);
  assert.ok(Math.abs(a.session.rtt - 120) < 15, `rtt ${a.session.rtt}`);
  assert.ok(a.session.jitter < 5, `jitter ${a.session.jitter}`);
  assert.equal(pingQuality(a.session.rtt).level, 'fair');
});
