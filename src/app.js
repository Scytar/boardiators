// UI + app-level state machine. This file wires things together:
//   - StateMachine decides which screen is active and which events are valid,
//   - session.js talks to the network,
//   - game.js owns the room rules (players, health, winner),
//   - arena/ runs the side-view fight: sim.js (physics + each fighter's state
//     machine), netmatch.js (prediction), input.js (keys/touch), render.js (canvas),
//   - sfx.js / music.js play sounds, triggered by changes in the state.

import { StateMachine } from './fsm.js';
import { connect, wsTransport } from './session.js';
import { loopbackTransport } from './loopback.js';
import { createAccount, apiBase } from './account.js';
import { createSocial } from './social.js';
import { createSocialUi } from './social-ui.js';
import { serverUrl } from './server-config.js';
import { describeConnection } from './netmonitor.js';
import { createFpsMeter } from './fpsmeter.js';
import { sfx, unlockAudio, audioUnlocked, onAudioUnlock, setSfxVolume, setSfxMuted, sfxVolume, isSfxMuted } from './sfx.js';
import { VERSION } from './version.js';
import { bootAssets, preloadAll, preloadMatch } from './preload.js';
import { startMusic, setMusicVolume, setMusicMuted, musicVolume, isMusicMuted, musicHardDream, musicToDream, musicToMain, musicDebug } from './music.js';
import { heartsOf, buildStats, STAT_DEFS, BOT_HP } from './arena/stats.js';
import { XP, loadProfile, saveProfile, addXp, movePoint, levelOf, pointsForLevel, pointsSpent, sanitizePoints } from './arena/progression.js';
import { renderSheet, endSellMode } from './sheet.js';
import { renderRefine, clearFodder } from './refine-ui.js';
import { EXPEDITIONS } from './arena/expeditions.js';
import { itemName, MATERIALS } from './arena/items.js';
import { renderExpeditions, tickTimers } from './expedition-ui.js';
import { RULES, COLORS, Phase, TEAMS, allies, capacityFor, isClash, teamCount, won, playerById, entityById, notReady, colorOwners, countdownLeft, mapName, minPlayersFor } from './game.js';
import { MISSIONS, MISSION_IDS, DIFFICULTIES, DIFFICULTY_IDS, GATHER_MS, stageOf, stageCount, isBossStage, lockedReason, missionLocked, difficultyLocked, missionReward } from './arena/campaign.js';
import { MAPS, MAP_IDS } from './arena/maps.js';
import { startNetMatch } from './arena/netmatch.js';
import { createInput } from './arena/input.js';
import { createRenderer } from './arena/render.js';
import { MP, chargedSections } from './arena/sim.js';
import { WEAPONS, WEAPON_IDS } from './arena/weapons.js';
import { TUNABLES, sanitizeTuning, tuningCount } from './arena/tuning.js';

const $ = (sel) => document.querySelector(sel);
const account = createAccount(); // Google sign-in + the server-side profile (account.js)

const params = new URLSearchParams(location.search);
$('#name').value = safeStorage('get', 'bd-name') ?? '';
$('#name').addEventListener('input', () => safeStorage('set', 'bd-name', $('#name').value.trim().slice(0, 16)));
$('#join-code').value = (params.get('room') ?? '').toUpperCase();
$('#local-mode').checked = params.has('local');

// ------------------------------------------------------ Startup loader ---
// #boot (index.html) covers the page until the menu art and the character page's pictures are in.
{
  const boot = $('#boot');
  const fill = $('#boot-fill');
  const hide = () => { boot.classList.add('done'); setTimeout(() => boot.remove(), 500); };
  preloadAll(bootAssets(), { timeout: 8000, onProgress: (n, t) => (fill.style.width = `${(100 * n) / Math.max(1, t)}%`) }).then(hide, hide);
}

// ------------------------------------------------------------- Context ---

