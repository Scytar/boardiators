// The paper-doll fighter (FEATURE_PAPER_DOLL): every state poses, draws with finite coordinates,
// and the feature flag reads .env / the environment. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poseFor, drawPaperDoll, WEAPON_KINDS } from '../src/arena/paperdoll.js';
import { STATE_NAMES } from '../src/arena/sim.js';
import { features } from '../server/features.js';

const SAMPLES = [{ p: 0, clock: 0.3, vy: -200 }, { p: 0.5, clock: 1.7, vy: 0 }, { p: 1, clock: 2.4, vy: 300 }];

test('every state has a finite pose for every weapon, at every progress and phase', () => {
  for (const weapon of WEAPON_KINDS) {
    for (const state of STATE_NAMES) {
      for (const s of SAMPLES) {
        const pose = poseFor(state, { ...s, weapon });
        for (const [k, v] of Object.entries(pose)) assert.ok(Number.isFinite(v), `${weapon} ${state}.${k} = ${v}`);
      }
    }
  }
});

test('the sword swings: the blade moves between the wind-up and the strike', () => {
  const back = poseFor('attacking', { p: 0.35 }).wpn; // the end of the wind-up
  const front = poseFor('attacking', { p: 0.55 }).wpn;
  assert.ok(front - back > 1, 'the thrust sweeps the blade forward');
});

test('a falling jump and a rising one pose differently', () => {
  assert.notDeepEqual(poseFor('jumping', { vy: -1 }), poseFor('jumping', { vy: 1 }));
});

test('the bow draws its string when it is pulled, and not while idle', () => {
  assert.ok(poseFor('attacking', { p: 0.6, weapon: 'bow' }).draw > 0.5);
  assert.equal(poseFor('idle', { weapon: 'bow' }).draw, 0);
});

test('each weapon holds its own idle angle', () => {
  const idle = (weapon) => poseFor('idle', { weapon }).wpn;
  assert.notEqual(idle('spear'), idle('sword'));
  assert.equal(idle('bow'), 0, 'the bow stands upright');
});

test('drawing a pose for every state and weapon never passes a non-finite coordinate to the canvas', () => {
  const bad = [];
  const g = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : (...args) => {
      for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) bad.push(`${String(k)}(${args})`);
    }),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  for (const weapon of WEAPON_KINDS) for (const state of STATE_NAMES) for (const s of SAMPLES) drawPaperDoll(g, state, { ...s, color: '#f00', weapon });
  assert.deepEqual(bad, []);
});

test('the paperDoll flag is read from FEATURE_PAPER_DOLL: 1 or true turns it on, anything else off', () => {
  const had = process.env.FEATURE_PAPER_DOLL;
  try {
    process.env.FEATURE_PAPER_DOLL = '1';
    assert.equal(features().paperDoll, true);
    process.env.FEATURE_PAPER_DOLL = 'no';
    assert.equal(features().paperDoll, false);
    delete process.env.FEATURE_PAPER_DOLL;
    assert.equal(features().paperDoll, false);
  } finally {
    if (had === undefined) delete process.env.FEATURE_PAPER_DOLL;
    else process.env.FEATURE_PAPER_DOLL = had;
  }
});
