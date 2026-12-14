// The character sheet dialog: level and XP, the attributes (spend your points),
// the resulting stats, the equipment slots, and (signed in) the bag and the shop.
// Pure DOM building: app.js owns the profile and passes what to do on a click.

import { STAT_POINTS, EQUIPMENT_SLOTS, levelOf, growthBonus, xpToNext, MAX_LEVEL } from './arena/progression.js';
import { buildStats, computeDamage } from './arena/stats.js';
import { ITEMS, RARITIES, RARITY_IDS, ITEM_STATS, STAT_LABEL, STAT_UNIT, STAT_ICON, STAT_SHORT, MAX_UPGRADE, TIER_LEVELS, requiredLevel, itemStats, itemName, itemIconName, slotIconName, gearBonus, weaponOfItem, BAG_FILTERS, matchesBagFilter, fitsSlot, buyPrice, upgradeCost, sellValue, MATERIALS, ENCHANTS, ENCHANT_IDS, materialFor, upgradeMaterials, enchantCost, craftCost } from './arena/items.js';
import { powerOf, characterPower } from './arena/power.js';
import { attachTip } from './tooltip.js';
import { VERSION } from './version.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
/** A painted icon from assets/ui (an emoji stands in if there is none). */
function iconEl(name, cls, fallback = '') {
  if (!name) return el('span', cls, fallback);
  const i = el('img', cls);
  i.src = `./assets/ui/${name}.png?v=${VERSION}`;
  i.alt = '';
  i.draggable = false;
  return i;
}
const num = (v, d) => String(Number(v.toFixed(d)));

/** A "?" next to a topic: the explanation is its hover pop-up (300 ms delay like every tip). */
export function help(title, ...paras) {
  const b = el('button', 'help', '?');
  b.type = 'button';
  b.ariaLabel = `About ${title}`;
  attachTip(b, () => {
    const d = el('div', 'tip-body');
    d.append(el('b', '', title), ...paras.map((p) => el('p', 'tip-note', p)));
    return d;
  });
  return b;
}

