// The referee and the simulation of ONE match, running on the server (or in the
// page for ?local / tests: it is plain JavaScript with no I/O).
//
// Everybody's fighter is simulated here, at 60 Hz:
//   • bots from their AI;
//   • humans from the input frames they sent. A human fighter is only ever
//     stepped WITH an input frame, so "server state after input #N" is exactly
//     what the client predicted for #N — the client can rewind to it and replay
//     what it has sent since (see arena/netmatch.js).
//
// Cheating limits: inputs queue up (at most QUEUE_CAP); a fighter normally
// consumes one per tick, and may catch up at most BANK_CAP frames after a
// network hiccup, so sending frames faster doesn't make anybody faster.
//
// Hits: a swing is judged against the victims as the ATTACKER saw them — rewound
// by their ping plus the interpolation delay — so you hit what you aimed at
// (lag compensation). Damage, falls, regeneration and eliminations go through
// the reducer in game.js, exactly like before; only the "who dispatches" changed.
//
// The sim keeps its map and tuning in module-level variables, so before touching
// the fighters we make sure THIS match's are the active ones (a server runs many
// rooms in one process, one at a time).

import { computeDamage } from './stats.js';
import { SIM_DT, TIME_SCALE, MAP, groundAt, setMap, spawnFighter, stepFighter, respawnFighter, farthestSpot, timeFreeze, applyHit, knockDown, pin, findHits, pack, PHYS, NO_INPUT } from './sim.js';
import { botInput } from './bot.js';
import { entityById, isEnemyId, spawnSlot, isClash, allies } from '../game.js';
import { DIFFICULTIES, summonsOf, GATHER_MS, REVIVE_MS } from './campaign.js';
import { MAPS } from './maps.js';
import { applyTuning } from './tuning.js';
import { decodeInput } from './inputcodec.js';

export const INTERP_MS = 100; // remote fighters are drawn this far in the past
export const MAX_REWIND_MS = 350;
export const QUEUE_CAP = 16;
export const BANK_CAP = 6;
const STARVE_TICKS = 30; // no input for half a second: the fighter just stands there (and falls)
const HISTORY = 40;

let active = null; // whose map/tuning the sim globals currently hold
let activeMap = null;

/** Makes the sim's global map/tuning those of `owner` (a match). Cheap when nothing changes. */
export function activate(owner, map, tuning) {
  if (active === owner && activeMap === map) return;
  active = owner;
  activeMap = map;
  setMap(map);
  applyTuning(tuning ?? {});
}

/** What the fighter looked like a tick ago, etc: a copy that isn't touched by later steps. */
export const cloneFighter = (f) => ({ ...f, chariot: f.chariot ? { ...f.chariot } : null });

export class Authority {
  /**
   * @param {object} o
   * @param {() => object} o.getState   the room's game state (game.js)
   * @param {(action) => void} o.dispatch   run a referee action (hit/fall/regen)
   * @param {() => number} o.now        server time, ms
   * @param {() => number} [o.rand]
   * @param {(id: string) => number} [o.rttOf]   measured round trip (ms) of a human, for lag compensation
   */
  constructor({ getState, dispatch, now, rand = Math.random, rttOf = () => 0 }) {
    this.rttOf = rttOf;
    this.getState = getState;
    this.dispatch = dispatch;
    this.now = now;
    this.rand = rand;
    const s = getState();
    this.matchId = s.matchId;
    this.activate();
    this.fighters = new Map(); // id → { f, bot, difficulty, mem, queue, bank, starve, ack, rtt, lastSeq }
    for (const p of s.players) {
      this.fighters.set(p.id, { f: spawnFighter(p.id, p.seat, spawnSlot(s, p.id)), bot: Boolean(p.bot), difficulty: p.difficulty, mem: {}, queue: [], bank: 0, starve: 0, ack: 0, lastSeq: 0 });
    }
    this.hist = [];
    this.ticks = 0;
    this.lastHitSeq = s.lastHit?.seq ?? 0;
    this.seenSwings = new Set();
    this.mercyUntil = new Map();
    this.seenFalls = new Map();
    this.seenSpecials = new Map();
    this.nextRegen = 0;
    // campaign: the stage we are simulating, enemies on the field, who was down, and boss summons
    this.stage = s.campaign?.stage ?? -1;
    this.spawned = 0;
    this.wasAlive = new Map(s.players.map((p) => [p.id, true]));
    this.deadSince = new Map();
    this.syncCampaign();
  }