const storedTouch = safeStorage('get', 'bd-touch');
const ctx = {
  session: null,
  attempt: 0, // increments per connection attempt so a cancelled one can't sneak back in
  prev: null, // previous game state, for sound effects
  match: null, // the running arena (arena/netmatch.js) while in a game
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
        $('#connecting-text').textContent = kind === 'host' ? 'Creating room…' : kind === 'quick' ? 'Looking for a room…' : `Joining room ${code}…`;
        const attempt = ++c.attempt;
        // Offline mode runs the server in this page; otherwise a WebSocket to the game server.
        const lag = Number(params.get('lag')) || 0; // ?lag=80 fakes 80 ms each way in offline mode (to feel the netcode)
        const transport = mode === 'local' ? Promise.resolve(loopbackTransport({ latency: lag, jitter: lag / 4 })) : wsTransport();
        transport.then((t) => connect(t, { room: kind === 'host' ? 'new' : kind === 'quick' ? 'quick' : code, name, token: mode === 'local' ? null : account.token })).then(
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
        c.match = startNetMatch({ session: c.session, input });
        {
          // The map's backdrop and the creature sheets are normally in already (the lobby warmed them up);
          // if not, a loader covers the arena until they are (6 s at most).
          const load = preloadMatch(c.session.state, { timeout: 6000 });
          const cover = $('#stage-loading');
          if (!load.ready) {
            cover.hidden = false;
            load.promise.then(() => (cover.hidden = true));
          }
        }
        c.overAt = c.session.state.phase === Phase.OVER ? performance.now() : 0;
        renderer.clearCorpses();
        fighterStates.clear();
        frozeFor.clear();
        spunFor.clear();
        render();
        startLoop();
      },
      exit: (c) => {
        $('#stage-loading').hidden = true;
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
  session.onXp = ({ gained, gold, profile: p, item, items, materials, campaign }) => {
    const before = levelOf(profile.xp).level;
    account.profile = p;
    profile = p;
    for (const it of items ?? (item ? [item] : [])) account.items = [...account.items, it];
    for (const [m, n] of Object.entries(materials ?? {})) account.materials = { ...account.materials, [m]: (account.materials?.[m] ?? 0) + n };
    if (campaign?.progress) account.campaign = campaign.progress;
    if (materials) toast(Object.entries(materials).map(([m, n]) => `+${n} ${MATERIALS[m].name}`).join(', '));
    updateSheetUi();
    if (sheetDialog.open) drawSheet();
    toast(`+${gained} XP, +${gold} 🪙${item ? `. Found: ${itemName(item)}!` : ''}`);
    const gainedLevels = levelOf(p.xp).level - before;
    if (gainedLevels > 0) {
      sfx.charged(3);
      toast(`Level up! Level ${levelOf(p.xp).level}: your gladiator grew stronger`);
    }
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

/** The room chat without what players you blocked wrote. */
const chatOf = (s) => (s.chat ?? []).filter((m) => !social.isBlocked(s.players.find((p) => p.id === m.by)?.uid));

/** Called for every new state: sounds, unread badge, peek bubble. */
function onChatState(s) {
  const c = ctx.chat;
  const last = s.chat?.[s.chat.length - 1]?.seq ?? 0;
  if (c.session !== ctx.session) {
    // New room: the existing history is "already read" and makes no noise.
    Object.assign(c, { session: ctx.session, seen: last, heard: last });
  }
  const myId = ctx.session?.myId;
  const fresh = chatOf(s).filter((m) => m.seq > c.heard && m.by !== myId);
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
  const uid = ctx.session?.state.players.find((p) => p.id === m.by)?.uid;
  if (uid && account.user && uid !== account.user.id) { who.classList.add('plink'); who.onclick = () => socialUi.showProfile(uid); }
  const text = document.createElement('span');
  text.textContent = ` ${m.text}`; // textContent: never interpreted as HTML
  li.append(who, text);
  return li;
}

function renderChat(s) {
  const msgs = chatOf(s);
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
  if (text.startsWith('/')) socialUi.sendLine(text, null); // /FriendName message: a direct message, not for the room
  else if (text) dispatch({ type: 'chat', text });
  else if (chatWhere === 'game') setChatOpen(false); // Enter on an empty message closes the chat
  else chatInput.blur(); // in the room: unfocus so the hotkeys work again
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
const fps = createFpsMeter({ el: $('#fps-monitor'), text: $('#fps-text') });
$('#fps-toggle').checked = safeStorage('get', 'bd-fps') === '1';
fps.set($('#fps-toggle').checked);
$('#fps-toggle').addEventListener('change', (e) => {
  fps.set(e.target.checked);
  safeStorage('set', 'bd-fps', e.target.checked ? '1' : '0');
});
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
// O: open / close Settings from any screen (not while typing or with another dialog open)
addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'o' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const el = document.activeElement;
  if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
  if (audioDialog.open) { audioDialog.close(); return; }
  if (document.querySelector('dialog[open]')) return;
  e.preventDefault();
  document.querySelector('.open-audio')?.click();
});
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
const netMode = () => ($('#local-mode').checked ? 'local' : 'server');

$('#quick-join').onclick = () => app.send('JOIN', { kind: 'quick', code: null, name: readName(), mode: netMode() }); // a public room with a free place, or a new one
$('#create').onclick = () => app.send('CREATE', { kind: 'host', code: null, name: readName(), mode: netMode() });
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
const leaveDialog = $('#leave-dialog');
$('#leave-lobby').onclick = () => leaveDialog.showModal();
leaveDialog.addEventListener('close', () => { if (leaveDialog.returnValue === 'leave') leave(); leaveDialog.returnValue = ''; });
// Room hotkeys: Esc = leave (asks first; Esc again on the prompt stays), P = ready / start, C = character
addEventListener('keydown', (e) => {
  if (!$('[data-screen=lobby]').classList.contains('active') || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (confirmDialog.open) return; // the confirmation handles its own Esc
  if (sheetDialog.open) { if (e.key === 'Escape' || (e.key.toLowerCase() === 'c' && !(document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)))) { e.preventDefault(); sheetDialog.close(); } return; } // the character page: Esc / C go back
  if (!mapPage.hidden) { if (e.key === 'Escape') { e.preventDefault(); mapPage.hidden = true; } return; } // the arena page: Esc goes back
  if (leaveDialog.open) { if (e.key === 'Escape') { e.preventDefault(); leaveDialog.close(); } return; } // Esc again: stay
  if (document.querySelector('dialog[open]')) return; // dialogs handle their own keys (Esc closes them)
  const el = document.activeElement;
  const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
  const k = e.key.toLowerCase();
  if (e.key === 'Escape') { e.preventDefault(); leaveDialog.showModal(); return; }
  if (typing) return;
  if (k === 'p') {
    const b = $('#start').hidden ? $('#ready') : $('#start');
    if (!b.disabled) b.click();
  } else if (k === 'c') document.querySelector('.screen[data-screen=lobby] .sheet-open')?.click();
});
$('#leave-game').onclick = leave;
$('#over-leave').onclick = leave;
$('#error-back').onclick = () => app.send('BACK');

function inviteLink() {
  const url = new URL(location.href);
  url.search = '';
  url.searchParams.set('room', ctx.session.roomCode);
  if ($('#local-mode').checked) url.searchParams.set('local', '');
  return url.toString();
}
$('#copy-link').onclick = () => socialUi.openInvite();
$('#copy-link-game').onclick = () => socialUi.openInvite();

// Settings (host only). The slider updates its label live and sends on release.
const mapSelect = $('#map-select');
for (const id of MAP_IDS) mapSelect.append(new Option(MAPS[id].name, id));
mapSelect.addEventListener('change', () => dispatch({ type: 'settings', patch: { map: mapSelect.value } }));

// ---- Arena picker page: one card per arena, with a preview drawn from the map itself ----
const mapPage = $('#map-page');
const NS = 'http://www.w3.org/2000/svg';
function mapPreview(m) {
  const svg = document.createElementNS(NS, 'svg');
  const W = m.width, H = m.height;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  const add = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); svg.append(e); };
  for (const line of m.ground) {
    const pts = line.map(([x, y]) => `${x},${y}`).join(' ');
    const [fx] = line[0], [lx] = line[line.length - 1];
    add('polygon', { points: `${pts} ${lx},${H} ${fx},${H}`, fill: '#2a2430', stroke: '#8a7a4a', 'stroke-width': 8, 'stroke-linejoin': 'round' });
  }
  for (const [[x1, y1], [x2, y2]] of m.platforms) add('line', { x1, y1, x2, y2, stroke: '#f2b632', 'stroke-width': 12, 'stroke-linecap': 'round' });
  return svg;
}
function buildMapCards() {
  $('#map-cards').replaceChildren(...MAP_IDS.map((id) => {
    const m = MAPS[id];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'map-card';
    card.dataset.map = id;
    const art = document.createElement('span');
    art.className = 'map-art';
    art.style.backgroundImage = `url('assets/backgrounds/${id}.png'), linear-gradient(#3b2f4a, #c0794a)`;
    art.append(mapPreview(m));
    const name = document.createElement('b');
    name.textContent = m.name;
    const info = document.createElement('small');
    info.textContent = `${m.width > 1500 ? 'Wide arena' : 'Single screen'} · ${m.platforms.length} platforms`;
    card.append(art, name, info);
    card.addEventListener('click', () => {
      if (mapSelect.disabled) return;
      mapSelect.value = id;
      mapSelect.dispatchEvent(new Event('change'));
      mapPage.hidden = true;
    });
    return card;
  }));
}
buildMapCards();
$('#map-open').addEventListener('click', () => { mapPage.hidden = false; });
$('#map-back').addEventListener('click', () => { mapPage.hidden = true; });
function syncMapUi(s, host) {
  const name = MAPS[s.settings.map]?.name ?? s.settings.map;
  $('#map-open-name').textContent = name;
  $('#map-open-act').textContent = host ? 'Change ›' : 'View ›';
  for (const c of document.querySelectorAll('.map-card')) {
    c.classList.toggle('selected', c.dataset.map === s.settings.map);
    c.disabled = !host;
  }
  if (document.querySelector('[data-screen=lobby]:not(.active)')) mapPage.hidden = true;
}

// ---- campaign settings (lobby) ----
const modeSelect = $('#mode-select');
const missionSelect = $('#mission-select');
const difficultySelect = $('#difficulty-select');
modeSelect.addEventListener('change', () => dispatch({ type: 'settings', patch: { mode: modeSelect.value } }));
missionSelect.addEventListener('change', () => dispatch({ type: 'settings', patch: { mission: missionSelect.value } }));
difficultySelect.addEventListener('change', () => dispatch({ type: 'settings', patch: { difficulty: difficultySelect.value } }));

/** What I have cleared: the account's, or (guests, offline) this browser's. */
const CAMPAIGN_KEY = 'bd-campaign';
function campaignProgress() {
  if (account.user) return account.campaign ?? {};
  try { return JSON.parse(safeStorage('get', CAMPAIGN_KEY) ?? '{}') || {}; } catch { return {}; }
}
function rememberClear(missionId, difficulty) {
  const p = campaignProgress();
  (p[missionId] ??= {})[difficulty] = true;
  safeStorage('set', CAMPAIGN_KEY, JSON.stringify(p));
}
const hpInput = $('#hp-input');
Object.assign(hpInput, { min: RULES.hpMin, max: RULES.hpMax });
const fmtHp = (v) => `${v} ♥`;
hpInput.addEventListener('input', () => ($('#hp-val').textContent = fmtHp(hpInput.value)));
hpInput.addEventListener('change', () => dispatch({ type: 'settings', patch: { maxHp: Number(hpInput.value) } }));

