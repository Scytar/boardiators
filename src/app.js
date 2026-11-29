// UI + app-level state machine. This file wires things together:
//   - StateMachine decides which screen is active and which events are valid,
//   - session.js talks to the network,
//   - game.js owns the rules (and tells the UI which tiles are valid targets),
//   - controls.js turns keys/drags into intents; this file decides what they mean,
//   - sfx.js plays sounds, triggered by diffing consecutive game states,
//   - render*() functions turn state into DOM.

import { StateMachine } from './fsm.js';
import { hostSession, joinSession } from './session.js';
import { makeRoomCode } from './net.js';
import { setupKeyboard, setupStick } from './controls.js';
import { sfx, unlockAudio, audioUnlocked, onAudioUnlock, setSfxVolume, setSfxMuted, sfxVolume, isSfxMuted } from './sfx.js';
import { VERSION } from './version.js';
import { playAction } from './fx.js';
import { startMusic, setMusicVolume, setMusicMuted, musicVolume, isMusicMuted, musicHardDream, musicToDream, musicToMain, musicDebug } from './music.js';
import {
  skillCooldown, healCooldownTurns,
  RULES, DIRS, COLORS, Phase, Mode, currentPlayer, playerById, isRealtime, boardSize, notReady,
  colorOwners, cooldownLeft, countdownLeft, shieldCooldown,
  moveTargets, spearTargets, horseTargets, skillBlocker, arrowPath,
} from './game.js';

const $ = (sel) => document.querySelector(sel);
const BUFFER_MS = 500; // stick/hotkey actions released this close to "ready" fire the moment you are
const SKILL_KEYS = { 1: 'shield', 2: 'bow', 3: 'spear', 4: 'horse', 5: 'heal' };

const params = new URLSearchParams(location.search);
$('#name').value = safeStorage('get', 'bd-name') ?? '';
$('#name').addEventListener('input', () => safeStorage('set', 'bd-name', $('#name').value.trim().slice(0, 16)));
$('#join-code').value = (params.get('room') ?? '').toUpperCase();
$('#local-mode').checked = params.has('local');

// ------------------------------------------------------------- Context ---

const ctx = {
  session: null,
  attempt: 0, // increments per connection attempt so a cancelled one can't sneak back in
  skill: 'move', // selected action; 'move' is the default (no button)
  premove: null, // queued command, executed as soon as the player can act
  aim: null, // live thumbstick preview { cmd, tile }
  prev: null, // previous game state, for sound effects
  anim: null, // turn-based action replay in progress { seq, start, timing, handle }
  shieldPop: null, // { id, at } for the shield-raise animation
  chat: { session: null, seen: 0, heard: 0, open: false }, // seen = read up to seq; heard = sound played up to seq
  stickOn: safeStorage('get', 'bd-stick') !== '0',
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
      enter: () => {
        showScreen('menu');
        musicToMain();
        if (chatReady) placeChat('none'); // first entry runs before the chat code below is initialised
      },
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
            c.prev = session.state;
            wireSession(session);
            onChatState(session.state);
            sfx.enterRoom();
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
        musicToMain();
        placeChat('lobby');
        // A client may receive the "playing" snapshot as its very first state.
        if (c.session.state.phase !== Phase.LOBBY) queueMicrotask(() => app.send('GAME_STARTED'));
        render();
      },
      on: { GAME_STARTED: 'game', LEAVE: 'menu', DISCONNECTED: 'error' },
    },
    game: {
      enter: (c) => {
        Object.assign(c, { skill: 'move', premove: null, aim: null });
        showScreen('game');
        document.body.classList.add('in-game');
        placeChat('game');
        setPanel(false);
        layout();
        render();
        startClock();
      },
      exit: (c) => {
        c.anim?.handle.cancel();
        c.anim = null;
        clearTimeout(hurtTimer);
        hurtUntil = 0;
        shownHp = null;
        document.body.classList.remove('eliminated');
        vignette.style.opacity = '0';
        document.body.classList.remove('in-game');
        setPanel(false);
        stopClock();
      },
      on: { BACK_TO_LOBBY: 'lobby', LEAVE: 'menu', DISCONNECTED: 'error' },
    },
    error: {
      enter: (c, message) => {
        endSession(c);
        placeChat('none');
        $('#error-text').textContent = message ?? 'Unknown error';
        showScreen('error');
      },
      on: { BACK: 'menu' },
    },
  },
});

