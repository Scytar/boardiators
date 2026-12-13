import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backdropName, matchAssets, bootAssets, preloadAll, mapOf } from '../src/preload.js';
import { MAPS, MAP_IDS } from '../src/arena/maps.js';

test('preload: every map resolves to a backdrop name', () => {
  assert.equal(backdropName('ruined-colosseum'), 'ruined-colosseum');
  assert.equal(backdropName('holy-mountains'), 'holy-mountains');
  for (const id of Object.keys(MAPS)) assert.match(backdropName(id), /^[a-z-]+$/, id);
  assert.equal(backdropName(Object.keys(MAPS).find((id) => MAPS[id].theme === 'timber')), 'timberlands');
});

test('preload: a match lists its map backdrop, the campaign adds the creature sheets', () => {
  const arena = matchAssets({ settings: { map: MAP_IDS[0] } });
  assert.equal(arena.length, 1);
  assert.match(arena[0], /assets\/backgrounds\/.+\.png\?v=/);
  const camp = matchAssets({ settings: {}, campaign: { map: 'grove_1' } });
  assert.ok(camp.length > 1 && camp.some((u) => u.includes('moss_boar')));
  assert.equal(mapOf({ campaign: { map: 'x' }, settings: { map: 'y' } }), 'x');
});

test('preload: boot list has the menu art; preloadAll resolves without a browser', async () => {
  assert.ok(bootAssets().includes('assets/backgrounds/menu.png'));
  const seen = [];
  await preloadAll(['a', 'b', 'a'], { onProgress: (n, t) => seen.push([n, t]) });
  assert.deepEqual(seen.at(-1), [2, 2]);
});
