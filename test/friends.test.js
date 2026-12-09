import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createGameServer } from '../server/index.js';
import { VERSION } from '../src/version.js';

const server = createGameServer({ port: 0, log: () => {} });
const port = await server.listen();
after(() => server.close());
const base = `http://localhost:${port}`;
const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, body, token) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, ...(await r.json()) };
}
const signUp = async (name) => { // straight into the database: the HTTP sign-up is rate limited
  const u = server.db.signUp(name, `${name} password`);
  return { token: server.db.createSession(u.id), id: u.id, name };
};
/** The social socket of a signed-in player. */
function social(token) {
  const ws = new WebSocket(`ws://localhost:${port}/social`);
  const msgs = [];
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', token }));
  ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
  return { ws, msgs, last: (t) => msgs.filter((m) => m.t === t).at(-1) };
}
const room = (token, code = 'new') => new Promise((resolve) => {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const msgs = [];
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', version: VERSION, name: 'x', room: code, token }));
  ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
  resolve({ ws, msgs });
});
const act = (r, action) => r.ws.send(JSON.stringify({ t: 'action', action }));

test('requests: send, accept, mutual requests make friends, no self or duplicates, decline, remove', async () => {
  const [a, b, c] = [await signUp('Fax'), await signUp('Fbx'), await signUp('Fcx')];
  assert.equal((await api('POST', '/api/friends/request', { id: a.id }, a.token)).error, 'That is you');
  assert.equal((await api('POST', '/api/friends/request', { id: b.id }, a.token)).result, 'requested');
  assert.equal((await api('POST', '/api/friends/request', { id: b.id }, a.token)).error, 'Request already sent');
  const bs = await api('GET', '/api/friends', null, b.token);
  assert.deepEqual(bs.incoming.map((r) => r.name), ['Fax']);
  assert.equal((await api('GET', '/api/friends', null, a.token)).outgoing.length, 1);
  assert.equal((await api('POST', '/api/friends/accept', { id: a.id }, b.token)).ok, true);
  assert.deepEqual((await api('GET', '/api/friends', null, a.token)).friends.map((f) => f.name), ['Fbx']);
  assert.equal((await api('POST', '/api/friends/request', { id: a.id }, b.token)).error, 'Already friends');
  // both ask each other: friends at once
  await api('POST', '/api/friends/request', { id: c.id }, a.token);
  assert.equal((await api('POST', '/api/friends/request', { id: a.id }, c.token)).result, 'friends');
  // decline
  const d = await signUp('Fdx');
  await api('POST', '/api/friends/request', { id: d.id }, a.token);
  await api('POST', '/api/friends/decline', { id: a.id }, d.token);
  assert.equal((await api('GET', '/api/friends', null, d.token)).incoming.length, 0);
  // remove
  await api('POST', '/api/friends/remove', { id: b.id }, a.token);
  assert.deepEqual((await api('GET', '/api/friends', null, a.token)).friends.map((f) => f.name), ['Fcx']);
  assert.equal((await api('POST', '/api/friends/request', { id: 9999 }, a.token)).error, 'No such player');
  assert.equal((await api('GET', '/api/friends')).status, 404, 'needs a session');
});

test('profile: public data only, relation, search; strangers can not message', async () => {
  const a = await signUp('Pax');
  const b = await signUp('Pbx');
  const p = (await api('GET', `/api/users/${b.id}`, null, a.token)).profile;
  assert.equal(p.name, 'Pbx');
  assert.equal(p.relation, 'none');
  assert.equal(p.presence, 'offline');
  assert.deepEqual(Object.keys(p).sort(), ['id', 'lastSeen', 'level', 'matches', 'missions', 'name', 'picture', 'power', 'presence', 'relation', 'signedUp', 'username', 'wins', 'worn']);
  assert.equal(p.power, 100);
  assert.equal((await api('GET', `/api/users/${a.id}`, null, a.token)).profile.relation, 'self');
  assert.equal((await api('GET', '/api/users/99999', null, a.token)).status, 404);
  const found = (await api('GET', '/api/users?q=Pb', null, a.token)).users;
  assert.deepEqual(found.map((u) => u.name), ['Pbx']);
  assert.equal((await api('GET', '/api/users?q=P', null, a.token)).users.length, 0, 'at least two letters');
  assert.equal((await api('GET', `/api/dm/${b.id}`, null, a.token)).status, 403);
  assert.match((await api('POST', '/api/dm', { to: b.id, text: 'hi' }, a.token)).error, /only message friends/);
});

