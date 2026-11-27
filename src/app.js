// UI + app-level state machine. This file only wires things together:
//   - StateMachine decides which screen is active and which events are valid,
//   - session.js talks to the network,
//   - game.js owns the rules (and tells the UI which tiles are valid targets),
//   - render*() functions are pure "state in, DOM out".

import { StateMachine } from './fsm.js';
import { hostSession, joinSession } from './session.js';
import { makeRoomCode } from './net.js';
import {
  RULES, DIRS, Phase, currentPlayer, playerById, pieceAt,
  moveTargets, spearTargets, horseTargets, skillBlocker, arrowPath,
} from './game.js';

const $ = (sel) => document.querySelector(sel);

const params = new URLSearchParams(location.search);
$('#name').value = safeStorage('get', 'bd-name') ?? '';
$('#join-code').value = (params.get('room') ?? '').toUpperCase();
$('#local-mode').checked = params.has('local');

// ------------------------------------------------------------- Context ---

const ctx = {
  session: null,
  attempt: 0, // increments per connection attempt so a cancelled one can't sneak back in
  skill: 'move', // currently selected action (local UI state, never sent until used)
  skillTurn: -1, // turnNumber the selection belongs to; a new turn resets it
};

// ------------------------------------------------------- State machine ---
//
//   menu ──CREATE/JOIN──▶ connecting ──CONNECTED──▶ lobby ──GAME_STARTED──▶ game
//    ▲                      │ FAILED → error          ▲                      │
//    │                      │ CANCEL → menu           └────BACK_TO_LOBBY─────┘
//    └──────────── LEAVE / DISCONNECTED (from lobby or game) → menu / error

const app = new StateMachine({
  initial: 'menu',
  context: ctx,
  onTransition: (from, to, ev) => console.debug(`[app] ${from} --${ev}--> ${to}`),
  states: {
    menu: {
      enter: () => showScreen('menu'),
      on: { CREATE: 'connecting', JOIN: 'connecting' },
    },
    connecting: {
      enter: (c, { kind, code, name, mode }) => {
        showScreen('connecting');
        $('#connecting-text').textContent = kind === 'host' ? 'Creating room…' : `Joining room ${code}…`;
        const attempt = ++c.attempt;
        const start = kind === 'host' ? hostSession : joinSession;
        start({ code, name, mode }).then(
          (session) => {
            if (attempt !== c.attempt) return session.leave(); // user cancelled meanwhile
            c.session = session;
            wireSession(session);
            app.send('CONNECTED');
          },
          (err) => attempt === c.attempt && app.send('FAILED', err.message),
        );
      },
      on: { CONNECTED: 'lobby', FAILED: 'error', CANCEL: 'menu' },
    },
    lobby: {
      enter: (c) => {
        showScreen('lobby');
        // A client may receive the "playing" snapshot as its very first state.
        if (c.session.state.phase !== Phase.LOBBY) queueMicrotask(() => app.send('GAME_STARTED'));
        render();
      },
      on: { GAME_STARTED: 'game', LEAVE: 'menu', DISCONNECTED: 'error' },
    },
    game: {
      enter: () => {
        showScreen('game');
        render();
      },
      on: { BACK_TO_LOBBY: 'lobby', LEAVE: 'menu', DISCONNECTED: 'error' },
    },
    error: {
      enter: (c, message) => {
        endSession(c);
        $('#error-text').textContent = message ?? 'Unknown error';
        showScreen('error');
      },
      on: { BACK: 'menu' },
    },
  },
});

function wireSession(session) {
  session.onState = (state) => {
    if (app.state === 'lobby' && state.phase !== Phase.LOBBY) app.send('GAME_STARTED');
    else if (app.state === 'game' && state.phase === Phase.LOBBY) app.send('BACK_TO_LOBBY');
    else render();
  };
  session.onError = (msg) => toast(msg);
  session.onClosed = (reason) => app.send('DISCONNECTED', reason);
}

function endSession(c) {
  c.session?.leave();
  c.session = null;
}

function leave() {
  endSession(ctx);
  history.replaceState(null, '', location.pathname + (params.has('local') ? '?local' : ''));
  app.send('LEAVE');
}

// -------------------------------------------------------------- Inputs ---

function readName() {
  const name = $('#name').value.trim().slice(0, 16);
  safeStorage('set', 'bd-name', name);
  return name;
}
const mode = () => ($('#local-mode').checked ? 'local' : 'p2p');

$('#create').onclick = () => app.send('CREATE', { kind: 'host', code: makeRoomCode(), name: readName(), mode: mode() });

$('#join').onclick = () => {
  const code = $('#join-code').value.trim().toUpperCase();
  if (code.length !== 5) return toast('Enter the 5-letter room code');
  app.send('JOIN', { kind: 'client', code, name: readName(), mode: mode() });
};
$('#join-code').addEventListener('keydown', (e) => e.key === 'Enter' && $('#join').click());

