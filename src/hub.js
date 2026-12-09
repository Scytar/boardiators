// The front door: turns "a connection said hello" into "a player in a room".
// Owns the rooms of one server (or of the page, for offline play). Plain
// JavaScript with no I/O: the Node server hands it WebSocket connections, the
// loopback transport hands it in-page ones.
//
//   const hub = new Hub();
//   const peer = hub.connect({ send(obj), close() });   // one per connection
//   peer.message(obj)   // anything the client sent
//   peer.closed()       // the connection went away
//
// With `accounts` (server/db.js behind a small interface), a hello carrying a login
// token joins as that signed-in user; without one it joins as a guest.

import { Room } from './room.js';
import { capacityFor } from './game.js';
import { VERSION } from './version.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

export class Hub {
  constructor({ now = Date.now, maxRooms = 200, autoRun = true, emptyRoomMs = 30_000, rand = Math.random, log = () => {}, accounts = null, onPresence = null } = {}) {
    Object.assign(this, { now, maxRooms, autoRun, emptyRoomMs, rand, log, accounts, onPresence });
    this.rooms = new Map();
  }

  get playerCount() {
    let n = 0;
    for (const r of this.rooms.values()) n += r.clients.size;
    return n;
  }

  makeCode() {
    for (;;) {
      const c = Array.from({ length: 5 }, () => CODE_ALPHABET[Math.floor(this.rand() * CODE_ALPHABET.length)]).join('');
      if (!this.rooms.has(c)) return c;
    }
  }

  /**
   * Quick join: a public room still in its lobby with a free place. The fullest one wins (so lobbies fill up
   * instead of everybody waiting alone in their own room); rooms that are private, running, full or empty never qualify.
   */
  findOpenRoom(account = null) {
    const open = [...this.rooms.values()].filter((r) => {
      const s = r.state;
      return !r.isEmpty && s.phase === 'lobby' && !s.settings.private && s.players.length < capacityFor(s)
        && !(account && [...r.clients.values()].some((c) => c.account?.id === account.id));
    });
    return open.sort((a, b) => b.state.players.length - a.state.players.length)[0] ?? null;
  }

  drop(room) {
    room.stop();
    clearTimeout(room.reaper);
    this.rooms.delete(room.code);
    this.log(`room ${room.code} closed (${this.rooms.size} open)`);
  }

  closeAll() {
    for (const r of [...this.rooms.values()]) this.drop(r);
  }

  connect(conn) {
    let room = null;
    let id = null;
    const reject = (message) => {
      conn.send({ t: 'rejected', message });
      conn.close(1008);
    };
    return {
      get room() {
        return room;
      },
      message: (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (room) return room.message(id, msg);
        if (msg.t !== 'hello') return;
        if (msg.version !== VERSION) {
          return reject(`The server is on v${VERSION} and you're on ${msg.version ? `v${msg.version}` : 'an older version'}. Reload the page (Ctrl+F5 / Cmd+Shift+R) to get the latest version.`);
        }
        const name = String(msg.name ?? '').slice(0, 16);
        let target;
        const account = typeof msg.token === 'string' && this.accounts ? this.accounts.userByToken(msg.token) : null; // a bad token just means: guest
        if (msg.room === 'quick') target = this.findOpenRoom(account); // none open? the next branch opens a new public one
        if (msg.room === 'new' || (msg.room === 'quick' && !target)) {
          if (this.rooms.size >= this.maxRooms) return reject('The server is full, try again in a minute');
          target = new Room({ code: this.makeCode(), now: this.now, rand: this.rand, accounts: this.accounts, onPresence: (id) => this.onPresence?.(id) });
          if (this.autoRun) target.run();
          this.rooms.set(target.code, target);
          this.log(`room ${target.code} opened (${this.rooms.size} open)`);
        } else if (!target) {
          target = this.rooms.get(String(msg.room ?? '').toUpperCase());
          if (!target) return reject('Room not found');
        }
        clearTimeout(target.reaper);
        const joined = target.join({ send: conn.send }, name, account);
        if (joined.error) {
          if (target.isEmpty) this.drop(target);
          return reject(joined.error);
        }
        room = target;
        id = joined.id;
      },
      closed: () => {
        if (!room) return;
        const r = room;
        room = null;
        r.leave(id);
        if (r.isEmpty) r.reaper = setTimeout(() => this.drop(r), this.emptyRoomMs);
      },
    };
  }
}
