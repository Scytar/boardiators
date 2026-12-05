import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { world, closeWorlds } from './net-helpers.js';
import { MAPS, MAP_IDS } from '../src/arena/maps.js';
import { MISSIONS, DIFFICULTIES, DIFFICULTY_IDS, ENEMY_KINDS, hpScale, enemyBonus, missionLocked, difficultyLocked, missionReward, lockedReason, GATHER_MS } from '../src/arena/campaign.js';
import { buildStats } from '../src/arena/stats.js';
import { createGame, reduce, minPlayersFor } from '../src/game.js';
import { Room } from '../src/room.js';

afterEach(closeWorlds);

test('missions: 3 or more stages that must be cleared in one go, plus an isolated boss stage; every map exists', () => {
  const m = MISSIONS.whispering_grove;
  assert.ok(m.stages.length >= 3);
  assert.ok(m.boss.waves[0].includes('warden'));
  const maps = [...m.stages.map((s) => s.map), m.boss.map];
  assert.equal(new Set(maps).size, maps.length, 'the boss has its own map, and so does every stage');
  for (const id of maps) {
    assert.ok(MAPS[id]?.campaign, id);
    assert.ok(!MAP_IDS.includes(id), 'campaign maps are not offered as PvP arenas');
    assert.equal(MAPS[id].spawns.length, 4);
    assert.ok(MAPS[id].enemySpawns.length >= 1);
  }
  for (const s of m.stages) assert.ok(MAPS[s.map].waypoint, 'every stage but the boss has a sign');
  assert.equal(MAPS[m.boss.map].waypoint, null);
  for (const st of [...m.stages, m.boss]) for (const w of st.waves) for (const k of w) assert.ok(ENEMY_KINDS[k], k);
  assert.equal(GATHER_MS, 3000);
});

test('difficulty: reaction time, stats and rewards as designed; party size scales enemy health', () => {
  assert.deepEqual(DIFFICULTY_IDS.map((d) => [DIFFICULTIES[d].react, DIFFICULTIES[d].stats, DIFFICULTIES[d].rewards]), [[2.5, 1, 0.5], [1, 1, 1], [0.5, 1.2, 1.2], [0.1, 1.6, 1.8]]);
  assert.deepEqual([1, 2, 3, 4].map(hpScale), [1, 1.2, 1.6, 2]);
  const hp = (kind, d, n) => enemyBonus(kind, d, n).health;
  assert.equal(hp('boar', 'normal', 1), 70);
  assert.equal(hp('boar', 'normal', 4), 140);
  assert.equal(hp('boar', 'hard', 1), 84); // ×1.2
  assert.equal(hp('boar', 'gladiator', 2), Math.round(70 * 1.6 * 1.2));
  assert.equal(buildStats(0, {}, enemyBonus('boar', 'gladiator', 1)).attack, Math.round(90 * 1.6));
  assert.equal(buildStats(0, {}, enemyBonus('sprite', 'easy', 1)).attack, 60);
  // rewards: Easy halves everything (and the item drop chance), Hard ×1.2, Gladiator ×1.8
  const m = MISSIONS.whispering_grove;
  const r = (d) => missionReward(m, d, () => 0.5);
  assert.equal(r('easy').xp, 75);
  assert.equal(r('easy').gold, 60);
  assert.equal(r('easy').qty, 3);
  assert.deepEqual([r('easy').drops, r('easy').dropChance], [0, 0.5]);
  assert.deepEqual([r('normal').drops, r('normal').dropChance], [1, 0]);
  assert.equal(r('hard').xp, 180);
  assert.deepEqual([r('hard').drops, r('hard').dropChance], [1, 0.2]);
  assert.equal(r('gladiator').xp, 270);
});

test('unlocks: Easy and Normal open with the mission; Hard needs Normal; Gladiator needs Hard; the next mission needs the previous one and the level', () => {
  const none = {};
  assert.equal(difficultyLocked('whispering_grove', 'easy', none), null);
  assert.equal(difficultyLocked('whispering_grove', 'normal', none), null);
  assert.match(difficultyLocked('whispering_grove', 'hard', none), /Normal first/);
  assert.match(difficultyLocked('whispering_grove', 'hard', { whispering_grove: { easy: true } }), /Normal first/, 'Easy does not count');
  const normal = { whispering_grove: { normal: true } };
  assert.equal(difficultyLocked('whispering_grove', 'hard', normal), null);
  assert.match(difficultyLocked('whispering_grove', 'gladiator', normal), /Hard first/);
  assert.equal(difficultyLocked('whispering_grove', 'gladiator', { whispering_grove: { hard: true } }), null);
  assert.equal(missionLocked(MISSIONS.whispering_grove, 1, none), null);
  // Hollow Timberlands: not ready yet, but its rule is in place (previous mission cleared, enough level)
  const hollow = { ...MISSIONS.hollow_timberlands, available: true };
  assert.match(missionLocked(hollow, 10, none), /Clear Whispering Grove first/);
  assert.match(missionLocked(hollow, 1, { whispering_grove: { easy: true } }), /needs level 3/);
  assert.equal(missionLocked(hollow, 3, { whispering_grove: { easy: true } }), null, 'Easy is enough to open the next mission');
  assert.match(lockedReason('hollow_timberlands', 'normal', 99, normal), /not ready/);
});

