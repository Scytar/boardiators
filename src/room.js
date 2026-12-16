// A room: the lobby rules (game.js) plus, once a match starts, the authoritative
// simulation of it (arena/authority.js). Plain JavaScript with no I/O, so the
// same code runs in the Node server (one Room per room code) and inside the page
// (offline play against bots, and the tests).
//
// A "connection" is anything with send(object). The room never trusts a client:
//   client → room   hello is handled by the server; then
//                   {t:'action', action}   lobby/host actions (never hit/fall/regen)
//                   {t:'in', f:[[seq, bits],…]}   input frames (arena/inputcodec.js)
//                   {t:'ping', c}  {t:'spong', c}  clock sync / ping measurement
//   room → client   {t:'welcome', playerId, version, code, now}
//                   {t:'state', state}  on every change of the game state
//                   {t:'snap', m, at, ack, fs, me}  30×/s while a match runs
//                   {t:'error', message}  {t:'pong', c, h}  {t:'sping', c}

import { createGame, reduce, capacityFor, won } from './game.js';
import { Authority } from './arena/authority.js';
import { SIM_DT } from './arena/sim.js';
import { VERSION } from './version.js';
import { XP, GOLD, levelOf } from './arena/progression.js';
import { MISSIONS, lockedReason, missionReward } from './arena/campaign.js';

const SNAP_EVERY = 2; // ticks per snapshot (60 Hz / 2 = 30 Hz)
const FORBIDDEN = new Set(['hit', 'fall', 'regen', 'gear', 'pveNextWave', 'pveClear', 'pveGather', 'pveAdvance', 'pveSummon', 'pveRevive']); // referee actions: the room alone issues them
const PING_EVERY_MS = 1000;

export class Room {
  /**
   * @param {object} o
   * @param {string} o.code
   * @param {() => number} [o.now]   server clock in ms (injectable for tests)
   * @param {() => number} [o.rand]
   * @param {object} [o.accounts]   { profile(userId), award(userId, xp, gold), gear(userId), drop(userId, {won, rand}) } — the accounts database, when the server has one
   */
  constructor({ code, now = Date.now, rand = Math.random, accounts = null, onPresence = null }) {
    this.accounts = accounts;
    this.onPresence = onPresence; // (accountId) → void: that signed-in player joined, left, or the match started/ended
    this.tally = { matchId: 0, by: {} }; // this match's damage and kills per player, for XP
    this.code = code;
    this.now = now;
    this.rand = rand;
    this.state = createGame(null);
    this.clients = new Map(); // playerId → { conn, nextPing }
    this.authority = null;
    this.nextId = 1;
    this.ticks = 0;
    this.timer = null;
    this.acc = 0;
    this.lastPump = 0;
  }

  get isEmpty() {
    return this.clients.size === 0;
  }

  // ------------------------------------------------------------ clients ---

  /** A new human wants in. Returns { id } or { error }. */
  join(conn, name, account = null) {
    if (this.state.phase !== 'lobby') return { error: 'Game already in progress' };
    if (this.state.players.length >= capacityFor(this.state)) return { error: 'Room is full' };
    if (account && [...this.clients.values()].some((c) => c.account?.id === account.id)) return { error: 'You are already in this room (another tab?)' };
    const id = `p${this.nextId++}`;
    if (this.state.hostId === null) this.state.hostId = id; // the first one in owns the room
    this.clients.set(id, { conn, nextPing: 0, account });
    conn.send({ t: 'welcome', playerId: id, version: VERSION, code: this.code, now: this.now() });
    this.dispatch({ type: 'join', name: name || account?.name || '', uid: account?.id }, id);
    if (account) this.applyAccountLoadout(id);
    if (account) this.onPresence?.(account.id);
    return { id };
  }

  leave(id) {
    if (!this.clients.has(id)) return;
    const account = this.clients.get(id).account;
    // walking out of a running PvP match is a loss on the record (the XP round below only counts those still connected)
    if (account && this.state.phase === 'playing' && !this.state.campaign && this.state.players.length >= 2 && this.state.players.some((p) => p.id === id)) this.accounts?.record?.(account.id, false);
    this.clients.delete(id);
    if (account) queueMicrotask(() => this.onPresence?.(account.id));
    if (this.state.players.some((p) => p.id === id)) this.dispatch({ type: 'leave' }, id);
    if (this.state.hostId === null || !this.state.players.some((p) => p.connected && !p.bot)) this.state.hostId = null;
  }

