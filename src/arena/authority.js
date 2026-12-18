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
import { blockBox } from './monster.js';
import { canBeHit, SIM_DT, TIME_SCALE, MAP, groundAt, setMap, spawnFighter, stepFighter, stepProjectiles, respawnFighter, farthestSpot, timeFreeze, freezesCaster, applyHitEffect, findHits, pack, hurtbox, carryImpaled, chargeBreaks, PHYS, NO_INPUT } from './sim.js';
import { monsterThink, MOVES, MOVE_BY_N, WINDUP, RECOVER, movesOf } from './monster.js';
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
const AI_STALE_MS = 700; // the host's decisions older than this are ignored: the server thinks for itself again
const MOVE_CANCEL = new Set(['hit-recovery', 'downed', 'knocked-down', 'fallen', 'stuck']);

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
const PROJECTILE_KINDS = new Set(['arrow', 'chariot']); // blows that still count after their owner has died
export const cloneFighter = (f) => ({ ...f, chariot: f.chariot ? { ...f.chariot } : null, arrows: (f.arrows ?? []).map((a) => ({ ...a })) });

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
      this.fighters.set(p.id, { f: spawnFighter(p.id, p.seat, spawnSlot(s, p.id)), bot: Boolean(p.bot), difficulty: p.difficulty, mem: {}, queue: [], bank: 0, starve: 0, ack: 0, lastSeq: 0, cd: {}, move: null, ai: null });
    }
    this.hist = [];
    this.snapN = 0;
    this.ticks = 0;
    this.lastHitSeq = s.lastHit?.seq ?? 0;
    this.lastDropSeq = s.drop?.seq ?? 0;
    this.seenSwings = new Set();
    this.mercyUntil = new Map();
    this.seenFalls = new Map();
    this.seenSpecials = new Map();
    this.nextRegen = 0;
    this.flameCount = new Map(); // `by>victim` → { n, until }: the flame thrower's hits on one target (five ignite it)
    this.burns = new Map(); // victim id → { by, ratio, until, next }: ignited fighters, burning once a second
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
      for (const p of s.players) {
        const old = this.fighters.get(p.id)?.f;
        const f = spawnFighter(p.id, p.seat, spawnSlot(s, p.id));
        if (old && old.state !== 'fallen') Object.assign(f, { mp: old.mp, freeze: old.freeze ?? 0 }); // MP and status carry over to the next stage
        this.fighters.set(p.id, { ...(this.fighters.get(p.id) ?? { bot: Boolean(p.bot), difficulty: p.difficulty, mem: {}, queue: [], bank: 0, starve: 0, ack: 0, lastSeq: 0 }), f, mem: {}, cd: {}, move: null, ai: null });
      }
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
      this.fighters.set(e.id, { f, bot: true, difficulty: react, mem: {}, queue: [], bank: 0, starve: 0, ack: 0, lastSeq: 0, cd: {}, move: null, ai: null });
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
      const everyone = alive.some(inZone); // one standing gladiator at the sign is enough to start the countdown
      if (everyone && !c.gatherAt) act({ type: 'pveGather', at: now + GATHER_MS });
      else if (!everyone && c.gatherAt) act({ type: 'pveGather', at: 0 });
      else if (c.gatherAt && now >= c.gatherAt) act({ type: 'pveAdvance' });
    }
  }


  // ------------------------------------------------- PvE brains + monster moves ---

  /** Is the host connected and sending decisions for the PvE bots? */
  aiFresh(F, now) {
    return Boolean(F.ai) && now - F.ai.at < AI_STALE_MS;
  }

  /**
   * The input of a PvE bot (monster or ally bot) this tick. The HOST's browser decides (pushAi);
   * only when it is silent (gone, or lagging for 0.7 s) the server thinks for the bot itself.
   */
  botDecision(id, F, now) {
    const s = this.getState();
    const enemy = isEnemyId(id);
    const kind = enemy ? this.player(id)?.kind : null;
    if (s.campaign && this.aiFresh(F, now)) {
      const inp = F.ai.input;
      F.ai.input = { ...inp, jump: false, dash: 0, attack: false, taunt: false }; // one-shot keys are used once
      if (F.ai.go) { this.startMove(F, F.ai.go, now); F.ai.go = null; }
      return inp;
    }
    const r = monsterThink(F.f, this.walkTargets(id, F), F.mem, kind, F.difficulty, SIM_DT, this.rand);
    if (r.go) this.startMove(F, r.go, now);
    return r.input;
  }

  /** The host's decisions: [[botId, packedInput, moveNumber], ...] (only the room's host, only for this match). */
  pushAi(from, msg) {
    const s = this.getState();
    if (!s.campaign || from !== s.hostId || msg?.m !== this.matchId || !Array.isArray(msg.d)) return;
    const now = this.now();
    for (const row of msg.d.slice(0, 16)) {
      if (!Array.isArray(row)) continue;
      const F = this.fighters.get(row[0]);
      if (!F?.bot || !this.player(row[0])?.alive) continue;
      const go = isEnemyId(row[0]) ? MOVE_BY_N[row[2]]?.id ?? null : null;
      F.ai = { input: decodeInput(row[1]), go: go ?? (F.ai?.go ?? null), at: now };
    }
  }

  /** Starts a move's windup — if it is a move of this monster's tier, off cooldown, and somebody is around. */
  startMove(F, moveId, now) {
    const kind = this.player(F.f.id)?.kind;
    const m = MOVES[moveId];
    if (!m || F.move || (F.cd[m.id] ?? 0) > now || !movesOf(kind).includes(m)) return;
    if (MOVE_CANCEL.has(F.f.state)) return;
    const foes = this.fightersFor(F.f.id).filter((f) => f.state !== 'fallen');
    let best = null;
    for (const f of foes) if (!best || Math.abs(f.x - F.f.x) < Math.abs(best.x - F.f.x)) best = f;
    if (!best || Math.abs(best.x - F.f.x) > m.range[1] * 1.6 + 150) return;
    const dir = Math.sign(best.x - F.f.x) || F.f.facing;
    F.f.facing = dir;
    F.cd[m.id] = now + (m.cool + WINDUP + m.strike + RECOVER) * 1000;
    F.move = { m, ph: 'wind', t: 0, dir, hit: new Set(), shots: 0 };
  }

  /** Runs the monster's current move (windup → strike → recovery) and returns the input to simulate. */
  moveTick(id, F, inp, frozen, now) {
    const f = F.f;
    const mv = F.move;
    if (!mv) return inp;
    if (MOVE_CANCEL.has(f.state)) { // hurt, knocked down or dead: the move is lost
      F.move = null;
      Object.assign(f, { mvi: 0, mph: 0, mtl: 0 });
      return inp;
    }
    if (frozen) return inp;
    const m = mv.m;
    const first = mv.t === 0;
    mv.t += SIM_DT;
    f.mvi = m.n;
    if (mv.ph === 'wind') {
      f.mph = 1;
      f.mtl = Math.min(1, mv.t / WINDUP);
      f.facing = mv.dir;
      if (mv.t >= WINDUP) { mv.ph = 'strike'; mv.t = 0; }
      return { ...NO_INPUT };
    }
    if (mv.ph === 'strike') {
      f.mph = 2;
      f.mtl = Math.min(1, mv.t / m.strike);
      let out = { ...NO_INPUT };
      if (m.shape === 'leap') out = first ? { ...NO_INPUT, x: mv.dir, jump: true, jumpHeld: true, dash: mv.dir } : { ...NO_INPUT, x: mv.dir, jumpHeld: mv.t < 0.2 };
      else if (m.shape === 'lane') out = { ...NO_INPUT, x: mv.dir, dash: first ? mv.dir : 0 };
      this.moveHits(id, F, mv, first, now);
      if (mv.t >= m.strike) { mv.ph = 'rec'; mv.t = 0; }
      return out;
    }
    f.mph = 3; // recovery: standing open
    f.mtl = 0;
    if (mv.t >= RECOVER) { F.move = null; Object.assign(f, { mvi: 0, mph: 0, mtl: 0 }); }
    return { ...NO_INPUT };
  }

  /** Who the strike of a move reaches this tick. */
  moveHits(id, F, mv, first, now) {
    const f = F.f;
    const m = mv.m;
    const victims = this.fightersFor(id).filter((v) => v.state !== 'fallen');
    const hit = (v, last = false) => {
      if (mv.hit.has(v.id) || (this.mercyUntil.get(v.id) ?? 0) > now || !this.player(v.id)?.alive) return;
      mv.hit.add(v.id);
      const { dmg, crit } = computeDamage(m.ratio, this.player(id)?.stats, this.player(v.id)?.stats);
      this.mercyUntil.set(v.id, now + (PHYS.hitGuard * 1000) / TIME_SCALE);
      // the same two properties as a gladiator's attack: `knockdowns` always, `knockdownsInAir` only off the ground, and a multi-hit move can knock down on its last hit only (`knockdownsLast`)
      const knockdown = Boolean(m.knockdowns || (m.knockdownsInAir && !v.grounded) || (m.knockdownsLast && last));
      this.dispatch({ type: 'hit', by: id, victim: v.id, dir: Math.sign(v.x - f.x) || f.facing, dmg, crit, knockdown });
      this.onState();
    };
    for (const v of victims) {
      if (!canBeHit(v)) continue;
      const dx = v.x - f.x;
      const dy = v.y - f.y;
      if (m.shape === 'ring') {
        if (first && Math.abs(dx) <= m.r && dy > -m.jump && dy < 80) hit(v); // a jump over the wave clears it
      } else if (m.shape === 'front') {
        const n = m.hits.filter((t) => t <= mv.t).length; // the claws land at their moments
        if (n > mv.shots) {
          mv.shots = n;
          mv.hit.clear();
          if (Math.sign(dx) === mv.dir && Math.abs(dx) <= m.w && dy > -m.h && dy < 30) hit(v, n === m.hits.length);
        }
      } else if (Math.abs(dx) <= PHYS.width + 30 && Math.abs(dy) <= m.h) hit(v); // a body slam
    }
    if (m.shape === 'front' && mv.shots === 0) return;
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

  /** What body-blocks `id`: its enemies' bodies (the campaign's monsters; in PvP the opponents; never allies). */
  solidsFor(id) {
    const s = this.getState();
    if (isEnemyId(id)) return null;
    const out = [];
    if (!s.campaign) { // PvP: the opponents' bodies block, the allies' (Team Clash) do not
      for (const p of s.players) {
        const f = p.alive && p.id !== id && !allies(s, id, p.id) ? this.fighters.get(p.id)?.f : null;
        if (f && f.state !== 'fallen') out.push(hurtbox(f));
      }
      return out;
    }
    for (const e of s.campaign.enemies) {
      const f = e.alive ? this.fighters.get(e.id)?.f : null;
      if (f && f.state !== 'fallen') out.push(blockBox(f, e.kind));
    }
    return out;
  }

  stepOne(id, F, input, frozen) {
    F.f.mpRegen = this.player(id)?.stats?.mpRegen; // each fighter's own MP regeneration stat
    F.f.weapon = this.player(id)?.weapon ?? 'sword'; // and its weapon (decides its moves)
    F.f.fatal = Boolean(this.player(id)?.fatal); // (the bots look at it: a Fatal target is finished with a knockdown)
    stepFighter(F.f, input, SIM_DT, frozen, this.solidsFor(id));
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
      if (!p?.alive) { // dead: its projectiles are still in the air
        if (!frozen) stepProjectiles(F.f, SIM_DT);
        continue;
      }
      if (F.bot) {
        let inp = frozen || F.f.freeze > 0 ? null : this.botDecision(id, F, now);
        if (inp && s.campaign?.phase === 'clear' && !isEnemyId(id)) inp = this.toTheSign(F.f, inp, s.campaign.waypoint);
        if (isEnemyId(id)) inp = this.moveTick(id, F, inp, frozen, now);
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
    this.carry();
    this.freezeAroundSpecials(s);
    this.hist.push(new Map([...this.fighters].map(([id, F]) => [id, cloneFighter(F.f)])));
    if (this.hist.length > HISTORY) this.hist.shift();
    if (!frozen) {
      this.referee(now);
      this.campaignTick(now);
    }
    this.ticks++;
  }

  /** The spear's impale: whoever is held on a point is carried round by its owner. */
  carry() {
    for (const F of this.fighters.values()) {
      if (F.f.state !== 'impaled') continue;
      carryImpaled(F.f, this.fighters.get(F.f.held)?.f);
    }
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
        if (F && q.alive && !(q.id === p.id && !freezesCaster(f))) timeFreeze(f.x, f.y, F.f); // (the spear's spin leaves its caster free)
      }
    }
  }

  referee(now) {
    const st = this.getState();
    const players = st.players;
    const everyone = [...players, ...(st.campaign?.enemies ?? [])];
    const aliveIds = everyone.filter((p) => p.alive).map((p) => p.id);
    // attackers: the living, and the dead whose arrows or chariot are still flying (only those can hit, see below)
    const attackers = everyone.filter((p) => p.alive || this.fighters.get(p.id)?.f.arrows?.length || this.fighters.get(p.id)?.f.chariot).map((p) => p.id);
    for (const aid of attackers) {
      const A = this.fighters.get(aid);
      if (!A) continue;
      const dead = !this.player(aid)?.alive;
      // Victims as the attacker saw them: rewound by ping + interpolation delay.
      const ms = A.bot ? 0 : Math.min(MAX_REWIND_MS, (this.rttOf(aid) || 0) + INTERP_MS);
      const back = Math.min(this.hist.length - 1, Math.round((ms / 1000) / SIM_DT));
      const past = this.hist[this.hist.length - 1 - back];
      const bodies = [{ id: aid, f: dead ? { ...A.f, state: 'fallen' } : A.f }]; // a dead fighter's own blows are over; its projectiles (shared objects) go on
      for (const vid of aliveIds) if (vid !== aid && this.fighters.has(vid)) bodies.push({ id: vid, f: past?.get(vid) ?? this.fighters.get(vid).f });
      for (const hit of findHits(bodies, this.seenSwings, aid)) {
        if ((this.mercyUntil.get(hit.victim) ?? 0) > now && !(hit.win > 0)) continue; // (a multi-hit move's later windows are fast on purpose)
        if (!this.player(hit.victim)?.alive || (!this.player(hit.by)?.alive && !PROJECTILE_KINDS.has(hit.kind))) continue;
        if (st.campaign && isEnemyId(hit.by) === isEnemyId(hit.victim)) continue; // one team: no friendly fire
        if (allies(st, hit.by, hit.victim)) continue; // Team Clash too
        // no mercy any more: a down makes the victim untargetable itself. This is only a short guard against a rewound
        // body (lag compensation) being hit twice by the same blow.
        this.mercyUntil.set(hit.victim, now + (PHYS.hitGuard * 1000) / TIME_SCALE);
        // attack_ratio × attack × 1/(100 + defense), see arena/stats.js
        const calc = computeDamage(hit.ratio, this.player(hit.by)?.stats, this.player(hit.victim)?.stats);
        const dmg = hit.blocked ? Math.max(1, Math.round(calc.dmg * PHYS.blockFactor)) : calc.dmg; // a blocked arrow: 30% of the damage
        const VF = this.fighters.get(hit.victim)?.f;
        const knockdown = hit.knockdown || (!hit.blocked && VF && chargeBreaks(VF)); // breaking a charge knocks down too (it finishes a Fatal fighter)
        if (hit.kind === 'flame' && !hit.blocked) { // five flame hits on one target within two seconds ignite it
          const key = `${hit.by}>${hit.victim}`;
          let c = this.flameCount.get(key);
          if (!c || now > c.until) c = { n: 0, until: now + 2000 / TIME_SCALE };
          c.n += 1;
          this.flameCount.set(key, c);
          if (c.n === 5) {
            this.flameCount.delete(key);
            this.burns.set(hit.victim, { by: hit.by, ratio: hit.ratio * PHYS.burnShare, until: now + 3000 / TIME_SCALE, next: now + 1000 / TIME_SCALE });
          }
        }
        this.dispatch({ type: 'hit', by: hit.by, victim: hit.victim, dir: hit.dir, dmg, crit: calc.crit, knockdown, kind: hit.kind, fx: hit.fx, blocked: hit.blocked });
        this.onState();
      }
    }
    for (const [vid, b] of this.burns) { // ignited fighters burn: once a second, a share of the flame's damage ratio
      const VF = this.fighters.get(vid)?.f;
      if (!this.player(vid)?.alive || now > b.until) { this.burns.delete(vid); if (VF) VF.burn = false; continue; }
      if (VF) VF.burn = true;
      if (now >= b.next) {
        b.next += 1000 / TIME_SCALE;
        const calc = computeDamage(b.ratio, this.player(b.by)?.stats, this.player(vid)?.stats);
        this.dispatch({ type: 'hit', by: b.by, victim: vid, dir: 1, dmg: calc.dmg, crit: false, knockdown: false, kind: 'burn' });
        this.onState();
      }
    }
    if (now >= this.nextRegen) { // health regeneration ticks once a second
      this.nextRegen = now + 1000;
      if (players.some((p) => p.alive && !p.fatal && p.hp < p.maxHp && (p.stats?.healthRegen ?? 0) > 0)) {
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
    const d = this.getState().drop;
    if (d && d.seq > this.lastDropSeq) { // debug: an idle bot dropped somewhere else
      this.lastDropSeq = d.seq;
      const f = this.fighters.get(d.id)?.f;
      if (f && f.state !== 'fallen') Object.assign(f, { x: Math.max(MAP.left + 24, Math.min(MAP.right - 24, d.x)), y: d.y, vx: 0, vy: 0, grounded: false, platform: -1 });
    }
    const h = this.getState().lastHit;
    if (!h || h.seq <= this.lastHitSeq) return;
    this.lastHitSeq = h.seq;
    const F = this.fighters.get(h.victim);
    if (F && !h.fall) applyHitEffect(F.f, h);
  }

  /** What `id` is told every snapshot: the others (compact), its own fighter in full, and the last input it was simulated with. */
  snapshot(id) {
    const fs = [];
    for (const [fid, F] of this.fighters) if (fid !== id) fs.push(pack(F.f));
    const me = this.fighters.get(id);
    const out = { fs, ack: me?.ack ?? 0, me: me && !me.bot ? cloneFighter(me.f) : null };
    const s = this.getState();
    if (s.campaign && id === s.hostId && ++this.snapN % 2 === 0) { // the host thinks for the PvE bots: it gets their full state
      out.ai = [];
      for (const [fid, F] of this.fighters) if (F.bot && this.player(fid)?.alive) out.ai.push({ ...cloneFighter(F.f), kind: isEnemyId(fid) ? this.player(fid)?.kind : null });
    }
    return out;
  }
}