  activate() {
    const s = this.getState();
    activate(this, s.campaign?.map ?? s.settings.map, s.matchTuning);
  }

  /** A player or (campaign) an enemy. */
  player(id) {
    return entityById(this.getState(), id);
  }

  // ------------------------------------------------------------ campaign ---

  /** Makes the fighters match the campaign state: a new stage resets everybody; enemies come and go with the state. */
  syncCampaign() {
    const s = this.getState();
    const c = s.campaign;
    if (!c) return;
    if (this.stage !== c.stage) { // the party moved on: new map, everyone back at the start
      this.stage = c.stage;
      this.activate();
      for (const id of [...this.fighters.keys()]) if (isEnemyId(id)) this.fighters.delete(id);
      for (const p of s.players) this.fighters.set(p.id, { ...(this.fighters.get(p.id) ?? { bot: Boolean(p.bot), difficulty: p.difficulty, mem: {}, queue: [], bank: 0, starve: 0, ack: 0, lastSeq: 0 }), f: spawnFighter(p.id, p.seat, spawnSlot(s, p.id)), mem: {} });
      this.hist = [];
      this.seenSwings.clear();
      this.mercyUntil.clear();
      this.spawned = 0;
    }
    const react = DIFFICULTIES[c.difficulty]?.react ?? 1;
    for (const e of c.enemies) {
      if (!e.alive) {
        this.fighters.delete(e.id);
        continue;
      }
      if (this.fighters.has(e.id)) continue;
      const spots = MAPS[c.map].enemySpawns;
      const x = spots[this.spawned++ % spots.length];
      const f = spawnFighter(e.id, 0);
      Object.assign(f, { x, y: groundAt(x)?.y ?? f.y, facing: x < MAP.width / 2 ? 1 : -1, invuln: 0.5 });
      this.fighters.set(e.id, { f, bot: true, difficulty: react, mem: {}, queue: [], bank: 0, starve: 0, ack: 0, lastSeq: 0 });
    }
    for (const id of [...this.fighters.keys()]) if (isEnemyId(id) && !c.enemies.some((e) => e.id === id)) this.fighters.delete(id);
    // players who just got back up: next to a teammate who is still standing
    for (const p of s.players) {
      if (p.alive && this.wasAlive.get(p.id) === false) {
        const ally = s.players.find((q) => q.alive && q.id !== p.id && this.fighters.get(q.id));
        const F = this.fighters.get(p.id);
        if (F) respawnFighter(F.f, ally ? this.fighters.get(ally.id).f.x : F.f.x);
      }
      this.wasAlive.set(p.id, p.alive);
    }
  }

  /** The referee of a campaign: waves, the cleared stage, the sign, the boss's help, getting back up. */
  campaignTick(now) {
    const s = this.getState();
    const c = s.campaign;
    if (!c || s.phase !== 'playing' || now < s.startsAt) return;
    const alive = s.players.filter((p) => p.alive);
    const act = (action) => {
      this.dispatch(action);
      this.onState();
    };
    // the fallen get back up while somebody still stands
    for (const p of s.players) {
      if (p.alive || !p.connected) {
        this.deadSince.delete(p.id);
        continue;
      }
      if (!this.deadSince.has(p.id)) this.deadSince.set(p.id, now);
      else if (alive.length && now - this.deadSince.get(p.id) >= REVIVE_MS) {
        this.deadSince.delete(p.id);
        act({ type: 'pveRevive', id: p.id });
        return;
      }
    }
    if (c.phase === 'fight') {
      const foes = c.enemies.filter((e) => e.alive);
      if (!foes.length) return act(c.wave + 1 < c.waves ? { type: 'pveNextWave' } : { type: 'pveClear' });
      const boss = foes.find((e) => e.boss);
      const next = boss && summonsOf(boss.kind)[c.summons ?? 0];
      if (boss && next && boss.hp / boss.maxHp <= next.at) act({ type: 'pveSummon' });
    } else if (c.phase === 'clear' && c.waypoint) {
      const inZone = (p) => {
        const f = this.fighters.get(p.id)?.f;
        return f && Math.abs(f.x - c.waypoint.x) <= c.waypoint.w / 2 && f.state !== 'fallen';
      };
      const everyone = alive.length > 0 && alive.every(inZone);
      if (everyone && !c.gatherAt) act({ type: 'pveGather', at: now + GATHER_MS });
      else if (!everyone && c.gatherAt) act({ type: 'pveGather', at: 0 });
      else if (c.gatherAt && now >= c.gatherAt) act({ type: 'pveAdvance' });
    }
  }