$('#cancel-connect').onclick = () => {
  ctx.attempt++;
  app.send('CANCEL');
};
$('#start').onclick = () => ctx.session.dispatch({ type: 'start' });
$('#restart').onclick = () => ctx.session.dispatch({ type: 'restart' });
$('#leave-lobby').onclick = leave;
$('#leave-game').onclick = leave;
$('#over-leave').onclick = leave;
$('#error-back').onclick = () => app.send('BACK');

$('#copy-link').onclick = async () => {
  const url = new URL(location.href);
  url.search = '';
  url.searchParams.set('room', ctx.session.roomCode);
  if ($('#local-mode').checked) url.searchParams.set('local', '');
  try {
    await navigator.clipboard.writeText(url.toString());
    toast('Invite link copied');
  } catch {
    toast(url.toString());
  }
};

// Skill bar
$('#skills').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-skill]');
  if (!btn || btn.disabled) return;
  const skill = btn.dataset.skill;
  ctx.skill = ctx.skill === skill && skill !== 'move' ? 'move' : skill; // click again to cancel
  render();
});

$('#confirm-heal').onclick = () => {
  ctx.session.dispatch({ type: 'heal' });
  ctx.skill = 'move';
};

// Direction pad (shield + bow)
$('#dir-pad').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  const dir = btn.dataset.dir ? JSON.parse(btn.dataset.dir) : null;
  if (ctx.skill === 'shield') {
    ctx.session.dispatch({ type: 'shield', dir });
    ctx.skill = 'move'; // shield is free: go straight back to choosing an action
  } else if (ctx.skill === 'bow' && dir) {
    ctx.session.dispatch({ type: 'bow', dir });
    ctx.skill = 'move';
  }
});

// Board clicks: meaning depends on the selected skill
$('#board').addEventListener('click', (e) => {
  const sq = e.target.closest('.sq.target');
  if (!sq || !ctx.session) return;
  const to = [Number(sq.dataset.x), Number(sq.dataset.y)];
  if (ctx.skill === 'bow') {
    const me = playerById(ctx.session.state, ctx.session.myId);
    ctx.session.dispatch({ type: 'bow', dir: [Math.sign(to[0] - me.pos[0]), Math.sign(to[1] - me.pos[1])] });
  } else {
    ctx.session.dispatch({ type: ctx.skill, to });
  }
  ctx.skill = 'move';
});

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && app.state === 'game' && ctx.skill !== 'move') {
    ctx.skill = 'move';
    render();
  }
});

// ----------------------------------------------------------- Rendering ---

const DIR_ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
// Layout of the 3x3 pad, as indexes into DIRS (null = center button).
const PAD_LAYOUT = [7, 0, 1, 6, null, 2, 5, 4, 3];
const dirAngle = ([dx, dy]) => (Math.atan2(dx, -dy) * 180) / Math.PI;

// Original gladiator-helmet token. Colored via CSS `color` (currentColor).
const HELMET_SVG = `
<svg viewBox="0 0 32 32" aria-hidden="true">
  <path d="M10 10 C11 3 21 3 22 10 L19.5 10.5 C19 6.5 13 6.5 12.5 10.5 Z" fill="currentColor" stroke="#1a1410" stroke-width="1.2" stroke-linejoin="round"/>
  <path d="M6.5 28 L6.5 18 C6.5 10.5 25.5 10.5 25.5 18 L25.5 28 L19 28 L19 24 L13 24 L13 28 Z" fill="currentColor" stroke="#1a1410" stroke-width="1.4" stroke-linejoin="round"/>
  <path d="M10 15.5 H22 V21 H10 Z" fill="#1a1410"/>
  <path d="M13 15.5 V21 M16 15.5 V21 M19 15.5 V21" stroke="currentColor" stroke-width="1.2"/>
  <path d="M8.5 13.5 C11 12 21 12 23.5 13.5" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="1.2" stroke-linecap="round"/>
</svg>`;

function showScreen(name) {
  document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('active', el.dataset.screen === name));
}

function render() {
  const s = ctx.session?.state;
  if (!s) return;
  if (app.state === 'lobby') renderLobby(s);
  if (app.state === 'game') renderGame(s);
}

function hearts(hp) {
  return '♥'.repeat(Math.max(0, hp)) + '♡'.repeat(Math.max(0, RULES.maxHp - hp));
}

