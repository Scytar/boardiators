// The character sheet dialog: level and XP, the attributes (spend your points),
// the resulting stats, and the equipment slots (empty for now).
// Pure DOM building: app.js owns the profile and passes what to do on a click.

import { STAT_POINTS, EQUIPMENT_SLOTS, MAX_POINTS_PER_STAT, levelOf, pointsForLevel, pointsSpent, bonusFromPoints, xpToNext, MAX_LEVEL } from './arena/progression.js';
import { buildStats, computeDamage } from './arena/stats.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const num = (v, d) => String(Number(v.toFixed(d)));

/** Rebuilds `body` for `profile`. `hearts`: the room's health setting (for the health preview). */
export function renderSheet(body, profile, { hearts, onMove, onReset }) {
  const { level, into, need } = levelOf(profile.xp);
  const total = pointsForLevel(level);
  const free = total - pointsSpent(profile.points);
  const bonus = bonusFromPoints(profile.points);
  const base = buildStats(hearts);
  const now = buildStats(hearts, {}, bonus);

  const head = el('div', 'sheet-head');
  head.append(el('div', 'sheet-level', `Level ${level}`));
  const xp = el('div', 'sheet-xp');
  const bar = el('div', 'sheet-xpbar');
  const fill = el('i');
  fill.style.width = need ? `${Math.min(100, (into / need) * 100)}%` : '100%';
  bar.append(fill);
  xp.append(bar, el('span', '', level >= MAX_LEVEL ? 'Max level' : `${into} / ${need} XP to level ${level + 1}`));
  head.append(xp);
  const pts = el('div', 'sheet-points' + (free > 0 ? ' has' : ''), `${free} point${free === 1 ? '' : 's'} to spend`);
  head.append(pts);

  const table = el('div', 'sheet-stats');
  for (const [key, label, per, unit, dec] of STAT_POINTS) {
    const spent = profile.points[key] ?? 0;
    const row = el('div', 'sheet-row');
    row.append(el('span', 'sheet-name', label));
    row.append(el('span', 'sheet-val', `${num(now[key] ?? 0, dec)}${unit}`));
    const add = spent ? el('span', 'sheet-bonus', `+${num(spent * per, dec)}`) : el('span', 'sheet-bonus');
    row.append(add);
    const minus = el('button', 'sheet-btn', '−');
    minus.type = 'button';
    minus.disabled = spent <= 0;
    minus.ariaLabel = `Take a point out of ${label}`;
    minus.addEventListener('click', () => onMove(key, -1));
    const plus = el('button', 'sheet-btn', '+');
    plus.type = 'button';
    plus.disabled = free <= 0 || spent >= MAX_POINTS_PER_STAT;
    plus.ariaLabel = `Put a point into ${label}`;
    plus.title = `+${num(per, dec)}${unit} per point (${spent}/${MAX_POINTS_PER_STAT})`;
    plus.addEventListener('click', () => onMove(key, 1));
    row.append(minus, el('span', 'sheet-spent', String(spent)), plus);
    table.append(row);
  }

  // what it means in a fight, against a fighter with the base stats
  const swing = computeDamage(100, now, base, 0.99).dmg;
  const crit = computeDamage(100, { ...now, critChance: 100 }, base, 0).dmg;
  const taken = computeDamage(100, base, now, 0.99).dmg;
  const sum = el('p', 'sheet-sum', `A swing deals ${swing} HP (${crit} on a crit). A base fighter's swing deals you ${taken}. You have ${now.health} HP.`);

  const gear = el('div', 'sheet-gear');
  gear.append(el('h3', '', 'Equipment'));
  const slots = el('div', 'sheet-slots');
  for (const [id, name, icon, what] of EQUIPMENT_SLOTS) {
    const s = el('div', 'sheet-slot');
    s.title = `${name}: ${what}`;
    s.dataset.slot = id;
    s.append(el('span', 'sheet-slot-icon', icon), el('b', '', name), el('small', '', 'Empty'));
    slots.append(s);
  }
  gear.append(slots, el('p', 'hint', 'Items are coming: gear for each slot will go here and add to your stats. Hands hold weapons and shields; arms are wearables.'));

  const foot = el('div', 'row');
  const reset = el('button', 'ghost small', 'Reset points');
  reset.type = 'button';
  reset.disabled = pointsSpent(profile.points) === 0;
  reset.addEventListener('click', onReset);
  foot.append(reset);

  body.replaceChildren(
    head,
    el('h3', '', 'Attributes'),
    table,
    sum,
    gear,
    el('p', 'hint', `Earn XP in matches: ${'1 per HP of damage, 30 per kill, 20 for finishing, 60 for winning'}. Each level gives 3 points (next level: ${xpToNext(level)} XP). Saved in this browser.`),
    foot,
  );
}
