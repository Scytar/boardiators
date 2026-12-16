// Background music: two synced tracks with a crossfader.
//
//   src/boardiators.mp3  — main theme
//   src/dreamiators.mp3  — "ethereal" version (same BPM/structure), optional
//
// Both always play in lockstep; a crossfader decides how much of each you
// hear. Equal-power curves keep the overall loudness steady while blending.
//
// Looping: a new copy of BOTH tracks starts LOOP_OVERLAP seconds before the
// end of boardiators.mp3, so the old ending rings out over the new beginning.
// The main track's length rules the loop for both, even if dreamiators.mp3 is
// a bit longer. Everything is scheduled on the Web Audio clock (no gaps).
//
//   startMusic()            after the first user gesture (browsers block autoplay)
//   musicHardDream()        0.3 s → dream, hold 1 s, 1 s → main  (you got hit)
//   musicToDream()          2 s → dream and stay                  (you died / match over)
//   musicToMain()           2 s → main and stay                   (back to title / lobby)
//   setMusicVolume(v) / setMusicMuted(m)

import { audioContext } from './sfx.js';

const MAIN_URL = new URL('./boardiators.mp3', import.meta.url);
const DREAM_URL = new URL('./dreamiators.mp3', import.meta.url);
const LOOP_OVERLAP = 3; // seconds before the end of the MAIN track where the next loop starts
const FULL_SCALE = 0.8; // gain at 100% volume
const SCHEDULE_AHEAD = 60; // seconds of loops kept queued (background tabs throttle timers)

// Transitions (seconds)
const HARD_IN = 0.3;
const HARD_HOLD = 1;
const HARD_OUT = 1;
const SMOOTH = 2;

// Remembered between visits (localStorage); 20% and unmuted the first time.
const loadSetting = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
};
const saveSetting = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.2);

let volume = clamp01(loadSetting('bd-music-volume', 0.2));
let muted = loadSetting('bd-music-muted', false) === true;

const tracks = { main: null, dream: null }; // decoded AudioBuffers (dream may stay null)
let loading = null;
let gain = null; // master (volume / mute / fade-in)
let mainMix = null; // crossfader legs
let dreamMix = null;
let timer = 0;
let nextAt = 0; // audio-clock time the next loop starts
const playing = new Set();

// Crossfader position: 0 = all main, 1 = all dream. Kept as a list of timed
// segments so we can tell where it is at any moment (to interrupt cleanly).
let segments = []; // [{ t0, dur, from, to }]
let dipInEnd = 0; // audio time the current hit dip reaches the dream version (0 = no dip)
let restingMix = 0; // value when no segment applies / before music starts

export const musicVolume = () => volume;
export const isMusicMuted = () => muted;
const level = () => (muted ? 0 : volume * FULL_SCALE);

export function setMusicVolume(v) {
  volume = clamp01(v);
  saveSetting('bd-music-volume', volume);
  applyLevel();
}
export function setMusicMuted(m) {
  muted = Boolean(m);
  saveSetting('bd-music-muted', muted);
  applyLevel();
}
function applyLevel() {
  const ac = audioContext();
  if (!ac || !gain) return;
  gain.gain.cancelScheduledValues(ac.currentTime);
  gain.gain.setTargetAtTime(level(), ac.currentTime, 0.05);
}

// ------------------------------------------------------------ Crossfade ---

const easeInOut = (p) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);
// Equal-power: main² + dream² = 1, so the total loudness stays put.
const mainLevel = (x) => Math.cos((x * Math.PI) / 2);
const dreamLevel = (x) => Math.sin((x * Math.PI) / 2);

/** Crossfader position at audio time t. */
function mixAt(t) {
  let x = restingMix;
  for (const s of segments) {
    if (t < s.t0) break;
    x = t >= s.t0 + s.dur ? s.to : s.from + (s.to - s.from) * easeInOut((t - s.t0) / s.dur);
  }
  return x;
}

/** Replace whatever is scheduled with these segments, starting from where the fader is now. */
function planFades(steps) {
  const ac = audioContext();
  const now = ac?.currentTime ?? 0;
  let x = mixAt(now);
  let t = now;
  segments = [];
  dipInEnd = 0;
  for (const { to, dur, hold = 0 } of steps) {
    t += hold;
    if (to !== x) segments.push({ t0: t, dur, from: x, to });
    t += dur;
    x = to;
  }
  restingMix = x;
  applyFades(now);
}

