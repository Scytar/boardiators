// Action animations (both modes). Purely visual: the game state has already
// changed; this plays a short "replay" of the action on an overlay layer above
// the board, then removes itself.
//
//   const anim = playAction({ layer, n, last, prev, next, tokenFor, sfx, onImpact, onDone });
//   anim.timing   → { actorHiddenUntil, victimHiddenUntil, impactAt, duration } (ms from start)
//   anim.cancel() → stop immediately (e.g. a newer action arrived)
//
// Positions use percentages of one tile, so it works at any board size.

export const ACTION_ANIM_MS = 200;
/** Effects that should stay readable after the quick replay (highlights, bursts, flashes). */
const LINGER_MS = 450;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const angleOf = ([dx, dy]) => (Math.atan2(dx, -dy) * 180) / Math.PI; // 0° = up
const tr = (v, k = 1) => `translate(${v[0] * k * 100}%, ${v[1] * k * 100}%)`;

/** When the hit lands, as a fraction of the replay. */
function impactFraction(kind, blocked) {
  switch (kind) {
    case 'move':
      return blocked ? 0.4 : 0.7;
    case 'horse':
      return blocked ? 0.6 : 0.8;
    case 'bow':
      return 0.8;
    case 'spear':
      return 0.45;
    default:
      return null; // heal
  }
}