test('rules: a campaign can start with one player; enemies are not players; no friendly fire; the party wipes out = defeat', () => {
  let s = createGame('p1');
  const r = (a, who = 'p1') => { const x = reduce(s, a, who, 1000); assert.ok(!x.error, x.error); s = x.state; };
  r({ type: 'join', name: 'Ana' }, 'p1');
  r({ type: 'settings', patch: { mode: 'campaign', difficulty: 'hard' } });
  assert.equal(minPlayersFor(s), 1);
  assert.match(reduce(s, { type: 'settings', patch: { mission: 'hollow_timberlands' } }, 'p1').error, /not ready/);
  r({ type: 'start' });
  const c = s.campaign;
  assert.equal(c.stage, 0);
  assert.equal(c.enemies.length, 3);
  assert.equal(s.players.length, 1);
  assert.equal(c.enemies[0].maxHp, Math.round(25 * 1.2), 'hard: ×1.2, a party of one: ×1');
  assert.match(reduce(s, { type: 'hit', by: 'p1', victim: 'p1', dir: 1 }, 'p1', 5000).error, /host|Invalid/);
  s.hostId = 'p1';
  assert.match(reduce(s, { type: 'hit', by: 'e1', victim: 'e2', dir: 1, dmg: 5 }, 'p1', 5000).error, /friendly/);
  let x = reduce(s, { type: 'hit', by: 'p1', victim: 'e1', dir: 1, dmg: 999 }, 'p1', 5000);
  assert.equal(x.state.campaign.enemies[0].alive, false);
  assert.equal(x.state.phase, 'playing', 'an enemy dying does not end the match');
  x = reduce(s, { type: 'hit', by: 'e1', victim: 'p1', dir: 1, dmg: 999 }, 'p1', 5000);
  assert.equal(x.state.phase, 'over');
  assert.equal(x.state.campaign.phase, 'defeat');
});

test('a campaign needs three players to scale enemies ×1.6: health follows the party size when the mission starts', () => {
  for (const [n, k] of [[1, 1], [2, 1.2], [3, 1.6], [4, 2]]) {
    let s = createGame('p1');
    for (let i = 1; i <= n; i++) s = reduce(s, { type: 'join', name: `P${i}` }, `p${i}`, 0).state;
    s = reduce(s, { type: 'settings', patch: { mode: 'campaign' } }, 'p1', 0).state;
    for (const p of s.players) p.ready = true;
    s = reduce(s, { type: 'start' }, 'p1', 0).state;
    assert.equal(s.campaign.enemies[0].maxHp, Math.round(25 * k), `${n} players`);
  }
});

/** Runs the world in 50 ms steps until `done()` (or `limit` ms). */
async function runUntil(w, done, limit) {
  for (let t = 0; t < limit && !done(); t += 50) await w.run(50);
  return done();
}

test('a full mission with allies: waves, the sign lights up, 3 seconds together, next stage, the boss, victory', async () => {
  const w = world({ seed: 7 });
  const a = await w.client('Ana');
  const room = () => w.room();
  a.session.dispatch({ type: 'settings', patch: { mode: 'campaign', difficulty: 'easy' } });
  for (let i = 0; i < 3; i++) a.session.dispatch({ type: 'addBot' });
  await w.run(50);
  for (const p of room().state.players.filter((p) => p.bot)) a.session.dispatch({ type: 'botStats', id: p.id, values: { attack: 400, defense: 300, health: 600, healthRegen: 20, mpRegen: 10 } });
  await w.run(50);
  a.session.dispatch({ type: 'start' });
  await w.run(100);
  assert.equal(room().state.phase, 'playing');
  const c = () => room().state.campaign;
  assert.equal(c().stage, 0);
  assert.equal(c().size, 4);
  assert.equal(c().enemies[0].maxHp, 50, 'a sprite: 25 HP ×2 for a party of four');
  const auth = () => room().authority;
  const seenStages = new Set([0]);
  const seenPhases = new Set();
  const human = () => auth().fighters.get(a.session.myId).f;
  let gatherStartedAt = 0;
  let advancedAfter = 0;
  const ok = await runUntil(w, () => {
    seenStages.add(c().stage);
    seenPhases.add(c().phase);
    if (c().phase === 'clear') {
      // the human walks to the sign (the bots go there on their own); until everybody is there the countdown does not start
      if (!c().gatherAt && Math.abs(human().x - c().waypoint.x) > c().waypoint.w / 2) {
        const bots = room().state.players.filter((p) => p.bot).map((p) => auth().fighters.get(p.id).f);
        if (bots.every((f) => Math.abs(f.x - c().waypoint.x) <= c().waypoint.w / 2)) {
          assert.equal(c().gatherAt, 0, 'the human is not at the sign yet: no countdown');
          human().x = c().waypoint.x;
        }
      }
      if (c().gatherAt && !gatherStartedAt) gatherStartedAt = w.now;
    }
    if (c().phase === 'fight' && gatherStartedAt && !advancedAfter) advancedAfter = w.now - gatherStartedAt;
    return room().state.phase === 'over';
  }, 900_000);
  assert.ok(ok, `the mission ends (stage ${c().stage}, ${c().phase})`);
  assert.equal(c().phase, 'victory');
  assert.deepEqual([...seenStages].sort(), [0, 1, 2, 3]);
  assert.ok(seenPhases.has('clear'));
  assert.ok(advancedAfter >= GATHER_MS - 100 && advancedAfter <= GATHER_MS + 400, `moved on ${advancedAfter} ms after everybody gathered`);
  assert.equal(c().map, 'grove_boss');
  assert.equal(c().summons, 2, 'the Warden called for help at 66% and 33%');
});

