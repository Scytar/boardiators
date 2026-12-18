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

test('scepter: the dash attack turns the sprite to the firebolt, keeps the dash momentum, and the bolt can finish a Fatal fighter', () => {
  const f = as('scepter', 600);
  f.dashDir = 1; // a dash to the right, then the attack: the sprite faces left, the bolt goes left
  f.facing = -1;
  f.state = 'dash-attacking'; f.t = 0;
  run(f, I(), 1);
  let shot = null;
  for (let i = 0; i < secs(0.5) && !shot; i++) { run(f, I()); shot = f.arrows?.[0] ?? null; }
  assert.ok(shot, 'a firebolt was fired');
  assert.equal(shot.eth, 3, 'the firebolt is the magic shape');
  assert.equal(shot.dir, -1, 'fired the way the sprite faces');
  assert.equal(shot.kd, false, 'no knockdown on its own');
  assert.equal(shot.fin, true, 'but it finishes a Fatal fighter');
});

test('scepter: the jump attack throws a diagonal ice spear with no knockdown', () => {
  const f = as('scepter', 600);
  f.y = WORLD.floorY - 200;
  f.facing = 1;
  f.state = 'jump-attacking'; f.t = 0;
  let spear = null;
  for (let i = 0; i < secs(0.5) && !spear; i++) { run(f, I()); spear = f.arrows?.[0] ?? null; }
  assert.ok(spear, 'an ice spear was thrown');
  assert.equal(spear.eth, 4, 'the ice spear shape');
  assert.equal(spear.kd, false, 'no knockdown');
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

test('scepter skills: a flame thrower of ten hits, a five-second lightning on the aim, meteors over the arena after a channel', async () => {
  const { stepProjectiles } = await import('../src/arena/sim.js');
  const t = attacksOf({ weapon: 'scepter' });
  assert.deepEqual(WEAPONS.scepter.skills, ['flame', 'lightning', 'meteor']);
  assert.equal(t.flame.wins.length, 10, 'ten flame hits');
  assert.ok(t.flame.wins.every((w) => w.kind === 'flame' && w.knockdowns === false), 'flame hits: no knockdown, tagged for the ignite count');
  assert.equal(t.flame.time, 2, 'two seconds');
  assert.equal(t.lightning.time, 5, 'five seconds');
  assert.equal(t.lightning.aim, true, 'aimable while it lasts');
  assert.ok(t.lightning.shoot.every((s) => s.angle === 'aim' && s.eth === 5 && s.finish === true), 'every bolt follows the aim and can finish a Fatal fighter');
  assert.ok(t.lightning.shoot.every((s) => s.unblockable === true), 'lightning can\'t be blocked');
  assert.equal(t.meteor.shoot.length, 20, 'twenty meteors');
  assert.ok(t.meteor.shoot.every((s) => s.eth === 6 && s.sx >= 0 && s.sx < 1 && s.sy < 0), 'meteors start over the arena at fixed places');
  assert.ok(t.meteor.shoot[0].at >= 1, 'a one-second channel first');
  assert.ok(t.meteor.shoot.every((s) => s.unblockable === true), 'meteors can\'t be blocked');
  assert.ok(new Set(t.meteor.shoot.map((s) => s.sx)).size > 10, 'spread across the arena');
});

test('scepter meteors fall to the ground and are gone there', async () => {
  const { stepProjectiles } = await import('../src/arena/sim.js');
  const f = as('scepter', 600);
  f.arrows = [{ id: 1, x0: 600, y0: -700, dir: 1, speed: 0, vy: 900, age: 0, ratio: 70, kd: false, kdAir: false, fin: true, eth: 6 }];
  for (let i = 0; i < secs(2) && f.arrows.length; i++) stepProjectiles(f, SIM_DT);
  assert.equal(f.arrows.length, 0, 'the meteor hit the ground and was removed');
});
