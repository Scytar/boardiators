// Session = the network protocol between host and clients.
//
// Authoritative-host model:
//   client --{t:'action', action}--> host
//   host runs reduce(); if valid, broadcasts --{t:'state', state}--> everyone
//   if invalid, replies only to the sender --{t:'error', message}-->
//
// Clients never change game state themselves; they just render what the host
// sends. The host's own player goes through exactly the same path, so the host
// has no special shortcuts that could make its game diverge.
//
// Both session kinds expose the same interface to the UI:
//   { myId, isHost, roomCode, state, dispatch(action), leave(),
//     onState(state), onError(message), onClosed(reason),
//     sendArena(msg), onArena(msg, fromId) }
//
// The arena (movement) has its own fast, lossy-tolerant stream next to the
// reliable game state: clients send {t:'me'} ~30×/s, the host relays
// {t:'arena'} snapshots of everyone ~30×/s. See arena/match.js.

import { createGame, reduce, RULES } from './game.js';
import { createHostTransport, createClientTransport } from './net.js';
import { VERSION } from './version.js';

const HOST_ID = 'host';
const isBot = (id) => typeof id === 'string' && id.startsWith('bot-');
const noop = () => {};

export async function hostSession({ code, name, mode }) {
  const transport = await createHostTransport(code, mode);
  const session = {
    myId: HOST_ID,
    isHost: true,
    roomCode: code,
    state: createGame(HOST_ID),
    onState: noop,
    onError: noop,
    onClosed: noop,
    onArena: noop,
  };
  session.sendArena = (msg) => transport.broadcast(msg);

  // The host's clock is THE clock: every action is stamped with it, so the
  // rules stay deterministic and nobody can fake their own cooldown.
  session.now = () => Date.now();

  const apply = (action, senderId) => {
    const result = reduce(session.state, action, senderId, Date.now());
    if (result.error) {
      if (isBot(senderId)) return false;
      if (senderId === HOST_ID) session.onError(result.error);
      else transport.send(senderId, { t: 'error', message: result.error });
      return false;
    }
    session.state = result.state;
    transport.broadcast({ t: 'state', state: session.state });
    session.onState(session.state);
    return true;
  };

  transport.onPeerJoin = (peerId) => {
    if (session.state.players.length >= RULES.maxPlayers || session.state.phase !== 'lobby') {
      const why = session.state.phase !== 'lobby' ? 'Game already in progress' : 'Room is full';
      transport.send(peerId, { t: 'rejected', message: why });
      transport.kick(peerId);
      return;
    }
    transport.send(peerId, { t: 'welcome', playerId: peerId, version: VERSION });
  };

  transport.onMessage = (peerId, msg) => {
    if (msg?.t === 'ping') transport.send(peerId, { t: 'pong', c: msg.c, h: Date.now() });
    else if (msg?.t === 'me' && msg.f && typeof msg.f === 'object') session.onArena(msg, peerId);
    else if (msg?.t === 'action' && msg.action && typeof msg.action === 'object' && msg.action.type !== 'hit' && msg.action.type !== 'fall' && !isBot(peerId)) {
      apply(msg.action, peerId);
    }
  };

  transport.onPeerLeave = (peerId) => {
    if (session.state.players.some((p) => p.id === peerId)) apply({ type: 'leave' }, peerId);
  };

  session.dispatch = (action) => apply(action, HOST_ID);
  session.leave = () => {
    transport.broadcast({ t: 'closed', message: 'The host closed the room' });
    setTimeout(() => transport.close(), 100);
  };

  apply({ type: 'join', name }, HOST_ID);
  return session;
}

export async function joinSession({ code, name, mode }) {
  const transport = await createClientTransport(code, mode);
  const session = {
    myId: null,
    isHost: false,
    roomCode: code,
    state: null,
    onState: noop,
    onError: noop,
    onClosed: noop,
    onArena: noop,
  };
  session.sendArena = (msg) => transport.send(msg);

  // Clock sync (NTP-style): estimate host time = local time + offset, using the
  // ping with the smallest round trip (least affected by network jitter).
  let offset = 0;
  let bestRtt = Infinity;
  session.now = () => Date.now() + offset;
  const ping = () => transport.send({ t: 'ping', c: Date.now() });
  const onPong = ({ c, h }) => {
    const rtt = Date.now() - c;
    if (rtt <= bestRtt) {
      bestRtt = rtt;
      offset = h + rtt / 2 - Date.now();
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

  // Resolve only once the host has accepted us AND sent a first state,
  // so the UI never has to render a half-initialized session.
  const joined = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Host did not respond')), 8000);
    transport.onMessage = (msg) => {
      switch (msg?.t) {
        case 'welcome':
          if (msg.version !== VERSION) {
            // Different game versions can't play together (rules and messages differ).
            clearTimeout(timer);
            transport.close();
            reject(new Error(`The host is on ${msg.version ? `v${msg.version}` : 'an older version'} and you're on v${VERSION}. Both of you: reload the page (Ctrl+F5 / Cmd+Shift+R) to get the latest version.`));
            return;
          }
          session.myId = msg.playerId;
          transport.send({ t: 'action', action: { type: 'join', name } });
          ping();
          pinger = setInterval(() => {
            bestRtt *= 1.1; // let old samples age out slowly
            ping();
          }, 4000);
          break;
        case 'pong':
          onPong(msg);
          break;
        case 'arena':
          session.onArena(msg, HOST_ID);
          break;
        case 'rejected':
          clearTimeout(timer);
          transport.close();
          reject(new Error(msg.message));
          break;
        case 'error':
          if (!session.state) {
            clearTimeout(timer);
            transport.close();
            reject(new Error(msg.message));
          } else session.onError(msg.message);
          break;
        case 'state':
          // Drop out-of-order snapshots.
          if (session.state && msg.state.version <= session.state.version) return;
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
    transport.onClose = (reason) => {
      clearTimeout(timer);
      reject(new Error(reason));
      end(reason);
    };
  });
  try {
    await joined;
  } catch (e) {
    clearInterval(pinger);
    transport.close();
    throw e;
  }

  session.dispatch = (action) => transport.send({ t: 'action', action });
  session.leave = () => {
    ended = true;
    clearInterval(pinger);
    transport.close();
  };
  return session;
}
