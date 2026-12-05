// Painted backgrounds (assets/backgrounds/<name>.png) for the maps. Until a picture has loaded (or if
// it is missing) the map is painted in code; `onBackdrop(fn)` tells the renderer to repaint once it is there.

import { VERSION } from '../version.js';

const store = new Map(); // name -> { img, settled }
const listeners = [];
export function onBackdrop(fn) { listeners.push(fn); }

/** The loaded picture for `name`, or null (starts loading it on first ask). */
export function backdrop(name) {
  let e = store.get(name);
  if (!e) {
    e = { img: null, settled: false };
    store.set(name, e);
    if (typeof Image !== 'undefined') {
      const img = new Image();
      img.onload = () => { e.img = img; e.settled = true; for (const fn of listeners) fn(); };
      img.onerror = () => { e.settled = true; };
      img.src = `./assets/backgrounds/${name}.png?v=${VERSION}`;
    }
  }
  return e.img;
}

/** Draw `img` scaled to cover a W×H map, anchored to the bottom, pixels kept crisp. */
export function drawCover(g, img, W, H) {
  const k = Math.max(W / img.width, H / img.height);
  g.imageSmoothingEnabled = false;
  g.drawImage(img, (W - img.width * k) / 2, H - img.height * k, img.width * k, img.height * k);
}
