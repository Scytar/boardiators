// The refinement page (main menu → ⚒ Refine): pick an item, pick other items from the bag to
// sacrifice, and when their refine points reach the cost the item goes up a refine level.
// Pure DOM building: app.js owns the account and passes `onRefine(itemId, fodderIds)`.

import { help, rarityFrame } from './sheet.js';
import { ITEMS, RARITIES, MAX_REFINE, REFINE_BONUS, ITEM_STATS, STAT_ICON, STAT_SHORT, requiredLevel, itemStats, itemName, fodderValue, refineCost } from './arena/items.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const num = (v) => String(Number(v.toFixed(2)));

let targetId = null;
let fodder = new Set();

const statsText = (stats) => ITEM_STATS.filter((k) => stats[k]).map((k) => `${STAT_ICON[k]}${num(stats[k])}${STAT_SHORT[k] ?? ''}`).join(' ') || '—';

function row(item, extra = []) {
  const r = el('div', 'item-row');
  rarityFrame(r, item.rarity);
  const name = el('b', 'item-name', `${ITEMS[item.def]?.icon ?? '?'} ${itemName(item)}${item.ref ? ` ✦${item.ref}` : ''}`);
  name.style.color = RARITIES[item.rarity]?.color;
  const info = el('div', 'item-info');
  info.append(name, el('small', '', `Lv ${requiredLevel(item)} · ${statsText(itemStats(item))}`));
  r.append(info, ...extra);
  return r;
}

/** Draws the page into `root` (two columns). */
/** Forget the picked sacrifices (after a confirmed refine). */
export function clearFodder() { fodder.clear(); }

export function renderRefine(root, { items, onRefine }) {
  if (!items.some((i) => i.id === targetId)) targetId = null;
  fodder = new Set([...fodder].filter((id) => id !== targetId && items.some((i) => i.id === id && !i.slot)));
  const draw = () => renderRefine(root, { items, onRefine });
  const left = el('div', 'page-col sheet-body');
  const right = el('div', 'page-col sheet-body');

  left.append(el('h3', '', '1 · Item to refine'));
  const list = el('div', 'item-list');
  for (const it of [...items].sort((a, b) => requiredLevel(b) - requiredLevel(a) || b.id - a.id)) {
    const r = row(it);
    r.classList.toggle('selected', it.id === targetId);
    if (it.slot) r.classList.add('worn');
    r.tabIndex = 0;
    r.addEventListener('click', () => { targetId = it.id; fodder.clear(); draw(); });
    list.append(r);
  }
  if (!items.length) list.append(el('p', 'hint', 'No items yet: play the campaign or send your gladiator on an expedition.'));
  left.append(list);

  const target = items.find((i) => i.id === targetId);
  const rh = el('h3', 'with-help', '2 · Sacrifice items');
  rh.append(help('Refinement', 'Every refine level adds 6% of the item\'s base stats (max ✦10), on top of upgrades.', 'The items you sacrifice come from the campaign and expeditions. They are destroyed; worn items are safe. Points = rarity × tier.'));
  right.append(rh);
  if (!target) right.append(el('p', 'hint', 'Pick the item to refine on the left.'));
  else {
    const cost = refineCost(target);
    const next = { ...target, ref: (target.ref ?? 0) + 1 };
    right.append(row(target));
    if (!cost) right.append(el('p', 'hint', `Fully refined (✦${MAX_REFINE}).`));
    else {
      const have = [...fodder].reduce((n, id) => n + fodderValue(items.find((i) => i.id === id)), 0);
      right.append(el('p', 'hint', `✦${target.ref ?? 0} → ✦${next.ref}: ${statsText(itemStats(next))} (+${Math.round(REFINE_BONUS * 100)}% of base stats)`));
      const bar = el('div', 'sheet-xpbar');
      const fill = el('i');
      fill.style.width = `${Math.min(100, (have / cost) * 100)}%`;
      bar.append(fill);
      right.append(bar, el('p', 'sheet-points' + (have >= cost ? ' has' : ''), `${have} / ${cost} refine points`));
      const go = el('button', 'primary', `Refine to ✦${next.ref}`);
      go.type = 'button';
      go.disabled = have < cost;
      go.addEventListener('click', () => {
        const ids = [...fodder];
        const names = ids.map((id) => itemName(items.find((i) => i.id === id)));
        onRefine(target.id, ids, { title: `Refine to ✦${next.ref}?`, text: `${itemName(target)} gets stronger, but the ${ids.length} item${ids.length === 1 ? '' : 's'} below are destroyed for good.`, lines: names.length > 8 ? [...names.slice(0, 7), `…and ${names.length - 7} more`] : names, ok: 'Refine', danger: true });
      });
      const auto = el('button', 'ghost small', 'Pick the cheapest enough');
      auto.type = 'button';
      auto.addEventListener('click', () => {
        fodder.clear();
        let sum = 0;
        for (const it of items.filter((i) => !i.slot && i.id !== target.id).sort((a, b) => fodderValue(a) - fodderValue(b) || a.id - b.id)) {
          if (sum >= cost) break;
          fodder.add(it.id);
          sum += fodderValue(it);
        }
        draw();
      });
      const bar2 = el('div', 'row');
      bar2.append(auto, go);
      right.append(bar2);
      const fl = el('div', 'item-list');
      for (const it of items.filter((i) => !i.slot && i.id !== target.id).sort((a, b) => fodderValue(a) - fodderValue(b) || a.id - b.id)) {
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = fodder.has(it.id);
        cb.ariaLabel = `Sacrifice ${itemName(it)}`;
        const r = row(it, [el('span', 'sheet-gold', `+${fodderValue(it)}`), cb]);
        r.classList.toggle('selected', cb.checked);
        const toggle = () => { if (fodder.has(it.id)) fodder.delete(it.id); else fodder.add(it.id); draw(); };
        cb.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
        r.addEventListener('click', toggle);
        fl.append(r);
      }
      if (!fl.children.length) fl.append(el('p', 'hint', 'Nothing in the bag to sacrifice.'));
      right.append(fl);
    }
  }
  root.replaceChildren(left, right);
}
