// One match in the arena: runs the simulation and keeps everyone in sync.
//
// Who simulates what:
//   • every browser simulates ITS OWN fighter from its own input, so movement
//     feels instant no matter the ping;
//   • the host also simulates the bots;
//   • clients send their fighter to the host ~30×/s ({t:'me'}), and the host
//     relays everyone's fighters to everyone ~30×/s ({t:'arena'});
//   • other fighters are drawn INTERP_MS in the past, smoothly interpolated
//     between the two snapshots around that moment.
//
// The host is the referee: it checks every active sword swing against every
// body, and turns a connecting one into a 'hit' action on the reliable game
// state (game.js), which takes the health and decides eliminations. When that
// state arrives, the victim's own browser applies the knockback.
//
// Pits: a fighter that falls into one goes into the 'fallen' state in its own
// browser's simulation. The host sees that (new fallId) and dispatches a
// 'fall' action (2 damage). After PHYS.respawnTime the owner puts its fighter
// back on the safe spot farthest from everyone else.
//
//   const m = startMatch({ session, input });
//   m.pump();             advance the simulation to "now" (call every frame)
//   m.view()              [{ id, f, local }] fighters to draw
//   m.onState(state)      call for every new game state
//   m.stop()

import { computeDamage } from './stats.js';
import { SIM_DT, TIME_SCALE, setMap, spawnFighter, stepFighter, respawnFighter, farthestSpot, timeFreeze, applyHit, knockDown, pin, findHits, pack, unpack, PHYS } from './sim.js';
import { botInput } from './bot.js';
import { applyTuning } from './tuning.js';
import { rebuildAnims } from './sprites.js';

const SEND_EVERY = 2; // simulation steps per network update (60 Hz / 2 = 30 Hz)
export const INTERP_MS = 100; // how far in the past remote fighters are drawn
const KEEP_SNAPS = 30;

