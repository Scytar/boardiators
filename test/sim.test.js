// Arena physics + each fighter's state machine. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  spawnFighter, stepFighter, applyHit, knockDown, pin, hurtbox, canBeHit, ATTACKS, applyHitEffect, findHits, chargedSections, chariotX, attackBox, pack, unpack,
  NO_INPUT, PHYS, MP, FREEZE, timeFreeze, STATE_NAMES, SIM_DT, TIME_SCALE,
} from '../src/arena/sim.js';
import { colosseum } from './helpers.js';

const { WORLD, PLATFORMS } = colosseum();

const I = (o = {}) => ({ ...NO_INPUT, ...o });
const run = (f, input, frames = 1) => {
  for (let i = 0; i < frames; i++) stepFighter(f, typeof input === 'function' ? input(i) : input);
  return f;
};
const secs = (s) => Math.round(s / (SIM_DT * TIME_SCALE)); // game seconds → frames
const at = (x, y = WORLD.floorY) => Object.assign(spawnFighter('a', 0), { x, y });

test('the states exist (8 basic, attacks, specials, fallen)', () => {
  assert.deepEqual([...STATE_NAMES].sort(), ['attacking', 'dash-attacking', 'dashing', 'fallen', 'hit-recovery', 'idle', 'downed', 'jump-attacking', 'jump-dashing', 'jumping', 'special', 'taunting', 'walking', 'sweeping', 'leaping', 'plunging', 'stuck', 'knocked-down', 'summoning', 'attacking-2', 'attacking-3', 'attacking-4', 'blocking', 'volley', 'running', 'aiming', 'impaled', 'axe1', 'axe1b', 'axe2', 'axe3', 'axe3b', 'axe3c', 'spear1', 'spear2', 'aimcast', 'aimshot', 'branch-up', 'branch-down', 'branch-early', 'branch-late', 'flame', 'lightning', 'meteor'].sort());
});

test('idle ⇄ walking, facing follows the input', () => {
  const f = at(600);
  run(f, I({ x: -1 }), 10);
  assert.equal(f.state, 'walking');
  assert.equal(f.facing, -1);
  assert.ok(f.x < 600);
  run(f, I(), 10);
  assert.equal(f.state, 'idle');
  assert.equal(f.vx, 0);
});

test('jump: up through the platform, land on top; hold for a higher jump', () => {
  const plat = PLATFORMS[0];
  const f = at(plat.x + 200);
  run(f, I({ jump: true, jumpHeld: true }));
  assert.equal(f.state, 'jumping');
  run(f, I({ jumpHeld: true }), secs(1.2));
  assert.equal(f.state, 'idle');
  assert.equal(f.y, plat.y, 'standing on the platform');
  assert.equal(f.platform, 0);

  // Tapping (releasing right away) gives a short hop that can't reach it.
  const g = at(plat.x + 200);
  run(g, I({ jump: true, jumpHeld: true }));
  let top = g.y;
  run(g, (i) => { top = Math.min(top, g.y); return I(); }, secs(1.2));
  assert.equal(g.y, WORLD.floorY);
  assert.ok(WORLD.floorY - top < WORLD.floorY - plat.y, 'short hop stays below the platform');
});

test('down drops through the platform', () => {
  const plat = PLATFORMS[0];
  const f = at(plat.x + 200, plat.y);
  run(f, I(), 2);
  assert.equal(f.platform, 0);
  run(f, I({ down: true }));
  assert.equal(f.state, 'jumping');
  run(f, I(), secs(1));
  assert.equal(f.y, WORLD.floorY);
  // ...but down on the floor does nothing
  run(f, I({ down: true }), 5);
  assert.equal(f.state, 'idle');
});

test('walking off the edge falls; coyote time still allows a jump', () => {
  const plat = PLATFORMS[0];
  const f = at(plat.x + 30, plat.y);
  f.facing = -1;
  run(f, I({ x: -1 }), 1);
  while (f.grounded) run(f, I({ x: -1 }));
  run(f, I({ x: -1 })); // the state machine notices on the next frame
  assert.equal(f.state, 'jumping');
  run(f, I({ jump: true, jumpHeld: true }));
  assert.ok(f.vy < 0, 'jumped in mid-air right after leaving the edge');
});

test('dash: fast, short, then a cooldown', () => {
  const f = at(400);
  run(f, I({ dash: 1 }));
  assert.equal(f.state, 'dashing');
  run(f, I(), secs(PHYS.dashTime) + 1);
  assert.notEqual(f.state, 'dashing');
  assert.ok(f.x - 400 > 150, `dashed ${f.x - 400}px`);
  run(f, I({ dash: 1 }));
  assert.notEqual(f.state, 'dashing', 'still cooling down');
  run(f, I(), secs(PHYS.dashCooldown));
  run(f, I({ dash: 'facing' }));
  assert.equal(f.state, 'dashing');
});

test('jump-dash: once per jump, floats, landing gives it back', () => {
  const f = at(400);
  run(f, I({ jump: true, jumpHeld: true }));
  run(f, I({ jumpHeld: true }), 5);
  const y = f.y;
  run(f, I({ dash: -1, jumpHeld: true }));
  assert.equal(f.state, 'jump-dashing');
  assert.equal(f.y, y, 'no gravity while dashing');
  run(f, I({ jumpHeld: true }), secs(PHYS.dashTime + PHYS.dashCooldown) + 1);
  run(f, I({ dash: -1 }));
  assert.notEqual(f.state, 'jump-dashing', 'only one air dash per jump');
  run(f, I(), secs(1.5));
  assert.equal(f.airDash, true);
});

