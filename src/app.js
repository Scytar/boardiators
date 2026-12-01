// UI + app-level state machine. This file wires things together:
//   - StateMachine decides which screen is active and which events are valid,
//   - session.js talks to the network,
//   - game.js owns the room rules (players, health, winner),
//   - arena/ runs the side-view fight: sim.js (physics + each fighter's state
//     machine), match.js (sync), input.js (keys/touch), render.js (canvas),
//   - sfx.js / music.js play sounds, triggered by changes in the state.

import { StateMachine } from './fsm.js';
import { hostSession, joinSession } from './session.js';
import { makeRoomCode } from './net.js';
import { sfx, unlockAudio, audioUnlocked, onAudioUnlock, setSfxVolume, setSfxMuted, sfxVolume, isSfxMuted } from './sfx.js';
import { VERSION } from './version.js';
import { startMusic, setMusicVolume, setMusicMuted, musicVolume, isMusicMuted, musicHardDream, musicToDream, musicToMain, musicDebug } from './music.js';
import { RULES, COLORS, Phase, playerById, notReady, colorOwners, countdownLeft, mapName } from './game.js';
import { MAPS, MAP_IDS } from './arena/maps.js';
import { startMatch } from './arena/match.js';
import { createInput } from './arena/input.js';
import { createRenderer } from './arena/render.js';
import { MP, chargedSections } from './arena/sim.js';
import { TUNABLES, sanitizeTuning, tuningCount } from './arena/tuning.js';

const $ = (sel) => document.querySelector(sel);

const params = new URLSearchParams(location.search);
$('#name').value = safeStorage('get', 'bd-name') ?? '';
$('#name').addEventListener('input', () => safeStorage('set', 'bd-name', $('#name').value.trim().slice(0, 16)));
$('#join-code').value = (params.get('room') ?? '').toUpperCase();
$('#local-mode').checked = params.has('local');

// ------------------------------------------------------------- Context ---

const storedTouch = safeStorage('get', 'bd-touch');
const ctx = {
  session: null,
  attempt: 0, // increments per connection attempt so a cancelled one can't sneak back in
  prev: null, // previous game state, for sound effects
  match: null, // the running arena (arena/match.js) while in a game
  overAt: 0, // when the match ended (the result card waits a moment)
  chat: { session: null, seen: 0, heard: 0, open: false }, // seen = read up to seq; heard = sound played up to seq
  touchOn: storedTouch === null ? matchMedia('(pointer: coarse)').matches : storedTouch === '1',
};