const privateInput = $('#private-input');
privateInput.addEventListener('change', () => dispatch({ type: 'settings', patch: { private: privateInput.checked } }));

// Colour picker
$('#colors').addEventListener('click', (e) => {
  const sw = e.target.closest('button[data-color]');
  if (sw && !sw.disabled) dispatch({ type: 'color', colorId: sw.dataset.color });
});

// Team Clash: pick a team (if it has room), or the host moves a bot
$('#teamsize-select').addEventListener('change', (e) => dispatch({ type: 'settings', patch: { teamSize: Number(e.target.value) } }));
$('#lobby-teams').addEventListener('click', (e) => {
  const j = e.target.closest('[data-join-team]');
  if (j && !j.disabled) dispatch({ type: 'setTeam', team: j.dataset.joinTeam });
  const sw = e.target.closest('[data-swap-team]');
  if (sw) {
    const bot = playerById(S(), sw.dataset.swapTeam);
    dispatch({ type: 'setTeam', id: bot.id, team: bot.team === 'a' ? 'b' : 'a' });
  }
  const rm = e.target.closest('[data-remove-bot]');
  if (rm) dispatch({ type: 'removeBot', id: rm.dataset.removeBot });
  const stats = e.target.closest('[data-bot-stats]');
  if (stats) openBotDialog(stats.dataset.botStats);
  const diff = e.target.closest('[data-bot-diff]');
  if (diff) {
    const bot = playerById(S(), diff.dataset.botDiff);
    dispatch({ type: 'botDifficulty', id: bot.id, difficulty: nextDifficulty(bot.difficulty, S().debug) });
  }
});

/** normal → hard → (idle, in debug mode) → normal */
const nextDifficulty = (d, debug) => (d === 'normal' ? 'hard' : d === 'hard' && debug ? 'idle' : 'normal');

// Bots (host only)
$('#add-bot').addEventListener('click', () => dispatch({ type: 'addBot' }));
$('#lobby-players').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-remove-bot]');
  if (rm) dispatch({ type: 'removeBot', id: rm.dataset.removeBot });
  const stats = e.target.closest('[data-bot-stats]');
  if (stats) openBotDialog(stats.dataset.botStats);
  const diff = e.target.closest('[data-bot-diff]');
  if (diff) {
    const bot = playerById(S(), diff.dataset.botDiff);
    dispatch({ type: 'botDifficulty', id: bot.id, difficulty: nextDifficulty(bot.difficulty, S().debug) });
  }
  const bw = e.target.closest('[data-bot-weapon]');
  if (bw) { // the next weapon in WEAPON_IDS (sword, spear, axe, bow), wrapping round
    const bot = playerById(S(), bw.dataset.botWeapon);
    const next = WEAPON_IDS[(WEAPON_IDS.indexOf(bot.weapon ?? 'sword') + 1) % WEAPON_IDS.length];
    dispatch({ type: 'botWeapon', id: bot.id, weapon: next });
  }
});

// ================================================================ ARENA ===