test('attack: a swing with an active window; facing is locked', () => {
  const f = at(400);
  f.facing = 1;
  run(f, I({ attack: true }));
  assert.equal(f.state, 'attacking');
  assert.equal(f.atkId, 1);
  assert.equal(attackBox(f), null, 'winding up');
  run(f, I({ x: -1 }), secs(0.1));
  assert.ok(attackBox(f), 'active');
  assert.equal(f.facing, 1);
  run(f, I(), secs(PHYS.attackTime));
  assert.equal(f.state, 'idle');
  assert.equal(attackBox(f), null);

});

test('jump attack: overhead swing in the air with a wide hitbox', () => {
  const f = at(400);
  f.facing = 1;
  run(f, I({ jump: true, jumpHeld: true }), 5);
  run(f, I({ attack: true, jumpHeld: true }));
  assert.equal(f.state, 'jump-attacking');
  run(f, I({ jumpHeld: true }), secs(0.12));
  const box = attackBox(f);
  assert.ok(box, 'active');
  const thrust = { w: PHYS.attackReach, h: PHYS.height * 0.62 };
  assert.ok(box.w > thrust.w && box.h > PHYS.height, 'wider and taller than the thrust');
  assert.ok(box.y < f.y - PHYS.height && box.y + box.h > f.y, 'from above the head to below the feet');
  run(f, I(), secs(PHYS.jumpAttackTime));
  assert.notEqual(f.state, 'jump-attacking');
});

test('dash attack: from a dash, huge rising swing, long recovery', () => {
  const g = at(400);
  run(g, I({ dash: 1 }));
  run(g, I({ attack: true })); // pressed mid-dash
  assert.equal(g.state, 'dash-attacking');
  assert.ok(g.vx > PHYS.walkSpeed, 'keeps the dash momentum');
  run(g, I(), secs(0.15));
  const box = attackBox(g);
  assert.ok(box && box.w > 120 && box.h > PHYS.height * 1.4, 'huge');
  // Recovery: still committed long after the swing is over
  run(g, I({ x: -1, jump: true, attack: true }), secs(PHYS.dashAttackActive[1] + 0.3 - 0.15));
  assert.equal(g.state, 'dash-attacking');
  assert.equal(attackBox(g), null, 'recovering: no hitbox');
  run(g, I(), secs(PHYS.dashAttackTime));
  assert.equal(g.state, 'idle');
  // the same from an air dash
  const h = at(400);
  run(h, I({ jump: true, jumpHeld: true }), 5);
  run(h, I({ dash: 1 }));
  assert.equal(h.state, 'jump-dashing');
  run(h, I({ attack: true }));
  assert.equal(h.state, 'dash-attacking');
});

test('taunt: committed for its whole duration', () => {
  const f = at(400);
  run(f, I({ taunt: true }));
  assert.equal(f.state, 'taunting');
  run(f, I({ x: 1, jump: true, attack: true }), 5);
  assert.equal(f.state, 'taunting');
  run(f, I(), secs(PHYS.tauntTime));
  assert.equal(f.state, 'idle');
});

test('a hit that does not knock down: a stagger on the spot, no control, no mercy', () => {
  const f = at(400);
  applyHit(f, -1);
  assert.equal(f.state, 'hit-recovery');
  assert.equal(f.grounded, true, 'no launch');
  run(f, I({ x: 1, jump: true }), 3);
  assert.equal(f.state, 'hit-recovery');
  assert.ok(f.x < 400 && f.vx < 0);
  assert.equal(f.facing, 1, 'faces the attacker');
  assert.equal(canBeHit(f), true, 'and can be hit again: that is how a combo follows up');
  run(f, I(), secs(PHYS.flinchRecovery + 0.05));
  assert.notEqual(f.state, 'hit-recovery');
  assert.equal(f.invuln, 0, 'no mercy afterwards');
});

test('knockdown: launched with no control until it lands, then untargetable while getting up, then a second of grace', () => {
  const f = at(400);
  applyHit(f, 1, true);
  assert.equal(f.state, 'downed');
  assert.equal(f.grounded, false);
  assert.equal(f.invuln, 0, 'no mercy while it flies');
  assert.equal(canBeHit(f), true, 'still hittable in the air (damage only)');
  run(f, I({ x: -1, jump: true, jumpHeld: true, attack: true }), 5);
  assert.equal(f.state, 'downed', 'no control in the air');
  assert.ok(f.vx > 0, 'keeps flying away from the blow');
  applyHit(f, 1, true); // hit again in the air: damage only, the same fall
  assert.equal(f.state, 'downed');
  let n = 0;
  while (f.state === 'downed' && n++ < 300) run(f, I());
  assert.equal(f.state, 'knocked-down', 'on landing it lies down');
  assert.equal(f.dnd, true);
  assert.equal(canBeHit(f), false, 'untargetable from the landing');
  run(f, I({ attack: true, x: 1 }), secs(PHYS.downTime - 0.1));
  assert.equal(f.state, 'knocked-down');
  assert.equal(canBeHit(f), false);
  run(f, I(), secs(0.12));
  assert.notEqual(f.state, 'knocked-down', `up again after about ${PHYS.downTime}s`);
  assert.ok(f.invuln > PHYS.getUpGrace * 0.9, 'and still untargetable for the grace second');
  assert.equal(canBeHit(f), false);
  run(f, I(), secs(PHYS.getUpGrace));
  assert.equal(canBeHit(f), true, 'then fair game');
  assert.equal(f.dnd, false);
});

