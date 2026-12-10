// The path of a floating damage number: it is thrown up and sideways, rises to a peak, then falls.
// Sideways it always travels the way the blow went (from the attacker towards the victim), at a random
// speed under a cap; up and down is plain gravity.

export const POPUP_ARC = {
  normal: { life: 1.1, apex: 44, maxVx: 70 },
  crit: { life: 1.5, apex: 64, maxVx: 95 },
  minVxShare: 0.3, // the slowest throw is this share of the cap
  peakAt: 0.42, // share of the life at which the number is highest
};

/** A new throw: { vx (px/s, signed by `dir`), vy (px/s, up is negative), g (px/s²), life }. `rand` gives [0, 1). */
export function throwPopup(dir, crit = false, rand = Math.random) {
  const a = crit ? POPUP_ARC.crit : POPUP_ARC.normal;
  const tp = a.life * POPUP_ARC.peakAt;
  const g = (2 * a.apex) / (tp * tp);
  const speed = a.maxVx * (POPUP_ARC.minVxShare + (1 - POPUP_ARC.minVxShare) * rand());
  return { vx: (dir < 0 ? -1 : 1) * speed, vy: -g * tp, g, life: a.life };
}

/** Where the number is `age` seconds after the throw, relative to where it started. */
export const popupAt = (t, age) => ({ dx: t.vx * age, dy: t.vy * age + 0.5 * t.g * age * age });
