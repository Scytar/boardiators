// The character sheet dialog: level and XP, the attributes (spend your points),
// the resulting stats, the equipment slots, and (signed in) the bag and the shop.
// Pure DOM building: app.js owns the profile and passes what to do on a click.

import { STAT_POINTS, EQUIPMENT_SLOTS, MAX_POINTS_PER_STAT, levelOf, pointsForLevel, pointsSpent, bonusFromPoints, xpToNext, MAX_LEVEL } from './arena/progression.js';
import { buildStats, computeDamage } from './arena/stats.js';
import { ITEMS, RARITIES, ITEM_STATS, STAT_LABEL, STAT_UNIT, MAX_UPGRADE, TIER_LEVELS, requiredLevel, itemStats, itemName, gearBonus, fitsSlot, buyPrice, upgradeCost, sellValue, MATERIALS, ENCHANTS, ENCHANT_IDS, materialFor, upgradeMaterials, enchantCost, craftCost } from './arena/items.js';
import { powerOf } from './arena/power.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const num = (v, d) => String(Number(v.toFixed(d)));

/** Rebuilds `body` for `profile`. `hearts`: the room's health setting (for the health preview). */
export function renderSheet(body, profile, { hearts, onMove, onReset, inv = null }) {
  if (inv && inv.tab === 'bag') return renderBag(body, profile, inv);
  if (inv && inv.tab === 'shop') return renderShop(body, profile, inv);
  const { level, into, need } = levelOf(profile.xp);
  const total = pointsForLevel(level);
  const free = total - pointsSpent(profile.points);
  const worn = inv ? inv.items.filter((i) => i.slot) : [];
  const gearB = gearBonus(worn.filter((i) => requiredLevel(i) <= level)); // gear above your level does nothing
  const bonus = bonusFromPoints(profile.points);
  for (const [k, v] of Object.entries(gearB)) bonus[k] = (bonus[k] ?? 0) + v; // worn items count too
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
  const pw = powerOf(buildStats(5, {}, bonus));
  const powerEl = el('div', 'sheet-power', `⚡ Power ${pw.power}`);
  powerEl.title = `Offense ×${pw.offense} · Survival ×${pw.survival} (a new gladiator is 1 and 1)\nAttack × crit (×${pw.critFactor}) × MP regen (×${pw.mpFactor}) = offense\n(Health + 45 × HP regen) × defense = survival\nPower = 100 × √(offense × survival)`;
  head.append(powerEl);

  const table = el('div', 'sheet-stats');
  for (const [key, label, per, unit, dec] of STAT_POINTS) {
    const spent = profile.points[key] ?? 0;
    const row = el('div', 'sheet-row');
    row.append(el('span', 'sheet-name', label));
    row.append(el('span', 'sheet-val', `${num(now[key] ?? 0, dec)}${unit}`));
    const extra = spent * per + (gearB[key] ?? 0);
    const add = extra ? el('span', 'sheet-bonus', `+${num(extra, dec)}`) : el('span', 'sheet-bonus');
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
  const synergy = el('p', 'hint', `Power ${pw.power}: offense ×${pw.offense} (crit ×${pw.critFactor}, MP regen ×${pw.mpFactor}) and survival ×${pw.survival}. Attack pairs with crit chance and MP regen; defense with health and HP regen: spread your points to make them work together.`);
  const sum = el('p', 'sheet-sum', `A swing deals ${swing} HP (${crit} on a crit). A base fighter's swing deals you ${taken}. You have ${now.health} HP.`);

  const gear = el('div', 'sheet-gear');
  gear.append(el('h3', '', 'Equipment'));
  const slots = el('div', 'sheet-slots');
  for (const [id, name, icon, what] of EQUIPMENT_SLOTS) {
    const it = worn.find((i) => i.slot === id);
    const s = el('div', 'sheet-slot' + (it ? ' filled' : ''));
    s.title = it ? statsLine(it) : `${name}: ${what}`;
    s.dataset.slot = id;
    s.append(el('span', 'sheet-slot-icon', it ? ITEMS[it.def]?.icon ?? icon : icon), el('b', '', name));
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
  gear.append(slots, el('p', 'hint', inv ? 'Wear items from the 🎒 Bag tab. Worn items add to your stats.' : 'Sign in with Google (main menu) to collect items, earn gold and shop. Guests have no items.'));

  const foot = el('div', 'row');
  const reset = el('button', 'ghost small', 'Reset points');
  reset.type = 'button';
  reset.disabled = pointsSpent(profile.points) === 0;
  reset.addEventListener('click', onReset);
  foot.append(reset);

  body.replaceChildren(
    ...(inv ? [tabsBar(inv, 'char', profile)] : []),
    head,
    el('h3', '', 'Attributes'),
    table,
    sum,
    synergy,
    gear,
    el('p', 'hint', `Earn XP in matches: ${'1 per HP of damage, 30 per kill, 20 for finishing, 60 for winning'}. Each level gives 3 points (next level: ${xpToNext(level)} XP). ${inv ? 'Saved on the server.' : 'Saved in this browser.'}`),
    foot,
  );
}

// ------------------------------------------------------------ Bag & shop ---

const statsLine = (item) => ITEM_STATS.filter((k) => itemStats(item)[k]).map((k) => `+${num(itemStats(item)[k], 2)}${STAT_UNIT[k] ?? ''} ${STAT_LABEL[k]}`).join(' · ');

function tabsBar(inv, current, profile) {
  const bar = el('div', 'sheet-tabs');
  for (const [id, label] of [['char', '📜 Character'], ['bag', `🎒 Bag (${inv.items.length})`], ['shop', '🏪 Shop']]) {
    const b = el('button', 'sheet-tab' + (id === current ? ' on' : ''), label);
    b.type = 'button';
    b.addEventListener('click', () => inv.onTab(id));
    bar.append(b);
  }
  bar.append(el('span', 'sheet-gold', `🪙 ${profile.gold ?? 0}`));
  return bar;
}

/** "🪵 12 · 🟫 3": what you carry (only the minerals you have). */
function matsLine(inv) {
  const have = Object.entries(inv.materials ?? {}).filter(([, n]) => n > 0);
  return el('p', 'sheet-mats', have.length ? have.map(([id, n]) => `${MATERIALS[id]?.icon ?? ''} ${n} ${MATERIALS[id]?.name ?? id}`).join(' · ') : 'No minerals yet: send your gladiator on an expedition (main menu) to bring some back.');
}

let enchantFor = null; // id of the bag item whose enchant options are open

function itemRow(item, buttons) {
  const row = el('div', 'item-row');
  const name = el('b', 'item-name', `${ITEMS[item.def]?.icon ?? '?'} ${itemName(item)}`);
  name.style.color = RARITIES[item.rarity]?.color;
  const info = el('div', 'item-info');
  info.append(name, el('small', '', `Lv ${requiredLevel(item)} · ${statsLine(item) || '—'}`));
  row.append(info, ...buttons);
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
  const list = el('div', 'item-list');
  const items = [...inv.items].sort((a, b) => Number(Boolean(b.slot)) - Number(Boolean(a.slot)) || b.id - a.id);
  for (const it of items) {
    const buttons = [];
    if (it.slot) buttons.push(button('Take off', () => inv.onUnequip(it.slot)));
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
    buttons.push(button(cost ? `⬆ ${cost} 🪙 ${mats}${MATERIALS[mat].icon}` : 'Max', () => inv.onUpgrade(it.id), { disabled: !cost || gold < cost || haveMat < mats, title: cost ? `Upgrade to +${(it.up ?? 0) + 1}: ${cost} gold and ${mats} ${MATERIALS[mat].name} (you have ${haveMat}). Each level adds 10% of the base stats, max +${MAX_UPGRADE}` : 'Fully upgraded' }));
    if (RARITIES[it.rarity]?.enchants > 0) buttons.push(button('✨', () => { enchantFor = enchantFor === it.id ? null : it.id; renderBag(body, profile, inv); }, { title: 'Enchant' }));
    if (!it.slot) buttons.push(button(`Sell ${sellValue(it)} 🪙`, () => inv.onSell(it.id)));
    const row = itemRow(it, buttons);
    if (it.slot) row.classList.add('worn');
    list.append(row);
    if (enchantFor === it.id) {
      const opts = el('div', 'enchant-opts');
      for (const id of ENCHANT_IDS) {
        const c = enchantCost(it, id);
        const m = MATERIALS[mat];
        const label = c.error ? `${ENCHANTS[id].name}` : `${ENCHANTS[id].name} ${['', 'I', 'II', 'III'][c.level]}: ${c.gold} 🪙 ${c.materials}${m.icon}`;
        opts.append(button(label, () => inv.onEnchant(it.id, id), { disabled: Boolean(c.error) || gold < c.gold || haveMat < c.materials, title: c.error ?? `${ENCHANTS[id].name}: +${ENCHANTS[id].per} ${STAT_LABEL[ENCHANTS[id].stat]} per level, scaled by the item's level` }));
      }
      list.append(opts);
    }
  }
  if (!items.length) list.append(el('p', 'hint', 'Your bag is empty. Win matches to find items, or buy some in the shop.'));
  body.replaceChildren(tabsBar(inv, 'bag', profile), matsLine(inv), list, el('p', 'hint', 'You earn gold and sometimes an item at the end of every match. Selling gives back half an item\'s worth.'));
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
    ]);
    if (low) row.classList.add('locked');
    list.append(row);
  }
  body.replaceChildren(tabsBar(inv, 'shop', profile), matsLine(inv), filters, list, el('p', 'hint', `The shop sells plain Common gear up to the next tier (you are level ${level}). Every item has a required level: the higher it is, the bigger the stats. Rarer items and enchantments come from matches; upgrade any item in the Bag.`));
}
