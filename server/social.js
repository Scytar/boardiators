// Friends, direct messages, presence and room invites, pushed live to every signed-in player
// who has the page open. Players connect once, at /social (a second WebSocket besides /ws, which is
// per room), so they can be reached on any screen: title, room, match.
//
// Everything that has to last (friendships, requests, messages, last seen) lives in the database
// (db.js); what only makes sense while somebody is here (who is connected, the invites waiting for them)
// lives here, in memory, and goes away when they go offline.
//
// Presence: 'offline' · 'online' · 'lobby' (waiting in a room) · 'playing' (a match is running).

import { capacityFor } from '../src/game.js';

const DM_RATE = { burst: 6, perSecond: 1 }; // messages a player may send
const SILENT_MS = 90_000; // a social socket that stays quiet this long (pings come every 25 s) is dropped

export class Social {
  constructor({ db, hub, now = Date.now, log = () => {} }) {
    Object.assign(this, { db, hub, now, log });
    this.conns = new Map(); // userId → Set<conn>
    this.invites = new Map(); // userId → Map(inviteId → invite): the invitations waiting for this player
    this.lastPresence = new Map(); // userId → presence last announced
    this.buckets = new Map(); // userId → { tokens, at }
    this.nextInvite = 1;
  }

  // ------------------------------------------------------- connections ---

  /** A signed-in page connected. `conn` = { send(obj), close() }. */
  attach(conn, user) {
    conn.userId = user.id;
    conn.heard = this.now();
    const set = this.conns.get(user.id) ?? new Set();
    set.add(conn);
    this.conns.set(user.id, set);
    conn.send(this.stateFor(user.id));
    this.presenceChanged(user.id);
  }

  /** That connection is gone. The last one going means the player is offline: their invites lapse. */
  detach(conn) {
    const set = this.conns.get(conn.userId);
    if (!set?.delete(conn)) return;
    if (set.size) return;
    this.conns.delete(conn.userId);
    this.invites.delete(conn.userId);
    this.db.touchSeen(conn.userId, this.now());
    this.presenceChanged(conn.userId);
  }

  /** The server is shutting down: forget everyone without touching the database. */
  shutdown() {
    this.conns.clear();
    this.invites.clear();
    this.down = true;
  }

  /** Drop connections that went quiet (call now and then). */
  sweep() {
    for (const set of this.conns.values()) for (const c of [...set]) if (this.now() - c.heard > SILENT_MS) c.close?.(1001);
  }

  push(userId, msg) {
    for (const c of this.conns.get(userId) ?? []) c.send(msg);
  }

  // ---------------------------------------------------------- presence ---

  presenceOf(userId) {
    for (const room of this.hub.rooms.values()) {
      for (const c of room.clients.values()) {
        if (c.account?.id === userId) return room.state.phase === 'playing' ? 'playing' : 'lobby';
      }
    }
    return this.conns.has(userId) ? 'online' : 'offline';
  }

  /** The code of the public lobby this player is waiting in, when a friend could still join it (else null). */
  joinableOf(userId) {
    for (const room of this.hub.rooms.values()) {
      if (![...room.clients.values()].some((c) => c.account?.id === userId)) continue;
      const s = room.state;
      return s.phase === 'lobby' && !s.settings.private && s.players.length < capacityFor(s) ? room.code : null;
    }
    return null;
  }

  /** Something may have changed for this player: tell their friends if it did. */
  presenceChanged(userId) {
    if (this.down) return;
    const p = this.presenceOf(userId);
    const room = p === 'lobby' ? this.joinableOf(userId) : null;
    const key = `${p}|${room}`;
    if (this.lastPresence.get(userId) === key) return;
    this.lastPresence.set(userId, key);
    if (p === 'offline') this.lastPresence.delete(userId);
    const lastSeen = p === 'offline' ? this.now() : null;
    for (const f of this.db.friends(userId)) if (this.conns.has(f.id)) this.push(f.id, { t: 'presence', id: userId, presence: p, lastSeen, room });
  }

  // ------------------------------------------------------------- state ---

  /** Everything a page needs to draw the friends panel. */
  stateFor(userId) {
    const unread = this.db.unreadByFriend(userId);
    const live = (i) => {
      const room = this.hub.rooms.get(i.code);
      return room && room.state.phase === 'lobby' && room.state.players.length < 6;
    };
    const mine = [...(this.invites.get(userId)?.values() ?? [])].filter(live);
    return {
      t: 'state', me: userId,
      friends: this.db.friends(userId).map((f) => { const presence = this.presenceOf(f.id); return { ...f, presence, room: presence === 'lobby' ? this.joinableOf(f.id) : null, unread: unread[f.id] ?? 0 }; }),
      blocked: this.db.blocked(userId),
      incoming: this.db.requestsIn(userId),
      outgoing: this.db.requestsOut(userId),
      invites: mine,
    };
  }