/** Rebuilds `body` for `profile`. `hearts`: the room's health setting (for the health preview). */
export function renderSheet(body, profile, { hearts, onMove, onReset, inv = null, hero = false }) {
  if (inv && inv.tab === 'bag') return renderBag(body, profile, inv);
  if (inv && inv.tab === 'shop') return renderShop(body, profile, inv);
  const { level, into, need } = levelOf(profile.xp);
  const growth = growthBonus(level); // automatic: no points to spend
  const worn = inv ? inv.items.filter((i) => i.slot) : [];
  const gearB = gearBonus(worn.filter((i) => requiredLevel(i) <= level)); // gear above your level does nothing
  const bonus = { ...growth };
  for (const [k, v] of Object.entries(gearB)) bonus[k] = (bonus[k] ?? 0) + v; // worn items count too
  const base = buildStats(hearts);
  const now = buildStats(hearts, {}, bonus);

  const head = el('div', 'sheet-head');
  const lv = el('div', 'sheet-level', `Level ${level}`);
  lv.append(help('Experience', 'XP comes from matches: 1 per HP of damage, 30 per kill, 20 for finishing, 60 for winning.', `Next level: ${xpToNext(level)} XP. ${inv ? 'Saved on the server.' : 'Saved in this browser.'}`));
  head.append(lv);
  const xp = el('div', 'sheet-xp');
  const bar = el('div', 'sheet-xpbar');
  const fill = el('i');
  fill.style.width = need ? `${Math.min(100, (into / need) * 100)}%` : '100%';
  bar.append(fill);
  xp.append(bar, el('span', '', level >= MAX_LEVEL ? 'Max level' : `${into} / ${need} XP to level ${level + 1}`));
  head.append(xp);
  const pw = powerOf(buildStats(5, {}, bonus));
  const powerEl = el('div', 'sheet-power', `⚡ Power ${pw.power}`);
  powerEl.append(help('Power',
    `Offense ×${pw.offense} (crit ×${pw.critFactor}, MP regen ×${pw.mpFactor}) and survival ×${pw.survival}; a new gladiator is 1 and 1.`,
    'Attack × crit × MP regen = offense. (Health + 45 × HP regen) × defense = survival. Power = 100 × √(offense × survival).',
    'Attack pairs with crit chance and MP regen; defense with health and HP regen: gear is how you shape them.'));
  head.append(powerEl);

  const table = el('div', 'sheet-stats');
  for (const [key, label, , unit, dec] of STAT_POINTS) {
    const row = el('div', 'sheet-row');
    row.append(el('span', 'sheet-name', `${STAT_ICON[key]} ${label}`));
    row.append(el('span', 'sheet-val', `${num(now[key] ?? 0, dec)}${unit}`));
    const extra = (growth[key] ?? 0) + (gearB[key] ?? 0);
    row.append(extra ? el('span', 'sheet-bonus', `+${num(extra, dec)}`) : el('span', 'sheet-bonus'));
    row.title = `${label}: ${num(buildStats(hearts)[key] ?? 0, dec)}${unit} base, +${num(growth[key] ?? 0, dec)} from your level${gearB[key] ? `, +${num(gearB[key], dec)} from equipment` : ''}`;
    table.append(row);
  }

  // what it means in a fight, against a fighter with the base stats
  const swing = computeDamage(100, now, base, 0.99).dmg;
  const crit = computeDamage(100, { ...now, critChance: 100 }, base, 0).dmg;
  const taken = computeDamage(100, base, now, 0.99).dmg;
  const attrH = el('h3', 'with-help', 'Attributes');
  attrH.append(help('Attributes', `A swing deals ${swing} HP (${crit} on a crit). A base fighter's swing deals you ${taken}. You have ${now.health} HP.`, 'Your gladiator grows stronger on its own with every level (critical chance every 5th level); equipment comes on top.'));

  const gear = el('div', 'sheet-gear');
  const gearH = el('h3', 'with-help', 'Equipment');
  gearH.append(help('Equipment', inv ? 'Drag items from the 🎒 Bag onto their slot (or press Wear). Worn items add to your stats.' : 'Sign in with Google (main menu) to collect items, earn gold and shop. Guests have no items.'));
  gear.append(gearH);
  const slots = el('div', 'sheet-slots');
  for (const [id, name, icon, what] of EQUIPMENT_SLOTS) {
    const it = worn.find((i) => i.slot === id);
    const s = el('div', 'sheet-slot' + (it ? ' filled' : ''));
    if (it) rarityFrame(s, it.rarity);
    attachTip(s, () => (it ? itemTip(it, { level }) : plainTip(name, what)));
    s.dataset.slot = id;
    if (inv) {
      if (it) { s.draggable = true; s.addEventListener('dragstart', (e) => dragStart(e, it, 'slot')); s.addEventListener('dragend', dragEnd); }
      s.addEventListener('dragover', (e) => {
        if (!dragging || dragging.from !== 'bag' || !fitsSlot(dragging.item, id)) return;
        e.preventDefault(); // allowed here
        s.classList.add('drop-over');
      });
      s.addEventListener('dragleave', () => s.classList.remove('drop-over'));
      s.addEventListener('drop', (e) => {
        e.preventDefault();
        const d = dragging;
        dragEnd();
        if (d && d.from === 'bag' && fitsSlot(d.item, id)) inv.onEquip(d.item.id, id);
      });
    }
    s.append(it ? iconEl(itemIconName(it.def), 'sheet-slot-icon', ITEMS[it.def]?.icon ?? icon) : iconEl(slotIconName(id), 'sheet-slot-icon', icon), el('b', '', name));
    const label = el('small', 'item-name', it ? itemName(it) : 'Empty');
    if (it) label.style.color = RARITIES[it.rarity]?.color;
    s.append(label);
    if (it) {
      const off = el('button', 'sheet-btn', '✕');
      off.type = 'button';
      off.ariaLabel = `Take off ${itemName(it)}`;
      off.addEventListener('click', () => inv.onUnequip(id));
      s.append(off);
    }
    slots.append(s);
  }
  gear.append(slots);


  body.replaceChildren(
    ...(inv && !inv.page ? [tabsBar(inv, 'char', profile)] : []),
    ...(hero ? [heroTop(head, attrH, table, worn.filter((i) => requiredLevel(i) <= level).map(weaponOfItem).find(Boolean) ?? 'sword')] : [head, attrH, table]),
    gear,
  );
}

