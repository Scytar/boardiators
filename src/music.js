// Theme song: src/boardiators.mp3, looped seamlessly.
//
// Instead of jumping back to the start at the very end, a new copy of the song
// starts LOOP_OVERLAP seconds before the current one ends, so the old ending
// rings out over the new beginning ("loops into itself"). Everything is
// scheduled on the Web Audio clock, so there are no gaps or timer jitter.
//
//   import { startMusic, setMusicVolume, setMusicMuted } from './music.js';
//   startMusic();  // after the first user gesture (browsers block autoplay)

import { audioContext } from './sfx.js';

const SONG_URL = new URL('./boardiators.mp3', import.meta.url);
const LOOP_OVERLAP = 3; // seconds before the end where the next loop starts
const FULL_SCALE = 0.8; // gain at 100% volume, so 50% = 0.4
const SCHEDULE_AHEAD = 60; // seconds of loops kept queued (background tabs throttle timers)

// Always starts at 50% and unmuted on page load (nothing is saved).
let volume = 0.5;
let muted = false;

let buffer = null; // decoded song
let loading = null; // Promise while fetching/decoding
let missing = false; // file not found / undecodable: stay silent
let gain = null;
let timer = 0;
let nextAt = 0; // audio-clock time the next loop starts
const playing = new Set(); // scheduled/playing sources

export const musicVolume = () => volume;
export const isMusicMuted = () => muted;
const level = () => (muted ? 0 : volume * FULL_SCALE);

/** Volume 0..1. Changes apply immediately (short ramp to avoid clicks). */
export function setMusicVolume(v) {
  volume = Math.min(1, Math.max(0, v));
  applyLevel();
}
export function setMusicMuted(m) {
  muted = m;
  applyLevel();
}
function applyLevel() {
  const ac = audioContext();
  if (!ac || !gain) return;
  gain.gain.cancelScheduledValues(ac.currentTime);
  gain.gain.setTargetAtTime(level(), ac.currentTime, 0.05);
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
  if (!ac || timer) return;
  timer = -1; // "starting" — blocks re-entry while loading
  const buf = await load(ac);
  if (!buf) {
    timer = 0;
    return;
  }
  gain = ac.createGain();
  gain.gain.setValueAtTime(0, ac.currentTime);
  gain.gain.linearRampToValueAtTime(level(), ac.currentTime + 1.5); // gentle fade-in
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
