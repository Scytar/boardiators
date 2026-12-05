import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createGameServer } from '../server/index.js';
import { VERSION } from '../src/version.js';

// The real server on a real socket (port 0 = any free one), with Node's built-in WebSocket client.
const server = createGameServer({ port: 0, log: () => {} });
const port = await server.listen();
after(() => server.close());

const open = (room, name = 'Ana', version = VERSION) =>
  new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`);
    const msgs = [];
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', version, name, room }));
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
    resolve({ ws, msgs });
  });
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));

test('create, join, and see each other', async () => {
  const a = await open('new');
  await wait();
  const code = a.msgs.find((m) => m.t === 'welcome').code;
  const b = await open(code, 'Bo');
  await wait();
  assert.deepEqual(a.msgs.at(-1).state.players.map((p) => p.name), ['Ana', 'Bo']);
  assert.equal(a.msgs.at(-1).state.hostId, a.msgs.find((m) => m.t === 'welcome').playerId);
  a.ws.close(); b.ws.close();
});

test('wrong version and unknown rooms are rejected', async () => {
  const old = await open('new', 'X', '0.1.0');
  const nope = await open('ZZZZZ');
  await wait();
  assert.match(old.msgs[0].message, /Reload/);
  assert.equal(nope.msgs[0].message, 'Room not found');
});

test('/health answers, private files are not served', async () => {
  const h = await (await fetch(`http://localhost:${port}/health`)).json();
  assert.equal(h.version, VERSION);
  assert.equal((await fetch(`http://localhost:${port}/server/index.js`)).status, 403);
  assert.equal((await fetch(`http://localhost:${port}/certs/key.pem`)).status, 403);
  assert.equal((await fetch(`http://localhost:${port}/index.html`)).status, 200);
});

test('garbage and flooding close the socket instead of hurting the server', async () => {
  const c = await open('new');
  await wait();
  c.ws.send('this is not json');
  await wait();
  assert.notEqual(c.ws.readyState, WebSocket.OPEN);
  const d = await open('new');
  await wait();
  for (let i = 0; i < 1500; i++) d.ws.send(JSON.stringify({ t: 'ping', c: i }));
  await wait(300);
  assert.notEqual(d.ws.readyState, WebSocket.OPEN);
  assert.equal((await fetch(`http://localhost:${port}/health`)).status, 200); // still up
});

test('an oversized message is refused', async () => {
  const e = await open('new');
  await wait();
  e.ws.send('x'.repeat(40_000));
  await wait();
  assert.notEqual(e.ws.readyState, WebSocket.OPEN);
});