// ------------------------------------------------------- State machine ---
//
//   menu ──CREATE/JOIN──▶ connecting ──CONNECTED──▶ lobby ──GAME_STARTED──▶ game
//    ▲                      │ FAILED → error          ▲                      │
//    │                      │ CANCEL → menu           └────BACK_TO_LOBBY─────┘
//    └──────────── LEAVE / DISCONNECTED (from lobby or game) → menu / error
//
// (Each fighter inside the match has its own state machine: arena/sim.js.)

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
        showScreen('game');
        document.body.classList.add('in-game');
        placeChat('game');
        setPanel(false);
        input.reset();
        c.match = startMatch({ session: c.session, input });
        c.overAt = c.session.state.phase === Phase.OVER ? performance.now() : 0;
        fighterStates.clear();
        frozeFor.clear();
        spunFor.clear();
        render();
        startLoop();
      },
      exit: (c) => {
        stopLoop();
        c.match?.stop();
        c.match = null;
        clearTimeout(hurtTimer);
        hurtUntil = 0;
        shownHp = null;
        document.body.classList.remove('eliminated');
        vignette.style.opacity = '0';
        vignette.classList.remove('pulse');
        document.body.classList.remove('in-game');
        setPanel(false);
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
    ctx.match?.onState(state); // knockback for my fighter / my bots
    playStateSounds(ctx.prev, state);
    if (state.phase === Phase.OVER && ctx.prev?.phase !== Phase.OVER) ctx.overAt = performance.now();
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
const S = () => ctx.session?.state;
const meOf = (s) => (s && ctx.session ? playerById(s, ctx.session.myId) : null);
const now = () => ctx.session?.now() ?? Date.now();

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
  chatInput.value = '';
  if (text) dispatch({ type: 'chat', text });
  else if (chatWhere === 'game') setChatOpen(false); // Enter on an empty message closes the chat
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
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') || audioDialog.open || $('#debug-dialog').open) return;
  if (e.key.toLowerCase() === 't' || e.key === 'Enter') {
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

// -------------------------------------------- Floating menu button (FAB) ---
// Tap: open/close the panel. Drag: move it; on release it snaps to the
// nearest corner of the screen, remembered per browser.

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

// Settings (host only). The slider updates its label live and sends on release.
const mapSelect = $('#map-select');
for (const id of MAP_IDS) mapSelect.append(new Option(MAPS[id].name, id));
mapSelect.addEventListener('change', () => dispatch({ type: 'settings', patch: { map: mapSelect.value } }));
const hpInput = $('#hp-input');
Object.assign(hpInput, { min: RULES.hpMin, max: RULES.hpMax });
const fmtHp = (v) => `${v} ♥`;
hpInput.addEventListener('input', () => ($('#hp-val').textContent = fmtHp(hpInput.value)));
hpInput.addEventListener('change', () => dispatch({ type: 'settings', patch: { maxHp: Number(hpInput.value) } }));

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

// ================================================================ ARENA ===

// Input is created once; it only listens while a match is on screen and
// you're not typing (chat, dialogs).
const input = createInput({
  enabled: () => {
    if (app.state !== 'game' || audioDialog.open || ctx.chat.open) return false;
    const el = document.activeElement;
    return !(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'));
  },
  stickZone: $('[data-screen=game]'),
  stick: $('#stick'),
  knob: $('#stick-knob'),
  buttons: $('#touch-buttons'),
});
const renderer = createRenderer($('#arena'));

// Touch controls: on by default on touch screens; toggle in the ☰ panel.
function applyTouchPref() {
  document.body.classList.toggle('touch-on', ctx.touchOn);
  $('#opt-touch').checked = ctx.touchOn;
}
$('#opt-touch').onchange = (e) => {
  ctx.touchOn = e.target.checked;
  safeStorage('set', 'bd-touch', ctx.touchOn ? '1' : '0');
  applyTouchPref();
};
addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' && !ctx.touchOn && safeStorage('get', 'bd-touch') === null) {
    ctx.touchOn = true; // first touch on a device we guessed wrong about
    applyTouchPref();
  }
}, { capture: true });
applyTouchPref();

// ----------------------------------------------------------- Game loop ---
// Every frame: advance the simulation, draw, run the countdown. A slow
// timer keeps the simulation going when the tab is in the background
// (browsers pause animation frames there; the host still has to referee).

let rafId = 0;
let bgTimer = 0;
let lastCount = null;
const fighterStates = new Map(); // id → last seen state, for action sounds

function startLoop() {
  stopLoop();
  const frame = () => {
    rafId = requestAnimationFrame(frame);
    tickArena(true);
  };
  rafId = requestAnimationFrame(frame);
  bgTimer = setInterval(() => document.hidden && tickArena(false), 50);
}
function stopLoop() {
  cancelAnimationFrame(rafId);
  clearInterval(bgTimer);
  lastCount = null;
  $('#countdown').hidden = true;
}

function tickArena(draw) {
  const s = S();
  const m = ctx.match;
  if (!s || !m) return;
  m.pump();
  if (!draw) return;
  const myId = ctx.session.myId;
  const maxHp = s.settings.maxHp;
  const view = m.view();
  const fighters = [];
  for (const v of view) {
    const p = playerById(s, v.id);
    if (!p?.alive) continue;
    fighters.push({ f: v.f, player: { ...p, maxHp }, me: v.id === myId, say: balloonFor(s, p.id) });
    actionSounds(v.id, v.f);
  }
  renderer.draw({ fighters, follow: m.me() });
  placeArenaFx();
  updateMpBar(m.me(), playerById(s, myId));
  updateCountdown(s);
  if (s.phase === Phase.OVER && ctx.overAt && performance.now() - ctx.overAt > 900 && $('#over').hidden) render();
}

/** Your MP bar: dark blue = MP, lighter blue = the part being charged. Only you see it. */
let mpShown = '';
let lastChargeLv = 0;
function updateMpBar(f, me) {
  const show = Boolean(f && me?.alive && f.state !== 'fallen');
  const el = $('#mp');
  if (el.hidden === show) el.hidden = !show;
  if (!show) return;
  const mp = f.mp;
  const ch = f.charging ? f.charge : 0;
  const key = `${mp.toFixed(1)}|${ch.toFixed(1)}`;
  if (key !== mpShown) {
    mpShown = key;
    $('#mp-fill').style.width = `${mp}%`;
    const c = $('#mp-charge').style;
    c.width = `${ch}%`; // fills from the left of the bar
  }
  // a ping each time another section is fully charged
  const lv = f.charging ? chargedSections(ch) : 0; // (a section counts from 95%)
  if (lv > lastChargeLv) sfx.charged(lv);
  lastChargeLv = lv;
}

