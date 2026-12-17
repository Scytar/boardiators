// One match, seen from a client of the authoritative server.
//
// The server simulates everything (arena/authority.js). This file makes it feel
// instant anyway:
//
//   • PREDICTION: my own fighter is stepped locally from my input, right away,
//     with the very same sim the server runs. Every step is also sent to the
//     server as an input frame with a sequence number.
//   • RECONCILIATION: each snapshot carries my fighter as the server has it plus
//     `ack`, the last input frame it used. I put my fighter there and replay the
//     frames the server hasn't seen yet. When prediction was right (it nearly
//     always is) nothing moves; when it was wrong (I got hit, pushed by a special,
//     respawned) a small error is smoothed away, a big one snaps.
//   • INTERPOLATION: everybody else is drawn INTERP_MS in the past, between the
//     two snapshots around that moment (server clock).
//
//   const m = startNetMatch({ session, input });
//   m.pump();  m.view();  m.onState(state);  m.me();  m.stop();

import { blockBox } from './monster.js';
import { SIM_DT, hurtbox, spawnFighter, stepFighter, stepProjectiles, timeFreeze, freezesCaster, applyHitEffect, unpack } from './sim.js';
import { applyTuning } from './tuning.js';
import { setMap } from './sim.js';
import { spawnSlot, allies } from '../game.js';
import { rebuildAnims } from './sprites.js';
import { INTERP_MS, cloneFighter } from './authority.js';
import { encodeInput } from './inputcodec.js';
import { monsterThink, MOVES } from './monster.js';
import { DIFFICULTIES } from './campaign.js';

const KEEP_SNAPS = 30;
const MAX_PENDING = 120; // two seconds of unanswered inputs: the server has stopped listening
const SNAP_ERROR = 40; // px: a bigger prediction error than this snaps instead of easing
const EASE = 12; // 1/s: how fast a small error fades

