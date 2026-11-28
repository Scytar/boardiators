// UI + app-level state machine. This file only wires things together:
//   - StateMachine decides which screen is active and which events are valid,
//   - session.js talks to the network,
//   - game.js owns the rules (and tells the UI which tiles are valid targets),
//   - render*() functions turn state into DOM.

import { StateMachine } from './fsm.js';
import { hostSession, joinSession } from './session.js';
import { makeRoomCode } from './net.js';
import {
  RULES, DIRS, Phase, Mode, currentPlayer, playerById, pieceAt, isRealtime, boardSize, notReady,
  cooldownLeft, shieldCooldown, moveTargets, spearTargets, horseTargets, skillBlocker, arrowPath,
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
  skillTurn: -1, // turn mode: turnNumber the selection belongs to; a new turn resets it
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
        document.body.classList.add('in-game');
        setPanel(false);
        layout();
        render();
        startClock();
      },
      exit: () => {
        document.body.classList.remove('in-game');
        setPanel(false);
        stopClock();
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

const dispatch = (action) => ctx.session?.dispatch(action);

// -------------------------------------------------------- Menu / lobby ---

function readName() {
  const name = $('#name').value.trim().slice(0, 16);
  safeStorage('set', 'bd-name', name);
  return name;
}
const netMode = () => ($('#local-mode').checked ? 'local' : 'p2p');

$('#create').onclick = () => app.send('CREATE', { kind: 'host', code: makeRoomCode(), name: readName(), mode: netMode() });
$('#join').onclick = () => {
  const code = $('#join-code').value.trim().toUpperCase();
  if (code.length !== 5) return toast('Enter the 5-letter room code');
  app.send('JOIN', { kind: 'client', code, name: readName(), mode: netMode() });
};
$('#join-code').addEventListener('keydown', (e) => e.key === 'Enter' && $('#join').click());
$('#cancel-connect').onclick = () => {
  ctx.attempt++;
  app.send('CANCEL');
};
$('#start').onclick = () => dispatch({ type: 'start' });
$('#restart').onclick = () => dispatch({ type: 'restart' });
$('#ready').onclick = () => {
  const me = playerById(ctx.session.state, ctx.session.myId);
  dispatch({ type: 'ready', ready: !me?.ready });
};
$('#leave-lobby').onclick = leave;
$('#leave-game').onclick = leave;
$('#over-leave').onclick = leave;
$('#error-back').onclick = () => app.send('BACK');

async function copyInvite() {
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
}
$('#copy-link').onclick = copyInvite;
$('#copy-link-game').onclick = copyInvite;

// Settings (host only). Sliders update their label live and send on release.
const cooldownInput = $('#cooldown-input');
const boardInput = $('#board-input');
Object.assign(cooldownInput, { min: RULES.cooldownMin, max: RULES.cooldownMax });
Object.assign(boardInput, { min: RULES.boardMin, max: RULES.boardMax });
const fmtCooldown = (v) => `${Number(v)}s`;
const fmtBoard = (v) => `${v}×${v}`;

document.querySelectorAll('.seg [data-mode]').forEach((b) => {
  b.onclick = () => dispatch({ type: 'settings', patch: { mode: b.dataset.mode } });
});
cooldownInput.addEventListener('input', () => ($('#cooldown-val').textContent = fmtCooldown(cooldownInput.value)));
cooldownInput.addEventListener('change', () => dispatch({ type: 'settings', patch: { cooldown: Number(cooldownInput.value) } }));
boardInput.addEventListener('input', () => ($('#board-val').textContent = fmtBoard(boardInput.value)));
boardInput.addEventListener('change', () => dispatch({ type: 'settings', patch: { boardSize: Number(boardInput.value) } }));

// ---------------------------------------------------------- Game input ---

$('#skills').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-skill]');
  if (!btn || btn.disabled) return;
  const skill = btn.dataset.skill;
  const me = playerById(ctx.session.state, ctx.session.myId);
  if (skill === 'shield' && me?.shieldDir) {
    // Shield is up: one tap lowers it (free) and goes back to moving.
    dispatch({ type: 'shield', dir: null });
    ctx.skill = 'move';
  } else {
    ctx.skill = ctx.skill === skill && skill !== 'move' ? 'move' : skill; // tap again to cancel
  }
  render();
});

$('#confirm-heal').onclick = () => {
  dispatch({ type: 'heal' });
  ctx.skill = 'move';
  render();
};

