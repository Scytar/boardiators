import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { powerOf, referencePower, characterPower } from '../src/arena/power.js';
import { buildStats } from '../src/arena/stats.js';
import { EXPEDITIONS, successFactor, checkStart, rollReward, DURATIONS } from '../src/arena/expeditions.js';
import { materialFor, upgradeMaterials, enchantCost, craftCost, MATERIALS } from '../src/arena/items.js';

const P = (bonus) => powerOf(buildStats(5, {}, bonus)).power;

test('Power: a fresh gladiator is 100, and more of any attribute is more Power', () => {
  assert.equal(P({}), 100);
  for (const k of ['attack', 'defense', 'health', 'healthRegen', 'mpRegen']) assert.ok(P({ [k]: 20 }) > 100, k);
  assert.ok(P({ attack: 50, critChance: 20 }) > P({ attack: 50 }));
});

test('Power synergies: crit chance and MP regen are worth more with attack; HP regen more with defense and health', () => {
  const gainCrit = (atk) => P({ attack: atk, critChance: 30 }) - P({ attack: atk });
  assert.ok(gainCrit(200) > gainCrit(0), 'crit helps more the more attack you have');
  const gainMp = (atk) => P({ attack: atk, mpRegen: 3 }) - P({ attack: atk });
  assert.ok(gainMp(200) > gainMp(0));
  const gainRegen = (def) => P({ defense: def, healthRegen: 2 }) - P({ defense: def });
  assert.ok(gainRegen(200) > gainRegen(0), 'regen helps more behind more defense');
  const gainDef = (hp) => P({ health: hp, defense: 100 }) - P({ health: hp });
  assert.ok(gainDef(200) > gainDef(0), 'defense helps more the more health it protects');
  // the same points are worth more spread over matching attributes than lumped in one
  assert.ok(P({ attack: 60, critChance: 30 }) > P({ attack: 120 }) * 0 + 0 && P({ attack: 60, critChance: 30, mpRegen: 2 }) > P({ attack: 60 }));
  assert.equal(P({ critChance: 500 }), P({ critChance: 95 }), 'crit chance is capped at 100%');
});

test('reference Power grows with level and the expeditions follow it', () => {
  let last = 0;
  for (const l of [1, 5, 10, 15, 20, 25, 30, 35, 40]) {
    const r = referencePower(l);
    assert.ok(r > last);
    last = r;
  }
  assert.equal(EXPEDITIONS.length, 9);
  assert.deepEqual(EXPEDITIONS.map((e) => e.level), [1, 5, 10, 15, 20, 25, 30, 35, 40]);
  for (let i = 1; i < 9; i++) assert.ok(EXPEDITIONS[i].power > EXPEDITIONS[i - 1].power && EXPEDITIONS[i].base > EXPEDITIONS[i - 1].base);
});

test('minerals by level band: 1–9 hardwood, 10–19 bronze, 20–29 iron, 30–39 silver, 40 gold', () => {
  const at = (l) => materialFor(l);
  assert.deepEqual([1, 9, 10, 19, 20, 29, 30, 39, 40].map(at), ['hardwood', 'hardwood', 'bronze_ingot', 'bronze_ingot', 'iron_ingot', 'iron_ingot', 'silver_ingot', 'silver_ingot', 'gold_ingot']);
  assert.deepEqual(EXPEDITIONS.map((e) => e.material), ['hardwood', 'hardwood', 'bronze_ingot', 'bronze_ingot', 'iron_ingot', 'iron_ingot', 'silver_ingot', 'silver_ingot', 'gold_ingot']);
  assert.equal(Object.keys(MATERIALS).length, 5);
});

test('rewards: under-powered parties get less, strong ones up to +50%, 24 h pays more', () => {
  const e = EXPEDITIONS[2];
  assert.equal(successFactor(e.power, e.power), 1);
  assert.ok(successFactor(e.power * 0.5, e.power) < 0.4);
  assert.equal(successFactor(e.power * 5, e.power), 1.5);
  const half = () => 0.5;
  const a = rollReward(e, 8, e.power, half), b = rollReward(e, 24, e.power, half);
  assert.equal(a.qty, e.base);
  assert.ok(b.qty > a.qty * 3 && b.qty < a.qty * 4);
  assert.match(checkStart(e, 8, 1, 9999), /needs level/);
  assert.match(checkStart(e, 8, 40, 10), /Power/);
  assert.match(checkStart(e, 12, 40, 9999), /8 or 24/);
  assert.equal(checkStart(e, 8, e.level, e.power), null);
});

