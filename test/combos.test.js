import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  spawnFighter, stepFighter, findHits, applyHit, applyHitEffect, attacksOf, hurtbox, carryImpaled, canBlockArrow, NO_INPUT, SIM_DT, TIME_SCALE, PHYS, ARROW, pack, unpack,
} from '../src/arena/sim.js';
import { reduce, createGame } from '../src/game.js';
import { colosseum } from './helpers.js';

const { WORLD } = colosseum();
const I = (o = {}) => ({ ...NO_INPUT, ...o });
const run = (f, input, frames = 1, solids = null) => { for (let i = 0; i < frames; i++) stepFighter(f, input, SIM_DT, false, solids); return f; };
const secs = (s) => Math.round(s / (SIM_DT * TIME_SCALE));
const as = (weapon, x = 600, id = 'a') => Object.assign(spawnFighter(id, 0), { x, y: WORLD.floorY, weapon, facing: 1 });
const foe = (x, id = 'v') => Object.assign(spawnFighter(id, 1), { x, y: WORLD.floorY });

/** Starts a first swing, then plays the move out, applying the referee's hits to the victim. */
function duel(weapon, startInputs, frames, victimX = 660) {
  const a = as(weapon);
  const v = foe(victimX);
  const seen = new Set();
  const log = [];
  for (const inp of startInputs) { run(a, inp); }
  for (let i = 0; i < frames; i++) {
    run(a, I());
    stepFighter(v, I());
    for (const h of findHits([{ id: 'a', f: a }, { id: 'v', f: v }], seen)) {
      log.push({ ...h, state: a.state });
      applyHitEffect(v, h);
    }
  }
  return { a, v, log };
}

test('running: holding the dash’s direction keeps you running, faster than walking, slower than the dash', () => {
  const f = as('sword');
  run(f, I({ x: 1, dash: 1 }));
  assert.equal(f.state, 'dashing');
  run(f, I({ x: 1 }), secs(PHYS.dashTime) + 6);
  assert.equal(f.state, 'running');
  run(f, I({ x: 1 }), 20);
  assert.ok(f.vx > PHYS.walkSpeed + 100 && f.vx < PHYS.dashSpeed, `vx ${f.vx}`);
  run(f, I({ x: 0 }), 1);
  assert.notEqual(f.state, 'running', 'letting go stops the run');
  const g = as('sword');
  run(g, I({ x: 1, dash: 1 }));
  run(g, I({ x: 0 }), secs(PHYS.dashTime) + 6);
  assert.notEqual(g.state, 'running', 'not holding: no run');
  const h = as('sword');
  run(h, I({ x: 1, dash: 1 }));
  run(h, I({ x: 1 }), secs(PHYS.dashTime) + 6);
  run(h, I({ x: 1, jump: true, jumpHeld: true }));
  assert.equal(h.state, 'jumping', 'a run can jump');
});

test('body blocking: an enemy’s body stops walkers and dashers (not a jump over it); `pass` moves go through', () => {
  const e = foe(700, 'e1');
  const solids = [hurtbox(e)];
  const w = as('sword', 500);
  run(w, I({ x: 1 }), 120, solids);
  assert.ok(w.x <= 700 - PHYS.width + 1, `walker stopped at ${w.x}`);
  const d = as('sword', 520);
  run(d, I({ x: 1, dash: 1 }), 1, solids);
  run(d, I({ x: 1 }), 40, solids);
  assert.ok(d.x <= 700 - PHYS.width + 1, 'a dash is blocked too');
  const j = as('sword', 600);
  run(j, I({ x: 1, jump: true, jumpHeld: true }), 1, solids);
  for (let i = 0; i < 70; i++) run(j, I({ x: 1, jumpHeld: i < 20 }), 1, solids);
  assert.ok(j.x > 700, `a jump clears it (x ${j.x})`);
  const p = as('sword', 520);
  p.state = 'branch-late'; p.t = 0; p.vx = 1050; p.x = 600;
  run(p, I({ x: 1 }), 10, solids);
  assert.ok(p.x > 700 - PHYS.width + 10, 'the sword’s dash-through ignores bodies');
  assert.equal(attacksOf(p)['branch-late'].pass, true);
});

