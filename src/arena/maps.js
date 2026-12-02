// The arenas. Pure data, shared by the physics (sim.js), the bots, the art and
// the room rules (game.js validates the host's choice against MAP_IDS).
//
// Every map is 1280x720 world px. Terrain is made of polylines, each a list of
// [x, y] points with x increasing (y grows DOWN):
//
//   ground     solid rock: the top surface of a column that goes all the way
//              down. You can't pass through it. Where its slope is steeper than
//              45° you can't stand: you slip down (and walls block you).
//   platforms  one-way ledges: jump up through them, land on top, press down
//              to drop. They can slope too.
//   pitY       falling below this y means you fell into a pit (null: no pits).
//   left/right side walls (inner faces).
//   spawns     start x for seats 0–3 (y is found on the ground below).
//   camera     'fit' (default: the whole map on screen) or 'follow' (a big map:
//              the camera tracks your fighter, see Camera in render.js).
//
// Scenery that doesn't touch the players (the "blue" rocks of Holy Mountains)
// lives with the art, in mountains.js.

export const MAPS = Object.freeze({
  colosseum: {
    id: 'colosseum',
    name: 'Colosseum',
    width: 1280,
    height: 720,
    camera: 'fit',
    left: 76,
    right: 1204,
    ground: [[[0, 675], [1280, 675]]],
    platforms: [
      [[185, 495], [534, 495]], // low left
      [[746, 495], [1115, 495]], // low right
      [[424, 308], [862, 308]], // high middle
    ],
    pitY: null,
    spawns: [154, 1126, 448, 832],
  },
  // The Colosseum, twice as wide and in ruins: the camera follows you here.
  // Same height and floor as the Colosseum; two rubble mounds you can walk over
  // (gentle slopes), a fallen slab leaning on each side, and the broken ledges.
  'ruined-colosseum': {
    id: 'ruined-colosseum',
    name: 'Ruined Colosseum',
    width: 2560,
    height: 720,
    camera: 'follow',
    left: 76,
    right: 2484,
    ground: [
      [[0, 675], [880, 675], [950, 645], [1030, 638], [1105, 675], [1455, 675], [1530, 646], [1610, 640], [1685, 675], [2560, 675]],
    ],
    platforms: [
      [[170, 500], [470, 500]], // low left ledge
      [[600, 400], [880, 400]], // broken balcony (left)
      [[930, 520], [1160, 468]], // a fallen slab, leaning
      [[1060, 300], [1500, 300]], // the high middle
      [[1400, 468], [1630, 520]], // a fallen slab, leaning
      [[1680, 400], [1960, 400]], // broken balcony (right)
      [[2090, 500], [2390, 500]], // low right ledge
    ],
    pitY: null,
    spawns: [250, 2310, 740, 1820],
  },
  'holy-mountains': {
    id: 'holy-mountains',
    name: 'Holy Mountains',
    width: 1280,
    height: 720,
    camera: 'fit',
    left: 0,
    right: 1280,
    ground: [
      // left cliff: gentle slope down to the right, sheer face into the left pit
      [[0, 281], [249, 359], [259, 760]],
      // middle massif: steep climb on the left, a summit, a ledge, a sheer right face
      [[352, 760], [422, 409], [595, 391], [638, 384], [724, 387], [733, 430], [853, 435], [862, 760]],
      // right slope, rising to the right edge
      [[972, 760], [987, 621], [1280, 563]],
    ],
    platforms: [
      [[295, 193], [549, 181]], // top of the left rock
      [[730, 251], [950, 216]], // top of the spire
      [[981, 371], [1280, 396]], // top of the right overhang
    ],
    pitY: 800, // the pits are 259–352 and 862–972
    spawns: [130, 1150, 520, 795],
  },
});

export const MAP_IDS = Object.freeze(Object.keys(MAPS));
export const DEFAULT_MAP = 'colosseum';

/** y of a polyline at x, or null outside it. `ext` lets the ends reach a bit further (flat). */
export function lineY(line, x, ext = 0) {
  const first = line[0];
  const last = line[line.length - 1];
  if (x < first[0] - ext || x > last[0] + ext) return null;
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[1];
  for (let i = 1; i < line.length; i++) {
    const [x1, y1] = line[i];
    if (x <= x1) {
      const [x0, y0] = line[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
    }
  }
  return last[1];
}

/** Slope (dy/dx) of a polyline at x; 0 outside. */
export function lineSlope(line, x) {
  for (let i = 1; i < line.length; i++) {
    const [x1, y1] = line[i];
    if (x <= x1) {
      const [x0, y0] = line[i - 1];
      return x < x0 ? 0 : (y1 - y0) / (x1 - x0 || 1e-6);
    }
  }
  return 0;
}

/** Horizontal span of a polyline. */
export const lineSpan = (line) => [line[0][0], line[line.length - 1][0]];
