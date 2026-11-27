// Boardiators — pure game rules. No DOM, no networking, no randomness, no clock.
//
// Everything that changes the game goes through `reduce(state, action, senderId)`.
// It validates the action and returns either { state } (a NEW state object)
// or { error }. Because it is pure and deterministic:
//   - the host can run it as the single source of truth (authoritative host),
//   - it is trivial to unit-test,
//   - the same function can later drive a real-time "tick" loop or replays.

// All tunable numbers live here.
export const RULES = Object.freeze({
  boardSize: 20,
  maxPlayers: 4,
  minPlayers: 2,
  maxHp: 3,
  moveRange: 2, // normal move: any tile up to 2 away (can step over others)
  shieldMoveRange: 1, // move range while the shield is up
  spearRange: 3,
  horseRange: 6, // max straight-line distance for a horse charge
});

// The 8 directions, clockwise from "up". y grows downwards (row 0 is the top).
export const DIRS = Object.freeze([
  [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1],
]);

const N = RULES.boardSize - 1;
const START_SQUARES = [[0, 0], [N, N], [N, 0], [0, N]];
const COLORS = ['#e4572e', '#2fa4d6', '#f2c14e', '#7bc043'];
const COLOR_NAMES = ['Red', 'Blue', 'Yellow', 'Green'];

// Game phases form their own state machine:
//   lobby --start--> playing --(one gladiator left)--> over --restart--> lobby
export const Phase = Object.freeze({ LOBBY: 'lobby', PLAYING: 'playing', OVER: 'over' });

export function createGame(hostId) {
  return {
    phase: Phase.LOBBY,
    hostId,
    players: [],
    // player: { id, name, seat, color, colorName, connected,
    //           pos:[x,y]|null, alive, hp, shieldDir:[dx,dy]|null, healing, turnsTaken }
    turnSeat: null,
    turnNumber: 0,
    winnerId: null,
    lastAction: null, // { kind, by, path:[[x,y]...], hit:[x,y]|null, blocked } — for UI feedback
    log: [],
    version: 0, // increments on every accepted action; clients can drop stale states
  };
}

// --------------------------------------------------------------- Helpers ---

export const playerById = (s, id) => s.players.find((p) => p.id === id);
export const currentPlayer = (s) => s.players.find((p) => p.seat === s.turnSeat) ?? null;
export const pieceAt = (s, x, y) =>
  s.players.find((p) => p.alive && p.pos && p.pos[0] === x && p.pos[1] === y) ?? null;

const inBounds = (x, y) => x >= 0 && y >= 0 && x < RULES.boardSize && y < RULES.boardSize;
const chebyshev = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const sameDir = (a, b) => Boolean(a && b) && a[0] === b[0] && a[1] === b[1];
const isDir = (d) => Array.isArray(d) && DIRS.some((x) => sameDir(x, d));
/** Direction (one of the 8, roughly) pointing from `from` towards `to`. */
const dirTowards = (from, to) => [Math.sign(to[0] - from[0]), Math.sign(to[1] - from[1])];

/** Does `defender`'s shield stop an attack coming from `sourcePos`? */
export function shieldBlocks(defender, sourcePos) {
  return sameDir(defender.shieldDir, dirTowards(defender.pos, sourcePos));
}

/** The player whose turn it is, if it's `playerId` and they can act. */
function actor(s, playerId) {
  if (s.phase !== Phase.PLAYING) return null;
  const p = playerById(s, playerId);
  return p && p.alive && p.seat === s.turnSeat ? p : null;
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
      if ((!dx && !dy) || !inBounds(x, y)) continue;
      const other = pieceAt(s, x, y);
      if (other && shieldBlocks(other, p.pos)) continue;
      out.push({ x, y, hit: Boolean(other) });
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
      if (!inBounds(x, y)) break;
      const other = pieceAt(s, x, y);
      if (other) {
        if (!shieldBlocks(other, p.pos)) out.push({ x, y, hit: true });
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
      if (!inBounds(x, y)) break;
      const other = pieceAt(s, x, y); // pieces in between are jumped over
      if (other && shieldBlocks(other, p.pos)) continue;
      out.push({ x, y, hit: Boolean(other) });
    }
  }
  return out;
}