/** Chat balloon: the player's latest message, shown for a few seconds (longer for longer ones). */
function balloonFor(s, id) {
  const t = now();
  for (let i = s.chat.length - 1; i >= 0; i--) {
    const m = s.chat[i];
    const age = t - m.at;
    if (age > 8000) break; // older ones are all gone
    if (m.by === id) return age < 2500 + m.text.length * 60 ? m.text : null;
  }
  return null;
}

/** A sound when a fighter starts jumping, dashing, swinging or taunting. */
const spunFor = new Map(); // fighter id → spId whose spin sound has played
const frozeFor = new Map(); // fighter id → spId whose freeze sound has played
function actionSounds(id, f) {
  const sp = f.spId ?? 0;
  if (sp > (frozeFor.get(id) ?? sp)) sfx.freeze(); // a special (or the sweep strike's leap) froze time
  frozeFor.set(id, sp);
  if (f.state === 'special' && !(f.freeze > 0) && spunFor.get(id) !== f.spId) {
    spunFor.set(id, f.spId);
    sfx.spin();
  }
  if (f.state === 'plunging' && f.vy > 0 && spunFor.get(id) !== f.spId) {
    spunFor.set(id, f.spId);
    sfx.plunge();
  }
  const was = fighterStates.get(id);
  fighterStates.set(id, f.state);
  if (!was || was === f.state) return;
  if (f.state === 'jumping' && f.vy < -200 && was !== 'hit-recovery') sfx.jump();
  else if (f.state === 'dashing' || f.state === 'jump-dashing') sfx.dash();
  else if (f.state === 'attacking') sfx.swing();
  else if (f.state === 'jump-attacking') sfx.swing(1);
  else if (f.state === 'dash-attacking') sfx.swing(2);
  else if (f.state === 'sweeping') sfx.sweep();
  else if (f.state === 'summoning') sfx.chariot();
  else if (f.state === 'stuck') sfx.impact();
  else if (f.state === 'knocked-down' && was !== 'knocked-down') sfx.thud();
  else if (f.state === 'hit-recovery' && f.heavy) sfx.mpBreak();
  else if (f.state === 'taunting') sfx.taunt();
}

function updateCountdown(s) {
  const left = countdownLeft(s, now());
  const count = left > 0 ? Math.ceil(left / 1000) : 0;
  if (count === lastCount) return;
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
    setTimeout(() => (el.hidden = true), 700);
  } else {
    el.hidden = true;
  }
  lastCount = count;
}

// ------------------------------------------------------ Screen effects ---
// Red edges when you're hurt (flash, then a glow that gets stronger the less
// health you have) and a grey veil while you're eliminated. Both cover only
// the arena itself (#arena-fx is kept on top of the drawn world, see tickArena).

// By the share of health left: glow strength and how long the music stays in
// the dream version after a hit (Infinity = for as long as you stay that low).
const HURT_TIERS = [
  { upTo: 0.2, glow: 'pulse', hold: Infinity }, // pulses between 80% and 100%
  { upTo: 0.45, glow: 0.6, hold: 3 },
  { upTo: 0.7, glow: 0.3, hold: 1 },
  { upTo: 1, glow: 0, hold: 1 },
];
/** 3 = critical (≤20%) … 0 = barely scratched (>70%). */
const hurtTier = (hp, maxHp) => {
  const i = HURT_TIERS.findIndex((t) => hp / maxHp <= t.upTo + 1e-9);
  return i < 0 ? 0 : HURT_TIERS.length - 1 - i;
};
const tierInfo = (tier) => HURT_TIERS[HURT_TIERS.length - 1 - tier];

const vignette = $('#hurt-vignette');
let hurtUntil = 0; // while flashing, render() leaves the vignette alone
let hurtTimer = 0;
let shownHp = null; // health the screen currently shows

