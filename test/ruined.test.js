// Ruined Colosseum: the wide map's physics, and the follow camera.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setMap, spawnFighter, stepFighter, groundAt, safeSpots, NO_INPUT, PHYS, CAMERA, SIM_DT, TIME_SCALE } from '../src/arena/sim.js';
import { MAPS, MAP_IDS, lineY } from '../src/arena/maps.js';
import { Camera } from '../src/arena/render.js';

const M = setMap('ruined-colosseum');

test('the map is twice the Colosseum wide and as tall, and uses the follow camera', () => {
  assert.ok(MAP_IDS.includes('ruined-colosseum'));
  assert.equal(M.width, MAPS.colosseum.width * 2);
  assert.equal(M.height, MAPS.colosseum.height);
  assert.equal(M.camera, 'follow');
  assert.equal(MAPS.colosseum.camera, 'fit');
  assert.equal(M.ground[0][0][1], MAPS.colosseum.ground[0][0][1], 'same floor');
});

test('spawns are on flat ground and the mounds can be walked over', () => {
  for (let seat = 0; seat < 4; seat++) {
    const f = spawnFighter('a', seat);
    for (let i = 0; i < 5; i++) stepFighter(f, NO_INPUT);
    assert.equal(f.grounded, true, `seat ${seat}`);
  }
  assert.ok(safeSpots().length > 200);
  // walk right across the whole floor: the mounds don't stop you
  const f = spawnFighter('a', 0);
  for (let i = 0; i < Math.round(30 / (SIM_DT * TIME_SCALE)) && f.x < 2400; i++) stepFighter(f, { ...NO_INPUT, x: 1 });
  assert.ok(f.x > 2300, `walked to ${Math.round(f.x)}`);
});

test('every ledge can be reached by jumping from the floor or another ledge', () => {
  const reach = PHYS.jumpSpeed ** 2 / (2 * PHYS.gravity);
  const floor = M.ground[0][0][1];
  const tops = M.platforms.map((l) => Math.min(l[0][1], l[l.length - 1][1]));
  M.platforms.forEach((line, i) => {
    const [xa, ya] = line[0];
    const [xb, yb] = line[line.length - 1];
    const y = Math.max(ya, yb); // its lower end
    const fromFloor = floor - y <= reach;
    const fromLedge = M.platforms.some((o, j) => j !== i && tops[j] > Math.min(ya, yb) && tops[j] - Math.min(ya, yb) <= reach && Math.max(o[0][0], xa) - Math.min(o[o.length - 1][0], xb) < 260);
    assert.ok(fromFloor || fromLedge, `ledge ${i} unreachable (jump ${Math.round(reach)} px)`);
  });
});

test('follow camera: snaps on the first frame, then glides and stays inside the world', () => {
  const cam = new Camera();
  const v = [1280, 720];
  cam.update(...v, { x: 1280, y: 600, vx: 0 }, 0);
  assert.equal(Math.round(cam.cx), 1280);
  cam.update(...v, { x: 1500, y: 600, vx: 0 }, 16);
  assert.ok(cam.cx > 1280 && cam.cx < 1500, 'moves part of the way');
  for (let t = 32; t < 4000; t += 16) cam.update(...v, { x: 1500, y: 600, vx: 0 }, t);
  assert.ok(Math.abs(cam.cx - 1500) < 1, 'arrives');
  for (let t = 4000; t < 9000; t += 16) cam.update(...v, { x: 2540, y: 600, vx: 0 }, t);
  const half = v[0] / cam.zoom / 2;
  assert.ok(Math.abs(cam.cx - (M.width - half)) < 1, 'clamped at the right edge');
  assert.ok(cam.cy - v[1] / cam.zoom / 2 >= -1e-6 && cam.cy + v[1] / cam.zoom / 2 <= M.height + 1e-6);
});

test('follow camera: zoom and look-ahead come from CAMERA; a smaller zoom shows more', () => {
  const run = (zoom, vx) => {
    Object.assign(CAMERA, { zoom, smoothing: 30 });
    const cam = new Camera();
    for (let t = 0; t < 3000; t += 16) cam.update(1280, 720, { x: 1280, y: 600, vx }, t);
    return cam;
  };
  const a = run(1, 0);
  const b = run(2, 0);
  assert.ok(Math.abs(a.zoom - 1) < 1e-3 && Math.abs(b.zoom - 2) < 1e-3);
  const ahead = run(1, 400);
  assert.ok(ahead.cx > 1280 + 50, 'looks ahead of a running fighter');
  Object.assign(CAMERA, { zoom: 1.15, smoothing: 5, lookAhead: 0.25 });
});

test('a fit map frames the whole world', () => {
  setMap('colosseum');
  const cam = new Camera();
  cam.update(1280, 720, { x: 100, y: 100, vx: 0 }, 0);
  assert.equal(cam.cx, 640);
  assert.equal(cam.zoom, 1);
});