function playerItem(p, { me, turn, inGame } = {}) {
  const li = document.createElement('li');
  li.classList.toggle('turn', Boolean(turn));
  li.classList.toggle('dead', inGame && !p.alive);
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = p.color;
  const name = document.createElement('span');
  name.className = 'pname';
  name.textContent = p.name;
  li.append(dot, name);
  if (inGame) {
    const hp = document.createElement('span');
    hp.className = 'hp';
    hp.style.color = p.color;
    hp.textContent = hearts(p.hp);
    hp.setAttribute('aria-label', `${p.hp} of ${RULES.maxHp} health`);
    li.append(hp);
  }
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = [
    p.id === 'host' ? 'host' : '',
    p.id === me ? 'you' : '',
    inGame && p.shieldDir ? `🛡️${DIR_ARROWS[DIRS.findIndex((d) => d[0] === p.shieldDir[0] && d[1] === p.shieldDir[1])]}` : '',
    inGame && p.healing ? 'healing' : '',
    p.connected === false ? 'left' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  li.append(tag);
  return li;
}

function renderLobby(s) {
  const { session } = ctx;
  $('#lobby-code').textContent = session.roomCode;
  const list = $('#lobby-players');
  list.replaceChildren(...s.players.map((p) => playerItem(p, { me: session.myId })));
  for (let i = s.players.length; i < RULES.maxPlayers; i++) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Waiting for gladiator…';
    list.append(li);
  }
  const enough = s.players.length >= RULES.minPlayers;
  $('#start').hidden = !session.isHost;
  $('#start').disabled = !enough;
  $('#lobby-hint').textContent = session.isHost
    ? enough
      ? 'Ready when you are.'
      : `Share the code. Need at least ${RULES.minPlayers} players.`
    : 'Waiting for the host to start…';
}

/** Tiles to highlight for the selected skill: Map "x,y" -> { hit } */
function targetsFor(s, me, skill) {
  let list = [];
  if (skill === 'move') list = moveTargets(s, me);
  if (skill === 'spear') list = spearTargets(s, me);
  if (skill === 'horse') list = horseTargets(s, me);
  if (skill === 'bow') {
    for (const dir of DIRS) {
      const { path, victim } = arrowPath(s, me, dir);
      for (const [x, y] of path) list.push({ x, y, hit: victim?.pos[0] === x && victim?.pos[1] === y });
    }
  }
  return new Map(list.map((t) => [`${t.x},${t.y}`, t]));
}

function renderGame(s) {
  const { session } = ctx;
  const me = session.myId;
  const mine = playerById(s, me);
  const turnP = currentPlayer(s);
  const myTurn = s.phase === Phase.PLAYING && turnP?.id === me;

  // A new turn (or not my turn) resets the selected skill.
  if (!myTurn || ctx.skillTurn !== s.turnNumber) {
    ctx.skill = 'move';
    ctx.skillTurn = s.turnNumber;
  }
  if (myTurn && ctx.skill !== 'move' && ctx.skill !== 'shield' && skillBlocker(s, me, ctx.skill)) ctx.skill = 'move';

  $('#game-code').textContent = session.roomCode;

  // ---- Board ----
  const targets = myTurn ? targetsFor(s, me, ctx.skill) : new Map();
  const last = s.lastAction;
  const trail = new Set((last?.path ?? []).map(([x, y]) => `${x},${y}`));
  const impact = last?.hit ? `${last.hit[0]},${last.hit[1]}` : null;
  const board = $('#board');
  board.style.setProperty('--n', RULES.boardSize);
  board.dataset.skill = myTurn ? ctx.skill : '';

  const squares = [];
  for (let y = 0; y < RULES.boardSize; y++) {
    for (let x = 0; x < RULES.boardSize; x++) {
      const key = `${x},${y}`;
      const sq = document.createElement('button');
      sq.className = 'sq' + ((x + y) % 2 ? ' dark' : '');
      sq.dataset.x = x;
      sq.dataset.y = y;
      if (trail.has(key)) sq.classList.add('trail', `trail-${last.kind}`);
      if (impact === key) sq.classList.add(last.blocked ? 'blocked' : 'impact');

      const occupant = pieceAt(s, x, y);
      if (occupant) sq.append(tokenEl(occupant, occupant.id === me, turnP?.id === occupant.id));

      const t = targets.get(key);
      if (t) {
        sq.classList.add('target');
        if (t.hit) sq.classList.add('hit');
      } else {
        sq.disabled = true;
      }
      sq.setAttribute('aria-label', `${String.fromCharCode(65 + (x % 26))}${y + 1}${occupant ? `, ${occupant.name}` : ''}`);
      squares.push(sq);
    }
  }
  board.replaceChildren(...squares);

  // ---- Turn banner ----
  const banner = $('#turn-banner');
  banner.classList.toggle('mine', myTurn);
  banner.textContent =
    s.phase === Phase.OVER ? 'Game over' : myTurn ? 'Your turn' : `${turnP?.name ?? '…'}'s turn`;

  // ---- Skill bar ----
  for (const btn of document.querySelectorAll('#skills button')) {
    const skill = btn.dataset.skill;
    const blocker = myTurn ? skillBlocker(s, me, skill) : 'Not your turn';
    btn.disabled = Boolean(blocker);
    btn.classList.toggle('selected', myTurn && ctx.skill === skill);
    btn.classList.toggle('active-shield', skill === 'shield' && Boolean(mine?.shieldDir));
    btn.dataset.blocker = blocker ?? '';
  }
  renderActionPanel(s, me, myTurn, mine);

  // ---- Players + log ----
  $('#game-players').replaceChildren(
    ...s.players.map((p) =>
      playerItem(p, { me, inGame: true, turn: p.seat === s.turnSeat && s.phase === Phase.PLAYING }),
    ),
  );
  const log = $('#log');
  log.replaceChildren(
    ...s.log.map((line) => {
      const li = document.createElement('li');
      li.textContent = line;
      return li;
    }),
  );
  log.scrollTop = log.scrollHeight;

  // ---- Game over ----
  const over = s.phase === Phase.OVER;
  $('#over').hidden = !over;
  if (over) {
    const winner = playerById(s, s.winnerId);
    $('#over-title').textContent = !winner ? 'Nobody survived' : winner.id === me ? 'You are the champion! 🏆' : `${winner.name} is the champion`;
    $('#restart').hidden = !session.isHost;
    $('#over-hint').textContent = session.isHost ? '' : 'Waiting for the host…';
  }
}

