import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stepProjectiles, arrowY, arrowVy, spawnFighter, stepFighter, attackBox, attacksOf, findHits, canBeHit, pack, unpack, hurtbox, NO_INPUT, SIM_DT, TIME_SCALE, ARROW, arrowX, MP,
} from '../src/arena/sim.js';
import { WEAPONS, WEAPON_IDS } from '../src/arena/weapons.js';
import { ITEMS, weaponOfItem, itemIconName } from '../src/arena/items.js';
import { reduce, createGame } from '../src/game.js';
import { openDb } from '../server/db.js';
import { colosseum } from './helpers.js';

const { WORLD } = colosseum();
const I = (o = {}) => ({ ...NO_INPUT, ...o });
const run = (f, input, frames = 1) => { for (let i = 0; i < frames; i++) stepFighter(f, input); return f; };
const secs = (s) => Math.round(s / (SIM_DT * TIME_SCALE));
const as = (weapon, x = 600) => Object.assign(spawnFighter('a', 0), { x, y: WORLD.floorY, weapon });

test('weapons: every weapon id has a name, blurb and a move table that merges into the sword’s', () => {
  assert.deepEqual([...WEAPON_IDS], ['sword', 'spear', 'axe', 'bow', 'scepter']);
  for (const id of WEAPON_IDS) {
    assert.ok(WEAPONS[id].name && WEAPONS[id].blurb, id);
    const t = attacksOf({ weapon: id });
    for (const k of ['attacking', 'attacking-2', 'attacking-3', 'jump-attacking', 'dash-attacking', 'special', 'sweeping', 'plunging']) assert.ok(t[k]?.time > 0, `${id}.${k}`);
  }
  assert.equal(attacksOf({ weapon: 'nonsense' }), attacksOf({ weapon: 'sword' }), 'an unknown weapon is the sword');
});

test('spear: reaches further than the sword with a thin box; the finisher lunges and knocks down', () => {
  const sword = as('sword');
  const spear = as('spear');
  run(sword, I({ attack: true }), 1);
  run(spear, I({ attack: true }), 1);
  assert.equal(spear.state, 'attacking');
  // wait for each hit window
  const open = (f) => { for (let i = 0; i < 120 && !attackBox(f); i++) stepFighter(f, NO_INPUT); return attackBox(f); };
  const bs = open(sword);
  const bp = open(spear);
  assert.ok(bp.w > bs.w + 40, `spear ${bp.w} vs sword ${bs.w}`);
    assert.equal(attacksOf(spear)['attacking-3'].knockdowns, true);
  assert.equal(attacksOf(spear).attacking.knockdowns, false);
});

test('axe: slower and harder-hitting than the sword', () => {
  const a = attacksOf({ weapon: 'axe' });
  const s = attacksOf({ weapon: 'sword' });
  assert.ok(a.attacking.time > s.attacking.time);
  assert.ok(a.attacking.ratio > 100 && a['attacking-3'].ratio > a.attacking.ratio);
  const f = as('axe');
  run(f, I({ attack: true }), 1);
  assert.equal(f.state, 'attacking');
  run(f, NO_INPUT, secs(0.42));
  assert.equal(f.state, 'attacking', 'still swinging after the sword’s whole swing time');
  run(f, NO_INPUT, secs(0.2));
  assert.notEqual(f.state, 'attacking');
});

test('weapons: only the sword’s special is a free pass; the spear/axe special and the bow’s moves can be hit', () => {
  for (const w of ['spear', 'axe', 'bow']) assert.equal(canBeHit({ ...as(w), state: 'special' }), true, w);
  assert.equal(canBeHit({ ...as('sword'), state: 'special' }), false);
  assert.equal(canBeHit({ ...as('spear'), state: 'spear1' }), false, 'the spear’s skills are free passes');
  assert.equal(canBeHit({ ...as('axe'), state: 'axe3b' }), false);
  assert.equal(canBeHit({ ...as('axe'), state: 'axe3c' }), true, 'the slam’s recovery is not');
});

