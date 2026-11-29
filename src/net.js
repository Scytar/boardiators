// Transport layer: moves JSON messages between browsers. Knows nothing about
// the game. Two interchangeable implementations with the same interface:
//
//   'p2p'   – WebRTC data channels via PeerJS. Real internet play. PeerJS's free
//             public server is used only for signaling (the initial handshake);
//             after that, game traffic flows browser-to-browser.
//   'local' – BroadcastChannel. Tabs of the same browser talk to each other.
//             Works offline; great for developing with 4 tabs side by side.
//
// Host transport:   { onPeerJoin(id), onPeerLeave(id), onMessage(id, msg),
//                     send(id, msg), broadcast(msg), kick(id), close() }
// Client transport: { onMessage(msg), onClose(reason), send(msg), close() }

import { STUN_URLS, OPEN_RELAY, TURN_CREDENTIALS_URL } from './net-config.js';

const ID_PREFIX = 'boardiators-v1-'; // namespaces our room ids on the shared PeerJS server
const PEERJS_URL = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const noop = () => {};

const randomId = () => Math.random().toString(36).slice(2, 10);

// ------------------------------------------------------ ICE (STUN/TURN) ---

/**
 * TURN credentials from a shared secret (the "TURN REST API" scheme coturn
 * uses): username = "<expiry unix time>:<name>", password = base64(HMAC-SHA1(secret, username)).
 */
async function staticAuthCredentials({ secret }, name = 'boardiators') {
  const username = `${Math.floor(Date.now() / 1000) + 24 * 3600}:${name}`;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(username));
  return { username, credential: btoa(String.fromCharCode(...new Uint8Array(sig))) };
}

let iceLoading = null;
/** iceServers for RTCPeerConnection: STUN + a TURN relay for networks that block direct connections. */
export function iceServers() {
  iceLoading ??= (async () => {
    const stun = { urls: STUN_URLS };
    try {
      if (TURN_CREDENTIALS_URL) {
        const res = await fetch(TURN_CREDENTIALS_URL);
        if (res.ok) return [stun, ...(await res.json())];
      }
      const { username, credential } = await staticAuthCredentials(OPEN_RELAY);
      const h = OPEN_RELAY.host;
      return [
        stun,
        {
          urls: [`turn:${h}:80`, `turn:${h}:80?transport=tcp`, `turn:${h}:443`, `turns:${h}:443?transport=tcp`],
          username,
          credential,
        },
      ];
    } catch (err) {
      console.warn('[net] TURN relay unavailable, direct connections only:', err);
      return [stun];
    }
  })();
  return iceLoading;
}

/** Console diagnostics: how the WebRTC connection is doing (helps with "timed out"). */
function watchIce(conn, label) {
  const pc = conn.peerConnection;
  if (!pc) return;
  pc.addEventListener('iceconnectionstatechange', () => console.info(`[net] ${label}: ICE ${pc.iceConnectionState}`));
  pc.addEventListener('icecandidateerror', (e) => console.info(`[net] ${label}: candidate error ${e.errorCode} ${e.errorText} (${e.url})`));
}

// ---------------------------------------------------------------- PeerJS ---

let peerJsLoading = null;
function loadPeerJs() {
  if (globalThis.Peer) return Promise.resolve(globalThis.Peer);
  peerJsLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = PEERJS_URL;
    s.onload = () => resolve(globalThis.Peer);
    s.onerror = () => {
      peerJsLoading = null;
      reject(new Error('Could not load PeerJS (are you offline?)'));
    };
    document.head.append(s);
  });
  return peerJsLoading;
}

async function hostP2P(code) {
  const [Peer, ice] = await Promise.all([loadPeerJs(), iceServers()]);
  const peer = new Peer(ID_PREFIX + code, { config: { iceServers: ice } });
  const conns = new Map();
  const t = { onPeerJoin: noop, onPeerLeave: noop, onMessage: noop };

  await new Promise((resolve, reject) => {
    peer.on('open', resolve);
    peer.on('error', (err) =>
      reject(new Error(err.type === 'unavailable-id' ? 'Room code already in use' : `Network error: ${err.type}`)),
    );
  });

  peer.on('connection', (conn) => {
    console.info(`[net] ${conn.peer} is connecting…`);
    setTimeout(() => watchIce(conn, conn.peer));
    conn.on('open', () => {
      console.info(`[net] ${conn.peer} connected`);
      conns.set(conn.peer, conn);
      t.onPeerJoin(conn.peer);
    });
    conn.on('data', (msg) => t.onMessage(conn.peer, msg));
    const gone = () => {
      if (conns.delete(conn.peer)) t.onPeerLeave(conn.peer);
    };
    conn.on('close', gone);
    conn.on('error', gone);
  });

  return Object.assign(t, {
    send: (id, msg) => conns.get(id)?.send(msg),
    broadcast: (msg) => conns.forEach((c) => c.send(msg)),
    kick: (id) => {
      const c = conns.get(id);
      conns.delete(id);
      setTimeout(() => c?.close(), 200); // let the last message flush
    },
    close: () => peer.destroy(),
  });
}