test('knockdown: the grace after getting up stops with a time freeze, so freezing someone cannot burn it', () => {
  const f = Object.assign(at(400), { invuln: PHYS.getUpGrace });
  f.freeze = 0.5; // real seconds
  run(f, I(), Math.round(0.5 / SIM_DT) - 1);
  assert.equal(f.invuln, PHYS.getUpGrace, 'untouched while frozen');
  run(f, I(), 3);
  assert.ok(f.invuln < PHYS.getUpGrace, 'ticks again afterwards');
  // and so does the getting up itself
  const g = at(400);
  applyHit(g, 1, true);
  let n = 0;
  while (g.state === 'downed' && n++ < 300) run(g, I());
  const t0 = g.t;
  g.freeze = 0.3;
  run(g, I(), Math.round(0.3 / SIM_DT) - 1);
  assert.equal(g.t, t0, 'the down timer waits too');
});

test('each attack knocks down always, only in the air, or never', () => {
  const flags = (s) => [ATTACKS[s].knockdowns, ATTACKS[s].knockdownsInAir];
  assert.deepEqual(flags('attacking'), [false, false], 'hit 1 never');
  assert.deepEqual(flags('attacking-2'), [false, false], 'hit 2 never');
  assert.deepEqual(flags('attacking-3'), [false, false], 'hit 3 never');
  assert.deepEqual(flags('attacking-4'), [true, false], 'the finisher always');
  assert.deepEqual(flags('jump-attacking'), [false, true], 'the jump attack only in the air');
  assert.deepEqual(flags('dash-attacking'), [true, false], 'the dash attack always');
  assert.deepEqual([ATTACKS.special.wins[0].knockdowns, ATTACKS.special.wins[1].knockdowns], [false, true], 'the spin: a stagger, then a knockdown');
  assert.deepEqual(flags('sweeping'), [true, false]);
  assert.deepEqual(flags('plunging'), [true, false]);
  for (const a of Object.values(ATTACKS)) for (const w of a.wins) assert.ok(typeof w.knockdowns === 'boolean' && typeof w.knockdownsInAir === 'boolean');
  // the jump attack: a staggering blow on the ground, a knockdown in the air
  const swing = () => Object.assign(at(400), { id: 'a', facing: 1, state: 'jump-attacking', t: PHYS.jumpAttackActive[0] + 0.02, atkId: 1, grounded: false });
  const grounded = Object.assign(at(430), { id: 'v' });
  const airborne = Object.assign(at(430, WORLD.floorY - 80), { id: 'v', grounded: false });
  assert.equal(findHits([{ id: 'a', f: swing() }, { id: 'v', f: grounded }], new Set())[0].knockdown, false);
  assert.equal(findHits([{ id: 'a', f: swing() }, { id: 'v', f: airborne }], new Set())[0].knockdown, true);
  // the finisher and the chariot
  const fin = Object.assign(at(400), { id: 'a', facing: 1, state: 'attacking-4', t: PHYS.attack3Active[0] + 0.02, atkId: 1 });
  assert.equal(findHits([{ id: 'a', f: fin }, { id: 'v', f: Object.assign(at(440), { id: 'v' }) }], new Set())[0].knockdown, true);
  const driver = Object.assign(at(300), { id: 'a', chariot: { id: 1, x0: 300, y: WORLD.floorY, dir: 1, age: 0.2 } });
  const trampled = findHits([{ id: 'a', f: driver }, { id: 'v', f: Object.assign(at(420), { id: 'v' }) }], new Set());
  assert.equal(trampled.length, 1);
  assert.equal(trampled[0].kind, 'chariot');
  assert.equal(trampled[0].knockdown, false, 'the third special never knocks down');
  // applyHitEffect follows the event
  const x = at(400);
  applyHitEffect(x, { dir: 1, knockdown: false });
  assert.equal(x.state, 'hit-recovery');
  const y = at(400);
  applyHitEffect(y, { dir: 1, knockdown: true });
  assert.equal(y.state, 'downed');
});

test('knockdown state survives the network (pack/unpack)', () => {
  const f = at(400);
  applyHit(f, 1, true);
  let n = 0;
  while (f.state === 'downed' && n++ < 300) run(f, I());
  const u = unpack(pack(f));
  assert.equal(u.state, 'knocked-down');
  assert.equal(u.dnd, true);
  assert.equal(u.dur, PHYS.downTime);
});

test('findHits: one hit per swing per victim, not through invulnerability', () => {
  const a = Object.assign(at(400), { id: 'a', facing: 1 });
  const b = Object.assign(at(400 + PHYS.width + 20), { id: 'b' });
  const c = Object.assign(at(400 - PHYS.width - 20), { id: 'c' }); // behind
  run(a, I({ attack: true }));
  run(a, I(), secs(0.1));
  const seen = new Set();
  const all = [{ id: 'a', f: a }, { id: 'b', f: b }, { id: 'c', f: c }];
  assert.deepEqual(findHits(all, seen), [{ by: 'a', victim: 'b', dir: 1, ratio: 100, knockdown: false, win: 0 }]);
  assert.deepEqual(findHits(all, seen), [], 'same swing does not hit twice');
  run(a, I(), secs(1));
  run(a, I({ attack: true }));
  run(a, I(), secs(0.1));
  b.invuln = 0.5;
  assert.deepEqual(findHits(all, seen), []);
});