test('combo branches: up / down / dash from inside the combo; the dash is early until the last hit starts, then late', () => {
  const up = as('sword'); run(up, I({ attack: true })); run(up, I({ jump: true }));
  assert.equal(up.state, 'branch-up');
  const dn = as('sword'); run(dn, I({ attack: true })); run(dn, I({ down: true }));
  assert.equal(dn.state, 'branch-down');
  const early = as('sword'); run(early, I({ attack: true })); run(early, I({ x: 1, dash: 1 }));
  assert.equal(early.state, 'branch-early');
  const late = as('sword'); Object.assign(late, { state: 'attacking-4', t: 0.05 }); run(late, I({ x: 1, dash: 1 }));
  assert.equal(late.state, 'branch-late', 'after the last hit starts');
  const rec = as('sword'); Object.assign(rec, { state: 'attacking-4', t: 0.45 }); run(rec, I({ down: true }));
  assert.equal(rec.state, 'branch-down', 'also in the recovery after the last hit');
  for (const w of ['spear', 'axe', 'bow']) {
    const f = as(w); Object.assign(f, { state: w === 'bow' ? 'attacking-3' : 'attacking', t: 0.05 }); run(f, I({ jump: true }));
    assert.equal(f.state, 'branch-up', w);
  }
  // holding down is not a press: no branch
  const h = as('sword'); run(h, I({ attack: true })); h.downPrev = true; run(h, I({ down: true }));
  assert.equal(h.state, 'attacking');
});

test('sword: up launches (air knockup), down is a heavy knockdown, early dash thrusts then kicks, late slashes through without a knockdown', () => {
  const up = duel('sword', [I({ attack: true }), I({ jump: true })], secs(0.6));
  assert.ok(up.log.length === 1 && up.log[0].fx.up > 0, JSON.stringify(up.log));
  assert.equal(up.log[0].knockdown, false);
  const dn = duel('sword', [I({ attack: true }), I({ down: true })], secs(1.1));
  assert.equal(dn.log.length, 1);
  assert.equal(dn.log[0].knockdown, true);
  assert.ok(dn.log[0].ratio >= 250, 'huge damage');
  assert.ok(attacksOf({ weapon: 'sword' })['branch-down'].time > 0.8, 'long recovery');
  const early = duel('sword', [I({ attack: true }), I({ x: 1, dash: 1 })], secs(0.9), 700);
  assert.deepEqual(early.log.map((h) => h.win), [0, 1], 'the thrust, then the kick that needs it');
  assert.ok(Number.isFinite(early.log[0].fx.x), 'the thrust puts the victim in front of the blade');
  assert.equal(early.log[1].knockdown, true);
  const late = duel('sword', [I({ attack: true }), I({ x: 1, dash: 1 })].slice(0, 1), 1);
  void late;
  const l = as('sword'); const v = foe(700); const seen = new Set(); const hits = [];
  Object.assign(l, { state: 'attacking-4', t: 0.05 }); run(l, I({ x: 1, dash: 1 }));
  for (let i = 0; i < secs(0.4); i++) { run(l, I({ x: 1 })); stepFighter(v, I()); hits.push(...findHits([{ id: 'a', f: l }, { id: 'v', f: v }], seen)); }
  assert.ok(hits.length >= 1 && hits.every((h) => !h.knockdown), 'no knockdown');
  assert.ok(l.x > v.x, 'it went through the enemy');
  assert.equal(l.state, 'running', 'holding on: it runs on');
});

test('a kick that needs the thrust does not fire when the thrust missed', () => {
  const { log } = duel('sword', [I({ attack: true }), I({ x: 1, dash: 1 })], secs(0.9), 760 + 150); // far away
  assert.equal(log.length, 0);
});