/** The character page: level, power and attributes on the left, your gladiator (idle animation) beside them. */
function heroTop(head, attrH, table, weapon = 'sword') {
  const left = el('div', 'sheet-left');
  left.append(head, attrH, table);
  const figure = el('div', 'sheet-hero');
  const img = el('img', 'sheet-hero-img');
  img.src = `./assets/ui/${weapon}_idle.gif?v=${VERSION}`; // the idle animation of what you wield
  img.alt = 'Your gladiator';
  img.draggable = false;
  figure.append(img);
  const top = el('div', 'sheet-top');
  top.append(left, figure);
  return top;
}

// ------------------------------------------------------------ Bag & shop ---

const statsLine = (item) => ITEM_STATS.filter((k) => itemStats(item)[k]).map((k) => `${STAT_ICON[k]}${num(itemStats(item)[k], 2)}${STAT_SHORT[k] ?? ''}`).join(' ');


// ---------------------------------------------------------------- hover tips ---

const plainTip = (title, text) => {
  const d = el('div', 'tip-body');
  d.append(el('b', '', title), el('p', 'tip-note', text));
  return d;
};

/** The six stats of `stats` as rows. With `other` (the item it would replace, or {}), each row also shows the change. */
function statRows(stats, other) {
  const rows = el('div', 'tip-rows');
  const keys = ITEM_STATS.filter((k) => stats[k] || (other && other[k]));
  if (!keys.length) rows.append(el('p', 'tip-note', 'No stats'));
  for (const k of keys) {
    const v = stats[k] ?? 0;
    const r = el('div', 'tip-row');
    r.append(el('span', '', `${STAT_ICON[k]} ${STAT_LABEL[k]}`), el('b', '', `${num(v, 2)}${STAT_UNIT[k] ?? ''}`));
    if (other) {
      const d = Math.round((v - (other[k] ?? 0)) * 100) / 100;
      r.append(el('i', d > 0 ? 'up' : d < 0 ? 'down' : 'same', d === 0 ? '=' : `${d > 0 ? '▲ +' : '▼ '}${num(d, 2)}`));
    }
    rows.append(r);
  }
  return rows;
}

/**
 * The pop-up of an item. `ctx`: { level, worn?, compare? }
 *  - compare: the equipment slots to compare with (ids). An item that goes in either accessory slot is
 *    compared with both; the others with the one item worn in their slot (or with an empty slot).
 */
function itemTip(item, ctx) {
  const def = ITEMS[item.def];
  const box = el('div', 'tip-body');
  const head = el('div', 'tip-head');
  const name = el('b', '', `${def?.icon ?? '?'} ${itemName(item)}`);
  name.style.color = RARITIES[item.rarity]?.color;
  head.append(name, el('small', '', `${RARITIES[item.rarity]?.name ?? ''} · ${def?.slot === 'accessory' ? 'Accessory' : EQUIPMENT_SLOTS.find((x) => fitsSlot(item, x[0]))?.[1] ?? ''} · Level ${requiredLevel(item)}${item.up ? ` · +${item.up}` : ''}`));
  box.append(head);
  if (requiredLevel(item) > ctx.level) box.append(el('p', 'tip-warn', `Needs level ${requiredLevel(item)} (you are ${ctx.level}): it adds nothing until then.`));
  const mine = itemStats(item);
  if (!ctx.compare?.length) {
    box.append(statRows(mine));
    return box;
  }
  const slots = ctx.compare;
  const total = (replace) => characterPower(ctx.points, ctx.worn.filter((i) => i.slot !== replace.slot).concat(replace.item ? [{ ...replace.item, slot: replace.slot }] : []), ctx.level).power;
  const power0 = characterPower(ctx.points, ctx.worn, ctx.level);
  for (const slot of slots) {
    const old = ctx.worn.find((i) => i.slot === slot);
    const label = EQUIPMENT_SLOTS.find((x) => x[0] === slot)?.[1] ?? slot;
    const sec = el('div', 'tip-sec');
    sec.append(el('div', 'tip-vs', old ? `Compared with ${label}: ${itemName(old)}` : `${label} is empty`));
    sec.append(statRows(mine, old ? itemStats(old) : {}));
    const after = total({ slot, item });
    const d = after - power0.power;
    const p = el('div', 'tip-row tip-power');
    p.append(el('span', '', '⚡ Power'), el('b', '', `${power0.power} → ${after}`), el('i', d > 0 ? 'up' : d < 0 ? 'down' : 'same', d === 0 ? '=' : `${d > 0 ? '▲ +' : '▼ '}${d}`));
    sec.append(p);
    box.append(sec);
  }
  return box;
}