test('walls keep fighters in the room; pack/unpack round-trips', () => {
  const f = at(WORLD.left + 30);
  run(f, I({ x: -1 }), 30);
  assert.equal(f.x, WORLD.left + PHYS.width / 2);
  const u = unpack(pack(f));
  assert.equal(u.x, f.x);
  assert.equal(u.state, f.state);
  assert.equal(unpack({ ...pack(f), s: 'flying' }).state, 'idle', 'unknown states are rejected');
});

// ---------------------------------------------------------------- MP ---

test('game pace: everything runs at TIME_SCALE of real time', () => {
  const f = at(400);
  run(f, I({ attack: true }));
  run(f, I(), Math.round(PHYS.attackTime / SIM_DT) - 2); // the swing's length in REAL frames...
  assert.equal(f.state, 'attacking', '...is not enough: it is slowed down');
  run(f, I(), secs(PHYS.attackTime));
  assert.equal(f.state, 'idle');
});

test('MP: starts at 10%, regenerates 2%/s in half-second ticks', () => {
  const f = at(400);
  assert.equal(f.mp, MP.start);
  const realFrames = (s) => Math.round(s / SIM_DT);
  run(f, I(), realFrames(0.4));
  assert.equal(f.mp, 10, 'no tick yet');
  run(f, I(), realFrames(0.2));
  assert.equal(f.mp, 11, 'one tick: +1');
  run(f, I(), realFrames(10));
  assert.ok(Math.abs(f.mp - 31) < 1.01, `≈ +2 per second (${f.mp})`);
  f.mp = 99.5;
  run(f, I(), realFrames(2));
  assert.equal(f.mp, MP.max, 'capped');
});

test('MP: holding attack charges in any state (hit-recovery, downed, knocked down, fallen); the effect shows after MP.showAfter', () => {
  assert.equal(MP.showAfter, 0.3);
  for (const state of ['hit-recovery', 'downed', 'knocked-down', 'fallen', 'special']) {
    const f = Object.assign(at(400), { mp: 80, state, dur: 5, t: 0 });
    run(f, I({ attackHeld: true }), Math.round(0.5 / SIM_DT));
    assert.equal(f.charging, true, `${state} charges`);
    assert.ok(f.charge > 0, `${state} has charge`);
    assert.ok(f.holdT >= MP.showAfter, 'hold time is what the renderer reads');
  }
});

test('MP: hold attack to charge (a section per 0.75 s, up to your MP); release on the ground to spin', () => {
  const realFrames = (s) => Math.round(s / SIM_DT);
  const f = Object.assign(at(400), { mp: 80 });
  run(f, I({ attackHeld: true }), realFrames(MP.chargeDelay + 0.3));
  assert.equal(f.charging, true);
  assert.ok(Math.abs(f.charge - 0.3 * MP.chargePerSec) < 1.5, `0.3 s of charge (${f.charge})`);
  run(f, I({ attackHeld: true }), realFrames(5));
  assert.ok(Math.abs(f.charge - f.mp) < 1.5, 'never more than you have');
  // Released with less than a section: nothing happens, nothing spent
  const g = Object.assign(at(400), { mp: 80 });
  run(g, I({ attackHeld: true }), realFrames(MP.chargeDelay + 0.3));
  run(g, I());
  assert.equal(g.state, 'idle');
  assert.ok(g.mp >= 80);
  // A full section: the special, which costs that section
  const h = Object.assign(at(400), { mp: 50 });
  run(h, I({ attackHeld: true }), realFrames(MP.chargeDelay + 0.65 / 0.8));
  const before = h.mp; // (it also regenerated a little while charging)
  run(h, I());
  assert.equal(h.state, 'special');
  assert.equal(h.specialLv, 1);
  assert.ok(Math.abs(h.mp - (before - MP.section)) < 1.01, `paid one section (${h.mp})`);
  // standing still, hitting on both sides, untargetable
  run(h, I({ x: 1 }), secs(0.2));
  assert.equal(h.vx, 0);
  const box = attackBox(h);
  assert.ok(box.x < h.x - 90 && box.x + box.w > h.x + 90, 'hits across the x axis');
  const foe = Object.assign(at(400 + 60), { id: 'foe', state: 'attacking', t: PHYS.attackActive[0] + 0.01, atkId: 1, facing: -1 });
  const hits = findHits([{ id: 'h', f: h }, { id: 'foe', f: foe }], new Set());
  assert.deepEqual(hits.map((x) => x.victim), ['foe'], 'the foe gets hit, the spinner does not');
  run(h, I(), secs(PHYS.specialTime));
  assert.equal(h.state, 'idle');
});

test('MP: no skill in the air; the spin deals 1', () => {
  const realFrames = (s) => Math.round(s / SIM_DT);
  const f = Object.assign(at(400), { mp: 100 });
  run(f, I({ attackHeld: true }), realFrames(MP.chargeDelay + 0.65 / 0.8));
  const foe = Object.assign(at(450), { id: 'foe' });
  run(f, I());
  assert.equal(f.state, 'special');
  run(f, I(), secs(0.1));
  assert.equal(findHits([{ id: 'f', f }, { id: 'foe', f: foe }], new Set())[0].ratio, 100);
  // charged, then jumped: releasing in the air does nothing and costs nothing
  const g = Object.assign(at(400), { mp: 100 });
  run(g, I({ attackHeld: true }), realFrames(MP.chargeDelay + 1.2));
  run(g, I({ attackHeld: true, jump: true, jumpHeld: true }), 5);
  run(g, I({ jumpHeld: true }));
  assert.notEqual(g.state, 'special');
  assert.ok(g.mp > 95);
});

