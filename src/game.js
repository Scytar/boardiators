// Boardiators — room & match rules. No DOM, no networking, no randomness, no clock.
//
// This is the slow, reliable layer shared by everyone: who's in the room,
// colours, bots, chat, health, eliminations and the winner. Everything that
// changes it goes through
//   reduce(state, action, senderId, now) → { state } | { error }
// on the HOST, which then broadcasts the new state.
//
// The fast layer — running, jumping, dashing, swinging — lives in src/arena/
// and is streamed separately (see arena/match.js). When a swing connects, the
// host turns it into a 'hit' action here, so health stays authoritative.
// Falling into a pit becomes a 'fall' action the same way.

import { MAPS, MAP_IDS, DEFAULT_MAP } from './arena/maps.js';
import { sanitizeTuning, tuningCount, fallDamageFor, statOverridesFor } from './arena/tuning.js';
import { buildStats, HP_PER_HEART, STAT_DEFS, BOT_HP } from './arena/stats.js';
import { sanitizePoints, bonusFromPoints, MAX_LEVEL } from './arena/progression.js';

// All tunable numbers live here.
export const RULES = Object.freeze({
  maxPlayers: 4,
  minPlayers: 2,
  hpMin: 1,
  hpMax: 10,
  hpDefault: 5,
  fallDamage: 2, // falling into a pit
  countdownMs: 3000, // "3, 2, 1, FIGHT!" before anyone can move
  chatMaxLength: 50, // characters per chat message (they show as balloons in the arena)
  chatMinIntervalMs: 400, // per-player flood guard
  chatHistory: 60, // messages kept in the room (late joiners see these)
});

// 10 colours to pick from in the lobby; each can only belong to one player at a time.
export const COLORS = Object.freeze([
  { id: 'red', name: 'Red', hex: '#e4572e' },
  { id: 'blue', name: 'Blue', hex: '#2fa4d6' },
  { id: 'yellow', name: 'Yellow', hex: '#f2c14e' },
  { id: 'green', name: 'Green', hex: '#7bc043' },
  { id: 'purple', name: 'Purple', hex: '#9b5de5' },
  { id: 'orange', name: 'Orange', hex: '#f08a24' },
  { id: 'pink', name: 'Pink', hex: '#f15bb5' },
  { id: 'teal', name: 'Teal', hex: '#13b5a6' },
  { id: 'white', name: 'White', hex: '#eeeae2' },
  { id: 'brown', name: 'Brown', hex: '#9a6440' },
]);
const colorById = (id) => COLORS.find((c) => c.id === id);
/** Who owns each colour right now: Map colourId -> playerId */
export function colorOwners(s) {
  return new Map(s.players.map((p) => [p.colorId, p.id]));
}

// Game phases form their own state machine:
//   lobby --start--> playing --(one gladiator left)--> over --restart--> lobby
export const Phase = Object.freeze({ LOBBY: 'lobby', PLAYING: 'playing', OVER: 'over' });

export function createGame(hostId) {
  return {
    phase: Phase.LOBBY,
    hostId,
    settings: { maxHp: RULES.hpDefault, map: DEFAULT_MAP },
    tuning: {}, // debug mode: gameplay values the host changed ({ path: number }, see arena/tuning.js)
    matchTuning: {}, // ...and the ones the current/last match runs with (copied at start)
    players: [],
    // player: { id, name, seat, colorId, color, colorName, connected, ready, alive, hp, bot?, difficulty? }
    startsAt: 0, // host time when fighters may move (after the countdown)
    matchId: 0, // increments per match, so the arena can tell matches apart
    winnerId: null,
    lastHit: null, // { seq, by, victim, dir, hp } — the arena applies the knockback
    log: [],
    chat: [], // { seq, by, name, color, text, at } — last RULES.chatHistory messages
    version: 0, // increments on every accepted action; clients can drop stale states
  };
}

// --------------------------------------------------------------- Helpers ---

