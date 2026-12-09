// Session = the client's connection to a room on the game server.
//
//   client --{t:'hello'}--> server, which answers --{t:'welcome'}-->, then keeps
//   sending --{t:'state', state}-->  (lobby, hits, health: game.js) on every change
//   and  --{t:'snap', …}-->  30×/s while a match runs (the arena: arena/netmatch.js).
//   client --{t:'action', action}--> asks for a change; the server's reducer
//   decides and answers everybody with the new state (or the asker with an error).
//   client --{t:'in', f:[[seq, bits]…]}--> its inputs, one frame per simulation step.
//
// The same session works over any transport — a WebSocket to the server, or the
// in-page loopback (loopback.js) for offline play. A transport is
//   { send(obj), close(), onmessage(obj), onclose(reason) }
//
// Interface for the UI:
//   { myId, isHost, roomCode, state, dispatch(action), leave(), now(),
//     onState(state), onError(message), onClosed(reason), onSnap(msg),
//     sendInputs(frames), local }

import { VERSION } from './version.js';
import { serverUrl } from './server-config.js';

const noop = () => {};

/** A WebSocket to the game server → transport. */
export function wsTransport(url = serverUrl()) {
  return new Promise((resolve, reject) => {
    if (!url) return reject(new Error('No game server is configured (see src/server-config.js)'));
    let ws;
    try {
      ws = new WebSocket(url);
    } catch {
      return reject(new Error(`Bad server address: ${url}`));
    }
    const t = { onmessage: noop, onclose: noop };
    let opened = false;
    const timer = setTimeout(() => ws.close(), 8000);
    ws.onopen = () => {
      opened = true;
      clearTimeout(timer);
      resolve(Object.assign(t, { send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)), close: () => ws.close() }));
    };
    ws.onmessage = (e) => {
      try {
        t.onmessage(JSON.parse(e.data));
      } catch (err) {
        console.warn('[net] bad message', err);
      }
    };
    ws.onclose = () => {
      clearTimeout(timer);
      if (opened) t.onclose('Disconnected from the server');
      else reject(new Error('Could not reach the game server'));
    };
  });
}

/**
 * Join (room = a 5-letter code) or create (room = 'new') a room on the server
 * behind `transport`. Resolves once the server has welcomed us and sent the first state.
 */
export async function connect(transport, { room, name, token = null, clock = Date.now }) {
  const session = {
    myId: null,
    roomCode: null,
    state: null,
    onState: noop,
    onError: noop,
    onClosed: noop,
    onSnap: noop,
    onXp: noop, // signed in: the server gave you XP for the match (msg.gained, msg.profile)
    local: Boolean(transport.local),
  };
  Object.defineProperty(session, 'room', { get: () => transport.room ?? null, enumerable: true }); // the in-page Room (offline play only)
  Object.defineProperty(session, 'isHost', { get: () => session.state?.hostId === session.myId, enumerable: true });

  // Clock sync (NTP-style): server time = local time + offset, using the ping with
  // the smallest round trip (least affected by jitter).
  let offset = 0;
  let bestRtt = Infinity;
  session.rtt = 0; // smoothed round trip, ms
  session.jitter = 0; // how much it varies, ms
  session.lastPongAt = 0; // local clock time of the last answer (a long silence = the connection stalled)
  session.now = () => clock() + offset;
  const ping = () => transport.send({ t: 'ping', c: clock() });
  const onPong = ({ c, h }) => {
    const rtt = clock() - c;
    session.jitter = session.lastPongAt ? session.jitter * 0.7 + Math.abs(rtt - session.rtt) * 0.3 : 0;
    session.rtt = session.lastPongAt ? session.rtt * 0.7 + rtt * 0.3 : rtt;
    session.lastPongAt = clock();
    if (rtt <= bestRtt) {
      bestRtt = rtt;
      offset = h + rtt / 2 - clock();
    }
  };
  let pinger = null;
  let ended = false;
  const end = (reason) => {
    if (ended) return;
    ended = true;
    clearInterval(pinger);
    transport.close();
    session.onClosed(reason);
  };

  const joined = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The server did not respond')), 8000);
    const fail = (message) => {
      clearTimeout(timer);
      reject(new Error(message));
    };
    transport.onmessage = (msg) => {
      switch (msg?.t) {
        case 'welcome':
          if (msg.version !== VERSION) return fail(`The server is on ${msg.version ? `v${msg.version}` : 'an older version'} and you're on v${VERSION}. Reload the page (Ctrl+F5 / Cmd+Shift+R) to get the latest version.`);
          session.myId = msg.playerId;
          session.roomCode = msg.code;
          offset = msg.now - clock(); // rough until the first pong
          ping();
          pinger = setInterval(() => {
            bestRtt *= 1.05; // let old samples age out slowly
            ping();
          }, 1000); // once a second: the ping badge, the clock sync and the stall detection all live off this
          break;
        case 'pong':
          onPong(msg);
          break;
        case 'sping':
          transport.send({ t: 'spong', c: msg.c });
          break;
        case 'snap':
          session.onSnap(msg);
          break;
        case 'xp':
          session.onXp(msg);
          break;
        case 'rejected':
          fail(msg.message);
          break;
        case 'error':
          if (!session.state) fail(msg.message);
          else session.onError(msg.message);
          break;
        case 'state':
          if (session.state && msg.state.version <= session.state.version) return; // out of order
          session.state = msg.state;
          if (session.myId && session.state.players.some((p) => p.id === session.myId)) {
            clearTimeout(timer);
            resolve();
          }
          session.onState(session.state);
          break;
        case 'closed':
          end(msg.message);
          break;
      }
    };
    transport.onclose = (reason) => {
      clearTimeout(timer);
      reject(new Error(reason));
      end(reason);
    };
  });
  transport.send({ t: 'hello', version: VERSION, name, room, ...(token ? { token } : {}) });
  try {
    await joined;
  } catch (e) {
    ended = true;
    clearInterval(pinger);
    transport.close();
    throw e;
  }

  session.dispatch = (action) => transport.send({ t: 'action', action });
  session.sendInputs = (frames) => transport.send({ t: 'in', f: frames });
  session.sendAi = (m, d) => transport.send({ t: 'ai', m, d });
  session.leave = () => {
    ended = true;
    clearInterval(pinger);
    transport.close();
  };
  return session;
}