function setGlow(glow, fade) {
  vignette.style.transition = `opacity ${fade}s ease-out`;
  vignette.classList.toggle('pulse', glow === 'pulse');
  const op = glow === 'pulse' ? '0.9' : String(glow);
  if (vignette.style.opacity !== op) vignette.style.opacity = op;
}

function hurtFlash(hp, maxHp) {
  shownHp = hp;
  clearTimeout(hurtTimer);
  vignette.classList.remove('pulse');
  vignette.style.transition = 'opacity 0.1s ease-out';
  vignette.style.opacity = '1';
  hurtUntil = performance.now() + 100;
  hurtTimer = setTimeout(() => setGlow(hp > 0 ? tierInfo(hurtTier(hp, maxHp)).glow : 0, 0.8), 100);
}

/** Keep the steady effects in line with the state (called from render). */
function syncScreenEffects(s) {
  const me = s && app.state === 'game' ? meOf(s) : null;
  const inMatch = Boolean(me && s.phase !== Phase.LOBBY);
  const hp = inMatch ? (me.alive ? me.hp : 0) : null;
  if (hp === null || shownHp === null || hp > shownHp) shownHp = hp;
  document.body.classList.toggle('eliminated', inMatch && shownHp === 0);
  if (performance.now() < hurtUntil) return;
  setGlow(shownHp ? tierInfo(hurtTier(shownHp, s.settings.maxHp)).glow : 0, 0.8);
}

/** Keep #arena-fx exactly over the drawn arena (not the letterbox around it). */
let fxRect = '';
function placeArenaFx() {
  const r = renderer.worldRect();
  const c = $('#arena');
  const key = `${c.offsetLeft + r.x},${c.offsetTop + r.y},${r.w},${r.h}`;
  if (key === fxRect) return;
  fxRect = key;
  const fx = $('#arena-fx').style;
  fx.left = `${c.offsetLeft + r.x}px`;
  fx.top = `${c.offsetTop + r.y}px`;
  fx.width = `${r.w}px`;
  fx.height = `${r.h}px`;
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

  if (prev.phase === Phase.PLAYING && next.phase !== Phase.LOBBY) playCombatSounds(prev, next);

  if (next.phase === Phase.OVER && prev.phase === Phase.PLAYING && after.has(myId)) {
    setTimeout(next.winnerId === myId ? sfx.victory : sfx.defeat, 600);
    musicToDream();
  }
}

/** Hit / death sounds, the music dip and the red edges when *you* get hit. */
function playCombatSounds(prev, next) {
  const before = new Map(prev.players.map((p) => [p.id, p]));
  let died = false;
  let hurt = false;
  for (const p of next.players) {
    const b = before.get(p.id);
    if (!b || !p.connected) continue; // leaving isn't damage
    if (b.alive && !p.alive) died = true;
    else if (p.hp < b.hp) hurt = true;
  }
  const myId = ctx.session?.myId;
  const maxHp = next.settings.maxHp;
  const meBefore = before.get(myId);
  const meNow = next.players.find((p) => p.id === myId);
  const meHurt = meBefore?.alive && meNow?.alive && meNow.hp < meBefore.hp;
  const tier = meHurt ? hurtTier(meNow.hp, maxHp) : 0;
  if (died) sfx.death();
  else if (hurt) sfx.damage(tier); // the lower your health, the heavier your hits sound
  if (meBefore?.alive && meNow && !meNow.alive) {
    musicToDream();
    hurtFlash(0, maxHp);
  } else if (meHurt) {
    musicHardDream(tierInfo(tier).hold);
    hurtFlash(meNow.hp, maxHp);
  }
}

// ----------------------------------------------------------- Rendering ---

function showScreen(name) {
  document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('active', el.dataset.screen === name));
  queueMicrotask(() => updateDebugUi(S())); // (later: the first screen shows while this module is still loading)
}

function render() {
  const s = S();
  updateDebugUi(s);
  if (!s) return;
  if (app.state === 'lobby') renderLobby(s);
  if (app.state === 'game') renderGame(s);
  syncScreenEffects(s);
}

const hearts = (hp, max) => '♥'.repeat(Math.max(0, hp)) + '♡'.repeat(Math.max(0, max - hp));

