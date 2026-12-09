// Hover pop-ups with a delay: nothing shows until the pointer has rested on the element for
// DELAY_MS, so sweeping the mouse across a list does not flash a pop-up per row.
// One tip at a time. It lives inside the open <dialog> (a modal covers everything outside it).

export const DELAY_MS = 300;

let tip = null;
let timer = 0;

export function hideTip() {
  clearTimeout(timer);
  timer = 0;
  tip?.remove();
  tip = null;
}

function place(x, y) {
  if (!tip) return;
  const pad = 14;
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  let left = x + pad;
  let top = y + pad;
  if (left + w > innerWidth - 8) left = Math.max(8, x - pad - w);
  if (top + h > innerHeight - 8) top = Math.max(8, y - pad - h);
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

/**
 * Show `build()` (a DOM node, built when the tip opens) near the pointer after the delay.
 * @param {HTMLElement} target
 * @param {() => Node} build
 */
export function attachTip(target, build, delay = DELAY_MS) {
  let x = 0;
  let y = 0;
  target.addEventListener('mouseenter', (e) => {
    hideTip();
    x = e.clientX;
    y = e.clientY;
    timer = setTimeout(() => {
      timer = 0;
      if (!target.isConnected || !target.matches(':hover')) return; // the pointer moved on, or the list was redrawn
      tip = document.createElement('div');
      tip.className = 'tip';
      tip.setAttribute('role', 'tooltip');
      tip.append(build());
      (target.closest('dialog[open]') ?? document.body).append(tip);
      place(x, y);
    }, delay);
  });
  target.addEventListener('mousemove', (e) => {
    x = e.clientX;
    y = e.clientY;
    if (tip) place(x, y);
  });
  target.addEventListener('mouseleave', hideTip);
  target.addEventListener('mousedown', hideTip);
}

addEventListener('keydown', (e) => e.key === 'Escape' && hideTip());
addEventListener('scroll', hideTip, true);