test('MP: hit while charging at least one section → charge lost, knocked down at once for the long getting-down', () => {
  const realFrames = (s) => Math.round(s / SIM_DT);
  const f = Object.assign(at(400), { mp: 90 });
  run(f, I({ attackHeld: true }), realFrames(MP.chargeDelay + 1.5)); // ≈ 50 charged
  const charged = f.charge;
  const before = f.mp;
  assert.ok(charged > MP.section);
  applyHit(f, 1); // even a blow that would only stagger
  assert.equal(f.heavy, true);
  assert.ok(Math.abs(f.mp - (before - charged)) < 0.01, 'lost what was charged');
  assert.equal(f.charging, false);
  assert.equal(f.state, 'knocked-down', 'down at once: it does not wait to land');
  assert.equal(f.grounded, false, 'still in the air, already getting down');
  assert.equal(canBeHit(f), false, 'untargetable from that moment');
  assert.equal(f.dur, PHYS.chargeDownTime);
  run(f, I({ attackHeld: true }), secs(PHYS.chargeDownTime - 0.1));
  assert.equal(f.state, 'knocked-down', 'the getting down takes the long time');
  run(f, I({ attackHeld: true }), secs(0.12));
  assert.notEqual(f.state, 'knocked-down');
  assert.ok(f.invuln > PHYS.getUpGrace * 0.9, 'then the grace second');
  assert.equal(f.charging, false, 'holding the key from before does not restart the charge');
  // Below the first section: a normal stagger, MP kept
  const g = Object.assign(at(400), { mp: 90 });
  run(g, I({ attackHeld: true }), realFrames(MP.chargeDelay + 0.5));
  applyHit(g, 1);
  assert.equal(g.heavy, false);
  assert.equal(g.state, 'hit-recovery');
  assert.ok(g.mp >= 90);
  // Exactly one full section charged: already enough
  const h = Object.assign(at(400), { mp: 90, charging: true, charge: MP.section });
  applyHit(h, 1);
  assert.equal(h.heavy, true);
  assert.equal(h.state, 'knocked-down');
});

test('MP: charging does not slow you down and is not sent to other players', () => {
  const a = at(400);
  const b = Object.assign(at(400), { mp: 90 });
  run(b, I({ attackHeld: true }), Math.round((MP.chargeDelay + 0.1) / SIM_DT));
  assert.equal(b.charging, true);
  const ax = a.x, bx = b.x;
  run(a, I({ x: 1 }), secs(0.5));
  run(b, I({ x: 1, attackHeld: true }), secs(0.5));
  assert.equal(b.charging, true);
  assert.ok(Math.abs((b.x - bx) - (a.x - ax)) < 0.5, 'same walking distance');
  const wire = pack(b);
  assert.equal(JSON.stringify(wire).includes('"ch"'), false);
  assert.equal(unpack(wire).charging, undefined);
});

test('time freeze: 1.2 s within 200 px of the caster (caster included), 0.5 s within 400 px, none beyond', () => {
  const caster = at(600);
  const near = at(750);
  const far = at(950);
  const out = at(1050);
  assert.equal(timeFreeze(caster.x, caster.y, caster), FREEZE.nearTime);
  assert.equal(timeFreeze(caster.x, caster.y, near), 1.2);
  assert.equal(timeFreeze(caster.x, caster.y, far), 0.5);
  assert.equal(timeFreeze(caster.x, caster.y, out), 0);
  assert.equal(out.freeze, 0);
  // a farther special never shortens a longer freeze
  timeFreeze(far.x + 300, far.y, near);
  assert.equal(near.freeze, 1.2);
});

test('time freeze: a frozen fighter stops completely (real seconds), then carries on', () => {
  const f = at(600);
  run(f, I({ x: 1 }), 10);
  const x = f.x;
  const t = f.t;
  const mp = f.mp;
  timeFreeze(f.x, f.y, f);
  run(f, I({ x: 1, jump: true, attack: true }), Math.round((FREEZE.nearTime - 0.1) / SIM_DT));
  assert.equal(f.x, x);
  assert.equal(f.t, t);
  assert.equal(f.mp, mp);
  run(f, I({ x: 1 }), Math.round(0.2 / SIM_DT));
  assert.equal(f.freeze, 0);
  assert.ok(f.x > x);
});

test('time freeze: a frozen swing does not hit, and a hit breaks the freeze', () => {
  const a = at(600);
  const v = at(650);
  run(a, I({ attack: true }), secs(0.1)); // mid-thrust, in reach
  assert.ok(attackBox(a));
  a.freeze = 1;
  assert.equal(findHits([{ id: 'a', f: a }, { id: 'v', f: v }], new Set()).length, 0);
  a.freeze = 0;
  assert.equal(findHits([{ id: 'a', f: a }, { id: 'v', f: v }], new Set()).length, 1);
  v.freeze = 1.5;
  applyHit(v, 1);
  assert.equal(v.freeze, 0);
  assert.equal(v.state, 'hit-recovery');
});

