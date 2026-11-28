// Raw input capture → high-level intents. Knows nothing about the game rules.
//
//   setupKeyboard({ enabled, onDirection(vec), onHotkey(n), onConfirm(), onCancel() })
//   setupStick(surface, { stick, knob, enabled, onAim(aim|null), onRelease(aim) })
//
// aim = { dir:[dx,dy], mag: 1|2 }

/**
 * Humans never press two keys at exactly the same moment. Direction keys are
 * collected for this long after the first press, then combined:
 *   W + D (within the window) → [1,-1] diagonal;   W, W → [0,-2] (move 2).
 */
export const DIAGONAL_WINDOW_MS = 200;

const KEY_DIRS = {
  w: [0, -1], arrowup: [0, -1],
  s: [0, 1], arrowdown: [0, 1],
  a: [-1, 0], arrowleft: [-1, 0],
  d: [1, 0], arrowright: [1, 0],
};

const isTyping = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

export function setupKeyboard({ enabled, onDirection, onHotkey, onConfirm, onCancel }) {
  let pending = null; // { vec:[x,y], timer }

  addEventListener('keydown', (e) => {
    if (!enabled() || isTyping(document.activeElement) || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();

    const dir = KEY_DIRS[key];
    if (dir) {
      e.preventDefault(); // arrows would scroll
      if (e.repeat) return;
      if (!pending) {
        pending = { vec: [0, 0], timer: setTimeout(flush, DIAGONAL_WINDOW_MS) };
      }
      pending.vec[0] += dir[0];
      pending.vec[1] += dir[1];
      return;
    }
    if (e.repeat) return;
    if (/^[1-5]$/.test(key)) {
      e.preventDefault();
      onHotkey(Number(key));
    } else if (key === 'enter' || key === ' ') {
      if (document.activeElement?.tagName === 'BUTTON') return; // let buttons handle themselves
      e.preventDefault();
      onConfirm();
    } else if (key === 'escape') {
      onCancel();
    }
  });

  function flush() {
    const v = pending.vec.map((n) => Math.max(-2, Math.min(2, n)));
    pending = null;
    if (v[0] || v[1]) onDirection(v);
  }
}

/** Snap an angle to one of the 8 directions. */
function dir8(dx, dy) {
  const sector = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
  const a = (sector * Math.PI) / 4;
  return [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
}

/**
 * Drag anywhere on `surface` to aim; release to act. A drag shorter than
 * DEADZONE is treated as a normal tap/click (so tapping tiles still works).
 */
export function setupStick(surface, { stick, knob, enabled, onAim, onRelease }) {
  const DEADZONE = 14; // px before a press becomes a drag
  const FAR = 70; // px: beyond this, magnitude 2 (e.g. move 2 tiles)
  const KNOB_MAX = 56; // px the knob can travel visually
  let g = null; // gesture { id, x, y, active, aim }
  let swallowClick = false;

  surface.addEventListener('pointerdown', (e) => {
    if (!enabled() || e.button > 0 || g) return;
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, active: false, aim: null };
  });

  surface.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    const dist = Math.hypot(dx, dy);
    if (!g.active) {
      if (dist < DEADZONE) return;
      g.active = true;
      surface.setPointerCapture(e.pointerId);
      stick.style.left = `${g.x}px`;
      stick.style.top = `${g.y}px`;
      stick.hidden = false;
    }
    const k = Math.min(1, KNOB_MAX / Math.max(dist, 1));
    knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    const aim = dist < DEADZONE ? null : { dir: dir8(dx, dy), mag: dist >= FAR ? 2 : 1 };
    stick.classList.toggle('far', aim?.mag === 2);
    const changed = JSON.stringify(aim) !== JSON.stringify(g.aim);
    g.aim = aim;
    if (changed) onAim(aim);
  });

  const end = (e, cancelled) => {
    if (!g || e.pointerId !== g.id) return;
    const { active, aim } = g;
    g = null;
    stick.hidden = true;
    knob.style.transform = '';
    if (!active) return; // it was a tap: let the click through
    swallowClick = true; // the browser fires a click after pointerup — ignore it
    setTimeout(() => (swallowClick = false), 0);
    onAim(null);
    if (!cancelled && aim) onRelease(aim);
  };
  surface.addEventListener('pointerup', (e) => end(e, false));
  surface.addEventListener('pointercancel', (e) => end(e, true));

  return { shouldSwallowClick: () => swallowClick };
}