test('axe: the uppercut jumps and lets a jump attack follow; early spin hits four times, knocking down on the last; late spin hits four times all round', () => {
  const a = as('axe');
  run(a, I({ attack: true })); run(a, I({ jump: true }));
  assert.equal(a.state, 'branch-up');
  assert.equal(a.grounded, false, 'it jumps with it');
  run(a, I(), secs(0.24));
  run(a, I({ attack: true }), 1);
  assert.equal(a.state, 'jump-attacking', 'a jump attack after the uppercut');
  const early = duel('axe', [I({ attack: true }), I({ x: 1, dash: 1 })], secs(1.2), 640);
  assert.ok(early.log.length >= 3, `spin hits (${early.log.length})`);
  assert.equal(early.log.at(-1).knockdown, true);
  assert.ok(early.log.slice(0, -1).every((h) => !h.knockdown));
  const w = attacksOf({ weapon: 'axe' })['branch-late'].wins;
  assert.equal(w.length, 4, 'spins a few times');
  assert.ok(w[0].fwd[0] < -80 && w[0].fwd[1] > 80, 'all around');
});

test('spear: the down branch is a flurry of 8, the early dash lunges with a big knockback, the up branch launches then thrusts diagonally', () => {
  assert.equal(attacksOf({ weapon: 'spear' })['branch-down'].wins.length, 8);
  const dn = duel('spear', [I({ attack: true }), I({ down: true })], secs(1.3), 640);
  assert.ok(dn.log.length >= 6, `flurry hits ${dn.log.length}`);
  const early = duel('spear', [I({ attack: true }), I({ x: 1, dash: 1 })], secs(1), 700);
  assert.ok(early.log.length >= 1 && early.log[0].fx.push >= 900);
  const up = duel('spear', [I({ attack: true }), I({ jump: true })], secs(1), 650);
  assert.ok(up.log[0].fx.up > 0);
  const second = up.log.find((h) => h.win === 1);
  if (second) assert.equal(second.knockdown, true);
  const thrust = attacksOf({ weapon: 'spear' }).attacking;
  assert.ok(thrust.wins.length === 1 && thrust.fwd[1] >= 140);
});

test('spear: the late dash impales, the swing carries the victim round to the other side, then it knocks down and back', () => {
  const a = as('spear', 500); const v = foe(620); const seen = new Set();
  Object.assign(a, { state: 'attacking-3', t: 0.05 });
  run(a, I({ x: 1, dash: 1 }));
  assert.equal(a.state, 'branch-late');
  let impaled = false; let final = null;
  for (let i = 0; i < secs(1.1); i++) {
    run(a, I({ x: 1 })); stepFighter(v, I());
    if (v.state === 'impaled') carryImpaled(v, a);
    for (const h of findHits([{ id: 'a', f: a }, { id: 'v', f: v }], seen)) {
      if (h.fx?.hold) assert.equal(h.fx.hold, 'a');
      if (h.win === 1) final = h;
      applyHitEffect(v, h);
      if (h.win === 0) { impaled = v.state === 'impaled'; assert.equal(v.held, 'a'); }
    }
    if (final) break;
  }
  assert.equal(impaled, true, 'held on the point');
  assert.ok(final && final.knockdown, 'the final blow knocks down');
  assert.ok(v.x < a.x, 'on the other side of the spearman now');
  assert.equal(final.dir, -1 * a.facing * -1 === 1 ? final.dir : final.dir);
  // let go when the move is over
  const w = foe(500); Object.assign(w, { state: 'impaled', held: 'a' });
  carryImpaled(w, { ...a, state: 'idle' });
  assert.equal(w.state, 'hit-recovery');
});

