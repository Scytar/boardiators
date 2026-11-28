// Boardiators — pure game rules. No DOM, no networking, no randomness, no clock.
//
// Everything that changes the game goes through
//   reduce(state, action, senderId, now) → { state } | { error }
// `now` (ms) is supplied by the HOST, so the rules stay pure and deterministic:
// same inputs → same output. That's what lets the same rules run turn-based
// or real-time, and makes them trivial to unit-test or replay.

// All tunable numbers live here.
export const RULES = Object.freeze({
  maxPlayers: 4,
  minPlayers: 2,
  maxHp: 3,
  moveRange: 2, // normal move: any tile up to 2 away (can step over others)
  shieldMoveRange: 1, // move range while the shield is up
  spearRange: 3,
  horseRange: 6, // max straight-line distance for a horse charge
  boardMin: 8,
  boardMax: 40,
  boardDefault: 20,
  cooldownMin: 1, // real-time mode: seconds between actions
  cooldownMax: 30,
  cooldownDefault: 3,
  cooldownGraceMs: 150, // tolerance for clock offset / latency between peers
  // After using a skill, it's unavailable for this many of your turns
  // (real-time: available again after (turns + 1) cooldowns, i.e. the same rhythm).
  skillCooldownTurns: { horse: 1 },
  // Heal recharges longer each time you use it: the n-th heal costs
  // healCooldownBase + n(n+1)/2 turns → 5, 7, 10, 14, 19, 25, …
  healCooldownBase: 4,
  countdownMs: 3000, // "3, 2, 1, GO" before the first action
  shieldBreakTurns: 2, // after blocking a hit, the shield is down for this many of your turns
  // (real-time: this many cooldowns' worth of seconds)
  chatMaxLength: 200, // characters per chat message
  chatMinIntervalMs: 400, // per-player flood guard
  chatHistory: 60, // messages kept in the room (late joiners see these)
  // Real-time bots wait this fraction of the cooldown setting after they're
  // allowed to act (capped), so they don't react inhumanly fast.
  botReaction: { normal: 1, hard: 0.5 },
  botReactionMaxMs: 3000,
});

export const Mode = Object.freeze({ TURN: 'turn', REALTIME: 'realtime' });

// The 8 directions, clockwise from "up". y grows downwards (row 0 is the top).
export const DIRS = Object.freeze([
  [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1],
]);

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
const startSquares = (n) => [[0, 0], [n - 1, n - 1], [n - 1, 0], [0, n - 1]];

// Game phases form their own state machine:
//   lobby --start--> playing --(one gladiator left)--> over --restart--> lobby
export const Phase = Object.freeze({ LOBBY: 'lobby', PLAYING: 'playing', OVER: 'over' });

