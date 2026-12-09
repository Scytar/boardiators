// Friends, direct messages and invitations on the client.
//
// One WebSocket to the server's /social path per signed-in page keeps the friend list live
// (presence, requests, messages, invitations); the actions themselves go over REST with the
// login token. Guests have no friends: connect() simply does nothing for them.
//
//   const social = createSocial({ base, wsUrl, token: () => account.token });
//   social.onChange = () => …           // the list, requests or invitations changed
//   social.onMessage = (msg, friend, mine) => …   // a direct message arrived (or was sent from another tab)
//   social.onNotice = (notice) => …     // someone asked to be your friend / accepted
//   social.onInvite = (invite) => …     // someone invited you to their room
//   social.connect(); social.disconnect();

import { PRESENCE_LABEL } from './social-format.js';

const PING_MS = 25_000;

export function createSocial({ base, wsUrl, token, WebSocketImpl = globalThis.WebSocket }) {
  const s = {
    me: null,
    friends: [],
    incoming: [],
    outgoing: [],
    blocked: [],
    invites: [],
    feed: [], // direct messages seen on this page, oldest first: { id, from, to, body, at, name }
    connected: false,
    onChange: () => {},
    onGreet: () => {},
    onMessage: () => {},
    onNotice: () => {},
    onInvite: () => {},
  };
  let ws = null;
  let want = false;
  let greeted = false;
  let retry = 0;
  let timers = [];

  async function call(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${token()}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    return data;
  }

  const adopt = (m) => {
    s.me = m.me;
    s.friends = m.friends;
    s.incoming = m.incoming;
    s.outgoing = m.outgoing;
    s.blocked = m.blocked ?? [];
    s.invites = m.invites;
    if (!greeted) loadFeed();
    if (!greeted) { // first list of this connection: remind about whatever piled up while offline
      greeted = true;
      const unread = s.unread();
      s.onGreet({ requests: s.incoming.length, unread, invites: s.invites.length });
    }
    s.onChange();
  };

  // The "All messages" chat is kept on the server: reload it on every sign-in / reconnect, on every page.
  function loadFeed() {
    call('GET', '/api/dm?limit=150').then((r) => {
      const seen = new Set(r.messages.map((x) => x.id));
      s.feed = r.messages.concat(s.feed.filter((x) => !seen.has(x.id))).sort((a, b) => a.id - b.id);
      s.onChange();
    }).catch(() => {});
  }
  s.friend = (id) => s.friends.find((f) => f.id === id) ?? null;
  s.isBlocked = (uid) => s.blocked.some((u) => u.id === uid);
  s.unread = () => s.friends.reduce((n, f) => n + f.unread, 0);
  /** Friends who are somewhere online (not offline). */
  s.online = () => s.friends.filter((f) => f.presence !== 'offline');
  /** Does anything need the player's attention? (drives the highlight on the Friends button) */
  s.attention = () => s.invites.length + s.incoming.length + s.unread();

  function handle(m) {
    if (m.t === 'state') return adopt(m);
    if (m.t === 'presence') {
      const f = s.friend(m.id);
      if (f) {
        f.presence = m.presence;
        f.room = m.room ?? null;
        if (m.lastSeen) f.lastSeen = m.lastSeen;
        s.onChange();
      }
    } else if (m.t === 'dm') {
      const mine = m.msg.from === s.me;
      const other = s.friend(mine ? m.msg.to : m.msg.from);
      s.feed.push({ ...m.msg, name: m.from?.name ?? other?.name ?? '?' });
      if (s.feed.length > 300) s.feed.shift();
      if (!mine && other) other.unread++;
      s.onMessage(m.msg, other, mine);
      s.onChange();
    } else if (m.t === 'invite') {
      s.invites = [...s.invites.filter((i) => i.from.id !== m.invite.from.id), m.invite];
      s.onInvite(m.invite);
      s.onChange();
    } else if (m.t === 'notice') s.onNotice(m);
  }

  function open() {
    if (!want || !token() || !wsUrl) return;
    ws = new WebSocketImpl(wsUrl);
    ws.onopen = () => {
      retry = 0;
      ws.send(JSON.stringify({ t: 'hello', token: token() }));
      timers.push(setInterval(() => ws?.readyState === 1 && ws.send(JSON.stringify({ t: 'ping' })), PING_MS));
    };
    ws.onmessage = (e) => {
      s.connected = true;
      try { handle(JSON.parse(e.data)); } catch { /* ignore a bad frame */ }
    };
    ws.onclose = () => {
      timers.forEach(clearInterval);
      timers = [];
      ws = null;
      if (s.connected) { s.connected = false; s.onChange(); }
      if (want) timers.push(setTimeout(open, Math.min(30_000, 1000 * 2 ** retry++)));
    };
  }

  s.connect = () => {
    want = true;
    if (!ws) open();
  };
  s.disconnect = () => {
    want = false;
    greeted = false;
    timers.forEach((t) => { clearInterval(t); clearTimeout(t); });
    timers = [];
    ws?.close();
    ws = null;
    Object.assign(s, { me: null, friends: [], incoming: [], outgoing: [], blocked: [], invites: [], feed: [], connected: false });
    s.onChange();
  };

  // ---- actions (the socket pushes the new lists back) ----
  s.search = (q) => call('GET', `/api/users?q=${encodeURIComponent(q)}`).then((r) => r.users);
  s.profile = (id) => call('GET', `/api/users/${id}`).then((r) => r.profile);
  s.request = (id) => call('POST', '/api/friends/request', { id });
  s.accept = (id) => call('POST', '/api/friends/accept', { id });
  s.decline = (id) => call('POST', '/api/friends/decline', { id });
  s.block = (id) => call('POST', '/api/block', { id });
  s.unblock = (id) => call('POST', '/api/unblock', { id });
  s.remove = (id) => call('POST', '/api/friends/remove', { id });
  s.history = (id, before) => call('GET', `/api/dm/${id}${before ? `?before=${before}` : ''}`).then((r) => r.messages);
  s.send = (to, text) => call('POST', '/api/dm', { to, text }).then((r) => r.message);
  s.read = (id) => { const f = s.friend(id); if (f) f.unread = 0; return call('POST', '/api/dm/read', { id }); };
  s.invite = (to, code) => call('POST', '/api/invite', { to, code }).then((r) => r.invite);
  s.dismiss = (id) => { s.invites = s.invites.filter((i) => i.id !== id); s.onChange(); return call('POST', '/api/invite/dismiss', { id }); };

  /**
   * Understand a typed line. "/Name hello there" is a direct message to the friend called Name
   * (several-word names work: the longest name that fits wins). Returns { friend, text } or { error }.
   */
  s.parseCommand = (line) => {
    const m = /^\/(\S.*)$/.exec(line.trim());
    if (!m) return null;
    const rest = m[1];
    const lower = rest.toLowerCase();
    const hits = s.friends
      .filter((f) => lower === f.name.toLowerCase() || lower.startsWith(`${f.name.toLowerCase()} `))
      .sort((a, b) => b.name.length - a.name.length);
    if (!hits.length) return { error: `No friend called "${rest.split(' ')[0]}"` };
    const friend = hits[0];
    const text = rest.slice(friend.name.length).trim();
    return text ? { friend, text } : { error: `Write a message after /${friend.name}` };
  };
  return s;
}

export { PRESENCE_LABEL };