  /** Queue input frames [[seq, packedInput], ...] from a human. Out-of-order / repeated frames are dropped. */
  pushInputs(id, frames) {
    const F = this.fighters.get(id);
    if (!F || F.bot || !Array.isArray(frames)) return;
    for (const fr of frames.slice(0, 32)) {
      if (!Array.isArray(fr)) continue;
      const seq = fr[0];
      if (!Number.isInteger(seq) || seq <= F.lastSeq) continue;
      F.lastSeq = seq;
      F.queue.push({ seq, input: decodeInput(fr[1]) });
    }
    while (F.queue.length > QUEUE_CAP) F.queue.shift(); // somebody sending faster than real time loses the oldest
  }

  /** What a bot walks towards: whoever it fights; an ally bot of a cleared stage heads for the sign. */
  walkTargets(id, F) {
    const c = this.getState().campaign;
    if (c?.phase === 'clear' && c.waypoint && !isEnemyId(id)) return [{ x: c.waypoint.x, y: groundAt(c.waypoint.x)?.y ?? F.f.y, state: 'idle' }];
    return this.fightersFor(id);
  }

  /** An ally bot at a cleared stage: go to the sign (no swinging), then stand there. */
  toTheSign(f, inp, wp) {
    if (!wp || Math.abs(f.x - wp.x) <= wp.w / 2 - 25) return { ...NO_INPUT };
    return { ...inp, attack: false, attackHeld: false, taunt: false };
  }

  /** Who `id` fights: everybody else in a match; in the campaign, the other team. */
  fightersFor(id) {
    const s = this.getState();
    const pool = s.campaign ? (isEnemyId(id) ? s.players : s.campaign.enemies) : s.players;
    return pool.filter((p) => p.alive && p.id !== id && !allies(s, id, p.id)).map((p) => this.fighters.get(p.id)?.f).filter(Boolean);
  }

  stepOne(id, F, input, frozen) {
    F.f.mpRegen = this.player(id)?.stats?.mpRegen; // each fighter's own MP regeneration stat
    stepFighter(F.f, input, SIM_DT, frozen);
    if (F.f.state === 'fallen' && F.f.t >= PHYS.respawnTime * TIME_SCALE) { // f.t is game time; respawnTime is real seconds
      respawnFighter(F.f, farthestSpot(this.fightersFor(id).filter((f) => f.state !== 'fallen').map((f) => f.x)));
    }
  }

  /** One simulation tick (1/60 s). */
  tick() {
    const s = this.getState();
    this.activate();
    this.syncCampaign();
    const now = this.now();
    const frozen = s.phase !== 'playing' || now < s.startsAt;
    for (const [id, F] of this.fighters) {
      const p = this.player(id);
      if (!p?.alive) continue;
      if (F.bot) {
        let inp = frozen || F.f.freeze > 0 ? null : botInput(F.f, this.walkTargets(id, F), F.mem, F.difficulty, SIM_DT, this.rand);
        if (inp && s.campaign?.phase === 'clear' && !isEnemyId(id)) inp = this.toTheSign(F.f, inp, s.campaign.waypoint);
        this.stepOne(id, F, inp, frozen);
      } else if (F.queue.length) {
        F.starve = 0;
        const fr = F.queue.shift();
        this.stepOne(id, F, fr.input, frozen);
        F.ack = fr.seq;
        if (F.queue.length >= 2 && F.bank > 0) { // catch up after a hiccup, never beyond what the bank holds
          F.bank--;
          const more = F.queue.shift();
          this.stepOne(id, F, more.input, frozen);
          F.ack = more.seq;
        }
      } else {
        F.bank = Math.min(BANK_CAP, F.bank + 1); // a tick we waited for them: they may catch up one later
        if (++F.starve > STARVE_TICKS) this.stepOne(id, F, NO_INPUT, frozen); // gone quiet: don't hang in mid-air
      }
    }
    this.freezeAroundSpecials(s);
    this.hist.push(new Map([...this.fighters].map(([id, F]) => [id, cloneFighter(F.f)])));
    if (this.hist.length > HISTORY) this.hist.shift();
    if (!frozen) {
      this.referee(now);
      this.campaignTick(now);
    }
    this.ticks++;
  }