async function joinP2P(code) {
  const [Peer, ice] = await Promise.all([loadPeerJs(), iceServers()]);
  const peer = new Peer({ config: { iceServers: ice } });
  const t = { onMessage: noop, onClose: noop };

  const conn = await new Promise((resolve, reject) => {
    let c = null;
    const timer = setTimeout(() => {
      const state = c?.peerConnection?.iceConnectionState;
      console.warn(`[net] timed out; ICE state: ${state ?? 'not started'}`);
      reject(new Error(state && state !== 'new'
        ? 'Found the room, but could not connect to the host (a firewall or router is blocking it, and the relay server did not help). Try again, or try another network.'
        : 'Timed out connecting to room'));
    }, 20000);
    peer.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(err.type === 'peer-unavailable' ? 'Room not found' : `Network error: ${err.type}`));
    });
    peer.on('open', () => {
      c = peer.connect(ID_PREFIX + code, { reliable: true });
      console.info('[net] room found, connecting to the host…');
      setTimeout(() => watchIce(c, 'host'));
      c.on('open', () => {
        console.info('[net] connected to the host');
        clearTimeout(timer);
        resolve(c);
      });
    });
  });

  let closed = false;
  const close = (reason) => {
    if (closed) return;
    closed = true;
    t.onClose(reason);
    peer.destroy();
  };
  conn.on('data', (msg) => t.onMessage(msg));
  conn.on('close', () => close('Disconnected from host'));
  peer.on('disconnected', () => {}); // signaling lost; data channel may still be fine

  return Object.assign(t, {
    send: (msg) => conn.send(msg),
    close: () => {
      closed = true;
      peer.destroy();
    },
  });
}

// ------------------------------------------------------ BroadcastChannel ---
// Envelope: { kind: 'probe'|'probe-ack'|'hello'|'msg'|'bye', from, to?, data? }

async function hostLocal(code) {
  const ch = new BroadcastChannel(ID_PREFIX + code);
  const me = 'host';
  const peers = new Set();
  const t = { onPeerJoin: noop, onPeerLeave: noop, onMessage: noop };

  // Is another tab already hosting this code?
  const taken = await new Promise((resolve) => {
    const probeId = randomId();
    const onMsg = (e) => e.data.kind === 'probe-ack' && e.data.to === probeId && resolve(true);
    ch.addEventListener('message', onMsg);
    ch.postMessage({ kind: 'probe', from: probeId });
    setTimeout(() => {
      ch.removeEventListener('message', onMsg);
      resolve(false);
    }, 300);
  });
  if (taken) {
    ch.close();
    throw new Error('Room code already in use');
  }

  ch.onmessage = ({ data: m }) => {
    if (m.kind === 'probe') ch.postMessage({ kind: 'probe-ack', from: me, to: m.from });
    if (m.to && m.to !== me) return;
    if (m.kind === 'hello' && !peers.has(m.from)) {
      peers.add(m.from);
      t.onPeerJoin(m.from);
    } else if (m.kind === 'msg' && peers.has(m.from)) {
      t.onMessage(m.from, m.data);
    } else if (m.kind === 'bye' && peers.delete(m.from)) {
      t.onPeerLeave(m.from);
    }
  };
  let closed = false;
  const bye = () => !closed && ch.postMessage({ kind: 'bye', from: me });
  addEventListener('pagehide', bye);

  return Object.assign(t, {
    send: (id, data) => ch.postMessage({ kind: 'msg', from: me, to: id, data }),
    broadcast: (data) => peers.forEach((id) => ch.postMessage({ kind: 'msg', from: me, to: id, data })),
    kick: (id) => {
      peers.delete(id);
      ch.postMessage({ kind: 'bye', from: me, to: id });
    },
    close: () => {
      if (closed) return;
      bye();
      closed = true;
      removeEventListener('pagehide', bye);
      ch.close();
    },
  });
}

async function joinLocal(code) {
  const ch = new BroadcastChannel(ID_PREFIX + code);
  const me = randomId();
  const t = { onMessage: noop, onClose: noop };

  const found = await new Promise((resolve) => {
    const onMsg = (e) => e.data.kind === 'probe-ack' && e.data.to === me && resolve(true);
    ch.addEventListener('message', onMsg);
    ch.postMessage({ kind: 'probe', from: me });
    setTimeout(() => {
      ch.removeEventListener('message', onMsg);
      resolve(false);
    }, 500);
  });
  if (!found) {
    ch.close();
    throw new Error('Room not found');
  }

  ch.onmessage = ({ data: m }) => {
    if (m.from !== 'host' || (m.to && m.to !== me)) return;
    if (m.kind === 'msg') t.onMessage(m.data);
    if (m.kind === 'bye') {
      closed = true;
      ch.close();
      t.onClose('Disconnected from host');
    }
  };
  let closed = false;
  const bye = () => !closed && ch.postMessage({ kind: 'bye', from: me, to: 'host' });
  addEventListener('pagehide', bye);
  ch.postMessage({ kind: 'hello', from: me, to: 'host' });

  return Object.assign(t, {
    send: (data) => ch.postMessage({ kind: 'msg', from: me, to: 'host', data }),
    close: () => {
      if (closed) return;
      bye();
      closed = true;
      removeEventListener('pagehide', bye);
      ch.close();
    },
  });
}

// ----------------------------------------------------------------- API ---

export function createHostTransport(code, mode) {
  return mode === 'local' ? hostLocal(code) : hostP2P(code);
}

export function createClientTransport(code, mode) {
  return mode === 'local' ? joinLocal(code) : joinP2P(code);
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
export function makeRoomCode(length = 5) {
  return Array.from({ length }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
}