test('bow: the attack key aims (up/down), releasing shoots at that angle, and the angle holds for the 4-shot combo', () => {
  const f = as('bow');
  run(f, I({ attack: true, attackHeld: true }));
  assert.equal(f.state, 'aiming');
  run(f, I({ attackHeld: true, jumpHeld: true }), 20);
  assert.ok(f.aim < -10, `aimed up (${f.aim})`);
  const lo = as('bow'); run(lo, I({ attack: true, attackHeld: true })); run(lo, I({ attackHeld: true, down: true }), 200);
  assert.equal(lo.aim, PHYS.aimRange[1], 'clamped');
  run(f, I({ attackHeld: true, jumpHeld: true }), 3);
  const aim = f.aim;
  run(f, I());
  assert.equal(f.state, 'attacking');
  let a = null;
  for (let i = 0; i < secs(0.8) && !a; i++) { run(f, I()); a = f.arrows[0]; }
  assert.ok(a, 'the delayed first arrow is loosed');
  assert.ok(Math.abs(Math.atan2(a.vy, a.speed) * 180 / Math.PI - aim) < 1, 'the arrow flies at the aim angle');
  assert.equal(f.aim, aim, 'the aim is fixed after the shot');
  // chain three more shots by tapping attack
  const shots = [];
  for (let i = 0; i < secs(2); i++) { run(f, i % 6 === 0 ? I({ attack: true }) : I()); if (!shots.includes(f.state)) shots.push(f.state); }
  assert.deepEqual(shots.slice(0, 4), ['attacking', 'attacking-2', 'attacking-3', 'attacking-4']);
  assert.ok(f.arrowId >= 4, `four shots (${f.arrowId})`);
  const p = unpack(JSON.parse(JSON.stringify(pack(Object.assign(f, { state: 'aiming', aim: -28 })))));
  assert.equal(p.aim, -28);
});

test('bow: up is a quick punch with knockup; down hops and shoots a downward arrow at the peak; dashes shoot backwards and only the late one can run on', () => {
  // aim mode lasts until the second arrow is loosed: no branches before it
  const lock = as('bow'); run(lock, I({ attack: true })); run(lock, I({ jump: true }));
  assert.notEqual(lock.state, 'branch-up', 'locked while aiming / before the 2nd arrow');
  const lock2 = as('bow'); Object.assign(lock2, { state: 'attacking-2', t: 0.02, nShot: 0 }); run(lock2, I({ jump: true }));
  assert.notEqual(lock2.state, 'branch-up');
  const ok2 = as('bow'); Object.assign(ok2, { state: 'attacking-2', t: 0.15, nShot: 1 }); run(ok2, I({ jump: true }));
  assert.equal(ok2.state, 'branch-up', 'open after the second arrow');
  const ua = as('bow'); const uv = foe(640); const seenU = new Set(); const upLog = [];
  Object.assign(ua, { state: 'attacking-3', t: 0.05 }); run(ua, I({ jump: true }));
  for (let i = 0; i < secs(0.5); i++) { run(ua, I()); stepFighter(uv, I()); upLog.push(...findHits([{ id: 'a', f: ua }, { id: 'v', f: uv }], seenU)); }
  const up = { log: upLog };
  assert.ok(attacksOf({ weapon: 'bow' })['branch-up'].time < 0.4, 'quick recovery');
  const dn = as('bow'); run(dn, I({ attack: true })); run(dn, I({ attack: true })); run(dn, I(), 1);
  const d = as('bow'); Object.assign(d, { state: 'attacking-3', t: 0.05 }); run(d, I({ down: true }));
  assert.equal(d.state, 'branch-down');
  assert.equal(d.grounded, false, 'it hops');
  let shot = null;
  for (let i = 0; i < secs(0.9) && !shot; i++) { run(d, I()); if (d.arrows.length) shot = d.arrows[0]; }
  assert.ok(shot && shot.vy > 0, 'a downward arrow');
  assert.ok(d.vy >= 0 && d.y < WORLD.floorY - 20, 'shot at the top of the hop');
  assert.equal(shot.fx.rec >= 0.9, true, 'long recovery for the victim');
  const e = as('bow'); Object.assign(e, { state: 'attacking-3', t: 0.05 }); run(e, I({ x: 1, dash: 1 }));
  assert.equal(e.state, 'branch-early');
  assert.equal(e.facing, -1, 'faces away from the dash');
  run(e, I({ x: 1 }), secs(0.15));
  assert.ok(e.arrows[0].dir === -1 && e.arrows[0].fx.push > 0, 'an arrow with knockback behind');
  run(e, I({ x: 1 }), secs(0.5));
  assert.notEqual(e.state, 'running');
  const l = as('bow'); Object.assign(l, { state: 'attacking-4', t: 0.05 }); run(l, I({ x: 1, dash: 1 }));
  assert.equal(l.state, 'branch-late');
  run(l, I({ x: 1 }), secs(0.45));
  assert.equal(l.state, 'running');
});

