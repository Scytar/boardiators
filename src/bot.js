// Basic bot. Runs only in the host's browser and plays through the same
// reducer as everyone else (it can't cheat: every action is validated).
//
//   rankBotPlans(state, botId, now) → [{ actions:[...], score }] best first
//   startBotDriver({ getState, act, now }) → stop()
//
// How it decides: every possible plan (optionally raise/lower the shield,
// then one action) is simulated with reduce() and scored on
//   • damage dealt (kills most),
//   • danger: how many enemies could hit the bot afterwards — every enemy's
//     moves, spear, horse and bow are checked, shields included,
//   • pressure: enemies the bot could hit next turn, distance to the nearest.
// At 1 health danger dominates: it flees out of everyone's reach, and heals
// once nobody can reach it.

import {
  reduce, moveTargets, spearTargets, horseTargets, arrowPath, skillBlocker, shieldBlocks,
  playerById, isRealtime, cooldownLeft, Phase, DIRS, RULES,
} from './game.js';

const cheb = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const sign = (from, to) => [Math.sign(to[0] - from[0]), Math.sign(to[1] - from[1])];
const sameDir = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];

/** The state as if `id` could act right now (their turn, no cooldown). */
function asTurnOf(s, id) {
  const p = playerById(s, id);
  return {
    ...s,
    startsAt: 0,
    turnSeat: isRealtime(s) ? s.turnSeat : p.seat,
    players: s.players.map((q) => (q.id === id ? { ...q, readyAt: 0 } : q)),
  };
}

/** Could `attackerId` damage `targetId` with a single action on their next turn? */
export function canHit(s, attackerId, targetId) {
  const hs = asTurnOf(s, attackerId);
  const a = playerById(hs, attackerId);
  const t = playerById(hs, targetId);
  if (!a?.alive || !t?.alive || !a.pos || !t.pos) return false;
  const lands = (list) => list.some((x) => x.hit && !x.blocked && x.x === t.pos[0] && x.y === t.pos[1]);
  if (lands(moveTargets(hs, attackerId))) return true;
  if (lands(spearTargets(hs, attackerId))) return true;
  if (!skillBlocker(hs, attackerId, 'horse') && lands(horseTargets(hs, attackerId))) return true;
  if (!skillBlocker(hs, attackerId, 'bow')) {
    for (const d of DIRS) {
      const { victim } = arrowPath(hs, attackerId, d);
      if (victim?.id === targetId && !shieldBlocks(victim, a.pos)) return true;
    }
  }
  return false;
}

/** Every turn-ending action the bot could take in `s`. */
function candidates(s, botId, now) {
  const out = [];
  for (const t of moveTargets(s, botId)) out.push({ type: 'move', to: [t.x, t.y] });
  for (const t of spearTargets(s, botId)) out.push({ type: 'spear', to: [t.x, t.y] });
  if (!skillBlocker(s, botId, 'horse', now)) {
    for (const t of horseTargets(s, botId)) out.push({ type: 'horse', to: [t.x, t.y] });
  }
  if (!skillBlocker(s, botId, 'bow', now)) {
    for (const dir of DIRS) if (arrowPath(s, botId, dir).path.length) out.push({ type: 'bow', dir });
  }
  if (!skillBlocker(s, botId, 'heal', now)) out.push({ type: 'heal' });
  return out;
}

function score(before, after, botId) {
  if (after.phase === Phase.OVER) return after.winnerId === botId ? 1e6 : -1e6;
  const meBefore = playerById(before, botId);
  const me = playerById(after, botId);
  let kills = 0;
  let dealt = 0;
  for (const e of before.players) {
    if (e.id === botId || !e.alive) continue;
    const ea = playerById(after, e.id);
    if (!ea.alive) kills++;
    else if (ea.hp < e.hp) dealt += e.hp - ea.hp;
  }
  const blocked = Boolean(after.lastAction?.blocked && after.lastAction.seq !== before.lastAction?.seq);
  const enemies = after.players.filter((p) => p.alive && p.id !== botId);
  const threats = enemies.filter((e) => canHit(after, e.id, botId)).length;
  const reach = enemies.filter((e) => canHit(after, botId, e.id)).length;
  const dist = enemies.length ? Math.min(...enemies.map((e) => cheb(e.pos, me.pos))) : 0;
  const healing = me.healPending && meBefore.hp < RULES.maxHp;

  if (meBefore.hp <= 1) {
    // Survival mode: get out of reach, heal when safe, only fight if it's free.
    return kills * 300 + dealt * 60 - threats * 250 + (healing ? (threats ? 20 : 150) : 0) + Math.min(dist, 8) * 4 + reach * 3;
  }
  return kills * 300 + dealt * 120 + (blocked ? 15 : 0) + reach * 15 - threats * 30 - dist * 1.5 + (healing && !threats ? 25 : 0);
}