function renderActionPanel(s, me, myTurn, mine) {
  const hint = $('#action-hint');
  const pad = $('#dir-pad');
  const heal = $('#confirm-heal');
  pad.hidden = true;
  heal.hidden = true;

  if (!myTurn) {
    hint.textContent = mine?.alive === false ? 'You were eliminated. Watch the fight!' : 'Wait for your turn.';
    return;
  }
  switch (ctx.skill) {
    case 'move':
      hint.textContent = mine.shieldDir
        ? 'Shield up: you can move 1 tile. Or pick a skill.'
        : 'Click a tile to move (up to 2), or pick a skill.';
      break;
    case 'shield':
      hint.textContent = mine.shieldDir
        ? 'Re-aim your shield, or lower it (center). Free action.'
        : 'Pick the direction your shield faces. Free action.';
      renderPad(pad, mine.shieldDir, { center: mine.shieldDir ? 'Lower' : null });
      break;
    case 'bow':
      hint.textContent = 'Pick a direction (or click a highlighted tile). The arrow flies until it hits someone.';
      renderPad(pad, null, {});
      break;
    case 'spear':
      hint.textContent = 'Click a highlighted enemy within 3 tiles.';
      break;
    case 'horse':
      hint.textContent = `Charge up to ${RULES.horseRange} tiles in a straight line. Only the landing tile is hit.`;
      break;
    case 'heal':
      hint.textContent = 'Healing uses this turn and your next one. Getting hit interrupts it.';
      heal.hidden = false;
      break;
  }
}

function renderPad(pad, activeDir, { center }) {
  pad.hidden = false;
  pad.replaceChildren(
    ...PAD_LAYOUT.map((i) => {
      const b = document.createElement('button');
      if (i === null) {
        b.className = 'pad-center';
        b.textContent = center ?? '';
        b.disabled = !center;
        return b;
      }
      const dir = DIRS[i];
      b.textContent = DIR_ARROWS[i];
      b.dataset.dir = JSON.stringify(dir);
      b.setAttribute('aria-label', `Direction ${DIR_ARROWS[i]}`);
      if (activeDir && activeDir[0] === dir[0] && activeDir[1] === dir[1]) b.classList.add('selected');
      return b;
    }),
  );
}

function tokenEl(p, isMe, isTurn) {
  const el = document.createElement('span');
  el.className = 'token' + (isMe ? ' mine' : '') + (isTurn ? ' turn' : '') + (p.healing ? ' healing' : '');
  el.style.color = p.color;
  el.innerHTML = HELMET_SVG;
  if (p.shieldDir) {
    const sh = document.createElement('span');
    sh.className = 'shield';
    sh.style.transform = `rotate(${dirAngle(p.shieldDir)}deg)`;
    el.append(sh);
  }
  const pips = document.createElement('span');
  pips.className = 'pips';
  for (let i = 0; i < RULES.maxHp; i++) {
    const d = document.createElement('i');
    if (i < p.hp) d.className = 'on';
    pips.append(d);
  }
  el.append(pips);
  return el;
}

// ------------------------------------------------------------- Helpers ---

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function safeStorage(op, key, value) {
  try {
    return op === 'get' ? localStorage.getItem(key) : localStorage.setItem(key, value);
  } catch {
    return null;
  }
}

// Expose for debugging in the console: bd.app.state, bd.ctx.session.state
window.bd = { app, ctx };