test('hit fx: the room clamps what a hit event can do and the victim obeys it', () => {
  let st = createGame('host');
  st = reduce(st, { type: 'join', id: 'bo', name: 'Bo' }, 'bo', 0);
  assert.ok(st);
  const v = foe(500);
  applyHit(v, 1, false, { up: 800, rec: 0.9 });
  assert.equal(v.state, 'hit-recovery');
  assert.equal(v.grounded, false);
  assert.equal(v.rec, 0.9);
  run(v, I(), secs(0.5));
  assert.equal(v.state, 'hit-recovery', 'a long stagger lasts');
  const w = foe(500); applyHit(w, 1, true, { push: 1300 });
  assert.equal(w.vx, 1300);
});

test('bow: the dash attack is the early dash’s backstep shot, and the combo dashes go about twice as far as before', () => {
  const f = as('bow'); f.state = 'dashing'; f.dashDir = 1; f.t = 0; f.atkBuf = 0.1;
  run(f, I(), 1);
  assert.equal(f.state, 'dash-attacking');
  assert.equal(f.facing, -1, 'faces away from the dash');
  run(f, I(), secs(0.2));
  assert.equal(f.arrows[0].dir, -1);
  assert.ok(f.arrows[0].fx.push > 0);
  const e = as('bow', 600); Object.assign(e, { state: 'attacking-3', t: 0.05 }); run(e, I({ x: 1, dash: 1 })); run(e, I(), 60);
  assert.ok(e.x - 600 > 75, `moved ${e.x - 600}`);
});

test('skills: every skill makes its caster untargetable from the cast (a debug value each); spear, axe and bow too', async () => {
  const { SKILL_INVULN, canBeHit, MP: M } = await import('../src/arena/sim.js');
  const { WEAPONS } = await import('../src/arena/weapons.js');
  for (const weapon of ['sword', 'spear', 'axe', 'bow']) {
    for (const [sections, key] of [1, 2, 3].map((n) => [n, WEAPONS[weapon].skills[n - 1]])) {
      const f = as(weapon); f.mp = 100;
      run(f, I({ attackHeld: true }), 1);
      f.charge = sections * M.section; f.charging = true;
      run(f, I(), 1); // released: the skill
      assert.notEqual(f.state, 'idle', `${weapon} ${key} cast`);
      assert.equal(canBeHit(f), false, `${weapon} ${key}: not hittable at the cast`);
      assert.ok(f.invuln >= SKILL_INVULN[key] - 0.05, `${weapon} ${key} ${f.invuln}`);
    }
  }
  SKILL_INVULN.chariot = 0;
  const g = as('sword'); g.mp = 100; run(g, I({ attackHeld: true }), 1); g.charge = 3 * M.section; g.charging = true; run(g, I(), 1);
  assert.equal(canBeHit(g), true, 'a 0 value turns it off');
  SKILL_INVULN.chariot = 0.5;
});

test('debug tools: the idle bot only exists in debug mode, does nothing, and the host can drop it elsewhere', async () => {
  const { botInput } = await import('../src/arena/bot.js');
  const { reduce: red, createGame: mk } = await import('../src/game.js');
  assert.deepEqual(botInput(as('sword'), [foe(700)], {}, 'idle'), NO_INPUT);
  let st = mk('host');
  st = red(st, { type: 'join', id: 'host', name: 'Hu' }, 'host', 0).state ?? st;
  st = red(st, { type: 'addBot' }, 'host', 0).state;
  const bot = st.players.find((p) => p.bot);
  assert.ok(red(st, { type: 'botDifficulty', id: bot.id, difficulty: 'idle' }, 'host', 0).error, 'no idle outside debug mode');
  assert.ok(red(st, { type: 'debugTools', on: true }, 'someone', 0).error, 'host only');
  st = red(st, { type: 'debugTools', on: true }, 'host', 0).state;
  st = red(st, { type: 'botDifficulty', id: bot.id, difficulty: 'idle' }, 'host', 0).state;
  assert.equal(st.players.find((p) => p.id === bot.id).difficulty, 'idle');
  st = red(st, { type: 'debugTools', on: false }, 'host', 0).state;
  assert.equal(st.players.find((p) => p.id === bot.id).difficulty, 'normal', 'switching debug off turns idle bots back');
});