/** Why a skill can't be used right now, or null if it can. */
export function skillBlocker(s, playerId, skill) {
  const p = actor(s, playerId);
  if (!p) return 'Not your turn';
  if (p.healing) return 'Healing';
  switch (skill) {
    case 'bow':
      return p.turnsTaken < 1 ? 'Not on your first turn' : null;
    case 'spear':
      return spearTargets(s, playerId).length ? null : 'No enemy within reach';
    case 'horse':
      return p.shieldDir ? 'Lower your shield first' : null;
    case 'heal':
      return p.hp >= RULES.maxHp ? 'Already at full health' : null;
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
    if (!inBounds(x, y)) return { path, victim: null };
    path.push([x, y]);
    const other = pieceAt(s, x, y);
    if (other) return { path, victim: other };
  }
}

// --------------------------------------------------------------- Reducer ---

export function reduce(state, action, senderId) {
  const handler = handlers[action?.type];
  if (!handler) return { error: `Unknown action "${action?.type}"` };
  const draft = structuredClone(state);
  const error = handler(draft, action, senderId);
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
    const cleanName = String(name ?? '').trim().slice(0, 16) || `Gladiator ${seat + 1}`;
    s.players.push({
      id: sender, name: cleanName, seat, color: COLORS[seat], colorName: COLOR_NAMES[seat],
      connected: true, ...freshFighter(),
    });
    s.players.sort((a, b) => a.seat - b.seat);
    log(s, `${cleanName} entered the arena`);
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

  start(s, _a, sender) {
    if (sender !== s.hostId) return 'Only the host can start';
    if (s.phase !== Phase.LOBBY) return 'Already started';
    if (s.players.length < RULES.minPlayers) return `Need at least ${RULES.minPlayers} players`;
    for (const p of s.players) Object.assign(p, freshFighter(), { pos: [...START_SQUARES[p.seat]] });
    Object.assign(s, { phase: Phase.PLAYING, turnSeat: s.players[0].seat, turnNumber: 1, winnerId: null, lastAction: null });
    log(s, 'Let the games begin!');
  },

  restart(s, _a, sender) {
    if (sender !== s.hostId) return 'Only the host can restart';
    if (s.phase !== Phase.OVER) return 'Game is not over';
    s.players = s.players.filter((p) => p.connected);
    for (const p of s.players) Object.assign(p, freshFighter());
    Object.assign(s, { phase: Phase.LOBBY, turnSeat: null, turnNumber: 0, winnerId: null, lastAction: null });
    log(s, 'Back to the lobby');
  },

  // ---- free action: does NOT end the turn ----
  shield(s, { dir }, sender) {
    const p = actor(s, sender);
    if (!p) return 'Not your turn';
    if (dir !== null && !isDir(dir)) return 'Invalid direction';
    p.shieldDir = dir ? [dir[0], dir[1]] : null;
  },

  // ---- turn-ending actions ----
  move(s, { to }, sender) {
    const p = actor(s, sender);
    if (!p) return 'Not your turn';
    const target = containsTile(moveTargets(s, sender), to);
    if (!target) return 'Illegal move';
    const from = p.pos;
    const victim = pieceAt(s, to[0], to[1]);
    p.pos = [to[0], to[1]];
    setLast(s, 'move', p, [from, p.pos], victim ? p.pos : null);
    if (victim) damage(s, victim, p, 'tackled');
    endTurn(s, p);
  },

  horse(s, { to }, sender) {
    const p = actor(s, sender);
    if (!p) return 'Not your turn';
    const err = skillBlocker(s, sender, 'horse');
    if (err) return err;
    if (!containsTile(horseTargets(s, sender), to)) return 'Illegal charge';
    const from = p.pos;
    const victim = pieceAt(s, to[0], to[1]);
    p.pos = [to[0], to[1]];
    setLast(s, 'horse', p, line(from, p.pos), victim ? p.pos : null);
    if (victim) damage(s, victim, p, 'trampled');
    else log(s, `${p.name} charged on horseback`);
    endTurn(s, p);
  },

  spear(s, { to }, sender) {
    const p = actor(s, sender);
    if (!p) return 'Not your turn';
    const err = skillBlocker(s, sender, 'spear');
    if (err) return err;
    if (!containsTile(spearTargets(s, sender), to)) return 'Out of reach';
    const victim = pieceAt(s, to[0], to[1]);
    setLast(s, 'spear', p, line(p.pos, to).slice(1), [to[0], to[1]]);
    damage(s, victim, p, 'speared');
    endTurn(s, p);
  },

  bow(s, { dir }, sender) {
    const p = actor(s, sender);
    if (!p) return 'Not your turn';
    const err = skillBlocker(s, sender, 'bow');
    if (err) return err;
    if (!isDir(dir)) return 'Invalid direction';
    const { path, victim } = arrowPath(s, sender, dir);
    if (!victim) {
      setLast(s, 'bow', p, path, null);
      log(s, `${p.name}'s arrow missed`);
    } else if (shieldBlocks(victim, p.pos)) {
      setLast(s, 'bow', p, path, victim.pos, true);
      log(s, `${victim.name}'s shield blocked ${p.name}'s arrow`);
    } else {
      setLast(s, 'bow', p, path, victim.pos);
      damage(s, victim, p, 'shot');
    }
    endTurn(s, p);
  },

  heal(s, _a, sender) {
    const p = actor(s, sender);
    if (!p) return 'Not your turn';
    const err = skillBlocker(s, sender, 'heal');
    if (err) return err;
    p.healing = true; // finishes when their next turn comes around (that turn is skipped)
    setLast(s, 'heal', p, [p.pos], null);
    log(s, `${p.name} is tending their wounds`);
    endTurn(s, p);
  },
};