// Input is created once; it only listens while a match is on screen and
// you're not typing (chat, dialogs).
const input = createInput({
  enabled: () => {
    if (app.state !== 'game' || audioDialog.open || ctx.chat.open || document.querySelector('dialog[open]')) return false;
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

/** How a fighter relates to you, for its outline: 'me' (white), 'ally' (blue) or 'enemy' (red). Campaign: the party are allies, monsters enemies. Team Clash: by team. Arena: everyone else is an enemy. */
function relationTo(s, myId, id) {
  if (id === myId) return 'me';
  if (!playerById(s, myId)) return null; // a spectator without a fighter
  const isEnemyEntity = typeof id === 'string' && id[0] === 'e';
  if (s.campaign) return isEnemyEntity ? 'enemy' : 'ally';
  if (isClash(s)) return allies(s, myId, id) ? 'ally' : 'enemy';
  return 'enemy';
}

// Debug: an idle bot can be dragged across the arena and dropped somewhere else (host only, debug mode)
let lastFighters = [];
let dragging = null; // { id, x, y } (world)
const arenaCanvas = $('#arena');
const worldAt = (e) => { const r = arenaCanvas.getBoundingClientRect(); return renderer.toWorld(e.clientX - r.left, e.clientY - r.top); };
arenaCanvas.addEventListener('pointerdown', (e) => {
  const s = S();
  if (!s?.debug || !ctx.session?.isHost || app.state !== 'game') return;
  const w = worldAt(e);
  const hit = lastFighters.find((fd) => fd.player.bot && fd.player.difficulty === 'idle' && Math.abs(fd.f.x - w.x) < 60 && w.y > fd.f.y - 110 && w.y < fd.f.y + 30);
  if (!hit) return;
  dragging = { id: hit.player.id, ...w };
  arenaCanvas.setPointerCapture?.(e.pointerId);
  e.preventDefault();
});
arenaCanvas.addEventListener('pointermove', (e) => {
  if (dragging) Object.assign(dragging, worldAt(e));
});
const dropDrag = (e) => {
  if (!dragging) return;
  const w = worldAt(e);
  dispatch({ type: 'debugDrop', id: dragging.id, x: w.x, y: w.y });
  dragging = null;
};
arenaCanvas.addEventListener('pointerup', dropDrag);
arenaCanvas.addEventListener('pointercancel', () => { dragging = null; });

function tickArena(draw) {
  const s = S();
  const m = ctx.match;
  if (!s || !m) return;
  m.pump();
  if (!draw) return;
  const myId = ctx.session.myId;
  const view = m.view();
  const fighters = [];
  const ghosts = [];
  for (const v of view) {
    const p = entityById(s, v.id);
    if (!p?.alive) {
      if (p && (v.f.arrows?.length || v.f.chariot)) ghosts.push({ f: v.f, player: p }); // dead, but its projectiles are still in the air
      continue;
    }
    fighters.push({ f: v.f, player: p, me: v.id === myId, rel: relationTo(s, myId, p.id), say: balloonFor(s, p.id) });
    actionSounds(v.id, v.f);
  }
  const c = s.campaign;
  let sign = null;
  if (c?.waypoint) {
    const mates = fighters.filter((fd) => !fd.player.id.startsWith('e'));
    sign = { lit: c.phase === 'clear', gather: c.gatherAt ? 1 - clamp((c.gatherAt - ctx.session.now()) / GATHER_MS, 0, 1) : 0, here: mates.filter((fd) => Math.abs(fd.f.x - c.waypoint.x) <= c.waypoint.w / 2).length, total: mates.length };
  }
  lastFighters = fighters;
  renderer.draw({ fighters, ghosts, follow: m.me(), sign, dragMark: dragging });
  updateCampaignHud(s);
  placeArenaFx();
  updateMpBar(m.me(), playerById(s, myId));
  updateCountdown(s);
  if (s.phase === Phase.OVER && ctx.overAt && performance.now() - ctx.overAt > 900 && $('#over').hidden) render();
}

/** Campaign HUD: stage, enemies left, the sign's instructions. */
let campaignHudText = '';
function updateCampaignHud(s) {
  const c = s.campaign;
  const el = $('#campaign-hud');
  if (!c || s.phase === Phase.OVER) {
    if (!el.hidden) el.hidden = true;
    return;
  }
  const mission = MISSIONS[c.missionId];
  const stage = stageOf(mission, c.stage);
  const foes = c.enemies.filter((e) => e.alive);
  const boss = foes.find((e) => e.boss);
  const where = isBossStage(mission, c.stage) ? 'Boss' : `Stage ${c.stage + 1}/${c.stages - 1}`;
  let line = `${where} · ${stage.title} · ${DIFFICULTIES[c.difficulty].name}`;
  if (c.phase === 'fight') line += ` · Wave ${c.wave + 1}/${c.waves} · Enemies left: ${foes.length}`;
  else if (c.gatherAt) line += ` · Moving on in ${Math.max(0, Math.ceil((c.gatherAt - ctx.session.now()) / 1000))}…`;
  else line += ' · ✔ Clear! Gather at the sign ➜';
  if (boss) line += ` · ${boss.name}: ${Math.round((boss.hp / boss.maxHp) * 100)}%`;
  if (line !== campaignHudText) {
    campaignHudText = line;
    el.textContent = line;
  }
  el.hidden = false;
}

/** "Lv 12 Name": the level in its own span so it can be styled. */
function setNameLine(el, level, name) {
  const lv = document.createElement('span');
  lv.className = 'lv';
  lv.textContent = `Lv ${level}`;
  el.replaceChildren(lv, ` ${name}`);
}

/** Everyone but you, as small panels to the right of yours: a health bar and the level, no numbers. Campaign enemies too (the boss first, at most 4). */
function drawOthers(s, me) {
  const box = $('#hud');
  const unit = (e, level, { player }) => {
    const el = document.createElement('div');
    el.className = `unit enemy${e.alive ? '' : ' dead'}${e.boss ? ' boss' : ''}`;
    el.style.setProperty('--c', e.color);
    if (e.team && isClash(s)) el.dataset.team = e.team;
    const portrait = document.createElement('div');
    portrait.className = 'me-portrait' + (player ? '' : ' plain');
    if (!player) portrait.textContent = e.name.trim().charAt(0).toUpperCase();
    const bars = document.createElement('div');
    bars.className = 'me-bars';
    const name = document.createElement('div');
    name.className = 'me-name';
    setNameLine(name, level, e.name);
    const row = document.createElement('div');
    row.className = 'bar-row hp';
    const label = document.createElement('span');
    label.className = 'bar-label';
    label.textContent = 'HP';
    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('i');
    fill.className = 'hp-fill' + (e.alive && e.hp / Math.max(1, e.maxHp) <= 0.25 ? ' low' : '');
    fill.style.width = `${Math.max(0, Math.min(100, (e.hp / Math.max(1, e.maxHp)) * 100))}%`;
    track.append(fill);
    row.append(label, track);
    bars.append(name, row);
    el.append(portrait, bars);
    return el;
  };
  const rest = s.players.filter((p) => p.id !== me?.id);
  if (isClash(s)) { // Team Clash: everyone's panel, grouped by team (yours first), one row per team
    const rows = [];
    for (const team of [me?.team ?? 'a', (me?.team ?? 'a') === 'a' ? 'b' : 'a']) {
      const members = rest.filter((p) => p.team === team);
      if (!members.length) continue;
      const row = document.createElement('div');
      row.className = 'hud-team';
      row.dataset.team = team;
      row.append(...members.map((p) => unit(p, p.level ?? 1, { player: true })));
      rows.push(row);
    }
    box.replaceChildren(...rows);
    return;
  }
  const others = rest.map((p) => unit(p, p.level ?? 1, { player: true }));
  const c = s.campaign;
  if (c) {
    const lvl = EXPEDITIONS[(MISSIONS[c.missionId]?.expedition ?? 1) - 1]?.level ?? 1;
    const alive = (c.enemies ?? []).filter((e) => e.alive).sort((a, b) => Number(Boolean(b.boss)) - Number(Boolean(a.boss)));
    others.push(...alive.slice(0, 4).map((e) => unit(e, lvl, { player: false })));
  }
  box.replaceChildren(...others);
}

/** Your portrait, name and HP bar (top left of the arena). */
function drawMePanel(s, me) {
  const panel = $('#me-panel');
  const show = Boolean(me) && s.phase !== Phase.LOBBY;
  panel.hidden = !show;
  if (!show) return;
  panel.style.setProperty('--c', me.color);
  const hp = Math.max(0, Math.ceil(me.hp));
  const max = Math.max(1, Math.round(me.maxHp));
  setNameLine($('#me-name'), me.level ?? 1, me.name);
  $('#hp-fill').style.width = `${Math.min(100, (hp / max) * 100)}%`;
  $('#hp-fill').classList.toggle('low', hp > 0 && hp / max <= 0.25);
  $('#hp-text').textContent = `${hp} / ${max}`;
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
  if ((f.state === 'plunging' || f.state === 'axe3b') && f.vy > 0 && spunFor.get(id) !== f.spId) {
    spunFor.set(id, f.spId);
    sfx.plunge();
  }
  const was = fighterStates.get(id);
  fighterStates.set(id, f.state);
  if (!was || was === f.state) return;
  if (f.state === 'jumping' && f.vy < -200 && was !== 'hit-recovery') sfx.jump();
  else if (f.state === 'dashing' || f.state === 'jump-dashing') sfx.dash();
  else if (f.state === 'attacking' || f.state === 'attacking-2') sfx.swing(0);
  else if (f.state === 'attacking-3') sfx.swing(1);
  else if (f.state === 'jump-attacking') sfx.swing(1);
  else if (f.state === 'dash-attacking') sfx.swing(2);
  else if (f.state === 'sweeping') sfx.sweep();
  else if (f.state === 'summoning') sfx.chariot();
  else if (f.state === 'stuck' || f.state === 'axe3c') sfx.impact();
  else if (f.state === 'axe1' || f.state === 'axe1b' || f.state === 'spear1' || f.state === 'axe2') sfx.swing(2);
  else if (f.state === 'spear2') sfx.spin();
  else if (f.state === 'knocked-down' && was !== 'knocked-down') (f.heavy ? sfx.mpBreak : sfx.thud)(); // an MP-charge break goes down at once, in the air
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
  setGlow(shownHp ? tierInfo(hurtTier(shownHp, me.maxHp)).glow : 0, 0.8);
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
  awardXp(prev, next);
  // floating damage numbers (gold and bigger for a critical hit)
  const hit = next.lastHit;
  if (hit && hit.seq > (prev.lastHit?.seq ?? 0) && hit.dmg > 0 && next.phase !== Phase.LOBBY) {
    renderer.popup(hit.victim, hit.dmg, Boolean(hit.crit), hit.dir);
    if (hit.crit) sfx.crit();
  }

  if (next.phase === Phase.OVER && prev.phase === Phase.PLAYING && after.has(myId)) {
    setTimeout(won(next, myId) || next.campaign?.phase === 'victory' ? sfx.victory : sfx.defeat, 600);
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
    if (b.alive && !p.alive) {
      died = true;
      playDeath(p, next);
    }
    else if (p.hp < b.hp) hurt = true;
  }
  const myId = ctx.session?.myId;
  const meBefore = before.get(myId);
  const meNow = next.players.find((p) => p.id === myId);
  const meHurt = meBefore?.alive && meNow?.alive && meNow.hp < meBefore.hp;
  const maxHp = meNow?.maxHp ?? 1;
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

// Ping badge (top right): shown whenever we are in a room.
const netMonitor = $('#net-monitor');
function updateNetMonitor() {
  const session = ctx.session;
  netMonitor.hidden = !session;
  if (!session) return;
  const d = describeConnection(session, Date.now());
  netMonitor.dataset.level = d.level;
  netMonitor.title = d.title;
  $('#net-text').textContent = d.text;
}
setInterval(updateNetMonitor, 500);

function showScreen(name) {
  document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('active', el.dataset.screen === name));
  queueMicrotask(() => updateDebugUi(S())); // (later: the first screen shows while this module is still loading)
}

function render() {
  const s = S();
  if (s && app.state === 'lobby') preloadMatch(s); // warm the chosen map's art while players gather
  updateDebugUi(s);
  if (s) syncLoadout(s);
  if (!s) return;
  if (app.state === 'lobby') renderLobby(s);
  if (app.state === 'game') renderGame(s);
  syncScreenEffects(s);
}

const hearts = (hp, max) => '♥'.repeat(heartsOf(hp)) + '♡'.repeat(Math.max(0, heartsOf(max) - heartsOf(hp)));

function playerItem(p, { me, inGame, lobby, hostId, canRemoveBots, team } = {}) {
  const li = document.createElement('li');
  li.classList.toggle('dead', Boolean(inGame && !p.alive));
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = p.color;
  const name = document.createElement('span');
  name.className = 'pname';
  name.textContent = p.name;
  if (p.uid && account.user && p.uid !== account.user.id) { // a signed-in player: their name opens their profile
    name.classList.add('plink');
    name.title = 'View profile';
    name.onclick = () => socialUi.showProfile(p.uid);
  }
  if (p.level > 1) name.append(Object.assign(document.createElement('small'), { className: 'lv', textContent: `Lv ${p.level}` }));
  li.append(dot, name);
  if (lobby) { // everybody sees what everybody wields; the host taps a bot's weapon to change it
    const w = WEAPONS[p.weapon] ?? WEAPONS.sword;
    const hostBot = Boolean(p.bot && canRemoveBots);
    const wp = document.createElement(hostBot ? 'button' : 'span');
    wp.className = 'pweapon' + (hostBot ? ' bot-weapon' : '');
    if (hostBot) {
      wp.type = 'button';
      wp.dataset.botWeapon = p.id;
    }
    wp.title = `${w.name}: ${w.blurb}` + (hostBot ? '. Tap to change this bot\'s weapon' : '');
    wp.textContent = `${w.icon} ${w.name}`;
    li.append(wp);
  }
  if (inGame) {
    const hp = document.createElement('span');
    hp.className = 'hp';
    hp.style.color = p.color;
    hp.textContent = hearts(p.hp, p.maxHp);
    hp.title = `${p.hp} / ${p.maxHp} HP`;
    hp.setAttribute('aria-label', `${p.hp} of ${p.maxHp} health`);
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
    diff.className = 'bot-diff' + (p.difficulty === 'hard' ? ' hard' : p.difficulty === 'idle' ? ' idle' : '');
    diff.dataset.botDiff = p.id;
    diff.title = 'Bot difficulty (tap to change). Hard reacts faster and dodges' + (p.difficulty === 'idle' ? '. Idle: does nothing; drag it around in the match' : '');
    diff.textContent = p.difficulty === 'hard' ? 'Hard' : p.difficulty === 'idle' ? 'Idle' : 'Normal';
    li.append(diff);
    if (team) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'ghost small swap-team';
      sw.dataset.swapTeam = p.id;
      sw.title = 'Move this bot to the other team';
      sw.textContent = '⇄';
      li.append(sw);
    }
    const st = document.createElement('button');
    st.type = 'button';
    st.className = 'ghost small bot-stats' + (p.bonus && Object.keys(p.bonus).length ? ' on' : '');
    st.dataset.botStats = p.id;
    st.title = 'Set this bot\'s attributes';
    st.setAttribute('aria-label', `Attributes of ${p.name}`);
    st.textContent = '📊';
    li.append(st);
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

function renderCampaignSettings(s, host) {
  const camp = s.settings.mode === 'campaign';
  modeSelect.disabled = !host;
  if (document.activeElement !== modeSelect) modeSelect.value = s.settings.mode;
  $('#arena-setting').hidden = camp;
  for (const el of document.querySelectorAll('.clash-setting')) el.hidden = s.settings.mode !== 'clash';
  $('#teamsize-select').disabled = !host;
  if (document.activeElement !== $('#teamsize-select')) $('#teamsize-select').value = String(s.settings.teamSize ?? 3);
  for (const el of document.querySelectorAll('.campaign-setting')) el.hidden = !camp;
  $('#campaign-note').hidden = !camp;
  if (!camp) return;
  const progress = campaignProgress();
  const level = levelOf(profile.xp).level;
  missionSelect.replaceChildren(...MISSION_IDS.map((id) => {
    const m = MISSIONS[id];
    const why = missionLocked(m, level, progress);
    return new Option(`${m.icon} ${m.name}${why ? ` 🔒 ${m.available ? why : 'coming soon'}` : ''}`, id, false, id === s.settings.mission);
  }));
  difficultySelect.replaceChildren(...DIFFICULTY_IDS.map((id) => {
    const d = DIFFICULTIES[id];
    const why = difficultyLocked(s.settings.mission, id, progress);
    const o = new Option(`${d.name}${why ? ' 🔒' : ''} — enemies act every ${d.react}s${d.stats > 1 ? `, ×${d.stats} stats` : ''}, ×${d.rewards} rewards`, id, false, id === s.settings.difficulty);
    o.title = why ?? '';
    return o;
  }));
  missionSelect.disabled = difficultySelect.disabled = !host;
  missionSelect.value = s.settings.mission;
  difficultySelect.value = s.settings.difficulty;
  const m = MISSIONS[s.settings.mission];
  const why = lockedReason(s.settings.mission, s.settings.difficulty, level, progress);
  $('#campaign-note').textContent = `${m.blurb} ${m.stages.length} stages + a boss: clear them in one go. Enemy health grows with the party (×1, ×1.2, ×1.6, ×2). Recommended: level ${m.minLevel}, Power ${EXP_POWER(m.expedition)}.${why && host ? ` 🔒 ${why}.` : ''}`;
}
const EXP_POWER = (id) => EXPEDITIONS[id - 1]?.power ?? '?';

function renderLobby(s) {
  const { session } = ctx;
  const host = session.isHost;
  const me = playerById(s, session.myId);
  $('#lobby-code').textContent = session.roomCode;

  // Settings
  renderCampaignSettings(s, host);
  mapSelect.disabled = !host;
  if (document.activeElement !== mapSelect) mapSelect.value = s.settings.map;
  privateInput.disabled = !host;
  privateInput.checked = Boolean(s.settings.private);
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
  syncSavedBots(s);
  const cap = capacityFor(s);
  const clash = isClash(s);
  list.hidden = clash;
  $('#lobby-teams').hidden = !clash;
  $('#add-bot').hidden = !host;
  $('#add-bot').disabled = s.players.length >= cap;
  if (clash) {
    const mine = playerById(s, session.myId)?.team;
    for (const col of document.querySelectorAll('#lobby-teams .team')) {
      const t = col.dataset.team;
      const members = s.players.filter((p) => p.team === t);
      col.querySelector('small').textContent = `${members.length}/${s.settings.teamSize}`;
      const ul = col.querySelector('ul');
      ul.replaceChildren(...members.map((p) => playerItem(p, { me: session.myId, lobby: true, hostId: s.hostId, canRemoveBots: host, team: true })));
      for (let i = members.length; i < s.settings.teamSize; i++) ul.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'Open slot' }));
      const btn = col.querySelector('.join-team');
      const full = members.length >= s.settings.teamSize;
      btn.hidden = mine === t;
      btn.disabled = full;
      btn.textContent = full ? `${TEAMS[t].name} is full` : `Join ${TEAMS[t].name}`;
    }
  } else {
    list.replaceChildren(...s.players.map((p) => playerItem(p, { me: session.myId, lobby: true, hostId: s.hostId, canRemoveBots: host })));
    for (let i = s.players.length; i < cap; i++) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'Waiting for gladiator…';
      list.append(li);
    }
  }

  // Buttons + hint
  const waiting = notReady(s);
  const enough = s.players.length >= minPlayersFor(s);
  $('#start').hidden = !host;
  const locked = s.settings.mode === 'campaign' && !account.user ? lockedReason(s.settings.mission, s.settings.difficulty, levelOf(profile.xp).level, campaignProgress()) : null;
  $('#start').disabled = !enough || waiting.length > 0 || Boolean(locked);
  $('#start').title = locked ?? '';
  $('#ready').hidden = host;
  $('#ready').textContent = me?.ready ? 'Not ready' : "I'm ready";
  $('#ready').classList.toggle('primary', !me?.ready);
  $('#ready').classList.toggle('ghost', Boolean(me?.ready));
  $('#lobby-hint').textContent = host
    ? !enough
      ? `Share the code or add a bot. Need at least ${minPlayersFor(s)} player${minPlayersFor(s) > 1 ? 's' : ''}.`
      : waiting.length
        ? `Waiting for ${waiting.map((p) => p.name).join(', ')} to be ready…`
        : 'Everyone is ready!'
    : me?.ready
      ? 'Waiting for the host to start…'
      : 'Pick a colour and press Ready.';
  syncModeCards(s, host);
  syncMapUi(s, host);
}

