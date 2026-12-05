// An input frame (see input.js) as one small integer, so a client can send the
// last few frames every message without it costing anything.
//
//   bits 0-1  x + 1            bit 4  jump (one-shot)
//   bit  2    down             bit 5  attack (one-shot)
//   bit  3    jumpHeld         bit 6  attackHeld
//   bit  7    taunt (one-shot) bits 8-9  dash: 0 none · 1 left · 2 right · 3 "facing"

export function encodeInput(i) {
  const dash = i.dash === -1 ? 1 : i.dash === 1 ? 2 : i.dash ? 3 : 0;
  return ((Math.sign(i.x || 0) + 1) | (i.down ? 4 : 0) | (i.jumpHeld ? 8 : 0) | (i.jump ? 16 : 0) | (i.attack ? 32 : 0) | (i.attackHeld ? 64 : 0) | (i.taunt ? 128 : 0) | (dash << 8));
}

export function decodeInput(n) {
  n = Number.isInteger(n) ? n & 0x3ff : 0;
  const x = (n & 3) - 1;
  const d = n >> 8;
  return {
    x: x === -1 || x === 0 || x === 1 ? x : 0,
    down: Boolean(n & 4), jumpHeld: Boolean(n & 8), jump: Boolean(n & 16),
    attack: Boolean(n & 32), attackHeld: Boolean(n & 64), taunt: Boolean(n & 128),
    dash: d === 1 ? -1 : d === 2 ? 1 : d === 3 ? 'facing' : 0,
  };
}