function wireSession(session) {
  session.onState = (state) => {
    onChatState(state);
    maybeAnimate(ctx.prev, state);
    playStateSounds(ctx.prev, state);
    ctx.prev = state;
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
  c.prev = null;
}

function leave() {
  endSession(ctx);
  history.replaceState(null, '', location.pathname + (params.has('local') ? '?local' : ''));
  app.send('LEAVE');
}

const dispatch = (action) => ctx.session?.dispatch(action);

// Audio may only start after a user gesture.
const onGesture = () => {
  unlockAudio();
  startMusic(); // no-op if already playing or turned off
};
addEventListener('pointerdown', onGesture, { capture: true });
addEventListener('keydown', onGesture, { capture: true });

// Try right away: allowed in some cases (e.g. Chrome, for sites you often play
// media on). Otherwise the "sound is off" pill shows until the first gesture.
const soundPill = $('#sound-pill');
const updateSoundPill = () => (soundPill.hidden = audioUnlocked());
onAudioUnlock((unlocked) => {
  updateSoundPill();
  if (unlocked) startMusic();
});
unlockAudio();
updateSoundPill();

// ---------------------------------------------------------------- Chat ---
// Messages live in the shared game state (reducer action "chat"), so everyone,
// including late joiners, sees the same history. One widget: inline in the
// lobby, a drawer (💬 / T) during the match.

// `var` on purpose: read by the menu's enter() during start-up, before this line runs.
var chatReady = false; // eslint-disable-line no-var
const chatEl = $('#chat');
const chatLog = $('#chat-log');
const chatInput = $('#chat-input');
const chatBtn = $('#chat-btn');
const chatPeek = $('#chat-peek');
let chatWhere = 'none';
let peekTimer = 0;
let renderedChatKey = '';

function placeChat(where) {
  chatWhere = where;
  if (where === 'lobby') $('#chat-slot-lobby').append(chatEl);
  else document.body.insertBefore(chatEl, chatBtn);
  chatEl.classList.toggle('inline', where === 'lobby');
  chatEl.classList.toggle('drawer', where === 'game');
  if (where !== 'game') ctx.chat.open = false;
  chatPeek.classList.remove('show');
  updateChatVisibility();
  const s = S();
  if (s) renderChat(s);
}

const chatVisible = () => chatWhere === 'lobby' || (chatWhere === 'game' && ctx.chat.open);

function updateChatVisibility() {
  chatEl.hidden = !(chatWhere === 'lobby' || (chatWhere === 'game' && ctx.chat.open));
  chatBtn.classList.toggle('open', ctx.chat.open);
  chatBtn.setAttribute('aria-expanded', String(ctx.chat.open));
}

function setChatOpen(open) {
  if (chatWhere !== 'game') return;
  ctx.chat.open = open;
  updateChatVisibility();
  if (open) {
    chatPeek.classList.remove('show');
    const s = S();
    if (s) renderChat(s);
    chatInput.focus();
  } else {
    chatInput.blur();
  }
}

/** Called for every new state: sounds, unread badge, peek bubble. */
function onChatState(s) {
  const c = ctx.chat;
  const last = s.chat?.[s.chat.length - 1]?.seq ?? 0;
  if (c.session !== ctx.session) {
    // New room: the existing history is "already read" and makes no noise.
    Object.assign(c, { session: ctx.session, seen: last, heard: last });
  }
  const myId = ctx.session?.myId;
  const fresh = (s.chat ?? []).filter((m) => m.seq > c.heard && m.by !== myId);
  c.heard = Math.max(c.heard, last);
  if (fresh.length) {
    sfx.chat();
    if (chatWhere === 'game' && !c.open) {
      const m = fresh[fresh.length - 1];
      chatPeek.replaceChildren(chatLine(m, myId));
      chatPeek.classList.add('show');
      clearTimeout(peekTimer);
      peekTimer = setTimeout(() => chatPeek.classList.remove('show'), 4000);
    }
  }
  renderChat(s);
}

function chatLine(m, myId) {
  const li = document.createElement('li');
  if (m.by === myId) li.className = 'me';
  const who = document.createElement('b');
  who.textContent = m.name;
  who.style.color = m.color;
  const text = document.createElement('span');
  text.textContent = ` ${m.text}`; // textContent: never interpreted as HTML
  li.append(who, text);
  return li;
}

function renderChat(s) {
  const msgs = s.chat ?? [];
  const myId = ctx.session?.myId;
  const key = `${msgs[0]?.seq ?? 0}-${msgs[msgs.length - 1]?.seq ?? 0}`;
  if (key !== renderedChatKey) {
    renderedChatKey = key;
    const nearBottom = chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 40;
    chatLog.replaceChildren(...(msgs.length ? msgs.map((m) => chatLine(m, myId)) : [emptyChatLine()]));
    if (nearBottom || msgs[msgs.length - 1]?.by === myId) chatLog.scrollTop = chatLog.scrollHeight;
  }
  const last = msgs[msgs.length - 1]?.seq ?? 0;
  if (chatVisible()) ctx.chat.seen = last;
  const unread = msgs.filter((m) => m.seq > ctx.chat.seen && m.by !== myId).length;
  $('#chat-unread').hidden = unread === 0;
  $('#chat-unread').textContent = unread > 9 ? '9+' : String(unread);
}

function emptyChatLine() {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = 'No messages yet. Say hi!';
  return li;
}

$('#chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  dispatch({ type: 'chat', text });
  chatInput.value = '';
});
chatBtn.addEventListener('click', () => setChatOpen(!ctx.chat.open));
$('#chat-close').addEventListener('click', () => setChatOpen(false));
chatPeek.addEventListener('click', () => setChatOpen(true));
chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.stopPropagation();
    if (chatWhere === 'game') setChatOpen(false);
    else chatInput.blur();
  }
});
addEventListener('keydown', (e) => {
  if (chatWhere !== 'game' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const el = document.activeElement;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') || audioDialog.open) return;
  if (e.key.toLowerCase() === 't') {
    e.preventDefault(); // don't type the "t" into the box
    setChatOpen(true);
  }
});

chatReady = true;

// ------------------------------------------------------ Audio settings ---
// Modal with volume + mute for music (BGM) and sound effects (SFX).

const audioDialog = $('#audio-dialog');
const audioUi = {
  bgm: { vol: $('#bgm-vol'), val: $('#bgm-val'), mute: $('#bgm-mute'), on: '🎵', off: '🔇',
    get: musicVolume, set: setMusicVolume, muted: isMusicMuted, setMuted: setMusicMuted },
  sfx: { vol: $('#sfx-vol'), val: $('#sfx-val'), mute: $('#sfx-mute'), on: '🔊', off: '🔇',
    get: sfxVolume, set: setSfxVolume, muted: isSfxMuted, setMuted: setSfxMuted },
};
function syncAudioUi() {
  for (const ch of Object.values(audioUi)) {
    const pct = Math.round(ch.get() * 100);
    ch.vol.value = pct;
    ch.val.textContent = `${pct}%`;
    ch.mute.textContent = ch.muted() ? ch.off : ch.on;
    ch.mute.setAttribute('aria-pressed', String(ch.muted()));
    ch.vol.closest('.audio-row').classList.toggle('muted', ch.muted());
  }
}
for (const [name, ch] of Object.entries(audioUi)) {
  ch.vol.addEventListener('input', () => {
    ch.set(ch.vol.value / 100);
    if (ch.muted() && ch.vol.value > 0) ch.setMuted(false); // moving the slider unmutes
    syncAudioUi();
  });
  if (name === 'sfx') ch.vol.addEventListener('change', () => sfx.playerJoin()); // preview at the new level
  ch.mute.addEventListener('click', () => {
    ch.setMuted(!ch.muted());
    syncAudioUi();
  });
}
document.querySelectorAll('.open-audio').forEach((btn) =>
  btn.addEventListener('click', () => {
    unlockAudio();
    startMusic();
    syncAudioUi();
    audioDialog.showModal();
  }),
);
audioDialog.addEventListener('click', (e) => {
  if (e.target === audioDialog) audioDialog.close(); // click on the backdrop
});
syncAudioUi();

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

// Colour picker
$('#colors').addEventListener('click', (e) => {
  const sw = e.target.closest('button[data-color]');
  if (sw && !sw.disabled) dispatch({ type: 'color', colorId: sw.dataset.color });
});

// Bots (host only)
$('#add-bot').addEventListener('click', () => dispatch({ type: 'addBot' }));
$('#lobby-players').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-remove-bot]');
  if (rm) dispatch({ type: 'removeBot', id: rm.dataset.removeBot });
  const diff = e.target.closest('[data-bot-diff]');
  if (diff) {
    const bot = playerById(S(), diff.dataset.botDiff);
    dispatch({ type: 'botDifficulty', id: bot.id, difficulty: bot.difficulty === 'hard' ? 'normal' : 'hard' });
  }
});

// Options in the in-game panel
$('#opt-stick').checked = ctx.stickOn;
$('#opt-stick').onchange = (e) => {
  ctx.stickOn = e.target.checked;
  safeStorage('set', 'bd-stick', ctx.stickOn ? '1' : '0');
};

// ================================================================ INPUT ===
//
// Every input becomes a *command*:
//   { action }              a ready-made action (shield up/down, heal)
//   { skill, to:[x,y] }     a tapped tile
//   { skill, vec:[dx,dy] }  a direction from keys or the stick (|d| ≤ 2)
// `perform(cmd, source)` either sends it now, or — if you can't act yet —
// queues it as a pre-move. Source 'buffer' (stick, hotkeys) only queues in the
// last BUFFER_MS before you'll be able to act; earlier it's ignored.