/** Slots an item would be compared with: its own slot (both accessory slots for accessories). Worn items are not compared. */
function compareSlots(item) {
  return item.slot ? [] : EQUIPMENT_SLOTS.map((x) => x[0]).filter((id) => fitsSlot(item, id));
}

/** How the bag can be ordered. */
export const BAG_SORTS = [
  ['recent', 'Newest'],
  ['level', 'Level'],
  ['rarity', 'Rarity'],
  ...ITEM_STATS.map((k) => [k, `${STAT_ICON[k]} ${STAT_LABEL[k]} (highest)`]),
];
let bagFilter = 'all';
try { bagFilter = localStorage.getItem('bd-bag-filter') || 'all'; } catch { /* no storage */ }
if (!BAG_FILTERS.some(([id]) => id === bagFilter)) bagFilter = 'all';
let bagSort = 'recent';
try { bagSort = localStorage.getItem('bd-bag-sort') || 'recent'; } catch { /* no storage */ }
if (!BAG_SORTS.some(([id]) => id === bagSort)) bagSort = 'recent';

/** The bag ordered by `how`; worn items always stay on top. Highest first; ties broken by level, rarity, then newest. */
export function sortBag(items, how) {
  const rar = (i) => RARITY_IDS.indexOf(i.rarity);
  const key = { recent: () => 0, level: (i) => requiredLevel(i), rarity: rar }[how] ?? ((i) => itemStats(i)[how] ?? 0);
  return [...items].sort((a, b) => Number(Boolean(b.slot)) - Number(Boolean(a.slot)) || key(b) - key(a) || requiredLevel(b) - requiredLevel(a) || rar(b) - rar(a) || b.id - a.id);
}

// Drag and drop: a bag item can be dropped on a slot it fits to wear it; a worn item dropped on the bag takes it off.
let dragging = null; // { item, from: 'bag' | 'slot' }
function dragEnd() {
  dragging = null;
  for (const e of document.querySelectorAll('.drop-ok, .drop-no, .drop-over')) e.classList.remove('drop-ok', 'drop-no', 'drop-over');
}
function dragStart(e, item, from) {
  dragging = { item, from };
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', String(item.id)); } catch { /* fine */ }
  setTimeout(() => {
    if (!dragging) return;
    if (from === 'bag') for (const sl of document.querySelectorAll('.sheet-slot[data-slot]')) sl.classList.add(fitsSlot(item, sl.dataset.slot) ? 'drop-ok' : 'drop-no');
    else for (const b of document.querySelectorAll('.bag-list')) b.classList.add('drop-ok');
  }, 0);
}

function tabsBar(inv, current, profile) {
  const bar = el('div', 'sheet-tabs');
  // on the character PAGE the sheet is always on the left, so the tabs are only Bag and Shop
  for (const [id, label] of [['char', '📜 Character'], ['bag', `🎒 Bag (${inv.items.length})`], ['shop', '🏪 Shop']].filter(([id]) => !inv.page || id !== 'char')) {
    const b = el('button', 'sheet-tab' + (id === current ? ' on' : ''), label);
    b.type = 'button';
    b.addEventListener('click', () => inv.onTab(id));
    bar.append(b);
  }
  const gold = el('span', 'sheet-gold', `🪙 ${profile.gold ?? 0}`);
  gold.append(help('Gold and drops', current === 'shop'
    ? `The shop sells plain Common gear up to the next tier (you are level ${levelOf(profile.xp).level}). Every item has a required level: the higher it is, the bigger the stats. Rarer items and enchantments come from the campaign; upgrade any item in the Bag.`
    : 'Matches pay gold (PvP pays XP and gold only). Items drop in the campaign and come back from expeditions: use spare ones in ⚒ Refine (main menu). Selling gives back half an item\'s worth.'));
  bar.append(gold);
  return bar;
}

