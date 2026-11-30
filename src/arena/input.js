// Player input → one plain object per simulation step (see sim.js NO_INPUT):
//   { x: -1|0|1, down, jumpHeld, jump, dash: -1|0|1|'facing', attack, attackHeld, taunt }
// "Held" fields follow the keys; one-shot events (jump, dash, attack, taunt)
// are queued until the next sample(), so a quick tap is never lost.
//
// Keyboard:  A/D or ←/→ move · double tap = dash · W/↑/Space jump
//            S/↓ drop through the platform · J attack (hold: charge MP) · K taunt · L/Shift dash
// Touch:     a thumbstick anywhere on the left side (flick up = jump,
//            down = drop, double flick sideways = dash) + Jump/Dash/Attack/Taunt buttons.

import { PHYS } from './sim.js';

const KEYS = {
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  KeyW: 'up', ArrowUp: 'up', Space: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyJ: 'attack', KeyK: 'taunt',
  KeyL: 'dash', ShiftLeft: 'dash', ShiftRight: 'dash',
};
const STICK_RADIUS = 56; // px
const DEAD = 0.35; // stick dead zone (fraction of the radius)
const FLICK = 0.6; // past this it counts as a flick (jump / drop / dash taps)

/**
 * @param {object} o
 * @param {() => boolean} o.enabled   false while typing in the chat, dialogs open, etc.
 * @param {HTMLElement} o.stickZone   where a touch starts the thumbstick
 * @param {HTMLElement} o.stick       the drawn stick base (with o.knob inside)
 * @param {HTMLElement} o.knob
 * @param {HTMLElement} o.buttons     container of [data-act="jump|dash|attack|taunt"] buttons
 */