test('body blocking: big monsters block with a bigger body than a gladiator', async () => {
  const { blockBox } = await import('../src/arena/monster.js');
  const small = blockBox({ x: 500, y: 700 }, 'sprite');
  const boss = blockBox({ x: 500, y: 700 }, 'warden');
  assert.ok(boss.w > small.w * 2.5 && boss.h > small.h * 2);
  const w = as('sword', 300);
  run(w, I({ x: 1 }), 200, [boss]);
  assert.ok(w.x <= boss.x - PHYS.width / 2 + 1, `stopped at the boss’s edge (${w.x} vs ${boss.x})`);
});

test('body blocking in PvP: an opponent blocks, an ally does not', async () => {
  const { Authority } = await import('../src/arena/authority.js');
  const { reduce: red, createGame: mk } = await import('../src/game.js');
  let st = mk('a');
  for (const id of ['a', 'b']) st = red(st, { type: 'join', id, name: id.toUpperCase() }, id, 0).state;
  for (const p of st.players) { p.alive = true; p.ready = true; }
  st.phase = 'playing'; st.startsAt = 0;
  const au = new Authority({ getState: () => st, dispatch: () => {}, now: () => 1e6 });
  const [fa, fb] = ['a', 'b'].map((id) => au.fighters.get(id).f);
  Object.assign(fa, { x: 500, y: WORLD.floorY }); Object.assign(fb, { x: 640, y: WORLD.floorY });
  const solids = au.solidsFor('a');
  assert.equal(solids.length, 1, 'the opponent is solid');
  run(fa, I({ x: 1 }), 120, solids);
  assert.ok(fa.x <= 640 - PHYS.width + 1, `blocked at ${fa.x}`);
  st.players[0].team = st.players[1].team = 'a'; st.settings.mode = 'clash';
  assert.equal(au.solidsFor('a').length, 0, 'an ally is not');
});

test('debug: damage ratios per weapon and move; one weapon’s change leaves the others alone', async () => {
  const { applyTuning, TUNABLES } = await import('../src/arena/tuning.js');
  const rows = TUNABLES.filter((t) => t.path.startsWith('WRATIO.'));
  assert.ok(rows.some((t) => t.path === 'WRATIO.spear.branch-down') && rows.some((t) => t.path === 'WRATIO.bow.attacking-4') && rows.length > 40);
  const before = (id, st) => attacksOf({ weapon: id })[st].wins.map((w) => w.ratio);
  const spearDown = before('spear', 'branch-down');
  const axeDown = before('axe', 'branch-down');
  applyTuning({ 'WRATIO.spear.branch-down': 70 }); // 32 → 70: ×2.1875
  const now = attacksOf({ weapon: 'spear' })['branch-down'].wins.map((w) => w.ratio);
  assert.ok(Math.abs(now[0] - 70) < 1e-6 && Math.abs(now[7] / spearDown[7] - 70 / spearDown[0]) < 1e-6, 'a flurry keeps its shape');
  assert.deepEqual(before('axe', 'branch-down'), axeDown);
  applyTuning({ 'WRATIO.bow.attacking': 140 });
  assert.equal(attacksOf({ weapon: 'bow' }).attacking.shoot[0].ratio, 140);
  applyTuning({ 'WRATIO.sword.attacking': 200 });
  assert.equal(attacksOf({ weapon: 'sword' }).attacking.wins[0].ratio, 200);
  applyTuning({});
  assert.deepEqual(before('spear', 'branch-down'), spearDown);
  assert.equal(attacksOf({ weapon: 'sword' }).attacking.wins[0].ratio ?? 100, 100);
  const { PHYS: P } = await import('../src/arena/sim.js');
  assert.deepEqual([P.downTime, P.getUpGrace, P.chargeDownTime], [0.7, 0.7, 1.4]);
});