// Board clicks: meaning depends on the selected skill.
$('#board').addEventListener('click', (e) => {
  const sq = e.target.closest('.sq.target');
  if (!sq || !ctx.session) return;
  const s = ctx.session.state;
  const me = playerById(s, ctx.session.myId);
  const to = [Number(sq.dataset.x), Number(sq.dataset.y)];
  const dir = [Math.sign(to[0] - me.pos[0]), Math.sign(to[1] - me.pos[1])];
  if (ctx.skill === 'shield') {
    // Tap a neighbour to raise the shield facing it. Free action.
    dispatch({ type: 'shield', dir });
  } else if (ctx.skill === 'bow') {
    dispatch({ type: 'bow', dir });
  } else {
    dispatch({ type: ctx.skill, to });
  }
  ctx.skill = 'move';
  render();
});

addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || app.state !== 'game') return;
  if (!$('#panel').hidden) setPanel(false);
  else if (ctx.skill !== 'move') {
    ctx.skill = 'move';
    render();
  }
});

// -------------------------------------------- Floating menu button (FAB) ---
// Tap: open/close the panel. Drag: move it; on release it snaps to the
// nearest corner of the board area, remembered per browser.

const fab = $('#fab');
const panel = $('#panel');
let fabCorner = ['tl', 'tr', 'bl', 'br'].includes(safeStorage('get', 'bd-fab')) ? safeStorage('get', 'bd-fab') : 'br';
let drag = null;

function placeFab() {
  fab.dataset.corner = fabCorner;
  panel.dataset.corner = fabCorner;
  fab.style.left = fab.style.top = '';
}
placeFab();

function setPanel(open) {
  panel.hidden = !open;
  fab.setAttribute('aria-expanded', String(open));
  fab.classList.toggle('open', open);
  if (open) render();
}

fab.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, moved: false, rect: fab.getBoundingClientRect() };
  fab.setPointerCapture(e.pointerId);
});
fab.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 6) return;
  drag.moved = true;
  fab.classList.add('dragging');
  const { rect } = drag;
  fab.style.left = `${clamp(rect.left + dx, 4, innerWidth - rect.width - 4)}px`;
  fab.style.top = `${clamp(rect.top + dy, 4, innerHeight - rect.height - 4)}px`;
});
function endDrag(e, cancelled) {
  if (!drag) return;
  const { moved } = drag;
  drag = null;
  fab.classList.remove('dragging');
  if (!moved) {
    if (!cancelled) setPanel(panel.hidden);
    return;
  }
  const r = fab.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  fabCorner = (cy < innerHeight / 2 ? 't' : 'b') + (cx < innerWidth / 2 ? 'l' : 'r');
  safeStorage('set', 'bd-fab', fabCorner);
  placeFab();
}
fab.addEventListener('pointerup', (e) => endDrag(e, false));
fab.addEventListener('pointercancel', (e) => endDrag(e, true));
fab.addEventListener('click', (e) => e.detail === 0 && setPanel(panel.hidden)); // keyboard activation

document.addEventListener('pointerdown', (e) => {
  if (!panel.hidden && !panel.contains(e.target) && !fab.contains(e.target)) setPanel(false);
});

// ------------------------------------------------------------- Layout ---
// The board is the largest square that fits the space left by the action bar.
// The FAB is positioned relative to the board area via CSS variables.

const boardWrap = $('#board-wrap');
function layout() {
  if (app.state !== 'game') return;
  const r = boardWrap.getBoundingClientRect();
  const size = Math.max(120, Math.floor(Math.min(r.width, r.height)));
  const board = $('#board');
  board.style.width = board.style.height = `${size}px`;
  const root = document.documentElement.style;
  root.setProperty('--wrap-top', `${r.top}px`);
  root.setProperty('--wrap-left', `${r.left}px`);
  root.setProperty('--wrap-right', `${innerWidth - r.right}px`);
  root.setProperty('--wrap-bottom', `${innerHeight - r.bottom}px`);
}
new ResizeObserver(layout).observe(boardWrap);
addEventListener('resize', layout);

// ------------------------------------------------- Real-time clock loop ---
// Only the cooldown bar animates every frame; the board re-renders when the
// cooldown ends (so targets become clickable) or when new state arrives.

let rafId = 0;
let wasReady = null;
function startClock() {
  stopClock();
  const tick = () => {
    rafId = requestAnimationFrame(tick);
    const s = ctx.session?.state;
    if (!s || !isRealtime(s) || s.phase !== Phase.PLAYING) return;
    const me = playerById(s, ctx.session.myId);
    const ready = updateCooldownHud(s);
    const broken = updateShieldButton(s, me, ctx.session.now());
    const sig = `${ready}|${broken}`;
    if (wasReady !== null && sig !== wasReady) render();
    wasReady = sig;
  };
  rafId = requestAnimationFrame(tick);
}
function stopClock() {
  cancelAnimationFrame(rafId);
  wasReady = null;
}