  send(id, msg) {
    this.clients.get(id)?.conn.send(msg);
  }

  broadcast(msg) {
    for (const c of this.clients.values()) c.conn.send(msg);
  }

  /** A message from a client (already parsed JSON; anything may be in it). */
  message(id, msg) {
    if (!this.clients.has(id) || !msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'action':
        if (msg.action && typeof msg.action === 'object' && !FORBIDDEN.has(msg.action.type)) {
          if (msg.action.type === 'start' && id === this.state.hostId) {
            const why = this.campaignGate();
            if (why) return this.send(id, { t: 'error', message: why });
          }
          // A signed-in player's level and points come from the database, never from what the browser claims.
          if (msg.action.type === 'loadout' && this.clients.get(id)?.account) this.applyAccountLoadout(id);
          else this.dispatch(msg.action, id);
        }
        break;
      case 'in':
        this.authority?.pushInputs(id, msg.f);
        break;
      case 'ai': // the host's decisions for the PvE bots
        this.authority?.pushAi(id, msg);
        break;
      case 'ping':
        this.send(id, { t: 'pong', c: msg.c, h: this.now() });
        break;
      case 'spong':
        if (typeof msg.c === 'number') this.measure(id, this.now() - msg.c);
        break;
    }
  }

  applyAccountLoadout(id) {
    const account = this.clients.get(id)?.account;
    if (!account || !this.accounts) return;
    const p = this.accounts.profile(account.id);
    this.dispatch({ type: 'loadout', level: levelOf(p.xp).level, points: p.points }, id);
    this.dispatch({ type: 'gear', id, bonus: this.accounts.gear?.(account.id) ?? {} }, this.state.hostId); // worn items, from the database
  }

  /** Round-trip time to a client, smoothed: measured by the server with its own ping (never taken from the client's word). */
  measure(id, sample) {
    const c = this.clients.get(id);
    if (!c || !Number.isFinite(sample) || sample < 0) return;
    c.rtt = c.rtt === undefined ? sample : c.rtt * 0.6 + sample * 0.4;
  }

  // -------------------------------------------------------------- state ---

  /** Run a game action as `sender` (a player id; the referee uses the host's id). */
  dispatch(action, sender) {
    const result = reduce(this.state, action, sender, this.now());
    if (result.error) {
      if (this.clients.has(sender)) this.send(sender, { t: 'error', message: result.error });
      return false;
    }
    const was = this.state.phase;
    this.state = result.state;
    if (action.type === 'hit') this.countHit();
    if (was === 'playing' && this.state.phase === 'over') (this.state.campaign ? this.awardCampaign() : this.awardXp());
    if (this.state.phase === 'playing' && this.authority?.matchId !== this.state.matchId) {
      this.authority = new Authority({ getState: () => this.state, dispatch: (a) => this.dispatch(a, this.state.hostId), now: this.now, rand: this.rand, rttOf: (pid) => this.clients.get(pid)?.rtt ?? 0 });
    } else if (this.state.phase === 'lobby') {
      this.authority = null;
    }
    this.broadcast({ t: 'state', state: this.state });
    this.authority?.onState();
    const key = `${this.state.phase}|${this.state.settings.private}|${this.state.players.length}`;
    if (key !== this.presenceKey) { // friends see "playing", and whether they can still join
      this.presenceKey = key;
      for (const c of this.clients.values()) if (c.account) this.onPresence?.(c.account.id);
    }
    return true;
  }

  /** Before a campaign starts: every signed-in player must have unlocked the mission and the difficulty. Returns a message or null. */
  campaignGate() {
    const { mode, mission, difficulty } = this.state.settings;
    if (mode !== 'campaign' || !this.accounts?.campaign) return null;
    for (const [id, c] of this.clients) {
      if (!c.account || !this.state.players.some((p) => p.id === id)) continue;
      const why = lockedReason(mission, difficulty, levelOf(this.accounts.profile(c.account.id).xp).level, this.accounts.campaign(c.account.id));
      if (why) return `${this.state.players.find((p) => p.id === id)?.name}: ${why}`;
    }
    return null;
  }

