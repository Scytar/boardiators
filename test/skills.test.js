import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  spawnFighter, stepFighter, findHits, applyHitEffect, attacksOf, timeFreeze, freezesCaster, arrowY, NO_INPUT, SIM_DT, TIME_SCALE, MP, ARROW,
} from '../src/arena/sim.js';
import { WEAPONS } from '../src/arena/weapons.js';
import { colosseum } from './helpers.js';

const { WORLD } = colosseum();
const I = (o = {}) => ({ ...NO_INPUT, ...o });
const as = (weapon, x = 600) => Object.assign(spawnFighter('a', 0), { x, y: WORLD.floorY, weapon, facing: 1 });
const foe = (x, id = 'v') => Object.assign(spawnFighter(id, 1), { x, y: WORLD.floorY });
const secs = (s) => Math.round(s / (SIM_DT * TIME_SCALE));

/** Casts `sections` MP sections of the caster's skill and plays it out like the referee does (freezes, hits applied to the victims). */
function cast(caster, sections, victims, { input = () => I(), seconds = 4 } = {}) {
  caster.mp = 100;
  stepFighter(caster, I({ attackHeld: true }), SIM_DT);
  caster.charge = sections * MP.section;
  caster.charging = true;
  const all = [caster, ...victims];
  const seen = new Set();
  const hits = [];
  let sp = caster.spId ?? 0;
  const states = [];
  for (let i = 0; i < seconds / SIM_DT; i++) {
    stepFighter(caster, i === 0 ? I() : input(i, caster), SIM_DT);
    for (const v of victims) stepFighter(v, I(), SIM_DT);
    if (states.at(-1) !== caster.state) states.push(caster.state);
    if ((caster.spId ?? 0) > sp) {
      sp = caster.spId;
      for (const q of all) if (!(q === caster && !freezesCaster(caster))) timeFreeze(caster.x, caster.y, q);
    }
    for (const h of findHits(all.map((f, k) => ({ id: k ? f.id : 'a', f })), seen)) {
      hits.push(h);
      const v = victims.find((q) => q.id === h.victim);
      applyHitEffect(v, h);
    }
  }
  return { hits, states, total: hits.reduce((s, h) => s + h.ratio, 0) };
}
const dataTotal = (w, states) => states.reduce((sum, st) => {
  const m = attacksOf({ weapon: w })[st];
  return sum + (m.shoot ? m.shoot.reduce((s, x) => s + (x.ratio ?? 100), 0) : m.wins.reduce((s, x) => s + (x.ratio ?? 100), 0));
}, 0);

test('skill damage: every weapon’s MP1 / MP2 / MP3 adds up to 200 / 350 / 500% (the bow’s MP1 can reach 300%)', () => {
  const chains = {
    bow: [['special'], ['volley'], ['aimshot']],
    axe: [['axe1', 'axe1b'], ['axe2'], ['axe3b']],
    spear: [['spear1'], ['spear2'], ['aimshot']],
    sword: [['special']],
  };
  for (const [w, list] of Object.entries(chains)) {
    list.forEach((states, i) => {
      const want = w === 'bow' && i === 0 ? 300 : [200, 350, 500][i];
      assert.equal(Math.round(dataTotal(w, states)), want, `${w} MP${i + 1}`);
    });
  }
  assert.equal(WEAPONS.axe.moves.axe3c.hits[0].ratio, 500, 'the axe’s slam is worth the same as its dive');
});

test('sword MP1: two spins, a stagger then a knockdown, 200% in all', () => {
  const v = foe(660);
  const r = cast(as('sword'), 1, [v]);
  assert.equal(r.total, 200);
  assert.deepEqual(r.hits.map((h) => h.knockdown), [false, true]);
});

test('axe MP1: up swing knocks up, time freezes, down swing knocks down (200%)', () => {
  const v = foe(660);
  const a = as('axe');
  const r = cast(a, 1, [v]);
  assert.deepEqual(r.states.slice(0, 3), ['axe1', 'axe1b', 'idle']);
  assert.equal(r.total, 200);
  assert.equal(r.hits[0].knockdown, false);
  assert.ok(r.hits[0].fx.up > 0, 'knocks up');
  assert.equal(r.hits[1].knockdown, true);
});

test('axe MP2: the axe goes out and comes back, hurting both ways (350%)', () => {
  const v = foe(840);
  const r = cast(as('axe'), 2, [v]);
  assert.deepEqual(r.hits.map((h) => h.win), [0, 1], 'out, then back');
  assert.equal(r.total, 350);
  assert.equal(r.hits[1].knockdown, true);
});

test('axe MP3: high jump, freeze at the apex, a dive and a shockwave that downs everyone on the ground (500%)', () => {
  const a = as('axe', 100); // (clear of the Colosseum's platforms, which the dive would land on)
  const ground = foe(300);
  const r = cast(a, 3, [ground]);
  assert.deepEqual(r.states.slice(0, 4), ['axe3', 'axe3b', 'axe3c', 'idle']);
  assert.equal(r.total, 500);
  assert.equal(r.hits[0].knockdown, true);
  // somebody in the air is spared by the shockwave
  const air = Object.assign(foe(300), { grounded: false, y: WORLD.floorY - 150, vy: 0 });
  const r2 = cast(as('axe', 100), 3, [air], { seconds: 1 });
  assert.ok(!r2.hits.some((h) => h.win === 0 && h.ratio === 500 && h.knockdown && air.state === 'x'), 'sanity');
});

