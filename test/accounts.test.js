import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { openDb } from '../server/db.js';
import { levelOf } from '../src/arena/progression.js';
import { verifyGoogleIdToken } from '../server/google.js';
import { createGameServer } from '../server/index.js';
import { VERSION } from '../src/version.js';

// ---- a fake Google: our own RSA key, published as a JWKS, signing ID tokens ----
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const CLIENT = 'test-client.apps.googleusercontent.com';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(claims = {}, { key = privateKey, header = {} } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...header });
  const p = b64({ iss: 'https://accounts.google.com', aud: CLIENT, sub: '1001', email: 'ana@example.com', email_verified: true, name: 'Ana Silva', picture: 'https://x/y.png', iat: now, exp: now + 3600, ...claims });
  const sig = createSign('RSA-SHA256').update(`${h}.${p}`).sign(key).toString('base64url');
  return `${h}.${p}.${sig}`;
}
const getCerts = async () => [jwk];
const verify = (tok, extra = {}) => verifyGoogleIdToken(tok, { clientId: CLIENT, getCerts, ...extra });

test('a valid Google token is accepted and gives the profile fields', async () => {
  const g = await verify(idToken());
  assert.deepEqual(g, { sub: '1001', email: 'ana@example.com', name: 'Ana Silva', picture: 'https://x/y.png' });
});

test('forged, expired, foreign or unverified tokens are rejected', async () => {
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  await assert.rejects(verify(idToken({}, { key: other })), /Invalid/); // signed by somebody else
  await assert.rejects(verify(idToken({ exp: Math.floor(Date.now() / 1000) - 3600 })), /expired/);
  await assert.rejects(verify(idToken({ aud: 'someone-elses-app' })), /different app/);
  await assert.rejects(verify(idToken({ iss: 'https://evil.example' })), /Invalid/);
  await assert.rejects(verify(idToken({ email_verified: false })), /not verified/);
  await assert.rejects(verify(idToken({}, { header: { alg: 'none' } })), /Invalid/);
  await assert.rejects(verify(idToken({}, { header: { kid: 'unknown' } })), /Invalid/);
  await assert.rejects(verify('not.a.jwt'), /Invalid/);
  await assert.rejects(verify(idToken(), { clientId: '' }), /not configured/);
  // tampering with the payload breaks the signature
  const [h, , s] = idToken().split('.');
  await assert.rejects(verify(`${h}.${b64({ iss: 'accounts.google.com', aud: CLIENT, sub: '9', email: 'x@y.z', exp: 9e9 })}.${s}`), /Invalid/);
});

test('the database: sign up once, log in again, sessions, profile, XP, delete', () => {
  let t = 1000;
  const db = openDb(':memory:', { now: () => t });
  const a = db.upsertGoogleUser({ sub: 'g1', email: 'a@x.com', name: 'Ana', picture: null });
  assert.equal(a.isNew, true);
  const again = db.upsertGoogleUser({ sub: 'g1', email: 'a@x.com', name: 'Ana S', picture: null });
  assert.equal(again.isNew, false);
  assert.equal(again.user.id, a.user.id);
  assert.equal(again.user.name, 'Ana S');

  const token = db.createSession(a.user.id);
  assert.equal(db.userByToken(token).id, a.user.id);
  assert.equal(db.userByToken('x'.repeat(43)), null);
  assert.equal(db.userByToken(undefined), null);
  assert.doesNotMatch(JSON.stringify(db.db.prepare('SELECT * FROM sessions').all()), new RegExp(token)); // only the hash is stored
  t += 31 * 86_400_000;
  assert.equal(db.userByToken(token), null, 'sessions expire');

  assert.deepEqual(db.getProfile(a.user.id), { xp: 0, gold: 0, points: {}, equipment: {} });
  // points can't exceed what the stored XP allows (level 1 = no points)
  assert.deepEqual(db.saveProfile(a.user.id, { points: { attack: 20 }, equipment: {} }).points, {});
  db.addXp(a.user.id, 100); // level 2 = 3 points
  assert.deepEqual(db.saveProfile(a.user.id, { points: { attack: 20 }, equipment: {} }).points, { attack: 3 });
  assert.equal(db.getProfile(a.user.id).xp, 100);
  assert.equal(db.addXp(a.user.id, -500).xp, 100, 'XP never goes down through addXp');

  db.deleteUser(a.user.id);
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM profiles').get().n, 0);
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
  db.close();
});