test('rewards and the unlock gate on the server: Easy pays half and records the clear; Hard is refused until Normal is cleared', () => {
  let t = 1_000_000;
  const given = { xp: 0, gold: 0, mats: {}, items: 0 };
  const progress = {};
  const accounts = {
    profile: () => ({ xp: 0, gold: 0, points: {}, equipment: {} }),
    campaign: () => progress,
    award: (id, xp, gold) => { given.xp += xp; given.gold += gold; return { xp: given.xp, gold: given.gold, points: {}, equipment: {} }; },
    material: (id, m, n) => { given.mats[m] = (given.mats[m] ?? 0) + n; },
    clear: (id, mission, d) => { (progress[mission] ??= {})[d] = true; return progress; },
    drop: () => { given.items++; return { id: given.items, def: 'hands_1', rarity: 'common', enchants: [], slot: null, up: 0 }; },
    gear: () => ({}),
  };
  const msgs = [];
  const room = new Room({ code: 'T', now: () => t, rand: () => 0.4, accounts });
  const { id } = room.join({ send: (m) => msgs.push(m) }, 'Ana', { id: 7, name: 'Ana' });
  const act = (action) => room.message(id, { t: 'action', action });
  act({ type: 'settings', patch: { mode: 'campaign', difficulty: 'hard' } });
  act({ type: 'start' });
  assert.equal(room.state.phase, 'lobby');
  assert.match(msgs.at(-1).message, /Clear Whispering Grove on Normal first/);
  act({ type: 'settings', patch: { difficulty: 'easy' } });
  act({ type: 'start' });
  assert.equal(room.state.phase, 'playing');
  // the boss falls: victory
  const c = room.state.campaign;
  Object.assign(c, { stage: 3, wave: 0, waves: 1, enemies: [], phase: 'fight' });
  room.dispatch({ type: 'pveClear' }, room.state.hostId);
  assert.equal(room.state.phase, 'over');
  assert.equal(given.xp, 75);
  assert.equal(given.gold, 60);
  assert.deepEqual(given.mats, { hardwood: 3 });
  assert.equal(given.items, 1, 'rand() = 0.4 < the 50% chance of an item on Easy');
  assert.deepEqual(progress, { whispering_grove: { easy: true } });
  const msg = msgs.findLast((m) => m.t === 'xp');
  assert.equal(msg.gained, 75);
  assert.deepEqual(msg.materials, { hardwood: 3 });
  assert.equal(msg.campaign.difficulty, 'easy');
  // clients cannot issue the referee's campaign actions
  for (const type of ['pveClear', 'pveAdvance', 'pveGather', 'pveRevive', 'pveSummon', 'pveNextWave']) {
    const before = room.state.version;
    act({ type });
    assert.equal(room.state.version, before, type);
  }
});

test('enemies react at the difficulty\'s speed (Easy waits 2.5 s, Gladiator 0.1 s) and use the combat sim', async () => {
  const reactOf = async (difficulty) => {
    const w = world({ seed: 3 });
    const a = await w.client('Ana');
    a.session.dispatch({ type: 'settings', patch: { mode: 'campaign', difficulty } });
    await w.run(50);
    a.session.dispatch({ type: 'start' });
    await w.run(200);
    const F = [...w.room().authority.fighters].find(([id]) => id[0] === 'e')[1];
    assert.equal(typeof F.difficulty, 'number');
    return F.difficulty;
  };
  assert.deepEqual([await reactOf('easy'), await reactOf('normal'), await reactOf('hard'), await reactOf('gladiator')], [2.5, 1, 0.5, 0.1]);
});
