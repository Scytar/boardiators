// Frames per second counter (Settings → Show FPS): counts requestAnimationFrame callbacks.

/** Quality band for a frame rate. */
export const fpsLevel = (fps) => (fps >= 55 ? 'good' : fps >= 40 ? 'ok' : fps >= 25 ? 'fair' : 'bad');

/**
 * @param {{ el: HTMLElement, text: HTMLElement, raf?: Function, caf?: Function, now?: () => number }} o
 * @returns {{ set(on: boolean): void, readonly on: boolean }}
 */
export function createFpsMeter({ el, text, raf = requestAnimationFrame.bind(globalThis), caf = cancelAnimationFrame.bind(globalThis), now = () => performance.now() }) {
  let on = false;
  let id = 0;
  let frames = 0;
  let since = 0;
  const frame = (t) => {
    frames++;
    if (t - since >= 500) {
      const fps = Math.round((frames * 1000) / (t - since));
      text.textContent = `${fps} FPS`;
      el.dataset.level = fpsLevel(fps);
      frames = 0;
      since = t;
    }
    id = raf(frame);
  };
  return {
    get on() { return on; },
    set(v) {
      if (v === on) return;
      on = v;
      el.hidden = !v;
      if (v) {
        frames = 0;
        since = now();
        text.textContent = '… FPS';
        id = raf(frame);
      } else caf(id);
    },
  };
}