// Mode cards on the room screen drive the (hidden) mode select
function syncModeCards(s, host) {
  for (const card of document.querySelectorAll('.mode-card')) {
    const on = card.dataset.mode === s.settings.mode;
    card.classList.toggle('selected', on);
    card.setAttribute('aria-checked', String(on));
    card.disabled = !host;
  }
}
for (const card of document.querySelectorAll('.mode-card')) {
  card.addEventListener('click', () => {
    if (card.disabled || card.dataset.mode === modeSelect.value) return;
    modeSelect.value = card.dataset.mode;
    modeSelect.dispatchEvent(new Event('change'));
  });
}

function renderGame(s) {
  const { session } = ctx;
  const meId = session.myId;
  const me = playerById(s, meId);
  $('#mode-tag').textContent = isClash(s) ? `Team Clash ${s.settings.teamSize}v${s.settings.teamSize} · ${mapName(s)}` : s.campaign ? `${MISSIONS[s.campaign.missionId].name} · ${DIFFICULTIES[s.campaign.difficulty].name}` : mapName(s);

  // Top left of the map: your panel, then the others' (health bar and level only) to the right of it
  drawMePanel(s, me);
  drawOthers(s, me);
  $('#spectate').hidden = !(s.phase === Phase.PLAYING && me && !me.alive);

  // Panel (only when open)
  if (!panel.hidden) {
    $('#game-code').textContent = session.roomCode;
    $('#game-players').replaceChildren(...s.players.map((p) => playerItem(p, { me: meId, inGame: true, hostId: s.hostId })));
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
    if (s.campaign) $('#over-title').textContent = s.campaign.phase === 'victory' ? `${MISSIONS[s.campaign.missionId].name} cleared! 🏆` : 'The party has fallen… the mission starts over';
    else if (s.winnerTeam || (isClash(s) && !winner)) $('#over-title').textContent = !s.winnerTeam ? 'Nobody survived' : won(s, meId) ? `${TEAMS[s.winnerTeam].name} wins! 🏆 You are champions!` : `${TEAMS[s.winnerTeam].name} wins the clash`;
    else $('#over-title').textContent = !winner ? 'Nobody survived' : winner.id === meId ? 'You are the champion! 🏆' : `${winner.name} is the champion`;
    $('#restart').hidden = !session.isHost;
    $('#over-hint').textContent = session.isHost ? '' : 'Waiting for the host…';
  }
}