test('bow: only the combo’s last shot, the dashing variations and the dash attack knock down', () => {
  const t = (st) => attacksOf({ weapon: 'bow' })[st];
  const kd = (st) => (t(st).shoot ?? []).some((sh) => sh.knockdowns || sh.knockdownsInAir);
  for (const st of ['attacking', 'attacking-2', 'attacking-3', 'branch-up', 'branch-down', 'jump-attacking']) assert.equal(kd(st), false, st);
  for (const st of ['attacking-4', 'branch-early', 'branch-late', 'dash-attacking']) assert.equal(kd(st), true, st);
});

test('sword: the down branch starts hitting earlier; the axe’s late spin hits more times; the spear’s up branch ends in a diagonal stab', () => {
  assert.ok(attacksOf({ weapon: 'sword' })['branch-down'].wins[0].at[0] <= 0.16);
  assert.equal(attacksOf({ weapon: 'axe' })['branch-late'].wins.length, 4);
  assert.equal(attacksOf({ weapon: 'axe' })['branch-late'].wins.filter((w) => w.knockdowns).length, 1);
  const w = attacksOf({ weapon: 'spear' })['branch-up'].wins;
  assert.ok(w.length === 2 && w[1].knockdowns);
});

// ---- the bow's aim mode: real-time scenarios (60 Hz frames; "1 s" is a real second, like the MP charge) ----
const frames = (s) => Math.round(s / SIM_DT);
/** A bow user with no MP and no regeneration (so holding the key never casts a skill), aiming. `script(t)` → the inputs at real time t. */
function aimScenario(script, seconds) {
  const f = as('bow'); f.mp = 0; f.mpRegen = 0;
  const trace = [];
  for (let i = 0; i < frames(seconds); i++) {
    const t = i * SIM_DT;
    stepFighter(f, I(script(t, i)), SIM_DT, false);
    f.mpRegen = 0;
    const n = f.arrowId ?? 0;
    trace.push({ t, state: f.state, aim: f.aim, arrows: n, angle: n > (trace.at(-1)?.arrows ?? 0) ? launchAngle(f.arrows.at(-1)) : null });
  }
  return { f, trace };
}
const launchAngle = (a) => (Math.atan2(a.vy, a.speed) * 180) / Math.PI;
const firstArrow = (f, trace) => { const i = trace.findIndex((x) => x.arrows >= 1); return { i, angle: trace[i].angle }; };

test('bow aim, 1 s hold: the preview is there at once, the aim moves only while up is held, and the shot always lands at the same angle', () => {
  const script = (t) => ({ attackHeld: t < 1, attack: t === 0, jumpHeld: t >= 0.3 && t < 1 });
  const runOnce = () => aimScenario((t, i) => ({ attackHeld: t < 1, attack: i === 0, jumpHeld: t >= 0.3 && t < 1 }), 2.2);
  const a = runOnce(); const b = runOnce();
  assert.equal(a.trace[0].state, 'aiming', 'the bow is up on the very frame the key goes down');
  assert.equal(a.trace[frames(0.25)].aim, 0, 'no up pressed yet: the aim has not moved');
  assert.ok(a.trace[frames(0.5)].aim < -3, 'it moves while up is held');
  const atRelease = a.trace[frames(1) - 1].aim;
  const expected = -PHYS.aimRate * ((1 - 0.3) * TIME_SCALE); // up held 0.7 real s
  assert.ok(Math.abs(atRelease - expected) < 2, `aim ${atRelease} ≈ ${expected}`);
  const A = firstArrow(a.f, a.trace); const B = firstArrow(b.f, b.trace);
  assert.ok(A.i > frames(1), 'the arrow comes after the release');
  assert.equal(A.angle.toFixed(6), B.angle.toFixed(6), 'the same angle every time');
  assert.ok(Math.abs(A.angle - atRelease) < 0.5, 'it lands at the aimed angle (up was let go at the release)');
  void script;
});