export function createGame(hostId) {
  return {
    phase: Phase.LOBBY,
    hostId,
    settings: { mode: Mode.TURN, boardSize: RULES.boardDefault, cooldown: RULES.cooldownDefault },
    players: [],
    // player: { id, name, seat, color, colorName, connected, ready,
    //           pos:[x,y]|null, alive, hp, shieldDir:[dx,dy]|null, healPending, healAt,
    //           skillTurns:{heal,horse}, skillReadyAt:{heal,horse}, readyAt, turnsTaken, bot }
    turnSeat: null, // turn mode only
    startsAt: 0, // host time when actions unlock (after the countdown)
    turnNumber: 0,
    winnerId: null,
    lastAction: null, // { seq, kind, by, path:[[x,y]...], hit:[x,y]|null, blocked, victimId } — for UI feedback/animation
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
export const currentPlayer = (s) => s.players.find((p) => p.seat === s.turnSeat) ?? null;
export const pieceAt = (s, x, y) =>
  s.players.find((p) => p.alive && p.pos && p.pos[0] === x && p.pos[1] === y) ?? null;
export const isRealtime = (s) => s.settings.mode === Mode.REALTIME;
export const boardSize = (s) => s.settings.boardSize;

const inBounds = (s, x, y) => x >= 0 && y >= 0 && x < s.settings.boardSize && y < s.settings.boardSize;
const chebyshev = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const sameDir = (a, b) => Boolean(a && b) && a[0] === b[0] && a[1] === b[1];
const isDir = (d) => Array.isArray(d) && DIRS.some((x) => sameDir(x, d));
/** Direction (one of the 8, roughly) pointing from `from` towards `to`. */
const dirTowards = (from, to) => [Math.sign(to[0] - from[0]), Math.sign(to[1] - from[1])];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Does `defender`'s shield stop an attack coming from `sourcePos`? */
export function shieldBlocks(defender, sourcePos) {
  return sameDir(defender.shieldDir, dirTowards(defender.pos, sourcePos));
}

/** The player if they're allowed to act at all right now (ignores real-time cooldown). */
function actor(s, playerId) {
  if (s.phase !== Phase.PLAYING) return null;
  const p = playerById(s, playerId);
  if (!p || !p.alive) return null;
  return isRealtime(s) || p.seat === s.turnSeat ? p : null;
}

/** Real-time mode: ms until this player may act again (0 = ready). */
export function cooldownLeft(s, playerId, now) {
  const p = playerById(s, playerId);
  if (!p || !isRealtime(s)) return 0;
  return Math.max(0, p.readyAt - now);
}

/** Is the shield usable again after breaking? */
function shieldReady(s, p, now) {
  return isRealtime(s) ? now >= p.shieldReadyAt : p.shieldTurns <= 0;
}

/** Skill recharge (heal, horse): { turns } / { ms }, or null if available. */
export function skillCooldown(s, playerId, skill, now) {
  const p = playerById(s, playerId);
  if (!p) return null;
  if (isRealtime(s)) {
    const at = p.skillReadyAt?.[skill] ?? 0;
    return now >= at ? null : { ms: at - now };
  }
  const turns = p.skillTurns?.[skill] ?? 0;
  return turns > 0 ? { turns } : null;
}
export const healCooldown = (s, id, now) => skillCooldown(s, id, 'heal', now);
export const horseCooldown = (s, id, now) => skillCooldown(s, id, 'horse', now);

/** Turns of recharge after a player's n-th heal (1-based): 5, 7, 10, 14, 19, … */
export const healCooldownTurns = (n) => RULES.healCooldownBase + (n * (n + 1)) / 2;

function startSkillCooldown(s, p, skill, now) {
  const turns = skill === 'heal' ? healCooldownTurns(p.healsUsed) : RULES.skillCooldownTurns[skill];
  if (isRealtime(s)) p.skillReadyAt[skill] = now + s.settings.cooldown * 1000 * (turns + 1);
  else p.skillTurns[skill] = turns;
}

const recharging = (cd, what) =>
  cd.turns ? `${what} ready in ${cd.turns} turn${cd.turns > 1 ? 's' : ''}` : `${what} recharging`;

/**
 * How long until a broken shield can be raised again:
 * { turns } in turn mode, { ms } in real-time, or null if it's available.
 */
export function shieldCooldown(s, playerId, now) {
  const p = playerById(s, playerId);
  if (!p || shieldReady(s, p, now)) return null;
  return isRealtime(s) ? { ms: p.shieldReadyAt - now } : { turns: p.shieldTurns };
}

/** ms left in the start countdown (0 once the fight is on). */
export function countdownLeft(s, now) {
  return s.phase === Phase.PLAYING ? Math.max(0, s.startsAt - now) : 0;
}

/** Validates a turn-ending action's actor: returns the player or an error string. */
function turnActor(s, sender, now) {
  const p = actor(s, sender);
  if (!p) return isRealtime(s) ? 'You cannot act now' : 'Not your turn';
  if (now < s.startsAt) return 'Get ready…';
  if (isRealtime(s) && now + RULES.cooldownGraceMs < p.readyAt) return 'Still recovering';
  return p;
}

// ------------------------------------------------- Targets (UI + checks) ---
// Each returns [{ x, y, hit }] where hit=true means the tile holds an enemy
// that this action would damage. The same functions validate actions, so the
// UI can never show a move the host would reject.

export function moveTargets(s, playerId) {
  const p = actor(s, playerId);
  if (!p) return [];
  const range = p.shieldDir ? RULES.shieldMoveRange : RULES.moveRange;
  const out = [];
  for (let dy = -range; dy <= range; dy++) {
    for (let dx = -range; dx <= range; dx++) {
      const x = p.pos[0] + dx;
      const y = p.pos[1] + dy;
      if ((!dx && !dy) || !inBounds(s, x, y)) continue;
      const other = pieceAt(s, x, y);
      out.push({ x, y, hit: Boolean(other), blocked: Boolean(other && shieldBlocks(other, p.pos)) });
    }
  }
  return out;
}

export function spearTargets(s, playerId) {
  const p = actor(s, playerId);
  if (!p) return [];
  const out = [];
  for (const [dx, dy] of DIRS) {
    for (let k = 1; k <= RULES.spearRange; k++) {
      const x = p.pos[0] + dx * k;
      const y = p.pos[1] + dy * k;
      if (!inBounds(s, x, y)) break;
      const other = pieceAt(s, x, y);
      if (other) {
        out.push({ x, y, hit: true, blocked: shieldBlocks(other, p.pos) });
        break; // like a queen: the first piece in the line stops the spear
      }
    }
  }
  return out;
}

export function horseTargets(s, playerId) {
  const p = actor(s, playerId);
  if (!p || p.shieldDir) return [];
  const out = [];
  for (const [dx, dy] of DIRS) {
    for (let k = 1; k <= RULES.horseRange; k++) {
      const x = p.pos[0] + dx * k;
      const y = p.pos[1] + dy * k;
      if (!inBounds(s, x, y)) break;
      const other = pieceAt(s, x, y); // pieces in between are jumped over
      out.push({ x, y, hit: Boolean(other), blocked: Boolean(other && shieldBlocks(other, p.pos)) });
    }
  }
  return out;
}

/** Why a skill can't be used right now, or null if it can. Pass `now` for real-time cooldowns. */
export function skillBlocker(s, playerId, skill, now = Infinity) {
  const p = actor(s, playerId);
  if (!p) return isRealtime(s) ? 'Cannot act' : 'Not your turn';
  if (now !== Infinity && now < s.startsAt) return 'Get ready';
  if (skill === 'shield') {
    // Free action. Lowering is always allowed; raising needs the shield to be intact.
    if (p.shieldDir) return null;
    const cd = shieldCooldown(s, playerId, now === Infinity ? 0 : now);
    if (!cd) return null;
    return cd.turns ? `Shield broken (${cd.turns} turn${cd.turns > 1 ? 's' : ''})` : 'Shield broken';
  }
  if (isRealtime(s) && now < p.readyAt) return 'Recovering';
  switch (skill) {
    case 'bow':
      return p.turnsTaken < 1 ? 'Not on your first action' : null;
    case 'spear':
      return spearTargets(s, playerId).length ? null : 'No enemy within reach';
    case 'horse': {
      const cd = horseCooldown(s, playerId, now === Infinity ? 0 : now);
      if (cd) return recharging(cd, 'Horse');
      return p.shieldDir ? 'Lower your shield first' : null;
    }
    case 'heal': {
      if (p.healPending) return 'Already healing';
      const cd = healCooldown(s, playerId, now === Infinity ? 0 : now);
      if (cd) return recharging(cd, 'Heal');
      return p.hp >= RULES.maxHp ? 'Already at full health' : null;
    }
    default:
      return null;
  }
}

/** Where an arrow fired by `playerId` in `dir` goes: { path, victim|null }. */
export function arrowPath(s, playerId, dir) {
  const p = playerById(s, playerId);
  const path = [];
  let [x, y] = p.pos;
  for (;;) {
    x += dir[0];
    y += dir[1];
    if (!inBounds(s, x, y)) return { path, victim: null };
    path.push([x, y]);
    const other = pieceAt(s, x, y);
    if (other) return { path, victim: other };
  }
}

/** Lobby: who still has to press Ready (the host doesn't need to). */
export function notReady(s) {
  return s.players.filter((p) => p.id !== s.hostId && !p.bot && !p.ready); // bots are always ready
}

/** Real-time: does the host need to run a 'tick' (a pending heal is due)? */
export function tickDue(s, now) {
  return s.phase === Phase.PLAYING && isRealtime(s) && s.players.some((p) => p.alive && p.healPending && p.healAt <= now);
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

const containsTile = (targets, to) =>
  Array.isArray(to) && targets.find((t) => t.x === to[0] && t.y === to[1]);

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
      connected: true, ready: false, ...freshFighter(),
    });
    s.players.sort((a, b) => a.seat - b.seat);
    log(s, `${cleanName} entered the arena`);
  },

  // ---- bots (host only, lobby). The host's browser plays them: see bot.js ----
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
    if ('mode' in patch) {
      if (!Object.values(Mode).includes(patch.mode)) return 'Invalid mode';
      next.mode = patch.mode;
    }
    if ('boardSize' in patch) {
      const n = Math.round(Number(patch.boardSize));
      if (!Number.isFinite(n)) return 'Invalid board size';
      next.boardSize = clamp(n, RULES.boardMin, RULES.boardMax);
    }
    if ('cooldown' in patch) {
      const c = Math.round(Number(patch.cooldown) * 2) / 2; // half-second steps
      if (!Number.isFinite(c)) return 'Invalid cooldown';
      next.cooldown = clamp(c, RULES.cooldownMin, RULES.cooldownMax);
    }
    const changed = JSON.stringify(next) !== JSON.stringify(s.settings);
    s.settings = next;
    if (changed) for (const p of s.players) p.ready = false; // everyone re-confirms the new rules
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
    const n = s.settings.boardSize;
    const starts = startSquares(n);
    const center = [(n - 1) / 2, (n - 1) / 2];
    const startsAt = now + RULES.countdownMs;
    for (const p of s.players) {
      const pos = [...starts[p.seat]];
      Object.assign(p, freshFighter(), { pos, readyAt: startsAt, facing: dirTowards(pos, center) });
    }
    Object.assign(s, {
      phase: Phase.PLAYING,
      startsAt,
      turnSeat: isRealtime(s) ? null : s.players[0].seat,
      turnNumber: 1, winnerId: null, lastAction: null,
    });
    log(s, isRealtime(s) ? `Real-time! One action every ${s.settings.cooldown}s. Fight!` : 'Let the games begin!');
  },

  restart(s, _a, sender) {
    if (sender !== s.hostId) return 'Only the host can restart';
    if (s.phase !== Phase.OVER) return 'Game is not over';
    s.players = s.players.filter((p) => p.connected);
    for (const p of s.players) Object.assign(p, freshFighter(), { ready: false });
    Object.assign(s, { phase: Phase.LOBBY, turnSeat: null, turnNumber: 0, winnerId: null, lastAction: null, startsAt: 0 });
    log(s, 'Back to the lobby');
  },

  // Host-only housekeeping for real-time mode (applies heals whose time has come).
  tick(s, _a, sender, now) {
    if (sender !== s.hostId) return 'Only the host can tick';
    if (!tickDue(s, now)) return 'Nothing to do';
    for (const p of s.players) {
      if (p.alive && p.healPending && p.healAt <= now) finishHeal(s, p);
    }
  },

  // ---- free action: does NOT end the turn / start a cooldown ----
  shield(s, { dir }, sender, now) {
    const p = actor(s, sender);
    if (!p) return 'Not your turn';
    if (dir !== null && !isDir(dir)) return 'Invalid direction';
    if (now < s.startsAt) return 'Get ready…';
    if (dir && !p.shieldDir && !shieldReady(s, p, now)) return 'Your shield is broken';
    p.shieldDir = dir ? [dir[0], dir[1]] : null;
  },

  // ---- turn-ending actions ----
  move(s, { to }, sender, now) {
    const p = turnActor(s, sender, now);
    if (typeof p === 'string') return p;
    if (!containsTile(moveTargets(s, sender), to)) return 'Illegal move';
    const from = p.pos;
    const victim = pieceAt(s, to[0], to[1]);
    if (victim && shieldBlocks(victim, from)) {
      setLast(s, 'move', p, [from, victim.pos], victim.pos, true);
      breakShield(s, victim, p, 'tackle', now); // attacker bounces off and stays put
    } else {
      p.pos = [to[0], to[1]];
      p.facing = dirTowards(from, p.pos);
      setLast(s, 'move', p, [from, p.pos], victim ? p.pos : null);
      if (victim) damage(s, victim, p, 'tackled');
    }
    endTurn(s, p, now);
  },

  horse(s, { to }, sender, now) {
    const p = turnActor(s, sender, now);
    if (typeof p === 'string') return p;
    const err = skillBlocker(s, sender, 'horse', now);
    if (err) return err;
    if (!containsTile(horseTargets(s, sender), to)) return 'Illegal charge';
    const from = p.pos;
    const victim = pieceAt(s, to[0], to[1]);
    if (victim && shieldBlocks(victim, from)) {
      setLast(s, 'horse', p, line(from, victim.pos), victim.pos, true);
      breakShield(s, victim, p, 'charge', now); // horse is turned away; rider stays put
    } else {
      p.pos = [to[0], to[1]];
      p.facing = dirTowards(from, p.pos);
      setLast(s, 'horse', p, line(from, p.pos), victim ? p.pos : null);
      if (victim) damage(s, victim, p, 'trampled');
      else log(s, `${p.name} charged on horseback`);
    }
    endTurn(s, p, now);
    startSkillCooldown(s, p, 'horse', now); // usable every other turn
  },

  spear(s, { to }, sender, now) {
    const p = turnActor(s, sender, now);
    if (typeof p === 'string') return p;
    const err = skillBlocker(s, sender, 'spear');
    if (err) return err;
    if (!containsTile(spearTargets(s, sender), to)) return 'Out of reach';
    const victim = pieceAt(s, to[0], to[1]);
    const blocked = shieldBlocks(victim, p.pos);
    setLast(s, 'spear', p, line(p.pos, to).slice(1), [to[0], to[1]], blocked);
    if (blocked) breakShield(s, victim, p, 'spear', now);
    else damage(s, victim, p, 'speared');
    endTurn(s, p, now);
  },

  bow(s, { dir }, sender, now) {
    const p = turnActor(s, sender, now);
    if (typeof p === 'string') return p;
    const err = skillBlocker(s, sender, 'bow');
    if (err) return err;
    if (!isDir(dir)) return 'Invalid direction';
    const { path, victim } = arrowPath(s, sender, dir);
    if (!victim) {
      setLast(s, 'bow', p, path, null);
      log(s, `${p.name}'s arrow missed`);
    } else if (shieldBlocks(victim, p.pos)) {
      setLast(s, 'bow', p, path, victim.pos, true);
      breakShield(s, victim, p, 'arrow', now);
    } else {
      setLast(s, 'bow', p, path, victim.pos);
      damage(s, victim, p, 'shot');
    }
    endTurn(s, p, now);
  },

  heal(s, _a, sender, now) {
    const p = turnActor(s, sender, now);
    if (typeof p === 'string') return p;
    const err = skillBlocker(s, sender, 'heal', now);
    if (err) return err;
    // The +1♥ lands when their next turn starts (real-time: when they're ready
    // again). Getting hit before then cancels it.
    p.healPending = true;
    p.healAt = now + s.settings.cooldown * 1000;
    setLast(s, 'heal', p, [p.pos], null);
    log(s, `${p.name} is tending their wounds`);
    p.healsUsed = (p.healsUsed ?? 0) + 1;
    endTurn(s, p, now);
    startSkillCooldown(s, p, 'heal', now); // after endTurn: the turn just spent doesn't count
  },

};