// ------------------------------------------------------------- Mechanics ---

function freshFighter() {
  return { pos: null, alive: true, hp: RULES.maxHp, shieldDir: null, healing: false, turnsTaken: 0 };
}

function damage(s, victim, attacker, verb) {
  victim.hp -= 1;
  victim.healing = false; // getting hit interrupts healing
  victim.shieldDir = null;
  if (victim.hp <= 0) {
    log(s, `${attacker.name} ${verb} ${victim.name} — eliminated!`);
    eliminate(s, victim);
  } else {
    victim.pos = farthestTile(s, victim);
    log(s, `${attacker.name} ${verb} ${victim.name} (${victim.hp}♥ left)`);
  }
}

/** Empty tile that maximizes the distance to the nearest other gladiator. */
export function farthestTile(s, who) {
  const others = s.players.filter((p) => p.alive && p.pos && p !== who && p.id !== who.id).map((p) => p.pos);
  let best = null;
  let bestMin = -1;
  let bestSum = -1;
  for (let y = 0; y < RULES.boardSize; y++) {
    for (let x = 0; x < RULES.boardSize; x++) {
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
  const wasTheirTurn = victim.seat === s.turnSeat;
  Object.assign(victim, { alive: false, pos: null, healing: false, shieldDir: null, hp: 0 });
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

function endTurn(s, p) {
  p.turnsTaken++;
  if (s.phase === Phase.PLAYING) advanceTurn(s);
}

function advanceTurn(s) {
  // Loop because a healing player's turn is consumed automatically.
  for (let guard = 0; guard < RULES.maxPlayers + 1; guard++) {
    const seats = s.players.filter((p) => p.alive).map((p) => p.seat).sort((a, b) => a - b);
    s.turnSeat = seats.find((seat) => seat > s.turnSeat) ?? seats[0];
    s.turnNumber++;
    const next = currentPlayer(s);
    if (!next.healing) return;
    next.healing = false;
    next.hp = Math.min(RULES.maxHp, next.hp + 1);
    next.turnsTaken++;
    log(s, `${next.name} recovered 1♥ (${next.hp}♥)`);
  }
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
  s.lastAction = { kind, by: p.id, path, hit, blocked };
}

function log(s, text) {
  s.log.push(text);
  if (s.log.length > 40) s.log.shift();
}
