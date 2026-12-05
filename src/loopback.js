// A "server" inside the page: the same Hub and Rooms the Node server runs, with
// the connection replaced by function calls. Used for offline play (you vs
// bots, no server needed) and by the tests. Because it is the real thing, the
// client code can't tell the difference — it predicts and reconciles just the same.
//
//   const t = loopbackTransport({ latency: 80, jitter: 20 });   // optional fake network
//   const session = await connect(t, { room: 'new', name: 'Ana' });
//
// latency/jitter are one-way ms, applied in both directions; delivery stays in
// order, like a TCP connection. `schedule(fn, ms)` and `clock()` can be replaced
// (tests use a virtual clock).

import { Hub } from './hub.js';

let sharedHub = null;

export function loopbackHub(opts) {
  sharedHub ??= new Hub(opts);
  return sharedHub;
}

export function loopbackTransport({ hub = loopbackHub(), latency = 0, jitter = 0, schedule = (fn, ms) => setTimeout(fn, ms), clock = Date.now, rand = Math.random } = {}) {
  const t = { onmessage: () => {}, onclose: () => {}, local: true };
  let lastIn = 0; // keeps each direction in order
  let lastOut = 0;
  let closed = false;
  const lag = () => Math.max(0, latency + (rand() * 2 - 1) * jitter);
  const queue = (dir, fn) => {
    const at = Math.max(dir === 'in' ? lastIn : lastOut, clock() + lag());
    if (dir === 'in') lastIn = at;
    else lastOut = at;
    const wait = at - clock();
    if (wait <= 0 && latency === 0 && jitter === 0) fn();
    else schedule(fn, Math.max(0, wait));
  };
  const peer = hub.connect({
    send: (m) => queue('out', () => !closed && t.onmessage(JSON.parse(JSON.stringify(m)))), // a copy: nothing is shared with the server side
    close: () => {
      if (closed) return;
      closed = true;
      t.onclose('Disconnected');
    },
  });
  Object.defineProperty(t, 'room', { get: () => peer.room }); // the in-page Room once joined (for the page and tests)
  t.send = (m) => queue('in', () => !closed && peer.message(JSON.parse(JSON.stringify(m))));
  t.close = () => {
    if (closed) return;
    closed = true;
    peer.closed();
  };
  return t;
}
