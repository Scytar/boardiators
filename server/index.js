// Boardiators server: the authoritative game server AND a static file server, so
// one command runs everything:
//
//   node server/index.js            → http://localhost:8080  (game at /, sockets at /ws)
//   PORT=3000 node server/index.js
//
// Environment (all optional):
//   PORT             listen port (default 8080)
//   ALLOWED_ORIGINS  comma-separated origins allowed to open a socket, e.g.
//                    "https://you.github.io" — needed when the page is hosted elsewhere
//                    (GitHub Pages) and only the game server runs here. Default: any.
//   MAX_ROOMS        most rooms at once (default 200)
//   STATIC=0         don't serve the game files (API-only deployments)
//   GOOGLE_CLIENT_ID the OAuth client id for "Sign in with Google" (see the README). Without
//                    it everybody plays as a guest.
//   DB_PATH          the accounts database file (default data/boardiators.db; ':memory:' for none)
//
// Accounts: POST /auth/google, /auth/signup, /auth/login (username + password), /api/link/google, GET/DELETE /api/me, PUT /api/profile, POST /api/equip,
// POST /api/discard, POST /api/buy, POST /api/upgrade, POST /api/sell, POST /auth/logout.
//
// One process runs many rooms, each simulated in turn (see arena/authority.js).

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachWebSocket } from './ws.js';
import { Hub } from '../src/hub.js';
import { openDb } from './db.js';
import { Social } from './social.js';
import { verifyGoogleIdToken } from './google.js';
import { VERSION } from '../src/version.js';
import { features } from './features.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const RATE = { perSecond: 240, burst: 400 }; // messages a socket may send (inputs alone are ~60/s)
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.json': 'application/json', '.ico': 'image/x-icon',
};
const PRIVATE = /^(certs|server|test|data|node_modules|\.git|Dockerfile)(\/|$)|(^|\/)\./;

const MAX_BODY = 8 * 1024;

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request too large'), { status: 413 });
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString() || '{}');
  } catch {
    throw Object.assign(new Error('Bad JSON'), { status: 400 });
  }
}