// ------------------------------------------------------------- Mechanics ---

function freshFighter() {
  return {
    pos: null, alive: true, hp: RULES.maxHp, facing: [1, 1], shieldDir: null, shieldTurns: 0, shieldReadyAt: 0,
    healPending: false, healAt: 0, healsUsed: 0, skillTurns: { heal: 0, horse: 0 }, skillReadyAt: { heal: 0, horse: 0 },
    readyAt: 0, turnsTaken: 0,
  };
}

function damage(s, victim, attacker, verb) {
  victim.hp -= 1;
  victim.healPending = false; // getting hit interrupts the pending heal
  victim.healAt = 0;
  victim.shieldDir = null;
  if (victim.hp <= 0) {
    log(s, `${attacker.name} ${verb} ${victim.name} — eliminated!`);
    eliminate(s, victim);
  } else {
    victim.pos = farthestTile(s, victim);
    log(s, `${attacker.name} ${verb} ${victim.name} (${victim.hp}♥ left)`);
  }
}

function breakShield(s, victim, attacker, what, now) {
  victim.shieldDir = null;
  if (isRealtime(s)) victim.shieldReadyAt = now + s.settings.cooldown * 1000 * RULES.shieldBreakTurns;
  else victim.shieldTurns = RULES.shieldBreakTurns;
  log(s, `${victim.name}'s shield blocked ${attacker.name}'s ${what} — and broke!`);
}