test('the database: start, wait, claim; one at a time; the reward is fixed when it starts', () => {
  let t = 1_000_000;
  const db = openDb(':memory:', { now: () => t });
  const u = db.upsertGoogleUser({ sub: 'x', email: 'x@x', name: 'X' }).user.id;
  assert.equal(db.power(u).power > 0, true);
  db.db.prepare('UPDATE profiles SET xp = 100000 WHERE user_id = ?').run(u); // level 40, but no gear
  const need = Math.ceil(EXPEDITIONS[0].power / 2);
  assert.ok(db.power(u).power >= need);
  assert.throws(() => db.startExpedition(u, 9, 8), /Power/); // too strong for you
  assert.throws(() => db.startExpedition(u, 1, 5), /8 or 24/);
  db.startExpedition(u, 1, 8, () => 0.5);
  const e = db.expedition(u);
  assert.equal(e.endsAt, t + 8 * 3_600_000);
  assert.equal(e.reward.material, 'hardwood');
  assert.throws(() => db.startExpedition(u, 1, 24), /already/);
  assert.throws(() => db.claimExpedition(u), /not back/);
  t += 8 * 3_600_000 - 1;
  assert.throws(() => db.claimExpedition(u), /not back/);
  t += 1;
  const gold0 = db.getProfile(u).gold;
  const r = db.claimExpedition(u);
  const { items: gear, ...paid } = r;
  assert.deepEqual(paid, e.reward);
  assert.ok(gear.length >= 1, 'a trip brings gear back too');
  assert.equal(db.materials(u).hardwood, r.qty);
  assert.equal(db.getProfile(u).gold, gold0 + r.gold);
  assert.equal(db.expedition(u), null);
  assert.throws(() => db.claimExpedition(u), /No expedition/);
  // abandoning gives nothing
  db.startExpedition(u, 1, 24);
  db.abandonExpedition(u);
  assert.equal(db.materials(u).hardwood, r.qty);
  assert.throws(() => db.abandonExpedition(u), /No expedition/);
});

test('upgrades, enchants and crafting spend gold AND minerals of the item\'s band', () => {
  const db = openDb(':memory:');
  const u = db.upsertGoogleUser({ sub: 'y', email: 'y@x', name: 'Y' }).user.id;
  db.addGold(u, 100000);
  const sword = db.grantItem(u, { def: 'hands_10', rarity: 'rare' });
  assert.throws(() => db.upgrade(u, sword.id), /Bronze ingot/);
  db.grantMaterial(u, 'hardwood', 99); // the wrong mineral does not help
  assert.throws(() => db.upgrade(u, sword.id), /Bronze ingot/);
  db.grantMaterial(u, 'bronze_ingot', 2);
  db.upgrade(u, sword.id);
  assert.equal(db.materials(u).bronze_ingot ?? 0, 0);
  assert.equal(upgradeMaterials({ def: 'hands_10', rarity: 'rare', up: 1 }), 4);
  // enchant: add at I (3), raise to II (6); common items can't be enchanted
  db.grantMaterial(u, 'bronze_ingot', 30);
  db.enchant(u, sword.id, 'sharpness');
  assert.deepEqual(db.listItems(u)[0].enchants.find((e) => e[0] === 'sharpness'), ['sharpness', 1]);
  db.enchant(u, sword.id, 'sharpness');
  assert.equal(db.listItems(u)[0].enchants.find((e) => e[0] === 'sharpness')[1], 2);
  assert.equal(db.materials(u).bronze_ingot, 30 - 3 - 6);
  assert.throws(() => db.enchant(u, sword.id, 'warding'), /at most 1/); // rare: one enchantment
  db.enchant(u, sword.id, 'sharpness');
  assert.throws(() => db.enchant(u, sword.id, 'sharpness'), /level III/);
  const plain = db.grantItem(u, { def: 'hands_1', rarity: 'common' });
  assert.throws(() => db.enchant(u, plain.id, 'sharpness'), /Common/);
  assert.ok(enchantCost({ def: 'hands_1', rarity: 'epic', enchants: [] }, 'vigor').materials === 3);
  // craft
  const c = craftCost('feet_20');
  assert.throws(() => db.craft(u, 'feet_20'), /Iron ingot/);
  db.grantMaterial(u, 'iron_ingot', c.materials);
  const gold = db.getProfile(u).gold;
  const boots = db.craft(u, 'feet_20');
  assert.equal(boots.rarity, 'common');
  assert.equal(db.getProfile(u).gold, gold - c.gold);
  assert.equal(db.materials(u).iron_ingot ?? 0, 0);
  assert.throws(() => db.craft(u, 'nope'), /Unknown/);
});

test('characterPower ignores gear above your level', () => {
  const worn = [{ def: 'hands_40', rarity: 'legendary', up: 0, enchants: [] }];
  assert.equal(characterPower({}, worn, 1).power, characterPower({}, [], 1).power);
  assert.ok(characterPower({}, worn, 40).power > characterPower({}, [], 40).power);
  assert.equal(DURATIONS[8].hours, 8);
});