const S = () => ctx.session?.state;
const meOf = (s) => (s && ctx.session ? playerById(s, ctx.session.myId) : null);
const now = () => ctx.session?.now() ?? Date.now();
const sameXY = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];
const sign2 = (v) => [Math.sign(v[0]), Math.sign(v[1])];

/** Can I perform this command right now? */
function canActNow(s, cmd) {
  const me = meOf(s);
  if (!s || s.phase !== Phase.PLAYING || !me?.alive) return false;
  const t = now();
  if (t < s.startsAt) return false;
  if (!isRealtime(s) && s.turnSeat !== me.seat) return false;
  const free = cmd?.action?.type === 'shield' || cmd?.skill === 'shield';
  if (free) return true;
  if (ctx.anim && !isRealtime(s)) return false; // turn-based: let the previous action play out
  return cooldownLeft(s, me.id, t) <= 0;
}

/** ms until I can act, or Infinity if unknown (waiting for others' turns). */
function msUntilAct(s, cmd) {
  const me = meOf(s);
  const t = now();
  let wait = countdownLeft(s, t);
  if (!isRealtime(s)) return s.turnSeat === me.seat ? Math.max(wait, animLeft()) : Infinity;
  const free = cmd?.action?.type === 'shield' || cmd?.skill === 'shield';
  if (!free) wait = Math.max(wait, cooldownLeft(s, me.id, t));
  return wait;
}

/**
 * The state as if it were my turn right now (no countdown, no cooldown) — used
 * to show and resolve targets for pre-moves.
 */
function asIfReady(s) {
  const me = meOf(s);
  return {
    ...s,
    startsAt: 0,
    turnSeat: isRealtime(s) ? null : me.seat,
    players: s.players.map((p) => (p.id === me.id ? { ...p, readyAt: 0 } : p)),
  };
}

/** Turns a command into a concrete action against state `s`: { action, tile } or { error }. */
function resolve(s, cmd) {
  const me = meOf(s);
  if (!me?.alive) return { error: 'You are out' };
  if (cmd.action) return { action: cmd.action, tile: null };
  const { skill } = cmd;
  const meId = me.id;

  if (cmd.to) {
    const dir = sign2([cmd.to[0] - me.pos[0], cmd.to[1] - me.pos[1]]);
    if (skill === 'bow') return { action: { type: 'bow', dir }, tile: cmd.to };
    if (skill === 'shield') return { action: { type: 'shield', dir }, tile: cmd.to };
    return { action: { type: skill, to: cmd.to }, tile: cmd.to };
  }

  const vec = cmd.vec;
  const dir = sign2(vec);
  const along = (t) => sameXY(sign2([t.x - me.pos[0], t.y - me.pos[1]]), dir) &&
    (t.x - me.pos[0]) * dir[1] === (t.y - me.pos[1]) * dir[0]; // exactly on the line
  switch (skill) {
    case 'shield':
      return { action: { type: 'shield', dir }, tile: [me.pos[0] + dir[0], me.pos[1] + dir[1]] };
    case 'bow': {
      const { path } = arrowPath(s, meId, dir);
      return path.length ? { action: { type: 'bow', dir }, tile: path[path.length - 1] } : { error: 'Nothing that way' };
    }
    case 'spear': {
      const t = spearTargets(s, meId).find(along);
      return t ? { action: { type: 'spear', to: [t.x, t.y] }, tile: [t.x, t.y] } : { error: 'No enemy in reach that way' };
    }
    case 'horse': {
      // Charge the first enemy in line if there is one, otherwise ride as far as possible.
      const line = horseTargets(s, meId).filter(along).sort((a, b) =>
        Math.max(Math.abs(a.x - me.pos[0]), Math.abs(a.y - me.pos[1])) - Math.max(Math.abs(b.x - me.pos[0]), Math.abs(b.y - me.pos[1])));
      const t = line.find((x) => x.hit) ?? line[line.length - 1];
      return t ? { action: { type: 'horse', to: [t.x, t.y] }, tile: [t.x, t.y] } : { error: "Can't charge that way" };
    }
    default: {
      // Basic movement: up to 2 per axis (1 with shield). Shrink if blocked by the edge.
      const range = me.shieldDir ? RULES.shieldMoveRange : RULES.moveRange;
      let v = [Math.max(-range, Math.min(range, vec[0])), Math.max(-range, Math.min(range, vec[1]))];
      const targets = moveTargets(s, meId);
      for (let i = 0; i < 3; i++) {
        const to = [me.pos[0] + v[0], me.pos[1] + v[1]];
        if (targets.some((t) => t.x === to[0] && t.y === to[1])) return { action: { type: 'move', to }, tile: to };
        v = v.map((n) => n - Math.sign(n)); // step closer
        if (!v[0] && !v[1]) break;
      }
      return { error: "Can't move there" };
    }
  }
}

function perform(cmd, source = 'premove') {
  const s = S();
  const me = meOf(s);
  if (!s || s.phase !== Phase.PLAYING || !me?.alive) return;
  const isShield = cmd.action?.type === 'shield' || cmd.skill === 'shield';
  if (canActNow(s, cmd)) {
    const r = resolve(s, cmd);
    if (r.error) return toast(r.error);
    dispatch(r.action);
    if (!(isShield && cmd.keepAim)) ctx.skill = 'move';
    ctx.premove = null;
    render();
    return;
  }
  // Can't act yet: queue it (pre-move), unless it's a buffered input that came too early.
  const wait = msUntilAct(s, cmd);
  if (source === 'buffer' && Number.isFinite(wait) && wait > BUFFER_MS) {
    toast('Too early');
    return;
  }
  const r = resolve(asIfReady(s), cmd);
  if (r.error) return toast(r.error);
  ctx.premove = { ...cmd, tile: r.tile, label: labelFor(r.action), buffered: source === 'buffer' };
  if (!(isShield && cmd.keepAim)) ctx.skill = 'move';
  render();
}

/** Runs the queued pre-move once allowed. Called after every render / clock tick. */
function tryPremove() {
  const s = S();
  const pm = ctx.premove;
  if (!pm || !canActNow(s, pm)) return;
  ctx.premove = null;
  const r = resolve(s, pm);
  if (r.error) return toast(`Pre-move cancelled: ${r.error}`);
  dispatch(r.action);
  render();
}

function labelFor(a) {
  if (a.type === 'shield') return a.dir ? `raise shield ${dirArrow(a.dir)}` : 'lower shield';
  if (a.type === 'bow') return `shoot ${dirArrow(a.dir)}`;
  if (a.type === 'heal') return 'heal';
  return a.type;
}

/** Shield button / key 1: raise (in the last moved direction) or lower. */
function shieldToggle(source) {
  const s = S();
  const me = meOf(s);
  if (!me?.alive || s.phase !== Phase.PLAYING) return;
  const pendingRaise = ctx.premove?.action?.type === 'shield' && ctx.premove.action.dir;
  if (me.shieldDir || pendingRaise) {
    if (pendingRaise && !me.shieldDir) ctx.premove = null; // cancel the queued raise
    else perform({ action: { type: 'shield', dir: null } }, source);
    ctx.skill = 'move';
    return render();
  }
  const blocker = skillBlocker(asIfReady(s), me.id, 'shield', now());
  if (blocker) return toast(blocker);
  // Raise facing the last move direction, and keep the 8-direction picker open to re-aim.
  perform({ action: { type: 'shield', dir: me.facing ?? [0, -1] }, keepAim: true }, source);
  ctx.skill = 'shield';
  render();
}

