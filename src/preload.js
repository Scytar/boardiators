// Preloading: warms the browser cache with the pictures a screen needs, so nothing pops in.
//  - bootAssets: the menu art, the character page's icons and the gladiator sheets (startup loader, #boot)
//  - matchAssets(state): the map's painted backdrop and the creature sheets (loader over the arena, #stage-loading)
// Every load has a timeout and a missing file just counts as done: the game already falls back to its drawn art.

import { VERSION } from './version.js';
import { MAPS, DEFAULT_MAP } from './arena/maps.js';
import { SHEET_NAME } from './arena/creature-sheets.js';

const jobs = new Map(); // url -> Promise<void> (never rejects)
const settled = new Set();

export function loadImage(url, timeout = 8000) {
  let p = jobs.get(url);
  if (!p) {
    p = new Promise((done) => {
      if (typeof Image === 'undefined') return done();
      const img = new Image();
      const finish = () => { clearTimeout(timer); settled.add(url); done(); };
      const timer = setTimeout(finish, timeout);
      img.onload = finish;
      img.onerror = finish;
      img.src = url;
    });
    jobs.set(url, p);
  }
  return p;
}

/** Loads every url; `onProgress(done, total)` after each. Resolves when all have loaded or timed out. */
export async function preloadAll(urls, { onProgress, timeout } = {}) {
  const list = [...new Set(urls)];
  let n = 0;
  onProgress?.(0, list.length);
  await Promise.all(list.map((u) => loadImage(u, timeout).then(() => onProgress?.(++n, list.length))));
}

const v = (u) => `${u}?v=${VERSION}`;

export const bootAssets = () => [
  'assets/backgrounds/menu.png',
  'src/title.png',
  'src/gladiators.png',
  ...['amulet', 'boots', 'cuirass', 'gauntlets', 'gladius', 'greaves', 'helm', 'ring'].map((n) => `assets/ui/${n}.png`),
  ...['sword', 'axe', 'bow', 'spear'].map((n) => `assets/ui/${n}_idle.gif`),
  v('./assets/sprites/gladiator.png'),
  v('./assets/sprites/gladiator-tint.png'),
  v('./assets/sprites/chariot.png'),
];

/** The painted backdrop's file name for a map (see backdrops.js / grove.js / timber.js). */
export function backdropName(mapId) {
  const m = MAPS[mapId] ?? MAPS[DEFAULT_MAP];
  if (!m.theme) return mapId in MAPS ? mapId : DEFAULT_MAP;
  return m.theme === 'timber' ? 'timberlands' : m.theme;
}

export const mapOf = (s) => s?.campaign?.map ?? s?.settings?.map ?? DEFAULT_MAP;

export function matchAssets(s) {
  const creatures = s?.campaign ? Object.values(SHEET_NAME).flatMap((n) => [`${n}.png`, `${n}-tint.png`].map((f) => v(`./assets/sprites/creatures/${f}`))) : [];
  return [v(`./assets/backgrounds/${backdropName(mapOf(s))}.png`), ...creatures];
}

/** Starts loading what the match in state `s` needs. `ready` is true when all of it is already in. */
export function preloadMatch(s, opts) {
  const urls = matchAssets(s);
  return { ready: urls.every((u) => settled.has(u)), promise: preloadAll(urls, opts) };
}
