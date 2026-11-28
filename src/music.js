// Theme song: src/boardiators.mp3, looped seamlessly.
//
// Instead of jumping back to the start at the very end, a new copy of the song
// starts LOOP_OVERLAP seconds before the current one ends, so the old ending
// rings out over the new beginning ("loops into itself"). Everything is
// scheduled on the Web Audio clock, so there are no gaps or timer jitter.
//
//   import { startMusic, setMusicOn, isMusicOn } from './music.js';
//   startMusic();  // after the first user gesture (browsers block autoplay)

import { audioContext } from './sfx.js';

const SONG_URL = new URL('./boardiators.mp3', import.meta.url);
const LOOP_OVERLAP = 3; // seconds before the end where the next loop starts
const VOLUME = 0.4;
const SCHEDULE_AHEAD = 60; // seconds of loops kept queued (background tabs throttle timers)

let on = true;
try {
  on = localStorage.getItem('bd-music') !== '0';
} catch {}

let buffer = null; // decoded song
let loading = null; // Promise while fetching/decoding
let missing = false; // file not found / undecodable: stay silent
let gain = null;
let timer = 0;
let nextAt = 0; // audio-clock time the next loop starts
const playing = new Set(); // scheduled/playing sources

export const isMusicOn = () => on;

export function setMusicOn(value) {
  on = value;
  try {
    localStorage.setItem('bd-music', value ? '1' : '0');
  } catch {}
  if (on) startMusic();
  else stopMusic();
}

async function load(ac) {
  if (buffer || missing) return buffer;
  loading ??= (async () => {
    try {
      const res = await fetch(SONG_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      buffer = await ac.decodeAudioData(await res.arrayBuffer());
    } catch (err) {
      missing = true;
      console.info(`Theme song not loaded (${SONG_URL.pathname}): ${err.message}`);
    }
    return buffer;
  })();
  return loading;
}

/** Starts the theme if music is on. Safe to call repeatedly. */
export async function startMusic() {
  const ac = audioContext();
  if (!on || !ac || timer) return;
  timer = -1; // "starting" — blocks re-entry while loading
  const buf = await load(ac);
  if (!buf || !on) {
    timer = 0;
    return;
  }
  gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, ac.currentTime);
  gain.gain.exponentialRampToValueAtTime(VOLUME, ac.currentTime + 1.5); // gentle fade-in
  gain.connect(ac.destination);
  nextAt = ac.currentTime + 0.05;
  schedule();
  timer = setInterval(schedule, 1000);
}

function schedule() {
  const ac = audioContext();
  // Very short files can't overlap by 3 s; just loop them back to back.
  const period = buffer.duration > LOOP_OVERLAP * 2 ? buffer.duration - LOOP_OVERLAP : buffer.duration;
  while (nextAt < ac.currentTime + Math.max(SCHEDULE_AHEAD, period + 1)) {
    const src = ac.createBufferSource();
    src.buffer = buffer;
    src.connect(gain);
    src.start(nextAt);
    src.onended = () => playing.delete(src);
    playing.add(src);
    nextAt += period;
  }
}

function stopMusic() {
  const ac = audioContext();
  if (timer > 0) clearInterval(timer);
  timer = 0;
  if (!ac || !gain) return;
  const g = gain;
  const sources = [...playing];
  playing.clear();
  gain = null;
  g.gain.cancelScheduledValues(ac.currentTime);
  g.gain.setValueAtTime(g.gain.value, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.4); // quick fade-out
  setTimeout(() => {
    sources.forEach((s) => {
      try {
        s.stop();
      } catch {}
    });
    g.disconnect();
  }, 450);
}