test('direct messages: stored, pushed live, unread counts until read, history', async () => {
  const a = await signUp('Max');
  const b = await signUp('Mbx');
  await api('POST', '/api/friends/request', { id: b.id }, a.token);
  await api('POST', '/api/friends/accept', { id: a.id }, b.token);
  const sb = social(b.token);
  await wait();
  assert.equal(sb.last('state').friends[0].presence, 'offline', 'Ma has no socket yet');
  await api('POST', '/api/dm', { to: b.id, text: '  hello   there ' }, a.token);
  await wait();
  const dm = sb.last('dm');
  assert.equal(dm.msg.body, 'hello there');
  assert.equal(dm.from.name, 'Max');
  // sent while the other is offline: waits in the history, counted as unread
  await api('POST', '/api/dm', { to: a.id, text: 'you there?' }, b.token);
  assert.equal((await api('GET', '/api/friends', null, a.token)).friends[0].unread, 1);
  const hist = await api('GET', `/api/dm/${b.id}`, null, a.token);
  assert.deepEqual(hist.messages.map((m) => m.body), ['hello there', 'you there?']);
  const all = await api('GET', '/api/dm', null, a.token);
  assert.deepEqual(all.messages.map((m) => [m.body, m.name]), [['hello there', all.messages[0].name], ['you there?', all.messages[0].name]], 'the all-messages chat survives reloads');
  assert.equal((await api('GET', '/api/friends', null, a.token)).friends[0].unread, 0, 'reading clears it');
  assert.equal((await api('POST', '/api/dm', { to: b.id, text: '   ' }, a.token)).error, 'Empty message');
  assert.equal((await api('POST', '/api/dm', { to: b.id, text: 'x'.repeat(900) }, a.token)).message.body.length, 500);
  sb.ws.close();
});

test('presence: online, in a lobby, playing, offline with last seen; friends are told', async () => {
  const a = await signUp('Rax');
  const b = await signUp('Rbx');
  await api('POST', '/api/friends/request', { id: b.id }, a.token);
  await api('POST', '/api/friends/accept', { id: a.id }, b.token);
  const sa = social(a.token);
  await wait();
  const sb = social(b.token);
  await wait();
  assert.equal(sa.last('presence').presence, 'online');
  assert.equal(sb.last('state').friends[0].presence, 'online');
  const r = await room(b.token);
  await wait();
  assert.equal(sa.last('presence').presence, 'lobby');
  const code = r.msgs.find((m) => m.t === 'welcome').code;
  const r2 = await room(a.token, code);
  await wait();
  act(r2, { type: 'ready', ready: true });
  act(r, { type: 'start' });
  await wait(300);
  assert.equal(sb.last('presence').presence, 'playing');
  r.ws.close();
  r2.ws.close();
  await wait();
  assert.equal(sa.last('presence').presence, 'online');
  sb.ws.close();
  await wait();
  const gone = sa.last('presence');
  assert.equal(gone.presence, 'offline');
  assert.ok(gone.lastSeen > 0);
  const f = (await api('GET', '/api/friends', null, a.token)).friends[0];
  assert.equal(f.presence, 'offline');
  assert.ok(f.lastSeen > 0, 'remembered for later');
  sa.ws.close();
});

test('invites: only to online friends, from inside your room; kept until offline; dismiss; replaced by a new one', async () => {
  const a = await signUp('Iax');
  const b = await signUp('Ibx');
  const c = await signUp('Icx');
  await api('POST', '/api/friends/request', { id: b.id }, a.token);
  await api('POST', '/api/friends/accept', { id: a.id }, b.token);
  const r = await room(a.token);
  await wait();
  const code = r.msgs.find((m) => m.t === 'welcome').code;
  assert.match((await api('POST', '/api/invite', { to: b.id, code }, a.token)).error, /offline/);
  assert.match((await api('POST', '/api/invite', { to: c.id, code }, a.token)).error, /only invite friends/);
  const sb = social(b.token);
  await wait();
  assert.match((await api('POST', '/api/invite', { to: b.id, code: 'ZZZZZ' }, a.token)).error, /not in that room/);
  assert.equal((await api('POST', '/api/invite', { to: b.id, code }, a.token)).invite.code, code);
  await wait();
  assert.equal(sb.last('invite').invite.from.name, 'Iax');
  await api('POST', '/api/invite', { to: b.id, code }, a.token);
  assert.equal((await api('GET', '/api/friends', null, b.token)).invites.length, 1, 'the new one replaced the old');
  // a second page of the same player sees it too, and it survives while they are online
  const sb2 = social(b.token);
  await wait();
  assert.equal(sb2.last('state').invites.length, 1);
  sb2.ws.close();
  await wait();
  assert.equal((await api('GET', '/api/friends', null, b.token)).invites.length, 1);
  const id = sb.last('invite').invite.id;
  await api('POST', '/api/invite/dismiss', { id }, b.token);
  assert.equal((await api('GET', '/api/friends', null, b.token)).invites.length, 0);
  await api('POST', '/api/invite', { to: b.id, code }, a.token);
  sb.ws.close();
  await wait();
  const sb3 = social(b.token);
  await wait();
  assert.equal(sb3.last('state').invites.length, 0, 'invitations do not outlive the session');
  r.ws.close();
  sb3.ws.close();
});