function selectSkill(skill) {
  if (skill === 'shield') return shieldToggle('buffer');
  const s = S();
  const me = meOf(s);
  if (!me?.alive || s?.phase !== Phase.PLAYING) return;
  if (ctx.skill === skill) ctx.skill = 'move'; // same key again → back to moving
  else {
    const blocker = skillBlocker(asIfReady(s), me.id, skill, now());
    if (blocker) return toast(blocker);
    ctx.skill = skill;
  }
  render();
}

function confirmHeal(source) {
  if (ctx.skill === 'heal') perform({ action: { type: 'heal' } }, source);
}

function cancelInput() {
  if (ctx.premove) ctx.premove = null;
  else if (!$('#panel').hidden) setPanel(false);
  else ctx.skill = 'move';
  render();
}

// Skill buttons
$('#skills').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-skill]');
  if (btn && !btn.disabled) selectSkill(btn.dataset.skill);
});
$('#confirm-heal').onclick = () => confirmHeal('buffer');

// Keyboard
setupKeyboard({
  enabled: () => app.state === 'game' && !audioDialog.open,
  onDirection: (vec) => {
    if (ctx.skill === 'heal') return;
    perform({ skill: ctx.skill, vec }, 'premove');
  },
  onHotkey: (n) => selectSkill(SKILL_KEYS[n]),
  onConfirm: () => confirmHeal('buffer'),
  onCancel: cancelInput,
});

// Thumbstick (drag anywhere on the arena)
const stick = setupStick($('#board-wrap'), {
  stick: $('#stick'),
  knob: $('#stick-knob'),
  enabled: () => app.state === 'game' && ctx.stickOn && Boolean(meOf(S())?.alive) && S().phase === Phase.PLAYING && ctx.skill !== 'heal',
  onAim: (aim) => {
    if (!aim) {
      ctx.aim = null;
    } else {
      const cmd = { skill: ctx.skill, vec: aim.dir.map((d) => d * aim.mag) };
      const r = resolve(asIfReady(S()), cmd);
      ctx.aim = { cmd, tile: r.tile ?? null };
    }
    render();
  },
  onRelease: (aim) => perform({ skill: ctx.skill, vec: aim.dir.map((d) => d * aim.mag) }, 'buffer'),
});

// Tapping a highlighted tile
$('#board').addEventListener('click', (e) => {
  if (stick.shouldSwallowClick()) return;
  const sq = e.target.closest('.sq.target');
  if (!sq || !ctx.session) return;
  perform({ skill: ctx.skill, to: [Number(sq.dataset.x), Number(sq.dataset.y)] }, 'premove');
});

// -------------------------------------------- Floating menu button (FAB) ---
// Tap: open/close the panel. Drag: move it; on release it snaps to the
// nearest corner of the board area, remembered per browser.

const fab = $('#fab');
const panel = $('#panel');
let fabCorner = ['tl', 'tr', 'bl', 'br'].includes(safeStorage('get', 'bd-fab')) ? safeStorage('get', 'bd-fab') : 'br';
let fabDrag = null;

function placeFab() {
  fab.dataset.corner = fabCorner;
  panel.dataset.corner = fabCorner;
  $('#settings-btn').dataset.corner = fabCorner; // in game the gear rides next to ☰
  document.body.dataset.corner = fabCorner; // …and the 💬 button next to the gear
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
  e.stopPropagation(); // don't start a thumbstick drag
  fabDrag = { x: e.clientX, y: e.clientY, moved: false, rect: fab.getBoundingClientRect() };
  fab.setPointerCapture(e.pointerId);
});
fab.addEventListener('pointermove', (e) => {
  if (!fabDrag) return;
  const dx = e.clientX - fabDrag.x;
  const dy = e.clientY - fabDrag.y;
  if (!fabDrag.moved && Math.hypot(dx, dy) < 6) return;
  fabDrag.moved = true;
  fab.classList.add('dragging');
  document.body.classList.add('fab-dragging');
  const { rect } = fabDrag;
  fab.style.left = `${clamp(rect.left + dx, 4, innerWidth - rect.width - 4)}px`;
  fab.style.top = `${clamp(rect.top + dy, 4, innerHeight - rect.height - 4)}px`;
});
function endFabDrag(cancelled) {
  if (!fabDrag) return;
  const { moved } = fabDrag;
  fabDrag = null;
  fab.classList.remove('dragging');
  document.body.classList.remove('fab-dragging');
  if (!moved) {
    if (!cancelled) setPanel(panel.hidden);
    return;
  }
  const r = fab.getBoundingClientRect();
  fabCorner = (r.top + r.height / 2 < innerHeight / 2 ? 't' : 'b') + (r.left + r.width / 2 < innerWidth / 2 ? 'l' : 'r');
  safeStorage('set', 'bd-fab', fabCorner);
  placeFab();
}
fab.addEventListener('pointerup', () => endFabDrag(false));
fab.addEventListener('pointercancel', () => endFabDrag(true));
fab.addEventListener('click', (e) => e.detail === 0 && setPanel(panel.hidden)); // keyboard activation
panel.addEventListener('pointerdown', (e) => e.stopPropagation());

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

// ----------------------------------------------------------- Clock loop ---
// Runs every frame while in a game: start countdown, real-time cooldown bar,
// shield badge. Re-renders only when something actually flips.

let rafId = 0;
let lastSig = null;
let lastCount = null;
function startClock() {
  stopClock();
  const tick = () => {
    rafId = requestAnimationFrame(tick);
    const s = S();
    if (!s || s.phase !== Phase.PLAYING) return;
    const t = now();

    // Countdown overlay + beeps
    const left = countdownLeft(s, t);
    const count = left > 0 ? Math.ceil(left / 1000) : 0;
    if (count !== lastCount) {
      const el = $('#countdown');
      if (count > 0) {
        el.hidden = false;
        el.textContent = String(count);
        el.classList.remove('go');
        void el.offsetWidth; // restart the CSS pop animation
        el.classList.add('pop');
        sfx.countdown();
      } else if (lastCount > 0) {
        el.textContent = 'FIGHT!';
        el.classList.add('go');
        sfx.go();
        const me = meOf(s);
        if (!isRealtime(s) && me && s.turnSeat === me.seat) setTimeout(sfx.yourTurn, 450);
        setTimeout(() => (el.hidden = true), 700);
      } else {
        el.hidden = true;
      }
      lastCount = count;
    }

    const me = meOf(s);
    const ready = isRealtime(s) ? updateCooldownHud(s) : null;
    const broken = updateShieldButton(s, me, t);
    const sig = `${count > 0}|${ready}|${broken}`;
    if (lastSig !== null && sig !== lastSig) {
      if (isRealtime(s) && ready && me?.alive && count === 0 && !ctx.premove) sfx.ready();
      render();
    }
    lastSig = sig;
    tryPremove();
  };
  rafId = requestAnimationFrame(tick);
}
function stopClock() {
  cancelAnimationFrame(rafId);
  lastSig = null;
  lastCount = null;
  $('#countdown').hidden = true;
}

