// Tiny synthesized sound effects (Web Audio). No audio files to load or license.
//
//   import { sfx, unlockAudio, setSfxVolume, setSfxMuted } from './sfx.js';
//   sfx.damage();
//
// Browsers only allow audio after a user gesture, so call unlockAudio() from
// the first click/keypress (app.js does this globally).

// Remembered between visits (localStorage); 20% and unmuted the first time.
const load = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
};
const save = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.2);

// Volume 0..1 (the settings slider).
const FULL_SCALE = 0.7; // gain at 100%, so 50% = 0.35
let ctx = null;
let master = null;
let volume = clamp01(load('bd-sfx-volume', 0.2));
let muted = load('bd-sfx-muted', false) === true;

const effectiveGain = () => (muted ? 0 : volume * FULL_SCALE);

const unlockListeners = new Set();

/**
 * Creates/resumes the AudioContext. Browsers only let it run after a user
 * gesture (Chrome sometimes allows it earlier for sites you play media on a
 * lot), so this is called once at load (may stay locked) and on every gesture.
 */
export function unlockAudio() {
  if (!ctx) {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = effectiveGain();
    master.connect(ctx.destination);
    ctx.addEventListener('statechange', () => unlockListeners.forEach((fn) => fn(audioUnlocked())));
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
}

/** True once the browser lets audio play. */
export const audioUnlocked = () => ctx?.state === 'running';
/** Calls fn(unlocked) whenever that changes. */
export const onAudioUnlock = (fn) => unlockListeners.add(fn);

/** The shared AudioContext (null until the first user gesture). */
export const audioContext = () => ctx;

export const sfxVolume = () => volume;
export const isSfxMuted = () => muted;
export function setSfxVolume(v) {
  volume = clamp01(v);
  save('bd-sfx-volume', volume);
  if (master) master.gain.value = effectiveGain();
}
export function setSfxMuted(m) {
  muted = Boolean(m);
  save('bd-sfx-muted', muted);
  if (master) master.gain.value = effectiveGain();
}

/** One oscillator note with a quick attack/decay envelope. */
function tone(freq, { at = 0, dur = 0.15, type = 'sine', vol = 0.6, slideTo = null } = {}) {
  if (!ctx || muted || volume === 0) return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

/** Short filtered noise burst (hits, impacts). */
function noise({ at = 0, dur = 0.12, vol = 0.5, freq = 1200 } = {}) {
  if (!ctx || muted || volume === 0) return;
  const t = ctx.currentTime + at;
  const len = Math.ceil(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.value = vol;
  src.connect(filter).connect(g).connect(master);
  src.start(t);
}

const notes = (list, opts) => list.forEach(([f, at, dur], i) => tone(f, { at, dur, ...opts }));

export const sfx = {
  // Room
  enterRoom: () => notes([[523, 0, 0.12], [659, 0.08, 0.12], [784, 0.16, 0.22]], { type: 'triangle', vol: 0.5 }),
  playerJoin: () => notes([[587, 0, 0.1], [880, 0.08, 0.16]], { type: 'sine', vol: 0.45 }),
  message: () => notes([[880, 0, 0.08], [1175, 0.07, 0.14]], { type: 'sine', vol: 0.4 }), // a direct message
  invite: () => notes([[659, 0, 0.1], [784, 0.09, 0.1], [988, 0.18, 0.1], [1319, 0.27, 0.22]], { type: 'triangle', vol: 0.5 }), // somebody invites you
  playerLeave: () => notes([[587, 0, 0.1], [392, 0.08, 0.18]], { type: 'sine', vol: 0.45 }),
  // Start
  countdown: () => tone(440, { dur: 0.12, type: 'square', vol: 0.25 }),
  go: () => {
    tone(880, { dur: 0.35, type: 'square', vol: 0.25 });
    tone(1320, { dur: 0.35, type: 'sine', vol: 0.3 });
  },
  // Turn / ready
  yourTurn: () => {
    tone(784, { dur: 0.25, type: 'sine', vol: 0.45 });
    tone(1175, { at: 0.06, dur: 0.3, type: 'sine', vol: 0.3 });
  },
  ready: () => tone(988, { dur: 0.06, type: 'sine', vol: 0.15 }), // subtle, real-time cooldown done
  // Actions (turn-based animations call these at the matching moment)
  step: () => {
    noise({ dur: 0.05, vol: 0.35, freq: 700 });
    tone(110, { dur: 0.06, type: 'sine', vol: 0.3 });
  },
  gallop: () => {
    // Four hoof clops over ~0.7 s
    [0, 0.12, 0.35, 0.47].forEach((at, i) => {
      noise({ at, dur: 0.04, vol: 0.4, freq: 1400 });
      tone(i % 2 ? 260 : 220, { at, dur: 0.05, type: 'triangle', vol: 0.25 });
    });
    tone(520, { at: 0.55, dur: 0.25, type: 'sawtooth', vol: 0.08, slideTo: 380 }); // whinny-ish
  },
  bow: () => {
    tone(220, { dur: 0.12, type: 'triangle', vol: 0.4, slideTo: 140 }); // string twang
    noise({ at: 0.04, dur: 0.45, vol: 0.12, freq: 3000 }); // arrow whoosh
  },
  spear: () => {
    noise({ dur: 0.18, vol: 0.25, freq: 2500 }); // swish
    tone(600, { dur: 0.15, type: 'sawtooth', vol: 0.08, slideTo: 300 });
  },
  heal: () => notes([[660, 0, 0.3], [880, 0.15, 0.3], [1320, 0.3, 0.5]], { type: 'sine', vol: 0.3 }),
  shieldUp: () => {
    tone(500, { dur: 0.08, type: 'square', vol: 0.12, slideTo: 900 });
    tone(1400, { at: 0.05, dur: 0.12, type: 'triangle', vol: 0.15 });
  },
  shieldDown: () => tone(900, { dur: 0.1, type: 'square', vol: 0.1, slideTo: 400 }),
  chat: () => {
    tone(1047, { dur: 0.07, type: 'sine', vol: 0.25 });
    tone(1397, { at: 0.07, dur: 0.1, type: 'sine', vol: 0.2 });
  },
  // Arena moves
  jump: () => tone(300, { dur: 0.12, type: 'triangle', vol: 0.18, slideTo: 620 }),
  dash: () => noise({ dur: 0.16, vol: 0.22, freq: 2200 }),
  /** kind 0 = thrust, 1 = jump attack (downward whoosh), 2 = dash attack (big rising whoosh) */
  swing: (kind = 0) => {
    if (kind === 0) {
      noise({ dur: 0.12, vol: 0.28, freq: 3200 }); // swish
      tone(700, { dur: 0.1, type: 'sawtooth', vol: 0.06, slideTo: 300 });
    } else if (kind === 1) {
      noise({ at: 0.06, dur: 0.16, vol: 0.32, freq: 2400 });
      tone(900, { at: 0.06, dur: 0.16, type: 'sawtooth', vol: 0.07, slideTo: 200 });
    } else {
      noise({ at: 0.05, dur: 0.26, vol: 0.4, freq: 1800 });
      tone(180, { at: 0.05, dur: 0.24, type: 'sawtooth', vol: 0.09, slideTo: 900 });
    }
  },
  /** The special: two whooshing turns. */
  spin: () => {
    for (const at of [0, 0.42]) {
      noise({ at, dur: 0.36, vol: 0.32, freq: 1500 });
      tone(240, { at, dur: 0.36, type: 'sawtooth', vol: 0.07, slideTo: 620 });
    }
  },
  /** A special freezes time around it: a deep boom under a falling, stretched shimmer. */
  freeze: () => {
    tone(70, { dur: 0.9, type: 'sine', vol: 0.55, slideTo: 38 });
    noise({ dur: 0.18, vol: 0.5, freq: 700 });
    tone(1900, { dur: 0.7, type: 'triangle', vol: 0.09, slideTo: 380 });
    tone(2850, { at: 0.04, dur: 0.6, type: 'sine', vol: 0.05, slideTo: 570 });
  },
  /** The sweep strike's leg sweep: a low scrape along the ground. */
  sweep: () => {
    noise({ dur: 0.22, vol: 0.35, freq: 900 });
    tone(150, { dur: 0.2, type: 'sawtooth', vol: 0.06, slideTo: 90 });
  },
  /** Knocked off your feet: a body hitting the ground. */
  thud: () => {
    tone(90, { dur: 0.2, type: 'sine', vol: 0.5, slideTo: 45 });
    noise({ dur: 0.1, vol: 0.3, freq: 500 });
  },
  /** The plunge: a fast falling whistle... */
  plunge: () => tone(1500, { dur: 0.14, type: 'triangle', vol: 0.12, slideTo: 300 }),
  /** ...and the sword driven into the ground. */
  impact: () => {
    tone(60, { dur: 0.45, type: 'sine', vol: 0.6, slideTo: 32 });
    noise({ dur: 0.22, vol: 0.55, freq: 1200 });
    tone(2400, { at: 0.02, dur: 0.18, type: 'square', vol: 0.06, slideTo: 1600 }); // the blade rings
  },
  /** The golden chariot: a horn call, a whinny, then thundering hooves fading away. */
  chariot: () => {
    notes([[392, 0, 0.14], [523, 0.12, 0.14], [784, 0.24, 0.4]], { type: 'sawtooth', vol: 0.1 }); // horn
    tone(700, { at: 0.35, dur: 0.35, type: 'sawtooth', vol: 0.08, slideTo: 480 }); // whinny
    tone(520, { at: 0.62, dur: 0.25, type: 'sawtooth', vol: 0.06, slideTo: 380 });
    for (let i = 0; i < 16; i++) {
      const at = 0.3 + i * 0.16;
      const v = 0.4 * (1 - i / 16);
      tone(70, { at, dur: 0.07, type: 'sine', vol: v, slideTo: 45 }); // hoofbeats
      tone(80, { at: at + 0.06, dur: 0.06, type: 'sine', vol: v * 0.8, slideTo: 50 });
    }
  },
  /** The golden chariot: a horn call, a whinny, then thundering hooves fading away. */
  chariot: () => {
    notes([[392, 0, 0.14], [523, 0.12, 0.14], [784, 0.24, 0.4]], { type: 'sawtooth', vol: 0.1 }); // horn
    tone(700, { at: 0.35, dur: 0.35, type: 'sawtooth', vol: 0.08, slideTo: 480 }); // whinny
    tone(520, { at: 0.62, dur: 0.25, type: 'sawtooth', vol: 0.06, slideTo: 380 });
    for (let i = 0; i < 16; i++) {
      const at = 0.3 + i * 0.16;
      const v = 0.4 * (1 - i / 16);
      tone(70, { at, dur: 0.07, type: 'sine', vol: v, slideTo: 45 }); // hoofbeats
      tone(80, { at: at + 0.06, dur: 0.06, type: 'sine', vol: v * 0.8, slideTo: 50 });
    }
  },
  /** Another MP section fully charged (1–3): rising pings. */
  charged: (lv = 1) => tone(520 * 1.26 ** (lv - 1), { dur: 0.12, type: 'triangle', vol: 0.25 }),
  /** Hit while charging: the charge shatters. */
  mpBreak: () => {
    noise({ dur: 0.3, vol: 0.45, freq: 6000 });
    tone(1400, { dur: 0.3, type: 'square', vol: 0.12, slideTo: 200 });
  },
  taunt: () => notes([[392, 0, 0.12], [523, 0.12, 0.12], [392, 0.24, 0.12], [659, 0.36, 0.25]], { type: 'square', vol: 0.12 }),
  // Combat
  /** tier 0 = light hit … 3 = critical (you're at ≤20% health): heavier and lower. */
  damage: (tier = 0) => {
    noise({ dur: 0.1 + tier * 0.04, vol: 0.6, freq: 2000 - tier * 400 });
    tone(160 - tier * 20, { dur: 0.18 + tier * 0.06, type: 'square', vol: 0.3 + tier * 0.04, slideTo: 70 - tier * 10 });
    if (tier >= 2) tone(55, { at: 0.05, dur: 0.3 + (tier - 2) * 0.2, type: 'sine', vol: 0.5 }); // low thump
    if (tier >= 3) tone(55, { at: 0.42, dur: 0.25, type: 'sine', vol: 0.4 }); // ...and a heartbeat
  },
  /** A critical hit, layered over the normal hit sound: a crunch, a crack and a bright ring. */
  crit: () => {
    noise({ dur: 0.07, vol: 0.7, freq: 7000 }); // the crack
    noise({ at: 0.015, dur: 0.22, vol: 0.55, freq: 1400 }); // the crunch
    tone(95, { dur: 0.25, type: 'sawtooth', vol: 0.35, slideTo: 40 }); // a heavy thud
    tone(1320, { at: 0.02, dur: 0.22, type: 'square', vol: 0.12, slideTo: 880 });
    tone(2640, { at: 0.03, dur: 0.35, type: 'triangle', vol: 0.18 }); // the ring
  },
  block: () => {
    tone(1800, { dur: 0.12, type: 'triangle', vol: 0.3 });
    tone(2700, { dur: 0.1, type: 'sine', vol: 0.2 });
    noise({ dur: 0.05, vol: 0.25, freq: 5000 });
  },
  death: () => {
    noise({ dur: 0.25, vol: 0.5, freq: 900 });
    tone(330, { dur: 0.7, type: 'sawtooth', vol: 0.25, slideTo: 55 });
  },
  // End
  victory: () => notes([[523, 0, 0.15], [659, 0.15, 0.15], [784, 0.3, 0.15], [1047, 0.45, 0.5]], { type: 'triangle', vol: 0.5 }),
  defeat: () => notes([[440, 0, 0.25], [415, 0.25, 0.25], [392, 0.5, 0.25], [311, 0.75, 0.6]], { type: 'triangle', vol: 0.45 }),
};