test('bow: every shot of the combo looses an arrow; the fourth knocks down', () => {
  const f = as('bow');
  run(f, I({ attack: true }), 1);
  run(f, NO_INPUT, secs(0.2));
  assert.equal(f.arrows.length, 1, 'one arrow after the first shot');
  assert.equal(f.arrows[0].dir, 1);
  assert.equal(attackBox(f), null, 'no melee box while shooting');
  const a0 = arrowX(f.arrows[0]);
  run(f, NO_INPUT, 10);
  assert.ok(arrowX(f.arrows[0]) > a0 + 100, 'it flies');
  assert.equal(attacksOf(f)['attacking-4'].shoot[0].knockdowns, true, 'the last arrow of the combo knocks down');
});

test('bow: an arrow hits the first fighter in its way once, damages by its ratio and is gone; leaves the arena otherwise', () => {
  const a = as('bow', 400);
  const b = Object.assign(spawnFighter('b', 1), { x: 700, y: WORLD.floorY });
  const c = Object.assign(spawnFighter('c', 2), { x: 900, y: WORLD.floorY });
  run(a, I({ attack: true }), 1);
  run(a, NO_INPUT, secs(0.2));
  const seen = new Set();
  const all = [{ id: 'a', f: a }, { id: 'b', f: b }, { id: 'c', f: c }];
  let got = [];
  for (let i = 0; i < 90 && !got.length; i++) { stepFighter(a, NO_INPUT); got = findHits(all, seen); }
  assert.equal(got.length, 1);
  assert.equal(got[0].victim, 'b', 'the nearer one');
  assert.equal(got[0].ratio, 70);
  assert.equal(got[0].kind, 'arrow');
  assert.equal(got[0].knockdown, false);
  for (let i = 0; i < 30; i++) { stepFighter(a, NO_INPUT); assert.equal(findHits(all, seen).length, 0, 'it does not go on to hit c'); }
  assert.equal(a.arrows.length, 0, 'spent');
});

test('bow: a missed arrow flies on and ends; the special fans three, the 2-section skill is a volley of seven', () => {
  const f = as('bow');
  f.mp = 100;
  run(f, I({ attackHeld: true }), 70); // 0.6 s real ≈ one section, hold a bit
  run(f, NO_INPUT, 1);
  assert.ok(['special', 'volley'].includes(f.state) || f.charging === false);
  const g0 = ARROW.gravity;
  ARROW.gravity = 0; // (a falling arrow can end on the ground before we count)
  const sp = as('bow');
  sp.state = 'special'; sp.t = 0; sp.nShot = 0;
  run(sp, NO_INPUT, secs(0.45));
  assert.equal(sp.arrows.length, 3);
  const vo = as('bow');
  Object.assign(vo, { state: 'volley', t: 0, nShot: 0 });
  run(vo, NO_INPUT, secs(0.62));
  assert.equal(vo.arrows.length, 7);
  run(vo, NO_INPUT, Math.round((ARROW.life + 0.2) / SIM_DT));
  assert.equal(vo.arrows.length, 0, 'all gone after their flight');
  ARROW.gravity = g0;
});

test('bow: releasing a 2-section charge runs the volley; the sword’s runs the sweep strike', () => {
  for (const [w, state] of [['bow', 'volley'], ['sword', 'sweeping'], ['spear', 'spear2'], ['axe', 'axe2']]) {
    const f = as(w);
    f.mp = 100;
    run(f, I({ attackHeld: true }), Math.round(1.3 / 0.8 / SIM_DT)); // (80% of the old charge speed)
    assert.ok(f.charge >= (2 * MP.section) - 3, `${w} charged`);
    run(f, NO_INPUT, 1);
    assert.equal(f.state, state, w);
  }
});

test('weapons travel over the network: pack/unpack keep the weapon and the arrows in flight', () => {
  const f = as('bow');
  run(f, I({ attack: true }), 1);
  run(f, NO_INPUT, secs(0.2));
  const back = unpack(pack(f));
  assert.equal(back.weapon, 'bow');
  assert.equal(back.arrows.length, 1);
  assert.equal(Math.round(arrowX(back.arrows[0])), Math.round(arrowX(f.arrows[0])));
  assert.equal(unpack(pack(as('sword'))).weapon, 'sword');
});