// ---- the HTTP API and the game, on a real server ----
const server = createGameServer({ port: 0, log: () => {}, googleClientId: CLIENT, verifyGoogle: (c, o) => verifyGoogleIdToken(c, { ...o, getCerts }) });
const port = await server.listen();
after(() => server.close());
const url = (p) => `http://localhost:${port}${p}`;
const post = (p, body, token) => fetch(url(p), { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

test('API: config, sign-in, /api/me, profile, logout, delete', async () => {
  const cfg = await (await fetch(url('/api/config'))).json();
  assert.deepEqual({ accounts: cfg.accounts, googleClientId: cfg.googleClientId }, { accounts: true, googleClientId: CLIENT });
  assert.equal(typeof cfg.features.paperDoll, 'boolean'); // the feature flags from .env
  assert.equal((await post('/auth/google', { credential: 'garbage' })).status, 401);
  const r = await post('/auth/google', { credential: idToken({ sub: '2002', email: 'bo@example.com', name: 'Bo' }) });
  assert.equal(r.status, 200);
  const { token, user, isNew } = await r.json();
  assert.equal(isNew, true);
  assert.equal(user.email, 'bo@example.com');

  const me = await (await fetch(url('/api/me'), { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.equal(me.user.name, 'Bo');
  assert.equal((await fetch(url('/api/me'))).status, 401);
  assert.equal((await fetch(url('/api/me'), { headers: { Authorization: 'Bearer nope' } })).status, 401);

  const saved = await (await fetch(url('/api/profile'), { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ xp: 99999, points: { attack: 9 } }) })).json();
  assert.equal(saved.profile.xp, 0, 'a client cannot set its own XP');
  assert.deepEqual(saved.profile.points, {});
  assert.equal((await fetch(url('/api/profile'), { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: 'x'.repeat(20_000) })).status, 413);

  await post('/auth/logout', {}, token);
  assert.equal((await fetch(url('/api/me'), { headers: { Authorization: `Bearer ${token}` } })).status, 401);

  const { token: t2 } = await (await post('/auth/google', { credential: idToken({ sub: '2002', email: 'bo@example.com' }) })).json();
  assert.equal((await fetch(url('/api/me'), { method: 'DELETE', headers: { Authorization: `Bearer ${t2}` } })).status, 200);
  assert.equal((await fetch(url('/api/me'), { headers: { Authorization: `Bearer ${t2}` } })).status, 401);
  assert.equal((await fetch(url('/data/boardiators.db'))).status, 403);
});

test('in a game: a signed-in player\'s level comes from the database, and the server awards XP at the end', async () => {
  const login = async (sub) => (await (await post('/auth/google', { credential: idToken({ sub, email: `${sub}@example.com`, name: sub }) })).json());
  const A = await login('A1');
  const B = await login('B1');
  server.db.addXp(A.user.id, 400); // A is a veteran, B is new
  const sockets = [];
  after(() => sockets.forEach((w) => w.close()));
  const open = (room, token) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`);
    sockets.push(ws);
    const msgs = [];
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', version: VERSION, name: '', room, token }));
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
    resolve({ ws, msgs });
  });
  const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
  const a = await open('new', A.token);
  await wait();
  const code = a.msgs.find((m) => m.t === 'welcome').code;
  const b = await open(code, B.token);
  await wait();
  const lastState = (c) => c.msgs.findLast((m) => m.t === 'state').state;
  const names = lastState(a).players.map((p) => p.name);
  assert.deepEqual(names, ['A1', 'B1'], 'names default to the Google name');
  assert.equal(lastState(a).players[0].level, 3); // 400 XP → level 3 (250 XP gets you to 3, 450 to 4)

  // a signed-in player lying about their level is ignored
  const idB = b.msgs.find((m) => m.t === 'welcome').playerId;
  b.ws.send(JSON.stringify({ t: 'action', action: { type: 'loadout', level: 30, points: { attack: 25 } } }));
  await wait();
  assert.equal(lastState(a).players.find((p) => p.id === idB).level, 1);

  // the same account can't sit in a room twice
  const dup = await open(code, A.token);
  await wait();
  assert.match(dup.msgs[0].message, /already in this room/);

  b.ws.send(JSON.stringify({ t: 'action', action: { type: 'ready', ready: true } }));
  a.ws.send(JSON.stringify({ t: 'action', action: { type: 'start' } }));
  await wait();
  b.ws.close(); // B leaves mid-match → A wins
  await wait(300);
  const xp = a.msgs.find((m) => m.t === 'xp');
  assert.ok(xp, 'the winner is told about their XP');
  assert.equal(xp.gained, 20 + 60); // match + win (nobody got hit)
  assert.equal(server.db.getProfile(A.user.id).xp, 400 + 80);
  a.ws.close();
});

// ---- items, equipping, gold ----
import { itemStats, itemName, gearBonus, upgradeCost, sellValue, rollItem, requiredLevel, RARITIES, RARITY_IDS, ITEMS, ITEM_STATS, MAX_UPGRADE, TIER_LEVELS, levelScale } from '../src/arena/items.js';
import { createGame, reduce } from '../src/game.js';

// the attribute rules of each slot (the spec): which stats an item of that slot may give
const SLOT_RULES = {
  head: ['healthRegen', 'mpRegen'],
  body: ['defense', 'healthRegen'],
  legs: ['defense', 'health'],
  feet: ['defense'],
  arms: ['attack', 'critChance'], // "Hands"
  hands: ['attack', 'critChance'], // "Weapon"
};

test('equipment levels: 1, then every 5 levels up to 40', () => {
  assert.deepEqual([...TIER_LEVELS], [1, 5, 10, 15, 20, 25, 30, 35, 40]);
  assert.equal(levelOf(1e12).level, 40, 'the level cap lets you reach the best gear');
  assert.equal(Object.keys(ITEMS).length, 9 * (6 + 3 + 6)); // 9 tiers × (6 slot kinds + 3 other weapons + 6 accessory stats)
});

test('each slot gives its own attributes, and accessories one single stat of any kind', () => {
  const accStats = new Set();
  for (const [id, d] of Object.entries(ITEMS)) {
    const keys = Object.keys(itemStats({ def: id, rarity: 'common' })).sort();
    if (d.slot === 'accessory') {
      assert.equal(keys.length, 1, `${id} gives exactly one stat`);
      accStats.add(keys[0]);
    } else assert.deepEqual(keys, [...SLOT_RULES[d.slot]].sort(), `${id} (${d.slot})`);
    assert.ok(TIER_LEVELS.includes(d.level));
    assert.ok(keys.every((k) => ITEM_STATS.includes(k)));
  }
  assert.deepEqual([...accStats].sort(), [...ITEM_STATS].sort(), 'accessories exist for every base stat');
});

test('the higher the required level, the greater the attributes (and the price)', () => {
  for (const kind of ['head', 'body', 'arms', 'hands', 'legs', 'feet', 'acc_attack', 'acc_critChance', 'acc_health']) {
    let prev = null;
    for (const l of TIER_LEVELS) {
      const id = `${kind}_${l}`;
      const stats = itemStats({ def: id, rarity: 'common' });
      if (prev) {
        for (const k of Object.keys(stats)) assert.ok(stats[k] > prev.stats[k], `${id}: ${k} must grow`);
        assert.ok(ITEMS[id].price > prev.price);
      }
      prev = { stats, price: ITEMS[id].price };
    }
  }
  assert.deepEqual(itemStats({ def: 'hands_1', rarity: 'common' }), { attack: 6, critChance: 0.8 });
  assert.deepEqual(itemStats({ def: 'hands_40', rarity: 'common' }), { attack: 67.58, critChance: 9.01 }); // × levelScale(40)
  assert.equal(levelScale(40), 1 + 39 / 3.8);
});

test('item stats come from definition × rarity × upgrades + enchantments (nothing is stored)', () => {
  const plain = { def: 'hands_1', rarity: 'common', enchants: [], up: 0 };
  assert.deepEqual(itemStats({ ...plain, rarity: 'legendary' }), { attack: 12, critChance: 1.6 });
  assert.deepEqual(itemStats({ ...plain, up: 3 }), { attack: 7.8, critChance: 1.04 }); // +30%
  const epic = { def: 'hands_1', rarity: 'epic', enchants: [['sharpness', 2], ['precision', 1]], up: 0 };
  assert.deepEqual(itemStats(epic), { attack: 12.6, critChance: 1.88 }); // 6×1.6 + 1.5×2, and 0.8×1.6 + 0.6
  // enchantments grow with the item's level, like its base stats
  assert.equal(itemStats({ def: "hands_40", rarity: "epic", enchants: [["sharpness", 2]] }).attack, Math.round((67.58 * 1.6 + 1.5 * 2 * levelScale(40)) * 100) / 100);
  assert.equal(itemName({ ...epic, up: 2 }), 'Epic Rough Gladius +2 of Sharpness II and Precision I');
  assert.equal(requiredLevel({ def: 'legs_25' }), 25);
  // a common item can't carry enchantments, however the data got there; junk is ignored
  assert.deepEqual(itemStats({ def: 'hands_1', rarity: 'common', enchants: [['sharpness', 3]] }), { attack: 6, critChance: 0.8 });
  assert.deepEqual(itemStats({ def: 'nope', rarity: 'epic' }), {});
  assert.deepEqual(gearBonus([plain, { def: 'feet_1', rarity: 'common', enchants: [] }]), { attack: 6, critChance: 0.8, defense: 3 });
});

test('drops: rarity follows the weights, enchantment counts follow the rarity, tiers follow your level', () => {
  let s = 12345;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const seen = Object.fromEntries(RARITY_IDS.map((r) => [r, 0]));
  for (let i = 0; i < 4000; i++) {
    const it = rollItem(rand);
    seen[it.rarity]++;
    assert.ok(ITEMS[it.def]);
    assert.equal(it.enchants.length, RARITIES[it.rarity].enchants);
    assert.ok(requiredLevel(it) <= 5, 'a level 1 player finds tier 1 and 5 gear only');
  }
  assert.ok(seen.common > seen.uncommon && seen.uncommon > seen.rare && seen.rare > seen.epic && seen.epic > 0);
  const tiers = (level) => new Set(Array.from({ length: 600 }, () => requiredLevel(rollItem(rand, { level }))));
  assert.deepEqual([...tiers(12)].sort((a, b) => a - b), [5, 10, 15]);
  assert.deepEqual([...tiers(40)].sort((a, b) => a - b), [30, 35, 40]);
});

test('equipping: ownership, slot fit, required level, one item per slot, swapping, accessories', () => {
  const db = openDb(':memory:');
  const a = db.upsertGoogleUser({ sub: 'a', email: 'a@x', name: 'A' }).user.id;
  const b = db.upsertGoogleUser({ sub: 'b', email: 'b@x', name: 'B' }).user.id;
  db.grantStarter(a);
  assert.deepEqual(db.listItems(a).map((i) => i.def), ['hands_1', 'head_1', 'body_1']);
  const [sword] = db.listItems(a);
  assert.throws(() => db.equip(a, sword.id, 'head'), /does not fit/);
  assert.throws(() => db.equip(b, sword.id, 'hands'), /do not own/);
  assert.throws(() => db.equip(a, sword.id, 'wings'), /Unknown/);
  db.equip(a, sword.id, 'hands');
  assert.deepEqual(db.getProfile(a).equipment, { hands: String(sword.id) });
  assert.deepEqual(db.gear(a), { attack: 6, critChance: 0.8 });

  // the required level is enforced (level 5 needs 700 XP), and gear above your level adds nothing
  const iron = db.grantItem(a, { def: 'hands_5', rarity: 'common' });
  assert.throws(() => db.equip(a, iron.id, 'hands'), /needs level 5 \(you are level 1\)/);
  db.addXp(a, 700);
  assert.equal(db.levelOf(a), 5);
  db.equip(a, iron.id, 'hands'); // swaps: the first goes back to the bag
  assert.equal(db.listItems(a).find((i) => i.id === sword.id).slot, null);
  assert.deepEqual(db.gear(a), { attack: 12.32, critChance: 1.64 });
  const big = db.grantItem(a, { def: 'body_40', rarity: 'common' });
  assert.throws(() => db.equip(a, big.id, 'body'), /needs level 40/);
  db.db.prepare('UPDATE items SET slot = ? WHERE id = ?').run('body', big.id); // even if it got in some other way…
  assert.equal(db.gear(a).defense, undefined, '…it does nothing until you reach its level');
  db.unequip(a, 'body');

  const c1 = db.grantItem(a, { def: 'acc_critChance_1', rarity: 'common' });
  db.equip(a, c1.id, 'accessory1');
  db.equip(a, c1.id, 'accessory2'); // moving it between accessory slots frees the first
  assert.deepEqual(Object.keys(db.getProfile(a).equipment).sort(), ['accessory2', 'hands']);
  db.unequip(a, 'hands');
  assert.equal(db.gear(a).attack, undefined);
  assert.throws(() => db.sell(a, c1.id), /Take it off/);
  assert.throws(() => db.discard(a, c1.id), /bag/);
});

test('gold: earn, buy, upgrade and sell; never below zero, never above the bag size', () => {
  const db = openDb(':memory:');
  const u = db.upsertGoogleUser({ sub: 'g', email: 'g@x', name: 'G' }).user.id;
  assert.throws(() => db.buy(u, 'hands_1'), /Not enough gold/);
  assert.throws(() => db.buy(u, 'excalibur'), /not for sale/);
  db.addGold(u, 200);
  db.grantMaterial(u, 'hardwood', 200);
  const sword = db.buy(u, 'hands_1'); // 60
  assert.equal(db.getProfile(u).gold, 140);
  assert.equal(upgradeCost(sword), 30);
  db.upgrade(u, sword.id);
  assert.equal(db.getProfile(u).gold, 110);
  assert.equal(db.listItems(u)[0].up, 1);
  db.equip(u, sword.id, 'hands');
  assert.equal(db.gear(u).attack, 6.6, 'the upgrade counts for what is worn');
  assert.throws(() => db.upgrade(u, 999), /do not own/);
  db.unequip(u, 'hands');
  assert.equal(db.sell(u, sword.id), sellValue({ def: 'hands_1', rarity: 'common', up: 1 })); // 60 × 1.5 × 0.5 = 45
  assert.equal(db.getProfile(u).gold, 155);
  assert.equal(db.listItems(u).length, 0);
  // an upgrade chain stops at the maximum and each step is paid for
  const it = db.grantItem(u, { def: 'hands_1', rarity: 'common' });
  db.addGold(u, 100000);
  for (let i = 0; i < MAX_UPGRADE; i++) db.upgrade(u, it.id);
  assert.throws(() => db.upgrade(u, it.id), /maximum/);
  // the database itself refuses a negative balance
  assert.throws(() => db.db.prepare('UPDATE profiles SET gold = -1 WHERE user_id = ?').run(u), /CHECK|constraint/i);
  // a full bag stops purchases (and drops) and keeps the gold
  while (db.listItems(u).length < 100) db.grantItem(u, { def: 'feet_1', rarity: 'common' });
  const before = db.getProfile(u).gold;
  assert.throws(() => db.buy(u, 'feet_1'), /bag is full/);
  assert.equal(db.getProfile(u).gold, before);
  assert.equal(db.drop(u, { won: true }), null);
});

test('a signed-in player\'s worn items change their stats in the room (and a client cannot fake gear)', () => {
  const db = openDb(':memory:');
  const u = db.upsertGoogleUser({ sub: 'g', email: 'g@x', name: 'G' }).user.id;
  const sword = db.grantItem(u, { def: 'hands_1', rarity: 'epic', enchants: [['sharpness', 2]] });
  db.equip(u, sword.id, 'hands');
  let s = createGame('p1');
  s = reduce(s, { type: 'join', name: 'A' }, 'p1', 0).state;
  s = reduce(s, { type: 'join', name: 'B' }, 'p2', 0).state;
  // only the room (the host id) can set gear
  assert.match(reduce(s, { type: 'gear', id: 'p2', bonus: { attack: 999 } }, 'p2', 0).error, /Only the room/);
  s = reduce(s, { type: 'gear', id: 'p1', bonus: db.gear(u) }, 'p1', 0).state;
  assert.equal(s.players[0].bonus.attack, 12.6); // 6×1.6 + 1.5×2
  s = reduce(s, { type: 'loadout', level: 1, points: {} }, 'p1', 0).state; // a later loadout keeps the gear
  assert.equal(s.players[0].bonus.attack, 12.6);
});

test('sellMany: all or nothing, never a worn item, one payment', () => {
  const db = openDb(':memory:');
  const u = db.signUp(`sm${Math.random().toString(36).slice(2, 8)}`, 'secret pass').id;
  const a = db.grantItem(u, { def: 'hands_1', rarity: 'common' });
  const b = db.grantItem(u, { def: 'head_1', rarity: 'rare' });
  const worn = db.grantItem(u, { def: 'body_1', rarity: 'epic' });
  db.equip(u, worn.id, 'body');
  const before = db.getProfile(u).gold;
  assert.throws(() => db.sellMany(u, [a.id, worn.id]), /Take it off/);
  assert.throws(() => db.sellMany(u, [a.id, 99999]), /do not own/);
  assert.throws(() => db.sellMany(u, []), /Pick something/);
  assert.equal(db.getProfile(u).gold, before, 'a refused sale changes nothing');
  assert.equal(db.listItems(u).length, 3);
  const want = sellValue({ def: 'hands_1', rarity: 'common', up: 0 }) + sellValue({ def: 'head_1', rarity: 'rare', up: 0 });
  assert.equal(db.sellMany(u, [a.id, b.id, a.id]), want, 'a repeated id is counted once');
  assert.equal(db.getProfile(u).gold, before + want);
  assert.deepEqual(db.listItems(u).map((i) => i.id), [worn.id]);
});

test('API: equip, buy, upgrade, sell over HTTP; errors are plain messages', async () => {
  const { token, user, items } = await (await post('/auth/google', { credential: idToken({ sub: 'shop1', email: 's@ex.com', name: 'Shopper' }) })).json();
  assert.equal(items.length, 3, 'a new player gets a starter kit');
  const call = (path, body) => post(path, body, token);
  assert.equal((await call('/api/buy', { def: 'hands_1' })).status, 400); // no gold yet
  server.db.addGold(user.id, 300);
  server.db.grantMaterial(user.id, 'hardwood', 10);
  const bought = await (await call('/api/buy', { def: 'legs_1' })).json();
  assert.equal(bought.profile.gold, 255);
  const legs = bought.items.find((i) => i.def === 'legs_1');
  const worn = await (await call('/api/equip', { itemId: legs.id, slot: 'legs' })).json();
  assert.equal(worn.profile.equipment.legs, String(legs.id));
  assert.equal((await call('/api/equip', { itemId: legs.id, slot: 'head' })).status, 400);
  const bigBuy = await (await call('/api/buy', { def: 'feet_5' })).json(); // buying ahead is fine…
  const boots = bigBuy.items.find((i) => i.def === 'feet_5');
  const refused = await call('/api/equip', { itemId: boots.id, slot: 'feet' }); // …wearing it is not (level 1)
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /needs level 5/);
  const up = await (await call('/api/upgrade', { itemId: legs.id })).json();
  assert.equal(up.items.find((i) => i.id === legs.id).up, 1);
  assert.equal((await call('/api/sell', { itemId: legs.id })).status, 400); // still worn
  const off = await (await call('/api/equip', { itemId: null, slot: 'legs' })).json();
  assert.equal(off.items.find((i) => i.id === legs.id).slot, null);
  const sold = await (await call('/api/sell', { itemId: legs.id })).json();
  assert.ok(!sold.items.some((i) => i.id === legs.id));
  assert.equal((await post('/api/buy', { def: 'hands_1' })).status, 401); // not signed in
});

test('API: expeditions over HTTP (start, early claim refused, state carries power and minerals)', async () => {
  const { token, user, power } = await (await post('/auth/google', { credential: idToken({ sub: 'exp1', email: 'e@ex.com', name: 'Explorer' }) })).json();
  assert.ok(power.power >= 100);
  const call = (path, body) => post(path, body, token);
  const bad = await call('/api/expedition/start', { id: 9, hours: 8 });
  assert.equal(bad.status, 400);
  const ok = await call('/api/expedition/start', { id: 1, hours: 8 });
  assert.equal(ok.status, 200);
  const st = await ok.json();
  assert.equal(st.expedition.id, 1);
  assert.ok(st.expedition.endsAt > st.now);
  assert.equal((await call('/api/expedition/claim', {})).status, 400);
  const me = await (await fetch(url('/api/me'), { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.equal(me.expedition.id, 1);
  assert.deepEqual(me.materials, {});
  assert.equal((await call('/api/expedition/abandon', {})).status, 200);
  assert.equal((await call('/api/craft', { def: 'feet_1' })).status, 400); // no minerals
  assert.equal((await post('/api/expedition/start', { id: 1, hours: 8 })).status, 401);
});

test('API: sign up with a username and password, log in, and link a Google account later', async () => {
  assert.equal((await post('/auth/signup', { username: 'ab', password: 'longenough' })).status, 400, 'username too short');
  assert.equal((await post('/auth/signup', { username: 'Cleo', password: 'short' })).status, 400, 'password too short');
  const r = await post('/auth/signup', { username: 'Cleo', password: 'a good password' });
  assert.equal(r.status, 200);
  const { token, user, isNew, profile } = await r.json();
  assert.equal(isNew, true);
  assert.equal(user.name, 'Cleo');
  assert.equal(user.google, false);
  assert.equal(user.email, '');
  assert.equal(profile.xp, 0);
  assert.equal((await post('/auth/signup', { username: 'cleo', password: 'another password' })).status, 400, 'names are unique, ignoring case');

  assert.equal((await post('/auth/login', { username: 'Cleo', password: 'wrong password' })).status, 401);
  assert.equal((await post('/auth/login', { username: 'nobody', password: 'a good password' })).status, 401);
  const again = await (await post('/auth/login', { username: 'CLEO', password: 'a good password' })).json();
  assert.equal(again.user.id, user.id);

  // the character is whatever the account has earned, however you sign in
  const db = server.db ?? null;
  const me = await (await fetch(url('/api/me'), { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.equal(me.user.username, 'Cleo');

  // linking needs a session and a valid Google token
  assert.equal((await post('/api/link/google', { credential: idToken({ sub: '3003' }) })).status, 401);
  assert.equal((await post('/api/link/google', { credential: 'garbage' }, token)).status, 401);
  const linked = await post('/api/link/google', { credential: idToken({ sub: '3003', email: 'cleo@example.com' }) }, token);
  assert.equal(linked.status, 200);
  assert.equal((await linked.json()).user.google, true);
  const viaGoogle = await (await post('/auth/google', { credential: idToken({ sub: '3003', email: 'cleo@example.com' }) })).json();
  assert.equal(viaGoogle.user.id, user.id, 'Google now signs in to the same character');
  assert.equal(viaGoogle.isNew, false);
  assert.equal((await post('/auth/login', { username: 'Cleo', password: 'a good password' })).status, 200, 'and the password still works');
  assert.equal((await post('/api/link/google', { credential: idToken({ sub: '4004' }) }, token)).status, 409, 'one Google account per character');

  // a Google account that already has its own character cannot be attached to another
  const other = await (await post('/auth/signup', { username: 'Dario', password: 'dario password' })).json();
  assert.equal((await post('/api/link/google', { credential: idToken({ sub: '3003' }) }, other.token)).status, 409);
});

import { fodderValue, refineCost, MAX_REFINE } from '../src/arena/items.js';
test('refinement: sacrifice items from the bag to raise an item; worn items and strangers\' items are safe; stats grow 6% a level', () => {
  const db = openDb(':memory:');
  const a = db.upsertGoogleUser({ sub: 'ra', email: 'ra@x', name: 'RA' }).user.id;
  const b = db.upsertGoogleUser({ sub: 'rb', email: 'rb@x', name: 'RB' }).user.id;
  const sword = db.grantItem(a, { def: 'hands_1', rarity: 'common' });
  assert.equal(refineCost({ def: 'hands_1', rarity: 'common', ref: 0 }), 4);
  assert.equal(refineCost({ def: 'hands_40', rarity: 'common', ref: 2 }), 12 * 9);
  assert.equal(refineCost({ def: 'hands_1', ref: MAX_REFINE }), null);
  assert.equal(fodderValue({ def: 'body_40', rarity: 'epic' }), 8 * 9);
  const junk = [1, 2, 3].map(() => db.grantItem(a, { def: 'feet_1', rarity: 'common' }));
  const theirs = db.grantItem(b, { def: 'feet_1', rarity: 'common' });
  assert.throws(() => db.refine(a, sword.id, [junk[0].id, junk[1].id, junk[2].id]), /Not enough: 3 of 4/);
  assert.throws(() => db.refine(a, sword.id, [theirs.id]), /sacrifice/);
  assert.throws(() => db.refine(a, sword.id, [sword.id]), /sacrifice/);
  assert.equal(db.listItems(a).length, 4, 'a failed refinement costs nothing');
  junk.push(db.grantItem(a, { def: 'feet_1', rarity: 'common' }));
  db.equip(a, junk[3].id, 'feet');
  assert.throws(() => db.refine(a, sword.id, junk.map((i) => i.id)), /Worn items/);
  db.unequip?.(a, 'feet');
  db.equip(a, junk[3].id, 'feet'); // still worn: use the three loose ones plus a fourth common
  const extra = db.grantItem(a, { def: 'feet_1', rarity: 'common' });
  db.refine(a, sword.id, [junk[0].id, junk[1].id, junk[2].id, extra.id]);
  const after = db.listItems(a);
  assert.equal(after.find((i) => i.id === sword.id).ref, 1);
  assert.ok(!after.some((i) => [junk[0].id, junk[1].id, junk[2].id, extra.id].includes(i.id)), 'the sacrificed items are gone');
  assert.ok(after.some((i) => i.id === junk[3].id), 'the worn one stayed');
  assert.deepEqual(itemStats({ def: 'hands_1', rarity: 'common', ref: 1 }), { attack: 6.36, critChance: 0.85 });
});
