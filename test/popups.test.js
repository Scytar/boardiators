import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POPUP_ARC, throwPopup, popupAt } from '../src/arena/popup-arc.js';

test('damage popups fly the way the blow went, at a random speed under the cap', () => {
  for (const crit of [false, true]) {
    const cap = (crit ? POPUP_ARC.crit : POPUP_ARC.normal).maxVx;
    const speeds = new Set();
    for (let i = 0; i < 200; i++) {
      const right = throwPopup(1, crit);
      const left = throwPopup(-1, crit);
      assert.ok(right.vx > 0 && left.vx < 0, 'the sideways throw follows the direction from attacker to victim');
      assert.ok(Math.abs(right.vx) <= cap && Math.abs(left.vx) <= cap, 'never above the cap');
      assert.ok(Math.abs(right.vx) >= cap * POPUP_ARC.minVxShare - 1e-9, 'never below the floor');
      speeds.add(right.vx.toFixed(3));
    }
    assert.ok(speeds.size > 50, 'the speed is random');
  }
  assert.equal(throwPopup(0).vx > 0, true, 'no direction counts as right');
});

test('damage popups go up, peak, then come back down', () => {
  for (const crit of [false, true]) {
    const a = crit ? POPUP_ARC.crit : POPUP_ARC.normal;
    const t = throwPopup(1, crit, () => 0.5);
    const ys = [];
    for (let age = 0; age <= a.life; age += 0.01) ys.push(popupAt(t, age).dy);
    const top = Math.min(...ys); // up is negative
    const at = ys.indexOf(top);
    assert.ok(Math.abs(top + a.apex) < 0.5, `peaks ${a.apex}px above the start`);
    assert.ok(at > 5 && at < ys.length - 5, 'the peak is in the middle of the flight');
    assert.ok(ys.slice(0, at).every((y, i, r) => i === 0 || y <= r[i - 1]), 'rising until the peak');
    assert.ok(ys.slice(at).every((y, i, r) => i === 0 || y >= r[i - 1]), 'falling after it');
    assert.ok(ys.at(-1) > top, 'ends lower than the peak');
  }
});