/** Shield button: "Lower" while raised, a countdown badge while broken. Returns true if broken. */
function updateShieldButton(s, me, now) {
  const btn = document.querySelector('#skills [data-skill=shield]');
  const cd = me?.alive ? shieldCooldown(s, me.id, now) : null;
  btn.querySelector('.lbl').textContent = me?.shieldDir ? 'Lower' : 'Shield';
  const badge = btn.querySelector('.badge');
  badge.hidden = !cd;
  if (cd) badge.textContent = cd.turns ? String(cd.turns) : `${Math.ceil(cd.ms / 1000)}s`;
  btn.classList.toggle('broken', Boolean(cd));
  return Boolean(cd);
}

/** Updates the banner for real-time mode. Returns true when the player can act. */
function updateCooldownHud(s) {
  const { session } = ctx;
  const me = playerById(s, session.myId);
  const banner = $('#turn-banner');
  const fill = $('#cooldown-fill');
  if (!me?.alive) {
    $('#turn-text').textContent = 'Eliminated — spectating';
    fill.style.transform = 'scaleX(0)';
    banner.classList.remove('mine');
    return false;
  }
  const left = cooldownLeft(s, me.id, session.now());
  const total = s.settings.cooldown * 1000 * (me.healing ? RULES.healCooldownFactor : 1);
  const ready = left <= 0;
  banner.classList.toggle('mine', ready);
  fill.style.transform = `scaleX(${ready ? 0 : Math.min(1, left / total)})`;
  $('#turn-text').textContent = ready ? 'Ready — act!' : `${me.healing ? 'Healing' : 'Recovering'} ${(left / 1000).toFixed(1)}s`;
  return ready;
}

// ----------------------------------------------------------- Rendering ---

const DIR_ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
const dirAngle = ([dx, dy]) => (Math.atan2(dx, -dy) * 180) / Math.PI;
const dirArrow = (d) => DIR_ARROWS[DIRS.findIndex((x) => x[0] === d[0] && x[1] === d[1])];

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

const hearts = (hp) => '♥'.repeat(Math.max(0, hp)) + '♡'.repeat(Math.max(0, RULES.maxHp - hp));

function playerItem(p, { me, turn, inGame, lobby, hostId, broken } = {}) {
  const li = document.createElement('li');
  li.classList.toggle('turn', Boolean(turn));
  li.classList.toggle('dead', Boolean(inGame && !p.alive));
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
    p.id === hostId ? 'host' : '',
    p.id === me ? 'you' : '',
    inGame && p.shieldDir ? `🛡️${dirArrow(p.shieldDir)}` : '',
    inGame && broken ? 'shield broken' : '',
    inGame && p.healing ? 'healing' : '',
    p.connected === false ? 'left' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  li.append(tag);
  if (lobby && p.id !== hostId) {
    const badge = document.createElement('span');
    badge.className = 'ready-badge' + (p.ready ? ' on' : '');
    badge.textContent = p.ready ? '✓ Ready' : 'Not ready';
    li.append(badge);
  }
  return li;
}

function renderLobby(s) {
  const { session } = ctx;
  const host = session.isHost;
  const me = playerById(s, session.myId);
  const { mode, cooldown, boardSize: n } = s.settings;
  $('#lobby-code').textContent = session.roomCode;

  // Settings
  document.querySelectorAll('.seg [data-mode]').forEach((b) => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('selected', on);
    b.setAttribute('aria-checked', String(on));
    b.disabled = !host;
  });
  $('#cooldown-setting').hidden = mode !== Mode.REALTIME;
  for (const [input, value, label, fmt] of [
    [cooldownInput, cooldown, '#cooldown-val', fmtCooldown],
    [boardInput, n, '#board-val', fmtBoard],
  ]) {
    input.disabled = !host;
    if (document.activeElement !== input) {
      input.value = value;
      $(label).textContent = fmt(value);
    }
  }
  $('#settings-note').textContent = host
    ? 'Changing settings resets everyone’s Ready.'
    : 'Only the host can change settings.';

  // Players
  const list = $('#lobby-players');
  list.replaceChildren(...s.players.map((p) => playerItem(p, { me: session.myId, lobby: true, hostId: s.hostId })));
  for (let i = s.players.length; i < RULES.maxPlayers; i++) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Waiting for gladiator…';
    list.append(li);
  }

  // Buttons + hint
  const waiting = notReady(s);
  const enough = s.players.length >= RULES.minPlayers;
  $('#start').hidden = !host;
  $('#start').disabled = !enough || waiting.length > 0;
  $('#ready').hidden = host;
  $('#ready').textContent = me?.ready ? 'Not ready' : "I'm ready";
  $('#ready').classList.toggle('primary', !me?.ready);
  $('#ready').classList.toggle('ghost', Boolean(me?.ready));
  $('#lobby-hint').textContent = host
    ? !enough
      ? `Share the code. Need at least ${RULES.minPlayers} players.`
      : waiting.length
        ? `Waiting for ${waiting.map((p) => p.name).join(', ')} to be ready…`
        : 'Everyone is ready!'
    : me?.ready
      ? 'Waiting for the host to start…'
      : 'Press Ready when you’re set.';
}