test('weapon items: spear, axe and bow are Weapon-slot items in every tier; the room hands the weapon to the player', () => {
  for (const w of ['spear', 'axe', 'bow']) {
    for (const lv of [1, 10, 40]) {
      const d = ITEMS[`${w}_${lv}`];
      assert.equal(d.slot, 'hands');
      assert.equal(d.weapon, w);
      assert.ok(d.base.attack > 0 && d.price > 0);
    }
    assert.equal(weaponOfItem({ def: `${w}_10` }), w);
    assert.equal(itemIconName(`${w}_10`), null, 'no painted icon yet: the emoji shows');
  }
  assert.equal(weaponOfItem({ def: 'hands_10' }), 'sword');
  assert.equal(weaponOfItem({ def: 'head_10' }), null);
});

test('weapons: the worn Weapon item reaches the player; a fake weapon name is ignored; no weapon item = the sword', () => {
  const db = openDb(':memory:');
  const u = db.upsertGoogleUser({ sub: 'w', email: 'w@x', name: 'W' }).user.id;
  assert.equal(db.gear(u).weapon, undefined, 'bare hands');
  const spear = db.grantItem(u, { def: 'spear_1', rarity: 'common' });
  db.equip(u, spear.id, 'hands');
  assert.equal(db.gear(u).weapon, 'spear');
  let s = createGame('p1');
  s = reduce(s, { type: 'join', name: 'A' }, 'p1', 0).state;
  assert.equal(s.players[0].weapon, undefined);
  s = reduce(s, { type: 'gear', id: 'p1', bonus: db.gear(u) }, 'p1', 0).state;
  assert.equal(s.players[0].weapon, 'spear');
  s = reduce(s, { type: 'gear', id: 'p1', bonus: { weapon: 'rocket-launcher' } }, 'p1', 0).state;
  assert.equal(s.players[0].weapon, 'sword');
  db.unequip(u, 'hands');
  assert.equal(db.gear(u).weapon, undefined);
});

test('arrows: gravity bends the flight into an arc: they drop the further they go, and a falling one ends on the ground', () => {
  const f = as('bow');
  run(f, I({ attack: true }), 1);
  run(f, NO_INPUT, secs(0.2));
  const a = f.arrows[0];
  const y0 = arrowY(a);
  a.age += 0.5;
  assert.ok(arrowY(a) > y0 + 40, `dropped ${arrowY(a) - y0}`);
  assert.ok(arrowVy(a) > 0, 'nose down');
  const g = ARROW.gravity;
  ARROW.gravity = 0;
  const flat = arrowY(a);
  ARROW.gravity = g;
  assert.equal(flat, a.y0, 'without gravity a level shot stays level');
  run(f, NO_INPUT, Math.round(ARROW.life / SIM_DT));
  assert.equal(f.arrows.length, 0);
});

test('projectiles: a dead fighter’s arrows and chariot keep flying, and still hit', () => {
  const a = as('bow', 400);
  const b = Object.assign(spawnFighter('b', 1), { x: 900, y: WORLD.floorY });
  run(a, I({ attack: true }), 1);
  run(a, NO_INPUT, secs(0.2));
  const before = arrowX(a.arrows[0]);
  const body = { ...a, state: 'fallen' }; // what the referee does for a dead owner
  for (let i = 0; i < 10; i++) stepProjectiles(a, SIM_DT);
  assert.ok(arrowX(a.arrows[0]) > before + 100, 'it flies on while its owner is dead');
  const seen = new Set();
  let got = [];
  for (let i = 0; i < 90 && !got.length; i++) { stepProjectiles(a, SIM_DT); got = findHits([{ id: 'a', f: { ...a, state: 'fallen' } }, { id: 'b', f: b }], seen); }
  assert.equal(got.length, 1);
  assert.equal(got[0].victim, 'b');
  assert.equal(got[0].kind, 'arrow');
  void body;
  // the golden chariot too
  const c = Object.assign(spawnFighter('c', 2), { x: 300, y: WORLD.floorY, state: 'fallen' });
  c.chariot = { x0: 100, dir: 1, age: 0, y: WORLD.floorY };
  stepProjectiles(c, SIM_DT * 30);
  assert.ok(c.chariot.age > 0.4, 'the chariot rolls on');
});