/** Shield button: "Lower" while raised, a countdown badge while broken. Returns true if broken. */
function updateShieldButton(s, me, t) {
  const btn = document.querySelector('#skills [data-skill=shield]');
  const cd = me?.alive ? shieldCooldown(s, me.id, t) : null;
  btn.querySelector('.lbl').textContent = me?.shieldDir ? 'Lower' : 'Shield';
  const badge = btn.querySelector('.badge');
  badge.hidden = !cd;
  if (cd) badge.textContent = cd.turns ? String(cd.turns) : `${Math.ceil(cd.ms / 1000)}s`;
  btn.classList.toggle('broken', Boolean(cd));
  // Recharge badges (heal, horse)
  let sig = String(Boolean(cd));
  for (const skill of ['heal', 'horse']) {
    const rc = me?.alive ? skillCooldown(s, me.id, skill, t) : null;
    const b = document.querySelector(`#skills [data-skill=${skill}] .badge`);
    b.hidden = !rc;
    if (rc) b.textContent = rc.turns ? String(rc.turns) : `${Math.ceil(rc.ms / 1000)}s`;
    sig += `|${rc ? b.textContent : ''}`;
  }
  return sig;
}

/** Banner for real-time mode. Returns true when the player can act. */
function updateCooldownHud(s) {
  const me = meOf(s);
  const banner = $('#turn-banner');
  const fill = $('#cooldown-fill');
  if (!me?.alive) {
    $('#turn-text').textContent = 'Eliminated — spectating';
    fill.style.transform = 'scaleX(0)';
    banner.classList.remove('mine');
    return false;
  }
  const t = now();
  if (t < s.startsAt) {
    $('#turn-text').textContent = 'Get ready…';
    fill.style.transform = 'scaleX(0)';
    banner.classList.remove('mine');
    return false;
  }
  const left = cooldownLeft(s, me.id, t);
  const total = s.settings.cooldown * 1000;
  const ready = left <= 0;
  banner.classList.toggle('mine', ready);
  fill.style.transform = `scaleX(${ready ? 0 : Math.min(1, left / total)})`;
  $('#turn-text').textContent = ready ? 'Ready — act!' : `${me.healPending ? 'Healing' : 'Recovering'} ${(left / 1000).toFixed(1)}s`;
  return ready;
}

// ---------------------------------------------------- Action animation ---
// Every action replays for 0.2 s (fx.js). Turn-based: the next player waits
// for it to finish; real-time: nobody waits. The new state is already applied;
// tokens involved are hidden until the replay reaches them.

const animLeft = () => (ctx.anim ? Math.max(0, ctx.anim.start + ctx.anim.timing.duration - performance.now()) : 0);
const animAt = () => (ctx.anim ? performance.now() - ctx.anim.start : Infinity);

function maybeAnimate(prev, next) {
  const last = next?.lastAction;
  if (!prev || !last || prev.phase !== Phase.PLAYING) return;
  if (last.seq === prev.lastAction?.seq) return;
  ctx.anim?.handle.cancel(); // a newer action arrived: skip to it
  ensureGrid(boardSize(next));
  const meId = ctx.session.myId;
  const seq = last.seq;
  const handle = playAction({
    layer: fxLayer(),
    n: boardSize(next),
    last,
    prev,
    next,
    sfx,
    tokenFor: (p) => tokenEl(p, p.id === meId, false),
    onImpact: () => {
      playCombatSounds(prev, next);
      render();
    },
    onDone: () => {
      if (ctx.anim?.seq !== seq) return;
      ctx.anim = null;
      render();
    },
  });
  ctx.anim = { seq, start: performance.now(), timing: handle.timing, handle, prev, next };
  if (handle.timing.duration === 0) ctx.anim = null;
}

function fxLayer() {
  const board = $('#board');
  let layer = board.querySelector('.fx-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'fx-layer';
    board.append(layer);
  }
  return layer;
}

// ------------------------------------------------------ Screen effects ---
// Red edges when you're hurt (flash, then a steady glow by remaining health)
// and a grey veil while you're eliminated.

const HURT_LEVEL = { 3: 0, 2: 0.35, 1: 0.7, 0: 0 };
const vignette = $('#hurt-vignette');
let hurtUntil = 0; // while flashing, render() leaves the vignette alone
let hurtTimer = 0;
// Health the screen currently shows. A hit lowers it only at the moment of
// impact (hurtFlash, from the replay), so the red edges / grey veil never
// appear before the blow lands. Heals and new matches raise it right away.
let shownHp = null;
let pendingSince = 0;

function hurtFlash(hp) {
  shownHp = hp;
  pendingSince = 0;
  clearTimeout(hurtTimer);
  vignette.style.transition = 'opacity 0.1s ease-out';
  vignette.style.opacity = '1';
  hurtUntil = performance.now() + 100;
  hurtTimer = setTimeout(() => {
    vignette.style.transition = 'opacity 0.8s ease-out';
    vignette.style.opacity = String(HURT_LEVEL[hp] ?? 0);
  }, 100);
}

/** Keep the steady effects in line with the state (called from render). */
function syncScreenEffects(s) {
  const me = s && app.state === 'game' ? meOf(s) : null;
  const inMatch = Boolean(me && s.phase !== Phase.LOBBY);
  const hp = inMatch ? (me.alive ? me.hp : 0) : null;
  if (hp === null || shownHp === null || hp > shownHp) {
    shownHp = hp;
    pendingSince = 0;
  } else if (hp < shownHp) {
    // Damage not shown yet: wait for the impact (safety net after 1 s).
    pendingSince ||= performance.now();
    if (performance.now() - pendingSince > 1000) hurtFlash(hp);
  }
  document.body.classList.toggle('eliminated', inMatch && shownHp === 0);
  if (performance.now() < hurtUntil) return;
  const target = String(shownHp ? HURT_LEVEL[shownHp] ?? 0 : 0);
  if (vignette.style.opacity !== target) {
    vignette.style.transition = 'opacity 0.8s ease-out'; // e.g. a heal softens it
    vignette.style.opacity = target;
  }
}

// ------------------------------------------------------- Sound effects ---
// Derived from the difference between two consecutive states, so every
// player hears the same events no matter who caused them.