/** All plans, best first. Each plan is 1–2 actions for the bot to send in order. */
export function rankBotPlans(state, botId, now = Infinity, rand = Math.random) {
  const me = playerById(state, botId);
  if (state.phase !== Phase.PLAYING || !me?.alive) return [];
  const s = { ...state, chat: [], log: [] }; // lighter to clone in simulations
  const enemies = s.players.filter((p) => p.alive && p.id !== botId);

  // Shield options: leave it, lower it, or raise it towards an enemy.
  const pre = [null];
  if (me.shieldDir) pre.push({ type: 'shield', dir: null });
  if (!skillBlocker(s, botId, 'shield', now)) {
    const dirs = [];
    for (const e of enemies) {
      const d = sign(me.pos, e.pos);
      if (!sameDir(d, me.shieldDir) && !dirs.some((x) => sameDir(x, d))) dirs.push(d);
    }
    for (const dir of dirs) pre.push({ type: 'shield', dir });
  }

  const t = Number.isFinite(now) ? now : Date.now();
  const plans = [];
  for (const p of pre) {
    let base = s;
    if (p) {
      const r = reduce(s, p, botId, t);
      if (r.error) continue;
      base = r.state;
    }
    for (const action of candidates(base, botId, t)) {
      const r = reduce(base, action, botId, t);
      if (r.error) continue;
      plans.push({ actions: p ? [p, action] : [action], score: score(s, r.state, botId) + rand() * 0.5 });
    }
  }
  return plans.sort((a, b) => b.score - a.score);
}

/**
 * How long a bot waits after it's allowed to act (ms).
 *   Turn-based: a short human-ish beat (the previous action's replay is 0.2 s).
 *   Real-time:  a share of the cooldown setting by difficulty (normal 100%,
 *               hard 50%), capped at RULES.botReactionMaxMs.
 */
export function botDelay(s, bot, rand = Math.random) {
  if (!isRealtime(s)) return 600 + rand() * 400; // a human-ish beat after the 0.2 s replay
  const share = RULES.botReaction[bot.difficulty] ?? RULES.botReaction.normal;
  return Math.min(RULES.botReactionMaxMs, s.settings.cooldown * 1000 * share);
}

/** Host-side loop: whenever a bot may act, wait botDelay(), then play its best plan. */
export function startBotDriver({ getState, act, now }) {
  const waits = new Map(); // botId → { key, since, delay, done }
  const timer = setInterval(() => {
    const s = getState();
    if (s.phase !== Phase.PLAYING) return waits.clear();
    const t = now();
    if (t < s.startsAt) return;
    for (const bot of s.players) {
      if (!bot.bot || !bot.alive) continue;
      const canAct = isRealtime(s) ? cooldownLeft(s, bot.id, t) <= 0 : s.turnSeat === bot.seat;
      if (!canAct) {
        waits.delete(bot.id);
        continue;
      }
      const key = isRealtime(s) ? `rt${bot.readyAt}` : `t${s.turnNumber}`;
      let w = waits.get(bot.id);
      if (!w || w.key !== key) {
        w = { key, since: t, delay: botDelay(s, bot), done: false };
        waits.set(bot.id, w);
      }
      if (w.done || t - w.since < w.delay) continue;
      w.done = true;
      for (const plan of rankBotPlans(getState(), bot.id, t)) {
        if (plan.actions.every((a) => act(bot.id, a))) break;
      }
      if (!isRealtime(s)) return; // turn mode: only one actor at a time
    }
  }, 120);
  return () => clearInterval(timer);
}