  /** The mission was won: signed-in players earn XP, gold, minerals and item drops (worth less on Easy, more on Hard and Gladiator), and the clear is recorded. */
  awardCampaign() {
    const c = this.state.campaign;
    if (!this.accounts || c?.phase !== 'victory') return;
    const mission = MISSIONS[c.missionId];
    for (const [id, cl] of this.clients) {
      if (!cl.account || !this.state.players.some((p) => p.id === id)) continue;
      const r = missionReward(mission, c.difficulty, this.rand);
      const profile = this.accounts.award(cl.account.id, r.xp, r.gold);
      this.accounts.material?.(cl.account.id, r.material, r.qty);
      const progress = this.accounts.clear?.(cl.account.id, c.missionId, c.difficulty) ?? {};
      const items = [];
      for (let i = 0; i < r.drops; i++) items.push(this.accounts.drop?.(cl.account.id, { won: true, rand: this.rand }));
      if (r.dropChance > 0 && this.rand() < r.dropChance) items.push(this.accounts.drop?.(cl.account.id, { won: true, rand: this.rand }));
      this.send(id, { t: 'xp', gained: r.xp, gold: r.gold, profile, item: items.find(Boolean) ?? null, items: items.filter(Boolean), materials: { [r.material]: r.qty }, campaign: { mission: c.missionId, difficulty: c.difficulty, progress } });
    }
  }

  /** XP bookkeeping: damage dealt and kills per player in this match. */
  countHit() {
    const h = this.state.lastHit;
    if (!h?.by || !(h.dmg > 0)) return;
    if (this.tally.matchId !== this.state.matchId) this.tally = { matchId: this.state.matchId, by: {} };
    const t = (this.tally.by[h.by] ??= { dmg: 0, kills: 0 });
    t.dmg += h.dmg;
    if (h.kill ?? h.hp <= 0) t.kills++;
  }

  /** The match just ended: signed-in players earn XP (damage dealt, kills, finishing, winning), kept in the database. */
  awardXp() {
    if (!this.accounts || this.state.players.length < 2) return;
    const mine = this.tally.matchId === this.state.matchId ? this.tally.by : {};
    for (const [id, c] of this.clients) {
      if (!c.account || !this.state.players.some((p) => p.id === id)) continue;
      const t = mine[id] ?? { dmg: 0, kills: 0 };
      const gained = t.dmg * XP.perDamage + t.kills * XP.kill + XP.match + (won(this.state, id) ? XP.win : 0);
      const gold = Math.round(t.dmg * GOLD.perDamage + t.kills * GOLD.kill + GOLD.match + (won(this.state, id) ? GOLD.win : 0));
      const profile = this.accounts.award(c.account.id, gained, gold);
      this.accounts.record?.(c.account.id, won(this.state, id));
      // PvP pays XP and coins only: items drop in the campaign (and come from expeditions)
      this.send(id, { t: 'xp', gained, gold, profile, item: null });
    }
  }

  // --------------------------------------------------------------- loop ---

  /** One simulation tick; sends a snapshot every other tick. */
  tick() {
    const A = this.authority;
    if (!A) return;
    A.tick();
    if (++this.ticks % SNAP_EVERY) return;
    const at = this.now();
    for (const [id, c] of this.clients) {
      c.conn.send({ t: 'snap', m: A.matchId, at, ...A.snapshot(id) });
      if (at >= c.nextPing) {
        c.nextPing = at + PING_EVERY_MS;
        c.conn.send({ t: 'sping', c: at });
      }
    }
  }

  /** Catch the simulation up with real time (call often; the server uses a timer). */
  pump(mono = performance.now()) {
    this.acc += Math.min(250, mono - this.lastPump) / 1000;
    this.lastPump = mono;
    while (this.acc >= SIM_DT) {
      this.tick();
      this.acc -= SIM_DT;
    }
  }

  run() {
    this.lastPump = performance.now();
    this.timer ??= setInterval(() => this.pump(), 8);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
}
