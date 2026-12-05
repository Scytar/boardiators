// The Expeditions dialog: the running expedition (countdown, collect), and the nine places
// you can send your gladiator to for 8 or 24 hours. DOM only; app.js passes what to do.

import { EXPEDITIONS, DURATIONS, MIN_POWER_RATIO, estimateReward, checkStart } from './arena/expeditions.js';
import { MATERIALS } from './arena/items.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function fmtDuration(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}
const rewardText = (r) => `${MATERIALS[r.material].icon} ${r.qty} ${MATERIALS[r.material].name} · 🪙 ${r.gold}`;

/** `st`: { level, power, expedition, materials, now (server ms) }. `on`: { start(id, hours), claim(), abandon() }. */
export function renderExpeditions(body, st, on) {
  const kids = [];
  const mats = Object.entries(st.materials ?? {}).filter(([, n]) => n > 0);
  kids.push(el('p', 'sheet-mats', mats.length ? mats.map(([id, n]) => `${MATERIALS[id].icon} ${n} ${MATERIALS[id].name}`).join(' · ') : 'No minerals yet.'));
  kids.push(el('p', 'hint', `Your Power: ${st.power} · level ${st.level}. Minerals are spent to craft, enchant and upgrade gear (Character → Bag / Shop).`));

  const run = st.expedition;
  if (run) {
    const exp = EXPEDITIONS[run.id - 1];
    const box = el('div', 'exp-run');
    const left = run.endsAt - st.now;
    box.append(el('b', '', `${exp.icon} ${exp.name} (${run.hours} h)`));
    const t = el('span', 'exp-timer', left > 0 ? `Back in ${fmtDuration(left)}` : 'Your gladiator is back!');
    t.dataset.endsAt = String(run.endsAt);
    box.append(t, el('small', '', `Bringing ${rewardText(run.reward)}`));
    const b = el('button', left > 0 ? 'ghost small' : 'primary small', left > 0 ? 'Call back (lose the loot)' : 'Collect');
    b.type = 'button';
    b.addEventListener('click', () => (left > 0 ? on.abandon() : on.claim()));
    box.append(b);
    kids.push(box);
  }

  const list = el('div', 'exp-list');
  for (const e of EXPEDITIONS) {
    const row = el('div', 'exp-row');
    const need = Math.ceil(e.power * MIN_POWER_RATIO);
    const info = el('div', 'item-info');
    info.append(el('b', 'item-name', `${e.icon} ${e.name}`));
    info.append(el('small', '', `Recommended: level ${e.level} · Power ${e.power} — drops ${MATERIALS[e.material].icon} ${MATERIALS[e.material].name}`));
    const ratio = st.power / e.power;
    const fit = ratio >= 1 ? 'good' : ratio >= 0.75 ? 'ok' : 'hard';
    info.append(el('small', `exp-fit ${fit}`, `Your Power is ${Math.round(ratio * 100)}% of recommended${ratio < 1 ? ' (less loot)' : ratio >= 2 ? ' (+50% loot, the maximum)' : ratio > 1 ? ` (+${Math.round(Math.min(ratio - 1, 1) * 50)}% loot)` : ''}`));
    row.append(info);
    for (const h of Object.keys(DURATIONS).map(Number)) {
      const err = run ? 'Already on an expedition' : checkStart(e, h, st.level, st.power);
      const r = estimateReward(e, h, st.power);
      const b = el('button', 'ghost small', `${h} h`);
      b.type = 'button';
      b.disabled = Boolean(err);
      b.title = err ?? `About ${rewardText(r)}`;
      b.append(el('small', '', ` ~${r.qty}${MATERIALS[e.material].icon}`));
      b.addEventListener('click', () => on.start(e.id, h));
      row.append(b);
    }
    if (st.level < e.minLevel || st.power < need) row.classList.add('locked');
    list.append(row);
  }
  kids.push(list);
  kids.push(el('p', 'hint', `You can go from level (recommended − 4) and with at least ${Math.round(MIN_POWER_RATIO * 100)}% of the recommended Power. The loot is decided when you leave. 24 h pays ${DURATIONS[24].factor}× the 8 h trip.`));
  body.replaceChildren(...kids);
}

/** Keeps the timers in an open dialog ticking; returns a stop function. */
export function tickTimers(root, serverNow, onDone) {
  const id = setInterval(() => {
    for (const t of root.querySelectorAll('.exp-timer')) {
      const left = Number(t.dataset.endsAt) - serverNow();
      if (left <= 0 && !t.dataset.done) { t.dataset.done = '1'; onDone(); }
      else if (left > 0) t.textContent = `Back in ${fmtDuration(left)}`;
    }
  }, 1000);
  return () => clearInterval(id);
}