  refresh(...ids) {
    for (const id of new Set(ids)) if (this.conns.has(id)) this.push(id, this.stateFor(id));
  }

  // --------------------------------------------------------- friendship ---

  /** Returns 'friends' (it was mutual) or 'requested'. Throws a user-safe Error. */
  requestFriend(from, to) {
    const r = this.db.requestFriend(from, to);
    this.refresh(from, to);
    if (r === 'requested') this.push(to, { t: 'notice', kind: 'request', from: this.#who(from) });
    else this.push(to, { t: 'notice', kind: 'friends', from: this.#who(from) });
    return r;
  }

  acceptFriend(me, from) {
    this.db.acceptFriend(me, from);
    this.refresh(me, from);
    this.push(from, { t: 'notice', kind: 'friends', from: this.#who(me) });
  }

  dropRequest(me, other) {
    this.db.dropRequest(me, other);
    this.refresh(me, other);
  }

  removeFriend(me, other) {
    this.db.removeFriend(me, other);
    this.invites.get(me)?.forEach((i, k, m) => i.from.id === other && m.delete(k));
    this.invites.get(other)?.forEach((i, k, m) => i.from.id === me && m.delete(k));
    this.refresh(me, other);
  }

  /** Block: ends the friendship and requests, drops invitations between you, hides you from their search. */
  block(me, other) {
    this.db.block(me, other);
    this.invites.get(me)?.forEach((i, k, m) => i.from.id === other && m.delete(k));
    this.invites.get(other)?.forEach((i, k, m) => i.from.id === me && m.delete(k));
    this.refresh(me, other);
  }

  unblock(me, other) {
    this.db.unblock(me, other);
    this.refresh(me);
  }

  /** The account is gone (the database rows cascade): close its pages and update whoever it touched. */
  forget(userId, touched = []) {
    for (const c of [...(this.conns.get(userId) ?? [])]) c.close?.(1000);
    this.conns.delete(userId);
    this.invites.delete(userId);
    this.lastPresence.delete(userId);
    this.buckets.delete(userId);
    for (const set of this.invites.values()) set.forEach((i, k) => i.from.id === userId && set.delete(k));
    this.refresh(...touched);
  }

  #who(id) {
    const u = this.db.publicUser(id);
    return { id, name: u?.name ?? '?', picture: u?.picture ?? null };
  }

  /** What the page needs to tell them apart. */
  relation(me, other) {
    if (me === other) return 'self';
    if (this.db.hasBlocked(me, other)) return 'blocked';
    if (this.db.areFriends(me, other)) return 'friend';
    if (this.db.requestsOut(me).some((r) => r.id === other)) return 'sent';
    if (this.db.requestsIn(me).some((r) => r.id === other)) return 'received';
    return 'none';
  }

  // ---------------------------------------------------------- messages ---

  #allow(userId) {
    const t = this.now();
    const b = this.buckets.get(userId) ?? { tokens: DM_RATE.burst, at: t };
    b.tokens = Math.min(DM_RATE.burst, b.tokens + ((t - b.at) / 1000) * DM_RATE.perSecond);
    b.at = t;
    this.buckets.set(userId, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  /** A direct message between friends: stored, then pushed to the recipient and to the sender's other pages. */
  message(from, to, text) {
    if (!this.#allow(from)) throw new Error('Slow down a little');
    const msg = this.db.sendMessage(from, to, text);
    this.push(to, { t: 'dm', msg, from: this.#who(from) });
    this.push(from, { t: 'dm', msg, from: this.#who(from), echo: true });
    return msg;
  }

  // ----------------------------------------------------------- invites ---

  /** Invite a friend to the room `code` you are in (still in its lobby). The friend must be online. */
  invite(from, to, code) {
    if (!this.db.areFriends(from, to)) throw new Error('You can only invite friends');
    const room = this.hub.rooms.get(String(code ?? '').toUpperCase());
    const inside = room && [...room.clients.values()].some((c) => c.account?.id === from);
    if (!inside) throw new Error('You are not in that room');
    if (room.state.phase !== 'lobby') throw new Error('The match already started');
    if (room.state.players.length >= capacityFor(room.state)) throw new Error('The room is full');
    if (!this.conns.has(to)) throw new Error('They went offline');
    if ([...room.clients.values()].some((c) => c.account?.id === to)) throw new Error('They are already in this room');
    const mine = this.invites.get(to) ?? new Map();
    for (const [k, i] of mine) if (i.from.id === from) mine.delete(k); // a new invitation replaces the last one from you
    const invite = { id: this.nextInvite++, from: this.#who(from), code: room.code, at: this.now() };
    mine.set(invite.id, invite);
    this.invites.set(to, mine);
    this.push(to, { t: 'invite', invite });
    return invite;
  }

  dismissInvite(userId, id) {
    this.invites.get(userId)?.delete(Number(id));
    this.push(userId, this.stateFor(userId));
  }
}
