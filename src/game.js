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
import { sanitizePoints, growthBonus, MAX_LEVEL } from './arena/progression.js';
import { ITEM_STATS } from './arena/items.js';
import { WEAPON_IDS } from './arena/weapons.js';
import { MISSIONS, MISSION_IDS, DEFAULT_MISSION, DIFFICULTY_IDS, ENEMY_KINDS, summonsOf, stageOf, stageCount, isBossStage, enemyBonus, GATHER_MS } from './arena/campaign.js';

// All tunable numbers live here.
export const RULES = Object.freeze({
  maxPlayers: 6, // the most any mode takes (Team Clash 3v3); see capacityFor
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
    settings: { maxHp: RULES.hpDefault, map: DEFAULT_MAP, private: false, mode: 'arena', teamSize: 3, mission: DEFAULT_MISSION, difficulty: 'normal' }, // private: hidden from Quick join (the code still works). mode: 'arena' (free-for-all PvP), 'clash' (Team Clash: teamSize v teamSize) or 'campaign' (PvE, see arena/campaign.js)
    tuning: {}, // debug mode: gameplay values the host changed ({ path: number }, see arena/tuning.js)
    debug: false, // debug tools on (host): the idle dummy bot and dragging it around
    matchTuning: {}, // ...and the ones the current/last match runs with (copied at start)
    players: [],
    // player: { id, name, seat, colorId, color, colorName, connected, ready, alive, hp, bot?, difficulty? }
    startsAt: 0, // host time when fighters may move (after the countdown)
    matchId: 0, // increments per match, so the arena can tell matches apart
    winnerId: null,
    winnerTeam: null, // Team Clash: 'a' or 'b'
    campaign: null, // campaign mode: { missionId, difficulty, stage, stages, map, wave, waves, enemies: [{ id, kind, name, color, hp, maxHp, alive, stats }], nextEnemy, phase, gatherAt, waypoint, summons } — see startCampaign
    lastHit: null, // { seq, by, victim, dir, hp } — the arena applies the knockback
    log: [],
    chat: [], // { seq, by, name, color, text, at } — last RULES.chatHistory messages
    version: 0, // increments on every accepted action; clients can drop stale states
  };
}

// --------------------------------------------------------------- Helpers ---

export const BOT_DIFFICULTIES = ['normal', 'hard', 'idle']; // 'idle' (a dummy that does nothing, can be dragged around) only while the room's debug tools are on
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
/** A player or, in the campaign, an enemy (enemy ids start with "e"). Enemies look like players: id, name, color, hp, maxHp, alive, stats. */
export const entityById = (s, id) => playerById(s, id) ?? s.campaign?.enemies.find((e) => e.id === id);
export const isEnemyId = (id) => typeof id === 'string' && id[0] === 'e';
/** How many can be in the room: 4 in Arena and Campaign, 2 × the team size in Team Clash. */
export const capacityFor = (s) => (s.settings.mode === 'clash' ? s.settings.teamSize * 2 : 4);
export const TEAM_SIZES = Object.freeze([2, 3]);
export const TEAMS = Object.freeze({ a: { name: 'Team Green', hex: '#1f7a3a' }, b: { name: 'Team Yellow', hex: '#ffd91a' } });
export const isClash = (s) => s.settings.mode === 'clash';
export const teamCount = (s, team) => s.players.filter((p) => p.team === team).length;
/** Where a player starts in Team Clash: their team and their place within it (null outside Team Clash). */
export function spawnSlot(s, id) {
  const p = playerById(s, id);
  if (!p?.team || !isClash(s)) return null;
  return { team: p.team, index: s.players.filter((x) => x.team === p.team && x.seat < p.seat).length };
}
/** Did this player win? (Arena: the last one standing; Team Clash: the winning team; the campaign: nobody.) */
export const won = (s, id) => (s.winnerTeam ? playerById(s, id)?.team === s.winnerTeam : s.winnerId === id);
/** Are these two on the same side? (only in Team Clash) */
export const allies = (s, x, y) => isClash(s) && Boolean(x) && Boolean(y) && playerById(s, x)?.team === playerById(s, y)?.team;
/** Gives everybody a team (keeps whoever has one and still fits, balances the rest). */
function assignTeams(s) {
  const cap = s.settings.teamSize;
  const kept = { a: 0, b: 0 };
  for (const p of s.players) {
    if (p.team && kept[p.team] < cap) kept[p.team]++;
    else p.team = null;
  }
  for (const p of s.players) if (!p.team) { p.team = kept.a <= kept.b ? 'a' : 'b'; kept[p.team]++; }
}