export function createInput({ enabled = () => true, stickZone, stick, knob, buttons }) {
  const held = { left: false, right: false, up: false, down: false, attack: false };
  let lastHorizontal = 0; // most recent of left/right, wins when both are held
  const lastTap = { left: -1e9, right: -1e9 };
  let queued = { jump: false, dash: 0, attack: false, taunt: false };
  const touch = { x: 0, up: false, down: false, jumpBtn: false, attackBtn: false };

  const fire = (what, dir) => {
    if (what === 'dash') queued.dash = dir ?? 'facing';
    else queued[what] = true;
  };
  const tap = (side, t) => {
    if (t - lastTap[side] < PHYS.doubleTapMs) {
      fire('dash', side === 'left' ? -1 : 1);
      lastTap[side] = -1e9; // a third tap starts over
    } else lastTap[side] = t;
  };

  // ---- Keyboard ----
  const onKeyDown = (e) => {
    const k = KEYS[e.code];
    if (!k || e.ctrlKey || e.metaKey || e.altKey || !enabled()) return;
    e.preventDefault(); // no page scrolling with arrows / space
    if (e.repeat) return;
    if (k in held) held[k] = true;
    if (k === 'left' || k === 'right') {
      lastHorizontal = k === 'left' ? -1 : 1;
      tap(k, e.timeStamp);
    }
    if (k === 'up') fire('jump');
    if (k === 'attack' || k === 'taunt' || k === 'dash') fire(k);
  };
  const onKeyUp = (e) => {
    const k = KEYS[e.code];
    if (k && k in held) held[k] = false;
  };
  const clear = () => {
    for (const k in held) held[k] = false;
    Object.assign(touch, { x: 0, up: false, down: false, jumpBtn: false, attackBtn: false });
    hideStick();
  };
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);
  addEventListener('blur', clear);

  // ---- Thumbstick ----
  let stickPtr = null; // { id, ox, oy, flickX, lastFlick:{dir,t} }
  const hideStick = () => {
    stickPtr = null;
    if (stick) stick.hidden = true;
  };
  const onStickDown = (e) => {
    if (stickPtr || e.target.closest('[data-act], button, .chat, .panel')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!enabled()) return;
    if (e.pointerType === 'touch' && e.clientX > innerWidth * 0.55) return; // right side belongs to the buttons
    e.preventDefault();
    stickPtr = { id: e.pointerId, ox: e.clientX, oy: e.clientY, side: 0, lastFlick: { dir: 0, t: -1e9 } };
    stickZone.setPointerCapture?.(e.pointerId);
    if (stick) {
      stick.hidden = false;
      stick.style.left = `${e.clientX}px`;
      stick.style.top = `${e.clientY}px`;
      knob.style.transform = 'none';
    }
  };
  const onStickMove = (e) => {
    if (!stickPtr || e.pointerId !== stickPtr.id) return;
    let dx = (e.clientX - stickPtr.ox) / STICK_RADIUS;
    let dy = (e.clientY - stickPtr.oy) / STICK_RADIUS;
    const len = Math.hypot(dx, dy);
    if (len > 1) [dx, dy] = [dx / len, dy / len];
    knob.style.transform = `translate(${dx * STICK_RADIUS}px, ${dy * STICK_RADIUS}px)`;
    touch.x = Math.abs(dx) > DEAD ? Math.sign(dx) : 0;
    const up = dy < -FLICK;
    const down = dy > FLICK;
    if (up && !touch.up) fire('jump');
    touch.up = up;
    touch.down = down;
    // Double flick sideways = dash
    const side = Math.abs(dx) > FLICK ? Math.sign(dx) : 0;
    if (side && side !== stickPtr.side) {
      const lf = stickPtr.lastFlick;
      if (lf.dir === side && e.timeStamp - lf.t < PHYS.doubleTapMs + 100) {
        fire('dash', side);
        stickPtr.lastFlick = { dir: 0, t: -1e9 };
      } else stickPtr.lastFlick = { dir: side, t: e.timeStamp };
    }
    stickPtr.side = side;
  };
  const onStickUp = (e) => {
    if (!stickPtr || e.pointerId !== stickPtr.id) return;
    const lastFlick = stickPtr.lastFlick;
    Object.assign(touch, { x: 0, up: false, down: false });
    hideStick();
    stickLastFlick = lastFlick; // a quick re-touch can still complete a double flick
  };
  let stickLastFlick = null;
  stickZone?.addEventListener('pointerdown', (e) => {
    onStickDown(e);
    if (stickPtr && stickLastFlick) stickPtr.lastFlick = stickLastFlick;
  });
  stickZone?.addEventListener('pointermove', onStickMove);
  stickZone?.addEventListener('pointerup', onStickUp);
  stickZone?.addEventListener('pointercancel', onStickUp);

  // ---- On-screen buttons ----
  buttons?.querySelectorAll('[data-act]').forEach((btn) => {
    const act = btn.dataset.act;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.setPointerCapture?.(e.pointerId);
      btn.classList.add('down');
      fire(act);
      if (act === 'jump') touch.jumpBtn = true;
      if (act === 'attack') touch.attackBtn = true;
    });
    const release = () => {
      btn.classList.remove('down');
      if (act === 'jump') touch.jumpBtn = false;
      if (act === 'attack') touch.attackBtn = false;
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  });

  return {
    /** This step's input; consumes the queued one-shot events. */
    sample() {
      const kx = held.left && held.right ? lastHorizontal : held.right ? 1 : held.left ? -1 : 0;
      const out = {
        x: kx || touch.x,
        down: held.down || touch.down,
        jumpHeld: held.up || touch.up || touch.jumpBtn,
        attackHeld: held.attack || touch.attackBtn,
        ...queued,
      };
      queued = { jump: false, dash: 0, attack: false, taunt: false };
      return out;
    },
    /** Drop everything held/queued (e.g. when the chat opens). */
    reset() {
      clear();
      queued = { jump: false, dash: 0, attack: false, taunt: false };
    },
    destroy() {
      removeEventListener('keydown', onKeyDown);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('blur', clear);
    },
  };
}