/** "🪵 12 · 🟫 3": what you carry (only the minerals you have). */
function matsLine(inv) {
  const have = Object.entries(inv.materials ?? {}).filter(([, n]) => n > 0);
  return el('p', 'sheet-mats', have.length ? have.map(([id, n]) => `${MATERIALS[id]?.icon ?? ''} ${n} ${MATERIALS[id]?.name ?? id}`).join(' · ') : 'No minerals yet: send your gladiator on an expedition (main menu) to bring some back.');
}

let sellMode = false; // the bag is picking items to sell
const sellPick = new Set(); // ids picked in sell mode
/** Leaves sell mode (after a confirmed sale). */
export function endSellMode() { sellMode = false; sellPick.clear(); }
let enchantFor = null; // id of the bag item whose enchant options are open

/** Border + glow in the item's rarity colour; the glow grows with the rarity (styles.css: [data-rarity]). */
export function rarityFrame(node, rarity) {
  if (!RARITIES[rarity]) return;
  node.dataset.rarity = rarity;
  node.style.setProperty('--rc', RARITIES[rarity].color);
}

function itemRow(item, buttons, tip = null) {
  const row = el('div', 'item-row');
  rarityFrame(row, item.rarity);
  if (tip) attachTip(row, () => itemTip(item, tip));
  const name = el('b', 'item-name', itemName(item));
  name.style.color = RARITIES[item.rarity]?.color;
  const info = el('div', 'item-info');
  info.append(name, el('small', '', `Lv ${requiredLevel(item)} · ${statsLine(item) || '—'}`));
  row.append(iconEl(itemIconName(item.def), 'item-ico', ITEMS[item.def]?.icon ?? '?'), info);
  if (buttons.length) {
    const actions = el('div', 'item-actions');
    actions.append(...buttons);
    row.append(actions);
  }
  return row;
}