export function startMatch({ session, input }) {
  const { myId, isHost } = session;
  const s0 = session.state;
  const matchId = s0.matchId;
  const player = (id) => session.state.players.find((p) => p.id === id);
  const alive = (id) => Boolean(player(id)?.alive);
  const playing = () => session.state.phase === 'playing' && session.state.matchId === matchId;
  setMap(s0.settings.map); // before spawning: start spots depend on the map
  applyTuning(s0.matchTuning); // debug mode's gameplay values ({} = the normal game), same on every peer
  rebuildAnims(); // animations follow the (possibly tuned) move durations

  // Fighters this browser simulates: me, plus the bots if I'm the host.
  const locals = new Map();
  for (const p of s0.players) {
    if (p.id === myId || (isHost && p.bot)) {
      locals.set(p.id, { f: spawnFighter(p.id, p.seat), bot: Boolean(p.bot), difficulty: p.difficulty, mem: {} });
    }
  }
  // Everyone else: a short history of snapshots, stamped with host time.
  const remotes = new Map();
  for (const p of s0.players) {
    if (!locals.has(p.id)) remotes.set(p.id, { snaps: [{ t: session.now(), f: spawnFighter(p.id, p.seat) }] });
  }

  let lastHitSeq = s0.lastHit?.seq ?? 0;
  const seenSwings = new Set(); // referee: "attacker:swing:victim" already counted
  const mercyUntil = new Map(); // referee: victim id → host time until they can be hit again
  const seenFalls = new Map(); // referee: fighter id → last fallId turned into damage
  const seenSpecials = new Map(); // fighter id → last special (spId) whose freeze I've applied
  let nextRegen = 0; // referee: host time of the next health-regeneration tick
  let acc = 0;
  let last = performance.now();
  let steps = 0;

  const latestOf = (id) => {
    const r = remotes.get(id);
    return r ? r.snaps[r.snaps.length - 1].f : locals.get(id)?.f;
  };

  function step() {
    const s = session.state;
    const now = session.now();
    const frozen = !playing() || now < s.startsAt;
    const myInput = input.sample(); // always drain the input queue, even while frozen/dead
    const fightersFor = (id) =>
      s.players.filter((p) => p.alive && p.id !== id).map((p) => latestOf(p.id)).filter(Boolean);

    for (const [id, L] of locals) {
      if (!alive(id)) continue;
      const inp = L.bot ? (frozen || L.f.freeze > 0 ? null : botInput(L.f, fightersFor(id), L.mem, L.difficulty, SIM_DT)) : myInput;
      L.f.mpRegen = player(id)?.stats?.mpRegen; // each fighter's own MP regeneration stat
      stepFighter(L.f, inp, SIM_DT, frozen);
      if (L.f.state === 'fallen' && L.f.t >= PHYS.respawnTime * TIME_SCALE) { // f.t is game time; respawnTime is real seconds
        respawnFighter(L.f, farthestSpot(fightersFor(id).filter((f) => f.state !== 'fallen').map((f) => f.x)));
      }
    }
    freezeAroundSpecials(s);
    if (isHost && !frozen) referee(now);
    if (++steps % SEND_EVERY === 0) send(now);
  }

  // A special just started (its spId went up)? Freeze the fighters I simulate
  // that are close to it — including the caster itself, if it's mine.
  function freezeAroundSpecials(s) {
    for (const p of s.players) {
      const f = latestOf(p.id);
      if (!f || !p.alive) continue;
      const sp = f.spId ?? 0;
      if (sp <= (seenSpecials.get(p.id) ?? 0)) continue;
      seenSpecials.set(p.id, sp);
      for (const [id, L] of locals) if (alive(id)) timeFreeze(f.x, f.y, L.f);
    }
  }

  function referee(now) {
    const bodies = session.state.players.filter((p) => p.alive).map((p) => ({ id: p.id, f: latestOf(p.id) })).filter((b) => b.f);
    for (const hit of findHits(bodies, seenSwings)) {
      if ((mercyUntil.get(hit.victim) ?? 0) > now) continue;
      // a sweep gives no mercy (the plunge has to land); the pin's lasts while they lie there
      const mercy = hit.kind === 'sweep' || hit.kind === 'chain' ? 0 : hit.kind === 'pin' ? PHYS.invulnerable + PHYS.knockedDownTime - PHYS.pinnedAt : PHYS.invulnerable;
      if (mercy) mercyUntil.set(hit.victim, now + (mercy * 1000) / TIME_SCALE);
      // attack_ratio × attack × 1/(100 + defense), see arena/stats.js
      const { dmg, crit } = computeDamage(hit.ratio, player(hit.by)?.stats, player(hit.victim)?.stats);
      session.dispatch({ type: 'hit', by: hit.by, victim: hit.victim, dir: hit.dir, dmg, crit, kind: hit.kind });
    }
    if (now >= nextRegen) { // health regeneration ticks once a second
      nextRegen = now + 1000;
      if (session.state.players.some((p) => p.alive && p.hp < p.maxHp && (p.stats?.healthRegen ?? 0) > 0)) session.dispatch({ type: 'regen' });
    }
    if (seenSwings.size > 500) seenSwings.clear(); // old swings are long over
    for (const b of bodies) {
      if (b.f.state !== 'fallen' || (seenFalls.get(b.id) ?? 0) >= b.f.fallId) continue;
      seenFalls.set(b.id, b.f.fallId);
      session.dispatch({ type: 'fall', victim: b.id });
    }
  }

  function send(now) {
    if (isHost) {
      const fs = session.state.players.map((p) => latestOf(p.id)).filter(Boolean).map(pack);
      session.sendArena({ t: 'arena', m: matchId, at: now, fs });
    } else {
      const me = locals.get(myId);
      if (me && alive(myId)) session.sendArena({ t: 'me', m: matchId, f: pack(me.f) });
    }
  }

  function pushSnap(id, t, f) {
    const r = remotes.get(id);
    if (!r) return;
    const lastSnap = r.snaps[r.snaps.length - 1];
    if (lastSnap && t < lastSnap.t) return; // out of order
    r.snaps.push({ t, f });
    if (r.snaps.length > KEEP_SNAPS) r.snaps.shift();
  }

  session.onArena = (msg, from) => {
    if (msg.m !== matchId) return;
    if (isHost && msg.t === 'me' && remotes.has(from)) {
      pushSnap(from, session.now(), { ...unpack(msg.f), id: from }); // a client can only move itself
    } else if (!isHost && msg.t === 'arena' && Array.isArray(msg.fs)) {
      for (const o of msg.fs) if (o?.id !== myId) pushSnap(o.id, msg.at, unpack(o));
    }
  };

  /** Where a remote fighter was at host time t (interpolated). */
  function remoteAt(r, t) {
    const snaps = r.snaps;
    let b = snaps.findIndex((x) => x.t >= t);
    if (b === -1) return snaps[snaps.length - 1].f; // newer than anything we have: hold the latest
    if (b === 0) return snaps[0].f;
    const A = snaps[b - 1];
    const B = snaps[b];
    const k = (t - A.t) / Math.max(1, B.t - A.t);
    const out = { ...B.f, x: A.f.x + (B.f.x - A.f.x) * k, y: A.f.y + (B.f.y - A.f.y) * k, t: B.f.state === A.f.state ? A.f.t + (B.f.t - A.f.t) * k : B.f.t };
    // a chariot glides smoothly too (its position follows from its age)
    if (A.f.chariot && B.f.chariot && A.f.chariot.id === B.f.chariot.id) out.chariot = { ...B.f.chariot, age: A.f.chariot.age + (B.f.chariot.age - A.f.chariot.age) * k };
    return out;
  }

  return {
    pump() {
      const t = performance.now();
      acc += Math.min(250, t - last) / 1000;
      last = t;
      while (acc >= SIM_DT) {
        step();
        acc -= SIM_DT;
      }
    },
    view() {
      const t = session.now() - INTERP_MS;
      const out = [];
      for (const p of session.state.players) {
        const L = locals.get(p.id);
        if (L) out.push({ id: p.id, f: L.f, local: true });
        else if (remotes.has(p.id)) out.push({ id: p.id, f: remoteAt(remotes.get(p.id), t), local: false });
      }
      return out;
    },
    onState(s) {
      const h = s.lastHit;
      if (h && h.seq > lastHitSeq) {
        lastHitSeq = h.seq;
        const L = locals.get(h.victim);
        if (L && !h.fall) (h.kind === 'sweep' ? knockDown : h.kind === 'pin' ? pin : (f, d) => applyHit(f, d, h.kind === 'chain'))(L.f, h.dir);
      }
    },
    /** My own fighter (null when spectating). */
    me: () => locals.get(myId)?.f ?? null,
    stop() {
      session.onArena = () => {};
    },
  };
}