/** The minimum number of players to start: a campaign can be played alone. */
export const minPlayersFor = (s) => (s.settings.mode === 'campaign' ? 1 : RULES.minPlayers);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** What a hit does besides damage (launch / push speed, stagger, a position to snap to, who holds the victim): only sane numbers pass. */
function cleanFx(fx) {
  if (!fx || typeof fx !== 'object') return null;
  const o = {};
  for (const [k, max] of [['up', 1500], ['push', 1600], ['rec', 2]]) {
    const v = Number(fx[k]);
    if (Number.isFinite(v) && v > 0) o[k] = Math.min(max, v);
  }
  const x = Number(fx.x);
  if (fx.x !== undefined && Number.isFinite(x)) o.x = clamp(x, -200, 20000);
  if (typeof fx.hold === 'string') o.hold = fx.hold.slice(0, 40);
  return Object.keys(o).length ? o : null;
}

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
  join(s, { name, uid }, sender) {
    if (s.phase !== Phase.LOBBY) return 'Game already in progress';
    if (playerById(s, sender)) return 'Already joined';
    if (s.players.length >= capacityFor(s)) return 'Room is full';
    const taken = new Set(s.players.map((p) => p.seat));
    const seat = [0, 1, 2, 3, 4, 5].find((i) => !taken.has(i));
    const cleanName = uniqueName(s, String(name ?? '').trim().slice(0, 16) || `Gladiator ${seat + 1}`);
    // Default colour: the seat's classic colour if free, else the first free one.
    const owners = colorOwners(s);
    const c = [COLORS[seat], ...COLORS].find((x) => !owners.has(x.id));
    s.players.push({
      id: sender, name: cleanName, seat, ...(Number.isInteger(uid) ? { uid } : {}), colorId: c.id, color: c.hex, colorName: c.name,
      connected: true, ready: false, alive: true, ...vitals(s.settings.maxHp),
      ...(isClash(s) ? { team: teamCount(s, 'a') <= teamCount(s, 'b') ? 'a' : 'b' } : {}),
    });
    s.players.sort((a, b) => a.seat - b.seat);
    log(s, `${cleanName} entered the arena`);
  },

  // ---- bots (host only, lobby). The host's browser plays them: see arena/bot.js ----
  addBot(s, _a, sender) {
    if (sender !== s.hostId) return 'Only the host can add bots';
    if (s.phase !== Phase.LOBBY) return 'Game already in progress';
    if (s.players.length >= capacityFor(s)) return 'Room is full';
    let n = 1;
    while (playerById(s, `bot-${n}`)) n++;
    const used = new Set(s.players.map((p) => p.name));
    const name = BOT_NAMES.find((x) => !used.has(`🤖 ${x}`)) ?? `Bot ${n}`;
    const err = handlers.join(s, { name: `🤖 ${name}` }, `bot-${n}`);
    if (err) return err;
    Object.assign(playerById(s, `bot-${n}`), { bot: true, ready: true, difficulty: 'normal' });
  },

  /** Team Clash: move yourself (or, as the host, a bot) to the other team, if it still has room. */
  setTeam(s, { team, id }, sender) {
    if (s.phase !== Phase.LOBBY) return 'Game already in progress';
    if (!isClash(s)) return 'Teams are only used in Team Clash';
    if (!TEAMS[team]) return 'Unknown team';
    const p = playerById(s, id ?? sender);
    if (!p) return 'Not in room';
    if (p.id !== sender && !(sender === s.hostId && p.bot)) return 'You can only move yourself';
    if (p.team === team) return;
    if (teamCount(s, team) >= s.settings.teamSize) return `${TEAMS[team].name} is full`;
    p.team = team;
    log(s, `${p.name} joined ${TEAMS[team].name}`);
  },

  botDifficulty(s, { id, difficulty }, sender) {
    if (sender !== s.hostId) return 'Only the host can change bots';
    if (s.phase !== Phase.LOBBY) return 'Game already in progress';
    const p = playerById(s, id);
    if (!p?.bot) return 'Not a bot';
    if (!BOT_DIFFICULTIES.includes(difficulty)) return 'Unknown difficulty';
    if (difficulty === 'idle' && !s.debug) return 'The idle bot needs debug mode';
    p.difficulty = difficulty;
  },

  // the host's weapon for a bot (lobby): the bot fights with that weapon's moves and tactics
  botWeapon(s, { id, weapon }, sender) {
    if (sender !== s.hostId) return 'Only the host can change bots';
    if (s.phase !== Phase.LOBBY) return 'Game already in progress';
    const p = playerById(s, id);
    if (!p?.bot) return 'Not a bot';
    if (!WEAPON_IDS.includes(weapon)) return 'Unknown weapon';
    p.weapon = weapon;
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
    if (sender === s.hostId) {
      // The room belongs to whoever is still here: the longest-seated connected human takes over.
      const next = s.players.find((x) => x.connected && !x.bot);
      s.hostId = next ? next.id : null;
      if (next) {
        next.ready = true; // the host never has to press Ready
        log(s, `${next.name} is now the host`);
      }
    }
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
    if ('private' in patch) next.private = patch.private === true;
    if ('mode' in patch) {
      if (!['arena', 'campaign', 'clash'].includes(patch.mode)) return 'Unknown game mode';
      next.mode = patch.mode;
    }
    if ('teamSize' in patch) {
      if (!TEAM_SIZES.includes(patch.teamSize)) return 'Teams are 2v2 or 3v3';
      next.teamSize = patch.teamSize;
    }
    if ('mission' in patch) {
      if (!MISSIONS[patch.mission]?.available) return 'That mission is not ready yet';
      next.mission = patch.mission;
    }
    if ('difficulty' in patch) {
      if (!DIFFICULTY_IDS.includes(patch.difficulty)) return 'Unknown difficulty';
      next.difficulty = patch.difficulty;
    }
    // Who can find the room is not a rule of the game: it doesn't make everyone re-confirm Ready.
    const cap = next.mode === 'clash' ? next.teamSize * 2 : 4;
    if (s.players.length > cap) return `Too many players for that mode (${cap} at most)`;
    const changed = next.teamSize !== s.settings.teamSize || next.maxHp !== s.settings.maxHp || next.map !== s.settings.map || next.mode !== s.settings.mode || next.mission !== s.settings.mission || next.difficulty !== s.settings.difficulty;
    const visibilityChanged = next.private !== Boolean(s.settings.private);
    s.settings = next;
    if (next.mode === 'clash') assignTeams(s);
    else for (const p of s.players) delete p.team;
    if (visibilityChanged) log(s, next.private ? 'The room is now private' : 'The room is now public');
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
    p.pointBonus = growthBonus(lv); // the level's own growth (no points to spend any more)
    p.bonus = mergeBonus(p.pointBonus, p.gear);
    Object.assign(p, vitals(s.settings.maxHp, {}, p.bonus));
  },

  // ---- lobby: the room (never a player's browser) says what a signed-in player's worn items add ----
  gear(s, { id, bonus }, sender) {
    if (sender !== s.hostId) return 'Only the room sets gear';
    if (s.phase !== Phase.LOBBY) return 'The character sheet is locked during a game';
    const p = playerById(s, id);
    if (!p || p.bot) return 'Invalid gear';
    const gear = {};
    for (const k of ITEM_STATS) {
      const v = Number(bonus?.[k]);
      if (Number.isFinite(v) && v > 0) gear[k] = Math.min(v, 5000);
    }
    p.gear = gear;
    p.weapon = WEAPON_IDS.includes(bonus?.weapon) ? bonus.weapon : 'sword'; // the worn Weapon item decides the moves
    p.bonus = mergeBonus(p.pointBonus ?? growthBonus(p.level), gear);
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

  // ---- debug tools: the idle dummy bot, and putting it somewhere else (host only) ----
  debugTools(s, { on }, sender) {
    if (sender !== s.hostId) return 'Only the host can switch debug mode';
    s.debug = on === true;
    if (!s.debug) for (const p of s.players) if (p.bot && p.difficulty === 'idle') p.difficulty = 'normal';
    log(s, s.debug ? '⚠ Debug mode on: the host can add idle bots' : 'Debug mode off');
  },
  debugDrop(s, { id, x, y }, sender) {
    if (sender !== s.hostId) return 'Only the host can move bots';
    if (!s.debug) return 'Debug mode is off';
    const p = playerById(s, id);
    if (!p?.bot || p.difficulty !== 'idle') return 'Only idle bots can be moved';
    const nx = Number(x);
    const ny = Number(y);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return 'Bad position';
    s.drop = { seq: (s.drop?.seq ?? 0) + 1, id, x: Math.round(nx), y: Math.round(ny) };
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
    if (s.players.length < minPlayersFor(s)) return `Need at least ${minPlayersFor(s)} player${minPlayersFor(s) > 1 ? 's' : ''}`;
    if (isClash(s) && (!teamCount(s, 'a') || !teamCount(s, 'b'))) return 'Each team needs at least one player';
    const waiting = notReady(s);
    if (waiting.length) return `Waiting for ${waiting.map((p) => p.name).join(', ')} to be ready`;
    const matchTuning = { ...(s.tuning ?? {}) };
    // everyone's stats for this match: the base stats (debug-tuned) plus their progression bonus (p.bonus, from their loadout)
    for (const p of s.players) Object.assign(p, { alive: true }, vitals(s.settings.maxHp, statOverridesFor(matchTuning), p.bonus));
    Object.assign(s, { phase: Phase.PLAYING, startsAt: now + RULES.countdownMs, matchId: s.matchId + 1, winnerId: null, winnerTeam: null, lastHit: null, matchTuning, campaign: null });
    if (s.settings.mode === 'campaign') {
      startCampaign(s);
      log(s, `${MISSIONS[s.settings.mission].name} (${s.settings.difficulty}): fight your way through!`);
    } else log(s, isClash(s) ? `Team Clash, ${s.settings.teamSize} vs ${s.settings.teamSize}: let the games begin!` : 'Let the games begin!');
  },

  restart(s, _a, sender) {
    if (sender !== s.hostId) return 'Only the host can restart';
    if (s.phase !== Phase.OVER) return 'Game is not over';
    s.players = s.players.filter((p) => p.connected);
    for (const p of s.players) Object.assign(p, { alive: true, ...vitals(s.settings.maxHp, {}, p.bonus), ready: Boolean(p.bot) });
    Object.assign(s, { phase: Phase.LOBBY, winnerId: null, winnerTeam: null, lastHit: null, startsAt: 0, campaign: null });
    log(s, 'Back to the lobby');
  },

  // ---- match: the host's arena reports a sword hit (host only) ----
  // kind: 'sweep' (knocked down, no damage), 'pin' (the sweep strike's plunge) or 'chariot'. knockdown: this blow knocks the victim down.
  // dmg: whole HP, already worked out by the referee from attack, defense and crit (see arena/stats.js).
  hit(s, { by, victim, dir, dmg = HP_PER_HEART, crit = false, kind, knockdown = false, fx, blocked = false }, sender, now) {
    if (sender !== s.hostId) return 'Only the host referees hits';
    if (s.phase !== Phase.PLAYING) return 'Not playing';
    if (now < s.startsAt) return 'Not started';
    const a = entityById(s, by);
    const v = entityById(s, victim);
    if (!a || !v?.alive || a.id === v.id || (!a.alive && !['arrow', 'chariot', 'burn'].includes(kind))) return 'Invalid hit'; // a dead fighter's arrows and chariot still count
    if (s.campaign && isEnemyId(a.id) === isEnemyId(v.id)) return 'No friendly fire';
    if (allies(s, a.id, v.id)) return 'No friendly fire';
    if (s.campaign && s.campaign.phase !== 'fight' && s.campaign.phase !== 'clear') return 'Not fighting';
    const k = ['sweep', 'pin', 'chariot'].includes(kind) ? kind : undefined;
    const damage = k === 'sweep' ? 0 : clamp(Math.round(Number(dmg)) || 1, 1, MAX_HIT);
    const isCrit = damage > 0 && crit === true;
    const blk = blocked === true && (kind === 'arrow' || kind === 'flame'); // (the referee already scaled the damage; a block never knocks down)
    const down = !blk && (knockdown === true || k === 'sweep' || k === 'pin'); // this blow knocks the victim down
    const enemy = isEnemyId(v.id);
    v.hp = Math.max(0, v.hp - damage);
    // A player at 0 HP is not dead: it is Fatal (no regeneration) until a knockdown or a fall in the abyss finishes it.
    const dead = enemy ? v.hp <= 0 : v.hp <= 0 && down;
    const fatal = !enemy && !dead && v.hp <= 0;
    const seq = (s.lastHit?.seq ?? 0) + 1;
    s.lastHit = { seq, by: a.id, victim: v.id, dir: dir < 0 ? -1 : 1, hp: v.hp, dmg: damage, ...(isCrit ? { crit: true } : {}), ...(k ? { kind: k } : {}), ...(blk ? { blocked: true } : {}), ...(knockdown === true && !blk ? { knockdown: true } : {}), ...(dead ? { kill: true } : {}), ...(fatal ? { fatal: true } : {}), ...(cleanFx(fx) ? { fx: cleanFx(fx) } : {}) };
    if (dead) {
      log(s, `${a.name} slew ${v.name}!`);
      if (enemy) v.alive = false;
      else eliminate(s, v);
    } else if (fatal) {
      if (!v.fatal) log(s, `${a.name} left ${v.name} fatally wounded — one knockdown from the end`);
      v.fatal = true;
    } else if (k === 'sweep') {
      log(s, `${a.name} swept ${v.name} off their feet`);
    } else {
      const how = blk ? `${v.name} blocked ${a.name}'s arrow` : k === 'pin' ? `${a.name} skewered ${v.name}` : k === 'chariot' ? `${a.name}'s golden chariot trampled ${v.name}` : `${a.name} hit ${v.name}`;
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
      if (!p.alive || p.fatal || rate <= 0 || p.hp >= p.maxHp) continue; // (a Fatal fighter doesn't regenerate)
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

// ---- campaign (host = the room's referee; see arena/authority.js for who dispatches what) ----
Object.assign(handlers, {
  /** The current wave is dead and another is next. */
  pveNextWave(s, _a, sender) {
    if (sender !== s.hostId) return 'Only the room runs the campaign';
    const c = s.campaign;
    if (!c || c.phase !== 'fight' || c.enemies.some((e) => e.alive) || c.wave + 1 >= c.waves) return 'No next wave';
    c.wave++;
    spawnWave(s);
  },
  /** The last enemy of the stage is dead: the boss stage wins the mission, any other lights up the sign. */
  pveClear(s, _a, sender) {
    if (sender !== s.hostId) return 'Only the room runs the campaign';
    const c = s.campaign;
    if (!c || c.phase !== 'fight' || c.enemies.some((e) => e.alive) || c.wave + 1 < c.waves) return 'Not cleared';
    const mission = MISSIONS[c.missionId];
    if (isBossStage(mission, c.stage)) {
      c.phase = 'victory';
      s.phase = Phase.OVER;
      s.winnerId = null;
      log(s, `${mission.name} is cleared!`);
    } else {
      c.phase = 'clear';
      c.gatherAt = 0;
      log(s, 'Stage clear! Gather at the sign.');
    }
  },
  /** The party is (not) all standing at the sign: `at` is when the 3 s countdown ends (host time), or 0 to cancel it. */
  pveGather(s, { at }, sender) {
    if (sender !== s.hostId) return 'Only the room runs the campaign';
    if (s.campaign?.phase !== 'clear') return 'Nothing to gather for';
    s.campaign.gatherAt = Number(at) > 0 ? Number(at) : 0;
  },
  /** On to the next stage: new map, new enemies, the fallen get back up. */
  pveAdvance(s, _a, sender, now) {
    if (sender !== s.hostId) return 'Only the room runs the campaign';
    const c = s.campaign;
    if (c?.phase !== 'clear') return 'Not cleared';
    const mission = MISSIONS[c.missionId];
    c.stage++;
    Object.assign(c, { map: stageOf(mission, c.stage).map, wave: 0, waves: stageOf(mission, c.stage).waves.length, enemies: [], phase: 'fight', gatherAt: 0, summons: 0, waypoint: MAPS[stageOf(mission, c.stage).map].waypoint });
    spawnWave(s);
    for (const p of s.players) if (p.connected && !p.alive) Object.assign(p, { alive: true, fatal: false, hp: Math.ceil(p.maxHp / 2) }); // the fallen get up with half health; whoever is standing keeps their HP (and Fatal)
    s.startsAt = now + 1500; // a moment to look around
    log(s, `${stageOf(mission, c.stage).title}`);
  },
  /** The boss calls for help. */
  pveSummon(s, _a, sender) {
    if (sender !== s.hostId) return 'Only the room runs the campaign';
    const c = s.campaign;
    if (c?.phase !== 'fight') return 'Not fighting';
    const boss = c.enemies.find((e) => e.alive && e.boss);
    const next = boss && summonsOf(boss.kind)[c.summons ?? 0];
    if (!next) return 'No more summons';
    c.summons = (c.summons ?? 0) + 1;
    for (const kind of next.kinds) addEnemy(s, kind);
    log(s, `${boss.name} calls its creatures!`);
  },
  /** A fallen player gets back up (a teammate is still standing). */
  pveRevive(s, { id }, sender) {
    if (sender !== s.hostId) return 'Only the room runs the campaign';
    const p = playerById(s, id);
    if (!s.campaign || !p || p.alive || !p.connected || !s.players.some((x) => x.alive)) return 'Cannot revive';
    Object.assign(p, { alive: true, fatal: false, hp: Math.ceil(p.maxHp / 2) });
    log(s, `${p.name} gets back up`);
  },
});

function startCampaign(s) {
  const mission = MISSIONS[s.settings.mission] ?? MISSIONS[DEFAULT_MISSION];
  const stage = stageOf(mission, 0);
  s.campaign = {
    missionId: mission.id, difficulty: s.settings.difficulty, stage: 0, stages: stageCount(mission), map: stage.map,
    wave: 0, waves: stage.waves.length, enemies: [], nextEnemy: 1, phase: 'fight', gatherAt: 0, summons: 0,
    waypoint: MAPS[stage.map].waypoint, size: s.players.length, // the party's size, fixed for the whole mission
  };
  spawnWave(s);
}

function addEnemy(s, kind) {
  const c = s.campaign;
  const k = ENEMY_KINDS[kind];
  const stats = buildStats(0, {}, enemyBonus(kind, c.difficulty, c.size));
  c.enemies.push({ id: `e${c.nextEnemy++}`, kind, name: k.name, color: k.color, boss: Boolean(k.boss), connected: true, alive: true, hp: stats.health, maxHp: stats.health, stats });
}

/** Puts the current wave's enemies in (and forgets the dead ones of earlier waves). */
function spawnWave(s) {
  const c = s.campaign;
  const stage = stageOf(MISSIONS[c.missionId], c.stage);
  c.enemies = c.enemies.filter((e) => e.alive);
  for (const kind of stage.waves[c.wave]) addEnemy(s, kind);
}

const MAX_HIT = 9999;

/** A fighter's health and stats at full health. `hearts`: the lobby's health setting; `values`: stat overrides. */
/** Two stat-bonus objects added together. */
function mergeBonus(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.round(((out[k] ?? 0) + v) * 1000) / 1000;
  return out;
}

function vitals(hearts, values = {}, bonus = {}) {
  const stats = buildStats(hearts, values, bonus);
  return { hp: stats.health, maxHp: stats.health, stats, regenAcc: 0, fatal: false };
}

/** Display name of the room's arena. */
export const mapName = (s) => (MAPS[s.campaign?.map ?? s.settings.map] ?? MAPS[DEFAULT_MAP]).name;

// ------------------------------------------------------------- Mechanics ---

function eliminate(s, victim) {
  Object.assign(victim, { alive: false, hp: 0, fatal: false });
  const alive = s.players.filter((p) => p.alive);
  if (s.campaign) { // a team: the mission is lost when nobody is left standing
    if (!alive.length && s.phase === Phase.PLAYING) {
      s.phase = Phase.OVER;
      s.winnerId = null;
      s.campaign.phase = 'defeat';
      log(s, 'The party has fallen… the mission starts over.');
    }
    return;
  }
  if (isClash(s)) { // the match ends when a whole team is down
    const left = ['a', 'b'].filter((t) => alive.some((p) => p.team === t));
    if (left.length <= 1 && s.phase === Phase.PLAYING) {
      s.phase = Phase.OVER;
      s.winnerTeam = left[0] ?? null;
      log(s, left[0] ? `${TEAMS[left[0]].name} wins the clash!` : 'Nobody survived');
    }
    return;
  }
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