/** Turn mode: called once for every turn a player spends (played or skipped). */
function spendTurn(p) {
  p.turnsTaken++;
  if (p.shieldTurns > 0) p.shieldTurns--;
  for (const k of Object.keys(p.skillTurns)) if (p.skillTurns[k] > 0) p.skillTurns[k]--;
}

function finishHeal(s, p) {
  p.healPending = false;
  p.healAt = 0;
  p.hp = Math.min(RULES.maxHp, p.hp + 1);
  log(s, `${p.name} recovered 1♥ (${p.hp}♥)`);
}

/** Empty tile that maximizes the distance to the nearest other gladiator. */
export function farthestTile(s, who) {
  const n = s.settings.boardSize;
  const others = s.players.filter((p) => p.alive && p.pos && p.id !== who.id).map((p) => p.pos);
  let best = null;
  let bestMin = -1;
  let bestSum = -1;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (others.some((o) => o[0] === x && o[1] === y)) continue;
      const d = others.map((o) => chebyshev(o, [x, y]));
      const min = d.length ? Math.min(...d) : 0;
      const sum = d.reduce((a, b) => a + b, 0); // tie-break: far from everyone, not just the nearest
      if (min > bestMin || (min === bestMin && sum > bestSum)) {
        best = [x, y];
        bestMin = min;
        bestSum = sum;
      }
    }
  }
  return best;
}