// -- Board grid: built once per size, then updated in place (cheap even at 40×40).
const grid = { n: 0, cells: [] };
function ensureGrid(n) {
  if (grid.n === n) return;
  const board = $('#board');
  board.style.setProperty('--n', n);
  grid.n = n;
  grid.cells = [];
  const frag = document.createDocumentFragment();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const sq = document.createElement('button');
      sq.dataset.x = x;
      sq.dataset.y = y;
      sq.setAttribute('aria-label', `Column ${x + 1}, row ${y + 1}`);
      grid.cells.push(sq);
      frag.append(sq);
    }
  }
  board.replaceChildren(frag);
}

/** Tiles to highlight for the selected skill: Map "x,y" -> { hit, selected } */
function targetsFor(s, meId, skill) {
  let list = [];
  if (skill === 'move') list = moveTargets(s, meId);
  if (skill === 'spear') list = spearTargets(s, meId);
  if (skill === 'horse') list = horseTargets(s, meId);
  if (skill === 'bow') {
    for (const dir of DIRS) {
      const { path, victim } = arrowPath(s, meId, dir);
      for (const [x, y] of path) list.push({ x, y, hit: victim?.pos[0] === x && victim?.pos[1] === y });
    }
  }
  if (skill === 'shield') {
    const me = playerById(s, meId);
    const n = boardSize(s);
    for (const d of DIRS) {
      const x = me.pos[0] + d[0];
      const y = me.pos[1] + d[1];
      if (x >= 0 && y >= 0 && x < n && y < n) {
        list.push({ x, y, shield: true, selected: me.shieldDir?.[0] === d[0] && me.shieldDir?.[1] === d[1] });
      }
    }
  }
  return new Map(list.map((t) => [`${t.x},${t.y}`, t]));
}