test('the win/loss record counts finished PvP matches', async () => {
  const a = await signUp('Wax');
  const b = await signUp('Wbx');
  const ra = await room(a.token);
  await wait();
  const code = ra.msgs.find((m) => m.t === 'welcome').code;
  const rb = await room(b.token, code);
  await wait();
  act(rb, { type: 'ready', ready: true });
  act(ra, { type: 'start' });
  await wait(300);
  ra.ws.close(); // the host leaves mid-match: the other one wins
  await wait(300);
  const pa = (await api('GET', `/api/users/${a.id}`, null, b.token)).profile;
  const pb = (await api('GET', `/api/users/${b.id}`, null, a.token)).profile;
  assert.equal(pb.matches, 1);
  assert.equal(pb.wins, 1);
  assert.equal(pa.matches, 1);
  assert.equal(pa.wins, 0);
  rb.ws.close();
});

test('blocking: ends the friendship, hides from search, stops requests and messages, can be undone', async () => {
  const a = await signUp('Bla');
  const b = await signUp('Blb');
  await api('POST', '/api/friends/request', { id: b.id }, a.token);
  await api('POST', '/api/friends/accept', { id: a.id }, b.token);
  assert.equal((await api('POST', '/api/block', { id: b.id }, a.token)).ok, true);
  const mine = await api('GET', '/api/friends', null, a.token);
  assert.equal(mine.friends.length, 0);
  assert.deepEqual(mine.blocked.map((u) => u.name), ['Blb']);
  assert.equal((await api('GET', '/api/friends', null, b.token)).friends.length, 0, 'they lose the friendship too');
  assert.equal((await api('GET', `/api/users/${b.id}`, null, a.token)).profile.relation, 'blocked');
  assert.equal((await api('GET', '/api/users?q=Blb', null, a.token)).users.length, 0, 'not in my search');
  assert.equal((await api('GET', '/api/users?q=Bla', null, b.token)).users.length, 0, 'nor am I in theirs');
  assert.match((await api('POST', '/api/friends/request', { id: a.id }, b.token)).error, /not accepting/);
  assert.match((await api('POST', '/api/friends/request', { id: b.id }, a.token)).error, /blocked/);
  assert.match((await api('POST', '/api/dm', { to: a.id, text: 'hey' }, b.token)).error, /only message friends/);
  await api('POST', '/api/unblock', { id: b.id }, a.token);
  assert.equal((await api('GET', '/api/friends', null, a.token)).blocked.length, 0);
  assert.equal((await api('POST', '/api/friends/request', { id: b.id }, a.token)).result, 'requested');
});

test('a friend in a public lobby can be joined; private or running rooms are not offered; profiles carry the account id in the room', async () => {
  const a = await signUp('Jna');
  const b = await signUp('Jnb');
  await api('POST', '/api/friends/request', { id: b.id }, a.token);
  await api('POST', '/api/friends/accept', { id: a.id }, b.token);
  const sb = social(b.token);
  await wait();
  const r = await room(a.token);
  await wait();
  const code = r.msgs.find((m) => m.t === 'welcome').code;
  assert.equal(sb.last('presence').room, code, 'offered to the friend');
  assert.equal((await api('GET', '/api/friends', null, b.token)).friends[0].room, code);
  assert.equal(r.msgs.findLast((m) => m.t === 'state').state.players[0].uid, a.id, 'players carry their account id');
  act(r, { type: 'settings', patch: { private: true } });
  await wait();
  assert.equal(sb.last('presence').room, null, 'private: not offered');
  act(r, { type: 'settings', patch: { private: false } });
  await wait();
  assert.equal(sb.last('presence').room, code);
  r.ws.close();
  sb.ws.close();
});

test('deleting an account removes its friendships, messages and requests, and tells its friends', async () => {
  const a = await signUp('Dla');
  const b = await signUp('Dlb');
  await api('POST', '/api/friends/request', { id: b.id }, a.token);
  await api('POST', '/api/friends/accept', { id: a.id }, b.token);
  await api('POST', '/api/dm', { to: b.id, text: 'bye' }, a.token);
  const sb = social(b.token);
  await wait();
  assert.equal(sb.last('state').friends.length, 1);
  assert.equal((await api('DELETE', '/api/me', null, a.token)).ok, true);
  await wait();
  assert.equal(sb.last('state').friends.length, 0, 'the friend list updates live');
  assert.equal((await api('GET', '/api/friends', null, b.token)).friends.length, 0);
  assert.equal((await api('GET', `/api/dm/${a.id}`, null, b.token)).status, 403);
  sb.ws.close();
});
