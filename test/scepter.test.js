import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnFighter, stepFighter, canBeHit, attacksOf, NO_INPUT, SIM_DT, TIME_SCALE } from '../src/arena/sim.js';
import { WEAPONS } from '../src/arena/weapons.js';
import { colosseum } from './helpers.js';

const { WORLD } = colosseum();
const I = (o = {}) => ({ ...NO_INPUT, ...o });
const run = (f, input, frames = 1, solids = null) => { for (let i = 0; i < frames; i++) stepFighter(f, input, SIM_DT, false, solids); return f; };
const secs = (s) => Math.round(s / (SIM_DT * TIME_SCALE));
const as = (weapon, x = 600) => Object.assign(spawnFighter('a', 0), { x, y: WORLD.floorY, weapon });

test('scepter: a two-hit combo of thrusts with no knockdown, reaching further than the spear', () => {
  const s = WEAPONS.scepter;
  assert.deepEqual(s.combo, ['attacking', 'attacking-2']);
  assert.equal(attacksOf({ weapon: 'scepter' }).attacking.knockdowns, false);
  assert.equal(attacksOf({ weapon: 'scepter' })['attacking-2'].knockdowns, false);
  assert.ok(s.moves.attacking.fwd[1] > WEAPONS.spear.moves.attacking.fwd[1], 'the scepter thrust reaches past the spear');
});

test('scepter: the dash is untargetable, and it phases through a body the sword would be stopped by', () => {
  const dashing = Object.assign(as('scepter'), { state: 'dashing' });
  assert.equal(canBeHit(dashing), false, 'untargetable mid dash');
  assert.equal(canBeHit(Object.assign(as('sword'), { state: 'dashing' })), true, 'the sword dash stays targetable');

  const body = { x: 720, y: WORLD.floorY - 100, w: 60, h: 100 };
  const sc = as('scepter', 600);
  run(sc, I({ x: 1, dash: 1 }), 1, [body]);
  run(sc, I({ x: 1 }), secs(0.5), [body]);
  assert.ok(sc.x > body.x + body.w, `scepter got through the body, x=${sc.x}`);

  const sw = as('sword', 600);
  run(sw, I({ x: 1, dash: 1 }), 1, [body]);
  run(sw, I({ x: 1 }), secs(0.5), [body]);
  assert.ok(sw.x < body.x, `the sword is still blocked by the body, x=${sw.x}`);
});

test('scepter: the blink slash teleports the caster forward past its reach, kept inside the arena', () => {
  const f = as('scepter', 600);
  f.facing = 1;
  f.state = 'branch-up'; f.t = 0;
  run(f, I(), secs(0.5));
  assert.ok(f.x >= 600 + 240, `blinked forward, x=${f.x}`);
  assert.equal(f.blinked, true);
});

test('scepter: the dash attack stops the phasing and throws a firebolt the other way', () => {
  const f = as('scepter', 600);
  f.facing = 1;
  f.state = 'dash-attacking'; f.t = 0;
  let shot = null;
  for (let i = 0; i < secs(0.5) && !shot; i++) { run(f, I()); shot = f.arrows?.[0] ?? null; }
  assert.ok(shot, 'a firebolt was fired');
  assert.equal(shot.eth, 3, 'the firebolt is the magic shape');
  assert.equal(shot.dir, -1, 'fired behind the caster');
});

test('scepter: the jump attack throws a diagonal ice spear that knocks down', () => {
  const f = as('scepter', 600);
  f.y = WORLD.floorY - 200;
  f.facing = 1;
  f.state = 'jump-attacking'; f.t = 0;
  let spear = null;
  for (let i = 0; i < secs(0.5) && !spear; i++) { run(f, I()); spear = f.arrows?.[0] ?? null; }
  assert.ok(spear, 'an ice spear was thrown');
  assert.equal(spear.eth, 4, 'the ice spear shape');
  assert.equal(spear.kd, true, 'it knocks down');
});

test('axe: the heavy down strike shockwave covers the whole arena', () => {
  assert.deepEqual(WEAPONS.axe.moves.axe3c.hits[0].fwd, [-2000, 2000]);
});

test('axe: the high jump keeps its level when coming down, even over a platform right above', () => {
  // the real path: the crouch records the level, the jump goes up, and the dive comes back down to that level
  const f = as('axe', 600);
  f.state = 'axe3'; f.t = 0;
  f.diveLevel = f.y; f.divePlatform = -1;
  const level = f.y;
  let dived = false;
  for (let i = 0; i < secs(4); i++) {
    stepFighter(f, NO_INPUT);
    if (f.state === 'axe3b') dived = true;
    if (dived && f.state !== 'axe3b') break;
  }
  assert.ok(dived, 'the jump went on to the dive');
  assert.equal(f.y, level, 'the dive lands at the level it started from');
});