test('time freeze: the special raises spId, which travels in the network packet with the freeze', () => {
  const f = at(600);
  f.mp = 50;
  run(f, I({ attackHeld: true }), Math.round(1.4 / SIM_DT));
  run(f, I(), 1);
  assert.equal(f.state, 'special');
  assert.equal(f.spId, 1);
  f.freeze = 2;
  const u = unpack(pack(f));
  assert.equal(u.spId, 1);
  assert.equal(u.freeze, 2);
});

test('sweep strike: release 2 sections (holding a direction picks the side) → sweep, leap, freeze at the top, plunge, stuck', () => {
  const realFrames = (s) => Math.round(s / SIM_DT);
  const f = Object.assign(at(400), { id: 'f', mp: 100, facing: -1 });
  run(f, I({ attackHeld: true }), realFrames(MP.chargeDelay + 1.3 / 0.8)); // 2 sections
  const before = f.mp;
  run(f, I({ x: 1 }));
  assert.equal(f.state, 'sweeping');
  assert.equal(f.facing, 1, 'faces where you hold');
  assert.ok(Math.abs(f.mp - (before - 2 * MP.section)) < 1.01, 'costs 2 sections');
  // the leg sweep: low, in front, knocks down for no damage
  const foe = Object.assign(at(470), { id: 'foe' });
  run(f, I(), secs(PHYS.sweepActive[0] + 0.02));
  const sweep = findHits([{ id: 'f', f }, { id: 'foe', f: foe }], new Set());
  assert.equal(sweep.length, 1);
  assert.equal(sweep[0].kind, 'sweep');
  assert.equal(sweep[0].ratio, 0);
  knockDown(foe, sweep[0].dir);
  assert.equal(foe.state, 'knocked-down');
  assert.equal(foe.invuln, 0, 'no mercy: the plunge has to land');
  assert.equal(canBeHit(foe), true, 'and a swept foe is still hittable');
  // untargetable through the whole move (a foe swinging at it misses)
  const swing = Object.assign(at(440), { id: 'sw', state: 'attacking', t: PHYS.attackActive[0] + 0.01, atkId: 1, facing: -1 });
  assert.equal(findHits([{ id: 'f', f }, { id: 'sw', f: swing }], new Set()).filter((h) => h.victim === 'f').length, 0);
  // the leap forward, up to the top, where the time freeze starts
  run(f, I(), secs(PHYS.sweepTime));
  assert.equal(f.state, 'leaping');
  const sp = f.spId;
  let top = f.y;
  let frames = 0;
  while (f.state === 'leaping' && frames++ < 200) { run(f, I()); top = Math.min(top, f.y); }
  assert.equal(f.state, 'plunging');
  assert.equal(f.spId, sp + 1, 'the freeze is triggered at the top of the jump');
  assert.ok(WORLD.floorY - top > 120 && WORLD.floorY - top < 170, `a small jump (${WORLD.floorY - top} px)`);
  assert.ok(f.x > 460 && f.x < 520, `a little forward (${f.x})`);
  // the plunge goes straight down and pins the lying foe for 2
  const seen = new Set();
  let pinHit = null;
  frames = 0;
  while (f.state === 'plunging' && frames++ < 200) {
    run(f, I());
    pinHit ??= findHits([{ id: 'f', f }, { id: 'foe', f: foe }], seen)[0] ?? null;
  }
  assert.equal(f.state, 'stuck');
  assert.ok(pinHit, 'the plunge hit the foe');
  assert.equal(pinHit.kind, 'pin');
  assert.equal(pinHit.ratio, 350);
  pin(foe, pinHit.dir);
  assert.equal(foe.state, 'knocked-down');
  assert.equal(foe.dnd, true, 'the pin is a knockdown: untargetable while it gets up');
  assert.equal(canBeHit(foe), false);
  // stuck for 0.5 real seconds, and hittable meanwhile
  const swing2 = Object.assign(at(f.x + 40), { id: 'sw2', state: 'attacking', t: PHYS.attackActive[0] + 0.01, atkId: 1, facing: -1 });
  assert.equal(findHits([{ id: 'f', f }, { id: 'sw2', f: swing2 }], new Set()).filter((h) => h.victim === 'f').length, 1);
  run(f, I(), realFrames(0.45));
  assert.equal(f.state, 'stuck');
  run(f, I(), realFrames(0.1));
  assert.equal(f.state, 'idle');
});

test('MP: the sections charged pick the skill (1 spin, 2 sweep strike, 3 chariot), each costing exactly that', () => {
  const realFrames = (s) => Math.round(s / SIM_DT);
  const cast = (secsHeld, x = 0, mp = 100) => {
    const f = Object.assign(at(400), { mp });
    run(f, I({ attackHeld: true }), realFrames(MP.chargeDelay + secsHeld));
    const before = f.mp;
    run(f, I({ x }));
    return { f, spent: before - f.mp };
  };
  const one = cast(0.65 / 0.8); // (holds are longer than they were: the charge is 80% of its old speed)
  assert.equal(one.f.state, 'special');
  assert.ok(Math.abs(one.spent - MP.section) < 1e-6, `1 section (${one.spent})`);
  const two = cast(1.25 / 0.8); // 2 sections, no direction held: still the sweep strike
  assert.equal(two.f.state, 'sweeping');
  assert.ok(Math.abs(two.spent - 2 * MP.section) < 1e-6, `2 sections (${two.spent})`);
  const twoMore = cast(1.6 / 0.8); // between 2 and 3: still 2, and only 2 are spent
  assert.equal(twoMore.f.state, 'sweeping');
  assert.ok(Math.abs(twoMore.spent - 2 * MP.section) < 1e-6);
  const three = cast(2.2 / 0.8);
  assert.equal(three.f.state, 'summoning');
  assert.ok(three.f.chariot);
  assert.ok(Math.abs(three.spent - 3 * MP.section) < 1e-6);
});