function applyFades(now) {
  if (!mainMix || !dreamMix) return;
  if (!tracks.dream) {
    // No dream track: never fade the main theme out.
    mainMix.gain.cancelScheduledValues(now);
    mainMix.gain.setValueAtTime(1, now);
    return;
  }
  for (const [node, fn] of [[mainMix, mainLevel], [dreamMix, dreamLevel]]) {
    const p = node.gain;
    p.cancelScheduledValues(now);
    p.setValueAtTime(fn(mixAt(now)), now);
    for (const s of segments) {
      if (s.t0 + s.dur <= now) continue;
      const start = Math.max(now + 0.005, s.t0);
      const end = s.t0 + s.dur;
      const steps = Math.max(8, Math.round((end - start) * 60));
      const curve = new Float32Array(steps);
      for (let i = 0; i < steps; i++) curve[i] = fn(mixAt(start + ((end - start) * i) / (steps - 1)));
      p.setValueCurveAtTime(curve, start, end - start);
    }
  }
}

/**
 * You got hit: quick dip into the dream version. It stays there for `hold`
 * seconds and fades back, or stays for good with hold = Infinity (low health;
 * musicToMain / musicToDream end it).
 */
export function musicHardDream(hold = HARD_HOLD) {
  if (restingMix === 1) return; // already dreaming (dead / match over / low health): stay there
  const ac = audioContext();
  const now = ac?.currentTime ?? 0;
  if (hold === Infinity) {
    planFades([{ to: 1, dur: HARD_IN * (1 - mixAt(now)) }]);
    return;
  }
  // Hits in a streak never queue transitions: they only move the goal. A dip already on its way in keeps its
  // schedule, one on its way out turns around at the usual speed, and the hold restarts from the arrival.
  const x = mixAt(now);
  const inProgress = dipInEnd > now;
  const arrive = inProgress ? dipInEnd : now + HARD_IN * (1 - x);
  const keep = inProgress ? segments.filter((sg) => sg.to === 1 && sg.t0 + sg.dur > now) : [];
  segments = [...keep];
  if (!inProgress && x < 1) segments.push({ t0: now, dur: arrive - now, from: x, to: 1 });
  segments.push({ t0: arrive + hold, dur: HARD_OUT, from: 1, to: 0 });
  dipInEnd = arrive;
  restingMix = 0;
  applyFades(now);
}
/** Drift into the dream version and stay there. */
export const musicToDream = () => restingMix !== 1 && planFades([{ to: 1, dur: SMOOTH }]);
/** Drift back to the main theme and stay there. */
export function musicToMain() {
  const ac = audioContext();
  if (restingMix === 0 && mixAt(ac?.currentTime ?? 0) === 0) return;
  planFades([{ to: 0, dur: SMOOTH }]);
}

// ------------------------------------------------------------- Playback ---

async function fetchTrack(ac, url, label) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await ac.decodeAudioData(await res.arrayBuffer());
  } catch (err) {
    console.info(`${label} not loaded (${url.pathname}): ${err.message}`);
    return null;
  }
}

/** Starts the music. Safe to call repeatedly. */
export async function startMusic() {
  const ac = audioContext();
  if (!ac || timer) return;
  timer = -1; // "starting" — blocks re-entry while loading
  loading ??= Promise.all([fetchTrack(ac, MAIN_URL, 'Theme song'), fetchTrack(ac, DREAM_URL, 'Dream theme')]);
  [tracks.main, tracks.dream] = await loading;
  if (!tracks.main) {
    timer = 0;
    return;
  }
  gain = ac.createGain();
  gain.gain.setValueAtTime(0, ac.currentTime);
  gain.gain.linearRampToValueAtTime(level(), ac.currentTime + 1.5); // gentle fade-in
  gain.connect(ac.destination);
  mainMix = ac.createGain();
  dreamMix = ac.createGain();
  mainMix.connect(gain);
  dreamMix.connect(gain);
  applyFades(ac.currentTime);
  nextAt = ac.currentTime + 0.05;
  schedule();
  timer = setInterval(schedule, 1000);
}

function schedule() {
  const ac = audioContext();
  const len = tracks.main.duration; // the MAIN track decides when both loop
  const period = len > LOOP_OVERLAP * 2 ? len - LOOP_OVERLAP : len;
  while (nextAt < ac.currentTime + Math.max(SCHEDULE_AHEAD, period + 1)) {
    for (const [buf, out] of [[tracks.main, mainMix], [tracks.dream, dreamMix]]) {
      if (!buf) continue;
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.connect(out);
      src.start(nextAt); // same start time → stays in sync
      src.onended = () => playing.delete(src);
      playing.add(src);
    }
    nextAt += period;
  }
}

/** Debug read-out (console: bd.music()): fader position and the two legs' gains. */
export function musicDebug() {
  const ac = audioContext();
  const t = ac?.currentTime ?? 0;
  return { mix: +mixAt(t).toFixed(3), main: mainMix?.gain.value, dream: dreamMix?.gain.value, loopEvery: tracks.main ? tracks.main.duration - LOOP_OVERLAP : null, sources: playing.size };
}