function button(text, onClick, { disabled = false, title = '' } = {}) {
  const b = el('button', 'ghost small', text);
  b.type = 'button';
  b.disabled = disabled;
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

function renderBag(body, profile, inv) {
  const gold = profile.gold ?? 0;
  const list = el('div', 'item-list bag-list');
  list.addEventListener('dragover', (e) => { if (dragging?.from === 'slot') e.preventDefault(); });
  list.addEventListener('drop', (e) => {
    e.preventDefault();
    const d = dragging;
    dragEnd();
    if (d?.from === 'slot') inv.onUnequip(d.item.slot);
  });
  const items = sortBag(inv.items, bagSort).filter((i) => matchesBagFilter(i, bagFilter));
  const level = levelOf(profile.xp).level;
  const worn = inv.items.filter((i) => i.slot);
  const filter = el('label', 'bag-sort', 'Show ');
  const fpick = el('select');
  for (const [id, label] of BAG_FILTERS) fpick.append(Object.assign(el('option', '', label), { value: id }));
  fpick.value = bagFilter;
  fpick.ariaLabel = 'Filter the bag by equipment type';
  fpick.addEventListener('change', () => {
    bagFilter = fpick.value;
    try { localStorage.setItem('bd-bag-filter', bagFilter); } catch { /* fine */ }
    renderBag(body, profile, inv);
  });
  filter.append(fpick);
  const sorter = el('label', 'bag-sort', 'Sort by ');
  const pick = el('select');
  for (const [id, label] of BAG_SORTS) pick.append(Object.assign(el('option', '', label), { value: id }));
  pick.value = bagSort;
  pick.ariaLabel = 'Sort the bag';
  pick.addEventListener('change', () => {
    bagSort = pick.value;
    try { localStorage.setItem('bd-bag-sort', bagSort); } catch { /* fine */ }
    renderBag(body, profile, inv);
  });
  sorter.append(pick);
  const sellable = items.filter((i) => !i.slot);
  for (const id of [...sellPick]) if (!sellable.some((i) => i.id === id)) sellPick.delete(id);
  const sellToggle = el('button', 'ghost small sell-toggle' + (sellMode ? ' on' : ''), sellMode ? '✖ Cancel' : '💰 Sell');
  sellToggle.type = 'button';
  sellToggle.title = sellMode ? 'Leave sell mode' : 'Pick several items and sell them at once';
  sellToggle.disabled = !sellable.length && !sellMode;
  sellToggle.addEventListener('click', () => { sellMode = !sellMode; sellPick.clear(); enchantFor = null; renderBag(body, profile, inv); });
  const bar = el('div', 'bag-bar');
  bar.append(filter, sorter, sellToggle);
  let wornShown = false;
  let gapped = false;
  for (const it of items) {
    if (it.slot) wornShown = true;
    else if (wornShown && !gapped) { // a clear gap between what you wear and the rest of the bag
      gapped = true;
      list.append(el('div', 'bag-gap'));
    }
    const buttons = [];
    if (sellMode) { /* no actions while picking */ } else if (it.slot) buttons.push(button('Take off', () => inv.onUnequip(it.slot)));
    else {
      const free = EQUIPMENT_SLOTS.map((s) => s[0]).filter((id) => fitsSlot(it, id));
      const target = free.find((id) => !inv.items.some((i) => i.slot === id)) ?? free[0];
      const need = requiredLevel(it);
      const low = levelOf(profile.xp).level < need;
      buttons.push(button(low ? `Lv ${need}` : 'Wear', () => inv.onEquip(it.id, target), { disabled: low, title: low ? `Needs level ${need}` : `Wear in ${EQUIPMENT_SLOTS.find((s) => s[0] === target)?.[1]}` }));
    }
    const cost = upgradeCost(it);
    const mat = materialFor(requiredLevel(it));
    const mats = upgradeMaterials(it);
    const haveMat = inv.materials?.[mat] ?? 0;
    const upBtn = button(cost ? `⬆ ${cost} 🪙 ${mats}${MATERIALS[mat].icon}` : 'Max', () => inv.onUpgrade(it.id, { title: `Upgrade to +${(it.up ?? 0) + 1}?`, text: `${itemName(it)} costs ${cost} gold and ${mats} ${MATERIALS[mat].name}. The gold and minerals are spent for good.`, ok: 'Upgrade' }), { disabled: !cost || gold < cost || haveMat < mats, title: cost ? `Upgrade to +${(it.up ?? 0) + 1}: ${cost} gold and ${mats} ${MATERIALS[mat].name} (you have ${haveMat}). Each level adds 10% of the base stats, max +${MAX_UPGRADE}` : 'Fully upgraded' });
    upBtn.classList.add('up');
    if (!sellMode) buttons.push(upBtn);
    if (!sellMode && RARITIES[it.rarity]?.enchants > 0) buttons.push(button('✨', () => { enchantFor = enchantFor === it.id ? null : it.id; renderBag(body, profile, inv); }, { title: 'Enchant' }));
    const row = itemRow(it, buttons, { level, worn, points: profile.points, compare: compareSlots(it) });
    if (sellMode) {
      if (it.slot) { row.classList.add('worn', 'locked'); row.title = 'Worn items cannot be sold: take it off first'; }
      else {
        row.classList.add('sellable');
        row.classList.toggle('picked', sellPick.has(it.id));
        row.addEventListener('click', () => { if (sellPick.has(it.id)) sellPick.delete(it.id); else sellPick.add(it.id); renderBag(body, profile, inv); });
      }
    } else if (it.slot) row.classList.add('worn');
    else { row.draggable = true; row.addEventListener('dragstart', (e) => dragStart(e, it, 'bag')); row.addEventListener('dragend', dragEnd); }
    list.append(row);
    if (!sellMode && enchantFor === it.id) {
      const opts = el('div', 'enchant-opts');
      for (const id of ENCHANT_IDS) {
        const c = enchantCost(it, id);
        const m = MATERIALS[mat];
        const label = c.error ? `${ENCHANTS[id].name}` : `${ENCHANTS[id].name} ${['', 'I', 'II', 'III'][c.level]}: ${c.gold} 🪙 ${c.materials}${m.icon}`;
        opts.append(button(label, () => inv.onEnchant(it.id, id, { title: `${ENCHANTS[id].name}?`, text: `${itemName(it)}: ${label.replace(/^[^:]*: /, '') || ''} will be spent. An enchant replaces any enchant of the same kind.`, ok: 'Enchant' }), { disabled: Boolean(c.error) || gold < c.gold || haveMat < c.materials, title: c.error ?? `${ENCHANTS[id].name}: +${ENCHANTS[id].per} ${STAT_ICON[ENCHANTS[id].stat]} ${STAT_LABEL[ENCHANTS[id].stat]} per level, scaled by the item's level` }));
      }
      list.append(opts);
    }
  }
  if (!items.length) list.append(el('p', 'hint', inv.items.length ? 'Nothing of that kind in your bag.' : 'Your bag is empty. Win matches to find items, or buy some in the shop.'));
  const parts = [tabsBar(inv, 'bag', profile), matsLine(inv), bar, list];
  if (sellMode) {
    const picked = sellable.filter((i) => sellPick.has(i.id));
    const total = picked.reduce((n, i) => n + sellValue(i), 0);
    const foot = el('div', 'sell-bar');
    foot.append(el('span', 'sell-sum', picked.length ? `${picked.length} selected · ${total} 🪙` : 'Tap the items you want to sell'));
    const all = button(picked.length === sellable.length ? 'Clear' : 'Select all', () => { if (picked.length === sellable.length) sellPick.clear(); else for (const i of sellable) sellPick.add(i.id); renderBag(body, profile, inv); });
    const go = el('button', 'primary small', `Sell ${picked.length || ''} 🪙 ${total || ''}`.replace(/\s+/g, ' ').trim());
    go.type = 'button';
    go.disabled = !picked.length;
    go.addEventListener('click', () => {
      const names = picked.map((i) => itemName(i));
      inv.onSellMany(picked.map((i) => i.id), { title: `Sell ${picked.length} item${picked.length === 1 ? '' : 's'}?`, text: `You get ${total} gold. This cannot be undone.`, lines: names.length > 8 ? [...names.slice(0, 7), `…and ${names.length - 7} more`] : names, ok: `Sell for ${total} 🪙`, danger: true });
    });
    foot.append(all, go);
    parts.push(foot);
  }
  body.replaceChildren(...parts);
}

let shopKind = 'hands'; // which kind of item the shop shows

/** Shop filters: one per equipment slot (the two accessory slots share one). */
const SHOP_KINDS = [['hands', '⚔ Weapon'], ['arms', '🧤 Hands'], ['head', '⛑ Head'], ['body', '🦺 Body'], ['legs', '👖 Pants'], ['feet', '🥾 Boots'], ['accessory', '📿 Accessories']];

function renderShop(body, profile, inv) {
  const gold = profile.gold ?? 0;
  const level = levelOf(profile.xp).level;
  const upTo = TIER_LEVELS.find((l) => l > level) ?? TIER_LEVELS[TIER_LEVELS.length - 1]; // your tier and the next one to aim for
  const filters = el('div', 'sheet-tabs');
  for (const [id, label] of SHOP_KINDS) {
    const b = el('button', 'sheet-tab' + (id === shopKind ? ' on' : ''), label);
    b.type = 'button';
    b.addEventListener('click', () => { shopKind = id; renderShop(body, profile, inv); });
    filters.append(b);
  }
  const list = el('div', 'item-list');
  for (const [def, d] of Object.entries(ITEMS)) {
    if (d.slot !== shopKind || d.level > upTo) continue;
    const price = buyPrice(def);
    const low = level < d.level;
    const cr = craftCost(def);
    const m = MATERIALS[materialFor(d.level)];
    const row = itemRow({ def, rarity: 'common', enchants: [], up: 0 }, [
      button(`Buy ${price} 🪙`, () => inv.onBuy(def), { disabled: gold < price, title: low ? `You can wear it from level ${d.level}` : '' }),
      button(`Craft ${cr.gold} 🪙 ${cr.materials}${m.icon}`, () => inv.onCraft(def), { disabled: gold < cr.gold || (inv.materials?.[materialFor(d.level)] ?? 0) < cr.materials, title: `Craft it from ${cr.materials} ${m.name} and ${cr.gold} gold` }),
    ], { level, worn: inv.items.filter((i) => i.slot), points: profile.points, compare: compareSlots({ def }) });
    if (low) row.classList.add('locked');
    list.append(row);
  }
  body.replaceChildren(tabsBar(inv, 'shop', profile), matsLine(inv), filters, list);
}