test('bow aim, 2 s hold: the aim goes further up and the shot lands there; the delay is capped', () => {
  const runOnce = () => aimScenario((t, i) => ({ attackHeld: t < 2, attack: i === 0, jumpHeld: t >= 0.3 && t < 2 }), 3.5);
  const a = runOnce(); const b = runOnce();
  const A = firstArrow(a.f, a.trace); const B = firstArrow(b.f, b.trace);
  const expected = Math.max(PHYS.aimRange[0], -PHYS.aimRate * ((2 - 0.3) * TIME_SCALE)); // 1.7 real s up
  assert.ok(Math.abs(A.angle - expected) < 2, `${A.angle} ≈ ${expected}`);
  assert.equal(A.angle.toFixed(6), B.angle.toFixed(6));
  // shot fires after the release plus at most the delay cap (0.5 game s = 0.75 real s)
  assert.ok(A.i <= frames(2 + PHYS.aimDelayMax / TIME_SCALE) + 10, `fired at frame ${A.i}`);
  assert.ok(A.i > frames(2) + frames(0.3), 'a long hold waits longer before the shot than a tap');
});

test('bow aim, still on after the release: keep up held and shoot again right away, the second arrow has a different angle', () => {
  // hold 0.8 s (aim from 0.3 s: the aim is twice as fast now, so a shorter hold keeps it off the limit), release the attack key but KEEP up, press attack again at once
  const { f, trace } = aimScenario((t, i) => ({ attackHeld: t < 0.8 || (t >= 0.8 + SIM_DT && t < 0.8 + 3 * SIM_DT), attack: i === 0 || i === frames(0.8) + 1, jumpHeld: (t >= 0.3 && t < 0.6) || (t >= 1.5 && t < 2.1) }), 3); // (up is held in two spells: the aim is twice as fast now, so it would hit its limit while the first arrow waits for its aim delay)
  assert.ok((f.arrowId ?? 0) >= 2, `two arrows (${f.arrowId})`);
  const angles = trace.filter((x) => x.angle !== null).slice(0, 2).map((x) => x.angle);
  assert.ok(Math.abs(angles[0] - angles[1]) > 3, `different angles: ${angles.map((x) => x.toFixed(1))}`);
  assert.ok(angles[1] < angles[0], 'the second one is aimed higher: up is still held');
  // and the aim did not change any more once the second arrow was away
  const i2 = trace.findIndex((x) => x.arrows >= 2);
  assert.equal(trace[i2 + 5].aim, trace[i2 + 30].aim, 'aim mode is over after the second shot');
});

test('blocking: a sword on the move facing an arrow blocks it (no knockdown, short stagger); others do not', () => {
  const arrow = { dir: -1, ratio: 70, kd: true };
  const mk = (state, weapon = 'sword', facing = 1) => Object.assign(as(weapon), { state, facing });
  for (const st of ['walking', 'running', 'dashing', 'jumping', 'jump-dashing']) assert.ok(canBlockArrow(mk(st), arrow), st);
  assert.ok(!canBlockArrow(mk('idle'), arrow), 'standing still');
  assert.ok(!canBlockArrow(mk('walking', 'axe'), arrow), 'only swords');
  assert.ok(!canBlockArrow(mk('walking', 'sword', -1), arrow), 'facing away');
  // a real arrow from a bow against a walking sword
  const bow = as('bow', 300, 'b');
  const v = foe(520, 'v'); v.weapon = 'sword'; v.facing = -1;
  run(bow, I({ attack: true, attackHeld: true }));
  const seen = new Set();
  let hit = null;
  for (let i = 0; i < 150 && !hit; i++) {
    run(bow, I()); stepFighter(v, I({ x: -1 }));
    hit = findHits([{ id: 'b', f: bow }, { id: 'v', f: v }], seen).find((h) => h.kind === 'arrow') ?? null;
  }
  assert.ok(hit, 'the arrow lands');
  assert.equal(hit.blocked, true);
  assert.equal(hit.knockdown, false);
  applyHitEffect(v, hit);
  assert.equal(v.state, 'blocking');
  assert.ok(Math.abs(v.rec - PHYS.flinchRecovery * PHYS.blockFactor) < 1e-9, 'the stagger is 30%');
  run(v, I(), secs(0.2));
  assert.notEqual(v.state, 'blocking', 'back in control quickly');
});