export function playAction({ layer, n, last, prev, next, tokenFor, sfx, onImpact, onDone, duration = ACTION_ANIM_MS }) {
  const D = duration;
  const actorPrev = prev.players.find((p) => p.id === last.by);
  const actorNext = next.players.find((p) => p.id === last.by);
  const victimPrev = last.victimId ? prev.players.find((p) => p.id === last.victimId) : null;
  const from = actorPrev?.pos;
  if (!actorPrev || !from) {
    onDone?.();
    return { timing: { actorHiddenUntil: 0, victimHiddenUntil: 0, impactAt: null, duration: 0 }, cancel() {} };
  }

  const frac = impactFraction(last.kind, last.blocked);
  const impactAt = frac === null ? null : Math.round(D * frac);
  const moves = last.kind === 'move' || last.kind === 'horse';
  const hurt = Boolean(victimPrev && !last.blocked);
  const els = []; // removed when the replay ends
  const waiting = new Set(); // lingering effects not started yet (removed if the replay is cut short)
  const timers = [];
  const at = (ms, fn) => timers.push(setTimeout(fn, ms));

  /** A one-tile-sized element placed on tile `pos`. `linger` ones remove themselves. */
  const place = (el, pos, cls, linger = false) => {
    el.classList.add('fx', cls);
    el.style.left = `${(pos[0] / n) * 100}%`;
    el.style.top = `${(pos[1] / n) * 100}%`;
    el.style.width = el.style.height = `${100 / n}%`;
    layer.append(el);
    if (linger) waiting.add(el);
    else els.push(el);
    return el;
  };
  const piece = (p, pos) => {
    const wrap = document.createElement('div');
    wrap.append(tokenFor(p));
    return place(wrap, pos, 'fx-piece');
  };
  /** Fade-out effect that cleans up after itself. */
  const flash = (el, frames, ms = LINGER_MS) => {
    waiting.delete(el);
    el.animate(frames, { duration: ms, easing: 'ease-out', fill: 'forwards' }).finished.then(() => el.remove(), () => el.remove());
  };

  // ---- The actor ----
  if (moves) {
    const to = last.blocked ? last.hit : actorNext?.pos ?? last.path[last.path.length - 1];
    const v = sub(to, from);
    const ghost = piece(actorPrev, from);
    ghost.style.setProperty('--glow', actorPrev.color);
    ghost.classList.add('fx-moving');

    // Highlight: the tiles it leaves and lands on glow in the player's colour,
    // and every tile it passes over flickers briefly (horse: the jump line).
    const path = last.kind === 'horse' ? last.path : [from, to];
    path.forEach((tile, i) => {
      const end = i === 0 || i === path.length - 1;
      const hl = place(document.createElement('div'), tile, end ? 'fx-highlight' : 'fx-highlight-pass', true);
      hl.style.setProperty('--c', actorPrev.color);
      const delay = (D * i) / Math.max(1, path.length - 1);
      at(delay, () => flash(hl, [{ opacity: 0.95 }, { opacity: 0 }], LINGER_MS + (end ? 150 : 0)));
      hl.style.opacity = '0';
    });

    if (last.kind === 'move') {
      sfx.step();
      const frames = last.blocked
        ? [
            { transform: 'translate(0,0) scale(1)', offset: 0 },
            { transform: `${tr(v, 0.45)} scale(1.1)`, offset: 0.4 },
            { transform: `${tr(v, 0.2)} scale(1)`, offset: 0.6 },
            { transform: 'translate(0,0) scale(1)', offset: 0.85 },
            { transform: 'translate(0,0) scale(1)', offset: 1 },
          ]
        : [
            { transform: 'translate(0,0) scale(1)', offset: 0 },
            { transform: `${tr(v, 0.5)} scale(1.15)`, offset: 0.35 },
            { transform: `${tr(v)} scale(1)`, offset: 0.7 },
            { transform: `${tr(v)} scale(1)`, offset: 1 },
          ];
      ghost.animate(frames, { duration: D, easing: 'ease-in-out', fill: 'forwards' });
    } else {
      sfx.gallop();
      const frames = last.blocked
        ? [
            { transform: 'translate(0,0) scale(1)', offset: 0 },
            { transform: `${tr(v, 0.45)} scale(1.5)`, offset: 0.3 },
            { transform: `${tr(v, 0.8)} scale(1.05)`, offset: 0.6 },
            { transform: 'translate(0,0) scale(1)', offset: 0.95 },
            { transform: 'translate(0,0) scale(1)', offset: 1 },
          ]
        : [
            { transform: 'translate(0,0) scale(1)', offset: 0 },
            { transform: `${tr(v, 0.5)} scale(1.6)`, offset: 0.4 },
            { transform: `${tr(v)} scale(1)`, offset: 0.8 },
            { transform: `${tr(v)} scale(1)`, offset: 1 },
          ];
      ghost.animate(frames, { duration: D, easing: 'ease-in-out', fill: 'forwards' });
      ghost.classList.add('fx-horse');
    }
  }

  if (last.kind === 'bow') {
    sfx.bow();
    const end = last.path[last.path.length - 1] ?? from;
    const v = sub(end, from);
    const a = angleOf([Math.sign(v[0]), Math.sign(v[1])]);
    const arrow = place(document.createElement('div'), from, 'fx-arrow');
    arrow.innerHTML = ARROW_SVG;
    arrow.animate(
      [
        { transform: `translate(0,0) rotate(${a}deg)`, opacity: 0, offset: 0 },
        { transform: `${tr(v, 0.08)} rotate(${a}deg)`, opacity: 1, offset: 0.1 },
        { transform: `${tr(v)} rotate(${a}deg)`, opacity: 1, offset: 0.8 },
        { transform: `${tr(v)} rotate(${a}deg)`, opacity: 0, offset: 1 },
      ],
      { duration: D, easing: 'linear', fill: 'forwards' },
    );
  }

  if (last.kind === 'spear') {
    sfx.spear();
    const v = sub(last.hit, from);
    const a = angleOf([Math.sign(v[0]), Math.sign(v[1])]);
    const spear = place(document.createElement('div'), from, 'fx-spear');
    spear.innerHTML = SPEAR_SVG;
    const reach = last.blocked ? 0.6 : 0.8;
    spear.animate(
      [
        { transform: `translate(0,0) rotate(${a}deg)`, opacity: 0, offset: 0 },
        { transform: `${tr(v, 0.05)} rotate(${a}deg)`, opacity: 1, offset: 0.15 },
        { transform: `${tr(v, reach)} rotate(${a}deg)`, opacity: 1, offset: 0.45 },
        { transform: `${tr(v, 0.1)} rotate(${a}deg)`, opacity: 1, offset: 0.85 },
        { transform: `translate(0,0) rotate(${a}deg)`, opacity: 0, offset: 1 },
      ],
      { duration: D, easing: 'ease-in-out', fill: 'forwards' },
    );
  }

  if (last.kind === 'heal') {
    sfx.heal();
    const glow = place(document.createElement('div'), from, 'fx-heal', true);
    glow.style.setProperty('--tile-font', `${Math.max(10, (layer.clientWidth / n) * 0.45)}px`);
    glow.innerHTML = '<i>+</i><i>+</i><i>+</i>';
    flash(glow, [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], Math.max(D, 700));
  }

  // ---- The victim: stays on the hit tile until the impact, then flashes away ----
  if (hurt) {
    const vg = piece(victimPrev, last.hit);
    els.splice(els.indexOf(vg), 1); // the flash outlives the replay
    waiting.add(vg);
    at(impactAt, () =>
      flash(vg, [
        { transform: 'scale(1)', filter: 'none', opacity: 1 },
        { transform: 'scale(1.25)', filter: 'brightness(2) saturate(0)', opacity: 1, offset: 0.25 },
        { transform: 'scale(0.4)', filter: 'brightness(1)', opacity: 0 },
      ], 300),
    );
  }

  if (impactAt !== null && (hurt || last.blocked)) {
    at(impactAt, () => {
      const burst = place(document.createElement('div'), last.hit, last.blocked ? 'fx-block' : 'fx-hit', true);
      flash(burst, [{ transform: 'scale(0.3)', opacity: 1 }, { transform: 'scale(1.4)', opacity: 0 }], 400);
      onImpact?.();
    });
  }

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    timers.forEach(clearTimeout);
    els.forEach((el) => el.remove());
    waiting.forEach((el) => el.remove());
    onDone?.();
  };
  at(D, finish);

  return {
    timing: {
      actorHiddenUntil: moves ? D : 0,
      victimHiddenUntil: hurt ? impactAt : 0,
      impactAt,
      duration: D,
    },
    cancel: finish,
  };
}

const ARROW_SVG = `<svg viewBox="0 0 20 40" aria-hidden="true">
  <path d="M10 2 L14 10 L11 10 L11 32 L14 37 L10 35 L6 37 L9 32 L9 10 L6 10 Z" fill="#f3ead8" stroke="#1a1410" stroke-width="1.2" stroke-linejoin="round"/>
</svg>`;

const SPEAR_SVG = `<svg viewBox="0 0 20 60" aria-hidden="true">
  <path d="M10 0 L15 12 L11 12 L11 60 L9 60 L9 12 L5 12 Z" fill="#c9d1da" stroke="#1a1410" stroke-width="1.2" stroke-linejoin="round"/>
  <rect x="8.5" y="14" width="3" height="46" fill="#8a5a2b"/>
</svg>`;
