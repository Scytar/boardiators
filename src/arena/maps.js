import { THEME_ORDER, LAYOUTS, STAGE_FRAME, THEMES } from './themes.js';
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

export const MAPS = ({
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

// ---- The campaign's maps (Whispering Grove). Not in the arena list: `campaign: true`.
//   spawns        where the party starts (seats 0-3)
//   enemySpawns   where enemies appear (cycled through)
//   waypoint      { x, w }: the wooden arrow sign (its post at x); the party gathers within w px of it
const grove = (id, name, width, extra) => ({ id, name, width, height: 720, camera: width > 1280 ? 'follow' : 'fit', left: 40, right: width - 40, pitY: null, campaign: true, theme: 'grove', ...extra });
const GROVE = {
  grove_1: grove('grove_1', 'The Grove’s Edge', 1280, {
    ground: [[[0, 675], [420, 675], [500, 655], [580, 675], [1280, 675]]],
    platforms: [[[170, 520], [420, 520]], [[560, 400], [860, 400]], [[880, 530], [1120, 530]]],
    spawns: [90, 150, 210, 270], enemySpawns: [700, 900, 1000, 800, 1100, 640], waypoint: { x: 1180, w: 150 },
  }),
  grove_2: grove('grove_2', 'Old Trunks', 2000, {
    ground: [[[0, 675], [500, 675], [580, 640], [700, 640], [780, 675], [1250, 675], [1330, 645], [1450, 645], [1530, 675], [2000, 675]]],
    platforms: [[[220, 520], [470, 520]], [[560, 420], [820, 420]], [[900, 540], [1150, 540]], [[1220, 400], [1500, 400]], [[1600, 520], [1850, 520]], [[1000, 330], [1180, 330]]],
    spawns: [90, 150, 210, 270], enemySpawns: [800, 1000, 1200, 1400, 1650, 1100], waypoint: { x: 1900, w: 150 },
  }),
  grove_3: grove('grove_3', 'Mossy Hollow', 1280, {
    ground: [[[0, 600], [260, 600], [340, 675], [940, 675], [1020, 600], [1280, 600]]],
    platforms: [[[120, 440], [330, 440]], [[450, 520], [830, 520]], [[500, 360], [780, 360]], [[950, 440], [1160, 440]]],
    spawns: [80, 140, 200, 250], enemySpawns: [600, 700, 800, 500, 900, 1050], waypoint: { x: 1190, w: 150 },
  }),
  grove_boss: grove('grove_boss', 'Heart of the Grove', 1280, {
    ground: [[[0, 675], [1280, 675]]],
    platforms: [[[140, 500], [400, 500]], [[880, 500], [1140, 500]], [[430, 340], [850, 340]]],
    spawns: [150, 220, 290, 360], enemySpawns: [900], waypoint: null,
  }),
};

// ---- Hollow Timberlands: a logged-out wood (theme 'timber'). Same fields as the grove maps; note the sloped
// platforms (felled trunks leaning on stumps, a ramp of planks), not only flat ones.
const timber = (id, name, width, extra) => grove(id, name, width, { theme: 'timber', ...extra });
const TIMBER = {
  timber_1: timber('timber_1', 'The Felled Road', 1280, {
    ground: [[[0, 675], [380, 675], [470, 650], [560, 675], [1280, 675]]],
    platforms: [[[120, 540], [380, 470]], [[470, 400], [760, 400]], [[800, 430], [1060, 540]], [[900, 330], [1130, 330]]],
    spawns: [90, 150, 210, 270], enemySpawns: [700, 900, 1000, 800, 1100, 640], waypoint: { x: 1190, w: 150 },
  }),
  timber_2: timber('timber_2', 'The Sawmill Yard', 2000, {
    ground: [[[0, 675], [520, 675], [600, 630], [740, 630], [820, 675], [1240, 675], [1320, 640], [1460, 640], [1540, 675], [2000, 675]]],
    platforms: [[[160, 560], [440, 470]], [[520, 400], [800, 400]], [[880, 470], [1160, 560]], [[1040, 340], [1260, 300]], [[1300, 420], [1560, 420]], [[1640, 440], [1900, 540]], [[1700, 330], [1900, 330]]],
    spawns: [90, 150, 210, 270], enemySpawns: [800, 1000, 1200, 1400, 1650, 1100], waypoint: { x: 1900, w: 150 },
  }),
  timber_3: timber('timber_3', 'The Charred Clearing', 1280, {
    ground: [[[0, 620], [240, 620], [330, 675], [950, 675], [1040, 620], [1280, 620]]],
    platforms: [[[100, 500], [330, 420]], [[420, 520], [860, 520]], [[470, 380], [640, 340]], [[700, 340], [820, 380]], [[950, 420], [1180, 500]]],
    spawns: [80, 140, 200, 250], enemySpawns: [600, 700, 800, 500, 900, 1050], waypoint: { x: 1190, w: 150 },
  }),
  timber_boss: timber('timber_boss', 'The Hollow Heart', 1280, {
    ground: [[[0, 675], [1280, 675]]],
    platforms: [[[100, 560], [360, 470]], [[920, 470], [1180, 560]], [[440, 360], [840, 360]]],
    spawns: [150, 220, 290, 360], enemySpawns: [900], waypoint: null,
  }),
};

// ---- The seven themed missions (themes.js): four maps each, layouts rotated through three variants.
const THEMED = {};
THEME_ORDER.forEach((theme, i) => {
  ['s1', 's2', 's3', 'boss'].forEach((kind, n) => {
    const id = kind === 'boss' ? `${theme}_boss` : `${theme}_${n + 1}`;
    const f = STAGE_FRAME[kind];
    THEMED[id] = grove(id, THEMES[theme].stages[n], f.width, { theme, ...LAYOUTS[kind][i % 3], spawns: f.spawns, enemySpawns: f.enemySpawns, waypoint: f.waypoint });
  });
});
Object.assign(MAPS, GROVE, TIMBER, THEMED);
Object.freeze(MAPS);

/** The arenas a host can pick for a PvP match (the campaign's maps are not among them). */
export const MAP_IDS = Object.freeze(Object.keys(MAPS).filter((id) => !MAPS[id].campaign));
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
