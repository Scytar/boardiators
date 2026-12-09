import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fpsLevel, createFpsMeter } from '../src/fpsmeter.js';
test('fps levels and the counter', () => {
  assert.deepEqual([60, 45, 30, 10].map(fpsLevel), ['good', 'ok', 'fair', 'bad']);
  const el = { hidden: true, dataset: {} };
  const text = { textContent: '' };
  let cb;
  const m = createFpsMeter({ el, text, raf: (f) => (cb = f, 1), caf: () => { cb = null; }, now: () => 0 });
  m.set(true);
  assert.equal(el.hidden, false);
  for (let t = 16; t <= 520; t += 16.67) cb(t); // 60 fps for half a second
  assert.match(text.textContent, /^(5\d|6\d) FPS$/);
  assert.equal(el.dataset.level, 'good');
  m.set(false);
  assert.equal(el.hidden, true);
});