export const BOT_DIFFICULTIES = ['normal', 'hard'];
const BOT_NAMES = ['Maximus', 'Spartacus', 'Crixus', 'Flamma', 'Priscus', 'Verus', 'Commodus', 'Tetraites'];

const ordinal = (n) => {
  const t = n % 100;
  const suffix = t >= 11 && t <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th';
  return `${n}${suffix}`;
};

/**
 * Same name as someone already in the room → "Ana (1st impostor)", then
 * "(2nd impostor)", … Compared case-insensitively, ignoring any suffix.
 */
export function uniqueName(s, name) {
  const base = (n) => n.replace(/ \(\d+(st|nd|rd|th) impostor\)$/, '').toLowerCase();
  const taken = new Set(s.players.map((p) => p.name.toLowerCase()));
  if (!s.players.some((p) => base(p.name) === name.toLowerCase())) return name;
  for (let i = 1; ; i++) {
    const candidate = `${name} (${ordinal(i)} impostor)`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export const playerById = (s, id) => s.players.find((p) => p.id === id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Lobby: who still has to press Ready (the host doesn't need to). */
export function notReady(s) {
  return s.players.filter((p) => p.id !== s.hostId && !p.bot && !p.ready); // bots are always ready
}

/** ms left in the start countdown (0 once the fight is on). */
export function countdownLeft(s, now) {
  return s.phase === Phase.PLAYING ? Math.max(0, s.startsAt - now) : 0;
}

// --------------------------------------------------------------- Reducer ---

export function reduce(state, action, senderId, now = 0) {
  const handler = handlers[action?.type];
  if (!handler) return { error: `Unknown action "${action?.type}"` };
  const draft = structuredClone(state);
  const error = handler(draft, action, senderId, now);
  if (error) return { error };
  draft.version++;
  return { state: draft };
}

const handlers = {
  // ---- lobby ----
  join(s, { name }, sender) {
    if (s.phase !== Phase.LOBBY) return 'Game already in progress';
    if (playerById(s, sender)) return 'Already joined';
    if (s.players.length >= RULES.maxPlayers) return 'Room is full';
    const taken = new Set(s.players.map((p) => p.seat));
    const seat = [0, 1, 2, 3].find((i) => !taken.has(i));
    const cleanName = uniqueName(s, String(name ?? '').trim().slice(0, 16) || `Gladiator ${seat + 1}`);
    // Default colour: the seat's classic colour if free, else the first free one.
    const owners = colorOwners(s);
    const c = [COLORS[seat], ...COLORS].find((x) => !owners.has(x.id));
    s.players.push({
      id: sender, name: cleanName, seat, colorId: c.id, color: c.hex, colorName: c.name,
      connected: true, ready: false, alive: true, ...vitals(s.settings.maxHp),
    });
    s.players.sort((a, b) => a.seat - b.seat);
    log(s, `${cleanName} entered the arena`);
  },

  // ---- bots (host only, lobby). The host's browser plays them: see arena/bot.js ----
  addBot(s, _a, sender) {
    if (sender !== s.hostId) return 'Only the host can add bots';
    if (s.phase !== Phase.LOBBY) return 'Game already in progress';
    if (s.players.length >= RULES.maxPlayers) return 'Room is full';
    let n = 1;
    while (playerById(s, `bot-${n}`)) n++;
    const used = new Set(s.players.map((p) => p.name));
    const name = BOT_NAMES.find((x) => !used.has(`🤖 ${x}`)) ?? `Bot ${n}`;
    const err = handlers.join(s, { name: `🤖 ${name}` }, `bot-${n}`);
    if (err) return err;
    Object.assign(playerById(s, `bot-${n}`), { bot: true, ready: true, difficulty: 'normal' });
  },

  botDifficulty(s, { id, difficulty }, sender) {
    if (sender !== s.hostId) return 'Only the host can change bots';
    if (s.phase !== Phase.LOBBY) return 'Game already in progress';
    const p = playerById(s, id);
    if (!p?.bot) return 'Not a bot';
    if (!BOT_DIFFICULTIES.includes(difficulty)) return 'Unknown difficulty';
    p.difficulty = difficulty;
  },

  removeBot(s, { id }, sender) {
    if (sender !== s.hostId) return 'Only the host can remove bots';
    if (s.phase !== Phase.LOBBY) return 'Game already in progress';
    const p = playerById(s, id);
    if (!p?.bot) return 'Not a bot';
    s.players = s.players.filter((x) => x.id !== id);
    log(s, `${p.name} left`);
  },

  // ---- chat: lobby and match, anyone in the room ----
  chat(s, { text }, sender, now) {
    const p = playerById(s, sender);
    if (!p) return 'Not in room';
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, RULES.chatMaxLength);
    if (!clean) return 'Empty message';
    const mine = s.chat.filter((m) => m.by === sender);
    if (mine.length && now - mine[mine.length - 1].at < RULES.chatMinIntervalMs) return 'Slow down';
    const seq = (s.chat[s.chat.length - 1]?.seq ?? 0) + 1;
    s.chat.push({ seq, by: sender, name: p.name, color: p.color, text: clean, at: now });
    if (s.chat.length > RULES.chatHistory) s.chat.shift();
  },

  leave(s, _a, sender) {
    const p = playerById(s, sender);
    if (!p) return 'Not in room';
    if (s.phase === Phase.LOBBY) {
      s.players = s.players.filter((x) => x.id !== sender);
    } else {
      p.connected = false;
      if (p.alive) eliminate(s, p);
    }
    log(s, `${p.name} left`);
  },

  settings(s, { patch }, sender) {
    if (sender !== s.hostId) return 'Only the host can change settings';
    if (s.phase !== Phase.LOBBY) return 'Settings are locked during a game';
    if (!patch || typeof patch !== 'object') return 'Invalid settings';
    const next = { ...s.settings };
    if ('maxHp' in patch) {
      const n = Math.round(Number(patch.maxHp));
      if (!Number.isFinite(n)) return 'Invalid health';
      next.maxHp = clamp(n, RULES.hpMin, RULES.hpMax);
    }
    if ('map' in patch) {
      if (!MAP_IDS.includes(patch.map)) return 'Unknown arena';
      next.map = patch.map;
    }
    const changed = JSON.stringify(next) !== JSON.stringify(s.settings);
    s.settings = next;
    if (changed) {
      for (const p of s.players) {
        p.ready = Boolean(p.bot); // everyone re-confirms the new rules
        Object.assign(p, vitals(next.maxHp, {}, p.bonus));
      }
    }
  },

  // ---- character sheet: how I spent my attribute points (lobby only; arena/progression.js) ----
  // The client says its level and its points; the room re-checks them (per-stat caps, total
  // within what that level gives) and turns them into stat bonuses for the next match.
  loadout(s, { points, level }, sender) {
    if (s.phase !== Phase.LOBBY) return 'The character sheet is locked during a game';
    const p = playerById(s, sender);
    if (!p || p.bot) return 'Invalid loadout';
    const lv = clamp(Math.round(Number(level)) || 1, 1, MAX_LEVEL);
    p.level = lv;
    p.points = sanitizePoints(points, lv);
    p.bonus = bonusFromPoints(p.points);
    Object.assign(p, vitals(s.settings.maxHp, {}, p.bonus));
  },

  // ---- bots (host only, lobby): the host sets a bot's attributes ----
  // `values` are the final stats the host wants (attack, defense, health in HP, ...); the room
  // keeps them as bonuses over the base stats, like a player's progression.
  botStats(s, { id, values }, sender) {
    if (sender !== s.hostId) return 'Only the host can set bot attributes';
    if (s.phase !== Phase.LOBBY) return 'Attributes are locked during a game';
    const p = playerById(s, id);
    if (!p?.bot) return 'Not a bot';
    if (!values || typeof values !== 'object') return 'Invalid attributes';
    const bonus = {};
    for (const [key, , , min, max, , def] of STAT_DEFS) {
      const n = Number(values[key]);
      if (!Number.isFinite(n)) continue;
      const d = Math.round((clamp(n, min, max) - def) * 1000) / 1000;
      if (d) bonus[key] = d;
    }
    const hp = Number(values.health);
    if (Number.isFinite(hp)) {
      const d = clamp(Math.round(hp), BOT_HP[0], BOT_HP[1]) - s.settings.maxHp * HP_PER_HEART;
      if (d) bonus.health = d;
    }
    p.bonus = bonus;
    Object.assign(p, vitals(s.settings.maxHp, {}, bonus));
  },

  // ---- debug mode: the host changes gameplay values for the next match ----
  tuning(s, { values }, sender) {
    if (sender !== s.hostId) return 'Only the host can change gameplay values';
    const next = sanitizeTuning(values);
    if (JSON.stringify(next) === JSON.stringify(s.tuning ?? {})) return;
    s.tuning = next;
    const n = tuningCount(next);
    log(s, n ? `⚠ Debug: the host changed ${n} gameplay value${n > 1 ? 's' : ''} (from the next match)` : 'Debug: gameplay values back to normal (from the next match)');
  },

  color(s, { colorId }, sender) {
    if (s.phase !== Phase.LOBBY) return 'Colours can only be changed in the lobby';
    const p = playerById(s, sender);
    if (!p) return 'Not in room';
    const c = colorById(colorId);
    if (!c) return 'Unknown colour';
    const owner = colorOwners(s).get(c.id);
    if (owner && owner !== sender) return `${c.name} is already taken`;
    Object.assign(p, { colorId: c.id, color: c.hex, colorName: c.name }); // old colour is freed
  },

  ready(s, { ready }, sender) {
    if (s.phase !== Phase.LOBBY) return 'Not in the lobby';
    const p = playerById(s, sender);
    if (!p) return 'Not in room';
    p.ready = Boolean(ready);
  },

  start(s, _a, sender, now) {
    if (sender !== s.hostId) return 'Only the host can start';
    if (s.phase !== Phase.LOBBY) return 'Already started';
    if (s.players.length < RULES.minPlayers) return `Need at least ${RULES.minPlayers} players`;
    const waiting = notReady(s);
    if (waiting.length) return `Waiting for ${waiting.map((p) => p.name).join(', ')} to be ready`;
    const matchTuning = { ...(s.tuning ?? {}) };
    // everyone's stats for this match: the base stats (debug-tuned) plus their progression bonus (p.bonus, from their loadout)
    for (const p of s.players) Object.assign(p, { alive: true }, vitals(s.settings.maxHp, statOverridesFor(matchTuning), p.bonus));
    Object.assign(s, { phase: Phase.PLAYING, startsAt: now + RULES.countdownMs, matchId: s.matchId + 1, winnerId: null, lastHit: null, matchTuning });
    log(s, 'Let the games begin!');
  },

  restart(s, _a, sender) {
    if (sender !== s.hostId) return 'Only the host can restart';
    if (s.phase !== Phase.OVER) return 'Game is not over';
    s.players = s.players.filter((p) => p.connected);
    for (const p of s.players) Object.assign(p, { alive: true, ...vitals(s.settings.maxHp, {}, p.bonus), ready: Boolean(p.bot) });
    Object.assign(s, { phase: Phase.LOBBY, winnerId: null, lastHit: null, startsAt: 0 });
    log(s, 'Back to the lobby');
  },

  // ---- match: the host's arena reports a sword hit (host only) ----
  // kind: 'sweep' (knocked down, no damage) or 'pin' (the sweep strike's plunge).
  // dmg: whole HP, already worked out by the referee from attack, defense and crit (see arena/stats.js).
  hit(s, { by, victim, dir, dmg = HP_PER_HEART, crit = false, kind }, sender, now) {
    if (sender !== s.hostId) return 'Only the host referees hits';
    if (s.phase !== Phase.PLAYING) return 'Not playing';
    if (now < s.startsAt) return 'Not started';
    const a = playerById(s, by);
    const v = playerById(s, victim);
    if (!a?.alive || !v?.alive || a.id === v.id) return 'Invalid hit';
    const k = ['sweep', 'pin', 'chariot', 'chain'].includes(kind) ? kind : undefined;
    const damage = k === 'sweep' ? 0 : clamp(Math.round(Number(dmg)) || 1, 1, MAX_HIT);
    const isCrit = damage > 0 && crit === true;
    v.hp = Math.max(0, v.hp - damage);
    const seq = (s.lastHit?.seq ?? 0) + 1;
    s.lastHit = { seq, by: a.id, victim: v.id, dir: dir < 0 ? -1 : 1, hp: v.hp, dmg: damage, ...(isCrit ? { crit: true } : {}), ...(k ? { kind: k } : {}) };
    if (k === 'sweep') {
      log(s, `${a.name} swept ${v.name} off their feet`);
      return;
    }
    if (v.hp <= 0) {
      log(s, `${a.name} slew ${v.name}!`);
      eliminate(s, v);
    } else {
      const how = k === 'pin' ? `${a.name} skewered ${v.name}` : k === 'chariot' ? `${a.name}'s golden chariot trampled ${v.name}` : `${a.name} hit ${v.name}`;
      log(s, `${isCrit ? 'CRITICAL! ' : ''}${how} for ${damage} (${v.hp}/${v.maxHp} HP left)`);
    }
  },

  // ---- match: the host's arena ticks health regeneration once a second (host only) ----
  regen(s, _a, sender, now) {
    if (sender !== s.hostId) return 'Only the host referees regeneration';
    if (s.phase !== Phase.PLAYING) return 'Not playing';
    if (now < s.startsAt) return 'Not started';
    for (const p of s.players) {
      const rate = p.stats?.healthRegen ?? 0;
      if (!p.alive || rate <= 0 || p.hp >= p.maxHp) continue;
      p.regenAcc = (p.regenAcc ?? 0) + rate; // fractions of an HP add up
      const whole = Math.floor(p.regenAcc);
      p.regenAcc -= whole;
      p.hp = Math.min(p.maxHp, p.hp + whole);
    }
  },

  // ---- match: the host's arena reports a fighter fell into a pit (host only) ----
  fall(s, { victim }, sender, now) {
    if (sender !== s.hostId) return 'Only the host referees falls';
    if (s.phase !== Phase.PLAYING) return 'Not playing';
    if (now < s.startsAt) return 'Not started';
    const v = playerById(s, victim);
    if (!v?.alive) return 'Invalid fall';
    const damage = fallDamageFor(s.matchTuning, RULES.fallDamage) * HP_PER_HEART; // pits ignore defense
    v.hp = Math.max(0, v.hp - damage);
    const seq = (s.lastHit?.seq ?? 0) + 1;
    s.lastHit = { seq, by: null, victim: v.id, dir: 0, hp: v.hp, dmg: damage, fall: true };
    if (v.hp <= 0) {
      log(s, `${v.name} fell to their doom!`);
      eliminate(s, v);
    } else {
      log(s, `${v.name} fell into the abyss for ${damage} (${v.hp}/${v.maxHp} HP left)`);
    }
  },
};

const MAX_HIT = 9999;

/** A fighter's health and stats at full health. `hearts`: the lobby's health setting; `values`: stat overrides. */
function vitals(hearts, values = {}, bonus = {}) {
  const stats = buildStats(hearts, values, bonus);
  return { hp: stats.health, maxHp: stats.health, stats, regenAcc: 0 };
}

/** Display name of the room's arena. */
export const mapName = (s) => (MAPS[s.settings.map] ?? MAPS[DEFAULT_MAP]).name;

// ------------------------------------------------------------- Mechanics ---

function eliminate(s, victim) {
  Object.assign(victim, { alive: false, hp: 0 });
  const alive = s.players.filter((p) => p.alive);
  if (alive.length <= 1) {
    s.phase = Phase.OVER;
    s.winnerId = alive[0]?.id ?? null;
    log(s, alive[0] ? `${alive[0].name} is the champion!` : 'Nobody survived');
  }
}

function log(s, text) {
  s.log.push(text);
  if (s.log.length > 40) s.log.shift();
}