function renderGame(s) {
  const { session } = ctx;
  const meId = session.myId;
  const me = playerById(s, meId);
  const realtime = isRealtime(s);
  const now = session.now();
  const playing = s.phase === Phase.PLAYING && me?.alive;
  const turnP = currentPlayer(s);
  // "Can I act at all" (turn mode: my turn; real-time: always while alive).
  const myTurn = playing && (realtime || turnP?.id === meId);
  const recovering = realtime && myTurn && cooldownLeft(s, meId, now) > 0;

  // Turn mode: a new turn resets the selected skill.
  if (!myTurn || (!realtime && ctx.skillTurn !== s.turnNumber)) {
    ctx.skill = 'move';
    ctx.skillTurn = s.turnNumber;
  }
  const blockerFor = (skill) => {
    const b = myTurn ? skillBlocker(s, meId, skill, now) : 'Not your turn';
    return b === 'Recovering' ? null : b; // in real-time you can pre-select while recovering
  };
  if (ctx.skill !== 'move' && blockerFor(ctx.skill)) ctx.skill = 'move';

  // ---- Board ----
  ensureGrid(boardSize(s));
  const targets = myTurn ? targetsFor(s, meId, ctx.skill) : new Map();
  const last = s.lastAction;
  const trail = new Set((last?.path ?? []).map(([x, y]) => `${x},${y}`));
  const impact = last?.hit ? `${last.hit[0]},${last.hit[1]}` : null;
  const board = $('#board');
  board.dataset.skill = myTurn ? ctx.skill : '';
  const lockBoard = recovering && ctx.skill !== 'shield'; // shield is free even while recovering
  board.classList.toggle('recovering', lockBoard);
  board.querySelectorAll('.token').forEach((t) => t.remove());

  for (const sq of grid.cells) {
    const x = Number(sq.dataset.x);
    const y = Number(sq.dataset.y);
    const key = `${x},${y}`;
    let cls = 'sq' + ((x + y) % 2 ? ' dark' : '');
    if (trail.has(key)) cls += ` trail trail-${last.kind}`;
    if (impact === key) cls += last.blocked ? ' blocked' : ' impact';
    const t = targets.get(key);
    if (t) {
      cls += ' target';
      if (t.hit) cls += t.blocked ? ' hit blocked-hit' : ' hit';
      if (t.shield) cls += t.lower ? ' shield-lower' : ' shield-dir';
      if (t.selected) cls += ' selected';
    }
    sq.className = cls;
    sq.disabled = !t || lockBoard;
  }
  for (const p of s.players) {
    if (!p.alive || !p.pos) continue;
    const cell = grid.cells[p.pos[1] * grid.n + p.pos[0]];
    cell.append(tokenEl(p, p.id === meId, !realtime && turnP?.id === p.id));
  }

  // ---- HUD ----
  const banner = $('#turn-banner');
  $('#my-hp').textContent = me ? hearts(me.hp) : '';
  $('#my-hp').style.color = me?.color ?? '';
  if (realtime && s.phase === Phase.PLAYING) {
    wasReady = `${updateCooldownHud(s)}|${Boolean(me?.alive && shieldCooldown(s, meId, now))}`;
  } else {
    $('#cooldown-fill').style.transform = 'scaleX(0)';
    banner.classList.toggle('mine', myTurn);
    $('#turn-text').textContent =
      s.phase === Phase.OVER ? 'Game over'
        : !me?.alive ? 'Eliminated — spectating'
          : myTurn ? 'Your turn' : `${turnP?.name ?? '…'}'s turn`;
  }

  // ---- Skill bar ----
  for (const btn of document.querySelectorAll('#skills button')) {
    const skill = btn.dataset.skill;
    const blocker = blockerFor(skill);
    btn.disabled = Boolean(blocker);
    btn.classList.toggle('selected', myTurn && ctx.skill === skill);
    btn.classList.toggle('active-shield', skill === 'shield' && Boolean(me?.shieldDir));
    btn.title = blocker ? `${btn.title.split(' — ')[0]} — ${blocker}` : btn.title.split(' — ')[0];
  }
  updateShieldButton(s, me, now);
  $('#action-hint').textContent = hintFor(s, me, myTurn, recovering);
  $('#confirm-heal').hidden = !(myTurn && ctx.skill === 'heal');
  $('#confirm-heal').disabled = recovering;

  // ---- Panel (only when open) ----
  if (!panel.hidden) {
    $('#game-code').textContent = session.roomCode;
    $('#mode-tag').textContent = realtime ? `Real-time · ${s.settings.cooldown}s` : 'Turn-based';
    $('#game-players').replaceChildren(
      ...s.players.map((p) =>
        playerItem(p, { me: meId, inGame: true, hostId: s.hostId, broken: p.alive && Boolean(shieldCooldown(s, p.id, now)), turn: !realtime && p.seat === s.turnSeat && s.phase === Phase.PLAYING }),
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
  }

  // ---- Game over ----
  const over = s.phase === Phase.OVER;
  $('#over').hidden = !over;
  if (over) {
    const winner = playerById(s, s.winnerId);
    $('#over-title').textContent = !winner ? 'Nobody survived' : winner.id === meId ? 'You are the champion! 🏆' : `${winner.name} is the champion`;
    $('#restart').hidden = !session.isHost;
    $('#over-hint').textContent = session.isHost ? '' : 'Waiting for the host…';
  }
}

function hintFor(s, me, myTurn, recovering) {
  if (s.phase !== Phase.PLAYING) return '';
  if (!me?.alive) return 'You were eliminated. Watch the fight!';
  if (!myTurn) return 'Wait for your turn.';
  const wait = recovering ? ' (when ready)' : '';
  switch (ctx.skill) {
    case 'move':
      return me.shieldDir ? `Shield up: move 1 tile${wait}, or pick a skill.` : `Tap a tile to move up to 2${wait}, or pick a skill.`;
    case 'shield':
      return 'Tap a neighbouring tile to raise your shield facing it. Free. It breaks after blocking one hit.';
    case 'bow':
      return `Tap any highlighted tile to shoot in that direction${wait}.`;
    case 'spear':
      return `Tap a ringed enemy within ${RULES.spearRange} tiles${wait}.`;
    case 'horse':
      return `Charge up to ${RULES.horseRange} tiles in a line${wait}. Only the landing tile is hit.`;
    case 'heal':
      return isRealtime(s)
        ? `+1♥ after ${s.settings.cooldown * RULES.healCooldownFactor}s. Getting hit cancels it.`
        : 'Uses this turn and your next. Getting hit cancels it.';
  }
  return '';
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

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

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

// Debugging in the console: bd.app.state, bd.ctx.session.state
window.bd = { app, ctx };