function eliminate(s, victim) {
  const wasTheirTurn = !isRealtime(s) && victim.seat === s.turnSeat;
  Object.assign(victim, { alive: false, pos: null, shieldDir: null, healPending: false, hp: 0 });
  const alive = s.players.filter((p) => p.alive);
  if (alive.length <= 1) {
    s.phase = Phase.OVER;
    s.turnSeat = null;
    s.winnerId = alive[0]?.id ?? null;
    log(s, alive[0] ? `${alive[0].name} is the champion!` : 'Nobody survived');
  } else if (wasTheirTurn) {
    advanceTurn(s);
  }
}

function endTurn(s, p, now) {
  if (isRealtime(s)) p.turnsTaken++;
  else spendTurn(p);
  if (s.phase !== Phase.PLAYING) return;
  if (isRealtime(s)) p.readyAt = now + s.settings.cooldown * 1000;
  else advanceTurn(s);
}

function advanceTurn(s) {
  const seats = s.players.filter((p) => p.alive).map((p) => p.seat).sort((a, b) => a - b);
  s.turnSeat = seats.find((seat) => seat > s.turnSeat) ?? seats[0];
  s.turnNumber++;
  const next = currentPlayer(s);
  if (next?.healPending) finishHeal(s, next); // the heal lands as their turn begins
}

function line(from, to) {
  const [dx, dy] = dirTowards(from, to);
  const tiles = [[...from]];
  let [x, y] = from;
  while (x !== to[0] || y !== to[1]) {
    x += dx;
    y += dy;
    tiles.push([x, y]);
  }
  return tiles;
}

function setLast(s, kind, p, path, hit, blocked = false) {
  // Called before damage() moves the victim, so they're still on the hit tile.
  const victim = hit ? s.players.find((q) => q.alive && q.id !== p.id && q.pos && q.pos[0] === hit[0] && q.pos[1] === hit[1]) : null;
  const seq = (s.lastAction?.seq ?? 0) + 1; // lets the UI tell a new action from a repeat
  s.lastAction = { seq, kind, by: p.id, path, hit, blocked, victimId: victim?.id ?? null };
}

function log(s, text) {
  s.log.push(text);
  if (s.log.length > 40) s.log.shift();
}