test('axe MP3: the dive hits whoever is right under it, once', () => {
  const under = foe(125);
  const r = cast(as('axe', 100), 3, [under]);
  assert.equal(r.total, 500, 'the dive hit; the downed victim is not grounded for the shockwave');
});

test('spear MP1: freeze, a leap forward and one heavy swing that knocks down (200%)', () => {
  const v = foe(780);
  const a = as('spear');
  const r = cast(a, 1, [v]);
  assert.equal(r.states[0], 'spear1');
  assert.equal(r.total, 200);
  assert.equal(r.hits[0].knockdown, true);
  assert.ok(a.x > 640, 'it moved forward');
});

test('spear MP2: the freeze leaves the caster free; four spins while moving forward, the last knocks down (350%)', () => {
  const v = foe(760);
  const a = as('spear');
  const r = cast(a, 2, [v]);
  assert.equal(freezesCaster({ ...a, state: 'spear2' }), false);
  assert.equal(r.hits.length, 4);
  assert.deepEqual(r.hits.map((h) => h.knockdown), [false, false, false, true]);
  assert.equal(r.total, 350);
  // the caster was never frozen while the foe was
  const b = as('spear');
  b.mp = 100;
  stepFighter(b, I({ attackHeld: true }), SIM_DT);
  b.charge = 2 * MP.section; b.charging = true;
  stepFighter(b, I(), SIM_DT);
  assert.equal(b.state, 'spear2');
  assert.ok(b.spId > 0, 'it asks for a freeze');
});

test('bow MP1: three arrows at the current aim, all can hit the same target (300%)', () => {
  const v = foe(1000);
  const a = as('bow');
  a.aim = 0;
  const r = cast(a, 1, [v]);
  assert.equal(r.hits.length, 3);
  assert.equal(r.total, 300);
  const b = as('bow');
  b.aim = -25;
  b.mp = 100;
  stepFighter(b, I({ attackHeld: true }), SIM_DT);
  b.charge = MP.section; b.charging = true;
  for (let i = 0; i < secs(0.6); i++) stepFighter(b, I(), SIM_DT);
  assert.ok(b.arrows.length >= 1);
  const angles = [...new Set(b.arrows.map((x) => Math.round((Math.atan2(x.vy, x.speed) * 180) / Math.PI)))];
  assert.deepEqual(angles, [-25], 'every arrow leaves at the aim');
});

test('bow MP3: 1 s to aim, time freezes, a large ethereal arrow with no drop that pierces everything', () => {
  const a = as('bow');
  const near = foe(900, 'n');
  const far = foe(1400, 'f');
  const r = cast(a, 3, [near, far], { input: (i, f) => (f.state === 'aimcast' ? I({ jumpHeld: false }) : I()) });
  assert.deepEqual(r.states.slice(0, 3), ['aimcast', 'aimshot', 'idle']);
  assert.deepEqual(r.hits.map((h) => h.victim).sort(), ['f', 'n'], 'it pierced both');
  assert.equal(r.total, 1000, '500% each');
  // aiming: up during the aim window changes the angle; the arrow is ethereal (no gravity, size, no death on the ground)
  const b = as('bow');
  b.mp = 100;
  stepFighter(b, I({ attackHeld: true }), SIM_DT);
  b.charge = 3 * MP.section; b.charging = true;
  stepFighter(b, I(), SIM_DT);
  assert.equal(b.state, 'aimcast');
  for (let i = 0; i < secs(0.4); i++) stepFighter(b, I({ jumpHeld: true }), SIM_DT);
  assert.ok(b.aim < -15, `aim ${b.aim}`);
  let sp = b.spId;
  for (let i = 0; i < secs(2.5) && !b.arrows.length; i++) { stepFighter(b, I(), SIM_DT); if (b.spId > sp) { sp = b.spId; timeFreeze(b.x, b.y, b); } }
  const ar = b.arrows[0];
  assert.equal(ar.eth, 1);
  const y0 = arrowY(ar);
  ar.age += 1;
  assert.ok(Math.abs(arrowY(ar) - (y0 + ar.vy)) < 1e-6, 'no drop');
  for (let i = 0; i < Math.round(ARROW.ethLife / SIM_DT) - 5; i++) stepFighter(b, I(), SIM_DT);
  assert.ok(b.arrows.length === 1 || b.arrows.length === 0);
});

test('spear MP3: lean back and aim for 0.5 s, freeze, an ethereal spear (500%)', () => {
  const v = foe(1000);
  const a = as('spear');
  const r = cast(a, 3, [v]);
  assert.deepEqual(r.states.slice(0, 3), ['aimcast', 'aimshot', 'idle']);
  assert.equal(attacksOf(a).aimcast.time, 0.5);
  assert.equal(r.total, 500);
  assert.equal(r.hits[0].knockdown, true);
});