function playStateSounds(prev, next) {
  if (!prev || !next || !ctx.session) return;
  const myId = ctx.session.myId;
  const before = new Map(prev.players.map((p) => [p.id, p]));
  const after = new Map(next.players.map((p) => [p.id, p]));

  // Players joining / leaving
  const joined = next.players.some((p) => !before.has(p.id) && p.id !== myId);
  const left = prev.players.some((p) => !after.has(p.id) && p.id !== myId) ||
    next.players.some((p) => before.get(p.id)?.connected && !p.connected);
  if (joined) sfx.playerJoin();
  if (left) sfx.playerLeave();

  const animating = ctx.anim?.next === next;
  const delay = animating ? animLeft() : 0; // turn-based: wait for the replay to finish

  if (next.phase === Phase.PLAYING || (next.phase === Phase.OVER && prev.phase === Phase.PLAYING)) {
    // Hits/blocks/deaths: right away in real-time, at the moment of impact when animating.
    const combat = animating ? false : playCombatSounds(prev, next);
    if (prev.phase === Phase.PLAYING) playShieldSounds(prev, next);
    // A pending heal landed (start of that player's turn / end of their cooldown)
    const before_ = new Map(prev.players.map((p) => [p.id, p]));
    if (prev.phase === Phase.PLAYING && next.players.some((p) => p.alive && before_.get(p.id)?.alive && p.hp > before_.get(p.id).hp)) {
      setTimeout(sfx.heal, delay);
    }
    // Start of my turn (turn mode; the first turn is announced after the countdown)
    const me = after.get(myId);
    if (!isRealtime(next) && next.phase === Phase.PLAYING && prev.phase === Phase.PLAYING && me?.alive &&
        next.turnSeat === me.seat && prev.turnSeat !== me.seat) {
      setTimeout(sfx.yourTurn, delay || (combat ? 300 : 0));
    }
  }

  if (next.phase === Phase.OVER && prev.phase === Phase.PLAYING && after.has(myId)) {
    setTimeout(next.winnerId === myId ? sfx.victory : sfx.defeat, delay + 450);
    setTimeout(musicToDream, delay);
  }
}

/** Damage / death / shield-block sounds for the change prev → next. Returns true if any played. */
function playCombatSounds(prev, next) {
  if (prev.phase !== Phase.PLAYING) return false;
  const before = new Map(prev.players.map((p) => [p.id, p]));
  let died = false;
  let hurt = false;
  for (const p of next.players) {
    const b = before.get(p.id);
    if (!b || !p.connected) continue; // leaving isn't damage
    if (b.alive && !p.alive) died = true;
    else if (p.hp < b.hp) hurt = true;
  }
  if (died) sfx.death();
  else if (hurt) sfx.damage();
  // Music: dip into the dream theme when *you* get hit, drift into it when you die.
  const myId = ctx.session?.myId;
  const meBefore = before.get(myId);
  const meNow = next.players.find((p) => p.id === myId);
  if (meBefore?.alive && meNow && !meNow.alive) {
    musicToDream();
    hurtFlash(0);
  } else if (meBefore?.alive && meNow?.alive && meNow.hp < meBefore.hp) {
    musicHardDream();
    hurtFlash(meNow.hp);
  }
  const blocked = next.lastAction?.blocked && next.lastAction.seq !== prev.lastAction?.seq;
  if (blocked) sfx.block();
  return died || hurt || Boolean(blocked);
}

/** Raising / re-aiming / lowering a shield (not when it breaks or the bearer is hit). */
function playShieldSounds(prev, next) {
  const before = new Map(prev.players.map((p) => [p.id, p]));
  const newAction = next.lastAction && next.lastAction.seq !== prev.lastAction?.seq;
  for (const p of next.players) {
    const b = before.get(p.id);
    if (!b || !p.alive || !b.alive || p.hp < b.hp) continue;
    const was = b.shieldDir;
    const now_ = p.shieldDir;
    if (now_ && (!was || was[0] !== now_[0] || was[1] !== now_[1])) {
      sfx.shieldUp();
      ctx.shieldPop = { id: p.id, at: performance.now() };
    } else if (was && !now_ && !(newAction && next.lastAction.victimId === p.id)) {
      sfx.shieldDown();
    }
  }
}

// ----------------------------------------------------------- Rendering ---

const DIR_ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
const dirAngle = ([dx, dy]) => (Math.atan2(dx, -dy) * 180) / Math.PI;
const dirArrow = (d) => DIR_ARROWS[DIRS.findIndex((x) => x[0] === d[0] && x[1] === d[1])] ?? '';

// Roman helmet token (from SVG Repo, "roman helmet"). Coloured via CSS
// `color` (currentColor); the dark outline keeps it readable on any tile.
// It faces right; tokens facing left get mirrored (.face-left).
const HELMET_SVG = `
<svg viewBox="-1.5 -1.5 48 48" aria-hidden="true">
 <g fill="currentColor" stroke="#1a1410" stroke-width="1.6" stroke-linejoin="round" paint-order="stroke">
  <path d="M41.611,4.93C37.418,1.707,32.397,0,27.097,0C13.966,0,3.28,10.684,3.28,23.818c0,2.972,0.544,5.875,1.616,8.631 c0.087,0.229,0.265,0.187,0.358,0.156c0.233-0.073,9.577-3.727,9.577-3.727c0.141-0.054,0.214-0.214,0.157-0.357 c-0.58-1.494-0.876-3.078-0.877-4.705c0-7.16,5.825-12.984,12.985-12.984c2.893,0,5.626,0.927,7.907,2.684 c0.062,0.045,0.134,0.066,0.207,0.057c0.072-0.011,0.141-0.047,0.186-0.106l6.265-8.146c0.045-0.056,0.064-0.132,0.057-0.204 C41.708,5.041,41.668,4.975,41.611,4.93z"/>
  <path d="M24.682,12.367c-0.066-0.061-0.159-0.084-0.247-0.064c-2.575,0.596-4.908,2.065-6.569,4.138 c-0.061,0.077-0.075,0.176-0.045,0.266c0.034,0.09,0.109,0.161,0.203,0.178c0.833,0.183,1.668,0.557,2.485,1.112 c0.05,0.034,0.103,0.048,0.156,0.048c0.065,0,0.13-0.022,0.184-0.067c1.148-0.995,2.45-1.778,3.875-2.324 c0.126-0.047,0.197-0.178,0.174-0.31c-0.184-0.979-0.225-1.9-0.125-2.737C24.784,12.518,24.749,12.428,24.682,12.367z"/>
  <path d="M29.688,15.901c-6.447,0-11.694,4.732-11.694,10.552c0,2.589,0.573,5.127,1.575,6.967 c0.947,1.743-0.862,3.663-2.313,5.203c-0.993,1.054-1.778,1.887-1.617,2.574c0.069,0.301,0.306,0.528,0.703,0.68 c0.499,0.188,1.101,0.289,1.739,0.289c1.806,0,3.591-0.785,4.778-2.1c1.446-1.601,2.056-3.968,1.759-6.848 c-0.074-0.736,0.075-1.368,0.409-1.738c0.2-0.224,0.46-0.343,0.749-0.343c1.223,0,3.229,2.138,3.755,8.032 c0.347,3.869,3.854,5.829,10.425,5.829c0,0,0.528,0,0.629-0.309c0.145-0.443-0.395-0.936-1.777-2.11 c-1.319-1.122-3.313-2.817-3.209-3.806c0.023-0.236,0.181-0.432,0.479-0.593c1.021-0.56,1.601-1.188,1.709-1.885 c0.082-0.545-0.129-1.104-0.617-1.619c-0.306-0.319-1-0.783-1.877-1.373c-1.283-0.858-3.586-2.405-3.727-3.176h9.542 c0.073,0,0.142-0.027,0.196-0.079c0.051-0.054,0.079-0.124,0.079-0.196l-0.002-3.426C41.37,20.624,36.122,15.901,29.688,15.901z M24.979,28.792c-0.791,0-1.438-0.644-1.438-1.435s0.646-1.435,1.438-1.435s1.434,0.644,1.434,1.435S25.77,28.792,24.979,28.792z M37.807,28.506h-8.45c-0.665,0-1.207-0.514-1.207-1.147s0.542-1.147,1.207-1.147h8.45c0.665,0,1.204,0.515,1.204,1.147 C39.011,27.992,38.472,28.506,37.807,28.506z"/>
 </g>
</svg>`;