// ------------------------------------------------------------- Helpers ---

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

let toastTimer;
// ---------------------------------------------------- Bot attributes ---
// The host's 📊 button on a bot: a modal with the bot's final stats.

const botDialog = $('#bot-dialog');
var botEditing = null;

function botFieldDefs(hearts) {
  return [
    ...STAT_DEFS.map(([key, label, , min, max, step, def]) => ({ key, label, min, max, step, def })),
    { key: 'health', label: 'Health (HP)', min: BOT_HP[0], max: BOT_HP[1], step: 5, def: hearts * 10 },
  ];
}

function openBotDialog(id) {
  const s = S();
  const bot = s && playerById(s, id);
  if (!bot?.bot) return;
  botEditing = id;
  $('#bot-title').textContent = `🤖 ${bot.name}: attributes`;
  const stats = buildStats(s.settings.maxHp, {}, bot.bonus ?? {});
  const box = $('#bot-fields');
  box.replaceChildren(
    ...botFieldDefs(s.settings.maxHp).map((d) => {
      const row = document.createElement('label');
      row.className = 'bot-field';
      const name = document.createElement('span');
      name.textContent = d.label;
      const input = document.createElement('input');
      Object.assign(input, { type: 'number', min: d.min, max: d.max, step: d.step, value: String(Number(stats[d.key].toPrecision(6))) });
      input.dataset.key = d.key;
      input.dataset.def = d.def;
      const mark = () => row.classList.toggle('changed', Math.abs(Number(input.value) - d.def) > 1e-9);
      input.addEventListener('input', mark);
      mark();
      row.append(name, input);
      return row;
    }),
  );
  botDialog.showModal();
}

$('#bot-reset').addEventListener('click', () => {
  for (const input of $('#bot-fields').querySelectorAll('input')) {
    input.value = input.dataset.def;
    input.dispatchEvent(new Event('input'));
  }
});
$('#bot-apply').addEventListener('click', () => {
  const values = {};
  let custom = false;
  for (const input of $('#bot-fields').querySelectorAll('input')) {
    values[input.dataset.key] = Number(input.value);
    if (Math.abs(Number(input.value) - Number(input.dataset.def)) > 1e-9) custom = true;
  }
  dispatch({ type: 'botStats', id: botEditing, values });
  // remembered in this (the host's) browser: the next time a bot with this slot is added, it gets them
  const saved = loadBotPresets();
  if (custom) saved[botEditing] = values;
  else delete saved[botEditing];
  safeStorage('set', BOT_KEY, JSON.stringify(saved));
  syncedBots.set(botEditing, JSON.stringify(values));
  botDialog.close();
});