test('hit rule: a dead attacker’s arrow or chariot counts, a dead attacker’s sword does not', () => {
  let st = createGame('host');
  for (const id of ['host', 'b', 'c']) st = reduce(st, { type: 'join', name: id }, id, 0).state;
  for (const id of ['b', 'c']) st = reduce(st, { type: 'ready', ready: true }, id, 0).state;
  st = reduce(st, { type: 'start' }, 'host', -3000).state;
  const act = (a) => reduce(st, { type: 'hit', dir: 1, dmg: 3, ...a }, 'host', 0);
  st = act({ by: 'host', victim: 'b', dmg: 9999, knockdown: true }).state; // b dies
  assert.equal(st.players.find((p) => p.id === 'b').alive, false);
  assert.match(act({ by: 'b', victim: 'c' }).error, /Invalid/, 'a dead fighter’s blow is refused');
  const hpBefore = st.players.find((p) => p.id === 'c').hp;
  for (const kind of ['arrow', 'chariot']) {
    const r = act({ by: 'b', victim: 'c', kind });
    assert.equal(r.error, undefined, kind);
    st = r.state;
  }
  assert.ok(st.players.find((p) => p.id === 'c').hp < hpBefore, 'and it hurts');
  assert.match(act({ by: 'b', victim: 'c', kind: 'pin' }).error ?? '', /Invalid/);
});

import { world, closeWorlds } from './net-helpers.js';
import { afterEach } from 'node:test';
afterEach(closeWorlds);

test('server: an archer who dies still has her arrow hit an enemy', async () => {
  const w = world({ seed: 5 });
  const a = await w.client('Ana');
  const b = await w.client('Bo', { room: a.session.roomCode });
  a.session.dispatch({ type: 'settings', patch: { mode: 'campaign', difficulty: 'easy' } });
  b.session.dispatch({ type: 'ready', ready: true });
  a.session.dispatch({ type: 'start' });
  await w.run(4300);
  const room = w.room();
  const A = room.authority;
  const ana = a.session.myId;
  const foe = room.state.campaign.enemies[0];
  const FA = A.fighters.get(ana).f;
  const FE = A.fighters.get(foe.id);
  Object.assign(FA, { weapon: 'bow', x: 300, y: FA.y, facing: 1, arrows: [], arrowId: 0 });
  Object.assign(FE.f, { x: 800, y: FA.y });
  FE.move = null;
  const hp = () => room.state.campaign.enemies.find((e) => e.id === foe.id)?.hp;
  const hp0 = hp();
  // she looses an arrow, and falls right away
  FA.arrows.push({ id: 1, x0: 330, y0: FA.y - 60, dir: 1, speed: 900, vy: 0, age: 0, ratio: 100, kd: false, kdAir: false, pierce: false });
  ARROW.gravity = 0;
  room.dispatch({ type: 'hit', by: foe.id, victim: ana, dir: 1, dmg: 9999, knockdown: true }, room.state.hostId);
  assert.equal(room.state.players.find((p) => p.id === ana).alive, false);
  await w.run(900);
  ARROW.gravity = 500;
  assert.ok(hp() < hp0, `the dead archer's arrow hurt the enemy (${hp0} → ${hp()})`);
});

test('bag filter: weapons, each weapon kind and each equipment slot', async () => {
  const { matchesBagFilter, BAG_FILTERS } = await import('../src/arena/items.js');
  assert.equal(BAG_FILTERS.length, 13);
  const it = (def) => ({ def });
  assert.ok(matchesBagFilter(it('scepter_10'), 'scepter') && matchesBagFilter(it('scepter_10'), 'weapons') && !matchesBagFilter(it('scepter_10'), 'bow'));
  assert.ok(matchesBagFilter(it('spear_10'), 'weapons') && matchesBagFilter(it('spear_10'), 'spear') && !matchesBagFilter(it('spear_10'), 'axe'));
  assert.ok(matchesBagFilter(it('hands_10'), 'sword') && matchesBagFilter(it('hands_10'), 'weapons'));
  assert.ok(matchesBagFilter(it('bow_10'), 'bow') && !matchesBagFilter(it('bow_10'), 'sword'));
  assert.ok(matchesBagFilter(it('head_10'), 'head') && !matchesBagFilter(it('head_10'), 'weapons'));
  assert.ok(matchesBagFilter(it('arms_10'), 'arms') && matchesBagFilter(it('legs_10'), 'legs') && matchesBagFilter(it('feet_10'), 'feet'));
  assert.ok(matchesBagFilter(it('acc_attack_10'), 'accessory') && matchesBagFilter(it('acc_attack_10'), 'all'));
});