test('MP: 5% buffer — 95% of a section counts, even with less MP than it costs', () => {
  const realFrames = (s) => Math.round(s / SIM_DT);
  assert.equal(chargedSections(MP.section * 0.94), 0);
  assert.equal(chargedSections(MP.section * 0.95), 1);
  assert.equal(chargedSections(MP.section * 1.95), 2);
  assert.equal(chargedSections(MP.section * 2.95), 3);
  // only 32 MP (96% of a section): the spin still happens, for all 32
  const f = Object.assign(at(400), { mp: 32, mpTick: -100 }); // (no regen meanwhile)
  run(f, I({ attackHeld: true }), realFrames(MP.chargeDelay + 1));
  assert.ok(Math.abs(f.charge - 32) < 0.01);
  run(f, I());
  assert.equal(f.state, 'special');
  assert.equal(f.mp, 0);
  // 99 MP (97% of the third section) is enough for the chariot; 97 MP (91%) is not
  const h = Object.assign(at(400), { mp: 97, mpTick: -100 });
  run(h, I({ attackHeld: true }), realFrames(MP.chargeDelay + 2.5));
  run(h, I());
  assert.equal(h.state, 'sweeping');
  const g = Object.assign(at(400), { mp: 99, mpTick: -100 });
  run(g, I({ attackHeld: true }), realFrames(MP.chargeDelay + 2.5));
  run(g, I());
  assert.equal(g.state, 'summoning');
  assert.equal(g.mp, 0);
});

test('golden chariot: ethereal, 500 real px/s straight across, through walls; tramples each foe once for 3', () => {
  const realFrames = (s) => Math.round(s / SIM_DT);
  const f = Object.assign(at(300), { id: 'f', mp: 100, facing: -1 });
  run(f, I({ attackHeld: true }), realFrames(MP.chargeDelay + 2.2 / 0.8));
  run(f, I({ x: 1 })); // facing right
  const c = f.chariot;
  assert.equal(c.dir, 1);
  assert.equal(chariotX(c), f.x - PHYS.chariotBehind, 'appears just behind the caster');
  const x0 = chariotX(c);
  run(f, I(), realFrames(1));
  assert.ok(Math.abs(chariotX(f.chariot) - x0 - 500) < 10, 'about 500 px in a real second');
  assert.equal(f.chariot.y, WORLD.floorY, 'no gravity, no physics');
  // a foe in its way gets hit once, the caster never
  const foe = Object.assign(at(chariotX(f.chariot) + 40), { id: 'foe' });
  const seen = new Set();
  const hits = findHits([{ id: 'f', f }, { id: 'foe', f: foe }], seen);
  assert.deepEqual(hits.map((h) => [h.victim, h.ratio, h.kind, h.dir]), [['foe', 500, 'chariot', 1]]);
  assert.equal(findHits([{ id: 'f', f }, { id: 'foe', f: foe }], seen).length, 0, 'once per chariot');
  // it keeps going through the arena wall, then it's gone
  run(f, I(), realFrames(3));
  assert.equal(f.chariot, null);
  // over the network
  const g = Object.assign(at(300), { id: 'g', chariot: { id: 4, x0: 10, y: 600, dir: -1, age: 0.5 } });
  assert.deepEqual(unpack(pack(g)).chariot, { id: 4, x0: 10, y: 600, dir: -1, age: 0.5 });
  assert.equal(unpack(pack(at(300))).chariot, null);
});

test('knocked down: lying low (wide, short hurtbox), no control, then up', () => {
  const f = at(400);
  knockDown(f, 1);
  const hb = hurtbox(f);
  assert.ok(hb.h < PHYS.height / 2 && hb.w > PHYS.width);
  run(f, I({ x: 1, jump: true, jumpHeld: true }), secs(PHYS.knockedDownTime - 0.3));
  assert.equal(f.state, "knocked-down");
  assert.ok(Math.abs(f.vx) < 130, "input does nothing");
  run(f, I(), secs(0.25));
  assert.equal(f.state, 'knocked-down');
  run(f, I(), secs(0.1));
  assert.equal(f.state, 'idle');
});

test('MP: dashing (and jumping) while charging keeps the charge building', () => {
  const realFrames = (s) => Math.round(s / SIM_DT);
  const f = Object.assign(at(400), { mp: 100 });
  run(f, I({ attackHeld: true }), realFrames(MP.chargeDelay + 0.3));
  assert.equal(f.charging, true);
  const c0 = f.charge;
  run(f, I({ attackHeld: true, dash: 1 }));
  assert.equal(f.state, 'dashing');
  run(f, I({ attackHeld: true }), 5);
  assert.equal(f.charging, true, 'still charging during the dash');
  assert.ok(f.charge > c0);
  run(f, I({ attackHeld: true }), secs(PHYS.dashTime + 0.1));
  assert.equal(f.charging, true, 'and after it');
  assert.notEqual(f.state, 'special');
});