function playerItem(p, { me, inGame, lobby, hostId, canRemoveBots, maxHp } = {}) {
  const li = document.createElement('li');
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
    hp.textContent = hearts(p.hp, maxHp);
    hp.setAttribute('aria-label', `${p.hp} of ${maxHp} health`);
    li.append(hp);
  }
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = [
    p.id === hostId ? 'host' : '',
    p.bot ? (lobby && canRemoveBots ? 'bot' : `bot · ${p.difficulty ?? 'normal'}`) : '',
    p.id === me ? 'you' : '',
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
    diff.title = 'Bot difficulty (tap to change). Hard reacts faster and dodges';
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
  $('#lobby-code').textContent = session.roomCode;

  // Settings
  mapSelect.disabled = !host;
  if (document.activeElement !== mapSelect) mapSelect.value = s.settings.map;
  hpInput.disabled = !host;
  if (document.activeElement !== hpInput) {
    hpInput.value = s.settings.maxHp;
    $('#hp-val').textContent = fmtHp(s.settings.maxHp);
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
      ? `Share the code or add a bot. Need at least ${RULES.minPlayers} players.`
      : waiting.length
        ? `Waiting for ${waiting.map((p) => p.name).join(', ')} to be ready…`
        : 'Everyone is ready!'
    : me?.ready
      ? 'Waiting for the host to start…'
      : 'Pick a colour and press Ready.';
}

function renderGame(s) {
  const { session } = ctx;
  const meId = session.myId;
  const me = playerById(s, meId);
  const maxHp = s.settings.maxHp;
  $('#mode-tag').textContent = mapName(s);

  // Top HUD: everyone's health
  $('#hud').replaceChildren(
    ...s.players.map((p) => {
      const el = document.createElement('span');
      el.className = 'hud-chip' + (p.alive ? '' : ' dead') + (p.id === meId ? ' me' : '');
      el.style.setProperty('--c', p.color);
      const nm = document.createElement('b');
      nm.textContent = p.name;
      const hp = document.createElement('i');
      hp.textContent = hearts(p.hp, maxHp);
      el.append(nm, hp);
      return el;
    }),
  );
  $('#spectate').hidden = !(s.phase === Phase.PLAYING && me && !me.alive);

  // Panel (only when open)
  if (!panel.hidden) {
    $('#game-code').textContent = session.roomCode;
    $('#game-players').replaceChildren(...s.players.map((p) => playerItem(p, { me: meId, inGame: true, hostId: s.hostId, maxHp })));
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

  // Game over: let the final blow land first
  const over = s.phase === Phase.OVER && performance.now() - ctx.overAt > 900;
  $('#over').hidden = !over;
  if (over) {
    const winner = playerById(s, s.winnerId);
    $('#over-title').textContent = !winner ? 'Nobody survived' : winner.id === meId ? 'You are the champion! 🏆' : `${winner.name} is the champion`;
    $('#restart').hidden = !session.isHost;
    $('#over-hint').textContent = session.isHost ? '' : 'Waiting for the host…';
  }
}

// ------------------------------------------------------------- Helpers ---

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

let toastTimer;
// ------------------------------------------------------------ Debug mode ---
// The host types ↑ ↑ ↓ ↓ ← → ← → attack taunt (WASD works too: W W S S A D A D J K)
// to unlock a 🛠 button that edits every gameplay value (arena/tuning.js). The
// values go into the room state and every browser uses them from the next
// match on; meanwhile everyone sees a warning.

const KONAMI = 'UUDDLRLRAT';
const KEY_TOKEN = { ArrowUp: 'U', KeyW: 'U', ArrowDown: 'D', KeyS: 'D', ArrowLeft: 'L', KeyA: 'L', ArrowRight: 'R', KeyD: 'R', KeyJ: 'A', KeyK: 'T' };
var konamiKeys = ''; // (var: render() may run before this line on startup)
var debugUnlocked = false;
const debugDialog = $('#debug-dialog');

addEventListener(
  'keydown',
  (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement;
    if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
    const tok = KEY_TOKEN[e.code];
    if (!tok || !ctx.session?.isHost) return;
    konamiKeys = (konamiKeys + tok).slice(-KONAMI.length);
    if (konamiKeys !== KONAMI) return;
    konamiKeys = '';
    debugUnlocked = true;
    sfx.charged(3);
    toast('🛠 Debug mode unlocked');
    updateDebugUi(S());
  },
  { capture: true },
);

const fmt = (v) => String(Number(v.toPrecision(6)));

function updateDebugUi(s) {
  const inRoom = Boolean(s && ctx.session && app.state !== 'title');
  $('#debug-btn').hidden = !(debugUnlocked && inRoom && ctx.session.isHost);
  if (!$('#debug-btn').hidden) $('#debug-btn').title = `Debug: gameplay values${tuningCount(s.tuning) ? ` (${tuningCount(s.tuning)} changed)` : ''}`;
  // the warnings, for everyone
  const playing = inRoom && app.state === 'game' ? tuningCount(s.matchTuning) : 0;
  const banner = $('#debug-banner');
  banner.hidden = !playing;
  if (playing) banner.textContent = `⚠ DEBUG MODE · ${playing} custom gameplay value${playing > 1 ? 's' : ''}`;
  const next = inRoom ? tuningCount(s.tuning) : 0;
  const notice = $('#debug-notice');
  notice.hidden = !next;
  if (next) notice.textContent = `⚠ Debug mode: the next match uses ${next} custom gameplay value${next > 1 ? 's' : ''} set by the host.`;
}

/** Builds the editor from the tunables, filled with the room's current values. */
function buildDebugFields(values) {
  const box = $('#debug-fields');
  box.textContent = '';
  const groups = new Map();
  for (const t of TUNABLES) {
    if (!groups.has(t.group)) groups.set(t.group, []);
    groups.get(t.group).push(t);
  }
  for (const [name, items] of groups) {
    const det = document.createElement('details');
    const sum = document.createElement('summary');
    sum.textContent = name;
    const n = document.createElement('span');
    n.className = 'n';
    sum.append(n);
    det.append(sum);
    for (const t of items) {
      const row = document.createElement('label');
      row.className = 'tune-row';
      const lab = document.createElement('span');
      lab.textContent = t.label;
      const unit = document.createElement('small');
      unit.textContent = t.unit;
      lab.append(unit);
      const inp = document.createElement('input');
      Object.assign(inp, { type: 'number', min: t.min, max: t.max, step: 'any', inputMode: 'decimal' });
      inp.dataset.path = t.path;
      inp.placeholder = fmt(t.def);
      inp.value = fmt(t.path in values ? values[t.path] : t.def);
      inp.title = `Default ${fmt(t.def)} · ${t.min}–${t.max}`;
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'ghost';
      reset.textContent = '↺';
      reset.title = `Back to ${fmt(t.def)}`;
      reset.addEventListener('click', (e) => {
        e.preventDefault();
        inp.value = fmt(t.def);
        markDebugChanges();
      });
      inp.addEventListener('input', markDebugChanges);
      row.append(lab, inp, reset);
      det.append(row);
    }
    box.append(det);
  }
  markDebugChanges(true);
}

function debugValues() {
  const out = {};
  for (const inp of $('#debug-fields').querySelectorAll('input[data-path]')) if (inp.value !== '') out[inp.dataset.path] = Number(inp.value);
  return sanitizeTuning(out);
}

function markDebugChanges(openChanged = false) {
  const v = debugValues();
  for (const det of $('#debug-fields').querySelectorAll('details')) {
    let n = 0;
    for (const inp of det.querySelectorAll('input[data-path]')) {
      const changed = inp.dataset.path in v;
      inp.closest('.tune-row').classList.toggle('changed', changed);
      n += changed;
    }
    det.querySelector('.n').textContent = n ? `${n} changed` : '';
    if (openChanged === true && n) det.open = true;
  }
}

$('#debug-btn').addEventListener('click', () => {
  const s = S();
  if (!s || !ctx.session?.isHost) return;
  buildDebugFields(s.tuning ?? {});
  debugDialog.showModal();
});
$('#debug-reset').addEventListener('click', () => {
  for (const inp of $('#debug-fields').querySelectorAll('input[data-path]')) inp.value = inp.placeholder;
  markDebugChanges();
});
$('#debug-apply').addEventListener('click', () => {
  const values = debugValues();
  dispatch({ type: 'tuning', values });
  debugDialog.close();
  const n = tuningCount(values);
  toast(n ? `🛠 ${n} value${n > 1 ? 's' : ''} changed — from the next match` : '🛠 Normal values — from the next match');
});
debugDialog.addEventListener('click', (e) => {
  if (e.target === debugDialog) debugDialog.close();
});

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

// Debugging in the console: bd.app.state, bd.ctx.session.state, bd.match().view()
window.bd = { app, ctx, sfx, music: musicDebug, match: () => ctx.match };

document.getElementById('version').textContent = `v${VERSION}`;
