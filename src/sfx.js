// Tiny synthesized sound effects (Web Audio). No audio files to load or license.
//
//   import { sfx, unlockAudio, setMuted, isMuted } from './sfx.js';
//   sfx.damage();
//
// Browsers only allow audio after a user gesture, so call unlockAudio() from
// the first click/keypress (app.js does this globally).

let ctx = null;
let master = null;
let muted = false;
try {
  muted = localStorage.getItem('bd-muted') === '1';
} catch {}

export function unlockAudio() {
  if (!ctx) {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.35;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
}

/** The shared AudioContext (null until the first user gesture). */
export const audioContext = () => ctx;

export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  try {
    localStorage.setItem('bd-muted', m ? '1' : '0');
  } catch {}
  if (master) master.gain.value = m ? 0 : 0.35;
}

/** One oscillator note with a quick attack/decay envelope. */
function tone(freq, { at = 0, dur = 0.15, type = 'sine', vol = 0.6, slideTo = null } = {}) {
  if (!ctx || muted) return;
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
  if (!ctx || muted) return;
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
  // Combat
  damage: () => {
    noise({ dur: 0.1, vol: 0.6, freq: 2000 });
    tone(160, { dur: 0.18, type: 'square', vol: 0.3, slideTo: 70 });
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