// The host's saved bot attributes (bd-bots in localStorage), by bot slot (bot-1, bot-2, ...).
const BOT_KEY = 'bd-bots';
var syncedBots = new Map(); // bot id → the saved values already sent to the room
function loadBotPresets() {
  try {
    const v = JSON.parse(safeStorage('get', BOT_KEY));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** Host, in the lobby: a bot that was just added gets the attributes saved for its slot. */
function syncSavedBots(s) {
  if (!ctx.session?.isHost || s.phase !== Phase.LOBBY) return;
  const saved = loadBotPresets();
  const ids = new Set(s.players.filter((p) => p.bot).map((p) => p.id));
  for (const id of [...syncedBots.keys()]) if (!ids.has(id)) syncedBots.delete(id); // removed: a new one with this slot starts over
  for (const id of ids) {
    const values = saved[id];
    if (!values || typeof values !== 'object') continue;
    const key = JSON.stringify(values);
    if (syncedBots.get(id) === key) continue;
    syncedBots.set(id, key);
    dispatch({ type: 'botStats', id, values });
  }
}

// ------------------------------------------------------- Character sheet ---
// Your profile (XP and how you spent your points) lives in this browser. In the
// lobby it is sent to the room as a `loadout`, which the room re-checks.

var profile = loadProfile((k) => safeStorage('get', k)); // guests: this browser. Signed in: the server's copy (see adoptProfile)
var lastLoadoutAt = 0;
const charPage = $('#char-page');
const sheetDialog = { // the character used to be a modal: it is a page now, same small API
  get open() { return !charPage.hidden; },
  showModal() { charPage.hidden = false; },
  close() { charPage.hidden = true; },
};
$('#char-close').addEventListener('click', () => sheetDialog.close());

function setProfile(next) {
  profile = next;
  if (account.user) pushProfile();
  else saveProfile((k, v) => safeStorage('set', k, v), profile);
  updateSheetUi();
  lastLoadoutAt = 0; // send it to the room right away
  if (sheetDialog.open) drawSheet();
}

// Signed in: how I spend my points is saved on the server (which checks it against my XP),
// and only then does the room hear about it (it reads my level and points from the database).
let pushTimer = 0;
function pushProfile() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(async () => {
    try {
      profile = await account.saveProfile(profile);
    } catch (e) {
      toast(`Could not save your character: ${e.message}`);
    }
    updateSheetUi();
    if (sheetDialog.open) drawSheet();
    if (ctx.session && S()?.phase === Phase.LOBBY) dispatch({ type: 'loadout', level: levelOf(profile.xp).level, points: profile.points });
  }, 400);
}

/** The profile to use right now: the account's when signed in, otherwise this browser's. */
function adoptProfile() {
  profile = account.user ? account.profile : loadProfile((k) => safeStorage('get', k));
  updateSheetUi();
  if (sheetDialog.open) drawSheet();
}

// ---- the sign-in box on the menu ----
function updateAccountUi() {
  $('#account').hidden = !account.available && !account.user;
  $('#login-form').hidden = Boolean(account.user);
  $('#google-btn').hidden = Boolean(account.user) || !account.clientId;
  $('#link-box').hidden = !account.user || account.user.google || !account.clientId;
  $('#account-google').textContent = account.user ? (account.user.google ? '· Google linked' : '') : '';
  $('#account-hint').hidden = Boolean(account.user);
  $('#account-user').hidden = !account.user;
  $('#expedition-open').hidden = !account.user;
  $('#refine-open').hidden = !account.user;
  if (account.user) {
    $('#account-name').textContent = account.user.name;
    $('#name').placeholder = account.user.name.slice(0, 16);
  } else {
    $('#name').placeholder = 'Gladiator';
    account.renderButton($('#google-btn'));
  }
  if (account.user && !account.user.google) account.renderLinkButton($('#link-btn'));
}
async function submitLogin(create) {
  const u = $('#login-user').value.trim();
  const p = $('#login-pass').value;
  try {
    await (create ? account.signUp(u, p) : account.logIn(u, p));
    $('#login-pass').value = '';
  } catch (e) {
    toast(e.message);
  }
}
$('#login-form').onsubmit = (e) => { e.preventDefault(); submitLogin(false); };
$('#signup-btn').onclick = () => submitLogin(true);
account.onChange = () => {
  syncSocial();
  adoptProfile();
  updateAccountUi();
  if (account.user) toast(`Signed in as ${account.user.name}`);
};
account.onError = (m) => toast(m);

// ---- friends: one socket per signed-in page, whatever the screen ----
const social = createSocial({ base: apiBase(), wsUrl: serverUrl().replace(/\/ws$/, '/social'), token: () => account.token });
const socialUi = createSocialUi({
  social,
  user: () => account.user,
  roomCode: () => (ctx.session && (app.state === 'lobby' || app.state === 'game') ? ctx.session.roomCode : null),
  inviteLink,
  toast,
  ping: (kind) => (kind === 'invite' ? sfx.invite() : sfx.message()),
  joinRoom: (code) => {
    const go = () => app.send('JOIN', { kind: 'client', code, name: readName(), mode: netMode() });
    if (app.state === 'lobby' || app.state === 'game') { leave(); go(); } else if (app.state === 'connecting') { app.send('CANCEL'); go(); } else go();
  },
});
const syncSocial = () => (account.user ? social.connect() : social.disconnect());
$('#signout').onclick = () => account.signOut();
account.init().then(() => {
  renderer.setFeatures(account.features);
  syncSocial();
  adoptProfile();
  updateAccountUi();
});

let sheetTab = 'char'; // 'char' | 'bag' | 'shop' (signed in)

/** Items, gold and gear are decided by the server: ask, show its answer, and tell the room (it reads my worn items from the database). */
// ---- confirmation for what cannot be undone (selling, upgrading, enchanting, refining) ----
const confirmDialog = $('#confirm-dialog');
/** ask: { title, text, lines?, ok, danger? } -> Promise<boolean> (Esc or Cancel: false) */
function confirmAction(ask) {
  $('#confirm-title').textContent = ask.title;
  $('#confirm-text').textContent = ask.text ?? '';
  $('#confirm-lines').replaceChildren(...(ask.lines ?? []).map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  const ok = $('#confirm-ok');
  ok.textContent = ask.ok ?? 'OK';
  ok.classList.toggle('danger', Boolean(ask.danger));
  confirmDialog.returnValue = '';
  return new Promise((resolve) => {
    confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue === 'yes'), { once: true });
    confirmDialog.showModal();
  });
}

async function itemAction(fn, ask = null) {
  if (ask && !(await confirmAction(ask))) return;
  try {
    await fn();
    profile = account.profile;
    sfx.click?.();
  } catch (e) {
    toast(e.message);
  }
  updateSheetUi();
  drawSheet();
  if (ctx.session && S()?.phase === Phase.LOBBY) dispatch({ type: 'loadout', level: levelOf(profile.xp).level, points: profile.points });
}

function drawSheet() {
  const s = S();
  if (sheetTab === 'char') sheetTab = 'bag'; // the sheet is always on the left of the page
  const common = {
    hearts: s?.settings?.maxHp ?? RULES.hpDefault,
    hero: true,
    onMove: (stat, delta) => setProfile(movePoint(profile, stat, delta)),
    onReset: () => setProfile({ ...profile, points: {} }),
  };
  const inv = (tab) => ({
    page: true,
    items: account.items,
    tab,
    onTab: (t) => { sheetTab = t; drawSheet(); },
    onEquip: (id, slot) => itemAction(() => account.equip(id, slot)),
    onUnequip: (slot) => itemAction(() => account.unequip(slot)),
    onUpgrade: (id, ask) => itemAction(() => account.upgrade(id), ask),
    onSellMany: (ids, ask) => itemAction(() => account.sellMany(ids), ask).then(() => { if (!account.items.some((i) => ids.includes(i.id))) endSellMode(); drawSheet(); }),
    onBuy: (def) => itemAction(() => account.buy(def)),
    onCraft: (def) => itemAction(() => account.craft(def)),
    onEnchant: (id, e, ask) => itemAction(() => account.enchant(id, e), ask),
    materials: account.materials,
  });
  const side = $('#sheet-side');
  if (account.user) {
    renderSheet($('#sheet-body'), profile, { ...common, inv: inv('char') });
    renderSheet(side, profile, { ...common, inv: inv(sheetTab) });
    side.hidden = false;
  } else {
    renderSheet($('#sheet-body'), profile, { ...common, inv: null });
    side.hidden = true;
  }
}