test('attack key: every press swings at once (if it can) and starts charging at once, in any state', () => {
  const realFrames = (s) => Math.round(s / SIM_DT);
  // the press swings straight away, as without MP — and the charge starts with it
  const a = Object.assign(at(400), { mp: 100 });
  run(a, I({ attack: true, attackHeld: true }));
  assert.equal(a.state, 'attacking');
  run(a, I({ attackHeld: true }));
  assert.equal(a.charging, true, 'no delay');
  assert.ok(a.charge > 0);
  // keeps charging through the swing, a taunt, a dash...
  run(a, I({ attackHeld: true }), secs(PHYS.attackTime));
  run(a, I({ attackHeld: true, taunt: true }));
  assert.equal(a.state, 'taunting');
  run(a, I({ attackHeld: true }), 10);
  assert.equal(a.charging, true);
  // ...and a release on the ground casts the skill for what was charged (here 1 section)
  const b = Object.assign(at(400), { mp: 100 });
  run(b, I({ attack: true, attackHeld: true }));
  run(b, I({ attackHeld: true }), realFrames(0.62 / 0.8));
  assert.equal(chargedSections(b.charge), 1);
  run(b, I());
  assert.equal(b.state, 'special');
  // pressing attack while the spin runs charges again, but releasing mid-skill fizzles (free)
  run(b, I({ attack: true, attackHeld: true }));
  run(b, I({ attackHeld: true }), secs(0.1));
  assert.equal(b.charging, true);
  const mp = b.mp;
  run(b, I());
  assert.equal(b.charging, false);
  assert.ok(b.mp >= mp);
  // a tap doesn't charge enough for anything: just the swing
  const c = Object.assign(at(400), { mp: 100 });
  run(c, I({ attack: true, attackHeld: true }));
  run(c, I({ attackHeld: true }), 5);
  run(c, I());
  assert.equal(c.state, 'attacking');
  assert.equal(c.mp, 100);
});

test('projectiles ignore the time freeze: a frozen caster\'s chariot keeps moving and still tramples', () => {
  const f = Object.assign(at(300), { id: 'f', chariot: { id: 1, x0: 200, y: WORLD.floorY, dir: 1, age: 0 } });
  const foe = Object.assign(at(500), { id: 'foe' });
  timeFreeze(f.x, f.y, f);
  assert.ok(f.freeze > 0);
  const x0 = chariotX(f.chariot);
  run(f, I(), Math.round(0.5 / SIM_DT));
  assert.ok(f.freeze > 0 && Math.abs(chariotX(f.chariot) - x0 - 250) < 8, 'moved 250 px while frozen');
  foe.freeze = 1; // a frozen victim is trampled too
  run(f, I(), Math.round(0.3 / SIM_DT));
  assert.equal(findHits([{ id: 'f', f }, { id: 'foe', f: foe }], new Set())[0]?.kind, 'chariot');
});

test('4-hit combo: presses chain through the buffer; hits 1–2 stagger, the finisher knocks down', () => {
  const a = Object.assign(at(400), { id: 'a', facing: 1 });
  const v = Object.assign(at(400 + PHYS.width + 30), { id: 'v' });
  const all = [{ id: 'a', f: a }, { id: 'v', f: v }];
  const seen = new Set();
  const states = [];
  const hits = [];
  const frame = (inp) => {
    run(a, inp);
    stepFighter(v, I());
    states.push(a.state);
    for (const h of findHits(all, seen)) {
      hits.push(h.knockdown ? 'knockdown' : 'stagger');
      applyHit(v, h.dir, h.knockdown);
    }
  };
  frame(I({ attack: true }));
  // press again early in the swing: buffered, it chains once the sweep's hit window ends
  for (let i = 0; i < secs(0.05); i++) frame(I());
  frame(I({ attack: true }));
  for (let i = 0; i < secs(0.9); i++) frame(I());
  assert.deepEqual([...new Set(states)], ['attacking', 'attacking-2', 'idle'], 'only two presses: two swings');
  // a third press for the finisher, with the anticipation before it hits
  const b = Object.assign(at(400), { id: 'b', facing: 1 });
  const w = Object.assign(at(400 + PHYS.width + 30), { id: 'w' });
  const all2 = [{ id: 'b', f: b }, { id: 'w', f: w }];
  const seen2 = new Set();
  const kinds = [];
  let launched = false;
  const tick = (inp) => {
    run(b, inp);
    stepFighter(w, I());
    for (const h of findHits(all2, seen2)) {
      kinds.push([h.knockdown ? 'knockdown' : 'stagger', b.state]);
      applyHit(w, h.dir, h.knockdown);
      if (!h.knockdown) assert.equal(w.grounded, true, 'a stagger does not launch');
      assert.equal(w.invuln, 0, 'no mercy after any blow');
      if (h.knockdown) launched = !w.grounded && w.state === 'downed';
    }
  };
  tick(I({ attack: true }));
  for (let i = 0; i < secs(0.1); i++) tick(I({ attack: true })); // mashing (buffer)
  for (let i = 0; i < secs(1.2); i++) tick(I({ attack: true }));
  assert.deepEqual(kinds.map((k) => k[0]), ['stagger', 'stagger', 'stagger', 'knockdown'], JSON.stringify(kinds));
  assert.deepEqual(kinds.map((k) => k[1]), ['attacking', 'attacking-2', 'attacking-3', 'attacking-4']);
  assert.equal(launched, true, 'the finisher launches the victim, who is downed');
  assert.ok(PHYS.attack3Active[0] > 0.1, 'with an anticipation before it');
});