function showScreen(name) {
  document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('active', el.dataset.screen === name));
}

function render() {
  const s = S();
  if (!s) return;
  if (app.state === 'lobby') renderLobby(s);
  if (app.state === 'game') renderGame(s);
  syncScreenEffects(s);
  queueMicrotask(tryPremove);
}

const hearts = (hp) => '♥'.repeat(Math.max(0, hp)) + '♡'.repeat(Math.max(0, RULES.maxHp - hp));

function playerItem(p, { me, turn, inGame, lobby, hostId, broken, canRemoveBots } = {}) {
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
    p.bot ? (lobby && canRemoveBots ? 'bot' : `bot · ${p.difficulty ?? 'normal'}`) : '',
    p.id === me ? 'you' : '',
    inGame && p.shieldDir ? `🛡️${dirArrow(p.shieldDir)}` : '',
    inGame && broken ? 'shield broken' : '',
    inGame && p.healPending ? 'healing' : '',
    p.connected === false ? 'left' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  li.append(tag);
  if (lobby && p.bot && canRemoveBots) {
    const diff = document.createElement('button');
    diff.type = 'button';
    diff.className = 'bot-diff' + (p.difficulty === 'hard' ? ' hard' : '');
    diff.dataset.botDiff = p.id;
    diff.title = 'Bot difficulty (tap to change). Hard reacts twice as fast in real-time';
    diff.textContent = p.difficulty === 'hard' ? 'Hard' : 'Normal';
    li.append(diff);
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'remove-bot';
    rm.dataset.removeBot = p.id;
    rm.setAttribute('aria-label', `Remove ${p.name}`);
    rm.title = 'Remove bot';
    rm.textContent = '✕';
    li.append(rm);
  } else if (lobby && p.id !== hostId && !p.bot) {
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

  // Colour picker: taken colours are locked (shown with the owner's initial)
  const owners = colorOwners(s);
  $('#colors').replaceChildren(
    ...COLORS.map((c) => {
      const b = document.createElement('button');
      const owner = owners.get(c.id);
      const mine = owner === session.myId;
      b.className = 'swatch' + (mine ? ' mine' : '') + (owner && !mine ? ' taken' : '');
      b.dataset.color = c.id;
      b.style.setProperty('--c', c.hex);
      b.disabled = Boolean(owner && !mine);
      const who = owner ? playerById(s, owner)?.name : null;
      b.title = mine ? `${c.name} (yours)` : who ? `${c.name} — taken by ${who}` : c.name;
      b.setAttribute('aria-label', b.title);
      b.textContent = owner && !mine ? (who?.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase() : mine ? '✓' : ''; // skip emoji like 🤖
      return b;
    }),
  );

  // Players
  const list = $('#lobby-players');
  list.replaceChildren(...s.players.map((p) => playerItem(p, { me: session.myId, lobby: true, hostId: s.hostId, canRemoveBots: host })));
  $('#add-bot').hidden = !host;
  $('#add-bot').disabled = s.players.length >= RULES.maxPlayers;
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
      : 'Pick a colour and press Ready.';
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

/** Tiles to highlight for the selected skill: Map "x,y" -> { hit, blocked, shield, selected } */
function targetsFor(s, meId, skill) {
  let list = [];
  if (skill === 'move') list = moveTargets(s, meId);
  if (skill === 'spear') list = spearTargets(s, meId);
  if (skill === 'horse') list = horseTargets(s, meId);
  if (skill === 'bow') {
    for (const dir of DIRS) {
      const { path, victim } = arrowPath(s, meId, dir);
      for (const [x, y] of path) {
        const hit = victim?.pos[0] === x && victim?.pos[1] === y;
        list.push({ x, y, hit });
      }
    }
  }
  if (skill === 'shield') {
    const me = playerById(s, meId);
    const n = boardSize(s);
    for (const d of DIRS) {
      const x = me.pos[0] + d[0];
      const y = me.pos[1] + d[1];
      if (x >= 0 && y >= 0 && x < n && y < n) {
        list.push({ x, y, shield: true, selected: sameXY(me.shieldDir, d) });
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
  const t = now();
  const alive = s.phase === Phase.PLAYING && me?.alive;
  const turnP = currentPlayer(s);
  const actNow = canActNow(s, { skill: ctx.skill });
  const view = alive ? asIfReady(s) : s; // targets as if ready, so pre-moves can be aimed

  if (ctx.skill !== 'move' && ctx.skill !== 'shield' && (!alive || skillBlocker(view, meId, ctx.skill, t))) ctx.skill = 'move';
  if (ctx.skill === 'shield' && (!alive || (!me.shieldDir && !(ctx.premove?.action?.type === 'shield')) && skillBlocker(view, meId, 'shield', t))) {
    ctx.skill = 'move';
  }
  if (!alive) ctx.premove = null;

  // ---- Board ----
  ensureGrid(boardSize(s));
  const targets = alive ? targetsFor(view, meId, ctx.skill) : new Map();
  const last = s.lastAction;
  const replaying = Boolean(ctx.anim && ctx.anim.seq === last?.seq);
  const trail = new Set(replaying ? [] : (last?.path ?? []).map(([x, y]) => `${x},${y}`));
  const impact = !replaying && last?.hit ? `${last.hit[0]},${last.hit[1]}` : null;
  const elapsed = animAt();
  const hiddenIds = new Set();
  if (replaying) {
    if (elapsed < ctx.anim.timing.actorHiddenUntil) hiddenIds.add(last.by);
    if (elapsed < ctx.anim.timing.victimHiddenUntil) hiddenIds.add(last.victimId);
  }
  const premoveKey = ctx.premove?.tile ? `${ctx.premove.tile[0]},${ctx.premove.tile[1]}` : null;
  const aimKey = ctx.aim?.tile ? `${ctx.aim.tile[0]},${ctx.aim.tile[1]}` : null;
  const board = $('#board');
  board.dataset.skill = alive ? ctx.skill : '';
  board.classList.toggle('pending', Boolean(alive && !actNow));
  board.querySelectorAll('.sq .token').forEach((el) => el.remove());

  for (const sq of grid.cells) {
    const x = Number(sq.dataset.x);
    const y = Number(sq.dataset.y);
    const key = `${x},${y}`;
    let cls = 'sq' + ((x + y) % 2 ? ' dark' : '');
    if (trail.has(key)) cls += ` trail trail-${last.kind}`;
    if (impact === key) cls += last.blocked ? ' blocked' : ' impact';
    const tg = targets.get(key);
    if (tg) {
      cls += ' target';
      if (tg.hit) cls += tg.blocked ? ' hit blocked-hit' : ' hit';
      if (tg.shield) cls += ' shield-dir';
      if (tg.selected) cls += ' selected';
    }
    if (premoveKey === key) cls += ' premove';
    if (aimKey === key) cls += ' aim';
    sq.className = cls;
    sq.disabled = !tg;
  }
  for (const p of s.players) {
    if (!p.alive || !p.pos || hiddenIds.has(p.id)) continue;
    const cell = grid.cells[p.pos[1] * grid.n + p.pos[0]];
    const tok = tokenEl(p, p.id === meId, !realtime && turnP?.id === p.id);
    // Victim reappearing at the respawn tile right after the impact
    if (replaying && p.id === last.victimId && !last.blocked) popIn(tok, elapsed - ctx.anim.timing.victimHiddenUntil, 'respawn');
    if (ctx.shieldPop?.id === p.id) popIn(tok.querySelector('.shield'), performance.now() - ctx.shieldPop.at, 'raise');
    cell.append(tok);
  }

  // ---- HUD ----
  const banner = $('#turn-banner');
  $('#my-hp').textContent = me ? hearts(me.hp) : '';
  $('#my-hp').style.color = me?.color ?? '';
  if (realtime && s.phase === Phase.PLAYING) {
    updateCooldownHud(s);
  } else {
    $('#cooldown-fill').style.transform = 'scaleX(0)';
    const myTurn = alive && turnP?.id === meId;
    banner.classList.toggle('mine', Boolean(myTurn && t >= s.startsAt));
    $('#turn-text').textContent =
      s.phase === Phase.OVER ? 'Game over'
        : !me?.alive ? 'Eliminated — spectating'
          : t < s.startsAt ? 'Get ready…'
            : myTurn ? 'Your turn' : `${turnP?.name ?? '…'}'s turn`;
  }

  // ---- Skill bar ----
  for (const btn of document.querySelectorAll('#skills button')) {
    const skill = btn.dataset.skill;
    let blocker = alive ? skillBlocker(view, meId, skill, t) : 'Not in play';
    if (skill === 'shield' && me?.shieldDir) blocker = null; // can always lower
    btn.disabled = Boolean(blocker);
    btn.classList.toggle('selected', Boolean(alive) && ctx.skill === skill);
    btn.classList.toggle('active-shield', skill === 'shield' && Boolean(me?.shieldDir));
    const base = btn.title.split(' — ')[0];
    btn.title = blocker ? `${base} — ${blocker}` : base;
  }
  updateShieldButton(s, me, t);
  $('#action-hint').textContent = hintFor(s, me, alive, actNow);
  $('#confirm-heal').hidden = !(alive && ctx.skill === 'heal');

  // ---- Panel (only when open) ----
  if (!panel.hidden) {
    $('#game-code').textContent = session.roomCode;
    $('#mode-tag').textContent = realtime ? `Real-time · ${s.settings.cooldown}s` : 'Turn-based';
    $('#game-players').replaceChildren(
      ...s.players.map((p) =>
        playerItem(p, {
          me: meId, inGame: true, hostId: s.hostId,
          broken: p.alive && Boolean(shieldCooldown(s, p.id, t)),
          turn: !realtime && p.seat === s.turnSeat && s.phase === Phase.PLAYING,
        }),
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
  const over = s.phase === Phase.OVER && !ctx.anim; // let the final blow play out first
  $('#over').hidden = !over;
  if (over) {
    const winner = playerById(s, s.winnerId);
    $('#over-title').textContent = !winner ? 'Nobody survived' : winner.id === meId ? 'You are the champion! 🏆' : `${winner.name} is the champion`;
    $('#restart').hidden = !session.isHost;
    $('#over-hint').textContent = session.isHost ? '' : 'Waiting for the host…';
  }
}

function hintFor(s, me, alive, actNow) {
  if (s.phase !== Phase.PLAYING) return '';
  if (!me?.alive) return 'You were eliminated. Watch the fight!';
  if (ctx.premove) return `Pre-move queued: ${ctx.premove.label}. Esc to cancel.`;
  const later = actNow ? '' : ' (queues a pre-move)';
  switch (ctx.skill) {
    case 'move':
      return `${me.shieldDir ? 'Shield up: move 1' : 'Move up to 2'} — tap, drag or WASD${later}. 1–5 for skills.`;
    case 'shield':
      return 'Shield up. Tap/drag/WASD to re-aim, or 1 to lower.';
    case 'bow':
      return `Pick a direction to shoot${later}. 2 again to cancel.`;
    case 'spear':
      return `Pick an enemy within ${RULES.spearRange}${later}. 3 again to cancel.`;
    case 'horse':
      return `Charge up to ${RULES.horseRange} in a line${later}. 4 again to cancel.`;
    case 'heal':
      return isRealtime(s)
        ? `+1♥ when you're ready again (${s.settings.cooldown}s), then recharges for ${healCooldownTurns((me.healsUsed ?? 0) + 1) + 1} cooldowns (longer each time). Enter to confirm, 5 to cancel.`
        : `Uses this turn; +1♥ when your next turn starts, then ${healCooldownTurns((me.healsUsed ?? 0) + 1)} turns to recharge (longer each time). Enter to confirm, 5 to cancel.`;
  }
  return '';
}

/** Helmets look left or right; a straight up/down move keeps the last side. */
const lastSide = new Map(); // playerId → -1 | 1
function facesLeft(p) {
  const dx = p.facing?.[0] ?? 0;
  if (dx) lastSide.set(p.id, Math.sign(dx));
  return (lastSide.get(p.id) ?? 1) < 0;
}

function tokenEl(p, isMe, isTurn) {
  const el = document.createElement('span');
  el.className = 'token' + (isMe ? ' mine' : '') + (isTurn ? ' turn' : '') + (p.healPending ? ' healing' : '');
  el.style.color = p.color;
  el.innerHTML = HELMET_SVG;
  if (facesLeft(p)) el.classList.add('face-left');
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

/** CSS pop animation that survives re-renders: resumes `elapsed` ms in, stops after 400 ms. */
function popIn(el, elapsed, cls) {
  if (!el || elapsed > 400) return;
  el.classList.add(cls);
  el.style.animationDelay = `${-Math.max(0, elapsed)}ms`;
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
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function safeStorage(op, key, value) {
  try {
    return op === 'get' ? localStorage.getItem(key) : localStorage.setItem(key, value);
  } catch {
    return null;
  }
}

// Debugging in the console: bd.app.state, bd.ctx.session.state
window.bd = { app, ctx, perform, resolve, sfx, music: musicDebug };

document.getElementById('version').textContent = `v${VERSION}`;