export function createGameServer({ port = 8080, allowedOrigins = [], maxRooms = 200, serveStatic = true, now = Date.now, log = console.log, dbPath = ':memory:', googleClientId = '', verifyGoogle = verifyGoogleIdToken } = {}) {
  const db = openDb(dbPath, { now });
  const accounts = { userByToken: db.userByToken, profile: db.getProfile, award: (id, xp, gold = 0) => { db.addGold(id, gold); return db.addXp(id, xp); }, gear: db.gear, drop: db.drop, record: db.recordMatch, campaign: db.campaignProgress, clear: db.clearMission, material: db.grantMaterial };
  const hub = new Hub({ now, maxRooms, log, accounts });
  const social = new Social({ db, hub, now, log });
  hub.onPresence = (id) => social.presenceChanged(id);
  const sweeper = setInterval(() => social.sweep(), 30_000);
  sweeper.unref();
  const authTries = new Map(); // ip → [timestamps]: sign-in attempts are rate limited
  const rooms = hub.rooms;

  const state0 = (id) => ({ profile: db.getProfile(id), items: db.listItems(id), materials: db.materials(id), expedition: db.expedition(id), power: db.power(id), campaign: db.campaignProgress(id), now: now() });
  const bearer = (req) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;

  /** The JSON API for accounts. Returns false when the path isn't one of ours. */
  async function api(req, res, path) {
    const origin = req.headers.origin;
    const cors = { 'Access-Control-Allow-Origin': !allowedOrigins.length ? '*' : allowedOrigins.includes(origin) ? origin : 'null', Vary: 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS' };
    if (!path.startsWith('/api/') && !path.startsWith('/auth/')) return false;
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end(), true;
    try {
      if (allowedOrigins.length && origin && !allowedOrigins.includes(origin)) return send(403, { error: 'Origin not allowed' }), true;
      const token = bearer(req);
      const user = token ? db.userByToken(token) : null;
      if (req.method === 'GET' && path === '/api/config') return send(200, { accounts: true, googleClientId, features: features() }), true;
      if (req.method === 'POST' && (path === '/auth/signup' || path === '/auth/login' || path === '/api/link/google')) {
        if (path !== '/api/link/google') { // (linking already needs a session)
          const ip = req.socket.remoteAddress;
          const recent = (authTries.get(ip) ?? []).filter((t) => now() - t < 60_000);
          if (recent.length >= 20) return send(429, { error: 'Too many attempts, wait a minute' }), true;
          authTries.set(ip, [...recent, now()]);
        }
        const body = await readJson(req);
        if (path === '/api/link/google') { // a signed-in player attaches a Google account to the one they have
          if (!user) return send(401, { error: 'Not signed in' }), true;
          let g;
          try {
            g = await verifyGoogle(body.credential, { clientId: googleClientId, now });
          } catch (e) {
            return send(401, { error: e.message }), true;
          }
          try {
            const linked = db.linkGoogle(user.id, g);
            log(`google linked: user ${user.id}`);
            return send(200, { user: linked }), true;
          } catch (e) {
            return send(409, { error: e.message }), true;
          }
        }
        let u;
        if (path === '/auth/signup') {
          try {
            u = db.signUp(body.username, body.password);
          } catch (e) {
            return send(400, { error: e.message }), true;
          }
          db.grantStarter(u.id);
          log(`sign-up (password): user ${u.id}`);
        } else {
          u = db.logIn(body.username, body.password);
          if (!u) return send(401, { error: 'Wrong username or password' }), true;
        }
        return send(200, { token: db.createSession(u.id), user: u, ...state0(u.id), isNew: path === '/auth/signup' }), true;
      }
      if (req.method === 'POST' && path === '/auth/google') {
        const ip = req.socket.remoteAddress;
        const recent = (authTries.get(ip) ?? []).filter((t) => now() - t < 60_000);
        if (recent.length >= 20) return send(429, { error: 'Too many attempts, wait a minute' }), true;
        authTries.set(ip, [...recent, now()]);
        const { credential } = await readJson(req);
        let g;
        try {
          g = await verifyGoogle(credential, { clientId: googleClientId, now });
        } catch (e) {
          return send(401, { error: e.message }), true;
        }
        const { user: u, isNew } = db.upsertGoogleUser(g);
        if (isNew) db.grantStarter(u.id);
        log(`${isNew ? 'sign-up' : 'login'}: user ${u.id}`);
        return send(200, { token: db.createSession(u.id), user: u, ...state0(u.id), isNew }), true;
      }
      if (path === '/auth/logout' && req.method === 'POST') {
        db.deleteSession(token);
        return send(200, { ok: true }), true;
      }
      const state = (id) => ({ profile: db.getProfile(id), items: db.listItems(id), materials: db.materials(id), expedition: db.expedition(id), power: db.power(id), campaign: db.campaignProgress(id), now: now() });
      if (['/api/me', '/api/profile', '/api/equip', '/api/discard', '/api/buy', '/api/upgrade', '/api/sell', '/api/craft', '/api/enchant', '/api/refine', '/api/expedition/start', '/api/expedition/claim', '/api/expedition/abandon'].includes(path)) {
        if (!user) return send(401, { error: 'Not signed in' }), true;
        if (path === '/api/me' && req.method === 'GET') return send(200, { user, ...state(user.id) }), true;
        if (path === '/api/me' && req.method === 'DELETE') { // your data, your call: delete the account
          const touched = [...db.friends(user.id).map((f) => f.id), ...db.requestsIn(user.id).map((r) => r.id), ...db.requestsOut(user.id).map((r) => r.id)];
          db.deleteUser(user.id);
          social.forget(user.id, touched);
          log(`account deleted: user ${user.id}`);
          return send(200, { ok: true }), true;
        }
        if (req.method === 'POST' && ['/api/buy', '/api/upgrade', '/api/sell', '/api/craft', '/api/enchant', '/api/refine', '/api/expedition/start', '/api/expedition/claim', '/api/expedition/abandon'].includes(path)) {
          // gold and minerals: { def } buys or crafts, { itemId } upgrades or sells, { itemId, enchant } enchants, { id, hours } starts an expedition
          const body = await readJson(req);
          let reward = null;
          try {
            if (path === '/api/buy') db.buy(user.id, body.def);
            else if (path === '/api/craft') db.craft(user.id, body.def);
            else if (path === '/api/upgrade') db.upgrade(user.id, body.itemId);
            else if (path === '/api/enchant') db.enchant(user.id, body.itemId, body.enchant);
            else if (path === '/api/refine') db.refine(user.id, body.itemId, body.fodder);
            else if (path === '/api/expedition/start') db.startExpedition(user.id, body.id, body.hours);
            else if (path === '/api/expedition/claim') reward = db.claimExpedition(user.id);
            else if (path === '/api/expedition/abandon') db.abandonExpedition(user.id);
            else if (Array.isArray(body.itemIds)) db.sellMany(user.id, body.itemIds);
            else db.sell(user.id, body.itemId);
          } catch (e) {
            return send(400, { error: e.message }), true;
          }
          return send(200, { ...state(user.id), reward }), true;
        }
        if (req.method === 'POST' && (path === '/api/equip' || path === '/api/discard')) { // { itemId, slot } wears it; { slot, itemId: null } takes a slot's item off
          const body = await readJson(req);
          try {
            if (path === '/api/discard') db.discard(user.id, body.itemId);
            else if (body.itemId === null) db.unequip(user.id, body.slot);
            else db.equip(user.id, body.itemId, body.slot);
          } catch (e) {
            return send(400, { error: e.message }), true;
          }
          return send(200, state(user.id)), true;
        }
        if (path === '/api/profile' && req.method === 'PUT') return send(200, { profile: db.saveProfile(user.id, await readJson(req)) }), true;
      }
      if (user && (path.startsWith('/api/friends') || path === '/api/block' || path === '/api/unblock' || path.startsWith('/api/users') || path.startsWith('/api/dm') || path.startsWith('/api/invite'))) {
        const id = (v) => (Number.isInteger(v) ? v : Number.parseInt(v, 10));
        const fail = (e) => (send(400, { error: e.message }), true);
        const url = new URL(req.url, 'http://x');
        let m;
        if (req.method === 'GET' && path === '/api/friends') return send(200, social.stateFor(user.id)), true;
        if (req.method === 'GET' && path === '/api/users') return send(200, { users: db.searchUsers(user.id, url.searchParams.get('q')).map((u) => ({ ...u, relation: social.relation(user.id, u.id) })) }), true;
        if (req.method === 'GET' && (m = /^\/api\/users\/(\d+)$/.exec(path))) {
          const p = db.publicProfile(Number(m[1]));
          if (!p) return send(404, { error: 'No such player' }), true;
          return send(200, { profile: { ...p, presence: social.presenceOf(p.id), relation: social.relation(user.id, p.id) } }), true;
        }
        if (req.method === 'GET' && path === '/api/dm') return send(200, { messages: db.recentMessages(user.id, Number(url.searchParams.get('limit')) || 100) }), true;
        if (req.method === 'GET' && (m = /^\/api\/dm\/(\d+)$/.exec(path))) {
          const other = Number(m[1]);
          if (!db.areFriends(user.id, other)) return send(403, { error: 'You can only message friends' }), true;
          const before = Number(url.searchParams.get('before')) || Infinity;
          const messages = db.messages(user.id, other, { before });
          if (before === Infinity) { db.markRead(user.id, other); social.refresh(user.id); }
          return send(200, { messages }), true;
        }
        if (req.method === 'POST') {
          const body = await readJson(req);
          try {
            if (path === '/api/friends/request') return send(200, { result: social.requestFriend(user.id, id(body.id)) }), true;
            if (path === '/api/friends/accept') social.acceptFriend(user.id, id(body.id));
            else if (path === '/api/friends/decline') social.dropRequest(user.id, id(body.id));
            else if (path === '/api/block') social.block(user.id, id(body.id));
            else if (path === '/api/unblock') social.unblock(user.id, id(body.id));
            else if (path === '/api/friends/remove') social.removeFriend(user.id, id(body.id));
            else if (path === '/api/dm') return send(200, { message: social.message(user.id, id(body.to), body.text) }), true;
            else if (path === '/api/dm/read') { db.markRead(user.id, id(body.id)); social.refresh(user.id); }
            else if (path === '/api/invite') return send(200, { invite: social.invite(user.id, id(body.to), body.code) }), true;
            else if (path === '/api/invite/dismiss') social.dismissInvite(user.id, body.id);
            else return send(404, { error: 'Not found' }), true;
          } catch (e) {
            return fail(e);
          }
          return send(200, { ok: true }), true;
        }
      }
      return send(404, { error: 'Not found' }), true;
    } catch (e) {
      return send(e.status ?? 500, { error: e.status ? e.message : 'Server error' }), true;
    }
  }

  const http = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (await api(req, res, path)) return;
    if (path === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      return res.end(JSON.stringify({ ok: true, version: VERSION, rooms: rooms.size, players: hub.playerCount }));
    }
    if (!serveStatic) return res.writeHead(404).end('Not found');
    const rel = normalize(path).replace(/^([/\\])+/, '');
    if (PRIVATE.test(rel.replaceAll('\\', '/'))) return res.writeHead(403).end();
    const file = join(root, rel || 'index.html');
    if (!file.startsWith(root)) return res.writeHead(403).end();
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });

  attachWebSocket(http, '/ws', (socket) => {
    let tokens = RATE.burst;
    let last = Date.now();
    const peer = hub.connect({ send: (m) => socket.send(JSON.stringify(m)), close: (code) => socket.close(code) });
    const hello = setTimeout(() => socket.close(1008), 10_000); // must say hello promptly
    let joined = false;
    socket.onmessage = (text) => {
      const t = Date.now();
      tokens = Math.min(RATE.burst, tokens + ((t - last) / 1000) * RATE.perSecond) - 1;
      last = t;
      if (tokens < 0) return socket.close(1008); // flooding
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        return socket.close(1003);
      }
      if (!joined && msg?.t === 'hello') {
        joined = true;
        clearTimeout(hello);
      }
      peer.message(msg);
    };
    socket.onclose = () => {
      clearTimeout(hello);
      peer.closed();
    };
  }, {
    verifyClient: (req) => !allowedOrigins.length || allowedOrigins.includes(req.headers.origin),
  });

  // The social socket: one per signed-in page, whatever screen it is on. First message: { t: 'hello', token }.
  attachWebSocket(http, '/social', (socket) => {
    let conn = null;
    const hello = setTimeout(() => socket.close(1008), 10_000);
    let tokens = 20;
    let last = Date.now();
    socket.onmessage = (text) => {
      const t = Date.now();
      tokens = Math.min(20, tokens + ((t - last) / 1000) * 5) - 1;
      last = t;
      if (tokens < 0) return socket.close(1008);
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        return socket.close(1003);
      }
      if (conn) {
        conn.heard = now();
        if (msg?.t === 'ping') conn.send({ t: 'pong' });
        return;
      }
      if (msg?.t !== 'hello') return;
      const u = typeof msg.token === 'string' ? db.userByToken(msg.token) : null;
      if (!u) return socket.close(1008);
      clearTimeout(hello);
      conn = { send: (m) => socket.send(JSON.stringify(m)), close: (code) => socket.close(code) };
      social.attach(conn, u);
    };
    socket.onclose = () => {
      clearTimeout(hello);
      if (conn) social.detach(conn);
    };
  }, { verifyClient: (req) => !allowedOrigins.length || allowedOrigins.includes(req.headers.origin) });

  return {
    http, rooms, hub, social,
    listen: () => new Promise((resolve) => http.listen(port, () => resolve(http.address().port))),
    db,
    close: () => {
      clearInterval(sweeper);
      social.shutdown();
      hub.closeAll();
      db.close();
      http.closeAllConnections?.();
      return new Promise((resolve) => http.close(resolve));
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const server = createGameServer({
    port: Number(process.env.PORT) || 8080,
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    maxRooms: Number(process.env.MAX_ROOMS) || 200,
    serveStatic: process.env.STATIC !== '0',
    googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
    dbPath: process.env.DB_PATH || join(root, 'data', 'boardiators.db'),
  });
  server.listen().then((p) => console.log(`Boardiators server v${VERSION} on http://localhost:${p}`));
}