// ---- expeditions (signed in) ----
const expDialog = $('#expedition-dialog');
let stopTicks = () => {};
function drawExpeditions() {
  renderExpeditions($('#expedition-body'), { level: levelOf(profile.xp).level, power: account.power?.power ?? 0, expedition: account.expedition, materials: account.materials, now: account.serverNow() }, {
    start: (id, h) => expAction(() => account.startExpedition(id, h), 'Your gladiator sets out!'),
    claim: () => expAction(async () => {
      const r = await account.claimExpedition();
      const m = r.reward;
      toast(`Collected ${m.qty} ${MATERIALS[m.material].name} and ${m.gold} gold`);
    }),
    abandon: () => expAction(() => account.abandonExpedition(), 'Expedition called off'),
  });
  stopTicks();
  stopTicks = tickTimers($('#expedition-body'), () => account.serverNow(), drawExpeditions);
}
async function expAction(fn, msg) {
  try {
    await fn();
    profile = account.profile;
    if (msg) toast(msg);
  } catch (e) {
    toast(e.message);
  }
  updateSheetUi();
  drawExpeditions();
}
$('#expedition-open').addEventListener('click', () => {
  drawExpeditions();
  expDialog.showModal();
});
expDialog.addEventListener('close', () => stopTicks());

// ---- refinement page (signed in, main menu) ----
const refinePage = $('#refine-page');
function drawRefine() {
  renderRefine($('#refine-body'), {
    items: account.items,
    onRefine: async (id, ids, ask) => {
      if (!(await confirmAction(ask))) return;
      clearFodder();
      try {
        await account.refine(id, ids);
        profile = account.profile;
        sfx.click?.();
        toast('Refined!');
      } catch (e) {
        toast(e.message);
      }
      drawRefine();
    },
  });
}
$('#refine-open').addEventListener('click', () => { drawRefine(); refinePage.hidden = false; });
$('#refine-close').addEventListener('click', () => { refinePage.hidden = true; });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !refinePage.hidden && !document.querySelector('dialog[open]')) refinePage.hidden = true; });

function updateSheetUi() {
  const { level } = levelOf(profile.xp);
  for (const b of document.querySelectorAll('.sheet-open')) b.textContent = `📜 Character · Lv ${level}`;
}

for (const b of document.querySelectorAll('.sheet-open')) {
  b.addEventListener('click', () => {
    drawSheet();
    sheetDialog.showModal();
  });
}
updateSheetUi();

/** In the lobby: tell the room my level and points when they differ from what it has. */
function syncLoadout(s) {
  if (!ctx.session || s.phase !== Phase.LOBBY) return;
  const me = playerById(s, ctx.session.myId);
  if (!me || performance.now() - lastLoadoutAt < 800) return;
  const { level } = levelOf(profile.xp);
  const points = sanitizePoints(profile.points, level);
  if (me.level === level && JSON.stringify(me.points ?? {}) === JSON.stringify(points)) return;
  lastLoadoutAt = performance.now();
  dispatch({ type: 'loadout', level, points });
}

/** Starts the death animation of a fighter who was just eliminated (not for one who fell into a pit). */
function playDeath(p, next) {
  const v = ctx.match?.view().find((x) => x.id === p.id);
  const hit = next.lastHit;
  if (!v || (hit?.victim === p.id && hit.fall)) return;
  const dir = hit?.victim === p.id ? hit.dir : 0;
  renderer.death({ x: v.f.x, y: v.f.y, facing: v.f.facing, color: p.color, dir, grounded: v.f.grounded });
}

/** A guest (offline) who wins a mission: XP only (gold, minerals and items need an account), and the clear is remembered in this browser. */
function awardCampaignGuest(prev, next) {
  if (prev.phase !== Phase.PLAYING || next.phase !== Phase.OVER || next.campaign.phase !== 'victory') return;
  rememberClear(next.campaign.missionId, next.campaign.difficulty);
  const xp = missionReward(MISSIONS[next.campaign.missionId], next.campaign.difficulty).xp;
  const r = addXp(profile, xp);
  setProfile(r.profile);
  toast(`Mission cleared! +${xp} XP. Sign in to also earn gold, minerals and items.`);
  if (r.levelsGained > 0) toast(`Level up! Level ${levelOf(profile.xp).level}`);
}

/** XP for what I did between two states: damage dealt, kills, finishing, winning. */
function awardXp(prev, next) {
  const myId = ctx.session?.myId;
  if (account.user) return; // signed in: the server awards XP (session.onXp)
  if (next.campaign) return awardCampaignGuest(prev, next);
  if (!myId || next.players.length < 2) return;
  let gain = 0;
  const hit = next.lastHit;
  if (hit && hit.seq > (prev.lastHit?.seq ?? 0) && hit.by === myId && hit.dmg > 0) {
    gain += hit.dmg * XP.perDamage;
    const was = prev.players.find((p) => p.id === hit.victim);
    const is = next.players.find((p) => p.id === hit.victim);
    if (was?.alive && is && !is.alive) gain += XP.kill;
  }
  if (prev.phase === Phase.PLAYING && next.phase === Phase.OVER && prev.players.some((p) => p.id === myId)) {
    gain += XP.match + (won(next, myId) ? XP.win : 0);
  }
  if (!gain) return;
  const r = addXp(profile, gain);
  setProfile(r.profile);
  if (r.levelsGained > 0) {
    sfx.charged(3);
    toast(`Level up! Level ${levelOf(profile.xp).level}: your gladiator grew stronger`);
  }
}

// ------------------------------------------------------------ Debug mode ---
// The host always has a 🛠 button that edits every gameplay value (arena/tuning.js). The
// values go into the room state and every browser uses them from the next
// match on; meanwhile everyone sees a warning.

const debugDialog = $('#debug-dialog');

const fmt = (v) => String(Number(v.toPrecision(6)));

function updateDebugUi(s) {
  const inRoom = Boolean(s && ctx.session && app.state !== 'title');
  $('#debug-btn').hidden = !(inRoom && ctx.session.isHost);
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
  const parents = new Map(); // 'Attack ratios › Sword': a sub menu inside the 'Attack ratios' one
  const summaryOf = (label) => {
    const sum = document.createElement('summary');
    sum.textContent = label;
    return sum;
  };
  for (const [name, items] of groups) {
    const det = document.createElement('details');
    const [top, sub] = name.split(' › ');
    if (sub) {
      if (!parents.has(top)) {
        const p = document.createElement('details');
        const ps = summaryOf(top);
        const pn = document.createElement('span');
        pn.className = 'n';
        ps.append(pn);
        p.append(ps);
        p.classList.add('tune-parent');
        parents.set(top, p);
        box.append(p);
      }
      det.classList.add('tune-sub');
    }
    const sum = summaryOf(sub ?? name);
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
    (sub ? parents.get(top) : box).append(det);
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
  $('#debug-tools').checked = Boolean(s.debug);
  debugDialog.showModal();
});
$('#debug-tools').addEventListener('change', (e) => dispatch({ type: 'debugTools', on: e.target.checked }));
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
window.bd = { app, ctx, account, sfx, music: musicDebug, match: () => ctx.match };

document.getElementById('version').textContent = `v${VERSION}`;

// ---- No page scrolling, whatever the browser zoom / window size ----
// The room and match are viewport-relative; the other screens (title, connecting, error) are
// shrunk to fit whenever their content would not.
function fitScreens() {
  for (const el of document.querySelectorAll('.screen')) {
    el.style.transform = '';
    if (!el.classList.contains('active') || ['lobby', 'game'].includes(el.dataset.screen)) continue;
    const r = el.getBoundingClientRect();
    const k = Math.min(1, (innerHeight - 24) / Math.max(1, r.height), (innerWidth - 24) / Math.max(1, r.width));
    if (k < 1) el.style.transform = `scale(${k})`;
  }
}
let fitQueued = false;
const queueFit = () => { if (!fitQueued) { fitQueued = true; requestAnimationFrame(() => { fitQueued = false; fitScreens(); }); } };
addEventListener('resize', queueFit);
new MutationObserver(queueFit).observe(document.querySelector('main'), { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
new ResizeObserver(queueFit).observe(document.querySelector('main'));
queueFit();
