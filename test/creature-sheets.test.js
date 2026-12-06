import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { animFor, frameOf, SHEET_NAME } from '../src/arena/creature-sheets.js';
import { ENEMY_KINDS } from '../src/arena/campaign.js';

const man = (k) => JSON.parse(readFileSync(new URL(`../assets/sprites/creatures/${k}.json`, import.meta.url)));

test('every creature has a manifest with the rows the game needs', () => {
  for (const k of Object.keys(SHEET_NAME)) assert.ok(ENEMY_KINDS[k], k); // (the Timberlands creatures reuse the others' art)
  for (const name of Object.values(SHEET_NAME)) {
    const m = man(name);
    assert.equal(m.kind, name);
    assert.deepEqual(m.anchor, { x: m.frame.w / 2, y: m.frame.h - 1 });
    for (const r of ['idle', 'walk', 'attack', 'hurt', 'knocked_down', 'death']) {
      assert.ok(m.rows[r], `${name}.${r}`);
      assert.equal(m.rows[r].durs.length, m.rows[r].frames, `${name}.${r} durations`);
    }
  }
  assert.ok(man('moss_boar').rows.charge && man('grove_warden').rows.summon);
  assert.ok(readdirSync(new URL('../assets/sprites/creatures/', import.meta.url)).filter((f) => f.endsWith('.json')).length === 5);
});

test('states pick animations (with fallbacks) and frames follow the clock or the time in the state', () => {
  const boar = man('moss_boar');
  const f = (state, t = 0) => ({ state, t });
  assert.equal(animFor(boar, f('walking')), boar.rows.walk);
  assert.equal(animFor(boar, f('dash-attacking')), boar.rows.charge);
  assert.equal(animFor(boar, f('hit-recovery')), boar.rows.hurt);
  assert.equal(animFor(boar, f('knocked-down')), boar.rows.knocked_down);
  const sprite = man('forest_sprite');
  assert.equal(animFor(sprite, f('dash-attacking')), sprite.rows.attack, 'no charge row: it attacks');
  const warden = man('grove_warden');
  assert.equal(animFor(warden, f('summoning')), warden.rows.summon);
  const a = boar.rows.attack;
  assert.equal(frameOf(a, f('attacking', 0), 0), 0);
  assert.equal(frameOf(a, f('attacking', 99), 0), a.frames - 1, 'a one-shot holds its last frame');
  const w = boar.rows.walk;
  assert.equal(frameOf(w, f('walking'), 0), 0);
  assert.equal(frameOf(w, f('walking'), 90), 1);
});
