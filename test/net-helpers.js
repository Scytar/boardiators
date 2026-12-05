// A virtual network for the netcode tests: one Hub (the server), clients behind
// loopback transports with a fake latency, and a clock we advance by hand — so
// tests are fast and exactly repeatable.
import { Hub } from '../src/hub.js';
import { loopbackTransport } from '../src/loopback.js';
import { connect } from '../src/session.js';
import { startNetMatch } from '../src/arena/netmatch.js';

const open = new Set();
/** Stops every session timer and room of every world made so far (so the test process can exit). */
export function closeWorlds() {
  for (const w of open) w.close();
  open.clear();
}

export function world({ seed = 1 } = {}) {
  let t = 1_000_000;
  let s = seed;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const timers = [];
  const schedule = (fn, ms) => timers.push({ at: t + ms, n: timers.length, fn });
  const hub = new Hub({ now: () => t, autoRun: false, rand });
  const clients = [];
  const w = {
    hub, clock: () => t, rand,
    get now() { return t; },
    async client(name, { room = 'new', latency = 0, jitter = 0 } = {}) {
      const transport = loopbackTransport({ hub, latency, jitter, schedule, clock: () => t, rand });
      const p = connect(transport, { room, name, clock: () => t });
      await w.run(latency * 2 + 50, p);
      const session = await p;
      const ctl = { x: 0, down: false, jumpHeld: false, attackHeld: false, jump: false, dash: 0, attack: false, taunt: false };
      const input = {
        sample() {
          const out = { ...ctl };
          ctl.jump = ctl.attack = ctl.taunt = false;
          ctl.dash = 0;
          return out;
        },
        reset() {},
      };
      const c = { name, session, ctl, input, match: null, transport };
      session.onState = (st) => c.match?.onState(st);
      clients.push(c);
      return c;
    },
    startMatch(c) {
      c.match = startNetMatch({ session: c.session, input: c.input, clock: () => t, rebuild: () => {} });
      return c.match;
    },
    /** Advance `ms` of virtual time in 1 ms steps; `until` (optional promise) just lets pending promises settle. */
    async run(ms, until) {
      for (let i = 0; i < ms; i++) {
        t += 1;
        timers.sort((a, b) => a.at - b.at || a.n - b.n);
        while (timers.length && timers[0].at <= t) timers.shift().fn();
        for (const r of hub.rooms.values()) r.pump(t);
        for (const c of clients) c.match?.pump();
        if (i % 25 === 0) await Promise.resolve();
      }
      await until?.catch?.(() => {});
    },
    room: () => [...hub.rooms.values()][0],
    close() {
      for (const c of clients) c.session.leave();
      hub.closeAll();
    },
  };
  open.add(w);
  return w;
}