export function startNetMatch({ session, input, clock = () => performance.now(), rebuild = rebuildAnims }) {
  const { myId } = session;
  const s0 = session.state;
  const matchId = s0.matchId;
  const player = (id) => session.state.players.find((p) => p.id === id);
  const playing = () => session.state.phase === 'playing' && session.state.matchId === matchId;
  if (session.room?.authority) session.room.authority.activate(); // offline: the room in this page already set the sim up
  else {
    setMap(s0.settings.map); // before spawning: start spots depend on the map
    applyTuning(s0.matchTuning); // debug mode's gameplay values ({} = the normal game), same as the server's
  }
  rebuild(); // animations follow the (possibly tuned) move durations

  if (s0.campaign) setMap(s0.campaign.map);
  const mySeat = player(myId)?.seat ?? 0;
  let mine = spawnFighter(myId, mySeat, spawnSlot(s0, myId));
  const remotes = new Map();
  for (const p of s0.players) if (p.id !== myId) remotes.set(p.id, { snaps: [{ t: session.now(), f: spawnFighter(p.id, p.seat, spawnSlot(s0, p.id)) }] });

  let seq = 0;
  let pending = []; // frames sent but not yet acknowledged: { seq, input, frozen }
  const offset = { x: 0, y: 0 }; // visual error left over from a correction, fading out
  let lastHitSeq = s0.lastHit?.seq ?? 0;
  let acc = 0;
  let last = clock();

  let stage = s0.campaign?.stage ?? -1;
  const isFrozen = () => !playing() || session.now() < session.state.startsAt;

  function stepMine(inp, frozen) {
    const before = mine.spId ?? 0;
    mine.mpRegen = player(myId)?.stats?.mpRegen;
    mine.weapon = player(myId)?.weapon ?? 'sword';
    // the enemies' bodies block me (their latest known positions), like on the server
    const st = session.state;
    const solids = !st.campaign
      ? st.players.filter((p) => p.alive && p.id !== myId && !allies(st, myId, p.id)).map((p) => remotes.get(p.id)?.snaps.at(-1)?.f).filter((f) => f && f.state !== 'fallen').map(hurtbox)
      : session.state.campaign.enemies.filter((e) => e.alive).map((e) => [remotes.get(e.id)?.snaps.at(-1)?.f, e.kind]).filter(([f]) => f && f.state !== 'fallen').map(([f, kind]) => blockBox(f, kind));
    stepFighter(mine, inp, SIM_DT, frozen, solids);
    if ((mine.spId ?? 0) > before && freezesCaster(mine)) timeFreeze(mine.x, mine.y, mine); // my own special freezes me, like on the server
  }

  function step(out) {
    const inp = input.sample(); // always drain the input queue, even while frozen/dead
    if (!player(myId)?.alive) { // dead: nothing to send, but what I loosed is still flying
      stepProjectiles(mine, SIM_DT);
      return;
    }
    const frozen = isFrozen();
    const frame = { seq: ++seq, input: inp, frozen };
    pending.push(frame);
    if (pending.length > MAX_PENDING) pending.shift();
    out.push([frame.seq, encodeInput(inp)]);
    stepMine(inp, frozen);
  }

  function reconcile(msg) {
    if (!msg.me) return;
    const shownX = mine.x + offset.x;
    const shownY = mine.y + offset.y;
    mine = { ...msg.me, chariot: msg.me.chariot ? { ...msg.me.chariot } : null, arrows: (msg.me.arrows ?? []).map((a) => ({ ...a })) };
    pending = pending.filter((fr) => fr.seq > msg.ack);
    if (player(myId)?.alive) for (const fr of pending) stepMine(fr.input, fr.frozen);
    const ex = shownX - mine.x;
    const ey = shownY - mine.y;
    if (Math.hypot(ex, ey) < SNAP_ERROR) {
      offset.x = ex;
      offset.y = ey;
    } else offset.x = offset.y = 0;
  }

  function pushSnap(id, t, f) {
    let r = remotes.get(id);
    if (!r) {
      if (id[0] !== 'e') return; // enemies appear in the campaign as waves come in
      remotes.set(id, (r = { snaps: [] }));
    }
    const lastSnap = r.snaps[r.snaps.length - 1];
    if (lastSnap && t < lastSnap.t) return; // out of order
    r.snaps.push({ t, f });
    if (r.snaps.length > KEEP_SNAPS) r.snaps.shift();
  }

  // The HOST decides for the PvE bots (monsters and ally bots): the server sends their state, this
  // runs the AI and sends the inputs back (the server simulates; it only thinks itself if we go quiet).
  const aiMem = new Map();
  let lastAi = clock();
  function hostAi(msg) {
    const st = session.state;
    const now = clock();
    const dt = Math.min(0.25, (now - lastAi) / 1000);
    lastAi = now;
    if (!playing()) return;
    const humans = st.players.filter((p) => p.alive).map((p) => (p.id === myId ? mine : remotes.get(p.id)?.snaps.at(-1)?.f)).filter(Boolean);
    const foes = (st.campaign?.enemies ?? []).filter((e) => e.alive).map((e) => remotes.get(e.id)?.snaps.at(-1)?.f).filter(Boolean);
    const out = [];
    for (const o of msg.ai) {
      const mem = aiMem.get(o.id) ?? {};
      aiMem.set(o.id, mem);
      const ent = o.kind ? st.campaign?.enemies.find((e) => e.id === o.id) : st.players.find((p) => p.id === o.id);
      const diff = o.kind ? DIFFICULTIES[st.campaign?.difficulty]?.react ?? 1 : ent?.difficulty;
      const r = monsterThink(o, o.kind ? humans : foes, mem, o.kind, diff, dt, Math.random);
      out.push([o.id, encodeInput(r.input), r.go ? MOVES[r.go].n : 0]);
    }
    if (out.length) session.sendAi(msg.m, out);
  }

  session.onSnap = (msg) => {
    if (msg.m !== matchId) return;
    if (msg.ai && session.isHost && session.state.campaign) hostAi(msg);
    for (const o of msg.fs ?? []) if (o?.id !== myId) pushSnap(o.id, msg.at, unpack(o));
    reconcile(msg);
  };

  /** Where a remote fighter was at server time t (interpolated). */
  function remoteAt(r, t) {
    const snaps = r.snaps;
    const b = snaps.findIndex((x) => x.t >= t);
    if (b === -1) return snaps[snaps.length - 1].f; // newer than anything we have: hold the latest
    if (b === 0) return snaps[0].f;
    const A = snaps[b - 1];
    const B = snaps[b];
    const k = (t - A.t) / Math.max(1, B.t - A.t);
    const out = { ...B.f, x: A.f.x + (B.f.x - A.f.x) * k, y: A.f.y + (B.f.y - A.f.y) * k, t: B.f.state === A.f.state ? A.f.t + (B.f.t - A.f.t) * k : B.f.t };
    // a chariot glides smoothly too (its position follows from its age)
    if (A.f.chariot && B.f.chariot && A.f.chariot.id === B.f.chariot.id) out.chariot = { ...B.f.chariot, age: A.f.chariot.age + (B.f.chariot.age - A.f.chariot.age) * k };
    // arrows too: each one glides from where the older snapshot had it
    if (B.f.arrows?.length) out.arrows = B.f.arrows.map((ar) => { const o = A.f.arrows?.find((x) => x.id === ar.id); return o ? { ...ar, age: o.age + (ar.age - o.age) * k } : ar; });
    return out;
  }

  return {
    pump() {
      const t = clock();
      const dt = Math.min(250, t - last) / 1000;
      acc += dt;
      last = t;
      const k = Math.exp(-EASE * dt);
      offset.x *= k;
      offset.y *= k;
      const out = [];
      while (acc >= SIM_DT) {
        step(out);
        acc -= SIM_DT;
      }
      if (out.length) session.sendInputs(out);
    },
    view() {
      const t = session.now() - INTERP_MS;
      const out = [];
      for (const e of session.state.campaign?.enemies ?? []) if (e.alive && remotes.get(e.id)?.snaps.length) out.push({ id: e.id, f: remoteAt(remotes.get(e.id), t), local: false });
      for (const p of session.state.players) {
        if (p.id === myId) {
          const f = Math.abs(offset.x) + Math.abs(offset.y) > 0.05 ? { ...mine, x: mine.x + offset.x, y: mine.y + offset.y } : mine;
          out.push({ id: p.id, f, local: true });
        } else if (remotes.has(p.id)) out.push({ id: p.id, f: remoteAt(remotes.get(p.id), t), local: false });
      }
      return out;
    },
    onState(s) {
      if (s.campaign && s.campaign.stage !== stage) { // the party moved on: the next map, everybody back at its start
        stage = s.campaign.stage;
        setMap(s.campaign.map);
        mine = spawnFighter(myId, mySeat, spawnSlot(s, myId));
        pending = [];
        offset.x = offset.y = 0;
        remotes.clear();
        for (const p of s.players) if (p.id !== myId) remotes.set(p.id, { snaps: [{ t: session.now(), f: spawnFighter(p.id, p.seat, spawnSlot(s, p.id)) }] });
      }
      const h = s.lastHit;
      if (h && h.seq > lastHitSeq) {
        lastHitSeq = h.seq;
        // The server already knocked me back; do it here too, at once, instead of waiting for the next snapshot.
        if (h.victim === myId && !h.fall) applyHitEffect(mine, h);
      }
    },
    /** My own fighter (the predicted one). */
    me: () => mine,
    stop() {
      session.onSnap = () => {};
    },
  };
}

export { cloneFighter };