  freezeAroundSpecials(s) {
    const everyone = s.campaign ? [...s.players, ...s.campaign.enemies] : s.players;
    for (const p of everyone) {
      const f = this.fighters.get(p.id)?.f;
      if (!f || !p.alive) continue;
      const sp = f.spId ?? 0;
      if (sp <= (this.seenSpecials.get(p.id) ?? 0)) continue;
      this.seenSpecials.set(p.id, sp);
      for (const q of everyone) {
        const F = this.fighters.get(q.id);
        if (F && q.alive) timeFreeze(f.x, f.y, F.f);
      }
    }
  }

  referee(now) {
    const st = this.getState();
    const players = st.players;
    const aliveIds = [...players, ...(st.campaign?.enemies ?? [])].filter((p) => p.alive).map((p) => p.id);
    for (const aid of aliveIds) {
      const A = this.fighters.get(aid);
      if (!A) continue;
      // Victims as the attacker saw them: rewound by ping + interpolation delay.
      const ms = A.bot ? 0 : Math.min(MAX_REWIND_MS, (this.rttOf(aid) || 0) + INTERP_MS);
      const back = Math.min(this.hist.length - 1, Math.round((ms / 1000) / SIM_DT));
      const past = this.hist[this.hist.length - 1 - back];
      const bodies = [{ id: aid, f: A.f }];
      for (const vid of aliveIds) if (vid !== aid && this.fighters.has(vid)) bodies.push({ id: vid, f: past?.get(vid) ?? this.fighters.get(vid).f });
      for (const hit of findHits(bodies, this.seenSwings, aid)) {
        if ((this.mercyUntil.get(hit.victim) ?? 0) > now) continue;
        if (!this.player(hit.victim)?.alive || !this.player(hit.by)?.alive) continue;
        if (st.campaign && isEnemyId(hit.by) === isEnemyId(hit.victim)) continue; // one team: no friendly fire
        if (allies(st, hit.by, hit.victim)) continue; // Team Clash too
        // a sweep gives no mercy (the plunge has to land); the pin's lasts while they lie there
        const mercy = hit.kind === 'sweep' || hit.kind === 'chain' ? 0 : hit.kind === 'pin' ? PHYS.invulnerable + PHYS.knockedDownTime - PHYS.pinnedAt : PHYS.invulnerable;
        if (mercy) this.mercyUntil.set(hit.victim, now + (mercy * 1000) / TIME_SCALE);
        // attack_ratio × attack × 1/(100 + defense), see arena/stats.js
        const { dmg, crit } = computeDamage(hit.ratio, this.player(hit.by)?.stats, this.player(hit.victim)?.stats);
        this.dispatch({ type: 'hit', by: hit.by, victim: hit.victim, dir: hit.dir, dmg, crit, kind: hit.kind });
        this.onState();
      }
    }
    if (now >= this.nextRegen) { // health regeneration ticks once a second
      this.nextRegen = now + 1000;
      if (players.some((p) => p.alive && p.hp < p.maxHp && (p.stats?.healthRegen ?? 0) > 0)) {
        this.dispatch({ type: 'regen' });
        this.onState();
      }
    }
    if (this.seenSwings.size > 500) this.seenSwings.clear(); // old swings are long over
    for (const [id, F] of this.fighters) {
      if (isEnemyId(id) || F.f.state !== 'fallen' || (this.seenFalls.get(id) ?? 0) >= F.f.fallId) continue;
      this.seenFalls.set(id, F.f.fallId);
      if (this.player(id)?.alive) {
        this.dispatch({ type: 'fall', victim: id });
        this.onState();
      }
    }
  }

  /** Call after every game state change: a new hit knocks the victim around (server side). */
  onState() {
    const h = this.getState().lastHit;
    if (!h || h.seq <= this.lastHitSeq) return;
    this.lastHitSeq = h.seq;
    const F = this.fighters.get(h.victim);
    if (F && !h.fall) (h.kind === 'sweep' ? knockDown : h.kind === 'pin' ? pin : (f, d) => applyHit(f, d, h.kind === 'chain'))(F.f, h.dir);
  }

  /** What `id` is told every snapshot: the others (compact), its own fighter in full, and the last input it was simulated with. */
  snapshot(id) {
    const fs = [];
    for (const [fid, F] of this.fighters) if (fid !== id) fs.push(pack(F.f));
    const me = this.fighters.get(id);
    return { fs, ack: me?.ack ?? 0, me: me && !me.bot ? cloneFighter(me.f) : null };
  }
}
