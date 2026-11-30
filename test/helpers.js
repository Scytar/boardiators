// Shared test helpers: the Colosseum's numbers in the shape the older tests use.
import { MAP, setMap } from '../src/arena/sim.js';

export function colosseum() {
  setMap('colosseum');
  const WORLD = { width: MAP.width, height: MAP.height, left: MAP.left, right: MAP.right, floorY: MAP.ground[0][0][1] };
  const PLATFORMS = MAP.platforms.map((l) => ({ x: l[0][0], y: l[0][1], w: l[l.length - 1][0] - l[0][0] }));
  return { WORLD, PLATFORMS };
}
