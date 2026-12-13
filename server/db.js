// The accounts database: SQLite through Node's built-in `node:sqlite` (Node 22.5+),
// so there is nothing to install. One file on disk (DB_PATH), or ':memory:' in tests.
//
//   users     one row per Google account (google_sub is Google's stable user id)
//   sessions  login tokens we hand to the browser; only their SHA-256 is stored
//   profiles  progression: XP, attribute points, equipment (the character sheet)
//
// Changing the schema: append a function to MIGRATIONS (never edit an old one);
// `PRAGMA user_version` remembers how many have run.

import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { sanitizeProfile, defaultProfile, levelOf } from '../src/arena/progression.js';
import { fodderValue, refineCost, ITEMS, RARITIES, MAX_UPGRADE, MATERIALS, fitsSlot, sanitizeEnchants, gearBonus, weaponOfItem, rollItem, requiredLevel, buyPrice, upgradeCost, sellValue, materialFor, upgradeMaterials, enchantCost, craftCost } from '../src/arena/items.js';
import { characterPower } from '../src/arena/power.js';
import { expeditionById, checkStart, rollReward } from '../src/arena/expeditions.js';
import { EQUIPMENT_SLOTS } from '../src/arena/progression.js';

const SESSION_DAYS = 30;
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const MAX_FRIENDS = 100;
const MAX_PENDING = 30;
const MAX_DM = 500;
const USERNAME = /^[A-Za-z0-9_-]{3,20}$/;
export const checkUsername = (u) => (USERNAME.test(u ?? '') ? null : 'Username: 3–20 letters, digits, _ or -');
export const checkPassword = (p) => (typeof p === 'string' && p.length >= 8 && p.length <= 100 ? null : 'Password: 8–100 characters');
const hashPassword = (password) => { const salt = randomBytes(16); return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`; };
const DUMMY = hashPassword('not-a-real-password');
const passwordMatches = (password, stored) => {
  const [salt, hash] = (stored ?? DUMMY).split(':');
  const got = scryptSync(password, Buffer.from(salt, 'hex'), 32);
  return timingSafeEqual(got, Buffer.from(hash, 'hex')) && stored != null;
};

const MIGRATIONS = [
  (db) => db.exec(`
    CREATE TABLE users (
      id            INTEGER PRIMARY KEY,
      google_sub    TEXT NOT NULL UNIQUE,
      email         TEXT NOT NULL,
      name          TEXT NOT NULL,
      picture       TEXT,
      created_at    INTEGER NOT NULL,
      last_login_at INTEGER NOT NULL
    );
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX sessions_user ON sessions(user_id);
    CREATE TABLE profiles (
      user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      xp         INTEGER NOT NULL DEFAULT 0,
      points     TEXT NOT NULL DEFAULT '{}',
      equipment  TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    );
  `),
  // 2: items. An item is only "which definition, which rarity, which enchantments" (src/arena/items.js
  // works the stats out). `slot` is the equipment slot it sits in, or NULL while it is in the bag;
  // the partial unique index makes "one item per slot" a rule of the database itself.
  (db) => db.exec(`
    CREATE TABLE items (
      id         INTEGER PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      def_id     TEXT NOT NULL,
      rarity     TEXT NOT NULL,
      enchants   TEXT NOT NULL DEFAULT '[]',
      slot       TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX items_user ON items(user_id);
    CREATE UNIQUE INDEX items_slot ON items(user_id, slot) WHERE slot IS NOT NULL;
  `),
  // 3: gold and item upgrades. The CHECK makes a negative balance impossible, whatever the code does.
  (db) => db.exec(`
    ALTER TABLE profiles ADD COLUMN gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0);
    ALTER TABLE items ADD COLUMN up INTEGER NOT NULL DEFAULT 0;
  `),
  // 4: items got required levels and slot-specific stats, so the first 13 test items became level-1 gear.
  (db) => db.exec(`
    UPDATE items SET def_id = CASE def_id
      WHEN 'leather_cap' THEN 'head_1'      WHEN 'bronze_helm' THEN 'head_1'
      WHEN 'linen_tunic' THEN 'body_1'      WHEN 'bronze_cuirass' THEN 'body_1'
      WHEN 'leather_bracers' THEN 'arms_1'  WHEN 'gladius' THEN 'hands_1'  WHEN 'round_shield' THEN 'hands_1'
      WHEN 'greaves' THEN 'legs_1'          WHEN 'sandals' THEN 'feet_1'   WHEN 'caligae' THEN 'feet_1'
      WHEN 'lucky_charm' THEN 'acc_critChance_1'  WHEN 'vigor_amulet' THEN 'acc_healthRegen_1'  WHEN 'focus_ring' THEN 'acc_mpRegen_1'
      ELSE def_id END;
  `),
  // 5: materials (minerals from expeditions) and the one expedition a player can have running.
  // The reward is rolled when it starts and stored, so reloading or restarting can't re-roll it.
  (db) => db.exec(`
    CREATE TABLE materials (
      user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      material TEXT NOT NULL,
      qty      INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
      PRIMARY KEY (user_id, material)
    );
    CREATE TABLE expeditions (
      user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      exp_id     INTEGER NOT NULL,
      hours      INTEGER NOT NULL,
      started_at INTEGER NOT NULL,
      ends_at    INTEGER NOT NULL,
      power      INTEGER NOT NULL,
      material   TEXT NOT NULL,
      qty        INTEGER NOT NULL,
      gold       INTEGER NOT NULL
    );
  `),
  // 6: campaign progress: which mission has been cleared on which difficulty (it unlocks the next difficulty and mission).
  (db) => db.exec(`
    CREATE TABLE campaign_progress (
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mission    TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      cleared_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, mission, difficulty)
    );
  `),
  // 7: accounts without Google: a username and a password (scrypt). Such a user's google_sub is a 'local:' placeholder
  // until they link a Google account (then it becomes Google's id).
  (db) => db.exec(`
    ALTER TABLE users ADD COLUMN username TEXT;
    ALTER TABLE users ADD COLUMN pass_hash TEXT;
    CREATE UNIQUE INDEX users_username ON users (username COLLATE NOCASE) WHERE username IS NOT NULL;
  `),
  // 8: friends. Match record for the profile, when a player was last seen, friendships (one row per pair, a < b),
  // pending requests, and direct messages (kept, so a friend who was offline finds them later).
  (db) => db.exec(`
    ALTER TABLE profiles ADD COLUMN matches INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE profiles ADD COLUMN wins INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN last_seen_at INTEGER;
    CREATE TABLE friends (
      a     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      b     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      since INTEGER NOT NULL,
      PRIMARY KEY (a, b),
      CHECK (a < b)
    );
    CREATE INDEX friends_b ON friends (b);
    CREATE TABLE friend_requests (
      from_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      to_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (from_id, to_id)
    );
    CREATE INDEX friend_requests_to ON friend_requests (to_id);
    CREATE TABLE messages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      from_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      to_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body       TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      read_at    INTEGER
    );
    CREATE INDEX messages_pair ON messages (from_id, to_id, id);
    CREATE INDEX messages_to ON messages (to_id, read_at);
  `),
  // 9: blocking. One row per (blocker, blocked); blocking also ends the friendship and any request.
  (db) => db.exec(`
    CREATE TABLE blocks (
      blocker    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker, blocked)
    );
    CREATE INDEX blocks_blocked ON blocks (blocked);
  `),
  // 11: refinement level of an item (see arena/items.js)
  (db) => db.exec('ALTER TABLE items ADD COLUMN ref INTEGER NOT NULL DEFAULT 0;'),
];

export const MAX_ITEMS = 100; // per player
const SLOTS = new Set(EQUIPMENT_SLOTS.map((x) => x[0]));

export function openDb(path = ':memory:', { now = Date.now } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  let v = db.prepare('PRAGMA user_version').get().user_version;
  for (; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      MIGRATIONS[v](db);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  const q = {
    userBySub: db.prepare('SELECT * FROM users WHERE google_sub = ?'),
    userByName: db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    insertLocal: db.prepare("INSERT INTO users (google_sub, email, name, picture, created_at, last_login_at, username, pass_hash) VALUES (?, '', ?, NULL, ?, ?, ?, ?)"),
    linkGoogle: db.prepare('UPDATE users SET google_sub = ?, email = ?, picture = ? WHERE id = ?'),
    insertUser: db.prepare('INSERT INTO users (google_sub, email, name, picture, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)'),
    updateUser: db.prepare('UPDATE users SET email = ?, name = ?, picture = ?, last_login_at = ? WHERE id = ?'),
    insertProfile: db.prepare('INSERT INTO profiles (user_id, updated_at) VALUES (?, ?)'),
    insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'),
    userByToken: db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    purge: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    profile: db.prepare('SELECT * FROM profiles WHERE user_id = ?'),
    saveProfile: db.prepare('UPDATE profiles SET points = ?, equipment = ?, updated_at = ? WHERE user_id = ?'),
    addXp: db.prepare('UPDATE profiles SET xp = xp + ?, updated_at = ? WHERE user_id = ?'),
    gold: db.prepare('SELECT gold FROM profiles WHERE user_id = ?'),
    addGold: db.prepare('UPDATE profiles SET gold = gold + ?, updated_at = ? WHERE user_id = ?'),
    refineItem: db.prepare('UPDATE items SET ref = ref + 1 WHERE id = ? AND user_id = ?'),
    upgradeItem: db.prepare('UPDATE items SET up = up + 1 WHERE id = ? AND user_id = ?'),
    deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
    userRow: db.prepare('SELECT * FROM users WHERE id = ?'),
    blockAdd: db.prepare('INSERT OR IGNORE INTO blocks (blocker, blocked, created_at) VALUES (?, ?, ?)'),
    blockDel: db.prepare('DELETE FROM blocks WHERE blocker = ? AND blocked = ?'),
    blockHas: db.prepare('SELECT 1 FROM blocks WHERE (blocker = ? AND blocked = ?) OR (blocker = ? AND blocked = ?)'),
    blockOne: db.prepare('SELECT 1 FROM blocks WHERE blocker = ? AND blocked = ?'),
    blockList: db.prepare('SELECT u.id, u.name FROM blocks b JOIN users u ON u.id = b.blocked WHERE b.blocker = ? ORDER BY u.name COLLATE NOCASE'),
    search: db.prepare("SELECT id, name, username, picture FROM users WHERE id != ?1 AND id NOT IN (SELECT blocked FROM blocks WHERE blocker = ?1) AND id NOT IN (SELECT blocker FROM blocks WHERE blocked = ?1) AND (name LIKE ?2 ESCAPE '\\' OR username LIKE ?3 ESCAPE '\\') ORDER BY name COLLATE NOCASE LIMIT 8"),
    seen: db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?'),
    record: db.prepare('UPDATE profiles SET matches = matches + 1, wins = wins + ? WHERE user_id = ?'),
    friendOf: db.prepare('SELECT 1 FROM friends WHERE a = ? AND b = ?'),
    addFriend: db.prepare('INSERT OR IGNORE INTO friends (a, b, since) VALUES (?, ?, ?)'),
    delFriend: db.prepare('DELETE FROM friends WHERE a = ? AND b = ?'),
    friendRows: db.prepare('SELECT u.id, u.name, u.username, u.picture, u.last_seen_at, f.since FROM friends f JOIN users u ON u.id = CASE WHEN f.a = ? THEN f.b ELSE f.a END WHERE f.a = ? OR f.b = ? ORDER BY u.name COLLATE NOCASE'),
    countFriends: db.prepare('SELECT COUNT(*) n FROM friends WHERE a = ? OR b = ?'),
    reqExists: db.prepare('SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ?'),
    addReq: db.prepare('INSERT OR IGNORE INTO friend_requests (from_id, to_id, created_at) VALUES (?, ?, ?)'),
    delReq: db.prepare('DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?'),
    reqIn: db.prepare('SELECT u.id, u.name, u.username, u.picture, r.created_at FROM friend_requests r JOIN users u ON u.id = r.from_id WHERE r.to_id = ? ORDER BY r.created_at'),
    reqOut: db.prepare('SELECT u.id, u.name, u.username, u.picture, r.created_at FROM friend_requests r JOIN users u ON u.id = r.to_id WHERE r.from_id = ? ORDER BY r.created_at'),
    countReqOut: db.prepare('SELECT COUNT(*) n FROM friend_requests WHERE from_id = ?'),
    insertMsg: db.prepare('INSERT INTO messages (from_id, to_id, body, created_at) VALUES (?, ?, ?, ?)'),
    history: db.prepare('SELECT id, from_id, to_id, body, created_at FROM messages WHERE ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) AND id < ? ORDER BY id DESC LIMIT ?'),
    recent: db.prepare('SELECT m.id, m.from_id, m.to_id, m.body, m.created_at, u.name AS other_name FROM messages m JOIN users u ON u.id = CASE WHEN m.from_id = ?1 THEN m.to_id ELSE m.from_id END WHERE m.from_id = ?1 OR m.to_id = ?1 ORDER BY m.id DESC LIMIT ?2'),
    unread: db.prepare('SELECT from_id, COUNT(*) n FROM messages WHERE to_id = ? AND read_at IS NULL GROUP BY from_id'),
    markRead: db.prepare('UPDATE messages SET read_at = ? WHERE to_id = ? AND from_id = ? AND read_at IS NULL'),
    wornItems: db.prepare('SELECT * FROM items WHERE user_id = ? AND slot IS NOT NULL ORDER BY id'),
    mats: db.prepare('SELECT material, qty FROM materials WHERE user_id = ? AND qty > 0'),
    mat: db.prepare('SELECT qty FROM materials WHERE user_id = ? AND material = ?'),
    addMat: db.prepare('INSERT INTO materials (user_id, material, qty) VALUES (?, ?, ?) ON CONFLICT(user_id, material) DO UPDATE SET qty = qty + excluded.qty'),
    progress: db.prepare('SELECT mission, difficulty FROM campaign_progress WHERE user_id = ?'),
    clearMission: db.prepare('INSERT OR IGNORE INTO campaign_progress (user_id, mission, difficulty, cleared_at) VALUES (?, ?, ?, ?)'),
    takeMat: db.prepare('UPDATE materials SET qty = qty - ? WHERE user_id = ? AND material = ?'),
    expedition: db.prepare('SELECT * FROM expeditions WHERE user_id = ?'),
    insertExpedition: db.prepare('INSERT INTO expeditions (user_id, exp_id, hours, started_at, ends_at, power, material, qty, gold) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    deleteExpedition: db.prepare('DELETE FROM expeditions WHERE user_id = ?'),
    setEnchants: db.prepare('UPDATE items SET enchants = ? WHERE id = ? AND user_id = ?'),
    items: db.prepare('SELECT * FROM items WHERE user_id = ? ORDER BY id'),
    item: db.prepare('SELECT * FROM items WHERE id = ? AND user_id = ?'),
    countItems: db.prepare('SELECT COUNT(*) n FROM items WHERE user_id = ?'),
    insertItem: db.prepare('INSERT INTO items (user_id, def_id, rarity, enchants, slot, created_at) VALUES (?, ?, ?, ?, NULL, ?)'),
    setSlot: db.prepare('UPDATE items SET slot = ? WHERE id = ? AND user_id = ?'),
    clearSlot: db.prepare('UPDATE items SET slot = NULL WHERE user_id = ? AND slot = ?'),
    deleteItem: db.prepare('DELETE FROM items WHERE id = ? AND user_id = ? AND slot IS NULL'),
  };
  const toItem = (r) => ({ id: r.id, def: r.def_id, rarity: r.rarity, enchants: JSON.parse(r.enchants), up: r.up, ref: r.ref ?? 0, slot: r.slot });
  const tx = (fn) => {
    db.exec('BEGIN');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  const publicUser = (u) => (u ? { id: u.id, name: u.name, email: u.email, picture: u.picture, username: u.username ?? null, google: !u.google_sub.startsWith('local:') } : null);

  const api = {
    db,
    /** Sign up or log in: creates the user (and an empty profile) the first time. Returns { user, isNew }. */
    upsertGoogleUser({ sub, email, name, picture }) {
      const t = now();
      let u = q.userBySub.get(sub);
      const isNew = !u;
      db.exec('BEGIN');
      try {
        if (isNew) {
          const r = q.insertUser.run(sub, email, name, picture ?? null, t, t);
          q.insertProfile.run(r.lastInsertRowid, t);
        } else q.updateUser.run(email, name, picture ?? null, t, u.id);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      u = q.userBySub.get(sub);
      return { user: publicUser(u), isNew };
    },
    /** A new account with a username and password. Throws a user-facing Error when invalid or taken. */
    signUp(username, password) {
      const bad = checkUsername(username) ?? checkPassword(password);
      if (bad) throw new Error(bad);
      if (q.userByName.get(username)) throw new Error('That username is taken');
      const t = now();
      db.exec('BEGIN');
      try {
        const r = q.insertLocal.run(`local:${randomBytes(12).toString('hex')}`, username, t, t, username, hashPassword(password));
        q.insertProfile.run(r.lastInsertRowid, t);
        db.exec('COMMIT');
        return publicUser(q.userById.get(r.lastInsertRowid));
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    /** The user for this username and password, or null. */
    logIn(username, password) {
      const u = typeof username === 'string' && typeof password === 'string' ? q.userByName.get(username) : null;
      const ok = passwordMatches(typeof password === 'string' ? password : '', u?.pass_hash);
      if (!u || !ok) return null;
      q.updateUser.run(u.email, u.name, u.picture, now(), u.id);
      return publicUser(u);
    },
    /** Attaches a Google account to this user (its character, items and progress stay). Throws if that Google account is taken. */
    linkGoogle(userId, { sub, email, picture }) {
      const me = q.userById.get(userId);
      if (!me) throw new Error('Not signed in');
      if (me.google_sub === sub) return publicUser(me);
      if (!me.google_sub.startsWith('local:')) throw new Error('This account already has a Google account linked');
      if (q.userBySub.get(sub)) throw new Error('That Google account already has its own character; sign in with it instead');
      q.linkGoogle.run(sub, email ?? '', picture ?? null, userId);
      return publicUser(q.userById.get(userId));
    },
    /** A fresh login token (returned once; only its hash is stored). */
    createSession(userId) {
      const token = randomBytes(32).toString('base64url');
      const t = now();
      q.insertSession.run(sha256(token), userId, t, t + SESSION_DAYS * 86_400_000);
      q.purge.run(t);
      return token;
    },
    userByToken(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
      return publicUser(q.userByToken.get(sha256(token), now()));
    },
    deleteSession(token) {
      if (typeof token === 'string') q.deleteSession.run(sha256(token));
    },
    getProfile(userId) {
      const r = q.profile.get(userId);
      if (!r) return defaultProfile();
      try {
        const equipment = {};
        for (const it of api.listItems(userId)) if (it.slot) equipment[it.slot] = String(it.id); // what is worn comes from the items table
        return sanitizeProfile({ xp: r.xp, gold: r.gold, points: JSON.parse(r.points), equipment });
      } catch {
        return { ...defaultProfile(), xp: r.xp, gold: r.gold };
      }
    },
    /** The player's own choices (points, equipment), checked against the XP the server has. XP itself can't be set from here. */
    saveProfile(userId, { points, equipment }) {
      const cur = api.getProfile(userId);
      const next = sanitizeProfile({ xp: cur.xp, points, equipment });
      q.saveProfile.run(JSON.stringify(next.points), JSON.stringify(next.equipment), now(), userId);
      return next;
    },
    addXp(userId, amount) {
      const n = Math.max(0, Math.min(10_000, Math.round(Number(amount) || 0)));
      if (n) q.addXp.run(n, now(), userId);
      return api.getProfile(userId);
    },
    // ---- items ----
    listItems: (userId) => q.items.all(userId).map(toItem),
    /** Adds a (server-made) item to the bag. Returns it, or null when the bag is full or the item is invalid. */
    grantItem(userId, { def, rarity, enchants = [] }) {
      if (!ITEMS[def] || !RARITIES[rarity] || q.countItems.get(userId).n >= MAX_ITEMS) return null;
      const clean = sanitizeEnchants(enchants, rarity);
      const r = q.insertItem.run(userId, def, rarity, JSON.stringify(clean), now());
      return { id: Number(r.lastInsertRowid), def, rarity, enchants: clean, slot: null };
    },
    /** The first items of a new player. */
    grantStarter(userId) {
      for (const def of ['hands_1', 'head_1', 'body_1']) api.grantItem(userId, { def, rarity: 'common' });
    },
    /** Wear an item in a slot (swapping out whatever was there). Throws a user-safe Error if it isn't allowed. */
    equip(userId, itemId, slot) {
      if (!SLOTS.has(slot)) throw new Error('Unknown equipment slot');
      return tx(() => {
        const r = q.item.get(Number(itemId), userId);
        if (!r) throw new Error('You do not own that item');
        if (!fitsSlot({ def: r.def_id }, slot)) throw new Error(`${ITEMS[r.def_id]?.name ?? 'That item'} does not fit there`);
        const need = ITEMS[r.def_id].level;
        if (api.levelOf(userId) < need) throw new Error(`${ITEMS[r.def_id].name} needs level ${need} (you are level ${api.levelOf(userId)})`);
        q.clearSlot.run(userId, slot); // whatever is in the slot goes back to the bag
        q.setSlot.run(slot, r.id, userId); // (moving it out of any slot it was in before)
      });
    },
    unequip(userId, slot) {
      if (!SLOTS.has(slot)) throw new Error('Unknown equipment slot');
      q.clearSlot.run(userId, slot);
    },
    /** Throws a worn item away? No: only items in the bag can be discarded. */
    discard(userId, itemId) {
      if (q.deleteItem.run(Number(itemId), userId).changes === 0) throw new Error('Only items in your bag can be discarded');
    },
    /** What the worn items add to the fighter's stats. */
    gear(userId) {
      const level = api.levelOf(userId);
      const worn = api.listItems(userId).filter((i) => i.slot && requiredLevel(i) <= level); // gear above your level does nothing
      const weapon = worn.map(weaponOfItem).find(Boolean); // the worn Weapon item decides the moves (none: the sword)
      return { ...gearBonus(worn), ...(weapon && weapon !== 'sword' ? { weapon } : {}) };
    },
    levelOf: (userId) => levelOf(q.profile.get(userId)?.xp ?? 0).level,
    /** A match prize: winners always get one (a bit luckier), the others 40% of the time. Returns the item or null. */
    drop(userId, { won = false, rand = Math.random } = {}) {
      if (!won && rand() >= 0.4) return null;
      return api.grantItem(userId, rollItem(rand, { bonusLuck: won ? 0.5 : 0, level: api.levelOf(userId) }));
    },
    // ---- gold: every change is one transaction, and the balance can never go below zero ----
    addGold(userId, amount) {
      const n = Math.max(0, Math.min(1_000_000, Math.round(Number(amount) || 0)));
      if (n) q.addGold.run(n, now(), userId);
      return q.gold.get(userId)?.gold ?? 0;
    },
    spend(userId, amount) {
      if (q.gold.get(userId).gold < amount) throw new Error(`Not enough gold (you need ${amount})`);
      q.addGold.run(-amount, now(), userId);
    },
    /** Buy a plain Common item from the shop. */
    buy(userId, defId) {
      const price = buyPrice(defId);
      if (!price) throw new Error('That item is not for sale');
      return tx(() => {
        if (q.countItems.get(userId).n >= MAX_ITEMS) throw new Error(`Your bag is full (${MAX_ITEMS} items): sell or discard something`);
        api.spend(userId, price);
        return api.grantItem(userId, { def: defId, rarity: 'common' });
      });
    },
    /** +1 refine level on an item you own, paid with other items from the bag (they are destroyed). */
    refine(userId, itemId, fodder) {
      return tx(() => {
        const r = q.item.get(Number(itemId), userId);
        if (!r) throw new Error('You do not own that item');
        const target = { def: r.def_id, rarity: r.rarity, ref: r.ref };
        const cost = refineCost(target);
        if (!cost) throw new Error('Already at the maximum refinement');
        const ids = [...new Set((Array.isArray(fodder) ? fodder : []).map(Number))].slice(0, 40);
        let points = 0;
        for (const fid of ids) {
          const f = q.item.get(fid, userId);
          if (!f || f.id === r.id) throw new Error('Pick items from your bag to sacrifice');
          if (f.slot) throw new Error('Worn items can not be sacrificed: take them off first');
          points += fodderValue({ def: f.def_id, rarity: f.rarity });
        }
        if (points < cost) throw new Error(`Not enough: ${points} of ${cost} refine points`);
        for (const fid of ids) q.deleteItem.run(fid, userId);
        q.refineItem.run(r.id, userId);
      });
    },
    /** +1 upgrade level on an item you own (worn or not). */
    upgrade(userId, itemId) {
      return tx(() => {
        const r = q.item.get(Number(itemId), userId);
        if (!r) throw new Error('You do not own that item');
        const it = { def: r.def_id, rarity: r.rarity, up: r.up };
        const cost = upgradeCost(it);
        if (!cost) throw new Error(`Already at the maximum upgrade (+${MAX_UPGRADE})`);
        api.spendMaterial(userId, materialFor(ITEMS[r.def_id].level), upgradeMaterials(it)); // gold AND minerals
        api.spend(userId, cost);
        q.upgradeItem.run(r.id, userId);
      });
    },
    /** Add a level to an enchantment of an item (or put the enchantment on it at level I). */
    enchant(userId, itemId, id) {
      return tx(() => {
        const r = q.item.get(Number(itemId), userId);
        if (!r) throw new Error('You do not own that item');
        const it = { def: r.def_id, rarity: r.rarity, enchants: JSON.parse(r.enchants) };
        const c = enchantCost(it, id);
        if (c.error) throw new Error(c.error);
        api.spendMaterial(userId, materialFor(ITEMS[r.def_id].level), c.materials);
        api.spend(userId, c.gold);
        const next = sanitizeEnchants([...it.enchants.filter((e) => e[0] !== id), [id, c.level]], r.rarity);
        q.setEnchants.run(JSON.stringify(next), r.id, userId);
      });
    },
    /** Craft a plain Common item from minerals and gold. */
    craft(userId, defId) {
      const c = craftCost(defId);
      if (!c) throw new Error('Unknown item');
      return tx(() => {
        if (q.countItems.get(userId).n >= MAX_ITEMS) throw new Error(`Your bag is full (${MAX_ITEMS} items): sell or discard something`);
        api.spendMaterial(userId, materialFor(ITEMS[defId].level), c.materials);
        api.spend(userId, c.gold);
        return api.grantItem(userId, { def: defId, rarity: 'common' });
      });
    },
    // ---- materials ----
    materials: (userId) => Object.fromEntries(q.mats.all(userId).map((r) => [r.material, r.qty])),
    /** Adds minerals to the stash (server-made rewards only). */
    grantMaterial(userId, id, qty) {
      if (!MATERIALS[id]) throw new Error('Unknown material');
      q.addMat.run(userId, id, Math.max(0, Math.round(qty)));
    },
    spendMaterial(userId, id, qty) {
      const have = q.mat.get(userId, id)?.qty ?? 0;
      if (have < qty) throw new Error(`Not enough ${MATERIALS[id]?.name ?? 'materials'} (you need ${qty}, you have ${have})`);
      q.takeMat.run(qty, userId, id);
    },
    // ---- campaign progress: { mission: { difficulty: true } } ----
    campaignProgress(userId) {
      const out = {};
      for (const r of q.progress.all(userId)) (out[r.mission] ??= {})[r.difficulty] = true;
      return out;
    },
    clearMission(userId, mission, difficulty) {
      q.clearMission.run(userId, mission, difficulty, now());
      return api.campaignProgress(userId);
    },
    // ---- power and expeditions ----
    /** The character's Power: { power, offense, survival, ... }. */
    power(userId) {
      const p = api.getProfile(userId);
      return characterPower(p.points, api.listItems(userId).filter((i) => i.slot), levelOf(p.xp).level);
    },
    /** The running expedition { id, hours, startedAt, endsAt, power, reward: {material, qty, gold} } or null. */
    expedition(userId) {
      const r = q.expedition.get(userId);
      return r ? { id: r.exp_id, hours: r.hours, startedAt: r.started_at, endsAt: r.ends_at, power: r.power, reward: { material: r.material, qty: r.qty, gold: r.gold } } : null;
    },
    startExpedition(userId, expId, hours, rand = Math.random) {
      return tx(() => {
        if (q.expedition.get(userId)) throw new Error('Your gladiator is already away on an expedition');
        const exp = expeditionById(expId);
        const power = api.power(userId).power;
        const err = checkStart(exp, Number(hours), api.levelOf(userId), power);
        if (err) throw new Error(err);
        const reward = rollReward(exp, Number(hours), power, rand);
        const t = now();
        q.insertExpedition.run(userId, exp.id, Number(hours), t, t + Number(hours) * 3_600_000, power, reward.material, reward.qty, reward.gold);
      });
    },
    /** Collect a finished expedition. Returns the reward. */
    claimExpedition(userId) {
      return tx(() => {
        const e = api.expedition(userId);
        if (!e) throw new Error('No expedition to collect');
        if (now() < e.endsAt) throw new Error('Your gladiator is not back yet');
        q.deleteExpedition.run(userId);
        q.addMat.run(userId, e.reward.material, e.reward.qty);
        api.addGold(userId, e.reward.gold);
        const items = []; // gear comes back too: 1 item (2 on the long trip), for refining or wearing
        for (let i = 0; i < (e.hours >= 24 ? 2 : 1); i++) items.push(api.drop(userId, { won: true }));
        return { ...e.reward, items: items.filter(Boolean) };
      });
    },
    /** Call the expedition off: nothing is gained. */
    abandonExpedition(userId) {
      if (q.deleteExpedition.run(userId).changes === 0) throw new Error('No expedition running');
    },
    /** Sell an item from the bag. Returns the gold you got. */
    sell(userId, itemId) {
      return tx(() => {
        const r = q.item.get(Number(itemId), userId);
        if (!r) throw new Error('You do not own that item');
        if (r.slot) throw new Error('Take it off before selling it');
        const gold = sellValue({ def: r.def_id, rarity: r.rarity, up: r.up });
        q.deleteItem.run(r.id, userId);
        api.addGold(userId, gold);
        return gold;
      });
    },
    /** Sell several bag items at once, all or nothing. Returns the gold you got. */
    sellMany(userId, itemIds) {
      const ids = [...new Set((Array.isArray(itemIds) ? itemIds : []).map(Number))];
      if (!ids.length) throw new Error('Pick something to sell');
      if (ids.length > 200) throw new Error('Too many items at once');
      return tx(() => {
        let gold = 0;
        for (const id of ids) {
          const r = q.item.get(id, userId);
          if (!r) throw new Error('You do not own one of those items');
          if (r.slot) throw new Error('Take it off before selling it');
          gold += sellValue({ def: r.def_id, rarity: r.rarity, up: r.up });
        }
        for (const id of ids) q.deleteItem.run(id, userId);
        api.addGold(userId, gold);
        return gold;
      });
    },
    publicUser: (id) => publicUser(q.userRow.get(id)),
    // ---- friends ----
    /** Players whose name or username starts with `text` (not you). */
    searchUsers(userId, text) {
      const t = String(text ?? '').trim().slice(0, 20).replace(/[\\%_]/g, (c) => `\\${c}`);
      return t.length < 2 ? [] : q.search.all(userId, `${t}%`, `${t}%`);
    },
    touchSeen(userId, t = now()) {
      q.seen.run(t, userId);
    },
    /** A finished PvP match: counts toward the profile's win rate. */
    recordMatch(userId, won) {
      q.record.run(won ? 1 : 0, userId);
    },
    areFriends: (a, b) => Boolean(q.friendOf.get(Math.min(a, b), Math.max(a, b))),
    friends: (userId) => q.friendRows.all(userId, userId, userId).map((r) => ({ id: r.id, name: r.name, username: r.username, picture: r.picture, lastSeen: r.last_seen_at, since: r.since })),
    requestsIn: (userId) => q.reqIn.all(userId).map((r) => ({ id: r.id, name: r.name, username: r.username, picture: r.picture, at: r.created_at })),
    requestsOut: (userId) => q.reqOut.all(userId).map((r) => ({ id: r.id, name: r.name, username: r.username, picture: r.picture, at: r.created_at })),
    /** Ask `to` to be friends. If they had already asked you, you are friends now. Returns 'friends' or 'requested'. */
    requestFriend(from, to) {
      if (from === to) throw new Error('That is you');
      if (!q.userRow.get(to)) throw new Error('No such player');
      if (api.areFriends(from, to)) throw new Error('Already friends');
      if (q.blockOne.get(from, to)) throw new Error('You blocked this player');
      if (q.blockOne.get(to, from)) throw new Error('This player is not accepting requests');
      if (q.reqExists.get(to, from)) {
        api.acceptFriend(from, to);
        return 'friends';
      }
      if (q.reqExists.get(from, to)) throw new Error('Request already sent');
      if (q.countReqOut.get(from).n >= MAX_PENDING) throw new Error('Too many pending requests');
      if (q.countFriends.get(from, from).n >= MAX_FRIENDS) throw new Error(`You can have ${MAX_FRIENDS} friends at most`);
      q.addReq.run(from, to, now());
      return 'requested';
    },
    acceptFriend(me, from) {
      if (!q.reqExists.get(from, me)) throw new Error('No such request');
      if (q.countFriends.get(me, me).n >= MAX_FRIENDS) throw new Error(`You can have ${MAX_FRIENDS} friends at most`);
      tx(() => {
        q.delReq.run(from, me);
        q.delReq.run(me, from);
        q.addFriend.run(Math.min(me, from), Math.max(me, from), now());
      });
    },
    /** Decline a request sent to you, or cancel one you sent. */
    dropRequest(me, other) {
      q.delReq.run(other, me);
      q.delReq.run(me, other);
    },
    /** Is there a block between these two, in either direction? */
    blockedBetween: (a, b) => Boolean(q.blockHas.get(a, b, b, a)),
    /** Did `me` block `other`? */
    hasBlocked: (me, other) => Boolean(q.blockOne.get(me, other)),
    blocked: (me) => q.blockList.all(me),
    block(me, other) {
      if (me === other) throw new Error('That is you');
      if (!q.userRow.get(other)) throw new Error('No such player');
      tx(() => {
        q.blockAdd.run(me, other, now());
        q.delFriend.run(Math.min(me, other), Math.max(me, other));
        q.delReq.run(me, other);
        q.delReq.run(other, me);
      });
    },
    unblock(me, other) {
      q.blockDel.run(me, other);
    },
    removeFriend(me, other) {
      tx(() => {
        q.delFriend.run(Math.min(me, other), Math.max(me, other));
        q.delReq.run(me, other);
        q.delReq.run(other, me);
      });
    },
    /** A direct message to a friend. Returns the stored message. */
    sendMessage(from, to, text) {
      const body = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_DM);
      if (!body) throw new Error('Empty message');
      if (!api.areFriends(from, to)) throw new Error('You can only message friends');
      const t = now();
      const r = q.insertMsg.run(from, to, body, t);
      return { id: Number(r.lastInsertRowid), from, to, body, at: t };
    },
    /** The latest messages between two players, oldest first (`before`: a message id, for older ones). */
    messages(me, other, { before = Infinity, limit = 50 } = {}) {
      return q.history.all(me, other, other, me, Number.isFinite(before) ? before : Number.MAX_SAFE_INTEGER, Math.min(100, limit)).reverse()
        .map((r) => ({ id: r.id, from: r.from_id, to: r.to_id, body: r.body, at: r.created_at }));
    },
    /** The latest messages you sent or got, across every conversation, oldest first (the chat's "All messages"). */
    recentMessages(me, limit = 100) {
      return q.recent.all(me, Math.min(300, limit)).reverse()
        .map((r) => ({ id: r.id, from: r.from_id, to: r.to_id, body: r.body, at: r.created_at, name: r.other_name }));
    },
    unreadByFriend: (userId) => Object.fromEntries(q.unread.all(userId).map((r) => [r.from_id, r.n])),
    markRead(me, from) {
      q.markRead.run(now(), me, from);
    },
    /** What anybody may see of a player: no email, no gold. */
    publicProfile(userId) {
      const u = q.userRow.get(userId);
      if (!u) return null;
      const r = q.profile.get(userId);
      const profile = api.getProfile(userId);
      return {
        id: u.id, name: u.name, username: u.username ?? null, picture: u.picture, signedUp: u.created_at, lastSeen: u.last_seen_at,
        level: levelOf(profile.xp).level, power: api.power(userId).power, matches: r?.matches ?? 0, wins: r?.wins ?? 0,
        missions: new Set(q.progress.all(userId).map((x) => x.mission)).size,
        worn: q.wornItems.all(userId).map(toItem).map(({ def, rarity, enchants, up, slot }) => ({ def, rarity, enchants, up, slot })),
      };
    },
    deleteUser(userId) {
      q.deleteUser.run(userId);
    },
    close: () => db.close(),
  };
  return api;
}
